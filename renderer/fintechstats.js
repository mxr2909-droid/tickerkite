/* Fintech arithmetic: the Sectors page's generic math (renderer/sectorstats.js) with Fintech's own rules filled in —
   the deal classifier (SEC industry codes and fintech words), the headline filter and its themes. Kept as its own
   module so the Fintech deep dive behaves exactly as the old Fintech page did, and for anything that still imports it.
   In the app it is window.TkFintechStats (load ../src/fintech-universe.js and sectorstats.js first); under Node it is
   module.exports. */
(() => {
  const NODE = typeof module === "object" && !!module.exports;
  const U = NODE ? require("../src/fintech-universe") : window.TkFintechUniverse;
  const G = NODE ? require("./sectorstats") : window.TkSectorStats;

  // ---------- M&A ----------
  // A fintech word in a company's name (or its SEC industry title). Tells a payments or banking-software company apart
  // from the other software firms, banks and insurers, and a fintech SPAC from the rest.
  const FINTECH_RE = /\b(?:fin-?tech\w*|financial technolog\w*|insur-?tech\w*|wealth-?tech\w*|neo-?bank\w*|(?:digital|online|mobile|challenger) bank\w*|pay\w*|\w+pay|bnpl|lend\w*|crypto\w*|bitcoin|blockchain|digital assets?|stablecoins?|tokeni[sz]\w*|remit\w*|money transfer|robo-?advis\w*|brokerage|trading platform)\b/i;
  const CRYPTO_RE = /crypto|bitcoin|blockchain|digital asset|stablecoin/i;
  // SEC industry codes that are fintech on their own, and those that are only with a fintech name
  const SIC_SUB = { 6099: "pay", 6141: "lend", 6153: "lend", 6159: "lend", 6162: "lend", 6163: "lend", 6211: "brok", 6282: "brok", 6200: "infra", 6231: "infra" };
  const SIC_GATED = { 7374: "pay", 7371: "soft", 7372: "soft", 7373: "soft", 6331: "ins", 6411: "ins", 6021: "bank", 6022: "bank", 6035: "bank", 6036: "bank" };
  // a fintech SPAC's sub-sector, from the words in its name (first match; financial software otherwise)
  const NAME_SUB = [[/insur/i, "ins"], [/bank/i, "bank"], [/lend|loan|credit|bnpl|pay later/i, "lend"], [/broker|wealth|robo|invest|trading/i, "brok"], [/exchange|clearing|market data/i, "infra"], [/pay|remit|money transfer/i, "pay"]];

  const RULE = {
    word: "fintech", spacRe: FINTECH_RE, pre: [[CRYPTO_RE, "cryp", "crypto name"]], sic: SIC_SUB, gated: SIC_GATED, gateRe: FINTECH_RE,
    spacSub: NAME_SUB, spacDefault: "soft"
  };
  /** Is this M&A deal (src/mna.js) a fintech deal? { sub, why } or null. `universe` is [{ sym, sub }] (the
   *  snapshot's companies; the full list by default). In order: SPAC mergers are left out unless the SPAC has a fintech
   *  name; a target or buyer on the fintech list; a crypto name; the target's SEC industry code (some only with a
   *  fintech name). */
  const fintechDeal = (deal, universe) => G.classifyDeal(deal, universe || U.COMPANIES, RULE);
  const dealStats = (deals, now = Date.now()) => G.dealStats(deals, now, U.SUBSECTORS);

  // ---------- news ----------
  // core themes are fintech on their own; the others (AI, deals) tag a story only once it is fintech for another reason
  const THEMES = [
    { id: "stable", name: "Stablecoins", core: true, re: /\b(?:stablecoins?|USDC|tether|USDT|GENIUS Act)\b/i },
    { id: "crypto", name: "Crypto", core: true, re: /\b(?:crypto\w*|bitcoin|ether(?:eum)?|blockchain|digital assets?|tokeni[sz]\w*|DeFi)\b/i },
    { id: "bnpl", name: "BNPL & consumer credit", core: true, re: /\b(?:BNPL|buy now,? pay later|consumer credit|credit cards?|personal loans?|subprime|delinquenc\w*|charge-?offs?)\b/i },
    { id: "pay", name: "Payments", core: true, re: /\b(?:payments? (?:company|companies|firm|giant|network|networks|processor|processing|platform|app|startup|volume)|digital payments?|card networks?|interchange|swipe fees?|real-time payments|FedNow|stripe|adyen|zelle|apple pay)\b/i },
    { id: "bank", name: "Digital banks", core: true, re: /\b(?:neo-?banks?|digital banks?|online banks?|challenger banks?|fintech (?:bank|charter)|bank charters?|Revolut|Monzo|Varo)\b/i },
    { id: "reg", name: "Open banking & regulation", core: true, re: /\b(?:CFPB|Consumer Financial Protection|GENIUS Act|CLARITY Act|open banking|(?:section|rule) 1033|1033 rule|fintech charter|market structure bill)\b/i },
    { id: "ai", name: "AI in finance", core: false, re: /\b(?:AI|artificial intelligence|machine learning|agentic|chatbots?|LLMs?)\b/ },
    { id: "deals", name: "IPOs & deals", core: false, re: /\b(?:IPOs?|initial public offering|go(?:es|ing)? public|listing|debut\w*|mergers?|acquisitions?|acquires?|acquired|takeover|buyout|to buy|funding round|raises \$)\b/i }
  ];
  // words that make a story fintech news by themselves, beyond the themes and the companies
  const NEWS_RE = /\b(?:fin-?tech\w*|insur-?tech\w*|wealth-?tech\w*|robo-?advis\w*|neobrokers?|payments? (?:company|firm|giant|startup))\b/i;
  // the hand-written aliases in src/fintech-universe.js, used for any list of fintech symbols
  const NEWS = { themes: THEMES, newsRe: NEWS_RE, alias: Object.fromEntries(U.COMPANIES.map((c) => [c.sym, c.alias])), auto: false };
  /** Fintech companies a text names, by $TICKER, "(NASDAQ: TICKER)" or company name. */
  const tickersIn = (text, universe) => G.tickersIn(text, universe || U.COMPANIES, NEWS);
  /** The stories that are fintech news, each copied with `tickers` and `themes`. A story counts when it names a company
   *  on the list, touches a core theme or uses a fintech word. */
  const newsFilter = (stories, universe) => G.newsFilter(stories, universe || U.COMPANIES, NEWS);
  const themesOf = (text) => G.themesOf(text, THEMES);
  const themeCounts = (stories, now = Date.now()) => G.themeCounts(stories, now, THEMES);
  /** Sub-sector stats; a snapshot without its own sub-sector list uses Fintech's. */
  const subStats = (snap, period, R) => G.subStats(snap?.subsectors?.length ? snap : { ...snap, subsectors: U.SUBSECTORS }, period, R || G.companyReturns(snap));

  const api = { ...G, FINTECH_RE, CRYPTO_RE, NEWS_RE, THEMES, SIC_SUB, SIC_GATED, RULE, NEWS, subStats, fintechDeal, dealStats, themesOf, tickersIn, newsFilter, themeCounts };
  if (NODE) module.exports = api; else window.TkFintechStats = api;
})();
