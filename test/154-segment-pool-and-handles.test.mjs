// Segmented node pool and per-registry handles: capacity, growth across segment borders, links, handles used across
// registries, crossed handle kinds, box copies, batch revert, destroy() / reset(), owner lists, stats, recycled slots; values taken before user code runs
// (A12, A15, A17). Handles are the base engine's (sha 7e0b1378): one symbol pair per registry, shared by callables and boxes.
// Expected values are the values the base engine gives, except: A12 (a computed set and set back), A15 R8, the two
// batched box set() rows of A16, and A17 R11, R12 and R19, where this engine differs on purpose (in A17 base loses slots or
// links, or has no segments).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const { createRegistry, CapacityError } =
    await import(process.env.LS_ENGINE ? pathToFileURL(process.env.LS_ENGINE).href : "../Signal.js");

// What base throws when a handle method finds no pair of its registry on the receiver.
const NO_PAIR = "Cannot read properties of undefined (reading 'gen')";
const caught = (f) => { try { f(); } catch (e) { return e; } return null; };
const capacity = (e, kind, n) => {
    assert.ok(e instanceof CapacityError, String(e));
    assert.equal(e.message, "CapacityError: " + kind + " capacity (" + n + ") exceeded.");
    assert.equal(e.kind, kind);
    assert.equal(e.capacity, n);
};

const MAKE = {
    signal: (r) => r.signal(1),
    computed: (r) => r.computed(() => 1),
    effect: (r) => r.effect(() => {}),
    signalBox: (r) => r.signalBox(1),
    computedBox: (r) => r.computedBox(() => 1),
};

describe("A1 throw: exactly maxNodes nodes, again after dispose, reset() and destroy()", () => {
    for (const prealloc of ["eager", "lazy"]) {
        for (const max of [1, 20, 255, 256, 257, 300, 600]) {
            it(prealloc + " maxNodes " + max, () => {
                for (const [kind, make] of Object.entries(MAKE)) {
                    const r = createRegistry({ maxNodes: max, prealloc, onCapacityExceeded: "throw" });
                    const fill = () => {
                        const hs = [];
                        for (let i = 0; i < max; i++) hs.push(make(r));
                        assert.equal(r.stats().activeNodes, max, kind);
                        capacity(caught(() => make(r)), "nodes", max);
                        assert.equal(r.stats().activeNodes, max, kind);
                        return hs;
                    };
                    for (const h of fill()) r.dispose(h);
                    assert.equal(r.stats().activeNodes, 0);
                    fill();
                    r.reset();
                    fill();
                    r.destroy();
                    fill();
                }
            });
        }
    }
});

describe("A2 grow: nodes across every segment border stay live, distinct and disposable", () => {
    // lazy segments end at 256, 768, 1792, 3840, 7936, 16128, 32512
    for (const [prealloc, total] of [["lazy", 32600], ["eager", 2000]]) {
        it(prealloc + " " + total + " nodes, reset() and destroy()", () => {
            const r = createRegistry({ maxNodes: 16, prealloc, onCapacityExceeded: "grow" });
            const round = (end) => {
                const hs = [], ran = new Uint8Array(total);
                let effects = 0;
                for (let i = 0; i < total; i++) {
                    if (i % 3 === 0) { effects++; hs.push(r.effect(() => { r.onCleanup(() => { ran[i]++; }); })); }
                    else hs.push(r.signal(i));
                }
                assert.equal(r.stats().activeNodes, total);
                const ids = new Set();
                let bad = 0;
                for (let i = 0; i < total; i++) {
                    ids.add(r.nodeId(hs[i]));
                    if (i % 3 !== 0 && hs[i]() !== i) bad++;
                }
                assert.equal(bad, 0);
                assert.equal(ids.size, total);
                assert.ok(!ids.has(undefined));
                end();
                assert.equal(r.stats().activeNodes, 0);
                let once = 0;
                for (let i = 0; i < total; i += 3) if (ran[i] === 1) once++;
                assert.equal(once, effects);
                assert.equal(r.nodeId(hs[total - 1]), undefined);
                assert.equal(hs[total - 2] === undefined ? 0 : r.describe(hs[total - 2]), undefined);
            };
            round(() => r.reset());
            round(() => r.reset());
            // destroy() runs no cleanup: only the handles going stale and the registry working again are pinned
            const last = [];
            for (let i = 0; i < total; i++) last.push(r.signal(i));
            r.destroy();
            assert.equal(last.reduce((n, h) => n + (h() === undefined ? 0 : 1), 0), 0);
            round(() => r.reset());
        });
    }
});

describe("A3 throw: maxLinks links exist, the next one throws", () => {
    for (const prealloc of ["eager", "lazy"]) {
        for (const max of [1023, 1024, 1025]) {
            it(prealloc + " maxLinks " + max, () => {   // regression pin
                const r = createRegistry({ maxNodes: 2000, maxLinks: max, prealloc, onCapacityExceeded: "throw" });
                const round = () => {
                    const s = [];
                    for (let i = 0; i < max; i++) s.push(r.signal(i));
                    r.effect(() => { for (const x of s) x(); });
                    assert.equal(r.stats().activeLinks, max);
                    capacity(caught(() => r.effect(() => { s[0](); })), "links", max);
                    assert.equal(r.stats().activeLinks, max);
                };
                round();
                r.reset();
                round();
                r.destroy();
                round();
            });
        }
    }
});

// Two registries built by the same steps: a foreign node has the same slot generation as the local one.
function world() {
    const r = createRegistry();
    const s = r.signal(10), sb = r.signalBox(20);
    const c = r.computed(() => s() + 1), cb = r.computedBox(() => sb.get() + 1);
    let kid, runs = 0;
    const e = r.effect(() => { runs++; c(); cb.get(); kid = r.computed(() => 0); });
    const snap = () => ({ s: s.peek(), c: c.peek(), sb: sb.peek(), cb: cb.peek(), runs, stats: r.stats(),
        ids: [s, c, sb, cb, e].map((h) => r.nodeId(h)) });
    return { r, s, c, sb, cb, e, k: kid, snap };
}
const KINDS = ["s", "c", "e", "sb", "cb", "k"];   // k: a computed owned by the effect
// every method that resolves a node from `this`
const shared = (w) => [
    ["signal.update", w.s.update, [() => 99]], ["signal.peek", w.s.peek, []], ["computed.peek", w.c.peek, []],
    ["box.get", w.sb.get, []], ["box.set", w.sb.set, [99]], ["box.peek", w.sb.peek, []], ["box.update", w.sb.update, [() => 99]],
    ["computedBox.get", w.cb.get, []], ["computedBox.peek", w.cb.peek, []],
];

describe("A4 a handle of another registry never reaches a node through this one", () => {
    for (const k of KINDS) {
        it("entries, foreign " + k, () => {
            const a = world(), b = world(), h = b[k];
            const before = b.snap(), mine = a.snap();
            let seen = 0;
            const see = () => { seen++; };
            assert.equal(a.r.nodeId(h), undefined);
            assert.equal(a.r.describe(h), undefined);
            assert.equal(a.r.hasObservers(h), false);
            assert.equal(a.r.ownerOf(h), undefined);
            a.r.forEachObserver(h, see);
            a.r.forEachSource(h, see);
            a.r.forEachOwned(h, see);
            assert.equal(seen, 0);
            const err = caught(() => a.r.observeObservers(h, { onConnect: see }));
            assert.ok(err instanceof TypeError);
            assert.equal(err.message, "observeObservers: argument is not a reactive handle");
            const made = a.r.runWithOwner(b.r.describe(h) ?? h, () => a.r.signal(0));
            assert.equal(a.r.ownerOf(made), undefined);
            a.r.dispose(made);
            assert.deepEqual(b.snap(), before);
            assert.deepEqual(a.snap().ids, mine.ids);
            if (k !== "e") {
                a.r.dispose(h);
                assert.deepEqual(b.snap(), before);
                assert.equal(a.r.stats().activeNodes, mine.stats.activeNodes);
            }
        });
    }
    it("dispose(foreign effect disposer) calls it: its own registry disposes it", () => {   // regression pin
        const a = world(), b = world(), mine = a.snap(), n = b.r.stats().activeNodes;
        a.r.dispose(b.e);
        assert.equal(b.r.nodeId(b.e), undefined);
        assert.equal(b.r.stats().activeNodes, n - 2);   // the effect and the computed it owns
        assert.deepEqual(a.snap(), mine);
    });
    it("a foreign handle being disposed is still foreign to observeObservers and runWithOwner", () => {
        const a = createRegistry(), b = createRegistry();
        let h, err, owner = 0;
        h = b.effect(() => {
            b.onCleanup(() => {
                err = caught(() => a.observeObservers(h, {}));
                a.runWithOwner(h, () => { owner = a.getOwner(); });
            });
        });
        b.dispose(h);
        assert.ok(err instanceof TypeError, String(err));
        assert.equal(owner, undefined);
    });
    it("shared methods on a foreign or plain receiver throw a TypeError and change nothing", () => {   // regression pin
        const a = world(), b = world(), before = b.snap(), mine = a.snap();
        for (const [name, fn, args] of shared(a)) {
            for (const h of [b.s, b.c, b.sb, b.cb, b.e, {}]) {
                assert.ok(caught(() => fn.call(h, ...args)) instanceof TypeError, name);
            }
        }
        assert.deepEqual(b.snap(), before);
        assert.deepEqual(a.snap(), mine);
    });
    it("shared methods on a foreign or plain receiver: the TypeError of reading gen of undefined", () => {
        const a = world(), b = world();
        for (const [name, fn, args] of shared(a)) {
            for (const h of [b.s, b.c, b.sb, b.cb, b.e, {}]) {
                const e = caught(() => fn.call(h, ...args));
                assert.ok(e instanceof TypeError, name);
                assert.equal(e.message, NO_PAIR, name);
            }
        }
    });
    it("box.subscribe on a foreign box reads it once and links nothing", () => {   // regression pin
        const a = world(), b = world(), before = b.snap(), got = [];
        const links = b.r.stats().activeLinks;
        a.sb.subscribe.call(b.sb, (v) => got.push(v));
        assert.equal(b.r.stats().activeLinks, links);
        assert.deepEqual(b.snap(), before);
        b.sb.set(30);
        assert.deepEqual(got, [20]);
    });
});

describe("A5 same registry, a box read on a callable of the other form", () => {
    for (const [name, mk, methods] of [
        ["signal", (r, s) => s, (r) => r.signalBox(0)],
        ["computed", (r, s) => r.computed(() => s()), (r) => r.computedBox(() => 0)],
    ]) {
        it("box get / peek on a callable " + name, () => {   // regression pin
            const r = createRegistry(), s = r.signal(5), h = mk(r, s), box = methods(r), seen = [];
            assert.equal(box.get.call(h), 5);
            assert.equal(box.peek.call(h), 5);
            const e = r.effect(() => { seen.push([box.get.call(h), box.peek.call(h)]); });
            s.set(6);
            assert.deepEqual(seen, [[5, 5], [6, 6]]);
            r.dispose(e);
            r.dispose(h);
            assert.equal(box.get.call(h), undefined);
            assert.equal(box.peek.call(h), undefined);
            const next = r.signal(77);   // takes the freed slot
            assert.equal(box.get.call(h), undefined);
            assert.equal(box.peek.call(h), undefined);
            assert.equal(next(), 77);
        });
    }
});

describe("A5b a hook that disposes the node while box.get() links it", () => {
    for (const [name, mk] of [["signalBox", (r) => r.signalBox(1)], ["computedBox", (r) => r.computedBox(() => 1)]]) {
        it(name + ": get() is undefined, not the slot's next resident", () => {   // regression pin
            const r = createRegistry(), b = mk(r);
            let got = "unread", fired = 0;
            r.observeObservers(b, { onConnect: () => { fired++; r.dispose(b); r.signal(99); } });
            r.effect(() => { got = b.get(); });
            assert.equal(fired, 1);
            assert.equal(got, undefined);
        });
    }
});

describe("A6 a spread copy of a box is a handle", () => {
    for (const [name, mk] of [
        ["signalBox", (r) => r.signalBox(3)],
        ["computedBox", (r, log) => r.computedBox(() => { r.onCleanup(() => log.push("clean")); return 3; })],
    ]) {
        it(name, () => {
            const r = createRegistry(), log = [], box = mk(r, log), copy = { ...box };
            assert.equal(box.get(), 3);
            assert.equal(r.nodeId(box) > 0, true);
            assert.equal(r.nodeId(copy), r.nodeId(box));
            assert.deepEqual(r.describe(copy), r.describe(box));
            let on = 0, off = 0;
            r.observeObservers(copy, { onConnect: () => on++, onDisconnect: () => off++ });
            const e = r.effect(() => { box.get(); });
            assert.equal(on, 1);
            assert.equal(r.hasObservers(copy), true);
            r.dispose(e);
            assert.equal(off, 1);
            const n = r.stats().activeNodes;
            r.dispose(copy);
            assert.equal(r.stats().activeNodes, n - 1);
            assert.equal(box.get(), undefined);
            assert.deepEqual(log, name === "computedBox" ? ["clean"] : []);
            const next = r.signal(8);   // takes the freed slot: the stale copy must not reach it
            r.dispose(copy);
            assert.equal(next(), 8);
            assert.equal(r.stats().activeNodes, n);
            assert.equal(r.nodeId(copy), undefined);
            assert.equal(r.describe(copy), undefined);
            assert.ok(caught(() => r.observeObservers(copy, {})) instanceof TypeError);
        });
    }
    it("signal.peek accepts the copy of a box of its own registry", () => {   // regression pin
        const r = createRegistry(), box = r.signalBox(4);
        assert.equal(r.signal(0).peek.call({ ...box }), 4);
    });
});

describe("A6 borrowed methods accept the copy of a box", () => {
    it("computed.peek reads the copy of a computedBox", () => {   // regression pin
        const r = createRegistry(), box = r.computedBox(() => 2);
        assert.equal(r.computed(() => 3).peek.call({ ...box }), 2);
    });
    it("signal.update reads the copy of a signalBox and calls its set", () => {   // regression pin
        const r = createRegistry(), box = r.signalBox(2);
        r.signal(0).update.call({ ...box, set: (v) => box.set(v) }, (x) => x + 1);
        assert.equal(box.get(), 3);
    });
    it("runWithOwner takes the copy of a box that is being disposed", () => {   // regression pin
        const r = createRegistry();
        let viaBox, viaCopy;
        const box = r.computedBox(() => {
            r.onCleanup(() => {
                r.runWithOwner(box, () => { viaBox = r.getOwner(); });
                r.runWithOwner({ ...box }, () => { viaCopy = r.getOwner(); });
            });
            return 1;
        });
        box.get();
        r.dispose(box);
        assert.notEqual(viaBox, undefined);
        assert.deepEqual(viaCopy, viaBox);
    });
});

describe("A10 creation: owner list, allocation count, recycled slot", () => {
    for (const kind of ["computed", "computedBox"]) {
        it(kind + ": disposing the middle owned child leaves the owner's list whole", () => {   // regression pin
            const r = createRegistry();
            let kids;
            const e = r.effect(() => { kids = [0, 1, 2].map(() => r[kind](() => 1)); });
            r.dispose(kids[1]);
            const ids = [];
            r.forEachOwned(e, (d) => ids.push(d.id));
            assert.deepEqual(ids.sort((a, b) => a - b), [r.nodeId(kids[0]), r.nodeId(kids[2])].sort((a, b) => a - b));
            r.dispose(kids[2]);
            r.dispose(kids[0]);
            r.dispose(e);
            assert.equal(r.stats().activeNodes, 0);
        });
    }
    for (const kind of ["computed", "computedBox"]) it(kind + " created under an owner that is being disposed is adopted and disposed with it", () => {   // regression pin
        const r = createRegistry(), e = r.effect(() => {}), id = r.nodeId(e);
        let kid, own;
        r.runWithOwner(e, () => { r.onCleanup(() => { r.runWithOwner(e, () => { kid = r[kind](() => 1); own = r.ownerOf(kid); }); }); });
        r.dispose(e);
        assert.equal(own?.id, id);
        assert.equal(r.nodeId(kid), undefined);
        assert.equal(r.stats().activeNodes, 0);
    });
    for (const [kind, make] of Object.entries(MAKE)) {
        it(kind + ": stats().totalAllocations goes up by one", () => {   // regression pin
            const r = createRegistry(), n = r.stats().totalAllocations;
            make(r);
            assert.equal(r.stats().totalAllocations, n + 1);
        });
    }
    for (const form of ["signal", "signalBox"]) {
        it(form + " on a recycled computed slot: snapshot() reports evalVersion 0", () => {   // regression pin
            const r = createRegistry(), s = r.signal(0), c = r.computed(() => s());
            r.effect(() => { c(); });
            s.set(1);
            s.set(2);
            c();   // the computed was evaluated with the clock past 0
            r.dispose(c);
            const h = r[form](5);
            const node = r.snapshot().nodes.find((n) => n.id === r.nodeId(h));
            assert.equal(node.evalVersion, 0);
        });
    }
});

describe("A7 box.set.call on a non-signal handle inside a batch", () => {
    it("an effect with a scheduler still runs on the next write", () => {
        const r = createRegistry(), s = r.signal(0), box = r.signalBox(0), queue = [], seen = [];
        const e = r.effect(() => { seen.push(s()); }, { scheduler: (run) => queue.push(run) });
        const drain = () => { while (queue.length) queue.shift()(); };
        s.set(1); drain();
        for (const v of [123, 456]) r.batch(() => { box.set.call(e, v); });   // twice: the second sees a non-empty value
        drain();
        s.set(2); drain();
        s.set(3); drain();
        assert.deepEqual(seen.slice(-2), [2, 3]);
    });
    it("a computed gives the right value afterwards", () => {   // regression pin
        const r = createRegistry(), s = r.signal(1), c = r.computed(() => s() * 10), box = r.signalBox(0), seen = [];
        r.effect(() => { seen.push(c()); });
        for (const v of [123, 456]) r.batch(() => { box.set.call(c, v); });
        s.set(2);
        assert.equal(c(), 20);
        s.set(3);
        assert.equal(c(), 30);
        assert.equal(seen.at(-1), 30);
    });
});

describe("A8 a value set back inside one batch", () => {
    const byId = (x, y) => x.id === y.id;
    const obj = { id: 1 };
    const CASES = [
        ["number", 1, 2, 1, undefined], ["NaN", NaN, 1, NaN, undefined], ["object", obj, { id: 1 }, obj, undefined],
        ["custom equals", { id: 1 }, { id: 2 }, { id: 1 }, byId],
    ];
    for (const form of ["signal", "signalBox"]) {
        for (const [name, a, b, back, equals] of CASES) {
            it(form + " " + name + ": no reader re-runs", () => {   // regression pin
                const r = createRegistry(), h = r[form](a, equals ? { equals } : undefined);
                const read = form === "signal" ? h : () => h.get();
                let runs = 0, evals = 0;
                const c = r.computed(() => { evals++; return read(); });
                r.effect(() => { runs++; c(); read(); });
                for (let i = 0; i < 2; i++) r.batch(() => { h.set(b); h.set(back); });
                assert.equal(runs, 1);
                assert.equal(evals, 1);
                r.batch(() => { h.set(b); });
                assert.equal(runs, 2);
            });
        }
        it(form + ": a computed read between the two writes does not keep the middle value", () => {   // regression pin
            const r = createRegistry(), h = r[form](1);
            const c = r.computed(() => (form === "signal" ? h() : h.get()) * 10);
            assert.equal(c(), 10);
            r.batch(() => { h.set(2); assert.equal(c(), 20); h.set(1); });
            assert.equal(c(), 10);
        });
        it(form + ": snapshot() after a batched write reports markEpoch 0, evalVersion 0", () => {   // regression pin
            const r = createRegistry(), x = r.signal(0), h = r[form](1);
            x.set(1); x.set(2);   // the clock is past 0 at the capture
            r.batch(() => { h.set(2); });
            const node = r.snapshot().nodes.find((n) => n.id === r.nodeId(h));
            assert.equal(node.markEpoch, 0);
            assert.equal(node.evalVersion, 0);
            assert.equal(node.value, 2);
        });
    }
});

describe("A8b a pre-batch value does not outlive the signal's disposal", () => {
    // The free slot's raw fields, read through the node a descriptor points at.
    const nodeOf = (r, h) => { const d = r.describe(h); return Object.getOwnPropertySymbols(d).map((s) => d[s]).find((x) => x !== null && typeof x === "object"); };
    for (const kind of ["signal", "signalBox"]) {
        for (const subscribed of [false, true]) {
            it(kind + (subscribed ? " with" : " without") + " a subscriber", () => {
                const r = createRegistry(), s = r[kind]({ a: 1 }), n = nodeOf(r, s), old = s.peek();
                if (subscribed) r.effect(() => { kind === "signal" ? s() : s.get(); });
                r.batch(() => { s.set({ a: 2 }); });
                const held = () => Object.keys(n).filter((k) => n[k] === old);
                assert.equal(held().length, 1, "the capture is where the rest of the row looks");
                r.dispose(s);
                assert.deepEqual(held(), []);
                assert.equal(n.value, undefined);
            });
        }
    }
});

describe("A9 destroy() / reset() with a held stale handle", () => {
    const build = (r) => {
        const held = [], refs = [];
        const track = (x) => { refs.push(new WeakRef(x)); return x; };
        // over 256 lazy nodes, so the held handles sit in the second segment
        for (let i = 0; i < 300; i++) r.signal(track({ i }));
        const s = r.signal(track({ v: 1 })), sb = r.signalBox(track({ v: 2 }));
        const c = r.computed(track(() => { s(); sb.get(); return track({ v: 3 }); }));
        const cb = r.computedBox(track(() => track({ v: c() && 4 })));
        r.effect(track(() => { c(); cb.get(); }));
        r.batch(() => { s.set(track({ v: 5 })); sb.set(track({ v: 6 })); });   // both nodes also hold their pre-batch value now
        held.push(s, c, sb, cb);
        return { held, refs };
    };
    for (const end of ["destroy", "reset"]) {
        it(end + "(): reads are undefined and set is a no-op", () => {   // regression pin
            const r = createRegistry({ prealloc: "lazy" }), { held: [s, c, sb, cb] } = build(r);
            r[end]();
            const next = r.signal(5), box = r.signalBox(6), n = r.stats().activeNodes;
            s.set(100); sb.set(100);
            for (const read of [s, c, s.peek.bind(s), c.peek.bind(c)]) assert.equal(read(), undefined);
            for (const x of [sb.get(), sb.peek(), cb.get(), cb.peek()]) assert.equal(x, undefined);
            assert.equal(next(), 5);
            assert.equal(box.get(), 6);
            assert.equal(r.stats().activeNodes, n);
            assert.equal(r.stats().activeLinks, 0);
        });
        it(end + "(): held handles retain no value and no body", { skip: globalThis.gc ? false : "gc not exposed: run with --expose-gc" }, async () => {
            const r = createRegistry({ prealloc: "lazy" }), { held, refs } = build(r);   // regression pin
            r[end]();
            for (let i = 0; i < 4; i++) { await new Promise((ok) => setImmediate(ok)); globalThis.gc(); }
            assert.equal(refs.filter((w) => w.deref() !== undefined).length, 0);
            assert.equal(held.length, 4);
        });
    }
});


// Every handle of a registry holds pointer and generation under the same two symbols, so a later spread or assign of
// another handle of that registry replaces the pair; a handle of another registry adds a second pair that is ignored here.
// All A11 to A14 rows are regression pins with base's values, except A12 "extra effect run" (differs from base):
//  - a computed that a box method sets and sets back in one batch is not reverted (only a signal has a pre-batch value):
//    its readers run once more.
const copySymbols = (to, from) => { for (const s of Object.getOwnPropertySymbols(from)) to[s] = from[s]; return to; };
const plus10 = (x) => x + 10;
// A proxy of a handle: `act` runs once, inside the first read of the handle's generation, after the value was taken.
const onGenRead = (h, act) => {
    const gen = Object.getOwnPropertySymbols(h)[1];
    assert.equal(typeof h[gen], "number");
    let armed = true;
    return new Proxy(h, { get(o, k) { const v = Reflect.get(o, k, o); if (k === gen && armed) { armed = false; act(); } return v; } });
};

describe("A11 which node a box's pair names", () => {
    it("stale A box + foreign box, re-use counts 0..5: undefined, resident never overwritten", () => {   // regression pin
        for (let k = 0; k < 6; k++) {
            const A = createRegistry(), B = createRegistry(), stale = A.signalBox("old");
            A.dispose(stale);
            const live = A.signalBox("resident");
            let f = B.signalBox(0);
            for (let i = 0; i < k; i++) { B.dispose(f); f = B.signalBox(0); }
            Object.assign(stale, f);
            assert.equal(stale.get(), undefined, "get, k " + k);
            stale.set("clobber");
            assert.equal(live.peek(), "resident", "resident, k " + k);
        }
    });
    it("live A box + foreign box of another gen reads and writes its own node", () => {   // regression pin
        const A = createRegistry(), B = createRegistry(), a = A.signalBox(1);
        let f = B.signalBox(2);
        B.dispose(f);
        f = B.signalBox(2);
        Object.assign(a, f);
        assert.equal(a.get(), 1);
        a.set(5);
        assert.equal(a.peek(), 5);
    });
    it("box + its own describe() still writes and reads", () => {   // regression pin
        const A = createRegistry(), a = A.signalBox(1);
        Object.assign(a, A.describe(a));
        a.set(3);
        assert.equal(a.get(), 3);
    });
    it("spread of describe() into a new object is disposable", () => {   // regression pin
        const A = createRegistry(), a = A.signalBox(1), o = { note: 1, ...A.describe(a) };
        A.dispose(o);
        assert.equal(A.stats().activeNodes, 0);
    });
    it("live A signal + a foreign signal's symbols: update writes A's signal only", () => {
        const A = createRegistry(), B = createRegistry(), a = A.signal(1), f = B.signal(2);
        copySymbols(a, f);
        a.update(plus10);
        assert.equal(a(), 11);
        assert.equal(f(), 2);
    });
    it("live A signal + a foreign signal's symbols: peek, nodeId and describe read A's signal; dispose takes it", () => {
        const A = createRegistry(), B = createRegistry(), a = A.signal(1), f = B.signal(2);
        const id = A.nodeId(a);
        copySymbols(a, f);
        assert.equal(a.peek(), 1);
        assert.equal(A.nodeId(a), id);
        const d = A.describe(a);
        assert.deepEqual([d.id, d.kind, d.value], [id, "signal", 1]);
        A.dispose(a);
        assert.deepEqual([a(), f(), A.stats().activeNodes, B.stats().activeNodes], [undefined, 2, 0, 1]);
    });
    it("A disposer + a foreign disposer's symbols disposes neither signal", () => {   // regression pin
        const A = createRegistry(), B = createRegistry(), s = A.signal(1), a = A.effect(() => { s(); }), f = B.effect(() => {});
        copySymbols(a, f);
        A.dispose(a);
        assert.deepEqual([A.stats().activeNodes, B.stats().activeNodes], [1, 1]);
    });
    it("{...S,...X}: the box's pair, the signal's methods; entries read X, m.update writes S", () => {
        const r = createRegistry(), S = r.signal(1), X = r.signalBox(2), m = { ...S, ...X };   // box methods are not own properties
        assert.equal(m.peek(), 2);
        assert.equal(X.get.call(m), 2);
        assert.equal(X.peek.call(m), 2);
        assert.equal(r.nodeId(m), r.nodeId(X));
        m.update(plus10);
        assert.deepEqual([S(), X.get()], [12, 2]);
        X.update.call(m, plus10);
        assert.deepEqual([S(), X.get()], [12, 12]);
        r.dispose(m);
        assert.deepEqual([S(), X.get()], [12, undefined]);
    });
    it("{...X,...S}: the signal's pair wins; shared and box methods reach S", () => {
        const r = createRegistry(), S = r.signal(1), X = r.signalBox(2), m = { ...X, ...S };
        assert.equal(m.peek(), 1);
        assert.equal(X.get.call(m), 1);
        assert.equal(X.peek.call(m), 1);
        assert.equal(r.nodeId(m), r.nodeId(S));
        m.update(plus10);
        assert.deepEqual([S(), X.get()], [11, 2]);
        X.update.call(m, plus10);
        assert.deepEqual([S(), X.get()], [21, 2]);
        r.dispose(m);
        assert.deepEqual([S(), X.get()], [undefined, 2]);
    });
    it("stale X + a signal's symbols: box get reads the signal", () => {
        const r = createRegistry(), S = r.signal(1), X = r.signalBox(2);
        r.dispose(X);
        copySymbols(X, S);
        assert.equal(X.get(), 1);
        assert.equal(S(), 1);
    });
    it("describe() carries the symbols of the handle's own kind", () => {   // regression pin
        const r = createRegistry();
        for (const h of [r.signal(1), r.computed(() => 1), r.effect(() => {}), r.signalBox(1), r.computedBox(() => 1)]) {
            const own = Object.getOwnPropertySymbols(h), got = Object.getOwnPropertySymbols(r.describe(h));
            assert.equal(own.length, 2);
            assert.equal(got.length, 2);
            assert.ok(own.every((s) => got.includes(s)));
        }
    });
    it("stale X + describe(Y): get reads Y", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(2), Y = r.signalBox(3);
        r.dispose(X);
        Object.assign(X, r.describe(Y));
        assert.equal(X.get(), 3);
    });
    it("dispose({...describe(X)}) disposes X", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(2);
        r.dispose({ ...r.describe(X) });
        assert.equal(X.get(), undefined);
        assert.equal(r.stats().activeNodes, 0);
    });
    it("box get on copy, create, proxy, describe and signal", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(2), S = r.signal(1);
        const got = [{ ...X }, Object.create(X), new Proxy(X, {}), r.describe(X), r.describe(S), S].map((o) => X.get.call(o));
        assert.deepEqual(got, [2, 2, 2, 2, 1, 1]);
    });
    it("shared methods on boxes, live and stale", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(2), K = r.computedBox(() => 5), S = r.signal(1), C = r.computed(() => 1);
        assert.equal(S.peek.call(X), 2);
        assert.equal(C.peek.call(K), 5);
        S.update.call(X, plus10);
        assert.equal(X.get(), 12);
        r.dispose(X);
        const next = r.signalBox(77);
        assert.equal(S.peek.call(X), undefined);
        S.update.call(X, plus10);
        assert.equal(next.get(), 77);
    });
    it("set.call(S) whose equals disposes S does not write the slot's next resident", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(2);
        let S, N;
        S = r.signal(1, { equals: () => { r.dispose(S); N = r.signal("resident"); return false; } });
        X.set.call(S, 9);
        assert.equal(N.peek(), "resident");
    });
    it("batched box set whose second equals call disposes the box: the next resident is not marked", () => {   // regression pin
        const r = createRegistry();
        let B, N, calls = 0, runs = 0;
        B = r.signalBox(1, { equals: () => {
            if (++calls === 2) { r.dispose(B); N = r.signal("resident"); r.effect(() => { runs++; N(); }); }
            return false;
        } });
        r.batch(() => { B.set(9); });
        assert.equal(calls, 2);
        assert.equal(N(), "resident");
        assert.equal(runs, 1);
    });
    it("a stale box: every method is inert after the slot is re-used", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(2);
        r.dispose(X);
        const next = r.signalBox("resident");
        let calls = 0;
        assert.equal(X.get(), undefined);
        assert.equal(X.peek(), undefined);
        X.set("clobber");
        X.update(() => { calls++; return "clobber"; });
        assert.equal(calls, 0);
        assert.equal(next.get(), "resident");
        const K = r.computedBox(() => 1);
        r.dispose(K);
        const c = r.computed(() => "computed resident");
        assert.equal(K.get(), undefined);
        assert.equal(K.peek(), undefined);
        assert.equal(c(), "computed resident");
    });
    it("a stale signalBox with equals: false: set() does not write the slot's next resident", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(2);
        r.dispose(X);
        const next = r.signalBox("resident", { equals: false });   // equals is the node's: no second generation test
        X.set("clobber");
        assert.equal(next.peek(), "resident");
    });
    it("snapshot with a signalBox and a computedBox restores: both handles read, write and dispose", () => {   // regression pin
        const r = createRegistry(), sb = r.signalBox(2), cb = r.computedBox(() => 0);
        const sId = r.nodeId(sb), cId = r.nodeId(cb);
        const H = {};
        const fnsById = { [cId]: () => H[sId].get() + 1 };
        const rr = r.restore(r.snapshot(), { fnsById, handles: H });
        assert.equal(H[sId].get(), 2);
        assert.equal(rr.nodeId(H[sId]), sId);
        assert.equal(rr.nodeId(H[cId]), cId);
        H[sId].set(7);
        assert.equal(H[sId].peek(), 7);
        rr.dispose(H[cId]);
        rr.dispose(H[sId]);
        assert.equal(H[sId].get(), undefined);
        assert.equal(H[cId].get(), undefined);
        assert.equal(rr.stats().activeNodes, 0);
    });
    it("restore of an evaluated computedBox: the handle reads, follows the signalBox and disposes", () => {   // regression pin
        const r = createRegistry(), sb = r.signalBox(2), cb = r.computedBox(() => sb.get() + 1);
        assert.equal(cb.get(), 3);
        const sId = r.nodeId(sb), cId = r.nodeId(cb), H = {};
        const rr = r.restore(r.snapshot(), { fnsById: { [cId]: () => H[sId].get() + 1 }, handles: H });
        assert.equal(H[cId].get(), 3);
        H[sId].set(7);
        assert.equal(H[cId].get(), 8);
        rr.dispose(H[cId]);
        rr.dispose(H[sId]);
        assert.equal(rr.stats().activeNodes, 0);
    });
    it("dying computedBox: observeObservers and runWithOwner on its copy behave as on the box", () => {   // regression pin
        const r = createRegistry();
        let viaBox, viaCopy, off;
        const box = r.computedBox(() => {
            r.onCleanup(() => {
                const copy = copySymbols({}, box);
                off = r.observeObservers(copy, {});
                r.runWithOwner(box, () => { viaBox = r.getOwner(); });
                r.runWithOwner(copy, () => { viaCopy = r.getOwner(); });
            });
            return 1;
        });
        box.get();
        r.dispose(box);
        assert.equal(typeof off, "function");
        assert.notEqual(viaBox, undefined);
        assert.deepEqual(viaCopy, viaBox);
    });
    it("dying effect merged with a live box: the box's pair wins, so no owner is set (a signal owns nothing)", () => {
        const r = createRegistry(), X = r.signalBox(2);
        let S, viaS, viaMerged = "unread", off;
        S = r.effect(() => {
            r.onCleanup(() => {
                const m = { ...S, ...X };
                off = r.observeObservers(m, {});
                r.runWithOwner(S, () => { viaS = r.getOwner(); });
                r.runWithOwner(m, () => { viaMerged = r.getOwner(); });
            });
        });
        r.dispose(S);
        assert.equal(typeof off, "function");
        assert.equal(viaS.kind, "effect");
        assert.equal(viaMerged, undefined);
    });
});

describe("A12 a box whose identity changes inside its own method", () => {
    it("set() on a proxy that disposes the box while its generation is read: the next resident is not written", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(1);
        let N;
        X.set.call(onGenRead(X, () => { r.dispose(X); N = r.signalBox("resident"); }), "clobber");
        assert.equal(N.get(), "resident");
    });
    for (const [name, mk] of [["signalBox", (r, v) => r.signalBox(v)], ["computedBox", (r, v) => r.computedBox(() => v)]]) {
        it(name + ": a tracked get() on a proxy that disposes the box while its generation is read is undefined", () => {   // regression pin
            const r = createRegistry(), X = mk(r, 1);
            let N, got = "unread", n = 0;
            const P = onGenRead(X, () => { r.dispose(X); N = mk(r, "resident"); });
            r.effect(() => { if (n++ === 0) got = X.get.call(P); });
            assert.equal(N.get(), "resident");
            assert.equal(got, undefined);
        });
        it(name + ": a tracked get() whose hook re-points the box at one of another generation is undefined", () => {   // regression pin
            const r = createRegistry();
            r.dispose(mk(r, 0));   // the next box takes this slot, one re-use older than the one after it
            const Z = mk(r, "z"), X = mk(r, 1);
            let got = "unread";
            r.observeObservers(X, { onConnect: () => { Object.assign(X, Z); } });
            r.effect(() => { got = X.get(); });
            assert.equal(got, undefined);
        });
    }
    for (const [name, mk, box] of [
        ["signal", (r) => r.signal(1), (r) => r.signalBox(0)],
        ["computed", (r) => r.computed(() => 1), (r) => r.computedBox(() => 0)],
    ]) {
        it("tracked box get on a callable " + name + " whose hook disposes it is undefined", () => {   // regression pin
            const r = createRegistry(), h = mk(r), get = box(r).get;
            let got = "unread", N;
            r.observeObservers(h, { onConnect: () => { r.dispose(h); N = r.signal(99); } });
            r.effect(() => { got = get.call(h); });
            assert.equal(N(), 99);
            assert.equal(got, undefined);
        });
    }
    it("a computed set and set back by a box method in one batch: one extra effect run (differs from base)", () => {
        const r = createRegistry(), X = r.signalBox(1), c = r.computed(() => 7);
        let runs = 0;
        r.effect(() => { c(); runs++; });
        r.batch(() => { X.set.call(c, 5); X.set.call(c, 7); });
        assert.equal(runs, 2);   // base: 1
        let boxRuns = 0;
        r.effect(() => { X.get(); boxRuns++; });
        r.batch(() => { X.set(5); X.set(1); });
        assert.equal(boxRuns, 1);   // a signal box is reverted, as on base
    });
    it("a signal set and set back by a box method in one batch is reverted: no extra effect run", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(0), s = r.signal(1);
        let runs = 0;
        r.effect(() => { s(); runs++; });
        r.batch(() => { X.set.call(s, 5); assert.equal(s.peek(), 5); X.set.call(s, 1); });
        assert.equal(runs, 1);
        r.batch(() => { X.set.call(s, 5); });
        assert.equal(runs, 2);
    });
    it("box.set() whose equals re-points the box: neither node is written", () => {
        const r = createRegistry();
        for (let i = 0; i < 3; i++) r.dispose(r.signalBox(0));
        const Z = r.signalBox("z");   // on a re-used slot: another generation than B's
        let B, on = false;
        B = r.signalBox(1, { equals: (a, b) => { if (on) { on = false; Object.assign(B, Z); } return a === b; } });
        const twin = Object.assign(Object.create(Object.getPrototypeOf(B)), B);
        on = true;
        B.set(9);
        assert.equal(on, false);
        assert.equal(twin.get(), 1);
        assert.equal(Z.get(), "z");
    });
    it("box.set() in a batch whose second equals call re-points the box: no reader is queued, the other box is untouched", () => {
        const r = createRegistry();
        r.dispose(r.signalBox(0));
        const Z = r.signalBox("z");   // on a re-used slot: another generation than X's
        let n = 0, runs = 0, on = false;
        const X = r.signalBox("v0", { equals: (a, b) => { if (on && ++n === 2) Object.assign(X, Z); return Object.is(a, b); } });
        r.effect(() => { runs++; X.get(); });
        on = true;
        r.batch(() => { X.set("w"); });
        assert.deepEqual([n, runs, Z.peek(), X.get()], [2, 1, "z", "z"]);
    });
    for (const [name, call] of [
        ["set", (X, S) => X.set.call(S, "clobber")],
        ["update", (X, S, fn) => X.update.call(S, fn)],
    ]) {
        it("box " + name + " on a stale signal does not reach the slot's next resident", () => {   // regression pin
            const r = createRegistry(), X = r.signalBox(0), S = r.signal(1);
            r.dispose(S);
            const next = r.signal("resident");
            let calls = 0;
            call(X, S, () => { calls++; return "clobber"; });
            assert.equal(calls, 0);
            assert.equal(next(), "resident");
        });
    }
    for (const kind of ["signal", "signalBox"]) it(kind + ": a value set back in a batch after an unseen earlier write: the reader sees that write", () => {   // regression pin
        const r = createRegistry(), X = r[kind](1), c = r.computed(() => kind === "signal" ? X() : X.get());
        assert.equal(c(), 1);
        X.set(5);
        r.batch(() => { X.set(6); X.set(5); });
        assert.equal(c(), 5);
    });
});

const make = (r, kind, v, opts) => kind.startsWith("signal") ? r[kind](v, opts) : r[kind](() => v, opts);
// The node a handle points at, for the rows that read a raw field.
const nodeAt = (h) => h[Object.getOwnPropertySymbols(h)[0]];

describe("A13 a recycled slot, and what teardown leaves", () => {
    it("a computedBox on the slot of one evaluated at the same clock runs its own body", () => {   // regression pin
        const r = createRegistry(), s = r.signal(0);
        s.set(1);
        const a = r.computedBox(() => 1);
        assert.equal(a.get(), 1);
        r.dispose(a);
        assert.equal(r.computedBox(() => 2).get(), 2);
    });
    for (const kind of ["computed", "computedBox"]) {
        it(kind + " on the slot of a marked and evaluated one: snapshot() reports version, evalVersion and markEpoch 0", () => {   // regression pin
            const r = createRegistry(), s = r.signal(0), old = r.computed(() => s());
            r.effect(() => { old(); });
            s.set(1);
            s.set(2);
            const was = nodeAt(old), at = r.snapshot().nodes.find((n) => n.id === r.nodeId(old));
            assert.ok(at.version !== 0 && at.evalVersion !== 0 && at.markEpoch !== 0);
            r.dispose(old);
            const h = r[kind](() => 5), n = r.snapshot().nodes.find((x) => x.id === r.nodeId(h));
            assert.equal(nodeAt(h), was, "the same slot");
            assert.deepEqual([n.version, n.evalVersion, n.markEpoch], [0, 0, 0]);
        });
        it(kind + " on a re-used slot holds no free-list link", () => {   // regression pin; a raw field: no public call shows it
            const r = createRegistry({ prealloc: "lazy" }), a = r.signal(0), b = r.signal(0);
            r.dispose(a);
            r.dispose(b);   // b's slot is the list's head and links to a's
            assert.equal(nodeAt(b).nextFree, nodeAt(a));
            assert.equal(nodeAt(r[kind](() => 1)).nextFree, null);
        });
    }
    it("a computedBox on a slot written after its disposal starts without a value", () => {   // regression pin
        const r = createRegistry(), X = r.signalBox(1);
        X.set.call(onGenRead(X, () => { r.dispose(X); }), "ghost");
        const c = r.computedBox(() => 2);
        assert.equal(nodeAt(c), nodeAt(X), "the same slot");
        assert.equal(r.describe(c).value, undefined);
        assert.equal(c.get(), 2);
    });
    it("snapshot() lists the nodes of every segment", () => {   // regression pin
        const r = createRegistry({ prealloc: "lazy", onCapacityExceeded: "grow" }), ids = [];
        for (let i = 0; i < 900; i++) ids.push(r.nodeId(r.signal(i)));
        const nodes = r.snapshot().nodes;
        assert.equal(nodes.length, 900);
        assert.deepEqual(nodes.map((n) => n.id).sort((a, b) => a - b), ids.sort((a, b) => a - b));
        assert.equal(nodes.reduce((a, n) => a + n.value, 0), 899 * 450);
    });
    it("a descriptor minted while its node is being disposed is no live handle", () => {   // regression pin
        const r = createRegistry(), seen = [];
        const box = r.computedBox(() => {
            r.onCleanup(() => {
                let d;
                r.runWithOwner(box, () => { d = r.getOwner(); });
                seen.push(d.kind, r.nodeId(d), r.describe(d));
            });
            return 1;
        });
        box.get();
        r.dispose(box);
        assert.deepEqual(seen, ["computed", undefined, undefined]);
    });
    it("dispose() of a stale box resumes the teardown an engine error cut short", () => {   // regression pin
        const r = createRegistry(), box = r.signalBox(1), del = WeakMap.prototype.delete;
        r.observeObservers(box, {});   // its teardown deletes a WeakMap entry: the one place to fail it without a stack overflow
        WeakMap.prototype.delete = () => { throw new RangeError("planted"); };
        let e;
        try { e = caught(() => r.dispose(box)); } finally { WeakMap.prototype.delete = del; }
        assert.equal(e?.message, "planted");
        assert.equal(r.nodeId(box), undefined);
        assert.equal(r.stats().activeNodes, 1);   // stranded
        r.dispose(box);
        assert.equal(r.stats().activeNodes, 0);
    });
    it("destroy() leaves no pointer in a link, in use or free", () => {   // regression pin; raw fields: no public call shows a link
        const r = createRegistry({ prealloc: "lazy" }), s = r.signal(0), t = r.signal(0);
        r.effect(() => { s(); t(); });
        const e = r.effect(() => { s(); t(); });
        const used = nodeAt(s).headSub, free = [nodeAt(s).tailSub, nodeAt(t).tailSub];
        r.dispose(e);
        assert.ok(free.some((l) => l.nextFree === free[0] || l.nextFree === free[1]), "the free links are chained");
        assert.notEqual(used.source, null);
        r.destroy();
        for (const l of [used, ...free])
            for (const k of Object.keys(l)) assert.ok(l[k] === null || typeof l[k] !== "object", k);
    });
});

describe("A14 the lookup of a handle whose disposal is running", () => {
    for (const [kind, make] of Object.entries(MAKE)) {
        it("a stale " + kind + ": observeObservers and runWithOwner each read its generation once", () => {   // regression pin
            const r = createRegistry(), h = make(r), gen = Object.getOwnPropertySymbols(h)[1];
            r.dispose(h);
            let reads = 0, owner = 0;
            const P = new Proxy(h, { get(o, k) { if (k === gen) reads++; return Reflect.get(o, k, o); } });
            assert.ok(caught(() => r.observeObservers(P, {})) instanceof TypeError);
            assert.equal(reads, 1);
            r.runWithOwner(P, () => { owner = r.getOwner(); });
            assert.equal(reads, 2);
            assert.equal(owner, undefined);
        });
    }
    it("an older handle of a slot whose next resident is being disposed is refused", () => {   // regression pin
        const r = createRegistry(), old = r.computed(() => 0);
        r.dispose(old);
        const h = r.effect(() => {});
        let err, owner = 0;
        r.runWithOwner(h, () => { r.onCleanup(() => {
            err = caught(() => r.observeObservers(old, {}));
            r.runWithOwner(old, () => { owner = r.getOwner(); });
        }); });
        r.dispose(h);
        assert.ok(err instanceof TypeError, String(err));
        assert.equal(owner, undefined);
    });
    // Disposes h; its cleanup mints the descriptor of the dying node and hands it to `during`.
    const mint = (r, h, during) => {
        let d;
        r.runWithOwner(h, () => { r.onCleanup(() => { r.runWithOwner(h, () => { d = r.getOwner(); }); during?.(d); }); });
        r.dispose(h);
        return d;
    };
    for (const kind of ["computed", "computedBox"]) {
        it(kind + ": a descriptor whose second generation read ends a cut teardown: observeObservers is a quiet no-op", () => {   // regression pin
            const r = createRegistry(), h = MAKE[kind](r), del = WeakMap.prototype.delete;
            r.observeObservers(h, {});   // its teardown deletes a WeakMap entry: the plant, as in A13, stands for a stack overflow
            let d, reads = 0;
            WeakMap.prototype.delete = () => { throw new RangeError("planted"); };
            try { caught(() => mint(r, h, (x) => { d = x; })); } finally { WeakMap.prototype.delete = del; }
            assert.equal(r.stats().activeNodes, 1);   // cut short
            const gen = Object.getOwnPropertySymbols(d)[1];
            const P = new Proxy(d, { get(o, k) { const v = Reflect.get(o, k, o); if (k === gen && ++reads === 2) r.dispose(h); return v; } });
            assert.equal(typeof r.observeObservers(P, {}), "function");
            assert.equal(reads, 2);
            assert.equal(r.stats().activeNodes, 0);
        });
        it(kind + ": a descriptor minted during the disposal is accepted then, not after it", () => {   // regression pin
            const r = createRegistry(), h = MAKE[kind](r);
            let off, owner = 0;
            const d = mint(r, h, (x) => { off = r.observeObservers(x, {}); });
            assert.equal(typeof off, "function");
            assert.ok(caught(() => r.observeObservers(d, {})) instanceof TypeError);
            r.runWithOwner(d, () => { owner = r.getOwner(); });
            assert.equal(owner, undefined);
        });
    }
});

describe("A15 rows of the engine review: order of the two identity reads, raw links, equals, slot order", () => {
    for (const [kind, mk, box] of [["signal", (r, v) => r.signal(v), (r) => r.signalBox(0)], ["computed", (r, v) => r.computed(() => v), (r) => r.computedBox(() => 0)]]) {
        it("R1 tracked box get on a callable " + kind + " whose hook re-points it at one of another generation is undefined", () => {
            const r = createRegistry(); r.dispose(mk(r, 0));
            const Z = mk(r, "z"), h = mk(r, 1), get = box(r).get; let got = "unread", fired = 0;
            r.observeObservers(h, { onConnect: () => { fired++; copySymbols(h, Z); } });
            r.effect(() => { got = get.call(h); });
            assert.equal(fired, 1);
            assert.equal(got, undefined);
        });
    }
    for (const [box, call] of [["signalBox", "signal"], ["computedBox", "computed"]])
        it("R1b tracked get on {..." + call + ", ..." + box + "} whose hook strips the box's pair is undefined", () => {
            const r = createRegistry(); r.dispose(make(r, call, 0));
            const X = make(r, box, "x"), o = { ...make(r, call, "s"), ...X }; let got = "unread", fired = 0;
            r.observeObservers(X, { onConnect: () => { fired++; for (const s of Object.getOwnPropertySymbols(X)) delete o[s]; } });
            r.effect(() => { got = X.get.call(o); });
            assert.equal(fired, 1);
            assert.equal(got, undefined);
        });
    for (const [kind, mk, peek] of [["signalBox", (r, v) => r.signalBox(v), (r) => r.signal(0).peek], ["computedBox", (r, v) => r.computedBox(() => v), (r) => r.computed(() => 0).peek]])
        it("R2 shared peek on a proxied " + kind + " recycled in its generation read is undefined", () => {
            const r = createRegistry(), h = mk(r, "v"), p = peek(r); let N;
            assert.equal(p.call(onGenRead(h, () => { r.dispose(h); N = mk(r, "resident"); })), undefined);
            assert.equal(N.get(), "resident");
        });
    it("R3 box peek on a proxied signal recycled in its generation read reads the slot's next resident", () => {
        const r = createRegistry(), h = r.signal("v"), X = r.signalBox(0);
        assert.equal(X.peek.call(onGenRead(h, () => { r.dispose(h); r.signal("resident"); })), "resident");
    });
    for (const kind of ["signal", "signalBox"]) it("R4 " + kind + " on a re-used slot holds no free-list link", () => {
        const r = createRegistry({ prealloc: "lazy" }), a = r.signal(0), b = r.signal(0);
        r.dispose(a); r.dispose(b);
        assert.equal(nodeAt(b).nextFree, nodeAt(a));
        assert.equal(nodeAt(r[kind](1)).nextFree, null);
    });
    it("R5 a computedBox uses its own equals", () => {
        const r = createRegistry(), s = r.signal(1), c = r.computedBox(() => s(), { equals: () => true }); let runs = 0;
        r.effect(() => { c.get(); runs++; });
        s.set(2); s.set(3);
        assert.equal(runs, 1);
    });
    for (const kind of ["signal", "signalBox"]) it("R6 " + kind + ": equals gets (old, new) at every call of a batch", () => {
        const r = createRegistry(), log = [], s = r[kind](1, { equals: (a, b) => { log.push([a, b]); return a === b; } });
        r.batch(() => { s.set(2); s.set(3); });
        assert.deepEqual(log, [[1, 2], [1, 2], [2, 3], [1, 3]]);
    });
    it("R7 reset() and snapshot() keep the slot order across segments", () => {
        const make = (f) => { const r = createRegistry({ prealloc: "lazy", onCapacityExceeded: "grow" }); for (let i = 0; i < 1024; i++) f(r, i); return r; };
        const slot = (i) => i - i % 256 + (i % 256 === 0 ? 0 : 256 - i % 256);   // a chunk's first node, then the last one down
        assert.deepEqual(make((r, i) => r.signal(i)).snapshot().nodes.map((n) => n.value), Array.from({ length: 1024 }, (_, i) => slot(i)));
        const log = []; make((r, i) => r.effect(() => { r.onCleanup(() => log.push(i)); })).reset();
        assert.deepEqual(log, Array.from({ length: 1024 }, (_, i) => slot(1023 - i)));
    });
    it("R8 a box set on the descriptor of a dying node leaves its parked state alone (differs from base)", () => {
        const r = createRegistry(), X = r.signalBox(0), s = r.signal(5), e = r.effect(() => { s(); }); let D;
        r.onGraphMutation((op) => { if (op === 2 && !D) { r.forEachSource(e, (d) => { D = d; }); X.set.call(D, 7); } });
        r.dispose(s);
        const t = r.stats();
        assert.deepEqual([D.kind, t.signals, t.computeds, t.effects, t.activeNodes], ["signal", 1, 0, 1, 2]);
    });
});

// Strict proxies and a recycle inside box set() behave as on base (sha 7e0b1378); the two "batched" rows differ from it:
// base also captures a node freed by the generation read, this engine captures signals only.
describe("A16 strict Proxy, a write to a re-used slot, a write to a signal being disposed", () => {
    // A Proxy that throws for every property its target does not have.
    const strict = (h) => new Proxy(h, { get(o, k) { if (!(k in o)) throw new Error("no such property"); return Reflect.get(o, k, o); } });
    for (const kind of ["signalBox", "computedBox"]) {
        // Each call returns what the same call on the box itself returns; `v` is the box's stored value (a computedBox
        // that was never read has none).
        const v = kind === "signalBox" ? 1 : undefined;
        const nodeKind = kind === "signalBox" ? "signal" : "computed";
        for (const [name, call] of [
            ["describe", (r, h, p, id) => { const d = r.describe(p); assert.deepEqual([d.id, d.kind, d.value], [id, nodeKind, v]); }],
            ["nodeId", (r, h, p, id) => { assert.equal(r.nodeId(p), id); }],
            ["hasObservers", (r, h, p) => {
                assert.equal(r.hasObservers(p), false);
                const e = r.effect(() => { h.get(); });
                assert.equal(r.hasObservers(p), true);
                r.dispose(e);
            }],
            ["observeObservers", (r, h, p) => {
                let on = 0;
                const off = r.observeObservers(p, { onConnect: () => on++ });
                assert.equal(typeof off, "function");
                const e = r.effect(() => { h.get(); });
                assert.equal(on, 1);
                r.dispose(e);
                off();
            }],
            ["runWithOwner", (r, h, p, id) => {   // a signal owns nothing: no owner is set for a signalBox
                let d = null;
                assert.equal(r.runWithOwner(p, () => { d = r.getOwner(); return "ran"; }), "ran");
                assert.deepEqual(d === undefined ? undefined : [d.id, d.kind], kind === "signalBox" ? undefined : [id, nodeKind]);
            }],
            ["ownerOf", (r, h, p) => {   // a signalBox has no owner; a computedBox made in an effect has one
                let k;
                const e = r.effect(() => { k = MAKE[kind](r); });
                assert.equal(r.ownerOf(p), undefined);
                assert.equal(r.ownerOf(strict(k))?.id, kind === "signalBox" ? undefined : r.nodeId(e));
                r.dispose(k);
                r.dispose(e);
            }],
            ["forEachObserver", (r, h, p) => {
                const e = r.effect(() => { h.get(); }), got = [];
                r.forEachObserver(p, (d) => got.push(d.id));
                assert.deepEqual(got, [r.nodeId(e)]);
                r.dispose(e);
            }],
            ["forEachOwned", (r, h, p) => {   // a signalBox owns nothing
                let kid;
                const k = r.computedBox(() => { kid = r.computed(() => 0); }), got = [];
                k.get();
                r.forEachOwned(p, (d) => got.push(d.id));
                r.forEachOwned(strict(k), (d) => got.push(d.id));
                assert.deepEqual(got, [r.nodeId(kid)]);
                r.dispose(k);
            }],
            ["forEachSource", (r, h, p) => {   // a signalBox has no source
                const s = r.signal(0), k = r.computedBox(() => s()), got = [];
                k.get();
                r.forEachSource(p, (d) => got.push(d.id));
                r.forEachSource(strict(k), (d) => got.push(d.id));
                assert.deepEqual(got, [r.nodeId(s)]);
                r.dispose(k);
                r.dispose(s);
            }],
            ["signal.peek", (r, h, p) => { h.get(); const s = r.signal(0); assert.equal(s.peek.call(p), 1); r.dispose(s); }],
        ]) {
            it(name + "() on a strict proxy of a " + kind + " works as on the box", () => {
                const r = createRegistry(), h = MAKE[kind](r);
                call(r, h, strict(h), r.nodeId(h));
                assert.equal(r.stats().activeNodes, 1);
                assert.equal(h.get(), 1);
                r.dispose(h);
                assert.equal(r.stats().activeNodes, 0);
            });
        }
        it("dispose() on a strict proxy of a " + kind + " disposes the box", () => {
            const r = createRegistry(), h = MAKE[kind](r);
            r.dispose(strict(h));
            assert.equal(r.stats().activeNodes, 0);
            assert.equal(h.get(), undefined);
            assert.equal(r.nodeId(h), undefined);
        });
        it("a strict proxy of a " + kind + " still reads", () => {
            const r = createRegistry(), h = MAKE[kind](r);
            assert.equal(h.get.call(strict(h)), 1);
            assert.equal(h.peek.call(strict(h)), 1);
        });
    }
    for (const kind of ["signal", "signalBox"]) {
        it("box set() on a proxied " + kind + " that would recycle the slot at the second generation read writes the slot's next resident", () => {
            const r = createRegistry(), h = r[kind]("v"), X = r.signalBox(0), gen = Object.getOwnPropertySymbols(h)[1];
            let N, n = 0;
            const P = new Proxy(h, { get(o, k) { const v = Reflect.get(o, k, o); if (k === gen && ++n === 2) { r.dispose(h); N = r.signal("resident"); } return v; } });
            X.set.call(P, "W");
            assert.equal(n, 2);
            assert.equal(N(), "W");
            assert.equal(h.peek(), undefined);
        });
    }
    for (const kind of ["signal", "signalBox"]) {
        it("a batched box set() on a proxied " + kind + " freed by its generation read leaves the next resident's batch alone (differs from base)", () => {
            const r = createRegistry(), h = r[kind](1), X = r.signalBox(0);
            let runs = 0, armed = false;
            r.batch(() => {
                X.set.call(onGenRead(h, () => { armed = true; r.dispose(h); }), "g");
                const N = r.signal("a");
                r.effect(() => { N(); runs++; });
                N.set("b"); N.set("a");
            });
            assert.equal(armed, true);
            assert.equal(runs, 1);   // base: 2
        });
    }
});

describe("A17 values taken before user code runs, and refills cut half way", () => {
    const other = { signal: "signalBox", signalBox: "signal", computed: "computedBox", computedBox: "computed" };
    const kinds = Object.keys(other);
    for (const kind of kinds) it("R9 describe() of a " + kind + " whose value recycles the slot while it is described: a stale descriptor of its own form", () => {
        const r = createRegistry(); let h, N, armed = false;
        const v = new Proxy({}, { getPrototypeOf() { if (armed) { armed = false; r.dispose(h); N = make(r, other[kind], "resident"); } return Object.prototype; } });
        h = make(r, kind, v); h.peek(); const id = r.nodeId(h); armed = true;
        const d = r.describe(h);
        assert.equal(armed, false);
        assert.equal(d.id, id);
        assert.equal(d.value, v);
        assert.deepEqual(Object.getOwnPropertySymbols(d), Object.getOwnPropertySymbols(h));
        assert.equal(r.nodeId(d), undefined);
        r.dispose(d);
        assert.equal(N.peek(), "resident");
    });
    for (const kind of kinds) it("R10 " + kind + "(): an equals getter that creates a node gets a slot of its own", () => {
        const r = createRegistry(); let inner;
        const h = make(r, kind, "outer", { get equals() { inner ??= r.signal("inner"); return Object.is; } });
        assert.equal(h.peek(), "outer");
        assert.equal(inner(), "inner");
        assert.equal(r.stats().activeNodes, 2);
    });
    // Stands for a stack overflow in the node or link constructor: a setter on Object.prototype that throws at the n-th write of `field`.
    const planted = (field, nth, f) => {
        let n = 0;
        Object.defineProperty(Object.prototype, field, { configurable: true, set(v) {
            if (++n === nth) throw new RangeError("planted");
            Object.defineProperty(this, field, { value: v, writable: true, enumerable: true, configurable: true });
        } });
        try { return caught(f); } finally { delete Object.prototype[field]; }
    };
    for (const nth of [1, 2, 100, 256]) it("R11 a node refill cut at node " + nth + " costs no slot and lists none twice" + (nth > 1 ? " (differs from base: slots are lost)" : ""), () => {
        const r = createRegistry({ maxNodes: 300, prealloc: "lazy", onCapacityExceeded: "throw" });
        assert.equal(planted("nextMark", nth, () => r.signal(0))?.message, "planted");
        for (let round = 0; round < 2; round++) {
            const hs = [];
            for (let i = 0; i < 300; i++) hs.push(r.effect(() => {}));
            capacity(caught(() => r.signal(0)), "nodes", 300);
            assert.equal(new Set(hs.map((h) => r.nodeId(h))).size, 300);
            assert.equal(r.snapshot().nodes.length, 300);
            r.reset();
            assert.equal(r.stats().activeNodes, 0);
        }
    });
    for (const nth of [1, 2, 5]) it("R12 a link refill cut at link " + nth + " costs no link" + (nth > 1 ? " (differs from base: links are lost)" : ""), () => {
        const r = createRegistry({ maxNodes: 20, maxLinks: 5, prealloc: "lazy", onCapacityExceeded: "throw" }), s = [0, 1, 2, 3, 4, 5].map((i) => r.signal(i));
        assert.equal(planted("source", nth, () => r.effect(() => { s[0](); }))?.message, "planted");
        assert.equal(r.stats().activeLinks, 0);
        r.effect(() => { for (let i = 0; i < 5; i++) s[i](); });
        assert.equal(r.stats().activeLinks, 5);
        capacity(caught(() => r.effect(() => { s[5](); })), "links", 5);
    });
    for (const [name, on, call] of [
        ["nodeId()", kinds, (r, p) => r.nodeId(p)],
        ["describe()", kinds, (r, p) => r.describe(p)],
        ["dispose()", kinds, (r, p) => r.dispose(p)],
        ["its own peek()", ["signal", "computed"], (r, p, h) => h.peek.call(p)],
        ["its own update()", ["signal"], (r, p, h) => h.update.call(p, () => "W")],
    ]) {
        for (const kind of on) it("R13 " + name + " on a proxied " + kind + " recycled in its generation read: undefined, the resident untouched", () => {
            const r = createRegistry(), h = make(r, kind, "v"); let N; h.peek();
            assert.equal(call(r, onGenRead(h, () => { r.dispose(h); N = make(r, kind, "resident"); }), h), undefined);
            assert.notEqual(r.nodeId(N), undefined);
            assert.equal(N.peek(), "resident");
        });
    }
    for (const [box, call] of [["signalBox", "signal"], ["computedBox", "computed"]])
        it("R15 tracked get on {..." + call + ", ..." + box + "} whose hook recycles the box and strips its pair: undefined, not the resident", () => {
            const r = createRegistry(); r.dispose(r.signal(0));
            const S = make(r, call, "s"), X = make(r, box, "x"), o = { ...S, ...X }; let N, got = "unread";
            r.observeObservers(X, { onConnect: () => { r.dispose(X); N = make(r, box, "resident"); N.peek(); for (const s of Object.getOwnPropertySymbols(X)) delete o[s]; } });
            r.effect(() => { got = X.get.call(o); });
            assert.equal(N?.peek(), "resident");
            assert.equal(got, undefined);
        });
    for (const kind of ["signal", "signalBox"]) it("R16 update() on a " + kind + " whose fn recycles the slot writes nothing", () => {
        const r = createRegistry(), h = r[kind]("v"); let N;
        h.update(() => { r.dispose(h); N = r[kind]("resident"); return "W"; });
        assert.equal(N.peek(), "resident");
    });
    it("R16 update() on a proxied signal recycled in its generation read does not call fn", () => {
        const r = createRegistry(), s = r.signal("v"); let N, calls = 0;
        s.update.call(onGenRead(s, () => { r.dispose(s); N = r.signal("resident"); }), () => { calls++; return "W"; });
        assert.equal(calls, 0);
        assert.equal(N(), "resident");
    });
    it("R17 a computed on a slot written after its disposal starts without a value; ids are distinct", () => {
        const r = createRegistry(), X = r.signalBox(0), h = r.signalBox(1);
        X.set.call(onGenRead(h, () => { r.dispose(h); }), "left");
        assert.equal(nodeAt(h).value, "left");
        const cs = [r.computed(() => 1), r.computed(() => 2), r.computedBox(() => 3), r.computedBox(() => 4), r.signal(5)];
        assert.equal(nodeAt(cs[0]), nodeAt(h), "the same slot");
        for (const c of cs.slice(0, 4)) assert.equal(r.describe(c).value, undefined);
        assert.equal(new Set(cs.map((c) => r.nodeId(c))).size, 5);
    });
    it("R19 a new segment that could not be listed is not used: reset() reaches every node (base has no segments)", () => {
        const r = createRegistry({ prealloc: "lazy" }), push = Array.prototype.push; let n = 0, e;
        Array.prototype.push = function (...a) { if (a.length === 1 && Array.isArray(a[0]) && a[0].length === 256 && n++ === 0) throw new RangeError("planted"); return push.apply(this, a); };
        try { e = caught(() => r.signal(0)); } finally { Array.prototype.push = push; }
        assert.equal(e?.message, "planted");
        const h = r.signal(1);
        assert.equal(r.snapshot().nodes.length, 1);
        r.reset();
        assert.equal(h(), undefined);
        assert.equal(r.stats().activeNodes, 0);
    });
    for (const kind of ["signal", "signalBox"]) it("R20 a new " + kind + " on a re-used slot carries the current clock", () => {
        const r = createRegistry(), s = r.signal(0); r.dispose(r[kind](0)); s.set(1); s.set(2);
        const h = r[kind](0), snap = r.snapshot();
        assert.equal(snap.nodes.find((n) => n.id === r.nodeId(h)).version, snap.gv);
    });
});
