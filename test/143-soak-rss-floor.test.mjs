/**
 * test/143-soak-rss-floor.test.mjs -- the rss gate run floor (LEDGER #92 amendment, Q-RSS-1 (a), batch B3).
 *
 * Rule: limit = max(band, Q) x RSS_RATIO 1.75 + RSS_SLACK_MB 16, Q = rssRunFloor = the nearest-rank 25th percentile
 * of every run lane's first 5 post-warm-up rss.p95MB. Every expected value below is from the brief's ASSERTIONS, the
 * fixture's independently computed qPy (Python) or arithmetic by hand (comments say how); none was read back from the
 * implementation. 14 of the 17 rows are red on the pre-fix gates.mjs (no rssRunFloor export, no floor in rssRule); the
 * 3 rssRule rows 'band above floor', 'a floor of 0 is VALID' and 'smoke and post < 2N are unchanged' pin unchanged
 * behaviour on purpose.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../bench/soak/gates.mjs';
import { CHECK_NAMES, SKIP_NAMES } from '../bench/soak/exec.mjs';

const ORA = ['O1c', 'O1e', 'O2', 'O4', 'O5', 'O6'];
const FIX = JSON.parse(readFileSync(new URL('./fixtures/soak-rss-floor/burnin-rss.json', import.meta.url), 'utf8'));

function rec(lane, cycle, p95) {
    const checks = {};
    for (const o of CHECK_NAMES) checks[o] = 1000;
    const skipTainted = {};
    for (const o of SKIP_NAMES) skipTainted[o] = 0;
    return {
        lane, cycle, worlds: 250, ops: 100000, failingWorlds: 0, failureCounts: {}, checks, skipTainted,
        scenarios: { a: 8, b: 8 }, memory: { residentMB: 10 }, rss: { samples: 250, p95MB: p95, maxMB: p95, stride: 1 },
        boundary: { trackerSize: 0, weakAlive: 0 },
    };
}
// one LaneGates: cycle 0 is the warm-up (WARMUP_CYCLES = 1, its rss is never read), then one cycle per value
function lane(name, values) {
    const L = new G.LaneGates({ lane: name, oracles: ORA, required: ['a', 'b'] });
    L.push(rec(name, 0, 99999));
    for (let i = 0; i < values.length; i++) L.push(rec(name, i + 1, values[i]));
    return L;
}
const near = (a, b, m) => assert.ok(Math.abs(a - b) <= 0.0005, m + ': ' + a + ' vs ' + b);

function mulberry32(a) {
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return (((t ^ (t >>> 14)) >>> 0) / 4294967296);
    };
}
function shuffled(n, R) {   // Fisher-Yates over 0..n-1
    const a = [];
    for (let i = 0; i < n; i++) a.push(i);
    for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(R() * (i + 1));
        const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
}
const rssIn = (band, floor, late) => ({ smoke: false, post: 10, bandMB: band, floorMB: floor, lateMB: late });

/* ---- A: rssRule teeth ------------------------------------------------------------------------------- */

test('A rssRule: floor above band: limit 820 x 1.75 + 16 = 1451 (1450.9 PASS, 1451.1 FAIL)', () => {
    assert.equal(G.rssRule(rssIn(380, 820, 1450.9)).verdict, 'PASS');
    const r = G.rssRule(rssIn(380, 820, 1451.1));
    assert.equal(r.verdict, 'FAIL');
    assert.equal(r.limit, 1451);
    assert.equal(r.floor, 820);
});

test('A rssRule: band above floor: limit 900 x 1.75 + 16 = 1591 (1590.9 PASS, 1591.1 FAIL)', () => {
    assert.equal(G.rssRule(rssIn(900, 820, 1590.9)).verdict, 'PASS');
    const r = G.rssRule(rssIn(900, 820, 1591.1));
    assert.equal(r.verdict, 'FAIL');
    assert.equal(r.limit, 1591);
});

test('A rssRule: a floor that is not a finite number >= 0 fails closed (limit NaN)', () => {
    for (const f of [NaN, undefined, null, -1, Infinity, -Infinity, '820']) {
        const r = G.rssRule(rssIn(100, f, 100));
        assert.equal(r.verdict, 'FAIL', String(f));
        assert.ok(Number.isNaN(r.limit), 'limit NaN for ' + String(f));
    }
});

test('A rssRule: a floor of 0 is VALID: limit 100 x 1.75 + 16 = 191 (191 PASS, 191.1 FAIL)', () => {
    const ok = G.rssRule(rssIn(100, 0, 191));
    assert.equal(ok.verdict, 'PASS');
    assert.equal(ok.limit, 191);
    assert.equal(G.rssRule(rssIn(100, 0, 191.1)).verdict, 'FAIL');
});

test('A rssRule: the FAIL detail string, exactly', () => {
    assert.equal(G.rssRule(rssIn(380, 820, 1500)).detail,
        'late=1500MB > limit=1451MB (max(band=380MB, floor=820MB) x 1.75 + 16)');
    assert.equal(G.rssRule(rssIn(380, 820, 1400)).detail, '');
});

test('A rssRule: smoke and post < 2N are unchanged (SMOKE / INCONCLUSIVE whatever the floor)', () => {
    assert.equal(G.rssRule({ smoke: true, post: 2, bandMB: 1, floorMB: NaN, lateMB: 9 }).verdict, 'SMOKE');
    const r = G.rssRule({ smoke: false, post: 9, bandMB: 1, floorMB: NaN, lateMB: 9 });
    assert.equal(r.verdict, 'INCONCLUSIVE');
    assert.equal(r.cause, 'post-cycles');
});

/* ---- B: rssRunFloor ---------------------------------------------------------------------------------- */

test('B rssRunFloor: one lane first-5 [500..540] -> 510; compute limit stays band 520 x 1.75 + 16 = 926', () => {
    // n = 5, rank ceil(25 x 5 / 100) = 2 -> the 2nd smallest = 510
    const L = lane('GRAPH', [500, 510, 520, 530, 540, 520, 520, 520, 520, 520]);
    assert.equal(G.rssRunFloor([L]), 510);
    const out = L.compute({ smoke: false, rssFloorMB: G.rssRunFloor([L]) });
    assert.equal(out.drift.rss.band, 520);
    assert.equal(out.drift.rss.floor, 510);
    assert.equal(out.drift.rss.limit, 926);
    assert.equal(out.gates.rss.verdict, 'PASS');
});

test('B rssRunFloor: unsorted multi-digit input: values 3 r^2 + 5 over ranks 1..n, in a seeded random order', () => {
    // n lanes x 5 values; rank r holds 3 r^2 + 5 (8, 17, 32, 53, 80, 113 ...): numeric order by construction, and a
    // lexicographic ("17" < "32" < "53" < "8") or absent sort picks another one. Expected = the value at rank
    // ceil(25 n / 100): n 5 -> 2 (17), n 20 -> 5 (80), n 25 -> 7 (152), n 70 -> 18 (977); index rows 1, 4, 6, 17.
    const cases = [[1, 2], [4, 5], [5, 7], [14, 18]];   // [lanes, 1-based rank]
    for (const [lanes, rank] of cases) {
        const n = 5 * lanes;
        const R = mulberry32(1000 + n);
        const order = shuffled(n, R);
        const list = [];
        for (let l = 0; l < lanes; l++) {
            const vals = [];
            for (let j = 0; j < 5; j++) { const r = order[l * 5 + j] + 1; vals.push(3 * r * r + 5); }
            // the late cycles: 5 more values so post >= 10; they never feed Q
            list.push(lane('L' + l, vals.concat([1, 1, 1, 1, 1])));
        }
        assert.equal(G.rssRunFloor(list), 3 * rank * rank + 5, 'n=' + n);
    }
    assert.equal(3 * 2 * 2 + 5, 17);
    assert.equal(3 * 5 * 5 + 5, 80);
    assert.equal(3 * 7 * 7 + 5, 152);
    assert.equal(3 * 18 * 18 + 5, 977);
});

test('B rssRunFloor: [9, 100, 25, 1000, 300] -> 25 (numeric: rank 2 of 9 25 100 300 1000)', () => {
    // sorted numerically 9, 25, 100, 300, 1000 -> rank 2 = 25. Lexicographic: 100, 1000, 25, 300, 9 -> rank 2 = 1000.
    assert.equal(G.rssRunFloor([lane('GRAPH', [9, 100, 25, 1000, 300, 1, 1, 1, 1, 1])]), 25);
});

test('B rssRunFloor: a lane at post 4 -> NaN even when other lanes are full', () => {
    const full = lane('A', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const short = lane('B', [1, 2, 3, 4]);
    assert.ok(Number.isNaN(G.rssRunFloor([full, short])));
    assert.ok(Number.isNaN(G.rssRunFloor([short, full])));
    assert.ok(Number.isNaN(G.rssRunFloor([short])));
});

test('B rssRunFloor: [] -> NaN (not 0)', () => {
    const q = G.rssRunFloor([]);
    assert.ok(Number.isNaN(q));
    assert.notEqual(q, 0);
});

test('B rssRunFloor: a non-array and a list holding a plain object -> TypeError', () => {
    for (const bad of [undefined, null, {}, 'x', 5, new Set()]) assert.throws(() => G.rssRunFloor(bad), { name: 'TypeError', message: /^rssRunFloor: / });
    const L = lane('GRAPH', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.throws(() => G.rssRunFloor([L, { post: 10, rss: { early: [1, 2, 3, 4, 5], earlyCount: 5 } }]), { name: 'TypeError', message: /^rssRunFloor: / });
    assert.throws(() => G.rssRunFloor([{}]), { name: 'TypeError', message: /^rssRunFloor: / });
});

test('B rssRunFloor: a lane fed 270 post-warm-up cycles (past the RSS_BUF 256 ring) still uses its FIRST 5 values', () => {
    // first 5 = 500 510 520 530 540; the rest (and so the ring) = 7000 -> Q is rank 2 of the first 5 = 510
    const vals = [500, 510, 520, 530, 540];
    while (vals.length < 270) vals.push(7000);
    assert.equal(G.rssRunFloor([lane('GRAPH', vals)]), 510);
});

/* ---- C: skipped lanes (addendum A1) ----------------------------------------------------------------- */

test('C A1: a run with one lane SKIPped has no LaneGates for it: Q over the 4 run lanes (n 20, rank 5), none INCONCLUSIVE', () => {
    // 4 lanes x first-5: sorted 20 values; rank ceil(25 x 20 / 100) = 5. Values per lane l: 100 l + {10, 20, 30, 40, 50}
    // (l = 1..4) -> sorted 110 120 130 140 150 | 210 ... -> rank 5 = 150
    const list = [];
    for (let l = 1; l <= 4; l++) list.push(lane('L' + l, [10, 20, 30, 40, 50].map((v) => 100 * l + v).concat([100 * l, 100 * l, 100 * l, 100 * l, 100 * l])));
    const q = G.rssRunFloor(list);
    assert.equal(q, 150);
    for (const L of list) {
        const out = L.compute({ smoke: false, rssFloorMB: q });
        assert.notEqual(out.gates.rss.verdict, 'INCONCLUSIVE', L.lane);
        assert.equal(out.gates.rss.verdict, 'PASS', L.lane);
    }
});

/* ---- D: the 5 burn-in streams ----------------------------------------------------------------------- */

function runLanes(stream, perm) {
    return stream.lanes.map((ln) => lane(ln.lane, perm ? perm.map((i) => ln.full[i]) : ln.full));
}
const OLD_CAPACITY = {   // old-rule CAPACITY band / limit / status per runId (brief D)
    46146311775: [387.484, 694.097, 'FAIL'], 47652103538: [322.863, 581.010, 'FAIL'], 47846177577: [426.438, 762.267, 'FAIL'],
    47859055241: [810.102, 1433.679, 'PASS'], 47984809833: [379.543, 680.200, 'FAIL'],
};

test('D fixture: 5 streams x 14 lanes: Q == qPy, 0 rss FAIL under the new rule, band/late == recorded, floor 0 == old rule', () => {
    assert.equal(FIX.streams.length, 5);
    let rows = 0, newFail = 0, bandOk = 0, lateOk = 0, oldOk = 0;
    for (const s of FIX.streams) {
        assert.equal(s.lanes.length, 14);
        const list = runLanes(s);
        const q = G.rssRunFloor(list);
        near(q, s.qPy, 'Q ' + s.runId);
        for (let i = 0; i < 14; i++) {
            const sum = s.lanes[i].summary;
            const nw = list[i].compute({ smoke: false, rssFloorMB: q });
            const od = list[i].compute({ smoke: false, rssFloorMB: 0 });
            rows++;
            if (nw.gates.rss.verdict === 'FAIL') newFail++;
            if (Math.abs(nw.drift.rss.band - sum.band) <= 0.0005) bandOk++;
            if (Math.abs(nw.drift.rss.late - sum.late) <= 0.0005) lateOk++;
            if (Math.abs(od.drift.rss.band - sum.band) <= 0.0005 && Math.abs(od.drift.rss.late - sum.late) <= 0.0005 &&
                Math.abs(od.drift.rss.limit - sum.limit) <= 0.0005 && od.drift.rss.status === sum.status) oldOk++;
            if (s.lanes[i].lane === 'CAPACITY') {
                const [b, lim, st] = OLD_CAPACITY[s.runId];
                near(od.drift.rss.band, b, 'CAPACITY band ' + s.runId);
                near(od.drift.rss.limit, lim, 'CAPACITY limit ' + s.runId);
                assert.equal(od.drift.rss.status, st, 'CAPACITY old status ' + s.runId);
            }
        }
    }
    assert.equal(rows, 70);
    assert.equal(newFail, 0, 'new rule: 0 rss FAIL in 70 lane rows');
    assert.equal(bandOk, 70);
    assert.equal(lateOk, 70);
    assert.equal(oldOk, 70, 'floor 0 reproduces the recorded old-rule summary on 70 / 70');
});

test('D fixture: Q(47652103538) = 815.781', () => {
    const s = FIX.streams.find((x) => x.runId === '47652103538');
    near(G.rssRunFloor(runLanes(s)), 815.781, 'Q');
});

/* ---- E: #92 order shuffle ---------------------------------------------------------------------------- */

test('E #92: 2000 Fisher-Yates cycle-order permutations per stream: new rule 0 FAIL runs, old rule >= 100 on the 4 red streams', () => {
    // Judged through rssRule directly on windows computed here (band = median of the first 5, late = p95 of the last 8 =
    // the max, nearest rank ceil(0.95 x 8) = 8; Q = sorted over all lanes' first 5 at index 17), not through 28000
    // LaneGates: the windows are an independent reference, the rule is the code under test.
    const RED = ['46146311775', '47652103538', '47846177577', '47984809833'];
    const RUNS = 2000;
    for (const s of FIX.streams) {
        const R = mulberry32(Number(s.runId.slice(-8)) >>> 0);   // key stream: permutations only
        let newFail = 0, oldFail = 0;
        for (let t = 0; t < RUNS; t++) {
            const perm = shuffled(32, R);
            const wins = s.lanes.map((ln) => {
                const v = perm.map((i) => ln.full[i]);
                const first = v.slice(0, 5).sort((a, b) => a - b);
                const last = v.slice(24).sort((a, b) => a - b);
                return { first5: v.slice(0, 5), band: first[2], late: last[7] };
            });
            const all = [].concat(...wins.map((w) => w.first5)).sort((a, b) => a - b);
            const q = all[17];
            let nf = false, of = false;
            for (const w of wins) {
                if (G.rssRule({ smoke: false, post: 32, bandMB: w.band, floorMB: q, lateMB: w.late }).verdict === 'FAIL') nf = true;
                if (G.rssRule({ smoke: false, post: 32, bandMB: w.band, floorMB: 0, lateMB: w.late }).verdict === 'FAIL') of = true;
            }
            if (nf) newFail++;
            if (of) oldFail++;
        }
        assert.equal(newFail, 0, 'new rule ' + s.runId);
        if (RED.includes(s.runId)) assert.ok(oldFail >= 100, 'old rule ' + s.runId + ' failed ' + oldFail + ' of ' + RUNS);
    }
});
