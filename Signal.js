/**
 * @zakkster/lite-signal v1.6.3
 * --------------------
 * Hybrid Doubly-Linked-List Reactive Graph Engine -- decoupled (Signal1_3) base
 * with the two 1.1.3 performance fixes ported in:
 *   1. pullComputed clean short-circuit (markEpoch) -- kills the dynamic-graph
 *      regression: "large web app" 4900ms -> 665ms, "wide dense" 4472 -> 952.
 *   2. allocateLink: O(1) tailSub dedup replaces the O(N) prefix scan -- divergent
 *      re-tracking is O(N) not O(N^2) (600-dep flip micro: 1373ms -> 62ms).
 * Ownership tree + L1/L2/L3 layering + observer/owner split are UNCHANGED; they
 * were never the regression. Same EDGE NOTE as 1.1.3 applies to fix (2): a nested
 * re-read of the same source can retain one bounded, dispose-reclaimed link.
 *
 * Original header:
 * Hybrid Doubly-Linked-List Reactive Graph Engine.
 *
 * Performance model:
 * - ReactiveLink DLL object pool guarantees O(1) graph edge allocation.
 * - Inlined O(1) cursor fast-path for stable steady-state reads.
 * - Divergence triggers immediate tail-severing to bound worst-case complexity.
 * - O(1) Owner Context Tree ensures automatic teardown of nested observers.
 *
 * -- ARCHITECTURE: three layers + a public API, with a strict dependency direction --
 *
 *   L1  GRAPH TOPOLOGY      allocateLink, freeLink, severTail
 *       Owns the ReactiveLink pool and the dep/sub doubly-linked lists.
 *       INVARIANT: never touches `owner`/`firstOwned`. Pure edge mechanics.
 *
 *   L2  OWNERSHIP / LIFECYCLE   createNode, disposeNode (enterDeath + teardown), runCleanup (+ runCleanupE / runCleanupC)
 *       Owns the owner tree and node death + user cleanup.
 *       INVARIANT: touches the `activeObserverCurrentDep` cursor only through
 *       L1's dropCursors / repairCursor.
 *       Sanctioned downward edge -> L1: teardown takes a dying node's own dep / sub
 *       links out of the graph and returns them to the link pool (freeLink's steps, inline).
 *
 *   L3  PROPAGATION / EXECUTION   markDownstream, flushEffects, executeEffect, pullComputed
 *       The engine. markDownstream is itself owner-free and cursor-free
 *       (a pure propagation primitive). executeEffect/pullComputed are the
 *       ORCHESTRATORS: they drive the cursor + severTail (L1) AND, before a
 *       re-run, call runCleanup (L2) to cascade-dispose owned children.
 *       Sanctioned upward call -> L2: executeEffect/pullComputed -> runCleanup
 *       (through the re-run dispatchers runCleanupE / runCleanupC).
 *
 *   API  signal, computed, effect, dispose, batch, untrack, onCleanup, stats, destroy, reset
 *
 *   The only cross-layer edges are L3->runCleanup(E|C) and L2->L1 (teardown's link
 *   removal and the two cursor helpers). The graph of dependencies is acyclic, and
 *   the engine is the single place the two subsystems meet.
 *
 * -- OWNER vs OBSERVER --
 *   `currentObserver` = the node whose READS establish dependencies (tracking).
 *   `currentOwner`    = the node that OWNS anything created right now (lifecycle).
 *   They move together by default, but are distinct pointers so ownership can be
 *   detached without affecting tracking. createRoot (1.5.0) uses this: it nulls
 *   the OWNER (and OBSERVER) for the duration of a callback so nodes created
 *   inside survive the enclosing scope's re-runs; runWithOwner (re-attaching to a
 *   chosen owner) remains future work on the same split. untrack suppresses
 *   tracking without orphaning created nodes. Node birth and onCleanup key off
 *   the OWNER; the read fast-path and allocateLink key off the OBSERVER.
 *
 *   TRACKING INVARIANT (LEDGER #30): tracking is on iff `currentObserver !== null`.
 *   There is no separate `isTrackingDeps` flag -- it was folded into the observer
 *   pointer (they were always set and cleared together). To suppress tracking,
 *   untrack / subscribe callbacks / fireConnect|Disconnect / cleanups NULL the
 *   observer for the window and restore it after. The restore is gen-safe: if the
 *   suppressed body disposed the very observer it ran under (enterDeath bumps
 *   node.gen and nulls currentObserver at the start of the disposal), the observer is
 *   NOT put back -- restore is `(po !== null && po.gen === pg) ? po : null`, so a dying
 *   node or a recycled slot is never re-entered.
 *
 * -- WRITE DURING AN EVALUATION (F-b33-1) --
 *   A write made while some body is mid-run (cursorDepth !== 0, untrack included)
 *   goes through markDownstreamInEval: the same marking, plus FLAG_STALE_READ on
 *   every mid-run (COMPUTING) reader that is reachable from the written signal
 *   along some path through no mid-run computed (order-independent) and is not
 *   the writer (writer = currentObserver, else currentOwner: an untrack-wrapped
 *   or watch-callback self-write stays absorbed). KNOWN (D-M2):
 *   an onConnect write, or one from an onDisconnect fired by severTail, runs with
 *   currentOwner = the reading node (fireConnect / Disconnect null only the
 *   observer), so it is absorbed as that reader's self-write: not flagged, that
 *   run keeps the value it read. A write made before a body's first read -- by
 *   its own cleanups or its owned children's (runCleanup) -- is seen, not stale:
 *   cascadeOwned / runOwnCleanup clear the node's own flag (gen-guarded). After
 *   its run a stale effect is re-queued with evalVersion 0 (requeueStaleEffect)
 *   and runs again in the same flush; a stale computed is re-pulled in the same
 *   read (computedRunTail).
 *   A write that lands during the dependency pre-walk moves this node's
 *   markEpoch: pullMoved / pullComputed compare it across the walk and run the
 *   body. A never-settling loop throws "CycleError:" where it forms -- effects
 *   through flushEffects' maxFlushPasses, computeds when the nested re-pull
 *   count reaches maxFlushPasses -- including from effect() creation and reads.
 */

const FLAG_COMPUTED = 1 << 0;
const FLAG_EFFECT = 1 << 1;
const FLAG_QUEUED = 1 << 2;
const FLAG_COMPUTING = 1 << 3;
const FLAG_HAS_ERROR = 1 << 4;

// Hoisted equality default. Object.is lookup is fast under V8 IC but a module-
// scope const is monomorphic without ICs. Replaces the per-call lookup in
// signal() and computed() construction.
const OBJECT_IS = Object.is;
const FLAG_SIGNAL = 1 << 5;
// F-b33-1: set only by markDownstreamInEval on a mid-run (COMPUTING) reader that is not the writer:
// the run read a value a later write in the same evaluation changed. Internal, transient.
const FLAG_STALE_READ = 1 << 6;
const FLAG_QUEUED_STALE = FLAG_QUEUED | FLAG_STALE_READ;
const FLAG_ERR_OR_STALE = FLAG_HAS_ERROR | FLAG_STALE_READ;
// 1.6.0: box-form witness for snapshot(). OR'd into the node's flags at
// signalBox/computedBox creation (folds into the existing flags write -- zero
// new allocation, off the 56 B/op box path; the hook's op 1 / op 2 flags carry it: signalBox 160, computedBox 129). snapshotKind reads it directly.
// Never inspected by any hot body; each constructor overwrites all flags on
// recycle so it never lingers on a reused slot.
const FLAG_BOX = 1 << 7;   // bits 0-6 are taken (1 << 6 = FLAG_STALE_READ)
// The flags of the two box kinds. The box constructors write these values as literals
// (160 and 129) in the one store that sets the node's flags, so the box bit costs no extra write.
const FLAG_SIGNAL_BOX = FLAG_SIGNAL | FLAG_BOX;
const FLAG_COMPUTED_BOX = FLAG_COMPUTED | FLAG_BOX;
// 1.6.2: bit 8 (256) is FLAG_DYING, written as a literal at every use. It is the node's ONLY flag from the start
// of its disposal (enterDeath) to the end (teardown's epilogue, flags 0); the old flags wait in revertEpoch.
// ARG-E2 (F1, D-b183-1): an S1 cleanup error not yet delivered to a read. rerunCleanupComputed
// stores it in a computed's value slot (with FLAG_HAS_ERROR) when a write reached the node while
// its cleanups ran; throwComputedError unwraps it on the first read that throws. Module scope, so a
// snapshot carries it by reference into a restored registry and the instanceof test still holds.
// The class is reachable from a snapshot value (its constructor), so user code can forge a wrapper or
// give the class a Symbol.hasInstance: the instanceof test and the .err read may run user code, and
// throwComputedError re-checks gen and the slot before any write (F-b192-1, D-b193-2).
class UndeliveredCleanupError { constructor(err) { this.err = err; } }

// Private cross-registry rehydration hook (1.6.0 snapshot/restore). restore()
// builds a FRESH registry via createRegistry() and populates its internals via
// this module-scope WeakMap keyed by the fresh registry's public API object --
// the only sanctioned way one registry closure reaches another's private pools.
// Kept OFF the public object (not even a non-enumerable symbol, which
// Object.getOwnPropertySymbols would still surface): a live registry exposes no
// handle to its own rehydrate. Cold path only; never touched by any hot body.
const REHYDRATE = new WeakMap();

/**
 * Internal: a reactive node (signal, computed, or effect).
 * Lives in a preallocated pool; never released to GC during normal use.
 * @private
 */
class ReactiveNode {
    constructor() {
        /** Bitmask: FLAG_SIGNAL | FLAG_COMPUTED | FLAG_EFFECT | FLAG_QUEUED | FLAG_COMPUTING | FLAG_HAS_ERROR |
         *  FLAG_STALE_READ | FLAG_BOX; or exactly 256 (FLAG_DYING) while the node is being disposed; 0 = free slot. */
        this.flags = 0;
        /** Current value (signal, computed) or error (when FLAG_HAS_ERROR is set). */
        this.value = undefined;
        /** Compute body (computed, effect). */
        this.computeFn = undefined;
        /** Single fn OR array of fns; cleared after invocation. */
        this.cleanupFn = undefined;
        /** Custom equality predicate. Defaults to Object.is. */
        this.equals = undefined;
        /** Optional effect scheduler. */
        this.scheduler = undefined;
        /** Cached gen-bound trampoline that re-enters executeEffect under the scheduler.
         *  Allocated once on the first set with a scheduler; recycled with the slot. (1.2.0)
         *  On a SIGNAL (never scheduled): the value captured at its first .set() inside the current batch. */
        this.schedulerThunk = undefined;

        /** Bumped on every change that mutates value. 32-bit modular. */
        this.version = 0;
        /** Last globalVersion at which this node was re-evaluated. */
        this.evalVersion = 0;
        /** Last globalVersion at which this node was marked dirty (de-duplicates traversal).
         *  On a SIGNAL (never marked): globalVersion at the batch capture (FIX-R; A3, F5; D-AUD-3); revertBlocked
         *  compares each subscriber's evalVersion against it. A signal's evalVersion stays 0 (#94), so it holds
         *  no capture. */
        this.markEpoch = 0;
        // 1.6.2: a disposal bumps it twice, at its start (enterDeath) and at its end.
        /** Recycle generation: bumped on dispose, used to invalidate stale scheduler closures and disposer handles. */
        this.gen = 0;
        /** Stable per-allocation id for introspection/devtools (1.1.5). Reassigned on each allocate-from-pool. */
        this.id = 0;

        /** Captured version at first .set() inside the current batch. */
        this.preBatchVersion = 0;
        /** batchEpoch that owns the capture; 0 = no capture. While the node is dying (flags 256) it holds the
         *  node's old flags instead, plus bit 512 = own cleanups started and bit 1024 = op 2 announced. */
        this.revertEpoch = 0;

        // Doubly-linked dependency list (this node depends on these sources).
        this.headDep = null;
        this.tailDep = null;
        // Doubly-linked subscriber list (these targets depend on this node).
        this.headSub = null;
        this.tailSub = null;

        // Owner Context Tree (Auto-Disposal of Nested Observers) -- 1.2.0.
        // An effect/computed created inside another effect/computed is "owned"
        // by it. When the owner re-runs or is disposed, owned children are
        // cascade-disposed before the new run. Plain signals are NOT adopted
        // (so lazy-allocation wrappers like lite-store survive owner re-runs).
        this.owner = null;
        this.prevOwned = null;
        this.nextOwned = null;
        this.firstOwned = null;

        // Pool free-list pointer. Also chains the pinned, scope-pinned and cut-teardown (dyingHead) lists.
        this.nextFree = null;
        // 1.3.0: Intrusive mark-stack pointer. markDownstream chains visited
        // nodes through this field instead of an external array, eliminating the
        // separate cache line + bounds-check on each push/pop. Always null
        // outside an active markDownstream sweep; cleared on pop and on dispose.
        this.nextMark = null;
    }
}

/**
 * Internal: a directed edge between a source node and a target node.
 * Pool-allocated, never GC'd.
 * @private
 */
class ReactiveLink {
    constructor() {
        this.source = null;
        this.target = null;

        this.prevDep = null;
        this.nextDep = null;
        this.prevSub = null;
        this.nextSub = null;

        this.nextFree = null;
    }
}

/**
 * Thrown when the registry would need to grow beyond its hard ceiling
 * (or {@link RegistryConfig.onCapacityExceeded} is `"throw"` and the pool is full).
 */
export class CapacityError extends Error {
    /**
     * @param {"nodes"|"links"} kind  Which pool was exhausted.
     * @param {number}          capacity  Capacity at the time of the error.
     */
    constructor(kind, capacity) {
        super(`CapacityError: ${kind} capacity (${capacity}) exceeded.`);
        this.name = "CapacityError";
        /** @type {"nodes"|"links"} */
        this.kind = kind;
        /** @type {number} */
        this.capacity = capacity;
    }
}

/**
 * Create an isolated reactive registry.
 *
 * Use this when you need multiple independent reactive graphs (e.g. one per
 * Twitch Extension viewer, one per worker, one per test). The top-level
 * helpers ({@link signal}, {@link effect}, ...) delegate to a single shared
 * default registry; call {@link setDefaultRegistry} to swap that for your own.
 *
 * @param {object} [config]
 * @param {number} [config.maxNodes=1024]            Initial node-pool capacity (ledger).
 * @param {number} [config.maxLinks=maxNodes*4]      Initial link-pool capacity (ledger).
 * @param {"eager"|"lazy"} [config.prealloc="eager"]
 *        Pool population strategy. `"eager"` constructs the full `maxNodes` /
 *        `maxLinks` pools up front -- deterministic latency, zero allocation
 *        inside any subsequent hot path (the contract for render loops, game
 *        ticks, and extension frame budgets), at the cost of a larger resident
 *        heap that every major GC traces. `"lazy"` treats the capacities as
 *        ledgers and constructs nodes/links on first demand, recycling through
 *        the free lists thereafter -- smaller heap, faster cold start, lighter
 *        GC marking, identical zero-GC steady state after warm-up. Choose eager
 *        for hard-real-time, lazy for footprint-sensitive or short-lived registries.
 * @param {"throw"|"grow"} [config.onCapacityExceeded="throw"]
 *        `"throw"` fails fast with a {@link CapacityError} when a pool is full.
 *        `"grow"` extends the pool on a free-list miss. Growth is chunked and
 *        incremental -- contiguous runs of up to 1024 links / 256 nodes per
 *        miss, not a single doubling burst -- so any one growth pause stays
 *        bounded; the capacity ledger still doubles (`stats()` semantics
 *        unchanged). Link growth is bounded by a hard ceiling of `maxLinks * 16`.
 *        Each chunk increments `stats().poolGrowths`.
 * @param {number} [config.maxFlushPasses=100]       Cycle-protection: max effect-queue
 *                                                   drain passes before throwing an
 *                                                   Error prefixed `"CycleError:"`.
 * @returns {Registry}
 */
/** The only config keys {@link createRegistry} recognizes. Anything else is
 *  rejected at construction with a did-you-mean hint (fail closed on an
 *  unverified state -- an unknown key is an error, never a silent ignore). */
const ALLOWED_KEYS = ["maxNodes", "maxLinks", "prealloc", "onCapacityExceeded", "maxFlushPasses"];

/** Ceiling on eager pool construction: `(maxNodes + maxLinks)` objects. A finite
 *  but absurd `maxNodes` (e.g. `1e9`, a plausible typo for `1e5`) that would
 *  otherwise OOM the process is refused BY NAME at construction rather than
 *  allocating forever. Only the `"eager"` path is bounded; `"lazy"` keeps its
 *  unbounded ledger. `1 << 24` == 16777216. */
const EAGER_CONSTRUCT_CEILING = 1 << 24;

/** C-RESET D-4: reason text for the notSettled() codes (index = code; 0 = settled). reset() and
 *  destroy() build `[lite-signal] <op>: graph not settled (<reason>)` from it at the throw site. */
const NOT_SETTLED_REASON = [
    "",
    "flush in progress",
    "batch in progress",
    "a computed / effect body is running",
    "a computed / effect body is running (untrack)",
    "dispose or reset in progress",
    "onGraphMutation listener running"
];

/**
 * Levenshtein edit distance between two short strings. Cold: called only on the
 * constructor error path, over the known option names, so its per-call array
 * allocation never touches any hot path.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function editDistance(a, b) {
    const m = a.length;
    const n = b.length;
    const prev = new Array(n + 1);
    const cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
        cur[0] = i;
        for (let j = 1; j <= n; j++) {
            const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
            let min = prev[j] + 1;
            if (cur[j - 1] + 1 < min) min = cur[j - 1] + 1;
            if (prev[j - 1] + cost < min) min = prev[j - 1] + cost;
            cur[j] = min;
        }
        for (let j = 0; j <= n; j++) prev[j] = cur[j];
    }
    return prev[n];
}

/**
 * The closest known config key to `key` within edit distance 2 (case-folded so
 * `preAlloc`/`MAXNODES` resolve), or null when nothing is close. Cold path only.
 * @param {string} key
 * @param {string[]} [keys=ALLOWED_KEYS] the known option names to match against
 * @returns {string|null}
 */
function suggestKey(key, keys = ALLOWED_KEYS) {
    const lk = key.toLowerCase();
    let best = null;
    let bestD = 3;
    for (let i = 0; i < keys.length; i++) {
        const d = editDistance(lk, keys[i].toLowerCase());
        if (d < bestD) { bestD = d; best = keys[i]; }
    }
    return bestD <= 2 ? best : null;
}

/** The only option keys restore() recognizes (A9 round 2, E2). Anything else is
 *  rejected with the same did-you-mean hint as createRegistry's config law. */
const RESTORE_KEYS = ["fnsById", "handles", "config"];
const RESTORE_HAS_OWN = Object.prototype.hasOwnProperty;
const RESTORE_K_SIGNAL = 1;
const RESTORE_K_SIGNAL_BOX = 2;
const RESTORE_K_COMPUTED = 3;
const RESTORE_K_COMPUTED_BOX = 4;
const RESTORE_K_EFFECT = 5;

/** A restorable node id (also every dep id and ownerId): an int in
 *  [1, 0x3FFFFFFF] (2^30 - 1). Snapshot ids start at 1, so 0, negatives,
 *  floats, NaN, non-numbers and anything past the cap fail closed. The cap
 *  (A9 round 3, maintainer ruling D-F) keeps every restored id a Smi on
 *  pointer-compressed V8 (31-bit Smi: a closure counter >= 2^30 boxes on every
 *  write). It does not bound the post-restore node-id counter: restore copies
 *  the snapshot's nextId (D-O, any int32 -- live's counter wraps by
 *  `(nodeSeq + 1) | 0`), so the rebuild continues exactly where live was. */
function restoreIdOk(x) {
    return typeof x === "number" && (x | 0) === x && x > 0 && x <= 0x3FFFFFFF;
}

/** Render a rejected snapshot field for a message without ever throwing
 *  (String() of a null-prototype object throws). Cold. */
function restoreShow(x) {
    return (x !== null && (typeof x === "object" || typeof x === "function")) ? "(" + typeof x + ")" : String(x);
}

/**
 * D-J (1.6.0): verify recorded positions form, per group, a permutation of
 * 0..n-1, where n is the group's member count. Entry e (0 <= e < count) puts
 * record rec[e] at position pos[e] in group group[e] (a record index). Shared
 * by subPos (group = the dep's source; n = its subscriber count) and ownerPos
 * (D-J6: group = the owner; n = its owned-child count). n entries,
 * every one in range and none twice = a permutation, so a gap reports as out
 * of range. Positions arrive validated as ints >= 0. Returns the prefix sums
 * base (length groupCount + 1): group g's members occupy [base[g], base[g + 1]).
 * Read-only, throws TypeError. Cold: one call per restore.
 * @private
 */
function restorePermCheck(group, pos, rec, count, groupCount, ids, label, noun, plural) {
    const base = new Int32Array(groupCount + 1);
    for (let e = 0; e < count; e++) base[group[e] + 1]++;
    for (let g = 0; g < groupCount; g++) base[g + 1] += base[g];
    const filled = new Uint8Array(count);
    for (let e = 0; e < count; e++) {
        const g = group[e], p = pos[e], n = base[g + 1] - base[g];
        if (p >= n) {
            throw new TypeError("[lite-signal] restore: " + label + " " + p + " out of range at index " + rec[e] +
                " (" + noun + " id " + ids[g] + " has " + n + " " + plural + ")");
        }
        const k = base[g] + p;
        if (filled[k] !== 0) {
            throw new TypeError("[lite-signal] restore: duplicate " + label + " " + p + " at index " + rec[e] + " (" + noun + " id " + ids[g] + ")");
        }
        filled[k] = 1;
    }
    return base;
}

/**
 * A9 round 2 (+ round 3): the ONE read-only pre-scan restore() runs over
 * snap.nodes before the first write (no createNode, no handle, no registry
 * state). Throws on: a null / non-object record; an id, dep id or ownerId that
 * is not an int in [1, 0x3FFFFFFF] (round 3 cap, D-F); a duplicate id; a
 * non-int32 version; non-int32 flags (round 3; undefined / NaN / "x" no longer
 * coerce to 0); an unknown kind; deps not an array; a missing or inherited
 * compute body (own properties of fnsById only); a signal with deps; a signal
 * with an owner (round 3: a signal is never owned); an effect used as a dep
 * source; a dangling dep on ANY record (dirty computeds included, E9); a missing,
 * self, signal-kind or cyclic owner (a dep cycle among clean computeds is NOT
 * refused, D-N: live emits one); D-J: a subPos that is missing, not an array, not
 * deps.length long, or holds a non-int / negative element (TypeError, checked
 * after the record's dep ids), then, per source, subPos values that are not a
 * permutation of 0..n-1 (TypeError: out of range / duplicate; after the dep
 * resolve, before the owner scans); D-J6: an ownerPos that is missing or not an
 * int >= -1 (TypeError, checked after the record's ownerId), then, after the
 * owner scans (so a missing / self / signal / cyclic owner keeps its own
 * error), an ownerPos that is not -1 on an unowned record or is -1 on an owned
 * one, and per owner, ownerPos values that are not a permutation of 0..n-1
 * (TypeError: out of range / duplicate). D-M (round 6): an evalVersion or
 * markEpoch that is missing or not an int32 (TypeError, after the flags); a
 * signal whose stamps are not both 0, an effect with evalVersion 0, a computed
 * whose evalVersion is 0 while its version is not (or the reverse), and a clean
 * bit other than `evalVersion !== 0 && ((markEpoch - evalVersion) | 0) <= 0`
 * (snapshot()'s own formula; TypeError). Negative stamps and stamps on either
 * side of gv are accepted (live reaches both). Every field the rebuild uses is copied
 * here, read once, so a getter cannot change it between check and use.
 * Cold: one call per restore, never on a hot path.
 * @private
 */
function restorePrescan(nodes, fnsById) {
    const count = nodes.length;
    const ids = new Int32Array(count);
    const kinds = new Uint8Array(count);
    const vers = new Int32Array(count);
    const evs = new Int32Array(count);         // D-M: recorded evalVersion
    const mes = new Int32Array(count);         // D-M: recorded markEpoch
    const clean = new Uint8Array(count);       // 1 = clean computed (wired, cache trusted)
    const hasErr = new Uint8Array(count);
    const seed = new Uint8Array(count);        // 1 = dirty, evaluated computed: seed value + version + stamps + error bit (D-I2, D-L)
    const ownerIds = new Int32Array(count);    // 0 = no owner
    const ownerIdx = new Int32Array(count);    // -1 = no owner
    const values = new Array(count);
    const fns = new Array(count);
    const depIds = new Array(count);
    const depIdx = new Array(count);
    const subPos = new Array(count);           // D-J: Int32Array per record, parallel to depIds
    let subE = 0;                              // total dep links = total subscriber slots
    const ownPos = new Int32Array(count);      // D-J6: position in the owner's child list; -1 = no owner
    let ownedN = 0;                            // owned records = total owned-child slots
    const byId = new Map();                    // validated int id -> record index

    // Scan A: per-record shape and int law.
    for (let i = 0; i < count; i++) {
        const rec = nodes[i];
        if (rec === null || typeof rec !== "object") {
            throw new TypeError("[lite-signal] restore: invalid record at index " + i);
        }
        const id = rec.id;
        if (!restoreIdOk(id)) {
            throw new TypeError("[lite-signal] restore: invalid id " + restoreShow(id) + " at index " + i);
        }
        if (byId.has(id)) throw new Error("[lite-signal] restore: duplicate id " + id);
        byId.set(id, i);
        ids[i] = id;
        const k = rec.kind;
        let kc = 0;
        if (k === "signal") kc = RESTORE_K_SIGNAL;
        else if (k === "signalBox") kc = RESTORE_K_SIGNAL_BOX;
        else if (k === "computed") kc = RESTORE_K_COMPUTED;
        else if (k === "computedBox") kc = RESTORE_K_COMPUTED_BOX;
        else if (k === "effect") kc = RESTORE_K_EFFECT;
        else throw new TypeError("[lite-signal] restore: unknown kind " + restoreShow(k) + " for id " + id);
        kinds[i] = kc;
        const v = rec.version;
        if (typeof v !== "number" || (v | 0) !== v) {
            throw new TypeError("[lite-signal] restore: invalid version " + restoreShow(v) + " at index " + i);
        }
        vers[i] = v;
        const fl = rec.flags; if (typeof fl !== "number" || (fl | 0) !== fl) throw new TypeError("[lite-signal] restore: invalid flags " + restoreShow(fl) + " at index " + i);
        // D-M (round 6): the recorded freshness stamps, each read ONCE. Any int32: a far floor is
        // negative and a stamp may sit modularly on either side of gv, both live-reachable. The
        // relations are the ones live keeps: a signal is never evaluated or marked; an effect
        // snapshot() accepts has finished a run; a computed is evaluated (evalVersion != 0) iff
        // its version moved off 0; the clean bit is exactly snapshot()'s formula.
        const ev = rec.evalVersion;
        if (typeof ev !== "number" || (ev | 0) !== ev) throw new TypeError("[lite-signal] restore: invalid evalVersion " + restoreShow(ev) + " at index " + i);
        const me = rec.markEpoch;
        if (typeof me !== "number" || (me | 0) !== me) throw new TypeError("[lite-signal] restore: invalid markEpoch " + restoreShow(me) + " at index " + i);
        if (kc <= RESTORE_K_SIGNAL_BOX) {
            if (ev !== 0) throw new TypeError("[lite-signal] restore: invalid evalVersion " + ev + " at index " + i + " (a signal is never evaluated: expected 0)");
            if (me !== 0) throw new TypeError("[lite-signal] restore: invalid markEpoch " + me + " at index " + i + " (a signal is never marked: expected 0)");
        } else if (kc === RESTORE_K_EFFECT) {
            if (ev === 0) throw new TypeError("[lite-signal] restore: invalid evalVersion 0 at index " + i + " (an effect has finished a run)");
        } else if ((ev === 0) !== (v === 0)) {
            throw new TypeError("[lite-signal] restore: invalid evalVersion " + ev + " at index " + i + " (version " + v + ": a computed is evaluated iff its version is not 0)");
        }
        const cl = rec.clean;
        if (cl !== (ev !== 0 && ((me - ev) | 0) <= 0)) {
            throw new TypeError("[lite-signal] restore: invalid clean " + restoreShow(cl) + " at index " + i + " (evalVersion " + ev + ", markEpoch " + me + ")");
        }
        evs[i] = ev; mes[i] = me;
        const d = rec.deps;
        if (!Array.isArray(d)) throw new TypeError("[lite-signal] restore: invalid deps at index " + i);
        const dl = d.length;
        if (dl !== 0 && kc <= RESTORE_K_SIGNAL_BOX) {
            throw new Error("[lite-signal] restore: " + k + " id " + id + " has deps (a signal has no sources)");
        }
        const dc = new Int32Array(dl);
        for (let j = 0; j < dl; j++) {
            const x = d[j];
            if (!restoreIdOk(x)) {
                throw new TypeError("[lite-signal] restore: invalid dep id " + restoreShow(x) + " at index " + i);
            }
            dc[j] = x;
        }
        depIds[i] = dc;
        // D-J: subPos[j] = dep link j's position in its source's subscriber list. Required on
        // every record ([] for a signal); length and each element read ONCE into the copy the
        // rebuild uses; checked after the dep ids so a bad dep id keeps its own error.
        const sp = rec.subPos;
        if (!Array.isArray(sp) || sp.length !== dl) throw new TypeError("[lite-signal] restore: invalid subPos at index " + i);
        const pc = new Int32Array(dl);
        for (let j = 0; j < dl; j++) {
            const x = sp[j];
            if (typeof x !== "number" || (x | 0) !== x || x < 0) {
                throw new TypeError("[lite-signal] restore: invalid subPos " + restoreShow(x) + " at index " + i);
            }
            pc[j] = x;
        }
        subPos[i] = pc;
        subE += dl;
        const o = rec.ownerId;
        if (o === null || o === undefined) {
            ownerIds[i] = 0;
        } else if (!restoreIdOk(o)) {
            throw new TypeError("[lite-signal] restore: invalid ownerId " + restoreShow(o) + " at index " + i);
        } else {
            ownerIds[i] = o;
            if (kc <= RESTORE_K_SIGNAL_BOX) throw new Error("[lite-signal] restore: " + k + " id " + id + " has an owner (a signal is never owned)");
            ownedN++;
        }
        // D-J6: ownerPos = this record's position in its owner's child list, -1 = no owner (the
        // ownerIdx encoding). Required on every record, read ONCE, after the ownerId checks; -1
        // iff unowned and the per-owner permutation are checked after the owner scans (Scan C2).
        const op = rec.ownerPos;
        if (typeof op !== "number" || (op | 0) !== op || op < -1) {
            throw new TypeError("[lite-signal] restore: invalid ownerPos " + restoreShow(op) + " at index " + i);
        }
        ownPos[i] = op;
        if (kc >= RESTORE_K_COMPUTED) {
            // Own properties only: an inherited "toString" (or any prototype key) is never a body.
            const fn = (fnsById !== undefined && RESTORE_HAS_OWN.call(fnsById, id)) ? fnsById[id] : undefined;
            if (typeof fn !== "function") {
                throw new Error("[lite-signal] restore: missing fn for id " + id + " (" + k + ")");
            }
            fns[i] = fn;
            if (kc !== RESTORE_K_EFFECT && cl) {
                clean[i] = 1;
                if ((fl & 16 /* FLAG_HAS_ERROR */) !== 0) hasErr[i] = 1;
            } else if (kc !== RESTORE_K_EFFECT && v !== 0) {
                seed[i] = 1;   // D-I2 / D-L: dirty, evaluated (version 0 = never): seed value + version + stamps + error bit
                if ((fl & 16 /* FLAG_HAS_ERROR */) !== 0) hasErr[i] = 1;
            }
        }
        values[i] = rec.value;
    }

    // Scan B: every dep and owner resolves; structural kinds. D-J: flatten (source, position, record) per link.
    const sGroup = new Int32Array(subE), sPos = new Int32Array(subE), sRec = new Int32Array(subE);
    let se = 0;
    for (let i = 0; i < count; i++) {
        const dc = depIds[i];
        const dl = dc.length;
        const di = new Int32Array(dl);
        for (let j = 0; j < dl; j++) {
            const s = byId.get(dc[j]);
            if (s === undefined) {
                throw new Error("[lite-signal] restore: dep id " + dc[j] + " missing for id " + ids[i]);
            }
            if (kinds[s] === RESTORE_K_EFFECT) {
                throw new Error("[lite-signal] restore: dep id " + dc[j] + " of id " + ids[i] + " is an effect (an effect is never a source)");
            }
            di[j] = s;
            sGroup[se] = s; sPos[se] = subPos[i][j]; sRec[se] = i; se++;
        }
        depIdx[i] = di;
        const oid = ownerIds[i];
        if (oid === 0) { ownerIdx[i] = -1; continue; }
        const oi = byId.get(oid);
        if (oi === undefined) {
            throw new Error("[lite-signal] restore: owner id " + oid + " missing for id " + ids[i]);
        }
        if (oi === i) throw new Error("[lite-signal] restore: id " + ids[i] + " owns itself");
        if (kinds[oi] <= RESTORE_K_SIGNAL_BOX) {
            throw new Error("[lite-signal] restore: owner id " + oid + " of id " + ids[i] + " is a signal (only a computed or an effect owns)");
        }
        ownerIdx[i] = oi;
    }

    // Scan B2 (D-J): per source, the recorded subscriber positions are a permutation 0..n-1.
    const subBase = restorePermCheck(sGroup, sPos, sRec, subE, count, ids, "subPos", "source", "subscribers");

    // Scan C: owner chains are acyclic. 1 = on the current walk, 2 = proven to reach a root. O(N), bounded by count.
    const mark = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
        if (mark[i] !== 0) continue;
        let j = i, steps = 0;
        while (j !== -1 && mark[j] === 0) {
            mark[j] = 1;
            j = ownerIdx[j];
            if (++steps > count) throw new Error("[lite-signal] restore: owner chain from id " + ids[i] + " exceeds the snapshot");
        }
        if (j !== -1 && mark[j] === 1) throw new Error("[lite-signal] restore: owner cycle through id " + ids[j]);
        j = i;
        while (j !== -1 && mark[j] === 1) { mark[j] = 2; j = ownerIdx[j]; }
    }

    // Scan C2 (D-J6): ownerPos is -1 iff the record has no owner; per owner, the recorded
    // positions are a permutation 0..n-1. ownOrder lists each owner's children in list order.
    const oGroup = new Int32Array(ownedN), oPos = new Int32Array(ownedN), oRec = new Int32Array(ownedN);
    let oe = 0;
    for (let i = 0; i < count; i++) {
        const oi = ownerIdx[i], p = ownPos[i];
        if (oi === -1) {
            if (p !== -1) throw new TypeError("[lite-signal] restore: invalid ownerPos " + p + " at index " + i + " (no owner: expected -1)");
            continue;
        }
        if (p === -1) throw new TypeError("[lite-signal] restore: invalid ownerPos -1 at index " + i + " (owned by id " + ids[oi] + ")");
        oGroup[oe] = oi; oPos[oe] = p; oRec[oe] = i; oe++;
    }
    const ownBase = restorePermCheck(oGroup, oPos, oRec, ownedN, count, ids, "ownerPos", "owner", "owned children");
    const ownOrder = new Int32Array(ownedN);
    for (let e = 0; e < ownedN; e++) ownOrder[ownBase[oGroup[e]] + oPos[e]] = oRec[e];

    return { count, ids, kinds, vers, evs, mes, clean, hasErr, seed, ownerIdx, values, fns, depIdx, subPos, subBase, subE, ownBase, ownOrder };
}

/**
 * Render a rejected value for an error message, e.g. `42 (number)`.
 * Cold: this runs only on a throw path, never on any hot path. `String(symbol)`
 * throws, so symbols are stringified defensively.
 * @param {*} v
 * @returns {string}
 */
function received(v) {
    return (typeof v === "symbol" ? v.toString() : String(v)) + " (" + typeof v + ")";
}

/**
 * Validate that a numeric option is a finite integer >= 1. Cold: constructor
 * error path only. Throws a {@link TypeError} prefixed `createRegistry: "<name>"`.
 * @param {*} v
 * @param {string} name
 */
function requirePositiveInt(v, name) {
    if (!Number.isInteger(v) || v < 1) {
        throw new TypeError(
            'createRegistry: "' + name + '" must be a finite integer >= 1, received ' + received(v) + '.'
        );
    }
}

export function createRegistry(config) {
    const NODE_PTR = Symbol("node_ptr");
    const NODE_GEN = Symbol("node_gen");

    // --- 1.4.5 backport: createRegistry input validation (all cold, constructor-only).
    // Config-shape gate: accept `undefined` or a non-null, non-array object; reject
    // `null`, primitives and arrays BY NAME rather than dying later on `config.maxNodes`
    // or an internal `nextFree` read (fail closed on an unverified state).
    if (config !== undefined && (config === null || typeof config !== "object" || Array.isArray(config))) {
        throw new TypeError(
            'createRegistry: "config" must be a plain object or undefined, received ' + received(config) + '.'
        );
    }
    if (config !== undefined) {
        // Per-option validation BY NAME -- a bad value throws `createRegistry: "<option>"`
        // at construction, not a delayed internal TypeError on first use.
        if (config.maxNodes !== undefined) requirePositiveInt(config.maxNodes, "maxNodes");
        if (config.maxLinks !== undefined) requirePositiveInt(config.maxLinks, "maxLinks");
        if (config.maxFlushPasses !== undefined) requirePositiveInt(config.maxFlushPasses, "maxFlushPasses");
        if (config.prealloc !== undefined && config.prealloc !== "eager" && config.prealloc !== "lazy") {
            throw new TypeError(
                'createRegistry: "prealloc" must be "eager" or "lazy", received ' + received(config.prealloc) + '.'
            );
        }
        if (config.onCapacityExceeded !== undefined && config.onCapacityExceeded !== "throw" && config.onCapacityExceeded !== "grow") {
            throw new TypeError(
                'createRegistry: "onCapacityExceeded" must be "throw" or "grow", received ' + received(config.onCapacityExceeded) + '.'
            );
        }
        // Unknown-key rejection with a did-you-mean hint (`preAlloc` -> `prealloc`,
        // `maxNods` -> `maxNodes`). Own enumerable keys only; cold path.
        const badKeys = Object.keys(config);
        for (let bi = 0; bi < badKeys.length; bi++) {
            const bk = badKeys[bi];
            if (ALLOWED_KEYS.indexOf(bk) === -1) {
                const hint = suggestKey(bk);
                throw new TypeError(
                    'createRegistry: "' + bk + '" is not a recognized option' +
                    (hint !== null ? ' (did you mean "' + hint + '"?)' : '') +
                    '. Allowed: ' + ALLOWED_KEYS.join(", ") + '.'
                );
            }
        }
    }
    // --- end 1.4.5 backport.

    var currentNodesCapacity = (config !== undefined && config.maxNodes !== undefined) ? config.maxNodes : 1024;
    var currentLinkCapacity = (config !== undefined && config.maxLinks !== undefined) ? config.maxLinks : currentNodesCapacity * 4;
    const policy = (config !== undefined && config.onCapacityExceeded !== undefined) ? config.onCapacityExceeded : "throw";
    const maxFlushPasses = (config !== undefined && config.maxFlushPasses !== undefined) ? config.maxFlushPasses : 100;
    const maxLinkLimit = currentLinkCapacity * 16;

    // Lazy pool population (P1): maxNodes / maxLinks are capacity ledgers,
    // not eager construction counts. Nodes/links are constructed on first
    // demand and recycled through the free lists thereafter -- the zero-GC
    // steady state is identical after warm-up, but the heap no longer carries
    // never-used live objects for every major GC to mark.
    const prealloc = (config !== undefined && config.prealloc !== undefined) ? config.prealloc : "eager";
    // Eager-construction ceiling (cold): `"eager"` builds `(maxNodes + maxLinks)`
    // objects up front; a finite-but-absurd capacity (e.g. `1e9`) would OOM the
    // process with an uncatchable SIGABRT, not a throw. Refuse BY NAME before
    // allocating. Named for the larger driver. `"lazy"` keeps its unbounded ledger.
    if (prealloc === "eager" && (currentNodesCapacity + currentLinkCapacity) > EAGER_CONSTRUCT_CEILING) {
        const driver = currentLinkCapacity > currentNodesCapacity ? "maxLinks" : "maxNodes";
        throw new TypeError(
            'createRegistry: "' + driver + '" eager construction of ' +
            (currentNodesCapacity + currentLinkCapacity) + ' objects (maxNodes ' +
            currentNodesCapacity + ' + maxLinks ' + currentLinkCapacity + ') exceeds the ceiling of ' +
            EAGER_CONSTRUCT_CEILING + '. Use prealloc:"lazy" for an unbounded on-demand ledger, ' +
            'or lower the capacity.'
        );
    }
    const nodePool = [];
    var freeNodeHead = null;
    // Node pool: one array for the eager block, then segments of 256, 512 .. 16384 slots, filled 256 nodes at a time (the
    // arrays of 16384 slots go to large-object space, LEDGER #140). `seg` = the segment being filled. Links have no array:
    // each one is on the free list or in its target's dep list.
    var seg = null;
    var freeLinkHead = null;
    nodePoolLen = 0;
    linkPoolLen = 0;
    segN = 0;
    segCap = 256;
    if (prealloc === "eager") {
        const n0 = new ReactiveNode();
        const nc = [n0];
        let prevN = n0;
        for (let i = 1; i < currentNodesCapacity; i++) { const n = new ReactiveNode(); nc.push(n); prevN.nextFree = n; prevN = n; }
        nodePool.push(nc);
        nodePoolLen = currentNodesCapacity;
        freeNodeHead = n0;
        const l0 = new ReactiveLink();
        let prevL = l0;
        for (let i = 1; i < currentLinkCapacity; i++) { const l = new ReactiveLink(); prevL.nextFree = l; prevL = l; }
        linkPoolLen = currentLinkCapacity;
        freeLinkHead = l0;
    }

    var activeNodes = 0;
    var activeLinks = 0;
    var statSignals = 0;
    var statComputeds = 0;
    var statEffects = 0;
    // 1.4: cumulative lifecycle counters for churn-rate observability (lite-devtools
    // / lite-studio derive allocationRate, poolReuseRate, avg node lifetime from these).
    // Monotonic across the registry's life; zeroed only by destroy() (reset() keeps them and
    // adds its disposals to totalDisposals: C-RESET D-1). Three integer
    // bumps at existing chokepoints -- no new node fields, no hot-path cost.
    var statTotalAllocations = 0;   // bumped for each node taken (pool pop OR fresh build)
    var statTotalDisposals = 0;     // bumped at the end of every node's teardown
    var statPoolGrowths = 0;        // bumped when a node/link chunk pushes capacity past its ledger

    const effectQueueA = [];
    const effectQueueB = [];
    var activeQueue = effectQueueA;
    var activeQueueLen = 0;
    var isQueueA = true;

    // 0 is reserved for "unset" (evalVersion / markEpoch stamps): the read.set / boxSet bumps skip it via `|| 1` (F29).
    var globalVersion = 1;
    var batchEpoch = 1;
    var currentObserver = null;           // tracking context: whose reads link deps
    var currentOwner = null;              // lifecycle context: who owns nodes created now
    var activeObserverCurrentDep = null;
    var batchDepth = 0;
    // A1 cursor-repair log (F15; b215 shape A, LEDGER #20 / #33): each frame (executeEffect /
    // refreshComputed / severStale) saves the outer re-tracking cursor in a LOCAL (savedCur) on
    // entry and restores it on exit, so the common path writes no memory per frame. While
    // cursorDepth > 1, repairCursor appends an entry for every spliced link that is not the live cursor
    // (repaired in place) and whose target is not currentObserver (the live frame; an entry no saved cursor matches
    // is inert), and dropCursors one per dep link of a dying node other than currentObserver: an entry
    // (link, replacement, cursorDepth) inline (D-b216-1: a call there would be a new stack-overflow
    // site). A frame's restore reads fixLen: 0 takes
    // savedCur as is; otherwise the cold arm applies the log through fixCursor, and
    // a depth-0 restore clears the log (fixLen = 0) with no call (at depth 0 there is no outer
    // frame and the live cursor is always null). An entry applies only to frames below the depth
    // it was logged at. Holds links and Smi depths only; preallocated to 48 slots (16 entries),
    // grows only by appending at index === length (stays packed), is cleared (fixLen = 0) at a
    // k === 1 restore in fixCursor, and is trimmed back to 48 slots by destroy() / reset()
    // (shrinking keeps it packed). Slots at index >= fixLen are never read.
    // cursorDepth is a Smi and balanced on every exit path: every push sits right before a
    // `try` whose `finally` pops; a frame's `finally` pops before its first call (K2, AUD-F G1),
    // and the epilogue severTail runs through severStale, which pushes its own depth and pops it
    // in its own `finally`. destroy() and reset() refuse while any frame is in flight (C-RESET D-4), so they
    // never see cursorDepth !== 0; destroy() trims the log to 48 slots, nulls them and clears fixLen; reset() trims it.
    // fixLen and fixCursor are declared at the END of createRegistry (LEDGER #70: a binding
    // added here would shift every later context slot).
    const fixLog = [];
    for (let i = 0; i < 48; i++) fixLog.push(null);
    var cursorDepth = 0;
    // A1.8 (S2): slots of nodes disposed while RUNNING (FLAG_COMPUTING). A suspended frame
    // may still hold such a node as its saved observer/owner; recycling the slot before
    // every frame has unwound would re-seat a stranger. F15 as amended by F-b224-1: released into
    // the free list at the node's own frame / cleanup-arm exit (unpinOwn), when the last scope owning it closes
    // (via scopePinHead), or at depth 0 when no arm or scope is open (releasePinned).
    var pinnedHead = null;
    // D-b183-3 (Q-E1-1): the owners of the runWithOwner scopes open right now, innermost last. Such an
    // owner is usually idle, so without a pin its slot goes to the free list at dispose and a frame
    // that saved it restores a recycled node. teardown pins it (scopeOwned -> scopePinHead, SG2);
    // unpinScope releases it when the last scope owning it closes, releasePinned only at scopeDepth === 0. Pushed and popped only by runWithOwner; each slot is nulled on pop.
    // Smi (bounded by the JS stack).
    const scopeOwners = [];
    var scopeDepth = 0;

    // -- Node identity + observer-lifecycle introspection (ported from 1.1.5) --
    var nodeSeq = 1 | 0;
    var lifecycleCount = 0 | 0;
    const lifecycleMap = new WeakMap();
    // A5a (F7 / DIV-D3): lifecycleMap maps node -> entry {head, tail}, a FIFO list of independent
    // registrations reg {onConnect, onDisconnect, phase, live, prev, next}. A fire walks the list and
    // drives each live reg's phase (0 = disconnected, 1 = connected) to the node's state, calling the
    // matching callback on each 0->1 / 1->0 step. A reg added during a fire was born in the target
    // phase, so that fire skips it; an off() clears `live` at once (EventTarget semantics). Every
    // callback runs in its own try/catch: one error is rethrown as-is, >= 2 become an AggregateError
    // in registration order (only the error path allocates); inside a disposal the onDisconnect errors go
    // one by one into the disposal's list instead (edgeGone).
    // LEDGER #45: returns true when the hook disposed either endpoint (gen moved), i.e. the new
    // edge is gone; allocateLink then skips op 3. Only a boolean crosses the call (cold path).
    function fireConnect(source, target) {
        const e = lifecycleMap.get(source);
        if (e === undefined) return false;
        // A1.6: #30 gen-safe restore -- a callback that disposes the observer does not re-seat it.
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        const sg = source.gen, tg = target.gen;
        currentObserver = null;
        let threw = false, err0 = undefined, errs = null;
        // A dispose of `source` inside a callback ends the walk (its gen moved).
        for (let r = e.head; r !== null && source.gen === sg; r = r.next) {
            if (!r.live || r.phase !== 0 || source.headSub === null) continue;
            r.phase = 1;
            const f = r.onConnect;
            if (f === undefined) continue;
            try { f(); } catch (err) {
                if (!threw) { err0 = err; threw = true; }
                else if (errs === null) errs = [err0, err];
                else errs.push(err);
            }
        }
        currentObserver = (po !== null && po.gen === pg) ? po : null;
        if (threw) {
            // LEDGER #46: a throwing onConnect leaves the edge live; announce it ONCE before the error
            // propagates, unless a hook removed an endpoint (#45). A throwing op-3 listener here
            // replaces the error.
            if (mutationHook !== null && source.gen === sg && target.gen === tg) mutationHook(3, source.id, target.id);
            if (errs === null) throw err0;
            throw new AggregateError(errs, "observeObservers: onConnect callbacks threw");
        }
        return source.gen !== sg || target.gen !== tg;
    }
    // collectDisconnect runs the onDisconnect callbacks and adds their errors to `errs` (null = none) in throw order, by
    // index as in a teardown. A disposal uses that list as it is (edgeGone); outside one fireDisconnect throws it.
    function collectDisconnect(node, errs) {
        const e = lifecycleMap.get(node);
        if (e === undefined) return errs;
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        const g = node.gen;
        currentObserver = null;
        for (let r = e.head; r !== null && node.gen === g; r = r.next) {
            if (!r.live || r.phase !== 1 || node.headSub !== null) continue;
            r.phase = 0;
            const f = r.onDisconnect;
            if (f === undefined) continue;
            try { f(); } catch (err) {
                if (errs === null) errs = [err]; else errs[errs.length] = err;
            }
        }
        // Restored on every path (each callback is caught above), as the 1.5 try/finally did.
        currentObserver = (po !== null && po.gen === pg) ? po : null;
        return errs;
    }
    function fireDisconnect(node) {
        const errs = collectDisconnect(node, null);
        if (errs === null) return;
        if (errs.length === 1) throw errs[0];
        throw new AggregateError(errs, "observeObservers: onDisconnect callbacks threw");
    }
    // LEDGER #40: the node object is pooled, so its lifecycleMap entry would outlive the handle
    // and hand its hooks to the slot's next resident. Cold: teardown / destroy call it only
    // while some registration is live (lifecycleCount !== 0).
    function dropLifecycleHooks(node) {
        const e = lifecycleMap.get(node);
        if (e === undefined) return;
        // A5a (F-a): kill every reg, so an off handle the user keeps (never called) does not
        // retain its callbacks -- or, through reg.next, a later reg's -- once the node is gone.
        // next / prev stay: a fire walking this list stops on its gen check (both callers bump
        // node.gen right after this call), and the dead shells they reach hold no callbacks.
        for (let r = e.head; r !== null; r = r.next) {
            r.onConnect = undefined;
            r.onDisconnect = undefined;
            r.live = false;
        }
        lifecycleMap.delete(node);
        lifecycleCount = (lifecycleCount - 1) | 0;
    }
    var isFlushing = false;

    const flushErrorBuffer = [];
    var flushErrorCount = 0;

    // === L1 * GRAPH TOPOLOGY ======================================
    // Owns the ReactiveLink pool and the dep/sub lists. Pure edge mechanics:
    // INVARIANT -- must never touch node.owner / firstOwned.

    // --- HYBRID ALLOCATOR -----------------------------------------

    /**
     * Establish (or reuse) a dependency link from `source` -> `target`.
     *
     * Fast path: cursor match (re-tracking same dep at same position) -- O(1), no allocation.
     * Mid path: O(1) tailSub dedup (1.1.4 rewrite) -- divergent retracking stays O(N) overall,
     *           not O(N^2).
     * Cold path: pool exhausted -> grow or throw per policy.
     *
     * SEVER-FIRST: on a cursor-miss divergence the unmatched dep tail is freed
     * BEFORE any new link is allocated, so peak link usage never exceeds steady
     * state (zero pool debt) and a divergent re-track cannot trigger mid-compute
     * pool growth under tight maxLinks + "throw".
     *
     * EDGE NOTE: a node that reads the SAME source twice within one body, with a
     * nested computed that also reads that source evaluated in between, retains
     * one redundant link per intervening observer for the node's lifetime. Value-
     * correct, bounded (does not grow across re-tracks), and reclaimed on dispose.
     *
     * @private
     */
    // --- Graph-mutation hook (1.2.1 keystone prototype) ---------------------
    // Live-entry stack, any-order off; the newest live entry is active and `mutationHook`
    // mirrors its wrapper (null = none, or a `null` "clear" entry on top). Every fire point
    // is `if (mutationHook !== null)` -- branch-predicted free when absent, allocation-free
    // when present (opcode + two int args). Enables push-based devtools (watchGraph) and the
    // recompute profiler. Opcodes: 1 node-create, 2 node-dispose, 3 link-add,
    // 4 link-remove, 5 recompute.
    var mutationHook = null;
    // D-B2 (1.6.0): listeners currently running. Only the wrapper below touches it, so it
    // exists only while a listener is registered; snapshot() refuses while it is > 0. Smi
    // (bounded by the JS stack). Fire points are unchanged: they call the wrapper.
    var hookDepth = 0;
    // A5b / DIV-F9 (1.6.0): registration stack, newest on top. Entry = {w, below, above, live};
    // off() unlinks its own entry in any order (a dead entry never comes back) and, when it
    // was the top, re-points mutationHook at the next live entry below. Cold path only.
    var hookTop = null;
    function onGraphMutation(fn) {
        if (fn !== null && typeof fn !== "function") throw new TypeError("onGraphMutation: listener must be a function or null");
        const w = fn === null ? null : (op, a, b) => {
            hookDepth++;
            try { fn(op, a, b); } finally { hookDepth--; }
        };
        return hookPush(w);
    }
    // Separate function so the off closure's context holds only its entry, never the
    // listener: a held off retains nothing once it has run (w / below / above nulled).
    function hookPush(w) {
        const e = {w: w, below: hookTop, above: null, live: true};
        if (hookTop !== null) hookTop.above = e;
        hookTop = e;
        mutationHook = w;
        return () => {
            if (!e.live) return;
            e.live = false;
            const below = e.below, above = e.above;
            if (below !== null) below.above = above;
            if (above !== null) above.below = below;
            else { hookTop = below; mutationHook = below === null ? null : below.w; }
            e.w = null; e.below = null; e.above = null;
        };
    }

    function allocateLink(source, target) {
        // Eligibility gate (restored from 1.1.5): an observer disposed mid-run (self-dispose, or
        // an outer observer torn down while suspended) has no kind bit left: flags 0, or 256
        // (FLAG_DYING) while its teardown is open or was cut short. Linking would splice a dead,
        // pool-bound node back into source's subscriber list -- a phantom edge. Cold path only.
        if ((target.flags & 3 /* FLAG_COMPUTED | FLAG_EFFECT */) === 0) return null;

        // SEVER-FIRST (A1.3): the walk is severTail's list-consistent one. A lifecycle
        // callback inside it may dispose `target` or `source`, and may recycle the slot
        // into a new resident (flags non-zero again), so re-check by GEN, not flags (cold:
        // mismatch path only) before linking.
        if (activeObserverCurrentDep !== null) {
            const sg = source.gen, tg = target.gen;
            severTail(target);
            if (source.gen !== sg || target.gen !== tg) return null;
        }

        // O(1) same-pass dedup (ported from 1.1.3): replaces the O(N) prefix scan
        // that made divergent re-tracking O(N^2). If this source was already
        // linked to this target during THIS pass, its sub-list tail points at us.
        const lastSub = source.tailSub;
        if (lastSub !== null && lastSub.target === target) return;

        let link;
        if (freeLinkHead === null) {
            if (policy === "throw" && linkPoolLen >= currentLinkCapacity) throw new CapacityError("links", currentLinkCapacity);
            // Incremental growth (P0): construct links on a free-list miss instead
            // of doubling with an eager construction burst. The capacity LEDGER
            // still doubles (stats() / ceiling semantics are unchanged) -- only the
            // physical allocation is amortized. Eliminates multi-ms pauses in hot loops.
            if (linkPoolLen >= maxLinkLimit) throw new CapacityError("links", maxLinkLimit);
            // Chunked refill (P1 rev2): construct a CONTIGUOUS run of links on a
            // miss. Restores eager-pool heap locality for traversal-heavy graphs
            // (lazy one-at-a-time construction interleaves pool objects with
            // user allocations and costs 10-25% on dynamic/large-graph shapes)
            // while keeping pauses bounded (~chunk x ~0.5us) and startup lazy.
            let limit = (policy === "throw") ? currentLinkCapacity : maxLinkLimit;
            let chunk = limit - linkPoolLen;
            if (chunk > 1024) chunk = 1024;
            link = new ReactiveLink();
            let head = null;
            for (let i = 1; i < chunk; i++) {
                const l = new ReactiveLink();
                l.nextFree = head;
                head = l;
            }
            freeLinkHead = head;   // a stack overflow up to here changes no pool state
            linkPoolLen += chunk;
            if (linkPoolLen > currentLinkCapacity) {
                let doubled = currentLinkCapacity;
                while (doubled < linkPoolLen) doubled *= 2;
                // The `> maxLinkLimit` arm is provably unreachable, retained as a clamp.
                // Proof: maxLinkLimit === initialLinkCapacity * 16, currentLinkCapacity is
                // only ever assigned a power-of-2 multiple of that same initial capacity,
                // so 16x is ON the doubling chain (m, 2m, 4m, 8m, 16m). The guard above
                // (`linkPoolLen >= maxLinkLimit -> CapacityError`) plus the chunk math
                // (`chunk = limit - linkPoolLen`) cap linkPoolLen AT maxLinkLimit,
                // so `doubled` terminates at exactly 16m and can never exceed it.
                /* c8 ignore next -- unreachable clamp; see proof above + COVERAGE-NOTES.md */
                currentLinkCapacity = doubled > maxLinkLimit ? maxLinkLimit : doubled;
                statPoolGrowths++;   // 1.4: link capacity ledger crossed
            }
        } else {
            link = freeLinkHead;
            freeLinkHead = link.nextFree;
            link.nextFree = null;
        }
        activeLinks = (activeLinks + 1) | 0;

        link.source = source;
        link.target = target;

        link.nextSub = null;
        link.prevSub = source.tailSub;
        const _was0 = lifecycleCount !== 0 && source.headSub === null;   // 0->1 detect (pre-link)
        if (source.tailSub !== null) source.tailSub.nextSub = link;
        else source.headSub = link;
        source.tailSub = link;

        let tail = target.tailDep;
        link.prevDep = tail;
        link.nextDep = null;
        if (tail !== null) tail.nextDep = link;
        else target.headDep = link;
        target.tailDep = link;
        // A1.5 (S1): onConnect runs only once the edge is in BOTH lists, so a callback that
        // disposes `source` (or `target`) unlinks a whole edge. Op order stays connect, op 3;
        // op 3 fires only for an edge that survived the hook (#45: a hook-removed edge emits none).
        if (_was0 && fireConnect(source, target)) return;
        if (mutationHook !== null) mutationHook(3, source.id, target.id);
    }

    /** Return a link to the free pool and unlink it from the source's sub list. @private */
    function freeLink(link, target, source) {
        // The only caller, severTail, passes a LIVE link: `source === link.source`,
        // `target === link.target` (teardown unlinks a dying node's links itself). The 1.3.x
        // `link.source !== null ? ... : -1` guards existed only to survive a cursor
        // dangling at an already-freed link -- a state teardown's CURSOR REPAIR now
        // makes unreachable. Reading the params directly is equivalent and branch-free.
        const pSub = link.prevSub;
        const nSub = link.nextSub;
        if (pSub !== null) pSub.nextSub = nSub; else source.headSub = nSub;
        if (nSub !== null) nSub.prevSub = pSub; else source.tailSub = pSub;

        link.source = null;
        link.target = null;
        link.prevDep = null;
        link.nextDep = null;
        link.prevSub = null;
        link.nextSub = null;

        link.nextFree = freeLinkHead;
        freeLinkHead = link;
        activeLinks = (activeLinks - 1) | 0;
        // Op 4 fires once the edge is gone and pooled (ARG-E1, F8): a throwing listener cannot
        // strand a half-freed link, and nothing below reads `link`, so a listener that disposes
        // either end cannot double-free it.
        if (mutationHook !== null) fireOp4(source, target);
        // 1->0 fires LAST (A1 r2): the link is already back in the pool, so a throwing
        // onDisconnect cannot strand it half-freed (out of every list, never pooled).
        if (lifecycleCount !== 0 && source.headSub === null) fireDisconnect(source);
    }

    /**
     * Free any tail links not visited during the current re-tracking pass.
     * Called from executeEffect / pullComputed after the body returns: anything
     * still reachable from `activeObserverCurrentDep` is a stale dep from the
     * previous run and gets returned to the pool.
     * @private
     */
    function severTail(node) {
        // List-consistent walk (A1.3, F13): every stale link is unlinked from the dep list
        // BEFORE freeLink runs user code (op-4 hook, onDisconnect), and the walk pointer IS
        // the live cursor, so a callback that disposes a later stale dep's source moves the
        // walk via repairCursor instead of leaving it on a freed link. Order (head -> tail)
        // of op 4 and the 1->0 callbacks is unchanged.
        let stale = activeObserverCurrentDep;
        while (stale !== null) {
            const p = stale.prevDep, n = stale.nextDep;
            if (p !== null) p.nextDep = n; else node.headDep = n;
            if (n !== null) n.prevDep = p; else node.tailDep = p;
            activeObserverCurrentDep = n;
            freeLink(stale, node, stale.source);
            stale = activeObserverCurrentDep;
        }
    }

    /**
     * Frame-epilogue sever (A1 r2; K2 + F5, AUD-F G1: was severTailFrame). The calling frame
     * (executeEffect / refreshComputed) has ALREADY unwound when it calls this -- S9 stamp,
     * COMPUTING cleared, observer / owner / cursor restored, no call before any of them -- so
     * nothing it set is stranded if this throws or overflows. `stale` is the frame's live
     * cursor at its end: the first link its run did not re-visit (non-null; the caller tests).
     * The stale-tail walk runs user code (op-4 hook, onDisconnect), so this re-enters the frame
     * as the walk always saw it: cursor push: savedCur = the outer cursor (both callers restored the
     * live cursor one statement earlier, no user code between), cursorDepth = d + 1, so a disposal
     * under the walk that hits savedCur is logged (repairCursor / dropCursors) and applied at this call's restore, while
     * a nested frame saves the walk's cursor in its own local; live
     * cursor = stale, observer = owner = node, FLAG_COMPUTING set last before
     * the `try` (G1-a: markDownstream marks or absorbs a walk callback's write exactly as
     * inside the body, and a re-run of the node is a CycleError). The `finally` unwinds on both arms.
     * Throw arm only (F5): the throw skips the frame's stale-read tail (effectTail /
     * computedRunTail), so a pending FLAG_STALE_READ is consumed here, after the unwind: an
     * effect through requeueStaleEffect (D-b195-2 (a): re-queued with evalVersion 0 (G1-b),
     * drained at once outside any flush and batch; the re-run's error, if any, replaces the
     * walk's), a computed by the flag clear + the far floor (its next read re-runs it). Links
     * not yet severed stay in the dep list (still consistent): at worst one extra run, then the
     * next re-track severs them.
     * Zero-box: the call takes only (node, stale). `g` is this frame's own gen snapshot; the
     * caller's savedGen (a per-slot int32 that reaches 2^30 and more on a churned slot, so it
     * would box as an argument) never crosses the call.
     * The COMPUTING clear keeps the frames' gen guard: a node disposed during the walk was
     * COMPUTING, so teardown pinned its slot with flags 0, and a pin is released at its own frame / cleanup-arm exit, when the last scope owning it closes, or at depth 0 when no arm or scope is open
     * (F15 as amended by F-b224-1); this frame's own release (R7a, below) runs after the guard.
     * The guard keeps "no write to a slot whose gen moved" literal, on a cold path.
     * R7a (F-b224-1): a walk that disposed the node and then threw skips the callers' releases
     * (refreshComputed's unpinOwn, effectTail), so the throw arm releases the pin itself.
     * Cold: called only when a stale tail exists. K4 (open): a stack overflow AT the entry of
     * this call (or of effectTail / computedRunTail / requeueStaleEffect / stampFarFloor) skips
     * the sever and the consume; the frame is already unwound and the links stay consistent. An
     * overflow at the cold-arm fixCursor call (dirty log only) leaves the live cursor null and
     * skips the consume, as at those calls' own entries.
     * @private
     */
    function severStale(node, stale) {
        const g = node.gen;
        const po = currentObserver, pw = currentOwner;
        const d = cursorDepth;
        const savedCur = activeObserverCurrentDep;
        cursorDepth = d + 1;   // Smi, as in the frames
        activeObserverCurrentDep = stale;
        currentObserver = node;
        currentOwner = node;
        node.flags |= 8 /* FLAG_COMPUTING */;
        let ok = false;
        try {
            severTail(node);
            ok = true;
        } finally {
            if (node.gen === g) node.flags &= ~8 /* FLAG_COMPUTING */;
            currentObserver = po;
            currentOwner = pw;
            cursorDepth = d;
            activeObserverCurrentDep = fixLen === 0 ? savedCur : (d === 0 ? (fixLen = 0, null) : (activeObserverCurrentDep = null, fixCursor(savedCur, d)));
            if (!ok) {
                if (node.gen === g) {
                    if ((node.flags & 64 /* FLAG_STALE_READ */) !== 0) {
                        if ((node.flags & 2 /* FLAG_EFFECT */) !== 0) requeueStaleEffect(node);
                        else { node.flags &= ~64 /* FLAG_STALE_READ */; stampFarFloor(node); }
                    }
                } else unpinOwn(node);   // R7a (F-b224-1): disposed by the walk, then threw -> the callers' releases are skipped; release here
            }
        }
    }

    /**
     * A1.2 cold helpers: keep every re-tracking cursor (the live one and the
     * frames' saved ones, through the fix log that fixCursor applies) pointing at a live link of its own list.
     * Identity compares only; no numeric arguments.
     * @private
     */
    function repairCursor(sLink, nDep) {
        if (activeObserverCurrentDep === sLink) { activeObserverCurrentDep = nDep; return; }
        // At most one match: one frame per owner, one owner per link.
        if (cursorDepth > 1 && sLink.target !== currentObserver) { const n = fixLen; fixLog[n] = sLink; fixLog[n + 1] = nDep; fixLog[n + 2] = cursorDepth; fixLen = n + 3; }
    }
    /**
     * Drop every cursor into a dying running node's dep list. The live-cursor test is the
     * functional part: it handles the running node's own frame. The logged drops (one null
     * fix per dep link, only while a frame is suspended and only when the dying node is not
     * the live frame, the same live-frame filter as repairCursor) stay as DEFENSE IN DEPTH
     * (D-b240-2; no probe can observe them): a dead frame's saved cursor only ever returns
     * to that dead frame, which can no longer link (allocateLink's flags gate) or sever (the
     * gen guard). Nulling it keeps a link recycled into another frame's list from steering
     * the dead frame's restore. @private
     */
    function dropCursors(node) {
        const c = activeObserverCurrentDep;
        if (c !== null && c.target === node) activeObserverCurrentDep = null;
        if (cursorDepth > 1 && node !== currentObserver) {
            for (let l = node.headDep; l !== null; l = l.nextDep) {
                const n = fixLen; fixLog[n] = l; fixLog[n + 1] = null; fixLog[n + 2] = cursorDepth; fixLen = n + 3;
            }
        }
    }

    // === L2 * OWNERSHIP / LIFECYCLE ===============================
    // Owns the owner tree, node death, and user cleanup.
    // INVARIANT -- must touch the activeObserverCurrentDep cursor only through L1's
    // dropCursors / repairCursor.
    // Sanctioned downward edge -> L1: teardown unlinks a dying node's dep / sub links
    // and returns them to the link pool (freeLink's steps, inline).

    // --- LIFECYCLE & OWNERSHIP ---------------------------------------

    /**
     * Dispose `node` and everything it owns (entry of the public dispose paths, disposeGuarded).
     * A throwing cleanup or listener does not stop it (1.6.2, replaces LEDGER #56): no node of the
     * tree stays alive, and what they threw is thrown at the end (teardownError). Only a stack
     * overflow in the walk itself can cut it short (dyingHead); with no teardown open in this
     * registry, the call also resumes every one that was. A free node is a no-op, and so is a
     * dying one: the open walk finishes it.
     * @private
     */
    function disposeNode(node) {
        const resume = dyingHead !== null && tdWalks === 0;
        if (node.flags === 0 || (node.flags === 256 /* FLAG_DYING */ && !resume)) return;
        // Open a teardown (also in cascadeOwned and resetRounds): the outermost one of this registry records
        // nodeSeq; the first one of an operation, in any registry, charges the shared budget (see tdOpen).
        if (tdWalks === 0) {
            tdSeq = nodeSeq;
            if (tdOpen === 0 && tdFresh === 0) { tdFresh = 1; tdBudget = 500000 + nodePoolLen; }
        }
        tdWalks++;
        tdOpen++;
        let errs = null;
        try {
            if (node.flags !== 256 /* FLAG_DYING */) errs = teardown(node, null);
            if (resume) {
                try { errs = finishDying(errs); } catch (e) {   // overflow at its entry
                    if (errs === null) errs = [e]; else errs[errs.length] = e;
                }
            }
        } finally {
            tdOpen--;
            if (--tdWalks === 0) tdBudget -= (nodeSeq - tdSeq) | 0;   // the next walk of the same operation gets the rest
        }
        if (errs !== null) throw teardownError(errs);
    }

    /**
     * DEAD AT ENTRY (1.6.2): take `node` out of service before any user code of its disposal runs.
     * The gen bump makes every handle stale; without its kind, QUEUED and COMPUTING bits no write
     * queues it, no read runs it and allocateLink refuses it. FLAG_DYING is non-zero, so node birth,
     * onCleanup and getOwner still accept the node as an owner: what it adopts now dies with it.
     * The old flags are parked in revertEpoch (the write paths read that field only behind a gen check).
     *
     * An effect / computed may dispose itself from inside its own body (#141), or from any frame
     * nested inside its own (F15). The cursors into its dep list are dropped and the tracking state
     * nulled, so the REST of that body links nothing; the frames skip their epilogue bookkeeping on
     * their gen snapshots. A cursor into the list exists only while the node has a frame, and it is
     * COMPUTING throughout that frame, so the flag gates the scan exactly. dropCursors goes first:
     * a stack overflow there leaves the node live.
     * @private
     */
    function enterDeath(node) {
        const f = node.flags;
        if ((f & 8 /* FLAG_COMPUTING */) !== 0) dropCursors(node);
        if (currentObserver === node) currentObserver = null;
        if (currentOwner === node) currentOwner = null;
        if (node === flushCur) flushCur = null;   // R0c (F-b224-1): the running flush entry's catch then leaves this slot's QUEUED alone
        node.revertEpoch = f;
        node.flags = 256 /* FLAG_DYING */;
        node.gen = (node.gen + 1) | 0;
        dyingCount++;
    }

    /**
     * Tear down `n` and everything it owns, without recursion: a child is popped from its owner's
     * list and entered, and keeps its `owner` pointer as the way back up. Order: op 2 pre-order,
     * children newest first, own cleanups, dep links (op 4, onDisconnect), sub links. Every phase
     * completes whatever the callbacks throw; their errors go into `errs` in throw order (null = none
     * so far), which is returned. One exception: on one edge the onDisconnect errors replace the op-4
     * listener's (edgeGone, LEDGER #46).
     *
     * RE-ENTRANCY (A1.7, S8): a callback may dispose any node. One this walk already entered is dying,
     * so that is a no-op; a waiting one unlinks itself from its owner's list. Every list is popped from
     * the front and re-read after each callback (A1.4 / F8, A1.10 / S4), so the walk never stands on a
     * freed link or node.
     *
     * The state of the walk is in the nodes (the owner pointer, bits 512 / 1024 of revertEpoch). A stack
     * overflow in the walk itself, at a call or a loop back-edge, parks the current node on dyingHead;
     * finishDying resumes it there.
     *
     * Limit: x = the nodes created since the outermost open teardown of this registry began. Once x is
     * past tdBudget, a node born in that window is freed without its cleanups, and so is all it owns
     * (`mute` = the top of that subtree), with a CycleError (tripError). 500000 nodes later such nodes
     * also go without op 2, op 4 and onDisconnect: from there on events no longer pair (LEDGER #46), but
     * only callbacks of older nodes still run. At x <= 1000 nothing is stripped: a small disposal does
     * not pay for another one's runaway.
     * @private
     */
    function teardown(n, errs) {
        let mute = null;
        if (n.flags !== 256 /* FLAG_DYING */) {   // else: resumed by finishDying
            enterDeath(n);
            const o = n.owner;
            if (o !== null) {   // O(1) detach from the owner's list
                if (n.prevOwned !== null) n.prevOwned.nextOwned = n.nextOwned;
                else o.firstOwned = n.nextOwned;
                if (n.nextOwned !== null) n.nextOwned.prevOwned = n.prevOwned;
                n.owner = null;
                n.prevOwned = null;
                n.nextOwned = null;
            }
            const x = (nodeSeq - tdSeq) | 0;
            if (x > 1000 && ((n.id - tdSeq) | 0) >= 0 && ((tdBudget - x) | 0) < 0) mute = n;
        }
        try {
            if (mute !== null) errs = tripError(errs);
            for (;;) {
                if (n.flags !== 256 /* FLAG_DYING */) return errs;   // a callback ran destroy(): the node is free
                // Op 2, once per node: marked as announced before the call.
                if ((n.revertEpoch & 1024) === 0) {
                    const f = n.revertEpoch;
                    n.revertEpoch = f | 1024;
                    if (mutationHook !== null && (mute === null || ((tdBudget + 500000 - ((nodeSeq - tdSeq) | 0)) | 0) >= 0)) {
                        try { mutationHook(2, n.id, f); } catch (e) {
                            if (errs === null) errs = [e]; else errs[errs.length] = e;
                        }
                    }
                }

                // Children first, newest first: pop one and go down.
                const c = n.firstOwned;
                if (c !== null) {
                    enterDeath(c);
                    n.firstOwned = c.nextOwned;
                    if (c.nextOwned !== null) { c.nextOwned.prevOwned = null; c.nextOwned = null; }
                    n = c;   // c.owner stays set: the way back
                    const x = (nodeSeq - tdSeq) | 0;
                    if (mute === null && x > 1000 && ((c.id - tdSeq) | 0) >= 0 && ((tdBudget - x) | 0) < 0) {
                        mute = c;
                        errs = tripError(errs);
                    }
                    continue;
                }

                // Own cleanups, once (bit 512). They may have given the node new children: look again.
                if (n.cleanupFn !== undefined && (n.revertEpoch & 512) === 0) {
                    if (mute !== null) n.cleanupFn = undefined;
                    else {
                        try { errs = runDyingCleanup(n, errs); } catch (e) {
                            if ((n.revertEpoch & 512) === 0) throw e;   // never started (overflow at the call): resume later
                            if (errs === null) errs = [e]; else errs[errs.length] = e;
                        }
                        continue;
                    }
                }

                // CROSS-EDGE L2->L1: the node's own dep links, freeLink's steps inline -- no call between
                // the unlink and the return to the pool. The hooks run last (ARG-E1 / F8, A1 r2): the link
                // is already pooled, so a throwing one strands nothing.
                for (let d = n.headDep; d !== null; d = n.headDep) {
                    const src = d.source, nx = d.nextDep, pS = d.prevSub, nS = d.nextSub;
                    n.headDep = nx;
                    if (nx !== null) nx.prevDep = null; else n.tailDep = null;
                    if (pS !== null) pS.nextSub = nS; else src.headSub = nS;
                    if (nS !== null) nS.prevSub = pS; else src.tailSub = pS;
                    d.source = null;   // prevDep is null: d was the head
                    d.target = null;
                    d.nextDep = null;
                    d.prevSub = null;
                    d.nextSub = null;
                    d.nextFree = freeLinkHead;
                    freeLinkHead = d;
                    activeLinks = (activeLinks - 1) | 0;
                    if ((mutationHook !== null || (lifecycleCount !== 0 && src.headSub === null)) &&
                        (mute === null || ((tdBudget + 500000 - ((nodeSeq - tdSeq) | 0)) | 0) >= 0)) {
                        try { errs = edgeGone(src, n, errs); } catch (e) {
                            if (errs === null) errs = [e]; else errs[errs.length] = e;
                        }
                    }
                }
                if (n.firstOwned !== null) continue;   // adopted during the dep walk

                // Sub links. No user code runs here.
                // CURSOR REPAIR (1.4.0; every frame since A1.2): `t` may be MID-RUN with its re-tracking
                // cursor (live, or saved by its frame: F15) on this very link. Pooling the link would leave
                // the cursor on a freed slot, and the frame's sever would free it twice; move the cursor to
                // the next dep first. Only a COMPUTING target has a frame, so only it can hold a cursor.
                for (let l = n.headSub; l !== null; l = n.headSub) {
                    const t = l.target, p = l.prevDep, x = l.nextDep;
                    if ((t.flags & 8 /* FLAG_COMPUTING */) !== 0) repairCursor(l, x);   // first: an overflow here leaves the link whole
                    const nS = l.nextSub;
                    n.headSub = nS;
                    if (nS !== null) nS.prevSub = null; else n.tailSub = null;   // whole again before the next iteration can overflow
                    if (p !== null) p.nextDep = x; else t.headDep = x;
                    if (x !== null) x.prevDep = p; else t.tailDep = p;
                    l.source = null;
                    l.target = null;
                    l.prevDep = null;
                    l.nextDep = null;
                    l.prevSub = null;
                    l.nextSub = null;
                    l.nextFree = freeLinkHead;
                    freeLinkHead = l;
                    activeLinks = (activeLinks - 1) | 0;
                }

                if (n.flags !== 256 /* FLAG_DYING */) return errs;   // a callback ran destroy(): nothing left to finish
                // LEDGER #40: drop observeObservers hooks before the slot is pooled (else the next resident inherits them).
                if (lifecycleCount !== 0) dropLifecycleHooks(n);
                const f = n.revertEpoch, up = n.owner;
                const sp = scopeDepth !== 0 && (f & 8 /* FLAG_COMPUTING */) === 0 && scopeOwned(n);

                // EPILOGUE: no call and no loop from here to the last write, so an overflow cannot cut it.
                n.computeFn = undefined;
                n.cleanupFn = undefined;
                n.scheduler = undefined;
                n.schedulerThunk = undefined;  // drop the effect's closure (effect() builds a new one) or a signal's captured value
                n.value = undefined;
                n.equals = undefined;
                n.tailSub = null;
                n.owner = null;
                n.revertEpoch = 0;
                n.preBatchVersion = 0;
                n.nextMark = null;   // markDownstreamInEval can leave a shadow mark
                n.flags = 0;
                n.gen = (n.gen + 1) | 0;   // again: a descriptor minted while the node was dying must not fit the slot's next resident
                if ((f & 8 /* FLAG_COMPUTING */) !== 0) {
                    n.nextFree = pinnedHead;   // A1.8 / F15: running -> pinned; a pin is released at its own frame / cleanup-arm exit, when the last scope owning it closes, or at depth 0 when no arm or scope is open
                    pinnedHead = n;
                } else if (sp) {
                    n.nextFree = scopePinHead;   // D-b183-3 / SG2: a scope's owner -> scope-pinned; released when its last scope closes
                    scopePinHead = n;
                } else {
                    n.nextFree = freeNodeHead;
                    freeNodeHead = n;
                }
                activeNodes = (activeNodes - 1) | 0;
                dyingCount--;
                // Live per-kind count: every disposal ends here, once per node, next to activeNodes, so
                // signals + computeds + effects === activeNodes holds inside cleanups too. Keyed off the parked flags.
                if ((f & 32 /* FLAG_SIGNAL */) !== 0) statSignals--;
                else if ((f & 1 /* FLAG_COMPUTED */) !== 0) statComputeds--;
                else statEffects--;
                statTotalDisposals++;   // 1.4: every node returned to the pool

                if (mute === n) mute = null;
                if (up === null) return errs;
                n = up;   // climb: the owner looks at its children again
            }
        } catch (e) {   // the engine's own stack overflow: every user callback above has its own catch
            if (n.flags === 256 /* FLAG_DYING */) {   // else destroy() freed it: nothing to resume
                n.nextFree = dyingHead;
                dyingHead = n;
            }
            if (errs === null) errs = [e]; else errs[errs.length] = e;
            return errs;
        }
    }

    /**
     * Claim a node from the free pool, reinitialise, and return it.
     * Grows pool per `policy` if exhausted (or throws CapacityError under "throw").
     * Adopts the new node into `currentOwner` if there is one AND the new node is
     * an observer (computed/effect) -- plain signals are not adopted (see ReactiveNode
     * comment on the owner tree).
     * @private
     */
    function createNode(value, flags) {
        let node;
        // Miss path out of line (A1 r2): keeps createNode under TurboFan's 460-byte
        // inlining limit so effect() inlines it. signal(), computed(), signalBox() and computedBox()
        // carry their own copy of the pop, writing only the fields their kind needs (LEDGER #135, #141):
        // a change here goes there too.
        if (freeNodeHead !== null) {
            node = freeNodeHead;
            freeNodeHead = node.nextFree;
            node.nextFree = null;
        } else node = nodeMiss();
        activeNodes = (activeNodes + 1) | 0;
        statTotalAllocations++;   // 1.4: every effect's node (pool pop or fresh build)

        // 1.2.3: Clean free-list invariant (Andrii's recommendation).
        //
        // Every node leaving the pool is guaranteed-clean for the seven fields
        // {headDep, tailDep, headSub, tailSub, revertEpoch, schedulerThunk,
        // preBatchVersion}: teardown clears them on the recycle path, and the
        // ReactiveNode constructor initializes them to the same values on the
        // fresh-allocation path (chunked refill above). Re-writing them
        // here was defense against a state that cannot exist.
        //
        // What stays: fields that define the new lifetime (value, flags, id,
        // firstOwned, conditional owner-tree wiring) AND fields dispose does
        // not touch (version, evalVersion, markEpoch -- used by the propagation
        // and pull machinery, must be reset for the new lifetime).
        node.value = value;
        node.flags = flags | 0;
        node.version = 0;
        node.evalVersion = 0;
        node.markEpoch = 0;
        node.id = nodeSeq; nodeSeq = (nodeSeq + 1) | 0;   // fresh identity per allocation (ported from 1.1.5)

        // Wire into Owner Context (lifecycle, not tracking -- keyed off currentOwner).
        // ONLY observers (computed/effect) are adopted: a re-running owner disposes
        // its nested observers (which would otherwise leak dep links), but plain
        // signals have no deps to leak, and disposing them breaks lazy-allocation
        // libraries (lite-store allocates a key's signal on first read, INSIDE the
        // reading computed -- adopting it meant that computed's next run wiped the
        // store key). Signals are therefore never owner-adopted.
        //
        // 1.2.3 clean free-list invariant (extended to the owner tree):
        // owner / prevOwned / firstOwned are all guaranteed-null on every node
        // leaving the pool. teardown nulls them -- at its entry for the node the
        // disposal starts with, at the pop and in the epilogue for an owned child
        // -- and the ReactiveNode constructor inits them to null on the
        // fresh-allocation path. The three former null-writes here (firstOwned,
        // the adoption-path prevOwned, and the else-branch owner) were defense
        // against a state that cannot exist. Only the writes that establish the
        // NEW lifetime remain: owner + nextOwned + the parent's chain splice on
        // the adoption path. nextOwned is written unconditionally on adoption
        // (it takes the prior firstOwned, which may be non-null), so it is a
        // real lifetime write, not a redundant clear.
        // A dead owner (disposed, slot pinned: A1.8) adopts nothing; the node is unowned (DV-A1-4). An owner
        // that is being disposed (flags 256) still adopts: teardown looks at its children again (1.6.2).
        if (currentOwner !== null && (flags & (1 /* FLAG_COMPUTED */ | 2 /* FLAG_EFFECT */)) !== 0 && currentOwner.flags !== 0) {
            node.owner = currentOwner;
            node.nextOwned = currentOwner.firstOwned;
            if (currentOwner.firstOwned !== null) {
                currentOwner.firstOwned.prevOwned = node;
            }
            currentOwner.firstOwned = node;
        }

        return node;   // op 1 (node-create) is fired by the constructors, once the node is complete (L-24)
    }

    /**
     * Free-list miss (cold). A1.8 / F15 (as amended by F-b224-1): a pin is released at its own frame / cleanup-arm exit, when the last scope owning it closes, or at depth 0 when no arm or scope is open.
     * At depth 0 the pinned and scope-pinned (SG2) slots are reusable unless a scope or a cleanup
     * arm is open (releasePinned refuses), so take one of those first; otherwise grow by a chunk
     * (or throw under "throw").
     * @private
     */
    function nodeMiss() {
        let node;
        if ((pinnedHead !== null || scopePinHead !== null) && cursorDepth === 0 && releasePinned()) {   // SG2: scope pins count too
            node = freeNodeHead;
            freeNodeHead = node.nextFree;
            node.nextFree = null;
            return node;
        }
        if (policy === "throw" && nodePoolLen >= currentNodesCapacity) throw new CapacityError("nodes", currentNodesCapacity);
        // Incremental growth (P0): chunked construction on a free-list miss;
        // ledger doubles for stats() continuity. The effect queues are no
        // longer length-extended here: `arr.length = n` converts a PACKED
        // array to HOLEY permanently (a hidden flush-path tax); sequential
        // `arr[len++] = x` appends keep them packed and auto-grow. (markStack
        // is gone entirely as of 1.3.0's intrusive mark stack.)
        let chunk = (policy === "throw") ? (currentNodesCapacity - nodePoolLen) : 256;
        if (chunk > 256) chunk = 256;
        if (seg === null || segN + chunk > segCap) {
            const cap = seg === null ? 256 : (segCap < 16384 ? segCap * 2 : 16384), left = currentNodesCapacity - nodePoolLen;
            const s = new Array(policy === "throw" && left < cap ? left : cap);
            nodePool.push(s);   // before `seg`: an overflow here must not leave a segment destroy() / reset() cannot reach
            seg = s;
            segCap = cap;
            segN = 0;
        }
        const a = seg, b = segN;
        node = new ReactiveNode();
        a[b] = node;
        let head = freeNodeHead;
        for (let i = 1; i < chunk; i++) {
            const n = new ReactiveNode();
            a[b + i] = n;
            n.nextFree = head;
            head = n;
        }
        freeNodeHead = head;   // a stack overflow up to here leaves free nodes in slots the next miss fills again
        segN = b + chunk;
        nodePoolLen += chunk;
        if (nodePoolLen > currentNodesCapacity) {
            let doubled = currentNodesCapacity;
            while (doubled < nodePoolLen) doubled *= 2;
            currentNodesCapacity = doubled;
            statPoolGrowths++;   // 1.4: capacity ledger crossed
        }
        return node;
    }

    /** D-b183-3: is `node` the owner of a runWithOwner scope open right now? Cold. @private */
    function scopeOwned(node) {
        for (let i = 0; i < scopeDepth; i++) if (scopeOwners[i] === node) return true;
        return false;
    }

    /**
     * A1.8: splice every pinned slot (pinnedHead, then the SG2 scope pins on scopePinHead)
     * into the free list: the depth-0 release of F15 (as amended by F-b224-1: a pin is released at its own frame / cleanup-arm exit, when the last scope owning it closes, or at depth 0 when no arm or scope is open).
     * Callers guarantee cursorDepth === 0 (no frame left that could hold a pinned node); an
     * open runWithOwner scope (D-b183-3) or a running cleanup arm (R1bNZ: armDepth !== 0)
     * still can, so nothing is released then: the miss grows the pool, or throws
     * CapacityError under "throw". Cold.
     * @private
     */
    function releasePinned() {
        if (scopeDepth !== 0 || armDepth !== 0) return false;   // R1bNZ: no release while a cleanup arm runs (its node may be pinned)
        let n = pinnedHead;
        pinnedHead = null;
        while (n !== null) {
            const nx = n.nextFree;
            n.nextFree = freeNodeHead;
            freeNodeHead = n;
            n = nx;
        }
        n = scopePinHead;
        scopePinHead = null;
        while (n !== null) {
            const nx = n.nextFree;
            n.nextFree = freeNodeHead;
            freeNodeHead = n;
            n = nx;
        }
        return freeNodeHead !== null;
    }

    /**
     * The cleanups of a RE-RUN (a disposal goes through teardown instead): cascade-dispose
     * owned children inside-out (deepest first), then invoke this node's own cleanup if any.
     * Cascade order is the v1.2 conformance fix for #238 / #241 / #243 -- nested cleanups must
     * fire grandchild -> child -> outer. The re-running node itself stays live (unless a cleanup disposes it).
     * @private
     */
    function runCleanup(node) {
        // Cascade children FIRST -- deepest cleanups fire before shallowest.
        // This matches the universal invariant in the upstream conformance suite
        // (#238 / #241 / #243): nested cleanups run inside-out on owner-tree
        // disposal, mirroring the parent-knows-best assumption shared with
        // React / Solid (a child's cleanup runs before its parent's, never the
        // reverse). teardown keeps the same order.
        // A1 r2: a two-test dispatcher so it stays small enough to inline into
        // executeEffect / pullComputed (and through them into flushEffects); the
        // work lives in two cold helpers. Zero calls when there is nothing to do.
        if (node.firstOwned !== null) disposeOwned(node);
        if (node.cleanupFn !== undefined) runOwnCleanup(node);
    }
    /** Cascade-dispose the owned children (cold half of runCleanup); throws what their callbacks threw. @private */
    function disposeOwned(node) {
        const errs = cascadeOwned(node);
        if (errs !== null) throw teardownError(errs);
    }
    /**
     * Tear down every owned child of a live node, whatever their callbacks throw; returns the
     * errors in throw order (null = none). Only a stack overflow at a child's entry ends it early
     * (cascadeLoop). The list is re-read after each child (A1.10, S4), so a
     * cleanup that disposes a later sibling cannot end the cascade early.
     * F-LATE-1 (LEDGER #132): a cascade reached at depth 0 outside a flush (a top-level re-run of an
     * owner: a computed read, a scheduler thunk) runs as a batch, like disposeGuarded's bracket, so a
     * child's cleanup write only queues; the bracket flushes once the cascade is done (flushShielded),
     * and an error of that flush replaces the collected ones (LEDGER #64). cascadeBatch marks the
     * bracket's level so notSettled() (reset / destroy) sees only user batches.
     * @private
     */
    function cascadeOwned(node) {
        const g = node.gen;
        let errs = null, top = false;
        if (batchDepth === 0 && !isFlushing) {
            top = true;
            batchEpoch = (batchEpoch + 1) | 0;
            if (batchEpoch === 0) batchEpoch = 1;
            batchDepth = 1;
            cascadeBatch = 1;
        }
        if (tdWalks === 0) {   // open a teardown, see disposeNode
            tdSeq = nodeSeq;
            if (tdOpen === 0 && tdFresh === 0) { tdFresh = 1; tdBudget = 500000 + nodePoolLen; }
        }
        tdWalks++;
        tdOpen++;
        try {
            errs = cascadeLoop(node, g);   // a function of its own for the reason given at resetRounds
        } finally {
            tdOpen--;
            if (--tdWalks === 0) tdBudget -= (nodeSeq - tdSeq) | 0;
            if (top) { cascadeBatch = 0; batchDepth = 0; flushShielded(); }
        }
        // F-b33-1: the body has read nothing yet and will read these writes -> not stale.
        if (node.gen === g) node.flags &= ~64 /* FLAG_STALE_READ */;
        return errs;
    }
    /** cascadeOwned's loop. F-b224-1: stops once a child's cleanup disposed the node (gen moved). @private */
    function cascadeLoop(node, g) {
        let child, errs = null;
        while (node.gen === g && (child = node.firstOwned) !== null) {
            try { if (mutationHook === null && lifecycleCount === 0 && dyingHead === null && child.firstOwned === null && child.cleanupFn === undefined && ((nodeSeq - tdSeq) | 0) <= 1000 && tryLeafDispose(child)) continue; errs = teardown(child, errs); } catch (e) {
                // Overflow at teardown's / tryLeafDispose's entry: the child is still live and attached; stop, the next run disposes it.
                if (errs === null) errs = [e]; else errs[errs.length] = e;
                break;
            }
        }
        return errs;
    }
    /**
     * Run this node's own cleanup(s) before a re-run (cold half of runCleanup). One that throws
     * ends the list: the later ones are dropped. A disposal runs them all (runDyingCleanup). @private
     */
    function runOwnCleanup(node) {
        const cleanup = node.cleanupFn;
        // Cleared BEFORE the call (A1.7): a cleanup that disposes its own node must not
        // run itself again from that node's teardown.
        node.cleanupFn = undefined;
        // S10: #30 gen-safe restore -- a cleanup that disposes the saved observer/owner
        // (whose slot may already be recycled) must not re-seat it.
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        const pw = currentOwner, pwg = pw !== null ? pw.gen : 0;
        const g = node.gen;
        currentObserver = null;
        currentOwner = null;
        try {
            if (typeof cleanup === "function") cleanup();
            else for (let i = 0; i < cleanup.length; i++) { const fn = cleanup[i]; fn(); }
        } finally {
            currentObserver = (po !== null && po.gen === pg) ? po : null;
            currentOwner = (pw !== null && pw.gen === pwg) ? pw : null;
        }
        // F-b33-1: the body has read nothing yet and will read these writes -> not stale.
        if (node.gen === g) node.flags &= ~64 /* FLAG_STALE_READ */;
    }
    // FIX-CL (LEDGER #55): the RE-RUN cleanup dispatchers. executeEffect / refreshComputed
    // call these BEFORE they set FLAG_COMPUTING (L-1: a stack overflow at any call entry
    // between the set and their try left it set; the set is now the last statement before
    // that try). Each cold half sets COMPUTING itself, first thing inside a try whose catch
    // clears it, so the node stays a cycle guard (and markDownstream does not queue it) while
    // its cleanups run; a throwing cleanup used to escape past the run's finally that clears
    // it and wedge the node. The fast path runs no user code. One combined test keeps the zero-call fast
    // path (small enough to inline into the frames); the cold half wraps the unchanged
    // runCleanup in try/catch with its own gen snapshot, so a cascade throw (disposeOwned)
    // still skips the node's own cleanups: they stay attached for the next run. A disposal does
    // not come through here: teardown runs every cleanup whatever the others throw (1.6.2, replaces #56).
    function runCleanupE(node) {
        if (node.firstOwned !== null || node.cleanupFn !== undefined) rerunCleanupEffect(node);
    }
    /**
     * Re-run dispatcher for refreshComputed (A1b-2). Returns a boolean "stop": true iff a
     * cleanup threw (the error is cached as the node's error, or swallowed when the node was
     * disposed) or the node's gen moved during the cleanups; false when there was nothing to
     * run, or the cleanups completed with gen unchanged. Only a boolean crosses the call.
     * @private
     */
    function runCleanupC(node) {
        return (node.firstOwned !== null || node.cleanupFn !== undefined) && rerunCleanupComputed(node);
    }
    // FIX-CL D (LEDGER #55, D-b175-1..3, body-first): cleanups attached before a node's FIRST run
    // (runWithOwner onto a never-run effect / computed). Cold only: each re-run cold half diverts a
    // never-run node here with one test; the hot bodies and the dispatchers are unchanged.
    var skipPreRunCleanup = null;   // one shot: the node whose next run-start cold half runs no cleanup
    /**
     * Drain the cleanups attached to a never-run node, catching every throw. Owned children
     * first (cascadeOwned: all of them, whatever they throw; an error of its closing flush arrives
     * as a throw and replaces theirs, and so does a stack overflow at its entry, before any child
     * was disposed), then the node's own list once (entries after a
     * throwing one are dropped, as at every re-run). Takes its own gen snapshot: a cleanup that
     * disposes / recycles the node stops the drain. Returns null when nothing threw, else the
     * errors in throw order. Only the node crosses the call; the errors array allocates on the
     * error path only.
     * @private
     */
    function drainPreRun(node) {
        const g = node.gen;
        let errs = null;
        if (node.firstOwned !== null) {
            try { errs = cascadeOwned(node); } catch (e) { errs = [e]; }
            if (node.gen !== g) return errs;
        }
        if (node.cleanupFn !== undefined) {
            try { runOwnCleanup(node); } catch (e) { (errs ??= []).push(e); }
        }
        return errs;
    }
    /**
     * Run a never-run node's first body after a drain that threw (COMPUTING | STALE_READ
     * already cleared). Anything still attached was attached during the drain (or left by a
     * stack overflow in it) and belongs to the next run, so the one-shot skip is set. No user code runs between the set and the
     * body's run-start dispatcher; the drain gave the node no links and no stamp (COMPUTING
     * blocked nested runs, runOwnCleanup nulls currentObserver), so the dispatcher's test
     * holds, the cold half diverts to firstRunCleanupE / firstRunCleanupC again, and that
     * consumes the skip and runs no cleanup. The finally clears a skip the run never reached.
     * R6 (F-b224-1): the skip is consumed at the run-start dispatcher before any user code; the
     * inner run's own-frame exit may now release a slot disposed during the run, and no user code
     * runs between that release and this finally, so the skip never names a recycled slot.
     * @private
     */
    function runFirstBody(node, isEffect) {
        if (node.firstOwned !== null || node.cleanupFn !== undefined) skipPreRunCleanup = node;
        try { if (isEffect) executeEffect(node); else refreshComputed(node, 0); }
        finally { if (skipPreRunCleanup === node) skipPreRunCleanup = null; }
    }
    /**
     * The first run's error: one error as itself, several as an AggregateError in throw
     * order with the body's error last when the body ran, a stack overflow among them as its `cause`
     * (teardownError). Error path only.
     * @private
     */
    function firstRunErrors(errs) { return teardownError(errs, "cleanups threw before the body could run"); }
    /**
     * Never-run half of rerunCleanupEffect (D-b175-1 / -2): evalVersion 0 with no links means
     * no completed run left links -- the effect never ran, or a stale re-queue severed them
     * all (B3, D-AUD-2: behaviour kept) -- and nothing can wake it, so a throwing pre-run
     * cleanup does not skip its body. Consumes runFirstBody's skip first (return: the first body runs with no
     * cleanup). Drains (drainPreRun); nothing threw -> return, the normal path runs the body
     * (d235e505 / r3 behaviour). The node disposed / recycled by a cleanup -> throw the
     * errors, touch nothing but its own pin (unpinOwn at the arm's exit, F-b224-1). Else clear COMPUTING | STALE_READ, run the first body
     * (runFirstBody) and throw E, or an AggregateError of the cleanup errors and the body's
     * error, from the run.
     * @private
     */
    function firstRunCleanupE(node) {
        if (skipPreRunCleanup === node) { skipPreRunCleanup = null; return; }
        const g = node.gen;
        let errs = null;
        try {
            node.flags |= 8 /* FLAG_COMPUTING */;   // L-1: set inside the try (an overflow at drainPreRun's entry clears it)
            armDepth++;   // R1bNZ: a cleanup arm runs; releasePinned refuses until it exits
            errs = drainPreRun(node);
        } catch (e) { armDepth--; node.flags &= ~8 /* FLAG_COMPUTING */; throw e; }   // R1bNZ: throw exit
        armDepth--;   // R1bNZ: normal exit
        if (node.gen !== g) unpinOwn(node);   // F-b224-1: disposed by a cleanup -> release its own pin at the arm's exit
        if (errs === null) return;
        if (node.gen !== g) throw firstRunErrors(errs);
        node.flags &= ~(8 /* FLAG_COMPUTING */ | 64 /* FLAG_STALE_READ */);
        try { runFirstBody(node, true); } catch (e2) { errs.push(e2); }
        throw firstRunErrors(errs);
    }
    /**
     * Never-run half of rerunCleanupComputed (D-b175-1 / -3): version 0 means the computed was
     * never evaluated. Same skip, drain and pin release (unpinOwn, F-b224-1) as firstRunCleanupE; returns runCleanupC's "stop"
     * boolean. Nothing threw -> false (the normal path runs the body). The node disposed /
     * recycled by a cleanup or by its first body -> true (swallowed, as the body's catch
     * does). Else clear COMPUTING | STALE_READ, run the first body (runFirstBody) and cache E,
     * or AggregateError [cleanup errors..., body error], as the node's error (FLAG_HAS_ERROR,
     * version = evalVersion = the globalVersion from before the error was built) -> true. A computed
     * with no dependencies keeps that error until disposed (D-b175-3), as a constant computed whose body
     * threw does, unless it carries a stack overflow as its `cause`: then the next read runs the body again.
     * @private
     */
    function firstRunCleanupC(node) {
        if (skipPreRunCleanup === node) { skipPreRunCleanup = null; return false; }
        const g = node.gen;
        let errs = null;
        try {
            node.flags |= 8 /* FLAG_COMPUTING */;   // L-1: set inside the try (an overflow at drainPreRun's entry clears it)
            armDepth++;   // R1bNZ: a cleanup arm runs; releasePinned refuses until it exits
            errs = drainPreRun(node);
        } catch (e) { armDepth--; node.flags &= ~8 /* FLAG_COMPUTING */; throw e; }   // R1bNZ: throw exit
        armDepth--;   // R1bNZ: normal exit
        if (node.gen !== g) { unpinOwn(node); return true; }   // F-b224-1: disposed by a cleanup -> release its own pin at the arm's exit
        if (errs === null) return false;
        node.flags &= ~(8 /* FLAG_COMPUTING */ | 64 /* FLAG_STALE_READ */);
        runFirstBody(node, false);
        if (node.gen !== g) return true;
        if ((node.flags & 16 /* FLAG_HAS_ERROR */) !== 0) errs.push(node.value);
        // firstRunErrors reads properties of the errors; a user getter among them may dispose the node or write its sources.
        const v = globalVersion, e = firstRunErrors(errs);
        if (node.gen !== g) return true;
        node.value = e;
        node.flags |= 16 /* FLAG_HAS_ERROR */;
        node.version = v;
        node.evalVersion = v;
        return true;
    }
    /**
     * Cold half of runCleanupE. On a throw with gen unchanged: clear COMPUTING | STALE_READ and
     * rethrow, so the write / flush fails like a body error; the body does not run, evalVersion
     * is not stamped and the links stay as the last completed run left them (D-b170-3 (a)).
     * D-b171-1 (LEDGER #55), narrowed by D-b171-3: an evalVersion of 0 WITH links (headDep not
     * null) is requeueStaleEffect's stale-read re-queue (links from a completed run; its QUEUED
     * was cleared when this run began; nothing is scheduled now), so it is replaced by the
     * needs-run marker computedRunTail uses (stampFarFloor: globalVersion - 0x3FFFFFFF in int32, -1 if 0).
     * Not a stamp -- nothing is claimed evaluated, a far floor below every recent version, so the
     * next wake's pre-walk still runs the body -- and snapshot() no longer reads the effect as a
     * pending scheduled run. An evalVersion of 0 with NO links means no completed run left
     * links: the effect never ran (e.g. a deferred-scheduler first run whose cleanup was
     * attached by runWithOwner(effect handle, ...) before it), or a stale re-queue severed
     * them all; the head test sends both to firstRunCleanupE (body-first, D-b175-2; kept by
     * D-AUD-2 B3). An evalVersion other than 0 is left as it is.
     * S1 (D-AUD-2): a write that reached the node while its cleanups ran (markEpoch moved
     * from the snapshot taken before runCleanup; COMPUTING kept the walk from queueing it)
     * is not absorbed: the node is re-queued (requeueStaleEffect) before the rethrow, so the
     * next pass runs the body with the new values; the needs-run marker is then not needed.
     * Disposed / recycled by the cleanup (gen moved): rethrow and touch nothing but its own pin
     * (unpinOwn, F-b224-1); a normal exit with the gen moved releases the pin the same way.
     * @private
     */
    function rerunCleanupEffect(node) {
        if (node.evalVersion === 0 && node.headDep === null) { firstRunCleanupE(node); return; }
        const g = node.gen, m = node.markEpoch;
        try {
            node.flags |= 8 /* FLAG_COMPUTING */;   // L-1: set inside the try; the catch clears it
            armDepth++;   // R1bNZ: a cleanup arm runs; releasePinned refuses until it exits
            runCleanup(node);
        } catch (err) {
            armDepth--;   // R1bNZ: throw exit
            if (node.gen === g) {
                node.flags &= ~(8 /* FLAG_COMPUTING */ | 64 /* FLAG_STALE_READ */);
                // S1: every walk that reaches the node (and every STALE_READ flag) stamps markEpoch.
                if (node.markEpoch !== m) requeueStaleEffect(node);
                else if (node.evalVersion === 0 && node.headDep !== null) {
                    stampFarFloor(node);
                }
            } else unpinOwn(node);   // F-b224-1: disposed by the cleanup -> release its own pin
            throw err;
        }
        armDepth--;   // R1bNZ: normal exit
        if (node.gen !== g) unpinOwn(node);   // F-b224-1: disposed by the cleanup -> release its own pin
    }
    /**
     * Cold half of runCleanupC. On a throw with gen unchanged: cache the error as the node's
     * error (value, FLAG_HAS_ERROR, version = evalVersion = globalVersion, as the body's catch
     * does) and clear COMPUTING | STALE_READ; never rethrow (refreshComputed never throws a
     * cached error, D-H). S1 (D-AUD-2, ARG-E2 F1): if a write reached the node while its
     * cleanups ran (markEpoch moved from the snapshot taken before runCleanup), the value slot
     * holds the error wrapped in an UndeliveredCleanupError, stamped like the other branch
     * (evalVersion = globalVersion), so a pre-walk does not consume it. The first read that
     * reaches a throw arm (read closure, pullComputed, peekComputed) goes through
     * throwComputedError: it unwraps the slot to err, gives evalVersion the far floor
     * computedRunTail uses (stampFarFloor), marks a
     * COMPUTING reader (currentObserver; never on a peek, D-b186-5) stale so it runs again
     * for the cleanup's write (D-b183-1 option a),
     * and throws err: that read throws the cleanup's error, the next read re-runs the body
     * with the new values. If the instanceof test or the err read ran user code that moved the
     * node (gen) or its slot (value), throwComputedError throws the wrapper as cached and writes
     * nothing (D-b193-2). Disposed / recycled by the cleanup (gen moved): release its own pin
     * (unpinOwn, F-b224-1) and swallow, as the body's catch does for a disposed node. Returns runCleanupC's "stop" boolean from its own
     * gen snapshot: true on a throw or a gen move, false when the cleanups completed. A
     * never-evaluated node (version 0) goes to firstRunCleanupC (body-first, D-b175-1).
     * @private
     */
    function rerunCleanupComputed(node) {
        if (node.version === 0) return firstRunCleanupC(node);
        const g = node.gen, m = node.markEpoch;
        try {
            node.flags |= 8 /* FLAG_COMPUTING */;   // L-1: set inside the try; the catch clears it
            armDepth++;   // R1bNZ: a cleanup arm runs; releasePinned refuses until it exits
            runCleanup(node);
        } catch (err) {
            armDepth--;   // R1bNZ: throw exit
            if (node.gen === g) {
                // S1 (ARG-E2 F1): a write reached this computed while its cleanups ran -> store err
                // wrapped (undelivered); throwComputedError delivers it once and sets the far floor.
                node.flags &= ~(8 /* FLAG_COMPUTING */ | 64 /* FLAG_STALE_READ */);   // before `new`, which can overflow
                node.value = node.markEpoch !== m ? new UndeliveredCleanupError(err) : err;
                node.flags |= 16 /* FLAG_HAS_ERROR */;
                node.version = globalVersion;
                node.evalVersion = globalVersion;
            } else unpinOwn(node);   // F-b224-1: disposed by the cleanup -> release its own pin
            return true;
        }
        armDepth--;   // R1bNZ: normal exit
        if (node.gen !== g) { unpinOwn(node); return true; }   // F-b224-1: disposed by the cleanup -> release its own pin
        return false;
    }

    // === L3 * PROPAGATION / EXECUTION =============================
    // markDownstream is owner-free AND cursor-free (a pure propagation
    // primitive). executeEffect/pullComputed are the orchestrators: they drive
    // the cursor + severTail (L1) and, before a re-run, call runCleanup (L2) to
    // cascade-dispose owned children. Sanctioned upward call -> L2: runCleanup
    // (through runCleanupE / runCleanupC).

    // --- EXECUTION ENGINE -----------------------------------------

    // --- F-b33-1: WRITE DURING AN EVALUATION (cold) ---------------
    // markDownstream hands a write made while a body is mid-run (cursorDepth !== 0) to
    // this twin. Marking and queueing are identical to markDownstream's loop; in addition
    // a target that is mid-run (COMPUTING), is not the writer, is not already flagged and
    // is reachable from the written signal along some path through no mid-run computed
    // (order-independent) gets FLAG_STALE_READ: its run read a value this write changed.
    // A COMPUTING node has not handed out its value yet: it absorbs the write or is
    // flagged itself and re-pulled (computedRunTail) before it returns, so nothing below
    // it is flagged through it. nc is set when a COMPUTING node pops; floor is the
    // stack entry under it, so nc clears when floor pops (LIFO: all pushed in between
    // descend from that node). The flag test runs on every edge, ahead of the markEpoch
    // dedup: a direct edge still flags a target an absorbed path stamped first. The
    // writer is the observer, else the owner (untrack nulls currentObserver; Watch.js
    // runs callbacks as untrack(cb) inside its effect), so self-writes stay absorbed. No
    // evalVersion write here: the S9 stamp in the run's `finally` would overwrite it.
    function markDownstreamInEval(startNode) {
        const gv = globalVersion;
        const writer = currentObserver !== null ? currentObserver : currentOwner;
        let markHead = startNode;
        startNode.nextMark = null;
        let nc = false;
        let floor = null;

        while (markHead !== null) {
            const n = markHead;
            markHead = n.nextMark;
            if (n === floor) nc = false;
            // Shadow mark: a node first popped inside an absorbed (nc) region keeps
            // nextMark = startNode; one later clean (!nc) edge to it re-pushes it (the
            // else-if below) so its edges get the flag test too. Each node pops at most
            // twice: O(V+E), no allocation. A shadow mark can outlive the walk, harmlessly:
            // startNode is a signal (never a link target, never pushed), a push always
            // overwrites nextMark, the re-push test only fires on a node stamped in this
            // walk (modulo the 2^32 markEpoch wrap: a stale match costs one harmless extra
            // re-walk), and teardown clears nextMark. No extra retention: nodePool owns
            // every node for the registry's life, and destroy() nulls nextMark.
            n.nextMark = nc ? startNode : null;
            // A node disposed from inside its own frame keeps its subscribers until its teardown reaches
            // them: its COMPUTING bit is then read from the parked flags (1.6.2).
            if (!nc && ((n.flags === 256 /* FLAG_DYING */ ? n.revertEpoch : n.flags) & 8 /* FLAG_COMPUTING */) !== 0) {
                nc = true;
                floor = markHead;
            }

            let link = n.headSub;
            while (link !== null) {
                const t = link.target;
                const flags = t.flags;
                if (!nc && (flags & (8 /* FLAG_COMPUTING */ | 64 /* FLAG_STALE_READ */)) === 8 /* FLAG_COMPUTING */ && t !== writer) {
                    t.flags = flags | 64 /* FLAG_STALE_READ */;
                }
                if (t.markEpoch !== gv) {
                    t.markEpoch = gv;

                    if ((flags & 2 /* FLAG_EFFECT */) !== 0) {
                        if ((flags & (4 /* FLAG_QUEUED */ | 8 /* FLAG_COMPUTING */)) === 0) {
                            t.flags = flags | 4 /* FLAG_QUEUED */;
                            activeQueue[activeQueueLen++] = t;
                        }
                    } else {
                        t.nextMark = markHead;
                        markHead = t;
                    }
                } else if (!nc && t.nextMark === startNode) {
                    t.nextMark = markHead;
                    markHead = t;
                }
                link = link.nextSub;
            }
        }
    }

    /**
     * F-b33-1: re-queue an effect whose run read a value a write in the same evaluation
     * changed, or whose throwing re-run cleanups a write reached (S1, D-AUD-2). Called by
     * effectTail (the last statement of executeEffect's `finally`, S3) and by
     * rerunCleanupEffect's catch, only after the run start cleared QUEUED and COMPUTING was
     * cleared (that `finally`, or the catch), with no user code in between. evalVersion = 0
     * makes the next run skip the pre-walk. It is also load-bearing for the ONE QUEUED
     * repair (AUD-F G2: flushEffects' catch arm clears QUEUED only when evalVersion !== 0),
     * so the entry pushed here keeps QUEUED when the run that pushed it throws in a flush.
     * Inside a flush the nested flushEffects()
     * returns at once and the entry runs in the next pass of the same flush (counted
     * against maxFlushPasses -> "CycleError: flush passes exceeded"); outside a flush
     * (effect() creation, a scheduler thunk) it drains now. Inside a batch it waits for
     * the batch close.
     * F5 (D-b183-2): a drain outside any batch and flush that returns normally with the
     * node evaluated (evalVersion !== 0) and not disposed (gen unchanged) records the node's
     * id in staleDoneId; effect() reads it once, on its throw path only. Inside a flush the
     * drain is skipped (flushEffects would return at once), so nothing is recorded there.
     * @private
     */
    function requeueStaleEffect(node) {
        node.flags &= ~64 /* FLAG_STALE_READ */;
        node.evalVersion = 0;
        if ((node.flags & 4 /* FLAG_QUEUED */) === 0) {
            node.flags |= 4 /* FLAG_QUEUED */;
            activeQueue[activeQueueLen++] = node;
        }
        if (batchDepth === 0 && !isFlushing) {
            const g = node.gen;
            flushEffects();
            if (node.evalVersion !== 0 && node.gen === g) staleDoneId = node.id;
        }
    }

    // F5 (D-b183-2): the id of the last node whose stale re-run requeueStaleEffect drained to completion
    // outside any batch and flush. Cold: written there, read and cleared (one-shot) only on effect()'s
    // throw path. null = none, never an int: any int32 can be a node id (a restored registry starts at
    // any snap.nextId; nodeSeq wraps). The live registry never reuses an id before nodeSeq wraps (restore
    // builds a fresh registry; reset does not rewind; b186-4), so the id alone names the node.
    // The one counterexample: a witness from a drain whose effect() call did not throw lingers (it is
    // cleared only on that throw path), and once nodeSeq wraps a new effect can take the same id.
    // An id >= 2^30 stored here boxes (12 B per recorded drain) on 31-bit-Smi hosts (Chrome /
    // Electron); Node has 32-bit Smis and is unaffected. Same class as nodeSeq.
    var staleDoneId = null;

    // Nested stale re-pulls in flight (computedRunTail). Smi, capped at maxFlushPasses.
    var staleRepulls = 0;

    /**
     * F-b33-1: the post-run tail of a computed whose flags carry FLAG_HAS_ERROR or
     * FLAG_STALE_READ. Not stale -> return: the error stays cached and the pullComputed
     * wrapper throws it (D-H: a refresh never throws a cached error).
     * Stale -> clear the flag, set a far evalVersion floor (below any write made in
     * this run; never 0, so the equality cutoff is kept and neither the same-version
     * cache nor the clean short-circuit can re-absorb it), then re-refresh in the same
     * read. More than maxFlushPasses nested re-pulls -> D1(b): Error
     * "CycleError: computed keeps invalidating its own reads" is cached as the node's
     * own error (value, FLAG_HAS_ERROR, version = evalVersion = globalVersion), so a
     * repeat read rethrows it instead of re-running the body.
     * @private
     */
    function computedRunTail(node) {
        if ((node.flags & 64 /* FLAG_STALE_READ */) === 0) return;
        node.flags &= ~64 /* FLAG_STALE_READ */;
        stampFarFloor(node);
        if (staleRepulls >= maxFlushPasses) {
            node.value = new Error("CycleError: computed keeps invalidating its own reads");
            node.flags |= 16 /* FLAG_HAS_ERROR */;
            node.version = globalVersion;
            node.evalVersion = globalVersion;
            return;
        }
        staleRepulls++;
        try { refreshComputed(node, 0); } finally { staleRepulls--; }
    }

    /**
     * Mark all transitive subscribers of `startNode` dirty.
     * 1.3.0: Iterative DFS backed by an intrusive linked-list stack (`nextMark`)
     * instead of an external array (the iterative property itself is retained
     * from 1.2.4) -- eliminates array bounds checks and consolidates the touched
     * memory to the node's own cache line (we already loaded `t` to check
     * t.markEpoch, so writing t.nextMark is in-cache).
     * Effects are enqueued for the flush phase; computeds are merely marked
     * (their re-evaluation is lazy -- triggered by the next read).
     * @private
     */
    function markDownstream(startNode) {
        if (cursorDepth !== 0) { markDownstreamInEval(startNode); return; }
        const gv = globalVersion;   // hoist invariant module-scope read into a local
        let markHead = startNode;
        startNode.nextMark = null;

        while (markHead !== null) {
            const n = markHead;
            markHead = n.nextMark;
            n.nextMark = null;       // clear on pop; chain stays clean for future sweeps

            let link = n.headSub;
            while (link !== null) {
                const t = link.target;
                if (t.markEpoch !== gv) {
                    t.markEpoch = gv;
                    const flags = t.flags;

                    if ((flags & 2 /* FLAG_EFFECT */) !== 0) {
                        if ((flags & (4 /* FLAG_QUEUED */ | 8 /* FLAG_COMPUTING */)) === 0) {
                            t.flags = flags | 4 /* FLAG_QUEUED */;
                            activeQueue[activeQueueLen++] = t;
                        }
                    } else {
                        // Intrusive push: t.nextMark holds the prior head
                        t.nextMark = markHead;
                        markHead = t;
                    }
                }
                link = link.nextSub;
            }
        }
    }

    /**
     * Drain the effect queue. Double-buffered (effectQueueA / effectQueueB) so
     * effects scheduled mid-flush land in the next pass. Individual effect throws
     * are caught and buffered; at end-of-flush a single throw is rethrown directly,
     * multiple throws are aggregated into an `AggregateError` (1.2.0). Exceeds
     * `maxFlushPasses` (default 100) -> Error prefixed `"CycleError:"`.
     * F21 (LEDGER #35): an entry runs only while its node is still QUEUED.
     * A scheduled effect keeps QUEUED until its thunk runs (one scheduler call per pending
     * period); a stale entry whose slot holds a legitimately QUEUED resident serves it early (KNOWN,
     * HEAD-equal); a deferred-scheduler resident then gets a second call at its own entry (R1).
     * F3 / F4 (AUD-F G2, unq4): an entry that throws (pre-walk, scheduler, or body) clears
     * QUEUED in its catch arm when node.evalVersion !== 0 and flushCur still names the entry's
     * node (R0c, F-b224-1: enterDeath nulls flushCur when that node's disposal starts). A run clears QUEUED only after its
     * pre-walk, and a scheduler that throws before calling run never reaches it, so without
     * the clear the consumed entry would leave QUEUED set and no later change could schedule
     * the effect ((c) below is a scheduler that throws after calling run). The catch arm runs
     * inside flushEffects, where a re-queue from inside the run goes through
     * requeueStaleEffect (evalVersion 0, so its entry keeps QUEUED) and a nested drain
     * returns at once. The clear is inline (no call): it holds at the stack limit.
     * KNOWN residuals; (b) and (c) lose one run and recover on the next change; (a) and (d)
     * stay stranded:
     * (a) pre-existing (G1-equal): a scheduled run called outside a flush (a deferred
     * scheduler's thunk) whose pre-walk throws leaves QUEUED set with no entry.
     * (b) a depth-0 dispose that recycles the slot into a QUEUED resident with a live entry,
     * then a throw: the clear hits the resident and its entry is skipped (test/119 (b): the
     * slot is recycled before the stale entry runs). R0c (F-b224-1) closes only the
     * during-entry routes: enterDeath nulls flushCur before the gen bump, so a slot disposed and
     * recycled during the entry keeps its resident's QUEUED.
     * (c) a synchronous scheduler that runs the thunk, writes a dependency, then throws: the
     * entry the write pushed loses QUEUED and is skipped.
     * (d) pre-existing: an effect re-queued for a stale read (evalVersion 0) whose scheduler
     * throws on the next pass keeps QUEUED with no entry and stays stranded.
     * F-ERR-1 (LEDGER #133): flushErrorCount is zeroed BEFORE any step that can overflow the stack (a loop
     * back-edge, the splice), so an overflow here never makes a later flush throw this flush's errors or
     * `null`. If the nulling loop or the splice overflows, the write throws the RangeError and this flush's
     * errors are lost; the buffer can keep them reachable until later errors overwrite them or destroy()
     * clears it (reset() does not).
     * KNOWN: when the entry loop's back-edge overflows, the entries behind it stay QUEUED and no later change
     * schedules them until reset(); a stranded owner effect still runs before a queued child (runQueuedOwners).
     * @private
     */
    function flushEffects() {
        if (isFlushing) return;
        isFlushing = true;
        let passes = 0;
        let normalExit = false;

        try {
            while (activeQueueLen > 0) {
                if (++passes > maxFlushPasses) throw new Error("CycleError: flush passes exceeded");
                const toRun = activeQueueLen | 0;
                const currentQueue = activeQueue;

                isQueueA = !isQueueA;
                activeQueue = isQueueA ? effectQueueA : effectQueueB;
                activeQueueLen = 0;

                for (let i = 0; i < toRun; i++) {
                    const node = currentQueue[i];
                    flushCur = node;   // R0c: this entry's node until enterDeath nulls it
                    try {
                        // F21: run only while QUEUED; a stale entry (disposed, recycled into an
                        // un-queued resident, or period already served) -> skip
                        if (node.owner !== null && (node.flags & 4 /* FLAG_QUEUED */) !== 0) runQueuedOwners(node);   // F-GL-1 (LEDGER #93): queued owners run first
                        if ((node.flags & 4 /* FLAG_QUEUED */) !== 0) {
                            const scheduler = node.scheduler;
                            if (scheduler) {
                                scheduler(node.schedulerThunk);  // reuse cached thunk
                            } else {
                                executeEffect(node);
                            }
                        }
                    } catch (err) {
                        flushErrorBuffer[flushErrorCount++] = err;
                        if (flushCur !== null && node.evalVersion !== 0) node.flags &= ~4 /* FLAG_QUEUED */;   // stranded QUEUED, only on the entry's own node (R0c); no call: holds at the stack limit
                    }
                }
            }
            if (pinnedHead !== null && cursorDepth === 0) releasePinned();
            normalExit = true;
        } finally {
            isFlushing = false;
            tdFresh = tdOpen;   // the operation is over: the next teardown gets a new budget, unless one is still open (any registry)
            if (!normalExit) {
                const n = flushErrorCount;
                flushErrorCount = 0;   // F-ERR-1: before the loop, whose back-edge can overflow
                for (let i = 0; i < n; i++) flushErrorBuffer[i] = null;
            }
        }

        const n = flushErrorCount;
        if (n > 0) {
            flushErrorCount = 0;   // F-ERR-1: before the splice, which can overflow
            if (n === 1) {
                const err = flushErrorBuffer[0];
                flushErrorBuffer[0] = null;
                throw err;
            }
            throw new AggregateError(flushErrorBuffer.splice(0, n), "Effects threw during flush");   // splice removes them: nothing left to null
        }
    }

    // A1 r2: the cycle throws live out of line. Their `new Error(...)` bytes counted
    // against executeEffect's TurboFan inlining budget (max 460 bytecode bytes) on
    // every run; the call that replaces them is smaller and never taken in practice.
    // The budget is V8's --max-inlined-bytecode-size (default 460 on node 22, 24 and 26): a
    // function over it is never inlined into its caller. L-1 took executeEffect to 462 B on
    // node v26.8.2, so flushEffects stopped inlining it; AUD-F G1 (one shared QUEUED_STALE clear,
    // the unwind-first `finally` with the sever out of line in severStale) brought it to 437 B
    // (node v26.8.2 and v26.3.1; 428 B on v24, 426 B on v22.23.4; bench/bytecode-budget.sh, b196).
    // A1.9: pull a computed dep from executeEffect's pre-walk; true if that ran user code
    // which freed or recycled the walk's link (both ends compared). Small, so it inlines;
    // out of line only for executeEffect's inlining budget. refreshComputed keeps the check
    // inline: routing its own pre-walk through this helper measured slower (r2, mux).
    // D-H: refresh, not pull -- a dep's cached error is thrown by the body's read, never here.
    // F-b33-1: also true if node's markEpoch moved across the pull (a write reached this
    // effect while the walk ran user code). `e !== 0`: a new node's recycle reset must not
    // mask the link compare.
    function pullMoved(link, dep, node) {
        const m = node.markEpoch;
        refreshComputed(dep, 0);
        const e = node.markEpoch;
        return (e !== m && e !== 0) || link.source !== dep || link.target !== node;
    }
    // Op 5 (recompute). Every body run (executeEffect, refreshComputed) calls fireRecompute first in its
    // `try`; it is small, so TurboFan inlines it back and the no-hook path is one load + one compare.
    // fireOp5 (D-AUD-4) keeps the hook call and its try/catch out of line, off the frames' inlining
    // budget; it runs only while an onGraphMutation listener is installed. A listener that throws on
    // op 5 throws before the body runs, with the dependency cursor still on the first link: the catch
    // clears activeObserverCurrentDep, so the run's `finally` severs nothing. The run is abandoned with
    // every link kept, the listener's error surfaces to the caller, the write that triggered the run
    // is absorbed (its value stays stored; this node does not re-run for it), and the node recovers on
    // the next write to a source it still links.
    function fireRecompute(node) { if (mutationHook !== null) fireOp5(node); }
    // A listener that disposed the node (gen moved) leaves no body to run: NO_BODY stands in, the frame unwinds as for a body
    // that disposed its own node (#49). The slot is pinned until that unwind, so nobody else's computeFn is touched.
    function fireOp5(node) { const g = node.gen; try { mutationHook(5, node.id, 0); } catch (e) { activeObserverCurrentDep = null; throw e; } if (node.gen !== g) node.computeFn = NO_BODY; }
    // Op 4 (edge removed), out of line for freeLink's size; runs only while a listener is installed. A
    // listener that throws skips freeLink's 1->0 step, so the catch delivers it first; a throwing
    // onDisconnect then replaces the listener's error (the #46 precedence).
    function fireOp4(s, t) { try { mutationHook(4, s.id, t.id); } catch (e) { if (lifecycleCount !== 0 && s.headSub === null) fireDisconnect(s); throw e; } }
    // FIX-R (A3, F5; D-AUD-3): checked at revert time, cold -- read.set / boxSet call it only after a set
    // back that equals the capture, so no body run pays for FIX-R. A set back must not revert while a
    // reader saw the intermediate value, or while a reader's stamp cannot be ordered against the capture
    // (F4). With x = (evalVersion - the signal's markEpoch) | 0, the int32 serial distance of a current
    // subscriber's stamp from the capture-time globalVersion, it is true iff some subscriber of `node`
    // is running now (FLAG_COMPUTING), or x > 0 (re-evaluated after the capture), or x <= -2^29 (a stamp
    // 2^29 or more versions behind the capture: computedRunTail's far-floor needs-run marker, about 2^30
    // behind, or a dormant stamp), or evalVersion is 0 (requeueStaleEffect's stale re-queue: the next
    // run skips the pre-walk, so no stamp orders it). Only x in (-2^29, 0] reverts: a stamp taken at the
    // capture or fewer than 2^29 versions before it. Both directions are modulo 2^32: a stamp 2^29 or
    // more behind blocks even when its reader saw nothing new (fail closed: at most one extra run, the
    // dormant-reader KNOWN case), and a stamp more than 2^32 - 2^29 versions AHEAD of the capture (that
    // many version bumps after the capture) aliases into the revert window. A body that does not read
    // `node` does not block it.
    function revertBlocked(node) {
        const g0 = node.markEpoch;   // a signal's markEpoch: globalVersion at the capture
        for (let l = node.headSub; l !== null; l = l.nextSub) {
            const t = l.target, v = t.evalVersion, x = (v - g0) | 0;
            if ((t.flags & 8 /* FLAG_COMPUTING */) !== 0 || x > 0 || x <= -0x20000000 || v === 0) return true;
        }
        return false;
    }
    // F-b33-1: executeEffect's post-run tail, the last statement of its `finally` (S3, D-AUD-5: a body
    // that throws after a stale read is re-queued too), out of line for executeEffect's inlining budget.
    // A throw from the epilogue sever skips it; severStale's throw arm consumes the stale read instead
    // (F5, AUD-F G1). K4 (open): a stack overflow at its own entry skips the re-queue.
    // D2 (F-b224-1): else, flags 0 = disposed during its run -> unpinOwn releases its pin at this frame exit.
    // Truthiness test, not `!== 0` (D4: 25 B vs 31 before D2). With the D2 arm the body is 46 B, over the
    // small-function inline caps quoted by D4 (Maglev 27 B, TurboFan 30 B); no inlining is claimed here.
    // flags is a Smi bit set, so the truthiness test and `!== 0` are the same test.
    function effectTail(node) { if (node.flags & 64 /* FLAG_STALE_READ */) requeueStaleEffect(node); else if (node.flags === 0) unpinOwn(node); }
    function throwEffectCycle() { throw new Error("CycleError: Infinite effect loop detected."); }
    function throwComputedCycle() { throw new Error("CycleError: Circular dependency detected."); }
    // ARG-E2 (F1): the cold throw arm of the computed read closure, pullComputed and peekComputed
    // (one call on a never-taken arm). A plain cached error is thrown as before. An S1
    // UndeliveredCleanupError is delivered once: the slot keeps the bare error, evalVersion gets the
    // far floor (the next read re-runs the body with the cleanup's write), and a COMPUTING reader is
    // marked stale so it runs again (D-b183-1 option a: effectTail re-queues an effect;
    // computedRunTail re-pulls a computed, its markEpoch stamped so that fires at every globalVersion
    // band).
    // The reader is currentObserver only, never currentOwner: untrack and runOwnCleanup null the
    // observer, and such a read marks nothing. A peek is not a reader (D-b186-5): peekComputed passes
    // peek = true, so it delivers, consumes and sets the floor but marks nothing; the read closure and
    // pullComputed pass no second argument (undefined, a reader).
    // A disposed observer CAN be seen here: a nested computed frame that disposed it restores it in
    // refreshComputed's finally (no gen check). Its flags are 0 (a dead slot; 256 if an overflow cut its teardown), so the COMPUTING test is
    // the dead-observer guard (test/114 A11x: without it the dead effect is marked, effectTail re-queues
    // it and the dead slot runs with no computeFn).
    // L-1 overflow arm (D-b187-2): a cached stack overflow (overflowIn: a RangeError with the V8 or the JSC
    // message, or an AggregateError that has one as its cause, as teardownError builds it) resets the node to
    // never-evaluated (value undefined, HAS_ERROR clear, version 0, evalVersion 0, markEpoch the far
    // floor) and is thrown; the next read re-runs the body. The reader is not marked (re-pulling would
    // overflow again). A UCE has neither constructor, so the S1 path is unchanged.
    // COMPUTING guard (D-b190-2): inside the node's own refresh (op-5 hook, body, cleanups, the finally's
    // severTail -> op-4 / onDisconnect) the arm falls through to the plain throw v (fail-closed); the outer serve resets.
    // Pre-walk (Q-b191-2): the floor (never 0) makes a frame of this node still in its dependency walk (a dep's
    // hook or body served it) fail refreshComputed's markAtWalk !== node.markEpoch and re-run the body instead of
    // stamping evalVersion over the reset. Residual: a frame whose markAtWalk equals the floor (last mark exactly
    // 0x3FFFFFFF writes back) still stamps it (LEDGER L-1 residual, test/115 A10c/A10d).
    // Gen re-check (b191 r1): overflowIn's property reads may run a user getter that disposes the node (and
    // may recycle its slot); a changed gen skips the reset (the reset never touches a stranger) and falls through to
    // the UCE test, which throws a non-UCE v as is.
    // UCE gen + slot re-check (F-b192-1, D-b193-2): the instanceof test (a user Symbol.hasInstance, a Proxy
    // getPrototypeOf) and the err read (an accessor, a Proxy get trap) may run user code that disposes or
    // recycles the node, or re-pulls it at the same gen; err is read ONCE into a local, then a moved gen or a
    // slot no longer holding v throws v as cached: nothing written, nothing marked, no stranger touched.
    function throwComputedError(node, peek) {
        const v = node.value, gen = node.gen;
        if ((node.flags & 8 /* FLAG_COMPUTING */) === 0 && overflowIn(v) !== null && node.gen === gen) {
            node.value = undefined; node.flags &= ~16 /* FLAG_HAS_ERROR */; node.version = 0; node.evalVersion = 0;
            const g = globalVersion, m = g < -0x40000001 ? (g + 0x40000002) + 0x7FFFFFFF : g - 0x3FFFFFFF; node.markEpoch = m === 0 ? -1 : m; throw v;
        }
        if (!(v instanceof UndeliveredCleanupError)) throw v;
        const e = v.err;
        if (node.gen !== gen || node.value !== v) throw v;
        node.value = e;
        stampFarFloor(node);
        const o = currentObserver;
        if (!peek && o !== null && (o.flags & 8 /* FLAG_COMPUTING */) !== 0) { o.flags |= 64 /* FLAG_STALE_READ */; o.markEpoch = globalVersion; }
        throw e;
    }

    /**
     * Run an effect's compute body, re-tracking dependencies.
     * Short-circuits if no dependency has bumped its version since last eval.
     * If the body self-disposes (node.gen advances during the body), skips the
     * post-body bookkeeping (severTail, flag clear, evalVersion bump) -- that
     * gen-snapshot guard is the v1.2 conformance fix for #141.
     *
     * A re-run cleanup (onCleanup or an owned child's) that throws (FIX-CL, LEDGER #55):
     * the body does not run, FLAG_COMPUTING is cleared, evalVersion is not stamped, the
     * links stay as the last completed run left them, and the error is rethrown from the
     * write / flush like a body error. The next change to a dependency re-runs the body;
     * a dependency written while the cleanups ran re-queues it at once (S1, D-AUD-2). An
     * effect with no links and evalVersion 0 (it never ran, or a stale re-queue severed
     * every link) whose pre-run cleanup throws is body-first instead (firstRunCleanupE,
     * D-b175-2): that run still runs the body, then rethrows.
     *
     * The `finally` unwinds first (K2, AUD-F G1): S9 stamp, FLAG_COMPUTING clear, observer /
     * owner / cursor restore, with no call before any of them. Only then does it call
     * severStale (the stale-tail walk, which re-enters the frame for its callbacks) and
     * effectTail. A throw from the walk is the run's error; severStale then consumes a pending
     * stale read itself (F5: re-queued as effectTail would, D-b195-2 (a)). K4 (open residual):
     * a stack overflow at the ENTRY of an epilogue call (severStale / effectTail /
     * computedRunTail / requeueStaleEffect) skips that call's work; the frame is already unwound.
     * An overflow at the cold-arm fixCursor call (dirty log only) leaves the live cursor null and
     * skips the epilogue, as at those calls' own entries.
     *
     * effectTail is the last statement of the `finally` (S3, D-AUD-5): a body that read a
     * value a write in the same evaluation changed is re-queued even when it throws (or a
     * throwing op-5 hook ends the run); the re-queued run's error, if any, then replaces
     * the first one when it runs at once (outside a flush and a batch).
     * @private
     */
    function executeEffect(node) {
        if ((node.flags & 8 /* FLAG_COMPUTING */) !== 0) throwEffectCycle();
        // SELF-DISPOSE / ABA DETECTION: snapshot the gen ONCE, before any user code (the
        // pre-walk's pulls, runCleanup's cleanups, the body). enterDeath bumps gen, so if
        // it advanced the node was disposed -- and, if that happened at depth 0, possibly
        // recycled into a stranger (F15 as amended by F-b224-1: a pin is released at its own frame /
        // cleanup-arm exit, when the last scope owning it closes, or at depth 0 when no arm or scope is open).
        const savedGen = node.gen;

        let needsRun = node.evalVersion === 0;
        if (!needsRun) {
            let link = node.headDep;
            const evalVer = node.evalVersion | 0;

            while (link !== null) {
                const dep = link.source;
                // A1.9 (S3): the pull ran user code that freed (maybe recycled) this link;
                // its nextDep is gone, so stop walking and run the body (fail closed).
                if ((dep.flags & 1 /* FLAG_COMPUTED */) !== 0 && dep.evalVersion !== globalVersion && pullMoved(link, dep, node)) { needsRun = true; break; }
                if (((dep.version - evalVer) | 0) > 0) {
                    needsRun = true;
                    break;
                }
                link = link.nextDep;
            }
            if (node.gen !== savedGen) return;   // A1.9: disposed (maybe recycled) during the pre-walk
        }

        // AUD-F G1 (K1 kept): one FLAG_QUEUED_STALE clear serves both exits (one copy of its bytes).
        // No user code runs between the pre-walk's gen test and this clear on either path.
        node.flags &= ~68 /* FLAG_QUEUED_STALE */;
        if (!needsRun) {
            node.evalVersion = globalVersion;
            return;
        }
        runCleanupE(node);   // CROSS-EDGE L3->L2: dispose owned children before re-run (a throw un-wedges, rethrows)
        if (node.gen !== savedGen) return;   // B1 (r3): a cleanup disposed it; never run a stranger

        const prevObserver = currentObserver;
        const prevOwner = currentOwner;
        let stale = null;   // the run's stale dep tail, taken in the finally (K2: severed after the unwind)

        // If gen advances during the body the node was disposed (and may already have been
        // recycled into a different role). Skip the dep-list / flag / version mutations in
        // that case -- they would either crash on the freed link list or corrupt the new
        // resident.
        currentObserver = node;
        currentOwner = node;
        // Cursor push (A1.1): nothing that can throw sits between it and `try`. The op-5 hook
        // runs INSIDE `try` (S5), so a throwing hook unwinds the context like a body throw.
        // L-1: FLAG_COMPUTING is set last, after the push: no call (no stack-overflow site)
        // sits between the set and `try`, whose finally clears it.
        const d = cursorDepth;
        const savedCur = activeObserverCurrentDep;
        cursorDepth = d + 1;   // Smi: depth is bounded by the JS stack, far below 2^30
        activeObserverCurrentDep = node.headDep;
        node.flags |= 8 /* FLAG_COMPUTING */;
        try {
            fireRecompute(node);
            (0, node.computeFn)();
        } finally {
            if (node.gen === savedGen) {
                // S9: stamp BEFORE the sever. Its 1->0 callbacks may write a dep this run
                // still reads; COMPUTING (re-set by severStale for the walk) keeps markDownstream
                // from queueing us, so a later stamp would absorb that write and the next
                // pre-walk would miss it.
                node.evalVersion = globalVersion;
                node.flags &= ~8 /* FLAG_COMPUTING */;
                stale = activeObserverCurrentDep;
            }
            // K2 (AUD-F G1): the frame is fully unwound (stamp, COMPUTING, observer, owner,
            // cursor) before its first call, so an overflow or a throw in the epilogue strands
            // no context (L1 closed by construction).
            currentObserver = prevObserver;
            currentOwner = prevOwner;
            cursorDepth = d;
            activeObserverCurrentDep = fixLen === 0 ? savedCur : (d === 0 ? (fixLen = 0, null) : (activeObserverCurrentDep = null, fixCursor(savedCur, d)));
            if (stale !== null) severStale(node, stale);
            effectTail(node);   // S3 (D-AUD-5): in the finally, so a throwing body still re-queues a stale read
        }
    }

    /**
     * Resolve a computed node's current value: refresh it (refreshComputed) unless it
     * was already evaluated at globalVersion, then rethrow its cached error or return
     * its value.
     *
     * Errors thrown by computeFn are captured in `node.value` with FLAG_HAS_ERROR;
     * subsequent reads re-throw until a dependency change re-runs computeFn (except a
     * cached stack-overflow RangeError: reset on its first serve, see throwComputedError).
     * D-H: only this wrapper throws a cached error, so a dependent's pre-walk never
     * aborts on an errored dep -- the dependent re-runs and its body's read (which may
     * catch) throws.
     *
     * gen snapshot across the refresh: a node disposed (or its slot recycled) by user
     * code during the refresh reads undefined, never the slot's new value or error.
     *
     * Used by box get (a reader); peek and box peek use peekComputed (the same 3 steps,
     * D-b186-5). The computed read closure inlines these 3 steps by hand (one frame per
     * cold level).
     *
     * @private
     */
    function pullComputed(node) {
        if (node.evalVersion !== globalVersion) {
            const g = node.gen;
            refreshComputed(node, 0);
            if (node.gen !== g) return undefined;   // disposed during the refresh
        }
        if ((node.flags & 16 /* FLAG_HAS_ERROR */) !== 0) throwComputedError(node);
        return node.value;
    }

    /**
     * pullComputed for peek and box peek (D-b186-5: a peek is not a reader). pullComputed's
     * 3 steps verbatim; only the never-taken throw arm differs: throwComputedError(node, true)
     * delivers and consumes an S1 wrapper and sets the floor as a read does, but marks no
     * observer stale (as a read under untrack).
     *
     * @private
     */
    function peekComputed(node) {
        if (node.evalVersion !== globalVersion) {
            const g = node.gen;
            refreshComputed(node, 0);
            if (node.gen !== g) return undefined;   // disposed during the refresh
        }
        if ((node.flags & 16 /* FLAG_HAS_ERROR */) !== 0) throwComputedError(node, true);
        return node.value;
    }

    /**
     * Bring a computed node up to date: re-run if a dependency has changed since
     * last evaluation, else keep the cached value. The clean-read short-circuit via
     * markEpoch (1.1.4) settles it in O(1) when no mark landed in this node's
     * transitive cone since the last eval, instead of walking the whole dependency
     * subtree.
     *
     * Returns void and never throws the node's cached error (pullComputed, peekComputed
     * and the read closure do). A re-run cleanup that throws (FIX-CL, LEDGER #55) is cached as
     * the node's error (the body does not run; FLAG_COMPUTING is cleared), so it is still
     * never thrown from here and the next read sees the error, not a false CycleError.
     * FLAG_COMPUTING is set as the last statement before the body's try, whose finally clears it before its first call (K2, AUD-F G1: the
     * epilogue sever runs after the unwind, in severStale, see executeEffect), or first thing inside a cleanup half's try, whose catch clears it on a throw (L-1): a
     * stack overflow at a call entry before the body or in the epilogue leaves no false CycleError either. K4 (open residual): an overflow
     * at the ENTRY of severStale or computedRunTail skips that call's work (a stale tail stays linked; a stale read is not re-pulled).
     * An overflow at the cold-arm fixCursor call (dirty log only) leaves the live cursor null and skips the epilogue, as at those calls' own entries.
     * A never-evaluated node still runs its first body (body-first, firstRunCleanupC).
     * Throws only for a receiver that is not a computed (TypeError, #94) or on a cycle: the node
     * re-entered while computing, or (#42) `depth`,
     * the pre-walk recursion depth (a Smi), past nodePoolLen -- an acyclic dep
     * chain is never deeper than the pool, so a cyclic dep graph throws CycleError
     * instead of overflowing the stack -- while nodePoolLen is below the stack
     * limit; a larger pool still overflows first (LEDGER #42 residual).
     *
     * Same gen-snapshot self-dispose guard as executeEffect -- see #141 fix.
     *
     * @private
     */
    function refreshComputed(node, depth) {
        if (node.evalVersion === globalVersion) return;

        // CLEAN SHORT-CIRCUIT (ported from 1.1.3): markDownstream already stamps
        // markEpoch on the changed signal's whole cone; if no mark landed since
        // our last eval, the cached value is valid -> skip the dep walk. O(1).
        if (node.evalVersion !== 0 && ((node.markEpoch - node.evalVersion) | 0) <= 0) {
            node.evalVersion = globalVersion | 0;
            return;
        }

        const savedGen = node.gen;   // once, before any user code (see executeEffect)
        let shouldRun = node.evalVersion === 0;
        if (!shouldRun) {
            if (depth > nodePoolLen) throwComputedCycle();   // #42: deeper than any acyclic chain
            const markAtWalk = node.markEpoch;   // F-b33-1: a write during the walk moves it
            let link = node.headDep;
            const evalVer = node.evalVersion | 0;
            while (link !== null) {
                const dep = link.source;
                if ((dep.flags & 1 /* FLAG_COMPUTED */) !== 0 && dep.evalVersion !== globalVersion) {
                    refreshComputed(dep, depth + 1);
                    if (link.source !== dep || link.target !== node) { shouldRun = true; break; }   // A1.9: link freed
                }
                if (((dep.version - evalVer) | 0) > 0) {
                    shouldRun = true;
                    break;
                }
                link = link.nextDep;
            }
            if (node.gen !== savedGen) return;   // A1.9: disposed during the pre-walk
            if (markAtWalk !== node.markEpoch) shouldRun = true;
        }

        if (shouldRun) {
            if ((node.flags & 9 /* FLAG_COMPUTED | FLAG_COMPUTING */) !== 1 /* FLAG_COMPUTED */) throwNotRunnable(node);   // running, or not a computed (#94)
            // B1 (r3) + FIX-CL (#55): stop if a cleanup disposed the node or threw (error cached). runCleanupC's
            // gen snapshot equals savedGen: no user code runs since the snapshot or the pre-walk's gen test.
            if (runCleanupC(node)) return;   // CROSS-EDGE L3->L2: dispose owned children before recompute

            const prevObserver = currentObserver;
            const prevOwner = currentOwner;
            let stale = null;   // the run's stale dep tail (K2: severed after the unwind, see executeEffect)

            // Same self-dispose detection, cursor push, late COMPUTING set (L-1) and in-`try`
            // op-5 hook as executeEffect. A throwing hook is cached as this computed's error (DV-S5).
            currentObserver = node;
            currentOwner = node;
            const d = cursorDepth;
            const savedCur = activeObserverCurrentDep;
            cursorDepth = d + 1;   // Smi: depth is bounded by the JS stack, far below 2^30
            activeObserverCurrentDep = node.headDep;
            node.flags |= 8 /* FLAG_COMPUTING */;
            try {
                fireRecompute(node);
                const newValue = (0, node.computeFn)();
                // A1 r4: a body (or `equals`) that disposed `node` must not park its value on
                // the pinned, then pooled, slot (retention until reuse). Cold: never inlined.
                if (node.gen === savedGen) {
                    const eq = node.equals;
                    // D-K: leaving an error is always a change; equals is not called on the error.
                    if ((node.evalVersion === 0 || (node.flags & 16 /* FLAG_HAS_ERROR */) !== 0 || !eq ||
                        !eq(node.value, newValue)) && node.gen === savedGen) {
                        node.value = newValue;
                        node.version = globalVersion;
                    }
                    node.flags &= ~16 /* FLAG_HAS_ERROR */;
                }
            } catch (err) {
                if (node.gen === savedGen) {
                    node.value = err;
                    node.flags |= 16 /* FLAG_HAS_ERROR */;
                    node.version = globalVersion;
                } else {
                    // The body disposed `node` and then threw. The error has
                    // nowhere to land -- the caller of the read that triggered
                    // this pull has already had its tracking state torn down.
                    // Swallow rather than corrupt a recycled slot. The
                    // canonical thrown-computed test (#168 / cached error)
                    // does NOT self-dispose, so this branch isn't reachable
                    // from the conformance set.
                }
            } finally {
                if (node.gen === savedGen) {
                    node.evalVersion = globalVersion;   // S9: before the sever (see executeEffect)
                    node.flags &= ~8 /* FLAG_COMPUTING */;
                    stale = activeObserverCurrentDep;
                }
                // K2: unwound before the first call (see executeEffect).
                currentObserver = prevObserver;
                currentOwner = prevOwner;
                cursorDepth = d;
                activeObserverCurrentDep = fixLen === 0 ? savedCur : (d === 0 ? (fixLen = 0, null) : (activeObserverCurrentDep = null, fixCursor(savedCur, d)));
                if (stale !== null) severStale(node, stale);
            }
            if (node.flags === 0) { unpinOwn(node); return; }   // disposed during body: D2 (F-b224-1) releases its pin at this frame exit
            if ((node.flags & 80 /* FLAG_ERR_OR_STALE */) !== 0) computedRunTail(node);
            return;
        }

        if (node.flags === 0) return;   // disposed during body
        node.evalVersion = globalVersion;
    }

    // --- PUBLIC API --------------------------------------------------

    // --- shared accessor methods (one set per registry, not per primitive) -------
    // update/subscribe are method-invoked (s.update(fn), s.subscribe(fn)), so `this`
    // is the read function and this[NODE_PTR] is the node. set() and peek() stay
    // closures: set() is the hot write path (a closure over `node` beats the
    // this[NODE_PTR] load and keeps `const {set} = signal()` working), and peek()'s
    // body is too cheap to absorb the node recovery.
    function sharedUpdate(fn) { const node = this[NODE_PTR]; if (this[NODE_GEN] !== node.gen) return undefined; return this.set(fn(node.value)); }
    function sharedSubscribe(fn) {
        const read = this;
        return effect(() => {
            const val = read();
            const po = currentObserver, pg = po !== null ? po.gen : 0;
            currentObserver = null;
            try {
                fn(val);
            } finally {
                currentObserver = (po !== null && po.gen === pg) ? po : null;
            }
        });
    }
    // Shared peeks (one per registry, not per primitive). Save one closure
    // allocation per signal/computed creation versus the previous per-instance
    // arrows. Method-invoked, so `this` is the read function and this[NODE_PTR]
    // is the node. Signal: direct value read. Computed: peekComputed (pullComputed's
    // steps, so the cached/short-circuit fast paths hold; a peek marks no reader, D-b186-5).
    function sharedSignalPeek() {
        const node = this[NODE_PTR];
        if (this[NODE_GEN] !== node.gen) return undefined;   // stale handle: slot recycled (ABA guard, matches read())
        return node.value;
    }
    function sharedComputedPeek() {
        const node = this[NODE_PTR];
        if (this[NODE_GEN] !== node.gen) return undefined;
        return peekComputed(node);
    }

    /**
     * Create a reactive signal.
     *
     * @template T
     * @param {T} initial            Initial value.
     * @param {object} [opts]
     * @param {(a:T,b:T)=>boolean} [opts.equals=Object.is]
     *        Equality predicate. Returning true short-circuits notification.
     * @returns {Signal<T>}
     */
    function signal(initial, opts) {
        const equals = (opts !== undefined && opts.equals !== undefined) ? opts.equals : OBJECT_IS;
        let fresh = freeNodeHead;
        if (fresh !== null) { freeNodeHead = fresh.nextFree; fresh.nextFree = null; }
        else fresh = nodeMiss();
        activeNodes = (activeNodes + 1) | 0;
        statTotalAllocations++;
        fresh.value = initial;
        fresh.flags = 32 /* FLAG_SIGNAL */;
        fresh.evalVersion = 0;
        fresh.markEpoch = 0;
        fresh.id = nodeSeq; nodeSeq = (nodeSeq + 1) | 0;
        fresh.equals = equals;
        fresh.version = globalVersion;
        statSignals++;
        {   // the captured variables are created after the node (LEDGER #135)
        const node = fresh;

        // birthGen pinned at construction. The set/read closures check
        // `node.gen === birthGen` to detect stale handles after dispose +
        // pool-slot recycling. Without this, a retained set() from a disposed
        // signal can overwrite the recycled slot's new resident; a retained
        // read() inside an active observer can create a phantom subscription
        // to the recycled slot. See probe-c1-stale-set.mjs / probe-c1-stale-read.mjs.
        const birthGen = node.gen;

        /**
         * Read the value; tracked inside an observer. Returns
         * undefined if the handle is stale, including disposed by a hook during this read.
         */
        const read = () => {
            if (node.gen !== birthGen) return undefined;
            if (currentObserver !== null) {
                let expected = activeObserverCurrentDep;
                if (expected !== null && expected.source === node) {
                    activeObserverCurrentDep = expected.nextDep;
                } else {
                    allocateLink(node, currentObserver);
                    if (node.gen !== birthGen) return undefined;   // a hook inside allocateLink disposed this node (LEDGER #44)
                }
            }
            return node.value;
        };

        read.peek = sharedSignalPeek;
        // set stays a CLOSURE (1.2.0 + the F29 `|| 1` 0-skip + the FIX-R guard): its call path is the hot
        // path, and a closure over `node` beats a shared method's this[NODE_PTR]
        // load. Keeping it a closure also restores detached `const {set}=signal()`.
        read.set = (value) => {
            if (node.gen !== birthGen) return;
            const eq = node.equals;
            if (eq && (eq(node.value, value) || node.gen !== birthGen)) return;   // equals may dispose this node (L-21)
            if (batchDepth > 0 && node.revertEpoch !== batchEpoch) {
                node.schedulerThunk = node.value;   // a signal's schedulerThunk / markEpoch hold the capture (see ReactiveNode)
                node.preBatchVersion = node.version;
                node.markEpoch = globalVersion;   // FIX-R (A3, F5; D-AUD-3): globalVersion at the capture
                node.revertEpoch = batchEpoch;
            }
            node.value = value;
            // FIX-R (A3, F5; D-AUD-3): revert only if no reader of this node saw the intermediate value
            // (else it would look current and never re-run); revertBlocked is the cold check, called last.
            if (batchDepth > 0 && node.revertEpoch === batchEpoch && eq) {
                const same = eq(node.schedulerThunk, value);
                if (node.gen !== birthGen) return;
                if (same && !revertBlocked(node)) {
                    node.version = node.preBatchVersion;
                    return;
                }
            }
            /* c8 ignore next -- 2^32 wraparound: || 1 skips the 0 "unset" sentinel (F29); A4 replaces this line */
            node.version = globalVersion = ((globalVersion + 1) | 0) || 1;
            markDownstream(node);
            if (batchDepth === 0) flushEffects();
        };
        read.update = sharedUpdate;        // shared: cold path, calls this.set (the closure above)
        read.subscribe = sharedSubscribe;  // shared: cold path, recovers via `this`

        read[NODE_PTR] = node;
        read[NODE_GEN] = birthGen;
        if (mutationHook !== null) bornDead(node);
        return read;
        }
    }

    /**
     * Create a memoised, lazy derived value. The compute body only runs when a
     * downstream observer reads it AND a dependency has changed since the last
     * read.
     *
     * @template T
     * @param {() => T} fn           Compute body.
     * @param {object} [opts]
     * @param {(a:T,b:T)=>boolean} [opts.equals=Object.is]
     *        Equality predicate. Returning true blocks propagation downstream.
     * @returns {Computed<T>}
     */
    function computed(fn, opts) {
        const equals = (opts !== undefined && opts.equals !== undefined) ? opts.equals : OBJECT_IS;
        let fresh = freeNodeHead;
        if (fresh !== null) { freeNodeHead = fresh.nextFree; fresh.nextFree = null; }
        else fresh = nodeMiss();
        activeNodes = (activeNodes + 1) | 0;
        statTotalAllocations++;
        fresh.value = undefined;
        fresh.flags = 1 /* FLAG_COMPUTED */;
        fresh.version = 0;
        fresh.evalVersion = 0;
        fresh.markEpoch = 0;
        fresh.id = nodeSeq; nodeSeq = (nodeSeq + 1) | 0;
        if (currentOwner !== null && currentOwner.flags !== 0) {   // adopted, as in createNode
            fresh.owner = currentOwner;
            fresh.nextOwned = currentOwner.firstOwned;
            if (currentOwner.firstOwned !== null) currentOwner.firstOwned.prevOwned = fresh;
            currentOwner.firstOwned = fresh;
        }
        fresh.computeFn = fn;
        fresh.equals = equals;
        statComputeds++;
        {   // the captured variables are created after the node (LEDGER #135)
        const node = fresh;

        const birthGen = node.gen;

        /**
         * Read the value (refreshed if stale); tracked inside an observer. Returns
         * undefined if the handle is stale, including disposed by a hook during this read.
         */
        const read = () => {
            if (node.gen !== birthGen) return undefined;
            if (currentObserver !== null) {
                let expected = activeObserverCurrentDep;
                if (expected !== null && expected.source === node) {
                    activeObserverCurrentDep = expected.nextDep;
                } else {
                    allocateLink(node, currentObserver);
                    if (node.gen !== birthGen) return undefined;   // a hook inside allocateLink disposed this node (LEDGER #44)
                }
            }
            if (node.evalVersion !== globalVersion) {
                refreshComputed(node, 0);
                // node.gen equals birthGen up to the refresh (the else arm re-checks after allocateLink, LEDGER #44)
                if (node.gen !== birthGen) return undefined;   // disposed during the refresh
            }
            if ((node.flags & 16 /* FLAG_HAS_ERROR */) !== 0) throwComputedError(node);
            return node.value;
        };

        read.peek = sharedComputedPeek;
        read.subscribe = sharedSubscribe;

        read[NODE_PTR] = node;
        read[NODE_GEN] = birthGen;
        if (mutationHook !== null) bornDead(node);
        return read;
        }
    }

    // --- 1.5: signalBox / computedBox -- non-callable, allocation-light API ------
    //
    // The callable signal()/computed() pay an irreducible per-primitive cost: a
    // `read` closure + (for signals) a `set` closure, both capturing `node` and
    // `birthGen`. That is the price of the ergonomic `count()` / `count.set(x)`
    // surface, and it is why creation can't reach alien-signals territory on the
    // callable path (Andrii's analysis; confirmed empirically).
    //
    // signalBox() trades the call ergonomics for allocation: it returns a PLAIN
    // OBJECT whose methods live on a shared prototype, so creation allocates one
    // object and writes two own props (NODE_PTR, NODE_GEN) -- zero closures. The
    // graph machinery underneath is identical; a box and a callable handle wrap
    // the same kind of ReactiveNode and interoperate freely in one graph.
    //
    //   const s = registry.signalBox(0);
    //   s.get();  s.set(1);  s.peek();  s.update(n => n+1);  s.subscribe(fn);
    //
    // Hot-path note: get()/set() resolve the node via this[NODE_PTR] (one prop
    // load) instead of a lexical capture. On a monomorphic box shape V8 compiles
    // that to a pointer-offset load; the cost vs the callable closure is in the
    // low single digits on read-heavy graphs and is the explicit, documented
    // tradeoff for the creation win.

    /**
     * signalBox get(): read the value; tracked inside an observer. Returns
     * undefined if the handle is stale, including disposed by a hook during this read.
     */
    function boxGet() {
        const node = this[NODE_PTR];
        if (node.gen !== this[NODE_GEN]) return undefined;   // stale: slot recycled (ABA guard)
        if (currentObserver !== null) {
            const expected = activeObserverCurrentDep;
            if (expected !== null && expected.source === node) {
                activeObserverCurrentDep = expected.nextDep;
            } else {
                allocateLink(node, currentObserver);
                if (node.gen !== this[NODE_GEN]) return undefined;   // a hook inside allocateLink disposed this node (LEDGER #44)
            }
        }
        return node.value;
    }
    function boxSet(value) {
        const node = this[NODE_PTR];
        if (node.gen !== this[NODE_GEN]) return;
        const eq = node.equals;
        if (eq && (eq(node.value, value) || node.gen !== this[NODE_GEN])) return;   // equals may dispose this node (L-21)
        // Signals only: box.set.call(effect) must not write the capture over the effect's scheduler thunk.
        if (batchDepth > 0 && node.revertEpoch !== batchEpoch && (node.flags & 32 /* FLAG_SIGNAL */) !== 0) {
            node.schedulerThunk = node.value;
            node.preBatchVersion = node.version;
            node.markEpoch = globalVersion;   // FIX-R (A3, F5; D-AUD-3): globalVersion at the capture
            node.revertEpoch = batchEpoch;
        }
        node.value = value;
        // FIX-R (A3, F5): same guard as read.set.
        if (batchDepth > 0 && node.revertEpoch === batchEpoch && eq) {
            const same = eq(node.schedulerThunk, value);
            if (node.gen !== this[NODE_GEN]) return;
            if (same && !revertBlocked(node)) {
                node.version = node.preBatchVersion;
                return;
            }
        }
        /* c8 ignore next -- 2^32 wraparound: || 1 skips the 0 "unset" sentinel (F29); A4 replaces this line */
        globalVersion = ((globalVersion + 1) | 0) || 1;
        node.version = globalVersion;
        markDownstream(node);
        if (batchDepth === 0) flushEffects();
    }
    function boxPeek() {
        const node = this[NODE_PTR];
        if (node.gen !== this[NODE_GEN]) return undefined;
        return node.value;
    }
    function boxUpdate(fn) {
        const node = this[NODE_PTR];
        if (node.gen !== this[NODE_GEN]) return;
        boxSet.call(this, fn(node.value));
    }
    // Subscribe drives an effect that reads this box's value untracked-in-callback.
    // Mirrors sharedSubscribe but calls get() through `this` (boxes aren't callable).
    function boxSubscribe(fn) {
        const box = this;
        return effect(() => {
            const val = box.get();
            const po = currentObserver, pg = po !== null ? po.gen : 0;
            currentObserver = null;
            try { fn(val); } finally { currentObserver = (po !== null && po.gen === pg) ? po : null; }
        });
    }
    /**
     * computedBox get(): read the value (refreshed if stale); tracked inside an observer. Returns
     * undefined if the handle is stale, including disposed by a hook during this read.
     */
    function boxComputedGet() {
        const node = this[NODE_PTR];
        if (node.gen !== this[NODE_GEN]) return undefined;
        if (currentObserver !== null) {
            const expected = activeObserverCurrentDep;
            if (expected !== null && expected.source === node) {
                activeObserverCurrentDep = expected.nextDep;
            } else {
                allocateLink(node, currentObserver);
                if (node.gen !== this[NODE_GEN]) return undefined;   // a hook inside allocateLink disposed this node (LEDGER #44)
            }
        }
        return pullComputed(node);
    }
    function boxComputedPeek() {
        const node = this[NODE_PTR];
        if (node.gen !== this[NODE_GEN]) return undefined;
        return peekComputed(node);
    }

    // Shared prototypes -- methods defined once per registry, inherited by every box.
    const SIGNAL_BOX_PROTO = {
        get: boxGet,
        set: boxSet,
        peek: boxPeek,
        update: boxUpdate,
        subscribe: boxSubscribe,
    };
    const COMPUTED_BOX_PROTO = {
        get: boxComputedGet,
        peek: boxComputedPeek,
        subscribe: boxSubscribe,
    };

    /**
     * Allocation-light, non-callable signal. Returns a plain object on a shared
     * prototype: `{ get, set, peek, update, subscribe }`. Interoperates with
     * callable signal()/computed() in the same graph.
     * @template T
     * @param {T} initial
     * @param {object} [opts]
     * @param {(a:T,b:T)=>boolean} [opts.equals=Object.is]
     * @returns {SignalBox<T>}
     */
    function signalBox(initial, opts) {
        const equals = (opts !== undefined && opts.equals !== undefined) ? opts.equals : OBJECT_IS;
        let node = freeNodeHead;
        if (node !== null) { freeNodeHead = node.nextFree; node.nextFree = null; }
        else node = nodeMiss();
        activeNodes = (activeNodes + 1) | 0;
        statTotalAllocations++;
        node.value = initial;
        node.flags = 160 /* FLAG_SIGNAL_BOX */;
        node.evalVersion = 0;
        node.markEpoch = 0;
        node.id = nodeSeq; nodeSeq = (nodeSeq + 1) | 0;
        node.equals = equals;
        node.version = globalVersion;
        statSignals++;
        // Object.create(proto) allocates the box already on the shared prototype's
        // map -- no setPrototypeOf transition (which deopts the object to dictionary
        // mode and blows the method-call ICs to megamorphic). Own props are then
        // added in a stable order, keeping every box monomorphic.
        const box = Object.create(SIGNAL_BOX_PROTO);
        box[NODE_PTR] = node;
        box[NODE_GEN] = node.gen;
        if (mutationHook !== null) bornDead(node);
        return box;
    }

    /**
     * Allocation-light, non-callable computed. Returns `{ get, peek, subscribe }`
     * on a shared prototype.
     * @template T
     * @param {() => T} fn
     * @param {object} [opts]
     * @param {(a:T,b:T)=>boolean} [opts.equals=Object.is]
     * @returns {ComputedBox<T>}
     */
    function computedBox(fn, opts) {
        const equals = (opts !== undefined && opts.equals !== undefined) ? opts.equals : OBJECT_IS;
        let node = freeNodeHead;
        if (node !== null) { freeNodeHead = node.nextFree; node.nextFree = null; }
        else node = nodeMiss();
        activeNodes = (activeNodes + 1) | 0;
        statTotalAllocations++;
        node.value = undefined;
        node.flags = 129 /* FLAG_COMPUTED_BOX */;
        node.version = 0;
        node.evalVersion = 0;
        node.markEpoch = 0;
        node.id = nodeSeq; nodeSeq = (nodeSeq + 1) | 0;
        if (currentOwner !== null && currentOwner.flags !== 0) {   // adopted, as in createNode
            node.owner = currentOwner;
            node.nextOwned = currentOwner.firstOwned;
            if (currentOwner.firstOwned !== null) currentOwner.firstOwned.prevOwned = node;
            currentOwner.firstOwned = node;
        }
        node.computeFn = fn;
        node.equals = equals;
        statComputeds++;
        const box = Object.create(COMPUTED_BOX_PROTO);
        box[NODE_PTR] = node;
        box[NODE_GEN] = node.gen;
        if (mutationHook !== null) bornDead(node);
        return box;
    }


    /**
     * Create an eagerly-run side effect that re-executes whenever its tracked
     * dependencies change. The body runs synchronously on creation.
     *
     * An effect that creates nested effects/computeds in its body owns them via
     * the v1.2 owner tree: when this effect re-runs or is disposed, owned
     * children are cascade-disposed before the new run.
     *
     * Errors thrown by the effect body propagate to the caller of `set()` (or
     * to the scheduler trampoline). The effect's dependency state is fully
     * restored before the error propagates. Multiple throws in the same flush
     * pass aggregate into an `AggregateError` at the trigger.
     *
     * A run that reads a value a later write in the same evaluation changes runs
     * again (F-b33-1); a body that never settles throws an Error prefixed
     * `"CycleError:"` -- from this call itself when the loop forms on the first run,
     * with or without a synchronous scheduler. Any throw that escapes this call (a
     * CycleError, a body throw, a throwing scheduler, or a truthy non-function
     * scheduler) disposes the effect first; a deferred first run (async scheduler)
     * that throws later leaves it live.
     *
     * One exception (D-b183-2, D-b186-4), for an effect created WITHOUT a scheduler only:
     * when the first run read a value a write in the same run changed and this call is
     * made outside any batch and flush, the effect re-runs at once, before the error
     * reaches this call. If that re-run completes and the effect is still live, the
     * re-run supersedes the first run's error: this call returns the live handle and the
     * error is dropped. A re-run that throws throws from this call (that error, not the
     * first one) and disposes the effect. Inside a batch or a flush the first error
     * throws and disposes as above. With a scheduler (synchronous or deferred), any
     * error that escapes the first pass throws from this call and disposes the effect,
     * even when a stale re-run completed (from the body or from the scheduler itself:
     * this call cannot tell them apart). A stale drain in which another effect throws:
     * this call throws that error and disposes the new effect, as on 91c507df.
     *
     * @param {() => void} fn        Effect body.
     * @param {object} [opts]
     * @param {(run:()=>void)=>void} [opts.scheduler]
     *        Optional trampoline (e.g. queueMicrotask, requestAnimationFrame).
     *        Receives a `run` callback that the scheduler must eventually invoke.
     *        The thunk is cached per-node and gen-bound, so a stale schedule
     *        fired post-dispose against a recycled slot is a guaranteed no-op.
     *        A scheduler that throws on a re-schedule (any run after the first)
     *        leaves the effect live: the next change to a dependency schedules it
     *        again; so does a scheduled run that throws inside a flush (the error
     *        propagates out of `run`). KNOWN exceptions: a deferred scheduler's
     *        `run` called outside a flush whose pre-walk throws strands the effect
     *        (flushEffects F3 / F4 (a)); flushEffects F3 / F4 (b)-(d). A deferred
     *        scheduler that stores `run` and then throws gets a second scheduler
     *        call in the same pending period (the stored `run` still runs the
     *        effect once; no double run).
     * @returns {() => void}         Dispose function. Idempotent. Safe to call
     *                               after registry.destroy() or registry.reset().
     *                               The disposal always finishes; what its cleanups
     *                               threw is thrown at the end (one error as it is,
     *                               several as an `AggregateError`).
     */
    function effect(fn, opts) {
        const scheduler = (opts !== undefined) ? opts.scheduler : undefined;
        const node = createNode(undefined, 2 /* FLAG_EFFECT */);
        node.computeFn = fn;
        node.scheduler = scheduler;
        statEffects++;

        let firstRunError = null;
        let threw = false;
        // birthGen is captured BEFORE the first run: a first run that disposes
        // its own effect lets the slot be recycled (gen bumped), so the dispose
        // tail after the catch and the returned handle (disposeFn guard + NODE_GEN
        // stamp) key on this pre-run gen and never touch the slot's new resident.
        const birthGen = node.gen;
        if (mutationHook !== null) bornDead(node);
        try {
            if (node.gen !== birthGen) { /* an op-1 listener disposed it: no first run, the handle below is stale from birth (L-24) */ }
            else if (node.scheduler) {
                const gen = node.gen | 0;
                // Cache the gen-bound thunk so re-schedules reuse the same closure.
                // The inline guard preserves ABA correctness across dispose+recycle
                // (enterDeath bumps gen -> stale thunk no-ops).
                node.schedulerThunk = () => {
                    if (node.gen === gen && (node.flags & 2 /* FLAG_EFFECT */) !== 0) executeEffect(node);
                };
                scheduler(node.schedulerThunk);
            } else {
                executeEffect(node);
            }
        } catch (err) {
            threw = true;
            firstRunError = err;
        }

        let disposed = false;
        const disposeFn = function dispose() {
            if (disposed) return;
            disposed = true;
            if (node.gen !== birthGen) return;
            if (node.flags !== 0) {
                disposeGuarded(node);
            }
        };

        // Effect handles are first-class introspection handles (1.2.1): stamp
        // the same NODE_PTR / NODE_GEN pair signal() and computed() stamp, so
        // describe / track / dependencies / graph / findPath / ownerTree work
        // when handed the dispose handle directly. NODE_GEN mirrors birthGen
        // -- introspection validity agrees exactly with the disposer's own
        // stale-guard. (Pre-existing gap on every prior version: the disposer
        // was a bare closure and liveNode() reported live effects as stale.)
        disposeFn[NODE_PTR] = node;
        disposeFn[NODE_GEN] = birthGen;

        if (threw) {
            // F5 (D-b183-2): requeueStaleEffect recorded this effect's completed immediate re-run ->
            // keep it and drop the first run's error. Unscheduled effects only (D-b186-4): with a
            // scheduler the error may be the scheduler's own, which the witness cannot tell from the
            // body's, so it throws and disposes as on 91c507df. One-shot witness. gen === birthGen: never
            // disposed, so node.id is still the id it had before the first run (and a re-run that
            // was followed by a dispose throws as before, never returns a dead handle).
            // gen === birthGen alone has no tooth: NOGEN survives (requeueStaleEffect records only while
            // gen === g, and no user code runs between that record and this test). Its conjunctions have
            // one: GENBOTH (+ requeue's gen === g dropped) dies on test/114 F5-DD (a later effect in the
            // same drain disposes the new effect after its re-run); TRIPLE (NOEV + NOGENREQ + NOGEN) also
            // dies on F5-DS (the re-run disposes its own effect).
            // No local for the witness: a block const takes a register in every path's frame (10 vs 9).
            if (!scheduler && staleDoneId === node.id && node.gen === birthGen) { staleDoneId = null; return disposeFn; }
            staleDoneId = null;
            disposeFn();
            throw firstRunError;
        }
        return disposeFn;
    }

    function dispose(api) {
        const node = api?.[NODE_PTR];
        if (!node) {
            if (typeof api === "function" && typeof api.peek !== "function") api();
            return;
        }
        // Stale handle: nothing to do -- except on a node whose teardown a stack overflow cut short. With no
        // teardown open, disposeNode then resumes it.
        if (api[NODE_GEN] !== node.gen) { if (dyingHead !== null) disposeStale(node); return; }
        if (node.flags !== 0) {
            disposeGuarded(node);
        }
    }

    // D-B2 (1.6.0): public dispose entries in progress (dispose(api), the effect / restored-effect
    // handles, effect()'s first-run-throw tail). The cleanups and op-2 / op-4 listeners a dispose
    // runs see disposeDepth > 0, so snapshot() refuses inside them. Smi (bounded by the JS stack).
    // Cold: never inside the pinned disposeNode body.
    var disposeDepth = 0;
    // C-RESET D-6 (ADDENDUM 3, 2b): the AggregateError resetRounds() leaves for reset() to throw
    // AFTER batch()'s closing flush (so a flush error rides in it, last). Set and cleared only by
    // reset() / resetRounds(); null outside a reset. Cold.
    var resetFail = null;
    /**
     * rungc-163 / rungc-split: the leaf test + the teardown of a LEAF, out of line (> 460 B: never inlined). The callers test hooks /
     * queue / pin / owned / cleanup first (no mutation / lifecycle hook, no stranded teardown, no child, no cleanup); the helper tests
     * the shape itself: no subscriber, at most 2 dep links, not running or dying, no runWithOwner scope open. false = not a leaf,
     * nothing written. No user code can run, so enterDeath + the detach + the dep loop + the epilogue collapse to straight-line writes
     * with the same end state (one gen step of +2 = enterDeath's + the epilogue's; dyingCount and disposeDepth net 0, not touched). No
     * loop and no call: a stack overflow can land only at the entry, before the first write. No td* writes: the top-level caller
     * (disposeGuarded, no teardown open) ends the operation with tdFresh = tdOpen; in cascadeLoop the cascade's teardown is open
     * (x <= 1000, nothing is stripped). 1.6.2's prologue writes are dead under Q2R. Read order: d2 before d is unlinked, d2's sub
     * neighbours after (an adjacent sub of the same source is rewritten by d's unlink).
     * @private
     */
    function tryLeafDispose(node) {
        if (!(scopeDepth === 0 && node.headSub === null && (node.flags & 264 /* FLAG_COMPUTING | FLAG_DYING */) === 0 && (node.headDep === node.tailDep || node.headDep.nextDep === node.tailDep))) return false;
        const f = node.flags;
        if (currentObserver === node) currentObserver = null;
        if (currentOwner === node) currentOwner = null;
        if (node === flushCur) flushCur = null;
        const o = node.owner;
        if (o !== null) {
            if (node.prevOwned !== null) node.prevOwned.nextOwned = node.nextOwned; else o.firstOwned = node.nextOwned;
            if (node.nextOwned !== null) node.nextOwned.prevOwned = node.prevOwned;
            node.prevOwned = null;
            node.nextOwned = null;
        }
        const d = node.headDep;
        if (d !== null) {
            const d2 = d.nextDep;
            const src = d.source, pS = d.prevSub, nS = d.nextSub;
            node.headDep = null;
            node.tailDep = null;
            if (pS !== null) pS.nextSub = nS; else src.headSub = nS;
            if (nS !== null) nS.prevSub = pS; else src.tailSub = pS;
            d.source = null;
            d.target = null;
            d.nextDep = null;
            d.prevSub = null;
            d.nextSub = null;
            d.nextFree = freeLinkHead;
            freeLinkHead = d;
            activeLinks = (activeLinks - 1) | 0;
            if (d2 !== null) {
                const src2 = d2.source, pS2 = d2.prevSub, nS2 = d2.nextSub;
                if (pS2 !== null) pS2.nextSub = nS2; else src2.headSub = nS2;
                if (nS2 !== null) nS2.prevSub = pS2; else src2.tailSub = pS2;
                d2.prevDep = null;
                d2.source = null;
                d2.target = null;
                d2.nextDep = null;
                d2.prevSub = null;
                d2.nextSub = null;
                d2.nextFree = freeLinkHead;
                freeLinkHead = d2;
                activeLinks = (activeLinks - 1) | 0;
            }
        }
        node.computeFn = undefined;
        node.cleanupFn = undefined;
        node.scheduler = undefined;
        node.schedulerThunk = undefined;
        node.value = undefined;
        node.equals = undefined;
        node.tailSub = null;
        node.owner = null;
        node.revertEpoch = 0;
        node.preBatchVersion = 0;
        node.nextMark = null;
        node.flags = 0;
        node.gen = (node.gen + 2) | 0;   // enterDeath's step + the epilogue's
        node.nextFree = freeNodeHead;
        freeNodeHead = node;
        activeNodes = (activeNodes - 1) | 0;
        if ((f & 32) !== 0) statSignals--;
        else if ((f & 1) !== 0) statComputeds--;
        else statEffects--;
        statTotalDisposals++;
        return true;
    }
    /** rungc-split (s'): dispose(api) on a stale handle while a teardown a stack overflow cut short exists (cold): resume it with no
     * teardown open (51f142ea's guard, unchanged). @private */
    function disposeStale(node) {
        if (node.flags === 256 /* FLAG_DYING */ && tdWalks === 0) disposeGuarded(node);
    }
    function disposeGuarded(node) {
        // F-LATE-1 (LEDGER #132): a public dispose at depth 0 outside a flush runs as a batch (epoch
        // bump, depth 1), unless the no-callback block below takes it, and flushes once the node is fully disposed, so a cleanup write only queues;
        // an entry queued before the disposal is then skipped (flags 0, F21). Inside batch() or a flush the
        // enclosing bracket flushes. Error policy = batch(): a closing-flush error replaces one in flight.
        if (batchDepth !== 0 || isFlushing) {
            disposeDepth++;
            try { disposeNode(node); } finally { disposeDepth--; }
            return;
        }
        // rungc-163: no hook, no lifecycle hook, no stranded teardown, an empty queue, no pin, no child and no cleanup -> the disposal
        // runs no user code and the closing flush would do nothing but end the operation (tdFresh = tdOpen): skip the bracket.
        // A leaf (no subscriber, at most 2 deps, not running, no scope open) goes out of line with no loop and no call (tryLeafDispose; only with no teardown open, Q2R).
        if (mutationHook === null && lifecycleCount === 0 && dyingHead === null && activeQueueLen === 0 && pinnedHead === null && node.firstOwned === null && node.cleanupFn === undefined) {
            if (tdWalks === 0 && tryLeafDispose(node)) { tdFresh = tdOpen; return; }
            disposeDepth++;
            try { disposeNode(node); } finally { disposeDepth--; tdFresh = tdOpen; }
            return;
        }
        batchEpoch = (batchEpoch + 1) | 0;
        if (batchEpoch === 0) batchEpoch = 1;
        batchDepth = 1;
        disposeDepth++;
        try { disposeNode(node); } finally { disposeDepth--; batchDepth = 0; flushShielded(); }
    }

    /**
     * Coalesce multiple synchronous writes into a single effect-flush pass.
     * Nested batches are merged -- only the outermost close triggers the flush.
     *
     * Pre-batch revert (1.2.0; narrowed by FIX-R, A3 / F5, checked at the set
     * back since D-AUD-3): if a signal is set, then set back to its pre-batch
     * value (under its `equals`) before the outer close, the version bump is
     * reverted and downstream effects/computeds do not fire -- ONLY if no reader
     * of that signal saw the intermediate value: none of its current subscribers
     * is running at the set back, and none was re-evaluated since the signal's
     * first write in the batch (its capture). If one was (a computed read
     * mid-batch, an effect created mid-batch), the set back is a normal write: it
     * bumps the version and marks downstream, so no reader keeps the intermediate
     * value. A body that ran in the batch but does not read the signal does not
     * block its revert. The check compares int32 version stamps: exact only while
     * the subscriber's stamp is within 2^31 version bumps of the capture.
     *
     * NOT transactional: an exception inside the body does NOT roll back applied
     * writes. Effects that have not yet fired for the pending writes do still
     * run on batch close with the post-throw values.
     *
     * @template T
     * @param {() => T} fn
     * @returns {T}
     */
    function batch(fn) {
        if (batchDepth === 0) {
            batchEpoch = (batchEpoch + 1) | 0;
            // 2^32 wraparound sentinel: batchEpoch is bumped here and in the two top-level
            // disposal brackets (disposeGuarded, cascadeOwned) (and reset to 1 by destroy()), so
            // reaching 0 costs 4,294,967,295 top-level batch() calls or top-level disposals. Kept
            // because revertEpoch comparisons treat 0 as "no capture".
            /* c8 ignore next -- 2^32 wraparound; unreachable without ~4.3e9 batches or top-level disposals */
            if (batchEpoch === 0) batchEpoch = 1;
        }
        batchDepth = (batchDepth + 1) | 0;
        try {
            return fn();
        } finally {
            batchDepth = (batchDepth - 1) | 0;
            if (batchDepth === 0) flushEffects();
        }
    }

    /**
     * Returns true iff a read RIGHT NOW would record a dependency on this
     * registry. Mirrors the engine's own read-trap predicate (both flags).
     * False inside untrack(), subscribe callbacks, onCleanup bodies,
     * watch/when callbacks, and outside any observer. For wrapper libraries
     * (lite-store, lite-query, lite-form) that lazily allocate signals on
     * property reads. Per-registry. ~1-2 ns.
     * @returns {boolean}
     */
    /**
     * Returns true iff a read RIGHT NOW would record a dependency on this
     * registry. Mirrors the engine's own read-trap predicate (both flags).
     * False inside untrack(), subscribe callbacks, onCleanup bodies,
     * watch/when callbacks, and outside any observer. For wrapper libraries
     * (lite-store, lite-query, lite-form) that lazily allocate signals on
     * property reads. Per-registry. ~1-2 ns.
     * @returns {boolean}
     */
    function isTracking() {
        return currentObserver !== null && currentObserver.flags !== 0;
    }

    function untrack(fn) {
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        currentObserver = null;
        try {
            return fn();
        } finally {
            currentObserver = (po !== null && po.gen === pg) ? po : null;
        }
    }

    function getOwner() {
        return currentOwner !== null && currentOwner.flags !== 0 ? describeNode(currentOwner) : undefined;
    }
    function runWithOwner(ownerHandle, fn) {
        let node = liveNode(ownerHandle);
        // An owner that is being disposed still adopts (1.6.2): the child is disposed with it. Its kind is in the
        // parked flags; a dying signal is no owner.
        if (node === undefined) {
            node = dyingNode(ownerHandle);
            if (node !== undefined && (node.revertEpoch & 3) === 0) node = undefined;
        }
        const pw = currentOwner, pwg = pw !== null ? pw.gen : 0;
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        currentOwner = (node !== undefined && (node.flags & 259 /* FLAG_COMPUTED | FLAG_EFFECT | FLAG_DYING */) !== 0) ? node : null;
        currentObserver = null;
        const scoped = currentOwner !== null;
        if (scoped) scopeOwners[scopeDepth++] = currentOwner;   // D-b183-3: no call between this push and the try
        try {
            return fn();
        } finally {
            if (scoped) scopeOwners[--scopeDepth] = null;
            // S10: gen-safe restore (the #30 idiom) -- fn may dispose the saved owner/observer.
            currentOwner = (pw !== null && pw.gen === pwg) ? pw : null;
            currentObserver = (po !== null && po.gen === pg) ? po : null;
            if (scoped && node.flags === 0) unpinScope(node);   // SG2 (F-b224-1): a scope on a disposed owner closed -> release its scope pin
        }
    }
    /**
     * Run `fn` in a detached ownership scope: nodes (effects / computeds)
     * created inside `fn` are NOT adopted by the enclosing owner, so they
     * survive the enclosing effect's re-runs and disposal. Use this for
     * long-lived reactive work spawned lazily from inside a consumer effect
     * (e.g. a query watcher created on first read) -- without it, the
     * enclosing effect owns the watcher and cascade-disposes it on its next
     * run. The caller is responsible for disposing anything created here
     * (there is no owner to do it automatically).
     *
     * Detaches BOTH ownership and tracking for the duration of `fn`, so reads
     * performed directly in `fn` (outside any inner effect/computed body) do
     * not link the enclosing observer either. Inner effect/computed bodies
     * establish their own owner+observer scopes as usual.
     *
     * Mirrors Solid's `createRoot` for the lifecycle axis. Returns whatever
     * `fn` returns (typically a disposer or the created handle).
     */
    function createRoot(fn) {
        const pw = currentOwner, pwg = pw !== null ? pw.gen : 0;
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        currentOwner = null;
        currentObserver = null;
        try {
            return fn();
        } finally {
            // S10: gen-safe restore (the #30 idiom) -- fn may dispose the saved owner/observer.
            currentOwner = (pw !== null && pw.gen === pwg) ? pw : null;
            currentObserver = (po !== null && po.gen === pg) ? po : null;
        }
    }

    /**
     * Register a function to run when the enclosing effect/computed re-runs or
     * is disposed. Cascade order on disposal is inside-out: an effect's owned
     * children's cleanups run BEFORE this one (#238 / #241 / #243).
     *
     * No-op if called outside an effect / computed body, or after the enclosing owner
     * was disposed (the same no-op a body that disposed itself already gets): fn is dropped. An fn
     * attached with runWithOwner to an owner whose disposal has already reached its own cleanups may be
     * dropped too.
     *
     * If a cleanup throws while the node is being disposed, the node's other cleanups still run and the
     * disposal finishes. Before a re-run the cleanups after the throwing one are dropped.
     *
     * A cleanup attached with runWithOwner to a node that has not run yet runs before that
     * node's first run, as today. If one throws, the owned children are still all disposed, the cleanups
     * after the throwing one in that list are dropped (as at every re-run), and the first run still runs its
     * body; the error is then that run's error: a computed caches it (AggregateError [cleanup errors..., body
     * error] when more than one) until its next dependency change, an effect rethrows it from the run.
     *
     * @param {() => void} fn
     */
    function onCleanup(fn) {
        if (typeof fn !== "function") throwNotCleanup();   // out of line: this body stays under 100 B (Maglev small-function limit)
        const o = currentOwner;
        if (o !== null && o.flags !== 0) {
            const existing = o.cleanupFn;
            if (existing === undefined) o.cleanupFn = fn;
            else if (typeof existing === "function") o.cleanupFn = [existing, fn];
            else existing.push(fn);
        }
    }

    /**
     * Snapshot of registry counters. Useful for diagnostics and tests --
     * e.g. asserting that `activeNodes` returns to a baseline after teardown.
     *
     * Returns 13 keys: ten live gauges (`signals`, `computeds`, `effects`,
     * `activeNodes`, `activeLinks`, `pooledLinks`, `nodePoolCapacity`,
     * `linkPoolCapacity`, `nodePoolPopulation`, `linkPoolPopulation`) plus three cumulative lifecycle counters added in 1.4.0
     * (`totalAllocations`, `totalDisposals`, `poolGrowths`). The counters are
     * monotonic over the registry's life and zeroed only by {@link destroy}
     * ({@link reset} keeps them: totalDisposals grows by the nodes it disposes); sample
     * them over time to derive allocation rate, pool-reuse ratio, and graph churn
     * without the engine computing rates itself. In a quiescent registry
     * `totalAllocations - totalDisposals === activeNodes`. Box nodes
     * (`signalBox` / `computedBox`) are counted exactly as callable nodes.
     * @returns {RegistryStats}
     */
    function stats() {
        return {
            signals: statSignals,
            computeds: statComputeds,
            effects: statEffects,
            activeLinks,
            pooledLinks: currentLinkCapacity - activeLinks,
            linkPoolCapacity: currentLinkCapacity,
            nodePoolCapacity: currentNodesCapacity,
            // 1.4.5 backport: TRUE pool population (objects built, nodePoolLen / linkPoolLen),
            // distinct from the *Capacity ledgers above. Under prealloc:"lazy" (or a
            // silently-flipped `prealloc` typo) population stays 0 while capacity reads
            // the ledger -- so a mis-set prealloc is now observable, not telemetry-blind.
            nodePoolPopulation: nodePoolLen,
            linkPoolPopulation: linkPoolLen,
            activeNodes,
            // 1.4: cumulative lifecycle counters (monotonic; zeroed by destroy(), kept by reset()).
            // Derive: allocationRate = deltatotalAllocations/deltat; poolReuseRate =
            // 1 - poolGrowths*initialCap/totalAllocations; avgLifetime ~ totalDisposals/rate.
            totalAllocations: statTotalAllocations,
            totalDisposals: statTotalDisposals,
            poolGrowths: statPoolGrowths
        };
    }

    // C-RESET D-2: the constructor's capacity ledgers; destroy() rebases currentNodesCapacity /
    // currentLinkCapacity to them (growth doubles those). Cold: read only by destroy().
    const initialNodesCapacity = currentNodesCapacity;
    const initialLinkCapacity = currentLinkCapacity;

    /**
     * Shut the registry down (C-RESET D-2 / D-3): invalidate every node and link at once,
     * release both pools, rebase the capacity ledgers to the constructor values (pooledLinks then
     * reads the full link capacity), zero the other live gauges and the three cumulative counters
     * (totalAllocations, totalDisposals, poolGrowths), reset the global clock (globalVersion,
     * batchEpoch) to 1, and clear the onGraphMutation stack (a held off() becomes a no-op). Node
     * ids are not rewound. Runs NO cleanup and fires NO op 2: shutdown never runs user code -- use
     * {@link reset} to dispose every node with its cleanups. All previously-issued read / set /
     * dispose closures become safe no-ops (every node's `gen` bump invalidates any outstanding
     * handle). The registry stays usable: the next node or link regrows the pools lazily from
     * the constructor config. Throws `[lite-signal] destroy: graph not settled (...)`, before any
     * state is touched, while a flush, batch, computed / effect body, dispose, reset or
     * onGraphMutation listener is in flight (C-RESET D-4).
     */
    function destroy() {
        const ns = notSettled();
        if (ns !== 0) throw new Error("[lite-signal] destroy: graph not settled (" + NOT_SETTLED_REASON[ns] + ")");
        for (let ci = 0; ci < nodePool.length; ci++) {
            const ch = nodePool[ci];
            for (let i = 0; i < ch.length; i++) {
                const n = ch[i];
                if (n === undefined) break;   // the segment's unused tail
                n.value = undefined;
                n.computeFn = undefined;
                n.cleanupFn = undefined;
                n.equals = undefined;
                n.scheduler = undefined;
                n.schedulerThunk = undefined;
                n.flags = 0;
                for (let l = n.headDep; l !== null;) {   // the links in use; the free ones follow below
                    const x = l.nextDep;
                    l.source = null;
                    l.target = null;
                    l.prevDep = null;
                    l.nextDep = null;
                    l.prevSub = null;
                    l.nextSub = null;
                    l = x;
                }
                n.headDep = null;
                n.tailDep = null;
                n.headSub = null;
                n.tailSub = null;
                n.version = 0;
                n.evalVersion = 0;
                n.markEpoch = 0;
                n.revertEpoch = 0;
                n.preBatchVersion = 0;

                n.owner = null;
                n.prevOwned = null;
                n.nextOwned = null;
                n.firstOwned = null;
                n.nextMark = null;

                if (lifecycleCount !== 0) dropLifecycleHooks(n);   // LEDGER #40: drop the slot's observeObservers regs: a held stale handle retains none, lifecycleCount stays exact
                n.gen = (n.gen + 1) | 0;

                n.nextFree = null;   // C-RESET D-2: a held stale handle retains its own node, never the pool
            }
        }
        nodePool.length = 0;
        nodePoolLen = 0;
        seg = null;
        segN = 0;
        freeNodeHead = null;
        effectQueueA.length = 0;
        effectQueueB.length = 0;

        for (let l = freeLinkHead; l !== null;) { const x = l.nextFree; l.nextFree = null; l = x; }   // clean but for nextFree
        linkPoolLen = 0;
        freeLinkHead = null;
        // Saved cursors of long-unwound frames (the guard proved cursorDepth === 0): trim the log back to
        // its 48 preallocated slots (shrinking keeps it packed), then null them.
        fixLog.length = 48;
        for (let i = 0; i < fixLog.length; i++) fixLog[i] = null;
        fixLen = 0;

        pinnedHead = null;   // A1.8: pinned slots are released with the rest of the pool
        dyingHead = null;   // cut teardowns are gone too; a walk still open sees flags 0 and stops
        dyingCount = 0;
        scopePinHead = null;   // SG2: scope pins likewise; armDepth is not zeroed here (R1bNZ)
        flushCur = null;
        // C-RESET D-2: the next node / link miss regrows the pools from the constructor config.
        currentNodesCapacity = initialNodesCapacity;
        currentLinkCapacity = initialLinkCapacity;
        activeNodes = 0;
        activeLinks = 0;
        activeQueueLen = 0;
        isFlushing = false;
        batchDepth = 0;
        cascadeBatch = 0;   // F-LATE-1 (LEDGER #132): cascadeOwned's bracket level goes with batchDepth
        currentObserver = null;
        currentOwner = null;
        activeObserverCurrentDep = null;
        globalVersion = 1;
        batchEpoch = 1;
        statSignals = 0;
        statComputeds = 0;
        statEffects = 0;
        statTotalAllocations = 0;
        statTotalDisposals = 0;
        statPoolGrowths = 0;

        for (let i = 0; i < flushErrorCount; i++) flushErrorBuffer[i] = null;
        flushErrorCount = 0;
        flushErrorBuffer.length = 0;

        // C-RESET D-3: clear the onGraphMutation stack. Every entry is marked dead, so a held
        // off() is a no-op and cannot re-seat a listener on the emptied stack.
        let e = hookTop;
        hookTop = null;
        mutationHook = null;
        while (e !== null) {
            const below = e.below;
            e.live = false;
            e.w = null;
            e.below = null;
            e.above = null;
            e = below;
        }
    }

    /**
     * C-RESET D-4: the in-flight guard reset() and destroy() share. Returns a Smi reason code,
     * 0 = settled, else an index into NOT_SETTLED_REASON, checked in this order: a flush, a
     * public dispose or a reset (disposeDepth: their cleanups and listeners), a batch, a running
     * computed / effect body (currentObserver, or cursorDepth for untrack() inside one), or an
     * onGraphMutation listener (hookDepth). The callers build the throw text, so this allocates
     * nothing. Cold.
     * @private
     */
    function notSettled() {
        if (isFlushing) return 1;
        // C-RESET A3': before batchDepth, so a reset() / destroy() from a cleanup or listener
        // that reset() runs (inside its batch) reports "dispose or reset in progress".
        if (disposeDepth > 0) return 5;
        if (batchDepth > cascadeBatch) return 2;
        if (currentObserver !== null) return 3;
        if (cursorDepth !== 0) return 4;
        if (hookDepth > 0) return 6;
        return 0;
    }

    /**
     * Dispose every live node and keep the registry (C-RESET). The owner cascade runs
     * inside-out; onGraphMutation fires op 2 once per node and op 4 per dep link,
     * onDisconnect fires on a source's last-subscriber loss. Order: rounds of three phases --
     * effects, then computeds, then signals -- each walking the pool from the highest slot down
     * and disposing every live root of that kind (no owner, or one that is already being disposed);
     * in a fresh registry that is newest first, consumers before producers. Rounds repeat while nodes stay live. Runs inside batch(),
     * so cleanup writes do not flush mid-reset.
     *
     * Each cleanup runs once, and every disposal finishes whatever the cleanups and listeners
     * throw (1.6.2). A cleanup that keeps creating children hits the limit of the disposal walk:
     * past about 500000 new nodes they are freed without their cleanups, with a CycleError.
     * Rounds count toward maxFlushPasses only when they create nodes (new roots need another
     * round) or make no progress; past that it throws an AggregateError carrying every collected
     * error, survivors live: `[lite-signal] reset: cleanups kept creating nodes (...)` or
     * `[lite-signal] reset: no progress (...)`, an error of batch()'s closing flush last.
     * Otherwise one cleanup error is rethrown as-is; two or more become an `AggregateError`
     * ("reset: cleanups threw") in throw order. Throws `[lite-signal] reset: graph not settled (...)`, before any state is touched,
     * while a flush, dispose, reset, batch, computed / effect body or onGraphMutation listener is
     * in flight (C-RESET D-4). A reset() from a cleanup of an owner's top-level re-run disposes
     * everything that is still live, but leaves the nodes already being disposed to that re-run:
     * their remaining cleanups run after reset() returned. The re-running node itself is disposed by
     * that reset(), its onCleanup functions included; only when one of those called reset() do the
     * later ones run after it returned.
     *
     * stats(): the live gauges (signals, computeds, effects, activeNodes, activeLinks) fall to 0
     * (after such a nested reset() they still count the nodes being disposed, until those finish);
     * totalAllocations and poolGrowths are kept; totalDisposals grows by the nodes disposed;
     * capacities and pools stay (C-RESET D-1). Node ids continue (nodeSeq is not rewound). Every
     * old handle reads undefined and its set is a no-op. Allocates nothing unless a cleanup or
     * listener throws, the disposal walk's limit trips (a CycleError) or the maxFlushPasses bound is
     * reached (the D-6 AggregateError).
     */
    function reset() {
        const ns = notSettled();
        if (ns !== 0) throw new Error("[lite-signal] reset: graph not settled (" + NOT_SETTLED_REASON[ns] + ")");
        let errs = null;
        let fe = null;
        let fthrew = false;   // a flag, not fe !== null: a closing flush may throw null / undefined
        // disposeDepth (A3'): a reset() / destroy() from a cleanup or listener reports "dispose or
        // reset in progress". batch()'s closing flushEffects releases pinned slots on a normal exit;
        // on an abnormal one reset throws and the next nodeMiss releases them.
        disposeDepth++;
        try { errs = batch(resetRounds); } catch (e) { fe = e; fthrew = true; } finally { disposeDepth--; }
        fixLog.length = 48;
        if (resetFail !== null) {
            const a = resetFail;
            resetFail = null;
            if (fthrew) a.errors.push(fe);
            throw a;
        }
        if (fthrew) throw fe;
        if (errs !== null) {
            if (errs.length === 1) throw errs[0];
            throw new AggregateError(errs, "reset: cleanups threw");
        }
    }

    /**
     * reset()'s rounds, run as batch(resetRounds) (hoisted: no closure per call). Returns null,
     * or the cleanup / listener errors in throw order (with the D-6 AggregateError, the only
     * allocations: error or bound path only).
     * All rounds are one open teardown (see disposeNode). The loop lives in its own function: a stack
     * overflow raised while V8 replaces a hot loop's frame can skip that frame's own finally (seen in
     * review), and the counters must come down.
     * Cold.
     * @private
     */
    function resetRounds() {
        if (tdWalks === 0) {   // open a teardown, see disposeNode
            tdSeq = nodeSeq;
            if (tdOpen === 0 && tdFresh === 0) { tdFresh = 1; tdBudget = 500000 + nodePoolLen; }
        }
        tdWalks++;
        tdOpen++;
        try {
            return resetWalk();
        } finally {
            tdOpen--;
            if (--tdWalks === 0) tdBudget -= (nodeSeq - tdSeq) | 0;
        }
    }
    /**
     * The rounds themselves. Each first resumes the teardowns an overflow cut short, then tears down
     * every live root and every live child waiting under a dying owner. teardown returns the errors of
     * the callbacks, and throws only on a stack overflow at its entry, which leaves the node for the
     * next round; finishDying throws only on one in its own frame. Both are collected too. Done when only
     * dying nodes are left and none is parked: in a nested reset() those of an outer open walk; at depth 0
     * it first parks the orphans an overflow cut off dyingHead (LEDGER #171) and runs another round. A round
     * counts toward maxFlushPasses when it created a node (why 1) or disposed nothing (why 2); past the
     * bound it leaves the D-6 AggregateError in resetFail and returns null (reset() throws it after the
     * closing flush). In a nested reset() a round that disposed nothing ends it instead.
     * nodeSeq / statTotalDisposals are only copied and compared; every counter is a Smi local.
     * Cold.
     * @private
     */
    function resetWalk() {
        let errs = null;
        let counted = 0;
        let why = 0;
        for (;;) {
            // ORPHANS (LEDGER #171): at depth 0 of reset() (tdWalks === 1, no other walk of this registry open)
            // every FLAG_DYING node is on dyingHead or an owner, through `owner`, of one that is. An overflow that
            // leaves teardown's frame without its catch (V8 OSR at the loop back-edge) breaks this: the node stays
            // dying on no list. Here only dying nodes are left and none is parked, so each is such an orphan or
            // its owner: park the bottom of each cut chain (resuming it climbs to the rest; dyingHead entries stay
            // disjoint chains) and run the round. The marks go through nextFree. That field is null on every dying
            // node off dyingHead: every constructor and nodeMiss null it when they take a slot and finishDying when it pops one;
            // only a park writes it.
            // Pass 2 restores it. An overflow in either pass throws out of reset() and leaves only marks; a later
            // scan rewrites or clears them (a stale mark costs at most one counted round).
            if (activeNodes === dyingCount && dyingHead === null) {   // only dying nodes left, none parked
                if (dyingCount === 0 || tdWalks !== 1) break;   // done, or an outer open walk's nodes (nested reset())
                for (let ci = nodePool.length - 1; ci >= 0; ci--) {   // 1: mark each dying owner of a node
                    const ch = nodePool[ci];
                    for (let i = ch.length - 1; i >= 0; i--) {
                        const d = ch[i];
                        if (d === undefined) continue;   // the segment's unused tail
                        const o = d.owner;
                        if (o !== null && o.flags === 256 /* FLAG_DYING */) o.nextFree = d;
                    }
                }
                for (let ci = nodePool.length - 1; ci >= 0; ci--) {   // 2: park the unmarked (bottoms), unmark the rest
                    const ch = nodePool[ci];
                    for (let i = ch.length - 1; i >= 0; i--) {
                        const d = ch[i];
                        if (d === undefined) continue;
                        if (d.flags === 256 /* FLAG_DYING */) {
                            if (d.nextFree === null) { d.nextFree = dyingHead; dyingHead = d; }
                            else d.nextFree = null;
                        }
                    }
                }
            }
            // D-b160-1: counted rounds only grow, by 1, so any maxFlushPasses bounds the loop.
            if (counted >= maxFlushPasses) {
                resetFail = new AggregateError(errs !== null ? errs : [], why === 2
                    ? "[lite-signal] reset: no progress (" + activeNodes + " still live after " + counted +
                      " counted rounds, maxFlushPasses; every remaining disposal threw)"
                    : "[lite-signal] reset: cleanups kept creating nodes (" + activeNodes + " still live after " +
                      counted + " counted rounds, maxFlushPasses)");
                return null;
            }
            const seq0 = nodeSeq;
            const d0 = statTotalDisposals;
            if (dyingHead !== null) {
                try { errs = finishDying(errs); } catch (e) {   // overflow at its entry
                    if (errs === null) errs = [e]; else errs[errs.length] = e;
                }
            }
            for (let p = 0; p < 3; p++) {
                const kind = p === 0 ? 2 /* FLAG_EFFECT */ : (p === 1 ? 1 /* FLAG_COMPUTED */ : 32 /* FLAG_SIGNAL */);
                for (let ci = nodePool.length - 1; ci >= 0; ci--) {
                    const ch = nodePool[ci];
                    for (let i = ch.length - 1; i >= 0; i--) {
                        const n = ch[i];
                        if (n === undefined) continue;
                        // A root, or a child still waiting under an owner that an outer walk is disposing.
                        if ((n.flags & kind) !== 0 && (n.owner === null || n.owner.flags === 256 /* FLAG_DYING */)) {
                            try { errs = teardown(n, errs); } catch (e) {   // overflow at the entry: the node is still live
                                // (or a throw that skipped teardown's catch: the node is an orphan, see ORPHANS above)
                                if (errs === null) errs = [e]; else errs[errs.length] = e;
                            }
                        }
                    }
                }
            }
            if (nodeSeq !== seq0) { counted++; why = 1; }
            else if (statTotalDisposals === d0) {
                if (tdWalks > 1) return errs;   // nested: not counted, the outer walk goes on
                counted++;
                why = 2;
            }
        }
        return errs;
    }

    function hasObservers(handle) {
        const node = liveNode(handle);
        return node !== undefined && node.headSub !== null;
    }
    function observeObservers(handle, opts) {
        const node = liveNode(handle);
        if (node === undefined) {
            if (dyingNode(handle) !== undefined) return () => {};   // being disposed: nothing to observe any more, a quiet no-op
            throw new TypeError("observeObservers: argument is not a reactive handle");
        }
        const onConnect = (opts !== undefined) ? opts.onConnect : undefined;
        const onDisconnect = (opts !== undefined) ? opts.onDisconnect : undefined;
        // A5a: every call appends its own reg at the tail (FIFO), born in the node's current phase.
        // lifecycleCount counts NODES with >= 1 registration (the first reg makes the entry).
        let e = lifecycleMap.get(node);
        if (e === undefined) {
            e = {head: null, tail: null};
            lifecycleMap.set(node, e);
            lifecycleCount = (lifecycleCount + 1) | 0;
        }
        const reg = {onConnect: onConnect, onDisconnect: onDisconnect, phase: node.headSub !== null ? 1 : 0,
            live: true, prev: e.tail, next: null};
        if (e.tail !== null) e.tail.next = reg; else e.head = reg;
        e.tail = reg;
        // LEDGER #40: gen-stamped -- an off() that outlives its node (disposed, slot re-seated)
        // is a no-op; its teardown drops the entry, and a live one is a stranger's.
        // `!reg.live` is the first guard (the stamp backs it): dropLifecycleHooks kills every reg
        // (live = false) when the node is disposed. The stamp matters only when dispose SKIPPED dropLifecycleHooks
        // (lifecycleCount wrapped to 0 while an entry was live). off() captures `reg`, never the
        // entry, and drops the dead reg's callbacks, so a kept off handle does not retain the
        // user's closures (test/80 RETENTION).
        const g = node.gen;
        return () => {
            if (!reg.live) return;
            reg.live = false;
            reg.onConnect = undefined;
            reg.onDisconnect = undefined;
            if (node.gen !== g) return;
            // Unlink; reg.next is NOT cleared, so a fire walking through `reg` continues past it.
            const le = lifecycleMap.get(node);
            const p = reg.prev, n = reg.next;
            if (p !== null) p.next = n; else le.head = n;
            if (n !== null) n.prev = p; else le.tail = p;
            if (le.head === null) {
                lifecycleMap.delete(node);
                lifecycleCount = (lifecycleCount - 1) | 0;
            }
        };
    }
    function describeNode(node) {
        const g = node.gen;
        const fl = node.flags === 256 /* FLAG_DYING */ ? node.revertEpoch : node.flags;   // a dying node's kind bits are parked
        const kind = (fl & 2 /* FLAG_EFFECT */) !== 0 ? "effect" : (fl & 1 /* FLAG_COMPUTED */) !== 0 ? "computed" : "signal";
        // Plain property assignment, not Object.defineProperty.
        // Object.keys() never includes symbol-keyed properties regardless of
        // descriptor -- enumerable: false was defending nothing. Confirmed
        // empirically: `o[Symbol()] = x; Object.keys(o)` returns only
        // string-keyed enumerable props.
        // ARG-E2 (F1): an undelivered S1 cleanup error is described as the error, never the wrapper
        // (describing does not deliver it: the slot keeps the wrapper).
        const v = node.value;
        const d = {id: node.id, kind, value: v instanceof UndeliveredCleanupError ? v.err : v};
        d[NODE_PTR] = node;
        d[NODE_GEN] = g;   // descriptors are re-walkable handles; stamp gen so the ABA guard holds for them too
        return d;
    }
    // Gen-guarded handle resolution (1.2.1): with the v1.2 owner tree, the
    // ENGINE recycles slots autonomously (owner re-run cascade-disposes owned
    // children), so stale handles are a normal occurrence -- introspecting the
    // slot's NEW resident through an old handle reports the wrong node.
    // read()/set() already guard via closure-captured birthGen; the
    // introspection surface must apply the same ABA guard via NODE_GEN.
    function liveNode(handle) {
        if (handle == null) return undefined;
        const node = handle[NODE_PTR];
        if (node === undefined) return undefined;
        if (handle[NODE_GEN] !== node.gen || node.flags === 256 /* FLAG_DYING */) return undefined;   // stale: slot recycled; or being disposed (a descriptor minted meanwhile has the current gen)
        return node;
    }
    function nodeId(handle) {
        const node = liveNode(handle);
        return node !== undefined ? node.id : undefined;
    }
    function describe(handle) {
        const node = liveNode(handle);
        return node !== undefined ? describeNode(node) : undefined;
    }
    function forEachObserver(handle, fn) {
        const node = liveNode(handle);
        if (node === undefined) return;
        const a = [];
        for (let l = node.headSub; l !== null; l = l.nextSub) a.push(l.target, l.target.gen);
        visitNodes(a, fn);
    }
    /** Iterate this node's OWNED children (v1.2 owner tree). Additive 1.3 API
     *  prototype: lets devtools/studio walk + render the ownership hierarchy
     *  (cascade-disposal domains), which is invisible through dep/sub edges. */
    function forEachOwned(handle, fn) {
        const node = liveNode(handle);
        if (node === undefined) return;
        const a = [];
        for (let c = node.firstOwned; c !== null; c = c.nextOwned) a.push(c, c.gen);
        visitNodes(a, fn);
    }
    /** Descriptor of this node's owner, or undefined (top-level / stale handle). */
    function ownerOf(handle) {
        const node = liveNode(handle);
        if (node === undefined || node.owner === null) return undefined;
        return describeNode(node.owner);
    }
    function forEachSource(handle, fn) {
        const node = liveNode(handle);
        if (node === undefined) return;
        const a = [];
        for (let l = node.headDep; l !== null; l = l.nextDep) a.push(l.source, l.source.gen);
        visitNodes(a, fn);
    }

    // === SNAPSHOT / RESTORE (1.6.0) -- COLD, in-process time-travel ==========
    // Two new cold functions and one private rehydration hook. NONE of them
    // touch markDownstream / pullComputed / executeEffect / flushEffects or the
    // read/write fast paths: snapshot is a one-time walk of the live pool,
    // restore builds a fresh graph out of the engine's existing cold primitives
    // (signal/computed/computedBox/signalBox constructors + allocateLink +
    // createNode). Values move BY REFERENCE (in-process; no structuredClone).

    /** kind string for a live node, distinguishing box vs callable form. */
    function snapshotKind(n) {
        const f = n.flags;
        if ((f & 2 /* FLAG_EFFECT */) !== 0) return "effect";
        const isBox = (f & 128 /* FLAG_BOX */) !== 0;
        if ((f & 1 /* FLAG_COMPUTED */) !== 0) return isBox ? "computedBox" : "computed";
        return isBox ? "signalBox" : "signal";
    }

    /**
     * Serialize the live graph to a plain object. A cold one-time walk of the
     * node pool. Node identity is the existing monotonic `node.id`; deps and
     * ownerId are recorded as ids. Functions (computeFn / equals / schedulers)
     * are NOT captured -- restore re-supplies bodies only, via `fnsById`; equals and schedulers are lost. Values are
     * captured by reference. D-J: subPos[j] is dep link j's position in its source's subscriber
     * list (restore places each link there, so each source's subscriber order round-trips).
     * D-J6: ownerPos is the record's position in its owner's child list (0 = the newest child,
     * the head forEachOwned visits first), or -1 when ownerId is null; restore places each child
     * there, so each owner's child order (the cascade-dispose visit order) round-trips; cleanup callbacks are not captured.
     * D-M / D-O (A9 round 6): every record carries its evalVersion + markEpoch, and the snapshot
     * the registry clock (gv) and the next node id (nextId), so restore resumes live's exact
     * freshness state and id sequence.
     * @returns {{v:1, nodes: Array<{id:number,kind:string,flags:number,value:*,version:number,clean:boolean,ownerId:(number|null),ownerPos:number,deps:number[],subPos:number[],evalVersion:number,markEpoch:number}>, gv:number, nextId:number}}
     */
    function snapshot() {
        // Fail closed on an unsettled graph. A snapshot taken mid-flush or
        // mid-batch would enshrine a torn cut -- half-propagated versions, deps
        // captured before severTail, values not yet committed. A snapshot taken
        // from inside a compute body (currentObserver !== null) would capture a FLAG_COMPUTING
        // node mid-track with a torn dep list. Snapshot only a quiescent graph so
        // every captured cache-validity bit is truthful.
        // D-B2 (1.6.0): a dispose or an onGraphMutation listener in progress leaves the graph torn
        // (a dying node still linked, a half-built node, cut deps) while no body runs.
        // F-LATE-1 (LEDGER #132): tested first, so a dispose inside batch() or a flush (and a top-level
        // dispose, which now holds batchDepth at 1) still reports the dispose.
        if (disposeDepth > 0) throw new Error("[lite-signal] snapshot: graph not settled (dispose in progress)");
        if (isFlushing || batchDepth > 0 || currentObserver !== null) {
            throw new Error("[lite-signal] snapshot: graph not settled (flush/batch/track in progress)");
        }
        if (hookDepth > 0) throw new Error("[lite-signal] snapshot: graph not settled (onGraphMutation listener running)");
        // #53: a body that disposed its own node is still running, with no observer and no COMPUTING node left.
        if (cursorDepth !== 0) throw new Error("[lite-signal] snapshot: graph not settled (flush/batch/track in progress)");
        const out = [];
        const flat = [];
        for (let ci = 0; ci < nodePool.length; ci++) { const ch = nodePool[ci]; for (let i = 0; i < ch.length && ch[i] !== undefined; i++) flat.push(ch[i]); }
        const poolLen = flat.length;
        // D-J: index every live node's subscriber list first (a dep's source may sit later in
        // the pool), so each dep link records its position there. Cold: one Map per snapshot.
        const subIdx = new Map();
        const ownIdx = new Map();   // D-J6: owned node -> its position in its owner's child list
        for (let i = 0; i < poolLen; i++) {
            const n = flat[i];
            if (n.flags === 0) continue;
            let k = 0;
            for (let l = n.headSub; l !== null; l = l.nextSub) subIdx.set(l, k++);
            k = 0;
            for (let c = n.firstOwned; c !== null; c = c.nextOwned) ownIdx.set(c, k++);   // D-J6
        }
        let linkTotal = 0, ownedTotal = 0;
        for (let i = 0; i < poolLen; i++) {
            const n = flat[i];
            if (n.flags === 0) continue;   // free / never-used slot
            // D-B (1.6.0): a body running under untrack() / createRoot() / runWithOwner() leaves
            // currentObserver null, so the guard above misses it -- but its node still carries
            // FLAG_COMPUTING. Fail closed on ANY running body (cold: one AND per live node), and on a
            // dying node: a teardown that a stack overflow cut short (dyingHead) and nothing has resumed yet.
            if ((n.flags & 264 /* FLAG_COMPUTING | FLAG_DYING */) !== 0) {
                throw new Error("[lite-signal] snapshot: graph not settled (flush/batch/track in progress)");
            }
            // D-D2 (1.6.0): a pending scheduled run would be lost (restore carries no scheduler).
            // QUEUED outside a flush/batch = a scheduled re-run handed to its scheduler, not yet run
            // (executeEffect clears it). An effect with evalVersion 0 and no QUEUED has never
            // finished a run: effect() handed its first run to the scheduler without QUEUED.
            // executeEffect stamps evalVersion (never 0: globalVersion skips 0) on every completed
            // run, so no new write. requeueStaleEffect's evalVersion 0 always comes with QUEUED;
            // if that re-run's cleanup throws, rerunCleanupEffect replaces the 0 with the needs-run
            // marker (D-b171-1, LEDGER #55), so nothing unscheduled is refused here. An effect whose
            // first run's pre-run cleanup threw still runs its body (body-first, D-b175-2), so it is
            // stamped and not refused here.
            if ((n.flags & 4 /* FLAG_QUEUED */) !== 0 || ((n.flags & 2 /* FLAG_EFFECT */) !== 0 && n.evalVersion === 0)) {
                throw new Error("[lite-signal] snapshot: graph not settled (scheduled effect run pending)");
            }
            const deps = [];
            const subPos = [];
            let l = n.headDep;
            while (l !== null) {
                const src = l.source;
                if (src !== null) {
                    const p = subIdx.get(l);
                    if (p === undefined) throw new Error("[lite-signal] snapshot: graph not settled (torn subscriber list)");
                    deps.push(src.id);
                    subPos.push(p);
                }
                l = l.nextDep;
            }
            linkTotal += deps.length;
            let ownerPos = -1;
            if (n.owner !== null) {
                const q = ownIdx.get(n);
                if (q === undefined) throw new Error("[lite-signal] snapshot: graph not settled (torn owner list)");
                ownerPos = q; ownedTotal++;
            }
            // Per-computed cache validity, read from the SAME freshness fields the
            // hot path trusts (pullComputed's clean short-circuit): a cache is
            // valid iff the node was actually evaluated (evalVersion !== 0) AND no
            // mark has landed in its cone since that eval (markEpoch <= evalVersion).
            // A never-read computed (evalVersion 0, deps []) and a dirty one
            // both report clean:false; restore seeds a dirty one with its value, version and stamps (D-L), so its first read pre-walks as live, and leaves a never-read one uncomputed.
            // Signals have no cache; the bit is meaningless for them (and false).
            const clean = (n.evalVersion !== 0) && (((n.markEpoch - n.evalVersion) | 0) <= 0);
            out.push({
                id: n.id | 0,
                kind: snapshotKind(n),
                flags: n.flags | 0,
                value: n.value,
                version: n.version | 0,
                clean: clean,
                ownerId: n.owner !== null ? (n.owner.id | 0) : null,
                ownerPos,
                deps,
                subPos,
                evalVersion: n.evalVersion | 0,   // D-M: the freshness stamps restore copies back
                markEpoch: (n.flags & 32 /* FLAG_SIGNAL */) !== 0 ? 0 : n.markEpoch | 0   // a signal's holds a batch capture
            });
        }
        // D-J: every subscriber link is some live node's dep link, and vice versa.
        if (linkTotal !== subIdx.size) throw new Error("[lite-signal] snapshot: graph not settled (torn subscriber list)");
        // D-J6: every child in a live owner's list is a live owned record, and vice versa.
        if (ownedTotal !== ownIdx.size) throw new Error("[lite-signal] snapshot: graph not settled (torn owner list)");
        return {v: 1, nodes: out, gv: globalVersion | 0, nextId: nodeSeq | 0};
    }

    /**
     * Populate THIS (assumed-fresh) registry from a snapshot. Private hook,
     * reached only via {@link restore} through the module-scope REHYDRATE WeakMap.
     * @private
     */
    function rehydrate(snap, fnsById, handlesOut) {
        if (snap === null || typeof snap !== "object") {
            throw new TypeError("[lite-signal] restore: invalid snapshot (expected { v: 1, nodes: [...] })");
        }
        const nodes = snap.nodes;
        if (snap.v !== 1 || !Array.isArray(nodes)) {
            throw new TypeError("[lite-signal] restore: invalid snapshot (expected { v: 1, nodes: [...] })");
        }
        // D-M / D-O (round 6): the recorded clock and next node id are REQUIRED, each read ONCE
        // and copied exactly, never coerced. gv is never 0 (the clock skips 0) and otherwise any
        // int32 (it wraps); nextId is any int32 (live's nodeSeq wraps by (nodeSeq + 1) | 0).
        const gv = snap.gv;
        if (typeof gv !== "number" || (gv | 0) !== gv || gv === 0) {
            throw new TypeError("[lite-signal] restore: invalid gv " + restoreShow(gv) + " (expected an int32 other than 0)");
        }
        const nextId = snap.nextId;
        if (typeof nextId !== "number" || (nextId | 0) !== nextId || Object.is(nextId, -0)) {
            throw new TypeError("[lite-signal] restore: invalid nextId " + restoreShow(nextId) + " (expected an int32)");
        }
        // A9 round 2: ONE read-only pre-scan validates every record (E1 int law, E2 own-property
        // bodies, E4 structure, E9 dangling deps) BEFORE the first write below. Nothing past this
        // line reads the snapshot again: the rebuild uses only the validated, copied plan.
        const P = restorePrescan(nodes, fnsById);
        const count = P.count;
        const ids = P.ids, kinds = P.kinds, vers = P.vers, values = P.values;

        // D-M (round 6): the clock resumes at live's globalVersion exactly, and pass 1 gives every
        // computed and effect its recorded evalVersion + markEpoch, so each freshness compare
        // (the clean short-circuit, the newer-dep pre-walk, the modular 2^31 band) answers as it
        // did live. No clock is synthesised from the restored versions.
        globalVersion = gv;
        const evs = P.evs, mes = P.mes;

        const built = new Array(count);
        // E3: handles are collected here and copied into handlesOut only after
        // every pass succeeded -- a throw (e.g. CapacityError mid-build) leaves
        // the caller's object untouched, never holding handles into an abandoned registry.
        const handles = new Array(count);

        // Pass 1: build every node (no compute body is executed here).
        for (let i = 0; i < count; i++) {
            const kc = kinds[i];
            let node, handle;

            if (kc === RESTORE_K_SIGNAL || kc === RESTORE_K_SIGNAL_BOX) {
                handle = (kc === RESTORE_K_SIGNAL_BOX) ? signalBox(values[i]) : signal(values[i]);
                node = handle[NODE_PTR];
                node.value = values[i];            // by reference
                node.version = vers[i];
            } else if (kc !== RESTORE_K_EFFECT) {
                const fn = P.fns[i];
                // computed/computedBox are LAZY -- construction does not run fn.
                handle = (kc === RESTORE_K_COMPUTED_BOX) ? computedBox(fn) : computed(fn);
                node = handle[NODE_PTR];
                if (P.clean[i] === 1) {
                    // Snapshot proved this cache CLEAN and evaluated: trust the
                    // captured value, rebuild deps (pass 2), and copy its stamps
                    // (clean by the validated formula: a read is a cache hit). Its deps may still include
                    // a dirty computed (a self-write, or a dep that threw in the
                    // pre-walk): pass 2 wires that edge too (D-G).
                    node.value = values[i];            // by reference
                    node.version = vers[i];
                    node.evalVersion = evs[i];   // D-M: the recorded stamps
                    node.markEpoch = mes[i];
                    if (P.hasErr[i] === 1) node.flags |= 16 /* FLAG_HAS_ERROR */;
                }
                else if (P.seed[i] === 1) {
                    // DIRTY and evaluated (D-I2 / D-L): copy the recorded value + version
                    // + error bit AND stamps, so the first read pre-walks the wired deps
                    // and reruns the body exactly as the live node would (the equality
                    // cutoff uses node.equals: the default -- a custom equals is not captured).
                    node.value = values[i];            // by reference
                    node.version = vers[i];
                    node.evalVersion = evs[i];
                    node.markEpoch = mes[i];
                    if (P.hasErr[i] === 1) node.flags |= 16 /* FLAG_HAS_ERROR */;
                }
                else {
                    // Never evaluated (version 0, evalVersion 0): nothing seeded. Pass 2
                    // still wires recorded deps (D-G); the first read runs the body,
                    // which re-tracks deps and caches correctly.
                    node.markEpoch = mes[i];
                }
            } else {
                const fn = P.fns[i];
                // Build the effect node WITHOUT running its body (user decision:
                // restore state, do not re-fire). Its recorded stamps are copied (D-M),
                // so it fires on the next dependency change exactly as live's would.
                node = createNode(undefined, 2 /* FLAG_EFFECT */);
                node.computeFn = fn;
                node.evalVersion = evs[i];   // never 0 (validated)
                node.markEpoch = mes[i];
                statEffects++;
                const birthGen = node.gen;
                let disposed = false;
                const disposeFn = function dispose() {
                    if (disposed) return;
                    disposed = true;
                    if (node.gen !== birthGen) return;
                    if (node.flags !== 0) disposeGuarded(node);
                };
                disposeFn[NODE_PTR] = node;
                disposeFn[NODE_GEN] = birthGen;
                handle = disposeFn;
            }

            node.id = ids[i];   // preserve stable ids so re-snapshot round-trips (validated unique by the pre-scan)
            built[i] = node;
            handles[i] = handle;
        }
        nodeSeq = nextId;   // D-O: continue at live's next id (validated int32)

        // Pass 2: rebuild dep edges (every dep resolved by the pre-scan).
        // A never-evaluated or dirty computed with recorded deps is wired too
        // (D-G), so a set() on those deps reaches whatever reads it; its first
        // read pre-walks them (dirty, D-L) or runs the body (never evaluated), and
        // the cursor re-tracks or severs the wired links (no double-link). No recorded deps: skip.
        // D-J: every link is recorded in slots at its source's base + subPos, and pass 2b
        // re-chains each source's subscriber list in that order (placed, not appended).
        // src.tailSub = null before each allocateLink defeats its same-pass dedup
        // (source.tailSub.target === target), so a node that read one source twice
        // (deps [s, C, s]) gets both links back. The source's list is left torn (headSub
        // overwritten, prevSub null) until pass 2b rebuilds every list with links.
        // Nothing reads a subscriber list in between: a fresh registry has no lifecycle
        // listener, no onGraphMutation hook and no running observer.
        const subBase = P.subBase;
        const slots = new Array(P.subE);
        const links0 = activeLinks;
        for (let i = 0; i < count; i++) {
            const kc = kinds[i];
            if ((kc === RESTORE_K_COMPUTED || kc === RESTORE_K_COMPUTED_BOX) && P.clean[i] === 0 && P.depIdx[i].length === 0) continue;
            const node = built[i];
            const di = P.depIdx[i];
            const sp = P.subPos[i];
            for (let j = 0; j < di.length; j++) {
                const src = built[di[j]];
                src.tailSub = null;                 // defeat the same-pass dedup (see above)
                allocateLink(src, node);            // appends to node.tailDep
                slots[subBase[di[j]] + sp[j]] = node.tailDep;
            }
        }
        // Fail closed if any recorded link was not allocated (a dedup return would leave one
        // link in two slots and pass 2b would chain a cyclic list). Cold: one compare.
        if (((activeLinks - links0) | 0) !== P.subE) throw new Error("[lite-signal] restore: link rebuild mismatch (" + ((activeLinks - links0) | 0) + " of " + P.subE + ")");
        // Pass 2b (D-J): chain each source's subscriber list in recorded order (Scan B2
        // proved the positions a permutation, so every slot holds exactly one link).
        for (let s = 0; s < count; s++) {
            const b = subBase[s], e = subBase[s + 1];
            if (b === e) continue;
            const src = built[s];
            let prev = null;
            for (let k = b; k < e; k++) {
                const l = slots[k];
                l.prevSub = prev;
                l.nextSub = null;
                if (prev === null) src.headSub = l; else prev.nextSub = l;
                prev = l;
            }
            src.tailSub = prev;
        }

        // Pass 3: rebuild the owner tree (owners resolved and proven acyclic by the pre-scan).
        // D-J6: each owner's children are chained in recorded ownerPos order (Scan C2 proved the
        // positions a permutation per owner), so each owner's child order round-trips.
        const ownBase = P.ownBase, ownOrder = P.ownOrder;
        for (let o = 0; o < count; o++) {
            const b = ownBase[o], e = ownBase[o + 1];
            if (b === e) continue;
            const owner = built[o];
            let prev = null;
            for (let k = b; k < e; k++) {
                const node = built[ownOrder[k]];
                node.owner = owner;
                node.prevOwned = prev;
                node.nextOwned = null;
                if (prev === null) owner.firstOwned = node; else prev.nextOwned = node;
                prev = node;
            }
        }

        if (handlesOut !== undefined) {
            for (let i = 0; i < count; i++) handlesOut[ids[i]] = handles[i];
        }
    }

    /**
     * Rebuild a FRESH registry from a snapshot. Computeds/effects are re-supplied
     * their compute body from `opts.fnsById` (keyed by the snapshot node id);
     * a missing fn for any computed/effect FAILS CLOSED. If `opts.handles` is
     * provided it is filled with `{ [id]: handle }` for every restored node --
     * the natural way to wire `fnsById` bodies to the rebuilt graph (they close
     * over the same object and are only invoked after restore populates it).
     * Effects are restored but NOT re-fired. Values are restored by reference.
     * @param {object} snap  A {@link snapshot} result.
     * @param {{fnsById?:Object<number,Function>, handles?:Object<number,*>, config?:Object}} [opts]
     * @returns {Registry} a fresh registry.
     */
    function restore(snap, opts) {
        let fnsById, handlesOut, override;
        if (opts !== undefined) {
            // E2 (A9 round 2): a PLAIN object only -- no array, no prototype keys,
            // no Symbol keys; an unknown key is an error with a did-you-mean hint.
            if (opts === null || typeof opts !== "object" || Array.isArray(opts)) {
                throw new TypeError("[lite-signal] restore: options must be a plain object");
            }
            const proto = Object.getPrototypeOf(opts);
            if (proto !== Object.prototype && proto !== null) {
                throw new TypeError("[lite-signal] restore: options must be a plain object (inherited keys are never read)");
            }
            if (Object.getOwnPropertySymbols(opts).length !== 0) {
                throw new TypeError("[lite-signal] restore: options must not carry Symbol keys");
            }
            const okeys = Object.getOwnPropertyNames(opts);
            for (let ki = 0; ki < okeys.length; ki++) {
                const ok = okeys[ki];
                if (RESTORE_KEYS.indexOf(ok) === -1) {
                    const hint = suggestKey(ok, RESTORE_KEYS);
                    throw new TypeError(
                        '[lite-signal] restore: "' + ok + '" is not a recognized option' +
                        (hint !== null ? ' (did you mean "' + hint + '"?)' : '') +
                        '. Allowed: ' + RESTORE_KEYS.join(", ") + '.'
                    );
                }
            }
            fnsById = RESTORE_HAS_OWN.call(opts, "fnsById") ? opts.fnsById : undefined;
            handlesOut = RESTORE_HAS_OWN.call(opts, "handles") ? opts.handles : undefined;
            override = RESTORE_HAS_OWN.call(opts, "config") ? opts.config : undefined;
            if (fnsById !== undefined && (fnsById === null || typeof fnsById !== "object")) {
                throw new TypeError("[lite-signal] restore: fnsById must be an object");
            }
            if (handlesOut !== undefined && (handlesOut === null || typeof handlesOut !== "object")) {
                throw new TypeError("[lite-signal] restore: handles must be an object");
            }
        }
        if (override !== undefined && (override === null || typeof override !== "object")) {
            throw new TypeError("[lite-signal] restore: config must be an object");
        }
        // Size the fresh registry to the snapshot so a > default-maxNodes (1024)
        // graph does not hit CapacityError partway through the rebuild. Count the
        // nodes and their total dep edges, add headroom, and let an explicit
        // opts.config win. A malformed snap sizes to the default and REHYDRATE's
        // validator throws the precise shape error.
        let config = override;
        if (config === undefined && snap !== null && typeof snap === "object" && Array.isArray(snap.nodes)) {
            const nodes = snap.nodes;
            const nodeCount = nodes.length;
            let linkCount = 0;
            for (let i = 0; i < nodeCount; i++) {
                const d = nodes[i] && nodes[i].deps;
                if (Array.isArray(d)) linkCount += d.length;
            }
            const maxNodes = (nodeCount + (nodeCount >> 1) + 16) | 0;   // 1.5x + 16 headroom
            const nodeCap = maxNodes > 1024 ? maxNodes : 1024;
            // D-C (1.6.0): links get max(1.5L + 16, 4 x maxNodes) -- the createRegistry default ratio as a
            // floor, so the restored registry keeps the link headroom a default-sized one has. The source
            // registry's prealloc / onCapacityExceeded / maxFlushPasses are NOT carried: pass opts.config.
            const maxLinks = (linkCount + (linkCount >> 1) + 16) | 0;
            const linkFloor = nodeCap * 4;
            config = {maxNodes: nodeCap, maxLinks: maxLinks > linkFloor ? maxLinks : linkFloor};
        }
        const fresh = createRegistry(config);
        REHYDRATE.get(fresh)(snap, fnsById, handlesOut);
        return fresh;
    }

    // The far evalVersion floor (D-b191-4 int32 form, never 0: 0 -> -1). A helper so that no HeapNumber
    // crosses a call (it writes the field itself and returns nothing) and the warm callers shrink; cold, and
    // declared late so no hot body's context-slot index shifts.
    function stampFarFloor(node) {
        const g = globalVersion, m = g < -0x40000001 ? (g + 0x40000002) + 0x7FFFFFFF : g - 0x3FFFFFFF;
        node.evalVersion = m === 0 ? -1 : m;
    }
    // createScope (1.6.0, D-CS-1..4). Cold, declared late, built only from existing context slots
    // (effect, currentOwner, currentObserver): naming createRoot / untrack here would context-allocate
    // them and shift 18 bodies' slot operands (b201 CS-SLOT). The restore is createRoot's S10 idiom.
    function createScope(fn) {
        if (typeof fn !== "function") throw new TypeError("[lite-signal] createScope: fn must be a function");
        let stop;
        let result;
        let requested = false;   // D-CS-2: d() while fn runs (stop not assigned yet)
        const dispose = function dispose() { if (stop !== undefined) stop(); else requested = true; };
        const pw = currentOwner, pwg = pw !== null ? pw.gen : 0;
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        currentOwner = null;
        currentObserver = null;
        try {
            stop = effect(function scopeOwner() {
                currentObserver = null;   // untrack fn's direct reads; executeEffect's finally restores it
                result = fn(dispose);
            });
        } finally {
            currentOwner = (pw !== null && pw.gen === pwg) ? pw : null;
            currentObserver = (po !== null && po.gen === pg) ? po : null;
        }
        // D-SCOPEAUD-2: a non-extensible disposer (freeze / seal / preventExtensions) makes the stamp
        // throw; fail closed: dispose the scope, rethrow the TypeError (stop is one-shot, so a requested
        // dispose never runs twice).
        try {
            dispose[NODE_PTR] = stop[NODE_PTR];
            dispose[NODE_GEN] = stop[NODE_GEN];
        } catch (e) { stop(); throw e; }
        if (requested) stop();
        return result;
    }
    const api = {
        getOwner,
        runWithOwner,
        signal,
        computed,
        effect,
        signalBox,
        computedBox,
        dispose,
        batch,
        untrack,
        createRoot,
        onCleanup,
        stats,
        destroy,
        reset,
        isTracking,
        hasObservers,
        observeObservers,
        forEachObserver,
        forEachSource,
        forEachOwned,
        ownerOf,
        nodeId,
        describe,
        onGraphMutation,
        snapshot,
        restore,
        createScope
    };
    // A1 cursor-repair log (see fixLog): declared last so no existing context slot moves (LEDGER #70).
    var fixLen = 0;
    // k = the depth of the frame being resumed (it owns c). Entries apply to frames BELOW the depth they were
    // logged at; once applied to frame k they are lowered to k, so a cursor saved later is never touched.
    // Full scan (D-b240-1); a k === 1 restore then clears the log (D-b240-5).
    function fixCursor(c, k) {
        const n = fixLen;
        for (let i = 0; i < n; i += 3) {
            if (fixLog[i + 2] > k) {
                if (c !== null && fixLog[i] === c) c = fixLog[i + 1];
                fixLog[i + 2] = k;
            }
        }
        // Every entry is now <= 1, and level-1 entries apply only to frame 0, which never reads the log.
        if (k === 1) fixLen = 0;
        return c;
    }
    /**
     * F-b224-1 (D2, E, R7a): the node's own frame or cleanup arm has unwound -> release its pinned
     * slot. A no-op unless `node` is on pinnedHead. Still owned by an open runWithOwner scope (SG2)
     * -> moved to scopePinHead (released when its last scope closes); else -> the free list. The
     * scope test runs before the unlink, so an overflow at scopeOwned leaves the node pinned, never
     * orphaned. 9 call sites: severStale's throw arm (R7a); firstRunCleanupE, firstRunCleanupC, and
     * rerunCleanupEffect / rerunCleanupComputed (catch and normal exit each) (E); refreshComputed
     * and effectTail (D2). Linear in the pinned list. Cold. Declared last (LEDGER #70 / D-CS-1).
     * @private
     */
    function unpinOwn(node) {
        if (pinnedHead === null) return;
        const so = scopeDepth !== 0 && scopeOwned(node);   // SG2: scope test BEFORE the unlink (an overflow here leaves the node pinned, never orphaned)
        let p = null, n = pinnedHead;
        while (n !== null && n !== node) { p = n; n = n.nextFree; }
        if (n === null) return;
        if (p === null) pinnedHead = n.nextFree; else p.nextFree = n.nextFree;
        if (so) { n.nextFree = scopePinHead; scopePinHead = n; return; }   // SG2: frame unwound, a scope on it still open
        n.nextFree = freeNodeHead; freeNodeHead = n;
    }
    // SG2 (F-b224-1): scope pins -- owners disposed while NOT running inside an open runWithOwner scope on
    // them (D-b183-3), or moved here by unpinOwn when their frame unwound inside one. Released by unpinScope
    // or releasePinned. Declared last (LEDGER #70 / D-CS-1: no existing context slot moves); nothing reads
    // it during construction.
    var scopePinHead = null;
    /**
     * SG2 (F-b224-1): a runWithOwner scope on the disposed `node` closed -> release its scope pin to
     * the free list. Refuses while an outer scope still owns the node (scopeOwned), so the last
     * scope's close releases it. A no-op unless `node` is on scopePinHead. Cold. Declared last (D-CS-1).
     * @private
     */
    function unpinScope(node) {
        if (scopeDepth !== 0 && scopeOwned(node)) return;
        let p = null, n = scopePinHead;
        while (n !== null && n !== node) { p = n; n = n.nextFree; }
        if (n === null) return;
        if (p === null) scopePinHead = n.nextFree; else p.nextFree = n.nextFree;
        n.nextFree = freeNodeHead; freeNodeHead = n;
    }
    // R1bNZ (F-b224-1): cleanup arms running now (firstRunCleanupE / C, rerunCleanupEffect / Computed;
    // their node may be pinned while the arm still holds it). Each arm increments it inside its try, right
    // after the COMPUTING set, and decrements it on every exit (catch and normal); releasePinned refuses
    // while it is non-zero. Never zeroed by destroy / reset (LEDGER-draft 13, U-DESTROY): zeroed by a reset
    // run inside an arm, it would read -1 after that arm's decrement and refuse every later release.
    // Declared last (D-CS-1).
    var armDepth = 0;
    // R0c (F-b224-1): the node of the flushEffects entry running now. Only one loop writes it (a nested
    // flushEffects returns at once: isFlushing). enterDeath nulls it when that node's disposal starts, so the
    // entry's catch clears QUEUED only while it still names the entry's node; the catch reads it only after
    // the loop's own store. After a flush it may still name the last entry's node: teardown clears a node's
    // fields (value / computeFn / cleanupFn / ...), so a disposed one holds no user data; destroy() nulls
    // it. Declared last (D-CS-1).
    var flushCur = null;
    // F-GL-1 (LEDGER #93, #142): owner-first effect order. Before a flush entry runs `node`, run every owner
    // effect on its owner chain (walked through effect AND computed owners) that is QUEUED, not COMPUTING and
    // without a scheduler, outermost first, each at most once; iterative (no recursion). Once an owner's run
    // has disposed `node` (its gen moved), stop: the entry's own F21 test then decides what that entry runs.
    // Boundaries: an owner with a scheduler is not run early, its children keep mark order (Q1); a computed
    // owner is walked, never refreshed, so a child under a lazily refreshed computed that no queued effect
    // owns keeps mark order (Q4, C3). A throwing owner (Q2): its error is recorded as its own flush error and
    // its QUEUED cleared as in the entry catch; the child's entry continues. A child whose cleanup throws
    // fails its owner's run but is itself disposed (1.6.2). An owner can run ahead of an unrelated effect
    // queued before it (LEDGER #111 (4), U1). An owner that disposes the child and re-creates it on the
    // freed slot: the F21 test keeps the stale entry from re-running it (LEDGER #35 / F21, Y1 Y2).
    // `node` and `o` are trusted across user code only while their own gen is unchanged (LEDGER #80).
    // Zero-box: only objects cross calls; depth / top / lv / k are Smi locals. Declared last (LEDGER #70).
    function runQueuedOwners(node) {
        let depth = 0, top = 0;
        for (let o = node.owner; o !== null; o = o.owner) {
            depth++;
            if ((o.flags & (2 /* FLAG_EFFECT */ | 4 /* FLAG_QUEUED */ | 8 /* FLAG_COMPUTING */)) === (2 /* FLAG_EFFECT */ | 4 /* FLAG_QUEUED */)) top = depth;
        }
        if (top === 0) return;
        const ng = node.gen;
        for (let lv = top; lv > 0; lv--) {
            let o = node.owner;
            for (let k = 1; k < lv && o !== null; k++) o = o.owner;
            if (o === null || (o.flags & (2 /* FLAG_EFFECT */ | 4 /* FLAG_QUEUED */ | 8 /* FLAG_COMPUTING */)) !== (2 /* FLAG_EFFECT */ | 4 /* FLAG_QUEUED */) || o.scheduler) continue;
            const og = o.gen;
            try { executeEffect(o); }
            catch (err) {
                flushErrorBuffer[flushErrorCount++] = err;
                if (o.gen === og && o.evalVersion !== 0) o.flags &= ~4 /* FLAG_QUEUED */;
            }
            if (node.gen !== ng) return;
        }
    }
    // F-LATE-1 (LEDGER #132): 1 while cascadeOwned's top-level bracket holds batchDepth at 1, so
    // notSettled() (reset / destroy) sees only batches the user opened. Cold. Declared last (LEDGER #70).
    var cascadeBatch = 0;
    // F-LATE-1 (LEDGER #132): a top-level dispose bracket's closing flush runs with no observer / owner,
    // as base ran it inside runOwnCleanup's S10 context; gen-safe restore (#30, #80). Cold. Declared last
    // (LEDGER #70).
    function flushShielded() {
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        const pw = currentOwner, pwg = pw !== null ? pw.gen : 0;
        currentObserver = null;
        currentOwner = null;
        try { flushEffects(); } finally {
            currentObserver = (po !== null && po.gen === pg) ? po : null;
            currentOwner = (pw !== null && pw.gen === pwg) ? pw : null;
        }
    }
    // DEAD AT ENTRY (1.6.2), see enterDeath / teardown. dyingHead: nodes whose teardown a stack overflow cut
    // short (chained by nextFree). Resumed by finishDying at the next dispose with no teardown open and in
    // reset(); snapshot() refuses until then. dyingCount: nodes entered (enterDeath) and not finished yet.
    // tdWalks: open teardowns of this registry; tdSeq: nodeSeq when the outermost one began. Cold. Declared
    // last (LEDGER #70).
    var dyingHead = null, dyingCount = 0, tdWalks = 0, tdSeq = 0;
    /**
     * What a disposal throws: one error as itself, several as one AggregateError in throw order. A
     * stack overflow among them rides along as `cause`, so throwComputedError recognises the combined
     * error and does not keep it cached. Errors are stored by index everywhere in a teardown, never with
     * push(): near the stack limit that call can throw and lose the error.
     * @private
     */
    function teardownError(errs, msg = "dispose: cleanups or listeners threw") {
        if (errs.length === 1) return errs[0];
        let o = null;
        for (let i = 0; i < errs.length && o === null; i++) {
            try { o = overflowIn(errs[i]); } catch { o = null; }   // a user error's own accessor may throw
        }
        return o === null
            ? new AggregateError(errs, msg)
            : new AggregateError(errs, msg, { cause: o });
    }
    /**
     * The engine's stack overflow in an error: the error itself, or the `cause` of an AggregateError;
     * null if there is none. Property reads only, never instanceof; they may run user getters. @private
     */
    function overflowIn(v) {
        if (v === null || typeof v !== "object") return null;
        const k = v.constructor, w = k === AggregateError ? v.cause : v;
        return w !== null && typeof w === "object" && (w === v ? k : w.constructor) === RangeError &&
            (w.message === "Maximum call stack size exceeded" || w.message === "Maximum call stack size exceeded.") ? w : null;
    }
    /** Add the CycleError of a tripped limit (see teardown), unless it is already the last error. @private */
    function tripError(errs) {
        if (errs !== null) {
            try { if (errs[errs.length - 1] instanceof WalkCycleError) return errs; } catch {}   // a thrown Proxy's getPrototypeOf trap threw: not ours
        }
        const e = new WalkCycleError("CycleError: dispose did not settle (a cleanup or listener keeps adding children to the node)");
        if (errs === null) return [e];
        errs[errs.length] = e;
        return errs;
    }
    /**
     * Own cleanups of a dying node: each runs, whatever the others throw (a re-run drops the later ones,
     * runOwnCleanup). Bit 512 is set before the first call, so a resumed walk never runs them again.
     * Gen-safe observer / owner restore as there (S10, #30). Returns the errors.
     * @private
     */
    function runDyingCleanup(node, errs) {
        const cleanup = node.cleanupFn;
        const po = currentObserver, pg = po !== null ? po.gen : 0;
        const pw = currentOwner, pwg = pw !== null ? pw.gen : 0;
        node.revertEpoch |= 512;
        node.cleanupFn = undefined;
        currentObserver = null;
        currentOwner = null;
        try {
            if (typeof cleanup === "function") cleanup();
            else for (let i = 0; i < cleanup.length; i++) {
                const fn = cleanup[i];
                try { fn(); } catch (e) {
                    if (errs === null) errs = [e]; else errs[errs.length] = e;
                }
            }
        } catch (e) {
            if (errs === null) errs = [e]; else errs[errs.length] = e;
        } finally {
            currentObserver = (po !== null && po.gen === pg) ? po : null;
            currentOwner = (pw !== null && pw.gen === pwg) ? pw : null;
        }
        return errs;
    }
    /**
     * The node of a handle whose disposal is running: a handle from before it (one gen behind) or a
     * descriptor minted during it. undefined for any other handle. @private
     */
    function dyingNode(handle) {
        if (handle == null) return undefined;
        const node = handle[NODE_PTR];
        if (node === undefined || node.flags !== 256 /* FLAG_DYING */) return undefined;
        const g = handle[NODE_GEN];
        return g === node.gen || ((g + 1) | 0) === node.gen ? node : undefined;
    }
    /**
     * Resume every teardown a stack overflow cut short. One that overflows again goes back on the
     * list; only the entries present at the start are tried, and an overflow at teardown's entry
     * ends the pass. Adds every error to `errs` and returns it.
     * @private
     */
    function finishDying(errs) {
        let left = 0;
        for (let n = dyingHead; n !== null; n = n.nextFree) left++;
        while (left-- > 0 && dyingHead !== null) {
            const n = dyingHead;
            dyingHead = n.nextFree;
            n.nextFree = null;
            try { errs = teardown(n, errs); } catch (e) {   // overflow at the entry
                if (n.nextFree === null && dyingHead !== n) { n.nextFree = dyingHead; dyingHead = n; }
                if (errs === null) errs = [e]; else errs[errs.length] = e;
                return errs;
            }
        }
        return errs;
    }
    // forEach* (L-37 / L-38): the list is taken before the first callback, which may free or recycle any link or node of
    // it. `a` = node, gen, node, gen, ...: a node disposed since is skipped, one linked since is not visited.
    function visitNodes(a, fn) {
        for (let i = 0; i < a.length; i += 2) { const n = a[i]; if (n.gen === a[i + 1]) fn(describeNode(n)); }
    }
    // Op 1 (node-create), fired last by each constructor (L-24): the handle is stamped with the birth gen, so a listener
    // that disposes the node (through its owner) leaves a stale handle, never one that fits the slot's next resident.
    function bornDead(node) { const g = node.gen; mutationHook(1, node.id, node.flags | 0); return node.gen !== g; }
    // #94: refreshComputed's one cold exit. A signal or effect node gets here only through a wrong receiver
    // (computedBox.get.call(signalBox)): a signal's evalVersion never passes for a fresh computed, so the hot reads need no test.
    function throwNotRunnable(node) {
        if ((node.flags & 1 /* FLAG_COMPUTED */) === 0) throw new TypeError("[lite-signal] get / peek: receiver is not a computed");
        throwComputedCycle();
    }
    function throwNotCleanup() { throw new TypeError("[lite-signal] onCleanup: fn must be a function"); }   // #50
    /**
     * The events of one edge a teardown removed: op 4, then onDisconnect when it was the last subscriber. Adds their errors
     * to `errs` in throw order and returns it. An onDisconnect error replaces the op-4 listener's (LEDGER #46). @private
     */
    function edgeGone(src, n, errs) {
        const k = errs === null ? 0 : errs.length;
        let threw = false, err;
        if (mutationHook !== null) {
            try { mutationHook(4, src.id, n.id); } catch (e) { err = e; threw = true; }
        }
        if (lifecycleCount !== 0 && src.headSub === null) errs = collectDisconnect(src, errs);
        if (threw && (errs === null || errs.length === k)) {
            if (errs === null) errs = [err]; else errs[k] = err;
        }
        return errs;
    }
    // Pool bookkeeping, set at the top of createRegistry. Declared last (LEDGER #70).
    var nodePoolLen;
    var linkPoolLen;
    var segN;     // slots of `seg` in use
    var segCap;   // the size class of `seg`; its array is shorter when a "throw" registry has fewer nodes left to build
    // Private rehydration hook: reachable by restore() via REHYDRATE.get(fresh)
    // but held OFF the public object in a module-scope WeakMap, so a live
    // registry exposes no handle to its own rehydrate (invisible to
    // Object.getOwnPropertySymbols; calling it could corrupt the registry).
    REHYDRATE.set(api, rehydrate);
    return api;
}

// -----------------------------------------------------------------
// GLOBAL BINDINGS
// -----------------------------------------------------------------

var defaultRegistry = createRegistry();
// 1.6.2: the limit of a disposal that keeps creating nodes (see teardown), shared by every registry of this
// module copy, because a callback may dispose in another one. tdOpen: teardowns open now. tdBudget: nodes the
// rest of the operation may create before new ones are freed without their cleanups. tdFresh: 0 = the next
// teardown starts a new operation and charges the budget; the end of a flush sets it (flushEffects).
var tdOpen = 0, tdFresh = 0, tdBudget = 0;
class WalkCycleError extends Error {}   // a class of its own only so that tripError recognises it

function NO_BODY() {}

export function setDefaultRegistry(registry) {
    defaultRegistry = registry;
}

export function signal(initial, opts) {
    return defaultRegistry.signal(initial, opts);
}

export function computed(fn, opts) {
    return defaultRegistry.computed(fn, opts);
}

export function signalBox(initial, opts) {
    return defaultRegistry.signalBox(initial, opts);
}

export function computedBox(fn, opts) {
    return defaultRegistry.computedBox(fn, opts);
}

export function effect(fn, opts) {
    return defaultRegistry.effect(fn, opts);
}

export function dispose(api) {
    return defaultRegistry.dispose(api);
}

export function batch(fn) {
    return defaultRegistry.batch(fn);
}

export function untrack(fn) {
    return defaultRegistry.untrack(fn);
}
export function createRoot(fn) {
    return defaultRegistry.createRoot(fn);
}
export function createScope(fn) {
    return defaultRegistry.createScope(fn);
}

/**
 * Return the currently-active owner as an opaque, gen-stamped handle
 * (undefined if outside any effect/computed body). Pass to
 * {@link runWithOwner} to re-enter the captured lifecycle scope. The handle
 * is safe to hold across async boundaries: it goes STALE once the captured
 * owner is disposed, and stale handles degrade to rooted execution rather than
 * adopting into a stranger. While the owner is being disposed runWithOwner
 * still adopts; the child is disposed with the owner.
 */
export function getOwner() {
    return defaultRegistry.getOwner();
}

/**
 * Run `fn` with `ownerHandle` as the lifecycle owner: effects/computeds
 * created directly in `fn` are adopted by that owner. A null/undefined/stale
 * handle degrades to rooted execution (created children survive; the caller
 * disposes them). Nulls the tracking observer for the duration of `fn`.
 * See {@link Registry.runWithOwner}.
 */
export function runWithOwner(ownerHandle, fn) {
    return defaultRegistry.runWithOwner(ownerHandle, fn);
}

/**
 * True iff a read RIGHT NOW would record a dependency on the default registry.
 * See {@link createRegistry} for the per-registry version.
 */
export function isTracking() {
    return defaultRegistry.isTracking();
}

export function onCleanup(fn) {
    return defaultRegistry.onCleanup(fn);
}

export function stats() {
    return defaultRegistry.stats();
}

export function destroy() {
    return defaultRegistry.destroy();
}

export function reset() {
    return defaultRegistry.reset();
}

export function hasObservers(handle) {
    return defaultRegistry.hasObservers(handle);
}
export function observeObservers(handle, opts) {
    return defaultRegistry.observeObservers(handle, opts);
}
export function forEachObserver(handle, fn) {
    return defaultRegistry.forEachObserver(handle, fn);
}
export function forEachSource(handle, fn) {
    return defaultRegistry.forEachSource(handle, fn);
}
export function onGraphMutation(fn) {
    return defaultRegistry.onGraphMutation(fn);
}
export function forEachOwned(handle, fn) {
    return defaultRegistry.forEachOwned(handle, fn);
}
export function ownerOf(handle) {
    return defaultRegistry.ownerOf(handle);
}
export function nodeId(handle) {
    return defaultRegistry.nodeId(handle);
}
export function describe(handle) {
    return defaultRegistry.describe(handle);
}

/**
 * Serialize the default registry's live graph to a plain object (1.6.0).
 * See {@link Registry.snapshot}.
 */
export function snapshot() {
    return defaultRegistry.snapshot();
}

/**
 * Rebuild a fresh registry from a snapshot (1.6.0). Delegates to the default
 * registry but returns an independent, freshly-built registry. See
 * {@link Registry.restore}.
 */
export function restore(snap, opts) {
    return defaultRegistry.restore(snap, opts);
}

export {watch, when, whenAsync} from "./Watch.js";