// F-LATE-1 review2 probes (untimed). Usage: node p3.mjs <Signal.js>
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const em = (e) => String(e && e.message).slice(0, 60);
const live = (r) => r.stats().activeNodes;
const row = (id, f) => { if (process.env.ONLY && !process.env.ONLY.split(',').includes(id)) return; let t; try { t = f(); } catch (e) { t = 'THROW ' + em(e); } console.log(id + ' ' + t); };

// D1: dep-walk write (onDisconnect of dep a writes dep b), sync scheduler, NO cleanup / child -> no marker
row('D1-sync-nocl', () => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0); let body = 0, kids = 0, late = false;
    const d = r.effect(() => { body++; a(); b(); if (late) r.effect(() => { kids++; }); }, { scheduler: (t) => t() });
    r.observeObservers(a, { onDisconnect: () => { late = true; b.set(b.peek() + 1); } });
    const b0 = body; let de = 'none'; try { d(); } catch (e) { de = em(e); }
    const k1 = kids; b.set(b.peek() + 1);
    return 'dispose ' + de + ' body ' + (body - b0) + ' kids ' + k1 + ' kidsAfterWrite ' + (kids - k1) + ' live ' + live(r);
});
// D1b: same, effect HAS a cleanup -> marker set through the dep walk
row('D1-sync-cl', () => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0); let body = 0, kids = 0, late = false;
    const d = r.effect(() => { body++; a(); b(); r.onCleanup(() => {}); if (late) r.effect(() => { kids++; }); }, { scheduler: (t) => t() });
    r.observeObservers(a, { onDisconnect: () => { late = true; b.set(b.peek() + 1); } });
    const b0 = body; let de = 'none'; try { d(); } catch (e) { de = em(e); }
    return 'dispose ' + de + ' body ' + (body - b0) + ' kids ' + kids + ' live ' + live(r);
});
// D1c: no scheduler, no cleanup, top-level (bracket queues; F21 skips)
row('D1-plain-nocl', () => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0); let body = 0, kids = 0, late = false;
    const d = r.effect(() => { body++; a(); b(); if (late) r.effect(() => { kids++; }); });
    r.observeObservers(a, { onDisconnect: () => { late = true; b.set(b.peek() + 1); } });
    const b0 = body; let de = 'none'; try { d(); } catch (e) { de = em(e); }
    return 'dispose ' + de + ' body ' + (body - b0) + ' kids ' + kids + ' live ' + live(r);
});
// D2: dep-walk drains a deferred thunk handed out BEFORE the dispose, no cleanup (TH in the dep walk)
row('D2-thunk-depwalk-nocl', () => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0), pend = []; let body = 0, kids = 0, late = false;
    const d = r.effect(() => { body++; a(); b(); if (late) r.effect(() => { kids++; }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    b.set(1); const q = pend.length;
    r.observeObservers(a, { onDisconnect: () => { late = true; while (pend.length) pend.shift()(); } });
    const b0 = body; let de = 'none'; try { d(); } catch (e) { de = em(e); }
    const k1 = kids, l1 = live(r);
    return 'pend ' + q + ' dispose ' + de + ' body ' + (body - b0) + ' kids ' + k1 + ' live ' + l1;
});
// D2b: same with a no-op cleanup (marker set)
row('D2-thunk-depwalk-cl', () => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0), pend = []; let body = 0, kids = 0, late = false;
    const d = r.effect(() => { body++; a(); b(); r.onCleanup(() => {}); if (late) r.effect(() => { kids++; }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    b.set(1); const q = pend.length;
    r.observeObservers(a, { onDisconnect: () => { late = true; while (pend.length) pend.shift()(); } });
    const b0 = body; let de = 'none'; try { d(); } catch (e) { de = em(e); }
    return 'pend ' + q + ' dispose ' + de + ' body ' + (body - b0) + ' kids ' + kids + ' live ' + live(r);
});
// D3: pending thunk NOT used up + throwing cleanup, top level: double hand-off? body twice?
const d3 = (inBatch) => () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, calls = 0, boom = false;
    const d = r.effect(() => { body++; s(); r.onCleanup(() => { if (boom) throw new Error('cl'); }); }, { scheduler: (t) => { calls++; pend.push(t); } });
    while (pend.length) pend.shift()();
    let de = 'none'; const c0 = calls, b0 = body;
    if (!inBatch) { s.set(1); boom = true; try { d(); } catch (e) { de = em(e); } }
    else { boom = true; try { r.batch(() => { s.set(1); d(); }); } catch (e) { de = em(e); } }
    boom = false;
    const q = pend.length, same = q === 2 ? (pend[0] === pend[1]) : 'n/a';
    while (pend.length) pend.shift()();
    const b1 = body - b0; s.set(2); while (pend.length) pend.shift()();
    return 'dispose ' + de + ' pend ' + q + ' sameThunk ' + same + ' calls ' + (calls - c0) + ' body ' + b1 + ' | after write body ' + (body - b0) + ' live ' + live(r);
};
row('D3-top', d3(false));
row('D3-batch', d3(true));
// D5: never-ran effect (thunk pending), runWithOwner cleanup throws WITHOUT draining: evalVersion 0 requeue
row('D5-neverran-throw', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, calls = 0;
    const d = r.effect(() => { body++; s(); }, { scheduler: (t) => { calls++; pend.push(t); } });
    r.runWithOwner(d, () => r.onCleanup(() => { throw new Error('cl'); }));
    let de = 'none'; try { d(); } catch (e) { de = em(e); }
    const q = pend.length, same = q === 2 ? (pend[0] === pend[1]) : 'n/a';
    while (pend.length) pend.shift()();
    const b1 = body; s.set(1); while (pend.length) pend.shift()();
    return 'dispose ' + de + ' pend ' + q + ' sameThunk ' + same + ' calls ' + calls + ' body ' + b1 + ' | after write body ' + body + ' live ' + live(r);
});
// D6: reset() with a pending thunk drained by the cleanup
row('D6-reset-thunk', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, kids = 0;
    r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { while (pend.length) pend.shift()(); }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    s.set(1); const q = pend.length, b0 = body, k0 = kids; let re = 'none';
    try { r.reset(); } catch (e) { re = em(e); }
    return 'pend ' + q + ' reset ' + re + ' body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
});
// D7: nested dispose of a scheduler effect (pending thunk, its cleanup drains it) from another effect's cleanup
row('D7-nested-sched', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, kids = 0;
    const dB = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { while (pend.length) pend.shift()(); }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    const dA = r.effect(() => { r.onCleanup(() => { dB(); }); });
    s.set(1); const q = pend.length, b0 = body, k0 = kids; let de = 'none';
    try { dA(); } catch (e) { de = em(e); }
    return 'pend ' + q + ' dispose ' + de + ' body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
});
// D9: sync scheduler + cleanup writes own dep then throws, inside batch()
row('D9-batch-sync-throw', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, boom = false;
    const d = r.effect(() => { body++; s(); r.onCleanup(() => { if (boom) { s.set(s.peek() + 1); throw new Error('cl'); } }); }, { scheduler: (t) => t() });
    const b0 = body; boom = true; let de = 'none';
    try { r.batch(() => { d(); }); } catch (e) { de = em(e); }
    boom = false; const b1 = body - b0; s.set(10);
    return 'dispose ' + de + ' body ' + b1 + ' | after write body ' + (body - b0) + ' live ' + live(r);
});
// D10: snapshot taken right after a throwing dispose: no marker bit (256) in any node's flags
row('D10-snap-after-throw', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let boom = true;
    const d = r.effect(() => { s(); r.onCleanup(() => { if (boom) { while (pend.length) pend.shift()(); throw new Error('cl'); } }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    s.set(1);
    try { d(); } catch (e) {}
    boom = false; while (pend.length) pend.shift()();
    const snap = r.snapshot(); const marked = snap.nodes.filter((n) => (n.flags & 256) !== 0).length;
    return 'marked ' + marked + ' flags ' + snap.nodes.map((n) => n.kind + ':' + n.flags).join(',');
});

// D2r: D2-nocl followed by reset(): does the L3 "no progress" consequence persist?
row('D2-reset', () => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0), pend = []; let body = 0, kids = 0, late = false;
    const d = r.effect(() => { body++; a(); b(); if (late) r.effect(() => { b(); kids++; }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    b.set(1);
    r.observeObservers(a, { onDisconnect: () => { late = true; while (pend.length) pend.shift()(); } });
    d(); const l1 = live(r), k1 = kids; b.set(2); const k2 = kids - k1;
    let re = 'none'; try { r.reset(); } catch (e) { re = em(e); }
    return 'live after dispose ' + l1 + ' orphan runs on write ' + k2 + ' reset ' + re + ' live ' + live(r);
});
// D2-batch: D2-nocl inside batch() (non-bracket path)
row('D2-batch', () => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0), pend = []; let body = 0, kids = 0, late = false;
    const d = r.effect(() => { body++; a(); b(); if (late) r.effect(() => { kids++; }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    b.set(1);
    r.observeObservers(a, { onDisconnect: () => { late = true; while (pend.length) pend.shift()(); } });
    const b0 = body; r.batch(() => d());
    return 'body ' + (body - b0) + ' kids ' + kids + ' live ' + live(r);
});
// D11: the dep walk throws AFTER the mute's normal exit (onDisconnect / op-4 listener throws):
// is the marker left set (thunk dead, visible in snapshot)?
const d11 = (how) => () => {
    const r = createRegistry(), a = r.signal(0), b = r.signal(0), pend = []; let body = 0, once = true;
    const d = r.effect(() => { body++; a(); b(); r.onCleanup(() => {}); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    if (how === 'disc') r.observeObservers(a, { onDisconnect: () => { if (once) { once = false; throw new Error('disc'); } } });
    let un = null;
    if (how === 'op4') un = r.onGraphMutation((op) => { if (op === 4 && once) { once = false; throw new Error('op4'); } });
    let de = 'none'; try { d(); } catch (e) { de = em(e); }
    if (un) un();
    const l1 = live(r);
    let fl = 'n/a'; try { const sn = r.snapshot(); fl = sn.nodes.filter((n) => n.kind === 'effect').map((n) => n.flags).join(','); } catch (e) { fl = 'snapTHROW ' + em(e).slice(13, 50); }
    const b0 = body; b.set(1); const q = pend.length; while (pend.length) pend.shift()();
    const b1 = body - b0; b.set(2); const q2 = pend.length; while (pend.length) pend.shift()();
    return 'dispose ' + de + ' live ' + l1 + ' effFlags ' + fl + ' | w1 pend ' + q + ' body ' + b1 + ' | w2 pend ' + q2 + ' body ' + (body - b0);
};
row('D11-disc', d11('disc'));
row('D11-op4', d11('op4'));
