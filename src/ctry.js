// Countries (CTRY): every country's stock market through its US-listed country ETF, in dollars. main.js calls register(ctx) once.
//  - IPC channels start with "ctry:" (the preload only forwards those); "ctry:update" is pushed when the status changes.
//  - Daily closes (5 years) for the ETFs and each country's currency: Yahoo's batch endpoint, 20 symbols a request, refreshed at most every 15 minutes.
//  - Long weekly history with dividends (adjusted close = total return) for each ETF: Yahoo's chart endpoint, once a day.
//    Used for total returns, the all-time-high drawdown and the chart.
const yahoo = require("./data/yahoo");
const C = require("./ctry-math");

const DAY = 864e5;
const PRICE_MS = 15 * 60e3;
const GAP = 200;

// [ETF, country, group, currency symbol on Yahoo, quote direction, currency code]. "perUSD": the symbol is local currency per dollar (JPY=X).
// "usdPer": dollars per local unit (EURUSD=X). The US has no currency row.
const COUNTRIES = [
  ["SPY", "United States", "Developed"],
  ["EWC", "Canada", "Developed", "CAD=X", "perUSD", "CAD"], ["EWJ", "Japan", "Developed", "JPY=X", "perUSD", "JPY"],
  ["EWA", "Australia", "Developed", "AUDUSD=X", "usdPer", "AUD"], ["EWH", "Hong Kong", "Developed", "HKD=X", "perUSD", "HKD"],
  ["EWS", "Singapore", "Developed", "SGD=X", "perUSD", "SGD"], ["ENZL", "New Zealand", "Developed", "NZDUSD=X", "usdPer", "NZD"],
  ["EIS", "Israel", "Developed", "ILS=X", "perUSD", "ILS"], ["EWU", "United Kingdom", "Developed", "GBPUSD=X", "usdPer", "GBP"],
  ["EIRL", "Ireland", "Developed", "EURUSD=X", "usdPer", "EUR"], ["EWN", "Netherlands", "Developed", "EURUSD=X", "usdPer", "EUR"],
  ["EWK", "Belgium", "Developed", "EURUSD=X", "usdPer", "EUR"], ["EWD", "Sweden", "Developed", "SEK=X", "perUSD", "SEK"],
  ["EDEN", "Denmark", "Developed", "DKK=X", "perUSD", "DKK"], ["NORW", "Norway", "Developed", "NOK=X", "perUSD", "NOK"],
  ["EFNL", "Finland", "Developed", "EURUSD=X", "usdPer", "EUR"], ["EWG", "Germany", "Developed", "EURUSD=X", "usdPer", "EUR"],
  ["EWQ", "France", "Developed", "EURUSD=X", "usdPer", "EUR"], ["EWL", "Switzerland", "Developed", "CHF=X", "perUSD", "CHF"],
  ["EWO", "Austria", "Developed", "EURUSD=X", "usdPer", "EUR"], ["EWP", "Spain", "Developed", "EURUSD=X", "usdPer", "EUR"],
  ["EWI", "Italy", "Developed", "EURUSD=X", "usdPer", "EUR"],
  ["MCHI", "China", "Emerging", "CNY=X", "perUSD", "CNY"], ["INDA", "India", "Emerging", "INR=X", "perUSD", "INR"],
  ["EWT", "Taiwan", "Emerging", "TWD=X", "perUSD", "TWD"], ["EWY", "South Korea", "Emerging", "KRW=X", "perUSD", "KRW"],
  ["EIDO", "Indonesia", "Emerging", "IDR=X", "perUSD", "IDR"], ["THD", "Thailand", "Emerging", "THB=X", "perUSD", "THB"],
  ["EWM", "Malaysia", "Emerging", "MYR=X", "perUSD", "MYR"], ["EPHE", "Philippines", "Emerging", "PHP=X", "perUSD", "PHP"],
  ["EWZ", "Brazil", "Emerging", "BRL=X", "perUSD", "BRL"], ["EWW", "Mexico", "Emerging", "MXN=X", "perUSD", "MXN"],
  ["ECH", "Chile", "Emerging", "CLP=X", "perUSD", "CLP"], ["EPU", "Peru", "Emerging", "PEN=X", "perUSD", "PEN"],
  ["EZA", "South Africa", "Emerging", "ZAR=X", "perUSD", "ZAR"], ["KSA", "Saudi Arabia", "Emerging", "SAR=X", "perUSD", "SAR"],
  ["UAE", "United Arab Emirates", "Emerging", "AED=X", "perUSD", "AED"], ["QAT", "Qatar", "Emerging", "QAR=X", "perUSD", "QAR"],
  ["TUR", "Turkey", "Emerging", "TRY=X", "perUSD", "TRY"], ["EPOL", "Poland", "Emerging", "PLN=X", "perUSD", "PLN"],
  ["GREK", "Greece", "Emerging", "EURUSD=X", "usdPer", "EUR"],
  ["VNM", "Vietnam", "Frontier", "VND=X", "perUSD", "VND"], ["ARGT", "Argentina", "Frontier", "ARS=X", "perUSD", "ARS"],
  ["KWT", "Kuwait", "Frontier", "KWD=X", "perUSD", "KWD"]
];
// Dropped because Yahoo has no data (delisted or closed): PGAL (Portugal), GXG (Colombia). No other single-country frontier ETF could be verified.
const GROUPS = ["Developed", "Emerging", "Frontier"];
const errMsg = (e) => (e?.status ? `HTTP ${e.status}` : e?.name === "AbortError" ? "timed out" : String(e?.message || e));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fxSyms = [...new Set(COUNTRIES.map((c) => c[3]).filter(Boolean))];
const etfSyms = COUNTRIES.map((c) => c[0]);

function create(ctx) {
  const send = (ch, d) => ctx.send?.(ch, d);
  let prices = ctx.readJSON("ctry-prices.json", { at: 0, data: {} });   // sym → [[ms, close]] (ETFs and currencies)
  let weekly = ctx.readJSON("ctry-weekly.json", { at: 0, data: {} });   // etf → [[ms, adjclose, close]]
  const status = { loading: false, history: false, step: "", done: 0, of: 0, builtAt: prices.at || 0, weeklyAt: weekly.at || 0, errors: {} };
  let snap = null, pricing = null, histing = null;
  const push = () => { snap = null; send("ctry:update", { ...status }); };

  async function loadPrices() {
    if (pricing) return pricing;
    pricing = (async () => {
      const all = [...etfSyms, ...fxSyms], data = { ...prices.data };
      status.loading = true; status.errors = { ...status.errors, prices: undefined }; status.of = all.length; status.done = 0; status.step = "prices"; push();
      let failed = 0;
      for (let i = 0; i < all.length; i += 20) {
        const batch = all.slice(i, i + 20);
        try {
          const res = await yahoo.spark(batch, { range: "5y", interval: "1d" });
          for (const [s, r] of Object.entries(res)) {
            const t = r.timestamp || [], c = r.indicators?.quote?.[0]?.close || [];
            const pts = t.map((x, k) => [x * 1000, c[k]]).filter((p) => p[1] != null);
            if (pts.length) data[s] = pts;
          }
        } catch (e) { failed += batch.length; status.errors.prices = errMsg(e); }
        status.done = Math.min(all.length, i + 20); push();
        await wait(GAP);
      }
      if (data.SPY?.length) { prices = { at: Date.now(), data }; ctx.writeJSON("ctry-prices.json", prices); status.builtAt = prices.at; }
      if (!failed) delete status.errors.prices;
    })().catch((e) => { status.errors.prices = errMsg(e); }).finally(() => { pricing = null; status.loading = false; status.step = ""; push(); report(); });
    return pricing;
  }

  /** Weekly adjusted history for every ETF (one request each, once a day). period1 = 0 because range=max comes back monthly. */
  async function loadWeekly(force) {
    if (histing) return histing;
    if (!force && Date.now() - weekly.at < DAY && etfSyms.every((s) => weekly.data[s])) return;
    histing = (async () => {
      status.history = true; delete status.errors.weekly; push();
      const data = { ...weekly.data };
      let failed = 0;
      for (const s of etfSyms) {
        try { const w = await fetchWeekly(s); if (w.length) data[s] = w; else failed++; } catch (e) { failed++; status.errors.weekly = errMsg(e); }
        await wait(GAP);
      }
      if (Object.keys(data).length) { weekly = { at: failed ? weekly.at : Date.now(), data }; ctx.writeJSON("ctry-weekly.json", weekly); status.weeklyAt = weekly.at; }
      push();
    })().catch((e) => { status.errors.weekly = errMsg(e); }).finally(() => { histing = null; status.history = false; push(); report(); });
    return histing;
  }
  async function fetchWeekly(sym) {
    const j = await yahoo.chart(sym, { period1: 0, period2: Math.floor(Date.now() / 1000), interval: "1wk", events: "div" }, 30000);
    const r = j.chart?.result?.[0];
    if (!r?.timestamp) return [];
    const adj = r.indicators?.adjclose?.[0]?.adjclose || [], close = r.indicators?.quote?.[0]?.close || [], out = [];
    r.timestamp.forEach((t, i) => { const c = close[i], a = adj[i] ?? c; if (c != null && a != null) out.push([t * 1000, a, c]); });
    return out;
  }

  const maybeBuild = () => {
    if (!pricing && Date.now() - prices.at > PRICE_MS) loadPrices().then(() => loadWeekly(false)).catch(() => {});
    else if (!pricing && !histing && (Date.now() - weekly.at > DAY || !etfSyms.every((s) => weekly.data[s]))) loadWeekly(false).catch(() => {});
  };

  function row(c, spy1y) {
    const [sym, name, group, fxSym, dir, ccy] = c;
    const daily = prices.data[sym], w = weekly.data[sym];
    if (!daily?.length) return { sym, name, group, ok: false };
    const r = C.periodReturns(daily, w), dd = C.drawdown(w, r.last);
    let fx = null;
    if (fxSym && prices.data[fxSym]?.length) {
      const pts = prices.data[fxSym], t = daily[daily.length - 1][0];
      const y1 = C.fxReturn(pts, dir, C.monthsBack(t, 12)), rate = pts[pts.length - 1][1];
      fx = { sym: fxSym, ccy, dir, rate, perUSD: C.perUSD(rate, dir), y1, m1: C.fxReturn(pts, dir, C.monthsBack(t, 1)), ytd: C.fxReturn(pts, dir, Date.UTC(new Date(t).getUTCFullYear(), 0, 1) - 1) };
    }
    return { sym, name, group, ok: true, last: r.last, asOf: r.asOf, d1: r.d1, w1: r.w1, m1: r.m1, m3: r.m3, ytd: r.ytd, y1: r.y1, y3: r.y3,
      vsUS: sym !== "SPY" && r.y1 != null && spy1y != null ? r.y1 - spy1y : null,
      fx, local1y: fx ? C.localReturn(r.y1, fx.y1) : null, total: !!w,
      dd: dd?.dd ?? null, ddDate: dd?.highDate ?? null, pctile: dd?.pctile ?? null };
  }

  function snapshot() {
    if (snap) return snap;
    const spy = C.periodReturns(prices.data.SPY || [], weekly.data.SPY).y1;
    const rows = COUNTRIES.map((c) => row(c, spy)).filter((r) => r.ok);
    const groups = {};
    for (const g of GROUPS) groups[g] = C.groupStats(rows.filter((r) => r.group === g));
    snap = { ready: rows.length > 0 && !!prices.data.SPY, status: { ...status }, rows, groups, pricesAt: prices.at || null, weeklyAt: weekly.at || null,
      missing: COUNTRIES.filter((c) => !prices.data[c[0]]).map((c) => c[0]) };
    return snap;
  }

  async function detail(sym) {
    const c = COUNTRIES.find((x) => x[0] === sym);
    if (!c) return { sym, error: "unknown country" };
    for (const s of new Set([sym, "SPY"])) {
      if (!weekly.data[s]) { try { const w = await fetchWeekly(s); if (w.length) weekly.data[s] = w; } catch (e) { return { sym, error: errMsg(e) }; } }
    }
    const strip = (w) => (w || []).map((r) => [new Date(r[0]).toISOString().slice(0, 10), r[1]]);
    const fx = c[3] ? prices.data[c[3]] : null;
    return { sym, name: c[1], pts: strip(weekly.data[sym]), spy: strip(weekly.data.SPY),
      fx: fx ? { ccy: c[5], dir: c[4], pts: fx.map((p) => [new Date(p[0]).toISOString().slice(0, 10), C.perUSD(p[1], c[4])]) } : null };
  }

  function report() {
    const bad = Object.keys(status.errors).filter((k) => status.errors[k]).length, miss = etfSyms.filter((s) => !prices.data[s]).length;
    ctx.reportHealth?.("ctry", { label: "Countries (Yahoo country ETFs)", at: status.builtAt || null, level: !status.builtAt ? "warn" : miss > 5 ? "bad" : bad || miss ? "warn" : "ok",
      detail: status.builtAt ? `${etfSyms.length - miss}/${etfSyms.length} ETFs${status.weeklyAt ? "" : " · long history loading"}${bad ? " · " + Object.values(status.errors).filter(Boolean).join(", ") : ""}` : "not loaded yet (loads when the page opens)" });
  }

  return { loadPrices, loadWeekly, maybeBuild, snapshot, detail, getStatus: () => ({ ...status }), report };
}

function register(ctx) {
  const api = create(ctx);
  const { ipcMain } = ctx;
  ipcMain.handle("ctry:status", () => { api.maybeBuild(); return api.getStatus(); });
  ipcMain.handle("ctry:snapshot", () => { api.maybeBuild(); try { return api.snapshot(); } catch (e) { return { ready: false, error: errMsg(e) }; } });
  ipcMain.handle("ctry:detail", async (_e, sym) => { try { return await api.detail(String(sym || "").toUpperCase()); } catch (e) { return { sym, error: errMsg(e) }; } });
  ipcMain.handle("ctry:reload", () => { api.loadPrices().then(() => api.loadWeekly(true)).catch(() => {}); return true; });
  api.report();
}

module.exports = { register, create, COUNTRIES, GROUPS };
