// F-LATE-1 gate rows written from the SPEC (not ported from a research kernel). node rows-new.mjs <Signal.js>
// Prints one "<id> <trace>" line per row. Expected values: test/144-f-late-1-dispose.test.mjs (derived there from the spec).
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 60);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
const live = (r) => r.stats().activeNodes;
// SNAPCF: snapshot() from an effect run BY the closing flush of a top-level dispose: the dispose itself is over (disposeDepth 0),
// the flush is running -> the generic text, not "(dispose in progress)".
row('SNAPCF', () => {
    const r = createRegistry(), x = r.signal(0); let m = 'none';
    const h = r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); });
    r.effect(() => { if (x() === 1) { try { r.snapshot(); } catch (e) { m = e.message.replace('[lite-signal] snapshot: graph not settled ', ''); } } });
    r.dispose(h);
    return m;
});
// RESTORE: a computed disposes an effect at top level (closing flush runs shielded, no observer), THEN reads s: the observer is
// restored (gen-checked), so s is a dep of the computed and an s write recomputes it.
row('RESTORE', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0); let runs = 0;
    const h = r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); });
    r.effect(() => { x(); });
    const k = r.computed(() => { runs++; if (runs === 1) r.dispose(h); return s(); });
    k(); const r0 = runs; s.set(1); const v = k();
    return 'k runs after s.set ' + (runs - r0) + ' v ' + v + ' live ' + live(r);
});
// RESTORET: as RESTORE, but the closing flush THROWS (E throws Y on the cleanup's write): the restore still happens (finally).
row('RESTORET', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0); let runs = 0, de = 'none';
    const h = r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); });
    r.effect(() => { if (x() > 0) throw new Error('Y'); });
    const k = r.computed(() => { runs++; if (runs === 1) { try { r.dispose(h); } catch (e) { de = em(e); } } return s(); });
    k(); const r0 = runs; s.set(1); const v = k();
    return 'dispose ' + de + ' k runs after s.set ' + (runs - r0) + ' v ' + v;
});
// RESTOREOWN: a top-level effect P disposes h (closing flush, no owner), THEN creates a child: the owner is restored, so the child
// belongs to P and dies with it (a write to its dep after P is disposed runs nothing).
row('RESTOREOWN', () => {
    const r = createRegistry(), y = r.signal(0), x = r.signal(0); let ch = 0;
    const h = r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); });
    r.effect(() => { x(); });
    const P = r.effect(() => { r.dispose(h); r.effect(() => { y(); ch++; }); });
    const c0 = ch; P(); y.set(1);
    return 'child first runs ' + c0 + ' child runs after owner disposed ' + (ch - c0) + ' live ' + live(r);
});
// FLUSHREV-G / FLUSHREV-O: a dispose / owner cascade reached INSIDE a flush is NOT bracketed (the bracket would open a batch whose
// write-then-revert (s = 1; s = 0) reverts s by its pre-batch value: no bump). Outside the bracket each write bumps s, so C (reads s)
// recomputes. Kills a guard that drops `|| isFlushing` (disposeGuarded) / `&& !isFlushing` (disposeOwned's top test).
const flushRev = (r, s) => {
    const o = { c: 0, f: 0 };
    const C = r.computed(() => { o.c++; return s() * 1; });
    r.effect(() => { C(); o.f++; });
    return o;
};
row('FLUSHREV-G', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0);
    const X = r.effect(() => { r.onCleanup(() => { s.set(1); s.set(0); }); });
    const o = flushRev(r, s); const c0 = o.c, f0 = o.f;
    r.effect(() => { if (t() === 1) r.dispose(X); });
    t.set(1);
    return 'C runs ' + (o.c - c0) + ' F runs ' + (o.f - f0) + ' s ' + s.peek();
});
row('FLUSHREV-O', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0);
    r.effect(() => { t(); r.effect(() => { r.onCleanup(() => { s.set(1); s.set(0); }); }); });
    const o = flushRev(r, s); const c0 = o.c, f0 = o.f;
    t.set(1);
    return 'C runs ' + (o.c - c0) + ' F runs ' + (o.f - f0) + ' s ' + s.peek();
});
// EPOCH-G / EPOCH-O: a cleanup write-then-revert (s = 7; s = 5) inside the closing bracket of a top-level dispose (G) / owner
// re-run (O) must advance the batch epoch: s is back to its pre-bracket value 5 only AFTER the bracket's writes, so C (reads s) is
// not recomputed and F does not run. Kills a bracket that opens WITHOUT a fresh epoch (GUARDNOEPOCH / OWNNOEPOCH).
row('EPOCH-G', () => {
    const r = createRegistry(), s = r.signal(0); let c = 0, f = 0;
    const C = r.computed(() => { c++; return s(); });
    r.effect(() => { f++; C(); });
    r.batch(() => { s.set(5); });
    const c0 = c, f0 = f;
    const h = r.effect(() => { r.onCleanup(() => { s.set(7); s.set(5); }); });
    r.dispose(h);
    return 'C runs ' + (c - c0) + ' F runs ' + (f - f0) + ' s ' + s.peek();
});
row('EPOCH-O', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0); let c = 0, f = 0;
    const C = r.computed(() => { c++; return s(); });
    r.effect(() => { f++; C(); });
    const P = r.computed(() => { t(); r.effect(() => { r.onCleanup(() => { s.set(7); s.set(5); }); }); return 1; });
    P();
    r.batch(() => { s.set(5); t.set(1); });
    const c0 = c, f0 = f;
    P();
    return 'C runs ' + (c - c0) + ' F runs ' + (f - f0) + ' s ' + s.peek();
});
// NOGEN-O: a computed disposes an effect at top level; the closing flush runs an effect that disposes the computed itself, so the
// saved observer is stale (gen changed): it must NOT be restored, and reset() afterwards must see no observer (it names the open body; snapshot() refuses any running body, #53). Kills NOGENOBS.
row('NOGEN-O', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0); let k, m = 'none';
    const h = r.effect(() => { r.onCleanup(() => { x.set(1); }); });
    r.effect(() => { if (x() === 1) r.dispose(k); });
    k = r.computed(() => { r.dispose(h); s(); try { r.reset(); m = 'reset ok'; } catch (e) { m = 'reset: ' + (/\(untrack\)/.test(e.message) ? 'no observer' : 'observer LEFT'); } return 1; });
    k();
    const st = r.stats();
    return m + ' links ' + st.activeLinks + ' live ' + st.activeNodes;
});
// BT-W / BT2-W: rows-c1 BT / BT2 plus a bystander effect on q, written after the throwing dispose, and a reset(): the bracket must
// be closed (the q write flushes, reset is not refused). Kills GUARDORDER's throw arm (bracket left open); LATE-G covers the
// non-throw arm.
const bystander = (r) => {
    const q = r.signal(0); let qr = 0;
    r.effect(() => { q(); qr++; });
    return () => { const q0 = qr; q.set(1); let rs = 'reset ok'; try { r.reset(); } catch (e) { rs = 'reset THROW ' + em(e).slice(14); } return ' q runs after write ' + (qr - q0) + ' ' + rs; };
};
row('BT-W', () => {
    const r = createRegistry(), s = r.signal(0); let e2 = 0;
    r.effect(() => { if (s() === 1) { e2++; throw new Error('Y'); } });
    const d = r.effect(() => { r.onCleanup(() => { s.set(1); throw new Error('X'); }); });
    const w = bystander(r);
    let got = 'none'; try { d(); } catch (e) { got = em(e); }
    return 'got ' + got + ' e2 ' + e2 + w();
});
row('BT2-W', () => {
    const r = createRegistry(), s = r.signal(0); let e2 = 0;
    r.effect(() => { if (s() === 1) { e2++; throw new Error('Y'); } });
    const d = r.effect(() => { r.onCleanup(() => { s.set(1); }); });
    const w = bystander(r);
    let got = 'none'; try { d(); } catch (e) { got = em(e); }
    return 'got ' + got + ' e2 ' + e2 + w();
});
// OWN-BT / OWN-T1: the owner-cascade bracket under a throwing child cleanup. OWN-BT: the cleanup writes x then throws X, an effect
// on x throws Y (Q4 (a): Y wins); OWN-T1: the cleanup throws X only. The bracket must close either way (later write flushes, reset ok).
row('OWN-BT', () => {
    const r = createRegistry(), x = r.signal(0), t = r.signal(0), q = r.signal(0); let fr = 0, qr = 0;
    r.effect(() => { if (x() > 0) { fr++; throw new Error('Y'); } });
    r.effect(() => { q(); qr++; });
    const k = r.computed(() => { t(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); throw new Error('X'); }); }); return 1; });
    k(); t.set(1);
    let got = 'none'; try { const v = k(); got = 'v ' + v; } catch (e) { got = em(e); }
    const q0 = qr; q.set(1);
    return 'got ' + got + ' F ' + fr + ' q runs after write ' + (qr - q0) + ' live ' + r.stats().activeNodes;
});
row('OWN-T1', () => {
    const r = createRegistry(), t = r.signal(0), q = r.signal(0); let qr = 0;
    r.effect(() => { q(); qr++; });
    const k = r.computed(() => { t(); r.effect(() => { r.onCleanup(() => { throw new Error('X'); }); }); return 1; });
    k(); t.set(1);
    let got = 'none'; try { const v = k(); got = 'v ' + v; } catch (e) { got = em(e); }
    const q0 = qr; q.set(1);
    let rs = 'none'; try { r.reset(); rs = 'reset ok'; } catch (e) { rs = 'reset THROW ' + em(e).slice(14); }
    return 'got ' + got + ' q runs after write ' + (qr - q0) + ' ' + rs;
});
// LATE-G / LATE-O (review 2): the closing flush runs with the bracket CLOSED; kills a close that flushes before batchDepth = 0
// even with batchDepth = 0 kept in a finally (GUARDLATEFIN / OWNLATEFIN). An effect run BY the closing flush does a write-then-
// revert of s: outside any bracket C recomputes once (as FLUSHREV-G / -O); inside a still-open bracket the revert would hide it.
row('LATE-G', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0);
    const o = flushRev(r, s); const c0 = o.c, f0 = o.f;
    r.effect(() => { if (x() === 1) { s.set(1); s.set(0); } });
    const h = r.effect(() => { r.onCleanup(() => { x.set(1); }); });
    r.dispose(h);
    return 'C runs ' + (o.c - c0) + ' F runs ' + (o.f - f0) + ' s ' + s.peek();
});
row('LATE-O', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0), t = r.signal(0);
    const o = flushRev(r, s);
    r.effect(() => { if (x() === 1) { s.set(1); s.set(0); } });
    const P = r.computed(() => { t(); r.effect(() => { r.onCleanup(() => { x.set(1); }); }); return 1; });
    P(); t.set(1);
    const c0 = o.c, f0 = o.f;
    P();
    return 'C runs ' + (o.c - c0) + ' F runs ' + (o.f - f0) + ' s ' + s.peek();
});
