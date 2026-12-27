// 140 -- registry bindings are `var`, pinned (LiteSignal 1.6.1 r1 var / FLAG unit, rule R-7 (a)-(f)).
// A source-reading test: the kernel is READ as text, never imported. Kernel: LITE_SIGNAL_KERNEL (absolute path to a
// Signal.js), default ../Signal.js (same convention as test/65). Every expected list below is a literal derived from the
// row sheet (G-ROWS / PLAN-G), never copied from a run; the one exception is the CTL histogram (row 17, see there).
// Registry scope = brace depth 1 inside the createRegistry bounds AND paren depth 0, on the lexed code (comments,
// strings and template text blanked) -- registryTokens() of lex.mjs; never an indent rule.
// Each rule lives in its own function whose first body line is the anchor `// @RULE R7-x` (a mutant battery replaces
// that one line to switch the rule off).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lex, bounds, registryTokens, declarators, makeLiner } from './fixtures/r1/lex.mjs';

const KPATH = process.env.LITE_SIGNAL_KERNEL ?? fileURLToPath(new URL('../Signal.js', import.meta.url));
const TEXT = readFileSync(KPATH, 'utf8');
const FIXTURE = readFileSync(fileURLToPath(new URL('./fixtures/Signal-29731ff9.js', import.meta.url)), 'utf8');

// ---- pins: the 50 registry names in declaration order (ref/mk-target.py NAMES, verbatim, + the re-pins below), the const count ----
// F-LATE-1 re-pin (1.6.1, LEDGER #132 / #70, landed 04a4fde3): `var cascadeBatch` declared last (after runQueuedOwners) is name #40;
// every var count +1 (41 in the bounds, 42 in the file). The const count and the CTL histogram do not move (flushShielded is a
// function, no rule counts it: R7-e only checks names in NAMES).
// F-LATE-2 re-pin (1.6.1, LEDGER #143, 28c9a628): `var walkDebt` is the 2nd var at MODULE scope, not a registry name: the file count
// 42 -> 43; NAMES, the 41 in the bounds and the const count do not move.
// 1.6.2 re-pin (dispose redesign, LEDGER #70, 4f6a61f2): `var dyingHead = null, dyingCount = 0, tdWalks = 0, tdSeq = 0;` declared after cascadeBatch: names #41 .. #44,
// one more `var` keyword (42 in the bounds). At module scope walkDebt is gone and `var tdOpen = 0, tdFresh = 0, tdBudget = 0;` is new: 44 in the file.
// Rule R7-b reads EVERY declarator of a statement since then; one `var` with several names stays refused, except the one statement MULTI names.
// land163 re-pin (1.6.3, 87834874, 2026-12-27): `var seg = null;` after freeNodeHead is name #3 (every later name moves one place down) and stands
// where `const linkPool = [];` stood: const 19 -> 18. `var nodePoolLen;`, `var linkPoolLen;`, `var segN;`, `var segCap;` are declared last, after tdSeq:
// #46 .. #49. Five more `var` keywords: 47 in the bounds, 49 in the file. Second count: python by the 4-space indent, the same 50 names in order.
const NAMES = ('currentNodesCapacity currentLinkCapacity freeNodeHead seg freeLinkHead activeNodes activeLinks statSignals '
    + 'statComputeds statEffects statTotalAllocations statTotalDisposals statPoolGrowths activeQueue activeQueueLen '
    + 'isQueueA globalVersion batchEpoch currentObserver currentOwner activeObserverCurrentDep batchDepth cursorDepth '
    + 'pinnedHead scopeDepth nodeSeq lifecycleCount isFlushing flushErrorCount mutationHook hookDepth hookTop '
    + 'skipPreRunCleanup staleDoneId staleRepulls disposeDepth resetFail fixLen scopePinHead armDepth flushCur '
    + 'cascadeBatch dyingHead dyingCount tdWalks tdSeq nodePoolLen linkPoolLen segN segCap').split(' ');
const MULTI = 'dyingHead dyingCount tdWalks tdSeq';
const MODULE_VARS = ['defaultRegistry', 'tdOpen', 'tdFresh', 'tdBudget'];
const CONST_PIN = 18;
const DECL = 'var defaultRegistry = createRegistry();';
const NAME_SET = new Set(NAMES);

// ---- shared (not a rule): the model of a text ----
function nameAfter(code, from) {
    const re = /\s*\*?\s*([\w$]+)/y;
    re.lastIndex = from;
    const m = re.exec(code);
    return m === null ? '' : m[1];
}
function model(text) {
    const L = lex(text);
    const liner = makeLiner(text);
    const b = bounds(L.code);
    const toks = b.err === null ? registryTokens(L.code, b) : [];
    for (const t of toks) { t.line = liner(t.idx); t.name = nameAfter(L.code, t.idx + t.kw.length); }
    return { L, liner, b, toks, code: L.code };
}
// a depth-0 comma before the `;` of the statement that starts at idx
function hasTopComma(code, idx, end) {
    let d = 0;
    for (let k = idx; k < end; k++) {
        const c = code[k];
        if (c === '(' || c === '[' || c === '{') d++;
        else if (c === ')' || c === ']' || c === '}') d--;
        else if (d === 0 && c === ';') return false;
        else if (d === 0 && c === ',') return true;
    }
    return false;
}

// ---- rule R7-a: no `let` at registry scope ----
function ruleA(M) {
    // @RULE R7-a
    const out = [];
    for (const t of M.toks) if (t.kw === 'let') out.push('R7-a L' + t.line + ': registry let ' + t.name);
    return out;
}

// ---- rule R7-b: the registry var names are exactly NAMES, in order; no multi-declarator but MULTI ----
function ruleB(M) {
    // @RULE R7-b
    const out = [];
    const got = M.toks.filter((t) => t.kw === 'var').flatMap((t) => declarators(M.code, t.idx));
    const n = Math.max(got.length, NAMES.length);
    for (let i = 0; i < n; i++) {
        if (got[i] !== NAMES[i]) {
            out.push('R7-b registry var: ' + got.length + ' names, #' + i + ' ' + got[i] + ' != ' + NAMES[i]);
            break;
        }
    }
    for (const t of M.toks) {
        if ((t.kw === 'var' || t.kw === 'let') && hasTopComma(M.code, t.idx, M.b.end) &&
            !(t.kw === 'var' && declarators(M.code, t.idx).join(' ') === MULTI)) {
            out.push('R7-b L' + t.line + ': multi-declarator');
        }
    }
    return out;
}

// ---- rule R7-c: `var defaultRegistry = createRegistry();` exactly once at column 0; no column-0 let ----
function ruleC(M) {
    // @RULE R7-c
    const out = [];
    const k = (M.code.match(/^var defaultRegistry = createRegistry\(\);/gm) || []).length;
    if (k !== 1) out.push('R7-c "' + DECL + '" x' + k + ' != 1');
    const re = /^let\s/gm;
    let m;
    while ((m = re.exec(M.code)) !== null) out.push('R7-c L' + M.liner(m.index) + ': column-0 let');
    return out;
}

// ---- rule R7-d: the registry const count is pinned ----
function ruleD(M) {
    // @RULE R7-d
    const out = [];
    const k = M.toks.filter((t) => t.kw === 'const').length;
    if (k !== CONST_PIN) out.push('R7-d registry const ' + k + ' != ' + CONST_PIN);
    return out;
}

// ---- rule R7-e: no function declaration named like a pinned var ----
function ruleE(M) {
    // @RULE R7-e
    const hits = [];
    for (const t of M.toks) {
        if (t.kw === 'function' && NAME_SET.has(t.name)) hits.push({ line: t.line, name: t.name });
    }
    const re = /^(?:export\s+)?(?:async\s+)?function\s*\*?\s*defaultRegistry\b/gm;
    let m;
    while ((m = re.exec(M.code)) !== null) hits.push({ line: M.liner(m.index), name: 'defaultRegistry' });
    hits.sort((p, q) => p.line - q.line);
    return hits.map((h) => 'R7-e L' + h.line + ': function ' + h.name + ' shadows a pinned var');
}

// ---- rule R7-f: the `var` keyword count (masked code; 47 inside the createRegistry bounds at any depth, 49 in the file) ----
const VAR_IN_PIN = 47;
const VAR_FILE_PIN = 49;
const VAR_RE = /(?<![\w$])var(?![\w$])/g;
function varCounts(M) {
    const n = (s) => (s.match(VAR_RE) || []).length;
    return { inB: n(M.code.slice(M.b.start, M.b.end + 1)), all: n(M.code) };
}
function ruleF(M) {
    // @RULE R7-f
    const out = [];
    const c = varCounts(M);
    if (c.inB !== VAR_IN_PIN) out.push('R7-f var keyword in the createRegistry bounds: ' + c.inB + ' != ' + VAR_IN_PIN);
    if (c.all !== VAR_FILE_PIN) out.push('R7-f var keyword in the file: ' + c.all + ' != ' + VAR_FILE_PIN);
    return out;
}

// ---- the checker: FULL ordered list; LEX / BOUNDS errors are fail-closed ----
function checkBindings(text) {
    const M = model(text);
    if (M.L.errs.length > 0 || M.b.err !== null) return M.L.errs.concat(M.b.err === null ? [] : [M.b.err]);
    return [].concat(ruleA(M), ruleB(M), ruleC(M), ruleD(M), ruleE(M), ruleF(M));
}

// ---- row helpers ----
function check(list, expected, id) {
    assert.deepEqual(list, expected, id + ': ' + list.length + ' messages\n' + list.join('\n'));
}
// edits: [{ at, len, expect, to }], each count-checked (the slice must equal `expect`).
function mutate(text, edits, id) {
    let t = text;
    for (const e of edits.slice().sort((p, q) => q.at - p.at)) {
        if (t.slice(e.at, e.at + e.len) !== e.expect) throw new Error('stale selector ' + id);
        t = t.slice(0, e.at) + e.to + t.slice(e.at + e.len);
    }
    return t;
}
// the unique registry-scope `var <name>` token (stale selector when absent or not unique)
function varSite(text, name, id) {
    const M = model(text);
    const c = M.toks.filter((t) => t.kw === 'var' && t.name === name);
    if (c.length !== 1) throw new Error('stale selector ' + id);
    const nl = text.indexOf('\n', c[0].idx);
    if (nl < 0) throw new Error('stale selector ' + id);
    return { M, t: c[0], nl };
}
// insert `line` (no newline) as a new line right after the unique `var flushCur` line; L = the new line's number
function afterFlushCur(text, line, id) {
    const s = varSite(text, 'flushCur', id);
    return { text: mutate(text, [{ at: s.nl + 1, len: 0, expect: '', to: line + '\n' }], id), L: s.t.line + 1 };
}
// the unique column-0 DECL line (stale selector when absent or not unique)
function declSite(text, id) {
    const at = text.indexOf('\n' + DECL + '\n') + 1;
    if (at === 0 || text.indexOf('\n' + DECL + '\n', at) >= 0) throw new Error('stale selector ' + id);
    return { at, line: makeLiner(text)(at) };
}
const hist = (list) => {
    const h = {};
    for (const s of list) {
        const k = /^(R7-[a-f]|LEX|BOUNDS)/.exec(s)[1];
        h[k] = (h[k] || 0) + 1;
    }
    return h;
};

// 1
test('140 A2-live: checkBindings(kernel) is [] ; 50 var names == NAMES, 18 const, lex errs 0', () => {
    check(checkBindings(TEXT), [], 'checkBindings');   // first: a red base prints the full list
    const M = model(TEXT);
    assert.equal(M.code.length, TEXT.length, 'code.length === text.length');
    assert.deepEqual(M.L.errs, [], 'lex errs');
    assert.equal(M.b.err, null, 'bounds');
    assert.deepEqual(M.toks.filter((t) => t.kw === 'var').flatMap((t) => declarators(M.code, t.idx)), NAMES, 'registry var names');
    assert.deepEqual([...M.code.matchAll(/^var(?![\w$])/gm)].flatMap((m) => declarators(M.code, m.index)), MODULE_VARS, 'module-scope var names');
    assert.equal(M.toks.filter((t) => t.kw === 'const').length, 18, 'registry const count');
    assert.deepEqual(varCounts(M), { inB: 47, all: 49 }, 'var keyword counts');
});

// 2
test('140 MF-h: var globalVersion -> let globalVersion', () => {
    const s = varSite(TEXT, 'globalVersion', 'MF-h');
    const text = mutate(TEXT, [{ at: s.t.idx, len: 3, expect: 'var', to: 'let' }], 'MF-h');
    check(checkBindings(text), [
        'R7-a L' + s.t.line + ': registry let globalVersion',
        'R7-b registry var: 49 names, #16 batchEpoch != globalVersion',
        'R7-f var keyword in the createRegistry bounds: 46 != 47',
        'R7-f var keyword in the file: 48 != 49',
    ], 'MF-h');
});

// 3
test('140 MF-i: var defaultRegistry -> let defaultRegistry', () => {
    const s = declSite(TEXT, 'MF-i');
    const text = mutate(TEXT, [{ at: s.at, len: 3, expect: 'var', to: 'let' }], 'MF-i');
    check(checkBindings(text), [
        'R7-c "var defaultRegistry = createRegistry();" x0 != 1',
        'R7-c L' + s.line + ': column-0 let',
        'R7-f var keyword in the file: 48 != 49',
    ], 'MF-i');
    check(checkBindings(TEXT + '\n' + DECL + '\n'), [
        'R7-c "var defaultRegistry = createRegistry();" x2 != 1',
        'R7-f var keyword in the file: 50 != 49',
    ], 'MF-i DECL x2');
});

// 4
test('140 MF-j: a registry-scope `let zz41` line added after var flushCur', () => {
    const r = afterFlushCur(TEXT, '    let zz41 = 0;', 'MF-j');
    check(checkBindings(r.text), ['R7-a L' + r.L + ': registry let zz41'], 'MF-j');
});

// 5
test('140 MF-j2: a registry-scope `var zz41` line added after var flushCur', () => {
    const r = afterFlushCur(TEXT, '    var zz41 = 0;', 'MF-j2');
    check(checkBindings(r.text), [
        'R7-b registry var: 51 names, #41 zz41 != cascadeBatch',
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'MF-j2');
});

// 6
test('140 MF-j3: var flushCur ...; -> var flushCur ..., zz = 0; (multi-declarator)', () => {
    const s = varSite(TEXT, 'flushCur', 'MF-j3');
    const semi = s.M.code.indexOf(';', s.t.idx);
    if (semi < 0 || semi > s.nl) throw new Error('stale selector MF-j3');
    const text = mutate(TEXT, [{ at: semi, len: 1, expect: ';', to: ', zz = 0;' }], 'MF-j3');
    check(checkBindings(text), ['R7-b registry var: 51 names, #41 zz != cascadeBatch', 'R7-b L' + s.t.line + ': multi-declarator'], 'MF-j3');
    const r7 = afterFlushCur(TEXT, '    let zza = 0, zzb = 1;', 'MF-j3');
    check(checkBindings(r7.text), ['R7-a L' + r7.L + ': registry let zza', 'R7-b L' + r7.L + ': multi-declarator'], 'MF-j3 let a, b');
});

// 6b (1.6.2)
test('140 MF-j4: the one multi-declarator statement, changed: a name more, a name less, two swapped, `let`', () => {
    const g = varSite(TEXT, 'dyingHead', 'MF-j4');
    const stmt = 'var dyingHead = null, dyingCount = 0, tdWalks = 0, tdSeq = 0;';
    const to = (s) => checkBindings(mutate(TEXT, [{ at: g.t.idx, len: stmt.length, expect: stmt, to: s }], 'MF-j4'));
    const multi = 'R7-b L' + g.t.line + ': multi-declarator';
    check(to(stmt.replace(';', ', zz = 0;')), ['R7-b registry var: 51 names, #46 zz != nodePoolLen', multi], 'MF-j4 a name more');
    check(to('var dyingHead = null, dyingCount = 0, tdWalks = 0;'), ['R7-b registry var: 49 names, #45 nodePoolLen != tdSeq', multi], 'MF-j4 a name less');
    check(to('var dyingHead = null, dyingCount = 0, tdSeq = 0, tdWalks = 0;'), ['R7-b registry var: 50 names, #44 tdSeq != tdWalks', multi], 'MF-j4 swapped');
    check(to(stmt.replace('var', 'let')), ['R7-a L' + g.t.line + ': registry let dyingHead', 'R7-b registry var: 46 names, #42 nodePoolLen != dyingHead', multi,
        'R7-f var keyword in the createRegistry bounds: 46 != 47', 'R7-f var keyword in the file: 48 != 49'], 'MF-j4 let');
    assert.deepEqual(declarators('var a = f(1, 2), b = [3, 4], c = { d: 5, e: 6 }, g; var h;', 0), ['a', 'b', 'c', 'g'], 'declarators');
});

// 7
test('140 MF-k: a registry-scope `function flushCur() {}` line added', () => {
    const r = afterFlushCur(TEXT, '    function flushCur() {}', 'MF-k');
    check(checkBindings(r.text), ['R7-e L' + r.L + ': function flushCur shadows a pinned var'], 'MF-k');
});

// 8
test('140 MF-k2: a column-0 `function defaultRegistry() {}` line added at module scope', () => {
    const s = declSite(TEXT, 'MF-k2');
    const at = s.at + DECL.length + 1;
    const text = mutate(TEXT, [{ at, len: 0, expect: '', to: 'function defaultRegistry() {}\n' }], 'MF-k2');
    check(checkBindings(text), ['R7-e L' + (s.line + 1) + ': function defaultRegistry shadows a pinned var'], 'MF-k2');
});

// 9
test('140 MF-l: the first registry-scope const -> var', () => {
    const M = model(TEXT);
    const t = M.toks.find((x) => x.kw === 'const');
    if (t === undefined) throw new Error('stale selector MF-l');
    const text = mutate(TEXT, [{ at: t.idx, len: 5, expect: 'const', to: 'var' }], 'MF-l');
    check(checkBindings(text), [
        'R7-b registry var: 51 names, #0 NODE_PTR != currentNodesCapacity',
        'R7-d registry const 17 != 18',
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'MF-l');
    const r6 = afterFlushCur(TEXT, '    const zzk = 0;', 'MF-l');
    check(checkBindings(r6.text), ['R7-d registry const 19 != 18'], 'MF-l const 19');
});

// 10
test('140 BA-6: registry scope is brace depth 1 + paren depth 0 on lexed code (not indent); BOUNDS', () => {
    // arm 1: a depth-2 `let globalVersion` inside a registry function body -> clean
    const M = model(TEXT);
    const f = M.toks.find((x) => x.kw === 'function');
    if (f === undefined) throw new Error('stale selector BA-6');
    const open = M.code.indexOf('{', f.idx);
    const nl = TEXT.indexOf('\n', open);
    if (open < 0 || nl < 0) throw new Error('stale selector BA-6');
    const t1 = mutate(TEXT, [{ at: nl + 1, len: 0, expect: '', to: '        let globalVersion = 0;\n' }], 'BA-6');
    check(checkBindings(t1), [], 'BA-6 depth-2 let');
    // arm 2: the existing `for (let i` sites stay clean (the live text is []); an added depth-1 `for (let zz ...` too
    assert.ok(/^    for \(let i /m.test(M.code.slice(M.b.start, M.b.end)), 'BA-6: a depth-1 `for (let i` site exists');
    const r2 = afterFlushCur(TEXT, '    for (let zz = 0; zz < 1; zz++) {}', 'BA-6');
    check(checkBindings(r2.text), [], 'BA-6 for (let zz');
    // arm 3: a column-0 `}` inside a block comment and inside a template string, both inside the bounds -> clean
    const r3 = afterFlushCur(TEXT, '/*\n}\n*/\n    `\n}\n`;', 'BA-6');
    check(checkBindings(r3.text), [], 'BA-6 column-0 brace in comment / template');
    // arm 4: an off-indent depth-1 `  let zz` is still R7-a
    const r4 = afterFlushCur(TEXT, '  let zz = 0;', 'BA-6');
    check(checkBindings(r4.text), ['R7-a L' + r4.L + ': registry let zz'], 'BA-6 off-indent let');
    // arm 5: BOUNDS -- a second createRegistry header in code; the same header in a comment / string is blind
    check(checkBindings(TEXT + '\nfunction createRegistry() {}\n'), ['BOUNDS: function createRegistry x2'], 'BA-6 BOUNDS x2');
    check(checkBindings(TEXT + '\n// function createRegistry() {}\n'), [], 'BA-6 header in a comment');
    check(checkBindings(TEXT + '\nconst zzT = `\nfunction createRegistry() {}\n`;\n'), [], 'BA-6 header in a template');
    check(checkBindings(TEXT + '\nconst zzS = "function createRegistry() {}";\n'), [], 'BA-6 header in a string');
    const r5 = afterFlushCur(TEXT, '    if (0) {\n}', 'BA-6');
    check(checkBindings(r5.text), ['BOUNDS: close mismatch'], 'BA-6 BOUNDS close mismatch');
    const tLex = TEXT + '\nzzr = /ab+c/.test(zzs);\n';
    const kLex = makeLiner(tLex)(tLex.indexOf('zzr = /ab'));
    check(checkBindings(tLex), ['LEX L' + kLex + ': slash', 'LEX L' + kLex + ': slash'], 'BA-6 LEX fail closed');
    // SPEC A4 (REVIEW-r3 N16, REVIEW-r5 N25): every bare slash is a LEX error, so no regex literal can mask a `var`
    const n1 = afterFlushCur(TEXT, '    if (zz) /\'/.test(zz); var zzh = 1; zz = /\'/;', 'BA-6');
    check(checkBindings(n1.text), ['LEX L' + n1.L + ': slash', 'LEX L' + n1.L + ': slash'], 'BA-6 N16 if, single quote');
    const n2 = afterFlushCur(TEXT, '    if (zz) /"/.test(zz); var zzh = 1; zz = /"/;', 'BA-6');
    check(checkBindings(n2.text), ['LEX L' + n2.L + ': slash', 'LEX L' + n2.L + ': slash'], 'BA-6 N16 if, double quote');
    const n3 = afterFlushCur(TEXT, '    if (zz) /`/.test(zz); var zzh = 1; zz = /`/;', 'BA-6');
    check(checkBindings(n3.text), ['LEX L' + n3.L + ': slash', 'LEX L' + n3.L + ': slash'], 'BA-6 N16 if, backtick');
    const n4 = afterFlushCur(TEXT, '    while (zz) /\'/.test(zz); var zzh = 1; zz = /\'/;', 'BA-6');
    check(checkBindings(n4.text), ['LEX L' + n4.L + ': slash', 'LEX L' + n4.L + ': slash'], 'BA-6 N16 while, single quote');
    const n5 = afterFlushCur(TEXT, '    for (;zz;) /\'/.test(zz); var zzh = 1; zz = /\'/;', 'BA-6');
    check(checkBindings(n5.text), ['LEX L' + n5.L + ': slash', 'LEX L' + n5.L + ': slash'], 'BA-6 N16 for, single quote');
    const v1 = afterFlushCur(TEXT, '    if (0) { class zzC extends /\'/ {} var zzh = 1; zzh = /\'/; }', 'BA-6');
    check(checkBindings(v1.text), ['LEX L' + v1.L + ': slash', 'LEX L' + v1.L + ': slash'], 'BA-6 N25 after extends');
    const v2 = TEXT + '\nexport default /\'/; var zzh = 1; zzh = /\'/;\n';
    const k2 = makeLiner(v2)(v2.indexOf('export default /'));
    check(checkBindings(v2), ['LEX L' + k2 + ': slash', 'LEX L' + k2 + ': slash'], 'BA-6 N25 after default');
    const v3 = afterFlushCur(TEXT, '    debugger\n    /\'/.test(\'\'); var zzh = 1; zzh = /\'/;', 'BA-6');
    check(checkBindings(v3.text), ['LEX L' + (v3.L + 1) + ': slash', 'LEX L' + (v3.L + 1) + ': slash'], 'BA-6 N25 line start after debugger');
    const v4 = afterFlushCur(TEXT, '    for (;;) { break\n    /\'/.test(\'\'); var zzh = 1; zzh = /\'/; }', 'BA-6');
    check(checkBindings(v4.text), ['LEX L' + (v4.L + 1) + ': slash', 'LEX L' + (v4.L + 1) + ': slash'], 'BA-6 N25 line start after break');
    const v5 = afterFlushCur(TEXT, '    if (0) { let zzq\n    /\'/.test(\'\'); var zzh = 1; zzh = /\'/; }', 'BA-6');
    check(checkBindings(v5.text), ['LEX L' + (v5.L + 1) + ': slash', 'LEX L' + (v5.L + 1) + ': slash'], 'BA-6 N25 line start after let zzq');
    const v6 = 'import \'node:os\'\n/\'/.test(\'\'); var zzh = 1; zzh = /\'/;\n' + TEXT;
    check(checkBindings(v6), ['LEX L2: slash', 'LEX L2: slash'], 'BA-6 N25 line start after an import line');
    // SPEC A5 (REVIEW-r6 N28 / N30): a lone CR or U+2028 ends a JS line comment; every such character is a LEX error
    const cr1 = afterFlushCur(TEXT, '    // zz\r    var zzh = 1;', 'BA-6');
    check(checkBindings(cr1.text), ['LEX L' + cr1.L + ': char'], 'BA-6 A5 K-CR: var after a lone CR in a line comment');
    const cr2 = afterFlushCur(TEXT, '    // zz\u2028    var zzh = 1;', 'BA-6');
    check(checkBindings(cr2.text), ['LEX L' + cr2.L + ': char'], 'BA-6 A5 var after U+2028 in a line comment');
    const cr3 = TEXT + '\n// zz\r var zzm = 1;\n';
    const kcr3 = makeLiner(cr3)(cr3.indexOf('// zz\r'));
    check(checkBindings(cr3), ['LEX L' + kcr3 + ': char'], 'BA-6 A5 module-scope var after a lone CR');
    // SPEC A6 (REVIEW-r7 N36): JS skips a first line that starts `#!`; a `#` first is a LEX error, so line 1 cannot open a comment or a template JS never sees
    const hb1 = '#!/*\nvar zzm = 1; ' + TEXT;
    check(checkBindings(hb1), ['LEX L1: hash'], 'BA-6 A6 HB-VAR: module-scope var behind a #! line opening a block comment');
    const hb2 = '#!`\nvar zzm = 1; //`\n' + TEXT;
    check(checkBindings(hb2), ['LEX L1: hash'], 'BA-6 A6 HBT-VAR: module-scope var behind a #! line opening a template');
});

// 11
test('140 MF-n1: a registry-scope `for (var zzv ...)` line added after var flushCur', () => {
    check(checkBindings(afterFlushCur(TEXT, '    for (var zzv = 0; zzv < 1; zzv++) {}', 'MF-n1').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'MF-n1');
});

// 12
test('140 MF-n2: a nested `if (zz) { var zzv2 = 0; }` line added after var flushCur', () => {
    check(checkBindings(afterFlushCur(TEXT, '    if (zz) { var zzv2 = 0; }', 'MF-n2').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'MF-n2');
});

// 13
test('140 MF-n3: a `try { var flushCur = 1; } catch (zze) {}` line added after var flushCur', () => {
    check(checkBindings(afterFlushCur(TEXT, '    try { var flushCur = 1; } catch (zze) {}', 'MF-n3').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'MF-n3');
});

// 14
test('140 MF-n4: a `for (var globalVersion ...)` line added after var flushCur', () => {
    check(checkBindings(afterFlushCur(TEXT, '    for (var globalVersion = 0; globalVersion < 1; globalVersion++) {}', 'MF-n4').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'MF-n4');
});

// 15
test('140 MF-n5: the two var counters apart (inside the bounds vs the whole file)', () => {
    check(checkBindings(TEXT + '\nvar zzm = 0;\n'), ['R7-f var keyword in the file: 50 != 49'], 'MF-n5 outside, after');
    const M = model(TEXT);
    const t2 = mutate(TEXT, [{ at: M.b.start, len: 0, expect: '', to: 'var zzb = 0;\n' }], 'MF-n5');
    check(checkBindings(t2), ['R7-f var keyword in the file: 50 != 49'], 'MF-n5 outside, before');
    const s3 = varSite(TEXT, 'flushCur', 'MF-n5');
    const d3 = declSite(TEXT, 'MF-n5');
    const t3 = mutate(TEXT, [
        { at: s3.nl + 1, len: 0, expect: '', to: '    if (zz) { var zzv2 = 0; }\n' },
        { at: d3.at, len: 3, expect: 'var', to: 'const' },
    ], 'MF-n5');
    check(checkBindings(t3), [
        'R7-c "var defaultRegistry = createRegistry();" x0 != 1',
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
    ], 'MF-n5 inside 48, file 49');
    const s4 = varSite(TEXT, 'flushCur', 'MF-n5');
    const t4 = mutate(TEXT, [
        { at: s4.t.idx, len: 3, expect: 'var', to: 'let' },
        { at: TEXT.length, len: 0, expect: '', to: '\nvar zzm = 0;\n' },
    ], 'MF-n5');
    check(checkBindings(t4), [
        'R7-a L' + s4.t.line + ': registry let flushCur',
        'R7-b registry var: 49 names, #40 cascadeBatch != flushCur',
        'R7-f var keyword in the createRegistry bounds: 46 != 47',
    ], 'MF-n5 inside 46, file 49');
    check(checkBindings(TEXT + '\nfunction zzf() { var zzn = 0; }\n'), [
        'R7-f var keyword in the file: 50 != 49',
    ], 'MF-n5 outside, nested');
});

// 16
test('140 BA-7: var count masking (comments, strings, template text) and word bounds', () => {
    check(checkBindings(afterFlushCur(TEXT, '    // var zzc = 0;', 'BA-7').text), [], 'BA-7 line comment');
    check(checkBindings(afterFlushCur(TEXT, '    /* var zzc = 0; */', 'BA-7').text), [], 'BA-7 block comment');
    check(checkBindings(afterFlushCur(TEXT, "    zz('var zzs = 0;');", 'BA-7').text), [], 'BA-7 single-quoted string');
    check(checkBindings(afterFlushCur(TEXT, '    zz("var zzs = 0;");', 'BA-7').text), [], 'BA-7 double-quoted string');
    check(checkBindings(afterFlushCur(TEXT, '    zz(`var zzt = 0;`);', 'BA-7').text), [], 'BA-7 template text');
    check(checkBindings(afterFlushCur(TEXT, '    zz(zzvar);', 'BA-7').text), [], 'BA-7 word bound: zzvar');
    check(checkBindings(afterFlushCur(TEXT, '    zz(varzz);', 'BA-7').text), [], 'BA-7 word bound: varzz');
    check(checkBindings(afterFlushCur(TEXT, '    zz($var);', 'BA-7').text), [], 'BA-7 word bound: $var');
    check(checkBindings(afterFlushCur(TEXT, '    zz(var$);', 'BA-7').text), [], 'BA-7 word bound: var$');
    check(checkBindings(afterFlushCur(TEXT, '    zz(`${(function () { var zzq = 0; return zzq; })()}`);', 'BA-7').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'BA-7 template ${} is code');
    check(checkBindings(afterFlushCur(TEXT, '    zz.var = 0;', 'BA-7').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'BA-7 .var property counts (fail closed)');
    check(checkBindings(afterFlushCur(TEXT, '    if (zz) { var{zzd}=zz; }', 'BA-7').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'BA-7 var{ destructuring');
    check(checkBindings(afterFlushCur(TEXT, '    if (zz) { var[zzd]=zz; }', 'BA-7').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'BA-7 var[ destructuring');
    check(checkBindings(afterFlushCur(TEXT, '    zz.var=0;', 'BA-7').text), [
        'R7-f var keyword in the createRegistry bounds: 48 != 47',
        'R7-f var keyword in the file: 50 != 49',
    ], 'BA-7 .var= property counts (no space)');
});

// 17
test('140 CTL: the frozen old kernel (29731ff9) is red on R7-a x 40', () => {
    const list = checkBindings(FIXTURE);
    const h = hist(list);
    // R7-a x 40 is independently derived (node-free python count G0.txt: 40 registry let on the fixture).
    // The rest of the histogram is the same shape as the base (no var names, no DECL, one column-0 let, 0 var: both R7-f messages; its 19 const,
    // `const linkPool` among them, are one more than the 18 pinned since land163: one R7-d); it is a literal reasoned from the rules and confirmed by the first run, not a tolerance.
    assert.equal(h['R7-a'], 40, 'R7-a count\n' + list.join('\n'));
    assert.deepEqual(h, { 'R7-a': 40, 'R7-b': 1, 'R7-c': 2, 'R7-d': 1, 'R7-f': 2 }, 'histogram\n' + list.join('\n'));
    assert.ok(list.includes('R7-d registry const 19 != 18'), list.join('\n'));
});
