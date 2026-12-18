/**
 * @zakkster/lite-signal soak -- the GATES (SPEC-B v2 section 8; S1c TASK 3 with amendments 6 and 9).
 * PURE MODULE: no I/O, no process state, no clock. main.mjs streams cycle records into one LaneGates per
 * lane; SoakReport re-derives the same verdict from a JSONL stream with the same code.
 *
 * Gates are DATA (amendment 9 / SPEC-B addendum 9b). GATES = [{id, kind, check, pass, mustFail, teeth}]:
 *   id        the gate name (GATE_NAMES is derived from GATES, never a second list)
 *   kind      'fail' (a red gate is a FAIL, exit 1), 'evidence' (a red gate is INCONCLUSIVE, exit 3: the
 *             run lacks the evidence to judge, and no evidence never PASSes), 'startup' (a self-check
 *             main runs before any record; red -> exit 2) or 'wrap' (the S2 wrap job's gate, WRAP_GATE from
 *             wraprules.mjs: judged by wrap.mjs over its wrap records, never per burn-in lane)
 *   check     the pure rule: check(input) -> { verdict, ... }
 *   pass      inputs the rule must PASS (the green control, so a rule that always fails is caught too)
 *   mustFail  inputs the rule must NOT pass, each with its expected verdict. A gate and its must-fail
 *             control land in the same edit; test/42 runs both, and B7's teeth meta-test imports this list
 *   teeth     the end-to-end battery control (SPEC-B section 9) that trips the gate through main.mjs, or
 *             null when only the unit control exists yet (B7 then needs a GAPS entry or a control)
 *
 * Drift is judged PER LANE across cycles (the early/late split once compared different lanes,
 * 2026-09-26). Run totals live in Float64Array slots (Totals): a closure or field counter past 2^30
 * boxes on pointer-compressed V8 (SPEC-B addendum 7), and a `|0` accumulator wraps at 2^31.
 *
 * Boundaries (B3 contract): EVERY cycle, warm-up included, must carry a MEASURED boundary (main runs
 * closeBoundary after every lane-cycle). An unmeasured boundary anywhere FAILs retention (null is not
 * zero); only a BAD warm-up boundary is ignored, because retention counts bad post-warm-up boundaries.
 *
 * COLD module.
 */

import {
    GATE_N, WARMUP_CYCLES, HEAP_RATIO, HEAP_SLACK_MB, RETAIN_MAX, RETAIN_BAD_BOUNDARIES,
    SCEN_MIN, SCEN_MIN_SMOKE, CHECK_FLOOR, CHECK_FLOOR_SMOKE, BOX_WORLD_FLOOR, BOX_WORLD_FLOOR_SMOKE, SNAP_FLOOR, SNAP_FLOOR_SMOKE, TAINT_SKIP_MAX, VERDICT, EXIT_CODE,
    RSS_RATIO, RSS_SLACK_MB, RSS_FLOOR_PCT, RSS_BUF,
} from './config.mjs';
import { p95, bandMedian } from './rss.mjs';
import { CHECK_NAMES, SKIP_NAMES, isLiteFamily } from './exec.mjs';
import { WRAP_GATE } from './wraprules.mjs';

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * A malformed gate input (a harness bug or a tampered stream). main: fatal; SoakReport: INTEGRITY.
 * Module-wide split: malformed DATA (a cycle record, a rule input list, a lane result) -> GateInputError;
 * API misuse by the calling code (wrong constructor options, an unknown oracle or cause id, a non-array
 * where an array parameter is required, verdict() field types) -> TypeError / RangeError.
 */
export class GateInputError extends Error {
    constructor(message) {
        super(message);
        this.name = 'GateInputError';
    }
}
function bad(msg) { throw new GateInputError(msg); }

/* ---- oracle families ------------------------------------------------------------------------------ */

// O1c/O1e are one family (O1), O7a is the S1 slice of O7, OB (batch-early-run, F5) is its own family, OT (the R7 twin
// trace-diff, C1 / C-35) is its own family, OS (the R8 SNAPSHOT restore oracle, C1) is its own family.
// BREACH dedupe and failureCounts use the family.
const FAMILY = Object.freeze({ O1c: 'O1', O1e: 'O1', O2: 'O2', O4: 'O4', O5: 'O5', O6: 'O6', O7a: 'O7', O7: 'O7', OB: 'OB', O8: 'O8', OW: 'OW', O9: 'O9', OT: 'OT', OS: 'OS' });

/** The reporting family of an oracle id. An unknown id throws (fail closed: never a silent bucket). */
export function oracleFamily(oracle) {
    if (typeof oracle !== 'string' || !own(FAMILY, oracle)) throw new TypeError('oracleFamily: unknown oracle ' + String(oracle));
    return FAMILY[oracle];
}

/* ---- Totals: exact run counters in a Float64Array ------------------------------------------------- */

/**
 * Named exact counters, one Float64Array slot each (exact to 2^53). add() accepts only a safe non-negative
 * integer and throws if the sum would leave the exact range, so a total is never silently wrong.
 * ensure(name) grows the table (cold: failure keys are discovered while the run goes).
 */
export class Totals {
    constructor(names) {
        if (!Array.isArray(names)) throw new TypeError('Totals: names must be an array');
        this.names = [];
        this.ix = new Map();
        this.slot = new Float64Array(Math.max(4, names.length));
        for (const n of names) this.ensure(n);
    }
    ensure(name) {
        if (typeof name !== 'string' || name.length === 0) throw new TypeError('Totals: a slot name must be a non-empty string');
        const hit = this.ix.get(name);
        if (hit !== undefined) return hit;
        const i = this.names.length;
        if (i === this.slot.length) {
            const grown = new Float64Array(this.slot.length * 2);
            grown.set(this.slot);
            this.slot = grown;
        }
        this.names.push(name);
        this.ix.set(name, i);
        return i;
    }
    index(name) {
        const i = this.ix.get(name);
        if (i === undefined) throw new RangeError('Totals: unknown slot ' + String(name));
        return i;
    }
    add(name, n) {
        if (!(Number.isSafeInteger(n) && n >= 0)) throw new RangeError('Totals.add(' + name + '): ' + n + ' is not a safe non-negative integer');
        const i = this.index(name);
        const v = this.slot[i] + n;
        if (!(v <= Number.MAX_SAFE_INTEGER)) throw new RangeError('Totals.add(' + name + '): the total would leave the exact range (2^53)');
        this.slot[i] = v;
    }
    /** add()'s refusals (and ensure()'s, for a new name) without the write: LaneGates checks a record whole first. */
    assertAdd(name, n) {
        if (!(Number.isSafeInteger(n) && n >= 0)) {
            throw new RangeError('Totals.add(' + name + '): ' + n + ' is not a safe non-negative integer');
        }
        const i = this.ix.get(name);
        if (i === undefined) {
            if (typeof name !== 'string' || name.length === 0) {
                throw new TypeError('Totals: a slot name must be a non-empty string');
            }
        } else if (!(this.slot[i] + n <= Number.MAX_SAFE_INTEGER)) {
            throw new RangeError('Totals.add(' + name + '): the total would leave the exact range (2^53)');
        }
    }
    get(name) { return this.slot[this.index(name)]; }
    has(name) { return this.ix.has(name); }
    toJSON() {
        // defineProperty, not out[name] = v: a slot named "__proto__" (an own key of a JSON-parsed failureCounts)
        // would hit the Object.prototype setter and vanish from the report. A plain {} in names order (cold path).
        const out = {};
        for (let i = 0; i < this.names.length; i++) {
            Object.defineProperty(out, this.names[i], { value: this.slot[i], enumerable: true, writable: true, configurable: true });
        }
        return out;
    }
}

/* ---- EarlyLate: per-lane drift accumulator (O(1) memory) ------------------------------------------ */

/** The first N post-warm-up samples plus a ring of the last N (port of lite-pick gates.mjs EarlyLate). */
export class EarlyLate {
    constructor(n) {
        if (!(Number.isInteger(n) && n >= 1)) throw new RangeError('EarlyLate: n must be a positive integer');
        this.n = n;
        this.early = new Float64Array(n);
        this.earlyCount = 0;
        this.lateRing = new Float64Array(n);
        this.total = 0;   // one per lane-cycle: bounded by CYCLES_MAX (2^28), so it stays Smi
    }
    push(v) {
        if (this.earlyCount < this.n) this.early[this.earlyCount++] = v;
        this.lateRing[this.total % this.n] = v;
        this.total++;
    }
    get lateCount() { return this.total < this.n ? this.total : this.n; }
    earlyMedian() { return medianOf(this.early, this.earlyCount); }
    lateMedian() { return medianOf(this.lateRing, this.lateCount); }
}

/** Median of the first `count` values; NaN for an empty window (null is not zero: a NaN fails closed). */
export function medianOf(arr, count) {
    if (count === 0) return NaN;
    const a = Array.prototype.slice.call(arr, 0, count).sort((x, y) => x - y);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/* ---- the rules (pure; each is a GATES `check`) ---------------------------------------------------- */

const P = VERDICT.PASS, F = VERDICT.FAIL, I = VERDICT.INCONCLUSIVE, S = VERDICT.SMOKE;
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : x);

/**
 * oracle (kind fail): any failing world, or any failure count, in the lane's run. Known divergences still
 * FAIL (they are tagged, not forgiven). `!(failingWorlds === 0)` fails closed on a missing count.
 */
export function oracleRule(input) {
    const fc = input.failureCounts;
    let failures = 0;
    let malformed = fc === null || typeof fc !== 'object';
    if (!malformed) for (const k of Object.keys(fc)) { if (!(Number.isSafeInteger(fc[k]) && fc[k] > 0)) malformed = true; else failures += fc[k]; }
    const red = malformed || !(input.failingWorlds === 0) || failures !== 0;
    return { verdict: red ? F : P, failingWorlds: input.failingWorlds, failures, detail: red ? 'failingWorlds=' + input.failingWorlds + ' failures=' + failures : '' };
}

/**
 * heap (kind fail): late median residentMB <= early median x HEAP_RATIO + HEAP_SLACK_MB. Active only at
 * post >= 2N post-warm-up cycles; below that a smoke run is SMOKE and any other run INCONCLUSIVE
 * ('post-cycles'). `!(late <= limit)` makes a NaN median a FAIL, never a PASS.
 */
export function heapRule(input) {
    const need = 2 * GATE_N;
    if (input.smoke === true) return { verdict: S, need, post: input.post };
    if (!(input.post >= need)) return { verdict: I, cause: 'post-cycles', need, post: input.post };
    const limit = input.earlyMedian * HEAP_RATIO + HEAP_SLACK_MB;
    const red = !(input.lateMedian <= limit);
    return {
        verdict: red ? F : P, early: r3(input.earlyMedian), late: r3(input.lateMedian), limit: r3(limit), post: input.post,
        detail: red ? 'late=' + r3(input.lateMedian) + 'MB > limit=' + r3(limit) + 'MB (early=' + r3(input.earlyMedian) + 'MB x ' + HEAP_RATIO + ' + ' + HEAP_SLACK_MB + ')' : '',
    };
}

/**
 * rss (kind fail; LP section 7, B-B3; LEDGER #92 amendment, Q-RSS-1 (a)): late p95 rss <= max(band, floor) x RSS_RATIO
 * + RSS_SLACK_MB, over the per-cycle rss.p95MB values of the lane's post-warm-up cycles. bandMB = the median of the
 * first min(GATE_N, post) of them, lateMB = the p95 of the last k = min(max(1, floor(post / 4)), RSS_BUF) (D-B6;
 * LaneGates.compute picks both); floorMB = Q, the run floor of rssRunFloor (the nearest-rank RSS_FLOOR_PCT percentile
 * of every run lane's first GATE_N post-warm-up rss.p95MB), passed in by compute({ rssFloorMB }).
 * Active only at post >= 2N, like heap; below that a smoke run is SMOKE and any other run INCONCLUSIVE
 * ('post-cycles'), whatever the floor. On the active rule a floor that is not a finite number >= 0 (NaN, undefined,
 * null, a string, +-Infinity, negative) makes the limit NaN -> FAIL: Number.isFinite is required because
 * Math.max(x, null) === x and an Infinity floor would pass every late.
 * `!(lateMB <= limit)` makes a NaN band, floor or late a FAIL, never a PASS.
 */
export function rssRule(input) {
    const need = 2 * GATE_N;
    if (input.smoke === true) return { verdict: S, need, post: input.post };
    if (!(input.post >= need)) return { verdict: I, cause: 'post-cycles', need, post: input.post };
    const floorMB = input.floorMB;
    const limit = Number.isFinite(floorMB) && floorMB >= 0 ? Math.max(input.bandMB, floorMB) * RSS_RATIO + RSS_SLACK_MB : NaN;
    const red = !(input.lateMB <= limit);
    return {
        verdict: red ? F : P, band: r3(input.bandMB), floor: r3(floorMB), late: r3(input.lateMB), limit: r3(limit), post: input.post,
        detail: red ? 'late=' + r3(input.lateMB) + 'MB > limit=' + r3(limit) + 'MB (max(band=' + r3(input.bandMB) + 'MB, floor=' + r3(floorMB) + 'MB) x ' + RSS_RATIO + ' + ' + RSS_SLACK_MB + ')' : '',
    };
}

/**
 * The run floor Q of the rss rule (LEDGER #92 amendment, Q-RSS-1 (a)): the nearest-rank RSS_FLOOR_PCT percentile of
 * rss.p95MB over the first GATE_N post-warm-up cycles of EVERY lane in laneGatesList (the LaneGates of the lanes that
 * RUN: a skipped lane has none, so it neither feeds Q nor makes rss INCONCLUSIVE; addendum A1). n = GATE_N x lanes,
 * Q = sorted[floor((RSS_FLOOR_PCT x n + 99) / 100) - 1] (ceil(pct x n / 100) in integers, 1-based rank). NaN for an
 * empty list or when any lane has post < GATE_N (that lane is INCONCLUSIVE post-cycles already, and a NaN floor
 * FAILs any ACTIVE rule, never PASSes it). Called ONCE per summary (main summarize, SoakReport checkSummary).
 * Cold: one Float64Array(n) per call. A non-array list or a member that is not a LaneGates -> TypeError.
 */
export function rssRunFloor(laneGatesList) {
    if (!Array.isArray(laneGatesList)) throw new TypeError('rssRunFloor: laneGatesList must be an array of LaneGates');
    for (const g of laneGatesList) {
        if (!(g instanceof LaneGates)) throw new TypeError('rssRunFloor: every member must be a LaneGates');
    }
    const lanes = laneGatesList.length;
    if (lanes === 0) return NaN;
    for (const g of laneGatesList) if (!(g.post >= GATE_N && g.rss.earlyCount >= GATE_N)) return NaN;
    const n = GATE_N * lanes;
    const all = new Float64Array(n);
    for (let i = 0; i < lanes; i++) {
        const early = laneGatesList[i].rss.early;
        for (let j = 0; j < GATE_N; j++) all[i * GATE_N + j] = early[j];
    }
    all.sort();
    return all[Math.floor((RSS_FLOOR_PCT * n + 99) / 100) - 1];
}

/** One boundary's retention state: 'ok', 'bad' (something outlived its world) or 'unmeasured'. */
export function boundaryState(b) {
    if (b === null || typeof b !== 'object') return 'unmeasured';
    const t = b.trackerSize;
    if (!(Number.isSafeInteger(t) && t >= 0)) return 'unmeasured';
    const w = b.weakAlive;
    if (!(Number.isSafeInteger(w) && w >= 0)) return 'unmeasured';
    return t <= RETAIN_MAX && w <= RETAIN_MAX ? 'ok' : 'bad';
}

/**
 * retention (kind fail): tracker.size() > RETAIN_MAX or weakAlive > RETAIN_MAX after the drain at >=
 * RETAIN_BAD_BOUNDARIES post-warm-up boundaries. tracker.size() is the authority (TASK 0g: it decrements on
 * finalization), the WeakRef count the second witness. An unmeasured boundary on ANY cycle, warm-up
 * included, FAILs at once (null is not 0); only a BAD warm-up boundary is ignored. Hard in smoke too.
 */
export function retentionRule(input) {
    const red = !(input.unmeasured === 0) || !(input.bad < RETAIN_BAD_BOUNDARIES);
    return {
        verdict: red ? F : P, badBoundaries: input.bad, unmeasured: input.unmeasured,
        detail: red ? 'badBoundaries=' + input.bad + ' (limit ' + RETAIN_BAD_BOUNDARIES + ') unmeasured=' + input.unmeasured : '',
    };
}

/**
 * coverage (kind evidence): every applicable required scenario of the lane reached SCEN_MIN hits over the
 * whole run (SCEN_MIN_SMOKE in smoke; warm-up counts). A scenario below it -> INCONCLUSIVE ('scenario').
 */
export function coverageRule(input) {
    const min = input.smoke === true ? SCEN_MIN_SMOKE : SCEN_MIN;
    if (!Array.isArray(input.required)) bad('coverageRule: required must be an array');
    const counts = input.counts || {};
    const missing = [];
    for (const s of input.required) {
        const n = own(counts, s) ? counts[s] : 0;
        if (!(n >= min)) missing.push({ scenario: s, count: n });
    }
    return { verdict: missing.length === 0 ? P : I, min, missing };
}

/** Oracles counted ONCE PER WORLD, not per op (R7 C-38: twin.mjs counts OT once per twin world). */
const PER_WORLD = Object.freeze(Object.assign(Object.create(null), { OT: true }));
/** Oracles counted ONCE PER EVENT (R8-3 / R8-12: lanes/snapshot.mjs counts OS once per restore EVENT). */
const PER_EVENT = Object.freeze(Object.assign(Object.create(null), { OS: true }));

/**
 * check-floor (kind evidence; amendment 6): the lane PERFORMED at least CHECK_FLOOR checks (smoke:
 * CHECK_FLOOR_SMOKE) of every applicable hard oracle. Taint skips are never counted as checks. An empty
 * oracle list is no evidence at all -> INCONCLUSIVE.
 * A PER_WORLD oracle (R7 C-38: OT) has the WORLD as its unit, never CHECK_FLOOR: it passes iff input.worlds
 * (the lane's worlds total) is a safe integer > 0, performed[o] === worlds (one check per world, none missed,
 * none extra) and worlds >= BOX_WORLD_FLOOR (smoke: BOX_WORLD_FLOOR_SMOKE). A missing / null / non-integer
 * count or worlds, or worlds 0, is below (null is not zero); that below entry carries worlds and the world floor.
 * A PER_EVENT oracle (R8-3 / R8-12: OS) has the restore EVENT as its unit: it passes iff input.events (the lane's
 * restore event total, its scenario count snap-restore) is a safe integer > 0, performed[o] === events (one check per
 * event, none missed, none extra) and events >= SNAP_FLOOR (smoke: SNAP_FLOOR_SMOKE). A missing / null / non-integer
 * count or events, or events 0, is below (null is not zero); that below entry carries events and the event floor.
 */
export function checkFloorRule(input) {
    const smoke = input.smoke === true;
    const floor = smoke ? CHECK_FLOOR_SMOKE : CHECK_FLOOR;
    const wfloor = smoke ? BOX_WORLD_FLOOR_SMOKE : BOX_WORLD_FLOOR;
    if (!Array.isArray(input.oracles)) bad('checkFloorRule: oracles must be an array');
    const performed = input.performed || {};
    const worlds = input.worlds;
    const efloor = smoke ? SNAP_FLOOR_SMOKE : SNAP_FLOOR;
    const events = input.events;
    const below = [];
    for (const o of input.oracles) {
        const n = own(performed, o) ? performed[o] : undefined;
        if (PER_WORLD[o] === true) {
            if (!(Number.isSafeInteger(worlds) && worlds > 0 && n === worlds && worlds >= wfloor)) {
                below.push({ oracle: o, performed: n === undefined ? null : n, worlds: worlds === undefined ? null : worlds, floor: wfloor });
            }
        } else if (PER_EVENT[o] === true) {
            if (!(Number.isSafeInteger(events) && events > 0 && n === events && events >= efloor)) {
                below.push({ oracle: o, performed: n === undefined ? null : n, events: events === undefined ? null : events, floor: efloor });
            }
        } else if (!(n >= floor)) below.push({ oracle: o, performed: n === undefined ? null : n });
    }
    const empty = input.oracles.length === 0;
    return { verdict: below.length === 0 && !empty ? P : I, floor, below, empty };
}

/**
 * taint-skip (kind evidence; amendment 6): for each applicable oracle that skips tainted nodes, the skip
 * ratio skipped / (performed + skipped) stays <= TAINT_SKIP_MAX. 0/0 is NaN and fails closed. A count that
 * is missing or not a safe non-negative integer (null, -1, "50", 1.5, NaN, Infinity) reads as NaN, so the
 * oracle is over and the verdict INCONCLUSIVE (null is not zero; b73 D-T68); it never throws. The
 * threshold is PROVISIONAL until B6 calibrates it (config.mjs).
 */
export function taintSkipRule(input) {
    if (!Array.isArray(input.oracles)) bad('taintSkipRule: oracles must be an array');
    const performed = input.performed || {};
    const skipped = input.skipped || {};
    const over = [];
    const ratios = {};
    for (const o of input.oracles) {
        if (SKIP_NAMES.indexOf(o) === -1) continue;
        const p = own(performed, o) ? performed[o] : NaN;
        const k = own(skipped, o) ? skipped[o] : NaN;
        const pn = Number.isSafeInteger(p) && p >= 0 ? p : NaN;
        const kn = Number.isSafeInteger(k) && k >= 0 ? k : NaN;
        const ratio = kn / (pn + kn);
        ratios[o] = r3(ratio);
        if (!(ratio <= TAINT_SKIP_MAX)) over.push({ oracle: o, performed: p, skipped: k, ratio: r3(ratio) });
    }
    return { verdict: over.length === 0 ? P : I, max: TAINT_SKIP_MAX, ratios, over };
}

/**
 * totals (kind startup): the run-total accumulator is exact past 2^31. 3 x 2^30 must read 3221225472;
 * a `|0` (int32) accumulator reads -1073741824. main runs this before the first record.
 */
export function totalsRule(Ctor) {
    let got;
    try {
        const t = new Ctor(['x']);
        for (let i = 0; i < 3; i++) t.add('x', 2 ** 30);
        got = t.get('x');
    } catch (e) {
        return { verdict: F, got: null, error: String(e && e.message) };
    }
    return { verdict: got === 3221225472 ? P : F, got, want: 3221225472 };
}

// The must-fail control of `totals`: the accumulator S1c must never ship (int32 wrap at 2^31).
class PipeZeroTotals {
    constructor(names) { this.names = names.slice(); this.v = new Float64Array(names.length); }
    add(name, n) { const i = this.names.indexOf(name); this.v[i] = (this.v[i] + n) | 0; }
    get(name) { return this.v[this.names.indexOf(name)]; }
}

/* ---- GATES: every gate with its green and must-fail controls -------------------------------------- */

function deepFreeze(o) {
    if (o !== null && typeof o === 'object' && !Object.isFrozen(o)) {
        Object.freeze(o);
        for (const k of Object.keys(o)) deepFreeze(o[k]);
    }
    return o;
}

const HEAP_LIMIT_AT_10 = 10 * HEAP_RATIO + HEAP_SLACK_MB;
const RSS_LIMIT_AT_100 = 100 * RSS_RATIO + RSS_SLACK_MB;
// LEDGER #92 floor teeth: max(band, floor) picks the floor (band 380 < floor 820) and the band (band 900 > floor 820)
const RSS_LIMIT_FLOOR_820 = 820 * RSS_RATIO + RSS_SLACK_MB;   // 1451
const RSS_LIMIT_BAND_900 = 900 * RSS_RATIO + RSS_SLACK_MB;    // 1591
const TAINT_K = Math.floor(TAINT_SKIP_MAX * 1000);

export const GATES = Object.freeze([
    Object.freeze({
        id: 'oracle', kind: 'fail', check: oracleRule, teeth: 'L-REV-152',
        pass: deepFreeze([{ failingWorlds: 0, failureCounts: {} }]),
        mustFail: deepFreeze([
            { input: { failingWorlds: 1, failureCounts: { 'O1:computed-mismatch': 1 } }, expect: F, why: 'one failing world' },
            { input: { failingWorlds: 0, failureCounts: { 'O6:escape-computed': 2 } }, expect: F, why: 'a failure count with no failing world is still red' },
            { input: { failureCounts: {} }, expect: F, why: 'a missing failingWorlds is not zero' },
            { input: { failingWorlds: 1, failureCounts: { 'OB:batch-early-run': 1 } }, expect: F, why: 'an effect re-ran inside an open batch (OB, F5)' },
        ]),
    }),
    Object.freeze({
        id: 'heap', kind: 'fail', check: heapRule, teeth: 'L-T-leak',
        pass: deepFreeze([{ smoke: false, post: 2 * GATE_N, earlyMedian: 10, lateMedian: HEAP_LIMIT_AT_10 - 0.1 }]),
        mustFail: deepFreeze([
            { input: { smoke: false, post: 2 * GATE_N, earlyMedian: 10, lateMedian: HEAP_LIMIT_AT_10 + 0.1 }, expect: F, why: 'late above early x ratio + slack' },
            { input: { smoke: false, post: 2 * GATE_N, earlyMedian: 10, lateMedian: NaN }, expect: F, why: 'a NaN median fails closed' },
            { input: { smoke: false, post: 2 * GATE_N - 1, earlyMedian: 10, lateMedian: 10 }, expect: I, why: 'below the 2N active floor' },
        ]),
    }),
    Object.freeze({
        id: 'rss', kind: 'fail', check: rssRule, teeth: 'L-T-rss',
        pass: deepFreeze([{ smoke: false, post: 2 * GATE_N, bandMB: 100, floorMB: 100, lateMB: RSS_LIMIT_AT_100 - 0.1 },
            { smoke: false, post: 2 * GATE_N, bandMB: 380, floorMB: 820, lateMB: RSS_LIMIT_FLOOR_820 - 0.1 },
            { smoke: false, post: 2 * GATE_N, bandMB: 900, floorMB: 820, lateMB: RSS_LIMIT_BAND_900 - 0.1 }]),
        mustFail: deepFreeze([
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 100, floorMB: 100, lateMB: RSS_LIMIT_AT_100 + 0.1 }, expect: F, why: 'late p95 above band x ratio + slack' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 100, floorMB: 100, lateMB: NaN }, expect: F, why: 'a NaN late p95 fails closed' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: NaN, floorMB: 100, lateMB: 100 }, expect: F, why: 'a NaN band median fails closed' },
            { input: { smoke: false, post: 2 * GATE_N - 1, bandMB: 100, floorMB: 100, lateMB: 100 }, expect: I, why: 'below the 2N active floor' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 380, floorMB: 820, lateMB: RSS_LIMIT_FLOOR_820 + 0.1 }, expect: F, why: 'late p95 above floor x ratio + slack (floor > band)' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 900, floorMB: 820, lateMB: RSS_LIMIT_BAND_900 + 0.1 }, expect: F, why: 'late p95 above band x ratio + slack (band > floor)' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 100, floorMB: NaN, lateMB: 100 }, expect: F, why: 'a NaN run floor fails closed' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 100, floorMB: undefined, lateMB: 100 }, expect: F, why: 'a missing run floor fails closed' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 100, floorMB: null, lateMB: 100 }, expect: F, why: 'a null run floor is not zero (Math.max(x, null) === x)' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 100, floorMB: -1, lateMB: 100 }, expect: F, why: 'a negative run floor fails closed' },
            { input: { smoke: false, post: 2 * GATE_N, bandMB: 100, floorMB: Infinity, lateMB: 100 }, expect: F, why: 'an Infinity floor fails closed' },
        ]),
    }),
    Object.freeze({
        id: 'retention', kind: 'fail', check: retentionRule, teeth: 'L-T-retain',
        pass: deepFreeze([{ bad: RETAIN_BAD_BOUNDARIES - 1, unmeasured: 0 }]),
        mustFail: deepFreeze([
            { input: { bad: RETAIN_BAD_BOUNDARIES, unmeasured: 0 }, expect: F, why: 'retained at RETAIN_BAD_BOUNDARIES boundaries' },
            { input: { bad: 0, unmeasured: 1 }, expect: F, why: 'an unmeasured boundary is not a clean one' },
        ]),
    }),
    Object.freeze({
        id: 'coverage', kind: 'evidence', check: coverageRule, teeth: 'T-cov-BATCH',
        pass: deepFreeze([{ smoke: false, required: ['s'], counts: { s: SCEN_MIN } }, { smoke: true, required: ['s'], counts: { s: SCEN_MIN_SMOKE } }]),
        mustFail: deepFreeze([
            { input: { smoke: false, required: ['s'], counts: { s: SCEN_MIN - 1 } }, expect: I, why: 'below SCEN_MIN' },
            { input: { smoke: false, required: ['s'], counts: {} }, expect: I, why: 'never counted' },
        ]),
    }),
    Object.freeze({
        id: 'check-floor', kind: 'evidence', check: checkFloorRule, teeth: null,
        pass: deepFreeze([{ smoke: false, oracles: ['O1c', 'O5'], performed: { O1c: CHECK_FLOOR, O5: CHECK_FLOOR } },
            { smoke: true, oracles: ['O1c'], performed: { O1c: CHECK_FLOOR_SMOKE } },
            // R7 C-38: a per-world oracle at exactly its world floor, one check per world
            { smoke: true, oracles: ['OT'], performed: { OT: BOX_WORLD_FLOOR_SMOKE }, worlds: BOX_WORLD_FLOOR_SMOKE },
            { smoke: false, oracles: ['OT'], performed: { OT: BOX_WORLD_FLOOR }, worlds: BOX_WORLD_FLOOR },
            // R8-3 / R8-12: a per-event oracle at exactly its event floor, one check per restore event
            { smoke: true, oracles: ['OS'], performed: { OS: SNAP_FLOOR_SMOKE }, events: SNAP_FLOOR_SMOKE },
            { smoke: false, oracles: ['OS'], performed: { OS: SNAP_FLOOR }, events: SNAP_FLOOR }]),
        mustFail: deepFreeze([
            { input: { smoke: false, oracles: ['O1c', 'O5'], performed: { O1c: CHECK_FLOOR, O5: CHECK_FLOOR - 1 } }, expect: I, why: 'one oracle below the floor' },
            { input: { smoke: true, oracles: ['O1c'], performed: { O1c: CHECK_FLOOR_SMOKE - 1 } }, expect: I, why: 'below the smoke floor' },
            { input: { smoke: false, oracles: ['O7a'], performed: {} }, expect: I, why: 'a missing count is not zero checks passed' },
            { input: { smoke: false, oracles: [], performed: {} }, expect: I, why: 'no applicable oracle is no evidence' },
            { input: { smoke: false, oracles: ['OT'], performed: { OT: BOX_WORLD_FLOOR }, worlds: BOX_WORLD_FLOOR + 1 }, expect: I, why: 'per-world: a world without its OT check (OT = worlds - 1)' },
            { input: { smoke: false, oracles: ['OT'], performed: { OT: BOX_WORLD_FLOOR + 1 }, worlds: BOX_WORLD_FLOOR }, expect: I, why: 'per-world: more OT checks than worlds is a miscount (OT = worlds + 1)' },
            { input: { smoke: false, oracles: ['OT'], performed: { OT: BOX_WORLD_FLOOR - 1 }, worlds: BOX_WORLD_FLOOR - 1 }, expect: I, why: 'per-world: worlds one below BOX_WORLD_FLOOR' },
            { input: { smoke: true, oracles: ['OT'], performed: { OT: BOX_WORLD_FLOOR_SMOKE - 1 }, worlds: BOX_WORLD_FLOOR_SMOKE - 1 }, expect: I, why: 'per-world: worlds one below BOX_WORLD_FLOOR_SMOKE' },
            { input: { smoke: true, oracles: ['OT'], performed: { OT: 0 }, worlds: 0 }, expect: I, why: 'per-world: zero worlds is no evidence' },
            { input: { smoke: false, oracles: ['OT'], performed: { OT: BOX_WORLD_FLOOR } }, expect: I, why: 'per-world: a missing worlds total is not a count' },
            { input: { smoke: false, oracles: ['OT'], performed: {}, worlds: BOX_WORLD_FLOOR }, expect: I, why: 'per-world: a missing OT count is not one check per world' },
            { input: { smoke: false, oracles: ['OT'], performed: { OT: BOX_WORLD_FLOOR + 0.5 }, worlds: BOX_WORLD_FLOOR + 0.5 }, expect: I, why: 'per-world: a non-integer worlds total' },
            { input: { smoke: false, oracles: ['O1c', 'OT'], performed: { O1c: CHECK_FLOOR, OT: BOX_WORLD_FLOOR - 1 }, worlds: BOX_WORLD_FLOOR }, expect: I, why: 'per-world: the per-op oracle meets CHECK_FLOOR, OT misses a world' },
            { input: { smoke: false, oracles: ['OS'], performed: { OS: SNAP_FLOOR }, events: SNAP_FLOOR + 1 }, expect: I, why: 'per-event: a restore event without its OS check (OS = events - 1)' },
            { input: { smoke: false, oracles: ['OS'], performed: { OS: SNAP_FLOOR + 1 }, events: SNAP_FLOOR }, expect: I, why: 'per-event: more OS checks than restore events is a miscount (OS = events + 1)' },
            { input: { smoke: false, oracles: ['OS'], performed: { OS: SNAP_FLOOR - 1 }, events: SNAP_FLOOR - 1 }, expect: I, why: 'per-event: events one below SNAP_FLOOR' },
            { input: { smoke: true, oracles: ['OS'], performed: { OS: SNAP_FLOOR_SMOKE - 1 }, events: SNAP_FLOOR_SMOKE - 1 }, expect: I, why: 'per-event: events one below SNAP_FLOOR_SMOKE' },
            { input: { smoke: true, oracles: ['OS'], performed: { OS: 0 }, events: 0 }, expect: I, why: 'per-event: zero restore events is no evidence' },
            { input: { smoke: false, oracles: ['OS'], performed: { OS: SNAP_FLOOR } }, expect: I, why: 'per-event: a missing events total is not a count' },
            { input: { smoke: false, oracles: ['OS'], performed: {}, events: SNAP_FLOOR }, expect: I, why: 'per-event: a missing OS count is not one check per event' },
            { input: { smoke: false, oracles: ['OS'], performed: { OS: SNAP_FLOOR + 0.5 }, events: SNAP_FLOOR + 0.5 }, expect: I, why: 'per-event: a non-integer events total' },
            { input: { smoke: false, oracles: ['O1c', 'OS'], performed: { O1c: CHECK_FLOOR, OS: SNAP_FLOOR - 1 }, events: SNAP_FLOOR }, expect: I, why: 'per-event: the per-op oracle meets CHECK_FLOOR, OS misses an event' },
        ]),
    }),
    Object.freeze({
        id: 'taint-skip', kind: 'evidence', check: taintSkipRule, teeth: null,
        pass: deepFreeze([{ oracles: ['O1e', 'O5'], performed: { O1e: 1000 - TAINT_K, O5: 10 }, skipped: { O1e: TAINT_K } }]),
        mustFail: deepFreeze([
            { input: { oracles: ['O1e'], performed: { O1e: 1000 - TAINT_K - 1 }, skipped: { O1e: TAINT_K + 1 } }, expect: I, why: 'skip ratio above TAINT_SKIP_MAX' },
            { input: { oracles: ['O1c'], performed: { O1c: 0 }, skipped: { O1c: 0 } }, expect: I, why: '0/0 is not a ratio' },
            { input: { oracles: ['O4'], performed: { O4: 10 }, skipped: {} }, expect: I, why: 'a missing skip count is not zero' },
        ]),
    }),
    Object.freeze({
        id: 'totals', kind: 'startup', check: totalsRule, teeth: null,
        pass: Object.freeze([Totals]),
        mustFail: Object.freeze([Object.freeze({ input: PipeZeroTotals, expect: F, why: 'a |0 accumulator wraps at 2^31' })]),
    }),
    // S2 (task 8): the wrap job's gate, data owned by wraprules.mjs (no back-import: see its header)
    WRAP_GATE,
]);

/** Every gate id, derived from GATES (never a second list). */
export const GATE_NAMES = Object.freeze(GATES.map((g) => g.id));

/** Gates evaluated per lane by LaneGates.compute (totals is the startup self-check; wrap is judged by wrap.mjs). */
const LANE_GATES = Object.freeze(GATES.filter((g) => g.kind !== 'startup' && g.kind !== 'wrap').map((g) => g.id));

/**
 * Recorded but NEVER judged (SPEC-B section 8 report-only). None of them can make a run FAIL or
 * INCONCLUSIVE; per-op 0 B/op is owned by test/32-perf-gate (ADR 0014 S1). S2 adds REPR; B-B4a added 'latency'
 * (the per-method DDSketch record of latency.mjs, cycle key latency); B-B4b added 'anatomy' (the shadow-engine
 * visit counters of anatomy.mjs, cycle key anatomy).
 */
export const REPORT_ONLY_GATES = Object.freeze(['throughput', 'shape', 'O3', 'gcMajor', 'gcPause', 'latency', 'anatomy']);

/**
 * Why a run can be INCONCLUSIVE (exit 3), cause id -> the text after `soak: INCONCLUSIVE -- `. The wrap
 * causes (S2, wraprules.mjs wrapRule causes {cause, check, counter, label}): a crossing unwitnessed (W1-W4,
 * label 'Wn') and a W5 B/op unmeasured (label 'W5[<counter>]').
 */
export const INCONCLUSIVE_CAUSES = Object.freeze({
    'interrupted': () => 'run interrupted before its end',
    'no-lane': () => 'no lane ran (all skipped)',
    'post-cycles': (a) => 'lane ' + a.lane + ' ran ' + a.post + ' post-warm-up cycles < ' + a.need,
    'scenario': (a) => 'scenario lane=' + a.lane + ' missing=' + a.scenario,
    // a per-world oracle (R7 C-38) carries worlds: its floor is performed === worlds >= floor
    // a per-event oracle (R8-3 / R8-12) carries events: its floor is performed === events >= floor
    'check-floor': (a) => 'checks lane=' + a.lane + ' oracle=' + a.oracle + ' performed=' + a.performed + (own(a, 'worlds') ? ' worlds=' + a.worlds + ' floor=' + a.floor
        : own(a, 'events') ? ' events=' + a.events + ' floor=' + a.floor : ' < ' + a.floor),
    'taint-skip': (a) => 'taint-skip lane=' + a.lane + ' oracle=' + a.oracle + ' ratio=' + a.ratio + ' > ' + a.max,
    // guard: a lane whose status is INCONCLUSIVE but that recorded no cause still makes the run INCONCLUSIVE
    'lane-status': (a) => 'lane ' + a.lane + ' status INCONCLUSIVE with no recorded cause',
    'wrap-crossing': (a) => 'wrap ' + a.label + ' crossing unwitnessed',
    'wrap-unmeasured': (a) => 'wrap ' + a.label + ' unmeasured',
});

/** The full protocol line of one INCONCLUSIVE cause. An unknown cause throws. */
export function inconclusiveLine(cause, args) {
    if (!own(INCONCLUSIVE_CAUSES, cause)) throw new TypeError('inconclusiveLine: unknown cause ' + String(cause));
    return 'soak: INCONCLUSIVE -- ' + INCONCLUSIVE_CAUSES[cause](args || {});
}

/* ---- LaneGates: one lane's streaming accumulator -------------------------------------------------- */

function intField(rec, k, where) {
    const v = rec[k];
    if (!(Number.isSafeInteger(v) && v >= 0)) bad(where + ': ' + k + ' must be a safe non-negative integer, got ' + String(v));
    return v;
}
function countValue(v, at) {
    if (!(Number.isSafeInteger(v) && v >= 0)) bad(at + ' must be a safe non-negative integer, got ' + String(v));
    return v;
}
// Each key is read ONCE into a Map (Object.keys order, then any non-enumerable own key of `also`); #fold folds
// from the copy, never the caller's object. Cold: one Map per count map per cycle.
function countMap(obj, keys, where, also = keys) {
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) bad(where + ' must be an object');
    for (const k of keys) {
        if (!own(obj, k)) bad(where + '.' + k + ' is missing (null is not zero)');
    }
    const out = new Map();
    for (const k of Object.keys(obj)) out.set(k, countValue(obj[k], where + '.' + k));
    for (const k of also) if (!out.has(k) && own(obj, k)) out.set(k, countValue(obj[k], where + '.' + k));
    return out;
}

/**
 * The rssRule input of one lane (B-B3, D-B6): bandMB = median of the first min(GATE_N, post) post-warm-up
 * rss.p95MB values, lateMB = p95 of the last k = min(max(1, floor(post / 4)), RSS_BUF) of them (the ring keeps
 * the last RSS_BUF). An empty window is NaN (rss.mjs), which the rule fails closed. floorMB = compute's
 * opts.rssFloorMB (the run floor Q, rssRunFloor), passed through unchecked: the rule fails closed on a bad one.
 * Cold: one copy per compute.
 */
function rssWindows(smoke, post, el, floorMB) {
    const k = Math.min(Math.max(1, Math.floor(post / 4)), RSS_BUF, el.lateCount);
    const late = new Float64Array(k);
    for (let j = 0; j < k; j++) late[j] = el.lateRing[(el.total - k + j) % el.n];
    return { smoke, post, bandMB: bandMedian(el.early.subarray(0, Math.min(GATE_N, el.earlyCount))), floorMB, lateMB: p95(late) };
}

/**
 * Streaming per-lane gate state. main.mjs pushes each cycle record of the lane in cycle order (0, 1, 2 ...)
 * and keeps no record array. A record must carry (SPEC-B section 7 cycle record, S1b counter shape):
 *   lane, cycle, worlds, ops, failingWorlds, failureCounts {"<family>:<sig>": n},
 *   checks {every exec CHECK_NAMES oracle: performed n}, skipTainted {every exec SKIP_NAMES oracle: n},
 *   scenarios {name: n}, memory.residentMB (after the drain), rss.p95MB (the p95 of the lane-cycle's world-end
 *   RSS samples, B-B3), boundary {trackerSize, weakAlive}
 * A malformed record throws GateInputError (fail closed). Warm-up cycles (cycle < WARMUP_CYCLES) count
 * toward every total and do not feed the heap or rss drift (their memory / rss are not read). Every cycle, warm-up included, must carry a measured
 * boundary: an unmeasured one FAILs retention; only a BAD warm-up boundary is ignored.
 * A push is all-or-nothing: the record is read once and checked whole (fields, count maps, boundary, every Totals
 * refusal) before anything folds, so a throw anywhere in push -- a malformed field, a total leaving 2^53, a record
 * getter or Proxy trap that throws or pushes into this lane (re-entry: GateInputError) -- leaves the lane un-folded
 * for that record; the guard resets in a finally, so a later valid push of the same cycle folds normally.
 *   opts { lane, oracles: applicable hard oracles, required: applicable required scenarios }
 */
export class LaneGates {
    #busy = false;   // push re-entry guard (no allocation on the success path)

    constructor(opts) {
        if (!opts || typeof opts.lane !== 'string') throw new TypeError('LaneGates: opts.lane must be a lane name');
        if (!Array.isArray(opts.oracles) || !Array.isArray(opts.required)) throw new TypeError('LaneGates: opts.oracles and opts.required must be arrays');
        if (new Set(opts.required).size !== opts.required.length) {
            throw new TypeError('LaneGates: opts.required names a scenario twice');
        }
        for (const o of opts.oracles) oracleFamily(o);
        this.lane = opts.lane;
        this.oracles = opts.oracles.slice();
        this.required = opts.required.slice();
        this.cycles = 0;
        this.post = 0;
        this.heap = new EarlyLate(GATE_N);
        this.rss = new EarlyLate(RSS_BUF);   // 2 x RSS_BUF doubles = 4 KB per lane: band = first GATE_N, late window <= RSS_BUF
        this.bad = 0;
        this.unmeasured = 0;
        this.totals = new Totals(['worlds', 'ops', 'failingWorlds']);
        this.checks = new Totals(CHECK_NAMES);
        this.skips = new Totals(SKIP_NAMES);
        this.scen = new Totals(this.required);
        this.failures = new Totals([]);
    }

    push(rec) {
        if (this.#busy) bad('cycle record lane=' + this.lane + ': re-entrant push (a record getter pushed into this lane while a record was folding)');
        this.#busy = true;
        try {
            this.#fold(rec);
        } finally {
            this.#busy = false;
        }
    }

    /** One record's checks and fold (the body of push before the re-entry guard). */
    #fold(rec) {
        const cycle = rec && rec.cycle;
        const where = 'cycle record lane=' + this.lane + ' cycle=' + cycle;
        if (rec === null || typeof rec !== 'object') bad(where + ': not an object');
        if (rec.lane !== this.lane) bad(where + ': belongs to lane ' + String(rec.lane));
        if (cycle !== this.cycles) bad(where + ': expected cycle ' + this.cycles + ' (records arrive in cycle order, none missing)');
        const worlds = intField(rec, 'worlds', where);
        const ops = intField(rec, 'ops', where);
        const fw = intField(rec, 'failingWorlds', where);
        const fc = countMap(rec.failureCounts, [], where + '.failureCounts');
        const checks = countMap(rec.checks, CHECK_NAMES, where + '.checks');
        const skips = countMap(rec.skipTainted, SKIP_NAMES, where + '.skipTainted');
        const scen = countMap(rec.scenarios, [], where + '.scenarios', this.required);
        const warm = this.cycles < WARMUP_CYCLES;
        let resident = NaN, rssP95 = NaN;
        if (!warm) {
            const mem = rec.memory;
            resident = mem && mem.residentMB;
            if (!(typeof resident === 'number' && Number.isFinite(resident) && resident >= 0)) bad(where + ': memory.residentMB must be a finite MB value');
            const rs = rec.rss;   // read once, like memory
            rssP95 = rs !== null && typeof rs === 'object' ? rs.p95MB : undefined;
            if (!(typeof rssP95 === 'number' && Number.isFinite(rssP95) && rssP95 >= 0)) bad(where + ': rss.p95MB must be a finite MB value');
        }
        const st = boundaryState(rec.boundary);
        // the record is never read below this line; every refusal a fold can meet runs first, in fold order
        this.totals.assertAdd('worlds', worlds);
        this.totals.assertAdd('ops', ops);
        this.totals.assertAdd('failingWorlds', fw);
        for (const [k, n] of fc) this.failures.assertAdd(k, n);
        for (const o of CHECK_NAMES) this.checks.assertAdd(o, checks.get(o));
        for (const o of SKIP_NAMES) this.skips.assertAdd(o, skips.get(o));
        for (const s of this.required) if (scen.has(s)) this.scen.assertAdd(s, scen.get(s));
        // all checks and refusals passed: fold from locals only (all-or-nothing)
        this.cycles++;
        this.totals.add('worlds', worlds);
        this.totals.add('ops', ops);
        this.totals.add('failingWorlds', fw);
        for (const [k, n] of fc) {
            this.failures.ensure(k);
            this.failures.add(k, n);
        }
        for (const o of CHECK_NAMES) this.checks.add(o, checks.get(o));
        for (const o of SKIP_NAMES) this.skips.add(o, skips.get(o));
        for (const s of this.required) if (scen.has(s)) this.scen.add(s, scen.get(s));
        if (st === 'unmeasured') this.unmeasured++;
        if (!warm) {
            this.post++;
            this.heap.push(resident);
            this.rss.push(rssP95);
            if (st === 'bad') this.bad++;
        }
    }

    /**
     * Judge the lane. opts { smoke, rssFloorMB }: rssFloorMB = the run floor Q (rssRunFloor over every run lane's
     * LaneGates, computed once per summary); absent / NaN / null / negative FAILs an ACTIVE rss rule (fail closed).
     * Returns the summary perLane entry plus causes and breach details.
     */
    compute(opts) {
        const smoke = opts !== undefined && opts.smoke === true;
        const rssFloorMB = opts !== undefined ? opts.rssFloorMB : undefined;
        const failureCounts = this.failures.toJSON();
        const performed = this.checks.toJSON();
        const skipped = this.skips.toJSON();
        const scenCounts = this.scen.toJSON();
        // the restore EVENT total of a PER_EVENT oracle (OS): the lane's own scenario count snap-restore (scenarios.mjs
        // onSnap counts it on every 'rest' event); a lane that does not require it passes undefined (OS unapplicable)
        const events = own(scenCounts, 'snap-restore') ? scenCounts['snap-restore'] : undefined;
        const gates = {
            'oracle': oracleRule({ failingWorlds: this.totals.get('failingWorlds'), failureCounts }),
            'heap': heapRule({ smoke, post: this.post, earlyMedian: this.heap.earlyMedian(), lateMedian: this.heap.lateMedian() }),
            'rss': rssRule(rssWindows(smoke, this.post, this.rss, rssFloorMB)),
            'retention': retentionRule({ bad: this.bad, unmeasured: this.unmeasured }),
            'coverage': coverageRule({ smoke, required: this.required, counts: scenCounts }),
            'check-floor': checkFloorRule({ smoke, oracles: this.oracles, performed, worlds: this.totals.get('worlds'), events }),
            'taint-skip': taintSkipRule({ oracles: this.oracles, performed, skipped }),
        };
        const causes = [];
        const breaches = [];
        let fail = false, inc = false;
        for (const id of LANE_GATES) {
            const g = gates[id];
            if (g.verdict === F) {
                fail = true;
                if (id !== 'oracle') breaches.push({ gate: id, lane: this.lane, detail: g.detail });   // oracle failures carry their own BREACH lines
            } else if (g.verdict === I) inc = true;
        }
        if (gates.heap.verdict === I || gates.rss.verdict === I) causes.push({ cause: 'post-cycles', lane: this.lane, post: this.post, need: gates.heap.need });
        for (const m of gates.coverage.missing) causes.push({ cause: 'scenario', lane: this.lane, scenario: m.scenario });
        for (const b of gates['check-floor'].below) {
            causes.push(own(b, 'worlds')
                ? { cause: 'check-floor', lane: this.lane, oracle: b.oracle, performed: b.performed, worlds: b.worlds, floor: b.floor }
                : own(b, 'events')
                    ? { cause: 'check-floor', lane: this.lane, oracle: b.oracle, performed: b.performed, events: b.events, floor: b.floor }
                    : { cause: 'check-floor', lane: this.lane, oracle: b.oracle, performed: b.performed, floor: gates['check-floor'].floor });
        }
        if (gates['check-floor'].empty) causes.push({ cause: 'check-floor', lane: this.lane, oracle: 'none', performed: 0, floor: gates['check-floor'].floor });
        for (const o of gates['taint-skip'].over) causes.push({ cause: 'taint-skip', lane: this.lane, oracle: o.oracle, ratio: o.ratio, max: TAINT_SKIP_MAX });
        for (const c of causes) c.line = inconclusiveLine(c.cause, c);
        const h = gates.heap, rs = gates.rss;
        return {
            lane: this.lane,
            status: fail ? F : (inc ? I : P),
            cycles: this.cycles,
            postWarmup: this.post,
            totals: { worlds: this.totals.get('worlds'), ops: this.totals.get('ops'), failingWorlds: this.totals.get('failingWorlds'), checks: performed, skipTainted: skipped },
            failureCounts,
            scenarioMissing: gates.coverage.missing.map((m) => m.scenario),
            drift: { heap: { early: h.early === undefined ? null : h.early, late: h.late === undefined ? null : h.late, limit: h.limit === undefined ? null : h.limit, status: h.verdict },
                rss: { band: rs.band === undefined ? null : rs.band, floor: rs.floor === undefined ? null : rs.floor, late: rs.late === undefined ? null : rs.late, limit: rs.limit === undefined ? null : rs.limit, status: rs.verdict } },
            retention: { badBoundaries: this.bad, unmeasured: this.unmeasured },
            gates, causes, breaches,
        };
    }
}

/* ---- verdict -------------------------------------------------------------------------------------- */

export const REASONS = Object.freeze(['end', 'signal', 'fatal']);

/**
 * The run verdict (SPEC-B section 8, first match wins):
 *   config / expose-gc / provenance error            -> exit 2 (no verdict string)
 *   a lite-family engine (exec LITE_FAMILY: 'lite', 'lite-box') with any SKIP (a roster bug) -> exit 2
 *   sawFail (any FAIL gate or BREACH), fatal, or reason 'fatal' -> FAIL 1 (a crash is never PASS/INCONCLUSIVE)
 *   inconclusive causes, an interrupted run (reason != 'end', except a signal on a forever run), or no
 *   lane ran                                          -> INCONCLUSIVE 3
 *   smoke                                             -> SMOKE 0
 *   any SKIP (not lite-family)                        -> PARTIAL 0 (never the string PASS)
 *   otherwise                                         -> PASS 0
 * input { configError: string|null, engine, skipped: [], sawFail, fatal, reason, forever, smoke, lanesRun,
 *         inconclusive: [cause objects] }. Returns { verdict, exitCode, why, causes }.
 */
export function verdict(input) {
    if (input === null || typeof input !== 'object') throw new TypeError('verdict: input must be an object');
    const { configError, engine, skipped, sawFail, fatal, reason, forever, smoke, lanesRun, inconclusive } = input;
    if (configError !== undefined && configError !== null) {
        return { verdict: null, exitCode: EXIT_CODE.CONFIG, why: 'config: ' + String(configError), causes: [] };
    }
    if (typeof engine !== 'string' || engine.length === 0) throw new TypeError('verdict: engine must be a name');
    if (!Array.isArray(skipped) || !Array.isArray(inconclusive)) throw new TypeError('verdict: skipped and inconclusive must be arrays');
    for (const [k, v] of [['sawFail', sawFail], ['fatal', fatal], ['forever', forever], ['smoke', smoke]]) {
        if (typeof v !== 'boolean') throw new TypeError('verdict: ' + k + ' must be a boolean, got ' + String(v));
    }
    if (REASONS.indexOf(reason) === -1) throw new TypeError('verdict: reason must be one of ' + REASONS.join('|') + ', got ' + String(reason));
    if (!(Number.isSafeInteger(lanesRun) && lanesRun >= 0)) throw new TypeError('verdict: lanesRun must be a non-negative integer');

    // lite-box SKIPs nothing either: its caps are a superset of lite's (CAPS_LITE + box) and both lite and lite-box
    // twin against lite-box/alt (TWINS, C-3 / C-17), so a SKIP on either is a roster bug, never a PARTIAL.
    if (isLiteFamily(engine) && skipped.length > 0) {
        return { verdict: null, exitCode: EXIT_CODE.CONFIG, why: 'engine ' + engine + ' must SKIP nothing (roster bug): ' + skipped.map((s) => (s && s.lane) || String(s)).join(','), causes: [] };
    }
    const causes = inconclusive.map((c) => (c.line === undefined ? Object.assign({}, c, { line: inconclusiveLine(c.cause, c) }) : c));
    if (reason !== 'end' && !(reason === 'signal' && forever)) causes.push({ cause: 'interrupted', line: inconclusiveLine('interrupted') });
    if (lanesRun === 0) causes.push({ cause: 'no-lane', line: inconclusiveLine('no-lane') });
    if (sawFail || fatal || reason === 'fatal') {
        return { verdict: F, exitCode: EXIT_CODE.FAIL, why: fatal || reason === 'fatal' ? 'fatal' : 'breach', causes };
    }
    if (causes.length > 0) return { verdict: I, exitCode: EXIT_CODE.INCONCLUSIVE, why: 'inconclusive', causes };
    if (smoke) return { verdict: S, exitCode: EXIT_CODE.SMOKE, why: 'smoke', causes };
    if (skipped.length > 0) return { verdict: VERDICT.PARTIAL, exitCode: EXIT_CODE.PARTIAL, why: 'skipped lanes on engine ' + engine, causes };
    return { verdict: P, exitCode: EXIT_CODE.PASS, why: 'all gates green', causes };
}

/**
 * Judge a run from its computed lanes (LaneGates.compute results). input { configError, engine, lanes,
 * skipped, reason, forever, smoke, fatal, extraFail (a BREACH outside the lane gates) }.
 * Errors: `lanes` not an array is API misuse -> TypeError; a lane entry that is not a compute result or
 * carries an unknown status is malformed DATA -> GateInputError (SoakReport: INTEGRITY).
 */
export function judgeRun(input) {
    const lanes = input.lanes;
    if (!Array.isArray(lanes)) throw new TypeError('judgeRun: lanes must be an array of LaneGates.compute results');
    let sawFail = input.extraFail === true;
    const causes = [];
    const breaches = [];
    for (const L of lanes) {
        if (L === null || typeof L !== 'object' || !Array.isArray(L.causes) || !Array.isArray(L.breaches)) {
            bad('judgeRun: a lane is not a LaneGates.compute result');
        }
        if (L.status !== P && L.status !== F && L.status !== I) bad('judgeRun: lane ' + L.lane + ' has unknown status ' + String(L.status));
        if (L.status === F) sawFail = true;
        for (const c of L.causes) causes.push(c);
        // fail closed: an INCONCLUSIVE lane never passes the run, even when it recorded no cause
        if (L.status === I && L.causes.length === 0) causes.push({ cause: 'lane-status', lane: L.lane });
        for (const b of L.breaches) breaches.push(b);
    }
    const v = verdict({
        configError: input.configError, engine: input.engine, skipped: input.skipped, sawFail, fatal: input.fatal,
        reason: input.reason, forever: input.forever, smoke: input.smoke, lanesRun: lanes.length, inconclusive: causes,
    });
    v.breaches = breaches;
    return v;
}
