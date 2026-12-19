// review3 gap2: G1/G2 uncapped (UNCAP=1) and a ping-pong CycleError leftover queue.
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 50);
const cap = process.env.UNCAP ? Infinity : 50;
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
if (process.env.ONLY !== 'G2') row('G1-K1-D1', () => {
  const r = createRegistry(), a = r.signal(0), b = r.signal(0), s2 = r.signal(0); let body = 0, disc = 0;
  const k = r.computed(() => { s2(); r.effect(() => { body++; a(); b(); }); return s2.peek(); });
  r.observeObservers(a, { onDisconnect: () => { if (++disc > cap) throw new Error('disc>cap'); b.set(b.peek() + 1); } });
  k(); const b0 = body; s2.set(1); let e = 'none'; try { k(); } catch (x) { e = em(x); }
  return 'read ' + e + ' C bodies ' + (body - b0) + ' disc ' + disc + ' live ' + r.stats().activeNodes + ' links ' + r.stats().activeLinks;
});
if (process.env.ONLY !== 'G1') row('G2-DS-D1', () => {
  const r = createRegistry(), a = r.signal(0), b = r.signal(0), t = r.signal(0), pend = []; let body = 0, disc = 0;
  r.effect(() => { t(); r.effect(() => { body++; a(); b(); }); }, { scheduler: (th) => pend.push(th) });
  while (pend.length) pend.shift()();
  r.observeObservers(a, { onDisconnect: () => { if (++disc > cap) throw new Error('disc>cap'); b.set(b.peek() + 1); } });
  const b0 = body; t.set(1); let e = 'none'; try { while (pend.length) pend.shift()(); } catch (x) { e = em(x); }
  return 'thunk ' + e + ' C bodies ' + (body - b0) + ' disc ' + disc + ' live ' + r.stats().activeNodes + ' links ' + r.stats().activeLinks;
});
if (!process.env.UNCAP) row('G4-pingpong', () => {
  const r = createRegistry(), p = r.signal(0), q = r.signal(0), u = r.signal(0); let runs = 0;
  r.effect(() => { runs++; const v = p(); q.set(v + 1); });
  r.effect(() => { runs++; const v = q(); p.set(v + 1); });
  let e1 = 'none'; try { p.set(5); } catch (x) { e1 = em(x); }
  const r0 = runs; let e2 = 'none'; try { r.dispose(u); } catch (x) { e2 = em(x); }
  const r1 = runs; let e3 = 'none'; try { r.batch(() => {}); } catch (x) { e3 = em(x); }
  return 'set ' + e1 + ' | dispose(unrelated) ' + e2 + ' runs ' + (r1 - r0) + ' | then batch(noop) ' + e3 + ' runs ' + (runs - r1);
});
