/* Tickerkite HEDGE FUNDS page (HF, ⌥U). Registers with app.js through window.WirePages.
   Three views, switched in the header's second row (or 1 / 2 / 3, V cycles):
     FUNDS    one row per tracked fund: 13F value, change, positions, concentration, turnover, top holding
     OVERLAP  a fund × fund grid: HOLDINGS (how alike the books are) or RETURNS (how the current books moved together)
     CROWDED  the stocks the most tracked funds own, with who bought and who sold last quarter
   The pane on the right shows the selected fund, pair of funds or stock. src/hf.js answers on the "hf:*" channels.
   Table and pane styles are shared with the Credit page (renderer/credit.css); hf.css adds the grid. */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));
  const root = $("#hf"), pane = $("#hfdetail");
  if (!root || !pane) { console.warn("HF page: #hf or #hfdetail is missing from index.html"); return; }

  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ok = (v) => v != null && Number.isFinite(v);
  const dShort = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : "—");
  const dLong = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}` : "—");
  const qOf = (iso) => (iso ? `Q${Math.ceil(+iso.slice(5, 7) / 3)} ${iso.slice(0, 4)}` : "—");
  const usd = (v) => (!ok(v) ? "—" : v >= 1e12 ? `$${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(v >= 1e11 ? 0 : 1)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(0)}M` : `$${Math.round(v / 1e3)}K`);
  const pct = (v, d = 1) => (!ok(v) ? "—" : `${(v * 100).toFixed(d)}%`);
  const chg = (v) => (!ok(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)}%`);
  const ud = (v) => (!ok(v) || v === 0 ? "" : v > 0 ? "up" : "dn");
  const two = (v) => (ok(v) ? v.toFixed(2) : "—");
  const STATUS = { NEW: ["NEW", "up"], ADD: ["ADD", "up"], TRIM: ["TRIM", "dn"], SAME: ["", ""], EXIT: ["EXIT", "dn"] };
  const badge = (s, change) => { const b = STATUS[s]; if (!b || !b[0]) return ""; return `<span class="cr-bd hf-${b[1]}">${b[0]}${ok(change) && s !== "NEW" ? " " + chg(change) : ""}</span>`; };

  const P = { active: false, view: "funds", mode: "holdings", fund: null, pair: null, stock: null, status: null, snap: null, err: null, det: {}, busy: false, search: null, lastW: 0 };
  try { Object.assign(P, JSON.parse(localStorage.getItem("wire.hf") || "{}"), { det: {}, snap: null, status: null, err: null, busy: false, search: null }); } catch {}
  const save = () => { try { localStorage.setItem("wire.hf", JSON.stringify({ view: P.view, mode: P.mode, fund: P.fund, pair: P.pair, stock: P.stock })); } catch {} };

  // ---------- data ----------
  async function loadSnap() {
    try { P.snap = await call("hf:snapshot"); P.err = P.snap?.error || null; } catch (e) { P.err = e.message; }
    const s = P.snap;
    if (s?.ready) {
      if (!P.fund || !s.funds.some((f) => f.cik === P.fund)) P.fund = s.matrix.ids[0] || s.funds[0]?.cik || null;
      if (!P.pair || !s.matrix.ids.includes(P.pair[0]) || !s.matrix.ids.includes(P.pair[1])) P.pair = closestPair(s);
      if (!P.stock || !s.crowd.some((g) => g.issuer === P.stock)) P.stock = s.crowd[0]?.issuer || null;
    }
    chrome(); render(); loadDetail();
  }
  function closestPair(s) {
    const m = s.matrix, ids = m.ids;
    let best = null, bv = -2;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { const v = m.overlap[i][j]; if (ok(v) && v > bv) { bv = v; best = [ids[i], ids[j]]; } }
    return best;
  }
  const detKey = () => (P.view === "funds" ? `f:${P.fund}` : P.view === "overlap" ? `p:${P.pair?.join(",")}` : `s:${P.stock}`);
  async function loadDetail() {
    const k = detKey();
    if (!P.active || P.det[k] || !P.snap?.ready) { renderDetail(); return; }
    try {
      P.det[k] = P.view === "funds" ? await call("hf:fund", P.fund) : P.view === "overlap" ? (P.pair ? await call("hf:pair", P.pair[0], P.pair[1]) : null) : await call("hf:stock", P.stock);
    } catch (e) { P.det[k] = { error: e.message }; }
    renderDetail();
  }
  function onStatus(st) {
    const was = P.status;
    P.status = st;
    chrome();
    if (!P.active) return;
    // refresh the tables as filings and tickers arrive, but not on every tick
    if ((was?.building && !st.building) || (was && was.figiLeft > 0 && st.figiLeft === 0) || (was?.pricing && !st.pricing) || !P.snap?.ready) { P.det = {}; loadSnap(); }
    else renderBar();
  }

  // ---------- header ----------
  function chrome() {
    const wc = window.WireChrome, st = P.status;
    if (!wc) return;
    wc.title?.("hf", P.view === "funds" ? "HEDGE FUNDS, 13F HOLDINGS" : P.view === "overlap" ? "HEDGE FUNDS, HOW ALIKE THE BOOKS ARE" : "HEDGE FUNDS, MOST WIDELY HELD");
    wc.tools?.("hf", [["funds", "FUNDS"], ["overlap", "OVERLAP"], ["crowded", "CROWDED"]].map(([v, l]) => `<button type="button" role="tab" data-view="${v}" aria-selected="${P.view === v}">${l}</button>`).join(""));
    wc.pulled?.("hf", st?.building ? `READING 13FS ${st.done}/${st.of}` : st?.builtAt || null);
    const s = P.snap;
    wc.status?.("hf", s?.ready ? `${s.funds.filter((f) => f.period).length} FUNDS · ${qOf(s.period)}` : "");
  }
  function progress() {
    const st = P.status;
    if (!st) return "";
    const bits = [];
    if (st.building) bits.push(`Reading 13F filings from the SEC: ${st.done} of ${st.of} funds`);
    if (st.figiLeft > 0) bits.push(`matching tickers (${st.figiLeft} left)`);
    if (st.pricing) bits.push("loading a year of prices");
    return bits.length ? `<span class="cr-spin"></span>${esc(bits.join(" · "))}` : "";
  }
  const bar = () => `<div class="cr-bar"><span class="cr-prog">${progress()}</span></div>`;
  function renderBar() { const b = root.querySelector(".cr-bar"); if (b) b.outerHTML = bar(); }
  function foot() {
    const s = P.snap;
    const left = s?.period ? `13F FOR ${qOf(s.period).toUpperCase()} · FILED WITHIN 45 DAYS OF QUARTER END` : "SEC 13F FILINGS";
    return `<div class="cr-foot"><span>${left}</span><span>SEC EDGAR · OPENFIGI · YAHOO</span></div>`;
  }

  // ---------- FUNDS ----------
  const FCOLS = `<colgroup><col class="c-cd"><col><col class="c-lv"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="hf-top"></colgroup>`;
  function fundsView() {
    const s = P.snap;
    const rows = [...s.funds].sort((a, b) => (b.stock || 0) - (a.stock || 0)).map((f) => {
      if (!f.period) return `<tr data-fund="${esc(f.cik)}"${f.cik === P.fund ? ' class="sel"' : ""}><td class="cd">${esc(f.code)}</td><td class="nm">${esc(f.name)}</td><td colspan="8" class="dim">${esc(f.error || "no 13F filings found")}</td></tr>`;
      const qq = ok(f.stock) && f.prevStock > 0 ? f.stock / f.prevStock - 1 : null;
      const stale = s.period && f.period < s.period;
      return `<tr data-fund="${esc(f.cik)}"${f.cik === P.fund ? ' class="sel"' : ""}><td class="cd">${esc(f.code)}</td><td class="nm"><span class="nmt">${esc(f.name)}</span>${stale ? `<span class="cr-bd bad" title="Latest 13F is for ${esc(qOf(f.period))}">${esc(qOf(f.period))}</span>` : ""}</td>`
        + `<td class="n lv">${usd(f.stock)}</td><td class="n ${ud(qq)}">${chg(qq)}</td><td class="n">${f.positions ?? "—"}</td><td class="n">${pct(f.top10, 0)}</td>`
        + `<td class="n">${pct(f.turnover, 0)}</td><td class="n up">${f.prevPeriod ? f.newCount : "—"}</td><td class="n dn">${f.prevPeriod ? f.exitCount : "—"}</td>`
        + `<td class="hf-tp">${f.top ? `<b>${esc(f.top.sym || "")}</b> ${esc(f.top.sym ? "" : f.top.name)} <span class="dim">${pct(f.top.weight, 0)}</span>` : "—"}</td></tr>`;
    }).join("");
    const head = `${FCOLS}<thead><tr><th class="cd">CODE</th><th>FUND</th><th class="n" title="Long US stock reported on the 13F">LONG STOCK</th><th class="n" title="Change in long-stock value from the previous quarter (prices and trades)">Q/Q</th>`
      + `<th class="n" title="Companies held">POS</th><th class="n" title="Share of long stock in the 10 largest positions">TOP 10</th><th class="n" title="Half the summed change in weights from last quarter">TURN</th><th class="n">NEW</th><th class="n">EXITS</th><th>TOP HOLDING</th></tr></thead>`;
    const add = `<form class="hf-add" data-add><input name="q" placeholder="Add a fund: name or CIK" autocomplete="off" spellcheck="false" aria-label="Add a fund by name or CIK"><button type="submit" class="cr-btn">FIND</button><button type="button" class="cr-btn" data-act="reset" title="Back to the starting list of ${s.funds.length ? "" : ""}funds">RESET LIST</button></form>`
      + (P.search ? `<div class="hf-res">${P.search.busy ? `<span class="dim">Searching EDGAR…</span>` : P.search.error ? `<span class="wd">${esc(P.search.error)}</span>` : P.search.results.length ? P.search.results.map((r) => `<button type="button" class="hf-pick" data-addcik="${esc(r.cik)}" data-addname="${esc(r.name)}">+ ${esc(r.name)} <span class="dim">CIK ${esc(r.cik)} · 13F ${esc(qOf(r.period))}</span></button>`).join("") : `<span class="dim">No 13F filer matches.</span>`}</div>` : "");
    return `<section class="cr-grp"><h3>TRACKED FUNDS</h3><table class="cr-tab hf-funds">${head}<tbody>${rows}</tbody></table></section>${add}
      <p class="cr-note">From each fund's latest 13F-HR filed with the SEC. A 13F lists long positions in US-listed stocks and options only: no shorts, cash, bonds of most kinds or non-US holdings, so it is part of a fund, not all of it. It arrives up to 45 days after the quarter ends. Q/Q mixes price moves with trading. TURN: how much of the book changed hands since last quarter.</p>`;
  }
  function fundDetail() {
    const d = P.det[detKey()];
    if (!d) return `<div class="cr-load">Loading…</div>`;
    if (d.error && !d.period) return `<p class="dim">${esc(d.error)}</p>`;
    const qq = d.sum && d.prevSum?.stock > 0 ? d.sum.stock / d.prevSum.stock - 1 : null;
    const hold = d.positions.slice(0, 50).map((p) => `<tr${p.sym ? ` data-sym="${esc(p.sym)}"` : ""}><td class="cd">${esc(p.sym || "")}</td><td class="nm" title="${esc(p.name)}">${esc(p.name)}</td><td class="n">${pct(p.weight)}</td><td class="n">${usd(p.value)}</td><td>${badge(p.status, p.change)}</td></tr>`).join("");
    const exits = d.exits.slice(0, 20).map((p) => `<tr${p.sym ? ` data-sym="${esc(p.sym)}"` : ""}><td class="cd">${esc(p.sym || "")}</td><td class="nm">${esc(p.name)}</td><td class="n">${pct(p.prevWeight)}</td><td class="n">${usd(p.value)}</td></tr>`).join("");
    const opts = d.options.map((o) => `<tr><td class="nm">${esc(o.name)}</td><td class="${o.side === "Put" ? "dn" : "up"}">${o.side.toUpperCase()}S</td><td class="n">${usd(o.value)}</td></tr>`).join("");
    const filing = d.accn ? `https://www.sec.gov/Archives/edgar/data/${d.cik}/${d.accn.replace(/-/g, "")}/` : null;
    return `<div class="cr-crumb"><b>${esc(d.code)}</b> · 13F FOR ${esc(qOf(d.period).toUpperCase())} · FILED ${esc(dShort(d.filed).toUpperCase())}</div>
      <h1>${esc(d.name)}</h1><p class="cr-sub">${esc(d.filer)} · CIK ${esc(d.cik)}</p>
      <div class="cr-big"><b>${usd(d.sum?.stock)}</b><span>LONG STOCK</span><i class="${ud(qq)}">${chg(qq)} q/q</i></div>
      <h4>BOOK</h4><dl class="cr-kv">
        <dt>POSITIONS</dt><dd>${d.sum?.positions ?? "—"} companies</dd>
        <dt>TOP 10</dt><dd>${pct(d.sum?.top10, 0)} of long stock</dd>
        <dt>TURNOVER</dt><dd>${d.prevPeriod ? `${pct(d.turnover, 0)} since ${esc(qOf(d.prevPeriod))}` : "no earlier 13F to compare"}</dd>
        <dt>OPTIONS</dt><dd>${d.sum?.calls || d.sum?.puts ? `calls ${usd(d.sum.calls)} · puts ${usd(d.sum.puts)} <span class="dim">(underlying value)</span>` : "none"}</dd>
        ${d.sum?.debt ? `<dt>BONDS</dt><dd>${usd(d.sum.debt)} principal</dd>` : ""}
      </dl>
      <h4>HOLDINGS</h4><table class="cr-tab sm hf-hold"><thead><tr><th class="cd"></th><th>COMPANY</th><th class="n">WEIGHT</th><th class="n">VALUE</th><th>VS ${esc(qOf(d.prevPeriod).toUpperCase())}</th></tr></thead><tbody>${hold}</tbody></table>
      ${d.positions.length > 50 ? `<p class="cr-src">${d.positions.length - 50} smaller positions not shown.</p>` : ""}
      ${exits ? `<h4>SOLD OUT SINCE ${esc(qOf(d.prevPeriod).toUpperCase())}</h4><table class="cr-tab sm"><thead><tr><th class="cd"></th><th>COMPANY</th><th class="n">WAS</th><th class="n">VALUE THEN</th></tr></thead><tbody>${exits}</tbody></table>` : ""}
      ${opts ? `<h4>OPTIONS</h4><table class="cr-tab sm"><tbody>${opts}</tbody></table>` : ""}
      <p class="cr-src">${filing ? `<button type="button" class="cr-btn" data-url="${esc(filing)}">OPEN FILING ON SEC.GOV</button> ` : ""}<button type="button" class="cr-btn" data-remove="${esc(d.cik)}">REMOVE FROM LIST</button></p>`;
  }

  // ---------- OVERLAP ----------
  function cellStyle(v) {
    if (!ok(v)) return "";
    if (P.mode === "holdings") { const t = Math.min(1, v / 0.5); return `background:color-mix(in srgb,var(--accent) ${Math.round(t * 85)}%,transparent)`; }
    const t = Math.min(1, Math.abs(v)); return `background:color-mix(in srgb,${v >= 0 ? "var(--accent)" : "var(--down)"} ${Math.round(t * 85)}%,transparent)`;
  }
  function overlapView() {
    const s = P.snap, m = s.matrix, by = Object.fromEntries(s.funds.map((f) => [f.cik, f]));
    const M = P.mode === "holdings" ? m.overlap : m.corr;
    const head = `<tr><th></th>${m.ids.map((id) => `<th class="hf-ch" title="${esc(by[id].name)}"><span>${esc(by[id].code)}</span></th>`).join("")}</tr>`;
    const rows = m.ids.map((a, i) => `<tr><th class="hf-rh" title="${esc(by[a].name)}">${esc(by[a].code)}</th>${m.ids.map((b, j) => {
      if (i === j) return `<td class="hf-dg"></td>`;
      const v = M[i][j], sel = P.pair && ((P.pair[0] === a && P.pair[1] === b) || (P.pair[0] === b && P.pair[1] === a));
      return `<td data-pair="${esc(a)},${esc(b)}" class="${sel ? "sel" : ""}" style="${cellStyle(v)}" title="${esc(by[a].name)} × ${esc(by[b].name)}: ${ok(v) ? v.toFixed(2) : "not enough data"}">${ok(v) ? (P.mode === "holdings" ? Math.round(v * 100) : v.toFixed(1).replace(/^(-?)0\./, "$1.")) : ""}</td>`;
    }).join("")}</tr>`).join("");
    const seg = `<span class="cr-seg"><button type="button" data-mode="holdings" aria-pressed="${P.mode === "holdings"}">HOLDINGS</button><button type="button" data-mode="returns" aria-pressed="${P.mode === "returns"}">RETURNS</button></span>`;
    const note = P.mode === "holdings"
      ? "HOLDINGS: how alike two funds' long-stock books are (cosine similarity of their weights, ×100). 100 = the same book in the same sizes, 0 = nothing in common. Share classes of one company count as one."
      : `RETURNS: how the two funds' current books would have moved together over the past year (correlation of daily returns, −1 to 1), using each fund's ${30} largest positions at today's 13F weights. It is the books, not the funds' reported returns.${m.pricesAt ? ` Prices through ${esc(dShort(new Date(m.pricesAt).toISOString().slice(0, 10)))}.` : " Prices are still loading."} Blank: under 30% of the book has prices.`;
    return `<section class="cr-grp"><div class="cr-ch-h"><h3>FUND × FUND</h3>${seg}</div><div class="hf-gridwrap"><table class="hf-grid">${head}${rows}</table></div></section><p class="cr-note">${note} Click a square for what the two funds share.</p>`;
  }
  function pairDetail() {
    const d = P.det[detKey()];
    if (!P.pair) return `<p class="dim">Pick a square.</p>`;
    if (!d) return `<div class="cr-load">Loading…</div>`;
    const rows = d.shared.map((x) => `<tr${x.sym ? ` data-sym="${esc(x.sym)}"` : ""}><td class="cd">${esc(x.sym || "")}</td><td class="nm" title="${esc(x.name)}">${esc(x.name)}</td><td class="n">${pct(x.a)}</td><td class="n">${pct(x.b)}</td></tr>`).join("");
    return `<div class="cr-crumb"><b>${esc(d.a.code)} × ${esc(d.b.code)}</b> · OVERLAP</div><h1>${esc(d.a.name)} <span class="dim">×</span> ${esc(d.b.name)}</h1>
      <h4>SIMILARITY</h4><dl class="cr-kv"><dt>HOLDINGS</dt><dd>${ok(d.overlap) ? Math.round(d.overlap * 100) : "—"} <span class="dim">of 100</span></dd><dt>RETURNS</dt><dd>${two(d.corr)} <span class="dim">correlation, past year</span></dd><dt>SHARED</dt><dd>${d.shared.length ? `${d.shared.length}${d.shared.length >= 25 ? "+" : ""} companies` : "none"}</dd></dl>
      ${rows ? `<h4>OWNED BY BOTH</h4><table class="cr-tab sm"><thead><tr><th class="cd"></th><th>COMPANY</th><th class="n">${esc(d.a.code)}</th><th class="n">${esc(d.b.code)}</th></tr></thead><tbody>${rows}</tbody></table><p class="cr-src">Share of each fund's long stock. Sorted by the smaller of the two.</p>` : ""}`;
  }

  // ---------- CROWDED ----------
  const CCOLS = `<colgroup><col class="c-cd"><col><col class="c-n"><col class="c-lv"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"></colgroup>`;
  function crowdView() {
    const s = P.snap, list = s.crowd.filter((g) => g.n >= 2).slice(0, 100);
    const rows = list.map((g) => `<tr data-stock="${esc(g.issuer)}"${g.issuer === P.stock ? ' class="sel"' : ""}><td class="cd">${esc(g.sym || "")}</td><td class="nm" title="${esc(g.name)}">${esc(g.name)}</td>`
      + `<td class="n lv">${g.n}</td><td class="n">${usd(g.value)}</td><td class="n">${pct(g.avgWeight)}</td><td class="n up">${g.buyers || ""}</td><td class="n dn">${g.sells || ""}</td><td class="n ${ud(g.net)}">${g.net > 0 ? "+" : ""}${g.net || ""}</td></tr>`).join("");
    const head = `${CCOLS}<thead><tr><th class="cd"></th><th>COMPANY</th><th class="n" title="Tracked funds holding it">FUNDS</th><th class="n" title="Their combined position">VALUE</th><th class="n" title="Average weight among the funds that hold it">AVG WT</th><th class="n" title="New positions and adds last quarter">BOUGHT</th><th class="n" title="Trims and complete exits last quarter">SOLD</th><th class="n">NET</th></tr></thead>`;
    return `<section class="cr-grp"><h3>HELD BY TWO OR MORE TRACKED FUNDS</h3><table class="cr-tab">${head}<tbody>${rows || `<tr><td colspan="8" class="dim">No stock is held by two of the tracked funds.</td></tr>`}</tbody></table></section>
      <p class="cr-note">Counts only the funds on your list. BOUGHT counts new positions and adds of 0.5% or more in shares; SOLD counts trims and funds that sold out entirely.</p>`;
  }
  function stockDetail() {
    const d = P.det[detKey()];
    if (!P.stock) return `<p class="dim">Pick a company.</p>`;
    if (!d) return `<div class="cr-load">Loading…</div>`;
    const rows = d.holders.map((h) => `<tr data-fund="${esc(h.id)}"><td class="cd">${esc(h.code)}</td><td class="nm">${esc(h.fund)}</td><td class="n">${pct(h.weight)}</td><td class="n">${usd(h.value)}</td><td>${badge(h.status, h.change)}</td></tr>`).join("");
    const ex = d.exited.map((h) => `<tr data-fund="${esc(h.id)}"><td class="cd">${esc(h.code)}</td><td class="nm">${esc(h.fund)}</td><td class="n">${pct(h.prevWeight)}</td><td>${badge("EXIT")}</td></tr>`).join("");
    return `<div class="cr-crumb"><b>${esc(d.sym || d.cusip)}</b> · HELD BY ${d.n} TRACKED FUND${d.n === 1 ? "" : "S"}</div><h1>${esc(d.name)}</h1>
      <div class="cr-big"><b>${usd(d.value)}</b><span>COMBINED</span><i class="${ud(d.net)}">net ${d.net > 0 ? "+" : ""}${d.net} last quarter</i></div>
      <h4>WHO HOLDS IT</h4><table class="cr-tab sm"><thead><tr><th class="cd"></th><th>FUND</th><th class="n">WEIGHT</th><th class="n">VALUE</th><th>LAST QTR</th></tr></thead><tbody>${rows}</tbody></table>
      ${ex ? `<h4>SOLD OUT</h4><table class="cr-tab sm"><thead><tr><th class="cd"></th><th>FUND</th><th class="n">WAS</th><th></th></tr></thead><tbody>${ex}</tbody></table>` : ""}
      ${d.sym ? `<p class="cr-src"><button type="button" class="cr-btn" data-company="${esc(d.sym)}">OPEN ${esc(d.sym)} COMPANY PAGE</button></p>` : ""}`;
  }

  // ---------- render ----------
  function body() {
    const s = P.snap;
    if (!s?.ready) {
      if (P.err && !P.status?.building) return `<div class="cr-empty"><p>Couldn't load the 13F filings: ${esc(P.err)}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      return `<section class="cr-grp"><h3>LOADING</h3><table class="cr-tab"><tbody>${Array.from({ length: 12 }, () => `<tr class="cr-sk"><td><i></i></td></tr>`).join("")}</tbody></table></section><p class="cr-note">The first visit reads each fund's latest two 13F filings from the SEC (about a minute), then matches tickers and loads prices in the background.</p>`;
    }
    return P.view === "funds" ? fundsView() : P.view === "overlap" ? overlapView() : crowdView();
  }
  function render() {
    if (!P.active) return;
    root.innerHTML = `<div class="cr hf">${bar()}<div class="cr-body">${body()}</div>${foot()}</div>`;
    renderDetail();
    P.lastW = root.clientWidth;
  }
  function renderDetail() {
    if (!P.active) return;
    const inner = !P.snap?.ready ? `<p class="dim">Waiting for the filings…</p>` : P.view === "funds" ? fundDetail() : P.view === "overlap" ? pairDetail() : stockDetail();
    pane.innerHTML = `<div class="cr-pane hf-pane">${inner}</div>`;
  }

  // ---------- events ----------
  const at = (e, sel) => e.target.closest?.(sel);
  function setView(v) {
    if (P.view === v) return;
    P.view = v; save(); chrome(); render(); loadDetail(); root.scrollTop = 0;
  }
  function pick(kind, val) { P[kind] = val; save(); render(); loadDetail(); }
  function move(d) {
    const s = P.snap; if (!s?.ready) return;
    if (P.view === "funds") { const ids = [...s.funds].sort((a, b) => (b.stock || 0) - (a.stock || 0)).map((f) => f.cik); pick("fund", ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(P.fund) + d))]); }
    else if (P.view === "crowded") { const ids = s.crowd.filter((g) => g.n >= 2).slice(0, 100).map((g) => g.issuer); pick("stock", ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(P.stock) + d))]); }
    root.querySelector("tr.sel")?.scrollIntoView({ block: "nearest" });
  }
  async function doSearch(q) {
    P.search = { busy: true, results: [] }; render();
    const r = await call("hf:search", q).catch((e) => ({ ok: false, error: e.message, results: [] }));
    P.search = { busy: false, results: r.results || [], error: r.ok ? null : r.error }; render();
    root.querySelector(".hf-add input")?.focus();
  }
  function onClick(e) {
    const v = at(e, "[data-view]"); if (v) return setView(v.dataset.view);
    const md = at(e, "[data-mode]"); if (md) { P.mode = md.dataset.mode; save(); render(); return; }
    const a = at(e, "[data-act]");
    if (a) { if (a.dataset.act === "reset") { call("hf:reset").then(() => { P.det = {}; P.search = null; loadSnap(); }); } else reload(); return; }
    const ad = at(e, "[data-addcik]"); if (ad) { call("hf:add", ad.dataset.addcik, ad.dataset.addname).then(() => { P.search = null; P.fund = ad.dataset.addcik; render(); }); return; }
    const rm = at(e, "[data-remove]"); if (rm) { call("hf:remove", rm.dataset.remove).then(() => { P.det = {}; P.fund = null; loadSnap(); }); return; }
    const u = at(e, "[data-url]"); if (u) { api.open?.(u.dataset.url); return; }
    const co = at(e, "[data-company]"); if (co) { window.WireCompanyPage?.open(co.dataset.company); return; }
    const pr = at(e, "td[data-pair]"); if (pr) { pick("pair", pr.dataset.pair.split(",")); return; }
    const f = at(e, "tr[data-fund]"); if (f) { if (P.view !== "funds") { P.view = "funds"; chrome(); } pick("fund", f.dataset.fund); return; }
    const st = at(e, "tr[data-stock]"); if (st) { pick("stock", st.dataset.stock); return; }
    const sy = at(e, "tr[data-sym]"); if (sy) { window.WireApp?.openInstrument?.(sy.dataset.sym); }
  }
  function reload() { call("hf:reload").catch(() => {}); P.err = null; P.det = {}; setTimeout(() => call("hf:status").then(onStatus).catch(() => {}), 300); }
  root.addEventListener("click", onClick);
  pane.addEventListener("click", onClick);
  root.addEventListener("submit", (e) => { const f = at(e, "form[data-add]"); if (!f) return; e.preventDefault(); const q = f.q.value.trim(); if (q) doSearch(q); });
  // the view toggle lives in the header's second row (#phTools, built later by chrome.js)
  document.addEventListener("click", (e) => { if (P.active) { const v = at(e, "#phTools [data-view]"); if (v) setView(v.dataset.view); } });
  new ResizeObserver(() => { if (P.active && Math.abs(root.clientWidth - P.lastW) > 24) render(); }).observe(document.body);
  if (api?.page) api.page.on("hf:update", onStatus);

  (window.WirePages ||= {}).hf = {
    show() { P.active = true; chrome(); render(); call("hf:status").then(onStatus).catch(() => {}); loadSnap(); },
    hide() { P.active = false; },
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key, views = ["funds", "overlap", "crowded"];
      if (k === "1" || k === "2" || k === "3") { e.preventDefault(); setView(views[+k - 1]); }
      else if (k === "v" || k === "V") { e.preventDefault(); setView(views[(views.indexOf(P.view) + 1) % 3]); }
      else if (k === "m" || k === "M") { e.preventDefault(); P.mode = P.mode === "holdings" ? "returns" : "holdings"; save(); if (P.view === "overlap") render(); }
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "r" || k === "R") { e.preventDefault(); reload(); }
    },
    restore() { renderDetail(); },
    detail: () => pane
  };
})();
