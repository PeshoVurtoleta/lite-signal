// r15 rows for C17 (untimed). node hunt3.mjs <Signal.js>
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 70);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
const st = (r) => { const s = r.stats(); return 'live ' + s.activeNodes + ' links ' + s.activeLinks; };
const tr = (f) => { try { f(); return 'ok'; } catch (e) { return 'THROW ' + em(e); } };
// RECYC: DISPOUTER + F creates computed q right after disposing k2 (k2's slot may be reused); k2's body then reads y.
// Does q pick up y (gen-safe restore of the closing flush's saved observer)?
row('RECYC', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0), x = r.signal(0), y = r.signal(0); let k2h = null, fr = 0, qr = 0, q = null;
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); }); return s.peek(); });
    const k2 = r.computed(() => { t(); const v = k(); y(); return v; });
    r.effect(() => { if (x() > 0 && k2h !== null) { fr++; const h = k2h; k2h = null; r.dispose(h); q = r.computed(() => { qr++; return 1; }); } });
    k2(); k2h = k2; r.batch(() => { t.set(1); s.set(1); });
    let e = 'none'; try { k2(); } catch (y2) { e = em(y2); }
    q(); const b = qr, a = st(r); y.set(1); q();
    return 'read ' + e + ' F ' + fr + ' | after ' + a + ' | q runs on y.set ' + (qr - b) + ' ' + st(r);
});
// RECYCT: thunk-run outer effect E disposed by F, which creates q; E's body then reads y
row('RECYCT', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0), x = r.signal(0), y = r.signal(0), pend = []; let eh = null, fr = 0, qr = 0, q = null;
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); }); return s.peek(); });
    eh = r.effect(() => { t(); k(); y(); }, { scheduler: (th) => pend.push(th) });
    r.effect(() => { if (x() > 0 && eh !== null) { fr++; const h = eh; eh = null; r.dispose(h); q = r.computed(() => { qr++; return 1; }); } });
    while (pend.length) pend.shift()();
    r.batch(() => { t.set(1); s.set(1); });
    let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y2) { e = em(y2); }
    q(); const b = qr, a = st(r); y.set(1); q();
    return 'drain ' + e + ' F ' + fr + ' | after ' + a + ' | q runs on y.set ' + (qr - b) + ' ' + st(r);
});
// BATCHRESET: after a top-level owner re-run (computed read), reset() / snapshot() inside a user batch() must still refuse
row('BATCHRESET', () => {
    const r = createRegistry(), s = r.signal(0);
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => {}); }); return s.peek(); });
    k(); s.set(1); k();
    let a = 'n/a', b = 'n/a'; r.batch(() => { a = tr(() => r.reset()); b = tr(() => r.snapshot()); });
    return 'reset ' + a + ' | snapshot ' + b + ' ' + st(r);
});
// RESETT: thunk-run owner effect; the child's cleanup calls reset()
row('RESETT', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let rs = 'n/a';
    r.effect(() => { s(); r.effect(() => { r.onCleanup(() => { rs = tr(() => r.reset()); }); }); }, { scheduler: (th) => pend.push(th) });
    while (pend.length) pend.shift()();
    s.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y) { e = em(y); }
    return 'reset ' + rs + ' | drain ' + e + ' ' + st(r);
});
// DESTROY: top-level computed re-run; the child's cleanup calls destroy()
row('DESTROY', () => {
    const r = createRegistry(), s = r.signal(0); let rs = 'n/a';
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { rs = tr(() => r.destroy()); }); }); return s.peek(); });
    k(); s.set(1); let e = 'none', v; try { v = k(); } catch (y) { e = em(y); }
    let after = 'n/a'; try { const z = r.signal(3); after = 'new signal ' + z(); } catch (y) { after = 'THROW ' + em(y); }
    return 'destroy ' + rs + ' | read ' + e + ' v ' + v + ' | ' + after;
});
// DESTROYT: thunk-run owner effect; the child's cleanup calls destroy()
row('DESTROYT', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let rs = 'n/a';
    r.effect(() => { s(); r.effect(() => { r.onCleanup(() => { rs = tr(() => r.destroy()); }); }); }, { scheduler: (th) => pend.push(th) });
    while (pend.length) pend.shift()();
    s.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y) { e = em(y); }
    let after = 'n/a'; try { const z = r.signal(3); after = 'new signal ' + z(); } catch (y) { after = 'THROW ' + em(y); }
    return 'destroy ' + rs + ' | drain ' + e + ' | ' + after;
});
// RESETW: reset() from the cleanup, then the same cleanup writes a fresh signal created after the reset, read by a fresh effect
row('RESETW', () => {
    const r = createRegistry(), s = r.signal(0); let rs = 'n/a', er = 0, z = null;
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { rs = tr(() => r.reset()); if (z === null) { z = r.signal(0); r.effect(() => { z(); er++; }); z.set(1); } }); }); return s.peek(); });
    k(); s.set(1); let e = 'none'; try { k(); } catch (y) { e = em(y); }
    return 'reset ' + rs + ' | read ' + e + ' | E runs ' + er + ' ' + st(r);
});
