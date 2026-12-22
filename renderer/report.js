/* Tickerkite PDF report: reads the page on screen, in reading order, into a plain structure
     { code, title, sub, blocks: [{ type: "table", title, head, rows, num } | { type: "note", text } | { type: "chart", svg }] }
   which src/report.js typesets as a white, printable PDF. Works on any page: real tables are read as they are,
   and ROWS / TILES below describe the pages that draw their rows with divs. What you see is what is saved: the
   current period, sort, filters and tab. */
(() => {
  const api = window.wire;
  const MAX_ROWS = 200;
  const SKIP = "svg,canvas,select,input,textarea,.skw,.cr-sk,.rng,.fodds>i,[hidden],[aria-hidden=true],.sc2-x,.cr-btn,.bf-link,.sk,.tip,h3 .tog,.co-linkb[data-tab],[data-peerdel],.isec .flegend,.badge.nw,.badge.hi,i.new,#list .row .x,.sc2-note button";
  const TAGS = ".badge,.cr-bd,.mna-tk"; // small labels beside a name: in brackets on paper, so they don't read as part of it
  const kids = (e) => [...e.children];

  /** Visible words of an element, with a space between its parts. */
  function text(e) {
    if (!e) return "";
    if (e.nodeType === 3) return e.nodeValue;
    if (e.nodeType !== 1 || e.matches(SKIP)) return "";
    const s = [...e.childNodes].map((c) => (c.nodeType === 1 ? " " + text(c) + " " : text(c))).join("");
    return e.matches(TAGS) && s.trim() && [...e.parentElement.childNodes].some((n) => n.textContent.trim() && !(n.nodeType === 1 && n.matches(TAGS))) ? ` (${e.matches(".cr-bd") && !/&/.test(s) ? s.trim().toLowerCase() : s.trim()}) ` : s;
  }
  const clean = (s) => String(s || "").replace(/\s+/g, " ").replace(/\s+([,.;:)%])/g, "$1").replace(/\(\s+/g, "(").replace(/\) \(/g, ", ").replace(/ ?↗/g, "").trim();
  const t = (e) => clean(text(e));
  const q = (e, s) => t(e.querySelector(s));

  // pages that draw rows with divs or buttons. head: labels, or a function of the row's container; cells: row -> strings
  const ROWS = [
    { sel: ".calrow", all: true, head: ["ET", "CTRY", "REL", "EVENT", "PERIOD", "SURVEY", "ACTUAL", "SURP", "PRIOR", "REVISED"] },
    { sel: ".frow:not(.fhead)", headSel: ".frow.fhead" },
    { sel: ".fcrow:not(.fhead)", headSel: ".fcrow.fhead" },
    { sel: ".srow", head: ["INDICATOR", "LATEST", "6 MO AGO", "TREND", "VS HISTORY", "EFFECT", "AS OF"] },
    { sel: ".mna-r:not(.mna-h)", headSel: ".mna-r.mna-h" },
    { sel: ".ft-r:not(.ft-h)", headSel: ".ft-r.ft-h" },
    { sel: ".ft-lr", head: ["#", "SYMBOL", "COMPANY", "RETURN"], cells: (r) => [q(r, ".ft-rk"), q(r, ".ft-sym"), q(r, ".ft-nm"), t(r.lastElementChild)] },
    { sel: ".ft-bs", head: ["SUB-SECTOR", "DEALS", "VALUE"], cells: (r) => [t(r.firstElementChild), q(r, "b"), q(r, "em")] },
    { sel: "#list .row", head: ["#", "IMPACT", "HEADLINE", "SOURCE", "TIME"] },
    { sel: ".mtile", head: () => ["MARKET", "SYMBOL", period(), "PRICE"], cells: (r) => { const s = r.querySelectorAll(".ms > span"); return [q(r, ".mn"), t(s[0]), q(r, ".mp"), t(s[1])]; } },
    { sel: ".sm-row", head: () => ["NAME", "", period(), "MARKET VALUE"] },
    { sel: ".bf-q", head: ["MARKET", "LAST", "CHANGE"] },
    { sel: ".bf-mon", head: ["MONITOR", "STATUS", "ODDS", "CHANGE", "DRIVERS"], cells: (r) => [q(r, ".bf-mh b"), q(r, ".bf-mh i"), q(r, ".bf-mp"), q(r, ".bf-md"), q(r, ".bf-mw")] },
    { sel: ".bf-story", head: ["#", "HEADLINE", "SOURCE"], cells: (r) => [q(r, ".bf-i"), q(r, ".h"), q(r, ".bf-st > .dim")] },
    { sel: ".bf-ol", head: ["ASSET", "", "SCORE", "1W"] },
    { sel: ".ct-rk", head: ["CODE", "COUNTRY", "", "VS US", "1Y"] },
    { sel: ".co-story", head: ["HEADLINE", "SOURCE"] },
    { sel: ".ft-nr", head: null },
    { sel: ".drv button", head: ["INDICATOR", "EFFECT"] },
    { sel: ".wchg button:not(.tog button)", head: ["INDICATOR", "FROM / TO", "EFFECT"] },
    { sel: ".bt", head: ["INDICATOR", "LATEST", "DECILE, AS OF"] }
  ];
  // small stat boxes: label, value, note
  const TILES = ".ft-tile,.mna-tile,.er-tile,.wn-tiles > div,.ftile,.co-stats > div,.yc-sp,.fx-mc";
  const HEADS = "h1,h2,h3,h4,.isec,.wn-sec,.co-sec,.subhead,.ssec,.ft-ch > b,.mac-h > b,.yc-ct > b";
  const NOTES = ".cr-note,.wn-note,.sc2-note,.yc-src,.fsrc,.fcap,.co-note,.ft-note,.bf-reg,.fx-read,.pf-note,.wn-head > p,.yc-head p,.ft-ttl p,.sc-lbl,.sc-sub,.co-cx";

  const period = () => t(document.querySelector(`.${window.WireApp.page()}-only .mperiods [aria-pressed=true]`)) || "RETURN";
  const noButtons = (e) => { if (!e.querySelector("button,.flegend")) return e; const c = e.cloneNode(true); c.querySelectorAll("button,.flegend").forEach((x) => x.remove()); return c; };
  const heading = (e) => (e.matches(".ssec") ? `${q(e, ".sn")}${q(e, ".ss") ? ` · score ${q(e, ".ss")}` : ""}` : t(noButtons(e)));
  /** Notes minus the sentences about clicking and keys, which mean nothing on paper. */
  const noHints = (s) => s.split(/(?<=[.!?]) (?=[A-Z↑←])/).filter((x) => !/^(Click|Keys:|Press|12 months ago)\b|↑ ?↓|← ?→|^Shown brighter|\bclick (one|a|to)\b/i.test(x)).join(" ");
  const visible = (e) => !!(e.offsetParent || e.getClientRects().length);

  function readTable(tb) {
    const rows = [...tb.rows].filter((r) => !r.matches(".cr-sk") && visible(r));
    const line = (r) => [...r.cells].flatMap((c) => [t(c), ...Array(Math.max(0, c.colSpan - 1)).fill("")]);
    const h = rows.find((r) => r.closest("thead") || r.matches(".hd") || (kids(r).length > 1 && kids(r).every((c) => c.tagName === "TH")));
    return { head: h ? line(h).map((x) => x.replace(/ ?[▲▼]$/, "")) : null, rows: rows.filter((r) => r !== h).map(line) };
  }

  /** Drop empty columns, pad short rows, mark columns of numbers (right-aligned in print). */
  function tidy(title, head, rows, all) {
    rows = rows.filter((r) => r.some(Boolean));
    if (!rows.length) return null;
    const n = Math.max(head?.length || 0, ...rows.map((r) => r.length));
    const keep = Array.from({ length: n }, (_, i) => i).filter((i) => all || rows.some((r) => r[i]));
    const total = rows.length, body = rows.slice(0, MAX_ROWS).map((r) => keep.map((i) => r[i] || ""));
    const isNum = (s) => /^[+\-−–(▲▼±$€£¥#]*\s*[\d.,]+/.test(s) && s.length < 24 && s.split(" ").length < 4 && !/^\d{4}-\d|[a-z]{4}/i.test(s);
    const num = keep.map((_, c) => { if (!c) return false; const v = body.map((r) => r[c]).filter((x) => x && x !== "—"); return v.length > 0 && v.filter(isNum).length / v.length > 0.7; });
    return { type: "table", title, head: head ? keep.map((i) => head[i] || "") : null, rows: body, num, more: total - body.length };
  }

  // light ink turned dark so a chart drawn for a black screen reads on white paper
  function ink(c) {
    const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(c); if (!m) return c;
    const [r, g, b] = [+m[1], +m[2], +m[3]], hi = Math.max(r, g, b), lo = Math.min(r, g, b), a = m[4] ?? 1;
    if (r === 124 && g === 196 && b === 245) return `rgba(196,112,20,${a})`; // the app's second line color: on white it looks like the first
    if (hi - lo > 45) return `rgba(${[r, g, b].map((x) => Math.round(x * 0.8)).join(",")},${a})`;
    const v = hi > 190 ? 0 : hi > 90 ? 90 : 215; return `rgba(${v},${v},${v},${a})`;
  }
  const dark = (c) => { const m = c.match(/\d+/g); return !!m && Math.max(+m[0], +m[1], +m[2]) < 60; }; // panel backgrounds
  const big = (e) => { const b = e.getBoundingClientRect(); return b.width > 240 && b.height > 100; };
  const mix = (c, a) => { const m = c.match(/[\d.]+/g); return m ? `rgb(${m.slice(0, 3).map((x) => Math.round(+x * a + 255 * (1 - a))).join(",")})` : c; }; // a = how much of the color stays
  /** Box colors: panel backgrounds go, pale tiles keep their color, breadth's dark bands are lightened. */
  function boxInk(e, c) {
    if (e.matches(".br-col")) return mix(c, 0.45);
    if (e.closest(".cm-diag")) return "rgb(240,240,240)";
    if (e.closest(".cm-cell")) { const [r, , b] = c.match(/\d+/g).map(Number), warm = r - 20 > b - 33, k = Math.max(0, Math.min(1, warm ? (r - 20) / 220 : (b - 33) / 159)); return mix(warm ? "rgb(240,138,60)" : "rgb(43,179,192)", k); } // the matrix fades to white, not to black
    if (dark(c)) return "none";
    const m = c.match(/\d+/g).map(Number), hi = Math.max(m[0], m[1], m[2]), lo = Math.min(m[0], m[1], m[2]);
    return hi > 190 && hi - lo <= 45 && !/, 0?\.\d+\)$/.test(c) ? (lo > 235 ? "rgb(235,235,235)" : c) : ink(c);
  }
  let uid = 0;
  /** The printed color of the box a label sits on, or null when it sits on the page. */
  function under(e) {
    const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
    for (let p = e.previousElementSibling; p; p = p.previousElementSibling) {
      if (p.tagName !== "rect") continue;
      const r = p.getBoundingClientRect(), s = getComputedStyle(p);
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        if (s.fill === "none" || /url/.test(s.fill) || /, 0\)$/.test(s.fill)) continue;
        const f = boxInk(p, s.fill), m = f.match(/[\d.]+/g); if (f === "none") continue;
        const a = (m[3] ?? 1) * s.fillOpacity * s.opacity; if (a < 0.12) continue;
        return mix(f, a);
      }
    }
    return null;
  }
  /** Copy a chart with its on-screen styles written in. `wide` = width of the column it sits in. */
  function chart(svg, wide, title = "") {
    const copy = svg.cloneNode(true), from = [svg, ...svg.querySelectorAll("*")], to = [copy, ...copy.querySelectorAll("*")], box = svg.getBoundingClientRect(), key = `c${++uid}-`;
    const loose = [], onBox = [], refs = /url\(#/.test(svg.outerHTML);
    from.forEach((e, i) => {
      const o = to[i], inDefs = !!e.closest("defs,clipPath,linearGradient,mask,pattern"), s = getComputedStyle(e);
      if (!inDefs && (s.display === "none" || s.visibility === "hidden")) { o.setAttribute("display", "none"); return; }
      for (const a of [...o.attributes]) {
        if (a.name === "id") { if (refs) o.setAttribute("id", key + a.value); else o.removeAttribute("id"); }
        else if (/^(on|class$|style$|data-|tabindex$)/.test(a.name)) o.removeAttribute(a.name);
        else if (/url\(#/.test(a.value)) o.setAttribute(a.name, a.value.replace(/url\(#/g, `url(#${key}`));
      }
      if (e.tagName === "stop") { o.setAttribute("stop-color", ink(s.stopColor)); o.setAttribute("stop-opacity", s.stopOpacity); }
      if (i && !inDefs && e.tagName !== "g") {
        const url = (v) => /url\(/.test(v), onFill = e.tagName === "text" ? under(e) : null, light = onFill && (([r, g, b]) => r * 0.3 + g * 0.59 + b * 0.11)(onFill.match(/\d+/g).map(Number)) > 140;
        if (e.tagName === "text") { if (!onFill) loose.push([e, o]); else { o.dataset.on = "1"; onBox.push(e.getBoundingClientRect()); } }
        if (s.fill === "none") o.setAttribute("fill", "none"); else if (!url(s.fill)) o.setAttribute("fill", e.tagName === "rect" ? boxInk(e, s.fill) : onFill ? (light ? "#111" : "#fff") : ink(s.fill));
        if (s.stroke === "none") o.removeAttribute("stroke"); else if (!url(s.stroke)) o.setAttribute("stroke", dark(s.stroke) && e.tagName !== "line" ? "#fff" : ink(s.stroke));
      }
      if (!inDefs) for (const [k, p] of [["opacity", "opacity"], ["fill-opacity", "fillOpacity"], ["stroke-opacity", "strokeOpacity"]]) if (s[p] !== "1") o.setAttribute(k, s[p]);
      if (s.strokeWidth) o.setAttribute("stroke-width", s.strokeWidth);
      if (s.strokeDasharray && s.strokeDasharray !== "none") o.setAttribute("stroke-dasharray", s.strokeDasharray);
      if (/^(text|tspan)$/.test(e.tagName)) { o.setAttribute("font-size", s.fontSize); o.setAttribute("text-anchor", s.textAnchor); o.setAttribute("font-weight", s.fontWeight); if (s.dominantBaseline !== "auto") o.setAttribute("dominant-baseline", s.dominantBaseline); }
    });
    // labels on the page itself: on top, with a white edge, and moved apart where two would touch
    const unit = (+(svg.getAttribute("viewBox") || "").split(/[ ,]+/)[2] || box.width) / box.width, placed = [];
    for (const [e, o] of loose) {
      o.setAttribute("stroke", "#fff"); o.setAttribute("stroke-width", (3 * unit).toFixed(2)); o.setAttribute("stroke-linejoin", "round"); o.setAttribute("paint-order", "stroke"); o.removeAttribute("stroke-opacity");
      if (!e.closest("svg [transform]")) copy.append(o); else o.parentNode.append(o);
      const b = e.getBoundingClientRect(), r = { l: b.left, r: b.right, t: b.top + 1, b: b.bottom - 1 };
      if (onBox.some((p) => p.left < b.right + 6 && p.right > b.left - 6 && p.top < b.bottom - 2 && p.bottom > b.top + 2)) { o.remove(); continue; } // an axis number behind a value tag
      const off = b.left < box.left ? box.left - b.left : b.right > box.right ? box.right - b.right : 0;
      if (off && Math.abs(off) < 40 && !e.getAttribute("transform") && o.getAttribute("x")) o.setAttribute("x", +o.getAttribute("x") + off * unit); // not cut off at the edge
      const hit = placed.find((p) => p.l < r.r - 1 && p.r > r.l + 1 && p.t < r.b - 1 && p.b > r.t + 1);
      if (hit && !e.getAttribute("transform") && Number.isFinite(+o.getAttribute("y"))) { const d = r.t + r.b < hit.t + hit.b ? hit.t - r.b - 1 : hit.b - r.t + 1; r.t += d; r.b += d; o.setAttribute("y", +o.getAttribute("y") + d * unit); }
      placed.push(r);
    }
    copy.querySelectorAll("[data-on]").forEach((o) => { o.removeAttribute("data-on"); o.removeAttribute("stroke"); });
    if (!copy.getAttribute("viewBox")) copy.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    copy.removeAttribute("width"); copy.removeAttribute("height"); copy.querySelectorAll("title").forEach((x) => x.remove());
    return { type: "chart", title, svg: new XMLSerializer().serializeToString(copy), ratio: box.width / box.height, half: wide !== Infinity && box.width < wide * 0.62 && box.width < 420, side: wide === Infinity };
  }
  const LEGEND = ".yc-leg,.flegend,.ffan-leg,.wn-legend,.co-legend,.cr-leg,.mac-leg,.ft-legend,.ft-chips,.yc-legi,.br-key,.cm-scale";
  /** A chart's color key: [color, words] for each swatch. */
  function legend(e) {
    if (e.matches(".cm-scale")) return [["rgb(43,179,192)", "−1, move opposite"], ["rgb(235,235,235)", "0, unrelated"], ["rgb(240,138,60)", "+1, move together"]];
    const items = [...e.querySelectorAll("i")].flatMap((i) => {
      if (i.closest(".off,[aria-pressed=false]")) return [];
      const s = getComputedStyle(i), dash = s.borderTopStyle === "dashed" || s.borderTopStyle === "dotted" ? s.borderTopStyle : "", c = [s.backgroundColor, s.borderTopColor, s.color].find((x) => x && !/, 0\)$|transparent/.test(x)); let w = "";
      if (i.parentElement !== e && i.parentElement.querySelectorAll("i").length === 1) w = t(i.parentElement);
      else for (let n = i.nextSibling; n && n.nodeName !== "I"; n = n.nextSibling) w += text(n);
      return c && clean(w) ? [[+s.opacity < 1 ? mix(ink(c), +s.opacity) : ink(c), clean(w), dash]] : [];
    });
    return items.length ? items : null;
  }

  /** The page on screen as a report. */
  function read(page = window.WireApp.page(), { charts = true } = {}) {
    const roots = page === "map" ? [document.querySelector("#mapdetail")] : [...document.querySelectorAll(`.main > .list.${page}-only`)];
    const blocks = []; let title = "", group = null, col = 0, key = []; // key: a color key waiting for its chart
    const flush = () => { if (group) { const b = tidy(group.title, group.head, group.rows, group.all); if (b) blocks.push(b); group = null; } };
    const add = (key, head, cells, all) => { if (group?.key !== key) { flush(); group = { key, title, head, all, rows: [] }; title = ""; } group.rows.push(cells); };
    const walk = (e) => {
      if (!visible(e) && getComputedStyle(e).display !== "contents") return;
      if (e.matches("svg")) { if (charts && big(e)) { flush(); blocks.push({ ...chart(e, col, title), key }); title = ""; key = []; } return; }
      if (charts && e.matches(LEGEND)) { const l = legend(e), last = blocks.at(-1); if (l) { if (!title && !group && last?.type === "chart" && !last.key.length) last.key = l; else key.push(...l); } return; }
      if (e.matches("canvas,.skw,.tip")) return;
      if (e.matches("table")) { flush(); key = []; const x = readTable(e), b = tidy(title, x.head, x.rows); if (b) { blocks.push(b); title = ""; } return; }
      if (e.matches(HEADS)) { flush(); title = heading(e); const l = charts && e.querySelector(".flegend") && legend(e.querySelector(".flegend")); if (l) key = l; return; }
      if (e.matches(".dial")) { blocks.push({ type: "note", text: `Score ${t(e)}` }); return; }
      if (e.matches(NOTES)) { flush(); const s = noHints(e.matches(".co-cx") ? kids(e).map(t).join(" · ") : t(e)); if (s) blocks.push({ type: "note", text: s }); return; }
      if (e.matches(TILES)) { const k = kids(e).map(t).filter(Boolean); add("tiles", null, [k[0] || "", k[1] || "", k.slice(2).join(" ")]); return; }
      if (e.matches(".fhead,.mna-h,.ft-h")) return;
      const r = ROWS.find((x) => e.matches(x.sel));
      if (r) {
        const h = r.headSel ? kids(e.parentElement).filter((x) => x.matches(r.headSel) && x.compareDocumentPosition(e) & 4).pop() : null;
        const head = h ? kids(h).map((x) => t(x).replace(/ ?[▲▼]$/, "")) : typeof r.head === "function" ? r.head() : r.head || null;
        add(r.sel, head, r.cells ? r.cells(e) : kids(e).map(t), r.all);
        return;
      }
      if (e.matches(".mpn")) { flush(); title = t(e); return; }
      if (e.matches(".gfreq")) { flush(); title = t(e); return; }
      if (e.matches("dt")) { add("dl", null, [t(e), t(e.nextElementSibling)]); return; }
      kids(e).forEach(walk);
    };
    if (charts && page === "map") { // the map is a canvas: keep it as a picture
      const c = document.querySelector("#map canvas"); if (c?.width > 0 && visible(c)) blocks.push({ type: "image", src: c.toDataURL("image/png") });
    }
    roots.forEach((r) => { if (r) { col = r.clientWidth; walk(r); } }); flush();
    // the item open in the right-hand pane: its chart, under its name
    const side = charts && page !== "map" && page !== "news" ? window.WirePages[page]?.detail?.() : null;
    if (side && visible(side)) {
      const svgs = [...side.querySelectorAll("svg")].filter((x) => visible(x) && big(x)), name = [q(side, ".dhead .code"), t(side.querySelector("h1,h2,h3"))].filter(Boolean).join(" · ");
      const k = [...side.querySelectorAll(LEGEND)].filter(visible).map(legend).find(Boolean) || [];
      svgs.forEach((x, i) => blocks.push({ ...chart(x, Infinity, i ? "" : name), key: i ? [] : k, from: name }));
    }
    if (page === "news") blocks.forEach((b, i) => { if (i === 0) b.title ||= "Top ranked"; else if (b.rows?.length > 60) { b.more = (b.more || 0) + b.rows.length - 60; b.rows = b.rows.slice(0, 60); } });
    const m = window.WireChrome.meta(page);
    const pane = document.querySelector("#codetail"), co = page === "company" && pane.querySelector("h1") ? [q(pane, "h1"), q(pane, ".code")] : [];
    const per = t(document.querySelector(`.${page}-only .mperiods [aria-pressed=true], .${page}-only .ft-seg [aria-pressed=true]`));
    const tab = co.length ? t(document.querySelector("#company [data-tab][aria-selected=true]")) : "";
    return { code: co[1] || m.code, title: co[0] || m.name, sub: [m.sub.toLowerCase() === m.name.toLowerCase() ? "" : m.sub, co[1], tab, per && `Period ${per}`].filter(Boolean).join(" · "), blocks };
  }

  let busy = false, timer = null;
  async function save() {
    if (busy) return null;
    if (window.WireApp.page() === "report") return window.WireReportPage.build();
    busy = true; clearTimeout(timer);
    const b = document.querySelector("#phPdf"), say = (s) => { if (b) b.textContent = s; };
    say("SAVING…");
    let r;
    try {
      const rep = read();
      r = rep.blocks.some((x) => x.type !== "note") ? await api.page.invoke("report:save", rep) : { ok: false, error: "There is nothing on this page to save yet." };
    } catch (e) { r = { ok: false, error: String(e.message || e) }; }
    busy = false;
    say(r.ok ? "✓ SAVED" : "NOT SAVED"); if (b) b.title = r.ok ? r.path : r.error;
    timer = setTimeout(() => { if (!busy) { say("⇩ PDF"); if (b) b.title = TIP; } }, 3500);
    return r;
  }
  const TIP = "Save this page as a PDF in Downloads (⌘P)";
  api?.page?.on("report:start", save);
  window.TkReport = { read, save, TIP };
})();
