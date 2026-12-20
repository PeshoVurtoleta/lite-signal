// lex.mjs -- pure source masker for the r1 source-reading tests (139, 140). No import, no fs, no env, no globals
// written. The engine file is only ever read as TEXT by the caller; nothing here executes it.
//
// lex(text) -> { code, blocks, errs }
//   code.length === text.length. Comment bodies, string bodies, their delimiters, a template's text and the
//   `${` / matching `}` pair become spaces; newlines are kept; the inside of a template `${ ... }` stays code.
//   blocks = the block comments [{ start, end, line, text }] (end = offset after the closing star-slash; text = the
//   comment as written, delimiters included; line = 1-based line of its start).
//   errs = ['LEX L1: hash' | 'LEX L<n>: char' | 'LEX L<n>: slash' | 'LEX L<n>: unterminated'] (fail closed, never
//   a guess). SPEC A6: a `#` as the FIRST character of the text is the `hash` error, pushed first (JS skips a first
//   line that starts `#!`; this lexer would read it as code); a `#` anywhere else is not touched by it. SPEC A5:
//   every character other than LF, TAB and printable ASCII 0x20..0x7E without the backslash, anywhere in the text,
//   is the `char` error, one per UTF-16 code unit, found by a pre-pass before the masking (n counts LF only); no
//   escape sequence is skipped. SPEC A4: every `/` that does not start a comment and is not inside a comment, a
//   string or a template's text is the `slash` error, one per `/`.
// bounds(code) -> { start, end, err }
//   start = offset of the first character of the unique createRegistry header line, end = offset of the `}` that
//   closes it (that `}` is column 0 and the first `^}` line after start). err = null or the BOUNDS message.
// registryTokens(code, b) -> [{ kw, idx }]   keyword tokens let / var / const / function at registry scope, i.e.
//   brace depth 1 inside the bounds AND paren depth 0 (a `for (let i` has paren depth 1; a nested body has depth 2).
// declarators(code, idx) -> [name]   every name a let / var / const statement at idx declares (the statement ends at its depth-0 `;`).
// makeLiner(text) -> (offset) => 1-based line number.

function isWordChar(c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '$';
}

export function makeLiner(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
    return (off) => {
        let lo = 0, hi = starts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= off) lo = mid; else hi = mid - 1;
        }
        return lo + 1;
    };
}

export function lex(text) {
    const n = text.length;
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = text[i];
    const blocks = [];
    const errs = [];
    // SPEC A6: a `#` as the FIRST character of the text is an error (JS skips a first line that starts `#!`; this lexer would read it as code)
    if (text.charCodeAt(0) === 35) errs.push('LEX L1: hash');
    // SPEC A5: only LF, TAB and printable ASCII other than the backslash; any other character anywhere is an error
    for (let k = 0, ln = 1; k < n; k++) {
        const u = text.charCodeAt(k);
        if (u === 10) { ln++; continue; }
        if (u === 9 || (u >= 0x20 && u <= 0x7e && u !== 0x5c)) continue;
        errs.push('LEX L' + ln + ': char');
    }
    const tplDepths = [];   // brace depth of the enclosing code, one entry per open `${`
    let cur = 0;            // brace depth inside the current `${` (or the top level)
    let line = 1;
    const blank = (a, b) => { for (let k = a; k < b && k < n; k++) if (text[k] !== '\n') out[k] = ' '; };
    const countLines = (a, b) => { let c = 0; for (let k = a; k < b && k < n; k++) if (text[k] === '\n') c++; return c; };
    // Template text scanner: from just after the opening backtick (or the closing brace of a `${}`).
    // Returns { next, resume, ok }: resume = it stopped at a `${` (code resumes), ok = false when unterminated.
    const scanTemplate = (from, startLine) => {
        let k = from;
        while (k < n) {
            const c = text[k];
            if (c === '`') { blank(from, k + 1); return { next: k + 1, resume: false, ok: true }; }
            if (c === '$' && text[k + 1] === '{') { blank(from, k + 2); return { next: k + 2, resume: true, ok: true }; }
            k++;
        }
        errs.push('LEX L' + startLine + ': unterminated');
        blank(from, n);
        return { next: n, resume: false, ok: false };
    };
    let i = 0;
    while (i < n) {
        const c = text[i];
        if (c === '\n') { line++; i++; continue; }
        if (c === '/' && text[i + 1] === '/') {
            let e = text.indexOf('\n', i);
            if (e < 0) e = n;
            blank(i, e);
            i = e;
            continue;
        }
        if (c === '/' && text[i + 1] === '*') {
            const e = text.indexOf('*/', i + 2);
            if (e < 0) { errs.push('LEX L' + line + ': unterminated'); blank(i, n); i = n; continue; }
            blocks.push({ start: i, end: e + 2, line, text: text.slice(i, e + 2) });
            blank(i, e + 2);
            line += countLines(i, e + 2);
            i = e + 2;
            continue;
        }
        if (c === '\'' || c === '"') {
            let k = i + 1, ok = false;
            while (k < n) {
                const d = text[k];
                if (d === '\n') break;
                if (d === c) { ok = true; break; }
                k++;
            }
            if (!ok) { errs.push('LEX L' + line + ': unterminated'); blank(i, k); i = k; continue; }
            blank(i, k + 1);
            i = k + 1;
            continue;
        }
        if (c === '`') {
            const startLine = line;
            blank(i, i + 1);
            const r = scanTemplate(i + 1, startLine);
            line += countLines(i + 1, r.next);
            i = r.next;
            if (r.ok && r.resume) { tplDepths.push(cur); cur = 0; }
            continue;
        }
        if (c === '{') { cur++; i++; continue; }
        if (c === '}') {
            if (tplDepths.length > 0 && cur === 0) {
                // the closing brace of a `${ }`: blank it and go back to the template text
                out[i] = ' ';
                cur = tplDepths.pop();
                const startLine = line;
                const r = scanTemplate(i + 1, startLine);
                line += countLines(i + 1, r.next);
                i = r.next;
                if (r.ok && r.resume) { tplDepths.push(cur); cur = 0; }
                continue;
            }
            cur--; i++; continue;
        }
        if (c === '/') {
            // not a comment start (both comment forms are taken above): ALWAYS an error (SPEC A4, "no slash at
            // all"); the lexer never tells a division from a regex literal; a real one in the engine is a false red
            errs.push('LEX L' + line + ': slash');
            i++;
            continue;
        }
        i++;
    }
    return { code: out.join(''), blocks, errs };
}

export function bounds(code) {
    const re = /^(export\s+)?function createRegistry\b/gm;
    const heads = [];
    let m;
    while ((m = re.exec(code)) !== null) heads.push(m.index);
    if (heads.length !== 1) return { start: -1, end: -1, err: 'BOUNDS: function createRegistry x' + heads.length };
    const start = heads[0];
    let depth = 0, open = -1, end = -1;
    for (let k = start; k < code.length; k++) {
        const c = code[k];
        if (c === '{') { depth++; if (open < 0) open = k; }
        else if (c === '}') {
            depth--;
            if (open >= 0 && depth === 0) { end = k; break; }
        }
    }
    const re2 = /^}/gm;
    re2.lastIndex = start;
    const first = re2.exec(code);
    if (end < 0 || first === null || first.index !== end) return { start, end, err: 'BOUNDS: close mismatch' };
    return { start, end, err: null };
}

export function declarators(code, idx) {
    const names = [];
    let d = 0, from = idx + /^[a-z]+/.exec(code.slice(idx, idx + 8))[0].length;
    const add = () => { const m = /^\s*([\w$]*)/.exec(code.slice(from, from + 200)); names.push(m[1]); };
    add();
    for (let k = from; k < code.length; k++) {
        const c = code[k];
        if (c === '(' || c === '[' || c === '{') d++;
        else if (c === ')' || c === ']' || c === '}') d--;
        else if (d === 0 && c === ';') break;
        else if (d === 0 && c === ',') { from = k + 1; add(); }
    }
    return names;
}

export function registryTokens(code, b) {
    const toks = [];
    let brace = 0, paren = 0;
    for (let k = b.start; k <= b.end; k++) {
        const c = code[k];
        if (c === '{') brace++;
        else if (c === '}') brace--;
        else if (c === '(') paren++;
        else if (c === ')') paren--;
        else if (isWordChar(c)) {
            let e = k;
            while (e < code.length && isWordChar(code[e])) e++;
            if (!(k > 0 && code[k - 1] === '.')) {
                const w = code.slice(k, e);
                if (brace === 1 && paren === 0 && (w === 'let' || w === 'var' || w === 'const' || w === 'function')) {
                    toks.push({ kw: w, idx: k });
                }
            }
            k = e - 1;
        }
    }
    return toks;
}
