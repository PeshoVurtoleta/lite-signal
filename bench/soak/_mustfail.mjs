/**
 * @zakkster/lite-signal soak -- the MUST-FAIL battery (SPEC-B v2 section 9; S1cd TASK 10 with amendments 9, 9a,
 * 13 and 14). Port of lite-pick benchmark/soak/_mustfail.mjs (patch :49-63, token matching :153-169).
 *
 *   node bench/soak/_mustfail.mjs            the short battery: every control whose name matches ^(?!L-)
 *   node bench/soak/_mustfail.mjs --long     the long battery:  every control whose name matches ^L-
 *   MUSTFAIL_ONLY=<regex>                    narrow either battery to the matching names (an empty selection
 *                                            is an error, exit 2)
 *   MUSTFAIL_HEADS=1                         print, under each control, the head each spec matched
 *   MUSTFAIL_LIST=1                          build every control (every patch anchor is resolved, so a stale
 *                                            anchor throws: exit 1) and RUN NOTHING; print one JSON line per
 *                                            control, then {"end":true,"count":N}
 *
 * A gate that cannot fail is not a gate. Each control is a scratch kernel DIRECTORY (Signal.js + Watch.js; the
 * seam kernel.mjs requires the pair) copied from a pinned base and optionally mutated by exactly-once anchors,
 * driven through the REAL main.mjs via SOAK_KERNEL (spawnSync, --expose-gc, 30-minute timeout + SIGKILL, piped stderr).
 * Nothing here calls a gate module directly.
 *
 * Live-kernel controls (b158 B1, D-b156-1, PLAN-146 TASKS 1-2): a run 'main' control whose env.SOAK_ENGINE is set and is
 * not 'lite' gets NO scratch kernel directory and NO SOAK_KERNEL (config.mjs refuses SOAK_KERNEL with any engine but
 * lite, exit 2): it drives the checkout's live Signal.js + Watch.js through that engine's adapter, after the same tree
 * pin check every tree control gets (verifyControls(['tree']), first). validSpec holds its shape: the engine is in
 * config.mjs ENGINES_AVAILABLE, base 'tree', patches [] and arm null (a soakPatch is allowed: its zero-commit copy
 * carries the same pinned Signal.js + Watch.js). P-LITEBOX-TREE is the one such control (SOAK_ENGINE=lite-box).
 *
 * soakPatch (b140 B2b, D-b140-1; optional, run 'main' only): [{file, find, replace}] edits of HARNESS files, each
 * `file` a relative path inside bench/soak (no '..', no absolute path, not out/). The run copies bench/soak (and
 * the files main.mjs reaches outside it) into a zero-commit scratch repository under bench/soak/out (the
 * zeroCommitCopy idiom), applies every edit there (each `find` exactly once in the ORIGINAL file, patchAll), and
 * drives that copy's main.mjs; the kernel patches apply unchanged. A find that matches 0 or >= 2 times, or a file
 * that does not exist, makes the control INVALID (never OK, never a MISS: the mutant was not built).
 *
 * A control PASSES (OK) only when ALL of these hold; anything else is a MISS:
 *   - the base's sha256 pins verify first (controls.json for headpatched / rev152, parity.json for tree);
 *   - the exact exit code;
 *   - every BREACH / INCONCLUSIVE spec matches ONE `soak: BREACH` or `soak: INCONCLUSIVE --` line (hasToken); a
 *     NOTE spec (`soak: NOTE --` lines, e.g. main.mjs's shape[<LANE>] markDedupe line) is judged over ALL the lines
 *     its non-`>=` tokens select: >= 1 line, as many lines as the stream has cycle records for its lane
 *     (shape[<LANE>] or lane=<LANE>; every cycle record when it names none), and EVERY line passes every token;
 *     every exact line is present; kind 'nobreach' sees ZERO BREACH lines; kind 'explained' sees >= 1 BREACH line
 *     and every one is an oracle BREACH whose known tag (split on '+') lies inside expect.known, and (AUD-H1, N2)
 *     no INCONCLUSIVE line -- stderr or summary.inconclusive -- that the control does not expect (wrapJudge's rule:
 *     an INCONCLUSIVE spec matches it, or it is in expect.lines; unexpectedInconclusive);
 *   - no `soak: CRASH` line anywhere;
 *   - the END sentinel is the last stdout line, its exit equals the child's, its records equal the stream's;
 *   - SoakReport re-derives the stream to `soak:report: verdict <V> (consistent)` with V = the END verdict
 *     (exit 0, or exit 1 with a `NOT A RELEASE SOAK` refusal: a scratch kernel, smoke or SOAK_MUSTFAIL run, or a
 *     NEARWRAP run, is consistent but never release evidence).
 * A wrap control (run 'wrap', S2) drives the REAL bench/soak/wrap.mjs instead, with wrap.mjs's own flag trio
 * (--expose-gc --min-semi-space-size=4 --max-semi-space-size=4, never GC_FLAGS) and SOAK_WRAP as its only env
 * key. It passes on the same exit / spec / line / CRASH / END checks, and wrapJudge replaces the SoakReport step
 * (SoakReport has no wrap-stream dispatch yet): wraprules.mjs wrapStreamProblems(stream) is [], wrapRule over the
 * stream's wrap records equals the END verdict, every wrap record's boundary reads trackerSize 0 / weakAlive 0,
 * and no INCONCLUSIVE line appears that the control does not expect; every check in expect.extra.pass (wrap-only)
 * must PASS: >= 1 wrap record, each status PASS, and no BREACH line naming it. expect.extra.boundaries (the burn-in's
 * cycle-record count) is rejected on a wrap control.
 * A config control (run 'cfg') passes only with exit 2, exactly ONE stderr line EQUAL to its expected
 * `soak: CONFIG --` line (or starting with it, expect.configMatch 'prefix', for the two rows whose tail is not
 * spelled here: mustfail-unknown's code-derived hintOrList scenario list, provenance-no-sha's git error text), empty stdout (no heartbeat, no END) and no stream file.
 *
 * Exports (kernel-free, nothing runs on import; test/45 and teeth.mjs import them, never copy them):
 *   CONTROLS        frozen control data (CONTROL_NAMES derived from it)
 *   patch, patchAll exactly-once anchor patching (a count != 1 throws `stale anchor: <n> matches`)
 *   hasToken        one protocol line vs one spec
 *   validSpec       shape problems of one control ([] when valid)
 *   staleAnchors    the controls whose patches (kernel or soakPatch) do not apply exactly once ([{name, error}])
 *   buildSoakPatches  the patched harness files of one control ([{file, src, line}]; throws on a stale find)
 *   buildKernel     the patched Signal.js source of one control (+ its anchors' file:line)
 *   verifyControls  the sha256 pin check of every base
 *   BASES           base name -> { dir, pins, pinName }
 *   parseHead       one protocol line -> { kind, words, pairs } (the head hasToken matches)
 *   judgeMain       the main-run judgement of one finished child (problem strings pushed into `problems`)
 *   wrapJudge       the wrap-control stream checks (pure: problem strings of a parsed wrap stream)
 *   unexpectedInconclusive  the unexpected-INCONCLUSIVE problems of an 'explained' main control (pure; judgeMain)
 *   rssFloorProblems  the run-floor problems of one lane of a burn-in summary (pure; judgeMain, expect.extra.rssFloor)
 *   rssFloorPatch   the main.mjs soakPatch of L-T-rss-floor (leak true) / L-P-rss-floor (leak false)
 *   runControl      run ONE control: verifies its base pins itself unless the caller passes the problems map
 *                   of a verifyControls() it already ran; removes its scratch dir (and zero-commit copy) on return;
 *                   { invalid: true } when a soakPatch does not apply (the CLI prints INVALID, exit 1)
 *   LONG_RE, SHORT_RE  the ^L- / ^(?!L-) partition of the battery
 *
 * COLD module (a battery driver).
 */

import { readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, cpSync, copyFileSync, realpathSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, sep, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MIN_ACTIVE_CYCLES, DEFAULT_OPS, OPS_MIN, OPS_MAX, SEMI_SPACE_MB, GATE_N, WARMUP_CYCLES, MARK_DEDUPE_NOTE, VERDICT, ENGINES_AVAILABLE, RSS_RATIO, RSS_SLACK_MB } from './config.mjs';
import { wrapRule, wrapStreamProblems } from './wraprules.mjs';
import { inconclusiveLine } from './gates.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOAK = join(ROOT, 'bench', 'soak');
const MAIN = join(SOAK, 'main.mjs');
const WRAP = join(SOAK, 'wrap.mjs');
const REPORT = join(SOAK, 'SoakReport.mjs');
const NODE = process.execPath;
const RUN_TIMEOUT_MS = 30 * 60 * 1000;
const REPORT_TIMEOUT_MS = 5 * 60 * 1000;
const GC_FLAGS = Object.freeze(['--expose-gc']);
// wrap.mjs's own flag trio (wrap.mjs semiSpaceProblem refuses any other semi-space setting, exit 2)
const WRAP_FLAGS = Object.freeze(['--expose-gc', '--min-semi-space-size=' + SEMI_SPACE_MB, '--max-semi-space-size=' + SEMI_SPACE_MB]);
// P-NEST-TAINT-HALF's preload (a data: URL, no file): tainted() -> true for every odd node index
const HALF_PRELOAD = 'data:text/javascript,' + encodeURIComponent(
    'import { Model } from ' + JSON.stringify(pathToFileURL(join(SOAK, 'model.mjs')).href) + ';\n' +
    'const orig = Model.prototype.tainted;\n' +
    "if (typeof orig !== 'function') throw new Error('P-NEST-TAINT-HALF: Model.prototype.tainted is not a function');\n" +
    'Model.prototype.tainted = function (i, tmemo) { return (i & 1) === 1 ? true : orig.call(this, i, tmemo); };\n');
const ARMED = 'mustfail ARMED';   // an armed scratch kernel writes this to stderr when its event fires
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* ---- bases ---------------------------------------------------------------------------------------- */

/**
 * Every base a control can start from. A base is a Signal.js + Watch.js directory with sha256 pins:
 * headpatched, rev152, preb33, preb33g2, prefixr and prea5 are pinned by controls.json (by control name), tree by parity.json (red
 * while the live Signal.js is mid-edit, amendment 10). The wrap control L-WRAP-TREE (S2) uses tree, and one main-run
 * control, P-NEST-TAINT-HALF (b71, NEST lane only: the tree NEST smoke is clean) and, since b112 B5, the LIFECYCLE rows
 * (b117: P-LC-tree, T-cov-LIFECYCLE and the six T-LC-* mutants; the tree is clean of DIV-D3 since A5a), and the HOOK
 * rows P-HOOK-TREE-COVOFF (b93) and P-HOOK-TREE (b117 B3b; the tree is clean of DIV-F9 since A5b), and the OWNER rows
 * (b127 B5: P-OWNER-TREE, T-cov-OWNER and the five T-owner-* mutants; LANE_KERNELS.OWNER = tree, A1), and the RECYCLE
 * rows (b130 B5: P-RC-TREE, T-cov-RECYCLE and the three T-RC-* mutants, PLAN-R4 TASK 7; b137 B4: + T-RC-updgen), and the SCHEDULER rows (b134
 * B5: P-SC-TREE, P-SC-HP, T-cov-SCHEDULER and the four T-SC-* mutants, PLAN-R4 R4c TASKS 6 + 7), and the REGISTRY rows
 * (b140 B2b: P-REGISTRY-TRIGGERLESS, T-REG-expectnone / T-REG-destroyall via soakPatch; b165 GT: L-REGISTRY and P-REG-TREE,
 * clean since DIV-F10 fixedIn 1.6.0, + the T-REG-F10 / T-RESET-* kernel mutants; LANE_KERNELS.REGISTRY = tree) and the CAPACITY rows (b140 B2b: P-CAP-TREE, T-cov-CAPACITY and the four
 * T-cap-* mutants; LANE_KERNELS.CAPACITY = tree) and the BOX rows (b151 C2a: P-BOX-TREE -- red-explained on
 * DIV-F22 -- and T-BOX-untracked via SOAK_MUSTFAIL=box-untracked; LANE_KERNELS.BOX = tree) and the SNAPSHOT rows (R8 C2a:
 * P-SNAP-TREE and the three T-SNAP-* kernel mutants; LANE_KERNELS.SNAPSHOT = tree) and the live-kernel row (b158 B1,
 * D-b156-1: P-LITEBOX-TREE, every lane under SOAK_ENGINE=lite-box, no SOAK_KERNEL -- red-explained on DIV-F22 only
 * (b165 GT); tree is its only valid base, validSpec); no other main-run control
 * does until A1-A3 land (SPEC-B section 10.3): burst 39 measured the tree ERROR lane (11 x DEFAULT_OPS,
 * default seed) red on DIV-F5 / DIV-F6 / DIV-F22 and on known=none recovery-after-throw BREACHes. preb33 does NOT
 * avoid that picture (burst 52: preb33 ERROR shows the same F5 / F6 / F22 lines, and the known=none heads are
 * DIV-F6 since the burst 53 triage, PLAN-F-b33-1 N19); P-INTERIM-ERROR-clean runs on preb33g2 (preb33 + the tree's AUD-F
 * G2 catch-arm line, D-b199-2) because it is a post-F21 controls.json kernel (N17.2), so a DIV-F21 label there is a MISS.
 */
export const BASES = Object.freeze({
    headpatched: Object.freeze({ dir: join(SOAK, 'controls', 'headpatched'), pins: 'controls.json', pinName: 'headpatched' }),
    rev152: Object.freeze({ dir: join(ROOT, 'node_modules', 'lite-signal-1.5.2'), pins: 'controls.json', pinName: 'rev152' }),
    preb33: Object.freeze({ dir: join(SOAK, 'controls', 'preb33'), pins: 'controls.json', pinName: 'preb33' }),
    preb33g2: Object.freeze({ dir: join(SOAK, 'controls', 'preb33g2'), pins: 'controls.json', pinName: 'preb33g2' }),
    // b109 B1b (A6): 25784e5, the last kernel before A3 FIX-R (Signal.js 0628127b); L-WRAP-W2-PREFIXR's base
    prefixr: Object.freeze({ dir: join(SOAK, 'controls', 'prefixr'), pins: 'controls.json', pinName: 'prefixr' }),
    // b117 B3b (PLAN-A5b Q1 (a)): 767f808, the last kernel before A5a / A5b (Signal.js 0f75866f); T-A5b's base
    prea5: Object.freeze({ dir: join(SOAK, 'controls', 'prea5'), pins: 'controls.json', pinName: 'prea5' }),
    tree: Object.freeze({ dir: ROOT.replace(/[\\/]$/, ''), pins: 'parity.json', pinName: null }),
});

const srcCache = new Map();
function baseSource(base) {
    if (!own(BASES, base)) throw new TypeError('unknown base ' + String(base));
    if (!srcCache.has(base)) srcCache.set(base, readFileSync(join(BASES[base].dir, 'Signal.js'), 'utf8'));
    return srcCache.get(base);
}
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** The sha256 pin check of each base in `bases`. Returns { ok, problems: {base: message} }. A mismatch is a MISS. */
export function verifyControls(bases) {
    const problems = {};
    let ctl = null, par = null;
    for (const b of bases) {
        try {
            const B = BASES[b];
            if (B === undefined) throw new Error('unknown base');
            let want;
            if (B.pins === 'controls.json') {
                if (ctl === null) ctl = JSON.parse(readFileSync(join(SOAK, 'controls.json'), 'utf8')).controls;
                const c = ctl.find((x) => x && x.name === B.pinName);
                if (!c) throw new Error('controls.json has no control ' + B.pinName);
                want = c.sha256;
            } else {
                if (par === null) par = JSON.parse(readFileSync(join(SOAK, 'parity.json'), 'utf8')).files;
                want = { 'Signal.js': par['Signal.js'], 'Watch.js': par['Watch.js'] };
            }
            for (const f of ['Signal.js', 'Watch.js']) {
                const got = sha256(join(B.dir, f));
                if (got !== want[f]) throw new Error(f + ' sha256 ' + got.slice(0, 12) + ' != pin ' + String(want[f]).slice(0, 12) + ' (' + B.pins + ')');
            }
        } catch (e) {
            problems[b] = String(e && e.message ? e.message : e);
        }
    }
    return { ok: Object.keys(problems).length === 0, problems };
}

/* ---- exactly-once patching ------------------------------------------------------------------------ */

function occurrences(src, anchor) {
    const at = [];
    if (typeof anchor !== 'string' || anchor.length === 0) throw new TypeError('patch: an anchor must be a non-empty string');
    for (let i = src.indexOf(anchor); i !== -1; i = src.indexOf(anchor, i + 1)) at.push(i);   // overlapping matches count
    return at;
}

/**
 * Apply every [anchor, replacement] pair to `src`. Each anchor is counted against the ORIGINAL source and must
 * occur exactly once (`stale anchor: <n> matches`); two anchors whose spans overlap throw. Replacements never
 * see each other's output.
 */
export function patchAll(src, pairs) {
    if (typeof src !== 'string') throw new TypeError('patchAll: src must be a string');
    if (!Array.isArray(pairs) || pairs.length === 0) throw new TypeError('patchAll: pairs must be a non-empty array of [anchor, replacement]');
    const spans = [];
    for (const p of pairs) {
        if (!Array.isArray(p) || p.length !== 2 || typeof p[1] !== 'string') throw new TypeError('patchAll: each pair is [anchor, replacement]');
        const at = occurrences(src, p[0]);
        if (at.length !== 1) throw new Error('stale anchor: ' + at.length + ' matches: ' + JSON.stringify(p[0].slice(0, 60)));
        spans.push({ from: at[0], to: at[0] + p[0].length, repl: p[1] });
    }
    spans.sort((a, b) => a.from - b.from);
    for (let i = 1; i < spans.length; i++) {
        if (spans[i].from < spans[i - 1].to) throw new Error('overlapping anchors at offsets ' + spans[i - 1].from + ' and ' + spans[i].from);
    }
    let out = '', pos = 0;
    for (const s of spans) { out += src.slice(pos, s.from) + s.repl; pos = s.to; }
    return out + src.slice(pos);
}

/** One exactly-once anchor (patchAll with one pair). */
export function patch(src, anchor, repl) {
    return patchAll(src, [[anchor, repl]]);
}

/* ---- spec matching -------------------------------------------------------------------------------- */

const BREACH_PFX = 'soak: BREACH ';
const INC_PFX = 'soak: INCONCLUSIVE -- ';
const NOTE_PFX = 'soak: NOTE -- ';
const KIND_WORDS = Object.freeze(['BREACH', 'INCONCLUSIVE', 'NOTE']);

/** Parse a protocol line's head (text before ` detail=`) -> { kind, words: Set, pairs: Map(key -> [values]) } or null. */
export function parseHead(line) {
    let kind, rest;
    if (typeof line !== 'string') return null;
    if (line.startsWith(BREACH_PFX)) { kind = 'BREACH'; rest = line.slice(BREACH_PFX.length); }
    else if (line.startsWith(INC_PFX)) { kind = 'INCONCLUSIVE'; rest = line.slice(INC_PFX.length); }
    else if (line.startsWith(NOTE_PFX)) { kind = 'NOTE'; rest = line.slice(NOTE_PFX.length); }
    else return null;
    const d = rest.indexOf(' detail=');
    if (d !== -1) rest = rest.slice(0, d);
    else if (rest.startsWith('detail=')) rest = '';
    const words = new Set(), pairs = new Map();
    for (const t of rest.split(' ')) {
        if (t.length === 0) continue;
        const eq = t.indexOf('=');
        if (eq <= 0) { words.add(t); continue; }
        const k = t.slice(0, eq);
        const vals = t.slice(eq + 1).split(',');
        pairs.set(k, (pairs.get(k) || []).concat(vals));
    }
    return { kind, words, pairs };
}

/**
 * Does ONE protocol line satisfy `spec`? A spec is space-separated tokens: an optional leading kind (BREACH, the
 * default, INCONCLUSIVE or NOTE; a spec of one kind never matches a line of another), then
 *   k=v      the head carries key k and every comma entry of v is one of k's comma entries (scen=a,b needs both)
 *   k>=n     the head carries a numeric k >= n
 *   word     a bare head word (the INCONCLUSIVE cause: scenario, checks, taint-skip ...)
 * A spec with no constraint matches nothing (fail closed). Text after ` detail=` is never matched.
 */
export function hasToken(line, spec) {
    const h = parseHead(line);
    if (h === null || typeof spec !== 'string') return false;
    const toks = spec.split(' ').filter((t) => t.length > 0);
    let kind = 'BREACH';
    if (toks.length > 0 && KIND_WORDS.indexOf(toks[0]) !== -1) kind = toks.shift();
    if (toks.length === 0 || h.kind !== kind) return false;
    for (const t of toks) {
        const ge = t.indexOf('>=');
        const eq = t.indexOf('=');
        if (ge > 0) {
            const vals = h.pairs.get(t.slice(0, ge));
            const bound = Number(t.slice(ge + 2));
            if (!vals || !Number.isFinite(bound) || !vals.some((v) => Number(v) >= bound)) return false;
        } else if (eq > 0) {
            const vals = h.pairs.get(t.slice(0, eq));
            if (!vals) return false;
            for (const v of t.slice(eq + 1).split(',')) if (vals.indexOf(v) === -1) return false;
        } else if (!h.words.has(t)) return false;
    }
    return true;
}

/* ---- the controls ---------------------------------------------------------------------------------- */

const CYC = String(MIN_ACTIVE_CYCLES);   // 11: the active floor (2N + warm-up), so the drift gates are live

// L-T-rss sizing (B-B3b, burst 82). The rss gate (gates.mjs rssRule / rssWindows): band = median of the first GATE_N
// post-warm-up rss.p95MB values (cycles 1..5), late = p95 of the last floor(post / 4) = 2 (cycles 9 and 10; the
// nearest-rank p95 of 2 values is their max), limit = band' x RSS_RATIO + RSS_SLACK_MB with band' = max(band, Q)
// since LEDGER #92 (Q-RSS-1 (a)): Q = the RSS_FLOOR_PCT (25th) nearest-rank percentile of every run lane's first
// GATE_N post-warm-up values (gates.mjs rssRunFloor). L-T-rss runs ONE lane (GRAPH), so Q is the 2nd smallest of
// that lane's 5 early values (index floor((25 x 5 + 99) / 100) - 1 = 1) and Q <= band (the median, the 3rd
// smallest): band' = band, so the limit and the sizing below are unchanged. A leak that grows g MB per
// cycle from cycle 0 lifts the band with it (band ~ R0 + 3.95 g, late ~ R0 + 10.95 g): late >= 1.3 x limit needs
// g >= (1.275 R0 + 20.8) / 1.964 ~ 365 MB per cycle at the measured R0 ~ 545 MB (b82 run: GRAPH rss.p95MB
// 527-556 over cycles 0-5 at DEFAULT_OPS), ~4.0 GB in all (nominal).
// LATE START instead: retain nothing before registry RSS_LEAK_AFTER (one registry per world, exec.mjs
// :96; nothing else in a burn-in calls createRegistry), past the band window even at RSS_WORLDS_CEIL worlds per
// cycle (b82 link-probe, a deterministic count: 213 GRAPH worlds in each of cycles 0 and 1 at DEFAULT_OPS, default
// seed; soak-calibration.json headpatched full GRAPH 2338 / 11 = 212.5): the leak starts in cycle 6 (1440 / 213).
// MEASURED (b82, 1 run each, quiet-lock, Node v26.8.2, 1-min load 1.85-3.05 (start/end);
// .handoff/b82-evidence/B1/p2-rss*): 512 KB MISSed (band 535.438, late 911.438 < limit 953.017 = 0.96 x; only
// gate=heap tripped); 1.5 MB: exit 1, gate=heap
// then gate=rss, band 544.969, late 1775.813 vs limit 969.696 = 1.83 x, peak rss ~1.8 GB, 84 s wall.
const RSS_WORLDS_CEIL = 240;
const RSS_LEAK_AFTER = (WARMUP_CYCLES + GATE_N) * RSS_WORLDS_CEIL;   // 1440 registries
const RSS_LEAK_BYTES = 1572864;   // 1.5 MB per registry past RSS_LEAK_AFTER (measured b82: 1.83 x the limit)

// L-T-rss-floor / L-P-rss-floor sizing (teeth (4) of LEDGER #92, Q-RSS-1 (a); .handoff/rss-fix/PLAN-control.md D1 / D2,
// A4 ruling: the control engages the run floor with an engineered ballast, not the host's natural trough). Base tree,
// roster RSS_FLOOR_LANES (CAPACITY runs last), 11 x DEFAULT_OPS. A soakPatch on main.mjs holds an off-heap ballast in
// every lane-cycle of every lane EXCEPT CAPACITY, from just after `rssSampler.reset();` to just before
// `const closed = await closeBoundary({`: the four ballasted lanes' 20 early values sit ~ballast above CAPACITY's 5, so
// Q (the 7th smallest of 25) is a ballasted value and CAPACITY's band' = Q > its band. The ballast is a
// WebAssembly.Memory of RSS_FLOOR_BALLAST_PAGES x 64 KiB = 256 MiB filled 0x5a through a temporary Uint8Array (V8 page
// allocator mmap / munmap, not in node arrayBuffers, so residentMB and the heap gate do not see it; no registry or
// WeakRef reaches it). The leak twin adds RSS_FLOOR_LEAK_BYTES = 96 MiB (Buffer.allocUnsafeSlow, filled) pushed to a
// global at every lane-cycle start from cycle RSS_FLOOR_LEAK_FROM = WARMUP_CYCLES + GATE_N = 6 (past every band
// window): 25 pushes, 2400 MiB by CAPACITY's cycle 10 (nominal). Nominal maths (PLAN-control D2): CAPACITY level B,
// Q ~ B + 256, limit 1.75 Q + 16; B 400: 1164 vs late 2800 (2.4 x); worst mix Q 1279 / B 305: 2254 vs 2705 (1.20 x).
// MEASURED (.handoff/rss-fix/STOPGATE.md, evidence/t0; HEAD 45f26c4, Signal.js 1ba7a831, the same two edits hand-applied
// to HEAD's main.mjs, live tree, darwin arm64 Apple M4 Pro, Node v26.8.2, quiet lock, untimed, load1 2.09 -> 1.35,
// 1 run each, ruled rule scored offline): twin Q 776.250, CAPACITY band 521.547 (Q - band 254.703), late 524.703 vs
// limit 1374.438, exit 0 / PASS, 0 BREACH, 110 s wall; leak Q 779.438, band 525.781, late 3137.688 vs limit 1380.016
// (2.274 x), exit 1 with gate=rss lane=CAPACITY (every lane trips rss and heap too: the Buffer leak counts in
// arrayBuffers, as with L-T-rss), peak rss ~3.3 GB, 111 s wall; trackerSize 0 / weakAlive 0 on 55 / 55 both. Without
// the ballast (probe0) Q - band was +6.468 only: a natural-roster control would be a coin. ubuntu engagement is proven
// only at the first nightly teeth:long; if it does not engage there, expect.extra.rssFloor makes the control MISS
// loudly (rssFloorProblems), never pass silently.
const RSS_FLOOR_LANES = 'HOOK,LIFECYCLE,OWNER,REGISTRY,CAPACITY';
const RSS_FLOOR_ENV = Object.freeze({ SOAK_LANES: RSS_FLOOR_LANES, SOAK_CYCLES: String(MIN_ACTIVE_CYCLES), SOAK_OPS: String(DEFAULT_OPS) });
const RSS_FLOOR_BALLAST_PAGES = 4096;   // x 64 KiB WebAssembly pages = 256 MiB
const RSS_FLOOR_LEAK_BYTES = 100663296;   // 96 MiB per lane-cycle from cycle RSS_FLOOR_LEAK_FROM (leak twin only)
const RSS_FLOOR_LEAK_FROM = WARMUP_CYCLES + GATE_N;   // 6: no leak inside any band window (cycles 1..GATE_N)
// the run floor needs this many lanes (a 25th percentile over 5 x lanes values; validSpec)
const RSS_FLOOR_MIN_LANES = 5;
// |limit - (floor x RSS_RATIO + RSS_SLACK_MB)| tolerance: band / floor / limit are r3-rounded (<= 0.0005 each)
const RSS_FLOOR_TOL = 0.002;
// soakPatch anchors in bench/soak/main.mjs (each exactly once; buildSoakPatches enforces it; LIST prints the line)
const S_RSS_RESET = '                rssSampler.reset();\n';
const S_RSS_CLOSE = '                const closed = await closeBoundary({\n';

/**
 * The soakPatch of L-T-rss-floor (leak true) / L-P-rss-floor (leak false): two exactly-once edits of main.mjs
 * (the measured t0 edits, evidence/t0/patch-{leak,twin}.diff, with the MUSTFAIL marker). Throws a TypeError unless
 * leak is a boolean. Returns a fresh array of plain {file, find, replace} objects.
 */
export function rssFloorPatch(leak) {
    if (typeof leak !== 'boolean') throw new TypeError('rssFloorPatch: leak must be a boolean');
    const tag = '   // MUSTFAIL ' + (leak ? 'L-T-rss-floor' : 'L-P-rss-floor');
    return [
        { file: 'main.mjs', find: S_RSS_RESET, replace: S_RSS_RESET +
            "                if (L.name !== 'CAPACITY') {" + tag + '\n' +
            '                    globalThis.__rssFloorBallast = new WebAssembly.Memory({ initial: ' + RSS_FLOOR_BALLAST_PAGES + ' });' + tag + ' (x 64 KiB = 256 MiB)\n' +
            '                    new Uint8Array(globalThis.__rssFloorBallast.buffer).fill(0x5a);' + tag + '\n' +
            '                }' + tag + '\n' +
            (leak ? '                if (cycle >= ' + RSS_FLOOR_LEAK_FROM + ') (globalThis.__rssFloorLeak ||= []).push(Buffer.allocUnsafeSlow(' +
                RSS_FLOOR_LEAK_BYTES + ').fill(0x5a));' + tag + ' (96 MiB)\n' : '') },
        { file: 'main.mjs', find: S_RSS_CLOSE, replace: '                globalThis.__rssFloorBallast = null;' + tag + '\n' + S_RSS_CLOSE },
    ];
}

/**
 * Scratch-kernel tail (test/46 armAt2): rebind the module's createRegistry (a function declaration, a live
 * binding the adapter reads through the namespace) and run `action` on the 2nd registry the run opens, i.e.
 * inside world 0 of cycle 0 (the 1st registry is adapters/lite.mjs's caps.snapshot probe at import), after the
 * stream is open; main sees the signal at its next yield (world 63).
 */
const armAt2 = (action) => '\n;const __mfReg = createRegistry; let __mfN = 0;\n' +
    'createRegistry = function (config) { if (++__mfN === 2) { process.stderr.write("' + ARMED + '\\n"); ' + action + ' } return __mfReg(config); };\n';

// Anchors in bench/soak/controls/headpatched/Signal.js (line numbers as of controls.json sha fa2871f0; LIST
// mode prints the live line of every anchor).
// :782 createNode entry -- every node creation (the pool-growth sites :794/:797 fire once per 256 nodes of a
// fresh per-world registry, too rare to move the heap gate).
const A_CREATE_NODE = '    function createNode(value, flags) {\n        let node;\n';
// :1218 the recompute-end severTail (computed path, 20-space indent); :1120 is the effect-run end (16 spaces).
const A_SEVER = '                    severTail(node);\n                    node.flags &= ~FLAG_COMPUTING;\n';
// :621 the freeLink free-list push -- freeLink's push, NOT every release: the disposeNodeInner sub-walk :744
// recycles inline (b82 probe: 770 of 71917 GRAPH cycle-0 releases, 1.07%) (freeLink's callers :522 allocateLink
// sever, :646 severTailInner, :713 the disposeNodeInner dep-walk; only destroy() :1850 re-threads the pool, and the
// soak adapter never calls it); 8-space indent, the activeLinks decrement included.
const A_FREE_LINK = '        link.nextFree = freeLinkHead;\n        freeLinkHead = link;\n' +
    '        activeLinks = (activeLinks - 1) | 0;\n';
// :1975 the createRegistry return (the public api object main tracks as world.registry).
const A_RETURN = '    return {getOwner, runWithOwner, signal, computed, effect, signalBox, computedBox, dispose, batch, untrack, createRoot, onCleanup, stats, destroy, isTracking, hasObservers, observeObservers, forEachObserver, forEachSource, forEachOwned, ownerOf, nodeId, describe, onGraphMutation};\n';
// :1026 the flushEffects inner loop, the non-scheduler branch (28-space indent); the :1577 twin carries
// `node.gen === gen &&` and does not match.
const A_FLUSH_RUN = ' '.repeat(28) + 'if ((node.flags & FLAG_EFFECT) !== 0) executeEffect(node);\n';
// :607 the freeLink op-4 hook fire (unlink an edge; 8-space indent). b93 TASK 0 B0-9: exactly one occurrence in the
// headpatched kernel (the allocateLink op-3 twin :597 carries mutationHook(3, ...) and does not match). Headpatched only:
// the live freeLink fires op 4 through fireOp4 after the pool push (ARG-E1, F8), so T-hook-mirror stays on this frozen shape.
const A_HOOK_OP4 = '        if (mutationHook !== null) mutationHook(4, source.id, target.id);\n';

// T-LC anchors in the LIVE Signal.js (base tree; re-anchored b117 B3a on the A5a registration list, Signal.js
// 2f7974f3 lines :814 / :843 / :2742 / :2731 / :2751; .handoff/b117-evidence/b3a/: each full line occurs exactly
// once; patchAll throws otherwise).
// :814 fireConnect's per-registration onConnect read (12-space indent; `r.phase = 1` is set on the line above).
const A_LC_CONN = '            const f = r.onConnect;\n';
// collectDisconnect's (fireDisconnect's until 1.6.1) per-registration onDisconnect read (12-space indent; `r.phase = 0` above).
const A_LC_DISC = '            const f = r.onDisconnect;\n';
// :2742 the observeObservers off() first guard (12-space indent). The #40 gen stamp behind it (:2746) is redundant
// (dispose clears every registration, b114 F-a) and has no tooth: teeth.mjs UNREACHABLE 'lc-off-gen-stamp' (D-b117-1).
// The bare `node.gen !== g` occurs 5x and `node.gen === g` 4x in Signal.js: never anchor on either.
const A_LC_OFFLIVE = '            if (!reg.live) return;\n';
// :2731 observeObservers appends the new registration at the tail (8-space indent).
const A_LC_APPEND = '        if (e.tail !== null) e.tail.next = reg; else e.head = reg;\n';
// :2751 off()'s unlink of the registration's successor (12-space indent; reg.next is never cleared, A5a).
const A_LC_UNLINK = '            if (n !== null) n.prev = p; else le.tail = p;\n';
/**
 * T-LC-iter (D-b117-2, closed b118 B2; the row is in CONTROLS below): off() clears reg.next, so a fire walking through
 * the offed registration stops there. b117 B3a measured exit 0, 0 BREACH (the lane then never offed the registration a
 * walk stands on: an armed loff offed a SIBLING, whose predecessor is relinked past it). b118 B1 added the lifecycle
 * 'lself' cbarm (lanes/lifecycle.mjs: SELF = rA offs itself in its own callback, rB unarmed after it; NEXT = rA offs
 * rA+1), and only SELF reaches the patch (off-NEXT rewires the predecessor, p.next = n: equivalent under the patch).
 */
export const LC_ITER_PATCH = Object.freeze([A_LC_UNLINK,
    '            if (n !== null) n.prev = p; else le.tail = p; reg.next = null;   /* MUSTFAIL T-LC-iter: off clears reg.next */\n']);
// The tree LIFECYCLE lane, every scenario on (A5a: no DIV-D3 head on the tree, census b117 b0 0/200).
const LC_ENV = Object.freeze({ SOAK_LANES: 'LIFECYCLE' });
// T-cov-LIFECYCLE: no handle ever holds two live registrations (rule single-reg, lanes/lifecycle.mjs covOff).
const LC_COV_ENV = Object.freeze({ SOAK_LANES: 'LIFECYCLE', SOAK_MUSTFAIL: 'cov-off:lc-two-regs' });

// T-owner-* anchors in the LIVE Signal.js (base tree 91c507df (ARG-E1 B3 re-pin: the ARG-E1 F3 / F8 engine; was e26168ce (AUD-E2b B2), ca39e1f4 (AUD-E1 B2b), c8f6cd1e (b176 B2b), d235e505 (b165 G2), ea0b64d1), b136 LEDGER #51; first cut b127 B5 on ec6d7156,
// PLAN-R3-owner A5 (b)): each is the full line(s) of the single hunk `diff Signal.js
// .handoff/b125-evidence/r3/mut/tree-<id>/Signal.js`, and each replacement is that mutant's exact text, so every row's
// kernel is the b125 mutant's hunk on the live tree (sha256/8 on 91c507df, ARG-E1 B3: cascade eb96afe3, cleanup 1927fff4,
// fifo b4bdca14, outin 83de3ca4, this af45a80d; on e26168ce (AUD-E2b B2) 6c7772a8 / 0e2585b7 / 8be109e7 / 3d916358 / 6fce3e4d; on ca39e1f4 (AUD-E1 B2b) 5c1a999a / ec3a23c2 / e1c575de / 80cfef67 / 7a4a2072; on c8f6cd1e (b176 B2b) 09261436 / 1251206d / 37d57c5c / 6e8af001 / 5e34e129; on d235e505 (b165 G2) 3edf8998 / ea4190c6 / 2b3dd433 / e265c6f7 / 19fbc430; on ea0b64d1 (b137 B4) 7581ec39 / bb41a594 / 84054fab / 1f9942cf /
// 21a4e3ac; on ec6d7156 they were 158a58b3 / ce6677c3 / 195121be / 7ef2a2db /
// b8135782, .handoff/b127-evidence/b5/). Each anchor occurs exactly once (patchAll).
// 1.6.2 (dispose redesign, 4f6a61f2): disposeOwned's loop served a re-run and a disposal; that job is now split, so cascade has
// one mutant per half: cascadeLoop's pop loop (a re-run) and teardown's step down to a child (a disposal; its re-check after
// the dep walk goes too, or the walk would never end). runOwnCleanup's multi-cleanup loop was split the same way: fifo and
// this mutate it and runDyingCleanup's. Each half alone gives the row's specs (.handoff/redesign-tests/work/W2/owner.mjs).
const A_OW_CASCADE = '        while (node.gen === g && (child = node.firstOwned) !== null) {\n';
const A_OW_DESCEND = '                const c = n.firstOwned;\n                if (c !== null) {\n';
const A_OW_ADOPTED = '                if (n.firstOwned !== null) continue;   // adopted during the dep walk\n';
// :2577 onCleanup's first registration (12-space indent).
const A_OW_CLEANUP = '            if (existing === undefined) o.cleanupFn = fn;\n';
// runOwnCleanup's multi-cleanup FIFO loop, a re-run (12-space indent; the fifo and this rows share it), and runDyingCleanup's, a disposal.
const A_OW_LOOP = '            else for (let i = 0; i < cleanup.length; i++) { const fn = cleanup[i]; fn(); }\n';
const A_OW_DYING = '            else for (let i = 0; i < cleanup.length; i++) {\n                const fn = cleanup[i];\n                try { fn(); } catch (e) {\n';
// :1440-:1441 runCleanup's two-test dispatcher: kill the owned children, then the node's own cleanups (8-space indent).
const A_OW_OUTIN = '        if (node.firstOwned !== null) disposeOwned(node);\n        if (node.cleanupFn !== undefined) runOwnCleanup(node);\n';
// The tree OWNER lane, every scenario on (A1: LANE_KERNELS.OWNER = ['tree']).
const OW_ENV = Object.freeze({ SOAK_LANES: 'OWNER' });
// T-cov-OWNER / P-OWNER-HP: no dying owner ever holds two cleanups (lanes/owner.mjs covOff cleanup-fifo -> single-cleanup).
const OW_COV_ENV = Object.freeze({ SOAK_LANES: 'OWNER', SOAK_MUSTFAIL: 'cov-off:cleanup-fifo' });

// T-RC-* anchors in the LIVE Signal.js (base tree 91c507df (ARG-E1 B3 re-pin: the ARG-E1 F3 / F8 engine; was e26168ce (AUD-E2b B2), ca39e1f4 (AUD-E1 B2b), c8f6cd1e (b176 B2b), d235e505 (b165 G2), ea0b64d1), b136 LEDGER #51; first cut b130 B5 on ec6d7156, PLAN-R4
// TASK 7 + O9 / O11): each is the full line(s) of the single hunk `diff Signal.js
// .handoff/b129-evidence/r4a/mut/T-RC-<id>/Signal.js` (updgen: the b136 #51 hunk reverted), and each replacement is that
// mutant's exact text, so every row's kernel is that hunk on the live tree (sha256/8 on 91c507df, ARG-E1 B3: setgen
// 98f45391, readgen e44f6df1, dispgen 2c8e5c8f, updgen c8e1f9b7; on e26168ce (AUD-E2b B2) ba5ae86a / 06ae6a92 / 8fc1f049 / 69d760ea; on ca39e1f4 (AUD-E1 B2b) b99d49fe / 58a2b1df / 4a3ea651 / da1e55a7; on c8f6cd1e (b176 B2b) 305f2d4c / 532ca4dd / 1963ae43 / 582cf708; on d235e505 (b165 G2) 60a28b74 / 9168e740 / 0ca760a1 / 3bb2801c; on ea0b64d1 (b137 B4) fb1de503 / 5b4ef7e2 / b9a480da /
// ec6d7156, updgen then == `git show aa154b6:Signal.js`; on ec6d7156 the first three were 57f16bfc / 1fa4a0ca / 8603ef56). Each anchor occurs exactly once (patchAll).
// :2075-:2076 the callable read's read.set closure gen guard (O11: adapters/lite.mjs hands the lane the callable read).
const A_RC_SETGEN = '        read.set = (value) => {\n            if (node.gen !== birthGen) return;\n';
// :2019 sharedSignalPeek's stale-handle guard (O10: moves only a stale SIGNAL handle's peek).
const A_RC_READGEN = '        if (this[NODE_GEN] !== node.gen) return undefined;   // stale handle: slot recycled (ABA guard, matches read())\n';
// the registry dispose(api) gen guard inside `function dispose(api)` (O9). A stale handle returns here; when a teardown an overflow
// cut short is open (dyingHead set) it first calls disposeStale (rungc-split; 1.6.2 had the exception inline in this line).
const A_RC_DISPGEN = '        if (api[NODE_GEN] !== node.gen) { if (dyingHead !== null) disposeStale(node); return; }\n';
// :1998 sharedUpdate's stale-handle gen guard (b136 LEDGER #51; O9 via lanes/recycle.mjs rsupd: fn must not be called).
// T-RC-updgen swaps it for the HEAD aa154b6 line (b137 B0 FACTS 3a), so that row's kernel IS `git show HEAD:Signal.js`.
const A_RC_UPDGEN = '    function sharedUpdate(fn) { const node = this[NODE_PTR]; if (this[NODE_GEN] !== node.gen) return undefined; return this.set(fn(node.value)); }\n';
const P_RC_UPDGEN = '    function sharedUpdate(fn) { return this.set(fn(this[NODE_PTR].value)); }\n';
// The tree RECYCLE lane, every scenario on.
const RC_ENV = Object.freeze({ SOAK_LANES: 'RECYCLE' });
// T-cov-RECYCLE: rsdisp only names entries whose slot is dead (lanes/recycle.mjs covOff stale-dispose-recycled ->
// rule stale-dispose-dead).
const RC_COV_ENV = Object.freeze({ SOAK_LANES: 'RECYCLE', SOAK_MUSTFAIL: 'cov-off:stale-dispose-recycled' });

// T-SC-* anchors in the LIVE Signal.js (base tree 91c507df (ARG-E1 B3 re-pin: the ARG-E1 F3 / F8 engine; was e26168ce (AUD-E2b B2), ca39e1f4 (AUD-E1 B2b), c8f6cd1e (b176 B2b), d235e505 (b165 G2), ea0b64d1), b136 LEDGER #51; first cut b134 B5 on ec6d7156, PLAN-R4
// R4c TASKS 6 + 7): each is the full line of the single hunk .handoff/b131-evidence/r4c/mut/tree-<id>.diff (dropcall,
// wedge, thunkgen) or .handoff/b133-evidence/census/mut/syncrun.diff, and each replacement is that mutant's exact text,
// so every row's kernel is that hunk on the live tree (sha256/8 on 91c507df, test/45 SC_ROWS: dropcall 220a88c4, wedge
// 9e49c3eb, thunkgen b9dfcc8f, syncrun 2cf07dc8; on e26168ce 0e1493c0 / 2d7a3e7e / a1fe839a / c8e23f08; on ca39e1f4 6b9b8602 / 5884b66d / 719de089 / 799b8a1b; on c8f6cd1e 2f6e3c8f / 74bb56d4 / 99e9c201 / f7a32a8b; on d235e505 1ee40e29 / 29cd0216 / 8ab3d4a3 / 92ff4790; on ea0b64d1 92b060e3 / 63e4de65 / f5b90744 / 01569c06; on ec6d7156 they were 9cc16933 / dbb57692 / 304984f9 / 542fcf14,
// .handoff/b134-evidence/b5/kernels.txt). Each anchor occurs exactly once (patchAll).
// :1699 the flush loop's queued-effect delivery through the cached thunk (32-space indent; dropcall drops it).
const A_SC_DROPCALL = '                                scheduler(node.schedulerThunk);  // reuse cached thunk\n';
// :2381 the first-run thunk's gen + FLAG_EFFECT guard (20-space indent; wedge never runs, thunkgen drops the gen test).
const A_SC_THUNK = '                    if (node.gen === gen && (node.flags & 2 /* FLAG_EFFECT */) !== 0) executeEffect(node);\n';
// :2383 the first run handed to the scheduler (16-space indent; :1699 carries a comment, so this line is unique).
const A_SC_SYNCRUN = '                scheduler(node.schedulerThunk);\n';
// The tree SCHEDULER lane, every scenario on.
const SC_ENV = Object.freeze({ SOAK_LANES: 'SCHEDULER' });
// T-cov-SCHEDULER: no srec ever lets a pending thunk's slot be recycled (lanes/scheduler.mjs covOff thunk-recycled ->
// rule no-recycle).
const SC_COV_ENV = Object.freeze({ SOAK_LANES: 'SCHEDULER', SOAK_MUSTFAIL: 'cov-off:thunk-recycled' });

// The tree REGISTRY lane (b140 B2b, PLAN-R5 REGISTRY TASK 4 + D-b140-1), every scenario on: clean since DIV-F10 fixedIn
// 1.6.0 (C-RESET D-4: destroy() / reset() throw "graph not settled" in flight, the lane predicts that throw).
const REG_ENV = Object.freeze({ SOAK_LANES: 'REGISTRY' });
// P-REGISTRY-TRIGGERLESS / T-REG-destroyall: every rdestroy at 'top' (lanes/registry.mjs covOff destroy-in-flight ->
// rule in-flight), so the lane is clean but INCONCLUSIVE on its in-flight scenarios.
const REG_COV_ENV = Object.freeze({ SOAK_LANES: 'REGISTRY', SOAK_MUSTFAIL: 'cov-off:destroy-in-flight' });
// T-REG-* soakPatch anchors in bench/soak/lanes/registry.mjs (the b139 B1a mutant-T-REG-*.json edits verbatim).
// :106 the lane's in-flight destroy prediction (expectnone predicts EXPECT_NONE, d2Row() still validated).
const S_REG_EXPECT = 'export const REG_EXPECT = expectFromThrow(d2Row().expectedThrow);\n';
// :276-:277 opDestroy's model teardown (destroyall skips model.destroyAll()).
const S_REG_DESTROYALL = '    x.M.destroyAll();\n    st.destroyed++;\n';
// T-REG-F10 / T-RESET-* anchors in the LIVE Signal.js (base tree; b164 G0 kernels .handoff/b164-evidence/gates/kernels/<row>/,
// each anchor 1x; the replacements are the G0 hunks verbatim, so each built kernel is the G0 kernel on the same base).
// destroy()'s settled guard (T-REG-F10 drops it: an in-flight destroy runs, the predicted throw does not happen).
const A_REG_F10 = '        if (ns !== 0) throw new Error("[lite-signal] destroy: graph not settled (" + NOT_SETTLED_REASON[ns] + ")");\n';
// reset()'s rounds (T-RESET-noop: batch(resetRounds) never runs, disposeDepth still restored).
const A_RESET_ROUNDS = '        try { errs = batch(resetRounds); } catch (e) { fe = e; fthrew = true; } finally { disposeDepth--; }\n';
// reset()'s rethrow of one cleanup error by identity (T-RESET-wrap: a new Error with its message).
const A_RESET_ONE = '            if (errs.length === 1) throw errs[0];\n';
// reset()'s AggregateError of >= 2 cleanup errors (T-RESET-noagg: the first error alone).
const A_RESET_AGG = '            throw new AggregateError(errs, "reset: cleanups threw");\n';
// resetWalk's teardown of a root (T-RESET-nocleanup, D-b164-4 candidate A: the cleanup is cleared before teardown
// runs it, so the root's own cleanup never fires; 1.6.1: resetRounds' `const fc = n.cleanupFn;`).
const A_RESET_FC = '                        try { errs = teardown(n, errs); } catch (e) {   // overflow at the entry: the node is still live\n';
// teardown's op-2 emit, children included (T-RESET-silent-op2, D-b164-4 candidate A: silent while a dispose / reset is
// in progress; 1.6.1: disposeNode's).
const A_OP2 = '                    if (mutationHook !== null && (mute === null || ((tdBudget + 500000 - ((nodeSeq - tdSeq) | 0)) | 0) >= 0)) {\n';
// teardown's mark "op 2 announced", set before the call (T-RESET-twice-op2 drops it: every return of the walk to a node
// announces it again).
const A_OP2_ONCE = '                    n.revertEpoch = f | 1024;\n';
// notSettled()'s first and in-body reasons (T-RESET-reason, Q1 (a): the body check moves above isFlushing).
const A_NS_FLUSH = '        if (isFlushing) return 1;\n';
const A_NS_OBS = '        if (currentObserver !== null) return 3;\n';

// T-cap-* anchors in the LIVE Signal.js (base tree 91c507df (ARG-E1 B3 re-pin: the ARG-E1 F3 / F8 engine; was e26168ce (AUD-E2b B2), ca39e1f4 (AUD-E1 B2b), c8f6cd1e (b176 B2b), d235e505 (b165 G2), ea0b64d1); .handoff/b139-evidence/b1b/mkmut.mjs, each 1x).
// The node-pool cap test under onCapacityExceeded 'throw' (T-cap-node: >= -> >, one node past the cap).
const A_CAP_NODE = 'policy === "throw" && nodePool.length >= currentNodesCapacity';
// The link-pool cap test under 'throw' (T-cap-link: >= -> >).
const A_CAP_LINK = 'policy === "throw" && linkPool.length >= currentLinkCapacity';
// The 16x link ceiling under 'grow' (T-cap-ceiling: * 16 -> * 17).
const A_CAP_CEIL = 'const maxLinkLimit = currentLinkCapacity * 16;';
// T-cap-residue: teardown's return of a dying node's dep link to the pool. 1.6.1's disposeNode called freeLink for it, and the
// mutant was A_FREE_LINK; since 1.6.2 only a sever calls freeLink, and this lane does not see that one (measured: MISS).
const A_CAP_RESIDUE = '                    d.nextFree = freeLinkHead;\n                    freeLinkHead = d;\n                    activeLinks = (activeLinks - 1) | 0;\n';
// The tree CAPACITY lane (b140 B2b, PLAN-R5 CAPACITY TASK 5), every scenario on.
const CAP_ENV = Object.freeze({ SOAK_LANES: 'CAPACITY' });
// T-cov-CAPACITY: no ceil op is generated (lanes/capacity.mjs covOff link-ceiling-grow -> rule no-ceiling).
const CAP_COV_ENV = Object.freeze({ SOAK_LANES: 'CAPACITY', SOAK_MUSTFAIL: 'cov-off:link-ceiling-grow' });
// The tree BOX twin lane (R7 group C task 5; CURRENT C-7 / C-13 / C-40): lite vs lite-box, oracle OT once per world.
const BOX_ENV = Object.freeze({ SOAK_LANES: 'BOX' });
// T-BOX-untracked: the same lane, the twin adapter built {broken: 'box-untracked'} (main.mjs loadAdapter, by env).
const BOX_MF_ENV = Object.freeze({ SOAK_LANES: 'BOX', SOAK_MUSTFAIL: 'box-untracked' });
// P-LITEBOX-TREE (b158 B1, D-b156-1): every lane on the lite-box engine, the live tree (no SOAK_KERNEL, liveKernel()).
const LITEBOX_ENV = Object.freeze({ SOAK_ENGINE: 'lite-box' });
// The tree SNAPSHOT lane (R8 C2a, PLAN-R8 GROUP C task 4; R8-5 / R8-16 / R8-21): a plain lane (no sub-lane mix, R8-8),
// oracle OS once per restore event.
const SNAP_ENV = Object.freeze({ SOAK_LANES: 'SNAPSHOT' });
// T-SNAP-* anchors in the LIVE Signal.js registry restore() pass 1 (base tree 91c507df (ARG-E1 B3 re-pin: the ARG-E1 F3 / F8 engine; was e26168ce (AUD-E2b B2), ca39e1f4 (AUD-E1 B2b), c8f6cd1e (b176 B2b), d235e505 (b165 G2), ea0b64d1); the A0 measured kernels
// .handoff/r8-evidence/A0/kernels/M-OS-{roundtrip,refire,clean}/Signal.js, one hunk each, R8-16; each built kernel is
// byte-equal to its A0 copy: sha256/8 4323b623 / 67dbca42 / a00d4dfc, re-cut ARG-E1 B3; the e26168ce cut (AUD-E2b B2) a02a9be7 / caab50b1 / 76aa6ce6 is A0/kernels-e26168ce/; the ca39e1f4 cut (AUD-E1 B2b) 87d12698 / e66b7976 / 954f91c9 is A0/kernels-ca39e1f4/; the c8f6cd1e cut (b176 B2b) 794a18d2 / 265ac68b / 95f5c836 is A0/kernels-c8f6cd1e/; the d235e505 cut (b165 G2) 04434212 / 1a579cd0 / 417aedbf is A0/kernels-d235e505/; the ea0b64d1 cut 5900bf33 / bf6c52af /
// f3c08f86 is A0/kernels-ea0b64d1/). Each anchor occurs exactly
// once (the D-M comment tells the CLEAN branch apart from the dirty-seeded one; one restored effect handle site).
// A clean computed's recorded stamps (T-SNAP-clean: evalVersion 0; T-SNAP-roundtrip: the markEpoch copy dropped).
const A_SNAP_CLEAN_EV = '                    node.evalVersion = evs[i];   // D-M: the recorded stamps\n';
const A_SNAP_CLEAN_ME = A_SNAP_CLEAN_EV + '                    node.markEpoch = mes[i];\n';
// A restored effect's handle (T-SNAP-refire: its body runs inside restore(), once per restored effect).
const A_SNAP_EFFECT = '                handle = disposeFn;\n';

// T-mark anchors in the LIVE Signal.js markDownstream (base tree; each matches exactly once there -- the InEval twin
// has a different shape and is not patched). An engine edit at either anchor re-anchors T-mark in the same diff.
const A_TMARK_VISIT = '                const t = link.target;\n                if (t.markEpoch !== gv) {\n                    t.markEpoch = gv;\n                    const flags = t.flags;\n';
const P_TMARK_1 = Object.freeze([A_TMARK_VISIT, '                const t = link.target;\n' +
    '                const tmRe = t.markEpoch === gv; if (tmRe) t.markEpoch = (gv - 1) | 0;   // T-mark\n' +
    A_TMARK_VISIT.slice('                const t = link.target;\n'.length)]);
const A_TMARK_PUSH = '// Intrusive push: t.nextMark holds the prior head\n                        t.nextMark = markHead;\n                        markHead = t;\n';
const P_TMARK_2 = Object.freeze([A_TMARK_PUSH, '// Intrusive push: t.nextMark holds the prior head\n' +
    '                        if (!tmRe || t.nextMark === null) { t.nextMark = markHead; markHead = t; }\n']);

// amendment 13 (TASK 10 amended). headpatched is a PRE-fix controls.json kernel: DIV-F21 (fixedIn A2-F21) still
// explains there, because main / SoakReport classify with includeFixed = (controls.name !== null).
const KNOWN_INTERIM = Object.freeze(['DIV-F21', 'DIV-F22']);
// P-INTERIM-ERROR-clean (N17.2, N19.4): preb33 is a POST-F21 controls.json kernel (includeFixed true), so a DIV-F21
// label there is not in this list -> MISS (A3': zero DIV-F21 on preb33); only DIV-F5 / DIV-F6 / DIV-F22 (no FIX-R /
// FIX-T / A2 batch-error fix in preb33) may explain a BREACH. Only DIV-F22 is open; DIV-F5 (fixedIn A3-FIX-R, b109)
// and DIV-F6 (fixedIn A2-FIX-T, b103) are FIXED and still explain here because preb33 is a named control kernel
// (includeFixed true). Its base since b199 is preb33g2 (preb33 + one line, D-b199-2): the same ERROR picture.
const KNOWN_INTERIM_CLEAN = Object.freeze(['DIV-F5', 'DIV-F6', 'DIV-F22']);

function deepFreeze(o) {
    if (o !== null && typeof o === 'object' && !Object.isFrozen(o)) {
        Object.freeze(o);
        for (const k of Object.keys(o)) deepFreeze(o[k]);
    }
    return o;
}

/** A main-run control. */
function M(name, base, env, argv, expect, more) {
    return Object.assign({ name, run: 'main', base, env, argv, flags: GC_FLAGS.slice(), patches: [], arm: null, expect }, more || {});
}
/** A wrap control (S2): the real wrap.mjs, its flag trio, SOAK_WRAP the only env key, no argv / patch / arm. */
function W(name, base, env, expect) {
    return { name, run: 'wrap', base, env, argv: [], flags: WRAP_FLAGS.slice(), patches: [], arm: null, expect };
}
/** A config control: exit 2 with ONE `soak: CONFIG --` line, equal to `line` (or starting with it when more.prefix). */
function C(slug, env, line, more) {
    const { prefix, ...rest } = more || {};   // prefix: the line's tail is not spelled here, so match its start only
    return Object.assign({
        name: 'T-cfg-' + slug, run: 'cfg', base: 'headpatched', env, argv: [], flags: GC_FLAGS.slice(), patches: [], arm: null,
        kernel: 'scratch', repo: null,
        expect: { exit: 2, kind: 'nobreach', specs: [], lines: [], config: 'soak: CONFIG -- ' + line, configMatch: prefix === true ? 'prefix' : 'exact' },
    }, rest);
}

export const CONTROLS = deepFreeze([
    /* ---- long (^L-) ---- */
    // L-REV-152: the published 1.5.2 must FAIL on all four families (SPEC-B 9 table). BREACH line: main.mjs:191.
    M('L-REV-152', 'rev152', { SOAK_LANES: 'GRAPH,BATCH,ERROR,NEST', SOAK_CYCLES: CYC, SOAK_OPS: '20000' }, [], {
        exit: 1, kind: 'match', lines: [], specs: [
            'oracle=O1 lane=BATCH scen=revert-after-mid-read',   // F5
            'oracle=O6 lane=ERROR sig=escape-computed',          // F6
            'oracle=O7 lane=NEST sig=dead-registration-fire',    // F7 (O7a -> family O7, gates.mjs oracleFamily)
            'oracle=O6 lane=NEST scen=saved-cursor-hazard',      // F15 / F8
            // the unique teeth of O1c / O1e / O2 (orchestrator, B7 review round 1). Evidence: burst 9 run, 11 x 20k,
            // rev152 -- all 9 specs matched, heads (before detail=, scen/engine/replay omitted here):
            //   oracle=O1 lane=BATCH sig=computed-mismatch known=DIV-F5   (specs 1 and 5)
            //   oracle=O6 lane=ERROR sig=escape-computed known=DIV-F6
            //   oracle=O7 lane=NEST sig=dead-registration-fire known=DIV-F7
            //   oracle=O6 lane=NEST sig=escape-TypeError known=DIV-F15    (scen ...,saved-cursor-hazard,...)
            //   oracle=O1 lane=BATCH sig=effect-stale known=DIV-F5
            //   oracle=O2 lane=BATCH sig=glitch known=DIV-F5
            //   oracle=O4 lane=ERROR sig=effect-dead known=DIV-F6
            //   oracle=O6 lane=ERROR sig=expected-escape-missing known=DIV-F22
            // BreachLog keys on (family, lane, sig, known), so each sig is its own BREACH head (main.mjs:178-191).
            'oracle=O1 lane=BATCH sig=computed-mismatch',        // O1c
            'oracle=O1 lane=BATCH sig=effect-stale',             // O1e
            'oracle=O2 lane=BATCH sig=glitch',                   // O2
            // ERROR unique teeth (orchestrator, B7 review round 3). Evidence: burst 9 run, 11 x 20k, rev152 (heads
            // above); burst 9 review run, _dev-run 400 worlds: O4:effect-dead 359/400, O6:expected-escape-missing
            // 33/400. No known= token: the escape-missing line may carry DIV-F22 or a F6+F22 tag; either matches.
            'oracle=O4 lane=ERROR sig=effect-dead',
            'oracle=O6 lane=ERROR sig=expected-escape-missing',
        ],
    }),
    // L-REV-AUDIT: headpatched NEST (P7-P10 throw). The O5 link-count spec joins once calibration shows 3/3.
    M('L-REV-AUDIT', 'headpatched', { SOAK_LANES: 'NEST', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O6 lane=NEST scen=saved-cursor-hazard'],
    }),
    // L-WIE-preb33 (unit 0s B2, PLAN-0s-wie ADDENDUM 2 item 4): preb33 predates F-b33-1, so every WIE BREACH there is the
    // write-in-eval lost update, explained by the FIXED entry DIV-B33 (includeFixed: preb33 is a controls.json kernel).
    // 'explained' with specs [] would not pair lane:WIE (test/45 reads expect.specs), so the O1e head is spelled out.
    // Burst 68 smoke (3 x 20000, before DIV-B33 existed): heads O1e effect-stale, O2 glitch, O1c computed-mismatch, all
    // known=none (.handoff/b68-evidence/b2b/preb33-wie-smoke.err). The 11 x 100000 full run on preb33 (preb33-wie-full.err /
    // .jsonl, same dir) adds an O4 effect-dead head, known=none then (replay WIE:4:0x88c7b46b, "(ran 0 times this op)"); DIV-B33
    // was widened with O4 (maintainer ruling b68). L-REV-152 keeps its explicit 4-lane list (1.5.2).
    M('L-WIE-preb33', 'preb33', { SOAK_LANES: 'WIE', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'explained', lines: [], specs: ['oracle=O1 lane=WIE sig=effect-stale'], known: ['DIV-B33'],
    }),
    // L-WIE-rev152 (b75, PLAN-0s-e TASK 4): the published 1.5.2 (rev152) predates F-b33-1 too, so it is the second WIE
    // control (a second engine build behind lane:WIE, teeth.mjs CHECKS). Evidence: b69 qa, 11 x 100000 rev152 WIE
    // (.handoff/b69-evidence/qa/logs/r152-full.err): 4 BREACH heads -- O1e effect-stale, O2 glitch, O1c
    // computed-mismatch and O4 effect-dead (replay WIE:4:0x88c7b46b) -- every one known=DIV-B33 (includeFixed: rev152
    // is a controls.json kernel). Same shape as L-WIE-preb33: 'explained' by DIV-B33, the O1e head spelled out so
    // lane:WIE pairs.
    M('L-WIE-rev152', 'rev152', { SOAK_LANES: 'WIE', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'explained', lines: [], specs: ['oracle=O1 lane=WIE sig=effect-stale'], known: ['DIV-B33'],
    }),
    // L-REV-HOOK (b93 S3 R1c, PLAN-0s-s3-r1 TASK 9): the published 1.5.2 (rev152) unsubscribes onGraphMutation listeners
    // LIFO only (F9), so a non-LIFO off resurrects a dead listener: O8 ghost-listener, explained by DIV-F9 (fixedIn null,
    // fixBy A5). MEASURED b93 R1b (11 x 100000, default seed): exit 1, head `oracle=O8 lane=HOOK sig=ghost-listener
    // known=none ... replay=HOOK:0:0x43e8fd92 detail=L5 received op5 after off at step 96 (expected L1)` (known=none
    // before DIV-F9 had its matcher); the tree shows the same head. 'explained' with the O8 head spelled out so lane:HOOK
    // pairs (test/45 reads expect.specs).
    M('L-REV-HOOK', 'rev152', { SOAK_LANES: 'HOOK', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'explained', lines: [], specs: ['oracle=O8 lane=HOOK sig=ghost-listener'], known: ['DIV-F9'],
    }),
    // L-LC-preb33 (b112 B5, PLAN-R2-lifecycle CONTROLS + A2): preb33 predates #40 (the off() gen stamp) and keeps the
    // D3 single-registration overwrite, so its LIFECYCLE lane is red on both, every head explained. MEASURED b112 B5
    // (11 x 100000, default seed, .handoff/b112-evidence/B5/raw/preb33-full.err): exit 1, 5 BREACH heads --
    // O7 stale-off known=DIV-F7 (replay LIFECYCLE:0:0xba99e6ce), O7 stale-off / missed-disconnect / missed-connect
    // known=DIV-D3-independent-registrations, O7 dead-registration-fire known=DIV-F7 (O7a prints its family O7,
    // gates.mjs oracleFamily). 'explained' with the stale-off and dead-registration-fire heads spelled out so
    // lane:LIFECYCLE / sig:O7:stale-off / sig:O7a:dead-registration-fire pair (test/45 reads expect.specs).
    M('L-LC-preb33', 'preb33', { SOAK_LANES: 'LIFECYCLE', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'explained', lines: [],
        specs: ['oracle=O7 lane=LIFECYCLE sig=stale-off', 'oracle=O7 lane=LIFECYCLE sig=dead-registration-fire'],
        known: ['DIV-D3-independent-registrations', 'DIV-F7'],
    }),
    // L-P-INTERIM (amendment 13): the interim pass control on GRAPH,BATCH -- exit 0, no BREACH, 22 clean boundaries.
    M('L-P-INTERIM', 'headpatched', { SOAK_LANES: 'GRAPH,BATCH', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { boundaries: 2 * MIN_ACTIVE_CYCLES, reason: 'end', verdict: 'PASS' },
    }),
    // L-P-INTERIM-ERROR (amendment 13): headpatched ERROR fails ONLY on the tolerated divergences F21 / F22.
    M('L-P-INTERIM-ERROR', 'headpatched', { SOAK_LANES: 'ERROR', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'explained', lines: [], specs: [], known: KNOWN_INTERIM,
    }),
    // L-T-leak: every createNode pushes a 128-slot array to a global -> the heap drift gate (main.mjs:316 line).
    M('L-T-leak', 'headpatched', { SOAK_LANES: 'GRAPH', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'match', lines: [], specs: ['gate=heap lane=GRAPH'],
    }, { patches: [[A_CREATE_NODE, A_CREATE_NODE + '        (globalThis.__soakLeak ||= []).push(new Array(128));   // MUSTFAIL L-T-leak\n']] }),
    // L-T-graveyard (B-B3b, burst 82): freeLink never puts a released link back on the free list; the link goes to a
    // global graveyard instead (its fields already nulled, activeLinks still decremented, so stats() and the O5
    // link-count oracle stay consistent: only memory shows it) -> the heap drift gate (main.mjs summarize gate BREACH
    // line). A pool leak, not L-T-leak's foreign arrays: the retained objects are the engine's own ReactiveLinks, and
    // the free list refills only from fresh pool chunks and the disposeNodeInner sub-walk (~1% of releases). Size
    // (b82 link-probe, a deterministic count, no timing): 71147 / 70768 links released through freeLink in GRAPH
    // cycles 0 / 1 (213 worlds each, ~333 per world, max 4395), 90.2 B retained per link -> g ~ 6.1 MB per cycle,
    // ~67 MB by cycle 10 (L-T-retain's 1.5 GB heap-limit trap is far off). Heap gate
    // (nominal, R ~ 10 MB residentMB): early = cycle 3 ~ R + 4g ~ 34 MB, limit ~ 40 MB, late = cycle 8 ~ R + 9g ~ 65 MB
    // = 1.6 x the limit. MEASURED (b82, 1 run, p2-grave): early 33.981, late 64.837 vs limit 39.379 = 1.65 x, rss
    // PASS (late 615.047 < limit 1273.73), 82 s wall. No every-Nth bound needed.
    M('L-T-graveyard', 'headpatched', { SOAK_LANES: 'GRAPH', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'match', lines: [], specs: ['gate=heap lane=GRAPH'],
    }, { patches: [[A_FREE_LINK,
        '        (globalThis.__soakGrave ||= []).push(link);   // MUSTFAIL L-T-graveyard\n' +
        '        activeLinks = (activeLinks - 1) | 0;\n']] }),
    // L-T-rss (B-B3a, burst 81; LATE START B-B3b, burst 82): the kernel counts its registries in a global, and every
    // registry past RSS_LEAK_AFTER retains an RSS_LEAK_BYTES off-heap Buffer (allocUnsafeSlow, filled so its pages
    // are resident) in a global array -> the rss drift gate (main.mjs summarize gate BREACH line). Design and nominal
    // maths and the measured size: the RSS_LEAK_* constants above. Off-heap bytes count in
    // arrayBuffers, so the heap gate (residentMB) trips too: accepted, the spec pins the rss line (PLAN-0s-bb3 RISK).
    M('L-T-rss', 'headpatched', { SOAK_LANES: 'GRAPH', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'match', lines: [], specs: ['gate=rss lane=GRAPH'],
    }, { patches: [[A_RETURN,
        '    if ((globalThis.__soakRssN = (globalThis.__soakRssN | 0) + 1) > ' + RSS_LEAK_AFTER +
        ') {   // MUSTFAIL L-T-rss\n' +
        '        (globalThis.__soakRss ||= []).push(Buffer.allocUnsafeSlow(' + RSS_LEAK_BYTES +
        ').fill(0x5a));\n    }\n' +
        A_RETURN]] }),
    // L-T-rss-floor (teeth (4) of LEDGER #92, Q-RSS-1 (a)): the ballast soakPatch plus a 96 MiB-per-lane-cycle leak from
    // cycle 6; CAPACITY (no ballast) has band << Q, so its limit is the FLOORED one, and the leak still FAILs it:
    // expect.extra.rssFloor makes the run prove that (rssFloorProblems: floor > band, limit = floor x 1.75 + 16), so a
    // floor that never engages is a MISS. Sizing and the measured run: the RSS_FLOOR_* constants above. Every lane
    // trips rss (and heap: arrayBuffers) too -- accepted, the spec pins CAPACITY's rss line.
    M('L-T-rss-floor', 'tree', RSS_FLOOR_ENV, [], {
        exit: 1, kind: 'match', lines: [], specs: ['gate=rss lane=CAPACITY'],
        extra: { boundaries: 5 * MIN_ACTIVE_CYCLES, reason: 'end', verdict: 'FAIL', rssFloor: 'CAPACITY' },
    }, { soakPatch: rssFloorPatch(true) }),
    // L-P-rss-floor: its pass twin (the ballast alone, no leak) -- exit 0, zero BREACH, 55 clean boundaries, and the
    // floor engaged on CAPACITY (rssFloor): the floored limit does not false-fail a clean lane. Measured: twin, above.
    M('L-P-rss-floor', 'tree', RSS_FLOOR_ENV, [], {
        exit: 0, kind: 'nobreach', lines: [], specs: [],
        extra: { boundaries: 5 * MIN_ACTIVE_CYCLES, reason: 'end', verdict: 'PASS', rssFloor: 'CAPACITY' },
    }, { soakPatch: rssFloorPatch(false) }),
    // L-T-retain: every registry api is pushed to a global -> tracker.size() never drains (main.mjs:316 line).
    // Sized 11 x OPS_MIN: at 11 x DEFAULT_OPS the retained registries (~500 MB per GRAPH cycle) hit the V8 heap
    // limit at cycle 7 (burst 10 probe: residentMB=3534.27 after cycle 6, then "FATAL ERROR: Ineffective
    // mark-compacts near heap limit Allocation failed - JavaScript heap out of memory", SIGABRT, no END). The
    // gate needs only RETAIN_BAD_BOUNDARIES (2) bad post-warm-up boundaries; every boundary here is bad.
    // Burst 10 run at this size: END FAIL exit=1, retention badBoundaries=10 (trackerSize 3..33), and the heap
    // gate trips TOO (late 73.28 MB > limit 43.454 MB) -- accepted: the spec pins the retention line.
    M('L-T-retain', 'headpatched', { SOAK_LANES: 'GRAPH', SOAK_CYCLES: CYC, SOAK_OPS: String(OPS_MIN) }, [], {
        exit: 1, kind: 'match', lines: [], specs: ['gate=retention lane=GRAPH'],
    }, { patches: [[A_RETURN, A_RETURN.replace('    return {', '    const __soakApi = {') +
        '    (globalThis.__soakRegs ||= []).push(__soakApi);   // MUSTFAIL L-T-retain\n    return __soakApi;\n']] }),
    // L-I1 / L-I2: the kernel raises SIGINT / SIGTERM at its own process mid-cycle-0 -> INCONCLUSIVE, reason signal.
    // Lines: gates.mjs:381 (interrupted), main.mjs:340 (NOTE), the stream summary reason (main.mjs:466).
    M('L-I1', 'headpatched', { SOAK_LANES: 'GRAPH', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 3, kind: 'nobreach', specs: ['INCONCLUSIVE run interrupted before its end'],
        lines: ['soak: INCONCLUSIVE -- run interrupted before its end', 'soak: NOTE -- SIGINT received; closing the current lane-cycle, then the summary', ARMED],
        extra: { reason: 'signal', verdict: 'INCONCLUSIVE' },
    }, { arm: armAt2('process.kill(process.pid, "SIGINT");') }),
    M('L-I2', 'headpatched', { SOAK_LANES: 'GRAPH', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 3, kind: 'nobreach', specs: ['INCONCLUSIVE run interrupted before its end'],
        lines: ['soak: INCONCLUSIVE -- run interrupted before its end', 'soak: NOTE -- SIGTERM received; closing the current lane-cycle, then the summary', ARMED],
        extra: { reason: 'signal', verdict: 'INCONCLUSIVE' },
    }, { arm: armAt2('process.kill(process.pid, "SIGTERM");') }),
    // L-NW-hp-zero (A-B3b, burst 84; SPEC-S2-groupA DELTA 2 (a)): the NEARWRAP tooth, end to end. headpatched +
    // SOAK_NEARWRAP=zero:8 (nearwrap.mjs derive() presets the census counters 8 steps below their zero crossing),
    // GRAPH x CYC at SOAK_OPS 20000 (maintainer ruling, b84). headpatched bumps globalVersion without a 0-skip (its
    // Signal.js :1328 / :1435), so the 8th write sets gV = 0 and the GRAPH oracles fire: 4 known=none heads, O1
    // computed-mismatch, O1 effect-stale, O2 glitch, O4 effect-dead (b83 D-B8 rerun, .handoff/b83-evidence/db8, 7 s;
    // b84 0b(i) 2/2 runs). The same kernel with the F29 0-skip at both sites
    // (`globalVersion = ((globalVersion + 1) | 0) || 1;`) ran 0 GRAPH BREACH, exit 0, 2/2 (b84 0b(i),
    // .handoff/b84-evidence/B1/0b): the heads are F29. So this control kills "the kernel ignores SOAK_NEARWRAP" and
    // "derive() skips the gV rewrite" (gV never reaches 0: no BREACH, exit 0). The spec is not keyed on known= / sig=,
    // so a DIV-F29 registry entry leaves it green. SoakReport refuses the stream (`NOT A RELEASE SOAK -- nearwrap:
    // zero:8`, exit 1, verdict consistent: judgeMain accepts any one NOT A RELEASE SOAK line; test/46:356 pins the
    // nearwrap reason); extra.boundaries holds every cycle boundary at trackerSize 0 / weakAlive 0. ~7 s.
    M('L-NW-hp-zero', 'headpatched', { SOAK_LANES: 'GRAPH', SOAK_CYCLES: CYC, SOAK_OPS: '20000', SOAK_NEARWRAP: 'zero:8' }, [], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O1 lane=GRAPH'],
        extra: { boundaries: MIN_ACTIVE_CYCLES, reason: 'end', verdict: 'FAIL' },
    }),
    // L-REV-AUDIT-W5 (S2, SPEC-S2-groupA DELTA 2 (c), MD4): headpatched W5 must breach evalCount past 2^31 (F16:
    // burst 25 full size, `soak: BREACH gate=wrap check=W5 counter=evalCount bop=32.00 detail=class=set->computed->effect
    // pre=0.00 (post and post-pre >= 8)`). W5 exits 1 on every kernel (W5[gen] / W5[nodeSeq] create+dispose), so the
    // exit code has no teeth: the evalCount spec at bop>=15 does. Its absence on tree / rev152 is the one-shot base-
    // swap must-fail of DELTA 2 (MD5; burst 27 record), not a control. ~250 s.
    W('L-REV-AUDIT-W5', 'headpatched', { SOAK_WRAP: 'W5' }, {
        exit: 1, kind: 'match', lines: [], specs: ['gate=wrap check=W5 counter=evalCount bop>=15'], extra: { verdict: 'FAIL' },
    }),
    // L-WRAP-TREE (S2): the tree kernel breaches W1 / W3 / W4 in ONE spawn (burst 25 full size, every detail in
    // .handoff/archive/HISTORY-b7-b97.md (~:7702) "Proposed A-B3a control specs"): W1 band-observed / band-unobserved, W3 stale handle after
    // 2^32 - 1 recycles, W4 nodeId out of [1, 2^31-1]. Matched by head only: the details flip when A4 / A7 land (then
    // this control is re-specced). W2 still runs here (SOAK_WRAP keeps it) and names no BREACH spec: A3 FIX-R (74ea021,
    // Signal.js 0f75866f) closes W2 on the tree except the KNOWN k*2^30 alias (LEDGER #47) -- live W2 PASS, b109
    // triage .handoff/b109-evidence/wrap/W2-live.txt (PLAN-A3-soak ADDENDUM A6, option (a)). b119 B5 (A6 follow-up):
    // expect.extra.pass ['W2'] asserts that PASS -- wrapJudge needs >= 1 W2 wrap record, every one status PASS, and no
    // BREACH line naming check=W2, else a MISS (wrap.mjs exits 1 on W1 / W3 / W4 either way, so the exit cannot). ~2 min.
    W('L-WRAP-TREE', 'tree', { SOAK_WRAP: 'W1,W2,W3,W4' }, {
        exit: 1, kind: 'match', lines: [], specs: [
            'gate=wrap check=W1 counter=globalVersion',
            'gate=wrap check=W3 counter=gen',
            'gate=wrap check=W4 counter=nodeSeq',
        ],
        extra: { pass: ['W2'] },
    }),
    // L-WRAP-W2-PREFIXR (b109 B1b, PLAN-A3-soak ADDENDUM A6 option (a)): W2's tooth, moved off the tree. prefixr is the
    // frozen pre-FIX-R kernel (25784e5 = 74ea021^, Signal.js 0628127b, controls.json): its batchEpoch wraps after
    // 2^32 - 2 noop batches and the effect keeps the pre-wrap value -- `soak: BREACH gate=wrap check=W2
    // counter=batchEpoch detail=batchEpoch cycle: c()=70 effect saw 70 after 4294967294 noop batches (expected 50 /
    // 50)` (b109 triage .handoff/b109-evidence/wrap/W2-0628127b.txt, exit 1; the live tree reads W2 PASS, exit 0).
    // So the spec has teeth: on the tree it is a MISS (no line matches). checkW2 (wrap.mjs) unchanged. ~10 s.
    W('L-WRAP-W2-PREFIXR', 'prefixr', { SOAK_WRAP: 'W2' }, {
        exit: 1, kind: 'match', lines: [], specs: ['gate=wrap check=W2 counter=batchEpoch'], extra: { verdict: 'FAIL' },
    }),

    /* ---- short (^(?!L-)) ---- */
    // P-INTERIM-ERROR-clean (amendment 5, A2-F21; re-pointed N17.2, burst 52): L-P-INTERIM-ERROR's run on the
    // preb33g2 control (D-b199-2, b199), NO patches. preb33g2 = preb33 + ONE line, the tree's AUD-F G2 flushEffects
    // catch-arm QUEUED clear (controls.json recipe), frozen as its own controls.json kernel so that teeth k's kernel
    // flush loop == tree equality holds AND the run keeps a controls.json identity: includeFixed needs one (a scratch
    // patch on preb33 had none, so the FIXED DIV-F5 / DIV-F6 read known=none: b199 r1 MISS, .handoff/audf/g2/b2a/; with
    // that sha named, its BREACH heads and known tags equal preb33's). The history below was measured on preb33; the
    // one line leaves that ERROR picture unchanged (b199 r1). preb33 is post-F21 (carries the A2-F21 qskip2 hunk) and pre-F-b33-1 (exec
    // creationAbort false: a write-cycle creation does not abort). preb33 is a controls.json kernel (includeFixed
    // true): an F21 world there would read known=DIV-F21, which KNOWN_INTERIM_CLEAN does not list -> MISS (A3' zero
    // DIV-F21 on preb33). MEASURED burst 52 (.handoff/b52-evidence/b2-mustfail-pinterim*.txt): MISS -- zero DIV-F21,
    // but preb33 ERROR shows the burst-39 tree picture: DIV-F5 x4 / DIV-F6 x2 / DIV-F22 x1 and three known=none
    // recovery-after-throw lines (2 heads). After the burst 53 triage (PLAN-F-b33-1 N19) those heads are DIV-F6 (the
    // COMPUTED pre-walk throw + equality cutoff; DIV-F6 widened), so the expected set is { exit 1, 'explained',
    // DIV-F5 / DIV-F6 / DIV-F22 }. RE-MEASURED burst 53: the widening unmasked 2 more known=none heads (main.mjs
    // prints one BREACH line per (family, lane, sig, known) and keeps FAIL_CAP = 16 records per cycle, so b52's first
    // known=none lines hid them; c-pinterim.txt MISS). Same bug via the CACHED-rethrow path, which the
    // throw-dep-computed-prewalk tagger misses (t2-SUMMARY.md, N19.6; moot on the tree since FIX-T, b103: a pre-walk
    // never rethrows a cached error, so no world reaches that path): DIV-F6's standalone shapes dropped that
    // clause and classify them; OK in .handoff/b53-evidence/c2-pinterim.txt. preb33 is frozen
    // without FIX-T (and FIX-R / the A2 batch-error fix), so its F5 / F6 / F22 lines never clear (DIV-F6, fixed in
    // A2-FIX-T since b103, still explains them here: includeFixed is true on a named control kernel): this control stays
    // 'explained' at exit 1 permanently; a clean (exit 0, 'nobreach') control needs a FIX-T kernel. F21 teeth: test/58.
    M('P-INTERIM-ERROR-clean', 'preb33g2', { SOAK_LANES: 'ERROR', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 1, kind: 'explained', lines: [], specs: [], known: KNOWN_INTERIM_CLEAN,
    }),
    // P-NEST-TRIGGERLESS: NEST without its trigger must not false-fail. Line: gates.mjs:384 (scenario). RE-MEASURED b71
    // (.handoff/b71-evidence/b2/t7a-*.log): under b70 D6 V1 its taint-skip line is gone (headpatched NEST cov-off O1c
    // 0.083-0.092, max oracle O1e 0.147-0.162 over 17 seeds, all <= TAINT_SKIP_MAX 0.35; the old 0.43-0.44 was ~80%
    // blanket in-flight frame taint), so it is the coverage gate's case only (PLAN-0s-d6 ADDENDUM 1 item 2).
    M('P-NEST-TRIGGERLESS', 'headpatched', { SOAK_LANES: 'NEST', SOAK_MUSTFAIL: 'cov-off:saved-cursor-hazard' }, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: ['soak: INCONCLUSIVE -- scenario lane=NEST missing=saved-cursor-hazard'],
        specs: ['INCONCLUSIVE scenario lane=NEST missing=saved-cursor-hazard'],
    }),
    // P-NEST-TAINT-HALF (b71; PLAN-0s-d6 ADDENDUM 1 item 2, THE taint-skip must-fail; test/67 runs the same patch on
    // live AND headpatched): a data: preload makes Model.prototype.tainted answer true for every odd node index, so
    // ~half of every skipping oracle's checks are skipped and the taint-skip gate (gates.mjs:386) must trip. The
    // preload imports the SAME model.mjs URL main.mjs imports, so the patch lands on the live class. Tree base:
    // full-length clean NEST worlds (exit 3, no BREACH).
    M('P-NEST-TAINT-HALF', 'tree', { SOAK_LANES: 'NEST' }, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: [],
        specs: ['INCONCLUSIVE taint-skip lane=NEST oracle=O1c', 'INCONCLUSIVE taint-skip lane=NEST oracle=O1e'],
    }, { flags: GC_FLAGS.concat(['--import', HALF_PRELOAD]) }),
    // P-HOOK-HP (b93 S3 R1c): the HOOK pass control on headpatched (FIX-H: off works in any order; TASK 0 b93: delivery
    // goes to the top live listener). MEASURED b93 R1b (11 x 100000, default seed): exit 0, END verdict=PASS. Also holds
    // A4's heap / retention silence (kind nobreach: zero BREACH lines, gate=heap / gate=retention included).
    M('P-HOOK-HP', 'headpatched', { SOAK_LANES: 'HOOK', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { boundaries: MIN_ACTIVE_CYCLES, reason: 'end', verdict: 'PASS' },
    }),
    // P-HOOK-TREE (b117 B3b, PLAN-A5b task 4 + Q2): the HOOK pass control on the tree, P-HOOK-HP's shape. A5b gave
    // onGraphMutation a live-entry stack (an off in any order removes only its own listener; DIV-F9 fixedIn A5b), so
    // the full tree HOOK lane -- non-LIFO offs included -- is clean: exit 0, END verdict=PASS, zero BREACH lines.
    M('P-HOOK-TREE', 'tree', { SOAK_LANES: 'HOOK', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { boundaries: MIN_ACTIVE_CYCLES, reason: 'end', verdict: 'PASS' },
    }),
    // P-HOOK-TREE-COVOFF (b93 S3 R1c): the tree HOOK lane with every off kept LIFO (cov-off:hook-non-lifo-off) must not
    // false-fail: the F9 ghost needs a non-LIFO off, so the run is clean but INCONCLUSIVE on the missing scenario.
    // MEASURED b93 R1b (--smoke): exit 3, 0 BREACH, missing=hook-non-lifo-off.
    M('P-HOOK-TREE-COVOFF', 'tree', { SOAK_LANES: 'HOOK', SOAK_MUSTFAIL: 'cov-off:hook-non-lifo-off' }, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: ['soak: INCONCLUSIVE -- scenario lane=HOOK missing=hook-non-lifo-off'],
        specs: ['INCONCLUSIVE scenario lane=HOOK missing=hook-non-lifo-off'],
    }),
    // T-A5b (b117 B3b, PLAN-A5b task 4 + Q1 (a); SPEC-B :520): A5b's fix-minus-one control. prea5 (767f808, pre-A5)
    // unsubscribes onGraphMutation listeners LIFO only (F9), so a non-LIFO off resurrects a dead listener: O8
    // ghost-listener, explained by the FIXED entry DIV-F9 (fixedIn A5b; includeFixed: prea5 is a controls.json kernel).
    // HOOK ONLY on purpose: exec.mjs:86 gives a named control creationAbort false, so a write-cycle world would predict
    // its CycleError at the cyc:1 set -- false on a post-b33 kernel like prea5. The HOOK lane emits no cyc op (the only
    // cyc:1 emitter is lanes/error.mjs:96) and no write cycle (GRAPH writers carry no inc: model.mjs writeEdge).
    // B2 census (lite-s3, test/75's HOOK_SEED, .handoff/b117-evidence/b2/): HOOK on prea5 fails 19/30; smoke: 150/214 worlds, every one O8 ghost-listener; the tree 0/30.
    M('T-A5b', 'prea5', { SOAK_LANES: 'HOOK' }, ['--smoke'], {
        exit: 1, kind: 'explained', lines: [], specs: ['oracle=O8 lane=HOOK sig=ghost-listener'], known: ['DIV-F9'],
    }),
    // P-LC-tree (b117 B3a, PLAN-A5a task 5): the LIFECYCLE pass control on the tree. A5a made every registration
    // independent (DIV-D3 fixedIn A5a), so the full lane -- two registrations per target included -- is clean.
    // Also the revert of every T-LC-* row (the same env and argv, patches []).
    M('P-LC-tree', 'tree', LC_ENV, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { verdict: 'SMOKE' },
    }),
    // T-cov-LIFECYCLE (b112 B5 P-LC-TRIGGERLESS, renamed b117 B3a per PLAN-A5a OQ4 (A)): the tree LIFECYCLE lane with
    // no target ever holding two live registrations (cov-off:lc-two-regs) is clean but INCONCLUSIVE on two scenario
    // lines -- lc-two-regs and lc-off-sibling (a sibling off needs a second registration).
    M('T-cov-LIFECYCLE', 'tree', LC_COV_ENV, ['--smoke'], {
        exit: 3, kind: 'nobreach',
        lines: ['soak: INCONCLUSIVE -- scenario lane=LIFECYCLE missing=lc-two-regs', 'soak: INCONCLUSIVE -- scenario lane=LIFECYCLE missing=lc-off-sibling'],
        specs: ['INCONCLUSIVE scenario lane=LIFECYCLE missing=lc-two-regs'],
    }),
    // T-cov-*: the coverage gate (gates.mjs:384), each at the smoke shape. BATCH's cov-off switch compares DECODED
    // values with Object.is (lanes/batch.mjs put, the test scenarios.mjs:236 counts a revert by), so it leaves 0
    // revert-after-mid-read hits per smoke run (burst 13; the code compare it replaced leaked 18 through the
    // VALUE_POOL aliases 0 / -1 and 1 / -3, which forced the 11 x OPS_MIN shape this control ran at until then).
    // ERROR on headpatched also carries the tolerated F21 / F22 (F21 through includeFixed: any named control kernel)
    // BREACHes (FAIL outranks INCONCLUSIVE, gates.mjs verdict), so T-cov-ERROR is 'explained' at exit 1 and still
    // needs its scenario line (amendment 13 deviation from the SPEC 9 row "exit 3, no BREACH").
    M('T-cov-BATCH', 'headpatched', { SOAK_LANES: 'BATCH', SOAK_MUSTFAIL: 'cov-off:revert-after-mid-read' }, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: [], specs: ['INCONCLUSIVE scenario lane=BATCH missing=revert-after-mid-read'],
    }),
    M('T-cov-GRAPH', 'headpatched', { SOAK_LANES: 'GRAPH', SOAK_MUSTFAIL: 'cov-off:dep-set-flip' }, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: [], specs: ['INCONCLUSIVE scenario lane=GRAPH missing=dep-set-flip'],
    }),
    // lines: the knock-on aggregate line (O-b177-1, as T-cov-LIFECYCLE): scenarios.mjs:648 counts aggregate only at g.thrown.length >= 2
    M('T-cov-ERROR', 'headpatched', { SOAK_LANES: 'ERROR', SOAK_MUSTFAIL: 'cov-off:throw-dep-effect-prewalk' }, ['--smoke'], {
        exit: 1, kind: 'explained', known: KNOWN_INTERIM, lines: ['soak: INCONCLUSIVE -- scenario lane=ERROR missing=aggregate'],
        specs: ['INCONCLUSIVE scenario lane=ERROR missing=throw-dep-effect-prewalk'],
    }),
    // T-floor-BATCH: 11 x OPS_MIN performs BATCH OB 8295 < CHECK_FLOOR 10000 (config.mjs B6 note) -> gates.mjs:385.
    M('T-floor-BATCH', 'headpatched', { SOAK_LANES: 'BATCH', SOAK_CYCLES: CYC, SOAK_OPS: String(OPS_MIN) }, [], {
        exit: 3, kind: 'nobreach', lines: [], specs: ['INCONCLUSIVE checks lane=BATCH oracle=OB'],
    }),
    // T-sever: the recompute-end severTail is a no-op -> stale dep links -> O5 link-count (main.mjs:191 line).
    // The spec cannot tell the two severTail sites apart (removing the effect-run-end call at :1120 also reads
    // O5 link-count on GRAPH): ONLY the exactly-once anchor (20-space indent + FLAG_COMPUTING clear) pins :1218.
    M('T-sever', 'headpatched', { SOAK_LANES: 'GRAPH' }, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O5 lane=GRAPH sig=link-count'],
    }, { patches: [[A_SEVER, '                    /* MUSTFAIL T-sever: severTail(node) removed */\n                    node.flags &= ~FLAG_COMPUTING;\n']] }),
    // T-flushdrop (b89, PLAN-0s-bb6 ADDENDUM 1): flushEffects drops every 64th flushed effect (clears FLAG_QUEUED,
    // executeEffect's job :1070, so the drop is one-off, not a :980 wedge) -> a sink effect misses a delivery -> O4
    // effect-dead. The sentinel-delivery witness torture-soak carried (MANIFEST RETIRED block); this shape is new.
    // b89 0b (.handoff/b89-evidence/flushdrop/, quiet-lock, load 2.1-2.4): --smoke 2/2 exit 1, identical heads O4
    // effect-dead (scen=dep-set-flip replay=GRAPH:0:0xe8c9e280) + O1 effect-stale (replay=GRAPH:0:0x8b2a6a48), END
    // verdict=FAIL, wall 1.6-2 s each, trackerSize 0 every boundary; 0c patches [] -> exit 0, 0 BREACH, END verdict=SMOKE
    // (MISS). No O5 spec.
    M('T-flushdrop', 'headpatched', { SOAK_LANES: 'GRAPH' }, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O4 lane=GRAPH sig=effect-dead', 'oracle=O1 lane=GRAPH sig=effect-stale'],
    }, { patches: [[A_FLUSH_RUN,
        ' '.repeat(28) + 'if ((node.flags & FLAG_EFFECT) !== 0) {   // MUSTFAIL T-flushdrop: every 64th flushed effect skipped\n' +
        ' '.repeat(32) + 'if ((globalThis.__soakFlushDrop = ((globalThis.__soakFlushDrop | 0) + 1) & 63) === 0) node.flags &= ~FLAG_QUEUED;\n' +
        ' '.repeat(32) + 'else executeEffect(node);\n' +
        ' '.repeat(28) + '}\n']] }),
    // T-mark (burst 87, PLAN-0s-bb4c ADDENDUM 1-4): markDownstream's markEpoch dedupe turned off on a copy of the live
    // tree (P1 re-opens an already-stamped target; P2 guards the intrusive push so a node still on the mark stack is
    // never re-pushed, which would drop the stack's tail -> missed marks, an O1 BREACH). Same answers, every walked edge
    // stamped: shape[GRAPH] markDedupe reads 1.000 on every smoke cycle vs head 0.888 / 0.880 / 0.918 (b87 0b), so the
    // NOTE spec (every cycle >= MARK_DEDUPE_NOTE) is red on the unpatched tree. Performance-only: exit 0, no BREACH.
    M('T-mark', 'tree', { SOAK_LANES: 'GRAPH' }, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: ['NOTE shape[GRAPH] markDedupe>=' + MARK_DEDUPE_NOTE], extra: { verdict: 'SMOKE' },
    }, { patches: [P_TMARK_1, P_TMARK_2] }),
    // T-hook-mirror (b93 S3 R1c, PLAN-0s-s3-r1 TASK 9): freeLink never fires the op-4 (unlink) hook, so the lane's
    // listener-fed mirror keeps every severed edge and O8 mirror-links trips at rest (mirror edges != stats() links).
    // Anchor A_HOOK_OP4 (exactly once, B0-9). Engine answers are untouched: no other oracle should fire.
    M('T-hook-mirror', 'headpatched', { SOAK_LANES: 'HOOK' }, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O8 lane=HOOK sig=mirror-links known=none'],
    }, { patches: [[A_HOOK_OP4, '        /* MUSTFAIL T-hook-mirror: mutationHook(4, ...) removed */\n']] }),
    // T-LC-* (b112 B5, PLAN-R2-lifecycle CONTROLS; re-anchored b117 B3a on the A5a registration list + merge / iter):
    // one-line mutants of the live tree's lifecycle fire / register / off paths, each at P-LC-tree's shape (the full
    // LIFECYCLE lane: the tree is clean, so every BREACH is the mutant's, known=none). MEASURED b117 B3a (--smoke,
    // .handoff/b117-evidence/b3a/): every row exit 1; a row whose mutant also trips a second O7 sig spells that head out
    // too (kind 'explained' cannot hold it: a known=none BREACH is never explained). RE-MEASURED b118 B2 after the
    // lifecycle 'lself' arm moved the RNG stream (MUSTFAIL_HEADS=1 + full BREACH lists, .handoff/b118-evidence/b2/):
    // every row exit 1, the same sig set except dupconn / dupdisc (+ dead-registration-fire, below).
    // dupconn: each registration's onConnect fires twice -> spurious-connect (replay LIFECYCLE:0:0xba99e6ce); b118: then
    // dead-registration-fire (0x6d88817d, `onConnect fired for registration r3 on #40: registration off`) -- an 'lself'
    // SELF rA offs itself in its first onConnect call, so the duplicate call fires a dead registration (the before lane
    // be19cb57 heads spurious-connect alone).
    M('T-LC-dupconn', 'tree', LC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O7 lane=LIFECYCLE sig=spurious-connect known=none', 'oracle=O7 lane=LIFECYCLE sig=dead-registration-fire known=none'],
    }, { patches: [[A_LC_CONN, '            const f0 = r.onConnect, f = f0 === undefined ? undefined : () => { f0(); f0(); };   /* MUSTFAIL T-LC-dupconn: onConnect fired twice */\n']] }),
    // dupdisc: each registration's onDisconnect fires twice -> spurious-disconnect (LIFECYCLE:0:0xba99e6ce); b118: then
    // dead-registration-fire (0xd86394e5, `onDisconnect fired for registration r3 on #70`), the dupconn mechanism on
    // the disconnect side (the before lane heads spurious-disconnect alone).
    M('T-LC-dupdisc', 'tree', LC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O7 lane=LIFECYCLE sig=spurious-disconnect known=none', 'oracle=O7 lane=LIFECYCLE sig=dead-registration-fire known=none'],
    }, { patches: [[A_LC_DISC, '            const f0 = r.onDisconnect, f = f0 === undefined ? undefined : () => { f0(); f0(); };   /* MUSTFAIL T-LC-dupdisc: onDisconnect fired twice */\n']] }),
    // dropconn: onConnect never called, the phase still moves to 1 -> missed-connect (LIFECYCLE:0:0xba99e6ce), then
    // spurious-disconnect (0x72611240) and stale-off (0xddabec5f) on the never-connected registrations.
    M('T-LC-dropconn', 'tree', LC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O7 lane=LIFECYCLE sig=missed-connect known=none', 'oracle=O7 lane=LIFECYCLE sig=spurious-disconnect known=none', 'oracle=O7 lane=LIFECYCLE sig=stale-off known=none'],
    }, { patches: [[A_LC_CONN, '            const f = undefined;   /* MUSTFAIL T-LC-dropconn: onConnect never called */\n']] }),
    // dropdisc: onDisconnect never called, the phase still moves to 0 -> missed-disconnect (LIFECYCLE:0:0xba99e6ce),
    // then stale-off (0x22a5e86e) and spurious-connect on reconnect (0x1386da9a).
    M('T-LC-dropdisc', 'tree', LC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O7 lane=LIFECYCLE sig=missed-disconnect known=none', 'oracle=O7 lane=LIFECYCLE sig=stale-off known=none', 'oracle=O7 lane=LIFECYCLE sig=spurious-connect known=none'],
    }, { patches: [[A_LC_DISC, '            const f = undefined;   /* MUSTFAIL T-LC-dropdisc: onDisconnect never called */\n']] }),
    // offlive (b117 B3a r2, D-b117-1; was T-LC-offgen, whose gen-stamp mutant is EQUIVALENT on 2f7974f3: exit 0,
    // 0 BREACH): off() without its `!reg.live` first guard. A repeated off() of a registration on a live target
    // unlinks it again; once the target's entry is gone `le` is undefined -> one head, O6 escape-TypeError (replay
    // LIFECYCLE:0:0xba99e6ce, detail `close(): TypeError: Cannot set properties of undefined (setting 'head')`).
    M('T-LC-offlive', 'tree', LC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O6 lane=LIFECYCLE sig=escape-TypeError known=none'],
    }, { patches: [[A_LC_OFFLIVE, '            /* MUSTFAIL T-LC-offlive: the !reg.live first guard removed */\n']] }),
    // merge: a later registration on a held target reuses e.head (its callbacks overwrite the first registration's;
    // the new reg is never linked) -- the pre-A5a single-entry overwrite, rebuilt on the list.
    // MEASURED b117 B3a: missed-connect co-registered (LIFECYCLE:0:0xfbf44357, `r0 on #12 ... (co-registered r2)`), stale-off
    // (the FIRST head, 0xba99e6ce), dead-registration-fire (O7a, family O7; 0xb4077c78), missed-disconnect co-registered
    // (0x570255ea). RE-MEASURED b118 B2 (the stream moved, the same four sigs): missed-connect co-registered is the FIRST
    // head (0xba99e6ce, `r5 on #51 ... (co-registered r6)`), then stale-off (0xf7fe40f7), missed-disconnect co-registered
    // (0x1f30b1c5), dead-registration-fire (0xd4fbd5d4).
    M('T-LC-merge', 'tree', LC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O7 lane=LIFECYCLE sig=missed-connect known=none', 'oracle=O7 lane=LIFECYCLE sig=stale-off known=none', 'oracle=O7 lane=LIFECYCLE sig=dead-registration-fire known=none', 'oracle=O7 lane=LIFECYCLE sig=missed-disconnect known=none'],
    }, { patches: [[A_LC_APPEND, '        if (e.tail !== null) { e.head.onConnect = onConnect; e.head.onDisconnect = onDisconnect; reg.live = false; } else e.head = reg;   /* MUSTFAIL T-LC-merge: register reuses e.head */\n']] }),
    // iter (b118 B2, D-b117-2): off() clears reg.next (LC_ITER_PATCH above), reached by the lifecycle 'lself' SELF arm.
    // MEASURED b118 B2 (MUSTFAIL_HEADS=1, .handoff/b118-evidence/b2/): exit 1, one BREACH, stale-off (replay
    // LIFECYCLE:0:0xba99e6ce, `r6 on #51: disconnected at rest, sinks 1 after off of r5 on #51 (sibling)`): the walk
    // stops at the self-offed r5, so its successor r6 misses the connect. The planned missed-* head was wrong: offLc
    // stamps the sibling's off before the walk reaches it, so the O7 rest rule reads stale-off first.
    // With the before lane (be19cb57, no 'lself') the row MISSes: exit 0, 0 BREACH (teeth-on-old, b118 B2).
    M('T-LC-iter', 'tree', LC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O7 lane=LIFECYCLE sig=stale-off known=none'],
    }, { patches: [LC_ITER_PATCH] }),
    // P-OWNER-TREE (b127 B5, PLAN-R3-owner A1 + A5 (b)): the OWNER pass control on the tree (D-b124-1: LANE_KERNELS.OWNER
    // = ['tree']), P-LC-tree's shape: the full lane, exit 0, zero BREACH lines, END verdict=SMOKE. Also the revert of
    // every T-owner-* row (the same env and argv, patches []). MEASURED: .handoff/b127-evidence/b5/heads-{1,2,3}.txt.
    M('P-OWNER-TREE', 'tree', OW_ENV, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { verdict: 'SMOKE' },
    }),
    // T-cov-OWNER (b127 B5, A5 (b)): the tree OWNER lane with every dying owner holding one cleanup at most
    // (cov-off:cleanup-fifo -> rule single-cleanup) is clean but INCONCLUSIVE on its scenario, P-HOOK-TREE-COVOFF's shape.
    M('T-cov-OWNER', 'tree', OW_COV_ENV, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: ['soak: INCONCLUSIVE -- scenario lane=OWNER missing=cleanup-fifo'],
        specs: ['INCONCLUSIVE scenario lane=OWNER missing=cleanup-fifo'],
    }),
    // P-OWNER-HP (b127 B5, A1 / D-b124-1: a cov-off control, not a pass control): headpatched under the same cov-off.
    // headpatched calls a multi-cleanup with this = the cleanup array (DIV-48), so its full lane reads OW callback-this;
    // with every owner at one cleanup the run must stay clean (0 BREACH) and INCONCLUSIVE on the one scenario.
    M('P-OWNER-HP', 'headpatched', OW_COV_ENV, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: ['soak: INCONCLUSIVE -- scenario lane=OWNER missing=cleanup-fifo'],
        specs: ['INCONCLUSIVE scenario lane=OWNER missing=cleanup-fifo'],
    }),
    // T-owner-* (b127 B5, PLAN-R3-owner A5 (a) + (b)): the five b125 R3 one-hunk mutants of the tree's owner paths, each
    // at P-OWNER-TREE's shape (the tree lane is clean, so every BREACH is the mutant's, known=none). A spec matches ANY
    // stderr BREACH line (judgeMain presence, not the first head). b126 B2b census, 50 worlds per mutant
    // (.handoff/b126-evidence/b2b/mut-tree-<id>.txt), ALL-fails counts quoted per row; the measured heads of THESE rows
    // (MUSTFAIL_HEADS=1, 3 runs): .handoff/b127-evidence/b5/heads-{1,2,3}.txt.
    // cascade: neither a re-run nor a disposal pops a child (`false &&`), so owned nodes outlive their owner: O5 node-count /
    // link-count / kind-count 50 / 50 each (atRest's checkCounts shares fails[] with a mid-op fail, A5 (a)); O2 glitch
    // and O1e effect-stale 38 / 50, O4 effect-dead 4 / 50 are not specs.
    M('T-owner-cascade', 'tree', OW_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O5 lane=OWNER sig=node-count known=none', 'oracle=O5 lane=OWNER sig=link-count known=none', 'oracle=O5 lane=OWNER sig=kind-count known=none'],
    }, { patches: [[A_OW_CASCADE, '        while (false && node.gen === g && (child = node.firstOwned) !== null) {\n'],
        [A_OW_DESCEND, '                const c = n.firstOwned;\n                if (false && c !== null) {\n'],
        [A_OW_ADOPTED, '                /* MUT cascade: no second look at the children */\n']] }),
    // cleanup: onCleanup drops the first registration, so no cleanup ever fires and the lane's sentinel write is lost:
    // O4 effect-dead 50 / 50 (O1e 0 / 50).
    M('T-owner-cleanup', 'tree', OW_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O4 lane=OWNER sig=effect-dead known=none'],
    }, { patches: [[A_OW_CLEANUP, '            if (existing === undefined) { /* MUT cleanup: assignment dropped */ }\n']] }),
    // fifo: an owner's cleanups run last-first: OW cleanup-order (non-FIFO within an owner) 50 / 50.
    M('T-owner-fifo', 'tree', OW_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=OW lane=OWNER sig=cleanup-order known=none'],
    }, { patches: [[A_OW_LOOP, '            else for (let i = cleanup.length - 1; i >= 0; i--) { const fn = cleanup[i]; fn(); }\n'],
        [A_OW_DYING, '            else for (let i = cleanup.length - 1; i >= 0; i--) {\n                const fn = cleanup[i];\n                try { fn(); } catch (e) {\n']] }),
    // outin: runCleanup fires the node's own cleanups before it kills the children: OW cleanup-order (its ancestor
    // fired first) 50 / 50.
    M('T-owner-outin', 'tree', OW_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=OW lane=OWNER sig=cleanup-order known=none'],
    }, { patches: [[A_OW_OUTIN, '        if (node.cleanupFn !== undefined) runOwnCleanup(node);\n        if (node.firstOwned !== null) disposeOwned(node);\n']] }),
    // this: a multi-cleanup called as `cleanup[i]()` gets this = the cleanup array (the controls' DIV-48 shape, which
    // never explains on the tree): OW callback-this 50 / 50.
    M('T-owner-this', 'tree', OW_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=OW lane=OWNER sig=callback-this known=none'],
    }, { patches: [[A_OW_LOOP, '            else for (let i = 0; i < cleanup.length; i++) cleanup[i]();\n'],
        [A_OW_DYING, '            else for (let i = 0; i < cleanup.length; i++) {\n                const fn = cleanup[i];\n                try { cleanup[i](); } catch (e) {\n']] }),
    // P-RC-TREE (b130 B5, PLAN-R4 TASK 7): the RECYCLE pass control on the tree, P-OWNER-TREE's shape: the full lane,
    // exit 0, zero BREACH lines, END verdict=SMOKE. Also the revert of every T-RC-* row (the same env and argv,
    // patches []). MEASURED: .handoff/b130-evidence/b5/heads-{1,2,3}.txt.
    M('P-RC-TREE', 'tree', RC_ENV, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { verdict: 'SMOKE' },
    }),
    // T-cov-RECYCLE (b130 B5): the tree RECYCLE lane with rsdisp naming dead slots only (cov-off:stale-dispose-recycled
    // -> rule stale-dispose-dead) is clean but INCONCLUSIVE on its scenario, T-cov-OWNER's shape.
    M('T-cov-RECYCLE', 'tree', RC_COV_ENV, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: ['soak: INCONCLUSIVE -- scenario lane=RECYCLE missing=stale-dispose-recycled'],
        specs: ['INCONCLUSIVE scenario lane=RECYCLE missing=stale-dispose-recycled'],
    }),
    // T-RC-* (b130 B5, PLAN-R4 MUTANTS + TASK 7): the three b129 R4a one-hunk mutants of the tree's generation guards,
    // each at P-RC-TREE's shape (the tree lane is clean, so every BREACH is the mutant's, known=none). A spec matches ANY
    // stderr BREACH line (judgeMain presence, not the first head). b130 B2b census, 200 worlds per mutant
    // (.handoff/b130-evidence/census/fix1/mut-<id>.txt): O9 stale-write / stale-read / stale-dispose present 200 / 200 in
    // its own row. Measured heads of THESE rows (MUSTFAIL_HEADS=1, 3 runs): .handoff/b130-evidence/b5/heads-{1,2,3}.txt.
    // b137 heads on ea0b64d1 (Signal.js sha256/8): .handoff/b137-evidence/b4/rows-live.txt
    // setgen: a stale signal handle's set lands on the recycled resident: O9 stale-write.
    M('T-RC-setgen', 'tree', RC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O9 lane=RECYCLE sig=stale-write known=none'],
    }, { patches: [[A_RC_SETGEN, '        read.set = (value) => {\n            const birthGen = node.gen; /* MUT: also blinds the re-checks after equals (#80 L-21) */\n']] }),
    // readgen: a stale signal handle's peek reads the recycled resident: O9 stale-read.
    M('T-RC-readgen', 'tree', RC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O9 lane=RECYCLE sig=stale-read known=none'],
    }, { patches: [[A_RC_READGEN, '']] }),
    // dispgen: r.dispose(h) on a stale handle disposes the recycled resident: O9 stale-dispose (O5 by presence, not a spec).
    M('T-RC-dispgen', 'tree', RC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O9 lane=RECYCLE sig=stale-dispose known=none'],
    }, { patches: [[A_RC_DISPGEN, '']] }),
    // updgen (b137 B4, PLAN-b137 TASK 7 / A4; D-b136-1, D-b136-2: no new sig, no new scenario): the HEAD sharedUpdate
    // (no gen guard) calls a stale signal handle's update fn with the recycled resident's value: O9 stale-write via
    // rsupd (`fn called 1 time(s)`; b137 B1 census on ec6d7156: 200 / 200 worlds).
    M('T-RC-updgen', 'tree', RC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O9 lane=RECYCLE sig=stale-write known=none'],
    }, { patches: [[A_RC_UPDGEN, P_RC_UPDGEN]] }),
    // P-SC-TREE (b134 B5, PLAN-R4 R4c TASK 7): the SCHEDULER pass control on the tree, P-RC-TREE's shape: the full lane,
    // exit 0, zero BREACH lines, END verdict=SMOKE. Also the revert of every T-SC-* row incl. syncrun (the same env and
    // argv, patches []). MEASURED: .handoff/b134-evidence/b5/heads-{1,2,3}.txt.
    M('P-SC-TREE', 'tree', SC_ENV, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { verdict: 'SMOKE' },
    }),
    // P-SC-HP (b134 B5): the same full lane on headpatched (LANE_KERNELS.SCHEDULER holds it) is clean too: exit 0.
    M('P-SC-HP', 'headpatched', SC_ENV, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { verdict: 'SMOKE' },
    }),
    // T-cov-SCHEDULER (b134 B5): the tree SCHEDULER lane with no pending thunk's slot ever recycled
    // (cov-off:thunk-recycled -> rule no-recycle) is clean but INCONCLUSIVE on its scenario, T-cov-RECYCLE's shape.
    M('T-cov-SCHEDULER', 'tree', SC_COV_ENV, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: ['soak: INCONCLUSIVE -- scenario lane=SCHEDULER missing=thunk-recycled'],
        specs: ['INCONCLUSIVE scenario lane=SCHEDULER missing=thunk-recycled'],
    }),
    // T-SC-* (b134 B5, PLAN-R4 R4c TASKS 6 + 7): the b131 R4c / b133 D6 one-hunk mutants of the tree's scheduler path,
    // each at P-SC-TREE's shape (the tree lane is clean, so every BREACH is the mutant's, known=none). A spec matches ANY
    // stderr BREACH line (judgeMain presence, not the first head). b133 census: .handoff/b133-evidence/census/mut-<id>.txt.
    // Measured heads of THESE rows (MUSTFAIL_HEADS=1, 3 runs): .handoff/b134-evidence/b5/heads-{1,2,3}.txt.
    // dropcall: a queued scheduled effect is never handed to its scheduler: O4 effect-dead.
    M('T-SC-dropcall', 'tree', SC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O4 lane=SCHEDULER sig=effect-dead known=none'],
    }, { patches: [[A_SC_DROPCALL, '                                /* MUT dropcall */\n']] }),
    // wedge: the first-run thunk never runs its effect: O4 effect-dead.
    M('T-SC-wedge', 'tree', SC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O4 lane=SCHEDULER sig=effect-dead known=none'],
    }, { patches: [[A_SC_THUNK, '                    if (false && node.gen === gen && (node.flags & 2 /* FLAG_EFFECT */) !== 0) executeEffect(node);\n']] }),
    // thunkgen: a stale first-run thunk (no gen test) runs the slot's recycled resident: O9 stale-thunk (FIFO / HOLD
    // worlds only; LIFO delivers the successor's thunk first, O17).
    M('T-SC-thunkgen', 'tree', SC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O9 lane=SCHEDULER sig=stale-thunk known=none'],
    }, { patches: [[A_SC_THUNK, '                    if ((node.flags & 2 /* FLAG_EFFECT */) !== 0) executeEffect(node);\n']] }),
    // syncrun: the first run executes synchronously instead of through the scheduler: O9 stale-thunk.
    M('T-SC-syncrun', 'tree', SC_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O9 lane=SCHEDULER sig=stale-thunk known=none'],
    }, { patches: [[A_SC_SYNCRUN, '                /* MUT syncrun */ executeEffect(node);\n']] }),
    // ---- REGISTRY (b140 B2b, PLAN-R5 REGISTRY TASK 4 + A-R3 / A-R4; D-b140-1 for the soakPatch rows) ----
    // P-REGISTRY-TRIGGERLESS: the tree REGISTRY lane with every rdestroy / rreset at 'top' (cov-off:destroy-in-flight ->
    // rule in-flight) must not false-fail: clean, INCONCLUSIVE on exactly eight ids: destroy-in-flight plus the three
    // in-flight destroy <at> scenarios (batch / body / computed; b140 r1 fix: the batch line was unpinned) and the four
    // reset-in-* twins (C-RESET soak S3a / S3b). It is the revert of T-REG-destroyall (the same env and argv, no
    // soakPatch). MEASURED: .handoff/b164-evidence/gates/rows/P-REGISTRY-TRIGGERLESS/ (exit 3, 0 BREACH, these 8 lines).
    M('P-REGISTRY-TRIGGERLESS', 'tree', REG_COV_ENV, ['--smoke'], {
        exit: 3, kind: 'nobreach', specs: ['INCONCLUSIVE scenario lane=REGISTRY missing=destroy-in-flight'],
        lines: ['destroy-in-flight', 'destroy-in-batch', 'destroy-in-body', 'destroy-in-computed',
            'reset-in-flight', 'reset-in-batch', 'reset-in-body', 'reset-in-computed'].map((s) => 'soak: INCONCLUSIVE -- scenario lane=REGISTRY missing=' + s),
    }),
    // L-REGISTRY (b165 GT; was L-REGISTRY-F10 while DIV-F10 was open): the full tree REGISTRY lane at the control budget
    // is clean since DIV-F10 fixedIn 1.6.0: exit 0, END verdict=PASS, zero BREACH lines (P-HOOK-TREE's shape). MEASURED
    // b164 G0 (.handoff/b164-evidence/gates/rows/L-REGISTRY/: 11 x 100000, exit 0, records 13, reason end).
    M('L-REGISTRY', 'tree', { SOAK_LANES: 'REGISTRY', SOAK_CYCLES: CYC, SOAK_OPS: String(DEFAULT_OPS) }, [], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { boundaries: MIN_ACTIVE_CYCLES, reason: 'end', verdict: 'PASS' },
    }),
    // P-REG-TREE (b165 GT, PLAN-C-RESET-GATES Q2 (a)): the REGISTRY pass control on the tree, P-CAP-TREE's shape (exit 0,
    // zero BREACH, END verdict=SMOKE); the revert of T-REG-expectnone, T-REG-F10 and every T-RESET-* row (the same env and
    // argv, patches [] and no soakPatch). MEASURED b164 G0 (rows/P-REG-TREE/: exit 0, SMOKE, records 5).
    M('P-REG-TREE', 'tree', REG_ENV, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { verdict: 'SMOKE' },
    }),
    // T-REG-expectnone (soakPatch, lanes/registry.mjs): the lane predicts EXPECT_NONE for an in-flight destroy, so the
    // engine's settled-guard throw is no longer predicted: an unexplained O6 escape-Error (known=none). Its revert is
    // P-REG-TREE.
    M('T-REG-expectnone', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O6 lane=REGISTRY sig=escape-Error known=none'],
    }, { soakPatch: [{ file: 'lanes/registry.mjs', find: S_REG_EXPECT,
        replace: 'export const REG_EXPECT = Object.freeze([]); d2Row(); expectFromThrow(null);   // MUTANT T-REG-expectnone: EXPECT_NONE for in-flight destroys\n' }] }),
    // T-REG-destroyall (soakPatch, lanes/registry.mjs): opDestroy skips model.destroyAll(), so the model keeps the
    // destroyed registry's nodes: O5 node-count at rest (known=none). Its revert is P-REGISTRY-TRIGGERLESS.
    M('T-REG-destroyall', 'tree', REG_COV_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O5 lane=REGISTRY sig=node-count known=none'],
    }, { soakPatch: [{ file: 'lanes/registry.mjs', find: S_REG_DESTROYALL,
        replace: '    st.destroyed++;   // MUTANT T-REG-destroyall: model.destroyAll() skipped\n' }] }),
    // T-REG-F10 / T-RESET-* (b165 GT, PLAN-C-RESET-GATES TASK 2; D-b164-4; SHORT battery): tree kernel mutants under
    // REG_ENV --smoke, P-REG-TREE their revert. KNOWN rows pin the FULL drain: specs = every BREACH head the b164 G0
    // probe measured (.handoff/b164-evidence/gates/rows/<row>/, all known=none, exit 1), in drain order.
    // F10: destroy() without its settled guard -- the in-flight destroy runs (DIV-F10's shape, a regression on the tree).
    M('T-REG-F10', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: [
            'oracle=O6 lane=REGISTRY sig=expected-escape-missing known=none',
            'oracle=O5 lane=REGISTRY sig=kind-count known=none',
            'oracle=O5 lane=REGISTRY sig=node-count known=none',
            'oracle=O5 lane=REGISTRY sig=link-count known=none',
            'oracle=O1 lane=REGISTRY sig=computed-mismatch known=none',
            'oracle=O4 lane=REGISTRY sig=effect-dead known=none',
            'oracle=O6 lane=REGISTRY sig=escape-TypeError known=none',
        ],
    }, { patches: [[A_REG_F10, '']] }),
    // noop: reset() never runs its rounds -- nothing is torn down, no cleanup fires, no op 2.
    M('T-RESET-noop', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: [
            'oracle=O6 lane=REGISTRY sig=expected-escape-missing known=none',
            'oracle=O5 lane=REGISTRY sig=kind-count known=none',
            'oracle=O5 lane=REGISTRY sig=node-count known=none',
            'oracle=O5 lane=REGISTRY sig=link-count known=none',
            'oracle=O8 lane=REGISTRY sig=mirror-links known=none',
            'oracle=OW lane=REGISTRY sig=reset-cleanup known=none',
        ],
    }, { patches: [[A_RESET_ROUNDS, '        disposeDepth--;   // MUTANT T-RESET-noop\n']] }),
    // nocleanup: a root's own cleanup is cleared before it runs -- OW "cleanup log [Q] != [Q,P]".
    M('T-RESET-nocleanup', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=OW lane=REGISTRY sig=reset-cleanup known=none'],
    }, { patches: [[A_RESET_FC, '                        n.cleanupFn = undefined;   // MUTANT T-RESET-nocleanup-A\n' + A_RESET_FC]] }),
    // silent-op2: teardown emits no op 2 under a dispose / reset -- O8 "op-2 count 0 != s0.activeNodes 13".
    M('T-RESET-silent-op2', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O8 lane=REGISTRY sig=mirror-links known=none'],
    }, { patches: [[A_OP2, A_OP2.replace('mutationHook !== null', 'mutationHook !== null && disposeDepth === 0').replace('\n', '   // MUTANT T-RESET-silent-op2-A\n')]] }),
    // twice-op2 (1.6.2, ruling R-1): a node with a child or a cleanup is announced again at every return of the walk -- O8
    // "op-2 count". The 1.6.0 rule (s0.activeNodes + 2t) allowed extra events at t > 0.
    M('T-RESET-twice-op2', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O8 lane=REGISTRY sig=mirror-links known=none'],
    }, { patches: [[A_OP2_ONCE, '                    n.revertEpoch = f;   // MUTANT T-RESET-twice-op2\n']] }),
    // wrap: one cleanup error is rethrown wrapped, not by identity -- O6 escape-Error + OW "want T_Q (identity)".
    M('T-RESET-wrap', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: [
            'oracle=O6 lane=REGISTRY sig=escape-Error known=none',
            'oracle=O6 lane=REGISTRY sig=expected-escape-missing known=none',
            'oracle=OW lane=REGISTRY sig=reset-cleanup known=none',
        ],
    }, { patches: [[A_RESET_ONE, '            if (errs.length === 1) throw new Error(errs[0].message);   // MUTANT T-RESET-wrap\n']] }),
    // noagg: >= 2 cleanup errors throw the first alone -- OW "want AggregateError, got T_R".
    M('T-RESET-noagg', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: [
            'oracle=O6 lane=REGISTRY sig=expected-escape-missing known=none',
            'oracle=OW lane=REGISTRY sig=reset-cleanup known=none',
        ],
    }, { patches: [[A_RESET_AGG, '            throw errs[0];   // MUTANT T-RESET-noagg\n']] }),
    // reason (Q1 (a)): the body check runs first, so an in-flight reset from a flush reports "a computed / effect body is
    // running" -- an unpredicted O6 escape-Error + expected-escape-missing.
    M('T-RESET-reason', 'tree', REG_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: [
            'oracle=O6 lane=REGISTRY sig=escape-Error known=none',
            'oracle=O6 lane=REGISTRY sig=expected-escape-missing known=none',
        ],
    }, { patches: [[A_NS_FLUSH, '        if (currentObserver !== null) return 3;   // MUTANT T-RESET-reason (moved above isFlushing)\n' + A_NS_FLUSH], [A_NS_OBS, '']] }),
    // ---- CAPACITY (b140 B2b, PLAN-R5 CAPACITY TASK 5 + A-C2 / A-C3) ----
    // P-CAP-TREE: the CAPACITY pass control on the tree, P-RC-TREE's shape (exit 0, zero BREACH, END verdict=SMOKE);
    // the revert of every T-cap-* row (the same env and argv, patches []).
    M('P-CAP-TREE', 'tree', CAP_ENV, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { verdict: 'SMOKE' },
    }),
    // T-cov-CAPACITY: no ceil op is generated (cov-off:link-ceiling-grow -> rule no-ceiling): clean but INCONCLUSIVE.
    M('T-cov-CAPACITY', 'tree', CAP_COV_ENV, ['--smoke'], {
        exit: 3, kind: 'nobreach', lines: ['soak: INCONCLUSIVE -- scenario lane=CAPACITY missing=link-ceiling-grow'],
        specs: ['INCONCLUSIVE scenario lane=CAPACITY missing=link-ceiling-grow'],
    }),
    // T-cap-* (b139 B1b mkmut.mjs hunks on the tree, P-CAP-TREE's shape, known=none; a spec matches ANY stderr BREACH line).
    // node / link: the throw-policy cap test lets one more slot in: the predicted CapacityError does not happen.
    M('T-cap-node', 'tree', CAP_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O6 lane=CAPACITY sig=expected-escape-missing known=none'],
    }, { patches: [[A_CAP_NODE, 'policy === "throw" && nodePool.length > currentNodesCapacity']] }),
    M('T-cap-link', 'tree', CAP_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O6 lane=CAPACITY sig=expected-escape-missing known=none'],
    }, { patches: [[A_CAP_LINK, 'policy === "throw" && linkPool.length > currentLinkCapacity']] }),
    // ceiling: the grow-policy link ceiling moves 16x -> 17x: the predicted ceiling CapacityError does not happen.
    M('T-cap-ceiling', 'tree', CAP_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O6 lane=CAPACITY sig=expected-escape-missing known=none'],
    }, { patches: [[A_CAP_CEIL, 'const maxLinkLimit = currentLinkCapacity * 17;']] }),
    // residue: a freed link is never returned to the pool (activeLinks not decremented): O5 link-count at rest (PRESENCE;
    // some worlds also print O6 escape-CapacityError -- not a spec).
    M('T-cap-residue', 'tree', CAP_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=O5 lane=CAPACITY sig=link-count known=none'],
    }, { patches: [[A_CAP_RESIDUE, '                    // MUTANT T-cap-residue: link not freed (not pooled, activeLinks not decremented)\n']] }),
    // ---- BOX (R7 group C task 5; CURRENT C-7, C-13, C-40) ----
    // P-BOX-TREE: the BOX pass control on the tree, explained by DIV-F22 only (C-40, L-P-INTERIM-ERROR's shape): the one
    // open BOX --smoke BREACH is `oracle=O6 lane=BOX sig=expected-escape-missing known=DIV-F22` (b151, 8/8 seeds). It
    // becomes nobreach exit 0 when DIV-F22 gets fixedIn. The revert of T-BOX-untracked (the same lane, no SOAK_MUSTFAIL).
    M('P-BOX-TREE', 'tree', BOX_ENV, ['--smoke'], {
        exit: 1, kind: 'explained', lines: [], specs: [], known: ['DIV-F22'],
    }),
    // T-BOX-untracked (C-7, SHORT battery): a box read() goes through peek() (untracked), so the twin trace differs:
    // OT trace-diff known=none. No patch field: SOAK_MUSTFAIL=box-untracked picks the mutant through main.mjs
    // loadAdapter. Measured b151 C2a (.handoff/r7-evidence/C2a/probe-box-untracked.txt): exit 1; the run also prints
    // an O6 expected-escape-missing known=none BREACH and `INCONCLUSIVE -- scenario lane=BOX missing=box-trace-equal`
    // (neither is a spec: a spec matches ANY stderr BREACH line).
    M('T-BOX-untracked', 'tree', BOX_MF_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=OT lane=BOX sig=trace-diff known=none'],
    }),
    // ---- LITE-BOX ENGINE (b158 B1, D-b156-1, PLAN-146 TASK 3) ----
    // P-LITEBOX-TREE: main --smoke on every lane under SOAK_ENGINE=lite-box (the box facade), a LIVE-KERNEL control (no
    // SOAK_KERNEL: validSpec / runControl above), so the nightly teeth job runs main on the lite-box engine. F144 (acb9c5b):
    // config.mjs LATENCY_UNTIMED lacked 'boxCounts', so every lite-box main run CRASHed; with it back out (test/45 section
    // w, soakPatch) this row MISSes on its CRASH line. Measured b158 B1 (HEAD 1e4b6e6, node v26.8.2;
    // .handoff/b158-evidence/litebox-smoke/): exit 1, END verdict=FAIL records=44 (header + 42 cycle records, 3 per lane x
    // 14 lanes, every boundary trackerSize 0 / weakAlive 0, + summary). Re-measured b164 G0 (HEAD 05f8d2e, Signal.js
    // 482a1d98; .handoff/b164-evidence/gates/rows/P-LITEBOX-TREE/): the same exit / verdict / records / boundaries, and the
    // full drain is exactly these 2 BREACH heads, both explained by the one open divergence DIV-F22 (the 2 REGISTRY
    // DIV-F10 heads left with DIV-F10 fixedIn 1.6.0). Closing DIV-F22 in the engine moves this row in the same diff.
    M('P-LITEBOX-TREE', 'tree', LITEBOX_ENV, ['--smoke'], {
        exit: 1, kind: 'explained', lines: [], specs: [
            'oracle=O6 lane=ERROR sig=expected-escape-missing known=DIV-F22',
            'oracle=O6 lane=BOX sig=expected-escape-missing known=DIV-F22',
        ], known: ['DIV-F22'], extra: { verdict: 'FAIL', boundaries: 42 },
    }),
    // ---- SNAPSHOT (R8 C2a, PLAN-R8 GROUP C task 4 + ASSERTION 3; CURRENT R8-5, R8-16, R8-21) ----
    // P-SNAP-TREE: the SNAPSHOT pass control on the tree (C0 (d) / C1 measured --smoke exit 0, failingWorlds 0, no BREACH),
    // P-CAP-TREE's shape; the revert of every T-SNAP-* row (the same env and argv, patches []).
    M('P-SNAP-TREE', 'tree', SNAP_ENV, ['--smoke'], {
        exit: 0, kind: 'nobreach', lines: [], specs: [], extra: { verdict: 'SMOKE' },
    }),
    // T-SNAP-* (SHORT battery, C-7): the A0 M-OS-* kernels, each restore() ACCEPTS the state and the OS check flips
    // (known=none; a spec matches ANY stderr BREACH line). Measured: .handoff/r8-evidence/C2a/README.txt.
    // roundtrip: a clean computed restores with markEpoch 0 (the copy dropped): S2 != S1 on every clean record whose
    // recorded markEpoch != 0 (the --smoke default seed holds such records: C2a proof).
    M('T-SNAP-roundtrip', 'tree', SNAP_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=OS lane=SNAPSHOT sig=roundtrip known=none'],
    }, { patches: [[A_SNAP_CLEAN_ME, A_SNAP_CLEAN_EV]] }),
    // refire: every restored effect's body runs once inside restore() (no snapshot-data tamper can do it, R8-16; the run
    // also prints a clean-bit BREACH in a later world -- not a spec).
    M('T-SNAP-refire', 'tree', SNAP_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=OS lane=SNAPSHOT sig=refire known=none'],
    }, { patches: [[A_SNAP_EFFECT, A_SNAP_EFFECT + '                try { fn(); } catch (e) { /* M-OS-refire */ }\n']] }),
    // clean: a clean computed restores with evalVersion 0 (reads as never evaluated): its first read runs the body,
    // so the lane's checkOsCleanBit failF fires (R8-21; the run also prints the roundtrip BREACH -- not a spec).
    M('T-SNAP-clean', 'tree', SNAP_ENV, ['--smoke'], {
        exit: 1, kind: 'match', lines: [], specs: ['oracle=OS lane=SNAPSHOT sig=clean-bit known=none'],
    }, { patches: [[A_SNAP_CLEAN_EV, '                    node.evalVersion = 0;   // M-OS-clean\n']] }),

    // T-cfg x16 (SPEC-B 9 row; the S5 row SOAK_ENGINE=polyfill + SOAK_KERNEL is not in S1). Lines cite their source.
    C('lanes-typo', { SOAK_LANES: 'grpah' }, "SOAK_LANES: unknown lane 'grpah' (did you mean GRAPH?)"),                 // config.mjs:375
    C('key-typo', { SOAK_LANE: 'GRAPH' }, "unknown env key 'SOAK_LANE' (did you mean SOAK_LANES?)"),                   // config.mjs:338
    C('cycles-below-floor', { SOAK_CYCLES: '5' }, "SOAK_CYCLES='5' must be an integer >= " + MIN_ACTIVE_CYCLES + ' (or 0)'),                  // config.mjs:218-224
    C('ops-zero', { SOAK_OPS: '0' }, "SOAK_OPS='0' must be an integer in [" + OPS_MIN + ', ' + OPS_MAX + ']'),                        // config.mjs:218-224
    C('ops-nan', { SOAK_OPS: 'abc' }, "SOAK_OPS='abc' must be an integer in [" + OPS_MIN + ', ' + OPS_MAX + ']'),                     // config.mjs:220
    C('seed-negative', { SOAK_SEED: '-1' }, "SOAK_SEED='-1' must be a uint32 (decimal or 0x hex)"),                   // config.mjs:229
    C('seed-overflow', { SOAK_SEED: '4294967296' }, "SOAK_SEED='4294967296' must be a uint32 in [0, 4294967295]"),    // config.mjs:231
    C('smoke-yes', { SOAK_SMOKE: 'yes' }, "SOAK_SMOKE='yes' must be exactly 1 (unset it to disable; 0/true/yes are rejected)"),   // config.mjs:236
    // kernel.mjs:38 / :41 / :46 -- the path in the line is the scratch path, filled in at run time (kernelLine)
    C('kernel-missing', { SOAK_LANES: 'GRAPH' }, 'SOAK_KERNEL: kernel file not found: ', { kernel: 'missing' }),
    C('kernel-basename', { SOAK_LANES: 'GRAPH' }, 'SOAK_KERNEL: the kernel file must be named Signal.js (got Kernel.js); Watch.js imports ./Signal.js', { kernel: 'basename' }),
    C('kernel-no-watch', { SOAK_LANES: 'GRAPH' }, 'SOAK_KERNEL: sibling Watch.js missing in ', { kernel: 'nowatch' }),
    // config.mjs:394 -- no SOAK_KERNEL (with one, config.mjs:388 the seam combination fires first)
    C('engine-typo', { SOAK_ENGINE: 'alein' }, "SOAK_ENGINE: unknown engine 'alein' (did you mean alien?)", { kernel: 'none' }),
    C('replay-malformed', { SOAK_REPLAY: 'GRAPH:x:y' }, "SOAK_REPLAY='GRAPH:x:y' must match <LANE>:<cycle>:0x<seed> (for example BATCH:7:0x9a3f12c4)"),   // config.mjs:269
    C('mustfail-unknown', { SOAK_MUSTFAIL: 'cov-off:nope' }, "SOAK_MUSTFAIL: unknown scenario 'nope'", { prefix: true }),   // + the scenario list               // config.mjs:432
    C('no-expose-gc', { SOAK_LANES: 'GRAPH' }, '--expose-gc is required (run: node --expose-gc bench/soak/main.mjs, or npm run soak)', { flags: [] }),   // config.mjs:454
    // provenance.mjs:126 -- a zero-commit repository copy (test/41 :269-301), never GIT_DIR (F6, amendment 14)
    C('provenance-no-sha', { SOAK_REQUIRE_PROVENANCE: '1', SOAK_LANES: 'GRAPH' }, 'SOAK_REQUIRE_PROVENANCE=1 but no git SHA is establishable (', { repo: 'zero-commit', prefix: true }),   // + git's own error text
]);

/** Every control name, derived from CONTROLS. */
export const CONTROL_NAMES = Object.freeze(CONTROLS.map((c) => c.name));
export const LONG_RE = /^L-/;
export const SHORT_RE = /^(?!L-)/;

/* ---- shape check and anchor staleness ------------------------------------------------------------- */

const KINDS = Object.freeze(['match', 'nobreach', 'explained']);
const CFG_KERNELS = Object.freeze(['scratch', 'missing', 'basename', 'nowatch', 'none']);
const isStrArr = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string' && x.length > 0);
/** A `k>=n` spec token with a non-empty key and a finite numeric bound. */
const isGe = (t) => { const i = t.indexOf('>='); return i > 0 && t.slice(i + 2).length > 0 && Number.isFinite(Number(t.slice(i + 2))); };
/**
 * A live-kernel control (b158 B1, D-b156-1): run 'main' with env.SOAK_ENGINE set to a string other than 'lite'.
 * config.mjs refuses SOAK_KERNEL with any engine but lite (exit 2), so runControl gives it no scratch kernel and
 * no SOAK_KERNEL: it drives the checkout's pinned live Signal.js + Watch.js through that engine's adapter.
 */
const liveKernel = (c) => c.run === 'main' && c.env !== null && typeof c.env === 'object' && own(c.env, 'SOAK_ENGINE') && typeof c.env.SOAK_ENGINE === 'string' && c.env.SOAK_ENGINE !== 'lite';

/** Shape problems of one control; [] when it is valid. */
export function validSpec(c) {
    const p = [];
    if (c === null || typeof c !== 'object') return ['not an object'];
    if (typeof c.name !== 'string' || !/^[A-Za-z][A-Za-z0-9-]*$/.test(c.name)) p.push('name');
    if (c.run !== 'main' && c.run !== 'cfg' && c.run !== 'wrap') p.push('run must be main | cfg | wrap');
    if (!own(BASES, c.base)) p.push('base must be one of ' + Object.keys(BASES).join('|'));
    // prefixr (25784e5) is post-F-b33-1 and pre-FIX-R: kept for W2's tooth only (L-WRAP-W2-PREFIXR), a wrap-only base
    else if (c.base === 'prefixr' && c.run !== 'wrap') p.push('base prefixr is wrap-only');
    if (c.env === null || typeof c.env !== 'object') p.push('env');
    else for (const k of Object.keys(c.env)) if (k.indexOf('SOAK_') !== 0 || typeof c.env[k] !== 'string' || k === 'SOAK_KERNEL' || k === 'SOAK_OUT') p.push('env.' + k);
    if (!isStrArr(c.argv) && !(Array.isArray(c.argv) && c.argv.length === 0)) p.push('argv');
    if (!Array.isArray(c.flags) || !c.flags.every((f) => typeof f === 'string')) p.push('flags');
    if (!Array.isArray(c.patches) || !c.patches.every((x) => Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && x[0].length > 0 && typeof x[1] === 'string')) p.push('patches');
    if (c.arm !== null && typeof c.arm !== 'string') p.push('arm');
    if (own(c, 'soakPatch')) for (const q of soakPatchProblems(c)) p.push(q);
    if (liveKernel(c)) {
        // b158 B1 (PLAN-146 TASK 1): the live tree is the only kernel such a run can drive; one problem per violation
        const at = "a live-kernel control (SOAK_ENGINE='" + c.env.SOAK_ENGINE + "')";
        if (ENGINES_AVAILABLE.indexOf(c.env.SOAK_ENGINE) === -1) p.push(at + ' needs an engine in config.mjs ENGINES_AVAILABLE (' + ENGINES_AVAILABLE.join(', ') + ')');
        if (own(BASES, c.base) && c.base !== 'tree') p.push(at + ' runs base tree (the pinned live Signal.js), not ' + c.base);
        if (Array.isArray(c.patches) && c.patches.length > 0) p.push(at + ' patches nothing (no scratch kernel, no SOAK_KERNEL)');
        if (c.arm !== null && typeof c.arm === 'string') p.push(at + ' has no arm');
    }
    const e = c.expect;
    if (e === null || typeof e !== 'object') return p.concat(['expect']);
    if (!(Number.isInteger(e.exit) && e.exit >= 0 && e.exit <= 3)) p.push('expect.exit');
    if (KINDS.indexOf(e.kind) === -1) p.push('expect.kind must be ' + KINDS.join('|'));
    if (!Array.isArray(e.specs) || !e.specs.every((s) => typeof s === 'string' && s.split(' ').filter((t) => t && KIND_WORDS.indexOf(t) === -1).length > 0)) p.push('expect.specs');
    else for (const s of e.specs) {
        if (s !== s.trim() || s.indexOf('  ') !== -1) p.push('expect.specs: a leading, trailing or double space in ' + JSON.stringify(s));
        else if (s.split(' ')[0] === 'NOTE' && !s.split(' ').some(isGe)) p.push('a NOTE spec needs >= 1 k>=n token: ' + s);
    }
    if (!Array.isArray(e.lines) || !e.lines.every((s) => typeof s === 'string' && s.length > 0)) p.push('expect.lines');
    if (e.kind === 'explained' && !(isStrArr(e.known) && e.known.length > 0)) p.push('expect.known (explained needs the tolerated ids)');
    if (e.kind !== 'explained' && e.known !== undefined) p.push('expect.known only belongs to kind explained');
    if (c.run === 'main' || c.run === 'wrap') {
        if (e.config !== undefined || e.configMatch !== undefined) p.push('expect.config belongs to run cfg');
        if (e.kind === 'match' && e.specs.length === 0) p.push('a match control needs >= 1 spec');
        if (e.kind === 'nobreach' && e.specs.length === 0 && e.lines.length === 0 && !(e.extra && e.exit === 0)) p.push('a nobreach control needs a spec, a line or a clean exit-0 extra');
        if (e.exit === 0 && e.kind !== 'nobreach') p.push('an exit-0 control must be nobreach');
        if (e.exit === 2) p.push('exit 2 is a config control (run cfg)');
    }
    if (c.run === 'wrap') {
        // wrap.mjs exits 2 on any burn-in key, argv or another semi-space setting: say so here, not as a MISS
        const ek = c.env !== null && typeof c.env === 'object' ? Object.keys(c.env) : [];
        if (!(ek.length === 1 && ek[0] === 'SOAK_WRAP')) p.push('a wrap control sets exactly one env key, SOAK_WRAP');
        if (!(Array.isArray(c.flags) && c.flags.length === WRAP_FLAGS.length && WRAP_FLAGS.every((f, i) => c.flags[i] === f))) p.push('a wrap control runs with flags ' + WRAP_FLAGS.join(' '));
        if (!(Array.isArray(c.argv) && c.argv.length === 0)) p.push('a wrap control takes no argv');
        if (c.arm !== null) p.push('a wrap control has no arm');
        if (e.kind === 'explained') p.push('a wrap control is match | nobreach (explained needs oracle BREACH lines)');
        if (e.extra !== null && typeof e.extra === 'object' && own(e.extra, 'boundaries')) p.push('expect.extra.boundaries is a burn-in cycle-record count; a wrap control checks every wrap boundary itself');
    } else if (c.run === 'cfg') {
        if (e.exit !== 2 || e.kind !== 'nobreach') p.push('a cfg control is exit 2, kind nobreach');
        if (typeof e.config !== 'string' || !e.config.startsWith('soak: CONFIG -- ') || e.config.length <= 'soak: CONFIG -- '.length) p.push('expect.config');
        if (e.configMatch !== 'exact' && e.configMatch !== 'prefix') p.push('expect.configMatch must be exact | prefix');
        if (CFG_KERNELS.indexOf(c.kernel) === -1) p.push('kernel must be ' + CFG_KERNELS.join('|'));
        if (c.repo !== null && c.repo !== 'zero-commit') p.push('repo');
        if (c.patches.length || c.arm !== null) p.push('a cfg control patches nothing');
    }
    if (e.extra !== undefined) {
        const x = e.extra;
        if (x === null || typeof x !== 'object') p.push('expect.extra');
        else {
            for (const k of Object.keys(x)) if (['boundaries', 'reason', 'verdict', 'pass', 'rssFloor'].indexOf(k) === -1) p.push('expect.extra.' + k);
            if (own(x, 'pass')) for (const q of passProblems(c, x.pass)) p.push(q);
            if (own(x, 'rssFloor')) for (const q of rssFloorSpecProblems(c, x.rssFloor)) p.push(q);
        }
    }
    return p;
}

/**
 * expect.extra.pass (b119 B5, A6 follow-up): the wrap checks the run must PASS (wrapJudge). Run wrap only; a
 * non-empty array of distinct W1..W5, each selected by the control's env.SOAK_WRAP and none named by a check=<W>
 * token of the control's own BREACH specs (a check cannot both breach and pass).
 */
function passProblems(c, pass) {
    const p = [];
    if (c.run !== 'wrap') return ['expect.extra.pass belongs to run wrap'];
    if (!Array.isArray(pass) || pass.length === 0) return p.concat(['expect.extra.pass must be a non-empty array of W1..W5']);
    const sel = c.env !== null && typeof c.env === 'object' && typeof c.env.SOAK_WRAP === 'string' ? c.env.SOAK_WRAP.split(',').map((w) => w.trim()) : [];
    const breachW = [];
    for (const s of (Array.isArray(c.expect.specs) ? c.expect.specs : [])) {
        if (typeof s !== 'string') continue;
        const toks = s.split(' ').filter((t) => t.length > 0);
        if (toks[0] === 'INCONCLUSIVE' || toks[0] === 'NOTE') continue;
        for (const t of toks) if (t.indexOf('check=') === 0) for (const w of t.slice(6).split(',')) breachW.push(w);
    }
    const seen = [];
    for (const w of pass) {
        if (typeof w !== 'string' || !/^W[1-5]$/.test(w)) { p.push('expect.extra.pass: ' + JSON.stringify(w) + ' is not one of W1..W5'); continue; }
        if (seen.indexOf(w) !== -1) { p.push('expect.extra.pass lists ' + w + ' twice'); continue; }
        seen.push(w);
        if (sel.indexOf(w) === -1) p.push('expect.extra.pass: ' + w + ' is not in env.SOAK_WRAP');
        if (breachW.indexOf(w) !== -1) p.push('expect.extra.pass: ' + w + ' is also named by a BREACH spec (check=' + w + ')');
    }
    return p;
}

/**
 * expect.extra.rssFloor (LEDGER #92 teeth (4)): the lane whose rss limit must come from the run floor. Run main only;
 * the lane a member of the control's env.SOAK_LANES, which lists >= RSS_FLOOR_MIN_LANES lanes (the floor is a 25th
 * percentile over every run lane's early values: with fewer lanes the ballast cannot be told from the lane itself).
 */
function rssFloorSpecProblems(c, lane) {
    if (c.run !== 'main') return ['expect.extra.rssFloor belongs to run main'];
    const p = [];
    const lanes = c.env !== null && typeof c.env === 'object' && typeof c.env.SOAK_LANES === 'string' ? c.env.SOAK_LANES.split(',').map((l) => l.trim()).filter((l) => l.length > 0) : [];
    if (!(lanes.length >= RSS_FLOOR_MIN_LANES)) p.push('expect.extra.rssFloor needs env.SOAK_LANES with >= ' + RSS_FLOOR_MIN_LANES + ' lanes (got ' + lanes.length + ')');
    if (typeof lane !== 'string' || lanes.indexOf(lane) === -1) p.push('expect.extra.rssFloor: ' + JSON.stringify(lane) + ' is not in env.SOAK_LANES');
    return p;
}

/**
 * The run-floor problems of one lane of a burn-in summary (LEDGER #92 teeth (4); judgeMain applies it to a control
 * with expect.extra.rssFloor). Pure. summary.perLane[lane].drift.rss must carry finite band, floor and limit; the
 * floor must have engaged (floor > band) and the limit must be the floored one: |limit - (floor x RSS_RATIO +
 * RSS_SLACK_MB)| <= RSS_FLOOR_TOL (0.002: the three values are r3-rounded). [] = the floor set this lane's limit.
 */
export function rssFloorProblems(summary, lane) {
    const at = 'rssFloor ' + String(lane) + ': ';
    const pl = summary !== null && typeof summary === 'object' && summary.perLane !== null && typeof summary.perLane === 'object' &&
        typeof lane === 'string' && own(summary.perLane, lane) ? summary.perLane[lane] : null;
    const r = pl !== null && typeof pl === 'object' && pl.drift !== null && typeof pl.drift === 'object' ? pl.drift.rss : null;
    if (r === null || typeof r !== 'object') return [at + 'summary.perLane.' + String(lane) + '.drift.rss is missing'];
    const p = [];
    for (const k of ['band', 'floor', 'limit']) if (!Number.isFinite(r[k])) p.push(at + 'drift.rss.' + k + ' ' + String(r[k]) + ' is not a finite number');
    if (p.length > 0) return p;
    if (!(r.floor > r.band)) p.push(at + 'floor ' + r.floor + ' <= band ' + r.band + ' (the run floor did not engage)');
    const want = r.floor * RSS_RATIO + RSS_SLACK_MB;
    if (!(Math.abs(r.limit - want) <= RSS_FLOOR_TOL)) p.push(at + 'limit ' + r.limit + ' is not floor x ' + RSS_RATIO + ' + ' + RSS_SLACK_MB + ' = ' + want + ' (tolerance ' + RSS_FLOOR_TOL + ')');
    return p;
}

/** Line number (1-based) of the start of `anchor` in `src`, or null. */
const lineOf = (src, anchor) => { const i = src.indexOf(anchor); return i === -1 ? null : src.slice(0, i).split('\n').length; };

const SOAK_PATCH_KEYS = Object.freeze(['file', 'find', 'replace']);
/** One relative path segment of a soakPatch file: a plain name, never '.' / '..' / empty. */
const SEG_RE = /^[A-Za-z0-9_.-]+$/;
const isPlain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x) &&
    (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
/**
 * soakPatch (b140 B2b, D-b140-1): run main only; a non-empty array of plain {file, find, replace} objects (exactly
 * those keys); file a relative '/'-separated path inside bench/soak (no absolute path, no backslash, no '.' / '..' /
 * empty segment, not under out/); find a non-empty string; replace a string.
 */
function soakPatchProblems(c) {
    const sp = c.soakPatch;
    if (c.run !== 'main') return ['soakPatch belongs to run main'];
    if (!Array.isArray(sp) || sp.length === 0) return ['soakPatch must be a non-empty array of {file, find, replace}'];
    const p = [];
    for (let i = 0; i < sp.length; i++) {
        const x = sp[i], at = 'soakPatch[' + i + ']';
        if (!isPlain(x)) { p.push(at + ' must be a plain {file, find, replace} object'); continue; }
        for (const k of Reflect.ownKeys(x)) if (typeof k !== 'string' || SOAK_PATCH_KEYS.indexOf(k) === -1) p.push(at + ' unknown key ' + String(k));
        for (const k of SOAK_PATCH_KEYS) if (!own(x, k)) p.push(at + ' missing key ' + k);
        const f = x.file;
        if (own(x, 'file')) {
            if (typeof f !== 'string' || f.length === 0) p.push(at + '.file must be a non-empty string');
            else if (isAbsolute(f) || f.indexOf('\\') !== -1 || !f.split('/').every((g) => SEG_RE.test(g) && g !== '.' && g !== '..') ||
                f.split('/')[0] === 'out' || !join(SOAK, f).startsWith(SOAK + sep)) {
                p.push(at + '.file ' + JSON.stringify(f) + ' escapes bench/soak (a relative path inside it, not out/)');
            }
        }
        if (own(x, 'find') && !(typeof x.find === 'string' && x.find.length > 0)) p.push(at + '.find must be a non-empty string');
        if (own(x, 'replace') && typeof x.replace !== 'string') p.push(at + '.replace must be a string');
    }
    return p;
}

/**
 * The patched harness files of one control's soakPatch: each file read from bench/soak, every find of that file
 * applied exactly once against the ORIGINAL text (patchAll). [] for a control without soakPatch. Throws
 * `soakPatch <file>: ...` on a malformed field, a missing file, or a find that occurs 0 or >= 2 times. Returns
 * [{file, src, line}], one entry per edit (line: the find's 1-based line in the original; src: the whole patched file).
 */
export function buildSoakPatches(c) {
    if (c === null || typeof c !== 'object' || !own(c, 'soakPatch')) return [];
    const bad = soakPatchProblems(c);
    if (bad.length > 0) throw new Error('soakPatch malformed: ' + bad.join('; '));
    const byFile = new Map();
    for (const x of c.soakPatch) { if (!byFile.has(x.file)) byFile.set(x.file, []); byFile.get(x.file).push(x); }
    const out = [];
    for (const [file, edits] of byFile) {
        try { if (realpathSync(join(SOAK, file)) !== join(realpathSync(SOAK), file)) throw new Error('resolves through a symlink'); } catch (e) { throw new Error('soakPatch ' + file + ': ' + (e && e.code ? e.code : e.message)); }
        let orig;
        try { orig = readFileSync(join(SOAK, file), 'utf8'); } catch (e) { throw new Error('soakPatch ' + file + ': ' + (e && e.code ? e.code : String(e))); }
        let src;
        try { src = patchAll(orig, edits.map((x) => [x.find, x.replace])); } catch (e) { throw new Error('soakPatch ' + file + ': ' + e.message); }
        for (const x of edits) out.push({ file, src, line: lineOf(orig, x.find) });
    }
    return out;
}

/**
 * The scratch Signal.js source of one control: its base, every patch (exactly-once, counted on the base), then
 * its arm tail. Throws on a stale anchor. Returns { src, anchors: [{file, line}] }.
 */
export function buildKernel(c) {
    const base = baseSource(c.base);
    const anchors = c.patches.map((p) => ({ file: BASES[c.base].dir.slice(ROOT.length) + sep + 'Signal.js', line: lineOf(base, p[0]) }));
    let src = c.patches.length > 0 ? patchAll(base, c.patches) : base;
    if (c.arm !== null) src += c.arm;
    return { src, anchors };
}

/** The controls whose patches do not apply exactly once. Never throws: [{name, error}]. */
export function staleAnchors(controls) {
    const out = [];
    for (const c of controls) {
        try { buildKernel(c); buildSoakPatches(c); } catch (e) { out.push({ name: c && c.name, error: String(e && e.message ? e.message : e) }); }
    }
    return out;
}

/* ---- running --------------------------------------------------------------------------------------- */

// Every scratch dir of a RUNNING control (runControl removes its own in a finally; the CLI's exit / signal hook
// sweeps whatever a killed run left).
const cleanups = [];
function scratch(name) {
    const d = realpathSync(mkdtempSync(join(tmpdir(), 'litesignal-mustfail-' + name.replace(/[^A-Za-z0-9-]/g, '') + '-')));
    cleanups.push(d);
    return d;
}
function removeDir(d) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ }
    const i = cleanups.indexOf(d);
    if (i !== -1) cleanups.splice(i, 1);
}
function cleanupAll() {
    while (cleanups.length) removeDir(cleanups[cleanups.length - 1]);
}

/** The inherited env minus every SOAK_* key (the control's keys are the only ones), NODE_OPTIONS and the test context. */
function childEnv(keys, dropGit) {
    const env = {};
    for (const k of Object.keys(process.env)) {
        if (k.toUpperCase().indexOf('SOAK_') === 0 || k === 'NODE_OPTIONS' || k === 'NODE_TEST_CONTEXT') continue;
        if (dropGit && k.indexOf('GIT_') === 0) continue;
        env[k] = process.env[k];
    }
    return Object.assign(env, keys);
}

/** Write a Signal.js + Watch.js directory. */
function writeKernelDir(dir, signalSrc, base, signalName) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, signalName || 'Signal.js'), signalSrc);
    copyFileSync(join(BASES[base].dir, 'Watch.js'), join(dir, 'Watch.js'));
}

/** A zero-commit repository copy of the soak layout (test/41 :269-301): its own .git with no HEAD. */
function zeroCommitDir(name) {
    const outDir = join(SOAK, 'out');
    mkdirSync(outDir, { recursive: true });
    const dir = realpathSync(mkdtempSync(join(outDir, 'mustfail-' + name.replace(/[^A-Za-z0-9-]/g, '') + '-')));
    cleanups.push(dir);
    return dir;
}
/** Fill a zeroCommitDir (the caller already owns the path, so a throw here still leaves it removable). */
function zeroCommitCopy(dir) {
    // entry by entry: cpSync refuses to copy a directory into its own subdirectory (out/), filter or not
    for (const ent of readdirSync(SOAK)) if (ent !== 'out') cpSync(join(SOAK, ent), join(dir, 'bench', 'soak', ent), { recursive: true });
    // kinds.mjs imports ../torture/helpers/index.mjs (the only import that leaves bench/soak)
    cpSync(join(ROOT, 'bench', 'torture', 'helpers'), join(dir, 'bench', 'torture', 'helpers'), { recursive: true });
    cpSync(join(ROOT, 'harness', 'visit-anchors.mjs'), join(dir, 'harness', 'visit-anchors.mjs'));
    for (const f of ['Signal.js', 'Watch.js', 'package.json']) copyFileSync(join(ROOT, f), join(dir, f));
    const genv = childEnv({ GIT_CONFIG_GLOBAL: join(dir, 'no-global-gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }, true);
    const r = spawnSync('git', ['init', '-q'], { cwd: dir, env: genv, encoding: 'utf8' });
    if (r.status !== 0) throw new Error('git init failed: ' + String(r.stderr || r.error));
    return dir;
}

const END_RE = /^soak: END verdict=(\S+) exit=(\d+) records=(\d+)$/;
const lines = (s) => String(s || '').split('\n').filter((l) => l.length > 0);

/**
 * Run one control. Returns { ok, status, problems[], secs, first }. pinProblems: the `problems` map of a
 * verifyControls() the caller already ran over this control's base; when it is omitted the pins are verified
 * HERE (an unverified base is never run). A pin mismatch is a MISS. The control's scratch dir and its zero-commit
 * copy are removed before this returns, whatever happened.
 */
export function runControl(c, pinProblems) {
    const t0 = Date.now();
    const problems = [];
    const matched = [];   // [{spec, head}]: the first protocol line each spec matched (MUSTFAIL_HEADS=1 prints them)
    let r = null;
    let invalid = false;   // a soakPatch that does not apply: the mutant was never built (INVALID, not OK, not a MISS)
    const fin = () => ({ ok: problems.length === 0, invalid, matched, status: r === null ? null : (r.status === null ? -1 : r.status), problems, secs: Math.round((Date.now() - t0) / 1000), first: r === null ? '' : firstLine(r) });
    const shape = validSpec(c);
    if (shape.length > 0) { problems.push('malformed control: ' + shape.join('; ')); return fin(); }
    let pins = pinProblems;
    if (pins === undefined) pins = verifyControls([c.base]).problems;
    if (pins === null || typeof pins !== 'object') { problems.push('pinProblems must be a verifyControls().problems map'); return fin(); }
    if (own(pins, c.base)) { problems.push('base ' + c.base + ' pin MISS: ' + pins[c.base]); return fin(); }
    let dir = null, repo = null;
    try {
        dir = scratch(c.name);
        const out = join(dir, 'run.jsonl');
        const kdir = join(dir, 'kernel');
        const keys = Object.assign({}, c.env, { SOAK_OUT: out });
        let main = c.run === 'wrap' ? WRAP : MAIN;
        let configLine = c.expect.config;
        if (liveKernel(c)) {
            // b158 B1 (D-b156-1): the pinned live tree through c.env.SOAK_ENGINE's adapter; no kernel dir, no SOAK_KERNEL
        } else if (c.run === 'main' || c.run === 'wrap' || c.kernel === 'scratch') {
            writeKernelDir(kdir, buildKernel(c).src, c.base);
            keys.SOAK_KERNEL = join(kdir, 'Signal.js');
        } else if (c.kernel === 'missing') {
            keys.SOAK_KERNEL = join(kdir, 'Signal.js');   // the directory is never created
            configLine += keys.SOAK_KERNEL;
        } else if (c.kernel === 'basename') {
            writeKernelDir(kdir, baseSource(c.base), c.base, 'Kernel.js');
            keys.SOAK_KERNEL = join(kdir, 'Kernel.js');
        } else if (c.kernel === 'nowatch') {
            mkdirSync(kdir, { recursive: true });
            writeFileSync(join(kdir, 'Signal.js'), baseSource(c.base));
            keys.SOAK_KERNEL = join(kdir, 'Signal.js');
            configLine += kdir + ' (scratch kernels are a Signal.js + Watch.js directory pair)';
        }
        if (c.run === 'cfg' && c.repo === 'zero-commit') {
            repo = zeroCommitDir(c.name);   // assigned BEFORE the copy: the finally removes it even if the copy throws
            zeroCommitCopy(repo);
            main = join(repo, 'bench', 'soak', 'main.mjs');
        }
        if (own(c, 'soakPatch')) {
            // b140 B2b (D-b140-1): build every harness edit BEFORE the copy; a stale find is INVALID, never run
            let built;
            try { built = buildSoakPatches(c); } catch (e) { invalid = true; problems.push('INVALID ' + e.message); return fin(); }
            repo = zeroCommitDir(c.name);
            zeroCommitCopy(repo);
            for (const b of built) writeFileSync(join(repo, 'bench', 'soak', b.file), b.src);
            main = join(repo, 'bench', 'soak', 'main.mjs');
        }
        r = spawnSync(NODE, c.flags.concat([main], c.argv), {
            cwd: ROOT, env: childEnv(keys, repo !== null), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
            maxBuffer: 256 * 1024 * 1024, timeout: RUN_TIMEOUT_MS, killSignal: 'SIGKILL',   // main traps SIGTERM (b153)
        });
        if (r.error) problems.push('spawn: ' + r.error.message);
        const status = r.status === null ? -1 : r.status;
        const err = lines(r.stderr), so = lines(r.stdout);
        if (status !== c.expect.exit) problems.push('exit ' + status + (r.signal ? ' (' + r.signal + ')' : '') + ' != ' + c.expect.exit);
        if (/^soak: CRASH/m.test(r.stderr) || /^soak: CRASH/m.test(r.stdout)) problems.push('CRASH line');
        if (c.run === 'cfg') {
            if (err.length !== 1) problems.push('expected ONE stderr line, got ' + err.length);
            const exact = c.expect.configMatch === 'exact';
            if (!(err.length > 0 && (exact ? err[0] === configLine : err[0].startsWith(configLine)))) {
                problems.push('CONFIG line: want ' + (exact ? 'exactly ' : 'prefix ') + JSON.stringify(configLine) + ', got ' + JSON.stringify(err[0] || ''));
            }
            if (so.length !== 0) problems.push('stdout not empty (heartbeat / END on a config exit)');
            if (existsSync(out)) problems.push('a stream file was written on a config exit');
            return fin();
        }
        judgeMain(c, r, err, so, out, problems, matched);
    } catch (e) {
        problems.push('harness: ' + String(e && e.stack ? e.stack.split('\n')[0] : e));
    } finally {
        if (repo !== null) removeDir(repo);
        if (dir !== null) removeDir(dir);
    }
    return fin();
}

/**
 * One NOTE spec over ALL its lines: the spec minus its `k>=n` tokens selects the lines; >= 1 must be selected and
 * EVERY selected line must pass the whole spec (a single sub-floor cycle is a problem). The selected count goes to
 * `notes` for judgeMain's per-lane stream count check. Its lane: a shape[<LANE>] word or a lane=<LANE> pair, else null.
 */
function judgeNote(sp, err, problems, matched, notes) {
    const toks = sp.split(' ').filter((t) => t.length > 0);
    const sel = toks.filter((t) => !isGe(t)).join(' ');
    let lane = null;
    for (const t of toks) {
        const sh = /^shape\[([A-Z][A-Z0-9]*)\]$/.exec(t);
        if (sh !== null) lane = sh[1];
        else if (t.indexOf('lane=') === 0) lane = t.slice(5);
    }
    const hits = err.filter((l) => hasToken(l, sel));
    notes.push({ spec: sp, lane, n: hits.length });
    if (hits.length === 0) { problems.push('no line matches spec [' + sp + ']'); return; }
    const bad = hits.filter((l) => !hasToken(l, sp));
    if (bad.length > 0) problems.push('NOTE spec [' + sp + '] fails on ' + bad.length + ' of ' + hits.length + ' line(s), first: ' + bad[0].slice(0, 140));
    else matched.push({ spec: sp, head: headOf(hits[0]) });
}

/** A protocol line's head: the text before ` detail=` (the part hasToken matches). */
const headOf = (l) => { const d = l.indexOf(' detail='); return d === -1 ? l : l.slice(0, d); };

/**
 * wrapJudge's expected-INCONCLUSIVE rule, shared with unexpectedInconclusive (AUD-H1 TASK 3): a line is expected by
 * the control expect `e` when it is one of e.lines, or an INCONCLUSIVE spec of e.specs matches it (hasToken).
 */
function incExpected(e) {
    const incSpecs = e.specs.filter((sp) => sp.split(' ')[0] === 'INCONCLUSIVE');
    return (l) => e.lines.indexOf(l) !== -1 || incSpecs.some((sp) => hasToken(l, sp));
}

/**
 * The unexpected-INCONCLUSIVE problems of a main-run control (AUD-H1 TASK 3, audit N2; judgeMain applies it to kind
 * 'explained'). Pure: e = c.expect, err = the child's stderr lines, summary = the stream's last record (null or
 * undefined when there is none: judgeMain reports a missing summary itself). The candidates are the UNION of every
 * stderr `soak: INCONCLUSIVE -- ` line and every summary.inconclusive entry (a cause only the summary carries still
 * counts); each one incExpected(e) does not expect is `unexpected INCONCLUSIVE: <line, first 140 chars>`. Fail closed:
 * a summary whose inconclusive is not an array, or an entry that is not a string, is a problem, never skipped.
 * [] = every INCONCLUSIVE line the run printed or recorded is one the control expects.
 */
export function unexpectedInconclusive(e, err, summary) {
    const p = [];
    const expected = incExpected(e);
    const inc = (Array.isArray(err) ? err : []).filter((l) => typeof l === 'string' && l.startsWith(INC_PFX));
    if (summary !== null && summary !== undefined) {
        if (!(typeof summary === 'object' && Array.isArray(summary.inconclusive))) p.push('summary.inconclusive is not an array');
        else for (const l of summary.inconclusive) if (inc.indexOf(l) === -1) inc.push(l);
    }
    for (const l of inc) if (typeof l !== 'string' || !expected(l)) p.push('unexpected INCONCLUSIVE: ' + String(l).slice(0, 140));
    return p;
}

export function judgeMain(c, r, err, so, out, problems, matched) {
    const e = c.expect;
    const notes = [];   // [{ spec, lane, n }]: each NOTE spec's selected-line count, checked against the stream below
    for (const sp of e.specs) {
        if (sp.split(' ')[0] === 'NOTE') { judgeNote(sp, err, problems, matched, notes); continue; }
        const hit = err.find((l) => hasToken(l, sp));
        if (hit === undefined) problems.push('no line matches spec [' + sp + ']');
        else matched.push({ spec: sp, head: headOf(hit) });
    }
    for (const l of e.lines) if (err.indexOf(l) === -1) problems.push('missing line ' + JSON.stringify(l));
    const breach = err.filter((l) => l.startsWith(BREACH_PFX));
    if (e.kind === 'nobreach' && breach.length > 0) problems.push(breach.length + ' BREACH line(s) on a nobreach control: ' + breach[0].slice(0, 140));
    if (e.kind === 'explained') {
        if (breach.length === 0) problems.push('explained control saw no BREACH');
        for (const l of breach) {
            const h = parseHead(l);
            const known = h.pairs.get('known');
            if (!h.pairs.has('oracle') || !known || known.length !== 1 || !known[0].split('+').every((id) => e.known.indexOf(id) !== -1)) {
                problems.push('unexplained BREACH: ' + l.slice(0, 160));
                break;
            }
        }
    }
    // END sentinel: the last stdout line, consistent with the exit and the stream
    const last = so.length ? so[so.length - 1] : '';
    const m = END_RE.exec(last);
    if (m === null) { problems.push('no END sentinel as the last stdout line: ' + JSON.stringify(last.slice(0, 100))); return; }
    if (Number(m[2]) !== (r.status === null ? -1 : r.status)) problems.push('END exit=' + m[2] + ' != child exit');
    let recs = [];
    try { recs = readFileSync(out, 'utf8').split('\n').filter((l) => l.length > 0).map((l) => JSON.parse(l)); } catch (x) { problems.push('stream unreadable: ' + x.message); return; }
    if (recs.length !== Number(m[3])) problems.push('END records=' + m[3] + ' != stream ' + recs.length);
    for (const q of notes) {
        const want = recs.filter((x) => x.type === 'cycle' && (q.lane === null || x.lane === q.lane)).length;
        if (q.n !== want) problems.push('NOTE spec [' + q.spec + '] selected ' + q.n + ' line(s) != ' + want + ' stream cycle record(s)' + (q.lane === null ? '' : ' of lane ' + q.lane));
    }
    const summary = recs.length ? recs[recs.length - 1] : null;
    if (!summary || summary.type !== 'summary') problems.push('stream does not end with its summary');
    // AUD-H1 TASK 3 (N2): an explained pass control never rides an INCONCLUSIVE line it does not expect (stderr + summary)
    if (e.kind === 'explained') for (const q of unexpectedInconclusive(e, err, summary)) problems.push(q);
    const x = e.extra;
    if (x && x.reason !== undefined && !(summary && summary.reason === x.reason)) problems.push('summary reason ' + String(summary && summary.reason) + ' != ' + x.reason);
    if (x && x.verdict !== undefined && m[1] !== x.verdict) problems.push('END verdict ' + m[1] + ' != ' + x.verdict);
    // LEDGER #92 teeth (4): the named lane's limit must come from the engaged run floor, else a MISS naming why
    if (x && x.rssFloor !== undefined) for (const q of rssFloorProblems(summary, x.rssFloor)) problems.push(q);
    if (c.run === 'wrap') {
        // replaces the boundaries + SoakReport steps below (SoakReport has no wrap-stream dispatch: INTEGRITY)
        for (const q of wrapJudge(c, recs, m[1], err)) problems.push(q);
        return;
    }
    if (x && x.boundaries !== undefined) {
        const cyc = recs.filter((q) => q.type === 'cycle');
        if (cyc.length !== x.boundaries) problems.push('boundaries ' + cyc.length + ' != ' + x.boundaries);
        const dirty = cyc.filter((q) => !(q.boundary && q.boundary.trackerSize === 0 && q.boundary.weakAlive === 0));
        if (dirty.length) problems.push(dirty.length + ' boundary(ies) with trackerSize/weakAlive != 0, first ' + dirty[0].lane + ':' + dirty[0].cycle + ' ' + JSON.stringify(dirty[0].boundary));
    }
    // SoakReport re-derivation (spawned: the real CLI, isolated from this process)
    const rep = spawnSync(NODE, [REPORT, out], { cwd: ROOT, env: childEnv({}, false), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: REPORT_TIMEOUT_MS });
    const want = 'soak:report: verdict ' + m[1] + ' (consistent)';
    const rout = lines(rep.stdout), rerr = lines(rep.stderr);
    if (rout.indexOf(want) === -1) problems.push('SoakReport did not print ' + JSON.stringify(want) + ': ' + (rerr[0] || rout[rout.length - 1] || '').slice(0, 160));
    else if (!(rep.status === 0 || (rep.status === 1 && rerr.length === 1 && rerr[0].startsWith('soak:report: NOT A RELEASE SOAK -- ')))) problems.push('SoakReport exit ' + rep.status + ': ' + (rerr[0] || '').slice(0, 160));
}

/**
 * The stream checks of a wrap control (run 'wrap'). Pure (test/45 drives it on forged streams): c = the
 * control, recs = the parsed stream records in file order, endVerdict = the END line's verdict, err = the
 * child's stderr lines. Returns problem strings ([] = the stream backs the control). Fail closed:
 *   - wraprules.mjs wrapStreamProblems(recs) must be [] (its own re-derivation, independent of wrap.mjs);
 *   - the header's SOAK_WRAP selection equals the control's c.env.SOAK_WRAP (the run judged what was asked);
 *   - the summary reason is 'end' (or the control's extra.reason), and at reason 'end' wrapRule over the wrap
 *     records with the header's SOAK_WRAP selection equals endVerdict (a throw is a problem);
 *   - >= 1 wrap record, and EVERY wrap record's values.boundary reads trackerSize === 0 and weakAlive === 0
 *     (a missing or non-zero value is a problem: null is not zero);
 *   - INCONCLUSIVE, re-derived and printed: every cause wrapRule re-derives from the records (a missing pair, an
 *     unwitnessed crossing, an unmeasured W5 side) renders through gates.mjs inconclusiveLine and must have been
 *     printed (stderr or summary.inconclusive); and every INCONCLUSIVE line, printed or re-derived, must be one
 *     the control expects (an INCONCLUSIVE spec matches it, or it is in expect.lines). The oracle is the stream's
 *     records, never only what the child chose to print: an unexpected cause never rides along under a FAIL;
 *   - every check W in expect.extra.pass (b119 B5) has >= 1 wrap record and every one reads status PASS (the
 *     record's own verdict), and no stderr BREACH line names check=W: `wrap <W> must PASS: <why>`. judgeMain's
 *     kind 'match' only requires the specs' lines, so this is where a W2 BREACH on L-WRAP-TREE is a MISS.
 */
export function wrapJudge(c, recs, endVerdict, err) {
    const p = [];
    if (!Array.isArray(recs) || recs.length === 0) return ['wrap stream: no records'];
    for (const q of wrapStreamProblems(recs)) p.push('wrap stream: ' + q);
    const e = c.expect, x = e.extra;
    const head = recs[0];
    const sum = recs[recs.length - 1];
    const wraps = recs.filter((r) => r !== null && typeof r === 'object' && r.type === 'wrap');
    if (wraps.length === 0) p.push('wrap stream: no wrap record');
    const reason = sum !== null && typeof sum === 'object' ? sum.reason : undefined;
    const wantReason = x && x.reason !== undefined ? x.reason : 'end';
    if (reason !== wantReason) p.push('wrap summary reason ' + String(reason) + ' != ' + wantReason);
    const sel = head && head.config && head.config.SOAK_WRAP ? head.config.SOAK_WRAP.value : undefined;
    const want = c.env && typeof c.env.SOAK_WRAP === 'string' ? c.env.SOAK_WRAP.split(',').map((w) => w.trim()) : null;
    if (!(Array.isArray(sel) && want !== null && sel.length === want.length && sel.every((w, i) => w === want[i]))) {
        p.push('header SOAK_WRAP ' + JSON.stringify(sel) + ' != control SOAK_WRAP ' + JSON.stringify(want));
    }
    let derived = [];
    try {
        const j = wrapRule(wraps, sel);
        if (reason === 'end' && j.verdict !== endVerdict) p.push('wrapRule verdict ' + j.verdict + ' != END verdict ' + String(endVerdict));
        derived = j.causes.map((q) => inconclusiveLine(q.cause, q));
    } catch (z) { p.push('wrapRule: ' + z.message); }
    for (const r of wraps) {
        const b = r.values && r.values.boundary;
        if (!(b && b.trackerSize === 0 && b.weakAlive === 0)) {
            p.push('wrap ' + String(r.check) + '/' + String(r.counter) + ' boundary trackerSize=' + String(b && b.trackerSize) + ' weakAlive=' + String(b && b.weakAlive) + ' (want 0 / 0)');
        }
    }
    const expected = incExpected(e);
    const inc = (Array.isArray(err) ? err : []).filter((l) => l.startsWith(INC_PFX));
    if (sum && Array.isArray(sum.inconclusive)) for (const l of sum.inconclusive) if (inc.indexOf(l) === -1) inc.push(l);
    for (const l of derived) {
        if (inc.indexOf(l) === -1) {
            p.push('INCONCLUSIVE re-derived by wrapRule but never printed: ' + l.slice(0, 140));
            inc.push(l);
        }
    }
    for (const l of inc) if (!expected(l)) p.push('unexpected INCONCLUSIVE: ' + String(l).slice(0, 140));
    const pass = x !== null && typeof x === 'object' && own(x, 'pass') ? x.pass : [];
    if (!Array.isArray(pass)) p.push('expect.extra.pass is not an array');
    else for (const w of pass) {
        const mine = wraps.filter((r) => r.check === w);
        if (mine.length === 0) p.push('wrap ' + w + ' must PASS: no wrap record');
        for (const r of mine) if (r.status !== VERDICT.PASS) p.push('wrap ' + w + ' must PASS: ' + w + '/' + String(r.counter) + ' status ' + String(r.status));
        for (const l of (Array.isArray(err) ? err : [])) {
            const h = parseHead(l);
            if (h !== null && h.kind === 'BREACH' && (h.pairs.get('check') || []).indexOf(w) !== -1) p.push('wrap ' + w + ' must PASS: BREACH line ' + l.slice(0, 140));
        }
    }
    return p;
}

function firstLine(r) {
    const m = String(r.stderr || '').match(/^soak: (CRASH|BREACH|CONFIG|INCONCLUSIVE) .*/m);
    return m ? m[0].slice(0, 120) : '';
}

/* ---- CLI ------------------------------------------------------------------------------------------- */

function select(long) {
    const raw = process.env.MUSTFAIL_ONLY;
    const only = raw === undefined ? null : new RegExp(raw);
    const part = long ? LONG_RE : SHORT_RE;
    return CONTROLS.filter((c) => part.test(c.name) && (only === null || only.test(c.name)));
}

let HEADS = false;
function cli() {
    const args = process.argv.slice(2);
    for (const a of args) if (a !== '--long') { process.stderr.write("_mustfail: unknown argument '" + a + "' (the only argument is --long)\n"); return 2; }
    const long = args.length > 0;
    if (process.env.MUSTFAIL_LIST !== undefined && process.env.MUSTFAIL_LIST !== '1') {
        process.stderr.write("_mustfail: MUSTFAIL_LIST='" + process.env.MUSTFAIL_LIST + "' must be exactly 1\n");
        return 2;
    }
    const LIST = process.env.MUSTFAIL_LIST === '1';
    if (process.env.MUSTFAIL_HEADS !== undefined && process.env.MUSTFAIL_HEADS !== '1') {
        process.stderr.write("_mustfail: MUSTFAIL_HEADS='" + process.env.MUSTFAIL_HEADS + "' must be exactly 1\n");
        return 2;
    }
    HEADS = process.env.MUSTFAIL_HEADS === '1';
    let sel;
    try {
        // LIST builds the WHOLE battery (both partitions), narrowed only by MUSTFAIL_ONLY
        sel = LIST ? CONTROLS.filter((c) => process.env.MUSTFAIL_ONLY === undefined || new RegExp(process.env.MUSTFAIL_ONLY).test(c.name)) : select(long);
    } catch (e) {
        process.stderr.write('_mustfail: MUSTFAIL_ONLY is not a regex: ' + e.message + '\n');
        return 2;
    }
    if (sel.length === 0) { process.stderr.write('_mustfail: the selection is empty\n'); return 2; }
    for (const c of sel) {
        const bad = validSpec(c);
        if (bad.length) { process.stderr.write('_mustfail: control ' + c.name + ' is malformed: ' + bad.join('; ') + '\n'); return 1; }
    }
    if (LIST) {
        // build EVERY mutant before printing anything: a stale anchor exits 1 with no partial listing
        const built = new Map();
        for (const c of sel) {
            if (!(c.run === 'main' || c.run === 'wrap' || c.kernel === 'scratch')) { built.set(c.name, []); continue; }
            try { built.set(c.name, buildKernel(c).anchors.concat(buildSoakPatches(c).map((b) => ({ file: 'bench/soak/' + b.file, line: b.line })))); } catch (e) {
                process.stderr.write('_mustfail: ' + c.name + ': ' + e.message + '\n');
                return 1;
            }
        }
        for (const c of sel) {
            const anchors = built.get(c.name);
            process.stdout.write(JSON.stringify({
                name: c.name, run: c.run, base: c.base, long: LONG_RE.test(c.name), env: c.env, argv: c.argv, flags: c.flags,
                kind: c.expect.kind, exit: c.expect.exit, specs: c.expect.specs, lines: c.expect.lines,
                config: c.expect.config === undefined ? null : c.expect.config, configMatch: c.expect.configMatch || null, known: c.expect.known || null, anchors,
                arm: c.arm !== null, soakPatch: own(c, 'soakPatch') ? c.soakPatch.map((x) => x.file) : null,
            }) + '\n');
        }
        process.stdout.write(JSON.stringify({ end: true, count: sel.length }) + '\n');
        return 0;
    }
    const bases = [];
    for (const c of sel) if (bases.indexOf(c.base) === -1) bases.push(c.base);
    const pins = verifyControls(bases);
    for (const b of Object.keys(pins.problems)) process.stdout.write('  PIN  ' + b + ': ' + pins.problems[b] + '\n');
    let ok = 0, miss = 0, inv = 0;
    for (const c of sel) {
        const res = runControl(c, pins.problems);
        if (res.ok) ok++; else if (res.invalid) inv++; else miss++;
        process.stdout.write('  ' + (res.ok ? 'OK  ' : res.invalid ? 'INVALID' : 'MISS') + ' ' + c.name.padEnd(28) + ' exit=' + res.status + ' want=' + c.expect.exit + ' ' + res.secs + 's' +
            (res.ok ? '' : '  <<< ' + res.problems.join(' | ') + (res.first ? ' || first: ' + res.first : '')) + '\n');
        if (HEADS) for (const m of res.matched) process.stdout.write('       [' + m.spec + '] -> ' + m.head + '\n');
    }
    process.stdout.write(ok + ' OK / ' + miss + ' MISS' + (inv > 0 ? ' / ' + inv + ' INVALID' : '') + '\n');
    return miss === 0 && inv === 0 ? 0 : 1;
}

/** Run the CLI only when this file is the process entry (test/45 and teeth.mjs import the exports above). */
function isEntry() {
    if (!process.argv[1]) return false;
    try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isEntry()) {
    process.on('exit', cleanupAll);
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { cleanupAll(); process.exit(130); });
    let code;
    try { code = cli(); } finally { cleanupAll(); }
    process.exitCode = code;
}
