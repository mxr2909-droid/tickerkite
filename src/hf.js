// Hedge funds (HF): what a list of well-known funds holds, from their quarterly 13F filings with the SEC.
// main.js calls register(ctx) once at startup.
//  - IPC channels start with "hf:" (the preload only forwards those).
//  - Per fund: data.sec.gov submissions → the latest two 13F-HR filings (this quarter and the one before) →
//    the filing's information table (XML). Filings never change, so each is parsed once and cached by accession.
//  - CUSIPs become tickers through OpenFIGI's free mapping API (no key: 25 requests a minute, 10 per request),
//    largest positions first, cached for good. Unmapped names still show, by issuer name.
//  - "Moved together" uses a year of Yahoo daily closes for each fund's biggest current positions.
//  - 13Fs list long US stocks and options only (no shorts, no non-US holdings) and arrive up to 45 days after the quarter.
const http = require("./data/http");
const yahoo = require("./data/yahoo");
const H = require("./hf-math");

const DAY = 864e5;
const CHECK_MS = 12 * 3600e3;    // look for new filings twice a day
const PRICE_MS = DAY;
const BASKET = 30;               // positions per fund used for the return correlation
const FIGI_GAP = 2600;           // ms between OpenFIGI requests (25 a minute)
const SEC_GAP = 140;             // the SEC allows 10 requests a second

/** Default funds: discretionary managers people follow. cik = the entity that files the 13F-HR. */
const DEFAULT_FUNDS = [
  ["2026053", "Pershing Square", "PSQ"], ["1040273", "Third Point", "TPT"], ["1656456", "Appaloosa", "APP"], ["1103804", "Viking Global", "VIK"],
  ["1167483", "Tiger Global", "TGR"], ["1135730", "Coatue", "COA"], ["1061165", "Lone Pine", "LPC"], ["1061768", "Baupost", "BAU"],
  ["1791786", "Elliott", "ELL"], ["921669", "Icahn", "ICA"], ["1536411", "Duquesne", "DUQ"], ["1029160", "Soros Fund", "SFM"],
  ["1747057", "D1 Capital", "D1"], ["934639", "Maverick", "MAV"], ["1517137", "Starboard", "STB"], ["1418814", "ValueAct", "VAC"],
  ["1345471", "Trian", "TRI"], ["1541617", "Altimeter", "ALT"], ["1138995", "Glenview", "GLV"], ["1387322", "Whale Rock", "WRK"],
  ["1569049", "Light Street", "LST"], ["1602189", "Dragoneer", "DRG"], ["1998597", "Jana Partners", "JAN"], ["1067983", "Berkshire Hathaway", "BRK"]
].map(([cik, name, code]) => ({ cik, name, code }));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e) => (e?.status ? `HTTP ${e.status}` : e?.name === "AbortError" ? "timed out" : String(e?.message || e));
const pad = (cik) => String(cik).replace(/^0+/, "").padStart(10, "0");
const strip = (cik) => String(cik).replace(/^0+/, "");

/** A short code from a fund's name: initials, or the first three letters. */
function codeFor(name) {
  const w = String(name || "").replace(/\b(llc|lp|l\.p\.|ltd|inc|management|capital|partners|group|investors|advisors|asset|global|fund|co)\b\.?/gi, "").trim().split(/[\s,.&/-]+/).filter(Boolean);
  return (w.length > 1 ? w.slice(0, 3).map((x) => x[0]).join("") : (w[0] || "FND").slice(0, 3)).toUpperCase();
}

/** Short display name from an EDGAR entity name: "VIKING GLOBAL INVESTORS LP" → "Viking Global Investors". */
function shortName(name) {
  return H.niceName(String(name || "").replace(/[,.]?\s*\b(L\.?L\.?C|L\.?P|LTD|INC|LLP|CO)\b\.?/gi, "").replace(/\(.*?\)/g, "").replace(/\/[A-Z]{2}\s*$/, "").trim());
}

/** submissions JSON → 13F-HR filings to use, newest period first: [{ accn, period, filed, form }] (one per period; a restating amendment may replace it later). */
function pickFilings(j) {
  const r = j?.filings?.recent || {}, orig = new Map(), amend = [];
  for (let i = 0; i < (r.form || []).length; i++) {
    const f = { accn: r.accessionNumber[i], period: r.reportDate[i] || "", filed: r.filingDate[i], form: r.form[i] };
    if (f.form === "13F-HR") { const cur = orig.get(f.period); if (!cur || f.filed > cur.filed) orig.set(f.period, f); }
    else if (f.form === "13F-HR/A") amend.push(f);
  }
  for (const a of amend) { const o = orig.get(a.period); if (o && a.filed >= o.filed) (o.amendments ||= []).push(a); }
  for (const o of orig.values()) o.amendments?.sort((x, y) => (x.filed < y.filed ? -1 : 1));
  return [...orig.values()].sort((a, b) => (a.period < b.period ? 1 : -1));
}

function create(ctx) {
  const send = (ch, d) => ctx.send?.(ch, d);
  const contact = () => ctx.prefs?.().secContact || "";
  const secHeaders = (json) => ({ "User-Agent": contact() ? `${http.UA} ${contact()}` : http.UA, Accept: json ? "application/json" : "*/*" });
  let funds = ctx.readJSON("hf-funds.json", null) || DEFAULT_FUNDS.map((f) => ({ ...f }));
  const index = ctx.readJSON("hf-index.json", {});      // cik → { at, name, filings: [...] , error }
  const filings = ctx.readJSON("hf-filings.json", {});  // accn → { rows, period, filed }
  const figi = ctx.readJSON("hf-figi.json", {});        // cusip → ticker | null
  let prices = ctx.readJSON("hf-prices.json", { at: 0, data: {} });
  let secList = ctx.readJSON("hf-sec-names.json", null); // { at, rows: [[ticker, title, cik]] } from SEC company_tickers.json
  let names = null; // { byKey, bySym } built from secList
  const status = { building: false, step: "", done: 0, of: 0, builtAt: ctx.readJSON("hf-meta.json", {}).builtAt || 0, errors: {}, figiLeft: 0, pricing: false };
  let building = null, figiRun = null, priceRun = null, snapCache = null;

  const saveFunds = () => ctx.writeJSON("hf-funds.json", funds);
  const push = () => { snapCache = null; send("hf:update", getStatus()); };
  const getStatus = () => ({ ...status, funds: funds.length });

  async function sec(url, json = true) {
    await wait(SEC_GAP);
    return json ? http.getJSON(url, { headers: secHeaders(true), timeoutMs: 25000 }) : http.getText(url, { headers: secHeaders(false), timeoutMs: 30000 });
  }

  /** Fetch and parse one filing's information table. */
  async function loadFiling(cik, f) {
    if (filings[f.accn]) return filings[f.accn];
    const base = `https://www.sec.gov/Archives/edgar/data/${strip(cik)}/${f.accn.replace(/-/g, "")}`;
    const dir = await sec(`${base}/index.json`);
    const xmls = (dir?.directory?.item || []).filter((x) => /\.xml$/i.test(x.name) && !/primary_doc/i.test(x.name)).sort((a, b) => Number(b.size || 0) - Number(a.size || 0));
    if (!xmls.length) throw new Error("no information table in the filing");
    const rows = H.parseInfoTable(await sec(`${base}/${xmls[0].name}`, false), { thousands: f.filed < "2023-01-03" });
    filings[f.accn] = { rows, period: f.period, filed: f.filed };
    return filings[f.accn];
  }

  /** A restating amendment replaces the original's holdings; "new holdings" amendments add rows. */
  async function applyAmendments(cik, f) {
    for (const a of f.amendments || []) {
      if (filings[a.accn]?.applied) continue;
      try {
        const base = `https://www.sec.gov/Archives/edgar/data/${strip(cik)}/${a.accn.replace(/-/g, "")}`;
        const doc = await sec(`${base}/primary_doc.xml`, false);
        const kind = /<(?:\w+:)?amendmentType>\s*RESTATEMENT/i.test(doc) ? "restate" : "add";
        const am = await loadFiling(cik, a);
        if (kind === "restate") filings[f.accn] = { ...filings[f.accn], rows: am.rows, restated: a.accn };
        else filings[f.accn] = { ...filings[f.accn], rows: [...filings[f.accn].rows, ...am.rows], added: [...(filings[f.accn].added || []), a.accn] };
        filings[a.accn].applied = true;
      } catch { /* the original stands */ }
    }
  }

  async function build(force = false) {
    if (building) return building;
    building = (async () => {
      status.building = true; status.done = 0; status.of = funds.length; status.step = "13F filings"; status.errors = {}; push();
      for (const fd of funds) {
        try {
          const ix = index[fd.cik];
          if (force || !ix || Date.now() - ix.at > CHECK_MS) {
            const j = await sec(`https://data.sec.gov/submissions/CIK${pad(fd.cik)}.json`);
            index[fd.cik] = { at: Date.now(), name: j.name, filings: pickFilings(j).slice(0, 2) };
          }
          for (const f of index[fd.cik].filings) { await loadFiling(fd.cik, f); await applyAmendments(fd.cik, f); }
          if (!index[fd.cik].filings.length) status.errors[fd.cik] = "no 13F-HR filings";
        } catch (e) { status.errors[fd.cik] = errMsg(e); }
        status.done++; push();
      }
      // drop filings no fund uses any more
      const keep = new Set();
      for (const fd of funds) for (const f of index[fd.cik]?.filings || []) { keep.add(f.accn); for (const a of f.amendments || []) keep.add(a.accn); }
      for (const k of Object.keys(filings)) if (!keep.has(k)) delete filings[k];
      ctx.writeJSON("hf-index.json", index); ctx.writeJSON("hf-filings.json", filings);
      status.builtAt = Date.now(); ctx.writeJSON("hf-meta.json", { builtAt: status.builtAt });
      status.building = false; status.step = ""; push(); report();
      mapTickers(); // background
    })().finally(() => { building = null; status.building = false; });
    return building;
  }
  const maybeBuild = () => {
    if (building) return;
    if (Date.now() - status.builtAt > CHECK_MS || funds.some((f) => !index[f.cik])) { build(false).catch(() => {}); return; }
    if (!names && secList) loadSecNames();
    // a restart with fresh filings: finish any ticker mapping, then prices
    if (!figiRun && unmapped().length) mapTickers();
    else if (!figiRun) loadPrices(false).catch(() => {});
  };

  /** The SEC's ticker list (weekly): the fallback for CUSIPs OpenFIGI doesn't know, and proper company names. */
  async function loadSecNames() {
    if (!secList || Date.now() - secList.at > 7 * DAY) {
      try {
        const j = await sec("https://www.sec.gov/files/company_tickers.json");
        secList = { at: Date.now(), rows: Object.values(j).map((r) => [r.ticker, r.title, r.cik_str]) };
        ctx.writeJSON("hf-sec-names.json", secList);
      } catch (e) { status.errors.names = errMsg(e); }
    }
    if (secList && !names) names = H.secNameMaps(Object.fromEntries(secList.rows.map((r, i) => [i, { ticker: r[0], title: r[1], cik_str: r[2] }])));
  }

  /** CUSIPs OpenFIGI couldn't place: match the issuer name against the SEC's list. */
  function nameFill() {
    if (!names) return 0;
    let n = 0;
    for (const fd of funds) for (const f of index[fd.cik]?.filings || []) for (const r of filings[f.accn]?.rows || []) {
      if (r.putCall || r.type !== "SH" || figi[r.cusip] !== null) continue;
      const hit = names.byKey.get(H.matchKey(r.name));
      if (hit) { figi[r.cusip] = hit.sym; n++; }
    }
    return n;
  }

  /** CUSIPs still without a ticker, biggest positions first. */
  function unmapped() {
    const val = new Map();
    for (const fd of funds) {
      const f = index[fd.cik]?.filings?.[0];
      for (const r of filings[f?.accn]?.rows || []) if (!r.putCall && r.type === "SH" && !(r.cusip in figi)) val.set(r.cusip, (val.get(r.cusip) || 0) + r.value);
    }
    return [...val.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }

  function mapTickers() {
    if (figiRun) return figiRun;
    figiRun = (async () => {
      let todo = unmapped(), n = 0;
      status.figiLeft = todo.length;
      while (todo.length) {
        const batch = todo.slice(0, 10);
        try {
          const res = await http.getJSON("https://api.openfigi.com/v3/mapping", {
            method: "POST", headers: { "Content-Type": "application/json" }, timeoutMs: 20000,
            body: JSON.stringify(batch.map((c) => ({ idType: "ID_CUSIP", idValue: c, exchCode: "US" })))
          });
          batch.forEach((c, i) => { figi[c] = H.figiTicker(res[i]); });
        } catch (e) {
          if (e.status === 429) { await wait(60e3); continue; }
          status.errors.figi = errMsg(e); break;
        }
        todo = todo.slice(10); status.figiLeft = todo.length; n++;
        if (n % 6 === 0) { ctx.writeJSON("hf-figi.json", figi); push(); }
        await wait(FIGI_GAP);
      }
      await loadSecNames();
      nameFill();
      ctx.writeJSON("hf-figi.json", figi); push();
      loadPrices(false);
    })().finally(() => { figiRun = null; });
    return figiRun;
  }

  /** A year of daily closes for each fund's top positions (20 symbols a request). */
  function loadPrices(force) {
    if (priceRun) return priceRun;
    if (!force && Date.now() - prices.at < PRICE_MS && Object.keys(prices.data).length) return Promise.resolve();
    priceRun = (async () => {
      status.pricing = true; push();
      const syms = new Set();
      for (const fd of funds) for (const p of current(fd).positions.slice(0, BASKET)) if (figi[p.cusip]) syms.add(figi[p.cusip]);
      const list = [...syms], data = {};
      for (let i = 0; i < list.length; i += 20) {
        try {
          const res = await yahoo.spark(list.slice(i, i + 20), { range: "1y", interval: "1d" });
          for (const [s, r] of Object.entries(res)) {
            const t = r.timestamp || [], c = r.indicators?.quote?.[0]?.close || [];
            data[s] = t.map((x, k) => [x * 1000, c[k]]).filter((p) => p[1] != null);
          }
        } catch (e) { status.errors.prices = errMsg(e); }
        await wait(300);
      }
      if (Object.keys(data).length) { prices = { at: Date.now(), data }; ctx.writeJSON("hf-prices.json", prices); }
      status.pricing = false; push();
    })().finally(() => { priceRun = null; status.pricing = false; });
    return priceRun;
  }

  /** One fund's latest quarter compared with the one before. */
  function current(fd) {
    const fl = index[fd.cik]?.filings || [];
    const a = filings[fl[0]?.accn], b = filings[fl[1]?.accn];
    if (!a) return { positions: [], exits: [], turnover: null, sum: null, period: null, prevPeriod: null };
    const c = H.compare(a.rows, b?.rows || null);
    return { ...c, sum: H.summarize(a.rows), period: a.period, filed: a.filed, prevPeriod: b?.period || null, prevSum: b ? H.summarize(b.rows) : null, options: a.rows.filter((r) => r.putCall) };
  }

  const tick = (cusip) => figi[cusip] || null;
  /** Display name: the SEC's title when the ticker is known, else the 13F issuer name tidied. */
  const nameOf = (cusip, raw) => { const t = tick(cusip), title = t && names?.bySym.get(t); return H.niceName(title || raw); };
  const pos = (p) => ({ ...p, sym: tick(p.cusip), name: nameOf(p.cusip, p.name) });

  function snapshot() {
    if (snapCache) return snapCache;
    const per = funds.map((fd) => ({ fd, c: current(fd) }));
    const live = per.filter((x) => x.c.period);
    const rows = per.map(({ fd, c }) => {
      const top = c.positions[0];
      return {
        cik: fd.cik, code: fd.code, name: fd.name, filer: index[fd.cik]?.name || "", period: c.period, filed: c.filed || null, prevPeriod: c.prevPeriod,
        value: c.sum?.total ?? null, stock: c.sum?.stock ?? null, prevStock: c.prevSum?.stock ?? null, calls: c.sum?.calls ?? 0, puts: c.sum?.puts ?? 0,
        positions: c.sum?.positions ?? null, top10: c.sum?.top10 ?? null, turnover: c.turnover,
        top: top ? { sym: tick(top.cusip), name: nameOf(top.cusip, top.name), weight: top.weight } : null,
        newCount: c.positions.filter((p) => p.status === "NEW").length, exitCount: c.exits.length, error: status.errors[fd.cik] || null
      };
    });
    // overlap matrix and moved-together matrix, same fund order (largest first)
    const order = live.sort((a, b) => (b.c.sum?.stock || 0) - (a.c.sum?.stock || 0));
    const W = order.map(({ c }) => { const m = new Map(); for (const p of c.positions) m.set(p.issuer, p.weight); return m; });
    const R = order.map(({ c }) => {
      const basket = c.positions.slice(0, BASKET).map((p) => ({ sym: tick(p.cusip), w: p.weight })).filter((b) => b.sym && prices.data[b.sym]);
      const covered = basket.reduce((s, b) => s + b.w, 0);
      return { ret: H.basketReturns(basket, prices.data), covered };
    });
    const n = order.length, ov = [], co = [];
    for (let i = 0; i < n; i++) {
      ov.push([]); co.push([]);
      for (let j = 0; j < n; j++) {
        ov[i].push(i === j ? 1 : H.overlap(W[i], W[j]));
        co[i].push(i === j ? 1 : R[i].covered >= 0.3 && R[j].covered >= 0.3 ? H.corr(R[i].ret, R[j].ret) : null);
      }
    }
    const crowd = H.crowd(order.map(({ fd, c }) => ({ id: fd.cik, positions: c.positions, exits: c.exits }))).slice(0, 150)
      .map((g) => ({ ...g, sym: tick(g.cusip), name: nameOf(g.cusip, g.name) }));
    const periods = [...new Set(live.map((x) => x.c.period))].sort().reverse();
    snapCache = {
      ready: live.length > 0, status: getStatus(), period: periods[0] || null, periods, funds: rows,
      matrix: { ids: order.map((x) => x.fd.cik), overlap: ov, corr: co, covered: R.map((r) => r.covered), pricesAt: prices.at || null },
      crowd, figiLeft: status.figiLeft
    };
    return snapCache;
  }

  function fund(cik) {
    const fd = funds.find((f) => f.cik === cik);
    if (!fd) return null;
    const c = current(fd);
    const opts = new Map();
    for (const o of c.options || []) { const k = `${H.issuerOf(o.cusip)}|${o.putCall}`; const g = opts.get(k) || { name: H.niceName(o.name), sym: null, side: o.putCall, value: 0 }; g.value += o.value; opts.set(k, g); }
    return {
      cik, code: fd.code, name: fd.name, filer: index[cik]?.name || "", period: c.period, filed: c.filed || null, prevPeriod: c.prevPeriod, sum: c.sum, prevSum: c.prevSum, turnover: c.turnover,
      positions: c.positions.map(pos), exits: c.exits.map(pos), options: [...opts.values()].sort((a, b) => b.value - a.value).slice(0, 25),
      accn: index[cik]?.filings?.[0]?.accn || null, error: status.errors[cik] || null
    };
  }

  function pair(a, b) {
    const fa = funds.find((f) => f.cik === a), fb = funds.find((f) => f.cik === b);
    if (!fa || !fb) return null;
    const ca = current(fa), cb = current(fb), s = snapshot(), i = s.matrix.ids.indexOf(a), j = s.matrix.ids.indexOf(b);
    return { a: { cik: a, name: fa.name, code: fa.code }, b: { cik: b, name: fb.name, code: fb.code }, overlap: i >= 0 && j >= 0 ? s.matrix.overlap[i][j] : null, corr: i >= 0 && j >= 0 ? s.matrix.corr[i][j] : null,
      shared: H.shared(ca.positions, cb.positions).slice(0, 25).map((x) => { const c = ca.positions.find((p) => p.issuer === x.issuer)?.cusip; return { ...x, name: nameOf(c, x.name), sym: tick(c) }; }) };
  }

  function stock(issuer) {
    const g = snapshot().crowd.find((x) => x.issuer === issuer);
    if (!g) return null;
    const nm = (id) => funds.find((f) => f.cik === id) || { name: id, code: "" };
    return { ...g, holders: g.holders.map((h) => ({ ...h, fund: nm(h.id).name, code: nm(h.id).code })), exited: g.exited.map((h) => ({ ...h, fund: nm(h.id).name, code: nm(h.id).code })) };
  }

  /** EDGAR entity search, then keep only entities that file 13F-HR. */
  async function search(q) {
    q = String(q || "").trim();
    if (q.length < 2) return [];
    if (/^\d{3,10}$/.test(q)) {
      const j = await sec(`https://data.sec.gov/submissions/CIK${pad(q)}.json`);
      return pickFilings(j).length ? [{ cik: strip(q), name: j.name, period: pickFilings(j)[0].period }] : [];
    }
    const hits = (await sec(`https://efts.sec.gov/LATEST/search-index?keysTyped=${encodeURIComponent(q)}`))?.hits?.hits || [];
    const out = [];
    for (const h of hits.slice(0, 8)) {
      try {
        const j = await sec(`https://data.sec.gov/submissions/CIK${pad(h._id)}.json`);
        const fl = pickFilings(j);
        if (fl.length) out.push({ cik: strip(h._id), name: j.name, period: fl[0].period });
      } catch { /* skip */ }
      if (out.length >= 5) break;
    }
    return out;
  }

  function add(cik, name) {
    cik = strip(cik);
    if (!cik || funds.some((f) => f.cik === cik)) return funds;
    const nm = shortName(name) || `CIK ${cik}`;
    let code = codeFor(nm);
    while (funds.some((f) => f.code === code)) code = code.slice(0, 2) + String.fromCharCode(65 + Math.floor(Math.random() * 26));
    funds.push({ cik, name: nm, code }); saveFunds(); snapCache = null;
    build(false).catch(() => {});
    return funds;
  }
  function remove(cik) { funds = funds.filter((f) => f.cik !== cik); saveFunds(); snapCache = null; push(); return funds; }
  function reset() { funds = DEFAULT_FUNDS.map((f) => ({ ...f })); saveFunds(); snapCache = null; build(false).catch(() => {}); return funds; }

  function report() {
    const live = funds.filter((f) => index[f.cik]?.filings?.length).length, bad = Object.keys(status.errors).filter((k) => k !== "figi" && k !== "prices").length;
    ctx.reportHealth?.("hf", {
      label: "Hedge funds (SEC 13F + OpenFIGI)", at: status.builtAt || null, level: !status.builtAt ? "warn" : bad > funds.length / 3 ? "bad" : bad ? "warn" : "ok",
      detail: status.builtAt ? `${live} of ${funds.length} funds with filings${bad ? ` · ${bad} failed` : ""}${status.errors.figi ? ` · tickers: ${status.errors.figi}` : ""}` : "not built yet (builds when the page opens)"
    });
  }

  return { build, maybeBuild, snapshot, fund, pair, stock, search, add, remove, reset, getStatus, report, loadPrices, mapTickers, funds: () => funds };
}

function register(ctx) {
  const api = create(ctx);
  const { ipcMain } = ctx;
  ipcMain.handle("hf:status", () => { api.maybeBuild(); return api.getStatus(); });
  ipcMain.handle("hf:snapshot", () => { api.maybeBuild(); try { return api.snapshot(); } catch (e) { return { ready: false, error: errMsg(e), status: api.getStatus() }; } });
  ipcMain.handle("hf:fund", (_e, cik) => api.fund(String(cik || "")));
  ipcMain.handle("hf:pair", (_e, a, b) => api.pair(String(a || ""), String(b || "")));
  ipcMain.handle("hf:stock", (_e, issuer) => api.stock(String(issuer || "")));
  ipcMain.handle("hf:search", async (_e, q) => { try { return { ok: true, results: await api.search(q) }; } catch (e) { return { ok: false, error: errMsg(e), results: [] }; } });
  ipcMain.handle("hf:add", (_e, cik, name) => api.add(String(cik || ""), String(name || "")));
  ipcMain.handle("hf:remove", (_e, cik) => api.remove(String(cik || "")));
  ipcMain.handle("hf:reset", () => api.reset());
  ipcMain.handle("hf:reload", () => { api.build(true).then(() => api.loadPrices(true)).catch(() => {}); return true; });
  api.report();
}

module.exports = { register, create, pickFilings, codeFor, shortName, DEFAULT_FUNDS };
