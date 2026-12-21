// Credit page: the default name list. `rx` matches the DTCC "UPI Underlier Name"; `isin` lists US ISIN issuer prefixes
// (country + 6-character CUSIP issuer code) so prints that name only the reference bond still land on the right company.
const GROUPS = [
  { id: "ix", title: "INDEXES", items: [
    { id: "IG", name: "CDX NA IG", ticker: "LQD", kind: "ix", R: 0.4 },
    { id: "HY", name: "CDX NA HY", ticker: "HYG", kind: "ix", R: 0.3 }] },
  { id: "ai", title: "BIG TECH / AI SPEND", items: [
    { id: "ORCL", name: "Oracle", ticker: "ORCL", rx: /^ORACLE CORP/i, isin: ["US68389X"] },
    { id: "NVDA", name: "Nvidia", ticker: "NVDA", rx: /^NVIDIA/i, isin: ["US67066G"] },
    { id: "AVGO", name: "Broadcom", ticker: "AVGO", rx: /^BROADCOM/i, isin: ["US11135F"] },
    { id: "META", name: "Meta", ticker: "META", rx: /^(META PLATFORMS|FACEBOOK)/i, isin: ["US30303M"] },
    { id: "GOOGL", name: "Alphabet", ticker: "GOOGL", rx: /^(ALPHABET|GOOGLE)/i, isin: ["US02079K"] },
    { id: "AMZN", name: "Amazon", ticker: "AMZN", rx: /^AMAZON\.?COM/i, isin: ["US023135"] },
    { id: "MSFT", name: "Microsoft", ticker: "MSFT", rx: /^MICROSOFT/i, isin: ["US594918"] },
    { id: "CRWV", name: "CoreWeave", ticker: "CRWV", rx: /^COREWEAVE/i, isin: ["US21873S"] }] },
  { id: "cons", title: "CONSUMER AND HOUSING", items: [
    { id: "F", name: "Ford Motor", ticker: "F", rx: /^FORD MOTOR CO(?!.*CREDIT)/i, isin: ["US345370"] },
    { id: "LEN", name: "Lennar", ticker: "LEN", rx: /^LENNAR/i, isin: ["US526057"] }] },
  { id: "fin", title: "FINANCIALS", items: [
    { id: "JPM", name: "JPMorgan Chase", ticker: "JPM", rx: /^JPMORGAN CHASE/i, isin: ["US46625H", "US46647P"] },
    { id: "BAC", name: "Bank of America", ticker: "BAC", rx: /^BANK OF AMERICA/i, isin: ["US06051G"] },
    { id: "GS", name: "Goldman Sachs", ticker: "GS", rx: /GOLDMAN SACHS/i, isin: ["US38141G"] }] },
  { id: "sov", title: "SOVEREIGN / EM", items: [
    { id: "MEX", name: "Mexico", ticker: "", rx: /^(UNITED MEXICAN STATES|MEXICO)\b/i, isin: ["US91086Q"] },
    { id: "BRA", name: "Brazil", ticker: "", rx: /^(FEDERATIVE REPUBLIC OF )?BRAZIL$/i, isin: ["US105756"] }] }
];
const DEFAULTS = GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.id })));
const SN_DEFAULTS = DEFAULTS.filter((d) => d.kind !== "ix");

/** (underlier name, underlier id) → { id, label } for a default single name, else null. */
function resolver(under, id) {
  const iss = /^(US|CA)[0-9A-Z]{9}\d$/.test(id || "") ? id.slice(0, 8) : null;
  for (const d of SN_DEFAULTS) {
    if (d.rx.test(under || "") || (iss && d.isin.includes(iss))) return { id: d.id, label: d.name };
  }
  return null;
}

module.exports = { GROUPS, DEFAULTS, resolver };
