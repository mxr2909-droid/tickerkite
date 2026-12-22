const test = require("node:test");
const assert = require("node:assert");
const S = require("../src/screen");

test("rows: valuation, growth, margins, returns from fundamentals and prices", () => {
  const fund = [{ cik: 1, ticker: "AAA", name: "A Co", rev: 10e9, revPrev: 8e9, ni: 1e9, oi: 1.5e9, gp: 4e9, eq: 5e9, debt: 2.5e9, shares: 1e9 },
    { cik: 2, ticker: "BBB", name: "B Co", rev: 5e9, revPrev: 0, ni: -1e9, oi: null, gp: null, eq: -1e9, debt: 1e9, shares: null }];
  const r = S.rows(fund, { AAA: { price: 20, ret6: 5, ret12: 12, fromHigh: -3 }, BBB: { price: 10 } });
  const a = r.find((x) => x.ticker === "AAA");
  assert.strictEqual(a.mcap, 20); assert.strictEqual(a.pe, 20); assert.strictEqual(a.ps, 2);
  assert.strictEqual(a.growth, 25); assert.strictEqual(a.op, 15); assert.strictEqual(a.net, 10); assert.strictEqual(a.roe, 20); assert.strictEqual(a.de, 0.5);
  const b = r.find((x) => x.ticker === "BBB");
  assert.deepStrictEqual([b.mcap, b.pe, b.growth, b.roe, b.de], [null, null, null, null, null]); // losses, no shares, negative equity
  assert.strictEqual(S.rows(fund, {}).length, 0, "no price, no row");
  const odd = S.rows([{ ...fund[0], ticker: "ODD", ni: 1 }], { ODD: { price: 20 } })[0]; // net income in the wrong unit
  assert.strictEqual(odd.pe, null, "a P/E in the millions isn't meaningful");
});

test("filters: all must pass, missing values fail", () => {
  const row = { pe: 12, roe: 18, de: null };
  assert.ok(S.passes(row, [{ m: "pe", op: "<=", v: 15 }, { m: "roe", op: ">=", v: 15 }]));
  assert.ok(!S.passes(row, [{ m: "pe", op: "<=", v: 10 }]));
  assert.ok(!S.passes(row, [{ m: "de", op: "<=", v: 1 }]));
  assert.ok(S.passes(row, []));
});

test("price stats from a year of closes", () => {
  const c = Array.from({ length: 252 }, (_, i) => (i < 200 ? 100 + 0.5 * i : 200 - 0.5 * (i - 200))); // rises, then falls back
  const s = S.priceStats(c);
  assert.strictEqual(s.price, c[251]);
  assert.ok(Math.abs(s.ret12 - (c[251] / c[0] - 1) * 100) < 1e-9);
  assert.ok(s.fromHigh < 0);
  assert.strictEqual(S.priceStats([1, 2, 3]), null);
});

test("insider columns: buyers and net dollars; blank when the data didn't load", () => {
  const f = { cik: 1, ticker: "AAA", name: "A", rev: 1e9, revPrev: 1e9, ni: 1e8, oi: 1e8, gp: 1e8, eq: 1e9, debt: 0, shares: 1e8 };
  const px = { AAA: { price: 10 } };
  assert.deepStrictEqual(["buyers", "insiderNet"].map((k) => S.rows([{ ...f, ins: { buyers: 3, buyUsd: 5e6, sellUsd: 2e6 } }], px)[0][k]), [3, 3]);
  assert.deepStrictEqual(["buyers", "insiderNet"].map((k) => S.rows([{ ...f, ins: null }], px)[0][k]), [0, 0]); // no trades
  assert.deepStrictEqual(["buyers", "insiderNet"].map((k) => S.rows([{ ...f }], px)[0][k]), [null, null]); // not loaded
});

test("withLows adds the 5-year P/S percentile by symbol and leaves misses null", () => {
  const { withLows, passes } = require("../src/screen");
  const rows = withLows([{ ticker: "BRK.B" }, { ticker: "AAPL" }, { ticker: "ZZZ" }], { "BRK-B": 0.034, AAPL: 0.9 });
  assert.deepEqual(rows.map((r) => r.psPct), [3.4, 90, null]);
  assert.deepEqual(rows.filter((r) => passes(r, [{ m: "psPct", op: "<=", v: 5 }])).map((r) => r.ticker), ["BRK.B"]);
  assert.equal(withLows([{ ticker: "A" }], null)[0].psPct, undefined); // engine not built yet: rows unchanged
});

test("market cap: cover count adjusted for later splits, checked against Nasdaq's", () => {
  const f = { cik: 1, ticker: "AAA", name: "A", rev: 1e9, revPrev: 1e9, ni: 1e8, shares: 1e8, sharesEnd: "2026-07-30" };
  const cap = (px, caps, g = f) => S.rows([g], { AAA: { price: 10, ...px } }, caps)[0];
  assert.strictEqual(cap({ splits: [{ date: "2026-09-03", ratio: 2 }] }).mcap, 2, "split after the count");
  assert.strictEqual(cap({ splits: [{ date: "2026-03-03", ratio: 2 }] }).mcap, 1, "split already in the count");
  assert.strictEqual(cap({}, { AAA: 1.85e9 }).mcap, 1.85, "a merger since the filing");
  assert.strictEqual(cap({}, { AAA: 2.02e9 }).mcap, 1, "Nasdaq counted twice");
  const b = cap({}, { AAA: 3e9 }, { ...f, shares: null });
  assert.deepStrictEqual([b.mcap, b.pe, b.ps], [3, 30, 3], "no SEC count");
  assert.strictEqual(cap({}, {}, { ...f, shares: null }).mcap, null, "neither: blank, not a guess");
  assert.deepStrictEqual(S.coverPeriods(Date.parse("2026-12-22")), ["CY2026Q3I", "CY2026Q2I"]);
  assert.deepStrictEqual(S.coverPeriods(Date.parse("2027-02-01")), ["CY2026Q4I", "CY2026Q3I"]);
  assert.deepStrictEqual(S.coverMap([{ data: [{ cik: 1, val: 5, end: "b" }] }, null, { data: [{ cik: 1, val: 4, end: "a" }, { cik: 2, val: 3, end: "a" }] }]).get(1), { val: 5, end: "b" });
});
