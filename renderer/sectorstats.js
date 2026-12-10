/* Sector page arithmetic shared by the Sectors page and the tests (plain functions, no DOM): returns, the value- and
   equal-weighted indexes, sub-sector tables, leaders, the M&A deal rule and the headline filter. Every function takes
   the sector's data (its snapshot, companies, rules) as arguments, so one copy serves every sector.
   In the app it is window.TkSectorStats; under Node it is module.exports. renderer/fintechstats.js wraps it for Fintech.

   The snapshot comes from src/sectors.js:
     { id, subsectors: [{ id, name, blurb }], companies: [{ sym, sub, name, cap, price, d1 }], benchmarks: [{ sym, name }],
       dates: ["yyyy-mm-dd", …] (SPY's trading days, ascending), closes: { SYM: [close|null, …] aligned to dates }, … }
   A company that listed recently has nulls before its first close; it joins the indexes on its second day (its first
   daily move), so a late listing never reaches back in time. Returns are in percent. */
(() => {
  const NODE = typeof module === "object" && !!module.exports;

  const PERIODS = ["1D", "1W", "1M", "3M", "YTD", "1Y", "3Y"];
  const DAY = 864e5;
  const CARRY = 5; // a missing close is bridged from the last one up to this many trading days back

  // ---------- dates and returns ----------
  const ymd = (d) => d.toISOString().slice(0, 10);
  /** The calendar date a period starts on, counted back from `t` (yyyy-mm-dd). Month steps that overflow
   *  (May 31 − 3 months) land on the last day of the target month. */
  function periodStart(t, period) {
    const y = +t.slice(0, 4), m = +t.slice(5, 7) - 1, d = +t.slice(8, 10);
    if (period === "YTD") return `${y - 1}-12-31`;
    if (period === "1W") return ymd(new Date(Date.UTC(y, m, d - 7)));
    const months = { "1M": 1, "3M": 3, "1Y": 12, "3Y": 36 }[period];
    if (!months) return t;
    const x = new Date(Date.UTC(y, m - months, d));
    if (x.getUTCMonth() !== (((m - months) % 12) + 12) % 12) x.setUTCDate(0);
    return ymd(x);
  }
  /** Index of the last date on or before `day` (yyyy-mm-dd), or −1. */
  function indexOnOrBefore(dates, day) {
    let lo = 0, hi = dates.length - 1, out = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= day) { out = mid; lo = mid + 1; } else hi = mid - 1; }
    return out;
  }
  /** Index of the period's reference close: the last trading day on or before the period's start. 1D is the
   *  trading day before the last one. `today` (yyyy-mm-dd) defaults to the last date. When the history doesn't reach
   *  back far enough the first date is used; −1 for no dates. */
  function startIndex(dates, period, today) {
    if (!dates?.length) return -1;
    const end = today ? Math.max(0, indexOnOrBefore(dates, today)) : dates.length - 1;
    if (period === "1D") return Math.max(0, end - 1);
    return Math.max(0, indexOnOrBefore(dates, periodStart(today || dates[end], period)));
  }
  /** % change from closes[i0] to closes[i1]; null if either is missing. */
  const ret = (closes, i0, i1) => {
    const a = closes?.[i0], b = closes?.[i1];
    return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
  };
  /** The last close at or before i, looking back at most `carry` trading days, or null. */
  function closeAt(c, i, carry = CARRY) {
    for (let k = i; k >= 0 && k >= i - carry; k--) if (c?.[k] > 0) return c[k];
    return null;
  }
  const lastClose = (c) => { for (let k = (c?.length || 0) - 1; k >= 0; k--) if (c[k] > 0) return c[k]; return null; };

  /** Map sym → { period: % | null } for every company and benchmark. The end is the last date (a company that
   *  didn't trade on it is measured to its last close within a week); the start must be a real close. */
  function companyReturns(snap) {
    const out = new Map(), dates = snap?.dates || [], end = dates.length - 1;
    const starts = Object.fromEntries(PERIODS.map((p) => [p, startIndex(dates, p)]));
    for (const c of [...(snap?.companies || []), ...(snap?.benchmarks || [])]) {
      const cl = snap.closes?.[c.sym], r = {};
      for (const p of PERIODS) {
        const a = cl?.[starts[p]], b = p === "1D" ? cl?.[end] : closeAt(cl, end);
        r[p] = end > 0 && a > 0 && b > 0 ? (b / a - 1) * 100 : null;
      }
      if (r["1D"] == null && c.d1 != null && Number.isFinite(c.d1)) r["1D"] = c.d1;
      out.set(c.sym, r);
    }
    return out;
  }

  // ---------- indexes ----------
  /** A sector index over the period, rebased to 100 at its start: { dates, values }.
   *  opts.weight "cap" (default): each company weighted by its market value the day before (today's value scaled back
   *  by its price); "equal": the average daily move. opts.sub limits it to one sub-sector. Chain-linked daily: a day's
   *  move counts the companies with a close that day and the day before, so a new listing joins from its first move. */
  function indexSeries(snap, period, opts = {}) {
    const dates = snap?.dates || [], end = dates.length - 1, i0 = startIndex(dates, period);
    if (i0 < 0) return { dates: [], values: [] };
    const cap = opts.weight !== "equal";
    const rows = (snap.companies || []).filter((c) => !opts.sub || c.sub === opts.sub).map((c) => {
      const cl = snap.closes?.[c.sym] || [], last = lastClose(cl);
      return { cl, w: cap ? (c.cap > 0 && last > 0 ? c.cap / last : 0) : 1 };
    }).filter((r) => r.w > 0);
    const values = [100];
    let level = 100;
    for (let i = i0 + 1; i <= end; i++) {
      let num = 0, den = 0;
      for (const r of rows) {
        const cur = r.cl[i];
        if (!(cur > 0)) continue;
        const prev = closeAt(r.cl, i - 1);
        if (!(prev > 0)) continue;
        const w = cap ? r.w * prev : 1;
        num += w * (cur / prev - 1); den += w;
      }
      if (den > 0) level *= 1 + num / den;
      values.push(level);
    }
    return { dates: dates.slice(i0, end + 1), values };
  }
  /** A benchmark's closes over the period rebased to 100 at the start (null on days without a close), or null. */
  function benchSeries(snap, sym, period) {
    const dates = snap?.dates || [], end = dates.length - 1, i0 = startIndex(dates, period), cl = snap?.closes?.[sym];
    if (i0 < 0 || !cl) return null;
    let base = null;
    for (let i = i0; i <= end && base == null; i++) if (cl[i] > 0) base = cl[i];
    if (base == null) return null;
    return { dates: dates.slice(i0, end + 1), values: cl.slice(i0, end + 1).map((v) => (v > 0 ? (v / base) * 100 : null)) };
  }
  /** % change of an index series from start to end. */
  const seriesReturn = (s) => (s?.values?.length ? (s.values[s.values.length - 1] / s.values[0] - 1) * 100 : null);

  const median = (xs) => {
    const a = xs.filter((v) => v != null && Number.isFinite(v)).sort((x, y) => x - y);
    return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null;
  };

  /** Per sub-sector, in the snapshot's order: { id, name, n, cap, share (% of the universe's value), ret (the
   *  cap-weighted index's return, as on the chart), eqRet (median company return), best, worst ({ sym, ret }) }.
   *  `R` (companyReturns(snap)) can be passed in when the caller already has it. */
  function subStats(snap, period, R = companyReturns(snap)) {
    const subs = snap?.subsectors || [], cos = snap?.companies || [];
    const total = cos.reduce((s, c) => s + (c.cap > 0 ? c.cap : 0), 0);
    return subs.map((s) => {
      const members = cos.filter((c) => c.sub === s.id);
      const cap = members.reduce((a, c) => a + (c.cap > 0 ? c.cap : 0), 0);
      const rs = members.map((c) => ({ sym: c.sym, ret: R.get(c.sym)?.[period] ?? null })).filter((x) => x.ret != null).sort((a, b) => b.ret - a.ret);
      return {
        id: s.id, name: s.name, n: members.length, cap, share: total > 0 ? (cap / total) * 100 : 0,
        ret: members.length ? seriesReturn(indexSeries(snap, period, { weight: "cap", sub: s.id })) : null,
        eqRet: median(rs.map((x) => x.ret)), best: rs[0] || null, worst: rs.length ? rs[rs.length - 1] : null
      };
    });
  }

  /** The n biggest risers and fallers over the period: { up, down } of { sym, name, sub, ret }. Only companies that
   *  actually rose are in `up` and only fallers in `down`, so either can be shorter than n. */
  function leaders(snap, period, n = 5, R = companyReturns(snap)) {
    const rows = (snap?.companies || []).map((c) => ({ sym: c.sym, name: c.name, sub: c.sub, ret: R.get(c.sym)?.[period] ?? null })).filter((x) => x.ret != null);
    return { up: rows.filter((x) => x.ret > 0).sort((a, b) => b.ret - a.ret).slice(0, n), down: rows.filter((x) => x.ret < 0).sort((a, b) => a.ret - b.ret).slice(0, n) };
  }

  // ---------- M&A ----------
  const normSym = (t) => String(t || "").trim().toUpperCase().replace(/[./]/g, "-");
  const symMaps = new WeakMap();
  function subBySym(list) {
    let m = symMaps.get(list);
    if (!m) { m = new Map((list || []).map((c) => [normSym(c.sym), c.sub])); symMaps.set(list, m); }
    return m;
  }
  // SIC tables may use ranges ("3570-3579"); exact codes win over ranges
  const sicCache = new WeakMap();
  function sicLookup(table, sic) {
    if (!table || !sic) return null;
    let t = sicCache.get(table);
    if (!t) {
      t = { exact: new Map(), ranges: [] };
      for (const [k, v] of Object.entries(table)) {
        const m = String(k).match(/^(\d+)\s*-\s*(\d+)$/);
        if (m) t.ranges.push([+m[1], +m[2], v]); else t.exact.set(+k, v);
      }
      sicCache.set(table, t);
    }
    if (t.exact.has(sic)) return t.exact.get(sic);
    for (const [a, b, v] of t.ranges) if (sic >= a && sic <= b) return v;
    return null;
  }
  const firstSub = (pairs, text) => (pairs || []).find(([re]) => re.test(text))?.[1] || null;

  /** Is this M&A deal (src/mna.js) one of this sector's? { sub, why } or null. `universe` is [{ sym, sub }] (the
   *  snapshot's companies). `rule` (from src/sectors-universe.js) says how; in order:
   *   1. SPAC mergers are left out unless the SPAC's name matches rule.spacRe;
   *   2. a target, then a buyer, on the list: that company's sub-sector;
   *   3. rule.pre: [[nameRegex, sub, why]] tested on the target's name (Fintech: a crypto name);
   *   4. rule.sic: SEC industry codes (or ranges) that count on their own → sub;
   *   5. rule.gated: codes that count only when the name or SEC industry title matches rule.gateRe;
   *   6. a SPAC that got past step 1: its sub-sector from rule.spacSub (or rule.refine) name rules, else rule.spacDefault.
   *  For steps 4 and 5, rule.refine ([[nameRegex, sub]]) can move a deal to a better sub-sector by the target's name
   *  (a REIT by property type, a chip maker by what it makes). rule.word names the sector in the reasons. */
  function classifyDeal(deal, universe, rule = {}) {
    if (!deal?.target) return null;
    const name = String(deal.target.name || ""), M = subBySym(universe || []), word = rule.word || "sector";
    const spac = deal.type === "SPAC merger";
    if (spac && !(rule.spacRe && rule.spacRe.test(name))) return null;
    for (const t of deal.target.tickers || []) { const s = M.get(normSym(t)); if (s) return { sub: s, why: "target in universe" }; }
    for (const a of deal.acquirers || []) for (const t of a.tickers || []) { const s = M.get(normSym(t)); if (s) return { sub: s, why: "buyer in universe" }; }
    for (const [re, sub, why] of rule.pre || []) if (re.test(name)) return { sub, why };
    const sic = +deal.sic || 0;
    const direct = sicLookup(rule.sic, sic);
    if (direct) return { sub: firstSub(rule.refine, name) || direct, why: `SIC ${sic}` };
    const gated = sicLookup(rule.gated, sic);
    if (gated && rule.gateRe && rule.gateRe.test(`${name} ${deal.industry || ""}`)) return { sub: firstSub(rule.refine, name) || gated, why: `SIC ${sic} + ${word} name` };
    if (spac) return { sub: firstSub(rule.spacSub || rule.refine, name) || rule.spacDefault, why: `${word} SPAC` };
    return null;
  }

  /** "2025Q3" for a yyyy-mm-dd date. */
  const quarterKey = (date) => `${String(date).slice(0, 4)}Q${Math.floor((+String(date).slice(5, 7) - 1) / 3) + 1}`;
  /** The last n quarter keys ending with `now`'s, oldest first. */
  function quarterKeys(n, now = Date.now()) {
    const d = new Date(now), out = [];
    let y = d.getUTCFullYear(), q = Math.floor(d.getUTCMonth() / 3) + 1;
    for (let i = 0; i < n; i++) { out.unshift(`${y}Q${q}`); if (--q < 1) { q = 4; y--; } }
    return out;
  }

  /** A sector's deals (already classified: each has .sub) summed up: { byQuarter: [{ q, n, value, bySub: { id: n } }]
   *  for the last 12 quarters, bySub: [{ id, n, value }] in `subs` order, total, disclosed (how many have a size),
   *  largest (the deal, or null) }. value sums the disclosed sizes; bySub, total and largest count every deal given. */
  function dealStats(deals, now = Date.now(), subs = []) {
    const keys = quarterKeys(12, now), idx = new Map(keys.map((k, i) => [k, i]));
    const byQuarter = keys.map((q) => ({ q, n: 0, value: 0, bySub: {} }));
    const by = new Map(subs.map((s) => [s.id, { id: s.id, n: 0, value: 0 }]));
    let disclosed = 0, largest = null;
    for (const d of deals || []) {
      const v = d.value > 0 ? d.value : null;
      if (v != null) { disclosed++; if (!largest || v > largest.value) largest = d; }
      const s = by.get(d.sub); if (s) { s.n++; s.value += v || 0; }
      const o = byQuarter[idx.get(quarterKey(d.date))];
      if (o) { o.n++; o.value += v || 0; o.bySub[d.sub] = (o.bySub[d.sub] || 0) + 1; }
    }
    return { byQuarter, bySub: [...by.values()], total: (deals || []).length, disclosed, largest };
  }

  // ---------- news ----------
  // Words that are ordinary English (or places, or headline filler) as well as a company's name. A company whose
  // whole cleaned name is one of these ("Target", "Coherent", "Progressive") only matches with a company-like
  // context after it ("Target's", "Target Corp", "Target shares"); a multi-word name starting with one ("Texas
  // Instruments", "United Rentals") only matches in full.
  const COMMON = new Set(("a an and the of for in on at to by with new first one two three united american america national " +
    "international general global southern northern western eastern pacific atlantic central mid north south east west " +
    "texas california florida carolina virginia jersey york public royal digital delta southwest progressive target ball " +
    "block coherent flex zebra corning dominion visa gap state street universal continental republic sun star energy power " +
    "water gas oil air capital financial health care home depot dollar mosaic waste management crown castle iron mountain " +
    "realty income regency best buy tractor supply ross stores booking carnival marathon phillips diamond monster brown " +
    "simply good beyond post land lakes vital alaska spirit frontier sky wing kite page match snap williams martin johnson " +
    "parker union hunt old duke church dwight morris jack henry graham brands smith may well fair fox news live nation " +
    "charter freeport archer arch ally axon oracle chord cheniere solid sandisk best hormel morgan stanley " +
    "advanced alpha analog applied arthur automatic baker blue bloom boston cardinal carrier charles cincinnati citizens " +
    "comfort consolidated constellation edwards enterprise erie essential essex expand extra federal fifth franklin gaming " +
    "genuine globe hartford host huntington illinois invitation mercury norwegian packaging palo pinnacle principal quest " +
    "ralph raymond regions science silicon steel tower tyler ultra vertex willis midamerica camden avery nova diodes waters " +
    "everest marsh cooper dover parsons woodward tapestry rollins lattice cadence motorola monolithic expeditors").split(/\s+/));
  // ordinary words that still mean the company first in finance headlines: matched bare
  const SAFE = new Set(["Oracle", "Axon", "Ally", "Cheniere", "Sandisk", "Hormel", "Freeport", "Charter"]);
  const SUFFIX = /(?:,?\s+(?:Inc\.?|Incorporated|Corp\.?|Corporation|Co\.?|Company|Companies|Holdings?|Group|plc|PLC|Ltd\.?|Limited|N\.V\.|S\.A\.|SE|AG|L\.P\.|LP|LLC|Trust|Bancorp(?:oration)?|(?:and|&) Co(?:mpany)?\.?|Class [A-Z]|\(The\)|The))+\.?\s*$/;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  /** A company name without its legal suffixes: "Exxon Mobil Corporation" → "Exxon Mobil", "The Kroger Co." → "Kroger". */
  function cleanName(name) {
    let s = String(name || "").replace(/\s+/g, " ").trim().replace(/^The\s+/, "");
    for (let i = 0; i < 3; i++) { const t = s.replace(SUFFIX, "").trim(); if (t === s) break; s = t; }
    return s.replace(/[\s,.]+$/, "");
  }
  const lc = (w) => w.toLowerCase().replace(/[^a-z]/g, "");
  /** A case-sensitive regex source for the names headlines use for a company, made from its name, or null when the
   *  name is too short or too ordinary to find safely. See COMMON for how ordinary words are handled. */
  function autoAlias(name) {
    const base = cleanName(name);
    if (!base) return null;
    const words = base.split(/\s+/);
    if (words.length === 1) {
      const w = words[0];
      if (/^[A-Z0-9&]+$/.test(w)) return w.length >= 3 && !/^(?:ON|IT|AI|US|AM|PM|TV|GO|NOW|ALL|ONE|NEW|ARE|BIG)$/.test(w) ? `\\b${esc(w)}\\b` : null;
      if (w.length < 3) return null;
      if (COMMON.has(lc(w)) && !SAFE.has(w)) return `\\b${esc(w)}(?:'s| Inc\\b| Corp\\b| Co\\b| shares| stock| earnings| results)`;
      return `\\b${esc(w)}\\b`;
    }
    const out = [`\\b${esc(base)}\\b`];
    // a distinctive first word works alone ("Exxon", "Micron"); an ordinary one ("Texas", "United") doesn't
    const first = words[0].replace(/[,.]$/, "");
    if (first.length >= 4 && /^[A-Z][a-zA-Z-]+$/.test(first) && (SAFE.has(first) || !COMMON.has(lc(first)))) out.push(`\\b${esc(first)}\\b(?!-)`);
    return out.join("|");
  }

  const TICKER_RES = [/\$([A-Z]{1,5})\b/g, /\((?:(?:NYSE|NASDAQ|Nasdaq|NYSE American|NYSE Arca|Cboe)\s*:\s*)?([A-Z]{1,5})\)/g];
  const matcherCache = new WeakMap();
  /** The ticker set and name regexes for a list of companies: an explicit alias (opts.alias[sym], then the company's
   *  own .alias) wins; otherwise one is made from the name when opts.auto is set. Memoized per list and opts. */
  function matchers(universe, opts = {}) {
    const list = universe || [];
    let per = matcherCache.get(list);
    if (!per) { per = new WeakMap(); matcherCache.set(list, per); }
    let m = per.get(opts);
    if (!m) {
      const alias = [];
      for (const c of list) {
        const src = opts.alias?.[c.sym] || c.alias || (opts.auto ? autoAlias(c.name) : null);
        if (!src) continue;
        try { alias.push([c.sym, new RegExp(src)]); } catch {}
      }
      m = { syms: new Set(list.map((c) => c.sym)), alias };
      per.set(opts, m);
    }
    return m;
  }
  const textOf = (s) => `${s?.title || ""} ${s?.summary || ""}`;
  /** Theme ids a text touches. */
  const themesOf = (text, themes = []) => themes.filter((t) => t.re.test(text)).map((t) => t.id);
  /** Companies on the list a text names, by $TICKER, "(NASDAQ: TICKER)" or company name. */
  function tickersIn(text, universe, opts = {}) {
    const m = matchers(universe, opts), out = new Set();
    for (const re of TICKER_RES) for (const x of text.matchAll(re)) if (m.syms.has(x[1])) out.add(x[1]);
    for (const [sym, re] of m.alias) if (re.test(text)) out.add(sym);
    return [...out];
  }
  /** The stories (src/news/rank.js shape: { id, title, summary, link, updated, … }) that are this sector's news, in the
   *  same order, each copied with `tickers` (companies named) and `themes` (theme ids). opts: { themes: [{ id, name,
   *  core, re }], newsRe, alias, auto }. A story counts when it names a company on the list, touches a core theme or
   *  matches newsRe; the other themes only tag stories that count for another reason. */
  function newsFilter(stories, universe, opts = {}) {
    const out = [], themes = opts.themes || [], core = new Set(themes.filter((t) => t.core).map((t) => t.id));
    for (const s of stories || []) {
      const text = textOf(s), tickers = tickersIn(text, universe, opts), th = themesOf(text, themes);
      if (tickers.length || th.some((id) => core.has(id)) || (opts.newsRe && opts.newsRe.test(text))) out.push({ ...s, tickers, themes: th });
    }
    return out;
  }
  /** How many stories touch each theme in the last 24 hours and 7 days: [{ id, name, n24h, n7d }] in `themes` order. */
  function themeCounts(stories, now = Date.now(), themes = []) {
    const rows = themes.map((t) => ({ id: t.id, name: t.name, n24h: 0, n7d: 0 })), by = new Map(rows.map((r) => [r.id, r]));
    for (const s of stories || []) {
      const age = now - (s.updated || s.ts || 0);
      if (!(age <= 7 * DAY)) continue;
      for (const id of s.themes || themesOf(textOf(s), themes)) { const r = by.get(id); if (!r) continue; r.n7d++; if (age <= DAY) r.n24h++; }
    }
    return rows;
  }

  const api = { PERIODS, periodStart, startIndex, ret, closeAt, companyReturns, indexSeries, benchSeries, seriesReturn, median, subStats, leaders,
    normSym, sicLookup, classifyDeal, quarterKey, quarterKeys, dealStats, cleanName, autoAlias, matchers, themesOf, tickersIn, newsFilter, themeCounts };
  if (NODE) module.exports = api; else window.TkSectorStats = api;
})();
