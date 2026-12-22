# Tickerkite — Market News Terminal for Mac

A desktop news terminal that pulls headlines from about 17 live sources every 2 minutes, merges the same story reported by different outlets, and ranks what is most likely to move markets. Delayed quotes for indices, yields, FX, oil, gold and bitcoin sit in the sidebar. Free sources only, no API keys.

![Top news: ranked headlines, merged coverage and a story detail pane](docs/news.png)

| Markets heatmap | Fed path |
| --- | --- |
| ![Sector and global market heatmap](docs/markets.png) | ![Market-implied Fed funds path](docs/fed.png) |

> **Source-visible, not open source.** The code is public so you can read it. No license is granted to copy, modify, redistribute or sell it; all rights are reserved.

## Run it

You need Node.js 20 or newer. Check with `node -v`; if it's missing, install the LTS from https://nodejs.org.

```bash
cd tickerkite
npm install      # downloads Electron (~100 MB, first time only)
npm start
```

The first pull takes about 10 seconds. After that the app opens instantly from its cache.

### Updating

When a newer version is on GitHub, an **UPDATE AVAILABLE** button appears in the top bar (Tickerkite checks at launch and every 6 hours; **Tickerkite › Check for Updates…** checks now). Click it and confirm: the app downloads the new code, replaces its own files, reinstalls packages only if they changed, and restarts. Your watchlist, notes and settings stay (they live in the app's data folder, not the code folder). A copy cloned with git updates with `git pull` instead; a built `.app` can't rewrite itself, so its button opens this page to rebuild. The check reads `version` in package.json on the `main` branch, so **an update goes out to everyone when `version` is bumped and pushed.**

### Build a real .app / .dmg

```bash
npm run dist
```

The installer lands in `dist/`. Without an Apple Developer ID certificate the build is unsigned, so the first time you open it, right-click **Tickerkite.app → Open → Open**. See *Selling Tickerkite* below to sign and notarize it.

## Using it

### Themes

Tickerkite opens in the **Terminal** theme: near-black background, blue accents, monospace uppercase labels and square tiles. The header has two rows. The top row holds the logo, four tabs, the alerts bell, the data-health light and the New York time. The second row lists the pages under the selected tab, then the page's title, its controls and **PULLED N MIN AGO**:

| Tab | Pages (code · shortcut) |
|---|---|
| **TOP** News | News (TOP · ⌥T) · Brief (BRF · ⌥B) · Report (RPT · ⌥P) |
| **ECON** Macro | Scorecard (ECST · ⌥E; its second row switches to **Warnings**, ⌥W) · Verticals (VERT · ⌥V) · Calendar (ECO · ⌥C) · Fed path (FED · ⌥F) · Yield curve (GC · ⌥Y) · Bankruptcies (BK · ⌥K) |
| **MKT** Markets | Indices (WEI · ⌥M) · Sectors (SEC · ⌥N; its second row switches to the **Map**, ⌥H) · Countries (CTRY · ⌥O) · Commodities (CMDTY · ⌥A) · Credit (CDS · ⌥R) · Currencies (FX · ⌥X) · M&A (MA · ⌥Q) · Graphs (GP · ⌥G) |
| **EQ** Equity | Screener (SCRN · ⌥S) · Company (DES · ⌥D) · Earnings (EARN · ⌥J) · Hedge funds (HF · ⌥U) |

Removed on 2026-12-22: the Portfolio page. Removed on 2026-12-21: Portfolio Monte Carlo, Factor probabilities and the Valuation lows page (its 5-year P/S percentile lives on as a Screener filter, below).

Each page has a footer with its keys. The same codes work in the ⌘K bar. The older slate/indigo look is still there as **Classic**: switch with **View › Switch Theme** (⌘⌥T) or **Settings › Appearance**. The choice is remembered on this Mac. In Classic, the top bar works as described next.

The top bar's main entries are **Brief · News · Markets ▾ · Macro ▾ · Company**. **Markets ▾** opens Markets, the Sector map, Currencies, M&A, **Sectors** (SEC, ⌥N), Yield curve, Fed path and Graphs; **Macro ▾** opens Scorecards and Calendar. A group shows the page you're on. The ⌘⌥0–9 shortcuts, the ⌘K command bar and reopening on your last page work as before. While a page loads it shows placeholder rows, and a failed download says so with a **Try again** button.

| Key | Action |
|---|---|
| `↑` `↓` or `j` `k` | Move through headlines |
| `Enter` or `o`, or double-click | Open the story in your browser |
| `1`–`7` | Top News, US Macro, Global, Fed / Rates, Earnings, Energy, All |
| `/` | Search (headlines, tickers, outlets, regions) |
| `Esc` | Clear search and source filter |
| `⌘R` | Refresh now |

- **Top Ranked News** shows the 3 highest-impact stories in the current filter. Click *More »* to show 10.
- **Time Ordered News** lists everything newest first. `+2` means two more outlets carry the same story; the story pane lists them under *Also reported by*. When one outlet posts a batch back to back, the list shows its first 3 and folds the rest under **+N more from NKA**; click it to show them.
- **Background & Opinion** switches to analysis, previews and columns.
- Each row shows its **impact score** (0–100) before the headline, red for high and amber for medium, with a matching bar on the row's left edge. **NEW** marks stories published in the last 30 minutes that you haven't opened. Feed items with no publish time are dated when Tickerkite first sees them and never get NEW.
- The story pane shows the publisher's site (e.g. `nikkei.com`) instead of the raw link; **Open story** opens it, and **Copy link** copies the full URL (hover either to see it).
- On the News page the sidebar's **Monitor** block filters to High Impact, Last Hour or Watchlist stories; it's hidden on other pages. The watchlist and markets lists stay on every page.
- High-impact headlines trigger a macOS notification. Turn this off under **View › Alerts for High-Impact Headlines**.

## Watchlist

Type a ticker into **+ add ticker** in the sidebar and press Enter. Any Yahoo Finance symbol works: `NVDA`, `BRK-B`, `7203.T`, `ASML.AS`. Tickerkite checks the symbol exists and looks up the company name.

- Each ticker shows its price, day change and sparkline. Click it for the full chart, momentum and "what moved it", the same as the markets below it. Hover and click **×**, or select it and press Delete, to remove it.
- Stories that mention your tickers get a green **★ NVDA** tag. **Watchlist** in the sidebar shows only those stories.
- A story counts as a mention when it uses the ticker in capitals (`NVDA`, `$NVDA`) or the company's short name ("Nvidia"). One- and two-letter tickers only count as `$F` or `(F)`, so "F-35" isn't a Ford story.
- A new story about one of your tickers sends a notification whatever its impact score. Turn this off under **View › Alerts for Watchlist Headlines**.
- For US stocks, the ticker's view also shows a **Company** section under the key numbers:
  - **Next earnings date**, from Nasdaq. The label says whether the date is confirmed or a Zacks estimate. When Nasdaq has no future date, Tickerkite estimates it from the company's past filing dates and labels it **ESTIMATED**.
  - **Valuation**: market cap, P/E (delayed price ÷ trailing-twelve-month diluted EPS) and price/sales, plus where today's P/E sits in its 5-year range.
  - **Fundamentals**: TTM revenue, net income, EPS, gross and operating margin, cash, total debt and shares outstanding.
  - **The last 8 quarters**.
- **Company page (DES)** Overview, top to bottom. Each section loads on its own and a failed source shows a plain message in that section only:
  - **Key financials**: market cap, P/E and P/S, then revenue, gross margin, operating margin, net income, diluted EPS (all twelve months to the latest quarter, each against a year earlier), free cash flow, cash, debt and net debt/net cash. It names the period end and links the 10-Q or 10-K it comes from. Free cash flow (operating cash flow minus capital spending) is the latest fiscal year only, because 10-Qs report cash flow year-to-date. A line the company stopped reporting shows "—", never an old period. Banks have no revenue or gross margin line in this data.
  - **Last earnings**: report date, EPS against the consensus (beat, miss or in line, surprise %), the filed quarter's revenue and EPS against the same quarter a year earlier, the last 4 quarters' surprises, the stock move around the report, the next report date, and a link to the earnings 8-K (item 2.02). The consensus and surprise table are Nasdaq's, usually on adjusted EPS, so they can differ from the GAAP EPS in the filing; there is no revenue consensus. The filed quarter is matched to the quarter reported: if the 10-Q or 10-K isn't in yet it says so instead of showing the previous quarter. The stock move is the last close before the report date to the first close after it (so it covers a before-open or after-close release plus about a day of ordinary movement). Fourth-quarter figures are the full year minus nine months.
  - **Compared with peers**: this company's P/E, EV/Sales, EV/EBITDA and P/S against the peer median, linking to the Comps tab.
  - **Latest headlines** (and the **News** tab): Tickerkite's own feed merged with Google News results for the last 30 days, duplicates removed, newest first, with source and time. Google results are cached for about an hour; links open in your browser.
- **Comps** tab (key 3): the company against about 6 peers, with market cap, P/E, EV/Sales, EV/EBITDA, P/S, revenue growth (twelve months against the twelve before, restated figures) and operating margin, a peer median row (the company itself left out) and the company's premium or discount to the median for each multiple. Default peers are the same Nasdaq industry, closest by market value (log distance), skipping the company's other share classes, preferreds, units, warrants and names without current 10-Q/10-K figures (the next candidate is taken); if the industry has too few it fills from the same sector. Type a ticker and press **Add peer**, click **×** to remove one, or **Reset to default peers**; the list is saved per symbol in `companyextra-peers.json`. Click a peer to open its page. Multiples are today's price against the latest filed twelve months; a loss or missing figure shows "—", and EV multiples are blank for Financials. SEC data is fetched about 4 requests a second with the contact User-Agent; only the extracted figures are cached for 24 hours (`companyextra-funds.json`, `companyextra-screener.json`). Nasdaq's industries can be coarse (Apple's is "Computer Manufacturing"), and the peers it gives are not always like-for-like; use Add peer to fix that.
- **Notes** tab (key 8): your own free-text note per ticker, private to this Mac, saved as you type in `company-notes.json`; the Overview shows it under "Your note".
- Fundamentals come from SEC EDGAR 10-Q/10-K filings (free, no key). Tickerkite caches them for 24 hours in `company-cache.json`.
  - The fourth quarter only appears inside the annual report, so it's worked out as the annual figure minus the first nine months, marked `*`.
  - Per-share figures are adjusted for stock splits.
- The SEC asks apps to send a contact email with each request. The first time you open a stock, the section asks for one. Tickerkite sends it only to sec.gov and saves it in `prefs.json` (`secContact`).
- ETFs, crypto, futures and non-US stocks show "No SEC filings for this symbol" instead of the Company section.
- **View › Edit Watchlist…** opens `watchlist.json`. Edit `terms` to change which words count as a mention, for example `["Nvidia", "Jensen Huang"]` or, for Target, `["Target Corp"]` so "inflation target" doesn't match. Tickerkite picks up the change as soon as you save.

## Scorecards

Choose **Macro › Scorecards** at the top (or ⌘⌥2; ⌘⌥1 goes back to News). Each tab scores one asset class from 0 to 100 for the next 6–12 months: **Stocks, Bonds, Commodities, Real Estate, Crypto, Alts** (gold and precious metals). 50 is neutral; higher means conditions are more supportive of that asset. Keys `1`–`6` switch tabs, `↑` `↓` move through indicators.

- **53 indicators in 8 sections:** Growth, Inflation, Labor, Rates & Fed, Credit & Conditions, Consumer & Housing, Markets and Global. Data comes from the St. Louis Fed (FRED, no key needed) and Yahoo Finance, refreshed every 6 hours or with **UPDATE DATA**.
- **Each row** shows the latest reading, where it was 6 months ago, its trend, where it sits in its own history, and how many points it adds to or takes from the selected score.
- **Pushing up / pulling down** lists the biggest drivers of the score.
- **What changed** explains a score move: the total change over the last week (**1W**) or month (**1M**) and the indicators that moved it most, with each one's value then → now and the points it added or took away. Click one to open it. Rows in the main table tagged **NEW** got a fresh data point in the last 7 days.
- **Vs the average of all six** ranks the assets against each other. Even when everything scores low, it shows which are least and most exposed.
- **Regime** plots growth against inflation (Goldilocks, Reflation, Slowdown, Stagflation) from the direction of the last 6 months. Click the box for the **regime path** in the right pane: where growth and inflation were heading at each of the last 24 month-ends, drawn as one line across the four quarters that brightens toward today. It plays once when opened; **REPLAY** runs it again, and clicking a month on the strip underneath jumps to it. Past months use today's revised data.
- **Inflation mode** shows how far the weights have shifted for an inflation-driven market (below).
- **Click any indicator** for its history with recessions shaded, and its effect on all six outlooks. Market indicators link to the full price chart.

### How the score is built

1. Every indicator gets a **level** reading (where today sits in the last 10 years) and a **trend** reading (how its 6-month change compares with past 6-month changes). Both run from −1 to +1 and are mixed 35% level / 65% trend.
2. Every indicator feeds one **factor**: growth, inflation, labor, yields, Fed policy, credit, financial conditions, dollar, market stress, consumer, global, or the asset's own price trend.
3. Each asset weights each factor from −2 to +2. Rising inflation is −1 for stocks, −2 for bonds and +2 for commodities, for example. A factor's weight is split across its indicators, so inflation having 7 indicators doesn't make it count 7 times.
4. The weighted average is stretched (×1.5) and mapped to 0–100.
5. **Inflation mode.** Stocks and bonds usually move apart: bad news means rate cuts, so bonds rally. When inflation is the main worry (the 1970s, 2022), bad news means higher rates and both fall together. Tickerkite measures inflation pressure from the inflation indicators and blends toward a second set of weights, `inflationary`, as it rises. In that set, bonds lose their credit as a hedge and inflation and rising yields hurt stocks and bonds more. `inflationMode.center` and `width` set where the switch happens. To turn it off, set `"inflationary": {}`.

Tune everything in **View › Edit Scorecard Weights…** (`scorecard-weights.json`). Tickerkite recalculates as soon as you save. **Reset Scorecard Weights to Defaults** undoes your changes. The math is in `src/macro/score.js` and the indicator list in `src/macro/indicators.js`.

### Backtest

`node scripts/backtest.js` downloads about 30 years of data, scores every month since 2007, and compares each score with that asset's return over the following 12 months (SPY, IEF, DBC, VNQ, BTC, GLD with dividends). Add `--cache file.json` to reuse the download. It also prints the scores at turning points (2008, 2020, 2022) and runs an experimental contrarian weighting.

What it showed (October 2026):

- Higher scores were followed by better returns for stocks, bonds, commodities and real estate on average, but the link is weak: correlations of 0.05–0.2. Crypto and gold showed none.
- Inflation mode improved bonds (0.15 → 0.19) and the relative ranking (top minus bottom asset +0.6% → +3.7% a year), and got bonds right in 2021–22.
- **The scorecard is most bearish near market bottoms** (November 2008, April 2020, June 2022), when conditions look worst but prices have already fallen. Treat very low scores as "conditions are bad", not "sell".

It uses today's revised data and overlapping 12-month windows, so treat it as a sanity check, not proof.

**Limits:** free data only. There are no consensus forecasts, so the scorecard can't show "CPI came in hotter than expected." FRED keeps only 3 years of the credit-spread history, so those rows compare against 3 years. China has no good free monthly data; exports (several months behind), Chinese stocks and copper stand in. Past scores (the 12-month line and the 1- and 3-month changes) use today's revised data, so they can differ slightly from what the scorecard would have shown at the time. The scores summarize conditions; they are not a forecast or investment advice.

### Recession odds

Under the regime box, **RECESSION ODDS · 12 MONTHS** shows the chance of a US recession 12 months from now from the classic yield-curve probit: P = Φ(a + b × spread), where spread = 10-year minus 3-month Treasury yield (FRED `GS10` − `TB3MS`, monthly since 1953) and the outcome is the NBER recession flag (`USREC`) 12 months later. Tickerkite fits a and b itself by maximum likelihood on every month whose outcome is known, and refits on each daily refresh (cached in `recession-cache.json`). The latest reading uses the daily `T10Y3M` (30-day average) when it is fresher than the monthly data; the detail pane says which. The Sahm rule (`SAHMREALTIME`, triggered at 0.50) is shown alongside as a second signal.

Click the box for the right-pane detail: probability history with recessions shaded and the 30% threshold, the spread history, the fitted parameters and range, the base rate, and the track record. A warning is a run of months at or above 30%; it catches a recession that starts 0–24 months after the run begins (lead = months between them). A run with no recession within 24 months is a false alarm; one that started less than 24 months ago is pending. As of October 2026 it caught 7 of the 10 recessions since 1957 (missing 1957, 1960 and 1990), with a 9-month average lead, and gave 2 false alarms (1966, 2022–24).

The track record is in-sample (the model is fitted on the same history), so it flatters the model. The curve says little about timing within the window and nothing about anything else. The code is `src/recession.js`.

### Decile board

**OUTLOOK | BOARD** at the top right of the Scorecards page (or `B`) switches to the board: all 53 indicators in eight columns (Growth, Inflation, Labor, Rates & Fed, Credit, Consumer & Housing, Markets, Global), each tile ranked **D1–D10 against its own full history**.

- **Direction-aware:** D10 is always the best tenth of history for the economy and D1 the worst. Direction is the indicator's `sign` times whether more of its factor is good (growth, labor, credit, easier Fed and conditions, consumer, global and each asset's own trend are good; inflation, higher yields, a stronger dollar and market stress are bad). So low unemployment and low inflation rank high. Override with `good: 1` or `-1` on an indicator in `src/macro/indicators.js`.
- **Each tile** shows the latest value with ▲/▼ against the prior reading, its decile and the month. Colors run from red (1) to green (10). Striped tiles are stale, and tiles more than 400 days old don't count toward the section score.
- **Scores:** each column's number is the average percentile of its tiles (0–100, 50 = typical), and the gauge is the average of the eight columns.
- **Rank against:** ALL, 50Y, 30Y, 20Y, 10Y or 5Y, or drag the timeline's handles. The left handle sets where each indicator's history starts. Pull the right handle back to see the board as of that month; **BACK TO LATEST** returns to today. With a preset, the window keeps its length as the right handle moves. Recessions are shaded on the timeline. A series that starts later than the range uses all it has, and the detail pane says from when.
- **Click a tile** for its value, decile, "Nth percentile of N readings since YEAR" and which way is better, the prior reading and a year ago, the source, **OPEN ON FRED** (or the price chart for Yahoo series), and its full history with recessions shaded and the ranked range highlighted. Arrow keys move between tiles.

The board needs longer history than the scorecard's 10 years, so it downloads its own copy the first time you open it: every FRED series from its first observation and Yahoo daily closes back to 1928 (a few seconds). It's transformed exactly as the scorecard does it (year-over-year, vs 200-day and so on), cut to one reading per month (the last of each month, so daily and monthly series rank against comparable histories), cached in `board-cache.json` and refreshed at most daily, or with **UPDATE DATA**. Some history is short: GDPNow starts in 2011, PPI in 2010, the dollar index in 2006 and the credit spreads in 2023 (FRED's limit).

Readings are dated by the period they cover and use today's revised data, so the board as of a past date shows what that data says now, not what was known then. The math is in `src/macro/board.js` (tests in `test/board.test.js`), the download in `src/board.js` and the view in `renderer/board.js`.

## Markets

The Markets page (⌘⌥4) is a heatmap of what's leading and lagging, in three sections:

- **US sectors**: the 11 S&P sector ETFs (XLK, XLC, XLY, XLF, XLI, XLV, XLP, XLE, XLB, XLU, XLRE), sorted best to worst.
- **Global markets**: S&P 500, Nasdaq, Russell 2000; Euro Stoxx 50, FTSE 100, DAX; Nikkei 225, Hang Seng, Shanghai, Sensex; and EEM for emerging markets.
- **Style**: growth vs value (IWF/IWD), large vs small caps (IWB/IWM) and equal- vs cap-weight S&P (RSP/SPY), each with the spread between them.

Tiles are green or red by return, darker the bigger the move relative to the period. Switch periods with the buttons or keys 1–9 (1D, 1W, 1M, 3M, YTD, 1Y, 3Y, 5Y, 10Y); each period has its own color scale. Click a tile for the right pane: a RETURNS table (TOTAL, plus PER YEAR annualized for 3Y/5Y/10Y), how far back the history goes, the 52-week high with its date and your distance from it, and a PRICE HISTORY chart (1Y/3Y/5Y/10Y/MAX, daily closes for 1Y, weekly beyond, last point at the live price, dashed line at the 52-week high). Click the tile again, press Enter, or use "Open chart" for the full price chart. A period longer than a symbol's history shows —.

**Sector rotation** sits under the sector tiles: a chart of the 11 sector ETFs against the S&P 500 (SPY), from weekly closes. Across is *strength*: the sector's price ÷ SPY's, its 4-week average as a percentage of its 26-week average, so above 100 means it has been beating the index lately. Up is *momentum*: that strength as a percentage of its own 8-week average, so above 100 means the strength is still rising. The four quarters are **Leading** (ahead and gaining), **Weakening** (ahead, losing ground), **Lagging** (behind and falling back) and **Improving** (behind, catching up); sectors tend to travel clockwise through them. Each dot is a sector today and its tail is the last 4, 8 or 12 weeks; the lists beside the chart name the sectors in each quarter. Click a dot or a name to select the sector. This is a plain version of a relative rotation graph, not the commercial RRG formula, and it uses the weekly history the page already keeps. The math is `rotation()` in `src/markets.js`.

**Breadth** ("how many companies are taking part") sits under the rotation chart. It answers whether a market move is broad or carried by a few big names, using the roughly 440 companies of the Sector map. For each trading day it counts the share of companies that rose, the share trading above their own 50-day average, new 20-day highs minus new 20-day lows, and an equal-weight index against a cap-weighted one. The ribbon is one column per day, colored by the 10-day average share rising (red when few rose, gray at about half, green when most did), with the share above the 50-day average drawn as a line and marks at 70% (stretched) and 30% (washed out). Below it is the average stock minus the index: above zero means the move is broad, below zero means a few big names lead. Pick 3M, 6M or 1Y and a sector, hover a day for its numbers, and read the three stat tiles and the plain-English reading. Cap weights are today's market values scaled back by price. The data is the shared price history described under the Sector map. The math is `src/breadth.js` (tests in `test/breadth.test.js`), the chart is `renderer/breadthchart.js` and the history loader is `renderer/maphistory.js`.

Tickerkite downloads one year of daily prices per symbol from Yahoo Finance and computes every period locally; the full weekly history (for 3Y+ and the long chart) is downloaded once a day and kept in `markets-history-cache.json` (long returns are measured from the last weekly close before the start date). It refreshes every 5 minutes while the US market is open and every 30 minutes otherwise (only after you first open the page), and keeps the last result in `markets-cache.json` in the app's data folder so the page opens instantly. Returns are price returns in each market's own currency, ignoring dividends.

**Across assets** adds a row of tiles for long Treasuries, high-yield credit, gold, oil, broad commodities, the dollar, bitcoin and real estate (TLT, HYG, GLD, USO, DBC, UUP, BTC-USD, VNQ), and under it **How they move together**: a correlation matrix of daily moves. Warm squares moved together, cool squares moved opposite, dark ones ignored each other. Switch between **Assets** (11 funds across stocks, bonds, credit, commodities, the dollar, bitcoin and real estate) and **Sectors** (the 11 sector funds), and between the last month, 3 months and year. Hover a square for a plain-English reading. Click one for the pair in the right pane: the reading for each window, the rolling 3-month correlation through the year, and a dot for each day's pair of moves with the line of best fit. Beside the matrix: what moves most with the selected asset, its best offsets, and the pairs whose relationship changed most between the last year and the last month. All funds are US-listed so their days line up; bitcoin's day ends at midnight UTC, so its readings are approximate. The math is `alignedReturns()`, `correlations()` and `pairDetail()` in `src/markets.js`.

## Sector map (MAP)

Under **MARKETS** (⌥H, or `MAP` in ⌘K). A treemap of 11 US sectors: each rectangle's **area is market value** and its **color is the return** over the period you pick (1D, 1W, 1M, 3M, YTD, 1Y; keys 1–6), green up and red down. **Click a sector** (or scroll in over it, or click its row on the right) and it opens into its 40 largest companies, sized and colored the same way; **Esc**, scrolling out or **‹ ALL SECTORS** comes back, and ← → step through the sectors. Click a company for its price, market value, share of the sector and return over every period; click it again (or Enter) for the full chart, or open its Company page. ↑ ↓ walk the companies best to worst.

**3D** (the 2D / 3D switch, or key D) stands the map up into blocks: height is the size of the move, up or down, so the big movers stick out even when they are small companies. Drag to turn and tilt it.

- **Who is on the map:** Nasdaq's stock screener (free, no key, one download twice a day) lists every US-listed stock with its sector, industry and market value. Tickerkite keeps the 40 largest per sector (440 companies, about $78 trillion), counts two share classes of one company once (GOOGL and GOOG), drops preferreds, notes, units and warrants, and includes foreign companies listed in the US (TSM, ASML, Toyota). The sectors are Nasdaq's own, which differ from the S&P ones on the Markets page: Visa and Procter & Gamble sit in Consumer Discretionary, Tesla in Industrials. Berkshire Hathaway has no Nasdaq sector and is placed in Finance by hand; Nasdaq's small "Miscellaneous" group is left out.
- **Prices:** Yahoo Finance (delayed), 20 companies a request: the latest price and prior close on every refresh (5 minutes while the US market is open, 30 otherwise, only after you first open the page), and the closes a week to a year back once a day (`map-refs-cache.json`). Market values are Nasdaq's, scaled by the price change since its list was made.
- **Sector return:** the companies' combined value now against their combined value at the start of the period, so big companies count for more. It covers the 40 shown, not the whole sector.
- Colors saturate at a ±3% move for a company over 1D (±6% 1W, ±12% 1M, ±20% 3M, ±35% YTD, ±50% 1Y) and at half that for a sector; the scale is printed under the map.

**Replay** (the REPLAY button) plays the map through past trading days. The controls are play/pause, a scrubber, the date, a speed of 1×, 2× or 4× (4 trading days a second at 1×), a span of 1M, 3M, 6M or 1Y, and a mode: **Each day** colors every rectangle by that day's move, **Since the start** colors it by the cumulative move from the first day (on a wider color scale). Sizes stay at today's market values. It works in 2D and 3D, on the sector overview and inside a sector. A small equal-weight line shows where in the move you are; click it to jump there. Keys: Space plays or pauses, ← and → step a day, Home and End jump to the ends, Esc leaves. It pauses when the window is hidden.

- **Shared price history:** replay and the Markets breadth chart use one dataset, about 312 trading days of daily closes for every company on the map plus SPY, from Yahoo Finance (20 symbols a request, two requests at a time). It is kept in `sectormap-history.json` (about 0.8 MB) and downloaded at most once a day, after the US close, the first time you open the Markets or Sector map page. 312 days means a 1-year view still has a 50-day average from its first day.

The code is `src/sectormap.js` (data), `renderer/map.js` and `renderer/map.css` (drawing and replay), `renderer/maphistory.js` (loads the history) and `renderer/treemap.js` (the squarified layout and 3D drawing order).

## Mergers and acquisitions (MA)

**Markets › M&A** (⌥Q) lists the deals for US-listed companies over the last three years and charts the state of the deal market. Everything comes from SEC EDGAR (public domain, no key).

**What counts as a deal.** A company listed in the US has to file with the SEC when it is being bought: a tender offer (Schedule TO-T), a merger proxy (PREM14A, then DEFM14A when the vote is set) or a going-private statement (Schedule 13E-3). Tickerkite finds those with EDGAR's full-text search and folds every filing about one target into one deal. Deals where neither side files with the SEC (a private company buying a private company) are not here.

**Filters.** Date frame (3M to 3Y, or custom dates), sector, sub-sector, size, deal type (merger, tender offer, going private, SPAC merger), status (in progress or past) and a search box for target, buyer, ticker or industry. SPAC mergers are left out unless you switch them on. Filters are remembered.
- **Sector** is Tickerkite's grouping of the target's SIC industry code into 11 sectors; **sub-sector** is the SEC's own name for that code (for example "Pharmaceutical Preparations").
- **Size** is the *transaction valuation* in the filing's fee exhibit: the SEC charges a fee on the value of the deal, so the filing has to state it. It is the value of the shares being bought (equity value), not enterprise value, and it needs the contact email the Company page asks for, because www.sec.gov refuses apps that don't give one. Sizes are read in the background, newest deals first, two deals at a time (the SEC answers "too many requests" if we go faster), so the first full read takes a while. If the SEC does refuse, reading resumes by itself 10 minutes later.
- **Date** is the deal's first SEC filing, usually days to weeks after the announcement.
- **Gap to offer** (deals in progress that state an offer price per share and have a ticker): how far the stock trades below the offer, as (offer minus last price) divided by last price. Under 2% means the market expects the deal to close; 2% to 8% means some doubt or a long wait; above 8% means the market doubts it; a negative gap means the stock is above the offer, so traders expect a higher bid. It shows as a "Gap to offer" column in the deal table (widest layout only), as a block in the deal's right pane, and the **Open offers only** chip filters to these deals. Prices come from Yahoo and refresh every 15 minutes. The gap is not annualised because the free data has no expected closing date. Gaps outside -40% to +80% are hidden as unreliable. The offer price is read from the SEC fee exhibit, so cash-and-stock deals and deals with price adjustments can show a misleading gap.
- **Stage** is read from the filings (preliminary proxy, vote scheduled, tender offer filed). **In progress** means a filing in the last 90 days. The page cannot tell a completed deal from an abandoned one.

**Charts** (all follow the filters except the last):
- **Market pulse:** five measures (new deals a month, disclosed value, deals of $1B+, the typical deal size, closings reported), each placed inside its own three-year range with a marker for a year ago, and a one-line reading: busy, about normal or quiet.
- **New deals by month:** three years of monthly bars by deal type, with a 3-month average and the number of closings reported in 8-Ks (Item 2.01, all sectors). **Value** switches the bars to disclosed dollars. Click a month to show only its deals.
- **Every deal in your date frame:** one circle per deal by date and size (each gridline is ten times the one below), colored by sector, with deals of undisclosed size along the bottom. Click a circle to open the deal.
- **Open offers: gap to the offer price:** a lollipop chart of deals in progress, widest gap first, up to 24 rows, colored by the readings above.
- **How big the deals are:** the share of deals in each size step against the period before.
- **Where the deals are:** sectors by quarter, darker for more; click a square to filter to it. It names the sector gaining the most ground.
- **What companies spend on acquisitions:** cash paid for acquisitions by every SEC filer, by fiscal year since 2010, from the XBRL frames API, with the number of companies spending $1B+. This one is not filtered, counts cash deals when they close, and includes purchases of private companies.

**Alerts.** The ALERTS button in the page header opens a small panel: switch alerts on, always alert for watchlist tickers, and pick sectors, deal types and a minimum size. A new deal that matches sends a macOS notification, which also lands in the Alerts inbox under DEALS; clicking it opens this page. Only deals first filed with the SEC in the last 10 days alert, each at most once. SPAC mergers never alert. A deal with no stated size waits until its size is read when a minimum is set. At most 5 notifications go out per check, and switching alerts on never floods you with old deals. Settings and the deals already seen are kept in `mna-alerts.json`.

Click a deal for the right pane: buyer, size, offer price per share, sector, and every filing with a link. The data is cached in `mna-cache.json` and re-checked every 6 hours (only the last few days are re-read). The code is `src/mna.js` (EDGAR, deal grouping, fee exhibit, quotes and the gap), `src/mna-alerts.js` (alert rules and notifications, tested), `renderer/mnastats.js` (filters and statistics, tested), `renderer/mna.js` (page), `renderer/mnacharts.js` (charts) and `renderer/mnaalerts.js` with `renderer/mnaalerts.css` (alerts panel).

## Sectors (SEC)

**SECTORS** (⌥N, code SEC) is its own tab in the top bar. A row of sector tabs across the top of the page picks a sector (click, or ←→ / `[` `]`; the choice is remembered), and each one opens the same deep dive: how the sector trades as a group against the S&P 500, its sector ETF and one thematic ETF, its sub-sectors, where the value sits, who leads and lags, its deals and its headlines. Periods are 1D, 1W, 1M, 3M, YTD, 1Y and 3Y (keys 1 to 7). **FIN** in the ⌘K bar (and any old link or saved last page pointing at the Fintech page) opens the Fintech deep dive; ⌘K also finds each sector by name ("Sectors: Energy").

**The sectors**, in picker order (↳ marks a carve-out: a deep dive inside a bigger sector whose companies also stay in that sector):

| Sector | Who | Sub-sectors | Benchmarks |
|---|---|---|---|
| Technology | S&P 500 IT + SNOW, NET, ZS, MDB, SHOP, TEAM | Application software · Infrastructure & security software · Semiconductors & equipment · Hardware & storage · Networking & communications · Electronic components & instruments · IT services & internet infrastructure | SPY, XLK, RSPT, IGV, SMH |
| ↳ Semiconductors | 60 hand-picked, US-listed foreign chip makers included (TSM, ASML, ARM, STM, UMC, TSEM, NVMI, CAMT) | Chip designers (fabless) · Foundries, IDMs & packaging · Equipment & materials · Memory & storage · Analog, power & MCUs · EDA & chip IP | SPY, XLK, SMH, SOXX, XSD |
| Communication services | S&P 500 + SPOT, RBLX, PINS, SNAP | Search & social · Streaming & entertainment · Video games · Telecom & wireless · Cable & satellite · Advertising, broadcasting & publishing | SPY, XLC, RSPC, IYZ, SOCL |
| Financials | S&P 500 + ZION, EWBC, WAL, ALLY, OWL | Big banks · Regional banks · Investment banks & brokers · Asset managers & custody · Exchanges & data · Payments & consumer finance · P&C insurance & reinsurance · Life & health insurance · Insurance brokers | SPY, XLF, RSPF, KRE, KBE, KIE |
| ↳ Fintech | 68 hand-picked (below) | eight, below | SPY, XLF, FINX, ARKF, IPAY |
| Real estate | S&P 500 + SLG, VNO, REXR, CUBE, AMH, SUI, GLPI | Data centers & towers · Residential · Industrial & self-storage · Retail · Health care · Office · Hotels, casinos & timber · Real estate services | SPY, XLRE, RSPR, VNQ, REM |
| Health care | S&P 500 + ALNY, INSM, BMRN, NTRA | Pharmaceuticals · Biotechnology · Medical devices & supplies · Life science tools & diagnostics · Managed care · Providers & services · Distributors | SPY, XLV, RSPH, XBI, IHI |
| Energy | S&P 500 + LNG, EPD, MPLX, FTI, NOV | Integrated oil & gas · Exploration & production · Equipment & services · Refining & marketing · Midstream & LNG | SPY, XLE, RSPG, XOP, AMLP, OIH |
| Utilities | S&P 500 + TLN, WTRG (Vistra and Constellation moved to independent power) | Electric utilities · Multi-utilities · Independent power & nuclear · Gas & water | SPY, XLU, RSPU, NLR, ICLN |
| Materials | S&P 500 + SCCO, AA, MP, CLF | Chemicals · Industrial gases · Metals & mining · Construction materials · Packaging & paper | SPY, XLB, RSPM, XME, GDX |
| Industrials | S&P 500 | Aerospace & defense · Electrical equipment · Machinery · Building products & construction · Conglomerates & distributors · Commercial & professional services · Freight, rail & logistics · Airlines & passenger transport | SPY, XLI, RSPN, IYT, PAVE |
| ↳ Aerospace & defense | 34 hand-picked, mid-caps included (KTOS, AVAV, MRCY, CW, BWXT, CACI, BAH, SAIC, PSN) | Defense primes · Commercial aerospace & engines · Defense electronics & IT · Space · Shipbuilding, nuclear & vehicles · Drones & new defense | SPY, XLI, ITA, XAR, PPA |
| Consumer discretionary | S&P 500 | Internet & broadline retail · Autos & parts · Home improvement & specialty retail · Apparel, footwear & luxury · Travel, leisure & casinos · Restaurants · Homebuilders & household durables | SPY, XLY, RSPD, XRT, ITB |
| Consumer staples | S&P 500 + BJ, USFD | Big-box & grocery retail · Beverages · Packaged food · Household & personal care · Tobacco · Agricultural products | SPY, XLP, RSPS, PBJ |

**Who is in a sector.** For the eleven GICS sectors the backbone is Wikipedia's list of S&P 500 companies with each one's GICS sector and sub-industry: the same page, parser (`src/multiples-math.js` `parseConstituents`) and cache (`multiples-universe.json`, re-read weekly) as the valuation history. Sub-industries are grouped into the sub-sectors above (mostly GICS industries; the biggest ones are split, such as software vs semiconductors vs hardware in Technology). A sub-industry nobody listed lands in the sector's fallback sub-sector and is named in the data health row. Two share classes of one company count once (GOOGL, not GOOG). A few important non-S&P 500 names are added by hand. Palantir is left out of Aerospace & defense on purpose (it is a software company and, at about four times Lockheed's value, would swamp the index); Energy Transfer is left out of Energy because Nasdaq's screener gives it no market value. **To change a sector, edit `src/sectors-universe.js`**: its sub-sectors (each lists the GICS sub-industries it takes), `symSub` (move one company), `addons` (extra names), `rows` (the hand-picked lists), benchmarks, deal rule and news themes. Sub-sector colors come from a fixed palette by position, so each sub-sector keeps its color.

**Fintech** keeps its own hand-picked list in `src/fintech-universe.js`, unchanged: Nasdaq's industry labels are too loose (they would pull in banks, data processors and software firms that are not fintech), so each company is chosen and given one of eight sub-sectors: Payments & networks, Lending & BNPL, Digital banks, Brokerage & wealth, Crypto & digital assets, Market infrastructure & data, Financial software and Insurtech. To change it, add or remove a row there (symbol, sub-sector, a fallback name and a regex for the names headlines use). The Fintech deep dive looks and behaves as the old Fintech page did.

**Sections** (the same for every sector).
- **Tiles:** the sector index, how it did against the S&P 500 and against its sector ETF, the total market value, the best and worst sub-sector, and the share of companies up.
- **Trends:** the sector index rebased to 100 against the S&P 500, the sector ETF and one other ETF of your choice, with a small chart for each sub-sector.
- **Breakdown:** a treemap of the companies by market value, colored by return (click a sub-sector to open into it), and a table of every sub-sector with its return, best and worst company and size.
- **Leaders and laggards:** the best and worst companies over the period.
- **M&A:** deals per quarter by sub-sector, totals, and the latest 25 of the sector's deals.
- **News and themes:** headlines that name one of the sector's companies or touch one of its themes, for the last 24 hours or 7 days.
- **Right pane:** click a company, sub-sector, deal or story for detail.

**How the index is built.** Two indexes, both started at 100: **value-weighted** (bigger companies count more, by market value; the headline one) and **equal-weighted** (every company counts the same). Each day's index move is the weighted average of that day's company moves, chained from day to day, so a company that lists later joins on its second trading day and never changes the past. A missing close is carried forward for up to 5 trading days. A company with no market value on Nasdaq (Brown-Forman, for one) counts only in the equal-weighted index.

**Where the data comes from.** Names and market values from Nasdaq's stock screener (one download serves every sector for 12 hours); about three years of daily closes from Yahoo (20 symbols a request, two requests at a time, one sector at a time), downloaded once a day after the US close (or when a sector's list gains a name), plus the last 5 days at most every 10 minutes while the page is open. **Nothing is downloaded until a sector is opened**, and each sector has its own cache: `sector-<id>-cache.json` (Fintech keeps `fintech-cache.json`), about 150–460 KB each. Each opened sector has a row in the data health light. Deals come from the M&A page's SEC data (no extra downloads).

**How deals are picked.** A deal belongs to a sector when the target or a buyer is on its list, or when the target's SEC industry code (SIC) says so: each sector maps codes or code ranges to sub-sectors (Energy: 1311 to exploration, 1381–1389 to services, 2911 to refining, 4612/4613 and 4922/4923 to midstream; Real estate: 6798 REITs, sorted into a property type by the name; and so on). Broad codes count only with a sector word in the name (Aerospace & defense takes software, engineering and satellite-communications codes only from defense-, space- or drone-named firms; Semiconductors takes machinery and storage codes only from chip-named ones). SPAC mergers are left out unless the SPAC's name fits the sector. Fintech keeps its rule: the codes 6099, 6141, 6153, 6159, 6162, 6163, 6211, 6282, 6200 and 6231 count on their own; 7371–7374, 6331, 6411 and 6021/6022/6035/6036 only with a fintech word in the name; crypto names count under any code. **The limit:** only deals where the target files with the SEC are here (the same limit as the M&A page), and the classification is a rule on codes and names, so a few deals are missed or wrongly included.

**How headlines are picked.** A story is a sector's when it names one of its companies ($TICKER, "(NYSE: TICKER)" or the company's name) or touches one of its core themes (AI and data centers, export controls, OPEC, LNG, GLP-1, drug pricing, the defense budget, space, power demand, food prices…). Company names come from a hand-written alias for the big and awkward ones (Alphabet → Google, Meta → Facebook, Instagram) and otherwise from the company's name without its legal suffix; a name that is also an ordinary word or place ("Target", "Southern", "Boston", "Federal") only matches in full or with a company-like word after it ("Target shares"). Other themes (rates, tariffs, deals) only tag stories that already count.

The code is `src/sectors-universe.js` (sectors, sub-sectors, add-ons, benchmarks, deal and news rules), `src/sectors.js` (S&P 500 list, universes, Nasdaq caps, Yahoo closes, caches, IPC), `renderer/sectorstats.js` (returns, indexes, sub-sector statistics, deal rule, headline filter, name aliases; tested), `renderer/sectors.js` with `renderer/sectors.css` (page), `src/fintech-universe.js` and `renderer/fintechstats.js` (Fintech's list and rules), `src/fintech.js` (old exports, kept for compatibility), and `test/sectors.test.js`, `test/fintech.test.js` and `test/fintechstats.test.js`.

## Valuation history (Screener filter)

The Valuation lows page is gone; its engine stays because Sectors and the Screener use it. It keeps a daily history of seven multiples (P/E, P/S, P/B, P/FCF, EV/Sales, EV/EBIT, EV/EBITDA) for current S&P 500 companies. Fundamentals count only from the date their SEC filing was made, using the first-reported values. The Screener's **P/S 5Y %ILE** column comes from it: where today's price/sales sits in the company's own last five years (0 = at its 5-year low, 100 = at its high). Only S&P 500 names have a value. Data: Wikipedia's List of S&P 500 companies (re-read weekly), SEC company facts and Yahoo daily prices since 2009. The code is `src/multiples.js` and `src/multiples-math.js` (tested in `test/multiples.test.js`).

## Countries (CTRY)

Every country's stock market, shown through its US-listed country ETF and measured in US dollars. 44 countries in three groups (Developed 22, Emerging 19, Frontier 3): SPY stands for the United States, and each other country has an iShares, Global X or similar single-country fund. Open it from the **MKT** tab, with ⌘K **CTRY**.

**Views** (second row, or keys `1` / `2`):
- **TABLE** has one table per group with a summary line (median 1Y return, median distance below the high, how many are up over 1Y). Click a column header to sort (default 1Y). Columns: CODE, COUNTRY, 1D, 1M, YTD, 1Y, VS US (1Y minus SPY, in percentage points), FX 1Y (the local currency against the dollar; + means the local currency got stronger), BELOW HIGH (distance under the all-time high) and %ILE (how unusual that distance is: the share of the ETF's own weeks that were closer to a high).
- **RANKING** is a bar chart of every country's 1Y return against the US, best first.

Click a row (or use ↑ ↓) for the pane: the big 1Y number, returns over 1D to 3Y, distance from the high and its date, the currency line (rate, 1Y move, and the return in local currency), and a price chart against SPY with 1Y / 3Y / 10Y / MAX buttons and a hover readout.

**Data (free, no key).** Yahoo Finance: daily closes for five years for the ETFs and each country's currency (batches of 20, refreshed at most every 15 minutes while the page is open), and each ETF's weekly history with dividends from inception (once a day). The weekly history makes returns and the all-time high **total return**; where Yahoo has no dividend data the figures are price only.

**Limits.**
- An ETF is a proxy: it holds the large and mid-size stocks of one country, not the whole market, and can differ from the local index. Fees and tracking error apply.
- Returns are in US dollars, so they include the currency's move. Local-currency return is worked out as (1 + USD return) / (1 + currency move) − 1.
- Some ETFs are young, so their longer windows and highs cover a short history. A window longer than the history shows a dash.
- Pegged currencies (HKD, SAR, AED, QAT) show a near-zero FX move. The euro is shared by the euro-area countries.
- Colombia (GXG) and Portugal (PGAL) have no US-listed single-country ETF on Yahoo any more, so they are not shown. Frontier has only the three funds still trading (Vietnam, Argentina, Kuwait).
- Yahoo's endpoints are unofficial and can change or rate-limit without notice; the data-health light shows when the page's data is stale.

**Code:** `src/ctry.js` (fetching, caches `ctry-prices.json` and `ctry-weekly.json`, `ctry:*` channels), `src/ctry-math.js` (returns, total return, drawdown and percentile, currency maths, group stats; tested in `test/ctry.test.js`), `renderer/ctry.js` and `renderer/ctry.css`.

## Commodities (CMDTY)

Futures prices and returns for 27 commodities in six groups: **energy** (WTI, Brent, natural gas, RBOB gasoline, heating oil / ULSD), **precious metals** (gold, silver, platinum, palladium), **industrial metals** (copper, aluminum), **grains and oilseeds** (corn, CBOT and KC wheat, soybeans, soybean meal and oil, oats, rough rice), **softs and lumber** (coffee, sugar, cotton, orange juice, lumber) and **livestock** (live and feeder cattle, lean hogs). Open it from the MKT tab, **View › Commodities** or ⌥A, or type CMDTY in ⌘K.

- **PRICES** (key `1`): one table per group with the last price and its unit, 1D, 1W, 1M, YTD and 1Y changes, a 52-week range bar (the dot is the last close between the year's low and high) and the 5-year percentile (the share of the last five years' daily closes at or below the last one). Each group heading shows the group's median 1M and 1Y change. Click a column header to sort within the groups.
- **RATIOS** (key `2`): copper/gold, gold/silver, gold/WTI, Brent minus WTI, the gasoline crack spread (RBOB × 42 gallons − WTI, $/bbl), corn/soybeans and live cattle/lean hogs, each with its 5-year percentile and a one-year sparkline.
- **Pane**: click a row for the big price and 1D change, the change grid (1D to 3Y), 52-week high and low with their dates, 1Y and 5Y percentile, 20-day realized volatility, and a history chart with **3M / 1Y / 5Y / MAX** buttons (MAX is weekly closes back to 2000 or the contract's start).
- **Keys**: `↑` `↓` move, `[` `]` change the chart range, `1` `2` switch views, `R` reloads.

**Roll caveat.** The prices are Yahoo Finance's continuous front-month futures (`CL=F` and so on). When a contract expires the series switches to the next one, so every return, 52-week range and percentile includes the jump between contracts. The jump is small for most markets and large where the futures curve is steep (natural gas especially). Treat the numbers as a screen, not a total-return record.

Data: Yahoo Finance's chart and spark endpoints through `src/data/yahoo.js`, no key. Five years of daily closes are read once a day and cached (`cmdty-daily.json` in the app's data folder); while the page is open it re-reads the last five days every 15 minutes. Prices are delayed. Cocoa is left out: Yahoo returns a single price and no history for `CC=F`.

Code: `src/cmdty.js` (symbols, cache, IPC on `cmdty:*`), `src/cmdty-math.js` (changes, 52-week range, percentiles, volatility, ratios), `renderer/cmdty.js` and `renderer/cmdty.css` (page, sharing table styles with the Credit page), `test/cmdty.test.js`.

## Verticals (VERT)

**VERT** (page id `vert`) scores eight industry verticals on demand, from free government data on FRED (no key). Two views (1 / 2):

- **BOARD:** one row per vertical: score 0-100 (red to grey to green), change against 3 months ago, and the best and worst signal. Under it, the selected vertical's signals: latest reading with its unit, the month it covers, the 1-year change, a percentile bar, a decile badge (D1-D10) and a trend arrow against 3 months ago. Signals tagged COST are ones where lower is better (wages, diesel, delinquencies, months of unsold homes, mortgage rates).
- **SIGNALS:** every signal from every vertical in one list, strongest first.
- **Pane:** click a signal for its chart (5Y / 10Y / MAX, NBER recessions shaded, median dashed, hover to read values), the value 3 and 12 months ago, why it matters in a sentence, a plain-English line ("87th percentile: higher than 87% of the 491 readings since 1986. That is among the best readings on record for this industry.") and a button that opens the series on FRED.
- **Keys:** `1` / `2` views, `↑` `↓` move through signals, `←` `→` change vertical, `R` reload.

**The verticals** (FRED ids; "y/y" is the change on a year earlier, "3m" the trailing three months added up first, "level" the series as it is; * marks a cost, where lower is better):

| Vertical | Series |
| --- | --- |
| Machining & metal fabrication | IPG332S fabricated metal output (y/y), CAPUTLG332S capacity use (level), A32SNO new orders for fabricated metal (3m y/y), NEWORDER equipment orders ex aircraft (3m y/y), ADEFNO defense capital goods orders (3m y/y), ANAPNO civil aircraft orders (3m y/y), WPU107 fabricated structural metal prices (y/y), CES3100000008* durable-goods wages (y/y) |
| Construction & MEP | TLNRESCONS nonresidential spending, PRMFGCONS factory, PRCOMCONS commercial, PRPWRCONS power (all y/y), CES2023800001 specialty trade jobs, CES6054130001 architecture and engineering jobs, PCU541330541330 engineering services prices (all y/y), CES2000000008* construction wages (y/y) |
| Events & hospitality | RSFSDP restaurant and bar sales, USLAH leisure and hospitality jobs, CES7071000001 arts and recreation jobs, CES7072100001 accommodation jobs, CUSR0000SS62031 ticket prices, CUSR0000SEHB hotel prices, CUSR0000SETG01 airfares (all y/y), CES7000000008* leisure wages (y/y) |
| Freight & logistics | TRUCKD11 truck tonnage, TSIFRGHT freight services index, RAILFRTCARLOADSD11 rail carloads, RAILFRTINTERMODALD11 intermodal, FRGSHPUSM649NCIS Cass shipments, CES4348400001 trucking jobs, PCU484121484121 truckload prices (all y/y), GASDESW* diesel price (level) |
| Housing & residential | HOUST starts, PERMIT permits, HSN1F new home sales (levels), MSACSR* months of new homes for sale (level), MORTGAGE30US* 30-year mortgage rate (level), TLRESCONS residential construction spending (y/y), CSUSHPINSA Case-Shiller home prices (y/y) |
| Healthcare services | CES6562000101 health care jobs, CES6562200001 hospital jobs, CES6562310001 nursing facility jobs, PCU622110622110 hospital prices, PCU621111621111 physician prices, PCU623110623110 nursing care prices, CUSR0000SAM2 medical care CPI, DHLCRC1Q027SBEA health care spending (all y/y) |
| Restaurants & retail | RSFSXMV retail sales ex autos, RSFSDP restaurant and bar sales, USTRADE retail jobs, CES7072200001 restaurant jobs, CUSR0000SEFV food-away-from-home prices (all y/y), UMCSENT consumer sentiment (level), DRCCLACBS* card delinquency (level), CES4200000008* retail wages (y/y) |
| Energy & oilfield | IPG211S oil and gas output (y/y), CAPUTLG211S capacity use (level), CES1021100001 oil and gas extraction jobs, CES1021300001 oilfield support jobs, USMINE mining jobs (all y/y), MCOILWTICO WTI price and MHHNGSP Henry Hub gas price (levels) |

**Scoring.** Each series is transformed as above, then its latest value is ranked against its own history since 1985 (the percentile is the share of past readings at or below it, ties counting half). For a COST series the percentile is flipped, so 100 is always the best reading on record for the industry and 0 the worst. The decile is the percentile in tenths (D10 = top tenth). A vertical's score is the mean of its signals' percentiles and the overall score is the mean of the eight vertical scores. The 3-month change compares today's percentile with the percentile of the value 3 months earlier on the same history. Series keep their own frequency (weekly, monthly, quarterly); "3 months" and "12 months" count observations (13 and 52 for weekly series). A series with no update in twice its normal gap plus a publication allowance (30 days for weekly series, 75 for monthly and quarterly) is tagged STALE and left out of the score.

**Data.** FRED's CSV export (`fredgraph.csv?id=ID&cosd=1985-01-01`), one series at a time about 400 ms apart. FRED answers some requests with a 403 that goes away on retry, so each series is tried up to four times and falls back to FRED's data-table page on a 403 (that page lists only the oldest 1,000 rows, so a long series that comes back stopped years ago is retried instead). The raw series are cached in `vert-series.json` in the app's data folder and refreshed once a day or with `R`; a series that fails keeps its cached copy. The first visit takes about a minute and a half. Footer source: FRED, U.S. Census, BLS, Federal Reserve and others.

**Limits.** These are government series with a lag (most arrive 4-8 weeks after the month they cover) and today's revised data, so past percentiles are not what the page would have shown then. There is no existing-home sales series (the NAR data left FRED), no oil rig count, no U.S. crude production series that FRED serves, and no data-center or office construction series; power and commercial construction stand in. Cass and the freight index cover a shorter history (2000 and 2016), so their percentiles rest on fewer cycles. Quarterly series (card delinquency, health care spending) move slowly. Percentiles say how unusual a reading is, not where it goes next, and a vertical's score is an average of equally weighted signals, not a forecast.

**Code.** `src/vert.js` (fetching, cache, IPC on `vert:*`), `src/vert-math.js` (parsing, transforms, percentile, decile, staleness, roll-up; tested in `test/vert.test.js`), `src/vert-catalog.js` (the verticals and series) and `renderer/vert.js` + `vert.css` (page; table and pane styles shared with `credit.css`).

## Bankruptcies (BK)

Corporate distress from free public sources, on one page with three views (second row of the header, keys `1` `2` `3`): **FILINGS**, **BANKS** and **STRESS**. `↑` `↓` move through the rows, `R` reloads. Click a row and the right-hand pane shows its details.

- **FILINGS** counts SEC 8-K filings that report Item 1.03 (Bankruptcy or Receivership). Tiles show the last 30, 90 and 365 days against the same window a year earlier; a bar chart shows companies filing per month for five years; the table lists the last 12 months with company, ticker, state, industry and the other items in the same 8-K (debt acceleration 2.04, officer changes 5.02, delisting notice 3.01). The pane links to the filing on sec.gov.
- **BANKS** shows FDIC bank failures this year and last, a bar chart of failures per year since 2000, and the latest 25 failures with city, state and acquirer.
- **STRESS** ranks eight FRED gauges against their own history: delinquency rates on business, commercial real estate, credit card and consumer loans, the business loan charge-off rate, the share of banks tightening business lending standards, and the high-yield and CCC bond spreads. Each row has a stress meter (percentile, higher means more stress); the pane charts the history over 5Y, 10Y or MAX with NBER recessions shaded.

### Data

| Part | Source | Refresh |
|---|---|---|
| Bankruptcy filings | SEC EDGAR full-text search (`efts.sec.gov`), 8-K filings matching "Item 1.03" | recent months every 6 hours; months older than three weeks are final and cached for good |
| Industry | SEC submissions JSON (`data.sec.gov`), one request per SIC code | cached for good |
| Bank failures | FDIC failed bank list (`fdic.gov/bank-failures/download-data.csv`) | every 6 hours |
| Credit gauges | FRED CSV export, with the data-table page as a fallback when FRED answers 403 | daily |

Free sources, no API keys. SEC asks for a contact address: set it under Settings and it goes in the User-Agent of SEC requests, which are paced about 140 ms apart.

### Limits

- Only SEC-registered companies, mostly public ones, are counted. Most US bankruptcies are private companies; those need court records (PACER), which are not free.
- EDGAR's search matches the phrase "Item 1.03" in filings that do not report a bankruptcy, so its own totals overcount. Each hit's item list is checked and the page counts the filings that list 1.03, one per company per 30 days. EDGAR's index can miss filings, so treat counts as a floor.
- Bank loan gauges are quarterly and lag by months. FRED carries only about three years of the ICE BofA bond spreads, so their percentile is against that window.
- A chapter 11 filing is often a restructuring: the company keeps operating.

### Code

`src/bk.js` (fetching, caches, IPC), `src/bk-math.js` (parsing, 30-day de-duplication, window counts, FDIC CSV, gauge statistics), `renderer/bk.js`, `renderer/bk.css`, `test/bk.test.js`.

## Earnings (EARN)

**EARN** (EQ Equity › Earnings, ⌥J; ⌘K EARN or SEASON) has two views (1 / 2):

- **SEASON:** the S&P 500's current reporting season, from a week after the quarter ends to 13 weeks later (the previous season while fewer than 25 have reported). Tiles: reported, beat rate (beat / in line / missed at the cent), median EPS surprise, the average stock move after a beat and after a miss, and the typical move size. **By sector** (click one to filter the list, Esc clears) and the **latest reports** with EPS, consensus, surprise and the stock's reaction.
- **UPCOMING:** the next three weeks' reports from the S&P 500, any company over $20B and your watchlist, by day: before the open (BMO) or after the close (AMC), consensus EPS, a year earlier, analysts, the **implied move** (the at-the-money straddle on the first expiry after the report, divided by the price; marked * and dimmed when that expiry is over a week later) and the **typical move** (average size over the last four reports). Implied moves well above the typical one are brighter.
- **Pane:** the company's next report or this season's result, and its last four reports with surprises and moves.

**Moves** are close to close: before the open, the report day against the day before; after the close, the next day against the report day; time not given (common in Nasdaq's data), the day after against the day before. **Data:** Nasdaq's earnings calendar (one request per weekday; past days cached for good, recent and coming ones every 3 hours), Nasdaq's option chain and earnings-surprise table, Yahoo daily closes, and the S&P 500 list shared with Sectors. Nasdaq calls try Node's fetch first and Electron's network stack second, because Nasdaq's bot filter sometimes resets one and not the other. The code is `src/earn.js`, `src/earn-math.js` (tested in `test/earn.test.js`) and `renderer/earn.js` + `earn.css`.

## Hedge funds (HF)

**HF** (EQ Equity › Hedge Funds, ⌥U) follows a list of well-known funds through their quarterly **13F** filings with the SEC. Three views in the header's second row (1 / 2 / 3, V cycles):

- **FUNDS:** one row per fund: long-stock value and its change from last quarter, companies held, the top 10's share, turnover (half the summed change in weights), new positions, exits and the top holding. Click a fund for its holdings (weight, value, NEW / ADD / TRIM against last quarter), what it sold out of, its options (by underlying value) and a link to the filing. **Add a fund** by name or CIK (only SEC entities that file 13F-HR are offered); REMOVE FROM LIST and RESET LIST manage the list (`hf-funds.json`).
- **OVERLAP:** a fund × fund grid. **HOLDINGS** (M toggles) is the cosine similarity of the two long-stock books ×100 (share classes of one company count as one). **RETURNS** is the correlation of the two current books' daily returns over the past year, from each fund's 30 largest positions at today's weights. It describes the books, not the funds' reported returns. Click a square for the companies both own.
- **CROWDED:** stocks held by two or more tracked funds: how many, combined value, average weight, and how many funds bought (new or added 0.5%+ of shares) or sold (trimmed or sold out) last quarter. Click one for who holds it.

**Limits:** a 13F lists long positions in US-listed stocks and options only: no shorts, cash or non-US holdings. It arrives up to 45 days after the quarter ends. **Data:** SEC EDGAR submissions and each filing's information table (dollars; filings before 2023 in thousands, and a filer that still reports thousands is detected by its implied share prices), cached by accession since filings never change; checked twice a day. A restating amendment replaces the original's holdings and a "new holdings" amendment adds to them. CUSIPs become tickers through OpenFIGI's free mapping API (no key, 25 requests a minute, largest positions first, cached for good), with the SEC's company ticker list as the fallback by issuer name. The same list supplies display names. Prices for RETURNS are a year of Yahoo daily closes. The default list starts with 24 funds: Pershing Square, Third Point, Appaloosa, Viking, Tiger Global, Coatue, Lone Pine, Baupost, Elliott, Icahn, Duquesne, Soros, D1, Maverick, Starboard, ValueAct, Trian, Altimeter, Glenview, Whale Rock, Light Street, Dragoneer, Jana and Berkshire Hathaway. The code is `src/hf.js` (fetching, cache, IPC), `src/hf-math.js` (parsing, comparison, overlap, correlation, crowding; tested in `test/hf.test.js`) and `renderer/hf.js` + `hf.css` (page; table and pane styles shared with `credit.css`).

## RIF bridge (optional)

If the RIF research app's `moat` command is installed (default `~/code/rif/.venv/bin/moat`, or set `"rifPath"` in `prefs.json`), Tickerkite links to it. **Without RIF nothing changes: no buttons, no settings, no background work.**

- **→ RIF** on watchlist rows (hover) and the Company page header runs `moat add SYM --status watchlist` (no data pull: RIF's daily refresh fetches it). Tickers already in RIF show "In RIF".
- **Alerts:** at launch and hourly, `moat signals --json` is read; new BUY, TARGET HIT, DERATING and OPPORTUNITY signals become notifications ("RIF BUY: MA") in the alerts inbox, which open that company's page. The first run only records what exists.
- **Daily refresh:** once per weekday after 16:30 New York time, `moat refresh` then `moat check` run in the background (30 minute limit). Last run and any error show in Settings, RIF.
- It only runs the `moat` program (no shell) and never reads RIF's database. `SEC_USER_AGENT` is taken from the environment, else built from the SEC contact email you gave Tickerkite.
- State is in `rif.json` in the data folder.

## Currencies (FX)

Under **MARKETS**, next to the heatmap. The top shows plain-language megatrend cards: where the dollar index sits in its range since 1985, how many currencies are above their 200-day average against the dollar, the five-year winners and losers, and currencies stretched near the bottom or top of their history. **Compare** charts any two currencies (or USD) from 1 month to the full history as a cross rate (how much of B one A buys) or as both against the dollar rebased to 100; the right pane gives the change, high, low and where the rate sits in its range. The table lists the dollar index and 17 currencies with returns, annualized 5Y and 10Y, and distance from the 200-day average; click a row to chart it. Data is Yahoo Finance's free daily and weekly closes (unofficial, delayed). Keys: **⌥X** opens the page, **R** reloads.

## Calendar

The Calendar page (⌘⌥3) shows one week at a time: US economic releases, Fed meetings and earnings for your watchlist stocks from the official schedules, plus global releases, central-bank speakers and auctions from Nasdaq's economic calendar, with the consensus forecast for each. All times are US Eastern.

- **Columns**: time (ET), country flag and code, importance (●●● high, ●●○ medium, ●○○ low), event, period, survey (consensus), actual, surprise (actual − survey; green above, red below the survey), prior and revised (when the previous reading changed since it first printed).
- **Filters**: G10 / Americas / Europe/MEA / Asia/Pacific / World (keys 1–5) and All / Macro / Fed / Earnings. ‹ › or ←/→ change week, "This week" or t goes back to now (and to the next event), / searches event names and countries (Esc clears). ↑/↓ or j/k move, r re-downloads everything. Hovering a row shows its countdown.
- **Earnings lists**: under Earnings, four sub-tabs choose whose reports show. **Global 100** is the world's 100 largest companies by market cap. **Fortune 100** and **Fortune 500** are the largest US companies by revenue, ranked from SEC filings by the Screener's data (close to Fortune's own list, which isn't free to download; they appear once the Screener has built). **My list** has a search box (name or ticker, Enter adds the first match): each company gets a chip with its next report date from Nasdaq (× removes it, clicking opens the chart), and its earnings show here and in All. The All view and the Brief show the Global 100 plus your list. **Alerts for My list:** a notification on the morning a company reports (with before-open / after-close and the EPS estimate), then another with the result (EPS vs the estimate, beat or miss) once Nasdaq has it; both land in the Alerts inbox under EARNINGS and follow the data-release alerts setting. Only today's and yesterday's reports alert, each once (`calendar-earnings-alerts.json`).
- **Official backbone**: CPI, PPI, jobs report, JOLTS, weekly jobless claims, GDP, PCE, retail sales and FOMC decisions come from the agencies' own schedules (below) and take their survey/actual/prior from the matching Nasdaq row, so the time and period are the official ones. If Nasdaq has no row (or is down) they still show, with the last reading from the scorecard data instead.
- **Right pane**: when, a countdown to this release and to the next one, the survey/actual/surprise/prior figures, then *actual vs survey* for up to the last 24 releases: a line chart (actual solid, survey dashed, dots green/red/grey for above/below/on), a summary like "Last 23 with a survey: 6 above, 12 below, 5 on it · typical miss 0.3% · SD 0.6%" (typical miss = average absolute surprise, SD = standard deviation of the surprises) and a table of release date, period, actual, survey, prior (→ revised) and surprise. Below that, Nasdaq's description of the indicator, the scorecard readings and Tickerkite headlines that mention it. Earnings rows open the stock's chart with Enter.

Sources, all free and keyless:
- Schedules: the Federal Reserve's FOMC calendar page, BEA's release schedule (GDP, PCE), Census's retail sales schedule and BLS's per-release schedule pages (CPI, PPI, jobs, JOLTS). Jobless claims follow the Labor Department's rule (Thursdays, Wednesday in Thanksgiving and Christmas weeks). Cached in `calendar-cache.json` and refreshed once a day. BLS often blocks apps, so when a source can't be reached Tickerkite uses a built-in list checked against the official pages, and those rows are tagged "fallback".
- Consensus and global events: `api.nasdaq.com/api/calendar/economicevents`, one request per day shown. Cached in `calendar-nasdaq.json` (60 days): today is re-read every 15 minutes while the app is open (and on opening the page if it is 10+ minutes old), so actuals appear soon after they print, past days settle after two days, future days every 6 hours. Two quirks Tickerkite corrects for: the reply for a date holds the previous day's events, and its times are Eastern at today's offset. Nasdaq gives no importance, period or revisions, so importance comes from Tickerkite's own list (headline releases and central-bank heads are high, anything with a forecast medium, the rest low), periods only for the official releases, and revisions from the history below. When Nasdaq is unreachable the bar says "consensus unavailable" and the official schedule carries on.
- History: every release Tickerkite sees (survey, actual, prior) goes into `calendar-history.json` in the app's data folder, keyed by country and event, last 36 per event, so it builds up over time. On first run Tickerkite also walks back two years of past days in the background, one day every 4 seconds (about 50 minutes of the app being open, resumed where it left off), so the charts have depth early. Events Nasdaq lists twice under one name (CPI y/y and m/m, building permits level and %) are kept apart by matching each to the series its prior continues.

## Yield curve (GC)

The Yield curve page (⌘⌥8) shows today's US Treasury curve against a week, month and year ago, the 2s10s, 3m10y and 5s30s spreads with their history, every maturity's change in basis points, and real (TIPS) yields with breakeven inflation in the right pane.

**The curve over time** is a 3D surface: maturities (1 month to 30 years) across, time running from the back (oldest) to the front (today, the bright line), and the yield as height and color (blue low, orange high). It shows at a glance what a table of spreads can't: the short end sinking as the Fed cuts, the long end holding or rising, the whole curve tilting. A strip along the side turns red on the days the 10-year yielded less than the 3-month (an inverted curve). Drag to turn and tilt it; hover for a reading (maturity, date, yield and that day's 2s10s), which also traces that day's curve and that maturity's history across the surface. Buttons choose 6 months, 1, 2 or 3 years; the surface uses every third trading day and thins to about 70 curves.

Data is the US Treasury's daily par yield curve (public domain, no key): three years, cached in `curve-cache.json` and re-checked hourly. The surface is drawn by `renderer/surface.js` with no 3D library.

## Fed

The Fed page (⌘⌥5) shows where markets expect the Fed's policy rate to go, meeting by meeting, against the Fed's own projections.

- **Header**: effective fed funds (EFFR), when the futures were last quoted and how old the data is. The target range is read off the prime rate (prime = top of the range + 3 points).
- **Four tiles**: the next FOMC meeting's odds of a 25bp move and its direction; the cumulative move priced by the last meeting with futures ("+75bp ≈ 3.0 hikes"); the peak (or trough) implied rate and the meeting it comes after; and the gap between the market and the Fed's latest median dot.
- **Meeting by meeting**: a "Today" row (EFFR), then each meeting's implied rate, move in bp, odds of a 25bp move as a bar (red for hikes, blue for cuts), cumulative bp, cumulative number of hikes, and the prime rate that implies (fed funds + 3.12%). Meetings with new projections are tagged SEP. ↑/↓ or j/k pick a meeting; r refreshes.
- **How the path moved**: a stepped chart of today's path, with the path as of 1 week ago (dashed) and 1 month ago (dotted) and the Fed's median dots as diamonds, plus how much the end-of-path rate moved.
- **How the expected path has moved**: today's market-implied path with three nested bands, each showing the lowest to highest rate the market priced for every meeting over the last week, month and three months. Dashed lines show the path 1 week, 1 month and 3 months ago (each can be switched off), and diamonds are the Fed's own year-end projections. The current target range and effective rate sit at the left, gridlines are every 25bp, and the number of quarter-point cuts or hikes priced is at the right end. Hover for a meeting's numbers; a plain-English reading sits below. The bands use every stored day, not just the end points. Until enough history has built up the 3-month window is only partial, and the card says so; nothing is invented. The math is `pathFan()`, `pathAt()` and `keepExpired()` in `src/fed.js`.
- **Right pane**: the selected meeting's rate before and after, odds of holding / a 25bp / a 50bp move, how it was priced a week and a month ago, the Fed dot for that year, and Tickerkite headlines about the Fed.
- **Market vs Fed dots**: the median fed funds projection for each year and the longer run from the latest Summary of Economic Projections, next to the previous SEP and the market's year-end rate.
- **Treasury curve and money markets** (right column, or below on narrow windows): 1M–30Y par yields today, about 1 month ago (dashed) and 1 year ago (dotted), with 3M/2Y/10Y/30Y levels and 1-month / 1-year changes; then effective fed funds, SOFR, prime, 2Y and 10Y with 1-month changes.

How the path is worked out: each monthly 30-day fed funds future (CBOT ZQ) implies that month's average rate as 100 − price. In a month with a meeting on day d of N, the old rate holds d days and the new one N − d, so post = (N·average − d·pre) / (N − d); when the following month has no meeting, its average is used as the post-meeting rate directly. The first meeting starts from today's effective fed funds rate and each meeting's result feeds the next. The move is split between the two nearest 25bp steps for the odds (a +10bp move = 40% odds of a 25bp hike). If futures can't be loaded, the page says so instead of showing a path.

Sources, all free and keyless: Yahoo Finance for ZQ futures prices (with 6 months of daily closes, used for the 1-week, 1-month and 3-month comparisons; closes of contracts that have expired are kept for about 120 days in `fed-cache.json` so older paths can still be rebuilt), the Federal Reserve's FOMC calendar and SEP projections table (a checked copy is built in, marked in the page, if the Fed's site can't be reached), the U.S. Treasury's daily par yield curve CSV, FRED's CSV export (DFF, SOFR, DPRIME, DGS2, DGS10), and FOMC dates from the Calendar page. Data is cached in `fed-cache.json` (opens instantly) and refreshed every 4 hours; each day's futures-implied rates are also saved in `fed-history.json` so the comparisons keep working for contracts that have expired.

## Graphs

The Graphs page (⌘⌥6) is a charting workspace for any FRED series or market symbol.

- **Add a series**: type a FRED ID (`UNRATE`, `T10Y2Y`, `CPIAUCSL`) or a Yahoo symbol (`^GSPC`, `NVDA`, `CL=F`) and press Enter, or use **Quick picks** (your watchlist and the 53 scorecard indicators). Anything with `^ = . -` is treated as a symbol; force one with `fred:` or `yahoo:`. Up to 6 series per chart; `/` focuses the box.
- **Compare**: SHARED puts everything on one axis, DUAL gives left and right axes (flip each series with its ◀ L / R ▶ button), NORMALIZE rebases every series to 100 at the start of the range (the first series' first date).
- **Per series**: Level, % YoY or Change, plus a moving-average study (MA, in observations, drawn dashed; 0 = off). Ranges 6M / YTD / 1Y / 2Y / 5Y / 10Y / 20Y / MAX / CUSTOM (from–to dates).
- **NBER RECESSION** shades recessions (FRED `USREC`). **CLIP 1–99%** fits the y-axis to the 1st–99th percentile so one spike doesn't flatten the rest. Hover for a crosshair with every series' value.
- **Reading it**: legend chips show each series' latest value and date ("UNRATE 4.3% 09/26"), and the latest value sits as a colored tag on its axis. Under the chart, for the selected series (click its name): frequency, where the latest reading ranks in its full history ("30th percentile of 314 readings since 1948"), the transform, the prior print, the value a year ago, the source ID and OPEN ON FRED.
- **Lines**: TREND LINE then drag; H-LINE then click. Click a line (with no tool selected) to remove it, or CLEAR LINES. In DUAL mode lines attach to the selected series' axis.
- **Save**: SAVE names the chart (series, transforms, range, lines) into `graphs.json`; reopen or delete it from **MY GRAPHS** in the right pane. NEW starts over. The current chart is also kept between launches.
- **Export**: CSV and PNG go to ~/Downloads ("Tickerkite <name>.csv/.png"); COPY FOR EXCEL puts tab-separated rows on the clipboard. Exports hold what's on the chart (transformed, in range, MA columns included).

Data: FRED's public CSV export and series page (title, units, frequency), and Yahoo daily closes, full history, cached per series in `graphs-cache/` for a day (the last copy is used offline).

## Startup
The last news, scorecard data, page caches and market quotes (`quotes-cache.json`) are loaded when the app starts, so prices and headlines show at once while fresh data downloads in the background.

## Alerts inbox

The bell next to the health light keeps every notification Tickerkite sends (high-impact and watchlist headlines, risk-monitor warnings, data releases with their market reaction, screener hits, new M&A deals), with an unread count. Filter by kind, click one to open what it's about (the story, the WARN page, the Calendar, the Screener, the M&A page), mark all read or clear. The last 300 are kept in `inbox.json`. Under the hood, `src/inbox.js` wraps Electron's Notification, so every module's alerts are captured.

## Data health light

A dot next to the clock in the top bar shows whether the data is fresh: **green** everything loading, **amber** a source failed or is late (the app shows its last good copy), **red** no data or very old. Click it for each source: news feeds, market quotes, the scorecard's FRED/Yahoo data, the risk monitors and the screener, each with when it last updated and what failed. (Terminal theme.)

## Warning history

**WARN** (ECON Macro › Scorecard › WARNINGS, ⌥W) shows each risk monitor's probability over its whole history with WARNING periods shaded, every past warning (when it began and ended, its peak, whether the event followed, and the S&P 500 over the next 6 and 12 months), the hit rate, and a summary of all monitors. Keys 1–5 switch monitors; Enter opens the model. **REAL TIME** (the default) replays each model as it would have read at the time: refit once a year on data and outcomes known then, so its hit rates and AUC are the honest ones (it still uses today's revised data). **FITTED** draws today's model back over all history, which looks sharper than it really was; warnings during an event (for "new cases only" models) count as "during", not as hits or misses.

## Stock screener

**SCRN** (EQ Equity › Screener, ⌥S) filters the ~600 largest US-listed companies by revenue on market cap, P/E, price/sales, revenue growth, gross/operating/net margin, return on equity, debt/equity, 6- and 12-month return and distance from the 52-week high. Fundamentals come from SEC "frames" (one file per line item for every filer, calendar-year annual figures); prices from a year of Yahoo daily closes. Market cap is the price times the share count on the latest 10-Q or 10-K cover, checked against Nasdaq's figure: Nasdaq's is used when the two are far apart (mergers, foreign shares) unless it is almost exactly double. Rebuilt daily (about 2 minutes, in the background).

- Presets: Value, Growth, Quality, Momentum, Beaten down, **Near 5-year low** (P/S in the bottom 5% of its own 5-year range), Megacaps, Insider buying; or add your own filters
- Click a column to sort; click a company for its numbers, its Company page, chart, or to add it to the watchlist
- **Save a screen** with "notify me of new names" and get a Mac notification after a daily rebuild when a company newly passes
- Ratios past sane limits (P/E over 1,000, etc.) show as "—": filings occasionally carry a value in the wrong unit
- **Insider buyers** and **net insider $**: open-market purchases (Form 4 code P) and sales (S) from the SEC's quarterly insider-transaction data sets, over the two latest quarters it has published (they lag by a quarter or two, and the dates are shown). Grants and option exercises don't count, and each insider counts once. The **Insider buying** preset finds companies where 2+ insiders bought and net buying was positive. Executives sell routinely, so buying is the rarer signal.

## Report builder (RPT) and PDFs

**TOP › Report** (RPT, ⌥P) builds one PDF from several pages. Tick pages on the left (sub-views such as Credit: Bond spreads are listed separately), order them on the right by dragging or with the arrows, name the report and press **BUILD PDF**. **SAVE SET** keeps the picks under that name for next time. Tickerkite opens each page in turn, waits up to 20 seconds for its data and prints it as you last left it, after a contents sheet; a page with no data yet is left out and named there. Code: `renderer/reportpage.js`.

**ADD** puts your own items between the pages; click one in the list to edit it.

- **+ CHART:** type tickers, company names or economic series (up to 6 lines, or 12 as returns). Lines, area, columns or returns ranked best to worst; one scale, rebased to 100 or separate panels; 1M to MAX or custom dates; % vs a year ago, moving averages, recession shading, marked dates and levels. The preview is what prints, with a table of latest values and changes. Two different scales are never drawn on one plot: a saved graph with left and right axes prints as two panels.
- **+ TEXT:** a heading and your own words (blank line = new paragraph, `-` = bullet). What follows runs on under it.
- **+ COMPANIES:** up to 12 tickers. A side-by-side comparison, then a page each: one-year price, key figures, five fiscal years, last four reports, headlines. Funds and foreign companies get prices and headlines only.
- **YOUR GRAPHS:** every graph saved on the Graphs page has its own tickbox.

Pages print their charts too, including the sector map and the chart open in the right-hand pane; untick **Print the charts on each page** for tables only. Code: `renderer/reportchart.js` (drawing), `reportedit.js` (editors), `reportpack.js` (companies), `report.js` (reads a page), `src/report.js` (typesets).

**⇩ PDF** in the page header (or ⌘P, File › Save Page as PDF, ⌘K PDF) saves the page you're on as a clean white report: black serif type and ruled tables, with the period, sort, filters and tab you have on screen. It goes to Downloads as `Tickerkite_<code>_<page>_<date>.pdf`, never overwriting an earlier one, and opens. Wide tables print sideways, long lists stop at 200 rows (time-ordered news at 60) and say how many were left out. Graphs and Yield curve include their charts; other pages save tables only. `renderer/report.js` reads the page, `src/report.js` typesets and prints it.

## Risk monitors

The Brief page (BRF) opens with **risk monitors**: the chance of five major events, each from a model whose factors were chosen by cross-validation (`scripts/select-factors.js`), refreshed on launch and every 6 hours.

| Monitor | Factors | CV AUC | Brier skill |
|---|---|---|---|
| New recession within 12 months | yield curve, building permits, fed funds change, oil | 0.89 | 8% |
| Unemployment up 0.5+ points within 12 months | building permits, industrial production, fed funds level, S&P 500 (6-mo) | 0.90 | 39% |
| Fed cuts 1+ point within 12 months | fed funds level, VIX | 0.86 | 34% |
| S&P 500 falls 20%+ within 12 months | yield curve (12-mo change), oil, unemployment level, financial conditions | 0.86 | 19% |
| Inflation up 1+ point within 12 months | M2 growth, unemployment level | 0.67 | 8% |

Each card shows today's probability, the usual rate, the 1- and 3-month change, a 3-year trend, what's raising the odds and the model's quality. **WARNING** = 30%+ and at least twice the usual rate; **WATCH** = 1.5× the usual rate or up 8+ points in a month. A Mac notification fires when a monitor reaches WARNING or jumps 10+ points in a month. Click a card to open its full model on the Factor page.

Not included because nothing predicted them better than chance out of sample: a 10% correction within 6 months, and credit spreads widening 1+ point. Models live in `src/monitor-models.js`; rerun the selection script before changing one.

## Multiple windows

Open any page in its own window to watch several at once: click **⧉ POP OUT** in a page's header strip, or press **⌘⇧N** (Window › Pop Out Current Page). Each pop-out is a full Tickerkite window that starts on that page; the page shortcuts (⌘⌥0–9) switch only the window you're in. **Window › Tile Windows** (⌘⌥T) arranges the main window and all pop-outs in a grid when the screen has room (e.g. an external monitor) and in a cascade on a laptop screen. Pop-outs reopen where you left them next launch.

## Charts, momentum and "what moved it"

Click any price in the sidebar (or in the widget) to open its chart in the right-hand pane.

- **Ranges:** 1D, 5D, 1M, 3M, 6M, YTD, 1Y, 5Y. Press `[` and `]` to step through them, and `Esc` to go back to the story. Tickerkite remembers the last range you used.
- **Live updates:** 1D refreshes every minute, 5D every 3 minutes, and longer ranges every 5–30 minutes.
- **Chart:** price over the range. Orange numbered circles mark the biggest moves. Hover anywhere to read the price, the change and the momentum at that point.
- **Velocity (1st derivative):** how fast the smoothed price is moving, in %/hr on 1D, %/day on 5D through 1Y, and %/week on 5Y. Treasury yields use basis points.
- **Acceleration (2nd derivative):** whether that speed is building or fading.
- **Momentum readout:** a plain-English summary such as "Falling, but losing steam", plus where today's velocity ranks within the range and when momentum last flipped.
- **Key numbers:** change, high/low, position in the range, annualized volatility, max drawdown, best and worst day, share of up days, distance from the 52-week high and low, and volume versus average.
- **What moved it:** the biggest moves in the range, each with the headlines published around it.
  - On **1D**, these are the largest half-hour swings (plus the opening gap), matched to stories in Tickerkite's own feed from up to an hour before each swing.
  - On longer ranges, Tickerkite searches Google News for that market on each big-move day and caches the results.
- **Latest in the feed:** current Tickerkite stories about that market.

Headlines are matched by time and topic. They show what the market was reacting to, not proof of cause. The topic lists for each market live in `src/instruments.js`, and the math in `src/analytics.js`.

## Floating widget

Press **⌘⇧W**, click **▣ WIDGET** in the status bar, or choose **View › Floating Widget**. A small panel opens showing SPX, Nasdaq, the 10-year yield and Brent, plus the top 15 stories from the last 24 hours.

- **TOP / LATEST** switches between ranked by impact and newest first.
- **Click** a headline to open it in the main window. **⌥-click** opens the article in your browser.
- Drag the red bar to move the panel, and drag an edge to resize it. Tickerkite remembers its position and reopens it at launch.
- By default the widget sits on your desktop in the top-left corner, and other windows can cover it like any app. **PIN** (orange when on) floats it above every app and Space instead. **↗** opens the main window and **×** closes the panel.
- You can close the main window and keep only the widget running. Click Tickerkite in the Dock to get the main window back.

## How stories are ranked

Each story gets a 0–100 impact score in `src/news/rank.js`:

- **Topic weight.** Keyword rules for inflation data, the Fed and central banks, jobs, growth data, rates, energy, geopolitics, trade, earnings, market stress, FX, China and AI. The strongest match counts in full and the next two count partially.
- **Confirmation.** +10 per additional outlet carrying the same story, up to +30.
- **Source authority.** Reuters, Bloomberg, WSJ, FT and central banks rank highest.
- **Recency.** Up to +20, fading over a few hours.
- **Mega-caps.** A boost when the story names a top index weight, especially for earnings.
- **Discounts.** Routine admin releases and "data due later" previews are marked down.

75+ is **HIGH**, 50–74 **MEDIUM**, and below 50 **LOW**. Tune any of this in `rank.js`, then run `npm test` to check that nothing broke.

## Changing sources

Use **View › Edit Feeds…** to open `~/Library/Application Support/Tickerkite/feeds.json`. Each entry looks like this:

```json
{ "id": "my-feed", "name": "Display Name", "url": "https://…/rss", "weight": 6, "kind": "news" }
```

- `kind` is `"news"` or `"ctx"` (background & opinion).
- `"enabled": false` turns a feed off without deleting it.
- **View › Reset Feeds to Defaults** restores the original list.

Any RSS or Atom feed works. Google News searches are the easiest way to cover a topic or region: copy one of the `gn(...)` URLs and change the query.

## Notes and limits

- Quotes come from Yahoo Finance's public chart endpoint. They are delayed and unofficial, so a symbol can occasionally show `—`.
- Some outlets block RSS readers or change feed URLs. The sidebar shows each failing feed and why.
- Google News links go through a Google redirect before reaching the publisher.
- Summaries are whatever the feed provides. Many feeds carry only headlines.

## Project layout

```
src/main.js          app window, refresh loop, notifications, menu
src/preload.js       safe bridge between the app and the UI
src/quotes.js        delayed market quotes and price history
src/analytics.js     range stats, velocity/acceleration, big-move detection
src/instruments.js   which headlines matter for each market; news-to-move matching
src/watchlist.js     your tickers: symbol cleanup and which stories mention them
src/markets.js       market heatmap: sectors, global indexes, style pairs
src/company.js       company panel: SEC EDGAR fundamentals, valuation, next earnings date
src/companyextra.js  Company page extras: key financials, last earnings, merged headlines, peer comps
src/graphs.js        graph workspace: FRED/Yahoo downloads, cache, saved charts, exports
src/mna.js           mergers and acquisitions: SEC deal filings folded into deals, deal size from fee exhibits, closings and acquisition spending, quotes for the gap to the offer
src/mna-alerts.js    M&A deal alerts: matching rules, seen deals, notifications
src/sectors-universe.js  the sectors: sub-sectors, GICS mapping, add-ons, hand-picked lists, benchmarks, deal and news rules (edit this to change a sector)
src/sectors.js       sectors page: S&P 500 list, per-sector universes, Nasdaq market values, Yahoo closes, caches, data-health rows
src/fintech-universe.js  the fintech list: companies, sub-sectors, benchmarks (edit this to change Fintech)
src/fintech.js       old fintech exports, now backed by src/sectors.js
src/ctry.js          countries: country ETFs and currencies from Yahoo (math in src/ctry-math.js)
src/cmdty.js         commodities: Yahoo front-month futures, ratios (math in src/cmdty-math.js)
src/vert.js          verticals: FRED demand scorecards (series in src/vert-catalog.js, math in src/vert-math.js)
src/bk.js            bankruptcies: SEC 8-K Item 1.03, FDIC failures, FRED stress gauges (math in src/bk-math.js)
src/earn.js          earnings season and coming reports: Nasdaq calendar, options and surprises, Yahoo prices (math in src/earn-math.js)
src/hf.js            hedge funds: SEC 13F filings, OpenFIGI tickers, Yahoo prices, cache, IPC (math in src/hf-math.js)
src/multiples.js     valuation history (Screener P/S percentile): S&P 500 list, SEC and Yahoo history, Nasdaq analyst data, cache, IPC
src/multiples-math.js  multiples, window lows, price-vs-fundamentals split, backtest and t-stats
src/breadth.js       market breadth: share rising, above 50-day average, new highs and lows, equal-weight vs cap-weight
src/macro/           scorecards: indicators, data downloads, scoring, default weights

src/macro/           scorecards: indicators, data downloads, scoring, default weights, decile board math
scripts/backtest.js  scorecard backtest since 2007
src/news/feeds.js    default sources
src/news/fetcher.js  parallel feed download with timeouts
src/news/parse.js    RSS/Atom parser (no dependencies)
src/news/rank.js     clustering, tagging and impact scoring
renderer/sectorstats.js  sector math: returns, indexes, sub-sector stats, deal rule, news filter, name aliases
renderer/fintechstats.js  Fintech's deal and news rules on top of sectorstats.js
renderer/sectors.js + sectors.css  the Sectors page (sector picker and deep dive)
renderer/            the terminal UI (HTML/CSS/JS); theme.js + terminal.css + chrome.js are the Terminal theme
test/                parser and ranking tests (npm test)
```

## Next steps

- Paid real-time data (Finnhub, Polygon, Benzinga) as an optional source, set up with your API key.
- An economic calendar pane (CPI, FOMC, earnings dates), using a free FRED API key for release dates.
- AI one-line summaries for each top story.

## Settings, trial and license

- **Tickerkite › Settings…** (`⌘,`) shows your license, an optional Finnhub key and links to the License Agreement, Privacy Policy and Data Sources.
- The first launch asks you to accept the License Agreement (`legal/EULA.md`). Raising `TERMS_VERSION` in `src/settings.js` asks everyone again.
- A packaged Tickerkite.app runs a 14-day trial, then needs a Lemon Squeezy license key. `npm start` is a development run and is never locked.
- **Finnhub key (optional):** with your own free key from finnhub.io, prices for US stocks and ETFs on your watchlist come from Finnhub. Indices, futures, FX and charts still come from Yahoo. The key is encrypted with the macOS Keychain.

## Where the data comes from

Every outside request goes through `src/data/`:

- `http.js` sends every request as `Tickerkite/<version>`, never as a browser. Set `"homepage"` in package.json and the URL is added to the User-Agent.
- `yahoo.js`, `nasdaq.js` and `googlenews.js` are the unofficial sources. Replacing one means editing one file.
- `finnhub.js` is the optional keyed quote source.

`legal/DATA-SOURCES.md` lists every source, including the FRED series that are copyrighted by their original publishers.

## Selling Tickerkite

Here's what you need to fill in before the first sale:

1. **Lemon Squeezy.** Create the product with *Generate license keys* turned on. Then set `storeId`, `productId` and `checkoutUrl` in `STORE` at the top of `src/license.js`.
2. **Legal text.** Replace every `[bracketed]` item in `legal/EULA.md` and `legal/PRIVACY.md`, and have a lawyer review both.
3. **Signing and notarization.** Join the Apple Developer Program and install your *Developer ID Application* certificate in Keychain. Then build with these set:
   ```bash
   export APPLE_ID="you@example.com"
   export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"   # appleid.apple.com › App-Specific Passwords
   export APPLE_TEAM_ID="ABCDE12345"
   npm run dist
   ```
4. **Auto-updates for the signed app.** `build.publish[0].owner` in package.json is the GitHub account that owns the `tickerkite` repository. To ship an update, bump `version`, then run `GH_TOKEN=<token with repo scope> npm run release`. That uploads the .dmg, the .zip and `latest-mac.yml` to a GitHub release. Installed copies pick the update up within 6 hours, or straight away from **Tickerkite › Check for Updates…**. Only signed builds can update themselves.
5. **Optional:** add an app icon at `build/icon.icns`, an `"author"` field, and a `"homepage"` field in package.json.
