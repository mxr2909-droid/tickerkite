// Valuation lows page (VAL): main-process side. main.js calls register(ctx) once at startup; IPC channels start with "multiples:".
//  - Universe: Wikipedia's List of S&P 500 companies, re-read weekly (the last good copy is kept).
//  - Prices: Yahoo daily chart per symbol since 2009 (split-adjusted closes, dividends and splits), on SPY's trading days,
//    3 lanes with short pauses, one retry. Later builds re-read only the last 5 days (spark, 20 a request) and re-download
//    a symbol when Yahoo re-based its history (a split) or its full copy is a month old (to pick up dividends).
//  - Fundamentals: SEC company facts per CIK (≤ 5 requests a second, contact in the User-Agent), reduced to point-in-time
//    quarterly and balance-sheet series (src/multiples-math.js). Re-read after 30 days, or 7 when a new quarter is due.
//  - Daily multiples are computed lazily per metric (typed arrays), scans and backtests cached until the data changes.
//  - "Why might it be cheap" (multiples:context): SEC filings + Form 4s, Nasdaq analysts, Google News, cached 24 h.
// Nothing is fetched until the page first asks. Stores: multiples-universe/-prices/-fund/-context.json in userData.
const M = require("./multiples-math");
const company = require("./company");
const SEC = require("./sec");
const WL = require("./watchlist");
const yahoo = require("./data/yahoo");
const nasdaq = require("./data/nasdaq");
const http = require("./data/http");
const { searchUrl } = require("./data/googlenews");
const { parseFeed } = require("./news/parse");
const B = require("./breadth");

const DAY = 864e5;
const WIKI_URL = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies";
const PERIOD1 = 1230768000; // 2009-01-01
const BENCH = ["SPY", "RSP"];
const UNIVERSE_TTL = 7 * DAY, PRICE_FULL_TTL = 30 * DAY, QUICK_TTL = 10 * 60e3, CONTEXT_TTL = DAY, RETRY_MS = 60e3;
const FUND_TTL = 30 * DAY, FUND_SOON = 7 * DAY, FUND_DUE_LAG = 80;
const Y_LANES = 3, Y_PAUSE = 120, SEC_LANES = 3, SEC_GAP = 210, SPARK_BATCH = 20;
const MAX_BACKTESTS = 24, MAX_CONTEXT = 60;
// Successor registrants whose XBRL history sits under an older CIK (a new holding company): new CIK → old CIK.
const PREDECESSOR_CIK = { 2115436: 34088 }; // ExxonMobil Holdings (2026) ← Exxon Mobil Corp

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const todayIso = () => new Date().toISOString().slice(0, 10);
const errMsg = (e) => String(e?.message || e).slice(0, 160);

/** Run fn over items in `lanes` parallel lanes. */
async function pool(items, lanes, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } }));
}

function create(ctx, opts = {}) {
  const { readJSON, writeJSON } = ctx;
  const send = (ch, d) => ctx.send?.(ch, d);
  const contact = () => ctx.prefs?.().secContact || "";
  const secHeaders = () => ({ "User-Agent": contact() ? `${company.UA_BASE} ${contact()}` : company.UA_BASE, Accept: "application/json" });
  const only = opts.only ? new Set(opts.only.map(M.yahooSym)) : null; // testing: a few symbols only

  // ---------- stores ----------
  let UNI = readJSON("multiples-universe.json", null);                 // { at, rows }
  let P = readJSON("multiples-prices.json", null) || { dates: [], close: {}, divs: {}, splits: {}, fullAt: {}, quickAt: 0, asOf: 0 };
  let F = readJSON("multiples-fund.json", null) || {};                // SYM → { cik, at, last, splitsKey, q, i } | { cik, at, none }
  const CTX = readJSON("multiples-context.json", null) || {};          // SYM → { at, filings, insiders, analysts, news, errors }
  let builtAt = P.builtAt || 0;

  const universe = () => (UNI?.rows || []).filter((r) => !only || only.has(r.sym));

  // ---------- status ----------
  let status = { building: false, phase: null, done: 0, total: 0, error: null, needContact: false };
  let failAt = 0, buildPromise = null;
  const coverage = () => {
    const u = universe();
    return { prices: u.filter((r) => P.close[r.sym]).length, fundamentals: u.filter((r) => F[r.sym]?.q).length };
  };
  const getStatus = () => ({ ...status, builtAt, universe: universe().length, coverage: coverage() });
  const push = () => send("multiples:update", getStatus());
  let lastPush = 0;
  const progress = (done, total) => { status.done = done; status.total = total; if (Date.now() - lastPush > 250 || done === total) { lastPush = Date.now(); push(); } };
  const report = (level, detail) => ctx.reportHealth?.("multiples", { label: "Valuation history (Wikipedia + Yahoo + SEC)", at: builtAt, level, detail });

  // ---------- in-memory model (rebuilt when the data changes) ----------
  let version = 1, MODEL = null;
  const metricCache = new Map(), scanCache = new Map(), backtests = new Map();
  function invalidate() { version++; MODEL = null; metricCache.clear(); scanCache.clear(); backtests.clear(); }

  function model() {
    if (MODEL && MODEL.version === version) return MODEL;
    const dates = P.dates || [], n = dates.length;
    const dayNums = Int32Array.from(dates, M.dayOf);
    const toF32 = (row) => { const a = new Float32Array(n).fill(NaN); if (row) for (let i = 0; i < n; i++) if (row[i] > 0) a[i] = row[i]; return a; };
    const firms = [];
    for (const r of universe()) {
      const row = P.close[r.sym];
      if (!row) continue;
      const close = toF32(row);
      firms.push({ ...r, close, adj: M.adjCloses(dates, row, P.divs[r.sym]), fund: F[r.sym]?.q ? F[r.sym] : null, index: firms.length });
    }
    const spyRow = P.close.SPY;
    MODEL = {
      version, dates, dayNums, n, iso: dates.map(M.isoOf), firms, bySym: new Map(firms.map((f) => [f.sym, f])),
      spy: spyRow ? M.adjCloses(dates, spyRow, P.divs.SPY) : null
    };
    return MODEL;
  }

  /** Every firm's daily series for one metric: [{ value, num }] by firm index. */
  function series(metric) {
    const D = model();
    const key = `${D.version}|${metric}`;
    if (metricCache.has(key)) return metricCache.get(key);
    const out = D.firms.map((f) => M.metricDaily(metric, f.fund, f.close, D.dates, D.dayNums, { sector: f.sector }));
    metricCache.set(key, out);
    return out;
  }

  const sharesAt = (f, t) => (f.fund ? M.stepAt(f.fund.i.shares, model().dates[t]) : null);
  const capOf = (f, t) => { const s = sharesAt(f, t), c = f.close[t]; return s > 0 && c > 0 ? Math.round(s * c) : null; };
  const lastIdx = () => model().n - 1;
  const r4 = (v) => (v == null || !M.fin(v) ? null : M.sig(v, 4));
  const cleanStats = (s) => s && ({
    low: r4(s.low), high: r4(s.high), median: r4(s.median), pctile: M.round(s.pctile, 4), lowDate: s.lowDate || null, atLow: s.atLow,
    chg: { mult: M.round(s.chg.mult, 4), num: M.round(s.chg.num, 4), den: M.round(s.chg.den, 4) }, driver: s.driver
  });
  const normTol = (t) => { const v = +t; return M.TOLS.includes(v) ? v : 0; };
  const normMetric = (m) => (M.METRIC[m] ? m : "PE");
  const normWindow = (w) => (M.WINDOWS.includes(w) ? w : "1Y");
  let lastParams = { metric: "PE", window: "1Y", tol: 0 };

  // ---------- scan ----------
  function scan(p = {}) {
    const metric = normMetric(p.metric), window = normWindow(p.window), tol = normTol(p.tol);
    lastParams = { metric, window, tol };
    const base = { metric, window, tol, metrics: M.METRICS.map(({ id, label, short, evBased }) => ({ id, label, short, evBased })), windows: M.WINDOWS };
    const D = model();
    if (!D.n || !D.firms.length) return { asOf: null, ...base, rows: [], sectors: [] };
    const key = `${D.version}|${metric}|${window}|${tol}`;
    if (scanCache.has(key)) return scanCache.get(key);
    const S = series(metric), t = D.n - 1;
    const items = D.firms.map((f, i) => {
      const s = S[i];
      const stats = M.windowStats(s.value, s.num, t, window, tol, D.dates, true);
      const lows = {};
      for (const w of M.WINDOWS) { const x = w === window ? stats : M.windowStats(s.value, s.num, t, w, tol, D.dates, false); lows[w] = x ? x.atLow : null; }
      return { f, sector: f.sector, stats, lows, value: s.value[t] };
    });
    const sc = M.sectorContext(items);
    const rows = items.filter((x) => x.value > 0).map(({ f, stats, lows, value }) => {
      const st = cleanStats(stats);
      const share = stats ? sc[f.sector]?.share ?? null : null;
      return {
        sym: f.sym, name: f.name, sector: f.sector, sub: f.sub, cap: capOf(f, t), value: r4(value),
        low: st?.low ?? null, high: st?.high ?? null, median: st?.median ?? null, pctile: st?.pctile ?? null,
        offLow: st ? M.round(value / stats.low - 1, 4) : null, atLow: !!st?.atLow, lows,
        chg: st?.chg || { mult: null, num: null, den: null }, driver: st?.driver ?? null,
        sectorShare: share == null ? null : M.round(share, 4), sectorWide: share != null && share >= M.SECTOR_WIDE
      };
    });
    const sectors = Object.entries(sc).map(([sector, s]) => {
      const ps = items.filter((x) => x.sector === sector && x.stats).map((x) => x.stats.pctile);
      return { sector, n: s.n, atLow: s.atLow, medianPctile: M.round(M.median(ps), 4) };
    }).sort((a, b) => a.sector.localeCompare(b.sector));
    const out = { asOf: D.iso[t], ...base, rows, sectors };
    scanCache.set(key, out);
    return out;
  }

  // ---------- firm detail ----------
  /** Quarter-by-quarter TTM figures from the point-in-time series (as first reported). */
  function quarterTable(fund) {
    if (!fund?.q) return [];
    const ttm = (k) => new Map(M.ttmSeries(fund.q[k]).map((x) => [x[0], x]));
    const rev = ttm("revenue"), eps = ttm("eps"), op = ttm("opIncome"), ocf = ttm("ocf"), capex = ttm("capex"), da = ttm("da"), ni = ttm("netIncome");
    const near = (list, end) => { let best = null; for (const x of list || []) if (Math.abs(M.dayOf(M.numOf(x[0])) - M.dayOf(M.numOf(end))) <= 7 && (!best || x[1] < best[1])) best = x; return best ? best[2] : null; };
    // the cover-page count is dated a few weeks after the quarter end
    const sharesNear = (list, end) => { const e = M.dayOf(M.numOf(end)); let best = null, gap = 1e9; for (const x of list || []) { const g = M.dayOf(M.numOf(x[0])) - e; if (g >= -10 && g <= 75 && Math.abs(g) < gap) { best = x; gap = Math.abs(g); } } return best ? best[2] : null; };
    const ends = (fund.q.revenue?.length ? fund.q.revenue : fund.q.eps || fund.q.netIncome || []).map((x) => [x[1], x[2]]);
    const rows = ends.map(([end, known]) => {
      const r = rev.get(end)?.[2] ?? null, e = eps.get(end)?.[2] ?? null, o = op.get(end)?.[2] ?? null;
      const c = ocf.get(end)?.[2] ?? null, cx = capex.get(end)?.[2] ?? null, d = da.get(end)?.[2] ?? null;
      const debt = near(fund.i.debt, end), cash = near(fund.i.cash, end);
      const netDebt = debt != null || cash != null ? (debt || 0) - (cash || 0) : null;
      const ebitda = o != null && d != null ? o + d : null;
      return {
        end, known, revenueTtm: r, epsTtm: e != null ? M.round(e, 4) : null, netIncomeTtm: ni.get(end)?.[2] ?? null,
        opMarginTtm: r > 0 && o != null ? M.round(o / r, 4) : null, fcfTtm: c != null ? c - (cx || 0) : null,
        netDebt, shares: sharesNear(fund.i.shares, end), ndEbitda: ebitda > 0 && netDebt != null ? M.round(netDebt / ebitda, 3) : null
      };
    });
    rows.forEach((x, i) => {
      const y = rows.slice(0, i).reverse().find((p) => { const g = M.dayOf(M.numOf(x.end)) - M.dayOf(M.numOf(p.end)); return g >= 350 && g <= 380; });
      const ch = (a, b) => (a != null && b != null && b !== 0 ? M.round(a / Math.abs(b) - (b < 0 ? -1 : 1), 4) : null);
      x.revYoY = y ? ch(x.revenueTtm, y.revenueTtm) : null;
      x.epsYoY = y ? ch(x.epsTtm, y.epsTtm) : null;
      x.sharesYoY = y && x.shares > 0 && y.shares > 0 ? M.round(x.shares / y.shares - 1, 4) : null;
      x.opMarginChg = y && x.opMarginTtm != null && y.opMarginTtm != null ? M.round(x.opMarginTtm - y.opMarginTtm, 4) : null;
      x.ndEbitdaChg = y && x.ndEbitda != null && y.ndEbitda != null ? M.round(x.ndEbitda - y.ndEbitda, 3) : null;
    });
    return rows;
  }

  function firm(sym, metric, tol) {
    sym = M.yahooSym(sym); metric = normMetric(metric); tol = tol == null ? lastParams.tol : normTol(tol);
    const D = model(), f = D.bySym.get(sym);
    if (!f) return null;
    const S = series(metric)[f.index], t = D.n - 1;
    const windows = {};
    for (const w of M.WINDOWS) windows[w] = cleanStats(M.windowStats(S.value, S.num, t, w, tol, D.dates, true));
    const allMetrics = {};
    for (const m of M.METRICS) {
      const s = series(m.id)[f.index];
      const p1 = M.windowStats(s.value, s.num, t, "1Y", tol, D.dates, false), p5 = M.windowStats(s.value, s.num, t, "5Y", tol, D.dates, false);
      allMetrics[m.id] = { value: r4(s.value[t]), pctile1Y: p1 ? M.round(p1.pctile, 4) : null, pctile5Y: p5 ? M.round(p5.pctile, 4) : null,
        atLows: M.WINDOWS.filter((w) => M.windowStats(s.value, s.num, t, w, tol, D.dates, false)?.atLow) };
    }
    const all = series(metric);
    let peers = D.firms.filter((x) => x.sym !== sym && x.sub === f.sub), peerGroup = f.sub;
    if (peers.length < 2) { peers = D.firms.filter((x) => x.sym !== sym && x.sector === f.sector); peerGroup = f.sector; }
    peers = peers.map((x) => { const s = all[x.index], st = M.windowStats(s.value, s.num, t, "1Y", tol, D.dates, false); return { sym: x.sym, name: x.name, value: r4(s.value[t]), pctile: st ? M.round(st.pctile, 4) : null }; })
      .filter((x) => x.value != null).sort((a, b) => (a.pctile ?? 2) - (b.pctile ?? 2)).slice(0, 15);
    return {
      sym, name: f.name, sector: f.sector, sub: f.sub, cik: f.cik || F[sym]?.cik || null, added: f.added, cap: capOf(f, t), metric, tol,
      dates: D.iso, value: Array.from(S.value, r4), price: Array.from(f.close, (v) => (v > 0 ? M.sig(v, 5) : null)),
      windows, allMetrics, quarters: quarterTable(f.fund).slice(-12), peers, peerGroup
    };
  }

  // ---------- backtest ----------
  function backtest(p = {}) {
    const metric = normMetric(p.metric), window = normWindow(p.window), tol = normTol(p.tol);
    const D = model();
    const key = `${D.version}|${metric}|${window}|${tol}`;
    if (backtests.has(key)) return backtests.get(key);
    if (!D.n || !D.firms.length) return Promise.resolve({ metric, window, tol, error: "No data yet.", caveats: M.CAVEATS });
    const S = series(metric);
    const U = { dates: D.dates, spy: D.spy, firms: D.firms.map((f, i) => ({ sym: f.sym, sector: f.sector, adj: f.adj, value: S[i].value, num: S[i].num })) };
    const own = !status.building;
    const tick = async (done, total) => {
      if (own) { status.phase = "computing"; progress(done, total); }
      await new Promise((r) => setImmediate(r));
    };
    const pr = M.backtest(U, { metric, window, tol }, tick)
      .catch((e) => { backtests.delete(key); return { metric, window, tol, error: errMsg(e), caveats: M.CAVEATS }; })
      .finally(() => { if (own && !status.building) { status.phase = null; status.done = status.total = 0; push(); } });
    backtests.set(key, pr);
    while (backtests.size > MAX_BACKTESTS) backtests.delete(backtests.keys().next().value);
    return pr;
  }

  // ---------- downloads ----------
  async function loadUniverse(force) {
    if (!force && UNI?.rows?.length && Date.now() - UNI.at < UNIVERSE_TTL) return;
    try {
      const rows = M.parseConstituents(await http.getText(WIKI_URL, { timeoutMs: 30000 }));
      if (rows.length < 400) throw new Error(`only ${rows.length} rows in Wikipedia's table`);
      UNI = { at: Date.now(), rows };
      writeJSON("multiples-universe.json", UNI);
    } catch (e) {
      if (!UNI?.rows?.length) throw new Error(`couldn't read the S&P 500 list from Wikipedia (${errMsg(e)})`);
      status.notes.push(`Wikipedia list not refreshed (${errMsg(e)})`);
    }
  }

  async function chartFull(sym) {
    let last;
    for (let a = 0; a < 2; a++) {
      try {
        const j = await yahoo.chart(sym, { period1: PERIOD1, period2: Math.floor(Date.now() / 1000), interval: "1d", events: "div,split" }, 30000);
        const d = M.chartDaily(j?.chart?.result?.[0]);
        if (!d?.days.length) throw new Error("no prices");
        return d;
      } catch (e) { last = e; if (e.status === 404) break; await sleep(1000); }
    }
    throw last;
  }

  /** Re-key every stored row to a new calendar. */
  function recalendar(dates) {
    const old = P.dates || [];
    if (old.length === dates.length && old[0] === dates[0] && old[old.length - 1] === dates[dates.length - 1]) return;
    const at = new Map(old.map((d, i) => [d, i]));
    for (const s of Object.keys(P.close)) { const row = P.close[s]; P.close[s] = dates.map((d) => { const i = at.get(d); return i == null ? null : row[i]; }); }
    P.dates = dates;
  }

  async function loadPrices(force) {
    const syms = universe().map((r) => r.sym);
    status.phase = "prices";
    progress(0, syms.length + BENCH.length);
    // the calendar: SPY's trading days
    const spy = await chartFull("SPY");
    const dates = spy.days.filter((d) => d >= 20090101);
    recalendar(dates);
    const store = (sym, d) => { P.close[sym] = M.alignTo(P.dates, d.days, d.close); P.divs[sym] = d.divs; P.splits[sym] = d.splits; P.fullAt[sym] = Date.now(); };
    store("SPY", spy);
    try { store("RSP", await chartFull("RSP")); } catch (e) { status.notes.push(`RSP: ${errMsg(e)}`); }
    let done = BENCH.length;
    const due = syms.filter((s) => force || !P.close[s] || !(Date.now() - (P.fullAt[s] || 0) < PRICE_FULL_TTL));
    const fresh = syms.filter((s) => !due.includes(s));
    // quick refresh for the rest: the last 5 days, 20 symbols a request; a re-based history means a full download
    if (fresh.length && (force || Date.now() - (P.quickAt || 0) > QUICK_TTL)) {
      const batches = [];
      for (let i = 0; i < fresh.length; i += SPARK_BATCH) batches.push(fresh.slice(i, i + SPARK_BATCH));
      const at = new Map(P.dates.map((d, i) => [d, i]));
      await pool(batches, 2, async (batch) => {
        let got = null;
        for (let a = 0; a < 2 && !got; a++) { try { got = await yahoo.spark(batch, { range: "5d", interval: "1d" }); } catch { await sleep(800); } }
        if (!got) { status.notes.push("a Yahoo 5-day batch failed"); return; }
        for (const s of batch) {
          const d = M.chartDaily(got[s]);
          if (!d?.days.length) continue;
          if (M.rebased(P.dates, P.close[s], d.days, d.close)) { due.push(s); continue; }
          d.days.forEach((day, k) => { const i = at.get(day); if (i != null) P.close[s][i] = M.sig(d.close[k]); });
        }
        await sleep(Y_PAUSE);
      });
      P.quickAt = Date.now();
    }
    done += fresh.length - due.filter((s) => fresh.includes(s)).length;
    progress(done, syms.length + BENCH.length);
    const failed = [];
    await pool([...new Set(due)], Y_LANES, async (s) => {
      try { store(s, await chartFull(s)); } catch (e) { failed.push(s); }
      progress(++done, syms.length + BENCH.length);
      await sleep(Y_PAUSE);
    });
    if (failed.length) status.notes.push(`no Yahoo prices for ${failed.length}: ${failed.slice(0, 6).join(", ")}`);
    P.asOf = P.dates[P.dates.length - 1] || 0;
    writeJSON("multiples-prices.json", P);
  }

  // SEC: at most ~5 request starts a second across all lanes
  let secNext = 0;
  async function secGet(url, timeoutMs = 30000) {
    const now = Date.now(), at = Math.max(now, secNext);
    secNext = at + SEC_GAP;
    if (at > now) await sleep(at - now);
    return http.getJSON(url, { headers: secHeaders(), timeoutMs });
  }
  async function secText(url) {
    const now = Date.now(), at = Math.max(now, secNext);
    secNext = at + SEC_GAP;
    if (at > now) await sleep(at - now);
    return http.getText(url, { headers: secHeaders(), timeoutMs: 15000 });
  }

  async function cikMap() {
    let tick = readJSON("sec-tickers.json", null);
    if (!tick || Date.now() - tick.at > DAY) {
      const j = await secGet("https://www.sec.gov/files/company_tickers.json");
      tick = { at: Date.now(), map: Object.fromEntries(Object.values(j).map((r) => [String(r.ticker).toUpperCase(), r.cik_str])) };
      writeJSON("sec-tickers.json", tick);
    }
    return tick.map;
  }

  const splitsKey = (s) => (P.splits[s] || []).map((x) => `${x.date}:${x.ratio}`).join(",");
  function fundDue(r, force) {
    const f = F[r.sym];
    if (force || !f) return true;
    const age = Date.now() - (f.at || 0);
    if (f.none) return age > FUND_TTL;
    if (f.splitsKey !== splitsKey(r.sym)) return true;
    if (age > FUND_TTL) return true;
    return age > FUND_SOON && (!f.last || Date.parse(f.last) + FUND_DUE_LAG * DAY < Date.now());
  }

  async function loadFundamentals(force) {
    const rows = universe().filter((r) => P.close[r.sym]);
    const due = rows.filter((r) => fundDue(r, force));
    status.phase = "fundamentals";
    progress(0, due.length);
    if (!due.length) return 0;
    let map = null;
    if (due.some((r) => !r.cik)) { try { map = await cikMap(); } catch (e) { if (e.status === 403) { status.needContact = true; return 0; } } }
    let done = 0, changed = 0, blocked = false, sinceSave = 0;
    const failed = [];
    await pool(due, SEC_LANES, async (r) => {
      if (blocked) return;
      const cik = r.cik || map?.[r.sym] || map?.[r.wsym] || map?.[r.sym.replace(/-/g, ".")];
      try {
        if (!cik) throw Object.assign(new Error("no CIK"), { status: 404 });
        const cf = await secGet(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`, 45000);
        const more = [], prev = PREDECESSOR_CIK[+cik];
        if (prev) {
          try { more.push(await secGet(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(prev).padStart(10, "0")}.json`, 45000)); }
          catch (e) { if (e.status === 403) throw e; }
        }
        const x = M.extractFund(cf, P.splits[r.sym] || [], more);
        F[r.sym] = { cik: String(cik), at: Date.now(), last: x.last, splitsKey: splitsKey(r.sym), q: x.q, i: x.i };
        changed++;
      } catch (e) {
        if (e.status === 403) { blocked = true; status.needContact = true; return; }
        if (e.status === 404) F[r.sym] = { cik: cik ? String(cik) : null, at: Date.now(), none: true };
        else { failed.push(r.sym); if (!status.firstErr) status.firstErr = errMsg(e); }
      }
      progress(++done, due.length);
      if (++sinceSave >= 60) { sinceSave = 0; writeJSON("multiples-fund.json", F); }
    });
    if (!blocked) status.needContact = false;
    if (failed.length) status.notes.push(`SEC company facts failed for ${failed.length}: ${failed.slice(0, 6).join(", ")} (${status.firstErr})`);
    writeJSON("multiples-fund.json", F);
    return changed;
  }

  function build(force = false) {
    if (buildPromise) return buildPromise;
    buildPromise = (async () => {
      status = { building: true, phase: "universe", done: 0, total: 0, error: null, needContact: status.needContact, notes: [] };
      push();
      try {
        await loadUniverse(force);
        await loadPrices(force);
        invalidate();
        await loadFundamentals(force);
        status.phase = "computing"; progress(0, 1);
        invalidate();
        model();
        series("PE");
        builtAt = P.builtAt = Date.now();
        writeJSON("multiples-prices.json", P);
        const cov = coverage(), total = universe().length;
        const notes = status.notes.slice();
        if (status.needContact) notes.unshift("the SEC asks for a contact email (add it on any Company page)");
        report(cov.prices >= total * 0.95 && cov.fundamentals >= total * 0.9 && !notes.length ? "ok" : "warn",
          `${cov.prices} of ${total} with prices · ${cov.fundamentals} with SEC fundamentals${notes.length ? " · " + notes.join(" · ") : ""}`);
      } catch (e) {
        failAt = Date.now();
        status.error = errMsg(e);
        report(P.dates?.length ? "warn" : "bad", `build failed: ${status.error}${P.dates?.length ? " · showing the last good copy" : ""}`);
      } finally {
        const { error, needContact } = status;
        status = { building: false, phase: null, done: 0, total: 0, error, needContact };
        invalidate();
        buildPromise = null;
        push();
      }
    })();
    return buildPromise;
  }

  /** Something to refresh: no data, a new close since the last price read, or a week-old universe. */
  function due() {
    if (!P.dates?.length || !UNI?.rows?.length) return true;
    if (Date.now() - (UNI.at || 0) > UNIVERSE_TTL) return true;
    return (P.asOf || 0) < B.lastCloseYmd() && Date.now() - (P.quickAt || 0) > QUICK_TTL;
  }
  function maybeBuild() {
    if (!buildPromise && due() && (!status.error || Date.now() - failAt > RETRY_MS)) build(false);
  }

  // ---------- context: why might it be cheap ----------
  async function analystsOf(sym, price) {
    const s = sym.replace(/-/g, ".");
    const [target, forecast, surprise] = await Promise.all([
      nasdaq.targetPrice(s).catch(() => null), nasdaq.earningsForecast(s).catch(() => null), nasdaq.earningsSurprise(s).catch(() => null)
    ]);
    return M.parseAnalysts({ target, forecast, surprise }, price);
  }

  async function newsOf(sym, name) {
    const short = WL.shortName(name) || sym;
    const out = [];
    try {
      const xml = await http.getText(searchUrl(`"${short}" stock when:90d`), { timeoutMs: 15000 });
      for (const it of parseFeed(xml, { name: "Google News" }).slice(0, 40))
        out.push({ title: it.title, source: it.publisher, date: new Date(it.ts).toISOString().slice(0, 10), link: it.link, themes: M.tagThemes(it.title) });
    } catch (e) { out.error = errMsg(e); }
    return out;
  }

  function ownStories(sym, name) {
    const stories = ctx.get?.().stories || [];
    const entry = { sym, name, terms: WL.defaultTerms(sym, name || sym) };
    return WL.tagStories(stories, [entry]).filter((s) => s.watch?.length).slice(0, 25)
      .map((s) => ({ title: s.title, source: s.publisher || "Tickerkite", date: new Date(s.updated || Date.now()).toISOString().slice(0, 10), link: s.link, themes: M.tagThemes(s.title), own: true }));
  }

  async function fetchContext(sym, f) {
    const errors = {};
    let filings = [], insiders = null, needContact = false;
    const cik = f.cik || F[sym]?.cik;
    const price = f.close[f.close.length - 1] > 0 ? f.close[f.close.length - 1] : null;
    const secPart = (async () => {
      if (!cik) { errors.filings = "No SEC CIK for this symbol."; return; }
      try {
        const sub = await secGet(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`, 20000);
        filings = M.recentFilings(sub);
        const since = new Date(Date.now() - 180 * DAY).toISOString().slice(0, 10);
        const f4 = SEC.parseSubmissions(sub).form4.filter((x) => x.date >= since).slice(0, 25);
        const parsed = [];
        for (const x of f4) {
          try { parsed.push({ ...SEC.parseForm4(await secText(x.xml)), filed: x.date, url: x.url }); }
          catch (e) { if (e.status === 403) throw e; }
        }
        insiders = { ...SEC.insiderSummary(parsed, 180), filings: f4.length };
      } catch (e) {
        if (e.status === 403) { needContact = true; errors.filings = "The SEC asks for a contact email: add it on any Company page."; }
        else errors.filings = errMsg(e);
      }
    })();
    const [analysts, news] = await Promise.all([
      analystsOf(sym, price).catch((e) => { errors.analysts = errMsg(e); return null; }),
      newsOf(sym, f.name),
      secPart
    ]);
    if (!analysts && !errors.analysts) errors.analysts = "Nasdaq has no analyst data for this symbol.";
    if (news.error) errors.news = news.error;
    return { at: Date.now(), filings, insiders, analysts, news: [...news], errors, needContact };
  }

  let ctxSave = null;
  const saveContextSoon = () => { clearTimeout(ctxSave); ctxSave = setTimeout(() => {
    const keys = Object.keys(CTX).sort((a, b) => CTX[b].at - CTX[a].at);
    for (const k of keys.slice(MAX_CONTEXT)) delete CTX[k];
    writeJSON("multiples-context.json", CTX);
  }, 1500); };
  const ctxInflight = new Map();

  async function context(sym, p = {}) {
    sym = M.yahooSym(sym);
    const D = model(), f = D.bySym.get(sym);
    if (!f) return { ok: false, sym, error: "Not in the S&P 500 list (or no prices yet)." };
    let hit = CTX[sym];
    if (p.force || !hit || Date.now() - hit.at > CONTEXT_TTL || hit.needContact) {
      if (!ctxInflight.has(sym)) ctxInflight.set(sym, fetchContext(sym, f).finally(() => ctxInflight.delete(sym)));
      const fresh = await ctxInflight.get(sym);
      // keep the old filings if the SEC part failed this time
      if (hit && fresh.errors.filings && hit.filings?.length) { fresh.filings = hit.filings; fresh.insiders = hit.insiders; }
      hit = CTX[sym] = fresh;
      saveContextSoon();
    }
    const metric = normMetric(p.metric || lastParams.metric), window = normWindow(p.window || lastParams.window), tol = p.tol == null ? lastParams.tol : normTol(p.tol);
    const S = series(metric)[f.index], t = D.n - 1;
    const win = M.windowStats(S.value, S.num, t, window, tol, D.dates, false);
    const q = quarterTable(f.fund).pop() || null;
    const sc = scan({ metric, window, tol });
    lastParams = { metric, window, tol };
    const sec = sc.sectors.find((s) => s.sector === f.sector);
    const own = ownStories(sym, f.name);
    const seen = new Set();
    const news = [...own, ...hit.news].filter((n) => { const k = n.title.toLowerCase().slice(0, 80); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40);
    const { verdict, flags } = M.verdict({
      fund: q, win, filings: hit.filings, insiders: hit.insiders, analysts: hit.analysts, news,
      sector: sec && win ? { name: f.sector, share: sec.n ? sec.atLow / sec.n : 0, window, metric: M.METRIC[metric].short } : null
    });
    return { ok: true, sym, metric, window, tol, verdict, flags, filings: hit.filings, insiders: hit.insiders, analysts: hit.analysts, news, errors: hit.errors, needContact: !!hit.needContact, fetchedAt: hit.at };
  }

  return { getStatus, build, maybeBuild, scan, firm, context, backtest, model, series, quarterTable, invalidate, _state: () => ({ P, F, UNI, CTX }) };
}

function register(ctx) {
  const api = create(ctx);
  ctx.valuation = api; // the Screener reads each company's P/S percentile from it
  const { ipcMain } = ctx;
  ipcMain.handle("multiples:status", () => { api.maybeBuild(); return api.getStatus(); });
  ipcMain.handle("multiples:build", (_e, force) => { api.build(!!force); return true; });
  ipcMain.handle("multiples:scan", (_e, p) => { api.maybeBuild(); return api.scan(p || {}); });
  ipcMain.handle("multiples:firm", (_e, sym, metric, tol) => api.firm(String(sym || ""), metric, tol));
  ipcMain.handle("multiples:context", async (_e, sym, p) => { try { return await api.context(String(sym || ""), p || {}); } catch (e) { return { ok: false, sym, error: errMsg(e) }; } });
  ipcMain.handle("multiples:backtest", (_e, p) => api.backtest(p || {}));
  ctx.bus?.on?.("prefs:secContact", () => { if (api.getStatus().needContact) api.build(false); });
  const st = api.getStatus();
  ctx.reportHealth?.("multiples", { label: "Valuation lows (Wikipedia + Yahoo + SEC)", at: st.builtAt, level: st.builtAt ? "ok" : "warn", detail: st.builtAt ? `${st.coverage.prices} with prices · ${st.coverage.fundamentals} with SEC fundamentals` : "not built yet (builds when the Screener opens)" });
}

module.exports = { register, create, WIKI_URL };
