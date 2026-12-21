const test = require("node:test");
const assert = require("node:assert");
const H = require("../src/hf-math");
const { pickFilings, codeFor, shortName } = require("../src/hf");

const row = (name, cusip, value, shares, extra = "") => `<ns1:infoTable><ns1:nameOfIssuer>${name}</ns1:nameOfIssuer><ns1:titleOfClass>COM</ns1:titleOfClass><ns1:cusip>${cusip}</ns1:cusip>
  <ns1:value>${value}</ns1:value><ns1:shrsOrPrnAmt><ns1:sshPrnamt>${shares}</ns1:sshPrnamt><ns1:sshPrnamtType>SH</ns1:sshPrnamtType></ns1:shrsOrPrnAmt>${extra}</ns1:infoTable>`;
const table = (...rows) => `<?xml version="1.0"?><ns1:informationTable xmlns:ns1="x">${rows.join("")}</ns1:informationTable>`;

test("parseInfoTable: namespaces, split rows summed, options and entities kept apart", () => {
  const xml = table(row("ALPHABET INC", "02079K305", 600, 3), row("ALPHABET INC", "02079K305", 400, 2), row("AT&amp;T INC", "00206R102", 100, 4),
    row("SPDR S&amp;P 500", "78462F103", 500, 1, "<ns1:putCall>Put</ns1:putCall>"));
  const r = H.parseInfoTable(xml);
  assert.equal(r.length, 3);
  assert.deepEqual(r.find((x) => x.cusip === "02079K305"), { name: "ALPHABET INC", cls: "COM", cusip: "02079K305", value: 1000, shares: 5, type: "SH", putCall: "" });
  assert.equal(r.find((x) => x.cusip === "00206R102").name, "AT&T INC");
  assert.equal(r.find((x) => x.putCall === "Put").value, 500);
  // no namespace prefix works too
  assert.equal(H.parseInfoTable(table(row("X", "123456789", 5, 1)).replace(/ns1:/g, "")).length, 1);
});

test("parseInfoTable: values reported in $ thousands are scaled up", () => {
  const xml = table(row("A", "000000001", 50, 1000), row("B", "000000002", 20, 500), row("C", "000000003", 9, 300));
  assert.equal(H.parseInfoTable(xml)[0].value, 50000); // implied price $0.05 a share: thousands
  assert.equal(H.parseInfoTable(xml, { thousands: true })[0].value, 50000);
  assert.equal(H.parseInfoTable(table(row("A", "000000001", 50000, 1000), row("B", "000000002", 20000, 500), row("C", "000000003", 9000, 300)))[0].value, 50000);
});

const R = (cusip, value, shares, o = {}) => ({ name: o.name || cusip, cls: "COM", cusip, value, shares, type: o.type || "SH", putCall: o.putCall || "" });

test("summarize and weights: long stock by issuer, share classes merged", () => {
  const rows = [R("02079K305", 600, 1), R("02079K107", 400, 1), R("594918104", 1000, 1), R("78462F103", 300, 1, { putCall: "Put" }), R("12345XAB1", 200, 1000, { type: "PRN" })];
  const s = H.summarize(rows);
  assert.deepEqual([s.total, s.stock, s.puts, s.debt, s.positions], [2500, 2000, 300, 200, 2]);
  assert.equal(s.top10, 1);
  const w = H.weights(rows);
  assert.equal(w.get("02079K"), 0.5);
  assert.equal(w.get("594918"), 0.5);
});

test("compare: new, add, trim, same, exit and turnover", () => {
  const prev = [R("AAAAAA101", 500, 100), R("BBBBBB101", 300, 100), R("CCCCCC101", 100, 100), R("DDDDDD101", 100, 100)];
  const cur = [R("AAAAAA101", 600, 150), R("BBBBBB101", 200, 50), R("CCCCCC101", 100, 100.2), R("EEEEEE101", 100, 10)];
  const c = H.compare(cur, prev);
  const st = Object.fromEntries(c.positions.map((p) => [p.issuer, p.status]));
  assert.deepEqual(st, { AAAAAA: "ADD", BBBBBB: "TRIM", CCCCCC: "SAME", EEEEEE: "NEW" });
  assert.equal(c.positions.find((p) => p.issuer === "AAAAAA").change, 0.5);
  assert.deepEqual(c.exits.map((e) => e.issuer), ["DDDDDD"]);
  // weights: prev A .5 B .3 C .1 D .1 → cur A .6 B .2 C .1 E .1: |.1|+|.1|+0+|.1|+|.1| = .4 → turnover .2
  assert.ok(Math.abs(c.turnover - 0.2) < 1e-9);
  assert.equal(H.compare(cur, null).positions[0].status, null);
  assert.equal(H.compare(cur, null).turnover, null);
});

test("overlap: identical books 1, disjoint 0, partial in between", () => {
  const a = new Map([["X", 0.5], ["Y", 0.5]]), b = new Map([["X", 0.5], ["Y", 0.5]]), c = new Map([["Z", 1]]), d = new Map([["X", 1]]);
  assert.ok(Math.abs(H.overlap(a, b) - 1) < 1e-12);
  assert.equal(H.overlap(a, c), 0);
  assert.ok(Math.abs(H.overlap(a, d) - Math.SQRT1_2) < 1e-12);
  assert.equal(H.overlap(new Map(), a), null);
});

test("basketReturns and corr: a basket and its double move together; opposite baskets anti-correlate", () => {
  const day = (i) => Date.UTC(2026, 0, 1) + i * 864e5;
  const up = [], dn = [];
  let p = 100, q = 100;
  for (let i = 0; i < 120; i++) { const r = Math.sin(i * 1.3) * 0.02; p *= 1 + r; q *= 1 - r; up.push([day(i), p]); dn.push([day(i), q]); }
  const prices = { UP: up, DN: dn };
  const a = H.basketReturns([{ sym: "UP", w: 1 }], prices), b = H.basketReturns([{ sym: "UP", w: 3 }], prices), c = H.basketReturns([{ sym: "DN", w: 1 }], prices);
  assert.equal(a.size, 119);
  assert.ok(Math.abs(H.corr(a, b) - 1) < 1e-9);
  assert.ok(H.corr(a, c) < -0.99);
  assert.equal(H.corr(new Map([...a].slice(0, 30)), b), null); // under 60 common days
  assert.equal(H.basketReturns([{ sym: "NOPE", w: 1 }], prices).size, 0);
});

test("crowd: holders counted, buyers vs sellers including exits", () => {
  const f1 = H.compare([R("AAAAAA101", 100, 10), R("BBBBBB101", 100, 10)], [R("AAAAAA101", 100, 5), R("CCCCCC101", 100, 10)]);
  const f2 = H.compare([R("AAAAAA101", 50, 5)], [R("AAAAAA101", 50, 10), R("BBBBBB101", 10, 1)]);
  const g = H.crowd([{ id: "f1", ...f1 }, { id: "f2", ...f2 }]);
  const A = g.find((x) => x.issuer === "AAAAAA"), B = g.find((x) => x.issuer === "BBBBBB"), C = g.find((x) => x.issuer === "CCCCCC");
  assert.equal(g[0].issuer, "AAAAAA");
  assert.deepEqual([A.n, A.buyers, A.sells, A.net], [2, 1, 1, 0]);
  assert.deepEqual([B.n, B.buyers, B.sells], [1, 1, 1]); // f1 new, f2 exited
  assert.deepEqual([C.n, C.sells], [0, 1]);
});

test("figiTicker: US listing, share-class slash becomes a dash, none → null", () => {
  assert.equal(H.figiTicker({ data: [{ ticker: "BRK/B", exchCode: "US", securityType: "Common Stock" }] }), "BRK-B");
  assert.equal(H.figiTicker({ data: [{ ticker: "K7X", exchCode: "GR", securityType: "Common Stock" }] }), null);
  assert.equal(H.figiTicker({ warning: "No identifier found." }), null);
});

test("matchKey and secNameMaps: EDGAR abbreviations meet SEC titles; ambiguous keys dropped", () => {
  assert.equal(H.matchKey("BANK OF AMER CORP"), H.matchKey("Bank of America Corp /DE/"));
  assert.equal(H.matchKey("Chubb Limited"), H.matchKey("Chubb Ltd"));
  const m = H.secNameMaps({ 0: { ticker: "CB", title: "Chubb Ltd", cik_str: 1 }, 1: { ticker: "BRK.B", title: "Berkshire Hathaway Inc", cik_str: 2 }, 2: { ticker: "BRK.A", title: "Berkshire Hathaway Inc", cik_str: 2 },
    3: { ticker: "AAA", title: "Same Name Inc", cik_str: 3 }, 4: { ticker: "BBB", title: "Same Name Corp", cik_str: 4 } });
  assert.equal(m.byKey.get("chubb").sym, "CB");
  assert.equal(m.byKey.get("berkshire hathaway").sym, "BRK-B");
  assert.equal(m.byKey.has("same name"), false);
  assert.equal(m.bySym.get("BRK-A"), "Berkshire Hathaway Inc");
});

test("niceName tidies EDGAR and SEC names", () => {
  assert.equal(H.niceName("BANK OF AMERICA CORP"), "Bank of America Corp");
  assert.equal(H.niceName("Bank of America Corp /DE/"), "Bank of America Corp");
  assert.equal(H.niceName("Meta Platforms, Inc."), "Meta Platforms Inc");
});

test("pickFilings: one original per period, newest first, amendments attached", () => {
  const j = { filings: { recent: {
    form: ["13F-HR/A", "13F-HR", "13F-NT", "13F-HR", "13F-HR"],
    reportDate: ["2026-09-30", "2026-09-30", "2026-06-30", "2026-06-30", "2026-03-31"],
    filingDate: ["2026-11-20", "2026-11-14", "2026-08-14", "2026-08-13", "2026-05-15"],
    accessionNumber: ["a5", "a4", "a3", "a2", "a1"]
  } } };
  const f = pickFilings(j);
  assert.deepEqual(f.map((x) => x.accn), ["a4", "a2", "a1"]);
  assert.deepEqual(f[0].amendments.map((x) => x.accn), ["a5"]);
});

test("codeFor and shortName", () => {
  assert.equal(shortName("VIKING GLOBAL INVESTORS LP"), "Viking Global Investors");
  assert.equal(shortName("BAUPOST GROUP LLC/MA"), "Baupost Group");
  assert.equal(codeFor("Viking Global Investors"), "VIK");
  assert.equal(codeFor("Third Point Partners"), "TP");
  assert.equal(codeFor("Baupost"), "BAU");
});
