// F-LATE-1 R1 kernel (untimed). Usage: node rows.mjs <Signal.js>. Every row prints
//   <id> <OK|WRONG|INFO> <trace>   [want <want>]
// OK/WRONG rows are judged by law OL (INTAKE.md): once disposeNode(N) began, N's body is not called
// again and no node created during N's disposal outlives the outermost dispose call. INFO rows are
// policy rows (Q1/Q3/Q4 timing, errors, listener order): compared across builds, base is the reference.
import { pathToFileURL } from 'node:url';
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
const out = [];
const row = (id, f, want) => {
    let t;
    try { t = f(); } catch (e) { t = 'THROW ' + String(e && e.message).slice(0, 80); }
    const v = want === undefined ? 'INFO' : (t === want ? 'OK' : 'WRONG');
    out.push(id + ' ' + v + ' ' + t + (want === undefined || v === 'OK' ? '' : '   want ' + want));
};
const em = (e) => { try { return e instanceof AggregateError ? 'AGG[' + e.errors.map((x) => x.message).join(';') + ']' : e.message; } catch { return '?'; } };
const live = (r) => r.stats().activeNodes;

// L1: late3. The body re-runs during its own dispose and creates a child.
row('L1', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, kids = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); });
    const b0 = body, k0 = kids; d();
    return 'body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
}, 'body 0 kids 0 live 1');

// L2: late2. The late child keeps running after its parent died; the next effect on the slot kills it.
row('L2', () => {
    const r = createRegistry(), s = r.signal(0), y = r.signal(0), x = r.signal(0); let runs = 0;
    const d = r.effect(() => { s(); r.effect(() => { y(); runs++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); });
    const probe = () => { const n = runs; y.set(y.peek() + 1); return runs - n; };
    const o = [probe()]; d(); o.push(probe()); r.effect(() => { x(); }); o.push(probe()); x.set(1); o.push(probe());
    return 'child runs per write ' + o.join(',') + ' live ' + live(r);
}, 'child runs per write 1,0,0,0 live 4');

// L3: late P1 shape + reset (reset runs in batch(resetRounds) on base: control for the reset path).
row('L3', () => {
    const r = createRegistry(), s = r.signal(0), y = r.signal(0);
    const d = r.effect(() => { s(); r.effect(() => { y(); }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); });
    d(); const a = live(r); r.reset();
    return 'after dispose ' + a + ' after reset ' + live(r);
}, 'after dispose 2 after reset 0');

// L4: an owned child's cleanup writes its OWNER's dep (PW must fail this row).
row('L4', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => { r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); }); });
    const b0 = body; d();
    return 'owner body ' + (body - b0) + ' live ' + live(r);
}, 'owner body 0 live 1');

// L5: control -- dispose inside batch (base already right).
row('L5', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, kids = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); });
    const b0 = body, k0 = kids; r.batch(() => d());
    return 'body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
}, 'body 0 kids 0 live 1');

// L6: control -- dispose from another effect's body (inside a flush).
row('L6', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0); let body = 0, kids = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); });
    r.effect(() => { if (t()) d(); });
    const b0 = body, k0 = kids; t.set(1);
    return 'body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
}, 'body 0 kids 0 live 3');

// L7: grandchild. Disposing A cascades to B; B's own cleanup writes B's dep.
row('L7', () => {
    const r = createRegistry(), s = r.signal(0); let bBody = 0, kids = 0;
    const a = r.effect(() => { r.effect(() => { bBody++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); }); });
    const b0 = bBody, k0 = kids; a();
    return 'B body ' + (bBody - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
}, 'B body 0 kids 0 live 1');

// L8: the late cleanup itself writes again (unbounded writer): the dispose must still terminate.
row('L8', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0;
    const d = r.effect(() => { body++; s(); r.onCleanup(() => { s.set(s.peek() + 1); }); });
    const b0 = body; let e = ''; try { d(); } catch (x) { e = 'threw ' + em(x).slice(0, 40) + ' '; }
    return e + 'body ' + (body - b0) + ' live ' + live(r);
}, 'body 0 live 1');

// Q1 R1: the RE-RUN path. A cleanup writes the effect's own dep during a normal re-run (must equal base).
row('Q1-R1', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0); const log = [];
    r.effect(() => { log.push('run' + s() + x()); r.onCleanup(() => { log.push('cl'); if (x.peek() === 1 && s.peek() === 0) s.set(1); }); });
    x.set(1);
    return log.join(',') + ' live ' + live(r);
});
// Q1 R2: re-run path with a child whose cleanup writes the owner's dep.
row('Q1-R2', () => {
    const r = createRegistry(), s = r.signal(0), x = r.signal(0); const log = [];
    r.effect(() => { log.push('run' + s() + x()); r.effect(() => { r.onCleanup(() => { log.push('ccl'); if (x.peek() === 1 && s.peek() === 0) s.set(1); }); }); });
    x.set(1);
    return log.join(',') + ' live ' + live(r);
});

// Q3 O1: another effect O reads the written signal. When does it run relative to the dispose call?
row('Q3-O1', () => {
    const r = createRegistry(), s = r.signal(0); const log = [];
    const d = r.effect(() => { s(); r.onCleanup(() => { log.push('cl'); if (s.peek() === 0) s.set(1); log.push('cl-end'); }); });
    r.effect(() => { log.push('O' + s()); });
    log.length = 0; d(); log.push('returned');
    return log.join(',') + ' live ' + live(r);
});
// Q3 O2: two writes in the cleanup (0 -> 1 -> 0): batch revert semantics.
row('Q3-O2', () => {
    const r = createRegistry(), s = r.signal(0); const log = [];
    const d = r.effect(() => { r.onCleanup(() => { s.set(1); s.set(0); }); });
    r.effect(() => { log.push('O' + s()); });
    log.length = 0; d(); log.push('returned');
    return log.join(',');
});

// Q4 E1: the dispose cleanup writes its own dep, then throws (R-1: the node is gone all the same).
row('Q4-E1', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, kids = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) { s.set(1); throw new Error('c'); } }); });
    const b0 = body, k0 = kids; let e = 'none'; try { d(); } catch (x) { e = em(x); }
    const a = 'err ' + e + ' body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
    s.set(2);
    return a + ' | after write body ' + (body - b0) + ' live ' + live(r);
});
// Q4 E2: both-throw. The cleanup writes s (read by O, which throws on 1), then throws itself.
row('Q4-E2', () => {
    const r = createRegistry(), s = r.signal(0);
    const d = r.effect(() => { s(); r.onCleanup(() => { s.set(1); throw new Error('c'); }); });
    r.effect(() => { if (s() === 1) throw new Error('o'); });
    let e = 'none'; try { d(); } catch (x) { e = em(x); }
    return 'err ' + e + ' live ' + live(r);
});
// Q4 E3: the write's flush throws, the cleanup does not.
row('Q4-E3', () => {
    const r = createRegistry(), s = r.signal(0); const log = [];
    const d = r.effect(() => { s(); r.onCleanup(() => { s.set(1); log.push('after-set'); }); });
    r.effect(() => { if (s() === 1) throw new Error('o'); });
    let e = 'none'; try { d(); } catch (x) { e = em(x); }
    return 'err ' + e + ' ' + log.join(',') + ' live ' + live(r);
});

// Q5 S1: sync scheduler. Late body through the scheduler.
row('Q5-S1', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, calls = 0, kids = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); }, { scheduler: (run) => { calls++; run(); } });
    const b0 = body, c0 = calls, k0 = kids; d();
    return 'body ' + (body - b0) + ' sched ' + (calls - c0) + ' kids ' + (kids - k0) + ' live ' + live(r);
}, 'body 0 sched 0 kids 0 live 1');
// Q5 S2: deferred scheduler. The thunk handed out during dispose is called after the dispose returned.
row('Q5-S2', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, kids = 0; const pend = [];
    const d = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); }, { scheduler: (run) => { pend.push(run); } });
    for (const f of pend.splice(0)) f();   // the creation thunk: the first run (registers the cleanup)
    const b0 = body, k0 = kids; d(); const n = pend.length; for (const f of pend.splice(0)) f();
    return 'thunks ' + n + ' body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
}, 'thunks 0 body 0 kids 0 live 1');
// Q5 K1: a computed owner re-evaluates at top level (no flush) and disposes its child effect C,
// whose own cleanup writes C's dep (the cascade reached from a RE-RUN, outside any public dispose).
row('Q5-K1', () => {
    const r = createRegistry(), s = r.signal(0), s2 = r.signal(0); let cBody = 0, kids = 0;
    const k = r.computed(() => { s2(); r.effect(() => { cBody++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); }); return s2.peek(); });
    k(); const c0 = cBody, k0 = kids; s2.set(1); k();
    return 'C late body ' + (cBody - c0 - 1) + ' kids ' + (kids - k0 - 1) + ' live ' + live(r);
}, 'C late body 0 kids 0 live 5');
// Q5 K2: a computed's own cleanup writes its own dep; an effect reads the computed; dispose the computed.
row('Q5-K2', () => {
    const r = createRegistry(), s = r.signal(0); let kBody = 0, kids = 0;
    const k = r.computed(() => { kBody++; const v = s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); return v; });
    let seen = ''; r.effect(() => { try { seen += k() + ';'; } catch (e) { seen += 'E;'; } });
    const b0 = kBody, k0 = kids; r.dispose(k);
    return 'K body ' + (kBody - b0) + ' kids ' + (kids - k0) + ' seen ' + seen + ' live ' + live(r);
});
// Q5 K3: residual shape -- a computed K owned by computed K' is disposed when K' re-evaluates at top level;
// K's own cleanup writes K's dep and a root effect E reads K.
row('Q5-K3', () => {
    const r = createRegistry(), s = r.signal(0), s2 = r.signal(0); let kBody = 0, kids = 0, kRef = null;
    const kp = r.computed(() => { s2(); kRef = r.computed(() => { kBody++; const v = s(); r.effect(() => { kids++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); return v; }); return 0; });
    kp(); const k = kRef; r.effect(() => { try { k(); } catch (e) {} });
    const b0 = kBody, k0 = kids; let e = ''; try { s2.set(1); kp(); } catch (x) { e = 'threw ' + em(x).slice(0, 40) + ' '; }
    return e + 'K late body ' + (kBody - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);   // the new inner K is lazy and unread
}, 'K late body 0 kids 0 live 5');
// Q5 RS: registry.reset() over a late-shaped effect (reset is a batch on base: control).
row('Q5-RS', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0;
    r.effect(() => { body++; s(); r.effect(() => {}); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); });
    const b0 = body; r.reset();
    return 'body ' + (body - b0) + ' live ' + live(r);
}, 'body 0 live 0');
// Q5 RO: runWithOwner attaches the writing cleanup from outside.
row('Q5-RO', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => {}); });
    r.runWithOwner(d, () => r.onCleanup(() => { if (s.peek() === 0) s.set(1); }));
    const b0 = body; d();
    return 'body ' + (body - b0) + ' live ' + live(r);
}, 'body 0 live 1');

// Q6 H1: #80 holder -- the writing cleanup disposes the node again (re-entrant dispose).
row('Q6-H1', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0; let d;
    d = r.effect(() => { body++; s(); r.effect(() => {}); r.onCleanup(() => { if (s.peek() === 0) s.set(1); r.dispose(d); }); });
    const b0 = body; d();
    return 'body ' + (body - b0) + ' live ' + live(r);
}, 'body 0 live 1');
// Q6 RC: recycle. After the dispose, a new effect takes the freed slot; it runs once, nothing else runs.
row('Q6-RC', () => {
    const r = createRegistry(), s = r.signal(0), y = r.signal(0); let runs = 0, v = 0;
    const d = r.effect(() => { s(); r.effect(() => { y(); runs++; }); r.onCleanup(() => { if (s.peek() === 0) s.set(1); }); });
    d(); const n = runs; r.effect(() => { v++; s(); }); y.set(1); s.set(5);
    return 'new runs ' + v + ' child runs ' + (runs - n) + ' live ' + live(r);
}, 'new runs 2 child runs 0 live 3');
// Q6 OW: F-GL-1 interaction -- during the owner's dispose cascade, child A's cleanup writes x, which a later child B reads:
// B is queued and flushed while the owner O is still disposing; runQueuedOwners must not run O first.
row('Q6-OW', () => {
    const r = createRegistry(), x = r.signal(0); let oBody = 0, bRuns = 0;
    // B (reader) first, A (writer) second: the cascade order of the owned list decides which child is disposed first,
    // so the row is run in both orders (OW = B created first, OW2 = A created first).
    const o = r.effect(() => { oBody++; r.effect(() => { x(); bRuns++; }); r.effect(() => { r.onCleanup(() => { if (x.peek() === 0) x.set(1); }); }); });
    const o0 = oBody, b0 = bRuns; o();
    return 'O body ' + (oBody - o0) + ' B runs ' + (bRuns - b0) + ' live ' + live(r);
}, 'O body 0 B runs 0 live 1');
row('Q6-OW2', () => {
    const r = createRegistry(), x = r.signal(0); let oBody = 0, bRuns = 0;
    const o = r.effect(() => { oBody++; r.effect(() => { r.onCleanup(() => { if (x.peek() === 0) x.set(1); }); }); r.effect(() => { x(); bRuns++; }); });
    const o0 = oBody, b0 = bRuns; o();
    return 'O body ' + (oBody - o0) + ' B runs ' + (bRuns - b0) + ' live ' + live(r);
}, 'O body 0 B runs 0 live 1');
// Q6 OW3: as OW, and the owner O reads x too: a QUEUED-muted O would be run by runQueuedOwners (F-GL-1) before B.
row('Q6-OW3', () => {
    const r = createRegistry(), x = r.signal(0); let oBody = 0, bRuns = 0;
    const o = r.effect(() => { oBody++; x(); r.effect(() => { x(); bRuns++; }); r.effect(() => { r.onCleanup(() => { if (x.peek() === 0) x.set(1); }); }); });
    const o0 = oBody, b0 = bRuns; o();
    return 'O body ' + (oBody - o0) + ' B runs ' + (bRuns - b0) + ' live ' + live(r);
}, 'O body 0 B runs 0 live 1');
// Q6 DS: listener order -- observeObservers onDisconnect vs the cleanup (C2 moves the detach first).
row('Q6-DS', () => {
    const r = createRegistry(), s = r.signal(0); const log = [];
    r.observeObservers(s, { onDisconnect: () => log.push('disc') });
    const d = r.effect(() => { s(); r.onCleanup(() => log.push('cl')); });
    d();
    return log.join(',');
});

// ---------------- rung 2 rows (review B1 / B2 and the review's added rows) ----------------
const em2 = (e) => String(e && e.message).slice(0, 50);
const BASEX = 'dispose none X created 1 X runs on 2 writes 2 live 4';
// RE-K: a computed's own cleanup re-disposes it, a later cleanup creates effect X on the freed slot (B1)
row('RE-K', () => {
    const r = createRegistry(), s = r.signal(0), s2 = r.signal(0); let xr = 0, k;
    k = r.computed(() => { s(); r.onCleanup(() => { r.dispose(k); }); r.onCleanup(() => { r.effect(() => { s2(); xr++; }); }); return 1; });
    r.effect(() => { k(); });
    let de = 'none'; try { r.dispose(k); } catch (e) { de = em2(e); }
    const x0 = xr; s2.set(1); s2.set(2);
    return 'dispose ' + de + ' X created ' + x0 + ' X runs on 2 writes ' + (xr - x0) + ' live ' + live(r);
}, BASEX);
// RE-KO: the same through an owned child effect's cleanup
row('RE-KO', () => {
    const r = createRegistry(), s = r.signal(0), s2 = r.signal(0); let xr = 0, k;
    k = r.computed(() => { s(); r.effect(() => { r.onCleanup(() => { r.dispose(k); r.effect(() => { s2(); xr++; }); }); }); return 1; });
    r.effect(() => { k(); });
    let de = 'none'; try { r.dispose(k); } catch (e) { de = em2(e); }
    const x0 = xr; s2.set(1); s2.set(2);
    return 'dispose ' + de + ' X created ' + x0 + ' X runs on 2 writes ' + (xr - x0) + ' live ' + live(r);
}, BASEX);
// RE-E: the effect-branch twin (replaces the review's RE-ROOT: createRoot makes no owner node): a child's cleanup
// re-disposes its owner effect through dispose(handle) and creates X
row('RE-E', () => {
    const r = createRegistry(), s2 = r.signal(0); let xr = 0, de2;
    de2 = r.effect(() => { r.effect(() => { r.onCleanup(() => { r.dispose(de2); r.effect(() => { s2(); xr++; }); }); }); });
    let de = 'none'; try { r.dispose(de2); } catch (e) { de = em2(e); }
    const x0 = xr; s2.set(1); s2.set(2);
    return 'dispose ' + de + ' X created ' + x0 + ' X runs on 2 writes ' + (xr - x0) + ' live ' + live(r);
});
// TH: a deferred-scheduler thunk pending from BEFORE the dispose, drained by the effect's own cleanup (B2)
row('TH', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, kids = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { while (pend.length) pend.shift()(); }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    s.set(1); const q = pend.length; const b0 = body, k0 = kids; let de = 'none';
    try { d(); } catch (e) { de = em2(e); }
    const b1 = body - b0, k1 = kids - k0, l1 = live(r);
    s.set(2); const q2 = pend.length; while (pend.length) pend.shift()();
    return 'pend ' + q + ' dispose ' + de + ' | body ' + b1 + ' kids ' + k1 + ' live ' + l1 + ' | after write pend ' + q2 + ' body ' + (body - b0) + ' live ' + live(r);
}, 'pend 1 dispose none | body 0 kids 0 live 1 | after write pend 0 body 0 live 1');
// THT: TH, but the cleanup throws after draining (R-1: the node is gone all the same); a later write must not reach it
row('THT', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, n = 0;
    const d = r.effect(() => { body++; s(); r.onCleanup(() => { if (n++ === 0) { while (pend.length) pend.shift()(); throw new Error('cl'); } }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    s.set(1); const b0 = body; let de = 'none';
    try { r.dispose(d); } catch (e) { de = em2(e); }
    const b1 = body - b0, p1 = pend.length; while (pend.length) pend.shift()();
    s.set(2); const q2 = pend.length; while (pend.length) pend.shift()();
    return 'dispose ' + de + ' body ' + b1 + ' pend ' + p1 + ' | after write pend ' + q2 + ' body ' + (body - b0) + ' live ' + live(r);
});
// THN: a pending thunk NOT drained by the cleanup, run after the dispose (stale-thunk no-op on every build)
row('THN', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0;
    const d = r.effect(() => { body++; s(); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    s.set(1); const b0 = body; d(); while (pend.length) pend.shift()();
    return 'body ' + (body - b0) + ' live ' + live(r);
}, 'body 0 live 1');
// THX: a scheduler that calls the thunk twice per hand-off
row('THX', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0;
    r.effect(() => { body++; s(); }, { scheduler: (t) => { t(); t(); } });
    const b0 = body; s.set(1); const b1 = body - b0; s.set(2);
    return 'first ' + b0 + ' after w1 ' + b1 + ' after w2 ' + (body - b0) + ' live ' + live(r);
});
// THS: a sync-scheduler body that writes its own dep (cycle guard)
row('THS', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, err = 'none';
    try { r.effect(() => { body++; if (s() < 3) s.set(s.peek() + 1); }, { scheduler: (t) => t() }); } catch (e) { err = em2(e); }
    return 'body ' + body + ' s ' + s.peek() + ' err ' + err;
});
// THSELF: a body that calls its own captured thunk synchronously
row('THSELF', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, th = null, err = 'none';
    r.effect(() => { body++; s(); if (th !== null && body < 5) th(); }, { scheduler: (t) => { th = t; t(); } });
    try { s.set(1); } catch (e) { err = em2(e); }
    return 'body ' + body + ' err ' + err;
});
// SNAPP: snapshot while a scheduler effect's first run is pending
row('SNAPP', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let m = 'ok';
    r.effect(() => { s(); }, { scheduler: (t) => pend.push(t) });
    try { r.snapshot(); } catch (e) { m = em2(e); }
    while (pend.length) pend.shift()();
    let m2 = 'ok'; try { r.snapshot(); } catch (e) { m2 = em2(e); }
    return 'pending ' + m + ' | drained ' + m2;
});
// QB: an already-QUEUED effect inside a batch, disposed by a throwing cleanup (R-1: gone, its queued run is dropped)
row('QB', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, n = 0, de = 'none';
    const d = r.effect(() => { body++; s(); r.onCleanup(() => { if (n++ === 0) throw new Error('cl'); }); });
    const b0 = body;
    try { r.batch(() => { s.set(1); try { r.dispose(d); } catch (e) { de = em2(e); } }); } catch (e) { de += ' batch ' + em2(e); }
    const b1 = body - b0; s.set(2);
    return 'dispose ' + de + ' body in batch ' + b1 + ' after write ' + (body - b0) + ' live ' + live(r);
});
// review rows (INFO; base is the reference)
row('SELF', () => {
    const r = createRegistry(), s = r.signal(0), y = r.signal(0); let body = 0, kids = 0, d;
    d = r.effect(() => { body++; const v = s(); r.effect(() => { y(); kids++; }); r.onCleanup(() => { if (s.peek() === 1) s.set(2); }); if (v === 1) d(); });
    const b0 = body, k0 = kids; s.set(1);
    const a = 'body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
    const k1 = kids; y.set(1); for (let i = 0; i < 3; i++) r.effect(() => { s(); });
    s.set(5); let sn = 'ok'; try { r.snapshot(); } catch (x) { sn = em2(x); }
    return a + ' | child after ' + (kids - k1) + ' live ' + live(r) + ' snap ' + sn;
});
row('SELFT', () => {
    const r = createRegistry(), s = r.signal(0); let body = 0, d, err = 'none';
    d = r.effect(() => { body++; const v = s(); r.onCleanup(() => { if (s.peek() === 1) { s.set(2); throw new Error('cl'); } }); if (v === 1) { try { d(); } catch (e) { err = em2(e); } } });
    const b0 = body; let se = 'none'; try { s.set(1); } catch (e) { se = em2(e); }
    const a = 'err ' + err + ' set ' + se + ' body ' + (body - b0) + ' live ' + live(r);
    s.set(7); return a + ' | after write body ' + (body - b0) + ' live ' + live(r);
});
row('NEST', () => {
    const r = createRegistry(), s = r.signal(0); const log = [];
    const f = r.effect(() => { r.onCleanup(() => { log.push('Fcl'); s.set(1); log.push('Fcl-end'); }); });
    const d = r.effect(() => { log.push('E' + s()); r.onCleanup(() => { log.push('Ecl'); r.dispose(f); log.push('Ecl-end'); }); });
    r.effect(() => { log.push('G' + s()); });
    log.length = 0; d(); log.push('ret');
    return log.join(',') + ' live ' + live(r);
});
row('DESTROY', () => {
    const r = createRegistry(), s = r.signal(0); const log = [];
    const d = r.effect(() => { log.push('E' + s()); r.onCleanup(() => { log.push('cl'); r.destroy(); log.push('cl-end'); }); });
    r.effect(() => { log.push('G' + s()); });
    log.length = 0; let de = 'none'; try { d(); } catch (e) { de = em2(e); }
    let after = 'ok'; try { const s2 = r.signal(0); r.effect(() => { log.push('H' + s2()); }); s2.set(1); } catch (e) { after = em2(e); }
    return log.join(',') + ' dispose ' + de + ' after ' + after;
});
row('SNAPB', () => {
    const r = createRegistry(), s = r.signal(0); let m = 'none';
    const d = r.effect(() => { s(); r.onCleanup(() => { try { r.snapshot(); } catch (e) { m = e.message.replace('[lite-signal] snapshot: graph not settled ', ''); } }); });
    r.batch(() => d()); return m;
});
row('SNAPF', () => {
    const r = createRegistry(), s = r.signal(0), t = r.signal(0); let m = 'none';
    const d = r.effect(() => { s(); r.onCleanup(() => { try { r.snapshot(); } catch (e) { m = e.message.replace('[lite-signal] snapshot: graph not settled ', ''); } }); });
    r.effect(() => { if (t() === 1) r.dispose(d); }); t.set(1); return m;
});
// SNAPT: snapshot from a child effect's cleanup while its scheduler-driven owner re-runs outside any flush
row('SNAPT', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let m = 'ok';
    r.effect(() => { s(); r.effect(() => { r.onCleanup(() => { try { r.snapshot(); } catch (e) { m = e.message.replace('[lite-signal] snapshot: graph not settled ', ''); } }); }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    s.set(1); while (pend.length) pend.shift()();
    return m + ' live ' + live(r);
});
// THF / THFT: a cleanup attached with runWithOwner to a scheduler effect whose FIRST run is still pending; the cleanup
// drains the first-run thunk (THFT: then throws). The node is dead at entry: no first run any more
row('THF', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, de = 'none';
    const d = r.effect(() => { body++; s(); }, { scheduler: (t) => pend.push(t) });
    r.runWithOwner(d, () => r.onCleanup(() => { while (pend.length) pend.shift()(); }));
    try { r.dispose(d); } catch (e) { de = em2(e); }
    const b1 = body; s.set(1); while (pend.length) pend.shift()();
    return 'dispose ' + de + ' body ' + b1 + ' | after write body ' + body + ' live ' + live(r);
});
row('THFT', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, de = 'none';
    const d = r.effect(() => { body++; s(); }, { scheduler: (t) => pend.push(t) });
    r.runWithOwner(d, () => r.onCleanup(() => { while (pend.length) pend.shift()(); throw new Error('cl'); }));
    try { r.dispose(d); } catch (e) { de = em2(e); }
    const b1 = body, p1 = pend.length; while (pend.length) pend.shift()();
    const b2 = body; s.set(1); while (pend.length) pend.shift()();
    return 'dispose ' + de + ' body ' + b1 + ' pend ' + p1 + ' drained ' + b2 + ' | after write body ' + body + ' live ' + live(r);
});
// THB: TH with the dispose inside batch() (no queue involved: the drained thunk calls executeEffect directly)
row('THB', () => {
    const r = createRegistry(), s = r.signal(0), pend = []; let body = 0, kids = 0;
    const d = r.effect(() => { body++; s(); r.effect(() => { kids++; }); r.onCleanup(() => { while (pend.length) pend.shift()(); }); }, { scheduler: (t) => pend.push(t) });
    while (pend.length) pend.shift()();
    s.set(1); const b0 = body, k0 = kids; let de = 'none';
    try { r.batch(() => d()); } catch (e) { de = em2(e); }
    return 'dispose ' + de + ' | body ' + (body - b0) + ' kids ' + (kids - k0) + ' live ' + live(r);
}, 'dispose none | body 0 kids 0 live 1');
// END
console.log(out.join('\n'));
