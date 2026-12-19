// review4 hunt rows 2 (untimed). node hunt2.mjs <Signal.js>
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 60);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
const st = (r) => { const s = r.stats(); return 'live ' + s.activeNodes + ' links ' + s.activeLinks; };
// DISPOBS: C1's bracket: a thunk-run effect E's body calls dispose(h); h's cleanup writes x; F on x has a sync
// scheduler that reads p. Does E pick up a dependency on p?
row('DISPOBS', () => {
    const r = createRegistry(), t = r.signal(0), x = r.signal(0), p = r.signal(0), pend = []; let er = 0, fr = 0, h = null;
    r.effect(() => { t(); er++; if (h !== null) { r.dispose(h); h = null; } }, { scheduler: (th) => pend.push(th) });
    r.effect(() => { x(); fr++; }, { scheduler: (run) => { p(); run(); } });
    while (pend.length) pend.shift()();
    h = r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); });
    t.set(1); while (pend.length) pend.shift()();
    const b = er; p.set(1); const pq = pend.length; while (pend.length) pend.shift()();
    return 'E queued by p.set ' + pq + ' E runs after p.set ' + (er - b) + ' F runs ' + fr + ' ' + st(r);
});
// DISPOUTER: k re-runs inside k2's body (top-level read of k2); k's child cleanup writes x; F on x disposes k2;
// k2's body then reads y. Links / live after, and does a y write re-run anything?
row('DISPOUTER', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0), x = r.signal(0), y = r.signal(0); let k2runs = 0, k2h = null, fr = 0;
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); }); return s.peek(); });
    const k2 = r.computed(() => { t(); k2runs++; const v = k(); y(); return v; });
    r.effect(() => { if (x() > 0 && k2h !== null) { fr++; const h = k2h; k2h = null; r.dispose(h); } });
    k2(); k2h = k2; r.batch(() => { t.set(1); s.set(1); });
    let e = 'none', v; try { v = k2(); } catch (y2) { e = em(y2); }
    const a = st(r); y.set(1);
    return 'read ' + e + ' v ' + v + ' F ' + fr + ' | after ' + a + ' | after y.set ' + st(r);
});
// DISPOUTERT: same with the outer frame a thunk-run effect E (disposed by F); E then reads y
row('DISPOUTERT', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0), x = r.signal(0), y = r.signal(0), pend = []; let er = 0, eh = null, fr = 0;
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); }); return s.peek(); });
    eh = r.effect(() => { t(); er++; k(); y(); }, { scheduler: (th) => pend.push(th) });
    r.effect(() => { if (x() > 0 && eh !== null) { fr++; const h = eh; eh = null; r.dispose(h); } });
    while (pend.length) pend.shift()();
    r.batch(() => { t.set(1); s.set(1); });
    let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y2) { e = em(y2); }
    const a = st(r); y.set(1); const q = pend.length;
    return 'drain ' + e + ' F ' + fr + ' | after ' + a + ' | y.set pend ' + q + ' ' + st(r);
});
