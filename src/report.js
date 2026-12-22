// PDF reports: main-process side. renderer/report.js reads the page on screen into { code, title, sub, blocks } and
// sends it here ("report:save"); this typesets it (black serif on white, ruled tables), prints it to a PDF in Downloads
// and opens it. For tests, TICKERKITE_PDF_DIR saves to that folder instead and opens nothing.
const fs = require("fs");
const path = require("path");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cols = (b) => Math.max(b.head?.length || 0, b.rows?.[0]?.length || 0);
/** Wide tables print sideways. */
const landscape = (rep) => rep.blocks.some((b) => b.type === "table" && cols(b) > 12);

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function fileName(rep, now = new Date()) {
  const w = (s) => String(s || "").normalize("NFKD").replace(/&/g, " and ").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return ["Tickerkite", w(rep.code), w(rep.title), ymd(now)].filter(Boolean).join("_") + ".pdf";
}
/** dir/name.pdf, or "name (2).pdf" and so on: a report never overwrites an earlier one. */
function freePath(dir, name, exists = fs.existsSync) {
  const base = name.replace(/\.pdf$/, "");
  let p = path.join(dir, name);
  for (let i = 2; exists(p); i++) p = path.join(dir, `${base} (${i}).pdf`);
  return p;
}

function table(b) {
  const n = cols(b), c = (i, v) => (b.num?.[i] ? ' class="n"' : (i === 0 && String(v ?? "").length <= 12) || /^[A-Z][a-z]{2} \d{1,2}(, \d{4})?$/.test(v) ? ' class="k"' : "");
  const size = n > 18 ? "xs" : n > 10 ? "sm" : "";
  const row = (r, tag) => `<tr>${Array.from({ length: n }, (_, i) => `<${tag}${c(i, r[i])}>${esc(r[i])}</${tag}>`).join("")}</tr>`;
  return `<section>${b.title ? `<h2>${esc(b.title)}</h2>` : ""}<table class="${size}">${b.head ? `<thead>${row(b.head, "th")}</thead>` : ""}<tbody>${b.rows.map((r) => row(r, "td")).join("")}</tbody></table>${b.more > 0 ? `<p class="note">${b.more} more row${b.more === 1 ? "" : "s"} in the app.</p>` : ""}</section>`;
}
/** Plain text: blank lines split paragraphs, lines starting with "-" or "•" become bullets. */
function prose(s) {
  return String(s).trim().split(/\n\s*\n/).map((p) => {
    const out = []; let li = [];
    const end = () => { if (li.length) out.push(`<ul>${li.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`); li = []; };
    for (const line of p.split("\n")) { const m = /^\s*[-•*]\s+(.*)/.exec(line); if (m) li.push(m[1]); else { end(); if (line.trim()) out.push(`<p>${esc(line.trim())}</p>`); } }
    end(); return out.join("");
  }).join("");
}
const keyLine = (items) => `<p class="key">${items.map(([c, w, dash]) => `<span><i style="${dash ? `background:none;height:0;vertical-align:middle;width:14px;border-top:2px ${dash} ${c}` : `background:${c}`}"></i>${esc(w)}</span>`).join("")}</p>`;
const figure = (b) => `<figure${b.half ? ' class="half"' : b.side ? ' class="side"' : ""}>${b.title ? `<h2>${esc(b.title)}</h2>` : ""}${b.type === "image" ? `<img src="${b.src}" alt="">` : b.svg.replace(/^<svg/, `<svg${b.ratio ? ` style="aspect-ratio:${b.ratio.toFixed(3)}"` : ""}`)}${b.key?.length ? keyLine(b.key) : ""}</figure>`;
const block = (b) => (b.type === "table" ? table(b) : b.type === "chart" || b.type === "image" ? figure(b) : b.type === "text" ? `<div class="prose">${prose(b.text)}</div>`
  : `<p class="note">${esc(b.text)}</p>`);

/** Text runs on into whatever follows it, and charts share a sheet; everything else starts a new one. */
const flows = (prev, cur) => !!prev && landscape(prev) === landscape(cur) && (prev.kind === "text" || (prev.kind === "chart" && (cur.kind === "chart" || cur.kind === "text")));
const page = (rep, date, on = false, i = 0, step = null) => `<article id="p${i}"${step ? ` style="zoom:${step.zoom}"` : ""} class="${[step?.tight && "tight", landscape(rep) && "wide", on && "on", rep.kind].filter(Boolean).join(" ")}">${on ? "" : '<div class="brand">Tickerkite</div>'}${rep.title ? `<header><h1>${esc(rep.title)}</h1><span>${on ? "" : esc(date)}</span></header>` : ""}
  ${rep.sub ? `<p class="sub">${esc(rep.sub)}</p>` : ""}${rep.blocks.map(block).join("\n")}</article>`;
const contents = (doc, date, starts) => `<article><div class="brand">Tickerkite</div><header><h1>${esc(doc.title)}</h1><span>${esc(date)}</span></header>
  <section><h2>In this report</h2><table class="toc"><tbody>${doc.parts.map((p, i) => `<tr><td class="k">${i + 1}</td><td class="k">${esc(p.code)}</td><td><a href="#p${i}">${esc(p.title || "Note")}</a></td><td class="n">${starts?.[i] || ""}</td></tr>`).join("")}</tbody></table></section>${doc.missing?.length ? `<p class="note">Left out, no data yet: ${esc(doc.missing.join(", "))}.</p>` : ""}</article>`;

/** One page's report, or { title, parts } for several: a contents sheet, then each on its own sheet. */
function html(rep, now = new Date(), { steps = [], starts = null } = {}) {
  const date = now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>${esc(rep.title)}</title><style>
  @page{size:8.5in 11in;margin:.7in} @page wide{size:11in 8.5in;margin:.7in}
  article{break-before:page} article:first-child,article.on{break-before:auto} article.on{margin-top:22px} article.chart{break-inside:avoid} .wide{page:wide}
  *{box-sizing:border-box}
  body{margin:0;font:10.5px/1.4 "Times New Roman",Times,serif;color:#000;background:#fff;font-variant-numeric:tabular-nums lining-nums}
  .brand{font-size:15px;font-weight:700;padding-bottom:5px;border-bottom:.75px solid #000}
  header,.sub{break-after:avoid} header{display:flex;justify-content:space-between;align-items:baseline;margin-top:14px;padding-bottom:4px;border-bottom:2px solid #000}
  h1{font-size:18px;margin:0} header span{font-size:12px;white-space:nowrap;margin-left:16px}
  .sub{font-style:italic;font-size:11.5px;margin:6px 0 0}
  section{margin-top:16px}
  h2{font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;margin:16px 0 0;padding-bottom:4px;break-after:avoid}
  section h2{margin-top:0}
  table{width:100%;border-collapse:collapse;border-top:.75px solid #000;border-bottom:.75px solid #000}
  thead{display:table-header-group} tr{break-inside:avoid}
  th{font-size:9px;letter-spacing:.06em;text-transform:uppercase;text-align:left;vertical-align:bottom;padding:5px 8px 2px 0;border-bottom:.75px solid #000}
  td{padding:1.5px 8px 1.5px 0;vertical-align:top} th:last-child,td:last-child{padding-right:0}
  tbody tr:first-child td{padding-top:4px} tbody tr:last-child td{padding-bottom:4px}
  .n{text-align:right;white-space:nowrap}
  .sm{font-size:9px} .sm th{font-size:7.5px;letter-spacing:.02em} .sm td,.sm th{padding-right:6px}
  .xs{font-size:9px} .xs th{font-size:8px;letter-spacing:0} .xs td,.xs th{padding-right:3px}
  .note{font-style:italic;font-size:9.5px;color:#333;margin:6px 0 0}
  figure{margin:14px 0 0;break-inside:avoid} figure h2{margin-top:0} figure.half{display:inline-block;width:49%;margin-right:.5%;vertical-align:top}
  figure img{display:block;max-width:100%;max-height:6in;margin:0 auto} td.k{white-space:nowrap} .key{margin:4px 0 0;font-size:9.5px} .key span{display:inline-block;margin-right:14px} .key i{display:inline-block;width:9px;height:9px;margin-right:4px}
  figure.side{width:62%} .tight figure svg{max-height:2.4in} .tight figure img{max-height:4in}
  .toc a{color:inherit;text-decoration:none}
  .prose{font-size:12px;line-height:1.5;margin-top:8px} .prose p{margin:0 0 7px} .prose ul{margin:0 0 7px;padding-left:18px}
  figure svg{width:100%;height:auto;max-height:5in;display:block;overflow:visible;font-family:"Times New Roman",Times,serif}
  </style></head><body>${rep.parts ? (rep.parts.length > 1 || rep.missing?.length ? contents(rep, date, starts) : "") + rep.parts.map((p, i) => page(p, date, flows(rep.parts[i - 1], p), i, steps[i])).join("\n") : page(rep, date, false, 0, steps[0])}</body></html>`;
}

/** Keep only the shapes we typeset (the renderer is ours, but a bad block shouldn't stop the report). */
function sanitize(rep) {
  const s = (v, n = 2000) => String(v ?? "").slice(0, n);
  const row = (r) => (Array.isArray(r) ? r.slice(0, 60).map((x) => s(x)) : []);
  const keyOf = (k) => (Array.isArray(k) ? k : []).slice(0, 40).filter((x) => /^(rgba?\([\d., ]+\)|#[0-9a-f]{3,8})$/i.test(x?.[0])).map((x) => [x[0], s(x[1], 200), /^(dashed|dotted)$/.test(x[2]) ? x[2] : ""]);
  const blocks = (Array.isArray(rep?.blocks) ? rep.blocks : []).slice(0, 300).flatMap((b) => {
    if (b?.type === "table" && Array.isArray(b.rows) && b.rows.length) return [{ type: "table", title: s(b.title, 300), head: Array.isArray(b.head) ? row(b.head) : null, rows: b.rows.slice(0, 1000).map(row), num: Array.isArray(b.num) ? b.num.map(Boolean) : [], more: Number(b.more) || 0 }];
    if (b?.type === "chart" && /^<svg[\s>]/.test(b.svg)) return [{ type: "chart", svg: String(b.svg), title: s(b.title, 300), half: !!b.half, side: !!b.side, key: keyOf(b.key), ratio: b.ratio > 0.1 && b.ratio < 20 ? +b.ratio : 0 }];
    if (b?.type === "image" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(b.src)) return [{ type: "image", src: b.src, title: s(b.title, 300) }];
    if (b?.type === "text" && b.text) return [{ type: "text", text: s(b.text, 20000) }];
    if (b?.type === "note" && b.text) return [{ type: "note", text: s(b.text) }];
    return [];
  });
  const kind = ["chart", "text", "company"].includes(rep?.kind) ? rep.kind : "";
  return { kind, code: s(rep?.code, 12), title: s(rep?.title, 120) || (kind === "text" ? "" : "Report"), sub: s(rep?.sub, 300), blocks };
}

function sanitizeDoc(raw) {
  if (!Array.isArray(raw?.parts)) return sanitize(raw);
  const parts = raw.parts.slice(0, 100).map(sanitize).filter((p) => p.blocks.length);
  return { code: "RPT", title: String(raw.title || "").slice(0, 120) || "Report", parts, missing: Array.isArray(raw.missing) ? raw.missing.slice(0, 60).map((x) => String(x).slice(0, 120)) : [] };
}

/** Page count and the page each part starts on, read from a printed PDF (Chromium writes the "#p0" links as named places). */
function pagesOf(pdf) {
  const s = pdf.toString("latin1"), objs = new Map([...s.matchAll(/(?:^|\n)(\d+) 0 obj\s*([\s\S]*?)\nendobj/g)].map((m) => [m[1], m[2]])), order = [];
  const walk = (id) => { const o = objs.get(id) || ""; if (/\/Type\s*\/Pages\b/.test(o)) for (const k of (/\/Kids\s*\[([^\]]*)\]/.exec(o)?.[1] || "").matchAll(/(\d+) 0 R/g)) walk(k[1]); else if (/\/Type\s*\/Page\b/.test(o)) order.push(id); };
  for (const [id, o] of objs) if (/\/Type\s*\/Pages\b/.test(o) && !/\/Parent\b/.test(o)) walk(id);
  const starts = []; for (const m of s.matchAll(/\/p(\d+)\s*\[(\d+) 0 R/g)) { const at = order.indexOf(m[2]) + 1; if (at) starts[+m[1]] = at; }
  return { count: order.length, starts };
}
const STEPS = [{ zoom: 0.94 }, { zoom: 0.88 }, { zoom: 0.83 }, { zoom: 0.83, tight: true }]; // tight: smaller charts too
/**
 * Shrink a section slightly when that saves it a sheet, so no page carries just a few leftover lines.
 * `tries`: pagesOf() at full size, then at each of STEPS → the step for every part, null = full size (parts sharing a sheet shrink together).
 */
function fit(doc, tries) {
  const parts = doc.parts || [doc], heads = parts.map((_, i) => i).filter((i) => !(doc.parts && flows(parts[i - 1], parts[i]))), steps = parts.map(() => null);
  const len = (t, k) => (parts.length === 1 ? t.count - ((t.starts[0] || 1) - 1) : (heads[k + 1] == null ? t.count + 1 : t.starts[heads[k + 1]]) - t.starts[heads[k]]);
  heads.forEach((h, k) => {
    const n = len(tries[0], k), j = tries.findIndex((t, i) => i && len(t, k) < n);
    if (j > 0) for (let i = h; i < (heads[k + 1] ?? parts.length); i++) steps[i] = STEPS[j - 1];
  });
  return steps;
}

function register(ctx) {
  const { app, BrowserWindow, shell } = require("electron");
  async function save(raw) {
    const rep = sanitizeDoc(raw);
    if (!(rep.parts || rep.blocks).length) return { ok: false, error: "Nothing to save on this page yet." };
    const testDir = process.env.TICKERKITE_PDF_DIR, tmp = path.join(app.getPath("temp"), `tickerkite-report-${process.pid}-${Date.now()}.html`);
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
    try {
      const now = new Date(), n = (rep.parts || [rep]).length;
      const print = async (opt) => { fs.writeFileSync(tmp, html(rep, now, opt)); await w.loadFile(tmp); return w.webContents.printToPDF({
        preferCSSPageSize: true, printBackground: true, displayHeaderFooter: true, headerTemplate: "<span></span>",
        footerTemplate: `<div style="width:100%;padding:0 .7in;font:7.5px 'Times New Roman',serif;color:#444;display:flex;justify-content:space-between"><span>Tickerkite · data may be delayed · not investment advice</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
      }); };
      let pdf = await print(); const tries = [pagesOf(pdf)];
      if (tries[0].count > 1) {
        for (const s of STEPS) tries.push(pagesOf(await print({ steps: Array(n).fill(s) })));
        const steps = fit(rep, tries); pdf = await print({ steps });
        if (rep.parts) pdf = await print({ steps, starts: pagesOf(pdf).starts });
      }
      const out = freePath(testDir || app.getPath("downloads"), fileName(rep));
      fs.writeFileSync(out, pdf, { flag: "wx" });
      if (!testDir) shell.openPath(out);
      return { ok: true, path: out };
    } catch (e) {
      console.error("report", e);
      return { ok: false, error: `Couldn't save the PDF (${e.message}).` };
    } finally { w.destroy(); fs.rm(tmp, { force: true }, () => {}); }
  }
  ctx.ipcMain.handle("report:save", (_e, rep) => save(rep));
}

module.exports = { register, html, fit, pagesOf, fileName, freePath, sanitize, sanitizeDoc, landscape, flows, prose };
