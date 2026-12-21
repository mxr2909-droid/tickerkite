// Commodities (CMDTY): futures prices and returns by group. main.js calls register(ctx) once.
//  - IPC channels start with "cmdty:" (the preload only forwards those); pushes "cmdty:update" with the status.
//  - Data: Yahoo Finance's continuous front-month futures ("=F" symbols), 20 symbols a request.
//    Five years of daily closes are read once a day (for percentiles); a 5-day read every 15 minutes keeps the last close fresh.
//  - Continuous front-month series jump when the contract rolls, so returns include roll gaps.
const yahoo = require("./data/yahoo");
const M = require("./cmdty-math");

const MIN = 6e4, HOUR = 36e5;
const FRESH_MS = 15 * MIN;       // the 5-day refresh
const FULL_MS = 20 * HOUR;       // the 5-year read
const BATCH = 14;

// unit: price units as Yahoo quotes them. dp: decimals shown.
const GROUPS = [
  { id: "energy", title: "ENERGY", items: [
    ["CL=F", "WTI", "WTI crude oil", "$/bbl", 2], ["BZ=F", "BRENT", "Brent crude oil", "$/bbl", 2], ["NG=F", "NATGAS", "Natural gas (Henry Hub)", "$/MMBtu", 3],
    ["RB=F", "RBOB", "RBOB gasoline", "$/gal", 4], ["HO=F", "ULSD", "Heating oil / ULSD", "$/gal", 4]] },
  { id: "precious", title: "PRECIOUS METALS", items: [
    ["GC=F", "GOLD", "Gold", "$/oz", 1], ["SI=F", "SILVER", "Silver", "$/oz", 2], ["PL=F", "PLAT", "Platinum", "$/oz", 1], ["PA=F", "PALL", "Palladium", "$/oz", 1]] },
  { id: "industrial", title: "INDUSTRIAL METALS", items: [
    ["HG=F", "COPPER", "Copper", "$/lb", 4], ["ALI=F", "ALUM", "Aluminum", "$/t", 1]] },
  { id: "grains", title: "GRAINS AND OILSEEDS", items: [
    ["ZC=F", "CORN", "Corn", "¢/bu", 2], ["ZW=F", "WHEAT", "Wheat (CBOT)", "¢/bu", 2], ["KE=F", "KCWHT", "Wheat (KC hard red)", "¢/bu", 2], ["ZS=F", "SOY", "Soybeans", "¢/bu", 2],
    ["ZM=F", "SOYMEAL", "Soybean meal", "$/short ton", 1], ["ZL=F", "SOYOIL", "Soybean oil", "¢/lb", 2], ["ZO=F", "OATS", "Oats", "¢/bu", 2], ["ZR=F", "RICE", "Rough rice", "$/cwt", 3]] },
  { id: "softs", title: "SOFTS AND LUMBER", items: [
    ["KC=F", "COFFEE", "Coffee", "¢/lb", 2], ["SB=F", "SUGAR", "Sugar #11", "¢/lb", 2], ["CT=F", "COTTON", "Cotton", "¢/lb", 2], ["OJ=F", "OJ", "Orange juice", "¢/lb", 2],
    ["LBR=F", "LUMBER", "Lumber", "$/1000 bd ft", 1]] },
  { id: "livestock", title: "LIVESTOCK", items: [
    ["LE=F", "CATTLE", "Live cattle", "¢/lb", 3], ["GF=F", "FEEDER", "Feeder cattle", "¢/lb", 3], ["HE=F", "HOGS", "Lean hogs", "¢/lb", 3]] }
];
const ITEMS = GROUPS.flatMap((g) => g.items.map(([sym, code, name, unit, dp]) => ({ sym, code, name, unit, dp, gid: g.id, gtitle: g.title })));
const SYMS = ITEMS.map((i) => i.sym);

// each ratio is f(a, b) over two symbols; diff ratios are spreads (changes are shown as differences)
const RATIOS = [
  { id: "CUAU", code: "CU/AU", name: "Copper / gold", unit: "x1000", a: "HG=F", b: "GC=F", f: (a, b) => (a / b) * 1000, dp: 3, desc: "Pounds of copper per ounce of gold, times 1000. Falls when growth fears outweigh safe-haven demand." },
  { id: "AUAG", code: "AU/AG", name: "Gold / silver", unit: "oz", a: "GC=F", b: "SI=F", f: (a, b) => a / b, dp: 1, desc: "Ounces of silver that buy one ounce of gold. High when investors prefer gold's safety to silver's industrial use." },
  { id: "AUOIL", code: "AU/WTI", name: "Gold / oil (WTI)", unit: "bbl", a: "GC=F", b: "CL=F", f: (a, b) => a / b, dp: 1, desc: "Barrels of WTI that buy one ounce of gold." },
  { id: "BRTWTI", code: "BRT-WTI", name: "Brent minus WTI", unit: "$/bbl", a: "BZ=F", b: "CL=F", f: (a, b) => a - b, dp: 2, diff: true, desc: "The Brent premium over WTI, a read on the Atlantic basin against US inland supply." },
  { id: "CRACK", code: "CRACK", name: "Gasoline crack spread", unit: "$/bbl", a: "RB=F", b: "CL=F", f: (a, b) => a * 42 - b, dp: 2, diff: true, desc: "RBOB gasoline (42 gallons a barrel) minus WTI: the refiner's gross margin on gasoline." },
  { id: "CORNSOY", code: "ZC/ZS", name: "Corn / soybeans", unit: "x", a: "ZC=F", b: "ZS=F", f: (a, b) => a / b, dp: 3, desc: "Corn price over soybean price (both in cents a bushel). Low values favor planting soybeans." },
  { id: "CATHOG", code: "LE/HE", name: "Live cattle / lean hogs", unit: "x", a: "LE=F", b: "HE=F", f: (a, b) => a / b, dp: 2, desc: "Live cattle price over lean hog price (both in cents a pound): beef against pork." }
];
const RATIO = Object.fromEntries(RATIOS.map((r) => [r.id, r]));
const ITEM = Object.fromEntries(ITEMS.map((i) => [i.sym, i]));

const errMsg = (e) => (e?.status ? `HTTP ${e.status}` : e?.name === "AbortError" ? "timed out" : String(e?.message || e));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const toSeries = (r) => { const t = r?.timestamp || [], c = r?.indicators?.quote?.[0]?.close || []; return t.map((x, k) => [x * 1000, c[k]]).filter((p) => p[1] != null && Number.isFinite(p[1])); };

function create(ctx) {
  const send = (ch, d) => ctx.send?.(ch, d);
  let store = ctx.readJSON("cmdty-daily.json", { fullAt: 0, at: 0, series: {} });
  if (!store?.series) store = { fullAt: 0, at: 0, series: {} };
  const maxCache = {};  // key → { at, points } (weekly, all history; memory only)
  const status = { loading: false, builtAt: store.at || null, errors: {}, missing: [] };
  let running = null, snap = null;
  const push = () => { snap = null; send("cmdty:update", { ...status }); };

  async function pull(range) {
    const got = {};
    for (let i = 0; i < SYMS.length; i += BATCH) {
      const part = SYMS.slice(i, i + BATCH);
      try {
        const res = await yahoo.spark(part, { range, interval: "1d" });
        for (const s of part) { const pts = toSeries(res[s]); if (pts.length) got[s] = pts; else status.errors[s] = "no data"; }
      } catch (e) { for (const s of part) status.errors[s] = errMsg(e); }
      if (i + BATCH < SYMS.length) await wait(200);
    }
    return got;
  }

  /** Read prices: the 5-year history once a day (or when forced), otherwise the last 5 days merged in. */
  function refresh(force) {
    if (running) return running;
    const full = force || !Object.keys(store.series).length || Date.now() - store.fullAt > FULL_MS;
    if (!full && Date.now() - store.at < FRESH_MS) return Promise.resolve();
    running = (async () => {
      status.loading = true; status.errors = {}; push();
      const got = await pull(full ? "5y" : "5d");
      if (Object.keys(got).length) {
        const series = { ...store.series };
        for (const [s, pts] of Object.entries(got)) series[s] = full ? pts : M.merge(series[s] || [], pts);
        store = { fullAt: full ? Date.now() : store.fullAt, at: Date.now(), series };
        ctx.writeJSON("cmdty-daily.json", store);
        status.builtAt = store.at;
      }
      status.missing = SYMS.filter((s) => !store.series[s]?.length);
      status.loading = false; push(); report();
    })().catch((e) => { status.errors.build = errMsg(e); status.loading = false; push(); report(); }).finally(() => { running = null; });
    return running;
  }

  const seriesOf = (id) => {
    const r = RATIO[id];
    if (r) return M.combine(store.series[r.a] || [], store.series[r.b] || [], r.f);
    return store.series[id] || [];
  };

  function snapshot() {
    if (snap) return snap;
    const have = Object.keys(store.series).length > 0;
    const groups = GROUPS.map((g) => {
      const items = ITEMS.filter((i) => i.gid === g.id).map((i) => {
        const s = M.stats(store.series[i.sym]);
        return { sym: i.sym, code: i.code, name: i.name, unit: i.unit, dp: i.dp, ...(s ? { ...s, spark: M.sparkline(store.series[i.sym]) } : { last: null }) };
      });
      return { id: g.id, title: g.title, items, med1M: M.median(items.map((x) => x.chg?.["1M"])), med1Y: M.median(items.map((x) => x.chg?.["1Y"])) };
    });
    const ratios = RATIOS.map((r) => {
      const s = seriesOf(r.id), st = M.stats(s, { diff: !!r.diff });
      return { id: r.id, code: r.code, name: r.name, unit: r.unit, dp: r.dp, diff: !!r.diff, desc: r.desc, legs: [r.a, r.b], ...(st ? { ...st, spark: M.sparkline(s) } : { last: null }) };
    });
    snap = { ready: have, status: { ...status }, at: store.at || null, groups, ratios };
    return snap;
  }

  /** One symbol's (or ratio's) series for a range as [[iso, value]]. 3M, 1Y and 5Y come from the daily cache; MAX reads weekly history. */
  async function history(id, range) {
    range = ["3M", "1Y", "5Y", "MAX"].includes(range) ? range : "1Y";
    const r = RATIO[id];
    if (!r && !ITEM[id]) throw new Error("unknown symbol " + id);
    let pts;
    if (range === "MAX") {
      const weekly = async (sym) => {
        const c = maxCache[sym];
        if (c && Date.now() - c.at < 6 * HOUR) return c.points;
        const j = await yahoo.chart(sym, { period1: 0, period2: Math.floor(Date.now() / 1000), interval: "1wk" }, 30000);
        const points = toSeries(j.chart?.result?.[0]);
        if (!points.length) throw new Error("no history for " + sym);
        maxCache[sym] = { at: Date.now(), points };
        return points;
      };
      pts = r ? M.combine(await weekly(r.a), await weekly(r.b), r.f, 7) : await weekly(id);
    } else pts = M.slice(seriesOf(id), range);
    return { id, range, points: pts.map(([t, v]) => [M.iso(t), v]) };
  }

  function report() {
    const miss = status.missing.length, ageH = status.builtAt ? (Date.now() - status.builtAt) / HOUR : null;
    ctx.reportHealth?.("cmdty", { label: "Commodities (Yahoo futures)", at: status.builtAt || null, level: !status.builtAt ? "warn" : miss > 4 ? "bad" : miss || ageH > 6 ? "warn" : "ok",
      detail: status.builtAt ? `${SYMS.length - miss}/${SYMS.length} contracts${miss ? " · missing " + status.missing.join(", ") : ""}` : "not loaded yet (loads when the page opens)" });
  }

  return { refresh, snapshot, history, seriesOf, getStatus: () => ({ ...status }), report, GROUPS, RATIOS };
}

function register(ctx) {
  const api = create(ctx);
  const { ipcMain } = ctx;
  ipcMain.handle("cmdty:status", () => { api.refresh(false); return api.getStatus(); });
  ipcMain.handle("cmdty:snapshot", () => { api.refresh(false); try { return api.snapshot(); } catch (e) { return { ready: false, error: errMsg(e) }; } });
  ipcMain.handle("cmdty:history", async (_e, id, range) => { try { return await api.history(String(id || ""), String(range || "1Y")); } catch (e) { return { id, range, points: [], error: errMsg(e) }; } });
  ipcMain.handle("cmdty:reload", () => { api.refresh(true).catch(() => {}); return true; });
  api.report();
}

module.exports = { register, create, GROUPS, ITEMS, RATIOS, SYMS };
