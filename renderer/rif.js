/* Tickerkite ↔ RIF bridge, renderer side (main process: src/rif.js). Does nothing, and renders nothing, unless the
   RIF command line tool was found: every helper returns "" while disabled. */
(() => {
  const api = window.wire;
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const S = { enabled: false, tickers: new Set(), path: "", isDefault: true, refreshing: false, busy: new Set(), lastRefreshAt: 0, lastError: "", lastPollAt: 0, lastPollError: "" };
  const OK = /^[A-Z0-9][A-Z0-9.\-]{0,14}$/;
  const changed = () => document.dispatchEvent(new CustomEvent("tkrif"));
  function apply(d) {
    if (!d) return;
    Object.assign(S, d, { tickers: new Set(d.tickers || []) });
    changed();
  }
  function say(text, ok) {
    const m = document.getElementById("werr"); if (!m) return;
    m.className = ok ? "werr ok" : "werr"; m.textContent = text;
    clearTimeout(say.t); say.t = setTimeout(() => { if (m.textContent === text) m.textContent = ""; }, ok ? 3500 : 8000);
  }

  /** "→ RIF" button, "In RIF" label, or "" (feature off, or not a plain stock symbol). */
  function button(sym, cls = "") {
    sym = String(sym || "").toUpperCase();
    if (!S.enabled || !OK.test(sym)) return "";
    if (S.tickers.has(sym)) return `<span class="rif-in ${cls}" title="${esc(sym)} is already in RIF">In RIF</span>`;
    return `<button type="button" class="rif-b ${cls}" data-rif="${esc(sym)}"${S.busy.has(sym) ? " disabled" : ""} title="Add ${esc(sym)} to RIF (watchlist)">${S.busy.has(sym) ? "…" : "→ RIF"}</button>`;
  }

  async function add(sym) {
    if (S.busy.has(sym)) return;
    S.busy.add(sym); changed();
    say(`Adding ${sym} to RIF…`, true);
    let r;
    try { r = await api.page.invoke("rif:add", sym); } catch (e) { r = { ok: false, error: String(e.message || e) }; }
    S.busy.delete(sym);
    if (r?.ok) S.tickers.add(sym);
    say(r?.ok ? `Added ${sym} to RIF` : `RIF: ${r?.error || "couldn't add " + sym}`, !!r?.ok);
    changed();
  }
  // capture phase: the click must not also select the row or open the chart under it
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-rif]");
    if (b) { e.stopPropagation(); e.preventDefault(); add(b.dataset.rif); return; }
    if (e.target.closest?.(".rif-in")) { e.stopPropagation(); return; }
    const a = e.target.closest?.("[data-rifact]");
    if (a?.dataset.rifact === "reset") { e.stopPropagation(); api.page.invoke("rif:setPath", "").then(apply); }
  }, true);
  document.addEventListener("submit", (e) => {
    const f = e.target.closest?.("[data-rifform]"); if (!f) return;
    e.stopPropagation(); e.preventDefault();
    api.page.invoke("rif:setPath", f.path.value).then(apply);
  }, true);

  const when = (t) => (t ? new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never");
  /** The small RIF block in Settings. */
  function settingsHtml() {
    if (!S.enabled) return "";
    return `<section><h3>RIF</h3>
      <p class="wset-state">Connected · ${S.tickers.size} ticker${S.tickers.size === 1 ? "" : "s"} in RIF</p>
      <form class="wset-row" data-rifform><input name="path" value="${esc(S.isDefault ? "" : S.path)}" placeholder="${esc(S.path)}" aria-label="Path to the moat command" spellcheck="false" autocomplete="off"><button type="submit">Save</button>${S.isDefault ? "" : `<button type="button" class="ghost" data-rifact="reset">Use default</button>`}</form>
      <p class="wset-note">Daily refresh after 16:30 New York on weekdays: ${S.refreshing ? "running now…" : `last run ${esc(when(S.lastRefreshAt))}`}${S.lastError ? ` · last error: ${esc(S.lastError)}` : ""}.
      Signals checked ${esc(when(S.lastPollAt))}${S.lastPollError ? ` · ${esc(S.lastPollError)}` : ""}.</p></section>`;
  }

  window.TkRif = { enabled: () => S.enabled, button, settingsHtml, state: () => S };
  if (!api?.page) return;
  api.page.on("rif:update", apply);
  api.page.on("rif:open", (sym) => window.WireCompanyPage?.open(sym));
  api.page.invoke("rif:get").then(apply).catch(() => {});
})();
