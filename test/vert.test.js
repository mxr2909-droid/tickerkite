const test = require("node:test");
const assert = require("node:assert");
const V = require("../src/vert-math");
const { VERTICALS, ids } = require("../src/vert-catalog");
const vert = require("../src/vert");

const monthly = (n, f, start = "2000-01-01") => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.UTC(+start.slice(0, 4), +start.slice(5, 7) - 1 + i, 1));
  return [d.toISOString().slice(0, 10), f(i)];
});

test("parseCsv skips missing values and bad rows", () => {
  const r = V.parseCsv("DATE,X\n2020-01-01,1.5\n2020-02-01,.\n2020-03-01,\nnot a date,3\n2020-04-01,2");
  assert.deepEqual(r, [["2020-01-01", 1.5], ["2020-04-01", 2]]);
  assert.deepEqual(V.parseCsv("<html>blocked</html>"), []);
});

test("parseTable reads FRED's data table without scaling", () => {
  const h = `<tr><th scope="row"> 2026-09-01 </th><td> 4,550,600 </td></tr><tr><th scope="row">2026-10-01</th><td>-1.25</td></tr>`;
  assert.deepEqual(V.parseTable(h), [["2026-09-01", 4550600], ["2026-10-01", -1.25]]);
});

test("cadence tells weekly, monthly and quarterly apart", () => {
  assert.equal(V.cadence(monthly(40, (i) => i)).ppy, 12);
  const wk = Array.from({ length: 60 }, (_, i) => [new Date(Date.UTC(2020, 0, 6) + i * 7 * 864e5).toISOString().slice(0, 10), i]);
  assert.equal(V.cadence(wk).ppy, 52);
  const q = Array.from({ length: 20 }, (_, i) => [new Date(Date.UTC(2015, i * 3, 1)).toISOString().slice(0, 10), i]);
  assert.equal(V.cadence(q).ppy, 4);
});

test("transform: level, yoy and 3m sum yoy", () => {
  const s = monthly(30, () => 100);
  assert.deepEqual(V.transform(s, "level"), s);
  const y = V.transform(monthly(30, (i) => 100 * Math.pow(1.01, i)), "yoy");
  assert.equal(y.length, 18);
  assert.ok(Math.abs(y[0][1] - (Math.pow(1.01, 12) - 1) * 100) < 1e-9);
  assert.equal(y[0][0], "2001-01-01");
  // 3m sum: a steady 10% yearly rise stays 10%; a single lumpy month is smoothed
  const t = V.transform(monthly(30, (i) => 100 * Math.pow(1.1, i / 12)), "3m sum yoy");
  assert.ok(t.every((p) => Math.abs(p[1] - 10) < 1e-6));
  const lump = monthly(30, (i) => (i === 20 ? 200 : 100));
  assert.ok(V.transform(lump, "3m sum yoy").every((p) => p[1] < 100));
  // weekly series: yoy looks back 52 observations
  const wk = Array.from({ length: 80 }, (_, i) => [new Date(Date.UTC(2020, 0, 6) + i * 7 * 864e5).toISOString().slice(0, 10), i < 52 ? 100 : 110]);
  const w = V.transform(wk, "yoy");
  assert.equal(w.length, 28);
  assert.ok(Math.abs(w[0][1] - 10) < 1e-9);
});

test("percentile and decile", () => {
  const v = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(V.percentile(v, 100), 99.5);
  assert.equal(V.percentile(v, 1), 0.5);
  assert.equal(V.percentile([5, 5, 5, 5], 5), 50);
  assert.equal(V.percentile([], 5), null);
  assert.equal(V.decile(0), 1);
  assert.equal(V.decile(9.99), 1);
  assert.equal(V.decile(10), 2);
  assert.equal(V.decile(99.5), 10);
  assert.equal(V.decile(100), 10);
});

test("scoreSeries: direction flips the percentile, dates and earlier values", () => {
  const raw = monthly(60, (i) => i + 1); // rising level, today is the highest ever
  const up = V.scoreSeries({ id: "A", name: "a", transform: "level", direction: 1, unit: "", why: "" }, raw, "2004-12-15");
  const dn = V.scoreSeries({ id: "A", name: "a", transform: "level", direction: -1, unit: "", why: "" }, raw, "2004-12-15");
  assert.ok(up.pct > 99 && up.decile === 10);
  assert.ok(Math.abs(up.pct + dn.pct - 100) < 1e-9 && dn.decile === 1);
  assert.equal(up.last, 60);
  assert.equal(up.date, "2004-12-01");
  assert.equal(up.v3, 57);
  assert.equal(up.v12, 48);
  assert.ok(up.pctRaw > 99 && dn.pctRaw > 99); // the raw percentile does not flip
  assert.ok(up.trend > 0 && dn.trend < 0); // up 3 months is better for +1, worse for -1
  assert.equal(up.stale, false);
});

test("scoreSeries: chg12 is percent for levels, points when asked", () => {
  const raw = monthly(40, (i) => (i < 28 ? 4 : 5));
  const a = V.scoreSeries({ id: "A", name: "a", transform: "level", direction: 1, unit: "%", why: "", chg: "abs" }, raw, "2003-06-01");
  assert.equal(a.chg12, 1);
  const p = V.scoreSeries({ id: "A", name: "a", transform: "level", direction: 1, unit: "", why: "" }, raw, "2003-06-01");
  assert.ok(Math.abs(p.chg12 - 25) < 1e-9);
});

test("scoreSeries: short history and empty data are errors, not scores", () => {
  assert.equal(V.scoreSeries({ id: "A", transform: "level", direction: 1 }, [], "2020-01-01").error, "no data");
  assert.equal(V.scoreSeries({ id: "A", transform: "yoy", direction: 1 }, monthly(20, (i) => i + 1), "2021-06-01").error, "not enough history");
});

test("stale series: no update in two gaps plus the publication allowance", () => {
  const m = monthly(40, (i) => i); // last 2003-04-01
  assert.equal(V.isStale(m, "2003-07-01"), false);
  assert.equal(V.isStale(m, "2003-08-01"), false);
  assert.equal(V.isStale(m, "2004-02-01"), true);
  const wk = Array.from({ length: 60 }, (_, i) => [new Date(Date.UTC(2020, 0, 6) + i * 7 * 864e5).toISOString().slice(0, 10), i]); // last 2021-02-15
  assert.equal(V.isStale(wk, "2021-03-15"), false);
  assert.equal(V.isStale(wk, "2021-05-15"), true);
  assert.equal(V.isStale([], "2021-05-15"), true);
});

test("scoreVertical: stale series stay out of the score; best, worst and 3-month change", () => {
  const fresh = (id, pct, pct3) => ({ id, name: id, pct, pct3, stale: false });
  const rows = [fresh("A", 80, 70), fresh("B", 40, 40), fresh("C", 60, 50), { id: "D", name: "D", pct: 5, pct3: 5, stale: true }, { id: "E", error: "no data" }];
  const r = V.scoreVertical(rows);
  assert.equal(r.score, 60);
  assert.ok(Math.abs(r.change - 20 / 3) < 1e-9);
  assert.equal(r.n, 3); assert.equal(r.stale, 1); assert.equal(r.failed, 1); assert.equal(r.total, 5);
  assert.equal(r.best.id, "A"); assert.equal(r.worst.id, "B");
  const none = V.scoreVertical([{ id: "E", error: "x" }]);
  assert.equal(none.score, null); assert.equal(none.best, null);
});

test("scoreAll: overall is the mean of the vertical scores", () => {
  const defs = (id) => ({ id, name: id, transform: "level", direction: 1, unit: "", why: "" });
  const verts = [{ id: "v1", name: "One", series: [defs("A")] }, { id: "v2", name: "Two", series: [defs("B")] }, { id: "v3", name: "Three", series: [defs("C")] }];
  const flat = monthly(60, () => 5), up = monthly(60, (i) => i);
  const r = V.scoreAll(verts, { A: up, B: flat }, "2004-12-15"); // C missing
  assert.equal(r.verticals[2].score, null);
  assert.equal(r.overall.n, 2);
  assert.ok(Math.abs(r.overall.score - (r.verticals[0].score + r.verticals[1].score) / 2) < 1e-9);
});

test("catalog: every vertical has 5-8 well-formed series with unique ids inside it", () => {
  assert.equal(VERTICALS.length, 8);
  for (const v of VERTICALS) {
    assert.ok(v.series.length >= 5 && v.series.length <= 8, v.id);
    assert.equal(new Set(v.series.map((s) => s.id)).size, v.series.length, v.id);
    for (const s of v.series) {
      assert.match(s.id, /^[A-Za-z0-9]+$/);
      assert.ok(["level", "yoy", "3m sum yoy", "3m avg"].includes(s.transform), s.id);
      assert.ok(s.direction === 1 || s.direction === -1, s.id);
      assert.ok(s.name && s.unit && s.why, s.id);
    }
  }
  assert.ok(ids().length >= 50);
});

test("fetchSeries: retries a 403, falls back to the table page, stops on a 404", async () => {
  const csv = (n) => "DATE,X\n" + monthly(n, (i) => i + 1).map((p) => p.join(",")).join("\n");
  let calls = [];
  const get = (url) => { calls.push(url); return calls.length === 1 ? Promise.reject(Object.assign(new Error("x"), { status: 403 })) : calls.length === 2 ? Promise.resolve(`<th scope="row">2020-01-01</th><td>7</td>`) : Promise.resolve(csv(5)); };
  const r = await vert.fetchSeries("ABC", { get, pause: async () => {} });
  assert.deepEqual(r, [["2020-01-01", 7]]);
  assert.ok(calls[0].includes("fredgraph.csv?id=ABC") && calls[1].includes("/data/ABC"));
  // a 403 that clears on retry
  calls = [];
  const get2 = (url) => { calls.push(url); return calls.length <= 2 ? Promise.reject(Object.assign(new Error("x"), { status: 403 })) : Promise.resolve(csv(5)); };
  // CSV 403 then table page 403 => retry the whole thing
  assert.equal((await vert.fetchSeries("ABC", { get: get2, pause: async () => {} })).length, 5);
  // 404: no retry
  let n = 0;
  await assert.rejects(vert.fetchSeries("ZZZ", { get: () => { n++; return Promise.reject(Object.assign(new Error("x"), { status: 404 })); }, pause: async () => {} }), (e) => e.status === 404);
  assert.equal(n, 1);
});

test("create: loads every series once, caches them, and builds a snapshot", async () => {
  const files = {}, sent = [];
  const ctx = { readJSON: (f, d) => files[f] ?? d, writeJSON: (f, v) => { files[f] = v; }, send: (c) => sent.push(c), reportHealth: () => {} };
  const fetched = [];
  const fake = async (id) => { fetched.push(id); if (id === "HOUST") throw new Error("HTTP 500"); return monthly(80, (i) => 100 + i + (id.charCodeAt(0) % 7)); };
  const api = vert.create(ctx, { fetchSeries: fake, gap: 0 });
  assert.equal(api.snapshot().ready, false);
  await api.build();
  assert.equal(fetched.length, ids().length);
  assert.ok(files["vert-series.json"].at > 0);
  assert.ok(sent.includes("vert:update"));
  const s = api.snapshot();
  assert.equal(s.ready, true);
  assert.equal(s.verticals.length, 8);
  const hous = s.verticals.find((v) => v.id === "hous");
  assert.equal(hous.failed, 1);
  assert.equal(hous.series.find((r) => r.id === "HOUST").error, "HTTP 500");
  assert.equal(api.getStatus().errors.HOUST, "HTTP 500");
  // fresh cache: no second download
  await api.build();
  assert.equal(fetched.length, ids().length);
  // a series' history for the chart
  const one = api.series("IPG332S", "mach");
  assert.equal(one.vertical, "mach");
  assert.ok(one.points.length > 10 && one.raw.length === 80 && one.rec.length > 3);
  assert.equal(api.series("HOUST").error, "HTTP 500");
  assert.equal(api.series("NOPE").error, "unknown series");
  // a failed series keeps the previous copy on the next forced refresh
  const api2 = vert.create(ctx, { fetchSeries: async () => { throw new Error("down"); }, gap: 0 });
  await api2.build(true);
  assert.ok(api2.series("IPG332S").points.length > 10);
  assert.ok(api2.getStatus().errors.IPG332S);
});
