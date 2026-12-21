// Hedge-fund 13F math, kept pure so it can be tested on fixtures. src/hf.js does the fetching.
//  - parseInfoTable: a 13F information table (XML) → holdings rows
//  - summarize / weights: a fund's long-stock portfolio (options and bond principal kept apart)
//  - compare: one quarter against the previous (new, added, trimmed, same, exited)
//  - overlap: cosine similarity of two funds' weights (1 = identical books, 0 = nothing in common)
//  - basketReturns / corr: how two current portfolios would have moved together over the past year
//  - crowd: every stock the tracked funds hold, with how many hold it and who bought or sold

const SAME_BAND = 0.005; // share-count changes under 0.5% count as unchanged

const decode = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "'").replace(/&quot;/g, '"').trim();
const tagIn = (xml, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "i").exec(xml); return m ? m[1] : ""; };
const num = (s) => { const v = Number(String(s || "").replace(/,/g, "").trim()); return Number.isFinite(v) ? v : 0; };

/**
 * 13F information table XML → [{ name, cls, cusip, value ($), shares, type: "SH"|"PRN", putCall: ""|"Put"|"Call" }].
 * Rows for the same security and option side are summed (filers split one position across managers).
 * Values are dollars; pass { thousands: true } for filings made before 2023, which reported $ thousands.
 * Some filers still report thousands by mistake: when the median implied share price is under $0.50, values are scaled up.
 */
function parseInfoTable(xml, { thousands = false } = {}) {
  const clean = String(xml || "").replace(/<(\/?)[A-Za-z0-9_-]+:/g, "<$1");
  const re = /<infoTable>([\s\S]*?)<\/infoTable>/gi, by = new Map();
  let m;
  while ((m = re.exec(clean))) {
    const t = m[1], amt = tagIn(t, "shrsOrPrnAmt");
    const row = {
      name: decode(tagIn(t, "nameOfIssuer")), cls: decode(tagIn(t, "titleOfClass")), cusip: decode(tagIn(t, "cusip")).toUpperCase(),
      value: num(tagIn(t, "value")), shares: num(tagIn(amt, "sshPrnamt")), type: decode(tagIn(amt, "sshPrnamtType")).toUpperCase() === "PRN" ? "PRN" : "SH",
      putCall: (/^put$/i.test(decode(tagIn(t, "putCall"))) ? "Put" : /^call$/i.test(decode(tagIn(t, "putCall"))) ? "Call" : "")
    };
    if (!row.cusip) continue;
    const k = `${row.cusip}|${row.putCall}|${row.type}`, prev = by.get(k);
    if (prev) { prev.value += row.value; prev.shares += row.shares; } else by.set(k, row);
  }
  const rows = [...by.values()];
  let scale = thousands ? 1000 : 1;
  if (scale === 1) {
    const px = rows.filter((r) => r.type === "SH" && !r.putCall && r.shares > 0 && r.value > 0).map((r) => r.value / r.shares).sort((a, b) => a - b);
    if (px.length >= 3 && px[Math.floor(px.length / 2)] < 0.5) scale = 1000;
  }
  if (scale !== 1) for (const r of rows) r.value *= scale;
  return rows;
}

/** The issuer part of a CUSIP (first 6 characters): share classes of one company (GOOGL, GOOG) count as one. */
const issuerOf = (cusip) => String(cusip || "").slice(0, 6);
const isStock = (r) => r.type === "SH" && !r.putCall;

/** Totals for one filing: all reported value, long stock, calls, puts, bond principal, positions, top-10 share. */
function summarize(rows) {
  const out = { total: 0, stock: 0, calls: 0, puts: 0, debt: 0, positions: 0, top10: null };
  const byIssuer = new Map();
  for (const r of rows || []) {
    out.total += r.value;
    if (r.putCall === "Call") out.calls += r.value;
    else if (r.putCall === "Put") out.puts += r.value;
    else if (r.type === "PRN") out.debt += r.value;
    else { out.stock += r.value; byIssuer.set(issuerOf(r.cusip), (byIssuer.get(issuerOf(r.cusip)) || 0) + r.value); }
  }
  out.positions = byIssuer.size;
  if (out.stock > 0) out.top10 = [...byIssuer.values()].sort((a, b) => b - a).slice(0, 10).reduce((s, v) => s + v, 0) / out.stock;
  return out;
}

/** Long-stock weights by issuer: Map issuer → share of the fund's long stock (sums to 1). */
function weights(rows) {
  const m = new Map();
  let tot = 0;
  for (const r of rows || []) if (isStock(r) && r.value > 0) { const k = issuerOf(r.cusip); m.set(k, (m.get(k) || 0) + r.value); tot += r.value; }
  if (tot > 0) for (const [k, v] of m) m.set(k, v / tot);
  return m;
}

/**
 * This quarter against the previous one, for long stock by issuer.
 * → { positions: [{ issuer, cusip, name, cls, value, shares, weight, prevShares, prevWeight, change (share ratio − 1 or null), status }],
 *     exits: [{ issuer, cusip, name, value, shares, prevWeight, status: "EXIT" }], turnover (half the summed weight change, 0–1) }
 * status: NEW (not held last quarter), ADD, TRIM, SAME (within ±0.5%). With no previous filing every status is null.
 */
function compare(cur, prev) {
  const group = (rows) => {
    const m = new Map();
    for (const r of rows || []) {
      if (!isStock(r)) continue;
      const k = issuerOf(r.cusip), g = m.get(k);
      if (g) { g.value += r.value; g.shares += r.shares; if (r.value > g.top) { g.top = r.value; g.cusip = r.cusip; g.name = r.name; g.cls = r.cls; } }
      else m.set(k, { issuer: k, cusip: r.cusip, name: r.name, cls: r.cls, value: r.value, shares: r.shares, top: r.value });
    }
    return m;
  };
  const a = group(cur), b = prev ? group(prev) : null;
  const wa = weights(cur), wb = prev ? weights(prev) : new Map();
  const positions = [...a.values()].map((g) => {
    const p = b?.get(g.issuer);
    let status = null, change = null;
    if (b) {
      if (!p || !(p.shares > 0)) status = "NEW";
      else { change = g.shares / p.shares - 1; status = Math.abs(change) < SAME_BAND ? "SAME" : change > 0 ? "ADD" : "TRIM"; }
    }
    return { issuer: g.issuer, cusip: g.cusip, name: g.name, cls: g.cls, value: g.value, shares: g.shares, weight: wa.get(g.issuer) || 0,
      prevShares: p ? p.shares : null, prevWeight: b ? wb.get(g.issuer) || 0 : null, change, status };
  }).sort((x, y) => y.value - x.value);
  const exits = b ? [...b.values()].filter((g) => !a.has(g.issuer)).map((g) => ({ issuer: g.issuer, cusip: g.cusip, name: g.name, value: g.value, shares: g.shares, prevWeight: wb.get(g.issuer) || 0, status: "EXIT" })).sort((x, y) => y.value - x.value) : [];
  let turnover = null;
  if (b) {
    let s = 0;
    for (const k of new Set([...wa.keys(), ...wb.keys()])) s += Math.abs((wa.get(k) || 0) - (wb.get(k) || 0));
    turnover = s / 2;
  }
  return { positions, exits, turnover };
}

/** Cosine similarity of two weight maps (0–1). */
function overlap(wa, wb) {
  let dot = 0, na = 0, nb = 0;
  for (const [k, v] of wa) { na += v * v; const u = wb.get(k); if (u) dot += v * u; }
  for (const v of wb.values()) nb += v * v;
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : null;
}

/** Issuers two funds both hold, by the smaller of the two weights (the part of the books that is the same). */
function shared(pa, pb) {
  const m = new Map(pb.map((p) => [p.issuer, p]));
  return pa.filter((p) => m.has(p.issuer)).map((p) => ({ issuer: p.issuer, name: p.name, a: p.weight, b: m.get(p.issuer).weight, common: Math.min(p.weight, m.get(p.issuer).weight) }))
    .sort((x, y) => y.common - x.common);
}

/**
 * Daily returns of a fixed basket. basket: [{ sym, w }] (any scale); prices: { sym → [[ms, close]] }.
 * Each day uses the names with a return that day, reweighted to sum to 1; days with under half the basket's weight are skipped.
 * → Map dayKey ("YYYY-MM-DD") → return.
 */
function basketReturns(basket, prices) {
  const tot = basket.reduce((s, b) => s + (prices[b.sym]?.length > 1 ? b.w : 0), 0);
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const acc = new Map();
  if (!(tot > 0)) return new Map();
  for (const { sym, w } of basket) {
    const p = prices[sym];
    if (!p || p.length < 2) continue;
    for (let i = 1; i < p.length; i++) {
      if (!(p[i - 1][1] > 0) || !(p[i][1] > 0)) continue;
      const k = day(p[i][0]), r = p[i][1] / p[i - 1][1] - 1;
      if (!Number.isFinite(r) || Math.abs(r) > 0.9) continue; // a bad print, not a move
      const a = acc.get(k) || { s: 0, w: 0 };
      a.s += w * r; a.w += w; acc.set(k, a);
    }
  }
  const out = new Map();
  for (const [k, a] of acc) if (a.w >= tot / 2) out.set(k, a.s / a.w);
  return out;
}

/** Pearson correlation of two day-keyed return maps over their common days (null under 60 days). */
function corr(ra, rb) {
  const xs = [], ys = [];
  for (const [k, x] of ra) { const y = rb.get(k); if (y != null) { xs.push(x); ys.push(y); } }
  const n = xs.length;
  if (n < 60) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/**
 * Every issuer the funds hold. funds: [{ id, positions, exits }] (from compare).
 * → [{ issuer, cusip, name, holders: [{ id, value, weight, status, change }], sellers: [{ id, status }], n, value, avgWeight, buyers, sells, net }]
 * buyers = NEW + ADD, sells = TRIM + EXIT; sorted by number of holders, then value.
 */
function crowd(funds) {
  const m = new Map();
  const get = (p) => { let g = m.get(p.issuer); if (!g) { g = { issuer: p.issuer, cusip: p.cusip, name: p.name, holders: [], exited: [], top: 0 }; m.set(p.issuer, g); } return g; };
  for (const f of funds) {
    for (const p of f.positions || []) { const g = get(p); g.holders.push({ id: f.id, value: p.value, weight: p.weight, status: p.status, change: p.change }); if (p.value > g.top) { g.top = p.value; g.cusip = p.cusip; g.name = p.name; } }
    for (const p of f.exits || []) get(p).exited.push({ id: f.id, value: p.value, prevWeight: p.prevWeight, status: "EXIT" });
  }
  return [...m.values()].map((g) => {
    const buyers = g.holders.filter((h) => h.status === "NEW" || h.status === "ADD").length;
    const sells = g.holders.filter((h) => h.status === "TRIM").length + g.exited.length;
    const value = g.holders.reduce((s, h) => s + h.value, 0);
    return { issuer: g.issuer, cusip: g.cusip, name: g.name, holders: g.holders.sort((a, b) => b.weight - a.weight), exited: g.exited, n: g.holders.length, value,
      avgWeight: g.holders.length ? g.holders.reduce((s, h) => s + h.weight, 0) / g.holders.length : 0, buyers, sells, net: buyers - sells };
  }).sort((a, b) => b.n - a.n || b.value - a.value);
}

/** OpenFIGI mapping result for one CUSIP → a Yahoo-style US ticker (BRK/B → BRK-B) or null. */
function figiTicker(res) {
  const d = (res?.data || []).filter((x) => x.ticker);
  const pick = d.find((x) => x.exchCode === "US" && /common|adr|reit|depositary|etp|closed-end|mlp|unit/i.test(`${x.securityType} ${x.securityType2}`)) || d.find((x) => x.exchCode === "US") || null;
  return pick ? String(pick.ticker).toUpperCase().replace(/\//g, "-").replace(/\s+/g, "") : null;
}

// EDGAR's 13F issuer names are abbreviated ("BANK OF AMER CORP", "CAPITAL ONE FINL CORP")
const ABBR = { finl: "financial", amer: "america", hldgs: "holdings", hldngs: "holdings", hldg: "holding", intl: "international", svcs: "services", svc: "service", mfg: "manufacturing",
  inds: "industries", cos: "companies", grp: "group", sys: "systems", comm: "communications", communctns: "communications", tech: "technologies", techs: "technologies", natl: "national",
  pptys: "properties", ppty: "property", resh: "research", semiconductor: "semiconductor", entmt: "entertainment", pharm: "pharmaceuticals", pharmaceutical: "pharmaceuticals", ent: "enterprises", bk: "bank", bancorporation: "bancorp" };
const DROP = new Set(["inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "nv", "sa", "ag", "se", "lp", "llc", "the", "holdings", "holding", "group", "new", "del", "de", "cl", "class", "a", "b", "com", "ord", "shs", "adr", "ads", "sponsored", "spons"]);

/** A name reduced for matching: "Bank of America Corp" and "BANK OF AMER CORP" → "bank of america". */
function matchKey(s) {
  return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean)
    .map((w) => ABBR[w] || w).filter((w) => !DROP.has(w)).join(" ");
}

/**
 * SEC company_tickers.json → Map matchKey → { sym, title } (first listing per company: the SEC orders them by size),
 * and Map sym → title. A key two different companies share is dropped.
 */
function secNameMaps(j) {
  const byKey = new Map(), bySym = new Map(), seen = new Set(), dup = new Set();
  for (const r of Object.values(j || {})) {
    const sym = String(r.ticker || "").toUpperCase().replace(/\./g, "-"), title = String(r.title || "");
    if (!sym) continue;
    if (!bySym.has(sym)) bySym.set(sym, title);
    if (seen.has(r.cik_str)) continue;
    seen.add(r.cik_str);
    const k = matchKey(title);
    if (!k) continue;
    if (byKey.has(k) && byKey.get(k).cik !== r.cik_str) dup.add(k); else byKey.set(k, { sym, title, cik: r.cik_str });
  }
  for (const k of dup) byKey.delete(k);
  return { byKey, bySym };
}

/** "ALPHABET INC" → "Alphabet Inc"; keeps short all-caps words that look like acronyms (ASML, AMD). */
function niceName(s) {
  s = String(s || "").replace(/\s*\/[A-Za-z]{2,3}\/?\s*$/, "").replace(/,\s*(Inc|Ltd|Corp|LLC|L\.?P)\b/gi, " $1").replace(/\.\s*$/, "").trim();
  if (/[a-z]/.test(s) && /[A-Z]/.test(s)) return s; // already mixed case (SEC titles): keep
  return s.toLowerCase().replace(/\b([a-z])([a-z]*)/g, (w, a, b) => a.toUpperCase() + b).replace(/\b(Of|And|The|For|On|In)\b/g, (w, _a, i) => (i ? w.toLowerCase() : w))
    .replace(/\b(Inc|Corp|Co|Ltd|Plc|Llc|Lp|Nv|Sa|Ag|Se|Spa)\b\.?/g, (w) => w)
    .replace(/\b(Adr|Ads|Etf|Reit|Amd|Asml|Ibm|Hp|Tsmc|Ups|Nvr|Csx|Ge|Jpmorgan)\b/g, (w) => w === "Jpmorgan" ? "JPMorgan" : w.toUpperCase());
}

module.exports = { parseInfoTable, issuerOf, summarize, weights, compare, overlap, shared, basketReturns, corr, crowd, figiTicker, niceName, matchKey, secNameMaps, SAME_BAND };
