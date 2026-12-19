// F-LATE-1 rung 4 PULL rows: a body run during a disposal WITHOUT the queue -- a direct read of the disposing computed.
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 40);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
// PL1: computed k's own cleanup writes its dep s, then reads k(); k disposed via dispose(api) at top level.
row('PL1', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, kids = 0, got;
    const k = r.computed(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) { s.set(1); try { got = k(); } catch (e) { got = 'ERR ' + em(e); } } }); return s.peek(); });
    k(); const b0 = body, k0 = kids; let e = 'none'; try { r.dispose(k); } catch (x) { e = em(x); }
    return 'dispose ' + e + ' body ' + (body - b0) + ' kids ' + (kids - k0) + ' got ' + got + ' live ' + r.stats().activeNodes;
});
// PL2: an onDisconnect listener of dep a reads the disposing computed k (top-level dispose).
row('PL2', () => {
    const r = createRegistry(), a = r.signal(0); let body = 0, got; const box = {};
    const k = r.computed(() => { body++; a(); r.effect(() => {}); return 1; }); box.k = k;
    r.observeObservers(a, { onDisconnect: () => { try { got = box.k(); } catch (e) { got = 'ERR ' + em(e); } } });
    k(); const b0 = body; let e = 'none'; try { r.dispose(k); } catch (x) { e = em(x); }
    return 'dispose ' + e + ' body ' + (body - b0) + ' got ' + got + ' live ' + r.stats().activeNodes + ' links ' + r.stats().activeLinks;
});
