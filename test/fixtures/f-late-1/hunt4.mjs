// r15 rows 4: gen-safe restore after disposeGuarded's closing flush. node hunt4.mjs <Signal.js>
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 70);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
const st = (r) => { const s = r.stats(); return 'live ' + s.activeNodes + ' links ' + s.activeLinks; };
// DISPRECYC (k): k2's body calls dispose(h); h's cleanup writes x; F on x disposes k2 and creates q (the freed slot
// may be reused); k2's body then reads y. Does q pick up y?
for (const mk of ['computed', 'memo-effect']) row('DISPRECYC-' + mk, () => {
    const r = createRegistry(), t = r.signal(0), x = r.signal(0), y = r.signal(0); let k2h = null, h = null, fr = 0, qr = 0, q = null, n = 0;
    const F = () => { if (x() > 0 && k2h !== null) { fr++; const a = k2h; k2h = null; r.dispose(a); for (let i = 0; i < 4; i++) { const c = r.computed(() => { qr++; y.peek(); return i; }); c(); if (i === 0) q = c; } } };
    let k2;
    if (mk === 'computed') k2 = r.computed(() => { t(); n++; if (h !== null) { const a = h; h = null; r.dispose(a); } y(); return n; });
    else k2 = r.effect(() => { t(); n++; if (h !== null) { const a = h; h = null; r.dispose(a); } y(); });
    r.effect(F);
    if (mk === 'computed') k2();
    k2h = k2; h = r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); });
    t.set(1); let e = 'none'; try { if (mk === 'computed') k2(); } catch (y2) { e = em(y2); }
    const b = qr, a = st(r); y.set(1); return 'read ' + e + ' F ' + fr + ' | after ' + a + ' | q runs on y.set ' + (qr - b) + ' ' + st(r);
});
// DISPRECYC-thunk: same with k2 a thunk-run effect
row('DISPRECYC-thunk', () => {
    const r = createRegistry(), t = r.signal(0), x = r.signal(0), y = r.signal(0), pend = []; let eh = null, h = null, fr = 0, qr = 0;
    eh = r.effect(() => { t(); if (h !== null) { const a = h; h = null; r.dispose(a); } y(); }, { scheduler: (th) => pend.push(th) });
    r.effect(() => { if (x() > 0 && eh !== null) { fr++; const a = eh; eh = null; r.dispose(a); for (let i = 0; i < 4; i++) { const c = r.computed(() => { qr++; y.peek(); return i; }); c(); } } });
    while (pend.length) pend.shift()();
    h = r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); });
    t.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y2) { e = em(y2); }
    const b = qr, a = st(r); y.set(1); return 'drain ' + e + ' F ' + fr + ' | after ' + a + ' | q runs on y.set ' + (qr - b) + ' ' + st(r);
});
