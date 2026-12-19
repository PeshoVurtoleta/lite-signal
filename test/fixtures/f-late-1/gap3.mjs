// review3 gap3: G8 retained-thunk + D1 listener inside a top-level dispose; G9 effect() first-run-throw tail with a cleanup write.
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 50);
const row = (id, f) => { let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };
row('G8-retained-thunk-D1', () => {
  const r = createRegistry(), a = r.signal(0), b = r.signal(0); let body = 0, disc = 0, th = null;
  const d = r.effect(() => { body++; a(); b(); }, { scheduler: (t) => { th = t; } });
  th(); // first run
  r.observeObservers(a, { onDisconnect: () => { if (++disc > 50) throw new Error('disc>50'); th(); } });
  const b0 = body; let e = 'none'; try { d(); } catch (x) { e = em(x); }
  return 'dispose ' + e + ' late bodies ' + (body - b0) + ' disc ' + disc + ' live ' + r.stats().activeNodes + ' links ' + r.stats().activeLinks;
});
row('G9-firstrun-throw-tail', () => {
  const r = createRegistry(), q = r.signal(0); let log = '';
  r.effect(() => { if (q() === 1) { log += 'E-throws,'; throw new Error('Y'); } });
  let e = 'none'; try { r.effect(() => { r.onCleanup(() => { log += 'cl,'; q.set(1); log += 'cl-end,'; }); throw new Error('first'); }); } catch (x) { e = em(x); }
  return 'effect() threw ' + e + ' log ' + log + ' live ' + r.stats().activeNodes;
});
