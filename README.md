# @zakkster/lite-signal

> Zero-GC reactive graph for hot paths. Object-pooled nodes, versioned push-pull propagation, 32-bit modular epochs. Built for 16ms render budgets and 1MB extension bundles.

[![npm version](https://img.shields.io/npm/v/@zakkster/lite-signal.svg?style=for-the-badge&color=latest)](https://www.npmjs.com/package/@zakkster/lite-signal)
[![sponsor](https://img.shields.io/badge/sponsor-PeshoVurtoleta-ea4aaa.svg?logo=github)](https://github.com/sponsors/PeshoVurtoleta)
![Zero-GC](https://img.shields.io/badge/Zero--GC-Engine-00C853?style=for-the-badge&logo=leaf&logoColor=white)
[![Benchmark](https://img.shields.io/badge/js--reactivity--benchmark-8th%20of%2029%20%28v1.6.0%29-00C853?style=for-the-badge)](https://github.com/volynetstyle/js-reactivity-benchmark)
[![npm bundle size](https://img.shields.io/bundlephobia/minzip/@zakkster/lite-signal?style=for-the-badge)](https://bundlephobia.com/result?p=@zakkster/lite-signal)
[![npm downloads](https://img.shields.io/npm/dm/@zakkster/lite-signal?style=for-the-badge&color=blue)](https://www.npmjs.com/package/@zakkster/lite-signal)
[![npm total downloads](https://img.shields.io/npm/dt/@zakkster/lite-signal?style=for-the-badge&color=blue)](https://www.npmjs.com/package/@zakkster/lite-signal)
[![Coverage Status](https://coveralls.io/repos/github/PeshoVurtoleta/lite-signal/badge.svg?branch=main)](https://coveralls.io/github/PeshoVurtoleta/lite-signal?branch=main)
![Tree-Shakeable](https://img.shields.io/badge/tree--shakeable-yes-brightgreen)
![TypeScript](https://img.shields.io/badge/TypeScript-Types-informational)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![license](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](./LICENSE.txt)

## 8th of 29 on the community reactivity benchmark (lite 1.6.0, upstream table of 2026-12-08)

On the upstream-published table of Andrii Volynets' [js-reactivity-benchmark](https://github.com/volynetstyle/js-reactivity-benchmark) (results at sourceCommit 1d08229, rendered 2026-12-08, benchmark semantics v5, node v24.15.0 linux/x64, 24 cloud machine shards, 3 machine rounds; 30 participants, 29 ranked), `lite-signal` 1.6.0 ranks **8th** with a family-balanced score of **1.74** (range 1.74-1.78 over the 3 machine sets; score = geomean of time / per-test best over 35 shared core scenarios, lower is better). Upstream marks its range as overlapping 7th place, s-js. reflex-quant is 1st (1.06), reflex 2nd (1.16), alien-signals 3rd (1.21). 1.5.2 was also 8th of 29, at 1.91, in the table of 2026-11-16 (sourceCommit f0d456c); that table used semantics v4, and upstream states that v4 and v5 scores must not be compared, so 1.91 -> 1.74 is not a speedup. At 1.5.0-beta it was 4th among 15 libraries (Andrii's host, 47 tests, plain geomean in ms): the field, the scorer and the hosts have all changed since.

| # | library | score | range (3 machine sets) |
| ---: | --- | ---: | --- |
| 1 | reflex-quant | 1.06 | 1.06-1.06 |
| 2 | reflex | 1.16 | 1.16-1.17 |
| 3 | alien-signals | 1.21 | 1.20-1.22 |
| 4 | @reactively | 1.48 | 1.47-1.48 |
| 5 | Preact Signals | 1.52 | 1.52-1.52 |
| 6 | anod | 1.69 | 1.69-1.69 |
| 7 | s-js | 1.74 | 1.73-1.75 |
| 8 | **lite-signal (1.6.0)** | **1.74** | **1.74-1.78** |
| 9 | @vue/reactivity 3.6 RC | 1.79 | 1.76-1.80 |
| 10 | rescript-signals | 1.82 | 1.81-1.83 |
| 11 | cellx | 1.89 | 1.86-1.91 |
| 14 | @vue/reactivity 3.5 | 2.33 | 2.27-2.37 |
| 21 | SolidJS | 3.73 | 3.72-3.77 |
| 23 | MobX | 4.37 | 4.33-4.43 |

Upstream's table, sourceCommit 1d08229, node v24.15.0 linux/x64, 24 shards; lite-signal entered as npm 1.6.0. Score = family-balanced geomean of time / per-test best (lower is better). Measured by upstream, not by this repo.

Who is fastest: in that table reflex-quant has 12 decisive wins by upstream's paired-range rule (upstream's published figure) and the lowest median on 27 of 51 tests (this repo's count over upstream's log); lite-signal has 0 lowest medians and 0 decisive wins.

Where lite-signal stands per workload group (upstream's figures, 1.00 = the best library on every test of the group): publication 1.19, push 1.36, baseline 1.38, update 1.59, creation 4.68. These five groups form the score. Creating a graph is its weak side; its other four group scores are between 1.19 and 1.59 (group averages, single tests can be further behind). Outside the score, upstream shows pull 1.27, lifecycle 2.39 and no large_graph figure (1 of 13 rows partial).

**1.6.0 against 1.5.2.** Upstream has not measured the two versions in one table, so the only direct comparison is local (below).

Local legs (Andrii's harness at clone 12f169b, semantics v4, 7 adapters, Apple M4 Pro, node v26.8.2 / v24.15.0, run count 1 per leg, 2026-11-24, formulas and inputs in [bench/andrii/2026-11-24/README.md](./bench/andrii/2026-11-24/README.md), geomean of time / alien over 51 rows): 1.6 vs 1.5.2 lazy is 0.983 / 0.979 (flat). Eager 1.6 is SLOWER than eager 1.5.2: 1.034 / 1.076, a regression on this protocol. alien-signals has the lowest time on 44 / 42 of 51 rows. 1.6.0's `registry.reset()` keeps the warmed pool where upstream's adapter destroys and rebuilds per test (bench/README.md calls destroy + rebuild the fair setup); on the same legs reset vs destroy is 0.832 / 0.889 (lazy) and 0.890 / 0.823 (eager). These rows are an adapter choice and are not ranked against upstream's table.

`lite-signal` is an object-pooled engine whose steady-state zero-GC is gated by `npm run test:torture` (lite-leak + lite-gc-profiler) and the `node:test` GC-count tests, not by any timing table. This cycle's local microscope, mirror and sweep results are in [Benchmarks](#benchmarks). (This suite measures reactivity *libraries*, not full UI frameworks like React or Angular.)

```bash
npm install @zakkster/lite-signal
```

```js
import { signal, computed, effect, batch } from "@zakkster/lite-signal";

const count = signal(0);
const double = computed(() => count() * 2);

effect(() => console.log("double is", double()));
// -> double is 0

count.set(21);
// -> double is 42
```

Synchronous, glitch-free, push-pull. No microtask queue, no allocations after warm-up, no surprises.

---

## Table of contents

- [Why this exists](#why-this-exists)
- [What you get](#what-you-get)
- [The case for object pooling](#the-case-for-object-pooling)
- [Architecture in one diagram](#architecture-in-one-diagram)
- [How a write propagates](#how-a-write-propagates)
- [API reference](#api-reference)
- [Watchers](#watchers)
- [Capacity, growth, and the link ceiling](#capacity-growth-and-the-link-ceiling)
- [Edge cases pinned down](#edge-cases-pinned-down)
- [Benchmarks](#benchmarks)
- [Testing strategy](#testing-strategy)
- [Test harnesses](#test-harnesses)
- [What this is not](#what-this-is-not)
- [Ecosystem](#ecosystem)
- [Browser and runtime support](#browser-and-runtime-support)
- [Integration recipes](#integration-recipes)
- [Conformance](#conformance)
- [FAQ](#faq)
- [npm scripts](#npm-scripts)

---

## Why this exists

Reactive graph libraries are now table-stakes for UI work. They all do the same thing: track reads, mark dirty, re-run on change. The differences live in the hot path.

`lite-signal` was built under three constraints simultaneously:

1. **No allocation after warm-up.** A 60fps Twitch overlay can't tolerate GC pauses. `set`, `peek`, and re-runs touch no heap (exceptions: a run that registers two or more `onCleanup` functions, see [onCleanup](#oncleanup), and the counter residual on Chrome / Electron, LEDGER #34, below).
2. **Zero microtasks.** Effects flush synchronously in the same call stack as `set()`. There is no scheduler queue. Predictable cause-and-effect makes debugging tractable.
3. **Survive forever.** A multi-day extension session can issue billions of writes. Internal versions use 32-bit modular arithmetic -- the engine never overflows; a node left unread for 2^31+ writes can miss one write (see "Counter widths and wrap limits").

Other libraries hit two of three. None of the ones I measured hit all three.

```mermaid
flowchart LR
  A[set called] --> B[bump globalVersion<br/>via 32-bit add]
  B --> C[markDownstream<br/>iterative DFS, stack linked through the nodes]
  C --> D[push observable effects<br/>to active queue buffer]
  D --> E{batch depth zero?}
  E -- yes --> F[flushEffects<br/>double-buffered swap]
  E -- no --> G[return,<br/>queue drains on batch close]
  F --> H[per-effect: pull deps,<br/>compare versions, re-run if dirty]
  H --> I[user code]
```

No microtask between `B` and `I`. No promise, no `queueMicrotask`. Just call stack.

---

## What you get

- **`signal(value, { equals? })`** -- root reactive cell. `set`, `peek`, `update`, `subscribe`.
- **`computed(fn, { equals? })`** -- memoized derivation. Lazy. Pulls deps on read.
- **`effect(fn, { scheduler? })`** -- side-effect runner. Returns a dispose function.
- **`dispose(api)`** -- universal disposal for signals, computeds, and effect handles. A foreign signal, computed or box (another registry's) is a silent no-op; a function handle -- an effect handle or a `createScope` disposer from another registry -- is invoked and disposes its own node in its own registry.
- **`batch(fn)`** -- defer effect flush until the outermost batch closes.
- **`untrack(fn)`** -- read without subscribing.
- **`isTracking()`** -- `true` iff a read right now would subscribe (for lazy-allocation wrappers).
- **`onCleanup(fn)`** -- register teardown for the current computation. Works in effects *and* computeds.
- **`createRegistry(config)`** -- isolated pool for tests, plugins, sandboxing.
- **`stats()`** -- pool occupancy snapshot. Used by the demo and easy to wire into perf overlays.
- **`CapacityError`** -- thrown when a fixed-size pool is exhausted under the `"throw"` policy.

Full type definitions ship in [`Signal.d.ts`](./Signal.d.ts) and are referenced from `package.json`. Every public symbol has JSDoc.

> **Known residual for the zero-GC claims on this page (LEDGER #34, open).** On pointer-compressed V8 (Chrome, Electron; Node is unaffected) an int32 engine counter outside [-2^30, 2^30 - 1] is stored as a heap number, so each write allocates about 12 B. `globalVersion` is outside that range for half of each 2^32 cycle, from about 2^30 (~1.07e9) global version bumps on (one bump per accepted write; a write that `equals` rejects or that targets a disposed node does not bump, nor does a write inside a batch that sets the value back to its pre-batch value while no reader saw the intermediate value (FIX-R), though the batch's earlier write did bump; restore() sets the counter directly and destroy() sets it to 1): the positive half is measured, the negative half follows by the same mechanism and is unmeasured. Details and the measurement are in [Counter widths and wrap limits](#counter-widths-and-wrap-limits). Fix A4-V2 is planned after 1.6.0.

---

## The case for object pooling

<details>
<summary>Why pre-allocate: the GC math, the per-op zero-allocation table, and counter widths / wrap limits.</summary>

A naive reactive library allocates one object per dependency edge, one per subscription, one per queued effect. With 1000 computeds × 1 update / frame × 60 fps, that's 60,000 short-lived objects per second. The major GC will catch up with you.

`lite-signal` solves this by pre-allocating two pools at startup -- **nodes** (one per signal/computed/effect) and **links** (one per dependency edge) -- and reusing them indefinitely. After the warm-up frames, the hot path performs zero allocations:

| Op                  | Allocations | Notes                                                                          |
| ------------------- | ----------- | ------------------------------------------------------------------------------ |
| `signal.set(x)`     | **0**       | Bumps a 32-bit version counter, walks pre-pooled link list                     |
| `signal.peek()`     | **0**       | Direct value read                                                              |
| Effect re-run       | **0**       | Cursor reuses existing links via `currentDep` pointer. Exception: a run that registers two or more `onCleanup` functions allocates one array for them |
| `computed()` read   | **0** (steady-state) | Cache hit on `evalVersion === globalVersion`                          |
| Dispose             | **0**       | Returns nodes and links to the free lists                                      |

The free lists are singly-linked through a `nextFree` field on each pool object -- `O(1)` pop, `O(1)` push, no fragmentation.

#### Counter widths and wrap limits

There is no 64-bit or BigInt counter mode, and none is planned: every engine counter is a 32-bit (or narrower) integer except the two lifetime `stats()` totals (row below); the 30-bit FIX-R `evalCount` run counter no longer exists (AUD-E2: the batch revert check compares int32 version stamps instead). On Node (32-bit Smis) an int32 never boxes, but on pointer-compressed V8 (Chrome, Electron: 31-bit Smis) `globalVersion`, `batchEpoch` and `nodeSeq` box a HeapNumber per bump once they leave [-2^30, 2^30 - 1] (no browser lane gates this), and the table below states what each one costs when it wraps. Wrap conditions are exact arithmetic on the source (`Signal.js`), not probabilities; the "pin" column names the test or soak lane that guards the row, or says "not pinned".

| Counter | Width / arithmetic | Exact wrap condition | At wrap | Status | Pin / soak lane |
| ------- | ------------------ | -------------------- | ------- | ------ | --------------- |
| `globalVersion` (stamps `node.version`, `evalVersion`, `markEpoch`) | int32 increment in `read.set` / `boxSet`, 0 skipped (F29); period 2^32 - 1; `destroy()` resets to 1 (`reset()` does not rewind it) | the counter itself wraps after 2^32 - 1 writes (harmless: every compare is the modular `(a - b) \| 0`). The hazard is a node whose stamp lags the clock by g writes, g mod (2^32 - 1) in [2^31 - 1, 2^32 - 2] (lower end 2^31 - 2 when the window crosses 0) | the 2^31 dormancy band: the FIRST dependency write after the dormancy is absorbed (computed serves its stale cache; an observed effect is queued but its dep walk skips the body); the next write is exact (one-shot self-heal) | KNOWN residual (live). The 0 "unset" sentinel is handled (F29, fixed 1.6.0) | `test/51-version-zero-sentinel.test.mjs` (0 skipped); `bench/torture/wraparound-torture.mjs` (opt-in `TORTURE_WRAPAROUND=1`, full-distance band pins); soak W1 (`npm run soak:wrap`), whose control L-WRAP-TREE expects the breach. No numbered LEDGER row; the band is described in the torture header |
| `node.gen` | int32; a disposal moves it by 2 (one step at its start and one at its end, 1.6.2; in one write for a leaf, 1.6.3; 1.6.1: by 1), `destroy()` by 1 | a handle captured at gen g is fooled only if its slot's gen moves exactly k * 2^32 times (k >= 1) between capture and check; since a disposal moves it by 2, that is k * 2^31 disposals of one slot (1.6.2) | a stale `off()` / read / `set()` handle passes the gen check on a recycled slot (ABA); from 1.6.3 a stale callable `set()` called inside `batch()` can also overwrite the run function kept for an effect with a scheduler, and that effect does not run again | KNOWN residual, practically unreachable (2^31 disposals of one slot, 1.6.2) | not pinned by a unit test; soak W3 (2^32 - 1 recycles after the first dispose), L-WRAP-TREE expects the breach; the `off()` gen guard is LEDGER #40, read-path gen checks LEDGER #44 |
| `batchEpoch` | int32 increment per top-level `batch()`, and since 1.6.1 per top-level disposal that opens the batch bracket (a dispose of a node with a cleanup or owned children, or while an `onGraphMutation` hook or a lifecycle hook is registered, a teardown cut short by a stack overflow is left, the effect queue is non-empty, or a node disposed while its own body or cleanup was running is still pinned (a runWithOwner scope pin does not count); or an owner's re-run that has children to dispose; LEDGER #132); since 1.6.3 a top-level dispose with none of these does not increment it; 0 skipped; period 2^32 - 1; `destroy()` resets to 1 | the epoch equals a captured value again after at least 2^32 - 2 intervening top-level batches or bracketed disposals (the next one reuses it) | the revert-capture looks current (`revertEpoch` equals the epoch); the set back is then blocked iff `revertBlocked` finds a direct subscriber mid-run, evaluated after the capture-time `globalVersion`, or holding a stamp it cannot order against the capture (int32-wrapped distance of `evalVersion`: blocks at 2^29 or more behind, or 0; see Pre-batch revert) | bounded by `revertBlocked` (the old `evalCount` alias is gone) | soak W2; must-fail control L-WRAP-W2-PREFIXR (pre-FIX-R kernel breaches) |
| `nodeSeq` (node id) | int32 increment per node allocation, no skip; ids start at 1 | allocation number 2^31 receives a negative id (-2^31); 0 at allocation 2^32; ids repeat after 2^32 allocations | ids leave [1, 2^31 - 1] (op streams, `nodeId()`); `restore()` accepts only snapshot ids in [1, 2^30 - 1] but copies `nextId` as any int32. At allocation k * 2^32 the id is 0: `onGraphMutation` reports node 0 as 0 (`intA`, or `intB` as a link target in opcodes 3 / 4), the same value opcode 5 (recompute) passes as its constant `intB`, so only a listener that reads `intB === 0` as "no second id" without checking the opcode misreads a link to node 0; `restore()` encodes a null or undefined `ownerId` internally as 0 ("no owner"), which is sound only because it rejects id 0: a snapshot holding a node id or `ownerId` of 0 (or any id outside [1, 2^30 - 1]) throws a `TypeError` instead of restoring. Neither `destroy()` nor `reset()` resets `nodeSeq` | KNOWN residual (live) | soak W4 (2^31 allocations), L-WRAP-TREE expects the breach; no unit pin of the wrap itself |
| live gauges and counts | `activeLinks`, `activeNodes`, `batchDepth`, lifecycle count: int32, move +/- 1; other `stat*` counts | bounded by pool capacity / the link ceiling, nesting depth, live objects | none | not reachable | none needed |
| `statTotalAllocations`, `statTotalDisposals` (`stats().totalAllocations` / `totalDisposals`) | plain `++` on a registry closure variable, no mask | exact to 2^53, but leaves the Smi range after 2^31 node allocations / disposals (2^30 on pointer-compressed V8: Chrome, Electron) | every later create / dispose boxes a HeapNumber (that path is no longer zero-allocation); counts stay exact | KNOWN residual (audit F19, not fixed) | soak W5[nodeSeq] (create+dispose class); no unit pin |

**Known residual (LEDGER #34, open): Smi-range allocation on pointer-compressed V8.** On pointer-compressed V8 (Chrome, Electron; Node is unaffected: its 32-bit Smis hold every int32) an int32 engine counter outside [-2^30, 2^30 - 1] is a heap number, so each write allocates about 12 B. `globalVersion` is stamped by `((globalVersion + 1) | 0) || 1` (`Signal.js`, `read.set` and `boxSet`; one bump per accepted write; a write that `equals` rejects or that targets a disposed node does not bump, nor does a write inside a batch that sets the value back to its pre-batch value while no reader saw the intermediate value (FIX-R), though the batch's earlier write did bump; restore() sets the counter directly and destroy() sets it to 1), so after 2^31 - 1 it wraps to -2^31 and stays outside the Smi range until it reaches -2^30: it is outside [-2^30, 2^30 - 1] for half of each 2^32 cycle, from about 2^30 (~1.07e9) global version bumps on. Measured (2026-10-10, jsvu d8 15.7.37 arm64, pointer compression on): with one signal and one effect, 1e7-write windows and a 1 MB semi-space, two kernels (1.5.2 f8dd50f8 and the "wt" kernel 7f707ccd, as listed in LEDGER #34) both showed 0 scavenges warm, then 114 scavenges per 1e7 writes (about 11.95 B per write) once `globalVersion` was in [2^30, 2^30 + 1.2e7). That is the positive half only; the negative half follows by the same mechanism and is unmeasured, and no other counter in the table above was measured for this. Since r1 (LEDGER #124) the registry counters in the table (every row but `node.gen`, a node field) are `createRegistry` top-level `var` bindings on the 1.6.1 development line, and that changes nothing here: measured 2026-12-18 (d8 15.7.37 with pointer compression, untimed scavenge counts, one run per cell), the same one-signal one-effect loop past 2^30 gives 114 scavenges per 1e7 writes on both 29ce87f7 and 1ba7a831 (0 on Node), and a synthetic function-context counter gives the same count declared either way (let or var): the cost belongs to the closure slot, not the keyword (LEDGER #34). The fix (A4-V2) is a post-1.6.0 unit. Until then the "zero allocation" rows above describe steady state below this range and Node.

The honest contract for the one live band: a node that is pulled at least once per 2^31 global writes is value-true; one whose dormancy lands in that band loses exactly the first post-dormancy write (the torture header states the same).

</details>

---

## Architecture in one diagram

<details>
<summary>Pools, the reactive graph, hot-path state, and the doubly-linked edge model.</summary>

```mermaid
flowchart TB
  subgraph Pools[Pre-allocated object pools]
    NP[ReactiveNode pool<br/>default 1024]
    LP[ReactiveLink pool<br/>default 4096]
  end

  subgraph Graph[Reactive graph]
    S1((signal))
    S2((signal))
    C1[[computed]]
    C2[[computed]]
    E1{effect}
    S1 -->|link| C1
    S2 -->|link| C1
    C1 -->|link| C2
    C2 -->|link| E1
  end

  subgraph Hot[Hot-path state]
    GV[globalVersion<br/>32-bit modular int]
    MS[nextMark chain<br/>iterative DFS stack in the nodes]
    Q1[effectQueueA]
    Q2[effectQueueB<br/>double-buffered]
  end

  NP -.->|alloc / free| Graph
  LP -.->|alloc / free| Graph
  Graph --> GV
  Graph --> MS
  Graph --> Q1
  Graph --> Q2
```

Every reactive entity is a `ReactiveNode` with bit flags (`COMPUTED`, `EFFECT`, `QUEUED`, `COMPUTING`, `HAS_ERROR`). Every edge between two nodes is a `ReactiveLink`, doubly-linked along two axes:

- **`dep` axis:** `prevDep` / `nextDep` -- the list of dependencies on the *target* node (so a computed/effect can iterate its inputs in stable order).
- **`sub` axis:** `prevSub` / `nextSub` -- the list of subscribers on the *source* node (so a signal can iterate downstream observers during mark phase).

Doubly-linked on both axes means `O(1)` unlink during the cursor-based reconciliation that happens at the end of every computed/effect re-run.

</details>

---

## How a write propagates

<details>
<summary>The set -> mark -> flush sequence, and why computeds stay pull-based.</summary>

```mermaid
sequenceDiagram
  participant U as User code
  participant S as signal
  participant Mark as markDownstream
  participant Q as effectQueue
  participant Flush as flushEffects
  participant Eff as effect body

  U->>S: signal.set(value)
  S->>S: equals(prev, next) ? return
  S->>S: bump node.version + globalVersion
  S->>Mark: walk sub list (iterative DFS)
  Mark->>Q: push observable effects (FLAG_QUEUED)
  Note over Mark,Q: stale computeds left dirty<br/>(pulled lazily on next read)
  S->>Flush: batchDepth == 0 ? flush
  loop until queue empty
    Flush->>Eff: for each effect: re-pull deps,<br/>compare versions, run if dirty
    Eff-->>Flush: maybe re-queue (handled by buffer B)
    Flush->>Flush: swap buffers A<->B, repeat
  end
  Note over Flush: maxFlushPasses=100<br/>guards against runaway loops
```

The mark phase is **iterative**, not recursive -- it chains the nodes to visit through a `nextMark` field on the nodes themselves (no array, no allocation) so a 10,000-node fan-out can't blow the JS call stack.

The flush phase uses **two queue buffers** (`effectQueueA` / `effectQueueB`) alternating each pass. An effect queued by a write made during a pass goes into the *other* buffer, which is then processed in the next pass (an effect's write to its own dependency does not queue it again; since 1.6.1 an owner effect queued for the next pass can run early, see [Run order](#effect)). After `maxFlushPasses` (default 100), the loop throws an `Error` whose message starts with `CycleError:`.

Computeds are **pull-based** -- they're not in the effect queue. Reading a computed walks its dep list, recursively pulls upstream computeds, and only re-runs if any dep's version is greater than its own `evalVersion`. The version comparison uses 32-bit modular arithmetic: `((dep.version - evalVer) | 0) > 0`. This is the trick that makes the engine immune to integer overflow during long-running sessions.

</details>

---

## API reference

### Top-level

```ts
import {
  // Core
  signal, computed, effect,
  signalBox, computedBox,       // 1.5.0 -- allocation-light, non-callable
  batch, untrack, onCleanup, isTracking,
  createRoot,                   // 1.5.0 -- detached ownership scope
  createScope,                  // 1.6.0 -- detached ADOPTING scope with a disposer
  getOwner, runWithOwner,       // 1.5.0-beta.2 -- capture + restore ownership across async gaps
  // Registry / lifecycle
  createRegistry, setDefaultRegistry, dispose, destroy,
  stats, CapacityError,
  reset,                        // 1.6.0 -- dispose every live node, keep the registry
  // Introspection (1.1.4 / 1.1.5 / 1.2.1)
  hasObservers, observeObservers,
  forEachObserver, forEachSource,
  nodeId, describe,
  forEachOwned, ownerOf,        // 1.2.1
  // Debug hook (1.2.1)
  onGraphMutation,
  // Watchers
  watch, when, whenAsync,
} from "@zakkster/lite-signal";
```

The top-level functions route to a default registry created on import. For isolated sandboxes (tests, plugins, multi-tenant SDKs), use `createRegistry` directly.

### Signal

```ts
const s = signal(initial, { equals?: (a, b) => boolean });

s();              // tracked read
s.peek();         // untracked read
s.set(value);     // notify downstream
s.update(fn);     // live handle: s.set(fn(s.peek()))
const off = s.subscribe(value => { ... });
off();            // unsubscribe
```

`equals` defaults to `Object.is` (so `NaN` notifies once, `-0`/`+0` are distinct). Pass `() => false` to force every write to propagate, or your own deep-equal to skip redundant updates.

### Computed

```ts
const c = computed(() => s() * 2, { equals?: (a, b) => boolean });

c();              // tracked read, lazy evaluation
c.peek();         // untracked read, may still compute
const off = c.subscribe(value => { ... });
```

Computeds **cache by version**, not by value. Reading a clean computed is `O(1)` when no write has reached anything upstream of it since its `evalVersion`; otherwise it walks the dep list to check versions, and returns the cached value if none moved. The `equals` option short-circuits downstream propagation when the new computed value matches the old.

### SignalBox / ComputedBox (1.5.0)

Non-callable, allocation-light variants of `signal` / `computed`. Instead of a callable function they return a plain object on a shared prototype:

```ts
const s = signalBox(initial, { equals?: (a, b) => boolean });
s.get();          // tracked read   (vs callable s())
s.set(value);     // notify downstream
s.peek();         // untracked read
s.update(fn);     // live handle: s.set(fn(currentValue))
const off = s.subscribe(value => { ... });

const c = computedBox(() => s.get() * 2, { equals? });
c.get();          // tracked read, lazy
c.peek();         // untracked read
c.subscribe(value => { ... });   // no set / update -- it's derived
```

Same `ReactiveNode` machinery, same zero-GC read/write path, fully interoperable with callable handles in one graph (a callable `computed` can read `box.get()` and vice versa; ownership, batching, glitch-freedom, and introspection all apply uniformly). The trade is **call ergonomics for cheaper construction**: a box is `Object.create(proto)` plus two own properties rather than a closure with attached methods, so creating many short-lived cells is ~1.7x cheaper. Boxes are built on the shared prototype from the start (never `setPrototypeOf`, which would deopt the method-call inline caches to megamorphic). Reach for a box when you create *many* reactive cells or want a plain serializable-looking handle; reach for the callable when call-site ergonomics matter more.

### Effect

```ts
const dispose = effect(() => {
  console.log(s());
  onCleanup(() => { /* fires on next run + final dispose */ });
}, {
  scheduler?: (runEffect) => void  // optional, see below
});

dispose();
```

Effects run **once eagerly** on creation, then again whenever any tracked dependency changes. Dispose returns the node to the pool. If a scheduler is provided, the runner is handed to the scheduler instead of executing inline -- useful for batching reactive updates into requestAnimationFrame, microtasks, or your own frame loop.

**Run order (1.6.1, LEDGER #93).** Within one flush an effect never runs while an effect that owns it (directly, or through owned computeds) is queued to re-run: the owner runs first, and an effect its re-run disposes does not run. So an owner can run before an unrelated effect that was queued ahead of it; no order between unrelated effects is promised beyond this owner rule. A flush's errors follow the order the effects ran. Not covered: owners with a scheduler; a child with a deferred scheduler whose run the caller invokes while its owner is queued; a write made after the child already ran; a child owned by a computed that no queued effect owns; `createRoot` / `createScope` children (no owner). If a child's cleanup throws (1.6.2), the child is disposed anyway and is gone, the owner's body is skipped (an effect: the error is thrown from the `set()`; a computed: the error is cached), and the next dependency change re-runs the owner.

**Disposal runs as a batch (1.6.1, LEDGER #132).** A disposal that starts outside `batch()` and outside a running flush -- a `dispose()` call or handle, or an owner's re-run disposing the children it created on its last run -- runs like `batch()`: writes made by the disposed nodes' cleanups and by `observeObservers` / `onGraphMutation` listeners during it only queue, and the effects they reach run once after the disposed nodes are gone (for a `dispose()`: before it returns; for an owner's re-run: before its body runs again). A disposed node's body is not run again by those writes. Inside `batch()` or a flush the writes queue for that batch or flush, as before. The owner's own `onCleanup` on a re-run is not part of this: its writes outside `batch()` and outside a running flush still flush at once (an effect re-run by a plain `set()` runs inside a flush, so there they queue for it). An error thrown by the closing flush replaces one already in flight, as in `batch()`. Since 1.6.2 a node is dead from the moment its disposal starts, so its body cannot run again during the disposal: not through a scheduler thunk handed out earlier, and not by reading the computed in its own cleanup (see [dispose](#dispose)).

### Batch

```ts
batch(() => {
  s1.set(1);
  s2.set(2);
  s3.set(3);
}); // effects flush exactly once at the end
```

Nestable. Effects only flush on the outermost close. Retention (KNOWN, 1.6.0, LEDGER #68): a signal written in a batch keeps the value it held before the batch strongly reachable until it is written in a later batch or disposed (a write outside any batch never captures the value it replaces, but does not release a value already held), so a large replaced object stays alive until then. Since 1.6.1 a write made by a cleanup or listener during a top-level disposal counts as a write in a batch here (see "Disposal runs as a batch").

### Untrack

```ts
const value = untrack(() => s());  // read without subscribing
```

Useful inside computeds/effects when you need a current value but don't want it as a dependency.

### createRoot (1.5.0)

```ts
const dispose = createRoot(() => {
  // effects/computeds created here are NOT owned by the enclosing scope
  return effect(() => { /* long-lived watcher */ });
});
// ... later, the caller owns the lifecycle:
dispose();
```

Runs `fn` in a **detached ownership scope** and returns whatever `fn` returns. Effects and computeds created directly inside `fn` are not adopted by the enclosing owner, so they survive the enclosing effect's re-runs and disposal -- there is no parent to auto-dispose them, so the caller is responsible (typically `fn` returns a disposer or the created handle). Both ownership *and* tracking are detached for the duration of `fn`'s direct body; inner effect/computed bodies still establish their own scopes as usual. Mirrors Solid's `createRoot` on the lifecycle axis.

The problem it solves: lazily spawning a *long-lived* node from *inside* a consumer effect is otherwise a footgun -- the spawned node is adopted by the consumer, so the consumer's next re-run cascade-disposes it. That is the ownership model working as designed (owned children dispose with their parent); `createRoot` is the sanctioned opt-out. Any consumer that creates a watcher/subscription inside a reactive scope and expects it to outlive that scope wraps the spawn in `createRoot(() => effect(...))` -- `lite-query`'s query-watcher being the first in the ecosystem. The companion primitives `getOwner` / `runWithOwner` -- for capturing the current owner and restoring it across an async boundary -- ship in **1.5.0-beta.2**; see the next section.

### createScope (1.6.0)

```ts
const result = createScope((dispose) => {
  effect(() => { /* adopted by the scope */ });
  computed(() => /* adopted too */ 0);
  return dispose;                 // whatever fn returns comes back
});
result();                         // disposes the scope and everything fn created
```

`createScope(fn)` (top-level, and a method on every registry) runs `fn(dispose)` ONCE in a detached, untracked, **adopting** scope and returns what `fn` returns. Effects and computeds created while `fn` runs are owned by the scope; one call to `dispose` disposes them inside-out, cleanups included, and `onCleanup` inside `fn` registers on the scope. Plain signals / signalBoxes are never adopted (their creator disposes them). Where `createRoot` leaves the caller to dispose each node, `createScope` hands back one disposer for all of them.

- **A root.** Created inside an effect, a computed, `runWithOwner` or another scope's `fn`, the scope survives that owner's re-run and disposal; an inner scope is disposed only by its own disposer.
- **Untracked.** Reads in `fn`'s own body are not tracked and the scope never re-runs; put reactive reads in inner effect / computed bodies.
- **Throws.** If `fn` throws, everything it created is disposed and the error is rethrown unchanged, unless a cleanup throws during that disposal: then the cleanup's error propagates instead; the scope is gone all the same and its other cleanups ran (1.6.2; in 1.6.1 the scope's owner stayed live; `d()` / `dispose(d)` are now no-ops). A non-function `fn` throws a `TypeError` before anything is allocated. If `fn` makes the disposer non-extensible (`Object.freeze` / `seal` / `preventExtensions`), or stamping it otherwise throws, `createScope` disposes the scope (its cleanups run) and rethrows that same error; `fn`'s value is not returned (`test/120` A1, A7). The same exception applies: if a cleanup throws during that disposal, its error propagates, and the scope is gone (1.6.2).
- **Backed by one effect node.** It counts as one effect in `stats()`, `snapshot()` records it as kind `"effect"`, and `restore()` needs a `fnsById` body for it like any effect. The disposer is idempotent and gen-guarded; once `createScope` has returned it resolves to the scope's node under `describe` / `nodeId` / `ownerOf` / `forEachOwned` and `dispose(api)`.
- **Dispose while `fn` runs.** A `dispose` call made inside `fn` is recorded and honoured right after `fn` returns, before `createScope` returns: the scope and everything it created are disposed, their cleanups run, and `fn`'s value is still returned (a cleanup that throws during it propagates from `createScope` instead, the scope being gone all the same (1.6.2); a disposer `fn` made non-extensible throws as under **Throws** above).

### getOwner / runWithOwner (1.5.0-beta.2)

The re-attach half of the ownership escape hatch. `createRoot` detaches; `getOwner` + `runWithOwner` **capture and restore**. Together they give you the Solid-shaped ownership API for the async pattern that comes up whenever you have to leave a synchronous reactive scope, do work, and come back:

```javascript
import { effect, getOwner, runWithOwner, signal } from '@zakkster/lite-signal';

const s = signal(0);
effect(() => {
    const owner = getOwner();               // opaque, gen-stamped handle
    fetch('/data').then(res => res.json()).then(data => {
        runWithOwner(owner, () => {         // re-enter the captured scope
            effect(() => { console.log(s(), data); });
        });
    });
});
```

`getOwner()` returns the current owner as an **opaque, gen-stamped handle** (or `undefined` outside any effect/computed body). `runWithOwner(handle, fn)` runs `fn` with the captured lifecycle scope reinstated: effects and computeds created directly in `fn` are adopted by that owner and cascade-dispose when it re-runs or is disposed. Reads directly in `fn` do not link -- tracking is detached the same way `createRoot` detaches it, so accidental cross-async edges cannot form. Compose with an inner effect if you want tracking under the restored owner.

**Owner pinning (1.6.0).** `runWithOwner` keeps the owner on a scope stack for the duration of `fn`. A node disposed while it is an open scope's owner is pinned: its pool slot is released when the last scope owning it closes (other owners' open scopes do not hold it), so it cannot be recycled under `fn`. A node disposed while it is running is released at its own frame or cleanup-arm exit (F-b224-1). The cost: under `onCapacityExceeded: 'throw'`, an exactly-full node pool whose only free slot is a pinned owner throws `CapacityError` until that owner's last owning scope closes. A scope with no valid owner (`undefined`, a forged handle, a signal, a disposed handle) pushes nothing and does not block. Since 1.6.0 `getOwner()` also returns `undefined` once the current owner has been disposed, and `onCleanup(fn)` called after that drops `fn` (no throw; it never runs).

**Handles are safe to hold across async boundaries.** This is where a raw-pointer implementation would corrupt the graph: node objects are pooled and the LIFO free list recycles a disposed owner's slot into whatever effect/computed is allocated next. A stale raw pointer would silently adopt continuations into that stranger. Instead, `getOwner` returns a `describeNode` handle stamped with the pool slot's generation; `runWithOwner` resolves via `liveNode()`, and if the owner is gone (disposed, its slot free or recycled) or the handle refers to a signal (not a tracker), it degrades to **rooted execution** (an owner whose disposal is still running does adopt, see [dispose](#dispose)) -- the continuation runs, stays alive, and is simply not owned by anyone. That is the only honest semantics for "the scope you captured no longer exists": the alternative was a silent cascade-dispose by an unrelated stranger, or, if the slot was disposed but not yet recycled, a `RangeError: Maximum call stack size exceeded` inside the cleanup recursion. Both hazards are pinned in `test/28-run-with-owner.test.mjs` and empirically demonstrated in `harness/owner-hazard-repro.mjs`.

The handles do **not** keep owners alive -- they are snapshots, not references. Node lifetime is controlled by the owner tree, not by outstanding handles.

### isTracking

```ts
function makeLazyField(initial) {
  let s = null, value = initial;
  return {
    get() {
      if (isTracking()) {
        if (s === null) s = signal(value);   // allocate only when subscribed
        return s();
      }
      return value;
    },
    set(v) { value = v; if (s !== null) s.set(v); }
  };
}
```

Returns `true` iff a read right now would record a dependency on the current registry -- an observer body is on the stack AND tracking is enabled. Mirrors the engine's own read-trap check (both flags), so it correctly returns `false` inside `untrack`, inside `subscribe` callbacks, inside `onCleanup` bodies, inside `watch` / `when` callbacks, and outside any observer. Since 1.6.0 it is also `false` once the current observer has been disposed.

For wrapper libraries (lite-store, lite-query, lite-form) gating lazy allocation on the read path. Per-registry -- call `registry.isTracking()` if your signals live in a non-default registry.

### Observer-lifecycle introspection

```ts
// Start a ticker only while something is actually watching a derived value.
const now = signal(performance.now());
const unobserve = observeObservers(now, {
  onConnect:    () => startRAF(),   // 0 -> 1 observers
  onDisconnect: () => stopRAF(),    // 1 -> 0 observers
});

hasObservers(now);                  // O(1): is anyone subscribed right now? (a peek doesn't count)

// Walk the live graph in either direction (lite-devtools):
forEachObserver(sum, d => console.log(d.kind, d.value));  // subscribers of `sum`
forEachSource(sum,   d => console.log(d.kind, d.value));  // dependencies of `sum`

// 1.2.1: walk the owner tree (cascade-disposal domains)
forEachOwned(effectHandle, d => console.log(d.kind, d.id));  // observers this one will cascade-dispose
ownerOf(innerComputedDesc);                                  // descriptor of the enclosing effect/computed
```

Eight functions (top-level + per-registry) -- four in 1.1.4, two in 1.1.5, two more in 1.2.1 -- for auto-pausing wrappers and graph inspection:

- **`hasObservers(handle)` -> `boolean`** -- O(1) (`node.headSub !== null`). The auto-pause predicate.
- **`observeObservers(handle, { onConnect?, onDisconnect? })` -> `unobserve`** -- fires on the 0->1 and 1->0 observer transitions *after* registration (transition-only -- no immediate fire if already observed). Re-tracking a persistently-read source does **not** churn. Disposing the observed handle (or `destroy()`) drops its hooks; the unobserve is then a no-op. This is the hook `lite-time` / `lite-raf` use to run a clock only while a derived value is watched. Throws `TypeError` on a non-handle. Each call is an independent registration (1.6.0): callbacks fire in registration order (FIFO); a registration added during a fire is skipped by that fire (it starts in the node's current phase); `unobserve` takes effect immediately, even mid-fire; callbacks run with `this === undefined`. If callbacks throw, every callback still runs: one error is rethrown as-is, two or more become an `AggregateError` (`errors` in registration order, message `observeObservers: onConnect callbacks threw` / `observeObservers: onDisconnect callbacks threw`). In a disposal (1.6.2) the errors of `onDisconnect` callbacks are single entries of the disposal's error list instead, see [dispose](#dispose).
- **`forEachObserver(handle, fn)` / `forEachSource(handle, fn)`** -- walk subscribers / dependencies; `fn` gets a `{ id, kind, value }` descriptor (`kind` in `"signal" | "computed" | "effect"`; `id` added in 1.1.5). No-op on a non-handle.
- **`nodeId(handle)` -> `number | undefined`** *(1.1.5)* -- the node's stable per-allocation id; the dedupe key for graph traversal. `undefined` on a non-handle.
- **`describe(handle)` -> `{ id, kind, value } | undefined`** *(1.1.5)* -- the handle's own descriptor. **Re-walkable**: pass it back into any `forEach*` to recurse the graph. `undefined` on a non-handle.
- **`forEachOwned(handle, fn)`** *(1.2.1)* -- walk this node's owned children (lifetime-binding edges from the 1.2 owner tree). The dep/sub edges show DATA FLOW; the owner edges show LIFETIME BINDING -- when this handle re-runs or is disposed, every owned child is cascade-disposed. No-op on a non-handle, top-level handle with no children, or stale handle.
- **`ownerOf(handle)` -> `{ id, kind, value } | undefined`** *(1.2.1)* -- descriptor of `handle`'s owner, or `undefined` for top-level / stale handles. The inverse of `forEachOwned`: walks UP the owner tree.

The surface is gated by an internal lifecycle counter: when nothing is being observed, the hot path adds a single branch-predicted `count !== 0` check in link alloc/free, and a node disposal a few of the same check (at its start, per dependency link and at its end; LEDGER #40), and nothing else -- **zero steady-state cost when unused**.

#### Stale-handle guard (1.2.1)

The 1.2.0 owner tree makes the engine recycle pool slots autonomously: when an effect or computed re-runs, every observer it created in its previous body is cascade-disposed. **Holding a stale handle stopped being a user error and became routine.** Pre-1.2.1, the introspection surface plus `peek()` resolved `NODE_PTR` ungated and would happily report the recycled slot's NEW resident -- wrong id, wrong value, wrong edges.

1.2.1 generation-checks every entry point that resolves a handle (the same ABA discipline `dispose()` always had):

- `nodeId`, `describe`, `hasObservers`, `forEachObserver`, `forEachSource`, `forEachOwned`, `ownerOf`, `signal.peek()`, `computed.peek()`, `signal()`/`computed()` read, `signal.set()` -> return `undefined` / are no-ops on stale handles. Since 1.6.0 the same holds when hook code disposes the node during a tracked read: a read whose new dependency link runs user code (`observeObservers` `onConnect`, an `onGraphMutation` listener, an `onDisconnect` fired by the tail sever) that disposes the node being read returns `undefined`, never the value of the new resident of the recycled slot (LEDGER #44; the type stays `(): T`). Since 1.6.0 `signal.update(fn)` is gen-checked too: on a stale handle it returns `undefined` without calling `fn` (LEDGER #51; through 1.5.2 `fn` got the slot's current resident value and the write was dropped).
- `observeObservers` throws `TypeError` (matching the existing non-handle contract).

Descriptors returned by `describe()` and the `forEach*` walkers are themselves gen-stamped, so the documented "descriptors are re-walkable handles" contract survives the guard: a fresh descriptor walks, one held across a recycle correctly goes stale.

**Walk semantics of `forEachObserver` / `forEachSource` / `forEachOwned` (1.6.2).** The walk covers the list as it was when the call started: a node disposed since is skipped, one linked since is not visited, and a value is read at the visit. Each call allocates one array. A callback that subscribes can no longer make the walk endless (1.6.1: it could). `forEachOwned()` of an owner that is being disposed lists nothing.

### onGraphMutation (1.2.1)

```ts
// Push-based devtools / studio integration. Single listener, allocation-free dispatch.
const unsub = onGraphMutation((opcode, intA, intB) => {
  switch (opcode) {
    case 1: devtools.onNodeCreate(intA, intB);  break;   // intA = node.id, intB = node.flags
    case 2: devtools.onNodeDispose(intA);       break;   //   ditto (cascade-disposed children included)
    case 3: devtools.onLinkAdd(intA, intB);     break;   // intA = source.id, intB = target.id
    case 4: devtools.onLinkRemove(intA, intB);  break;
    case 5: devtools.onRecompute(intA);         break;   // before each effect re-run / computed re-eval
  }
});

// Stop listening -- any order; the newest still-live listener stays active (none left: zero-cost state).
unsub();
```

A registry-level (and top-level) debug hook for push-based tooling -- the connection point lite-devtools 1.1 and lite-studio 1.1 use to walk away from polling. One active listener (the newest still-live registration); every fire point in the engine is one `if (mutationHook !== null) mutationHook(opcode, intA, intB)`:

- **Zero cost when unregistered** -- branch-predicted null check per mutation point, same as the lifecycle counter pattern.
- **Allocation-free when registered** -- three integers, no objects, no closures. Worst-case measured cost on a dynamic-retracking torture loop (11.4M events over 400K writes) is +29% -- a debug-mode tax proportional to event volume, paid only while a consumer is attached.
- **Live-entry stack (1.6.0)** -- registrations stack, newest on top, and only the newest live one is called. An unsubscribe works in any order and unlinks only its own entry: `onGraphMutation(a); onGraphMutation(b); unsubB()` re-activates `a`; `unsubA(); unsubB()` leaves none, and a removed listener never fires again (before 1.6.0 only LIFO order worked). A held unsubscriber, once called, no longer retains its listener. Used by lite-devtools 1.1 to multiplex multiple consumers behind one engine registration.

**Flag values (1.6.0):** op 1 and op 2 carry the node's flags. Callable `signal` / `computed` / `effect` report 32 / 1 / 2; `signalBox` and `computedBox` nodes also carry the box bit (128) and report 160 / 129. Op 2 can additionally carry bit 6 (64, the internal stale-read mark) when a node a write flagged mid-run is disposed before that flag clears; op 1 never does.

**Op 4 timing (1.6.0, ARG-E1 F8).** Op 4 fires after the edge is unlinked and its link is back in the pool: inside the listener the edge is gone (`hasObservers(source)` is false when it was the last edge; `stats().activeLinks` is already decremented). A listener that throws on op 4 leaves no half-freed link; the source's 1->0 `observeObservers` `onDisconnect` is still delivered before the error surfaces, and a throwing `onDisconnect` replaces the listener's error. In a disposal (1.6.2) a throw from an op-2 or op-4 listener no longer cuts it short: every edge is unlinked, the node is gone, and the errors are collected and thrown at the end (see [dispose](#dispose)); in 1.6.1 the throw aborted the walk and left the node live.

**Op 1 and op 5 (1.6.2).** Op 1 is the last step of creating a node (an effect: before its first run), so `stats()` and `describe()` already count and show it. A listener that disposes the node on op 1 makes the constructor return a dead handle, and an effect's body never runs. A listener that throws on op 1 leaves the node alive (an effect that never ran); `reset()` removes it and `stats()` stays right. An op-5 listener that disposes the effect that is about to run skips its body: the `set()` returns and other effects run (1.6.1: a `TypeError` came out of `set()`). Both are survival guarantees, not permission: the listener stays observe only.

**Listener contract: observe only -- never throw, never mutate the graph from inside.** The hook fires synchronously inside mutation points; mutating from the callback corrupts the in-flight operation. Wrap any downstream work that could touch the registry in a microtask.

### onCleanup

```ts
effect(() => {
  const id = setInterval(tick, 100);
  onCleanup(() => clearInterval(id));
});
```

Registers a teardown for the *current* computation. Fires before every re-run and once on dispose. Supports multiple cleanups per scope (they're stored as a flat list, run in registration order). Works inside computeds too -- useful for canceling async work when memos become stale.

- **One cleanup per run allocates nothing in the engine; two or more allocate one array on every such run.** In an effect that re-runs every frame, register one cleanup that calls both.
- **`fn` must be a function (1.6.2).** `onCleanup(x)` throws `TypeError` `[lite-signal] onCleanup: fn must be a function` at the call for every non-function, `undefined` and `null` included, also with no owner. Before, it was accepted and failed at the next re-run, or was silently ignored. Code like `onCleanup(maybeFn)` must check first.
- **In a disposal, every cleanup of the node runs (1.6.2),** also after one threw. At a re-run of an effect or computed, the node's later own cleanups are still skipped after one threw.
- **The node is dead while its disposal runs (1.6.2).** In its own cleanup, in its children's cleanups and in the listeners that fire in its disposal, the node's handle and `peek()` give `undefined`, `set()` does nothing, `nodeId()` is `undefined` and `hasObservers()` is false (1.6.1: they still gave the values). If a cleanup needs a value, copy it into a variable in the body:

```ts
const c = computed(() => {
  const v = s();                        // copy the value in the body
  onCleanup(() => log("left", v));      // not c.peek(): undefined at a disposal, a CycleError at a re-run
  return v * 2;
});
```

- **Errors.** A cleanup that throws does not stop the disposal; see [dispose](#dispose).

### dispose

```ts
const s = signal(0);
const c = computed(() => s() * 2);
const e = effect(() => { /* ... */ });

dispose(s);   // signal -> returns the node to the pool
dispose(c);   // computed -> same, also unlinks its upstreams
dispose(e);   // effect handle -> identical to calling e()
```

One function for all three primitives. Idempotent. A foreign signal, computed or box is a silent no-op -- each registry holds a private `Symbol("node_ptr")` keyed on its own nodes, so passing a signal from registry A to `registry B.dispose()` won't corrupt either pool. A function handle (an effect handle or a `createScope` disposer from another registry) is invoked and disposes its own node in its own registry: `B.dispose(aEffectHandle)` disposes A's effect. Passing an unrelated value (`null`, `42`, `{}`) is also a safe no-op. Passing an arbitrary function invokes it (the effect-handle contract).

The effect dispose handle (`const dispose = effect(...)`) is still a plain function -- you can call it directly. `dispose()` exists to unify the call site when you're managing a heterogeneous bag of reactive resources, which is the common case for component teardown and tests. Writes made by cleanups during a disposal queue as in `batch()`; see "Disposal runs as a batch" under [Effect](#effect).

**Every disposal finishes (1.6.2).** A disposal -- `dispose()`, an effect handle, a scope's disposer, `reset()`, or an owner's re-run disposing its children -- runs to its end whatever the cleanups and listeners throw. No node of the tree stays alive or keeps observing a source, and `stats()` goes down. (1.6.1: a cleanup that threw left its node live, LEDGER #56.) There is one exception, a stack overflow; see below.

- **What is thrown.** One error is thrown as it is. Several come as ONE `AggregateError` with message `dispose: cleanups or listeners threw` (`reset()`: `reset: cleanups threw`), `errors` in throw order. The errors of several `onDisconnect` listeners on one source are single entries of that list. A handle works once; after a throw there is nothing left to finish, and a second call is a no-op. A `watch()` or `when()` whose `stop()` threw is disposed too (1.6.1: it stayed live, LEDGER #155).
- **Exceptions to the flat list.** A cleanup that itself calls `dispose()` on another node whose cleanups throw several errors adds that `AggregateError` as one entry. When a cleanup's write makes an effect throw in the flush that ends the disposal, only the flush error comes out and the cleanup errors are lost (LEDGER #64, open). On one edge the `onDisconnect` error replaces the op-4 listener's error (LEDGER #46, unchanged); the node is gone all the same.
- **The node is dead from the start.** From the moment its disposal starts, a node's handle and `peek()` give `undefined` and `set()` does nothing (see [onCleanup](#oncleanup)). So its body cannot run again during the disposal: not through a scheduler thunk handed out earlier, not by reading the computed in its own cleanup (1.6.1: each ran the body once more, LEDGER #132 / #143). Another computed that depends on a computed being disposed and is read in that cleanup keeps its last value until one of its other sources changes; if it re-runs in that cleanup it reads `undefined` from the disposed one.
- **Owned by a dying owner.** An effect or computed created with `runWithOwner(owner, ...)` while `owner` is being disposed (from a cleanup, an `onDisconnect` or an op-4 listener) is disposed with it (1.6.1: it outlived the owner and made `reset()` throw, unless it was created while a child was being disposed; LEDGER #156). Take `owner` in the body: `getOwner()` directly inside a cleanup is `undefined`. An effect that a cleanup creates plainly, or inside a `createScope`, is a root: it outlives the node and `reset()` removes it. An `onCleanup` added to a node after its own cleanups started is dropped silently.
- **The limit.** A disposal that never settles (a cleanup or listener that keeps creating nodes that are disposed in it) stops after about 500000 new nodes (exactly: 500000 plus the length of the node pool when the operation starts, counting nodes created while the disposal is open). It throws an `Error` with the message `CycleError: dispose did not settle (a cleanup or listener keeps adding children to the node)`. Nothing of the disposed tree stays live. From that point on, nodes created during the operation are freed without running their cleanups; nodes that existed before keep theirs; another 500000 new nodes later the new ones are also freed without op 2, op 4 and `onDisconnect`. The count is per operation, not per node: all disposals of one registry inside one `batch()` or one flush count together, unless an accepted write, a batch, a disposal or a `reset()` of another registry between them starts a new count (two that each create and dispose 300000 effects throw there, and are fine one after the other outside). Existing size does not count: 400000 effects created and disposed in one cleanup are fine, 600000 throw; a cleanup that creates 600000 signals and leaves them live does not throw; 150000 dependencies plus 150000 children disposed together are fine. A disposal that itself created at most 1000 nodes is exempt. (1.6.1 bounded each walk at 100000 steps; that bound, its dependencies case and its out-of-memory cases with `onCapacityExceeded: "grow"` are gone.)
- **The exception: stack overflow.** If the stack overflows inside the disposal walk itself, the walk stops and the node waits. The next top-level `dispose()` in that registry, `dispose()` of the same handle, or `reset()` finishes it; until then `snapshot()` refuses. A top-level `reset()` also finishes a node that such an overflow left on no list (1.6.3, LEDGER #171). If the stack overflows before the walk starts, the call throws the `RangeError` and nothing is disposed. In both cases use `dispose(handle)`: calling an effect handle itself a second time can do nothing. An `AggregateError` that contains a stack overflow has it as `cause` (the one `reset()` throws does not). A user cleanup whose own call overflows counts as having run.
- **Owner depth.** The disposal does not recurse: a chain of 19000 nested owners was disposed without error at the default stack (node v26.8.2, darwin arm64, 2026-12-20, untimed; a measurement, not a law). In 1.6.1 the stack limited the depth to a few thousand levels.
- **Known limits.** (K-1) A program that creates a NEW registry inside every cleanup and disposes two branches in it has no end; memory stays flat (1.6.1 ended it with a stack overflow). (K-2) When such a recursion also runs through a flush, a stack overflow can cut the user's cleanup before its own `dispose()` call; then `maxFlushPasses` bounds it, not the limit above. (K-3) With several registries the disposal ends after up to some million cleanups, not about 500000.
- **Order of effects (1.6.2).** In rare cases effects now run in another order than in 1.6.1: when a cleanup of a disposed child writes a signal, an effect no longer runs early through a leftover queue entry.
- **Introspection while disposing.** `observeObservers(x)` while `x` is being disposed returns a no-op `off()`; after the disposal it throws as before.

### createRegistry

```ts
const r = createRegistry({
  maxNodes:           1024,       // default (ledger)
  maxLinks:           4 * 1024,   // default = maxNodes * 4 (ledger)
  prealloc:           "eager",    // default. Other: "lazy"
  maxFlushPasses:     100,        // default
  onCapacityExceeded: "throw"     // default. Other: "grow"
});

const s = r.signal(0);
const e = r.effect(() => s());
r.reset();                       // dispose every live node (runs cleanups); registry and pools stay
r.destroy();                     // shutdown: invalidate generations, release pools, zero counters
```

`createRegistry` is the unit of isolation. Two registries share no graph state (only the limit on a disposal that never settles is counted across registries, see [dispose](#dispose)) -- useful for multi-tenant code, plugin sandboxes, and tests that need a fresh world.

`setDefaultRegistry(r)` swaps the registry used by top-level helpers. Use sparingly; intended for test setup.

### reset / destroy (1.6.0)

```ts
r.reset(): void;     // top-level reset() binds the default registry
r.destroy(): void;   // top-level destroy() likewise
```

**`reset()`** disposes every live node and keeps the registry: pools and capacities stay. It runs inside
`batch()` in rounds of three phases -- effects, then computeds, then signals -- each walking the pool from
the highest slot down and disposing every live root (owner null); in a fresh registry that is newest first,
consumers before producers. Every disposal finishes (1.6.2), so each cleanup runs once and all cleanups of a node run, also after one
threw. `onGraphMutation` fires op 2 once per node, never twice (1.6.1: it could repeat), and op 4 per dependency link (past the limit of [dispose](#dispose) new nodes can go without both);
`onDisconnect` fires on a source's last-subscriber loss. One cleanup error is rethrown as itself; two or more
become an `AggregateError` with message `reset: cleanups threw`, in throw order. Past `maxFlushPasses`
counted rounds (only rounds that create nodes or make no progress count) it ALWAYS throws an
`AggregateError` (`[lite-signal] reset: cleanups kept creating nodes (...)` or
`[lite-signal] reset: no progress (...)`); survivors stay live and every collected error is carried, an error
of `batch()`'s closing flush last. A cleanup that keeps creating new roots ends with the `cleanups kept creating nodes` error and
the survivors stay live. A cleanup that keeps adding children to the node being disposed ends with the `CycleError` of
[dispose](#dispose) and nothing is live. The code can still throw `no progress`, but no ordinary program is known that reaches it.

**`reset()` and a disposal in progress (1.6.2).** `reset()` called inside a cleanup of a `dispose()` throws `graph not settled (dispose or reset in progress)`, as before. Called inside a child's cleanup during a re-run started by a top-level read, `reset()` works: it disposes everything still live, the re-running node included, but nodes that were already being disposed finish after it returned (their remaining cleanups run then, and `stats()` still counts them at that moment). An effect that a node's own cleanup creates with `runWithOwner` on that node no longer blocks `reset()`: it is disposed with the node (see [dispose](#dispose); 1.6.1: LEDGER #156).

**`destroy()`** is a true shutdown: it invalidates every node and link at once (generation bump), releases
both pools, rebases the capacities to the constructor values (`pooledLinks` then reads the full link capacity),
zeroes the other live gauges and the three cumulative counters (`totalAllocations`, `totalDisposals`,
`poolGrowths`), resets the global clock (`globalVersion`, `batchEpoch`) to 1, and clears the
`onGraphMutation` stack (a held unsubscribe becomes a no-op). It runs NO cleanups and fires NO op 2. Node ids
are not rewound. The registry stays usable: the next node or link regrows the pools lazily from the
constructor config.

**In flight.** Both throw `[lite-signal] reset|destroy: graph not settled (<reason>)` BEFORE touching any
state while the graph is not settled. Reasons, in check order: `flush in progress`,
`dispose or reset in progress`, `batch in progress`, `a computed / effect body is running`,
`a computed / effect body is running (untrack)`, `onGraphMutation listener running`.

**`stats()` after.** `reset()`: `signals`, `computeds`, `effects`, `activeNodes`, `activeLinks` fall to 0;
`totalAllocations` and `poolGrowths` are kept; `totalDisposals` grows by the nodes disposed. `destroy()`
zeroes all three cumulative counters. After either, an old handle reads `undefined` and its `set` is a no-op.
`reset()` allocates nothing unless a cleanup or listener throws or the bound above is hit.

```js
const r = createRegistry();
const s = r.signal(1);
r.effect(() => { s(); r.onCleanup(() => console.log("cleanup ran")); });
r.reset();                    // logs "cleanup ran"; every node disposed, r stays usable
r.stats().activeNodes;        // 0
s();                          // undefined -- stale handle
const t = r.signal(2);        // pools and capacities were kept
r.destroy();                  // shutdown: no cleanups run, counters zeroed
r.stats().totalAllocations;   // 0
```

### snapshot / restore (1.6.0)

```ts
snapshot(): Snapshot;                                          // top-level (default registry) and r.snapshot()
restore(snap: Snapshot, opts?: RestoreOptions): Registry;      // top-level and r.restore(); returns a FRESH registry
// RestoreOptions: { fnsById?: { [id]: fn }, handles?: { [id]: handle }, config?: RegistryConfig }

const r = createRegistry();
const a = r.signal(5);                                         // id 1
const c = r.computed(() => a() * 2);                           // id 2
r.effect(() => { console.log(c()); });                         // id 3 (logs 10)
const snap = r.snapshot();                                     // { v: 1, gv, nextId, nodes: [{ id, kind, flags, value, version, evalVersion, markEpoch, clean, ownerId, ownerPos, deps, subPos }] }
const handles = {};
const fnsById = {
  2: () => handles[1]() * 2,                                   // computed id 2 reads signal id 1
  3: () => { console.log(handles[2]()); }                      // effect id 3
};
const r2 = restore(snap, { fnsById, handles });                // no body runs; handles[1..3] filled
handles[1].set(7);                                             // the restored effect logs 14
```

`snapshot()` walks the live node pool once (cold path) and returns a plain, in-process object; values are held by reference (no structured clone). `restore()` builds a fresh registry from it and returns that registry; the source registry is untouched.

- **What restore does.** It rebuilds nodes and links without running any body, keeps the snapshot ids (a re-snapshot round-trips), and does NOT re-fire effects -- an effect runs only on its next dependency change. A dirty computed restores with its recorded deps, value, version, error bit, evalVersion and markEpoch, so a read pulls it exactly as live does: the pull walks its deps and runs the body only if a dep moved past its evalVersion (otherwise the seeded value is a cache hit); when the body runs, a result equal to the seeded value (under Object.is -- a custom `equals` is not captured, so a computed built with one may propagate after restore where the live graph would not) does not propagate. A never-evaluated computed (version 0) is not seeded; its body runs on its first read. A clean one restores with its cached value and deps. Restore places every subscriber link at its recorded position and each owner's children in recorded order, so each source's subscriber order and each owner's child order round-trip. After restore, the rebuilt graph runs each effect with the same sequence of values, and leaves every node with the same value or error and the same subscriber / owner order, as the live graph would from the same point; this is a gated property (the seeded live fuzz in test/76: 400 graphs x 3 seeds in `npm test`, 4000 x 5 seeds at the A9 close), not a universal law. Limits: cleanup callbacks (`onCleanup`) and a custom `equals` / scheduler are NOT captured, so an effect that registered a cleanup before `snapshot()` has none until its next run (the ORDER of pre-snapshot cleanups is therefore not reproduced); restore copies live state, so it reproduces live as it is now: LEDGER #38 (F6), #41 and #42 are fixed in 1.6.0 (FIX-T), so a restored graph's dependency pre-walk no longer rethrows a cached error either, leaving an error state is a change in it too, and a restored dep cycle throws CycleError (below).
- **Fail-closed on capture.** `snapshot()` throws `[lite-signal] snapshot: graph not settled (<reason>)`: `(flush/batch/track in progress)` inside a flush, inside a batch, or while any body is running -- including a body under `untrack`, `createRoot` or `runWithOwner` (also inside a body that disposed its own node: that was an open exception, LEDGER #53, until 1.6.2); it refuses too while a disposal that a stack overflow cut short is waiting to be finished (see [dispose](#dispose)); `(dispose in progress)` inside an `onCleanup` during a dispose or its owner cascade (a handle's dispose, `dispose()`, or `effect()`'s first-run-throw dispose) or during `reset()`, also when that dispose runs inside a batch or a flush (since 1.6.1; before, a dispose inside a batch or a flush and a cleanup run by `reset()` read `(flush/batch/track in progress)`); a cleanup of an owner's re-run cascade reads `(flush/batch/track in progress)`; `destroy()` runs no cleanups; `(onGraphMutation listener running)` inside an `onGraphMutation` listener; `(scheduled effect run pending)` while any effect has a scheduled run pending (queued, or its first scheduled run not yet executed), so no pending run can be silently lost. A scheduler that never runs its thunk keeps `snapshot()` refusing until that effect is disposed.
- **Fail-closed on restore.** A malformed snapshot (`TypeError`), a computed or effect with no `fnsById[id]` entry, a duplicate id, a dangling dep id (on any record, dirty and never-read computeds included), a dangling owner id, or a non-object `opts` / `config` all throw instead of returning a partial registry.
- **Input law.** `restore()` validates the whole snapshot before building anything: ids must be positive integers <= 0x3FFFFFFF (2^30 - 1) and unique; dep ids and ownerIds must be positive integers <= 0x3FFFFFFF that resolve to a record id; versions and flags must be int32; the snapshot's `gv`, `nextId` and every record's `evalVersion` / `markEpoch` are required and must be int32 (a missing or non-int32 one throws a TypeError before anything is built); `gv` is never 0, `nextId` may be any 32-bit integer, even at or below a restored id (live's counter wraps), and restore continues ids from it exactly, an effect's `evalVersion` is never 0, a signal's `evalVersion` and `markEpoch` are 0, `clean` must equal (`evalVersion !== 0` and `markEpoch` not modularly ahead of `evalVersion`), and a computed has `evalVersion` 0 exactly when its `version` is 0 (negative stamps after an int32 wrap and any stamp-vs-`gv` order are NOT refused: live reaches them); a signal is never owned; deps must be an array; subPos must be an array with one entry per dep (each an int >= 0, and per source a permutation of 0..n-1); ownerPos must be an int >= -1, exactly -1 when ownerId is null, and per owner a permutation of 0..n-1; a snapshot without subPos / ownerPos is refused; a null / non-object record throws a named TypeError. Snapshots carry live node ids, so a snapshot holding any node id past 0x3FFFFFFF (a node created after the registry's first 2^30 - 1, including in a registry restored at the cap that then grew) snapshots fine but restore() refuses it -- fail closed, by design (D-F); once those nodes are disposed, a NEW snapshot of that registry restores again (the old snapshot still holds the id and stays refused). Options must be a plain object with own keys fnsById / handles / config only -- an unknown key throws with a did-you-mean hint; bodies are looked up only as own properties of fnsById. Rejected structures: a signal with deps, an effect as a dep source, a signal as owner, a self owner, owner cycles, and a dep id missing from the snapshot on any record (dirty and never-read computeds included). opts.handles is filled only after the rebuild succeeds; a failed restore leaves it untouched. A snapshot taken after a registry's node-id counter wrapped (ids <= 0) is rejected (fail closed). A dep cycle among clean computeds is NOT refused: live can emit one (a computed whose body catches a CycleError from a partner), and the restored graph reproduces live exactly, including live's own CycleError ("CycleError: Circular dependency detected.") on the next read after a write to a dep (LEDGER #42, fixed in FIX-T; residual: a pool larger than the pre-walk stack limit still overflows the stack with a RangeError first).
- **Sizing.** Without `opts.config`, the fresh registry gets `maxNodes = max(1.5N + 16, 1024)` and `maxLinks = max(1.5L + 16, 4 x maxNodes)` (N nodes, L dep edges). The source registry's `onCapacityExceeded` and `maxFlushPasses` are not carried -- pass `opts.config` to set them; an explicit config wins outright.
- **Not captured.** Custom `equals` (a restored signal or computed uses `Object.is`), effect schedulers (a restored effect runs synchronously unless re-created with a scheduler), `onCleanup` registrations, and lifecycle / `onGraphMutation` listeners. `snapshot()` refuses while any effect has a pending scheduled run, so none is lost silently.
- **Version clock.** The snapshot records the registry clock (`gv`), the next node id (`nextId`) and every node's `evalVersion` / `markEpoch`, and restore copies them (the clock and next id exactly), so every freshness check in a restored graph answers as live's does (within the limits above): a restored effect no longer re-fires where live would not, and one that absorbed its own write is still due its re-run. The LIVE 2^31 dormancy band (the 32-bit version wrap) is unchanged and a restore reproduces it; the old restore-only wrap re-fire is gone.
- **Box forms.** `signalBox` / `computedBox` are recorded as their own kinds and restore as boxes (they carry the box flag bit, 128).

---

## Capacity, growth, and the link ceiling

<details>
<summary>Pool sizing, the grow policy, and why there is a 16× link ceiling.</summary>

The engine has two pools: **nodes** and **links**. Their capacities are set at registry creation. As of **1.3.0** you also choose *when* the pools are populated (`prealloc`) and *what happens* when a capacity is hit (`onCapacityExceeded`).

**`prealloc` (1.3.0)** -- `"eager"` (default) constructs the full `maxNodes` / `maxLinks` pools up front: deterministic latency, zero allocation inside any subsequent hot path (the contract that matters for 16ms render frames and 120fps canvas loops), at the cost of a larger resident heap. `"lazy"` treats the capacities as *ledgers*, constructs nodes/links on first demand, and recycles through the free lists thereafter: smaller heap, faster cold start, lighter GC marking, **identical zero-GC steady state after warm-up**. Choose eager for hard-real-time, lazy for footprint-sensitive or short-lived registries (per-viewer sandboxes, tests).

**`onCapacityExceeded`** -- `"throw"` (default) fails fast with a `CapacityError`. `"grow"` extends the pool on demand. Growth is **chunked and incremental** -- contiguous runs of up to **1024 links / 256 nodes** per free-list miss, not a single doubling burst -- so any one growth pause stays bounded (~chunk x ~0.5us) and freshly constructed slots stay contiguous in memory. The capacity *ledger* still doubles, so `stats()` semantics are unchanged.

```mermaid
flowchart LR
  A[allocator hits empty free-list] --> B{policy?}
  B -- "throw" --> C[CapacityError]
  B -- "grow" --> D[construct a chunked run<br/>up to 1024 links / 256 nodes<br/>ledger doubles]
  D --> E{ledger > 16x original links?}
  E -- yes --> F[CapacityError<br/>link ceiling]
  E -- no --> G[allocate, continue]
```

Why a ceiling? Unbounded growth hides leaks. If your app reaches 16x its starting link capacity, something is wrong and you want to know -- `CapacityError` is louder than a slow OOM crash four hours later.

Default sizing for a Twitch-extension-style budget:

| Workload                            | maxNodes | maxLinks | prealloc | policy   |
| ----------------------------------- | -------- | -------- | -------- | -------- |
| Tiny widget (<=50 reactive cells)    | 256      | 1024     | `"eager"` | `"throw"` |
| Standard overlay (~500 cells)       | 1024     | 4096     | `"eager"` | `"throw"` |
| Heavy dashboard (variable scale)    | 2048     | 16384    | `"eager"` | `"grow"`  |
| Per-viewer sandbox / short-lived    | 512      | 2048     | `"lazy"`  | `"throw"` |

`stats()` reports 13 keys: ten live gauges -- `signals`, `computeds`, `effects`, `activeNodes`, `activeLinks`, `pooledLinks`, `nodePoolCapacity`, `linkPoolCapacity` (the capacity keys are ledgers under `"lazy"`), plus `nodePoolPopulation` / `linkPoolPopulation` (**1.5.0**: the true constructed-object counts, distinct from the capacity ledgers) -- plus three cumulative lifecycle counters added in **1.4.0**: `totalAllocations`, `totalDisposals`, and `poolGrowths` (monotonic over the registry's life, zeroed only by `destroy()`; `reset()` keeps `totalAllocations` and `poolGrowths` and grows `totalDisposals`). Sample them over time to chart allocation rate, pool-reuse ratio, and graph churn; in a quiescent registry `totalAllocations - totalDisposals === activeNodes`. Drop it on screen for live observability.

</details>

---

## Watchers

`@zakkster/lite-signal` ships three composable watcher primitives, all built from `effect` + `untrack` -- no engine extensions, no per-watcher flag in `ReactiveNode`. The core stays small; the surface stays useful.

| API | Use case | Lifecycle | Hot-path safe? |
|---|---|---|---|
| `watch(source, cb)` | observe value changes over time | manual `stop()` | yes -- zero-GC per fire |
| `watch(source, (v, p, stop) => ...)` | observe until a condition | self-dispose via callback arg | yes -- zero-GC per fire |
| `when(predicate, cb)` | one-shot trigger when condition first true | auto-dispose | yes -- zero-GC per check |
| `whenAsync(predicate)` | await a condition | auto-dispose | ! allocates Promise -- see below |

### `watch(source, callback, options?)`

Fires the callback whenever the source's projected value changes. The callback receives `(newValue, oldValue, stop)` -- calling `stop()` from inside the callback disposes the watcher.

```js
import { signal, watch } from "@zakkster/lite-signal";

const count = signal(0);

// Basic -- observe forever
const stop = watch(count, (next, prev) => {
    console.log(`${prev} -> ${next}`);
});

count.set(1);  // logs: 0 -> 1
stop();        // manual dispose
```

**Self-disposing watcher** -- declarative termination from inside the callback:

```js
watch(status, (next, prev, stop) => {
    if (next === "ready") {
        initialize();
        stop();  // detach after first "ready"
    }
});
```

**Immediate option** -- fires once on registration with `oldValue = undefined`:

```js
watch(theme, (v) => applyTheme(v), { immediate: true });
```

**Raw getter equality** -- `watch` uses `Object.is` internally to avoid spurious fires when a dep mutation produces the same projected value:

```js
const health = signal(10);
let deathLog = 0;
watch(() => health() <= 0, (isDead) => { deathLog++; });

health.set(9);  // isDead is still false -- no fire
health.set(8);  // same -- no fire
health.set(0);  // crossed -- fires once with (true, false)
```

**Throwing callbacks and kept stop handles** -- the new value becomes the baseline *before* the callback runs, so a callback that throws does not leave a stale `oldValue`: the next fire reports the value the throwing fire saw as its `oldValue`. The first `stop()` call also drops the last observed value, `source`, `callback` and the engine dispose handle, so a stop handle kept after disposal keeps none of them reachable; later calls are no-ops. Stopped wins: `stop()` called inside `source()` means the callback does not run after it. A watcher disposed by its *owner* (a parent effect disposed first) keeps all four (value, `source`, `callback`, engine handle) until its stop handle is called (safe, releases everything) or dropped, as a raw `effect()` dispose handle keeps its registry.

Without this guard, the callback would fire on every `health` mutation regardless of whether `isDead` changed. Wrapping the source in `computed()` would achieve the same via the computed's own equality check -- the guard makes that wrapping optional.

### `when(predicate, callback)`

Fires `callback` exactly once when `predicate` first returns a truthy value, then auto-disposes. If the predicate is already truthy at registration, fires synchronously.

```js
import { when } from "@zakkster/lite-signal";

when(() => user.isAuthenticated, () => {
    navigate("/dashboard");
});
```

The returned dispose function can cancel before the predicate fires:

```js
const cancel = when(() => slowApi.ready, () => start());
if (userBacked) cancel();
```

Once the watcher has fired or been cancelled, the handle releases `predicate`, `callback` and the engine dispose handle, so a kept handle retains nothing of the watcher; later calls are no-ops. `cancel()` called inside the predicate means the callback does not run, even if that run returns truthy. A callback that throws on a later fire (not at registration) skips the auto-dispose: the throw propagates out of the write, later writes do not refire, and the handle keeps the live effect (and predicate / callback) until `cancel()`, which releases everything (same on 1.5.2). A watcher disposed by its *owner* keeps them until the handle is called (safe) or dropped.

### `whenAsync(predicate)`

> ### ! Hot-path warning
>
> `whenAsync` calls `new Promise(...)` internally -- **this is a heap allocation**. Every call allocates a Promise object, an executor closure, and Promise infrastructure (resolve function, microtask state). Promises require heap allocation by the language spec; this cost is unavoidable.
>
> **Use for:** high-level scene/UI orchestration, boot sequences, awaiting user input, level transitions. Anything that runs once or rarely.
>
> **NEVER use for:** per-frame entity updates, render-loop logic, animation tick handlers, anywhere that runs at 60/120 fps. The Promise allocations will be visible in GC traces and will cause frame-time spikes under sustained load.
>
> **For zero-GC hot-path logic, use `when` with a callback.**

Promise-returning variant of `when`. Composes with `async/await` for declarative async control flow against reactive state:

```js
import { whenAsync } from "@zakkster/lite-signal";

async function bootSequence() {
    await whenAsync(() => config.loaded);
    await whenAsync(() => auth.ready);
    await whenAsync(() => db.connected);
    render();
}
```

The promise never rejects once registered -- if the predicate never becomes truthy, the promise never settles. A predicate that throws on its first evaluation (at registration) rejects it with that error. One exception, as `effect()` documents: outside any batch or flush, if another body that evaluation ran (e.g. a computed it read) wrote a value the predicate had already read (its own writes are absorbed), the predicate re-runs at once and that re-run decides: a throw rejects with the re-run's error, a truthy result resolves, a falsy one drops the first error and the promise stays pending -- unless that same drain disposes the predicate's effect (before the re-run, which then does not run, or during or after a falsy one), which rejects with the first error. A later throw surfaces from the write (or the enclosing batch) that triggered it and the promise stays pending. For timeout semantics use `Promise.race`:

```js
await Promise.race([
    whenAsync(() => api.ready),
    new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 5000))
]);
```

### Allocation profile

Honest accounting of where memory is spent in each primitive:

| Primitive | Allocations at registration | Allocations per fire / check |
|---|---|---|
| `watch(source, cb)` | 3 closures (stop, effect body, hoisted untrack body) | **0** |
| `when(predicate, cb)` | 2 closures (stop, effect body) | **0** |
| `whenAsync(predicate)` | 1 Promise + 1 executor closure + Promise internals + 2 closures from `when` | **0** (after registration) |

The "0 per fire" property for `watch` is deliberate engineering -- the inner `untrack` callback is hoisted to a single closure allocated once at registration, with `currentNewValue` as shared mutable state. If you read the source and wonder why we don't use a clean inline arrow function inside the effect body, this is the answer: doing it inline would allocate a fresh closure on every dep change, at 7,200 allocs per minute per watcher at 120 fps.

### Tree-shaking

All three primitives live in a separate module (`Watch.js`) and are re-exported from the main entry (which binds them to its own `effect`/`untrack`, so there is exactly one engine instance). If your bundle doesn't import them, they won't appear in the output -- modern ESM tree-shaking (Vite, Rollup, esbuild) handles this reliably.

---

## Edge cases pinned down

<details>
<summary>Diamonds, self-feedback, nested-effect ownership (v1.2), pre-batch revert (v1.2), multi-throw AggregateError (v1.2), NaN/+/-0, throwing bodies, 32-bit version wrap, deep-chain limits.</summary>

These are the questions you'd ask in a code review, with the answers:

- **Diamond dependency.** Glitch-free. The mark phase walks the graph once; computeds are pulled lazily on read, so each one re-runs at most once per propagation regardless of how many paths reach it.
- **Writing to a signal during its own effect (self-feedback).** The effect's own write is absorbed: the value commits and other readers run, but the running effect is not queued again and nothing is thrown. Two or more effects that keep re-triggering each other do loop: after 100 flush passes (`maxFlushPasses`) an `Error` whose message starts with `CycleError:` is thrown.
- **Writing to a signal *inside a computed*.** The write is not refused: it commits and the effects that read the signal run, at once if the read is outside `batch()` and outside a flush. Known defect, open: if one of those effects runs at once and reads this same computed, or one that depends on it, without being subscribed to it (through `untrack`, `peek()`, or a branch it takes only now), it meets the computed in the middle of its run, and a valid read can throw a false `CycleError` that stays cached until a dependency the computed read before the write changes (if it read none, the error stays). A write in the computed's `onCleanup` can do the same. A computed that writes its OWN dependency does not re-run for that write: it keeps the value that run returned until a later write changes one of its dependencies (conformance #179). Prefer an `effect` for side effects.
- **Nested effects (v1.2 owner tree).** An effect or computed that creates nested observers (effect/computed) **owns** them. When the owner re-runs or is disposed, those owned children cascade-dispose before the new run -- no leaked nested subscriptions, no manual bookkeeping. Plain signals are deliberately NOT owner-adopted so lazy-allocation wrappers (lite-store keys, lite-form fields) continue to survive their allocating computed's re-runs.
- **Pre-batch revert (v1.2; narrowed in 1.6.0 by FIX-R / F5).** Rule: inside `batch(...)`, setting a signal back to its pre-batch value (under its `equals`) restores the old version and fires nothing ONLY IF none of the signal's current subscribers is running at the set back and none was re-evaluated since the signal's first write in the batch (the check, `revertBlocked`, runs at the set back and walks the signal's direct subscribers: `FLAG_COMPUTING`, or `evalVersion` past the `globalVersion` captured at that first write, plus the stamp cases stated below); otherwise the set back is a normal write (downstream re-runs and sees the reverted value). A body that ran in the batch but does not read the signal does not block its revert (since AUD-E2; test/37 (g')). A body that writes `s` and then reads `s` in the same run blocks the revert: through `FLAG_COMPUTING` while it runs, through its `evalVersion` (stamped past the capture) once it has returned (test/37 (c), the second case: `[5,0]`). The earlier KNOWN residuals (a) (a running body's read after its own write was invisible) and (b) (the 30-bit body-run counter: a revert slipped through after exactly k*2^30 runs) are closed: the counter no longer exists (LEDGER #47). The check measures each subscriber's `evalVersion` from the capture as an int32-wrapped distance x = (evalVersion - capture) | 0 and blocks the revert when the subscriber is mid-run, x > 0 (re-evaluated after the capture), x <= -2^29 (a stamp 2^29 or more versions behind: a stale re-run's far-floor needs-run marker or a dormant stamp, which cannot be ordered against the capture), or `evalVersion` is 0 (an effect re-queued by a stale read). Only a stamp at the capture or fewer than 2^29 versions behind it lets the revert proceed (1.6.0, ARG-E2 F4; before it a stamp left across the 2^31 dormancy band let a revert through). It errs on the safe side: a stamp 2^29 or more behind blocks even when its reader saw nothing new (at most one extra run; test/114 R rows). KNOWN residual: a re-evaluation more than 2^32 - 2^29 version bumps after the capture, inside one batch, aliases into the revert window and is missed (derived from the compare, not gated). Eliminates a class of spurious re-runs from temporary state mutations.
- **Multi-throw in one flush (v1.2).** Two or more effects throwing in the same flush pass aggregate to `AggregateError` at the triggering `set()` / batch boundary; effects that don't throw still run. A single thrown error is rethrown unwrapped (no API change for the common case). A throw from a flush entry (the dependency pre-walk, the scheduler or the body) no longer leaves the effect marked queued: the next change schedules it again (1.6.0, AUD-F G2; LEDGER #66). One error is rethrown as-is; two or more become an `AggregateError` ("Effects threw during flush"). KNOWN residuals, pinned in test/119: a deferred scheduler's thunk run outside a flush whose pre-walk throws, and a stale-read re-queue whose scheduler throws, stay stranded; a synchronous scheduler that runs the thunk, writes a dependency and then throws, and a dispose recycled into a queued effect followed by a throw, each lose one run until the next change; a deferred scheduler that stores the thunk and then throws gets a second call in the same pending period (the effect still runs once).
- **NaN, -0, +0.** Default `equals` is `Object.is`. `NaN === NaN` is true for our purposes (so setting NaN twice doesn't re-fire). `-0` and `+0` are distinct.
- **First-run effect throws.** The half-initialised node is disposed cleanly, deps unlinked, then the error propagates to the caller. No leaked dangling subscriptions. One exception (1.6.0, ARG-E2 F5): an effect created without a `scheduler`, outside any batch and flush, whose first run was flagged stale by another body's write in the same run (its own writes are absorbed) re-runs at once; if that re-run completes and leaves the effect live (not disposed in that drain; test/114 F5-DD / F5-DS), it supersedes the first run's error and `effect()` returns the live handle (the first error is dropped). A re-run that throws throws from `effect()` (that error) and disposes the effect. Inside a batch or a flush, and for every effect with a `scheduler` (synchronous or deferred), the first error throws and disposes as before (test/114 F5 rows).
- **KNOWN (LEDGER #64, D-ERR, open):** a later flush or cleanup error replaces the batch body's or the effect's first-run error. `batch()` flushes in a `finally`, so a deferred effect's error replaces the body's error (also across nested batches), and `effect()` creation disposes before rethrowing, so a throwing cleanup replaces the first run's error. The closing flush of a top-level disposal, and of an owner's re-run that disposes its children, follows the same policy since 1.6.1: if a cleanup throws and an effect run by that flush throws too, the caller gets the effect's error (test/144 BT, OWN-BT).
- **A cleanup throws at a re-run (1.6.0, LEDGER #55).** An `onCleanup` function or an owned child's dispose that throws when its node is about to re-run no longer wedges the node (1.6.2: the throwing child is gone, it no longer stays live). An effect skips its body and the error is rethrown from the `set()` / flush like a body error; the next dependency change re-runs it. A computed caches the error and rethrows it on each read until its next dependency change (a stack overflow excepted, see "Computed throws" below). If that cleanup also wrote a dependency of its own computed (S1; 1.6.0, ARG-E2 F1), the first read that reaches the error throws it once and counts as a stale read of its reader: a running tracked effect or computed that read it (`c()` or `box.get()`) runs again for the cleanup's write, so a non-catching computed reader's caller then sees the fresh value and the error reaches only that body; the next read re-runs the body with the new values. `c.peek()` and `box.peek()` are not readers (as `untrack(() => c())`): they deliver and consume the error and mark nothing. Until a read delivers it the error sits in an internal wrapper (`UndeliveredCleanupError`): node descriptors show the error itself, a public `snapshot()` shows the wrapper as that node's `value`, and `restore()` of such a snapshot into a registry from a different copy of the module throws the wrapper object itself on each read until its next dependency change (the `instanceof` test does not match across copies; probe only, not gated; a same-copy restore delivers once, test/114 A10). A cleanup attached with `runWithOwner` before the node's first run (a computed never read, an effect whose first run a scheduler still holds) does not stop that run: the owned children still attached are disposed, the node's own cleanups after the throwing one are dropped, the body runs once, and the error becomes that run's error (an effect rethrows it, a computed caches it). More than one error is an `AggregateError` in disposal order, the body's error last. A never-evaluated computed with no dependencies keeps that error until it is disposed, like a constant computed whose body threw. A throwing cleanup on the dispose path rethrows after the whole disposal finished, and the node is gone (1.6.2; see [dispose](#dispose)).
- **Computed throws.** The error is cached on the node (`FLAG_HAS_ERROR`) and re-thrown on every subsequent READ until a dependency changes (one exception, a cached stack overflow, below). This is symmetric with successful caching. Refreshing a computed does not read it: the dependency pre-walk of a dependent computed or effect no longer throws a dependency's cached error (1.6.0, LEDGER #38 / F6, a bug in 1.5.2). The dependent re-runs, and its body's read of the errored dependency throws the cached error (the same object), which the body may catch. Leaving an error state is always a change (LEDGER #41): a custom `equals` is not called when the previous state was an error, so a reader that caught the error re-runs even if the new value equals the old error. **A cached stack overflow does not stick (1.6.0, L-1, LEDGER #65).** A computed whose read cached a stack-overflow `RangeError` ("Maximum call stack size exceeded", with or without the final period, recognised by its constructor and message, never `instanceof`) resets on its FIRST serve to never-evaluated (value `undefined`, no error, version 0) and throws that error once; the next read re-runs the body; after a write the top's next read re-runs (never the same cached error, test/115 A2), but an effect or a catching computed above the overflowing node is not re-run by that write (open, LEDGER #26). Inside the node's own refresh the error is re-thrown without a reset (the outer serve resets); if that inner throw escapes the refresh uncaught (e.g. a hook's `X()`), the node stays cached and the next read throws the same error once more, then resets (test/115 A7.8). The test is by constructor and message, so a user-thrown `new RangeError("Maximum call stack size exceeded")` is treated the same, and an overflow from another realm is not recognised (it stays cached). Known residual (D-b191-3): a frame still walking the node's dependencies whose recorded mark equals the reset floor (the node's last mark exactly 0x3FFFFFFF writes back) still serves `undefined`. A re-run cleanup that overflows no longer leaves its node marked as running, so it no longer turns into a false `CycleError`.
- **Dispose during flush.** Effects re-check their generation (`gen`) before running through a scheduler trampoline. If `dispose()` bumped the gen between schedule and execute, the trampoline becomes a no-op. The trampoline closure is cached on the node (v1.2) so repeated re-schedules reuse the same function -- ABA safe under async schedulers.
- **32-bit version wrap.** Versions bump as `((... + 1) | 0) || 1` (skips 0, reserved for "unset"; period 2^32-1), so after 2^31 writes they wrap to a negative number. The comparison `((dep.version - evalVer) | 0) > 0` is wrap-safe -- it works on the *modular distance*, not raw integer ordering, except the 2^31 dormancy band (see "Counter widths and wrap limits" above).
- **Deep chain depth.** Computed resolution is recursive in the JS call stack, and the limit depends on the path. Measured on Node v26.8.2 (darwin, 2026-10-22, untimed depth probes; a measurement, not a law) on the FIX-T 1.6.0-dev build -- not the shipped 1.6.0 and not the r1 engine, and not re-measured since: a COLD first read of a chain of computeds overflows near 2,411 levels (warmed bisection; 2,567 on the pre-FIX-T 1.6.0-dev build B0 (08401c2); a one-shot fresh process: 1,984 vs 2,120 on B0), a `computedBox` `get()` chain near 1,945 (one extra frame per cold level), and re-walking an already-evaluated chain near 5,055 on every build. The r1 engine's one-shot depth change: LEDGER #124. Beyond that you get `RangeError: Maximum call stack size exceeded`; a computed that cached that error resets on its first serve and re-runs its body on the next read (1.6.0, see "Computed throws"). A dependency cycle among computeds (for example a restored graph) throws `CycleError: Circular dependency detected.` once the pre-walk is deeper than the node pool (LEDGER #42); a pool larger than the pre-walk stack limit still overflows the stack with a `RangeError` first (measured on the same host: eager `maxNodes` 4096, 16384 and 65536 -> `RangeError`; the default 1024 -> `CycleError`). Effects use an iterative mark phase, so signal -> effect fan-out has no depth limit other than memory.
- **`reset()` / `destroy()` in flight.** Both throw `graph not settled` before touching state (see [reset / destroy](#reset--destroy-160)); call them from outside any flush, batch, body, dispose or listener. `reset()` called from one of its own cleanups reports `dispose or reset in progress`.
- **`destroy()` after dispose.** `destroy()` bumps every node's generation, so any in-flight scheduled trampolines from before destruction are silently dropped. The handle an effect returns works once and checks the node's generation (`node.gen !== birthGen`) -- calling it again is a no-op.

</details>

---

## Benchmarks

lite-signal's zero-GC claim is **not** proven by the timing tables below. It is gated deterministically: `npm run test:torture` (with lite-leak + lite-gc-profiler), the `node:test` GC-count rows in the behavior suite, and the Tier 2b perf gate (`npm run test:gate`). The tables below are timing only (tier: REPORTED, a measurement, not a law).

**Provenance.** Signal.js sha256 `a7202c9b`, Apple M4 Pro (12 cores, darwin/arm64), node v26.8.2, 10 reps per engine, 2026-11-23 / 2026-11-24, quiet host on AC power. Engines: alien-signals 3.2.1, reflex-quant 1.2.0, solid-js 1.9.15, @preact/signals-core 1.14.4. Three protocols, never mixed within a table: **microscope** = isolated-per-engine (one cold process per engine per rep, round-robin), 5 engines, 6 first-party shapes, default `prealloc: "eager"`; **mirror** = isolated-per-engine on the shared harness (capture `20261123T221116Z-c3010561`), 47 rows, lite / alien / reflex-quant; **sweep** = isolated-per-row (every engine and row in its own cold process; capture `20261124T001531Z-02a0b456`), the same 47 rows. **Band rule:** spread = (max - min) / median of the 10 per-rep medians; a pair's band = the larger of the two engines' spreads; delta = (other - lite) / other, so + means lite is faster; a delta inside its band is neither a win nor a loss, and a win count below counts only leads outside the band.

**Microscope times** (`benchmark.mjs`, median ms over 10 reps, lower is faster; [`bench/results-1.6.0/microscope-time.txt`](bench/results-1.6.0/microscope-time.txt)):

| Scenario | lite-signal | alien-signals | preact signals | solid-js | reflex-quant |
| --- | ---: | ---: | ---: | ---: | ---: |
| MUX (256 signals -> 1 sum -> 1 effect) | 20.11 | 33.53 | 35.98 | 206.20 | 20.84 |
| SELECTIVE DAG (sqrt-layered, set churn) | 2100.64 | 2661.51 | 2818.45 | 3441.49 | 1757.66 |
| DYNAMIC DAG (sqrt-layered, FAN=6) | 3674.19 | 4617.03 | 2674.09 | 4976.20 | 2436.91 |
| BROADCAST (1 signal -> 1000 effects) | 285.49 | 395.59 | 544.35 | 1068.22 | 366.07 |
| KAIROS (1 signal -> 1000 computeds -> 1 effect) | 531.22 | 473.71 | 668.04 | 2082.27 | 437.53 |
| DEEP CHAIN (256-deep computed chain -> 1 effect) | 172.69 | 87.94 | 149.13 | 550.03 | 82.58 |

**lite vs alien-signals and vs reflex-quant, microscope** (delta, band, verdict per the band rule):

| Scenario | lite vs alien: delta / band | verdict | lite vs reflex-quant: delta / band | verdict |
| --- | --- | --- | --- | --- |
| MUX | +40.0% / 7.2% | lite ahead | +3.5% / 6.5% | inside the band |
| SELECTIVE DAG | +21.1% / 16.9% | lite ahead | -19.5% / 16.9% | reflex-quant ahead |
| DYNAMIC DAG | +20.4% / 6.9% | lite ahead | -50.8% / 6.2% | reflex-quant ahead |
| BROADCAST | +27.8% / 18.4% | lite ahead | +22.0% / 9.9% | lite ahead |
| KAIROS | -12.1% / 17.2% | inside the band | -21.4% / 5.7% | reflex-quant ahead |
| DEEP CHAIN | -96.4% / 15.8% | alien ahead | -109.1% / 14.6% | reflex-quant ahead |

*Heap column withdrawn: the earlier column read heapUsed after a forced GC before each run and again at the run's end with no closing GC, so past one young generation it showed young-generation fill, not the run's allocation. This release publishes benchmark time only.*

**Reading the microscope table** (isolated-per-engine, this capture). Against alien-signals lite leads outside the band on 4 of 6 scenarios (MUX, SELECTIVE DAG, DYNAMIC DAG, BROADCAST), is inside the band on 1 (KAIROS) and trails outside the band on 1 (DEEP CHAIN). Against reflex-quant lite leads outside the band on 1 of 6 (BROADCAST), is inside the band on 1 (MUX) and trails outside the band on 4 (SELECTIVE DAG, DYNAMIC DAG, KAIROS, DEEP CHAIN). By lowest median per scenario, reflex-quant is lowest on 4 of 6 (KAIROS, DEEP CHAIN, DYNAMIC DAG, SELECTIVE DAG) and lite on 2 of 6 (BROADCAST, MUX); none of reflex-quant's 4 leads is outside the band over the runner-up engine, so they are not banded wins. Outside the band lite loses DEEP CHAIN to both engines (a 256-deep computed pipeline: alien 87.94 ms and reflex-quant 82.58 ms against lite's 172.69 ms, bands 15.8% and 14.6%), and loses SELECTIVE DAG, DYNAMIC DAG and KAIROS to reflex-quant only; deep and layered propagation is the weak spot the project has always named.

**The 47-row Andrii mirror shapes, lite vs alien-signals and vs reflex-quant** (counts of rows outside the band; [`bench/results-1.6.0/mirror-bands.txt`](bench/results-1.6.0/mirror-bands.txt) and [`bench/results-1.6.0/sweep-bands.txt`](bench/results-1.6.0/sweep-bands.txt)):

| Protocol | pair | lite ahead outside band | inside band | other engine ahead outside band |
| --- | --- | ---: | ---: | ---: |
| mirror (isolated-per-engine, shared harness) | lite vs alien | 3/47 | 6 | 38 |
| mirror | lite vs reflex-quant | 3/47 | 5 | 39 |
| sweep (isolated-per-row) | lite vs alien | 3/47 | 7 | 37 |
| sweep | lite vs reflex-quant | 0/47 | 5 | 42 |

The three rows where lite leads alien outside the band are `manySourcesIntoOneComputedEffectWithDirect`, `manySourcesIntoOneComputedEffect` and `updateComputations1000to1` in both protocols (sweep: +18.8%, +16.3%, +11.4%; mirror: +12.0%, +12.4%, +17.0%). By lowest median per row, sweep: alien-signals 28 of 47 (18 outside the band over the runner-up), reflex-quant 16 (10 outside), lite 1 (0 outside), 2 ties; mirror: alien-signals 33 (27 outside), reflex-quant 10 (7 outside), lite 3 (3 outside), 1 tie. Where lite loses it loses by a wide margin: the creation rows (sweep `createDataSignals` lite 10.60 ms vs alien 1.60 ms, band 18.7%), and the deep / layered / dynamic shapes (`64x6 - 4 sources - dynamic - read 12%`: mirror -38.6% with band 4.4%, sweep -40.5% with band 5.3%). `1000x5 - 25 sources (wide dense)` is inside the band against alien in both protocols (sweep -3.0% with band 3.4%, mirror -1.2% with band 3.1%), and reflex-quant is ahead of lite there in the sweep (-25.9%, band 13.9%).

**The protocols disagree.** Comparing the mirror and the sweep, lite vs alien, the two 47-row protocols differ beyond their noise bands on 24 of 47 rows (|mirror delta - sweep delta| larger than the larger pair band; [`bench/results-1.6.0/cross-protocol.txt`](bench/results-1.6.0/cross-protocol.txt)). Example, `updateComputations1to2`: mirror +2.2% (band 5.7%, inside the band) against sweep -30.0% (band 7.5%, outside it): inside the band in one protocol, outside it in the other. `updateComputations1000to1` is lite ahead in both, but by +17.0% (band 3.2%) in the mirror and +11.4% (band 4.8%) in the sweep. No win count here is protocol-free; each names its protocol.

Full provenance, the band rule, the engine versions and the raw-log hashes: [`bench/results-1.6.0/README.md`](bench/results-1.6.0/README.md). Files: [`microscope-time.txt`](bench/results-1.6.0/microscope-time.txt), [`mirror-report.txt`](bench/results-1.6.0/mirror-report.txt), [`mirror-bands.txt`](bench/results-1.6.0/mirror-bands.txt), [`sweep.txt`](bench/results-1.6.0/sweep.txt), [`sweep-report.txt`](bench/results-1.6.0/sweep-report.txt), [`sweep-bands.txt`](bench/results-1.6.0/sweep-bands.txt), [`cross-protocol.txt`](bench/results-1.6.0/cross-protocol.txt), [`bands.log`](bench/results-1.6.0/bands.log). The older [`bench/rb.txt`](bench/rb.txt) and [`bench/r.txt`](bench/r.txt) are history from earlier releases (their heap figures are withdrawn).

The benchmark harness is in [`bench/benchmark.mjs`](./bench/benchmark.mjs); a full methodology write-up -- including the anti-DCE design, workload diagrams, variance discipline, reproducibility recipe, and a self-validation procedure for the harness itself -- lives in [`bench/README.md`](./bench/README.md). It:

1. Writes every effect's output to a shared `Float64Array(4096)` exposed on `globalThis` -- V8 cannot prove these writes are dead.
2. Uses the **client** Solid runtime (`solid-js/dist/solid.js`), not the SSR stub Node resolves to by default. The default Node resolution silently no-ops effects, which is how earlier benchmarks across the ecosystem have reported Solid at ~50 GHz throughput.
3. Resets the sink before every timed run and, after each run, checks every sink slot the scenario writes EXACTLY against an independently computed value (`bench/lib/sink-oracle.mjs`; solid-js broadcast uses an order-independent residue check instead). `sink=[x]` means every timed run was exact. If you ever see `sink=[ ]`, the run is invalid (`INVALID RUN`, exit 1).

Run it yourself:

```bash
npm install --no-save alien-signals @preact/signals-core solid-js
npm run bench
```

---

## Testing strategy

Four tiers, all reproducible.

### Tier 1 -- Behavior (unit tests, fast)

`npm test` runs the suite in `test/`, covering:

- **`01-core.test.mjs`** -- signal/computed/effect basics, equality semantics, NaN/+/-0, subscribe/peek/update, untrack, batch, cleanup ordering, first-run error recovery, nested object reference-identity gotchas.
- **`02-topology.test.mjs`** -- diamond glitch-freedom, 256-deep and 1024-deep computed chains, wide fan-out (1000 effects from one signal), dynamic dependency switching, conditional fan-out, nested effects, cycle detection (`CycleError`).
- **`03-pool.test.mjs`** -- `CapacityError` under both `"throw"` and `"grow"` policies, the 16× link ceiling, stable pool reuse across thousands of create/dispose cycles, registry isolation, (1.3.0) the lazy-prealloc paths: on-demand construction reaching the same steady state as eager, a never-allocated lazy registry surviving `destroy()`, and `"grow"` extending both pool ledgers past their initial capacity, and (1.4.0) the `stats()` lifecycle counters: the 13-key shape (1.5.0 adds `nodePoolPopulation` / `linkPoolPopulation`), `totalAllocations` / `totalDisposals` tracking the `activeNodes` live invariant, `poolGrowths` firing on growth and staying 0 on a correctly-sized eager pool, and `destroy()` resetting all three.
- **`05-scheduler.test.mjs`** -- scheduler-deferred effects, dispose-during-schedule races, microtask integration, 32-bit version wrap (simulated), `setDefaultRegistry`, `onCleanup` inside computeds.
- **`06-nested-objects.test.mjs`** -- array mutation patterns (push/splice/spread), deep nested paths, Map/Set/Date inside signals, custom structural equality, computed memoisation cutoffs over object slices, signal-of-signals composition, high-frequency object updates, batched immutable updates.
- **`07-dispose.test.mjs`** -- unified `dispose(api)` across signals, computeds and effect handles, idempotency, cross-registry isolation (per-registry Symbol prevents pool corruption), foreign-value safety, top-level helper routing, 500-cycle balanced churn leaving pool and stats stable.
- **`08-watch.test.mjs`** -- Validates the user-land observer utilities (watch, when, whenAsync). Covers lifecycle teardown, old/new value tracking, and Promise-based asynchronous state resolution.
- **`09-conformance.test.mjs`** -- Industry-standard conformance tests. Validates the engine against extreme edge cases from the johnsoncodehk reactive test suite, ensuring strict zero-GC invariants, correct cleanup isolation, and re-entrant stability.
- **`10-is-tracking.test.mjs`** -- The `isTracking()` observer-context predicate. 11 tests across 5 describe blocks: true inside effect/computed bodies; false inside `untrack`, `subscribe` callbacks, `onCleanup` bodies, and `watch` callbacks (the untracked-window cases that catch an observer-only misimplementation); false outside any observer including at the call site of an unobserved computed read; state-restoration after a thrown body; per-registry isolation; top-level binding.
- **`11-adopted-reactive.test.mjs`** -- 24 engine-agnostic edge cases adopted from across the ecosystem: alien-signals' parent-child link-integrity regression (#226-228), equality-predicate corners (preact/solid/vue), `signal.update(fn)` functional setter (vue/solid), `peek()` non-subscription depth (preact/vue), and the `subscribe` behavioral contract (preact/mobx).
- **`12-coverage.test.mjs`** -- 33 targeted exercises for public surface and hot-path branches the behavioral suites don't incidentally hit: top-level routing to the default registry, the computed clean-read short-circuit (`markEpoch` O(1) skip), dependency-set shrink severing the stale tail, error/structural edge paths, scheduler ABA across a recycled pool slot, and the v1.2 owner-tree paths (direct-child detach, cascade tolerates an already-freed child). The 1.5.0 coverage-closure block adds: the `allocateLink` dead-target gate, the `executeEffect` scheduler-reentrancy cycle throw, the `computed` stale-handle read, the `disposeNode` cursor-repair regression (the dangling-cursor crash fix), the box stale-handle guards (`boxUpdate`/`boxComputedGet`/`boxComputedPeek`), the `computedBox` `equals` option, and the top-level `getOwner`/`runWithOwner` delegators. Capability-gated via runtime probes, so the same file runs unchanged across engines.
- **`13-introspection.test.mjs`** -- The observer-lifecycle surface (1.1.4). 10 tests across 3 describe blocks: `hasObservers` (live observation reflects; a peek doesn't count), `observeObservers` auto-pause lifecycle (start-on-first / stop-on-last, no extra connect for a 2nd observer, re-observe fires again, no churn on re-track, conditional reads toggle honestly, transition-only registration, works for computeds), and `forEachObserver`/`forEachSource` enumeration (both directions; descriptor carries kind + value).
- **`14-lifecycle-teardown.test.mjs`** -- Effect-teardown guards against the alien-signals@3.2.1 regressions (4 tests). A stopped effect must not re-subscribe to a signal read later in the same run; self-dispose must leave no orphaned link (clean `activeLinks`); a throwing setup must leave no live subscription; normal and dynamic re-tracking stay unaffected by the `allocateLink` eligibility gate.
- **`15-owner-lazy-alloc.test.mjs`** -- Owner-adoption contract for the 1.2.0 owner tree (4 tests). A signal allocated lazily *inside* a computed/effect must **not** be owner-adopted (it survives the owner's re-run -- the lite-store/lite-form lazy-field shape) and sibling lazy signals must not cross-wire, while observers (nested effect/computed) *are* still auto-disposed on the owner's re-run.
- **`16-alien-parity.test.mjs`** -- Differential regression guards (3 tests) reproducing the *properties* behind alien-signals@3.2.0 fixed bugs: reads inside a cleanup create no spurious dependencies (the dispose-cleanup fix); an inner-effect write does not block later propagation through a computed chain (#112); a dynamic dependency-set change stays correct under dirty-check (#109/#110).
- **`17-reactivity.test.mjs`** -- Behavioral suite (~30 tests across 11 groups) mirroring universal signal-system bug classes: subscription lifecycle, cleanup ordering, stale-dependency tracking, batching/timing (incl. set-then-revert), equality cutoff (NaN/+/-0/custom), nested invalidation + glitch-free diamond, memory/retained nodes, the synchronous async-boundary, scheduler & loops (self-write termination, self-reading computed), and differential-review additions (cached computed errors, mid-batch pull, self-disposing getter, pooled-slot return). SSR hydration is a documented N/A -- lite has no DOM layer.
- **`18-identity.test.mjs`** -- Node identity (1.1.5; 5 tests). Unique/stable ids; `nodeId`/`describe` return `undefined` for a non-handle; the descriptor's visible shape is `{ id, kind, value }`; `forEach*` descriptors carry `id` and are **re-walkable** (`nodeId`/`forEachSource` accept a descriptor); identity walks are non-perturbing (add no observers).
- **`19-v12-additions.test.mjs`** -- v1.2.0 release-prep regressions (24 tests across 8 suites). Shared `peek` (one closure per registry, identical reference across primitives, no tracking, two registries hold independent peeks). Owner-adoption rule (signals not adopted, computeds/effects adopted, cascade drains correctly). Pre-batch revert (signal-level, propagates through computeds, respects custom `equals`, nested batches, final-different-value still fires). Multi-throw aggregation (`AggregateError` with both errors carried, single-throw unwrapped, engine survives). `CycleError` via `maxFlushPasses` (default + custom). `maxLinks` config branch under `throw` and `grow`. Documented disposed-signal semantics (read undefined, set silent no-op, dispose idempotent). Scheduler-thunk ABA guard across a recycled pool slot.
- **`20-axis-stress.test.mjs`** -- engine-invariant regression guards along eight orthogonal "axes" (23 tests). Pins lite-signal's actual contract on: batch semantics under exception (writes commit; pre-batch revert holds; effects see the post-throw value), connect/disconnect lifecycle re-entrancy (an `onConnect` passed to `observeObservers` can write a signal and create an effect; `onDisconnect` fires on the 1 -> 0 transition; a second observer does not fire `onConnect` again), untrack does NOT suppress owner adoption (a nested effect created via `untrack` is still owner-cascaded), untrack inside a computed body (no hidden dep leaks; tracked source re-evaluates), queue safety under self-dispose mid-flush (no UAF), value-dependent cycle detection (computed graph closes a cycle, `CycleError` thrown), nested-effect creation order (effects run synchronously on creation; immediately-stopped one still ran), synchronous flush (no scheduler in the default path; batch coalesces). Plus a bonus suite: 1,000 effect-create-then-dispose cycles return pool to baseline; `dispose()` idempotent; `dispose()` on foreign values safe. Plus two conformance suites: dispose during a run (#141) and cleanup order (#238 / #241 / #243).
- **`21-perf-pins.test.mjs`** -- v1.2.1 construction-shape pins (6 tests). Locks the canonical handle shapes (`signal` 6 own props: peek/set/update/subscribe + NODE_PTR/NODE_GEN; `computed` 4: peek/subscribe + NODE_PTR/NODE_GEN) so a future "let's unify them" change has to be explicit. Locks the 1.2.1 ABA guards: detached `const {set} = signal()` keeps working on a LIVE signal; `read()` returns `undefined` and skips dep-tracking on a stale handle (no phantom subscription to the recycled slot); `set()` on a stale handle is a no-op across three corruption tiers (disposed slot, recycled slot, downstream propagation); `peek()` returns `undefined` for stale signal and computed handles.
- **`22-mutation-hook.test.mjs`** -- 1.2.1 `onGraphMutation` semantics (12 tests across 2 suites). Registration: unsubscribe returns a function; `null` argument clears and the unsub restores the prior listener; non-function/non-null throws `TypeError`; multiple registrations stack LIFO; registries are isolated (no cross-talk). Opcode emission: `1` node-create fires with `(id, flags)` for signal (32) / computed (1) / effect (2); `2` node-dispose fires for cascade-disposed owned children; `3` link-add fires with `(source.id, target.id)` on dependency record; `4` link-remove fires when a dep-set flip severs the tail; `5` recompute fires on initial eval AND re-eval; the hook fires synchronously inside the mutation (listener sees its own event before the caller returns); payload is always three plain numbers -- no objects, no closures.
- **`23-owner-introspection.test.mjs`** -- 1.2.1 owner-tree introspection + gen-guard regression (14 tests across 3 suites). `ownerOf`: undefined for top-level / garbage input / stale handle; returns the enclosing effect's descriptor for a child created inside an effect body. `forEachOwned`: no-op for handles with no owned children / garbage input / stale handle; iterates owned children as `{id, kind, value}` descriptors. Gen-guarded introspection (ABA fix): `nodeId` / `describe` / `hasObservers` return undefined / false for stale handles; `observeObservers` throws `TypeError`; `forEachObserver` / `forEachSource` are no-ops; descriptors returned by `describeNode` are themselves gen-stamped so a descriptor obtained pre-recycle correctly walks as a no-op post-recycle (the "descriptors are re-walkable handles" contract survives the guard).
- **`24-signalbox.test.mjs`** -- the `signalBox` / `computedBox` allocation-light handle API, **activated in 1.5.0** (committed `{skip:true}` since 1.3.0, now running against the real implementation). 12 tests: box get/set/peek/update, `computedBox` derive + memoize, peek-does-not-track, subscribe fires-and-untracks, box<->callable interop both directions, batch coalescing (including set-then-revert net no-op), dispose with ABA-safety, the `equals` short-circuit, `computedBox.peek`, and the top-level helpers bound to the default registry.
- **`27-create-root.test.mjs`** -- `createRoot` (1.5.0), the ownership escape hatch. A watcher spawned inside a consumer effect via `createRoot` survives the consumer's re-run (the exact `lite-query` lazy-watcher pattern); the contrast case confirms an *unwrapped* spawn is cascade-disposed; `createRoot` returns `fn`'s value, detaches tracking in `fn`'s direct body while inner effect bodies still track, and composes with box handles.
- **`120-create-scope.test.mjs`** -- `createScope` (1.6.0): adoption and inside-out disposal, the root property, dispose-while-running, throw containment, the one-effect-node backing, and the mutant-killing pins for the engine change that added it.
- **`28-run-with-owner.test.mjs`** -- `getOwner` / `runWithOwner` (1.5.0-beta.2), the re-attach companion. 16 tests, structured in three groups: basic shape (7 tests: undefined outside, effect/computed inside, restore-on-return, throw-safety, nesting), degradation (3 tests: null / undefined / signal-handle all fall through to rooted execution), and the three **hazard pins** that a raw-pointer implementation fails: (i) recycled-slot cascade -- capture, dispose owner, allocate an effect that reuses the pool slot, `runWithOwner(captured)` must not adopt into the recycled slot's new resident; (ii) corpse adoption -- capture, dispose owner but not-yet-recycled, `runWithOwner(captured, () => effect(...))` must not crash with `RangeError` in the cleanup recursion; (iii) composed -- both together, continuation must survive stranger re-runs AND disposal. All three fail against the naive `getOwner() { return currentOwner; }` shape (empirically verified against a 1.5.0-beta engine patched with the raw-pointer alternative -- `harness/owner-hazard-repro.mjs`); all three pass with the `describeNode` gen-stamped handle + `liveNode` ABA guard that ships.
- **`25-devtools-real-boot.test.mjs`** -- Devtools/Studio contract (13 tests). Boots the actual `Devtools.js` against the local engine and exercises all 21 documented Devtools exports plus the 10 symbols Studio imports from Devtools. Pins the ghost contract: heavy introspection (graph walk, owner-tree, observer descriptors) adds **zero** nodes to the live graph. Catches the real-rig failure mode where importing the package by its own name from a repo whose `package.json` declares `name: "@zakkster/lite-signal"` resolves to the published build instead of the local engine.
- **`26-free-list-invariant.test.mjs`** -- the 1.2.2 audit's cleanliness pins (3 invariant tests + 1 targeted coverage test). Asserts directly -- by inspecting freshly-allocated nodes through the documented `describe()` -> `NODE_PTR` introspection protocol -- that the `ReactiveNode` constructor and the fresh-pool-growth path initialize the ten fields the audit removed from `createNode` (in the pre-batch value's place, now `schedulerThunk`) to identical values, so the deleted writes were defending against a state the engine cannot produce on a clean free list. The 4th test covers the swallow-on-self-dispose-then-throw branch in `pullComputed` (the path that lifted branch coverage from 98.07% to 98.43%).
- **`29-throwing-equals.test.mjs`** -- a user `equals` predicate that THROWS (9 tests across three call sites). Pins the fail-predictably behaviour at each of the three LOGICAL sites the engine invokes `equals` on the callable surface: signal-set pre-check (propagates the original error, leaves the signal unmutated, fires no downstream), batch-revert check (PINNED: the throw lands after the value write, strands the version bump so downstream fires, and the registry recovers on the next batch), and computed re-eval (caches the throw as `FLAG_HAS_ERROR`, re-throws the same error until a dep change re-evaluates cleanly). 1.5.0's `signalBox` mirrors the callable set path with its own pre-check/revert pair, so a raw grep shows five physical `eq()` calls collapsing to the same three logical sites -- byte-identical in logic, no divergence from 1.4.4.

```bash
npm test
```

### Tier 2 -- Memory (allocation-free verification)

`npm run test:gc` runs the whole `test/*.test.mjs` suite under `--expose-gc` (`node --expose-gc --test --test-reporter=spec 'test/*.test.mjs'`); its allocation-focused file is `test/04-zero-gc.test.mjs`, which checks:

- 100,000 `set()` calls on a graph with effects retain **< 200 KB** of heap.
- 10,000 effect create/dispose cycles leave the node pool capacity unchanged, with no node or link left over (a pool check, not a heap bound).
- 1,000 batches of 100 writes retain **< 250 KB**.
- 1,000 pulls through a 256-deep chain finish in under 200 ms (a time smoke check, not a memory one; skipped under coverage).

If these fail, something allocates in the hot path and we want to find it before publish.

```bash
npm run test:gc
```

### Tier 2b -- Perf gate (self-validating zero-GC judge)

`npm run test:gate` runs `test/32-perf-gate.test.mjs` through
[`@zakkster/lite-perf-gate`](https://www.npmjs.com/package/@zakkster/lite-perf-gate)
(a **dev-only** dependency; runtime `dependencies` stay empty). Where Tier 2
observes retained heap with hand-written bounds, this lane is the standing
**verdict**: it measures each hot path at two scales (N and k*N) and judges
**five signals** every run --

1. **scavenges** -- transient young-gen allocation (the reliable detector);
2. **engine counters** -- `stats().totalAllocations` / `totalDisposals` /
   `poolGrowths`, all budgeted to **0** via a per-scenario `statsOf`;
3. **retained heap** delta;
4. **old-gen** GC activity;
5. **external / arrayBuffers** delta.

Seven claimed-zero steady-state paths are gated, each warmed inside `setup()`
so the window sees only steady state, and each anchored to its Performance-
characteristics claim (see the [Allocation profile](#allocation-profile) and
`llms.txt`): `set-propagate` (1 signal -> 8 computeds -> 1 effect, synchronous flush),
`computed-cache-hit`, `computed-recompute-stable`, `effect-rerun-stable`,
`peek`, `batch-flush` (3 sets/batch), and `box-set-propagate` (the 1.5.0
`signalBox`/`computedBox` surface, which shares the read/write hot path). The
gate is self-validating: positive, negative, and large detector controls run on
every invocation, and two permanent **mustFail** controls -- a per-op object
allocator and the documented 264 B/op `signal()`+`dispose` churn -- MUST trip
the gate, so a lane that has gone blind fails loudly instead of passing.

The file guards on **both** `--expose-gc` and `--max-semi-space-size=4`; without
them it emits one loud named skip. `node:test`'s absolute leaf tally is
node-version-sensitive. Measured on 2026-12-20 on the 1.6.2 tree before its version bump (commit 02d72c5, `Signal.js` 9e0e6d9b), node v26.8.2, darwin arm64: plain `npm test` =
5655 tests / 5639 pass / 0 fail / 16 skip; `npm run test:gc` = 5728 tests / 5725 pass / 0 fail /
3 skip. CI skips more rows: some need gitignored local files or node v26.8.2. Thresholds are
lite-perf-gate defaults, untouched -- a claimed-zero path that cannot meet them
is a finding, not a config knob.

```bash
npm run test:gate
```

### Tier 3 -- Performance (comparative benchmark)

`npm run bench` runs the **microscope** -- lite's recommended eager config on six first-party shapes -- in ONE process with every engine (protocol `shared-process-smoke`, a smoke run, not a published number). The published numbers come from isolated protocols: `bench/run-all-bench.sh` + `bench/aggregate.mjs` (microscope, one cold process per engine per rep) and `bench/run-all-mirror.sh` + `bench/report.mjs` (the mirror), plus `bench/sweep.mjs` (isolated-per-row). The captures of this cycle are in [`bench/results-1.6.0/`](bench/results-1.6.0/README.md). Cross-framework standing comes from the **mirror** (`node --expose-gc bench/mirror.mjs --self-verify`), which runs a port of Andrii's adapter so rows can be compared against his log. Every output carries a machine-generated `#STAMP` (engine + harness sha256, the live registry config, host, node), so a header can never disagree with the code that ran. The pre-v3 five-framework reactivity suite is still available as `npm run bench-reactive`. Full methodology: [`bench/README.md`](./bench/README.md).

```bash
npm run bench
```

### Tier 4 -- Torture (correctness and resources under chaos)

`bench/torture/` holds the complete **25-scenario suite (24 semantic + 1
soak, opt-in)** in two groups, behind one runner (`run.mjs`
SCENARIOS; 22 at the 1.4.4-parity RC, 26 after the 2026-08 audit added
`retrack-dispose-torture`, `contract-torture`, `interop-torture` and
`wraparound-torture`, 24 since the resource soaks `graph-fuzzer` and
`torture-soak` were retired on 2026-10-20, 25 since `snapshot-torture` joined for 1.6.0,
24 since `scheduler-bench` was retired on 2026-10-29, 25 since `reset-torture` joined for 1.6.0). They are not
perf benchmarks: the ops/sec figures reflect random workload composition, not
engine throughput -- `bench/benchmark.mjs` remains the canonical perf harness.

Every scenario feature-detects and **skips cleanly** below the engine version
that introduces its feature, so the whole set is safe to ship on the 1.5.0 engine
and stays green from 1.4.x forward. On this engine the runner executes **21
semantic scenarios** -- `scope-torture`, `snapshot-torture` and `reset-torture` (all 1.6.0) plus the 18 of the 1.5.x engine, including `owner-torture`, `error-torture`,
`deep-chain-torture`, `zerogc-torture` (its `churn-box` signalBox lane),
`introspect-torture` and `lifecycle-torture`, which EXECUTE here for the first
time via signalBox and the getOwner/runWithOwner/createRoot surface -- and
reports a clean SKIP for the three later-version ones (`flush-torture` 1.8.0,
`cleanup-return-torture` 1.9.0, `dispose-torture` 1.10.0).

Runner verdict rules (AUD-H2, pinned by `test/111`): a scenario passes only with exit 0 AND a
`  PASS: ` line on its stdout (an exit 0 without one fails as "exit 0 without a PASS: line"). Exit 77 is a
skip only below the scenario's version floor; at or above it the skip FAILS. The engine key for that
comparison is the higher of the `package.json` version and the surface `Signal.d.ts` declares
(`bench/torture/helpers/surface.mjs`; the runner prints `floors: package X, declared Y`), so a 1.6.0-floor
scenario cannot skip green while `package.json` still says the last release; if either input is unreadable
the runner exits 2 instead of disabling the floors. The conformance runner (`harness/conformance.mjs`,
`test/112`) likewise fails closed: it exits 2 when a run executes fewer than 178 conformance or records fewer
than 18 behavioral cases, or when a KNOWN_FAIL case is absent from or skipped in a run; in single-engine mode
a KNOWN_FAIL case that now passes exits 1.

The retired `scheduler-bench` carried an `Int32Array` value-correctness oracle: one allocation up
front, a rotating sampled window per tick (zero per-tick allocation), a full
sweep at teardown. At the 1.5.0 RC, when the suite was 22 scenarios (19 semantic + 3 soak: `graph-fuzzer`,
`scheduler-bench`, `torture-soak`; all three since retired), it was verified green: **22/22 passed**
(a dated verification, kept as history).

```bash
npm run torture              # everything
npm run torture:semantic     # correctness only, ~10s, CI-shaped
npm run torture:soak         # opt-in wraparound soak only (0 run by default: 1 skipped)
```

```bash
node bench/torture/run.mjs --list
node bench/torture/run.mjs --bail
node bench/torture/run.mjs oracle box      # substring match on names
```

The runner spawns each scenario as a **child process** rather than importing it.
Several assert on global pool accounting and on the default registry, so running
two in one process would let the first one's residue poison the second's
baseline. `--expose-gc` is passed unconditionally -- some scenarios force
collection to settle finalizers, and without it they would silently degrade to
asserting nothing.

#### `semantic` -- deterministic, fast, asserts on **meaning**

Run these on every commit. They pin values, wakeups, work and ordering. The eight
without a version tag, `box-torture` (1.5.0) and `scope-torture` (1.6.0+) execute on this engine; the three tagged `1.8.0+`/
`1.9.0+`/`1.10.0+` feature-detect and report a clean SKIP here, then activate on
the engine version that introduces their feature.

| scenario | pins |
| -------- | ---- |
| `oracle-fuzzer` | every computed against an independent uncached reference evaluator, over 400 seeds x 120 ops |
| `glitch-hunter` | glitch freedom across diamonds, plus exact wakeup counts |
| `work-accounting` | minimum body-execution counts across 10 fixed topologies -- no missing recompute, no surplus one |
| `concurrent-storm` | eight reentrancy and flush-ordering contracts: self-write, `CycleError` on mutual loops, nested-batch boundaries, cascade ordering, cleanup writes, dispose-mid-flush, self-disposal, async interleaving |
| `scheduler-storm` | deferred execution under 10,000 effects: the gen-bound thunk's ABA guard, `FLAG_QUEUED` coalescing, a throwing scheduler not taking the pass down |
| `box-torture` (1.5.0) | `signalBox` / `computedBox` interop: the oracle differential fuzz with every node realised as **either** a callable or a box, plus the box-only surface (`subscribe`, `update`) and the allocation-light representation contract |
| `async-torture` | `watch` / `when` / `whenAsync` contracts: the `Object.is` projection guard, correct `oldValue`, stop-from-callback, once-then-auto-dispose, plus a 300-seed differential storm against an independent shadow |
| `capacity-torture` | the fail-closed pool boundary: exact node/link ceilings, `CapacityError` on both pools, re-throw-on-read after a mid-build overflow (no partial value escapes), and `grow` crossing the same boundary without throwing |
| `op-accounting` | structural work counted from the engine's own `onGraphMutation` opcode lane (op 1-5) instead of wall-clock: op5 identity, equality cutoff, link/node balance across rewiring, laziness, and a 400-seed op5-vs-wrapper differential |
| `scope-torture` (1.6.0+) | `createScope` adoption + the disposal-crash repro and its 300-seed fuzz; `runWithOwner` re-attachment into a scope; pool balance over 200 scope rounds |
| `flush-torture` (1.8.0+) | `flushStrategy` eager/sab/manual convergence via a cross-strategy differential, per-strategy scheduling, and the `.subscribe()` contract under each |
| `cleanup-return-torture` (1.9.0+) | an effect's returned cleanup: timing, compose order after imperative `onCleanup`, the self-dispose guard, and a 400-seed differential vs `onCleanup(fn)` as the last statement |
| `dispose-torture` (1.10.0+) | `Symbol.dispose` / `using` on lifecycle objects: the five stamped sites, the callable-exclusion assertion, per-site equivalence, idempotence, prototype-stamping for boxes |

Why this group exists: the soaks of the time passed green on an engine whose
computeds return stale values. Flipping the clean short-circuit in `pullComputed`
from `<= 0` to `<= 1` keeps the pool perfectly balanced and throws nothing --
`oracle-fuzzer` catches it on 400/400 seeds, and all three soaks of the time (`graph-fuzzer`, `scheduler-bench`,
`torture-soak`; all three since retired) reported PASS.
Separately, removing the `node.gen === gen` guard from the cached scheduler thunk
is caught by `scheduler-storm` and **missed by every unit test** (462 in the full
workspace). And a `computedBox` that silently downgrades its default equality from
`Object.is` to `===` is caught by `box-torture` alone -- the box unit suite and
the callable-only oracle both pass it, because only a graph mixing both
representations exercises the divergence.

Where no contract is documented, these files pin the *observed* behaviour and say
so at the scenario, rather than asserting an invented one.

#### `soak` -- opt-in, ~30 s, asserts on **values** at the full 2^31 distance

One soak remains: `wraparound-torture`, opt-in (`TORTURE_WRAPAROUND=1`, ~30 s;
exits 78 = skip otherwise). The three original soaks were retired:
`graph-fuzzer` and `torture-soak` on 2026-10-20 (absorbed by the `bench/soak`
GRAPH lane), `scheduler-bench` on 2026-10-29 (absorbed by the `bench/soak`
SCHEDULER lane, `bench/soak/lanes/scheduler.mjs`). That lane's queue is
synchronous, so it does not witness real microtask timing; the only test that
witnesses delivery through a real microtask is `test/05-scheduler.test.mjs`.
See the RETIRED blocks in `bench/torture/MANIFEST.txt` and section 16 of
`decisions/0001-soak-design.md` for the coverage table and the accepted loss.

```bash
npm run verify   # npm test, then npm run bench (package.json: `npm test && npm run bench`)
```

---

## Test harnesses

Beyond the engine's own test tiers above, `@zakkster/lite-signal` ships **dedicated harnesses** that live in their own subdirectories with their own `package.json` and setup story. They are version-portable, integration-grade, or otherwise too specialised to belong in the in-tree engine suite -- and they are explicitly opt-in for the two run-on-demand harnesses; the VersionMatrix regression gate is run by hand with `npm run gate` (it is not wired into any publish hook). Each is a self-contained artifact you can run against any installed engine, or carry into a different repo to verify a claim independently.

This section will grow. As future versions ship publications that need specific defensive validation (e.g. a `flushStrategy` ship, a TC39-polyfill ship, a zero-GC public gate, a profiler/observability ship), the corresponding harness lands here.

### `harness/` -- run-on-demand probes

Single-file probes that don't warrant their own subdirectory. One dispatcher (`harness/run.mjs`) routes them; each keeps its own node flags, and paths resolve from the dispatcher so the working directory never matters. Run against the local engine, or pass an explicit `Signal.js` to profile a candidate build:

```bash
npm run harness:field       # verify + cold-child A/B bench (fieldkit)
npm run harness:field -- ./Signal.js ./archived/1.5.0.js   # A/B two engines
npm run harness:dispose     # creation cost: signal() vs signalBox() vs alien
npm run harness:churn       # topology-churn-per-recompute (1.11 cone-cache gate)
npm run harness:owner       # async-gap owner-recycling hazard verdict
npm run harness:creation    # per-framework createComputations matrix
npm run harness:all         # field + dispose + churn, in sequence
```

`owner-hazard-repro.mjs` is the reproducer cited in the `getOwner` / `runWithOwner` notes: it prints `VERDICT: SAFE` on the shipping engine and `VERDICT: CORRUPTED` on a raw-pointer sketch. The `dispose` and `creation` probes compare against `alien-signals`, an exact-pinned devDependency (`3.2.1`). Through `harness/run.mjs`, `dispose` runs the two lite columns only (it sets `FW=lite-callable,lite-box`), and `creation` resolves `alien-signals` through `bench/package.json` (or `ALIEN_PATH`) and renders `n/a` for its columns when it cannot. Settled one-off probes -- the 1.2.0 -> 1.2.1 construction-shape regression hunt -- are parked in `harness/attic/`, kept for provenance and wired into nothing.

### `test/ProfilerTests/` -- version-portable hardening suite

An adversarial, **version-portable** conformance + hardening suite for `@zakkster/lite-signal`. `node:test` only, zero test deps. Each file imports the **bare** package (`@zakkster/lite-signal`), so it resolves to whatever version is installed when run standalone, and self-references through this repo's own package name when run inside the source tree. Advanced cases are **feature-gated**: an older engine skips the cases for APIs it does not have yet, and they light up automatically as the surface grows.

Pins the invariants that quietly break reactive engines: glitch-freedom on diamonds, dropping the untaken branch on dynamic dependencies, keeping unobserved computeds lazy, cleanup order, surviving a throwing effect, no leaks under churn, cascade-disposing an ownership scope. The same cases worth asking about in an interview, and the same ones that regress when an engine is re-tuned for speed.

```bash
# Against the local engine (self-references through the root package name):
npm run test:hardening
npm run test:hardening:gc

# Standalone, against any published version (run from inside test/ProfilerTests):
cd test/ProfilerTests
./run-matrix.sh                              # tests every published line
./run-matrix.sh 1.3.0 1.4.0 1.5.0-beta.0     # pick versions explicitly
```

The matrix is **ratcheted stricter every release**: a regression in a future version fails loudly, instead of shipping. The README inside the suite (`test/ProfilerTests/README.md`) records the current pass/skip table per published line.

### `harness/VersionMatrix/` -- cold-process performance gate

A **same-host, cold-process regression gate** for the engine. Turns "did this release regress?" from a judgment call into a checkpoint: the driver swaps each engine version into `node_modules` in its own `node` invocation (so V8 never carries inline caches or JIT state from one version into another), feeds every version an identical LCG write sequence (so a delta is the engine changing, not the input), and reduces N cold samples per version-x-workload to a per-metric median. Run by hand with `npm run gate`; it is not wired into a publish hook (the `prepublishOnly` hook of 1.4.0-next.0 was dropped in the 1.4.0 commit, 872fa1b).

**Two baselines.** A candidate must clear BOTH a **floor** (never moves -- "we shall not regress below this line") AND a **rolling** baseline (the previous published version). Tolerances are calibrated against measured self-noise (`npm --prefix harness/VersionMatrix run calibrate`): `frame.avg` is the stable anchor (self-noise <=~3%, gated tight at 5% vs rolling / 10% vs floor); `frame.p99` and `phase.write.p99` are jitter-prone (self-noise up to ~14%), so their tolerances sit above that floor (18% rolling / 30% floor) and a p99 fail should be confirmed with a re-run. The two-baseline design catches the blind spot of a fixed floor -- an engine that improves 1.4 -> 1.6 then regresses back to 1.4 levels still clears a 1.3 floor, but fails the rolling gate.

**Identical-code guard (new in 1.5.0-beta).** Each capture records the sha256 of the engine source (`baselines/<label>/engine.sha256`). If the candidate's hash matches a baseline's, that axis runs the *same bytes* -- any measured delta is host noise, not a regression -- so the gate **skips** it (shown as `SKIP`) rather than let variance flag a phantom. This is what saves you when you re-version without a code change: a `1.5.0-beta.0` that is byte-identical to a published `1.5.0-alpha.1` cannot regress against it, and the gate says so structurally instead of failing on a noisy median. A genuine code change produces a different hash and is gated normally.

**Seven workloads**, each mapping to a public bench claim so a change that regresses one shape can't hide behind another:

- `reactive-graph-mix` -- general sources -> layer1 -> layer2 + effects (the KAIROS / mol pattern).
- `deep-chain` -- long linear computed chain (the DEEP CHAIN weak spot).
- `broadcast-fanout` -- one source -> 900 computeds -> one aggregating effect (a KAIROS shape: one effect runs per write).
- `dynamic-dep-churn` -- branch-flipping bodies that retrack every cycle (the DYNAMIC / SELECTIVE DAG wins).
- `creation-churn` -- per-frame create -> write -> dispose triples, plus the exact-counter lane (`totalAllocations` / `poolGrowths` at zero tolerance).
- `mux` -- 256 inputs -> one sum computed -> one effect: the long dep-list walk, where a per-hop cost change shows first.
- `effect-fanout` -- one source -> 512 effects: the effect-dense flush (ledger bar 1b), which `broadcast-fanout` cannot see.

`mux` and `effect-fanout` were added after an experimental link-layout fork passed the five older workloads while costing +30% on exactly these two shapes (see `LEDGER.md` #27). A floor or rolling capture missing for any workload is reported as `NO EVIDENCE` (exit 3, recapture), never passed vacuously.

Graphs are sized under lite-signal's default 1024-node pool cap; frame cost is scaled by `ITER` (more update cycles), not more nodes.

```bash
npm --prefix harness/VersionMatrix run calibrate   # from the repo root; self-noise: same version twice, per metric
# the next four: from harness/VersionMatrix/
bash matrix.sh gate <candidate-version>   # published candidate vs floor + rolling
bash matrix.sh gate-self <label> <path>   # current-tree candidate (engine path) vs floor + rolling
node diff.mjs                             # diagnostic over committed baselines -> matrix-report.json
node gate.mjs <label>                     # gate over already-captured baselines (exit 1 on regression)
# from the repo root
npm run gate                              # run by hand (no publish hook) -- gate-self against the current tree
```

Committed median baselines live under `harness/VersionMatrix/baselines/<version>/*.json` (each carrying `env` metadata: CPU, node, date, and the `engine.sha256`). These are the **public evidence surface** -- anyone can rerun and diff -- but the gate always re-captures floor / rolling / candidate in the same job so it never diffs across hosts. Details, including how to add a new version to the matrix, in [`harness/VersionMatrix/README.md`](./harness/VersionMatrix/README.md).

### `harness/ProfilerTools/` -- combined profiler + devtools integration

A live cross-package harness that points `@zakkster/lite-profiler-signal` and `@zakkster/lite-devtools` at the **same** lite-signal registry and verifies the integration. `profiler-signal` writes coarse frame telemetry into signals (fps, frameP99, frameClass, per-phase p99); a small dashboard effect reads those signals; `devtools` then inspects that live graph **non-perturbingly** (peek + enumerator walks, never adding an observer) and confirms, via the same `stats()` it monitors, that the profiler allocates no new graph nodes in steady state. This is the externally-runnable proof of the zero-GC contract end-to-end: not just on a microbench, but across the actual published package chain consumers install.

```bash
# One-time setup -- pulls peer deps + the engine version the harness targets:
cd harness/ProfilerTools
bash setup.sh

# Then:
npm test
npm run test:gc

# Or from the root:
npm run test:harness
```

The setup script pins specific package versions via tarball install so the harness can be re-run reproducibly without depending on whatever happens to be in the public registry on the day. Treat the setup as a one-time per-checkout cost.

### Notes

- The hardening suite and the profiler integration do **not** run on `npm test` from the root. They opt in through the `test:hardening` / `test:harness` scripts (and `test:all`, which chains everything).
- The **VersionMatrix gate**, by contrast, is a checkpoint you run by hand (`npm run gate`) -- a regression on any of the seven reference workloads fails the gate; no publish hook runs it. Diagnostic runs (`node diff.mjs`) are opt-in from the harness directory.
- All three subdirectories have their own `package.json` with local scripts, so you can also `cd` in and run them directly (`npm test` in the hardening suite and the profiler integration; `npm run matrix` / `gate` / `diff` / `calibrate` in VersionMatrix) -- the root scripts are just shortcuts.
- The `npm --prefix <dir> test` form used in the root scripts is the cross-platform replacement for `cd && npm test` -- works identically on Linux, macOS, and Windows.

---

## Performance Trade-offs & Topology Scaling

<details>
<summary>Stable vs dynamic topologies; Andrii Volynets' matrix, the 1.1.4 result, the 1.5.0-beta ranking (superseded), and the roadmap.</summary>

`lite-signal` was built with a strict mandate: **absolute zero garbage collection**. By packing the dependency graph into a flat, pre-allocated memory arena, we eliminate the Scavenger GC pauses that plague 120fps Canvas/WebGL loops.

Through **v1.1.2**, that came with a mathematical trade-off: while memory allocation is $O(1)$, the cursor-based retracking degraded to $O(N)$ linear scans under chaotic, high-fan-in, batched read-after-write -- the shape of large DOM-style apps with heavy branch switching. **v1.1.4 closed that gap.** A version-stamped $O(1)$ reconciliation plus a `markEpoch` clean-read short-circuit on the pull replaced the cursor degradation; stable read order is unchanged (still $O(1)$, still zero-alloc).

**Andrii Volynets** (author of the phenomenal [Alien Signals](https://github.com/stackblitz/alien-signals)) generously ran `lite-signal` through his advanced topology matrix on the **v1.1.2** engine. Those numbers -- the *pre-rewrite baseline* -- are below, followed by the 1.1.4 result.

**History (1.5.0-beta, Andrii's host, 15 libraries; superseded -- see the top section):** on the js-reactivity-benchmark of that time (15 libraries, 47 tests) `lite-signal` was 4th of 15 by plain geomean (79.3ms), behind alien-signals (45.2), reflex (48.9) and @reactively (59.9), ahead of Preact Signals (99.8). That ranking is not current; the field, scorer and hosts have changed. Raw log: [`bench/AndriiVolynetsReactiveBench.log`](./bench/AndriiVolynetsReactiveBench.log).

#### 1. Stable Topologies (Fan-in / Fan-out / Broadcast)
In stable environments (game engines, particle systems, visualizers), `lite-signal` is blisteringly fast and maintains a near-zero allocation profile, keeping frame times perfectly flat -- unchanged through 1.1.4.

#### 2. Dynamic Topologies (Web Apps / Layered DAGs) -- closed in 1.1.4
*Andrii's v1.1.2 baseline (his host) -- where the cursor retracking lost:*
| Scenario | alien-signals | reflex | lite-signal (1.1.2) |
| :--- | :--- | :--- | :--- |
| **1000x12 (4 sources, dynamic)** | 184ms | 194ms | 2031ms |
| **1000x5 (25 sources, wide/dense)** | 304ms | 303ms | 1746ms |
| **64x6 (selective dynamic DAG)** | 181ms | 196ms | 559ms |

Current microscope and mirror/sweep numbers, with protocol, band rule and provenance, are in [Benchmarks](#benchmarks) above and [`bench/results-1.6.0/`](bench/results-1.6.0/README.md); the 1.5.0-beta microscope table that stood here is retired.

The 1.6.0 mirror and sweep (lite vs alien-signals and reflex-quant across the 47 shapes; protocols, bands and counts in [Benchmarks](#benchmarks)) show lite ahead of alien-signals outside the band on 3 of 47 rows in each protocol and behind it outside the band on 38 (mirror) and 37 (sweep), weakest on the creation, deep and layered-burst families. Every row carries a `#STAMP`. The retracking is verified correct by `retracking.difftest.mjs` -- 20,000 direct + 10,000 batched writes, 0 disagreements against the **published 1.1.5** reference (re-pinned for v1.2).

**The Takeaway:** as of 1.1.4 you no longer have to choose, and the 1.5.0-beta ranking is history (see the top section for upstream's current table, where 1.6.0 is 8th of 29). `lite-signal` keeps the zero-GC, flat-arena profile for 120fps Canvas/WebGL (gated by the deterministic torture and GC-count tests, not by a timing table). On the 1.6.0 microscope it leads alien-signals outside the band on 4 of 6 scenarios (isolated-per-engine, [Benchmarks](#benchmarks)) and trails it on DEEP CHAIN (172.69 ms vs 87.94 ms), where reflex-quant is also ahead (82.58 ms).

### Roadmap
- **1.1.5** -- additions in service of `lite-devtools` (node identity/traversability on the introspection walkers, for full auto-discovered graph rendering). *Shipped.*
- **1.2.0** -- the **ownership hybrid**: an owner tree so nested effects/computeds auto-dispose with their parent (closes conformance #209 / #210, matching Solid's `createRoot` ergonomics). Plus three additive features built on the same internal split: pre-batch revert (`batch(() => { a.set(99); a.set(10); })` doesn't re-fire), multi-throw `AggregateError`, and scheduler-thunk caching with an ABA gen guard. *Shipped.*
- **1.3.0** -- the **pool minor**: node and link pools become growable and incrementally populated. New `prealloc` config (`"eager"` default | `"lazy"`) chooses up-front vs on-demand construction; `onCapacityExceeded: "grow"` extends pools via chunked refill (runs of up to 1024 links / 256 nodes, ledger doubles) bounded by the 16x link ceiling; `maxFlushPasses` is now a public config. Internally the propagation mark phase moved to an intrusive linked-list stack (a `nextMark` field) -- the only node-shape change. The hot paths and public callable API are byte-identical to 1.2.2; steady-state zero-GC is unchanged. *Shipped.*
- **1.4.0** -- the **observability minor**: `stats()` gains three cumulative lifecycle counters (`totalAllocations`, `totalDisposals`, `poolGrowths`), the surface reserved for it in the 1.2.x/1.3.0 notes. Monotonic over the registry's life, reset by `destroy()`, bumped on the existing acquire/dispose/grow edges -- no hot-path change, no public callable API change. This is what lite-devtools / lite-studio read to chart allocation rate, pool-reuse ratio, and graph churn. Also adds the `harness/VersionMatrix/` regression gate (cold-process, same-host, two baselines) as a `prepublish` step (that hook existed only in 1.4.0-next.0 and was dropped in the 1.4.0 commit, 872fa1b; the gate is run by hand with `npm run gate`); a candidate that regresses `frame.avg` on the four reference workloads (reactive-graph-mix, deep-chain, broadcast-fanout, dynamic-dep-churn) fails that gate. Drop-in over 1.3.0. *Shipped.*
- **1.5.0** -- the **API-surface minor**: two non-callable, allocation-light primitives `signalBox` / `computedBox` land alongside the callable `signal` / `computed` (same `ReactiveNode`, full interop, ~1.7x cheaper construction), and **`createRoot`** lands as the ownership escape hatch the owner tree was designed for (detached scope for lazily spawning long-lived nodes from inside a consumer effect -- the pattern `lite-query` needs). The callable API, hot paths, and `stats()` shape are unchanged; the `24-signalbox` suite (staged since 1.3.0) now runs and passes. VersionMatrix gains an **identical-code guard** (SHA-256 of the engine source per baseline): a re-versioned publish with byte-identical `Signal.js` is marked `SKIP` structurally rather than flagged by noisy median variance. *Shipped (beta).* **1.5.0-beta.2** adds the re-attach companions **`getOwner` / `runWithOwner`** (gen-stamped handles that degrade to rooted execution when the captured owner has been recycled -- the raw-pointer alternative would silently adopt continuations into the recycled slot's new resident, or crash the engine with unbounded cleanup recursion on a corpse handle; both hazards pinned in `test/28-run-with-owner.test.mjs`). Hot paths remain byte-identical to 1.5.0-beta.1 -- verified via sha256 over extracted function bodies (`pullComputed`, `markDownstream`, `executeEffect`, `flushEffects`, `allocateLink`, `severTail`, `createNode`, `runCleanup`, `disposeNode`).
- **Next** -- the pull-mode recursion depth limit (about 2,400 cold-read or 5,000 re-walk chained computeds, measured; see "Deep chain depth") remains the main outstanding architectural item. Watching lite-query's real-world adoption of `createRoot` + `runWithOwner` for what the next escape hatch needs to be.

> Note: the retracking rewrite that closes the dynamic-topology gap shipped in **1.1.4**, not a future release. The earlier roadmap that listed it under "v1.2" is superseded.

</details>

---

## What this is not

- **A virtual DOM, JSX runtime, or rendering library.** It's the substrate. Plug it under whatever rendering layer you like.
- **A general-purpose state container.** No time-travel UI, no devtools UI, no serialization to text. (`snapshot()` / `restore()` and `onGraphMutation` are the hooks to build them on.)
- **A perfect fit for every workload.** On *256-deep computed pipelines* (DEEP CHAIN) `alien-signals` and `reflex-quant` are about 2x faster (DEEP CHAIN microscope, isolated-per-engine, 10 reps: lite 172.69 ms, alien-signals 87.94 ms, reflex-quant 82.58 ms) -- a flatter representation pays off when the propagation path is long rather than wide. (Through 1.1.2 this caveat also covered chaotic, high-fan-in read order; 1.1.4's retracking rewrite changed that path.) On the same microscope lite leads alien-signals outside the band on MUX (fan-in), SELECTIVE DAG, DYNAMIC DAG and BROADCAST (fan-out); reflex-quant is ahead of lite outside the band on SELECTIVE DAG and DYNAMIC DAG (see [Benchmarks](#benchmarks)).
- **A library for the server.** It works in Node, but there's no SSR story. Use it on the client.

---

## Ecosystem

A growing family of zero-GC, ESM-only, sub-2KB packages built on `lite-signal`. All MIT, all by [@zakkster](https://www.npmjs.com/~zakkster).

**State & data**
- [`@zakkster/lite-store`](https://www.npmjs.com/package/@zakkster/lite-store) -- Fine-grained reactivity for objects & arrays via Proxy. Direct mutation; lazy per-key signals (allocated only on first tracked read); proxy identity preserved across reads; cycle-safe disposal walk.
- [`@zakkster/lite-resource`](https://www.npmjs.com/package/@zakkster/lite-resource) -- Async state as a signal. `resource(source, fetcher)` exposes data/error/loading/state with race-safe commits (generation guard), AbortSignal, stale-while-revalidate, and optimistic mutate.
- [`@zakkster/lite-form`](https://www.npmjs.com/package/@zakkster/lite-form) -- Headless reactive forms. One validator per keystroke, hoisted Zod/Yup schema, ~1.5M keystrokes/sec on a 100-field form (8× the hand-written pattern). No DOM, no VDOM, no compiler.
- [`@zakkster/lite-router`](https://www.npmjs.com/package/@zakkster/lite-router) -- Zero-GC sub-2KB SPA router. URL pathname, query params, and route matches as fine-grained signals -- components re-render only when their slice of the URL changes.
- [`@zakkster/lite-persist`](https://www.npmjs.com/package/@zakkster/lite-persist) -- Zero-GC reactive persistence. Debounced, coalesced localStorage/sessionStorage sync with cross-tab mirroring -- a burst of writes becomes one storage write.
- [`@zakkster/lite-channel`](https://www.npmjs.com/package/@zakkster/lite-channel) -- Cross-tab synchronization over BroadcastChannel. Multiplexed per-key sync, last-writer-wins (Lamport clock + tab-id tiebreak), reactive presence (peers, status, leader election as signals).

**Rendering (DOM / Canvas)**
- [`@zakkster/lite-element`](https://www.npmjs.com/package/@zakkster/lite-element) -- Zero-GC reactive Custom Elements, no virtual DOM or templating. Component state survives synchronous reparents (sort, drag-and-drop, `insertBefore`) -- the moves that destroy React, Vue, and Lit components.
- [`@zakkster/lite-virtual`](https://www.npmjs.com/package/@zakkster/lite-virtual) -- Thrash-free list/grid windowing. Integer-gated reactive indices + `Object.is` cutoff means scrolling within a row writes zero bytes to the DOM. ~3.6M sub-row scrolls/sec, bounded pool regardless of count, fixed and variable heights, 2-D grid.
- [`@zakkster/lite-scene`](https://www.npmjs.com/package/@zakkster/lite-scene) -- Reactive retained-mode Canvas2D scene graph. Nodes (group/rect/circle/line/text/image/path) take signals as props; the renderer redraws only what changed. Hit testing, clip groups, pointerEvents, nested transforms.

**Time & scheduling**
- [`@zakkster/lite-raf`](https://www.npmjs.com/package/@zakkster/lite-raf) -- Zero-GC frame-rate scheduling. One `requestAnimationFrame` loop; frameTime/frameDelta/frameCount as signals; `rafEffect()` -- reactive effects that run at most once per frame. Built for canvas/WebGL render loops and games.
- [`@zakkster/lite-time`](https://www.npmjs.com/package/@zakkster/lite-time) -- Reactive, drift-corrected wall-clock cadence. One 1s heartbeat; zero-GC relativeTime/countdown/every; deterministic for tests and SSR. Not a date library -- `Intl` does formatting, you bring the dates.

---

## Browser and runtime support

<details>
<summary>Support matrix (Chrome / Firefox / Safari / Node / Bun / Deno / Workers).</summary>

ES2021 syntax (`??=`), `AggregateError` and the ES2022 error `cause` option + `Object.is` + `Int32 | 0`. Runs anywhere that runs modern JavaScript.

| Target                            | Supported |
| --------------------------------- | --------- |
| Chrome / Edge (last 2 majors)     | yes         |
| Firefox (last 2 majors)           | yes         |
| Safari 14+                        | yes         |
| Node.js 18+                       | yes         |
| Bun                               | yes         |
| Twitch Extensions (1MB / 3s)      | yes         |
| Cloudflare Workers                | yes         |
| Deno                              | yes         |

ESM-only. No CommonJS build -- modern bundlers handle this; legacy consumers can use a wrapper.

</details>

---

## Integration recipes

<details>
<summary>Game HUD (rAF), Twitch config sync, per-tenant sandboxing.</summary>

### Reactive game HUD with requestAnimationFrame

```js
import { signal, effect } from "@zakkster/lite-signal";

const score = signal(0);
const health = signal(100);

let frameRequested = false;
const rafScheduler = (run) => {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame(() => { frameRequested = false; run(); });
};

effect(() => {
  hudCanvas.draw({ score: score(), health: health() });
}, { scheduler: rafScheduler });
```

### Twitch Extension config sync

```js
import { signal, effect, batch } from "@zakkster/lite-signal";

const config = {
  theme:     signal("dark"),
  rgbHue:    signal(180),
  showStats: signal(true)
};

Twitch.ext.configuration.onChanged(() => {
  const cfg = JSON.parse(Twitch.ext.configuration.broadcaster?.content || "{}");
  batch(() => {
    if (cfg.theme)     config.theme.set(cfg.theme);
    if (cfg.rgbHue)    config.rgbHue.set(cfg.rgbHue);
    if (cfg.showStats !== undefined) config.showStats.set(cfg.showStats);
  });
});

effect(() => applyTheme(config.theme(), config.rgbHue()));
effect(() => statsPanel.toggle(config.showStats()));
```

### Per-tenant sandboxing

```js
import { createRegistry } from "@zakkster/lite-signal";

function spawnPlugin(pluginCode) {
  const r = createRegistry({ maxNodes: 256, maxLinks: 1024 });
  try {
    pluginCode(r);  // plugin uses r.signal, r.effect, etc.
  } catch (err) {
    console.error("Plugin failed:", err);
  }
  return () => r.destroy();  // unload invalidates the whole reactive world (no cleanups; r.reset() runs them)
}
```

</details>

---

## Conformance

<details>
<summary>177/178 on the reactive-framework-test-suite; what lite-signal does and doesn't, by intent.</summary>

lite-signal is evaluated against the
[reactive-framework-test-suite](https://github.com/johnsoncodehk/reactive-framework-test-suite),
the most comprehensive behavioral test battery for JavaScript reactive
libraries.

As of **v1.2.0**, the conformance items that were open at v1.1.0 are
**all closed**: batch revert detection (#123 / #132 / #147), throw isolation
in flush (#121), inner-write propagation through computed chains
(#180 / #213) all landed in v1.1.1; the retracking rewrite (1.1.4) is
verified behavior-preserving by `retracking.difftest.mjs` (20,000 direct
+ 10,000 batched writes, 0 disagreements against the prior reference); and
the **owner-tree items #209 / #210** close with the v1.2 ownership hybrid.
The one remaining open item is a deliberate design choice (#179, below).
The last recorded run (2026-11-06, on commit 17ac945) has 177 of 178 passing;
per-test results and the runner adapter live in `/conformance/`.

**177 of 178 tests pass**, placing lite-signal **in the second place of sixteen**
evaluated libraries -- just behind alien-signals (178).

We publish both passing and failing tests, because honesty about behavior is
more useful to library users than a green checkmark.

### What lite-signal does that no other library does

- **`batch()` returns the callback's value.** Every other library evaluated
  returns `void`. `const total = batch(() => ...)` is a lite-signal idiom.
- **Cycle detection** in effects that re-trigger each other: lite-signal
  throws after `maxFlushPasses` passes, so the bug surfaces at development
  time. (One effect that writes its own dependency is absorbed, no throw;
  preact, reatom and svelte report that case as a cycle, conformance #62.)
- **`Object.is` equality** throughout, including NaN -- matches Vue,
  Angular, Reatom, the TC39 polyfill, and tansu. The `===` camp returns
  incorrect results on NaN flows.
- **Single-pass propagation** through computed chains on inner writes --
  matches alien-signals and Vue.
- **Auto-unsubscribe** on first-run effect throws -- matches preact, reatom,
  solid. Half the field leaks the subscription.
- **Observer-lifecycle introspection** (`hasObservers` / `observeObservers`,
  1.1.4): the 0->1 and 1->0 observer transitions are first-class, zero-cost-when-
  unused hooks -- the basis for auto-pausing a clock or RAF loop only while a
  derived value is watched. Few signal libraries expose this.

### What lite-signal does NOT do yet

The remaining open items, by intent.

**Design choices we will not change** (1 test):

- **Inner writes inside computeds** (#179): writing to a signal from inside
  a computed is a side effect, not a derivation. Use an `effect` instead.
  Most of the field also fails this test.

**Closed in v1.2** (2 tests, previously "Landing in v1.2"):

- **Solid-style cascading disposal of nested effects** (#209, #210):
  v1.2 introduces an internal owner tree. An effect or computed that creates
  nested effects/computeds (observers) owns them; when the owner re-runs or
  is disposed, those children cascade-dispose before the new run. Plain
  signals are deliberately NOT owner-adopted (lazy-allocation wrappers like
  `lite-store` allocate a key's signal inside its reading computed and need
  it to survive re-runs). Closes #209 / #210 against the upstream suite.

Per-test results, the runner adapter, and reproductions live in
`/conformance/`.

</details>

---

## FAQ

<details>
<summary>Microtasks, dual capacities, Object.is, destroy(), framework integration, dep-order stability.</summary>

**Why no microtask scheduler?**
Microtask schedulers solve a real problem (deduplicating multiple `set()`s into one effect run) but introduce a worse one: causal opacity. When `signal.set(x)` returns, you don't know whether your effect has run yet. `lite-signal` chooses synchronous flush + explicit `batch()` for the same deduplication outcome with predictable timing.

**Why both `nodes` and `links` capacities?**
A 1000-signal graph might have anywhere from 1000 to 1,000,000 edges depending on cross-dependencies. Tying them together would waste memory or under-provision. Separate caps let you size for your actual topology.

**Why `Object.is` and not `===`?**
Two reasons: `NaN !== NaN` would cause a `set(NaN)` followed by `set(NaN)` to re-fire effects (almost never what you want); and `-0 === +0` would silently merge signed zeros, which is a footgun in physics/animation code where the sign carries information.

**Will `destroy()` interrupt in-flight effects?**
No -- since 1.6.0 it cannot be called in flight. `destroy()` and `reset()` throw `[lite-signal] destroy|reset: graph not settled (<reason>)` before touching any state while a flush, dispose or reset, batch, computed / effect body or `onGraphMutation` listener is in flight. Called when settled, `destroy()` bumps every node's generation, so a scheduled run (via `scheduler` option) queued earlier becomes a no-op because its captured generation no longer matches.

**How do I integrate with React/Vue/Svelte?**
`signal.subscribe(callback)` is the integration surface. For React, wire it into `useSyncExternalStore`. For Vue, expose `signal()` as a getter. For Svelte, return `{ subscribe }` matching the store contract.

**Can I read a computed without subscribing?**
Yes -- `computed.peek()` triggers re-evaluation if needed but doesn't add a dependency edge. `untrack(() => c())` is equivalent but slightly more expensive (it saves and nulls the current observer for the call and restores it in a `finally`).

**What happens if I `set()` from inside an effect's cleanup?**
The cleanup runs *before* the next computeFn body, so the set's notification arrives normally and propagates after the current flush pass. No special-case behavior -- the queue handles it. On a disposal (1.6.1) the write queues and the effects it reaches run once after the node is gone; the disposed effect itself does not run again. Since 1.6.2 the disposed node's body cannot run again during its disposal ([Effect](#effect)).

**Is the dep order stable across re-runs?**
Yes, if your computeFn reads its deps in the same order each invocation. The `currentDep` cursor walks the existing dep list and tries to match; matches reuse the existing link (zero alloc), mismatches insert/remove. Stable order = stable performance.

</details>

---

## npm scripts

```bash
npm test          # behavior suite
npm run test:gc   # whole test/*.test.mjs suite under --expose-gc
npm run bench     # microscope, one process with every engine (smoke; published captures: bench/results-1.6.0/)
npm run torture          # full torture suite, all 25 scenarios (24 semantic + 1 opt-in soak)
npm run torture:semantic # correctness scenarios only, ~10s
npm run torture:soak     # opt-in wraparound soak (0 passed, 1 skipped by default)
node --expose-gc bench/benchmarkReactive.mjs  # DEPRECATED pre-v3 reactivity suite (same as npm run bench-reactive)
npm run harness:field   # verify + cold-child A/B bench (fieldkit)
npm run harness:all     # field + dispose + churn probes, in sequence
npm run gate            # cold-process version-matrix regression gate (run by hand; no publish hook)
npm run verify    # npm test, then npm run bench (not test:gc; not a publish hook)
```

---

## License

MIT (c) Zahary Shinikchiev

---

> Part of the **@zakkster** zero-GC stack: [`lite-ecs`](https://www.npmjs.com/package/@zakkster/lite-ecs) * [`lite-ease`](https://www.npmjs.com/package/@zakkster/lite-ease) * [`lite-pointer-tracker`](https://www.npmjs.com/package/@zakkster/lite-pointer-tracker) * [`lite-bmfont`](https://www.npmjs.com/package/@zakkster/lite-bmfont) * [`lite-color`](https://www.npmjs.com/package/@zakkster/lite-color)