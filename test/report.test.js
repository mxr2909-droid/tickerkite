const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../src/report");

const rep = { code: "WEI", title: "M&A / Indices", sub: "Period 1D", blocks: [
  { type: "table", title: "US sectors", head: ["SECTOR", "1D"], rows: [["Tech <b>", "+1.2%"], ["Energy", "−0.3%"]], num: [false, true], more: 3 },
  { type: "note", text: "Delayed & free" }
] };
const day = new Date(2026, 11, 5, 23, 30);

test("file name: code, title and local date, safe characters only", () => {
  assert.equal(R.fileName(rep, day), "Tickerkite_WEI_M_and_A_Indices_2026-12-05.pdf");
  assert.equal(R.fileName({ code: "../x", title: "" }, day), "Tickerkite_x_2026-12-05.pdf");
});

test("a report never overwrites an earlier one", () => {
  const taken = new Set(["/d/a.pdf", "/d/a (2).pdf"]);
  assert.equal(R.freePath("/d", "a.pdf", (p) => taken.has(p)), "/d/a (3).pdf");
  assert.equal(R.freePath("/d", "b.pdf", (p) => taken.has(p)), "/d/b.pdf");
});

test("html: text is escaped, number columns right-aligned, left-out rows counted", () => {
  const h = R.html(rep, day);
  assert.match(h, /<h1>M&amp;A \/ Indices<\/h1><span>December 5, 2026<\/span>/);
  assert.match(h, /<td class="k">Tech &lt;b&gt;<\/td><td class="n">\+1\.2%<\/td>/);
  assert.match(h, /3 more rows in the app/);
  assert.match(h, /Delayed &amp; free/);
});

test("wide tables print sideways", () => {
  assert.equal(R.landscape(rep), false);
  assert.equal(R.landscape({ blocks: [{ type: "table", head: Array(11).fill("x"), rows: [["1"]] }] }), true);
});

test("sanitize drops unknown and empty blocks and survives junk", () => {
  const s = R.sanitize({ title: "T", blocks: [{ type: "table", rows: [] }, { type: "chart", svg: "<script>" }, { type: "chart", svg: "<svg></svg>" }, null, { type: "table", rows: [[1, null]] }, { type: "html", text: "x" }] });
  assert.deepEqual(s.blocks.map((b) => b.type), ["chart", "table"]);
  assert.deepEqual(s.blocks[1].rows, [["1", ""]]);
  assert.deepEqual(R.sanitize(null).blocks, []);
});

test("several pages: contents first, one sheet each, wide ones sideways, empty ones dropped", () => {
  const wide = { code: "HF", title: "Overlap", blocks: [{ type: "table", head: Array(12).fill("x"), rows: [Array(12).fill("1")] }] };
  const doc = R.sanitizeDoc({ title: "Morning", parts: [rep, wide, { title: "Empty", blocks: [] }], missing: ["Graphs"] });
  assert.equal(doc.parts.length, 2);
  assert.equal(R.fileName(doc, day), "Tickerkite_RPT_Morning_2026-12-05.pdf");
  const h = R.html(doc, day);
  assert.equal(h.match(/<article/g).length, 3);
  assert.equal(h.match(/<article class="wide">/g).length, 1);
  assert.match(h, /In this report[\s\S]*Overlap[\s\S]*no data yet: Graphs/);
});

test("text: paragraphs and bullets, escaped", () => {
  assert.equal(R.prose("Hello <b>\n- one\n- two\n\nBye"), "<p>Hello &lt;b&gt;</p><ul><li>one</li><li>two</li></ul><p>Bye</p>");
});

test("text runs on into what follows; charts share a sheet; pages start a new one", () => {
  const t = { kind: "text", blocks: [] }, c = { kind: "chart", blocks: [] }, p = { kind: "", blocks: [] }, w = { blocks: [{ type: "table", rows: [Array(12).fill("1")] }] };
  assert.deepEqual([R.flows(undefined, t), R.flows(t, p), R.flows(c, c), R.flows(p, t), R.flows(c, p), R.flows(t, w)], [false, true, true, false, false, false]);
});

test("pictures and color keys are checked before they reach the page", () => {
  const b = R.sanitize({ title: "x", blocks: [{ type: "image", src: "https://x/y.png" }, { type: "image", src: "data:image/png;base64,AA==" }, { type: "legend", items: [["red;x", "bad"], ["rgba(1,2,3,1)", "ok"]] }] }).blocks;
  assert.deepEqual(b.map((x) => x.type), ["image", "legend"]); assert.deepEqual(b[1].items, [["rgba(1,2,3,1)", "ok"]]);
});
