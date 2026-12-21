// Credit page (CDS): main-process side. main.js calls register(ctx) once at startup; IPC channels start with "credit:".
//  - 5-year CDS from DTCC's public swap data repository: one zip per business day (SEC single names, CFTC indexes),
//    each holding one CSV. Every file is reduced to a small record (src/credit-math.js) and cached under userData/credit-days/,
//    so each day downloads once. First run backfills ~2 years in the background (4 at a time); afterwards today's and
//    yesterday's files are re-read every 30 minutes during US hours.
//  - Corporate bond spreads: ICE BofA option-adjusted spreads through FRED's public CSV export, cached 6 hours.
//  - The stock price beside a name comes from the shared Yahoo helper.
// Nothing is fetched until the page first asks.
const fs = require("node:fs");
const path = require("node:path");
const M = require("./credit-math");
const N = require("./credit-names");
const http = require("./data/http");
const yahoo = require("./data/yahoo");
const { parseFredCsv } = require("./macro/data");

const BACKFILL_DAYS = 735, LANES = 4, REFRESH_MS = 30 * 60e3, BONDS_TTL = 6 * 3600e3;
const URLS = {
  sec: (d) => { const f = `SEC_CUMULATIVE_CREDITS_${d.replace(/-/g, "_")}.zip`; return [`https://pddata.dtcc.com/ppd/api/report/cumulative/sec/${f}`, `https://kgc0418-tdw-data-0.s3.amazonaws.com/sec/eod/${f}`]; },
  cftc: (d) => { const f = `CFTC_CUMULATIVE_CREDITS_${d.replace(/-/g, "_")}.zip`; return [`https://pddata.dtcc.com/ppd/api/report/cumulative/cftc/${f}`, `https://kgc0418-tdw-data-0.s3.amazonaws.com/cftc/eod/${f}`]; }
};
const BONDS = [
  ["BAMLC0A0CM", "US IG", "IG"], ["BAMLC0A1CAAA", "AAA", "IG"], ["BAMLC0A2CAA", "AA", "IG"], ["BAMLC0A3CA", "A", "IG"], ["BAMLC0A4CBBB", "BBB", "IG"],
  ["BAMLH0A0HYM2", "US HY", "HY"], ["BAMLH0A1HYBB", "BB", "HY"], ["BAMLH0A2HYB", "B", "HY"], ["BAMLH0A3HYC", "CCC", "HY"], ["BAMLEMCBPIOAS", "EM CORP", "EM"]
];
const errMsg = (e) => String(e?.message || e).slice(0, 160);
const todayIso = () => M.isoDay(Date.now());
const MOST_TRADED = 10;

function create(ctx, opts = {}) {
  const dir = ctx.file("credit-days");
  const days = new Map();           // `${src}|${date}` → reduced record, or { none: true }
  const status = { building: false, done: 0, total: 0, failed: 0, error: null, builtAt: 0, started: false };
  let model = null, modelAt = 0, bonds = ctx.readJSON("credit-bonds.json", null), timer = null, bondsBusy = null;
  const send = (ch, d) => ctx.send?.(ch, d);
  const HEALTH = "Credit (DTCC swap data + ICE via FRED)";
  const report = () => {
    const sec = [...days.entries()].filter(([k, v]) => k.startsWith("sec|") && !v.none).map(([k]) => k.slice(4)).sort();
    const last = sec[sec.length - 1] || null;
    const level = !days.size ? "warn" : status.failed ? "warn" : "ok";
    const detail = !days.size ? (status.error ? `no data: ${status.error}` : "loads on first visit")
      : `${days.size} daily files cached · latest ${last || "—"}${status.failed ? ` · ${status.failed} failed (${status.error || "network"})` : ""}${bonds?.errors && Object.keys(bonds.errors).length ? ` · ${Object.keys(bonds.errors).length} FRED series missing` : ""}`;
    ctx.reportHealth?.("credit", { label: HEALTH, at: status.builtAt || null, level, detail });
  };
  const dayFile = (src, d) => path.join(dir, `${src}-${d}.json`);

  function loadCached() {
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    for (const f of fs.readdirSync(dir)) {
      const m = /^(sec|cftc)-(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
      if (!m) continue;
      try { days.set(`${m[1]}|${m[2]}`, JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))); } catch {}
    }
  }

  /** Download and reduce one file. Returns the record, { none: true } for a day with no file, or throws. */
  async function fetchDay(src, date) {
    let lastErr = null, missing = 0;
    for (const url of URLS[src](date)) {
      try {
        const res = await http.request(url, { timeoutMs: 40000 });
        const csv = M.unzipFirst(Buffer.from(await res.arrayBuffer())).toString("utf8");
        return M.reduceDay(M.parseCsv(csv), date, src, N.resolver);
      } catch (e) {
        if (e.status === 404 || e.status === 403) { missing++; continue; }
        lastErr = e;
      }
    }
    if (lastErr) throw lastErr;
    return { none: true, missing };
  }
  async function loadDay(src, date, force) {
    const k = `${src}|${date}`;
    if (!force && days.has(k)) return days.get(k);
    const rec = await fetchDay(src, date);
    days.set(k, rec);
    // a missing file is final only for older days; a recent one may simply not be published yet
    if (!rec.none || date < M.addDays(todayIso(), -4)) { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dayFile(src, date), JSON.stringify(rec)); } catch {} }
    return rec;
  }
  const businessDays = (n) => {
    const out = [];
    for (let d = todayIso(), i = 0; i < n; d = M.addDays(d, -1), i++) if (M.isWeekday(d)) out.push(d);
    return out;
  };

  async function pool(items, fn) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(LANES, items.length) }, async () => { while (next < items.length) { const it = items[next++]; await fn(it); } }));
  }

  /** Download whatever is missing among the last `n` calendar days (newest first, so the page fills from today backwards). */
  async function build(n = BACKFILL_DAYS, force = false) {
    if (status.building) return;
    status.building = true; status.error = null; status.failed = 0;
    const want = businessDays(n).filter((d) => force || !(days.has(`sec|${d}`) && days.has(`cftc|${d}`)));
    status.total = want.length; status.done = 0; status.started = true;
    send("credit:update", getStatus());
    let lastPush = 0;
    try {
      await pool(want, async (d) => {
        for (const src of ["cftc", "sec"]) {
          try { await loadDay(src, d, force); } catch (e) { status.failed++; status.error = errMsg(e); }
        }
        status.done++;
        if (Date.now() - lastPush > 800) { lastPush = Date.now(); send("credit:update", getStatus()); }
      });
    } finally {
      status.building = false; status.builtAt = Date.now(); model = null;
      send("credit:update", getStatus()); report();
    }
  }
  /** Re-read today's and yesterday's files (and any recent day that came back missing). */
  async function refreshRecent() {
    if (status.building) return;
    status.building = true; status.done = 0; status.total = 1;
    try {
      for (const d of businessDays(4).slice(0, 3)) for (const src of ["cftc", "sec"]) { try { await loadDay(src, d, true); } catch (e) { status.error = errMsg(e); } }
    } finally { status.building = false; status.builtAt = Date.now(); model = null; send("credit:update", getStatus()); report(); }
  }
  function startTimer() {
    clearInterval(timer);
    timer = setInterval(() => {
      const h = new Date().getUTCHours(), wd = M.isWeekday(todayIso());
      if (wd && h >= 13 && h <= 23) refreshRecent().catch(() => {});
    }, REFRESH_MS);
    timer.unref?.();
  }
  function maybeBuild() {
    if (status.building || opts.noNetwork) return;
    if (!status.started) { loadCached(); startTimer(); build().catch((e) => { status.error = errMsg(e); status.building = false; }); }
  }

  function getStatus() {
    return { building: status.building, done: status.done, total: status.total, failed: status.failed, error: status.error, builtAt: status.builtAt, started: status.started, hasData: days.size > 0 };
  }

  // ---------- model ----------
  /** Series for every default name plus the most traded others. */
  function buildModel() {
    const today = todayIso();
    const dates = [...new Set([...days.keys()].map((k) => k.split("|")[1]))].sort();
    const per = new Map(); // id → { label, entries: [{date,p,u}], prints30 }
    const add = (id, label, date, box) => {
      let o = per.get(id);
      if (!o) per.set(id, o = { label: null, entries: [], recent: 0 });
      if (label && !o.label) o.label = label;
      o.entries.push({ date, p: box.p || [], u: box.u || [] });
    };
    const cutoff = M.addDays(today, -30);
    for (const date of dates) {
      const cf = days.get(`cftc|${date}`), sc = days.get(`sec|${date}`);
      if (cf && !cf.none) for (const [id, box] of Object.entries(cf.ix)) add(id, null, date, box);
      if (sc && !sc.none) for (const [id, box] of Object.entries(sc.sn)) { add(id, box.n, date, box); if (date > cutoff) per.get(id).recent += box.p.length + box.u.length; }
    }
    const series = {}, extra = {}, stats = {}, labels = {};
    const finish = (id) => {
      const o = per.get(id);
      if (!o) return false;
      const rs = M.resolveSeries(o.entries);
      if (!rs.length) return false;
      series[id] = rs.map((r) => [r.date, r.bp]);
      extra[id] = Object.fromEntries(rs.map((r) => [r.date, { n: r.n, conv: r.conv }]));
      labels[id] = o.label;
      return true;
    };
    const defIds = new Set(N.DEFAULTS.map((d) => d.id));
    const groups = [];
    for (const g of N.GROUPS) {
      const items = [];
      for (const d of g.items) {
        const has = finish(d.id);
        const R = d.R ?? 0.4;
        const st = has ? M.seriesStats(series[d.id], today, extra[d.id]) : null;
        if (st) st.pd5 = M.defaultProb(st.last, R);
        items.push({ id: d.id, name: d.name, ticker: d.ticker, R, stats: st, empty: !has });
      }
      groups.push({ id: g.id, title: g.title, items });
    }
    // most traded: other single names with the most valid 5Y prints in the last 30 days (a name is needed, not just a bond)
    const others = [...per.entries()].filter(([id, o]) => !defIds.has(id) && o.label && o.recent > 0 && !["IG", "HY"].includes(id)).sort((a, b) => b[1].recent - a[1].recent);
    const mt = [];
    for (const [id, o] of others) {
      if (mt.length >= MOST_TRADED) break;
      if (!finish(id)) continue;
      const st = M.seriesStats(series[id], today, extra[id]);
      st.pd5 = M.defaultProb(st.last, 0.4);
      mt.push({ id, name: o.label, ticker: "", R: 0.4, stats: st, empty: false });
    }
    if (mt.length) groups.push({ id: "mt", title: "MOST TRADED (LAST 30 DAYS)", items: mt });
    return { today, groups, series, extra, firstDate: dates[0] || null, lastDate: dates[dates.length - 1] || null, days: dates.length };
  }
  const getModel = () => { if (!model || model._n !== days.size) { model = buildModel(); model._n = days.size; } return model; };

  function snapshot() {
    maybeBuild();
    if (!days.size) return { ready: false, status: getStatus() };
    const m = getModel();
    return { ready: true, status: getStatus(), today: m.today, groups: m.groups, firstDate: m.firstDate, lastDate: m.lastDate };
  }
  function history(id) {
    const m = getModel(), s = m.series[id];
    if (!s) return { id, points: [] };
    return { id, points: s.map(([d, v]) => [d, v, m.extra[id][d].n, m.extra[id][d].conv ? 1 : 0]) };
  }

  // ---------- stock price ----------
  const stockCache = new Map();
  async function stock(sym) {
    const c = stockCache.get(sym);
    if (c && Date.now() - c.at < 15 * 60e3) return c.v;
    const r = await yahoo.dailyCloses(sym, Math.floor(Date.now() / 1000) - 3 * 365 * 86400);
    const v = { sym, points: r.points.map(([t, p]) => [M.isoDay(t), +p.toFixed(2)]) };
    stockCache.set(sym, { at: Date.now(), v });
    return v;
  }

  // ---------- bonds ----------
  async function loadBonds(force) {
    if (!force && bonds && Date.now() - bonds.at < BONDS_TTL) return bonds;
    if (bondsBusy) return bondsBusy;
    bondsBusy = (async () => {
      const out = { at: Date.now(), series: {}, errors: {} };
      // one at a time with a short pause and a retry: FRED answers bursts with 403
      for (const [id] of BONDS) {
        for (let tryN = 0; tryN < 3; tryN++) {
          try {
            let pts;
            try { pts = parseBondCsv(await http.getText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`, { timeoutMs: 30000 })); }
            catch (e) { // some series answer the CSV export with 403: FRED's own data table page carries the same observations
              if (e.status !== 403) throw e;
              pts = parseBondTable(await http.getText(`https://fred.stlouisfed.org/data/${id}`, { timeoutMs: 30000 }));
            }
            if (!pts.length) throw new Error("no data");
            out.series[id] = pts; delete out.errors[id];
            break;
          } catch (e) {
            out.errors[id] = errMsg(e);
            if (bonds?.series?.[id]) out.series[id] = bonds.series[id];
            await new Promise((r) => setTimeout(r, 1500 * (tryN + 1)));
          }
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      if (Object.keys(out.series).length) { bonds = out; ctx.writeJSON("credit-bonds.json", out); }
      else if (!bonds) bonds = out;
      report();
      return bonds;
    })().finally(() => { bondsBusy = null; });
    return bondsBusy;
  }
  async function bondsSnapshot(force) {
    const b = await loadBonds(force);
    const today = todayIso();
    const rows = BONDS.map(([id, name, grp]) => {
      const s = b.series?.[id];
      if (!s) return { id, name, group: grp, error: b.errors?.[id] || "no data" };
      const st = M.seriesStats(s, today);
      let hi = s[0], lo = s[0];
      for (const p of s) { if (p[1] > hi[1]) hi = p; if (p[1] < lo[1]) lo = p; }
      const avg = +(s.reduce((t, p) => t + p[1], 0) / s.length).toFixed(1);
      return { id, name, group: grp, stats: { ...st, pctileAll: M.percentile(s.map((p) => p[1]), st.last), hiAll: { v: hi[1], d: hi[0] }, loAll: { v: lo[1], d: lo[0] }, avgAll: avg }, start: s[0][0] };
    });
    return { at: b.at, rows, start: rows.map((r) => r.start).filter(Boolean).sort()[0] || null };
  }
  const bondSeries = (id) => ({ id, points: bonds?.series?.[id] || [] });

  return { report, snapshot, history, stock, bondsSnapshot, bondSeries, loadBonds, build, refreshRecent, maybeBuild, getStatus, _days: days, _loadCached: loadCached, _model: getModel };
}

/** FRED CSV (percent) → [[iso date, basis points]]. */
function parseBondCsv(csv) {
  return parseFredCsv(csv).map(([t, v]) => [M.isoDay(t), +(v * 100).toFixed(1)]);
}

/** FRED's data-table page (fred.stlouisfed.org/data/ID) → [[iso date, basis points]]; "." rows are skipped. */
function parseBondTable(html) {
  const out = [];
  const re = /<th[^>]*scope="row"[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/th>\s*<td[^>]*>\s*([-\d.]+)\s*<\/td>/g;
  let m;
  while ((m = re.exec(html))) { const v = Number(m[2]); if (Number.isFinite(v)) out.push([m[1], +(v * 100).toFixed(1)]); }
  return out;
}

function register(ctx) {
  const api = create(ctx);
  const { ipcMain } = ctx;
  ipcMain.handle("credit:status", () => { api.maybeBuild(); return api.getStatus(); });
  ipcMain.handle("credit:snapshot", () => { try { return api.snapshot(); } catch (e) { return { ready: false, error: errMsg(e), status: api.getStatus() }; } });
  ipcMain.handle("credit:history", (_e, id) => { try { return api.history(String(id || "")); } catch (e) { return { id, points: [], error: errMsg(e) }; } });
  ipcMain.handle("credit:stock", async (_e, sym) => { try { return await api.stock(String(sym || "")); } catch (e) { return { sym, points: [], error: errMsg(e) }; } });
  ipcMain.handle("credit:bonds", async (_e, force) => { try { return await api.bondsSnapshot(!!force); } catch (e) { return { rows: [], error: errMsg(e) }; } });
  ipcMain.handle("credit:bondseries", async (_e, id) => { await api.loadBonds(false).catch(() => {}); return api.bondSeries(String(id || "")); });
  ipcMain.handle("credit:reload", () => { api.build().then(() => api.refreshRecent()).catch(() => {}); api.loadBonds(true).catch(() => {}); return true; });
  api.report();
}

module.exports = { register, create, parseBondCsv, parseBondTable, BONDS, URLS };
