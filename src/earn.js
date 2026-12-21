// Earnings (EARN): the S&P 500 reporting season and the reports coming up. main.js calls register(ctx) once.
//  - IPC channels start with "earn:" (the preload only forwards those).
//  - Who reports when, EPS and consensus: Nasdaq's free earnings calendar, one request per weekday
//    (api.nasdaq.com/api/calendar/earnings?date=D). Past days are cached for good; recent and coming days refresh every 3 hours.
//  - The S&P 500 list and sectors: Wikipedia, the same cache as Sectors (multiples-universe.json).
//  - Stock reactions: Yahoo daily closes (20 symbols a request), refreshed daily.
//  - Implied moves: Nasdaq's option chain for each coming report (the at-the-money straddle on the first expiry after it;
//    all expiries near the money are requested because Nasdaq's date filter only matches its own month buckets).
//  - Past reports for one company: Nasdaq's earnings-surprise table (last four quarters).
const http = require("./data/http");
const yahoo = require("./data/yahoo");
const E = require("./earn-math");
const { WIKI_URL } = require("./multiples");
const M = require("./multiples-math");

const DAY = 864e5;
const FRESH_MS = 3 * 3600e3;
const AHEAD = 21;               // days of coming reports
const BIG = 20e9;               // coming reports also list any company this large (and your watchlist), not only the S&P 500
const MIN_REPORTED = 25;        // a season with fewer S&P reports than this shows the previous one
const GAP = 250;                // ms between Nasdaq requests

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Nasdaq JSON: Node's fetch first, Electron's network stack if that fails (Nasdaq's bot filter sometimes resets one but not the other). */
async function nq(path, timeoutMs = 15000) {
  const url = path.startsWith("http") ? path : "https://api.nasdaq.com/api" + path, headers = { Accept: "application/json, text/plain, */*" };
  try { return await http.getJSON(url, { timeoutMs, headers, net: false }); }
  catch (e) { if (e.status === 404) throw e; return http.getJSON(url, { timeoutMs, headers, net: true }); }
}
const errMsg = (e) => (e?.status ? `HTTP ${e.status}` : e?.name === "AbortError" ? "timed out" : String(e?.message || e));
const isoNow = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10); // New York date (close enough for day boundaries)
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);

function create(ctx) {
  const send = (ch, d) => ctx.send?.(ch, d);
  const days = ctx.readJSON("earn-days.json", {});          // date → { at, rows }
  let prices = ctx.readJSON("earn-prices.json", { at: 0, data: {} }); // sym → [[ms, close]]
  const chains = ctx.readJSON("earn-options.json", {});     // sym → { at, date, implied, price }
  const hist = {};                                          // sym → { at, rows } (memory only)
  const status = { building: false, step: "", done: 0, of: 0, builtAt: 0, errors: {}, pricing: false, options: false };
  let building = null, snap = null;
  const push = () => { snap = null; send("earn:update", { ...status }); };

  /** S&P 500 members: Wikipedia via the Sectors cache, re-read weekly. */
  async function universe() {
    let u = ctx.readJSON("multiples-universe.json", null);
    if (!u?.rows?.length || Date.now() - (u.at || 0) > 7 * DAY) {
      try {
        const rows = M.parseConstituents(await http.getText(WIKI_URL, { timeoutMs: 30000 }));
        if (rows.length > 400) { u = { at: Date.now(), rows }; ctx.writeJSON("multiples-universe.json", u); }
      } catch (e) { status.errors.universe = errMsg(e); }
    }
    return u?.rows || [];
  }

  async function day(date, today) {
    const c = days[date];
    const settled = date < addDays(today, -3);
    if (c && (settled ? c.settled : Date.now() - c.at < FRESH_MS)) return c.rows;
    await wait(GAP);
    const rows = E.parseDay(await nq(`/calendar/earnings?date=${encodeURIComponent(date)}`), date);
    days[date] = { at: Date.now(), rows, settled };
    return rows;
  }

  async function build() {
    if (building) return building;
    building = (async () => {
      status.building = true; status.errors = {}; push();
      const today = isoNow(), uni = await universe();
      const sp = new Set(uni.map((r) => r.sym));
      let win = E.seasonWindow(today);
      if (win.from > today) win = E.seasonWindow(today, 1);
      const want = [...new Set([...E.weekdays(win.from, today < win.to ? today : win.to), ...E.weekdays(today, addDays(today, AHEAD))])];
      status.of = want.length; status.done = 0; status.step = "earnings calendar"; push();
      for (const d of want) {
        try { await day(d, today); } catch (e) { status.errors[d] = errMsg(e); }
        status.done++; if (status.done % 5 === 0) push();
      }
      // too early in a new season: show the one before
      const reported = (w) => new Set(E.weekdays(w.from, today < w.to ? today : w.to).flatMap((d) => (days[d]?.rows || []).filter((r) => sp.has(r.sym) && r.eps != null).map((r) => r.sym))).size;
      if (reported(win) < MIN_REPORTED && win.from <= today) {
        const prev = E.seasonWindow(today, 1);
        for (const d of E.weekdays(prev.from, prev.to)) { try { await day(d, today); } catch (e) { status.errors[d] = errMsg(e); } }
        win = prev;
      }
      status.season = win;
      // keep a year of days
      for (const k of Object.keys(days)) if (k < addDays(today, -400)) delete days[k];
      ctx.writeJSON("earn-days.json", days);
      status.builtAt = Date.now(); status.building = false; status.step = ""; push(); report();
      await loadPrices(false);
      await loadOptions();
    })().catch((e) => { status.errors.build = errMsg(e); }).finally(() => { building = null; status.building = false; push(); });
    return building;
  }
  const maybeBuild = () => { if (!building && Date.now() - status.builtAt > FRESH_MS) build(); };

  /** This season's and the coming reports for S&P 500 members, one row per company (its report in the window). */
  function reports() {
    const today = isoNow(), win = status.season || E.seasonWindow(today);
    const u = ctx.readJSON("multiples-universe.json", null)?.rows || [];
    const meta = new Map(u.map((r) => [r.sym, r]));
    const watch = new Set((ctx.get?.().watch || []).map((w) => String(w.sym || "").toUpperCase().replace(/\./g, "-")));
    const past = new Map(), next = new Map();
    for (const d of Object.keys(days).sort()) {
      for (const r of days[d].rows) {
        if (d >= today && d <= addDays(today, AHEAD) && r.eps == null && !next.has(r.sym) && (meta.has(r.sym) || r.cap >= BIG || watch.has(r.sym))) next.set(r.sym, { ...r, sp: meta.has(r.sym), watch: watch.has(r.sym) });
        if (!meta.has(r.sym)) continue;
        if (d >= win.from && d <= win.to && d <= today && (r.eps != null || d < today)) past.set(r.sym, r);
      }
    }
    return { win, meta, past, next, today, size: u.length };
  }

  async function loadPrices(force) {
    const { past, next } = reports();
    const syms = [...new Set([...past.keys(), ...next.keys()])];
    const missing = syms.filter((x) => !prices.data[x]);
    if (!force && Date.now() - prices.at < DAY / 2 && Object.keys(prices.data).length && !missing.length) return;
    // fresh set: everything; otherwise only the names not loaded yet
    const fetch = force || Date.now() - prices.at >= DAY / 2 ? syms : missing;
    status.pricing = true; push();
    const data = fetch === syms ? {} : { ...prices.data };
    for (let i = 0; i < fetch.length; i += 20) {
      try {
        const res = await yahoo.spark(fetch.slice(i, i + 20), { range: "2y", interval: "1d" });
        for (const [s, r] of Object.entries(res)) { const t = r.timestamp || [], c = r.indicators?.quote?.[0]?.close || []; data[s] = t.map((x, k) => [x * 1000, c[k]]).filter((p) => p[1] != null); }
      } catch (e) { status.errors.prices = errMsg(e); }
      await wait(250);
    }
    if (Object.keys(data).length) { prices = { at: fetch === syms ? Date.now() : prices.at, data }; ctx.writeJSON("earn-prices.json", prices); }
    status.pricing = false; push();
  }

  const lastPrice = (sym) => { const p = prices.data[sym]; return p?.length ? p[p.length - 1][1] : null; };
  async function loadOptions() {
    status.options = true; push();
    const { next } = reports();
    for (const r of next.values()) {
      const c = chains[r.sym];
      if (c && c.date === r.date && Date.now() - c.at < FRESH_MS * 2) continue;
      const px = lastPrice(r.sym);
      try {
        await wait(GAP);
        const j = await nq(`/quote/${encodeURIComponent(r.sym.replace(/-/g, "."))}/option-chain?assetclass=stocks&limit=1000&fromdate=all&excode=oprac&callput=callput&money=at&type=all`);
        const im = E.impliedMove(E.parseChain(j), px, r.date, r.when);
        chains[r.sym] = { at: Date.now(), date: r.date, implied: im, price: px };
      } catch (e) { chains[r.sym] = { at: Date.now(), date: r.date, implied: null, error: errMsg(e) }; }
    }
    for (const k of Object.keys(chains)) if (chains[k].date < addDays(isoNow(), -7)) delete chains[k];
    ctx.writeJSON("earn-options.json", chains);
    status.options = false; push();
  }

  /** Average absolute reaction over a company's last four reports (from the surprise table, fetched lazily). */
  // moves are worked out when read, so they appear once prices arrive
  const withMoves = (sym) => (hist[sym]?.rows || []).map((r) => ({ ...r, move: E.reaction(prices.data[sym], r.date, r.when)?.move ?? null }));
  const typical = (sym) => { const rows = withMoves(sym); return rows.length ? E.mean(rows.map((r) => (r.move == null ? null : Math.abs(r.move)))) : null; };
  async function history(sym) {
    if (hist[sym] && Date.now() - hist[sym].at < DAY) return hist[sym];
    try {
      const rows = E.parseSurprise(await nq(`/company/${encodeURIComponent(sym.replace(/-/g, "."))}/earnings-surprise`, 12000));
      // the time of day comes from the calendar when we have that day; otherwise both sessions
      const when = (d) => days[d]?.rows?.find((r) => r.sym === sym)?.when || "";
      hist[sym] = { at: Date.now(), rows: rows.map((r) => ({ ...r, when: when(r.date) })) };
    } catch (e) { hist[sym] = { at: Date.now(), rows: [], error: errMsg(e) }; }
    return hist[sym];
  }
  /** Typical moves for the coming reports, in the background (one Nasdaq request each). */
  let typRun = null;
  function loadTypical() {
    if (typRun) return typRun;
    typRun = (async () => { for (const sym of reports().next.keys()) { if (!hist[sym]) { await history(sym); await wait(GAP); } } push(); })().finally(() => { typRun = null; });
    return typRun;
  }

  function snapshot() {
    if (snap) return snap;
    const { win, meta, past, next, today, size } = reports();
    const rows = [...past.values()].map((r) => {
      const m = meta.get(r.sym), re = E.reaction(prices.data[r.sym], r.date, r.when);
      return { sym: r.sym, name: m?.name || r.name, sector: m?.sector || "", date: r.date, when: r.when, eps: r.eps, est: r.est, yago: r.yago, n: r.n, qtr: r.qtr,
        verdict: E.verdict(r.eps, r.est), surprise: E.surprise(r.eps, r.est), move: re?.move ?? null };
    }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.surprise || 0) - (a.surprise || 0)));
    const coming = [...next.values()].map((r) => {
      const m = meta.get(r.sym), c = chains[r.sym];
      return { sym: r.sym, name: m?.name || r.name, sector: m?.sector || "", date: r.date, when: r.when, est: r.est, n: r.n, yago: r.yago, qtr: r.qtr, cap: r.cap, sp: r.sp, watch: r.watch,
        implied: c?.date === r.date ? c.implied?.move ?? null : null, expiry: c?.date === r.date ? c.implied?.expiry ?? null : null, typical: typical(r.sym), price: lastPrice(r.sym) };
    }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.when === "pre" ? -1 : 1)));
    const board = E.season(rows.filter((r) => r.eps != null));
    snap = { ready: Object.keys(days).length > 0, status: { ...status }, today, season: win, size, board, rows, coming, pricesAt: prices.at || null };
    return snap;
  }

  async function company(sym) {
    const s = snapshot(), r = s.rows.find((x) => x.sym === sym), c = s.coming.find((x) => x.sym === sym);
    const h = await history(sym);
    if (!prices.data[sym]) await loadPrices(false);
    return { sym, name: (r || c)?.name || sym, sector: (r || c)?.sector || "", report: r || null, next: c || null, history: withMoves(sym), error: h.error || null, implied: chains[sym]?.implied || null };
  }

  function report() {
    const bad = Object.keys(status.errors).filter((k) => /^\d{4}-/.test(k)).length;
    ctx.reportHealth?.("earn", { label: "Earnings (Nasdaq calendar + options, Yahoo)", at: status.builtAt || null, level: !status.builtAt ? "warn" : bad > 5 ? "bad" : bad ? "warn" : "ok",
      detail: status.builtAt ? `${Object.keys(days).length} days cached${bad ? ` · ${bad} days failed` : ""}${status.errors.universe ? " · S&P list: " + status.errors.universe : ""}` : "not built yet (builds when the page opens)" });
  }

  return { build, maybeBuild, snapshot, company, loadTypical, loadPrices, getStatus: () => ({ ...status }), report };
}

function register(ctx) {
  const api = create(ctx);
  const { ipcMain } = ctx;
  ipcMain.handle("earn:status", () => { api.maybeBuild(); return api.getStatus(); });
  ipcMain.handle("earn:snapshot", () => { api.maybeBuild(); api.loadTypical(); try { return api.snapshot(); } catch (e) { return { ready: false, error: errMsg(e) }; } });
  ipcMain.handle("earn:company", async (_e, sym) => { try { return await api.company(String(sym || "").toUpperCase()); } catch (e) { return { sym, error: errMsg(e), history: [] }; } });
  ipcMain.handle("earn:reload", () => { api.build().catch(() => {}); return true; });
  api.report();
}

module.exports = { register, create };
