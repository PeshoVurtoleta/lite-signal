/**
 * rungc-163 / rungc-split (leaf dispose out of line: one body, tryLeafDispose, called from disposeGuarded and from cascadeLoop; rung A as
 * fall-through; disposeStale for a stale handle while a cut teardown waits).
 *
 * Oracle (independent of the coder): .handoff/rungc-163/PLAN.md ASSERTIONS A2, A3, A4, A6, A7 (+ RULINGS Q1-Q5). Every row is
 * DIFFERENTIAL: the same program runs on the frozen before build and on the engine under test, and the tuples must be deepEqual.
 *   before = test/fixtures/Signal-3c4f590e.js, a byte copy of the frozen build be7613b / 3c4f590e (CI has no .handoff/); the
 *            "fixture identity" row fails the file unless its sha256/8 is 3c4f590e.
 *   engine = ../Signal.js, or LS_ENGINE=<absolute Signal.js> (a mutant; the override is printed).
 * Both texts are loaded as module instances of their own (data: URL, the Watch.js re-export dropped) with the same instrumentation:
 *   - a peek installed in createRegistry (peekAt: where the pools are built): the closure state the PLAN's FIELD TABLE names (batchDepth,
 *     disposeDepth, td*, nodeSeq, dyingCount, queue length, scopeDepth) and the first 8 slots of the free-node, free-link and pinned
 *     chains as pool INDICES (comparable across builds); node(h) = slot, flags, gen, owner slot, dep link slots of a live handle.
 *     The peek belongs to the LAST registry created: every row makes one registry.
 *   - an entry hook at teardown (both builds) and, on the engine, one in tryLeafDispose right after its shape test (a leaf only,
 *     nothing written yet), named by tdWalks: leafTop at 0 (the call from disposeGuarded), leafChild inside a walk (from cascadeLoop);
 *     on 51f142ea (LS_ENGINE) the entries of leafDispose / leafDisposeChild under the same names. It counts each pass (which arm ran)
 *     and throws ONE RangeError("Maximum call stack size exceeded") at the k-th pass of an armed site (a stack overflow lands there).
 *   - the peek masks tdSeq ("~" while tdWalks === 0) and tdBudget ("~" while tdOpen === 0 && tdFresh === 0) on BOTH builds when the
 *     engine has tryLeafDispose: 3c4f590e's leaf prologue writes them, tryLeafDispose does not, and no reader sees either there (PLAN-
 *     DELTA-b3 Q2R proof; the fuzz RG_MASK_TD rule).
 *   - A3 only: the R-7 limit 500000 lowered to 5000 (LOW_LIMIT) at every charge site (`tdBudget = 500000 + <pool length>;`, see LEN:
 *     3 sites in 3c4f590e and in the engine, 4 on 51f142ea with leafDispose's prologue) and the 2 second-step sites; each count is
 *     asserted per build.
 * A6 GC runs in a child of this file (self-spawn, --max-old-space-size pinned, timeout + SIGKILL). A6 pins the steady-state net
 * |eng - before| <= 0.05 B/op (RULINGS-b5 Q-B5-1); the slope net is REPORTED only. The child runs with
 * --no-turbo-allocation-folding (ruling Q-A6N-1): TurboFan folds a cycle's allocations into larger chunks, the unused end of a
 * 256 KB new-space page grows, and space_used_size counts it. That is page waste, not allocation; on Node 24 it moved the median of
 * the 1.6.2 lane only, the lane alone on its module instance (eng shares its instance with ctl): net -0.184 with equal bytes per
 * cycle. A second child on a planted engine (nominal 0.125 B/op) must read above the bound. Evidence: .handoff/a6-node24/A6-NODE24.md.
 * LS_ENGINE = 51f142ea has no tryLeafDispose to plant, so the A6 must-fail control is red there by design.
 * Expected arm counts (leafChild for x <= 1000, teardown for x = 1001) come from condC's `((nodeSeq - tdSeq) | 0) <= 1000`
 * term in the SPEC (H1): x = the nodes created since cascadeOwned opened the teardown, here exactly the n computeds the cleanup makes.
 * A row titled "kills M-..." is red on that mutant (rungc-split fuzz/mutants-t.json, or the deletion the title names; b3 B2 report); the other rows are
 * differential regression pins of 3c4f590e behaviour on shapes the fast paths must leave alone. No todo, no skip.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PerformanceObserver, constants as PC } from "node:perf_hooks";
import { getHeapSpaceStatistics } from "node:v8";

const SELF = fileURLToPath(import.meta.url);
const OVERRIDE = process.env.LS_ENGINE || "";
const ENGINE_PATH = OVERRIDE || fileURLToPath(new URL("../Signal.js", import.meta.url));
const FIXTURE_PATH = fileURLToPath(new URL("./fixtures/Signal-3c4f590e.js", import.meta.url));
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
const LOW_LIMIT = 5000;

// ---- text edits (whitespace runs match any whitespace run; every anchor must match the exact count) ----------------------------------------
const anchor = (from) => new RegExp(from.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g");
function rep(text, from, to, n = 1) {
    const found = (text.match(anchor(from)) ?? []).length;
    if (found !== n) throw new Error("anchor matched " + found + " times (want " + n + "): " + from.slice(0, 90));
    return text.replace(anchor(from), () => to);
}
let instance = 0;
const load = (text) => import("data:text/javascript;base64," +
    Buffer.from(rep(text, WATCH_LINE, "") + "\n// test/150 instance " + ++instance, "utf8").toString("base64"));
const sha8 = (p) => createHash("sha256").update(readFileSync(p)).digest("hex").slice(0, 8);

// the A6 must-fail plant (Q-A6N-1): every 512th tryLeafDispose entry stores one new 32 B object in module state; a cycle makes 2 leaf
// disposals, so nominal 32 * 2 / 512 = 0.125 B/op. Applied in the child (A.plant), so no planted file is ever written.
const plantA6 = (text) => rep(text, "function tryLeafDispose(node) {",
    "function tryLeafDispose(node) { if ((A6PLT.n = (A6PLT.n + 1) & 0xFFFFFF) % 512 === 0) A6PLT.s = { a: A6PLT.n };") +
    "\nconst A6PLT = { n: 0, s: null };";

// ---- A6 child (self-spawn): GC slope + long-run majors ------------------------------------------------------------------------------------
if (process.argv[2] === "__a6child") {
    const A = JSON.parse(process.argv[3]);
    if (typeof globalThis.gc !== "function") { console.error("test/150 child: --expose-gc missing"); process.exit(6); }
    if (!process.execArgv.includes("--single-threaded")) { console.error("test/150 child: needs --single-threaded"); process.exit(3); }
    const JS_SPACES = ["new_space", "old_space", "new_large_object_space", "large_object_space"];
    const spaces = () => { let u = 0; for (const s of getHeapSpaceStatistics()) if (JS_SPACES.includes(s.space_name)) u += s.space_used_size; return u; };
    const tick = () => new Promise((res) => setTimeout(res, 15));
    let majors = 0, scav = 0;
    new PerformanceObserver((l) => { for (const en of l.getEntries()) { if (en.detail && en.detail.kind === PC.NODE_PERFORMANCE_GC_MAJOR) majors++; else scav++; } }).observe({ entryTypes: ["gc"] });
    const CT = readFileSync(A.cand, "utf8");
    const MC = await load(A.plant ? plantA6(CT) : CT), MB = await load(readFileSync(A.before, "utf8"));
    let SINK = null;   // module-scope store: the planted allocation survives escape analysis (transient: overwritten every cycle)
    // one cycle = a leaf effect (2 deps) created and disposed at top level, then a leaf computed (1 dep) read and disposed: the leaf path
    // on the engine, the 1.6.2 path on the before build. Creating the handles allocates on every build; the lanes are judged net of B.
    const mkLane = (M, plant) => {
        const r = M.createRegistry({ maxNodes: 64, maxLinks: 64 });
        const s = r.signal(0), t = r.signal(1);
        let acc = 0;
        const eb = () => { acc = (acc + s() + t()) & 0xFFFF; };
        const cb = () => s() + 1;
        return (n) => {
            for (let k = 0; k < n; k++) {
                const e = r.effect(eb); r.dispose(e);
                const c = r.computed(cb); acc = (acc + c()) & 0xFFFF; r.dispose(c);
                if (plant) SINK = { a: k, b: acc };
            }
            if (acc < 0) throw new Error("unreachable");
        };
    };
    let bacc = 0;
    const baseStep = (n) => { for (let k = 0; k < n; k++) bacc = (bacc + 1) & 0xFFFF; if (bacc < 0) throw new Error("unreachable"); };
    const lanes = { base: baseStep, before: mkLane(MB, false), eng: mkLane(MC, false), ctl: mkLane(MC, true) };
    const lane = async (name) => {
        const step = lanes[name], W = A.windows, n = A.cycles / W;
        globalThis.gc(); await tick();
        const sc0 = scav, mj0 = majors, xs = [0], ys = [spaces()];
        for (let w = 1; w <= W; w++) { step(n); xs.push(w * n); ys.push(spaces()); }
        await tick();
        const m = xs.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (let q = 0; q < m; q++) { sx += xs[q]; sy += ys[q]; sxx += xs[q] * xs[q]; sxy += xs[q] * ys[q]; }
        // steady state (Q-B5-1): mean of the two middle values of the sorted per-window deltas of windows 3..10, per cycle
        const ds = []; for (let q = 3; q <= 10 && q < m; q++) ds.push(ys[q] - ys[q - 1]);
        if (ds.length !== 8) { console.error("test/150 child: steady needs 8 deltas (windows 3..10), got " + ds.length); process.exit(7); }
        ds.sort((a, b) => a - b);
        const h = ds.length >> 1, steady = (ds[h - 1] + ds[h]) / 2 / n;
        return { slope: (m * sxy - sx * sy) / (m * sxx - sx * sx), steady, scav: scav - sc0, maxMajor: majors - mj0 };
    };
    for (const k of Object.keys(lanes)) lanes[k](20000);   // warm every lane
    const out = { base: await lane("base"), before: await lane("before"), eng: await lane("eng"), ctl: await lane("ctl") };
    globalThis.gc(); await tick();
    const mj0 = majors;
    lanes.eng(A.long);
    await tick();
    out.long = { cycles: A.long, majors: majors - mj0 };
    console.log(JSON.stringify(out));
    SINK = null;
    process.exit(0);
}

// ---- the builds -----------------------------------------------------------------------------------------------------------------------------
if (OVERRIDE) console.log("# engine under test (LS_ENGINE): " + ENGINE_PATH);
const CAND = readFileSync(ENGINE_PATH, "utf8"), BEFORE = readFileSync(FIXTURE_PATH, "utf8");
const T_LEAF = /\bfunction tryLeafDispose\(/.test(CAND), OLD_LEAF = /\bfunction leafDispose\(/.test(CAND), HAS_LEAF = T_LEAF || OLD_LEAF;
const T_ANCHOR = "(node.headDep === node.tailDep || node.headDep.nextDep === node.tailDep))) return false;";
const FI = globalThis.__b3 = { site: "", k: -1, hits: 0, n: Object.create(null), peek: null, node: null, mask: T_LEAF };
FI.at = (s) => {
    FI.n[s] = (FI.n[s] | 0) + 1;
    if (FI.site === s && FI.k-- === 0) { FI.hits++; throw new RangeError("Maximum call stack size exceeded"); }
};
const reset = () => { FI.site = ""; FI.k = -1; FI.hits = 0; FI.n = Object.create(null); };
const arm = (site, k) => { FI.site = site; FI.k = k; };
const PEEK = "const linkPool = [];\n" +
    "globalThis.__b3.peek = () => { const ch = (h, p) => { const o = []; for (let i = 0; i < 8 && h !== null; i++, h = h.nextFree) o.push(p.indexOf(h)); return o; };" +
    " const m = globalThis.__b3.mask; return { batchDepth, disposeDepth, isFlushing, tdWalks, tdOpen, tdFresh," +
    " tdBudget: m && tdOpen === 0 && tdFresh === 0 ? '~' : tdBudget, tdSeq: m && tdWalks === 0 ? '~' : tdSeq, nodeSeq, dyingCount, activeQueueLen, scopeDepth," +
    " pinned: ch(pinnedHead, nodePool), scopePinned: ch(scopePinHead, nodePool), fn: ch(freeNodeHead, nodePool), fl: ch(freeLinkHead, linkPool) }; };\n" +
    "globalThis.__b3.node = (h) => { const n = liveNode(h); if (n === undefined) return null; const d = [];" +
    " for (let l = n.headDep; l !== null; l = l.nextDep) d.push(linkPool.indexOf(l));" +
    " return { slot: nodePool.indexOf(n), flags: n.flags, gen: n.gen, owner: n.owner === null ? -1 : nodePool.indexOf(n.owner), deps: d, sub: n.headSub !== null }; };";
const SEGMENTS = (t) => t.includes("var seg = null;"), L0 = "        freeLinkHead = l0;\n    }\n";   // 1.6.3: nodes in segments, no linkPool array: the peek collects the eager links
const peekAt = (t, peek, put) => SEGMENTS(t) ? put(t, L0, L0 + "const linkPool = []; for (let l = freeLinkHead; l !== null; l = l.nextFree) linkPool.push(l);\n" +
    peek.replace("const linkPool = [];", "").replaceAll("nodePool.indexOf", "nodePool.flat().indexOf").replaceAll(", nodePool)", ", nodePool.flat())").replaceAll("nodePool[i]", "nodePool.flat()[i]")) : put(t, "const linkPool = [];", peek);
const ENTRIES = { teardown: "function teardown(n, errs) {", runDyingCleanup: "function runDyingCleanup(node, errs) {", leafTop: "function leafDispose(node) {", leafChild: "function leafDisposeChild(node) {" };
function instrument(text, sites) {
    let t = peekAt(text, PEEK, rep);
    for (const s of sites) {
        if (T_LEAF && s === "leafChild") continue;   // tryLeafDispose: one hook, after the shape test; tdWalks names the caller
        if (T_LEAF && s === "leafTop") { t = rep(t, T_ANCHOR, T_ANCHOR + ' globalThis.__b3.at(tdWalks === 0 ? "leafTop" : "leafChild");'); continue; }
        t = rep(t, ENTRIES[s], ENTRIES[s] + ' globalThis.__b3.at("' + s + '");');
    }
    return t;
}
const CHARGE = "tdBudget = 500000 + nodePool.length;", SECOND = "tdBudget + 500000 - ((nodeSeq - tdSeq) | 0)";
const LEN = (t) => t.includes("nodePoolLen") ? "nodePoolLen" : "nodePool.length";
const lowered = (text, charges) => rep(rep(text, CHARGE.replace("nodePool.length", LEN(text)), "tdBudget = " + LOW_LIMIT + " + " + LEN(text) + ";", charges), SECOND, "tdBudget + " + LOW_LIMIT + " - ((nodeSeq - tdSeq) | 0)", 2);
const C_SITES = HAS_LEAF ? ["teardown", "runDyingCleanup", "leafTop", "leafChild"] : ["teardown", "runDyingCleanup"];
const IB = await load(instrument(BEFORE, ["teardown", "runDyingCleanup"])), IC = await load(instrument(CAND, C_SITES));
const LB = await load(instrument(lowered(BEFORE, 3), ["teardown", "runDyingCleanup"])), LC = await load(instrument(lowered(CAND, OLD_LEAF ? 4 : 3), C_SITES));

// ---- helpers --------------------------------------------------------------------------------------------------------------------------------
const ef = (e, d = 0) => e && Array.isArray(e.errors)
    ? (d > 20 ? "AGG[...]" : "AGG[" + e.errors.map((x) => ef(x, d + 1)).join(",") + "]" + (e.cause ? "+cause" : ""))
    : (e && e.name) + ":" + String(e && e.message).replace(/\(.*\)/, "").trim().slice(0, 60);
const tx = (f) => { try { f(); return "ok"; } catch (e) { return "THROW " + ef(e); } };
const flat = (e, out = []) => { if (e && Array.isArray(e.errors)) for (const x of e.errors) flat(x, out); else out.push(e); if (e && e.cause) flat(e.cause, out); return out; };
const live = (r) => { const s = r.stats(); return s.activeNodes + "/" + s.activeLinks; };
const mk = (M) => M.createRegistry({ maxNodes: 64, maxLinks: 64 });
const grow = (M) => M.createRegistry({ onCapacityExceeded: "grow", maxNodes: 1024, maxLinks: 4096 });
const gen = (h) => h[Object.getOwnPropertySymbols(h).find((x) => x.description === "node_gen")];
const peek = () => FI.peek();
const node = (h) => FI.node(h);
// runs program(M, side) on before (side "B") and engine (side "C"); returns { b, c, nb, nc } (tuples + per-site entry counts)
function both(MB, MC, program) {
    reset(); const b = program(MB, "B"); const nb = { ...FI.n }; reset();
    const c = program(MC, "C"); const nc = { ...FI.n }; reset();
    return { b, c, nb, nc };
}
function diff(MB, MC, program) {
    const o = both(MB, MC, program);
    assert.deepEqual(o.c, o.b, "engine tuple differs from 3c4f590e");
    return o;
}

describe("fixture identity", () => {
    it("test/fixtures/Signal-3c4f590e.js is the frozen build 3c4f590e; charge sites 3 (before) / 3 (engine: tryLeafDispose, no prologue)", () => {
        assert.equal(sha8(FIXTURE_PATH), "3c4f590e");
        assert.equal((BEFORE.match(anchor(CHARGE)) ?? []).length, 3);
        if (!OVERRIDE) {
            assert.ok(T_LEAF && !OLD_LEAF, "the engine has tryLeafDispose, not leafDispose");
            assert.equal((CAND.match(anchor(CHARGE.replace("nodePool.length", LEN(CAND)))) ?? []).length, 3);
        }
    });
});

// ---- A2: slot / link / id / gen reuse after a leaf dispose ---------------------------------------------------------------------------------
describe("[A2] a disposed 2-dep leaf hands its node and links to the next creations exactly like 3c4f590e", () => {
    it("top level (tryLeafDispose from disposeGuarded): node slot, links (freeLinkHead = d2, then d), nodeId, NODE_GEN, td* fields", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1), b = r.signal(2);
            const e = r.effect(() => { a(); b(); });
            const ne = node(e), [d, d2] = ne.deps;
            r.dispose(e);
            const p1 = peek();
            const c1 = r.computed(() => a()), c2 = r.computed(() => b());
            c1(); c2();
            const n1 = node(c1), n2 = node(c2);
            return { e: [ne.slot, ne.gen, d, d2], p1, c1: [n1.slot, n1.deps, n1.gen, r.nodeId(c1), gen(c1)], c2: [n2.slot, n2.deps, n2.gen, r.nodeId(c2), gen(c2)], live: live(r), p2: peek() };
        });
        const { e: [eSlot, , d, d2], p1 } = o.c;
        assert.deepEqual(p1.fl.slice(0, 2), [d2, d], "freeLinkHead = d2, its nextFree = d");
        assert.equal(p1.fn[0], eSlot, "the node slot heads the free list");
        assert.deepEqual(o.c.c1.slice(0, 2), [eSlot, [d2]], "c1 reuses the slot and d2");
        assert.equal(o.c.c2[1][0], d, "c2 reuses d");
        assert.equal(o.nc.leafTop, 1, "the engine took the leaf path");
        assert.equal(o.nc.teardown, undefined);
    });
    for (const deps of [0, 1]) {
        it("top level (tryLeafDispose from disposeGuarded), " + deps + " dep(s): same slots and gens", () => {
            const o = diff(IB, IC, (M) => {
                const r = mk(M), a = r.signal(1);
                const c = r.computed(() => (deps ? a() : 7)); c();
                const n0 = node(c);
                r.dispose(c);
                const p1 = peek(), x = r.computed(() => a()); x();
                return [n0.slot, n0.deps, p1, node(x), gen(x), r.nodeId(x), live(r)];
            });
            assert.equal(o.nc.leafTop, 1);
        });
    }
    it("cascade (tryLeafDispose from cascadeLoop): the re-run's new child reuses the old child's slot and links d2, d", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), t = r.signal(0), a = r.signal(1), b = r.signal(2);
            let ch = null;
            r.effect(() => { t(); ch = r.effect(() => { a(); b(); }); });
            const old = node(ch);
            t.set(1);
            const nw = node(ch);
            return [old, nw, gen(ch), r.nodeId(ch), peek(), live(r)];
        });
        const [old, nw] = o.c;
        assert.equal(nw.slot, old.slot);
        assert.deepEqual(nw.deps, [old.deps[1], old.deps[0]], "first read takes d2 (head), the second d");
        assert.equal(o.nc.leafChild, 1, "the engine took the leaf path");
    });
});

// ---- A3: the teardown budget ---------------------------------------------------------------------------------------------------------------
// the owner re-runs; its cascade tears down a child whose cleanup makes n leaf computeds (0 deps) owned by the owner, which the same
// cascade then disposes. Returns the set() outcome, the number of CycleErrors in it, the live counts, and a healthy second re-run.
const budget = (n, G) => (M) => {
    const r = G(M), t = r.signal(0);
    let o = null;
    r.effect(() => {
        t();
        o = r.getOwner();
        if (t.peek() === 0) r.effect(() => { r.onCleanup(() => { for (let i = 0; i < n; i++) r.runWithOwner(o, () => r.computed(() => 0)); }); });
    });
    let cyc = 0, out = "ok";
    try { t.set(1); } catch (e) { out = "THROW " + ef(e); cyc = flat(e).filter((x) => /^CycleError:/.test(String(x && x.message))).length; }
    return [out, cyc, live(r), tx(() => t.set(2)), live(r), peek().tdWalks, peek().tdOpen, peek().dyingCount];
};
describe("[A3] the teardown budget: condC's x <= 1000 keeps every trip of 3c4f590e (kills M-X1000)", () => {
    it("lowered limit: LOW_LIMIT + 1024 + 1001 leaf children -> exactly 1 CycleError, the same tuple as 3c4f590e", () => {
        const o = diff(LB, LC, budget(LOW_LIMIT + 1024 + 1001, grow));
        assert.equal(o.c[1], 1, "exactly one CycleError: " + o.c[0]);
    });
    for (const [n, leaf] of [[500, 500], [1000, 1000], [1001, 0]]) {
        it(n + " leaf children: equal to 3c4f590e; the leaf path (tryLeafDispose from cascadeLoop) runs " + leaf + " times (x " + (n <= 1000 ? "<=" : ">") + " 1000)", () => {
            const o = diff(IB, IC, budget(n, grow));
            assert.equal(o.c[1], 0);
            assert.equal(o.nc.leafChild | 0, leaf);
            assert.equal(o.nc.teardown | 0, 1 + n - leaf, "the cleanup child + every child past the 1000 exemption");
        });
    }
});

// ---- A4: overflow at the leaf entries ------------------------------------------------------------------------------------------------------
describe("[A4] a RangeError in tryLeafDispose (after its shape test) from cascadeLoop = 3c4f590e's at teardown's entry; from disposeGuarded: nothing written", () => {
    // children are prepended: the cascade meets the thrower effect first (when made), then kids[1], then kids[0]
    const kidsRow = (thrower) => (M, side) => {
        const r = mk(M), t = r.signal(0), a = r.signal(1);
        let kids = [], o = null;
        r.effect(() => {
            t(); o = r.getOwner();
            kids = [r.computed(() => a()), r.computed(() => a() + 1)];
            if (thrower) r.effect(() => { r.onCleanup(() => { throw new Error("c0"); }); });
        });
        for (const k of kids) k();
        const target = kids[1], os = node(o).slot;
        if (side === "C") arm("leafChild", 0); else arm("teardown", thrower ? 1 : 0);
        let res = "ok", list = [];
        try { t.set(1); } catch (e) { res = "THROW " + ef(e); list = flat(e).map((x) => x && x.name); }
        const hits = FI.hits; FI.site = "";
        const nt = node(target), n0 = node(kids[0]);
        return { res, list, hits, nt, n0, os, live: live(r), p: peek(), next: tx(() => t.set(2)), nt2: node(target), live2: live(r) };
    };
    for (const thrower of [false, true]) {
        const k = thrower ? 1 : 0;
        it("cascade" + (thrower ? " after a throwing cleanup" : "") + ": errs gets the RangeError at index " + k + ", the child stays live under its owner", () => {
            const o = diff(IB, IC, kidsRow(thrower));
            assert.equal(o.c.hits, 1, "the plant fired");
            assert.equal(o.c.list.indexOf("RangeError"), k, "RangeError at index " + k + ": " + o.c.res);
            assert.ok(o.c.nt !== null && o.c.nt.flags !== 0, "child live");
            assert.equal(o.c.nt.owner, o.c.os, "child still owned by the parent");
            assert.equal(o.c.nt2, null, "the next run disposes it");
        });
    }
    it("top level: RangeError thrown, activeNodes unchanged, batchDepth 0, disposeDepth 0 (equal to 3c4f590e's plant at teardown)", () => {
        const o = diff(IB, IC, (M, side) => {
            const r = mk(M), a = r.signal(1), c = r.computed(() => a()); c();
            const n0 = r.stats().activeNodes;
            arm(side === "C" ? "leafTop" : "teardown", 0);
            const res = tx(() => r.dispose(c));
            const hits = FI.hits; FI.site = "";
            const p = peek();
            return { res, n0, n1: r.stats().activeNodes, batchDepth: p.batchDepth, disposeDepth: p.disposeDepth, isFlushing: p.isFlushing, tdWalks: p.tdWalks, tdOpen: p.tdOpen, tdFresh: p.tdFresh, hits, alive: node(c) !== null, again: tx(() => r.dispose(c)), live: live(r) };
        });
        assert.match(o.c.res, /^THROW RangeError:Maximum call stack size exceeded/);
        assert.equal(o.c.hits, 1);
        assert.equal(o.c.n1, o.c.n0, "activeNodes unchanged");
        assert.equal(o.c.batchDepth, 0);
        assert.equal(o.c.disposeDepth, 0);
        // tdFresh after the plant, probed on both builds (helper T): 0 on 3c4f590e (plant at teardown) and 0 on the landing
        assert.equal(o.b.tdFresh, 0);
        assert.equal(o.c.tdFresh, 0);
        assert.ok(o.c.alive);
    });
});

// ---- A6: zero-GC leaf cycles, retention ---------------------------------------------------------------------------------------------------
const A6_BOUND = 0.05;   // B/op, two-sided, every Node (Q-B5-1; Q-A6N-1 adds the flag)
// one A6 child: spawn, check how it ended, return its lanes. The GC row and its must-fail control share the flags and the arguments.
function a6Child(plant, long) {
    const r = spawnSync(process.execPath, ["--expose-gc", "--single-threaded", "--min-semi-space-size=16", "--max-old-space-size=256",
        "--no-turbo-allocation-folding", SELF, "__a6child",
        JSON.stringify({ cand: ENGINE_PATH, before: FIXTURE_PATH, cycles: 20000, windows: 10, long, plant })],
        { encoding: "utf8", timeout: 180000, killSignal: "SIGKILL", env: { ...process.env, LS_ENGINE: "" } });
    assert.equal(r.error, undefined, "child spawn error: " + (r.error && r.error.message));
    assert.equal(r.signal, null, "child killed by signal " + r.signal);
    assert.equal(r.status, 0, "child exit " + r.status + ": " + r.stderr);
    const o = JSON.parse(r.stdout.trim().split("\n").pop());
    o.netSteady = o.eng.steady - o.before.steady;   // the one net expression both rows read
    return o;
}
describe("[A6] leaf cycles: steady net |eng - before| <= 0.05 B/op, allocation folding off (Q-B5-1, Q-A6N-1), nothing retained", () => {
    it("1000 cycles (2-dep effect + 1-dep computed): activeNodes / activeLinks delta 0, dyingCount 0, no pin; equal to 3c4f590e", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), s = r.signal(0), t = r.signal(1);
            const eb = () => { s(); t(); }, cb = () => s() + 1;
            const cyc = () => { const e = r.effect(eb); r.dispose(e); const c = r.computed(cb); c(); r.dispose(c); };
            cyc();
            const s0 = r.stats();
            for (let i = 0; i < 1000; i++) cyc();
            const s1 = r.stats(), p = peek();
            return { dn: s1.activeNodes - s0.activeNodes, dl: s1.activeLinks - s0.activeLinks, dying: p.dyingCount, pinned: p.pinned, sp: p.scopePinned, p };
        });
        assert.equal(o.c.dn, 0); assert.equal(o.c.dl, 0); assert.equal(o.c.dying, 0); assert.deepEqual(o.c.pinned, []);
        assert.equal(o.nc.leafTop, 2002, "every disposal took the leaf path");
    });
    it("GC (child): steady net |eng - before| <= 0.05 B/op, slope net reported, plant >= 16, 0 scavenges / majors (1e6 cycles too)", () => {
        const o = a6Child(false, 1000000);
        const net = o.eng.slope - o.before.slope, netSteady = o.netSteady, plant = o.ctl.slope - o.eng.slope;
        console.log("# REPORTED A6 B/op: base " + o.base.slope + " before " + o.before.slope + " eng " + o.eng.slope + " net " + net + " steady before " + o.before.steady + " eng " + o.eng.steady + " netSteady " + netSteady + " plant " + plant +
            " scavenges " + o.before.scav + "/" + o.eng.scav + "/" + o.ctl.scav + " majors " + o.before.maxMajor + "/" + o.eng.maxMajor + "/" + o.ctl.maxMajor + " long majors " + o.long.majors);
        for (const k of ["before", "eng", "ctl"]) { assert.equal(o[k].maxMajor, 0, k + " majors"); assert.equal(o[k].scav, 0, k + " scavenges (window must fit the semi-space)"); }
        // Q-B5-1: the pinned bound is the STEADY-STATE net (median-window B/op, eng - before) <= 0.05 B/op. The slope net stays REPORTED
        // only: JIT tier-up lumps land inside single windows (see .handoff/rungc-163/b5/a6/A6-FINDING.md).
        // Q-A6N-1: a6Child passes --no-turbo-allocation-folding. With folding on, TurboFan allocates a cycle in larger chunks, the unused
        // end of each 256 KB new-space page grows, and space_used_size counts it: not allocation (.handoff/a6-node24/A6-NODE24.md).
        assert.ok(Number.isFinite(o.before.steady) && Number.isFinite(o.eng.steady), "steady must be a finite number (NaN arrives as JSON null)");
        assert.ok(Math.abs(netSteady) <= A6_BOUND, "Q-B5-1: steady-state net |eng - before| must be <= 0.05 B/op, got " + netSteady);
        assert.ok(plant >= 16, "the transient plant must read >= 16 B/op, got " + plant);
        assert.equal(o.long.majors, 0, "1e6 cycles: major GCs");
    });
    it("GC (child) must-fail control: engine + 32 B every 512th leaf dispose (0.125 B/op) reads net > 0.05 B/op (Q-A6N-1)", () => {
        assert.ok(T_LEAF, "the control plants tryLeafDispose; " + ENGINE_PATH + " has none, so the row above is unproven");
        const o = a6Child(true, 20000);
        const netSteady = o.netSteady;
        console.log("# REPORTED A6 control B/op: steady before " + o.before.steady + " planted eng " + o.eng.steady +
            " netSteady " + netSteady + " scavenges " + o.before.scav + "/" + o.eng.scav +
            " majors " + o.before.maxMajor + "/" + o.eng.maxMajor);
        for (const k of ["before", "eng"]) { assert.equal(o[k].maxMajor, 0, k + " majors"); assert.equal(o[k].scav, 0, k + " scavenges"); }
        assert.ok(Number.isFinite(o.before.steady) && Number.isFinite(o.eng.steady), "steady must be finite (NaN arrives as JSON null)");
        assert.ok(netSteady > A6_BOUND, "Q-A6N-1: the planted 0.125 B/op must read above " + A6_BOUND + " B/op, got " + netSteady);
    });
});

// ---- A7: rung A and the excluded shapes ---------------------------------------------------------------------------------------------------
// every row returns the pool order, the next slot the pool hands out (a fresh signal), the pinned chains and the td* state; equal to 3c4f590e
const after = (r) => { const p = peek(); const x = r.signal(0); return { p, next: node(x).slot, live: live(r) }; };
describe("[A7] rung A / excluded shapes: pool order, next slot and pins equal to 3c4f590e", () => {
    it("top level, headSub != null (rung A; kills M-HS)", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1), c = r.computed(() => a());
            const seen = []; r.effect(() => { seen.push(c()); });
            r.dispose(c);
            const res = tx(() => a.set(2));
            return { res, seen, ...after(r) };
        });
        assert.equal(o.nc.leafTop | 0, 0);
    });
    it("top level, 3 deps (rung A; kills M-DEP3)", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1), b = r.signal(2), d = r.signal(3);
            const e = r.effect(() => { a(); b(); d(); });
            r.dispose(e);
            return after(r);
        });
        assert.equal(o.nc.leafTop | 0, 0);
    });
    it("cascade, 3 deps", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), t = r.signal(0), a = r.signal(1), b = r.signal(2), d = r.signal(3);
            r.effect(() => { t(); r.effect(() => { a(); b(); d(); }); });
            t.set(1);
            return after(r);
        });
        assert.equal(o.nc.leafChild | 0, 0);
    });
    it("scopeDepth > 0: dispose of the scope's owner inside runWithOwner -> scope pin (kills M-SCOPE)", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1);
            const e = r.effect(() => { a(); });
            let inner = null;
            r.runWithOwner(e, () => { r.dispose(e); inner = peek(); });
            return { inner, ...after(r) };
        });
        assert.equal(o.nc.leafTop | 0, 0);
    });
    it("scopeDepth > 0 in a cascade: the child is the open scope's owner (kills M-SCOPEC)", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), t = r.signal(0), a = r.signal(1);
            let ch = null;
            r.effect(() => { t(); ch = r.effect(() => { a(); }); });
            const first = ch;
            let inner = null, res = null;
            r.runWithOwner(first, () => { res = tx(() => t.set(1)); inner = peek(); });
            return { res, inner, ...after(r) };
        });
        assert.equal(o.nc.leafChild | 0, 0);
    });
    it("cascade, headSub != null: an outside effect reads the child computed", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), t = r.signal(0), a = r.signal(1);
            let ch = null; const seen = [];
            r.effect(() => { t(); ch = r.computed(() => a() * 10); });
            r.effect(() => { seen.push(ch === null ? -1 : ch()); });
            const res1 = tx(() => t.set(1)), mid = after(r), res2 = tx(() => a.set(2));
            return { res1, res2, seen, mid, ...after(r) };
        });
        assert.equal(o.nc.leafChild | 0, 0);
    });
    it("an effect queued at depth 0 (a write inside a top-level computed read), then a leaf dispose in the same body", () => {
        diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1), s = r.signal(0), x = r.signal(5);
            const runs = []; r.effect(() => { runs.push(s()); });
            const leaf = r.computed(() => x()); leaf();
            let inner = null;
            const c = r.computed(() => { const v = a(); s.set(v); r.dispose(leaf); inner = peek(); return v; });
            const res = tx(() => c());
            return { res, runs, inner, ...after(r) };
        });
    });
    it("self-dispose of a COMPUTING node in its own body at depth 0, then a leaf dispose while it is pinned (kills M-264, M-PIN)", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1), x = r.signal(5);
            const leaf = r.computed(() => x()); leaf();
            let go = false, c = null, inner = null, mid = null;
            c = r.computed(() => { const v = a(); if (go) { r.dispose(c); mid = peek(); r.dispose(leaf); inner = peek(); } return v; });
            c();
            go = true; a.set(2);
            const res = tx(() => c());
            return { res, mid, inner, ...after(r) };
        });
        // the running node pins its slot (A1.8), so the leaf dispose that follows meets pinnedHead !== null: the bracket path, not tryLeafDispose
        assert.ok(o.c.mid.pinned.length > 0, "the self-disposed running node is pinned when the leaf is disposed");
        assert.equal(o.nc.leafTop | 0, 0, "neither disposal takes the leaf path (running node: flags & 8; the leaf: a pin is held)");
    });
    it("self-dispose of a COMPUTING node in its re-run cleanup at depth 0", () => {
        diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1), x = r.signal(5);
            const leaf = r.computed(() => x()); leaf();
            let go = false, c = null, inner = null;
            c = r.computed(() => { r.onCleanup(() => { if (go) { r.dispose(c); r.dispose(leaf); inner = peek(); } }); return a(); });
            c();
            go = true; a.set(2);
            const res = tx(() => c());
            return { res, inner, ...after(r) };
        });
    });
    it("cascade, COMPUTING child: the child's body pulls its stale owner, whose re-run disposes the running child", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(0), flag = r.signal(false);
            let C = null;
            const P = r.computed(() => { const v = a(); C = r.computed(() => (flag() ? P() : 0) + 100); return v; });
            P();
            const C1 = C; C1();
            a.set(1); flag.set(true);
            const res = tx(() => C1());
            return { res, c2: tx(() => C()), p: tx(() => P()), ...after(r) };
        });
        assert.equal(o.nc.leafChild | 0, 0);
    });
    it("cascade, a child that re-reads one source (a, b, a), then disposed by its owner's re-run", () => {
        diff(IB, IC, (M) => {
            const r = mk(M), t = r.signal(0), a = r.signal(1), b = r.signal(2);
            const outs = [];
            r.effect(() => { outs.push(a()); });   // a sub before the child's
            let ch = null;
            r.effect(() => { t(); ch = r.effect(() => { a(); b(); a(); }); });
            r.effect(() => { outs.push(a() + b()); });   // subs after the child's
            const n0 = node(ch);
            const res1 = tx(() => t.set(1)), res2 = tx(() => a.set(3)), res3 = tx(() => b.set(4));
            return { n0, res1, res2, res3, outs, ...after(r) };
        });
    });
    it("cascade, a child holding two adjacent links on one source (a, untrack(Y), a; Y disposed), disposed by its owner's re-run", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), t = r.signal(0), a = r.signal(1);
            const Y = r.computed(() => a() + 1);
            let X = null;
            r.effect(() => { t(); X = r.computed(() => a() + r.untrack(() => Y()) + a()); });
            const X1 = X, v1 = X1(), n1 = node(X1);
            r.dispose(Y);
            const res1 = tx(() => t.set(1));
            const res2 = tx(() => a.set(5));
            return { v1, deps: n1.deps.length, res1, res2, v2: tx(() => X()), ...after(r) };
        });
        assert.equal(o.c.deps, 2);
        assert.equal(o.nc.leafChild, 1);
    });
    it("top level: same shape, leaf disposed by r.dispose (kills M-READORD)", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1);
            const Y = r.computed(() => a() + 1);
            const X = r.computed(() => a() + r.untrack(() => Y()) + a());
            const v1 = X(), n1 = node(X);
            r.dispose(Y);
            r.dispose(X);
            return { v1, deps: n1.deps.length, res: tx(() => a.set(5)), ...after(r) };
        });
        assert.equal(o.c.deps, 2);
        assert.equal(o.nc.leafTop, 2);
    });
    it("re-run cursor path: effect reads [a, b], foreign Z subscribes a, re-run reads a, a -> [a1, a2]; Z disposed; top-level dispose (kills M-READORD)", () => {
        const o = diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1), b = r.signal(2);
            let k = 0;
            const E = r.effect(() => { a(); if (k++ === 0) b(); else a(); });
            const Z = r.computed(() => a() * 2); Z();
            const res0 = tx(() => a.set(2));
            const nE = node(E);
            r.dispose(Z);
            r.dispose(E);
            return { k, deps: nE.deps.length, res0, res: tx(() => a.set(5)), ...after(r) };
        });
        assert.equal(o.c.deps, 2);
        assert.equal(o.nc.leafTop, 2);
    });
    it("a node stranded dying (overflow at runDyingCleanup's entry), then a top-level leaf dispose (kills M-DYH)", () => {
        diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(1);
            let cl = 0;
            const E = r.effect(() => { a(); r.onCleanup(() => { cl++; }); });
            const leaf = r.computed(() => a()); leaf();
            arm("runDyingCleanup", 0);
            const res1 = tx(() => r.dispose(E));
            const hits = FI.hits; FI.site = "";
            const s1 = [res1, hits, cl, live(r), peek().dyingCount, node(E)];
            const res2 = tx(() => r.dispose(leaf));
            return [s1, [res2, cl, live(r), peek().dyingCount, node(E)], [tx(() => a.set(2)), cl, live(r), peek().dyingCount], after(r)];
        });
    });
    it("flushCur: a scheduler that throws after pulling the owner whose re-run disposes the running entry (kills the deletion of tryLeafDispose's flushCur line)", () => {
        // construction: review r1 probe scenario SFC (scratchpad rev1/probe.mjs)
        diff(IB, IC, (M) => {
            const r = mk(M), a = r.signal(0), z = r.signal(0);
            const log = []; let P = null, armed = false, gen = 0;
            const sch2 = (run) => { log.push("s2"); run(); };
            const sch = (run) => { log.push("s1"); if (armed) { armed = false; log.push("P" + P()); z.set(2); throw new Error("boom"); } run(); };
            P = r.computed(() => { const v = a(); gen++; r.effect(() => log.push("X" + gen + ":" + z()), { scheduler: gen === 1 ? sch : sch2 }); return v; });
            const o = [tx(() => P())];
            armed = true;
            o.push(tx(() => r.batch(() => { a.set(1); z.set(1); })), live(r), tx(() => z.set(3)), live(r), log.join(","));
            return o;
        });
    });
});
