const test = require("node:test");
const assert = require("node:assert");
const M = require("../src/bk-math");
const bk = require("../src/bk");

const hit = (adsh, date, items, name = "ACME CORP  (ACME)  (CIK 0000012345)", extra = {}) => ({
  _source: { adsh, file_date: date, items, display_names: [name], ciks: ["0000012345"], biz_states: ["TX"], sics: ["3711"], form: "8-K", biz_locations: ["Austin, TX"], ...extra }
});

test("parseDisplay splits name, tickers and CIK", () => {
  assert.deepEqual(M.parseDisplay("AMERICAS CARMART INC  (CRMT)  (CIK 0000799850)"), { name: "AMERICAS CARMART INC", tickers: ["CRMT"], cik: "799850" });
  assert.deepEqual(M.parseDisplay("Foo Holdings  (FOO, FOOW)  (CIK 0000000042)").tickers, ["FOO", "FOOW"]);
  assert.deepEqual(M.parseDisplay("KAVILCO INC/WA/  (CIK 0000859765)"), { name: "KAVILCO INC/WA/", tickers: [], cik: "859765" });
});

test("parseHits keeps only Item 1.03 filings, once per accession, with a filing link", () => {
  const rows = M.parseHits({ hits: { hits: [
    hit("0001-26-000001", "2026-11-24", ["1.01", "1.03", "2.04"]),
    hit("0001-26-000001", "2026-11-24", ["1.01", "1.03", "2.04"]),   // same filing through a second document
    hit("0001-26-000002", "2026-11-25", ["2.02", "9.01"])            // mentions the phrase but is not a bankruptcy
  ] } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cik, "12345");
  assert.equal(rows[0].link, "https://www.sec.gov/Archives/edgar/data/12345/000126000001/");
  assert.deepEqual(M.otherItems(rows[0].items), ["1.01", "2.04"]);
  assert.equal(M.parseHits({}).length, 0);
});

test("dedupeCompanies: one row per company per 30 days, newest first", () => {
  const r = (adsh, date, cik = "1") => ({ adsh, date, cik, name: "N" + cik, items: ["1.03"] });
  const out = M.dedupeCompanies([r("a", "2026-01-01"), r("b", "2026-01-20"), r("c", "2026-03-01"), r("d", "2026-02-02", "2")]);
  assert.deepEqual(out.map((x) => x.adsh), ["c", "d", "a"]);
  assert.equal(out.find((x) => x.adsh === "a").more, 1);
});

test("windowCount compares with the same window a year earlier; monthlyCounts buckets by month", () => {
  const rows = [{ date: "2026-12-10" }, { date: "2026-11-25" }, { date: "2025-12-12" }, { date: "2025-10-01" }];
  assert.deepEqual(M.windowCount(rows, "2026-12-20", 30), { n: 2, prev: 1 });
  assert.deepEqual(M.windowCount(rows, "2026-12-20", 90), { n: 2, prev: 2 });
  assert.deepEqual(M.monthlyCounts(rows, M.lastMonths("2026-12-20", 3)), [{ ym: "2026-10", n: 0 }, { ym: "2026-11", n: 1 }, { ym: "2026-12", n: 1 }]);
  assert.deepEqual(M.lastMonths("2026-02-10", 3), ["2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(M.monthBounds("2024-02"), ["2024-02-01", "2024-02-29"]);
});

test("parseFdic reads the failed-bank CSV: odd header bytes, quotes, two-digit years", () => {
  const csv = "Bank Name\u00a0,City\u00a0,State\u00a0,Cert\u00a0,Acquiring Institution\u00a0,Closing Date\u00a0,Fund\r\n"
    + '"United Fidelity Bank, fsb",Evansville,IN,29566,First-Citizens Bank & Trust Company,27-Nov-26,10556\r\n'
    + "Bank of Honolulu,Honolulu,HI,21029,Bank of the Orient,13-Oct-00,4645\r\n"
    + "Nano Banc,Irvine,CA,58590,Sunwest Bank,25-Sep-26,10555\r\n";
  const rows = M.parseFdic(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { name: "United Fidelity Bank, fsb", city: "Evansville", state: "IN", cert: "29566", acquirer: "First-Citizens Bank & Trust Company", date: "2026-11-27", fund: "10556" });
  assert.equal(rows[2].date, "2000-10-13");
  assert.deepEqual(M.failuresByYear(rows, 2025, 2026), [{ y: 2025, n: 0 }, { y: 2026, n: 2 }]);
  assert.deepEqual(M.parseFdic("nothing"), []);
});

test("gaugeStats: latest, one-year change, percentile; recession spans", () => {
  const s = [["2024-01-01", 1], ["2025-01-01", 2], ["2025-07-01", 3], ["2026-01-01", 4]];
  const st = M.gaugeStats(s);
  assert.equal(st.last, 4); assert.equal(st.asOf, "2026-01-01"); assert.equal(st.chg1y, 2); assert.equal(st.pct, 0.875);
  assert.equal(M.stressLabel(0.95), "EXTREME"); assert.equal(M.stressLabel(0.1), "LOW");
  assert.equal(M.gaugeStats([]), null);
  assert.deepEqual(M.recessionSpans([["2020-01-01", 0], ["2020-02-01", 1], ["2020-03-01", 1], ["2020-04-01", 0], ["2020-05-01", 1]], "2020-06-15"), [["2020-02-01", "2020-03-31"], ["2020-05-01", "2020-06-15"]]);
});

test("GAUGES lists the eight FRED series", () => {
  assert.deepEqual(M.GAUGES.map((g) => g.id), ["DRBLACBS", "DRCRELEXFACBS", "DRCCLACBS", "DRCLACBS", "CORBLACBS", "DRTSCILM", "BAMLH0A0HYM2", "BAMLH0A3HYC"]);
});

test("create builds a snapshot from fake replies, pages EDGAR, sends the contact in the User-Agent", async () => {
  const store = {}, urls = [], uas = [];
  const ctx = { readJSON: (f, d) => store[f] ?? d, writeJSON: (f, v) => { store[f] = JSON.parse(JSON.stringify(v)); }, send: () => {}, prefs: () => ({ secContact: "me@example.com" }), reportHealth: () => {} };
  const today = new Date().toISOString().slice(0, 10);
  const fdicCsv = "Bank Name\u00a0,City,State,Cert,Acquiring Institution,Closing Date,Fund\r\nA Bank,Town,TX,1,B Bank,3-Jan-" + today.slice(2, 4) + ",9\r\n";
  const fred = "observation_date,X\n2025-01-01,1.0\n2026-01-01,2.0\n";
  const fake = {
    async getJSON(url, o) {
      urls.push(url); uas.push(o?.headers?.["User-Agent"]);
      if (url.includes("efts.sec.gov")) {
        const from = /from=(\d+)/.exec(url)?.[1] || "0";
        const hits = from === "0" ? Array.from({ length: 100 }, (_, i) => hit(`x-${i}`, today, ["2.02"], "NOISE (N)  (CIK 0000000009)")) : [hit("0009-26-000001", today, ["1.03", "2.04"])];
        return { hits: { total: { value: 101 }, hits } };
      }
      return { sic: "3711", sicDescription: "Motor Vehicles & Passenger Car Bodies" };
    },
    async getText(url) { urls.push(url); if (url.includes("fredgraph")) return fred; throw Object.assign(new Error("HTTP 404"), { status: 404 }); },
    async request(url) { urls.push(url); return { arrayBuffer: async () => Buffer.from(fdicCsv, "utf8") }; }
  };
  const api = bk.create(ctx, { http: fake, noWait: true });
  await api.build(true);
  const s = api.snapshot();
  assert.ok(s.ready);
  assert.ok(urls.some((u) => /from=100/.test(u)), "second page requested");
  assert.ok(uas.every((u) => /me@example\.com/.test(u)));
  assert.equal(s.filings.list.length, 1);
  assert.equal(s.filings.list[0].industry, "Motor Vehicles & Passenger Car Bodies");
  assert.deepEqual(s.filings.list[0].items, ["2.04"]);
  assert.equal(s.filings.tiles.d30.n, 1);
  assert.equal(s.filings.monthly.at(-1).n, 1);
  assert.equal(s.banks.latest.length, 1);
  assert.equal(s.stress.rows[0].last, 2);
  assert.equal(api.series("DRBLACBS").points.length, 2);
  assert.ok(store["bk-months.json"] && store["bk-fdic.json"] && store["bk-fred.json"]);
});

test("the FDIC list's odd dash is repaired", () => {
  const r = M.parseFdic("Bank Name,City,State,Cert,Acquiring Institution,Closing Date,Fund\nSilicon Valley Bank,Santa Clara,CA,24735,First\uFFFDCitizens Bank & Trust Company,10-Mar-23,10539\n");
  assert.equal(r[0].acquirer, "First–Citizens Bank & Trust Company");
});
