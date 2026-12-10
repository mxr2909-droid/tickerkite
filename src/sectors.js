// Sectors page (SEC): main-process side. main.js calls register(ctx) once at startup; IPC channels start with
// "sectors:" (and "fintech:", kept for the Fintech deep dive's old callers).
//  - Who is in a sector: src/sectors-universe.js. GICS sectors are read from Wikipedia's S&P 500 list (the same parser
//    and cache as the Valuation lows page: src/multiples-math.js parseConstituents, multiples-universe.json, re-read
//    weekly), grouped into sub-sectors by GICS sub-industry, plus a few hand-picked add-ons. Semiconductors and
//    Aerospace & defense are fixed lists; Fintech is src/fintech-universe.js.
//  - Names and market caps come from Nasdaq's stock screener: one download serves every sector for 12 hours (its
//    prices can be a session old, so the cap is scaled by Yahoo's price).
//  - Prices: about three years of daily closes for every company and benchmark from Yahoo's batch chart endpoint,
//    20 symbols a request, two requests at a time with short pauses, and only one sector downloading at a time. The full
//    download runs at most once a day after the US close (or when the list gained a symbol); otherwise only the last 5
//    days are re-read (for today's price), at most every 10 minutes while the page asks.
//  - One calendar: SPY's trading days. A company that listed later has nulls before its first close.
//  - Lazy and per sector: nothing is fetched until a sector is opened. Each sector keeps its own cache file
//    (sector-<id>-cache.json; Fintech keeps fintech-cache.json), about 3 years × its ~40–90 symbols.
// The arithmetic (returns, indexes, sub-sector tables, deals, news) is in renderer/sectorstats.js.
const nasdaq = require("./data/nasdaq");
const yahoo = require("./data/yahoo");
const http = require("./data/http");
const { barsFromChart } = require("./markets");
const { baseName, yahooSymbol, firmNow, nyYmd } = require("./sectormap");
const B = require("./breadth");
const M = require("./multiples-math");
const SU = require("./sectors-universe");
const FU = require("./fintech-universe");
const { periodStart } = require("../renderer/sectorstats");

const BATCH = 20, LANES = 2, PAUSE = 250;
const CAPS_TTL = 12 * 3600e3, QUICK_TTL = 10 * 60e3, RETRY_MS = 60e3, UNIVERSE_TTL = 7 * 864e5;
const CALENDAR = "SPY";
const MARGIN_DAYS = 14; // kept before the 3Y start so the 3Y reference close is always on the calendar
const { WIKI_URL } = require("./multiples"); // the same page and parser as the Valuation lows page

// ---------- pure helpers (tested) ----------
const num = (s) => { const v = parseFloat(String(s ?? "").replace(/[$,%\s]/g, "")); return Number.isFinite(v) ? v : null; };
/** Five significant digits: small enough for the cache and the IPC payload, fine enough for a day's move. */
const sig = (v) => (v == null || !Number.isFinite(+v) || +v <= 0 ? null : +(+v).toPrecision(5));
const isoOf = (n) => `${Math.floor(n / 10000)}-${String(Math.floor(n / 100) % 100).padStart(2, "0")}-${String(n % 100).padStart(2, "0")}`;
const numOf = (iso) => +String(iso).replace(/-/g, "");

/** Nasdaq screener rows → { SYM: { name, cap, price, d1 } } for the symbols asked for. */
function capsFromScreener(rows, syms) {
  const want = new Set(syms), out = {};
  for (const r of rows || []) {
    const sym = yahooSymbol(String(r.symbol || "").trim());
    if (!want.has(sym)) continue;
    const cap = num(r.marketCap), price = num(r.lastsale);
    out[sym] = { name: baseName(r.name), cap: cap > 0 ? cap : null, price: price > 0 ? price : null, d1: num(r.pctchange) };
  }
  return out;
}

/** The first calendar day kept: three years and two weeks before `today` (yyyymmdd). */
const keepFrom = (today) => { const t = Date.parse(periodStart(isoOf(today), "3Y")) - MARGIN_DAYS * 864e5; return numOf(new Date(t).toISOString().slice(0, 10)); };

/** Daily bars by symbol → { dates (yyyymmdd), closes: { SYM: [close|null] } } on the calendar's trading days from `from`
 *  through `to`. Symbols with no close on the calendar are left out. */
function alignHistory(barsBySym, calBars, from, to) {
  const byDay = (bars) => { const m = new Map(); for (const b of bars || []) { const d = B.ymdOf(b.t); if (d >= from && d <= to && b.close > 0) m.set(d, b.close); } return m; };
  const dates = [...byDay(calBars).keys()].sort((a, b) => a - b), closes = {};
  for (const [s, bars] of Object.entries(barsBySym || {})) {
    const m = byDay(bars), row = dates.map((d) => sig(m.get(d)));
    if (row.some((v) => v != null)) closes[s] = row;
  }
  return { dates, closes };
}

/** Fold the last few days of bars into the store: new trading days of the calendar are appended, existing days
 *  overwritten (today's close keeps moving until the close), days before `from` dropped. Returns a new store. */
function mergeRecent(store, barsBySym, calBars, from, to) {
  const dates = [...(store?.dates || [])], closes = {};
  for (const [s, row] of Object.entries(store?.closes || {})) closes[s] = [...row];
  const last = dates[dates.length - 1] || 0;
  for (const b of calBars || []) { const d = B.ymdOf(b.t); if (d > last && d <= to && b.close > 0 && !dates.includes(d)) dates.push(d); }
  dates.sort((a, b) => a - b);
  const at = new Map(dates.map((d, i) => [d, i]));
  for (const s of Object.keys(closes)) while (closes[s].length < dates.length) closes[s].push(null);
  for (const [s, bars] of Object.entries(barsBySym || {})) {
    if (!closes[s]) continue; // a symbol new to the store waits for the next full download
    for (const b of bars || []) { const i = at.get(B.ymdOf(b.t)); if (i != null && b.close > 0) closes[s][i] = sig(b.close); }
  }
  const cut = dates.findIndex((d) => d >= from);
  if (cut > 0) { dates.splice(0, cut); for (const s of Object.keys(closes)) closes[s].splice(0, cut); }
  return { dates, closes };
}

/** A GICS sector's companies from Wikipedia's S&P 500 rows (parseConstituents): { companies: [{ sym, sub, name, src }],
 *  unmapped: [sub-industries no sub-sector lists, sent to the fallback], dupes: [second share classes left out] }.
 *  Each company goes to symSub[sym], else the sub-sector whose `gics` list has its sub-industry, else `fallback`.
 *  One share class per company (same SEC CIK: the first listed stays, GOOGL over GOOG). Add-ons follow, unless the
 *  S&P 500 already has them. Curated and Fintech sectors return their fixed rows. */
function buildUniverse(sector, constituents) {
  if (sector.kind !== "gics") return { companies: (sector.rows || []).map(([sym, sub, name]) => ({ sym, sub, name, src: "list" })), unmapped: [], dupes: [] };
  const want = String(sector.gics).toLowerCase(), bySub = new Map();
  for (const s of sector.subsectors) for (const g of s.gics || []) bySub.set(g.toLowerCase(), s.id);
  const ids = new Set(sector.subsectors.map((s) => s.id)), exclude = new Set(sector.exclude || []);
  const companies = [], unmapped = new Set(), dupes = [], seen = new Set(), ciks = new Set();
  for (const r of constituents || []) {
    if (String(r.sector || "").trim().toLowerCase() !== want || !r.sym || exclude.has(r.sym) || seen.has(r.sym)) continue;
    if (r.cik && ciks.has(r.cik)) { dupes.push(r.sym); continue; }
    let sub = sector.symSub?.[r.sym] || bySub.get(String(r.sub || "").trim().toLowerCase());
    if (!sub || !ids.has(sub)) { if (!sector.symSub?.[r.sym]) unmapped.add(r.sub || "(none)"); sub = sector.fallback; }
    seen.add(r.sym); if (r.cik) ciks.add(r.cik);
    companies.push({ sym: r.sym, sub, name: r.name || r.sym, src: "sp500" });
  }
  for (const [sym, sub, name] of sector.addons || []) {
    if (seen.has(sym) || exclude.has(sym) || !ids.has(sub)) continue;
    seen.add(sym);
    companies.push({ sym, sub, name, src: "addon" });
  }
  return { companies, unmapped: [...unmapped], dupes };
}

/** Every symbol to download: benchmarks first (SPY, the calendar, leads), then the companies. */
const symbolsOf = (uni) => [...new Set([...(uni.benchmarks || []).map((b) => b.sym), ...(uni.companies || []).map((c) => c.sym)])];

const FINTECH = { id: "fintech", subsectors: FU.SUBSECTORS, companies: FU.COMPANIES, benchmarks: FU.BENCHMARKS };

/** What sectors:get sends (see renderer/sectorstats.js for the shape). `uni` is { id, subsectors, companies,
 *  benchmarks } (Fintech's by default). cap = Nasdaq's market cap scaled by the latest close; price and d1 (today's %)
 *  from the last two closes, or Nasdaq's figures when the latest day has no close. */
function snapshot(C, status = {}, uni = FINTECH) {
  const dates = C.dates || [], closes = C.closes || {}, caps = C.caps || {}, end = dates.length - 1;
  const lastOf = (row) => { for (let i = row.length - 1; i >= 0; i--) if (row[i] > 0) return row[i]; return null; };
  const companies = [], missing = [];
  for (const c of uni.companies || []) {
    const row = closes[c.sym], n = caps[c.sym];
    if (!row && !n) { missing.push(c.sym); continue; }
    const live = row && row[end] > 0 && row[end - 1] > 0 ? { price: row[end], prev: row[end - 1] } : null;
    let cap = null, price = row ? lastOf(row) : null, d1 = null;
    if (n?.cap > 0 && n.price > 0) { const f = firmNow({ cap: n.cap, price: n.price, d1: n.d1 }, null, live); cap = f.cap; price = f.price; d1 = f.ret["1D"]; }
    else { price ??= n?.price ?? null; d1 = live ? (live.price / live.prev - 1) * 100 : n?.d1 ?? null; }
    if (!row) missing.push(c.sym);
    companies.push({ sym: c.sym, sub: c.sub, name: n?.name || c.name, cap: cap > 0 ? Math.round(cap) : null, price, d1: d1 != null && Number.isFinite(d1) ? +d1.toFixed(3) : null });
  }
  const benchmarks = (uni.benchmarks || []).filter((b) => closes[b.sym]).map((b) => ({ sym: b.sym, name: b.name }));
  const keep = new Set([...companies.map((c) => c.sym), ...benchmarks.map((b) => b.sym)]), out = {};
  for (const s of keep) if (closes[s]) out[s] = closes[s];
  return {
    id: uni.id, subsectors: uni.subsectors, companies, benchmarks, dates: dates.map(isoOf), closes: out, missing, unmapped: uni.unmapped || [],
    fetchedAt: C.fetchedAt || 0, loading: !!status.loading, progress: status.progress ?? null, error: status.error || null
  };
}

// ---------- fetching ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run fn(batch, bars by symbol) over `syms`, 20 per Yahoo request, two requests at a time with a short pause
 *  between one lane's requests (the same pacing as the sector map's history). Returns how many batches failed. */
async function batches(syms, params, fn) {
  const list = [];
  for (let i = 0; i < syms.length; i += BATCH) list.push(syms.slice(i, i + BATCH));
  let next = 0, failed = 0;
  await Promise.all(Array.from({ length: LANES }, async () => {
    while (next < list.length) {
      const batch = list[next++];
      if (next > LANES) await sleep(PAUSE);
      let got = null;
      for (let attempt = 0; attempt < 2 && !got; attempt++) {
        try { got = await yahoo.spark(batch, params); } catch { await sleep(800); }
      }
      if (!got) { failed++; fn(batch, {}); continue; }
      const bars = {};
      for (const s of batch) { const b = got[s] ? barsFromChart({ chart: { result: [got[s]] } })?.bars : null; if (b?.length) bars[s] = b; }
      fn(batch, bars);
    }
  }));
  return failed;
}

// one Nasdaq screener download (every US stock) serves every sector for CAPS_TTL
let SCREENER = null, screenerInflight = null;
async function screenerRows() {
  if (SCREENER && Date.now() - SCREENER.at < CAPS_TTL) return SCREENER.rows;
  screenerInflight ||= nasdaq.screener().then((r) => { SCREENER = { at: Date.now(), rows: r?.data?.rows || [] }; return SCREENER.rows; }).finally(() => { screenerInflight = null; });
  return screenerInflight;
}

/** Names and market caps from Nasdaq for a list of symbols. */
async function loadCaps(syms, label = "sector") {
  const caps = capsFromScreener(await screenerRows(), syms);
  if (!Object.keys(caps).length) throw new Error(`Nasdaq returned none of the ${label} companies`);
  return caps;
}

/** Three years of daily closes for every symbol (SPY first: the calendar). onProgress(0..1) after each request. */
async function loadHistory(syms, onProgress, now = new Date()) {
  const bars = {}, total = Math.ceil(syms.length / BATCH);
  let done = 0;
  const failed = await batches(syms, { range: "5y", interval: "1d" }, (batch, got) => { Object.assign(bars, got); onProgress?.(++done / total); });
  const cal = bars[CALENDAR];
  if (!cal?.length) throw new Error("Yahoo returned no prices for SPY");
  const today = nyYmd(now);
  return { ...alignHistory(bars, cal, keepFrom(today), today), failed };
}

/** The last 5 days for every symbol, folded into `store`. */
async function loadRecent(store, syms, now = new Date()) {
  const bars = {};
  const failed = await batches(syms, { range: "5d", interval: "1d" }, (batch, got) => Object.assign(bars, got));
  if (!bars[CALENDAR]?.length) throw new Error("Yahoo returned no prices for SPY");
  const today = nyYmd(now);
  return { ...mergeRecent(store, bars, bars[CALENDAR], keepFrom(today), today), failed };
}

/** A short fingerprint of a sector's membership rules, so editing sectors-universe.js rebuilds the cached list. */
const ruleSig = (s) => JSON.stringify([s.gics, s.subsectors.map((x) => [x.id, x.gics]), s.symSub, s.addons, s.exclude, s.fallback, s.rows]);

function register(ctx) {
  const { ipcMain, send, readJSON, writeJSON } = ctx;
  const S = new Map(); // id → { C, inflight, status, failAt }
  let lane = Promise.resolve(); // one sector downloads at a time
  let CON = null; // Wikipedia's S&P 500 rows { at, rows }, shared with the Valuation lows page's cache file

  const fileOf = (id) => (id === "fintech" ? "fintech-cache.json" : `sector-${id}-cache.json`);
  function state(id) {
    if (!S.has(id)) {
      // C: { caps: { SYM: { name, cap, price, d1 } }, capsAt, dates: [yyyymmdd], closes: { SYM: [close|null] }, syms (symbols
      //      the last full download asked for), fullAsOf (the last close it covered), fullAt, quickAt, fetchedAt,
      //      uni: { at, src (constituents' date), rules, companies, unmapped } for GICS sectors }
      const C = { caps: {}, capsAt: 0, dates: [], closes: {}, syms: null, fullAsOf: 0, fullAt: 0, quickAt: 0, fetchedAt: 0, uni: null, ...(readJSON(fileOf(id), null) || {}) };
      S.set(id, { C, inflight: null, status: { loading: false, progress: null, error: null }, failAt: 0 });
    }
    return S.get(id);
  }
  /** The sector's universe as snapshot() takes it. GICS sectors use the list cached in their file until it is rebuilt. */
  function uniOf(id) {
    const sec = SU.get(id);
    if (sec.kind === "fintech") return FINTECH;
    const base = { id, subsectors: sec.subsectors.map(({ id: i, name, blurb, color }) => ({ id: i, name, blurb, color })), benchmarks: sec.benchmarks };
    if (sec.kind === "curated") return { ...base, companies: buildUniverse(sec).companies };
    const u = state(id).C.uni;
    return { ...base, companies: u?.companies || [], unmapped: u?.unmapped || [] };
  }

  async function constituents() {
    CON ||= readJSON("multiples-universe.json", null);
    if (CON?.rows?.length >= 400 && Date.now() - (CON.at || 0) < UNIVERSE_TTL) return { con: CON };
    try {
      const rows = M.parseConstituents(await http.getText(WIKI_URL, { timeoutMs: 30000 }));
      if (rows.length < 400) throw new Error(`only ${rows.length} rows in Wikipedia's table`);
      CON = { at: Date.now(), rows };
      writeJSON("multiples-universe.json", CON);
      return { con: CON };
    } catch (e) {
      const msg = String(e?.message || e).slice(0, 160);
      if (!CON?.rows?.length) throw new Error(`couldn't read the S&P 500 list from Wikipedia (${msg})`);
      return { con: CON, note: `S&P 500 list not refreshed (${msg})` };
    }
  }

  const snap = (id) => { const st = state(id); return snapshot(st.C, st.status, uniOf(id)); };
  const push = (id) => { const s = snap(id); send("sectors:update", s); if (id === "fintech") send("fintech:update", s); };
  const report = (id, level, detail) => {
    const sec = SU.get(id);
    ctx.reportHealth?.(id === "fintech" ? "fintech" : `sector-${id}`, { label: id === "fintech" ? "Fintech (Nasdaq + Yahoo)" : `Sectors: ${sec.name} (${sec.kind === "gics" ? "Wikipedia + " : ""}Nasdaq + Yahoo)`, at: state(id).C.fetchedAt, level, detail });
  };
  const due = (id) => {
    const { C } = state(id), sec = SU.get(id), uni = uniOf(id);
    const uniDue = sec.kind === "gics" && (!C.uni?.companies?.length || C.uni.rules !== ruleSig(sec) || Date.now() - (C.uni.at || 0) > UNIVERSE_TTL);
    const capsDue = !Object.keys(C.caps || {}).length || Date.now() - C.capsAt > CAPS_TTL;
    const have = C.syms ? new Set(C.syms) : null; // an older cache without the list waits for the next daily download
    const fullDue = !C.dates?.length || !(C.fullAsOf >= B.lastCloseYmd()) || (!!have && uni.companies.length > 0 && symbolsOf(uni).some((s) => !have.has(s)));
    const quickDue = Date.now() - (C.quickAt || 0) > QUICK_TTL;
    return { uniDue, capsDue, fullDue, quickDue, any: uniDue || capsDue || fullDue || quickDue };
  };

  function refresh(id, force) {
    const st = state(id);
    if (st.inflight) return st.inflight;
    const sec = SU.get(id);
    st.status = { loading: true, progress: null, error: null };
    push(id);
    const job = async () => {
      const notes = [];
      try {
        if (sec.kind === "gics" && (force || due(id).uniDue)) {
          const { con, note } = await constituents();
          if (note) notes.push(note);
          if (force || !st.C.uni?.companies?.length || st.C.uni.rules !== ruleSig(sec) || st.C.uni.src !== con.at || Date.now() - (st.C.uni.at || 0) > UNIVERSE_TTL) {
            const u = buildUniverse(sec, con.rows);
            if (!u.companies.length) throw new Error(`no ${sec.name} companies in Wikipedia's S&P 500 list`);
            st.C = { ...st.C, uni: { at: Date.now(), src: con.at, rules: ruleSig(sec), companies: u.companies, unmapped: u.unmapped } };
          } else st.C.uni = { ...st.C.uni, at: Date.now() };
          push(id);
        }
        const uni = uniOf(id), syms = symbolsOf(uni), d = due(id);
        if (force || d.capsDue) {
          try { st.C = { ...st.C, caps: await loadCaps(uni.companies.map((c) => c.sym), sec.word), capsAt: Date.now() }; }
          catch (e) { notes.push(`Nasdaq market caps failed (${String(e.message || e)})`); }
        }
        let failed = 0;
        if (d.fullDue) {
          st.status.progress = 0; push(id);
          const h = await loadHistory(syms, (p) => { st.status.progress = p; push(id); });
          const had = Object.keys(st.C.closes || {}).length, have = Object.keys(h.closes).length;
          // keep the last good copy if this download came back mostly empty
          if (had && h.failed && have < had * 0.8) throw new Error(`only ${have} of ${had} symbols answered`);
          st.C = { ...st.C, dates: h.dates, closes: h.closes, syms, fullAsOf: B.lastCloseYmd(), fullAt: Date.now(), quickAt: Date.now() };
          failed = h.failed;
        } else if (force || d.quickDue) {
          const r = await loadRecent(st.C, syms);
          st.C = { ...st.C, dates: r.dates, closes: r.closes, quickAt: Date.now() };
          failed = r.failed;
        }
        st.C.fetchedAt = Date.now();
        writeJSON(fileOf(id), st.C);
        const s = snapshot(st.C, {}, uni), total = uni.companies.length, withPx = total - s.missing.length;
        if (failed) notes.push(`${failed} Yahoo request${failed === 1 ? "" : "s"} failed`);
        if (s.unmapped.length) notes.push(`sub-industries without a sub-sector: ${s.unmapped.join(", ")}`);
        report(id, withPx >= total * 0.9 && !notes.length ? "ok" : "warn",
          `${withPx} of ${total} companies with prices · ${s.benchmarks.length} benchmarks${s.missing.length ? ` · missing: ${s.missing.slice(0, 8).join(", ")}` : ""}${notes.length ? ` · ${notes.join(" · ")}` : ""}`);
        st.status = { loading: false, progress: null, error: null };
      } catch (e) {
        st.failAt = Date.now();
        const msg = String(e.message || e), have = st.C.dates?.length;
        st.status = { loading: false, progress: null, error: have ? `Couldn't update prices (${msg}). Showing the last good copy.` : `Couldn't load ${sec.name} (${msg}).` };
        report(id, have ? "warn" : "bad", `refresh failed: ${msg}${have ? " · showing the last good copy" : ""}`);
      }
    };
    const run = lane.then(job);
    lane = run.catch(() => {});
    st.inflight = run.finally(() => { st.inflight = null; st.status.loading = false; st.status.progress = null; push(id); });
    return st.inflight;
  }

  const valid = (id) => (SU.byId[id] ? id : "fintech");
  // lazy: nothing is fetched until a sector is opened; a failed load is retried on the next ask, no sooner than a minute later
  function get(id) {
    id = valid(id);
    const st = state(id);
    if (!st.inflight && due(id).any && (!st.status.error || Date.now() - st.failAt > RETRY_MS)) refresh(id, false);
    return snap(id);
  }
  ipcMain.handle("sectors:get", (_e, id) => get(id));
  ipcMain.handle("sectors:refresh", async (_e, id) => { id = valid(id); await refresh(id, true); return snap(id); });
  ipcMain.handle("fintech:get", () => get("fintech"));
  ipcMain.handle("fintech:refresh", async () => { await refresh("fintech", true); return snap("fintech"); });
}

module.exports = { register, capsFromScreener, alignHistory, mergeRecent, snapshot, buildUniverse, symbolsOf, keepFrom, sig, isoOf, numOf, loadCaps, loadHistory, loadRecent, FINTECH, WIKI_URL };
