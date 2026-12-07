// test/94-inlining-budget-diff.test.mjs -- node_modules/@zakkster/lite-utils/inlining-budget-diff.sh --self-test.
// The script is a root file of the installed devDependency @zakkster/lite-utils 1.4.3 (exact version; test/138 holds
// the full pin). The real before / after trace runs are STATISTICAL / REPORTED tier and never part of npm test.
// This file runs the script, it does not mutate it: the script mutants live in lite-utils' own suite. Three rows:
// identity (sha256/8 of the file this test runs, never skipped), the script's own --self-test through one pure judge
// (selfTestFails), and a teeth row that feeds canned results to the same judge (no bash, never skipped).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '@zakkster', 'lite-utils', 'inlining-budget-diff.sh');
const CHECKS = 113;   // every ok line of --self-test in lite-utils 1.4.3; a version bump moves this literal
const skip = process.platform === 'win32' ? 'bash script: POSIX hosts only' : false;

function selfTest(path) {
    return spawnSync('bash', [path, '--self-test'], { encoding: 'utf8', timeout: 300000, killSignal: 'SIGKILL' });
}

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

test('inlining-budget-diff.sh identity: sha256/8 of the installed @zakkster/lite-utils root is 085e4f6b', () => {
    assert.equal(createHash('sha256').update(readFileSync(SCRIPT)).digest('hex').slice(0, 8), '085e4f6b');
});

test('inlining-budget-diff --self-test: every check passes', { skip }, () => {
    const r = selfTest(SCRIPT);
    const f = selfTestFails(r, CHECKS);
    assert.deepEqual(f, [], f.join(',') + '\n' + r.stdout + r.stderr);
});

test('inlining-budget-diff --self-test judge has teeth: canned results give the exact failure codes (no bash)', () => {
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
