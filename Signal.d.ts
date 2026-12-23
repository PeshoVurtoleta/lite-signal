/**
 * @zakkster/lite-signal -- zero-GC reactive graph.
 *
 * Public type surface for the JavaScript implementation in `Signal.js`.
 */

// --- Options ------------------------------------------------------------------

/** Equality predicate. Returning `true` halts propagation. */
export type EqualsFn<T> = (a: T, b: T) => boolean;

/** Options accepted by {@link signal}. */
export interface SignalOptions<T> {
    /** Custom equality predicate. Default: `Object.is`. */
    equals?: EqualsFn<T>;
}

/** Options accepted by {@link computed}. */
export interface ComputedOptions<T> {
    /** Custom equality predicate. Default: `Object.is`. */
    equals?: EqualsFn<T>;
}

/**
 * Scheduler trampoline. The implementation must call the supplied `run` callback
 * at most once. `requestAnimationFrame`, `queueMicrotask`, and `setTimeout`
 * shapes are all compatible (wrap them if their signature differs).
 */
export type EffectScheduler = (run: () => void) => void;

/** Options accepted by {@link effect}. */
export interface EffectOptions {
    /** Optional scheduler. If supplied, the effect's first run and every
     *  subsequent re-run is deferred through this trampoline. A throw from a flush entry (the dependency pre-walk, the scheduler or the body) no longer leaves the effect marked queued: the next change schedules it again (1.6.0). One error is rethrown as-is; two or more become an `AggregateError` ("Effects threw during flush").
     *  KNOWN residuals, pinned in test/119: a deferred scheduler's thunk run outside a flush whose pre-walk throws, and a stale-read re-queue whose scheduler throws, stay stranded; a synchronous scheduler that runs the thunk, writes a dependency and then throws, and a dispose recycled into a queued effect followed by a throw, each lose one run until the next change; a deferred scheduler that stores the thunk and then throws gets a second call in the same pending period (the effect still runs once). */
    scheduler?: EffectScheduler;
}

/** Idempotent dispose handle returned by {@link effect} and `.subscribe()`. */
export type Dispose = () => void;

/**
 * Anything that can be passed to {@link Registry.dispose}: a {@link Signal},
 * a {@link Computed}, or an effect's {@link Dispose} function. Passing an
 * unrelated value is a safe no-op.
 */
export type Disposable<T = unknown> = Signal<T> | Computed<T> | SignalBox<T> | ComputedBox<T> | Dispose;

// --- Reactive primitive shapes ------------------------------------------------

/** Reactive source of truth. */
export interface Signal<T> {
    /** Read the current value, tracking the read if inside an effect or computed. */
    (): T;
    /** Read the value WITHOUT tracking. */
    peek(): T;
    /** Overwrite the value. No-op if equal under the signal's equality predicate. */
    set(value: T): void;
    /** Functional update: `set(fn(currentValue))`. Reads the current value without tracking.
     *  On a stale handle (disposed or recycled) returns without calling fn (1.6.0). */
    update(fn: (current: T) => T): void;
    /** Subscribe to value changes. Fires immediately with the current value. */
    subscribe(fn: (value: T) => void): Dispose;
}

/** Lazy memoised derivation. */
export interface Computed<T> {
    /** Resolve the value, tracking the read if inside an effect or computed. */
    (): T;
    /** Resolve the value WITHOUT tracking. */
    peek(): T;
    /** Subscribe to value changes. Fires immediately with the current value. */
    subscribe(fn: (value: T) => void): Dispose;
}

/**
 * Allocation-light, non-callable signal (1.5.0). A plain object on a shared
 * prototype rather than a callable function -- cheaper to construct than
 * {@link Signal} (no closure allocation), with an identical zero-GC read/write
 * path. Interoperates freely with callable handles in the same graph.
 */
export interface SignalBox<T> {
    /** Read the current value, tracking the read if inside an effect or computed. */
    get(): T;
    /** Overwrite the value. No-op if equal under the box's equality predicate. */
    set(value: T): void;
    /** Read the value WITHOUT tracking. */
    peek(): T;
    /** Functional update: `set(fn(currentValue))`. Reads the current value without tracking.
     *  On a stale handle (disposed or recycled) returns without calling fn. */
    update(fn: (current: T) => T): void;
    /** Subscribe to value changes. Fires immediately with the current value; the callback runs untracked. */
    subscribe(fn: (value: T) => void): Dispose;
}

/**
 * Allocation-light, non-callable computed (1.5.0). The derived counterpart to
 * {@link SignalBox}: `{ get, peek, subscribe }`, no `set` / `update`.
 */
export interface ComputedBox<T> {
    /** Resolve the value, tracking the read if inside an effect or computed. */
    get(): T;
    /** Resolve the value WITHOUT tracking. */
    peek(): T;
    /** Subscribe to value changes. Fires immediately with the current value; the callback runs untracked. */
    subscribe(fn: (value: T) => void): Dispose;
}

// --- Diagnostics --------------------------------------------------------------

export interface RegistryStats {
    /** Number of signals currently alive (decrements on dispose). */
    signals: number;
    /** Number of computeds currently alive (decrements on dispose). */
    computeds: number;
    /** Number of effects currently alive (decrements on dispose). */
    effects: number;
    /** Number of dependency links currently in use. */
    activeLinks: number;
    /** Dependency links available in the pool (ledger-based: `linkPoolCapacity - activeLinks`). */
    pooledLinks: number;
    /** Link-pool capacity ledger. Doubles under the `"grow"` policy; under `"lazy"`
     *  prealloc it may exceed the count of physically constructed links. */
    linkPoolCapacity: number;
    /** Node-pool capacity ledger. Doubles under the `"grow"` policy; under `"lazy"`
     *  prealloc it may exceed the count of physically constructed nodes. */
    nodePoolCapacity: number;
    /** TRUE node-pool population: the number of `ReactiveNode`s physically constructed
     *  (`nodePool.length`), distinct from the `nodePoolCapacity` ledger. Under
     *  `prealloc:"lazy"` (or a silently-flipped `prealloc` typo) this stays 0 until
     *  first demand while capacity reads the ledger -- so a mis-set `prealloc` is
     *  observable here rather than telemetry-blind. Added in the 1.4.5 backport. */
    nodePoolPopulation: number;
    /** TRUE link-pool population: the number of `ReactiveLink`s physically constructed
     *  (`linkPool.length`), distinct from the `linkPoolCapacity` ledger. Added in the
     *  1.4.5 backport. */
    linkPoolPopulation: number;
    /** Number of nodes currently allocated (signals + computeds + alive effects). */
    activeNodes: number;
    /**
     * Cumulative count of every node acquired over the registry's life -- whether
     * popped from the free list or freshly constructed during a pool-growth chunk.
     * Monotonic; zeroed only by {@link Registry.destroy} ({@link Registry.reset} keeps it).
     * The true total ever handed out, not the live count (`activeNodes` is the live gauge). Added in 1.4.0.
     */
    totalAllocations: number;
    /**
     * Cumulative count of every node returned to the pool by a disposal. Monotonic;
     * zeroed only by {@link Registry.destroy}; {@link Registry.reset} grows it by the nodes
     * it disposes. In a quiescent registry
     * `totalAllocations - totalDisposals === activeNodes`. Added in 1.4.0.
     */
    totalDisposals: number;
    /**
     * Cumulative count of pool-growth chunks -- incremented whenever a node *or* link
     * refill pushes capacity past its current ledger. Nonzero after warm-up means the
     * initial pool was undersized and grew at runtime; an eager pool sized for its
     * workload keeps this at 0. Zeroed only by {@link Registry.destroy}
     * ({@link Registry.reset} keeps it). Added in 1.4.0.
     */
    poolGrowths: number;
}

// --- Snapshot / restore (1.6.0) ----------------------------------------------

/** The form a snapshotted node is restored as. Boxes (`signalBox`/`computedBox`)
 *  are recorded distinctly from their callable counterparts so restore rebuilds
 *  the right handle shape; effects have no box form. */
export type SnapshotNodeKind =
    | "signal"
    | "computed"
    | "effect"
    | "signalBox"
    | "computedBox";

/** One serialized node in a {@link Snapshot}. Identity is the stable, in-process
 *  monotonic `node.id`; `ownerId` and `deps` reference other nodes by that id.
 *  Compute bodies, equality predicates, and schedulers are NOT captured
 *  (compute bodies are re-supplied on {@link Registry.restore} via `fnsById`;
 *  equality predicates and schedulers are not -- a restored node uses
 *  `Object.is` and runs synchronously). `value` is held
 *  by reference (in-process time-travel; no structured-clone constraint). */
export interface SnapshotNode {
    /** Stable per-allocation node id (the in-process key). */
    id: number;
    /** signal / computed / effect / signalBox / computedBox. */
    kind: SnapshotNodeKind;
    /** Raw flag bitmask at capture time. */
    flags: number;
    /** The node's value at capture (by reference). A computed holding an undelivered cleanup error (S1, see {@link Registry.onCleanup}) carries an internal `UndeliveredCleanupError` wrapper here, not the error; restoring it into a registry from another copy of the module throws that wrapper on each read until its next dependency change. */
    value: unknown;
    /** The node's version counter at capture. */
    version: number;
    /** The registry clock value at this node's last evaluation (int32; 0 = never evaluated). Required:
     *  restore() refuses a missing or non-int32 value, a signal with a non-0 value, an effect with 0, and a
     *  computed whose 0-ness differs from its `version`'s. Copied back exactly (negative values after an int32
     *  wrap are legal). */
    evalVersion: number;
    /** The registry clock value at the last mark that reached this node (int32; 0 for a signal). Required:
     *  restore() refuses a missing or non-int32 value or a signal with a non-0 value; `clean` must agree with
     *  it (`clean` iff `evalVersion !== 0` and `markEpoch` is not modularly ahead of `evalVersion`). Copied back exactly. */
    markEpoch: number;
    /** Whether this node's cache was CLEAN and evaluated at capture -- i.e. the
     *  computed actually ran and no mark has landed in its cone since (the same
     *  freshness test pullComputed's clean short-circuit trusts). For a computed,
     *  restore trusts the cached value only when `true`; a `false`
     *  computed is wired to its recorded deps and is not a cache hit: a dirty one is
     *  seeded with its recorded value, version, error bit, evalVersion and markEpoch and
     *  is pulled exactly as live does (the body runs only if a dep moved past its
     *  evalVersion); a never-evaluated one (version 0) is not seeded and runs its body
     *  on its first read. Meaningless (always `false`) for a plain signal. */
    clean: boolean;
    /** Owner node's id, or `null` for a top-level node. */
    ownerId: number | null;
    /** Position in the owner's child list (0 = newest child, the one `forEachOwned`
     *  visits first); `-1` exactly when `ownerId` is `null`. Required: restore()
     *  refuses a record without it, a non-integer, a value < -1, `-1` on an owned
     *  record, a non-`-1` on an unowned one, and any owner whose children's
     *  `ownerPos` values are not a permutation of 0..n-1. restore() re-creates each
     *  owner's children in this order.
     *  Cleanup callbacks are not captured; a restored node registers them when it
     *  next runs. */
    ownerPos: number;
    /** Ids of this node's dependency sources, in dep-list order. */
    deps: number[];
    /** Parallel to `deps`: `subPos[j]` is dep link j's position in its source's
     *  subscriber list (int >= 0; `[]` for a signal). Required: restore() refuses a
     *  missing / non-array `subPos`, a length != `deps.length`, an element that is not
     *  an int >= 0, and any source whose subscribers' positions are not a permutation
     *  of 0..n-1 (out of range or duplicate). restore() places every subscriber link
     *  at its recorded position, so each source's subscriber order round-trips. */
    subPos: number[];
}

/** A plain, in-process serialization of a reactive graph produced by
 *  {@link Registry.snapshot}. Feed it back to {@link Registry.restore} to
 *  rebuild the graph into a fresh registry. */
export interface Snapshot {
    /** Format version. Currently `1`. */
    v: 1;
    /** The source registry's version clock at capture (int32, never 0). Required; restore() sets the
     *  fresh registry's clock to it exactly. */
    gv: number;
    /** The source registry's next node id at capture (a 32-bit integer). Required; any int32 (live's counter
     *  wraps, so it may sit at or below a restored id); restore() continues ids from it exactly. */
    nextId: number;
    /** Every live node in the source registry at capture time. */
    nodes: SnapshotNode[];
}

/** Options for {@link Registry.restore}. */
export interface RestoreOptions {
    /** Compute bodies keyed by the snapshot node id, re-supplied for every
     *  restored computed / effect (functions do not serialize). A missing entry
     *  for any computed/effect FAILS CLOSED with a `[lite-signal] restore:
     *  missing fn for id <id> (<kind>)` error. */
    fnsById?: { [id: number]: (...args: any[]) => any };
    /** Optional out-parameter: if provided, restore fills it with
     *  `{ [id]: handle }` for every rebuilt node (callable handles for
     *  signals/computeds, box objects for boxes, the dispose fn for effects).
     *  The intended way to wire `fnsById` bodies to the rebuilt graph -- they
     *  close over this same object and are only invoked after restore has
     *  populated it. */
    handles?: { [id: number]: unknown };
    /** Optional registry-config override for the fresh registry restore builds.
     *  When omitted, restore sizes `maxNodes` / `maxLinks` from the snapshot
     *  (node count + total dep edges, with headroom) so a graph larger than the
     *  default 1024-node capacity restores without a `CapacityError`. Supply
     *  this to pin `prealloc`, `onCapacityExceeded`, or an explicit capacity.
     *  Supplying it turns the snapshot sizing off (used as given; a graph over 1024
     *  nodes needs its own maxNodes / maxLinks or onCapacityExceeded: "grow"). */
    config?: RegistryConfig;
}

// --- Observer-lifecycle introspection (1.1.4) ---------------------------------

/** Whether a described node is a signal, a computed, or an effect. */
export type NodeKind = "signal" | "computed" | "effect";

/** Non-perturbing snapshot of a graph neighbour yielded by the `forEach*` walkers. */
export interface NodeDescriptor {
    /** Stable per-allocation node id (1.1.5+). Dedupe key for graph traversal, and the
     *  re-walk handle: a descriptor may be passed back into forEachObserver/forEachSource. */
    id: number;
    kind: NodeKind;
    /** The node's current value (a signal's stored value; a computed's last value or its cached error, an undelivered cleanup error shown as the error itself; an effect's is always `undefined`: the body's return is discarded). */
    value: unknown;
}

/** Transition callbacks for {@link Registry.observeObservers}. */
export interface ObserveObserversHooks {
    /** Fired on the 0->1 observer transition (after registration). */
    onConnect?: () => void;
    /** Fired on the 1->0 observer transition. */
    onDisconnect?: () => void;
}

/**
 * Stops an {@link Registry.observeObservers} subscription. Idempotent. A no-op once the observed node is
 * disposed (disposing the handle, or `destroy()`, already drops its hooks).
 */
export type Unobserve = () => void;

/** Anything carrying a node identity that the introspection surface can read. */
export type ReactiveHandle = Signal<any> | Computed<any> | SignalBox<any> | ComputedBox<any> | Dispose | NodeDescriptor;

// --- Graph-mutation hook (1.2.1) ----------------------------------------------

/**
 * Opcode passed as the first argument to a {@link GraphMutationListener}.
 *
 *  - `1` node create.    `(intA, intB) = (node.id, node.flags)`. Nodes made by
 *                        `signalBox` / `computedBox` carry bit 7 (`128`, FLAG_BOX) in
 *                        `flags`, e.g. `160` / `129` (1.6.0); the same holds for op `2`.
 *  - `2` node dispose.   `(intA, intB) = (node.id, node.flags)` -- fires for every node
 *                        disposed, including cascaded owner-tree children. `flags` can
 *                        carry bit 6 (`1 << 6`, the internal stale-read mark, 1.6.0) when
 *                        a node that a write flagged mid-run is disposed before the flag
 *                        clears (still mid-run, or after that run threw);
 *                        op `1` never carries it. Box nodes carry `128` (see op `1`).
 *  - `3` link add.       `(intA, intB) = (source.id, target.id)` -- since 1.6.0 emitted only
 *                        for an edge that still exists when it fires (an `onConnect` hook
 *                        that removed the new edge, by disposing either endpoint,
 *                        suppresses it). Also emitted when an `onConnect` hook throws
 *                        without disposing either endpoint (the edge stays live): after
 *                        the hook and before its error propagates. Op `2` (node disposed)
 *                        implies the node's subscriber edges are gone; no per-edge op `4`
 *                        is emitted for them (bench/soak/mirror.mjs rule I3).
 *  - `4` link remove.    `(intA, intB) = (source.id, target.id)`. Fires after the edge is
 *                        unlinked and its link is back in the pool (1.6.0): inside the listener
 *                        the edge is gone (`hasObservers(source)` is false for the last edge;
 *                        `stats().activeLinks` is already decremented).
 *  - `5` recompute.      `(intA, intB) = (node.id, 0)` -- fires just before an effect
 *                        re-run or a computed re-eval.
 */
export type GraphMutationOpcode = 1 | 2 | 3 | 4 | 5;

/**
 * Listener registered with {@link Registry.onGraphMutation}. Called synchronously
 * inside each mutation point with three integers -- no objects allocated.
 *
 * **Contract: observe only.** Listeners MUST NOT throw and MUST NOT mutate the
 * graph from inside the callback. Either can corrupt the engine's state unless an outcome is stated. Wrap any
 * downstream work in a microtask if it could touch the registry.
 *
 * A listener that throws on opcode 5 (recompute) throws before the
 * body runs; the run is abandoned with its dependency links kept, the listener's error
 * surfaces to the caller, the write that triggered the run is absorbed, and the node
 * recovers on the next write to a source it still links (1.6.0).
 *
 * Opcode 1 fires as the last step of a node's creation (an effect's: before its first run); `stats()` and
 * `describe()` already count / show the node (1.6.2). A listener that disposes the node makes the constructor
 * return a dead handle, and an effect's body never runs. A listener that throws on opcode 1 leaves the node
 * alive (an effect that never ran); `reset()` removes it. A listener that disposes the effect about to run on
 * opcode 5 skips its body: `set()` returns and other effects run (1.6.2).
 *
 * A listener that throws on opcode 4 (link remove) leaves no half-freed link (1.6.0): the edge is
 * already gone and pooled. The source's 1->0 `observeObservers` `onDisconnect` is still delivered
 * before the error surfaces; a throwing `onDisconnect` replaces the listener's error. A throwing op 2 or op 4
 * listener no longer cuts a disposal (1.6.2): all edges are unlinked, the node is gone and the errors are
 * collected (README 'dispose').
 */
export type GraphMutationListener = (opcode: GraphMutationOpcode, intA: number, intB: number) => void;

/**
 * Idempotent unsubscriber returned by {@link Registry.onGraphMutation}. Unsubscribes in any order (1.6.0+); the
 * newest still-live listener is active, a removed listener never fires again, and a held unsubscriber, once
 * called, does not retain its listener.
 */
export type GraphMutationUnsubscribe = () => void;

// --- Errors -------------------------------------------------------------------

/** Thrown when a pool ceiling is hit. */
export class CapacityError extends Error {
    readonly name: "CapacityError";
    readonly kind: "nodes" | "links";
    readonly capacity: number;
    constructor(kind: "nodes" | "links", capacity: number);
}

// --- Registry -----------------------------------------------------------------

export interface RegistryConfig {
    /** Initial node-pool capacity (a ledger under `prealloc: "lazy"`). Default: 1024. */
    maxNodes?: number;
    /** Initial link-pool capacity (a ledger under `prealloc: "lazy"`). Default: `maxNodes * 4`. */
    maxLinks?: number;
    /**
     * Pool population strategy. Default: `"eager"`.
     *  - `"eager"`: construct the full `maxNodes` / `maxLinks` pools up front.
     *    Deterministic latency -- zero allocation inside any subsequent hot path
     *    (the contract for render loops, game ticks, and extension frame budgets),
     *    at the cost of a larger resident heap that every major GC traces.
     *  - `"lazy"`: treat `maxNodes` / `maxLinks` as capacity ledgers and construct
     *    nodes/links on first demand, recycling through the free lists thereafter.
     *    Smaller heap, faster cold start, lighter GC marking; identical zero-GC
     *    steady state after warm-up. Prefer for footprint-sensitive or short-lived
     *    registries.
     */
    prealloc?: "eager" | "lazy";
    /**
     * Behaviour when a pool is exhausted. Default: `"throw"`.
     *  - `"throw"`: throw {@link CapacityError} immediately when the pool is full.
     *  - `"grow"`: extend the pool on demand. Growth is chunked and incremental
     *    (contiguous runs of up to 1024 links / 256 nodes per free-list miss),
     *    not a single doubling burst, so any one growth pause stays bounded. The
     *    capacity ledger still doubles, keeping {@link RegistryStats} semantics
     *    unchanged. Link growth is bounded by a hard ceiling of `maxLinks * 16`.
     */
    onCapacityExceeded?: "throw" | "grow";
    /** Max effect-queue drain passes before a flush-cycle `Error` (message prefixed `"CycleError:"`) is thrown. Default: 100. */
    maxFlushPasses?: number;
}

/** Isolated reactive graph. Created by {@link createRegistry}. */
export interface Registry {
    signal<T>(initial: T, opts?: SignalOptions<T>): Signal<T>;
    computed<T>(fn: () => T, opts?: ComputedOptions<T>): Computed<T>;
    /** Create and run an effect. Run order (owner first, 1.6.1, LEDGER #93) and its limits: see {@link effect}.
     *  Writes made during a disposal of an effect: see {@link Registry.dispose}. */
    effect(fn: () => void, opts?: EffectOptions): Dispose;
    /** Allocation-light, non-callable signal (1.5.0). See {@link SignalBox}. */
    signalBox<T>(initial: T, opts?: SignalOptions<T>): SignalBox<T>;
    /** Allocation-light, non-callable computed (1.5.0). See {@link ComputedBox}. */
    computedBox<T>(fn: () => T, opts?: ComputedOptions<T>): ComputedBox<T>;
    /**
     * Run `fn` in a detached ownership scope (1.5.0). Effects/computeds created
     * directly in `fn` are NOT adopted by the enclosing owner, so they survive
     * the enclosing effect's re-runs and disposal -- the caller owns their
     * lifecycle (`fn` typically returns a disposer or the created handle). Both
     * ownership and tracking are detached for the duration of `fn`; inner
     * effect/computed bodies still establish their own scopes. The ownership
     * escape hatch for lazily spawning a long-lived node from inside a consumer
     * effect (e.g. a query watcher). Returns whatever `fn` returns.
     */
    createRoot<T>(fn: () => T): T;
    /**
     * Run `fn(dispose)` ONCE in a detached, untracked, ADOPTING scope and return what `fn` returns.
     * Effects and computeds created while `fn` runs are owned by the scope and are disposed (inside-out,
     * cleanups included) by one call to `dispose`; onCleanup inside `fn` registers on the scope.
     * Plain signals / signalBoxes are never adopted (the creator disposes them). The scope is a ROOT:
     * created inside an effect, a computed, runWithOwner or another scope's `fn`, it survives that
     * owner's re-run and disposal (the keyed-list reconciler property). Reads in `fn`'s own body are
     * untracked and the scope never re-runs; put reactive reads in inner effect / computed bodies.
     * If `fn` throws, everything it created is disposed and the error is rethrown unchanged, unless a
     * cleanup throws during that disposal: then the cleanup's error propagates instead, but the scope
     * is gone and its other cleanups ran (1.6.2; before, the scope's owner stayed live).
     * If `fn` makes the disposer non-extensible (Object.freeze / seal / preventExtensions), or stamping
     * it otherwise throws, createScope disposes the scope (its cleanups run) and rethrows that same
     * error; `fn`'s value is not returned. Same exception: a cleanup that throws during that disposal
     * propagates instead; the scope is gone (1.6.2).
     * The scope is backed by one effect node: it counts as one effect in stats(), snapshot() records
     * it as kind "effect" with no deps, and restore() needs a fnsById body for it like any effect.
     * `dispose` is idempotent, gen-guarded (a stale call never touches a recycled slot) and, once
     * createScope has returned, resolves to the scope's node under describe / nodeId / ownerOf /
     * forEachOwned and dispose(api).
     * A `dispose` call made while `fn` is still running is recorded and honoured right after `fn`
     * returns, before createScope returns: the scope and everything `fn` created are disposed, their
     * cleanups run, and `fn`'s value is still returned (a requested disposal is never dropped; a
     * cleanup that throws during it propagates from createScope instead; a disposer made
     * non-extensible throws as above).
     * A non-function `fn` throws a TypeError ("[lite-signal] createScope: fn must be a function")
     * before anything is allocated (stats() unchanged).
     * The scope is always a root, also inside another scope's `fn` and inside runWithOwner: an inner
     * scope is disposed only by its own disposer, never by the enclosing scope's.
     * @throws {TypeError} when `fn` is not a function.
     */
    createScope<T>(fn: (dispose: () => void) => T): T;
    /**
     * Return the currently-active owner as an opaque, gen-stamped handle
     * (`undefined` if called outside any effect/computed body). Companion to
     * {@link runWithOwner}: capture the current lifecycle scope now, restore
     * it later (typically across an async boundary). Introduced in 1.5.0-beta.2.
     *
     * The handle is a plain descriptor object (same shape as {@link describe}
     * returns) stamped with an internal generation counter. It is safe to
     * hold across async boundaries: if the captured owner is disposed and
     * its pool slot is subsequently recycled by an unrelated effect/computed,
     * the generation counter no longer matches and {@link runWithOwner}
     * treats the handle as stale (degrades to rooted execution). This is the
     * ABA guard already used by `describe` / `nodeId` / `forEachOwned`.
     *
     * The handle does NOT keep the owner alive -- it is a snapshot, not a
     * reference. Node lifetime is controlled by the owner tree, not by
     * outstanding handles.
     *
     * Returns `undefined` once the current owner has been disposed (1.6.0), even
     * while its body is still on the stack.
     */
    getOwner(): Owner;
    /**
     * Run `fn` with `ownerHandle` as the current lifecycle owner. Effects
     * or computeds created directly in `fn` are adopted by that owner and
     * cascade-dispose when the owner re-runs or is disposed. Introduced in
     * 1.5.0-beta.2.
     *
     * Degradation semantics for handles that cannot be re-attached:
     * - `null` / `undefined` -> rooted execution (createRoot semantics for
     *   ownership; created children survive, caller disposes them).
     * - stale handle (owner disposed, slot recycled) -> rooted execution.
     *   Never adopts into the unrelated new resident of the recycled slot;
     *   never adopts into a corpse (a disposed owner whose slot is not yet
     *   recycled).
     * - handle for a live signal (not an effect/computed) -> rooted
     *   execution (signals cannot own).
     *
     * Nulls the tracking observer for the duration of `fn` (the same pairing
     * as {@link createRoot}): reads directly inside `fn` do NOT link into any
     * enclosing observer. Inner effect/computed bodies still establish their
     * own owner + observer scopes.
     *
     * Pins the owner for the duration of `fn` (1.6.0): `fn` runs as an open
     * scope with a valid owner. If that owner is disposed while the scope is open, its
     * pool slot is released when the last scope owning it closes (other owners' open
     * scopes do not hold it), so it cannot be recycled under `fn`. A node disposed while
     * it is running is released at its own frame / cleanup-arm exit (F-b224-1). Cost: under
     * `onCapacityExceeded: 'throw'` an exactly-full node pool whose only free slot is
     * a pinned owner throws `CapacityError` on the next node allocation until that
     * owner's last owning scope closes. A scope
     * with no valid owner (`undefined`, forged, signal or disposed handle) pushes
     * nothing and does not block release.
     *
     * If `ownerHandle` is being disposed (from a cleanup, an onDisconnect callback or an op 4 listener),
     * an effect or computed created in `fn` is disposed with it (1.6.2; before, it outlived the owner,
     * unless it was created while a child was being disposed).
     * getOwner() directly inside a cleanup is undefined: take the owner in the body.
     *
     * Returns whatever `fn` returns.
     */
    runWithOwner<T>(ownerHandle: Owner, fn: () => T): T;
    /**
     * Universal disposal for anything created by this registry: signals,
     * computeds, boxes, or effect dispose handles. A foreign signal, computed or
     * box (another registry's) is a silent no-op (each registry owns its own
     * private node-identity Symbol). A function handle -- an effect handle or a
     * createScope disposer from another registry -- is invoked and disposes its
     * own node in its own registry.
     * Passing an unrelated value is also a safe no-op.
     *
     * Disposal runs as a batch (1.6.1, LEDGER #132): a disposal that starts outside batch() and outside a
     * running flush (this call, an effect handle, or an owner's re-run disposing the children it created)
     * queues the writes its cleanups and its observeObservers / onGraphMutation listeners make, and the
     * effects they reach run once after the disposed nodes are gone; a disposed node's body is not run
     * again by those writes.
     * An error thrown by that closing flush replaces one in flight, as in batch(). The owner's own
     * onCleanup on a re-run is not covered. Details and limits: README 'dispose'.
     *
     * A disposal runs to its end whatever its cleanups and listeners throw (1.6.2): no node of the tree
     * stays alive, and a handle works once (a second call is a no-op). A node is dead from the moment its
     * disposal starts: in its cleanups, its handle and peek() give undefined and set() does nothing, and its
     * body cannot run again. An effect or computed created with runWithOwner(owner, ...) while `owner` is
     * being disposed is disposed with it. A watch() / when() whose stop threw has disposed its effect.
     * EXCEPTION: a stack overflow inside the walk itself stops it; the next top-level dispose() in this
     * registry, dispose() of the same handle, or reset() finishes it (until then snapshot() refuses).
     * A top-level reset() also finishes a node that such an overflow left on no list (1.6.3, LEDGER #171).
     * An overflow before the walk starts disposes nothing: call dispose(handle) again.
     *
     * @throws The error itself when exactly one cleanup or listener threw; one `AggregateError` with
     *   message `dispose: cleanups or listeners threw` and `errors` in throw order when several did (1.6.2).
     * @throws Error with a message that starts with `CycleError: dispose did not settle` (1.6.2) when a
     *   cleanup or listener keeps creating nodes that are disposed in the same disposal, after about
     *   500000 new nodes (all disposals in one batch() or one flush count together, unless an accepted
     *   write, a batch, a disposal or a reset() of another registry between them starts a new count). Nothing of the
     *   disposed tree stays live. Limits: README 'dispose'.
     */
    dispose(api: Disposable): void;
    /**
     * Pre-batch revert: setting a signal back to its pre-batch value (under its
     * equals) inside a batch restores the old version and fires nothing ONLY IF no
     * subscriber of that signal is running at the set back and none was re-evaluated
     * since the signal's first write in the batch (checked at the set back, 1.6.0);
     * otherwise the set back is a normal write. A body that ran in the batch but does
     * not read the signal does not block its revert. The check compares int32-wrapped
     * version distances: it also blocks a subscriber whose stamp is 2^29 or more versions
     * behind the capture, or is 0; a re-evaluation more than 2^32 - 2^29 versions after
     * the capture is missed.
     *
     * Retention (KNOWN, 1.6.0, LEDGER #68): a signal written in a batch keeps the value it held before the batch strongly reachable until it is written in a later batch or disposed (a write outside any batch never captures the value it replaces, but does not release a value already held), so a large replaced object stays alive until then. Since 1.6.1 a write made by a cleanup or listener during a top-level disposal counts as a write in a batch here (see {@link Registry.dispose}).
     */
    batch<T>(fn: () => T): T;
    untrack<T>(fn: () => T): T;
    /** True iff a read RIGHT NOW would record a dependency on this registry.
     *  False inside `untrack`, `subscribe` callbacks, `onCleanup` bodies, and
     *  outside any observer. Also false once the current observer has been disposed
     *  (1.6.0). Use for lazy-allocation wrappers like lite-store. */
    isTracking(): boolean;
    /** O(1): does this source have at least one live observer right now? A `peek` does not count. */
    hasObservers(handle: ReactiveHandle): boolean;
    /** Auto-pause hook: fires `onConnect` on the 0->1 observer transition and `onDisconnect`
     *  on 1->0, after registration (transition-only -- no immediate fire if already observed).
     *  Re-tracking a persistently-read source does not churn. Returns an idempotent unobserve.
     *  Each call is an independent registration (1.6.0+): callbacks fire in registration order; a
     *  registration added during a fire is skipped by that fire; the unobserve takes effect
     *  immediately, even mid-fire; callbacks are called with `this === undefined`; disposing the
     *  observed node drops every registration. Every callback still runs when some throw: one error
     *  is rethrown as-is, two or more become an `AggregateError` (`errors` in registration order,
     *  message `observeObservers: onConnect callbacks threw` / `observeObservers: onDisconnect callbacks threw`).
     *  In a disposal (1.6.2) `onDisconnect` errors are single entries of the disposal's error list instead
     *  (see {@link Registry.dispose}).
     *  While `handle` is being disposed it returns a no-op unobserve (1.6.2); after the disposal it throws.
     *  @throws TypeError if `handle` is not a reactive handle. */
    observeObservers(handle: ReactiveHandle, hooks?: ObserveObserversHooks): Unobserve;
    /** Walk the observers (subscribers) of `handle`, oldest subscription first, as the list was when the call started
     *  (1.6.2): a node disposed since is skipped, one linked since is not visited. No-op on a non-handle. */
    forEachObserver(handle: ReactiveHandle, fn: (descriptor: NodeDescriptor) => void): void;
    /** Walk the sources (dependencies) of `handle`, as the list was when the call started (1.6.2).
     *  No-op on a non-handle. */
    forEachSource(handle: ReactiveHandle, fn: (descriptor: NodeDescriptor) => void): void;
    /** Walk the owned children of `handle` -- nodes whose lifetime is bound to this
     *  one by the 1.2 owner tree (1.2.1+). Top-level handles and signals have no
     *  owned children; effects/computeds may own nested observers created inside
     *  their bodies. Walks the list as it was when the call started (1.6.2); an owner being
     *  disposed lists nothing. No-op on a non-handle or stale handle. */
    forEachOwned(handle: ReactiveHandle, fn: (descriptor: NodeDescriptor) => void): void;
    /** Descriptor of `handle`'s owner, or `undefined` for top-level handles, stale
     *  handles, or non-handles (1.2.1+). The owner is the effect or computed inside
     *  whose body `handle` was created -- the node that will cascade-dispose it
     *  on re-run or explicit dispose. */
    ownerOf(handle: ReactiveHandle): NodeDescriptor | undefined;
    /** Stable node id of `handle` (1.1.5+), or undefined for a non-handle or stale handle. */
    nodeId(handle: ReactiveHandle): number | undefined;
    /** The own descriptor of `handle` (1.1.5+), or undefined for a non-handle or stale handle.
     *  Re-walkable: the returned descriptor may be passed back into forEachObserver/
     *  forEachSource/forEachOwned/ownerOf. Descriptors are gen-stamped (1.2.1+): a
     *  descriptor obtained pre-recycle goes stale and walks as undefined post-recycle. */
    describe(handle: ReactiveHandle): NodeDescriptor | undefined;
    /** Register a graph-mutation listener (1.2.1+). Registrations form a live-entry stack
     *  (1.6.0+): the newest still-live one is the active listener, and the returned unsubscribe
     *  unlinks only its own entry, in any order (it never revives a removed listener). A held
     *  unsubscribe, once called, does not retain the listener.
     *  Listener is invoked synchronously at each mutation point with three integers:
     *  `(opcode, intA, intB)` -- see {@link GraphMutationOpcode}. Cost when no
     *  listener is registered: one branch-predicted `null` check per mutation point.
     *  @throws TypeError if `fn` is not a function or null. */
    onGraphMutation(fn: GraphMutationListener | null): GraphMutationUnsubscribe;
    /** Register `fn` to run when the enclosing effect/computed re-runs or is disposed. A no-op
     *  outside an owner, and once the current owner is disposed (1.6.0): `fn` is dropped, never
     *  runs, and nothing throws. A non-function `fn` (`undefined` and `null` included) throws a TypeError
     *  `[lite-signal] onCleanup: fn must be a function` at the call, also with no owner (1.6.2). If `fn` throws when its node is about to re-run (1.6.0): an effect skips its
     *  body and the error is rethrown from the `set()` / flush; a computed caches the error and its reads throw it
     *  until its next dependency change (a stack-overflow RangeError excepted: it resets and the next read re-runs, L-1). If `fn` also wrote a dependency of its own computed (S1), the first read
     *  that reaches the error throws it once and counts as a stale read of its reader (a running tracked effect
     *  or computed that read it runs again; a non-catching computed reader's caller sees the fresh value; the
     *  error reaches only that body) and the next read re-runs the body. `peek()` / box `peek()` is not a reader
     *  (as `untrack`): it delivers and consumes the error and marks nothing. A throw on the dispose path
     *  rethrows after the disposal has finished (1.6.2: the node is gone; every cleanup of it ran). On a disposal outside batch() and outside a flush, the writes `fn`
     *  makes queue until the node is gone (1.6.1; see {@link Registry.dispose}). */
    onCleanup(fn: () => void): void;
    stats(): RegistryStats;
    /**
     * Shut the registry down (1.6.0): invalidate every node and link at once, release both
     * pools, rebase the capacities to the constructor values (pooledLinks then reads the full link
     * capacity), zero the other live gauges and the three
     * cumulative counters (totalAllocations / totalDisposals / poolGrowths), reset the global
     * clock (globalVersion, batchEpoch) to 1, and clear the
     * onGraphMutation stack (a held unsubscribe becomes a no-op). Runs NO cleanup and fires
     * NO op 2 -- use {@link reset} to dispose every node with its cleanups. Node ids are not
     * rewound. Every previously-issued read / set / dispose closure becomes a safe no-op. The
     * registry stays usable: the next node or link regrows the pools lazily from the
     * constructor config.
     * @throws Error `[lite-signal] destroy: graph not settled (<reason>)`, before any state is
     *   touched, while a flush, dispose or reset, batch, computed / effect body or
     *   onGraphMutation listener is in flight.
     */
    destroy(): void;
    /**
     * Dispose every live node and keep the registry (1.6.0): pools and capacities stay. Runs
     * inside `batch()`, in rounds of three phases -- effects, then computeds, then signals --
     * each walking the pool from the highest slot down and disposing every live root (owner
     * null); in a fresh registry that is newest first, consumers before producers. Every disposal
     * finishes (1.6.2; a stack overflow in the walk excepted, see dispose()): op 2 fires once per node
     * and all cleanups of a node run, also after one threw (past the limit of 500000 new nodes, new
     * nodes can go without both). onGraphMutation fires op 4 per
     * dependency link;
     * onDisconnect fires on a source's last-subscriber loss.
     *
     * stats(): signals / computeds / effects / activeNodes / activeLinks fall to 0;
     * totalAllocations and poolGrowths are kept; totalDisposals grows by the nodes disposed.
     * Node ids continue. Every old handle reads undefined and its set is a no-op. Allocates
     * nothing unless a cleanup or listener throws or the maxFlushPasses bound is reached.
     *
     * @throws The cleanup error itself when exactly one cleanup threw; an `AggregateError`
     *   with message `reset: cleanups threw` (throw order) when two or more did.
     * @throws AggregateError `[lite-signal] reset: cleanups kept creating nodes (...)` or
     *   `[lite-signal] reset: no progress (...)` past `maxFlushPasses` counted rounds (only
     *   rounds that create nodes or make no progress count); survivors stay live and every
     *   collected error is carried, an error of batch()'s closing flush last. A cleanup that keeps
     *   adding children ends with the `CycleError` of dispose() instead, with nothing live (1.6.2).
     * @throws Error `[lite-signal] reset: graph not settled (<reason>)`, before any state is
     *   touched, while a flush, dispose or reset, batch, computed / effect body or
     *   onGraphMutation listener is in flight.
     */
    reset(): void;
    /**
     * Serialize this registry's live graph to a plain {@link Snapshot} (1.6.0) --
     * in-process time-travel / undo. A cold, one-time walk of the live node pool:
     * every node's value, version, kind, owner, dependency edges, and cache
     * validity are recorded by the stable in-process `node.id`. Compute bodies,
     * equality predicates and schedulers are NOT captured; values are held by
     * reference. Does not perturb the graph or allocate on any hot path.
     *
     * FAILS CLOSED on an unsettled graph: throws `[lite-signal] snapshot: graph not settled (<reason>)`.
     * `(flush/batch/track in progress)`: mid-flush or mid-batch, where a captured
     * cut would be torn, or from inside any running body (effect / computed /
     * watcher), including under `untrack`, `createRoot` and `runWithOwner`.
     * A body that disposed its own node refuses too (1.6.2, LEDGER #53).
     * `(dispose in progress)`: inside an `onCleanup` during a dispose or its owner
     * cascade (a handle's dispose, `dispose()`, or `effect()`'s first-run-throw
     * dispose) or during `reset()`, also when that dispose runs inside a batch or a
     * flush (since 1.6.1; before, a dispose inside a batch or a flush and a cleanup run
     * by `reset()` read `(flush/batch/track in progress)`); a cleanup of an owner's
     * re-run cascade reads `(flush/batch/track in progress)`; `destroy()` runs no cleanups.
     * `(onGraphMutation listener running)`: inside an `onGraphMutation` listener.
     * `(scheduled effect run pending)`: while
     * any effect has a scheduled run pending (queued, or its first scheduled run not
     * yet executed) -- so no pending run can be silently lost; a scheduler that never
     * runs its thunk keeps snapshot() refusing until the effect is disposed.
     *
     * NOT captured: custom `equals`, effect schedulers (a restored effect runs
     * synchronously unless re-created with a scheduler), `onCleanup` registrations,
     * lifecycle (`observeObservers`) and `onGraphMutation` listeners.
     */
    snapshot(): Snapshot;
    /**
     * Rebuild a FRESH registry from a {@link Snapshot} (1.6.0). Signals and boxes
     * are restored with their value + version; computeds and effects are
     * re-supplied their compute body from `opts.fnsById` (keyed by snapshot node
     * id) -- a missing fn for any computed/effect FAILS CLOSED. Dependency edges
     * and the owner tree are rebuilt from ids. A CLEAN, evaluated computed is
     * restored with its cached value + deps and marked current (a read is a cache
     * hit); a DIRTY computed is restored with its recorded deps, value, version,
     * error bit, evalVersion and markEpoch, so a read pulls it exactly as live does:
     * the pull walks its deps and runs the body only if a dep moved past its
     * evalVersion (otherwise the seeded value is a cache hit); when the body runs, a
     * result equal to the seeded value (under Object.is -- a custom `equals` is not
     * captured, so a computed built with one may propagate after restore where the
     * live graph would not) does not propagate. A NEVER-EVALUATED computed (version 0)
     * is not seeded; its body runs on its first read. A subsequent `set()` propagates normally. Effects are
     * restored but NOT re-fired -- they run only on the next dependency change;
     * no user side effect runs during restore. Values are restored by reference.
     * After restore, the rebuilt graph runs each effect with the same sequence of values,
     * and leaves every node with the same value or error and the same subscriber / owner
     * order, as the live graph would from the same point; this is a gated
     * property (the seeded live fuzz in test/76: 400 graphs x 3 seeds in `npm test`, 4000
     * x 5 seeds at the A9 close), not a universal law. Limits: cleanup callbacks
     * (`onCleanup`) and a custom `equals` / scheduler are NOT captured, so an effect that
     * registered a cleanup before `snapshot()` has none until its next run (the ORDER of
     * pre-snapshot cleanups is therefore not reproduced); restore copies live state, so it
     * reproduces live as it is now: LEDGER #38 (F6), #41 and #42 are fixed in 1.6.0
     * (FIX-T), so a restored dependency pre-walk no longer rethrows a cached error either,
     * leaving an error state is a change in it too, and a restored dep cycle throws CycleError.
     * A duplicate or dangling id, or an unknown owner id, FAILS CLOSED.
     * Every dep id must exist in the snapshot on EVERY record, including dirty /
     * never-read computeds.
     *
     * restore() validates the whole snapshot before building anything: ids must be
     * positive integers <= 0x3FFFFFFF (2^30 - 1) and unique; dep ids and ownerIds
     * must be positive integers <= 0x3FFFFFFF that resolve to a record id; versions
     * and flags must be int32; the snapshot's `gv`, `nextId` and every record's `evalVersion` / `markEpoch` are required and must be int32 (a missing or non-int32 one throws a TypeError before anything is built); `gv` is never 0, `nextId` may be any 32-bit integer, even at or below a restored id (live's counter wraps), and restore continues ids from it exactly, an effect's `evalVersion` is never 0, a signal's `evalVersion` and `markEpoch` are 0, `clean` must equal (`evalVersion !== 0` and `markEpoch` not modularly ahead of `evalVersion`), and a computed has `evalVersion` 0 exactly when its `version` is 0 (negative stamps after an int32 wrap and any stamp-vs-`gv` order are NOT refused: live reaches them); a signal is never owned; deps must be
     * an array; subPos must be an array with one entry per dep (each an int >= 0,
     * and per source a permutation of 0..n-1); ownerPos must be an int >= -1, exactly
     * -1 when ownerId is null, and per owner a permutation of 0..n-1; a snapshot
     * without subPos / ownerPos is refused; a null / non-object record throws a named TypeError. Snapshots carry
     * live node ids, so a snapshot holding any node id past 0x3FFFFFFF (a node created
     * after the registry's first 2^30 - 1, including in a registry restored at the cap
     * that then grew) snapshots fine but restore() refuses it (fail closed, D-F); once
     * those nodes are disposed, a NEW snapshot of that registry restores again
     * (the old snapshot still holds the id and stays refused). Options must be
     * a plain object with own keys fnsById / handles / config only -- an unknown key
     * throws with a did-you-mean hint; bodies are looked up only as own properties
     * of fnsById. Rejected structures: a signal with deps, an effect as a dep
     * source, a signal as owner, a self owner, owner cycles, and a dep id missing from the snapshot on any record (dirty and
     * never-read computeds included). opts.handles is filled only after the rebuild
     * succeeds; a failed restore leaves it untouched. A snapshot taken after a
     * registry's node-id counter wrapped (ids <= 0) is rejected (fail closed). A dep cycle among clean computeds is NOT refused: live can emit one (a
     * computed whose body catches a CycleError from a partner), and the restored graph reproduces live exactly,
     * including live's own CycleError ("CycleError: Circular dependency detected.") on the next read after a write to a dep (LEDGER #42, fixed in FIX-T; residual: a pool larger than the pre-walk stack limit still overflows the stack with a RangeError first).
     *
     * The snapshot records the registry clock (`gv`), the next node id (`nextId`) and
     * every node's `evalVersion` / `markEpoch`, and restore copies them (the clock and
     * next id exactly), so every freshness check in a restored graph answers as live's
     * does (within the limits above): a restored effect no longer re-fires where live would
     * not, and one that absorbed its own write is still due its re-run. The LIVE 2^31 dormancy band (the 32-bit version wrap) is unchanged and a
     * restore reproduces it; the old restore-only wrap re-fire is gone.
     *
     * The fresh registry is sized to the snapshot (see `opts.config`). Without `opts.config`
     * the fresh registry gets `maxLinks = max(1.5 * L + 16, 4 * maxNodes)` (L = total
     * dep edges); the source registry's `onCapacityExceeded` / `maxFlushPasses` are
     * NOT carried over.
     *
     * Pass `opts.handles` to receive the rebuilt handles keyed by id -- the
     * natural way to wire `fnsById` bodies to the new graph.
     *
     * `fnsById` bodies run in the RESTORED registry: call ITS untrack / batch /
     * createRoot / runWithOwner (hold it in a `let r2` set from restore(); no body
     * runs before restore returns). untrack is per-registry: another registry's
     * untrack does not stop tracking in the restored registry (nor in live).
     */
    restore(snap: Snapshot, opts?: RestoreOptions): Registry;
}

/**
 * Create an isolated reactive registry.
 *
 * @example
 *   const r = createRegistry({ maxNodes: 4096, onCapacityExceeded: "grow" });
 *   const count = r.signal(0);
 *   r.effect(() => console.log(count()));
 */
export function createRegistry(config?: RegistryConfig): Registry;

/** Replace the default registry backing the top-level helpers. */
export function setDefaultRegistry(registry: Registry): void;

// --- Top-level helpers (delegate to default registry) ------------------------

export function signal<T>(initial: T, opts?: SignalOptions<T>): Signal<T>;
export function computed<T>(fn: () => T, opts?: ComputedOptions<T>): Computed<T>;
/**
 * Create and immediately run an effect. Without `opts.scheduler` the first run happens inside
 * `effect()`, so a never-settling write cycle formed by it throws an `Error` whose message
 * starts `"CycleError:"` from the `effect()` call itself, and the effect is disposed. With a
 * scheduler the first run is the scheduler's: a synchronous scheduler rethrows from `effect()`
 * after disposing the effect, as without one (also when the scheduler itself throws); a
 * deferred one does not throw from `effect()`. Any value the first run throws, `null`
 * included, is rethrown, except that an effect created WITHOUT a scheduler, outside any
 * batch and flush, whose first run was flagged stale by another body's write in the same run (its own writes are absorbed, F-b33-1) re-runs at
 * once: if that re-run completes and leaves the effect live (not disposed in that drain; test/114 F5-DD / F5-DS) it supersedes the first run's error and `effect()` returns the
 * live handle (a re-run that throws throws from `effect()` and disposes the effect; with a
 * scheduler, or inside a batch or a flush, the first error throws and disposes) (1.6.0). A write made while another body is mid-run re-runs a reader that
 * already read the old value: a stale effect is re-queued after its run and runs again in the
 * same flush (1.6.0, F-b33-1). Rules and KNOWN exceptions: llms.txt 'Write during an
 * evaluation'. The handle of an effect that disposes itself during its first run is stale:
 * calling it, or `dispose(h)`, is a no-op. Run order (1.6.1, LEDGER #93): within one flush an effect never
 * runs while an effect that owns it (directly, or through owned computeds) is queued to re-run; the owner runs
 * first, and an effect its re-run disposes does not run. No order between unrelated effects is promised beyond
 * that, so an owner can run before an unrelated effect queued ahead of it; a flush's errors follow the run
 * order. Limits: README 'Effect' / llms.txt. Writes made during a disposal of an effect (1.6.1): see
 * {@link Registry.dispose}.
 */
export function effect(fn: () => void, opts?: EffectOptions): Dispose;
/** Allocation-light, non-callable signal (1.5.0), bound to the default registry. See {@link SignalBox}. */
export function signalBox<T>(initial: T, opts?: SignalOptions<T>): SignalBox<T>;
/** Allocation-light, non-callable computed (1.5.0), bound to the default registry. See {@link ComputedBox}. */
export function computedBox<T>(fn: () => T, opts?: ComputedOptions<T>): ComputedBox<T>;
/** Run `fn` in a detached ownership scope (1.5.0), bound to the default registry. See {@link Registry.createRoot}. */
export function createRoot<T>(fn: () => T): T;
/** Run `fn(dispose)` in a detached, adopting scope, bound to the default registry. See {@link Registry.createScope}. */
export function createScope<T>(fn: (dispose: () => void) => T): T;
/**
 * An owner handle -- an opaque descriptor returned by {@link getOwner},
 * safe to hold across async boundaries. A stale, null, or non-tracker
 * handle degrades cleanly in {@link runWithOwner} (rooted execution)
 * rather than adopting into an unrelated recycled slot. See
 * {@link Registry.getOwner} for the ABA-guard mechanics. 1.5.0-beta.2+.
 */
export type Owner = NodeDescriptor | undefined;
/** Capture the current owner as an opaque, gen-stamped handle (1.5.0-beta.2), bound to the default registry. See {@link Registry.getOwner}. */
export function getOwner(): Owner;
/** Run `fn` under a captured owner handle (1.5.0-beta.2), bound to the default registry. See {@link Registry.runWithOwner}. */
export function runWithOwner<T>(ownerHandle: Owner, fn: () => T): T;
/** Universal disposal -- see {@link Registry.dispose}. */
export function dispose(api: Disposable): void;
/**
 * Pre-batch revert: setting a signal back to its pre-batch value (under its
 * equals) inside a batch restores the old version and fires nothing ONLY IF no
 * subscriber of that signal is running at the set back and none was re-evaluated
 * since the signal's first write in the batch (checked at the set back, 1.6.0);
 * otherwise the set back is a normal write. A body that ran in the batch but does
 * not read the signal does not block its revert. The check compares int32-wrapped
 * version distances: it also blocks a subscriber whose stamp is 2^29 or more versions
 * behind the capture, or is 0; a re-evaluation more than 2^32 - 2^29 versions after
 * the capture is missed.
 *
 * Retention (KNOWN, 1.6.0, LEDGER #68): a signal written in a batch keeps the value it held before the batch strongly reachable until it is written in a later batch or disposed (a write outside any batch never captures the value it replaces, but does not release a value already held), so a large replaced object stays alive until then. Since 1.6.1 a write made by a cleanup or listener during a top-level disposal counts as a write in a batch here (see {@link Registry.dispose}).
 */
export function batch<T>(fn: () => T): T;
export function untrack<T>(fn: () => T): T;
/** Top-level binding of {@link Registry.isTracking} against the default registry. */
export function isTracking(): boolean;
/** Top-level binding of {@link Registry.hasObservers}. */
export function hasObservers(handle: ReactiveHandle): boolean;
/** Top-level binding of {@link Registry.observeObservers}. */
export function observeObservers(handle: ReactiveHandle, hooks?: ObserveObserversHooks): Unobserve;
/** Top-level binding of {@link Registry.forEachObserver}. */
export function forEachObserver(handle: ReactiveHandle, fn: (descriptor: NodeDescriptor) => void): void;
/** Top-level binding of {@link Registry.forEachSource}. */
export function forEachSource(handle: ReactiveHandle, fn: (descriptor: NodeDescriptor) => void): void;
/** Top-level binding of {@link Registry.forEachOwned} (1.2.1+). */
export function forEachOwned(handle: ReactiveHandle, fn: (descriptor: NodeDescriptor) => void): void;
/** Top-level binding of {@link Registry.ownerOf} (1.2.1+). */
export function ownerOf(handle: ReactiveHandle): NodeDescriptor | undefined;
/** Top-level binding of {@link Registry.nodeId}. */
export function nodeId(handle: ReactiveHandle): number | undefined;
/** Top-level binding of {@link Registry.describe}. */
export function describe(handle: ReactiveHandle): NodeDescriptor | undefined;
/** Top-level binding of {@link Registry.onGraphMutation} (1.2.1+). */
export function onGraphMutation(fn: GraphMutationListener | null): GraphMutationUnsubscribe;
/** Top-level binding of {@link Registry.onCleanup}. */
export function onCleanup(fn: () => void): void;
export function stats(): RegistryStats;
/** Top-level binding of {@link Registry.destroy} (1.6.0: true shutdown; throws while in flight). */
export function destroy(): void;
/** Top-level binding of {@link Registry.reset} (1.6.0): dispose every live node, keep the registry. */
export function reset(): void;
/** Serialize the default registry's live graph (1.6.0). See {@link Registry.snapshot}. */
export function snapshot(): Snapshot;
/** Rebuild a fresh registry from a snapshot (1.6.0). See {@link Registry.restore}. */
export function restore(snap: Snapshot, opts?: RestoreOptions): Registry;

/**
 * Configuration options for the watch utility.
 */
export interface WatchOptions {
    /** * If true, fires the callback immediately upon registration
     * with `oldValue` set to `undefined`.
     */
    immediate?: boolean;
}

/**
 * Track a reactive source and run a callback whenever its projected value
 * changes. The callback receives `(newValue, oldValue, stop)` -- the third
 * argument is a dispose function that can be called from inside the callback
 * to terminate the watcher.
 *
 * Internal reads inside the callback are untracked.
 *
 * Uses `Object.is` to guard against the raw-getter case where a dep mutation
 * fires the effect but the projected value is unchanged.
 *
 * The new value is committed as the baseline before the callback runs, so a
 * callback that throws does not leave a stale `oldValue` for the next fire.
 *
 * @param source    Reactive read function.
 * @param callback  Called with the new and previous values plus a stop handle.
 * @param options   `immediate: true` runs the callback once on registration
 *                  with `oldValue = undefined`.
 *
 * @returns Dispose function. Idempotent and safe to call at any time, including
 *          synchronously during the immediate callback. The first call releases
 *          the last observed value, `source`, `callback` and the engine dispose
 *          handle. Called inside `source()`, the callback does not run (stopped
 *          wins). A watcher disposed by its OWNER keeps all four until this
 *          handle is called or dropped, as a raw `effect()` dispose handle
 *          keeps its registry.
 */
export function watch<T>(
    source: () => T,
    callback: (newValue: T, oldValue: T | undefined, stop: () => void) => void,
    options?: { immediate?: boolean }
): () => void;

/**
 * Fire `callback` exactly once when `predicate` first returns a truthy value,
 * then auto-dispose. If `predicate` is already truthy at registration, fires
 * synchronously.
 *
 * @param predicate  Reactive read function; callback fires when truthy.
 * @param callback   Called once when predicate first truthy. Reads inside are untracked.
 * @returns Dispose function. Call before predicate fires to cancel; idempotent.
 *          Once the watcher has fired or been cancelled, the handle holds
 *          nothing of it: `predicate`, `callback` and the engine dispose
 *          handle are released. Cancelled inside `predicate()`, the callback
 *          does not run, even if that run returns truthy (cancel wins).
 *          A callback that throws on a later fire (not at registration) skips
 *          the auto-dispose: the effect stays live and the handle keeps it,
 *          with `predicate` and `callback`, until it is called (same on 1.5.2).
 *          A watcher disposed by its OWNER keeps them until the handle is
 *          called or dropped, as a raw `effect()` dispose handle keeps its
 *          registry.
 */
export function when(
    predicate: () => unknown,
    callback: () => void
): () => void;

/**
 * Promise-returning variant of {@link when}. The returned promise resolves
 * when `predicate` first returns a truthy value.
 *
 * ! **HOT-PATH WARNING -- DO NOT USE PER FRAME.** This function calls
 * `new Promise(...)`, which is a heap allocation (one Promise object plus
 * executor closure plus internal infrastructure per call). Promises require
 * heap allocation by the language spec -- this cost is unavoidable.
 *
 * **Use for:** high-level scene/UI orchestration, boot sequences, awaiting
 * user input or network state, level transitions. Anything that runs once
 * or rarely.
 *
 * **NEVER use for:** per-frame entity updates, render-loop logic, animation
 * tick handlers. For zero-GC hot-path logic use {@link when} with a callback.
 *
 * Note: once registered, this promise never rejects. A predicate that throws on its first
 * evaluation (at registration) rejects it with that error. One exception, as effect()
 * documents: outside any batch or flush, if another body that evaluation ran (e.g. a computed
 * it read) wrote a value the predicate had already read (its own writes are absorbed), the
 * predicate re-runs at once and that re-run decides: a throw rejects with the re-run's error,
 * a truthy result resolves, a falsy one drops the first error and the promise stays pending --
 * unless that same drain disposes the predicate's effect (before the re-run, which then does
 * not run, or during or after a falsy one), which rejects with the first error. A later throw
 * surfaces from the write (or the enclosing batch) that triggered it and the promise stays
 * pending. If the predicate never becomes truthy, the promise never settles. Wrap in
 * `Promise.race` for timeout semantics.
 *
 * @param predicate  Reactive read function; resolves promise when truthy.
 * @returns Promise that resolves when predicate first truthy.
 */
export function whenAsync(
    predicate: () => unknown
): Promise<void>;
