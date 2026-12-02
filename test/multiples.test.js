const test = require("node:test");
const assert = require("node:assert");
const M = require("../src/multiples-math");

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const fact = (start, end, val, filed, form = "10-Q", accn = filed) => ({ start, end, val, filed, form, accn });

test("parseConstituents: Wikipedia rows, BRK.B → BRK-B, CIK, date added, header and footnotes skipped", () => {
  const html = `<p>x</p><table class="wikitable sortable" id="constituents"><tbody>
    <tr><th>Symbol</th><th>Security</th><th>GICS Sector</th><th>GICS Sub-Industry</th><th>Headquarters Location</th><th>Date added</th><th>CIK</th><th>Founded</th></tr>
    <tr><td><a href="https://www.nyse.com/quote/XNYS:MMM">MMM</a></td><td><a href="/wiki/3M">3M</a></td><td>Industrials</td><td>Industrial Conglomerates</td><td><a>Saint Paul, Minnesota</a></td><td>1957-03-04</td><td>0000066740</td><td>1902</td></tr>
    <tr><td><a>BRK.B</a></td><td>Berkshire Hathaway<sup id="r1">[3]</sup></td><td>Financials</td><td>Multi-Sector Holdings</td><td>Omaha, Nebraska</td><td>2010-02-16</td><td>0001067983</td><td>1839</td></tr>
    <tr><td>AT&amp;T</td><td>bad row</td><td>x</td></tr>
    <tr><td>T</td><td>AT&amp;T</td><td>Communication Services</td><td>Integrated Telecommunication Services</td><td>Dallas, Texas</td><td>1983-11-30 (1957-03-04)</td><td>0000732717</td><td>1983 (1885)</td></tr>
  </tbody></table><table id="changes"><tr><td>ZZZ</td></tr></table>`;
  const rows = M.parseConstituents(html);
  assert.deepEqual(rows.map((r) => r.sym), ["MMM", "BRK-B", "T"]);
  assert.deepEqual(rows[1], { sym: "BRK-B", wsym: "BRK.B", name: "Berkshire Hathaway", sector: "Financials", sub: "Multi-Sector Holdings", hq: "Omaha, Nebraska", added: "2010-02-16", cik: "1067983", founded: "1839" });
  assert.equal(rows[2].name, "AT&T");
  assert.equal(rows[2].added, "1983-11-30");
  assert.deepEqual(M.parseConstituents("<html>no table</html>"), []);
});

test("pitQuarters: earliest filing wins, a restatement never leaks back", () => {
  const qs = M.pitQuarters([
    fact("2023-01-01", "2023-03-31", 100, "2023-05-01"),
    fact("2023-01-01", "2023-03-31", 90, "2024-05-01"), // restated a year later as a comparative
    fact("2023-04-01", "2023-06-30", 110, "2023-08-01")
  ]);
  assert.deepEqual(qs, [
    { start: "2023-01-01", end: "2023-03-31", known: "2023-05-01", val: 100 },
    { start: "2023-04-01", end: "2023-06-30", known: "2023-08-01", val: 110 }
  ]);
  // daily: before the first filing nothing, after it the original 100, never the restated 90
  const dates = [20230428, 20230502, 20240430, 20240502], dayNums = dates.map(M.dayOf);
  const s = M.stepDaily(qs.map((x) => [x.end, x.known, x.val]), dates, dayNums, 2000);
  assert.ok(Number.isNaN(s[0]));
  assert.equal(s[1], 100);
  assert.equal(s[2], 110); // Q2 is newer
});

test("pitQuarters: year-to-date differencing (cash flow) and Q4 from the 10-K", () => {
  const qs = M.pitQuarters([
    fact("2023-01-01", "2023-03-31", 10, "2023-05-01"),
    fact("2023-01-01", "2023-06-30", 25, "2023-08-01"),
    fact("2023-01-01", "2023-09-30", 45, "2023-11-01"),
    fact("2023-01-01", "2023-12-31", 70, "2024-02-15", "10-K"),
    fact("2022-01-01", "2022-12-31", 50, "2023-02-15", "10-K") // no YTD partner: no quarter
  ]);
  assert.deepEqual(qs.map((q) => [q.start, q.end, q.known, q.val]), [
    ["2023-01-01", "2023-03-31", "2023-05-01", 10],
    ["2023-04-01", "2023-06-30", "2023-08-01", 15],
    ["2023-07-01", "2023-09-30", "2023-11-01", 20],
    ["2023-10-01", "2023-12-31", "2024-02-15", 25]
  ]);
  // a 16-week fourth quarter (Costco, PepsiCo): 36-week YTD vs the 52-week year
  const w = M.pitQuarters([fact("2025-09-01", "2026-05-10", 30, "2026-06-03"), fact("2025-09-01", "2026-08-30", 45, "2026-10-07", "10-K")]);
  assert.deepEqual(w.map((q) => [q.start, q.end, q.val]), [["2026-05-11", "2026-08-30", 15]]);
  // a direct quarter filed at the same time wins over the derived one
  const d = M.pitQuarters([fact("2023-01-01", "2023-03-31", 10, "2023-05-01"), fact("2023-01-01", "2023-06-30", 25, "2023-08-01"), fact("2023-04-01", "2023-06-30", 16, "2023-08-01")]);
  assert.equal(d[1].val, 16);
});

test("ttmSeries: needs four back-to-back quarters, known when the last of them was filed", () => {
  const q = [
    ["2022-10-01", "2022-12-31", "2023-02-10", 1], ["2023-01-01", "2023-03-31", "2023-05-01", 2],
    ["2023-04-01", "2023-06-30", "2023-08-01", 3], ["2023-07-01", "2023-09-30", "2023-11-01", 4],
    // a missing quarter (Q4 2023) breaks the chain
    ["2024-01-01", "2024-03-31", "2024-05-01", 5], ["2024-04-01", "2024-06-30", "2024-08-01", 6], ["2024-07-01", "2024-09-30", "2024-11-01", 7]
  ];
  assert.deepEqual(M.ttmSeries(q), [["2023-09-30", "2023-11-01", 10]]);
  assert.deepEqual(M.ttmSeries(q.slice(0, 3)), []);
  // a quarter filed late (amended) makes the TTM known later
  const late = q.slice(0, 4).map((x) => [...x]); late[1][2] = "2023-12-01";
  assert.deepEqual(M.ttmSeries(late), [["2023-09-30", "2023-12-01", 10]]);
});

test("stepDaily: strictly after the filing date; stale after 200 days", () => {
  const dates = [20240101, 20240102, 20240103, 20240601, 20241001], dayNums = dates.map(M.dayOf);
  const s = M.stepDaily([["2023-12-31", "2024-01-02", 5]], dates, dayNums);
  assert.ok(Number.isNaN(s[1])); // filed that day: not yet known
  assert.equal(s[2], 5);
  assert.equal(s[3], 5);
  assert.ok(Number.isNaN(s[4])); // > 200 days after the period end
  assert.equal(M.stepAt([["2023-12-31", "2024-01-02", 5]], 20240103), 5);
  assert.equal(M.stepAt([["2023-12-31", "2024-01-02", 5]], 20240102), null);
});

test("pitShares: cover counts summed across classes per filing; diluted average before the first cover count", () => {
  const cover = [
    { end: "2024-04-20", val: 100, accn: "a1", filed: "2024-05-01" }, { end: "2024-04-20", val: 50, accn: "a1", filed: "2024-05-01" },
    { end: "2024-07-20", val: 160, accn: "a2", filed: "2024-08-01" }
  ];
  const dil = [fact("2023-10-01", "2023-12-31", 140, "2024-02-01"), fact("2024-04-01", "2024-06-30", 999, "2024-08-01")];
  assert.deepEqual(M.pitShares(cover, dil), [
    { end: "2023-12-31", known: "2024-02-01", val: 140 }, { end: "2024-04-20", known: "2024-05-01", val: 150 },
    { end: "2024-06-30", known: "2024-08-01", val: 999 }, { end: "2024-07-20", known: "2024-08-01", val: 160 }
  ]);
  // same filing: the cover count (later end) is the one a day picks
  const dates = [20240802], dayNums = dates.map(M.dayOf);
  assert.equal(M.stepDaily(M.pitShares(cover, dil).map((x) => [x.end, x.known, x.val]), dates, dayNums)[0], 160);
});

test("adjCloses: dividends scale earlier days; rebased spots a split", () => {
  const dates = [1, 2, 3, 4], c = [100, 100, 99, 99];
  const a = M.adjCloses(dates, c, [[3, 1]]);
  close(a[0], 99, 1e-4); close(a[1], 99, 1e-4); close(a[2], 99, 1e-4); close(a[3], 99, 1e-4);
  assert.equal(M.rebased([1, 2, 3], [100, 101, 102], [2, 3], [50.5, 51]), true);
  assert.equal(M.rebased([1, 2, 3], [100, 101, 102], [2, 3], [101.5, 140]), false); // the newest day may move freely
});

// a synthetic firm for the window tests: dates over two years
function calendar(n, startYmd = 20230102) {
  const out = [];
  let t = Date.UTC(Math.floor(startYmd / 10000), Math.floor(startYmd / 100) % 100 - 1, startYmd % 100);
  while (out.length < n) {
    const d = new Date(t);
    if (d.getUTCDay() % 6) out.push(d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate());
    t += 864e5;
  }
  return out;
}

test("windowStats: at-low with tolerance, percentile, median, validity", () => {
  const dates = calendar(30);
  const v = new Float32Array(30).fill(NaN), num = new Float32Array(30).fill(NaN);
  for (let i = 9; i < 30; i++) { v[i] = 20 - (i - 9) * 0.25; num[i] = 100; } // 21 days falling 20 → 15
  let s = M.windowStats(v, num, 29, "1M", 0, dates);
  assert.equal(s.atLow, true);
  assert.equal(s.pctile, 0);
  close(s.low, 15, 1e-6); close(s.high, 20, 1e-6); close(s.median, 17.5, 1e-6);
  assert.equal(s.lowDate, M.isoOf(dates[29]));
  // today slightly above the low: at-low only with tolerance
  v[29] = 15.2; v[28] = 15;
  s = M.windowStats(v, num, 29, "1M", 0, dates);
  assert.equal(s.atLow, false);
  assert.equal(M.windowStats(v, num, 29, "1M", 0.02, dates).atLow, true);
  close(s.pctile, 1 / 21, 1e-9); // only 15 below 15.2
  // price flat, multiple down → fundamentals grew
  assert.equal(s.driver, "growth");
  close(s.chg.num, 0, 1e-9);
  // too few values in the window
  const w = new Float32Array(30).fill(NaN); for (let i = 20; i < 30; i++) w[i] = 10;
  assert.equal(M.windowStats(w, num, 29, "1M", 0, dates), null);
  assert.equal(M.windowStats(v, num, 29, "MAX", 0, dates), null); // MAX needs three years
  assert.equal(M.windowStart("YTD", 29, [20231228, 20231229, ...dates.slice(2).map((d, i) => 20240102 + i)]), 2);
});

test("driverOf: derating, growth, both, none", () => {
  assert.equal(M.driverOf(-0.2, 0.05, -0.25), "derating");
  assert.equal(M.driverOf(0, 0.1, -0.1), "growth");
  assert.equal(M.driverOf(0.05, 0.2, -0.15), "growth");
  assert.equal(M.driverOf(-0.3, -0.1, -0.2), "both");
  assert.equal(M.driverOf(0.1, 0, 0.1), null);
});

test("neweyWestT: lag 0 is the plain t-stat; lags shrink it for a positively autocorrelated series", () => {
  const x = [1, 2, 3, 4, 5];
  // mean 3, population variance 2 → se = sqrt(2/5)
  close(M.neweyWestT(x, 0), 3 / Math.sqrt(2 / 5), 1e-12);
  // lag 1: γ1 = (1/5)·Σ e_t e_{t-1} = (1/5)(2 + 0 + 0 + 2) = 0.8; v = 2 + 2·0.5·0.8 = 2.8
  close(M.neweyWestT(x, 1), 3 / Math.sqrt(2.8 / 5), 1e-12);
  assert.equal(M.neweyWestT([1, 2], 0), null);
});

test("decodeItems: 8-K item codes and levels, exhibits dropped", () => {
  assert.deepEqual(M.decodeItems("2.02,9.01"), [{ code: "2.02", label: "Results", level: "info" }]);
  assert.deepEqual(M.decodeItems("4.02, 5.02,5.02").map((x) => [x.code, x.level]), [["4.02", "red"], ["5.02", "amber"]]);
  assert.deepEqual(M.decodeItems("6.03"), [{ code: "6.03", label: "Item 6.03", level: "info" }]);
  assert.deepEqual(M.decodeItems(""), []);
});

test("recentFilings: forms kept, items decoded, links built", () => {
  const sub = { cik: "0000000123", filings: { recent: {
    form: ["8-K", "4", "NT 10-Q", "10-Q", "SC 13D", "8-K"], filingDate: ["2026-11-20", "2026-11-19", "2026-11-10", "2026-11-01", "2026-10-01", "2025-01-01"],
    accessionNumber: ["0001-26-1", "0001-26-2", "0001-26-3", "0001-26-4", "0001-26-5", "0001-25-6"], primaryDocument: ["a.htm", "x.xml", "n.htm", "q.htm", "d.htm", "o.htm"],
    items: ["4.02,9.01", "", "", "", "", "2.02"]
  } } };
  const f = M.recentFilings(sub, Date.parse("2026-12-01"));
  assert.deepEqual(f.map((x) => x.form), ["8-K", "NT 10-Q", "10-Q", "SC 13D"]);
  assert.equal(f[0].items[0].label, "Restatement / non-reliance");
  assert.equal(f[0].url, "https://www.sec.gov/Archives/edgar/data/123/0001261/a.htm");
  assert.equal(f[1].items[0].level, "red");
});

test("tagThemes and parseAnalysts", () => {
  assert.deepEqual(M.tagThemes("Acme cuts full-year guidance as demand slows"), ["guidance cut"]);
  assert.ok(M.tagThemes("Analyst downgrades Acme to Sell").includes("downgrade"));
  assert.ok(M.tagThemes("Acme beats estimates, raises outlook").includes("upgrade/beat"));
  assert.deepEqual(M.tagThemes("Acme opens a new store"), []);
  const a = M.parseAnalysts({
    target: { data: { consensusOverview: { lowPriceTarget: 80, highPriceTarget: 150, priceTarget: 120, buy: 10, hold: 5, sell: 1 }, historicalConsensus: [{ z: { buy: 12, hold: 3, sell: 0, date: "10/01/2026" }, x: 1, y: 130 }] } },
    forecast: { data: { yearlyForecast: { rows: [{ fiscalEnd: "Dec 2026", consensusEPSForecast: 5, up: 1, down: 4 }] } } },
    surprise: { data: { earningsSurpriseTable: { rows: [{ fiscalQtrEnd: "Sep 2026", dateReported: "11/2/2026", eps: 1.1, consensusForecast: "1.2", percentageSurprise: "-8.33" }] } } }
  }, 100);
  assert.equal(a.upside, 0.2);
  assert.equal(a.forwardPe, 20);
  assert.deepEqual(a.revisions, { up: 1, down: 4 });
  assert.deepEqual(a.ratingTrend[0], { date: "2026-10-01", buy: 12, hold: 3, sell: 0, target: 130 });
  assert.deepEqual(a.surprises[0], { quarter: "Sep 2026", date: "2026-11-02", eps: 1.1, consensus: 1.2, surprisePct: -8.33 });
  assert.equal(M.parseAnalysts({}, 100), null);
});

test("verdict: red flag or two ambers or a sector-wide low explain it", () => {
  let v = M.verdict({ fund: { epsYoY: -0.24 } });
  assert.equal(v.verdict.explained, true);
  assert.match(v.verdict.text, /EPS −24% y\/y/);
  v = M.verdict({ fund: { epsYoY: 0.1, revYoY: 0.05 } });
  assert.equal(v.verdict.explained, false);
  assert.match(v.verdict.text, /worth a closer look/);
  v = M.verdict({ fund: { revYoY: -0.02, sharesYoY: 0.05 } });
  assert.equal(v.verdict.explained, true);
  v = M.verdict({ fund: {}, sector: { name: "Energy", share: 0.41, window: "1Y", metric: "P/E" } });
  assert.equal(v.verdict.explained, true);
  assert.match(v.verdict.text, /41% of Energy/);
  assert.ok(v.flags.every((f) => f.level && f.group && f.text && !("short" in f)));
});

test("metricDaily: P/E from TTM EPS, EV metrics null for Financials, bounds", () => {
  const dates = calendar(5, 20240603), dayNums = dates.map(M.dayOf);
  const q = (vals) => [["2023-04-01", "2023-06-30", "2023-08-01", vals[0]], ["2023-07-01", "2023-09-30", "2023-11-01", vals[1]], ["2023-10-01", "2023-12-31", "2024-02-01", vals[2]], ["2024-01-01", "2024-03-31", "2024-05-01", vals[3]]];
  const fund = { q: { eps: q([1, 1, 1, 1]), netIncome: q([100, 100, 100, 100]), revenue: q([1000, 1000, 1000, 1000]), opIncome: q([200, 200, 200, 200]), da: q([50, 50, 50, 50]) },
    i: { shares: [["2024-03-31", "2024-05-01", 100]], equity: [["2024-03-31", "2024-05-01", 500]], debt: [["2024-03-31", "2024-05-01", 1000]], cash: [["2024-03-31", "2024-05-01", 200]] } };
  const px = new Float32Array([80, 80, 80, 80, 80]);
  close(M.metricDaily("PE", fund, px, dates, dayNums).value[0], 20, 1e-5);
  close(M.metricDaily("PS", fund, px, dates, dayNums).value[0], 2, 1e-5);
  close(M.metricDaily("PB", fund, px, dates, dayNums).value[0], 16, 1e-5);
  const ev = M.metricDaily("EVEBITDA", fund, px, dates, dayNums);
  close(ev.value[0], (8000 + 1000 - 200) / 1000, 1e-5);
  close(ev.num[0], 8800, 1e-3);
  assert.ok(Number.isNaN(M.metricDaily("EVS", fund, px, dates, dayNums, { sector: "Financials" }).value[0]));
  assert.ok(Number.isNaN(M.metricDaily("PE", { ...fund, q: { ...fund.q, eps: q([-1, -1, -1, -1]) } }, px, dates, dayNums).value[0]));
  assert.ok(Number.isNaN(M.metricDaily("PE", { ...fund, q: { ...fund.q, eps: q([0.01, 0.01, 0.01, 0.01]), netIncome: q([1, 1, 1, 1]) } }, px, dates, dayNums).value[0])); // P/E 2000 > 300
  // EPS tag missing a quarter while net income is complete: market cap / net income
  close(M.metricDaily("PE", { ...fund, q: { ...fund.q, eps: q([1, 1, 1, 1]).slice(0, 3) } }, px, dates, dayNums).value[0], 8000 / 400, 1e-5);
});

test("backtest: shape, at-low firms that rebound show positive excess", async () => {
  const n = 1000, dates = calendar(n, 20200102);
  const firms = [];
  for (let k = 0; k < 6; k++) {
    const value = new Float32Array(n), num = new Float32Array(n), adj = new Float32Array(n);
    let p = 100;
    for (let i = 0; i < n; i++) {
      // firm 0's multiple sinks to a low at every month end and its price then rises; others drift
      const me = i < n - 1 && Math.floor(dates[i] / 100) !== Math.floor(dates[i + 1] / 100);
      value[i] = k === 0 && me ? 5 : 10 + k + Math.sin(i / 7);
      p *= k === 0 ? 1.002 : 1.0002;
      adj[i] = p; num[i] = p;
    }
    firms.push({ sym: "F" + k, sector: k < 3 ? "A" : "B", adj, value, num });
  }
  let ticks = 0;
  const r = await M.backtest({ dates, firms, spy: firms[1].adj }, { metric: "PE", window: "1M", tol: 0 }, async () => { ticks++; });
  assert.ok(ticks > 1);
  assert.deepEqual(r.horizons, ["1M", "3M", "6M", "12M"]);
  assert.ok(r.groups.atLow["1M"].n > 10);
  assert.ok(r.groups.atLow["1M"].mean > 0);
  assert.ok(r.groups.atLow["1M"].t > 2);
  assert.equal(r.quintiles.length, 5);
  assert.equal(r.quintiles[0].label, "0–20%");
  assert.ok(r.splits.sector.A["1M"].n > 0);
  assert.equal(r.curve.dates.length, r.curve.atLow.length);
  assert.equal(r.curve.atLow[0], 1);
  assert.ok(r.curve.atLow[r.curve.atLow.length - 1] > r.curve.universe[r.curve.universe.length - 1]);
  assert.ok(r.byYear.length >= 3 && r.byYear.every((y) => "mean3M" in y && "mean12M" in y));
  assert.ok(r.caveats.length >= 4);
  assert.match(r.from, /^\d{4}-\d{2}-\d{2}$/);
});

test("extractFund: a predecessor registrant's facts are pooled before quarters are derived", () => {
  const doc = (facts) => ({ entityName: "X", facts: { "us-gaap": { NetCashProvidedByUsedInOperatingActivities: { units: { USD: facts } } } } });
  const oldCik = doc([fact("2026-01-01", "2026-03-31", 10, "2026-05-01")]);
  const newCik = doc([fact("2026-01-01", "2026-06-30", 25, "2026-08-01"), fact("2026-01-01", "2026-09-30", 45, "2026-11-01")]);
  assert.deepEqual(M.extractFund(newCik).q.ocf.map((x) => x[3]), [20]);
  assert.deepEqual(M.extractFund(newCik, [], [oldCik]).q.ocf.map((x) => [x[1], x[3]]), [["2026-03-31", 10], ["2026-06-30", 15], ["2026-09-30", 20]]);
});

test("verdict: a growth-driven low is labelled as such; one officer-change 8-K is routine, two are turnover", () => {
  const f = (date) => ({ form: "8-K", date, url: "u", items: M.decodeItems("5.02") });
  const one = M.verdict({ filings: [f("2026-11-01")] });
  assert.equal(one.verdict.explained, false);
  assert.equal(one.flags.filter((x) => x.group === "Filings").length, 0);
  const two = M.verdict({ filings: [f("2026-11-01"), f("2026-09-01")] });
  assert.ok(two.flags.filter((x) => x.group === "Filings").every((x) => x.level === "amber"));
  const g = M.verdict({ win: { driver: "growth" }, filings: [f("2026-11-01")] });
  assert.equal(g.verdict.growth, true);
  assert.match(g.verdict.text, /fundamentals grew faster than the price/);
});
