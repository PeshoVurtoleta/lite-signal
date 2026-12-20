/**
 * F-LATE-1 (LiteSignal 1.6.1): a top-level dispose / owner re-run closes with ONE flush AFTER the node is fully disposed, so a
 * cleanup or listener write cannot run a late body of the disposing node, create a child that outlives it, or loop (LEDGER #132;
 * error policy #64 = batch()'s finally; R-1 (1.6.2, replaces #56): a throwing cleanup no longer keeps its node live; #80 the closing flush is shielded and its
 * observer / owner restore is gen-checked; #70 the new cold closures; #93 / #142 test/142 stays green).
 *
 * Oracle (independent of the coder): .handoff/f-late-1/PLAN.md ASSERTIONS A5-A15 + OA-2. Row bodies are the research kernels,
 * copied VERBATIM into test/fixtures/f-late-1/*.mjs (hang, rows-c1, rows, p3, gap, gap2, gap3, lc, risk, pull, hunt, hunt2, hunt3,
 * hunt4, probe = r8 / r10 / r5 / review2 / r12 / r13 / r14 / r15 oracle sources; rows-new.mjs = rows written from the spec:
 * SNAPCF RESTORE RESTORET RESTOREOWN FLUSHREV-G/-O EPOCH-G/-O NOGEN-O BT-W BT2-W OWN-BT OWN-T1 LATE-G/-O).
 * Each fixture runs in its OWN child under spawnSync (timeout + killSignal SIGKILL, so a
 * regression that loops FAILS instead of hanging; the D1 / G1 / G2 listeners are capped at 50 inside the kernels) and prints one
 * line per row; every line below is pinned in FULL (deepEqual of the whole line) to the recorded output of the C19 research
 * build (F/r15/out-C19, F/r15/c19/C19) or, for A10, to the spec (Q10 (a): the disposeDepth test comes first -> SNAPB / SNAPF read
 * "(dispose in progress)"; C19 itself said "(flush/batch/track in progress)").
 *
 * 1.6.2 (dispose redesign, rulings R-1 and "dead at entry"): a node is out of service before the first callback of its disposal runs, and a
 * disposal always finishes. "1.6.1: ..." comments give the old values. The A11 rows (TH THB D2-* D6 D7 PL1) pinned the late bodies that 1.6.1 left
 * (a held thunk, a read of the dying computed); they now pin the rule and are red on 1.6.1 (636fa1c9); all but D2-reset also on the mutant LATEBODY.
 * Titles: [A5] ... [A15] = the PLAN assertion. Rows that also pass on the base build cb17aa7c are regression
 * pins (the unit's must-fail run on cb17aa7c lists them); the others are red on base.
 * Mutants (A13 + NAMED MUTANTS) are cut from the LIVE ../Signal.js by count-checked replacement (exactly one match or the row fails)
 * into a mkdtemp dir and run through the same fixtures; the red set is asserted. Nothing reads .handoff at run time.
 * A14 (GC) / A15 (retention) run in children via test/fixtures/f-late-1/child.mjs; a child that lacks gc or is killed FAILS its row.
 * No todo, no skip.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ENGINE_PATH = fileURLToPath(new URL("../Signal.js", import.meta.url));
const FIXDIR = fileURLToPath(new URL("./fixtures/f-late-1/", import.meta.url));
const CHILD_PATH = FIXDIR + "child.mjs";
const LEAK = import.meta.resolve("@zakkster/lite-leak");
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
// the kernels read ONLY / UNCAP from the environment (debug switches): never inherit them
const ENV = (() => { const e = { ...process.env }; delete e.ONLY; delete e.UNCAP; return e; })();

// ---------------------------------------------------------------------------------------------------------------------------------------
// Expected lines (see the header for the source of every group).
// ---------------------------------------------------------------------------------------------------------------------------------------
// 1.6.2, R-1 (class B): the node is gone although its cleanup or listener threw, so no later run and one live node less (1.6.1: it stayed live and
// ran again, LEDGER #56): BT BT1 Q4-E1 Q4-E2 THT QB THFT D3-* D5 D9 D10 D11-* OWN-BT. Which error surfaces did not change (#64).
// 1.6.2, dead at entry (class E): no body of a dying node runs, its handle reads undefined: TH THB THF D2-* D6 D7 PL1 PL2 (1.6.1: one late body
// with a child that outlived the node, or a read of the old value).
const EXPECT = {
    "hang": [
        "dispose none body 0 onDisconnect 1 live 2",
    ],
    "rows-c1": [
        "D1-top OK dispose none body 0 disc 1 links 0 after +0",
        "D1-api OK dispose none body 0 disc 1 links 0 after +0",
        "D1-batch OK dispose none body 0 disc 1 links 0 after +0",
        "D1-flush OK dispose none body 0 disc 1 links 1 after +0",
        "D1-owner OK dispose none body 0 disc 1 links 0 after +0",
        "D1-reset OK dispose none body 0 disc 1 links 0 after +0",
        "BT INFO got Y e2 1 live 2",
        "BT1 INFO got X live 0",
        "BT2 INFO got Y e2 1 live 2",
        "TM INFO cleanup-after-write,E2,dispose-returned",
    ],
    "rows": [
        "L1 OK body 0 kids 0 live 1",
        "L2 OK child runs per write 1,0,0,0 live 4",
        "L3 OK after dispose 2 after reset 0",
        "L4 OK owner body 0 live 1",
        "L5 OK body 0 kids 0 live 1",
        "L6 OK body 0 kids 0 live 3",
        "L7 OK B body 0 kids 0 live 1",
        "L8 OK body 0 live 1",
        "Q1-R1 INFO run00,cl,run11 live 3",
        "Q1-R2 INFO run00,ccl,run11 live 4",
        "Q3-O1 INFO cl,cl-end,O1,returned live 2",
        "Q3-O2 INFO returned",
        "Q4-E1 INFO err c body 0 kids 0 live 1 | after write body 0 live 1",
        "Q4-E2 INFO err o live 2",
        "Q4-E3 INFO err o after-set live 2",
        "Q5-S1 OK body 0 sched 0 kids 0 live 1",
        "Q5-S2 OK thunks 0 body 0 kids 0 live 1",
        "Q5-K1 OK C late body 0 kids 0 live 5",
        "Q5-K2 INFO K body 0 kids 0 seen 0; live 2",
        "Q5-K3 OK K late body 0 kids 0 live 5",
        "Q5-RS OK body 0 live 0",
        "Q5-RO OK body 0 live 1",
        "Q6-H1 OK body 0 live 1",
        "Q6-RC OK new runs 2 child runs 0 live 3",
        "Q6-OW OK O body 0 B runs 0 live 1",
        "Q6-OW2 OK O body 0 B runs 0 live 1",
        "Q6-OW3 OK O body 0 B runs 0 live 1",
        "Q6-DS INFO cl,disc",
        "RE-K OK dispose none X created 1 X runs on 2 writes 2 live 4",
        "RE-KO OK dispose none X created 1 X runs on 2 writes 2 live 4",
        "RE-E INFO dispose none X created 1 X runs on 2 writes 2 live 2",
        "TH OK pend 1 dispose none | body 0 kids 0 live 1 | after write pend 0 body 0 live 1",
        "THT INFO dispose cl body 0 pend 0 | after write pend 0 body 0 live 1",
        "THN OK body 0 live 1",
        "THX INFO first 1 after w1 1 after w2 2 live 2",
        "THS INFO body 1 s 1 err none",
        "THSELF INFO THROW CycleError: Infinite effect loop detected.",
        "SNAPP INFO pending [lite-signal] snapshot: graph not settled (schedul | drained ok",
        "QB INFO dispose cl body in batch 0 after write 0 live 1",
        "SELF INFO body 1 kids 1 live 4 | child after 2 live 7 snap ok",
        "SELFT INFO err none set cl body 1 live 2 | after write body 2 live 2",
        "NEST INFO Ecl,Fcl,Fcl-end,Ecl-end,G1,ret live 2",
        "DESTROY INFO cl,H0,H1 dispose [lite-signal] destroy: graph not settled (dispose  after ok",
        "SNAPB INFO (dispose in progress)",
        "SNAPF INFO (dispose in progress)",
        "SNAPT INFO (flush/batch/track in progress) live 3",
        "THF INFO dispose none body 0 | after write body 0 live 1",
        "THFT INFO dispose cl body 0 pend 0 drained 0 | after write body 0 live 1",
        "THB OK dispose none | body 0 kids 0 live 1",
    ],
    "p3": [
        "D1-sync-nocl dispose none body 0 kids 0 kidsAfterWrite 0 live 2",
        "D1-sync-cl dispose none body 0 kids 0 live 2",
        "D1-plain-nocl dispose none body 0 kids 0 live 2",
        "D2-thunk-depwalk-nocl pend 1 dispose none body 0 kids 0 live 2",
        "D2-thunk-depwalk-cl pend 1 dispose none body 0 kids 0 live 2",
        "D3-top dispose cl pend 1 sameThunk n/a calls 1 body 0 | after write body 0 live 1",
        "D3-batch dispose cl pend 0 sameThunk n/a calls 0 body 0 | after write body 0 live 1",
        "D5-neverran-throw dispose cl pend 1 sameThunk n/a calls 1 body 0 | after write body 0 live 1",
        "D6-reset-thunk pend 1 reset none body 0 kids 0 live 0",
        "D7-nested-sched pend 1 dispose none body 0 kids 0 live 1",
        "D9-batch-sync-throw dispose cl body 0 | after write body 0 live 1",
        "D10-snap-after-throw marked 0 flags signal:32",
        "D2-reset live after dispose 2 orphan runs on write 0 reset none live 0",
        "D2-batch body 0 kids 0 live 2",
        "D11-disc dispose disc live 2 effFlags  | w1 pend 0 body 0 | w2 pend 0 body 0",
        "D11-op4 dispose op4 live 2 effFlags  | w1 pend 0 body 0 | w2 pend 0 body 0",
    ],
    "gap": [
        "G1-K1-D1 read none C bodies 1 (1 = new C first run) disc 1 live 5 links 3",
        "G2-DS-D1 thunk none C bodies 1 (1 = new C first run) disc 1 live 5 links 3",
        "G3-DS-late C late body 0 kids 0 live 5",
        "G4-leftover set none | dispose(unrelated) none runs during dispose 0",
        "G5-in-computed read none log k,xcl,E1,k-end, live 4",
        "G6-in-firstrun effect none log F,xcl,E1,F-end, live 4",
        "G7-F5-in-cleanup threw first live 1",
    ],
    "gap2": [
        "G1-K1-D1 read none C bodies 1 disc 1 live 5 links 3",
        "G2-DS-D1 thunk none C bodies 1 disc 1 live 5 links 3",
        "G4-pingpong THROW CycleError: flush passes exceeded",
    ],
    "gap3": [
        "G8-retained-thunk-D1 dispose none late bodies 0 disc 1 live 2 links 0",
        "G9-firstrun-throw-tail effect() threw Y log cl,cl-end,E-throws, live 2",
    ],
    "lc": [
        "LC1 none bodies 2 disc 1 kids 1 kidRunsOnWrite 1 live 6 links 4",
        "DR1 none bodies 1 | live 5 links 3 | owner disposed none live 3 links 0",
        "LC2 none bodies 2 disc 1 kids 1 kidRunsOnWrite 1 live 6 links 4",
        "DR2 none bodies 1 | live 5 links 3 | owner disposed none live 3 links 0",
    ],
    "risk": [
        "CK read none v 1 log cl,k,E1 live 5",
        "CE read Y v undefined | reread Y v undefined log cl,E-throws live 4",
        "SR drain none owner runs 1 x 1 pending 0 live 4",
        "SRC read none v 1 reread 1 k runs 1 x 1 live 4",
    ],
    "pull": [
        "PL1 dispose none body 0 kids 0 got undefined live 1",
        "PL2 dispose none body 0 got undefined live 1 links 0",
    ],
    "hunt": [
        "SNAP snap THROW [lite-signal] snapshot: graph not settled (flush/batch/track | read none v 1 live 3",
        "SNAPT snap THROW [lite-signal] snapshot: graph not settled (flush/batch/track | drain none live 3",
        "RESET reset ok | read none v undefined live 0",
        "SCHEDOBS k2 runs after p.set 0 F runs 2 x 1 live 8",
        "SCHEDOBST E queued by p.set 0 E runs after p.set 0 F runs 2 live 8",
        "CK2 read none v 1 | reread none v 1 log cl,EERR:CycleError: Circular,k live 5",
        "THROWT drain Y O runs 0 pend 1 log cl,F-throws live 4",
        "NEVERRAN drain Y body 1 log cl,F-throws,body live 3",
        "NEVERRAN-OK drain none body 1 log cl,F1,body live 3",
    ],
    "hunt2": [
        "DISPOBS E queued by p.set 0 E runs after p.set 0 F runs 2 live 5 links 2",
        "DISPOUTER read none v undefined F 1 | after live 7 links 2 | after y.set live 7 links 2",
        "DISPOUTERT drain none F 1 | after live 7 links 2 | y.set pend 0 live 7 links 2",
    ],
    "hunt3": [
        "RECYC read none F 1 | after live 8 links 2 | q runs on y.set 0 live 8 links 2",
        "RECYCT drain none F 1 | after live 8 links 2 | q runs on y.set 0 live 8 links 2",
        "BATCHRESET reset THROW [lite-signal] reset: graph not settled (batch in progress) | snapshot THROW [lite-signal] snapshot: graph not settled (flush/batch/track in progre live 3 links 1",
        "RESETT reset ok | drain none live 0 links 0",
        "DESTROY destroy ok | read none v undefined | new signal 3",
        "DESTROYT destroy ok | drain none | new signal 3",
        "RESETW reset ok | read none | E runs 2 live 2 links 1",
    ],
    "hunt4": [
        "DISPRECYC-computed read none F 1 | after live 8 links 5 | q runs on y.set 0 live 8 links 5",
        "DISPRECYC-memo-effect read none F 1 | after live 8 links 5 | q runs on y.set 0 live 8 links 5",
        "DISPRECYC-thunk drain none F 1 | after live 8 links 5 | q runs on y.set 0 live 8 links 5",
    ],
    "probe": [
        "DBR destroy ok | reset-in-batch THROW [lite-signal] reset: graph not settled (batch in progress) | read none",
        "DBD destroy ok | destroy-in-batch THROW [lite-signal] destroy: graph not settled (batch in progress) | effect runs at write 1 after bracket 1 | read none",
        "DBRT destroy ok | reset-in-batch THROW [lite-signal] reset: graph not settled (batch in progress) | drain none",
        "CTL reset-in-batch THROW [lite-signal] reset: graph not settled (batch in progress)",
    ],
};
const MUTLINES = {
    "NONULL": {
        "hunt/SCHEDOBS": "SCHEDOBS k2 runs after p.set 1 F runs 2 x 1 live 8",
        "hunt/SCHEDOBST": "SCHEDOBST E queued by p.set 1 E runs after p.set 1 F runs 2 live 8",
        "hunt2/DISPOBS": "DISPOBS E queued by p.set 1 E runs after p.set 1 F runs 2 live 5 links 2"
    },
    "NOCASC": {
        "hunt/RESET": "RESET reset THROW [lite-signal] reset: graph not settled (batch in progress) | read none v 1 live 3",
        "hunt3/RESETT": "RESETT reset THROW [lite-signal] reset: graph not settled (batch in progress) | drain none live 3 links 1",
        "hunt3/DESTROY": "DESTROY destroy THROW [lite-signal] destroy: graph not settled (batch in progress) | read none v 1 | new signal 3",
        "hunt3/DESTROYT": "DESTROYT destroy THROW [lite-signal] destroy: graph not settled (batch in progress) | drain none | new signal 3",
        "hunt3/RESETW": "RESETW reset THROW [lite-signal] reset: graph not settled (batch in progress) | read none | E runs 2 live 5 links 2",
        "probe/DBR": "DBR destroy THROW [lite-signal] destroy: graph not settled (batch in progress) | reset-in-batch THROW [lite-signal] reset: graph not settled (batch in progress) | read none",
        "probe/DBD": "DBD destroy THROW [lite-signal] destroy: graph not settled (batch in progress) | destroy-in-batch THROW [lite-signal] destroy: graph not settled (batch in progress) | effect runs at write 0 after bracket 1 | read none",
        "probe/DBRT": "DBRT destroy THROW [lite-signal] destroy: graph not settled (batch in progress) | reset-in-batch THROW [lite-signal] reset: graph not settled (batch in progress) | drain none"
    },
    "NOCLR": {
        "hunt3/BATCHRESET": "BATCHRESET reset ok | snapshot THROW [lite-signal] snapshot: graph not settled (flush/batch/track in progre live 0 links 0"
    },
    "NOGEN": {},
    "NODCLR": {
        "probe/DBR": "DBR destroy ok | reset-in-batch ok | read none",
        "probe/DBD": "DBD destroy ok | destroy-in-batch ok | effect runs at write 0 after bracket 1 | read none",
        "probe/DBRT": "DBRT destroy ok | reset-in-batch ok | drain none"
    }
};
// rows-new.mjs: derived from the SPEC (the probe of the landed file confirmed each; none was copied from it first):
//  SNAPCF  A10: the closing flush is running (isFlushing) -> the generic text.
//  RESTORE A12: s read after a top-level dispose in a computed body is tracked: 1 recompute on s.set, v 1; live = s, x, the reader, k.
//  RESTORET A12: same when the closing flush throws Y (dispose surfaces Y, #64), the restore is in the finally.
//  FLUSHREV-G / -O (A13 mutants GUARDNOFLUSHTEST / OWNNOFLUSHTEST): a cleanup write-then-revert inside a flush is not bracketed: C recomputes once.
//  RESTOREOWN A12: the child made after the dispose belongs to P: 1 first run, 0 runs after P is disposed; live = y, x, the reader.
//  EPOCH-G / -O (review 1, mutants GUARDNOEPOCH / OWNNOEPOCH): a write-then-revert inside the closing bracket: C and F do not run.
//  NOGEN-O (mutant NOGENOBS): the stale observer is not restored: reset() finds no observer, links 1, live 3 (1.6.1: snapshot ok; #53 refuses it there).
//  BT-W / BT2-W (mutant GUARDORDER): Y surfaces (#64), the bracket is closed: the bystander write runs its effect once, reset ok.
//  OWN-BT (mutant OWNSWALLOW): Y wins over the cleanup's X (Q4 (a)), F ran once, the later write flushes; live 6 = x t q, two effects, k (R-1: the child is gone; 1.6.1: 7).
//  OWN-T1 (mutant OWNFINALLYDROP): the cleanup's X surfaces from k(), the bracket is closed: the later write flushes, reset ok.
//  LATE-G / -O (review 2, mutants GUARDLATEFIN / OWNLATEFIN): the closing flush runs with the bracket closed: C recomputes once.
//  Only EPOCH-G / -O are red on base cb17aa7c (C runs 2 F runs 2): the other seven are regression pins that kill their mutant.
EXPECT["rows-new"] = [
    "SNAPCF (flush/batch/track in progress)",
    "RESTORE k runs after s.set 1 v 1 live 4",
    "RESTORET dispose Y k runs after s.set 1 v 1",
    "RESTOREOWN child first runs 1 child runs after owner disposed 0 live 3",
    "FLUSHREV-G C runs 1 F runs 0 s 0",
    "FLUSHREV-O C runs 1 F runs 0 s 0",
    "EPOCH-G C runs 0 F runs 0 s 5",
    "EPOCH-O C runs 0 F runs 0 s 5",
    "NOGEN-O reset: no observer links 1 live 3",
    "BT-W got Y e2 1 q runs after write 1 reset ok",
    "BT2-W got Y e2 1 q runs after write 1 reset ok",
    "OWN-BT got Y F 1 q runs after write 1 live 6",
    "OWN-T1 got X q runs after write 1 reset ok",
    "LATE-G C runs 1 F runs 0 s 0",
    "LATE-O C runs 1 F runs 0 s 0",
];
// hang.mjs prints a bare line (no id token): the id of its single row is "dispose".
const FIXTURES = Object.keys(EXPECT);

const DEAD = new Set(["rows/TH", "rows/THB", "p3/D2-thunk-depwalk-nocl", "p3/D2-thunk-depwalk-cl", "p3/D6-reset-thunk", "p3/D7-nested-sched", "p3/D2-reset", "pull/PL1"]);
const A6 = new Set(["hunt/SCHEDOBS", "hunt/SCHEDOBST", "hunt/RESET", "hunt2/DISPOBS", "hunt3/RESETT", "hunt3/DESTROY", "hunt3/DESTROYT", "hunt3/RESETW", "hunt3/BATCHRESET"]);
function tagOf(fx, id) {
    const k = fx + "/" + id;
    if (DEAD.has(k)) return "A11 dead at entry";
    if (A6.has(k)) return "A6";
    if (fx === "hang" || fx === "gap2" || k === "gap/G1-K1-D1" || k === "gap/G2-DS-D1") return "A9";
    if (fx === "rows-c1") return "A5";
    if (fx === "probe") return "A7";
    if (k === "rows/SNAPB" || k === "rows/SNAPF" || k === "hunt/SNAP" || k === "hunt/SNAPT" || k === "rows/SNAPT" || fx === "rows-new" && id === "SNAPCF") return "A10";
    if (fx === "rows-new") return "A12";
    if (fx === "gap" || fx === "gap3" || fx === "lc" || fx === "risk" || k === "hunt/CK2" || k === "hunt/THROWT" || k === "hunt/NEVERRAN" || k === "hunt/NEVERRAN-OK") return "A8";
    return "OL";   // the r5 ownership-law rows, hunt DISPOUTER / RECYC / DISPRECYC, p3 D1 / D3 / D5 / D9-D11
}
const idOf = (line) => { const i = line.indexOf(" "); return i < 0 ? line : line.slice(0, i); };

// ---------------------------------------------------------------------------------------------------------------------------------------
// Running a fixture in its own child: fail closed on a spawn error, a signal (timeout -> SIGKILL) or a non-zero exit.
// ---------------------------------------------------------------------------------------------------------------------------------------
function spawnFixture(name, sigPath, timeout) {
    const r = spawnSync(process.execPath, [FIXDIR + name + ".mjs", sigPath], { encoding: "utf8", timeout: timeout || 60000, killSignal: "SIGKILL", env: ENV });
    return { error: r.error, signal: r.signal, status: r.status, stderr: r.stderr, lines: r.stdout.replace(/\n+$/, "").split("\n").filter((l) => l !== "") };
}
const cache = new Map();
function engineRun(name) {
    if (!cache.has(name)) cache.set(name, spawnFixture(name, ENGINE_PATH));
    const r = cache.get(name);
    assert.equal(r.error, undefined, name + ": spawn error " + (r.error && r.error.message));
    assert.equal(r.signal, null, name + ": child killed by " + r.signal + " (a looping regression is killed, not hung)");
    assert.equal(r.status, 0, name + ": exit " + r.status + " " + r.stderr);
    return r.lines;
}
// A fixture's actual line for a row id (hang prints a bare line).
const lineFor = (name, lines, id) => name === "hang" ? lines[0] : lines.find((l) => idOf(l) === id);

for (const name of FIXTURES) {
    describe("rows: " + name + " on the live engine (full-line deepEqual)", () => {
        it("complete: the fixture prints exactly the pinned rows, in order", () => {
            const lines = engineRun(name);
            assert.equal(lines.length, EXPECT[name].length, name + " printed " + lines.length + " lines, expected " + EXPECT[name].length);
            if (name !== "hang") assert.deepEqual(lines.map(idOf), EXPECT[name].map(idOf));
        });
        EXPECT[name].forEach((want, i) => {
            const id = name === "hang" ? "dispose" : idOf(want);
            it("[" + tagOf(name, id) + "] " + name + "/" + id, () => {
                const lines = engineRun(name);
                assert.equal(lines[i], want);
            });
        });
    });
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Mutants: cut from the live Signal.js (code anchors, one match each), run through every fixture, compare the lines to the clean
// expectation. exact: the red set equals `red` (recorded research mutants); otherwise `red` must be a subset (NAMED MUTANTS).
// pins: mutant lines pinned to the recorded research mutant output.
// 1.6.2: disposeOwned's bracket moved to cascadeOwned (flag `top`): NOCLR NOOWNBR OWN* are cut there. Every red set is exact and measured on 4f6a61f2.
// A missing bracket alone no longer runs a late body (the node is dead at entry): NOGUARDBR / NOOWNBR lost the D1 / G1 / G2 / hang rows and show
// the order of the effects instead; LATEBODY takes the entry guard out, and LATEBODY + NOGUARDBR is the old endless dispose again.
// ---------------------------------------------------------------------------------------------------------------------------------------
const TMPDIRS = [];
after(() => { for (const d of TMPDIRS) rmSync(d, { recursive: true, force: true }); });
function cutMutant(name, edits) {
    let src = readFileSync(ENGINE_PATH, "utf8");
    for (const [re, rep] of edits) {
        const n = (src.match(re) || []).length;
        assert.equal(n, 1, name + ": " + re + " matched " + n + " times (need exactly 1)");
        src = src.replace(re, rep);
    }
    const parts = src.split(WATCH_LINE);
    assert.equal(parts.length, 2, name + ": Watch re-export line matched " + (parts.length - 1) + " times");
    const dir = mkdtempSync(join(tmpdir(), "flate1-" + name + "-"));
    TMPDIRS.push(dir);
    const p = join(dir, "Signal.js");
    writeFileSync(p, parts[0] + parts[1]);
    return p;
}
const redSet = (sigPath) => {
    const red = new Map();
    for (const name of FIXTURES) {
        const r = spawnFixture(name, sigPath, 15000);   // a mutant that loops is killed (SIGKILL): every row of that fixture is red
        assert.ok(r.error === undefined || r.error.code === "ETIMEDOUT", name + ": spawn error " + (r.error && r.error.message));
        EXPECT[name].forEach((want, i) => {
            const id = name === "hang" ? "dispose" : idOf(want);
            if (r.signal !== null || r.lines[i] !== want) red.set(name + "/" + id, r.signal !== null ? "KILLED " + r.signal : r.lines[i]);
        });
    }
    return red;
};
const lit = (str) => new RegExp(str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
// enterDeath leaves the node alive (old flags, old gen); the walk's own tests read FLAG_DYING as a bit, so only the "dead at entry" rule is gone.
const DYING_BIT = [
    [lit("        node.flags = 256 /* FLAG_DYING */;\n        node.gen = (node.gen + 1) | 0;"), () => "        node.flags = f | 256;"],
    [lit("if (node.flags === 0 || (node.flags === 256 /* FLAG_DYING */ && !resume)) return;"), () => "if (node.flags === 0 || ((node.flags & 256) !== 0 && !resume)) return;"],
    [lit("if (node.flags !== 256 /* FLAG_DYING */) errs = teardown(node, null);"), () => "if ((node.flags & 256) === 0) errs = teardown(node, null);"],
    [lit("if (n.flags !== 256 /* FLAG_DYING */) {   // else: resumed by finishDying"), () => "if ((n.flags & 256) === 0) {"],
    [lit("if (n.flags !== 256 /* FLAG_DYING */) return errs;   // a callback ran destroy(): the node is free"), () => "if ((n.flags & 256) === 0) return errs;"],
    [lit("if (n.flags !== 256 /* FLAG_DYING */) return errs;   // a callback ran destroy(): nothing left to finish"), () => "if ((n.flags & 256) === 0) return errs;"],
];
const NOBRACKET = [/if \(batchDepth !== 0 \|\| isFlushing\) \{(\s+disposeDepth\+\+;)/g, (m, g) => "if (true) {" + g];
const CLOSE = lit("            if (top) { cascadeBatch = 0; batchDepth = 0; flushShielded(); }");
const FINALLYDROP = "        }\n        if (top) {\n            cascadeBatch = 0; batchDepth = 0; flushShielded();";
const CASCADE = lit("            errs = cascadeLoop(node, g);");
const MUTANTS = {
    // H6 flushShielded: the observer / owner null-out before the closing flush
    NONULL: { exact: true, red: ["hunt/SCHEDOBS", "hunt/SCHEDOBST", "hunt2/DISPOBS"], edits: [[/currentObserver = null;\s+currentOwner = null;\s+(try \{ flushEffects\(\); \} finally \{)/g, (m, g) => g]] },
    // H4 notSettled: batchDepth > cascadeBatch
    NOCASC: { exact: true, red: ["hunt/RESET", "hunt3/RESETT", "hunt3/DESTROY", "hunt3/DESTROYT", "hunt3/RESETW", "probe/DBR", "probe/DBD", "probe/DBRT"], edits: [[/if \(batchDepth > cascadeBatch\) return 2;/g, () => "if (batchDepth > 0) return 2;"]] },
    // H1 cascadeOwned: the cascadeBatch reset in the finally
    NOCLR: { exact: true, red: ["hunt3/BATCHRESET"], edits: [[CLOSE, () => "            if (top) { batchDepth = 0; flushShielded(); }"]] },
    // H3 destroy(): cascadeBatch = 0 beside batchDepth = 0
    NODCLR: { exact: true, red: ["probe/DBR", "probe/DBD", "probe/DBRT"], edits: [[/(batchDepth = 0;\s+)cascadeBatch = 0;/g, (m, g) => g.replace(/\s+$/, "")]] },
    // H2 disposeGuarded: the old (no bracket) path at top level
    NOGUARDBR: { exact: true, red: ["rows-c1/TM", "rows/Q3-O1", "rows/Q3-O2", "rows/Q4-E3", "rows/Q6-OW", "rows/Q6-OW3", "rows/NEST", "gap3/G9-firstrun-throw-tail", "rows-new/SNAPCF", "rows-new/EPOCH-G"], edits: [NOBRACKET] },
    // enterDeath: no second life -- the held thunk (TH*, D2*, D6, D7) and the read (PL1, PL2) reach the dying node, as on 1.6.1
    LATEBODY: { exact: true, red: ["rows/TH", "rows/THT", "rows/THF", "rows/THFT", "rows/THB", "p3/D2-thunk-depwalk-nocl", "p3/D2-thunk-depwalk-cl", "p3/D6-reset-thunk", "p3/D7-nested-sched", "p3/D2-batch", "pull/PL1", "pull/PL2"], edits: DYING_BIT },
    // only the gen bump at entry is gone: the handle still reads the old value (FLAG_DYING alone stops a write or a thunk)
    NOGENENTRY: { exact: true, red: ["pull/PL1", "pull/PL2"], edits: [[lit("        node.flags = 256 /* FLAG_DYING */;\n        node.gen = (node.gen + 1) | 0;"), () => "        node.flags = 256 /* FLAG_DYING */;"]] },
    // both guards gone: the dispose's own writes run the dying node, over and over (D1, hang: capped at 50 by the kernel). Limit 500000 -> 5000: short run.
    "LATEBODY-NOGUARDBR": { exact: true, red: [
        "hang/dispose", "rows-c1/D1-top", "rows-c1/D1-api", "rows-c1/D1-owner", "rows-c1/TM", "rows/L1", "rows/L4", "rows/L7", "rows/L8", "rows/Q3-O1",
        "rows/Q3-O2", "rows/Q4-E1", "rows/Q4-E3", "rows/Q5-S1", "rows/Q5-S2", "rows/Q5-K2", "rows/Q5-RO", "rows/Q6-H1", "rows/Q6-OW", "rows/Q6-OW3",
        "rows/TH", "rows/THT", "rows/NEST", "rows/THF", "rows/THFT", "rows/THB", "p3/D1-sync-nocl", "p3/D1-sync-cl", "p3/D1-plain-nocl",
        "p3/D2-thunk-depwalk-nocl", "p3/D2-thunk-depwalk-cl", "p3/D6-reset-thunk", "p3/D7-nested-sched", "p3/D2-batch", "gap3/G9-firstrun-throw-tail",
        "lc/DR1", "lc/DR2", "pull/PL1", "pull/PL2", "rows-new/SNAPCF", "rows-new/EPOCH-G"
    ], edits: [...DYING_BIT, NOBRACKET, [lit("tdBudget = 500000 + nodePool.length; }\n        }\n        tdWalks++;\n        tdOpen++;\n        let errs = null;"), () => "tdBudget = 5000 + nodePool.length; }\n        }\n        tdWalks++;\n        tdOpen++;\n        let errs = null;"]] },
    // H2: drop `|| isFlushing` (a dispose from a flush would open a batch: write-then-revert reverts s, C never recomputes)
    GUARDNOFLUSHTEST: { exact: true, red: ["rows-new/FLUSHREV-G"], edits: [[/if \(batchDepth !== 0 \|\| isFlushing\) \{(\s+disposeDepth\+\+;)/g, (m, g) => "if (batchDepth !== 0) {" + g]] },
    // H1: drop `&& !isFlushing` from cascadeOwned's bracket test
    OWNNOFLUSHTEST: { exact: true, red: ["rows-new/FLUSHREV-O"], edits: [[/if \(batchDepth === 0 && !isFlushing\) \{(\s+top = true;)/g, (m, g) => "if (batchDepth === 0) {" + g]] },
    // H1: the bracket test is false (cascadeOwned never brackets)
    NOOWNBR: { exact: true, red: ["risk/CE", "hunt/CK2", "hunt/THROWT", "hunt/NEVERRAN", "hunt/NEVERRAN-OK", "rows-new/EPOCH-O"], edits: [[/if \(batchDepth === 0 && !isFlushing\) \{(\s+top = true;)/g, (m, g) => "if (false) {" + g]] },
    // H1: flushShielded before batchDepth = 0
    OWNORDER: { exact: true, red: ["hunt/THROWT", "rows-new/OWN-BT", "rows-new/LATE-O"], edits: [[CLOSE, () => "            if (top) { cascadeBatch = 0; flushShielded(); batchDepth = 0; }"]] },
    // H5 snapshot(): the pre-Q10 order (flush / batch / track test first)
    SNAPORDER: { exact: true, red: ["rows/SNAPB", "rows/SNAPF"], edits: [[/if \(disposeDepth > 0\) throw new Error\(("\[lite-signal\] snapshot: graph not settled \(dispose in progress\)")\);/g, (m, g) => "if (disposeDepth > 0 && !(isFlushing || batchDepth > 0 || currentObserver !== null)) throw new Error(" + g + ");"]] },
    // H6 (copied S10 restore lines): no observer restore / no owner restore after the closing flush
    NOOBSRESTORE: { exact: true, red: ["rows-new/RESTORE", "rows-new/RESTORET"], edits: [[/(try \{ flushEffects\(\); \} finally \{\s+)currentObserver = \(po !== null && po\.gen === pg\) \? po : null;/g, (m, g) => g + "currentObserver = null;"]] },
    NOOWNRESTORE: { exact: true, red: ["rows-new/RESTOREOWN"], edits: [[/(try \{ flushEffects\(\); \} finally \{\s+currentObserver = \(po !== null && po\.gen === pg\) \? po : null;\s+)currentOwner = \(pw !== null && pw\.gen === pwg\) \? pw : null;/g, (m, g) => g + "currentOwner = null;"]] },
    // BASELINE: no edits (the cut helper itself must not move any row)
    BASELINE: { exact: true, red: [], edits: [] },
    // H2 disposeGuarded: the bracket opens WITHOUT a fresh batch epoch (the cleanup's write-then-revert then reverts s: C recomputes)
    GUARDNOEPOCH: { exact: true, red: ["rows-new/EPOCH-G"], edits: [[lit("        batchEpoch = (batchEpoch + 1) | 0;\n        if (batchEpoch === 0) batchEpoch = 1;\n        batchDepth = 1;\n        disposeDepth++;"), () => "        batchDepth = 1;\n        disposeDepth++;"]] },
    // H1 cascadeOwned: the same, no fresh epoch at the owner bracket
    OWNNOEPOCH: { exact: true, red: ["rows-new/EPOCH-O"], edits: [[lit("            top = true;\n            batchEpoch = (batchEpoch + 1) | 0;\n            if (batchEpoch === 0) batchEpoch = 1;\n"), () => "            top = true;\n"]] },
    // H6 flushShielded: the saved observer is restored without the gen check (anchored on flushShielded's try: the restore text recurs)
    NOGENOBS: { exact: true, red: ["rows-new/NOGEN-O"], edits: [[/(try \{ flushEffects\(\); \} finally \{\s+)currentObserver = \(po !== null && po\.gen === pg\) \? po : null;/g, (m, g) => g + "currentObserver = po;"]] },
    // H2 disposeGuarded: the closing flush runs before batchDepth = 0 (a bystander write / reset sees an open bracket)
    GUARDORDER: { exact: true, red: ["rows-new/BT-W", "rows-new/BT2-W", "rows-new/LATE-G"], edits: [[lit("finally { disposeDepth--; batchDepth = 0; flushShielded(); }"), () => "finally { disposeDepth--; flushShielded(); batchDepth = 0; }"]] },
    // H1 cascadeOwned: a throw out of the closing flush is swallowed (the dispose must surface it, #64)
    OWNSWALLOW: { exact: true, red: ["risk/CE", "hunt/THROWT", "hunt/NEVERRAN", "rows-new/OWN-BT"], edits: [[CLOSE, () => "            if (top) { cascadeBatch = 0; batchDepth = 0; try { flushShielded(); } catch (e) {} }"]] },
    // H1 cascadeOwned: a child's error leaves the cascade at once and the bracket close is not in a finally: the bracket stays open. Since 1.6.2 the
    // errors are collected, so on these rows each half alone changes nothing; the finally alone is shown by the overflow row after this table.
    OWNFINALLYDROP: { exact: true, red: ["rows-new/OWN-BT", "rows-new/OWN-T1"], edits: [[CASCADE, () => "            errs = cascadeLoop(node, g); if (errs !== null) throw teardownError(errs);"], [CLOSE, () => FINALLYDROP]] },
    // H2 disposeGuarded: the closing flush runs before batchDepth = 0, which stays in a finally (closed late, not left open)
    GUARDLATEFIN: { exact: true, red: ["rows-new/LATE-G"], edits: [[lit("finally { disposeDepth--; batchDepth = 0; flushShielded(); }"), () => "finally { disposeDepth--; try { flushShielded(); } finally { batchDepth = 0; } }"]] },
    // H1 cascadeOwned: the same late close at the owner bracket
    OWNLATEFIN: { exact: true, red: ["rows-new/LATE-O"], edits: [[CLOSE, () => "            if (top) { cascadeBatch = 0; try { flushShielded(); } finally { batchDepth = 0; } }"]] },
};
// recorded research mutant lines (F/r15/c19/C19-<M>/*.txt, C18 for NODCLR): the mutant's own line for each red row
const PINS = MUTLINES;
PINS["LATEBODY-NOGUARDBR"] = { "hang/dispose": "dispose disc>50 body 50 onDisconnect 51 live 2" };   // A9 (r8/hang-out.txt, base: live 3, the node stayed; R-1: 2)
for (const [m, spec] of Object.entries(MUTANTS)) {
    describe("[A13] mutant " + m, () => {
        it(m + ": red " + (spec.exact ? "exactly" : "at least") + " " + spec.red.join(", "), () => {
            const red = redSet(cutMutant(m, spec.edits));
            const got = [...red.keys()].sort();
            if (spec.exact) assert.deepEqual(got, [...spec.red].sort());
            else for (const k of spec.red) assert.ok(red.has(k), m + " must turn " + k + " red; red set: " + got.join(", "));
            for (const [k, line] of Object.entries(PINS[m] || {})) assert.equal(red.get(k), line, m + " " + k);
        });
    });
}

// The finally of cascadeOwned's bracket: only a stack overflow at cascadeLoop's entry can still skip a close that is not in a finally. One RangeError is
// planted there: the read reports it, the bracket is closed (a later write runs its effect: 2 runs); without the finally it stays open (1 run).
describe("[A13] OWNFINALLYDROP on a planted overflow at cascadeLoop's entry", () => {
    const PLANT = [lit("    function cascadeLoop(node, g) {"), (m) => m + " if (globalThis.__flate1Overflow === true) { globalThis.__flate1Overflow = false; throw new RangeError(\"Maximum call stack size exceeded\"); }"];
    const run = async (name, edits) => {
        const r = (await import(pathToFileURL(cutMutant(name, edits)).href)).createRegistry(), t = r.signal(0), q = r.signal(0); let qr = 0;
        r.effect(() => { q(); qr++; });
        const k = r.computed(() => { t(); r.effect(() => {}); return 1; });
        k(); t.set(1);
        globalThis.__flate1Overflow = true;
        const out = []; const step = (f) => { try { f(); out.push("ok"); } catch (e) { out.push(e.message); } };
        step(k); out.push(globalThis.__flate1Overflow); globalThis.__flate1Overflow = false;
        q.set(1); out.push(qr); step(() => r.reset());
        return out;
    };
    it("the live finally closes the bracket; the mutant leaves it open", async () => {
        assert.deepEqual(await run("OVERFLOW", [PLANT]), ["Maximum call stack size exceeded", false, 2, "ok"]);
        assert.deepEqual(await run("OVERFLOW-OWNFINALLYDROP", [PLANT, [CLOSE, () => FINALLYDROP]]), ["Maximum call stack size exceeded", false, 1, "ok"]);
    });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// A14 GC / A15 retention (children)
// ---------------------------------------------------------------------------------------------------------------------------------------
function child(flags, mode, args) {
    const r = spawnSync(process.execPath, [...flags, "--max-old-space-size=256", CHILD_PATH, mode, JSON.stringify(args)],
        { encoding: "utf8", timeout: 180000, killSignal: "SIGKILL", env: ENV });
    assert.equal(r.error, undefined, "child spawn error: " + (r.error && r.error.message));
    assert.equal(r.signal, null, "child killed by signal " + r.signal + ": " + r.stderr);
    assert.equal(r.status, 0, "child exit " + r.status + ": " + r.stderr + r.stdout);
    return JSON.parse(r.stdout.trim().split("\n").pop());
}
describe("[A14] GC: top-level dispose cycles with a writing cleanup allocate nothing beyond the cycle's own creation cost", () => {
    // 20000 cycles: d = effect(reads s, one child, cleanup writes s); d(). Creating the two effects allocates on every build (lane nw,
    // the same cycle with a NON-writing cleanup, measures that: ~322 B/op, no scavenge in the window); the write + closing-flush path
    // must add 0: |eng - nw| < 0.05 B/op (the PLAN's bound, not loosened). Base measured +160 B/op here (its late body re-creates a child).
    it("20000 cycles, 10 windows: maxMajor 0 on every lane, |eng - nw| < 0.05 B/op, the transient plant (ctl - eng) >= 16 B/op", () => {
        const o = child(["--expose-gc", "--single-threaded", "--min-semi-space-size=16"], "gc", { path: ENGINE_PATH, cycles: 20000, windows: 10 });
        const net = o.eng.slope - o.nw.slope, plant = o.ctl.slope - o.eng.slope;
        console.log("# REPORTED A14 B/op: empty " + o.base.slope + " nw " + o.nw.slope + " eng " + o.eng.slope + " net " + net + " plant " + plant + " scavenges " + o.eng.scav + "/" + o.ctl.scav + "/" + o.nw.scav + " majors " + o.eng.maxMajor + "/" + o.ctl.maxMajor + "/" + o.nw.maxMajor);
        assert.equal(o.eng.maxMajor, 0, "eng lane major GCs");
        assert.equal(o.nw.maxMajor, 0, "nw lane major GCs");
        assert.equal(o.eng.scav, 0, "eng lane scavenges");
        assert.equal(o.nw.scav, 0, "nw lane scavenges");
        assert.equal(o.ctl.scav, 0, "plant lane scavenges");
        assert.equal(o.ctl.maxMajor, 0, "plant lane major GCs");
        assert.ok(Math.abs(net) < 0.05, "net slope " + net + " B/op");
        assert.ok(plant >= 16, "the transient plant must read >= 16 B/op, got " + plant);
    });
    it("the child refuses to measure without --single-threaded (exit 3)", () => {
        const r = spawnSync(process.execPath, ["--expose-gc", CHILD_PATH, "gc", JSON.stringify({ path: ENGINE_PATH, cycles: 1000, windows: 2 })], { encoding: "utf8", timeout: 60000, killSignal: "SIGKILL", env: ENV });
        assert.equal(r.status, 3, "exit " + r.status + " " + r.stderr);
    });
});
describe("[A15] retention: disposed top-level effects are released and no late body runs", () => {
    const ret = (path, extra) => child(["--expose-gc"], "ret", { path, leak: LEAK, cycles: 1000, ...extra });
    it("1000 cycles, maxNodes 64 'throw': tracker.size() 0, snapshot().nodes.length unchanged, 0 late bodies, 1000 bodies (first runs only)", () => {
        const o = ret(ENGINE_PATH, { leakOne: false });
        assert.deepEqual(o, { cycles: 1000, thrownAt: null, thrownMsg: null, trackerLeft: 0, before: 1, after: 1, bodies: 1000, lateBodies: 0 });
    });
    it("control: one undisposed signal per cycle throws (capacity) before cycle 64", () => {
        const o = ret(ENGINE_PATH, { leakOne: true });
        assert.notEqual(o.thrownAt, null);
        assert.ok(o.thrownAt < 64, "thrownAt " + o.thrownAt);
        assert.match(o.thrownMsg, /capacity|maxNodes|exceeded/i);
    });
    it("must-fail LATEBODY-NOGUARDBR (neither the entry guard nor the bracket): late bodies 1000 (the dispose's own write re-runs the node)", () => {
        const p = cutMutant("LATEBODY-NOGUARDBR", MUTANTS["LATEBODY-NOGUARDBR"].edits);
        const o = ret(p, { leakOne: false });
        assert.equal(o.lateBodies, 1000);
    });
});
