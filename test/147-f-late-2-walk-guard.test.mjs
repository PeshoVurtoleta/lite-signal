/**
 * F-LATE-2 (LEDGER #143, 1.6.1): the dispose walk guard. Written from SPEC Behaviour B1-B6 and the control, not from the engine code.
 *
 * Oracles (no value is copied from a run of the guarded engine):
 *   - B1: a walk takes at most 100000 + P steps, P = pool length at walk start (stats().linkPoolPopulation / nodePoolPopulation); the next
 *     step throws MSG. With one callback per step the number of callbacks is therefore exactly 100000 + P (low-bound copy: 2000 + P).
 *   - B2: state after the throw == state after the same program whose callback throws at round 5 (the #56 case, mode "boom").
 *   - B3: a throw takes 1000 steps (low-bound copy: 20 steps = 40 units, the walk counts by 2) from every open walk. An outer walk whose
 *     first callback swallows T throws is at step 2 with budget (B - 20 T): it throws at step 2 iff 2 > B - 20 T, B = 2000 + P,
 *     i.e. iff 20 T > 1998 + P. (Real bound: 1000 T > 99998 + P; with the default pools (4096 links / 1024 nodes): dep walk 104 pass, 105 throw; child walk
 *     101 pass, 102 throw.)
 *   - B4/B6: a walk that stays inside the bound, and everything below it, equals the CONTROL = the live text with both guard lines removed.
 *   - B5: one callback that gives the node 150000 links / children does throw.
 * Mutants: [edit of the low-bound copy, killing row]. The runner returns the names of the failing rows of a named row set on a text.
 * NODE-ORDER: every row loads its own module instance (a unique comment line), so the module counter starts at 0 in each row.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ENGINE = readFileSync(new URL("../Signal.js", import.meta.url), "utf8");
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
const MSG = "CycleError: dispose did not settle (a cleanup or listener keeps adding dependencies or children to the node)";

// ---- text edits: exactly one match, or the test fails ---------------------------------------------------------------------------------------
function rep(t, from, to, n = 1) {
    const p = t.split(from);
    assert.equal(p.length, n + 1, "anchor matched " + (p.length - 1) + " times (want " + n + "): " + from.slice(0, 90));
    return p.join(to);
}
let instance = 0;
const load = (t) => import("data:text/javascript;base64," + Buffer.from(rep(t, WATCH_LINE, "") + "\n// instance " + (++instance), "utf8").toString("base64"));

const DEP_START = "let left = walkDebt + 2 * (100000 + linkPool.length), dLink;";
const CHILD_START = "let child, left = walkDebt + 2 * (100000 + nodePool.length);";
const STEP = "if ((left -= 2) < walkDebt) throwWalkCycle();";
const DEP_HEAD = "(dLink = node.headDep) !== null) {\n            " + STEP + "\n";
const CHILD_HEAD = "disposed this node\n                " + STEP + "\n";
const DEBT_ADD = "walkDebt += 2000;";
const DEBT_VAR = "var walkDebt = 0;";

// CONTROL: both guard lines removed (the engine as before F-LATE-2 as far as the loops go)
const CONTROL = rep(rep(ENGINE, DEP_HEAD, "(dLink = node.headDep) !== null) {\n"), CHILD_HEAD, "disposed this node\n");
// LOW: bound 100000 -> 2000, debt 2000 -> 40 (units; 20 steps): the same ratio 100 throws per walk
const LOW = rep(rep(rep(ENGINE, DEP_START, DEP_START.replace("100000", "2000")), CHILD_START, CHILD_START.replace("100000", "2000")), DEBT_ADD, "walkDebt += 40;");
const BOUND = 2000;
const withPreset = (t, n) => rep(t, DEBT_VAR, "var walkDebt = " + n + ";");

// ---- small helpers ---------------------------------------------------------------------------------------------------------------------------
const em = (e) => e === undefined ? "undef" : e instanceof AggregateError ? "AGG[" + e.errors.length + ": " + em(e.errors[0]) + "] " + e.message : String(e && e.message);
const tr = (f) => { try { f(); return "none"; } catch (e) { return em(e); } };
const val = (f) => { try { return "v:" + f(); } catch (e) { return "t:" + em(e); } };
const reg = (K, o) => K.createRegistry(Object.assign({ prealloc: "lazy", maxNodes: 1 << 21, maxLinks: 1 << 22 }, o));
const counts = (r) => { const s = r.stats(); return { signals: s.signals, computeds: s.computeds, effects: s.effects, activeNodes: s.activeNodes, activeLinks: s.activeLinks }; };
const snapState = (r) => { const e = tr(() => r.snapshot()); return e.includes("not settled") || e.includes("torn") ? "SNAP " + e : "snap ok"; };
// healthy: no bracket open (a plain write runs an effect at once), a batch reverts, observer / owner are back, a new disposal works
function health(r) {
    const x = r.signal(0), s = [], C = r.computed(() => x() + 1), E = r.effect(() => { s.push(C()); });
    x.set(1); const a = s.join(); r.batch(() => { x.set(5); x.set(1); }); const b = s.join();
    r.dispose(E); r.dispose(C); r.dispose(x);
    return a === "1,2" && b === "1,2" && !r.isTracking() && r.getOwner() == null ? "health ok" : "SICK " + a + " / " + b + " track " + r.isTracking() + " owner " + (r.getOwner() != null);
}

// ---- G1: the state rows (rewritten from probe rowsG.mjs) ---------------------------------------------------------------------------------------
const SITES = ["disc", "kid", "op4", "grow"];
const CTX = ["top", "batch", "flush", "cascade", "rerunC", "rerunE", "ownC", "ownE", "scope", "reset", "self"];
const G1_CAP = 9000;
// disc / op4 with an own re-run: the callback never runs; kid with an own re-run, and every self-dispose: the callback's re-read of the computing N throws CycleError at once:
// the control does not loop there
const NOLOOP = (site, ctx) => site !== "grow" && (ctx === "ownC" || ctx === "ownE" || ctx === "self");
const ZERO = { signals: 0, computeds: 0, effects: 0, activeNodes: 0, activeLinks: 0 };
const SCOPE_BASE = { signals: 0, computeds: 0, effects: 1, activeNodes: 1, activeLinks: 0 };   // the scope owner is an effect node
// a throwing CHILD cleanup (kid / grow sites, mode boom) leaves that child detached but live: one orphan effect. The guard throws between two steps, nothing is in flight.
const ORPHAN = { signals: 0, computeds: 0, effects: 1, activeNodes: 1, activeLinks: 0 };

// mode "boom": the callback throws once, at round 5, then stops. mode "loop": the callback never stops (until the probe cap).
function stateRow(K, mode, site, eff, ctx, CAP, tail) {
    const r = reg(K), a = r.signal(0), b = r.signal(0), t = r.signal(0);
    let c = 0, on = false, h = null, N = null, busy = false, O = null, seen, selfKill = false, go = null, shrink = false;
    const kids = [];
    const kid = () => { kids.push(r.effect(() => { r.onCleanup(act); })); };
    function act() {
        if (!on || c >= CAP) return;
        c++;
        if (site === "grow") r.runWithOwner(N, kid);
        else { b.set(c); if (eff) h(); else N.peek(); }
        if (mode === "boom" && c === 5) { on = false; throw new Error("BOOM"); }
    }
    const body = () => {
        if (site === "kid" || site === "grow") kid();
        if (!shrink) { t(); a(); }
        const v = seen = b();
        if (selfKill) { selfKill = false; on = true; r.dispose(N); }
        return v;
    };
    const make = () => {
        if (eff) { N = r.effect(body, { scheduler: (x) => { h = x; } }); h(); }
        else { N = r.computed(body); r.untrack(N); }
    };
    if (ctx === "cascade" || ctx === "rerunE") {
        O = r.effect(() => { t(); if (!N) make(); r.effect(() => { r.onCleanup(() => {}); }); });
    } else if (ctx === "rerunC") {
        O = r.computed(() => { if (!N) make(); return t(); }); O();
    } else if (ctx === "scope") {
        go = r.createScope((d) => { make(); return d; });
    } else make();
    const D = eff ? null : r.computed(() => N() * 10);
    if (D) D();
    if (ctx === "flush") r.effect(() => { if (t()) r.untrack(() => r.dispose(N)); });
    if (site === "disc") r.observeObservers(a, { onDisconnect: act });
    if (site === "op4") r.onGraphMutation((o) => { if (o !== 4 || busy) return; busy = true; try { act(); } finally { busy = false; } });
    if (ctx !== "self") on = true;
    const err = tr(() => {
        switch (ctx) {
            case "top": return r.dispose(N);
            case "batch": return r.batch(() => r.dispose(N));
            case "flush": return t.set(1);
            case "cascade": return r.dispose(O);
            case "rerunE": return t.set(1);
            case "rerunC": t.set(1); return O();
            case "ownE": case "ownC": t.set(1); return eff ? h() : N();
            case "scope": return typeof go === "function" ? go() : go.dispose();
            case "reset": return r.reset();
            case "self": selfKill = true; b.set(1); return eff ? h() : N();
        }
    });
    on = false; selfKill = false;
    const live = r.nodeId(N) !== undefined, end = c >= CAP ? "HIT" : "ended";
    const snap = snapState(r), hl = health(r);
    // a re-run that reads only b unlinks the head deps (uses the prevDep of the new head); then every child that is left is disposed (prevOwned of the new head)
    // tail "plain": the rows end by disposing the nodes (an orphan child shows in the final counts). tail "kids": the child handles are disposed while N still owns them.
    shrink = true; b.set(888); if (h) tr(h); else tr(N);
    const shrunk = { snap: snapState(r), links: r.stats().activeLinks };
    let kidsGone = null;
    if (tail === "kids") { for (const k of kids) tr(() => r.dispose(k)); kidsGone = { snap: snapState(r), counts: counts(r) }; }
    b.set(777); if (h) tr(h); else tr(N);
    const after = live ? (eff ? seen : val(N)) : "gone", dv = D ? val(D) : "-";
    let extra = 0;
    for (; extra < 3; extra++) {
        let failed = 0;
        for (const x of [O, N, D]) if (x && tr(() => r.dispose(x)) !== "none") failed = 1;
        if (!failed) break;
    }
    if (typeof go === "function") tr(go);
    for (const s of [a, b, t]) r.dispose(s);
    if (ctx === "flush") tr(() => r.reset());
    return { end, cb: c, err, state: { live, snap, health: hl, shrunk, kidsGone, after, derived: dv, extraDisposes: extra, final: counts(r) } };
}
// ruled differences between a loop row and its boom row beyond the callback count: (1) the error of grow/reset (100 guarded rounds, an AggregateError of 100 CycleErrors);
// (2) the orphan child of a throwing child cleanup (boom only); (3) the scope owner node that stays in the counts of the scope rows (both modes)
function g1Row(text, site, eff, ctx) {
    return async () => {
        // reset() has its own 100-round bound (maxFlushPasses): a growing cleanup is cut by the guard in each round, so up to 100 walks end
        const resetGrow = site === "grow" && ctx === "reset", cap = resetGrow ? 3000000 : G1_CAP;
        const K = await load(text), Kc = await load(CONTROL);
        // the reference state comes from the CONTROL text; the boom row of the engine under test must equal it (B6: below the bound nothing differs)
        const boom = stateRow(Kc, "boom", site, eff, ctx, G1_CAP, "plain"), loop = stateRow(K, "loop", site, eff, ctx, cap, "plain");
        assert.deepEqual(stateRow(K, "boom", site, eff, ctx, G1_CAP, "plain"), boom, "B6: boom row equals the control's");
        assert.equal(boom.end, "ended"); assert.equal(boom.cb, 5);
        assert.equal(loop.end, "ended", "the loop did not end: " + loop.cb + " callbacks");
        assert.ok(loop.cb > 0);
        if (resetGrow) assert.ok(loop.err.startsWith("AGG[100: " + MSG + "] [lite-signal] reset: cleanups kept creating nodes ("), loop.err);   // ruled exception (G1_EXCEPTIONS)
        else assert.equal(loop.err, boom.err.split("BOOM").join(MSG), "error text");
        const base = ctx === "scope" ? SCOPE_BASE : ZERO;
        assert.deepEqual(loop.state.final, base, "B2: after the second dispose everything is gone (the baseline)");
        if (site === "kid" || site === "grow") assert.ok(JSON.stringify(boom.state.final) === JSON.stringify(base) || JSON.stringify(boom.state.final) === JSON.stringify({ ...base, effects: base.effects + 1, activeNodes: base.activeNodes + 1 }));
        else assert.deepEqual(boom.state.final, base);
        if (resetGrow) { assert.equal(loop.state.snap, "snap ok"); assert.equal(loop.state.health, "health ok"); }   // exception (1): reset gives up after 100 rounds, nodes stay
        else assert.deepEqual({ ...loop.state, final: base }, { ...boom.state, final: base });
        // tail "kids": the children are disposed one by one while N owns them (the list pointers of the new head must be sound)
        const boomK = stateRow(Kc, "boom", site, eff, ctx, G1_CAP, "kids"), loopK = stateRow(K, "loop", site, eff, ctx, cap, "kids");
        assert.deepEqual(stateRow(K, "boom", site, eff, ctx, G1_CAP, "kids"), boomK, "B6 (kids tail)");
        assert.equal(loopK.end, "ended");
        if (!resetGrow) assert.deepEqual({ snap: loopK.state.snap, shrunk: loopK.state.shrunk, kidsGone: loopK.state.kidsGone }, { snap: boomK.state.snap, shrunk: boomK.state.shrunk, kidsGone: boomK.state.kidsGone });
    };
}
function g0Row(site, eff, ctx) {   // on the CONTROL every loop row reaches the probe's own cap
    return async () => {
        const K = await load(CONTROL), loop = stateRow(K, "loop", site, eff, ctx, G1_CAP);
        assert.equal(loop.end, "HIT"); assert.equal(loop.cb, G1_CAP);
    };
}

// ---- G2: exact number of callbacks (one callback per step) -------------------------------------------------------------------------------------
// disc / op4: N reads a and x, both sources report every freed link; each callback writes x and re-reads N (the list stays 2 long).
// kid: N creates one child with a cleanup per run; each cleanup rewrites x and re-reads N. grow: each cleanup adds one child to N.
function exactRow(text, site, bound, growth) {
    return async () => {
        const K = await load(text), r = reg(K), a = r.signal(0), x = r.signal(0), cap = bound + 20000, keep = [];
        const base = counts(r);
        let c = 0, on = false, busy = false, N;
        const kid = () => r.effect(() => { r.onCleanup(act); });
        function act() {
            if (!on || c >= cap || busy) return;
            busy = true; try { step(); } finally { busy = false; }
        }
        function step() {
            c++;
            if (growth && c <= 1500) { keep.push(r.effect(() => { x(); })); }   // the pools grow while the walk runs
            if (site === "grow") r.runWithOwner(N, kid); else { x.set(c); N.peek(); }
        }
        N = r.computed(() => { if (site === "kid" || site === "grow") kid(); if (site === "disc" || site === "op4") a(); return x(); });
        N();
        if (site === "disc") { r.observeObservers(a, { onDisconnect: act }); r.observeObservers(x, { onDisconnect: act }); }
        if (site === "op4") r.onGraphMutation((o) => { if (o === 4) act(); });
        const before = counts(r), s = r.stats();
        const P = (site === "disc" || site === "op4") ? s.linkPoolPopulation : s.nodePoolPopulation;
        on = true;
        const err = tr(() => r.dispose(N));
        const callbacks = c;
        on = false;
        assert.equal(err, MSG);
        assert.equal(callbacks, bound + P, "callbacks");
        assert.notEqual(r.nodeId(N), undefined, "the node stays live");
        assert.equal(tr(() => r.dispose(N)), "none");
        assert.equal(r.nodeId(N), undefined);
        for (const h of keep) r.dispose(h);
        // 2 signals and nothing else: the baseline taken before N existed (the signals a and x), plus the kept readers disposed above
        assert.deepEqual(counts(r), base);
        assert.ok(before.activeNodes > base.activeNodes);
    };
}

// ---- G3: nested walks that swallow ---------------------------------------------------------------------------------------------------------------
const SW_CAP = 6000;
function looper(R, st) {   // st.on shared; each looper has its own count
    const a = R.signal(0), b = R.signal(0), N = R.computed(() => { a(); return b(); }), me = { n: 0 };
    N();
    R.observeObservers(a, { onDisconnect() { if (!st.on || me.n >= SW_CAP) return; me.n++; b.set(b.peek() + 1); N.peek(); } });
    N.me = me;
    return N;
}
// the outer walk (dep walk or child walk) has 2 steps; at step 1 its callback disposes T loopers and swallows every throw
async function buildSwallow(text, mode, T) {
    const K = await load(text), R = reg(K, { maxNodes: 2048, maxLinks: 512 }), RB = mode === "dep2" ? reg(K, { maxNodes: 2048, maxLinks: 512 }) : R;
    const st = { on: false }, loopers = []; const w = { caught: 0, fired: false };
    for (let i = 0; i < T; i++) loopers.push(looper(RB, st));
    const swallow = () => { if (w.fired) return; w.fired = true; for (const N of loopers) try { RB.dispose(N); } catch (e) { if (e.message === MSG) w.caught++; } };
    let outer;
    if (mode === "child") {
        outer = R.computed(() => { R.effect(() => { R.onCleanup(() => {}); }); R.effect(() => { R.onCleanup(swallow); }); R.effect(() => { R.onCleanup(() => {}); }); return 0; });
        outer();   // 3 children, the swallowing one in the middle: its callback runs at step 2 (any pop order), step 3 is the check
    } else {
        const s1 = R.signal(0), s2 = R.signal(0);
        outer = R.computed(() => { s1(); return s2(); }); outer();
        R.observeObservers(s1, { onDisconnect: swallow }); R.observeObservers(s2, { onDisconnect: swallow });
    }
    const P = mode === "child" ? R.stats().nodePoolPopulation : R.stats().linkPoolPopulation;
    return { R, st, outer, w, P, thrown: mode === "child" ? 20 * T >= 1998 + P : 20 * T > 1998 + P };
}
function swallowRow(text, mode, T, expectThrow) {
    return async () => {
        const { R, st, outer, w, P, thrown } = await buildSwallow(text, mode, T);
        assert.equal(thrown, expectThrow, "row is built on the wrong side of the threshold (P " + P + ")");
        st.on = true;
        const err = tr(() => R.dispose(outer));
        st.on = false;
        assert.equal(w.caught, T, "every nested throw swallowed");
        if (expectThrow) { assert.equal(err, MSG); assert.notEqual(R.nodeId(outer), undefined); }
        else { assert.equal(err, "none"); assert.equal(R.nodeId(outer), undefined); }
    };
}
// the first T (from 90) whose outer walk is over the threshold, minus 1: the largest passing T, from the pool the row really has (P grows in chunks)
async function threshold(mode) {
    for (let T = 90; T < 400; T++) if ((await buildSwallow(LOW, mode, T)).thrown) return T - 1;
    throw new Error("no threshold");
}

// levels of independent looping nodes: each step of level k disposes the node of level k+1 and catches (rewritten from rowsN.mjs TOWER)
const TOWER_CAP = 300000, TOWER_LIVE_CAP = 3000000;
// B3 bound: at most (B / 20 + 2) throws can be absorbed before the outermost walk ends, each nested walk takes at most 2 B steps: n < 2 (B/20 + 2) B, B = 2000 + 1024
const TOWER_MAX = 2 * (Math.ceil((BOUND + 1024) / 20) + 2) * (BOUND + 1024);
function towerRow(text, levels, control) {
    return async () => {
        const K = await load(text), r = reg(K), CAPX = control ? TOWER_CAP : TOWER_LIVE_CAP; let on = true, n = 0, caught = 0; const X = [];
        for (let k = 0; k < levels; k++) {
            const a = r.signal(0), b = r.signal(0), N = r.computed(() => { a(); return b(); }); N(); X.push(N);
            r.observeObservers(a, { onDisconnect() { if (!on || n >= CAPX) return; n++; if (k + 1 < levels) try { r.dispose(X[k + 1]); } catch { caught++; } b.set(b.peek() + 1); N.peek(); } });
        }
        const err = tr(() => r.dispose(X[0])); on = false;
        if (control) { assert.equal(n, TOWER_CAP); return; }
        assert.ok(n < TOWER_MAX, "callbacks " + n + " (max " + TOWER_MAX + ")");
        assert.equal(err, MSG);
        for (const N of X) tr(() => r.dispose(N));
        assert.equal(r.stats().activeLinks, 0);
    };
}

// ---- G4: legitimate size (B4) and the ruled throws (B5), at the REAL bound ----------------------------------------------------------------------
const L = 150000;
const LEGIT = {
    "G4/deps-150000": () => { const r = reg(load.K), S = []; let c = 0; for (let i = 0; i < L; i++) { const s = r.signal(1); S.push(s); r.observeObservers(s, { onDisconnect() { c++; } }); } const N = r.computed(() => { let v = 0; for (const s of S) v += s(); return v; }); N(); return [tr(() => r.dispose(N)), c, counts(r)]; },
    "G4/kids-150000": () => { const r = reg(load.K); let c = 0; const N = r.computed(() => { for (let i = 0; i < L; i++) r.effect(() => { r.onCleanup(() => { c++; }); }); return 0; }); N(); return [tr(() => r.dispose(N)), c, counts(r)]; },
    "G4/kids-rerun-150000": () => { const r = reg(load.K), t = r.signal(0); let c = 0; const N = r.effect(() => { t(); for (let i = 0; i < L; i++) r.effect(() => { r.onCleanup(() => { c++; }); }); }); const e = tr(() => t.set(1)); return [e, tr(() => r.dispose(N)), c, counts(r)]; },
    "G4/batch-of-disposals": () => { const r = reg(load.K), a = r.signal(0), X = []; for (let i = 0; i < L; i++) X.push(r.effect(() => { a(); })); return [tr(() => r.batch(() => { for (const x of X) r.dispose(x); })), counts(r)]; },
    "G4/pool-grows": () => {
        const r = reg(load.K), z = r.signal(0), keep = []; let made = 0;
        const N = r.computed(() => { for (let i = 0; i < 400; i++) r.effect(() => { r.onCleanup(() => { for (let k = 0; k < L / 400; k++) { made++; keep.push(r.untrack(() => r.effect(() => { z(); }))); } }); }); return 0; });
        N(); const e = tr(() => r.dispose(N)); const alive = counts(r); for (const x of keep) x();
        return [e, made, alive, counts(r)];
    }
};
const LEGIT_WANT = {
    "G4/deps-150000": ["none", L, { signals: L, computeds: 0, effects: 0, activeNodes: L, activeLinks: 0 }],
    "G4/kids-150000": ["none", L, { signals: 0, computeds: 0, effects: 0, activeNodes: 0, activeLinks: 0 }],
    "G4/kids-rerun-150000": ["none", "none", 2 * L, { signals: 1, computeds: 0, effects: 0, activeNodes: 1, activeLinks: 0 }],
    "G4/batch-of-disposals": ["none", { signals: 1, computeds: 0, effects: 0, activeNodes: 1, activeLinks: 0 }],
    // 400 cleanups x 375 new effects each; each new effect reads z: L effects + z, 1 link each
    "G4/pool-grows": ["none", L, { signals: 1, computeds: 0, effects: L, activeNodes: L + 1, activeLinks: L }, { signals: 1, computeds: 0, effects: 0, activeNodes: 1, activeLinks: 0 }]
};
// B5: ONE callback, once, after which the node holds 150000 sources / children
function onceDeps(K) {
    const r = reg(K), S = []; for (let i = 0; i < L; i++) S.push(r.signal(1));
    const p = r.signal(0), w = r.signal(0); let cb = 0;
    const N = r.computed(() => { p(); let v = 0; if (w()) for (const s of S) v += s(); return v; }); N();
    r.observeObservers(p, { onDisconnect() { if (cb) return; cb++; w.set(1); N.peek(); } });
    const err = tr(() => r.dispose(N)), live = r.nodeId(N) !== undefined, second = tr(() => r.dispose(N));
    return { err, cb, live, second, gone: r.nodeId(N) === undefined, links: r.stats().activeLinks };
}
function onceKids(K) {
    const r = reg(K); let cb = 0, cl = 0;
    const N = r.computed(() => { r.effect(() => { r.onCleanup(() => { cb++; r.runWithOwner(N, () => { for (let i = 0; i < L; i++) r.effect(() => { r.onCleanup(() => { cl++; }); }); }); }); }); return 0; }); N();
    const err = tr(() => r.dispose(N)), live = r.nodeId(N) !== undefined, second = tr(() => r.dispose(N));
    return { err, cb, live, second, gone: r.nodeId(N) === undefined, effects: r.stats().effects };
}
// small pools with the throw policy: the capacity error is the control's, the guard never speaks
function smallPool(K, site) {
    const r = K.createRegistry({ maxNodes: 32, maxLinks: 64, onCapacityExceeded: "throw" }), x = r.signal(0), keep = []; let c = 0, on = false, busy = false, N;
    const kid = () => r.effect(() => { r.onCleanup(act); });
    function act() {
        if (!on || busy || c >= 100000) return;
        busy = true; try { step(); } finally { busy = false; }
    }
    function step() {
        c++;
        if (site === "kids") { r.runWithOwner(N, kid); r.runWithOwner(N, kid); }
        else { keep.push(r.effect(() => { x(); })); x.set(c); N.peek(); }
    }
    if (site === "kids") N = r.computed(() => { kid(); return 0; });
    else { const a = r.signal(0); N = r.computed(() => { a(); return x(); }); r.observeObservers(a, { onDisconnect: act }); }
    N(); on = true;
    const err = tr(() => r.dispose(N)); on = false;
    return { err, c, counts: counts(r) };
}

// ---- G5: the counter is preset (past 2^31, past 2^32); walks that start later are not affected ---------------------------------------------
function debtRow(text, preset) {
    return async () => {
        const K = await load(withPreset(text, preset)), r = reg(K), k = r.signal(0), m = r.signal(0); let cl = 0;
        // an owner with 3 children (each reads m: a dep link, so the dep walk of every child runs too), re-read 4 times at top level
        const O = r.computed(() => { const v = k(); for (let i = 0; i < 3; i++) r.effect(() => { m(); r.onCleanup(() => { cl++; }); }); return v; });
        const vals = [O()]; for (let i = 1; i <= 4; i++) { k.set(i); vals.push(O()); }
        // an owner effect run by a scheduler
        let run, body = 0;
        r.effect(() => { k(); body++; r.effect(() => { m(); }); }, { scheduler: (f) => { run = f; } });
        run(); k.set(9); const schedErr = tr(run);
        // destroy, then a fresh owner
        const dErr = tr(() => r.destroy());
        const k2 = r.signal(0), P = r.computed(() => { const v = k2(); r.effect(() => {}); return v; }); P(); k2.set(5);
        const fresh = val(() => P());
        const log = [], x = r.signal(0); r.effect(() => { log.push(x()); }); x.set(1);
        assert.deepEqual(vals, [0, 1, 2, 3, 4]);
        assert.equal(cl, 12);
        assert.deepEqual([body, schedErr, dErr, fresh], [2, "none", "none", "v:5"]);
        assert.deepEqual(log, [0, 1], "no bracket left open");
        assert.equal(snapState(r), "snap ok");
    };
}
// bracket rows: a cascade at top level runs as a batch (two child cleanups write s; the effect sees one value), inside a user batch it must not close it
function bracketRow(text, where) {
    return async () => {
        const K = await load(text), r = reg(K), k = r.signal(0), m = r.signal(0), s = r.signal(0), log = [];
        if (where === "after-trip") {
            const st = { on: true, n: 0 }, N = looper(r, st); tr(() => r.dispose(N)); st.on = false;
        }
        r.effect(() => { log.push(s()); });
        const O = r.computed(() => { const v = k(); for (let i = 0; i < 2; i++) r.effect(() => { m(); r.onCleanup(() => { s.set(s.peek() + 1); }); }); return v; });
        O();
        if (where === "top") { k.set(1); O(); assert.deepEqual(log, [0, 2]); }
        else {
            let inside; r.batch(() => { k.set(1); O(); inside = log.join(); });
            assert.equal(inside, "0", "the user batch is still open");
            assert.deepEqual(log, [0, 2]);
        }
        const x = r.signal(0), seen = []; r.effect(() => { seen.push(x()); }); x.set(1);
        assert.deepEqual(seen, [0, 1], "no bracket left open");
    };
}
// a callback that disposes with a swallow, after which an unrelated pair of writes: the next, fresh walk is not affected (B3, later start)
function laterRow(text, preset) {
    return async () => {
        const K = await load(preset ? withPreset(text, preset) : text), r = reg(K);
        const st = { on: true, n: 0 }, N = looper(r, st); let trips = 0;
        for (let i = 0; i < 5; i++) { N.me.n = 0; if (tr(() => r.dispose(N)) === MSG) trips++; }
        st.on = false;
        assert.equal(trips, 5);
        // a legitimate walk of 1500 deps (below 2000 + P) after 5 trips (debt 5 x 20 steps): the budget of a new walk is the full bound
        const S = []; for (let i = 0; i < 1500; i++) S.push(r.signal(i));
        const W = r.computed(() => { let v = 0; for (const q of S) v += q(); return v; }); W();
        assert.equal(tr(() => r.dispose(W)), "none");
        assert.equal(r.nodeId(W), undefined);
        assert.equal(tr(() => r.dispose(N)), "none");
    };
}

// ---- G6: callbacks that change the state of the dying node ------------------------------------------------------------------------------------
function flagRow(text, kind, how) {
    return async () => {
        const K = await load(text), r = reg(K), a = r.signal(0), b = r.signal(0), q = r.signal(0); let runs = 0, fired = false, N, h;
        const f = () => { runs++; a(); const v = b(); if (how === "throw" && q.peek() === 1) throw new Error("BODY"); return v; };
        const act = () => {
            if (fired) return; fired = true;
            if (how === "write") b.set(1);
            else if (how === "stale") { b.set(1); q.set(1); }
            else if (how === "throw") { q.set(1); b.set(1); tr(() => (kind === "eff" ? h() : N.peek())); }
            else if (how === "self") r.dispose(N);
        };
        if (kind === "eff") { N = r.effect(f, { scheduler: (x) => { h = x; } }); h(); } else { N = r.computed(f); r.untrack(N); }
        r.observeObservers(a, { onDisconnect: act });
        const err = tr(() => r.dispose(N));
        return { err, runs, gone: r.nodeId(N) === undefined, final: counts(r) };
    };
}
async function flagCompare(text, kind, how) {
    const got = await flagRow(text, kind, how)(), want = await flagRow(CONTROL, kind, how)();
    assert.deepEqual(got, want, "equal to the control");
    assert.equal(got.err, "none");
    assert.equal(got.gone, true);
    assert.deepEqual(got.final, { signals: 3, computeds: 0, effects: 0, activeNodes: 3, activeLinks: 0 });
}
// the second program of the flags group: an owner re-run whose child cleanup writes the owner's own dependency (the owner is computing)
function ownerWriteRow(text) {
    return async () => {
        const run = async (t) => {
            const K = await load(t), r = reg(K), k = r.signal(0), m = r.signal(0); let body = 0;
            const O = r.effect(() => { k(); body++; r.effect(() => { m(); r.onCleanup(() => { if (k.peek() < 3) k.set(k.peek() + 1); }); }); });
            k.set(1); const e = tr(() => k.set(2));
            return { e, body, final: counts(r), snap: snapState(r), h: health(r) };
        };
        assert.deepEqual(await run(text), await run(CONTROL));
    };
}

function ownerWriteCRow(text) {
    return async () => {
        const run = async (t) => {
            const K = await load(t), r = reg(K), k = r.signal(0), m = r.signal(0); let body = 0, once = true;
            const O = r.computed(() => { const v = k(); body++; r.effect(() => { m(); r.onCleanup(() => { if (once) { once = false; k.set(10); } }); }); return v; });
            const v0 = O(); k.set(1); const v1 = O(), b1 = body, v2 = O(), b2 = body;
            return { v0, v1, b1, v2, b2, final: counts(r), snap: snapState(r), h: health(r) };
        };
        const got = await run(text);
        assert.deepEqual(got, await run(CONTROL));
        assert.equal(got.b2, got.b1, "a clean computed does not run again");
    };
}
// SIBLING/next (rowsH.mjs): five sibling effects, the cleanups of 0, 2, 4 and 3 dispose the next one; the owner list must stay sound
function siblingRow(text) {
    return async () => {
        const K = await load(text), r = reg(K), L = [], kids = [];
        const O = r.effect(() => { for (let i = 0; i < 5; i++) kids.push(r.effect(() => { r.onCleanup(() => { L.push(i); if (i % 2 === 0 || i === 3) { const j = i === 4 ? 3 : i + 1; if (kids[j]) r.dispose(kids[j]); } }); })); });
        const e = tr(() => r.dispose(O));
        assert.equal(e, "none");
        assert.deepEqual(L, [4, 3, 2, 1, 0]);
        assert.deepEqual(counts(r), ZERO);
    };
}
// SELF/pin (rowsH.mjs) with an owned child: a node disposed from its own body (disposeOwned runs on a COMPUTING node), a stranger created in the same frame, the rest of the body reads
function selfPinRow(text, eff) {
    return async () => {
        const run = async (t) => {
            const K = await load(t), r = reg(K, { maxNodes: 64 }), a = r.signal(0), q = r.signal(0); let on = false, N, E, runs = 0;
            const f = () => { a(); if (on) { on = false; r.effect(() => {}); r.dispose(N); E = r.untrack(() => r.effect(() => { runs++; q(); })); a(); q(); } return 1; };
            N = eff ? r.effect(f) : r.computed(f); if (!eff) N();
            on = true; const e = tr(() => { a.set(1); if (!eff) N(); });
            const r0 = runs; q.set(1); q.set(2);
            return { e, r0, runs, c: counts(r), then: tr(() => r.dispose(E)), c2: counts(r) };
        };
        const got = await run(text);
        assert.deepEqual(got, await run(CONTROL));
        assert.equal(got.r0, 1); assert.equal(got.runs, 3);   // the stranger runs once at creation and once per write
    };
}
// ---- rows by name ---------------------------------------------------------------------------------------------------------------------------------
const ROWS = new Map();   // name -> (text) => async function that asserts
const add = (name, make) => ROWS.set(name, make);
for (const site of SITES) for (const eff of [0, 1]) for (const ctx of CTX) if (!NOLOOP(site, ctx)) {
    const id = site + "/" + (eff ? "eff" : "comp") + "/" + ctx;
    add("G1/" + id, (text) => g1Row(text, site, eff, ctx));
}
for (const site of SITES) {
    add("G2L/" + site, (text) => exactRow(text, site, BOUND, false));
    add("G2L-grow/" + site, (text) => exactRow(text, site, BOUND, true));
}
const T_DEP = await threshold("dep"), T_CHILD = await threshold("child");
for (const [mode, T0] of [["dep1", T_DEP], ["dep2", T_DEP], ["child", T_CHILD]]) {
    add("SW/" + mode + "/pass", (text) => swallowRow(text, mode, T0, false));
    add("SW/" + mode + "/throw", (text) => swallowRow(text, mode, T0 + 1, true));
}
add("TOWER/2", (text) => towerRow(text, 2, false)); add("TOWER/3", (text) => towerRow(text, 3, false));
add("LATER/clean", (text) => laterRow(text, 0));
for (const p of [2147200000, 2147484000, 4294967296]) { add("G5/" + p, (text) => debtRow(text, p)); add("LATER/" + p, (text) => laterRow(text, p)); }
add("G5/0", (text) => debtRow(text, 0));
add("BRACKET/top", (text) => bracketRow(text, "top"));
add("BRACKET/clean-batch", (text) => bracketRow(text, "batch"));
add("BRACKET/after-trip", (text) => bracketRow(text, "after-trip"));
for (const kind of ["eff", "comp"]) for (const how of ["write", "stale", "throw", "self"]) add("G6/" + kind + "/" + how, (text) => () => flagCompare(text, kind, how));
add("G6/owner-write", (text) => ownerWriteRow(text));
add("G6/owner-write-c", (text) => ownerWriteCRow(text));
add("SIBLING/next", (text) => siblingRow(text));
add("SELF/pin/eff", (text) => selfPinRow(text, 1)); add("SELF/pin/comp", (text) => selfPinRow(text, 0));

// returns the names of the rows of `names` that fail on `text`
async function failing(names, text) {
    const bad = [];
    for (const n of names) { try { await ROWS.get(n)(text)(); } catch { bad.push(n); } }
    return bad;
}

// ---- the tests ------------------------------------------------------------------------------------------------------------------------------------
const FILE = new URL(import.meta.url).pathname;
// G0: on 226df6be the whole file is red at load (the count-checked anchors are missing there); the CONTROL (live text, both guard lines removed) stands for that engine.
it("G0 the control has no guard: no walkDebt comparison is left, the live text has exactly two", () => {
    assert.equal(CONTROL.split("< walkDebt) throwWalkCycle()").length - 1, 0);
    assert.equal(ENGINE.split("< walkDebt) throwWalkCycle()").length - 1, 2);
});
describe("F-LATE-2 G0: the control (both guard lines removed) loops on every probe row", () => {
    for (const site of SITES) for (const eff of [0, 1]) for (const ctx of CTX) if (!NOLOOP(site, ctx)) {
        it("G0 " + site + "/" + (eff ? "eff" : "comp") + "/" + ctx + ": the loop reaches the probe cap", g0Row(site, eff, ctx));
    }
    it("G0 tower of 2 levels reaches the cap on the control", towerRow(CONTROL, 2, true));
});
describe("F-LATE-2 G1: after the throw the state is the state after a throwing callback (#56)", () => {
    for (const [name, make] of ROWS) if (name.startsWith("G1/")) it(name + ": " + MSG.slice(0, 20) + ", node live, state equal to the boom row", make(LOW));
});
describe("F-LATE-2 G2: exact number of callbacks = bound + P", () => {
    for (const site of SITES) {
        it("G2 real bound " + site + ": exactly 100000 + P callbacks, message exact, second dispose back to the baseline", exactRow(ENGINE, site, 100000, false));
        it("G2L " + site + " (bound 2000)", ROWS.get("G2L/" + site)(LOW));
        it("G2L-grow " + site + " (bound 2000, the pool grows during the walk: P is the pool at the start)", ROWS.get("G2L-grow/" + site)(LOW));
    }
});
describe("F-LATE-2 G3: nested walks that swallow the throws", () => {
    it("G3 threshold sanity: both thresholds are positive and near 100 throws (bound / 20 steps)", () => { assert.ok(T_DEP >= 100 && T_DEP < 200); assert.ok(T_CHILD >= 100 && T_CHILD < 200); });
    for (const mode of ["dep1", "dep2", "child"]) {
        it("G3 " + mode + ": T swallowed throws pass (20 T <= 1998 + P)", ROWS.get("SW/" + mode + "/pass")(LOW));
        it("G3 " + mode + ": one more throw ends the outer walk (dep2: the loopers live in ANOTHER registry)", ROWS.get("SW/" + mode + "/throw")(LOW));
    }
    it("G3 tower of 2 levels ends below the cap", ROWS.get("TOWER/2")(LOW));
    it("G3 tower of 3 levels ends below the cap", ROWS.get("TOWER/3")(LOW));
});
describe("F-LATE-2 G4: legitimate size never throws (B4), the ruled throws do (B5), capacity errors are the control's", () => {
    for (const [name, f] of Object.entries(LEGIT)) {
        it(name + " at the real bound", async () => { load.K = await load(ENGINE); assert.deepEqual(f(), LEGIT_WANT[name]); });
    }
    it("G4 ONE callback gives the node 150000 links: throws (B5), node live, the second dispose finishes", async () => {
        assert.deepEqual(onceDeps(await load(ENGINE)), { err: MSG, cb: 1, live: true, second: "none", gone: true, links: 0 });
    });
    it("G4 ONE callback gives the node 150000 children: throws (B5), node live, the second dispose finishes", async () => {
        assert.deepEqual(onceKids(await load(ENGINE)), { err: MSG, cb: 1, live: true, second: "none", gone: true, effects: 0 });
    });
    for (const site of ["kids", "links"]) {
        it("G4 small pool, throw policy, " + site + ": the capacity error and the state equal the control, never the guard", async () => {
            const got = smallPool(await load(ENGINE), site), want = smallPool(await load(CONTROL), site);
            assert.deepEqual(got, want);
            assert.ok(got.err.startsWith("CapacityError") || got.err.toLowerCase().includes("capacity") || got.err.includes("exceeded"), got.err);
            assert.notEqual(got.err, MSG);
        });
    }
});
describe("F-LATE-2 G5: the counter preset: walks that start later are not affected", () => {
    for (const n of [0, 2147200000, 2147484000, 4294967296]) it("G5 preset " + n + ": owner re-read 4 times, scheduled owner effect, destroy then a fresh owner: all healthy", ROWS.get("G5/" + n)(LOW));
    for (const n of ["clean", 2147200000, 2147484000, 4294967296]) it("G5 later walk after 5 trips, preset " + n + ": a legitimate 1500-dep walk is not affected", ROWS.get("LATER/" + n)(LOW));
    it("G5 a cascade at top level runs as one bracket (both writes seen once) and closes it", ROWS.get("BRACKET/top")(LOW));
    it("G5 a cascade inside a user batch does not close it", ROWS.get("BRACKET/clean-batch")(LOW));
    it("G5 the same after a trip (odd or off-by-one debt would close the user batch)", ROWS.get("BRACKET/after-trip")(LOW));
});
describe("F-LATE-2 G6: callbacks that change the state of the dying node", () => {
    for (const kind of ["eff", "comp"]) for (const how of ["write", "stale", "throw", "self"]) it("G6 " + kind + " / " + how + ": stats exact and equal to the control", ROWS.get("G6/" + kind + "/" + how)(LOW));
    it("G6 an owner re-run whose child cleanup writes the owner's dependency: equal to the control", ROWS.get("G6/owner-write")(LOW));
    it("SIBLING/next: five siblings that dispose the next one", ROWS.get("SIBLING/next")(LOW));
    it("SELF/pin eff: disposed from its own body, a stranger takes the slot, the rest of the body reads", ROWS.get("SELF/pin/eff")(LOW));
    it("SELF/pin comp", ROWS.get("SELF/pin/comp")(LOW));
    it("G6 the same for a computed owner: the write inside the cascade leaves it clean (equal to the control)", ROWS.get("G6/owner-write-c")(LOW));
});

// ---- G9: rows for defects that G1-G8 let through (review-tp) ---------------------------------------------------------------------------------------
const G9 = {
    "G9 a dep walk that starts after its own child walk swallowed T throws has the full bound (B3)": (text) => async () => {
    const K = await load(text), R = reg(K, { maxNodes: 2048, maxLinks: 2048 }), st = { on: false }, L = [], S = []; let caught = 0, T = 0;
    for (let i = 0; i < 160; i++) L.push(looper(R, st)); for (let i = 0; i < 300; i++) S.push(R.signal(0));
    const O = R.computed(() => { R.effect(() => { R.onCleanup(() => { for (let i = 0; i < T; i++) try { R.dispose(L[i]); } catch (e) { if (e.message === MSG) caught++; } }); }); for (const s of S) s(); return 0; }); O();
    const s = R.stats(); T = Math.min(160, Math.floor((1990 + s.nodePoolPopulation) / 20));
    assert.ok(20 * T > 2000 + s.linkPoolPopulation - 300 + 1, "wrong side: T " + T + " P " + s.nodePoolPopulation + "/" + s.linkPoolPopulation);
    st.on = true; const err = tr(() => R.dispose(O)); st.on = false;
    assert.equal(caught, T); assert.equal(err, "none");
 },
    "G9 a trip inside a body: observer and owner are restored, the body still tracks and owns (B2)": (text) => async () => {
    for (const grow of [false, true]) {
    const K = await load(text), r = reg(K), st = { on: true }, t = r.signal(0), late = r.signal(0); let runs = 0, msg, n = 0, N;
    if (!grow) N = looper(r, st); else { const kid = () => r.effect(() => { r.onCleanup(() => { if (st.on && ++n < 9000) r.runWithOwner(N, kid); }); }); N = r.computed(() => { kid(); return 0; }); r.untrack(N); }
    const E = r.effect(() => { runs++; if (t() === 1) msg = tr(() => r.dispose(N)); late(); r.effect(() => {}); });
    t.set(1); st.on = false; assert.equal(msg, MSG); late.set(1); assert.equal(runs, 3, "the body still tracks after the trip");
    r.dispose(E); r.dispose(N); assert.deepEqual(counts(r), { signals: grow ? 2 : 4, computeds: 0, effects: 0, activeNodes: grow ? 2 : 4, activeLinks: 0 });
    }
 },
    "G9 destroy() of another registry inside an open walk does not give its debt back (B3)": (text) => async () => {
    const K = await load(text), R = reg(K, { maxNodes: 2048, maxLinks: 512 }), RB = reg(K, { maxNodes: 2048, maxLinks: 512 }), st = { on: false }, L = []; let fired = false, caught = 0;
    for (let i = 0; i <= T_DEP; i++) L.push(looper(RB, st));
    const sw = () => { if (fired) return; fired = true; for (const N of L) try { RB.dispose(N); } catch (e) { caught++; } st.on = false; RB.destroy(); };
    const s1 = R.signal(0), s2 = R.signal(0), O = R.computed(() => { s1(); return s2(); }); O(); R.observeObservers(s1, { onDisconnect: sw }); R.observeObservers(s2, { onDisconnect: sw });
    st.on = true; const err = tr(() => R.dispose(O)); assert.equal(caught, T_DEP + 1); assert.equal(err, MSG);
 },
    "G9 every trip throws a new plain Error (B1)": (text) => async () => {
    const K = await load(text), r = reg(K), st = { on: true }, N = looper(r, st), E = []; for (let i = 0; i < 2; i++) { N.me.n = 0; try { r.dispose(N); } catch (e) { E.push(e); } } st.on = false;
    assert.equal(Object.getPrototypeOf(E[0]), Error.prototype); assert.notEqual(E[0], E[1]);
 },
};
for (const p of [1073741000, 2147483000]) G9["G9 preset " + p + ": the counter passes 2^30 / 2^31 while the outer walk is open, one throw too many still ends it (B3)"] = (text) => swallowRow(withPreset(text, p), "dep1", T_DEP + 1, true);
describe("F-LATE-2 G9: defects that G1-G8 let through", () => { for (const n of Object.keys(G9)) it(n, G9[n](LOW)); });

// ---- G7: mutants of the LOW copy, each killed by a named row ---------------------------------------------------------------------------------
const lowDep = "2000 + linkPool.length", lowChild = "2000 + nodePool.length";
const LOW_DEP_HEAD = DEP_HEAD, LOW_CHILD_HEAD = CHILD_HEAD;
const MUTANTS = [
    ["dep guard off", (t) => rep(t, LOW_DEP_HEAD, "(dLink = node.headDep) !== null) {\n"), ["G1/disc/comp/top"]],
    ["child guard off", (t) => rep(t, LOW_CHILD_HEAD, "disposed this node\n"), ["G1/grow/comp/top"]],
    ["pool term off (dep)", (t) => rep(t, lowDep, "2000"), ["G2L/disc"]],
    ["pool term off (child)", (t) => rep(t, lowChild, "2000"), ["G2L/grow"]],
    ["no debt", (t) => rep(t, "walkDebt += 40;", "walkDebt += 0;"), ["SW/dep1/throw"]],
    ["debt reset instead of added", (t) => rep(t, "walkDebt += 40;", "walkDebt = 40;"), ["SW/dep1/throw"]],
    ["debt not in the dep start value", (t) => rep(t, "let left = walkDebt + 2 * (" + lowDep + "), dLink;", "let left = 2 * (" + lowDep + "), dLink;"), ["G5/2147200000"]],
    ["debt not in the child start value", (t) => rep(t, "left = walkDebt + 2 * (" + lowChild + ");", "left = 2 * (" + lowChild + ");"), ["G5/2147200000"]],
    ["left |= 1 for left++", (t) => rep(t, "{ left++; batchEpoch", "{ left |= 1; batchEpoch"), ["G5/2147484000"]],
    ["no bit", (t) => rep(t, "{ left++; batchEpoch", "{ batchEpoch"), ["BRACKET/top"]],
    ["odd debt unit", (t) => rep(t, "walkDebt += 40;", "walkDebt += 41;"), ["BRACKET/after-trip"]],
    ["step 1", (t) => rep(t, "(left -= 2)", "(left -= 1)", 2), ["G2L/disc"]],
    ["closing test left !== 0", (t) => rep(t, "if ((left & 1) !== 0)", "if (left !== 0)"), ["BRACKET/clean-batch"]],
    ["dep guard after the unlink", (t) => rep(rep(t, LOW_DEP_HEAD, "(dLink = node.headDep) !== null) {\n"), "            freeLink(dLink, node, dLink.source);", "            " + STEP + "\n            freeLink(dLink, node, dLink.source);"), ["G1/disc/comp/top"]],
    ["child guard after the unlink", (t) => rep(rep(t, LOW_CHILD_HEAD, "disposed this node\n"), "                disposeNode(child);\n            }\n        } finally", "                " + STEP + "\n                disposeNode(child);\n            }\n        } finally"), ["G1/grow/comp/top"]],
    ["live pool in the bound (dep)", (t) => rep(rep(t, "let left = walkDebt + 2 * (" + lowDep + "), dLink;", "let left = walkDebt + 2 * 2000, dLink;"), LOW_DEP_HEAD, "(dLink = node.headDep) !== null) {\n            if ((left -= 2) < walkDebt - 2 * linkPool.length) throwWalkCycle();\n"), ["G2L-grow/disc"]],
    ["live pool in the bound (child)", (t) => rep(rep(t, "left = walkDebt + 2 * (" + lowChild + ");", "left = walkDebt + 2 * 2000;"), LOW_CHILD_HEAD, "disposed this node\n                if ((left -= 2) < walkDebt - 2 * nodePool.length) throwWalkCycle();\n"), ["G2L-grow/grow"]],
    ["prevDep not cleared", (t) => rep(t, "if (dLink.nextDep !== null) dLink.nextDep.prevDep = null; else node.tailDep = null;", "if (dLink.nextDep === null) node.tailDep = null;"), ["G1/disc/comp/reset"]],
    ["prevOwned not cleared", (t) => rep(t, "if (child.nextOwned !== null) child.nextOwned.prevOwned = null;", ""), ["SIBLING/next"]],
    ["walkDebt inside createRegistry", (t) => rep(rep(t, DEBT_VAR, ""), "    function throwWalkCycle()", "    let walkDebt = 0;\n    function throwWalkCycle()"), ["SW/dep2/throw"]]
];
// The mutant `const f = node.flags & ~8` in disposeNode (a running node freed without its pin) is not separable by a row here (SELF/pin/eff and /comp do not see it); it is
// killed by the existing tests test/35, 58, 124, 125 and 126.
describe("F-LATE-2 G7: mutants of the low-bound copy are killed by their named row; the live text fails none of the rows", () => {
    it("G7 live (low-bound copy) fails no row of the mutant row sets", async () => {
        const names = [...new Set(MUTANTS.flatMap((m) => m[2]))];
        for (const n of names) assert.ok(ROWS.has(n), "unknown row " + n);
        assert.deepEqual(await failing(names, LOW), []);
    });
    for (const [name, edit, rows] of MUTANTS) {
        it("G7 mutant '" + name + "' is killed by " + rows.join(", "), async () => {
            const bad = await failing(rows, edit(LOW));
            assert.deepEqual(bad, rows);
        });
    }
});

// ---- G8: the pool grows ("grow") ----------------------------------------------------------------------------------------------------------------
// Each child cleanup adds TWO children to the runaway owner N, every time. One walk ends at the bound. KNOWN (LEDGER #143): the bound contains the pool length, and a
// trip leaves its children live, so a program or an engine loop that starts the disposal again does so from a larger pool; at the real bound that runs out of memory.
// A KNOWN row that goes red because it no longer reaches the cap is an improvement: move it to the rows that end, and take it off the list in LEDGER and docs.
const G8_CAP = 60000;
const LOW_TRIPS = LOW + "\nexport function trips() { return walkDebt / 40; }\n";
async function growRow(text, kase) {
    const K = await load(text), r = reg(K, { onCapacityExceeded: "grow", maxNodes: 1024, maxLinks: 4096 });
    const s = r.signal(0), g = r.signal(0);
    let c = 0, on = true, hit = false, peak = 0, inc = null, N = null, go;
    const act = (owner) => { if (!on) return; if (++c >= G8_CAP) { on = false; hit = true; peak = r.stats().activeNodes; return; } if (inc !== null) inc(); for (let i = 0; i < 2; i++) r.runWithOwner(owner, () => kid(owner)); };
    const kid = (owner) => { r.effect(() => { r.onCleanup(() => act(owner)); }); };
    const runaway = () => { const n = r.computed(() => 1); n(); r.runWithOwner(n, () => kid(n)); return n; };
    const owned = () => r.computed(() => { const v = s(); if (on) kid(r.getOwner()); return v; });
    const write = () => { s.set(s.peek() + 1); };
    if (kase === "dispose") { N = runaway(); go = () => r.dispose(N); }
    else if (kase === "owner-read") { N = owned(); N(); go = () => { s.set(1); N(); }; }
    else if (kase === "reset") { N = runaway(); go = () => r.reset(); }
    else if (kase === "never-run") { N = r.computed(() => 1); r.runWithOwner(N, () => kid(N)); go = () => N(); }
    else if (kase === "effect-writes-source") { r.effect(() => { s(); if (on) kid(r.getOwner()); }); inc = write; go = () => s.set(1); }
    else if (kase === "computed-writes-source") { N = owned(); r.effect(() => { N(); }); inc = write; go = () => s.set(1); }
    else if (kase === "body-disposes-effect" || kase === "body-disposes-computed") {
        N = runaway(); inc = write;
        const body = () => { const v = s(); if (g() > 0 && on) r.dispose(N); return v; };
        if (kase === "body-disposes-effect") { r.effect(() => { body(); }); go = () => g.set(1); }
        else { const P = r.computed(body); P(); go = () => { g.set(1); P(); }; }
    } else if (kase === "ring") {
        let arm = false; const t = r.signal(0);
        r.effect(() => { s(); if (on && arm) kid(r.getOwner()); }); r.effect(() => { t(); if (on && arm) r.untrack(write); });
        arm = true; s.set(1); inc = () => { t.set(t.peek() + 1); }; go = () => s.set(5);
    } else if (kase === "reset-shared") { N = runaway(); for (let i = 0; i < 8; i++) r.effect(() => { r.onCleanup(() => { tr(() => r.dispose(N)); }); }); go = () => r.reset(); }
    else throw new Error("no case " + kase);
    const p0 = r.stats().nodePoolPopulation, err = tr(go), live = r.stats().activeNodes, trips = K.trips === undefined ? 0 : K.trips();
    on = false; inc = null;
    const again = tr(() => r.reset());
    return { c, p0, hit, peak, err, live, trips, again, after: counts(r), health: health(r) };
}
const G8_KNOWN = ["reset", "never-run", "effect-writes-source", "computed-writes-source", "body-disposes-effect", "body-disposes-computed", "ring", "reset-shared"];
describe("F-LATE-2 G8: policy grow, two new children per cleanup", () => {
    it("G8 control: without the guard a plain dispose reaches the cap", async () => { const o = await growRow(CONTROL, "dispose"); assert.equal(o.hit, true); });
    for (const kase of ["dispose", "owner-read"]) it("G8 " + kase + " ends after one walk: bound + P callbacks, then the registry empties", async () => {
        const o = await growRow(LOW_TRIPS, kase);
        assert.deepEqual({ c: o.c, hit: o.hit, err: o.err, trips: o.trips, live: o.live > o.c, again: o.again, after: o.after, health: o.health },
            { c: BOUND + o.p0, hit: false, err: MSG, trips: 1, live: true, again: "none", after: ZERO, health: "health ok" });
    });
    for (const kase of G8_KNOWN) it("G8 KNOWN (#143, grow only) " + kase + ": the disposal starts again from a larger pool", async () => {
        const o = await growRow(LOW_TRIPS, kase);
        assert.deepEqual({ hit: o.hit, again: o.again, after: o.after, health: o.health }, { hit: true, again: "none", after: ZERO, health: "health ok" });
        assert.ok(o.trips >= 3 && o.peak > G8_CAP / 2, "several trips, growing: trips " + o.trips + " live at the cap " + o.peak);
    });
});
