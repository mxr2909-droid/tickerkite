// RIF bridge: a local-only link to the owner's RIF research app (the `moat` command line tool).
// Inert unless the moat binary exists (default ~/code/rif/.venv/bin/moat, or the `rifPath` pref): no IPC data,
// no timers, no UI. Everything goes through child_process.execFile (no shell, argument arrays); Tickerkite never
// reads RIF's database (Electron's Node can't load node:sqlite anyway).
//   - "→ RIF" sends a ticker to RIF's watchlist (`moat add SYM --status watchlist`, without --pull: the daily
//     refresh below fetches its data, so adding returns in a few seconds).
//   - polls `moat signals --json --since <7 days ago>` at launch and hourly; new signals become notifications.
//   - once per weekday after 16:30 New York time: `moat refresh` then `moat check` in the background.
// Pure helpers are exported for test/rif.test.js; register(ctx) wires them into the app.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const STATE_FILE = "rif.json";
const SEEN_MAX = 2000;
const SINCE_DAYS = 7;
const RUN_DAYS = 7; // a signal that repeats within this many days is the same run, not a new alert
const MAX_NOTES = 5;
const POLL_MS = 60 * 60 * 1000;
const TICK_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const REFRESH_TIMEOUT = 30 * 60 * 1000;
const KINDS = "BUY,TARGET_HIT,DERATING,OPPORTUNITY";
const TZ = "America/New_York";
const REFRESH_AFTER = 16 * 60 + 30; // minutes after midnight New York time

const defaultPath = (home = os.homedir()) => path.join(home, "code", "rif", ".venv", "bin", "moat");

/** The moat binary to use: the pref when it is a non-empty string, else the default. Never throws. */
function resolvePath(pref, home) {
  const p = typeof pref === "string" ? pref.trim() : "";
  return p ? p.replace(/^~(?=\/|$)/, home || os.homedir()) : defaultPath(home);
}

/** Tickerkite symbols are Yahoo style; RIF takes the same. Indices (^), futures (=F) and odd input are not sent. */
function rifSymbol(s) {
  const t = String(s || "").trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(t) ? t : null;
}

/** First JSON array/object in a command's output, tolerating warning lines before or after it. */
function parseJSONOutput(text) {
  const s = String(text || "");
  for (const [open, close] of [["[", "]"], ["{", "}"]]) {
    for (let a = s.indexOf(open); a >= 0; a = s.indexOf(open, a + 1)) {
      const b = s.lastIndexOf(close);
      if (b <= a) break;
      try { return JSON.parse(s.slice(a, b + 1)); } catch { /* try the next candidate */ }
    }
  }
  return null;
}

const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);

/** `moat signals --json` output -> clean rows. Anything malformed is dropped; non-array input gives null. */
function parseSignals(text) {
  const raw = parseJSONOutput(text);
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const sym = rifSymbol(r.ticker);
    if (!sym || typeof r.signal !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(String(r.date || ""))) continue;
    out.push({
      key: `${sym}|${String(r.date).slice(0, 10)}|${r.signal}`, id: num(r.id), sym, date: String(r.date).slice(0, 10), signal: r.signal,
      metric: typeof r.metric === "string" ? r.metric : "", multiple: num(r.multiple), percentile: num(r.percentile),
      price: num(r.price), detail: typeof r.detail === "string" ? r.detail : ""
    });
  }
  return out;
}

/** `moat tickers --json` output -> [{sym, status}] or null. */
function parseTickers(text) {
  const raw = parseJSONOutput(text);
  if (!Array.isArray(raw)) return null;
  return raw.map((r) => ({ sym: String(r?.ticker || "").toUpperCase(), status: String(r?.status || "") })).filter((r) => r.sym);
}

/**
 * Which signals are new. `seen` is the saved list of keys, or null on the very first run: then everything
 * currently stored is marked seen and nothing is announced. A signal's key is ticker|date|kind, not RIF's row id,
 * because RIF re-inserts a day's signals (new ids) every time `moat check` runs.
 */
function diffSignals(signals, seen) {
  // Oldest first, so an earlier day in the same poll counts as "already running" for a later one.
  const list = (Array.isArray(signals) ? signals : []).slice().sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  const had = Array.isArray(seen);
  const known = new Set(had ? seen : []);
  // A signal that keeps firing (a stock stays at BUY for days gets a new row each day) is announced once:
  // a new key is only news if the same ticker and kind wasn't seen in the RUN_DAYS before it.
  const lastSeen = new Map(); // "SYM|KIND" -> latest date seen
  const note = (key) => {
    const [sym, date, kind] = String(key).split("|");
    const k = `${sym}|${kind}`;
    if (date && !(lastSeen.get(k) >= date)) lastSeen.set(k, date);
  };
  for (const k of known) note(k);
  const fresh = [];
  for (const s of list) {
    if (known.has(s.key)) continue;
    const prev = lastSeen.get(`${s.sym}|${s.signal}`);
    const running = prev && Date.parse(s.date) - Date.parse(prev) <= RUN_DAYS * 864e5;
    known.add(s.key);
    note(s.key);
    if (had && !running) fresh.push(s);
  }
  return { fresh, seen: [...known].slice(-SEEN_MAX), first: !had };
}

/** Notification title and body for a signal. */
function signalText(s) {
  const title = `RIF ${String(s.signal).replace(/_/g, " ")}: ${s.sym}`;
  const bits = [];
  if (s.detail) bits.push(s.detail);
  const mult = s.multiple != null ? `${s.multiple.toFixed(1)}x` : "";
  if (mult && !s.detail.includes(mult)) bits.push(`${s.metric ? s.metric + " " : ""}${mult}`);
  if (s.percentile != null && !/pct|percentile/.test(s.detail)) bits.push(`${Math.round(s.percentile)}th percentile`);
  return { title, body: bits.join(" · ") };
}

const pad = (n) => String(n).padStart(2, "0");

/** Date and time parts in New York for a timestamp. */
function nyParts(ms) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: p.weekday, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/**
 * Is the daily refresh due? Weekdays, 16:30 New York or later, not yet done for that New York date.
 * After a failed attempt it waits an hour before trying again (`lastFailAt`, ms).
 */
function refreshDue(nowMs, lastDate, lastFailAt = 0) {
  const t = nyParts(nowMs);
  if (t.weekday === "Sat" || t.weekday === "Sun" || t.minutes < REFRESH_AFTER) return false;
  if (lastDate === t.date) return false;
  if (lastFailAt && nowMs - lastFailAt < RETRY_MS) return false;
  return true;
}

/** YYYY-MM-DD, `days` ago (UTC calendar day is fine: RIF dates are New York trading days and the window is generous). */
function sinceDate(nowMs, days = SINCE_DAYS) {
  const d = new Date(nowMs - days * 864e5);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Environment for the child process: a sane PATH for a GUI-launched app, and the SEC User-Agent. */
function buildEnv(env, secContact, moatPath) {
  const e = { ...env };
  const dirs = [path.dirname(moatPath), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  e.PATH = [...new Set([...dirs, ...String(env.PATH || "").split(":")].filter(Boolean))].join(":");
  if (!e.SEC_USER_AGENT) {
    const c = String(secContact || "").trim();
    if (c) e.SEC_USER_AGENT = `Tickerkite ${c}`;
  }
  return e;
}

/** Project folder for a `<project>/.venv/bin/moat` path (so RIF's relative data folder resolves), else the binary's folder. */
function projectDir(moatPath) {
  const bin = path.dirname(moatPath);
  return path.basename(path.dirname(bin)) === ".venv" ? path.dirname(path.dirname(bin)) : bin;
}

/** One short line of text from a failed command, for a toast or the Settings page. */
function errorLine(err, stdout, stderr) {
  const lines = (s) => String(s || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const all = [...lines(stderr), ...lines(stdout)];
  const hit = all.find((l) => /^error\b/i.test(l)) || [...lines(stderr)].pop() || [...lines(stdout)].pop();
  if (hit) return hit.replace(/^error:\s*/i, "").slice(0, 200);
  if (err?.killed) return "RIF took too long and was stopped.";
  return String(err?.message || "RIF failed.").split("\n")[0].slice(0, 200);
}

function register(ctx) {
  const { ipcMain, readJSON, writeJSON, send } = ctx;
  const saved = readJSON(STATE_FILE, null);
  const st = {
    seen: Array.isArray(saved?.seen) ? saved.seen.filter((x) => typeof x === "string").slice(-SEEN_MAX) : null,
    lastRefreshDate: typeof saved?.lastRefreshDate === "string" ? saved.lastRefreshDate : "",
    lastRefreshAt: Number(saved?.lastRefreshAt) || 0,
    lastFailAt: Number(saved?.lastFailAt) || 0,
    lastError: typeof saved?.lastError === "string" ? saved.lastError : "",
    lastPollAt: 0, lastPollError: ""
  };
  let tickers = new Map(); // SYM -> status
  let refreshing = false, polling = false, timers = [];
  const persist = () => { try { writeJSON(STATE_FILE, { seen: st.seen, lastRefreshDate: st.lastRefreshDate, lastRefreshAt: st.lastRefreshAt, lastFailAt: st.lastFailAt, lastError: st.lastError }); } catch { /* quiet */ } };

  const moat = () => resolvePath(ctx.prefs().rifPath);
  const enabled = () => { try { fs.accessSync(moat(), fs.constants.X_OK); return fs.statSync(moat()).isFile(); } catch { return false; } };

  const snapshot = () => ({
    enabled: enabled(), path: moat(), isDefault: !(typeof ctx.prefs().rifPath === "string" && ctx.prefs().rifPath.trim()),
    tickers: [...tickers.keys()], refreshing, lastRefreshAt: st.lastRefreshAt, lastRefreshDate: st.lastRefreshDate,
    lastError: st.lastError, lastPollAt: st.lastPollAt, lastPollError: st.lastPollError
  });
  const push = () => send("rif:update", snapshot());

  function run(args, timeout) {
    return new Promise((resolve) => {
      const bin = moat();
      execFile(bin, args, { cwd: fs.existsSync(projectDir(bin)) ? projectDir(bin) : undefined, env: buildEnv(process.env, ctx.prefs().secContact, bin), timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
        (err, stdout, stderr) => resolve({ ok: !err, err, stdout: String(stdout || ""), stderr: String(stderr || "") }));
    });
  }

  async function loadTickers() {
    if (!enabled()) return;
    const r = await run(["tickers", "--json"], 30e3);
    const list = r.ok ? parseTickers(r.stdout) : null;
    if (list) { tickers = new Map(list.map((t) => [t.sym, t.status])); push(); }
  }

  function notify(title, body, sym) {
    if (!ctx.Notification?.isSupported?.()) return;
    const n = new ctx.Notification({ title, body, silent: false, tk: { kind: "rif", sym } });
    n.on("click", () => { ctx.showPage?.("company"); setTimeout(() => send("rif:open", sym), 300); });
    n.show();
  }

  async function poll() {
    if (!enabled() || polling) return;
    polling = true;
    try {
      const r = await run(["signals", "--json", "--since", sinceDate(Date.now()), "--kinds", KINDS], 60e3);
      const list = r.ok ? parseSignals(r.stdout) : null;
      st.lastPollAt = Date.now();
      if (!list) { st.lastPollError = r.ok ? "RIF gave an unreadable answer." : errorLine(r.err, r.stdout, r.stderr); push(); return; }
      st.lastPollError = "";
      const d = diffSignals(list, st.seen);
      st.seen = d.seen;
      persist();
      const alertsOn = ctx.prefs().alerts !== false && !ctx.license?.()?.locked;
      if (alertsOn && !d.first) {
        const shown = d.fresh.length > MAX_NOTES ? d.fresh.slice(0, MAX_NOTES - 1) : d.fresh;
        for (const s of shown) { const t = signalText(s); notify(t.title, t.body, s.sym); }
        if (d.fresh.length > shown.length) {
          const rest = d.fresh.slice(shown.length);
          notify(`and ${rest.length} more RIF signals`, rest.slice(0, 4).map((s) => `${s.signal} ${s.sym}`).join(", "), rest[0].sym);
        }
      }
      await loadTickers();
      push();
    } finally { polling = false; }
  }

  async function dailyRefresh() {
    if (!enabled() || refreshing || !refreshDue(Date.now(), st.lastRefreshDate, st.lastFailAt)) return;
    refreshing = true; push();
    const today = nyParts(Date.now()).date;
    try {
      const a = await run(["refresh"], REFRESH_TIMEOUT);
      const b = a.ok ? await run(["check"], REFRESH_TIMEOUT) : a;
      if (a.ok && b.ok) { st.lastRefreshDate = today; st.lastRefreshAt = Date.now(); st.lastFailAt = 0; st.lastError = ""; }
      else { st.lastFailAt = Date.now(); st.lastError = `${a.ok ? "check" : "refresh"}: ${errorLine(b.err, b.stdout, b.stderr)}`; }
    } catch (e) { st.lastFailAt = Date.now(); st.lastError = String(e.message || e).slice(0, 200); }
    refreshing = false; persist(); push();
    await poll();
  }

  ipcMain.handle("rif:get", () => snapshot());
  ipcMain.handle("rif:add", async (_e, raw) => {
    const sym = rifSymbol(raw);
    if (!enabled()) return { ok: false, error: "RIF isn't available." };
    if (!sym) return { ok: false, error: `${String(raw || "").slice(0, 20)} can't be sent to RIF (stocks only).` };
    if (tickers.has(sym)) return { ok: true, sym, already: true };
    const r = await run(["add", sym, "--status", "watchlist"], 120e3);
    if (!r.ok) return { ok: false, error: errorLine(r.err, r.stdout, r.stderr) };
    tickers.set(sym, "watchlist");
    push();
    loadTickers();
    return { ok: true, sym };
  });
  ipcMain.handle("rif:setPath", (_e, raw) => {
    const p = String(raw || "").trim().slice(0, 500);
    if (p) ctx.prefs().rifPath = p; else delete ctx.prefs().rifPath;
    ctx.savePrefs();
    tickers = new Map();
    if (enabled()) { poll(); } else push();
    return snapshot();
  });

  const start = () => {
    if (!enabled()) return;
    setTimeout(() => poll(), 8000);
    setTimeout(() => dailyRefresh(), 20000);
  };
  timers.push(setInterval(() => poll(), POLL_MS), setInterval(() => dailyRefresh(), TICK_MS));
  for (const t of timers) t.unref?.();
  start();
  return { snapshot, poll, dailyRefresh, enabled };
}

module.exports = {
  register, defaultPath, resolvePath, rifSymbol, parseJSONOutput, parseSignals, parseTickers, diffSignals, signalText,
  nyParts, refreshDue, sinceDate, buildEnv, projectDir, errorLine, SEEN_MAX
};
