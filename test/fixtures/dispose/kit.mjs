/**
 * Shared kit of test/147 and test/148 (dispose redesign "dead at entry", 1.6.2): the engine under test, its staged copies, small helpers.
 *
 *   K    the engine file as it is. LS_ENGINE=<absolute Signal.js> (Watch.js beside it) runs both files on another build: an older engine
 *        or a mutant. The override is printed, and only then may a staged edit miss its anchor (an old engine has no such text).
 *   low  the same text with the R-7 limit 500000 lowered to 5000 (LOW_LIMIT): limit rows end in milliseconds.
 *   KP   the same text with a RangeError planted at the entry of seven teardown functions, at teardown's main loop, at disposeStale's
 *        entry, and in tryLeafDispose right after its shape test (a leaf only, nothing written yet): site leafTop when no teardown is
 *        open (tdWalks 0: the call from disposeGuarded), leafChild inside a walk (the call from cascadeLoop). On 51f142ea (LS_ENGINE) the
 *        two leaf sites are the entries of leafDispose / leafDisposeChild. PLANT_SITES lists them all; ROW_SITES (the leaf sites, reached
 *        only with no mutation hook, and disposeStale, reached only by a stale handle while a cut teardown waits) have rows of their own.
 *        plant(site, k, fn) arms the k-th pass. This is where a real stack overflow lands.
 * Anchors ignore whitespace, so a re-indented engine still matches; every one must be found the exact number of times, or the load fails.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const OVERRIDE = process.env.LS_ENGINE || "";
export const ENGINE_PATH = OVERRIDE || fileURLToPath(new URL("../../../Signal.js", import.meta.url));
if (OVERRIDE) console.log("# engine under test (LS_ENGINE): " + ENGINE_PATH);
export const TEXT = readFileSync(ENGINE_PATH, "utf8");
export const K = await import(pathToFileURL(ENGINE_PATH).href);

// ---- text edits ----------------------------------------------------------------------------------------------------------------------------
const anchor = (from) => new RegExp(from.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g");
export function rep(text, from, to, n = 1) {
    const found = (text.match(anchor(from)) ?? []).length;
    assert.equal(found, n, "anchor matched " + found + " times (want " + n + "): " + from.slice(0, 90));
    return text.replace(anchor(from), () => to);
}
let instance = 0;
// a module instance of its own (the unique last line), without Watch.js
export const load = (text) => import("data:text/javascript;base64," +
    Buffer.from(rep(text, 'export {watch, when, whenAsync} from "./Watch.js";', "") + "\n// instance " + ++instance, "utf8").toString("base64"));
// only an engine given by LS_ENGINE may lack an anchor: the copy then keeps the old text, and says so
function staged(text, what, from, to, n) {
    try { return rep(text, from, to, n); } catch (e) {
        if (!OVERRIDE) throw e;
        console.log("# LS_ENGINE: not staged (" + what + "): " + e.message.split("\n")[0]);
        return null;
    }
}

// ---- the limit ------------------------------------------------------------------------------------------------------------------------------
export const REAL_LIMIT = 500000, LOW_LIMIT = 5000;
export const POOL_LEN = TEXT.includes("nodePoolLen") ? "nodePoolLen" : "nodePool.length";   // 1.6.3: segments, a counter
export const CHARGE = "tdBudget = 500000 + " + POOL_LEN + ";", SECOND_STEP = "tdBudget + 500000 - ((nodeSeq - tdSeq) | 0)";
// CHARGE sites: disposeNode, cascadeOwned, resetRounds (3). 51f142ea's leafDispose prologue was a 4th (LS_ENGINE on it: 4); tryLeafDispose has none
export const CHARGES = /\bfunction leafDispose\(/.test(TEXT) ? 4 : 3;
export function lowered(text) {
    const a = staged(text, "limit", CHARGE, "tdBudget = 5000 + " + POOL_LEN + ";", CHARGES);
    return a === null ? text : staged(a, "second step", SECOND_STEP, "tdBudget + 5000 - ((nodeSeq - tdSeq) | 0)", 2) ?? a;
}

// ---- planted overflows ----------------------------------------------------------------------------------------------------------------------
const PLANTS = {
    repairCursor: "function repairCursor(sLink, nDep) {",
    runDyingCleanup: "function runDyingCleanup(node, errs) {",
    dropLifecycleHooks: "function dropLifecycleHooks(node) {",
    enterDeath: "function enterDeath(node) {",
    teardown: "function teardown(n, errs) {",
    cascadeOwned: "function cascadeOwned(node) {",
    finishDying: "function finishDying(errs) {",
    walkLoop: "for (;;) { if (n.flags !== 256",
    disposeStale: "function disposeStale(node) {"
};
// the leaf sites: tryLeafDispose (one body for both callers) after its shape test, the caller told apart by tdWalks; 51f142ea: two entries
const T_LEAF = /\bfunction tryLeafDispose\(/.test(TEXT), LEAF_HOOK = "(node.headDep === node.tailDep || node.headDep.nextDep === node.tailDep))) return false;";
const OLD_LEAF = { leafTop: "function leafDispose(node) {", leafChild: "function leafDisposeChild(node) {" };
// the leaf sites run only when no mutation hook is set (overflow.mjs's build() sets one), disposeStale only for a stale handle while a cut
// teardown waits: test/148 has own rows for them
export const ROW_SITES = ["leafTop", "leafChild", "disposeStale"];
export const PLANT_SITES = [...Object.keys(PLANTS), ...Object.keys(OLD_LEAF)];
const FI = globalThis.__lsPlant = { site: "", left: 0, all: false, hits: 0, missing: [] };
FI.at = (site) => {
    if (FI.site !== site || (FI.left-- !== 0 && !FI.all)) return;
    if (++FI.hits > 50) { FI.site = ""; throw new Error("LOOP"); }   // a persisting overflow must not be retried for ever
    throw new RangeError("Maximum call stack size exceeded");
};
let planted = TEXT;
for (const [site, from] of Object.entries(PLANTS)) {
    const brace = from.indexOf("{") + 1;
    const t = staged(planted, "plant " + site, from, from.slice(0, brace) + ' globalThis.__lsPlant.at("' + site + '");' + from.slice(brace), 1);
    if (t === null) FI.missing.push(site); else planted = t;
}
if (T_LEAF) {
    const t = staged(planted, "plant leafTop / leafChild", LEAF_HOOK, LEAF_HOOK + ' globalThis.__lsPlant.at(tdWalks === 0 ? "leafTop" : "leafChild");', 1);
    if (t === null) FI.missing.push("leafTop", "leafChild"); else planted = t;
} else for (const [site, from] of Object.entries(OLD_LEAF)) {
    const t = staged(planted, "plant " + site, from, from + ' globalThis.__lsPlant.at("' + site + '");', 1);
    if (t === null) FI.missing.push(site); else planted = t;
}
export const KP = await load(planted);
export function arm(site, k, all = false) {
    Object.assign(FI, { site: "", left: k, all, hits: 0 });   // first: a refused plant must not leave the hits of the row before
    assert.ok(PLANT_SITES.includes(site) && !FI.missing.includes(site), "site " + site + " is not planted in this engine");
    FI.site = site;
}
export const disarm = () => { FI.site = ""; return FI.hits; };
// runs fn with the k-th pass (from 0) of the site overflowing, or with every pass; returns [result, number of throws]
export function plant(site, k, fn, all = false) {
    arm(site, k, all);
    let v;
    try { v = fn(); } finally { disarm(); }
    return [v, FI.hits];
}

// ---- helpers --------------------------------------------------------------------------------------------------------------------------------
// the text of an error: the message without its last "(...)"; an AggregateError lists its errors, "+cause" when one is set. A disposal that
// recurses until the stack overflows can throw lists nested hundreds to thousands deep: below EM_DEPTH lists the text is "AGG[...]", or em
// itself can overflow.
export const EM_DEPTH = 100;
export const em = (e, depth = 0) => {
    if (!(e && e.errors)) return String(e && e.message || e).replace(/\(.*\)/, "").trim().slice(0, 60);
    if (depth === EM_DEPTH) return "AGG[...]";
    const list = e.errors.length > 8 ? e.errors.length + "x" + em(e.errors[0], depth + 1) : e.errors.map((x) => em(x, depth + 1)).join(",");
    return "AGG[" + list + "]" + (e.cause ? "+cause" : "");
};
// "ok", "ok=<primitive result>" or "THROW <text>"
export const tr = (f) => {
    try {
        const v = f();
        return v === undefined || typeof v === "function" || typeof v === "object" ? "ok" : "ok=" + String(v);
    } catch (e) { return "THROW " + em(e); }
};
export const live = (r) => { const s = r.stats(); return s.activeNodes + "/" + s.activeLinks; };   // "nodes/links"
export const grow = (M, n = 1024, links = 4096) => M.createRegistry({ onCapacityExceeded: "grow", maxNodes: n, maxLinks: links });
export const CYCLE = "THROW CycleError: dispose did not settle";
export const OVERFLOW = "THROW Maximum call stack size exceeded";
// the internal record behind a handle or descriptor
export const PTR = (h) => h[Object.getOwnPropertySymbols(h).find((x) => h[x] !== null && typeof h[x] === "object")];
