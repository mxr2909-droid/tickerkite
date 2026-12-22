const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../renderer/reportchart");

const DAY = 864e5, end = Date.UTC(2026, 11, 21);
const daily = (from, to, n = 800) => Array.from({ length: n }, (_, i) => [end - (n - 1 - i) * DAY, from + ((to - from) * i) / (n - 1)]);
const data = {
  "yahoo:A": { title: "Alpha <Inc>", units: "USD", freq: "Daily", points: daily(50, 100) },
  "yahoo:B": { title: "Beta", units: "USD", freq: "Daily", points: daily(200, 100) },
  "fred:R": { title: "Rate", units: "Percent", freq: "Monthly", points: daily(1, 4, 24).map(([, v], i) => [Date.UTC(2025, i, 1), v]) },
  "yahoo:BAD": { error: "no data" }
};
const s = (...src) => src.map((x) => ({ src: x, tf: "level", ma: 0 }));

test("range is cut from the last reading and rebased series start at 100", () => {
  const p = C.prepare({ series: s("yahoo:A", "yahoo:B"), range: "1Y", mode: "norm" }, data);
  assert.equal(Math.round((end - p.t0) / DAY), 365);
  assert.deepEqual(p.S.map((x) => Math.round(x.P[0][1])), [100, 100]);
  assert.ok(p.S[0].P.at(-1)[1] > 100 && p.S[1].P.at(-1)[1] < 100);
});

test("year to date starts at the old year's last reading", () => {
  const p = C.prepare({ series: s("yahoo:A"), range: "YTD" }, data);
  assert.equal(new Date(p.t0).toISOString().slice(0, 10), "2025-12-31");
});

test("series without data are skipped; nothing to draw gives null", () => {
  assert.equal(C.prepare({ series: s("yahoo:A", "yahoo:BAD"), range: "MAX" }, data).S.length, 1);
  assert.equal(C.draw({ series: s("yahoo:BAD") }, data), null);
  assert.equal(C.draw({ series: [] }, data), null);
});

test("svg has no NaN, escapes names, and draws one line per series", () => {
  for (const style of ["line", "area", "bars", "rank"]) for (const mode of ["shared", "norm", "panels", "dual"]) {
    const d = C.draw({ style, mode, range: "2Y", rec: true, series: s("yahoo:A", "yahoo:B", "fred:R"), notes: [{ type: "v", t: end - 90 * DAY, text: "Event & co" }, { type: "h", v: 90, text: "Target" }] }, data, { recessions: [] });
    assert.doesNotMatch(d.svg, /NaN|undefined|Infinity|<Inc>/, `${style} ${mode}`);
  }
  const d = C.draw({ style: "line", mode: "shared", range: "1Y", series: s("yahoo:A", "yahoo:B") }, data);
  assert.equal(d.svg.match(/stroke-linecap="round"/g).length, 2);
});

test("different scales are never drawn on one plot: dual prints as stacked panels", () => {
  const base = { range: "1Y", series: [{ src: "yahoo:A", axis: "L" }, { src: "fred:R", axis: "R" }] };
  const axes = (mode) => C.draw({ ...base, mode }, data).svg.match(/y1="(\d+)" y2="\1" stroke="#c2c2c2"\/>/g).length;
  assert.equal(axes("shared"), 1);
  assert.equal(axes("dual"), 2);
});

test("returns chart: best first, change over the period", () => {
  const svg = C.draw({ style: "rank", range: "MAX", series: s("yahoo:B", "yahoo:A") }, data).svg;
  assert.ok(svg.indexOf("Alpha") < svg.indexOf("Beta"));
  assert.match(svg, /\+100\.0%/); assert.match(svg, /−50\.0%/);
});

test("the table gives latest and change: percent for prices, points for rates", () => {
  const rows = C.draw({ range: "MAX", mode: "panels", series: s("yahoo:A", "fred:R") }, data).rows;
  assert.equal(rows[0][3], "+100.0%"); assert.equal(rows[1][3], "+3.00 pts"); assert.equal(rows[1][1], "4.00%");
});

test("columns: long series are thinned to month, quarter or year ends", () => {
  assert.equal(C.resample(daily(1, 2, 60)).every, "");
  const r = C.resample(daily(1, 2, 800)); assert.equal(r.every, "month"); assert.ok(r.P.length <= 72); assert.equal(r.P.at(-1)[0], end);
});

test("large numbers keep every digit", () => {
  assert.equal(C.fmt(45446), "45,446"); assert.equal(C.fmt(250000), "250,000"); assert.equal(C.fmt(1.2e6), "1.2M"); assert.equal(C.fmt(-12000), "−12,000");
});
