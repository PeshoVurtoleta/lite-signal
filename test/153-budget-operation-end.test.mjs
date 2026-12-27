/**
 * Where a disposal "operation" ends (R-2 / R-7, 1.6.2): the state tdOpen / tdFresh / tdBudget, one copy per module, shared by all
 * registries.
 *
 * The rule: an operation starts at the first teardown opened with no teardown open and tdFresh 0; it charges the budget LIMIT + pool
 * length. It ends at the end of ANY registry's flush (flushEffects' finally, normal or abnormal exit) and at the end of a top-level dispose
 * that runs no callback (disposeGuarded: the leaf return and the block after it), but only while no teardown is open in any registry.
 * test/147 pins the size of the budget; this file pins its END, from outside, so that the statement which ends it can move without a change
 * nobody sees.
 *
 * The sensor. The low copy has LIMIT = 5000 (fixtures/dispose/kit.mjs). In an open batch of a registry: use up the whole budget (B = LIMIT
 * + nodePoolPopulation, read just before: a cleanup creates B children, each with a cleanup), do X, then dispose with 1001 new children:
 *     same operation: ["ok", "B", CYCLE, 0]        X ended it: ["ok", "B", "ok", 1001]
 * 1001 is the smallest probe (1000 new nodes are always exempt). "B" stands for "all B cleanups ran". The rows "sensor" prove both sides: B
 * is exact (B + 1 trips) and X = nothing reads "same operation". A row puts what X itself returned between the two halves: proof that X
 * ran.
 *
 * Rows: W a write or batch while another batch is open; S one registry's flushes; T with a teardown open; C an owner's re-run; D reset /
 * destroy; E throws and cuts; L the leaf path; P pins (the other thing a flush end looks after). Every row runs in a module instance of its
 * own, so no row can see the budget of another. The rows marked "plant" run a copy with a RangeError planted where a real stack overflow
 * would land.
 *
 * Controls: MUTANTS at the end. Every edit must match its anchor, and every row it names must fail with an answer of the sensor (a program
 * that dies in another way is an INVALID mutant and fails the test). LS_ENGINE=<Signal.js> runs the rows on another build, without the
 * mutants.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { CHARGES, CYCLE, LOW_LIMIT, OVERRIDE, POOL_LEN, PTR, TEXT, grow, load, lowered, rep, tr } from "./fixtures/dispose/kit.mjs";

// ---- the copies -------------------------------------------------------------------------------------------------------------------------
const FP = globalThis.__ls153 = { site: "", hits: 0 };
FP.at = (site) => {
    if (FP.site !== site) return;
    FP.site = "";   // one shot
    FP.hits++;
    throw new RangeError("PLANT " + site);
};
// runs fn with one RangeError planted at the site; the answer of fn, or NOT REACHED
const plant = (site, fn) => {
    FP.site = site;
    FP.hits = 0;
    try {
        const v = tr(fn);
        return FP.hits === 1 ? v : "NOT REACHED " + site;
    } finally { FP.site = ""; }
};
const SITES = [
    ["flushEffects", "function flushEffects() {"],   // its entry: nothing has run
    // in the pass loop, outside the try of one entry
    ["passLoop", 'if (++passes > maxFlushPasses) throw new Error("CycleError: flush passes exceeded");'],
    ["releasePinned", "function releasePinned() {"],
    ["unpinOwn", "function unpinOwn(node) {"],
    ["teardown", "function teardown(n, errs) {"]
];
const LOW_TEXT = lowered(TEXT);
const PLANTED_TEXT = SITES.reduce((t, [site, from]) => rep(t, from, from + ' globalThis.__ls153.at("' + site + '");'), LOW_TEXT);

const ROWS = new Map();   // name -> { want, program, text }
const add = (text) => (name, want, program) => {
    assert.ok(!ROWS.has(name), "two rows " + name);
    ROWS.set(name, { want, program, text });
};
const row = add(LOW_TEXT), rowPlant = add(PLANTED_TEXT);

// ---- the sensor -------------------------------------------------------------------------------------------------------------------------
const PROBE = 1001;
const SAME = [CYCLE, 0], ENDED = ["ok", PROBE], WHOLE = ["ok", "B"];
// one effect whose cleanup gives it n children, each with a cleanup, disposed: [result, cleanups run]
const burn = (r, n) => {
    let o, c = 0;
    const e = r.effect(() => {
        o = r.getOwner();
        r.onCleanup(() => {
            for (let i = 0; i < n; i++)
                r.runWithOwner(o, () =>
                    r.effect(() => { r.onCleanup(() => { c++; }); })
                );
        });
    });
    return [tr(() => r.dispose(e)), c];
};
const budget = (r) => LOW_LIMIT + r.stats().nodePoolPopulation;   // what an operation charged now would get
const all = (r, n) => { const [v, c] = burn(r, n); return [v, c === n ? "B" : c]; };
const whole = (r) => all(r, budget(r));
// inside an open teardown of r the burning effect is itself one new node of the operation
const wholeInside = (r) => all(r, budget(r) - 1);
const probe = (r) => burn(r, PROBE);
// use up the budget, X, probe, all in one batch of r. What X returns (not undefined) is kept.
const sensor = (r, X) => {
    const q = [];
    r.batch(() => {
        q.push(...whole(r));
        const v = X();
        if (v !== undefined) q.push(v);
        q.push(...probe(r));
    });
    return q;
};
const small = (K) => grow(K, 64, 256);   // the other registries
// an effect with nDeps signals to read
const withDeps = (r, nDeps) => {
    const s = Array.from({ length: nDeps }, (_, i) => r.signal(i));
    return r.effect(() => { for (const x of s) x(); });
};

row("sensor: B is exact, B + 1 trips", [...WHOLE, CYCLE, 0], (K) => {
    const r = grow(K), q = grow(K);
    return [...whole(r), ...burn(q, budget(q) + 1)];   // two top-level disposals: an operation each
});
row("sensor: B - 1 is exact inside an open teardown", [...WHOLE, CYCLE, 0], (K) => {
    const inside = (n) => {
        const r = grow(K);
        let q;
        r.effect(() => { r.onCleanup(() => { q = all(r, budget(r) + n); }); })();
        return q;
    };
    return [...inside(-1), ...inside(0)];
});
row("sensor: X = nothing -> does not end", [...WHOLE, ...SAME], (K) => sensor(grow(K), () => {}));

// ---- W: another registry (Y, idle) or the batch itself ----------------------------------------------------------------------------------
row("W1 Y signal write, no subscriber -> ends", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), s = small(K).signal(0);
    return sensor(a, () => s.set(1));
});
row("W2 Y signalBox write -> ends", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), s = small(K).signalBox(0);
    return sensor(a, () => s.set(1));
});
row("W3 Y write with an effect -> ends", [...WHOLE, 2, ...ENDED], (K) => {
    const a = grow(K), y = small(K), s = y.signal(0);
    let runs = 0;
    y.effect(() => { s(); runs++; });
    return sensor(a, () => { s.set(1); return runs; });
});
// set() returns at its equality test, before flushEffects
row("W4 Y write of an equal value -> does not end", [...WHOLE, ...SAME], (K) => {
    const a = grow(K), s = small(K).signal(0);
    return sensor(a, () => s.set(0));
});
row("W5 Y.batch(() => {}) -> ends", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), y = small(K);
    return sensor(a, () => y.batch(() => {}));
});
row("W6 a nested batch of A -> does not end", [...WHOLE, ...SAME], (K) => {
    const a = grow(K);
    return sensor(a, () => a.batch(() => {}));
});
row("W7 a write of A in its open batch -> does not end", [...WHOLE, 1, ...SAME], (K) => {
    const a = grow(K), s = a.signal(0);
    let runs = 0;
    a.effect(() => { s(); runs++; });
    return sensor(a, () => { s.set(1); return runs; });
});
row("W8 in an open Y.batch that wrote -> does not end; at its close -> ends", [...WHOLE, ...SAME, ...ENDED], (K) => {
    const a = grow(K), y = small(K), s = y.signal(0);
    let q;
    a.batch(() => {
        q = whole(a);
        y.batch(() => {
            s.set(1);
            q.push(...probe(a));
        });
        q.push(...probe(a));
    });
    return q;
});
row("W9 Y write inside an effect of A's flush -> ends", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), t = a.signal(0), s = small(K).signal(0);
    let q;
    a.effect(() => {
        if (t() === 0) return;
        q = whole(a);
        s.set(1);
        q.push(...probe(a));
    });
    t.set(1);
    return q;
});

// ---- S: the flushes of one registry -----------------------------------------------------------------------------------------------------
// an effect that calls steps[t] in its flush; the returned function writes t
const inFlush = (r, ...steps) => {
    const t = r.signal(0);
    r.effect(() => { const v = t(); if (v > 0) steps[v - 1](); });
    return (v) => t.set(v);
};
row("S1 burn in a flush, probe in the next flush -> ends", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), q = [];
    const go = inFlush(a, () => q.push(...whole(a)), () => q.push(...probe(a)));
    go(1);
    go(2);
    return q;
});
// no flush starts between the burn and the probe: only the END of the first flush can have ended the operation
row("S1b burn in a flush, probe in a batch after it -> ends", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), q = [];
    inFlush(a, () => q.push(...whole(a)))(1);
    a.batch(() => q.push(...probe(a)));
    return q;
});
row("S1c burn in a flush, probe by a top-level dispose after it -> ends", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), q = [];
    inFlush(a, () => q.push(...whole(a)))(1);
    return [...q, ...probe(a)];
});
row("S2 two flushes, the whole budget in each", [...WHOLE, ...WHOLE], (K) => {
    const a = grow(K), q = [], step = () => q.push(...whole(a)), go = inFlush(a, step, step);
    go(1);
    go(2);
    return q;
});
row("S3 two effects of one flush -> does not end", [...WHOLE, ...SAME], (K) => {
    const a = grow(K), t = a.signal(0), q = [];
    a.effect(() => { if (t() === 1) q.push(...whole(a)); });
    a.effect(() => { if (t() === 1) q.push(...probe(a)); });
    t.set(1);
    return q;
});
row("S4 two passes of one flush -> does not end", [...WHOLE, "effect 1 done", ...SAME], (K) => {
    const a = grow(K), t = a.signal(0), u = a.signal(0), q = [];
    a.effect(() => { if (u() === 1) q.push(...probe(a)); });
    a.effect(() => {
        if (t() === 0) return;
        q.push(...whole(a));
        u.set(1);
        q.push("effect 1 done");
    });
    t.set(1);
    return q;
});
row("S5 one batch: B, then 1001, then the exempt 1000", [...WHOLE, ...SAME, "ok", 1000], (K) => {
    const a = grow(K);
    let q;
    a.batch(() => { q = [...whole(a), ...probe(a), ...burn(a, 1000)]; });
    return q;
});
row("S6 two batches in a row -> ends", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), q = [];
    a.batch(() => q.push(...whole(a)));
    a.batch(() => q.push(...probe(a)));
    return q;
});
// the write calls flushEffects, which returns at once: isFlushing
row("S7 a write inside an effect of the flush -> does not end", [...WHOLE, 1, ...SAME], (K) => {
    const a = grow(K), u = a.signal(0), q = [];
    let runs = 0;
    a.effect(() => { u(); runs++; });
    inFlush(a, () => {
        q.push(...whole(a));
        u.set(1);
        q.push(runs, ...probe(a));
    })(1);
    return q;
});
// a batch and its closing flush are one operation: only the END of a flush ends one, its start does not
row("S10 burn in a batch, probe in an effect of its closing flush -> does not end", [...WHOLE, ...SAME], (K) => {
    const a = grow(K), q = [], go = inFlush(a, () => q.push(...probe(a)));
    a.batch(() => {
        q.push(...whole(a));
        go(1);
    });
    return q;
});
row("S11 burn in A's batch, probe of Y in an effect of Y's flush -> does not end; after that flush -> ends",
    [...WHOLE, ...SAME, ...ENDED], (K) => {
    const a = grow(K), y = small(K), q = [], go = inFlush(y, () => q.push(...probe(y)));
    a.batch(() => {
        q.push(...whole(a));
        go(1);
        q.push(...probe(a));
    });
    return q;
});
// a scheduled effect whose thunk is kept: run() runs its body at depth 0, outside any flush
const deferred = (r, t, body) => {
    let thunk = null, first = true;
    const h = r.effect(() => body(t()), { scheduler: (run) => { if (first) { first = false; run(); } else thunk = run; } });
    return { h, run: () => thunk() };
};
// each disposal in the thunk is a top-level one: its own closing flush ends its operation. The first burn needs the flush's operation over.
row("S8 a scheduled effect's thunk after the flush: three operations", [...WHOLE, ...WHOLE, ...ENDED], (K) => {
    const a = grow(K), t = a.signal(0), q = [];
    a.effect(() => { if (t() === 1) q.push(...whole(a)); });
    const d = deferred(a, t, (v) => { if (v === 1) q.push(...whole(a), ...probe(a)); });
    t.set(1);
    d.run();
    return q;
});
// A child of A's first run writes what the run has read (an effect's own write is absorbed, so it must be another node's). That write
// flushes A before the burn; the end of the run then finds the stale read, and requeueStaleEffect flushes at depth 0.
row("S9 a first run of A that re-queues itself at depth 0 -> ends", [...WHOLE, 2, ...ENDED], (K) => firstRun(K, true));
row("S9 control: the same first run without the stale read -> does not end", [...WHOLE, 1, ...SAME], (K) => firstRun(K, false));
function firstRun(K, stale) {
    const b = grow(K), a = small(K), t = a.signal(0);
    let q = null, runs = 0;
    b.batch(() => {
        a.effect(() => {
            runs++;
            if (stale) t();
            if (q !== null) return;
            a.effect(() => { t.set(1); });
            q = whole(b);
        });
        q.push(runs, ...probe(b));
    });
    return q;
}

// ---- T: a teardown is open --------------------------------------------------------------------------------------------------------------
// X = dispose an effect of r whose cleanup runs f; X's answer is f's
const inCleanup = (r, f) => {
    let v = "not run";
    const e = r.effect(() => { r.onCleanup(() => { v = f(); }); });
    return () => { r.dispose(e); return v; };
};
row("T1 a cleanup of A that disposes in A -> does not end", [...WHOLE, 1, ...SAME], (K) => {
    const a = grow(K);
    let n = 0;
    const e = a.effect(() => { a.onCleanup(() => { n++; }); });
    return sensor(a, inCleanup(a, () => { a.dispose(e); return n; }));
});
row("T1b burn and probe in one cleanup, at depth 0 -> does not end; the next disposal -> ends", [...WHOLE, ...SAME, ...ENDED], (K) => {
    const a = grow(K);
    return [...inCleanup(a, () => [...wholeInside(a), ...probe(a)])(), ...probe(a)];
});
row("T2 a cleanup of A that writes Y (flush end, 1 teardown open) -> does not end", [...WHOLE, 2, ...SAME], (K) => {
    const a = grow(K), y = small(K), s = y.signal(0);
    let runs = 0;
    y.effect(() => { s(); runs++; });
    return sensor(a, inCleanup(a, () => { s.set(1); return runs; }));
});
// tdFresh = tdOpen at disposeGuarded's leaf return (T3) and in the block after it (T4) reads 1: A's teardown
row("T3 a cleanup of A that disposes a leaf of Y -> does not end", [...WHOLE, 0, ...SAME], (K) => {
    const a = grow(K), y = small(K), e = y.effect(() => {});
    return sensor(a, inCleanup(a, () => { y.dispose(e); return y.stats().effects; }));
});
row("T4 a cleanup of A that disposes a 3-dep effect of Y -> does not end", [...WHOLE, 0, ...SAME], (K) => {
    const a = grow(K), y = small(K), e = withDeps(y, 3);
    return sensor(a, inCleanup(a, () => { y.dispose(e); return y.stats().effects; }));
});
row("T5 a flush end with 2 teardowns open -> does not end; the next operation is new", [...WHOLE, 2, ...SAME, ...ENDED], (K) => {
    const a = grow(K), y = small(K), z = small(K), s = z.signal(0);
    let runs = 0;
    z.effect(() => { s(); runs++; });
    const q = sensor(a, inCleanup(a, inCleanup(y, () => { s.set(1); return runs; })));
    a.batch(() => q.push(...probe(a)));
    return q;
});

// ---- C: an owner's re-run (cascadeOwned) ------------------------------------------------------------------------------------------------
// an owner body: the first run makes a child whose cleanup burns; the re-run probes
const owner = (r, t, q) => () => {
    if (t() === 0) r.effect(() => { r.onCleanup(() => { q.push(...wholeInside(r)); }); });
    else q.push(...probe(r));
};
row("C1 a flush re-runs an owner: child's cleanup, then body -> does not end; after the flush -> ends",
    [...WHOLE, ...SAME, ...ENDED], (K) => {
    const a = grow(K), t = a.signal(0), q = [];
    a.effect(owner(a, t, q));
    t.set(1);
    a.batch(() => q.push(...probe(a)));
    return q;
});
// cascadeOwned opens its own bracket at depth 0; the bracket's flush ends the operation before the body runs
row("C2 a top-level read re-runs an owning computed -> ends before the body", [...WHOLE, ...ENDED], (K) => {
    const a = grow(K), t = a.signal(0), q = [], c = a.computed(owner(a, t, q));
    c();
    t.set(1);
    c();
    return q;
});
row("C3 the same read in a batch of A -> does not end", [...WHOLE, ...SAME], (K) => {
    const a = grow(K), t = a.signal(0), q = [], c = a.computed(owner(a, t, q));
    c();
    t.set(1);
    a.batch(() => { c(); });
    return q;
});

// ---- D: reset / destroy -----------------------------------------------------------------------------------------------------------------
// reset() runs as batch(resetRounds): the batch's closing flush, with no teardown open any more
row("D1 Y.reset() -> ends", [...WHOLE, 1, ...ENDED], (K) => {
    const a = grow(K), y = small(K);
    let n = 0;
    y.effect(() => { y.onCleanup(() => { n++; }); });
    return sensor(a, () => { y.reset(); return n; });
});
// destroy() runs no teardown and no flush, and does not write the shared budget state
row("D2 Y.destroy() -> does not end", [...WHOLE, "0,0", ...SAME], (K) => {
    const a = grow(K), y = small(K);
    let n = 0;
    y.effect(() => { y.onCleanup(() => { n++; }); });
    return sensor(a, () => { y.destroy(); return n + "," + y.stats().activeNodes; });
});
// reset() starts a new operation (the batch before it ended the first), and its closing flush ends it
row("D3 a batch, A.reset() whose cleanup burns, a batch: three operations", [...WHOLE, ...WHOLE, "ok", ...ENDED], (K) => {
    const a = grow(K), q = [];
    a.effect(() => { a.onCleanup(() => { q.push(...wholeInside(a)); }); });
    a.batch(() => q.push(...whole(a)));
    q.push(tr(() => a.reset()));
    a.batch(() => q.push(...probe(a)));
    return q;
});

// ---- E: throws and cuts -----------------------------------------------------------------------------------------------------------------
const thrower = (y, s, text) => y.effect(() => { if (s() > 0) throw new Error(text); });
row("E1 Y's flush throws one effect error -> ends", [...WHOLE, "THROW e1", ...ENDED], (K) => {
    const a = grow(K), y = small(K), s = y.signal(0);
    thrower(y, s, "e1");
    return sensor(a, () => tr(() => s.set(1)));
});
row("E2 Y's flush throws two errors -> ends", [...WHOLE, "THROW AGG[e1,e2]", ...ENDED], (K) => {
    const a = grow(K), y = small(K), s = y.signal(0);
    thrower(y, s, "e1");
    thrower(y, s, "e2");
    return sensor(a, () => tr(() => s.set(1)));
});
row("E3 Y's flush exceeds maxFlushPasses (abnormal exit) -> ends", [...WHOLE, "THROW CycleError: flush passes exceeded", ...ENDED], (K) => {
    const a = grow(K), y = K.createRegistry({ onCapacityExceeded: "grow", maxNodes: 64, maxLinks: 256, maxFlushPasses: 4 }),
        s = y.signal(0), u = y.signal(0);
    y.effect(() => { if (s() > 0) u.set(s.peek() + 1); });
    y.effect(() => { if (u() > 0) s.set(u.peek() + 1); });
    return sensor(a, () => tr(() => s.set(1)));
});
rowPlant("E4 plant: overflow at the entry of Y's flushEffects -> does not end", [...WHOLE, "THROW PLANT flushEffects", ...SAME], (K) => {
    const a = grow(K), s = small(K).signal(0);
    return sensor(a, () => plant("flushEffects", () => s.set(1)));
});
// Y with a pin on its list and no frame open: a cleanup that runs before a re-run at depth 0 disposes its own effect (pinned: it is
// running)
const inArm = (y, f) => {
    const t = y.signal(0);
    let v = "not run";
    const d = deferred(y, t, () => { y.onCleanup(() => { d.h(); v = f(d.h); }); });
    t.set(1);
    d.run();
    return v;
};
rowPlant("E5 plant: overflow at the entry of releasePinned (abnormal exit) -> ends",
    [...WHOLE, "THROW PLANT releasePinned", ...ENDED], (K) => {
    const a = grow(K), y = small(K), s = y.signal(0);
    let q;
    a.batch(() => {
        q = inArm(y, () => {
            const v = whole(a);
            v.push(plant("releasePinned", () => s.set(1)));
            return [...v, ...probe(a)];
        });
    });
    return q;
});
rowPlant("E6 plant: overflow in the pass loop (abnormal exit) -> ends", [...WHOLE, "THROW PLANT passLoop", ...ENDED], (K) => {
    const a = grow(K), y = small(K), s = y.signal(0);
    y.effect(() => { s(); });
    return sensor(a, () => plant("passLoop", () => s.set(1)));
});
rowPlant("E7 plant: after E4, the next real flush of Y -> ends", [...WHOLE, "THROW PLANT flushEffects", ...ENDED], (K) => {
    const a = grow(K), s = small(K).signal(0);
    return sensor(a, () => { const v = plant("flushEffects", () => s.set(1)); s.set(2); return v; });
});
rowPlant("E7b plant: after E4, the next real flush of a third registry -> ends", [...WHOLE, "THROW PLANT flushEffects", ...ENDED], (K) => {
    const a = grow(K), s = small(K).signal(0), z = small(K).signal(0);
    return sensor(a, () => { const v = plant("flushEffects", () => s.set(1)); z.set(1); return v; });
});
const badCleanup = (r) => r.effect(() => { r.onCleanup(() => { throw new Error("c1"); }); });
row("E8 a disposal whose cleanup throws, in the batch -> does not end", [...WHOLE, "THROW c1", ...SAME], (K) => {
    const a = grow(K), e = badCleanup(a);
    return sensor(a, () => tr(() => a.dispose(e)));
});
row("E9 the same, and the error leaves the batch -> ends", [...WHOLE, "THROW c1", ...ENDED], (K) => {
    const a = grow(K), e = badCleanup(a), q = [];
    const v = tr(() => a.batch(() => {
        q.push(...whole(a));
        a.dispose(e);
    }));
    a.batch(() => q.push(v, ...probe(a)));
    return q;
});
row("E10 after a trip the next operation has the whole budget, no more", [CYCLE, 0, ...WHOLE, CYCLE, 0], (K) => {
    const a = grow(K), q = [];
    a.batch(() => q.push(...burn(a, budget(a) + 1)));
    a.batch(() => q.push(...whole(a)));
    a.batch(() => q.push(...burn(a, budget(a) + 1)));
    return q;
});

// ---- L: top-level disposals without a callback, and leaves inside others ----------------------------------------------------------------
for (const nDeps of [0, 1, 2])
    row("L1 a leaf of Y with " + nDeps + " deps, disposed at depth 0 -> ends (the leaf return)", [...WHOLE, 0, ...ENDED], (K) => {
        const a = grow(K), y = small(K), e = withDeps(y, nDeps);
        return sensor(a, () => { e(); return y.stats().effects; });
    });
row("L2 an effect of Y with 3 deps, disposed at depth 0 -> ends (the block after the leaf return)", [...WHOLE, 0, ...ENDED], (K) => {
    const a = grow(K), y = small(K), e = withDeps(y, 3);
    return sensor(a, () => { y.dispose(e); return y.stats().effects; });
});
rowPlant("L2b plant: the same cut by an overflow -> ends", [...WHOLE, "THROW PLANT teardown", ...ENDED], (K) => {
    const a = grow(K), y = small(K), e = withDeps(y, 3);
    return sensor(a, () => plant("teardown", () => y.dispose(e)));
});
row("L3 a leaf of A in A's batch -> does not end", [...WHOLE, 0, ...SAME], (K) => {
    const a = grow(K), e = withDeps(a, 1);
    return sensor(a, () => { a.dispose(e); return a.stats().effects; });
});
// a computed of r that owned 3 leaves: a read after the write re-runs it and cascadeLoop frees them on the leaf path
const leafOwner = (r) => {
    const t = r.signal(0), c = r.computed(() => { if (t() === 0) for (let i = 0; i < 3; i++) r.effect(() => {}); });
    c();
    t.set(1);
    return () => { c(); return r.stats().effects; };
};
row("L4 leaf children of a re-run in A's batch -> does not end", [...WHOLE, 0, ...SAME], (K) => {
    const a = grow(K), read = leafOwner(a);
    return sensor(a, read);
});
row("L5 leaf children of a top-level re-run in Y -> ends (cascadeOwned's flush)", [...WHOLE, 0, ...ENDED], (K) => {
    const a = grow(K), read = leafOwner(small(K));
    return sensor(a, read);
});

// ---- P: pins ----------------------------------------------------------------------------------------------------------------------------
// The slot of an effect disposed while it runs is pinned until its frame or cleanup ends (unpinOwn), or, if later, until the last
// runWithOwner scope open on it closes, so no public program leaves one behind: a pin lives across a flush end only while its frame, its
// cleanup or such a scope is open (P1: a frame, another registry's flush; P3: a cleanup, its own flush, which must not release it).
// flushEffects' release is for a pin whose frame could not release it: a stack overflow at unpinOwn, planted in P2. Seen by the slot the
// next node gets (newest first).
const slotIs = (r, slot) => PTR(r.signal(0)) === slot;
row("P1 an effect of A disposes itself, then Y flushes -> ends; the slot stays pinned until the run is over",
    [...WHOLE, ...ENDED, false, true], (K) => {
    const a = grow(K), t = a.signal(0), s = small(K).signal(0);
    let q, slot;
    const e = a.effect(() => {
        if (t() === 0) return;
        q = whole(a);
        slot = PTR(e);
        a.dispose(e);
        s.set(1);
        q.push(...probe(a), slotIs(a, slot));
    });
    t.set(1);
    return [...q, slotIs(a, slot)];
});
// an effect of r that disposes itself in its re-run at depth 0, and whose frame is cut before unpinOwn: the pin stays
const strandPin = (r) => {
    const t = r.signal(0), d = deferred(r, t, (v) => { if (v === 1) d.h(); }), slot = PTR(d.h);
    t.set(1);
    return [plant("unpinOwn", d.run), slot];
};
rowPlant("P2 plant: a pin left in A is released by A's next flush, the operation already ended by Y",
    ["THROW PLANT unpinOwn", ...WHOLE, false, true, ...ENDED], (K) => {
        const a = grow(K), b = grow(K), s = small(K).signal(0), [v, slot] = strandPin(a), q = [v];
        b.batch(() => {
            q.push(...whole(b));
            s.set(1);   // Y's flush: tdFresh 0, A's pin still there
            q.push(slotIs(a, slot));
            a.batch(() => {});
            q.push(slotIs(a, slot), ...probe(b));
        });
        return q;
    });
rowPlant("P2b plant: the same with the operation open: A's flush releases the pin and ends it",
    ["THROW PLANT unpinOwn", ...WHOLE, false, true, ...ENDED], (K) => {
        const a = grow(K), b = grow(K), [v, slot] = strandPin(a), q = [v];
        b.batch(() => {
            q.push(...whole(b), slotIs(a, slot));
            a.batch(() => {});
            q.push(slotIs(a, slot), ...probe(b));
        });
        return q;
    });
rowPlant("P2c plant: a pin left by an effect of A's flush is released at the end of that flush", ["THROW PLANT unpinOwn", true], (K) => {
    const a = grow(K), t = a.signal(0), e = a.effect(() => { if (t() === 1) a.dispose(e); }), slot = PTR(e);
    return [plant("unpinOwn", () => t.set(1)), slotIs(a, slot)];
});
row("P3 a flush of Y in a cleanup that pinned its own effect -> ends; the slot stays pinned until the cleanup is over",
    [...WHOLE, ...ENDED, false, true], (K) => {
        const a = grow(K), y = small(K), s = y.signal(0);
        let q, slot;
        a.batch(() => {
            q = inArm(y, (h) => {
                slot = PTR(h);
                const v = whole(a);
                s.set(1);
                return [...v, ...probe(a), slotIs(y, slot)];
            });
        });
        return [...q, slotIs(y, slot)];
    });

// ---- the rows ---------------------------------------------------------------------------------------------------------------------------
const run = async (name, edit) => {
    const { program, text } = ROWS.get(name);
    return program(await load(edit === undefined ? text : edit(text)));
};
describe("where an operation ends", () => {
    for (const [name, { want }] of ROWS) it(name, async () => assert.deepEqual(await run(name), want));
});

// ---- must-fail controls -----------------------------------------------------------------------------------------------------------------
const END = "tdFresh = tdOpen;   // the operation is over", GONE = "// the operation is over";
const START = "let passes = 0;";
const CHARGE_LOW = "tdBudget = 5000 + " + POOL_LEN + ";", VARS = "var tdOpen = 0, tdFresh = 0, tdBudget = 0;";
const REGISTRY = "var dyingHead = null, dyingCount = 0, tdWalks = 0, tdSeq = 0;";
const LEAF = "tryLeafDispose(node)) { tdFresh = tdOpen; return; }", BLOCK = "finally { disposeDepth--; tdFresh = tdOpen; }";
const CHARGE_IF = "if (tdOpen === 0 && tdFresh === 0) { tdFresh = 1;";
const NORMAL = "normalExit = true;", AGG = 'throw new AggregateError(flushErrorBuffer.splice(0, n), "Effects threw during flush");';
const RELEASE = "if (pinnedHead !== null && cursorDepth === 0) releasePinned();";
const SET_FLUSH = "markDownstream(node); if (batchDepth === 0) flushEffects(); };";
const cut = (t) => rep(t, END, GONE);
// name prefix -> full row name; exactly one
const byId = (id) => {
    const l = [...ROWS.keys()].filter((n) => n === id || n.startsWith(id + " ") || n.startsWith(id + ":"));
    assert.equal(l.length, 1, "row id " + id + ": " + l.length + " rows");
    return l[0];
};
const MUTANTS = [
    // [name, edit of the copy, ids of rows that must all fail]
    ["GONE: no end at a flush", cut, ["W1", "W2", "W3", "W5", "W8", "W9", "S1", "S1b", "S1c", "S2", "S6", "S8", "S9 a", "T1b", "T5", "C1",
        "C2", "D1", "D3", "E1", "E2", "E3", "E5", "E6", "E7", "E7b", "E9", "E10", "L5", "P1", "P2", "P2b", "P3"]],
    ["EARLY: at the flush's start instead of its end", (t) => rep(cut(t), START, "tdFresh = tdOpen; " + START), ["S1b", "S1c", "S8", "C1"]],
    ["START: at the flush's start as well as its end", (t) => rep(t, START, "tdFresh = tdOpen; " + START), ["S10", "S11"]],
    ["OTHER: a teardown of another registry starts a new operation", (t) => rep(rep(rep(t, CHARGE_IF,
        "if (tdOpen === 0 && (tdFresh === 0 || tdBy !== tdMe)) { tdBy = tdMe; tdFresh = 1;", CHARGES),
        VARS, VARS + " var tdBy = null;"), REGISTRY, REGISTRY + " var tdMe = {};"), ["S11"]],
    ["LATE: at the start of the next flush", (t) => rep(rep(rep(t, END, "tdLate = 1; " + GONE), START,
        "if (tdLate === 1) { tdLate = 0; tdFresh = tdOpen; } " + START), VARS, VARS + " var tdLate = 0;"),
        ["W1", "W5", "S1b", "S6", "D1", "E1", "E3", "P1"]],
    ["NOTHROW: only on a normal exit", (t) => rep(cut(t), NORMAL, NORMAL + " tdFresh = tdOpen;"), ["E3", "E5", "E6"]],
    ["AFTERTHROW: after the errors are thrown", (t) => rep(cut(t), AGG + "   // splice removes them: nothing left to null }",
        AGG + " } tdFresh = tdOpen;"), ["E1", "E2", "E3", "E5", "E6"]],
    ["OPEN: a flush end ignores open teardowns", (t) => rep(t, END, "tdFresh = 0; " + GONE), ["T2", "T5"]],
    ["LEAF: the leaf return does not end", (t) => rep(t, LEAF, "tryLeafDispose(node)) return;"),
        ["L1 a leaf of Y with 0", "L1 a leaf of Y with 1", "L1 a leaf of Y with 2"]],
    ["BLOCK: the block after it does not end", (t) => rep(t, BLOCK, "finally { disposeDepth--; }"), ["L2"]],
    ["BLOCKTHROW: the block after it ends only on a normal exit", (t) => rep(t, BLOCK, "finally { disposeDepth--; } tdFresh = tdOpen;"),
        ["L2b"]],
    ["LEAFOPEN: the leaf return ignores open teardowns", (t) => rep(t, LEAF, "tryLeafDispose(node)) { tdFresh = 0; return; }"), ["T3"]],
    ["BLOCKOPEN: the block after it ignores open teardowns", (t) => rep(t, BLOCK, "finally { disposeDepth--; tdFresh = 0; }"), ["T4"]],
    ["LEAFALL: every leaf disposal ends, children too", (t) => rep(t, "function tryLeafDispose(node) {",
        "function tryLeafDispose(node) { tdFresh = 0;"), ["L4"]],
    ["OWN: only a flush of the registry that charged", (t) => rep(rep(rep(rep(t, END,
        "if (tdBy === tdMe) tdFresh = tdOpen; " + GONE), CHARGE_LOW,
        "tdBy = tdMe; " + CHARGE_LOW, CHARGES), VARS, VARS + " var tdBy = null;"),
        REGISTRY, REGISTRY + " var tdMe = {};"),
        ["W1", "W2", "W3", "W5", "W8", "W9", "S9 a", "D1", "E1", "E2", "E3", "E5", "E6", "E7", "E7b", "L5", "P1", "P2", "P2b", "P3"]],
    ["NESTED: a flushEffects that returns at once ends too", (t) => rep(t, "if (isFlushing) return; isFlushing = true;",
        "if (isFlushing) { tdFresh = tdOpen; return; } isFlushing = true;"), ["S4", "S7"]],
    ["PASS: every pass ends", (t) => rep(t, "const toRun = activeQueueLen | 0;",
        "tdFresh = tdOpen; const toRun = activeQueueLen | 0;"), ["S4"]],
    ["ENTRY: every queue entry ends", (t) => rep(t, "flushCur = node;   // R0c: this",
        "tdFresh = tdOpen; flushCur = node;   // R0c: this"), ["S3", "S4"]],
    ["DISPOSAL: every closed teardown ends", (t) => rep(t, "if (errs !== null) throw teardownError(errs); } /** * DEAD AT ENTRY",
        "tdFresh = tdOpen; if (errs !== null) throw teardownError(errs); } /** * DEAD AT ENTRY"),
        ["sensor: X = nothing", "W4", "S3", "S5", "L3"]],
    ["BATCH: a nested batch ends too", (t) => rep(t, "batchDepth = (batchDepth - 1) | 0;",
        "batchDepth = (batchDepth - 1) | 0; tdFresh = tdOpen;"), ["W6"]],
    ["DESTROY: destroy() ends", (t) => rep(t, "nodePool.length = 0;", "nodePool.length = 0; tdFresh = tdOpen;"), ["D2"]],
    ["CALLER: the write ends it, whatever its flush did", (t) => rep(t, SET_FLUSH,
        "markDownstream(node); if (batchDepth === 0) { try { flushEffects(); } finally { tdFresh = tdOpen; } } };"), ["E4", "S7"]],
    ["WRITE: a write ends it, in a batch too", (t) => rep(t, SET_FLUSH,
        "markDownstream(node); tdFresh = tdOpen; if (batchDepth === 0) flushEffects(); };"), ["W7", "W8", "E4"]],
    ["CASCADE: every cascadeOwned ends, inside a batch or a flush too", (t) => rep(t, "if (top) { cascadeBatch = 0;",
        "tdFresh = tdOpen; if (top) { cascadeBatch = 0;"), ["C1", "C3", "L4"]],
    ["BUDGET: one node more", (t) => rep(t, CHARGE_LOW, "tdBudget = 5001 + " + POOL_LEN + ";", CHARGES),
        ["sensor: B is exact, B + 1 trips", "sensor: B - 1", "E10"]],
    ["PINGATE: pins are released only while an operation is open", (t) => rep(t, RELEASE,
        "if (tdFresh !== 0 && pinnedHead !== null && cursorDepth === 0) releasePinned();"), ["P2"]],
    ["PINGONE: a flush end releases no pin", (t) => rep(t, RELEASE, ""), ["P2", "P2b", "P2c"]]
];
if (OVERRIDE) console.log("# LS_ENGINE: the must-fail controls are skipped");
else
    describe("must-fail controls: each is caught by every row it names", () => {
        for (const [name, edit, ids] of MUTANTS)
            it(name, async () => {
                assert.ok(ids.length > 0);
                for (const id of ids) {
                    const row = byId(id), { want } = ROWS.get(row);
                    assert.deepEqual(await run(row), want, "the unmutated copy is not green: " + row);
                    const got = await run(row, edit);   // an edit that misses its anchor or a copy that does not load throws here
                    assert.ok(!isDeepStrictEqual(got, want), "survived: " + row);
                    const legal = got.length === want.length &&
                        got.every((v) => typeof v !== "string" || v === "ok" || v === CYCLE || want.includes(v));
                    assert.ok(legal, "INVALID mutant, " + row + ": " + JSON.stringify(got));
                }
            });
    });
