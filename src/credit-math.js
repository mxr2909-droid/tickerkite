// Credit page (CDS): pure functions, no network and no Electron. src/credit.js downloads and caches; this file turns
// DTCC public swap-data rows into 5-year CDS levels and computes the statistics the page shows.
//  - zip: a single-entry zip reader on node:zlib (no zip library is installed)
//  - rows: CSV parsing, the "is this a 5Y on-the-run print" rule, and print → spread in basis points
//  - series: daily median with outlier drop, side-of-coupon resolution for upfront-only prints (cheapest path over the series), change / percentile / default-probability stats
const zlib = require("node:zlib");

// ---------- zip ----------
/** The first entry of a zip archive as a Buffer (stored or deflated). Reads the central directory, so entries
 *  written with a trailing data descriptor (sizes of 0 in the local header) work too. */
function unzipFirst(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("not a zip file");
  if (buf.readUInt16LE(eocd + 10) < 1) throw new Error("empty zip");
  const cd = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error("bad zip directory");
  const method = buf.readUInt16LE(cd + 10), csize = buf.readUInt32LE(cd + 20), local = buf.readUInt32LE(cd + 42);
  if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error("bad zip entry");
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + csize);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return zlib.inflateRawSync(data);
  throw new Error(`unsupported zip method ${method}`);
}

// ---------- csv ----------
/** RFC-4180 CSV → array of header-keyed objects. */
function parseCsv(text) {
  const rows = [];
  let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f); f = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift() || [];
  return rows.map((r) => { const o = {}; head.forEach((h, i) => { o[h] = r[i] ?? ""; }); return o; });
}

// ---------- dates ----------
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
const addDays = (iso, n) => isoDay(dayMs(iso) + n * 864e5);
const isWeekday = (iso) => { const d = new Date(dayMs(iso)).getUTCDay(); return d !== 0 && d !== 6; };

/** The standard 5-year CDS maturity for a trade date: 20 Jun or 20 Dec, rolling on 20 Mar and 20 Sep.
 *  Sep 20 → Mar 19: Dec 20 five years on; Mar 20 → Sep 19: Jun 20 five years on. */
function fiveYearMaturity(iso) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
  if (m > 9 || (m === 9 && d >= 20)) return `${y + 5}-12-20`;
  if (m > 3 || (m === 3 && d >= 20)) return `${y + 5}-06-20`;
  return `${y + 4}-12-20`;
}
const is5Y = (execIso, expIso) => !!execIso && !!expIso && fiveYearMaturity(execIso) === expIso;

/** The latest quarterly IMM payment date (20 Mar/Jun/Sep/Dec) on or before `iso`. */
function prevImm(iso) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
  const qs = [3, 6, 9, 12];
  for (let i = qs.length - 1; i >= 0; i--) if (m > qs[i] || (m === qs[i] && d >= 20)) return `${y}-${String(qs[i]).padStart(2, "0")}-20`;
  return `${y - 1}-12-20`;
}
/** Accrued coupon as a fraction of notional (Act/360) from the previous IMM date to `iso`. */
const accruedFrac = (coupon, iso) => coupon * ((dayMs(iso) - dayMs(prevImm(iso))) / 864e5) / 360;

// ---------- credit triangle ----------
const RF = 0.04, TENOR = 5;
/** Risky annuity of a flat-hazard curve: Σ of discounted survival, continuous approximation. */
const riskyAnnuity = (lambda, r = RF, T = TENOR) => (1 - Math.exp(-(r + lambda) * T)) / (r + lambda);

/** Signed upfront (fraction of notional paid BY the protection buyer, clean) and fixed coupon → par spread (decimal).
 *  Flat hazard λ = s/(1−R); upfront = (s − c)·A(λ); solved by fixed-point iteration. Zero upfront gives s = c; positive gives wider. */
function upfrontToSpread(upfront, coupon, R = 0.4, r = RF, T = TENOR) {
  let s = coupon;
  for (let i = 0; i < 40; i++) {
    const next = coupon + upfront / riskyAnnuity(Math.max(s, 1e-6) / (1 - R), r, T);
    s = Math.max(next, 1e-6);
  }
  return s;
}
/** Index price (par = 100) → spread in bp. A price above par means the buyer is paid upfront (tighter than the coupon). */
const priceToSpreadBp = (price, coupon, R) => upfrontToSpread((100 - price) / 100, coupon, R) * 1e4;
/** Probability of default over 5 years from a spread in bp: 1 − exp(−s/(1−R)·5). */
const defaultProb = (bp, R = 0.4, T = TENOR) => 1 - Math.exp(-(bp / 1e4) / (1 - R) * T);

// ---------- one row → one print ----------
const NUM = (v) => { const n = Number(String(v ?? "").replace(/,/g, "")); return String(v ?? "").trim() === "" || !Number.isFinite(n) ? null : n; };
/** "5,000,000+" is a capped notional (the true size is hidden). */
function parseNotional(s) {
  const t = String(s ?? "").trim();
  if (!t) return { value: null, capped: false };
  return { value: NUM(t.replace(/\+$/, "")), capped: t.endsWith("+") };
}
const SN_FISN = new Set(["NA/CDS Corp SN Sr", "NA/CDS Sov SN Sr"]);
const IX_FISN = "NA/CDS Corp Idx";
const MIN_BP = 1, MAX_BP = 15000;

/** Does a underlier name read like a company or country rather than a bond description ("SR NT 144A", "GLOBAL BD")? */
function isEntityName(n) {
  const s = String(n || "").trim();
  if (!s || /\d/.test(s) || /^no name obtainable/i.test(s)) return false;
  return !/\b(NT|NTS|NOTE|NOTES|BD|BDS|BOND|BONDS|DEB|DEBS|GTD|SR|SUB|JR|MEDIUM|TERM|REGS?|EMTN|SECD|CONV|SENIOR|DTD|PRIORITY|FLTG|FIXED)\b/i.test(s);
}
/** A US/Canadian ISIN's issuer prefix: country + the 6-character CUSIP issuer code ("US156700BD72" → "US156700"). */
const isinIssuer = (id) => (/^(US|CA)[0-9A-Z]{9}\d$/.test(String(id || "")) ? String(id).slice(0, 8) : null);

/**
 * Classify one CSV row. Returns null when it is not a usable 5Y print, else
 *   { kind: "ix"|"sn", key, label, bp }                           a priced print (quoted or index price converted)
 *   { kind: "sn", key, label, cand: [wide, tight|null, coupon] }  an upfront-only print: the file doesn't say which side of
 *                                                                 the coupon it was on, so both par spreads are kept for the series builder
 * `names` is an optional resolver (row → { id, label } | null) for the default name list.
 */
function classifyRow(r, src, names) {
  if (r["Action type"] !== "NEWT" || String(r["Package indicator"]).toUpperCase() === "TRUE") return null;
  const exec = String(r["Execution Timestamp"] || "").slice(0, 10);
  if (!is5Y(exec, r["Expiration Date"])) return null;
  const fisn = r["UPI FISN"], under = String(r["UPI Underlier Name"] || "").trim();
  const q = NUM(r["Spread-Leg 1"]), qn = String(r["Spread notation-Leg 1"] || "").trim();
  const coupon = NUM(r["Fixed rate-Leg 1"]);

  if (src === "cftc") {
    const m = /^CDX\.NA\.(IG|HY)$/.exec(under);
    if (fisn !== IX_FISN || !m) return null;
    const f = NUM(r["Index factor"]);
    if (f != null && Math.abs(f - 1) > 1e-9) return null;
    const hy = m[1] === "HY", R = hy ? 0.3 : 0.4, c = coupon ?? (hy ? 0.05 : 0.01);
    if (q == null) return null;
    let bp = null;
    if (qn === "4") bp = q;
    else if (hy || qn === "1") { // HY is quoted as a price (decimal notation carries price/10,000); IG occasionally too
      const price = qn === "1" ? q : q * 1e4;
      if (price > 40 && price < 160) bp = priceToSpreadBp(price, c, R);
    } else if (qn === "3") bp = q * 1e4;
    if (bp == null || !(bp >= MIN_BP && bp <= MAX_BP)) return null;
    return { kind: "ix", key: m[1], label: `CDX NA ${m[1]}`, bp: +bp.toFixed(1) };
  }

  if (!SN_FISN.has(fisn)) return null;
  const id = String(r["Underlier ID-Leg 1"] || "").trim();
  const hit = names ? names(under, id) : null;
  const issuer = isinIssuer(id);
  const key = hit?.id || (issuer ? issuer : isEntityName(under) ? "N:" + under.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim() : null);
  if (!key) return null;
  const label = hit?.label || (isEntityName(under) ? under : null);
  if (q != null && (qn === "3" || qn === "4")) {
    const bp = qn === "3" ? q * 1e4 : q;
    // a few dealers report values such as 1 or 2.1 in this field, which are not basis points (no 5Y single name trades under 20bp)
    if (!(bp >= 5 && bp <= MAX_BP) || (qn === "4" && q < 20)) return null;
    return { kind: "sn", key, label, bp: +bp.toFixed(1) };
  }
  if (q != null) return null; // price-style notation on a single name: not interpreted
  // no quoted spread: upfront with an exact notional
  const types = String(r["Other payment type"] || "").trim();
  const up = NUM(r["Other payment amount"]), nt = parseNotional(r["Notional amount-Leg 1"]);
  if (types !== "UFRO" || up == null || up <= 0 || nt.capped || !nt.value || (coupon !== 0.01 && coupon !== 0.05)) return null;
  const eff = String(r["Effective Date"] || "").slice(0, 10) || addDays(exec, 1);
  const acc = accruedFrac(coupon, eff), amt = up / nt.value;
  // the reported amount is unsigned and includes accrued coupon: wider than coupon → clean = amt + accrued paid by the buyer;
  // tighter → the buyer is paid clean = amt − accrued
  const wide = upfrontToSpread(amt + acc, coupon) * 1e4;
  const tight = amt - acc > 1e-5 ? upfrontToSpread(-(amt - acc), coupon) * 1e4 : null;
  const t = tight != null && tight >= MIN_BP ? +tight.toFixed(1) : null;
  if (!(wide >= MIN_BP && wide <= MAX_BP)) return t == null ? null : { kind: "sn", key, label, cand: [t, null, coupon] };
  return { kind: "sn", key, label, cand: [+wide.toFixed(1), t, coupon] };
}

/** One day's file → compact record: { date, src, ix: { IG: { p: [bp…] } }, sn: { key: { n, p: [bp…], u: [[wide, tight, coupon]…] } } }. */
function reduceDay(rows, date, src, names) {
  const out = { v: 1, date, src, ix: {}, sn: {} };
  for (const r of rows) {
    const c = classifyRow(r, src, names);
    if (!c) continue;
    const box = c.kind === "ix" ? (out.ix[c.key] ||= { p: [] }) : (out.sn[c.key] ||= { n: null, p: [], u: [] });
    if (c.kind === "sn" && c.label && !box.n) box.n = c.label;
    if (c.cand) box.u.push(c.cand); else box.p.push(c.bp);
  }
  return out;
}

// ---------- daily level ----------
function median(a) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Drop prints more than 3× away (above 3×, below ⅓) from the day's median. */
function dropOutliers(a) {
  const m = median(a);
  return m == null ? [] : a.filter((x) => x <= 3 * m && x >= m / 3);
}
/** Daily level = median of the prints that survive the outlier drop. */
function dailyLevel(a) {
  const k = dropOutliers(a);
  return k.length ? { bp: +median(k).toFixed(2), n: k.length } : null;
}
/**
 * Entries [{ date, p, u }] oldest first → [{ date, bp, n, conv }]. conv = most of the day's prints were converted.
 * Upfront-only prints don't say which side of the coupon they were on, and a single mis-keyed print must not flip the
 * series for months, so the side is chosen for the whole series at once: a cheapest-path search (Viterbi) where
 *  - each day with upfront prints may sit on the wide or the tight side (all of that day's prints together);
 *  - moving between days costs |ln(level ratio)|, so a series stays on one side unless the evidence says otherwise;
 *  - each quoted print disagreeing with the converted level costs |ln ratio|, capped below the cost of dropping a day, so quoted prints decide the side;
 *  - a thin day (fewer than 3 prints) may be dropped as noise for a fixed cost, so lone spikes are skipped;
 *  - with nothing to go on, the series starts on the side the coupon suggests (5% → wide, 1% → tight).
 */
const RS = { CAP: 1.0, SKIP: 1.5, PRIOR: 0.3, KEEP: 8 };
function dayOptions(e) {
  const q = e.p || [], u = e.u || [], opts = [];
  const thin = q.length + u.length < 3;
  if (!u.length) {
    const lv = dailyLevel(q);
    if (lv) opts.push({ bp: lv.bp, n: lv.n, conv: false, cost: 0, prior: 0 });
  } else {
    const coupon = u[0][2];
    for (const side of u.some((c) => c[1] != null) ? ["W", "T"] : ["W"]) {
      const convs = u.map((c) => (side === "T" && c[1] != null ? c[1] : c[0]));
      const lc = median(convs);
      const kept = q.length >= 3 ? q : q.filter((x) => x <= 3 * lc && x >= lc / 3);
      const lv = dailyLevel([...kept, ...convs]);
      if (!lv) continue;
      const obs = q.reduce((t, x) => t + Math.min(Math.abs(Math.log(x / lc)), RS.CAP), 0);
      opts.push({ bp: lv.bp, n: lv.n, conv: convs.length > kept.length, cost: obs, prior: (side === "W") === (coupon >= 0.05) ? 0 : RS.PRIOR });
    }
  }
  if (opts.length && thin) opts.push({ skip: true });
  return opts;
}
function resolveSeries(entries) {
  let states = [{ L: null, cost: 0, path: null }]; // path: linked list { prev, out }
  for (const e of entries) {
    const opts = dayOptions(e);
    if (!opts.length) continue;
    const next = [];
    for (const o of opts) {
      if (o.skip) { for (const s of states) next.push({ L: s.L, cost: s.cost + RS.SKIP, path: s.path }); continue; }
      let best = null;
      for (const s of states) {
        const c = s.cost + o.cost + (s.L == null ? o.prior : Math.abs(Math.log(o.bp / s.L)));
        if (!best || c < best.cost) best = { cost: c, s };
      }
      next.push({ L: o.bp, cost: best.cost, path: { prev: best.s.path, out: { date: e.date, bp: o.bp, n: o.n, conv: o.conv } } });
    }
    // keep the cheapest state per distinct level, and only a few levels
    const by = new Map();
    for (const s of next) { const k = s.L == null ? "null" : s.L.toFixed(2); if (!by.has(k) || by.get(k).cost > s.cost) by.set(k, s); }
    states = [...by.values()].sort((x, y) => x.cost - y.cost).slice(0, RS.KEEP);
  }
  const out = [];
  for (let p = states.reduce((m, s) => (s.cost < m.cost ? s : m), states[0]).path; p; p = p.prev) out.push(p.out);
  return out.reverse();
}

// ---------- statistics ----------
/** Share of values below x, counting ties as half (0–1). */
function percentile(values, x) {
  if (!values.length) return null;
  let lt = 0, eq = 0;
  for (const v of values) { if (v < x) lt++; else if (v === x) eq++; }
  return (lt + eq / 2) / values.length;
}
function shiftMonths(iso, n) {
  const d = new Date(dayMs(iso));
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return isoDay(d.getTime());
}
/** The last observation on or before `iso`, or null when the series starts later. */
function atOrBefore(series, iso) {
  let lo = 0, hi = series.length - 1, ans = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (series[mid][0] <= iso) { ans = series[mid]; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}
/** Weekdays strictly after `from` up to and including `to`. */
function weekdaysBetween(from, to) {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (isWeekday(d)) n++;
  return n;
}
/**
 * series: [[date, value]…] oldest first (bp). Changes are in the series' own unit (bp). `extra` optionally maps date → { n, conv }
 * for print counts. Returns last, lastDate, chg{1D,1W,1M,3M,YTD,1Y}, 1Y high/low with dates and percentile.
 */
function seriesStats(series, today, extra) {
  if (!series.length) return null;
  const [lastDate, last] = series[series.length - 1];
  const at = (iso) => atOrBefore(series, iso);
  const diff = (ref) => { const o = ref ? at(ref) : null; return o && o[0] < lastDate ? +(last - o[1]).toFixed(2) : null; };
  const chg = {
    "1D": series.length > 1 ? +(last - series[series.length - 2][1]).toFixed(2) : null,
    "1W": diff(addDays(lastDate, -7)), "1M": diff(shiftMonths(lastDate, -1)), "3M": diff(shiftMonths(lastDate, -3)),
    YTD: diff(`${+lastDate.slice(0, 4) - 1}-12-31`), "1Y": diff(shiftMonths(lastDate, -12))
  };
  const since = shiftMonths(lastDate, -12);
  const yr = series.filter(([d]) => d > since);
  let hi = yr[0], lo = yr[0];
  for (const p of yr) { if (p[1] > hi[1]) hi = p; if (p[1] < lo[1]) lo = p; }
  const span = series[0][0] > since ? series[0][0] : null; // history shorter than a year
  const out = {
    last, lastDate, chg, hi: { v: hi[1], d: hi[0] }, lo: { v: lo[1], d: lo[0] },
    pctile: percentile(yr.map((p) => p[1]), last), yearDays: yr.length, shortHistoryFrom: span,
    stale: today ? weekdaysBetween(lastDate, today) > 5 : false
  };
  if (extra) {
    const from = addDays(today || lastDate, -30);
    let prints = 0, sessions = 0;
    for (const [d, v] of Object.entries(extra)) if (d > from) { prints += v.n; sessions++; }
    out.prints30 = prints; out.sessions30 = sessions; out.thin = sessions < 10;
    out.conv = !!extra[lastDate]?.conv;
    out.lastN = extra[lastDate]?.n ?? null;
  }
  return out;
}

/** A plain-English line for the detail pane. */
function plainLine(st, word = "wider") {
  if (!st || st.pctile == null) return "";
  const p = Math.round(st.pctile * 100);
  if (p >= 50) return `${word === "wider" ? "Wider" : "Higher"} than ${p}% of the past year's days.`;
  return `${word === "wider" ? "Tighter" : "Lower"} than ${100 - p}% of the past year's days.`;
}

module.exports = {
  unzipFirst, parseCsv, isoDay, dayMs, addDays, isWeekday, fiveYearMaturity, is5Y, prevImm, accruedFrac,
  riskyAnnuity, upfrontToSpread, priceToSpreadBp, defaultProb, parseNotional, isEntityName, isinIssuer, classifyRow, reduceDay,
  median, dropOutliers, dailyLevel, dayOptions, resolveSeries, percentile, shiftMonths, atOrBefore, weekdaysBetween, seriesStats, plainLine
};
