// PDF reports: main-process side. renderer/report.js reads the page on screen into { code, title, sub, blocks } and
// sends it here ("report:save"); this typesets it (black serif on white, ruled tables), prints it to a PDF in Downloads
// and opens it. For tests, TICKERKITE_PDF_DIR saves to that folder instead and opens nothing.
const fs = require("fs");
const path = require("path");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cols = (b) => Math.max(b.head?.length || 0, b.rows?.[0]?.length || 0);
/** Wide tables print sideways. */
const landscape = (rep) => rep.blocks.some((b) => b.type === "table" && cols(b) > 10);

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
  const n = cols(b), c = (i) => (b.num?.[i] ? ' class="n"' : "");
  const size = n > 18 ? "xs" : n > 10 ? "sm" : "";
  const row = (r, tag) => `<tr>${Array.from({ length: n }, (_, i) => `<${tag}${c(i)}>${esc(r[i])}</${tag}>`).join("")}</tr>`;
  return `<section>${b.title ? `<h2>${esc(b.title)}</h2>` : ""}<table class="${size}">${b.head ? `<thead>${row(b.head, "th")}</thead>` : ""}<tbody>${b.rows.map((r) => row(r, "td")).join("")}</tbody></table>${b.more > 0 ? `<p class="note">${b.more} more row${b.more === 1 ? "" : "s"} in the app.</p>` : ""}</section>`;
}
const block = (b) => (b.type === "table" ? table(b) : b.type === "chart" ? `<figure>${b.svg}</figure>` : b.type === "head" ? `<h2>${esc(b.text)}</h2>` : `<p class="note">${esc(b.text)}</p>`);

const page = (rep, date) => `<article${landscape(rep) ? ' class="wide"' : ""}><div class="brand">Tickerkite</div><header><h1>${esc(rep.title)}</h1><span>${esc(date)}</span></header>
  ${rep.sub ? `<p class="sub">${esc(rep.sub)}</p>` : ""}${rep.blocks.map(block).join("\n")}</article>`;
const contents = (doc, date) => `<article><div class="brand">Tickerkite</div><header><h1>${esc(doc.title)}</h1><span>${esc(date)}</span></header>
  <section><h2>In this report</h2>${table({ rows: doc.parts.map((p, i) => [`${i + 1}`, p.code, p.title]) }).replace("<section>", "").replace("</section>", "")}</section>${doc.missing?.length ? `<p class="note">Left out, no data yet: ${esc(doc.missing.join(", "))}.</p>` : ""}</article>`;

/** One page's report, or { title, parts } for several: a contents sheet, then each on its own sheet. */
function html(rep, now = new Date()) {
  const date = now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(rep.title)}</title><style>
  @page{size:8.5in 11in;margin:.7in} @page wide{size:11in 8.5in;margin:.7in}
  article{break-after:page} article:last-child{break-after:auto} .wide{page:wide}
  *{box-sizing:border-box}
  body{margin:0;font:10.5px/1.4 "Times New Roman",Times,serif;color:#000;background:#fff;font-variant-numeric:tabular-nums lining-nums}
  .brand{font-size:15px;font-weight:700;padding-bottom:5px;border-bottom:.75px solid #000}
  header{display:flex;justify-content:space-between;align-items:baseline;margin-top:14px;padding-bottom:4px;border-bottom:2px solid #000}
  h1{font-size:18px;margin:0} header span{font-size:12px}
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
  .xs{font-size:7px} .xs th{font-size:6px;letter-spacing:0} .xs td,.xs th{padding-right:3px}
  .note{font-style:italic;font-size:9.5px;color:#333;margin:6px 0 0}
  figure{margin:12px 0 0;break-inside:avoid} figure svg{width:100%;height:auto;display:block;font-family:"Times New Roman",Times,serif}
  </style></head><body>${rep.parts ? (rep.parts.length > 1 || rep.missing?.length ? contents(rep, date) : "") + rep.parts.map((p) => page(p, date)).join("\n") : page(rep, date)}</body></html>`;
}

/** Keep only the shapes we typeset (the renderer is ours, but a bad block shouldn't stop the report). */
function sanitize(rep) {
  const s = (v, n = 2000) => String(v ?? "").slice(0, n);
  const row = (r) => (Array.isArray(r) ? r.slice(0, 60).map((x) => s(x)) : []);
  const blocks = (Array.isArray(rep?.blocks) ? rep.blocks : []).slice(0, 300).flatMap((b) => {
    if (b?.type === "table" && Array.isArray(b.rows) && b.rows.length) return [{ type: "table", title: s(b.title, 300), head: Array.isArray(b.head) ? row(b.head) : null, rows: b.rows.slice(0, 1000).map(row), num: Array.isArray(b.num) ? b.num.map(Boolean) : [], more: Number(b.more) || 0 }];
    if (b?.type === "chart" && /^<svg[\s>]/.test(b.svg)) return [{ type: "chart", svg: String(b.svg) }];
    if ((b?.type === "note" || b?.type === "head") && b.text) return [{ type: b.type, text: s(b.text) }];
    return [];
  });
  return { code: s(rep?.code, 12), title: s(rep?.title, 120) || "Report", sub: s(rep?.sub, 300), blocks };
}

function sanitizeDoc(raw) {
  if (!Array.isArray(raw?.parts)) return sanitize(raw);
  const parts = raw.parts.slice(0, 60).map(sanitize).filter((p) => p.blocks.length);
  return { code: "RPT", title: String(raw.title || "").slice(0, 120) || "Report", parts, missing: Array.isArray(raw.missing) ? raw.missing.slice(0, 60).map((x) => String(x).slice(0, 120)) : [] };
}

function register(ctx) {
  const { app, BrowserWindow, shell } = require("electron");
  async function save(raw) {
    const rep = sanitizeDoc(raw);
    if (!(rep.parts || rep.blocks).length) return { ok: false, error: "Nothing to save on this page yet." };
    const testDir = process.env.TICKERKITE_PDF_DIR, tmp = path.join(app.getPath("temp"), `tickerkite-report-${process.pid}-${Date.now()}.html`);
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
    try {
      fs.writeFileSync(tmp, html(rep));
      await w.loadFile(tmp);
      const pdf = await w.webContents.printToPDF({
        preferCSSPageSize: true, printBackground: true, displayHeaderFooter: true, headerTemplate: "<span></span>",
        footerTemplate: `<div style="width:100%;padding:0 .7in;font:7.5px 'Times New Roman',serif;color:#444;display:flex;justify-content:space-between"><span>Tickerkite · data may be delayed · not investment advice</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
      });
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

module.exports = { register, html, fileName, freePath, sanitize, sanitizeDoc, landscape };
