// F-LATE-1 rung 4 rows (untimed): the two disposeOwned paths that bypass disposeGuarded's bracket, with the D1 listener
// (capped at 50 calls). LC*: a late body creates a child -- does it survive? DR*: after the path, dispose the owner and
// count what is left (want: only the signals, 0 links). node lc.mjs <Signal.js>
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 30);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
const st = (r) => { const s = r.stats(); return 'live ' + s.activeNodes + ' links ' + s.activeLinks; };
// path 1: computed owner k re-evaluated by a top-level read; its old child C (reads a, b) is disposed in the re-eval.
const p1 = (mkChild) => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0), s2 = r.signal(0), o = { body: 0, disc: 0, kids: 0, kr: 0, late: false };
    const k = r.computed(() => { s2(); r.effect(() => { o.body++; a(); b(); if (mkChild && o.late) r.effect(() => { o.kids++; a(); }); }); return s2.peek(); });
    r.observeObservers(a, { onDisconnect: () => { if (++o.disc > 50) throw new Error('cap'); o.late = true; b.set(b.peek() + 1); } });
    k(); const b0 = o.body; s2.set(1); let e = 'none'; try { k(); } catch (x) { e = em(x); }
    return { r, a, b, o, e, b0, owner: () => r.dispose(k) };
};
// path 2: owner effect re-run by a deferred scheduler thunk drained at top level; its old child C is disposed in the re-run.
const p2 = (mkChild) => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0), t = r.signal(0), pend = [], o = { body: 0, disc: 0, kids: 0, late: false };
    const dOwner = r.effect(() => { t(); r.effect(() => { o.body++; a(); b(); if (mkChild && o.late) r.effect(() => { o.kids++; a(); }); }); }, { scheduler: (th) => pend.push(th) });
    while (pend.length) pend.shift()();
    r.observeObservers(a, { onDisconnect: () => { if (++o.disc > 50) throw new Error('cap'); o.late = true; b.set(b.peek() + 1); } });
    const b0 = o.body; t.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (x) { e = em(x); }
    return { r, a, b, o, e, b0, owner: dOwner, pend };
};
for (const [id, p] of [['1', p1], ['2', p2]]) {
    row('LC' + id, () => {
        const x = p(true), k0 = x.o.kids; x.a.set(x.a.peek() + 1); if (x.pend) while (x.pend.length) x.pend.shift()();
        return x.e + ' bodies ' + (x.o.body - x.b0) + ' disc ' + x.o.disc + ' kids ' + k0 + ' kidRunsOnWrite ' + (x.o.kids - k0) + ' ' + st(x.r);
    });
    row('DR' + id, () => {
        const x = p(false); const mid = st(x.r); let e2 = 'none'; try { x.owner(); } catch (y) { e2 = em(y); }
        return x.e + ' bodies ' + (x.o.body - x.b0) + ' | ' + mid + ' | owner disposed ' + e2 + ' ' + st(x.r);
    });
}
