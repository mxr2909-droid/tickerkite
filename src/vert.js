// Verticals (VERT): demand scorecards for industry verticals, built from free U.S. government series on FRED. main.js calls register(ctx) once.
//  - IPC channels start with "vert:" (the preload only forwards those): vert:status, vert:snapshot, vert:series, vert:reload;
//    "vert:update" is pushed while loading and when it finishes.
//  - FRED's CSV export (fredgraph.csv?id=ID), one series at a time ~400 ms apart; FRED answers some requests with a 403 that
//    goes away on retry, so each series is tried up to four times and falls back to the data-table page on a 403.
//  - Raw series are cached in vert-series.json (userData) and refreshed once a day; a series that fails keeps its cached copy.
const http = require("./data/http");
const V = require("./vert-math");
const { VERTICALS, ids } = require("./vert-catalog");

const DAY = 864e5;
const FRESH_MS = DAY;
const GAP = 400;                 // ms between series
const SINCE = "1985-01-01";      // history window: a year before the first reading we rank, one recession-free stretch and four recessions
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e) => (e?.status ? `HTTP ${e.status}` : e?.name === "AbortError" ? "timed out" : String(e?.message || e));
const isoToday = () => new Date().toISOString().slice(0, 10);

/** One series from FRED: the CSV export, then the table page on a 403. Retries with a growing pause. */
async function fetchSeries(id, { since = SINCE, pause = wait, tries = 4, get = http.getText } = {}) {
  let last;
  for (let n = 0; n < tries; n++) {
    try {
      let pts;
      try { pts = V.parseCsv(await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(id)}&cosd=${since}`, { timeoutMs: 30000 })); }
      catch (e) {
        if (e.status !== 403) throw e;
        const raw = V.parseTable(await get(`https://fred.stlouisfed.org/data/${encodeURIComponent(id)}`, { timeoutMs: 30000 }));
        // the table page lists the oldest 1000 rows: for a long series that means it stops years ago, so it is no use
        if (raw.length >= 1000 && V.isStale(raw, isoToday())) throw Object.assign(new Error("HTTP 403"), { status: 403 });
        pts = raw.filter((p) => p[0] >= since);
      }
      if (!pts.length) throw new Error("no data");
      return pts;
    } catch (e) {
      last = e;
      if (e.status === 404) break;
      await pause(1500 * (n + 1));
    }
  }
  throw last;
}

function create(ctx, opts = {}) {
  const send = (ch, d) => ctx.send?.(ch, d);
  const fetchOne = opts.fetchSeries || fetchSeries;
  const gap = opts.gap ?? GAP;
  let cache = ctx.readJSON("vert-series.json", { at: 0, series: {} });
  if (!cache || typeof cache !== "object" || !cache.series) cache = { at: 0, series: {} };
  const status = { building: false, done: 0, of: 0, builtAt: cache.at || 0, errors: {} };
  let building = null, snap = null;
  const push = () => { snap = null; send("vert:update", { ...status, errors: { ...status.errors } }); };

  async function build(force = false) {
    if (building) return building;
    if (!force && cache.at && Date.now() - cache.at < FRESH_MS) return null;
    building = (async () => {
      const list = ids();
      status.building = true; status.done = 0; status.of = list.length; status.errors = {}; push();
      const next = { at: 0, series: { ...cache.series } };
      for (const id of list) {
        try { next.series[id] = await fetchOne(id); }
        catch (e) { status.errors[id] = errMsg(e); }
        status.done++; if (status.done % 5 === 0) push();
        await wait(gap);
      }
      const failed = Object.keys(status.errors).length;
      // a run where most series failed doesn't count as a refresh: try again at the next visit
      next.at = failed > list.length / 2 ? cache.at : Date.now();
      cache = next;
      if (Object.keys(next.series).length) ctx.writeJSON("vert-series.json", cache);
      status.builtAt = cache.at;
    })().catch((e) => { status.errors.build = errMsg(e); }).finally(() => { building = null; status.building = false; push(); report(); });
    return building;
  }
  const maybeBuild = () => { if (!building && (!cache.at || Date.now() - cache.at > FRESH_MS)) build(); };

  function snapshot() {
    if (snap) return snap;
    const today = isoToday();
    const have = Object.keys(cache.series).length > 0;
    const board = V.scoreAll(VERTICALS, cache.series, today);
    // keep the failure reason on a row whose series never loaded
    for (const v of board.verticals) for (const r of v.series) if (r.error && status.errors[r.id]) r.error = status.errors[r.id];
    snap = { ready: have, status: { ...status, errors: { ...status.errors } }, today, at: cache.at || null, ...board };
    return snap;
  }

  /** One series' full history for the pane chart: the scored (transformed) values and the raw ones. */
  function series(id, vid) {
    const v = VERTICALS.find((x) => x.id === vid && x.series.some((s) => s.id === id)) || VERTICALS.find((x) => x.series.some((s) => s.id === id));
    const def = v?.series.find((s) => s.id === id);
    const raw = cache.series[id];
    if (!def) return { id, error: "unknown series", points: [], raw: [], rec: V.RECESSIONS };
    if (!raw?.length) return { id, vertical: v.id, error: status.errors[id] || "no data", points: [], raw: [], rec: V.RECESSIONS };
    const row = V.scoreSeries(def, raw, isoToday());
    return { id, vertical: v.id, vname: v.name, def: { name: def.name, unit: def.unit, why: def.why, transform: def.transform, direction: def.direction }, row, points: V.transform(raw, def.transform), raw, rec: V.RECESSIONS };
  }

  function report() {
    const failed = Object.keys(status.errors).length, total = ids().length;
    ctx.reportHealth?.("vert", { label: "Verticals (FRED)", at: status.builtAt || null, level: !status.builtAt ? "warn" : failed > total / 4 ? "bad" : failed ? "warn" : "ok",
      detail: status.builtAt ? `${Object.keys(cache.series).length}/${total} series cached${failed ? ` · ${failed} failed: ${Object.keys(status.errors).slice(0, 4).join(", ")}` : ""}` : "not loaded yet (loads when the page opens)" });
  }

  return { build, maybeBuild, snapshot, series, getStatus: () => ({ ...status, errors: { ...status.errors } }), report };
}

function register(ctx) {
  const api = create(ctx);
  const { ipcMain } = ctx;
  ipcMain.handle("vert:status", () => { api.maybeBuild(); return api.getStatus(); });
  ipcMain.handle("vert:snapshot", () => { api.maybeBuild(); try { return api.snapshot(); } catch (e) { return { ready: false, error: errMsg(e) }; } });
  ipcMain.handle("vert:series", (_e, id, vid) => { try { return api.series(String(id || ""), vid ? String(vid) : undefined); } catch (e) { return { id, error: errMsg(e), points: [], raw: [], rec: [] }; } });
  ipcMain.handle("vert:reload", () => { api.build(true).catch(() => {}); return true; });
  api.report();
}

module.exports = { register, create, fetchSeries, SINCE };
