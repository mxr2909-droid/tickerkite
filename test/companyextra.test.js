const test = require("node:test");
const assert = require("node:assert");
const cf = require("./fixtures/companyfacts.json");
const M = require("../src/multiples-math");
const X = require("../src/companyextra");

const near = (a, b, msg) => assert.ok(a != null && Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);
const SPLITS = [{ date: "2024-10-01", ratio: 2 }];

const SUB = {
  cik: "0000001234",
  filings: { recent: {
    form: ["424B2", "8-K", "10-K", "8-K", "10-Q", "10-K/A"],
    filingDate: ["2025-02-20", "2025-02-10", "2025-02-12", "2025-01-05", "2024-10-30", "2025-03-01"],
    reportDate: ["", "2025-02-10", "2024-12-31", "2025-01-05", "2024-09-30", "2024-12-31"],
    accessionNumber: ["0-1-1", "0-1-2", "0-1-3", "0-1-4", "0-1-5", "0-1-6"],
    primaryDocument: ["a.htm", "b.htm", "c.htm", "d.htm", "e.htm", "f.htm"],
    items: ["", "2.02,9.01", "", "5.02", "", ""]
  } }
};

test("report filings: 10-Q/10-K and only the 8-Ks with item 2.02", () => {
  const r = X.reportFilings(SUB);
  assert.deepStrictEqual(r.periodic.map((f) => f.form), ["10-K", "10-Q", "10-K/A"]);
  assert.deepStrictEqual(r.results.map((f) => f.date), ["2025-02-10"]);
  assert.strictEqual(r.results[0].url, "https://www.sec.gov/Archives/edgar/data/1234/012/b.htm");
  assert.strictEqual(X.filingFor(r.periodic, "2024-12-31").form, "10-K", "the original, not the amendment");
  assert.strictEqual(X.filingFor(r.periodic, "2023-12-31"), null);
});

test("key financials: TTM against a year earlier, balance sheet and the filing behind them", () => {
  const k = X.keyFinancials(cf, { splits: SPLITS, reports: X.reportFilings(SUB) });
  assert.strictEqual(k.end, "2024-12-31");
  assert.strictEqual(k.filing.form, "10-K");
  assert.strictEqual(k.revenue.value, 620);
  assert.strictEqual(k.revenue.prior, 460);
  near(k.revenue.yoy, 620 / 460 - 1, "revenue growth");
  near(k.grossMargin.value, 0.6, "gross margin");
  assert.strictEqual(k.opMargin.value, null);
  assert.strictEqual(k.netIncome.value, 50);
  near(k.eps.value, 2.4, "TTM EPS");
  assert.strictEqual(k.cash.value, 500);
  assert.strictEqual(k.debt.value, 250);
  assert.strictEqual(k.netDebt.value, -250);
  assert.strictEqual(k.fcf, null, "no cash-flow tags in the fixture");
  assert.strictEqual(k.recent.at(-1).end, "2024-12-31");
  assert.strictEqual(k.recent.at(-1).revenue, 170);
  assert.ok(k.recent.length <= 6);
});

test("key financials: a line the company stopped reporting is blank, not an old value", () => {
  const stale = JSON.parse(JSON.stringify(cf));
  const g = stale.facts["us-gaap"];
  g.OperatingIncomeLoss = { units: { USD: [["2022-01-01", "2022-03-31"], ["2022-04-01", "2022-06-30"], ["2022-07-01", "2022-09-30"], ["2022-10-01", "2022-12-31"]]
    .map(([start, end]) => ({ start, end, val: 10, form: "10-Q", filed: "2023-02-01", accn: "x" })) } };
  assert.strictEqual(X.keyFinancials(stale, { splits: SPLITS }).opMargin.value, null);
  assert.strictEqual(X.keyFinancials({ facts: {} }), null);
});

const quarters = [
  ["2025-09-27", 100, 1], ["2025-12-27", 130, 1.5], ["2026-03-28", 110, 1.1], ["2026-06-27", 105, -0.2], ["2026-09-26", 120, 1.25]
].map(([end, revenue, eps]) => ({ end, revenue, eps }));
const surprise = (quarter, date, eps, consensus, surprisePct) => ({ quarter, date, eps, consensus, surprisePct });
const reports = { results: [{ date: "2026-10-29", url: "u1", form: "8-K" }, { date: "2026-07-30", url: "u2", form: "8-K" }], periodic: [] };

test("fiscal quarter labels", () => {
  assert.strictEqual(X.fiscalQtrEnd("Sep 2026"), "2026-09-30");
  assert.strictEqual(X.fiscalQtrEnd("Feb 2028"), "2028-02-29");
  assert.strictEqual(X.fiscalQtrEnd(""), null);
});

test("last earnings: the filed quarter matches the reported one", () => {
  const e = X.lastEarnings({ surprises: [surprise("Jun 2026", "2026-07-30", 0.9, 1, -10), surprise("Sep 2026", "2026-10-29", 1.4, 1.3, 7.7)], reports, quarters });
  assert.strictEqual(e.reportDate, "2026-10-29");
  assert.strictEqual(e.nasdaq.verdict, "beat");
  assert.deepStrictEqual(e.history.map((h) => h.verdict), ["beat", "miss"]);
  assert.strictEqual(e.quarter.end, "2026-09-26");
  near(e.quarter.revenueYoY, 0.2, "revenue y/y");
  near(e.quarter.epsYoY, 0.25, "EPS y/y");
  assert.strictEqual(e.release.url, "u1");
  assert.strictEqual(e.pending, false);
});

test("last earnings: 10-Q not in yet shows nothing for the quarter, not the previous one", () => {
  const e = X.lastEarnings({ surprises: [surprise("Sep 2026", "2026-10-29", 1.4, 1.3, 7.7)], reports, quarters: quarters.slice(0, -1) });
  assert.strictEqual(e.pending, true);
  assert.strictEqual(e.quarter, null);
});

test("last earnings: filings ahead of Nasdaq drop the old consensus", () => {
  const e = X.lastEarnings({ surprises: [surprise("Jun 2026", "2026-07-30", 0.9, 1, -10)], reports, quarters });
  assert.strictEqual(e.nasdaqBehind, true);
  assert.strictEqual(e.nasdaq, null);
  assert.strictEqual(e.quarter.end, "2026-09-26");
  assert.strictEqual(e.reportDate, "2026-10-29");
});

test("last earnings without a consensus: dated from the 8-K, pending when the quarter isn't filed", () => {
  const e = X.lastEarnings({ reports, quarters });
  assert.strictEqual(e.dateFrom, "8-K");
  assert.strictEqual(e.quarter.end, "2026-09-26");
  assert.strictEqual(e.quarter.epsPrior, 1);
  const p = X.lastEarnings({ reports, quarters: quarters.slice(0, -1) });
  assert.strictEqual(p.pending, true);
  assert.strictEqual(p.quarter, null);
  assert.strictEqual(X.lastEarnings({ quarters: [] }).quarter, null);
});

test("last earnings: a filed quarter whose figures can't be read is not reported as missing", () => {
  const filed = { ...reports, periodic: [{ form: "10-Q", report: "2026-09-30", date: "2026-11-03", url: "p" }] };
  const e = X.lastEarnings({ surprises: [surprise("Sep 2026", "2026-10-29", 1.4, 1.3, 7.7)], reports: filed, quarters: quarters.slice(0, -1) });
  assert.strictEqual(e.pending, false);
  assert.strictEqual(e.unread, true);
});

test("price reaction runs from the close before the report to the close after it", () => {
  const closes = [["2026-10-27", 90], ["2026-10-28", 100], ["2026-10-29", 104], ["2026-10-30", 110]];
  const r = X.priceReaction(closes, "2026-10-29");
  assert.deepStrictEqual([r.from, r.to], ["2026-10-28", "2026-10-30"]);
  near(r.pct, 0.1, "move");
  assert.strictEqual(X.priceReaction(closes.slice(0, 3), "2026-10-29"), null, "no close after yet");
});

test("headlines merge, drop duplicates and sort newest first", () => {
  const own = [{ id: "1", title: "Acme beats estimates", ts: 100, link: "https://a" }];
  const found = [{ title: "ACME beats estimates!", ts: 200, link: "https://b" }, { title: "Acme opens plant", ts: 300, link: "https://c" }, { title: "Same link again", ts: 400, link: "https://c" }];
  const m = X.mergeHeadlines(own, found);
  assert.deepStrictEqual(m.map((x) => x.title), ["Acme opens plant", "Acme beats estimates"]);
  assert.strictEqual(m[1].id, "1", "the app's own story wins");
});

test("news search name", () => {
  assert.strictEqual(X.searchName("AMAT", "APPLIED MATERIALS INC /DE"), "APPLIED MATERIALS");
  assert.strictEqual(X.searchName("JPM", "JPMORGAN CHASE & CO"), "JPMORGAN CHASE");
  assert.strictEqual(X.searchName("XYZ", ""), "XYZ");
});

test("peer candidates: same industry by market-cap closeness, then sector; no other share classes or preferreds", () => {
  const row = (symbol, name, marketCap, industry = "Software", sector = "Technology") => ({ symbol, name, marketCap: String(marketCap), industry, sector });
  const rows = X.slimScreener([
    row("AAA", "Alpha Inc. Class A Common Stock", 100e9),
    row("AAAB", "Alpha Inc. Class C Capital Stock", 100e9),
    row("BBB", "Beta Corp Common Stock", 50e9),
    row("CCC", "Gamma Corp Common Stock", 180e9),
    row("DDD", "Delta Corp Common Stock", 1e9),
    row("EEE^A", "Epsilon Corp Preferred", 100e9),
    row("FFF", "Zeta Acquisition Corp Warrant", 100e9),
    row("GGG", "Eta Corp Common Stock", 99e9, "Hardware"),
    row("HHH", "Theta Bank Common Stock", 100e9, "Banks", "Finance"),
    row("III", "Iota Corp Common Stock", 0)
  ]);
  const c = X.peerCandidates(rows, "AAA");
  assert.deepStrictEqual(c.map((r) => [r.sym, r.basis]), [["CCC", "industry"], ["BBB", "industry"], ["DDD", "industry"], ["GGG", "sector"]]);
  assert.deepStrictEqual(X.peerCandidates(rows, "NOPE"), []);
});

// 8 quarters of facts: revenue 100 a quarter last year, 120 this year
function fund() {
  const ends = ["2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
  const q = (vals) => ends.slice(1).map((end, i) => [new Date(Date.parse(ends[i]) + 864e5).toISOString().slice(0, 10), end, end, vals(i)]);
  const flow = (a, b) => q((i) => (i < 3 ? a : b));
  const f = { name: "Acme", last: "2026-09-30", q: { revenue: flow(100, 120), netIncome: flow(10, 12), eps: flow(0.1, 0.12), opIncome: flow(20, 30), da: flow(5, 6) }, i: { cash: [["2026-09-30", "2026-10-20", 50]], debt: [["2026-09-30", "2026-10-20", 250]], shares: [["2026-09-30", "2026-10-20", 100]] } };
  // the first of the eight quarters
  for (const [k, v] of [["revenue", 100], ["netIncome", 10], ["eps", 0.1], ["opIncome", 20], ["da", 5]]) f.q[k].unshift(["2024-10-01", "2024-12-31", "2025-01-20", v]);
  return f;
}
const TODAY = 20261210;

test("comps row: today's multiples, growth and margin", () => {
  const r = X.compsRow({ fund: fund(), price: 12, cap: 1200, sector: "Technology", today: TODAY });
  const rev = 480, ev = 1200 + 250 - 50;
  assert.strictEqual(r.mcap, 1200);
  near(r.ps, 1200 / rev, "P/S");
  assert.ok(Math.abs(r.pe - 12 / 0.48) < 1e-4);
  assert.ok(Math.abs(r.evs - ev / rev) < 1e-4);
  assert.ok(Math.abs(r.evebitda - ev / 144) < 1e-4);
  near(r.growth, 0.2, "growth");
  near(r.opMargin, 120 / 480, "margin");
  assert.strictEqual(r.usable, true);
});

test("comps row: no EV multiples for financials; Nasdaq's cap fixes a per-class share count; no data is unusable", () => {
  const bank = X.compsRow({ fund: fund(), price: 12, cap: 1200, sector: "Finance", today: TODAY });
  assert.strictEqual(bank.evs, null);
  assert.strictEqual(bank.evebitda, null);
  assert.ok(bank.pe > 0);
  const cls = X.compsRow({ fund: fund(), price: 12, cap: 120000, sector: "Technology", today: TODAY });
  near(cls.mcap, 120000, "cap");
  const none = X.compsRow({ fund: null, price: 12, cap: 1200, sector: "Technology", today: TODAY });
  assert.strictEqual(none.usable, false);
  assert.strictEqual(none.pe, null);
  assert.strictEqual(X.compsRow({ fund: fund(), price: 12, cap: 1200, sector: "Technology", today: 20280101 }).usable, false, "stale filings");
});

test("trimmed fundamentals give the same numbers", () => {
  const full = M.extractFund(cf, SPLITS);
  const t = X.trimFund(full);
  const args = { price: 24, sector: "Technology", today: 20250601 };
  assert.deepStrictEqual(X.compsRow({ fund: t, ...args }), X.compsRow({ fund: full, ...args }));
});

test("comps growth uses restated figures, not first-reported ones", () => {
  const f = { ...fund(), latest: { end: "2026-09-30", revenue: 300, prior: 200, opIncome: -30 } };
  const r = X.compsRow({ fund: f, price: 12, cap: 1200, sector: "Technology", today: TODAY });
  near(r.growth, 0.5, "growth");
  near(r.opMargin, -0.1, "margin");
  const t = X.ttmFigures(cf, { splits: SPLITS });
  assert.strictEqual(t.revenue, 620);
  assert.strictEqual(t.prior, 460);
  // a restated year minus an un-restated nine months leaves a negative quarter: no growth rather than nonsense
  const bad = JSON.parse(JSON.stringify(cf));
  for (const tag of ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax"])
    (bad.facts["us-gaap"][tag]?.units.USD || []).filter((f) => f.form === "10-K" && f.end === "2023-12-31").forEach((f) => { f.val = 10; });
  assert.strictEqual(X.ttmFigures(bad, { splits: SPLITS }).prior, null);
});

test("peer median leaves out the company; premium per multiple", () => {
  const self = { pe: 30, evs: null, evebitda: 10, ps: 4, growth: 0.5 };
  const s = X.compsStats(self, [{ pe: 10, ps: 2, evebitda: null }, { pe: 20, ps: 8 }, { pe: 40, ps: null }]);
  assert.strictEqual(s.median.pe, 20);
  assert.strictEqual(s.median.ps, 5);
  near(s.premium.pe, 0.5, "premium");
  near(s.premium.ps, -0.2, "discount");
  assert.strictEqual(s.premium.evebitda, null);
  assert.strictEqual(s.premium.evs, null);
});
