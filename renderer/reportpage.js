/* Tickerkite Report builder (RPT, under TOP): tick pages on the left, put them in order on the right, build one PDF.
   A pick is a page id ("credit:bonds"), a saved graph ("graph:<name>"), or an item made here: { u, k: "chart"|"text"|"pack", … },
   edited in the main column by renderer/reportedit.js.
   Building opens each page in turn, waits for its data, reads it with renderer/report.js and hands the lot to
   src/report.js. Picks, name and saved sets are kept in localStorage. */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = window.WireUI.esc;
  // [heading, [[code, label, page, view]]]; view = a data-view button in that page's header
  const LIST = [
    ["NEWS", [["TOP", "Top news", "news"], ["BRF", "Morning brief", "brief"]]],
    ["MACRO", [["ECST", "Macro scorecard", "score"], ["WARN", "Warning history", "warn"], ["VERT", "Verticals: Board", "vert", "board"], ["VERT", "Verticals: All signals", "vert", "signals"],
      ["ECO", "Economic calendar", "calendar"], ["FED", "Fed path", "fed"], ["GC", "Yield curve", "curve"],
      ["BK", "Bankruptcies: Filings", "bk", "filings"], ["BK", "Bankruptcies: Banks", "bk", "banks"], ["BK", "Bankruptcies: Credit stress", "bk", "stress"]]],
    ["MARKETS", [["WEI", "World indices", "markets"], ["SEC", "Sector deep dive", "sectors"], ["MAP", "Sector map", "map"], ["CTRY", "Countries: Table", "ctry", "table"], ["CTRY", "Countries: Ranking", "ctry", "ranking"],
      ["CMDTY", "Commodities: Prices", "cmdty", "prices"], ["CMDTY", "Commodities: Ratios", "cmdty", "ratios"], ["CDS", "Credit: Default swaps", "credit", "cds"], ["CDS", "Credit: Bond spreads", "credit", "bonds"],
      ["FX", "Currencies", "fx"], ["MA", "Mergers and acquisitions", "mna"], ["GP", "Graphs", "graphs"]]],
    ["EQUITY", [["SCRN", "Stock screener", "screen"], ["DES", "Company", "company"], ["EARN", "Earnings: Season", "earn", "season"], ["EARN", "Earnings: Upcoming", "earn", "upcoming"],
      ["HF", "Hedge funds: Funds", "hf", "funds"], ["HF", "Hedge funds: Overlap", "hf", "overlap"], ["HF", "Hedge funds: Crowded", "hf", "crowded"]]]
  ];
  const ITEMS = new Map(LIST.flatMap(([, xs]) => xs.map(([code, label, page, view]) => { const id = page + (view ? ":" + view : ""); return [id, { id, code, label, page, view }]; })));
  const NAME = "Tickerkite Report", WAIT_MS = 20e3;
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const E = window.TkReportEdit, own = (x) => typeof x === "object";
  /** Valid picks only; items made here are copied, so a saved set never changes when you edit the report. */
  const known = (ids) => (Array.isArray(ids) ? [...new Set(ids)].flatMap((x) => (typeof x === "string" ? (ITEMS.has(x) || x.startsWith("graph:") ? [x] : []) : E.clean(x))) : []);
  const info = (x) => (own(x) ? E.info(x) : x.startsWith("graph:") ? { code: "GP", label: x.slice(6) } : ITEMS.get(x));
  const cur = load("wire.rpt", {});
  const R = { active: false, picks: known(cur.picks), name: String(cur.name || NAME), sets: load("wire.rpt.sets", []), msg: "", busy: false, stop: false, drag: null, edit: null, graphs: [], charts: cur.charts !== false };
  if (!Array.isArray(R.sets)) R.sets = [];
  const save = () => store("wire.rpt", { picks: R.picks, name: R.name, charts: R.charts });

  // ---------- page ----------
  const root = $("#report"), pane = $("#reportdetail");
  function render() {
    if (!R.active) return;
    window.WireChrome?.status("report", `${R.picks.length} PICKED`);
    const item = R.edit && R.picks.find((x) => x.u === R.edit);
    if (item) return E.open(root, item, { save: () => { save(); renderDetail(); }, done: () => { if (E.empty(item)) R.picks = R.picks.filter((x) => x !== item); R.edit = null; change(); } });
    R.edit = null;
    const mine = R.graphs.length ? [["YOUR GRAPHS", R.graphs.map((g) => ["GP", g.name, "graph", g.name])]] : [];
    root.innerHTML = `<div class="rp">${[...LIST, ...mine].map(([h, xs]) => `<section><h3>${h}</h3>${xs.map(([code, label, page, view]) => {
      const id = page + (view ? ":" + view : ""), n = R.picks.indexOf(id) + 1;
      return `<label class="rp-i${n ? " on" : ""}"><input type="checkbox" data-id="${esc(id)}"${n ? " checked" : ""}><b>${code}</b><span>${esc(label)}</span>${n ? `<em>${n}</em>` : ""}</label>`;
    }).join("")}</section>`).join("")}</div>`;
  }
  function renderDetail() {
    if (!R.active || window.WireInstrument?.isOpen()) return;
    const last = R.picks.length - 1;
    pane.innerHTML = `<div class="rp-p"><h3>IN THIS REPORT</h3>
      ${R.picks.length ? `<ol>${R.picks.map((id, i) => { const x = info(id); return `<li draggable="true" data-i="${i}"${own(id) && id.u === R.edit ? ' class="ed"' : ""}><i>⠿</i><b>${x.code}</b>${own(id) ? `<button type="button" class="rp-e" data-edit title="Edit">${esc(x.label)}</button>` : `<span>${esc(x.label)}</span>`}
        <button type="button" data-mv="-1" aria-label="Move ${esc(x.label)} up"${i ? "" : " disabled"}>▲</button><button type="button" data-mv="1" aria-label="Move ${esc(x.label)} down"${i < last ? "" : " disabled"}>▼</button><button type="button" data-rm aria-label="Remove ${esc(x.label)}">×</button></li>`; }).join("")}</ol>`
      : `<p class="dim">Tick pages on the left. They print in the order you tick them; drag or use the arrows to change it.</p>`}
      <h3>ADD</h3>
      <div class="rp-b"><button type="button" data-add="chart">+ CHART</button><button type="button" data-add="text">+ TEXT</button><button type="button" data-add="pack">+ COMPANIES</button></div>
      <h3>BUILD</h3>
      <label class="rp-n">NAME<input id="rpname" maxlength="60" spellcheck="false" value="${esc(R.name)}"></label>
      <label class="rp-c"><input type="checkbox" id="rpcharts"${R.charts ? " checked" : ""}>Print the charts on each page</label>
      <div class="rp-b"><button type="button" class="go" data-act="build"${R.picks.length ? "" : " disabled"}>BUILD PDF</button><button type="button" data-act="set"${R.picks.length ? "" : " disabled"}>SAVE SET</button><button type="button" data-act="clear"${R.picks.length ? "" : " disabled"}>CLEAR</button></div>
      <p class="rp-m" role="status">${esc(R.msg)}</p>
      ${R.sets.length ? `<h3>SAVED SETS</h3>${R.sets.map((s, i) => `<div class="rp-s"><button type="button" data-set="${i}">${esc(s.name)} <span class="dim">${known(s.picks).length} items</span></button><button type="button" data-del="${i}" aria-label="Delete ${esc(s.name)}">×</button></div>`).join("")}` : ""}
      <p class="dim rp-h">Each page prints as you last left it: same period, sort and filters. Sector deep dive, Company and Graphs print whichever one you had open.</p></div>`;
  }
  const paint = () => { render(); renderDetail(); };
  const change = () => { R.msg = ""; save(); const y = root.scrollTop; paint(); root.scrollTop = y; };
  const move = (from, to) => { if (to < 0 || to >= R.picks.length || from === to) return; R.picks.splice(to, 0, ...R.picks.splice(from, 1)); change(); };

  root.addEventListener("change", (e) => {
    const id = e.target.dataset?.id; if (!id) return;
    R.picks = e.target.checked ? [...R.picks, id] : R.picks.filter((x) => x !== id);
    change(); root.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus();
  });
  pane.addEventListener("input", (e) => { if (e.target.id === "rpname") { R.name = e.target.value; save(); } });
  pane.addEventListener("change", (e) => { if (e.target.id === "rpcharts") { R.charts = e.target.checked; save(); } });
  const edit = (u) => { const old = R.picks.find((x) => x.u === R.edit); if (old && old.u !== u && E.empty(old)) R.picks = R.picks.filter((x) => x !== old); R.edit = u; change(); root.scrollTop = 0; };
  pane.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const i = +b.closest("li")?.dataset.i;
    if (b.dataset.add) { const x = E.make(b.dataset.add); R.picks.push(x); return edit(x.u); }
    if ("edit" in b.dataset) return edit(R.picks[i].u);
    if (b.dataset.mv) return move(i, i + +b.dataset.mv);
    if ("rm" in b.dataset) { R.picks.splice(i, 1); return change(); }
    if (b.dataset.set) { const s = R.sets[+b.dataset.set]; R.edit = null; R.picks = known(s.picks); R.name = s.name; return change(); }
    if (b.dataset.del) {
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "DELETE?"; return; }
      R.sets.splice(+b.dataset.del, 1); store("wire.rpt.sets", R.sets); return change();
    }
    if (b.dataset.act === "clear") { R.picks = []; return change(); }
    if (b.dataset.act === "set") {
      const name = R.name.trim() || NAME, old = R.sets.findIndex((s) => s.name === name), s = { name, picks: structuredClone(R.picks) };
      if (old >= 0) R.sets[old] = s; else R.sets.push(s);
      store("wire.rpt.sets", R.sets); change(); R.msg = `Saved the set "${name}".`; return renderDetail();
    }
    if (b.dataset.act === "build") build();
  });
  pane.addEventListener("dragstart", (e) => { const li = e.target.closest?.("li"); if (li) { R.drag = +li.dataset.i; e.dataTransfer.effectAllowed = "move"; li.classList.add("drag"); } });
  pane.addEventListener("dragover", (e) => { const li = e.target.closest("li"); if (R.drag == null || !li) return; e.preventDefault(); pane.querySelectorAll("li.over").forEach((x) => x.classList.remove("over")); li.classList.add("over"); });
  pane.addEventListener("drop", (e) => { const li = e.target.closest("li"); if (R.drag == null || !li) return; e.preventDefault(); move(R.drag, +li.dataset.i); });
  pane.addEventListener("dragend", () => { R.drag = null; renderDetail(); });

  // ---------- build ----------
  const cover = document.createElement("div");
  cover.className = "rp-cover"; cover.hidden = true;
  cover.innerHTML = `<div role="status"><b></b><span></span><button type="button">CANCEL</button></div>`;
  document.body.append(cover);
  cover.querySelector("button").addEventListener("click", () => { R.stop = true; });
  // the pages behind the cover must not react to keys while they are being read
  document.addEventListener("keydown", (e) => { if (!R.busy) return; if (e.key === "Escape") R.stop = true; if (!cover.contains(e.target) || e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shown = (e) => e.getClientRects().length > 0;

  /** Read a page once it has data and has stopped changing. null = no data in time (or cancelled). */
  async function readWhenReady(page) {
    const t0 = Date.now(); let prev = "", rep = null;
    while (!R.stop && Date.now() - t0 < WAIT_MS) {
      await wait(400);
      const els = [...document.querySelectorAll(page === "map" ? "#mapdetail" : `.main > .${page}-only`)];
      if (els.some((e) => [...e.querySelectorAll(".skw,.cr-sk")].some(shown))) { prev = ""; continue; }
      rep = window.TkReport.read(page, { charts: R.charts || page === "graphs" || page === "curve" });
      if (!rep.blocks.some((b) => /^(table|chart|image)$/.test(b.type))) { rep = null; continue; }
      const sig = rep.blocks.map((b) => `${b.type}${b.title || ""}${b.rows?.length || ""}`).join();
      const loading = els.some((e) => /\bloading\b/i.test(e.innerText)) && Date.now() - t0 < WAIT_MS / 2;
      if (sig === prev && !loading) return rep;
      prev = sig;
    }
    return R.stop ? null : rep;
  }
  /** Report parts for something made here or a saved graph: { parts, missing }. */
  async function ownParts(x, say) {
    if (x.k === "text") return { parts: [{ kind: "text", code: "TEXT", title: x.title, blocks: [{ type: "text", text: x.body || " " }] }], missing: [] };
    if (x.k === "pack") return window.TkReportPack.build(x.syms, { say, stopped: () => R.stop, both: x.both });
    const g = own(x) ? null : (await api.page.invoke("graphs:list")).find((y) => y.name === x.slice(6));
    const spec = own(x) ? x : g && { ...g.spec, title: g.name };
    if (!spec) return { parts: [], missing: [`${info(x).label} (graph deleted)`] };
    const { data, recessions } = await window.TkReportChart.load(spec.series.map((s) => s.src)), p = window.TkReportChart.part(spec, data, { recessions });
    const bad = spec.series.filter((s) => data[s.src]?.error).map((s) => s.src.replace(/^\w+:/, ""));
    if (p && bad.length) p.blocks.push({ type: "note", text: `Left out, couldn't load: ${bad.join(", ")}.` });
    return p ? { parts: [p], missing: [] } : { parts: [], missing: [info(x).label] };
  }
  const pickView = (v) => { const b = document.querySelector(`#phTools [data-view="${v}"]`); if (b && b.getAttribute("aria-selected") !== "true") b.click(); };
  const nowView = () => document.querySelector('#phTools [data-view][aria-selected="true"]')?.dataset.view;

  async function build() {
    if (R.busy || !R.picks.length) return null;
    R.busy = true; R.stop = false; cover.hidden = false;
    const parts = [], missing = [], before = new Map(), seen = new Map(), title = R.name.trim() || NAME;
    const say = (a, b) => { cover.querySelector("b").textContent = a; cover.querySelector("span").textContent = b; };
    let r;
    try {
      for (const [i, id] of R.picks.entries()) {
        if (R.stop) break;
        const x = info(id), step = `BUILDING ${i + 1} OF ${R.picks.length}`;
        say(step, x.label);
        if (!ITEMS.has(id)) { const o = await ownParts(id, (s) => say(step, s)); parts.push(...o.parts); missing.push(...o.missing); continue; }
        window.WireApp.setPage(x.page);
        if (x.view) { if (!before.has(x.page)) before.set(x.page, nowView()); pickView(x.view); }
        const rep = await readWhenReady(x.page);
        if (rep) { // the chart in the right-hand pane is the same for every view of a page: print it once
          const had = seen.get(x.page) || seen.set(x.page, new Set()).get(x.page), old = new Set(had);
          rep.blocks = rep.blocks.filter((b) => { if (!b.from) return true; had.add(b.from); return !old.has(b.from); });
        }
        if (rep) parts.push({ ...rep, title: x.page === "company" ? rep.title : x.label }); else if (!R.stop) missing.push(x.label);
      }
      for (const [page, view] of before) if (view) { window.WireApp.setPage(page); pickView(view); } // leave every page as it was
      if (R.stop) r = { ok: false, error: "Cancelled." };
      else if (!parts.length) r = { ok: false, error: "None of these pages had data yet. Open one to let it load, then try again." };
      else { say("SAVING THE PDF", title); r = await api.page.invoke("report:save", { code: "RPT", title, parts, missing }); }
    } catch (e) { r = { ok: false, error: String(e.message || e) }; }
    R.busy = false; cover.hidden = true;
    R.msg = r.ok ? `Saved ${r.path.split("/").pop()} in Downloads.${missing.length ? ` Left out, no data yet: ${missing.join(", ")}.` : ""}` : r.error;
    window.WireApp.setPage("report");
    return r;
  }

  (window.WirePages ||= {}).report = {
    show() { R.active = true; paint(); api.page.invoke("graphs:list").then((l) => { const had = R.graphs.map((g) => g.name).join("\n"); R.graphs = l || []; if (R.active && !R.edit && had !== R.graphs.map((g) => g.name).join("\n")) { const y = root.scrollTop; render(); root.scrollTop = y; } }).catch(() => {}); },
    hide() { R.active = false; },
    key(e) { if (e.key === "Enter" && !/^(INPUT|BUTTON|SELECT|TEXTAREA)$/.test(e.target.tagName) && !R.edit) build(); },
    restore() { renderDetail(); },
    detail: () => pane
  };
  window.WireReportPage = { build, edit, picks: () => R.picks, items: () => [...ITEMS.keys()], pick: (ids) => { R.picks = known(ids); change(); } };
})();
