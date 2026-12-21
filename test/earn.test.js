const test = require("node:test");
const assert = require("node:assert");
const E = require("../src/earn-math");

test("money parses Nasdaq's dollar strings", () => {
  assert.equal(E.money("$1.23"), 1.23);
  assert.equal(E.money("($0.45)"), -0.45);
  assert.equal(E.money("-$0.10"), -0.1);
  assert.equal(E.money("$951,166,630,000"), 951166630000);
  assert.equal(E.money("N/A"), null);
  assert.equal(E.money(""), null);
});

test("parseDay: time of day, EPS, consensus, dotted tickers", () => {
  const j = { data: { rows: [
    { symbol: "WMT", name: "Walmart Inc.", time: "time-pre-market", eps: "$0.65", epsForecast: "$0.64", noOfEsts: "13", lastYearEPS: "$0.58", fiscalQuarterEnding: "Oct/2026", marketCap: "$951,166,630,000" },
    { symbol: "BRK.B", name: "Berkshire", time: "time-after-hours", eps: "", epsForecast: "($0.10)", noOfEsts: "2" },
    { symbol: "X", time: "time-not-supplied" }
  ] } };
  const r = E.parseDay(j, "2026-11-19");
  assert.deepEqual(r[0], { sym: "WMT", name: "Walmart Inc.", date: "2026-11-19", when: "pre", eps: 0.65, est: 0.64, n: 13, yago: 0.58, qtr: "Oct/2026", cap: 951166630000 });
  assert.equal(r[1].sym, "BRK-B");
  assert.equal(r[1].when, "post");
  assert.equal(r[1].eps, null);
  assert.equal(r[1].est, -0.1);
  assert.equal(r[2].when, "");
});

test("verdict and surprise at the cent", () => {
  assert.equal(E.verdict(0.65, 0.64), "BEAT");
  assert.equal(E.verdict(0.64, 0.64), "INLINE");
  assert.equal(E.verdict(0.641, 0.644), "INLINE");
  assert.equal(E.verdict(0.6, 0.64), "MISS");
  assert.equal(E.verdict(null, 0.64), null);
  assert.ok(Math.abs(E.surprise(1.1, 1) - 0.1) < 1e-12);
  assert.ok(Math.abs(E.surprise(-0.05, -0.1) - 0.5) < 1e-12); // a smaller loss is a positive surprise
  assert.equal(E.surprise(1, 0), null);
});

test("seasonWindow: a week after the quarter end, 13 weeks long; back steps a season", () => {
  assert.deepEqual(E.seasonWindow("2026-12-21"), { quarterEnd: "2026-09-30", from: "2026-10-07", to: "2027-01-06", label: "Q3 2026" });
  assert.equal(E.seasonWindow("2026-02-10").quarterEnd, "2025-12-31");
  assert.equal(E.seasonWindow("2026-05-01").quarterEnd, "2026-03-31");
  assert.equal(E.seasonWindow("2026-08-01").quarterEnd, "2026-06-30");
  assert.equal(E.seasonWindow("2026-12-21", 1).label, "Q2 2026");
  assert.equal(E.seasonWindow("2026-02-10", 1).quarterEnd, "2025-09-30");
});

test("weekdays skips weekends", () => {
  assert.deepEqual(E.weekdays("2026-12-18", "2026-12-22"), ["2026-12-18", "2026-12-21", "2026-12-22"]);
});

test("reaction: before the open, after the close, unknown, holiday report", () => {
  const d = (s) => Date.parse(s + "T14:30:00Z");
  const c = [[d("2026-11-17"), 100], [d("2026-11-18"), 110], [d("2026-11-19"), 99], [d("2026-11-20"), 120]];
  assert.ok(Math.abs(E.reaction(c, "2026-11-18", "pre").move - 0.1) < 1e-12);      // 17 → 18
  assert.ok(Math.abs(E.reaction(c, "2026-11-18", "post").move - (99 / 110 - 1)) < 1e-12); // 18 → 19
  assert.ok(Math.abs(E.reaction(c, "2026-11-18", "").move - (99 / 100 - 1)) < 1e-12);  // 17 → 19
  assert.deepEqual(E.reaction(c, "2026-11-20", "post"), null);                         // no next day yet
  assert.equal(E.reaction(c, "2026-11-16", "pre"), null);                              // no day before
  // reported after the close on a Saturday: the next session is the reaction
  const w = [[d("2026-11-20"), 100], [d("2026-11-23"), 105]];
  assert.ok(Math.abs(E.reaction(w, "2026-11-21", "post").move - 0.05) < 1e-12);
});

const chainJson = { data: { table: { rows: [
  { expirygroup: "December 23, 2026" },
  { expirygroup: "", strike: "140.00", c_Bid: "3.00", c_Ask: "3.20", p_Bid: "2.00", p_Ask: "2.20" },
  { expirygroup: "", strike: "145.00", c_Bid: "1.00", c_Ask: "1.20", p_Bid: "5.00", p_Ask: "5.40" },
  { expirygroup: "January 15, 2027" },
  { expirygroup: "", strike: "140.00", c_Bid: "--", c_Ask: "--", c_Last: "8.00", p_Bid: "6.90", p_Ask: "7.10" }
] } } };

test("parseChain groups strikes under expiries, mid prices with last as fallback", () => {
  const ch = E.parseChain(chainJson);
  assert.deepEqual(ch.map((e) => e.expiry), ["2026-12-23", "2027-01-15"]);
  assert.ok(Math.abs(ch[0].strikes[0].call - 3.1) < 1e-12);
  assert.equal(ch[1].strikes[0].call, 8);
  assert.equal(ch[1].strikes[0].put, 7);
});

test("impliedMove: first expiry covering the report, nearest strike", () => {
  const ch = E.parseChain(chainJson);
  const a = E.impliedMove(ch, 141, "2026-12-22", "post"); // needs an expiry on or after Dec 23
  assert.equal(a.expiry, "2026-12-23");
  assert.equal(a.strike, 140);
  assert.ok(Math.abs(a.move - (3.1 + 2.1) / 141) < 1e-12);
  assert.equal(E.impliedMove(ch, 141, "2026-12-23", "post").expiry, "2027-01-15");
  assert.equal(E.impliedMove(ch, 300, "2026-12-22", "pre"), null); // no strike within 10%
  assert.equal(E.impliedMove([], 141, "2026-12-22", "pre"), null);
});

test("season: beat rate, median surprise, reactions, sectors", () => {
  const s = E.season([
    { sym: "A", sector: "Tech", eps: 1.1, est: 1, move: 0.04 },
    { sym: "B", sector: "Tech", eps: 1, est: 1, move: 0 },
    { sym: "C", sector: "Energy", eps: 0.8, est: 1, move: -0.06 },
    { sym: "D", sector: "Energy", eps: 2, est: null, move: 0.01 }
  ]);
  assert.deepEqual([s.reported, s.withEst, s.beat, s.inline, s.miss], [4, 3, 1, 1, 1]);
  assert.ok(Math.abs(s.beatRate - 1 / 3) < 1e-12);
  assert.equal(s.medSurprise, 0);
  assert.equal(s.moveBeat, 0.04);
  assert.equal(s.moveMiss, -0.06);
  assert.ok(Math.abs(s.absMove - 0.0275) < 1e-12);
  assert.deepEqual(s.sectors.map((x) => [x.sector, x.reported, x.beat]), [["Tech", 2, 1], ["Energy", 2, 0]]);
});

test("parseSurprise: newest first, percent as a share", () => {
  const r = E.parseSurprise({ data: { earningsSurpriseTable: { rows: [
    { fiscalQtrEnd: "Jul 2026", dateReported: "8/26/2026", eps: 2.22, consensusForecast: "2.09", percentageSurprise: "6.22" },
    { fiscalQtrEnd: "Oct 2026", dateReported: "11/17/2026", eps: 2.68, consensusForecast: "2.47", percentageSurprise: "8.5" }
  ] } } });
  assert.deepEqual(r.map((x) => x.date), ["2026-11-17", "2026-08-26"]);
  assert.equal(r[0].qtr, "Oct 2026");
  assert.equal(r[0].est, 2.47);
  assert.ok(Math.abs(r[0].surprise - 0.085) < 1e-12);
});
