const test = require("node:test");
const assert = require("node:assert");
const R = require("../src/rif");

const row = (o = {}) => ({ id: 1, ticker: "MA", date: "2026-12-08", signal: "BUY", metric: "pe", multiple: 24.12, percentile: 14, zscore: -1, price: 400, detail: "pe 24.1x at 14th pct", ...o });

test("signals parse: tolerates noise, drops malformed rows, rejects non-arrays", () => {
  const out = R.parseSignals("WARNING: SEC_USER_AGENT is not set\n" + JSON.stringify([row(), { ticker: "X" }, null, row({ ticker: "-bad" }), row({ date: "soon" }), row({ ticker: "v", signal: "TARGET_HIT", multiple: null })]) + "\n");
  assert.deepStrictEqual(out.map((s) => s.key), ["MA|2026-12-08|BUY", "V|2026-12-08|TARGET_HIT"]);
  assert.strictEqual(out[1].multiple, null);
  assert.deepStrictEqual(R.parseSignals("[]"), []);
  assert.strictEqual(R.parseSignals(""), null);
  assert.strictEqual(R.parseSignals("Traceback (most recent call last)"), null);
  assert.strictEqual(R.parseSignals('{"a":1}'), null);
  assert.strictEqual(R.parseSignals("[{broken"), null);
});

test("tickers parse", () => {
  assert.deepStrictEqual(R.parseTickers('[{"ticker":"ma","name":"x","status":"owned"},{"nope":1}]'), [{ sym: "MA", status: "owned" }]);
  assert.strictEqual(R.parseTickers("oops"), null);
});

test("first run seeds everything as seen and announces nothing; later runs announce only new keys", () => {
  const a = R.parseSignals(JSON.stringify([row(), row({ ticker: "V" })]));
  const first = R.diffSignals(a, null);
  assert.ok(first.first);
  assert.deepStrictEqual(first.fresh, []);
  assert.strictEqual(first.seen.length, 2);
  const again = R.diffSignals(a, first.seen);
  assert.deepStrictEqual(again.fresh, []);
  // RIF re-inserts a day's signals with new ids on every `moat check`: not new
  const reinserted = R.parseSignals(JSON.stringify([row({ id: 99 }), row({ ticker: "V", id: 100 })]));
  assert.deepStrictEqual(R.diffSignals(reinserted, first.seen).fresh, []);
  const b = R.parseSignals(JSON.stringify([row(), row({ ticker: "GE", signal: "DERATING" })]));
  const d = R.diffSignals(b, first.seen);
  assert.deepStrictEqual(d.fresh.map((s) => s.sym), ["GE"]);
  assert.ok(d.seen.includes("GE|2026-12-08|DERATING") && !d.first);
});

test("a signal that repeats day after day is announced once; it alerts again after a week's gap", () => {
  const seen = R.diffSignals([], null).seen;
  const d1 = R.diffSignals(R.parseSignals(JSON.stringify([row({ date: "2026-12-07" })])), seen);
  assert.deepStrictEqual(d1.fresh.map((s) => s.date), ["2026-12-07"]);
  const d2 = R.diffSignals(R.parseSignals(JSON.stringify([row({ date: "2026-12-07" }), row({ date: "2026-12-08" })])), d1.seen);
  assert.deepStrictEqual(d2.fresh, []);
  // a different kind for the same ticker is still news
  const d3 = R.diffSignals(R.parseSignals(JSON.stringify([row({ date: "2026-12-08", signal: "TARGET_HIT" })])), d2.seen);
  assert.deepStrictEqual(d3.fresh.map((s) => s.signal), ["TARGET_HIT"]);
  // back after more than a week without it: news again
  const d4 = R.diffSignals(R.parseSignals(JSON.stringify([row({ date: "2026-12-17" })])), d3.seen);
  assert.deepStrictEqual(d4.fresh.map((s) => s.date), ["2026-12-17"]);
  // two days of a new run arriving in one poll: one alert
  const d5 = R.diffSignals(R.parseSignals(JSON.stringify([row({ ticker: "V", date: "2026-12-09" }), row({ ticker: "V", date: "2026-12-08" })])), d4.seen);
  assert.deepStrictEqual(d5.fresh.map((s) => s.date), ["2026-12-08"]);
});

test("an empty first poll still counts as seeded; the seen list is capped, newest kept", () => {
  assert.strictEqual(R.diffSignals([], null).seen.length, 0);
  assert.ok(Array.isArray(R.diffSignals([], null).seen));
  const many = Array.from({ length: R.SEEN_MAX + 50 }, (_, i) => ({ key: `K${i}|2026-01-01|BUY` }));
  const d = R.diffSignals(many, []);
  assert.strictEqual(d.seen.length, R.SEEN_MAX);
  assert.strictEqual(d.seen[d.seen.length - 1], `K${R.SEEN_MAX + 49}|2026-01-01|BUY`);
});

test("notification text", () => {
  const [s] = R.parseSignals(JSON.stringify([row()]));
  assert.deepStrictEqual(R.signalText(s), { title: "RIF BUY: MA", body: "pe 24.1x at 14th pct" });
  const [t] = R.parseSignals(JSON.stringify([row({ signal: "TARGET_HIT", detail: "buy_below 100.00 hit at 99.00", multiple: 12, percentile: 30, metric: "pe" })]));
  const x = R.signalText(t);
  assert.strictEqual(x.title, "RIF TARGET HIT: MA");
  assert.strictEqual(x.body, "buy_below 100.00 hit at 99.00 · pe 12.0x · 30th percentile");
});

// 2026-12-10 is a Thursday. December: New York is UTC-5.
const ny = (iso) => Date.parse(iso);
test("daily refresh: weekday, 16:30 New York or later, once per New York date", () => {
  assert.strictEqual(R.refreshDue(ny("2026-12-10T21:29:00Z"), ""), false); // 16:29
  assert.strictEqual(R.refreshDue(ny("2026-12-10T21:30:00Z"), ""), true);  // 16:30
  assert.strictEqual(R.refreshDue(ny("2026-12-10T21:30:00Z"), "2026-12-10"), false);
  assert.strictEqual(R.refreshDue(ny("2026-12-11T01:00:00Z"), "2026-12-10"), false); // 20:00 NY Thursday, done
  assert.strictEqual(R.refreshDue(ny("2026-12-11T15:00:00Z"), "2026-12-10"), false); // Friday 10:00 NY: too early
  assert.strictEqual(R.refreshDue(ny("2026-12-11T22:00:00Z"), "2026-12-10"), true);  // Friday 17:00
  assert.strictEqual(R.refreshDue(ny("2026-12-12T22:00:00Z"), "2026-12-11"), false); // Saturday
  assert.strictEqual(R.refreshDue(ny("2026-12-13T22:00:00Z"), "2026-12-11"), false); // Sunday
  assert.strictEqual(R.refreshDue(ny("2026-12-14T22:00:00Z"), "2026-12-11"), true);  // Monday
});

test("daily refresh: summer time shifts the UTC hour; a failure waits an hour", () => {
  assert.strictEqual(R.refreshDue(ny("2026-07-09T20:29:00Z"), ""), false); // 16:29 EDT
  assert.strictEqual(R.refreshDue(ny("2026-07-09T20:30:00Z"), ""), true);
  const now = ny("2026-12-10T22:00:00Z");
  assert.strictEqual(R.refreshDue(now, "", now - 30 * 60e3), false);
  assert.strictEqual(R.refreshDue(now, "", now - 61 * 60e3), true);
});

test("since date, symbols, paths", () => {
  assert.strictEqual(R.sinceDate(ny("2026-12-10T12:00:00Z")), "2026-12-03");
  assert.strictEqual(R.rifSymbol(" ma "), "MA");
  assert.strictEqual(R.rifSymbol("BRK-B"), "BRK-B");
  assert.strictEqual(R.rifSymbol("SAF.PA"), "SAF.PA");
  for (const bad of ["^GSPC", "ES=F", "--status", "-X", "", null, "A B", "A".repeat(16)]) assert.strictEqual(R.rifSymbol(bad), null, String(bad));
  assert.strictEqual(R.resolvePath("", "/h"), "/h/code/rif/.venv/bin/moat");
  assert.strictEqual(R.resolvePath(" ~/x/moat ", "/h"), "/h/x/moat");
  assert.strictEqual(R.resolvePath(5, "/h"), "/h/code/rif/.venv/bin/moat");
  assert.strictEqual(R.projectDir("/h/code/rif/.venv/bin/moat"), "/h/code/rif");
  assert.strictEqual(R.projectDir("/usr/local/bin/moat"), "/usr/local/bin");
});

test("child environment: PATH for GUI launches, SEC user agent precedence", () => {
  const m = "/h/code/rif/.venv/bin/moat";
  const a = R.buildEnv({ PATH: "/bin" }, "me@x.org", m);
  assert.ok(a.PATH.startsWith("/h/code/rif/.venv/bin:") && a.PATH.includes("/opt/homebrew/bin"));
  assert.strictEqual(a.PATH.split(":").filter((p) => p === "/bin").length, 1);
  assert.strictEqual(a.SEC_USER_AGENT, "Tickerkite me@x.org");
  assert.strictEqual(R.buildEnv({ SEC_USER_AGENT: "Me me@y.org" }, "me@x.org", m).SEC_USER_AGENT, "Me me@y.org");
  assert.strictEqual(R.buildEnv({}, "", m).SEC_USER_AGENT, undefined);
});

test("error line: one short line, RIF's own message preferred", () => {
  assert.strictEqual(R.errorLine(new Error("x"), "Found in list\n", "Error: could not add ZZZ: Unknown ticker\n"), "could not add ZZZ: Unknown ticker");
  assert.strictEqual(R.errorLine(new Error("boom\nmore"), "", ""), "boom");
  assert.match(R.errorLine({ killed: true }, "", ""), /too long/);
});
