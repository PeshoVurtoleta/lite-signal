# ADR 0001 -- The soak harness (bench/soak): design, gates, teeth

Status: ACCEPTED for the 1.6.0 line (S1a-S1d, bursts through 13, 2026-10-10 .. 2026-10-13; amended through burst 89,
2026-10-20: see Amendments 2026-10-18 and 2026-10-20 in section 5). Dev-only tooling:
nothing under bench/soak/ is in package.json `files[]`, and Signal.js / Watch.js are not touched by it.
Open items are listed in "Consequences". The longer design record is audit/2026-10-07/verification/SPEC-B.md plus
SPEC-B-S1cd-batches.md (git-ignored); this ADR is the part that has to outlive them. File:line cites were re-pointed to the burst-90 tree (HEAD 66b6a50 + B-B7) on 2026-10-20;
a count with no `at <sha>` / `since <sha>` (e.g. test/46 (177 tests)) is as of HEAD 3f169dd.

## Context

The 1.6.0 audit (audit/2026-10-07/FINDINGS.md) found defects the torture suite did not: a batch revert after a mid-batch
read (F5), a throwing computed escaping the effect pre-walk (F6), lifecycle callbacks keyed by a recycled slot (F7),
and the suspended-frame cursor class (F8, F13, F15). The torture scenarios replay hand-written shapes; none of them
generates random programs, compares against an independent model, and watches memory across many cycles. Two engine
findings (F21, F22) were themselves FOUND by the new harness (bench/soak/calibration/f21-census.json).

## Decision

### 1. A soak: lanes, a naive model, oracles

A run is `header, cycle x (cycles x lanes), summary` (main.mjs:1-45). A cycle plays seeded op-script worlds of one lane
against the engine AND the reference model (model.mjs, deliberately naive: no caches, a pinned scan rejects counters)
until SOAK_OPS ops ran, then closes a boundary (boundary.mjs:1-22): drop the world refs, time-bounded forced-GC drain,
`tracker.size()` as the authority plus a WeakRef witness count, memory sampled after the drain.

S1 lanes: GRAPH, BATCH, ERROR, NEST (S1 history; WIE, write-in-evaluation, joined the roster in unit 0s as a fifth lane
by ruling D1, b63, roster flip 35bbf26, and is calibrated only on the tree kernel by the per-lane kernel map, ruling
D7). Hard oracles (exec.mjs:51 CHECK_NAMES, oracles.mjs:26): O1c computed values, O1e effect observations, O2 glitch
(inline), O4 dead effect, O5 node/link counts, O6 guarded escapes, O7a lifecycle callbacks, OB (section 6). O3 is
report-only. Oracles are pure and property-based; no oracle re-walks the kernel (oracles that share the kernel's walk
share its errors).

Defaults are calibrated, not guessed (section 8): DEFAULT_OPS 100000 per lane-cycle, 11 cycles (MIN_ACTIVE_CYCLES,
config.mjs:21, :36). Smoke = 3 x 20000 and can only be SMOKE, never PASS.

### 2. Cold-path policy

Every bench/soak module is COLD (each header says so): none is imported by Signal.js, none sits on a hot body. The
harness may allocate freely. Two rules keep it honest anyway: run totals live in a Float64Array (gates.mjs `Totals`,
exact to 2^53; the startup self-check `totals` feeds 3 x 2^30 and demands 3221225472, gates.mjs `totalsRule`) and SOAK_OPS is
capped at 0x3FFFFFFF (config.mjs:40) so a per-lane counter stays a Smi on pointer-compressed V8 (the F20 class).
Per-op 0 B/op stays owned by test/32-perf-gate and test/torture.mjs, not by the soak (GC_MAJOR_POLICY, config.mjs).

### 3. Frozen kernels (SOAK_KERNEL)

All S1 runs load the engine through one seam (kernel.mjs:1-20). By default the in-tree Signal.js; SOAK_KERNEL=<abs path
to a Signal.js with a sibling Watch.js> swaps a control. The path is realpath-resolved once so the hashed files are the
loaded files. controls.json pins two controls by sha256 [three since 2026-10-18: preb33 added, Amendment 2026-10-18; four since 2026-10-25: prefixr added, section 14]:
`rev152` (the published 1.5.2, exact devDependency alias `lite-signal-1.5.2`) and `headpatched` (the audit patch build,
frozen in bench/soak/controls/headpatched, because /audit/ is git-ignored). parity.json pins 23 files [33 since eb5acc2, 34 since 92c0020, Amendment 2026-10-18; 35 since 2b87bfb: +
bench/soak/rss.mjs; 36 since 3ef853a: + bench/soak/latency.mjs; 38 since 85d02e8: + bench/soak/anatomy.mjs,
harness/visit-anchors.mjs; 40 since 1dea069: + bench/soak/report-html.mjs, bench/soak/baseline.mjs; 4f5f200 re-pinned
main.mjs and config.mjs only] (Signal.js, Watch.js, 21 bench/soak files, config.mjs and SoakReport.mjs among them); `npm run soak:parity` exits 1 on any drift, and a pin moves only through `parity.mjs --update` after review. The
header records the kernel hashes and `controls.name`; a stream from a scratch kernel is consistent but is never release
evidence (section 9).

### 4. Verdicts and the INCONCLUSIVE evidence gates

Gates are data: `GATES = [{id, kind, check, pass, mustFail[], teeth}]` (gates.mjs `GATES`); GATE_NAMES derives from it, so a
gate and its must-fail control land in one edit. Kinds: fail (oracle, heap, rss, retention), evidence (coverage,
check-floor, taint-skip), startup (totals), wrap (the S2 wrap job's gate, WRAP_GATE from wraprules.mjs, judged by wrap.mjs). Verdict ladder (gates.mjs `verdict`, first match wins): config/expose-gc/
provenance error -> 2; any FAIL gate, BREACH or fatal -> FAIL 1 (a crash is never PASS or INCONCLUSIVE); any
INCONCLUSIVE cause -> 3; smoke -> SMOKE 0; a skip on a non-lite-family engine -> PARTIAL 0 (never the string PASS); else
PASS 0. The lite family (lite and lite-box) must SKIP nothing (a roster bug exits 2, CONFIG, never PARTIAL).

Evidence gates exist so thin evidence cannot pass (the S1b review reported a NEST cov-off run skipping 53% of its effect checks
while green; not reproduced, section 8). They turn a run INCONCLUSIVE, never PASS and never FAIL:
- check-floor (gates.mjs `checkFloorRule`): every applicable per-op hard oracle PERFORMED >= CHECK_FLOOR checks; taint skips never count.
  CHECK_FLOOR is per-op for every per-op oracle; OT is per-world (performed.OT === worlds and worlds >= BOX_WORLD_FLOOR,
  smoke BOX_WORLD_FLOOR_SMOKE; section 19).
- taint-skip (`taintSkipRule`): per skipping oracle, skipped / (performed + skipped) <= TAINT_SKIP_MAX; 0/0 is NaN and fails closed.
- coverage (`coverageRule`): every required scenario >= SCEN_MIN hits (smoke: SCEN_MIN_SMOKE).
Causes (gates.mjs `INCONCLUSIVE_CAUSES`): interrupted, no-lane, post-cycles, scenario, check-floor, taint-skip, lane-status. Retention
FAILs on an UNMEASURED boundary at once (null is not zero); only a BAD warm-up boundary is ignored (gates.mjs `retentionRule` / `boundaryState`).

### 5. Divergence registry

divergences.json is the one place a tolerated or explained behaviour lives; divergences.mjs validates it (fail closed:
classify throws while it is invalid) and classifies a failing world only if EVERY fail of the failing step is explained.
Matching is all-of on engine, lane, oracle, sig, op, step/world/prior scenario and an anchored detail-regex shape.
Entries are `fix` (an audit finding the engine fix will close), `contract` (a deliberate divergence from the naive
model) or `engine`. A tolerated failure is still a FAIL: it is tagged, never forgiven.

DIV-F21 (CycleError from a stale queue entry) is FIXED: fixedIn A2-F21 (c2f123c, qskip2; ruling D2 2026-10-14).
It explains a failure only on a controls.json kernel (all pre-fix until preb33, a post-fix control; see Amendment 2026-10-18): main.mjs failureRecord and SoakReport checkCycles
both pass includeFixed (main.mjs: the kernel is a known control, the header's controls.name identity; SoakReport: controls.name !== null). [Re-pointed to preb33 on 2026-10-18, see Amendment 2026-10-18.] The GAP P-INTERIM-ERROR-clean is now an active short-battery
control: headpatched + the A2-F21 hunk, ERROR at 11 x DEFAULT_OPS, 'explained' by DIV-F22 only (the tree's ERROR
lane still fails on F5 / F6 + 3 known=none recovery-after-throw, so the control cannot use the tree base before
A1-A3). DIV-F22 (batch body error replaced by the close-flush error) stays TEMPORARY (fixedIn null, fixBy A2).
F22 is tagged F6+F22 when DIV-F6 itself explains the replacing token, F22
when it was a predicted effect-body escape (the census corrected 17 -> 16 + 1, f21-census.json "correction").

Amendment 2026-10-14 (burst 39, F21 B3, be0fe70):
- B39-D1, RULED 2026-10-14 [superseded for the control's base on 2026-10-18, Amendment 2026-10-18]: (a) keep (reviewer: "acceptable for now"): the control P-INTERIM-ERROR-clean runs on
  base headpatched + the qskip2 hunk, NOT on the base 'tree'. The tree ERROR lane (11 x 100000) fails 17039 of 17050
  worlds with BREACHes DIV-F5 / F6 / F22 plus 3 known=none recovery-after-throw (the 3 known=none breaches also appear on the pre-F21 740edfc
  kernel; P-TREE is still a GAP); headpatched + hunk: 4077 worlds, 3020 failing, 1 BREACH (DIV-F22). Cost: no
  _mustfail control runs the SHIPPED tree's ERROR lane clean of F21; that proof rests on test/58 until the tree base
  can be used (test/45 teeth k pins the control's flush loop == the live Signal.js). Options: (a) keep [recommended];
  (b) move it back to a GAP until A1-A3.
- Reviewer NIT: includeFixed is "any control" (controls.name !== null), not "a control older than fixedIn". Safe
  while controls.json holds only rev152 / headpatched; a post-fix control added later would fail open. [preb33 is that control; see Amendment 2026-10-18.]
- Reviewer NIT: replay.mjs / shrink.mjs classify with includeFixed false (fails closed: a replayed F21 world on
  headpatched prints known=none where the main run printed known=DIV-F21).
- The wiring gate is test/46 "fixed-entry wiring" [unit rows on the classify path since N18.1, Amendment 2026-10-18].

Amendment 2026-10-18 (bursts 46-55: F-b33-1, the R2-M1 creation abort, the b53 triage, the b54 re-pin; commits f4f9475,
b1e7a06, 32625fe, 87a9e92, eb5acc2). Body lines it makes false carry a pointer to this paragraph; the rulings stay.
- Controls (section 3, :48-50): controls.json now pins THREE controls: `rev152`, `headpatched` and `preb33`
  (1.6.0-dev@7c65afd: Signal.js a5c64df9 + Watch.js 065f21bd, byte-frozen in bench/soak/controls/preb33/). preb33 is the
  last kernel before the F-b33-1 fix, so a write-cycle creation does not abort on it (creationAbort false), and it is
  POST-F21 (it carries A2-F21, qskip2). It is frozen without FIX-T (and FIX-R / the A2 batch-error fix); its F5 / F6 / F22
  lines never clear.
- Parity (section 3 :50, section 12(b) :361): parity.json pins 33 files since eb5acc2 (34 since 92c0020: +
  bench/soak/lanes/wie.mjs; 35 since 2b87bfb: + bench/soak/rss.mjs; 36 since 3ef853a: + bench/soak/latency.mjs; 38 since 85d02e8: + bench/soak/anatomy.mjs,
  harness/visit-anchors.mjs; 40 since 1dea069: + bench/soak/report-html.mjs, bench/soak/baseline.mjs) (PARITY_FILES 29 -> 33: adds adapters/lite.mjs,
  controls.json, controls/preb33/Signal.js and
  Watch.js). The "23 pins" lines are history.
- P-INTERIM-ERROR-clean (section 5 :82-87, B39-D1 :92-98): re-pointed to base `preb33`, no patches (N17.2, burst 51-52).
  It is no longer a headpatched + A2-F21-hunk control: preb33 is already post-F21, so the expected set is exit 1,
  kind 'explained', known [DIV-F5, DIV-F6, DIV-F22]; a DIV-F21 label there is a MISS (A3': zero DIV-F21 on preb33).
  It stays 'explained' at exit 1 PERMANENTLY (N18.2, N19.4, N19.5): no FIX-T kernel, so the F5 / F6 / F22 lines
  never clear; a clean (exit 0, 'nobreach') control needs a FIX-T kernel. Burst 52 measured the first expectation as a
  MISS (DIV-F6 x2, DIV-F22 x1, DIV-F5 x4 and 3 known=none recovery-after-throw lines, 2 heads); the b53 triage
  (N19) classified them as DIV-F6 (below). The B39-D1 reasoning about the tree base (headpatched + hunk, 4077 worlds)
  is history. test/46's F21 wiring gate is now unit rows on the classify path (N18.1), not a scratch-kernel run.
- includeFixed (B39 NIT, :99-100): the NIT said the "any control" boolean is safe only while controls.json holds
  rev152 / headpatched and that a post-fix control added later would fail open. preb33 IS that post-fix control.
  What holds it closed: A3' pins ZERO DIV-F21 labels on preb33 (P-INTERIM-ERROR-clean MISSes on one; smoke on live and
  preb33 shows 0 DIV-F21, eb5acc2), and the includeFixed boolean was kept (maintainer D50-1, N16.1). Per-control
  scoping (include a fixed entry only for a control older than its fixedIn) is the follow-up D50-1; until it lands, a
  future post-fix control needs its own zero-DIV-F21 pin.
- R2-M1, the creation abort (4b, eb5acc2): the fixed engine (F-b33-1) throws the CycleError at the creation of the
  second ping-pong effect when that effect closes a write-cycle (the intended X2 abort), where the naive model expected
  it at the later cyc:1 set (world ERROR:0:0x53c41559, escape-CycleError + expected-escape-missing). RULED model it, no
  DIV (D2 by reasoning, D1 = byte-frozen preb33 control). exec predicts the O6 CycleError at effect creation when
  creationAbort holds (the lite FAMILY, exec isLiteFamily: the adapter's knownAs() === null, the kernel is not a controls.json control), else at
  the cyc:1 set; an unmodelled creation cycle inside a batch or frame fails closed. A creation CycleError with no
  write-cycle is never predicted, so a D-R3-class abort stays a BREACH known=none. Tests: test/57 (14 rows: A1p-a live
  predicts the abort; A1p-c live with creationAbort false throws "unmodelled cycle set"; A1p-d preb33 with creationAbort
  true fails exactly [O6:expected-escape-missing]). The must-fail control P-R2M1-old-model planned in DELTA 4b was moved
  by DELTA 4b-v2 (ii) from _mustfail.mjs to test/57 rows A1p-c / A1p-d (it is not in _mustfail.mjs).
- DIV-F6 widened (b53 triage, N19.2, N19.3, N19.6; eb5acc2): the known=none preb33 ERROR heads are the COMPUTED-site twin
  of F6 (pullComputed's pre-walk has no catch; MID keeps its old version and the equality cutoff hides the recovery, so a
  computed reader keeps a stale cached ERR, or an effect never re-runs; it ships in 1.5.2). Three standalone shapes
  were added: O4 effect-dead with ERR(computed:N) on the ENGINE side, O1 computed-err-mismatch and O2 glitch with
  engine=ERR(computed:N), each with worldScen [recovery-after-throw] and notWorldScen [revert-after-mid-read]
  (F5 shapes stay F5). N19.6 dropped throw-dep-computed-prewalk from them: the cached-rethrow fast path runs no body
  frame, so scenarios.mjs:194-197 never tags it (tagger gap, follow-up). Full enumeration of all 17039 failing preb33
  ERROR worlds: known=none 2 -> 0 (b53 t2). FAIL_CAP (16 per cycle, config.mjs:60) caps the stored failure records
  only; every failing world reaches the BREACH log (main.mjs:492-493; b80 census: the 12 L- controls at FAIL_CAP 16
  vs 1e9 print the same BREACH keys). Not F-MB: the 4 BATCH known=none lines are LEDGER #36, triaged b77 and folded
  into DIV-F5 (F5, FIXED in A3-FIX-R, b109; was OPEN, fixBy A3).
- Calibration (section 8, :247-251): recut again on 2026-10-17 23:39 UTC (calibrate.mjs --write --timed under
  quiet-lock, 737 s, node v26.8.2, M4 Pro, kernels headpatched and 1.5.2): every deterministic cell identical; only
  provenance and pinnedSha256 (exec / model / adapters/lite) moved. Throughput is PRELIMINARY: load 2.67 / 2.63 / 2.65
  at start and 9.30 / 5.62 / 3.93 at the end, with two other node processes listed
  (provenance.busyNodeBefore: 26332 at 0.0% CPU, 56845 at 9.9%) (b54-evidence/calibrate.txt,
  calibrate.provenance.txt). Throughput is REPORTED tier and decides no gate. The 2026-10-13 cut in section 8 is
  history.

Amendment 2026-10-19 (unit 0s, bursts 63-69: lane WIE; commits 92c0020, e1eca59, 35bbf26). The roster is five lanes:
- Lane WIE (write-in-evaluation, ruling D1, b63) is the fifth ROSTER lane (roster flip 35bbf26; lanes/wie.mjs, oracle test/66).
  Per-lane kernel map (D7): WIE is cut only on the tree kernel (calibrate.mjs LANE_KERNELS, LANE_ONLY_KERNELS), whose files
  must equal parity.json; the 1.5.2 control predates F-b33-1. The "both kernels" cells in section 8 are 4-lane history.
- DIV-B33 (lane WIE only; fixedIn F-b33-1) explains the WIE lost update on a controls.json kernel (preb33, rev152): O1e
  effect-stale, O1c computed-mismatch, O2 glitch, and, widened by ruling b68, O4 effect-dead (replay WIE:4:0x88c7b46b, detail
  "(ran 0 times this op)"). On the tree it is a regression (known=none).
  Must-fail controls L-WIE-preb33 and L-WIE-rev152 (b75).
- golden/scripts-1000.json: the WIE digest was APPENDED in B2b (35bbf26) and has no cut provenance of its own (ruling b69);
  cutAt / inputsSha256AtCut describe the 2026-10-11 four-lane cut.
- Calibration recut at 35bbf26: 832 s, started 00:53:46 EEST 2026-10-19 at load 2.75 / 2.71 / 3.01
  (.handoff/b68-evidence/b2b/recut.log, recut-load-before.txt); any throughput in it is PRELIMINARY (REPORTED tier,
  decides no gate).

Amendment 2026-10-19 (D6, bursts 70-71: NEST taint-skip triage; harness only, Signal.js d07e0b17 unchanged). The model's
taint rule (p8, model.mjs:24) is narrowed to V1:
- Root cause (b70): every binding-kernel NEST calibration cell (headpatched, lite-1.5.2) had been cut on fail-stopped
  worlds (30.0-32.8 ops/world vs 425 live); sticky taint grows with world age. On the live tree 352343 of 352343
  disposal-hit in-flight frames were BLANKET (never read the victim).
- V1 (ruling D1): exec.mjs disposeIdx taints an in-flight run only if its reads so far hold a victim or a live computed
  tainted after the kill; the :653 pre-skip is kept; the orphan 'na' (D2) is dropped. Live NEST smoke O1c
  0.577 -> 0.136, O1e 0.434 -> 0.220 (b70; 9 seeds max 0.142 / 0.232; 0 fail, 0 BREACH).
- D3: TAINT_SKIP_MAX stays 0.35; the late/early bucket ratio is REPORTED only. D4: NEST floors re-cut on full-length
  worlds was DEFERRED (superseded b74: RESOLVED, see the D4 bullet below).
- Teeth: P-NEST-TAINT-HALF (patch Model.prototype.tainted -> true for odd i) is THE taint-skip must-fail, as a _mustfail
  control on the tree kernel (gate:taint-skip) and in test/67 (cause:taint-skip). P-NEST-TRIGGERLESS is coverage-only
  now; the cov-off taint leg is VOID (cov-off stays the coverage gate's case). test/67 pins the live NEST smoke
  @0xC0FFEE exactly.
- DIV-F15 is WIDENED (sameBody): it also explains O1e effect-stale on the effect that escaped the DIV-F15 TypeError in
  the same step (headpatched 942/1832 worlds, 1.5.2 734/1998; b70).
- b71 recut: clean max 0.2546 -> 0.0579 (binding cut), 8-seed sweep 0.2585 -> 0.0663; headpatched cov-off maxTaint O1e
  0.147-0.162 (17 seeds), 1.5.2 0.125-0.133 (.handoff/b71-evidence/b2/t9-provenance.txt, t9-recut.log).
- D4 RESOLVED (b74, maintainer ruling, PLAN-0s-d4.md ADDENDUM 1: NEST now, ERROR exempt). The tree kernel (working-tree
  engine) is added to NEST only (calibrate.mjs LANE_KERNELS): headpatched and 1.5.2 fail-stop EVERY NEST world (full
  33885/33885 at 32.5 ops/world, 36726/36726 at 30.0) while the tree runs 425.0 ops/world. Recut (timed, 891 s,
  quiet-lock, 2026-10-19): tree NEST full 2596 worlds / 1103300 ops / 0 failing, O7a 50367 (CHECK_FLOOR's binding cell,
  5.0x 10000); smoke 144 / 61200, O7a 2704 (5.4x CHECK_FLOOR_SMOKE 500); rarest NEST scenario lifecycle-callback-dispose
  11388 full / 621 smoke. test/41 clause (f): every rostered lane needs full-length evidence (full + smoke cells, 0
  failing worlds) on a kernel that cuts it; the one exemption is ERROR (tree ERROR fails 17039/17050, DIV-F5/F6/F22 at the time; since b109 {DIV-F22} only),
  valid only while DIV-F22 is open (fixedIn null) in divergences.json (DIV-F5 fixed in A3-FIX-R, b109). The constants
  CHECK_FLOOR / CHECK_FLOOR_SMOKE / SCEN_MIN / SCEN_MIN_SMOKE / TAINT_SKIP_MAX are unchanged.

Amendment 2026-10-20 (bursts 84-89; commits c11abf0, 3ef853a, 85d02e8, 4f5f200, 1dea069, 66b6a50; harness only):
- Report-only lanes (gates.mjs `REPORT_ONLY_GATES`; neither gates): latency (3ef853a: one DDSketch alpha 0.01 per world
  method, worlds w%16=8; devDependency lite-sketch 1.2.0) and anatomy (85d02e8: the resolved kernel instrumented into a
  temp copy, shape worlds re-run on it; cycle key `anatomy` or null).
- T-mark (4f5f200): markDedupe >= MARK_DEDUPE_NOTE (0.99, config.mjs:55, in the header gates block), a NOTE spec kind.
- T-flushdrop (66b6a50, the 41st control): headpatched GRAPH smoke, every 64th flushed effect dropped -> O4 effect-dead
  and O1 effect-stale. graph-fuzzer and torture-soak are retired (absorbed by the bench/soak GRAPH lane; accepted loss =
  single-registry aging; bench/torture/MANIFEST.txt RETIRED block).

Amendment 2026-10-29 (b135; harness only): scheduler-bench retired (absorbed by the bench/soak SCHEDULER lane), see
section 16.

### 6. Oracle OB (F5, QA finding 5): batch-early-run -- adopted

An effect that ALREADY ran must not re-run while a batch is open (exec.mjs:533-536). First runs are exempt (an effect
created inside a batch runs synchronously, p2). OB is PERFORMED once per outermost batch whose close-flush re-ran
>= 1 effect (exec.mjs:383-390), so a batch with nothing to defer is no evidence. It is checked inline, its counter is
capped at 0x3FFFFFFF, it needs `caps.batch` (bench/soak/adapters/contract.mjs:82), it is a hard oracle of BATCH (lanes/batch.mjs:117) and
of ERROR (lanes/error.mjs:106), where it meets the same CHECK_FLOOR. Census (calibration/ob-census.json): 0 OB failures in 6000 worlds on headpatched, the
tree and 1.5.2, so no divergence entry and no L-REV-152 change.
Rejected alternatives (PLAN-F5-F6.md):
- A one-shot startup probe in validateAdapter: it misses a flush at a nested close and a leak after a throw, is static
  by design, and would report an engine defect as a config error (exit 2).
- Promoting report-only O3 (runs per op vs the model minimum): engines legitimately differ on run counts (S5 adapters
  would FAIL falsely).
Open: OB also applies to `batch: 'deferred-drain'` engines, whose re-runs come after W.batch returns, so its floor can
never be met there (INCONCLUSIVE for every S5 drain adapter). Maintainer decision (a), accepted and still to build
(section 12): the OB fail check applies to every batch engine, the OB evidence floor only where a close-flush is
observable (native batch). GAPS T-OB-lying-adapter and T-OB-nested-close record the missing red cases.

### 7. Git-env convention (F6, QA finding 6) -- option (b)

provenance.gitInfo drops five repo-LOCATING variables from its child env at CALL time: GIT_SCRUB_ENV = GIT_DIR,
GIT_WORK_TREE, GIT_INDEX_FILE, GIT_COMMON_DIR, GIT_OBJECT_DIRECTORY (provenance.mjs:47-56). An inherited one used to
make a soak header stamp another tree's SHA and dirty state. GIT_CONFIG_* stay inherited: GIT_STATUS_ARGS
(provenance.mjs:38) already beats them, and test/41 proves it with hostile-config rows. Tests reach other trees only
through the code-only `gitInfo(root)` seam (provenance.mjs:63) and real throwaway repos; no config key was added.
Rejected: (a) a SOAK_GIT_ENV key (the key list in config.mjs KNOWN_KEYS is closed; a test-only key is an opt-in door
to describe another tree, i.e. fail-open, and a second env parser beside config.mjs); scrubbing GIT_CONFIG_* too (the
hostile-config rows would then check nothing).
KNOWN GAPs: provenance.mjs:44 documents config-level `core.worktree`; a self-ignoring untracked .gitignore and
.git/info/exclude are documented at :72-74. Reviewer candidates NOT in the code comment and not tested:
GIT_ALTERNATE_OBJECT_DIRECTORIES, GIT_REPLACE_REF_BASE / GIT_NO_REPLACE_OBJECTS, and core.fsmonitor via inherited
GIT_CONFIG_* (the claim that GIT_STATUS_ARGS pins every knob that can hide a file is unproven for fsmonitor).
gitInfo('/nonexistent') fails closed but prints "spawnSync git ENOENT"; a root inside an enclosing repo walks up.

### 8. Calibration constants (bench/soak/calibration/soak-calibration.json, guard test/41)

Cut: seed 0xC0FFEE, 11 x 100000 per lane plus smoke 3 x 20000, kernels headpatched and 1.5.2 (plus tree for NEST since
b74 D4: recut 2026-10-19 UTC, 891 s, section 5 D4 bullet), one `--timed` run
(734 s under quiet-lock, M4 Pro, node v26.8.2, sequential children one kernel at a time; loadavg 2.61/2.44/2.35
before and 2.55/2.64/2.49 after the timed phase; throughput is REPORTED tier and decides no gate), the recut of
2026-10-13 [recut again 2026-10-17 UTC, Amendment 2026-10-18]. `calibrate.mjs --write` dies unless main.mjs folds equal to the evidence, on the full cells and on the
large-world probe (PROBE: GRAPH, headpatched, 11 cycles x 33000 ops, calibrate.mjs:154; main.mjs rejects fewer than 11
cycles). test/41 fails when a constant, the generator version, a (p) PINNED file sha, a live smoke re-measure or the
live probe fold moves without a recut. PINNED (calibrate.mjs:136) covers the generator, executor, oracles, model,
scenarios, seeds, lanes, adapters, kinds.mjs and the torture helpers; it does NOT cover main.mjs or calibrate.mjs.
| constant | value | evidence (soak-calibration.json) |
|---|---|---|
| DEFAULT_OPS | 100000 (kept) | rarest required scenario at 11 x 100000: 2724 hits (GRAPH deep-pull); worst cell 22 (1.5.2 ERROR aggregate) |
| SCEN_MIN / SCEN_MIN_SMOKE | 8 / 1 (kept) | smoke minimum 156 (GRAPH deep-pull, both kernels); 1.5.2 smoke ERROR aggregate reads 2 (seed-dependent, masked because 1.5.2 always FAILs) |
| CHECK_FLOOR | 10000 (was 1000) | least performed full-length clean cell tree NEST O7a 50367 (5.0x; b74 D4; was headpatched NEST O7a 41184, fail-stopped worlds); at 11 x OPS_MIN tree NEST O7a 672, BATCH OB 8295 and ERROR OB 2152 -> INCONCLUSIVE |
| CHECK_FLOOR_SMOKE | 500 (was 250) | least full-length clean smoke cell tree NEST O7a 2704 (5.4x; b74 D4; was headpatched NEST O7a 2170, fail-stopped worlds) |
| BOX_WORLD_FLOOR / _SMOKE | 1300 / 70 (R7 C, b151) | per-world floor of OT only (section 19): about half the measured BOX minimum, smoke 8 seeds 148..158 worlds, default 3 seeds 2765..2793; CHECK_FLOOR above is per-op |
| TAINT_SKIP_MAX | 0.35 (was 0.5; kept b70 D3) | S1d: clean max 0.2585 over 8 seeds; headpatched NEST cov-off O1c 0.4314-0.4434 over 17 seeds (VOID design case under V1, b70 D6; b71 recut: clean max 0.0579 binding, sweep 0.0663 (superseded b74 D4: full-length max tree NEST O1e 0.2222, smoke 0.2202, tree NEST sweep 0.2321); headpatched cov-off maxTaint O1e 0.147-0.162 over 17 seeds) |
TAINT_SKIP_MAX was an ORCHESTRATOR decision on the reviewer's ruling: at 0.5 the gate did not trip its own design case,
and the S1b "0.53" figure was not reproducible. On 1.5.2 the same cov-off reads 0.2425-0.2612, which taint-skip cannot
separate; the coverage gate catches it (asserted in test/41). Since b70 D6 V1 the cov-off design case is VOID: that
ratio was mostly blanket in-flight frame taint (Amendment 2026-10-19, D6); under V1 cov-off reads maxTaint O1e
0.147-0.162 (headpatched, 17 seeds) / 0.125-0.133 (1.5.2) in the b71 recut and stays the coverage gate's case. One
scalar floor serves every oracle: at 11 x OPS_MIN only GRAPH (O5 14791 on both kernels) and tree WIE (O5 14323) clear
it; ERROR OB (2152 / 1227), BATCH OB (8295 / 1789) and NEST O7a (tree 672; the fail-stopped headpatched / 1.5.2 rows
read 413 / 502) read INCONCLUSIVE (per-oracle floors stay deferred, decision (e)). The 1.5.2 ERROR smoke
`aggregate` count (2) is seed-dependent; no action.
Config comment: config.mjs:62-74 (the CHECK_FLOOR note).

### 9. SoakReport: integrity, release refusals, residuals

`node bench/soak/SoakReport.mjs <stream> [--html <out>] [--baseline <stream>]` re-derives the verdict, perLane, INCONCLUSIVE lines, BREACH entries, totals,
cycle and world seeds and every failure's known tag with the SAME code that judged the run (gates.mjs, divergences,
main's BreachLog, seeds). Exact key sets per record type are checked (SoakReport.mjs:1-139, the header comment). Exit 0 = consistent
(`verdict <V> (consistent)`, any V); exit 1 = `INTEGRITY -- <class>` in fixed precedence (stream, header, cycles,
summary), or consistent but `NOT A RELEASE SOAK -- mustfail|smoke|non-lite|nearwrap|overridden-kernel|tree-parity|lane-subset|volume|provenance`; CRASH is a
report bug; exit 2 = CONFIG. Control kernels (controls.json pins) re-derive consistent, print `NOTE -- control kernel
<name>, not release evidence`; a pinned control skips the tree release policy (tree-parity, lane-subset, volume,
provenance) and exits 0 unless mustfail / smoke / non-lite refuses it first (SoakReport.mjs:702-707). Release
definition (maintainer decision (c), pure exported
`releaseRefusal()`, SoakReport.mjs:688): a tree run is release evidence only for the full roster at default volume
(SOAK_OPS >= DEFAULT_OPS and >= DEFAULT_CYCLES completed cycles per lane; interrupted cycles do not count) from a
clean committed tree (gitSha a commit sha, gitDirty false, gitError null). test/46 (177 tests) generates
every stream at test time from frozen kernels; its tamper classes: cycle-grid, failure-count, seq-gap,
fatal-after-summary, gates-block, verdict, scenario-counts, summary-missing, overridden-kernel, non-lite, known-tag,
malformed.
Flags (B-B5, 1dea069; SoakReport.mjs:5-22 header, argv :793-822): `--html <out>` writes a self-contained page for every
outcome (a write error is CONFIG, exit 2; stdout, stderr and the exit code stay those of the run without it).
`--baseline <stream>` judges the base with the same checks, only when the head is consistent: a base that is not
consistent is REFUSED, and baseline.mjs diffBaseline can say INCOMPATIBLE (both exit 2); the diff runs only when both are
consistent. Exit = max(head, baseline) (maintainer ruling D1, burst 88). On a short stream (OPS_MIN) the baseline line
reads NOTE, not PASS (b88 note: p99-unmeasured per latency class).
Residuals, stated plainly (SoakReport.mjs:101-118): kernel identity is SELF-REPORTED (a consistent five-field forgery of a
RELEASE-SIZE scratch stream, plus clean git fields, as a tree run exits 0; signing is out of scope until S4, GAP R-kernel-identity); a forged null-known
BREACH on a lane with a capped cycle is admitted (FAIL_CAP keeps only 16 failures per cycle); gates-block, registry and
tree-parity cannot tell a stale stream from a forged one and refuse both; extra config keys, engine.version,
controls.error, parity.error, gateHits names and header sub-objects are not judged. The record-key tables are COPIES
(main/provenance export no shapes); the honest-stream tests are the drift guard.
Release eligibility reads no verdict WITHOUT `--require-explained`: a consistent release-size tree stream exits 0 whatever V it
re-derives (FAIL too; the verdict line says which). With `--require-explained` (AUD-H1, D-AUD-1; read only after every integrity
check passes) `explainedProblems` makes a non-end reason, an oracle BREACH with known=none, any gate BREACH or any INCONCLUSIVE
exit >= 1; the verdict V itself is still not what it reads. Both workflows pass the flag (section 13).

### 10. The teeth registry (a gate that cannot fail is not a gate)

bench/soak/teeth.mjs holds, by import and never by copy:
- `universe()` (47 ids at 35bbf26, 48 since 2b87bfb: + gate:rss, 59 at 767f808 (R2)): lane:, gate:, oracle:, sig:<oracle>:<sig>, cause:
  ids plus `config` and `report`.
  Excluded on purpose (teeth.mjs:27-40): REPORT_ONLY_GATES, REASONS, WRAP_CHECKS, MUSTFAIL_MODES.
- `CHECKS` (35 ids at 35bbf26, 36 since 2b87bfb: + gate:rss, 47 at 767f808 (R2)): id -> controls that turn it red. `T-cfg-*` must resolve
  every config control (>= 16);
  `report` maps to test/46's TEST_ANCHORS.
- `GAPS` (24 at 35bbf26, 23 since 4f5f200: T-mark left it, 22 since b118; see section 15): controls the SPEC asks for that cannot exist yet, each with why (file:line), until, and `covers`
  (the universe ids it stands in for). GAPS may only shrink.
- `UNREACHABLE` (4; 5 since b117: + lc-off-gen-stamp): cause:lane-status, replay-ops-guard, report-crash, report-registry-config, each with a proof and
  an anchor that must occur EXACTLY once. The last two are "unreachable from argv or a stream; reachable only from a
  corrupted checkout (untested)".
- `audit({controls, ceiling, max})` REQUIRES all three (never defaulted); returns the problem list.
test/45 (22 tests at 35bbf26, 25 at c5cf442, 27 at 66b6a50, 31 at b118, 35 at b119; no child process) holds the shrink-only literals: the
24-name GAPS ceiling and max 24 (23 and 23 since 4f5f200; 22 and 22 since b118), the 11 GAP-covered universe ids (exact set equality),
CHECKS_MIN 35 (an exact floor; 36 since 2b87bfb, 47 at 767f808 (R2)), EVIDENCE_CAUSE {coverage: 'scenario'} (interim: the coverage cause
is still built inside LaneGates), and a pairing check: EVERY mapped control must expect the text its id would print
(oracle=/sig= via oracleFamily, lane=, gate=, the INCONCLUSIVE head, a CONFIG line, test anchors). It also checks the
^L- / ^(?!L-) partition, validSpec for all controls, staleAnchors and a 1-byte anchor mutant ("2 matches" for the
severTail anchor), and must-fail copies of every audit problem class. The c5cf442 rows: gate:heap has two teeth,
L-T-leak and L-T-graveyard, and the graveyard kernel = base with exactly the freeLink push replaced; L-T-rss starts
late (no retention before the band window ends, retention >= 2 cycles before the late window), is ONE patch, and
retains a per-registry buffer of >= 1.5 MB (1572864 B, the size b82 measured).
`_mustfail.mjs` (34 controls at 35bbf26: 18 non-config + 16 T-cfg; 38 at c5cf442: 22 non-config + 16 T-cfg; 39 at
c11abf0: 23 + 16, + L-NW-hp-zero; 40 at 4f5f200: 24 + 16, + T-mark; 41 at 66b6a50: 25 + 16, + T-flushdrop; 57 at the end of b117, 58 at b118: + T-LC-iter, 40 short + 18 long; all by
MUSTFAIL_LIST=1) runs each through the REAL main.mjs on a scratch kernel directory: exactly-once anchors, exact exit,
every spec on ONE BREACH/INCONCLUSIVE head, no CRASH, END sentinel last, and SoakReport re-derivation `(consistent)`.
`npm run soak:teeth` = short (^(?!L-)); `npm run soak:teeth:long` = ^L-; MUSTFAIL_LIST=1 builds all and runs none;
MUSTFAIL_ONLY=<regex>; MUSTFAIL_HEADS=1 prints matched heads.
Amendment 2026-11-03 (b158, F144): a fourth run shape, the LIVE-KERNEL control: a run-main control whose own
`env.SOAK_ENGINE` is set and != 'lite' runs the pinned live tree after the pin check (no scratch kernel, no SOAK_KERNEL);
validSpec requires the engine in config `ENGINES_AVAILABLE`, base tree, patches [], arm null. First user: P-LITEBOX-TREE
(pass control, NOT_TEETH). MUSTFAIL_LIST 95 -> 96 controls; short battery 76 -> 77 OK.
NEARWRAP teeth (b84, c11abf0): L-NW-hp-zero (lane:GRAPH) kills "kernel ignores SOAK_NEARWRAP" and "derive() skips the
gV rewrite"; its spec is not keyed on known= / sig=, so a DIV-F29 entry leaves it green.

### 11. Deviations from SPEC-B section 9 (binding; also recorded as S1cd amendment 15)

- L-REV-152 has 9 specs: the 4 SPEC ones plus O1 computed-mismatch, O1 effect-stale, O2 glitch (BATCH), O4 effect-dead
  and O6 expected-escape-missing (ERROR); each is a unique tooth (_mustfail.mjs:344-371).
- L-P-INTERIM = GRAPH,BATCH at 11 x DEFAULT_OPS, exit 0, 22 clean boundaries; L-P-INTERIM-ERROR is kind `explained`
  (exit 1, every BREACH known in {DIV-F21, DIV-F22}; still true because headpatched is a pre-fix control kernel, so
  includeFixed is true there). Amendment 13.
- T-cov-BATCH runs --smoke like T-cov-GRAPH (_mustfail.mjs:539); T-cov-ERROR is `explained` at exit 1
  because a headpatched ERROR run always shows F21/F22 BREACHes, and FAIL outranks INCONCLUSIVE.
- T-cfg is 16 rows (the S5 polyfill row is deferred); the provenance row uses a zero-commit repo copy under
  bench/soak/out, not `GIT_DIR=/nonexistent` (gitInfo scrubs GIT_DIR).
- L-I1 / L-I2 arm at the 2nd registry, not "after the first heartbeat" (the kernel raises its own signal).
- L-T-retain runs 11 x OPS_MIN (_mustfail.mjs:436-446). At 11 x DEFAULT_OPS the retained registries (~500 MB per GRAPH
  cycle) reached the V8 heap limit at cycle 6-7 (residentMB 3534.27, SIGABRT, no END). At 11 x OPS_MIN: exit 1,
  `gate=retention lane=GRAPH`, badBoundaries 10; the heap gate trips too, accepted.
- T-floor-BATCH (new): 11 x OPS_MIN performs BATCH OB 8295 < 10000 -> `INCONCLUSIVE checks lane=BATCH oracle=OB`.
- The meta-test is test/45 (SPEC text said test/35); SoakReport's tests are test/46.

### 12. Maintainer decisions of 2026-10-13 (dated amendment)

- (a) OB: a fail check for every batch engine; the OB evidence floor only where a close-flush is observable (native
  batch). Accepted, not built (the S5 adapter pass narrows ORACLE_CAPS for BATCH and ERROR alike).
- (b) parity.json also pins config.mjs and SoakReport.mjs (built: 23 pins; 33 since 2026-10-18, 34 since 92c0020, 35
  since 2b87bfb, 36 since 3ef853a, 38 since 85d02e8, 40 since 1dea069, Amendment 2026-10-18 and Amendment 2026-10-20).
- (c) Release policy: the full roster at default volume from a clean committed tree (section 9; built).
- (d) test/41 stops pinning main.mjs and calibrate.mjs; a live smoke fold and a live large-world probe guard main.mjs
  (section 8; built). The probe cost is accepted as built (measured 2026-10-13, M4 Pro: the probe run standalone 25.7
  s under quiet-lock, 1-min load 1.76 before / 1.64 after; inside test/41 it runs concurrently with the live smoke
  pair, ~17.5-19.5 s; test/41 as a whole 13 s before the probe, 31-34 s after).
- (e) ERROR gains OB as a hard oracle (built); a per-oracle CHECK_FLOOR stays deferred. Separately, the 1.5.2 ERROR smoke
  `aggregate` count (SCEN_MIN_SMOKE coverage, not an oracle floor) is seed-dependent; recorded, no action.

#### Addendum 2026-10-13 (S2, SPEC-B addendum item 12): rulings and accepted recommendations

- Group A (wrap job + NEARWRAP), accepted as recommended: M1 NEARWRAP is a kernel mode on the four lanes, not a fifth
  ROSTER lane (it stays a kernel mode; WIE became a fifth ROSTER lane by a separate ruling, D1, b63, unit 0s); M2 a nearwrap stream is NOT A RELEASE SOAK; M3 if the head passes NEARWRAP, accept mutant-only teeth and
  record a finding; M4 the d8-pc job gets its own S2 burst; M5 the NEARWRAP offset k is fixed per run, not per world (a
  per-world k breaks replay).
- Group B (resource witness), accepted as recommended: D-B1 lite-sketch is an exact-pinned devDependency (0b version,
  expected 1.2.0), static import, fail closed; D-B2 the rss tier is a `fail` kind inside the soak only (like heap), the
  unit rule is deterministic and never runs in npm test; D-B3 the HTML report is an argv-only CLI (CI wiring is an S4
  follow-up, since test/47 pins the workflow sha); D-B4 a baseline heap +2 MB is a REGRESSION FAIL only on the same Node
  major and runner class, else a NOTE; D-B5 the two retired files are deleted (the pointer cites `git show 1dea069:`; first written as 8b9c013, and both retired files are blob-identical at the two commits),
  not just unlisted.
- Orchestrator rulings: test numbering is test/48 (group A), test/49 and test/50 (group B); spinVersion lives in a new
  helpers/spin.mjs, not helpers/index.mjs (that file is pinned by calibrate.mjs, so an edit forces a recut); one
  SCHEMA_VERSION bump (1 -> 2, rides group A's A-B2p); per-rung parity.json re-pin (every rung that edits a pinned
  file re-pins in the same batch; SPEC-B item 12 ruling 12a).
- Baseline volume rule (bench/soak/baseline.mjs header): INCOMPATIBLE covers schemaVersion / genVersion / SOAK_ENGINE /
  SOAK_SMOKE mismatches, an unparseable host field, and a SOAK_OPS or SOAK_CYCLES that is out of range or not an
  integer (null / NaN / string: reason config). A merely DIFFERENT volume is never INCOMPATIBLE: it joins the D-B4
  comparability predicate, so the heap delta becomes a NOTE while the volume-independent failingWorlds 0 -> >0 and
  missing-lane regressions still FAIL. A forever run (SOAK_CYCLES 0) on either side states no volume and is never
  volume-comparable (heap NOTE).
- S2 modules (spin, wraprules, nearwrap, rss, report-html, baseline) are built (test/48-50 run them in npm test) but not yet wired into a soak run or CI at this
  date [since then: rss is wired into the soak run (2b87bfb: main.mjs RssSampler, gate:rss); report-html and baseline into
  SoakReport (1dea069: --html / --baseline)]; no number in this addendum is a measurement.

### 13. CI (S4-min, SPEC-B addendum item 11; dated 2026-10-13)

- Files: `.github/workflows/ci.yml` (test cells on Node 22 / 24 / 26 and macOS Node 24: npm ci, npm test, test:gc,
  torture:semantic, torture.mjs; since D-b179-1 / D-b181-1 the gc-tier step and the two torture steps carry `if: ${{ !cancelled() }}` so a red unit-test
  step does not skip them; a `gates` job on the pinned Node: soak:parity, test:gate, a P-TREE probe step, a soak smoke
  checked by `soak:report --require-explained`) and `soak-nightly.yml` (burn-in, teeth, teeth-long). `package-lock.json` is committed
  (`npm ci`).
- P-TREE switch: the tree soak steps are report-only while teeth.mjs GAPS lists P-TREE. A `ptree` step reads GAPS and
  keys `continue-on-error` on it (a red step then prints a `::warning::`); deleting the GAP makes the same steps gate
  with no workflow edit.
- Volume and floors: the burn-in is release-shaped (33 cycles x 200000 ops, full roster, SOAK_REQUIRE_PROVENANCE=1,
  no LANES / KERNEL / SMOKE / MUSTFAIL), and `soak:report --require-explained` judges it (since AUD-H1 B3
  the burn-in seed is `inputs.seed || github.run_number`, per run, not a fixed one). Dispatch inputs are read only through `env:` and
  a volume guard fails closed below DEFAULT_OPS / DEFAULT_CYCLES. Must-fail confirmed on CI (2026-10-13): a dispatch
  with ops=50000 failed at the volume guard (`SOAK_OPS="50000" is not a decimal integer >= DEFAULT_OPS 100000`).
- CI streams as release-shaped evidence: a clean-checkout burn-in stream carries gitSha with gitDirty false, so the
  section 9 release policy can accept it. The hosted wall and L-T-retain RSS were unmeasured at design time; a first-run
  timeout fails closed and is resized from the stream's tMs. The cron fires only from the default branch.
- Byte pin: test/47 pins the sha256 of both workflow files (check C19) on top of the closed-world schema checks
  C1-C18. Any workflow edit turns the real-files test red until a REVIEWED test/47 edit re-pins it (same policy as the
  package.json script pins); the semantic checks then judge the new content.
- Node-24 action floor: no action that runs on Node 20 (deprecated by GitHub): actions/checkout, setup-node and
  upload-artifact are pinned at v7 (all node24; upload-artifact v5 is still node20). The soak steps use the pinned
  PIN_NODE (26.8.2, renamed from SOAK_NODE because config rejects unknown SOAK_* env keys).
- Known limits: Node 22 / 24 cells could not be run locally when the workflows were written (only Node 26 installed).
- Amendment 2026-11-08 (b180, AUD-N, D-AUD-6, ruling D-b180-1): the sentence "The cron fires only from the default branch."
  above stays as the record. It had a consequence: a `schedule:` trigger on 1.6.0-dev never ran. `soak-nightly.yml` is now
  one file meant to be byte-identical on main and 1.6.0-dev. Each of its three checkouts sets
  `ref: ${{ github.event_name == 'schedule' && '1.6.0-dev' || '' }}` (schedule-keyed, the maintainer's answer to Q-N1): only a
  scheduled run checks out 1.6.0-dev; push and dispatch use the event's commit, so a dispatch on main runs main's tree and
  fails closed (main has no lockfile or soak:parity). A "workflow sync" step after each checkout runs
  `git diff --exit-code "$GITHUB_WORKFLOW_SHA" HEAD -- .github/workflows/soak-nightly.yml`: on a scheduled run it fails when
  main's copy and the checked-out dev file differ; on push / dispatch it is a no-op. The cron starts only after the maintainer
  copies the file to main (.handoff/aud-n/MAIN-STEPS.md); this amendment does not record a scheduled run. test/47 pins the
  `ref` literal and the sync step, and retires the literal branch at a package version >= 1.6.0, so `/release 1.6.0` must
  drop or retarget it.
- Amendment 2026-11-25 (b260, D-b259-2 / -3, D-b260-1 / -2): the 2026-11-08 amendment above stays as the record. The three
  schedule-keyed checkouts now set `ref: ${{ github.event_name == 'schedule' && '1.6.1-dev' || '' }}`; test/47 `NIGHTLY_BRANCH`
  is '1.6.1-dev' and `NIGHTLY_CEIL` [1, 6, 1] (the literal retires again at `/release 1.6.1`; 1.6.0 and 1.6.1-rc.1 keep it live).
  Push triggers: soak-nightly.yml [1.6.0-dev, 1.6.1-dev]; ci.yml [main, 1.6.0-dev, 1.6.1-dev]. Main receives the whole `.github/`
  folder by a fast-forward of main to the release commit (maintainer step); that supersedes the copy runbook
  (.handoff/aud-n/MAIN-STEPS.md) and the "fails closed" clause above: after the fast-forward a dispatch on main runs main's
  (release) tree, not 1.6.1-dev. The workflow-sync step is unchanged (a scheduled run fails when main's copy and the checked-out
  1.6.1-dev file differ). The schedule has not run yet; this amendment records no scheduled run.
- Amendment 2026-12-19 (release 1.6.1, D-rel161-2): the amendment above stays as the record. The schedule-keyed checkouts now
  set `ref: ${{ github.event_name == 'schedule' && '1.6.2-dev' || '' }}`; test/47 `NIGHTLY_BRANCH` is '1.6.2-dev' and
  `NIGHTLY_CEIL` [1, 6, 2] (the literal retires again at `/release 1.6.2`). Push triggers: soak-nightly.yml
  [1.6.1-dev, 1.6.2-dev]; ci.yml [main, 1.6.1-dev, 1.6.2-dev]; 1.6.0-dev is dropped. The maintainer creates 1.6.2-dev from the
  release commit in the same push that moves main: until both have the new file, a scheduled run fails at the workflow-sync
  step or at the checkout. The workflow-sync step is unchanged. The schedule has run on main since the 1.6.0 release.
- Amendment 2026-12-20 (release 1.6.2, the rule of D-rel161-2): the amendment above stays as the record. The schedule-keyed
  checkouts now set `ref: ${{ github.event_name == 'schedule' && '1.6.3-dev' || '' }}`; test/47 `NIGHTLY_BRANCH` is '1.6.3-dev'
  and `NIGHTLY_CEIL` [1, 6, 3] (the literal retires again at `/release 1.6.3`). Push triggers: soak-nightly.yml
  [1.6.2-dev, 1.6.3-dev]; ci.yml [main, 1.6.2-dev, 1.6.3-dev]; 1.6.1-dev is dropped. The maintainer creates 1.6.3-dev from the
  release commit in the same push that moves main, for the same reason as above. The workflow-sync step is unchanged.
- Amendment 2026-12-28 (release 1.6.3, the rule of D-rel161-2): the amendment above stays as the record. The schedule-keyed
  checkouts now set `ref: ${{ github.event_name == 'schedule' && '1.6.4-dev' || '' }}`; test/47 `NIGHTLY_BRANCH` is '1.6.4-dev'
  and `NIGHTLY_CEIL` [1, 6, 4] (the literal retires again at `/release 1.6.4`). Push triggers: soak-nightly.yml
  [1.6.3-dev, 1.6.4-dev]; ci.yml [main, 1.6.3-dev, 1.6.4-dev]; 1.6.2-dev is dropped. The 1.6.3 work was committed on
  1.6.2-dev, so the maintainer pushes the release commit to 1.6.3-dev first (a fast-forward), then to main and the new
  1.6.4-dev together. The workflow-sync step is unchanged.

### 14. Amendment 2026-10-25 (b109): DIV-F5 fixed, soak closure

- DIV-F5 is fixedIn "A3-FIX-R" (74ea021; Signal.js 0f75866f, LEDGER #47) and explains only with includeFixed (control
  kernels preb33 / rev152 / prefixr); on the tree an F5 shape is known=none. LEDGER #36 (F-MB) is CLOSED.
- The test/41 (f) ERROR exemption set is {ERROR: [DIV-F22]}. Tree ERROR (seed 0xC0FFEE, default ops; untimed counts, node v26.8.2, host PRELIMINARY; .handoff/b109-evidence/soak/0b-ERROR-live.txt): failingWorlds 1516,
  all DIV-F22, known=none 0.
- Q1 census: the O1c shape was NOT re-narrowed. One known=DIV-F5 engine=ERR( line on preb33 and rev152 (world 0x8992029a,
  w=1329, step 57) forced the A1 fallback; the shape is unchanged (test/44 "b109 A1 fallback").
- Q2 tagger gap: scenarios.mjs:303 onEffectCreated never fills b.mid. Recorded, no edit: with DIV-F5 fixed an F5 line on
  the tree is known=none whatever its tag.
- A6 W2 re-anchor: FIX-R closed W2 (batchEpoch cycle) on the tree except the KNOWN k*2^30 alias (#47). L-WRAP-TREE expects
  W1/W3/W4 only; the new must-fail L-WRAP-W2-PREFIXR (frozen kernel bench/soak/controls/prefixr, 25784e5, Signal.js
  0628127b) expects BREACH check=W2 counter=batchEpoch. The miss existed since b108 (long controls run only in
  soak:teeth:long and CI soak-nightly).
- Controls (section 3 :49-51): controls.json pinned FOUR controls at b109 (+ prefixr, 25784e5, byte-frozen in bench/soak/controls/prefixr/; five since b117: + prea5, section 15); parity.json pinned 45 files then (52 at b134) (+ controls/prefixr/Signal.js, Watch.js; parity OK 45 files, b109 B3).

### 15. Amendment 2026-10-26 (b119 docs): A5a / A5b landed, the LIFECYCLE rung closed

Engine Signal.js sha256/8 2f7974f3 (HEAD 87c5715 has 0f75866f); no commit exists yet. Counts below are recomputed from teeth.mjs /
_mustfail.mjs / parity.json / controls.json as the tree stands; those marked [B5] depend on the b119 B5 review.
- DIV-D3 (observeObservers registrations independent, A5a) and DIV-F9 (onGraphMutation live-entry stack, A5b) are fixed:
  `fixedIn` A5a / A5b; on the tree both heads classify null (a regression). The test/41 B6 (f) exemption set is
  {ERROR: [DIV-F22]}: the LIFECYCLE exemption (b111 A1 Q1) ended with DIV-D3, so LIFECYCLE needs full-length tree evidence.
- LIFECYCLE teeth: P-LC-TRIGGERLESS is renamed T-cov-LIFECYCLE (cause:scenario, exit 3, not in gate:coverage); new pass
  control P-LC-tree (tree, LIFECYCLE, --smoke, exit 0); the seven T-LC-* tree mutants run P-LC-tree's shape (dupconn, dupdisc,
  dropconn, dropdisc, offlive, merge, iter). T-LC-offgen (the #40 gen-stamp mutant) was equivalent behind the `!reg.live` guard
  (dispose clears every registration, b114 F-a) and is gone: the stamp is teeth.mjs UNREACHABLE `lc-off-gen-stamp` (5 ids now);
  T-LC-offlive replaces it. D-b117-2: T-LC-iter was a planned GAP (b117), became a CONTROL in b118 once the lane could reach it
  (the `lself` arm: a callback offs itself, or its next sibling; head `oracle=O7 lane=LIFECYCLE sig=stale-off known=none`).
  GAPS: 23 at b116, 24 mid-b117 (+T-LC-iter), 23 (-T-A5b, which became a control: prea5, HOOK smoke, explained DIV-F9), 22 since
  b118 (-T-LC-iter); net 22 across the A5 work.
- O7 is performed once per checked registration fire (inside the callback, after O7a) and, since b118, once per registration
  checked at rest (was once per op at rest). The teardown O5 check sees every fail raised inside close(): a lifecycle callback or
  hook delivery fired by the dispose walk is a `teardown` failure (the step's fail list is reset before close(), not after).
  `cbOf` fails closed with exec.unmodelled for a fire of a registration LcState never recorded.
- Control roster: controls.json pins five controls (rev152, headpatched, preb33, prefixr, prea5); prea5 = commit
  767f808, Signal.js 0f75866f, the last kernel before A5a / A5b, byte-frozen in controls/prea5/. T-A5b runs it on HOOK
  (smoke) and must show O8 ghost-listener explained by DIV-F9. parity.json pins 52 files (+ lanes/owner.mjs, R3 b126;
  + lanes/recycle.mjs, R4a b130; + lanes/scheduler.mjs, R4c b134).
- Counts now (b134 R4c; b137 T-RC-updgen): universe 70, CHECKS ids 60, GAPS 22, NOT_TEETH 11, UNREACHABLE 5, _mustfail
  controls 79 (61
  short + 18 long; b137 + T-RC-updgen), test/45 38 tests (b127 R3 OWNER added the lane, the OW family and 8 controls,
  SPEC-B addendum 14;
  b130 R4a added the RECYCLE lane and the O9 family, SPEC-B addendum 15; b134 R4c added the SCHEDULER lane and the O9
  stale-thunk sig, SPEC-B addendum 16). Roster 10, SCENARIOS 66.
- R4a (b130; harness only, Signal.js ec6d7156 unchanged): lane RECYCLE (LANE_INDEX 11; lanes/recycle.mjs), the 9th ROSTER
  lane (laneSpan 12), ops rdisp / rsset / rsread / rsdisp over a fixed per-world ring of 8 stale handles. Oracle O9 (judged
  only inside RECYCLE's op handlers), sigs stale-write (a live signal peek != model, any effect ran, or, D-b130-1, a live
  computed the model holds CLEAN peeks != model), stale-read (a stale read / peek returns != undefined) and stale-dispose
  (activeNodes / activeLinks moved, or a live signal handle reads undefined). LANE_KERNELS.RECYCLE = tree (was
  headpatched, lite-1.5.2,
  tree; b137 D-b137-1: the controls carry DIV-51, see below). SCENARIOS 52 -> 58 (stale-write-recycled,
  stale-peek-recycled, stale-read-recycled, stale-dispose-recycled,
  stale-dead-unrecycled, multi-gen; covOff stale-dispose-recycled -> stale-dispose-dead). Must-fail: T-RC-setgen /
  T-RC-readgen / T-RC-dispgen (one-hunk tree mutants of the gen guards, each breaches O9 with its sig), T-RC-updgen
  (b137, below), T-cov-RECYCLE
  (exit 3, missing=stale-dispose-recycled), pass control P-RC-TREE. Census 200 worlds (b130, before rsupd): 0 failing on
  all 3 kernels.
- b137 (harness only, Signal.js ea0b64d1 unchanged): RECYCLE gains op rsupd {s, v} (a stale SIGNAL update(fn) through the S3
  world method update(h, fn); EXT_METHODS.recycle = ['update']; generator weight 6; no new scenario, SCENARIOS stays 66).
  Oracle checkO9Update raises the existing O9 sig stale-write (fn called, or a return other than undefined; D-b136-1, O9
  sigs stay 4). divergences.json DIV-51 (fixedIn b136-#51) explains the frozen controls' fn call under the named controls
  only. D-b137-1 (2026-10-29): LANE_KERNELS.RECYCLE = tree only (OWNER / #48 precedent): with rsupd the controls fail-stop
  every RECYCLE world (census 200 / 200 each, all DIV-51; about 6254 ops vs 81000). T-RC-updgen (b137 control): live
  Signal.js with the :1998 sharedUpdate line swapped back to HEAD's (kernel sha256 ec6d7156), breaches
  oracle=O9 lane=RECYCLE sig=stale-write known=none.
- R4c (b134; harness only, Signal.js ec6d7156 unchanged): lane SCHEDULER (LANE_INDEX 8; lanes/scheduler.mjs), the 10th
  ROSTER lane (laneSpan 12), ops screate / sdrain / swrite / sdisp / srec over a per-world ring with a FIFO / LIFO /
  HOLD policy per seed. O9 gains sig stale-thunk (O9 sigs 3 -> 4, D-b128-2). SCENARIOS 58 -> 66, SCHEDULER required 8
  (fifo-delivery and lifo-delivery by observed order, D-b132-1; covOff thunk-recycled). LANE_KERNELS.SCHEDULER =
  headpatched, lite-1.5.2, tree. Must-fail: T-SC-dropcall / T-SC-wedge (O4 effect-dead), T-SC-thunkgen / T-SC-syncrun
  (O9 stale-thunk), T-cov-SCHEDULER (exit 3, missing=thunk-recycled), pass controls P-SC-TREE / P-SC-HP. No
  policy-collapse row (D-b133-1). Recut: 2684 full / 147 smoke worlds, 0 failing on all 3 kernels.
- [B5] An orphan rule: `audit()` reports `orphan control: <name>` for any _mustfail control that is under no CHECKS id and not in
  the NOT_TEETH allowlist (pass or report-only controls: L-P-INTERIM, L-P-INTERIM-ERROR, P-INTERIM-ERROR-clean, P-HOOK-HP,
  P-HOOK-TREE, P-LC-tree, T-mark, P-OWNER-TREE, P-RC-TREE, P-SC-TREE, P-SC-HP).
  L-WRAP-TREE additionally asserts W2 PASS on the tree (`expect.extra.pass` `['W2']`; `wrapJudge` needs >= 1 W2 record,
  each PASS, and no BREACH naming check=W2); `validSpec` allows `extra.pass` only on wrap controls.

### 16. Amendment 2026-10-29 (b135): scheduler-bench retired

Harness only; Signal.js sha256/8 ec6d7156 unchanged. Authority: ruling S3-D4 (.handoff/PLAN-R4-recycle-sched.md R4b, addenda
O1 / O5 / O14, ruling M2 = D-b128-2). bench/torture/scheduler-bench.mjs leaves the run.mjs roster (24 scenarios, 1 soak:
wraparound-torture, opt-in, so `npm run torture:soak` runs 0 scenarios and exits 0 by default, O5) and the bench/package.json
scripts; the file moved to archived/ (gitignored). Its witnesses are absorbed by the bench/soak SCHEDULER lane (R4c, b134,
section 15) as below; bench/torture/MANIFEST.txt carries the matching RETIRED block. bench/torture/MANIFEST-1.5.0.txt is a
dated snapshot and stays byte-identical (O5).

| scheduler-bench witness | proven on it? | successor | tier | claims / does NOT claim |
|---|---|---|---|---|
| delivery-by-next-tick sentinel :227 -> :323 | yes (B0a) | SCHEDULER delivery-by-drain + T-SC-dropcall / T-SC-wedge | DETERMINISTIC | every held thunk delivers at drain; NOT event-loop turn timing (the lane queue is synchronous) |
| final value :258-260 -> :329 | yes (B0a) | O1e effect-stale at rest | DETERMINISTIC | |
| exact run count :261 -> :334 | yes (B0a) | D-b128-2: double delivery (sentCountDrift) maps to the test/58 keep-QUEUED row + test/86 | DETERMINISTIC | NOT exact counts in the LEDGER #35 R1 / R2 recycle shapes (tolerated by construction, D-b128-1); scheduler-bench never recycled |
| gen-guard over-fire / stale thunk | wedge / none | delivery-by-drain / O9 stale-thunk + T-SC-thunkgen | DETERMINISTIC | |
| peek shadow :150-166 | no | O1 signal values | DETERMINISTIC | |
| errors, teardown 0/0 :288-304 | no | exec error capture, O5 teardown | DETERMINISTIC | |
| mid-run high-water :309 | NEVER (MANIFEST.txt RETIRED block) | O5 link-count + T-sever (GRAPH) | DETERMINISTIC | NOT scheduler-bench's topology ceiling |
| post-GC resident :318 | NEVER | heap gate + L-T-leak / L-T-graveyard | fail kind, soak only (section 4; section 12 D-B2) | per-world heap only |
| ops/sec :271 | n/a | none | REPORTED | accepted loss |
| JIT sink :305 | n/a | none (dropped) | - | |

Line numbers are scheduler-bench.mjs at f2c2d45 (blob below).

- Accepted loss: ~10 s single-registry aging with 1,508 live real-microtask effects under "grow" (the graph-fuzzer loss
  class, section 5 amendment 2026-10-20). Real microtask delivery is not a soak claim: test/05-scheduler.test.mjs:55-56 (a
  Promise.then scheduler) is the remaining witness; bench/torture scheduler-storm / contract-torture drive manual /
  synchronous schedulers only.
- B0a (b129, frozen cd64e1c): null 3/3 exit 0, 0 FAIL; dropcall 9cc16933 3/3 exit 1; wedge dbb57692 3/3 exit 1; each mutant
  printed :323-324 + :329-331 + :334-336 + the JIT-sink FAIL :305-306; all 9 runs NOISY (PRELIMINARY; verdicts are exit
  codes). .handoff/b129-evidence/r4b/T0a-FACTS.md
- B0b (b135, tree f2c2d45, Signal.js ec6d7156): _mustfail P-SC-TREE exit 0 / 0 BREACH; T-SC-dropcall + T-SC-wedge exit 1 with
  head `oracle=O4 lane=SCHEDULER sig=effect-dead known=none`, 3/3 runs; R4c patch strings vs B0a's: 0 diffs, patched kernels
  byte-identical (9cc16933 / dbb57692); full SCHEDULER lane 3 runs x 11 cycles (2684 worlds each), exit 0 PASS, trackerSize 0
  / weakAlive 0 at all 33 cycle boundaries; host QUIET (load1 2.36-2.93, baseline 2.21). .handoff/b135-evidence/b0b/FACTS.md
- Archive pointer (last tree that carried it): `git show f2c2d45:bench/torture/scheduler-bench.mjs   blob
  9320608d31e8400c33040df7eda33c781dc2b267`.

### 17. Amendment 2026-10-29 (b139-b141): REGISTRY + CAPACITY lanes (R5)

Harness only; Signal.js sha256/8 ea0b64d1 unchanged. Plan: .handoff/PLAN-R5-registry-capacity.md (RECONCILE, RULED and
the b139-END / b140 addenda override the two plan bodies; where the plan body and the code differ, the code is the
record). Lanes: REGISTRY (lanes/registry.mjs, LANE_INDEX 10) and CAPACITY (lanes/capacity.mjs, LANE_INDEX 12), both
rostered in lanes/index.mjs.

- REGISTRY is red by design, explained (S3-D3). Every in-flight rdestroy (batch / body / computed) is judged by the O6
  "(v)" list: expectFromThrow(DIV-D2-destroy-throws.expectedThrow) from divergences.json, read once at module load.
  While expectedThrow is null (until A6) the list is [EXPECT_NEVER_ENTRY] (oracles.mjs), which absorbs nothing: a
  destroy that returns is expected-escape-missing. Every tree world fail-stops and each failure is explained by
  DIV-F10 (lane REGISTRY, oracle O6, op rdestroy; fixBy A6). L-REGISTRY-F10 is the explained control (exit 1, known
  DIV-F10); P-REGISTRY-TRIGGERLESS (every rdestroy at 'top') is the clean control (exit 3, INCONCLUSIVE on
  destroy-in-flight and the three in-flight <at> scenarios).
- test/41 (f) exemption and expiry (D-b139-1, maintainer, in-burst): the exempt set is exactly {ERROR: [DIV-F22],
  REGISTRY: [DIV-F10]}, at both literals (B6_F_EXEMPT_RULED and exRuled). An expiry row makes the gate red once
  DIV-F10 is fixed (fixedIn set) or absent while the exemption stays; dropping the exemption while DIV-F10 is open is
  red too.
- Tree-only kernels (D-b139-2, maintainer): calibration/calibrate.mjs LANE_KERNELS REGISTRY = ['tree'], CAPACITY =
  ['tree'] (the LIFECYCLE b111 and OWNER / RECYCLE precedents).
- DIV-F10 co-shape and LEDGER #52 (D-b139-3, maintainer, at the TASK 0 stop): destroy() inside an effect or computed
  body with another effect queued in the same flush makes the engine throw a TypeError (tree Signal.js flushEffects
  reads .flags of a queue slot destroy() cleared); no leak, the registry recovers. Ruled an explained CO-SHAPE of
  DIV-F10 (O6 escape-TypeError WITH expected-escape-missing; destroy-in-body / destroy-in-computed only, never batch),
  recorded as LEDGER.md row 52 (OPEN, fixBy A6) so the A6 brief gates this exact case. Not matched by DIV-F10: an
  escape-TypeError alone or on a batch destroy, any other TypeError message, any O1 / O2 / O4 / O5 co-fail, a
  top-level rdestroy fail.
- soakPatch (D-b140-1, maintainer, in-burst): _mustfail controls may carry an optional soakPatch, [{file, find,
  replace}], only on run 'main', to mutate HARNESS files (the T-REG-* mutants edit lanes/registry.mjs; kernel patches
  cannot). The run copies bench/soak into a zero-commit scratch repository under bench/soak/out and drives that copy's
  main.mjs. Each find must match exactly once in the original file. A stale (0 matches), multi-match (>= 2) or
  symlinked target, or a missing file, is INVALID: the mutant is not built, nothing is spawned, the CLI prints INVALID
  and exits 1 -- never OK, never a MISS (the symlink case was the B2 r1 fail-open finding, fixed in b140 fix1). A
  malformed field fails validSpec instead: the CLI refuses the whole selection (`control <name> is malformed`, exit 1)
  before any control runs. T-REG-expectnone and T-REG-destroyall land through it; a control with replace === find
  (no-op) MISSes, so the field can fail.
- G12 and the capacity cfg: gen.mjs rule G12 is the one exception to G10 (a world is a fresh registry, maxNodes 4096,
  grow). The CAPACITY lane seeds Gen.capacity = {maxNodes: 32 | 64, maxLinks: 1x | 2x maxNodes, onCapacityExceeded:
  'throw' | 'grow'}; the script carries it as the key `capacity`, present only on CAPACITY scripts (null on Gen, no
  key, on every other lane, so the 10 old lanes' golden digests are byte-identical). exec.mjs passes it to
  adapter.open() and lanes/capacity.mjs checks the W.capacity() echo against it; predictions come from the model and
  the echo, not the script.
- TASK 0 deviation (RULED, maintainer): under 'grow' the 33rd node of a maxNodes-32 pool raises nodePoolCapacity to
  512, not 64, so the grow-past-initial scenario counts only when stats().nodePoolCapacity >= 2 x the initial
  maxNodes, never a literal 64 (evidence .handoff/b139-evidence/{r5,cap}/README.txt).
- Counts that moved (measured from the code at this commit): _mustfail 89 controls (70 short + 19 long); teeth
  universe 72, CHECKS ids 62, GAPS 22; SCENARIOS 77 (+6 REGISTRY, +5 CAPACITY); divergences.json 28 entries; tests
  test/92 30, test/93 29, test/41 50, test/45 41.
- Recut (b141 B3, DETERMINISTIC counts, copied from .handoff/b141-evidence/b3/README.txt; HEAD 5ce2fc4, Node v26.8.2,
  one timed run): every existing kernel x shape x lane cell count-identical; golden digests 10 old lanes identical, 2
  new (REGISTRY 47106932..., CAPACITY 23c7fb2f...). REGISTRY tree smoke 1413 worlds / 60107 ops / 1413 failing, full
  25376 worlds / 1100513 ops / 25376 failing (by design); rarest required scenario destroy-in-batch 8298. CAPACITY
  tree smoke 150 worlds / 61195 ops / 0 failing, full 2706 worlds / 1104049 ops / 0 failing; rarest required
  grow-past-initial 23495. Throughput (tree ops/s per cycle, min / median / max) REGISTRY 51189 / 52870 / 53668,
  CAPACITY 123253 / 126176 / 132032 and the 1163 s wall time are REPORTED tier and PRELIMINARY (host QUIET at the
  --strict start, load1 2.85, rose to 6.55 during the run): they gate nothing and make no speed claim.
- Evidence: .handoff/b139-evidence/{facts.md, r5, cap, b1a, b1b}; .handoff/b140-evidence/{b2a, b2b, fix1, review-b2};
  .handoff/b141-evidence/b3/README.txt. Reviews: B1 r1 REJECTED (test-only), r2 literal, APPROVED; B2 r1 REJECTED
  (soakPatch symlink fail-open, DIV-F10 teeth), fix, r2 APPROVED.

### 18. Amendment 2026-10-30 (b143): shrink --emit-test (R6)

Harness only; Signal.js unchanged. `bench/soak/emit.mjs` is new and pinned in parity (55 files). Rulings are
maintainer's (D-b143-1, "Split"). Where this text and the code differ, the code is the record.

- Two artifacts. (a) The harness-bound `shrink-<LANE>-0x<seed>.test.mjs` now runs on `adapters/lite-s3.mjs`
  (`liteS3Adapter`), so a CAPACITY shrink test no longer crashes with `unmodelled capacity op` (FILLER 106 closed;
  K2 exits 1 on the mutant, 0 on the tree). (b) With `--emit-test` (a shrink argv door only), a kernel-only
  `shrink-<LANE>-0x<seed>.standalone.test.mjs` is also written (the `.test.mjs` suffix becomes `.standalone.test.mjs`).
- Standalone contract. A `node:test` file importing `node:*` and one dynamic `SOAK_KERNEL` module only (absolute
  path, frozen Signal.js). Exit 1 reproduces, 0 clean, 2 config (an argument; `SOAK_KERNEL` unset, relative,
  failing to load, no `createRegistry()`; reported before any `test()` is registered), 3 the kernel threw during
  the replay. Teardown asserts `activeNodes` 0 and `activeLinks` 0. It mirrors `adapters/lite-s3.mjs` MINUS the
  capacity-echo `stats()` call in `open()` (harmless: `stats()` is a pure read); the
  `emitStandalone` doc comment in `emit.mjs` still says `lite.mjs` (a known NIT, not a behavior difference).
- Refusal (D-b143-1b). `EMIT_LANES` = GRAPH / BATCH / NEST / WIE and targets O1c / O1e / O5 (by `fails[].oracle`).
  The O6 lanes REGISTRY / CAPACITY / ERROR are refused always: exit 2, json `emitted: false`, line
  `soak: CONFIG -- shrink --emit-test: no standalone test for <key>: <reason>`. Reason vocabulary: lane / target /
  op / flag / key / kind / value / detail. Precedence: not-reproduced (exit 3) > unconfirmed (exit 3) > refused
  (exit 2) > emitted (exit 1). A key that does not emit deletes any stale standalone. The json gains `emitted`,
  `standalone`, `emitReason` and the SHRINK line ` standalone=`; without the flag json and stdout are
  byte-identical.
- argv door. `config.mjs` `parseConfig` takes `opts.args`, a per-entry whitelist (default `['--smoke']`; shrink
  `['--smoke', '--emit-test']`); an empty list, or a repeated or unknown entry, is a `TypeError`; the default
  message is byte-identical. The flag reaches the run as `cfg.emitTest` (an argument, never an env key).
- Tests. `test/95-soak-emit.test.mjs` (28 rows: argv doors, K1-K4 byte goldens, 10,000-pair `specToSource`
  differential plus a cond mutant, refusal matrix, `END_CHECK_SALT` drift gate) and 2 `test/41` rows. Measured (b143
  qa, node v26.8.2, untimed): `npm test` 2811 / 2798 pass / 0 fail / 12 skip / 1 todo; torture 0 B/op. Review r1
  REJECTED (2 test-only blockers), r2 APPROVED; qa PASS.

### 19. Amendment 2026-11-02 (b144-b152): BOX lane (R7)

Harness only; Signal.js (ea0b64d1) unchanged. Commits 919015e (A1), d04c743 (A2 + A3), 527cd72 (B1 + B2), 65d5c95 (C).
Rulings are maintainer's (D-b144-1..8, D-b149-1, D-b149-2, D-b150-1). The roster is now 13 lanes in ROSTER order: GRAPH,
BATCH, ERROR, NEST, WIE, HOOK, LIFECYCLE, OWNER, RECYCLE, SCHEDULER, REGISTRY, CAPACITY, BOX (BOX: `LANE_INDEX` 9,
ROSTER[12], laneSpan 13; SNAPSHOT joined last in R8, 14 lanes, section 20). Where this text and the code differ, the code is the record.

- Why a twin lane. The box handles (`signalBox` / `computedBox`) are a second calling convention over the same graph.
  The model oracles O1-O9 cannot see a handle that is not tracked (a cross-kind read that fails to subscribe still
  leaves a plausible value), so BOX compares the engine with itself: one script runs on lite and on the facade
  `adapters/lite-box.mjs` (over lite-s3; mode `alt` boxes every odd creation ordinal), through `trace.mjs` sinks, and
  oracle OT diffs the two call traces. `lanes/box.mjs` reuses five sub-lanes by `seed % 5` (GRAPH / BATCH / ERROR /
  NEST / WIE); R7 adds no new op vocabulary (D-b144-4; a later rung BOX-2 may add twin RECYCLE / OWNER / SCHEDULER /
  REGISTRY / CAPACITY and a HOOK FLAG_BOX normalizer).
- Why OT is per-world. A twin world yields one trace comparison, not a count of per-op checks, so `CHECK_FLOOR` (a
  per-op count) is the wrong unit: `gates.mjs` `PER_WORLD {OT}` passes iff OT === worlds and worlds >= `BOX_WORLD_FLOOR`
  1300 (smoke 70), about half the measured minimum (b151: smoke 8 seeds 148..158 worlds, default 3 seeds 2765..2793;
  D-b150-1). This is the first per-world floor; every per-op oracle keeps the scalar `CHECK_FLOOR`, so decision (e)
  ("per-oracle CHECK_FLOOR deferred", section 12) still holds for the per-op oracles.
- Why TWINS maps both engines to lite-box/alt. {lite: 'lite-box/alt', 'lite-box': 'lite-box/alt'} (D-b144-3): s3c's
  plain `lite` twin can never count `box-interop` (cross-kind reads, counted only on a lite-box world; `alt` mixes both handle kinds in one world), so the
  twin is `lite-box/alt`, for the lite-box primary too. An engine with no twin gets `missingCaps ['twin']` from `applicability`.
  The no-SKIP verdict rule covers the lite family (lite and lite-box): a SKIP there is a config error (exit 2), never
  PARTIAL (caps superset + TWINS).
- Why BOX is tree-only. `LANE_KERNELS.BOX = ['tree']` (D-b144-6): NEST and WIE fail-stop or BREACH by design on
  headpatched and 1.5.2 (PLAN-R7 C-6), so the other kernels are not cut for BOX.
- The must-fail pair (D-b144-7). T-BOX-untracked (`SOAK_MUSTFAIL=box-untracked`; the twin is built `{broken}` so a box
  `read()` goes through `peek()`, untracked) heads `oracle=OT lane=BOX sig=trace-diff known=none` and sits in the SHORT
  battery; P-BOX-TREE is its revert, red-explained by DIV-F22 only until DIV-F22 gets `fixedIn`. soak:teeth: 72 OK /
  0 MISS. Divergences: engines += lite-box on all 28 entries, lanes += BOX on DIV-F15 and DIV-F22; the validator binds
  OPEN entries only (D-b149-1; a fixed divergence that reappears on BOX classifies known=none, loudly).
- Burn-in budget (D-b149-2). `soak-nightly.yml` burn-in `timeout-minutes` 90 -> 150: the last ten burn-ins ran
  60.10..88.10 min and one already hit 90; +20% nominal on the worst is 105.7 min (70% of 150).
- Calibration (b151, TIMED recut under the quiet lock, `run --strict` exit 0, 1421 s, load1 3.21 before / 8.86 after):
  BOX tree full 2793 worlds, smoke 150, OT === worlds; the 40 old-lane cells are unchanged once the OT keys are
  stripped. parity 59 files; golden scripts-1000 gains the BOX digest, the 12 old digests are identical.
- Tests and gates: `test/96-soak-box` (31 rows), `test/97-soak-twin` (63), `test/98-soak-box-roster` (14), fixture
  `test/fixtures/r7-b0-applicability.json`; the closing `npm test` 2940 tests / 2927 pass / 0 fail / 12 skip / 1 todo,
  torture 0 B/op (Node v26.8.2). Detail: CHANGELOG [1.6.0] and SPEC-B Addendum 17.

- lite-box main run in the teeth battery (2026-11-03, b158; F144 acb9c5b, D-b156-1). Every `SOAK_ENGINE=lite-box` main
  run had crashed
  ("latency: unclassified world method boxCounts") and no CI job ran main on lite-box. P-LITEBOX-TREE (`SOAK_ENGINE=lite-box`,
  --smoke, the full 14-lane roster) expects exit 1, kind explained, 4 O6 specs (ERROR expected-escape-missing DIV-F22;
  REGISTRY escape-TypeError DIV-F10; REGISTRY expected-escape-missing DIV-F10; BOX expected-escape-missing DIV-F22), known
  [DIV-F10, DIV-F22], verdict FAIL, boundaries 42 (3 cycles x 14 lanes, every boundary trackerSize 0 / weakAlive 0). It runs in
  the existing soak-nightly `teeth` job via `npm run soak:teeth` (no workflow or test/47 change). `test/45` section w +4
  tests (45 -> 49): row shape, NOT_TEETH must-fail, validSpec matrix, an open-divergence pin (every explained tree
  control's known list must be OPEN: fixedIn null), and an F144 row (a scratch copy whose config.mjs drops 'boxCounts' is not
  OK). When DIV-F10 / DIV-F22 close, the row is edited in the same diff or those checks go red. b158 (Node v26.8.2, host
  PRELIMINARY, load1 ~4.5-6): soak:teeth 77 OK / 0 MISS (P-LITEBOX-TREE OK at exit 1, 33 s). Evidence:
  `.handoff/b158-evidence/`.

### 20. Amendment 2026-11-02 (b154-b157): SNAPSHOT lane (R8)

Harness only; Signal.js is untouched. The roster is now 14 lanes in ROSTER order: GRAPH, BATCH, ERROR, NEST, WIE, HOOK,
LIFECYCLE, OWNER, RECYCLE, SCHEDULER, REGISTRY, CAPACITY, BOX, SNAPSHOT (SNAPSHOT: `LANE_INDEX` 13, ROSTER[13], laneSpan
14). SNAPSHOT exercises registry `snapshot()` / `restore()` time travel: a GRAPH world plus lane ops snap / rest over a
2-slot ring; each restore EVENT swaps the world for one reopened `from` the snapshot, and oracle OS judges it.
Where this text and the code differ, the code is the record.

- Oracle OS (`oracles.mjs`): checkOsRoundtrip (snapshot taken before vs right after restore, by id, values `Object.is`),
  checkOsModel (the snapshot against the model's `restoreCopy()` via idOf), checkOsRefire (no body runs during
  restore), checkOsCleanBit (clean 0, never-evaluated >= 1, dirty skipped). OS is its own FAMILY.
- Why OS is per-EVENT. One restore event yields one OS check, so neither `CHECK_FLOOR` (per op) nor the per-world floor
  fits: `gates.mjs` `PER_EVENT {OS}` passes iff OS === restore events and events >= `SNAP_FLOOR` 18500 (smoke
  `SNAP_FLOOR_SMOKE` 1000). A missing events total is not a count (fail closed).
- Retention. `main.mjs` `opensOf` adds the lane's own `snap-restore` count: a restore opens one world, so the
  tracked / witnessed boundary target is 1 + restores; before this, every SNAPSHOT main run read UNMEASURED. A restore
  on a twin lane is unmodelled (NaN, fails closed). If a restore's `open()` throws, OS is counted without
  `snap-restore` (OS = events + 1) and the world fails anyway.
- Teeth. P-SNAP-TREE (pass control) and the SHORT-battery kernel mutants T-SNAP-roundtrip / T-SNAP-refire /
  T-SNAP-clean (oracle OS, known=none); the teeth universe is 80 ids (was 75); the must-fail runner kills a hung main
  child with SIGKILL.
- Burn-in budget (D-b156-3). `soak-nightly.yml` burn-in `timeout-minutes` 150 -> 180: the timed SNAPSHOT share 1.6151
  (1 run under the quiet lock, QUIET: load1 1.97 vs baseline 2.21, Node v26.8.2, 2026-11-02 21:06)
  gives worst13 90.30 x (1 + 1.6151/13) x 1.2 = 121.82 min > 120, so the budget rises (the
  D-b149-2 paragraph above stays as history). parity 60 files (+ `lanes/snapshot.mjs`); golden scripts-1000 gains the
  SNAPSHOT digest, the 13 old digests are identical.
- Calibration (b157, TIMED recut under the quiet lock, `run --strict` exit 0, 1523 s, load1 1.31 before / 5.91 after):
  SNAPSHOT
  tree full 2451 worlds (1101730 ops), smoke 135 (60639 ops); OS performed 37428 === restore events (smoke 2108 ===
  2108),
  failingWorlds 0; the old-lane cells are unchanged once `performed.OS` is stripped. `npm test` then 3076 tests / 3063
  pass / 0
  fail / 12 skip / 1 todo. Evidence: `.handoff/r8-evidence/C3/` (recut.out, recut.meta, assert2-check.out),
  `.handoff/b157-verify.txt`.
- Control-kernel rows. The failing rows on control kernels (headpatched ERROR; lite-1.5.2 BATCH / ERROR) need FIXED
  divergences to be explained (classify `includeFixed` for any named control kernel: DIV-F5 A3-FIX-R, DIV-F6 A2-FIX-T,
  DIV-F21 A2-F21). Still OPEN
  (fixedIn null): DIV-F15 (NEST; the tree NEST cells read 0 failing worlds), DIV-F10 (tree REGISTRY), DIV-F22 (tree
  BOX).
- Tests: `test/99-soak-snapshot-roster` (16 rows), `test/100-soak-os` (61), `test/101-soak-snapshot-adapter` (22),
  `test/102-soak-snapshot-lane` (13), `test/43-soak-model` +14 (restoreCopy); SCENARIOS 79 -> 86. Detail: CHANGELOG
  [1.6.0] and SPEC-B Addendum 18.

Amendment 2026-11-17 (b200, D-b199-2; harness only, Signal.js 4b740bdb unchanged): controls.json now pins SIX controls (rev152, headpatched, preb33, preb33g2, prefixr, prea5; + preb33g2, a frozen kernel = preb33 plus the one AUD-F G2 catch-arm line, because a soakPatch'd control has no controls.json identity and its fixed divergences stop explaining) and PARITY_FILES is 62 (60 + controls/preb33g2/Signal.js and Watch.js; commit f3a3153).

## Consequences

- The BATCH cov-off switch is closed: lanes/batch.mjs:42 compares DECODED values with Object.is, as the detector does
  (scenarios.mjs:278-279); soak-calibration.json records 0 cov-off hits on every covOff cell and every covOffSweep cell
  (5 cov-off scenarios x 17 seeds x 2 kernels = 170 cells).
- Maintenance trap resolved (decision (d)): test/41 no longer pins main.mjs or calibrate.mjs; a live smoke fold and a
  live large-world probe fold guard main.mjs instead. Residual (accepted): a COVOFF_SEEDS content change plus a
  matching JSON goes unflagged (it needs a recut and shows in the JSON diff); a main.mjs drift outside the smoke and
  probe shapes is caught only at the next recut. Cost (accepted): see section 12 for the measured probe and test/41 times.
- GAPS shrink as engine fixes land (A1 .. A7) and as S2/S3/S5 add lanes and adapters; each landing deletes its GAP and
  edits test/45's literals in the same change.
- Candidate follow-ups: export a gate -> cause map from gates.mjs (drops test/45 EVIDENCE_CAUSE; needs a parity re-pin);
  `cause:post-cycles` and `cause:lane-status` both render to a `lane ` head, so pin past the argument when
  T-post-cycles lands; UNREACHABLE has no literal in test/45 (a new id declared unreachable needs review, not a test edit).
- Full-size release soaks (three runs on a quiet host) are still PENDING; no number in this ADR is a release-soak result.

## Alternatives rejected (summary)

A validateAdapter startup probe and promoting O3 (section 6); SOAK_GIT_ENV and scrubbing GIT_CONFIG_* (section 7);
a fixed timing threshold inside the soak (timing is the STATISTICAL tier and the soak decides no timing gate);
copying GATES or the GAPS ceiling into the meta-test (the ceiling literal lives in test/45 so it cannot drift with GAPS).
