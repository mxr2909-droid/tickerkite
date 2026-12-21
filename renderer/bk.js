/* Tickerkite BANKRUPTCIES page (BK). Registers with app.js through window.WirePages.
   Three views, switched in the header's second row (or 1 / 2 / 3):
     FILINGS  SEC 8-K filings that report Item 1.03 (Bankruptcy or Receivership): counts against a year ago, five years of
              monthly counts, and the last twelve months' filings (click one for its details and a link to the filing)
     BANKS    FDIC failed banks: this year and last, a count per year since 2000, the latest failures
     STRESS   FRED credit-stress gauges, each ranked against its own history, with a chart in the pane
   src/bk.js answers on the "bk:*" channels (status / snapshot / series / reload) and pushes bk:update.
   Tables and the pane come from renderer/credit.css (.cr-*); bk.css adds the tiles, bars and stress meter. */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));
  const root = $("#bk"), pane = $("#bkdetail");
  if (!root || !pane) { console.warn("BK page: #bk or #bkdetail is missing from index.html"); return; }

  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ok = (v) => v != null && Number.isFinite(v);
  const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
  const addDays = (iso, n) => new Date(dayMs(iso) + n * 864e5).toISOString().slice(0, 10);
  const dShort = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : "—");
  const dLong = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}` : "—");
  const mLong = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}` : "—");
  const sgn = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
  const ITEMS = {
    "1.01": "Material agreement", "1.02": "Agreement ended", "2.01": "Asset acquisition or sale", "2.03": "New debt obligation", "2.04": "Debt acceleration",
    "2.05": "Exit costs", "2.06": "Impairment", "3.01": "Delisting notice", "3.02": "Unregistered share sale", "3.03": "Shareholder rights changed", "4.01": "Auditor change",
    "4.02": "Financials not reliable", "5.01": "Change in control", "5.02": "Officer or director change", "5.03": "Bylaws changed", "5.07": "Shareholder vote",
    "7.01": "Reg FD disclosure", "8.01": "Other events"
  };
  // the items worth a badge in the table; the rest show in the pane
  const FLAG = { "2.04": "DEBT", "5.02": "OFFICERS", "3.01": "DELIST", "2.05": "EXIT", "2.06": "IMPAIR" };
  const RANGES = { "5Y": 5 * 365, "10Y": 10 * 365, MAX: null };

  const P = { active: false, view: "filings", status: null, snap: null, err: null, fil: null, bank: null, gauge: null, range: "10Y", ser: {}, serBusy: {}, geos: {}, lastW: 0 };
  try { const s = JSON.parse(localStorage.getItem("wire.bk") || "{}"); P.view = s.view || P.view; P.fil = s.fil || null; P.bank = s.bank || null; P.gauge = s.gauge || null; P.range = s.range || P.range; } catch {}
  const save = () => { try { localStorage.setItem("wire.bk", JSON.stringify({ view: P.view, fil: P.fil, bank: P.bank, gauge: P.gauge, range: P.range })); } catch {} };

  // ---------- data ----------
  async function loadSnap() {
    try { P.snap = await call("bk:snapshot"); P.err = P.snap?.error || null; } catch (e) { P.err = e.message; }
    fixSel();
    chrome(); render(); loadSeries();
  }
  function fixSel() {
    const s = P.snap; if (!s?.ready) return;
    if (s.filings && !s.filings.list.some((r) => r.adsh === P.fil)) P.fil = s.filings.list[0]?.adsh || null;
    if (s.banks && !s.banks.latest.some((r) => r.cert === P.bank)) P.bank = s.banks.latest[0]?.cert || null;
    if (s.stress && !s.stress.rows.some((r) => r.id === P.gauge)) P.gauge = s.stress.rows.find((r) => !r.error)?.id || s.stress.rows[0]?.id || null;
  }
  async function loadSeries() {
    const id = P.gauge;
    if (!P.active || P.view !== "stress" || !id || P.ser[id] || P.serBusy[id]) return;
    P.serBusy[id] = true;
    try { P.ser[id] = await call("bk:series", id); } catch (e) { P.ser[id] = { id, points: [], error: e.message }; }
    P.serBusy[id] = false;
    renderDetail();
  }
  function onStatus(st) {
    const was = P.status;
    P.status = st;
    chrome();
    if (!P.active) return;
    if ((was?.building && !st.building) || !P.snap?.ready) { P.ser = {}; loadSnap(); }
    else if (st.building && st.step === "SEC filings" && (st.done || 0) % 6 === 0 && st.done !== was?.done) loadSnap();
    else renderBar();
  }

  // ---------- header ----------
  const VIEWS = [["filings", "FILINGS"], ["banks", "BANKS"], ["stress", "STRESS"]];
  const TITLES = { filings: "CORPORATE BANKRUPTCY FILINGS, SEC 8-K ITEM 1.03", banks: "FDIC BANK FAILURES", stress: "CREDIT STRESS GAUGES" };
  function chrome() {
    const wc = window.WireChrome, st = P.status, s = P.snap;
    if (!wc) return;
    wc.title?.("bk", TITLES[P.view]);
    wc.tools?.("bk", VIEWS.map(([v, l]) => `<button type="button" role="tab" data-view="${v}" aria-selected="${P.view === v}">${l}</button>`).join(""));
    wc.pulled?.("bk", st?.building ? `READING ${(st.step || "").toUpperCase()} ${st.of ? `${st.done}/${st.of}` : ""}`.trim() : st?.builtAt || null);
    const bits = [];
    if (s?.filings) bits.push(`${s.filings.tiles.d90.n} FILINGS IN 90 DAYS`);
    if (s?.banks) bits.push(`${s.banks.thisYear} BANK FAILURES ${s.banks.year}`);
    wc.status?.("bk", bits.join(" · "));
  }
  function progress() {
    const st = P.status;
    if (st?.building) return `<span class="cr-spin"></span>${esc(`Reading ${st.step || "data"}${st.of ? `: ${st.done} of ${st.of}` : ""}`)}`;
    const errs = Object.keys(st?.errors || {}).filter((k) => !/^\d{4}-/.test(k));
    return errs.length ? `<span class="cr-warn">${esc(errs.map((k) => `${k.toUpperCase()}: ${st.errors[k]}`).join(" · "))}</span><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button>` : "";
  }
  const bar = () => `<div class="cr-bar"><span class="cr-prog">${progress()}</span></div>`;
  function renderBar() { const b = root.querySelector(".cr-bar"); if (b) b.outerHTML = bar(); }
  const foot = () => `<div class="cr-foot"><span>${P.snap?.today ? "AS OF " + esc(dShort(P.snap.today).toUpperCase()) : "BANKRUPTCIES"}</span><span>SEC EDGAR 8-K ITEM 1.03 · FDIC · FRED</span></div>`;

  // ---------- charts ----------
  const niceStep = (raw) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9)))), n = raw / p; return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p; };
  const innerW = (el) => { const cs = getComputedStyle(el); return Math.max(240, Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))); };
  const valAt = (pts, iso) => { let lo = 0, hi = pts.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= iso) { ans = pts[m]; lo = m + 1; } else hi = m - 1; } return ans; };
  const fmtV = (v) => (!ok(v) ? "—" : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2));

  /** Line chart with recession shading. o: { w, h, from, to, pts, color, spans, label, key }. Geometry goes to P.geos[key]. */
  function lineChart(o) {
    const W = o.w, H = o.h, pl = 8, pr = 48, pt = 8, pb = 20, pw = W - pl - pr, ph = H - pt - pb;
    const x0 = dayMs(o.from), x1 = dayMs(o.to), X = (iso) => pl + ((dayMs(iso) - x0) / Math.max(1, x1 - x0)) * pw;
    const p = o.pts.filter(([d]) => d >= o.from && d <= o.to);
    if (p.length < 2) return `<p class="dim">Not enough history to chart.</p>`;
    let lo = Math.min(...p.map((q) => q[1])), hi = Math.max(...p.map((q) => q[1]));
    if (lo === hi) { lo -= 1; hi += 1; }
    const padv = (hi - lo) * 0.06; lo -= padv; hi += padv;
    const Y = (v) => pt + (1 - (v - lo) / (hi - lo)) * ph;
    let g = "";
    for (const [a, b] of o.spans || []) {
      const xa = Math.max(pl, X(a < o.from ? o.from : a)), xb = Math.min(pl + pw, X(b > o.to ? o.to : b));
      if (b >= o.from && a <= o.to && xb > xa) g += `<rect x="${xa.toFixed(1)}" y="${pt}" width="${(xb - xa).toFixed(1)}" height="${ph}" class="cr-rec"/>`;
    }
    const step = niceStep((hi - lo) / 4);
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Y(v).toFixed(1); g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="cr-gl"/><text x="${pl + pw + 6}" y="${(+y + 3).toFixed(1)}" class="cr-ax">${fmtV(v)}</text>`; }
    const span = (x1 - x0) / 864e5;
    if (span > 1500) {
      const y0 = new Date(x0).getUTCFullYear() + 1, y1 = new Date(x1).getUTCFullYear(), every = Math.max(1, Math.ceil((y1 - y0 + 1) / 7));
      for (let y = y0; y <= y1; y++) if ((y - y0) % every === 0) g += `<text x="${X(`${y}-01-01`).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="cr-ax">${y}</text>`;
    } else {
      for (let d = new Date(Date.UTC(new Date(x0).getUTCFullYear(), new Date(x0).getUTCMonth() + 1, 1)); d.getTime() < x1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
        if (d.getUTCMonth() % 6 !== 0) continue;
        g += `<text x="${X(d.toISOString().slice(0, 10)).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="cr-ax">${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}</text>`;
      }
    }
    g += `<path d="${p.map(([dd, v], i) => `${i ? "L" : "M"}${X(dd).toFixed(1)},${Y(v).toFixed(1)}`).join("")}" fill="none" stroke="${o.color}" stroke-width="1.5" stroke-linejoin="round"/>`;
    const lp = p[p.length - 1], y = Y(lp[1]);
    g += `<rect x="${pl + pw + 1}" y="${(y - 7).toFixed(1)}" width="${pr - 2}" height="14" fill="${o.color}" rx="1"/><text x="${pl + pw + 5}" y="${(y + 3.5).toFixed(1)}" class="cr-tag">${fmtV(lp[1])}</text>`;
    P.geos[o.key] = { pl, pw, pt, ph, x0, x1, W, pts: o.pts, color: o.color };
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="cr-svg" role="img" aria-label="${esc(o.label || "chart")}">${g}<g class="cr-cross"></g><rect data-hit="${esc(o.key)}" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
  }

  /** Bar chart. data: [{ label, n }]; every = label every n-th bar; hilite = index drawn in the accent color. */
  function barChart(o) {
    const W = o.w, H = o.h, pl = 6, pr = 30, pt = 10, pb = 20, pw = W - pl - pr, ph = H - pt - pb, n = o.data.length;
    const max = Math.max(1, ...o.data.map((d) => d.n)), step = niceStep(max / 4), top = Math.ceil(max / step) * step;
    const bw = pw / n, Y = (v) => pt + (1 - v / top) * ph;
    let g = "";
    for (let v = 0; v <= top; v += step) { const y = Y(v).toFixed(1); g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="cr-gl"/><text x="${pl + pw + 5}" y="${(+y + 3).toFixed(1)}" class="cr-ax">${v}</text>`; }
    o.data.forEach((d, i) => {
      const x = pl + i * bw, h = Math.max(0, (d.n / top) * ph), cur = i === n - 1 && o.partial;
      g += `<g><title>${esc(d.tip || `${d.label}: ${d.n}`)}</title><rect x="${(x + bw * 0.12).toFixed(1)}" y="${(pt + ph - h).toFixed(1)}" width="${(bw * 0.76).toFixed(1)}" height="${h.toFixed(1)}" class="bk-bar${cur ? " part" : ""}"/><rect x="${x.toFixed(1)}" y="${pt}" width="${bw.toFixed(1)}" height="${ph}" fill="transparent"/></g>`;
      if (i % o.every === (n - 1) % o.every) g += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="cr-ax">${esc(d.label)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="cr-svg" role="img" aria-label="${esc(o.label)}">${g}</svg>`;
  }

  // ---------- shared bits ----------
  const tile = (label, value, sub, cls = "") => `<div class="bk-tile"><small>${label}</small><b class="${cls}">${value}</b>${sub ? `<span>${sub}</span>` : ""}</div>`;
  /** Count against the same window a year earlier: more is worse here, so up is red. */
  function vs(w) {
    if (!w) return "";
    const d = w.n - w.prev;
    return `${w.prev} a year earlier${d ? ` <i class="${d > 0 ? "wd" : "tt"}">(${sgn(d)}${Math.abs(d)})</i>` : ""}`;
  }
  const loading = (note) => `<section class="cr-grp"><h3>LOADING</h3><table class="cr-tab"><tbody>${Array.from({ length: 10 }, () => `<tr class="cr-sk"><td><i></i></td></tr>`).join("")}</tbody></table></section><p class="cr-note">${note}</p>`;
  const missing = (what, err) => `<section class="cr-grp"><h3>${what}</h3><p class="dim">${err ? esc(err) : "Still loading."}</p></section>`;

  // ---------- FILINGS ----------
  function filingsView() {
    const f = P.snap.filings, st = P.status;
    if (!f) return missing("FILINGS", st?.errors?.sec);
    const t = f.tiles;
    const tiles = `<div class="bk-tiles">${tile("LAST 30 DAYS", t.d30.n, vs(t.d30), t.d30.n > t.d30.prev ? "wd" : "")}${tile("LAST 90 DAYS", t.d90.n, vs(t.d90), t.d90.n > t.d90.prev ? "wd" : "")}${tile("LAST 365 DAYS", t.d365.n, vs(t.d365), t.d365.n > t.d365.prev ? "wd" : "")}</div>`;
    const m = f.monthly, w = innerW(root.querySelector(".cr-body") || root) || 600;
    const chart = barChart({ w: Math.max(300, w), h: 190, data: m.map((x) => ({ label: `${MON[+x.ym.slice(5)-1]} ${x.ym.slice(2, 4)}`, n: x.n, tip: `${mLong(x.ym + "-01")}: ${x.n} ${x.n === 1 ? "company" : "companies"}` })), every: w < 620 ? 12 : 6, label: "Monthly bankruptcy filings", partial: true });
    const partial = f.monthsLoaded < f.monthsWanted ? `<p class="dim">Loaded ${f.monthsLoaded} of ${f.monthsWanted} months so far.</p>` : "";
    const rows = f.list.map((r) => {
      const flags = r.items.filter((i) => FLAG[i]).map((i) => `<span class="cr-bd" title="Item ${i}: ${esc(ITEMS[i] || "")}">${FLAG[i]}</span>`).join("");
      return `<tr data-adsh="${esc(r.adsh)}"${r.adsh === P.fil ? ' class="sel"' : ""}><td>${esc(dShort(r.date).toUpperCase())} ${esc(r.date.slice(2, 4))}</td><td class="cd">${esc(r.tickers[0] || "")}</td>`
        + `<td class="nm" title="${esc(r.name)}">${esc(r.name)}</td><td class="dim">${esc(r.state)}</td><td class="nm dim" title="${esc(r.industry)}">${esc(r.industry || "…")}</td><td>${flags}</td></tr>`;
    }).join("");
    return `${tiles}
      <section class="cr-grp"><h3>COMPANIES FILING FOR BANKRUPTCY, BY MONTH · LAST 5 YEARS</h3><div class="cr-chart bk-ch">${chart}</div>${partial}</section>
      <section class="cr-grp"><h3>LAST 12 MONTHS · ${f.list.length} COMPANIES</h3><table class="cr-tab bk-fil"><colgroup><col class="bk-d"><col class="c-cd"><col><col class="c-n"><col class="bk-ind"><col class="bk-fl"></colgroup>
        <thead><tr><th>FILED</th><th class="cd">TICKER</th><th>COMPANY</th><th>STATE</th><th>INDUSTRY</th><th>ALSO IN THE 8-K</th></tr></thead><tbody>${rows}</tbody></table></section>
      <p class="cr-note">Counts are SEC 8-K filings that report Item 1.03 (Bankruptcy or Receivership), one per company per 30 days (an amendment or follow-up inside that window folds into the first filing). Only SEC-registered companies, mostly public ones, are counted. Most US bankruptcies are private companies, which need court records (PACER) that are not free. The search phrase "Item 1.03" also appears in filings that do not report a bankruptcy, so each hit is checked against its item list and the totals EDGAR gives are not used.</p>`;
  }
  function filingDetail() {
    const r = P.snap.filings?.list.find((x) => x.adsh === P.fil);
    if (!r) return `<p class="dim">Pick a filing.</p>`;
    const items = r.items.map((i) => `${esc(i)} ${esc(ITEMS[i] || "")}`.trim());
    return `<div class="cr-crumb"><b>${esc(r.tickers.join(" · ") || "NO TICKER")}</b> · ${esc(r.state || "—")}</div><h1>${esc(r.name)}</h1>
      <div class="cr-big"><b>${esc(dShort(r.date))}</b><span>${esc(r.date.slice(0, 4))} · ITEM 1.03 FILED</span></div>
      <h4>THE FILING</h4><dl class="cr-kv"><dt>FORM</dt><dd>${esc(r.form)}</dd><dt>INDUSTRY</dt><dd>${esc(r.industry || "loading…")}${r.sic ? ` <span class="dim">SIC ${esc(r.sic)}</span>` : ""}</dd>
      <dt>LOCATION</dt><dd>${esc(r.loc || r.state || "—")}</dd><dt>ALSO REPORTS</dt><dd>${items.length ? items.map((x) => `<div>${x}</div>`).join("") : '<span class="dim">nothing else</span>'}</dd>
      <dt>FOLLOW-UPS</dt><dd>${r.more ? `${r.more} more filing${r.more === 1 ? "" : "s"} by this company within 30 days` : '<span class="dim">none within 30 days</span>'}</dd></dl>
      <p class="cr-src"><button type="button" class="cr-btn" data-url="${esc(r.link)}">OPEN FILING ON SEC.GOV ↗</button></p>
      <p class="cr-src">Item 2.04 (debt acceleration) usually comes with a bankruptcy; 5.02 means executives or directors changed; 3.01 is a stock-exchange delisting notice. Companies often file a chapter 11 to restructure and keep operating.</p>`;
  }

  // ---------- BANKS ----------
  function banksView() {
    const b = P.snap.banks, st = P.status;
    if (!b) return missing("BANK FAILURES", st?.errors?.fdic);
    const tiles = `<div class="bk-tiles two">${tile(`FAILURES ${b.year}`, b.thisYear, "so far this year", b.thisYear > b.lastYear ? "wd" : "")}${tile(`FAILURES ${b.year - 1}`, b.lastYear, "full year")}</div>`;
    const w = innerW(root.querySelector(".cr-body") || root) || 600;
    const chart = barChart({ w: Math.max(300, w), h: 200, data: b.yearly.map((x) => ({ label: String(x.y), n: x.n, tip: `${x.y}: ${x.n} bank${x.n === 1 ? "" : "s"} failed` })), every: w < 700 ? 4 : 2, label: "Bank failures per year", partial: true });
    const rows = b.latest.map((r) => `<tr data-cert="${esc(r.cert)}"${r.cert === P.bank ? ' class="sel"' : ""}><td>${esc(dShort(r.date).toUpperCase())} ${esc(r.date.slice(2, 4))}</td><td class="nm" title="${esc(r.name)}">${esc(r.name)}</td>`
      + `<td>${esc(r.city)}</td><td class="dim">${esc(r.state)}</td><td class="nm dim" title="${esc(r.acquirer)}">${esc(r.acquirer)}</td></tr>`).join("");
    return `${tiles}
      <section class="cr-grp"><h3>US BANK FAILURES PER YEAR · SINCE 2000</h3><div class="cr-chart bk-ch">${chart}</div></section>
      <section class="cr-grp"><h3>LATEST 25 FAILURES</h3><table class="cr-tab bk-ban"><colgroup><col class="bk-d"><col><col class="bk-city"><col class="c-n"><col></colgroup>
        <thead><tr><th>CLOSED</th><th>BANK</th><th>CITY</th><th>STATE</th><th>ACQUIRER</th></tr></thead><tbody>${rows}</tbody></table></section>
      <p class="cr-note">From the FDIC's failed bank list (${b.total} failures since October 2000). The 2009 to 2011 peak followed the financial crisis; the spring 2023 failures of Silicon Valley Bank, Signature Bank and First Republic were the largest since 2008 by assets, but count as three in the chart.</p>`;
  }
  function bankDetail() {
    const r = P.snap.banks?.latest.find((x) => x.cert === P.bank);
    if (!r) return `<p class="dim">Pick a bank.</p>`;
    return `<div class="cr-crumb"><b>FDIC CERT ${esc(r.cert)}</b> · ${esc(r.state)}</div><h1>${esc(r.name)}</h1>
      <div class="cr-big"><b>${esc(dShort(r.date))}</b><span>${esc(r.date.slice(0, 4))} · CLOSED</span></div>
      <h4>THE FAILURE</h4><dl class="cr-kv"><dt>CITY</dt><dd>${esc(r.city)}, ${esc(r.state)}</dd><dt>ACQUIRED BY</dt><dd>${esc(r.acquirer || "—")}</dd><dt>FDIC FUND</dt><dd>${esc(r.fund || "—")} <span class="dim">failure number</span></dd></dl>
      <p class="cr-src">The FDIC closes the bank and sells its deposits and often its loans to another bank, so insured depositors keep their money. The acquirer shown is the bank that took over.</p>`;
  }

  // ---------- STRESS ----------
  function stressView() {
    const s = P.snap.stress, st = P.status;
    if (!s) return missing("CREDIT STRESS", st?.errors?.fred);
    let out = "", cur = null, body = "";
    const flush = () => { if (cur) out += `<section class="cr-grp"><h3>${esc(cur)}</h3><table class="cr-tab bk-st"><colgroup><col><col class="c-lv"><col class="bk-d"><col class="c-lv"><col class="bk-meter"><col class="c-n"></colgroup>
      <thead><tr><th>GAUGE</th><th class="n">LATEST</th><th>AS OF</th><th class="n" title="Change over the last 12 months, in percentage points">1Y CHANGE</th><th title="Where today's reading sits in the series' own history; further right means more stress">STRESS VS HISTORY</th><th class="n">%ILE</th></tr></thead><tbody>${body}</tbody></table></section>`; body = ""; };
    for (const r of s.rows) {
      if (r.group !== cur) { flush(); cur = r.group; }
      if (r.error) { body += `<tr class="cr-na" data-id="${esc(r.id)}"${r.id === P.gauge ? ' data-sel="1"' : ""}><td class="nm">${esc(r.name)}</td><td colspan="5">${esc(r.error)}</td></tr>`; continue; }
      const u = r.unit === "%" ? "%" : "";
      body += `<tr data-id="${esc(r.id)}"${r.id === P.gauge ? ' class="sel"' : ""}><td class="nm" title="${esc(r.id)}">${esc(r.name)}</td><td class="n lv">${fmtV(r.last)}${u}</td><td class="dim">${esc(mLong(r.asOf))}</td>`
        + `<td class="n ${r.chg1y > 0 ? "wd" : r.chg1y < 0 ? "tt" : ""}">${ok(r.chg1y) ? `${sgn(r.chg1y)}${Math.abs(r.chg1y).toFixed(2)}` : "—"}</td>`
        + `<td><span class="bk-meter-w" title="${esc(r.label)}: higher than ${Math.round(r.pct * 100)}% of readings since ${esc(r.since.slice(0, 4))}"><i class="${esc(r.label.split(" ")[0].toLowerCase())}" style="width:${Math.round(r.pct * 100)}%"></i></span><span class="bk-lab ${esc(r.label.split(" ")[0].toLowerCase())}">${esc(r.label)}</span></td><td class="n">${Math.round(r.pct * 100)}</td></tr>`;
    }
    flush();
    return `${out}<p class="cr-note">Each gauge is ranked against its own history on FRED: 100 means the highest reading on record, 0 the lowest, and higher always means more stress. Bank loan data is quarterly and lags by a few months; the bond spreads are daily. FRED carries only about three years of the ICE BofA spreads, so their ranking is against that shorter window, and a spread that looks extreme against it can still be low next to 2008 or 2020. Click a row for the chart.</p>`;
  }
  function stressDetail() {
    const r = P.snap.stress?.rows.find((x) => x.id === P.gauge);
    if (!r) return `<p class="dim">Pick a gauge.</p>`;
    const d = P.ser[r.id];
    let top = `<div class="cr-crumb"><b>${esc(r.id)}</b> · ${esc(r.group)}</div><h1>${esc(r.name)}</h1>`;
    if (r.error) return top + `<p class="cr-src">${esc(r.error)}</p>`;
    top += `<div class="cr-big"><b>${fmtV(r.last)}</b><span>${esc(r.unit === "%" ? "%" : r.unit.toUpperCase())} · ${esc(mLong(r.asOf).toUpperCase())}</span><span class="bk-lab ${esc(r.label.split(" ")[0].toLowerCase())}">${esc(r.label)}</span></div>
      <p class="cr-sub">${esc(r.note)}</p>
      <dl class="cr-kv"><dt>1Y CHANGE</dt><dd class="${r.chg1y > 0 ? "wd" : r.chg1y < 0 ? "tt" : ""}">${ok(r.chg1y) ? `${sgn(r.chg1y)}${Math.abs(r.chg1y).toFixed(2)} points` : "—"}</dd>
      <dt>PERCENTILE</dt><dd>${Math.round(r.pct * 100)} <span class="dim">of readings since ${esc(r.since.slice(0, 4))} were lower</span></dd><dt>RANGE</dt><dd>${fmtV(r.lo)} to ${fmtV(r.hi)}</dd></dl>`;
    const seg = `<span class="cr-seg">${Object.keys(RANGES).map((k) => `<button type="button" data-range="${k}" aria-pressed="${P.range === k}">${k}</button>`).join("")}</span>`;
    if (!d) return top + `<div class="cr-chart"><div class="cr-ch-h"><h4>HISTORY</h4>${seg}</div><div class="cr-load">Loading history…</div></div>`;
    const pts = d.points || [];
    if (pts.length < 2) return top + `<p class="cr-src">${esc(d.error || "No history available.")}</p>`;
    const last = pts[pts.length - 1][0], from = RANGES[P.range] == null ? pts[0][0] : addDays(last, -RANGES[P.range]);
    return top + `<div class="cr-chart"><div class="cr-ch-h"><h4>HISTORY</h4>${seg}</div>${lineChart({ w: innerW(pane), h: 230, pts, from: from < pts[0][0] ? pts[0][0] : from, to: last, spans: d.rec, color: "#e06c6c", label: `${r.name} history`, key: "g" })}<div class="cr-read">Shaded bands are NBER recessions. Move over the chart for readings.</div></div>`;
  }

  // ---------- render ----------
  function body() {
    const s = P.snap;
    if (!s?.ready) {
      if (P.err && !P.status?.building) return `<div class="cr-empty"><p>Couldn't load bankruptcy data: ${esc(P.err)}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      return loading("The first visit reads five years of SEC filings month by month (about a minute), the FDIC list and the FRED gauges.");
    }
    return P.view === "filings" ? filingsView() : P.view === "banks" ? banksView() : stressView();
  }
  function render() {
    if (!P.active) return;
    P.geos = {};
    root.innerHTML = `<div class="cr bk">${bar()}<div class="cr-body">${body()}</div>${foot()}</div>`;
    renderDetail();
    P.lastW = root.clientWidth + pane.clientWidth;
  }
  function renderDetail() {
    if (!P.active) return;
    const s = P.snap;
    pane.innerHTML = `<div class="cr-pane bk-pane">${!s?.ready ? `<p class="dim">Waiting for data…</p>` : P.view === "filings" ? filingDetail() : P.view === "banks" ? bankDetail() : stressDetail()}</div>`;
  }

  // ---------- events ----------
  const at = (e, sel) => e.target.closest?.(sel);
  function setView(v) {
    if (P.view === v) return;
    P.view = v; save(); chrome(); fixSel(); render(); loadSeries(); root.scrollTop = 0;
  }
  function pick(kind, val) { P[kind] = val; save(); render(); if (kind === "gauge") loadSeries(); }
  function move(d) {
    const s = P.snap; if (!s?.ready) return;
    const lists = { filings: [s.filings?.list.map((r) => r.adsh), "fil"], banks: [s.banks?.latest.map((r) => r.cert), "bank"], stress: [s.stress?.rows.map((r) => r.id), "gauge"] };
    const [ids, key] = lists[P.view];
    if (!ids?.length) return;
    pick(key, ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(P[key]) + d))]);
    root.querySelector("tr.sel")?.scrollIntoView({ block: "nearest" });
  }
  function reload() { call("bk:reload").catch(() => {}); P.err = null; P.ser = {}; setTimeout(() => call("bk:status").then(onStatus).catch(() => {}), 300); }
  function hover(e) {
    const hit = at(e, "[data-hit]"); if (!hit) return;
    const g = P.geos[hit.dataset.hit], box = hit.closest(".cr-chart"); if (!g || !box) return;
    const read = box.querySelector(".cr-read"), cross = hit.ownerSVGElement.querySelector(".cr-cross"); if (!read || !cross) return;
    const b = hit.ownerSVGElement.getBoundingClientRect(), x = (e.clientX - b.left) * (g.W / b.width);
    const iso = new Date(Math.max(g.x0, Math.min(g.x1, g.x0 + ((x - g.pl) / g.pw) * (g.x1 - g.x0)))).toISOString().slice(0, 10), p = valAt(g.pts, iso);
    cross.innerHTML = `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${g.pt}" y2="${g.pt + g.ph}" class="cr-xl"/>`;
    read.innerHTML = p ? `${esc(dLong(p[0]))} · <b>${fmtV(p[1])}</b>` : "";
  }
  function onClick(e) {
    const v = at(e, "[data-view]"); if (v) return setView(v.dataset.view);
    if (at(e, "[data-act]")) return reload();
    const u = at(e, "[data-url]"); if (u) { api?.open?.(u.dataset.url); return; }
    const rg = at(e, "[data-range]"); if (rg) { P.range = rg.dataset.range; save(); renderDetail(); return; }
    const f = at(e, "tr[data-adsh]"); if (f) return pick("fil", f.dataset.adsh);
    const b = at(e, "tr[data-cert]"); if (b) return pick("bank", b.dataset.cert);
    const g = at(e, "tr[data-id]"); if (g) pick("gauge", g.dataset.id);
  }
  root.addEventListener("click", onClick);
  pane.addEventListener("click", onClick);
  root.addEventListener("mousemove", hover);
  pane.addEventListener("mousemove", hover);
  // the view toggle lives in the header's second row (#phTools, built later by chrome.js)
  document.addEventListener("click", (e) => { if (P.active) { const v = at(e, "#phTools [data-view]"); if (v) setView(v.dataset.view); } });
  new ResizeObserver(() => { if (P.active && Math.abs(root.clientWidth + pane.clientWidth - P.lastW) > 24) render(); }).observe(document.body);
  if (api?.page) api.page.on("bk:update", onStatus);

  (window.WirePages ||= {}).bk = {
    show() { P.active = true; chrome(); render(); call("bk:status").then(onStatus).catch(() => {}); loadSnap(); },
    hide() { P.active = false; },
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key, views = VIEWS.map((x) => x[0]);
      if (k === "1" || k === "2" || k === "3") { e.preventDefault(); setView(views[+k - 1]); }
      else if (k === "v" || k === "V") { e.preventDefault(); setView(views[(views.indexOf(P.view) + 1) % 3]); }
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "r" || k === "R") { e.preventDefault(); reload(); }
    },
    restore() { renderDetail(); },
    detail: () => pane
  };
})();
