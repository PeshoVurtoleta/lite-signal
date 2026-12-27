// 139 -- FLAG table, annotations and order digest (LiteSignal 1.6.1 r1 var / FLAG unit, rule R-6 (i)-(vi)).
// 1.6.2 (dispose redesign): bit 8, FLAG_DYING, has no `const` line: Signal.js writes it as `256 /* FLAG_DYING */` at every use (its comment at the table
// says so). LITERAL_FLAGS pins its value here, so rule (i) checks it like a declared one; rule (ii) still refuses the bare name and rule (v) still wants
// exactly the 12 declarations. An annotation may also name several flags, `<decimal> /* FLAG_A | FLAG_B */`: rule (i) wants the OR of the names, and the
// census pins each such spelling as a name of its own.
// A source-reading test: the kernel is READ as text, never imported. Kernel: LITE_SIGNAL_KERNEL (absolute path to a
// Signal.js), default ../Signal.js (same convention as test/65). Every expected list below is a literal derived from the
// row sheet (G-ROWS / PLAN-G), never copied from a run; the one exception is the CTL histogram (row 16, see there).
// Each rule lives in its own function that starts with an anchor line `// @RULE <id>`; (iii) keeps its three parts
// apart (the RECV regex, the climb line, the OPERAND function) so a mutant is one count-checked replacement.
// R6_PRINT_DIGEST=1 prints the order digest of the kernel text (for a ruled re-cut of the pin) and changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lex, bounds, makeLiner } from './fixtures/r1/lex.mjs';

const KPATH = process.env.LITE_SIGNAL_KERNEL ?? fileURLToPath(new URL('../Signal.js', import.meta.url));
const TEXT = readFileSync(KPATH, 'utf8');
const FIXTURE = readFileSync(fileURLToPath(new URL('./fixtures/Signal-29731ff9.js', import.meta.url)), 'utf8');

// ---- pins (rule v table + declaration order; rule iv census; rule vi digest) ----
const TABLE = [['FLAG_COMPUTED', 1], ['FLAG_EFFECT', 2], ['FLAG_QUEUED', 4], ['FLAG_COMPUTING', 8],
    ['FLAG_HAS_ERROR', 16], ['FLAG_SIGNAL', 32], ['FLAG_STALE_READ', 64], ['FLAG_QUEUED_STALE', 68],
    ['FLAG_ERR_OR_STALE', 80], ['FLAG_BOX', 128], ['FLAG_SIGNAL_BOX', 160], ['FLAG_COMPUTED_BOX', 129]];
const LITERAL_FLAGS = [['FLAG_DYING', 256]];
// F-GL-1 B23 2026-12-18 re-cut on cb17aa7c (LEDGER #93 runQueuedOwners + its call line: +12 annotations, all inside createRegistry;
// FLAG_EFFECT 13 -> 17, FLAG_QUEUED 9 -> 15, FLAG_COMPUTING 30 -> 32; digest 4d61d8a37a1db00e -> 56ba649c1ddfae0f). Independent python
// count + digest (.handoff/f-gl-1/b23/census.py: 99 / 4d61d8a37a1db00e on 1ba7a831, 111 / 56ba649c1ddfae0f on cb17aa7c), confirmed by .handoff/f-gl-1/b23/t139-landed.log.
// 1.6.2 re-cut on 4f6a61f2 (dispose redesign): FLAG_DYING x13 + three combined spellings x1 are new; FLAG_COMPUTED 9 -> 8 and FLAG_EFFECT 17 -> 15
// (reset()'s three kind passes became one line, the kind reads of disposeNode went); total 111 -> 124. Independent python count + digest:
// .handoff/redesign-tests/work/W1/census.py (111 / 56ba649c1ddfae0f on 636fa1c9, 124 / a54dcfc058886af0 on 4f6a61f2).
// 1.6.2 small fixes re-cut on 9e0e6d9b: refreshComputed's running test became FLAG_COMPUTED | FLAG_COMPUTING against FLAG_COMPUTED (new spelling,
// FLAG_COMPUTING -1) and throwNotRunnable tests FLAG_COMPUTED (+2 in all): total 124 -> 126, digest a54dcfc058886af0 -> 8fa7827a9975fc61 (same python count).
// rungc-163 re-cut on 51f142ea (two `264 /* FLAG_COMPUTING | FLAG_DYING */` in cascadeLoop's and disposeGuarded's leaf tests, both inside
// createRegistry): FLAG_COMPUTING | FLAG_DYING 1 -> 3, total 126 -> 128, inside 124 -> 126, digest 8fa7827a9975fc61 -> 5b38ca4e1a1e318b, swap digest
// cffb1167b042f092 -> 2fc1af72443bb218. Independent python count + digest: .handoff/redesign-tests/work/W1/census.py (126 / 8fa7827a9975fc61 on
// 3c4f590e, 128 / 5b38ca4e1a1e318b on 51f142ea).
// rungc-split re-cut on f966411a (b3 B2): cascadeLoop's and disposeGuarded's leaf tests went; tryLeafDispose's shape test holds the one
// `264 /* FLAG_COMPUTING | FLAG_DYING */` left of them: FLAG_COMPUTING | FLAG_DYING 3 -> 2, total 128 -> 127, inside 126 -> 125, digest
// 5b38ca4e1a1e318b -> 248ba09a1f29f26d, swap digest 2fc1af72443bb218 -> d9b9253039d1bd7d. Independent python count + digest: the same
// census.py (128 / 5b38ca4e1a1e318b on 51f142ea, 127 / 248ba09a1f29f26d on f966411a).
// fix171 (7e0b1378, LEDGER #171) re-cut: two `256 /* FLAG_DYING */` in resetWalk, both inside createRegistry: FLAG_DYING 13 -> 15, total
// 127 -> 129, inside 125 -> 127, digest 248ba09a1f29f26d -> 389660091fca1c2e, swap digest d9b9253039d1bd7d -> 98eb103adf01aef8. Independent
// python count + digest: the same census.py (127 / 248ba09a1f29f26d on 2e533b81, 129 / 389660091fca1c2e on 7e0b1378).
// land163 (87834874, 1.6.3) re-cut 2026-12-27: two new `(node.flags & 32 /* FLAG_SIGNAL */) !== 0` tests, both inside createRegistry: boxSet's capture
// arm (signals only) and snapshot()'s markEpoch line: FLAG_SIGNAL 3 -> 5, total 129 -> 131, inside 127 -> 129, digest 389660091fca1c2e ->
// 8e50ccf7ee07eaeb, swap digest 98eb103adf01aef8 -> 5be79405688cbb05. The four constructor literals (32, 1, 160, 129) moved from the createNode
// calls to `.flags =` stores, one each as before. Independent python count + digest: the same census.py (129 on 7e0b1378, 131 / 8e50ccf7ee07eaeb on 87834874).
const CENSUS_TOTAL = 131;
const CENSUS = { FLAG_COMPUTED: 10, FLAG_EFFECT: 15, FLAG_QUEUED: 15, FLAG_COMPUTING: 31, FLAG_HAS_ERROR: 15,
    FLAG_SIGNAL: 5, FLAG_STALE_READ: 15, FLAG_QUEUED_STALE: 1, FLAG_ERR_OR_STALE: 1, FLAG_BOX: 1, FLAG_SIGNAL_BOX: 1,
    FLAG_COMPUTED_BOX: 1, FLAG_DYING: 15, 'FLAG_COMPUTED | FLAG_EFFECT': 1,
    'FLAG_COMPUTED | FLAG_EFFECT | FLAG_DYING': 1, 'FLAG_COMPUTING | FLAG_DYING': 2,
    'FLAG_COMPUTED | FLAG_COMPUTING': 1 };
const PIN = '8e50ccf7ee07eaeb';
const TABLE_DECLARED = new Map(TABLE);

const ANN_SHAPE = /^\/\*\s*FLAG_\w*(?:\s*\|\s*FLAG_\w*)*\s*\*\/$/;   // anything that looks like a FLAG annotation
const NUM_BEFORE = /(?<![\w$.])(0|[1-9]\d*) $/;      // the literal + exactly one space before the comment
const RECV = /(?<![\w$])(fl|flags)(?![\w$])/;        // (iii) receiver: .flags, flags, fl
const NUM_RE = /(?<![\w$.])(0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|\d+)(?![\w$.])/g;

// ---- shared (not a rule): declarations and annotation scan ----
function parseDecls(code, liner) {
    const decls = [];
    const declared = new Map();
    const declLines = new Set();
    const re = /^const (FLAG_[A-Z_]+) = (.+?);/gm;
    let m;
    while ((m = re.exec(code)) !== null) {
        const rhs = m[2].trim();
        let value = null;
        let q = /^1 << (\d+)$/.exec(rhs);
        if (q !== null) value = 1 << Number(q[1]);
        else {
            q = /^(FLAG_[A-Z_]+) \| (FLAG_[A-Z_]+)$/.exec(rhs);
            if (q !== null && declared.has(q[1]) && declared.has(q[2])) value = declared.get(q[1]) | declared.get(q[2]);
        }
        const line = liner(m.index);
        decls.push({ name: m[1], line, value });
        declLines.add(line);
        if (value !== null) declared.set(m[1], value);
    }
    return { decls, declared, declLines };
}

// the value an annotation text promises: one known flag, or the OR of several; null when a name is not known
function valueOfNames(names, declared) {
    const known = new Map([...LITERAL_FLAGS, ...declared]);
    let v = 0;
    for (const k of names.split(' | ')) {
        if (!known.has(k)) return null;
        v |= known.get(k);
    }
    return v;
}
function scanAnn(code, blocks, declared, liner) {
    const anns = [];
    for (const b of blocks) {
        if (!ANN_SHAPE.test(b.text)) continue;
        const ls = code.lastIndexOf('\n', b.start) + 1;
        const pre = code.slice(ls, b.start);
        const m = /^\/\* (FLAG_\w*(?: \| FLAG_\w*)*) \*\/$/.exec(b.text);
        const lit = (m !== null && valueOfNames(m[1], declared) !== null) ? NUM_BEFORE.exec(pre) : null;
        if (lit === null) { anns.push({ valid: false, line: b.line, off: b.start, end: b.end, text: b.text }); continue; }
        anns.push({ valid: true, line: b.line, name: m[1], lit: lit[1], value: Number(lit[1]),
            off: b.start, end: b.end, litStart: b.start - 1 - lit[1].length, text: b.text });
    }
    return anns;
}

// ---- rule (i): annotation shape and value ----
function ruleI(anns, declared) {
    // @RULE R6-i
    const out = [];
    for (const a of anns) {
        if (!a.valid) out.push('R6-i L' + a.line + ': malformed annotation');
        else if (a.value !== valueOfNames(a.name, declared)) {
            out.push('R6-i L' + a.line + ': ' + a.value + ' /* ' + a.name + ' */ != ' + valueOfNames(a.name, declared));
        }
    }
    return out;
}

// ---- rule (ii): a bare FLAG_ name in code, off the declaration lines ----
function ruleII(code, liner, declLines) {
    // @RULE R6-ii
    const out = [];
    const re = /(?<![\w$])FLAG_[\w$]*/g;
    let m;
    while ((m = re.exec(code)) !== null) {
        const line = liner(m.index);
        if (!declLines.has(line)) out.push('R6-ii L' + line + ': bare ' + m[0]);
    }
    return out;
}

// ---- rule (iii): an unannotated integer literal in a flags expression ----
function isOperand(code, xs, xe) {
    // @OPERAND
    let p = xs - 1;
    while (p >= 0 && ' \t\r\n(~-+!'.includes(code[p])) p--;
    if (p >= 0) {
        const c = code[p], a = code[p - 1], b2 = code[p - 2];
        if (c === '&') { if (a !== '&') return true; }
        else if (c === '|') { if (a !== '|') return true; }
        else if (c === '^') return true;
        else if (c === '<') { if (a === '<') return true; }
        else if (c === '>') { if (a === '>') return true; }
        else if (c === '=') {
            if (a === '=' || a === '!' || a === '^') return true;
            if (a === '&' && b2 !== '&') return true;
            if (a === '|' && b2 !== '|') return true;
            if (a === '<' && b2 === '<') return true;
            if (a === '>' && b2 === '>') return true;
        }
    }
    let q = xe;
    while (q < code.length && ' \t\r\n)'.includes(code[q])) q++;
    const c = code[q], d = code[q + 1];
    if (c === '&') return d !== '&';
    if (c === '|') return d !== '|';
    if (c === '^') return true;
    if (c === '<') return d === '<';
    if (c === '>') return d === '>';
    if (c === '=' || c === '!') return d === '=';
    return false;
}

function segOf(code, encl, match, xs, xe) {
    const n = code.length;
    const open = encl[xs];
    let ra, rb, inParen = false;
    if (open >= 0 && match[open] > open) { ra = open + 1; rb = match[open]; inParen = true; }
    else {
        let depth = 0, k = xs - 1;
        for (; k >= 0; k--) {
            const c = code[k];
            if (c === ')') depth++;
            else if (c === '(') depth--;
            else if (depth <= 0 && (c === ';' || c === '{' || c === '}')) break;
        }
        ra = k + 1;
        depth = 0;
        for (k = xe; k < n; k++) {
            const c = code[k];
            if (c === '(') depth++;
            else if (c === ')') depth--;
            else if (depth <= 0 && (c === ';' || c === '{' || c === '}')) break;
        }
        rb = k;
    }
    let sa = ra, sb = rb, depth = 0;
    for (let k = xs - 1; k >= ra; k--) {
        const c = code[k];
        if (c === ')') depth++;
        else if (c === '(') depth--;
        else if (depth === 0 && (c === ',' || c === '?' || c === ':' ||
            (c === '&' && code[k - 1] === '&') || (c === '|' && code[k - 1] === '|'))) { sa = k + 1; break; }
    }
    depth = 0;
    for (let k = xe; k < rb; k++) {
        const c = code[k];
        if (c === '(') depth++;
        else if (c === ')') depth--;
        else if (depth === 0 && (c === ',' || c === '?' || c === ':' ||
            (c === '&' && code[k + 1] === '&') || (c === '|' && code[k + 1] === '|'))) { sb = k; break; }
    }
    return { a: sa, b: sb, whole: inParen && sa === ra && sb === rb, open, close: inParen ? match[open] : -1 };
}

function ruleIII(code, blocks, liner) {
    // @RULE R6-iii
    const out = [];
    const n = code.length;
    const encl = new Int32Array(n).fill(-1);
    const match = new Int32Array(n).fill(-1);
    const st = [];
    for (let k = 0; k < n; k++) {
        const c = code[k];
        if (c === '(') { encl[k] = st.length > 0 ? st[st.length - 1] : -1; st.push(k); }
        else if (c === ')') {
            const o = st.pop();
            if (o !== undefined) { match[o] = k; match[k] = o; }
            encl[k] = st.length > 0 ? st[st.length - 1] : -1;
        } else encl[k] = st.length > 0 ? st[st.length - 1] : -1;
    }
    const annStarts = new Set();
    for (const b of blocks) if (ANN_SHAPE.test(b.text)) annStarts.add(b.start);
    const re = new RegExp(NUM_RE.source, 'g');
    let m;
    while ((m = re.exec(code)) !== null) {
        const s = m.index, e = s + m[0].length;
        if (Number(m[0]) === 0) continue;
        let pos = e;
        while (pos < n && !annStarts.has(pos) && (code[pos] === ' ' || code[pos] === '\t')) pos++;
        if (annStarts.has(pos)) continue;
        let xs = s, xe = e;
        for (let guard = 0; guard < 64; guard++) {
            if (!isOperand(code, xs, xe)) break;
            const g = segOf(code, encl, match, xs, xe);
            if (RECV.test(code.slice(g.a, g.b))) {
                out.push('R6-iii L' + liner(s) + ': unannotated ' + m[0] + ' on a flags expression');
                break;
            }
            if (g.whole) { xs = g.open; xe = g.close + 1; continue; }
            break;
        }
    }
    return out;
}

// ---- rule (iv): the annotation census ----
function ruleIV(anns) {
    // @RULE R6-iv
    const out = [];
    const count = new Map();
    let total = 0;
    for (const a of anns) if (a.valid) { total++; count.set(a.name, (count.get(a.name) ?? 0) + 1); }
    if (total !== CENSUS_TOTAL) out.push('R6-iv total ' + total + ' != ' + CENSUS_TOTAL);
    for (const name of Object.keys(CENSUS)) {
        const got = count.get(name) ?? 0;
        if (got !== CENSUS[name]) out.push('R6-iv ' + name + ' ' + got + ' != ' + CENSUS[name]);
    }
    return out;
}

// ---- rule (v): the declaration table and its order ----
function ruleV(decls) {
    // @RULE R6-v
    const out = [];
    for (const d of decls) if (d.value === null) out.push('R6-v L' + d.line + ': unparsed right side');
    const names = decls.map((d) => d.name).join(',');
    if (names !== TABLE.map(([k]) => k).join(',')) out.push('R6-v declarations != pinned 12');
    for (const [name, want] of TABLE) {
        const d = decls.find((x) => x.name === name);
        if (d !== undefined && d.value !== null && d.value !== want) out.push('R6-v ' + name + ' = ' + d.value + ' != ' + want);
    }
    return out;
}

// ---- rule (vi): the order digest of the valid annotation names ----
function digestOfAnns(anns) {
    return createHash('sha256').update(anns.filter((a) => a.valid).map((a) => a.name).join('\n')).digest('hex').slice(0, 16);
}
function ruleVI(anns) {
    // @RULE R6-vi
    const got = digestOfAnns(anns);
    return got === PIN ? [] : ['R6-vi order digest ' + got + ' != ' + PIN];
}

// ---- the checkers ----
function checkFlags(text) {
    const L = lex(text);
    if (L.errs.length > 0) return L.errs.slice();
    const b = bounds(L.code);
    if (b.err !== null) return [b.err];
    const liner = makeLiner(text);
    const P = parseDecls(L.code, liner);
    const anns = scanAnn(L.code, L.blocks, P.declared, liner);
    const out = [];
    out.push(...ruleI(anns, P.declared));
    out.push(...ruleII(L.code, liner, P.declLines));
    out.push(...ruleIII(L.code, L.blocks, liner));
    const iv = ruleIV(anns);
    out.push(...iv);
    out.push(...ruleV(P.decls));
    if (iv.length === 0) out.push(...ruleVI(anns));
    return out;
}
function rule3(text) {
    const L = lex(text);
    assert.deepEqual(L.errs, [], 'rule3 snippet: lex errors');
    return ruleIII(L.code, L.blocks, makeLiner(text));
}
function ruleOneOf(text) {
    const L = lex(text);
    assert.deepEqual(L.errs, [], 'ruleI snippet: lex errors');
    const liner = makeLiner(text);
    return ruleI(scanAnn(L.code, L.blocks, TABLE_DECLARED, liner), TABLE_DECLARED);
}
function digestOf(text) {
    const L = lex(text);
    const liner = makeLiner(text);
    const P = parseDecls(L.code, liner);
    return digestOfAnns(scanAnn(L.code, L.blocks, P.declared, liner));
}
function model(text) {
    const L = lex(text);
    const liner = makeLiner(text);
    const P = parseDecls(L.code, liner);
    const anns = scanAnn(L.code, L.blocks, P.declared, liner);
    return { L, b: bounds(L.code), P, anns, sites: anns.filter((a) => a.valid) };
}

if (process.env.R6_PRINT_DIGEST === '1') console.log('R6-vi order digest ' + digestOf(TEXT));

// ---- row helpers ----
function check(list, expected, id) {
    assert.deepEqual(list, expected, id + ': ' + list.length + ' messages\n' + list.join('\n'));
}
function pick(id, arr, pred) {
    const r = arr.find(pred);
    if (r === undefined) throw new Error('stale selector ' + id);
    return r;
}
// edits: [{ at, len, expect, to }], each count-checked (the slice must equal `expect`), applied from the highest offset.
function mutate(text, edits, id) {
    let t = text;
    for (const e of edits.slice().sort((p, q) => q.at - p.at)) {
        if (t.slice(e.at, e.at + e.len) !== e.expect) throw new Error('stale selector ' + id);
        t = t.slice(0, e.at) + e.to + t.slice(e.at + e.len);
    }
    return t;
}
const dropComment = (a) => ({ at: a.off - 1, len: a.end - a.off + 1, expect: ' ' + a.text, to: '' });
const makeBare = (a) => ({ at: a.litStart, len: a.end - a.litStart, expect: a.lit + ' ' + a.text, to: a.name });
const lineTextOf = (code, off) => {
    const ls = code.lastIndexOf('\n', off) + 1;
    const le = code.indexOf('\n', off);
    return code.slice(ls, le < 0 ? code.length : le);
};
const insideB = (b, a) => a.off > b.start && a.off < b.end;
const FL_LINE = /(?<![\w$])fl(?![\w$])/;
const FLAGS_LINE = /(?<![\w$])flags(?![\w$])/;
const TARGET_TABLE_VALUES = TABLE.map(([, v]) => v);

// 1
test('139 A2-live: checkFlags(kernel) is [] ; declared values, census, 129 inside / 2 outside', () => {
    check(checkFlags(TEXT), [], 'checkFlags');   // first: a red base prints the full list
    const M = model(TEXT);
    assert.equal(M.L.code.length, TEXT.length, 'code.length === text.length');
    assert.deepEqual(M.L.errs, [], 'lex errs');
    assert.equal(M.b.err, null, 'bounds');
    assert.deepEqual(M.P.decls.map((d) => d.value), TARGET_TABLE_VALUES, 'declared values 1 2 4 8 16 32 64 68 80 128 160 129');
    const got = {};
    for (const k of Object.keys(CENSUS)) got[k] = 0;
    for (const a of M.sites) got[a.name] = (got[a.name] ?? 0) + 1;
    assert.deepEqual(got, CENSUS, 'annotation census per flag');
    assert.equal(M.anns.length, M.sites.length, 'every annotation is valid');
    const ins = M.sites.filter((a) => insideB(M.b, a));
    const outs = M.sites.filter((a) => !insideB(M.b, a));
    assert.equal(ins.length, 129, 'inside the createRegistry bounds');
    assert.deepEqual(outs.map((a) => a.name), ['FLAG_HAS_ERROR', 'FLAG_HAS_ERROR'], 'outside the bounds');
});

// 2
test('139 MF-a: 64 /* FLAG_STALE_READ */ -> 32 is an R6-i mismatch', () => {
    const a = pick('MF-a', model(TEXT).sites, (s) => s.name === 'FLAG_STALE_READ' && s.lit === '64');
    const t = mutate(TEXT, [{ at: a.litStart, len: 2, expect: '64', to: '32' }], 'MF-a');
    check(checkFlags(t), ['R6-i L' + a.line + ': 32 /* FLAG_STALE_READ */ != 64'], 'MF-a');
});

// 3
test('139 MF-b: first single-flag annotation inside the bounds -> bare name', () => {
    const M = model(TEXT);
    const a = pick('MF-b', M.sites, (s) => insideB(M.b, s) && !s.name.includes(' | '));   // 1.6.2: the first one is now a combined spelling (MF-h)
    const t = mutate(TEXT, [makeBare(a)], 'MF-b');
    check(checkFlags(t), ['R6-ii L' + a.line + ': bare FLAG_COMPUTING', 'R6-iv total 130 != 131',
        'R6-iv FLAG_COMPUTING 30 != 31'], 'MF-b');
});

// 4
test('139 MF-c: each of the 2 annotations outside the bounds -> bare name', () => {
    const M = model(TEXT);
    const outs = M.sites.filter((s) => !insideB(M.b, s));
    if (outs.length < 2) throw new Error('stale selector MF-c');
    for (const a of outs.slice(0, 2)) {
        const t = mutate(TEXT, [makeBare(a)], 'MF-c');
        check(checkFlags(t), ['R6-ii L' + a.line + ': bare FLAG_HAS_ERROR', 'R6-iv total 130 != 131',
            'R6-iv FLAG_HAS_ERROR 14 != 15'], 'MF-c L' + a.line);
    }
});

// 5
test('139 MF-d: first single-flag annotation on a .flags line, comment dropped -> R6-iii', () => {
    const M = model(TEXT);
    const a = pick('MF-d', M.sites, (s) => /\.flags/.test(lineTextOf(M.L.code, s.off)) && !s.name.includes(' | '));
    const t = mutate(TEXT, [dropComment(a)], 'MF-d');
    check(checkFlags(t), ['R6-iii L' + a.line + ': unannotated 8 on a flags expression', 'R6-iv total 130 != 131',
        'R6-iv FLAG_COMPUTING 30 != 31'], 'MF-d');
});

// 6
test('139 MF-e1: first annotation on an fl line, comment dropped -> R6-iii', () => {
    const M = model(TEXT);
    const a = pick('MF-e1', M.sites, (s) => {
        const lt = lineTextOf(M.L.code, s.off);
        return FL_LINE.test(lt) && !FLAGS_LINE.test(lt);
    });
    const t = mutate(TEXT, [dropComment(a)], 'MF-e1');
    check(checkFlags(t), ['R6-iii L' + a.line + ': unannotated 16 on a flags expression', 'R6-iv total 130 != 131',
        'R6-iv FLAG_HAS_ERROR 14 != 15'], 'MF-e1');
});

// 7
test('139 MF-e2: first `flags & (` site, the 1 /* FLAG_COMPUTED */ comment dropped (climb arm)', () => {
    const M = model(TEXT);
    const code = M.L.code;
    const re = /(?<![\w$])flags\s*&\s*\(/g;
    const m = re.exec(code);
    if (m === null) throw new Error('stale selector MF-e2');
    const open = m.index + m[0].length - 1;
    let depth = 0, close = -1;
    for (let k = open; k < code.length; k++) {
        if (code[k] === '(') depth++;
        else if (code[k] === ')') { depth--; if (depth === 0) { close = k; break; } }
    }
    const a = pick('MF-e2', M.sites, (s) => s.off > open && s.off < close && s.name === 'FLAG_COMPUTED' && s.lit === '1');
    const t = mutate(TEXT, [dropComment(a)], 'MF-e2');
    check(checkFlags(t), ['R6-iii L' + a.line + ': unannotated 1 on a flags expression', 'R6-iv total 130 != 131',
        'R6-iv FLAG_COMPUTED 9 != 10'], 'MF-e2');
});

// 8
test('139 MF-f: first COMPUTING and first STALE_READ swapped (name and value) -> order digest', () => {
    const M = model(TEXT);
    const a = pick('MF-f', M.sites, (s) => s.name === 'FLAG_COMPUTING');
    const b = pick('MF-f', M.sites, (s) => s.name === 'FLAG_STALE_READ');
    const rep = (x, y) => ({ at: x.litStart, len: x.end - x.litStart, expect: x.lit + ' ' + x.text, to: y.lit + ' ' + y.text });
    const t = mutate(TEXT, [rep(a, b), rep(b, a)], 'MF-f');
    // 45801592e606e151 = python sha256 (first 16 hex) of the 99 names with those two entries swapped (G-ROWS row 8); F-GL-1 B23 re-cut:
    // c88de032e88dfbcd = the same python swap over the 111 names of cb17aa7c (.handoff/f-gl-1/b23/census.py); 1.6.2 re-cut: 4d0f4697ebef768d =
    // the same swap over the 124 names of 4f6a61f2 (.handoff/redesign-tests/work/W1/census.py); cffb1167b042f092 over the 126 of 9e0e6d9b;
    // rungc-163: 2fc1af72443bb218 over the 128 of 51f142ea (same python); rungc-split: d9b9253039d1bd7d over the 127 of f966411a;
    // fix171: 98eb103adf01aef8 over the 129 of 7e0b1378 (same python); land163: 5be79405688cbb05 over the 131 of 87834874 (same python)
    check(checkFlags(t), ['R6-vi order digest 5be79405688cbb05 != 8e50ccf7ee07eaeb'], 'MF-f');
});

// 9
test('139 MF-g: const FLAG_BOX = 1 << 8 -> three R6-i then three R6-v', () => {
    const M = model(TEXT);
    const want = { FLAG_SIGNAL_BOX: [160, 288], FLAG_COMPUTED_BOX: [129, 257], FLAG_BOX: [128, 256] };
    const three = Object.keys(want).map((k) => pick('MF-g', M.sites, (s) => s.name === k)).sort((x, y) => x.line - y.line);
    const decl = 'const FLAG_BOX = 1 << 7;';
    const at = TEXT.indexOf(decl);
    if (at < 0 || TEXT.indexOf(decl, at + 1) >= 0) throw new Error('stale selector MF-g');
    const t = mutate(TEXT, [{ at: at, len: decl.length, expect: decl, to: 'const FLAG_BOX = 1 << 8;' }], 'MF-g');
    const exp = three.map((s) => 'R6-i L' + s.line + ': ' + want[s.name][0] + ' /* ' + s.name + ' */ != ' + want[s.name][1]);
    exp.push('R6-v FLAG_BOX = 256 != 128', 'R6-v FLAG_SIGNAL_BOX = 288 != 160', 'R6-v FLAG_COMPUTED_BOX = 257 != 129');
    check(checkFlags(t), exp, 'MF-g');
    const dl = makeLiner(TEXT)(at);
    const t13 = mutate(TEXT, [{ at: at + decl.length, len: 0, expect: '', to: '\nconst FLAG_NEW = 1 << 9;' }], 'MF-g');
    check(checkFlags(t13), ['R6-v declarations != pinned 12'], 'MF-g 13th declaration');
    const tUn = mutate(TEXT, [{ at: at + decl.length, len: 0, expect: '', to: '\nconst FLAG_NEW = 512;' }], 'MF-g');
    check(checkFlags(tUn), ['R6-v L' + (dl + 1) + ': unparsed right side', 'R6-v declarations != pinned 12'], 'MF-g unparsed');
});

// 9b (1.6.2)
test('139 MF-h: FLAG_DYING and the combined annotations: value, unknown name, bare name, dropped comment, a declaration', () => {
    const M = model(TEXT);
    const d = pick('MF-h', M.sites, (s) => s.name === 'FLAG_DYING');
    const num = (a, to) => mutate(TEXT, [{ at: a.litStart, len: a.lit.length, expect: a.lit, to }], 'MF-h');
    const txt = (a, to) => mutate(TEXT, [{ at: a.off, len: a.text.length, expect: a.text, to }], 'MF-h');
    check(checkFlags(num(d, '512')), ['R6-i L' + d.line + ': 512 /* FLAG_DYING */ != 256'], 'MF-h value');
    check(checkFlags(mutate(TEXT, [makeBare(d)], 'MF-h')), ['R6-ii L' + d.line + ': bare FLAG_DYING', 'R6-iv total 130 != 131',
        'R6-iv FLAG_DYING 14 != 15'], 'MF-h bare');
    for (const [name, lit] of [['FLAG_COMPUTED | FLAG_EFFECT', 3], ['FLAG_COMPUTED | FLAG_COMPUTING', 9], ['FLAG_COMPUTED | FLAG_EFFECT | FLAG_DYING', 259], ['FLAG_COMPUTING | FLAG_DYING', 264]]) {
        const a = pick('MF-h', M.sites, (s) => s.name === name);
        assert.equal(a.value, lit, name);
        check(checkFlags(num(a, String(lit + 1))), ['R6-i L' + a.line + ': ' + (lit + 1) + ' /* ' + name + ' */ != ' + lit], 'MF-h ' + name);
        check(checkFlags(mutate(TEXT, [makeBare(a)], 'MF-h')), [...name.split(' | ').map((k) => 'R6-ii L' + a.line + ': bare ' + k),
            'R6-iv total 130 != 131', 'R6-iv ' + name + ' ' + (CENSUS[name] - 1) + ' != ' + CENSUS[name]], 'MF-h bare ' + name);
        check(checkFlags(mutate(TEXT, [dropComment(a)], 'MF-h')), ['R6-iii L' + a.line + ': unannotated ' + lit + ' on a flags expression',
            'R6-iv total 130 != 131', 'R6-iv ' + name + ' ' + (CENSUS[name] - 1) + ' != ' + CENSUS[name]], 'MF-h dropped ' + name);
        for (const bad of ['/* ' + name + ' | FLAG_NOPE */', '/* ' + name.replace(' | ', '|') + ' */']) {
            check(checkFlags(txt(a, bad)), ['R6-i L' + a.line + ': malformed annotation', 'R6-iv total 130 != 131', 'R6-iv ' + name + ' ' + (CENSUS[name] - 1) + ' != ' + CENSUS[name]], 'MF-h ' + bad);
        }
    }
    const decl = 'const FLAG_BOX = 1 << 7;';
    const at = TEXT.indexOf(decl);
    if (at < 0) throw new Error('stale selector MF-h');
    const t = mutate(TEXT, [{ at: at, len: 0, expect: '', to: 'const FLAG_DYING = 1 << 8;\n' }], 'MF-h');
    check(checkFlags(t), ['R6-v declarations != pinned 12'], 'MF-h declared');
});

// 10
test('139 BA-1: strings / comments / templates holding FLAG names are blind; code and ${} are not', () => {
    const quiet = TEXT + '\n// FLAG_QUEUED FLAG_BOX 8 /* FLAG_COMPUTING */\n' +
        'const zzS1 = \'FLAG_QUEUED 8 /* FLAG_COMPUTING */\';\n' +
        'const zzS2 = "FLAG_BOX 8 /* FLAG_COMPUTING */";\n' +
        'const zzT = `FLAG_SIGNAL 8 /* FLAG_COMPUTING */\n FLAG_BOX`;\n';
    check(checkFlags(quiet), [], 'BA-1 blind arm');
    const loud = TEXT + '\nconst zzC = FLAG_QUEUED;\nconst zzD = `a ${FLAG_BOX} b`;\n';
    const liner = makeLiner(loud);
    const x = liner(loud.indexOf('const zzC'));
    const y = liner(loud.indexOf('const zzD'));
    check(checkFlags(loud), ['R6-ii L' + x + ': bare FLAG_QUEUED', 'R6-ii L' + y + ': bare FLAG_BOX'], 'BA-1 loud arm');
});

// 11
test('139 BA-2: rule (iii) alone on snippets', () => {
    const clean = [
        'if (h[i] === 1) n.flags |= 16 /* FLAG_HAS_ERROR */;',
        'f(2, n.id, n.flags | 0)',
        '(fl | 0) !== fl',
        'x <= -0x20000000 || (t.flags & 0) === 0',
        'flags && 8',
    ];
    for (const s of clean) check(rule3(s), [], 'BA-2 clean: ' + s);
    check(rule3('(fl & 0x10) !== 0'), ['R6-iii L1: unannotated 0x10 on a flags expression'], 'BA-2 hex');
    check(rule3('fl === 16'), ['R6-iii L1: unannotated 16 on a flags expression'], 'BA-2 eq');
    check(rule3('n.flags &= ~(8 | 64 /* FLAG_STALE_READ */)'), ['R6-iii L1: unannotated 8 on a flags expression'], 'BA-2 group');
    // Addendum 1: literal whose only flags-operator contact is on its RIGHT (after-side arm of OPERAND)
    const right = [['16 === fl', 16], ['4 != flags', 4], ['8 & fl', 8], ['2 | n.flags', 2], ['1 ^ fl', 1],
        ['1 << fl', 1], ['32 >>> flags', 32]];
    for (const [sn, lit] of right) {
        check(rule3(sn), ['R6-iii L1: unannotated ' + lit + ' on a flags expression'], 'BA-2 right: ' + sn);
    }
    for (const sn of ['8 && fl', '8 || flags', 'x = 8, fl', '8 < fl', '8 + fl']) {
        check(rule3(sn), [], 'BA-2 right clean: ' + sn);
    }
    // Addendum 2: literal whose only flags-operator contact is on its LEFT, one operator branch per snippet
    const left = [['fl & 16', '16'], ['fl | 4', '4'], ['fl ^ 2', '2'], ['fl << 1', '1'], ['fl >> 1', '1'],
        ['fl >>> 1', '1'], ['fl &= 8', '8'], ['fl |= 8', '8'], ['fl ^= 4', '4'], ['fl <<= 1', '1'],
        ['fl >>= 1', '1'], ['fl >>>= 2', '2'], ['fl != 4', '4'], ['fl == 4', '4']];
    for (const [sn, lit] of left) {
        check(rule3(sn), ['R6-iii L1: unannotated ' + lit + ' on a flags expression'], 'BA-2 left: ' + sn);
    }
    for (const sn of ['fl < 4', 'fl <= 4', 'fl >= 4', 'fl + 4', 'fl = 4']) {
        check(rule3(sn), [], 'BA-2 left clean: ' + sn);
    }
    check(rule3('fl & 0b1000'), ['R6-iii L1: unannotated 0b1000 on a flags expression'], 'BA-2 bin');
    check(rule3('fl & 0o10'), ['R6-iii L1: unannotated 0o10 on a flags expression'], 'BA-2 oct');
    for (const sn of ['zzf(fl, zz | 4)', 'zzf(zz | 4, fl)', 'fl ? zz | 4 : 0', 'zz | 4 ? fl : 0', 'zz ? fl : zz | 4',
        'zz ? zy | 4 : fl', 'fl && zz === 4', 'zz === 4 && fl', 'fl || zz === 4', 'zz === 4 || fl', '_fl & 8']) {
        check(rule3(sn), [], 'BA-2 narrowed clean: ' + sn);
    }
    check(rule3('fl & 0B1000'), ['R6-iii L1: unannotated 0B1000 on a flags expression'], 'BA-2 bin upper');
    check(rule3('fl & 0O10'), ['R6-iii L1: unannotated 0O10 on a flags expression'], 'BA-2 oct upper');
    check(rule3('fl & 0X10'), ['R6-iii L1: unannotated 0X10 on a flags expression'], 'BA-2 hex upper');
    check(rule3('$fl & 8'), [], 'BA-2 narrowed clean: $fl & 8');
});

// 12
test('139 BA-3: annotation shapes (rule i)', () => {
    for (const s of ['8/* FLAG_COMPUTING */', '0x08 /* FLAG_COMPUTING */', '8 /*FLAG_COMPUTING*/', '8 /* FLAG_NOPE */']) {
        check(ruleOneOf(s), ['R6-i L1: malformed annotation'], 'BA-3: ' + s);
    }
    check(ruleOneOf('8 /* FLAG_COMPUTING */'), [], 'BA-3 valid arm');
});

// 13
test('139 BA-4: lexer fails closed on every bare slash (SPEC A4), every character outside LF / TAB / plain ASCII (SPEC A5), a # as the first character (SPEC A6) and on unterminated', () => {
    check(checkFlags('x = /ab+c/.test(s);'), ['LEX L1: slash', 'LEX L1: slash'], 'BA-4 regex');
    // SPEC A4: every bare slash is an error, a real division included (the accepted false red)
    check(lex('a / b').errs, ['LEX L1: slash'], 'BA-4 slash after a word');
    check(lex('y = z[1] / 3;').errs, ['LEX L1: slash'], 'BA-4 slash after ]');
    check(lex('w = "s" / 2;').errs, ['LEX L1: slash'], 'BA-4 slash after a string');
    check(lex('v = `t` / 2;').errs, ['LEX L1: slash'], 'BA-4 slash after a template');
    check(lex('u = `t${a}u` / 2;').errs, ['LEX L1: slash'], 'BA-4 slash after a template with ${}');
    check(lex('x = (a + b) / 2;').errs, ['LEX L1: slash'], 'BA-4 slash after )');
    check(lex('f(x)\n/ 2;').errs, ['LEX L2: slash'], 'BA-4 slash after ) on the next line');
    const tN16 = TEXT + '\nif (zz) /\'/.test(zz); zz.flags |= FLAG_QUEUED; zz = /\'/;\n';
    const kN16 = makeLiner(tN16)(tN16.indexOf('if (zz) /\'/'));
    check(checkFlags(tN16), ['LEX L' + kN16 + ': slash', 'LEX L' + kN16 + ': slash'], 'BA-4 N16 hidden FLAG use');
    check(checkFlags('const s = \'abc;\n'), ['LEX L1: unterminated'], 'BA-4 string');
    check(checkFlags('a;\n/* abc\ndef'), ['LEX L2: unterminated'], 'BA-4 block comment');
    check(checkFlags('a;\nb = `abc ${x}\n'), ['LEX L2: unterminated'], 'BA-4 template');
    check(lex('a = 1; // x / y').errs, [], 'BA-4 clean: line comment');
    check(lex('a = 1; /* x / y */ b = 2;').errs, [], 'BA-4 clean: block comment');
    check(lex('s = \'a/b\' + "c/d";').errs, [], 'BA-4 clean: slash in strings');
    check(lex('t = `a/b${x}c/d`;').errs, [], 'BA-4 clean: slash in template text');
    // SPEC A5 (REVIEW-r6 N28 / N29 / N30): only LF, TAB and printable ASCII other than the backslash, ANYWHERE; one `char` per code unit
    check(lex('a = 1;\rb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 CR alone in code');
    check(lex('// zz\r var zzh = 1;\nb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 CR alone in a line comment');
    check(lex('s = "a\rb";').errs, ['LEX L1: char'], 'BA-4 A5 CR alone in a string');
    check(lex('a = 1;\r\nb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 CR LF in code');
    check(lex('// zz\r\nb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 CR LF in a line comment');
    check(lex('t = `a\r\nb`;').errs, ['LEX L1: char'], 'BA-4 A5 CR LF in template text');
    check(lex('a = 1;\u2028b = 2;').errs, ['LEX L1: char'], 'BA-4 A5 U+2028 in code');
    check(lex('// zz\u2028var zzh = 1;\n').errs, ['LEX L1: char'], 'BA-4 A5 U+2028 in a line comment');
    check(lex('s = "a\u2028b";').errs, ['LEX L1: char'], 'BA-4 A5 U+2028 in a string');
    check(lex('a = 1;\u2029b = 2;').errs, ['LEX L1: char'], 'BA-4 A5 U+2029 in code');
    check(lex('// zz\u2029var zzh = 1;\n').errs, ['LEX L1: char'], 'BA-4 A5 U+2029 in a line comment');
    check(lex('t = `a\u2029b`;').errs, ['LEX L1: char'], 'BA-4 A5 U+2029 in template text');
    check(lex('a = 1;\u000bb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 VT 0x0B in code');
    check(lex('/* zz\u000b */ b = 2;').errs, ['LEX L1: char'], 'BA-4 A5 VT 0x0B in a block comment');
    check(lex('s = \'a\u0000b\';').errs, ['LEX L1: char'], 'BA-4 A5 NUL in a string');
    check(lex('a = 1;\u001fb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 0x1F, the last control below space');
    check(lex('a = 1;\u007fb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 DEL 0x7F');
    check(lex('x = 2 \u00d7 3;').errs, ['LEX L1: char'], 'BA-4 A5 U+00D7 in code (the accepted false red)');
    check(lex('// 2 \u00d7 3\nb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 U+00D7 in a line comment (the accepted false red)');
    check(lex('s = "5 \u00b5s";').errs, ['LEX L1: char'], 'BA-4 A5 U+00B5 in a string (the accepted false red)');
    check(lex('s = "\ud83d\ude00";').errs, ['LEX L1: char', 'LEX L1: char'], 'BA-4 A5 astral character: one per code unit');
    check(lex('zz.flags |= FL\\u0041G_QUEUED;').errs, ['LEX L1: char'], 'BA-4 A5 backslash in code (unicode escape)');
    check(lex('// a \\ b\nb = 2;').errs, ['LEX L1: char'], 'BA-4 A5 backslash in a line comment');
    check(lex('s = \'it\\\'s\';').errs, ['LEX L1: char', 'LEX L1: unterminated'], 'BA-4 A5 backslash in a string (no escape skipping)');
    check(lex('a = `x \\` FLAG_BOX \\${ FLAG_QUEUED } y`; b = 1;').errs, ['LEX L1: char', 'LEX L1: char', 'LEX L1: unterminated'], 'BA-4 A5 template escapes (no escape skipping)');
    check(lex('t = `a${FL\\u0041G_QUEUED}b`;').errs, ['LEX L1: char'], 'BA-4 A5 backslash in ${} code');
    check(lex('a;\nb;\n\u00d7').errs, ['LEX L3: char'], 'BA-4 A5 line number counts LF');
    check(lex('a;\rb;\n\u00d7').errs, ['LEX L1: char', 'LEX L2: char'], 'BA-4 A5 a CR does not start a line');
    check(lex('a = ~b; s = " ~";\n\tt = `\t`; // \t~\n').errs, [], 'BA-4 A5 clean: LF, TAB, space and ~');
    check(lex('\ufeffa = 1;').errs, ['LEX L1: char'], 'BA-4 A5 the first character of the text (a BOM)');
    // SPEC A6 (REVIEW-r7 N36): JS skips a first line that starts `#!`; a `#` as the FIRST character is a LEX error, a `#` anywhere else is not touched by it
    const tHF = '#!/*\nfunction zzf(n) { n.flags |= FLAG_QUEUED; } ' + TEXT;
    check(checkFlags(tHF), ['LEX L1: hash'], 'BA-4 A6 HB-FLG: FLAG_ use behind a #! line opening a block comment');
    check(lex('#').errs, ['LEX L1: hash'], 'BA-4 A6 a lone # first');
    check(lex('a = 1;\n#x').errs, [], 'BA-4 A6 clean: # on line 2');
    check(lex(' #x').errs, [], 'BA-4 A6 clean: # after a leading space');
    check(lex('\n#x').errs, [], 'BA-4 A6 clean: # after a leading LF');
    const tU = TEXT + '\nzz.flags |= FL\\u0041G_QUEUED;\n';
    const kU = makeLiner(tU)(tU.indexOf('zz.flags |= FL'));
    check(checkFlags(tU), ['LEX L' + kU + ': char'], 'BA-4 A5 K-UESC: unicode-escaped FLAG_ use');
    const sample = 'a /* c */ b\n"s"\n"t" `x ${ {a:1}.a } y` // z\nq';
    assert.equal(lex(sample).code.length, sample.length, 'code.length === text.length');
    assert.deepEqual(lex(sample).errs, [], 'sample: lex errs');
    assert.equal(lex(sample).code, 'a         b\n   \n          {a:1}.a          \nq', 'sample: masked code');
    check(checkFlags('function zz() { return /ab/.test(s); }'), ['LEX L1: slash', 'LEX L1: slash'], 'BA-4 regex after a keyword');
    check(checkFlags(TEXT + '\nfunction createRegistry() {}\n'), ['BOUNDS: function createRegistry x2'], 'BA-4 BOUNDS fail closed');
    check(checkFlags('a = `x\n${y}\nz`;\nq = /ab/.test(s);'), ['LEX L4: slash', 'LEX L4: slash'], 'BA-4 template line accounting');
    check(lex('a\n/ 2;').errs, ['LEX L2: slash'], 'BA-4 slash first on its line after a word');
    check(lex('t = `a${x / 2}b`;').errs, ['LEX L1: slash'], 'BA-4 slash inside ${}');
    const tD = TEXT + '\ndebugger\n/\'/.test(\'\'); zz.flags |= FLAG_QUEUED; zz = /\'/;\n';
    const kD = makeLiner(tD)(tD.indexOf('/\'/.test'));
    check(checkFlags(tD), ['LEX L' + kD + ': slash', 'LEX L' + kD + ': slash'], 'BA-4 N25 hidden FLAG use, line start after debugger');
});

// 14
test('139 BA-5: order digest, both arms (the gate)', () => {
    assert.equal(digestOf(TEXT), PIN, 'digest of the kernel');
    assert.equal(checkFlags(TEXT).filter((m) => m.startsWith('R6-vi')).length, 0, 'no R6-vi on the kernel');
    const M = model(TEXT);
    const a = pick('BA-5', M.sites, (s) => insideB(M.b, s));
    const t = mutate(TEXT, [makeBare(a)], 'BA-5');
    assert.notEqual(digestOf(t), PIN, 'the mutated text has another digest');
    const list = checkFlags(t);
    assert.equal(list.filter((m) => m.startsWith('R6-vi')).length, 0, 'gate: census off -> R6-vi silent\n' + list.join('\n'));
});

// 15
test('139 MF-m: the first receiver-blind site is seen by the census only', () => {
    const M = model(TEXT);
    const a = pick('MF-m', M.sites, (s) => rule3(mutate(TEXT, [dropComment(s)], 'MF-m')).length === 0);
    const n = CENSUS[a.name];
    const t = mutate(TEXT, [dropComment(a)], 'MF-m');
    check(checkFlags(t), ['R6-iv total 130 != 131', 'R6-iv ' + a.name + ' ' + (n - 1) + ' != ' + n], 'MF-m at L' + a.line + ' ' + a.name);
    const blind = M.sites.filter((s) => rule3(mutate(TEXT, [dropComment(s)], 'MF-m')).length === 0);
    // F-LATE-2 (1.6.1, LEDGER #143): 17 -> 16. disposeNode's COMPUTING test now reads `node.flags` (was the local `f`), so rule 3 sees its receiver.
    // 1.6.2: 16 -> 18. disposeNode's four (COMPUTING and the three kind reads of its local `f`) went; enterDeath has two (COMPUTING on `f`, and the
    // assignment `node.flags = 256`, which is no bit operand) and teardown four (COMPUTING x2, SIGNAL, COMPUTED on the parked flags `f`).
    assert.equal(blind.length, 18, 'MF-m blind count: ' + blind.length + '\n' + blind.map((s) => 'L' + s.line + ' ' + s.name).join('\n'));
});

// 16
// observed on the first run (G/gb1/b1-target.tap); only the R6-ii count (99) is independently derived (python count)
const HIST_FIXTURE = { 'R6-ii': 99, 'R6-iv': 18 };   // 1.6.2: 13 -> 17 = the total + one message per census name (12 -> 16); 18 with the spelling of the small fixes
test('139 CTL: the frozen old kernel (29731ff9) is red on R6-ii x 99', () => {
    const list = checkFlags(FIXTURE);
    const hist = {};
    for (const m of list) {
        const k = /^(R6-[a-z]+|LEX|BOUNDS)/.exec(m)[1];
        hist[k] = (hist[k] ?? 0) + 1;
    }
    const msg = 'CTL: ' + list.length + ' messages\n' + JSON.stringify(hist) + '\n' + list.join('\n');
    assert.equal(hist['R6-ii'], 99, msg);   // 99 = the python count G/G0.txt (independent of this checker)
    assert.ok(list.includes('R6-iv total 0 != 131'), msg);   // the pinned total moved 99 -> 111 (F-GL-1 B23) -> 124 -> 126 (1.6.2) -> 128 (rungc-163) -> 127 (rungc-split) -> 129 (fix171) -> 131 (land163); the fixture's 0 did not
    assert.deepEqual(hist, HIST_FIXTURE, msg);   // pinned from the first run (only the R6-ii count is independent)
});
