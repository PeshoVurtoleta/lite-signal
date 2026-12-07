// test/138-lite-utils-pin.test.mjs -- pins the devDependency @zakkster/lite-utils at an exact version:
// the sha256 + byte length of the two vendored-then-adopted scripts it ships (bytecode-budget.sh,
// inlining-budget-diff.sh), the package.json pin (exact, dev only, never a runtime dependency), the
// installed package.json, the package-lock.json entry, and the two npm scripts that call the scripts.
// Every check is a pure predicate over a Buffer or a parsed object; each TEETH row feeds literal
// mutants to the SAME predicate. No bash is spawned and no row carries a skip option.
// A missing package makes rows RED (readFileSync throws; no guard on purpose). DETERMINISTIC tier.
// A lite-utils version bump edits THIS file (the full pins: VERSION, RESOLVED, INTEGRITY, the two hashes +
// lengths, and the version / URL / integrity literals in rows 5 - 10) and, in tests 94 / 106 / 118, the
// sha256/8 identity literals and the "1.4.3" mentions; it re-counts CHECKS (113 / 69) in tests 94 / 106.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const NAME = '@zakkster/lite-utils';
const VERSION = '1.4.3';
const BB = { file: 'bytecode-budget.sh', sha: 'deeee04c9bfc46c7a0ec366c4e4ec4e64bbfd2a4baabf34191f58c10c4588288', len: 123574 };
const IBD = { file: 'inlining-budget-diff.sh', sha: '085e4f6b589f52f9b574083695207a1931989554cd2f2c98310f1a31b004957a', len: 145610 };
const RESOLVED = 'https://registry.npmjs.org/@zakkster/lite-utils/-/lite-utils-1.4.3.tgz';
const INTEGRITY = 'sha512-dy9we9LYH5VZFZTpvALEUKkmwoe6+gKTLEpq60QomKRb4sARDqsSI6eNXufalE8NzuQ/x0FRP83Et+MUjFApuw==';
const SCRIPT_IBD = 'bash node_modules/@zakkster/lite-utils/inlining-budget-diff.sh';
const SCRIPT_BB = 'bash node_modules/@zakkster/lite-utils/bytecode-budget.sh';

const pkgUrl = (f) => new URL('../node_modules/@zakkster/lite-utils/' + f, import.meta.url);
const readBb = () => readFileSync(pkgUrl(BB.file));
const readIbd = () => readFileSync(pkgUrl(IBD.file));
const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'));

// ---- predicates (pure) ----
function pinOk(buf, want) {
    return createHash('sha256').update(buf).digest('hex') === want.sha && buf.length === want.len;
}
function manifestOk(pkg) {
    return pkg.devDependencies?.[NAME] === VERSION
        && Object.keys(pkg.dependencies ?? {}).length === 0
        && !(NAME in (pkg.peerDependencies ?? {}))
        && !(NAME in (pkg.optionalDependencies ?? {}));
}
function installedOk(p) {
    return p.name === NAME && p.version === VERSION;
}
function lockOk(lock) {
    const entry = lock.packages?.['node_modules/' + NAME];
    if (!entry) return false;
    return entry.version === VERSION
        && entry.resolved === RESOLVED
        && entry.integrity === INTEGRITY
        && entry.dev === true
        && lock.packages[''].devDependencies?.[NAME] === VERSION;
}
function scriptsOk(pkg) {
    return pkg.scripts?.['inline-budget-diff'] === SCRIPT_IBD
        && pkg.scripts?.['bytecode-budget'] === SCRIPT_BB;
}

// ---- literal good objects ----
const goodManifest = () => ({ devDependencies: { [NAME]: VERSION } });
const goodInstalled = () => ({ name: NAME, version: VERSION });
const goodLock = () => ({
    packages: {
        '': { devDependencies: { [NAME]: VERSION } },
        ['node_modules/' + NAME]: { version: VERSION, resolved: RESOLVED, integrity: INTEGRITY, dev: true },
    },
});
const goodScripts = () => ({ scripts: { 'inline-budget-diff': SCRIPT_IBD, 'bytecode-budget': SCRIPT_BB } });

function flipMiddle(buf) {
    const c = Buffer.from(buf);
    c[c.length >> 1] ^= 1;
    return c;
}
const appendNl = (buf) => Buffer.concat([buf, Buffer.from('\n')]);

test('1 PIN bytecode-budget.sh: sha256 + byte length', () => {
    assert.equal(pinOk(readBb(), BB), true);
});

test('2 PIN inlining-budget-diff.sh: sha256 + byte length', () => {
    assert.equal(pinOk(readIbd(), IBD), true);
});

test('3 TEETH bytecode-budget.sh: a flipped byte, an appended newline, a prefix-only hash match or a wrong length fails the pin', () => {
    const b = readBb();
    assert.equal(pinOk(flipMiddle(b), BB), false);
    assert.equal(pinOk(appendNl(b), BB), false);
    assert.equal(pinOk(b, { ...BB, sha: BB.sha.slice(0, 8) + '0'.repeat(56) }), false);
    assert.equal(pinOk(b, { ...BB, len: BB.len + 1 }), false);
});

test('4 TEETH inlining-budget-diff.sh: a flipped byte, an appended newline, a prefix-only hash match or a wrong length fails the pin', () => {
    const b = readIbd();
    assert.equal(pinOk(flipMiddle(b), IBD), false);
    assert.equal(pinOk(appendNl(b), IBD), false);
    assert.equal(pinOk(b, { ...IBD, sha: IBD.sha.slice(0, 8) + '0'.repeat(56) }), false);
    assert.equal(pinOk(b, { ...IBD, len: IBD.len + 1 }), false);
});

test('5 PIN package.json: exact devDependency, no runtime or peer entry', () => {
    const pkg = readJson(new URL('../package.json', import.meta.url));
    assert.equal(pkg.devDependencies[NAME], '1.4.3');
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
    assert.equal(NAME in (pkg.peerDependencies ?? {}), false);
    assert.equal(NAME in (pkg.optionalDependencies ?? {}), false);
    assert.equal(manifestOk(pkg), true);
});

test('6 TEETH manifest predicate: ranges, wrong versions, wrong sections rejected', () => {
    for (const v of ['^1.4.3', '~1.4.3', '>=1.4.3', '=1.4.3', 'v1.4.3', '1.4.2', '1.4.30']) {
        assert.equal(manifestOk({ devDependencies: { [NAME]: v } }), false, v);
    }
    assert.equal(manifestOk({ devDependencies: {} }), false, 'missing');
    assert.equal(manifestOk({ dependencies: { [NAME]: VERSION }, devDependencies: { [NAME]: VERSION } }), false, 'dependencies');
    assert.equal(manifestOk({ peerDependencies: { [NAME]: VERSION }, devDependencies: { [NAME]: VERSION } }), false, 'peer');
    assert.equal(manifestOk({ optionalDependencies: { [NAME]: VERSION }, devDependencies: { [NAME]: VERSION } }), false, 'optional');
    assert.equal(manifestOk({ dependencies: { 'left-pad': '1.3.0' }, devDependencies: { [NAME]: VERSION } }), false, 'another runtime dep');
    assert.equal(manifestOk(goodManifest()), true, 'good');
});

test('7 PIN installed lite-utils package.json: name + version', () => {
    const p = readJson(pkgUrl('package.json'));
    assert.deepEqual([p.name, p.version], ['@zakkster/lite-utils', '1.4.3']);
    assert.equal(installedOk(p), true);
});

test('8 TEETH installed predicate: other versions and names rejected', () => {
    assert.equal(installedOk({ name: NAME, version: '1.4.2' }), false);
    assert.equal(installedOk({ name: NAME, version: '1.4.4' }), false);
    assert.equal(installedOk({ name: '@zakkster/lite-utilz', version: VERSION }), false);
    assert.equal(installedOk(goodInstalled()), true);
});

test('9 PIN package-lock.json: version, resolved, integrity, dev, root devDependencies', () => {
    const lock = readJson(new URL('../package-lock.json', import.meta.url));
    const entry = lock.packages['node_modules/@zakkster/lite-utils'];
    assert.deepEqual([entry.version, entry.resolved, entry.integrity, entry.dev], [
        '1.4.3',
        'https://registry.npmjs.org/@zakkster/lite-utils/-/lite-utils-1.4.3.tgz',
        'sha512-dy9we9LYH5VZFZTpvALEUKkmwoe6+gKTLEpq60QomKRb4sARDqsSI6eNXufalE8NzuQ/x0FRP83Et+MUjFApuw==',
        true,
    ]);
    assert.equal(lock.packages[''].devDependencies[NAME], '1.4.3');
    assert.equal(lockOk(lock), true);
});

test('10 TEETH lock predicate: wrong version, resolved, dev, integrity, missing entry, ranged root rejected', () => {
    const key = 'node_modules/' + NAME;
    let l = goodLock(); l.packages[key].version = '1.4.2';
    assert.equal(lockOk(l), false, 'version');
    l = goodLock(); l.packages[key].dev = false;
    assert.equal(lockOk(l), false, 'dev false');
    l = goodLock(); delete l.packages[key].dev;
    assert.equal(lockOk(l), false, 'dev deleted');
    l = goodLock(); l.packages[key].integrity = '';
    assert.equal(lockOk(l), false, 'integrity');
    l = goodLock(); l.packages[key].resolved = 'https://example.invalid/@zakkster/lite-utils/-/lite-utils-1.4.3.tgz';
    assert.equal(lockOk(l), false, 'resolved');
    l = goodLock(); delete l.packages[key];
    assert.equal(lockOk(l), false, 'entry deleted');
    l = goodLock(); l.packages[''].devDependencies[NAME] = '^1.4.3';
    assert.equal(lockOk(l), false, 'root range');
    assert.equal(lockOk(goodLock()), true, 'good');
});

test('11 PIN package.json scripts: both call the installed lite-utils scripts', () => {
    const pkg = readJson(new URL('../package.json', import.meta.url));
    assert.equal(pkg.scripts['inline-budget-diff'], 'bash node_modules/@zakkster/lite-utils/inlining-budget-diff.sh');
    assert.equal(pkg.scripts['bytecode-budget'], 'bash node_modules/@zakkster/lite-utils/bytecode-budget.sh');
    assert.equal(scriptsOk(pkg), true);
});

test('12 TEETH scripts predicate: old bench paths and missing scripts rejected', () => {
    assert.equal(scriptsOk({ scripts: { 'inline-budget-diff': 'bash bench/inlining-budget-diff.sh', 'bytecode-budget': SCRIPT_BB } }), false);
    assert.equal(scriptsOk({ scripts: { 'inline-budget-diff': SCRIPT_IBD, 'bytecode-budget': 'bash bench/bytecode-budget.sh' } }), false);
    assert.equal(scriptsOk({ scripts: { 'bytecode-budget': SCRIPT_BB } }), false);
    assert.equal(scriptsOk({ scripts: { 'inline-budget-diff': SCRIPT_IBD } }), false);
    assert.equal(scriptsOk(goodScripts()), true);
});
