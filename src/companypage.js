// Company page: main-process side. main.js calls register(ctx) once at startup.
// ctx: { ipcMain, send, readJSON, writeJSON, get, prefs }
//  - IPC channels start with "company:" (company:get / company:contact belong to the watchlist panel in main.js)
// For any US-listed stock: profile and filing list (SEC submissions), full statements and valuation (SEC company
// facts + Yahoo price), insider trades (Form 4 XML) and institutional holders (Nasdaq, built from 13F filings).
// Key financials, last earnings, headlines and comps are in companyextra.js. www.sec.gov wants a contact email in the User-Agent; without one the page asks.
const company = require("./company");
const SEC = require("./sec");
const WL = require("./watchlist");
const NOTES = require("./notes");
const EXTRA = require("./companyextra");

const DAY = 864e5;
const TTL = 24 * 3600e3;
const MAX_CACHED = 40;
const nasdaq = require("./data/nasdaq");
const http = require("./data/http");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const getText = (url, headers, timeoutMs = 15000) => http.getText(url, { headers, timeoutMs });

function register(ctx) {
  const contact = () => ctx.prefs().secContact || "";
  const secHeaders = () => ({ "User-Agent": contact() ? `${company.UA_BASE} ${contact()}` : company.UA_BASE, Accept: "application/json" });
  const pages = ctx.readJSON("company-page-cache.json", {});
  const insiders = ctx.readJSON("insider-cache.json", {}); // accession → parsed Form 4 (filings never change)
  const holders = {}; // sym → { at, data }
  let savePending = null;
  const saveSoon = () => { clearTimeout(savePending); savePending = setTimeout(() => {
    const keys = Object.keys(pages).sort((a, b) => pages[b].at - pages[a].at).slice(MAX_CACHED);
    for (const k of keys) delete pages[k];
    const acc = Object.keys(insiders);
    for (const k of acc.slice(0, Math.max(0, acc.length - 3000))) delete insiders[k];
    ctx.writeJSON("company-page-cache.json", pages); ctx.writeJSON("insider-cache.json", insiders);
  }, 2000); };

  async function cikOf(sym) {
    let tick = ctx.readJSON("sec-tickers.json", null);
    if (!tick || Date.now() - tick.at > TTL) {
      const j = await company.getJSON("https://www.sec.gov/files/company_tickers.json", secHeaders());
      tick = { at: Date.now(), map: Object.fromEntries(Object.values(j).map((r) => [String(r.ticker).toUpperCase(), r.cik_str])) };
      ctx.writeJSON("sec-tickers.json", tick);
    }
    return tick.map[sym] ?? tick.map[sym.replace(/-/g, ".")] ?? null;
  }

  const extra = EXTRA.create(ctx, { secHeaders, cikOf });

  async function page(sym, force) {
    sym = WL.normalizeSymbol(sym);
    if (!sym) return { ok: false, error: "No symbol." };
    let y;
    try { y = await company.yahoo(sym); } catch (e) { return { ok: false, sym, error: /404/.test(e.message) ? `No market data for "${sym}".` : `Couldn't reach Yahoo Finance (${e.message}).` }; }
    const quote = { price: y.price, currency: y.currency, type: y.type, closes: y.closes.slice(-60) };
    const base = { ok: true, sym, quote, watch: ctx.get().watch.some((w) => w.sym === sym) };
    if (y.type !== "EQUITY") return { ...base, sec: false, reason: `${sym} is ${({ ETF: "an ETF", MUTUALFUND: "a mutual fund", CRYPTOCURRENCY: "a cryptocurrency", FUTURE: "a futures contract", INDEX: "an index", CURRENCY: "a currency" })[y.type] || "not a company stock"}, so it has no company filings.` };

    let hit = pages[sym];
    // (entries cached by an older version have no key financials, so they're read again)
    if (force || !hit || Date.now() - hit.at > TTL || hit.key === undefined) {
      try {
        const cik = await cikOf(sym);
        if (cik == null) return { ...base, sec: false, reason: `${sym} isn't in the SEC's list of filers. Foreign companies listed abroad don't file with the SEC.` };
        const pad = String(cik).padStart(10, "0");
        const [cf, sub] = await Promise.all([
          company.getJSON(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad}.json`, secHeaders(), 30000).catch((e) => (e.status === 404 ? null : Promise.reject(e))),
          company.getJSON(`https://data.sec.gov/submissions/CIK${pad}.json`, secHeaders(), 20000)
        ]);
        const s = SEC.parseSubmissions(sub);
        const summary = cf ? company.summarize(cf, { splits: y.splits }) : null;
        const statements = cf ? company.statements(cf, { splits: y.splits }) : { annual: [], quarterly: [] };
        const reports = EXTRA.reportFilings(sub);
        const key = cf ? EXTRA.keyFinancials(cf, { splits: y.splits, reports }) : null;
        extra.remember(sym, cf, y.splits);
        const earnings = summary ? ((await company.nasdaqEarnings(sym)) || company.estimateNextReport(summary.filings)) : null;
        hit = { at: Date.now(), cik: String(cik), profile: s.profile, filings: s.filings, form4: s.form4, summary, statements, earnings, key, reports };
        pages[sym] = hit; saveSoon();
      } catch (e) {
        if (e.status === 403) return { ...base, sec: true, needContact: true };
        if (!hit) return { ...base, sec: true, error: `Couldn't reach SEC EDGAR (${e.message}).` };
      }
    }
    let earnings = hit.earnings;
    if (earnings && Date.parse(earnings.date) < Date.now() - DAY && hit.summary) earnings = company.estimateNextReport(hit.summary.filings);
    const cap = hit.summary && y.currency === "USD" ? await Promise.race([extra.capOf(sym), wait(6000)]) : null;
    return {
      ...base, sec: true, fetchedAt: hit.at, cik: hit.cik, profile: hit.profile, filings: hit.filings,
      summary: hit.summary, statements: hit.statements, earnings, key: hit.key || null,
      valuation: hit.summary ? company.valuation(hit.summary, y.price, y.closes.slice(-66), cap || null) : null,
      insiderCount: hit.form4.length
    };
  }

  // Form 4s, newest first: a year's worth, at most 40, fetched a few per second (the SEC allows 10)
  async function insiderTrades(sym) {
    sym = WL.normalizeSymbol(sym);
    const hit = pages[sym];
    if (!hit) return { ok: false, error: "Open the company first." };
    if (!contact()) return { ok: true, needContact: true };
    const since = new Date(Date.now() - 365 * DAY).toISOString().slice(0, 10);
    const list = hit.form4.filter((f) => f.date >= since).slice(0, 40);
    const out = [];
    for (const f of list) {
      if (!insiders[f.accn]) {
        try { insiders[f.accn] = SEC.parseForm4(await getText(f.xml, secHeaders())); await wait(150); }
        catch (e) { if (e.status === 403) return { ok: true, needContact: true }; continue; }
      }
      out.push({ ...insiders[f.accn], filed: f.date, url: f.url });
    }
    saveSoon();
    return { ok: true, filings: out, summary: SEC.insiderSummary(out), checked: list.length };
  }

  async function holdersOf(sym) {
    sym = WL.normalizeSymbol(sym);
    if (holders[sym] && Date.now() - holders[sym].at < TTL) return holders[sym].data;
    try {
      const j = await nasdaq.holdings(sym, 15000);
      const data = { ok: true, ...(SEC.parseHolders(j) || { empty: true }) };
      holders[sym] = { at: Date.now(), data };
      return data;
    } catch (e) { return { ok: false, error: `Couldn't load holders (${e.message}).` }; }
  }

  const notes = ctx.readJSON("company-notes.json", {});
  ctx.ipcMain.handle("company:note", (_e, sym) => NOTES.get(notes, sym));
  ctx.ipcMain.handle("company:note-save", (_e, sym, text) => { const n = NOTES.set(notes, sym, text); ctx.writeJSON("company-notes.json", notes); return n; });
  ctx.ipcMain.handle("company:page", (_e, sym, force) => page(String(sym || ""), !!force));
  ctx.ipcMain.handle("company:insiders", (_e, sym) => insiderTrades(String(sym || "")));
  ctx.ipcMain.handle("company:holders", (_e, sym) => holdersOf(String(sym || "")));
  // each of these fills one section of the page; a failure stays inside that section
  const part = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { return e.status === 403 ? { ok: false, needContact: true } : { ok: false, error: String(e.message || e) }; } };
  ctx.ipcMain.handle("company:news", part((_e, sym, name, force) => extra.headlines(WL.normalizeSymbol(sym), String(name || ""), !!force)));
  ctx.ipcMain.handle("company:earnings", part((_e, sym, force) => {
    sym = WL.normalizeSymbol(sym);
    return pages[sym] ? extra.earnings(sym, pages[sym], !!force) : { ok: false, error: "Open the company first." };
  }));
  ctx.ipcMain.handle("company:comps", part((_e, sym) => extra.comps(WL.normalizeSymbol(sym))));
  ctx.ipcMain.handle("company:peers", part((_e, sym, list) => extra.setPeers(WL.normalizeSymbol(sym), list)));
}

module.exports = { register };
