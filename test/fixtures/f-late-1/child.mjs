// Child for test/144-f-late-1-dispose.test.mjs (A14 GC, A15 retention). Prints ONE JSON line. Not a test file.
// modes: gc  (needs --expose-gc --single-threaded; A14: top-level dispose cycles, effect reads s, its cleanup writes s, one child)
//        ret (needs --expose-gc; A15: the same cycle on a maxNodes 64 'throw' registry, every cycle tracked by lite-leak)
// args JSON: { path: <abs Signal.js>, leak: <file URL of lite-leak>, cycles, windows, plant, leakOne }
import { pathToFileURL } from "node:url";
import { PerformanceObserver, constants as PC } from "node:perf_hooks";
import { getHeapSpaceStatistics } from "node:v8";

const JS_SPACES = ["new_space", "old_space", "new_large_object_space", "large_object_space"];
const spaces = () => { let u = 0; for (const s of getHeapSpaceStatistics()) if (JS_SPACES.includes(s.space_name)) u += s.space_used_size; return u; };
const fail = (m) => { console.error("f-late-1 child: " + m); process.exit(6); };
const [mode, argJson] = process.argv.slice(2);
const A = JSON.parse(argJson);
if (typeof globalThis.gc !== "function") fail("--expose-gc missing");
const M = await import(pathToFileURL(A.path).href);
const tick = () => new Promise((res) => setTimeout(res, 15));
let SINK = null;   // module-scope store: the planted allocation survives escape analysis

if (mode === "gc") {
    if (!process.execArgv.includes("--single-threaded")) { console.error("f-late-1 child: GC mode needs --single-threaded"); process.exit(3); }
    let majors = 0, scav = 0;
    new PerformanceObserver((l) => { for (const en of l.getEntries()) { if (en.detail && en.detail.kind === PC.NODE_PERFORMANCE_GC_MAJOR) majors++; else scav++; } }).observe({ entryTypes: ["gc"] });
    // nw lane = the same cycle with a cleanup that does NOT write (no closing-flush work): the engine lane is judged net of it, because
    // creating the two effects allocates on every build (the lane's own cost), the write + closing-flush path must add nothing.
    // One cycle = a top-level effect d reads s, owns one child effect, and its cleanup writes s; d() disposes it (the closing
    // flush path). The bodies are shared functions, so the lane allocates no closure of its own.
    const mkLane = (plant, write) => {
        const r = M.createRegistry({ maxNodes: 64 });
        const s = r.signal(0);
        let acc = 0;
        const childBody = () => { acc = (acc + 1) & 0xFFFF; };
        const cl = () => { const v = s.peek() + 1; if (write) s.set(v); if (plant) SINK = { a: v, b: acc }; };
        const body = () => { s(); r.effect(childBody); r.onCleanup(cl); };
        const step = (n) => { for (let k = 0; k < n; k++) { const d = r.effect(body); d(); } if (acc < 0) throw new Error("unreachable"); };
        return step;
    };
    // base: an empty step with the SAME checkpoint driver (getHeapSpaceStatistics() allocates per call; every lane is reported net of it)
    let bacc = 0;
    const baseStep = (n) => { for (let k = 0; k < n; k++) bacc = (bacc + 1) & 0xFFFF; if (bacc < 0) throw new Error("unreachable"); };
    const lanes = { base: baseStep, nw: mkLane(false, false), eng: mkLane(false, true), ctl: mkLane(true, true) };
    const lane = async (name) => {
        const step = lanes[name], W = A.windows, n = A.cycles / W;
        globalThis.gc(); await tick();
        const sc0 = scav, mj0 = majors;
        const xs = [0], ys = [spaces()];
        for (let w = 1; w <= W; w++) { step(n); xs.push(w * n); ys.push(spaces()); }
        await tick();
        const m = xs.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (let q = 0; q < m; q++) { sx += xs[q]; sy += ys[q]; sxx += xs[q] * xs[q]; sxy += xs[q] * ys[q]; }
        const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx);
        return { slope, scav: scav - sc0, maxMajor: majors - mj0, cycles: A.cycles };
    };
    for (const k of Object.keys(lanes)) lanes[k](20000);   // warm every lane
    const out = { base: await lane("base"), nw: await lane("nw"), eng: await lane("eng"), ctl: await lane("ctl") };
    console.log(JSON.stringify(out));
} else if (mode === "ret") {
    const { createLeakTracker } = await import(A.leak);
    const tr = createLeakTracker({ name: "flate1ret", onLeak() {}, onWarning() {} });
    const settle = async () => { for (let t = 0; t < 60 && tr.size() !== 0; t++) { globalThis.gc(); await new Promise((r) => setTimeout(r, 20)); } return tr.size(); };
    const r = M.createRegistry({ maxNodes: 64, onCapacityExceeded: "throw" });
    const s = r.signal(0);
    const before = r.snapshot().nodes.length;
    let thrownAt = null, thrownMsg = null, done = 0, lateBodies = 0, bodies = 0, disposing = false;
    function cycle(i) {   // own frame: nothing of the cycle stays reachable from the loop
        const tag = { i };
        tr.track(tag, null, i + 1);
        const d = r.effect(() => { s(); void tag.i; bodies++; if (disposing) lateBodies++; r.effect(() => { void tag.i; }); r.onCleanup(() => { s.set(s.peek() + 1); }); });
        if (A.leakOne) r.signal(i);   // control: one undisposed signal per cycle
        disposing = true; d(); disposing = false;
    }
    for (let i = 0; i < A.cycles; i++) {
        try { cycle(i); done++; } catch (e) { thrownAt = i; thrownMsg = String(e && e.message).slice(0, 60); disposing = false; break; }
    }
    const left = await settle();
    let after = -1; try { after = r.snapshot().nodes.length; } catch (e) { after = "ERR:" + String(e.message).slice(0, 60); }
    console.log(JSON.stringify({ cycles: done, thrownAt, thrownMsg, trackerLeft: left, before, after, bodies, lateBodies }));
} else fail("unknown mode " + mode);
