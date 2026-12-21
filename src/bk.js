// Bankruptcies (BK): corporate distress from free public sources. main.js calls register(ctx) once at startup.
//  - IPC channels start with "bk:" (status, snapshot, series, reload); "bk:update" is pushed while data loads.
//  - SEC EDGAR full-text search: 8-K filings that report Item 1.03 (Bankruptcy or Receivership), month by month for five years.
//    Settled months are cached for good; the last two months are re-read every 6 hours. The industry (SIC description)
//    comes from SEC's submissions JSON, one request per SIC code, cached for good.
//  - FDIC failed bank list (CSV), every 6 hours.
//  - FRED gauges (bank delinquencies and charge-offs, lending standards, bond spreads) and the NBER recession flag, daily.
// Only SEC-registered (mostly public) companies appear in the filings. Most US bankruptcies are private companies, which need court data.
const http = require("./data/http");
const M = require("./bk-math");
const { parseBondCsv, parseBondTable } = require("./credit");

const HOUR = 3600e3;
const SEC_MS = 6 * HOUR, FDIC_MS = 6 * HOUR, FRED_MS = 24 * HOUR;
const SEC_GAP = 140, FRED_GAP = 400, PAGE = 100, MONTHS = 60, LIST_DAYS = 365;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e) => String(e?.message || e).slice(0, 160);
const todayIso = () => new Date().toISOString().slice(0, 10);
const FDIC_URL = "https://www.fdic.gov/bank-failures/download-data.csv";
const EFTS = "https://efts.sec.gov/LATEST/search-index";
const QUERY = encodeURIComponent('"Item 1.03"');

function create(ctx, opts = {}) {
  const h = opts.http || http;
  const gap = opts.noWait ? () => Promise.resolve() : wait;
  const send = (ch, d) => ctx.send?.(ch, d);
  const contact = () => ctx.prefs?.().secContact || "";
  const secHeaders = (json) => ({ "User-Agent": contact() ? `${http.UA} ${contact()}` : http.UA, Accept: json ? "application/json" : "*/*" });
  const months = ctx.readJSON("bk-months.json", {});   // "YYYY-MM" → { at, settled, rows }
  const sic = ctx.readJSON("bk-sic.json", { codes: {}, ciks: {} });  // codes: sic → description; ciks: cik → { sic, desc }
  let fdic = ctx.readJSON("bk-fdic.json", null);       // { at, rows }
  let fred = ctx.readJSON("bk-fred.json", null);       // { at, series: { id: [[d, v]] }, errors }
  const status = { building: false, step: "", done: 0, of: 0, builtAt: ctx.readJSON("bk-meta.json", {}).builtAt || 0, errors: {}, started: false };
  let running = null, timer = null, snapCache = null;

  const push = () => { snapCache = null; send("bk:update", getStatus()); };
  const getStatus = () => ({ ...status, errors: { ...status.errors } });

  async function sec(url, json = true) {
    for (let t = 0; ; t++) {
      await gap(SEC_GAP);
      try { return json ? await h.getJSON(url, { headers: secHeaders(true), timeoutMs: 25000 }) : await h.getText(url, { headers: secHeaders(false), timeoutMs: 30000 }); }
      catch (e) { if (t >= 2 || (e.status && e.status < 500 && e.status !== 429)) throw e; await gap(1500 * (t + 1)); }   // EDGAR answers a busy moment with a 500
    }
  }

  // ---------- SEC filings ----------
  async function fetchMonth(ym, today) {
    const [a, b] = M.monthBounds(ym);
    const end = b > today ? today : b;
    const lists = [];
    for (let from = 0; ; from += PAGE) {
      const j = await sec(`${EFTS}?q=${QUERY}&forms=8-K&dateRange=custom&startdt=${a}&enddt=${end}${from ? `&from=${from}` : ""}`);
      const hits = j?.hits?.hits || [];
      lists.push(M.parseHits(j));
      if (hits.length < PAGE || from + PAGE >= (j?.hits?.total?.value ?? 0)) break;
    }
    return M.mergeRows(lists);
  }
  /** A month is final once it ended more than 20 days ago (late amendments aside). */
  const settled = (ym, today) => M.addDays(M.monthBounds(ym)[1], 20) < today;

  async function loadFilings(force) {
    const today = todayIso();
    const want = M.lastMonths(today, MONTHS).reverse();   // newest first, so the page fills from today backwards
    const todo = want.filter((ym) => { const m = months[ym]; return force ? !m?.settled : !m || (!m.settled && (settled(ym, today) || Date.now() - m.at > SEC_MS)); });
    if (!todo.length) return;
    status.step = "SEC filings"; status.of = todo.length; status.done = 0; push();
    let failed = 0, last = "";
    for (const ym of todo) {
      try {
        const rows = await fetchMonth(ym, today);
        months[ym] = { at: Date.now(), settled: settled(ym, today), rows };
        delete status.errors[ym];
        ctx.writeJSON("bk-months.json", months);
      } catch (e) { failed++; last = errMsg(e); status.errors[ym] = last; }
      status.done++; push();
    }
    if (failed) status.errors.sec = `${failed} month${failed === 1 ? "" : "s"} failed: ${last}`; else delete status.errors.sec;
  }

  const allRows = () => M.mergeRows(Object.values(months).map((m) => m.rows));
  const deduped = () => M.dedupeCompanies(allRows());

  /** Industry descriptions: one submissions request per SIC code not yet known (any company with that code will do). */
  async function fillSic() {
    const today = todayIso(), recent = deduped().filter((r) => r.date > M.addDays(today, -LIST_DAYS));
    const need = [];
    const seen = new Set();
    for (const r of recent) {
      const key = r.sic ? "c" + r.sic : "k" + r.cik;
      if (seen.has(key)) continue;
      if (r.sic ? sic.codes[r.sic] != null : sic.ciks[r.cik]) continue;
      seen.add(key); need.push(r);
    }
    if (!need.length) return;
    status.step = "industries"; status.of = need.length; status.done = 0; push();
    for (const r of need) {
      try {
        const j = await sec(`https://data.sec.gov/submissions/CIK${r.cik.padStart(10, "0")}.json`);
        const code = String(j?.sic || r.sic || ""), desc = String(j?.sicDescription || "");
        if (code && desc) sic.codes[code] = desc;
        sic.ciks[r.cik] = { sic: code, desc };
        if (r.sic && !desc) sic.codes[r.sic] = "";   // known but unnamed: don't retry every time
      } catch (e) { status.errors.sic = errMsg(e); if (e.status === 404) sic.ciks[r.cik] = { sic: r.sic || "", desc: "" }; }
      status.done++;
      if (status.done % 5 === 0) push();
    }
    ctx.writeJSON("bk-sic.json", sic);
  }
  const sicDesc = (r) => (r.sic ? sic.codes[r.sic] : null) || sic.ciks[r.cik]?.desc || "";

  // ---------- FDIC ----------
  async function loadFdic() {
    status.step = "FDIC"; push();
    try {
      const res = await h.request(FDIC_URL, { timeoutMs: 30000 });
      const rows = M.parseFdic(Buffer.from(await res.arrayBuffer()).toString("utf8"));
      if (!rows.length) throw new Error("no rows in the FDIC list");
      fdic = { at: Date.now(), rows };
      ctx.writeJSON("bk-fdic.json", fdic); delete status.errors.fdic;
    } catch (e) { status.errors.fdic = errMsg(e); }
  }

  // ---------- FRED ----------
  async function fredSeries(id) {
    let pts;
    try { pts = parseBondCsv(await h.getText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`, { timeoutMs: 30000 })); }
    catch (e) { // some series answer the CSV export with 403: FRED's data table page carries the same observations
      if (e.status !== 403) throw e;
      pts = parseBondTable(await h.getText(`https://fred.stlouisfed.org/data/${id}`, { timeoutMs: 30000 }));
    }
    if (!pts.length) throw new Error("no data");
    return pts.map(([d, v]) => [d, +(v / 100).toFixed(4)]);   // the shared parsers return basis points; these are percent
  }
  async function loadFred() {
    const ids = [...M.GAUGES.map((g) => g.id), "USREC"];
    status.step = "FRED"; status.of = ids.length; status.done = 0; push();
    const out = { at: Date.now(), series: {}, errors: {} };
    for (const id of ids) {
      let done = false;
      for (let t = 0; t < 2 && !done; t++) {
        try { out.series[id] = await fredSeries(id); done = true; delete out.errors[id]; }
        catch (e) { out.errors[id] = errMsg(e); await gap(1200 * (t + 1)); }
      }
      if (!done && fred?.series?.[id]) out.series[id] = fred.series[id];
      status.done++; push();
      await gap(FRED_GAP);
    }
    if (Object.keys(out.series).length) { fred = out; ctx.writeJSON("bk-fred.json", out); }
    const bad = Object.keys(out.errors).length;
    if (bad) status.errors.fred = `${bad} series failed`; else delete status.errors.fred;
  }

  // ---------- build ----------
  const stale = (at, ms) => !at || Date.now() - at > ms;
  async function build(force = false) {
    if (running) return running;
    running = (async () => {
      status.building = true; status.started = true; push();
      try {
        if (force || stale(fdic?.at, FDIC_MS)) await loadFdic();
        await loadFilings(force);
        if (force || stale(fred?.at, FRED_MS)) await loadFred();
        await fillSic();
        status.builtAt = Date.now(); ctx.writeJSON("bk-meta.json", { builtAt: status.builtAt });
      } catch (e) { status.errors.build = errMsg(e); }
      status.building = false; status.step = ""; push(); report();
    })().finally(() => { running = null; });
    return running;
  }
  function maybeBuild() {
    if (opts.noNetwork) return;
    if (!status.started) {
      build().catch(() => {});
      timer = setInterval(() => { build().catch(() => {}); }, 30 * 60e3);
      timer.unref?.();
    }
  }

  // ---------- snapshot ----------
  function filingsPart(today) {
    const rows = deduped();
    const ms = M.lastMonths(today, MONTHS);
    const list = rows.filter((r) => r.date > M.addDays(today, -LIST_DAYS)).map((r) => ({
      cik: r.cik, name: r.name, tickers: r.tickers, date: r.date, state: r.state, loc: r.loc, sic: r.sic, industry: sicDesc(r), items: M.otherItems(r.items), form: r.form, adsh: r.adsh, link: r.link, more: r.more
    }));
    const have = Object.keys(months).length;
    return { tiles: { d30: M.windowCount(rows, today, 30), d90: M.windowCount(rows, today, 90), d365: M.windowCount(rows, today, 365) }, monthly: M.monthlyCounts(rows, ms), list, monthsLoaded: have, monthsWanted: MONTHS };
  }
  function banksPart(today) {
    if (!fdic?.rows?.length) return null;
    const y = +today.slice(0, 4), rows = fdic.rows;
    const count = (yr) => rows.filter((r) => +r.date.slice(0, 4) === yr).length;
    return { thisYear: count(y), lastYear: count(y - 1), year: y, yearly: M.failuresByYear(rows, 2000, y), latest: rows.slice(0, 25), total: rows.length, at: fdic.at };
  }
  function stressPart() {
    if (!fred?.series) return null;
    const rows = M.GAUGES.map((g) => {
      const st = M.gaugeStats(fred.series[g.id]);
      if (!st) return { id: g.id, name: g.name, short: g.short, group: g.group, unit: g.unit, note: g.note, error: fred.errors?.[g.id] || "no data" };
      return { id: g.id, name: g.name, short: g.short, group: g.group, unit: g.unit, note: g.note, ...st, label: M.stressLabel(st.pct) + (st.since && st.since > M.addDays(todayIso(), -365 * 10) ? ` (${Math.max(1, Math.round((Date.now() - Date.parse(st.since)) / 3.156e10))}Y)` : "") };
    });
    return { rows, at: fred.at };
  }
  function snapshot() {
    if (snapCache) return snapCache;
    const today = todayIso();
    const f = Object.keys(months).length ? filingsPart(today) : null, b = banksPart(today), s = stressPart();
    snapCache = { ready: !!(f || b || s), status: getStatus(), today, filings: f, banks: b, stress: s };
    return snapCache;
  }
  function series(id) {
    const g = M.GAUGES.find((x) => x.id === id);
    if (!g) return { id, points: [], rec: M.RECESSIONS };
    const pts = fred?.series?.[id] || [];
    const rec = (fred?.series?.USREC && M.recessionSpans(fred.series.USREC, todayIso())) || M.RECESSIONS;
    return { id, name: g.name, unit: g.unit, points: pts, rec };
  }

  function report() {
    const nm = Object.keys(months).length, e = Object.keys(status.errors).filter((k) => !/^\d{4}-/.test(k));
    ctx.reportHealth?.("bk", {
      label: "Bankruptcies (SEC 8-K Item 1.03, FDIC, FRED)", at: status.builtAt || null, level: !status.builtAt ? "warn" : e.length >= 2 ? "bad" : e.length ? "warn" : "ok",
      detail: status.builtAt ? `${nm} months of filings · ${fdic?.rows?.length || 0} failed banks${e.length ? " · " + e.map((k) => `${k}: ${status.errors[k]}`).join("; ") : ""}` : "not built yet (builds when the page opens)"
    });
  }

  return { build, maybeBuild, snapshot, series, getStatus, report, _months: months, _sic: sic };
}

function register(ctx) {
  const api = create(ctx);
  const { ipcMain } = ctx;
  ipcMain.handle("bk:status", () => { api.maybeBuild(); return api.getStatus(); });
  ipcMain.handle("bk:snapshot", () => { api.maybeBuild(); try { return api.snapshot(); } catch (e) { return { ready: false, error: errMsg(e), status: api.getStatus() }; } });
  ipcMain.handle("bk:series", (_e, id) => { try { return api.series(String(id || "")); } catch (e) { return { id, points: [], error: errMsg(e) }; } });
  ipcMain.handle("bk:reload", () => { api.build(true).catch(() => {}); return true; });
  api.report();
}

module.exports = { register, create };
