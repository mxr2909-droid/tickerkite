/* Tickerkite company sheets for the Report builder: tickers in, report parts out. One comparison sheet (when there are two
   or more companies), then one sheet each: price chart, key figures, five fiscal years, last four reports, headlines.
   Data comes from the same "company:" channels as the Company page. */
(() => {
  const api = window.wire, C = window.TkReportChart;
  const ok = (v) => v != null && Number.isFinite(v);
  const money = (v) => { if (!ok(v)) return "—"; const a = Math.abs(v), s = v < 0 ? "−$" : "$"; for (const [k, u, d] of [[1e12, "T", 2], [1e9, "B", 1], [1e6, "M", 0]]) if (a >= k) return s + (a / k).toFixed(a / k >= 100 ? 0 : d) + u; return s + a.toFixed(0); };
  const num = (v, d = 1) => (ok(v) ? (v < 0 ? "−" : "") + Math.abs(v).toFixed(d) : "—");
  const pct = (v, sign = true) => (ok(v) ? `${v < 0 ? "−" : sign && v > 0 ? "+" : ""}${Math.abs(v * 100).toFixed(1)}%` : "—");
  const eps = (v) => (ok(v) ? `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}` : "—");
  const yy = (v) => (ok(v) ? `${pct(v)} y/y` : "");
  const pts = (v) => (ok(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(1)} pts y/y` : "");
  const px = (q) => (q ? `${q.currency === "USD" ? "$" : ""}${q.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${q.currency && q.currency !== "USD" ? " " + q.currency : ""}` : "—");
  const call = (ch, ...a) => api.page.invoke(ch, ...a).catch((e) => ({ ok: false, error: String(e.message || e) }));

  /** One-year price facts from daily closes. */
  function price(P) {
    if (!P?.length) return {};
    const end = P.at(-1), y = P.filter((p) => p[0] >= end[0] - 365 * 864e5), hi = Math.max(...y.map((p) => p[1])), jan = Date.UTC(new Date(end[0]).getUTCFullYear(), 0, 1), old = P.filter((p) => p[0] < jan).at(-1);
    return { y1: y.length > 200 ? end[1] / y[0][1] - 1 : null, ytd: old ? end[1] / old[1] - 1 : null, high: end[1] / hi - 1 };
  }
  // a ratio on a line the company stopped reporting would be wrong, so it stays blank (as on the Company page)
  function val(d) { const v = { ...(d.valuation || {}) }, k = d.key; if (k && !(k.revenue.value > 0)) v.ps = null; if (k && k.eps.value == null) v.pe = null; return v; }

  function sheet(x) {
    const { d, pr, news, earn, chart } = x, k = d.key, v = val(d), blocks = [];
    const T = (title, head, rows, n) => rows.length && blocks.push({ type: "table", title, head, rows, num: rows[0].map((_, i) => (n ? n.includes(i) : i > 0)) });
    if (chart) blocks.push({ type: "chart", svg: chart.svg });
    const facts = [["Price", px(d.quote), ""], ["1-year change", pct(pr.y1), ""], ["Year to date", pct(pr.ytd), ""], ["From 52-week high", pct(pr.high), ""]];
    if (d.sec && !d.needContact && !d.error) facts.push(["Market cap", money(v.mcap), ""], ["P/E", num(v.pe), ""], ["Price / sales", num(v.ps), ""]);
    if (k) facts.push(["Revenue", money(k.revenue.value), yy(k.revenue.yoy)], ["Gross margin", pct(k.grossMargin.value, false), pts(k.grossMargin.change)], ["Operating margin", pct(k.opMargin.value, false), pts(k.opMargin.change)],
      ["Net income", money(k.netIncome.value), yy(k.netIncome.yoy)], ["EPS, diluted", eps(k.eps.value), yy(k.eps.yoy)], ["Free cash flow (FY)", money(k.fcf?.value), yy(k.fcf?.yoy)], [k.netDebt?.value < 0 ? "Net cash" : "Net debt", k.netDebt ? money(Math.abs(k.netDebt.value)) : "—", ""]);
    const half = Math.ceil(facts.length / 2);
    T("Key figures", null, facts.slice(0, half).map((f, i) => [...f, ...(facts[half + i] || ["", "", ""])]), [1, 2, 4, 5]);
    if (k?.end) blocks.push({ type: "note", text: `Revenue to EPS: twelve months to ${k.end}. Balance sheet on that date.` });
    const A = (d.statements?.annual || []).slice(-6);
    if (A.length) {
      const show = A.slice(-5), line = (l, f) => [l, ...show.map((r) => f(r, A[A.indexOf(r) - 1]))], m = (r, key) => (ok(r[key]) && r.revenue ? pct(r[key] / r.revenue, false) : "—");
      T("Five fiscal years", ["", ...show.map((r) => "FY" + r.end.slice(2, 4))], [line("Revenue", (r) => money(r.revenue)), line("Growth", (r, p) => (ok(r.revenue) && p?.revenue ? pct(r.revenue / p.revenue - 1) : "—")), line("Gross margin", (r) => m(r, "grossProfit")), line("Operating margin", (r) => m(r, "opIncome")),
        line("Net income", (r) => money(r.netIncome)), line("EPS, diluted", (r) => eps(r.eps)), line("Free cash flow", (r) => money(r.fcf))].filter((r) => r.slice(1).some((c) => c !== "—")));
    }
    if (earn?.ok && earn.history?.length) T("Last reports", ["QUARTER", "REPORTED", "EPS", "CONSENSUS", "SURPRISE"], earn.history.slice(0, 4).map((h) => [h.quarter, h.date, eps(h.eps), eps(h.consensus), ok(h.eps) && h.consensus ? pct((h.eps - h.consensus) / Math.abs(h.consensus)) : "—"]), [2, 3, 4]);
    if (news?.ok && news.items?.length) T("Latest headlines", null, news.items.slice(0, 4).map((n) => [n.title, n.source, new Date(n.ts).toLocaleDateString("en-US", { month: "short", day: "numeric" })]), [2]);
    const why = d.needContact ? "SEC figures need a contact email: add one on the Company page." : d.error || d.reason;
    if (why) blocks.push({ type: "note", text: why });
    const p = d.profile || {};
    return { kind: "company", code: d.sym, title: x.name, sub: [d.sym, p.sic, p.city].filter(Boolean).join(" · "), blocks };
  }

  function compare(xs, data) {
    const K = (f) => (x) => (x.d.key ? f(x.d.key) : "—"), rows = [["Price", (x) => px(x.d.quote)], ["1-year change", (x) => pct(x.pr.y1)], ["From 52-week high", (x) => pct(x.pr.high)], ["Market cap", (x) => money(val(x.d).mcap)], ["P/E", (x) => num(val(x.d).pe)], ["Price / sales", (x) => num(val(x.d).ps)],
      ["Revenue", K((k) => money(k.revenue.value))], ["Revenue growth", K((k) => pct(k.revenue.yoy))], ["Gross margin", K((k) => pct(k.grossMargin.value, false))], ["Operating margin", K((k) => pct(k.opMargin.value, false))], ["Net income", K((k) => money(k.netIncome.value))], ["EPS growth", K((k) => pct(k.eps.yoy))], ["Free cash flow (FY)", K((k) => money(k.fcf?.value))], ["Net debt", K((k) => money(k.netDebt?.value))]];
    const c = C.draw({ style: xs.length > 6 ? "rank" : "line", mode: "norm", range: "1Y", series: xs.map((x) => ({ src: "yahoo:" + x.d.sym })) }, data, { height: 230 });
    return { kind: "company", code: "COMP", title: "Company comparison", sub: xs.map((x) => x.d.sym).join(", "), blocks: [...(c ? [{ type: "chart", svg: c.svg, title: xs.length > 6 ? "One-year price change" : "One year, start = 100" }] : []),
      { type: "table", title: "Side by side", head: ["", ...xs.map((x) => x.d.sym)], rows: rows.map(([l, f]) => [l, ...xs.map(f)]), num: [false, ...xs.map(() => true)] },
      { type: "note", text: "Company figures cover the last twelve months in each one's SEC filings, free cash flow the last fiscal year. A negative net debt means net cash. Prices: Yahoo Finance." }] };
  }

  /** → { parts, missing }. say(text) reports progress; stopped() is polled between companies. */
  async function build(syms, { say = () => {}, stopped = () => false, both = true } = {}) {
    const xs = [], missing = [];
    for (const [i, sym] of syms.entries()) {
      if (stopped()) return { parts: [], missing };
      say(`${sym}, ${i + 1} of ${syms.length}`);
      const d = await call("company:page", sym);
      if (!d.ok) { missing.push(`${sym} (${String(d.error || "no data").replace(/\.$/, "")})`); continue; }
      const src = "yahoo:" + d.sym, [{ data }, news, earn] = await Promise.all([C.load([src]), call("company:news", d.sym, d.profile?.name || ""), d.sec && d.cik ? call("company:earnings", d.sym) : null]);
      xs.push({ d, news, earn, name: data[src]?.title || d.profile?.name || d.sym, pr: price(data[src]?.points), chart: C.draw({ style: "area", range: "1Y", series: [{ src }] }, data, { height: 130 }) });
    }
    const { data } = await C.load(xs.map((x) => "yahoo:" + x.d.sym));
    return { parts: [...(both && xs.length > 1 ? [compare(xs, data)] : []), ...xs.map(sheet)], missing };
  }
  window.TkReportPack = { build };
})();
