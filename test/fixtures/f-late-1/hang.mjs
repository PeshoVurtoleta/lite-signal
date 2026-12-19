// D1-plain (review2): an onDisconnect listener on dep a writes dep b of the effect being disposed (top level, no cleanup).
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const r = createRegistry(), a = r.signal(0), b = r.signal(0); let body = 0, disc = 0;
const d = r.effect(() => { body++; a(); b(); });
r.observeObservers(a, { onDisconnect: () => { if (++disc > 50) throw new Error('disc>50'); b.set(b.peek() + 1); } });
const b0 = body; let de = 'none'; try { d(); } catch (e) { de = String(e.message).slice(0, 40); }
console.log('dispose ' + de + ' body ' + (body - b0) + ' onDisconnect ' + disc + ' live ' + r.stats().activeNodes);
