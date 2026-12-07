// test/106-bytecode-budget.test.mjs -- node_modules/@zakkster/lite-utils/bytecode-budget.sh: a root file of the
// installed devDependency @zakkster/lite-utils 1.4.3 (exact version; test/138 holds the full pin). This file runs
// the script, it does not mutate it: the script mutants live in lite-utils' own suite.
// Three groups: (0) identity, never skipped: sha256/8 of the file this test runs; (a) the script's own --self-test
// through one pure judge (selfTestFails), plus a teeth row that feeds canned results to the same judge (no bash,
// never skipped); (c) real report / gate runs of THIS node on a tiny driver written to a temp dir. The (c) rows pin
// properties that hold on every node major (count, the gate boundary at the measured length, the version refusal);
// the exact lengths are pinned only on v26.8.2, where they equal the LiteUtils fixture census (add 6, dup 6,19).
// DETERMINISTIC tier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '@zakkster', 'lite-utils', 'bytecode-budget.sh');
const CHECKS = 69;   // every ok line of --self-test in lite-utils 1.4.3; a version bump moves this literal
const SPAWN = { encoding: 'utf8', timeout: 120000, killSignal: 'SIGKILL' };

const skip = process.platform === 'win32' ? 'bash script: POSIX hosts only' : false;

function run(path, args) { return spawnSync('bash', [path, ...args], SPAWN); }

// Pure judge of one --self-test result r (the spawnSync shape: error, signal, status, stdout). Returns the code of
// every broken clause in the fixed order SPAWN, SIGNAL, EXIT, FAIL, COUNT, LAST; [] = spawned, not killed, exit 0,
// no FAIL line, exactly n ok lines, and the exact last line.
function selfTestFails(r, n) {
    const lines = (typeof r.stdout === 'string' ? r.stdout : '').split('\n');
    const nonEmpty = lines.filter((l) => l !== '');
    const fails = [];
    if (r.error != null) fails.push('SPAWN');
    if (r.signal != null) fails.push('SIGNAL');
    if (r.status !== 0) fails.push('EXIT');
    if (lines.some((l) => l.startsWith('FAIL '))) fails.push('FAIL');
    if (lines.filter((l) => l.startsWith('ok   ')).length !== n) fails.push('COUNT');
    if (nonEmpty[nonEmpty.length - 1] !== `self-test: ${n} check(s) ok`) fails.push('LAST');
    return fails;
}

// ---- (0) identity: the file this test runs is the 1.4.3 root (test/138 holds the full pin) ----
test('bytecode-budget.sh identity: sha256/8 of the installed @zakkster/lite-utils root is deeee04c', () => {
    assert.equal(createHash('sha256').update(readFileSync(SCRIPT)).digest('hex').slice(0, 8), 'deeee04c');
});

// ---- (a) self-test ----
test('bytecode-budget --self-test: every check passes', { skip }, () => {
    const r = run(SCRIPT, ['--self-test']);
    const f = selfTestFails(r, CHECKS);
    assert.deepEqual(f, [], f.join(',') + '\n' + r.stdout + r.stderr);
});

test('bytecode-budget --self-test judge has teeth: canned results give the exact failure codes (no bash)', () => {
    const n = CHECKS;
    const ok = (k) => 'ok   canned check\n'.repeat(k);
    const sum = (k) => `self-test: ${k} check(s) ok\n`;
    const CASES = [
        ['good', { status: 0, signal: null, stdout: ok(n) + sum(n) }, []],
        ['n - 1 ok lines', { status: 0, signal: null, stdout: ok(n - 1) + sum(n - 1) }, ['COUNT', 'LAST']],
        ['n + 1 ok lines', { status: 0, signal: null, stdout: ok(n + 1) + sum(n + 1) }, ['COUNT', 'LAST']],
        ['the old last line', { status: 0, signal: null, stdout: ok(n) + 'self-test: all checks passed\n' }, ['LAST']],
        ['a FAIL line, exit 1', { status: 1, signal: null, stdout: ok(n) + 'FAIL canned check\nself-test: 1 check(s) FAILED\n' },
            ['EXIT', 'FAIL', 'LAST']],
        ['exit 127, empty stdout', { status: 127, signal: null, stdout: '' }, ['EXIT', 'COUNT', 'LAST']],
        ['exit 0, empty stdout', { status: 0, signal: null, stdout: '' }, ['COUNT', 'LAST']],
        ['killed by SIGKILL', { status: null, signal: 'SIGKILL', stdout: ok(n) + sum(n) }, ['SIGNAL', 'EXIT']],
        ['spawn error, no stdout', { error: new Error('spawnSync bash ENOENT'), status: null, signal: null, stdout: null }, ['SPAWN', 'EXIT', 'COUNT', 'LAST']],
        ['the summary line is not the last line', { status: 0, signal: null, stdout: ok(n) + sum(n) + 'late line\n' }, ['LAST']],
    ];
    assert.deepEqual(CASES.map(([name, r]) => [name, selfTestFails(r, n)]), CASES.map(([name, , want]) => [name, want]));
});

// ---- (c) real runs of this node on a tiny driver ----
// bbAdd: one function; bbTwin: two distinct functions of one name (both gated); bbLazy: defined, never called.
const DRIVER_SRC = [
    'function bbAdd(a, b) { return a + b; }',
    'const bbTwinA = (function () { function bbTwin(x) { return x + 1; } return bbTwin; })();',
    'const bbTwinB = (function () { function bbTwin(x) { let y = x; y = y * 2; y = y + 3; return y - x; } return bbTwin; })();',
    'function bbLazy(x) { return x + 42; }',
    'let acc = 0;',
    'for (let r = 0; r < 3; r++) acc += bbAdd(r, 1) + bbTwinA(r) + bbTwinB(r);',
    'if (acc === -1) console.log(bbLazy(acc));',
    '',
].join('\n');

function withDriver(fn) {
    const dir = mkdtempSync(join(tmpdir(), 'bb-real-'));
    try {
        const drv = join(dir, 'driver.mjs');
        writeFileSync(drv, DRIVER_SRC);
        return fn(dir, drv);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}
function lens(out, fn) {
    const m = out.match(new RegExp('^  ' + fn + ': (\\d+) match\\(es\\): ([0-9,]+)$', 'm'));
    assert.ok(m, `no match line for ${fn}\n${out}`);
    return { n: Number(m[1]), lens: m[2].split(',').map(Number) };
}
function report(script, drv) {
    return run(script, ['--node', process.execPath, '--fn', 'bbAdd,bbTwin', drv]);
}
function gate(script, drv, max, ver = process.version) {
    return run(script, ['--node', process.execPath, '--max', max, '--node-version', ver, drv]);
}

test('bytecode-budget real report: bbAdd 1 match, bbTwin 2 distinct matches, both REPORTED (exit 0)', { skip }, () => {
    withDriver((dir, drv) => {
        const r = report(SCRIPT, drv);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /^VERDICT REPORTED$/m);
        assert.match(r.stdout, /^  bbAdd: REPORTED -- 1 match\(es\), not gated$/m);
        assert.match(r.stdout, /^  bbTwin: REPORTED -- 2 match\(es\), not gated$/m);
        const a = lens(r.stdout, 'bbAdd'), t = lens(r.stdout, 'bbTwin');
        assert.equal(a.n, 1); assert.equal(a.lens.length, 1);
        assert.equal(t.n, 2); assert.equal(t.lens.length, 2);
        assert.ok(t.lens[0] < t.lens[1], `bbTwin lengths in compile order, the short body first: ${t.lens}`);
        assert.ok(a.lens[0] > 0);
    });
});

test('bytecode-budget real report on node v26.8.2: exact lengths bbAdd 6, bbTwin 6,19 (LiteUtils fixture census)',
    { skip: skip || (process.version !== 'v26.8.2' ? 'lengths pinned for node v26.8.2 only, this is ' + process.version : false) }, () => {
        withDriver((dir, drv) => {
            const r = report(SCRIPT, drv);
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.deepEqual(lens(r.stdout, 'bbAdd').lens, [6]);
            assert.deepEqual(lens(r.stdout, 'bbTwin').lens, [6, 19]);
        });
    });

test('bytecode-budget real gate: max = the measured length is WITHIN (exit 0), max - 1 is OVER (exit 1)', { skip }, () => {
    withDriver((dir, drv) => {
        const r0 = report(SCRIPT, drv);
        assert.equal(r0.status, 0, r0.stdout + r0.stderr);
        const L = lens(r0.stdout, 'bbAdd').lens[0], T = Math.max(...lens(r0.stdout, 'bbTwin').lens);
        const w = gate(SCRIPT, drv, `bbAdd=${L},bbTwin=${T}`);
        assert.equal(w.status, 0, w.stdout + w.stderr);
        assert.match(w.stdout, /^VERDICT WITHIN$/m);
        assert.ok(w.stdout.includes(`  bbAdd: WITHIN -- every length <= max ${L}\n`), w.stdout);
        assert.ok(w.stdout.includes(`  bbTwin: WITHIN -- every length <= max ${T}\n`), w.stdout);
        const o = gate(SCRIPT, drv, `bbAdd=${L},bbTwin=${T - 1}`);
        assert.equal(o.status, 1, o.stdout + o.stderr);
        assert.match(o.stdout, /^VERDICT OVER$/m);
        assert.ok(o.stdout.includes(`  bbTwin: OVER -- length(s) ${T} > max ${T - 1}\n`), o.stdout);
    });
});

test('bytecode-budget real gate: a node-version mismatch and a never-compiled fn are NO-VERDICT (exit 2)', { skip }, () => {
    withDriver((dir, drv) => {
        const v = gate(SCRIPT, drv, 'bbAdd=999', 'v0.0.0');
        assert.equal(v.status, 2, v.stdout + v.stderr);
        // <bin> is the script's own absolute resolution of --node, so only its shape is pinned
        assert.ok(v.stdout.split('\n').some((l) => /^  bbAdd: NO-VERDICT -- node version mismatch: \/\S+ --version is /.test(l)
            && l.endsWith(` --version is ${process.version}, the maxima are for v0.0.0`)), v.stdout);
        assert.doesNotMatch(v.stdout, /match\(es\)/);   // refused before any probe
        const z = gate(SCRIPT, drv, 'bbLazy=999');
        assert.equal(z.status, 2, z.stdout + z.stderr);
        assert.match(z.stdout, /^  bbLazy: NO-VERDICT -- no function named 'bbLazy' in run 1 /m);
    });
});
