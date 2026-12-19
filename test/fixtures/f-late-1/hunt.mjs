// review4 hunt rows (untimed). node hunt.mjs <Signal.js>
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 60);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
// SNAP: top-level computed re-run; the child's cleanup calls snapshot()
row('SNAP', () => {
    const r = createRegistry(), s = r.signal(0); let snap = 'n/a';
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { try { r.snapshot(); snap = 'ok'; } catch (e) { snap = 'THROW ' + em(e); } }); }); return s.peek(); });
    k(); s.set(1); let e = 'none', v; try { v = k(); } catch (y) { e = em(y); }
    return 'snap ' + snap + ' | read ' + e + ' v ' + v + ' live ' + r.stats().activeNodes;
});
// SNAPT: thunk-run owner effect; the child's cleanup calls snapshot()
row('SNAPT', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let snap = 'n/a';
    r.effect(() => { s(); r.effect(() => { r.onCleanup(() => { try { r.snapshot(); snap = 'ok'; } catch (e) { snap = 'THROW ' + em(e); } }); }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    s.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y) { e = em(y); }
    return 'snap ' + snap + ' | drain ' + e + ' live ' + r.stats().activeNodes;
});
// RESET: the child's cleanup calls reset() during a top-level computed re-run
row('RESET', () => {
    const r = createRegistry(), s = r.signal(0); let rs = 'n/a';
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { try { r.reset(); rs = 'ok'; } catch (e) { rs = 'THROW ' + em(e); } }); }); return s.peek(); });
    k(); s.set(1); let e = 'none', v; try { v = k(); } catch (y) { e = em(y); }
    return 'reset ' + rs + ' | read ' + e + ' v ' + v + ' live ' + r.stats().activeNodes;
});
// SCHEDOBS: k re-runs inside k2's body (top-level read of k2); k's child cleanup writes x; F on x has a sync
// scheduler that reads p. Does k2 pick up a dependency on p?
row('SCHEDOBS', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0), x = r.signal(0), p = r.signal(0); let k2runs = 0, fr = 0;
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); }); return s.peek(); });
    const k2 = r.computed(() => { t(); k2runs++; return k(); });
    r.effect(() => { x(); fr++; }, { scheduler: (run) => { p(); run(); } });
    k2(); r.batch(() => { t.set(1); s.set(1); }); k2();
    const b = k2runs; p.set(1); k2();
    return 'k2 runs after p.set ' + (k2runs - b) + ' F runs ' + fr + ' x ' + x.peek() + ' live ' + r.stats().activeNodes;
});
// SCHEDOBST: same, the outer frame is a thunk-run effect E whose body reads k
row('SCHEDOBST', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0), x = r.signal(0), p = r.signal(0), pend = []; let er = 0, fr = 0;
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); }); }); return s.peek(); });
    r.effect(() => { t(); er++; k(); }, { scheduler: (th) => pend.push(th) });
    r.effect(() => { x(); fr++; }, { scheduler: (run) => { p(); run(); } });
    while (pend.length) pend.shift()();
    r.batch(() => { t.set(1); s.set(1); }); while (pend.length) pend.shift()();
    const b = er; p.set(1); const pq = pend.length; while (pend.length) pend.shift()();
    return 'E queued by p.set ' + pq + ' E runs after p.set ' + (er - b) + ' F runs ' + fr + ' live ' + r.stats().activeNodes;
});
// CK2: an effect flushed by the cascade reads the COMPUTING owner k untracked
row('CK2', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0), log = [];
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); log.push('cl'); }); }); log.push('k'); return s.peek(); });
    r.effect(() => { x(); let v; try { v = r.untrack(() => k()); } catch (e) { v = 'ERR:' + em(e).slice(0, 20); } log.push('E' + v); });
    log.length = 0; s.set(1); let e = 'none', v; try { v = k(); } catch (y) { e = em(y); }
    let e2 = 'none', v2; try { v2 = k(); } catch (y) { e2 = em(y); }
    return 'read ' + e + ' v ' + v + ' | reread ' + e2 + ' v ' + v2 + ' log ' + log.join(',') + ' live ' + r.stats().activeNodes;
});
// THROWT: thunk-run owner O reads x; its child's cleanup writes x; F on x throws Y
row('THROWT', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0), pend = [], log = []; let orun = 0;
    r.effect(() => { s(); x(); orun++; r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); log.push('cl'); }); }); }, { scheduler: (t) => pend.push(t) });
    r.effect(() => { if (x() > 0) { log.push('F-throws'); throw new Error('Y'); } });
    while (pend.length) pend.shift()();
    const o0 = orun; s.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y) { e = em(y); }
    return 'drain ' + e + ' O runs ' + (orun - o0) + ' pend ' + pend.length + ' log ' + log.join(',') + ' live ' + r.stats().activeNodes;
});
// NEVERRAN: never-run deferred effect d; runWithOwner(d) child whose cleanup writes x; F on x throws Y; drain d's first run
row('NEVERRAN', () => {
    const r = createRegistry(), x = r.signal(0), pend = [], log = []; let body = 0;
    const d = r.effect(() => { body++; log.push('body'); }, { scheduler: (t) => pend.push(t) });
    r.runWithOwner(d, () => r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); log.push('cl'); }); }));
    r.effect(() => { if (x() > 0) { log.push('F-throws'); throw new Error('Y'); } });
    let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y) { e = (y instanceof AggregateError ? 'AGG[' + y.errors.map(em).join(';') + '] ' : '') + em(y); }
    return 'drain ' + e + ' body ' + body + ' log ' + log.join(',') + ' live ' + r.stats().activeNodes;
});
// NEVERRAN-OK: same, F logs instead of throwing (order)
row('NEVERRAN-OK', () => {
    const r = createRegistry(), x = r.signal(0), pend = [], log = []; let body = 0;
    const d = r.effect(() => { body++; log.push('body'); }, { scheduler: (t) => pend.push(t) });
    r.runWithOwner(d, () => r.effect(() => { r.onCleanup(() => { x.set(x.peek() + 1); log.push('cl'); }); }));
    r.effect(() => { if (x() > 0) log.push('F' + x()); });
    let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y) { e = em(y); }
    return 'drain ' + e + ' body ' + body + ' log ' + log.join(',') + ' live ' + r.stats().activeNodes;
});
