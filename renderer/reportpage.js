/* Tickerkite Report builder (RPT, under TOP): tick pages on the left, put them in order on the right, build one PDF.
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
  const known = (ids) => (Array.isArray(ids) ? [...new Set(ids)].filter((x) => ITEMS.has(x)) : []);
  const cur = load("wire.rpt", {});
  const R = { active: false, picks: known(cur.picks), name: String(cur.name || NAME), sets: load("wire.rpt.sets", []), msg: "", busy: false, stop: false, drag: null };
  if (!Array.isArray(R.sets)) R.sets = [];
  const save = () => store("wire.rpt", { picks: R.picks, name: R.name });

  // ---------- page ----------
  const root = $("#report"), pane = $("#reportdetail");
  function render() {
    if (!R.active) return;
    root.innerHTML = `<div class="rp">${LIST.map(([h, xs]) => `<section><h3>${h}</h3>${xs.map(([code, label, page, view]) => {
      const id = page + (view ? ":" + view : ""), n = R.picks.indexOf(id) + 1;
      return `<label class="rp-i${n ? " on" : ""}"><input type="checkbox" data-id="${id}"${n ? " checked" : ""}><b>${code}</b><span>${esc(label)}</span>${n ? `<em>${n}</em>` : ""}</label>`;
    }).join("")}</section>`).join("")}</div>`;
    window.WireChrome?.status("report", `${R.picks.length} PICKED`);
  }
  function renderDetail() {
    if (!R.active || window.WireInstrument?.isOpen()) return;
    const last = R.picks.length - 1;
    pane.innerHTML = `<div class="rp-p"><h3>IN THIS REPORT</h3>
      ${R.picks.length ? `<ol>${R.picks.map((id, i) => { const x = ITEMS.get(id); return `<li draggable="true" data-i="${i}"><i>⠿</i><b>${x.code}</b><span>${esc(x.label)}</span>
        <button type="button" data-mv="-1" aria-label="Move ${esc(x.label)} up"${i ? "" : " disabled"}>▲</button><button type="button" data-mv="1" aria-label="Move ${esc(x.label)} down"${i < last ? "" : " disabled"}>▼</button><button type="button" data-rm aria-label="Remove ${esc(x.label)}">×</button></li>`; }).join("")}</ol>`
      : `<p class="dim">Tick pages on the left. They print in the order you tick them; drag or use the arrows to change it.</p>`}
      <h3>BUILD</h3>
      <label class="rp-n">NAME<input id="rpname" maxlength="60" spellcheck="false" value="${esc(R.name)}"></label>
      <div class="rp-b"><button type="button" class="go" data-act="build"${R.picks.length ? "" : " disabled"}>BUILD PDF</button><button type="button" data-act="set"${R.picks.length ? "" : " disabled"}>SAVE SET</button><button type="button" data-act="clear"${R.picks.length ? "" : " disabled"}>CLEAR</button></div>
      <p class="rp-m" role="status">${esc(R.msg)}</p>
      ${R.sets.length ? `<h3>SAVED SETS</h3>${R.sets.map((s, i) => `<div class="rp-s"><button type="button" data-set="${i}">${esc(s.name)} <span class="dim">${known(s.picks).length} pages</span></button><button type="button" data-del="${i}" aria-label="Delete ${esc(s.name)}">×</button></div>`).join("")}` : ""}
      <p class="dim rp-h">Each page prints as you last left it: same period, sort and filters. Sector deep dive, Company and Graphs print whichever one you had open.</p></div>`;
  }
  const paint = () => { render(); renderDetail(); };
  const change = () => { R.msg = ""; save(); const y = root.scrollTop; paint(); root.scrollTop = y; };
  const move = (from, to) => { if (to < 0 || to >= R.picks.length || from === to) return; R.picks.splice(to, 0, ...R.picks.splice(from, 1)); change(); };

  root.addEventListener("change", (e) => {
    const id = e.target.dataset?.id; if (!id) return;
    R.picks = e.target.checked ? [...R.picks, id] : R.picks.filter((x) => x !== id);
    change(); root.querySelector(`[data-id="${id}"]`)?.focus();
  });
  pane.addEventListener("input", (e) => { if (e.target.id === "rpname") { R.name = e.target.value; save(); } });
  pane.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const i = +b.closest("li")?.dataset.i;
    if (b.dataset.mv) return move(i, i + +b.dataset.mv);
    if ("rm" in b.dataset) { R.picks.splice(i, 1); return change(); }
    if (b.dataset.set) { const s = R.sets[+b.dataset.set]; R.picks = known(s.picks); R.name = s.name; return change(); }
    if (b.dataset.del) {
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "DELETE?"; return; }
      R.sets.splice(+b.dataset.del, 1); store("wire.rpt.sets", R.sets); return change();
    }
    if (b.dataset.act === "clear") { R.picks = []; return change(); }
    if (b.dataset.act === "set") {
      const name = R.name.trim() || NAME, old = R.sets.findIndex((s) => s.name === name), s = { name, picks: [...R.picks] };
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
      rep = window.TkReport.read(page);
      if (!rep.blocks.some((b) => b.type === "table" || b.type === "chart")) { rep = null; continue; }
      const sig = rep.blocks.map((b) => `${b.type}${b.title || ""}${b.rows?.length || ""}`).join();
      const loading = els.some((e) => /\bloading\b/i.test(e.innerText)) && Date.now() - t0 < WAIT_MS / 2;
      if (sig === prev && !loading) return rep;
      prev = sig;
    }
    return R.stop ? null : rep;
  }
  const pickView = (v) => { const b = document.querySelector(`#phTools [data-view="${v}"]`); if (b && b.getAttribute("aria-selected") !== "true") b.click(); };
  const nowView = () => document.querySelector('#phTools [data-view][aria-selected="true"]')?.dataset.view;

  async function build() {
    if (R.busy || !R.picks.length) return null;
    R.busy = true; R.stop = false; cover.hidden = false;
    const parts = [], missing = [], before = new Map(), title = R.name.trim() || NAME;
    const say = (a, b) => { cover.querySelector("b").textContent = a; cover.querySelector("span").textContent = b; };
    let r;
    try {
      for (const [i, id] of R.picks.entries()) {
        if (R.stop) break;
        const x = ITEMS.get(id);
        say(`BUILDING ${i + 1} OF ${R.picks.length}`, x.label);
        window.WireApp.setPage(x.page);
        if (x.view) { if (!before.has(x.page)) before.set(x.page, nowView()); pickView(x.view); }
        const rep = await readWhenReady(x.page);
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
    show() { R.active = true; paint(); },
    hide() { R.active = false; },
    key(e) { if (e.key === "Enter" && !/^(INPUT|BUTTON)$/.test(e.target.tagName)) build(); },
    restore() { renderDetail(); },
    detail: () => pane
  };
  window.WireReportPage = { build, items: () => [...ITEMS.keys()], pick: (ids) => { R.picks = known(ids); change(); } };
})();
