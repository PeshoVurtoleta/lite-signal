// F-LATE-1 rung 3 rows for C1 (the disposeGuarded closing-flush bracket). Untimed. node rows-c1.mjs <Signal.js>
// OK/WRONG rows: law OL (no body of a disposing node runs; no loop; no link left). INFO: policy, compared to base.
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const row = (id, f, want) => {
    let t; try { t = f(); } catch (e) { t = 'THROW ' + String(e && e.message).slice(0, 60); }
    const v = want === undefined ? 'INFO' : (t === want ? 'OK' : 'WRONG');
    console.log(id + ' ' + v + ' ' + t + (want === undefined || v === 'OK' ? '' : '   want ' + want));
};
const em = (e) => e instanceof AggregateError ? 'AGG[' + e.errors.map((x) => x && x.message).join(';') + ']' : String(e && e.message);
// D1 kernel: dep a's onDisconnect writes dep b of the effect being disposed. how(r, d) performs the dispose.
const d1 = (how) => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0); let body = 0, disc = 0;
    const d = r.effect(() => { body++; a(); b(); });
    r.observeObservers(a, { onDisconnect: () => { if (++disc > 50) throw new Error('disc>50'); b.set(b.peek() + 1); } });
    const b0 = body; let de = 'none'; try { how(r, d); } catch (e) { de = em(e).slice(0, 30); }
    const s = r.stats(), b1 = body; a.set(100); b.set(100);
    return 'dispose ' + de + ' body ' + (b1 - b0) + ' disc ' + disc + ' links ' + s.activeLinks + ' after +' + (body - b1);
};
const W = 'dispose none body 0 disc 1 links 0 after +0';
row('D1-top', () => d1((r, d) => d()), W);
row('D1-api', () => d1((r, d) => r.dispose(d)), W);
row('D1-batch', () => d1((r, d) => r.batch(() => d())), W);
row('D1-flush', () => d1((r, d) => { const t = r.signal(0); r.effect(() => { if (t() === 1) d(); }); t.set(1); }), 'dispose none body 0 disc 1 links 1 after +0');  // the trigger effect's own t link stays
row('D1-owner', () => {   // owner cascade: dispose the parent; the child reads a, b
    const r = createRegistry(), a = r.signal(0), b = r.signal(0); let body = 0, disc = 0;
    const dp = r.effect(() => { r.effect(() => { body++; a(); b(); }); });
    r.observeObservers(a, { onDisconnect: () => { if (++disc > 50) throw new Error('disc>50'); b.set(b.peek() + 1); } });
    const b0 = body; let de = 'none'; try { dp(); } catch (e) { de = em(e).slice(0, 30); }
    const s = r.stats(), b1 = body; a.set(100); b.set(100);
    return 'dispose ' + de + ' body ' + (b1 - b0) + ' disc ' + disc + ' links ' + s.activeLinks + ' after +' + (body - b1);
}, W);
row('D1-reset', () => d1((r) => r.reset()), W);
// BT: the cleanup throws X after a write that queues E2; E2's body throws Y. Which error does dispose surface?
row('BT', () => {
    const r = createRegistry(), s = r.signal(0); let e2 = 0;
    r.effect(() => { if (s() === 1) { e2++; throw new Error('Y'); } });
    const d = r.effect(() => { r.onCleanup(() => { s.set(1); throw new Error('X'); }); });
    let got = 'none'; try { d(); } catch (e) { got = em(e); }
    return 'got ' + got + ' e2 ' + e2 + ' live ' + r.stats().activeNodes;
});
// BT1: cleanup throws X only (no write). Does dispose surface X, and is the node gone?
row('BT1', () => {
    const r = createRegistry(); const d = r.effect(() => { r.onCleanup(() => { throw new Error('X'); }); });
    let got = 'none'; try { d(); } catch (e) { got = em(e); } return 'got ' + got + ' live ' + r.stats().activeNodes;
});
// BT2: the cleanup writes, E2 throws Y; the cleanup itself does not throw.
row('BT2', () => {
    const r = createRegistry(), s = r.signal(0); let e2 = 0;
    r.effect(() => { if (s() === 1) { e2++; throw new Error('Y'); } });
    const d = r.effect(() => { r.onCleanup(() => { s.set(1); }); });
    let got = 'none'; try { d(); } catch (e) { got = em(e); } return 'got ' + got + ' e2 ' + e2 + ' live ' + r.stats().activeNodes;
});
// TM: timing -- a cleanup write's downstream effect E2 runs inside the cleanup (base) or after the dispose (C1).
row('TM', () => {
    const r = createRegistry(), s = r.signal(0); const log = [];
    r.effect(() => { if (s() === 1) log.push('E2'); });
    const d = r.effect(() => { r.onCleanup(() => { s.set(1); log.push('cleanup-after-write'); }); });
    d(); log.push('dispose-returned'); return log.join(',');
});
