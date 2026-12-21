// VERT math: FRED parsing, transforms, percentile/decile scoring and the vertical roll-up. Pure functions, no I/O.
// A series is [[iso date, value], ...], oldest first.
const DAY = 864e5;
const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
const addDays = (iso, n) => new Date(dayMs(iso) + n * DAY).toISOString().slice(0, 10);
const ok = (v) => v != null && Number.isFinite(v);
const mean = (a) => { const v = a.filter(ok); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };

/** FRED's CSV export → [[iso, value]]; "." (missing) rows are skipped. */
function parseCsv(csv) {
  const out = [];
  for (const line of String(csv || "").trim().split(/\r?\n/).slice(1)) {
    const [d, v] = line.split(",");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || "")) continue;
    const n = Number(v);
    if (v === "." || v === "" || v == null || !Number.isFinite(n)) continue;
    out.push([d, n]);
  }
  return out;
}

/** FRED's data-table page (fred.stlouisfed.org/data/ID) → [[iso, value]], values as published (no scaling). */
function parseTable(html) {
  const out = [], re = /<th[^>]*scope="row"[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/th>\s*<td[^>]*>\s*([-\d.,]+)\s*<\/td>/g;
  let m;
  while ((m = re.exec(String(html || "")))) { const v = Number(m[2].replace(/,/g, "")); if (Number.isFinite(v)) out.push([m[1], v]); }
  return out;
}

/** Typical gap between observations in days (median of the last 36) and observations per year. */
function cadence(pts) {
  const t = pts.slice(-37).map((p) => dayMs(p[0])), gaps = [];
  for (let i = 1; i < t.length; i++) gaps.push((t[i] - t[i - 1]) / DAY);
  gaps.sort((a, b) => a - b);
  const gap = gaps.length ? gaps[gaps.length >> 1] : 30;
  const ppy = gap <= 10 ? 52 : gap <= 40 ? 12 : gap <= 120 ? 4 : 1;
  return { gap, ppy };
}

/** Apply a transform. "yoy" is in percent; the others keep the series' own units. Needs one year of history for yoy. */
function transform(pts, kind = "level") {
  if (kind === "level") return pts.slice();
  const { ppy } = cadence(pts), k = Math.max(1, Math.round(ppy / 4));
  const smooth = (kind === "3m sum yoy" || kind === "3m avg") && k > 1;
  let base = pts;
  if (smooth) {
    base = [];
    for (let i = k - 1; i < pts.length; i++) {
      let t = 0; for (let j = i - k + 1; j <= i; j++) t += pts[j][1];
      base.push([pts[i][0], kind === "3m avg" ? t / k : t]);
    }
  }
  if (kind === "3m avg") return base;
  const out = [];
  for (let i = ppy; i < base.length; i++) {
    const p = base[i - ppy][1];
    if (p > 0 || p < 0) out.push([base[i][0], (base[i][1] / p - 1) * 100 * (p < 0 ? -1 : 1)]);
  }
  return out;
}

/** Share of readings at or below x (ties count half), 0–100. */
function percentile(vals, x) {
  if (!vals.length || !ok(x)) return null;
  let lo = 0, eq = 0;
  for (const v of vals) { if (v < x) lo++; else if (v === x) eq++; }
  return ((lo + eq / 2) / vals.length) * 100;
}
/** 0–100 percentile → decile 1–10 (10 = the top tenth). */
const decile = (p) => (ok(p) ? Math.min(10, Math.max(1, Math.floor(p / 10) + 1)) : null);

const valueAtOrBefore = (pts, iso) => { let lo = 0, hi = pts.length - 1, a = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= iso) { a = m; lo = m + 1; } else hi = m - 1; } return a; };

/** A series with no update in 2 normal gaps plus a publication allowance is stale (and kept out of the score). */
function isStale(pts, today) {
  if (!pts.length) return true;
  const { gap } = cadence(pts), allow = 2 * gap + (gap >= 25 ? 75 : 30);
  return (dayMs(today) - dayMs(pts.at(-1)[0])) / DAY > allow;
}

/** Score one series: latest value after its transform, its direction-adjusted percentile (100 = best ever for the industry),
 *  decile, the values 3 and 12 months earlier and the 3-month trend in percentile points. */
function scoreSeries(def, raw, today) {
  const base = { id: def.id, name: def.name, transform: def.transform, direction: def.direction, unit: def.unit, why: def.why };
  if (!raw?.length) return { ...base, error: "no data" };
  const tr = transform(raw, def.transform);
  if (tr.length < 24) return { ...base, error: "not enough history" };
  const { ppy } = cadence(raw), n3 = Math.max(1, Math.round(ppy / 4));
  const vals = tr.map((p) => p[1]), last = tr.at(-1);
  const adj = (p) => (p == null ? null : def.direction < 0 ? 100 - p : p);
  const rawPct = percentile(vals, last[1]), pct = adj(rawPct);
  const v3 = tr.length > n3 ? tr.at(-1 - n3)[1] : null, v12 = tr.length > ppy ? tr.at(-1 - ppy)[1] : null;
  const pct3 = v3 == null ? null : adj(percentile(vals, v3));
  // the year's change in the underlying level: percent, or points for rates and indexes
  const r12 = raw.length > ppy ? raw.at(-1 - ppy)[1] : null, rl = raw.at(-1)[1];
  const chg12 = r12 == null ? null : def.chg === "abs" ? rl - r12 : r12 ? (rl / r12 - 1) * 100 * (r12 < 0 ? -1 : 1) : null;
  const stale = isStale(raw, today);
  return { ...base, last: last[1], date: last[0], pct, pctRaw: rawPct, decile: decile(pct), v3, v12, pct3, trend: pct != null && pct3 != null ? pct - pct3 : null,
    chg12, chgKind: def.chg === "abs" ? "abs" : "pct", n: vals.length, since: tr[0][0], stale, rawLast: rl };
}

/** Roll one vertical's scored rows up: mean percentile of the live (non-stale) series, its 3-month change, best and worst. */
function scoreVertical(rows) {
  const live = rows.filter((r) => !r.error && !r.stale && ok(r.pct));
  const score = mean(live.map((r) => r.pct));
  const w3 = live.filter((r) => ok(r.pct3)), score3 = w3.length ? mean(w3.map((r) => r.pct3)) : null;
  const change = score3 == null ? null : mean(w3.map((r) => r.pct)) - score3;
  const sorted = live.slice().sort((a, b) => b.pct - a.pct);
  return { score, score3, change, n: live.length, total: rows.length, stale: rows.filter((r) => r.stale && !r.error).length, failed: rows.filter((r) => r.error).length,
    best: sorted[0] ? { id: sorted[0].id, name: sorted[0].name, pct: sorted[0].pct } : null, worst: sorted.length > 1 ? { id: sorted.at(-1).id, name: sorted.at(-1).name, pct: sorted.at(-1).pct } : null };
}

/** The whole board: overall = mean of the vertical scores. */
function scoreAll(verticals, seriesById, today) {
  const vs = verticals.map((v) => {
    const rows = v.series.map((d) => scoreSeries(d, seriesById[d.id], today));
    return { id: v.id, name: v.name, blurb: v.blurb, ...scoreVertical(rows), series: rows };
  });
  const live = vs.filter((v) => ok(v.score)), w3 = live.filter((v) => ok(v.change));
  return { verticals: vs, overall: { score: mean(live.map((v) => v.score)), change: w3.length ? mean(w3.map((v) => v.change)) : null, n: live.length } };
}

/** NBER recessions (peak month start → trough month end) for chart shading. */
const RECESSIONS = [["1973-11-01", "1975-03-31"], ["1980-01-01", "1980-07-31"], ["1981-07-01", "1982-11-30"], ["1990-07-01", "1991-03-31"], ["2001-03-01", "2001-11-30"], ["2007-12-01", "2009-06-30"], ["2020-02-01", "2020-04-30"]];

module.exports = { parseCsv, parseTable, cadence, transform, percentile, decile, isStale, scoreSeries, scoreVertical, scoreAll, valueAtOrBefore, mean, addDays, dayMs, RECESSIONS };
