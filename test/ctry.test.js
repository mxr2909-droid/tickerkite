const test = require("node:test");
const assert = require("node:assert");
const C = require("../src/ctry-math");
const { COUNTRIES, GROUPS } = require("../src/ctry");

const D = 864e5, T = (iso) => Date.parse(iso + "T00:00:00Z");
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
/** Daily closes from a start date: value(i) for every calendar day. */
const series = (start, n, f) => Array.from({ length: n }, (_, i) => [T(start) + i * D, f(i)]);

test("median ignores nulls and handles even counts", () => {
  assert.equal(C.median([3, 1, 2]), 2);
  assert.equal(C.median([4, 1, 2, 3]), 2.5);
  assert.equal(C.median([null, NaN, 5]), 5);
  assert.equal(C.median([]), null);
});

test("pointAt returns the last point at or before the time", () => {
  const p = [[10, 1], [20, 2], [30, 3]];
  assert.deepEqual(C.pointAt(p, 25), [20, 2]);
  assert.deepEqual(C.pointAt(p, 30), [30, 3]);
  assert.equal(C.pointAt(p, 5), null);
});

test("monthsBack clamps the day to the shorter month", () => {
  assert.equal(new Date(C.monthsBack(T("2026-03-31"), 1)).toISOString().slice(0, 10), "2026-02-28");
  assert.equal(new Date(C.monthsBack(T("2026-12-21"), 12)).toISOString().slice(0, 10), "2025-12-21");
  assert.equal(new Date(C.monthsBack(T("2026-01-15"), 3)).toISOString().slice(0, 10), "2025-10-15");
});

test("periodReturns: price returns over each window", () => {
  // 1,500 days of +0.1% a day compounding, last day 2026-12-21
  const d = series("2022-11-11", 1502, (i) => 100 * Math.pow(1.001, i));
  const r = C.periodReturns(d);
  near(r.d1, 0.001);
  near(r.w1, Math.pow(1.001, 7) - 1);
  near(r.y1, d[d.length - 1][1] / C.pointAt(d, T("2025-12-21"))[1] - 1);
  near(r.y3, d[d.length - 1][1] / C.pointAt(d, T("2023-12-21"))[1] - 1);
  near(r.ytd, d[d.length - 1][1] / C.pointAt(d, T("2025-12-31"))[1] - 1);
  assert.equal(r.asOf, "2026-12-21");
});

test("periodReturns: windows longer than the history are null", () => {
  const d = series("2026-06-01", 204, (i) => 100 + i);
  const r = C.periodReturns(d);
  assert.ok(r.m3 != null);
  assert.equal(r.y1, null);
  assert.equal(r.y3, null);
  assert.deepEqual(C.periodReturns([]).y1, null);
});

test("periodReturns: dividends turn a price return into a total return", () => {
  const d = series("2025-01-01", 720, () => 100);           // flat price
  // weekly rows [ms, adj, close]: a year ago the adjusted close is 4% below the close (4% paid since)
  const w = [[T("2025-12-15"), 96, 100], [T("2026-06-01"), 98, 100], [T("2026-12-14"), 100, 100], [T("2026-12-21"), 100, 100]];
  const r = C.periodReturns(d, w);
  near(r.y1, 1 / 0.96 - 1, 1e-6);
  near(r.w1, 0);
});

test("adjFactor falls back to 1 without history", () => {
  assert.equal(C.adjFactor(null, 5), 1);
  assert.equal(C.adjFactor([[10, 0, 0]], 20), 1);
  near(C.adjFactor([[10, 90, 100]], 20), 0.9);
});

test("drawdown: below the high, the date, and the percentile", () => {
  // adjusted closes: up to 100 in week 3, then down to 80, then 90
  const w = [[T("2020-01-06"), 50, 50], [T("2020-01-13"), 75, 75], [T("2020-01-20"), 100, 100], [T("2020-01-27"), 80, 80], [T("2020-02-03"), 90, 90]];
  const d = C.drawdown(w);
  near(d.dd, -0.1);
  assert.equal(d.highDate, "2020-01-20");
  // weekly drawdowns: 0,0,0,-0.2,-0.1 → two weeks were deeper-or-equal... strictly shallower than -0.1: three zeros
  near(d.pctile, 3 / 5);
  // a live price updates the last week: 95 vs the weekly close 90
  near(C.drawdown(w, 95).dd, -0.05);
  // a new high leaves no drawdown
  const n = C.drawdown(w, 120);
  assert.equal(n.dd, 0);
  assert.equal(n.highDate, "2020-02-03");
});

test("drawdown: needs history", () => {
  assert.equal(C.drawdown([]), null);
  assert.equal(C.drawdown([[1, 5, 5]]), null);
});

test("fxReturn: positive means the local currency got stronger, whichever way it is quoted", () => {
  // yen per dollar 150 → 120: yen stronger by 25%
  const jpy = [[T("2025-12-21"), 150], [T("2026-12-21"), 120]];
  near(C.fxReturn(jpy, "perUSD", T("2025-12-21")), 0.25);
  // dollars per euro 1.00 → 1.10: euro stronger by 10%
  const eur = [[T("2025-12-21"), 1.0], [T("2026-12-21"), 1.1]];
  near(C.fxReturn(eur, "usdPer", T("2025-12-21")), 0.1);
  // a rising yen-per-dollar quote is a weaker yen
  assert.ok(C.fxReturn([[T("2025-12-21"), 100], [T("2026-12-21"), 110]], "perUSD", T("2025-12-21")) < 0);
  assert.equal(C.fxReturn([], "perUSD", 0), null);
  assert.equal(C.fxReturn(jpy, "perUSD", T("2010-01-01")), null);
});

test("localReturn removes the currency move from the dollar return", () => {
  near(C.localReturn(0.1, 0.1), 0);             // +10% in USD with a 10% stronger currency: flat locally
  near(C.localReturn(0.05, -0.1), 1.05 / 0.9 - 1); // weaker currency: local return beats the USD return
  assert.equal(C.localReturn(null, 0.1), null);
});

test("perUSD gives local currency per dollar in both directions", () => {
  assert.equal(C.perUSD(150, "perUSD"), 150);
  near(C.perUSD(1.25, "usdPer"), 0.8);
  assert.equal(C.perUSD(0, "usdPer"), null);
});

test("groupStats: median 1Y, median drawdown, how many are up", () => {
  const s = C.groupStats([{ y1: 0.1, dd: -0.1 }, { y1: -0.2, dd: -0.4 }, { y1: 0.3, dd: -0.2 }, { y1: null, dd: null }]);
  assert.equal(s.n, 4);
  assert.equal(s.up, 2);
  assert.equal(s.withY1, 3);
  near(s.med1y, 0.1);
  near(s.medDd, -0.2);
});

test("rebase starts the series at 100", () => {
  const r = C.rebase([[1, 50], [2, 100], [3, 25]]);
  assert.deepEqual(r.map((p) => p[1]), [100, 200, 50]);
  assert.deepEqual(C.rebase([[1, 50], [2, 100], [3, 25]], 2).map((p) => p[1]), [100, 25]);
  assert.deepEqual(C.rebase([]), []);
});

test("the country list: unique ETFs, known groups, every non-US country has a currency with a direction", () => {
  const syms = COUNTRIES.map((c) => c[0]);
  assert.equal(new Set(syms).size, syms.length);
  for (const c of COUNTRIES) {
    assert.ok(GROUPS.includes(c[2]), c[0]);
    if (c[0] === "SPY") assert.equal(c[3], undefined);
    else { assert.ok(c[3] && c[5], c[0]); assert.ok(["perUSD", "usdPer"].includes(c[4]), c[0]); }
  }
  // currencies quoted in dollars per unit are the four majors that Yahoo lists that way
  assert.deepEqual(COUNTRIES.filter((c) => c[4] === "usdPer").map((c) => c[5]).filter((v, i, a) => a.indexOf(v) === i).sort(), ["AUD", "EUR", "GBP", "NZD"]);
});
