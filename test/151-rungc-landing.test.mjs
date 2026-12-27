/**
 * rungc-163 landing rows (burst 3, rows A8-A11): the gaps no row of test/150 killed. Oracle: .handoff/rungc-163/b3/PLAN-DELTA-b3.md
 * item 8' and ASSERTIONS A8-A11 (probes: .handoff/rungc-split/probe/gaps.mjs G1-G3, .handoff/rungc-163/review-r3-probes/p2.mjs).
 * Every row is DIFFERENTIAL against test/fixtures/Signal-3c4f590e.js (the frozen reference; test/150 checks its sha) on the engine
 * under test (../Signal.js, or LS_ENGINE=<absolute Signal.js>), and, where the spec gives it, also pins the reference tuple as a
 * literal (copied from the logs of the reference run, gaps-r3-blackbox.log / gaps-r2.log / p2.out -- not from the engine).
 * A row titled "kills M-..." is red on that mutant (ids of .handoff/rungc-split/fuzz/mutants-t.json); other rows are regression pins.
 * Both texts get the same instrumentation: a peek installed where the pools are built (peekAt) and an entry hook at runDyingCleanup.
 * A11's GC part runs in a child of this file (self-spawn with --expose-gc, SIGKILL timeout).
 * A13 (burst 5): stats() kind counters after leaf disposals (kills X-KIND, tryLeafDispose `statSignals--` -> `statEffects--`);
 * its second row pins teardown descent only (r.dispose(owner) runs teardown, not cascadeLoop / the leaf path; ruling Q-B5-3).
 * Oracle: .handoff/rungc-163/b5/xkind/px.log and RULINGS-b5 Q-B5-2 (literals from the 3c4f590e run, not the engine).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const OVERRIDE = process.env.LS_ENGINE || "";
const ENGINE_PATH = OVERRIDE || fileURLToPath(new URL("../Signal.js", import.meta.url));
const FIXTURE_PATH = fileURLToPath(new URL("./fixtures/Signal-3c4f590e.js", import.meta.url));
const FROZEN_PATH = fileURLToPath(new URL("../.handoff/rungc-163/b3/before-51f142ea/Signal.js", import.meta.url));
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
const CHARGE = "tdBudget = 500000 + nodePool.length;", SECOND = "tdBudget + 500000 - ((nodeSeq - tdSeq) | 0)";
const one = (t, a, b) => { const n = t.split(a).length - 1; if (n !== 1) throw new Error("anchor x" + n + ": " + a.slice(0, 60)); return t.replace(a, b); };
let instance = 0;
const loadText = (t) => import("data:text/javascript;base64," + Buffer.from(t.replace(WATCH_LINE, "") + "\n// test/151 instance " + ++instance, "utf8").toString("base64"));
// the limit lowered at every charge site / second step (no count check: the frozen 51f142ea has a different number of sites)
const LEN = (t) => t.includes("nodePoolLen") ? "nodePoolLen" : "nodePool.length";
const lowerText = (t, low) => {
    const CH = CHARGE.replace("nodePool.length", LEN(t));
    if (!t.includes(CH) || !t.includes(SECOND)) throw new Error("budget anchors missing");
    return t.split(CH).join("tdBudget = " + low + " + " + LEN(t) + ";").split(SECOND).join("tdBudget + " + low + " - ((nodeSeq - tdSeq) | 0)");
};

// ---- A11 child (self-spawn): FinalizationRegistry on the scheduler fn and the scheduler thunk ------------------------------------------
if (process.argv[2] === "__a11child") {
    if (typeof globalThis.gc !== "function") { console.error("test/151 child: --expose-gc missing"); process.exit(6); }
    const M = await loadText(readFileSync(ENGINE_PATH, "utf8"));
    const live = { schedTop: 0, thunkTop: 0, schedChild: 0, thunkChild: 0 };
    const fr = new FinalizationRegistry((k) => { live[k]--; });
    const track = (o, k) => { live[k]++; fr.register(o, k); };
    function cycles(mode) {
        const r = M.createRegistry({ maxNodes: 64, maxLinks: 64 });
        const s = r.signal(0);
        for (let i = 0; i < 100; i++) {
            const sched = (run) => { track(run, "thunk" + mode); run(); };
            track(sched, "sched" + mode);
            if (mode === "Top") {
                const e = r.effect(() => { s(); }, { scheduler: sched });
                r.dispose(e);
            } else {
                // the scheduled leaf is a cascade child of p: tryLeafDispose from cascadeLoop frees it
                const p = r.effect(() => { r.effect(() => { s(); }, { scheduler: sched }); });
                r.dispose(p);
            }
        }
        return r;
    }
    const keep = [cycles("Top"), cycles("Child")];
    const tick = () => new Promise((res) => setTimeout(res, 10));
    for (let i = 0; i < 60 && (live.schedTop || live.thunkTop || live.schedChild || live.thunkChild); i++) { globalThis.gc(); await tick(); }
    console.log(JSON.stringify({ ...live, registries: keep.length }));
    process.exit(0);
}

if (OVERRIDE) console.log("# engine under test (LS_ENGINE): " + ENGINE_PATH);
const CAND = readFileSync(ENGINE_PATH, "utf8"), BEFORE = readFileSync(FIXTURE_PATH, "utf8");

// ---- instrumentation ------------------------------------------------------------------------------------------------------------------------
const GP = globalThis.__gp = { k: -1, at() { if (GP.k >= 0 && GP.k-- === 0) throw new RangeError("Maximum call stack size exceeded"); } };
const PEEK = "const linkPool = []; globalThis.__gp.peek = () => ({ dyingCount, tdWalks, tdOpen, tdFresh, tdBudget, tdSeq, nodeSeq, batchDepth, activeNodes, activeLinks, activeQueueLen });" +
    " globalThis.__gp.idx = (h) => { const n = liveNode(h); return n === undefined ? -1 : nodePool.indexOf(n); };" +
    " globalThis.__gp.slot = (i) => { const n = nodePool[i]; return { scheduler: n.scheduler, schedulerThunk: n.schedulerThunk, flags: n.flags }; };";
const SEGMENTS = (t) => t.includes("var seg = null;"), L0 = "        freeLinkHead = l0;\n    }\n";   // 1.6.3: nodes in segments, no linkPool array: the peek collects the eager links
const peekAt = (t, peek, put) => SEGMENTS(t) ? put(t, L0, L0 + "const linkPool = []; for (let l = freeLinkHead; l !== null; l = l.nextFree) linkPool.push(l);\n" +
    peek.replace("const linkPool = [];", "").replaceAll("nodePool.indexOf", "nodePool.flat().indexOf").replaceAll(", nodePool)", ", nodePool.flat())").replaceAll("nodePool[i]", "nodePool.flat()[i]")) : put(t, "const linkPool = [];", peek);
function instrument(text, low) {
    let t = low === undefined ? text : lowerText(text, low);
    t = one(t, "function runDyingCleanup(node, errs) {", "function runDyingCleanup(node, errs) { globalThis.__gp.at();");
    return peekAt(t, PEEK, one);
}
const mods = new Map();
async function mod(which, low) {
    const key = which + ":" + low;
    if (!mods.has(key)) mods.set(key, await loadText(instrument(which === "B" ? BEFORE : CAND, low)));
    return mods.get(key);
}
const ef = (e) => e && Array.isArray(e.errors) ? "AGG[" + e.errors.map(ef).join(",") + "]" : (e && e.name) + ":" + String(e && e.message).replace(/\(.*\)/, "").slice(0, 50);
const tr = (f) => { try { const v = f(); return v === undefined || typeof v === "function" ? "ok" : "ok=" + v; } catch (e) { return "THROW " + ef(e); } };
const live = (r) => { const s = r.stats(); return s.activeNodes + "/" + s.activeLinks; };

// ---- G1 / G2 / G3 programs (gaps.mjs, verbatim; the fresh-budget peek is left out: the tuple is the black-box one) -------------------------
function g1(M, m1, m2) {
    // a write re-runs O1 then O2 in ONE flush of A; each re-run's cascade disposes a child whose cleanup creates m effects under the
    // re-running owner (torn down in the same walk). O1's body disposes a leaf of registry B at B's depth 0: that ends the shared budget
    // operation (3c4f590e: B's bracket flush end), so O2's walk opens a fresh budget.
    const A = M.createRegistry({ onCapacityExceeded: "grow", maxNodes: 64, maxLinks: 256 });
    const B = M.createRegistry({ maxNodes: 8, maxLinks: 8 });
    const sB = B.signal(0), leafB = B.effect(() => { sB(); });
    const t = A.signal(0), out = [];
    const mk = (n, first) => { let o; return A.effect(() => {
        o = A.getOwner();
        if (t() === 0) A.effect(() => { A.onCleanup(() => { for (let i = 0; i < n; i++) A.runWithOwner(o, () => A.effect(() => {})); }); });
        else if (first) out.push("b " + tr(() => B.dispose(leafB)));
    }); };
    mk(m1, true); mk(m2, false);
    out.push("set " + tr(() => t.set(1)));
    out.push(live(A) + " " + live(B));
    return out.join(" | ");
}
function parked(r, l) {
    const e = r.effect(() => { r.effect(() => { r.onCleanup(() => { l.push("k"); }); }); r.onCleanup(() => { l.push("o"); }); });
    GP.k = 0; const q = tr(() => r.dispose(e)); GP.k = -1;
    return { e, q };
}
function g2(M) {
    const r = M.createRegistry({ maxNodes: 16, maxLinks: 16 }), l = [];
    const x = r.signal(1); r.dispose(x);
    const y = r.signal(2);                        // takes x's slot
    const p = parked(r, l);
    const pk = GP.peek();
    const q = tr(() => r.dispose(x));             // stale handle, dyingHead !== null
    const yv = tr(() => y());
    return [p.q, "dying " + pk.dyingCount, "stale " + q, "y " + yv, "log " + l.join(), live(r), "dying " + GP.peek().dyingCount].join(" | ");
}
function g3(M) {
    const r = M.createRegistry({ maxNodes: 16, maxLinks: 16 }), l = [];
    const p = parked(r, l);
    let inner = "-";
    const w = r.effect(() => { r.effect(() => { r.onCleanup(() => { const pk = GP.peek(); inner = "walks " + pk.tdWalks + " " + tr(() => r.dispose(p.e)) + " log " + l.join(); }); }); });
    const q = tr(() => r.dispose(w));
    return [p.q, inner, "outer " + q, "log " + l.join(), live(r), "dying " + GP.peek().dyingCount].join(" | ");
}

// the sweep of gaps.mjs: lowered limit x walk sizes (m1 x m2 effects created by the two cascades)
const SW = [];
for (const low of [50, 1000, 3000]) for (const m1 of [0, 600, 1100, 2400]) for (const m2 of [600, 1100, 1600, 2600, 4000]) SW.push([low, m1, m2]);

describe("[A8] G1: a leaf disposed at depth 0 of another registry ends the shared budget operation", () => {
    it("kills M-FRESH: the 60-row sweep tuple (low x m1 x m2) equals 3c4f590e", async () => {
        let diffs = 0, throws = 0;
        for (const [low, m1, m2] of SW) {
            const c = g1(await mod("C", low), m1, m2), b = g1(await mod("B", low), m1, m2);
            assert.equal(c, b, "G1 low " + low + " m " + m1 + "/" + m2 + ": engine differs from 3c4f590e");
            if (b.includes("THROW")) throws++;
            diffs += c === b ? 0 : 1;
        }
        assert.equal(SW.length, 60);
        assert.equal(diffs, 0);
        assert.ok(throws > 0 && throws < SW.length, "coverage floor: the sweep must hold both a budget-exceeded and a fresh-budget row (" + throws + " throws)");
    });
    it("kills M-FRESH: low 1000, m 600/1100 reference literal (gaps-r3-blackbox.log): the second walk gets a FRESH budget, set does not throw", async () => {
        assert.equal(g1(await mod("B", 1000), 600, 1100), "b ok | set ok | 3/2 1/0");
        assert.equal(g1(await mod("C", 1000), 600, 1100), "b ok | set ok | 3/2 1/0");
    });
    it("regression pin: low 50, m 0/1100 reference literal (gaps-r2.log): budget exceeded -> CycleError, same live counts", async () => {
        const want = "b ok | set THROW Error:CycleError: dispose did not settle  | 3/2 1/0";
        assert.equal(g1(await mod("B", 50), 0, 1100), want);
        assert.equal(g1(await mod("C", 50), 0, 1100), want);
    });
});

describe("[A9] G2 / G3: a stale handle disposed while a cut-short teardown exists", () => {
    const G2 = "THROW RangeError:Maximum call stack size exceeded | dying 2 | stale ok | y ok=2 | log  | 3/0 | dying 2";
    it("kills M-STALE-FLAGS: the new resident of the freed slot keeps its flags / gen / value; the cut teardown stays parked (equals 3c4f590e)", async () => {
        const b = g2(await mod("B")), c = g2(await mod("C"));
        assert.equal(b, G2, "reference literal (gaps-r2.log)");
        assert.equal(c, b);
    });
    it("G2 new resident: activeNodes / activeLinks 3/0, dyingCount 2 before and after, cleanup log empty (parsed from the tuple)", async () => {
        const f = g2(await mod("C")).split(" | ");
        assert.deepEqual(f.slice(1), ["dying 2", "stale ok", "y ok=2", "log ", "3/0", "dying 2"]);
    });
    it("G3 (M-STALE-TDW is EQUIVALENT, expected to survive): stale dispose of the dying node inside an open walk equals 3c4f590e", async () => {
        const want = "THROW RangeError:Maximum call stack size exceeded | walks 1 ok log  | outer ok | log k,o | 0/0 | dying 0";
        assert.equal(g3(await mod("B")), want, "reference literal (gaps-r2.log)");
        assert.equal(g3(await mod("C")), want);
    });
});

// ---- A10: p2 (review r3 Q2R), verbatim shape ------------------------------------------------------------------------------------------------
const PEEK2 = "const linkPool = [];\nglobalThis.__pk = () => ({ batchDepth, tdWalks, tdOpen, tdFresh, tdBudget, tdSeq, nodeSeq, activeNodes, activeLinks });";
async function loadP2(text, low) {
    let t = peekAt(text.replace(WATCH_LINE, ""), PEEK2, one);
    if (low) t = lowerText(t, low);
    return import("data:text/javascript;base64," + Buffer.from(t + "\n//p2 " + ++instance).toString("base64"));
}
const ef2 = (e) => e && Array.isArray(e.errors) ? "AGG[" + e.errors.map(ef2).join(",") + "]" : (e && e.name) + ":" + String(e && e.message).slice(0, 80);
async function p2(text, low, N, kind) {
    const M = await loadP2(text, low);
    const r = M.createRegistry({ onCapacityExceeded: "grow", maxNodes: 1024, maxLinks: 4096 });
    const out = [];
    const s = r.signal(0);
    let first = true;
    const C2 = r.computed(() => {
        s();
        r.effect(() => { r.onCleanup(() => {
            if (!first) return;
            first = false;
            try { r.destroy(); } catch (e) { out.push("destroy threw " + ef2(e)); }
            for (let i = 0; i < N; i++) r.signal(i);
            const a = r.signal(1);
            const leaf = kind === "sig" ? r.signal(3) : r.computed(() => a() + 1);
            if (kind !== "sig") leaf();
            const st = globalThis.__pk();
            out.push("pre x=" + (st.nodeSeq - st.tdSeq) + " budget=" + st.tdBudget + " walks=" + st.tdWalks + " bd=" + st.batchDepth);
            try { r.dispose(leaf); out.push("dispose ok"); } catch (e) { out.push("dispose THREW " + ef2(e)); }
            const q = globalThis.__pk();
            out.push("post active=" + q.activeNodes + "/" + q.activeLinks + " leafLive=" + (r.nodeId ? String(r.nodeId(leaf)) : "?"));
        }); });
        return 2;
    });
    C2();
    s.set(1);
    try { C2(); out.push("read ok"); } catch (e) { out.push("read THREW " + ef2(e)); }
    return out;
}
// p2.out: the 3c4f590e (BASE) lines throw this CycleError at the leaf dispose; 51f142ea (HEAD lines) printed "dispose ok"
const CYC = "dispose THREW Error:CycleError: dispose did not settle (a cleanup or listener keeps adding children ";
describe("[A10] p2 (Q2R): destroy() in a top-level cascade child's cleanup, then a leaf dispose at depth 0 with the budget exhausted", () => {
    for (const kind of ["comp", "sig"]) {
        const WANT = ["pre x=8002 budget=6024 walks=1 bd=0", CYC, "post active=8001/0 leafLive=undefined", "read ok"];
        it("kills M-TDW (`tdWalks === 0 &&` dropped): low 5000, N 8000, " + kind + " leaf: output equals 3c4f590e (p2.out BASE literal: dispose THREW CycleError; the mutant disposes ok)", async () => {
            const b = await p2(BEFORE, 5000, 8000, kind), c = await p2(CAND, 5000, 8000, kind);
            assert.deepEqual(b, WANT, "reference literal (p2.out BASE lines)");
            assert.deepEqual(c, b);
        });
        it("must-fail control: frozen 51f142ea differs from 3c4f590e on the same program (" + kind + " leaf: 51f142ea disposes ok where 3c4f590e throws CycleError)", { skip: !existsSync(FROZEN_PATH) && "no .handoff/ (CI): frozen copy absent" }, async () => {
            const f = await p2(readFileSync(FROZEN_PATH, "utf8"), 5000, 8000, kind);
            assert.notDeepEqual(f, await p2(BEFORE, 5000, 8000, kind));
            assert.equal(f[1], "dispose ok", "p2.out HEAD lines (51f142ea)");
        });
    }
    it("kills M-TDW at the REAL limit (low 0, N 503000, computed leaf): output equals 3c4f590e (p2.out literal)", async () => {
        const WANT = ["pre x=503002 budget=501024 walks=1 bd=0", CYC, "post active=503001/0 leafLive=undefined", "read ok"];
        const b = await p2(BEFORE, 0, 503000, "comp"), c = await p2(CAND, 0, 503000, "comp");
        assert.deepEqual(b, WANT);
        assert.deepEqual(c, b);
    });
});

// ---- A11: the freed slot drops the scheduler fn and the thunk ---------------------------------------------------------------------------------
async function slotsAfter(M, mode) {
    const r = M.createRegistry({ maxNodes: 64, maxLinks: 64 });
    const s = r.signal(0), sched = (run) => { run(); };
    let h, idx, pre;
    if (mode === "top") {
        h = r.effect(() => { s(); }, { scheduler: sched });
        idx = globalThis.__gp.idx(h);
        pre = globalThis.__gp.slot(idx);
        r.dispose(h);
    } else {
        let child;
        h = r.effect(() => { child = r.effect(() => { s(); }, { scheduler: sched }); });
        idx = globalThis.__gp.idx(child);
        pre = globalThis.__gp.slot(idx);
        r.dispose(h);
    }
    const post = globalThis.__gp.slot(idx);
    return { pre: [pre.scheduler === sched, typeof pre.schedulerThunk], post: [post.scheduler, post.schedulerThunk], live: live(r) };
}
describe("[A11] a disposed scheduled leaf effect leaves no scheduler / schedulerThunk in the pooled slot", () => {
    for (const mode of ["top", "child"]) {
        it("kills M-SCHED and M-THUNK (" + mode + (mode === "top" ? " level: tryLeafDispose from disposeGuarded" : " cascade child: tryLeafDispose from cascadeLoop") + "): slot.scheduler === undefined and slot.schedulerThunk === undefined (equals 3c4f590e)", async () => {
            const b = await slotsAfter(await mod("B"), mode), c = await slotsAfter(await mod("C"), mode);
            assert.deepEqual(b.pre, [true, "function"], "precondition on the reference: the live effect holds both");
            assert.deepEqual(c.pre, [true, "function"], "precondition on the engine");
            assert.deepEqual(b.post, [undefined, undefined]);
            assert.deepEqual(c.post, [undefined, undefined]);
            assert.deepEqual(c, b);
        });
    }
    it("kills M-SCHED / M-THUNK (GC): 100 cycles top level + 100 as a cascade child, gc: no scheduler fn and no thunk left alive (child of this file, --expose-gc)", () => {
        const r = spawnSync(process.execPath, ["--expose-gc", "--max-old-space-size=256", SELF, "__a11child"],
            { env: process.env, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL" });
        assert.equal(r.status, 0, "child failed: " + r.stderr + " signal " + r.signal);
        const line = r.stdout.trim().split("\n").filter((x) => x.startsWith("{")).pop();
        assert.deepEqual(JSON.parse(line), { schedTop: 0, thunkTop: 0, schedChild: 0, thunkChild: 0, registries: 2 });
    });
});

// ---- A12: M-QLEN -- a queue stranded by a flush CycleError, then a top-level leaf dispose --------------------------------------------------------
// Program: .handoff/rungc-163/fuzz/b3/g/qlen.mjs. Expected values are the 3c4f590e run (g/qlen.log) and are asserted as literals AND
// as equality with the reference; the same tuple was re-probed on both builds before being written in.
async function qlen(M) {
    const r = M.createRegistry({ maxNodes: 64, maxLinks: 64 }), log = [];
    const x = r.signal(0), leaf = r.effect(() => { x(); });
    const s = r.signal(0), t = r.signal(0); let armed = false;
    r.effect(() => { const v = s(); log.push("qa " + v); if (armed) t.set((v + 1) & 0xFFFF); });
    r.effect(() => { const v = t(); log.push("qb " + v); if (armed) s.set((v + 1) & 0xFFFF); });
    armed = true;
    let flush = "none";
    try { s.set(1); } catch (e) { flush = String(e && e.message).slice(0, 11); log.push("flush threw"); }
    armed = false;
    const n0 = log.length, pk = globalThis.__gp.peek(), queued = pk.activeQueueLen, bd = pk.batchDepth;
    r.dispose(leaf);
    const st = r.stats();
    return { flush, n0, queued, bd, runs: log.slice(n0), activeNodes: st.activeNodes, effects: st.effects };
}
describe("[A12] M-QLEN: a queue stranded by a flush CycleError, then a top-level leaf dispose", () => {
    it("precondition: the flush threw a CycleError, the pre-dispose log length is 103 and the effect queue is non-empty (white-box activeQueueLen, equal to 3c4f590e)", async () => {
        const b = await qlen(await mod("B")), c = await qlen(await mod("C"));
        assert.deepEqual([c.flush, c.n0, c.queued, c.bd], ["CycleError:", 103, 1, 0]);
        assert.deepEqual([b.flush, b.n0, b.queued, b.bd], ["CycleError:", 103, 1, 0]);
    });
    it("kills M-QLEN: the dispose runs exactly [\"qa 101\"] (the stranded queue is drained, equal to 3c4f590e)", async () => {
        const b = await qlen(await mod("B")), c = await qlen(await mod("C"));
        assert.deepEqual(b.runs, ["qa 101"]);
        assert.deepEqual(c.runs, ["qa 101"]);
        assert.deepEqual(c.runs, b.runs);
    });
    it("stats after the dispose: activeNodes 5, effects 2 (equal to 3c4f590e)", async () => {
        const b = await qlen(await mod("B")), c = await qlen(await mod("C"));
        assert.deepEqual([b.activeNodes, b.effects], [5, 2]);
        assert.deepEqual([c.activeNodes, c.effects], [5, 2]);
    });
});

// ---- A13: X-KIND -- stats() kind counters after leaf disposals ----------------------------------------------------------------------------------
// tuple = signals/computeds/effects/activeNodes/activeLinks (literals: .handoff/rungc-163/b5/xkind/px.log, identical on 3c4f590e and the engine)
const kinds = (r) => { const s = r.stats(); return [s.signals, s.computeds, s.effects, s.activeNodes, s.activeLinks].join("/"); };
function xkindTop(M) {
    const r = M.createRegistry({ maxNodes: 64, maxLinks: 64 });
    const a = r.signal(1), s = r.signal(0), c = r.computed(() => a() + 1), e = r.effect(() => { a(); });
    c();
    const out = [kinds(r)];
    r.dispose(s); out.push(kinds(r));   // an unobserved signal is a leaf; signals are never owned, so only a top-level dispose reaches it
    r.dispose(c); out.push(kinds(r));
    r.dispose(e); out.push(kinds(r));
    return out;
}
function xkindCascade(M) {
    const r = M.createRegistry({ maxNodes: 64, maxLinks: 64 });
    const a = r.signal(1);
    const own = r.effect(() => { r.signal(0); const c = r.computed(() => a() + 1); c(); r.effect(() => { a(); }); });
    const out = [kinds(r)];
    r.dispose(own); out.push(kinds(r));
    return out;
}
describe("[A13] X-KIND: stats() kind counters after leaf disposals, and a teardown-descent pin", () => {
    it("kills X-KIND: top-level dispose of an unobserved signal, then a computed, then an effect: stats kinds 2/1/1/4/2 -> 1/1/1/3/2 -> 1/0/1/2/1 -> 1/0/0/1/0 (equal to 3c4f590e)", async () => {
        const want = ["2/1/1/4/2", "1/1/1/3/2", "1/0/1/2/1", "1/0/0/1/0"];
        const b = xkindTop(await mod("B")), c = xkindTop(await mod("C"));
        assert.deepEqual(b, want, "reference literal (px.log, 3c4f590e)");
        assert.deepEqual(c, want);
        assert.deepEqual(c, b);
    });
    it("regression pin: owner dispose (computed + effect children torn down by teardown, not the leaf path; Q-B5-3): 2/1/2/5/3 -> 2/0/0/2/0 (equal to 3c4f590e)", async () => {
        const want = ["2/1/2/5/3", "2/0/0/2/0"];
        const b = xkindCascade(await mod("B")), c = xkindCascade(await mod("C"));
        assert.deepEqual(b, want, "reference literal (px.log, 3c4f590e)");
        assert.deepEqual(c, want);
        assert.deepEqual(c, b);
    });
});
