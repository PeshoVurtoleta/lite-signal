/**
 * Stack overflow inside a disposal (PROPOSAL T-8). Used by test/148 twice: in process with planted overflows (every site, every pass), and as a
 * child process for the real ones: node [flags] overflow.mjs <Signal.js> <mode> prints one JSON line.
 *
 * One cell = one tree (7 effects, 2 computeds, 2 outside readers, cleanups everywhere), one operation that overflows somewhere, then a retry from
 * a shallow stack and verdict(). The verdict names no depth and no site, so it holds on every host: the tree is gone, nothing of it
 * reacts, the counters and both pools are whole, reset() works, no cleanup ran twice.
 * A skipped cleanup is counted but is no defect of a REAL overflow: one that hits the entry of a user cleanup counts as a run (PROPOSAL Q3).
 */
import { pathToFileURL } from "node:url";

export const MODES = ["dispose", "rerun", "self", "scope", "reader", "reset"];
const BASE = 4;   // the signals s, t, q, x

export function build(M, mode) {
    const r = M.createRegistry({ maxNodes: 256, maxLinks: 512 }), clean = {}, outside = [];
    const s = r.signal(0), t = r.signal(0), q = r.signal(0), x = r.signal(0);
    const w = { r, s, t, q, clean, outside, runs: 0, ops: 0, stop: false, on: false, tree: null };
    r.observeObservers(t, { onDisconnect() {} });
    const count = (id) => { clean[id] = 0; r.onCleanup(() => { clean[id]++; }); };
    const kill = () => { if (w.on) { w.on = false; r.dispose(w.tree); } };
    w.tree = r.effect(() => {
        q();
        if (w.stop) return;
        count("root");
        for (let i = 0; i < 2; i++) {
            r.effect(() => {
                w.runs++; t(); s(); count("kid" + i);
                r.onCleanup(() => {});
                r.effect(() => { w.runs++; s(); t(); count("grandkid" + i); });
                const m = r.computed(() => { count("computed" + i); return t(); });
                r.effect(() => { w.runs++; m(); });
                // an outside reader of m; in mode "reader" its own body disposes the tree while its cursor stands on m's link
                outside.push(r.createRoot(() => r.effect(() => { m(); x(); if (mode === "reader") kill(); s(); })));
            });
        }
        if (mode === "self") kill();
    });
    r.onGraphMutation((op) => { if (op === 2) w.ops++; });
    w.op = {
        dispose: () => r.dispose(w.tree),
        rerun: () => { w.stop = true; q.set(1); },
        self: () => { w.on = true; q.set(1); },
        scope: () => r.runWithOwner(w.tree, () => r.dispose(w.tree)),
        reader: () => { w.on = true; x.set(1); },
        reset: () => r.reset()
    }[mode];
    return w;
}

// finishes the disposal from a shallow stack and returns the list of problems (empty = clean) and the cleanups that never ran
export function verdict(w, mode) {
    const { r } = w, bad = [], step = (what, f) => { try { f(); } catch (e) { bad.push(what + " threw " + String(e && e.message).slice(0, 60)); } };
    w.on = false; w.stop = true;
    step("outside", () => { for (const e of w.outside) r.dispose(e); });
    step("retry", () => { if (mode === "reset") r.reset(); else r.dispose(w.tree); });
    let st = r.stats();
    const nodes = mode === "reset" ? 0 : BASE;
    if (st.activeNodes !== nodes) bad.push("nodes " + st.activeNodes + "/" + nodes);
    if (st.activeLinks !== 0) bad.push("links " + st.activeLinks + "/0");
    if (st.signals + st.computeds + st.effects !== st.activeNodes) bad.push("kind counters");
    const runs = w.runs;
    step("write", () => { w.s.set(91); w.t.set(92); w.q.set(93); });
    if (w.runs !== runs) bad.push("a dead body ran");
    step("snapshot", () => r.snapshot());
    const skipped = Object.keys(w.clean).filter((k) => w.clean[k] === 0);
    for (const k of Object.keys(w.clean)) if (w.clean[k] > 1) bad.push("cleanup " + k + " ran " + w.clean[k] + " times");
    step("reset", () => {
        r.reset();
        const all = [];
        for (let i = 0; i < 256; i++) all.push(r.signal(i));   // the whole pool, every slot once
        for (let i = 0; i < 256; i++) if (all[i].peek() !== i) { bad.push("slot " + i + " shared"); break; }
        r.dispose(all[0]);
        let seen = 0;
        const e = r.effect(() => { seen = all[7](); });
        all[8].set(1); all[7].set(1234);
        if (seen !== 1234) bad.push("a new effect does not react");
        e();
    });
    return { bad, skipped };
}

// ---- the child process: real overflows at every stack depth where the operation just fits or just does not ---------------------------------------------------------------
const down = (d, f) => d === 0 ? f() : down(d - 1, f);
const hop = (f) => f();
const PHASES = 16;   // extra arguments on the last hop move the stack by 8 bytes each: together they cover one frame of down()
const isOverflow = (e) => e instanceof RangeError || (e && e.errors !== undefined && e.errors.some(isOverflow));
function limit() {
    const fits = (d) => { try { down(d, () => 0); return true; } catch { return false; } };
    let lo = 100, hi = 1 << 20;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (fits(m)) lo = m; else hi = m; }
    return lo;
}
function sweep(M, mode) {
    const out = { mode, cells: 0, fit: 0, overflow: 0, inside: 0, skipped: 0, badCells: 0, bad: [], other: [] };
    for (let i = 0; i < 3; i++) { const w = build(M, mode); w.op(); verdict(w, mode); }   // every function of the path is compiled before the sweep
    const L = limit(), at = (off, phase, f) => down(L - off, () => Reflect.apply(hop, null, [f, ...new Array(phase).fill(0)]));
    // edge = the smallest distance from the limit at which the whole operation fits (host-bound: found here, never pinned)
    const fits = (off) => { const w = build(M, mode); let ok = true; try { at(off, 0, w.op); } catch { ok = false; } verdict(w, mode); return ok; };
    let lo = 0, edge = 2000;
    while (edge - lo > 1) { const m = (lo + edge) >> 1; if (fits(m)) edge = m; else lo = m; }
    for (let phase = 0; phase < PHASES; phase++) for (let off = Math.max(0, edge - 20); off < Math.max(0, edge - 20) + 24; off++) {
        const w = build(M, mode), ops = w.ops;
        out.cells++;
        try { at(off, phase, w.op); out.fit++; } catch (e) {
            if (!isOverflow(e)) out.other.push(String(e && e.message).slice(0, 80));
            out.overflow++;
            if (w.ops > ops) out.inside++;   // an op 2 was already announced: the overflow came out of the walk
        }
        const v = verdict(w, mode);
        out.skipped += v.skipped.length;
        if (v.bad.length !== 0) { out.badCells++; if (out.bad.length < 4) out.bad.push("depth " + (L - off) + " phase " + phase + ": " + v.bad.join(", ")); }
    }
    return out;
}
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const M = await import(pathToFileURL(process.argv[2]).href);
    console.log(JSON.stringify(sweep(M, process.argv[3])));
}
