const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../renderer/reportedit");

test("items keep only valid fields and are copies", () => {
  const src = { k: "chart", u: "a", style: "rank", mode: "x", range: "9Z", series: [{ src: "yahoo:NVDA", tf: "yoy", ma: 50 }, { src: "http://x" }], notes: [{ type: "v", t: 1, text: "hi" }, { type: "v", t: "x" }, { type: "h", v: 5 }] };
  const [c] = E.clean(src);
  assert.deepEqual([c.style, c.mode, c.range, c.series.length, c.notes.length], ["rank", "shared", "1Y", 1, 2]);
  assert.deepEqual(c.series[0], { src: "yahoo:NVDA", tf: "yoy", ma: 50 });
  assert.notEqual(c.series, src.series);
  assert.deepEqual(E.clean({ k: "pack", syms: ["nvda", "NVDA", "<b>", "BRK-B"] })[0].syms, ["NVDA", "BRK-B"]);
  assert.deepEqual([E.clean(null), E.clean({ k: "zip" }), E.clean(3)], [[], [], []]);
});

test("new items start empty and say what they are", () => {
  for (const k of ["chart", "text", "pack"]) assert.equal(E.empty(E.make(k)), true);
  assert.equal(E.info({ k: "text", title: "", body: "First line\nmore" }).label, "First line");
  assert.equal(E.info({ ...E.make("chart"), series: [{ src: "yahoo:NVDA" }, { src: "fred:DGS10" }] }).label, "NVDA, DGS10");
});
