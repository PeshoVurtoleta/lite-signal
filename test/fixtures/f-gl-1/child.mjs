// Child for test/142-f-gl-1-order.test.mjs (A8 GC, A9 retention). Prints ONE JSON line. Not a test file.
// modes: gc  (needs --expose-gc --single-threaded; A8: walk-only chain O -> M -> C, only C's dep written)
//        ret (needs --expose-gc; A9: createRoot O -> M -> C, all queued, dispose the root, maxNodes 64 'throw')
// args JSON: { path: <abs Signal.js>, leak: <file URL of lite-leak>, flushes, windows, plant, leakOne }
import { pathToFileURL } from "node:url";
import { PerformanceObserver, constants as PC } from "node:perf_hooks";
import { getHeapSpaceStatistics } from "node:v8";

const JS_SPACES = ["new_space", "old_space", "new_large_object_space", "large_object_space"];
const spaces = () => { let u = 0; for (const s of getHeapSpaceStatistics()) if (JS_SPACES.includes(s.space_name)) u += s.space_used_size; return u; };
const fail = (m) => { console.error("f-gl-1 child: " + m); process.exit(6); };
const [mode, argJson] = process.argv.slice(2);
const A = JSON.parse(argJson);
if (typeof globalThis.gc !== "function") fail("--expose-gc missing");
const M = await import(pathToFileURL(A.path).href);
const tick = () => new Promise((res) => setTimeout(res, 15));
let SINK = null;   // module-scope store: the planted allocation survives escape analysis

if (mode === "gc") {
    if (!process.execArgv.includes("--single-threaded")) { console.error("f-gl-1 child: GC mode needs --single-threaded"); process.exit(3); }
    let majors = 0, scav = 0;
    new PerformanceObserver((l) => { for (const en of l.getEntries()) { if (en.detail && en.detail.kind === PC.NODE_PERFORMANCE_GC_MAJOR) majors++; else scav++; } }).observe({ entryTypes: ["gc"] });
    // chain O -> M -> C; O and M have no deps and are never queued, C reads d. Writing d queues ONLY C: the entry takes the
    // runQueuedOwners walk (two ancestors, none QUEUED) and returns without running anything.
    const mkLane = (plant) => {
        const r = M.createRegistry({ maxNodes: 64 });
        const d = r.signal(0);
        let acc = 0;
        r.effect(() => { r.effect(() => { r.effect(() => { const v = d(); acc = (acc + v) & 0xFFFF; if (plant) SINK = { a: v, b: acc }; }); }); });
        let i = 0;
        const step = (n) => { for (let k = 0; k < n; k++) d.set(++i); if (acc < 0) throw new Error("unreachable"); };
        return step;
    };
    // base: an empty step with the SAME checkpoint driver. getHeapSpaceStatistics() allocates per call (~3 KB), a constant per checkpoint that
    // reads as a slope of ~0.35 B/op against 100000 flushes; every lane is reported net of this lane (test/37's "empty" lane).
    let bacc = 0;
    const baseStep = (n) => { for (let k = 0; k < n; k++) bacc = (bacc + 1) & 0xFFFF; if (bacc < 0) throw new Error("unreachable"); };
    const lanes = { base: baseStep, eng: mkLane(false), ctl: mkLane(true) };
    const lane = async (name) => {
        const step = lanes[name], W = A.windows, n = A.flushes / W;
        globalThis.gc(); await tick();
        const sc0 = scav, mj0 = majors;
        const xs = [0], ys = [spaces()];
        for (let w = 1; w <= W; w++) { step(n); xs.push(w * n); ys.push(spaces()); }
        await tick();
        // least-squares slope of used bytes against cumulative flushes: a constant offset (the driver) drops out
        const m = xs.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (let q = 0; q < m; q++) { sx += xs[q]; sy += ys[q]; sxx += xs[q] * xs[q]; sxy += xs[q] * ys[q]; }
        const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx);
        return { slope, scav: scav - sc0, maxMajor: majors - mj0, flushes: A.flushes };
    };
    for (const k of Object.keys(lanes)) lanes[k](60000);   // warm: TurboFan on the flush path, both lanes
    const out = { base: await lane("base"), eng: await lane("eng"), ctl: await lane("ctl") };
    console.log(JSON.stringify(out));
} else if (mode === "ret") {
    const { createLeakTracker } = await import(A.leak);
    const tr = createLeakTracker({ name: "fgl1ret", onLeak() {}, onWarning() {} });
    const settle = async () => { for (let t = 0; t < 60 && tr.size() !== 0; t++) { globalThis.gc(); await new Promise((r) => setTimeout(r, 20)); } return tr.size(); };
    const r = M.createRegistry({ maxNodes: 64, onCapacityExceeded: "throw" });
    const a = r.signal(0), b = r.signal(0), c = r.signal(0);
    const before = r.snapshot().nodes.length;
    let thrownAt = null, thrownMsg = null, done = 0;
    const LOG = [];   // cycle 0 only: the run order of O / M / C (proof that the walk ran in walk mode)
    let oRuns = 0;
    function cycle(i) {   // own frame: nothing of the cycle stays reachable from the loop
        const tag = { i };
        tr.track(tag, null, i + 1);
        const O = r.createRoot(() => r.effect(() => {
            a(); void tag.i; oRuns++; if (i === 0) LOG.push("O");
            r.effect(() => { b(); void tag.i; if (i === 0) LOG.push("M"); r.effect(() => { c(); void tag.i; if (i === 0) LOG.push("C"); }); });
        }));
        if (A.leakOne) r.signal(i);   // control: one undisposed signal per cycle
        if (A.walk) {
            // A9-WALK: write C's dep FIRST so C's entry heads the queue; O, M, C all QUEUED; the flush walks (O re-runs before C), THEN the root goes
            if (i === 0) LOG.push("|");
            r.batch(() => { c.set(i + 1); b.set(i + 1); a.set(i + 1); });
            r.dispose(O);
        } else {
            r.batch(() => { a.set(i + 1); b.set(i + 1); c.set(i + 1); r.dispose(O); });   // dispose-in-batch pin: every entry is stale, the walk never runs
        }
    }
    for (let i = 0; i < A.cycles; i++) {
        try { cycle(i); done++; } catch (e) { thrownAt = i; thrownMsg = String(e && e.message).slice(0, 60); break; }
    }
    const left = await settle();
    let after = -1; try { after = r.snapshot().nodes.length; } catch (e) { after = "ERR:" + String(e.message).slice(0, 60); }
    console.log(JSON.stringify({ cycles: done, thrownAt, thrownMsg, trackerLeft: left, before, after, oRuns, firstOrder: LOG.join(",") }));
} else fail("unknown mode " + mode);
