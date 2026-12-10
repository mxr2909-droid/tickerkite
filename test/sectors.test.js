const test = require("node:test");
const assert = require("node:assert");
const SX = require("../src/sectors");
const SU = require("../src/sectors-universe");
const G = require("../renderer/sectorstats");
const FU = require("../src/fintech-universe");

// ---------- the sector list ----------
test("sectors: the fourteen sectors in order, Fintech kept as it was", () => {
  assert.deepEqual(SU.SECTORS.map((s) => s.name), ["Technology", "Semiconductors", "Communication services", "Financials", "Fintech", "Real estate", "Health care",
    "Energy", "Utilities", "Materials", "Industrials", "Aerospace & defense", "Consumer discretionary", "Consumer staples"]);
  const fin = SU.byId.fintech;
  assert.deepEqual(fin.subsectors.map((s) => s.id), FU.SUBSECTORS.map((s) => s.id));
  assert.deepEqual(fin.rows.map((r) => r[0]), FU.COMPANIES.map((c) => c.sym));
  assert.deepEqual(fin.benchmarks.map((b) => b.sym), ["SPY", "XLF", "FINX", "ARKF", "IPAY"]);
  assert.equal(SU.get("nope").id, "fintech");
});

test("sectors: settings hang together", () => {
  for (const s of SU.SECTORS) {
    const ids = s.subsectors.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length, s.id);
    assert.ok(ids.length >= 4 && ids.length <= 9, `${s.id}: ${ids.length} sub-sectors`);
    assert.equal(s.benchmarks[0].sym, "SPY", s.id);
    assert.ok(s.benchmarks.some((b) => b.sym === s.etf.sym), `${s.id}: its sector ETF is a benchmark`);
    assert.ok(s.benchmarks.length >= 3, s.id);
    // one color per sub-sector, all different within the sector
    assert.equal(new Set(s.subsectors.map((x) => x.color)).size, ids.length, s.id);
    for (const x of s.subsectors) assert.match(x.color, /^#[0-9a-f]{6}$/i);
    for (const [sym, sub] of [...(s.rows || []), ...(s.addons || [])]) assert.ok(ids.includes(sub), `${s.id}: ${sym} → ${sub}`);
    if (s.kind === "gics") {
      assert.ok(ids.includes(s.fallback), s.id);
      for (const sub of Object.values(s.symSub || {})) assert.ok(ids.includes(sub), s.id);
      for (const x of s.subsectors) assert.ok(x.gics?.length, `${s.id}/${x.id} lists GICS sub-industries`);
    }
    if (s.kind !== "fintech") {
      for (const sub of [...Object.values(s.deals.sic || {}), ...Object.values(s.deals.gated || {}), s.deals.spacDefault, ...(s.deals.refine || []).map((r) => r[1])]) assert.ok(ids.includes(sub), `${s.id} deal rule → ${sub}`);
      assert.ok(s.news.themes.length >= 4 && s.news.themes.some((t) => t.core), s.id);
    }
    const syms = (s.rows || []).map((r) => r[0]);
    assert.equal(new Set(syms).size, syms.length, `${s.id}: no duplicate rows`);
  }
  for (const src of Object.values(SU.ALIAS)) new RegExp(src);
  // the carve-outs point at their parent
  assert.equal(SU.byId.semi.parent, "tech"); assert.equal(SU.byId.ad.parent, "ind");
});

// ---------- universe from Wikipedia's rows ----------
const W = (sym, sector, sub, cik, name = sym + " Inc.") => ({ sym, name, sector, sub, cik });
const ROWS = [
  W("MSFT", "Information Technology", "Systems Software", "789019"),
  W("CRM", "Information Technology", "Application Software", "1108524"),
  W("NVDA", "Information Technology", "Semiconductors", "1045810"),
  W("AMAT", "Information Technology", "Semiconductor Materials & Equipment", "6951"),
  W("AAPL", "Information Technology", "Technology Hardware, Storage & Peripherals", "320193"),
  W("XYZW", "Information Technology", "Quantum Computing", "1"),
  W("GOOGL", "Communication Services", "Interactive Media & Services", "1652044"),
  W("GOOG", "Communication Services", "Interactive Media & Services", "1652044"),
  W("NFLX", "Communication Services", "Movies & Entertainment", "1065280"),
  W("VST", "Utilities", "Electric Utilities", "1692819"),
  W("DUK", "Utilities", "Electric Utilities", "1326160"),
  W("JPM", "Financials", "Diversified Banks", "19617")
];

test("buildUniverse: a GICS sector's companies by sub-industry, unknown ones to the fallback", () => {
  const u = SX.buildUniverse(SU.byId.tech, ROWS);
  const sub = Object.fromEntries(u.companies.map((c) => [c.sym, c.sub]));
  assert.equal(sub.MSFT, "infra"); assert.equal(sub.CRM, "apps"); assert.equal(sub.NVDA, "semi"); assert.equal(sub.AMAT, "semi"); assert.equal(sub.AAPL, "hw");
  assert.equal(sub.XYZW, "apps"); // not listed anywhere: the fallback, and reported
  assert.deepEqual(u.unmapped, ["Quantum Computing"]);
  assert.ok(!("JPM" in sub) && !("GOOGL" in sub));
  // add-ons follow the S&P 500 names
  assert.deepEqual(u.companies.filter((c) => c.src === "addon").map((c) => c.sym), SU.byId.tech.addons.map((a) => a[0]));
  assert.equal(u.companies.find((c) => c.sym === "SNOW").sub, "infra");
});

test("buildUniverse: one share class per company, symbol overrides, add-ons not doubled", () => {
  const c = SX.buildUniverse(SU.byId.comm, ROWS);
  assert.deepEqual(c.companies.filter((x) => x.src === "sp500").map((x) => x.sym), ["GOOGL", "NFLX"]);
  assert.deepEqual(c.dupes, ["GOOG"]);
  const u = SX.buildUniverse(SU.byId.util, ROWS);
  assert.equal(u.companies.find((x) => x.sym === "VST").sub, "ipp"); // GICS says electric; symSub moves it
  assert.equal(u.companies.find((x) => x.sym === "DUK").sub, "elec");
  // an add-on that joined the S&P 500 is listed once, under its GICS sub-industry
  const t = SX.buildUniverse(SU.byId.tech, [...ROWS, W("SNOW", "Information Technology", "Application Software", "1640147")]);
  assert.equal(t.companies.filter((x) => x.sym === "SNOW").length, 1);
  assert.equal(t.companies.find((x) => x.sym === "SNOW").src, "sp500");
});

test("buildUniverse: curated and Fintech sectors are their fixed lists", () => {
  const s = SX.buildUniverse(SU.byId.semi, ROWS);
  assert.equal(s.companies.length, SU.byId.semi.rows.length);
  assert.equal(s.companies.find((c) => c.sym === "TSM").sub, "fab");
  assert.equal(SX.buildUniverse(SU.byId.ad).companies.find((c) => c.sym === "KTOS").sub, "new");
  assert.equal(SX.buildUniverse(SU.byId.fintech).companies.length, FU.COMPANIES.length);
});

test("snapshot: a sector's own sub-sectors, benchmarks and id", () => {
  const uni = { id: "util", subsectors: SU.byId.util.subsectors, benchmarks: SU.byId.util.benchmarks, companies: [{ sym: "DUK", sub: "elec", name: "Duke" }, { sym: "VST", sub: "ipp", name: "Vistra" }], unmapped: [] };
  const C = { dates: [20260107, 20260108], closes: { SPY: [400, 404], XLU: [80, 81], DUK: [120, 121.2] }, caps: { DUK: { name: "Duke Energy", cap: 90e9, price: 120, d1: 0 } } };
  const s = SX.snapshot(C, {}, uni);
  assert.equal(s.id, "util");
  assert.deepEqual(s.benchmarks.map((b) => b.sym), ["SPY", "XLU"]);
  assert.deepEqual(s.companies.map((c) => c.sym), ["DUK"]);
  assert.equal(s.companies[0].cap, 90.9e9);
  assert.deepEqual(s.missing, ["VST"]);
  assert.deepEqual(SX.symbolsOf(uni), ["SPY", "XLU", "RSPU", "NLR", "ICLN", "DUK", "VST"]);
});

// ---------- the generic stats with a sector's sub-sectors ----------
test("dealStats and subStats use the sector's own sub-sectors", () => {
  const subs = SU.byId.energy.subsectors;
  const st = G.dealStats([{ sub: "mid", date: "2026-11-01", value: 1e9 }, { sub: "ep", date: "2026-10-02", value: null }], Date.parse("2026-11-13T12:00:00Z"), subs);
  assert.deepEqual(st.bySub.map((x) => x.id), subs.map((x) => x.id));
  assert.deepEqual(st.bySub.find((x) => x.id === "mid"), { id: "mid", n: 1, value: 1e9 });
  const snap = { subsectors: subs, companies: [{ sym: "XOM", sub: "int", cap: 500 }, { sym: "EOG", sub: "ep", cap: 70 }], dates: ["2026-01-05", "2026-01-06"], closes: { XOM: [100, 110], EOG: [50, 45] }, benchmarks: [] };
  const rows = G.subStats(snap, "1D");
  assert.deepEqual(rows.map((r) => r.id), subs.map((x) => x.id));
  assert.ok(Math.abs(rows[0].ret - 10) < 1e-9 && Math.abs(rows[1].ret + 10) < 1e-9);
  assert.equal(rows[2].ret, null);
});

// ---------- deals ----------
const co = (name, ...tickers) => ({ name, tickers });
const deal = (o) => ({ target: co("Target Co", "TGTX"), acquirers: [co("Buyer Corp", "BUYX")], sic: "9999", industry: "", type: "Merger", date: "2026-10-01", value: 1e9, ...o });
const rule = (id) => ({ word: SU.byId[id].word, ...SU.byId[id].deals });

test("sicLookup: exact codes beat ranges", () => {
  const t = { "3570-3579": "hw", 3572: "mem" };
  assert.equal(G.sicLookup(t, 3572), "mem"); assert.equal(G.sicLookup(t, 3575), "hw"); assert.equal(G.sicLookup(t, 3580), null); assert.equal(G.sicLookup(null, 1), null);
});

test("classifyDeal: universe target or buyer, then SIC codes with name refinements", () => {
  const uni = [{ sym: "XOM", sub: "int" }, { sym: "KMI", sub: "mid" }];
  assert.deepEqual(G.classifyDeal(deal({ target: co("Pioneer", "PXD"), acquirers: [co("Exxon Mobil", "XOM")] }), uni, rule("energy")), { sub: "int", why: "buyer in universe" });
  assert.deepEqual(G.classifyDeal(deal({ sic: "1311", target: co("Shale Co", "SHL") }), uni, rule("energy")), { sub: "ep", why: "SIC 1311" });
  assert.deepEqual(G.classifyDeal(deal({ sic: "1311", target: co("Permian Pipeline Partners", "PPP") }), uni, rule("energy")), { sub: "mid", why: "SIC 1311" });
  assert.equal(G.classifyDeal(deal({ sic: "2834", target: co("Pharma Co", "PHX") }), uni, rule("energy")), null);
  // a REIT goes to its property type by name
  assert.equal(G.classifyDeal(deal({ sic: "6798", target: co("Acme Apartment Communities", "AAC") }), [], rule("re")).sub, "res");
  assert.equal(G.classifyDeal(deal({ sic: "6798", target: co("Northern Office Properties", "NOP") }), [], rule("re")).sub, "office");
  assert.equal(G.classifyDeal(deal({ sic: "6798", target: co("Plain Trust", "PT") }), [], rule("re")).sub, "spec");
  // health care, staples (exact 2070 beats the food range)
  assert.equal(G.classifyDeal(deal({ sic: "3841", target: co("Stent Co", "STN") }), [], rule("hc")).sub, "dev");
  assert.equal(G.classifyDeal(deal({ sic: "2070", target: co("Oilseed Co", "OSC") }), [], rule("stap")).sub, "ag");
  assert.equal(G.classifyDeal(deal({ sic: "2060", target: co("Candy Co", "CNDY") }), [], rule("stap")).sub, "food");
});

test("classifyDeal: gated codes need a sector word; SPACs need a sector name", () => {
  // aerospace & defense: software and engineering count only with a defense word
  assert.equal(G.classifyDeal(deal({ sic: "7372", target: co("Spreadsheet Software Inc", "SSI") }), [], rule("ad")), null);
  assert.deepEqual(G.classifyDeal(deal({ sic: "7372", target: co("Tactical Defense Software Inc", "TDS") }), [], rule("ad")), { sub: "elec", why: "SIC 7372 + aerospace and defense name" });
  assert.equal(G.classifyDeal(deal({ sic: "3663", target: co("Orbital Satellite Networks", "OSN") }), [], rule("ad")).sub, "space");
  assert.equal(G.classifyDeal(deal({ sic: "3721", target: co("Autonomous Drone Systems", "ADS") }), [], rule("ad")).sub, "new");
  // semiconductors: chip equipment under the broad machinery code
  assert.equal(G.classifyDeal(deal({ sic: "3559", target: co("Wafer Etch Equipment Corp", "WEE") }), [], rule("semi")).sub, "equip");
  assert.equal(G.classifyDeal(deal({ sic: "3559", target: co("Packaging Machines Inc", "PMI") }), [], rule("semi")), null);
  assert.equal(G.classifyDeal(deal({ sic: "3674", target: co("Flash Memory Controllers", "FMC") }), [], rule("semi")).sub, "mem");
  // SPACs
  assert.equal(G.classifyDeal(deal({ type: "SPAC merger", sic: "6770", target: co("Alpha Acquisition Corp", "ALPA"), acquirers: [co("Exxon", "XOM")] }), [{ sym: "XOM", sub: "int" }], rule("energy")), null);
  assert.deepEqual(G.classifyDeal(deal({ type: "SPAC merger", sic: "6770", target: co("Clean Energy Acquisition Corp", "CEAC") }), [], rule("energy")), { sub: "ep", why: "energy SPAC" });
  assert.equal(G.classifyDeal(deal({ type: "SPAC merger", sic: "6770", target: co("Space Defense Acquisition", "SDA") }), [], rule("ad")).sub, "space");
});

// ---------- news ----------
const NOW = Date.parse("2026-11-20T15:00:00Z");
let n = 0;
const story = (title, hoursAgo = 1) => ({ id: "s" + ++n, title, summary: "", ts: NOW - hoursAgo * 3600e3, updated: NOW - hoursAgo * 3600e3 });
const opts = (id) => ({ themes: SU.byId[id].news.themes, newsRe: SU.byId[id].news.newsRe, alias: SU.ALIAS, auto: true });

test("autoAlias: legal suffixes off, ordinary words need a company context", () => {
  assert.equal(G.cleanName("Exxon Mobil Corporation"), "Exxon Mobil");
  assert.equal(G.cleanName("The Kroger Co."), "Kroger");
  assert.equal(G.cleanName("Eli Lilly and Company"), "Eli Lilly");
  const re = (name) => new RegExp(G.autoAlias(name));
  assert.ok(re("Exxon Mobil Corporation").test("Exxon raises dividend"));
  assert.ok(re("Kratos Defense & Security Solutions, Inc.").test("Kratos wins Air Force drone contract"));
  assert.ok(re("Texas Instruments Incorporated").test("Texas Instruments warns on autos"));
  assert.ok(!re("Texas Instruments Incorporated").test("Texas heat wave strains the grid"));
  assert.ok(re("Target Corporation").test("Target shares slide after earnings"));
  assert.ok(!re("Target Corporation").test("Fed Misses Its Inflation Target Again"));
  assert.ok(!re("Southern Company").test("Southern Europe braces for heat"));
  assert.equal(G.autoAlias("HP Inc."), null); // too short to search for
  assert.ok(re("KLA Corporation").test("KLA beats estimates"));
});

test("newsFilter: each sector's companies and themes", () => {
  const tech = [{ sym: "MSFT", sub: "infra", name: "Microsoft Corporation" }, { sym: "TXN", sub: "semi", name: "Texas Instruments Incorporated" }, { sym: "CRM", sub: "apps", name: "Salesforce, Inc." }];
  const got = G.newsFilter([
    story("Microsoft to spend $80 billion on AI data centers"),
    story("Texas heat wave strains the grid"),
    story("Salesforce tops estimates, raises guidance"),
    story("Ransomware attack hits hospital chain"),
    story("Oil climbs as OPEC+ extends output cuts")
  ], tech, opts("tech"));
  assert.deepEqual(got.map((s) => s.title.slice(0, 10)), ["Microsoft ", "Salesforce", "Ransomware"]);
  assert.deepEqual(got[0].tickers, ["MSFT"]); assert.ok(got[0].themes.includes("ai"));
  assert.deepEqual(got[2].tickers, []); assert.deepEqual(got[2].themes, ["cyber"]);
  const energy = G.newsFilter([story("Oil prices climb as OPEC+ extends output cuts"), story("Exxon and Chevron weigh LNG deals"), story("Microsoft to spend on AI")],
    [{ sym: "XOM", sub: "int", name: "Exxon Mobil Corporation" }, { sym: "CVX", sub: "int", name: "Chevron Corporation" }], opts("energy"));
  assert.equal(energy.length, 2);
  assert.deepEqual(energy[0].themes.sort(), ["oil", "opec"]);
  assert.deepEqual(energy[1].tickers.sort(), ["CVX", "XOM"]);
  // A&D: a non-core theme alone doesn't make a story the sector's
  const ad = G.newsFilter([story("Ukraine talks resume in Geneva"), story("Pentagon budget adds $25 billion for Golden Dome"), story("Kratos wins drone contract")],
    [{ sym: "KTOS", sub: "new", name: "Kratos Defense & Security Solutions, Inc." }], opts("ad"));
  assert.deepEqual(ad.map((s) => s.title.slice(0, 8)), ["Pentagon", "Kratos w"]);
  assert.deepEqual(ad[1].tickers, ["KTOS"]);
  const rows = G.themeCounts(ad, NOW, SU.byId.ad.news.themes);
  assert.deepEqual(rows.find((r) => r.id === "budget"), { id: "budget", name: "Defense budget", n24h: 1, n7d: 1 });
});
