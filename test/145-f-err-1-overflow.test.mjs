/**
 * F-ERR-1 (LEDGER #133 + the null throw, 1.6.1): after a stack overflow inside a flush, flushEffects must not throw that flush's errors (or
 * `null`) from a later clean write. Rule under test: flushErrorCount is zeroed BEFORE any step that can overflow (a loop back-edge, the splice).
 *
 * Deterministic by fault injection: a text copy of the engine (every anchor count-checked = 1) where a loop update expression or the splice
 * throws a RangeError once when armed. That is where a JumpLoop / call overflow lands (CI run 50431443007, test/117). The control is the frozen
 * base test/fixtures/Signal-04a4fde3.js (sha checked): the same rows give the broken values there.
 * A7 is the real overflow sweep (--jitless children, the warm-up count varies the interrupt budget phase); the base counts are REPORTED only.
 * A7 can only go red for the splice half; the null half rests on A1 and test/117.
 * A6 is KNOWN and out of scope: entries behind an overflowing back-edge stay QUEUED until reset().
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ENGINE_PATH = fileURLToPath(new URL("../Signal.js", import.meta.url));
const BASE_PATH = fileURLToPath(new URL("./fixtures/Signal-04a4fde3.js", import.meta.url));
const ENGINE = readFileSync(ENGINE_PATH, "utf8"), BASE = readFileSync(BASE_PATH, "utf8");
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';

function rep(t, from, to) {
    const p = t.split(from);
    assert.equal(p.length, 2, "anchor matched " + (p.length - 1) + " times: " + from.slice(0, 80));
    return p[0] + to + p[1];
}

// ---- fault injection ------------------------------------------------------
const FI = { armed: new Map(), fired: [], buf: null };   // armed: site -> passes to let through before the one throw
FI.hit = (site) => {
    const left = FI.armed.get(site);
    if (left === undefined) return;
    if (left > 0) { FI.armed.set(site, left - 1); return; }
    FI.armed.delete(site);
    FI.fired.push(site);
    const e = new RangeError("injected " + site); e.site = site; throw e;
};
globalThis.__ferr145 = FI;
const ENTRY = "for (let i = 0; i < toRun; i++) {";
const SITES = {
    engine: { nul: "for (let i = 0; i < n; i++) flushErrorBuffer[i] = null;", splice: "flushErrorBuffer.splice(0, n)" },
    base: { nul: "                for (let i = 0; i < flushErrorCount; i++) flushErrorBuffer[i] = null;", splice: "flushErrorBuffer.splice(0, flushErrorCount)" }
};
const load = (t) => import("data:text/javascript;base64," + Buffer.from(rep(t, WATCH_LINE, ""), "utf8").toString("base64"));
function inject(text, sites) {
    let t = rep(text, "const flushErrorBuffer = [];", "const flushErrorBuffer = []; globalThis.__ferr145.buf = flushErrorBuffer;");
    t = rep(t, ENTRY, ENTRY.replace("i++", "(globalThis.__ferr145.hit('entry'), i++)"));
    t = rep(t, sites.nul, sites.nul.replace("i++", "(globalThis.__ferr145.hit('null'), i++)"));
    return rep(t, sites.splice, "(globalThis.__ferr145.hit('splice'), " + sites.splice + ")");
}

// ---- one world: n effects on one signal; plan[k] = the error effect k throws on its next run ------------------------
function world(K, n) {
    FI.armed.clear(); FI.fired.length = 0;
    const r = K.createRegistry({ maxNodes: 64 }), s = r.signal(0), plan = new Array(n).fill(null), runs = new Array(n).fill(0);
    const names = new Map();
    for (let k = 0; k < n; k++) r.effect(() => { s(); runs[k]++; if (plan[k] !== null) throw plan[k]; });
    let v = 0;
    const nameOf = (e) => names.get(e) || "?" + String(e);
    const label = (e) => {
        if (e === null) return "null";
        if (e instanceof RangeError && e.site) return "RangeError@" + e.site;
        if (e instanceof AggregateError) return "Agg(" + e.message + ")[" + e.errors.map(nameOf).join() + "]";
        return nameOf(e);
    };
    // one write: `errs` = error names for effects 0.. (none = a clean write), `arm` = [site, passes let through] pairs. Returns [what it threw, runs per effect]
    const write = (errs = [], arm = []) => {
        for (let k = 0; k < n; k++) { plan[k] = null; if (errs[k]) { plan[k] = new Error(errs[k]); names.set(plan[k], errs[k]); } }
        for (const [site, skip] of arm) FI.armed.set(site, skip);
        const r0 = runs.slice(); let out = "none";
        try { s.set(++v); } catch (e) { out = label(e); }
        return out + " " + runs.map((x, k) => x - r0[k]).join("");
    };
    return { r, write, buf: () => FI.buf.filter((x) => x !== null).map(nameOf).join() };
}
const AGG = "Agg(Effects threw during flush)";

// Each row returns plain data, so the engine, the base and every mutant are compared with exact values.
// Fault pairs: LAST(n) = the entry loop's back-edge after its last of n entries (every effect ran), then the nulling loop's first back-edge.
const LAST = (n) => [["entry", n - 1], ["null", 0]], SPLICE = [["splice", 0]];
const rowA1 = (K) => { const w = world(K, 1); return [w.write(["e1"], LAST(1)), FI.fired.join(), w.write(), w.write()]; };
const rowA2 = (K) => { const w = world(K, 2); return [w.write(["e1", "e2"], SPLICE), FI.fired.join(), w.write(), w.write()]; };
const rowAfter = (K, first, order) => {
    const w = world(K, 3), out = [first === "A1" ? w.write(["p1", "p2", "p3"], LAST(3)) : w.write(["p1", "p2", "p3"], SPLICE)];
    for (const n of order) out.push(w.write(["x1", "x2", "x3"].slice(0, n)), w.write());
    return out;
};
const rowA5 = (K) => {
    const w = world(K, 2);
    return [w.write(["e1"]), w.buf(), w.write(), w.write(["e2", "e3"]), w.buf(), w.write()];
};
// slots: the splice fault keeps its errors in the buffer (accepted); an abnormal exit releases exactly the slots it counted
const rowSlots = (K) => {
    const w = world(K, 3), out = [];
    w.write(["c1", "c2"], SPLICE); out.push(w.buf());
    out.push(w.write(["d1"], [["entry", 2]]), w.buf());
    out.push(w.write(["f1", "f2", "f3"], [["entry", 2]]), w.buf());
    return out;
};
const rowA6 = (K) => {
    const w = world(K, 2), out = [w.write([], [["entry", 0]]), FI.fired.join()];
    for (let k = 0; k < 3; k++) out.push(w.write());
    let snap = "accepted"; try { w.r.snapshot(); } catch (e) { snap = e.message; }
    let reset = "accepted"; try { w.r.reset(); } catch (e) { reset = e.message; }
    out.push(/scheduled effect run pending/.test(snap) ? "snapshot refused: pending" : snap, "reset " + reset);
    return out;
};

const WANT = {
    A1: ["RangeError@null 1", "entry,null", "none 1", "none 1"],
    A2: ["RangeError@splice 11", "splice", "none 11", "none 11"],
    A5: ["e1 11", "", "none 11", AGG + "[e2,e3] 11", "", "none 11"],
    A6: ["RangeError@entry 10", "entry", "none 10", "none 10", "none 10", "snapshot refused: pending", "reset accepted"],
    SLOTS: ["c1,c2", "RangeError@entry 111", "c2", "RangeError@entry 111", ""]
};
const BASE_A1 = ["RangeError@null 1", "entry,null", "null 1", "none 1"];
const BASE_A2 = ["RangeError@splice 11", "splice", AGG + "[e1,e2] 11", "none 11"];

const E = await load(inject(ENGINE, SITES.engine)), B = await load(inject(BASE, SITES.base));

describe("F-ERR-1 fault injection: an overflow inside a flush never leaks into a later write", () => {
    it("frozen base identity: test/fixtures/Signal-04a4fde3.js", () => {
        assert.equal(createHash("sha256").update(BASE).digest("hex").slice(0, 8), "04a4fde3");
    });
    it("A1 entry-loop and nulling-loop back-edges throw: the next clean write throws nothing and runs", () => assert.deepEqual(rowA1(E), WANT.A1));
    it("A1 [RED reference] base: the next clean write throws exactly null", () => assert.deepEqual(rowA1(B), BASE_A1));
    it("A2 the splice throws: the write throws the RangeError, the next clean write throws nothing", () => assert.deepEqual(rowA2(E), WANT.A2));
    it("A2 [RED reference] base: the next clean write throws the stale AggregateError [e1, e2]", () => assert.deepEqual(rowA2(B), BASE_A2));
    for (const [id, first] of [["A3", "A2"], ["A4", "A1"]]) for (const order of [[1, 3], [3, 1], [2, 1]]) {
        it(id + " after " + first + ": flushes with " + order.join(" then ") + " error(s) throw exactly those, in order", () => {
            assert.deepEqual(rowAfter(E, first, order), [(first === "A1" ? "RangeError@null" : "RangeError@splice") + " 111",
                ...order.flatMap((n) => [(n === 1 ? "x1" : AGG + "[" + ["x1", "x2", "x3"].slice(0, n) + "]") + " 111", "none 111"])]);
        });
    }
    it("A5 no fault: one error by identity, two as an AggregateError in order, slots released, clean write after (engine == base)", () => {
        assert.deepEqual(rowA5(E), WANT.A5);
        assert.deepEqual(rowA5(B), WANT.A5);
    });
    it("slots: an abnormal exit nulls exactly the slots it counted", () => assert.deepEqual(rowSlots(E), WANT.SLOTS));
    it("A6 [KNOWN, out of scope] entries behind an overflowing entry-loop back-edge stay queued until reset() (engine == base)", () => {
        assert.deepEqual(rowA6(E), WANT.A6);
        assert.deepEqual(rowA6(B), WANT.A6);
    });
});

// ---- A8: named mutants of the new lines; each gives a wrong value in exactly the rows listed ------------------------
const FIN = "                flushErrorCount = 0;   // F-ERR-1: before the loop, whose back-edge can overflow\n";
const NUL = "                for (let i = 0; i < n; i++) flushErrorBuffer[i] = null;\n";
const TAIL0 = "            flushErrorCount = 0;   // F-ERR-1: before the splice, which can overflow\n";
const THROW1 = "                throw err;\n            }\n            throw new AggregateError(flushErrorBuffer.splice(0, n)";
const ZERO = "flushErrorCount = 0;";
const MUTANTS = {
    "ZERO-AFTER-NULLING-LOOP": [(t) => rep(rep(t, FIN, ""), NUL, NUL + "                " + ZERO + "\n"), "A1 A4"],
    "ZERO-AFTER-SPLICE": [(t) => rep(rep(t, TAIL0, ""), THROW1, "                " + ZERO + " throw err;\n            }\n            const errs = flushErrorBuffer.splice(0, n); " + ZERO
        + "\n            throw new AggregateError(errs"), "A2 A3 SLOTS", "flushErrorBuffer.splice(0, n)"],
    "NO-ZERO-1-ERROR-ARM": [(t) => rep(rep(t, TAIL0, ""), THROW1, THROW1.replace("            throw new", "            " + ZERO + "\n            throw new")), "A3 A4 A5"],
    "SPLICE-N-MINUS-1": [(t) => rep(t, "flushErrorBuffer.splice(0, n)", "flushErrorBuffer.splice(0, n - 1)"), "A3 A4 A5", "flushErrorBuffer.splice(0, n - 1)"],
    "SLOT0-KEPT-1-ERROR-ARM": [(t) => rep(t, "                flushErrorBuffer[0] = null;\n                throw err;\n", "                throw err;\n"), "A5"],
    "NULLING-LOOP-DROPPED": [(t) => rep(t, NUL, NUL.replace("i < n", "i < 0")), "A1 A4 SLOTS", null, "for (let i = 0; i < 0; i++) flushErrorBuffer[i] = null;"],
    "NULLING-LOOP-N-MINUS-1": [(t) => rep(t, NUL, NUL.replace("i < n", "i < n - 1")), "A1 SLOTS", null, "for (let i = 0; i < n - 1; i++) flushErrorBuffer[i] = null;"],
    "NO-ZERO-IN-FINALLY": [(t) => rep(t, FIN, ""), "A1 A4"],
    "SPLICE-ALL": [(t) => rep(t, "flushErrorBuffer.splice(0, n)", "flushErrorBuffer.splice(0)"), "A3 A4", "flushErrorBuffer.splice(0)"],
    "FINALLY-ZERO-ONLY-FOR-1": [(t) => rep(t, FIN, "                if (n === 1) flushErrorCount = 0;\n"), "A4"]
};
const ROWS = { A1: rowA1, A2: rowA2, A3: (K) => rowAfter(K, "A2", [2, 1, 3]), A4: (K) => rowAfter(K, "A1", [2, 1, 3]), A5: rowA5, A6: rowA6, SLOTS: rowSlots };
describe("F-ERR-1 A8 mutants", () => {
    for (const [name, [edit, want, splice, nul]] of Object.entries(MUTANTS)) {
        it(name + ": caught by " + want, async () => {
            const M = await load(inject(edit(ENGINE), { splice: splice || SITES.engine.splice, nul: nul || SITES.engine.nul }));
            const red = Object.keys(ROWS).filter((k) => JSON.stringify(ROWS[k](M)) !== JSON.stringify(ROWS[k](E)));
            assert.equal(red.join(" "), want);
        });
    }
});

// ---- A7: real overflow sweep. One --jitless child per (shape, warm-up count); deep recursion writes a signal, then three shallow writes -----
const CHILD = `
import { readFileSync } from "node:fs";
const [path, shape, warm] = process.argv.slice(1), p = readFileSync(path, "utf8").split(${JSON.stringify(WATCH_LINE)});
if (p.length !== 2) throw new Error("Watch line matched " + (p.length - 1));
const { createRegistry } = await import("data:text/javascript;base64," + Buffer.from(p[0] + p[1]).toString("base64"));
const P = 32, ARGS = []; for (let o = 0; o < P; o++) ARGS.push(new Array(o).fill(0));
let S = null; const leaf = () => { S.set(1); }, f = (n, o) => (n === 0 ? leaf.apply(null, ARGS[o]) : f(n - 1, o) + 0);
const out = { ovf: 0, nulls: 0, other: 0 };
function cell(d, o, rec) {
    const r = createRegistry({ maxNodes: 64, prealloc: "lazy" }), s = r.signal(0), a = r.signal(0), b = r.signal(0);
    if (shape === "computed") { const c = r.computed(() => s() + a()); r.effect(() => { c(); b(); }); }
    else { r.effect(() => { s(); a(); b(); }); r.effect(() => { s(); a(); b(); }); }
    S = s; let ok = true; try { f(d, o); } catch { ok = false; }
    if (ok || !rec) return ok;
    out.ovf++;
    for (const [x, v] of [[s, 5], [a, 6], [b, 7]]) { try { x.set(v); } catch (e) { if (e === null) out.nulls++; else out.other++; } }
    return false;
}
for (let w = 0; w < +warm; w++) cell(50, w % P);
let lo = 1, hi = 1 << 20; while (lo < hi) { const m = (lo + hi) >> 1; if (cell(m, 0)) lo = m + 1; else hi = m; }
for (let d = lo - 4; d <= lo + 20; d++) for (let o = 0; o < P; o++) cell(d, o, true);
console.log(JSON.stringify(out));`;
const sweepOne = (path, shape, warm) => new Promise((res) => {
    const c = spawn(process.execPath, ["--jitless", "--max-old-space-size=512", "--input-type=module", "-e", CHILD, path, shape, String(warm)],
        { stdio: ["ignore", "pipe", "pipe"], timeout: 60000, killSignal: "SIGKILL", env: process.platform === "win32" ? process.env : {} });
    let o = "", e = ""; c.stdout.on("data", (d) => o += d); c.stderr.on("data", (d) => e += d);
    c.on("error", (x) => res({ bad: String(x) }));
    c.on("close", (code, sig) => { if (code !== 0) res({ bad: "child " + code + "/" + sig + " " + e.slice(-300) }); else res(JSON.parse(o)); });
});
async function sweep(path, warms) {
    const jobs = [], sum = { runs: 0, ovf: 0, nulls: 0, other: 0, bad: [] };
    for (const w of warms) for (const sh of ["computed", "two"]) jobs.push([sh, w]);
    await Promise.all(Array.from({ length: 4 }, async () => {
        while (jobs.length) {
            const [sh, w] = jobs.shift(), v = await sweepOne(path, sh, w);
            sum.runs++;
            if (v.bad) sum.bad.push(v.bad); else { sum.ovf += v.ovf; sum.nulls += v.nulls; sum.other += v.other; }
        }
    }));
    return sum;
}
describe("F-ERR-1 A7 real overflow sweep (--jitless, warm-up count varied)", () => {
    it("engine: no clean write after an overflow throws null or an old error", async (t) => {
        const g = await sweep(ENGINE_PATH, [200, 207, 221, 242, 263, 298, 333, 375]);
        t.diagnostic("engine " + JSON.stringify(g));
        assert.deepEqual(g.bad, []);
        assert.ok(g.ovf > 0, "no cell overflowed: the sweep is empty");
        assert.equal(g.nulls, 0); assert.equal(g.other, 0);
        t.diagnostic("REPORTED, host-bound, not asserted: base " + JSON.stringify(await sweep(BASE_PATH, [200, 242, 298])));
    });
});
