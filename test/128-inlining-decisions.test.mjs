/**
 * XG (b241 plan, b244 batch B2): the TurboFan + Maglev inlining DECISION multiset of the engine against the frozen build (D-b240-3).
 *
 * Oracle: .handoff/b241/PLAN-XG.md TASKS 3-5 (orchestrator notes ON-1..4 bind). First census: .handoff/b241/xg/CENSUS.txt (b244 TASK 0, node v26.8.2,
 * untimed, 2 runs per build x cell, A/A 0 in 16 / 16) on fixtures/Signal-29731ff9.js (== git show 2d2785d:Signal.js; other tests still read it).
 * Re-cut (r1 B-P6, SPEC R-11, 2026-12-18, node v26.8.2, 2 identical XG_PRINT=1 runs): fixture F = fixtures/Signal-1ba7a831.js (== git show
 * 6caf507:Signal.js, the r1 engine) with its Watch re-export line stripped (the live 1ba7a831 staged with Watch.js beside vs F: lost 0, gained 0,
 * refusal diffs 0 in 4 / 4 cells). F vs 29731ff9: hot118/turbo +1 `read -> flushEffects [try]`; the other 3 cells' multisets are equal.
 * The b240 finding: 1.6.0 lost 4 TurboFan decisions + 1 Maglev decision vs 24ac539 (fixtures/Signal-da5ddb86.js), shipped per D-b240-3; r1
 * returned `read -> flushEffects [try]`, so F is 4 short of 24ac539. This file stops any FURTHER loss. A lost decision fails; a gain is REPORTED.
 *
 * Drivers: hot118 = fixtures/bytecode-budget/hot-driver.mjs (test/118), effect = fixtures/inlining-decisions/effect-driver.mjs (the freq-1.0 audit
 * effect driver b240 used), each staged beside ONE build as ./driver.mjs. Flags: --no-concurrent-recompilation --single-threaded (test/122),
 * NODE_OPTIONS stripped, NODE_V8_COVERAGE unset, SIGKILL at 300000 ms. One node child at a time.
 * Keys: TurboFan `inlinee -> host` (+ " [try]" for "(inside try-block)"); Maglev = the normalised `greedy inlining` / `== Inlining` line
 * (call-frequency lines dropped). Name filter = the b240 OURS regex verbatim. Refusal lines (TF "Cannot consider", Maglev "cannot inline") are REPORTED.
 * Engine under test: ../Signal.js, or the absolute path in env XG_SIGNAL (a build with Watch.js beside it is staged with it). XG_PRINT=1 prints the
 * fixture literals for a re-cut (only on a PIN_NODE bump or a ruled recovery unit: new fixture named commit + sha, live lane green first).
 * Pins apply only on PIN_KEY (v26.8.2, ci.yml PIN_NODE); any other node prints REPORTED and skips the assertion (house rule of test/118 / test/122).
 * rungc-163 B4 (2026-12-21): driver dispose = fixtures/inlining-decisions/dispose-driver.mjs (test/118's DISPOSE_DRIVER_SRC, loop raised 2000 -> 20000:
 * at 2000 TurboFan compiled no dispose-path host on the engine; plus q, a computed with its own cleanup, and o, an effect owning a computed, both
 * disposed per iteration so the top-level batch bracket is reached, ruling O-B4-1). Path counts on the engine (counters on a staged copy, 5
 * iterations, 51f142ea): x, w disposeGuarded -> leafDispose 5 each; y, z rung A (disposeNode, no bracket) 5 each; q, o the bracket 5 each; effect re-run
 * cascadeLoop -> leafDisposeChild 10, cascadeLoop -> teardown 5 (since rungc-split both leaf paths are tryLeafDispose). Cells dispose/turbo + dispose/maglev parse with their own name filter
 * (DISPOSE_NAMES) and compare the engine with B = fixtures/Signal-3c4f590e.js (the rungc-163 before build, Watch re-export line stripped), not with F.
 * Accepted losses vs B (DQ5): Maglev no longer inlines cascadeLoop (95 -> 158 B > Maglev max-size 100; ruling Q5); TurboFan loses 3 decisions
 * (ruling Q9; 6 on 51f142ea, .handoff/rungc-163/coder-B4/opt/SUMMARY.txt). TurboFan still inlines disposeGuarded + cascadeLoop. Keys re-measured
 * on f966411a (engine, rungc-split b3 B3) and 3c4f590e (B), node v26.8.2, untimed, 2 runs, A/A identical (.handoff/rungc-163/b3/coder-B3/t128-run{1,2}.tap);
 * first cut on 51f142ea (.handoff/rungc-163/coder-B4/measure-20k-O-B4-1.txt).
 * The pad control pads the ENGINE's disposeGuarded (279 -> 561 B; 328 -> 610 on 51f142ea) and must lose the engine's remaining disposeGuarded -> dispose.
 * Row labels: PIN = measured fixture value; GATE = live vs fixture; A/A = run-to-run identity; MUST-FAIL = a control that must miss; REPORTED = printed.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PIN_KEY = "v26.8.2";
const PINNED = process.version === PIN_KEY;
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const ENGINE_PATH = process.env.XG_SIGNAL || here("../Signal.js");
if (process.env.XG_SIGNAL) console.log("# engine under test (XG_SIGNAL): " + ENGINE_PATH);
const FIXTURE_PATH = here("./fixtures/Signal-1ba7a831.js"), HIST_PATH = here("./fixtures/Signal-da5ddb86.js");
const CI_PATH = here("../.github/workflows/ci.yml");
const DRV = { hot118: here("./fixtures/bytecode-budget/hot-driver.mjs"), effect: here("./fixtures/inlining-decisions/effect-driver.mjs"), dispose: here("./fixtures/inlining-decisions/dispose-driver.mjs") };
const CELLS = [["hot118", "turbo"], ["hot118", "maglev"], ["effect", "turbo"], ["effect", "maglev"]];
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
const FLAGS = ["--no-concurrent-recompilation", "--single-threaded"];
const TIER = { turbo: "--trace-turbo-inlining", maglev: "--trace-maglev-inlining" };
const SPAWN = { encoding: "utf8", timeout: 300000, killSignal: "SIGKILL", maxBuffer: 1 << 28, env: { ...process.env, NODE_OPTIONS: "", NODE_V8_COVERAGE: undefined } };
// The pad control: F with executeEffect padded past the 460 B TurboFan inline cap (single-match anchor).
const PAD = "        let xgPad = 0;\n" + "        xgPad = (xgPad + 1) | 0;\n".repeat(40);
const ANCHOR = "    function executeEffect(node) {\n        if ((node.flags & 8 /* FLAG_COMPUTING */) !== 0) throwEffectCycle();\n";
const PAD_LEN = 681, CAP = 460;
// Maglev already refuses executeEffect (399 >= max-size 100), so the pad changes no Maglev decision at the default cap. The flag value = F's
// executeEffect length (399): at --max-maglev-inlined-bytecode-size=399 F inlines executeEffect and P (681) does not (B-P6 probe: 398 gives
// 0 losses in both Maglev cells, 399 gives 4 in hot118 and 7 in effect; 29731ff9's value was 450 = its executeEffect length).
const MAGLEV_PAD_FLAG = "--max-maglev-inlined-bytecode-size=399";

// Census literals (B-P6 XG_PRINT=1 on F, node v26.8.2, 2 identical runs): the fixture's positive decisions per cell.
const PIN = {
    "hot118/turbo": {
        "(anon) -> batch [try]": 1, "(anon) -> executeEffect [try]": 1, "(anon) -> flushEffects [try]": 1, "batch -> step": 2,
        "effectTail -> executeEffect": 1, "effectTail -> flushEffects [try]": 1, "executeEffect -> flushEffects [try]": 1,
        "fireRecompute -> executeEffect [try]": 1, "fireRecompute -> flushEffects [try]": 1, "fireRecompute -> refreshComputed [try]": 1,
        "flushEffects -> read.set": 1, "markDownstream -> read.set": 1, "onCleanup -> (anon)": 2, "onCleanup -> executeEffect [try]": 2,
        "onCleanup -> flushEffects [try]": 2, "peekComputed -> step": 1, "pullMoved -> executeEffect": 1, "pullMoved -> flushEffects [try]": 1,
        "read -> (anon)": 3, "read -> executeEffect [try]": 1, "read -> flushEffects [try]": 1, "read -> step": 1, "rerunCleanupComputed -> refreshComputed": 1,
        "rerunCleanupComputed -> runCleanupC": 1, "runCleanup -> refreshComputed [try]": 1, "runCleanup -> rerunCleanupEffect [try]": 1,
        "runCleanup -> runCleanupC [try]": 1, "runCleanupC -> refreshComputed": 1, "runCleanupE -> executeEffect": 1,
        "runCleanupE -> flushEffects [try]": 1, "runOwnCleanup -> refreshComputed [try]": 1, "runOwnCleanup -> rerunCleanupEffect [try]": 1,
        "runOwnCleanup -> runCleanupC [try]": 1,
    },
    "hot118/maglev": {
        "== Inlining <SharedFunctionInfo batch>": 1, "== Inlining <SharedFunctionInfo onCleanup>": 5, "== Inlining <SharedFunctionInfo peekComputed>": 1,
        "== Inlining <SharedFunctionInfo pullComputed>": 1, "== Inlining <SharedFunctionInfo pullMoved>": 2, "== Inlining <SharedFunctionInfo runCleanup>": 2,
        "== Inlining <SharedFunctionInfo severTail>": 1, "greedy inlining {<SharedFunctionInfo batch>}: small function, skipping max-depth": 1,
        "greedy inlining {<SharedFunctionInfo onCleanup>}: small function, skipping max-depth": 2,
        "greedy inlining {<SharedFunctionInfo runCleanup>}: small function, skipping max-depth": 2,
    },
    "effect/turbo": {
        "(anon) -> flushEffects [try]": 1, "effectTail -> flushEffects [try]": 1, "executeEffect -> flushEffects [try]": 1,
        "fireRecompute -> flushEffects [try]": 1, "markDownstream -> drive": 1, "markDownstream -> read.set": 1, "read -> flushEffects [try]": 1,
        "read.set -> drive": 1, "runCleanupE -> flushEffects [try]": 1,
    },
    "effect/maglev": {
        "== Inlining <SharedFunctionInfo effectTail>": 1, "== Inlining <SharedFunctionInfo fireRecompute>": 1, "== Inlining <SharedFunctionInfo runCleanupE>": 1,
        "greedy inlining {<SharedFunctionInfo fireRecompute>}: small function, skipping max-depth": 1,
        "greedy inlining {<SharedFunctionInfo runCleanupE>}: small function, skipping max-depth": 1,
    },
};
const PIN_COUNT = { "hot118/turbo": 39, "hot118/maglev": 18, "effect/turbo": 9, "effect/maglev": 5 };
// b240 (inl-result.txt) re-measured: da5ddb86 (24ac539) -> F loses exactly these 4 of b240's 5 decisions (r1 returned read -> flushEffects [try]).
const HIST_LOSSES = {
    "hot118/turbo": ["-1 rerunCleanupEffect -> executeEffect", "-1 runCleanup -> executeEffect [try]", "-1 runOwnCleanup -> executeEffect [try]"],
    "hot118/maglev": [],
    "effect/turbo": [],
    "effect/maglev": ["-1 greedy inlining {<SharedFunctionInfo effectTail>}: small function, skipping max-depth"],
};

// OURS = the b240 inl-diff.mjs regex verbatim.
const OURS = /SharedFunctionInfo (read|read\.set|executeEffect|flushEffects|effectTail|refreshComputed|rerunCleanup\w+|firstRunCleanup\w+|runCleanup\w*|runOwnCleanup|fireRecompute|pullMoved|pullComputed|peekComputed|markDownstream\w*|batch|onCleanup|severStale|severTail|unpinOwn|fixCursor|computedRunTail|allocateLink|freeLink)>/;
// The same name list, written out: the filter row pins OURS.source to it (a name dropped from OURS fails; ENGINEDROP).
const OURS_NAMES = ["read", "read\\.set", "executeEffect", "flushEffects", "effectTail", "refreshComputed", "rerunCleanup\\w+", "firstRunCleanup\\w+", "runCleanup\\w*",
    "runOwnCleanup", "fireRecompute", "pullMoved", "pullComputed", "peekComputed", "markDownstream\\w*", "batch", "onCleanup", "severStale", "severTail", "unpinOwn",
    "fixCursor", "computedRunTail", "allocateLink", "freeLink"];
const nm = (s) => { const m = /<SharedFunctionInfo ?([^>]*)>/.exec(s); return m ? (m[1] || "(anon)") : "?"; };
const mnorm = (s) => s.replace(/0x[0-9a-f]+/gi, "").replace(/\{ /g, "{").replace(/\([0-9.]+\)/g, "(N)").replace(/size \(N\)/g, "size(N)").replace(/\s+/g, " ").trim();
const mrnorm = (s) => s.replace(/0x[0-9a-f]+/gi, "").replace(/\{ /g, "{").replace(/\s+/g, " ").trim();
function parse(tn, out) {
    const pos = [], ref = [];
    for (const l of out.split("\n")) {
        if (!OURS.test(l)) continue;
        let m;
        if (tn === "turbo") {
            if ((m = /^Inlining (.*?) into (.*?)( \(inside try-block\))?$/.exec(l))) pos.push(nm(m[1]) + " -> " + nm(m[2]) + (m[3] ? " [try]" : ""));
            else if ((m = /^Cannot consider (.*?) for inlining \(reason: (.*)\)/.exec(l))) ref.push(nm(m[1]) + " : " + m[2]);
        } else if (!/call frequency/.test(l)) {
            if (/^\s*(greedy inlining|== Inlining)/.test(l)) pos.push(mnorm(l));
            else if (/^\s*cannot inline/.test(l)) ref.push(mrnorm(l));
        }
    }
    return { pos, ref };
}
const ms = (a) => { const m = new Map(); for (const x of a) m.set(x, (m.get(x) || 0) + 1); return m; };
function diff(a, b) { const A = ms(a), B = ms(b), r = []; for (const k of [...new Set([...A.keys(), ...B.keys()])].sort()) { const d = (B.get(k) || 0) - (A.get(k) || 0); if (d) r.push((d > 0 ? "+" : "") + d + " " + k); } return r; }
const losses = (from, to) => diff(from, to).filter((x) => x.startsWith("-"));
const gains = (from, to) => diff(from, to).filter((x) => x.startsWith("+"));
const lit = (a) => Object.fromEntries([...ms(a)].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)));
const floorOk = (pos) => pos.length >= 1;

// rungc-163 B4: the dispose cells. DISPOSE_NAMES = the brief's 7 dispose-path names plus the ones the traces show (dispose, disposeOwned, enterDeath,
// runDyingCleanup). parseD = parse with DISPOSE in place of OURS (parse is copied into census.mjs and drift-guarded, so it stays as it is; a row pins
// parseD to parse's text).
const BASE_PATH = here("./fixtures/Signal-3c4f590e.js");
const DISPOSE_CELLS = [["dispose", "turbo"], ["dispose", "maglev"]];
// rungc-split (b3 B3): + tryLeafDispose, disposeStale (the merged leaf helper and the stale-handle arm); leafDispose / leafDisposeChild stay
// for the 51f142ea must-fail control.
const DISPOSE_NAMES = ["dispose", "disposeGuarded", "disposeNode", "disposeOwned", "cascadeOwned", "cascadeLoop", "leafDispose", "leafDisposeChild", "teardown",
    "enterDeath", "runDyingCleanup", "tryLeafDispose", "disposeStale"];
const DISPOSE = new RegExp("SharedFunctionInfo (" + DISPOSE_NAMES.join("|") + ")>");
function parseD(tn, out) {
    const pos = [], ref = [];
    for (const l of out.split("\n")) {
        if (!DISPOSE.test(l)) continue;
        let m;
        if (tn === "turbo") {
            if ((m = /^Inlining (.*?) into (.*?)( \(inside try-block\))?$/.exec(l))) pos.push(nm(m[1]) + " -> " + nm(m[2]) + (m[3] ? " [try]" : ""));
            else if ((m = /^Cannot consider (.*?) for inlining \(reason: (.*)\)/.exec(l))) ref.push(nm(m[1]) + " : " + m[2]);
        } else if (!/call frequency/.test(l)) {
            if (/^\s*(greedy inlining|== Inlining)/.test(l)) pos.push(mnorm(l));
            else if (/^\s*cannot inline/.test(l)) ref.push(mrnorm(l));
        }
    }
    return { pos, ref };
}
// Measured literals (engine f966411a, rungc-split b3 B3; driver with q / o (O-B4-1), node v26.8.2, 2 identical runs): the engine's positive dispose
// decisions per cell. On 51f142ea: turbo 12 lines (no dispose -> dispose, no disposeNode / flushShielded -> disposeGuarded), maglev 27 (dispose x12).
const DPIN = {
    "dispose/turbo": {
        "cascadeLoop -> cascadeOwned [try]": 1, "cascadeLoop -> executeEffect [try]": 1, "cascadeOwned -> executeEffect [try]": 1, "dispose -> dispose": 1,
        "disposeGuarded -> dispose": 1, "disposeNode -> dispose [try]": 1, "disposeNode -> disposeGuarded [try]": 2, "disposeOwned -> executeEffect [try]": 1,
        "disposeOwned -> flushEffects [try]": 1, "enterDeath -> teardown": 1, "enterDeath -> teardown [try]": 1, "flushShielded -> dispose": 1,
        "flushShielded -> disposeGuarded": 1, "repairCursor -> teardown [try]": 1, "runDyingCleanup -> teardown [try]": 1,
    },
    "dispose/maglev": {
        "== Inlining <SharedFunctionInfo dispose>": 24, "== Inlining <SharedFunctionInfo disposeOwned>": 1, "== Inlining <SharedFunctionInfo enterDeath>": 1,
        "greedy inlining {<SharedFunctionInfo dispose>}: small function, skipping max-depth": 12,
        "greedy inlining {<SharedFunctionInfo disposeOwned>}: small function, skipping max-depth": 1,
    },
};
const DPIN_COUNT = { "dispose/turbo": 16, "dispose/maglev": 39 };
// The accepted losses vs B, per cell; the GATE is equality, so any further loss fails.
// rungc-split (f966411a, b3 B3): the wrapper inline is restored (disposeGuarded 328 -> 279 B; S-X) and so is the standalone disposeGuarded compile:
// dispose/turbo loses 3 (the 2nd disposeGuarded / disposeNode / flushShielded -> dispose) and gains +1 disposeNode -> disposeGuarded [try] (REPORTED).
// The 51f142ea literal below was 6 lines (the frozen 51f142ea fails this GATE: .handoff/rungc-163/b3/coder-B3/ctl-51f142ea.tap).
// History, 51f142ea: dispose/turbo (ruling Q9, .handoff/rungc-163/coder-B4/opt/SUMMARY.txt): 4 = the exported dispose wrapper no longer inlines the inner registry
// dispose (109 B; the inlined size counted (109 B + 757 B already inlined, with V8's reserve) goes past the 920 B cumulative budget;
// 1000 / 1200 still skip, 2000 restores (opt/budget.txt); a silent skip, no deopt):
// dispose -> dispose and the 2nd disposeGuarded / disposeNode / flushShielded -> dispose; 2 = a standalone disposeGuarded TurboFan compile that
// 3c4f590e made and the engine does not (disposeNode / flushShielded -> disposeGuarded). dispose/maglev: ruling Q5 (cascadeLoop 95 -> 225 B).
const DQ5 = {
    "dispose/turbo": ["-1 disposeGuarded -> dispose", "-1 disposeNode -> dispose [try]", "-1 flushShielded -> dispose"],
    "dispose/maglev": ["-1 == Inlining <SharedFunctionInfo cascadeLoop>"],
};
// The dispose pad control: the engine with disposeGuarded padded (test/128's PAD after its header line; single-match anchor) past the 460 B TurboFan cap.
const DPAD_ANCHOR = "    function disposeGuarded(node) {\n";
const DPAD_LEN = 561;
// Measured (driver 13fc4672 on 51f142ea; re-measured on f966411a with driver fcf8c608 (header comment only), same literal, node v26.8.2): the padded
// engine's dispose/turbo losses vs B. It loses the engine's remaining disposeGuarded -> dispose
// (-2 vs the accepted -1) with the chain inlined behind it; the wrapper's dispose -> dispose and the standalone disposeGuarded compile come back.
const DPAD_LOSSES = ["-2 disposeGuarded -> dispose", "-2 disposeNode -> dispose [try]", "-2 flushShielded -> dispose"];

const dirs = [];
function stage(buildPath, dn, src) {
    const dir = mkdtempSync(join(tmpdir(), "xg-inl-"));
    dirs.push(dir);
    if (src === undefined && existsSync(dirname(buildPath) + "/Watch.js")) { copyFileSync(buildPath, join(dir, "Signal.js")); copyFileSync(dirname(buildPath) + "/Watch.js", join(dir, "Watch.js")); }
    else {
        const parts = (src ?? readFileSync(buildPath, "utf8")).split(WATCH_LINE);
        assert.equal(parts.length, 2, "Watch re-export line matched " + (parts.length - 1) + " times");
        writeFileSync(join(dir, "Signal.js"), parts[0] + parts[1]);
    }
    copyFileSync(DRV[dn], join(dir, "driver.mjs"));
    return dir;
}
function trace(dir, tn, extra = [], p = parse) {
    const r = spawnSync(process.execPath, [...FLAGS, TIER[tn], ...extra, "driver.mjs"], { ...SPAWN, cwd: dir });
    if (r.error) assert.fail("probe error: " + r.error.message);
    assert.equal(r.signal, null, "probe killed by " + r.signal);
    assert.equal(r.status, 0, String(r.stderr).slice(-300));
    return p(tn, String(r.stdout));
}
function rawLen(dir, fn = "executeEffect") {
    const r = spawnSync(process.execPath, ["--print-bytecode", "--print-bytecode-filter=" + fn, "driver.mjs"], { ...SPAWN, cwd: dir });
    if (r.error) assert.fail("raw probe error: " + r.error.message);
    assert.equal(r.status, 0, String(r.stderr).slice(-300));
    const out = String(r.stdout).split("\n"), lens = [];
    for (let i = 0; i < out.length; i++) if (new RegExp("^\\[generated bytecode for function: " + fn + " \\(").test(out[i]))
        for (let j = i + 1; j < out.length && j < i + 12; j++) { const m = out[j].match(/^Bytecode length: (\d+)$/); if (m) { lens.push(Number(m[1])); break; } }
    return lens;
}
function gate(t, label, ok, detail) {
    if (!PINNED) { console.log("# REPORTED " + label + " on " + process.version + " (pins are " + PIN_KEY + " only): " + detail); return t.skip("REPORTED on " + process.version); }
    assert.ok(ok, label + ": " + detail);
}

const S = {};   // staged dirs per build / driver
const memo = new Map();
const once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
const run = (b, dn, tn, extra) => once(b + "/" + dn + "/" + tn + (extra ? "/" + extra.join(",") : ""), () => trace(S[b + "/" + dn], tn, extra));
const lost = (b, dn, tn, ex) => losses(run("fix", dn, tn, ex).pos, run(b, dn, tn, ex).pos);
before(() => {
    const fsrc = readFileSync(FIXTURE_PATH, "utf8"), fparts = fsrc.split(WATCH_LINE);
    assert.equal(fparts.length, 2, "fixture Watch line count");
    const fstrip = fparts[0] + fparts[1], ap = fstrip.split(ANCHOR);
    assert.equal(ap.length, 2, "executeEffect pad anchor matched " + (ap.length - 1) + " times");
    const padded = ap[0] + ANCHOR + PAD + ap[1];
    for (const dn of ["hot118", "effect"]) {
        S["live/" + dn] = stage(ENGINE_PATH, dn);
        S["fix/" + dn] = stage(FIXTURE_PATH, dn);
        S["hist/" + dn] = stage(HIST_PATH, dn);
        S["pad/" + dn] = stage(null, dn, padded + WATCH_LINE);
    }
    const esrc = readFileSync(ENGINE_PATH, "utf8"), dp = esrc.split(DPAD_ANCHOR);
    assert.equal(dp.length, 2, "disposeGuarded pad anchor matched " + (dp.length - 1) + " times");
    S["live/dispose"] = stage(ENGINE_PATH, "dispose");
    S["base/dispose"] = stage(null, "dispose", readFileSync(BASE_PATH, "utf8"));
    S["dpad/dispose"] = stage(null, "dispose", dp[0] + DPAD_ANCHOR + PAD + dp[1]);
});
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe("fixture identity", () => {
    it("the vendored frozen build is 1ba7a831 (git show 6caf507:Signal.js); the historical control is da5ddb86 (24ac539)", () => {
        assert.equal(createHash("sha256").update(readFileSync(FIXTURE_PATH)).digest("hex").slice(0, 12), "1ba7a831190a");
        assert.equal(createHash("sha256").update(readFileSync(HIST_PATH)).digest("hex").slice(0, 8), "da5ddb86");
    });
    it("the dispose comparison build is 3c4f590e (the rungc-163 before build, Watch re-export line inside)", () => {
        assert.equal(createHash("sha256").update(readFileSync(BASE_PATH)).digest("hex").slice(0, 8), "3c4f590e");
    });
    it("[PIN] CI PIN_NODE equals the pin key " + PIN_KEY, () => {
        const m = readFileSync(CI_PATH, "utf8").match(/^\s*PIN_NODE:\s*'([^']+)'\s*$/m);
        assert.ok(m, "PIN_NODE not found in ci.yml");
        assert.equal("v" + m[1], PIN_KEY);
    });
});

describe("XG inlining decisions (D-b240-3, deterministic flags, sequential)", () => {
    for (const [dn, tn] of CELLS) {
        const cell = dn + "/" + tn;
        it("floor " + cell + ": the fixture trace has >= 1 positive decision line (else the parse or the filter is broken)", (t) => {
            const f = run("fix", dn, tn);
            if (tn === "maglev") return gate(t, cell + " floor", floorOk(f.pos), f.pos.length + " positive fixture lines");
            assert.ok(floorOk(f.pos), cell + ": 0 positive fixture lines");
        });
        it("[PIN] fixture " + cell + ": the positive decision multiset is the census literal (" + PIN_COUNT[cell] + " lines)", (t) => {
            const f = run("fix", dn, tn);
            if (process.env.XG_PRINT === "1") console.log("# XG_PRINT " + cell + " " + JSON.stringify(lit(f.pos)));
            gate(t, cell + " fixture multiset", JSON.stringify(lit(f.pos)) === JSON.stringify(lit(Object.entries(PIN[cell]).flatMap(([k, v]) => Array(v).fill(k)))) && f.pos.length === PIN_COUNT[cell],
                f.pos.length + " lines, diff vs census " + JSON.stringify(diff(Object.entries(PIN[cell]).flatMap(([k, v]) => Array(v).fill(k)), f.pos)));
        });
        it("[GATE] engine " + cell + ": loses no decision vs the fixture", (t) => {
            const lo = lost("live", dn, tn); gate(t, cell + " lost decisions", lo.length === 0, JSON.stringify(lo));
        });
        it("[A/A] engine " + cell + ": two runs give identical positive and refusal multisets", () => {
            const a = run("live", dn, tn), b = trace(S["live/" + dn], tn);
            assert.deepEqual(diff(a.pos, b.pos), []);
            assert.deepEqual(diff(a.ref, b.ref), []);
        });
        it("[REPORTED] engine " + cell + ": gains and refusal diffs vs the fixture", () => {
            const f = run("fix", dn, tn), l = run("live", dn, tn), g = gains(f.pos, l.pos), rd = diff(f.ref, l.ref);
            console.log("# REPORTED " + process.version + " " + cell + ": lost " + losses(f.pos, l.pos).length + ", gained " + g.length + ", refusal diffs " + rd.length);
            for (const x of [...g, ...rd.map((y) => "refusal " + y)]) console.log("#   " + x);
        });
    }
    // Every default-cap runOwnCleanup TurboFan decision also names an OURS host, so the cells alone cannot see runOwnCleanup leave the filter (b244 TASK 6:
    // ENGINEDROP survived them). The source pin catches any dropped name; the witness is the fixture's 2 Maglev runOwnCleanup inlines at the pad cap.
    it("[PIN] filter: OURS is the b240 name list verbatim, and the fixture hot118 Maglev trace at " + MAGLEV_PAD_FLAG + " keeps 2 '== Inlining runOwnCleanup' lines", (t) => {
        assert.equal(OURS.source, "SharedFunctionInfo (" + OURS_NAMES.join("|") + ")>");
        if (!PINNED) return gate(t, "runOwnCleanup witness", false, "the " + MAGLEV_PAD_FLAG + " child is spawned on " + PIN_KEY + " only");
        const n = run("fix", "hot118", "maglev", [MAGLEV_PAD_FLAG]).pos.filter((x) => x === "== Inlining <SharedFunctionInfo runOwnCleanup>").length;
        gate(t, "runOwnCleanup witness", n === 2, n + " line(s)");
    });
    it("[MUST-FAIL] historical: da5ddb86 (24ac539) -> fixture loses exactly 4 of the 5 b240 decisions (3 TurboFan in hot118, greedy effectTail in effect Maglev)", (t) => {
        const got = Object.fromEntries(CELLS.map(([dn, tn]) => [dn + "/" + tn, losses(run("hist", dn, tn).pos, run("fix", dn, tn).pos)]));
        gate(t, "historical losses", JSON.stringify(got) === JSON.stringify(HIST_LOSSES), JSON.stringify(got));
    });
    it("[MUST-FAIL] floor control: a trace with inlining disabled (--no-turbo-inlining / --no-maglev-inlining) fails the floor in every cell", (t) => {
        const ctl = (dn, tn) => {
            const off = trace(S["fix/" + dn], tn, [tn === "turbo" ? "--no-turbo-inlining" : "--no-maglev-inlining"]);
            assert.equal(floorOk(off.pos), false, dn + "/" + tn + ": inlining-off trace passed the floor (" + off.pos.length + " lines)");
        };
        for (const [dn, tn] of CELLS) if (tn === "turbo") ctl(dn, tn);
        if (!PINNED) return gate(t, "floor control Maglev cells", false, "the --no-maglev-inlining children are spawned on " + PIN_KEY + " only");
        for (const [dn, tn] of CELLS) if (tn === "maglev") ctl(dn, tn);
    });
    it("[MUST-FAIL] pad: executeEffect padded to " + PAD_LEN + " B (> " + CAP + "), the driver exits 0, and the gate sees >= 1 lost decision in every cell (TurboFan at the default caps, Maglev at " + MAGLEV_PAD_FLAG + " vs the fixture at the same flag)", (t) => {
        const lens = rawLen(S["pad/effect"]);
        assert.ok(lens.length >= 1 && lens.every((x) => x > CAP), "padded executeEffect lengths " + lens.join(","));
        const got = {};
        for (const [dn, tn] of CELLS) if (tn === "turbo") got[dn + "/" + tn] = lost("pad", dn, tn);
        if (!PINNED) return gate(t, "pad", false, "lengths " + lens.join(",") + " TurboFan losses " + JSON.stringify(got) + "; the " + MAGLEV_PAD_FLAG + " children are spawned on " + PIN_KEY + " only");
        for (const [dn, tn] of CELLS) if (tn === "maglev") got[dn + "/" + tn] = lost("pad", dn, tn, [MAGLEV_PAD_FLAG]);
        gate(t, "pad", lens.every((x) => x === PAD_LEN) && Object.values(got).every((l) => l.length >= 1), "lengths " + lens.join(",") + " losses " + JSON.stringify(got));
    });
});

const runD = (b, tn, extra) => once("D/" + b + "/" + tn + (extra ? "/" + extra.join(",") : ""), () => trace(S[b + "/dispose"], tn, extra, parseD));
const flat = (o) => Object.entries(o).flatMap(([k, v]) => Array(v).fill(k));
describe("rungc-163 dispose-path inlining decisions (ruling Q5; engine vs 3c4f590e, deterministic flags, sequential)", () => {
    it("[PIN] filter: parseD is parse with DISPOSE in place of OURS; the turbo literal holds disposeGuarded -> dispose and cascadeLoop inlines", () => {
        assert.equal(parseD.toString(), parse.toString().replace("function parse(", "function parseD(").replace("!OURS.test(l)", "!DISPOSE.test(l)"));
        assert.ok(DPIN["dispose/turbo"]["disposeGuarded -> dispose"] >= 1 && Object.keys(DPIN["dispose/turbo"]).some((k) => k.startsWith("cascadeLoop -> ")));
        assert.ok(!Object.keys(DPIN["dispose/maglev"]).some((k) => k.includes("<SharedFunctionInfo cascadeLoop>")));
    });
    for (const [dn, tn] of DISPOSE_CELLS) {
        const cell = dn + "/" + tn;
        it("floor " + cell + ": the 3c4f590e trace has >= 1 positive decision line (else the parse or the filter is broken)", (t) => {
            const f = runD("base", tn);
            if (tn === "maglev") return gate(t, cell + " floor", floorOk(f.pos), f.pos.length + " positive base lines");
            assert.ok(floorOk(f.pos), cell + ": 0 positive base lines");
        });
        it("[PIN] engine " + cell + ": the positive decision multiset is the measured literal (" + DPIN_COUNT[cell] + " lines)" + (tn === "turbo" ? ", with disposeGuarded -> dispose and a cascadeLoop inline" : ", with no Maglev cascadeLoop inline (Q5)"), (t) => {
            const l = runD("live", tn), want = flat(DPIN[cell]);
            if (process.env.XG_PRINT === "1") console.log("# XG_PRINT " + cell + " " + JSON.stringify(lit(l.pos)));
            const q5 = tn === "turbo" ? l.pos.includes("disposeGuarded -> dispose") && l.pos.some((x) => x.startsWith("cascadeLoop -> ")) : !l.pos.some((x) => x.includes("<SharedFunctionInfo cascadeLoop>"));
            gate(t, cell + " engine multiset", JSON.stringify(lit(l.pos)) === JSON.stringify(lit(want)) && l.pos.length === DPIN_COUNT[cell] && q5,
                l.pos.length + " lines, Q5 fact " + q5 + ", diff vs literal " + JSON.stringify(diff(want, l.pos)));
        });
        it("[GATE] engine " + cell + ": the decisions lost vs 3c4f590e are exactly the accepted literal (Q5 / Q9) " + JSON.stringify(DQ5[cell]) + " (gains REPORTED)", (t) => {
            const b = runD("base", tn), l = runD("live", tn), lo = losses(b.pos, l.pos), g = gains(b.pos, l.pos);
            console.log("# REPORTED " + process.version + " " + cell + " vs 3c4f590e: lost " + lo.length + ", gained " + g.length + (g.length ? " " + JSON.stringify(g) : "") + ", refusal diffs " + diff(b.ref, l.ref).length);
            gate(t, cell + " lost decisions vs 3c4f590e", JSON.stringify(lo) === JSON.stringify(DQ5[cell]), JSON.stringify(lo));
        });
        it("[A/A] engine " + cell + ": two runs give identical positive and refusal multisets", () => {
            const a = runD("live", tn), b = trace(S["live/dispose"], tn, [], parseD);
            assert.deepEqual(diff(a.pos, b.pos), []);
            assert.deepEqual(diff(a.ref, b.ref), []);
        });
    }
    it("[MUST-FAIL] floor control: a 3c4f590e trace with inlining disabled (--no-turbo-inlining / --no-maglev-inlining) fails the floor in both dispose cells", (t) => {
        const ctl = (tn) => {
            const off = trace(S["base/dispose"], tn, [tn === "turbo" ? "--no-turbo-inlining" : "--no-maglev-inlining"], parseD);
            assert.equal(floorOk(off.pos), false, "dispose/" + tn + ": inlining-off trace passed the floor (" + off.pos.length + " lines)");
        };
        ctl("turbo");
        if (!PINNED) return gate(t, "floor control dispose/maglev", false, "the --no-maglev-inlining child is spawned on " + PIN_KEY + " only");
        ctl("maglev");
    });
    it("[MUST-FAIL] pad: the engine with disposeGuarded padded to " + DPAD_LEN + " B (> " + CAP + ") exits 0 and fails the dispose/turbo GATE predicate by an EXTRA lost disposeGuarded -> dispose (losses = the pinned literal)", (t) => {
        const lens = rawLen(S["dpad/dispose"], "disposeGuarded");
        assert.ok(lens.length >= 1 && lens.every((x) => x > CAP), "padded disposeGuarded lengths " + lens.join(","));
        const lo = losses(runD("base", "turbo").pos, runD("dpad", "turbo").pos), red = JSON.stringify(lo) !== JSON.stringify(DQ5["dispose/turbo"]);
        console.log("# REPORTED " + process.version + " dispose pad: lengths " + lens.join(",") + ", GATE predicate red " + red + ", losses " + JSON.stringify(lo));
        const dg = (l) => { const x = l.find((y) => / disposeGuarded -> dispose$/.test(y)); return x ? -parseInt(x, 10) : 0; };
        gate(t, "dispose pad", lens.every((x) => x === DPAD_LEN) && red && dg(lo) > dg(DQ5["dispose/turbo"]) && JSON.stringify(lo) === JSON.stringify(DPAD_LOSSES),
            "lengths " + lens.join(",") + ", disposeGuarded -> dispose lost " + dg(lo) + " (accepted " + dg(DQ5["dispose/turbo"]) + "), losses " + JSON.stringify(lo));
    });
});
