const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const M = require("../src/credit-math");
const C = require("../src/credit");
const N = require("../src/credit-names");

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

test("unzipFirst: reads the single entry of a real zip fixture", () => {
  const buf = fs.readFileSync(path.join(__dirname, "fixtures", "credit-tiny.zip"));
  const text = M.unzipFirst(buf).toString("utf8");
  assert.equal(text, 'a,b\n1,"x,y"\n');
  assert.throws(() => M.unzipFirst(Buffer.from("not a zip at all, definitely not")), /not a zip/);
});

test("parseCsv: quotes, embedded commas, CRLF", () => {
  const rows = M.parseCsv('A,B,C\r\n1,"x,y",3\r\n"q""r",,\r\n');
  assert.deepEqual(rows, [{ A: "1", B: "x,y", C: "3" }, { A: 'q"r', B: "", C: "" }]);
});

const row = (o) => ({ "Action type": "NEWT", "Package indicator": "FALSE", "Execution Timestamp": "2026-12-18T15:00:00Z", "Effective Date": "2026-12-19", "Expiration Date": "2031-12-20", "UPI FISN": "NA/CDS Corp SN Sr", "UPI Underlier Name": "ORACLE CORPORATION", "Underlier ID-Leg 1": "", "Spread-Leg 1": "", "Spread notation-Leg 1": "", "Fixed rate-Leg 1": "0.01", "Other payment amount": "", "Other payment type": "", "Notional amount-Leg 1": "5,000,000+", "Index factor": "", ...o });

test("classifyRow: keeps quoted 5Y single-name prints, skips corrections, packages, other maturities", () => {
  const ok = M.classifyRow(row({ "Spread-Leg 1": "0.0134", "Spread notation-Leg 1": "3" }), "sec", N.resolver);
  assert.equal(ok.kind, "sn"); assert.equal(ok.key, "ORCL"); near(ok.bp, 134);
  assert.equal(M.classifyRow(row({ "Spread-Leg 1": "650", "Spread notation-Leg 1": "4" }), "sec", N.resolver).bp, 650);
  assert.equal(M.classifyRow(row({ "Action type": "CORR", "Spread-Leg 1": "0.0134", "Spread notation-Leg 1": "3" }), "sec", N.resolver), null);
  assert.equal(M.classifyRow(row({ "Package indicator": "TRUE", "Spread-Leg 1": "0.0134", "Spread notation-Leg 1": "3" }), "sec", N.resolver), null);
  assert.equal(M.classifyRow(row({ "Expiration Date": "2030-12-20", "Spread-Leg 1": "0.0134", "Spread notation-Leg 1": "3" }), "sec", N.resolver), null);
  assert.equal(M.classifyRow(row({ "UPI FISN": "NA/CDS Corp SN Sub", "Spread-Leg 1": "0.0134", "Spread notation-Leg 1": "3" }), "sec", N.resolver), null);
  assert.equal(M.classifyRow(row({ "Spread-Leg 1": "1.3", "Spread notation-Leg 1": "4" }), "sec", N.resolver), null, "implausible bp values are dropped");
});

test("classifyRow: upfront-only prints need an exact notional; capped ones are skipped; both sides of the coupon are kept", () => {
  const capped = M.classifyRow(row({ "Other payment amount": "483115", "Other payment type": "UFRO" }), "sec", N.resolver);
  assert.equal(capped, null);
  const c = M.classifyRow(row({ "Other payment amount": "362768.23", "Other payment type": "UFRO", "Notional amount-Leg 1": "3,000,000" }), "sec", N.resolver);
  assert.ok(c.cand && c.cand[0] > 300 && c.cand[0] < 500, `wide candidate ${c.cand?.[0]}`);
  assert.equal(c.cand[1], null, "a 12% upfront cannot be on the tight side of a 1% coupon");
  const m = M.classifyRow(row({ "Other payment amount": "50000", "Other payment type": "UFRO", "Notional amount-Leg 1": "5,000,000" }), "sec", N.resolver);
  assert.ok(m.cand[1] != null && m.cand[1] < 100 && m.cand[0] > 100);
});

test("classifyRow: indexes. IG spread in decimal; HY quoted as a price (either notation) becomes a spread", () => {
  const ix = (o) => row({ "UPI FISN": "NA/CDS Corp Idx", "UPI Underlier Name": "CDX.NA.IG", "Index factor": "1", ...o });
  near(M.classifyRow(ix({ "Spread-Leg 1": "0.005802", "Spread notation-Leg 1": "3" }), "cftc").bp, 58.02, 0.05);
  const hy1 = M.classifyRow(ix({ "UPI Underlier Name": "CDX.NA.HY", "Fixed rate-Leg 1": "0.05", "Spread-Leg 1": "105.5", "Spread notation-Leg 1": "1" }), "cftc");
  const hy3 = M.classifyRow(ix({ "UPI Underlier Name": "CDX.NA.HY", "Fixed rate-Leg 1": "0.05", "Spread-Leg 1": "0.01055", "Spread notation-Leg 1": "3" }), "cftc");
  assert.ok(hy1.bp > 300 && hy1.bp < 420, `HY ${hy1.bp}`);
  near(hy1.bp, hy3.bp, 0.2);
  assert.equal(hy1.key, "HY");
  assert.equal(M.classifyRow(ix({ "Index factor": "0.98", "Spread-Leg 1": "0.0058", "Spread notation-Leg 1": "3" }), "cftc"), null);
  assert.equal(M.classifyRow(ix({ "UPI Underlier Name": "CDX.EM", "Spread-Leg 1": "0.0058", "Spread notation-Leg 1": "3" }), "cftc"), null);
});

test("fiveYearMaturity: rolls on Mar 20 and Sep 20", () => {
  assert.equal(M.fiveYearMaturity("2026-12-18"), "2031-12-20");
  assert.equal(M.fiveYearMaturity("2027-01-15"), "2031-12-20");
  assert.equal(M.fiveYearMaturity("2027-03-19"), "2031-12-20");
  assert.equal(M.fiveYearMaturity("2027-03-20"), "2032-06-20");
  assert.equal(M.fiveYearMaturity("2027-09-19"), "2032-06-20");
  assert.equal(M.fiveYearMaturity("2027-09-20"), "2032-12-20");
  assert.equal(M.fiveYearMaturity("2026-09-19"), "2031-06-20");
  assert.ok(M.is5Y("2026-12-18", "2031-12-20")); assert.ok(!M.is5Y("2026-12-18", "2031-06-20"));
});

test("upfrontToSpread: zero upfront gives the coupon, positive is wider, negative tighter, and it round-trips", () => {
  near(M.upfrontToSpread(0, 0.01) * 1e4, 100, 1e-6);
  near(M.upfrontToSpread(0, 0.05) * 1e4, 500, 1e-6);
  const w = M.upfrontToSpread(0.03, 0.01) * 1e4, t = M.upfrontToSpread(-0.01, 0.01) * 1e4;
  assert.ok(w > 100 && t < 100 && t > 0);
  // round trip: a 300bp par spread's upfront at a 100bp coupon is 2·A(λ)
  const lam = 0.03 / 0.6, up = 0.02 * M.riskyAnnuity(lam);
  near(M.upfrontToSpread(up, 0.01) * 1e4, 300, 0.01);
  assert.ok(M.priceToSpreadBp(105.5, 0.05, 0.3) < 500 && M.priceToSpreadBp(95, 0.05, 0.3) > 500);
});

test("accruedFrac: Act/360 from the previous IMM date", () => {
  assert.equal(M.prevImm("2026-12-19"), "2026-09-20");
  near(M.accruedFrac(0.05, "2026-12-19"), 0.05 * 90 / 360, 1e-9);
  assert.equal(M.prevImm("2027-01-05"), "2026-12-20");
});

test("dailyLevel: median, with prints more than 3x from the median dropped", () => {
  assert.equal(M.median([3, 1, 2]), 2); assert.equal(M.median([1, 2, 3, 4]), 2.5); assert.equal(M.median([]), null);
  assert.deepEqual(M.dropOutliers([58, 59, 60, 61, 300, 5]), [58, 59, 60, 61]);
  assert.deepEqual(M.dailyLevel([58, 59, 60, 61, 300, 5]), { bp: 59.5, n: 4 });
  assert.equal(M.dailyLevel([]), null);
});

test("resolveSeries: upfront-only prints take the side of the coupon that fits the quoted prints across the whole series", () => {
  const s = M.resolveSeries([
    { date: "2026-12-01", p: [130], u: [] },
    { date: "2026-12-02", p: [], u: [[135, 76, 0.01]] },
    { date: "2026-12-03", p: [], u: [[138, 72, 0.01]] }
  ]);
  assert.deepEqual(s.map((x) => x.bp), [130, 135, 138]);
  assert.equal(s[1].conv, true); assert.equal(s[0].conv, false);
  // a lone mis-keyed quoted print (20bp on a ~1200bp name) must not flip the upfront prints to the tight side
  const w = M.resolveSeries([
    { date: "2026-12-08", p: [], u: [[1183, 92, 0.05]] },
    { date: "2026-12-10", p: [20.5], u: [[1251, 64, 0.05]] },
    { date: "2026-12-11", p: [], u: [[1251, 65, 0.05]] }
  ]);
  assert.deepEqual(w.map((x) => x.bp), [1183, 1251, 1251]);
  // one odd wide print must not move a ~55bp bank onto the wide side for months; later quoted prints keep it tight
  const bank = [{ date: "d00", p: [55.5, 55.5, 55.5], u: [] }, { date: "d01", p: [], u: [[150, 54, 0.01]] }, { date: "d02", p: [499], u: [] }];
  for (let i = 3; i < 40; i++) bank.push({ date: `d${String(i).padStart(2, "0")}`, p: [], u: [[152 + (i % 3), 53 + (i % 3), 0.01]] });
  bank.push({ date: "d40", p: [52.5], u: [] }, { date: "d41", p: [], u: [[153, 51, 0.01]] }, { date: "d42", p: [50.5], u: [] });
  const bs = M.resolveSeries(bank);
  assert.ok(bs.every((x) => x.bp < 60), `bank stays tight: ${bs.map((x) => x.bp).join(",")}`);
  assert.ok(!bs.some((x) => x.date === "d02"), "the lone 499 print is dropped");
  // a real, sustained widening is followed, not skipped
  const jump = M.resolveSeries([{ date: "a", p: [100, 100, 100], u: [] }, ...["b", "c", "d", "e"].map((d) => ({ date: d, p: [300], u: [] }))]);
  assert.deepEqual(jump.map((x) => x.bp), [100, 300, 300, 300, 300]);
  // three agreeing quoted prints still move the level
  assert.deepEqual(M.resolveSeries([{ date: "a", p: [100], u: [] }, { date: "b", p: [400, 410, 405], u: [] }]).map((x) => x.bp), [100, 405]);
});

test("percentile and seriesStats", () => {
  near(M.percentile([1, 2, 3, 4], 3), 0.625); assert.equal(M.percentile([], 1), null);
  const s = [["2025-12-01", 100], ["2026-06-30", 90], ["2026-11-18", 70], ["2026-12-10", 60], ["2026-12-17", 50], ["2026-12-18", 58]];
  const st = M.seriesStats(s, "2026-12-21");
  assert.equal(st.last, 58); assert.equal(st.chg["1D"], 8); assert.equal(st.chg["1W"], -2); assert.equal(st.chg["1M"], -12);
  assert.equal(st.chg.YTD, -42, "against the last observation of the prior year");
  assert.equal(M.seriesStats([["2026-12-01", 5], ["2026-12-18", 6]], "2026-12-21").chg["1Y"], null, "no observation a year back");
  assert.equal(st.hi.v, 90); assert.equal(st.lo.v, 50); assert.equal(st.stale, false);
  assert.equal(M.seriesStats(s, "2027-01-20").stale, true);
  assert.equal(M.shiftMonths("2026-03-31", -1), "2026-02-28");
  assert.ok(/Tighter|Wider/.test(M.plainLine(st)));
});

test("defaultProb: 1 − exp(−s/(1−R)·5)", () => {
  near(M.defaultProb(100, 0.4), 1 - Math.exp(-0.01 / 0.6 * 5), 1e-12);
  near(M.defaultProb(500, 0.3), 1 - Math.exp(-0.05 / 0.7 * 5), 1e-12);
  assert.equal(M.defaultProb(0), 0);
});

test("FRED parsing: percent CSV → basis points, '.' rows skipped; data-table page fallback", () => {
  const csv = "observation_date,BAMLC0A0CM\n2026-12-15,0.98\n2026-12-16,.\n2026-12-17,0.99\n";
  assert.deepEqual(C.parseBondCsv(csv), [["2026-12-15", 98], ["2026-12-17", 99]]);
  const html = `<tr><th scope="row" class="pe-5">2026-12-15</th><td class="pe-5">0.61</td></tr><tr><th scope="row" class="pe-5">2026-12-16</th><td class="pe-5">   .</td></tr><tr><th scope="row" class="pe-5">2026-12-17</th><td class="pe-5">0.62</td></tr>`;
  assert.deepEqual(C.parseBondTable(html), [["2026-12-15", 61], ["2026-12-17", 62]]);
});

test("name resolver maps by name and by US ISIN issuer; reduceDay groups prints", () => {
  assert.equal(N.resolver("ORACLE CORPORATION", "").id, "ORCL");
  assert.equal(N.resolver("SR NT 144A", "US68389XBD72").id, "ORCL");
  assert.equal(N.resolver("FORD MOTOR CREDIT COMPANY LLC", ""), null);
  assert.equal(M.isinIssuer("US156700BD72"), "US156700");
  const d = M.reduceDay([row({ "Spread-Leg 1": "0.0134", "Spread notation-Leg 1": "3" }), row({ "Spread-Leg 1": "0.0140", "Spread notation-Leg 1": "3" }), row({ "UPI Underlier Name": "SOME CORP", "Spread-Leg 1": "0.02", "Spread notation-Leg 1": "3" })], "2026-12-18", "sec", N.resolver);
  assert.deepEqual(d.sn.ORCL.p, [134, 140]);
  assert.equal(d.sn["N:SOME CORP"].n, "SOME CORP");
});
