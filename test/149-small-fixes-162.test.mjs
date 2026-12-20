// 1.6.2 small fixes S1..S8 (LEDGER #49, #50, #53, #80 L-21 / L-22 / L-24 / L-37 / L-38, #94, KNOWN-BUGS 4.2), the flat error list of a
// disposal (ruling R-10), NB-1 (a first run's overflow is not kept cached), and all of them combined with the disposal of 1.6.2.
// Every describe fails with its fix reverted. Values seen on the engine before the fixes (4f6a61f2) are in the comments.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRegistry, restore } from "../Signal.js";

const caught = (f) => { try { f(); } catch (e) { return e; } return null; };

describe("S1 a stack overflow in a computed's cleanup error path leaves no stuck computed", () => {
    it("sweep of 60 stack depths (--jitless child): nobody reads 'Circular dependency', the next write is seen", () => {
        const p = spawnSync(process.execPath, ["--jitless", fileURLToPath(new URL("./fixtures/small-fixes/s1-sweep.mjs", import.meta.url)),
            fileURLToPath(new URL("../Signal.js", import.meta.url)), "60"], { encoding: "utf8", timeout: 60000, killSignal: "SIGKILL" });
        assert.equal(p.status, 0, p.stderr);
        const o = JSON.parse(p.stdout);
        assert.equal(o.done, true);
        assert.ok(o.overflowed >= 40, "the sweep must overflow: " + o.overflowed);   // floor: else the row proves nothing
        assert.deepEqual(o.stuck, []);
        assert.deepEqual(o.wrong, []);
    });
    it("no overflow: the cleanup's error is cached as an error and leaves at the next write", () => {
        const r = createRegistry(), s = r.signal(0); let bad = true;
        const c = r.computed(() => { r.onCleanup(() => { if (bad) throw new Error("c"); }); return s(); });
        c(); s.set(1);
        assert.equal(caught(c).message, "c");
        assert.equal(caught(c).message, "c");
        bad = false; s.set(2);
        assert.equal(c(), 2);
    });
});

describe("S2 forEach*: the callback may dispose or create anything", () => {
    // three visited nodes k0 k1 k2, in visiting order
    const setup = (api) => {
        const r = createRegistry();
        for (const q of [r.signal(0), r.signal(0)]) r.dispose(q);   // two used slots: the nodes below do not all have the same gen
        const s = r.signal(0);
        let h, kids;
        if (api === "forEachObserver") { h = s; kids = [0, 1, 2].map(() => r.effect(() => { s(); })); }
        else if (api === "forEachSource") { kids = [0, 1, 2].map((i) => r.computed(() => i)); h = r.effect(() => { for (const k of kids) k(); }); }
        else { h = r.effect(() => { kids = [0, 1, 2].map(() => r.effect(() => { s(); })); }); kids.reverse(); }
        const name = new Map(kids.map((k, i) => [r.nodeId(k), "k" + i]));
        const walk = (cb) => { const seen = []; r[api](h, (d) => { seen.push(name.get(d.id) ?? "stranger"); if (seen.length === 1) cb(); }); return seen; };
        return { r, s, h, kids, walk };
    };
    for (const api of ["forEachObserver", "forEachSource", "forEachOwned"]) {
        it(api + ": no disposal visits all three", () => { const w = setup(api); assert.deepEqual(w.walk(() => {}), ["k0", "k1", "k2"]); });
        it(api + ": disposing the next node skips it and goes on", () => { const w = setup(api); assert.deepEqual(w.walk(() => w.r.dispose(w.kids[1])), ["k0", "k2"]); });
        it(api + ": a new node on the freed slot and link is not visited", () => {
            const w = setup(api);
            assert.deepEqual(w.walk(() => { w.r.dispose(w.kids[1]); const t = w.r.signal(1); w.r.effect(() => { t(); w.s(); }); }), ["k0", "k2"]);
        });
        it(api + ": disposing all three ends the walk", () => { const w = setup(api); assert.deepEqual(w.walk(() => w.kids.forEach((k) => w.r.dispose(k))), ["k0"]); });
    }
    it("disposing the walked signal: its observers are still alive and still visited; a walked owner takes its children along", () => {
        let w = setup("forEachObserver"); assert.deepEqual(w.walk(() => w.r.dispose(w.h)), ["k0", "k1", "k2"]);
        w = setup("forEachSource"); assert.deepEqual(w.walk(() => w.r.dispose(w.h)), ["k0", "k1", "k2"]);
        w = setup("forEachOwned"); assert.deepEqual(w.walk(() => w.r.dispose(w.h)), ["k0"]);
    });
    it("a callback that subscribes does not extend its own walk", () => {
        const r = createRegistry(), s = r.signal(0);
        r.effect(() => { s(); }); r.effect(() => { s(); });
        let n = 0;
        r.forEachObserver(s, () => { if (++n < 50) r.effect(() => { s(); }); });
        assert.equal(n, 2);
    });
    it("a descriptor carries the value at its visit, not at the start of the walk", () => {
        const r = createRegistry(), a = r.signal(1), b = r.signal(1), e = r.effect(() => { a(); b(); }, { scheduler: (f) => f() });
        const v = [];
        r.forEachSource(e, (d) => { v.push(d.value); r.batch(() => { b.set(2); }); });
        assert.deepEqual(v, [1, 2]);
    });
});

describe("S3 equals disposes the signal being set; a new node takes the slot", () => {
    for (const kind of ["signal", "signalBox"]) for (const when of ["plain", "batch, first equals", "batch, undo equals says same", "batch, undo equals says different"]) {
        const run = (make) => {
            const r = createRegistry();
            let arm = 0, made = null;
            const s = r[kind](0, { equals: (x, y) => { if (arm !== 0 && --arm === 0) { r.dispose(s); made = make(r); } return x === y; } });
            if (when === "plain") { arm = 1; s.set(99); }
            else r.batch(() => {
                if (when === "batch, first equals") { arm = 1; s.set(99); }
                else { s.set(1); arm = 2; s.set(when.endsWith("same") ? 0 : 5); }
            });
            assert.notEqual(made, null, "equals ran armed");
            return { r, made };
        };
        it(kind + ", " + when + ": the new signal keeps its value and its reader runs once", () => {
            const log = [];
            const { made } = run((r) => { const z = r.signal(7); r.effect(() => { log.push(z()); }); return z; });
            assert.equal(made.peek(), 7);
            assert.deepEqual(log, [7]);
            made.set(8);
            assert.deepEqual(log, [7, 8]);
        });
        it(kind + ", " + when + ": a new effect on the slot holds no foreign value", () => {
            const { r, made } = run((r) => r.effect(() => {}));
            assert.equal(r.describe(made).value, undefined);
        });
    }
    for (const kind of ["signal", "signalBox"]) it(kind + ", undo in a batch: the new node's version is not written (its snapshot restores)", () => {
        const r = createRegistry(); let arm = 0, z = null;
        const s = r[kind](0, { equals: (x, y) => { if (arm !== 0 && --arm === 0) { r.dispose(s); z = r.computed(() => 7); z(); } return x === y; } });
        r.batch(() => { s.set(1); arm = 2; s.set(0); });
        const id = r.nodeId(z), n = r.snapshot().nodes.find((q) => q.id === id);
        assert.notEqual(n.version, 0);
        restore(r.snapshot(), { fnsById: { [id]: () => 7 } });
    });
    it("an equals that does not dispose: value path unchanged (accept, reject, undo in a batch)", () => {
        for (const kind of ["signal", "signalBox"]) {
            const r = createRegistry(), s = r[kind](0, { equals: (x, y) => x === y }), rd = kind === "signal" ? s : () => s.get(), log = [];
            r.effect(() => { log.push(rd()); });
            s.set(0); s.set(1); r.batch(() => { s.set(5); s.set(1); }); r.batch(() => { s.set(5); s.set(6); });
            assert.deepEqual(log, [0, 1, 6]);
        }
    });
});

describe("S4 an op-1 listener disposes the owner of the node being created", () => {
    for (const kind of ["computed", "computedBox", "effect", "scheduled effect"]) for (const fresh of [0, 1, 2]) it(kind + ", then " + fresh + " new signal(s)", () => {
        const r = createRegistry(), src = r.signal(0);
        let owner, armed = false, made, body = 0;
        const z = [];
        r.onGraphMutation((op) => { if (op === 1 && armed) { armed = false; r.dispose(owner); for (let i = 0; i < fresh; i++) z.push(r.signal(5 + i)); } });
        const fn = () => { src(); body++; return 9; };
        r.effect(() => {
            owner = r.getOwner(); armed = true;
            made = kind === "effect" ? r.effect(fn) : kind === "scheduled effect" ? r.effect(fn, { scheduler: (t) => t() }) : r[kind](fn);
        });
        if (kind === "computed") assert.equal(made(), undefined);
        if (kind === "computedBox") assert.equal(made.get(), undefined);
        src.set(1);
        r.dispose(made);
        assert.equal(body, 0, "a node that was disposed at birth never runs");
        assert.equal(r.nodeId(made), undefined);
        assert.deepEqual(z.map((q) => q.peek()), [5, 6].slice(0, fresh), "the signals on the freed slots are untouched");
        const t = r.stats();
        assert.deepEqual([t.signals, t.computeds, t.effects, t.activeNodes, t.activeLinks], [1 + fresh, 0, 0, 1 + fresh, 0]);
    });
    for (const kind of ["signal", "computed", "signalBox", "computedBox", "effect"]) it(kind + ": op 1 sees the finished node; a listener that throws leaves the counts right", () => {
        const r = createRegistry(); let d = null;
        const off = r.onGraphMutation((op) => { if (op === 1) { const t = r.stats(); d = [t.signals, t.computeds, t.effects]; throw new Error("MINE"); } });
        const want = [+kind.startsWith("signal"), +kind.startsWith("computed"), +(kind === "effect")];
        assert.equal(caught(() => r[kind](kind.startsWith("signal") ? 0 : () => 1)).message, "MINE");
        off();
        assert.deepEqual(d, want);
        const q = r.stats();
        assert.deepEqual([q.signals, q.computeds, q.effects, q.activeNodes], [...want, 1], "the node stays alive");
        r.reset();
        const t = r.stats();
        assert.deepEqual([t.signals, t.computeds, t.effects, t.activeNodes], [0, 0, 0, 0]);
    });
    for (const kind of ["computed", "computedBox", "effect"]) it(kind + ": a new computed on the freed slot keeps its own body", () => {
        const r = createRegistry(); let owner, armed = false; const z = [];
        r.onGraphMutation((op) => { if (op === 1 && armed) { armed = false; r.dispose(owner); z.push(r.computed(() => 50), r.computed(() => 51)); } });
        r.effect(() => { owner = r.getOwner(); armed = true; r[kind](() => 9); });
        assert.deepEqual(z.map((q) => q()), [50, 51]);
    });
    it("op 1 still comes once per node, with its id and flags, before op 5 / op 3 of an effect's first run", () => {
        const r = createRegistry(), log = [];
        r.onGraphMutation((op, a, b) => { log.push(op === 1 ? "1:" + a + ":" + b : String(op)); });
        const s = r.signal(0), c = r.computed(() => 1), b = r.signalBox(0), d = r.computedBox(() => 1), e = r.effect(() => { s(); });
        const id = (h) => r.nodeId(h);
        assert.deepEqual(log, ["1:" + id(s) + ":32", "1:" + id(c) + ":1", "1:" + id(b) + ":160", "1:" + id(d) + ":129", "1:" + id(e) + ":2", "5", "3"]);
    });
});

describe("S5 onCleanup checks its argument", () => {
    const is = (e) => { assert.ok(e instanceof TypeError); assert.equal(e.message, "[lite-signal] onCleanup: fn must be a function"); };
    for (const [l, v] of [["5", 5], ["null", null], ["undefined", undefined], ["a string", "ab"], ["an array", [() => {}]], ["an object", {}]])
        it(l + " throws at the call", () => { const r = createRegistry(); is(caught(() => r.effect(() => { r.onCleanup(v); }))); is(caught(() => r.onCleanup(v))); });
    it("cleanups registered before the bad call still run", () => {
        const r = createRegistry(); let n = 0;
        is(caught(() => r.effect(() => { r.onCleanup(() => { n++; }); r.onCleanup(5); })));
        assert.equal(n, 1);
        assert.equal(r.stats().effects, 0);
    });
});

describe("S6 a computed's get / peek called on a signal", () => {
    for (const [from, m] of [["computedBox", "get"], ["computedBox", "peek"], ["computed", "peek"]]) for (const to of ["signalBox", "signal"]) it(from + "." + m + " on a " + to + ": TypeError, nothing written", () => {
        const r = createRegistry(), c = r[from](() => 2), b = r[to](1);
        const e = caught(() => c[m].call(b));
        assert.ok(e instanceof TypeError);
        assert.equal(e.message, "[lite-signal] get / peek: receiver is not a computed");
        assert.equal(b.peek(), 1);
        b.set(5);
        assert.equal(b.peek(), 5);
        assert.equal(r.stats().activeNodes, 2);
    });
    it("on an effect with a pending write: TypeError, neither its cleanup nor its body runs", () => {
        const r = createRegistry(), s = r.signal(0), c = r.computedBox(() => 2); let runs = 0, cleans = 0, e = null;
        const f = r.effect(() => { s(); runs++; r.onCleanup(() => { cleans++; }); });
        r.batch(() => { s.set(1); e = caught(() => c.peek.call(f)); assert.deepEqual([runs, cleans], [1, 0]); });
        assert.equal(e?.message, "[lite-signal] get / peek: receiver is not a computed");
        assert.deepEqual([runs, cleans], [2, 1]);
    });
    it("a real cycle still says so", () => {
        const r = createRegistry(); let a; const b = r.computed(() => a()); a = r.computed(() => b());
        assert.match(caught(() => a()).message, /^CycleError: Circular dependency detected/);
    });
});

describe("S7 an op-5 listener disposes the effect about to run", () => {
    for (const kind of ["plain", "batch", "scheduled"]) it(kind + ": set() does not throw, the body does not run, the next effect does", () => {
        const r = createRegistry(), s = r.signal(0);
        let runs = 0, other = 0, armed = false;
        r.onGraphMutation((op) => { if (op === 5 && armed) { armed = false; r.dispose(e); } });
        const e = r.effect(() => { s(); runs++; }, kind === "scheduled" ? { scheduler: (f) => f() } : undefined);
        r.effect(() => { s(); other++; });
        armed = true;
        assert.equal(caught(() => { if (kind === "batch") r.batch(() => s.set(1)); else s.set(1); }), null);
        assert.equal(armed, false);
        s.set(2);
        assert.deepEqual([runs, other, r.stats().effects, r.stats().activeLinks], [1, 3, 1, 1]);
    });
    it("first run: effect() does not throw", () => {
        const r = createRegistry(); let runs = 0, armed = false, owner;
        r.onGraphMutation((op) => { if (op === 5 && armed) { armed = false; r.dispose(owner); } });
        r.effect(() => { owner = r.getOwner(); armed = true; r.effect(() => { runs++; }); });
        assert.deepEqual([runs, armed, r.stats().effects], [0, false, 0]);
    });
    it("the freed slot carries no body: a later node on it behaves", () => {
        const r = createRegistry({ maxNodes: 8 }), s = r.signal(0); let armed = false;
        r.onGraphMutation((op) => { if (op === 5 && armed) { armed = false; r.dispose(e); } });
        const e = r.effect(() => { s(); });
        armed = true; s.set(1);
        const late = [1, 2, 3, 4, 5, 6, 7].map((v) => r.computed(() => v));
        assert.deepEqual(late.map((c) => c()), [1, 2, 3, 4, 5, 6, 7]);
    });
    it("a listener that disposes and then throws: its own error comes out", () => {
        const r = createRegistry(), s = r.signal(0); let armed = false;
        r.onGraphMutation((op) => { if (op === 5 && armed) { armed = false; r.dispose(e); throw new Error("MINE"); } });
        const e = r.effect(() => { s(); });
        armed = true;
        assert.equal(caught(() => s.set(1)).message, "MINE");
    });
});

describe("S8 snapshot() inside a body that disposed its own node", () => {
    const refused = (e) => assert.equal(e?.message, "[lite-signal] snapshot: graph not settled (flush/batch/track in progress)");
    it("computed, computed under untrack, effect, createScope: refused, as reset() is", () => {
        for (const kind of ["computed", "untrack", "effect", "scope"]) {
            const r = createRegistry(), s = r.signal(0);
            let got = null, again = null;
            const snap = () => { got = caught(() => r.snapshot()); again = caught(() => r.reset()); };
            if (kind === "scope") r.createScope(() => { r.dispose(r.getOwner()); snap(); });
            else if (kind === "effect") r.effect(() => { r.dispose(r.getOwner()); snap(); });
            else { const c = r.computed(() => { s(); r.dispose(c); if (kind === "untrack") r.untrack(snap); else snap(); return 1; }); c(); }
            refused(got);
            assert.match(again.message, /^\[lite-signal\] reset: graph not settled/);
            assert.equal(r.snapshot().nodes.length, r.stats().activeNodes, "works again once the body returned");
        }
    });
    it("in a listener inside an untracked body the reason stays 'listener running'", () => {
        const r = createRegistry(); let got = null;
        r.onGraphMutation((op) => { if (op === 1 && got === null) got = caught(() => r.snapshot()); });
        r.runWithOwner(null, () => {}); const s = r.computed(() => r.untrack(() => { r.signal(0); return 1; })); got = null; s();
        assert.equal(got.message, "[lite-signal] snapshot: graph not settled (onGraphMutation listener running)");
    });
});

// An error as text: AGG[...] for an AggregateError, +cause when it carries one.
const text = (e) => e instanceof AggregateError ? "AGG[" + e.errors.map(text).join(",") + "]" + (e.cause === undefined ? "" : "+cause") : e instanceof RangeError ? "OF" : String(e?.message ?? e);
const outcome = (f) => { let v; try { v = f(); } catch (e) { return "THROW " + text(e); } return typeof v === "number" ? v : "ok"; };
const thrower = (m) => () => { throw new Error(m); };
const overflow = () => { const deep = () => deep() + 1; return deep(); };
const counts = (r) => { const t = r.stats(); return [t.signals, t.computeds, t.effects, t.activeNodes, t.activeLinks]; };

describe("R-10 a disposal throws one flat list, in throw order, also for several onDisconnect listeners of one source", () => {
    // one source `a`, its only reader is disposed; `n` onDisconnect listeners throw d1, d2, ...; c = the reader's cleanup throws; op4 = an op-4 listener throws
    const run = (how, { n = 2, c = true, op4 = false } = {}) => {
        const r = createRegistry(), a = r.signal(0), k = r.signal(0); let h;
        const body = () => { a(); if (c) r.onCleanup(thrower("c")); };
        if (how === "re-run") r.effect(() => { if (k() === 0) r.effect(body); }); else h = r.effect(body);
        for (let i = 1; i <= n; i++) r.observeObservers(a, { onDisconnect: thrower("d" + i) });
        if (op4) r.onGraphMutation((op) => { if (op === 4) throw new Error("op4"); });
        return outcome(() => { if (how === "reset") r.reset(); else if (how === "re-run") k.set(1); else r.dispose(h); });
    };
    for (const how of ["dispose", "reset", "re-run"]) it(how + ": cleanup c, then d1 and d2 (before: AGG[c,AGG[d1,d2]])", () => { assert.equal(run(how), "THROW AGG[c,d1,d2]"); });
    it("three listeners, no cleanup error", () => { assert.equal(run("dispose", { n: 3, c: false }), "THROW AGG[d1,d2,d3]"); });
    it("one error stays the error itself", () => {
        assert.equal(run("dispose", { n: 1, c: false }), "THROW d1");
        assert.equal(run("dispose", { n: 0, c: false, op4: true }), "THROW op4");
    });
    it("LEDGER #46 stays: on one edge the onDisconnect errors replace the op-4 listener's, else that one is kept", () => {
        assert.equal(run("dispose", { op4: true }), "THROW AGG[c,d1,d2]");
        assert.equal(run("dispose", { n: 1, c: false, op4: true }), "THROW d1");
        assert.equal(run("dispose", { n: 0, op4: true }), "THROW AGG[c,op4]");
    });
    it("two edges: each edge's errors follow the one before", () => {
        const r = createRegistry(), a = r.signal(0), b = r.signal(0), h = r.effect(() => { a(); b(); });
        for (const [s, n] of [[a, "a"], [b, "b"]]) for (const i of [1, 2]) r.observeObservers(s, { onDisconnect: thrower(n + i) });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[a1,a2,b1,b2]");
    });
    it("an op-4 listener that throws on the second edge only is kept after the first edge's errors", () => {
        const r = createRegistry(), a = r.signal(0), b = r.signal(0), h = r.effect(() => { a(); b(); });
        for (const i of [1, 2]) r.observeObservers(a, { onDisconnect: thrower("a" + i) });
        const ib = r.nodeId(b); r.onGraphMutation((op, src) => { if (op === 4 && src === ib) throw new Error("op4"); });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[a1,a2,op4]");
    });
    it("an AggregateError thrown by one callback stays one entry", () => {
        const r = createRegistry(), a = r.signal(0), h = r.effect(() => { a(); r.onCleanup(thrower("c")); });
        r.observeObservers(a, { onDisconnect() { throw new AggregateError([new Error("x"), new Error("y")]); } });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[c,AGG[x,y]]");
    });
    it("thrown undefined counts as an error", () => {
        const r = createRegistry(), a = r.signal(0), h = r.effect(() => { a(); });
        for (let i = 0; i < 2; i++) r.observeObservers(a, { onDisconnect() { throw undefined; } });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[undefined,undefined]");
        const q = createRegistry(), b = q.signal(0), g = q.effect(() => { b(); });
        q.onGraphMutation((op) => { if (op === 4) throw undefined; });
        assert.equal(outcome(() => q.dispose(g)), "THROW undefined");
    });
    it("a plain disconnect, outside a disposal, throws as before: one error itself, several as an AggregateError of that edge", () => {
        for (const n of [1, 2]) {
            const r = createRegistry(), a = r.signal(0), k = r.signal(0);
            r.effect(() => { if (k() === 0) a(); });
            for (let i = 1; i <= n; i++) r.observeObservers(a, { onDisconnect: thrower("d" + i) });
            const e = caught(() => k.set(1));
            assert.equal(text(e), n === 1 ? "d1" : "AGG[d1,d2]");
            if (n === 2) assert.equal(e.message, "observeObservers: onDisconnect callbacks threw");
        }
    });
    it("a listener that disposes an owner whose cleanup throws: in place; one that disposes the source ends that source's listeners", () => {
        let r = createRegistry(), a = r.signal(0), h = r.effect(() => { a(); r.onCleanup(thrower("c")); });
        const o = r.effect(() => { r.onCleanup(thrower("k")); });
        r.observeObservers(a, { onDisconnect() { r.dispose(o); } });
        r.observeObservers(a, { onDisconnect: thrower("d2") });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[c,k,d2]");
        assert.deepEqual(counts(r), [1, 0, 0, 1, 0]);
        r = createRegistry(); a = r.signal(0); h = r.effect(() => { a(); r.onCleanup(thrower("c")); });
        r.observeObservers(a, { onDisconnect() { r.dispose(a); throw new Error("d1"); } });
        r.observeObservers(a, { onDisconnect: thrower("d2") });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[c,d1]");
        assert.deepEqual(counts(r), [0, 0, 0, 0, 0]);
    });
    it("a listener that subscribes again: the later listener waits for the next disconnect", () => {
        const r = createRegistry(), a = r.signal(0); let f = null, n = 0;
        const h = r.effect(() => { a(); r.onCleanup(thrower("c")); });
        r.observeObservers(a, { onDisconnect() { if (f === null) { f = r.effect(() => { a(); }); throw new Error("d1"); } } });
        r.observeObservers(a, { onDisconnect() { n++; } });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[c,d1]");
        assert.equal(n, 0);
        r.dispose(f);
        assert.equal(n, 1);
    });
    it("each disposal is one disconnect: connect and disconnect alternate", () => {
        const r = createRegistry(), a = r.signal(0), log = [];
        r.observeObservers(a, { onConnect() { log.push("on"); }, onDisconnect() { log.push("off"); } });
        for (let i = 0; i < 2; i++) r.dispose(r.effect(() => { a(); }));
        assert.deepEqual(log, ["on", "off", "on", "off"]);
    });
    it("a disposal inside a body: the listener's reads are not the body's, the body's later reads still are", () => {
        const r = createRegistry(), a = r.signal(0), b = r.signal(0), k = r.signal(0); let runs = 0;
        const inner = r.effect(() => { a(); });
        r.observeObservers(a, { onDisconnect() { b(); } });
        r.effect(() => { if (++runs === 1) r.dispose(inner); k(); });
        b.set(1);
        assert.equal(runs, 1);
        k.set(1);
        assert.equal(runs, 2);
    });
    it("the stack overflow of a second listener is the list's cause (before: hidden in the inner AggregateError)", () => {
        const r = createRegistry(), a = r.signal(0), h = r.effect(() => { a(); r.onCleanup(thrower("c")); });
        r.observeObservers(a, { onDisconnect: thrower("d1") });
        r.observeObservers(a, { onDisconnect: overflow });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[c,d1,OF]+cause");
    });
});

describe("NB-1 a computed whose first run collected a stack overflow throws it once and computes again", () => {
    // cleanups attached to a never-run computed (runWithOwner) throw `errs`; the body reads s and may throw
    const world = (errs, body = () => 0) => {
        const r = createRegistry(), s = r.signal(0), w = { r, s, runs: 0 };
        w.c = r.computed(() => { w.runs++; return s() + 7 + body(w.runs); });
        r.runWithOwner(w.c, () => { for (const f of errs.slice().reverse()) r.effect(() => { r.onCleanup(f); }); });
        return w;
    };
    it("cleanups throw a and an overflow: [a, overflow] with the overflow as cause, then the value (before: the same error for ever)", () => {
        const w = world([thrower("a"), overflow]), e = caught(() => w.c());
        assert.equal(text(e), "AGG[a,OF]+cause");
        assert.equal(e.message, "cleanups threw before the body could run");
        assert.equal(e.cause, e.errors[1]);
        assert.deepEqual([outcome(w.c), outcome(w.c), w.runs], [7, 7, 2]);
    });
    it("the overflow comes from the body: the same", () => {
        const w = world([thrower("a")], (n) => n === 1 ? overflow() : 0);
        assert.deepEqual([outcome(w.c), outcome(w.c), w.runs], ["THROW AGG[a,OF]+cause", 7, 2]);
    });
    it("ordinary errors stay cached until a source changes", () => {
        const w = world([thrower("a"), thrower("b")]);
        assert.deepEqual([outcome(w.c), outcome(w.c), w.runs], ["THROW AGG[a,b]", "THROW AGG[a,b]", 1]);
        w.s.set(1);
        assert.deepEqual([outcome(w.c), w.runs], [8, 2]);
    });
    it("an effect's first run throws the same list", () => {
        const r = createRegistry(); let later, body = 0;
        const e = r.effect(() => { body++; }, { scheduler: (f) => { later = f; } });
        r.runWithOwner(e, () => { r.effect(() => { r.onCleanup(overflow); }); r.effect(() => { r.onCleanup(thrower("a")); }); });
        assert.equal(outcome(() => later()), "THROW AGG[a,OF]+cause");
        assert.equal(body, 1);
    });
    // Looking for the overflow reads a property of each error, so a getter on a user's error runs here.
    const withGetter = (m, f) => () => { const e = new Error(m); let n = 0; Object.defineProperty(e, "constructor", { get() { if (n++ === 0) f(); return Error; } }); throw e; };
    it("a getter that disposes the computed: the slot's new node is not written", () => {
        let x = null;
        const w = world([withGetter("g", () => { w.r.dispose(w.c); x = w.r.signal(9); }), thrower("b")]);
        assert.equal(outcome(w.c), "ok");
        assert.equal(w.c(), undefined);
        assert.equal(x(), 9);
        assert.deepEqual(counts(w.r), [2, 0, 0, 2, 0]);
    });
    it("a getter that throws hides nothing: the overflow after it is still found", () => {
        const w = world([withGetter("g", thrower("from the getter")), overflow]);
        assert.deepEqual([outcome(w.c), outcome(w.c)], ["THROW AGG[g,OF]+cause", 7]);
    });
    it("a getter that writes a source: the write is not lost", () => {
        const w = world([withGetter("g", () => { w.s.set(5); }), thrower("b")]);
        assert.deepEqual([outcome(w.c), outcome(w.c), w.runs], ["THROW AGG[g,b]", 12, 2]);
    });
});

describe("the fixes inside and around a disposal", () => {
    for (const kind of ["signal", "signalBox"]) for (const how of ["its owner's cleanup", "reset()"]) it("S3 " + kind + ": equals disposes the signal through " + how + ", a new signal takes the slot", () => {
        const r = createRegistry(); let armed = false, x = null;
        const take = () => { x = r.signal(7); };
        const s = r[kind](0, { equals: (p, q) => { if (armed) { armed = false; if (how === "reset()") { r.reset(); take(); } else r.dispose(o); } return p === q; } });
        const o = r.effect(() => { r.onCleanup(() => { r.dispose(s); take(); }); });
        armed = true;
        assert.equal(outcome(() => s.set(5)), "ok");
        assert.equal(x.peek(), 7);
        assert.equal(r.nodeId(s), undefined);
    });
    it("S4: the owner is disposed at the birth of a child during its own re-run", () => {
        const r = createRegistry(), s = r.signal(0); let owner, armed = false, runs = 0;
        r.onGraphMutation((op) => { if (op === 1 && armed) { armed = false; r.dispose(owner); } });
        r.effect(() => { owner = r.getOwner(); if (s() === 1) { armed = true; r.effect(() => { runs++; s(); }); } });
        assert.equal(outcome(() => s.set(1)), "ok");
        assert.deepEqual([runs, counts(r)], [0, [1, 0, 0, 1, 0]]);
    });
    it("S4: a child born in its dying owner's cleanup runs once and dies with it; the listener's second dispose changes nothing", () => {
        const r = createRegistry(), s = r.signal(0); let owner, armed = false, runs = 0, gone = 0;
        r.onGraphMutation((op) => { if (op === 1 && armed) { armed = false; r.dispose(owner); } });
        const h = r.effect(() => { owner = r.getOwner(); r.onCleanup(() => { armed = true; r.runWithOwner(owner, () => r.effect(() => { s(); runs++; r.onCleanup(() => { gone++; }); })); }); });
        assert.equal(outcome(() => r.dispose(h)), "ok");
        assert.deepEqual([armed, runs, gone, counts(r)], [false, 1, 1, [1, 0, 0, 1, 0]]);
    });
    it("S5: a bad onCleanup on a dying owner throws at the call and is part of the disposal's errors", () => {
        const r = createRegistry(); let owner;
        const h = r.effect(() => { owner = r.getOwner(); r.onCleanup(() => { r.runWithOwner(owner, () => r.onCleanup(5)); }); r.onCleanup(thrower("c2")); });
        assert.equal(outcome(() => r.dispose(h)), "THROW AGG[[lite-signal] onCleanup: fn must be a function,c2]");
        assert.deepEqual(counts(r), [0, 0, 0, 0, 0]);
    });
    it("S7: an op-5 listener disposes the owner of the effect about to run; a computed read by a cleanup is disposed by one", () => {
        let r = createRegistry(), s = r.signal(0), armed = false, runs = 0, v = "unset";
        const o = r.effect(() => { r.effect(() => { s(); runs++; }); });
        r.onGraphMutation((op) => { if (op === 5 && armed) { armed = false; r.dispose(o); } });
        armed = true;
        assert.equal(outcome(() => s.set(1)), "ok");
        assert.deepEqual([runs, counts(r)], [1, [1, 0, 0, 1, 0]]);
        r = createRegistry(); s = r.signal(1); armed = false;
        const c = r.computed(() => s()), h = r.effect(() => { r.onCleanup(() => { armed = true; v = c(); }); });
        r.onGraphMutation((op) => { if (op === 5 && armed) { armed = false; r.dispose(c); } });
        assert.equal(outcome(() => r.dispose(h)), "ok");
        assert.deepEqual([v, counts(r)], [undefined, [1, 0, 0, 1, 0]]);
    });
    it("S2: a walk inside a cleanup whose callback disposes every observer, and one whose callback calls reset()", () => {
        for (const how of ["dispose", "reset"]) {
            const r = createRegistry(), s = r.signal(0); let n = 0;
            const kids = [0, 1, 2].map(() => r.effect(() => { s(); }));
            const walk = () => r.forEachObserver(s, () => { n++; if (how === "reset") r.reset(); else kids.forEach((k) => r.dispose(k)); });
            if (how === "reset") walk(); else r.dispose(r.effect(() => { r.onCleanup(walk); }));
            assert.equal(n, 1);
            assert.deepEqual(counts(r), how === "reset" ? [0, 0, 0, 0, 0] : [1, 0, 0, 1, 0]);
        }
    });
});
