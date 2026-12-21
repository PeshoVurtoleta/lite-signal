// The dispose-path driver of test/128 (cells dispose/turbo, dispose/maglev). The text below the header is test/118's DISPOSE_DRIVER_SRC with its
// loop raised 2000 -> 20000 (at 2000 TurboFan compiled no dispose-path host) and two more public disposes per iteration (q, o; ruling O-B4-1).
// test/128's other drivers never dispose, so without this one no dispose-path inlining decision is traced. It reaches:
// top-level leaf disposes (x, w: disposeGuarded -> tryLeafDispose), rung A (y: 3 deps; z: a signal with a subscriber: disposeGuarded ->
// disposeNode, no batch bracket), and an effect re-run whose owned children are leaves (l1, l2: cascadeLoop -> tryLeafDispose) or not
// (k, with its own cleanup: cascadeLoop -> teardown); and disposeGuarded's top-level batch bracket (q: a computed with its own cleanup; o: an
// effect owning a computed it created). Staged beside ONE build as ./driver.mjs, like effect-driver.mjs.
import { signal, computed, effect, dispose, onCleanup } from './Signal.js';
const a = signal(0), b = signal(1), c = signal(2), sink = new Int32Array(1);
effect(() => { a(); const l1 = computed(() => b() + 1), l2 = computed(() => b() + c()); sink[0] = (sink[0] + l1.peek() + l2.peek()) | 0;
    const k = computed(() => { onCleanup(() => {}); return b(); }); sink[0] = (sink[0] + k()) | 0; });
for (let i = 0; i < 20000; i++) {
    const x = computed(() => a() + b()); sink[0] = (sink[0] + x()) | 0; dispose(x);
    const y = computed(() => a() + b() + c()); sink[0] = (sink[0] + y()) | 0; dispose(y);
    const z = signal(i), w = computed(() => z() + 1); sink[0] = (sink[0] + w()) | 0; dispose(z); dispose(w);
    const q = computed(() => { onCleanup(() => {}); return a() + 1; }); sink[0] = (sink[0] + q()) | 0; dispose(q);
    const o = effect(() => { const ch = computed(() => b() + 2); sink[0] = (sink[0] + ch()) | 0; }); dispose(o);
    a.set(i + 1);
}
if (sink[0] === 7) console.log('');
