/* Tickerkite report items made in the Report builder: a chart, a text box, a company pack. This holds their shape (make,
   clean, info, empty) and the editor that opens in the main column. Drawing is in reportchart.js, company data in reportpack.js. */
(() => {
  const node = typeof window === "undefined";
  const RANGES = ["1M", "3M", "6M", "YTD", "1Y", "2Y", "3Y", "5Y", "10Y", "20Y", "MAX", "CUSTOM"];
  const STYLES = [["line", "LINES"], ["area", "AREA"], ["bars", "COLUMNS"], ["rank", "RETURNS"]], MODES = [["shared", "ONE SCALE"], ["norm", "START AT 100"], ["panels", "SEPARATE PANELS"]], TFS = [["level", "Level"], ["yoy", "% vs year ago"], ["chg", "Change"]];
  const MAX_SERIES = 12, MAX_SYMS = 12;
  const str = (v, n) => String(v ?? "").slice(0, n), pick = (v, list, d) => (list.some(([k]) => k === v) ? v : d);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const SYM = /^[A-Z0-9.^=\-]{1,15}$/;

  /** A valid copy of an item as [item], or [] if it isn't one. */
  function clean(x) {
    if (!x || typeof x !== "object") return [];
    const u = str(x.u, 20) || uid(), title = str(x.title, 120);
    if (x.k === "text") return [{ u, k: "text", title, body: str(x.body, 20000) }];
    if (x.k === "pack") return [{ u, k: "pack", syms: [...new Set((Array.isArray(x.syms) ? x.syms : []).map((s) => str(s, 15).toUpperCase()).filter((s) => SYM.test(s)))].slice(0, MAX_SYMS), both: x.both !== false }];
    if (x.k !== "chart") return [];
    const series = (Array.isArray(x.series) ? x.series : []).filter((s) => /^(fred|yahoo):.+/.test(s?.src)).slice(0, MAX_SERIES).map((s) => ({ src: str(s.src, 60), tf: pick(s.tf, TFS, "level"), ma: s.ma > 1 ? Math.min(400, Math.floor(s.ma)) : 0 }));
    const notes = (Array.isArray(x.notes) ? x.notes : []).slice(0, 12).flatMap((n) => (n?.type === "v" && Number.isFinite(n.t) ? [{ type: "v", t: n.t, text: str(n.text, 60) }] : n?.type === "h" && Number.isFinite(n.v) ? [{ type: "h", v: n.v, text: str(n.text, 60) }] : []));
    return [{ u, k: "chart", title, style: pick(x.style, STYLES, "line"), mode: pick(x.mode, MODES, "shared"), range: RANGES.includes(x.range) ? x.range : "1Y", from: str(x.from, 10), to: str(x.to, 10), rec: !!x.rec, series, notes }];
  }
  const make = (k) => clean({ k })[0];
  const empty = (x) => (x.k === "text" ? !x.title.trim() && !x.body.trim() : x.k === "pack" ? !x.syms.length : !x.series.length);
  const info = (x) => (x.k === "text" ? { code: "TEXT", label: x.title || x.body.trim().split("\n")[0].slice(0, 60) || "New text" } : x.k === "pack" ? { code: "DES", label: x.syms.length ? `Companies: ${x.syms.join(", ")}` : "New company pack" }
    : { code: "CHART", label: x.title || x.series.map((s) => s.src.replace(/^\w+:/, "")).join(", ") || "New chart" });
  if (node) { module.exports = { clean, make, empty, info }; return; }

  // ---------- editor ----------
  const api = window.wire, C = window.TkReportChart, esc = window.WireUI.esc;
  const START = [
    ["Big tech this year", { style: "rank", range: "YTD", series: ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA"].map((s) => ({ src: "yahoo:" + s })) }],
    ["Treasury yields", { range: "2Y", series: ["DGS2", "DGS10", "DGS30"].map((s) => ({ src: "fred:" + s })) }],
    ["Inflation and the Fed", { range: "10Y", rec: true, series: [{ src: "fred:CPIAUCSL", tf: "yoy" }, { src: "fred:FEDFUNDS" }] }],
    ["Stocks, bonds, gold, oil", { mode: "norm", range: "1Y", series: ["SPY", "TLT", "GLD", "USO"].map((s) => ({ src: "yahoo:" + s })) }]
  ];
  let picks = null, seq = 0;
  const seg = (name, list, v) => `<span class="rp-g" role="group">${list.map(([k, l]) => `<button type="button" data-${name}="${k}" aria-pressed="${k === v}">${l}</button>`).join("")}</span>`;

  /** Search box with suggestions. onPick(src or symbol); econ = also offer FRED series. */
  function finder(box, econ, onPick) {
    box.innerHTML = `<input type="text" spellcheck="false" autocomplete="off" aria-label="Add" placeholder="${econ ? "Ticker, company or economic series: NVDA, 10-year, UNRATE" : "Ticker or company: NVDA, Costco"}"><div class="rp-f" hidden></div>`;
    const inp = box.firstChild, list = box.lastChild; let L = [], at = -1, timer, n = 0;
    const show = () => { list.hidden = !L.length; list.innerHTML = L.map((x, i) => `<button type="button" tabindex="-1" data-f="${i}"${i === at ? ' class="on"' : ""}><b>${esc(x.id)}</b><span>${esc(x.name)}</span><em>${esc(x.kind)}</em></button>`).join(""); };
    const take = (src) => { n++; clearTimeout(timer); inp.value = ""; L = []; at = -1; show(); onPick(src); inp.focus(); };
    const find = async () => {
      const q = inp.value.trim(), me = ++n, low = q.toLowerCase(); if (!q || q.includes(",")) { L = []; return show(); }
      if (econ) picks ||= (await api.page.invoke("graphs:picks").catch(() => null))?.indicators || null;
      const eco = econ ? (picks || []).filter((p) => (p.name + " " + p.src).toLowerCase().includes(low)).slice(0, 5).map((p) => ({ src: p.src, id: p.src.replace(/^\w+:/, ""), name: p.name, kind: p.section || "Economy" })) : [];
      if (me !== n) return; L = eco; at = -1; show();
      const hits = await api.page.invoke("cmd:search", q).catch(() => []); if (me !== n) return;
      L = [...eco, ...(hits || []).slice(0, 7).map((h) => ({ src: "yahoo:" + h.sym, id: h.sym, name: h.name, kind: h.kind }))]; show();
    };
    inp.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(find, 180); });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = Math.max(-1, Math.min(L.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))); show(); }
      else if (e.key === "Escape") { n++; L = []; show(); }
      else if (e.key === "Enter" && inp.value.trim()) { const v = inp.value.trim(), hit = L[at] || L.find((x) => x.id.toUpperCase() === v.toUpperCase()); take(hit ? hit.src : v); }
    });
    inp.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== inp) { L = []; show(); } }, 150));
    list.addEventListener("mousedown", (e) => { const b = e.target.closest("[data-f]"); if (b) { e.preventDefault(); take(L[+b.dataset.f].src); } });
    return inp;
  }

  function open(root, x, { save, done }) {
    const me = ++seq, live = () => me === seq && root.isConnected;
    const head = (t) => `<div class="rp-t"><h3>${t}</h3><button type="button" class="go" data-done>DONE</button></div>`;
    const el = document.createElement("div"); el.className = "rp rp-ed";
    const $ = (s) => el.querySelector(s);
    el.addEventListener("click", (e) => { if (e.target.closest("[data-done]")) { seq++; done(); } });
    root.replaceChildren(el);

    if (x.k === "text") {
      el.innerHTML = `${head("TEXT")}<label class="rp-n">HEADING<input data-k="title" maxlength="120" value="${esc(x.title)}" placeholder="My view"></label>
        <textarea data-k="body" maxlength="20000" aria-label="Text" placeholder="Write anything. Leave a blank line between paragraphs. Start a line with - for a bullet."></textarea>
        <p class="dim">Whatever comes next in the report runs on under your text, on the same page if it fits.</p>`;
      $("textarea").value = x.body;
      el.addEventListener("input", (e) => { const k = e.target.dataset.k; if (k) { x[k] = e.target.value; save(); } });
      return ($(x.title || x.body ? "textarea" : "input")).focus();
    }

    if (x.k === "pack") {
      el.innerHTML = `${head("COMPANIES")}<div class="rp-find"></div><p class="rp-m" role="status"></p><div class="rp-chips"></div>
        <label class="rp-c"><input type="checkbox" data-both${x.both ? " checked" : ""}>Start with a side-by-side comparison</label><div class="rp-b"><button type="button" data-watch>ADD MY WATCHLIST</button></div>
        <p class="dim">Each company gets one page: price chart, key figures, five years of results, last reports and headlines. Up to ${MAX_SYMS}. You can type several at once: NVDA, AMD, AVGO.</p>`;
      const chips = () => { $(".rp-chips").innerHTML = x.syms.map((s, i) => `<span>${esc(s)}<button type="button" data-x="${i}" aria-label="Remove ${esc(s)}">×</button></span>`).join(""); };
      const add = (list) => {
        const bad = [], over = []; let m = "";
        for (const r of list) { const s = r.trim().replace(/^yahoo:/i, "").toUpperCase(); if (!s || x.syms.includes(s)) continue; if (!SYM.test(s)) bad.push(r.trim()); else if (x.syms.length >= MAX_SYMS) over.push(s); else x.syms.push(s); }
        if (bad.length) m += `Not a ticker: ${bad.join(", ")}. `; if (over.length) m += `Up to ${MAX_SYMS} companies; left out ${over.join(", ")}.`;
        $(".rp-m").textContent = m; chips(); save();
      };
      const inp = finder($(".rp-find"), false, (s) => add(s.split(",")));
      el.addEventListener("click", async (e) => {
        const b = e.target.closest("button"); if (!b) return;
        if (b.dataset.x) { x.syms.splice(+b.dataset.x, 1); chips(); save(); }
        if ("watch" in b.dataset) { const w = (await api.page.invoke("graphs:picks").catch(() => null))?.watch || []; if (!live()) return; if (w.length) add(w.map((y) => y.src)); else $(".rp-m").textContent = "Your watchlist is empty."; }
      });
      el.addEventListener("change", (e) => { if ("both" in e.target.dataset) { x.both = e.target.checked; save(); } });
      chips(); return inp.focus();
    }

    el.innerHTML = `${head("CHART")}<label class="rp-n">TITLE<input data-k="title" maxlength="120" value="${esc(x.title)}" placeholder="Leave empty to use the series names"></label>
      <div class="rp-find"></div><p class="rp-m" role="status"></p><div class="rp-start"></div><div class="rp-ser"></div>
      <div class="rp-o"></div><div class="rp-notes"></div><div class="rp-paper"></div>`;
    let msg = "";
    const say = (m) => { msg = m; $(".rp-m").textContent = m; };
    const names = {};
    function controls() {
      $(".rp-start").innerHTML = x.series.length ? "" : `<span class="dim">Or start from</span>${START.map(([l], i) => `<button type="button" data-start="${i}">${l}</button>`).join("")}`;
      const rank = x.style === "rank", cap = C.MAX[x.style];
      $(".rp-ser").innerHTML = x.series.map((s, i) => `<div${i >= cap ? ' class="off"' : ""}><i style="background:${rank ? C.COLORS[0] : C.COLORS[i % C.COLORS.length]}"></i><b>${esc(s.src.replace(/^\w+:/, ""))}</b><span>${esc(names[s.src] || "")}</span>
        ${rank ? "" : `<select data-tf="${i}" aria-label="Show as">${TFS.map(([k, l]) => `<option value="${k}"${k === s.tf ? " selected" : ""}>${l}</option>`).join("")}</select><select data-ma="${i}" aria-label="Average">${[0, 3, 12, 20, 50, 200].map((n) => `<option value="${n}"${n === s.ma ? " selected" : ""}>${n ? `${n}-reading avg` : "No average"}</option>`).join("")}</select>`}
        <button type="button" data-x="${i}" aria-label="Remove ${esc(s.src)}">×</button></div>`).join("");
      $(".rp-o").innerHTML = `${seg("style", STYLES, x.style)}${rank || x.style === "bars" ? "" : seg("mode", MODES, x.mode)}
        <select data-range aria-label="Period">${RANGES.map((r) => `<option${r === x.range ? " selected" : ""}>${r}</option>`).join("")}</select>
        ${x.range === "CUSTOM" ? `<input type="date" data-k="from" aria-label="From" value="${esc(x.from)}"><input type="date" data-k="to" aria-label="To" value="${esc(x.to)}">` : ""}
        ${rank ? "" : `<label class="rp-c"><input type="checkbox" data-rec${x.rec ? " checked" : ""}>Shade recessions</label>`}`;
      $(".rp-notes").innerHTML = rank ? "" : `<div><input type="date" class="nd" aria-label="Date"><input class="nt" maxlength="60" placeholder="What happened" aria-label="What happened"><button type="button" data-n="v">+ MARK A DATE</button></div>
        <div><input type="number" step="any" class="nv" placeholder="Level" aria-label="Level"><input class="nl" maxlength="60" placeholder="Label, e.g. Target" aria-label="Label"><button type="button" data-n="h">+ MARK A LEVEL</button></div>
        ${x.notes.length ? `<div class="rp-chips">${x.notes.map((n, i) => `<span>${esc(`${n.type === "v" ? new Date(n.t).toISOString().slice(0, 10) : n.v} ${n.text}`)}<button type="button" data-xn="${i}" aria-label="Remove note">×</button></span>`).join("")}</div>` : ""}`;
    }
    let turn = 0;
    async function preview() {
      const my = ++turn, box = $(".rp-paper"); if (!x.series.length) { box.innerHTML = ""; return; }
      if (!box.innerHTML) box.innerHTML = `<p class="dim">Loading…</p>`;
      const { data, recessions } = await C.load(x.series.map((s) => s.src)); if (!live() || my !== turn) return;
      const before = JSON.stringify(names); for (const s of x.series) if (data[s.src]?.title) names[s.src] = data[s.src].title;
      if (before !== JSON.stringify(names)) controls();
      const p = C.part(x, data, { recessions });
      box.innerHTML = p ? `<h4>${esc(p.title)}</h4><p>${esc(p.sub)}</p>${p.blocks[0].svg}<p>${esc(p.blocks.at(-1).text)}</p>` : `<p>No data for this period.</p>`;
    }
    const redo = () => { controls(); save(); preview(); };
    async function add(raw) {
      say("");
      const bad = [];
      for (const r of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
        if (x.series.length >= MAX_SERIES) { bad.push(`up to ${MAX_SERIES} series per chart`); break; }
        const d = await api.page.invoke("graphs:series", r).catch((e) => ({ error: String(e.message || e) })); if (!live()) return;
        if (d.error) { bad.push(`${r.replace(/^\w+:/, "")}: ${d.error}`); continue; }
        if (x.series.some((s) => s.src === d.key)) { bad.push(`${d.key.replace(/^\w+:/, "")} is already on the chart`); continue; }
        x.series.push({ src: d.key, tf: "level", ma: 0 }); names[d.key] = d.title;
      }
      say(bad.join(". ") || (x.series.length > C.MAX[x.style] ? `This style shows the first ${C.MAX[x.style]}. RETURNS takes up to ${MAX_SERIES}.` : "")); redo();
    }
    const inp = finder($(".rp-find"), true, add);
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
      if (d.start) { const [t, s] = START[+d.start]; Object.assign(x, clean({ ...s, k: "chart", u: x.u, title: x.title || t })[0]); $('[data-k="title"]').value = x.title; say(""); redo(); }
      else if (d.style) { x.style = d.style; say(""); redo(); } else if (d.mode) { x.mode = d.mode; redo(); }
      else if (d.x) { x.series.splice(+d.x, 1); say(""); redo(); } else if (d.xn) { x.notes.splice(+d.xn, 1); redo(); }
      else if (d.n === "v") { const t = Date.parse($(".nd").value); if (!Number.isFinite(t)) return say("Pick a date to mark."); x.notes.push({ type: "v", t, text: $(".nt").value.trim() }); say(""); redo(); }
      else if (d.n === "h") { const v = parseFloat($(".nv").value); if (!Number.isFinite(v)) return say("Type the level to mark."); x.notes.push({ type: "h", v, text: $(".nl").value.trim() }); say(""); redo(); }
    });
    el.addEventListener("change", (e) => {
      const d = e.target.dataset;
      if (d.tf) x.series[+d.tf].tf = e.target.value; else if (d.ma) x.series[+d.ma].ma = +e.target.value; else if ("range" in d) x.range = e.target.value; else if ("rec" in d) x.rec = e.target.checked; else if (d.k === "from" || d.k === "to") x[d.k] = e.target.value; else return;
      redo();
    });
    let tt; el.addEventListener("input", (e) => { if (e.target.dataset.k === "title") { x.title = e.target.value; save(); clearTimeout(tt); tt = setTimeout(preview, 250); } });
    controls(); preview(); inp.focus();
  }
  window.TkReportEdit = { clean, make, empty, info, open };
})();
