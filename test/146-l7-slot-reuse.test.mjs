/**
 * L-7 and L-6 (LEDGER #80): user code that runs inside the disposal of node N (onDisconnect, the op-4 and op-2 listeners) disposes the SAME node
 * again and creates a node. If that nested disposal could complete, the new node would take N's slot and the outer walk would free ITS links.
 * Rule under test since 1.6.2 ("dead at entry"): N is out of service before the first callback, so the nested disposal is a no-op and the slot is
 * not free before the outer disposal has finished. (1.6.1 let the nested disposal complete and stopped the dep walk when node.gen had moved.)
 *
 * LIVE = ../Signal.js. CONTROL = the same text without the rule: enterDeath keeps the gen (the handle still fits) and disposeNode tears a dying node
 * down again (anchors count-checked = 1 each). DEAF = the new effect runs once and never again, without an error.
 * A6: the two L-6 rows (op-2 listener) were deaf up to 1.6.1 ("1 0 none 4/0": the outer call disposed the new effect itself); now they react.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ENGINE = readFileSync(new URL("../Signal.js", import.meta.url), "utf8");
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
const ENTRY = ["        node.flags = 256 /* FLAG_DYING */;\n        node.gen = (node.gen + 1) | 0;", "        node.flags = 256 /* FLAG_DYING */;"];
const GUARD = ["if (node.flags === 0 || (node.flags === 256 /* FLAG_DYING */ && !resume)) return;", "if (node.flags === 0) return;"];
const ONCE = ["            if (node.flags !== 256 /* FLAG_DYING */) errs = teardown(node, null);", "            errs = teardown(node, null);"];

function rep(t, from, to) {
    const p = t.split(from);
    assert.equal(p.length, 2, "anchor matched " + (p.length - 1) + " times: " + from.slice(0, 80));
    return p[0] + to + p[1];
}
const load = (t) => import("data:text/javascript;base64," + Buffer.from(rep(t, WATCH_LINE, ""), "utf8").toString("base64"));
const edit = (t, edits) => edits.reduce((x, [from, to]) => rep(x, from, to), t);
const REENTER = [ENTRY, GUARD, ONCE];
const LIVE = await load(ENGINE), CONTROL = await load(edit(ENGINE, REENTER));

const KINDS = ["effect", "computed"], SITES = ["disc", "op4", "cleanup", "kid"], WALK_SITES = ["disc", "op4"];
const FRESH = ["effect", "computed+reader", "effect-2-deps"], NESTED = ["again", "once"];
const msg = (e) => "THROW " + String(e && e.message).slice(0, 60);
const size = (r) => { const s = r.stats(); return s.activeNodes + "/" + s.activeLinks; };

// ---- one world: node N (deps a, b) is disposed; user code at `site`, inside that disposal, disposes N again (or not) and creates `fresh` -------
function world(r, kind, site, fresh, nested) {
    const a = r.signal(0), b = r.signal(0), q = r.signal(0), q2 = r.signal(0);
    const w = { saw: [], err: "none", returned: false, fired: 0, made: null, all: [a, b, q, q2], q };
    let on = false, N = null, off = null;
    const keep = (h) => { w.all.push(h); return h; };
    const make = () => {
        if (fresh === "effect") keep(r.effect(() => { w.saw.push(q()); }));
        else if (fresh === "effect-2-deps") keep(r.effect(() => { w.saw.push(q() + q2()); }));
        else if (fresh === "computed+reader") { const c = keep(r.computed(() => q())); keep(r.effect(() => { w.saw.push(c()); })); }
        else if (fresh === "computed") { w.made = keep(r.computed(() => q())); w.saw.push(w.made()); }   // read here: its links exist before the outer walk goes on
        else if (fresh === "signal") w.made = keep(r.signal(7));
        else if (fresh === "slot-twice") { r.dispose(r.effect(() => { q(); })); keep(r.effect(() => { w.saw.push(q()); })); }   // gen + 2
    };
    const act = () => {
        if (!on) return;
        on = false; w.fired++;
        if (nested === "again") r.dispose(N);
        r.untrack(() => r.runWithOwner(null, make));
    };
    const body = () => {
        if (site === "cleanup") r.onCleanup(act);
        if (site === "kid") r.effect(() => { r.onCleanup(act); });
        a(); return b();
    };
    N = kind === "effect" ? r.effect(() => { body(); }) : r.computed(body);
    if (kind === "computed") r.untrack(N);
    if (site === "disc") off = r.observeObservers(a, { onDisconnect: act });
    if (site === "op4") off = r.onGraphMutation((op) => { if (op === 4) act(); });
    if (site === "op2") off = r.onGraphMutation((op) => { if (op === 2) act(); });
    on = true;
    try { r.dispose(N); w.returned = true; } catch (e) { w.err = msg(e); }
    if (off !== null) off();
    return w;
}
const write = (w, v) => { try { w.q.set(v); } catch (e) { w.err += " SET-" + msg(e); } };

// ---- rows: plain data, so LIVE, CONTROL and every mutant are compared with exact values ---------------------------------------------------------
const CASES = [];
for (const k of KINDS) for (const s of SITES) for (const f of FRESH) for (const n of NESTED) CASES.push([k, s, f, n]);
const isWalkRow = ([, s, , n]) => n === "again" && WALK_SITES.includes(s);
// "<what the new effect saw> <error> <activeNodes>/<activeLinks>": the 4 signals + the new node(s); deaf = the write of 1 and 2 not seen, the links gone
const RIGHT = { "effect": "0,1,2 none 5/1", "computed+reader": "0,1,2 none 6/2", "effect-2-deps": "0,1,2 none 5/2" };
const DEAF = { "effect": "0 none 5/0", "computed+reader": "0 none 6/0", "effect-2-deps": "0 none 5/0" };
const caseA1 = (K, c) => {
    const r = K.createRegistry(), w = world(r, ...c);
    write(w, 1); write(w, 2);
    return w.saw.join() + " " + w.err + " " + size(r);
};

const OUTER = ["dispose(N)", "N()", "owner", "owner re-run"], INNER = ["dispose(N)", "N()", "dispose(owner)"];
const PAIRS = []; for (const o of OUTER) for (const i of INNER) PAIRS.push([o, i]);
// "owner + dispose(N)" and "owner + N()" are not deaf on this control (they were on 1.6.1's): the nested walk climbs to the owner and frees it last,
// so the new effect takes the owner's slot, which the outer walk leaves alone (it is no longer dying).
const A2_DEAF = ["dispose(N) + dispose(N)", "dispose(N) + N()", "N() + dispose(N)", "owner re-run + dispose(N)", "owner re-run + N()"];
const caseA2 = (K, [outer, inner]) => {
    const r = K.createRegistry(), a = r.signal(0), q = r.signal(0), t = r.signal(0), saw = [];
    let on = false, N = null, err = "none";
    const O = r.effect(() => { if (t() > 0) return; N = r.effect(() => { a(); }); });
    r.observeObservers(a, { onDisconnect() {
        if (!on) return;
        on = false;
        if (inner === "N()") N(); else r.dispose(inner === "dispose(N)" ? N : O);
        r.untrack(() => r.runWithOwner(null, () => r.effect(() => { saw.push(q()); })));
    } });
    on = true;
    try {
        if (outer === "N()") N(); else if (outer === "owner re-run") t.set(1); else r.dispose(outer === "owner" ? O : N);
        q.set(1);
    } catch (e) { err = msg(e); }
    return saw.join() + " " + err + " " + size(r);
};
// 3 signals + the new effect, and the owner with its link to t unless the owner was disposed
const a2Size = (o, i, newLinks) => (o === "owner" || i === "dispose(owner)" ? "4/" + newLinks : "5/" + (1 + newLinks));
const a2Right = (o, i) => "0,1 none " + a2Size(o, i, 1), a2Deaf = (o, i) => "0 none " + a2Size(o, i, 0);

// A3: the 12 walk rows on ONE registry of 64 nodes, each torn down (first the new nodes: 4 signals and no link may be left, then the signals); then the pool is filled to its exact capacity and every effect must react
const CAP = 64;
const rowA3 = (K) => {
    const r = K.createRegistry({ maxNodes: CAP, maxLinks: CAP * 2 }), out = [size(r)];
    const down = (list) => { try { for (const h of list) r.dispose(h); } catch (e) { out.push(msg(e)); } };
    for (const c of CASES.filter(isWalkRow)) { const w = world(r, ...c); write(w, 1); down(w.all.slice(4)); out.push(size(r)); down(w.all.slice(0, 4)); out.push(size(r)); }
    const s = r.signal(0), runs = new Array(CAP - 1).fill(0), all = [s];
    try { for (let k = 0; k < CAP - 1; k++) all.push(r.effect(() => { s(); runs[k]++; })); s.set(1); s.set(2); } catch (e) { out.push(msg(e)); }
    out.push("full " + size(r), "runs " + [...new Set(runs)].join());
    let extra = "none"; try { r.signal(0); } catch (e) { extra = e.constructor.name; }
    out.push("one more " + extra);
    down(all); out.push(size(r));
    return out;
};
const caseA4 = (K, kind, site) => {
    const r = K.createRegistry(), w = world(r, kind, site, "computed", "again");
    for (const v of [1, 2]) { write(w, v); try { w.saw.push(w.made()); } catch (e) { w.saw.push(msg(e)); } }
    return w.saw.join() + " " + w.err + " " + size(r);
};
const caseA5 = (K, kind, site, fresh) => {
    const r = K.createRegistry(), w = world(r, kind, site, fresh, "again"), out = [w.fired, w.returned, w.err, size(r)];
    if (fresh === "signal") { const seen = []; r.effect(() => { seen.push(w.made()); }); w.made.set(8); out.push(seen.join(), size(r)); }
    return out.join(" ");
};
const caseA6 = (K, kind) => { const r = K.createRegistry(), w = world(r, kind, "op2", "effect", "again"); write(w, 1); write(w, 2); return w.fired + " " + w.saw.join() + " " + w.err + " " + size(r); };
const WALK_PAIRS = []; for (const k of KINDS) for (const s of WALK_SITES) WALK_PAIRS.push([k, s]);

describe("L-7 A1: 48 variants, a nested disposal of the same node and a new node in its slot", () => {
    for (const c of CASES) {
        const deaf = isWalkRow(c), f = c[2];
        it("A1 " + c.join(" / ") + (deaf ? ": live reacts, [RED reference] control is deaf" : ": live == control"), () => {
            assert.equal(caseA1(LIVE, c), RIGHT[f]);
            assert.equal(caseA1(CONTROL, c), deaf ? DEAF[f] : RIGHT[f]);
        });
    }
    it("A1 census: 48 variants, 12 of them walk rows", () => assert.deepEqual([CASES.length, CASES.filter(isWalkRow).length], [48, 12]));
});

describe("L-7 A2: which pairs of outer and nested disposal trigger it", () => {
    for (const [o, i] of PAIRS) {
        const name = o + " + " + i, deaf = A2_DEAF.includes(name);
        it("A2 " + name + (deaf ? ": live reacts, [RED reference] control is deaf" : ": live == control"), () => {
            assert.equal(caseA2(LIVE, [o, i]), a2Right(o, i));
            assert.equal(caseA2(CONTROL, [o, i]), deaf ? a2Deaf(o, i) : a2Right(o, i));
        });
    }
    it("A2 census: 12 pairs, exactly the 5 named are deaf on the control", () => {
        assert.equal(PAIRS.length, 12);
        assert.deepEqual(PAIRS.filter((p) => caseA2(CONTROL, p).startsWith("0 ")).map((p) => p.join(" + ")), A2_DEAF);
    });
});

describe("L-7 A3-A6", () => {
    it("A3 the pool is sound after the 12 walk rows: exact baseline after each teardown, then a full pool of effects that all react", () => {
        assert.deepEqual(rowA3(LIVE), ["0/0", ...new Array(12).fill(["4/0", "0/0"]).flat(), "full 64/63", "runs 3", "one more CapacityError", "0/0"]);
    });
    for (const [k, s] of WALK_PAIRS) {
        it("A4 " + k + " / " + s + ": a computed in the slot serves the new value, [RED reference] control serves its first value for ever", () => {
            assert.equal(caseA4(LIVE, k, s), "0,1,2 none 5/1");
            assert.equal(caseA4(CONTROL, k, s), "0,0,0 none 5/0");
        });
        it("A5 " + k + " / " + s + ": a nested disposal that creates nothing, and one that creates a signal (live == control)", () => {
            for (const K of [LIVE, CONTROL]) {
                assert.equal(caseA5(K, k, s, "nothing"), "1 true none 4/0");
                assert.equal(caseA5(K, k, s, "signal"), "1 true none 5/0 7,8 6/1");
            }
        });
    }
    for (const k of KINDS) {
        it("A6 [LEDGER #80 L-6] " + k + " / op-2 listener: live reacts (1.6.1: deaf, 1 0 none 4/0), [RED reference] control is deaf", () => {
            assert.equal(caseA6(LIVE, k), "1 0,1,2 none 5/1");
            assert.equal(caseA6(CONTROL, k), "1 0 none 5/0");
        });
    }
});

// A8: stale handles are told apart by an int32 that every disposal bumps twice (at entry and at the end): a slot used before, a slot taken twice in
// the callback, the wrap at each of the two bumps
describe("L-7 A8: any gen, also across the int32 wrap", () => {
    for (const g0 of ["0", "1", "0x7ffffffe", "0x7fffffff", "-2", "-1"]) for (const [k, s] of WALK_PAIRS) for (const f of ["effect", "slot-twice"]) {
        it("A8 gen " + g0 + " / " + k + " / " + s + " / " + f + ": live reacts, [RED reference] control is deaf", async () => {
            const at = (t) => load(rep(t, "this.gen = 0;", "this.gen = " + g0 + ";"));
            assert.equal(caseA1(await at(ENGINE), [k, s, f, "again"]), "0,1,2 none 5/1");
            assert.equal(caseA1(await at(edit(ENGINE, REENTER)), [k, s, f, "again"]), "0 none 5/0");
        });
    }
});

// ---- A7 mutants: [edit, rows that go red, all of them] ------------------------------------------------------------------------------------------
const ROWS = {
    "A1-again": (K) => CASES.filter(isWalkRow).map((c) => caseA1(K, c)), "A1-other": (K) => CASES.filter((c) => !isWalkRow(c)).map((c) => caseA1(K, c)),
    A2: (K) => PAIRS.map((p) => caseA2(K, p)), A3: rowA3, A4: (K) => WALK_PAIRS.map((p) => caseA4(K, ...p)),
    A5: (K) => WALK_PAIRS.map((p) => caseA5(K, ...p, "nothing") + caseA5(K, ...p, "signal")), A6: (K) => KINDS.map((k) => caseA6(K, k))
};
// The two guards cover each other: the stale gen turns dispose(N) away at the API, the dying test in disposeNode turns away what gets past it. Either one
// alone keeps every row; only without both does the bug come back. (A handle that still fits is red in test/144, mutant NOGENENTRY.)
const MUTANTS = {
    "REENTER (= control, both guards gone)": [REENTER, "A1-again A2 A4 A6"],
    "NO-ENTRY-GEN (the handle still fits)": [[ENTRY], ""],
    "NO-DYING-GUARD (disposeNode tears a dying node down again)": [[GUARD, ONCE], ""]
};
describe("L-7 A7 mutants", () => {
    for (const [name, [edits, want]] of Object.entries(MUTANTS)) {
        it(name + ": caught by " + (want || "no row, the other guard holds"), async () => {
            const M = await load(edit(ENGINE, edits));
            const data = (K, k) => { try { return JSON.stringify(ROWS[k](K)); } catch (e) { return msg(e); } };   // a mutant may throw outside a row's own catch
            const live = Object.keys(ROWS).map((k) => data(LIVE, k));
            assert.ok(live.every((x) => x[0] === "["), "every row returns data on LIVE");
            const red = Object.keys(ROWS).filter((k, i) => data(M, k) !== live[i]);
            assert.equal(red.join(" "), want);
        });
    }
});
