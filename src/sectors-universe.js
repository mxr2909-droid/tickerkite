// Sectors page: which sectors there are, who is in each, their sub-sectors, benchmarks, deal rule and news rule.
// Plain data plus small helpers, no I/O: the renderer loads this file with a <script> tag (window.TkSectorsUniverse,
// after ../src/fintech-universe.js); src/sectors.js and the tests require() it.
//
// Three kinds of sector:
//  - "gics": the S&P 500 companies Wikipedia files under one GICS sector (src/multiples-math.js parseConstituents,
//    cached as multiples-universe.json), each put in a sub-sector by its GICS sub-industry (`gics` lists on each
//    sub-sector; `symSub` moves single companies; `fallback` takes a sub-industry nobody listed), plus a few
//    hand-picked non-S&P 500 names (`addons`). Two share classes of one company (GOOGL/GOOG) count once.
//  - "curated": a fixed hand-picked list (`rows`): Semiconductors and Aerospace & defense, carved out of
//    Technology and Industrials (their companies stay there too).
//  - "fintech": src/fintech-universe.js, untouched.
// Rows are [symbol (Yahoo's), sub-sector id, fallback name (Nasdaq's name replaces it)].
// `deals` is the M&A rule (renderer/sectorstats.js classifyDeal) and `news` the headline rule (newsFilter): a story is
// the sector's when it names a company on the list, touches a `core` theme or matches `newsRe`.
(function (root) {
  const NODE = typeof module === "object" && !!module.exports;
  const FU = NODE ? require("./fintech-universe") : root.TkFintechUniverse;

  // one fixed color per sub-sector by its place in the sector (Fintech's eight are the first eight, as before);
  // mid-light tones that read on both the terminal's near-black and the classic slate background
  const PALETTE = ["#5ec2f2", "#f2b34a", "#d9c27a", "#8b93ff", "#f08a3c", "#58d0c0", "#b48cf2", "#e88ac0", "#a3d977"];

  const WORDS = (s) => new RegExp(`\\b(?:${s})\\b`, "i");

  const SECTORS = [
    {
      id: "tech", code: "TECH", name: "Technology", short: "Tech", word: "tech", noun: "tech company", kind: "gics", gics: "Information Technology",
      blurb: "software, chips, hardware, networking, components and IT services",
      etf: { sym: "XLK", label: "tech (XLK)" },
      benchmarks: [["SPY", "S&P 500"], ["XLK", "Technology Select Sector SPDR"], ["RSPT", "Invesco S&P 500 Equal Weight Technology ETF"], ["IGV", "iShares Expanded Tech-Software ETF"], ["SMH", "VanEck Semiconductor ETF"]],
      subsectors: [
        { id: "apps", name: "Application software", blurb: "Software businesses run on: CRM, design, finance, ERP, analytics.", gics: ["Application Software"] },
        { id: "infra", name: "Infrastructure & security software", blurb: "Operating systems, databases, cloud platforms and cybersecurity.", gics: ["Systems Software"] },
        { id: "semi", name: "Semiconductors & equipment", blurb: "Chip makers and the tools that make chips (the Semiconductors deep dive goes further).", gics: ["Semiconductors", "Semiconductor Materials & Equipment", "Semiconductor Equipment"] },
        { id: "hw", name: "Hardware & storage", blurb: "PCs, phones, servers and storage.", gics: ["Technology Hardware, Storage & Peripherals"] },
        { id: "net", name: "Networking & communications", blurb: "Switches, routers, optical and radio equipment.", gics: ["Communications Equipment"] },
        { id: "elec", name: "Electronic components & instruments", blurb: "Connectors, sensors, test instruments, contract manufacturing and distribution.", gics: ["Electronic Components", "Electronic Equipment & Instruments", "Electronic Manufacturing Services", "Technology Distributors"] },
        { id: "svc", name: "IT services & internet infrastructure", blurb: "Consulting and outsourcing, domains and content delivery.", gics: ["IT Consulting & Other Services", "Internet Services & Infrastructure", "Data Processing & Outsourced Services"] }
      ],
      fallback: "apps",
      // large non-S&P 500 software names (Shopify and Atlassian are US-listed foreign companies)
      addons: [["SNOW", "infra", "Snowflake"], ["NET", "infra", "Cloudflare"], ["ZS", "infra", "Zscaler"], ["MDB", "infra", "MongoDB"], ["SHOP", "apps", "Shopify"], ["TEAM", "apps", "Atlassian"]],
      deals: {
        sic: { "3570-3579": "hw", 3661: "net", 3663: "net", 3669: "net", 3674: "semi", 3672: "elec", "3677-3679": "elec", "3823-3829": "elec", 7371: "apps", 7372: "apps", 7373: "infra", 7370: "svc", 7374: "svc", 7379: "svc" },
        refine: [[/semiconductor|silicon|micro ?devices|\bchips?\b/i, "semi"], [/cyber|security|cloud|database|observability/i, "infra"]],
        spacRe: WORDS("tech\\w*|software|semiconductors?|AI|artificial intelligence|cloud|cyber\\w*|data"), spacDefault: "apps"
      },
      news: {
        themes: [
          { id: "ai", name: "AI & data centers", core: true, re: /\b(?:AI (?:chips?|capex|spending|infrastructure|data cent(?:er|re)s?|models?|boom|bubble|trade)|artificial intelligence|data cent(?:er|re)s?|hyperscalers?|GPUs?|OpenAI|Anthropic|generative AI|LLMs?)\b/i },
          { id: "cloud", name: "Cloud & software", core: true, re: /\b(?:cloud (?:computing|revenue|growth|spending)|SaaS|software (?:stocks|companies|sector|sell-?off)|enterprise software)\b/i },
          { id: "cyber", name: "Cybersecurity", core: true, re: /\b(?:cyber\s?security|cyber\s?attacks?|ransomware|data breach(?:es)?|hack(?:ers|ed)?)\b/i },
          { id: "chips", name: "Chips & export controls", core: true, re: /\b(?:semiconductors?|chipmakers?|chip (?:stocks|makers?|exports?|curbs|ban|tariffs?)|export controls?|CHIPS Act)\b/i },
          { id: "devices", name: "Phones & PCs", core: false, re: /\b(?:iPhone|smartphones?|PC (?:sales|shipments|market)|laptops?)\b/i },
          { id: "reg", name: "Antitrust & regulation", core: false, re: /\b(?:antitrust|FTC|DOJ|monopoly|EU (?:fine|probe)|Digital Markets Act)\b/i }
        ],
        newsRe: /\b(?:tech (?:stocks|sector|giants?|shares|sell-?off|rally)|Big Tech|Magnificent Seven|Nasdaq 100)\b/i
      },
      universe: "The S&P 500's information-technology sector (GICS), grouped by industry, plus Snowflake, Cloudflare, Zscaler, MongoDB, Shopify and Atlassian."
    },
    {
      id: "semi", code: "SEMI", name: "Semiconductors", short: "Semis", word: "semiconductor", noun: "chip company", kind: "curated", parent: "tech",
      blurb: "designers, foundries, equipment, memory, analog and EDA",
      etf: { sym: "XLK", label: "tech (XLK)" },
      benchmarks: [["SPY", "S&P 500"], ["XLK", "Technology Select Sector SPDR"], ["SMH", "VanEck Semiconductor ETF"], ["SOXX", "iShares Semiconductor ETF"], ["XSD", "SPDR S&P Semiconductor ETF (equal-weighted)"]],
      subsectors: [
        { id: "fabless", name: "Chip designers (fabless)", blurb: "Design GPUs, CPUs, networking, RF and timing chips and have them made by foundries." },
        { id: "fab", name: "Foundries, IDMs & packaging", blurb: "Make chips for others or themselves, and assemble and test them." },
        { id: "equip", name: "Equipment & materials", blurb: "Lithography, deposition, etch, inspection and test tools, and the chemicals and materials fabs use." },
        { id: "mem", name: "Memory & storage", blurb: "DRAM, NAND flash, hard drives and storage controllers." },
        { id: "analog", name: "Analog, power & MCUs", blurb: "Analog, power management, microcontrollers and discrete chips for cars and factories." },
        { id: "eda", name: "EDA & chip IP", blurb: "Chip-design software and licensed processor designs." }
      ],
      // foreign companies listed in the US (TSM, ASML, ARM, STM, UMC as ADRs or New York shares; TSEM, NVMI, CAMT) sit
      // in their own sub-sectors: the industry can't be read without TSMC and ASML
      rows: [
        ["NVDA", "fabless", "NVIDIA"], ["AVGO", "fabless", "Broadcom"], ["AMD", "fabless", "Advanced Micro Devices"], ["QCOM", "fabless", "Qualcomm"], ["MRVL", "fabless", "Marvell Technology"],
        ["ALAB", "fabless", "Astera Labs"], ["CRDO", "fabless", "Credo Technology"], ["LSCC", "fabless", "Lattice Semiconductor"], ["RMBS", "fabless", "Rambus"], ["SITM", "fabless", "SiTime"],
        ["SLAB", "fabless", "Silicon Labs"], ["SMTC", "fabless", "Semtech"], ["CRUS", "fabless", "Cirrus Logic"], ["AMBA", "fabless", "Ambarella"], ["SWKS", "fabless", "Skyworks Solutions"],
        ["TSM", "fab", "Taiwan Semiconductor Manufacturing"], ["INTC", "fab", "Intel"], ["GFS", "fab", "GlobalFoundries"], ["UMC", "fab", "United Microelectronics"], ["TSEM", "fab", "Tower Semiconductor"], ["AMKR", "fab", "Amkor Technology"],
        ["ASML", "equip", "ASML Holding"], ["AMAT", "equip", "Applied Materials"], ["LRCX", "equip", "Lam Research"], ["KLAC", "equip", "KLA"], ["TER", "equip", "Teradyne"], ["Q", "equip", "Qnity Electronics"],
        ["ENTG", "equip", "Entegris"], ["MKSI", "equip", "MKS"], ["ONTO", "equip", "Onto Innovation"], ["NVMI", "equip", "Nova"], ["CAMT", "equip", "Camtek"], ["FORM", "equip", "FormFactor"],
        ["AEIS", "equip", "Advanced Energy Industries"], ["ACMR", "equip", "ACM Research"], ["KLIC", "equip", "Kulicke and Soffa"], ["UCTT", "equip", "Ultra Clean Holdings"], ["COHU", "equip", "Cohu"], ["ICHR", "equip", "Ichor Holdings"],
        ["MU", "mem", "Micron Technology"], ["SNDK", "mem", "Sandisk"], ["WDC", "mem", "Western Digital"], ["STX", "mem", "Seagate Technology"], ["SIMO", "mem", "Silicon Motion"],
        ["TXN", "analog", "Texas Instruments"], ["ADI", "analog", "Analog Devices"], ["NXPI", "analog", "NXP Semiconductors"], ["MCHP", "analog", "Microchip Technology"], ["ON", "analog", "ON Semiconductor"],
        ["MPWR", "analog", "Monolithic Power Systems"], ["STM", "analog", "STMicroelectronics"], ["POWI", "analog", "Power Integrations"], ["DIOD", "analog", "Diodes"], ["VSH", "analog", "Vishay Intertechnology"],
        ["AOSL", "analog", "Alpha and Omega Semiconductor"], ["WOLF", "analog", "Wolfspeed"],
        ["SNPS", "eda", "Synopsys"], ["CDNS", "eda", "Cadence Design Systems"], ["ARM", "eda", "Arm Holdings"], ["CEVA", "eda", "CEVA"]
      ],
      deals: {
        sic: { 3674: "fabless" },
        gated: { 3559: "equip", 3825: "equip", 3572: "mem", 3577: "mem", "7371-7373": "eda" },
        gateRe: /semiconductor|silicon|wafer|\bchips?\b|lithograph|photonic|foundry/i,
        refine: [[/memory|flash|dram|nand|storage/i, "mem"], [/foundr|wafer fab|packag/i, "fab"], [/equipment|lithograph|metrolog|deposition|\betch/i, "equip"], [/analog|power|mixed[- ]signal|microcontroller|discrete/i, "analog"], [/design automation|\bEDA\b/i, "eda"]],
        spacRe: /semiconductor|\bchips?\b|silicon/i, spacDefault: "fabless"
      },
      news: {
        themes: [
          { id: "ai", name: "AI chips & data centers", core: true, re: /\b(?:AI (?:chips?|accelerators?|capex|spending|infrastructure|data cent(?:er|re)s?|servers?)|GPUs?|data cent(?:er|re)s?|hyperscalers?|custom silicon|ASICs?)\b/i },
          { id: "export", name: "Export controls & China", core: true, re: /\b(?:export (?:controls?|curbs|ban|licen[cs]es?)|chip (?:curbs|ban|exports?|tariffs?)|Entity List|CHIPS Act|H20|rare earths?)\b/i },
          { id: "memory", name: "Memory pricing", core: true, re: /\b(?:HBM|DRAM|NAND|memory (?:chips?|prices?|pricing|shortage|cycle))\b/i },
          { id: "fabs", name: "Foundries & fabs", core: true, re: /\b(?:foundry|foundries|fabs?\b|wafers?|[0-9]+ ?nm\b|2nm|3nm|18A|14A|lithography|EUV|advanced packaging|CoWoS)\b/i },
          { id: "cycle", name: "Chip cycle", core: true, re: /\b(?:semiconductors?|chipmakers?|chip (?:stocks|makers?|demand|sales|shortage|glut)|Philadelphia Semiconductor|SOX index)\b/i },
          { id: "tariffs", name: "Tariffs", core: false, re: /\b(?:tariffs?|Section 232|trade war)\b/i }
        ],
        newsRe: /\b(?:semiconductors?|chipmakers?|chip (?:stocks|makers?|designers?|equipment))\b/i
      },
      universe: "A hand-picked list of US-listed chip companies, foreign listings included (TSMC, ASML, Arm, STMicro, UMC, Tower, Nova, Camtek). They also count in Technology."
    },
    {
      id: "comm", code: "COMM", name: "Communication services", short: "Comm services", word: "communication-services", noun: "media or telecom company", kind: "gics", gics: "Communication Services",
      blurb: "search and social, streaming, games, telecom, cable and media",
      etf: { sym: "XLC", label: "comm services (XLC)" },
      benchmarks: [["SPY", "S&P 500"], ["XLC", "Communication Services Select Sector SPDR"], ["RSPC", "Invesco S&P 500 Equal Weight Communication Services ETF"], ["IYZ", "iShares US Telecommunications ETF"], ["SOCL", "Global X Social Media ETF"]],
      subsectors: [
        { id: "web", name: "Search & social", blurb: "Search engines, social networks and online communities, paid for by ads.", gics: ["Interactive Media & Services"] },
        { id: "ent", name: "Streaming & entertainment", blurb: "Streaming services, studios, music, live events and sports.", gics: ["Movies & Entertainment"] },
        { id: "games", name: "Video games", blurb: "Game publishers and platforms.", gics: ["Interactive Home Entertainment"] },
        { id: "tel", name: "Telecom & wireless", blurb: "Phone, wireless and fiber carriers.", gics: ["Integrated Telecommunication Services", "Alternative Carriers", "Wireless Telecommunication Services"] },
        { id: "cable", name: "Cable & satellite", blurb: "Cable TV and broadband operators.", gics: ["Cable & Satellite"] },
        { id: "media", name: "Advertising, broadcasting & publishing", blurb: "Ad agencies and ad tech, TV networks, newspapers and books.", gics: ["Advertising", "Broadcasting", "Publishing"] }
      ],
      fallback: "media",
      addons: [["SPOT", "ent", "Spotify Technology"], ["RBLX", "games", "Roblox"], ["PINS", "web", "Pinterest"], ["SNAP", "web", "Snap"]],
      deals: {
        sic: { 4812: "tel", 4813: "tel", 4822: "tel", 4899: "tel", 4841: "cable", 4832: "media", 4833: "media", 2711: "media", 2721: "media", 2731: "media", 7311: "media", 7319: "media", 7812: "ent", 7819: "ent", 7822: "ent", 7829: "ent", 7841: "ent" },
        gated: { 7370: "web", 7372: "games", 7374: "web" }, gateRe: /\b(?:game\w*|gaming|social|media|streaming|entertainment)\b/i,
        refine: [[/\bgam(?:e|es|ing)\b/i, "games"], [/stream|studio|pictures|film|music/i, "ent"]],
        spacRe: WORDS("media|entertainment|telecom\\w*|sports|music|gaming"), spacDefault: "ent"
      },
      news: {
        themes: [
          { id: "stream", name: "Streaming", core: true, re: /\b(?:streaming|streamers?|box office|subscribers? (?:growth|losses)|cord-?cutting)\b/i },
          { id: "ads", name: "Digital ads", core: true, re: /\b(?:digital ad(?:vertising|s)?|ad (?:market|spending|revenue|sales)|advertisers?|ad tech)\b/i },
          { id: "ai", name: "AI search & models", core: false, re: /\b(?:AI|artificial intelligence|chatbots?|Gemini|Llama|AI search)\b/ },
          { id: "tel", name: "Telecom & spectrum", core: true, re: /\b(?:5G|spectrum|wireless carriers?|broadband|fiber|telecoms?)\b/i },
          { id: "media", name: "Media deals", core: false, re: /\b(?:mergers?|acquisitions?|acquires?|takeover|buyout|bid|spin-?off)\b/i },
          { id: "reg", name: "Antitrust & regulation", core: false, re: /\b(?:antitrust|FTC|DOJ|FCC|monopoly|Section 230|TikTok ban)\b/i }
        ],
        newsRe: /\b(?:Hollywood|social media (?:companies|platforms|giants?)|media (?:companies|stocks|giants?)|telecom (?:stocks|companies))\b/i
      },
      universe: "The S&P 500's communication-services sector (GICS), one share class per company, plus Spotify, Roblox, Pinterest and Snap."
    },
    {
      id: "fins", code: "FINL", name: "Financials", short: "Financials", word: "financials", noun: "financial company", kind: "gics", gics: "Financials",
      blurb: "big and regional banks, brokers, asset managers, exchanges, payments and insurance",
      etf: { sym: "XLF", label: "financials (XLF)" },
      benchmarks: [["SPY", "S&P 500"], ["XLF", "Financial Select Sector SPDR"], ["RSPF", "Invesco S&P 500 Equal Weight Financials ETF"], ["KRE", "SPDR S&P Regional Banking ETF"], ["KBE", "SPDR S&P Bank ETF"], ["KIE", "SPDR S&P Insurance ETF"]],
      subsectors: [
        { id: "big", name: "Big banks", blurb: "The largest diversified banks.", gics: ["Diversified Banks"] },
        { id: "reg", name: "Regional banks", blurb: "Regional and community banks.", gics: ["Regional Banks", "Thrifts & Mortgage Finance"] },
        { id: "ib", name: "Investment banks & brokers", blurb: "Investment banks, trading firms and retail brokers.", gics: ["Investment Banking & Brokerage"] },
        { id: "am", name: "Asset managers & custody", blurb: "Fund managers, private-markets firms and custody banks.", gics: ["Asset Management & Custody Banks"] },
        { id: "exch", name: "Exchanges & data", blurb: "Exchanges, ratings, indexes and financial data.", gics: ["Financial Exchanges & Data"] },
        { id: "pay", name: "Payments & consumer finance", blurb: "Card networks, processors, card lenders and mortgage finance.", gics: ["Transaction & Payment Processing Services", "Consumer Finance", "Commercial & Residential Mortgage Finance", "Diversified Financial Services", "Other Diversified Financial Services", "Specialized Finance", "Mortgage REITs"] },
        { id: "pc", name: "P&C insurance & reinsurance", blurb: "Property, casualty and multi-line insurers, reinsurers and Berkshire Hathaway.", gics: ["Property & Casualty Insurance", "Reinsurance", "Multi-line Insurance", "Multi-Sector Holdings"] },
        { id: "life", name: "Life & health insurance", blurb: "Life insurers and annuity providers.", gics: ["Life & Health Insurance"] },
        { id: "brk", name: "Insurance brokers", blurb: "Insurance brokers and advisers.", gics: ["Insurance Brokers"] }
      ],
      fallback: "pay",
      addons: [["ZION", "reg", "Zions Bancorporation"], ["EWBC", "reg", "East West Bancorp"], ["WAL", "reg", "Western Alliance Bancorporation"], ["ALLY", "pay", "Ally Financial"], ["OWL", "am", "Blue Owl Capital"]],
      deals: {
        sic: { "6021-6022": "reg", 6029: "reg", "6035-6036": "reg", 6099: "pay", "6141-6163": "pay", 6211: "ib", 6221: "ib", 6282: "am", 6200: "exch", 6231: "exch", 6311: "life", 6321: "life", 6331: "pc", 6351: "pc", 6361: "pc", 6399: "pc", 6411: "brk" },
        spacRe: WORDS("financial|bank\\w*|insur\\w*|fintech"), spacDefault: "pay"
      },
      news: {
        themes: [
          { id: "banks", name: "Bank capital & regulation", core: true, re: /\b(?:Basel|stress tests?|capital (?:rules|requirements|ratios?)|FDIC|SLR|bank (?:regulators?|regulation|capital|deregulation|earnings|stocks|failures?|runs?))\b/i },
          { id: "credit", name: "Credit quality", core: true, re: /\b(?:delinquenc\w*|charge-?offs?|credit losses|loan losses|loan defaults?|bad loans|credit quality)\b/i },
          { id: "pcredit", name: "Private credit", core: true, re: /\b(?:private credit|private equity|direct lending|BDCs?|private markets?)\b/i },
          { id: "ins", name: "Insurance & catastrophes", core: true, re: /\b(?:insurers?|reinsur\w*|catastrophe (?:losses|bonds?)|insured losses|insurance (?:premiums?|rates|prices))\b/i },
          { id: "rates", name: "Rates & the Fed", core: false, re: /\b(?:Fed(?:eral Reserve)?|rate (?:cuts?|hikes?)|interest rates?|yield curve|Treasury yields?|net interest (?:income|margin))\b/i },
          { id: "deals", name: "Dealmaking & IPOs", core: false, re: /\b(?:IPOs?|M&A|mergers?|acquisitions?|dealmaking|investment banking|underwriting)\b/i }
        ],
        newsRe: /\b(?:Wall Street banks?|big banks|regional banks?|bank (?:stocks|shares|earnings)|lenders|asset managers?|insurers?)\b/i
      },
      universe: "The S&P 500's financials sector (GICS), grouped by industry, plus Zions, East West, Western Alliance, Ally and Blue Owl. Fintechs that are in the S&P 500 (Visa, PayPal, Coinbase, Robinhood…) also count here."
    },
    {
      id: "fintech", code: "FIN", name: "Fintech", short: "Fintech", word: "fintech", noun: "fintech", kind: "fintech", parent: "fins",
      blurb: "payments, lending, digital banks, brokerage, crypto, market infrastructure, software, insurtech",
      etf: { sym: "XLF", label: "financials (XLF)" },
      universe: "US-listed payments, lending, digital-bank, brokerage, crypto, market-infrastructure, financial-software and insurtech companies, each in one sub-sector."
    },
    {
      id: "re", code: "RE", name: "Real estate", short: "Real estate", word: "real estate", noun: "REIT", kind: "gics", gics: "Real Estate",
      blurb: "data centers and towers, homes, warehouses, retail, health care, office, hotels",
      etf: { sym: "XLRE", label: "real estate (XLRE)" },
      benchmarks: [["SPY", "S&P 500"], ["XLRE", "Real Estate Select Sector SPDR"], ["RSPR", "Invesco S&P 500 Equal Weight Real Estate ETF"], ["VNQ", "Vanguard Real Estate ETF"], ["REM", "iShares Mortgage Real Estate ETF"]],
      subsectors: [
        { id: "digi", name: "Data centers & towers", blurb: "Data centers, cell towers and records storage.", gics: ["Data Center REITs", "Telecom Tower REITs", "Other Specialized REITs"] },
        { id: "res", name: "Residential", blurb: "Apartments, single-family rentals and manufactured housing.", gics: ["Multi-Family Residential REITs", "Single-Family Residential REITs", "Residential REITs"] },
        { id: "ind", name: "Industrial & self-storage", blurb: "Warehouses, logistics and self-storage.", gics: ["Industrial REITs", "Self-Storage REITs"] },
        { id: "retail", name: "Retail", blurb: "Malls, shopping centers and net-lease stores.", gics: ["Retail REITs"] },
        { id: "hc", name: "Health care", blurb: "Senior housing, medical offices and hospitals.", gics: ["Health Care REITs"] },
        { id: "office", name: "Office", blurb: "Office towers and life-science campuses.", gics: ["Office REITs"] },
        { id: "spec", name: "Hotels, casinos & timber", blurb: "Hotels, casino properties, timberland and diversified REITs.", gics: ["Hotel & Resort REITs", "Timber REITs", "Diversified REITs"] },
        { id: "svc", name: "Real estate services", blurb: "Brokers, property data and developers.", gics: ["Real Estate Services", "Real Estate Development", "Diversified Real Estate Activities", "Real Estate Operating Companies"] }
      ],
      fallback: "spec",
      addons: [["SLG", "office", "SL Green Realty"], ["VNO", "office", "Vornado Realty Trust"], ["REXR", "ind", "Rexford Industrial Realty"], ["CUBE", "ind", "CubeSmart"], ["AMH", "res", "American Homes 4 Rent"], ["SUI", "res", "Sun Communities"], ["GLPI", "spec", "Gaming and Leisure Properties"]],
      deals: {
        sic: { 6798: "spec", "6500-6599": "svc" },
        refine: [[/data cent|digital|tower|fiber|communications/i, "digi"], [/apartment|residential|homes|living|communities|housing|multifamily/i, "res"], [/industrial|logistics|storage|warehouse/i, "ind"],
          [/retail|mall|shopping|outlet|plaza/i, "retail"], [/health|medical|senior|care\b|hospital/i, "hc"], [/office/i, "office"], [/hotel|hospitality|lodging|resort|gaming|timber/i, "spec"]],
        spacRe: WORDS("real estate|REITs?|propert(?:y|ies)|realty"), spacDefault: "svc"
      },
      news: {
        themes: [
          { id: "rates", name: "Rates & mortgages", core: false, re: /\b(?:mortgage rates?|Treasury yields?|10-year|rate cuts?|interest rates?|Fed(?:eral Reserve)?)\b/i },
          { id: "dc", name: "Data centers", core: false, re: /\b(?:data cent(?:er|re)s?|hyperscalers?|colocation)\b/i },
          { id: "office", name: "Office", core: true, re: /\b(?:office (?:market|vacanc\w*|buildings?|towers?|REITs?|space|landlords?)|return to (?:the )?office|commercial real estate|CRE)\b/i },
          { id: "housing", name: "Housing & rents", core: true, re: /\b(?:rents (?:rose|rise|fell|fall|rising|falling|climb\w*)|rent (?:prices|growth|control|increases)|rental (?:market|prices)|apartment (?:rents|market|demand|supply)|home prices|housing (?:market|starts|shortage)|existing-home sales)\b/i },
          { id: "retail", name: "Retail property", core: true, re: /\b(?:malls?|shopping cent(?:er|re)s?|store closures)\b/i },
          { id: "reits", name: "REIT deals", core: false, re: /\b(?:mergers?|acquisitions?|acquires?|takeover|buyout|take-private|portfolio sale)\b/i }
        ],
        newsRe: /\b(?:REITs?|real estate (?:investment trusts?|stocks|market|firms?)|landlords?|property (?:market|values|owners?))\b/i
      },
      universe: "The S&P 500's real-estate sector (GICS), grouped by property type, plus SL Green, Vornado, Rexford, CubeSmart, American Homes 4 Rent, Sun Communities and Gaming and Leisure Properties."
    },
    {
      id: "hc", code: "HLTH", name: "Health care", short: "Health care", word: "health care", noun: "health care company", kind: "gics", gics: "Health Care",
      blurb: "pharma, biotech, medical devices, tools, managed care, providers and distributors",
      etf: { sym: "XLV", label: "health care (XLV)" },
      benchmarks: [["SPY", "S&P 500"], ["XLV", "Health Care Select Sector SPDR"], ["RSPH", "Invesco S&P 500 Equal Weight Health Care ETF"], ["XBI", "SPDR S&P Biotech ETF"], ["IHI", "iShares US Medical Devices ETF"]],
      subsectors: [
        { id: "pharma", name: "Pharmaceuticals", blurb: "Large drug makers and animal health.", gics: ["Pharmaceuticals"] },
        { id: "bio", name: "Biotechnology", blurb: "Biologic and genetic medicines.", gics: ["Biotechnology"] },
        { id: "dev", name: "Medical devices & supplies", blurb: "Surgical robots, heart devices, implants, diabetes devices and supplies.", gics: ["Health Care Equipment", "Health Care Supplies"] },
        { id: "tools", name: "Life science tools & diagnostics", blurb: "Lab instruments, research services and diagnostic tests.", gics: ["Life Sciences Tools & Services"] },
        { id: "mc", name: "Managed care", blurb: "Health insurers and Medicare Advantage plans.", gics: ["Managed Health Care"] },
        { id: "svc", name: "Providers & services", blurb: "Hospitals, clinics, labs, pharmacy benefits and health IT.", gics: ["Health Care Facilities", "Health Care Services", "Health Care Technology"] },
        { id: "dist", name: "Distributors", blurb: "Drug and medical-supply wholesalers.", gics: ["Health Care Distributors"] }
      ],
      fallback: "svc",
      addons: [["ALNY", "bio", "Alnylam Pharmaceuticals"], ["INSM", "bio", "Insmed"], ["BMRN", "bio", "BioMarin Pharmaceutical"], ["NTRA", "tools", "Natera"]],
      deals: {
        sic: { 2833: "pharma", 2834: "pharma", 2836: "bio", 8731: "bio", 2835: "tools", 8734: "tools", 3826: "tools", "3841-3845": "dev", 3851: "dev", 5047: "dist", 5122: "dist", 6324: "mc", "8000-8099": "svc" },
        spacRe: WORDS("health\\w*|bio\\w*|pharma\\w*|medical|therapeutics|life sciences?"), spacDefault: "bio"
      },
      news: {
        themes: [
          { id: "glp1", name: "GLP-1 & obesity", core: true, re: /\b(?:GLP-1s?|obesity (?:drugs?|pills?|treatments?)|weight-loss (?:drugs?|pills?|shots?)|Ozempic|Wegovy|Mounjaro|Zepbound|orforglipron|semaglutide|tirzepatide)\b/i },
          { id: "pricing", name: "Drug pricing", core: true, re: /\b(?:drug (?:pric\w*|costs?)|Medicare (?:drug )?negotiation|most[- ]favou?red[- ]nation|MFN|PBMs?|pharmacy benefit managers?|TrumpRx)\b/i },
          { id: "fda", name: "FDA & trials", core: true, re: /\b(?:FDA|clinical trials?|Phase (?:1|2|3|I|II|III) (?:trials?|study|studies|data|results)|CDC|vaccines?)\b/ },
          { id: "medicare", name: "Medicare & insurers", core: true, re: /\b(?:Medicare Advantage|Medicaid|Obamacare|Affordable Care Act|ACA subsidies|health insurers?|medical costs?)\b/i },
          { id: "tariffs", name: "Pharma tariffs", core: false, re: /\b(?:tariffs?|Section 232|onshoring|reshoring)\b/i },
          { id: "deals", name: "Biotech deals", core: false, re: /\b(?:mergers?|acquisitions?|acquires?|to buy|takeover|buyout|licensing deal)\b/i }
        ],
        newsRe: /\b(?:drugmakers?|pharma(?:ceuticals?)? (?:companies|stocks|industry)|biotechs?|medtech|health ?care (?:stocks|companies|sector))\b/i
      },
      universe: "The S&P 500's health-care sector (GICS), grouped by industry, plus Alnylam, Insmed, BioMarin and Natera."
    },
    {
      id: "energy", code: "ENGY", name: "Energy", short: "Energy", word: "energy", noun: "energy company", kind: "gics", gics: "Energy",
      blurb: "majors, drillers, services, refiners and midstream",
      etf: { sym: "XLE", label: "energy (XLE)" },
      benchmarks: [["SPY", "S&P 500"], ["XLE", "Energy Select Sector SPDR"], ["RSPG", "Invesco S&P 500 Equal Weight Energy ETF"], ["XOP", "SPDR S&P Oil & Gas Exploration & Production ETF"], ["AMLP", "Alerian MLP ETF"], ["OIH", "VanEck Oil Services ETF"]],
      subsectors: [
        { id: "int", name: "Integrated oil & gas", blurb: "The majors: production, refining and chemicals under one roof.", gics: ["Integrated Oil & Gas"] },
        { id: "ep", name: "Exploration & production", blurb: "Oil and gas drillers and royalty owners.", gics: ["Oil & Gas Exploration & Production", "Coal & Consumable Fuels"] },
        { id: "svc", name: "Equipment & services", blurb: "Oilfield services, drilling and offshore equipment.", gics: ["Oil & Gas Equipment & Services", "Oil & Gas Drilling"] },
        { id: "ref", name: "Refining & marketing", blurb: "Refiners and fuel marketers.", gics: ["Oil & Gas Refining & Marketing"] },
        { id: "mid", name: "Midstream & LNG", blurb: "Pipelines, processing, storage and LNG export.", gics: ["Oil & Gas Storage & Transportation"] }
      ],
      fallback: "ep",
      // Energy Transfer (ET) is left out: Nasdaq's screener has no market value for it, so it couldn't be weighted
      addons: [["LNG", "mid", "Cheniere Energy"], ["EPD", "mid", "Enterprise Products Partners"], ["MPLX", "mid", "MPLX"], ["FTI", "svc", "TechnipFMC"], ["NOV", "svc", "NOV"]],
      deals: {
        sic: { 1311: "ep", 1221: "ep", 1381: "svc", 1382: "svc", 1389: "svc", 3533: "svc", 2911: "ref", "5171-5172": "ref", "4612-4613": "mid", "4922-4923": "mid", 1321: "mid" },
        refine: [[/pipeline|midstream|LNG|partners/i, "mid"]],
        spacRe: WORDS("energy|oil|gas|petroleum|LNG"), spacDefault: "ep"
      },
      news: {
        themes: [
          { id: "opec", name: "OPEC & supply", core: true, re: /\b(?:OPEC\+?|oil (?:output|production|supply|glut)|output cuts?|shale)\b/i },
          { id: "oil", name: "Oil prices", core: true, re: /\b(?:crude|Brent|WTI|oil prices?|barrels?)\b/i },
          { id: "gas", name: "Natural gas & LNG", core: true, re: /\b(?:natural gas|LNG|Henry Hub|gas prices)\b/i },
          { id: "refining", name: "Refining & fuels", core: true, re: /\b(?:refiner(?:s|y|ies)|refining|crack spreads?|gasoline|diesel|jet fuel)\b/i },
          { id: "geo", name: "Sanctions & geopolitics", core: false, re: /\b(?:sanctions?|Iran|Russia|Venezuela|Strait of Hormuz|Red Sea|Middle East)\b/i },
          { id: "policy", name: "Energy policy", core: false, re: /\b(?:drilling permits?|EPA|emissions|climate|energy policy|SPR|Strategic Petroleum Reserve)\b/i }
        ],
        newsRe: /\b(?:oil (?:majors?|companies|stocks|producers?)|energy (?:stocks|companies|sector)|drillers?|pipelines?)\b/i
      },
      universe: "The S&P 500's energy sector (GICS), grouped by industry, plus Cheniere, Enterprise Products, MPLX, TechnipFMC and NOV."
    },
    {
      id: "util", code: "UTIL", name: "Utilities", short: "Utilities", word: "utilities", noun: "utility", kind: "gics", gics: "Utilities",
      blurb: "regulated electric and multi-utilities, independent power and nuclear, gas and water",
      etf: { sym: "XLU", label: "utilities (XLU)" },
      benchmarks: [["SPY", "S&P 500"], ["XLU", "Utilities Select Sector SPDR"], ["RSPU", "Invesco S&P 500 Equal Weight Utilities ETF"], ["NLR", "VanEck Uranium and Nuclear ETF"], ["ICLN", "iShares Global Clean Energy ETF"]],
      subsectors: [
        { id: "elec", name: "Electric utilities", blurb: "Regulated electric utilities.", gics: ["Electric Utilities"] },
        { id: "multi", name: "Multi-utilities", blurb: "Utilities selling both electricity and gas.", gics: ["Multi-Utilities"] },
        { id: "ipp", name: "Independent power & nuclear", blurb: "Power producers selling into wholesale markets, many of them nuclear: the data-center power trade.", gics: ["Independent Power Producers & Energy Traders", "Renewable Electricity"] },
        { id: "gw", name: "Gas & water", blurb: "Gas distribution and water utilities.", gics: ["Gas Utilities", "Water Utilities"] }
      ],
      fallback: "elec",
      // GICS files Vistra and Constellation under electric utilities; they trade as merchant power and nuclear
      symSub: { VST: "ipp", CEG: "ipp" },
      addons: [["TLN", "ipp", "Talen Energy"], ["WTRG", "gw", "Essential Utilities"]],
      deals: {
        sic: { 4911: "elec", "4931-4932": "multi", 4939: "multi", 4961: "multi", "4923-4925": "gw", 4941: "gw", 4991: "ipp" },
        spacRe: WORDS("power|utilit\\w*|electric|renewables?|nuclear"), spacDefault: "ipp"
      },
      news: {
        themes: [
          { id: "demand", name: "Power demand & data centers", core: true, re: /\b(?:power demand|electricity (?:demand|prices|bills|use)|power (?:prices|bills|shortages?)|data cent(?:er|re) (?:power|electricity|energy)|power grid|PJM|ERCOT|capacity auction)\b/i },
          { id: "nuclear", name: "Nuclear", core: true, re: /\b(?:nuclear|reactors?|SMRs?|uranium)\b/i },
          { id: "renew", name: "Renewables", core: true, re: /\b(?:solar (?:power|farms?|panels?|energy)|wind (?:power|farms?|energy)|offshore wind|renewables?|clean energy)\b/i },
          { id: "storms", name: "Wildfires & storms", core: true, re: /\b(?:wildfires?|power outages?|blackouts?|hurricane damage|storm damage)\b/i },
          { id: "rates", name: "Rates", core: false, re: /\b(?:Treasury yields?|interest rates?|rate cuts?|Fed(?:eral Reserve)?)\b/i },
          { id: "reg", name: "Rate cases & regulators", core: false, re: /\b(?:rate case|regulators?|FERC|PUC|public utility commission)\b/i }
        ],
        newsRe: /\b(?:utilit(?:y|ies)|power (?:companies|producers?|plants?)|electric (?:utilit\w*|grid))\b/i
      },
      universe: "The S&P 500's utilities sector (GICS), with Vistra and Constellation moved to independent power, plus Talen Energy and Essential Utilities."
    },
    {
      id: "mat", code: "MATL", name: "Materials", short: "Materials", word: "materials", noun: "materials company", kind: "gics", gics: "Materials",
      blurb: "chemicals, industrial gases, metals and mining, building materials, packaging",
      etf: { sym: "XLB", label: "materials (XLB)" },
      benchmarks: [["SPY", "S&P 500"], ["XLB", "Materials Select Sector SPDR"], ["RSPM", "Invesco S&P 500 Equal Weight Materials ETF"], ["XME", "SPDR S&P Metals & Mining ETF"], ["GDX", "VanEck Gold Miners ETF"]],
      subsectors: [
        { id: "chem", name: "Chemicals", blurb: "Commodity, specialty and agricultural chemicals, paints and coatings.", gics: ["Commodity Chemicals", "Diversified Chemicals", "Specialty Chemicals", "Fertilizers & Agricultural Chemicals"] },
        { id: "gas", name: "Industrial gases", blurb: "Oxygen, nitrogen, hydrogen and other gases.", gics: ["Industrial Gases"] },
        { id: "metals", name: "Metals & mining", blurb: "Copper, gold, steel, aluminum and rare earths.", gics: ["Copper", "Gold", "Steel", "Aluminum", "Diversified Metals & Mining", "Precious Metals & Minerals", "Silver"] },
        { id: "constr", name: "Construction materials", blurb: "Aggregates, cement and concrete.", gics: ["Construction Materials"] },
        { id: "pack", name: "Packaging & paper", blurb: "Cans, bottles, boxes, labels and paper.", gics: ["Metal, Glass & Plastic Containers", "Paper & Plastic Packaging Products & Materials", "Paper Products", "Forest Products"] }
      ],
      fallback: "chem",
      addons: [["SCCO", "metals", "Southern Copper"], ["AA", "metals", "Alcoa"], ["MP", "metals", "MP Materials"], ["CLF", "metals", "Cleveland-Cliffs"]],
      deals: {
        sic: { "2800-2829": "chem", "2850-2899": "chem", 2813: "gas", "1000-1099": "metals", "3310-3399": "metals", "1400-1499": "constr", "3240-3299": "constr", "2600-2679": "pack", "3411-3412": "pack", "3220-3221": "pack", "3080-3089": "pack", "2400-2499": "pack" },
        spacRe: WORDS("materials|mining|metals?|minerals|chemicals?|lithium|gold|copper"), spacDefault: "metals"
      },
      news: {
        themes: [
          { id: "metals", name: "Copper & metals", core: true, re: /\b(?:copper|aluminum|aluminium|steel|iron ore|lithium|nickel|zinc|rare earths?|critical minerals)\b/i },
          { id: "gold", name: "Gold & silver", core: true, re: /\b(?:gold (?:prices?|miners?)|bullion|silver prices?|precious metals)\b/i },
          { id: "chem", name: "Chemicals", core: true, re: /\b(?:chemicals? (?:makers?|companies|demand)|petrochemicals?|fertili[sz]ers?|potash)\b/i },
          { id: "china", name: "China demand", core: false, re: /\b(?:China|Chinese) (?:demand|stimulus|economy|property|imports)\b/i },
          { id: "tariffs", name: "Tariffs", core: false, re: /\b(?:tariffs?|Section 232|anti-?dumping|trade war)\b/i },
          { id: "build", name: "Construction", core: false, re: /\b(?:construction spending|infrastructure (?:bill|spending)|cement|aggregates)\b/i }
        ],
        newsRe: /\b(?:miners?|mining (?:companies|stocks)|steelmakers?|chemical makers?)\b/i
      },
      universe: "The S&P 500's materials sector (GICS), grouped by industry, plus Southern Copper, Alcoa, MP Materials and Cleveland-Cliffs."
    },
    {
      id: "ind", code: "INDU", name: "Industrials", short: "Industrials", word: "industrials", noun: "industrial company", kind: "gics", gics: "Industrials",
      blurb: "aerospace and defense, electrical equipment, machinery, building products, services, freight and airlines",
      etf: { sym: "XLI", label: "industrials (XLI)" },
      benchmarks: [["SPY", "S&P 500"], ["XLI", "Industrial Select Sector SPDR"], ["RSPN", "Invesco S&P 500 Equal Weight Industrials ETF"], ["IYT", "iShares Transportation Average ETF"], ["PAVE", "Global X US Infrastructure Development ETF"]],
      subsectors: [
        { id: "aero", name: "Aerospace & defense", blurb: "Planes, engines, parts and defense contractors (the Aerospace & defense deep dive goes further).", gics: ["Aerospace & Defense"] },
        { id: "elec", name: "Electrical equipment", blurb: "Power equipment, grid gear, motors and automation.", gics: ["Electrical Components & Equipment", "Heavy Electrical Equipment"] },
        { id: "mach", name: "Machinery", blurb: "Construction, farm and industrial machinery and components.", gics: ["Agricultural & Farm Machinery", "Construction Machinery & Heavy Transportation Equipment", "Industrial Machinery & Supplies & Components"] },
        { id: "bld", name: "Building products & construction", blurb: "HVAC, doors and building systems, and engineering and construction firms.", gics: ["Building Products", "Construction & Engineering"] },
        { id: "cong", name: "Conglomerates & distributors", blurb: "Industrial conglomerates and industrial-supply distributors.", gics: ["Industrial Conglomerates", "Trading Companies & Distributors"] },
        { id: "svc", name: "Commercial & professional services", blurb: "Waste, uniforms, payroll, staffing, data and consulting.", gics: ["Environmental & Facilities Services", "Diversified Support Services", "Data Processing & Outsourced Services", "Human Resource & Employment Services", "Research & Consulting Services", "Commercial Printing", "Office Services & Supplies", "Security & Alarm Services"] },
        { id: "frt", name: "Freight, rail & logistics", blurb: "Railroads, parcel carriers, trucking and logistics.", gics: ["Air Freight & Logistics", "Cargo Ground Transportation", "Rail Transportation", "Marine Transportation", "Marine Ports & Services", "Highways & Railtracks", "Airport Services"] },
        { id: "pax", name: "Airlines & passenger transport", blurb: "Airlines and ride-hailing.", gics: ["Passenger Airlines", "Passenger Ground Transportation"] }
      ],
      fallback: "mach",
      addons: [],
      deals: {
        sic: { "3720-3729": "aero", "3760-3769": "aero", 3812: "aero", 3795: "aero", "3480-3489": "aero", "3730-3732": "aero", "3600-3629": "elec", "3510-3569": "mach", "1600-1799": "bld", "3440-3449": "bld", 8711: "bld", "5080-5085": "cong", "4953-4955": "svc", 7363: "svc", "4011-4013": "frt", "4210-4231": "frt", "4400-4499": "frt", 4513: "frt", "4700-4731": "frt", 4512: "pax", 4522: "pax", "4100-4119": "pax" },
        spacRe: WORDS("industrial\\w*|aerospace|defen[cs]e|infrastructure|logistics|transport\\w*|mobility"), spacDefault: "mach"
      },
      news: {
        themes: [
          { id: "infra", name: "Infrastructure & reshoring", core: true, re: /\b(?:infrastructure (?:bill|spending|projects?)|construction spending|reshoring|onshoring|factory (?:orders|construction)|ISM manufacturing)\b/i },
          { id: "grid", name: "Electrification & grid", core: true, re: /\b(?:electrification|power grid|transformers?|gas turbines?|data cent(?:er|re) (?:power|construction))\b/i },
          { id: "air", name: "Airlines & travel", core: true, re: /\b(?:airlines?|air travel|air fares?|airfares?|jet fuel|FAA)\b/i },
          { id: "freight", name: "Freight & rail", core: true, re: /\b(?:freight|trucking|railroads?|rail (?:merger|traffic)|shipping rates|parcel)\b/i },
          { id: "defense", name: "Defense budget", core: false, re: /\b(?:defen[cs]e (?:budget|spending)|Pentagon|NDAA)\b/i },
          { id: "tariffs", name: "Tariffs & trade", core: false, re: /\b(?:tariffs?|Section 232|trade (?:war|deal))\b/i }
        ],
        newsRe: /\b(?:industrials?|manufacturers?|machinery makers?|industrial (?:companies|stocks|conglomerates?))\b/i
      },
      universe: "The S&P 500's industrials sector (GICS), grouped by industry. Defense names outside the S&P 500 are in the Aerospace & defense deep dive."
    },
    {
      id: "ad", code: "A&D", name: "Aerospace & defense", short: "A&D", word: "aerospace and defense", noun: "aerospace or defense company", kind: "curated", parent: "ind",
      blurb: "defense primes, commercial aerospace, defense electronics and IT, space, shipbuilding and nuclear, drones and new defense",
      etf: { sym: "XLI", label: "industrials (XLI)" },
      benchmarks: [["SPY", "S&P 500"], ["XLI", "Industrial Select Sector SPDR"], ["ITA", "iShares US Aerospace & Defense ETF"], ["XAR", "SPDR S&P Aerospace & Defense ETF (equal-weighted)"], ["PPA", "Invesco Aerospace & Defense ETF"]],
      subsectors: [
        { id: "prime", name: "Defense primes", blurb: "The big contractors behind fighter jets, missiles, submarines and satellites." },
        { id: "aero", name: "Commercial aerospace & engines", blurb: "Airliners, jet engines and the parts that go in them." },
        { id: "elec", name: "Defense electronics & IT", blurb: "Sensors, mission computers and the government IT and engineering firms." },
        { id: "space", name: "Space", blurb: "Launch, satellites, satellite phones and lunar landers." },
        { id: "naval", name: "Shipbuilding, nuclear & vehicles", blurb: "Navy shipyards, naval reactors, ship and plant components and military trucks." },
        { id: "new", name: "Drones & new defense", blurb: "Drones, loitering munitions, hypersonics and other fast-growing defense suppliers." }
      ],
      // Palantir is left out: at roughly four times Lockheed's value it would swamp the index, and it is a software company
      rows: [
        ["LMT", "prime", "Lockheed Martin"], ["RTX", "prime", "RTX"], ["NOC", "prime", "Northrop Grumman"], ["GD", "prime", "General Dynamics"], ["LHX", "prime", "L3Harris Technologies"],
        ["GE", "aero", "GE Aerospace"], ["BA", "aero", "Boeing"], ["HWM", "aero", "Howmet Aerospace"], ["TDG", "aero", "TransDigm"], ["HEI", "aero", "HEICO"], ["TXT", "aero", "Textron"], ["WWD", "aero", "Woodward"], ["HXL", "aero", "Hexcel"],
        ["TDY", "elec", "Teledyne Technologies"], ["LDOS", "elec", "Leidos"], ["CACI", "elec", "CACI International"], ["BAH", "elec", "Booz Allen Hamilton"], ["SAIC", "elec", "Science Applications International"], ["PSN", "elec", "Parsons"], ["MRCY", "elec", "Mercury Systems"],
        ["RKLB", "space", "Rocket Lab"], ["ASTS", "space", "AST SpaceMobile"], ["PL", "space", "Planet Labs"], ["FLY", "space", "Firefly Aerospace"], ["LUNR", "space", "Intuitive Machines"], ["VOYG", "space", "Voyager Technologies"],
        ["HII", "naval", "Huntington Ingalls Industries"], ["CW", "naval", "Curtiss-Wright"], ["BWXT", "naval", "BWX Technologies"], ["OSK", "naval", "Oshkosh"],
        ["KTOS", "new", "Kratos Defense & Security Solutions"], ["AVAV", "new", "AeroVironment"], ["KRMN", "new", "Karman Holdings"], ["RCAT", "new", "Red Cat Holdings"]
      ],
      deals: {
        sic: { "3720-3729": "aero", 3761: "prime", "3764-3769": "space", 3812: "elec", "3730-3732": "naval", "3480-3489": "naval", 3795: "naval" },
        gated: { 3663: "space", 4899: "space", "7371-7373": "elec", 8711: "elec", 3669: "elec", "3826-3829": "elec", "3500-3599": "aero" },
        gateRe: /\b(?:defen[cs]e|aerospace|aero|missiles?|munitions?|drones?|unmanned|space|satellites?|rockets?|orbital|launch|naval|shipbuild\w*|military|tactical|avionics)\b/i,
        refine: [[/space|satellite|orbital|rocket|launch|lunar/i, "space"], [/drone|unmanned|autonomous|counter-uas/i, "new"], [/ship|naval|nuclear|munition|ordnance/i, "naval"]],
        spacRe: /\b(?:defen[cs]e|aerospace|space|satellites?|drones?)\b/i, spacDefault: "new"
      },
      news: {
        themes: [
          { id: "budget", name: "Defense budget", core: true, re: /\b(?:defen[cs]e (?:budget|spending|bill|stocks|contractors?)|Pentagon|NDAA|Golden Dome|military spending|NATO spending)\b/i },
          { id: "war", name: "Ukraine, Israel & conflicts", core: false, re: /\b(?:Ukraine|Russia|Israel|Gaza|Iran|Taiwan|NATO|missile strikes?|ceasefire)\b/i },
          { id: "space", name: "Space", core: true, re: /\b(?:SpaceX|Starship|Starlink|rocket launch|satellites?|NASA|Artemis|space (?:force|station|stocks))\b/i },
          { id: "drones", name: "Drones & munitions", core: true, re: /\b(?:drones?|unmanned|counter-drone|loitering munitions?|munitions?|artillery shells?|hypersonic)\b/i },
          { id: "aero", name: "Commercial aerospace", core: true, re: /\b(?:Boeing|Airbus|737 MAX|787|aircraft (?:deliveries|orders)|jet engines?|FAA|Paris Air Show|Farnborough)\b/i },
          { id: "ships", name: "Shipbuilding", core: true, re: /\b(?:shipbuilding|shipyards?|submarines?|warships?|Navy ships?|AUKUS)\b/i }
        ],
        newsRe: /\b(?:defen[cs]e (?:firms?|companies|contractors?|stocks|industry)|aerospace (?:companies|stocks|industry))\b/i
      },
      universe: "A hand-picked list of US-listed aerospace and defense companies, including mid-caps outside the S&P 500 (Kratos, AeroVironment, Mercury, Curtiss-Wright, BWXT, CACI, Booz Allen) and new space and drone names. Palantir is left out. They also count in Industrials or Technology."
    },
    {
      id: "disc", code: "DISC", name: "Consumer discretionary", short: "Discretionary", word: "consumer discretionary", noun: "consumer company", kind: "gics", gics: "Consumer Discretionary",
      blurb: "online retail, autos, specialty retail, apparel, travel and leisure, restaurants and homebuilders",
      etf: { sym: "XLY", label: "discretionary (XLY)" },
      benchmarks: [["SPY", "S&P 500"], ["XLY", "Consumer Discretionary Select Sector SPDR"], ["RSPD", "Invesco S&P 500 Equal Weight Consumer Discretionary ETF"], ["XRT", "SPDR S&P Retail ETF"], ["ITB", "iShares US Home Construction ETF"]],
      subsectors: [
        { id: "web", name: "Internet & broadline retail", blurb: "Online marketplaces and delivery.", gics: ["Broadline Retail", "Internet & Direct Marketing Retail", "Specialized Consumer Services"] },
        { id: "auto", name: "Autos & parts", blurb: "Car makers and auto parts.", gics: ["Automobile Manufacturers", "Automotive Parts & Equipment", "Tires & Rubber", "Motorcycle Manufacturers"] },
        { id: "spec", name: "Home improvement & specialty retail", blurb: "Home improvement, auto parts, electronics, beauty and other specialty stores.", gics: ["Home Improvement Retail", "Automotive Retail", "Other Specialty Retail", "Computer & Electronics Retail", "Homefurnishing Retail", "Distributors", "Department Stores"] },
        { id: "app", name: "Apparel, footwear & luxury", blurb: "Clothing and shoe brands and off-price apparel stores.", gics: ["Apparel Retail", "Apparel, Accessories & Luxury Goods", "Footwear", "Textiles"] },
        { id: "travel", name: "Travel, leisure & casinos", blurb: "Hotels, cruise lines, online travel and casinos.", gics: ["Hotels, Resorts & Cruise Lines", "Casinos & Gaming", "Leisure Facilities", "Education Services"] },
        { id: "rest", name: "Restaurants", blurb: "Restaurant chains.", gics: ["Restaurants"] },
        { id: "home", name: "Homebuilders & household durables", blurb: "Homebuilders, appliances, consumer electronics and toys.", gics: ["Homebuilding", "Household Appliances", "Consumer Electronics", "Leisure Products", "Home Furnishings", "Housewares & Specialties"] }
      ],
      fallback: "spec",
      addons: [],
      deals: {
        sic: { 5961: "web", 3711: "auto", "3713-3716": "auto", 3751: "auto", "5500-5599": "spec", "5200-5299": "spec", 5311: "spec", "5700-5799": "spec", "5940-5949": "spec", "5600-5699": "app", "2300-2399": "app", 3021: "app", "3100-3199": "app", "5812-5813": "rest", 7011: "travel", "7900-7999": "travel", 4724: "travel", "8200-8299": "travel", 1531: "home", "3630-3639": "home", 3651: "home", "3940-3949": "home", "2510-2599": "home" },
        spacRe: WORDS("consumer|retail|brands?|restaurants?|leisure|travel|hospitality|automotive|EVs?"), spacDefault: "spec"
      },
      news: {
        themes: [
          { id: "spend", name: "Consumer spending", core: true, re: /\b(?:consumer (?:spending|confidence|sentiment)|retail sales|holiday (?:sales|shopping|season)|Black Friday|Cyber Monday|shoppers?)\b/i },
          { id: "ev", name: "EVs & autos", core: true, re: /\b(?:EVs?|electric vehicles?|auto (?:sales|makers?|industry|tariffs?)|car ?makers?|automakers?|robotaxis?)\b/i },
          { id: "travel", name: "Travel", core: true, re: /\b(?:travel demand|cruise(?: lines?)?|hotels?|vacations?|Las Vegas|theme parks?)\b/i },
          { id: "housing", name: "Housing", core: true, re: /\b(?:housing starts|home sales|homebuilders?|new homes?|mortgage rates?)\b/i },
          { id: "rest", name: "Restaurants", core: true, re: /\b(?:restaurants?|fast food|same-store sales|diners)\b/i },
          { id: "tariffs", name: "Tariffs", core: false, re: /\b(?:tariffs?|de minimis|trade war)\b/i }
        ],
        newsRe: /\b(?:retailers?|consumer (?:stocks|discretionary)|e-?commerce)\b/i
      },
      universe: "The S&P 500's consumer-discretionary sector (GICS), grouped by industry."
    },
    {
      id: "stap", code: "STPL", name: "Consumer staples", short: "Staples", word: "consumer staples", noun: "staples company", kind: "gics", gics: "Consumer Staples",
      blurb: "big-box and grocery retail, beverages, packaged food, household products, tobacco and agriculture",
      etf: { sym: "XLP", label: "staples (XLP)" },
      benchmarks: [["SPY", "S&P 500"], ["XLP", "Consumer Staples Select Sector SPDR"], ["RSPS", "Invesco S&P 500 Equal Weight Consumer Staples ETF"], ["PBJ", "Invesco Food & Beverage ETF"]],
      subsectors: [
        { id: "retail", name: "Big-box & grocery retail", blurb: "Warehouse clubs, discount stores, grocers and food distributors.", gics: ["Consumer Staples Merchandise Retail", "Food Retail", "Drug Retail", "Food Distributors"] },
        { id: "bev", name: "Beverages", blurb: "Soft drinks, energy drinks, beer, wine and spirits.", gics: ["Soft Drinks & Non-alcoholic Beverages", "Distillers & Vintners", "Brewers"] },
        { id: "food", name: "Packaged food", blurb: "Packaged foods, snacks and meat.", gics: ["Packaged Foods & Meats"] },
        { id: "hpc", name: "Household & personal care", blurb: "Cleaning, paper and personal-care products and cosmetics.", gics: ["Household Products", "Personal Care Products"] },
        { id: "tob", name: "Tobacco", blurb: "Cigarettes, cigars and nicotine pouches.", gics: ["Tobacco"] },
        { id: "ag", name: "Agricultural products", blurb: "Grain traders and crop processors.", gics: ["Agricultural Products & Services"] }
      ],
      fallback: "food",
      addons: [["BJ", "retail", "BJ's Wholesale Club"], ["USFD", "retail", "US Foods"]],
      deals: {
        sic: { "5411-5412": "retail", 5331: "retail", 5399: "retail", "5141-5149": "retail", 5912: "retail", "2080-2087": "bev", "2000-2069": "food", "2071-2079": "food", "2090-2099": "food", 2070: "ag", "2100-2199": "tob", "2840-2844": "hpc", 2676: "hpc", "0100-0299": "ag", "0700-0799": "ag", "5150-5159": "ag" },
        spacRe: WORDS("consumer|foods?|beverages?|grocer\\w*|brands?"), spacDefault: "food"
      },
      news: {
        themes: [
          { id: "glp1", name: "GLP-1 & food demand", core: false, re: /\b(?:GLP-1s?|Ozempic|Wegovy|weight-loss drugs?)\b/i },
          { id: "prices", name: "Food prices", core: true, re: /\b(?:food (?:prices|inflation|costs)|grocery (?:prices|bills)|egg prices|beef prices)\b/i },
          { id: "trade", name: "Private label & trade-down", core: true, re: /\b(?:private label|store brands?|trading down|trade-?down|value-seeking|discount(?:ers|ing))\b/i },
          { id: "soft", name: "Cocoa, coffee & crops", core: true, re: /\b(?:cocoa|coffee prices|sugar prices|cattle|wheat|corn|soybeans?|crop prices)\b/i },
          { id: "tob", name: "Tobacco & nicotine", core: true, re: /\b(?:cigarettes?|tobacco|vap(?:e|es|ing)|nicotine|Zyn)\b/i },
          { id: "tariffs", name: "Tariffs & SNAP", core: false, re: /\b(?:tariffs?|SNAP|food stamps|trade war)\b/i }
        ],
        newsRe: /\b(?:grocers?|supermarkets?|food (?:makers?|companies|giants?)|packaged food|consumer staples|beverage makers?)\b/i
      },
      universe: "The S&P 500's consumer-staples sector (GICS), grouped by industry, plus BJ's Wholesale Club and US Foods."
    }
  ];

  // Fintech: its own list, unchanged (src/fintech-universe.js)
  const fin = SECTORS.find((s) => s.id === "fintech");
  fin.subsectors = FU.SUBSECTORS;
  fin.rows = FU.COMPANIES.map((c) => [c.sym, c.sub, c.name]);
  fin.benchmarks = FU.BENCHMARKS.map((b) => [b.sym, b.name]);

  for (const s of SECTORS) {
    s.benchmarks = s.benchmarks.map((b) => (Array.isArray(b) ? { sym: b[0], name: b[1] } : b));
    s.subsectors = s.subsectors.map((x, i) => ({ ...x, color: PALETTE[i % PALETTE.length] }));
  }

  // Headline names for big companies whose legal name is not what headlines use, or is an ordinary word. Everything
  // else gets an alias made from its name (renderer/sectorstats.js autoAlias). Fintech's own aliases apply wherever
  // those companies appear.
  const ALIAS = {
    ...Object.fromEntries(FU.COMPANIES.map((c) => [c.sym, c.alias])),
    AAPL: "\\bApple(?:'s)?\\b(?! Pay)|\\biPhones?\\b", MSFT: "Microsoft", GOOGL: "Alphabet|\\bGoogle\\b", META: "\\bMeta(?: Platforms|'s)?\\b|Facebook|Instagram|WhatsApp", AMZN: "\\bAmazon\\b|\\bAWS\\b",
    NVDA: "Nvidia|NVIDIA", TSLA: "Tesla", AVGO: "Broadcom", AMD: "\\bAMD\\b|Advanced Micro Devices", INTC: "\\bIntel(?:'s)?\\b", TSM: "\\bTSMC\\b|Taiwan Semiconductor", ASML: "\\bASML\\b", ARM: "\\bArm Holdings\\b|\\bArm's\\b|chip designer Arm",
    ORCL: "\\bOracle\\b", CRM: "Salesforce", IBM: "\\bIBM\\b", CSCO: "\\bCisco\\b", MU: "\\bMicron\\b", QCOM: "Qualcomm", TXN: "Texas Instruments", ADBE: "\\bAdobe\\b", NOW: "ServiceNow", PLTR: "Palantir",
    HPQ: "\\bHP Inc\\b", HPE: "Hewlett Packard Enterprise|\\bHPE\\b", DELL: "\\bDell\\b", SMCI: "Super ?[Mm]icro", ON: "\\bonsemi\\b|ON Semiconductor", Q: "\\bQnity\\b", P: "Pure Storage", GEN: "Gen Digital",
    "BRK-B": "Berkshire|Warren Buffett", JPM: "JPMorgan|JP Morgan|Jamie Dimon", BAC: "Bank of America|\\bBofA\\b", WFC: "Wells Fargo", C: "\\bCitigroup\\b|\\bCiti(?:'s|bank)?\\b", GS: "Goldman Sachs|\\bGoldman\\b", MS: "Morgan Stanley",
    BLK: "BlackRock", BX: "Blackstone", KKR: "\\bKKR\\b", APO: "\\bApollo Global|\\bApollo's\\b", SPGI: "S&P Global", MCO: "Moody's", BNY: "\\bBNY\\b|BNY Mellon", COF: "Capital One", USB: "U\\.S\\. Bancorp|\\bUS Bancorp\\b",
    PGR: "\\bProgressive Corp|\\bProgressive's\\b", ALL: "\\bAllstate\\b", TRV: "\\bTravelers (?:Cos|Companies)\\b", CB: "\\bChubb\\b", AIG: "\\bAIG\\b", MET: "\\bMetLife\\b", PRU: "\\bPrudential Financial\\b",
    XOM: "Exxon", CVX: "Chevron", COP: "ConocoPhillips", OXY: "Occidental", SLB: "\\bSLB\\b|Schlumberger", MPC: "Marathon Petroleum", PSX: "Phillips 66", VLO: "\\bValero\\b", EOG: "\\bEOG\\b", KMI: "Kinder Morgan", WMB: "\\bWilliams Cos|\\bWilliams Companies", LNG: "Cheniere",
    NEE: "NextEra", SO: "Southern Co(?:mpany)?\\b|Southern Company", DUK: "Duke Energy", CEG: "Constellation Energy", VST: "\\bVistra\\b", D: "\\bDominion Energy\\b", PCG: "\\bPG&E\\b", EIX: "Southern California Edison|\\bEdison International\\b",
    LLY: "Eli Lilly|\\bLilly(?:'s)?\\b", JNJ: "Johnson & Johnson|\\bJ&J\\b", UNH: "UnitedHealth|\\bOptum\\b", MRK: "\\bMerck\\b", PFE: "\\bPfizer\\b", ABBV: "\\bAbbVie\\b", BMY: "Bristol[- ]Myers", AMGN: "\\bAmgen\\b", GILD: "\\bGilead\\b", CVS: "\\bCVS\\b", CI: "\\bCigna\\b", ELV: "\\bElevance\\b", HUM: "\\bHumana\\b", ISRG: "Intuitive Surgical", TMO: "Thermo Fisher",
    BA: "\\bBoeing\\b", LMT: "Lockheed", NOC: "Northrop", GD: "General Dynamics", RTX: "\\bRTX\\b|Raytheon|Pratt & Whitney|Collins Aerospace", LHX: "L3Harris", GE: "\\bGE Aerospace\\b", GEV: "GE Vernova", HON: "Honeywell", CAT: "Caterpillar", DE: "\\bDeere\\b",
    UPS: "\\bUPS\\b", FDX: "\\bFedEx\\b", UNP: "Union Pacific", CSX: "\\bCSX\\b", NSC: "Norfolk Southern", DAL: "Delta Air Lines|\\bDelta's\\b", UAL: "United Airlines", LUV: "Southwest Airlines", UBER: "\\bUber\\b", HII: "Huntington Ingalls", TDG: "TransDigm", HEI: "\\bHEICO\\b|\\bHeico\\b",
    KTOS: "\\bKratos\\b", AVAV: "AeroVironment", RKLB: "Rocket Lab", ASTS: "AST SpaceMobile", LUNR: "Intuitive Machines", PL: "Planet Labs", FLY: "Firefly Aerospace", BWXT: "\\bBWXT?\\b|BWX Technologies",
    WMT: "Walmart", COST: "Costco", TGT: "\\bTarget(?: Corp\\b|'s| shares| stock| earnings| stores)", KO: "Coca-Cola|\\bCoke\\b", PEP: "PepsiCo|\\bPepsi\\b", PG: "Procter & Gamble|\\bP&G\\b", PM: "Philip Morris", MO: "\\bAltria\\b", KR: "\\bKroger\\b", DG: "Dollar General", DLTR: "Dollar Tree",
    HD: "Home Depot", LOW: "\\bLowe's\\b", MCD: "McDonald's", SBUX: "Starbucks", NKE: "\\bNike\\b", F: "\\bFord(?: Motor|'s)\\b|\\bFord (?:shares|stock|recalls?|sales|earnings)", GM: "General Motors|\\bGM\\b", BKNG: "Booking Holdings", ABNB: "\\bAirbnb\\b", CMG: "Chipotle",
    NFLX: "Netflix", DIS: "\\bDisney\\b", CMCSA: "Comcast|NBCUniversal", CHTR: "Charter Communications|\\bSpectrum\\b", T: "\\bAT&T\\b", VZ: "\\bVerizon\\b", TMUS: "T-Mobile", WBD: "Warner Bros", TTWO: "Take-Two", SPOT: "Spotify", RBLX: "Roblox",
    LIN: "\\bLinde\\b", FCX: "Freeport-McMoRan|\\bFreeport\\b", NEM: "\\bNewmont\\b", SHW: "Sherwin-Williams", NUE: "\\bNucor\\b", DOW: "\\bDow Inc\\b|\\bDow Chemical\\b", SCCO: "Southern Copper", AA: "\\bAlcoa\\b", MP: "MP Materials",
    AMAT: "Applied Materials", ADI: "Analog Devices", BSX: "Boston Scientific", ITW: "Illinois Tool Works", ADP: "\\bADP\\b|Automatic Data Processing", EPD: "Enterprise Products",
    EXR: "Extra Space", STZ: "Constellation Brands", HBAN: "Huntington Bancshares", SRE: "\\bSempra\\b", LULU: "\\b[Ll]ululemon\\b", PNC: "\\bPNC\\b", CDNS: "Cadence Design", MPWR: "Monolithic Power",
    MSI: "Motorola Solutions", FITB: "Fifth Third", CFG: "Citizens Financial", RF: "Regions Financial", CAH: "Cardinal Health", BKR: "Baker Hughes", CARR: "\\bCarrier Global\\b", VRTX: "Vertex Pharmaceuticals",
    PLD: "\\bPrologis\\b", AMT: "American Tower", EQIX: "\\bEquinix\\b", DLR: "Digital Realty", O: "Realty Income", SPG: "Simon Property", WELL: "\\bWelltower\\b", PSA: "Public Storage"
  };

  const byId = Object.fromEntries(SECTORS.map((s) => [s.id, s]));
  /** The sector for an id (Fintech for anything unknown). */
  const get = (id) => byId[id] || byId.fintech;

  const api = { SECTORS, PALETTE, ALIAS, byId, get, ids: SECTORS.map((s) => s.id) };
  if (NODE) module.exports = api;
  else root.TkSectorsUniverse = api;
})(typeof window !== "undefined" ? window : globalThis);
