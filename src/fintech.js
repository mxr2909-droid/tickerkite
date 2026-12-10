// Fintech: the Sectors page's Fintech deep dive. Everything moved to src/sectors.js (one module for every sector);
// this file keeps the old exports, with Fintech's list (src/fintech-universe.js) filled in, for anything that still
// imports it. The "fintech:" IPC channels are registered by src/sectors.js.
const S = require("./sectors");
const U = require("./fintech-universe");

const syms = () => U.symbols();
module.exports = {
  register() {}, // src/sectors.js registers fintech:get and fintech:refresh
  capsFromScreener: S.capsFromScreener, alignHistory: S.alignHistory, mergeRecent: S.mergeRecent, keepFrom: S.keepFrom, sig: S.sig, isoOf: S.isoOf, numOf: S.numOf,
  snapshot: (C, status = {}) => S.snapshot(C, status, S.FINTECH),
  loadCaps: (list = U.COMPANIES.map((c) => c.sym)) => S.loadCaps(list, "fintech"),
  loadHistory: (onProgress, now) => S.loadHistory(syms(), onProgress, now),
  loadRecent: (store, now) => S.loadRecent(store, syms(), now)
};
