const test = require("node:test");
const assert = require("node:assert");
const M = require("../src/cmdty-math");
const yahoo = require("../src/data/yahoo");
const C = require("../src/cmdty");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const D = (s) => Date.parse(s + "T00:00:00Z");
const daily = (from, n, f) => Array.from({ length: n }, (_, i) => [D(from) + i * 864e5, f(i)]);

test("merge: a fresh point on the same day replaces the old one, new days append, order holds", () => {
  const old = [[D("2026-12-17"), 1], [D("2026-12-18"), 2]];
  const out = M.merge(old, [[D("2026-12-18") + 3600e3, 5], [D("2026-12-21"), 6]]);
  assert.deepEqual(out.map((p) => p[1]), [1, 5, 6]);
});

test("change: 1D, 1W, 1M, YTD from calendar dates; null when history is too short", () => {
  const s = daily("2025-12-01", 400, (i) => 100 + i); // through 2027-01-04
  const last = s[s.length - 1];
  near(M.change(s, "1D"), last[1] / (last[1] - 1) - 1);
  near(M.change(s, "1W"), last[1] / (last[1] - 7) - 1);
  // YTD: close on Dec 31 of the year before the last date
  const ref = s.find((p) => M.iso(p[0]) === "2026-12-31")[1];
  near(M.change(s, "YTD"), last[1] / ref - 1);
  assert.equal(M.change(s, "3Y"), null);
  assert.equal(M.change(s.slice(-1), "1D"), null);
  near(M.change(s, "1W", true), 7);
});

test("range52: high, low with dates and the position inside the range", () => {
  const s = daily("2026-01-01", 300, (i) => (i === 100 ? 200 : i === 200 ? 50 : 100));
  const r = M.range52(s);
  assert.equal(r.hi, 200); assert.equal(r.hiD, "2026-04-11");
  assert.equal(r.lo, 50); assert.equal(r.loD, "2026-07-20");
  near(r.pos, ((100 - 50) / 150) * 100);
});

test("percentile: share of closes at or below the last; null when the data is too short", () => {
  const s = daily("2021-12-01", 1800, (i) => (i === 1799 ? 1e6 : i)); // last close is the highest
  near(M.percentile(s, 5), 100);
  const mid = daily("2025-01-01", 400, (i) => i % 100); // last = 99 (399 % 100 = 99), the max of the cycle
  near(M.percentile(mid, 1), 100);
  assert.equal(M.percentile(daily("2026-10-01", 60, (i) => i), 5), null);
  const flip = daily("2025-12-21", 366, (i) => 366 - i); // falling: the last close is the lowest
  assert.ok(M.percentile(flip, 1) < 1);
});

test("realizedVol: zero for a flat series, annualized stdev of log returns otherwise", () => {
  assert.equal(M.realizedVol(daily("2026-01-01", 30, () => 100), 20), 0);
  // alternating +1% / -1% moves: stdev of the log returns is about 1% -> about 0.159 annualized
  let p = 100; const s = daily("2026-01-01", 30, (i) => (p *= i % 2 ? 0.99 : 1.01));
  const v = M.realizedVol(s, 20);
  assert.ok(v > 0.15 && v < 0.17, String(v));
  assert.equal(M.realizedVol(daily("2026-01-01", 10, (i) => i + 1), 20), null);
});

test("median skips missing values", () => {
  assert.equal(M.median([1, null, 3, 2]), 2);
  assert.equal(M.median([1, 2, 3, 4]), 2.5);
  assert.equal(M.median([null]), null);
});

test("combine matches the other leg at or before each date; slice cuts to a range", () => {
  const a = [[D("2026-12-14"), 10], [D("2026-12-15"), 12], [D("2026-12-16"), 14]];
  const b = [[D("2026-12-14"), 2], [D("2026-12-16"), 7]];
  assert.deepEqual(M.combine(a, b, (x, y) => x / y).map((p) => p[1]), [5, 6, 2]); // the 15th uses the 14th's 2
  assert.deepEqual(M.combine([[D("2026-12-30"), 1]], b, (x, y) => x / y), []);   // too far from the other leg
  const s = daily("2020-01-01", 2500, (i) => i);
  assert.equal(M.slice(s, "MAX").length, 2500);
  assert.ok(M.slice(s, "3M").length > 85 && M.slice(s, "3M").length < 95);
});

test("the universe has unique symbols and codes, and every ratio leg is in it", () => {
  assert.equal(new Set(C.SYMS).size, C.SYMS.length);
  assert.equal(new Set(C.ITEMS.map((i) => i.code)).size, C.ITEMS.length);
  for (const r of C.RATIOS) { assert.ok(C.SYMS.includes(r.a)); assert.ok(C.SYMS.includes(r.b)); }
  assert.ok(C.ITEMS.every((i) => i.unit));
});

function fakeSpark(len) {
  return async (syms, p) => {
    const out = {};
    syms.forEach((s, k) => {
      if (s === "LE=F") return; // one contract missing
      const n = p.range === "5y" ? len : 5, t0 = D("2026-12-21") - (n - 1) * 864e5;
      const base = 100 + k;
      out[s] = { timestamp: Array.from({ length: n }, (_, i) => (t0 + i * 864e5) / 1000), indicators: { quote: [{ close: Array.from({ length: n }, (_, i) => base + (len - n + i) * 0.1) }] } };
    });
    return out;
  };
}

test("backend: snapshot groups, ratios, missing symbols, 5-day refresh merges, history ranges", async () => {
  const store = {}, health = [];
  const ctx = { readJSON: (f, d) => store[f] ?? d, writeJSON: (f, v) => { store[f] = JSON.parse(JSON.stringify(v)); }, send: () => {}, prefs: () => ({}), reportHealth: (k, v) => health.push([k, v]) };
  const real = yahoo.spark;
  try {
    yahoo.spark = fakeSpark(1830);
    const api = C.create(ctx);
    assert.equal(api.snapshot().ready, false);
    await api.refresh(true);
    const s = api.snapshot();
    assert.equal(s.ready, true);
    assert.equal(s.groups.length, 6);
    const wti = s.groups[0].items[0];
    assert.equal(wti.code, "WTI"); assert.ok(wti.last > 100); assert.ok(wti.chg["1Y"] > 0 && wti.p5y > 99);
    assert.equal(s.groups.find((g) => g.id === "livestock").items.find((i) => i.sym === "LE=F").last, null);
    assert.ok(s.status.missing.includes("LE=F"));
    assert.ok(typeof s.groups[0].med1M === "number");
    assert.equal(s.ratios.length, 7);
    const crack = s.ratios.find((r) => r.id === "CRACK");
    const rb = s.groups[0].items[3].last, cl = wti.last;
    near(crack.last, rb * 42 - cl, 1e-6);
    assert.ok(s.ratios.find((r) => r.id === "CATHOG").last == null); // cattle leg missing
    assert.equal(health.at(-1)[1].level, "warn");
    // the 15-minute refresh reads 5 days and merges
    const before = api.snapshot().groups[0].items[0].points;
    yahoo.spark = async (syms, p) => { assert.equal(p.range, "5d"); return fakeSpark(1830)(syms, { range: "5d" }); };
    await api.refresh(false); // too soon: nothing
    assert.equal(api.snapshot().groups[0].items[0].points, before);
    store["cmdty-daily.json"].at = 0;
    const api2 = C.create(ctx);
    await api2.refresh(false);
    assert.equal(api2.snapshot().groups[0].items[0].points, before); // same days replaced, not duplicated
    const h = await api2.history("CL=F", "3M");
    assert.ok(h.points.length > 80 && h.points.length < 100);
    assert.match(h.points[0][0], /^\d{4}-\d{2}-\d{2}$/);
    assert.ok((await api2.history("CRACK", "5Y")).points.length > 1000);
    await assert.rejects(api2.history("NOPE", "1Y"), /unknown symbol/);
  } finally { yahoo.spark = real; }
});
