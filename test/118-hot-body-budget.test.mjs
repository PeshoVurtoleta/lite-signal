/**
 * AUD-F group 1 (burst 196, batch B3): the hot-body bytecode budget. Every function TurboFan / Maglev inline into another must keep its bytecode length
 * within --max-inlined-bytecode-size (460 on node 22 / 24 / 26), so executeEffect (462 on the frozen build on node 26, L-1 crossed the cap) stays inlinable.
 *
 * Oracle: .handoff/audf/PLAN-AUDF-G1.md ASSERTIONS A1 + the TASK 0 (d) / (e) census (the BUDGET list = every Signal.js function in an `Inlining X into Y`
 * line of the default driver on node 26, plus executeEffect), written independently of the fix. Tooling: @zakkster/lite-utils 1.4.3 bytecode-budget.sh in node_modules (test/138 pins it).
 * Engine under test: ../Signal.js, or the absolute path in env AUDF_SIGNAL (the mutant battery). The RED reference is ALWAYS test/fixtures/Signal-5af14f0b.js
 * (frozen build 66e2f27 / 5af14f0b); the identity row fails the file unless its sha256/8 is 5af14f0b.
 *
 * Rows run one after another (each runs the script, one node probe at a time), POSIX only (the script is bash). DETERMINISTIC tier: a length is a property
 * of one node binary and one source text; the gate is pinned to this node's own version and any run-to-run change is NO-VERDICT, never OVER.
 * Row labels: RED = fails on the fixture, passes on the fixed build; PIN = same on both.
 * Named mutant killed: LISTDROP (the A1 RED / live rows).
 *
 * BUDGET (19 gated names through the script (14 + the five cleanup-path inlinees added in b203) + read.set measured raw, the script's fn regex refuses a dot): executeEffect, flushEffects, read (two closures),
 * read.set, markDownstream, batch (two), peekComputed, pullComputed, pullMoved, sharedComputedPeek, sharedSignalPeek, effectTail, runCleanupC, runCleanupE,
 * fireRecompute, onCleanup, runOwnCleanup, runCleanup, rerunCleanupEffect, rerunCleanupComputed. refreshComputed (789 on v26.8.2 at 84068786, 782 at b5289277;
 * never inlined: a host, not an inlinee) is REPORTED only.
 *
 * b229 (U5 B2 TASK 7, SPEC-b228 U5): [PIN v26.8.2, REPORTED elsewhere] the exact length table of every BUDGET name + read.set, one row per name, measured on
 * 84068786 (the F-b224-1 pinned-slot fix; .handoff/b228/u5b2/lengths.txt). Red on b5289277 exactly flushEffects (442), effectTail (25), rerunCleanupEffect
 * (177), rerunCleanupComputed (198). flushEffects (456) is the largest gated body: 4 B headroom under 460, so it gets its own boundary control.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../node_modules/@zakkster/lite-utils/bytecode-budget.sh", import.meta.url));
const DRIVER = fileURLToPath(new URL("./fixtures/bytecode-budget/hot-driver.mjs", import.meta.url));
const ENGINE_PATH = process.env.AUDF_SIGNAL || fileURLToPath(new URL("../Signal.js", import.meta.url));
const FIXTURE_PATH = fileURLToPath(new URL("./fixtures/Signal-5af14f0b.js", import.meta.url));
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
const CAP = 460;
const PIN_KEY = "v26.8.2";
const PINNED = process.version === PIN_KEY;
// Exact bytecode lengths on PIN_KEY, Signal.js 84068786 (b229, sorted ascending; two closures for read / batch / onCleanup). read.set is measured raw.
// r1 B-P2 2026-12-18: re-cut on 1ba7a831 (var / FLAG literals; .handoff/r1-var-flag/p/pinkey, 3/3 identical); pullMoved, sharedComputedPeek, sharedSignalPeek,
// runCleanupC, runCleanupE, runCleanup unchanged. Largest gated body now flushEffects 415 (45 B headroom under 460).
// F-GL-1 B23 2026-12-18: re-cut on cb17aa7c (LEDGER #93 runQueuedOwners call line in flushEffects; run .handoff/f-gl-1/b23/t118-landed.log): flushEffects
// 415 -> 443, every other length unchanged. Largest gated body now flushEffects 443 (17 B headroom under 460).
// F-ERR-1 2026-12-19: re-cut on 704723dc (LEDGER #133, count zeroed first; run .handoff/f-err-133/evidence/r2/recut.log): flushEffects 443 -> 440, every other
// length unchanged (20 B headroom under 460).
// 1.6.2 2026-12-20: re-cut on 4f6a61f2 (dispose redesign: `tdFresh = tdOpen` in flushEffects' finally; run of this file): flushEffects 440 -> 448, every
// other length unchanged (12 B headroom under 460, the cap is unchanged).
// 1.6.2 small fixes 2026-12-20: re-cut on 9e0e6d9b (run of this file): onCleanup 91 -> 92 (#50 argument check), rerunCleanupComputed 207 -> 215 (its run flags are
// cleared before the error is wrapped), read.set 267 -> 304 (#80 L-21, the gen re-checks after equals); every other length unchanged.
const LENGTHS = {
    executeEffect: [399], flushEffects: [448], read: [102, 183], markDownstream: [164], batch: [14, 104], peekComputed: [73], pullComputed: [70],
    pullMoved: [64], sharedComputedPeek: [36], sharedSignalPeek: [33], effectTail: [39], runCleanupC: [24], runCleanupE: [21], fireRecompute: [13],
    onCleanup: [14, 92], runOwnCleanup: [190], runCleanup: [28], rerunCleanupEffect: [204], rerunCleanupComputed: [215], "read.set": [304],
};
const skip = process.platform === "win32" ? "bash script: POSIX hosts only" : false;
const SPAWN = { encoding: "utf8", timeout: 300000, killSignal: "SIGKILL", maxBuffer: 1 << 26 };

const GATED = ["executeEffect", "flushEffects", "read", "markDownstream", "batch", "peekComputed", "pullComputed", "pullMoved",
    "sharedComputedPeek", "sharedSignalPeek", "effectTail", "runCleanupC", "runCleanupE", "fireRecompute",
    "onCleanup", "runOwnCleanup", "runCleanup", "rerunCleanupEffect", "rerunCleanupComputed"];

// Stage one build as ./Signal.js beside a copy of the driver. A build with Watch.js beside it is copied with it; the vendored fixture loads with its one
// re-export line removed (count-checked): the line is not function bytecode.
function stage(buildPath) {
    const dir = mkdtempSync(join(tmpdir(), "audf-g1-hb-"));
    if (existsSync(dirname(buildPath) + "/Watch.js")) { copyFileSync(buildPath, join(dir, "Signal.js")); copyFileSync(dirname(buildPath) + "/Watch.js", join(dir, "Watch.js")); }
    else {
        const parts = readFileSync(buildPath, "utf8").split(WATCH_LINE);
        assert.equal(parts.length, 2, "Watch re-export line matched " + (parts.length - 1) + " times");
        writeFileSync(join(dir, "Signal.js"), parts[0] + parts[1]);
    }
    const drv = join(dir, "hot-driver.mjs");
    copyFileSync(DRIVER, drv);
    return { dir, drv };
}
function script(args, drv) {
    const r = spawnSync("bash", [SCRIPT, "--node", process.execPath, ...args, drv], SPAWN);
    if (r.error) assert.fail("script error: " + r.error.message);
    if (r.signal !== null) assert.fail("script killed by " + r.signal);
    return r;
}
const lensOf = (out, fn) => { const m = out.match(new RegExp("^  " + fn + ": (\\d+) match\\(es\\): ([0-9,]+)$", "m")); assert.ok(m, "no match line for " + fn + "\n" + out); return m[2].split(",").map(Number); };
const verdictOf = (out, fn) => { const m = out.match(new RegExp("^  " + fn + ": (WITHIN|OVER|REPORTED|NO-VERDICT) -- (.*)$", "m")); assert.ok(m, "no verdict line for " + fn + "\n" + out); return { v: m[1], why: m[2] }; };
// read.set cannot go through the script (a dotted name is refused): measure it raw. The header line names the function, the next `Bytecode length:` is its length.
function rawLens(drv, fn) {
    const r = spawnSync(process.execPath, ["--print-bytecode", "--print-bytecode-filter=" + fn, drv], { ...SPAWN, cwd: dirname(drv), env: { ...process.env, NODE_OPTIONS: "" } });
    if (r.error) assert.fail("raw probe error: " + r.error.message);
    assert.equal(r.status, 0, String(r.stderr).slice(-300));
    const out = String(r.stdout).split("\n"), lens = [];
    for (let i = 0; i < out.length; i++) {
        if (new RegExp("^\\[generated bytecode for function: " + fn.replace(".", "\\.") + " \\(").test(out[i])) {
            for (let j = i + 1; j < out.length && j < i + 12; j++) { const m = out[j].match(/^Bytecode length: (\d+)$/); if (m) { lens.push(Number(m[1])); break; } }
        }
    }
    return lens;
}

let LIVE = null, FIX = null, TABLE = null;
// One report-mode run over every BUDGET name + the raw read.set probe, shared by the table rows (sorted ascending per name).
function table() {
    if (TABLE) return TABLE;
    const r = script(["--fn", GATED.join(","), "--node-version", process.version], LIVE.drv);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const t = {};
    for (const f of GATED) t[f] = lensOf(r.stdout, f).slice().sort((a, b) => a - b);
    t["read.set"] = rawLens(LIVE.drv, "read.set").slice().sort((a, b) => a - b);
    return (TABLE = t);
}
before(() => { if (!skip) { LIVE = stage(ENGINE_PATH); FIX = stage(FIXTURE_PATH); } });
after(() => { for (const s of [LIVE, FIX]) if (s) rmSync(s.dir, { recursive: true, force: true }); });

describe("fixture identity", () => {
    it("the vendored RED reference is 5af14f0b", () => {
        assert.equal(createHash("sha256").update(readFileSync(FIXTURE_PATH)).digest("hex").slice(0, 8), "5af14f0b");
    });
    it("the tooling is the @zakkster/lite-utils 1.4.3 bytecode-budget.sh: deeee04c", () => {
        assert.equal(createHash("sha256").update(readFileSync(SCRIPT)).digest("hex").slice(0, 8), "deeee04c");
    });
});

describe("A1 hot-body bytecode budget (sequential, POSIX)", () => {
    it("this node's max-inlined-bytecode-size default is 460, else the budget below is a different question", { skip }, () => {
        const r = spawnSync(process.execPath, ["--v8-options"], { ...SPAWN, env: { ...process.env, NODE_OPTIONS: "" } });
        assert.equal(r.status, 0);
        const m = String(r.stdout).match(/^\s*--max-inlined-bytecode-size \([^\n]*\)\n\s*type: int\s+default: --max-inlined-bytecode-size=(\d+)\s*$/m);
        assert.ok(m, "the option line was not found in --v8-options");
        assert.equal(Number(m[1]), CAP);
    });
    it("[RED] engine (RED on node 26; on v22 / v24 the fixture's executeEffect is 451 / 453): every BUDGET inlinee is <= 460 (exit 0, every function WITHIN, every function found); read and batch have both closures (kills LISTDROP)", { skip }, () => {
        const r = script(["--max", GATED.map((f) => f + "=" + CAP).join(","), "--node-version", process.version], LIVE.drv);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /^VERDICT WITHIN$/m);
        for (const f of GATED) assert.equal(verdictOf(r.stdout, f).v, "WITHIN", f + ": " + verdictOf(r.stdout, f).why);
        // coverage floor: the report mode names every length (the gate line only says WITHIN); read / batch each have two closures of that name
        const rep = script(["--fn", "read,batch", "--node-version", process.version], LIVE.drv);
        assert.equal(rep.status, 0, rep.stdout + rep.stderr);
        assert.equal(lensOf(rep.stdout, "read").length, 2);
        assert.equal(lensOf(rep.stdout, "batch").length, 2);
    });
    it("[PIN] the gated list is exactly the BUDGET set (19 names, executeEffect and flushEffects included): a dropped entry fails (kills LISTDROP)", () => {
        // the BUDGET set of the header: executeEffect, flushEffects, read, markDownstream, batch, peekComputed, pullComputed, pullMoved,
        // sharedComputedPeek, sharedSignalPeek, effectTail, runCleanupC, runCleanupE, fireRecompute,
        // onCleanup, runOwnCleanup, runCleanup, rerunCleanupEffect, rerunCleanupComputed (read.set is measured raw, refreshComputed is REPORTED)
        assert.deepEqual(GATED, ["executeEffect", "flushEffects", "read", "markDownstream", "batch", "peekComputed", "pullComputed", "pullMoved",
            "sharedComputedPeek", "sharedSignalPeek", "effectTail", "runCleanupC", "runCleanupE", "fireRecompute",
            "onCleanup", "runOwnCleanup", "runCleanup", "rerunCleanupEffect", "rerunCleanupComputed"]);
    });
    it("[PIN] engine: read.set (measured raw) is <= 460 (279 on the fixture too)", { skip }, () => {
        const lens = rawLens(LIVE.drv, "read.set");
        assert.ok(lens.length >= 1, "read.set was not compiled / not found");
        for (const l of lens) assert.ok(l <= CAP, "read.set length " + l);
    });
    it("[REPORTED] engine: refreshComputed length (never inlined: a host, not gated)", { skip }, () => {
        const r = script(["--fn", "refreshComputed", "--node-version", process.version], LIVE.drv);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.equal(verdictOf(r.stdout, "refreshComputed").v, "REPORTED");
        console.log("# REPORTED refreshComputed bytecode length(s) on " + process.version + ": " + lensOf(r.stdout, "refreshComputed").join(","));
    });
    it("[RED reference] fixture: executeEffect is OVER 460 (462 on node 26); skipped on a node major where the frozen executeEffect is <= 460 (v22: 451, v24: 453)", { skip }, (t) => {
        const rep = script(["--fn", "executeEffect", "--node-version", process.version], FIX.drv);
        assert.equal(rep.status, 0, rep.stdout + rep.stderr);
        const lens = lensOf(rep.stdout, "executeEffect");
        if (lens.every((l) => l <= CAP)) return t.skip("frozen executeEffect is " + lens.join(",") + " <= 460 on " + process.version);
        const r = script(["--max", "executeEffect=" + CAP, "--node-version", process.version], FIX.drv);
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.match(r.stdout, /^VERDICT OVER$/m);
        const v = verdictOf(r.stdout, "executeEffect");
        assert.equal(v.v, "OVER");
        if (process.version.startsWith("v26.")) assert.equal(v.why, "length(s) 462 > max 460");   // TASK 0 (d), node 26.3.1 and 26.8.2
    });
    it("[PIN] boundary control: max = measured length - 1 gives OVER (exit 1), max = measured length gives WITHIN (exit 0), for the live flushEffects (the largest on v26.8.2)", { skip }, () => {
        const rep = script(["--fn", "flushEffects", "--node-version", process.version], LIVE.drv);
        assert.equal(rep.status, 0, rep.stdout + rep.stderr);
        const lens = lensOf(rep.stdout, "flushEffects");
        assert.equal(lens.length, 1);
        const L = lens[0];
        const below = script(["--max", "flushEffects=" + (L - 1), "--node-version", process.version], LIVE.drv);
        assert.equal(below.status, 1, below.stdout + below.stderr);
        assert.equal(verdictOf(below.stdout, "flushEffects").v, "OVER");
        const at = script(["--max", "flushEffects=" + L, "--node-version", process.version], LIVE.drv);
        assert.equal(at.status, 0, at.stdout + at.stderr);
        assert.equal(verdictOf(at.stdout, "flushEffects").v, "WITHIN");
    });
    it("[PIN] boundary control: max = measured length - 1 gives OVER (exit 1), max = measured length gives WITHIN (exit 0), for the live executeEffect", { skip }, () => {
        const rep = script(["--fn", "executeEffect", "--node-version", process.version], LIVE.drv);
        assert.equal(rep.status, 0, rep.stdout + rep.stderr);
        const lens = lensOf(rep.stdout, "executeEffect");
        assert.equal(lens.length, 1);
        const L = lens[0];
        const below = script(["--max", "executeEffect=" + (L - 1), "--node-version", process.version], LIVE.drv);
        assert.equal(below.status, 1, below.stdout + below.stderr);
        assert.equal(verdictOf(below.stdout, "executeEffect").v, "OVER");
        const at = script(["--max", "executeEffect=" + L, "--node-version", process.version], LIVE.drv);
        assert.equal(at.status, 0, at.stdout + at.stderr);
        assert.equal(verdictOf(at.stdout, "executeEffect").v, "WITHIN");
    });
});

describe("[PIN " + PIN_KEY + ", REPORTED elsewhere] exact BUDGET length table (b229, 84068786)", () => {
    it("[PIN] the table covers exactly the 19 BUDGET names + read.set", () => {
        assert.deepEqual(Object.keys(LENGTHS), [...GATED, "read.set"]);
    });
    for (const f of [...GATED, "read.set"]) {
        it("[PIN] engine " + f + " = " + LENGTHS[f].join(","), { skip }, (t) => {
            const got = table()[f];
            if (!PINNED) { console.log("# REPORTED " + f + " on " + process.version + " (pins are " + PIN_KEY + " only): " + got.join(",")); return t.skip("REPORTED on " + process.version); }
            assert.deepEqual(got, LENGTHS[f], f + ": length(s) " + got.join(",") + ", pinned " + LENGTHS[f].join(","));
        });
    }
    it("[REPORTED] engine: the largest gated length and its headroom under 460", { skip }, () => {
        let mx = 0, at = "";
        for (const f of GATED) for (const l of table()[f]) if (l > mx) { mx = l; at = f; }
        console.log("# REPORTED " + process.version + " largest gated length " + mx + " (" + at + "), headroom " + (CAP - mx) + " of " + CAP + "; read.set " + table()["read.set"].join(","));
    });
});

// rungc-163 B2 (2026-12-21): the dispose-path bodies. hot-driver.mjs never disposes (test/128 shares it, so it stays as it is); a driver of this
// file's own, written beside the staged engine, compiles them: top-level leaf disposes (x, w: disposeGuarded -> tryLeafDispose), rung A (y: 3 deps;
// z: a signal with a subscriber; both disposeGuarded -> tryLeafDispose (false: not a leaf) -> disposeNode without the batch bracket, which no
// public dispose here reaches) and an effect re-run whose children are leaves (l1, l2: cascadeLoop -> tryLeafDispose) or not (k, its own cleanup:
// cascadeLoop -> teardown). disposeGuarded / cascadeLoop / dispose are INLINEES (TurboFan inlines all three under test/128's dispose driver; Maglev
// refuses cascadeLoop at 158 > its 100 B limit, ruling Q5, .handoff/rungc-163/b3/coder-B1 trace): gated <= 460 on every node, exact on PIN_KEY
// (dispose: the module wrapper 14 and createRegistry's dispose(api) 91). tryLeafDispose is a COLD out-of-line body (one call per leaf test; out of
// line is the design, rungc-split; 553 > 460, so no tier inlines it) with no loop and no call (a stack overflow lands only at its entry): not
// gated against 460, its exact length and its loop / call count are pinned. disposeStale (cold: a stale handle while a cut teardown waits) is
// never called by the driver, so its length is read from a --no-lazy raw listing. Lengths measured on f966411a (b3 B2 probe, node v26.8.2);
// 51f142ea had disposeGuarded 328, cascadeLoop 225, dispose 14,109, leafDispose 567, leafDisposeChild 492.
// land163 (87834874, 1.6.3, node v26.8.2, 2026-12-27): tryLeafDispose 563 -> 553 (its clears of preBatchValue and preBatchEvals went with the two
// fields); the other four are unchanged.
const DISPOSE_DRIVER_SRC = [
    "import { signal, computed, effect, dispose, onCleanup } from './Signal.js';",
    "const a = signal(0), b = signal(1), c = signal(2), sink = new Int32Array(1);",
    "effect(() => { a(); const l1 = computed(() => b() + 1), l2 = computed(() => b() + c()); sink[0] = (sink[0] + l1.peek() + l2.peek()) | 0;",
    "    const k = computed(() => { onCleanup(() => {}); return b(); }); sink[0] = (sink[0] + k()) | 0; });",
    "for (let i = 0; i < 2000; i++) {",
    "    const x = computed(() => a() + b()); sink[0] = (sink[0] + x()) | 0; dispose(x);",
    "    const y = computed(() => a() + b() + c()); sink[0] = (sink[0] + y()) | 0; dispose(y);",
    "    const z = signal(i), w = computed(() => z() + 1); sink[0] = (sink[0] + w()) | 0; dispose(z); dispose(w);",
    "    a.set(i + 1);",
    "}",
    "if (sink[0] === 7) console.log('');",
    "",
].join("\n");
const DISPOSE_GATED = ["disposeGuarded", "cascadeLoop", "dispose"], DISPOSE_COLD = ["tryLeafDispose"], DISPOSE_RAW = ["disposeStale"];
const DISPOSE_LENGTHS = { disposeGuarded: [279], cascadeLoop: [158], dispose: [14, 91], tryLeafDispose: [553], disposeStale: [34] };
// the raw --print-bytecode listing of the driver (pre: node flags before it); lengths and op names of every function named fn
function rawBodies(drv, fn, pre = []) {
    const r = spawnSync(process.execPath, [...pre, "--print-bytecode", "--print-bytecode-filter=" + fn, drv], { ...SPAWN, cwd: dirname(drv), env: { ...process.env, NODE_OPTIONS: "" } });
    if (r.error) assert.fail("raw probe error: " + r.error.message);
    assert.equal(r.status, 0, String(r.stderr).slice(-300));
    const out = String(r.stdout).split("\n"), bodies = [];
    for (const l of out) {
        if (l.startsWith("[generated bytecode for function: " + fn + " (")) { bodies.push({ len: -1, ops: [] }); continue; }
        const b = bodies[bodies.length - 1];
        if (b === undefined) continue;
        const m = l.match(/^Bytecode length: (\d+)$/);
        if (m) { b.len = Number(m[1]); continue; }
        const op = l.match(/ @ +\d+ : (?:[0-9a-f]{2} )+ *([A-Z]\w*)/);
        if (op) b.ops.push(op[1]);
    }
    return bodies;
}
let DTABLE = null;
function disposeTable() {
    if (DTABLE) return DTABLE;
    const drv = join(LIVE.dir, "dispose-driver.mjs");
    writeFileSync(drv, DISPOSE_DRIVER_SRC);
    const r = script(["--fn", [...DISPOSE_GATED, ...DISPOSE_COLD].join(","), "--node-version", process.version], drv);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const t = { drv };
    for (const f of [...DISPOSE_GATED, ...DISPOSE_COLD]) t[f] = lensOf(r.stdout, f).slice().sort((x, y) => x - y);
    for (const f of DISPOSE_RAW) t[f] = rawBodies(drv, f, ["--no-lazy"]).map((b) => b.len).sort((x, y) => x - y);
    return (DTABLE = t);
}
describe("rungc-163 dispose-path bodies (own driver; sequential, POSIX)", () => {
    it("[GATE] engine: the dispose-path inlinees disposeGuarded and cascadeLoop are <= 460 (exit 0, both WITHIN)", { skip }, () => {
        const r = script(["--max", DISPOSE_GATED.map((f) => f + "=" + CAP).join(","), "--node-version", process.version], disposeTable().drv);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /^VERDICT WITHIN$/m);
        for (const f of DISPOSE_GATED) assert.equal(verdictOf(r.stdout, f).v, "WITHIN", f + ": " + verdictOf(r.stdout, f).why);
    });
    it("[PIN] boundary control: cascadeLoop with max = measured length - 1 is OVER (exit 1): the driver compiles it", { skip }, () => {
        const L = disposeTable().cascadeLoop[0];
        const below = script(["--max", "cascadeLoop=" + (L - 1), "--node-version", process.version], disposeTable().drv);
        assert.equal(below.status, 1, below.stdout + below.stderr);
        assert.equal(verdictOf(below.stdout, "cascadeLoop").v, "OVER");
    });
    it("[GATE] engine: tryLeafDispose has no loop and no call (0 JumpLoop, 0 Call* / Construct*); control: disposeGuarded has calls", { skip }, () => {
        const drv = disposeTable().drv, isLoop = (o) => o === "JumpLoop", isCall = (o) => /^(Call|Construct|Invoke)/.test(o);
        const leaf = rawBodies(drv, "tryLeafDispose"), ctl = rawBodies(drv, "disposeGuarded");
        assert.equal(leaf.length, 1, "one tryLeafDispose listing");
        assert.ok(leaf[0].ops.length > 100, "the listing was parsed: " + leaf[0].ops.length + " ops");
        assert.deepEqual([leaf[0].ops.filter(isLoop).length, leaf[0].ops.filter(isCall).length], [0, 0], "tryLeafDispose loops / calls");
        assert.equal(ctl.length, 1, "one disposeGuarded listing");
        assert.ok(ctl[0].ops.filter(isCall).length > 0, "control: the same parse finds disposeGuarded's calls");
    });
    for (const f of [...DISPOSE_GATED, ...DISPOSE_COLD, ...DISPOSE_RAW]) {
        it("[PIN] engine " + f + " = " + DISPOSE_LENGTHS[f].join(",") + (DISPOSE_GATED.includes(f) ? "" : " (cold, out of line, not gated)"), { skip }, (t) => {
            const got = disposeTable()[f];
            if (!PINNED) { console.log("# REPORTED " + f + " on " + process.version + " (pins are " + PIN_KEY + " only): " + got.join(",")); return t.skip("REPORTED on " + process.version); }
            assert.deepEqual(got, DISPOSE_LENGTHS[f], f + ": length(s) " + got.join(",") + ", pinned " + DISPOSE_LENGTHS[f].join(","));
        });
    }
});
