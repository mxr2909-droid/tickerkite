// Earnings (EARN) math, kept pure so it can be tested on fixtures. src/earn.js does the fetching.
//  - parseDay: one Nasdaq earnings-calendar day → report rows (EPS, consensus, time of day)
//  - verdict / surprise: beat, in line or miss against the consensus
//  - seasonWindow: which reporting season "now" belongs to
//  - reaction: the stock's move on the report (before the open: that day; after the close: the next day)
//  - impliedMove: the at-the-money straddle on the first expiry after the report, as a share of the price
//  - season: the scoreboard for a set of reports (beat rate, surprises, reactions, by sector)

const DAY = 864e5;

/** "$1.23" → 1.23, "($0.45)" → −0.45, "-$0.1" → −0.1, "N/A" / "" → null. */
function money(s) {
  if (s == null) return null;
  const t = String(s).trim();
  if (!t || /n\/?a/i.test(t)) return null;
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t);
  const v = Number(t.replace(/[()$,\s-]/g, ""));
  return Number.isFinite(v) ? (neg ? -v : v) : null;
}
/** "$951,166,630,000" → 951166630000. */
const cap = (s) => { const v = money(s); return v == null ? null : v; };

/** Nasdaq earnings-calendar day → [{ sym, name, date, when: "pre"|"post"|"", eps, est, n, yago, qtr, cap }]. */
function parseDay(json, date) {
  return (json?.data?.rows || []).filter((r) => r?.symbol).map((r) => ({
    sym: String(r.symbol).trim().toUpperCase().replace(/\./g, "-"), name: String(r.name || "").trim(), date,
    when: /pre-market/i.test(r.time) ? "pre" : /after-hours/i.test(r.time) ? "post" : "",
    eps: money(r.eps), est: money(r.epsForecast), n: Number(r.noOfEsts) || 0, yago: money(r.lastYearEPS), qtr: String(r.fiscalQuarterEnding || ""), cap: cap(r.marketCap)
  }));
}

/** Surprise as a share of the consensus (null when there is no consensus or it's zero). */
const surprise = (eps, est) => (eps == null || est == null || est === 0 ? null : (eps - est) / Math.abs(est));
/** BEAT / INLINE / MISS at the cent, or null before the report or without a consensus. */
function verdict(eps, est) {
  if (eps == null || est == null) return null;
  const d = Math.round((eps - est) * 100);
  return d > 0 ? "BEAT" : d < 0 ? "MISS" : "INLINE";
}

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
/** The calendar quarter end on or before a date. */
function quarterEnd(dateIso) {
  const y = +dateIso.slice(0, 4), m = +dateIso.slice(5, 7);
  const q = Math.floor((m - 1) / 3); // 0..3: the quarter the date is in; its previous end is the end of quarter q-1
  return q === 0 ? `${y - 1}-12-31` : `${y}-${String(q * 3).padStart(2, "0")}-${q * 3 === 6 ? "30" : q * 3 === 9 ? "30" : "31"}`;
}
/**
 * The reporting season for a day: from a week after the last quarter end to 13 weeks later.
 * back = 1 steps to the season before (used when the new season has barely started).
 */
function seasonWindow(todayIso, back = 0) {
  let qe = quarterEnd(todayIso);
  for (let i = 0; i < back; i++) qe = quarterEnd(iso(Date.parse(qe + "T00:00:00Z") - DAY));
  const t0 = Date.parse(qe + "T00:00:00Z");
  const from = iso(t0 + 7 * DAY), to = iso(t0 + 98 * DAY);
  const label = `Q${Math.ceil(+qe.slice(5, 7) / 3)} ${qe.slice(0, 4)}`;
  return { quarterEnd: qe, from, to, label };
}

/** Weekdays from a to b inclusive (ISO dates). */
function weekdays(a, b) {
  const out = [];
  for (let t = Date.parse(a + "T00:00:00Z"); t <= Date.parse(b + "T00:00:00Z"); t += DAY) { const d = new Date(t).getUTCDay(); if (d && d < 6) out.push(iso(t)); }
  return out;
}

/**
 * The stock's reaction to a report from daily closes [[ms, close]] (ascending).
 * Before the open: the report day's close against the day before. After the close: the next day's against the report day's.
 * Time unknown: the day after against the day before (both sessions). → { move, from, to } or null.
 */
function reaction(closes, date, when) {
  if (!closes?.length) return null;
  const days = closes.map((p) => iso(p[0]));
  let i = days.findIndex((d) => d >= date);
  if (i < 0) return null;
  if (days[i] !== date && when !== "post") { /* reported on a holiday or weekend: treat the next session as the report day */ }
  let a, b;
  if (when === "pre") { a = i - 1; b = i; }
  else if (when === "post") { a = days[i] === date ? i : i - 1; b = a + 1; }
  else { a = i - 1; b = days[i] === date ? i + 1 : i; }
  if (a < 0 || b >= closes.length || !(closes[a][1] > 0) || !(closes[b][1] > 0)) return null;
  return { move: closes[b][1] / closes[a][1] - 1, from: days[a], to: days[b] };
}

/**
 * Nasdaq option-chain rows → [{ expiry: "YYYY-MM-DD", strikes: [{ strike, call, put }] }] where call/put are mid prices
 * (bid–ask mid, else last). Nasdaq groups rows under a header row whose expirygroup is "December 28, 2026".
 */
function parseChain(json) {
  const rows = json?.data?.table?.rows || [];
  const out = [];
  let cur = null;
  const mid = (bid, ask, last) => { const b = money(bid), a = money(ask), l = money(last); return b != null && a != null && a > 0 && a >= b ? (a + b) / 2 : l != null && l > 0 ? l : null; };
  for (const r of rows) {
    if (r.expirygroup) { const t = Date.parse(r.expirygroup + " 12:00 UTC"); cur = Number.isFinite(t) ? { expiry: iso(t), strikes: [] } : null; if (cur) out.push(cur); continue; }
    if (!cur || r.strike == null) continue;
    const strike = money(r.strike);
    if (strike == null) continue;
    cur.strikes.push({ strike, call: mid(r.c_Bid, r.c_Ask, r.c_Last), put: mid(r.p_Bid, r.p_Ask, r.p_Last) });
  }
  return out.filter((e) => e.strikes.length);
}

/**
 * Implied move: the at-the-money straddle on the first expiry that covers the report, divided by the price.
 * A report after the close needs an expiry after the report day. → { move, expiry, strike } or null.
 */
function impliedMove(chain, price, date, when) {
  if (!(price > 0) || !chain?.length) return null;
  const need = when === "post" ? iso(Date.parse(date + "T00:00:00Z") + DAY) : date;
  const exp = chain.filter((e) => e.expiry >= need).sort((a, b) => (a.expiry < b.expiry ? -1 : 1))[0];
  if (!exp) return null;
  const s = exp.strikes.filter((k) => k.call != null && k.put != null).sort((a, b) => Math.abs(a.strike - price) - Math.abs(b.strike - price))[0];
  if (!s || Math.abs(s.strike - price) / price > 0.1) return null;
  return { move: (s.call + s.put) / price, expiry: exp.expiry, strike: s.strike };
}

const median = (a) => { const v = a.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const mean = (a) => { const v = a.filter((x) => x != null && Number.isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };

/**
 * Scoreboard for reports. reports: [{ sym, sector, eps, est, move }] (one per company).
 * → { reported, withEst, beat, inline, miss, beatRate, medSurprise, moveBeat, moveMiss, absMove, sectors: [{ sector, reported, beatRate, medSurprise, avgMove }] }
 */
function season(reports) {
  const sum = (list) => {
    const withEst = list.filter((r) => verdict(r.eps, r.est));
    const v = (k) => withEst.filter((r) => verdict(r.eps, r.est) === k);
    return {
      reported: list.length, withEst: withEst.length, beat: v("BEAT").length, inline: v("INLINE").length, miss: v("MISS").length,
      beatRate: withEst.length ? v("BEAT").length / withEst.length : null,
      medSurprise: median(withEst.map((r) => surprise(r.eps, r.est))),
      moveBeat: mean(v("BEAT").map((r) => r.move)), moveMiss: mean(v("MISS").map((r) => r.move)),
      avgMove: mean(list.map((r) => r.move)), absMove: mean(list.map((r) => (r.move == null ? null : Math.abs(r.move))))
    };
  };
  const by = new Map();
  for (const r of reports) { const k = r.sector || "Other"; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return { ...sum(reports), sectors: [...by.entries()].map(([sector, list]) => ({ sector, ...sum(list) })).sort((a, b) => b.reported - a.reported) };
}

/** Nasdaq earnings-surprise table → [{ qtr, date, eps, est, surprise }] newest first. */
function parseSurprise(json) {
  return (json?.data?.earningsSurpriseTable?.rows || []).map((r) => {
    const t = Date.parse(String(r.dateReported || "") + " 12:00 UTC");
    return { qtr: String(r.fiscalQtrEnd || r.fiscalQtrEnding || ""), date: Number.isFinite(t) ? iso(t) : null, eps: money(r.eps), est: money(r.consensusForecast), surprise: r.percentageSurprise != null ? Number(r.percentageSurprise) / 100 : null };
  }).filter((r) => r.date).sort((a, b) => (a.date < b.date ? 1 : -1));
}

module.exports = { money, parseDay, surprise, verdict, quarterEnd, seasonWindow, weekdays, reaction, parseChain, impliedMove, season, parseSurprise, median, mean };
