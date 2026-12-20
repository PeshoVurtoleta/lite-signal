/**
 * F-GL-1 (LiteSignal 1.6.1): a QUEUED owner effect runs before its own queued child (LEDGER #93 / #142; the unit that closes
 * the wrong-order / null-deref family of the "guarded owner + child" shape).
 *
 * Oracle (independent of the coder): .handoff/f-gl-1/PLAN.md ASSERTIONS A5 A6 A7 A8 A9 + the proposal PROPOSAL-f-gl-1.md (bde22da9) +
 * LEDGER #93 (order), #142 (queued owners), ruling R-1 of 1.6.2 (replaces #56: a child whose cleanup throws is gone; E3, A7), #111 (4) (U1: the reorder vs unrelated
 * effects), #35 / F21 (Y1 Y2: a recycled slot must not be served early). Row bodies are ported VERBATIM from the R1 / R1b research kernels
 * (.handoff/research/f-gl-1/r1/order.mjs, order-r1b.mjs); the only edit is B2's want ([1,'|','off'], the owner's rerun drops the child so the
 * child's own write never shows). Expected values: the 19 OF rows carry the SPEC order in their own `want`; the 11 REPORT rows (S1 S3 S4 S5 P2
 * C3 C5 C6 L1 U1 E4) and E3 pin the A1 golden of r1/rows.txt + r1/out-r1b.txt (boundary behaviour the fix deliberately leaves or defines).
 * Rows that print V8 error text (the "Cannot read properties of null (reading " prefix) are V8-version-bound: pinned on node v26.8.2.
 *
 * Row kinds in titles: OF = an order expectation (red on the old code unless the title says PIN); REPORT = the A1 golden of a boundary row;
 * R-1 = the ruled behaviour of 1.6.2 (E3: the child's cleanup throws, the child is gone all the same and nothing of it runs on a later write).
 * A6 MUST-FAIL: the live Signal.js minus its one flushEffects call line (matched exactly once) is written to a mkdtemp dir and imported; exactly
 * 24 rows go red (the 20 A6 rows + the 4 H1b rows ONLYTOP OWNERTHROW NOEVAL NOGENSTOP) and each red output deepEquals the base (1ba7a831) golden. The same 24 rows go red on
 * the frozen 1ba7a831 fixture itself. H1b rows (H1-*) are exact tuples probed on the landed file, each killing one named engine mutant (comments at the rows).
 * A8 / A9 run in children (--expose-gc [--single-threaded]) via test/fixtures/f-gl-1/child.mjs; a child that lacks gc, or is killed, FAILS its row.
 * No todo, no skip: a missing fixture or a wrong sha FAILS.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const ENGINE_PATH = fileURLToPath(new URL("../Signal.js", import.meta.url));
const BASE_PATH = fileURLToPath(new URL("./fixtures/Signal-1ba7a831.js", import.meta.url));
const CHILD_PATH = fileURLToPath(new URL("./fixtures/f-gl-1/child.mjs", import.meta.url));
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
const CALL_RE = /if \(node\.owner !== null && \(node\.flags & 4 \/\* FLAG_QUEUED \*\/\) !== 0\) runQueuedOwners\(node\);/g;
const sha8 = (p) => createHash("sha256").update(readFileSync(p)).digest("hex").slice(0, 8);

// Import a Signal.js build: the live file sits next to Watch.js; a fixture / temp copy has the Watch re-export line stripped (asserted once).
async function loadBuild(p, stripWatch) {
    if (!stripWatch) return import(pathToFileURL(p).href);
    const parts = readFileSync(p, "utf8").split(WATCH_LINE);
    assert.equal(parts.length, 2, "Watch re-export line matched " + (parts.length - 1) + " times");
    return import("data:text/javascript;base64," + Buffer.from(parts[0] + parts[1], "utf8").toString("base64"));
}
const ME = await loadBuild(ENGINE_PATH, false);
const BASE = await loadBuild(BASE_PATH, true);

// ---------------------------------------------------------------------------------------------------------------------------------------
// The rows. row(id, want, f): want = an OF expectation, or null for a pinned row (REPORT / KNOWN: expectation in PINS below).
// ---------------------------------------------------------------------------------------------------------------------------------------
const ROWS = [];
const msg = (e) => e instanceof AggregateError ? 'AGG[' + e.errors.map((x) => x.message.slice(0, 40)).join(';') + ']' : 'ERR:' + String(e && e.message).slice(0, 40);
function row(id, want, f) { ROWS.push({ id, want, f }); }
// Run one row on a build: fresh registry, same bookkeeping as the research kernel.
function runRow(L, def) {
    const r = L.createRegistry({ maxNodes: 256, maxLinks: 1024, onCapacityExceeded: 'grow' }), t = [];
    const act = (fn) => { try { fn(); } catch (e) { t.push(msg(e)); } };
    let crash = null;
    try { def.f(r, t, act); } catch (e) { crash = 'CRASH:' + msg(e); }
    let settled = 'settled';
    try { r.snapshot(); } catch (e) { settled = 'UNSETTLED:' + String(e.message).slice(0, 60); }
    return { got: crash ? [...t, crash] : t, settled };
}
const guard = (r, t, opts, copts) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) r.effect(() => { t.push(u().v); }, copts); else t.push('off'); }, opts); return { on, u }; };

row('G1', ['O0', 'i0', '|', 'O1', 'i1'], (r, t, act) => { const s = r.signal(0); r.effect(() => { t.push('O' + s()); r.effect(() => { t.push('i' + s()); }); }); t.push('|'); act(() => s.set(1)); });
row('G2', ['i0', 'O0', '|', 'i1', 'O1', '|', 'i2', 'O2'], (r, t, act) => { const s = r.signal(0); r.effect(() => { r.effect(() => { t.push('i' + s()); }); t.push('O' + s()); }); t.push('|'); act(() => s.set(1)); t.push('|'); act(() => s.set(2)); });
row('G3', ['O0', 'i0', '|', 'O10', 'i1', '|', 'O20', 'i2'], (r, t, act) => { const s = r.signal(0), c = r.computed(() => s() * 10); r.effect(() => { t.push('O' + c()); r.effect(() => { t.push('i' + s()); }); }); t.push('|'); act(() => s.set(1)); t.push('|'); act(() => s.set(2)); });
row('G4', [1, '|', 'none'], (r, t, act) => { const s = r.signal({ v: 1 }), c = r.computed(() => s() !== null); r.effect(() => { if (c()) r.effect(() => { t.push(s().v); }); else t.push('none'); }); t.push('|'); act(() => s.set(null)); });
row('G5', [1, '|', 'none'], (r, t, act) => { const s = r.signal({ v: 1 }); r.effect(() => { if (s() !== null) r.effect(() => { t.push(s().v); }); else t.push('none'); }); t.push('|'); act(() => s.set(null)); });
row('G6', [1, '|', 'off'], (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) r.effect(() => { t.push(u().v); }); else t.push('off'); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });
row('G7', [1, '|', 'off'], (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) r.effect(() => { t.push(u().v); }); else t.push('off'); }); t.push('|'); act(() => r.batch(() => { on.set(false); u.set(null); })); });
row('S1', null, (r, t, act) => { let n = 0; const { on, u } = guard(r, t, { scheduler: (run) => { n++; run(); } }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); t.push('osched' + n); });   // owner: sync scheduler
row('S2', [1, '|', 'off', 'csched1'], (r, t, act) => { let n = 0; const { on, u } = guard(r, t, undefined, { scheduler: (run) => { n++; run(); } }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); t.push('csched' + n); });   // child: sync scheduler (1 = its creation call)
row('S3', null, (r, t, act) => { const q = []; const { on, u } = guard(r, t, { scheduler: (run) => { q.push(run); } }); while (q.length) q.shift()(); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); t.push('q' + q.length); act(() => { while (q.length) q.shift()(); }); });   // owner: deferred scheduler
row('S4', null, (r, t, act) => { let n = 0; const u = r.signal({ v: 1 }), k = r.signal(0); r.effect(() => { k(); r.effect(() => { t.push(u().v); }); }, { scheduler: (run) => { n++; run(); } }); const n0 = n; t.push('|'); act(() => u.set({ v: 2 })); t.push('osched+' + (n - n0)); });   // only the child is dirty: extra owner-scheduler calls?
row('S5', null, (r, t, act) => { const q = []; const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) r.effect(() => { t.push(u().v); }, { scheduler: (run) => { q.push(run); } }); else t.push('off'); }); while (q.length) q.shift()(); t.push('|'); act(() => u.set(null)); act(() => r.batch(() => { on.set(false); while (q.length) q.shift()(); })); });   // deferred child thunk run inside a batch while the owner is QUEUED
row('E1', [1, '|', 'ERR:O'], (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) r.effect(() => { t.push(u().v); }); else throw new Error('O'); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });
row('E2', [1, '|', 'ERR:C'], (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) { r.effect(() => { t.push(u().v); }); r.onCleanup(() => { throw new Error('C'); }); } else t.push('off'); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });
row('E3', null, (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) r.effect(() => { const x = u(); t.push(x === null ? 'cnull' : x.v); r.onCleanup(() => { throw new Error('K'); }); }); else t.push('off'); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); t.push('|'); act(() => u.set({ v: 7 })); });   // R-1: the child's cleanup throws, the child is gone
row('E4', null, (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }), z = r.signal(0); r.effect(() => { if (z()) throw new Error('Z'); }); r.effect(() => { if (on()) r.effect(() => { const x = u(); if (x === null) throw new Error('I'); t.push(x.v); }); else throw new Error('O'); }); t.push('|'); act(() => r.batch(() => { u.set(null); z.set(1); on.set(false); })); });   // error order: child dirty first, unrelated thrower, owner throws
row('P1', [1, '|', 'off'], (r, t, act) => { const x = r.signal(0); const { on, u } = guard(r, t); r.effect(() => { if (x()) on.set(false); }); t.push('|'); act(() => r.batch(() => { x.set(1); u.set(null); })); });   // X (writes on) queued before the child
row('P2', null, (r, t, act) => { const x = r.signal(0); const { on, u } = guard(r, t); r.effect(() => { if (x()) on.set(false); }); t.push('|'); act(() => r.batch(() => { u.set(null); x.set(1); })); });   // boundary: the child runs before the write that queues its owner
row('P3', [1, '|', 'off'], (r, t, act) => { const w = r.signal(0); const { on, u } = guard(r, t); r.effect(() => { if (w()) { u.set(null); on.set(false); } }); t.push('|'); act(() => w.set(1)); });   // both queued in pass 2 by an effect in pass 1, child first
row('C1', ['E1', 'E2', 'E3:1', '|', 'E1', 'E1off'], (r, t, act) => { const s1 = r.signal(true), s2 = r.signal(0), s3 = r.signal({ v: 1 }); r.effect(() => { t.push('E1'); if (s1()) r.effect(() => { s2(); t.push('E2'); r.effect(() => { t.push('E3:' + s3().v); }); }); else t.push('E1off'); }); t.push('|'); act(() => r.batch(() => { s3.set(null); s2.set(1); s1.set(false); })); });
row('C2', [1, '|', 'off'], (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) { const c = r.computed(() => { r.effect(() => { t.push(u().v); }); return 1; }); c(); } else t.push('off'); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });   // effect > computed > effect
row('C3', null, (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); const c = r.computed(() => { if (on()) r.effect(() => { t.push(u().v); }); return on(); }); r.effect(() => { t.push('E' + c()); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });   // computed owner (lazy)
row('C4', ['on', 1, '|', 'off'], (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); let h; r.effect(() => { h = r.getOwner(); t.push(on() ? 'on' : 'off'); }); r.runWithOwner(h, () => r.effect(() => { t.push(u().v); })); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });
row('C5', null, (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) r.createRoot(() => r.effect(() => { t.push(u().v); })); else t.push('off'); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });   // createRoot: not owned
row('C6', null, (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (on()) r.createScope(() => { r.effect(() => { t.push(u().v); }); }); else t.push('off'); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });   // createScope inside the owner: detached
row('C7', [1, '|', 'off'], (r, t, act) => { let on, u; r.createScope(() => { const g = guard(r, t); on = g.on; u = g.u; }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); });   // owner inside a scope: chain I -> O -> scope effect
row('Y1', ['i1', '|', 'i2'], (r, t, act) => { const u = r.signal(1), k = r.signal(0); r.effect(() => { k(); r.effect(() => { t.push('i' + u()); }); }); t.push('|'); act(() => r.batch(() => { u.set(2); k.set(1); })); });   // the owner re-creates the child (slot reuse)
row('Y2', ['i1', '|', 'i2', 'i10'], (r, t, act) => { const u = r.signal(1), k = r.signal(0); let done = false; r.effect(() => { const kk = k(); r.effect(() => { t.push('i' + u()); }); if (kk === 1 && !done) { done = true; u.set(10); } }); t.push('|'); act(() => r.batch(() => { u.set(2); k.set(1); })); });   // the owner writes the new child's dep after creating it
row('L1', null, (r, t, act) => { const on = r.signal(true), u = r.signal({ v: 1 }), s = r.signal(0); let oruns = 0; r.effect(() => { oruns++; s(); if (on()) { r.effect(() => { t.push(u().v); }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); } else t.push('off'); }); t.push('|'); act(() => r.batch(() => { u.set(null); on.set(false); })); t.push('oruns' + oruns); });
row('U1', null, (r, t, act) => { const u = r.signal(1), k = r.signal(0), z = r.signal(0); r.effect(() => { k(); t.push('O'); r.effect(() => { t.push('i' + u()); }); }); r.effect(() => { t.push('z' + z()); }); t.push('|'); act(() => r.batch(() => { u.set(2); z.set(1); k.set(1); })); });
row('B1', [1, '|', 1, 'off'], (r, t, act) => { const k = r.signal(0), on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { k(); if (on()) { r.effect(() => { t.push(u().v); }); if (k() === 1) u.set(null); } else t.push('off'); }); r.effect(() => { if (k() === 1) on.set(false); }); t.push('|'); act(() => k.set(1)); });
row('B2', [1, '|', 'off'], (r, t, act) => { const k = r.signal(0), on = r.signal(true), u = r.signal({ v: 1 }); r.effect(() => { if (k() === 1) on.set(false); }); r.effect(() => { k(); if (on()) { r.effect(() => { t.push(u().v); }); if (k() === 1) u.set(null); } else t.push('off'); }); t.push('|'); act(() => k.set(1)); });
// ---- H1b: mutant-killing rows (each expected value is the exact tuple probed on the LANDED file; named mutant in the row comment) ----
// kills ONLYTOP (only the top owner runs): O -> M -> C, all QUEUED, O only through a computed whose value did not change: O's check finds it clean, M and C
// survive it. Owner-first: M, then its new C (the mutant runs the old C before M). OF row, red on the old code. (Up to 1.6.1 the row let M survive through
// a throwing cleanup, #56; since R-1 a re-run owner takes its whole tree with it: next row.)
row('H1-ONLYTOP', ["O", "M", "C", "|", "M", "C", "|", "C"], (r, t, act) => { const a = r.signal(0), b = r.signal(0), c = r.signal(0), k = r.computed(() => a() >= 0); r.effect(() => { k(); t.push('O'); r.effect(() => { b(); t.push('M'); r.effect(() => { c(); t.push('C'); }); }); }); t.push('|'); act(() => r.batch(() => { c.set(1); b.set(1); a.set(1); })); t.push('|'); act(() => c.set(2)); });
// R-1: O's rerun throws K from a cleanup under M. The cascade finishes all the same: M and C are gone before their own turn and on the later write; O's body
// does not run (1.6.1: M stayed live: "M", "C", "ERR:K", "|", "C"). OF row, red on the old code.
row('H1-OWNERTHROW', ["O0", "M", "C", "|", "ERR:K", "|"], (r, t, act) => { const a = r.signal(0), b = r.signal(0), c = r.signal(0); let first = true; const K = () => { if (first) { first = false; throw new Error('K'); } }; r.effect(() => { const va = a(); t.push('O' + va); if (va === 0) { r.effect(() => { b(); t.push('M'); r.effect(() => { c(); t.push('C'); }); r.effect(() => { r.onCleanup(K); }); }); } }); t.push('|'); act(() => r.batch(() => { c.set(1); b.set(1); a.set(1); })); t.push('|'); act(() => c.set(2)); });
// kills NOREPAIR (no QUEUED clear in the owner catch): the owner's PRE-WALK throws (onDisconnect hook), so the run-start clear never happened; the clear
// must keep the owner's own later entry from re-running it. Regression pin: green on the old code too (the old code never walked owners).
row('H1-NOREPAIR', ["O1", "c0", "|", "c1", "ERR:H"], (r, t, act) => { const sel = r.signal(true), p = r.signal(1), u = r.signal(0); let boom = false; r.observeObservers(p, { onDisconnect() { if (boom) { boom = false; throw new Error('H'); } } }); const C = r.computed(() => sel() ? p() : -1); r.effect(() => { t.push('O' + C()); r.effect(() => { t.push('c' + u()); }); }); boom = true; t.push('|'); act(() => r.batch(() => { u.set(1); sel.set(false); })); });
// kills NOEVAL (clear QUEUED even at evalVersion 0): the owner's run reads s, a writer effect created in its body writes s (stale read -> requeue keeps
// QUEUED at evalVersion 0), then the owner throws: the requeued run must still happen (O1:1). OF row, red on the old code (extra early C1).
row('H1-NOEVAL', ["O0:0", "C0", "|", "O1:0", "C1", "O1:1", "C1", "ERR:O"], (r, t, act) => { const a = r.signal(0), u = r.signal(0), s = r.signal(0); let thr = 0; r.effect(() => { const w = a(); const v = s(); t.push('O' + w + ':' + v); r.effect(() => { t.push('C' + u()); }); if (w === 1 && thr === 0) { thr = 1; r.createRoot(() => r.effect(() => { s.set(v + 1); })); throw new Error('O'); } }); t.push('|'); act(() => r.batch(() => { u.set(1); a.set(1); })); });
// kills NOQUEUEDPRE (call line without the QUEUED test): the queue holds C's stale entry (C disposed in the batch, its slot recycled into X, owner Q QUEUED
// later in the queue); the call line must not run Q at that entry: Z first, then Q. Regression pin: green on the old code (no walk there).
row('H1-NOQUEUEDPRE', ["Q0", "C0", "Z0", "|", "X0", "Z1", "Q1"], (r, t, act) => { const u = r.signal(0), z = r.signal(0), q = r.signal(0); let qh; r.effect(() => { q(); qh = r.getOwner(); t.push('Q' + q.peek()); }); const c = r.effect(() => { t.push('C' + u()); }); r.effect(() => { t.push('Z' + z()); }); t.push('|'); act(() => r.batch(() => { u.set(1); z.set(1); q.set(1); r.dispose(c); r.runWithOwner(qh, () => r.effect(() => { t.push('X0'); })); })); });
// kills NOGENSTOP (no stop after the entry node is disposed): O's rerun disposes C and recycles its slot into X (owned by the QUEUED effect Q); the walk must
// stop at the gen change, so Q runs after Z (the mutant runs Q at C's entry, before Z). OF row, red on the old code.
row('H1-NOGENSTOP', ["Q0", "O0", "M0", "C0", "Z0", "|", "O1", "X0", "X1", "X2", "M0", "C1", "Z1", "Q1"], (r, t, act) => { const a = r.signal(0), u = r.signal(0), z = r.signal(0), q = r.signal(0); let qh; r.effect(() => { q(); qh = r.getOwner(); t.push('Q' + q.peek()); }); r.effect(() => { const v = a(); t.push('O' + v); if (v === 1) { r.runWithOwner(qh, () => { for (let i = 0; i < 3; i++) r.effect(() => { t.push('X' + i); }); }); } r.effect(() => { t.push('M0'); r.effect(() => { t.push('C' + u()); }); }); }); r.effect(() => { t.push('Z' + z()); }); t.push('|'); act(() => r.batch(() => { u.set(1); z.set(1); q.set(1); a.set(1); })); });
// A1 goldens (r1/rows.txt A1 section + r1/out-r1b.txt A1 section) of the 12 pinned rows. "ERR:Cannot read ..." = V8 text, node v26.8.2.
const NUL = "ERR:Cannot read properties of null (reading ";
const PINS = {
    S1: [1, "|", "off", NUL, "osched2"],
    S3: [1, "|", NUL, "q1", "off"],
    S4: [1, "|", 2, "osched+0"],
    S5: [1, "|", "off", NUL],
    E3: [1, "|", "ERR:K", "|"],   // R-1 (1.6.1: the child stayed live and ran: [1, "|", "cnull", "ERR:K", "|", "ERR:K"])
    E4: [1, "|", "AGG[O;Z]"],
    P2: [1, "|", "off", NUL],
    C3: [1, "Etrue", "|", "Efalse", NUL],
    C5: [1, "|", "off", NUL],
    C6: [1, "|", "off", NUL],
    L1: [1, "|", "off", "oruns2"],
    U1: ["O", "i1", "z0", "|", "O", "i2", "z1"],
};
// The 20 A6 rows (+ 4 H1b rows below) expected red without the call line, with the BASE (1ba7a831) golden of each (r1/rows.txt base section + out-r1b.txt base).
const BASE_RED = {
    G2: ["i0", "O0", "|", "i1", "i1", "O1", "|", "i2", "O2"],
    G3: ["O0", "i0", "|", "i1", "O10", "i1", "|", "i2", "O20", "i2"],
    G4: [1, "|", "none", NUL],
    G6: [1, "|", "off", NUL],
    S2: [1, "|", "off", NUL, "csched2"],
    E1: [1, "|", "AGG[Cannot read properties of null (reading ;O]"],
    E2: [1, "|", "AGG[Cannot read properties of null (reading ;C]"],
    E3: [1, "|", "off", "ERR:K", "|"],
    E4: [1, "|", "AGG[I;Z;O]"],
    P1: [1, "|", "off", NUL],
    P3: [1, "|", "off", NUL],
    C1: ["E1", "E2", "E3:1", "|", "E2", "E1", "E1off", "AGG[Cannot read properties of null (reading ;Cannot read properties of null (reading ]"],
    C2: [1, "|", "off", NUL],
    C4: ["on", 1, "|", "off", NUL],
    C7: [1, "|", "off", NUL],
    Y1: ["i1", "|", "i2", "i2"],
    Y2: ["i1", "|", "i2", "i2", "i10"],
    L1: [1, "|", "off", NUL, "oruns2"],
    U1: ["O", "i1", "z0", "|", "i2", "z1", "O", "i2"],
    B1: [1, "|", 1, "off", NUL],
    "H1-ONLYTOP": ["O", "M", "C", "|", "C", "M", "C", "|", "C"],
    "H1-OWNERTHROW": ["O0", "M", "C", "|", "C", "O1", "ERR:K", "|"],
    "H1-NOEVAL": ["O0:0", "C0", "|", "C1", "O1:0", "C1", "O1:1", "C1", "ERR:O"],
    "H1-NOGENSTOP": ["Q0", "O0", "M0", "C0", "Z0", "|", "C1", "Z1", "Q1", "O1", "X0", "X1", "X2", "M0", "C1"],
};
const A6_RED = ["B1", "C1", "C2", "C4", "C7", "E1", "E2", "E3", "E4", "G2", "G3", "G4", "G6", "H1-NOEVAL", "H1-NOGENSTOP", "H1-ONLYTOP", "H1-OWNERTHROW", "L1", "P1", "P3", "S2", "U1", "Y1", "Y2"];   // 20 A6 rows + 4 H1b rows (measured on the stripped control)
const expectOf = (def) => def.want !== null ? def.want : PINS[def.id];
const kindOf = (def) => def.want !== null ? "OF" : def.id === "E3" ? "R-1" : "REPORT pin";

describe("coverage floor", () => {
    it("38 rows = 26 OF (19 + B2 sanity + 6 H1b rows) + 11 REPORT pins + E3 (R-1); every A6 row is present", () => {
        assert.equal(ROWS.length, 38);
        assert.equal(ROWS.filter((d) => d.want !== null).length, 26);
        assert.deepEqual(ROWS.filter((d) => d.want === null).map((d) => d.id).sort(), ["C3", "C5", "C6", "E3", "E4", "L1", "P2", "S1", "S3", "S4", "S5", "U1"]);
        assert.deepEqual(Object.keys(PINS).sort(), ROWS.filter((d) => d.want === null).map((d) => d.id).sort());
        assert.equal(new Set(ROWS.map((d) => d.id)).size, 38);
        for (const id of A6_RED) assert.ok(ROWS.some((d) => d.id === id), "row " + id);
        assert.deepEqual(Object.keys(BASE_RED).sort(), A6_RED);
    });
});

describe("A5 order rows on the engine under test (../Signal.js)", () => {
    for (const def of ROWS) {
        it(def.id + " [" + kindOf(def) + "]", () => {
            const o = runRow(ME, def);
            assert.deepStrictEqual(o.got, expectOf(def));
            assert.equal(o.settled, "settled", "snapshot() must settle after the row");
        });
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// A7 (Q2 (a), ruling R-1): errors of one flush in throw order, owner first. The owner's re-run throws K (a child's cleanup); the cascade finishes, so the
// other child is gone before its own entry and never reads null (1.6.1: a child whose own cleanup threw stayed live and added its TypeError after K). An
// unrelated effect after the owner throws Q. Spec: one AggregateError of exactly [K, Q].
// Control (the call line stripped): the child's entry runs FIRST, so its TypeError comes before K: [TypeError, K, Q].
// ---------------------------------------------------------------------------------------------------------------------------------------
function shapeA7(L) {
    const r = L.createRegistry({ maxNodes: 256, maxLinks: 1024, onCapacityExceeded: 'grow' });
    const on = r.signal(true), u = r.signal({ v: 1 });
    r.effect(() => { if (on()) { r.effect(() => { void u().v; }); r.effect(() => { r.onCleanup(() => { throw new Error('K'); }); }); } });
    r.effect(() => { if (!on()) throw new Error('Q'); });
    let caught = null;
    try { r.batch(() => { u.set(null); on.set(false); }); } catch (e) { caught = e; }
    return caught instanceof AggregateError ? caught.errors.map((e) => e instanceof TypeError ? "TypeError" : e.message) : "not an AggregateError: " + caught;
}
describe("A7-BOTHTHROW: the owner's K and a later effect's Q in one flush", () => {
    it("A7-BOTHTHROW: AggregateError with errors exactly [K, Q], nothing of the doomed child", () => assert.deepEqual(shapeA7(ME), ["K", "Q"]));
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// A6 MUST-FAIL: the same rows on (a) the live Signal.js minus its call line, (b) the frozen 1ba7a831 fixture.
// ---------------------------------------------------------------------------------------------------------------------------------------
function redSet(L) {
    const red = {}, rest = [];
    for (const def of ROWS) {
        const o = runRow(L, def);
        if (JSON.stringify(o.got) !== JSON.stringify(expectOf(def))) red[def.id] = o.got; else rest.push(def.id);
    }
    return { red, rest };
}
async function loadStripped() {
    const text = readFileSync(ENGINE_PATH, "utf8");
    const n = (text.match(CALL_RE) || []).length;
    assert.equal(n, 1, "the flushEffects call line must match exactly once, matched " + n);
    const stripped = text.replace(CALL_RE, "");
    assert.equal(stripped.length < text.length, true);
    assert.equal((stripped.match(CALL_RE) || []).length, 0);
    const parts = stripped.split(WATCH_LINE);
    assert.equal(parts.length, 2, "Watch re-export line matched " + (parts.length - 1) + " times");
    const dir = mkdtempSync(join(tmpdir(), "fgl1-nocall-"));
    const file = join(dir, "Signal.js");
    writeFileSync(file, parts[0] + parts[1], "utf8");
    return { L: await import(pathToFileURL(file).href), file };
}
describe("A6-MUSTFAIL: without the call line exactly the 24 A6 + H1b rows go red, each equal to the base golden", () => {
    it("A6-MUSTFAIL fixture identity: frozen base is 1ba7a831 and carries no call line / no runQueuedOwners", () => {
        assert.equal(sha8(BASE_PATH), "1ba7a831");
        const t = readFileSync(BASE_PATH, "utf8");
        assert.equal((t.match(CALL_RE) || []).length, 0);
        assert.equal(t.includes("runQueuedOwners"), false);
    });
    it("A6-MUSTFAIL live Signal.js minus the call line (mkdtemp copy): red set is exactly the 24 rows; red outputs deepEqual the base goldens", async () => {
        const { L, file } = await loadStripped();
        assert.notEqual(L, ME);
        try {
        const { red, rest } = redSet(L);
        assert.deepEqual(Object.keys(red).sort(), A6_RED);
        for (const id of A6_RED) assert.deepStrictEqual(red[id], BASE_RED[id], id);
        assert.equal(rest.length, ROWS.length - A6_RED.length);
        // A7 control on the same build: the child runs before its owner
        assert.deepEqual(shapeA7(L), ["TypeError", "K", "Q"]);
        } finally { rmSync(join(file, ".."), { recursive: true, force: true }); }
    });
    it("A6-MUSTFAIL frozen 1ba7a831: the same 24 rows go red with the same base goldens", () => {
        const { red, rest } = redSet(BASE);
        assert.deepEqual(Object.keys(red).sort(), A6_RED);
        for (const id of A6_RED) assert.deepStrictEqual(red[id], BASE_RED[id], id);
        assert.equal(rest.length, ROWS.length - A6_RED.length);
        assert.deepEqual(shapeA7(BASE), ["TypeError", "K", "Q"]);
    });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// A8-GC / A9-RETAIN: children.
// ---------------------------------------------------------------------------------------------------------------------------------------
function child(flags, mode, args) {
    const r = spawnSync(process.execPath, [...flags, "--max-old-space-size=256", CHILD_PATH, mode, JSON.stringify(args)],
        { encoding: "utf8", timeout: 240000, killSignal: "SIGKILL", maxBuffer: 1 << 24, env: process.platform === "win32" ? process.env : {} });
    assert.equal(r.error, undefined, "child spawn error: " + (r.error && r.error.message));
    assert.equal(r.signal, null, "child killed by signal " + r.signal + ": " + r.stderr);
    assert.equal(r.status, 0, "child exit " + r.status + ": " + r.stderr + r.stdout);
    return JSON.parse(r.stdout.trim().split("\n").pop());
}
describe("A8-GC: the walk-only path allocates nothing", () => {
    it("A8-GC chain O -> M -> C, only C's dep written, 100000 flushes: maxMajor 0, |slope| < 0.05 B/op; the transient plant reads >= 16 B/op", () => {
        const o = child(["--expose-gc", "--single-threaded", "--min-semi-space-size=16"], "gc", { path: ENGINE_PATH, flushes: 100000, windows: 10 });
        // slope = least-squares B/op of used heap against cumulative flushes, NET of the empty-step lane (the checkpoint driver's own allocation)
        const eng = o.eng.slope - o.base.slope, plant = o.ctl.slope - o.base.slope;
        console.log("# REPORTED A8 slope B/op: base " + o.base.slope + " engine raw " + o.eng.slope + " net " + eng + " plant net " + plant + " scavenges " + o.eng.scav + "/" + o.ctl.scav + "/" + o.base.scav);
        assert.equal(o.eng.flushes, 100000);
        assert.equal(o.eng.maxMajor, 0);
        assert.equal(o.ctl.maxMajor, 0);
        assert.equal(o.base.scav, 0, "a scavenge inside the base window voids the slope");
        assert.equal(o.eng.scav, 0, "a scavenge inside the measured window voids the slope");
        assert.equal(o.ctl.scav, 0, "a scavenge inside the plant window voids the slope");
        assert.ok(Math.abs(eng) < 0.05, "engine net slope " + eng);
        assert.ok(plant >= 16, "transient plant net slope " + plant + " < 16 B/op (the lane is blind)");
    });
    it("A8-GC the child refuses to measure without --single-threaded (exit 3)", () => {
        const r = spawnSync(process.execPath, ["--expose-gc", CHILD_PATH, "gc", JSON.stringify({ path: ENGINE_PATH, flushes: 1000, windows: 2 })], { encoding: "utf8", timeout: 60000, killSignal: "SIGKILL" });
        assert.equal(r.error, undefined); assert.equal(r.signal, null);
        assert.equal(r.status, 3);
    });
});
describe("A9-RETAIN: queued owner chains disposed through the root are released", () => {
    const LEAK = import.meta.resolve("@zakkster/lite-leak");
    it("A9-RETAIN [dispose-in-batch pin, entries stale, no walk] 1000 cycles createRoot O -> M -> C all queued, dispose root, maxNodes 64 'throw': tracker.size() 0, snapshot().nodes length unchanged", () => {
        const o = child(["--expose-gc"], "ret", { path: ENGINE_PATH, leak: LEAK, cycles: 1000, leakOne: false });
        assert.equal(o.thrownAt, null, "capacity threw: " + o.thrownMsg);
        assert.equal(o.cycles, 1000);
        assert.equal(o.trackerLeft, 0);
        assert.equal(o.after, o.before);
    });
    it("A9-RETAIN [dispose-in-batch pin] control: one undisposed signal per cycle throws (capacity) before cycle 64", () => {
        const o = child(["--expose-gc"], "ret", { path: ENGINE_PATH, leak: LEAK, cycles: 1000, leakOne: true });
        assert.ok(o.thrownAt !== null && o.thrownAt < 64, "thrownAt " + o.thrownAt);
    });
    // A9-WALK: the queued chain is flushed (C's dep written first, so C's entry heads the queue and runQueuedOwners walks), THEN the root is disposed.
    // Proof it walks, from the spec (owner first, each at most once): cycle 0 runs O M C at creation, then after the batch O re-runs FIRST and re-creates
    // M and C (the stale M / C entries are skipped): "O,M,C,|,O,M,C"; the old code runs C first. O runs = 1000 creations + 1000 re-runs = 2000.
    it("A9-WALK 1000 cycles createRoot O -> M -> C all queued, flush (the walk runs O first), THEN dispose root, maxNodes 64 'throw': tracker.size() 0, snapshot().nodes length unchanged", () => {
        const o = child(["--expose-gc"], "ret", { path: ENGINE_PATH, leak: LEAK, cycles: 1000, leakOne: false, walk: true });
        assert.equal(o.firstOrder, "O,M,C,|,O,M,C");
        assert.equal(o.oRuns, 2000);
        assert.equal(o.thrownAt, null, "capacity threw: " + o.thrownMsg);
        assert.equal(o.cycles, 1000);
        assert.equal(o.trackerLeft, 0);
        assert.equal(o.after, o.before);
    });
    it("A9-WALK control: one undisposed signal per cycle throws (capacity) before cycle 64", () => {
        const o = child(["--expose-gc"], "ret", { path: ENGINE_PATH, leak: LEAK, cycles: 1000, leakOne: true, walk: true });
        assert.ok(o.thrownAt !== null && o.thrownAt < 64, "thrownAt " + o.thrownAt);
    });
});
