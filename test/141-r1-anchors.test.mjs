// 141 -- r1 anchors: the kernels that the eleven files re-anchored by r1 derive from the LIVE engine keep the r1 spelling
// (LiteSignal 1.6.1 r1 var / FLAG unit; PLAN-P A1 / A2 / A4, SPEC A10, HANDBACK-PB123 gaps 1 and 2).
// The eleven: bench/soak/_mustfail.mjs, nearwrap.mjs; test/fixtures/b228/stage.mjs, instr.mjs, b232/mutants.mjs; test/45, 48,
// 51, 54, 63, 89. They hold exact engine text as [anchor, replacement]. Other tests and tools patch the live engine with exact
// text too (test/88 for one); they are NOT read here, so a wrong r1 token written into one of them is not seen.
// A wrong anchor is loud where it is used (the match count is checked); a wrong REPLACEMENT is not, and a kernel sha re-cut
// from it would pin the mistake. This test builds those kernels through the code that owns them and checks the result:
//   A  census: each source yields its pinned number of texts and [anchor, replacement] pairs, and none is a no-op;
//   B  b1 an annotated literal has the declared value, b2 no bare FLAG_ in code, b3 the FLAG tokens by line are LIVE's
//      (TOKEN_EDITS names every difference), b4 the 51 names of NAMES are declared once each, by `var`;
//   C  each r1 anchor matches LIVE and not the frozen fixture; its old spelling the reverse;
//   D  nearwrap derives both spellings and refuses a mixed kernel;  E  nearwrap's reported line numbers;
//   F  must-fail rows for the checks of B.
// Texts that are not exported are read out of their test file between two markers that must occur exactly once.
// The kernel is always ../Signal.js: the eleven files patch that one, so there is no env override.
// Not built: the must-fail inputs of test/48 (to derive()) and test/54 (to instrument()), and test/45 teeth k's loop fragments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lex, bounds, registryTokens, declarators, makeLiner } from './fixtures/r1/lex.mjs';
import { CONTROLS, buildKernel, patchAll } from '../bench/soak/_mustfail.mjs';
import { REWRITES, derive } from '../bench/soak/nearwrap.mjs';
import { CONTROLS as STAGE_CONTROLS, loadEngine } from './fixtures/b228/stage.mjs';
import { IMM_CONTROLS, loadInstr, loadZeroArm } from './fixtures/b228/instr.mjs';
import { MUT, patch } from './fixtures/b232/mutants.mjs';

const at = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const read = (rel) => readFileSync(at(rel), 'utf8');
const KPATH = at('../Signal.js');
const LIVE = readFileSync(KPATH, 'utf8');
const HP = read('../bench/soak/controls/headpatched/Signal.js'), FIXTURE = read('./fixtures/Signal-29731ff9.js');

const PRINT = process.env.R1_PRINT_PINS === '1';   // prints what A1 and C1 measured; changes no verdict

// ---- pins ----
const TABLE = { FLAG_COMPUTED: 1, FLAG_EFFECT: 2, FLAG_QUEUED: 4, FLAG_COMPUTING: 8, FLAG_HAS_ERROR: 16, FLAG_SIGNAL: 32,
    FLAG_STALE_READ: 64, FLAG_QUEUED_STALE: 68, FLAG_ERR_OR_STALE: 80, FLAG_BOX: 128, FLAG_SIGNAL_BOX: 160, FLAG_COMPUTED_BOX: 129 };
const LITERAL_FLAGS = [['FLAG_DYING', 256]];   // 1.6.2: written as a literal at every use, no declaration (test/139)
const NAMES = ('currentNodesCapacity currentLinkCapacity freeNodeHead seg freeLinkHead activeNodes activeLinks statSignals '
    + 'statComputeds statEffects statTotalAllocations statTotalDisposals statPoolGrowths activeQueue activeQueueLen '
    + 'isQueueA globalVersion batchEpoch currentObserver currentOwner activeObserverCurrentDep batchDepth cursorDepth '
    + 'pinnedHead scopeDepth nodeSeq lifecycleCount isFlushing flushErrorCount mutationHook hookDepth hookTop '
    + 'skipPreRunCleanup staleDoneId staleRepulls disposeDepth resetFail fixLen scopePinHead armDepth flushCur '
    + 'cascadeBatch dyingHead dyingCount tdWalks tdSeq nodePoolLen linkPoolLen segN segCap defaultRegistry').split(' ');   // F-LATE-1: + cascadeBatch; 1.6.2: + the four of the dispose redesign -> 46 names; land163: + seg and the four pool counters -> 51 names
const CENSUS = {   // source -> [texts, pairs]
    // 1.6.2: mustfail + T-RESET-twice-op2 and a pair more or two for cascade / fifo / this; stage - CTLX-NOLOOP, CTLX-NOPAIR; instr + CTLREENTER (3 texts, 4 pairs)
    // and one pair more for CTLIMM, CTLEIMM and kind Ic's counter; test/45 the same control and pairs. Re-cut: R1_PRINT_PINS=1 prints CENSUS and ANCHORS.
    // land163: instr 65 -> 69: popHook hooks the free-list pop in kinds I and If; it makes 3 replacements on 87834874 (createNode's pop and the two
    // spellings of the copies in the four constructors) where 1.6.2 had 1, so 2 pairs more in each kind.
    mustfail: [36, 42], stage: [11, 13], instr: [27, 69], zeroarm: [2, 2], b232: [10, 11],
    'test/45': [28, 33], 'test/51': [6, 0], 'test/54': [3, 0], 'test/63': [2, 0], 'test/89': [1, 1], nearwrap: [2, 0],
};
// Texts that add or drop FLAG tokens on purpose: text name -> [index of the token line in LIVE, LIVE's names, the text's names]. The text's
// names [] = the line holds no token any more, so it is gone from the text's list (1.6.2).
// instrF splits the catch tail's QUEUED clear into a counted test plus the clear, on one line.
// F-GL-1 B23 (cb17aa7c): the runQueuedOwners call line is a new token line before the catch tail: #44 -> #45. 1.6.2: eight more before it: #45 -> #53;
// the small fixes one more (rerunCleanupComputed clears its run flags on a line of its own): #53 -> #54.
// rungc-163 (51f142ea): two new token lines, `264 /* FLAG_COMPUTING | FLAG_DYING */` in cascadeLoop (L1719, new #23) and disposeGuarded
// (L3374, new #84; census.py token-line table on 3c4f590e vs 51f142ea): old #23..#82 -> +1, old #83.. -> +2, 102 -> 104 lines. #54 -> #55, DISPGEN #82 -> #83.
// rungc-split (f966411a, b3 B2; census.py token-line table on 51f142ea vs f966411a): cascadeLoop's (#23) and disposeGuarded's (#84) leaf tests
// went and dispose(api)'s stale-handle line (#83) holds no token any more; tryLeafDispose's shape test (L3225, #82) and disposeStale's FLAG_DYING
// test (L3295, #83) are new: old #24..#82 -> -1, old #85.. -> -2, 104 -> 103 lines. #55 -> #54.
// fix171 (7e0b1378, LEDGER #171; census.py token-line table on 2e533b81 vs 7e0b1378): resetWalk's two `256 /* FLAG_DYING */` tests are new
// token lines #85 (L3791) and #86 (L3795), after #84 (L3412, the 1.6.2 three-flag test): old #85.. -> +2, 103 -> 105 lines. #54 and STALE_LINE #83
// unchanged.
// land163 (87834874, 1.6.3, 2026-12-27; census.py token-line table on 7e0b1378 vs 87834874): two `32 /* FLAG_SIGNAL */` tests are new token lines:
// #78 (L2983, boxSet's capture arm, signals only) and #98 (L4184, snapshot()'s markEpoch line): old #78..#96 -> +1, old #97.. -> +2, 105 -> 107 lines.
// #54 unchanged; STALE_LINE #83 -> #84.
const IF_TAIL = [54, ['FLAG_QUEUED'], ['FLAG_QUEUED', 'FLAG_QUEUED']];
// T-RC-dispgen deletes dispose(api)'s stale-handle line. It tested FLAG_DYING from 1.6.2 to 51f142ea (TOKEN_EDITS entry DISPGEN, #83); since
// rungc-split the FLAG_DYING test is disposeStale's, the line holds no token and the text drops none: no entry. F4's removed-line form now
// uses disposeStale's line (STALE_LINE).
const STALE_LINE = [84, ['FLAG_DYING'], []];
const TOKEN_EDITS = {
    'instr If/': IF_TAIL, 'instr If/CTLIMM': IF_TAIL, 'instr If/CTLEARLY': IF_TAIL, 'instr If/CTLEIMM': IF_TAIL,
    'instr If/CTLSRUN': IF_TAIL, 'instr If/CTLR0c': IF_TAIL, 'instr If/CTLR7': IF_TAIL, 'instr If/CTLSNEST': IF_TAIL, 'instr If/CTLREENTER': IF_TAIL,
};
// nearwrap's two-spelling counters: [name, initializer]
const FIVE = [['globalVersion', '1'], ['batchEpoch', '1'], ['nodeSeq', '1 | 0'], ['statTotalAllocations', '0'], ['statTotalDisposals', '0']];
// Frozen-kernel texts keep the old spelling and are not checked: [file, text that names it (exactly once), reason].
const EXEMPT = [
    ['../bench/soak/_mustfail.mjs', 'const A_SEVER = ', 'T-sever patches headpatched'],
    ['../bench/soak/_mustfail.mjs', 'const A_FLUSH_RUN = ', 'T-flushdrop patches headpatched'],
    ['./45-soak-teeth.test.mjs', "src.indexOf('if ((node.flags & FLAG_EFFECT) !== 0) executeEffect(node);", 'searched in the preb33g2 kernel'],
    ['./45-soak-teeth.test.mjs', "const RUN = ' '.repeat(28) + 'if ((node.flags & FLAG_EFFECT)", 'T-flushdrop anchor on headpatched'],
    ['./45-soak-teeth.test.mjs', "'& 63) === 0) node.flags &= ~FLAG_QUEUED;'", 'T-flushdrop replacement on headpatched'],
    ['./fixtures/b228/instr.mjs', '["node.flags &= ~FLAG_QUEUED;   // stranded', 'REMAP left side: a research key, replaced by its right side'],
    ['./fixtures/b228/instr.mjs', 'const CLR_TAIL = "node.flags &= ~FLAG_QUEUED;', 'research key that REMAP rewrites'],
    ['./fixtures/b228/instr.mjs', 'if ((f & FLAG_COMPUTING) === 0) __ps.spins++;', 'kind "base": loadInstr never asks for it'],
    ...FIVE.map(([n]) => ['../bench/soak/nearwrap.mjs', "lhsFrozen: 'let " + n + "'", 'the headpatched spelling']),
];
// The _mustfail controls that patch or arm a frozen kernel (base headpatched).
const EXEMPT_CONTROLS = ['L-T-leak', 'L-T-graveyard', 'L-T-rss', 'L-T-retain', 'L-I1', 'L-I2', 'T-sever', 'T-flushdrop', 'T-hook-mirror'];
// Every anchor that holds r1 text: name -> [matches of the new spelling on LIVE, of the old one on the fixture].
const ANCHORS = {
    'mustfail T-SC-wedge#1': [1, 1], 'mustfail T-SC-thunkgen#1': [1, 1], 'test/45 T-SC-wedge#1': [1, 1], 'test/45 T-SC-thunkgen#1': [1, 1],
    'stage CTLR1D#1': [1, 1], 'stage CTLR1FE#1': [1, 1], 'stage CTLR1FC#1': [1, 1], 'stage CTLR1RE#1': [1, 1],
    // 1.6.2: CTLIMM#1 #2 and CTLEIMM#2 #3 are teardown's scope-pin and pin tests; the fixture has no teardown: [1, 0]
    'instr I#1': [1, 1], 'instr I#2': [1, 1], 'instr If#1': [1, 1], 'instr If#2': [1, 1], 'instr CTLIMM#1': [1, 0], 'instr CTLIMM#2': [1, 0],
    'instr CTLEIMM#1': [1, 1], 'instr CTLEIMM#2': [1, 0], 'instr CTLEIMM#3': [1, 0], 'b232 FE-NODEC-catch#1': [2, 2], 'b232 FC-NODEC-catch#1': [2, 2],
    'test/51 rest#1': [1, 1], 'test/54 stall#1': [1, 1], 'test/63 start#1': [1, 1], 'test/89 thunkgen#1': [1, 1],
    'nearwrap globalVersion#1': [1, 1], 'nearwrap batchEpoch#1': [1, 1], 'nearwrap nodeSeq#1': [1, 1], 'nearwrap statTotalAllocations#1': [1, 1], 'nearwrap statTotalDisposals#1': [1, 1],
};

// ---- shared ----
const count = (text, part) => text.split(part).length - 1;
function slice(text, from, to, who) {
    for (const m of [from, to]) if (count(text, m) !== 1) throw new Error('slice marker x' + count(text, m) + ' in ' + who + ': ' + JSON.stringify(m));
    const a = text.indexOf(from), b = text.indexOf(to);
    if (b <= a) throw new Error('slice markers out of order in ' + who + ': ' + JSON.stringify(from));
    return text.slice(a, b);
}
const run = (code, args) => new Function(...Object.keys(args), code)(...Object.values(args));

const DECL_LINES = LIVE.split('\n').filter((l) => /^const FLAG_/.test(l));
const DECLARED = new Map();
for (const l of DECL_LINES) {
    const m = /^const (FLAG_[A-Z_]+) = (?:1 << (\d+)|(FLAG_[A-Z_]+) \| (FLAG_[A-Z_]+));/.exec(l);
    if (m !== null) DECLARED.set(m[1], m[2] !== undefined ? 1 << Number(m[2]) : DECLARED.get(m[3]) | DECLARED.get(m[4]));
}
// the value an annotation text promises: one known flag, or (1.6.2) the OR of several, `/* FLAG_A | FLAG_B */`; null when a name is not known
function valueOfNames(names) {
    const known = new Map([...LITERAL_FLAGS, ...DECLARED]);
    let v = 0;
    for (const k of names.split(' | ')) { if (!known.has(k)) return null; v |= known.get(k); }
    return v;
}
// the inverse r1 token map: new spelling -> old spelling
const VAR_RE = new RegExp('(?<![\\w$])var (' + NAMES.join('|') + ')(?![\\w$])', 'g');
const oldOf = (t) => t.replace(/(?<![\w$.])(\d+) \/\* (FLAG_[A-Z_]+) \*\//g, (m, d, n) => (DECLARED.get(n) === Number(d) ? n : m))
    .replace(VAR_RE, (m, n) => 'let ' + n);

const models = new Map();
function model(text) {
    if (!models.has(text)) {
        const L = lex(text), b = bounds(L.code), liner = makeLiner(text), lines = new Map();
        for (const c of L.blocks) {
            const m = /^\/\* (FLAG_[A-Z_]+(?: \| FLAG_[A-Z_]+)*) \*\/$/.exec(c.text);
            if (m !== null) lines.set(c.line, (lines.get(c.line) || []).concat(m[1]));
        }
        models.set(text, { text, L, b, liner, code: L.code, tokenLines: [...lines.values()] });
    }
    return models.get(text);
}

// ---- the checks: each returns the FULL message list ----
function checkNoop(text, base) {
    // @CHECK noop
    return text === base ? ['no-op: equals the text it was derived from'] : [];
}
function b1(M) {
    // @CHECK b1
    const out = [];
    for (const c of M.L.blocks) {
        if (!/^\/\*+\s*FLAG[\s_-]*\w*(?:\s*\|\s*FLAG[\s_-]*\w*)*\s*\*+\/$/i.test(c.text)) continue;
        const m = /^\/\* (FLAG_[A-Z_]+(?: \| FLAG_[A-Z_]+)*) \*\/$/.exec(c.text);
        const lit = /(?<![\w$.])(0|[1-9]\d*) $/.exec(M.code.slice(M.code.lastIndexOf('\n', c.start) + 1, c.start));
        if (m === null || lit === null || valueOfNames(m[1]) === null) out.push('b1 L' + c.line + ': malformed annotation ' + c.text);
        else if (Number(lit[1]) !== valueOfNames(m[1])) out.push('b1 L' + c.line + ': ' + lit[1] + ' ' + c.text + ' != ' + valueOfNames(m[1]));
    }
    return out;
}
function b2(M) {
    // @CHECK b2
    const out = [], lines = M.text.split('\n'), decls = new Set();
    for (const m of M.code.matchAll(/(?<![\w$])FLAG_[\w$]*/g)) {
        const n = M.liner(m.index);
        if (DECL_LINES.includes(lines[n - 1])) decls.add(n); else out.push('b2 L' + n + ': bare ' + m[0]);
    }
    if (decls.size !== 12) out.push('b2 declaration lines ' + decls.size + ' != 12');
    return out;
}
function b3(M, edit) {
    // @CHECK b3
    const want = model(LIVE).tokenLines.map((l) => l.join('+')), got = M.tokenLines.map((l) => l.join('+'));
    if (edit !== undefined) {
        if (want[edit[0]] !== edit[1].join('+')) return ['b3 stale TOKEN_EDITS entry: LIVE #' + edit[0] + ' is ' + want[edit[0]]];
        if (edit[2].length === 0) want.splice(edit[0], 1); else want[edit[0]] = edit[2].join('+');
    }
    for (let i = 0; i < Math.max(want.length, got.length); i++) {
        if (want[i] !== got[i]) return ['b3 token line #' + i + ': ' + got[i] + ' != ' + want[i] + ' (' + got.length + ' lines, want ' + want.length + ')'];
    }
    return [];
}
function b4(M) {
    // @CHECK b4
    const kws = new Map(NAMES.map((n) => [n, []]));
    const add = (kw, idx) => {
        const ns = kw === 'function' ? [/^\s*([\w$]*)/.exec(M.code.slice(idx + kw.length, idx + 80))[1]] : declarators(M.code, idx);
        for (const n of ns) if (n !== 'defaultRegistry' && kws.has(n)) kws.get(n).push(kw);
    };
    for (const t of registryTokens(M.code, M.b)) add(t.kw, t.idx);
    for (const m of M.code.matchAll(/^(let|var|const|function)\s+defaultRegistry(?![\w$])/gm)) kws.get('defaultRegistry').push(m[1]);
    return NAMES.filter((n) => kws.get(n).join() !== 'var').map((n) => 'b4 ' + n + ' declared by [' + kws.get(n).join() + '] != [var]');
}
function checkText(text, edit) {
    const M = model(text);
    if (M.L.errs.length > 0 || M.b.err !== null) return M.L.errs.concat(M.b.err === null ? [] : [M.b.err]);
    return [].concat(b1(M), b2(M), b3(M, edit), b4(M));
}

// ---- the sources: add(name, text, base) and pair(name, anchor, replacement) ----
const TEXTS = [], PAIRS = [], BROKEN = [], INNER = {};   // INNER: anchors of the sources that replace without a pair
let ctx = '';   // the builder whose pairs are being recorded
const T45 = './45-soak-teeth.test.mjs', T51 = './51-version-zero-sentinel.test.mjs', T54 = './54-visit-anatomy.test.mjs',
    T63 = './63-lifecycle-boundary.test.mjs', T89 = './89-soak-scheduler.test.mjs';
const BUILD = {
    mustfail(add, pair) {
        for (const c of CONTROLS) {
            if (c.base !== 'tree' || (c.patches.length === 0 && c.arm === null)) continue;
            for (const p of c.patches) pair(c.name, p[0], p[1]);
            add(c.name, buildKernel(c).src, LIVE);
        }
    },
    async stage(add, pair) {
        const plain = await staged(() => loadEngine(KPATH, ''));
        add('', plain, LIVE);
        for (const n of STAGE_CONTROLS) add(n, await staged(() => loadEngine(KPATH, n)), plain);
        const src = read('./fixtures/b228/stage.mjs');
        const inner = run(recorded(slice(src, 'export function rep1(', 'const len = (n) =>', 'stage.mjs')
            + slice(src, 'const HIT = (n) =>', 'export const CONTROLS', 'stage.mjs'), 'return text.split(a).join(b);') + 'return { withHooks, L };',
        { REC: (a, b) => pair(ctx, a, b) });
        ctx = 'hooks'; inner.withHooks(LIVE);
        for (const n of Object.keys(inner.L)) { ctx = n; inner.L[n](LIVE); }
    },
    async instr(add, pair) {
        const strip = (r) => r.text.split(JSON.stringify(r.tag)).join('"TAG"');   // the tag alone makes two builds differ
        for (const kind of ['I', 'Ic', 'If']) {
            let plain = null;
            for (const ctl of ['', ...IMM_CONTROLS]) {
                let r = null; const disk = await staged(async () => { r = await loadInstr(KPATH, kind, ctl); });
                assert.equal(r.text, disk, 'loadInstr returns the text it loaded');
                if (ctl === '') plain = strip(r);
                add(kind + '/' + ctl, strip(r), ctl === '' ? LIVE : plain);
            }
        }
        const inner = instrInner(pair);
        ctx = 'I'; const s = inner.instr(LIVE, 'x', 's');
        ctx = 'Ic'; inner.addR1aCtr(inner.toC(s));
        ctx = 'If'; inner.instrF(LIVE, 'x');
        for (const n of Object.keys(inner.CTL)) { ctx = n; inner.CTL[n](LIVE); }
    },
    async zeroarm(add, pair) {
        const { ZA } = instrInner(pair);
        for (const n of Object.keys(ZA)) { ctx = n; ZA[n](LIVE); add(n, await staged(() => loadZeroArm(KPATH, n)), LIVE); }
    },
    b232(add, pair) {
        for (const n of Object.keys(MUT)) { for (const e of MUT[n]) pair(n, e.from, e.to); add(n, patch(LIVE, n), LIVE); }
    },
    'test/45'(add, pair) {
        const src = read(T45), stub = () => '';
        const rows = run(slice(src, 'const OW_DYING = ', "const OW_ENV = { SOAK_LANES: 'OWNER' };", T45) + slice(src, 'const RC_ROWS = [', '// History (b137 A4', T45)
            + slice(src, 'const A_SC_THUNK = ', "const SC_ENV = { SOAK_LANES: 'SCHEDULER' };", T45) + slice(src, "const MUT = '   // MUTANT ';", 'const shape = (c) =>', T45)
            + slice(src, 'const A_SNAP_EV = ', '// The frozen pre-C1 build', T45) + 'return [].concat(OW_ROWS, RC_ROWS, SC_ROWS, RESET_ROWS, CAP_ROWS, SNAP_ROWS);',
        { OW: stub, RC: stub, SC: stub, REG: stub, CAP: stub });
        for (const r of rows) {
            const pairs = Array.isArray(r[1]) ? r[1] : [[r[1], r[2]]];
            for (const p of pairs) pair(r[0], p[0], p[1]);
            add(r[0], patchAll(LIVE, pairs), LIVE);
        }
    },
    'test/51'(add) {
        const src = read(T51), consts = slice(src, 'const SKIPPED = ', 'function filler(', T51), base = derive(LIVE, { phase: 'zero', k: 3 }).text;
        const restOf = run(consts + slice(src, 'function restOf(', 'async function zeroRows(', T51) + 'return restOf;', { assert });
        add('rest', restOf(base, 3), base);
        INNER.rest = run('return ' + slice(src, "'var globalVersion = ' + (-k)", ";\n    assert.equal(occurrences(text, from)", T51) + ';', { k: 3 });
        const sites = run(consts + slice(src, 'const at = (site, to) =>', "    for (const k of KS) {\n        T.zero", T51)
            + slice(src, 'const defs = {', '        for (const [nm, text] of Object.entries(defs))', T51) + 'return { both, ...defs };', { TREE_SRC: LIVE, sitesOk: true });
        for (const n of Object.keys(sites)) add(n, sites[n], LIVE);
    },
    'test/54'(add) {
        const src = read(T54);
        const p = run(slice(src, 'const SPIN = "', 'assert.equal(typeof instrument(spinSrc)', T54) + 'return { spinSrc, stallSrc, STALL };', { assert, LIVE });
        add('spin', p.spinSrc, LIVE); add('stall', p.stallSrc, LIVE); INNER.stall = p.STALL;
        run(slice(src, 'const from = "            node.evalVersion', 'const r = await run(["--verify", "--engine", eng]);', T54),
            { assert, LIVE, tmpRoot: '', join: String, mkdtempSync: String, writeFileSync: (f, text) => add('gutted', text, LIVE) });
    },
    'test/63'(add) {
        const src = read(T63);
        const build = (start) => run(slice(src, 'const LC_ANCHOR = ', "const SRC = readFileSync(KPATH, 'utf8');", T63)
            + slice(src, 'assert.equal(SRC.split(LC_ANCHOR)', "const dir = mkdtempSync(join(tmpdir(), 'lite63-'));", T63) + 'return { s, LC_DECL };', { assert, SRC: LIVE, start });
        const plain = build(undefined);
        add('plain', plain.s, LIVE);
        add('start', build(7).s, plain.s);
        INNER.start = plain.LC_DECL;
    },
    'test/89'(add, pair) {
        const p = run(slice(read(T89), "const ANCHOR = '", "describe('MUTANT: thunkgen", T89) + 'return [ANCHOR, REPL];', {});
        pair('thunkgen', p[0], p[1]);
        add('thunkgen', patchAll(LIVE, [p]), LIVE);
    },
    nearwrap(add) { for (const phase of ['sign', 'zero']) add(phase, derive(LIVE, { phase, k: 8 }).text, LIVE); },
};
// the text a loader wrote: the one <tmp>/*/Signal.js of an own TMPDIR
const ROOT = mkdtempSync(join(tmpdir(), 'ls141-'));
async function staged(load) {
    const dir = mkdtempSync(join(ROOT, 'd-')), prev = process.env.TMPDIR;
    process.env.TMPDIR = dir;
    try { await load(); } finally { if (prev === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prev; }
    const made = readdirSync(dir);
    assert.equal(made.length, 1, 'the loader staged exactly one kernel under TMPDIR');
    return readFileSync(join(dir, made[0], 'Signal.js'), 'utf8');
}
// the builders of instr.mjs, reporting every [anchor, replacement] they apply (after REMAP)
function instrInner(pair) {
    const src = read('./fixtures/b228/instr.mjs');
    return run(recorded(slice(src, 'const ARMS = [', 'export const IMM_CONTROLS', 'instr.mjs') + slice(src, 'const toC = ', 'export const plainPs', 'instr.mjs')
        + slice(src, 'const ZA = {', 'globalThis.__B230I.hit.ZEROARM = 0;', 'instr.mjs'), 'return want === 0 ? s : s.split(a).join(b);')
        + 'return { instr, addR1aCtr, instrF, toC, CTL, ZA };', { REC: (a, b) => pair(ctx, a, b) });
}
// module text -> function-body text whose count-checked replacer reports the pair it applied
function recorded(code, ret) {
    if (count(code, ret) !== 1) throw new Error('slice marker x' + count(code, ret) + ': ' + JSON.stringify(ret));
    return code.replace(/^export /gm, '').replace(ret, () => 'if (n !== 0) REC(a, b); ' + ret);
}
try {
    for (const src of Object.keys(BUILD)) {
        try {
            await BUILD[src]((name, text, base) => TEXTS.push({ src, name: src + ' ' + name, text, base }),
                (name, from, to) => PAIRS.push({ src, name: src + ' ' + name, from, to }));
        } catch (e) { BROKEN.push(src + ': ' + e.message); }
    }
} finally { rmSync(ROOT, { recursive: true, force: true }); }

const none = (list, id) => assert.deepEqual(list, [], id + ': ' + list.length + ' messages\n' + list.join('\n'));
const prefixed = (t, list) => list.map((m) => t.name + ': ' + m);

test('141 A0: LIVE is clean; the flag table and the 51 names agree with LIVE and with test/140', () => {
    none(checkText(LIVE), 'LIVE');
    assert.equal(DECL_LINES.length, 12);
    assert.deepEqual(Object.fromEntries(DECLARED), TABLE);
    const M = model(LIVE);
    assert.equal(M.tokenLines.length, 107, 'lines of LIVE that hold an annotated token');   // F-GL-1 B23: 83 -> 87 (call line + 3 runQueuedOwners lines); 1.6.2: 87 -> 100 -> 102 (rerunCleanupComputed's flag clear, throwNotRunnable); rungc-163: 102 -> 104 (the two leaf tests); rungc-split: 104 -> 103 (tryLeafDispose's one test, disposeStale's FLAG_DYING moved off dispose(api)'s line); fix171: 103 -> 105 (resetWalk's two FLAG_DYING tests); land163: 105 -> 107 (the FLAG_SIGNAL tests of boxSet and snapshot())
    const vars = registryTokens(M.code, M.b).filter((t) => t.kw === 'var').flatMap((t) => declarators(M.code, t.idx));
    assert.deepEqual(vars.concat('defaultRegistry'), NAMES);
    const t140 = './140-registry-var-pins.test.mjs';
    assert.deepEqual(run(slice(read(t140), 'const NAMES = (', 'const MULTI = ', t140) + 'return NAMES;', {}).concat('defaultRegistry'), NAMES);
});

test('141 A1: every source builds and yields its pinned number of texts and pairs', () => {
    none(BROKEN, 'sources');
    const got = {};
    for (const s of Object.keys(BUILD)) got[s] = [TEXTS.filter((t) => t.src === s).length, PAIRS.filter((p) => p.src === s).length];
    if (PRINT) console.log('CENSUS ' + JSON.stringify(got));
    assert.deepEqual(got, CENSUS);
    assert.equal(new Set(TEXTS.map((t) => t.name)).size, TEXTS.length, 'text names are unique');
});

test('141 A2: no text equals the text it was derived from, no replacement equals its anchor', () => {
    none(TEXTS.flatMap((t) => prefixed(t, checkNoop(t.text, t.base))), 'texts');
    none(PAIRS.flatMap((p) => prefixed(p, checkNoop(p.to, p.from))), 'pairs');
    none(TEXTS.filter((t) => t.text === LIVE).map((t) => t.name), 'texts equal to LIVE');
});

test('141 A3: the exempt frozen-kernel texts exist exactly once; the frozen-base controls are the named nine', () => {
    none(EXEMPT.filter((e) => count(read(e[0]), e[1]) !== 1).map((e) => e[0] + ' x' + count(read(e[0]), e[1]) + ': ' + e[1] + ' (' + e[2] + ')'), 'exempt');
    assert.deepEqual(CONTROLS.filter((c) => c.base !== 'tree' && (c.patches.length > 0 || c.arm !== null)).map((c) => c.name), EXEMPT_CONTROLS);
    const names = new Set(TEXTS.map((t) => t.name));
    none(Object.keys(TOKEN_EDITS).filter((n) => !names.has(n)), 'TOKEN_EDITS names no emitted text');
});

for (const src of Object.keys(CENSUS)) {
    test('141 B ' + src + ': its ' + CENSUS[src][0] + ' texts pass b1 b2 b3 b4', () => {
        const texts = TEXTS.filter((t) => t.src === src);
        none(texts.flatMap((t) => prefixed(t, checkText(t.text, TOKEN_EDITS[t.name]))), src);
        assert.equal(texts.length, CENSUS[src][0], src + ' texts');
    });
}

test('141 C1: every r1 anchor matches LIVE in the new spelling and the frozen fixture in the old one, never the reverse', () => {
    const zero = (text) => derive(text, { phase: 'zero', k: 3 }).text;
    const list = PAIRS.map((p) => [p.name, p.from]).concat([['test/51 rest', INNER.rest], ['test/54 stall', INNER.stall], ['test/63 start', INNER.start]],
        REWRITES.filter((r) => r.lhsFrozen !== undefined).map((r) => ['nearwrap ' + r.counter, r.anchor]));
    const got = {}, want = {}, nth = {};
    for (const [name, anchor] of list) {
        const old = oldOf(String(anchor));
        if (old === anchor) continue;
        const id = name + '#' + (nth[name] = (nth[name] || 0) + 1);
        const [live, frozen] = name === 'test/51 rest' ? [zero(LIVE), zero(FIXTURE)] : [LIVE, FIXTURE];
        got[id] = { live: [count(live, anchor), count(live, old)], fixture: [count(frozen, anchor), count(frozen, old)] };
    }
    if (PRINT) for (const id of Object.keys(got)) console.log('ANCHORS ' + id + ' live new/old ' + got[id].live + ' fixture new/old ' + got[id].fixture);
    for (const id of Object.keys(ANCHORS)) want[id] = { live: [ANCHORS[id][0], 0], fixture: [0, ANCHORS[id][1]] };
    assert.deepEqual(got, want);
    for (const r of REWRITES.filter((x) => x.lhsFrozen !== undefined)) assert.equal(oldOf(r.anchor), r.lhsFrozen + ' = ' + r.init + ';', r.counter);
});

test('141 C2: a live-anchored patch on headpatched, and a headpatched one on LIVE, is a stale anchor', () => {
    const by = (n) => CONTROLS.find((c) => c.name === n).patches;
    assert.throws(() => patchAll(HP, by('T-SC-wedge')), /stale anchor: 0 matches/);
    assert.throws(() => patchAll(LIVE, by('T-sever')), /stale anchor: 0 matches/);
});

// ---- nearwrap ----
const S = 2147483640, F0 = 4294967288;   // k = 8: 2^31 - 8, 2^32 - 8
const ORDER = { LIVE: ['globalVersion', 'batchEpoch', 'nodeSeq', 'statTotalAllocations', 'statTotalDisposals', 'gen'],
    HP: ['globalVersion', 'batchEpoch', 'nodeSeq', 'evalCount', 'statTotalAllocations', 'statTotalDisposals', 'gen'] };
const START = { LIVE: { sign: [S, S, S, S, S, S], zero: [-8, -8, -8, F0, F0, -8] },
    HP: { sign: [S, S, S, S, S, S, S], zero: [-8, -8, -8, F0, F0, F0, F0] } };
const INIT = { ...Object.fromEntries(FIVE), evalCount: '0', gen: '0' };
const initText = (kernel, counter, value) => (counter === 'gen' ? 'this.gen' : (kernel === 'LIVE' ? 'var ' : 'let ') + counter) + ' = ' + value + ';';
const EVAL = '\nlet evalCount = 0;\nevalCount++;\n';

test('141 D1: nearwrap refuses LIVE with one counter in `let`, or with a second, frozen initializer; evalCount alone is exempt', () => {
    const opts = { phase: 'sign', k: 8 };
    for (const [n, init] of FIVE) {
        const neu = 'var ' + n + ' = ' + init + ';', old = 'let ' + n + ' = ' + init + ';';
        assert.equal(count(LIVE, neu), 1, neu);
        assert.throws(() => derive(LIVE.replace(neu, () => old), opts), (e) => /^NEARWRAP: mixed spelling: /.test(e.message) && e.message.endsWith(' and let ' + n), n);
        assert.throws(() => derive(LIVE + '\n' + old + '\n', opts), (e) => e.message.startsWith('NEARWRAP: stale anchor: 2 matches: ')
            && e.message.endsWith('(both spellings: 1 live, 1 frozen "let ' + n + '")'), n);
    }
    assert.deepEqual(derive(LIVE + EVAL, opts).rewrites.map((r) => r.counter), ORDER.HP);
    assert.throws(() => derive(LIVE + EVAL.replace('let', 'var'), opts), /NEARWRAP: stale census: evalCount appears/);
});

test('141 D2 E: nearwrap rewrites 6 counters of LIVE (`var`) and 7 of headpatched (`let`), in order, on the lines it reports', () => {
    for (const [kernel, src, phase] of [['LIVE', LIVE, 'sign'], ['LIVE', LIVE, 'zero'], ['HP', HP, 'sign'], ['HP', HP, 'zero']]) {
        const d = derive(src, { phase, k: 8 }), neu = d.text.split('\n'), old = src.split('\n');
        assert.equal(neu.length, old.length);
        const want = ORDER[kernel].map((counter, i) => {
            const start = START[kernel][phase][i], text = initText(kernel, counter, start);
            const hits = neu.map((l, k) => (l.includes(text) ? k : -1)).filter((k) => k >= 0);
            assert.equal(hits.length, 1, kernel + ' ' + phase + ' ' + text);
            assert.ok(old[hits[0]].includes(initText(kernel, counter, INIT[counter])), kernel + ' L' + (hits[0] + 1) + ' holds the old initializer of ' + counter);
            return [counter, hits[0] + 1, INIT[counter], String(start)];
        });
        assert.deepEqual(d.rewrites.map((r) => [r.counter, r.line, r.from, r.to]), want, kernel + ' ' + phase);
    }
});

// ---- F: the checks have teeth ----
// plant on LIVE: `from` must occur exactly n times; the first one is replaced. L = its line, i = its token line.
function plant(from, to, n = 1) {
    assert.equal(count(LIVE, from), n, 'plant: ' + from);
    const L = makeLiner(LIVE)(LIVE.indexOf(from)), lines = LIVE.split('\n').slice(0, L - 1);
    return { text: LIVE.replace(from, () => to), L, i: lines.filter((l) => /\d \/\* FLAG_[A-Z_]+(?: \| FLAG_[A-Z_]+)* \*\//.test(l)).length };
}
const THUNK = 'node.gen === gen && (node.flags & 2 /* FLAG_EFFECT */) !== 0';
const b3msg = (p, got, lines = 107) => 'b3 token line #' + p.i + ': ' + got + ' != FLAG_EFFECT (' + lines + ' lines, want 107)';

test('141 F1: a wrong decimal, a wrong name, both, and a misshapen annotation are red', () => {
    let p = plant(THUNK, THUNK.replace('2 /*', '4 /*'));
    assert.deepEqual(checkText(p.text), ['b1 L' + p.L + ': 4 /* FLAG_EFFECT */ != 2']);
    p = plant(THUNK, THUNK.replace('FLAG_EFFECT', 'FLAG_QUEUED'));
    assert.deepEqual(checkText(p.text), ['b1 L' + p.L + ': 2 /* FLAG_QUEUED */ != 4', b3msg(p, 'FLAG_QUEUED')]);
    p = plant(THUNK, THUNK.replace('2 /* FLAG_EFFECT', '4 /* FLAG_QUEUED'));
    assert.deepEqual(checkText(p.text), [b3msg(p, 'FLAG_QUEUED')]);
    for (const [from, to] of [['/* FLAG_EFFECT */', '/*FLAG_EFFECT*/'], ['/* FLAG_EFFECT */', '/* flag_effect */'], ['2 /*', '2/*'], ['2 /*', '0x2 /*'], ['FLAG_EFFECT', 'FLAG_EFFECTS']]) {
        p = plant(THUNK, THUNK.replace(from, to));
        const c = /\/\*.*\*\//.exec(THUNK.replace(from, to))[0];
        assert.equal(checkText(p.text)[0], 'b1 L' + p.L + ': malformed annotation ' + c);
    }
});

test('141 F2: a bare FLAG_ name, a changed declaration line, a dropped token and a moved token are red', () => {
    let p = plant(THUNK, THUNK.replace('2 /* FLAG_EFFECT */', 'FLAG_EFFECT'));
    const next = model(LIVE).tokenLines[p.i + 1].join('+');
    assert.deepEqual(checkText(p.text), ['b2 L' + p.L + ': bare FLAG_EFFECT', b3msg(p, next, 106)]);
    p = plant(THUNK, THUNK.replace('2 /* FLAG_EFFECT */', '2'));
    assert.deepEqual(checkText(p.text), [b3msg(p, next, 106)]);
    p = plant(THUNK, THUNK.replace('!== 0', '!== 0 /* x */ && 2 /* FLAG_EFFECT */'));
    assert.deepEqual(checkText(p.text), [b3msg(p, 'FLAG_EFFECT+FLAG_EFFECT')]);
    // the last token line: throwNotRunnable's kind test (#106 since land163, #104 since fix171, #102 since rungc-split, #103 on 51f142ea, #101 before, LEDGER #94; before it dyingNode's #99, until 1.6.1 runQueuedOwners' catch QUEUED clear)
    p = plant('(node.flags & 1 /* FLAG_COMPUTED */) === 0) throw', '(node.flags & 1) === 0) throw');
    assert.deepEqual(checkText(p.text), ['b3 token line #106: undefined != FLAG_COMPUTED (106 lines, want 107)']);
    p = plant('const FLAG_QUEUED = 1 << 2;', 'const FLAG_QUEUED = 1 << 3;');
    assert.deepEqual(checkText(p.text), ['b2 L' + p.L + ': bare FLAG_QUEUED', 'b2 declaration lines 11 != 12']);
});

test('141 F2b: the 1.6.2 spellings: a wrong FLAG_DYING or combined value, an unknown part and a dropped part are red', () => {
    const D = 'node === undefined || node.flags !== 256 /* FLAG_DYING */', K = 'n.flags & 264 /* FLAG_COMPUTING | FLAG_DYING */';
    let p = plant(D, D.replace('256', '512'));
    assert.deepEqual(checkText(p.text), ['b1 L' + p.L + ': 512 /* FLAG_DYING */ != 256']);
    p = plant(K, K.replace('264', '256'));
    assert.deepEqual(checkText(p.text), ['b1 L' + p.L + ': 256 /* FLAG_COMPUTING | FLAG_DYING */ != 264']);
    p = plant(K, K.replace('FLAG_DYING', 'FLAG_NOPE'));
    assert.equal(checkText(p.text)[0], 'b1 L' + p.L + ': malformed annotation /* FLAG_COMPUTING | FLAG_NOPE */');
    p = plant(K, K.replace('264 /* FLAG_COMPUTING | FLAG_DYING */', '8 /* FLAG_COMPUTING */'));
    assert.deepEqual(checkText(p.text), ['b3 token line #' + p.i + ': FLAG_COMPUTING != FLAG_COMPUTING | FLAG_DYING (107 lines, want 107)']);
    const V = 'dyingCount = 0, tdWalks = 0,';
    assert.deepEqual(checkText(plant(V, 'dyingCount = 0,').text), ['b4 tdWalks declared by [] != [var]']);
});

test('141 F3: `let`, a missing and a doubled declaration of an r1 binding are red', () => {
    for (const [n, from] of [['globalVersion', 'var globalVersion = 1;'], ['defaultRegistry', 'var defaultRegistry = createRegistry();']]) {
        assert.deepEqual(checkText(plant(from, from.replace('var', 'let')).text), ['b4 ' + n + ' declared by [let] != [var]']);
        assert.deepEqual(checkText(plant(from, '').text), ['b4 ' + n + ' declared by [] != [var]']);
        assert.deepEqual(checkText(plant(from, from + '\n' + from).text), ['b4 ' + n + ' declared by [var,var] != [var]']);
    }
});

test('141 F4: a no-op text, an unused or wrong token edit and a text the lexer refuses are red', () => {
    assert.deepEqual(checkNoop(LIVE, LIVE), ['no-op: equals the text it was derived from']);
    assert.deepEqual(checkNoop(LIVE + '\n', LIVE), []);
    assert.deepEqual(checkText(LIVE, IF_TAIL), ['b3 token line #54: FLAG_QUEUED != FLAG_QUEUED+FLAG_QUEUED (107 lines, want 107)']);
    assert.deepEqual(checkText(LIVE, [55, IF_TAIL[1], IF_TAIL[2]]), ['b3 stale TOKEN_EDITS entry: LIVE #55 is FLAG_COMPUTING']);
    // the removed-line form: unused, used on the right text, used on a text that lost another line, stale
    const at84 = 'b3 token line #84: FLAG_DYING != FLAG_COMPUTED | FLAG_EFFECT | FLAG_DYING (107 lines, want 106)';   // rungc-split: the next line is the 1.6.2 three-flag test
    assert.deepEqual(checkText(LIVE, STALE_LINE), [at84]);
    const gone = 'node.flags === 256 /* FLAG_DYING */ && tdWalks === 0';
    assert.deepEqual(checkText(plant(gone, 'node.flags === 256 && tdWalks === 0').text, STALE_LINE), []);
    assert.deepEqual(checkText(plant(THUNK, THUNK.replace('2 /* FLAG_EFFECT */', '2')).text, STALE_LINE),
        ['b3 token line #82: FLAG_COMPUTING | FLAG_DYING != FLAG_EFFECT (106 lines, want 106)']);
    assert.deepEqual(checkText(LIVE, [83, ['FLAG_DYING'], []]), ['b3 stale TOKEN_EDITS entry: LIVE #83 is FLAG_COMPUTING | FLAG_DYING']);
    const p = plant('var globalVersion = 1;', 'var globalVersion = 1 / 1;');
    assert.deepEqual(checkText(p.text), ['LEX L' + p.L + ': slash']);
});
