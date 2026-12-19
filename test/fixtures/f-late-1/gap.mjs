// review3 gap probes (untimed). Usage: node gap.mjs <Signal.js>
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 50);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
// G1: K1 path + D1 listener: a computed owner re-evaluated at top level disposes its owned effect C;
// C reads a, b; onDisconnect(a) writes b (capped at 50).
row('G1-K1-D1', () => {
  const r = createRegistry(), a = r.signal(0), b = r.signal(0), s2 = r.signal(0); let body = 0, disc = 0;
  const k = r.computed(() => { s2(); r.effect(() => { body++; a(); b(); }); return s2.peek(); });
  r.observeObservers(a, { onDisconnect: () => { if (++disc > 50) throw new Error('disc>50'); b.set(b.peek() + 1); } });
  k(); const b0 = body; s2.set(1); let e = 'none'; try { k(); } catch (x) { e = em(x); }
  return 'read ' + e + ' C bodies ' + (body - b0) + ' (1 = new C first run) disc ' + disc + ' live ' + r.stats().activeNodes + ' links ' + r.stats().activeLinks;
});
// G2: effect owner P with a deferred scheduler; P's re-run (thunk drained at top level) disposes child C.
row('G2-DS-D1', () => {
  const r = createRegistry(), a = r.signal(0), b = r.signal(0), t = r.signal(0), pend = []; let body = 0, disc = 0;
  r.effect(() => { t(); r.effect(() => { body++; a(); b(); }); }, { scheduler: (th) => pend.push(th) });
  while (pend.length) pend.shift()();
  r.observeObservers(a, { onDisconnect: () => { if (++disc > 50) throw new Error('disc>50'); b.set(b.peek() + 1); } });
  const b0 = body; t.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (x) { e = em(x); }
  return 'thunk ' + e + ' C bodies ' + (body - b0) + ' (1 = new C first run) disc ' + disc + ' live ' + r.stats().activeNodes + ' links ' + r.stats().activeLinks;
});
// G3: same owner shape, no listener: child C's own cleanup writes C's dep (the #132 late body) when P re-runs via thunk.
row('G3-DS-late', () => {
  const r = createRegistry(), s = r.signal(0), t = r.signal(0), pend = []; let body = 0, kids = 0;
  r.effect(() => { t(); r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); }); }, { scheduler: (th) => pend.push(th) });
  while (pend.length) pend.shift()();
  const b0 = body, k0 = kids; t.set(1); while (pend.length) pend.shift()();
  return 'C late body ' + (body - b0 - 1) + ' kids ' + (kids - k0 - 1) + ' live ' + r.stats().activeNodes;
});
// G4: leftover queue after a CycleError; then a top-level dispose of an UNRELATED signal.
row('G4-leftover', () => {
  const r = createRegistry(), c = r.signal(0), u = r.signal(0); let runs = 0;
  r.effect(() => { runs++; const v = c(); if (v > 0 && v < 1e6) c.set(v + 1); });
  let e1 = 'none'; try { c.set(1); } catch (x) { e1 = em(x); }
  const r0 = runs; let e2 = 'none'; try { r.dispose(u); } catch (x) { e2 = em(x); }
  return 'set ' + e1 + ' | dispose(unrelated) ' + e2 + ' runs during dispose ' + (runs - r0);
});
// G5: dispose(x) from inside a computed body read at top level (closing flush runs inside the computed eval).
row('G5-in-computed', () => {
  const r = createRegistry(), s = r.signal(0), q = r.signal(0); let log = '';
  const x = r.effect(() => { s(); r.onCleanup(() => { log += 'xcl,'; q.set(1); }); });
  r.effect(() => { log += 'E' + q() + ','; });
  const k = r.computed(() => { log += 'k,'; r.dispose(x); log += 'k-end,'; return 1; });
  log = ''; let e = 'none'; try { k(); } catch (z) { e = em(z); }
  return 'read ' + e + ' log ' + log + ' live ' + r.stats().activeNodes;
});
// G6: dispose(x) from a top-level effect()'s first run body.
row('G6-in-firstrun', () => {
  const r = createRegistry(), s = r.signal(0), q = r.signal(0); let log = '';
  const x = r.effect(() => { s(); r.onCleanup(() => { log += 'xcl,'; q.set(1); }); });
  r.effect(() => { log += 'E' + q() + ','; });
  log = ''; let e = 'none'; try { r.effect(() => { log += 'F,'; r.dispose(x); log += 'F-end,'; }); } catch (z) { e = em(z); }
  return 'effect ' + e + ' log ' + log + ' live ' + r.stats().activeNodes;
});
// G7: F5 witness: an effect created inside a top-level dispose cleanup, first run reads s then writes s (stale) and throws.
row('G7-F5-in-cleanup', () => {
  const r = createRegistry(), s = r.signal(0); let got = '';
  const x = r.effect(() => { r.onCleanup(() => {
    try { const h = r.effect(() => { const v = s(); if (v === 0) { s.set(1); throw new Error('first'); } }); got = 'handle ' + typeof h; } catch (z) { got = 'threw ' + em(z); }
  }); });
  r.dispose(x); return got + ' live ' + r.stats().activeNodes;
});
