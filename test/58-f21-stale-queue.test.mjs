// test/58-f21-stale-queue.test.mjs -- F21 (LEDGER #35): a queued / scheduled node disposed and recycled
// while its stale queue entry is still pending.
//
// F21: disposeNode frees a QUEUED / scheduled node's slot; a new resident reuses it and the stale queue
// entry then ran the new resident (spurious run, double scheduler call, or a bogus "flush passes exceeded"
// CycleError at creation). The fix ("qskip2"): flushEffects runs a queue entry only if its node is still
// FLAG_QUEUED (scheduler branch and executeEffect branch alike). 0 B, no new flag bit.
//
// Oracle: .handoff/PLAN-F21.md PLANNER DELTA 2 (items 3-4, ASSERTION 2-3, O16-O19) + vectors; no expected value
// is copied from a kernel run except the KNOWN rows (measured HEAD numbers, D5) and the HEAD poolGrowths delta.
// ARM-AFTER-CREATION latch (N6 D1): rows (a) probe-f21, P8, P5, P7 create a 2-effect cycle; F-b33-1 makes a creation-time
// self-write throw at creation, so the 2nd effect reads b() unconditionally and writes a only once `armed` (a plain
// non-reactive let) is set immediately before the arming write. Expected values are unchanged.
// Kernel: LITE_SIGNAL_KERNEL (absolute path to a Signal.js with a sibling Watch.js), default ../Signal.js.
//
// RED-FIRST on HEAD 740edfc (proven): probe-f21 (a), P2_Afirst (b), P3 (c), P8 (c), d, D1 (f), rows 7 and 8 (e), PX3.
// PRESERVATION / KNOWN rows (green on HEAD and on the fix): P5, P7, P2_Bfirst, row 3, C1, C3, U1, R2-ABA (re-derived b230 U3-PIN on 29731ff9:
// throw + grow rows, red on b5289277 by design, see the rows), self-dispose,
// keep-QUEUED (deferred scheduler: one scheduler call per pending period), KNOWN R1, KNOWN R2.
// Mutants (DELTA 2 item 4) and the row that kills each:
//   Q1 no QUEUED test (= HEAD) ................. probe-f21
//   Q2 test on the executeEffect branch only ... P2_Afirst
//   Q3 test on the scheduler branch only ....... P3
//   Q4 (flags & (EFFECT|COMPUTING)) === EFFECT . P2_Afirst + D1
//   Q5 inverted polarity ....................... P7
// Review-b38 mutants (.handoff/frozen/review-b38/mut): M2 / M3 clear QUEUED at the scheduler call and M7
// re-push while QUEUED -> keep-QUEUED (M2 / M3 also KNOWN R1).
// C1 (N=1000 children, default registry) also guards against the rejected pinning design (fix3), which
// exhausted capacity.
// KNOWN rows are residuals R1 / R2, EQUAL TO HEAD (maintainer D5: documented, not fixed). They are pinned
// with the measured numbers so any change is visible:
//   R1 scheduled recycled resident legitimately queued in the window: scheduler 3 calls (ideal 2), body runs 2.
//   R2 unscheduled recycled resident runs early at the stale position; order "C0,C,M"; with a later write in
//      the same pass the body runs 3 (ideal 2), final value correct.
import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const KPATH = process.env.LITE_SIGNAL_KERNEL ?? new URL('../Signal.js', import.meta.url).pathname;
const { createRegistry, CapacityError } = await import(KPATH);

test('kernel under test', (t) => {
    const sha = createHash('sha256').update(readFileSync(KPATH)).digest('hex');
    t.diagnostic('kernel ' + KPATH + ' sha256 ' + sha);
    assert.equal(typeof createRegistry, 'function');
});

// poolGrowths deltas of rows 7 / 8, MEASURED on frozen HEAD 740edfc (DELTA 2: "delta = HEAD's"); the fix must not change them.
const HEAD_GROW7 = 0, HEAD_GROW8 = 0;

const tryMsg = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };

// Create signals until the free list is empty (free = nodePoolPopulation - activeNodes).
function exhaustFreeList(r) {
    const st = r.stats();
    let free = st.nodePoolPopulation - st.activeNodes;
    while (free-- > 0) r.signal(-1);
}

function p2Row(bFirst, label) {
    it(label, () => {
        const r = createRegistry({ maxFlushPasses: 8 });
        const s = r.signal(0), t = r.signal(0);
        let stopB = null, sched = 0, made = false; const order = [];
        const mkA = () => r.effect(() => { if (s() === 1) { order.push('A'); if (!made) { made = true; stopB(); r.effect(() => { t(); }, { scheduler: () => { sched++; order.push('S'); } }); } } });
        const mkB = () => r.effect(() => { if (s() === 1) order.push('B'); });
        if (bFirst) { stopB = mkB(); mkA(); } else { mkA(); stopB = mkB(); }
        s.set(1);
        // PLAN 1b: A first -> sched 1, order "A,S" (S called once at creation; B stopped before it ran).
        // Control (B first): B runs, then A stops it and creates S: "B,A,S", sched 1 (unchanged by the fix).
        assert.equal(sched, 1);
        assert.equal(order.join(','), bFirst ? 'B,A,S' : 'A,S');
        r.destroy();
    });
}

describe("F21 red-first", () => {
    it("(a) probe-f21: stale entry after a cycle abort does not break the next effect", () => {
        const r = createRegistry({ maxFlushPasses: 8 });
        const a = r.signal(0), b = r.signal(0);
        let armed = false;
        const e1 = r.effect(() => { b.set(a() + 1); });
        const e2 = r.effect(() => { const v = b(); if (armed) a.set(v + 1); });
        let cyc = null; armed = true; try { a.set(500); } catch (e) { cyc = e.message; }
        e2(); e1(); r.dispose(a); r.dispose(b);
        const s1 = r.signal(1), w = r.signal(0);
        let runs = 0, err = null;
        try { r.effect(() => { runs++; w.set(s1() + 1); }); } catch (e) { err = e.message; }
        // Expected per PLAN ASSERTION 1a: the abort raises the cycle once; creation does not throw;
        // the new effect runs exactly once and is the only effect.
        assert.equal(cyc, 'CycleError: flush passes exceeded');
        assert.equal(err, null);
        assert.equal(runs, 1);
        assert.equal(r.stats().effects, 1);
        r.destroy();
    });

    p2Row(false, "P2_Afirst: same-pass recycle of a scheduled resident (A first) runs the scheduler once");

    it("(c) P8: test/19 shape on a fresh registry -- no creation-time error after a dead cycle", () => {
        const r = createRegistry();
        const a = r.signal(0), b = r.signal(0);
        const sA = r.effect(() => { const v = a(); if (v < 500) b.set(v + 1); });
        let armed = false;
        const sB = r.effect(() => { const v = b(); if (armed && v < 500) a.set(v + 1); });
        let cyc = null; armed = true; try { a.set(1); } catch (e) { cyc = e.message; }
        sB(); sA(); r.dispose(a); r.dispose(b);
        const s1 = r.signal(1), w = r.signal(0); let runs = 0, err = null;
        try { r.effect(() => { runs++; w.set(s1() + 1); }); } catch (e) { err = e.message; }
        assert.match(cyc, /flush passes exceeded/);
        assert.equal(err, null);          // PLAN 1c: err null
        assert.equal(r.stats().effects, 1); // PLAN 1c: effects 1
        assert.equal(runs, 1);
        r.destroy();
    });

    it("(c) P3: creation-time CycleError, then the next effect() is clean", () => {
        const r = createRegistry({ maxFlushPasses: 8 });
        const s1 = r.signal(1), w = r.signal(0);
        const go = r.signal(false), a = r.signal(0), b = r.signal(0);
        const e1 = r.effect(() => { if (go()) b.set(a() + 1); });
        const e3 = r.effect(() => { if (go()) a.set(b() + 1); });
        let createErr = null; try { r.effect(() => { go.set(true); }); } catch (e) { createErr = e.message; }
        e1(); e3();
        let runs = 0, err = null;
        try { r.effect(() => { runs++; w.set(s1() + 1); }); } catch (e) { err = e.message; }
        assert.match(createErr, /flush passes exceeded/); // PLAN 1c
        assert.equal(err, null);
        assert.equal(runs, 1);
        assert.equal(r.stats().effects, 1);
        r.destroy();
    });

    it("(d) cleanup re-queues the disposing node in a batch: a scheduled C recycling its slot is scheduled once", () => {
        const r = createRegistry();
        const d = r.signal(0), t = r.signal(0); let sched = 0;
        const stopB = r.effect(() => { d(); r.onCleanup(() => { d.set(99); }); });
        r.batch(() => { stopB(); r.effect(() => { t(); }, { scheduler: () => { sched++; } }); });
        // PLAN 1d: sched 1 (creation call only; the stale entry must not call C's scheduler again).
        assert.equal(sched, 1);
        r.destroy();
    });

    it("(e) row 7: free list exhausted, miss inside an open batch with a stale entry queued: scheduled once", () => {
        const r = createRegistry({ onCapacityExceeded: 'grow' });
        const s = r.signal(0), t = r.signal(0); let sched = 0;
        const stopB = r.effect(() => { s(); });
        exhaustFreeList(r);
        const g0 = r.stats().poolGrowths;
        r.batch(() => {
            s.set(1);                 // B queued
            stopB();                  // stale entry stays in the queue
            r.effect(() => { t(); }, { scheduler: () => { sched++; } }); // free list empty -> miss inside an open batch
        });
        // Row 7 (DELTA 2): no CapacityError (policy 'grow'), C's scheduler called once (creation only; the stale
        // entry must be skipped -> HEAD calls it twice), poolGrowths delta = HEAD's (measured on 740edfc).
        assert.equal(sched, 1);
        assert.equal(r.stats().poolGrowths - g0, HEAD_GROW7);
        r.destroy();
    });

    it("(e) row 8 MF1: a depth-0 scheduler mid-flush stops a queued B and creates a scheduled C with the free list exhausted", () => {
        const r = createRegistry({ onCapacityExceeded: 'grow' });
        const s = r.signal(0), t = r.signal(0); let sched = 0, stopB = null, sRuns = 0;
        r.effect(() => { s(); }, { scheduler: (run) => { if (sRuns++ === 0) { run(); return; } stopB(); r.effect(() => { t(); }, { scheduler: () => { sched++; } }); run(); } });
        stopB = r.effect(() => { s(); });
        exhaustFreeList(r);
        const g0 = r.stats().poolGrowths;
        s.set(1);
        // Row 8 (DELTA 2): S is queued before B; S's scheduler runs at depth 0 inside the flush, stops B (stale
        // entry pending), creates C with no free slot: no CapacityError (policy 'grow'), C scheduled once
        // (HEAD twice), poolGrowths delta = HEAD's (measured on 740edfc).
        assert.equal(sched, 1);
        assert.equal(r.stats().poolGrowths - g0, HEAD_GROW8);
        r.destroy();
    });

    it("(f) D1 thunk re-entry: a saved run() called while a new entry is pending, then stop + scheduled C", () => {
        const r = createRegistry();
        const s = r.signal(0), t = r.signal(0); let saved = null, sched = 0, sched2 = 0;
        const stop = r.effect(() => { s(); }, { scheduler: (run) => { sched++; saved = run; } });
        saved(); // first run
        r.batch(() => { s.set(1); saved(); stop(); r.effect(() => { t(); }, { scheduler: () => { sched2++; } }); });
        // PLAN 1f: sched2 1 (HEAD 2; mask-only fix 2; M4 2). Must-pass (D1 ruled (b)), no todo.
        assert.equal(sched2, 1);
        r.destroy();
    });

    it("PX3: onDisconnect re-queues a node inside stopE() in a batch; a scheduled C recycling the slot is scheduled once", () => {
        const r = createRegistry({ prealloc: 'eager' });
        const a = r.signal(0), b = r.signal(0); let sched = 0;
        const stopE = r.effect(() => { a(); b(); });
        r.observeObservers(a, { onDisconnect: () => b.set(b.peek() + 1) });
        r.batch(() => { stopE(); r.effect(() => {}, { scheduler: () => { sched++; } }); });
        // xprobe.mjs PX3 / ASSERTION 2: sched 1 (creation only). HEAD 2.
        assert.equal(sched, 1);
        r.destroy();
    });
});

describe("F21 preservation and mutant rows", () => {
    p2Row(true, "P2_Bfirst (control, preservation): B runs before A stops it");

    it("row 3 (b) unscheduled same-pass recycle (KNOWN R2 class = HEAD): C body runs exactly 2, order C0,C,M", () => {
        const r = createRegistry({ maxFlushPasses: 8 });
        const s = r.signal(0), u = r.signal(0);
        const order = []; let stopB = null, made = false;
        r.effect(() => { // A
            if (s() === 1 && !made) {
                made = true; stopB();
                r.effect(() => { u(); order.push(order.includes('C0') ? 'C' : 'C0'); });
                u.set(1);
            }
        });
        stopB = r.effect(() => { s(); }); // B
        r.effect(() => { if (s() === 1) order.push('M'); }); // M
        s.set(1);
        // DELTA 2 item 3 task 4: C runs exactly twice (creation + one legit re-run); the legit re-run happens early
        // at the stale entry's position (KNOWN R2 class, same as HEAD): "C0,C,M". Preservation row.
        assert.equal(order.filter((x) => x !== 'M').length, 2);
        assert.equal(order.join(','), 'C0,C,M');
        r.destroy();
    });

    // Kills M2 / M3 (clear QUEUED just before / after the scheduler call) and M7 (re-push while QUEUED in markDownstream).
    // Oracle (hand-derived): scheduler calls = creation + one per pending period (writes 1,2 share one period);
    // body runs = creation + one per thunk run (2 after the first drain, 3 after the second; HEAD agrees).
    it("a scheduled effect keeps QUEUED until its thunk runs (one scheduler call per pending period)", () => {
        const r = createRegistry(); const s = r.signal(0);
        let sched = 0, runs = 0, last = null; const pend = [];
        r.effect(() => { last = s(); runs++; }, { scheduler: (run) => { sched++; pend.push(run); } });
        for (const f of pend.splice(0)) f();            // creation run: sched 1, runs 1
        s.set(1); s.set(2);                              // two writes while the thunk is held: ONE scheduler call
        assert.equal(sched, 2);
        for (const f of pend.splice(0)) f();            // one thunk run reads the latest value
        assert.equal(runs, 2);
        assert.equal(last, 2);
        s.set(3); for (const f of pend.splice(0)) f();  // new pending period
        assert.equal(sched, 3);
        assert.equal(runs, 3);
        assert.equal(last, 3);
        r.destroy();
    });

    it("P5: a live cycle re-raises 'flush passes exceeded' on every later write", () => {
        const r = createRegistry({ maxFlushPasses: 8 });
        const a = r.signal(0), b = r.signal(0), q = r.signal(0);
        let armed = false;
        r.effect(() => { b.set(a() + 1); }); r.effect(() => { const v = b(); if (armed) a.set(v + 1); });
        armed = true;
        assert.match(tryMsg(() => a.set(500)), /flush passes exceeded/);
        assert.match(tryMsg(() => q.set(1)), /flush passes exceeded/);
        assert.match(tryMsg(() => q.set(2)), /flush passes exceeded/);
        r.destroy();
    });

    // F-LATE-1 re-pin (1.6.1, LEDGER #132, landed 04a4fde3, Q3 (a) ruled): a top-level dispose() runs as a batch and flushes
    // once the node is gone, so the bystander left queued by the abort now runs exactly once in x1()'s closing flush (base
    // cb17aa7c: on the next write, q.set(1)), then 0 on x2() and on every later write; still exactly once in total. Red on
    // base (x1 0, q1 1) and on the landed file with disposeGuarded's closing flushShielded() dropped (the same x1 0, q1 1).
    it("P7: a bystander queued at the abort runs exactly once, in the first top-level dispose's closing flush, then 0", () => {
        const r = createRegistry({ maxFlushPasses: 8 });
        const a = r.signal(0), b = r.signal(0), q = r.signal(0); let lr = 0;
        const x1 = r.effect(() => { b.set(a() + 1); }); let armed = false;
        const x2 = r.effect(() => { const v = b(); if (armed) a.set(v + 1); });
        r.effect(() => { a(); lr++; });
        armed = true;
        assert.match(tryMsg(() => a.set(500)), /flush passes exceeded/);
        const l0 = lr; x1(); const d1 = lr - l0; x2(); const d2 = lr - l0 - d1;
        const at = lr; q.set(1); const n1 = lr - at; q.set(2);
        assert.deepEqual([d1, d2, n1, lr - at - n1, lr - l0], [1, 0, 0, 0, 1]);
        r.destroy();
    });

    it("U1 (mutant row, green on HEAD): parent + 64 children recreated every pass never grows the pool (pool must stay bounded)", () => {
        const r = createRegistry({ onCapacityExceeded: 'grow' }); const s = r.signal(0);
        r.effect(() => { s(); for (let i = 0; i < 64; i++) r.effect(() => { s(); }); });
        for (let i = 0; i < 10; i++) s.set(s() + 1);
        const g0 = r.stats().poolGrowths;
        for (let i = 0; i < 1000; i++) s.set(s() + 1);
        assert.equal(r.stats().poolGrowths - g0, 0); // PLAN DELTA 1(c): delta 0 after a 10-write warm-up
        r.destroy();
    });

    // R2-ABA (preservation) re-derived on 29731ff9 (b230 U3-PIN: F-b224-1 ALL3x; C-32 = A-b229-1 / D-b229-1; probe
    // .handoff/b230/beh/probe/aba.mjs). The cleanup runs inside a cleanup arm; releasePinned refuses while an arm runs
    // (armDepth, R1bNZ) and the own pin is released only at the arm's exit (unpinOwn), so the "-1: the pinned slot"
    // loop leaves the pool exactly full and the stranger's allocation misses inside the arm: CapacityError under
    // "throw" (R1-capacity, accepted by D-b227-2; the stranger is never created), a one-chunk growth under "grow" (the
    // stranger takes a fresh slot). The re-run never runs a stranger either way. Red on b5289277 (the depth-0 miss
    // released the pin into X: no error, no growth, X in the own slot).
    it("R2-ABA (preservation): a cleanup that disposes its own effect, then misses at depth 0, never runs the stranger (throw: CapacityError)", () => {
        const r = createRegistry({ onCapacityExceeded: 'throw' });
        const s = r.signal(0);
        let stop = null, X = null, runs = 0, own = null, made = 0, ce = null;
        stop = r.effect(() => {
            runs++; s(); own = r.getOwner();
            r.onCleanup(() => {
                stop();
                const st = r.stats();
                let free = st.nodePoolPopulation - st.activeNodes - 1;   // -1: the pinned slot
                try { while (free-- > 0) { r.signal(-1); made++; } X = r.signal(5); } catch (e) { ce = e; throw e; }
            });
        });
        let thrown = null;
        try { s.set(1); } catch (e) { thrown = e; }
        // Derivation (test/35 R2-ABA throw row): s + effect = 2 active of 1024; 1022 fillers fill the pool exactly;
        // X's miss throws CapacityError("nodes", 1024), rethrown unchanged by s.set(1); runs stays 1; X never exists;
        // the arm's exit released the pin (1023 active); the next allocation takes the released slot.
        assert.ok(thrown instanceof CapacityError);
        assert.equal(thrown, ce);
        assert.equal(thrown.message, 'CapacityError: nodes capacity (1024) exceeded.');
        assert.equal(thrown.kind, 'nodes');
        assert.equal(thrown.capacity, 1024);
        assert.equal(made, 1022);
        assert.equal(runs, 1);
        assert.equal(X, null);
        const st = r.stats();
        assert.deepEqual([st.nodePoolPopulation, st.activeNodes, st.poolGrowths, st.effects], [1024, 1023, 0, 0]);
        const r0 = runs; s.set(2);
        assert.equal(runs - r0, 0);
        const Y = r.signal(9);
        const sym = Object.getOwnPropertySymbols(Y).find((k) => typeof Y[k] === 'object' && Y[k] !== null);
        assert.equal(Y[sym], own[sym]);
        assert.equal(Y(), 9);
        r.destroy();
    });

    it("R2-ABA (preservation): a cleanup that disposes its own effect, then misses at depth 0, never runs the stranger (grow: X === 5)", () => {
        const r = createRegistry({ onCapacityExceeded: 'grow' });
        const s = r.signal(0);
        let stop = null, X = null, runs = 0, own = null, made = 0;
        stop = r.effect(() => {
            runs++; s(); own = r.getOwner();
            r.onCleanup(() => {
                stop();
                const st = r.stats();
                let free = st.nodePoolPopulation - st.activeNodes - 1;   // -1: the pinned slot
                while (free-- > 0) { r.signal(-1); made++; }
                X = r.signal(5);                                        // free-list miss inside the arm: grows
            });
        });
        // Derivation (test/35 R2-ABA grow row): X's miss grows the pool one chunk (1024 -> 1280, 1 growth) and X
        // takes a fresh slot; runs stays 1; X is an ordinary signal = 5; 1024 active; the next allocation takes the
        // released slot.
        assert.equal(tryMsg(() => s.set(1)), null);
        assert.equal(made, 1022);
        assert.equal(runs, 1);
        assert.equal(X(), 5);
        assert.equal(r.describe(X).kind, "signal");
        const sym = Object.getOwnPropertySymbols(X).find((k) => typeof X[k] === 'object' && X[k] !== null);
        assert.equal(X[sym] === own[sym], false);
        const st = r.stats();
        assert.deepEqual([st.nodePoolPopulation, st.activeNodes, st.poolGrowths, st.effects], [1280, 1024, 1, 0]);
        const r0 = runs; s.set(2);
        assert.equal(runs - r0, 0);
        const Y = r.signal(9);
        assert.equal(Y[sym], own[sym]);
        assert.equal(Y(), 9);
        r.destroy();
    });

    it("self-dispose while COMPUTING: the body finishes, the effect never re-runs, a new effect works", () => {
        const r = createRegistry();
        const s = r.signal(0); let stop = null, eRuns = 0, xRuns = 0;
        stop = r.effect(() => { eRuns++; if (s() === 1) stop(); });
        s.set(1);                 // e runs (2) and disposes itself
        r.effect(() => { s(); xRuns++; });
        s.set(2);
        // Derivation: e runs at creation and on s=1 only (2). X runs at creation (1) and on s=2 (2).
        assert.equal(eRuns, 2);
        assert.equal(xRuns, 2);
        r.destroy();
    });

    it("C1 (preservation; red on fix3): parent + N=1000 children reading the same source, default registry, no CapacityError", () => {
        const r = createRegistry();
        const s = r.signal(0); let runs = 0;
        r.effect(() => { s(); for (let i = 0; i < 1000; i++) r.effect(() => { s(); runs++; }); });
        // reviewer probe cap.mjs C1: HEAD and qskip2 do not throw; the pinning design (fix3) exhausted capacity.
        assert.equal(tryMsg(() => s.set(1)), null);
        assert.equal(tryMsg(() => s.set(2)), null);
        assert.equal(tryMsg(() => s.set(3)), null);
        // Each write destroys the old 1000 children and recreates 1000: they run once at creation.
        // Creation 1000 + 3 writes x 1000 = 4000 child body runs (stale entries of disposed children never run).
        assert.equal(runs, 4000);
        r.destroy();
    });

    it("C3 (preservation): scheduled effects disposed in a batch with a pending entry, then the pool refills, no throw", () => {
        const r = createRegistry(); const s = r.signal(0);
        r.effect(() => { s(); });
        const stops = []; for (let i = 0; i < 500; i++) stops.push(r.effect(() => {}, { scheduler: (run) => run() }));
        const fill = [];
        while (r.stats().nodePoolPopulation < 1024 || r.stats().activeNodes < 1024) { fill.push(r.signal(0)); if (fill.length > 2000) break; }
        for (let i = 0; i < 100; i++) r.dispose(fill.pop());
        // cap.mjs C3 shape: 500 disposed in the batch + 600 new signals fit in 1024 minus live nodes: no throw.
        assert.equal(tryMsg(() => r.batch(() => { s.set(1); for (const d of stops) d(); for (let i = 0; i < 600; i++) r.signal(0); })), null);
        r.destroy();
    });
});

describe("F21 KNOWN residuals (HEAD-equal, D5; pinned so any change is visible)", () => {
    it("KNOWN R1: recycled SCHEDULED resident legitimately queued in the window: scheduler 3 calls (ideal 2), body runs 2", () => {
        const r = createRegistry(); const s = r.signal(0), u = r.signal(0);
        let stopB = null, sched = 0, runs = 0, made = false; const pending = [];
        r.effect(() => { if (s() === 1 && !made) { made = true; stopB();
            r.effect(() => { u(); runs++; }, { scheduler: (run) => { sched++; if (sched === 1) run(); else pending.push(run); } });
            u.set(1); } });
        stopB = r.effect(() => { s(); });
        s.set(1); const schedAfter = sched; for (const f of pending.splice(0)) f();
        // vectors/resid.mjs, measured on HEAD 740edfc: sched 3 (ideal 2), runs 2. The fix keeps HEAD's numbers.
        assert.equal(schedAfter, 3);
        assert.equal(runs, 2);
        r.destroy();
    });

    it("KNOWN R2: unscheduled recycled resident runs early at the stale position; a later same-pass write re-queues it: runs 3 (ideal 2), last 2", () => {
        const r = createRegistry(); const s = r.signal(0), u = r.signal(0);
        let stopB = null, runs = 0, made = false, last = null;
        r.effect(() => { if (s() === 1 && !made) { made = true; stopB(); r.effect(() => { last = u(); runs++; }); u.set(1); } });
        stopB = r.effect(() => { s(); });
        r.effect(() => { if (s() === 1) u.set(2); });
        s.set(1);
        // vectors/resid2.mjs, measured on HEAD 740edfc: runs 3 (ideal 2), final value 2 (correct).
        assert.equal(runs, 3);
        assert.equal(last, 2);
        r.destroy();
    });
});
