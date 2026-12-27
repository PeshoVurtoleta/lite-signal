/**
 * LEDGER #171: an orphan FLAG_DYING node, and reset() returning ok with it live.
 *
 * The defect: a stack overflow at teardown's loop back-edge under OSR can leave teardown without its own catch, so the node it was
 * standing on stays FLAG_DYING and is on no list (not dyingHead, not an owner's chain). reset()'s old loop ended when only dying nodes were
 * left, so it returned ok with such a node live; the CI signature is settle() = ["threw", "1/0", "ok", "1/0"]. The fix scans for orphans in
 * resetWalk at depth 0 (tdWalks === 1) and parks the bottom of each cut chain.
 *
 * The plant that models it (test-only, staged copy of the engine under test, kit.mjs text): globalThis.__lsOrphan.at(site) throws one marked
 * Error ("ORPHAN-PLANT") when `site` matches and the k-th visit is reached (k counted per visit, from 0); the staged catch of teardown
 * rethrows that mark untouched (its first statement), so teardown exits without parking the node: exactly an orphan. Sites:
 *   postCleanup  after a node's own cleanups ran (shape 1: one node, cleanup done);
 *   descend      right after teardown entered a child (shape 2 / 3: a chain T > C, or A > B > C, all dying, none on a list).
 * Every anchor must match exactly once (kit rep()), on every build.
 *
 * Rows (tuple = [dispose result, plant hits, live after dispose, reset 1, live, reset 2, live, cleanup log, totalDisposals delta]):
 *   R1 shape 1, R2 shape 2, R3 shape 3 (+ the op-2 record of the marks),
 *   R4 the CI signature (no dispose; the plant fires inside reset()), R5 a nested reset() leaves the outer walk's dying nodes alone,
 *   R7 plain resets, A2 an orphan whose owner is a FREE pool slot,
 *   R9 retention (needs --expose-gc), R6 an overflow inside the scan, R10 a bottom parked by teardown's catch,
 *   R11 a dying child in pool slot 0, R12 / R13 the shapes 1 and 2 in a segment with unused slots, R14 an orphan pair in two segments, then the mutant section. R8 (a GC budget) was dropped (see R9).
 *
 * LS_ENGINE=<absolute Signal.js> runs these rows on another build (kit.mjs prints it). On the builds before the fix R1-R4, A2, R9 and R11
 * are red by design and record the old tuples (3c4f590e and 2e533b81). R6 and the mutant section are skipped under LS_ENGINE: their
 * anchors are the landed hunk's text.
 * The wants below come from the plan's ASSERTIONS (and the A2 row from reading the free-list code); nothing here is copied from a run.
 */
import { describe as D, it as I } from "node:test";
import { spawnSync } from "node:child_process";
import { writeSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createLeakTracker } from "@zakkster/lite-leak";
import { OVERRIDE, TEXT, PTR, grow, live, load, rep, tr } from "./fixtures/dispose/kit.mjs";

// MUTANT CHILD MODE: LS_MUT=<name> runs the programs on the mutated engine, prints their outputs and exits (no tests): a mutant that hangs
// is killed by the parent's timeout.
const CHILD = process.env.LS_MUT || "";
const describe = CHILD ? () => {} : D, it = CHILD ? () => {} : I;
const MUTANTS = [
    { name: "M-NOSCAN", rows: ["R1", "R2", "R3", "R4"], from: "if (dyingCount === 0 || tdWalks !== 1) break;", to: "break;" },
    { name: "M-NESTED", rows: ["R5"], from: "if (dyingCount === 0 || tdWalks !== 1) break;", to: "if (dyingCount === 0) break;" },
    { name: "M-DC0", rows: ["R7"], from: "if (dyingCount === 0 || tdWalks !== 1) break;", to: "if (tdWalks !== 1) break;" },
    { name: "M-ALLPARK", rows: ["R2", "R3"], from: "if (d.nextFree === null) { d.nextFree = dyingHead; dyingHead = d; } else d.nextFree = null;", to: "{ d.nextFree = dyingHead; dyingHead = d; }" },
    { name: "M-NOUNMARK", rows: ["R3"], from: "else d.nextFree = null;", to: "" },
    { name: "M-P1TAIL", rows: ["R13"], from: "if (d === undefined) continue;   // the segment's unused tail const o = d.owner;", to: "if (d === undefined) break; const o = d.owner;" },
    { name: "M-P2TAIL", rows: ["R12"], from: "if (d === undefined) continue; if (d.flags === 256 /* FLAG_DYING */) {", to: "if (d === undefined) break; if (d.flags === 256 /* FLAG_DYING */) {" },
    { name: "M-P2ANY", rows: ["R1"], from: "const d = ch[i]; if (d === undefined) continue; if (d.flags === 256 /* FLAG_DYING */) {", to: "const d = ch[i]; if (d === undefined) continue; if (true) {" },
    { name: "M-NULLOWN", rows: ["R1"], from: "if (o !== null && o.flags === 256 /* FLAG_DYING */) o.nextFree = d;", to: "if (o.flags === 256 /* FLAG_DYING */) o.nextFree = d;" },
    { name: "M-NOHEAD", rows: ["R10"], timeout: 15000, from: "if (activeNodes === dyingCount && dyingHead === null) {", to: "if (activeNodes === dyingCount) {" },
    { name: "M-MARKANY", rows: ["A2"], from: "if (o !== null && o.flags === 256 /* FLAG_DYING */) o.nextFree = d;", to: "if (o !== null) o.nextFree = d;" },
    { name: "M-P1SLOT0", rows: ["R11"], from: "for (let i = ch.length - 1; i >= 0; i--) { const d = ch[i]; if (d === undefined) continue;   // the segment's unused tail", to: "for (let i = ch.length - 1; i > 0; i--) { const d = ch[i]; if (d === undefined) continue;   // the segment's unused tail" },
    { name: "M-P1LASTSEG", rows: ["R14"], from: "ci >= 0; ci--) {   // 1: mark", to: "ci >= nodePool.length - 1; ci--) {   // 1: mark" },
    { name: "M-P2LASTSEG", rows: ["R14"], from: "ci >= 0; ci--) {   // 2: park", to: "ci >= nodePool.length - 1; ci--) {   // 2: park" }
];

// ---- the plant ------------------------------------------------------------------------------------------------------------------------------
const P = globalThis.__lsOrphan = { site: "", left: 0, hits: 0, MARK: new Error("ORPHAN-PLANT") };
P.at = (site) => {
    if (P.site !== site || P.left-- !== 0) return;
    P.hits++;
    P.site = "";   // once
    throw site.startsWith("scan") ? new RangeError("Maximum call stack size exceeded") : P.plain ? new Error("PLAIN") : P.MARK;
};
const arm = (site, k = 0) => { P.hits = 0; P.left = k; P.site = site; };
const disarm = () => { P.site = ""; return P.hits; };

// Anchors (whitespace-tolerant; each exactly once). The first two put the plant before a `continue;` of teardown's loop.
const A_POST = "errs[errs.length] = e; } continue; } } // CROSS-EDGE L2->L1:";
const A_DESC = "mute = c; errs = tripError(errs); } continue; }";
const A_CATCH = "} catch (e) { // the engine's own stack overflow: every user callback above has its own catch";
export function stage(text = TEXT) {
    let t = rep(text, A_POST, 'errs[errs.length] = e; } globalThis.__lsOrphan.at("postCleanup"); continue; } } // CROSS-EDGE L2->L1:');
    t = rep(t, A_DESC, 'mute = c; errs = tripError(errs); } globalThis.__lsOrphan.at("descend"); continue; }');
    return rep(t, A_CATCH, "} catch (e) { if (e === globalThis.__lsOrphan.MARK) throw e; // the engine's own stack overflow: every user callback above has its own catch");
}
const S = await load(CHILD ? rep(stage(), MUTANTS.find((m) => m.name === CHILD).from, MUTANTS.find((m) => m.name === CHILD).to) : stage());
if (CHILD) writeSync(1, "MUTLOADED " + CHILD + "\n");
const MARK = P.MARK;

// ---- helpers --------------------------------------------------------------------------------------------------------------------------------
// white-box record of a node: [flags, revertEpoch, owner as text, nextFree as text]
const rec = (n, who = {}) => [n.flags, n.revertEpoch, n.owner === null ? null : (Object.entries(who).find(([, v]) => v === n.owner) ?? ["other"])[0], n.nextFree === null ? null : "set"];
const memo = (f) => { let v; return () => (v ??= f()); };
const same = (got, want, what) => assert.deepStrictEqual(got, want, what + ": got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
// reset() twice, as test/147 settle(): [first end, live after it, the second reset(), live after it]; also the value the first one threw
function settle(r) {
    let e1, threw = false;
    try { r.reset(); } catch (e) { threw = true; e1 = e; }
    const l1 = live(r);
    const first = !threw ? "ok" : "threw";
    const r2 = tr(() => r.reset());
    return { t: [first, l1, r2, live(r)], thrown: e1, threw };
}

// ---- R1 .. R3: orphans made by dispose() ----------------------------------------------------------------------------------------------------
// R1 (shape 1): effect E with one cleanup, postCleanup k=0, dispose(E): E ends dying on no list
const R1f = (M, mk = grow) => {
    const r = mk(M), log = [], d0 = r.stats().totalDisposals;
    const e = r.effect(() => { r.onCleanup(() => { log.push("E"); }); });
    const pe = PTR(e);
    arm("postCleanup", 0);
    const d = tr(() => r.dispose(e)), hits = disarm();
    const l0 = live(r), record = rec(pe);
    const a = tr(() => r.reset()), la = live(r), b = tr(() => r.reset()), lb = live(r);
    return { tuple: [d, hits, l0, a, la, b, lb, log.join(""), r.stats().totalDisposals - d0], record };
};
const R1 = memo(() => R1f(S));
// R2 (shape 2): T owns C, descend k=0: T and C dying, C's owner is T, nothing parked
const R2f = (M, mk = grow) => {
    const r = mk(M), log = [], d0 = r.stats().totalDisposals;
    let c;
    const t = r.effect(() => {
        r.onCleanup(() => { log.push("T"); });
        c = r.effect(() => { r.onCleanup(() => { log.push("C"); }); });
    });
    const pt = PTR(t), pc = PTR(c);
    arm("descend", 0);
    const d = tr(() => r.dispose(t)), hits = disarm();
    const l0 = live(r), recT = rec(pt, { T: pt }), recC = rec(pc, { T: pt });
    const a = tr(() => r.reset()), la = live(r), b = tr(() => r.reset()), lb = live(r);
    return { tuple: [d, hits, l0, a, la, b, lb, log.join(""), r.stats().totalDisposals - d0], recT, recC };
};
const R2 = memo(() => R2f(S));
// R3 (shape 3): A > B > C, descend k=1 (the second descent: B -> C). While the resets run, every op-2 announcement (only C's is left)
// records whether A's and B's nextFree marks are already cleared.
const R3f = (M) => {
    const r = grow(M), log = [], d0 = r.stats().totalDisposals;
    let b, c;
    const a = r.effect(() => {
        r.onCleanup(() => { log.push("A"); });
        b = r.effect(() => {
            r.onCleanup(() => { log.push("B"); });
            c = r.effect(() => { r.onCleanup(() => { log.push("C"); }); });
        });
    });
    const pa = PTR(a), pb = PTR(b), pc = PTR(c);
    arm("descend", 1);
    const d = tr(() => r.dispose(a)), hits = disarm();
    const l0 = live(r);
    // derived by reading teardown (not in the ASSERTIONS): A and B announced op 2 before descending, C was cut at entry
    const recs = [rec(pa, { A: pa, B: pb }), rec(pb, { A: pa, B: pb }), rec(pc, { A: pa, B: pb })];
    const seen = [];
    r.onGraphMutation((op) => { if (op === 2) seen.push([pa.nextFree === null, pb.nextFree === null]); });
    const x = tr(() => r.reset()), lx = live(r), y = tr(() => r.reset()), ly = live(r);
    return { tuple: [d, hits, l0, x, lx, y, ly, log.join(""), r.stats().totalDisposals - d0], seen, recs };
};
const R3 = memo(() => R3f(S));
describe("fix171 R1-R3: orphans left by dispose() are recovered by reset()", () => {
    it("R1 shape 1: tuple", () => same(R1().tuple, ["THROW ORPHAN-PLANT", 1, "1/0", "ok", "0/0", "ok", "0/0", "E", 1], "R1"));
    it("R1 shape 1: the orphan's record (dying, op 2 + cleanups done, no owner, no mark)", () => same(R1().record, [256, 1538, null, null], "R1 record"));
    it("R2 shape 2: tuple", () => same(R2().tuple, ["THROW ORPHAN-PLANT", 1, "2/0", "ok", "0/0", "ok", "0/0", "CT", 2], "R2"));
    it("R2 shape 2: records of T and C", () => {
        same(R2().recT, [256, 1026, null, null], "R2 T");
        same(R2().recC, [256, 2, "T", null], "R2 C");
    });
    it("R3 shape 3: tuple", () => same(R3().tuple, ["THROW ORPHAN-PLANT", 1, "3/0", "ok", "0/0", "ok", "0/0", "CBA", 3], "R3"));
    it("R3 shape 3: the marks are cleared before C resumes", () => same(R3().seen, [[true, true]], "R3 op-2 record"));
    it("R3 shape 3: records of A, B, C", () => same(R3().recs, [[256, 1026, null, null], [256, 1026, "A", null], [256, 2, "B", null]], "R3 records"));
});

// ---- R4: the CI signature: the plant fires inside reset() -----------------------------------------------------------------------------------
// E: effect, cleanup "E". L: computed whose cleanup logs "L" and creates effect N (cleanup "N"). postCleanup k=0 is armed around reset 1 and
// fires on E (the only effect then); reset() 1 throws the mark.
const R4f = (M) => {
    const r = grow(M), log = [], d0 = r.stats().totalDisposals;
    r.effect(() => { r.onCleanup(() => { log.push("E"); }); });
    const L = r.computed(() => {
        r.onCleanup(() => {
            log.push("L");
            r.effect(() => { r.onCleanup(() => { log.push("N"); }); });
        });
        return 1;
    });
    L();
    arm("postCleanup", 0);
    const s = settle(r), hits = disarm();
    return { tuple: s.t, thrownIsMark: s.thrown === MARK, hits, log: log.join(""), delta: r.stats().totalDisposals - d0 };
};
const R4 = memo(() => R4f(S));
describe("fix171 R4: the CI signature (no dispose; the orphan appears inside reset())", () => {
    it("R4 settle tuple", () => same(R4().tuple, ["threw", "0/0", "ok", "0/0"], "R4 settle"));
    it("R4 reset 1 throws the marked error itself, the plant ran once", () => {
        assert.equal(R4().thrownIsMark, true, "thrown value is MARK");
        assert.equal(R4().hits, 1, "plant hits");
    });
    it("R4 log and disposals", () => {
        assert.equal(R4().log, "ELN", "log");
        assert.equal(R4().delta, 3, "totalDisposals delta (E, L, N)");
    });
});

// ---- R10: a bottom parked by teardown's own catch (the false arm of `dyingHead === null`) -------------------------------------------------------
// The R2 shape, but the descend plant throws a PLAIN Error, which the staged catch handles as the real one does: it parks C on dyingHead.
// Then dyingHead is non-null when reset() starts, so the scan must not run (it would park the tail again, pointing at itself).
const R10f = (M) => {
    const r = grow(M), log = [], d0 = r.stats().totalDisposals;
    const t = r.effect(() => {
        r.onCleanup(() => { log.push("T"); });
        r.effect(() => { r.onCleanup(() => { log.push("C"); }); });
    });
    P.plain = true;
    arm("descend", 0);
    const d = tr(() => r.dispose(t)), hits = disarm();
    P.plain = false;
    const l0 = live(r);
    const a = tr(() => r.reset()), la = live(r), b = tr(() => r.reset()), lb = live(r);
    return [d, hits, l0, a, la, b, lb, log.join(""), r.stats().totalDisposals - d0];
};
const R10 = memo(() => R10f(S));
describe("fix171 R10: a bottom parked by teardown's catch is resumed, not scanned", () => {
    it("R10 tuple", () => same(R10(), ["THROW PLAIN", 1, "2/0", "ok", "0/0", "ok", "0/0", "CT", 2], "R10"));
});

// ---- R11: a dying child in pool slot 0 under a dying owner (resetWalk pass 1 must visit slot 0) -----------------------------------------------
// The R2 shape, but the registry's first two effects x, y are disposed (x THEN y) so the free list hands y's slot to T and x's slot -- pool
// slot 0 of a fresh registry -- to C. Pass 1 marks each dying owner by walking the pool down to index 0: skipping slot 0 leaves T
// unmarked, so pass 2 parks T as a bottom beside C.
// x's slot is pool slot 0 only by eager prealloc's free order; M-P1SLOT0's kill is what proves it (another order leaves R11 green).
const R11f = (M) => {
    const r = grow(M), log = [], d0 = r.stats().totalDisposals;
    const x = r.effect(() => {}), y = r.effect(() => {});
    const px = PTR(x), py = PTR(y);
    r.dispose(x); r.dispose(y);
    let c;
    const t = r.effect(() => {
        r.onCleanup(() => { log.push("T"); });
        c = r.effect(() => { r.onCleanup(() => { log.push("C"); }); });
    });
    const pt = PTR(t), pc = PTR(c);
    const slots = { cIsX: pc === px, tIsX: pt === px, tIsY: pt === py };
    arm("descend", 0);
    const d = tr(() => r.dispose(t)), hits = disarm();
    const l0 = live(r);
    const a = tr(() => r.reset()), la = live(r), b = tr(() => r.reset()), lb = live(r);
    // want = R2's tuple with totalDisposals delta 4 (x, y, T, C) instead of 2
    return { tuple: [d, hits, l0, a, la, b, lb, log.join(""), r.stats().totalDisposals - d0], slots };
};
const R11 = memo(() => R11f(S));
describe("fix171 R11: a dying child in pool slot 0 under a dying owner is recovered", () => {
    it("R11 precondition (C in x's slot, T in y's), then the tuple", () => {
        same(R11().slots, { cIsX: true, tIsX: false, tIsY: true }, "R11 layout");
        same(R11().tuple, ["THROW ORPHAN-PLANT", 1, "2/0", "ok", "0/0", "ok", "0/0", "CT", 4], "R11");
    });
});

// ---- R12, R13: unused slots -----------------------------------------------------------------------------------------------------------------
// R1's and R2's programs in a lazy pool whose last segment is half full (256 of 512 slots, 300 signals): both scans walk a segment from its
// end, so they meet its unused slots before its nodes.
const halfFull = (M) => {
    const r = M.createRegistry({ onCapacityExceeded: "grow", maxNodes: 1024, maxLinks: 4096, prealloc: "lazy" });
    for (let i = 0; i < 300; i++) r.signal(i);
    assert.equal(r.stats().nodePoolPopulation, 512);
    return r;
};
const R12f = (M) => R1f(M, halfFull), R13f = (M) => R2f(M, halfFull);
describe("R12, R13: orphans in a segment with unused slots are recovered", () => {
    it("R12 shape 1: tuple", () => same(R12f(S).tuple, ["THROW ORPHAN-PLANT", 1, "301/0", "ok", "0/0", "ok", "0/0", "E", 301], "R12"));
    it("R13 shape 2: tuple (C is resumed before T)", () => same(R13f(S).tuple, ["THROW ORPHAN-PLANT", 1, "302/0", "ok", "0/0", "ok", "0/0", "CT", 302], "R13"));
});
// ---- R14: a dying child in the first segment, its dying owner in the last (both scans must walk every segment) ------------------------------
const R14f = (M) => {
    const r = M.createRegistry({ onCapacityExceeded: "grow", maxNodes: 1024, maxLinks: 4096, prealloc: "lazy" }), log = [], hs = [];
    for (let i = 0; i < 300; i++) hs.push(r.signal(i));
    const lo = PTR(hs[10]), hi = PTR(hs[290]);   // segment 1 (256 slots), segment 2
    r.dispose(hs[10]); r.dispose(hs[290]);   // the owner takes the slot freed last
    let c;
    const t = r.effect(() => {
        r.onCleanup(() => { log.push("T"); });
        c = r.effect(() => { r.onCleanup(() => { log.push("C"); }); });
    });
    const slots = [PTR(t) === hi, PTR(c) === lo];
    arm("descend", 0);
    const d = tr(() => r.dispose(t)), hits = disarm(), l0 = live(r);
    const a = tr(() => r.reset()), la = live(r), b = tr(() => r.reset()), lb = live(r);
    return { slots, tuple: [d, hits, l0, a, la, b, lb, log.join("")] };
};
describe("R14: an orphan pair across two pool segments is recovered", () => {
    it("R14 layout, then the tuple", () => {
        const x = R14f(S);
        same(x.slots, [true, true], "R14 layout");
        same(x.tuple, ["THROW ORPHAN-PLANT", 1, "300/0", "ok", "0/0", "ok", "0/0", "CT"], "R14");
    });
});

// ---- R5: nested reset() ---------------------------------------------------------------------------------------------------------------------
// computed c owns effect P, P owns effect C. s.set(1); c() re-runs c, which disposes P: C's cleanup (first) calls reset() from inside the
// outer walk (tdWalks 2): it must not recover the outer walk's dying nodes (they are no orphans). The body creates P only once, so the dead
// c's body adds nothing. Want the cleanups in order C>, C<, P.
const R5f = (M) => {
    const r = grow(M), log = [];
    const s = r.signal(0);
    let q = null, made = false;
    const c = r.computed(() => {
        s();
        if (made) return 0;
        made = true;
        r.effect(() => {
            r.onCleanup(() => { log.push("P"); });
            r.effect(() => {
                r.onCleanup(() => {
                    log.push("C>");
                    q = [tr(() => r.reset()), live(r)];
                    log.push("C<");
                });
            });
        });
        return 1;
    });
    c();
    s.set(1);
    tr(() => c());
    return { log: log.join(), q, fin: live(r) };
};
const R5 = memo(() => R5f(S));
describe("fix171 R5: a nested reset() leaves the outer walk's dying nodes alone", () => {
    it("R5 order and counts", () => {
        same(R5().log, "C>,C<,P", "R5 log");
        same(R5().q, ["ok", "2/0"], "R5 nested reset");
        same(R5().fin, "0/0", "R5 final live");
    });
});

// ---- R7: plain resets (no orphan, no plant) -------------------------------------------------------------------------------------------------
const R7f = (M) => {
    const r = grow(M), s = r.signal(0), c = r.computed(() => s() + 1);
    r.effect(() => { s(); c(); });
    r.effect(() => { r.onCleanup(() => {}); });
    // an empty registry: nothing dying, nothing live: the scan must end the walk, not count it
    return [settle(r).t, settle(grow(M)).t];
};
const R7 = memo(() => R7f(S));
describe("fix171 R7: plain resets", () => {
    it("R7 a graph with a signal, a computed and effects with cleanups", () => same(R7()[0], ["ok", "0/0", "ok", "0/0"], "R7"));
    it("R7 an empty registry (kills M-DC0)", () => same(R7()[1], ["ok", "0/0", "ok", "0/0"], "R7 empty"));
});

// ---- A2: an orphan whose owner is a FREE pool slot ------------------------------------------------------------------------------------------
// Constructed input for the "o.flags === 256" guard of the marking pass (LEDGER #171, A2): E is an orphan; F is a disposed effect (flags 0,
// on the free list); E.owner is pointed at F. Marking F.nextFree would overwrite the free-list link. With the guard F is left alone: after
// reset() four new effects get four DISTINCT slots, all live and all run once. Unguarded, E -> F -> E is a cycle, so slots repeat.
const A2f = (M) => {
    const r = grow(M);
    const e = r.effect(() => { r.onCleanup(() => {}); });
    const f = r.effect(() => {});
    const pe = PTR(e), pf = PTR(f);
    arm("postCleanup", 0);
    const d = tr(() => r.dispose(e)), hits = disarm();
    const df = tr(() => r.dispose(f));
    const pre = [d, hits, df, live(r), pe.flags, pf.flags];
    pe.owner = pf;   // white-box
    const a = tr(() => r.reset()), la = live(r);
    const runs = [0, 0, 0, 0], ptrs = [];
    for (let i = 0; i < 4; i++) ptrs.push(PTR(r.effect(() => { runs[i]++; })));
    return { pre, post: [a, la, live(r), new Set(ptrs).size, runs.join()] };
};
const A2 = memo(() => A2f(S));
describe("fix171 A2: a FREE slot as an orphan's owner keeps the free list intact", () => {
    it("A2 set-up: E is an orphan (dying), F is free", () => same(A2().pre, ["THROW ORPHAN-PLANT", 1, "ok", "1/0", 256, 0], "A2 pre"));
    it("A2 after reset(): nothing live, four effects in four distinct slots, each ran once", () =>
        same(A2().post, ["ok", "0/0", "4/0", 4, "1,1,1,1"], "A2 post"));
});

// ---- R9: retention (needs --expose-gc), lite-leak as test/103 "A5+ retention" ------------------------------------------------------------------
// R8 (a GC-bytes budget of the recovery) was dropped: an in-process heapUsed bracket with a 1 B per orphan bound is a flake class here
// (OSR, pretenuring, concurrent compiler); no allocation claim is made for the scan.
const HAVE_GC = typeof globalThis.gc === "function";
if (!HAVE_GC && !CHILD) console.log("# fix171 R9 skipped: globalThis.gc is missing (run with --expose-gc, npm run test:gc)");
const nap = (ms) => new Promise((res) => setTimeout(res, ms));
const NOOP = () => {};
// K shape-1 orphans in registry r (one plant per dispose); every body is tracked by the leak tracker
function orphans(r, K, tracker, id0) {
    for (let i = 0; i < K; i++) {
        const body = () => { r.onCleanup(NOOP); };
        tracker.track(body, null, id0 + i);
        const e = r.effect(body);
        arm("postCleanup", 0);
        try { r.dispose(e); } catch (x) { if (x !== MARK) throw x; }
        assert.equal(P.hits, 1, "plant hits");
    }
}
describe("fix171 R9 retention: a recovered orphan's body is collected", () => {
    it("R9 K=200 effect bodies, 3 cycles: tracker.size() === 0 after reset + gc (lite-leak)", { skip: !HAVE_GC }, async () => {
        const tracker = createLeakTracker({ name: "t152", onLeak() {}, onWarning() {} });
        const r = grow(S, 1024, 2048), K = 200;
        for (let cycle = 0; cycle < 3; cycle++) {
            orphans(r, K, tracker, cycle * K);
            assert.equal(live(r), K + "/0", "orphans live before the reset, cycle " + cycle);
            assert.ok(tracker.size() > 0, "the tracker holds the bodies while the orphans are live");
            r.reset();
            assert.equal(live(r), "0/0", "recovered, cycle " + cycle);
            for (let i = 0; i < 30 && tracker.size() > 0; i++) { await nap(10); globalThis.gc(); }
            assert.equal(tracker.size(), 0, "bodies still held, cycle " + cycle);
        }
    });
});

// ---- R6: the scan itself overflows (fixed engine only: the anchors are the landed hunk) -------------------------------------------------------
// R3's orphan chain, then scanPark / scanMark k=0 throws a RangeError at the top of a pass loop body: reset() 1 throws it with the nodes
// still live; reset() 2 rescans (stale marks are rewritten) and recovers everything, cleanups in the order C, B, A.
const SCAN_MARK = "const o = d.owner; if (o !== null && o.flags === 256", SCAN_PARK = "const d = ch[i]; if (d === undefined) continue; if (d.flags === 256 /* FLAG_DYING */) {";
const R6f = (M, site) => {
    const r = grow(M), log = [];
    let b, c;
    const a = r.effect(() => {
        r.onCleanup(() => { log.push("A"); });
        b = r.effect(() => {
            r.onCleanup(() => { log.push("B"); });
            c = r.effect(() => { r.onCleanup(() => { log.push("C"); }); });
        });
    });
    arm("descend", 1);
    const d = tr(() => r.dispose(a)), h0 = disarm();
    arm(site, 0);
    const x = tr(() => r.reset()), lx = live(r), h1 = disarm();
    const y = tr(() => r.reset()), ly = live(r), z = tr(() => r.reset()), lz = live(r);
    return [d, h0, x, lx, h1, y, ly, log.join(""), z, lz];
};
let M6 = null;
if (!OVERRIDE && !CHILD) M6 = await load(rep(rep(stage(), SCAN_MARK, 'globalThis.__lsOrphan.at("scanMark"); ' + SCAN_MARK), SCAN_PARK, 'const d = ch[i]; if (d === undefined) continue; globalThis.__lsOrphan.at("scanPark"); if (d.flags === 256 /* FLAG_DYING */) {'));
else if (!CHILD) console.log("# fix171 R6 skipped (LS_ENGINE): the scan anchors belong to the fixed engine");
describe("fix171 R6: an overflow inside the scan leaves reset() retryable", () => {
    for (const site of ["scanMark", "scanPark"])
        it("R6 " + site + " k=0", { skip: M6 === null }, () =>
            same(R6f(M6, site), ["THROW ORPHAN-PLANT", 1, "THROW Maximum call stack size exceeded", "3/0", 1, "ok", "0/0", "CBA", "ok", "0/0"], "R6 " + site));
});


// ---- the mutants (A3, TASK 6) -----------------------------------------------------------------------------------------------------------------
// Each mutant is one rep() (exactly one match) on the staged fixed text, run in a child process (timeout + SIGKILL: a mutant may hang). It is
// KILLED when it CHANGES the tuple of a row it names (or hangs / crashes after it loaded; a child that never loaded its mutant is INVALID and fails); the tuples are printed. Skipped under LS_ENGINE: the anchors are
// the landed hunk's text.
const ALL = (M) => {
    const out = {};
    for (const [k, f] of Object.entries({ R1: R1f, R2: R2f, R3: R3f, R4: R4f, R5: R5f, R7: R7f, A2: A2f, R10: R10f, R11: R11f, R12: R12f, R13: R13f, R14: R14f })) {
        try { out[k] = f(M); } catch (e) { out[k] = "ROW THREW " + String(e && e.message).slice(0, 80); }
    }
    return out;
};
if (CHILD) {
    console.log("MUTRESULT " + JSON.stringify(ALL(S)));
    process.exit(0);
}
describe("fix171 mutants: each changes the tuple of the row it names", () => {
    const skip = OVERRIDE ? "LS_ENGINE: the mutant anchors belong to the fixed engine" : false;
    if (skip) console.log("# fix171 mutants skipped: " + skip);
    for (const m of MUTANTS)
        it(m.name + " kills " + m.rows.join("/"), { skip }, () => {
            const want = ALL(S);
            const res = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
                encoding: "utf8", timeout: m.timeout || 90000, killSignal: "SIGKILL", env: { ...process.env, LS_MUT: m.name }
            });
            assert.ok(String(res.stdout).includes("MUTLOADED " + m.name), m.name + " INVALID: the mutant did not load: " + String(res.stderr).slice(0, 300));
            if (res.error || res.signal || res.status !== 0) {
                console.log("# " + m.name + ": child ended abnormally (" + (res.signal || (res.error && res.error.message) || res.status) + ") -> KILLED");
                return;
            }
            const line = res.stdout.split("\n").find((l) => l.startsWith("MUTRESULT "));
            assert.ok(line, "no MUTRESULT line: " + res.stderr.slice(0, 300));
            const got = JSON.parse(line.slice(10));
            let killed = false;
            for (const row of m.rows) {
                const diff = JSON.stringify(got[row]) !== JSON.stringify(want[row]);
                console.log("# " + m.name + " " + row + ": " + (diff ? "KILLED" : "SURVIVED") + " got " + JSON.stringify(got[row]));
                killed ||= diff;
            }
            assert.ok(killed, m.name + " SURVIVED: no named row changed");
        });
});
