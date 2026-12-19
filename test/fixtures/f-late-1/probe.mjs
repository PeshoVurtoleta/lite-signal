// rv5 reviewer probe (untimed). node probe.mjs <Signal.js>
// Hypothesis: destroy() inside disposeOwned's top bracket zeroes batchDepth but not cascadeBatch,
// so notSettled() (batchDepth > cascadeBatch) stops counting ONE user batch for the rest of that cleanup.
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 70);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
const tr = (f) => { try { f(); return 'ok'; } catch (e) { return 'THROW ' + em(e); } };
// DBR: top-level computed re-run; child's cleanup: destroy(), then reset() inside a user batch (base refuses: batch in progress)
row('DBR', () => {
    const r = createRegistry(), s = r.signal(0); let d1 = 'n/a', rs = 'n/a';
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { d1 = tr(() => r.destroy()); r.batch(() => { rs = tr(() => r.reset()); }); }); }); return s.peek(); });
    k(); s.set(1); let e = 'none'; try { k(); } catch (y) { e = em(y); }
    return 'destroy ' + d1 + ' | reset-in-batch ' + rs + ' | read ' + e;
});
// DBD: same, then destroy() inside a user batch; afterwards a write in the same cleanup: does its effect run at the write?
row('DBD', () => {
    const r = createRegistry(), s = r.signal(0); let d1 = 'n/a', d2 = 'n/a', runs = -1, runsAfter = -1;
    const k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => {
        d1 = tr(() => r.destroy());
        r.batch(() => { d2 = tr(() => r.destroy()); });
        const z = r.signal(0); let n = 0; r.effect(() => { z(); n++; });
        const n0 = n; z.set(1); runs = n - n0;
        queueMicrotask(() => {});
        globalThis.__n = () => n - n0;
    }); }); return s.peek(); });
    k(); s.set(1); let e = 'none'; try { k(); } catch (y) { e = em(y); }
    runsAfter = globalThis.__n ? globalThis.__n() : -1;
    return 'destroy ' + d1 + ' | destroy-in-batch ' + d2 + ' | effect runs at write ' + runs + ' after bracket ' + runsAfter + ' | read ' + e;
});
// DBDT: thunk-run owner effect variant of DBR
row('DBRT', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let d1 = 'n/a', rs = 'n/a';
    r.effect(() => { s(); r.effect(() => { r.onCleanup(() => { d1 = tr(() => r.destroy()); r.batch(() => { rs = tr(() => r.reset()); }); }); }); }, { scheduler: (th) => pend.push(th) });
    while (pend.length) pend.shift()();
    s.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (y) { e = em(y); }
    return 'destroy ' + d1 + ' | reset-in-batch ' + rs + ' | drain ' + e;
});
// CTL: control on a clean registry: reset() inside a user batch refuses on every build
row('CTL', () => { const r = createRegistry(); let rs = 'n/a'; r.batch(() => { rs = tr(() => r.reset()); }); return 'reset-in-batch ' + rs; });
