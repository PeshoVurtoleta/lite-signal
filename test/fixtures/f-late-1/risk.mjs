// F-LATE-1 rung 4 C16 risk rows (untimed, INFO: compare base / C1 / C16). node risk.mjs <Signal.js>
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 40);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
// CK: top-level read of computed k; its re-eval disposes child C whose cleanup writes x; effect E reads x AND k.
row('CK', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0), log = [];
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); log.push('cl'); }); }); log.push('k'); return s.peek(); });
    r.effect(() => { x(); let v; try { v = k(); } catch (e) { v = 'ERR:' + em(e); } log.push('E' + v); });
    log.length = 0; s.set(1); let e = 'none'; let v; try { v = k(); } catch (y) { e = em(y); }
    return 'read ' + e + ' v ' + v + ' log ' + log.join(',') + ' live ' + r.stats().activeNodes;
});
// CE: same, but E throws Y when x moves: does the computed read surface Y?
row('CE', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0), log = [];
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); log.push('cl'); }); }); log.push('k'); return s.peek(); });
    r.effect(() => { if (x() > 0) { log.push('E-throws'); throw new Error('Y'); } });
    k(); log.length = 0; s.set(1); let e = 'none'; let v; try { v = k(); } catch (y) { e = em(y); }
    let e2 = 'none', v2; try { v2 = k(); } catch (y) { e2 = em(y); }
    return 'read ' + e + ' v ' + v + ' | reread ' + e2 + ' v ' + v2 + ' log ' + log.join(',') + ' live ' + r.stats().activeNodes;
});
// SR: owner effect O (deferred scheduler) reads x; its child's cleanup writes x; drain O's thunk at top level.
row('SR', () => {
    const r = createRegistry(), t = r.signal(0), x = r.signal(0), pend = []; let runs = 0;
    r.effect(() => { t(); x(); runs++; r.effect(() => { r.onCleanup(() => { if (x.peek() < 3) x.set(x.peek() + 1); }); }); }, { scheduler: (th) => pend.push(th) });
    let n = 0; while (pend.length && n++ < 20) pend.shift()();
    const r0 = runs; t.set(1); n = 0; let e = 'none'; try { while (pend.length && n++ < 20) pend.shift()(); } catch (y) { e = em(y); }
    return 'drain ' + e + ' owner runs ' + (runs - r0) + ' x ' + x.peek() + ' pending ' + pend.length + ' live ' + r.stats().activeNodes;
});
// SRC: computed owner k reads x; its child's cleanup writes x; top-level read after s moves.
row('SRC', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0); let runs = 0;
    const k = r.computed(() => { s(); x(); runs++; r.effect(() => { r.onCleanup(() => { if (x.peek() < 3) x.set(x.peek() + 1); }); }); return x.peek(); });
    k(); const r0 = runs; s.set(1); let e = 'none', v; try { v = k(); } catch (y) { e = em(y); }
    let v2; try { v2 = k(); } catch (y) { v2 = 'ERR'; }
    return 'read ' + e + ' v ' + v + ' reread ' + v2 + ' k runs ' + (runs - r0) + ' x ' + x.peek() + ' live ' + r.stats().activeNodes;
});
