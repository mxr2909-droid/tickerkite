/* Tickerkite EARNINGS page (EARN, ⌥J). Registers with app.js through window.WirePages.
   Two views, switched in the header's second row (or 1 / 2):
     SEASON    the S&P 500's current reporting season: how many reported, beat rate, surprises, how stocks reacted,
               by sector, and the latest reports (click a sector to filter)
     UPCOMING  reports in the next three weeks (S&P 500, any company over $20B, your watchlist) with the consensus,
               the options-implied move and the stock's typical move on its last four reports
   The pane shows one company's last four reports. src/earn.js answers on the "earn:*" channels.
   Table and pane styles are shared with the Credit page (renderer/credit.css); earn.css adds the scoreboard. */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));
  const root = $("#earn"), pane = $("#earndetail");
  if (!root || !pane) { console.warn("EARN page: #earn or #earndetail is missing from index.html"); return; }

  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WD = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const ok = (v) => v != null && Number.isFinite(v);
  const dShort = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : "—");
  const dDay = (iso) => (iso ? `${WD[new Date(iso + "T12:00:00Z").getUTCDay()]} ${dShort(iso).toUpperCase()}` : "—");
  const eps = (v) => (!ok(v) ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`);
  const pctS = (v, d = 1) => (!ok(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`);
  const pct = (v, d = 0) => (!ok(v) ? "—" : `${(v * 100).toFixed(d)}%`);
  const ud = (v) => (!ok(v) || v === 0 ? "" : v > 0 ? "up" : "dn");
  const WHEN = { pre: ["BMO", "Before the open"], post: ["AMC", "After the close"], "": ["—", "Time not given: the move covers the day before to the day after"] };
  const VB = { BEAT: "up", MISS: "dn", INLINE: "" };
  const vbadge = (v) => (v ? `<span class="cr-bd ${VB[v] ? "er-" + VB[v] : ""}">${v === "INLINE" ? "IN LINE" : v}</span>` : "");

  const P = { active: false, view: "season", sector: null, sym: null, status: null, snap: null, err: null, det: {}, lastW: 0 };
  try { const s = JSON.parse(localStorage.getItem("wire.earn") || "{}"); P.view = s.view || P.view; P.sector = s.sector || null; P.sym = s.sym || null; } catch {}
  const save = () => { try { localStorage.setItem("wire.earn", JSON.stringify({ view: P.view, sector: P.sector, sym: P.sym })); } catch {} };

  // ---------- data ----------
  async function loadSnap() {
    try { P.snap = await call("earn:snapshot"); P.err = P.snap?.error || null; } catch (e) { P.err = e.message; }
    const s = P.snap;
    if (s?.ready) {
      const list = P.view === "season" ? visibleRows() : s.coming;
      if (!P.sym || ![...s.rows, ...s.coming].some((r) => r.sym === P.sym)) P.sym = list[0]?.sym || s.rows[0]?.sym || null;
    }
    chrome(); render(); loadDetail();
  }
  async function loadDetail() {
    if (!P.active || !P.sym || P.det[P.sym]) { renderDetail(); return; }
    renderDetail();
    try { P.det[P.sym] = await call("earn:company", P.sym); } catch (e) { P.det[P.sym] = { error: e.message, history: [] }; }
    renderDetail();
  }
  function onStatus(st) {
    const was = P.status;
    P.status = st;
    chrome();
    if (!P.active) return;
    if ((was?.building && !st.building) || (was?.pricing && !st.pricing) || (was?.options && !st.options) || !P.snap?.ready) loadSnap();
    else renderBar();
  }
  const visibleRows = () => (P.snap?.rows || []).filter((r) => r.eps != null && (!P.sector || r.sector === P.sector));

  // ---------- header ----------
  function chrome() {
    const wc = window.WireChrome, st = P.status, s = P.snap;
    if (!wc) return;
    wc.title?.("earn", P.view === "season" ? `EARNINGS SEASON, S&P 500${s?.season ? " · " + s.season.label : ""}` : "EARNINGS, NEXT THREE WEEKS");
    wc.tools?.("earn", [["season", "SEASON"], ["upcoming", "UPCOMING"]].map(([v, l]) => `<button type="button" role="tab" data-view="${v}" aria-selected="${P.view === v}">${l}</button>`).join(""));
    wc.pulled?.("earn", st?.building ? `READING CALENDAR ${st.done}/${st.of}` : st?.builtAt || null);
    wc.status?.("earn", s?.ready && s.board ? `${s.board.reported}/${s.size} REPORTED · ${pct(s.board.beatRate)} BEAT` : "");
  }
  function progress() {
    const st = P.status;
    if (!st) return "";
    const bits = [];
    if (st.building) bits.push(`Reading Nasdaq's earnings calendar: ${st.done} of ${st.of} days`);
    if (st.pricing) bits.push("loading prices");
    if (st.options) bits.push("reading option prices");
    return bits.length ? `<span class="cr-spin"></span>${esc(bits.join(" · "))}` : "";
  }
  const bar = () => `<div class="cr-bar"><span class="cr-prog">${progress()}</span></div>`;
  function renderBar() { const b = root.querySelector(".cr-bar"); if (b) b.outerHTML = bar(); }
  const foot = () => `<div class="cr-foot"><span>${P.snap?.season ? `SEASON ${esc(dShort(P.snap.season.from).toUpperCase())} – ${esc(dShort(P.snap.season.to).toUpperCase())}` : "EARNINGS"}</span><span>NASDAQ CALENDAR AND OPTIONS · YAHOO PRICES</span></div>`;

  // ---------- SEASON ----------
  function tile(label, value, sub, cls = "") { return `<div class="er-tile"><small>${label}</small><b class="${cls}">${value}</b>${sub ? `<span>${sub}</span>` : ""}</div>`; }
  function seasonView() {
    const s = P.snap, b = s.board;
    const tiles = `<div class="er-tiles">
      ${tile("REPORTED", `${b.reported}<i>/${s.size}</i>`, `${pct(b.reported / (s.size || 1))} of the index`)}
      ${tile("BEAT", pct(b.beatRate), `${b.beat} beat · ${b.inline} in line · ${b.miss} missed`, "up")}
      ${tile("MEDIAN SURPRISE", pctS(b.medSurprise), "EPS against the consensus", ud(b.medSurprise))}
      ${tile("AFTER A BEAT", pctS(b.moveBeat), "average stock move", ud(b.moveBeat))}
      ${tile("AFTER A MISS", pctS(b.moveMiss), "average stock move", ud(b.moveMiss))}
      ${tile("TYPICAL MOVE", `±${ok(b.absMove) ? (b.absMove * 100).toFixed(1) : "—"}%`, "average size, either way")}
    </div>`;
    const sec = b.sectors.map((x) => `<tr data-sector="${esc(x.sector)}"${x.sector === P.sector ? ' class="sel"' : ""}><td class="nm">${esc(x.sector)}</td><td class="n">${x.reported}</td>`
      + `<td class="n"><span class="er-barw"><i style="width:${ok(x.beatRate) ? Math.round(x.beatRate * 100) : 0}%"></i></span>${pct(x.beatRate)}</td><td class="n">${x.miss}</td>`
      + `<td class="n ${ud(x.medSurprise)}">${pctS(x.medSurprise)}</td><td class="n ${ud(x.avgMove)}">${pctS(x.avgMove)}</td></tr>`).join("");
    const rows = visibleRows().slice(0, 60).map((r) => `<tr data-sym="${esc(r.sym)}"${r.sym === P.sym ? ' class="sel"' : ""}><td>${esc(dShort(r.date).toUpperCase())}</td><td class="dim" title="${esc(WHEN[r.when][1])}">${WHEN[r.when][0]}</td>`
      + `<td class="cd">${esc(r.sym)}</td><td class="nm" title="${esc(r.name)}">${esc(r.name)}</td><td class="n">${eps(r.eps)}</td><td class="n dim">${eps(r.est)}</td>`
      + `<td class="n ${ud(r.surprise)}">${pctS(r.surprise)}</td><td>${vbadge(r.verdict)}</td><td class="n ${ud(r.move)}">${pctS(r.move)}</td></tr>`).join("");
    return `${tiles}
      <section class="cr-grp"><h3>BY SECTOR${P.sector ? ` <button type="button" class="cr-btn" data-sector="">ALL SECTORS</button>` : ""}</h3><table class="cr-tab er-sec"><colgroup><col><col class="c-n"><col class="er-bc"><col class="c-n"><col class="c-lv"><col class="c-lv"></colgroup>
        <thead><tr><th>SECTOR</th><th class="n">REPORTED</th><th class="n">BEAT</th><th class="n">MISSED</th><th class="n">MED SURPRISE</th><th class="n">AVG MOVE</th></tr></thead><tbody>${sec}</tbody></table></section>
      <section class="cr-grp"><h3>LATEST REPORTS${P.sector ? " · " + esc(P.sector.toUpperCase()) : ""}</h3><table class="cr-tab er-rep"><colgroup><col class="er-d"><col class="er-w"><col class="c-cd"><col><col class="c-n"><col class="c-n"><col class="c-n"><col class="er-v"><col class="c-n"></colgroup>
        <thead><tr><th>DATE</th><th></th><th class="cd"></th><th>COMPANY</th><th class="n">EPS</th><th class="n">EST</th><th class="n">SURPRISE</th><th></th><th class="n">MOVE</th></tr></thead><tbody>${rows}</tbody></table></section>
      <p class="cr-note">The season runs from a week after the quarter ends to 13 weeks later; each S&P 500 company counts once, with its report in that window. EPS is as Nasdaq lists it, usually adjusted, against the consensus before the report. Beat, in line and miss are at the cent. MOVE is the stock's close-to-close reaction: before the open (BMO), the report day against the day before; after the close (AMC), the next day against the report day; time not given, the day after against the day before.</p>`;
  }

  // ---------- UPCOMING ----------
  function upcomingView() {
    const s = P.snap;
    if (!s.coming.length) return `<section class="cr-grp"><h3>NEXT THREE WEEKS</h3><p class="dim">No reports from the S&P 500, companies over $20B or your watchlist in the next three weeks.</p></section>`;
    let out = "", cur = null, body = "";
    const flush = () => { if (cur) out += `<section class="cr-grp"><h3>${esc(dDay(cur))}</h3><table class="cr-tab er-up"><colgroup><col class="er-w"><col class="c-cd"><col><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-lv"><col class="c-lv"></colgroup>
      <thead><tr><th></th><th class="cd"></th><th>COMPANY</th><th class="n" title="Consensus EPS">EST</th><th class="n" title="EPS a year earlier">YR AGO</th><th class="n" title="Analysts in the consensus">ESTS</th><th class="n" title="At-the-money straddle on the first expiry after the report, as a share of the price">IMPLIED</th><th class="n" title="Average size of the stock's move on its last four reports">TYPICAL</th></tr></thead><tbody>${body}</tbody></table></section>`; body = ""; };
    for (const r of s.coming) {
      if (r.date !== cur) { flush(); cur = r.date; }
      const far = r.expiry && (Date.parse(r.expiry) - Date.parse(r.date)) / 864e5 > 7;
      const rich = ok(r.implied) && ok(r.typical) && !far ? (r.implied > r.typical * 1.25 ? "er-hi" : r.implied < r.typical * 0.8 ? "er-lo" : "") : "";
      body += `<tr data-sym="${esc(r.sym)}"${r.sym === P.sym ? ' class="sel"' : ""}><td class="dim" title="${esc(WHEN[r.when][1])}">${WHEN[r.when][0]}</td><td class="cd">${esc(r.sym)}</td>`
        + `<td class="nm" title="${esc(r.name)}"><span class="nmt">${esc(r.name)}</span>${r.watch ? `<span class="cr-bd" title="On your watchlist">★</span>` : ""}${!r.sp ? `<span class="cr-bd" title="Not in the S&P 500">EX-S&P</span>` : ""}</td>`
        + `<td class="n">${eps(r.est)}</td><td class="n dim">${eps(r.yago)}</td><td class="n dim">${r.n || "—"}</td>`
        + `<td class="n ${far ? "dim" : ""} ${rich}" title="${r.expiry ? `Straddle expiring ${esc(dShort(r.expiry))}${far ? ": more than a week after the report, so it includes ordinary movement too" : ""}` : "No option prices"}">${ok(r.implied) ? `±${(r.implied * 100).toFixed(1)}%${far ? "*" : ""}` : "—"}</td>`
        + `<td class="n">${ok(r.typical) ? `±${(r.typical * 100).toFixed(1)}%` : "—"}</td></tr>`;
    }
    flush();
    return `${out}<p class="cr-note">IMPLIED: what the options market prices for the move, from the at-the-money straddle on the first expiry after the report (* when that expiry is more than a week later, so it also prices ordinary days). Shown brighter when it is well above the stock's TYPICAL move on its last four reports, dimmer when well below. Includes the S&P 500, any company over $20B and your watchlist.</p>`;
  }

  // ---------- pane ----------
  function detail() {
    if (!P.sym) return `<p class="dim">Pick a company.</p>`;
    const d = P.det[P.sym], s = P.snap;
    const row = s?.rows.find((r) => r.sym === P.sym), next = s?.coming.find((r) => r.sym === P.sym);
    const name = d?.name || row?.name || next?.name || P.sym, sector = d?.sector || row?.sector || next?.sector || "";
    let top = `<div class="cr-crumb"><b>${esc(P.sym)}</b>${sector ? ` · ${esc(sector.toUpperCase())}` : ""}</div><h1>${esc(name)}</h1>`;
    if (next) {
      top += `<div class="cr-big"><b>${esc(dShort(next.date))}</b><span>${esc(WHEN[next.when][1].toUpperCase())}</span></div>
        <h4>NEXT REPORT</h4><dl class="cr-kv"><dt>CONSENSUS</dt><dd>${eps(next.est)} EPS <span class="dim">(${next.n || "?"} analysts)</span></dd><dt>YEAR AGO</dt><dd>${eps(next.yago)}</dd>
        <dt>IMPLIED</dt><dd>${ok(next.implied) ? `±${(next.implied * 100).toFixed(1)}% <span class="dim">straddle to ${esc(dShort(next.expiry))}</span>` : "—"}</dd><dt>TYPICAL</dt><dd>${ok(next.typical) ? `±${(next.typical * 100).toFixed(1)}% <span class="dim">last four reports</span>` : "—"}</dd></dl>`;
    } else if (row) {
      top += `<div class="cr-big"><b class="${ud(row.surprise)}">${pctS(row.surprise)}</b><span>SURPRISE</span>${vbadge(row.verdict)}</div>
        <h4>THIS SEASON</h4><dl class="cr-kv"><dt>REPORTED</dt><dd>${esc(dShort(row.date))} · ${esc(WHEN[row.when][1].toLowerCase())}</dd><dt>EPS</dt><dd>${eps(row.eps)} vs ${eps(row.est)} expected</dd>
        <dt>YEAR AGO</dt><dd>${eps(row.yago)}${ok(row.yago) && row.yago > 0 && ok(row.eps) ? ` <span class="dim">(${pctS(row.eps / row.yago - 1, 0)})</span>` : ""}</dd><dt>STOCK</dt><dd class="${ud(row.move)}">${pctS(row.move)} on the report</dd></dl>`;
    }
    if (!d) return top + `<div class="cr-load">Loading past reports…</div>`;
    const rows = (d.history || []).map((h) => `<tr><td>${esc(dShort(h.date).toUpperCase())} ${esc(h.date.slice(2, 4))}</td><td class="dim">${esc(h.qtr)}</td><td class="n">${eps(h.eps)}</td><td class="n dim">${eps(h.est)}</td>`
      + `<td class="n ${ud(h.surprise)}">${pctS(h.surprise)}</td><td class="n ${ud(h.move)}">${pctS(h.move)}</td></tr>`).join("");
    const avg = (d.history || []).map((h) => h.move).filter(ok);
    return top + (rows ? `<h4>LAST FOUR REPORTS</h4><table class="cr-tab sm"><thead><tr><th>DATE</th><th>QUARTER</th><th class="n">EPS</th><th class="n">EST</th><th class="n">SURPRISE</th><th class="n">MOVE</th></tr></thead><tbody>${rows}</tbody></table>
      ${avg.length ? `<p class="cr-src">Average size of the move: ±${(avg.reduce((s, v) => s + Math.abs(v), 0) / avg.length * 100).toFixed(1)}%. Moves use the report's time of day when the calendar has it, otherwise the day before to the day after.</p>` : ""}`
      : `<p class="cr-src">${esc(d.error || "Nasdaq has no earnings history for this company.")}</p>`)
      + `<p class="cr-src"><button type="button" class="cr-btn" data-company="${esc(P.sym)}">OPEN ${esc(P.sym)} COMPANY PAGE</button></p>`;
  }

  // ---------- render ----------
  function body() {
    const s = P.snap;
    if (!s?.ready) {
      if (P.err && !P.status?.building) return `<div class="cr-empty"><p>Couldn't load earnings: ${esc(P.err)}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      return `<section class="cr-grp"><h3>LOADING</h3><table class="cr-tab"><tbody>${Array.from({ length: 12 }, () => `<tr class="cr-sk"><td><i></i></td></tr>`).join("")}</tbody></table></section><p class="cr-note">The first visit reads Nasdaq's earnings calendar for every weekday of the season (about a minute), then prices and option quotes.</p>`;
    }
    return P.view === "season" ? seasonView() : upcomingView();
  }
  function render() {
    if (!P.active) return;
    root.innerHTML = `<div class="cr er">${bar()}<div class="cr-body">${body()}</div>${foot()}</div>`;
    renderDetail();
    P.lastW = root.clientWidth;
  }
  function renderDetail() { if (P.active) pane.innerHTML = `<div class="cr-pane er-pane">${P.snap?.ready ? detail() : `<p class="dim">Waiting for the calendar…</p>`}</div>`; }

  // ---------- events ----------
  const at = (e, sel) => e.target.closest?.(sel);
  function setView(v) {
    if (P.view === v) return;
    P.view = v; save(); chrome();
    const list = v === "season" ? visibleRows() : P.snap?.coming || [];
    if (list.length && !list.some((r) => r.sym === P.sym)) P.sym = list[0].sym;
    render(); loadDetail(); root.scrollTop = 0;
  }
  function pick(sym) { P.sym = sym; save(); render(); loadDetail(); }
  function move(d) {
    const list = (P.view === "season" ? visibleRows().slice(0, 60) : P.snap?.coming || []).map((r) => r.sym);
    if (!list.length) return;
    pick(list[Math.max(0, Math.min(list.length - 1, list.indexOf(P.sym) + d))]);
    root.querySelector("tr.sel")?.scrollIntoView({ block: "nearest" });
  }
  function reload() { call("earn:reload").catch(() => {}); P.err = null; P.det = {}; setTimeout(() => call("earn:status").then(onStatus).catch(() => {}), 300); }
  function onClick(e) {
    const v = at(e, "[data-view]"); if (v) return setView(v.dataset.view);
    if (at(e, "[data-act]")) return reload();
    const sc = at(e, "[data-sector]"); if (sc) { P.sector = sc.dataset.sector || null; if (P.sector === null || !visibleRows().some((r) => r.sym === P.sym)) P.sym = visibleRows()[0]?.sym || P.sym; save(); render(); loadDetail(); return; }
    const co = at(e, "[data-company]"); if (co) { window.WireCompanyPage?.open(co.dataset.company); return; }
    const r = at(e, "tr[data-sym]"); if (r) pick(r.dataset.sym);
  }
  root.addEventListener("click", onClick);
  pane.addEventListener("click", onClick);
  document.addEventListener("click", (e) => { if (P.active) { const v = at(e, "#phTools [data-view]"); if (v) setView(v.dataset.view); } });
  new ResizeObserver(() => { if (P.active && Math.abs(root.clientWidth - P.lastW) > 24) render(); }).observe(document.body);
  if (api?.page) api.page.on("earn:update", onStatus);

  (window.WirePages ||= {}).earn = {
    show() { P.active = true; chrome(); render(); call("earn:status").then(onStatus).catch(() => {}); loadSnap(); },
    hide() { P.active = false; },
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key;
      if (k === "1") { e.preventDefault(); setView("season"); }
      else if (k === "2") { e.preventDefault(); setView("upcoming"); }
      else if (k === "v" || k === "V") { e.preventDefault(); setView(P.view === "season" ? "upcoming" : "season"); }
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "Escape" && P.sector) { e.preventDefault(); P.sector = null; save(); render(); }
      else if (k === "r" || k === "R") { e.preventDefault(); reload(); }
    },
    restore() { renderDetail(); },
    detail: () => pane
  };
})();
