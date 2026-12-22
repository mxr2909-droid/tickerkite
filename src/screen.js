// Stock screener: main-process side. main.js calls register(ctx) once at startup.
//  - IPC channels start with "screen:" (the preload only forwards those)
//  - Fundamentals come from SEC "frames": one file per line item holding every filer's value for a
//    year (revenue, net income, …), so ~12 downloads cover ~2,000 companies. The universe is the
//    largest US filers by revenue (top 600, $1B+), mapped to tickers with SEC's ticker list.
//  - Market caps: price × the share count on the latest 10-Q/10-K cover, checked against Nasdaq's (company.marketCap).
//  - Prices and momentum come from Yahoo daily charts. Everything is rebuilt once a day and cached.
//  - Saved screens can notify when a company newly passes them after a rebuild.
const { getJSON } = require("./data/http");
const yahoo = require("./data/yahoo");
const company = require("./company");
const insiders = require("./insiders");
const nasdaq = require("./data/nasdaq");
const { slimScreener } = require("./companyextra");

const DAY = 864e5;
const TOP = 600;
const VERSION = 2; // raise it when the numbers are worked out differently: an older saved copy is then rebuilt

/** One frames file → Map cik → value. */
const frameMap = (j) => new Map((j?.data || []).map((d) => [d.cik, d.val]));

/** Merge line items that companies report under different tags: first tag with a value wins. */
function pick(maps, cik) { for (const m of maps) { const v = m.get(cik); if (v != null) return v; } return null; }

/** Cover-page share counts from frames files, newest first → Map cik → { val, end }. */
function coverMap(files) {
  const out = new Map();
  for (const j of files) for (const d of j?.data || []) if (d.val > 0 && !out.has(d.cik)) out.set(d.cik, { val: d.val, end: d.end });
  return out;
}

/** The last `n` quarter-ends as frames periods, newest first: 2026-12-22 → CY2026Q3I, CY2026Q2I. */
function coverPeriods(now, n = 2) {
  const d = new Date(now); let y = d.getUTCFullYear(), q = Math.floor(d.getUTCMonth() / 3);
  return Array.from({ length: n }, () => { if (q === 0) { q = 4; y--; } return `CY${y}Q${q--}I`; });
}

/** Compute screener rows from fundamentals and prices (`caps`: ticker → Nasdaq's market value). Ratios are plain numbers; percentages are 0–100. */
function rows(fund, prices, caps = {}) {
  const out = [];
  for (const f of fund) {
    const px = prices[f.ticker];
    if (!px || !(px.price > 0)) continue;
    // prices are split-adjusted, so a count from before a split has to be too
    const split = (px.splits || []).reduce((k, s) => (f.sharesEnd && s.date > f.sharesEnd ? k * s.ratio : k), 1);
    const mcap = company.marketCap(f.shares > 0 ? px.price * f.shares * split : null, caps[f.ticker]);
    const pctOf = (a, b) => (a != null && b ? (a / b) * 100 : null);
    // filings occasionally carry a value in the wrong unit or period; ratios past these limits aren't meaningful
    const cap = (v, lo, hi) => (v == null || !Number.isFinite(v) || v < lo || v > hi ? null : v);
    out.push({
      ticker: f.ticker, name: f.name, cik: f.cik, price: px.price,
      mcap: mcap != null ? mcap / 1e9 : null, rev: f.rev / 1e9,
      pe: cap(mcap != null && f.ni > 0 ? mcap / f.ni : null, 0, 1000), ps: cap(mcap != null && f.rev > 0 ? mcap / f.rev : null, 0, 500),
      growth: f.revPrev > 0 ? (f.rev / f.revPrev - 1) * 100 : null,
      gross: pctOf(f.gp, f.rev), op: pctOf(f.oi, f.rev), net: pctOf(f.ni, f.rev),
      roe: cap(f.eq > 0 ? (f.ni / f.eq) * 100 : null, -500, 500), de: cap(f.eq > 0 && f.debt != null ? f.debt / f.eq : null, 0, 50),
      ret6: px.ret6, ret12: px.ret12, fromHigh: px.fromHigh,
      // open-market insider trades over the latest published quarters (null when the data couldn't load)
      buyers: f.ins === undefined ? null : f.ins?.buyers ?? 0,
      insiderNet: f.ins === undefined ? null : f.ins ? (f.ins.buyUsd - f.ins.sellUsd) / 1e6 : 0
    });
  }
  return out;
}

/**
 * Add psPct, where today's price/sales sits in the company's own 5-year range (0 = at its 5-year low,
 * 100 = at its high), from the valuation-history engine (src/multiples.js, S&P 500 names only).
 * vals: { Yahoo-style symbol (BRK-B) → pctile 0–1 }. Rows without a value keep psPct null, which fails any filter on it.
 */
function withLows(rows, vals) {
  if (!vals) return rows;
  return rows.map((r) => { const p = vals[String(r.ticker).toUpperCase().replace(/\./g, "-")]; return { ...r, psPct: p == null || !Number.isFinite(p) ? null : Math.round(p * 1000) / 10 }; });
}

/** Does a row pass every filter? filters: [{ m: metric, op: ">=" | "<=", v: number }] (missing values fail). */
function passes(row, filters) {
  return (filters || []).every((f) => {
    const x = row[f.m], v = Number(f.v);
    if (x == null || !Number.isFinite(x) || !Number.isFinite(v)) return false;
    return f.op === "<=" ? x <= v : x >= v;
  });
}

/** One Yahoo chart reply → price stats plus the splits in it, or null. */
function priceOf(reply) {
  const r = reply.chart.result[0], s = priceStats(r.indicators.quote[0].close || []);
  return s && { ...s, splits: Object.values(r.events?.splits || {}).map((x) => ({ date: new Date(x.date * 1000).toISOString().slice(0, 10), ratio: x.numerator / x.denominator })).filter((x) => x.ratio > 0) };
}

/** Prices from a year of daily closes: last, 6- and 12-month returns (%), distance from the 52-week high (%). */
function priceStats(closes) {
  const c = closes.filter((v) => v > 0);
  if (c.length < 30) return null;
  const last = c[c.length - 1], hi = Math.max(...c);
  const back = (n) => (c.length > n ? (last / c[c.length - 1 - n] - 1) * 100 : null);
  return { price: last, ret6: back(126), ret12: c.length >= 240 ? (last / c[0] - 1) * 100 : null, fromHigh: (last / hi - 1) * 100 };
}

function register(ctx) {
  const { ipcMain, send, readJSON, writeJSON, Notification, showPage } = ctx;
  let data = readJSON("screen-data.json", null);
  let building = false, lastError = null;
  const headers = () => { const c = ctx.prefs?.().secContact; return { "User-Agent": c ? `${company.UA_BASE} ${c}` : company.UA_BASE }; };
  const report = (level, detail) => ctx.reportHealth?.("screen", { label: "Screener data (SEC + Yahoo)", at: data?.builtAt, level, detail });

  async function frames(tag, unit, period, tax = "us-gaap") {
    try { return frameMap(await getJSON(`https://data.sec.gov/api/xbrl/frames/${tax}/${tag}/${unit}/${period}.json`, { headers: headers(), timeoutMs: 30000 })); }
    catch (e) { if (e.status === 403) throw Object.assign(new Error("The SEC asks for a contact email: add it on any Company page"), { needContact: true }); return new Map(); }
  }

  /** Ticker → Nasdaq's market value: today's list, or the copy the Company page saved when Nasdaq doesn't answer. */
  async function nasdaqCaps() {
    let list = [];
    try { list = slimScreener((await nasdaq.screener())?.data?.rows); } catch {}
    if (!list.length) list = readJSON("companyextra-screener.json", null)?.rows || [];
    return Object.fromEntries(list.map((r) => [r.sym, r.cap]));
  }

  async function build() {
    if (building) return;
    building = true; send("screen:update", meta());
    try {
      const tick = await getJSON("https://www.sec.gov/files/company_tickers.json", { headers: headers(), timeoutMs: 30000 });
      const byCik = new Map();
      for (const t of Object.values(tick)) if (!byCik.has(t.cik_str)) byCik.set(t.cik_str, { ticker: String(t.ticker).toUpperCase().replace(/\./g, "-"), name: t.title });
      // the most recent calendar year most companies have filed for (annual reports land by ~April)
      let Y = new Date().getUTCFullYear() - 1, rev = [];
      for (let k = 0; k < 2; k++, Y--) {
        rev = [await frames("Revenues", "USD", `CY${Y}`), await frames("RevenueFromContractWithCustomerExcludingAssessedTax", "USD", `CY${Y}`)];
        if (rev[0].size + rev[1].size > 2500) break;
      }
      const [revP1, revP2, ni, oi, gp, eq, debt1, debt2] = await Promise.all([
        frames("Revenues", "USD", `CY${Y - 1}`), frames("RevenueFromContractWithCustomerExcludingAssessedTax", "USD", `CY${Y - 1}`),
        frames("NetIncomeLoss", "USD", `CY${Y}`), frames("OperatingIncomeLoss", "USD", `CY${Y}`), frames("GrossProfit", "USD", `CY${Y}`),
        frames("StockholdersEquity", "USD", `CY${Y}Q4I`), frames("LongTermDebtNoncurrent", "USD", `CY${Y}Q4I`), frames("LongTermDebt", "USD", `CY${Y}Q4I`)
      ]);
      const covers = coverMap(await Promise.all(coverPeriods(Date.now()).map((p) =>
        getJSON(`https://data.sec.gov/api/xbrl/frames/dei/EntityCommonStockSharesOutstanding/shares/${p}.json`, { headers: headers(), timeoutMs: 30000 }).catch(() => null))));
      const caps = await nasdaqCaps();
      const ciks = new Set([...rev[0].keys(), ...rev[1].keys()]);
      const fund = [...ciks].map((cik) => ({ cik, r: pick(rev, cik), t: byCik.get(cik) })).filter((x) => x.t && x.r >= 1e9)
        .sort((a, b) => b.r - a.r).slice(0, TOP)
        .map(({ cik, r, t }) => ({ cik, ticker: t.ticker, name: t.name, rev: r, revPrev: pick([revP1, revP2], cik), ni: ni.get(cik) ?? null, oi: oi.get(cik) ?? null, gp: gp.get(cik) ?? null, eq: eq.get(cik) ?? null, debt: pick([debt1, debt2], cik), shares: covers.get(cik)?.val ?? null, sharesEnd: covers.get(cik)?.end ?? null }));

      // insider buying and selling (cached per quarter; a failure just leaves the columns empty)
      let ins = null;
      try { ins = await insiders.latest({ headers: headers(), cache: { get: (q) => readJSON(`insiders-${q}.json`, null), set: (q, v) => writeJSON(`insiders-${q}.json`, v) } }); } catch { ins = null; }
      for (const f of fund) f.ins = ins ? ins.map.get(f.cik) || null : undefined;

      // a year of prices for each, 6 at a time
      const prices = {}, priceErr = {};
      let next = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (next < fund.length) {
          const f = fund[next++];
          try { const s = priceOf(await yahoo.chart(f.ticker, { range: "1y", interval: "1d", events: "split" }, 12000)); if (s) prices[f.ticker] = s; else priceErr[f.ticker] = "too little history"; }
          catch (e) { priceErr[f.ticker] = String(e.status || e.message).slice(0, 60); }
        }
      }));
      // Yahoo sometimes throttles a burst: retry the failures once, one at a time (404s are real)
      for (const t of Object.keys(priceErr).filter((t) => priceErr[t] !== "404")) {
        await new Promise((r) => setTimeout(r, 400));
        try { const st = priceOf(await yahoo.chart(t, { range: "1y", interval: "1d", events: "split" }, 12000)); if (st) { prices[t] = st; delete priceErr[t]; } } catch {}
      }
      data = { v: VERSION, builtAt: Date.now(), year: Y, rows: rows(fund, prices, caps), universe: fund.length, priceErr, insiderQuarters: ins?.quarters || null };
      writeJSON("screen-data.json", data);
      lastError = null;
      report(data.rows.length > fund.length * 0.8 ? "ok" : "warn", `${data.rows.length} of ${fund.length} companies with prices · fundamentals for ${Y}`);
      notifySaved();
    } catch (e) {
      lastError = String(e.message || e);
      report(data ? "warn" : "bad", `rebuild failed: ${lastError}${data ? " · showing the last good copy" : ""}`);
    } finally { building = false; send("screen:update", meta()); }
  }

  const meta = () => ({ insiderQuarters: data?.insiderQuarters || null, builtAt: data?.builtAt || 0, year: data?.year || null, count: data?.rows?.length || 0, universe: data?.universe || 0, building, error: lastError });

  // ---------- saved screens ----------
  const saves = () => readJSON("screens.json", { screens: [] }).screens || [];
  const writeSaves = (s) => writeJSON("screens.json", { screens: s });
  function notifySaved() {
    const list = saves();
    if (!list.length || !data?.rows) return;
    for (const s of list) {
      const now = rowsNow().filter((r) => passes(r, s.filters)).map((r) => r.ticker);
      const fresh = s.last ? now.filter((t) => !s.last.includes(t)) : [];
      if (s.notify && fresh.length && Notification?.isSupported?.()) {
        const n = new Notification({ title: `Screen "${s.name}": ${fresh.length} new name${fresh.length > 1 ? "s" : ""}`, body: fresh.slice(0, 8).join(", ") + (fresh.length > 8 ? "…" : ""), tk: { kind: "screen", page: "screen" } });
        n.on("click", () => showPage("screen"));
        n.show();
      }
      s.last = now;
      s.fresh = fresh;
    }
    writeSaves(list);
  }

  // P/S percentile per symbol from the valuation-history engine; null until it has built once
  function lowsNow() {
    const v = ctx.valuation;
    if (!v) return null;
    try {
      v.maybeBuild();
      const r = v.scan({ metric: "PS", window: "5Y" });
      return r?.rows?.length ? Object.fromEntries(r.rows.map((x) => [String(x.sym).toUpperCase(), x.pctile])) : null;
    } catch { return null; }
  }
  const rowsNow = () => withLows(data?.rows || [], lowsNow());

  ipcMain.handle("screen:data", () => ({ ...meta(), rows: rowsNow() }));
  ipcMain.handle("screen:rebuild", () => { build(); return true; });
  ipcMain.handle("screen:saves", () => saves());
  ipcMain.handle("screen:save", (_e, s) => {
    const name = String(s?.name || "").trim().slice(0, 60);
    if (!name) return { ok: false, error: "Give the screen a name." };
    const list = saves().filter((x) => x.name !== name);
    const now = data?.rows ? rowsNow().filter((r) => passes(r, s.filters)).map((r) => r.ticker) : null;
    list.push({ name, filters: (s.filters || []).slice(0, 12), sort: s.sort || null, notify: !!s.notify, last: now, fresh: [] });
    writeSaves(list);
    return { ok: true, screens: list };
  });
  ipcMain.handle("screen:delete", (_e, name) => { writeSaves(saves().filter((x) => x.name !== name)); return saves(); });

  report(data ? "ok" : "warn", data ? `${data.rows.length} companies · fundamentals for ${data.year}` : "not built yet");
  const stale = () => !data || data.v !== VERSION || Date.now() - data.builtAt > DAY;
  setTimeout(() => { if (stale()) build(); }, 90e3); // after everything else has loaded
  setInterval(() => { if (stale()) build(); }, 3600e3);
}

module.exports = { register, rows, withLows, passes, priceStats, priceOf, coverMap, coverPeriods, frameMap, pick };
