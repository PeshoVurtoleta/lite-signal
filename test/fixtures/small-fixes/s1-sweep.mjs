// Child of test/149 (S1). argv: <Signal.js> <kmax>. Prints one JSON line. Run with --jitless (no tier-up: the stack depth per frame is fixed).
// A computed's cleanup writes the computed's own source and throws, k frames below the stack limit. Two warm programs compile everything on the
// path except the UndeliveredCleanupError class, whose first use then needs a lazy compile near the limit.
import { pathToFileURL } from "node:url";
const { createRegistry } = await import(pathToFileURL(process.argv[2]).href);
function down(n, f) { return n === 0 ? f() : down(n - 1, f); }
const limit = () => { let lo = 100, hi = 60000; while (lo + 1 < hi) { const m = (lo + hi) >> 1; try { down(m, () => 0); lo = m; } catch { hi = m; } } return lo; };
function world(write, thr) {
    const r = createRegistry(), s = r.signal(0);
    let arm = true;
    const c = r.computed(() => { const v = s(); r.onCleanup(() => { if (!arm) return; arm = false; if (write) s.set(s.peek() + 1); if (thr) throw new Error("CLEAN"); }); return v; });
    c(); s.set(1);
    return { c, s, off: () => { arm = false; } };
}
const read = (w) => { try { return w.c(); } catch (e) { return e instanceof RangeError ? "RangeError" : e.message; } };
for (const [a, b] of [[false, true], [true, false]]) { const w = world(a, b); read(w); read(w); w.s.set(-5); read(w); }
limit();
let overflowed = 0; const stuck = [], wrong = [];
for (let k = 1; k <= +process.argv[3]; k++) {
    const w = world(true, true), L = limit();
    try { down(L - k, w.c); } catch (e) { if (e instanceof RangeError) overflowed++; }
    w.off();
    const seen = [read(w), read(w)], now = w.s.peek();
    w.s.set(-5);
    seen.push(read(w), read(w));
    if (seen.some((x) => String(x).includes("Circular"))) stuck.push(k);
    else if (seen[1] !== now || seen[3] !== -5) wrong.push(k);
}
console.log(JSON.stringify({ overflowed, stuck, wrong, done: true }));
