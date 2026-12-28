# Changelog

All notable changes to `@zakkster/lite-signal` are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
This project follows [Semantic Versioning](https://semver.org/).

## [1.6.3] -- 2026-12-28

1.6.3 changes how a node is created and makes disposing a plain leaf node faster (measured on 2e533b81, see "Speed --
leaf dispose"). No export, type or signature changes, and no new option. Behaviour equals 1.6.2 except one internal
counter, one `reset()` fix and the differences listed under "Changed -- engine: node creation".

Speed against 1.6.2, one run on one machine (38 rows, two Node versions, see "Speed -- 1.6.3 against 1.6.2 and 1.6.1"):
creating signals in a new registry takes 19 % less time on Node 26 and 33 % less on Node 24; disposing plain leaf effects takes 35 to
37 % less. Known costs: on Node 24, disposing children that have cleanups is about 2 % slower and creating and disposing
effects with 4 dependencies about 1.5 % slower; and one row (the exported `signal()` in a reused registry, Node 26) reads
slower when the benchmark forces a garbage collection before each sample.

The engine is `Signal.js` 87834874: 7e0b1378 plus the node creation change. 7e0b1378 is 2e533b81 (commit f864f19) plus
the `reset()` fix below; it changes only the internal function `resetWalk` against 2e533b81 (REPORTED under Fixed below).
"Speed -- leaf dispose" and "Speed -- creation" measured steps on the way (2e533b81, and 894da73a against 7e0b1378); "Speed --
1.6.3 against 1.6.2 and 1.6.1" measured the engine that ships.

### Changed -- engine: leaf dispose fast path (rung C)

- **What a leaf is.** A node with no subscriber and at most 2 dependencies, not running, with no cleanup and no children, disposed while no scope is open and no `onGraphMutation` or lifecycle hook is registered. A top-level dispose of a leaf, when the effect queue is empty, no disposed node is still pinned and no teardown is open or left cut short, no longer opens the batch bracket (no batch depth, no closing flush). A new cold helper, `tryLeafDispose`, tests the shape and frees the node and its links, or returns `false` having written nothing. When an owner re-runs, `cascadeLoop` calls the helper for its leaf children, inside the teardown that re-run opens; disposing the owner itself does not use it. A top-level disposal that meets the same no-callback conditions but is not a leaf (rung A) disposes without the bracket and without the closing flush; every other top-level disposal takes the 1.6.2 path. A stale handle disposed while a cut-short teardown exists goes through `disposeStale` (the 1.6.2 guard).
- **The one difference: `batchEpoch`.** The leaf and rung-A paths do not add 1 to `batchEpoch` (LEDGER #163). `batchEpoch`
  is an internal counter: it is not in `snapshot()` or `Signal.d.ts` (the only mention there is that `destroy()` resets it
  to 1), and no public call returns it. It matters only for the wrap analysis in README "Counter widths": the counter moves
  more slowly on programs that dispose many leaves. Every other top-level disposal, every top-level owner re-run that has children, and every top-level `batch()` bump it as before; nested ones never did. The
  "runs as one batch, one flush after the node is gone" behaviour is unchanged: the new paths are taken only when the node
  has no cleanup, child or hook, so no cleanup write can happen on them.
- **Sizes (REPORTED, untimed, node v26.8.2).** `disposeGuarded` 279 B, `cascadeLoop` 158 B, inner `dispose` 91 B,
  `disposeStale` 34 B, all under the 460 B cap. `tryLeafDispose` is 563 B (553 B on 87834874) with no loop and no call; it is cold and out of
  line by design, so no tier inlines it (`test/118` pins its length). TurboFan inlines `disposeGuarded` and `cascadeLoop`;
  Maglev no longer inlines `cascadeLoop` (95 -> 158 B, over Maglev's 100 B limit; LEDGER #163). Under TurboFan the exported
  `dispose` wrapper loses 3 inline lines against 1.6.2 (`test/128` pins the exact loss; LEDGER #164).
- **Oracle.** Differential fuzz, 200 seeds x 400 ops against 3c4f590e, with a white-box compare of every pooled slot:
  equal (leaf 70938, child 532, rung A 37099 entries).

### Changed -- engine: node creation

- **Node pool.** After the block built by `createRegistry()` (eager), nodes are kept in segments of 256, 512 and so on up
  to 16384 slots, filled 256 nodes at a time. Links have no array: each one is on the free list or in its target's
  dependency list.
- **Constructors.** `signal`, `computed`, `signalBox` and `computedBox` take the free node themselves and write only the
  fields their kind needs. A signal keeps its batch capture in `schedulerThunk` / `markEpoch`, so a node has two fields
  fewer.
- **Unchanged.** Handles, exports, types and options.
- **Sizes (REPORTED, untimed, Node 22.23.4 and 24.15.0, 2026-12-25, on 894da73a; the landed file has equal bytecode).**
  `signal` 172 -> 227 B, `computed` 156 -> 282, `signalBox` 113 -> 180, `computedBox` 115 -> 251, `allocateLink`
  541 -> 501. On Node 26.8.2 `computed` is 283, `computedBox` 252, `allocateLink` 555 -> 515.
  None crosses V8's inlining limits (460 B TurboFan, 100 B Maglev).
- **The differences from 7e0b1378**, each a misuse or an edge:
  - `signalBox.set` / `.update` called on a computed or computedBox inside `batch()`: if the value is set back in the
    same batch, each effect and computed below it can run once more; a custom `equals` is called once per write instead of twice.
    Final values are the same, except when that `equals` throws or disposes the computed at its second call
    (`test/154` A7 pins the value afterwards, A12 the extra effect run; the extra computed run and the single `equals`
    call were measured in review, no test pins them).
  - A box `set()` on a signal, computed or effect that is being disposed, or whose slot was freed in the same batch, no longer writes its batch capture into that slot. In 7e0b1378 it can leave `stats()` wrong for good (`test/154` A15 R8, A16).
  - The `node.gen` row of README "Counter widths and wrap limits" gains one residual from the new place of the capture:
    a stale callable `set()` that passes the generation check after a wrap.
- **Also.** A stack overflow in the middle of a node or link refill no longer loses slots (`test/154` A17 R11, R12;
  planted throws only, no real overflow was swept). One in the capacity-doubling loop after the refill can
  still lose one node or link, as in 7e0b1378.
- **Tests.** New `test/154-segment-pool-and-handles.test.mjs` (215 tests with `--expose-gc`; 213 and 2 skipped without);
  `test/152` +7; `test/113` +1. The suite held 6081 tests when this change landed (summed per file, not one run); 19 are
  skipped on macOS, Node 26.8.2, without `--expose-gc`; the skip count depends on the host.
- **Updated for the new engine** (pins, anchors, field names or comments): `test/26`, `29`, `45`, `64`, `65`, `76`, `78`,
  `82`, `89`, `95`, `100`, `110`, `113`, `114`, `118`, `123`, `127`, `139`, `140`, `141`, `144`, `147`, `150`, `151`,
  `152`, `153`, `fixtures/b228/instr.mjs`, `fixtures/dispose/kit.mjs`, `bench/soak/_mustfail.mjs`,
  `bench/soak/nearwrap.mjs`, `bench/soak/parity.json`, and `bench/soak/calibration/soak-calibration.json` (measured
  again on 87834874, 2026-12-27, one timed run on a QUIET host; no count moved).
- **`test/123` 3b and `test/127` 3b** now compare the engine with a copy of itself without the trim, and keep an upper
  bound against the frozen build. The new engine starts from a smaller heap than the frozen builds, so the difference to
  a frozen build no longer shows the trim alone.

### Fixed -- engine: `reset()` finishes a node a stack overflow left on no list (LEDGER #171)

- **The defect (1.6.2, `Signal.js` 3c4f590e, and 2e533b81).** A stack overflow at teardown's `for (;;)` loop back-edge, under V8 on-stack replacement (OSR; the working explanation, not something the fix depends on), can leave teardown's frame without running its catch. The node stays `FLAG_DYING` and counted in `dyingCount`, but is on no list (not on `dyingHead`, held by no open walk). `reset()` read such a node as an outer walk's and returned normally with it live, and every later `reset()` did the same, so "a second `reset()` returns with nothing live" did not hold in that registry. CI saw it as test/147 row "around rerun_pull": run 50717452452 (ubuntu, node v22.24.0, 3c4f590e) `["ends","threw","12/0","ok","12/0"]`, run 50670672009 (ubuntu, node v26.15.0, 3c4f590e) `["ends","17/0"]`.
- **The fix.** `reset()`, at the top level only (no other disposal walk of that registry open), when only dying nodes are left and none is parked, scans the node pool, parks the bottom of each cut chain (a dying node that is no other dying node's owner) and runs another round, which finishes them. Cold path: only the internal function `resetWalk` changed (`Signal.js` 2e533b81 -> 7e0b1378). A nested `reset()` (from a cleanup) does not scan. `disposeNode` and `dispose()` are unchanged: an orphan is finished by the next `reset()` (or `destroy()`, which clears every list); until then `snapshot()` refuses, because the node is dying.
- **Bytes (REPORTED, untimed, node v26.8.2, `--no-lazy --print-bytecode`).** `resetWalk` 445 -> 623 B; every other function of the engine has identical bytecode, operands included (191 blocks compared). `bench/inline-diff.mjs`: turbo 31/31 and maglev 43/43 SAME; lite-utils `inlining-budget-diff.sh` SAME.
- **Gate.** New `test/152-orphan-dying-reset.test.mjs`, 30 tests (plain `node --test`: 29 pass, 1 skipped because R9 needs `--expose-gc`; with `--expose-gc`: 30 pass). A one-shot plant in a staged copy throws a marked error inside teardown's try and the staged catch rethrows it untouched (the skipped catch), in four shapes: the top node after its cleanups (the CI shape), the top node plus the child it had just entered, a chain of three, and the CI signature during `reset()`; plus a nested-`reset()` row, a retention row (lite-leak), a row where the scan itself overflows and a row with a dying child in pool slot 0 under a dying owner. On 2e533b81 and 3c4f590e 9 tests are red with `--expose-gc` (7 rows: R1-R4, A2, R9, R11), 8 without it (R9 is skipped); R4 is `["threw","1/0","ok","1/0"]` (the CI signature) there and `["threw","0/0","ok","0/0"]` fixed. 10 named mutants of the fix are each killed by a named row. No allocation claim is made.
- **Reproduction (REPORTED, untimed, 2026-12-21).** Counts of fresh processes on an Ubuntu VM with x64 node under Rosetta, node v22.23.5 and v26.13.1, both engines; arms run one after another per VM boot, not interleaved; host PRELIMINARY except one QUIET step: 29 reds in 1350 runs with OSR on, 0 in 900 with `--no-use-osr`. Not reproduced on macOS arm64 or Linux arm64. Not a gate.
- **Open (LEDGER #172).** Moving teardown's walk loop out of the frame that holds its try/catch is a separate research item, not part of this fix.

### Speed -- 1.6.3 against 1.6.2 and 1.6.1

REPORTED, one strict run of the shipped engine (`Signal.js` 87834874) against 1.6.2 (3c4f590e) and 1.6.1 (636fa1c9),
2026-12-28 00:35Z to 06:14Z, 76 holds (38 rows on Node 26.8.2 and on 24.15.0), 40 to 88 rounds per row, Apple M4 Pro, macOS,
AC power, 99.87 % intervals. A/A pairs off 1: 0 of 114 on Node 26, 1 of 114 on Node 24 (`.handoff/ab163/strict/REPORT.md`).
A measurement on one machine, not a guarantee. Ratio = 1.6.3 / the older version, below 1 is faster. A difference counts only
if its interval excludes 1 and the ratio is at least 1 % away. The table shows the median ratio. "New registry", "refilled", "warm"
and "boxes" are explained in "Speed -- creation". Where processes fell into two speed states the verdict uses four ratios
(median, mean, fast and slow quarter), so it can differ from what the median alone says.

**One row crossed the release limit** (3 % slower than 1.6.2 on either Node): WSIGX on Node 26, explained below. The
maintainer released with it open (2026-12-28).

| Row | What | Node 26.8.2 | Node 24.15.0 |
|---|---|---|---|
| NSIG | new registry: signals | 0.8107 [0.8043, 0.8151] FASTER | 0.6666 [0.6582, 0.6721] FASTER |
| NCOM | new registry: computeds | 0.8778 [0.8720, 0.8819] FASTER | 0.8445 [0.8404, 0.8542] FASTER |
| NEFF | new registry: effects | 0.8744 [0.8710, 0.8795] FASTER | 0.9202 [0.9154, 0.9248] FASTER |
| NBOX | new registry: boxes | 0.9224 [0.9147, 0.9274] FASTER | 0.8960 [0.8922, 0.9003] FASTER |
| OSIG | refilled: signals | 0.9221 [0.9143, 0.9286] FASTER | 0.9095 [0.9041, 0.9172] FASTER |
| OCOM | refilled: computeds | 0.9220 [0.9094, 0.9440] FASTER | 0.8948 [0.8841, 0.9013] FASTER |
| OEFF | refilled: effects | 0.9346 [0.9223, 0.9457] FASTER | 0.9008 [0.8782, 0.9111] FASTER |
| OBOX | refilled: boxes | 0.8735 [0.8680, 0.8780] FASTER | 0.7298 [0.7225, 0.7364] FASTER |
| WSIG | warm: signals | 0.9562 [0.9482, 0.9605] FASTER | 0.9520 [0.9420, 0.9620] FASTER |
| WCOM | warm: computeds | 0.9833 [0.9729, 0.9901] FASTER (under 3 %) | 0.9832 [0.9678, 0.9960] INCONCLUSIVE |
| WEFF | warm: effects | 1.0007 [0.9951, 1.0061] NO CHANGE | 1.0012 [0.9950, 1.0106] INCONCLUSIVE |
| WBOX | warm: boxes | 0.9590 [0.9481, 0.9707] FASTER | 0.6582 [0.6448, 0.6699] FASTER |
| WSIGX | warm, exported `signal()` | 1.2895 [1.2566, 1.3070] SLOWER | 0.9757 [0.9681, 0.9854] FASTER |
| WCOMX | warm, exported `computed()` | 0.9752 [0.9664, 0.9874] FASTER | 0.9810 [0.9675, 0.9901] FASTER |
| WEFFX | warm, exported `effect()` | 1.0003 [0.9850, 1.0202] NO CHANGE | 0.9933 [0.9859, 1.0024] NO CHANGE |
| WBOXX | warm, exported boxes | 0.9275 [0.9193, 0.9390] FASTER | 0.6375 [0.6252, 0.6476] FASTER |
| CREATE | effects with 1 dependency, create + dispose | 0.8337 [0.8273, 0.8405] FASTER | 0.8499 [0.8389, 0.8592] FASTER |
| KL1 | dispose of effects with 1 dependency | 0.6303 [0.6252, 0.6356] FASTER | 0.6378 [0.6303, 0.6475] FASTER |
| KL1X | the same, exported `dispose()` | 0.6360 [0.6321, 0.6405] FASTER | 0.6326 [0.6259, 0.6373] FASTER |
| KL2X | 2 dependencies, exported `dispose()` | 0.6509 [0.6412, 0.6563] FASTER | 0.6381 [0.6287, 0.6474] FASTER |
| N1 | dispose, 512 single effects | 0.6267 [0.6221, 0.6329] FASTER | 0.6379 [0.6285, 0.6466] FASTER |
| CD2 | create + dispose, 2 dependencies | 0.8249 [0.8095, 0.8396] FASTER | 0.8262 [0.8189, 0.8407] FASTER |
| CD4 | create + dispose, 4 dependencies | 0.9963 [0.9908, 1.0054] NO CHANGE | 1.0148 [1.0058, 1.0263] SLOWER (under 3 %) |
| FEW | owner re-run, 3 children | 0.9281 [0.9167, 0.9387] FASTER | 0.9528 [0.9337, 0.9636] FASTER |
| MANY | owner re-run, 200 children | 0.9253 [0.9166, 0.9343] FASTER | 0.9400 [0.9282, 0.9492] FASTER |
| CLEANUP | owner re-run, children with cleanups | 1.0079 [0.9980, 1.0160] NO CHANGE | 1.0229 [1.0011, 1.0376] SLOWER |
| NESTED | owner re-run, two levels | 1.0037 [0.9898, 1.0167] NO CHANGE | 1.0059 [0.9950, 1.0156] NO CHANGE |
| DEEP | dispose of a chain 40 deep | 1.0086 [0.9823, 1.0242] NO CHANGE | 0.9826 [0.9640, 1.0203] INCONCLUSIVE |
| SETCH | signal write + `peek()` | 0.9978 [0.9956, 1.0011] NO CHANGE | 0.9981 [0.9960, 1.0011] NO CHANGE |
| BOXCH | box write + `peek()` | 0.9966 [0.9890, 1.0078] NO CHANGE | 1.0024 [0.9942, 1.0105] NO CHANGE |
| BOXOB | box write that runs an effect | 0.9890 [0.9764, 1.0059] NO CHANGE | 0.9981 [0.9944, 1.0064] NO CHANGE |
| SIGOB | signal write that runs an effect | 1.0092 [0.9952, 1.0205] NO CHANGE | 1.0039 [0.9933, 1.0211] NO CHANGE |
| CPK | computed `peek()`, nothing changed | 0.9986 [0.9945, 1.0038] NO CHANGE | 0.9996 [0.9962, 1.0059] NO CHANGE |
| CPW | signal write, then computed `peek()` | 0.9848 [0.9762, 0.9909] FASTER (under 3 %) | 1.0037 [0.9826, 1.0170] VOID |
| UPD | signal `update(fn)` | 1.0002 [0.9961, 1.0043] NO CHANGE | 0.9988 [0.9960, 1.0045] NO CHANGE |
| PROP | write through a computed to an effect | 1.0020 [0.9932, 1.0085] NO CHANGE | 0.9965 [0.9917, 1.0070] NO CHANGE |
| SETEQ | signal write of the same value | 0.9990 [0.9952, 1.0026] NO CHANGE | 0.9997 [0.9969, 1.0033] NO CHANGE |
| BOXEQ | box write of the same value | 0.9975 [0.9954, 1.0022] NO CHANGE | 1.0068 [1.0028, 1.0119] NO CHANGE |

- **Counts against 1.6.2.** Node 26: 22 rows faster, 15 no change, 1 slower. Node 24: 21 faster, 11 no change, 2 slower
  (CD4 1.0148, CLEANUP 1.0229, both under 3 %), 3 inconclusive (WCOM, WEFF, DEEP), 1 void (CPW: the A/A pair of 1.6.2 was off).
  Inconclusive and void are not a pass.
- **WSIGX: a warm registry, the exported `signal()`, Node 26.** Slower: median 1.2895, mean 1.1822, fast quarter 1.2964. The
  row calls `gc()` before every timed sample, and the loss was seen only with that call. In a separate run without it (REPORTED,
  2026-12-28, one session, 32 rounds on Node 26 and 16 on Node 24) 1.6.3 is faster: 0.919 [0.909, 0.931] on Node 26 (15.3
  against 16.6 ns per signal) and 0.925 [0.901, 0.951] on Node 24. With the call, 1.6.2 reads about 15 to 17 ns in part of its samples
  and 35 to 40 ns in the others; 1.6.3 reads about 35 ns in all but one of its 2112 samples. The slow samples put 0.3 to 0.8 MB into old
  space and the quick ones none; no collection ran inside those samples. The new body of `signal()` is part of it: a copy of 1.6.3 that calls
  `createNode` again gets quick samples back (45 % of its samples). It is not the only factor: an earlier build with the old
  body had 7 %. Why V8 does this is not known. Whether a full collection that V8 starts
  itself has the same effect was not tested.
- **The two rows the creation run left undecided** (see "Speed -- creation"): BOXCH on Node 26 reads NO CHANGE against 1.6.2. CPW on Node 24
  is void here, so it stays undecided.
- **Two notes on the run.** CPW on Node 24 was cut by a system sleep and timed once more, as the plan written before the run allows; the
  ratios of the cut part, which the plan says stay unread, were printed by mistake after the run and decided nothing. The
  Node 26 numbers were looked at before the Node 24 part had ended; nothing was changed because of it.

Against 1.6.1, the rows of interest (the rest is in the report):

| Row | Node 26.8.2 | Node 24.15.0 |
|---|---|---|
| WSIGX | 1.2707 [1.2607, 1.2915] SLOWER | 0.9750 [0.9605, 0.9829] FASTER |
| NEFF | 1.1325 [0.9708, 1.1438] SLOWER | 0.9193 [0.9126, 0.9248] FASTER |
| WEFFX | 1.0545 [1.0440, 1.0650] SLOWER | 1.0090 [1.0009, 1.0230] SLOWER (under 3 %) |
| SETCH | 1.0223 [1.0187, 1.0242] SLOWER (under 3 %) | 1.0293 [1.0277, 1.0310] SLOWER |
| BOXCH | 1.0286 [1.0209, 1.0357] SLOWER | 1.5628 [1.5472, 1.5761] SLOWER |
| BOXOB | 1.0029 [0.9888, 1.0139] NO CHANGE | 1.1208 [1.1077, 1.1289] SLOWER |
| CD4 | 1.0254 [1.0144, 1.0382] SLOWER | 1.0681 [1.0585, 1.0850] SLOWER |
| CLEANUP | 1.0087 [1.0028, 1.0241] NO CHANGE | 1.0249 [1.0114, 1.0508] SLOWER |
| DEEP | 0.8357 [0.8133, 0.8466] FASTER | 0.7726 [0.7550, 0.7972] FASTER |
| NESTED | 0.9530 [0.9460, 0.9614] FASTER | 0.9467 [0.9357, 0.9645] FASTER |

- **Box writes on Node 24.** A box write + `peek()` takes about 1.56 times as long as on 1.6.1, and a box write that runs an effect 1.12
  times. Both came with 1.6.2; 1.6.3 does not change them (1.0024 and 0.9981 against 1.6.2). The cause is not known.
- **Writes.** SETCH, SETEQ, BOXEQ and UPD are 2 to 3 % slower than on 1.6.1 on both Nodes, as in 1.6.2.
- **Also slower than 1.6.1, not in the table.** Node 26: WEFF 1.0494 [1.0412, 1.0563], SIGOB 1.0215 [1.0094, 1.0355], PROP
  1.0226 [1.0122, 1.0369]. Node 24: WEFF 1.0121 [1.0041, 1.0193] (under 3 %); SIGOB and WCOM are INCONCLUSIVE there.
- **Not measured.** Real applications, other CPUs, Linux, Node 22, browsers.

### Speed -- leaf dispose (2e533b81, 2026-12-21; not the creation run)

REPORTED, one strict run, 2026-12-21 17:10:26Z to 17:38:03Z (1655 s), Apple M4 Pro (12 cores), node v26.8.2 (V8
14.6.202.34-node.28). K = 24 interleaved rounds, 18 rows, 6 arms (636fa1c9, 3c4f590e, 2e533b81, an A/A copy of 2e533b81, a
slow control, 39139b8f), Williams order, one process per cell. Host QUIET, load1 1.74 at the start and 1.83 at the end, AC
power the whole window, no other busy `node` process (a Chrome renderer at about 23 % CPU at the start). Statistic: median
of the per-round ratios, bootstrap interval 99.72 % (Bonferroni over 18 rows). Valid: 1 of 18 A/A pairs was off 1 (row
FEW, reported INCONCLUSIVE); every slow control held. A measurement on one machine, not a guarantee. Ratio = 2e533b81 /
the older build, below 1 is faster.

| Row | vs 1.6.2 (3c4f590e) | vs 1.6.1 (636fa1c9) |
|---|---|---|
| KL1 | 0.6434 [0.6376, 0.6466] | 0.8071 [0.7986, 0.8216] |
| KL1X (exported `dispose`) | 0.6488 [0.6410, 0.6564] | 0.7867 [0.7548, 0.7946] |
| KL2X (exported `dispose`) | 0.6444 [0.6395, 0.6517] | 0.7190 [0.7106, 0.7357] |
| N1 | 0.6375 [0.6312, 0.6451] | 0.8069 [0.7896, 0.8245] |
| CD1 | 0.8374 [0.8107, 0.8460] | 0.9326 [0.9100, 0.9507] |
| CD2 | 0.8060 [0.7975, 0.8143] | 0.8972 [0.8839, 0.9170] |
| CD4 | 1.0017 [0.9931, 1.0140] (no change) | 1.0289 [1.0198, 1.0467] (slower) |
| MANY | 0.9322 [0.9159, 0.9404] | 0.9343 [0.9209, 0.9545] |
| CLEANUP | **1.0205 [1.0109, 1.0345] (slower)** | 1.0233 [0.9985, 1.0391] (inconclusive) |

- **Leaf disposal.** The six KL rows and N1 take 0.64 to 0.68 of the 1.6.2 time (0 of 24 rounds above 1 on each) and 0.72
  to 0.81 of the 1.6.1 time. The exported `dispose(h)` is as fast as the other KL rows (KL1X, KL2X above; the Q9 rule
  for it, CI high below 1, passed).
- **CLEANUP is slower.** Disposing children that have cleanups takes 2.05 % longer than on 1.6.2 (+0.939 ns on a base of
  45.73 ns per unit; 21 of 24 rounds above 1). This is the accepted cost of the change (LEDGER #163). An earlier run of the
  same code gave 1.0190 [1.0053, 1.0365].
- **Against 1.6.1.** CD4 is 2.9 % slower (22 of 24 rounds above 1; 1.6.2 against 1.6.1 was already 1.0301 on this row).
  SETCH 1.0207, BOXCH 1.0249 and PROP 1.0133 are also above 1 against 1.6.1; against 1.6.2 they show no change (0.9999,
  1.0020, 0.9971).
- **No change vs 1.6.2** on CD4, NESTED (1.0084), DEEP (0.9884), SETCH, BOXCH and PROP. FEW (0.9347) is INCONCLUSIVE
  because its A/A control was off.
- **Not measured.** Real applications, other CPUs, Linux, other Node versions, browsers.

### Speed -- creation

REPORTED, one strict run, the first hold started 2026-12-26 22:03:58Z and the last 2026-12-27 00:30:41Z, 52 holds (26 rows
on each Node), 42, 60 or 90 rounds per row, Apple M4 Pro, macOS, Node 26.8.2 and 24.15.0, AC power, 99.81 % intervals, 0
of 26 A/A pairs off 1 on both Nodes (`.handoff/creation-163/v2/strict/REPORT.md`). The base is 7e0b1378, the unreleased
1.6.3 state before this change; 1.6.2 was not in this run. The timed file is 894da73a; the landed file 87834874 is the
same code, only comments differ (equal without comments by two strippers, equal bytecode on Node 26.8.2, 24.15.0 and
22.23.4). A measurement on one machine, not a guarantee. Ratio = new / 7e0b1378, below 1 is faster. A difference counts
only if its interval excludes 1 and the ratio is at least 1 % away. Where the run read a row as two states, the median is
shown; the other three ratios are in the report.

"New registry" is a new lazy registry per sample with `createRegistry()` timed too; "refilled" is one registry after
`destroy()`, so the pool is built again; "warm" is one registry after `reset()`, so the pool is reused. "Boxes" is a
`signalBox` and a `computedBox` over it.

| Row | What | Node 26.8.2 | Node 24.15.0 |
|---|---|---|---|
| NSIG | new registry: signals | 0.8138 [0.8001, 0.8200] GAIN | 0.6717 [0.6607, 0.6797] GAIN |
| NCOM | new registry: computeds | 0.8766 [0.8747, 0.8800] GAIN | 0.8434 [0.8382, 0.8473] GAIN |
| NEFF | new registry: effects | 0.8792 [0.8745, 0.8867] GAIN | 0.9229 [0.9155, 0.9293] GAIN |
| NBOX | new registry: boxes | 0.9182 [0.9127, 0.9233] GAIN | 0.8993 [0.8961, 0.9024] GAIN |
| OSIG | refilled: signals | 0.9265 [0.9139, 0.9412] GAIN | 0.9182 [0.9106, 0.9292] GAIN |
| OCOM | refilled: computeds | 0.9272 [0.9148, 0.9502] GAIN | 0.8936 [0.8732, 0.9195] GAIN |
| OEFF | refilled: effects | 0.9376 [0.9244, 0.9509] GAIN | 0.9053 [0.8914, 0.9119] GAIN |
| OBOX | refilled: boxes | 0.8684 [0.8614, 0.8764] GAIN | 0.7265 [0.7192, 0.7409] GAIN |
| WSIG | warm: signals | 0.9472 [0.9392, 0.9616] GAIN | 0.9518 [0.9399, 0.9604] GAIN |
| WCOM | warm: computeds | 0.9726 [0.9534, 0.9908] GAIN | 0.9845 [0.9630, 0.9990] NO LOSS |
| WEFF | warm: effects | 1.0000 [0.9850, 1.0169] NO LOSS | 1.0036 [0.9959, 1.0135] NO LOSS |
| WBOX | warm: boxes | 0.9534 [0.9279, 0.9721] GAIN | 0.6390 [0.6252, 0.6565] GAIN |
| BOXCH | box write + `peek()` | 1.0052 [0.9995, 1.0168] INCONCLUSIVE | 1.0002 [0.9934, 1.0060] NO LOSS |
| CPW | signal write, then computed `peek()` | 0.9854 [0.9817, 0.9890] GAIN | 1.0066 [0.9992, 1.0238] INCONCLUSIVE |

- **The run's verdict is BAR OPEN on both Nodes.** The maintainer landed the change with the two rows below open
  (2026-12-27).
- **BOXCH on Node 26, undecided.** Median 1.0052 [0.9995, 1.0168], mean 1.0094 [0.9999, 1.0194], fast quarter 1.0088 [1.0005, 1.0141], slow quarter 1.0073
  [0.9896, 1.0386]. The same row on Node 24 reads 1.0002, NO LOSS.
- **CPW on Node 24, undecided.** Median 1.0066 [0.9992, 1.0238], mean 1.0116 [1.0002, 1.0229], fast quarter 1.0136 [1.0037, 1.0202], slow quarter 1.0108
  [0.9936, 1.0347]. By the run's 1 % rule this row is a LOSS. A 2 % limit for this one row, set by the maintainer before
  the strict run but after a screen had read it at 1.0106, leaves it open. The same row on Node 26 reads 0.9854, GAIN.
- **The other rows, Node 26.8.2.** GAIN: BOXOB (under 3 %), SIGOB (under 3 %), KL1, CLEANUP. NO LOSS: SETCH, CPK, UPD,
  PROP, SETEQ, BOXEQ, CREATE, CD1.
- **The other rows, Node 24.15.0.** GAIN: SIGOB (under 3 %), CPK, CREATE, KL1. NO LOSS: SETCH, BOXOB, UPD, PROP, SETEQ,
  BOXEQ, CD1, CLEANUP.
- **The row names.** SETCH signal write + `peek()`; BOXOB / SIGOB a box / signal write that runs one effect; CPK computed
  `peek()` with nothing changed; UPD signal `update(fn)` with no reader; PROP a write that re-runs one computed and one
  effect; SETEQ / BOXEQ a signal / box write of the same value; CREATE and CD1 effects with one dependency created and
  disposed; KL1 the disposal alone of such effects; CLEANUP an owner's re-run that disposes and re-creates children with
  cleanups.

### Changed -- release: version, notes and the nightly branch

- **The shipped engine.** `Signal.js` is 87834874 (sha256/8; full
  87834874fe6be2cf166c5abf424a103fa24f8099300cbd6d669cf297786060c5), the file landed with the creation change; its version line
  already said v1.6.3. The release commit does not touch it, so no engine pin moves.
- **Nightly branch (the rule of the 2026-12-19 ruling).** The three schedule-keyed checkouts of `soak-nightly.yml` now use
  `ref: ${{ github.event_name == 'schedule' && '1.6.4-dev' || '' }}`; `test/47` `NIGHTLY_BRANCH` '1.6.4-dev', `NIGHTLY_CEIL`
  [1, 6, 4] and one more version row. Push triggers: soak-nightly.yml [1.6.3-dev, 1.6.4-dev]; ci.yml [main, 1.6.3-dev, 1.6.4-dev].

### Tests and pins

- **New.** `test/150` (31 tests, leaf dispose rows against 3c4f590e), `test/151` (19 tests, landing rows, including a
  queue stranded by a flush `CycleError`), `test/152` (30 tests, the `reset()` fix above) and `test/153` (89 tests: 62 rows
  that show where one disposal operation ends, so where the 500000 limit starts a new count, and 27 must-fail controls; no
  engine change).
- **`test/150` A6 (leaf create + dispose cycles).** The allocation row pins the steady-state net: the median per-window
  delta of windows 3 to 10 must satisfy |new - 1.6.2| <= 0.05 B/op (369.824 B/op on both builds in the probe in test/150's lane order; net -0.004 B/op with the lanes swapped). The slope
  net is printed as REPORTED only: it read -0.119 B/op, which is JIT tier-up (Maglev / TurboFan compiles of the lane's
  closures landing inside single windows), not an allocation difference (LEDGER #169).
  On Node 24 only, the steady net read -0.184 B/op. That was unused space at the end of new-space pages, not allocation:
  the same build in both lanes shows the same step. The child now runs with `--no-turbo-allocation-folding`, and the bound
  is unchanged. REPORTED with the flag: net 0.0000 on Node 22.23.4, 24.15.0, 24.22.1 and 26.8.2. A new must-fail control
  (the engine planted with a nominal 0.125 B/op) must read above 0.05; it read 0.130, 0.122, 0.122 and 0.138.
- **`test/151` [A13].** A `stats()` per-kind row after top-level disposals of an unobserved signal, a computed and an
  effect, equal to 3c4f590e. It catches a wrong kind counter on the leaf path, which only the fuzz caught before (LEDGER
  #170). A second row in the block pins the teardown descent of an owner dispose, which does not reach the leaf path.
- **Re-pinned** to 2e533b81: `test/45`, `54`, `88`, `110`, `118`, `128`, `139`, `141`, `147`, `148`, `fixtures/dispose/kit.mjs`,
  `fixtures/b228`, `bench/soak/_mustfail.mjs`, `bench/soak/parity.json`, the soak calibration (untimed import recut, no
  count moved), `test/89`, `test/100`. `harness/visit-anchors.mjs` counts the two inline link frees (EDITS 15 -> 17), so
  the visit-anatomy golden equals 3c4f590e.
- **Re-pinned again** to 7e0b1378 (the `reset()` fix, LEDGER #171): `test/45`, `139`, `141`, `bench/soak/parity.json`,
  the soak calibration (untimed import recut, no count moved), `test/89`, `test/100`.

### Documentation

Corrected against the engine; none of these changes behaviour.

- **README.** An effect's write to its own dependency is absorbed, and a write inside a computed is not refused. The
  README said both end in `CycleError`. Effects that keep re-triggering each other still do. The README now names one open defect:
  after a write inside a computed, an effect that reads that computed without being subscribed to it can cause a false `CycleError`.
- **README, llms.txt.** A run that registers two or more `onCleanup` functions allocates one array for them. The zero-allocation
  text did not say so.
- **llms.txt.** `createScope` adopts a `computedBox`; only plain signals and `signalBox`es are not adopted.
- **Signal.d.ts (comments only).** `stats().signals` and `stats().computeds` count live nodes, not nodes ever created.
- Smaller corrections: the mark stack (a chain through the nodes since 1.3.0), the cost of a clean read, ES2021 syntax, the
  generation counter of a leaf (one write of +2 since 1.6.3), the conformance table, the VersionMatrix commands,
  and what starts a new count of the 500000-node limit (activity in another registry can).

## [1.6.2] -- 2026-12-20

1.6.2 redesigns how a node is disposed and adds nine small fixes. No export, type or signature changes. A disposal now
always finishes, a node is dead from the moment its disposal starts, and a disposal that never settles stops with an
error instead of hanging. Some changes can break working code: read "Check in your own code" first.

The engine is `Signal.js` 9e0e6d9b (the redesign alone is 4f6a61f2, commit b093e92; the nine fixes are commit 0d3222f),
shipped with the new version line as 3c4f590e. 9e0e6d9b and 4f6a61f2 are measured against the released 1.6.1 (`Signal.js`
636fa1c9). `Watch.js` is unchanged.

### Check in your own code

- **`onCleanup(x)` throws a `TypeError` when `x` is not a function** (nine small fixes, LEDGER #50). The message is
  `[lite-signal] onCleanup: fn must be a function`, thrown at the call, for every non-function, `undefined` and `null`
  included, also with no owner. Before, it was accepted and failed at the next re-run, or was ignored silently. Code like
  `onCleanup(maybeFn)` must check first.
- **A node is dead in its own cleanup (LEDGER #157, #132).** From the moment its disposal starts, in its own cleanup, in
  its children's cleanups and in the listeners that fire in that disposal, its handle and `peek()` give `undefined`,
  `set()` does nothing, `nodeId()` is `undefined` and `hasObservers()` is `false` (1.6.1: they still gave the values).
  Copy a value the cleanup needs into a variable in the body. During a disposal, reading a computed in its own cleanup
  gives `undefined` and no longer runs its body again; a scheduler thunk handed out earlier cannot run it either (1.6.1:
  one extra run each). Another computed that depends on the one being disposed, read in that cleanup, keeps its last
  value until another of its sources changes; if it re-runs in that cleanup, it reads `undefined` from the disposed one.
- **A disposal throws all its errors, once, at the end, and a node whose cleanup threw is gone (LEDGER #56 is
  replaced).** `dispose()`, a handle, a scope's disposer, `reset()` and an owner's re-run disposing its children run to
  their end whatever cleanups and listeners throw (one exception: a stack overflow in the disposal itself, below). One
  error is thrown as it is; several come as ONE `AggregateError`, message `dispose: cleanups or listeners threw`
  (`reset: cleanups threw` for `reset()`), with `errors` in throw order. The handle works once and has nothing left to
  finish; a second call is a no-op. Code that disposed a node again after a throw does not need to. When an owner's
  re-run disposes a child whose cleanup throws, the child is gone (1.6.1: it stayed live) and the owner's body is
  skipped; the next dependency change re-runs the owner.
- **In a disposal, all `onCleanup` functions of a node run, also after one threw.** An effect's or computed's re-run
  still skips the node's later own cleanups after one threw, as before.
- **A new limit.** A disposal that never settles (a cleanup or listener that keeps creating nodes which are disposed in
  it) stops after about 500000 new nodes (exactly 500000 plus the length of the node pool when the operation starts)
  with an `Error` whose message is `CycleError: dispose did not settle (a cleanup or listener keeps adding children to
  the node)`. The message has no "dependencies or" any more. Nothing of the disposed tree stays live (1.6.1: the node
  stayed live). From that point on, nodes created during the operation are freed without running their cleanups; nodes
  that existed before keep theirs; another 500000 new nodes later the new ones also go without op 2, op 4 and
  `onDisconnect`. The count is per operation, and all disposals inside one `batch()` or one flush count together (two
  that each create and dispose 300000 effects throw there, and are fine one after the other outside): 400000 effects
  created and disposed in one cleanup are fine, 600000 throw; existing size does not count, and a disposal that created
  at most 1000 nodes itself is exempt. The 100000-step bound per walk of 1.6.1 is gone.
- **Effect order.** In rare cases effects run in another order than before, when a cleanup of a disposed child writes a
  signal: an effect no longer runs early through a leftover queue entry.

### Changed -- engine

- **Disposal walk (LEDGER #157, #143).** The walk is a loop: a chain of 19000 nested owners was disposed without error
  at the default stack (node v26.8.2, darwin arm64, untimed; a measurement, not a law). The chain limits of 1.6.1 (2966,
  4792, 7791) are history. `gen` of a node moves twice per disposal (start and end), so a stale handle could fit a
  reused slot again after k * 2^31 disposals of that slot, not 2^32.
- **Late children (LEDGER #156).** An effect or computed created with `runWithOwner(owner, ...)` while `owner` is being
  disposed (from a cleanup, an `onDisconnect` or an op-4 listener) is disposed with it (1.6.1: it outlived the owner and
  made every `reset()` throw "no progress", unless it was created while a child was being disposed). `getOwner()`
  directly inside a cleanup is still `undefined`: take the owner in the body. An effect a cleanup creates plainly or in
  a `createScope` is a root, as before: `reset()` removes it. An `onCleanup` added to a dying node after its own
  cleanups started is dropped silently, as before.
- **Stack overflow inside the walk.** The exception to "a disposal finishes": the walk stops and the node waits. The
  next top-level `dispose()` in that registry, `dispose()` of the same handle, or `reset()` finishes it; until then
  `snapshot()` refuses. An overflow before the walk starts throws the `RangeError` and disposes nothing: call
  `dispose(handle)`, calling an effect handle itself a second time can do nothing. An `AggregateError` that contains a
  stack overflow has it as `cause` (the one `reset()` throws does not). A user cleanup whose own call overflows counts
  as having run.
- **Two exceptions to "one flat list" of errors.** A cleanup that itself calls `dispose()` on another node whose
  cleanups throw several errors adds that `AggregateError` as one entry. When a cleanup's write makes an effect throw in
  the flush that ends the disposal, only the flush error comes out and the cleanup errors are lost (LEDGER #64, open).
  One more, unchanged (LEDGER #46): on one edge the `onDisconnect` error replaces the op-4 listener's error; the node
  is gone all the same.
- **`createScope`.** A cleanup that throws while the scope is disposed (after `fn` threw, after a frozen disposer, after
  a `dispose()` inside `fn`) still replaces `fn`'s own error or value, but the scope is gone and its other cleanups ran
  (1.6.1: the owner stayed live).
- **`reset()`.** Every disposal finishes, so op 2 fires once per node, never twice (1.6.1: could repeat; past the limit
  above new nodes can go without it) and all cleanups of a node run. A cleanup that keeps creating new roots still ends
  with the `AggregateError` "cleanups kept creating nodes" and the survivors live. One that keeps adding children ends
  with the CycleError above, nothing live. A `reset()` inside a cleanup of `dispose()` throws "graph not settled
  (dispose or reset in progress)" as before. Inside a child's cleanup during a re-run started by a top-level read,
  `reset()` works: it disposes everything still live, the re-running node included, but nodes already being disposed
  finish after it returned (their remaining cleanups run then, and `stats()` still counts them at that moment).
- **Introspection while disposing.** `observeObservers(x)` while `x` is being disposed returns a no-op `off()`; after the
  disposal it throws as before. `forEachOwned()` of an owner being disposed lists nothing. `snapshot()` reasons are
  unchanged.
- **Listeners that throw.** An op-2 or op-4 listener that throws in a disposal no longer cuts it: all edges are
  unlinked, the node is gone, the errors are collected.
- **Removed text.** `CycleError: owned cleanups kept throwing before the body ran` and its capped retry no longer exist:
  all owned children of a never-run node are disposed in one go. A cleanup attached with `runWithOwner` before the
  node's first run behaves as before otherwise (own cleanups after the throwing one are dropped, the body runs once,
  `cleanups threw before the body could run`).
- **`forEachObserver`, `forEachSource`, `forEachOwned` (LEDGER #80 L-37 / L-38).** They walk the list as it was when the
  call started: a node disposed since is skipped, one linked since is not visited, a value is read at the visit. One
  array per call (1.6.1: a callback that subscribed made the walk endless).
- **`onGraphMutation` op 1 (LEDGER #80 L-24).** It is the last step of a node's creation (an effect: before its first
  run); `stats()` and `describe()` already count / show the node. A listener that disposes it gets a dead handle, and an
  effect's body never runs. "Observe only" stays the rule. A listener that throws on op 1 leaves the node alive (an
  effect that never ran), as before; `reset()` removes it and `stats()` is right (1.6.1: the effects gauge went to -1).
- **Op 5 (LEDGER #49).** A listener that disposes the effect about to run: its body is skipped, `set()` returns, other
  effects run (1.6.1: `TypeError` out of `set()`).
- **Wrong receiver (LEDGER #94).** `computedBox.get.call(signalBox)` and `peek` throw `TypeError` `[lite-signal] get /
  peek: receiver is not a computed` and write nothing. Not for every wrong receiver: `computedBox.get.call(effect)` with
  nothing pending returns `undefined`. `signalBox.set.call(computedBox)` still overwrites the computed (left as it is: a
  check costs 21 bytes in `boxSet`).
- **`snapshot()` (LEDGER #53).** It refuses with `(flush/batch/track in progress)` inside a body that disposed its own
  node.
- **`onDisconnect` errors in a disposal.** The errors of several `onDisconnect` listeners on one source are single
  entries of the flat list: `[c, d1, d2]` (1.6.1: only `c`, the disposal stopped there); two of them alone also come as
  `dispose: cleanups or listeners threw`. A plain disconnect (a re-run drops a source) is unchanged: one error as it is,
  several as `AggregateError` `observeObservers: onDisconnect callbacks threw`.

### Fixed -- engine

- **A disposal that never settled hung or leaked (LEDGER #143, #56).** In 1.6.1 a cleanup that kept adding children, a
  `reset()` over such a node, an owner that never ran, or a child cleanup that wrote its owner's source could run
  without end or run out of memory; they end with the CycleError now (the "grow" cases of 1.6.1's KNOWN list as well).
- **Late children outlived their owner (LEDGER #156).** See "Late children" above.
- **`watch()` / `when()` (LEDGER #155).** A `stop()` that threw once has disposed its effect (1.6.1: stayed live).
- **Op-2 listener and slot reuse (LEDGER #80 L-6).** An effect created in an op-2 listener of the disposed node is alive
  (1.6.1: it was dead).
- **`equals` that disposes its own signal (LEDGER #80 L-21 / L-22).** The write is dropped; the node that took the slot
  keeps its value.
- **A computed stuck on "Circular dependency" (LEDGER #154).** A stack overflow while a computed records a cleanup's
  error no longer leaves it stuck: the read throws the `RangeError` and after the next write it computes again. The
  cleanup's own error is lost in that case.
- **A never-run computed whose first run collected cleanup errors AND a stack overflow.** The `AggregateError` has the
  overflow as `cause`, is thrown once, and the next read runs the body again. Ordinary errors stay cached.

### Known limits

- **K-1.** A program that creates a NEW REGISTRY inside every cleanup and disposes two branches in it has no end (1.6.1
  ended it with a stack overflow). Memory stays flat.
- **K-2.** When such a recursion also runs through a flush, a stack overflow can cut the user's cleanup before its own
  `dispose()` call; then `maxFlushPasses` bounds it, not the limit above.
- **K-3.** With several registries the disposal ends after up to some million cleanups, not about 500000.
- **Errors lost (LEDGER #64, open).** See the second exception above.

### Speed

REPORTED, one strict run of 32 interleaved rounds, 2026-12-20, Apple M4 Pro, node v26.8.2 (host quiet, load1 0.99), 9e0e6d9b
against the released 1.6.1 636fa1c9. A measurement on one machine, not a guarantee. Ratio = new / 1.6.1, below 1 is faster;
in brackets the 95 % interval over the 11 rows of one comparison.

| What | Ratio | Meaning |
|---|---|---|
| `dispose()` of a deep effect tree (41 nested effects) | 0.842 [0.823, 0.868] | 16 % faster |
| nested owner re-runs (4 x 3 x 3) | 0.951 [0.944, 0.959] | 5 % faster |
| flat owner re-runs (16 x 3, 1 x 200, 16 x 4 with `onCleanup`) | 0.992 / 1.011 / 1.004 | no change; a slowdown of 3 % or more is excluded |
| signal write, changed / equal value | 1.021 / 1.029 | 2 to 3 % slower, under 0.2 ns per write |
| `signalBox` write, changed / equal value | 1.019 / 1.025 | 2 to 3 % slower, under 0.2 ns per write |
| signal -> computed -> effect | 1.021 [1.012, 1.034] | 2 % slower, under 1 ns per write |
| creating and disposing an effect | 1.114 [1.099, 1.136] | **11 % slower, about 4.4 ns per effect**: the only median above 3 % |

- **Where the creation cost comes from.** The redesign alone is +9.2 % (3.5 ns), the nine small fixes +2.5 % (1.1 ns).
  The run times creation and disposal together, so it does not say which half got slower.
- **Against the build before the 1.6.1 dispose fixes (cb17aa7c).** Creating and disposing an effect +19.4 % (7.0 ns);
  nested owner re-runs +0.6 % (no change); 16 x 3 owner re-runs +3.7 %; 16 x 4 with `onCleanup` +4.8 %.
- **Not isolated.** Creation apart from disposal; the cost of each fix; why writes that change a value got 2 % slower
  (the text of `read.set` is the same in the redesign build).
- **Not measured.** Real applications (these rows do little besides the operation named), computed creation, reads,
  batches, memory, other CPUs, Linux, other Node versions, browsers.
- **Sizes (REPORTED, untimed, v26.8.2).** `flushEffects` 440 -> 448 B (cap 460); `read.set` 267 -> 304 B,
  `rerunCleanupComputed` 207 -> 215 B, `onCleanup` 91 -> 92 B (limit 100).

### Changed -- release: version banner, pins and the nightly branch

- **The shipped engine.** The shipped 1.6.2 `Signal.js` is 9e0e6d9b (sha256/8) with only line 2 changed
  (` * @zakkster/lite-signal v1.6.1` -> `v1.6.2`, same byte length 262348 B). New sha256/8 3c4f590e
  (full 3c4f590e2aa59aa378571d7aaa6f2d2f4b6221c97a6bc28ab1ea278b24056b64). The line is a comment outside every function
  body. The figures in this entry were taken on the builds they name, not on 3c4f590e.
- **Re-pinned to 3c4f590e.** `bench/soak/parity.json`, `bench/soak/calibration/soak-calibration.json` (untimed
  `--import-throughput` recut: deterministic counts unchanged, throughput carried over), `test/45` `ROWS_BASE8` + 23 kernel
  shas, `test/89` frozen-tree + thunkgen sha, `test/100` A0 kernel comment.
- **Nightly branch (the rule of the 2026-12-19 ruling).** The three schedule-keyed checkouts of `soak-nightly.yml` now use
  `ref: ${{ github.event_name == 'schedule' && '1.6.3-dev' || '' }}`; `test/47` `NIGHTLY_BRANCH` '1.6.3-dev', `NIGHTLY_CEIL`
  [1, 6, 3]. Push triggers: soak-nightly.yml [1.6.2-dev, 1.6.3-dev]; ci.yml [main, 1.6.2-dev, 1.6.3-dev].

### Tests and pins

- **New and rewritten.** `test/148` (129 tests: rules, errors, injected throws at 8 sites, stack overflow sweeps),
  `test/149` (112 tests), `test/147` rewritten for the new limit (172 tests). 59 of the 133 prepared rows of the redesign
  fail on 636fa1c9; 88 of the 112 rows of `test/149` fail on 4f6a61f2, and each fix taken out alone fails only its own
  rows. Of 129 mutants of the teardown code `test/147` and `test/148` kill 120; older tests kill 4 of the other 9 and 5
  are equivalent. Of 52 mutants of the small fixes 46 are killed; the other 6 change nothing visible. In `test/125` 34
  recorded rows move from KNOWN to FIXED.
- **Soak.** The REGISTRY lane now wants exactly one op 2 per node and no id twice, with a control that breaks the rule.
  `npm run soak:teeth:long` on private copies of 0d3222f: 21 of 21 controls OK, 0 MISS. Soak smoke: breaches only in the
  ERROR and BOX lanes (the open DIV-F22), as on 1.6.1.
- **Pins moved** to the new engine: the text anchors and sha pins of the touched tests, `parity.json` and
  `soak-calibration.json` (untimed recut; no count, threshold or throughput differs).
- **Gate on 0d3222f** (node v26.8.2): `npm test` 5654 tests, 0 fail, 16 skipped; `npm run test:gc` 5727 tests, 0 fail, 3
  skipped.
- **Error text in `test/147` and `test/148`.** A disposal that recurses until the stack overflows can throw an
  `AggregateError` nested hundreds to thousands of levels deep, and the test helper that prints it could overflow too.
  This failed one row of `test/147` once, in a later gate. The helper now stops after 100 levels, with a test of its own.
  The engine did not change. Gate with that fix (02d72c5, node v26.8.2): `npm test` 5655 tests, 0 fail, 16 skipped;
  `npm run test:gc` 5728 tests, 0 fail, 3 skipped.

## [1.6.1] -- 2026-12-19

A patch release: engine fixes, no new API. `Watch.js` and the signatures in `Signal.d.ts` are unchanged; of the published
`files[]` only `Signal.js`, the JSDoc in `Signal.d.ts`, `README.md`, `llms.txt` and this file change. The fixes: an owner
effect runs before its queued nested effects (LEDGER #93); writes made while a node is being disposed no longer re-run that
node (#132); a clean write no longer throws an earlier flush's error (#133); an effect created while a node is being
disposed keeps its subscriptions (#80 L-7); `dispose()` throws instead of hanging (#143). Some programs see effects run in
a different order: the two "### Changed -- engine" entries on effect order list the cases.

- **Cost (REPORTED, one run, 2026-12-19, node v26.8.2, Apple M4 Pro).** An effect that disposes and re-creates child
  effects on every re-run is slower with the disposal fixes: +1.5 % to +5.6 % on four benchmark rows that do almost nothing
  else, about 0.5 to 2.3 ns per child (40 interleaved rounds; `Signal.js` 28c9a628 against cb17aa7c, the build before those
  fixes). Not measured: real applications, other machines, other node versions, and 1.6.1 against 1.6.0 directly.

### Changed -- release: version banner, pins and the nightly branch

- **The shipped engine.** The shipped 1.6.1 `Signal.js` is 28c9a628 (sha256/8) with only line 2 changed
  (` * @zakkster/lite-signal v1.6.0` -> `v1.6.1`, same byte length 241481 B). New sha256/8 636fa1c9
  (full 636fa1c9b9cf6cb31d60e07414e3d0e65c077b407b0b5c20f3db98f9db6cfc11). The line is a comment outside every function
  body. The figures in the entries below were taken on the builds they name, not on 636fa1c9.
- **Re-pinned to 636fa1c9.** `bench/soak/parity.json`, `bench/soak/calibration/soak-calibration.json` (untimed
  `--import-throughput` recut: deterministic counts unchanged, throughput carried over), `test/45` `ROWS_BASE8` + 22 kernel
  shas, `test/89` frozen-tree + thunkgen sha, `test/100` A0 kernel comment.
- **Nightly branch (maintainer ruling 2026-12-19).** The three schedule-keyed checkouts of `soak-nightly.yml` now use
  `ref: ${{ github.event_name == 'schedule' && '1.6.2-dev' || '' }}`; `test/47` `NIGHTLY_BRANCH` '1.6.2-dev', `NIGHTLY_CEIL`
  [1, 6, 2]. Push triggers: soak-nightly.yml [1.6.1-dev, 1.6.2-dev]; ci.yml [main, 1.6.1-dev, 1.6.2-dev].

### Fixed -- engine: `dispose()` throws instead of hanging (F-LATE-2, LEDGER #143)

- **The problem.** A callback that runs during a disposal and both writes a source of the node and reads the node again
  gave the node new dependencies or children as fast as `dispose()` removed them; a child's cleanup that kept adding
  children to its owner did the same. `dispose()` never returned. In 1.6.0; 1.5.2 has neither loop.
- **The fix.** The two walks of a disposal (a node's dependencies, its owned children) count their steps. Past 100000
  plus the length of the pool at the start of the walk they throw `CycleError: dispose did not settle (...)`. The node
  stays live, as after a cleanup that throws (LEDGER #56): once the callback has stopped, dispose it again, with
  `dispose(handle)` for an effect or a `createScope` (the handle itself works only once). That does not reach an owned
  child whose own disposal threw: dispose it by its own handle, or call `reset()`.
- **What can break.** A program whose callback gives a node more than about 100000 new dependencies or children while
  that node is being disposed, or that catches more than about 100 of these errors inside one disposal, now throws.
- **KNOWN.** With `onCapacityExceeded: "grow"` and a cleanup that adds two or more children every time, `reset()`, an
  owner that never ran, and bodies or cleanups that make the engine start the disposal again can still run out of
  memory, as in 1.6.0 (list: README, dispose). `test/147` pins eight such cases.
- **Gate (DETERMINISTIC).** `test/147-f-late-2-walk-guard.test.mjs`, 234 tests.
- **Numbers (REPORTED, this cycle, untimed, node v26.8.2, darwin arm64).** `Signal.js` 226df6be -> 28c9a628.
  `disposeNode` 727 -> 788 B, `disposeOwned` 191 -> 260 B, new cold helper `throwWalkCycle` 29 B; the hot bodies are
  unchanged. Deepest owner chain `dispose()` tears down, 1.6.0 -> now: 3118 -> 2966 levels cold, 4792 on both after 30
  disposals, 6927 -> 7791 after 2000. Full suite on 5ab2656: 5432 tests, 5416 pass, 0 fail, 16 skipped. Nothing was
  timed: this entry makes no speed claim.

### Fixed -- engine: an effect created while a node is being disposed keeps its subscriptions (LEDGER #80 L-7)

- **The problem.** While a node was being disposed, an `onDisconnect` callback (or a graph-mutation listener) that
  disposed the same node again and then created an effect got an effect that ran once and never again, with no error. A
  computed created and read there kept its first value. Also in 1.6.0. On 1.5.2 the same program also damages the pool:
  `activeLinks` can read -1, and `dispose()` or a later write can throw a `TypeError`.
- **The fix.** The disposal stops walking a node's sources once the node is gone.
- **Not covered.** The same program from a listener of the "node disposed" event (op 2), LEDGER #80 L-6.
- **Gate (DETERMINISTIC).** `test/146-l7-slot-reuse.test.mjs`, 108 tests.
- **Numbers (REPORTED, this cycle, untimed).** `Signal.js` 704723dc -> 226df6be, `disposeNode` 714 -> 727 B, no other
  body changed.

### Fixed -- engine: a clean write no longer throws an earlier flush's error, or `null` (F-ERR-1, LEDGER #133)

- **The problem.** After a stack overflow inside a flush, a later clean `set()` could throw `null`, or the errors of the
  flush that had overflowed. Present in 1.6.0.
- **The fix.** `flushEffects` zeroes its error count before any step that can overflow. Which error is thrown, its
  identity and the order of an `AggregateError` do not change.
- **Limits (not covered).** If the overflow lands between two queued effects, the ones behind it stay queued, no later
  change schedules them, and `snapshot()` refuses, until `registry.reset()` (LEDGER #153). If collecting the errors
  itself overflows, the write throws the `RangeError` and that flush's errors are lost; they can stay reachable until
  later errors overwrite them or `destroy()`.
- **Gate (DETERMINISTIC).** `test/145-f-err-1-overflow.test.mjs`, 25 tests, with the old engine as must-fail control.
- **Numbers (REPORTED, this cycle, untimed).** `Signal.js` 04a4fde3 -> 704723dc, `flushEffects` 443 -> 440 B (cap 460),
  no other body changed.

### Docs -- KNOWN limits of disposal (LEDGER #56, #154-#156)

- **Orphan child (LEDGER #156, 1.6.0 too, ruled KNOWN for 1.6.1).** An effect or computed that a node's own
  `onCleanup` creates with `runWithOwner` on that same node while the node is being disposed outlives the node, and
  every later `reset()` throws `no progress` until the child is disposed by its own handle.
- **`watch()` / `when()` (LEDGER #155, 1.6.0 too).** One whose `stop()` threw once stays live until `reset()` or
  `destroy()`.
- **Stack limit (LEDGER #154; 1.6.0 has the same line).** A computed whose cleanup throws near the stack limit can
  report `Circular dependency` from then on.
- **Where.** `README.md` (Effect, dispose, reset / destroy, error bullets), `llms.txt` (dispose, reset(), throwing
  cleanup), `Signal.d.ts` (`dispose`, `reset`), `LEDGER.md` (#151-#157 new; #56, #64, #78, #80, #132, #133, #143,
  #144 amended).

### Fixed -- engine: writes made during a top-level disposal no longer re-run the node it disposes (F-LATE-1, LEDGER #132 / #143)

- **The problems.** (1) A cleanup, or an `onDisconnect` listener, that wrote a dependency of the node being disposed
  re-ran that node's body inside its own disposal (LEDGER #132, also in 1.5.2), and a child the late body created
  outlived the node (row L1 on cb17aa7c: `body 1 kids 1 live 2`). After such an orphan, `reset()` threw `reset: no
  progress` (row L3). (2) A 1.5.2 -> 1.6.0 regression (first bad commit fc1f826, the pop-from-front dep walk): an
  `onDisconnect` listener of one dep that writes another dep of the node being disposed looped without bound, each
  unlink re-running the body, which re-linked the dep. The probe (`hang/dispose`) stops the loop at 50 body runs: on
  cb17aa7c `body 50 onDisconnect 51 live 3` (the 50 is the probe's cap, not the loop's limit); on 1.5.2 (f8dd50f8)
  `body 1 onDisconnect 1`, no loop; on 1.6.0 (29ce87f7) it loops.
- **The rule.** A disposal that starts outside `batch()` and outside a running flush runs as a batch: a `dispose()`
  call, an effect handle or a `createScope` disposer, `effect()`'s first-run-throw dispose, or an owner's re-run
  disposing the children it created. Writes made by cleanups and by `observeObservers` / `onGraphMutation` listeners
  during it only queue; the effects they reach run once, after the disposed nodes are gone (before `dispose()`
  returns; for an owner's re-run, before its body runs again). The `batch()` revert applies: a cleanup that writes and
  sets back wakes nothing. A disposed node's body is not run again by those writes and no child outlives it. Inside
  `batch()` or a running flush the writes queue for it, as before; the owner's own `onCleanup` on a re-run is not part
  of the rule: outside `batch()` and outside a running flush its writes still flush at once. Mechanism:
  `disposeGuarded` and `disposeOwned` bracket a top-level disposal like a batch and close it with one flush, run by a
  cold helper (`flushShielded`) with no current observer or owner.
- **KNOWN (not fixed).** A scheduler thunk handed out before the disposal and run during it by a cleanup or listener
  still runs a stale node's body; a child it creates outlives the node, and a later `reset()` can throw `no progress`
  (rows TH, THB, D2, D6, D7). A stale disposing computed read from a cleanup or listener still runs its body (row PL1);
  a read while it is not stale returns the cached value (PL2). A callback that does either again and again no longer
  hangs: `dispose()` throws (the entry on LEDGER #143 above). A cleanup that throws still leaves its effect live (LEDGER
  #56, unchanged).
- **Gate (DETERMINISTIC).** `test/144-f-late-1-dispose.test.mjs`: 181 tests and 21 named mutants; on cb17aa7c 97 pass
  and 84 fail. Re-pinned from runs on 04a4fde3: `test/58` P7, `test/125` EXP.nest and CTLR1RC, `test/140` / `141`
  (variable census), `test/89`, `test/45` (22 kernel shas), `parity.json`, `soak-calibration.json`.
- **Numbers (REPORTED, this cycle, untimed, node v26.8.2).** `Signal.js` cb17aa7c -> 04a4fde3.
  `disposeOwned` 99 -> 191 B, `disposeGuarded` 49 -> 149 B, new cold helper `flushShielded` 116 B;
  the hot bodies are unchanged (cap 460 untouched).
  Maglev no longer inlines `disposeOwned` at `runCleanup`; TurboFan still inlines it into `executeEffect`. Full suite on
  cf08824: 5065 tests, 5049 pass, 0 fail, 16 skipped. Nothing was timed: this entry makes no speed claim.
- **Docs.** `README.md` (Effect, dispose, Batch, counters table, snapshot, D-ERR bullet, FAQ), `llms.txt`
  (dispose, Batch, counters, D-ERR, snapshot reasons), `Signal.d.ts`
  (`dispose`, `effect`, `onCleanup`, `batch`, `snapshot` JSDoc),
  `LEDGER.md` (#132 fixed; #143-#150; amendments to #34, #56, #64, #68, #70, #80).

### Changed -- engine: when effects run around a disposal, and two refusal messages (F-LATE-1, LEDGER #132)

- **Flush timing.** An effect reached by a write from a cleanup during a top-level disposal now runs after the cleanup
  ends, not at the write. Row TM (`test/144`): `E2,cleanup-after-write,dispose-returned` ->
  `cleanup-after-write,E2,dispose-returned`. Row Q3-O1: `cl,O1,cl-end,returned` -> `cl,cl-end,O1,returned`. The revert
  rule of `batch()` applies: row Q3-O2, `O1,O0,returned` -> `returned`.
- **Owner re-run order.** On a re-run outside `batch()` and outside a running flush (for example a scheduler thunk the
  caller runs) the children are disposed and the closing flush runs before the owner's body runs again. A re-run caused
  by a plain `set()` is inside a flush: the effects those cleanups reach run after the body, as before.
  Probe CHILD-CL (REPORTED, `.handoff/docs-flate/probes/`, not gated): `cl,E1,cl-end,body` -> `cl,cl-end,E1,body`.
  The owner's own `onCleanup` is unchanged (probe OWN-CL, both builds: `cl,E1,cl-end,body`). `test/125` nest/write rows:
  `E2:1` moved from before `X:disposed` to after `Y:created`.
- **Left-over queue.** Effects left queued by an aborted flush run once in the next top-level dispose's closing
  flush (`test/58` P7); before, on the next write.
- **Errors.** An error thrown by the closing flush replaces one in flight, as `batch()` does (LEDGER #64); row
  BT (`got Y`) is unchanged, row OWN-BT (new): a cleanup throws X, the flush's effect throws Y, the disposal surfaces Y.
  An effect's error raised by a cleanup's write no longer aborts that cleanup and the disposal: BT2 live nodes
  3 -> 2, Q4-E3 `err o  live 3` -> `err o after-set live 2`.
- **Snapshot reasons.** `snapshot()` from a cleanup of a dispose that runs inside `batch()` or a flush now says
  `(dispose in progress)` (rows SNAPB, SNAPF; before `(flush/batch/track in progress)`). The same for a cleanup run
  by `reset()` (probe SNAP-RESET, REPORTED, no gate row). The message of a top-level dispose did not change (`test/76`
  D-B2 rows as pinned). A cleanup of an owner's re-run cascade still says `(flush/batch/track in progress)`.
- **Retention (LEDGER #68).** A write made by such a cleanup now counts as a write in a batch: the value the signal
  held stays reachable until its next batched write or disposal (probes RET-dispose, RET-cascade: retained, base
  collected; REPORTED, no gate row).
- **Counter.** `batchEpoch` now also bumps once per top-level disposal and per top-level owner re-run that has
  children, so it reaches the int32 boxing band of LEDGER #34 sooner; the README counters row is updated.

### Fixed -- soak: rss gate floors each lane's band by the run (LEDGER #92; dev-only, not shipped)

- **The rule.** The per-lane rss drift gate now limits a lane at `max(band, Q) x 1.75 + 16` MB, where band is the median
  of the lane's first 5 post-warm-up `rss.p95MB` values (unchanged) and Q is the nearest-rank 25th percentile of the
  first 5 post-warm-up values of every lane that ran (`RSS_FLOOR_PCT` 25, new in `bench/soak/config.mjs` and in the
  stream header's gates block). The late window, `RSS_RATIO` 1.75, `RSS_SLACK_MB` 16 and `INCONCLUSIVE` below `GATE_N`
  post-warm-up cycles are unchanged; a missing, NaN, negative or infinite floor fails closed; a skipped lane has no
  gates and does not enter Q. Q is computed once per run, in `main.mjs` summarize and in `SoakReport.mjs` checkSummary;
  summary `perLane.<lane>.drift.rss` gains `floor`. Commit 36ea241.
- **Why.** The gate judged each lane on the rss of the whole process. The CAPACITY lane reads the level the previous
  lane left, and that level has two values; 4 of 19 nightly burn-ins (seeds 156, 163, 164, 166) failed CAPACITY on the
  cycle order alone.
- **Old streams.** `SoakReport` refuses a stream recorded before this change (its header gates block lacks
  `RSS_FLOOR_PCT`). No workflow replays an old stream.
- **New tests.** `test/143-soak-rss-floor.test.mjs` (17 tests; fixture `test/fixtures/soak-rss-floor`: the five ubuntu
  burn-in streams cut down to the gate's inputs). On those streams the old rule reproduces every recorded verdict
  (70 lanes); the new rule fails none; over 2000 seeded reorderings of the cycles per stream, the new rule fails 0 on
  all five, the old rule 336..989 on the four red ones. Rows added to `test/41`, `test/42`, `test/45`, `test/49`.
- **New must-fail controls.** `L-T-rss-floor` / `L-P-rss-floor` (long battery; base tree; lanes HOOK, LIFECYCLE, OWNER,
  REGISTRY, CAPACITY; 11 cycles): a 256 MiB `WebAssembly.Memory` ballast held in every lane but CAPACITY (a `main.mjs`
  soakPatch) makes the floor engage; the T twin also leaks 96 MiB per lane-cycle from cycle 6 and must FAIL CAPACITY,
  the P twin must PASS. Both MISS unless the summary shows the floor set the limit (`expect.extra.rssFloor`); on the
  pre-fix harness both MISS. `teeth` gate:rss = L-T-rss, L-T-rss-floor.
- **Gates (REPORTED, untimed, one run, darwin arm64, node v26.8.2).** On 265c998 + this set: the 29 touched test files
  0 fail; `parity` OK; `soak:teeth` 85 OK / 0 MISS; `soak:teeth:long` 21 OK / 0 MISS; `soak:smoke` only the 2 known
  DIV-F22 lines. Full suite: 4884 tests, 4868 pass, 0 fail, 16 skipped.
- **Measured (REPORTED, one run each, PRELIMINARY host).** T twin CAPACITY: band 522.25, floor 778.875, limit 1379.031,
  late 3138.031 (2.28 x the limit); P twin CAPACITY: band 529.5, floor 778.141, limit 1377.747, late 536.125; 55 / 55
  boundaries clean (tracker 0 / weakAlive 0).
- **LATER (ruled, not done).** An engagement-margin rule (floor - band >= 128 MB), after the first nightly
  `teeth:long` shows the ubuntu gap; engagement on ubuntu is proven only by that run.

### Fixed -- engine: a nested effect no longer runs before its queued owner (F-GL-1, LEDGER #93)

- **The problem.** A nested effect could run before the queued effect that was about to dispose it:
  `batch(() => { user.set(null); on.set(false); })` ran the inner effect first, and it threw on `null`.
- **The rule.** Within one flush an effect never runs while an effect that owns it (directly, or through owned
  computeds) is queued to re-run; the owner runs first, and an effect its re-run disposes does not run. Mechanism:
  before a flush entry runs an owned effect, its queued effect owners (queued, not running, no scheduler) run
  outermost first, each at most once (`runQueuedOwners`, a cold helper; one added line in `flushEffects`).
- **Limits (not covered).** Owners with a scheduler; a child with a deferred scheduler whose thunk the caller runs
  while its owner is queued; a write made after the child already ran; a child owned by a computed that no queued
  effect owns; `createRoot` / `createScope` children (no owner); a child whose cleanup throws (LEDGER #56): the owner's
  run fails (its body is skipped, its error is the cleanup's) and the child stays live and runs with the new state.
- **Gate (DETERMINISTIC).** `test/142-f-gl-1-order.test.mjs`, 48 tests: 32 order rows (19 owner-first rows, B1 of
  LEDGER #142 among them; the B2 sanity row; 11 REPORT pins of the boundaries; E3 KNOWN), mutant-killing rows, a
  must-fail control, a both-throw row, a zero-GC walk row and two retention rows.
- **Numbers (REPORTED, this cycle, untimed).** `Signal.js` 1ba7a831 -> cb17aa7c; `flushEffects` 415 -> 443 B (cap 460),
  new cold helper `runQueuedOwners` 254 B. Full suite after the commit (265c998): 4862 tests, 4846 pass, 0 fail,
  16 skipped. Nothing was timed: this entry makes no speed claim.
- **Docs.** `README.md` (Effect), `llms.txt` (Effect, maxFlushPasses), `Signal.d.ts` (`effect` JSDoc,
  both declarations).

### Changed -- engine: effect run order and flush error order (F-GL-1, LEDGER #93 / #111 (4))

- **Run order.** No order between unrelated effects is promised beyond the owner rule, and an owner can now run before
  an unrelated effect queued ahead of it. Row U1 (`test/142`): after the `|`, before `i2, z1, O, i2`; now
  `O, i2, z1` (1ba7a831 -> cb17aa7c).
- **Error order.** An owner that throws while run early records its own flush error (one error, where it ran) and the
  child's entry continues. A flush's errors follow the order the effects ran: row E4, 1ba7a831 `AGG[I;Z;O]` ->
  cb17aa7c `AGG[O;Z]`. One error is still rethrown as-is; two or more become an `AggregateError` ("Effects threw during
  flush"). The rows of `test/119` (queue-order aggregate) have no owner effect and are unchanged.

### Changed -- engine source form: FLAG_* literals and registry var (r1; no API change)

- **The transform.** `Signal.js` (sha256/8 29ce87f7 -> 1ba7a831; commit 6caf507, c2 445d484 below): the 99 `FLAG_*` code
  tokens (97 inside `createRegistry`, 2 module-scope `FLAG_HAS_ERROR` uses) are written `<decimal> /* FLAG_X */`; the 12
  `const FLAG_*` declarations stay as the one table; the 40 top-level `let` bindings of `createRegistry` and
  `let defaultRegistry` (41 in all) are `var`. 124 changed lines (the 41 `var` lines and the lines that carry the 99
  tokens); inner `let` and every `const` untouched.
  `Watch.js` and `Signal.d.ts` unchanged; no API change.
- **Proof of the transform.** The reverse transform of 1ba7a831 is byte-identical to the 1.6.0 engine (29ce87f7); 4 of 4
  mutants of that check are killed.
- **What the `var` form changes (R-8).** A read before initialisation of these 41 bindings yields `undefined` instead of
  throwing, and a duplicate declaration no longer fails to parse. Run rows: no "before initialization" line in 40 files of
  the torture, soak smoke and soak teeth lanes on both builds, and none in the full-suite gate logs of both commits; the
  static scan of the landed file has 0 hits. The landed half of the entry-order row (both entry orders on 1ba7a831) has no
  log in the hand-backs, so it is not claimed here.
- **New tests.** `test/139` (flag table: values, census, order digest), `test/140` (the 41 `var` pins), `test/141`
  (re-anchored text of the eleven anchor files) and the helper `test/fixtures/r1/lex.mjs`: 56 tests in the three files.
- **Pins re-cut (c1), by name.** `parity.json`, `soak-calibration.json`, `test/45`, `65`, `89`, `100`, `118`, `122`. Commit
  c2 (445d484) re-cuts `test/128` (26 tests) and adds `test/fixtures/Signal-1ba7a831.js`.
- **Gates.** Full suite on both commits: 4806 tests, 4790 pass, 0 fail, 16 skipped. `parity`, `torture`, `test:torture`,
  `soak:smoke`, `soak:teeth` and `soak:teeth:long`: 0 differing verdict lines between 29ce87f7 and 1ba7a831.
- **Measured side effects (REPORTED): LEDGER #124.**

### Docs -- Andrii position: 1.6.0 measured upstream (2026-12-16)

- **Position.** Upstream's table of Andrii Volynets' js-reactivity-benchmark (sourceCommit 1d08229, rendered
  2026-12-08, semantics v5, node v24.15.0 linux/x64, 24 machine shards, 3 machine rounds, 35 shared core scenarios)
  puts lite-signal 1.6.0 8th of 29 at 1.74 (range 1.74-1.78, overlapping 7th, s-js 1.74). `README.md` (badge,
  headline section, the 1.5.0 pointer) and `llms.txt` state it; the 1.6.0 projection they carried is removed.
- **Not a speedup.** 1.5.2 was 8th of 29 at 1.91 under semantics v4. Upstream states that v4 and v5 scores must not be
  compared.
- **Per group.** Publication 1.19, push 1.36, baseline 1.38, update 1.59, creation 4.68 (1.00 = the best library on
  every test of the group). lite-signal has 0 lowest medians and 0 decisive wins; reflex-quant has 27 of 51 and 12.
- Tier REPORTED: upstream's measurements, not gates. Docs only.

### Changed -- dev tooling: four reference engines as exact devDependencies (adapters PREP; dev-only, not shipped)

- **The dependencies.** `package.json` `devDependencies` gains `"alien-signals": "3.2.1"`, `"reflex-quant": "1.4.0"`,
  `"signal-polyfill": "0.2.3"` and `"vue-reactivity-3.6": "npm:@vue/reactivity@3.6.0-rc.18"` (exact, no range; Vue
  under an alias). Maintainer rulings 2026-12-08 (Q-AI-4, Q-AI-2, Q-AI-5). There is still no `dependencies` block and
  `files[]` is unchanged.
- **The lock.** `package-lock.json` gains five entries, all `dev: true`: the four above and `@vue/shared` 3.6.0-rc.18
  (the one dependency of `@vue/reactivity`). Apart from the root `devDependencies` list, no existing entry changed.
- **Harness note.** The `harness/` paragraph of `README.md` and the `harness/run.mjs` header now name `alien-signals`
  as that devDependency, and drop the `LITE_V120_PATH` hint: no code reads that name.

### Changed -- dev tooling: @zakkster/lite-utils 1.4.3 as an exact devDependency (LU-ADOPT; dev-only, not shipped)

- **The dependency.** `package.json` `devDependencies` has `"@zakkster/lite-utils": "1.4.3"` (exact, no range); there is
  no `dependencies` block. Maintainer ruling 2026-11-28 "devDependency + pin" (re-confirms D-LU-2).
- **Vendored scripts removed.** `bench/bytecode-budget.sh` and `bench/inlining-budget-diff.sh` are gone. The npm
  scripts keep their names: `bytecode-budget` = `bash node_modules/@zakkster/lite-utils/bytecode-budget.sh`,
  `inline-budget-diff` = `bash node_modules/@zakkster/lite-utils/inlining-budget-diff.sh`.
- **New `test/138-lite-utils-pin.test.mjs`** (12 rows, none with a skip option): the full sha256 + byte length of both
  installed scripts (sha256/8 `deeee04c`, 123574 B; `085e4f6b`, 145610 B), the exact devDependency literal with no
  runtime / peer / optional entry, the installed package version, the `package-lock.json` entry (version, resolved
  URL, integrity, `dev: true`) and the two npm script literals. Every pin row has a must-fail twin on the same
  predicate.
- **Tests 94 / 106 / 118.** `test/118` runs the installed `bytecode-budget.sh` and gains one identity row (sha256/8
  of the file it runs): 32 rows. `test/94` is 3 rows (identity, the script's own 113-check `--self-test` through one
  judge, a canned-result must-fail row for that judge). `test/106` is 7 rows (identity, the 69-check `--self-test`,
  the judge must-fail row, and the four real report / gate rows, unchanged). The source-anchored script mutants (12
  in test/94; 8 self-test + 2 real-gate in test/106), their two unmodified-copy baseline rows, test/106's runAsync
  cap row and its old sha pin are removed. At its 1.4.3 commit 2592dfd lite-utils' own suite carries 19 of the 20
  self-test mutant names as live must-fail rows and documents the 20th (`no-exit-trap`) as retired, naming its
  `test/final-trap.test.mjs` as the gate of that trap; test/138 holds the pin. The two real-gate mutant rows of
  test/106 have no upstream twin: two of the four kept real rows pin the same boundaries directly on the pinned
  bytes (WITHIN at the measured length and OVER one below it; NO-VERDICT on a node-version mismatch).
- **Parity before the swap** (one run, 2026-12-07, node v26.8.2, macOS arm64, untimed): with the old scripts vs the
  exact 1.4.3 files, test/118 (31 / 31) and test/128 (26 / 26) gave identical row lists; 18 direct report / gate
  runs gave the same exit codes, verdicts and bytecode lengths, the only output difference being two header lines
  (the stripped-env list and the added `--no-flush-bytecode` V8 flag). Not run locally on node 22 / 24 or Linux.
- **Node floor.** `@zakkster/lite-utils` 1.4.3 declares `engines.node >= 22`; lite-signal's own `engines` (`>= 18`) is
  unchanged. Node 22 is therefore the declared floor of the two npm scripts and of the rows of tests 94 / 106 / 118
  that run these scripts (a declared floor: nothing in this change was run on node 18 / 20).

## [1.6.0] -- 2026-11-25

One engine simplification (LEDGER #30, "observer-fold") plus dev-only work: the gate gaps
closed after the link-SoA fork (LEDGER #27) passed the gates while costing +10-39% on four
shapes, a gate-1 conformance runner, and the `bench/soak/` randomized soak harness. The engine also carries the error-semantics fix FIX-T ("### Fixed -- engine: error semantics" below: a dependency pre-walk no longer throws a cached error, leaving an error is a change, a dep cycle throws CycleError). `Watch.js`
changes `watch()`'s fire order and `stop()` ("### Fixed -- `watch()`" below) and `when()`'s cancel
handle ("### Fixed -- `when()`" below; `Signal.d.ts` gains doc comments only); `Signal.js` changes the tracking-flag fold described below (no
API, no behavior change), the F29 version-counter fix ("### Fixed" below), the F21 flushEffects fix ("### Fixed -- engine: stale effect-queue entries skip a node that is no longer QUEUED" below), the sync-scheduler creation-throw fix ("### Fixed -- engine: a synchronous scheduler's creation-time throw disposes the effect" below) and also carries the A1 cursor-safety repair (F15, round
4-1, commit fc1f826; "### Fixed -- engine: broadcast fan-out (b215; shape A + shape G)" below). The Signal.js rungs after that:
`observeObservers` registrations are independent (A5a), `onGraphMutation` unsubscribe works in any order (A5b),
user callbacks run with `this === undefined` (#48) and a stale signal handle's `update(fn)` returns without calling `fn` (#51); see their "### Fixed" entries below. Nothing else in the
published `files[]` changes except `README.md`, `llms.txt`, the 1.6.0 `reset()` / true-shutdown `destroy()` (C-RESET, below) and the 1.6.0 `snapshot()` / `restore()` API plus the FLAG_BOX change to box nodes' `onGraphMutation` op 1 / op 2 flags (now 160 / 129; "### Added -- `snapshot()` / `restore()` and FLAG_BOX (bit 7)" below; `Signal.js` and `Signal.d.ts`).
The "### Fixed -- engine" entries below also cover L-1 (stack-overflow recovery), ARG-E1, ARG-E2, UCE-H (forged cleanup-error wrapper, int32 far floor), AUD-F G1 / G2 (Fable 5.2 F1-F5: the 460 B inline cap, the stuck frame, a throwing flush entry) F-b224-1 (a node disposed while running releases its slot at its own exit; the second "### Fixed -- engine" entry below) and XA1 (the cursor-repair log bound, D-b240-1 / -5; the first "### Fixed -- engine" entry below), the broadcast fan-out fix (b215; shape A + shape G; the third "### Fixed -- engine" entry below) and its T5 residual ("### Known residual -- broadcast-fanout vs 1.5.2 (T5, STATISTICAL; LEDGER #83 / #87)" below); names and pointers only, each entry states its own change. It also covers `createScope` ("### Added -- `createScope`" below).

### Changed -- release: version banner and pins (b260)

- **The shipped engine.** The shipped 1.6.0 `Signal.js` is the measured engine a7202c9b (sha256/8) with only line 2 changed
  (` * @zakkster/lite-signal v1.5.2` -> `v1.6.0`, same byte length 232869 B). New sha256/8 29ce87f7
  (full 29ce87f7743ae6304b4cfb0abc940d4dfcc7c9d713d3ec405c5dc91271be0533). Maintainer ruling D-b259-1 (2026-11-24): ship `Signal.js`
  with "v1.6.0" (new sha).
- **Measurements.** No measurement ran on 29ce87f7. The figures this release attributes to its engine (bench/results-1.6.0, T5
  b246, test/128 26 / 26, verify b259) were taken on a7202c9b; figures from earlier builds (T5 b234 / b237 on 29731ff9, bytecode
  costs on 84068786 / ca84b0a) keep their named build. The banner line is a comment outside every function body; test/118 and test/128 pass unchanged on 29ce87f7.
- **Re-pinned to 29ce87f7 (b260).** `bench/soak/parity.json`, `bench/soak/calibration/soak-calibration.json` (untimed
  `--import-throughput` recut: deterministic counts unchanged, throughput carried over), test/45 `ROWS_BASE8` + 22 kernel shas,
  test/89 frozen-tree + thunkgen sha, test/100 A0 kernel copies.
- **Nightly retarget (D-b259-2 / -3, D-b260-1 / -2).** `soak-nightly.yml`'s three schedule-keyed checkouts now use
  `ref: ${{ github.event_name == 'schedule' && '1.6.1-dev' || '' }}`; test/47 `NIGHTLY_BRANCH` '1.6.1-dev', `NIGHTLY_CEIL` [1, 6, 1].
  Push triggers: soak-nightly.yml [1.6.0-dev, 1.6.1-dev]; ci.yml [main, 1.6.0-dev, 1.6.1-dev]. Main receives the whole `.github/`
  folder by a fast-forward to the release commit (maintainer step). The schedule has not run yet.

### Fixed -- docs: microscope heap figures withdrawn

- **What the old column measured.** The microscope's `heapMed` and `heapP95` columns (`bench/benchmark.mjs`) read heapUsed (heapUsed + arrayBuffers in the current harness) after a forced GC before each timed run and again at the end of that run, with no closing GC. Once a run allocates more than the young generation, the delta reads young-generation fill, not the run's allocation, so these columns are not an allocation measurement. The DYNAMIC DAG and SELECTIVE DAG payload values also leave the small-integer range, so the allocation those rows show is V8 number boxing in the benchmark body. `retained` (post-run, post-GC heap minus the pre-setup heap, floored at 0) is unchanged and kept.
- **What is withdrawn.** Every published heap figure and every claim built on it, at these sites: the `README.md` Benchmarks table heap figures, its legend and prose; the comparative clause near the top of `README.md`; the 1.5.0 comparison prose in `README.md`; the `llms.txt` Benchmark snapshot; the `bench/README.md` column legend, results section and structure-probe paragraph (the probe, `bench/lib/structure-probe.mjs`, is not wired into the mirror, so that claim is struck); the `bench/torture/README.md` column legend and healthy-row list; and the `HONEST FRAMING` string in `bench/report.mjs`. The `[1.5.0-beta.1]` entry below ("Verified -- fresh 1.5.0-beta bench sweep") is superseded on its microscope heap figures; it is left as released and not quoted here. The [1.1.0] entry's transient-heap figure is superseded by this withdrawal.
- **What 1.6.0 publishes.** Microscope time only. Zero-GC is gated by `npm run test:torture` (lite-leak + lite-gc-profiler) and the node:test GC-count tests, not by the microscope. A corrected gauge is planned after 1.6.0. Docs only; no engine change.

### Docs -- bench: time-only results on the final engine

- **What changed.** The published benchmark numbers are replaced by time-only results measured on this cycle's engine (Signal.js a7202c9b, Apple M4 Pro 12 cores, node v26.8.2, 10 reps, 2026-11-23 / 2026-11-24, quiet host on AC power). Sites: the `README.md` Benchmarks section; its Tier 3 paragraph and test-script line (`npm run bench` is a shared-process smoke run, `bench-reactive` is still available, the mirror runs a port of Andrii's adapter); its 1.5.0 comparison section (the 1.5.0-beta microscope table and note are retired; the clauses "counters ... match Andrii's published suite exactly", "the only zero-GC library in the field", "lite remains the only object-pooled, zero-GC engine in the field" and "wins decisively" are struck); its "What this is not" DEEP CHAIN bullet; its single-pass propagation bullet (the "faster than preact, solid, reatom, mobx, and most others" clause is struck); the `llms.txt` "Benchmark snapshot", its `1000x12` / `1000x5 wide dense` mention and two File-layout lines; `bench/README.md`; and `bench/torture/README.md` (v1.2.x history label). The numbers live in `bench/results-1.6.0/` (`README.md` carries the provenance). Docs only; `bench/` is not shipped (not in `files[]`), no engine change.
- **Rulings.** D-b255-1: the microscope table is time-only, cut from the rep files (no heap column; the one-line heap withdrawal above stays). D-b255-2: the docs state this cycle's measured facts, with a band count beside every count, and no longer say "reflex-quant fastest on most rows"; they say alien-signals has the lowest median on 28 of 47 sweep rows (18 outside the band) and reflex-quant on 16 (10 outside), and reflex-quant has the lowest median on 4 of 6 microscope scenarios (none of those leads over the runner-up is outside the band).
- **Band rule.** spread = (max - min) / median of the 10 per-rep medians; the pair band is the larger of the two engines' spreads; delta = (other - lite) / other, + meaning lite faster; a delta at or under the band is "inside the band", never a win or a loss. Counts of wins name the pair, the protocol and N/47: sweep lite vs alien 3/47 outside the band (7 inside, 37 alien ahead); sweep lite vs reflex-quant 0/47 (5 inside); mirror lite vs alien 3/47 (6 inside), lite vs reflex-quant 3/47 (5 inside). The two 47-row protocols disagree beyond their bands on 24 of 47 rows (`bench/results-1.6.0/cross-protocol.txt`).
- **Three protocols, named in every table.** Microscope: isolated-per-engine, round-robin, 5 engines, HEAD 9ccc286. Mirror: isolated-per-engine shared harness, capture 20261123T221116Z-c3010561, HEAD 9ccc286. Sweep: isolated-per-row, capture 20261124T001531Z-02a0b456, HEAD 0fffc59. Tier REPORTED: measurements, not gates.
- **History labels.** `bench/rb.txt` and `bench/r.txt` (pasted output from commit fc1f826) and `bench/results.txt` (2016 Intel, Node 22, pre-v3) are marked as history; they are not current results.
- **Resolved by D-b257-1.** The `README.md` badge and headline section and the `README.md` 1.5.0 comparison paragraph are resolved (see "### Docs -- Andrii position (b257)" below); the release notes follow D-b257-5. Only the post-1.6.0 benchmark program (D-b248-6) stays pending. Zero-GC is gated by `npm run test:torture` and the `node:test` GC-count rows, not by these tables.

### Docs -- Andrii position (b257)

- **What changed.** `README.md`: the badge and the headline section now state upstream's measured place, and the 1.5.0 history sites carry a "1.5.0-beta, Andrii's host" label and a pointer. `llms.txt`: the two old "Bench position" blocks are labelled history and a current "Andrii js-reactivity-benchmark position" paragraph is added to the Benchmark snapshot. New tracked `bench/andrii/2026-11-24/` (summary, headers, clone-local patch and README; `samples.json` is gitignored). Docs only; `bench/` is not shipped, no engine change.
- **Position.** Upstream's own table of Andrii Volynets' js-reactivity-benchmark (sourceCommit f0d456c, rendered 2026-11-16, node v24.15.0 linux/x64, 24 machine shards, 3 machine rounds, 30 participants, 29 ranked; score = family-balanced geomean of time / per-test best over 34 shared core scenarios) puts lite-signal 1.5.2 8th at 1.91 (range 1.88-1.92). It was 4th of 15 at 1.5.0-beta (Andrii's host, 47 tests, plain geomean of ms). What changed: the field went from 15 to 30 participants, reflex-quant, @vue/reactivity 3.6 RC and anod are new and ahead, Preact Signals is now ahead, and the scorer and hosts changed. Upstream order: reflex-quant 1.03, alien-signals 1.20, reflex 1.25, @reactively 1.63, Preact Signals 1.63, @vue/reactivity 3.6 RC 1.65, anod 1.83, lite-signal 1.91, rescript-signals 1.92.
- **Who is fastest.** reflex-quant has the lowest median on 27 of 51 tests (21 of 34 core) (this repo's count over upstream's samples) and 16 decisive wins (upstream's paired-range rule); lite-signal has 0 and 0.
- **1.6.0.** PROJECTED, cross-host: 1.907 / 1.903 -> 8th, inside 1.5.2's own range 1.88-1.92: no measurable change. The alien-normalised M1 (D-b169-1 Q4a) gives 1.825 / 1.650 (7th / 6th) but misses the known 1.5.2 point by -4.3% / -13.3%; no rank claim rests on it. Local legs (Andrii's harness, clone 12f169b, 7 adapters, Apple M4 Pro, node v26.8.2 / v24.15.0, 2026-11-24, run count 1 per leg, geomean time / alien-signals over 51 rows): 1.6 / 1.5.2 lazy 0.983 / 0.979; eager-1.6 / eager 1.5.2 1.034 / 1.076 (the 1.6.0 eager config is SLOWER). The reset adapter (lazy 0.832 / 0.889, eager 0.890 / 0.823 vs the 1.6.0 destroy adapters) is an adapter choice, never ranked.
- **Struck.** "the only object-pooled, zero-GC engine in the entire field"; the 1.5x Vue ... 0.57x alien table; "top-3 on 25 of 47"; "outright fastest of all 15".
- **Rulings.** D-b257-1: badge and H2 "8th of 29" with the 4th-of-15 history and what changed, no single-cause attribution. D-b257-2: the vs-table becomes an upstream excerpt (ranks 1-11, MobX, SolidJS; rank / score / range; no "x faster"). D-b257-3: projection text above, the cross-host M2 leads. D-b257-4: evidence is doc-only, `bench/andrii/2026-11-24/README.md` (the probe stays out of the repo). D-b257-5: release body written this burst with PENDING tokens. D-b257-6: reset rows stated once, as an adapter choice, never ranked.
- Tier REPORTED: measurements, not gates. Docs only; no engine change.

### Fixed -- bench: andrii-run.mjs build step (D-b256-1 / D-b256-4, LEDGER #91; dev-only, not shipped)

Dev-only: `bench/` is not in `package.json` `files[]`. No engine change.

- **Before.** The wrapper's build step was not fail-closed: the pnpm-on-PATH branch ran `pnpm build` without checking the clone's `scripts.build`, and pnpm could fetch its `packageManager` pin (a download).
- **Now.** The wrapper always checks that the clone's `package.json` `scripts.build` is exactly `"node scripts/build.mjs"`, runs it with the wrapper's own node, records it in `HEADER.txt`, and refuses anything else (exit 1, before the header, the build and any timing). pnpm is never consulted; no download.
- **Post-check.** It re-hashes all three frozen files (`Signal.js`, `Watch.js`, `Signal.d.ts`; the `.d.ts` was missing, D-b256-3 / neon note 2).

### Fixed -- bench: microscope guards (M3-M6, M19; dev-only, not shipped)

Dev-only: `bench/` is not in `package.json` `files[]`. The shipped files touched are `README.md` (Benchmarks: step 3 of the harness list now describes the exact per-run sink check instead of "non-zero", and the sentence about median execution time) and this `CHANGELOG.md`. No engine change.

- **Sink (M3).** `bench/benchmark.mjs` zeroes the sink before every timed run and, after each run, checks every slot the scenario writes exactly against `bench/lib/sink-oracle.mjs` (plain JS, no engine import). The old check (slot 0 non-zero, read once after all runs) passed a no-op `drive()` on BROADCAST / DEEP CHAIN and any stall after warm-up. `sink=[x]` now means every timed run was exact; a mismatch prints `INVALID RUN` and exits 1. solid-js / BROADCAST uses an order-independent residue check (D-b250-2; printed as `check=residue`), weaker by design: a value written 32m source drives too early can pass it. `checkDeadSink` fails closed on NaN and infinities.
- **FW / ITERATIONS (M4, M6).** `resolveRun` parses both strictly. `FW` unset = every engine, protocol `shared-process-smoke`; one known key = `isolated-per-engine`; two or more keys = `shared-process-smoke`; an unknown, empty or duplicate key exits 2 before any `#STAMP` line. `ITERATIONS` (default 20000) must be a plain decimal integer in [257, 2^30-1], else exit 2 (D-b250-1: at 256 or fewer the MUX timed loop rewrites warm-up's values and never re-runs its effect). The stamp's config is the frozen `LITE_CONFIGS` table when lite-signal runs, else `null`.
- **Captures (M5).** `bench/run-all-bench.sh` refuses to overwrite a capture, writes `.partial` until the process exits 0 and `COMPLETE` last. `bench/aggregate.mjs` takes `--dir` and refuses (exit 1) a capture with no `COMPLETE`, a rep with `sink=[ ]` or `INVALID RUN`, missing or duplicate scenario rows, unequal or mismatched rep counts, or disagreeing stamps (a missing / unreadable directory exits 2). Heap percentages are dropped (raw KB stays).
- **Dead code (M19).** `bench/lib/benchmark.mjs`, `bench/lib/vs-andrii.mjs` and the unused lite / alien adapter methods of the three removed shapes in `bench/benchmark.mjs` are deleted.
- Tests: `test/132-microscope-guards.test.mjs`, `test/133-microscope-child.test.mjs` (with `test/133-microscope-hotbody.golden.json`), `test/134-microscope-aggregate.test.mjs`. `bench/README.md` follows the code.

### Tests / Docs -- bench: mirror / sweep guards (G2, M7 M8 M12 M14-M17; dev-only, not shipped)

Dev-only (`bench/`; not in `files[]`). No engine change.

- **Cross-file check (M7, M16).** `bench/lib/rowcheck.mjs`: `report.mjs` and `sweep.mjs` re-check the rep files on disk, because the in-process counter guards compare nothing when each process runs one engine. `edgesTraversed`, `sum` and `checksum` must agree across the engines carrying a row and every counter across one engine's reps; required tokens, non-zero `sum` / `checksum`, one host / node / harness / engine / protocol / config / adapter across all files, `extra.quick` false. `COMPLETE` gains `captureId` (a fresh id per capture; every child stamps it; a mismatch is refused). `lib/collect.mjs` refuses a row missing from a rep file. A passing report carries a `VALIDATED:` line in its header.
- **Schedule (M8).** `sweep.mjs` runs scenario-major with a per-scenario Williams cycle (`lib/schedule.mjs` `buildScenarioMajor`, D-b251-2): each wave runs every scenario once, its engines back to back, so each engine takes each block position floor(reps/n) or ceil(reps/n) times per scenario. Pooled balance and zero cross-block self pairs are pinned for 3 engines x 47 scenarios x 10 reps only, not guaranteed for every (scenarios, reps). `run-all-mirror.sh` keeps the round-robin schedule.
- **Join and refusals (M12, M14, M15, M17).** `vs-andrii.mjs` joins on the first 60 characters of the title (D-b251-1 `MIRROR_ONLY` titles print "mirror-only (no Andrii row)"), exits 1 on a join-key collision, a counter mismatch, zero joined rows, any other unjoined row, a non-finite time or a `MIRROR_ONLY` title present in his log, exits 2 on an unreadable file, and prints `n/a` (not `ok`) for rows with no counters. A bad `DRIFT_TOL` or `REPS` exits 2 before the first fork of `sweep.mjs`; `FW` naming an unknown or unimportable engine exits 2 from `mirror.mjs` with empty stdout (one reason line on stderr).
- **Timed work changed.** The alien adapter now hands the harness `{read, write}` handles as upstream 12f169b does (`mirror.mjs`), and the fan shapes draw from a schedule precomputed outside the timed run (`lib/micro-suites.mjs`; `FAN_VERBATIM=1` restores the previous per-step draw). Both alter the timed work, so held b246 alien / fan times are NOT comparable with new captures. `MOL_D=upstream|fresh` (D-b249-1) selects mol's D derivation.
- Tests: `test/135-g2-schedule.test.mjs`, `test/136-g2-capture-check.test.mjs`, `test/137-g2-mirror-shapes.test.mjs`. `bench/README.md` follows the code.

### Fixed -- bench: sweep sentinel baseline = median of the first combo's reps (D-b254-1; dev-only, not shipped)

Dev-only (`bench/`; not in `files[]`). No engine change; the schedule and the child sequence are byte-identical (no warm-up child).

- **What changed.** The sentinel compared the re-measured first combo with rep 1 of that combo, the sweep's first cold process. The baseline is now the median of the first combo's `REPS` first-pass reps (`sentinelBaseline` in `lib/schedule.mjs`, `lib/stats.mjs` `median`). All `REPS` times must be present, finite and > 0, else "drift unmeasured" (exit 1, no `COMPLETE`, no `sentinel:` line). The line reads `baseline=median(N)=X.XXms  last=Y.YYms  ratio=R.RRRx`.
- **Why (b253 measurements, 9ccc286, Signal.js a7202c9b, quiet host).** Two clean captures were flagged: r1 -5.2% (rep 1 198.20 ms vs reps 2-10 185.74..191.44, re-measure 187.85), r2 +9.9% (rep 1 173.84 vs reps 2-10 187.37..192.71, re-measure 191.08). In r2 the whole first block ran fast (rep 1 vs median: lite -7.6%, alien -8.5%, reflex -6.8%), so one discarded warm-up child would not have fixed it. Replayed against the median: r1 0.997x, r2 1.016x.
- **Cost.** A linear drift D shows as ~D/2 against the median at `REPS` = 10 (0.49 D on the 47-row schedule; 0.62 D at `REPS` = 2, 0.43 D at 3). At `REPS` = 2 the median is the mean of two reps; one outlier is absorbed only from `REPS` >= 3. No sweep timing from this fix has been run yet.
- Tests: `test/135-g2-schedule.test.mjs` (`sentinelBaseline` rows: median incl. [1,2,10], refusals, b253 replays) and `test/136-g2-capture-check.test.mjs` (sweep a+ / a- planted drift still fails; b+ / b- / b3 planted outlier absorbed; c1-c4 fail-closed refusals). On the frozen 6d464bd `sweep.mjs` exactly b+, b-, b3, c1, c2, c3, c4 fail.

### Known residual -- int32 counters on pointer-compressed V8 (LEDGER #34, open)

The zero-GC claims in this file, `README.md` and `llms.txt` carry one known residual. On pointer-compressed V8
(Chrome, Electron; Node is unaffected) an int32 engine counter outside [-2^30, 2^30 - 1] is a heap number, so each
write allocates about 12 B. `globalVersion` (`((globalVersion + 1) | 0) || 1`, `Signal.js` :2638 / :2762, one bump per accepted write; a write that `equals` rejects or that targets a disposed node does not bump, nor does a write inside a batch that sets the value back to its pre-batch value while no reader saw the intermediate value (FIX-R), though the batch's earlier write did bump; restore() sets the counter directly and destroy() sets it to 1) wraps to -2^31 after 2^31 - 1 and stays outside the Smi range until -2^30, so it is outside the range
for half of each 2^32 cycle, from about 2^30 (~1.07e9) global version bumps on. Measured (jsvu d8 15.7.37, arm64, pointer
compression on): 0 scavenges warm, then 114 scavenges per 1e7 writes (about 11.95 B per write), only at `globalVersion`
in [2^30, 2^30 + 1.2e7); the negative half follows by the same mechanism and is unmeasured. The fix (A4-V2) is a
post-1.6.0 unit. Wording: D-b247-4.

### Fixed -- engine: cursor-repair log bounded (D-b240-1 / -5)

- **What users saw (before the fix; frozen build Signal.js 29731ff9; the 2026-11-21 cross audit, `.handoff/b240/MERGE.md` M1 / M2 / M8; LEDGER #84).** The cursor-repair log (`fixLog`) grew without bound inside one long depth-1 flush: `repairCursor` logged entries for the running frame, which can never match a restore, and every later nested `fixCursor` rescanned them. The auditors' reproductions on that build: Opus grow N = 200000 retained about 7.0 MB after `reset()` (7,010,976 B); a quad shape at N = 3000 scanned 4,504,500 entries; after `destroy()` the heap stayed 2131.1 KB above its starting level (NEON; 122 KB on the pre-range build), and `destroy()` also left the last flushed node reachable through `flushCur`.
- **The fix (Signal.js a7202c9b, cold path only).** `repairCursor` and `dropCursors` no longer log an entry that belongs to the running frame (`sLink.target !== currentObserver` / `node !== currentObserver`); `fixCursor` clears the log after a depth-1 restore (`k === 1`) and keeps its full scan; `destroy()` and `reset()` trim `fixLog` back to its 48 preallocated slots; `destroy()` clears `flushCur`. Hot bodies are byte-identical (`executeEffect` 450, `flushEffects` 456, `refreshComputed` 789, `effectTail` 46 bytecode bytes); the bytecode of every other function is identical by instruction (LEDGER #70 census).
- **KNOWN residuals (not fixed here; LEDGER #85).** Legitimate entries inside one long depth >= 2 frame are still scanned in full (the suffix-scan option needs a new invariant and mutants: post-1.6.0). The `flushEffects` pin release ignores `scopePinHead` and an overflow at the `releasePinned` entry still drops buffered flush errors (LEDGER #73 L3, D-b240-5). The filtered `dropCursors` log block is kept as defense in depth; no behavioural difference was found when it is removed (b243 kill attempt; it changes only how many entries the log holds; LEDGER #85 (a)) (LEDGER #85 (a)).
- **Tests.** New `test/127-fixlog-bound.test.mjs` (23 rows), head vs the frozen build `test/fixtures/Signal-29731ff9.js`: grow N = 200000 retained after `reset()` head < 256 KB vs frozen >= 4 MB; quad N = 3000 head 0 `fixCursor` calls vs frozen 4,504,500 scanned entries; the depth-1 truncation shape head <= 8000 scans (the truncation-deleted mutant >= 2,000,000); `flushCur` heap-snapshot ReactiveNode delta head 0 vs frozen +1; `fixLog` stays packed (0 elements transitions at the `fixLog` sites, a HOLEY control >= 1). `test/123` re-pinned (1g whitelist 8 -> 10 lines, new 1i input `p6UncaughtHook` S 1 / E 0 / R 2, 2e anchor on the new `repairCursor` line). 23 / 23 on a7202c9b (of the 19 original rows, on the frozen 29731ff9 build 4 pass -- identity, the two A1 head-vs-frozen fuzz rows, the 1000-cycle pin -- and 15 fail; the 4 b246 rows do not load the engine, so they are build-independent by construction (not run on the frozen build): the 3 refusal rows spawn children that exit before loading the engine, the unit row tests `js-heap.mjs` in-process; see Tests (b246)); `test/123` 30 / 30 on head (frozen 27 / 3, red 1g / 1i / 2e). The A1 fuzz oracle also compares every node's `forEachSource` list per op (0 diffs head vs frozen, seeds 12345 / 777).
- **Tests (inlining gate).** New `test/128-inlining-decisions.test.mjs` (26 rows; 26 / 26 on a7202c9b, `.handoff/b241/xg/mutants/TASK7-head.log`) compares the TurboFan and Maglev inlining-decision multiset of the engine with the vendored frozen build `test/fixtures/Signal-29731ff9.js` on two drivers (the hot118 driver and `test/fixtures/inlining-decisions/effect-driver.mjs`): a lost decision fails, gains and refusal diffs are REPORTED, and the pins and the gate bind on node v26.8.2 only (REPORTED elsewhere). On a7202c9b: 0 lost / 0 gained / 0 refusal diffs in all 4 cells. 1.6.0 ships without 5 decisions vs 24ac539 (TurboFan, hot118 driver: `read` -> `flushEffects`, `rerunCleanupEffect` -> `executeEffect`, `runCleanup` -> `executeEffect`, `runOwnCleanup` -> `executeEffect`; Maglev, effect driver: `effectTail`; LEDGER #73 L4, D-b240-3); recovery is post-1.6.0. Must-fails: against the historical da5ddb86 build (24ac539) the frozen fixture loses exactly those 5, and a padded `executeEffect` (733 B > 460) loses decisions in every cell (the Maglev cells at --max-maglev-inlined-bytecode-size=450); the mutant battery (LOSSDROP, TRYKEYDROP, ENGINEDROP, FLOORDROP, GATESWAP, plus the padded-engine run) is all KILLED (`.handoff/b241/xg/mutants/RESULTS.txt`).

### Fixed -- engine: a node disposed while running releases its slot at its own exit (F-b224-1)

- **What users saw (before the fix; build 645f4b6, Signal.js b5289277).** A node disposed while it was running kept its pool slot pinned until depth 0, and pins accumulated. The research census (N=5000 iterations, b225 cycle log, not this cycle's) on that build: probe P1 under `onCapacityExceeded: 'throw'` threw `CapacityError` at iteration 511 (pool 1024), and under `'grow'` the pool grew to 10240; probes P2e and P7 threw `CapacityError` at 1022 (pool 1024) under `'throw'` and grew the pool to 5120 under `'grow'`. On the coded build (fa1bae4, Signal.js 29731ff9; the census ran on 84068786, which differs from 29731ff9 in comments only) probe P1 completes 5000 iterations with no error and pool 1024 under both policies (0 growths).
- **The release points.** A pinned slot is now released at the node's own exit: the frame exit of `refreshComputed` / `effectTail` (flags 0 = disposed during its run); the exit of each of the four cleanup arms (`firstRunCleanupE` and `firstRunCleanupC` at their normal exit; `rerunCleanupEffect` and `rerunCleanupComputed` at the throw exit and the normal exit); the close of a `runWithOwner` scope on a disposed owner (SG2: released when the LAST SCOPE OWNING THE NODE closes; another owner's open scope does not hold it; a node still owned by an open scope moves to the scope-pin list instead of the free list); and the throw arm of `severStale` (R7a: a walk that disposed the node and then threw skipped the callers' releases). `disposeNode` and `disposeOwned` gen-test the node so a child's or the node's own cleanup that disposes it stops the walk. The depth-0 release (`releasePinned`) stays for pins left when no cleanup arm or scope is open.
- **R0c (`flushCur`).** `disposeNode` nulls `flushCur` at the gen bump, so the running `flushEffects` entry's catch arm no longer clears QUEUED on a slot that was disposed and recycled during that entry. R0c closes only the during-entry routes: LEDGER #66 (b) (a dispose recycled into a QUEUED resident before the entry runs) STAYS KNOWN (`test/119` KNOWN rows pass on fa1bae4 / 29731ff9).
- **R1bNZ closes F-b226-1.** `releasePinned` treated cursor depth 0 as "no frame holds a pinned node", which was false for a running cleanup arm. An arm counter now rises while an arm runs and `releasePinned` refuses while it is nonzero (or a scope is open).
- **P7 fixed.** A scope owner's pin used to accumulate (CapacityError at 1022 on the before build); it is released at scope close per SG2. Probe (coded): a scope on X that closes releases X, while an open outer scope that does not own X does not hold it, and an outer scope that also owns X holds it until that outer close; the before build (b5289277) never released X at a scope close.
- **KNOWN residuals (not fixed here).** R1-caveat: under `'throw'`, a `CapacityError` inside a DISPOSED computed's cleanup arm is swallowed with the cleanup's error (the user's create call still throws to the cleanup). R1-capacity: a create inside a cleanup arm with the pool exactly full can no longer reuse a pinned slot (under `'throw'` it throws `CapacityError`; under `'grow'` it grows a chunk). AUD-F KNOWN (b) and (c) are unchanged (see R0c above and LEDGER #66). LOCALS: slot-recycle holders in user-callback shapes (42 rows enumerated by reading; 25 probed). L-6 (`L6-OP2` signal / effect), L-7 (`onDisconnect` / `rdispose`), L-21 / L-22 (signal / box), L-37 / L-38 (`forEachObserver` / `forEachSource` / `forEachOwned`) are KNOWN and equal on 1.5.2 (the probe matrix marks the defect on 1.5.2 as well as on the before build); the coded build still shows each. L-24 (`computed` / `effect` / `computedBox`) is a regression since 1.5.2 (probe matrix: 1.5.2 ok, before build defect; the coded build still shows it); the by-reading LOCALS.md line that called it 1.5.2-equal is superseded by that probe. The L-34 `rdispose` rows are fixed.
- **D-b226-3 and the overflow reach.** An overflow at one of the new release calls leaves the slot pinned (fail-safe) and may replace the in-flight error (for `unpinScope`, `fn`'s return value) (accepted, D-b226-3; the coded build shows no such `unpinScope` cell). That post-overflow-only behaviour is reachable only through the first-call lazy-compile stack window (a function's FIRST call, once per process), measured on darwin-arm64 node v26.8.2 (`--jitless` sweeps); frame-depth sweeps found 0 cells there where `unpinOwn`, `unpinScope` or `scopeOwned` overflow natively. It is gated by `test/126`'s host-keyed rows (darwin, arm64, node v26.8.2); on every other host it is REPORTED (not measured there; the rows print "# REPORTED" and skip). The off-key evidence is a forced-skip run on the keyed host on fa1bae4 (10 skipped).
- **Cost (node v26.8.2, --print-bytecode via bcdiff, untimed, REPORTED).** Measured on 84068786, whose bytecode equals 29731ff9's (comment-only diff, bcdiff3 changed none); b5289277 -> coded bytes: `flushEffects` 442 -> 456 (under the 460 B inline cap, 4 B headroom), `effectTail` 25 -> 46, `executeEffect` 450 -> 450 (instructions equal), `refreshComputed` 782 -> 789, `disposeNode` 712 -> 771, `releasePinned` 59 -> 109, `runWithOwner` 218 -> 241, `destroy` 715 -> 725, `createRegistry` 2181 -> 2211, `rerunCleanupComputed` 198 -> 246, `rerunCleanupEffect` 177 -> 234, `firstRunCleanupC` 244 -> 277, `firstRunCleanupE` 194 -> 240, `disposeOwned` 95 -> 108, `nodeMiss` 295 -> 301, `severStale` 283 -> 290; new: `unpinOwn` 116 B, `unpinScope` 94 B. `createRegistry`'s context grows from 118 to 123 slots at creation (total context length 120 -> 125; new slots 120..124; slots 2..119 unchanged). Inline-diff: 0 lines outside the expected set; `read` and `flushEffects` inlining SAME. Deopt (REPORTED, a named cross-audit item, not a gate): one TurboFan code object is invalidated in `refreshComputed` on the self-dispose shape (an eager and a lazy bailout of the same code object; coded only, absent before); bailout lines for the self-dispose shape per run 1 -> 4; no "optimization disabled" line in any log. GC engine windows (1e5 cycles, 6 windows): 0.0359-0.04 B/op, 0 scavenges, identical on the before build. Timing: not measured here.
- **Tests (node v26.8.2, this cycle's runs on fa1bae4 / 29731ff9).** `test/124-pinned-slots.test.mjs` 56 tests / 56 pass; `test/125-pinned-residuals.test.mjs` 81 / 81 pass; `test/126-pinned-overflow.test.mjs` 10 / 10 pass on the keyed host. 124 + 125 together are 137 tests, 34 pass and 103 fail on the before build. Mutant battery (head 29731ff9): KILLED 57, SURVIVED 2, INVALID 0 of 59 (controls excluded); the 2 survivors are EQUIVALENT (H8-NORETURN, UO-NOEARLY). `npm test`: 4402 tests, 4387 pass, 0 fail, 15 skipped.
- **Tests (b245).** `test/123-broadcast-fix.test.mjs` 30 -> 32 tests (3b bound + snapshot lane + in-row 29731ff9 must-fail, 3c ssTail, 1p reach row); `test/126-pinned-overflow.test.mjs` 10 -> 18 (OV-D2N: 4 coded + 4 must-fail rows, host-keyed; off the key 18 REPORTED / skipped); `test/124` / `test/125` retitles (A-R7 thr0 "teeth: none", A-ARM-THROW NON-REGRESSION PIN). Mutant battery (head a7202c9b, 12 target files, baseline 516 rows, node v26.8.2, untimed), 61 mutants, controls excluded: KILLED 60 = CODED 54 / CONTROL-only 1 (H4-NOPIN, an open teeth gap) / TEXT-only 3 (H8-NORETURN, MU-NONULLCHK, M-DESTROY-NOFIXLEN, all EQUIVALENT) / crash or hang by D-b231-3 rule 2 = 2; SURVIVED 1 (UO-NOEARLY, EQUIVALENT); INVALID 0. `test/100-soak-os.test.mjs` (CI class 20): the GC rows' child runs --single-threaded and sums the JS heap spaces, with LO / NS / refusal tooth rows, 62 -> 65 tests.
- **Tests (b246).** CI class 21: `test/127-fixlog-bound.test.mjs` trim / grow / d1 heap-delta children run --single-threaded (exit 3 otherwise; three refusal tooth rows), gate on the JS heap space sum new + old + new-LO + LO (`test/fixtures/b127/js-heap.mjs`, unit row), and REPORT code / trusted / heapUsed deltas; bounds unchanged; 19 -> 23 rows.

### Fixed -- engine: broadcast fan-out (b215; shape A + shape G)

- **A1 / F15: the correctness fix 1.6.0 ships (LEDGER #20, "Amended 2026-10 (1.6.0 A1, F15)"; LEDGER #33).** `disposeNode` could free an outgoing link out from under a parked re-tracking cursor (an effect disposing its own not-yet-retracked dep mid-run threw `TypeError: Cannot set properties of null (setting 'headSub')`). The published 1.5.x line carries only the one-line cold-path repair (advance the live cursor), which covers only the LIVE cursor. A frame suspended under a nested frame kept its cursor in a JS local, so a disposal inside any nested frame (a child effect's first run, a nested recompute, untrack + computed) still freed a link a suspended frame pointed at; that remains in published 1.5.x (the soak lanes find F15 against the published 1.5.2, see "### Added -- soak harness tooling (dev-only, not shipped)" below). A1 (commit fc1f826) moved saved cursors onto a registry `cursorStack` and repaired every frame (`repairCursor` / `dropCursors`); the fix below (shape A, adbc5b3) replaced that stack: each frame again keeps its saved cursor in a local (`savedCur`), and `repairCursor` / `dropCursors` repair the suspended frames' cursors through a lazy log, so every frame is still repaired. A1's earlier "pin the slot of a node disposed while running until depth 0" part was later replaced by F-b224-1 (the entry above). LEDGER #33 records the cursor-safety alternatives H1-H3 that were refused.
- **The throughput cost inside the 1.6.0 dev cycle (never published; measured in the bisect research track, STATISTICAL, evidence not shipped; workload: VersionMatrix `broadcast-fanout` = one source -> 900 computeds -> one aggregating effect).** This is NOT the microscope BROADCAST row (1 signal -> 1000 effects, `README.md` Benchmarks), a different workload. On `broadcast-fanout` the 1.6.0 dev candidate (24ac539, Signal.js da5ddb86), with every dev-cycle change up to it and not A1 alone, measured slower than npm 1.5.2. The bisect did not follow one slope: the first slowdown it located is commit fc1f826 (2026-10-12; Signal.js bfd063e5), which BUNDLES the LEDGER #30 observer-fold AND A1 round 4-1, so the slowdown is not attributed to A1 alone; later points (a partial recovery, and the F5 FIX-R correctness fix e61541e) are point estimates that were not decided. No published version had this: npm 1.5.2 (ec36ab8) predates fc1f826.
- **The fix (commit adbc5b3, 2026-11-19; Signal.js b5289277).** Shape A, a lazy cursor-repair log: `repairCursor` appends an entry to `fixLog` for a spliced link only while `cursorDepth > 1` and only if the link is not the running frame's, and `fixCursor` applies the log when a suspended frame's cursor is restored (`fixLen === 0`: the saved cursor is used as is), so the common path writes no memory per frame (Signal.js comment at `fixLog`). Shape G, a pre-walk already-fresh guard: the dependency pre-walk skips dependencies that are already fresh. Shape R was dropped from 1.6.0 (D-b214-3). The log was later bounded in long flushes by the XA1 entry above (LEDGER #84 / #85).
- **Net against 1.5.2.** The release engine is still measured slower than 1.5.2 on this workload; see "### Known residual -- broadcast-fanout vs 1.5.2 (T5, STATISTICAL; LEDGER #83 / #87)" below.
- **Tests.** `test/123-broadcast-fix.test.mjs` (header: "b215 G1 B2a: shape A (lazy cursor-repair log) + shape G (pre-walk already-fresh guard)"): 32 tests, 32 pass on a7202c9b (node v26.8.2; the 30 -> 32 history is under "Tests (b245)" above). LEDGER #20, #33, #83, #87 (#84 / #85 for the log bound).

### Known residual -- broadcast-fanout vs 1.5.2 (T5, STATISTICAL; LEDGER #83 / #87)

- **What was measured.** Tier STATISTICAL, one run per release; a measurement, not a gate verdict of `npm test` and not a law. Harness: the b210 VersionMatrix `broadcast-fanout` A/B (one source -> 900 computeds -> one aggregating effect), A = npm 1.5.2 (ec36ab8 / Signal.js f8dd50f8), K = 32 interleaved rounds (Williams square), exact sign-test CI on the median of the paired per-round ratios (order statistics 10 and 23, coverage 0.97994), must-fail control and an A/A twin. R = 1.6.0 frame time / npm 1.5.2 frame time (B / A); R > 1 means 1.6.0 is slower. Verdicts: CONFIRMED (exit 10) iff R.lo > 1.00 and R.median >= 1.02; CLEAN (exit 0) iff not CONFIRMED and R.hi < 1.05.
- **The release engine (a7202c9b) (the shipped 1.6.0 Signal.js is a7202c9b plus the version banner, sha256/8 29ce87f7), b246, 2026-11-23T01:20:59Z, darwin arm64 Apple M4 Pro, node v26.8.2, quiet-lock --strict QUIET (load1 2.14 at start, baseline 2.21).** R = 1.0310 [1.0076, 1.0414] (CI width 0.0338), verdict CONFIRMED (exit 10), TOL (R vs 1.05) WITHIN. The CLEAN bar was NOT met. Column medians (frame.avg ms): 1.5.2 1.0788, a7202c9b 1.1081. A/A twin 0.9955 [0.9770, 1.0143] (width 0.0373); sabotage control C / B 1.1097 [1.0922, 1.1187]. Provenance caveat: another node process became busy during the rounds (load1 after rounds 1.2910 .. 4.9233), noisy rounds 2 of 32. In plain terms: in this one run the release engine is about 3% slower than 1.5.2 on this workload.
- **Beside it (build 29731ff9, the same harness, never only a CLEAN run).** b234, 2026-11-20T22:13Z: R = 1.0298 [1.0194, 1.0556], CONFIRMED, TOL STRADDLES (A/A width 0.0493). b237, 2026-11-21T00:32Z: R = 1.0197 [1.0009, 1.0480], CLEAN only because the median is below the 1.02 CONFIRMED floor (A/A width 0.0427, TOL WITHIN). A/A widths across b234 / b237 / b246: 0.0373 .. 0.0493.
- **Reading the numbers.** The harness's A/A null spread on this host is the size of the roughly 2% effect it flags, so one run is a measurement, not an attributed regression; a difference between two cross-run ratios is not a measurement of one build against the other (LEDGER #83). Two same-run A/B runs of 29731ff9 against b5289277 (b236) ended NO VERDICT because the A/A interval was wider than 0.05.
- **Ruling.** D-b246-1: accepted without an engine fix; 1.6.0 ships with T5 stated STATISTICAL, one run, CI given, beside the b234 and b237 runs. The instrument-noise rung is post-1.6.0.

### Added -- `createScope` (D-SCOPE-1, D-CS-1..7; commit 6391be5)

- **`createScope(fn)`**, top-level and a registry method: runs `fn(dispose)` once in a detached, untracked, adopting scope and returns `fn`'s value (contract: the `Signal.d.ts` JSDoc; README "createScope (1.6.0)"; `test/120-create-scope.test.mjs`, 56 tests). Added because published `@zakkster/lite-map` 1.4.1 statically imports it (D-SCOPE-1). Evidence (node v26.8.2, untimed unless marked; files under `.handoff/cs/out/`): `bcdiff-T1.json` / `bcdiff-T2.json` (only the module body, `createRegistry` and `severStale` changed; `createScope` (two), its `dispose` closure and `scopeOwner` were added); `inl14-report.txt` VERDICT SAME on the 14 gated functions (TurboFan 31/31, Maglev 43/43 inlining decision lines, byte lengths +0; host PRELIMINARY, load1 5.5, 3 runs per side); `battery.jsonl` baseline 47/47 and 13/13 named mutants killed on `test/120` alone; `litemap-B202.txt` lite-map 1.4.1 `npm run verify` 60/60 against the createScope build.
- **b205 scope-audit fixes (Fable 5.2 scope audit, 2026-11-17; rulings D-SCOPEAUD-1..4, D-b205-0..2; LEDGER #77).** `Signal.js` is da5ddb86 (was 2141cf2f at 217a22e). D-SCOPEAUD-2 (F5), engine: `createScope` fails closed when stamping the disposer throws (a disposer `fn` made non-extensible, or a prototype Proxy set trap that throws): the scope is disposed, its cleanups run, the same error is rethrown and `fn`'s value is not returned. Cost (node v26.8.2, `--print-bytecode`, untimed; `.handoff/cs/b205/u1/bcdiff.txt`): `createScope` 258 -> 285 B; no other function changed. Mutant battery (`.handoff/cs/b205/u1h/battery-r2.txt`, `test/120` alone): STAMPSAFE-NOSTOP, STAMPSAFE-SWALLOW and M-NOPRENULLOBS KILLED; STAMPSAFE-DOUBLESTOP (two variants) is equivalent (stop is one-shot: the second call returns at the disposed flag); the reviewer's mutants NEWTE / PTRONLY / REORDER are killed by row A7.
- **b205 tests.** `test/120` 47 -> 56 tests (rows A1 (x3), A2-A5, A7 and the F2 KNOWN child-process row A6; the F2 sweep classifies every row into five named classes, three clean plus LEAK-PENDING and LEAK-SILENT, D-b205-1). `test/111` 9 -> 10 (F6: the `scope-torture` floor row; revert check `.handoff/cs/b205/u3a/revert.out`).
- **b205 docs (D-SCOPEAUD-1, F1).** README, `Signal.d.ts` and llms.txt now state the exception: if `fn` throws and a cleanup throws during the disposal, the cleanup's error propagates and the scope's owner stays live (KNOWN, `test/120` A5). They also state the F5 fail-closed behaviour above (`test/120` A1 x3, A7; residual A2 KNOWN: a cleanup that throws during that disposal propagates and the owner stays live).
- **b205 types (F3; types only, no runtime change).** `ReactiveHandle` in `Signal.d.ts` now includes `Dispose` and `NodeDescriptor`: all eight introspection APIs that take it accept both at run time (`.handoff/cs/b205/u3a/probe.out`); tsc 7.0.2 strict (REPORTED, `.handoff/cs/b205/u3a/ts/tsc.out`): before 5 x TS2345, after exit 0, the must-fail `describe(42)` still errors.
- **D-DELTA-1: a dead store in `severStale` is deleted** (`if (d !== 0) cursorStack[d] = activeObserverCurrentDep;`: both callers restored the cursor from that slot one statement earlier). `severStale` 282 -> 260 B (node v26.8.2, untimed, `--print-bytecode`; recorded in `.handoff/NEXT.md` b202 EVIDENCE from `.handoff/cs/out/bcdiff-T2.json`).
- **Cross-registry `dispose` wording (D-CS-6, docs only; no engine change).** A foreign signal / computed / box is a no-op; a function handle (an effect handle or a scope disposer from another registry) is invoked and disposes its own node in its own registry (README, llms.txt, `Signal.d.ts`). Probe: `.handoff/cs/b204/u1/probes-out/xreg.txt`.
- **Docs (b203 / b204 delta audit F2-F3).** `whenAsync` docs (README, llms.txt, `Signal.d.ts`) now carry the re-run exception and its outcomes, the same content as the `Watch.js` note. Scope labels moved 1.7.0+ -> 1.6.0 in the torture docs; the `scope-torture` floor is 1.6.0.

### Changed -- b203 re-pins (commit d46b4dd)

- `Watch.js` (e0cf8a8d, was 065f21bd) gains a comment-only `whenAsync` note (wording ruled D-b203-3 after three review rounds found earlier wordings false); `Signal.js` is 2141cf2f (was 4e7decc6 at 6391be5; the pins moved from 4b740bdb; the 4e7decc6 -> 2141cf2f step is a comment-only JSDoc re-wrap of `severStale`). Both are comment / whitespace changes: no function bytecode changed (bcdiff3, per `.handoff/NEXT.md` b203 EVIDENCE). `scope-torture`'s floor moved 1.7.0 -> 1.6.0, so it now runs on this tree (`npm run torture`: 21 passed / 4 skipped / 0 failed, per b203 EVIDENCE).

### Fixed -- engine: stack-overflow recovery (L-1)

- **K1: a re-run cleanup no longer turns a stack overflow into a false `CycleError`.** `executeEffect` and `refreshComputed` used to set `FLAG_COMPUTING` before pushing the cursor and entering the cleanup dispatchers, so a stack overflow at any call entry between the set and the `try` left the node marked as running (wedged; its next run threw `CycleError`). The set is now the last statement before the `try`, and each cleanup half (`rerunCleanupEffect`, `rerunCleanupComputed`, `firstRunCleanupE`, `firstRunCleanupC`) sets it first thing inside a `try` whose catch clears it.
- **K3: a cached stack overflow resets instead of sticking.** A computed whose read cached a stack-overflow `RangeError` ("Maximum call stack size exceeded", with or without the final period; recognised by reading `constructor` and `message`, never `instanceof`) resets on its FIRST serve to never-evaluated (value `undefined`, error bit clear, version 0, evalVersion 0, markEpoch a far floor) and the error is thrown once; the next read re-runs the body, and after a write the top's next read re-runs (a fresh overflow or a value, never the same cached error; test/115 A2). The reader is not marked stale. Inside the node's own refresh (hook, body, cleanups, the finally's disconnect hooks) the error is re-thrown without a reset (fail-closed; the outer serve resets); if that inner throw escapes the refresh uncaught (e.g. a hook's `X()`), the node stays cached and the next read throws the same error once more, then resets (test/115 A7.8). A frame of the node still in its own dependency walk re-runs its body (S-EPOCH). A user getter on the error that disposes the node (and recycles its slot) leaves the error thrown: the node's generation is re-checked before the reset writes. By design the test also matches a user-thrown `new RangeError("Maximum call stack size exceeded")` (test/115 A3), and a cross-realm overflow is not recognised (it stays cached, as before).
- **KNOWN residual (D-b191-3).** A dependency-walk frame whose recorded mark equals the floor (the node's last mark exactly 0x3FFFFFFF writes before the reset) still serves `undefined` (test/115 A10c / A10d / A10e / A10f, pinned KNOWN). After a reset the floor also shortens the `markDownstream` alias horizon from 2^32 - 1 writes (`globalVersion` skips 0, so its period is 2^32 - 1) to 0xC0000001 writes (0xC0000000 when the span crosses 0, or when the floor is the -1 that replaces 0), inside the known 2^31 dormancy band (LEDGER #65).
- **Cost (node v26.8.2, --print-bytecode, untimed; evidence .handoff/l1/evidence/bytecode-6a.txt, bytecode-6b4.txt, bytecode-6b6.txt).** `executeEffect` 454 -> 462 B (+8 B, 16 registers; 6a, 6b4 row 10, 6b6 row 10; 462 B is past V8's 460 B `--max-inlined-bytecode-size`, so `flushEffects` stopped inlining it: Fable 5.2 F1, fixed in AUD-F G1, 437 B, "### Fixed -- engine: ... (AUD-F G1 / G2, Fable 5.2 F1-F5)" below). `refreshComputed` 770 B unchanged (19 registers). `read` (computed), `pullComputed` 79 B and `peekComputed` 82 B byte-identical to ARG-E2 (6b6, vs the B1b4 reference, which 6b4 shows SAME as E2). Cold `throwComputedError` 129 B (ARG-E2) -> 329 B / 8 registers (6b4 row 18; 6b6 row 18, the final build 2043b9f6, shows the same 329 B / 8). 0 B allocated per reset: test/115 A13 gates the engine against the ARG-E2 reference (A/A twin noise, capped below 8 B) at both version bands (gv 0x50000000 and -0x7FFFFF00).
- **Open, not fixed in L-1.** An effect or a catching computed above the overflowing node (no edge carries the write, LEDGER #26); the SpiderMonkey `InternalError` message (inert); K2, K4, K5 (defined in the next bullet) and the warm phase (unmeasured). A forged `UndeliveredCleanupError` that wrote into a recycled slot (LEDGER #65, F-b192-1) is fixed in UCE-H ("### Fixed -- engine: forged cleanup-error wrapper, int32 far floor (UCE-H)" below).
- **K2 / K4 / K5, as L-1 leaves them (definitions; none is fixed in L-1).** K2: an overflow at the call to `severTailFrame` in the `finally` of `executeEffect` / `refreshComputed` (re-runs only; a first run has no tail) leaves `FLAG_COMPUTING` set with a current `evalVersion`, and the throw leaves currentObserver / currentOwner on the dead frame's node, so a later top-level read links into it. The Fable 5.2 engine audit (audit/2026-11-16/fable-5.2_reviewer_FINDINGS.md, finding fable-5.2-2) reproduced it on 2043b9f6 under `--jitless`: 32 of 1348 overflowing cells end with the effect never running again, `isTracking()` true at top level and `reset()` refusing; it is ruled into 1.6.0 (unit AUD-F, maintainer ruling D-AUD52-1) and CLOSED by AUD-F G1 (commit ca84b0a; the section below). K4: an overflow at the entry of `computedRunTail` (a `FLAG_STALE_READ` computed is not re-pulled, so a stale value is served at the same global version) or of `effectTail` (a lost re-queue). K5: an overflow at the entry of `markDownstream` in the write path (`set()` bumps the version, then calls it), so the marks are lost and no dependent is notified.
- **Tests.** `test/115-l1-overflow.test.mjs`: 143 tests (node --test, this cycle's run: 143 pass).

### Fixed -- engine: forged cleanup-error wrapper, int32 far floor (UCE-H)

- **F-b191-1: the far floor no longer boxes.** The three sites that stamp the needs-run far floor for an undelivered cleanup error or a stale read (`rerunCleanupEffect`, `computedRunTail`, the `UndeliveredCleanupError` branch of `throwComputedError`) computed `(globalVersion - 0x3FFFFFFF) | 0`. For `globalVersion < -0x40000001` that subtraction leaves int32 before the `| 0`, and V8 boxed a 16 B HeapNumber per hit. They now call one cold helper, `stampFarFloor(node)`, which uses the int32-only form the L-1 overflow branch already used: it writes `evalVersion` itself, returns nothing, and is never 0 (0 becomes -1). Values: `globalVersion` -0x40000001 -> -0x80000000, -0x40000002 -> 0x7FFFFFFF, 0x3FFFFFFF -> -1 (test/116 A2).
- **F-b192-1: a forged `UndeliveredCleanupError` is harmless.** The wrapper's prototype leaks through `snapshot().nodes[i].value`, so user code can forge one. `throwComputedError` ran user code at the `instanceof` test (a Proxy `getPrototypeOf` trap, an own `Symbol.hasInstance`) and at the `err` read (an accessor, a Proxy `get` trap); if that code disposed the node and recycled its slot, the unwrap then wrote into the new occupant. `err` is now read once into a local, and a moved generation or a slot that no longer holds the wrapper throws the stored value as cached before any write: nothing is written, nothing is marked, no other node is touched. `describeNode` captures `gen` before the unwrap, so a getter that recycles the slot no longer stamps the new occupant's generation under the old id.
- **Cost (node v26.8.2, --print-bytecode, untimed, REPORTED; from the 4494868 commit message).** Cold paths only: `read`, `pullComputed`, `peekComputed`, `refreshComputed`, `executeEffect`, `effectTail`, `flushEffects`, the link functions and `rerunCleanupComputed` are byte-identical to L-1. `computedRunTail` 197 -> 168 B, `rerunCleanupEffect` 208 -> 177 B, `throwComputedError` 329 -> 330 B, `describeNode` 127 -> 130 B (7 registers), new `stampFarFloor` 76 B. The helper is declared just before the `api` object: next to `throwComputedError` it took a context slot that shifted one operand in five hot bodies.
- **Tests.** `test/116-uce-h.test.mjs`: 45 tests (node --expose-gc, this cycle's run: 45 pass; 22 rows red on 2043b9f6). A1 GC per site against the vendored 2043b9f6 reference, A2 floor values with raw-field rows, A3 forged rows for 7 user-code points with a slot-reuse witness and an err-read-once row, A4 retention, A5 honest-path parity.

### Fixed -- engine: a throwing epilogue or flush entry no longer strands a frame or the QUEUED bit (AUD-F G1 / G2, Fable 5.2 F1-F5)

- **F1 (G1, commit ca84b0a): `executeEffect` is back under V8's 460 B inline cap.** L-1's +8 B (462 B) crossed `--max-inlined-bytecode-size` (default 460), so TurboFan no longer inlined `executeEffect` into `flushEffects`. The shared `FLAG_QUEUED_STALE` clear brings it to 441 B and the unwind-first `finally` with the sever out of line (in `severStale`) to 437 B (v26.8.2; v26.3.1 gives the same bytecode for these functions; the 441 / 437 split was not measured on v22 / v24; Fable 5.2 delta finding fable-5.2-delta-4). Untimed `--trace-turbo-inlining` against the frozen 66e2f27 / 5af14f0b build: "Inlining executeEffect into flushEffects (inside try-block)" 0 -> 1, "exceeds bytecode limit" 6 -> 0. `test/118-hot-body-budget` gates 19 hot-path inlinee names at <= 460 B (D-AUD52-3; the 14 of G1 plus five cleanup-path inlinees added in b203: `onCleanup`, `runOwnCleanup`, `runCleanup`, `rerunCleanupEffect`, `rerunCleanupComputed`; Fable 5.2 delta finding fable-5.2-delta-2).
- **F2 / K2 (G1; K2 was open in L-1, fix pending until now): a stack overflow or throw in the frame epilogue strands no context.** The `finally` of `executeEffect` and `refreshComputed` restores observer, owner, cursor depth and cursor first and only then calls the epilogue. `severTailFrame` is replaced by one cold `severStale(node, stale)`, which pushes its own cursor frame, sets `FLAG_COMPUTING` and restores everything in its own `finally`. Under `--jitless` the Fable 5.2 sweep's 32 stuck-frame cells (`isTracking()` true at top level, `reset()` refusing) are 0 on the new engine (`test/117`: STUCK 0, HALF-FREED 0).
- **F5 (G1): an epilogue that throws consumes the stale read.** The throw skipped `effectTail` / `computedRunTail`, so a pending `FLAG_STALE_READ` was lost. An effect now goes through `requeueStaleEffect` (re-queued with `evalVersion` 0; D-b195-2 (a)); a computed has the flag cleared and the far floor stamped (`stampFarFloor`), so its next read re-runs it.
- **F3 / F4 (G2, commit d89e3ee): a throwing flush entry no longer leaves its effect QUEUED forever.** The `flushEffects` catch arm clears `FLAG_QUEUED` after the error-buffer store when `node.evalVersion !== 0` (inline, no call: it holds at the stack limit). A dependency pre-walk, or a scheduler that throws before it calls the run, used to leave the consumed entry's node QUEUED during a flush, so no later change could schedule it; the next change now schedules it again (a body throw already ran after the QUEUED clear). The error contract is unchanged: one error is rethrown as-is, two or more become an `AggregateError` ("Effects threw during flush"); the aggregate tail now `splice`s the buffer instead of slice + null loop (order and release unchanged, LEDGER #64).
- **KNOWN residuals (LEDGER #66; pinned as exact rows in `test/119`).** (a) a scheduled run called outside a flush (a deferred scheduler's thunk) whose pre-walk throws stays stranded (equal to G1); (b) a dispose recycled into a QUEUED resident before the catch arm loses that resident's run until its next change, and `snapshot()` says ok meanwhile (R0c, F-b224-1, closes only the during-entry routes: a slot disposed and recycled during the entry keeps its resident's QUEUED; (b) as written here STAYS KNOWN); (c) a synchronous scheduler that runs the thunk, writes a dependency, then throws loses one run until the next change; (d) a stale-read re-queue whose scheduler throws stays stranded (equal to G1); n2: a deferred scheduler that stores the thunk and then throws gets a second scheduler call in the same pending period (the effect still runs once). The thunk try/catch that would repair (a) was DROPPED after an engine-review DESIGN reject (D-b197-3: a thunk run outside a flush whose stale-read drain ends in "CycleError: flush passes exceeded" cleared QUEUED on a live entry and left the effect stale while `snapshot()` said ok); (a), that case (f) and the thunk generation guard are a later engine unit. L3 (D-b195-4 A, a separate later unit): in `batch(() => { s.set(B); C(); s.set(D) })` with an `equals` that throws for (A, D), the throw leaves `s` at D while the computed that read B stays at its B value (`test/119` L3 rows, signal and `signalBox` forms). Finding 5b (pre-existing, both builds): when the end-of-flush slice / splice itself overflows the stack, the caught errors are rethrown by the NEXT unrelated flush. ORDER (the catch-arm clear before the buffer store) is out of scope (D-b198-2): it is distinguishable only through an indexed accessor on `Array.prototype` or `Object.prototype`.
- **Cost (node v26.8.2, --print-bytecode, untimed, REPORTED; from the ca84b0a and d89e3ee commit messages).** `executeEffect` 462 -> 437 B (v26.8.2 / v26.3.1), 453 -> 428 (v24), 451 -> 426 (v22.23.4). `flushEffects` 440 -> 442 (v26.8.2 / v26.3.1), 431 -> 433 (v24), 424 -> 428 (v22.23.4); the scheduler thunk is 65 / 63 B, unchanged by G2. `refreshComputed` 770 B (unchanged on v26 / v24, +5 B on v22). `read.set` 279 B, `read`, `pullComputed`, `peekComputed` and `effectTail` byte-identical to G1. G2 inlining diff against the frozen ca84b0a: lost 0, gained 0 on 22 driver pairs; a 2000-op golden trace is byte-identical. Timed recut, timed inlining diff and soak are not part of these numbers.
- **K4 and K5 stay open** (LEDGER #65): K4 is now an overflow at the entry of `severStale`, `effectTail`, `computedRunTail` or `requeueStaleEffect`; K5 is unchanged.
- **Soak harness (commit f3a3153, D-b199-2).** The combined re-pin after G1 and G2 gave `P-INTERIM-ERROR-clean` a new frozen control kernel, `bench/soak/controls/preb33g2/` (preb33 plus the one G2 catch-arm line). A control kernel built by `soakPatch` has no `controls.json` identity, so `includeFixed` is false and the fixed divergences stop explaining it (heads read `known=none`, a MISS); a control that must stay explained needs its own frozen directory.
- **Documentation.** README, llms.txt and `Signal.d.ts` state the flush-throw guarantee and its residuals, and (Fable 5.2 F7, D-AUD52-2; KNOWN, no engine change in 1.6.0; LEDGER #68) that a signal written in a `batch()` keeps its pre-batch value reachable until its next batch write or its disposal (a write outside any batch captures nothing itself but does not release a value already held; probed with a `WeakRef`, node v26.8.2). `whenAsync` wording (Fable 5.2 F8, doc only): the promise rejects when the predicate throws on its first evaluation, at registration; later throws surface from the write and the promise stays pending. `Watch.js`'s own comment is unchanged.
- **Tests (node v26.8.2, one file per process, this cycle's run).** `test/117-audf-g1.test.mjs` 45 tests / 45 pass (41 at the G1 commit; G2 added the KNOWN-G2 rows: 0 on the engine, > 0 on the frozen G1 fixture); `test/118-hot-body-budget.test.mjs` 8 / 8; `test/119-audf-queued.test.mjs` 46 / 46 (against the frozen G1 fixture 8 rows are red).

### Fixed -- engine: dead-owner reads, op-4 timing, recycled `runWithOwner` owner (ARG-E1, Argon F3 / F8)

- `isTracking()`, `getOwner()` and `onCleanup(fn)` test the current observer's / owner's flags: once that node is disposed, `isTracking()` is `false`, `getOwner()` is `undefined`, and `onCleanup` drops `fn` (no throw; it never runs).
- `runWithOwner` pushes a real owner on a scope stack for the duration of `fn` (Argon F3, D-b183-3). A node disposed while it is an open scope's owner is pinned, so the slot cannot be recycled under `fn`; as amended by F-b224-1 ("### Fixed -- engine: a node disposed while running releases its slot at its own exit" above), a scope-pinned slot is released when the LAST SCOPE OWNING THE NODE closes (other owners' open scopes do not hold it). Cost: under `onCapacityExceeded: 'throw'`, an exactly-full pool whose only free slot is that pinned owner throws `CapacityError` while a scope owning it is open. A scope with no valid owner (`undefined`, forged, signal, disposed handle) pushes nothing and does not block.
- `onGraphMutation` op 4 fires after the edge is unlinked and its link is back in the pool (Argon F8; the old in-`freeLink` guard C10 is gone): inside the listener the edge is gone (`hasObservers` false for the last edge, `activeLinks` already decremented). If an op-4 listener throws, no link is left half-freed (LEDGER #54), the source's 1->0 `observeObservers` lifecycle is still delivered before the error surfaces, and a throwing `onDisconnect` replaces the listener's error. `Signal.d.ts` and docs updated; no API change.

### Fixed -- engine: pending cleanup error, batch revert across the version wrap, effect() first-run error (ARG-E2, Argon F1 / F4 / F5)

- **F1: a throwing cleanup that wrote a dependency (S1).** The first read of the computed that reaches the pending error throws it once, and counts as a stale read of its reader: a running tracked effect or computed that read it (`c()`, `box.get()`) runs again for the cleanup's write; a non-catching computed reader's caller sees the fresh value; the next read re-runs the body. `computed.peek()` and `box.peek()` are not readers (as `untrack(() => c())`): they deliver and consume the error and mark nothing. Before delivery the error is held in an internal wrapper: node descriptors show the error, a public `snapshot()` shows the wrapper as the node's `value`, and a restore into another copy of the module throws the wrapper on each read until its next dependency change. Amends the S1 text of the FIX-CL-D entry below.
- **F4: batch revert across the int32 wrap.** `revertBlocked` now uses the int32-wrapped distance of a subscriber's `evalVersion` from the capture: it blocks a mid-run subscriber, a re-evaluation after the capture, a stamp 2^29 or more behind it and `evalVersion` 0. A stamp left across the 2^31 dormancy band no longer lets a revert through. KNOWN: a re-evaluation more than 2^32 - 2^29 bumps after the capture, inside one batch, is still missed.
- **F5: `effect()` first-run error.** An effect created without a scheduler, outside any batch and flush, whose first run was made stale by a write in the same run and whose immediate re-run completes and leaves it live, returns the live handle and drops the first error. A re-run that throws throws from `effect()` and disposes the effect. With a scheduler, in a batch or in a flush, the first error throws and disposes as before.
- **Bytecode (node v26.8.2, --print-bytecode; logs shapes/SHAPES.md, b187/c1/bc/table-b836fbbb-vs-df50017f.txt under .handoff/arg/e2/evidence/; the final-build compile of f6ff4cf3 has no b188 gate log, the b187 build differs by one comment).** The read arm alone: read (computed) 200 -> 204 B (+4 B). The trim alone (the post-refresh check reads `birthGen`, no local): 200 -> 192 B (-8 B, -1 register). Both: 196 B, 4 registers. pullComputed 77 -> 79 B; new peekComputed 82 B (4 registers); new cold throwComputedError 129 B (the b187 table; 123 B on the earlier build). refreshComputed 770 B and executeEffect 454 B unchanged. Cold paths only; no hot-path claim beyond these bytes.
- **F12 (docs).** `NodeDescriptor.value` of an effect is `undefined` (the body's return is discarded), not its body return; the `untrack` FAQ no longer says it toggles a global flag.

### Added -- `registry.reset()` and top-level `reset()` (C-RESET)

`reset()` disposes every live node and keeps the registry, its pools and its capacities. It runs inside `batch()`
in rounds of phases effects -> computeds -> signals, each walking the pool from the highest slot down and
disposing every live root (owner null); in a fresh registry that is newest first, consumers before producers.
Each cleanup runs at most once; a throwing cleanup skips the same node's later `onCleanup` callbacks (as
`dispose()`). `onGraphMutation` fires op 2 on every disposal attempt (it can repeat for a node whose cleanup, a
descendant's cleanup or a listener threw) and op 4 per dependency link; `onDisconnect` fires on a source's
last-subscriber loss. One cleanup error is rethrown as itself; two or more become an `AggregateError` with
message `reset: cleanups threw`, in throw order. Past `maxFlushPasses` counted rounds (only rounds that create
nodes or make no progress count) it always throws an `AggregateError` (`[lite-signal] reset: cleanups kept
creating nodes (...)` or `[lite-signal] reset: no progress (...)`); survivors stay live and every collected
error is carried, an error of `batch()`'s closing flush last. `stats()`: the live gauges fall to 0,
`totalAllocations` and `poolGrowths` are kept, `totalDisposals` grows by the nodes disposed; node ids continue.
Old handles read `undefined` and their `set` is a no-op. It allocates nothing unless a cleanup or listener
throws or the bound is hit. While a flush, dispose / reset, batch, computed / effect body or `onGraphMutation`
listener is in flight it throws `[lite-signal] reset: graph not settled (<reason>)` before touching any state.
`Signal.d.ts` gains `Registry.reset()` and `export function reset()`. `snapshot()` called from a `reset()`
cleanup throws its `(flush/batch/track in progress)` refusal (`reset()` runs inside `batch()`).

### Changed -- `destroy()` is a true shutdown (C-RESET; LEDGER #52 closed)

`destroy()` now invalidates every node and link at once (generation bump), releases BOTH pools, rebases the
capacities to the constructor values (`pooledLinks` then reads the full link capacity), zeroes the other live
gauges and the three cumulative counters (`totalAllocations`, `totalDisposals`, `poolGrowths`), resets the
global clock (`globalVersion`, `batchEpoch`) to 1 (`nodeSeq` is not rewound), and clears
the `onGraphMutation` stack (a held unsubscribe becomes a no-op). It runs no cleanups and fires no op 2. The
registry stays usable: the next node or link regrows the pools lazily from the constructor config. While a
flush, dispose / reset, batch, computed / effect body or `onGraphMutation` listener is in flight it now throws
`[lite-signal] destroy: graph not settled (<reason>)` before touching any state (was: undefined behaviour; the
LEDGER #52 crash class, a `TypeError` from `destroy()` inside a body, is closed by the guard).

### Fixed -- the stale "use a fresh registry afterwards" `destroy()` typing doc

`Signal.d.ts` said outstanding read / set closures "silently misbehave; use a fresh registry afterwards".
Every old read / set / dispose closure is a safe no-op after `destroy()`; the doc, and the README / llms.txt
lines that said `destroy()` was "safe to call mid-flight" or that counters were "reset only by destroy()" (now
"zeroed only by destroy(); reset() keeps them"), are rewritten.

### Tests / Docs -- reset() and destroy() (C-RESET)

- `test/103-reset.test.mjs` -- 56 tests (55 without `--expose-gc`; 1 skips there).
- `test/104-destroy-release.test.mjs` -- 19 tests (17 without `--expose-gc`; 2 skip there).
- `bench/torture/reset-torture.mjs` (`npm run torture`, the 25th scenario) -- DETERMINISTIC tier: `reset()`
  window max 0 B per 256-node window, 0 minor / 0 major GC over 200 windows, on the tiered build AND under
  `--no-opt --no-maglev`. The window sums EVERY heap space except the /code|trusted/ spaces (helper
  `bench/torture/helpers/heap-window.mjs`); a window in which a /code|trusted/ space changes (a JIT code
  installation) is TAINTED: excluded from the byte statistic, counted, and capped at TAINT_CAP = 4 of 200 (more
  FAILS; its GC entries still count). Two must-fail controls fail the same gate: `control` (one `{}` per node
  into overwritten sink slots; its objects live one cycle across the gc, so node 22 / 24 pretenure them) read 8192 B
  per window tiered (32 B/node) and 12288 B under `--no-opt --no-maglev` (48 B/node); `control-old` (one
  `Symbol()` per node, old-space by type) read 6144 B per window (24 B/node) on node 22 / 24 / 26; both gate at
  >= 16 B/node. lite-leak witness 5 reset cycles x 384 targets, `tracker.size()` 0 each cycle.
- `test/107-reset-window.test.mjs` -- 12 tests: plants per-reset allocations in new / pretenured / old space, a
  synthetic gate matrix and a wiring row; run on node 22.23.4 / 24.22.1 / 26.8.2.
- NOT in yet (a later unit): the soak REGISTRY lane's DIV-F10 / DIV-D2 re-judging and the parity re-pin.

### Changed -- CI and soak harness gates (AUD-H1, AUD-H2, AUD-N, D-b179-1, D-b181-1; dev-only, not shipped)

Dual audit 2026-11-06 follow-ups. Harness and workflow files only; `Signal.js` and `Watch.js` are unchanged by every item here.
- **Torture steps run after a red unit-test step (D-b179-1).** In `ci.yml` the "semantic torture" and "torture gate" steps carry
  `if: ${{ !cancelled() }}`, so a red "unit tests" step no longer skips them (they skipped on every cell after FIX-CL, because
  the two test/41 B6 drift-guard rows were red). A failing torture step still fails the job; the steps skip only on a cancel.
  test/47 requires that exact `if:` on those two steps.
- **A gc-tier unit step (D-b181-1).** `ci.yml` (sha256/8 e8718dd5) gains the step `unit tests (gc tier)` (`npm run test:gc`, i.e.
  `node --expose-gc --test --test-reporter=spec 'test/*.test.mjs'`: the whole suite again) after "unit tests", with the same
  `if: ${{ !cancelled() }}` so a red "unit tests" step does not skip it (test/47 requires it). The job now holds the suite twice, so the
  test job `timeout-minutes` goes 30 -> 45 (the macOS `unit tests` step took 10m21s-14m21s over the last 6 CI runs, 12m08s on f2fccf3).
  First CI proof: run 42521583986 on 0429b25, `test:gc` 3588 tests / 3581 pass / 0 fail / 7 skip on all four test cells (node v22.23.4,
  v24.22.2, v26.13.0, macOS v24.22.2), job wall 9.4-23.9 min against the 45-minute budget. Local reads 2 skip; the five extra on CI are one
  row pinned to node v26.8.2 and four that need gitignored local files.
- **test/79 A4 rows measured in one `--no-use-osr` child (CI class 17).** Dev-only; no engine or API change; the only shipped files touched are docs (README.md, llms.txt, CHANGELOG.md). One `test:gc` run of
  five (parallel, load1 about 15-20, b181) read `A4 computed reuse arm` at 0.013808 B/op against its 0.01 budget (10,000 B per batch of 1e6 reads).
  Local evidence, node v26.8.2, Apple M4 Pro, untimed: `--trace-opt` / `--trace-osr` show `measureAllocs`' own batch loop OSR-compiled inside its
  batch windows, and per-V8-space deltas put the growth in `code_space` + `trusted_space`, which `heapUsed` counts (it is not per-read). No
  named engine function compiled there; one anonymous function could not be attributed. Forcing the condition with `--concurrent-recompilation-delay`
  under `taskpolicy -b` (a stress proxy for a starved compiler thread), the unmodified file went red in 1 of 20 runs (`computed` 0.016736) with
  many rows at 0.005-0.0075; the same 20 runs with `--no-use-osr` read 0 on every reuse and link row. The A4 lane now runs in one child started with
  `--expose-gc --no-use-osr` (precedent: `test/torture.mjs` `ALLOC_LANE_ARGS`, CI class 13); a spawn error, timeout (SIGKILL), signal, non-zero
  exit, unparseable output or `noOsr !== true` reds every A4 row. The 0.01 budget, the row titles and the row count are unchanged, and the two A4
  CONTROL rows run in the child. Fixed file under `taskpolicy -b` with the 200 ms delay of the red run, passed to the A4 child: 20 runs, 0 red, worst reading 0.00216. Not observed on CI yet: the first run
  on this commit is the proof. Still open: `test/78` "A7 1e4 dirty re-walks" (500 B per batch) reds under `--concurrent-recompilation-delay` 30-150 with OSR on (8 of 16 runs) and off (11 of 16),
  mechanism unproven, no red on a real host so far.
- **Verdict-aware soak report (AUD-H1 B1 / B2, D-AUD-1).** `bench/soak/SoakReport.mjs` takes `--require-explained` (no value;
  twice is CONFIG) and exports the pure `explainedProblems(summary)`. Read only after every integrity check passes, it exits
  >= 1 with one `soak:report: UNEXPLAINED -- ` line per cause on a non-end reason, an oracle BREACH with known=none, any gate
  BREACH, or any INCONCLUSIVE; otherwise it prints `soak:report: EXPLAINED -- ...` before the verdict line. Without the flag
  a consistent release-size tree stream still exits 0 whatever verdict it re-derives. `bench/soak/_mustfail.mjs` applies the
  same rule to "explained" main-run controls: an unexpected INCONCLUSIVE line there is now a failure (it was ignored).
- **Workflows use it (AUD-H1 B3).** Both `soak:report` steps (`ci.yml` smoke report, `soak-nightly.yml` burn-in report) pass
  `--require-explained`. The `ci.yml` smoke-report step rejects any `INTEGRITY` / `CRASH` / `CONFIG` / `UNEXPLAINED` line on every
  exit code, and accepts exit 0, or the exit-1 smoke refusal, only together with an `EXPLAINED` line. The nightly burn-in
  takes `SOAK_SEED: ${{ inputs.seed || github.run_number }}` (a new `seed` dispatch input, default empty), so the seed differs
  per run; a non-uint32 seed is a CONFIG error and the report step goes red.
- **Torture floors from the engine surface (AUD-H2 B1).** `bench/torture/run.mjs` keys its floors to
  max(`package.json` version, the version declared by `Signal.d.ts` markers) (new `helpers/surface.mjs`), so dropping
  `snapshot` / `restore` / `reset` can no longer turn snapshot-torture / reset-torture into a green skip; an unreadable input
  exits 2 ("cannot derive engine surface; failing closed"). A scenario passes only on exit 0 AND a `  PASS: ` line.
- **Conformance floors (AUD-H2 B2).** `harness/conformance.mjs` exits 2 when a run executes fewer than 178 conformance or 18
  behavioral cases, or when a KNOWN_FAIL case is absent from or skipped in a run; in single-engine mode a KNOWN_FAIL case that
  passes exits 1. Tests: test/111 and test/112.
- **soak-nightly ready for main (AUD-N, D-AUD-6, D-b180-1).** GitHub fires `schedule:` only from the default branch, so the
  nightly cron on 1.6.0-dev never ran. `soak-nightly.yml` is now meant to be byte-identical on main and 1.6.0-dev: each of its
  three checkouts uses `ref: ${{ github.event_name == 'schedule' && '1.6.0-dev' || '' }}` (only a scheduled run checks out
  1.6.0-dev; push and dispatch keep the event's commit, so a dispatch on main runs main's tree, which has no
  lockfile or `soak:parity`, and fails closed). A "workflow sync" step after each checkout runs
  `git diff --exit-code "$GITHUB_WORKFLOW_SHA" HEAD -- .github/workflows/soak-nightly.yml`: on a scheduled run it fails when
  main's copy and the checked-out dev file differ; on push / dispatch it is a no-op. The cron starts only after the
  maintainer copies the file to main (`.handoff/aud-n/MAIN-STEPS.md`); until then nothing here claims a scheduled run.
  test/47 ties the literal branch to the package version: at a strict-semver version >= 1.6.0 (pre-release below) or a
  malformed one the check retires the literal `ref`, so `/release 1.6.0` must drop or retarget it. Retargeted at 1.6.0 (b260, D-b259-2 / -3, D-b260-1 / -2): the three schedule-keyed checkouts now use
  `ref: ${{ github.event_name == 'schedule' && '1.6.1-dev' || '' }}`; test/47 `NIGHTLY_BRANCH` is '1.6.1-dev' and `NIGHTLY_CEIL` [1, 6, 1]
  (the literal retires again at `/release 1.6.1`; 1.6.0 and 1.6.1-rc.1 keep it live). Push triggers: soak-nightly.yml
  [1.6.0-dev, 1.6.1-dev]; ci.yml [main, 1.6.0-dev, 1.6.1-dev]. Main receives the whole `.github/` folder by a fast-forward of
  main to the release commit (maintainer step), which supersedes the copy runbook (`.handoff/aud-n/MAIN-STEPS.md`) and the
  "fails closed" clause above: once main is fast-forwarded, a dispatch on main runs main's (release) tree, not 1.6.1-dev. The
  workflow-sync step is unchanged. The schedule has not run yet; no scheduled run is claimed.

### Changed -- soak: TIMED calibration recut on engine e26168ce (b180)

`bench/soak/calibration/soak-calibration.json` was cut before FIX-CL, so the test/41 B6 drift guard failed on every CI cell. Recut
with `calibrate.mjs --write ... --timed` under `quiet-lock run --strict` (host QUIET at the start: load1 2.04 vs baseline 2.21, no
busy node; Node v26.8.2; 1564 s; main smoke and full cross-check equal on headpatched, lite-1.5.2 and tree). The file's sha256/8
92db23fb -> cc3cbf4c. 25 of 4831 numeric values moved outside provenance and throughput, all in tree BOX cells and the hollow BOX volume (plus the Signal.js sha d235e505 -> e26168ce, provenance and
throughput): box-interop 10024588 -> 10013951, equality-cutoff 306784 -> 303087 (-1.2%), second-invalidation 687352 -> 687784,
and performed O2 / O4 / OB and the hollow BOX volume follow. Cause: BOX is the only tree cell that runs batch-revert worlds
through `read.set` / `boxSet`, and AUD-E2 lets more reverts succeed, so fewer downstream recomputes. BOX OT, worlds 2793 / 150,
failingWorlds and every headpatched / lite-1.5.2 count are byte-identical; constants and binding cells are unchanged.
Throughput is PRELIMINARY: the host got busy mid-cut (load1 3.62 at the end of the cut, 6.29 at the finish) and every median
fell 2-13% on the unchanged engines too, so that movement is host load, not an engine change. This is a calibration data
recut; `Signal.js` is not changed by it.

### Fixed -- a cleanup that throws at a re-run no longer wedges its node (LEDGER #55, FIX-CL-D, b176)

A cleanup (an `onCleanup` function, or the dispose of an owned child) that threw when its effect or computed was about to
re-run left the node stuck. Before (Signal.js sha256/8 d235e505; the wedge and the false CycleError are also in the published 1.5.2, Signal.js f8dd50f8,
which has no snapshot() or reset()): the effect kept `FLAG_COMPUTING`,
ran on no later write, kept its link (`activeLinks` stayed 1) and made `snapshot()` refuse "graph not settled" until
`reset()`; a computed reported a false `CycleError` on every later read, even after the cleanup stopped throwing.
Now (Signal.js c8f6cd1e):
- **Re-run rule.** Effect: the body is skipped, the cleanup's error is rethrown from the write / flush like a body error,
  `evalVersion` is not stamped and the links stay as the last completed run left them, so the next dependency change
  re-runs it. Computed: the error is cached (`FLAG_HAS_ERROR`) and rethrown by each read, until its next dependency
  change (a stack overflow excepted, L-1 above); a refresh never throws it (the cached-error rule). A cleanup that disposes the node itself is swallowed for a
  computed and rethrown for an effect.
- **Body-first rule (a cleanup attached before the node's first run).** `runWithOwner` can attach a cleanup or an owned
  child to a computed never read, or to an effect whose first run a scheduler still holds. If one throws, the owned
  children still attached are disposed (repeated only after a child threw, at most `maxFlushPasses` passes), the node's own
  cleanups after the throwing one are dropped (as at every re-run), and the first run still runs its body. The error is
  then that run's error: an effect rethrows it, a computed caches it. More than one error is an `AggregateError`
  (message `cleanups threw before the body could run`; AUD-E1 reworded it, the old text was false when a cleanup disposes the node and the body never runs): the cleanup errors in disposal order (an owned child's cleanup before
  the node's own list), the body's error last.
- **Cap.** At the `maxFlushPasses` cap the error `CycleError: owned cleanups kept throwing before the body ran` joins
  the errors; the children still attached and the node's own list wait for the next run, one throwing child per write.
- **A write made by the throwing cleanup (AUD-E1, D-AUD-2 / D-AUD-5).** A re-run cleanup that wrote a dependency of its own
  node and then threw no longer leaves the node stale: `rerunCleanupEffect` / `rerunCleanupComputed` compare the node's
  `markEpoch` across the cleanup, and when it moved an effect is re-queued and a computed takes the far-floor `evalVersion`,
  so the next flush or read re-runs it (cold path only; for a computed, ARG-E2 F1 above changes how the error is delivered). An effect whose body throws after a write it read the old value
  of is now re-queued too: `effectTail` is the last statement of `executeEffect`'s `finally`, so the re-queue no longer
  skips a throwing body (the F-b33-1 entry below).
- **Residuals.** A never-evaluated computed with no dependencies keeps its error until disposed (as a constant computed
  whose body threw does). A child whose cleanup throws is popped before disposal and stays live (LEDGER #56, OPEN).
Evidence of this cycle (b176; untimed, deterministic, host loaded: load1 10.9-32.0 against a 2.21 baseline, Node v26.8.2):
the hot bodies are byte-equal to the re-run-only core (r3, Signal.js sha256/8 9cf9518f, unpublished) (`executeEffect` 454 B, `refreshComputed` 770 B (781 B at d235e505), `flushEffects` 440 B, `pullComputed` 77 B); the new code is in cold functions (`rerunCleanupEffect` 161 B,
`rerunCleanupComputed` 140 B, plus five new cold helpers; AUD-E1, Signal.js ca39e1f4, Node v26.8.2: `rerunCleanupEffect` 190 B,
`rerunCleanupComputed` 198 B, `effectTail` 25 B and the hot bodies unchanged, inlining decisions SAME on TurboFan and Maglev); inlining decisions are SAME on TurboFan and Maglev; the recursion
depth gate (max statistic, 5 lanes, 3 interleaved runs) reads 1.0000 at its worst cell against both references; `npm run
torture` exit 0 (gc major 0 / minor 0, 0 B/op). `snapshot()` is unchanged. No timing claim. Tests:
`test/110-cleanup-throw.test.mjs` (82 rows; on the d235e505 build 65 of them fail; AUD-E1 added 13 rows plus S1e2); test/56 rows TS / TC / TY
flipped to the re-queue contract.

Inlining note (dual audit 2026-11-06, finding opus-5.5-engine-2; measured at the audit's tree and NOT re-measured on the current engine,
Signal.js sha256/8 e26168ce). With `node --trace-turbo-inlining`, 4 runs per build, flushEffects' TurboFan trees with executeEffect inlined
had runOwnCleanup inlined in 4 of 4 runs on the base and 0 of 4 on FIX-CL. Budget arithmetic from bytecode lengths: base 914 of 920 B
(6 B spare), FIX-CL 893 B; runOwnCleanup (203 B) would need 1096 B. The hot bodies do not grow; the cost is one real call per cleanup
re-run on a warm effect that registered an onCleanup, and its size was not timed. The audit's advice is to accept it (no variant that
keeps runOwnCleanup inlined fits) and record it. The "inlining decisions SAME" statements above compare FIX-CL-D with the r3 core (and AUD-E1 with FIX-CL-D), builds that already carry the split; against the pre-FIX-CL build d235e505, which this note measures, the decisions do differ (default driver: TurboFan 6 lines, Maglev 4, runCleanup -> runCleanupE / runCleanupC).

### Fixed -- reset-torture window blind on node 22 / 24 (CI class 14)

The window read `new_space` only (measured b198 locally, darwin-arm64, and on CI run 41931680601 at 76dc6d6). The
control's SINK objects survive the pre-window `gc(); gc()`, so V8 on node 22.23.4 / 24.22.1 pretenures that
allocation site into old space: the control read 0 B per node (node 22 max 0 / median 0; node 24 median 0, max
12288), and a real per-reset allocation could hide the same way. `--no-allocation-site-pretenuring` restores the
new_space read. Sporadic positive reset windows (CI node 22: 336 B; local node 22: 152 B) match JIT code
installations: locally each positive window coincided with `code_space` / `trusted_space` growth
(probe-spaces.log). Fix: the all-space window, the taint cap and the
`control-old` control described in the reset-torture entry above (taint observed: 0-2 windows per 200-window
run, the largest tainted reset() delta 2888 B). Before the fix, 76dc6d6 was red 5/5 on node 22 and on node 24; after it,
33 runs (10 tiered per version + 1 `--no-opt --no-maglev` each, node 22 / 24 / 26) were all green. Dev-only:
`Signal.js` and `Signal.d.ts` are unchanged. REPORTED (b198: local darwin-arm64, load1 4.1-11.8, node 22.23.4 /
24.22.1 / 26.8.2; CI run 41931680601).

### Fixed -- stale update(fn) no longer calls fn (LEDGER #51, b136)

A STALE signal handle's `update(fn)` (the handle's slot was disposed, or the registry destroyed, whether or not the slot was
re-seated) now returns `undefined` without calling `fn` and leaves the resident unchanged. Before (Signal.js sha256/8
ec6d7156) `fn` was called once with the slot's CURRENT resident value (a recycled signal / computed resident's value,
`undefined` for a dead slot, the effect node's value for an effect resident) and the write was then dropped by `set`'s gen
guard. `sharedUpdate` now has the same `this[NODE_GEN] !== node.gen` guard that `sharedSignalPeek` and `boxUpdate` already
have (maintainer D-b135-1). The module-level `signal` export gets the same fix; computed / computedBox have no `update`.
Two visible changes: a stale `update(5)` (a non-function) used to throw `TypeError: fn is not a function` and now returns
undefined silently (as a stale signalBox update already did); a DETACHED `const { update } = s; update(f)` still throws
`TypeError`, but the message changed from `Cannot read properties of undefined (reading 'set')` to `Cannot read properties
of undefined (reading 'Symbol(node_ptr)')`. Live `update(fn)` is unchanged (10,000-op seeded live-handle trace
byte-identical before/after). Cost, untimed (b136, Node v26.8.2): `sharedUpdate` 29 -> 49 B bytecode, registers 4 -> 5;
a cold path, none of test/65's 14 pinned hot bodies changes. Inlining diff: TurboFan SAME; Maglev differs in one line
(`sharedUpdate` is no longer in the "small function" class, still inlined at the same sites). No timing claim. Tests:
`test/91-l51-stale-update.test.mjs` (16 tests under --expose-gc; the A3 / A4 rows skip without it). LEDGER #51 is FIXED on
1.6.0-dev (b136, Signal.js sha256/8 ea0b64d1; lands with b137's calibration recut). Published 1.5.2 still has the bug.

### Fixed -- user code no longer runs with `this` = the internal node (LEDGER #48, b120)

Computed, `computedBox` and effect bodies (live, and restored through `restore`'s `fnsById`), the effect scheduler (at creation
and on every later schedule) and every `onCleanup` function (single and array form) now run with `this === undefined`. Before
(Signal.js sha256/8 2f7974f3) the body and the creation-time scheduler ran with `this` = the internal node, and, when two or more
cleanups were registered in one run, every one of them (the first included) ran with `this` = the internal cleanup array
(a lone cleanup and later scheduler calls already saw `undefined`). A sloppy-mode body sees `globalThis`, as for any plain call.
Non-function arguments still fail where they failed before. A non-function body or scheduler throws `TypeError` at the same
call, and a non-function inside a registered cleanup array throws `TypeError` when the cleanups run. A lone `onCleanup(5)`
(a non-function without a `length`) throws on neither build (unchanged, LEDGER #50). Only the message texts changed: a `computed(123)` read, a
`computedBox(123)` read and `effect(123)` now say `(0 , node.computeFn) is not a function` (was `node.computeFn is not a
function`), a truthy non-function scheduler says `scheduler is not a function` (was `node.scheduler is not a function`), a
non-function in the cleanup array says `fn is not a function` (was `cleanup[i] is not a function`). Hot-path cost, untimed
bytecode / depth evidence only (b120, Node v26.8.2; no timing claim, the A/B is release-gate only): `executeEffect` 455 -> 454 B
and `refreshComputed` 782 -> 781 B, registers unchanged (16 / 19); recursion depth unchanged on all 5 lanes. The body call is
`(0, node.computeFn)()` rather than a local, because the local added a register and cost 2.6% of fresh nested-effect depth
(1616 -> 1574). Tests: `test/86-callback-this.test.mjs` (22 tests under --expose-gc, 19 without); `test/76`'s D-L receiver row
now asserts `this === undefined`. LEDGER #48 is FIXED on 1.6.0-dev (Signal.js sha256/8 ec6d7156; lands with its timed
calibration recut, b121).

### Fixed -- onGraphMutation unsubscribe in any order (F9 / A5b)

The `onGraphMutation` registrations now form a live-entry stack. An unsubscribe in any order unlinks only its own entry, the
newest still-live entry stays the active listener, and a removed listener is never revived (before, `offA` then `offB` re-activated
A: the old unsubscribe restored whatever it had saved, so only LIFO order was correct). A held unsubscriber no longer retains its
listener: the off closure holds only its entry, and the entry's listener and links are nulled once it has run. `onGraphMutation(null)`
stays a clearing entry on top. Fire points and the D-B2 wrapper are byte-identical (`if (mutationHook !== null)`); the register
and unsubscribe paths are cold. Disassembled function sizes before -> after (bytecode, untimed, node v26.8.2): `onGraphMutation`
72 -> 56 B, its off closure 27 -> 119 B, new `hookPush` 73 B (`.handoff/b116-evidence/b1/G1-diff.txt`). Tests: `test/85-f9-hook-non-lifo.test.mjs`
(non-LIFO off, a null entry, double and stale offs, register and off mid-fire, a throwing listener, exhaustive and seeded
reference-model sweeps, and `--expose-gc` retention and 0 B/op fire rows). Docs: README, `llms.txt` and `Signal.d.ts` (JSDoc only) no
longer say "restores the previous one" / "LIFO stacking". LEDGER: rung line under section J.

### Fixed -- observeObservers registrations are independent (D3 / A5a)

Each `observeObservers(handle, hooks)` call is now its own registration (before, the registrations on one node were merged into one entry;
DIV-D3). Per registration: callbacks fire in registration order (FIFO) on every 0->1 / 1->0 step; a registration
added during a fire is skipped by that fire (it starts in the node's current phase); the returned `unobserve` takes effect
immediately, even mid-fire; callbacks are called with `this === undefined`; disposing the observed node drops every registration and its callbacks (b114 F-a), and a kept `unobserve` retains nothing.
Every callback runs in its own try/catch: one error is rethrown as-is, two or more become an `AggregateError` with the errors in
registration order and the message `observeObservers: onConnect callbacks threw` / `observeObservers: onDisconnect callbacks threw`.
The LEDGER #45 / #46 op-3 rules are unchanged (a throwing `onConnect` still announces its live edge once). `fireDisconnect` restores
`currentObserver` on every path. Tests: `test/84-lifecycle-independent.test.mjs`; `test/65-hot-body-pins.test.mjs` now pins 14 hot
bodies (+ `allocateLink`, `freeLink`, values unchanged); `test/torture.mjs` gains the `mreg` lane (steady-state, whole-run window
gate and retention half in the pinned child). (User code running with `this` = the internal node was fixed later, LEDGER #48: see the #48 entry above.)

### Tests / CI -- torture: retention-slope lanes in one `--no-use-osr` child (CI class 13, FILLER 194)

Dev-only (`test/torture.mjs`, `test/64`, `test/69`; no engine, API or shipped-file change, no version bump).
Symptom: on macOS CI node 24 (05f8d2e, job 126476288221) the phase-2b set-lane retention-slope witness
(lite-gc-profiler `measureAllocs`, `judgeSlope`: Dlo = min even batch, Dhi = 2nd-smallest odd, pass iff Dhi <= Dlo)
failed all 3 attempts, so the torture gate exited 1 and the `test/64` live row failed. The slow / lslow / val rows then
failed as "live lane did not produce totals", which hid the cause. The CI census also showed the set lane spending
retries (K=2..3) on ubuntu 24 / 26 and macOS 24 runs that passed. Local evidence (node v26.8.2, Apple M4 Pro): on
P-cores the lane passed 20/20; under `taskpolicy -b` (efficiency cores, a slow host) HEAD failed set attempt 0 6/6 with
a ~5 KB per-batch constant on both parities from batch 3 (Dlo 0 / Dhi 5080); with `--no-use-osr` it passed 3/3, and the
reviewer confirmed with `--trace-osr` on a synthetic hot loop that the flag removes OSR (13 OSR trace lines -> 0).
Moving set / untrack alone shifted the same step onto the QS lane, the next `measureAllocs` call (QS a0 Dlo 408 /
Dhi 5064). Mechanism, local evidence UNVERIFIED on CI: on-stack replacement of `measureAllocs`' batch loop leaves
compiled code on the heap at the after-read. Locally it is instrument noise, not engine retention (P-cores and
`--no-use-osr` read clean).

Fix: the set, untrack and QS lanes (main, control) now run in one `--alloc-lane` child spawned with
`--expose-gc --no-use-osr`; the parent makes no `measureAllocs` call. The child stops each lane at its first pass with
the same judge functions. The parent re-judges every attempt and checks the attempt sequence (1..K attempts, every one
but the last red, the last a pass or attempt K), and fails closed on any child error, timeout, signal, bad JSON or a
wrong count. A QS control warm-up runs unmeasured. Attribution is red-only, via a second `--alloc-lane --qs-attr`
child, and never changes a verdict. The GATE line gains ` osr=off|on|unmeasured`; on failure stderr prints
`  alloc lane: osr=.. exit=.. signal=.. lanes=.. seq=..`. Rows: `test/64` torture mutants `aosr` (flag dropped -> FAIL,
`osr=on`), `qsrunlie` (child misreports QS counts -> FAIL), `stopred` (child stops a lane after a red attempt -> FAIL)
and `runpast` (child runs past a pass -> FAIL via the sequence check); the `aset` row also asserts the QS
`k=fail(Dlo=` signature. A pure `liveTotalsOf` replaces the cascade: slow / lslow / val read the live totals even when
the live row is red, and a missing GATE throws with `status=` and the stderr tail. `test/69` pins the CI and local OSR
vectors' exact judge verdicts, plus a wiring row: every `measureAllocs(` in `torture.mjs` is inside `allocLane()`.

Cost (wall, PRELIMINARY, loaded shared host): head was at or below base (frozen f88e3d0) in 9 interleaved pairs
(coder, load1 18-58); in the reviewer's 3 back-to-back pairs (2026-11-05, load1 5.6-6.2), base 1257-1268 ms vs head
1280-1292 ms. `test/64` lanes took 1.3-2.8 s (reviewer, 1 run, load1 4.8) against the 60 s per-child bound. PENDING: CI
proof (the census K=1,1 `osr=off` on every OS) after the maintainer's push. Follow-up for `@zakkster/lite-gc-profiler`
(not patched here): `measureAllocs`' batch loop OSRs (suspected, local evidence; UNVERIFIED on CI), which reads as a
per-batch constant in `heapUsed`.

### Tests / Docs -- bench: mirror tooling (BENCH B1-B3, b187; dev-only, not shipped)

- `bench/`: `run-all-mirror.sh` (round-robin per-engine mirror reps, `.partial` until exit 0) and `sweep.mjs` (`SWEEP_DIR`, per-child SIGKILL timeout) refuse to overwrite a capture and write a `COMPLETE` marker last on exit 0; `report.mjs` takes its protocol prose from the stamp and refuses (exit 1) a directory without a matching `COMPLETE`, so the tracked Oct-12 `bench/mirror-runs/` must be copied aside first; `vs-andrii.mjs` requires the local stamp and an `[andrii-engine]` for non-destroy teardowns; `bench/README.md` and the lib headers no longer say "verbatim" / "rows diff 1:1"; the unused `random` dependency and the `bench-reactive-legacy` script are dropped from `bench/package.json`.

### Tests / Docs -- bench: inlining-budget-diff (dev tool, 2026-10-29)

Dev-only (`bench/inlining-budget-diff.sh`, `npm run inline-budget-diff -- ...`; not shipped, never in `npm test` /
`verify` except its `--self-test`). The deep companion of `bench/inline-diff.mjs`, which stays: the same multiset +
null-control verdict (exit 0 SAME / 1 DIFF / 2 NO-VERDICT), plus each decision tagged with the compile unit it was
made in, a TurboFan budget report (bytes charged per unit, candidates dropped for budget, a check of the model against
V8's printed `Budget used`), bytecode lengths against the inlining limits, several `--fn` at once, and a git-ref mode
(`--before-ref` / `--after-ref`). A git-tracked `--before` (or a symlink / hard link to one that the check can see; see the header) is refused; any unplanned failure exits
2, never 1. Tests: `test/94` (the 43-check self-test on canned text, no V8 spawn, plus 12 must-fail mutants of the
script). A byte-identical copy lives at the suite level in `LiteUtils/`.

The script was replaced by the maintainer's improved copy from `LiteUtils/` (this paragraph per maintainer decision
D-b143-2, 2026-10-30). `--self-test` grows from 31 to 43 checks and the `test/94` `CHECKS` pin from 31 to 43; all 12
mutants are still killed. A real run on an identical Signal.js (2221b93 vs e9f8e6a, node v26.8.2) gave VERDICT SAME
on both tiers.

### Tests / CI -- soak: lite-box main run in the teeth battery (F144, FILLER 146, b158)

Dev-only (`bench/soak/` and `test/`, not shipped). No engine change. F144 (acb9c5b): every `SOAK_ENGINE=lite-box` main run crashed
("latency: unclassified world method boxCounts") and no CI job ran main on lite-box (maintainer D-b156-1: run it before 1.6.0).
- `_mustfail.mjs` gains LIVE-KERNEL controls (a run-main control whose own `env.SOAK_ENGINE` is set and != 'lite' runs the pinned
  live tree after the pin check: no scratch kernel, no SOAK_KERNEL; validSpec requires the engine in config `ENGINES_AVAILABLE`,
  base tree, patches [], arm null). New pass control P-LITEBOX-TREE: `SOAK_ENGINE=lite-box`, --smoke, the full 14-lane roster,
  exit 1, kind explained, 4 O6 specs (ERROR expected-escape-missing DIV-F22; REGISTRY escape-TypeError DIV-F10; REGISTRY
  expected-escape-missing DIV-F10; BOX expected-escape-missing DIV-F22), known [DIV-F10, DIV-F22], verdict FAIL, boundaries 42
  (3 cycles x 14 lanes; every boundary trackerSize 0 / weakAlive 0). `teeth.mjs` NOT_TEETH lists it (pass control).
  It runs in the existing soak-nightly `teeth` job via `npm run soak:teeth`: no workflow or test/47 change.
- `test/45` section w, +4 tests (45 -> 49): row shape, NOT_TEETH must-fail, validSpec matrix (an inherited-prototype
  SOAK_ENGINE is no live-kernel control), an open-divergence pin (every explained tree control's known list must be OPEN:
  fixedIn null), and the F144 row (P-LITEBOX-TREE on a scratch copy whose config.mjs drops 'boxCounts' is not OK; among
  its problems: CRASH line,
  all 4 specs unmatched, 'explained control saw no BREACH', boundaries 0 != 42). When DIV-F10 / DIV-F22 close, the row is edited
  in the same diff (the pin and the explained-control checks go red otherwise).
- Measured (b158, Node v26.8.2, host PRELIMINARY: soak:teeth at load1 ~4.5-6, torture at 9.34): `soak:teeth` short
  battery 77 OK / 0 MISS (was 76; P-LITEBOX-TREE
  OK at exit 1 in 33 s); MUSTFAIL_LIST 95 -> 96 controls; `npm test` 3081 tests / 3068 pass / 0 fail / 12 skip / 1 todo; torture
  0 B/op. Evidence: `.handoff/b158-evidence/`.

### Tests / Docs -- soak: SNAPSHOT lane (OS oracle, restoreCopy, adapter restore, world swap; R8, b154-b157)

Dev-only (`bench/soak/` and `test/`, not in `files[]`, not shipped). No engine change in this unit: Signal.js is
untouched, no version bump. The roster is now 14 lanes, SNAPSHOT last (`LANE_INDEX.SNAPSHOT` 13, ROSTER[13], laneSpan
14). SNAPSHOT exercises registry `snapshot()` / `restore()` time travel: a GRAPH world plus snap / rest ops over a
2-slot ring; each restore event swaps the world for one reopened from the snapshot.
- Oracle OS (`oracles.mjs`, pure): `checkOsRoundtrip` (exact-key shape check, `malformed a|b` never throws; by id, values
  `Object.is`, deps / subPos elementwise, no mask), `checkOsModel` (snapshot vs the model copy via idOf), `checkOsRefire`
  (no body runs during restore), `osCleanClass` / `checkOsCleanBit` (runs = own body runs from restore() through the end
  of the first top-level untracked read; clean 0, never-evaluated >= 1, dirty skipped). Tests: `test/100-soak-os` (61 rows).
- Model: `Model#restoreCopy()` (fresh entries, cl 0, sch 0, regs off, dead stay dead, TypeError when a node is
  mid-dispose); `test/43` +14 rows (a 50-cycle lite-leak retention check on 1000 nodes; 7 aliasing rows, each with a
  must-fail copy).
- Adapters: `world.snapshot()`, `world.nodeId(h)`, `open({from: {registry, snap, fnsById, handles}})` through the same
  cfg chain (lite-s3 capacity merge + echo; the lite-box facade); a malformed `from` is a TypeError; `caps.snapshot`
  comes from a cached per-kernel probe; test-only opts `{broken: 'snapshot-refire' | 'snapshot-stale'}`. `config.mjs`
  `LATENCY_UNTIMED` += snapshot, nodeId. Tests: `test/101-soak-snapshot-adapter` (22 rows).
- Lane (`lanes/snapshot.mjs`): `exec.mjs` `checks.OS` (0 on every other lane), the `sn` hook and `swapWorld` (the old world
  is closed and gets its own O5); SCENARIOS 79 -> 86. Tests: `test/102-soak-snapshot-lane` (13 rows).
- Gates: OS is counted once per restore EVENT, a new per-event floor (`gates.mjs` `PER_EVENT {OS}`): OS === restore
  events and events >= `SNAP_FLOOR` 18500 (smoke `SNAP_FLOOR_SMOKE` 1000). If a restore's `open()` throws, OS is counted
  without `snap-restore` (OS = events + 1) and the world fails anyway. SNAPSHOT is rostered at index 13 (kernel map:
  tree only). `main.mjs` counts restored worlds in the retention boundary (a restore opens one world, `opensOf`; before,
  every SNAPSHOT main run read UNMEASURED).
- Teeth: P-SNAP-TREE (pass control) and the SHORT-battery kernel mutants T-SNAP-roundtrip / T-SNAP-refire /
  T-SNAP-clean (oracle OS, known=none); the teeth universe grows 75 -> 80 ids; the must-fail runner kills a hung main
  child with SIGKILL. Tests: `test/99-soak-snapshot-roster` (16 rows); the roster / SCENARIOS (86) literals are swept
  across the soak tests.
- Calibration (b157, TIMED recut under the quiet lock, `run --strict` exit 0, 1523 s, load1 1.31 before / 5.91 after): SNAPSHOT
  tree full 2451 worlds, smoke 135; OS performed 37428 === restore events (smoke 2108 === 2108); the old-lane cells are unchanged
  once `performed.OS` is stripped. `npm test` 3076 tests / 3063 pass / 0 fail / 12 skip / 1 todo. Control-kernel failing rows
  (headpatched ERROR; lite-1.5.2 BATCH / ERROR) need FIXED divergences to be explained (`includeFixed`: DIV-F5 / F6 / F21). OPEN
  (fixedIn null): DIV-F15 (NEST; the tree NEST cells read 0 failing worlds), DIV-F10 (tree REGISTRY), DIV-F22 (tree BOX).
- Burn-in budget (D-b156-3). `soak-nightly.yml` burn-in `timeout-minutes` 150 -> 180: the timed SNAPSHOT share 1.6151
  (one 14-lane release-volume run under the quiet lock, QUIET: load1 1.97 vs baseline 2.21, Node v26.8.2,
  2026-11-02) puts the rule worst13 90.30 x (1 + 1.6151/13) x 1.2
  at 121.82 min, over 120. `test/47` BUDGET and its sha256 pin follow, with a 181 must-fail row and an exactly-180
  accept row. parity.mjs pins `lanes/snapshot.mjs` (60 files); golden scripts-1000 gains the SNAPSHOT digest, the 13
  old digests are identical.

### Tests / Docs -- soak: BOX lane (lite-box facade + trace twin, R7, b144-b152)

Dev-only (`bench/soak/`, not shipped). No engine change in this unit: Signal.js (sha256/8 ea0b64d1) is untouched, no
version bump. The roster is now 13 lanes, in ROSTER order: GRAPH, BATCH, ERROR, NEST, WIE, HOOK, LIFECYCLE, OWNER,
RECYCLE, SCHEDULER, REGISTRY, CAPACITY, BOX. BOX is a TWIN lane: each world runs on lite and again on the box-handle
facade `lite-box`, and the two call traces must be identical.
- A (commits 919015e, d04c743). `adapters/lite-box.mjs` (new): `liteBoxAdapterFor(kernel, mode, opts?)`, a facade over
  `lite-s3` (its registry maps signal / computed to signalBox / computedBox); mode `all` or `alt` (box on odd creation
  ordinal); `opts` is undefined or exactly `{broken: 'box-untracked'}`, anything else is a TypeError;
  `world.boxCounts()` -> `{box, callable, crossRead}`. `trace.mjs` (new): `makeTraceSink` keeps a 64-bit hash per
  line (h1 + h2) plus an optional kept-text window and a per-line step column, `appendTraceLine`, `setTraceStep`,
  `firstTraceDiff`, `MAX_LINES` (1 << 24); worst case 14.96 B/line (measured, b144). `oracles.mjs` `checkTrace(a, b)`
  -> null or the OT failure `{oracle: 'OT', sig: 'trace-diff', at, detail}` with detail `line <at> (n <a.n> / <b.n>):
  a=<side> b=<side>` cut to 240. `exec.mjs` `isLiteFamily` (lite and lite-box): the O6 creation prediction, the no-SKIP
  verdict rule and SoakReport's engine.files check cover the family. The A2 golden (266 worlds, 8 seeds x 2 cycles x 5
  lanes) is byte-identical to the pre-A2 one (9ae51c82). parity 57 files. Evidence (b144): box / callable census 0
  diffs in 200 comparisons, null control 0 / 100, box-untracked must-fail 20 / 20 GRAPH worlds. Tests: `test/96`.
- B (commit 527cd72). `twin.mjs` (new) `runWorldTwin(desc, ad, twinAd, script)`: each world runs on the primary and the
  twin through hash-only sinks, a `V <json {failure, checks}>` line is appended to each, the traces are compared with
  `checkTrace`; `checks.OT` = 1 per world; on a diff the pair is re-run once with a kept window [at - 3, at + 1) and the
  OT failure is appended to the primary's failures (or is the standalone failure when the primary passed). `lanes/box.mjs`
  (new): seed % 5 picks GRAPH / BATCH / ERROR / NEST / WIE, `twin: true`, `hardOracles ['OT']`. `contract.mjs` `TWINS`
  = {lite: 'lite-box/alt', 'lite-box': 'lite-box/alt'}; `applicability` skips a twin lane with `missingCaps ['twin']`
  when the engine has no twin. `main.mjs` `loadAdapter('name[/mode]')` and a twin tap; replay / shrink run twin lanes
  with `runWorldTwin`. `divergences.json`: engines += lite-box on all 28 entries, lanes += BOX on DIV-F15 and DIV-F22;
  the validator rule binds OPEN entries only (D-b149-1). Tests: `test/97` (63 rows), fixture
  `test/fixtures/r7-b0-applicability.json`.
- C (commit 65d5c95). BOX is rostered (13th lane, ROSTER[12], `LANE_INDEX.BOX` 9, laneSpan 13). Oracle OT joins
  ORACLES / SIGS / CHECK_NAMES / FAMILY. OT is the first PER-WORLD floor (D-b150-1): `gates.mjs` `PER_WORLD {OT}` passes
  iff OT === worlds and worlds >= `BOX_WORLD_FLOOR` 1300 (smoke `BOX_WORLD_FLOOR_SMOKE` 70), about half the measured
  minimum (b151: smoke 8 seeds 148..158 worlds, default 3 seeds 2765..2793); the per-op oracles keep `CHECK_FLOOR`.
  `LANE_KERNELS.BOX = ['tree']`. Must-fail pair: P-BOX-TREE (exit 1, explained by DIV-F22 only) and T-BOX-untracked
  (`SOAK_MUSTFAIL=box-untracked`, OT trace-diff, known=none); `teeth.mjs` CHECKS lane:BOX / oracle:OT /
  sig:OT:trace-diff -> T-BOX-untracked. Tests: `test/98` (14 rows). parity 59 files; golden `scripts-1000.json` gains
  the BOX digest, the 12 old digests are byte-identical. TIMED recut (quiet lock, `run --strict` exit 0, 1421 s, load1
  3.21 before and 8.86 after): BOX tree full 2793 worlds, smoke 150, OT === worlds; with the OT keys removed all 40
  old-lane cells equal the previous document. `soak-nightly.yml` burn-in `timeout-minutes` 90 -> 150 (D-b149-2; the last
  ten burn-ins ran 60.10..88.10 min) with `test/47` re-pinned.
- Gates (b152, 2026-11-02, Node v26.8.2, quiet lock): `npm run verify` exit 0 -- `npm test` 2940 tests / 2927 pass / 0
  fail / 12 skip / 1 todo; `soak:parity` OK (59 files); `soak:teeth` 72 OK / 0 MISS; torture 0 B/op. Reviews: A1, A2 + A3, B1
  and B2 were each r1 REJECTED test-only (hash and step columns, exact counters, opts fail-open, the SoakReport
  lite-family revert, twin mutants, DIV-F22 teeth), fixed with a literal change, r2 APPROVED. Group C: C1 r1 REJECTED
  (the OT check-floor unit; settled by D-b150-1, the per-world floor), r2 APPROVED; C2a r1 REJECTED (a stale comment),
  literal r2 APPROVED; C2b + H r1 REJECTED, fix round r2 APPROVED; C3 r1 REJECTED test-only (OT === worlds unchecked in
  the test/41 evidence check), literal r2 APPROVED; the test/47 budget re-pin APPROVED.
- Fix (acb9c5b, F144). Every `SOAK_ENGINE=lite-box` main run died before its first verdict ("latency: unclassified world
  method boxCounts"): `config.mjs` `LATENCY_UNTIMED` did not list the untimed `world.boxCounts()` accessor. Now listed;
  `test/97` section 7b classifies every function key of real lite-box worlds. No CI job ran main on lite-box.

### Tests / Docs -- soak: shrink --emit-test standalone repro (R6, b143)

Dev-only (`bench/soak/`, not shipped). No engine change in this unit: Signal.js is untouched, no version bump.
- `shrink --emit-test` (`emit.mjs`, new): besides the harness `shrink-<LANE>-0x<seed>.test.mjs`, a kernel-only
  `shrink-<LANE>-0x<seed>.standalone.test.mjs` (the `.test.mjs` suffix becomes `.standalone.test.mjs`). It is a
  `node:test` file that imports `node:*` and one dynamic `SOAK_KERNEL` module only (an absolute path to a frozen
  Signal.js) and replays the minimal script. Exit 1 reproduces, 0 clean, 2 config (any argument; `SOAK_KERNEL` unset,
  relative, failing to load, or without `createRegistry()`), 3 the kernel threw in the replay. Its teardown always
  asserts `activeNodes` 0 and `activeLinks` 0. It mirrors `adapters/lite-s3.mjs` minus the capacity-echo `stats()` call
  in `open()` (harmless: `stats()` is a pure read); the `emitStandalone` doc comment in `emit.mjs` still says `lite.mjs`
  (a known NIT).
- Which worlds emit (D-b143-1b, maintainer, "Split"): lanes GRAPH / BATCH / NEST / WIE (`EMIT_LANES`) and targets
  O1c / O1e / O5 (by `fails[].oracle`). O6 lanes (REGISTRY / CAPACITY / ERROR) are always refused. A refused world
  exits 2 with `soak: CONFIG -- shrink --emit-test: no standalone test for <key>: <reason>`, reason vocabulary
  lane / target / op / flag / key / kind / value / detail, and `emitted: false`. Precedence: not-reproduced
  (exit 3) > unconfirmed (exit 3) > refused (exit 2) > emitted (exit 1). A key that does not emit leaves no stale
  standalone.
- json gains `emitted`, `standalone` (absolute path or null) and `emitReason` (null or why not); the SHRINK line gains
  ` standalone=<path|->`. Without `--emit-test` the json and stdout are byte-identical.
- Harness `.test.mjs` (D-b143-1a): now runs on `adapters/lite-s3.mjs`, which closes FILLER 106: a CAPACITY shrink
  test no longer crashes with `unmodelled capacity op` (K2: exit 1 on the mutant, 0 on the tree).
- `config.mjs` `parseConfig` `opts.args`: a per-entry whitelist of argv doors (default `['--smoke']`; shrink
  `['--smoke', '--emit-test']`); an empty list, or a repeated or unknown entry, is a `TypeError`; the default error
  message is byte-identical. The parity pin set is 55 files (+ `bench/soak/emit.mjs`).
- Tests: `test/95-soak-emit.test.mjs` (28 rows: argv doors, K1-K4 byte goldens, a 10,000-pair `specToSource`
  differential plus a cond mutant, the refusal matrix, an `END_CHECK_SALT` drift gate) and 2 new `test/41` rows.
  Measured (b143 qa, node v26.8.2, untimed): `npm test` 2811 tests / 2798 pass / 0 fail / 12 skip / 1 todo; torture 0
  B/op. Review r1 REJECTED (2 test-only blockers), r2 APPROVED; qa PASS (a mid-batch O1c + O1e mutant world exits 1,
  the tree 0; the fail-open hunt found none).

### Tests / Docs -- soak: REGISTRY + CAPACITY lanes (R5, b139-b141)

Dev-only (`bench/soak/`, not shipped). No engine change in this unit: Signal.js stays sha256/8 ea0b64d1.
- REGISTRY lane (`lanes/registry.mjs`, LANE_INDEX 10; tree only): registry `destroy()` at the top level and in flight
  (inside `batch()`, an effect body, a computed body). Op `rdestroy {at: top | batch | body | computed}` plus `rbuilt`;
  six new scenarios (destroy-top, destroy-in-flight, destroy-in-batch, destroy-in-body, destroy-in-computed,
  reuse-after-destroy). The lane lands RED BY DESIGN (S3-D3): every in-flight destroy is judged against the O6 "(v)"
  list, and the engine does not throw as contract D2 says it should, so every tree world fail-stops. Each failure
  is explained as DIV-F10 (REGISTRY / O6 / rdestroy matcher; fixBy A6), none unexplained.
- O6 "(v)" (`oracles.mjs` `expectFromThrow`, `lanes/registry.mjs` `REG_EXPECT`): the expect[] list of an in-flight
  destroy is built from `DIV-D2-destroy-throws.expectedThrow` in `divergences.json`, read once at module load. While
  that field is null (until A6) the list is `[EXPECT_NEVER_ENTRY]`, the frozen "never" entry, which absorbs nothing: a
  destroy that returns is `expected-escape-missing`, a destroy that throws an engine error is `escape-<Ctor>` plus
  `expected-escape-missing`. A non-null value must be a plain `{ctor, messagePrefix}` of non-empty strings, else
  `expectFromThrow` throws (fail closed).
- CAPACITY lane (`lanes/capacity.mjs`, LANE_INDEX 12; tree only): the registry capacity edge. Op `cedge {k: node |
  link | ceil, reuse}` fills private nodes / links to the per-world cap, judges the CapacityError with O6 (no new
  sig), then releases every private in the same op (O5 checks the residue at rest). Five new scenarios
  (node-cap-throw, link-cap-throw, link-ceiling-grow, grow-past-initial, reuse-at-edge). Deviation from the plan (TASK
  0): under 'grow' the 33rd node of a maxNodes-32 pool takes `nodePoolCapacity` to 512, not 64, so grow-past-initial
  counts only when `stats().nodePoolCapacity` is >= 2 x the initial `maxNodes`, never a literal 64.
- Generator rule G12 (`gen.mjs`): the CAPACITY lane seeds `Gen.capacity = {maxNodes: 32 | 64, maxLinks: 1x | 2x
  maxNodes, onCapacityExceeded: 'throw' | 'grow'}` and the script carries it as the per-script key `capacity`, which
  `exec.mjs` passes to `adapter.open()`; `lanes/capacity.mjs` checks it against the `W.capacity()` echo. The key is
  absent on every other lane's scripts (`Gen.capacity` is null there), so the 10 old lanes' scripts are
  byte-identical.
- `_mustfail` `soakPatch` (maintainer ruling D-b140-1): an optional `[{file, find, replace}]` on a `run: 'main'`
  control, for mutants of HARNESS files. The run copies bench/soak into a zero-commit scratch repository under
  bench/soak/out, applies each edit there (each `find` exactly once against the original file) and drives that copy's
  main.mjs. A stale (0 matches), multi-match (>= 2) or symlinked target is INVALID (the CLI prints INVALID and exits
  1), never OK and never a MISS: the mutant is not built and nothing is spawned; so is a missing file. A malformed
  field fails validSpec: the CLI refuses the whole selection (`control <name> is malformed`, exit 1) before any
  control runs. T-REG-expectnone (the lane predicts EXPECT_NONE: unexplained O6 escape-TypeError, known=none) and
  T-REG-destroyall (the model keeps the destroyed nodes: O5 node-count, known=none) land through it.
- LEDGER #52 (D-b139-3, OPEN, fixBy A6): `destroy()` inside an effect or computed body with another effect queued in
  the same flush makes the engine throw a `TypeError` (tree Signal.js flushEffects reads `.flags` of a queue slot that
  destroy() cleared). An explained CO-SHAPE of DIV-F10 (O6 escape-TypeError WITH expected-escape-missing, body /
  computed destroys only), not a separate defect; A6 must gate this exact case. No engine change here.
- New `_mustfail` rows: P-REGISTRY-TRIGGERLESS (exit 3, INCONCLUSIVE on exactly four ids), L-REGISTRY-F10 (explained,
  known DIV-F10), T-REG-expectnone, T-REG-destroyall, P-CAP-TREE, T-cov-CAPACITY, T-cap-node, T-cap-link, T-cap-ceiling,
  T-cap-residue.
- Counts moved (measured from the code at this commit): `_mustfail` lists 89 controls (70 short + 19 long; was 79 =
  61 + 18); teeth universe 72 (was 70), CHECKS ids 62 (was 60), GAPS 22 unchanged; SCENARIOS 77 (was 66: +6 REGISTRY, +5
  CAPACITY); divergences.json 28 entries (count unchanged; DIV-F10 rewritten from an empty row into the REGISTRY / O6
  / rdestroy matcher, 3 shapes; DIV-D2-destroy-throws.pending reworded). `LANE_KERNELS` REGISTRY = ['tree'], CAPACITY
  = ['tree'] (D-b139-2). `test/41` (f) exempts `{ERROR: [DIV-F22], REGISTRY: [DIV-F10]}` at both literals plus an
  expiry row (red once DIV-F10 is fixed or absent and the exemption stays; D-b139-1). Tests: new `test/92` (REGISTRY,
  30 tests) and `test/93` (CAPACITY, 29 tests); `test/41` 50, `test/45` 41 (was 38). `registry.mjs` reads
  `divergences.json` directly (an import of `divergences.mjs` closed a TDZ cycle through the `lanes/index` ROSTER).
- Golden digests (`calibration/golden/scripts-1000.json`, test/42): the 10 old lanes identical; 2 new, REGISTRY
  47106932525c46f7... and CAPACITY 23c7fb2f....
- Timed calibration recut (quiet-lock --strict, host QUIET at start: load1 2.85 / baseline 2.21; load1 rose to 6.55
  during the run; 1163 s, 2026-10-29, node v26.8.2, HEAD 5ce2fc4, one run; REGISTRY and CAPACITY on tree only): every
  existing kernel x shape x lane cell is count-identical to the previous cut. REGISTRY smoke 1413 worlds / 60107 ops,
  full 25376 worlds / 1100513 ops, failingWorlds = worlds in both (fail-stop by design, explained DIV-F10), rarest
  required scenario destroy-in-batch 8298 hits. CAPACITY smoke 150 worlds / 61195 ops, full 2706 worlds / 1104049 ops,
  0 failing, rarest required scenario grow-past-initial 23495 hits. Throughput (tree ops/s per cycle, min / median /
  max; REPORTED tier, PRELIMINARY for the tail of the run, gates nothing, no speed claim): REGISTRY 51189 / 52870 /
  53668, CAPACITY 123253 / 126176 / 132032. Evidence: `.handoff/b141-evidence/b3/README.txt`.

### Tests / Docs -- soak: RECYCLE update op rsupd + T-RC-updgen (LEDGER #51 tooth, b137)

Dev-only (`bench/soak/`, not shipped). No engine change in this unit: Signal.js stays sha256/8 ea0b64d1 (the b136 #51 fix).
- RECYCLE gains the op `rsupd {s, v}`: a stale SIGNAL handle's `update(fn)` through the new S3 decorator world method
  `update(h, fn)` (`adapters/lite-s3.mjs`; `contract.mjs` EXT_METHODS.recycle = ['update']; `adapters/lite.mjs` unchanged,
  S3-D1; `config.mjs` LATENCY_UNTIMED gains `update`, 8 S3 extension methods). Generator weight STALE.rsupd 6
  (`lanes/recycle.mjs`). `scenarios.mjs` onRcStale accepts 'upd' on kind s only. No new scenario (D-b136-2: SCENARIOS
  stays 66).
- Oracle: `checkO9Update(label, calls, got)` raises the existing O9 sig stale-write when `fn` was called or the return is
  not undefined (D-b136-1: no new sig, O9 sigs stay 4). `checkO9Write` gains an optional `kind` naming the mismatched kind.
- `divergences.json` DIV-51 (fixedIn b136-#51): the frozen controls headpatched / lite-1.5.2 (and the HEAD aa154b6 tree,
  Signal.js ec6d7156) call `fn` on a stale update; that is explained under the named controls only, never on the tree.
- Maintainer ruling D-b137-1 (2026-10-29): `LANE_KERNELS.RECYCLE` = tree only (was headpatched, lite-1.5.2, tree; OWNER / #48
  precedent). With rsupd the controls fail-stop every RECYCLE world (B1 census 200 / 200 each, all DIV-51; about 6254
  ops vs 81000). P-RC-TREE is the pass control.
- Must-fail control T-RC-updgen: kernel = live Signal.js with the :1998 `sharedUpdate` line swapped back to HEAD's (kernel
  sha256 equals HEAD aa154b6 Signal.js ec6d7156); head `oracle=O9 lane=RECYCLE sig=stale-write known=none`. _mustfail now
  lists 79 controls (61 short + 18 long). teeth.mjs CHECKS lane:RECYCLE / oracle:O9 / sig:O9:stale-write gain it; teeth
  universe 70, CHECKS ids 60, GAPS 22 unchanged. `test/45` (38 tests) now pins the T-RC / T-SC kernel sha8s to the
  parity.json Signal.js pin, no silent skip (FILLER 84).
- Tests: `test/88` gains the checkO9Update matrix (A1), `world.update` on stale signal handles recycled to s / c / e and dead
  (0 calls, undefined, resident unchanged; A2, red on ec6d7156) and a 1e6 stale `world.update` GC row (minor 0, < 0.5 B/op,
  [v]-sink must-fail control; --expose-gc only); its header now says #51 is PINNED.
- FILLERS closed: 76a `lanes/scheduler.mjs` needsCaps + 'recycle' (+ `test/89` row); 76b `test/41` LANE_PINS subset of
  PARITY_FILES; 77 `owner.mjs` / `recycle.mjs` headers; 69 `owner.mjs` `!(cl <= CL_MAX)` + `test/41` literal; 78
  `parity.mjs` hint `npm run soak:parity:update`; 67 `recycle.mjs` b130 probe cite + kind; 73 `test/88` sig title; 84
  `test/45` guard; 88 `llms.txt` stale-handle sentence. 76c needed no edit (the golden-cmp lives only in an evidence script).
- Timed calibration recut (quiet-lock --strict, QUIET: load1 1.23 / baseline 2.21, no busy node, 1079 s, 2026-10-29,
  node v26.8.2, one run; kernels headpatched / lite-1.5.2 / tree, RECYCLE on tree only): RECYCLE tree 2717 full / 150
  smoke worlds, 0 failing, 0 crash; lowest required scenario stale-peek-recycled 67155 full / 3619 smoke (was 80812 /
  4341); every other lane moved no count. Wall time is REPORTED tier: gates nothing, no speed claim.

### Tests / Docs -- torture: scheduler-bench retired (R4b, b135)

Dev-only (`bench/`, not shipped). No engine change: Signal.js sha256/8 ec6d7156 unchanged.
- `bench/torture/scheduler-bench.mjs` retired 2026-10-29 (authority ruling S3-D4): delisted from `run.mjs`, its npm
  script removed from `bench/package.json`, the file moved to the gitignored `archived/`
  (source: `git show f2c2d45:bench/torture/scheduler-bench.mjs`). Absorbed by the soak SCHEDULER lane; coverage table and accepted loss in
  `decisions/0001-soak-design.md` section 16, RETIRED block in `bench/torture/MANIFEST.txt`.
- The torture suite is now 24 scenarios (23 semantic + 1 opt-in soak, `wraparound-torture`). `npm run torture:soak` runs
  0 scenarios by default ("0 passed, 1 skipped, 0 failed", exit 0).
- The lane's queue is synchronous: real microtask timing is witnessed only by `test/05-scheduler.test.mjs`. Accepted
  loss: the ~10 s single-registry aging with 1,508 live real-microtask effects under `grow`.

### Tests / Docs -- soak: SCHEDULER lane + O9 stale-thunk (R4c, b131-b134)

Dev-only (`bench/soak/`, not shipped). No engine change in this rung: Signal.js is the tree kernel sha256/8
ec6d7156; no new engine claim.
- New SCHEDULER lane, the 10th rostered lane (`lanes/scheduler.mjs`; `LANE_INDEX.SCHEDULER` = 8, ROSTER length 10,
  laneSpan stays 12). It drives scheduled effects (`scheduler` option) through a per-world ring of queued thunks with
  a FIFO / LIFO / HOLD delivery policy chosen per seed, ops `screate` / `sdrain` / `swrite` / `sdisp` / `srec`, under
  the G-SC1 effect-spec restriction. The exec ScState hook suspends O1e / O4 for a node with a pending thunk and
  excludes O5 while the effect never ran.
- Oracle O9 gains the sig `stale-thunk` (O9 sigs 3 -> 4; no 5th sig, D-b128-2): a delivery's first outermost effect body
  belongs to another node than the delivered thunk's, or a delivery of a disposed node runs a body (checkStaleThunk),
  or, maintainer ruling D-b132-1, a depth-1 scheduled body runs outside any delivery (checkScheduledBody). exec
  `scClosed()` fails closed after `close()`; a malformed index, -0 or wrong node kind is unmodelled.
- SCENARIOS 58 -> 66. SCHEDULER required 8: thunk-after-dispose, thunk-recycled, pending-write, partial-drain,
  drain-all, hold-retry, fifo-delivery, lifo-delivery (the last two by the observed delivery order, D-b132-1); covOff
  thunk-recycled. Policy collapse has no must-fail row (maintainer D-b133-1): the census lane mutants and the
  `test/89` observed-order rows are its evidence.
- Census (b133) 200 worlds x tree ec6d7156 / headpatched fa2871f0 / rev152: 0 failing. Mutants: dropcall 9cc16933 and
  wedge dbb57692 breach O4 effect-dead 50/50; thunkgen 304984f9 breaches O9 stale-thunk 56/56 FIFO + HOLD worlds (LIFO
  is blind by design); syncrun 542fcf14 breaches O9 stale-thunk 50/50.
- Timed calibration recut (quiet-lock --strict, QUIET: load1 1.94 / baseline 2.21, no busy node, 1088 s, 2026-10-28
  21:48 UTC, Node v26.8.2): SCHEDULER 2684 full / 147 smoke worlds, 0 failing, 0 crash on all 3 kernels; lowest
  required scenario thunk-recycled 80766 full / 4546 smoke. The 9 pre-existing lanes moved no count.
  LANE_KERNELS.SCHEDULER = headpatched, lite-1.5.2, tree. parity.json FILES 51 -> 52 (+ lanes/scheduler.mjs).
  scripts-1000 gains the SCHEDULER digest (9 others byte-identical). REPORTED tier: gates nothing, no speed claim.
- Must-fail controls (7 new): T-SC-dropcall, T-SC-wedge (O4 effect-dead), T-SC-thunkgen, T-SC-syncrun (O9
  stale-thunk), T-cov-SCHEDULER (exit 3, missing=thunk-recycled) and the pass controls P-SC-TREE, P-SC-HP. _mustfail
  now lists 78 controls (60 short + 18 long). teeth.mjs: universe 70, CHECKS ids 60, GAPS 22, NOT_TEETH 11,
  UNREACHABLE 5.
- Tests: new `test/89` (150 rows); `npm test` 2669 tests / 2656 pass / 0 fail / 12 skip / 1 todo (node v26.8.2);
  torture 0 B/op, gc major 0.

### Tests / Docs -- bench: inline-diff (b131)

Dev-only (`bench/inline-diff.mjs`, `npm run inline-diff`; not shipped, never in `npm test` / `verify`). Compares a
FROZEN before build against an after build for one named hot function by the Maglev + TurboFan inlining decisions
(`--trace-turbo-inlining` + `--trace-maglev-inlining`), as a multiset, with a before-vs-before null control; exit 0
SAME / 1 DIFF / 2 NO-VERDICT. Tests: `test/90` (14 rows, canned traces, no V8 spawn). The whole-trace default scope
DIFFs on ANY inlining change in the driver, including node's own ESM loader (isPosixPathSeparator, get pathname): use
`--only-fn` for the callee-side-only view.

### Tests / Docs -- soak: RECYCLE lane + O9 oracle (R4a, b130)

Dev-only (`bench/soak/`, not shipped). No engine change in this rung: Signal.js is the tree kernel sha256/8
ec6d7156; no new engine claim.
- New RECYCLE lane, the 9th rostered lane (`lanes/recycle.mjs`; `LANE_INDEX.RECYCLE` = 11, ROSTER length 9, laneSpan 12). It
  drives stale-handle use after slot recycling with ops `rdisp` / `rsset` / `rsread` / `rsdisp` over a fixed per-world ring of 8
  stale handles. SCENARIOS 52 -> 58 (stale-write-recycled, stale-peek-recycled, stale-read-recycled, stale-dispose-recycled,
  stale-dead-unrecycled, multi-gen; covOff stale-dispose-recycled -> stale-dispose-dead).
- New oracle O9, judged only inside RECYCLE's op handlers, sigs `stale-read` (a stale read / peek returns != undefined),
  `stale-write` (any live signal peek != model, any effect ran, or, maintainer ruling D-b130-1, a live computed the model holds
  CLEAN peeks != model) and `stale-dispose` (activeNodes / activeLinks moved, or a live signal handle reads undefined).
- Census 200 worlds x tree ec6d7156 / headpatched fa2871f0 / rev152 f8dd50f8: 0 failing. Timed calibration recut (QUIET,
  load1 2.58 / baseline 2.21, 1055 s, 2026-10-28T05:51Z); after the B3 r2 `checkCl` fix the committed soak-calibration.json
  was re-cut non-timed with `--import-throughput` of that run (counts identical): RECYCLE 2717 full / 150 smoke worlds, 0
  failing on all 3 kernels; LANE_KERNELS.RECYCLE = headpatched, lite-1.5.2, tree. parity.json FILES 50 -> 51
  (+ lanes/recycle.mjs). REPORTED tier: gates nothing, no speed claim.
- Must-fail controls (5 new): T-RC-setgen, T-RC-readgen, T-RC-dispgen (one-hunk tree mutants of the generation guards: read.set
  Signal.js:2075, sharedSignalPeek :2019, registry dispose(api) :2425; each breaches O9 with its sig), T-cov-RECYCLE (exit 3,
  missing=stale-dispose-recycled) and the pass control P-RC-TREE. _mustfail now lists 71 controls (53 short + 18 long).
  teeth.mjs: universe 68, CHECKS ids 58, GAPS 22, NOT_TEETH 9, UNREACHABLE 5.
- Found on the way: LEDGER #51 (a stale `update(fn)` passes the recycled resident's value to `fn`; OPEN at b129, D-b129-1; FIXED b136, see "### Fixed -- stale update(fn) no longer calls fn" above). Recorded in
  LEDGER #51 (b129); not fixed here. The RECYCLE update op `rsupd` and its control T-RC-updgen landed in b137 (see "soak:
  RECYCLE update op rsupd" above); the lane kernels listed in this entry were narrowed to tree there (D-b137-1).
- Tests: new `test/88` (117 rows); `test/45` 37 tests; `test/54` (b129) CLI hang diagnostic (SIGUSR2 node report with an
  inspector `Debugger.pause` fallback, 120 s ceiling, self-test row with a planted spin and a planted stall). `npm test` 2504
  tests / 2491 pass / 0 fail / 12 skip / 1 todo (node v26.8.2).
- `owner.mjs` cleanup counts now fail closed (`checkCl`: an integer in 0..CL_MAX = 3) instead of `| 0` (FILLER 55);
  `test/87` 48 -> 49 tests (malformed-cl row).

### Tests / Docs -- soak: OWNER lane + OW oracle (R3, b124-b127)

Dev-only (`bench/soak/`, not shipped). No engine change in this rung: Signal.js is the tree kernel sha256/8 ec6d7156
(LEDGER #48, 699b9ef); no new engine claim.
- New OWNER lane, the 8th rostered lane (`lanes/owner.mjs`; `LANE_INDEX.OWNER` = 7, ROSTER length 8). It drives `createRoot` /
  `runWithOwner` / `getOwner` / `onCleanup` ownership with ops `osent` / `oarm` / `orwo` / `oroot` / `odisp` / `opull`.
- New oracle family OW (registered last in ORACLES), sigs `cleanup-order` (FIFO within an owner; every descendant's cleanups
  before its ancestor's; siblings unordered) and `callback-this` (lane callbacks run with `this === undefined`). The cleanup
  COUNT is judged by the sentinel (O1e / O4 / O2); teardown is judged by O5 only.
- Calibrated on the tree kernel only (maintainer ruling D-b124-1). New divergence DIV-48 (kind fix) records the frozen
  controls (headpatched, rev152) running multi-cleanups with `this` = the cleanup array; the tree fixed it in LEDGER #48.
- Timed calibration recut (b126): quiet-lock `run --strict` exit 0, QUIET at launch (load1 3.11, baseline 2.21; load1 7.71
  at the end), 2026-10-28, 1043 s wall (`seconds` in soak-calibration.json), engine ec6d7156,
  Node v26.8.2, Apple M4 Pro, one run. REPORTED tier: it gates nothing and makes no speed claim.
- Must-fail controls (8 new): T-owner-cascade, T-owner-cleanup, T-owner-fifo, T-owner-outin, T-owner-this (tree mutants), the
  pass control P-OWNER-TREE, T-cov-OWNER and P-OWNER-HP (cov-off, exit 3). _mustfail now lists 66 controls (48 short + 18 long).
  teeth.mjs: universe 63, CHECKS ids 53, GAPS 22, NOT_TEETH 8, UNREACHABLE 5.
- Tests: new test/87-soak-owner.test.mjs (48 tests); test/44 DIV-48 rows; test/45 36 tests (teeth q).
- Evidence (REPORTED, no timing claim): OWNER 11 x 100000 on the tree kernel, exit 0, 2706 worlds, 0 failing, all 11 cycle
  boundaries trackerSize 0 / weakAlive 0; host PRELIMINARY (load1 6.39).
- Open FILLER F-OW-TEARDOWN: a `close()` that skips every cleanup is unseen today (teardown is O5-only, the sentinel is silent).

### Tests / Docs -- soak: LIFECYCLE lane + O7 (R2, b110-b112)

Dev-only (`bench/soak/`, not shipped). At b110-b112 `Signal.js` was unchanged (sha256/8 0f75866f) and no engine claim was made; the A5a / A5b entries above change it (sha256/8 2f7974f3).
- New LIFECYCLE lane, the 7th rostered lane (appended last in `lanes/index.mjs` ROSTER; `LANE_INDEX.LIFECYCLE` = 5, HOOK = 6).
  It drives `observeObservers` `onConnect` / `onDisconnect` registrations (ops `lreg` / `loff`, several registrations per
  handle, callbacks that dispose, register, unregister and write) over a GRAPH-vocabulary world with no batch.
- Oracles: the new O7 (phase model, five sigs: `spurious-connect`, `missed-disconnect`,
  `stale-off`, `spurious-disconnect`, `missed-connect`; checked at each fire and at rest),
  run after the existing O7a (fire time, `dead-registration-fire`).
- Generator shapes: L7a (a callback disposes the walk's next source), L7c (a retrack trim whose first `onDisconnect` disposes the
  trim's next link; the one shape whose effect body is not a GRAPH kind: a try-mode `outer` body switched to early exit) and
  L8c (a mirror pair of registrations that off each other).
  No lifecycle callback throws in this rung (a follow-up, R2b, owns throwing callbacks).
- Calibrated on the tree kernel only; LIFECYCLE was exempt in test/41 while DIV-D3 stayed open (the exemption ended with A5a, see the b117-b118 bullet below).
- Divergences: DIV-D3-independent-registrations is now matched on LIFECYCLE; by maintainer ruling (b112) DIV-F7's `fixedIn`
  is set to 0v-#40 (73d6a90) and DIV-F8's to A1.4 (fc1f826): the soak registry's record of the rung after which the tree no
  longer shows the shape; the A1 repair's own entry is "### Fixed -- engine: broadcast fan-out (b215; shape A + shape G)" above.
- Must-fail controls (as of b119; the b111 set was L-LC-preb33, P-LC-TRIGGERLESS, T-LC-dupconn, T-LC-dupdisc, T-LC-dropconn,
  T-LC-dropdisc, T-LC-offgen): L-LC-preb33, the pass control P-LC-tree, T-cov-LIFECYCLE, and the seven T-LC-* tree mutants listed below.
- `soak:parity` pinned 47 files at b111 (+ `lanes/lifecycle.mjs`, `adapters/contract.mjs`) and pins 49 now (+ `controls/prea5/Signal.js`, `Watch.js`; counted from parity.json `files`). The timed calibration recut (b111; one
  run, 2026-10-25, Node v26.8.2, Apple M4 Pro, quiet-lock) took 998 s wall (`seconds` 997 in soak-calibration.json); launched
  QUIET (load1 3.06, baseline 2.21), load1 6.67 at the end. REPORTED tier: it gates nothing and makes no speed claim.
- b117-b118 (A5 follow-ups; dev-only): the LIFECYCLE exemption in test/41 B6 (f) ended with DIV-D3 (exemption set is now
  `{ERROR: [DIV-F22]}`): LIFECYCLE needs full-length tree evidence. divergences.json DIV-D3 `fixedIn` A5a and DIV-F9 `fixedIn` A5b: on the
  tree both now classify null (a regression); the named control kernels still explain them. Frozen control kernel
  `controls/prea5` (767f808, Signal.js 0f75866f) is the fifth control in controls.json. `lifecycle.mjs` `cbOf` fails closed
  (`exec: unmodelled lifecycle op: fire ...`) for a fire of a registration LcState never recorded. New generator arm `lself` (a callback
  that offs itself, or its next sibling), which makes the one-line T-LC-iter mutant (off() clears `reg.next`) reachable. exec.mjs: the
  at-rest O7 counts once per checked registration (was once per op), and a fail raised inside `close()` at teardown is kept as a
  `teardown` failure (before, the reset after close() wiped it).
- b117-b118 must-fail rows: P-LC-TRIGGERLESS is renamed T-cov-LIFECYCLE; new pass control P-LC-tree (the full tree lane, exit 0);
  the T-LC-* rows run P-LC-tree's shape (no `cov-off:lc-two-regs`). T-LC-* now has seven tree mutants: T-LC-dupconn, T-LC-dupdisc,
  T-LC-dropconn, T-LC-dropdisc, T-LC-offlive (off() without its `!reg.live` guard; replaced T-LC-offgen, whose #40 gen-stamp mutant is
  equivalent and is now teeth.mjs UNREACHABLE `lc-off-gen-stamp`), T-LC-merge and T-LC-iter (D-b117-2: first a planned gap, a control
  since b118). Also new: T-A5b (prea5, HOOK smoke, explained DIV-F9) and P-HOOK-TREE (tree, HOOK, PASS); test/75 "A3 HOOK on tree" is
  a pass row since A5b. teeth GAPS: 23 at b116 -> 22 net (+T-LC-iter then -T-LC-iter, -T-A5b); CHECKS ids stay 47; _mustfail controls 58
  (40 short, 18 long); test/45 35 tests (31 at b118, +4 with b119 B5). Counts recomputed from teeth.mjs / _mustfail.mjs as of this entry.
- Soak teeth (b119 B5, A6 follow-ups): L-WRAP-TREE now asserts W2 PASS on the tree (`expect.extra.pass` `['W2']`);
  `wrapJudge` needs >= 1 W2 wrap record, each status PASS, and no BREACH line naming check=W2, else a MISS. `validSpec` allows
  `extra.pass` only on wrap controls and refuses base prefixr outside run wrap. teeth.mjs `audit()` refuses an orphan control
  (`orphan control: <name>`): every _mustfail control is under a CHECKS id or in the new NOT_TEETH allowlist (7 pass / report-only
  controls). P-HOOK-TREE-COVOFF joins CHECKS cause:scenario.
- Measured (REPORTED tier; gates nothing). `npm test`, 2026-10-26 08:01, node v26.8.2, load1 3.17 at launch, untimed: 2295 tests,
  2283 pass, 0 fail, 11 skip, 1 todo (`.handoff/b119-evidence/start/npmtest.log`). Timed calibration recut (one run, node v26.8.2, 12 cores, quiet-lock), 2026-10-26 07:17-07:34, engine
  2f7974f3, exit 0, 1003 s (cut 551 s), launched QUIET (load1 2.45, baseline 2.21); one earlier attempt was refused NOISY (exit 76) and is
  not counted (`.handoff/b118-evidence/recut/recut.log`).
Plan and evidence: `.handoff/PLAN-R2-lifecycle.md` (addenda A1-A4, AD5-AD9); `audit/2026-10-07/verification/SPEC-B.md`
addendum 13.

### Tests / Docs -- LEDGER #43 closed, not an engine bug (b107)

The b101 finding F-b101-1 ("restore re-runs an effect once more than live") was a harness error, not an engine defect: the probe and
test/76's restored `fnsById` bodies called the LIVE registry's `untrack`, which is per-registry, so the restored effect tracked the
read (one extra link; `snapshot()` records it). With the restored registry's `untrack`, run logs and full snapshots equal live after
every write. `Signal.js` is unchanged (sha256/8 0628127b). test/76: the former KNOWN row is now a regression row (restored == live) plus
a cross-registry row (a foreign `untrack` tracks in live and in the restored graph alike). Docs: `llms.txt` and `Signal.d.ts` (JSDoc
only) now say that `fnsById` bodies must call the restored registry's `untrack` / `batch` / `createRoot` / `runWithOwner`. Evidence:
`.handoff/b107-evidence/L43/`.

### Added -- `snapshot()` / `restore()` and FLAG_BOX (bit 7)

`snapshot()` serializes the live graph of a registry to a plain `{ v: 1, gv, nextId, nodes: [...] }` object (one record per live
node: id, kind, flags, value, version, evalVersion, markEpoch, clean, ownerId, ownerPos, deps, subPos); `restore(snap, opts?)` rebuilds it into a FRESH registry
and returns that registry. Both exist top-level (default registry) and per-registry. Types: `Snapshot`,
`SnapshotNode`, `SnapshotNodeKind`, `RestoreOptions` (`fnsById`, `handles`, `config`). Values move by reference
(in-process; no structured clone). Cold paths only: no change to the read / write / flush hot bodies.
- Restore behavior: it rebuilds nodes and links without running any body, keeps the snapshot ids (a re-snapshot
  round-trips), and does not re-fire effects (an effect runs only on the next dependency change). Computeds and
  effects get their body from `opts.fnsById[id]`; a missing one throws `restore: missing fn for id <id>`. A
  computed restores as follows. A dirty computed restores with its recorded deps, value, version, error bit, evalVersion and markEpoch, so a read pulls it exactly as live does: the pull walks its deps and runs the body only if a dep moved past its evalVersion (otherwise the seeded value is a cache hit); when the body runs, a result equal to the seeded value (under Object.is -- a custom `equals` is not captured, so a computed built with one may propagate after restore where the live graph would not) does not propagate. A never-evaluated computed (version 0) is not seeded; its body runs on its first read. A clean
  one restores with its cached value and deps. After restore, the rebuilt graph runs each effect with the same sequence of values, and leaves every node with the same value or error and the same subscriber / owner order, as the live graph would from the same point; this is a gated property (the seeded live fuzz in test/76: 400 graphs x 3 seeds in `npm test`, 4000 x 5 seeds at the A9 close), not a universal law. Limits: cleanup callbacks (`onCleanup`) and a custom `equals` / scheduler are NOT captured, so an effect that registered a cleanup before `snapshot()` has none until its next run (the ORDER of pre-snapshot cleanups is therefore not reproduced); restore copies live state, so it reproduces live as it is now: LEDGER #38 (F6), #41 and #42 are fixed in 1.6.0-dev (FIX-T, "### Fixed -- engine: error semantics" below), so a restored graph's dependency pre-walk no longer rethrows a cached error either, leaving an error state is a change in it too, and a restored dep cycle throws CycleError. A malformed snapshot, a duplicate id, a dangling dep id (on any
  record, dirty and never-read computeds included) or owner id all throw before the registry is returned.
- Input law: restore() validates the whole snapshot before building anything: ids must be positive integers <= 0x3FFFFFFF (2^30 - 1) and unique; dep ids and ownerIds must be positive integers <= 0x3FFFFFFF that resolve to a record id; versions and flags must be int32; the snapshot's `gv`, `nextId` and every record's `evalVersion` / `markEpoch` are required and must be int32 (a missing or non-int32 one throws a TypeError before anything is built); `gv` is never 0, `nextId` may be any 32-bit integer, even at or below a restored id (live's counter wraps), and restore continues ids from it exactly, an effect's `evalVersion` is never 0, a signal's `evalVersion` and `markEpoch` are 0, `clean` must equal (`evalVersion !== 0` and `markEpoch` not modularly ahead of `evalVersion`), and a computed has `evalVersion` 0 exactly when its `version` is 0 (negative stamps after an int32 wrap and any stamp-vs-`gv` order are NOT refused: live reaches them); a signal is never owned; deps must be an array; a null / non-object record throws a named TypeError. Snapshots carry live node ids, so a snapshot holding any node id past 0x3FFFFFFF (a node created after the registry's first 2^30 - 1, including in a registry restored at the cap that then grew) snapshots fine but restore() refuses it -- fail closed, by design (D-F); once those nodes are disposed, a NEW snapshot of that registry restores again (the old snapshot still holds the id and stays refused). Options must be a plain object with own keys fnsById / handles / config only -- an unknown key throws with a did-you-mean hint; bodies are looked up only as own properties of fnsById. Rejected structures: a signal with deps, an effect as a dep source, a signal as owner, a self owner, owner cycles, and a dep id missing from the snapshot on any record (dirty and never-read computeds included). opts.handles is filled only after the rebuild succeeds; a failed restore leaves it untouched. A snapshot taken after a registry's node-id counter wrapped (ids <= 0) is rejected (fail closed). A dep cycle among clean computeds is NOT refused: live can emit one (a computed whose body catches a CycleError from a partner), and the restored graph reproduces live exactly, including live's own CycleError ("CycleError: Circular dependency detected.") on the next read after a write to a dep (LEDGER #42, fixed in FIX-T; residual: a pool larger than the pre-walk stack limit still overflows the stack with a RangeError first).
- D-L / D-M / D-O -- clock, next id and stamps: the snapshot gains `gv` (the registry clock) and `nextId` (the next node id),
  and every record gains `evalVersion` and `markEpoch` (int32 numbers). All four are required (a missing or non-int32 one
  throws a TypeError before anything is built; `v: 1` is unchanged, the format is unshipped). restore() sets the clock to `gv`
  and the next id to `nextId` exactly, and copies each computed's and effect's `evalVersion` / `markEpoch`; a seeded dirty
  computed copies its recorded stamps too (it no longer restores with `evalVersion` 0 behind a one-shot body wrapper).
  Relations refused: `gv` 0; an effect `evalVersion` 0; a signal `evalVersion` or `markEpoch` not 0; `clean` inconsistent with
  (`evalVersion !== 0` and `markEpoch` not modularly ahead of `evalVersion`); a computed whose `evalVersion` 0-ness differs
  from its `version` 0-ness. Negative stamps after an int32 wrap and any stamp-vs-`gv` order are not refused (live reaches
  them). The snapshot records the registry clock (`gv`), the next node id (`nextId`) and every node's `evalVersion` / `markEpoch`, and restore copies them (the clock and next id exactly), so every freshness check in a restored graph answers as live's does (within the limits above): a restored effect no longer re-fires where live would not, and one that absorbed its own write is still due its re-run. The LIVE 2^31 dormancy band (the 32-bit version wrap) is unchanged and a restore reproduces it; the old restore-only wrap re-fire is gone.
- D-N -- restore() no longer refuses a dep cycle among clean computeds: live can emit one (a computed whose body catches a
  CycleError from a partner), so the old refusal rejected a snapshot live itself produced. The restored graph reproduces live
  exactly, including live's behavior since FIX-T: the next read after a write to a dep throws CycleError ("CycleError:
  Circular dependency detected.") in live and in the restored graph alike (LEDGER #42, fixed; residual: a pool larger than the
  pre-walk stack limit still overflows the stack with a RangeError first).
- D-A -- FLAG_BOX: `signalBox` / `computedBox` nodes now carry bit 7 (128) in their node flags, so the
  `onGraphMutation` op 1 (node-create) and op 2 (node-dispose) flags for them are 160 (signalBox) and 129
  (computedBox); callable signal / computed / effect stay 32 / 1 / 2. A listener that matched box flags as 32 / 1
  must accept 160 / 129.
- D-B -- `snapshot()` throws `[lite-signal] snapshot: graph not settled` while a flush is running, inside a batch,
  or while ANY body is running -- including a body under `untrack()`, `createRoot()` or `runWithOwner()` -- and (D-B2) inside an `onCleanup` during a dispose or its owner cascade (`destroy()` runs no cleanups) with `(dispose in progress)`, inside an `onGraphMutation` listener with `(onGraphMutation listener running)`, and (D-D2) while any effect has a pending scheduled run (queued, or its first scheduled run not yet executed) with `(scheduled effect run pending)`, so no pending run is lost silently.
- D-C -- `restore()` without `opts.config` sizes the fresh registry `maxNodes = max(1.5N + 16, 1024)` and
  `maxLinks = max(1.5L + 16, 4 x maxNodes)` (N nodes, L dep edges in the snapshot). The source registry's
  `onCapacityExceeded` and `maxFlushPasses` are not carried; pass `opts.config` to set them (an explicit
  config wins outright).
- D-D -- not captured: custom `equals` (a restored signal or computed uses `Object.is`), effect schedulers (a restored effect
  runs synchronously unless re-created with a scheduler), `onCleanup` registrations, and lifecycle /
  `onGraphMutation` listeners.
- Tests: `test/76-snapshot.test.mjs`.
- D-J -- `subPos` + `ownerPos`: every `snapshot()` record gains `subPos: number[]` (parallel to `deps`; `subPos[j]` is dep
  link j's position in its source's subscriber list; `[]` for a signal) and `ownerPos: number` (position in the owner's
  child list, 0 = newest child, the one `forEachOwned` visits first; `-1` when `ownerId` is null). Both are REQUIRED:
  a snapshot without `subPos` / `ownerPos` is refused. `restore()` validates both before building anything (TypeError,
  `[lite-signal] restore:` prefix): `subPos` missing, not an array, length != `deps.length`, an element not an int >= 0,
  or per source not a permutation of 0..n-1; `ownerPos` missing, not an int >= -1, not `-1` exactly when `ownerId` is
  null, `-1` on an owned record, or per owner not a permutation of 0..n-1. It then places every subscriber link at its
  recorded position and each owner's children in recorded order, so each source's subscriber order and each owner's
  child order round-trip. Fixed with it: a duplicate read (`[s, C, s]`) is kept (restore dropped the second link), and a
  child created into a reused pool slot is restored in the right owner-child position (it was restored in the wrong
  order). Cleanup callbacks are still not captured. `v: 1` is unchanged (the format is unshipped).

### Changed -- soak latency lane refuses an unreadable parameter list (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/latency.mjs (re-pinned in parity.json, still 40
files), test/71, test/46, and comment-only changes in bench/soak/_mustfail.mjs and teeth.mjs.
Closing run (quiet-lock, Node v26.8.2, 1-min load 3.12-3.19, 2.22 after): npm run verify exit 0; npm test 1860 / 1846
pass / 0 fail / 7 skip / 7 todo; torture GATE ok (alloc=0 B/op, retention=0/966); soak:parity OK 40.
- arm()'s paramsHidden() now accepts a world method only when its parameter-list head (the source up to the first
  `)` or `=>`) holds nothing but identifier characters, whitespace, `,`, `(`, `{`, `}`, `:` (SAFE_HEAD). Any other
  character refuses it as "a rest, default or unreadable parameter list (...)": a computed or string key (whose `)`
  can precede the list's own `)`), a comment, a default `=`, a rest `...`. Fail-closed by construction: array-
  destructure parameters and generators are refused too (no adapter uses them). The 15 lite adapter world methods
  are all still accepted. Cold path only: arm(), once per armed open per new function, never per timed call.
- test/71 29 -> 36: 5 refusal rows (computed key, comment, no-space `async[k]`, string key `')'`, computed key in
  a destructuring parameter), each red on the earlier patch or the base, plus 2 over-refusal guards.
  test/46 249 -> 250: an UPPER-case `<SHA7>-<SHA7>` pair dir row for the M3 tree twin (fails with
  inPairDir's toLowerCase() removed).

### Changed -- soak must-fail control T-flushdrop; retired torture scenarios graph-fuzzer and torture-soak (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/_mustfail.mjs, teeth.mjs, test/45, and
bench/torture (run.mjs, MANIFEST.txt, README.md, two scenario files deleted), bench/package.json, bench/README.md,
README.md (two runnable command lines). No PARITY_FILES or calibration-pinned file touched (no re-pin, no recut).
Closing run (quiet-lock, Node v26.8.2, 1-min load 1.31-2.66): npm run verify exit 0; npm test 1852 / 1838 pass /
0 fail / 7 skip / 7 todo; torture GATE ok (alloc=0 B/op, retention=0/966); soak:parity OK 40.
- T-flushdrop (new control, 41st; headpatched GRAPH --smoke): a patch at the flushEffects inner loop skips every 64th
  flushed effect (FLAG_QUEUED cleared, one-off drop). Expected exit 1 with O4 GRAPH effect-dead + O1 GRAPH
  effect-stale; red 3/3 with identical heads, about 2 s. The revert, a never-drop patch and a drop-then-execute patch
  all MISS. Limit: the drop counter is process-global, so the O1 head depends on flush phase; a GRAPH op-mix change
  may drop it and the control then MISSes (fails loud, never a silent pass).
- Retirement: run.mjs SCENARIOS 26 -> 24; graph-fuzzer.mjs and torture-soak.mjs deleted (absorbed by the bench/soak
  GRAPH lane; the MANIFEST RETIRED block records the absorbed-by map and `git show 1dea069:` blobs 8c4b5f8f /
  f8494263). The control went in first so the GRAPH lane's coverage was proven before the deletion.
- Accepted loss: single-registry aging (the long one-registry run torture-soak did), see the MANIFEST RETIRED block.
- Coverage note: scheduler-bench's high-water witness is NOT mutant-proven against deferred-sever (a sever mutant
  does not trip it: links 7823 / 13008); the deferred-sever mutant was run on torture-soak. Coverage of deferred
  sever now rests on soak T-sever / O5.

### Added -- soak:report --html / --baseline and an every-cycle rss check (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/SoakReport.mjs, anatomy.mjs, baseline.mjs
(comments), latency.mjs, main.mjs, report-html.mjs, parity.mjs / parity.json, plus test/46, 50, 71, 72.
Closing run (quiet-lock, Node v26.8.2, 1-min load 4.71-2.02, noisy host): npm run verify exit 0; npm test 1851 /
1837 pass / 0 fail / 7 skip / 7 todo; torture GATE ok (alloc=0 B/op, retention=0/966); soak:parity OK 40.
- soak:report <stream> [--html <out>] [--baseline <stream>]: --html writes a self-contained page for every outcome
  (a write error is CONFIG, exit 2). --baseline judges the base stream only when the head is consistent; an
  inconsistent base is REFUSED and an incomparable pair INCOMPATIBLE (both exit 2); the
  exit is max(head, baseline). On a short stream (OPS_MIN) the baseline line reads NOTE (p99-unmeasured per latency
  class), not PASS. The baseline thresholds (+2 MB late heap, -15% throughput, +25% p99) live in baseline.mjs and
  are REPORTED-tier: unverified against a real same-code release pair.
- New INTEGRITY checks: every-cycle rss values (warm-up included; samples === ceil(worlds / stride), stride re-derived
  by the exported rssStride), an anatomy.worlds upper bound, and the tree twin of M3 (`<sha7>-<sha7>` dir).
- report-html: a markDedupe sparkline. The latency lane rejects world methods with a rest or default parameter
  (Function.length hides them); openAnatomy ignores an inherited `source`, and an rmSync failure is an UNAVAILABLE lane.
- Parity pins 38 -> 40 (main, SoakReport, latency, anatomy re-pinned; report-html and baseline added). npm test
  +33 (1818 -> 1851); no-flag SoakReport output is byte-identical to HEAD on 8 streams.

### Added -- soak T-mark must-fail control and the NOTE spec kind (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/_mustfail.mjs, config.mjs, main.mjs, teeth.mjs,
parity.json, plus test/45 and the new test/73.
Closing run (quiet-lock, Node v26.8.2, 1-min load 2.71-2.67, noisy host): npm run verify exit 0; npm test 1818 /
1804 pass / 0 fail / 7 skip / 7 todo; torture GATE ok (alloc=0 B/op, retention=0/966); soak:parity OK 38.
- T-mark (new control, 40th; base tree, GRAPH --smoke): two patches on the live markDownstream turn the markEpoch
  dedupe off. The shape lane's markDedupe reads 1.000 on the mutant against 0.880-0.918 on the head (3 smoke
  cycles each); the control is judged by a NOTE spec (`shape[GRAPH] markDedupe>=`), not a BREACH.
- NOTE spec kind: main.mjs prints a report-only `soak: NOTE -- shape[<LANE>] markDedupe=<x.xxx|null> cycle=<c>
  worlds=<n>` line per non-null anatomy cycle; _mustfail judges a NOTE spec over every selected line, with the count
  equal to the lane's cycle records. config.mjs MARK_DEDUPE_NOTE = 0.99 (in the stream header gates block).
  teeth GAPS 24 -> 23.
- test/73 (9 tests): head GRAPH markDedupe 0.873 (71529 stamps / 81913 edges) < 0.99; the control's patches 1.000;
  a patches [] control must-fail.
- Parity pins stay 38 (main.mjs and config.mjs re-pinned only).

### Added -- soak report-only anatomy lane (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/anatomy.mjs (new), adapters/lite.mjs,
SoakReport.mjs, gates.mjs, main.mjs, parity.mjs / parity.json, calibration/soak-calibration.json (recut), plus test/40,
42, 46 and the new test/72.
Closing run (quiet-lock, Node v26.8.2, 1-min load 4.84-3.05, noisy host): npm run verify exit 0; npm test 1809 /
1795 pass / 0 fail / 7 skip / 7 todo; torture GATE ok (alloc=0 B/op, retention=0/966); soak:parity OK 38.
- anatomy.mjs: the resolved kernel instrumented with harness/visit-anchors into a temp copy; shape worlds
  (w % 16 = 0) are re-run on that shadow engine. Cycle key `anatomy` {worlds, counts, markDedupe} | null, validated
  by SoakReport. A divergent, overflowed or unavailable shadow gives null plus a NOTE, never 0. openAnatomy never
  throws for an unavailable lane (a foreign __VISIT__ or a sha mismatch is refused). adapters/lite.mjs gains
  liteAdapterFor(kernel).
- Transparency: per-cycle worlds..weakAlive deepStrictEqual to before, 15/15 cycles, default and SOAK_SEED=1.
  opsPerSec before -> after (REPORTED, PRELIMINARY, one run each): GRAPH -4.2..-5.0%, BATCH -4.4..-5.4%, ERROR
  -2.1..-11.1%, NEST -5.4..-5.9%, WIE -4.2..-6.1% (the shadow re-run of 1 world in 16).
- Calibration recut (adapters/lite.mjs pin only; every deterministic count identical); throughput is imported from
  the 2026-10-19 timed run and the kernels' throughput reads PENDING. Parity pins 36 -> 38. npm test +32
  (1777 -> 1809).

### Added -- soak report-only latency lane; devDependency @zakkster/lite-sketch 1.2.0 (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/latency.mjs (new), config.mjs, gates.mjs,
main.mjs, SoakReport.mjs, parity.mjs / parity.json, package.json (devDependencies), package-lock.json, plus test/40,
42, 46 and the new test/71. package.json `dependencies` stays empty; bench/ is not in files[].
Closing run (quiet-lock, Node v26.8.2, 1-min load 3.25-4.82, noisy host): npm run verify exit 0; npm test 1777 /
1763 pass / 0 fail / 7 skip / 7 todo; torture GATE ok (alloc=0 B/op, retention=0/966); soak:parity OK 36.
- package.json devDependencies += "@zakkster/lite-sketch": "1.2.0" (exact); the lockfile diff is the lite-sketch
  entries only. A missing or wrong-version lite-sketch exits 2 (CONFIG) before any record is written.
- latency.mjs: one DDSketch (alpha 0.01) per world method, armed on worlds w % 16 = 8, returning calls only; cycle key
  `latency` {n, p50Ns, p99Ns, belowFloor} per method, validated by SoakReport; a 0 or NaN quantile is null. An
  unclassified function key or a method with length > 2 is a TypeError (fail closed). Report-only, gates nothing.
- config.mjs SKETCH_ALPHA 0.01, LATENCY_METHODS (12), LATENCY_UNTIMED (3) enter the stream header gates block, so a
  pre-b85 stream is refused by the new SoakReport (gates-block mismatch; expected). Parity pins 35 -> 36.
- npm test +29 (1748 -> 1777): test/71 17 (64-seed transparency over GRAPH / BATCH / ERROR / NEST; GC slope
  -0.0000622 B/op against a 32.0 B/op transient control), test/46 12.

### Added -- soak teeth: L-NW-hp-zero, the end-to-end NEARWRAP control (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/_mustfail.mjs, teeth.mjs, plus test/45 and
test/48. No PARITY_FILES or calibration-pinned file touched (no re-pin, no recut).
Closing run (quiet-lock, Node v26.8.2, 1-min load 2.76-2.46): npm run verify exit 0; npm test 1748 / 1734 pass /
0 fail / 7 skip / 7 todo; torture GATE ok (alloc=0 B/op, retention=0/966).
- L-NW-hp-zero (new long control, 39th; headpatched + SOAK_NEARWRAP=zero:8, GRAPH x 11 at 20000 ops): the first
  end-to-end NEARWRAP tooth and a second lane:GRAPH control (teeth CHECKS lane:GRAPH = [T-sever, L-NW-hp-zero]).
  headpatched's globalVersion bump has no 0-skip (F29), so globalVersion reaches 0 and O1 / O2 / O4 fire: exit 1,
  4 known=none GRAPH heads (O1 computed-mismatch, O1 effect-stale, O2 glitch, O4 effect-dead), 2/2. With the 0-skip
  patched in, the same run is clean (exit 0, 0 BREACH). The spec is keyed on `oracle=O1 lane=GRAPH`, not known= / sig=.
- teeth.mjs: T-A3b / T-A7a / T-A7b note NEARWRAP; totals-e2e no longer waits on NEARWRAP.
- test/45 "teeth n" (+1) and test/48 literal counter-rewrite pins (+1): npm test +2 (1746 -> 1748).
- A drafted second control, L-NW-rebase (clampSweep no-op'd, sign:8), was NOT red (0/3) and was dropped.

### Fixed -- soak:report accepts a NEARWRAP kernel only on verified sha256 (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/SoakReport.mjs only (checkNearwrapKernel,
checkHeader), plus test/46.
- Before: a SOAK_KERNEL + SOAK_NEARWRAP stream failed `INTEGRITY -- control` (the derived
  bench/soak/out/nearwrap/<d7>-<w7>/ kernel is not the SOAK_KERNEL value), so it never reached
  `NOT A RELEASE SOAK -- nearwrap` -- unless that value was a bare `Signal.js` (`./Signal.js`, `../Signal.js`): the
  suffix fallback matched every derived path and the base was never hashed.
- Now (every NEARWRAP stream): derivedSha256 must equal kernel.files[0].sha256, and the kernel files must be the
  derived pair <d7>-<w7>/{Signal,Watch}.js. On an override, additionally: the SOAK_KERNEL file and its sibling
  Watch.js are re-hashed on the reporting host -- baseSha256 must equal the base's sha256 (of its utf8 text, as
  nearwrap.mjs records it) and kernel.files[1].sha256 the sibling Watch.js (the derived Watch.js is a byte copy); a
  base or sibling Watch.js that does not resolve, or is not a regular file, is refused (fail closed). Each failure
  is its own `INTEGRITY -- control` message.
- Residual: derive(base) is never re-run, so the derived pair is self-reported; a TREE NEARWRAP run's baseSha256 and
  derived Watch.js sha256 are self-reported. Harmless: a nearwrap stream is always refused.
- Measured (1 run, quiet-lock, load 2.93 -> 2.77, 7 s): the b82 D-B8 spawn (headpatched scratch kernel +
  SOAK_NEARWRAP=zero:8, GRAPH x 11) now reports `NOT A RELEASE SOAK -- nearwrap: zero:8` (was INTEGRITY), verdict
  FAIL (consistent) from 4 known=none GRAPH BREACHes (O1 computed-mismatch, O1 effect-stale, O2 glitch, O4
  effect-dead).
- SoakReport.mjs is parity-pinned: parity.json re-pinned (35 files, SoakReport line only); not calibration-PINNED,
  no recut. test/46 200 -> 210 tests (+10): the honest SOAK_KERNEL + NEARWRAP stream; 7 must-fail rows (M1, M2,
  M4-M7, M9: one per new check, the unresolvable one three ways -- missing, FIFO base, FIFO sibling Watch.js); M3,
  the plain override rule on the derived path (green on HEAD by design); M8, an honest non-UTF-8 base that must be
  accepted (red on the raw-byte hash). Two older rows retargeted.

### Changed -- soak teeth: L-T-graveyard, L-T-rss sized (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); the must-fail battery only (bench/soak/_mustfail.mjs,
teeth.mjs, test/45); no parity-pinned or calibration-pinned file touched.
Closing run (quiet-lock, Node v26.8.2, 1-min load 1.85-2.75): npm run verify exit 0; npm test 1736 / 1722 pass /
0 fail / 7 skip / 7 todo; torture GATE ok (alloc=0 B/op, retention=0/966).
- L-T-graveyard (new control, 38th; headpatched GRAPH 11 x DEFAULT_OPS): freeLink keeps released links in a global
  graveyard instead of the free list (activeLinks still decremented). It is gate:heap's second tooth
  (teeth.mjs CHECKS gate:heap = [L-T-leak, L-T-graveyard]). Measured, 1 run: exit 1, gate=heap lane=GRAPH, early
  33.981 / late 64.837 MB vs limit 39.379 MB = 1.65x; the rss gate passed in that run. Not every release goes through
  that push: the disposeNodeInner sub-walk recycles about 1% inline (probe: 770 of 71917).
- L-T-rss starts late: no retention through registry (WARMUP_CYCLES + GATE_N) x RSS_WORLDS_CEIL 240 = 1440, then it
  retains Buffer.allocUnsafeSlow(1572864) (1.5 MB) per registry. Measured, 1 run each: 1.5 MB tripped gate=heap
  then gate=rss, band 544.969 MB, late 1775.813 MB vs limit 969.696 MB = 1.83x; a 512 KB size MISSed (late 911.438
  vs limit 953.017 MB = 0.96x).
- test/45 +2 (25 tests): the graveyard kernel equals the base with exactly the freeLink push replaced; L-T-rss
  window bounds, one patch, buffer >= 1.5 MB.
- Honest-control check: 12 controls OK / 0 MISS, and no gate=rss line in any child stream. RssSampler: 1e6 pushes,
  stored count max 255, 0 B/op.

### Changed -- soak hard `rss` drift gate (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); soak harness only, no calibration-pinned file touched
(no recut).
Closing run (quiet-lock, Node v26.8.2, load 2.8-9.3 shared host): npm test 1734 / 1720 pass / 0 fail / 7 skip /
7 todo; torture GATE ok (alloc=0 B/op, retention=0/966). npm run verify was PENDING at that commit.
- Rule (gates.mjs rssRule :207): FAIL when !(late <= limit), limit = band x RSS_RATIO 1.75 + RSS_SLACK_MB 16
  (config.mjs :83-84), so NaN fails closed. Kind fail, teeth L-T-rss (gates.mjs :361).
- Window (gates.mjs rssWindows :480): band = median of the first GATE_N post-warm-up per-cycle rss.p95MB values;
  late = p95 of the last min(max(1, floor(post / 4)), RSS_BUF) post-warm-up cycles. Below 2 x GATE_N post cycles the
  gate is INCONCLUSIVE (cause post-cycles, shared with heap); a smoke run is SMOKE.
- Output: BREACH line `soak: BREACH gate=rss lane=<L> detail=late=...MB > limit=...MB (band=...)` (main.mjs :330);
  drift.rss {band, late, limit, status} beside drift.heap (gates.mjs :634). LaneGates reads rec.rss once; a
  non-finite or negative p95MB throws GateInputError (gates.mjs :559-561); warm-up cycles' rss is not read (:555).
- New cycle key `rss` {samples, p95MB, maxMB, stride}, between memory and boundary: one RssSampler per run, reset
  per lane-cycle, fed process.memoryUsage.rss() at every world end (main.mjs :14-16, :363). config.mjs RSS_BUF 256
  (the sampler capacity and the late-window cap); SCHEMA_VERSION stays 2.
- SoakReport key tables know `rss` (SoakReport.mjs :121, :131): an older SoakReport refuses a stream carrying it
  (unknown-key "rss"; SoakReport.mjs :191).
- parity.json pins 35 files (+ bench/soak/rss.mjs); L-T-rss is the new teeth control (CHECKS gate:rss).
- Review: r1 REJECTED (test-only), r2 APPROVED; 400-lane seeded oracle 0 mismatches.

### Changed -- soak calibrate.mjs D7 at cut time; FAIL_CAP census (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); bench/soak/calibration/calibrate.mjs (a cold tool: not
parity-pinned, not calibration-PINNED, so no recut) and one new test only.
Closing run (quiet-lock, Node v26.8.2, load 1.89 -> 7.37): npm test 1727 / 1713 pass / 0 fail / 7 skip / 7 todo;
torture GATE ok (alloc=0 B/op, k=0B/batch,0B/batch K=1,1, retention=0/966).
- calibrate.mjs `--write`: for a lane-only kernel (tree) the cut now dies before writing unless the new pure export
  laneOnlyProblems(k, res, parity) is empty -- test/41's D7 rule at cut time: res.kernel is kernelPath(k), the files
  are exactly [Signal.js, Watch.js] of that kernel, and each sha256 is a string equal to an OWN parity.json entry
  (null is not a sha). Before, a sha-less entry for an unlisted path, a wrong kernel, and extra / missing / reordered
  files passed, as did a string files (for-of walked its characters); any other non-array files threw a TypeError.
- calibrate.mjs gitHead: provenance gitDirty keeps byte 0 of each `git status --porcelain` line (new export
  porcelainLines; the old whole-output trim() turned line 0's ' M' into 'M'; one trailing CR is stripped per line).
  soak-calibration.json shows it only after the next recut.
- new test/70-calibrate-d7.test.mjs (19 rows): the D7 rule on GOOD and hostile inputs, a live 1-cycle x 1-op child
  whose real output passes, porcelain parsing, and a static row pinning both call sites (the die in the cut loop and
  gitHead's use of porcelainLines).
- FAIL_CAP census (a long-open item, now closed): FAIL_CAP (config.mjs, 16) caps only the stored failure records per
  cycle; every failing world still reaches the BREACH log. Witness: the full L- battery (12 controls, full length)
  run twice in scratch copies of HEAD, FAIL_CAP 16 vs 1e9 -- 12/12 OK both times, identical BREACH keys in every
  control; in the 5 controls where the cap bit (259 to 3485 failing worlds per cycle) the BREACH streams were
  byte-identical; the 3 other differences were measured values only (heap MB, wrap W5 bop / pre) in controls with no
  failing worlds. Wall time 793 s / 776 s per battery (load 3.62 -> 1.73 / 1.73 -> 1.05). Only BreachLog's dedup
  (one line per oracle family / lane / sig / known) can hide a head, by design.

### Changed -- small sweep: test/torture, test/41, 42, 66, 69 and soak gates.mjs NITs (dev-only, not shipped)

Engine unchanged (Signal.js d07e0b17, Watch.js 065f21bd); test harness, bench/soak/gates.mjs and its parity pin only.
Closing run (quiet-lock, Node v26.8.2, load 1.46 -> 8.44): npm test 1708 / 1694 pass / 0 fail / 7 skip / 7 todo;
torture GATE ok (alloc=0 B/op, k=0B/batch,0B/batch K=1,1, retention=0/966).
- test: torture k label prints fail(unmeasured) for any non-finite Dlo (was fail(Dlo=NaNB)); test/69 own-min-loop
  wiring check reads only the alRead / qsRead bodies and fails closed when either is missing; blind-spot comments
  say "each dipping by >= the retainer's per-batch bytes".
- test/66: the WIE generated row pins the exact scenario-counter map of its 200 worlds (cut at HEAD; re-cut on a
  gen/exec/scenarios/engine change); new W1 row notSignal2 (effect target) is a second killer of the dropped
  not-a-signal check.
- soak gates: boundaryState reads trackerSize / weakAlive once each, and LaneGates.push reads rec.cycle and
  rec.memory at most once each, so a record getter cannot change the verdict between reads; gates.mjs re-pinned in
  parity.json; new test/42 read-once row.
- test/41 calibrationProblems: the (f) exemption check compares exempt.ERROR element by element (a toJSON
  spoof is red); a kernel file shaOf cannot read is red even with sha256 null, and files [null] is a (p) line; every
  bound cell's cycles must equal cut.cycles / cut.smokeCycles.
- test/69 also fails closed on an alRead / qsRead body holding a quote, backtick or slash (a } in a string cannot cut
  it short); the test/41 D7 lane-only loop object-guards each files entry, a null sha256 is red (row tree files [null]).

### Changed -- test/torture.mjs slope lanes: 2nd-smallest odd batch (dev-only, not shipped)

In the b77 closing npm test the test/64 aset must-fail row went red: the mutant exited 1 only via the untrack lane,
while the set lane false-passed at k=640B/batch (GATE K=1,3). The old rule (Dhi = min odd batch, pass iff Dhi <= Dlo)
let ONE odd batch that dipped to the even floor pass a retainer (one object per 1000 read.set calls); the b74 note had
flagged the hole ("A dip on ONE odd batch masks a retainer up to its size"). The verdict now lives in a new pure cold
module test/torture-judge.mjs (`judgeSlope`, `SLOPE_ORD` = 2) used by the set, untrack and QS slope lanes: Dlo = min
even batch, Dhi = 2nd-smallest odd batch, pass iff Dhi <= Dlo. A new-rule pass is always an old-rule pass; no single bad
batch (odd dip, odd spike, even spike, even dip) passes a retainer. Remaining blind spots: two odd dips in one attempt,
each dipping by >= the retainer's per-batch bytes; plus the unchanged ones (a spike on every measured even batch, a
retainer slower than ~1 per 1e5 steps, per-batch / per-GC retention, young-dying allocations). The detection floor is
still 1 per 1e5 steps. The QS control (min paired difference >= 1280 B) is unchanged. Hot wrappers are byte-identical.

The judge also fails closed on a non-finite, negative or non-number batch entry (the old inline judge passed NaN, -16,
'0' and undefined slots; found by the b78 golden vectors). Trade-off: a pass now needs two clean odd batches, so a noisy
live attempt can go red where the old rule passed (pinned vector C1); attempts K=3 are unchanged; false-red rate under
load, b78 census (K=10 runs of test/64, Node v26.8.2, load 2.3-3.9): the live row passed 10/10 on its first attempt
(K=1,1), aset and aun failed 10/10 with their own fail lines; not yet measured at the b77 load (3.3 -> 6.5 during the
run). Tests: new test/69-torture-judge.test.mjs (13 tests: golden old-rule literals from HEAD, new-rule verdicts, the
b77 teeth vector V1 (old PASS / new FAIL), fail-closed rows, and a wiring row pinning the counter conjunction, the 3
pass sites and no pass override); test/64 copies the judge into each mutant tree and prints its sha8. npm test (b78
closing run): 1705 tests / 1691 pass / 0 fail / 7 skip / 7 todo.

### Fixed -- engine (F5, DIV-F5; LEDGER #36 F-MB)

A batch revert restored the pre-batch version even after a reactive body had observed the intermediate value (pre-existing
since 1.2.0, in the signal set path and the box set path). Four observable shapes: (1) a computed re-evaluated mid-batch
kept the intermediate value after the revert; (2) a reader created before the batch re-ran at close and read it stale
(glitch); (3) an effect created mid-batch read the intermediate on its first run and never re-ran after the revert; (4) a
mid-batch re-evaluation dropped a conditional dependency and the revert then hid a later write to the dropped source
(effect dead).

Fix (first landed 0628127b -> 0f75866f; rule as re-based by AUD-E2): inside `batch()`, setting a signal back to its pre-batch value (under its `equals`)
restores the old version and fires nothing ONLY IF no direct subscriber is mid-run and none was evaluated since that
signal's first write in the batch; otherwise the set back is a normal write (downstream re-runs and sees the reverted value).
A node gains a `preBatchEvals` capture at its first batch write.

AUD-E2 / E2b (D-AUD-3, D-AUD-4; Signal.js e26168ce) re-based the check; the rule above is the current one. The hot body-run
counter `evalCount` is gone (0 occurrences in Signal.js): `preBatchEvals` now captures `globalVersion`, and the check runs
at revert time in the cold `revertBlocked(node)`, which `read.set` / `boxSet` call only after a set back that equals the
capture. It walks the node's direct subscribers: blocked iff one is `FLAG_COMPUTING` or its `evalVersion` is past the capture
(an int32 serial compare, exact only while the subscriber's stamp is within 2^31 version bumps of the capture; ARG-E2 F4, above, replaces this compare). A body that did
not read the signal no longer blocks the revert. `fireRecompute` is now `if (mutationHook !== null) fireOp5(node);`; the
cold `fireOp5` clears `activeObserverCurrentDep` when a graph-mutation listener throws and rethrows, so the run is abandoned
with its links kept, the listener's error surfaces, the triggering write is absorbed and the node recovers on the next write.

Cost as first landed (0f75866f; superseded by AUD-E2 below; untimed, node v26.8.2; a statistical A/B is a PENDING release-gate step): bytecode fireRecompute 26 -> 45 (+19),
read.set 252 -> 285 (+33), boxSet 204 -> 227 (+23); executeEffect 455, refreshComputed 782, the readers 106/200/96/99,
allocateLink 572, flushEffects 440 and batch 108 unchanged; inlining census unchanged (executeEffect inlined into
flushEffects in 8/8 lanes, 0 deopts); +8.00 B per node (eager 233.28 -> ~241.3 B/node at maxNodes 1e5); GC over a 1e6 batch
set/read/revert loop: minor 0, major 0. Soak: shrinks ERROR:7:0x8999219f, BATCH:1:0xb08f012b and BATCH:2:0xfd8b9606 exit 1 -> 0;
BATCH failingWorlds 2000 -> 0, ERROR 1523 -> 1516 (DIV-F5 lines dropped; 10 worlds now reach DIV-F22).

KNOWN residuals as first landed (0f75866f; both superseded by AUD-E2): (a) a body (effect or computed) already running when `s` is first written in the batch (it, or a computed it reads, writes `s`) that then reads `s` in the same run did not block the revert, so it kept the intermediate value
(test/37 (c): `[5]`, ideal `[5,0]`); (b) the body-run counter was 30 bits, so a revert slipped through only after exactly
k*2^30 body runs between the capture and the revert inside one batch.
AUD-E2 now: (a) is closed (a subscriber mid-run, or finished with `evalVersion` past the capture, blocks the revert; test/37 (c) is `[5,0]`, and (g') delta 1 -> 0 is the new
contract); (b) no longer exists as a 30-bit counter (the capture is an int32 serial compare, see above; test/82 gains int32
wrap rows, e.g. a restore at `globalVersion` 0x7FFFFFFE).

AUD-E2 bytecode (node v26.8.2; the figures above are the 0f75866f ones and are not current): `read.set` 285 -> 279, `boxSet`
227 -> 221, `fireRecompute` 45 -> 15, new cold `revertBlocked` 75 and `fireOp5` 55; `executeEffect` 454, `refreshComputed` 770,
`flushEffects` 440 and `markDownstream` 194 unchanged. TurboFan inlines `revertBlocked` into `read.set` / `boxSet`; Maglev
never inlined `fireRecompute`, before or after. The "+8.00 B per node" figure above was measured at 0f75866f and has not been
re-measured on e26168ce (`preBatchEvals` still exists as a per-node field); no per-node byte figure is claimed as current.
BATCH soak cross-check (2607 worlds, 0 BREACH, revert-after-mid-read hit 246712 times; W1 BREACH byte-identical on ca39e1f4,
known DIV-F1-band) and the 7 planned mutants plus the plain-compare mutant killed: from the AUD-E2 commit message.

Tests (as first landed; AUD-E2 rewrote the test/82 source pin and the test/37 (c) / (g') rows, see above): test/82-f5-fixr.test.mjs (33 rows: R1-R7 on signal and box, G1-G4, source pin, 8-bit boundary, GC / retention),
test/37 todos resolved ((c) KNOWN [5]), test/48 mask30 rows. Full suite: npm test 2196 tests / 2184 pass / 0 fail / 11 skip / 1 todo; npm run test:gc 2244 / 2241 pass / 0 fail / 2 skip / 1 todo (node v26.8.2, b108). Soak closure of #36: done in b109 (see "### Changed -- soak b109: DIV-F5 fixed in the registry, LEDGER #36 closed" below).

### Changed -- LEDGER #36 (F-MB) triaged: folded into DIV-F5 (docs only, not shipped)

The four known=none BATCH-lane lines (BATCH:1:0xb08f012b, BATCH:2:0xfd8b9606) are F5 (a batch revert after a mid-batch
read leaves downstream stale): an effect created mid-batch that reads the intermediate (a new path), and a classic
revert-after-mid-read whose re-evaluation drops a dependency (an O4 effect-dead line DIV-F5 does not list). Both
shrunk worlds (4 and 9 ops) fail on the tree, preb33 and 1.5.2
and pass on the tree plus the FIX-R hunks only (FIX-R has since landed; see the F5 entry above). No engine, harness or registry change in this triage: the lines stayed known=none in the
soak until FIX-R lands (A3). Contract ruling: a mid-batch effect re-runs at batch close iff a source it read changed
after its first run; A3 amends the batch doc comment in Signal.js to match.

### Fixed -- soak gates.mjs: `LaneGates.push` is all-or-nothing (dev-only, not shipped)

`LaneGates.push` reads a cycle record once and checks it whole before anything folds: the count maps are copied into
Maps, the boundary state is taken before the fold, and every `Totals` refusal (a total leaving 2^53, an empty failure
key) runs up front (`Totals.assertAdd`). Before, a throw after the fold began (a total overflow, a `failureCounts` key
'', or a record getter / Proxy trap on `boundary` or a count map) left the lane half-folded (cycles counted, boundary
and heap not). A throw anywhere in `push` now leaves the lane un-folded for that record. Output for valid records is
byte-identical (golden compute smoke/full + judgeRun). test/42 gains 5 rows (R1-R5), red on the old gates.mjs;
LaneGates refuses a duplicate opts.required name (TypeError). test/41: the (f) failure line prints the own keys of the
exemption set (a non-enumerable key was invisible); must-fail row.

### Changed -- test/41 clause (f) hardened; exemption set spelled twice (dev-only, not shipped)

The (f) exemption-set check now spells the ruled set `{ERROR: [DIV-F5, DIV-F6, DIV-F22]}` a second time, structurally
and fail-closed: editing the test/41 literal alone is red (before, it compared against the string it had parsed). Three
new must-fail rows: `fixedIn` deleted and `fixedIn` '' (only `fixedIn === null` counts as open, so the exemption expires
and (f) is red) and a null exemption set (exempt = null: red, no TypeError). The comments that said "both kernels" now
say every kernel that cuts the lane.

### Added -- soak must-fail control L-WIE-rev152 (dev-only, not shipped)

`_mustfail.mjs` gains a long control: base rev152, lane WIE, 11 x 100000, expected spec oracle=O1 lane=WIE
sig=effect-stale, known DIV-B33. Measured (b75): 1 OK / 0 MISS; the four heads O1e/O2/O1c (WIE:0) and O4
(WIE:4:0x88c7b46b) are byte-identical to the b69 r152-full.err, all DIV-B33, 0 known=none, 0 retention/heap BREACH.
Must-fail checks: the base tree -> MISS (no BREACH); DIV-B33 without O4 -> MISS (O4 known=none). `teeth.mjs` lane:WIE is
now backed by [L-WIE-preb33, L-WIE-rev152]; test/45 "teeth l" pins it. MUSTFAIL_LIST 36 -> 37 lines.

### Fixed -- soak gates.mjs: `Totals.toJSON` keeps a `__proto__` key; `LaneGates.push` refuses re-entry (dev-only)

`Totals.toJSON` keeps a key named `__proto__` (an own key of a JSON-parsed failureCounts) as an own data property of a
plain object (`Object.defineProperty`); key order and JSON bytes are unchanged for every other key set (golden
byte-identical). `LaneGates.push` throws GateInputError on a re-entrant push into the same lane (a record getter pushing
mid-check); the guard resets in `finally`. test/42 todo rows 2 -> 0 (both now real tests, red on the old gates.mjs);
the descriptor rows pin both own keys as writable / enumerable / configurable data properties (`writable: false` is
red); the per-lane row pushes into a 2nd lane from a record getter mid-push: both fold (one shared busy flag is red).
parity.json re-pinned (gates.mjs line only), parity OK 34 files. Engine unchanged. A getter firing during the fold
(after the cycle count moves, e.g. `rec.boundary`) still left the OUTER lane half-folded here; closed by the
all-or-nothing entry above.

### Changed -- soak D4: NEST floors re-cut on full-length worlds; test/41 clause (f) (dev-only, not shipped)

The tree kernel is added to the NEST calibration only (`calibrate.mjs` LANE_KERNELS): headpatched and lite-1.5.2
fail-stop every NEST world (full 33885/33885 at 32.5 ops/world; 36726/36726 at 30.0) while the live engine runs 425.0.
Recut (timed, 891 s, quiet-lock, 2026-10-19): tree NEST full 2596 worlds / 1103300 ops / 0 failing, O7a 50367 (now
`CHECK_FLOOR`'s binding cell, 5.0x 10000); smoke 144 / 61200 / O7a 2704 (5.4x `CHECK_FLOOR_SMOKE` 500); rarest NEST
scenario lifecycle-callback-dispose 11388 full / 621 smoke. `CHECK_FLOOR`, `CHECK_FLOOR_SMOKE`, `SCEN_MIN`,
`SCEN_MIN_SMOKE` and `TAINT_SKIP_MAX` are unchanged (`SCEN_MIN`'s binding cell stays 1.5.2 ERROR aggregate 22).
test/41 gains clause (f): every rostered lane needs full-length evidence (full + smoke cells, failingWorlds 0)
on a kernel that cuts it. One exemption, ERROR (tree ERROR fails 17039/17050: DIV-F5/F6/F22), holds only while
one of them is open (fixedIn null) in `divergences.json`; all three closed or absent turn (f) red and force the ERROR
recut. Clause (e) counts full-length cells only; the mutant minima count full-length cells plus the exempt ERROR
cells (`SCEN_MIN`'s binding). `TAINT_SKIP_MAX`'s binding cell moves to tree NEST O1e 0.2222 (smoke 0.2202; was
headpatched NEST 0.0579). `hollowVolume` rows now record failingWorlds.

### Changed -- `test/torture.mjs` QS retention control: paired-batch minimum (dev-only, not shipped)

The blind-control gate reads the min over the 8 (even b-1, odd b) batch pairs of odd - even (>= 4 measured pairs,
>= 1280 B) instead of Dhi - Dlo, so a one-time step in the per-batch constant cannot pass a blind control (b73 saw
+6240 B per batch from about batch 7-9; b74 saw it on the first QS attempt too). The phase-2b set / untrack lanes and
the QS slope lane keep Dhi <= Dlo (an upward step can only redden them). GATE labels emit a unit only after
a number: `k=<n>B/batch,<n>B/batch`, `k=fail(Dlo=<n>B)`, `ctl=unmeasured`.

### Fixed -- `watch()`: baseline committed before the callback; `stop()` releases the last value

Two defects in `watch()` (Watch.js), both present through 1.5.2:
- The fire wrote `oldValue = currentNewValue` AFTER calling the callback, so a callback that threw
  left the previous baseline in place. With `s = signal(0)` and a callback that throws once on
  `s.set(1)`, the next `s.set(2)` reported `(2, 0)` instead of `(2, 1)`, and the `Object.is` guard
  compared later values against the stale baseline (a projection that returned to the thrown fire's
  value re-fired). The fire now reads `next` / `prev` into locals and commits `next` as the baseline
  before invoking the callback.
- `stop()` disposed the effect but kept both value slots, so a stop handle the caller kept after
  disposal kept the last observed value reachable. The first `stop()` now drops `oldValue`,
  `currentNewValue`, `source`, `callback` and the engine dispose handle; later calls are no-ops (the
  late-binding `wantsStopEarly` path for `stop()` inside the immediate fire is kept).

Per-fire cost stays at zero allocations: `test/torture.mjs` gains a `watch()` fire lane in the
pinned-semi-space child (new-space delta minus an empty-step baseline, in the same process as the
>= 8 B/op box control), gated at the nest budget (`watch=` on the GATE line; fires must equal steps,
or the lane is blind). An escaping per-fire object, an inline `untrack(() => ...)` arrow in the
effect body and a fresh `() => stop()` closure passed to the callback per fire each turn it red (the
lane's callback stores its stop argument in a hoisted slot, so that closure escapes and V8 cannot
escape-analyse it away). New `test/52-watch-commit-release.test.mjs` (17 tests). Of the first 9, 8 are
red on the 1.5.2 Watch.js; the idempotence row pins engine behaviour and passes on both). Every clear
in `stop()` is load-bearing: removing the `oldValue` or `currentNewValue` clear turns the 3
value-release tests red, and removing `stopFn = null` at either release site (outside `stop()`, or the
`wantsStopEarly` path) turns that site's dispose-handle test red -- a kept stop handle would otherwise
keep the whole registry reachable. 8 later rows: a kept stop handle releases `source` and `callback`
(stop from outside, also with source and callback in separate scopes, inside a later callback, inside
the immediate fire), stopped wins, and owner-disposed / sibling-stop pins; 6 are red on the 01c00bc
Watch.js (removing `source = null` or `callback = null` in `stop()` turns them red, removing the
`stopped` test after `source()` turns the stopped-wins row red). **Behaviour change (stopped wins):**
`stop()` called inside `source()` now means the callback does not run after it and the value slots are
not re-populated. Through 1.5.2 the callback still fired after `stop()` with `(v, prev)`, with or
without `immediate` (on the unreleased 7676dac / 01c00bc only with `immediate: true`, as `(v,
undefined)`), and the value was re-retained. The per-fire path gains one boolean test after `source()`
and no allocation (torture `watch()` lane 0.000 B/op). A watcher disposed by its OWNER (a parent
effect disposed first) keeps the last value, `source`, `callback` and the engine handle until its stop
handle is called (safe, gen-guarded, releases everything) or dropped, as a raw `effect()` dispose
handle keeps its registry; not fixable at zero cost without an engine hook (documented, not fixed). A
re-entrant write to the source from inside the callback is unchanged: the engine does not re-run an
effect for a write made during its own run, so that write is not observed by the watcher (same on
1.5.2).

### Fixed -- `when()`: the cancel handle releases predicate, callback and the engine handle on fire and cancel

`when()` (Watch.js) never cleared its engine dispose handle (`stopFn`), present through 1.5.2: a
cancel handle the caller kept after the predicate fired, or after an explicit cancel, kept the
disposed effect's dispose handle and, through it, the whole registry -- every value its nodes hold --
reachable for as long as the handle lived. Both release paths now drop the handle before calling it:
`stop()` (run on fire and on cancel) and the `wantsStopEarly` path (predicate truthy at registration);
later calls find it null and are no-ops. `stop()` also nulls `predicate` and `callback`, so the kept
handle retains nothing of the watcher (no closure-context retention). **Behaviour change (stopped
wins):** `cancel()` called inside the predicate on a later run now means the callback does not run
even if that run returns truthy; through 1.5.2 / 01c00bc it still fired. Unchanged and documented: a
callback that throws on a later fire skips the auto-dispose (the throw propagates out of the write,
later writes do not refire, the live effect and predicate / callback stay referenced by the handle
until `cancel()`, which releases everything; a throw at registration makes `when()` throw and the
engine disposes the effect). Documented, not fixed: a `when()` disposed by its OWNER (never fired,
never cancelled) keeps the engine handle, predicate and callback until its handle is called (safe) or
dropped; no zero-cost fix without an engine hook. The `fired` guard is now `done` and its comment
corrected (it is reached after a later-fire callback throw). No per-check allocation is added: the
per-check path is unchanged (one more `done` test runs only on the truthy, once-only path).
`whenAsync()` was not affected: it discards `when()`'s handle and the Promise holds no path back to
the registry (now pinned). New `test/53-when-release.test.mjs` (20 tests; 11 rows added for the
closure-slot release: after fire (and once with predicate and callback in separate scopes), cancel and
a truthy registration, cancel inside a later predicate run (falsy, and truthy: stopped wins), a
later-fire throw pin + cancel, owner-disposed pin + call, 1000 stale handles after slot reuse; 8 are
red on the 01c00bc Watch.js): 4 original release rows, all red on the 1.5.2 / 7676dac Watch.js;
removing `stopFn = null` in `stop()`
turns 3 of them red and removing it on the `wantsStopEarly` path turns the fourth red. Two premise rows
pin the engine fact the release rows rest on (a kept effect dispose handle, live or already disposed,
keeps its registry reachable), so an engine change that breaks it fails those rows instead of leaving
the release rows passing vacuously; plus a cancel-after-done no-op row and two `whenAsync` pins.

### Fixed -- engine: `globalVersion` skips 0, the "unset" stamp sentinel (F29)

`evalVersion` and `markEpoch` use 0 as "unset", but `globalVersion` bumped as a plain
`(v + 1) | 0` and so first reached 0 after 2^32 - 1 version bumps in one registry lifetime (then every
2^32). At that write a lazy computed's first read could return `undefined`, and an effect created or
read at that moment could go permanently deaf (no re-run after 1000 further writes); an
effect stamped 0 skipped its dependency check, a computed stamped 0 bypassed the equality
cutoff, and a batch revert inside the window re-ran. Both bump sites (`read.set`, `boxSet`)
now spell the bump `((v + 1) | 0) || 1`, so the only 0 stamps left are the "unset" ones `createNode` and `destroy()` write;
the version counter's period is 2^32 - 1. The `|| 1` arm is `c8`-ignored (unreachable in a
test run; see COVERAGE-NOTES.md). Bytecode, `--print-bytecode` (bake-off, 2026-10-13, PRELIMINARY):
`read.set` 252 B, unchanged vs the pre-fix tree; `boxSet` 200 -> 204 B. New
`test/51-version-zero-sentinel.test.mjs` (6 tests, red on the pre-fix tree, with must-fail
mutants per site). Acceptance campaign (reduced: sweep + microscope, REPS=10, no Andrii suite; 2026-10-13,
M4 Pro, Node 26.8.2, quiet-lock, load 1.05-2.91; Chrome busy during part of the sweep, 31 of 59 samples):
ACCEPT, PRELIMINARY -- 0 / 45 sweep rows and 0 / 6 microscope scenarios beyond the A/A noise;
KAIROS and BROADCAST are bimodal and their fast-mode ratios are 0.984 and 0.994. The full
BENCH-CAMPAIGN runs before release.

### Fixed -- engine: a write made while a body is mid-run flags the stale reader (F-b33-1)

A write made while some body was running (an effect or computed mid-run, `untrack` included) was marked
and queued like any other, but a reader that was itself mid-run and had already read the old value was
skipped: it finished with the stale value and nothing re-ran it (a lost update). Present in 1.5.2 (the
b33 lanes lose updates there). Commits f4f9475 (engine), b1e7a06 (tests), 32625fe (D-R3), 87a9e92 (KC).
Behavior now, as in the `Signal.js` header "WRITE DURING AN EVALUATION":
- A write while `cursorDepth !== 0` goes through a cold twin, `markDownstreamInEval`: the same marking, plus
  an internal flag bit (`FLAG_STALE_READ`, 1 << 6) on every mid-run (COMPUTING) reader that is reachable from
  the written signal along some path through no mid-run computed (order-independent), and is not the writer
  (writer = the current observer, else the current owner; an untrack-wrapped or `watch()`-callback self-write
  stays absorbed). A stale effect is re-queued after its run and runs again in the same flush; a stale
  computed is re-pulled in the same read.
- A write made before a body's first read (by its own cleanups, or its owned children's) is seen, not stale:
  `disposeOwned` / `runOwnCleanup` clear the node's own flag (gen-guarded), so there is no false re-run and
  no false `CycleError`.
- D-R3: a write absorbed by a mid-run computed (its own write, or one made before its body reads) no longer
  re-runs or `CycleError`s the readers behind it. Before this, such a shape (row ANC) threw `CycleError:
  flush passes exceeded` at `effect()` creation after 101 runs.
- KC: whether a reader gets the flag no longer depends on subscription order (a reader reached first through
  an absorbed path and later through a clean edge still gets it; each node pops at most twice, O(V+E), no
  allocation). This fixed a lost update.
- A stale effect is re-queued even when its body throws (AUD-E1, S3 / D-AUD-5: `effectTail` runs in `executeEffect`'s `finally`);
  the re-queued run's error, if any, replaces the first one when it runs at once (outside a flush and a batch).
- A never-settling loop throws `CycleError:` where it forms: effects through `flushEffects`' `maxFlushPasses`,
  computeds when the nested re-pull count reaches `maxFlushPasses` ("CycleError: computed keeps invalidating
  its own reads"), including from `effect()` creation (its first run) and from reads.

KNOWN residuals (maintainer ruling 2026-10-14 "accept all three"; D-M1 and D-M2 pinned in test/56 as KNOWN
rows, KC-NEST0 accepted for 1.6.0 with its own KNOWN row), none fixed:
- D-M1: a conservative over-run. A stale re-pull through an equality-cutoff computed (row EQ: the computed
  always returns 7) still re-runs its reader once; values are correct, at most +1 effect run per write wave
  (the pin asserts 1, the ideal is 0).
- D-M2: a write from an `onConnect` callback, or from an `onDisconnect` fired by `severTail`, runs with
  `currentOwner` = the reading node (`fireConnect` / `fireDisconnect` null only the observer), so it is
  absorbed as that reader's self-write: not flagged, that run keeps the value it read (same as 1.5.2).
- KC-NEST0: a write by W that is absorbed by a nested computed chain (row KC-NEST without the extra read P,
  T = X()) does not flag F: F runs once and its second X read returns 1; the fixed engine's value is pinned,
  not an ideal.

Cost (node v26.8.2, `--print-bytecode`, from the commit messages): byte-identical to the pre-fix tree
7c65afd: `flushEffects` 440, `runCleanup` 28, `destroy` 619, `disposeNode` 667. Changed: `executeEffect` 455
(cap 459), `pullComputed` 824, new `effectTail` 25; the cold `markDownstreamInEval` is 335 (frame 88) after
the D-R3 and KC hunks (235 at f4f9475); cold `disposeOwned` 57 -> 95, `runOwnCleanup` 166 -> 204;
`markDownstream` is 194, unchanged by D-R3 and KC. Allocation (gates in the 32625fe / 87a9e92 messages):
torture GATE 0 B/op, qs 0; 1e5 KC-PX sets give maxMajor 0 and 0 B/op; 1000 create / destroy cycles leave
`tracker.size()` 0. `Watch.js` is unchanged.

New `test/56-write-in-eval.test.mjs` (48 rows at 87a9e92). Gates at 87a9e92: `npm test` 1420 tests / 1404
pass / 0 fail / 7 skip / 9 todo; `test:gate` 10/10; `visit-anatomy --verify` 61/61. Review R2 and R3:
engine APPROVED (mutant sets in the commit messages).

### Fixed -- engine: stale effect-queue entries skip a node that is no longer QUEUED (F21, LEDGER #35)

A `CycleError: flush passes exceeded` abort, or a dispose in the same pass, left stale entries in the
effect queue. A later flush then ran whatever node had recycled the slot: a spurious body run, a second
scheduler call, or a bogus creation-time `CycleError` ("Infinite effect loop detected") from an unrelated
`effect()`. Shipped in 1.5.2. Fix "qskip2" (c2f123c, one code hunk in `flushEffects`): the flush loop runs a
queue entry only while `(node.flags & FLAG_QUEUED) !== 0` (it tested `FLAG_EFFECT`), and the test now
guards the scheduler branch too. Only effects are ever QUEUED; QUEUED is set only in `markDownstream`
together with its one push, and cleared by `executeEffect` (dispose and destroy zero every flag), so every QUEUED period owns one entry (a
scheduled effect keeps QUEUED until its thunk runs). 0 B. Bytecode length and frame size equal the pre-fix
tree in all 9 tracked functions (disposeNode 667, nodeMiss 295, releasePinned 45, createNode 229,
flushEffects 440, executeEffect 448, markDownstream 173, pullComputed 797, destroy 619); no new flag bit, no
capacity change. The rejected alternative (fix3, slot pinning) threw `CapacityError` at N=520 under the
default registry.

KNOWN residuals (maintainer ruling D5, "Document as KNOWN"), both equal to the pre-fix engine and pinned as
KNOWN rows in test/58: R1: a recycled scheduled resident that is legitimately queued in the window gets 3
scheduler calls (ideal 2) and 2 body runs. R2: a recycled unscheduled resident that is legitimately queued
runs early at the stale entry's position (preservation row 3 pins the order "C0,C,M"); when a later write
in the same pass re-queues it (KNOWN R2), 3 body runs (ideal 2), last value 2 (correct).

New `test/58-f21-stale-queue.test.mjs` (21 rows, 22 tests with the kernel diagnostic; 9 are red on the pre-fix engine: probe-f21, P2_Afirst, P3,
P8, d, D1, rows 7 / 8, PX3; preservation rows P5, P7, P2_Bfirst, row 3, C1 (N=1000, default registry), C3,
U1, R2-ABA, self-dispose and keep-QUEUED; KNOWN rows R1, R2). Mutants Q1-Q5, each caught on its named rows
(Q1 no QUEUED test: 9 red; Q2 test on the executeEffect branch only: 6; Q3 on the scheduler branch only: 3;
Q4 EFFECT|COMPUTING: 6; Q5 inverted polarity: 19). `test/torture.mjs` gains phase QS (`s.set` driving one
sync-scheduled and one plain effect; as first shipped, 0 B/op in-process, since replaced by an interleaved
one-call retention slope, a6c66a9: one `measureAllocs` call alternates pseudo-batches of 2e4 calls at 1 and at 5
steps per call, the per-batch constant k cancels, and an attempt passes iff it settled, ran exactly 1080000 steps,
ended in the reset state, kept >= 4 batches per parity and Dhi <= Dlo (up to 3 attempts, stop at the first pass);
three local runs (node v26.8.2) read alloc=0 B/op
k=0B/batch K=1 ctl=2560B, child 0.000 B/op, gc major 0; the retention control must read Dhi - Dlo >= 1280 B
(superseded b74: it now gates on the min over the 8 (even b-1, odd b) batch pairs of odd - even, >= 4 measured
pairs, >= 1280 B); b73: up to 3 fail-closed control attempts, ctl=<d>B,K=<n>)
and phase F21 retention (1e3 x {`createRegistry({maxFlushPasses: 8})`, the P3 shape, `destroy()`} -> lite-leak
tracker size 0); the pre-fix engine gives size 1000 there, and a QS-teeth control gives 135.972 B/op in the
child lane. `npm test` at be0fe70: 1372 tests / 1356 pass / 0 fail / 7 skip / 9 todo.

Soak wiring (dev-only, not shipped; be0fe70): `divergences.json` DIV-F21 `fixedIn` null -> "A2-F21"
(ruling D2), so it explains a failure only on a `controls.json` kernel (all pre-fix until the post-fix `preb33` was
added, eb5acc2, which pins zero DIV-F21); `main.mjs` and
`SoakReport.mjs` classify with `includeFixed` = the kernel is a known control (the header's `controls.name` identity; SoakReport tests `controls.name !== null`); DIV-F22 stays temporary. The GAP
P-INTERIM-ERROR-clean is deleted (GAPS 25 -> 24) and became a short-battery `_mustfail.mjs` control on
headpatched + the qskip2 hunk (ERROR lane, 11 x DEFAULT_OPS, expects exit 1 explained by DIV-F22 only); it was
later re-pointed to `preb33` with no patches, expected exit 1 explained by [DIV-F5, DIV-F6, DIV-F22] (see "Changed --
soak models the R2-M1 creation abort" below).
Decision B39-D1 was RULED 2026-10-14 (superseded for the control base by the `preb33` re-point): (a) keep -- the control
uses headpatched + the hunk, not the tree
base, because the tree ERROR lane fails 17039 of 17050 worlds (DIV-F5 / F6 / F22 plus 3 known=none
recovery-after-throw BREACHes (the 3 known=none breaches also appear on the pre-F21 740edfc kernel); P-TREE is still a GAP), while headpatched + hunk
gives 4077 worlds, 3020 failing, 1 BREACH (DIV-F22). Until the tree base can host it, the proof that the
shipped tree's ERROR lane is clean of F21 rests on test/58. Wiring gate: test/46 "fixed-entry wiring".

### Fixed -- engine: a synchronous scheduler's creation-time throw disposes the effect

`effect()` with a scheduler that runs the first run synchronously rethrew a first-run error (CycleError,
body throw, or a throw from the scheduler itself) before a handle existed, and the effect stayed
subscribed. It is now disposed before the rethrow, as on the no-scheduler path. Deferred schedulers are
unchanged. A first run that throws `null` without a scheduler was swallowed and a live handle returned
(through a synchronous scheduler it was rethrown, but the effect stayed live); any thrown value,
including `null` and `undefined`, is now rethrown and the effect disposed. The handle's generation is now
captured before the first run, which also fixes a no-throw case: an effect that disposed itself during
its first run returned a handle that, called or passed to `dispose()`, disposed whatever node had reused
its slot (a signal created afterwards could be destroyed). That handle is now stale: calling it or
`dispose(h)` is a no-op and `describe(h)` is `undefined`. Hot paths unchanged (the 7 hot function bodies
are byte-identical; `effect()` creation is cold). New `test/59-sync-scheduler-creation-throw.test.mjs`
(21 tests; 13 red on the previous engine).

### Fixed -- engine: null opts no longer leak a node or a lifecycle entry

`signal`, `computed`, `signalBox`, `computedBox`, `effect` and `observeObservers` called with `null` opts
still throw `TypeError`, but nothing is allocated first. The five creation entries read `opts.equals` /
`opts.scheduler` after `createNode`, so the throw left an active node (+1, never freed; 10/10 entries x
{registry, default exports} leaked on the previous engine, 0/10 now). `observeObservers` created its
lifecycle entry and bumped the internal lifecycle count before reading `opts.onConnect`, so the throw left a
hook-less entry (freed only by a later `observeObservers` + unobserve on that slot) that kept the count
non-zero, and the connect/disconnect branch on for every link, until then (+1 on both the registry method and the default wrapper
before, 0/2 now). Every opts read is hoisted above the allocation (read opts first, no new checks). The
`effect()` JSDoc now says any throw that escapes the call (a CycleError, a body throw, a throwing scheduler, or a
truthy non-function scheduler) disposes the effect first, and a deferred first run (async scheduler) that throws
later leaves it live (comment only). Cold paths only (the 7 hot function bodies are
byte-identical). Under `onCapacityExceeded: 'throw'` at capacity, null opts or a throwing opts getter now throw their
own error (the null TypeError, or whatever the getter throws) instead of CapacityError (the opts read now happens before the capacity check), and
`observeObservers` reads each hook once (a Proxy can observe the difference); benign. New
`test/60-null-opts-no-leak.test.mjs` (62 tests, including O5, a white-box lifecycleCount witness; 33 red on the previous engine);
`test/59` gains rows 10 (a stored run from a throwing scheduler, fired later, is a no-op) and 11
(generation wrap 2^31-1 -> -2^31) plus `hasObservers` checks on the undefined rows (23 tests; regression pins);
`test/61-null-opts-boundary.test.mjs` adds 39 boundary probes (33 red on the previous engine).

### Fixed -- engine: disposing a node drops its observeObservers hooks (LEDGER #40)

`disposeNode` never deleted the node's `observeObservers` entry; only the unobserve closure did. A signal or
computed disposed without calling its unobserve handed its `onConnect` / `onDisconnect` hooks to the next
resident of its pooled slot, and the internal lifecycle count stayed above 0 (the link alloc/free connect
branch stayed on). `disposeNode` now calls a cold `dropLifecycleHooks(node)` when the count is non-zero, just
before the generation bump, so every dispose path (`dispose(api)`, an effect disposer, the owner cascade, a
re-entrant dispose, a pinned node) drops the entry; hooks registered by user code during teardown are dropped
too. A sweep found a second site of the same class: registry `destroy()` bumped every node's generation and
rebuilt the free list without clearing hooks (count stuck above 0, the next resident inherited them); it makes
the same cold call. The unobserve returned by `observeObservers` captures the node's generation and is a
no-op once the node is disposed, so a stale unobserve no longer removes the next resident's hooks (it did
before). Effects: a pooled slot no longer hands hooks to its next resident, the hooks become collectable at
dispose, and the lifecycle count returns to 0. Pre-existing: shipped in 1.5.2. Bytes (node v26.8.2
`--print-bytecode`): `disposeNode` 667 -> 686 B (+19, the only changed body of the 7 hashed hot functions),
`dropLifecycleHooks` 31 B (new, cold), `destroy` 619 -> 638, `observeObservers` 169 -> 181. New
`test/62-dispose-drops-lifecycle-hooks.test.mjs` (19 tests under `--expose-gc`, 12 red on the previous engine;
14 without it: a white-box lifecycle-count lane runs in plain `npm test`, and the WeakRef retention rows are
skipped).

### Fixed -- engine: error semantics -- a dependency pre-walk no longer throws a cached error; leaving an error is a change; a dep cycle throws CycleError (FIX-T, LEDGER #38 / F6, #41, #42)

#38 (F6), #41 and #42 are pre-existing bugs shipped in 1.5.2; the re-pull cap (D1(b)) is 1.6.0-dev-only code (F-b33-1, not in 1.5.2). All four are fixed together on 1.6.0-dev (commit 0878c6b, `Signal.js` sha256/8 928f0e64).
- Dependency pre-walk (D-H, #38 / F6). Refreshing a computed -- the dependency pre-walk of a dependent computed or effect --
  no longer throws a dependency's cached error. Before, the throw escaped the pre-walk: the effect stayed queued forever, or a
  computed kept a stale cached error after its dependency recovered. Now the pre-walk refreshes (`refreshComputed`, void, never
  throws the node's own error) and the dependent re-runs; its body's read of the errored dependency throws the cached error (the
  same object), which the body may catch. READS of an errored computed still throw the cached error until a dependency changes (a cached stack overflow
  excepted, L-1 above)
  (`pullComputed` and the computed read closure keep that throw).
- Leaving an error state (D-K, #41). A computed that cached an error and then returns a value equal to it (or one its custom
  `equals` accepts) now always moves its value and version: `equals` is NOT called when the previous state was an error. A
  reader that caught the error re-runs. (How other libraries compare here is unverified and not claimed.)
- Re-pull cap (D1(b)). The computed re-pull cap (F-b33-1, `maxFlushPasses` nested re-pulls) now caches its
  `CycleError: computed keeps invalidating its own reads` as the node's own error, so a repeat read throws the same object
  instead of re-running the body.
- Dependency cycle (#42). A cycle among computeds that are all clean (a body that caught a CycleError from a partner, or a
  restored graph) used to recurse in the pre-walk until `RangeError: Maximum call stack size exceeded`. The pre-walk now throws
  `CycleError: Circular dependency detected.` at depth > `nodePool.length` (no acyclic chain is deeper than the pool).
  RESIDUAL: a pool larger than the pre-walk stack limit still overflows first (Node v26.8.2: eager `maxNodes` 4096 / 16384 /
  65536 -> RangeError; the default 1024 -> CycleError).
- Residuals, measured (Node v26.8.2, darwin, 2026-10-22; depths are untimed probes; the timings are K=9 rounds at load average
  2.9-3.4, PRELIMINARY; evidence `.handoff/fixT/perf/SUMMARY.txt`, `.handoff/b102-evidence/`): the cold first-read chain depth
  is 6.1% below (warmed bisection 2411 vs 2567) and 6.4% below (a one-shot fresh process 1984 vs 2120) the pre-FIX-T 1.6.0-dev build B0 (08401c2) (percentages = 1 - live/B0 from those depths; .handoff/b102-evidence/B1fix/chain-ab.txt, a6-oneshot.txt); a `computedBox`
  `get()` keeps the `pullComputed` wrapper, one extra frame per cold level (1945 warmed); re-walk depth is about 5055 on
  every build. The write plus one-level refresh path measured about 6% slower than the pre-FIX-T 1.6.0-dev build B0 (08401c2, `Signal.js` sha256/8 98295467; lane L6, B0/W2 0.940); clean computed
  reads measured about 3x faster than B0 in every round but inconclusive under the A/A band rule. Not gated: statistical tier.
- LEDGER #43 (restore re-runs an effect once more than live) was later closed as not an engine bug (see "### Tests / Docs -- LEDGER #43 closed" above). (#44, #45 and #46 are fixed, next entries.)

### Fixed -- engine: onGraphMutation now reports op 3 for an edge a throwing onConnect hook leaves live (LEDGER #46)

Pre-existing (found b105 by the #45 reviewer). When an `observeObservers` `onConnect` hook threw, `allocateLink` had already linked
the edge into both lists (kept live by design, A1.5/S1) but `fireConnect` threw before op 3, so the edge was live and never
announced; a Mirror replay under-counted edges. Present in published 1.5.2 (ec36ab8, `Signal.js` f8dd50f8), e912e302 and 928f0e64
(probe `.handoff/b105-evidence/L46/op3-throw.mjs`: before `activeLinks=2 op3=["3:2->3"]`, after `["3:1->3","3:2->3"]`,
`.handoff/b106-evidence/L46/golden-diff.txt`). `fireConnect` now emits op 3 for the edge it leaves live, after the hook threw and
before the error propagates (order: connect (threw), op 3, error), unless the hook disposed either endpoint (the #45 generation
check). The edge stays live; an effect that catches the error still re-runs on that source. If the op-3 listener itself throws there,
its error replaces the `onConnect` error (maintainer ruling b106 Q1 = (i), plain `finally`). KNOWN interplay with #45: a hook that
throws after disposing an endpoint emits no op 3 (the #45 rule wins). Cost (node v26.8.2, `--print-bytecode`, untimed,
`.handoff/b106-evidence/L46/jit-before.txt` / `jit-after.txt`): `fireConnect` 142 -> 205 B (+63, cold), `allocateLink` 572 unchanged,
the four readers unchanged (106 / 200 / 96 / 99), inlining census unchanged; not timed (hot bodies byte-identical). The throw path
measured minor 0 / major 0 GC before and after (`gc-throw-*.txt`; 1e6-step gate in test/81). Gate:
`test/81-l46-op3-throw.test.mjs` (18 tests; rows R1, R4, R5, R9b, DF and test/80 N3' red on `Signal.js` d00484d6, 6 rows; mutants M1-M10,
swapped ids, an `||` generation check, X3 (flags instead of generation) and T1 (one [a, b] array per throw, transient) killed; X6 equivalent).
test/80 row N3, which pinned the old no-op-3 behavior, is rewritten as N3'. Docs: the `Signal.d.ts` op `4` text drops the stale `-1` sentinel clause (the `freeLink` `-1` ternaries were removed in 1.5.0-beta.8, see that entry). Fix: `Signal.js` d00484d6 -> 0628127b.

### Fixed -- engine: onGraphMutation no longer reports op 3 for an edge an onConnect hook removed (LEDGER #45)

Pre-existing (found b104). `allocateLink` ran the `observeObservers` `onConnect` hook (`fireConnect`) before emitting op 3. A hook that
disposed the source (op 2 for it, with a new node possibly reusing the slot), or disposed the target computed, or a target that
disposed itself from its own read's hook, removed the new edge, yet op 3 still reported ids for an edge that did not exist (or the
new occupant's id as its source). `fireConnect(source, target)` now records both endpoints' generations before the hook and returns
whether either changed; `allocateLink` does `if (_was0 && fireConnect(source, target)) return;`, so op 3 is emitted only for an
edge that survived the hook. The order "connect, op 3" is kept. Published 1.5.2 (ec36ab8, `Signal.js` f8dd50f8) shows the
source-disposed cases; on 1.5.2 a disposed target instead leaves a live phantom edge (already fixed on the 1.6 line). KNOWN
residual (both target-disposed cases): the hook's dispose of the target emits op 4 for the new edge, whose op 3 is now never
emitted, so a Mirror replay sees a lone op 4 ('op4 on non-live id <target>'); pinned in the gate. Cost (node v26.8.2,
`--print-bytecode`, untimed, `.handoff/b105-evidence/L45/a6-after.txt`): `allocateLink` 567 -> 572 B (+5), `fireConnect` 107 -> 142 B
(cold, never inlined), the four readers unchanged (106 / 200 / 96 / 99), inlining census unchanged, 0 deopts, jit-health 5
bailouts = baseline. Not timed (`allocateLink` is not inlined and the change is in its cold `_was0` branch). Op 2 implies the
node's subscriber edges are gone; no per-edge op 4 is emitted for them. Gate: `test/80-l45-op3-ghost.test.mjs` (17 tests; ghost
rows A/B/C/D and the two KNOWN rows red on `Signal.js` 928f0e64 and e912e302; mutants M1/M2/M3 killed, 6/4/2 rows failing).
Fix: `Signal.js` e912e302 -> d00484d6.

### Fixed -- engine: a tracked read no longer returns a recycled slot's value after hook code disposed the node (LEDGER #44)

Pre-existing (found b102). A tracked read whose dependency link is new calls `allocateLink`, which can run user code
(`observeObservers` `onConnect`; an `onGraphMutation` op-3 listener; an `onDisconnect` fired by the tail sever). If that code
disposed the node being read and a new node reused the slot, the read returned the new resident's value (computed kinds also ran
the new resident's body; a dispose-only computed read threw `TypeError: node.computeFn is not a function`). Each of the four
readers (signal read, computed read, `signalBox` `get`, `computedBox` `get`) now re-checks the generation right after
`allocateLink` and returns `undefined`, like other stale-handle reads; the cursor-reuse arm and untracked reads are unchanged.
`Signal.d.ts` keeps `(): T`. Cost (node v26.8.2, quiet host, `--print-bytecode`, `.handoff/b104-evidence/A6-growth.txt`): +18 B
bytecode per reader (read(signal) 88 -> 106, read(computed) 182 -> 200 of the 460 B inline limit, boxGet 78 -> 96,
boxComputedGet 81 -> 99); all four still inline, 0 deopts, jit-health 5 bailouts = baseline. Timing (interleaved A/B, fix
(`Signal.js` e912e302) vs `Signal.js` 928f0e64, K=9 rotated rounds, node v26.8.2, darwin, quiet host, load 2.42 -> 2.33,
2026-10-23, `.handoff/b104/perf/SUMMARY.txt`; a tracked read in an effect re-run, cursor-reuse and allocateLink arms of all four
readers): 7 of 8 lanes measured inside the run's own A/A noise band; the 8th (`computedBox` `get`, reuse arm) is inconclusive
(its A/A band, 0.949..1.003, leaves [0.95, 1.05]); a padded control build measured slower beyond the band on all 8. Gate:
`test/79-l44-read-reuse.test.mjs` (4 kinds x 3 triggers red on `Signal.js` 928f0e64; 4/4 no-recheck mutants killed; zero-GC rows).

### Changed -- soak b103: DIV-F6 retired, DIV-F5 O1c shape widened (dev-only, not shipped)

FIX-T fixed F6, so DIV-F6 is retired and the test/41 (f) ERROR exemption set is now `{DIV-F5, DIV-F22}`. The DIV-F5 O1c
(computed-err-mismatch) entry no longer requires the step scenario revert-after-mid-read (it matches the world scenario too): a live
soak world ERROR:7:0x8999219f had been known=none only because of that narrowing (the F5 bug: a batch revert restores
preBatchVersion after a mid-batch re-run; 7-op repro; FIXED later in the engine by FIX-R, see "### Fixed -- engine (F5, DIV-F5; LEDGER #36 F-MB)" above). Maintainer ruling b103, PLAN-0s-fixt.md ADDENDUM 13.

### Changed -- soak b109: DIV-F5 fixed in the registry, LEDGER #36 closed (dev-only, not shipped)

FIX-R (LEDGER #47, `Signal.js` 0f75866f) fixed F5, so DIV-F5 is now fixedIn "A3-FIX-R" (74ea021) and explains only with
includeFixed (control kernels preb33 / rev152 / prefixr); on the tree an F5 shape is known=none. The test/41 (f) ERROR
exemption set is now `{ERROR: [DIV-F22]}` (was DIV-F5 and DIV-F22). Tree lanes (seed 0xC0FFEE, default ops): ERROR
failingWorlds 1516, all DIV-F22, known=none 0; BATCH 0 failing (pre-fix 0628127b: 2000/2000). The 10 former-F5 ERROR worlds
now reach DIV-F22 (pinned in test/44). The O1c shape was NOT re-narrowed: the census found one known=DIV-F5 line on preb33
and rev152 (world 0x8992029a, step 57), so the widened shape stays (test/44 "b109 A1 fallback"). F-MB keys
BATCH:1:0xb08f012b and BATCH:2:0xfd8b9606 replay clean on live at SOAK_OPS=1000000 and exit 1 on 0628127b: LEDGER #36 is
CLOSED. The tagger gap (scenarios.mjs:303 onEffectCreated never fills b.mid) is recorded, not edited. test/46 FIXED_RE
gains F5. Wrap re-anchor (A6): FIX-R closed W2 (batchEpoch cycle) on the tree except the KNOWN k*2^30 alias, so
L-WRAP-TREE now expects W1/W3/W4 only, and the new must-fail L-WRAP-W2-PREFIXR (frozen pre-FIX-R kernel
`bench/soak/controls/prefixr`, 25784e5, `Signal.js` 0628127b) expects BREACH check=W2 counter=batchEpoch; the miss existed
since b108 (no long-control run in b108; only `soak:teeth:long` and the CI soak-nightly run it). Counts: npm test 2201 tests / 2189 pass / 0 fail / 11 skip / 1 todo; npm run test:gc 2249 / 2246 pass / 0 fail / 2 skip / 1 todo; torture 0 B/op; parity OK 45 files (b109 B3, node v26.8.2, untimed).
Untimed counts, node v26.8.2, host PRELIMINARY (load1 2.21-16.94 across the b109 runs vs baseline 2.21; .handoff/b109-evidence/B3/uptime.txt).

### Changed -- soak NEST taint-skip triage (D6): in-flight frames taint only on a victim read (dev-only, not shipped)

Harness only; the engine (`Signal.js` d07e0b17) is unchanged. Every binding-kernel NEST calibration cell (headpatched,
lite-1.5.2) had been cut on fail-stopped worlds (30.0-32.8 ops/world vs 425 live), where sticky taint grows with world
age; on the live tree 352343 of 352343 disposal-hit in-flight frames were blanket (never read the victim). `exec.mjs`
`disposeIdx` now taints an in-flight run only if its reads so far hold a victim or a computed tainted after the kill
(ruling D1, V1); the `:653` pre-skip is kept. Live NEST smoke O1c 0.577 -> 0.136, O1e 0.434 -> 0.220 (b70; 9 seeds max
0.142 / 0.232; 0 fail, 0 BREACH). `TAINT_SKIP_MAX` stays 0.35 (D3); the late/early bucket ratio is reported, not
gated. The taint-skip must-fail is now P-NEST-TAINT-HALF (`gate:taint-skip` in `_mustfail.mjs`, `cause:taint-skip` in
`test/67`); P-NEST-TRIGGERLESS is coverage-only and the cov-off taint leg is void (cov-off stays the coverage gate's
case). DIV-F15 is widened: it also explains O1e effect-stale on the effect that escaped the DIV-F15 TypeError in the
same step. Recut (b71): clean max 0.2546 -> 0.0579 (binding cut), sweep 0.2585 -> 0.0663. NEST floors on full-length
worlds (D4) were deferred (superseded b74: resolved, see "Changed -- soak D4" above).

### Added -- soak lane WIE (write-in-evaluation) joins the roster; per-lane kernel map (dev-only, not shipped)

Unit 0s (harness only; the engine, `Signal.js` d07e0b17, is unchanged). The soak roster is now five lanes: GRAPH, BATCH,
ERROR, NEST and WIE, a write made from inside a computed body (the F-b33-1 shape, LEDGER #37). Lane `lanes/wie.mjs`
(92c0020) with its oracle `test/66-soak-wie.test.mjs`; the roster flip, teeth and calibration recut are 35bbf26.
`parity.json` now pins 34 files (was 33: adds `bench/soak/lanes/wie.mjs`). Per-lane kernel map in `calibrate.mjs`
(`LANE_KERNELS`, `LANE_ONLY_KERNELS`, `LANE_PINS`, `pinnedFor`): WIE is cut only on the tree kernel, because 1.5.2 predates
the b33 fix; the tree kernel's files must equal `parity.json`. Divergence DIV-B33 (lane WIE only) explains the lost
update on a controls.json kernel as O1e effect-stale, O1c computed-mismatch and O2 glitch, and (widened, ruling b68)
O4 effect-dead (replay `WIE:4:0x88c7b46b`); on the tree it stays a regression. New must-fail control `L-WIE-preb33`
(preb33 at 11 x 100000 WIE: exit 1, 'explained' by DIV-B33). Teeth universe 47 ids (was 46), `CHECKS` 35 (`CHECKS_MIN`
35, was 34), 34 must-fail controls (was 33). The WIE digest was appended to `golden/scripts-1000.json`. Calibration
recut: 832 s (`.handoff/b68-evidence/b2b/recut.log`), started at load 2.75 / 2.71 / 3.01 (`recut-load-before.txt`),
so any throughput in it is PRELIMINARY and decides no gate.

### Changed -- torture NEST retention lane gates on exact counts (dev-only, not shipped)

`test/torture.mjs` phase 4c (NEST retention) no longer gates on the resident heap delta: `heapUsed` noise
crossed the 64 KB bound with every exact term green (b51; b60 1 of 43; burst 61 5 of 60 runs). It now gates
on exact counts: a 6-object WeakRef census over 161 sampled cycles with a live/dead control, a free-list
census that drains every free node and link slot (1021/1021 nodes, 4095/4095 links) and requires one more
node to throw `CapacityError`, and post-drain `stats()` equality. `res=<x>KB(adv)` stays an advisory print;
the new gate token is `free=<n>/<n>n,<l>/<l>l`. Teeth: two retention mutants the old gate passed (every
1000th disposal skipping the free list; an unobserve (`off()`) that leaves its lifecycle entry behind -- on the
0u engine; since LEDGER #40 disposal drops the entry too, see below) now fail. 60 of 60 runs ok
under quiet-lock (res advisory -175.5..209.0 KB).

### Changed -- test/34 heap gate -> exact counts; torture NEST NITs (dev-only, not shipped)

`test/34` section 11's 64 KB resident-delta gate flaked (85 KB run alone on HEAD). It now gates on exact
counts: the `activeNodes` / `activeLinks` baseline, a free-list drain (1022/1022 nodes, 4096/4096 links; one
more throws `CapacityError`) and a WeakRef census over 322 sampled user closures with a live/dead control; the
delta prints as advisory. It fails on two retention mutants the old gate passed. `test/torture.mjs`: the
NEST sampled count is derived (161) and gated, an unmeasured link drain prints `unmeasured`, and comments say
what the census can and cannot see. Note: removing the unobserve's delete (M-OFF) is no longer visible to the
torture NEST lane; `test/13` and `test/62` catch it.

### Changed -- torture phase 2b alloc lanes -> retention slope; test/64 alloc mutants; test/68 (dev-only, not shipped)

`test/torture.mjs` phase 2b (set, untrack): the min-over-batches 0 B/op floor read the instrument's per-batch
constant k (16 B per 2e4-call batch, 0.0008 B/op) as per-op bytes and failed test/64's live lane under load
(b64, b71); `--no-concurrent-osr` reproduces it 6/6. Both lanes now use phase QS's interleaved one-call
retention slope (1 vs 5 steps per call, k cancels, up to 3 attempts, all fail-closed), which catches a retainer
down to 1 per 1e5 steps (the old floor: 1 per 2e4). b72 adds `aset` / `aun` to test/64: one `{ n }` retained per
1000 calls in `read.set` / `untrack` must turn the phase-2b retention-slope lane red (`| alloc=` > 0 and a
`set|untrack alloc fail attempt` line). New `test/68-soak-taint-boundary.test.mjs`: boundary rows for the soak
taint-skip gate (the inclusive 0.35 edge, totals past 2^31 / 2^32 / 2^53, fail-closed inputs). `npm test`:
test/64 5 -> 7, test/68 new: 7 pass (b73: the 2 QA todo rows fixed -- a taint-skip count that is not a safe non-negative integer reads NaN -> INCONCLUSIVE, never PASS).

### Added -- test-gap gates: torture must-fail control, hot-body source pins, LEDGER #40 boundary probes (dev-only, not shipped)

`test/64-torture-mustfail.test.mjs` (7 tests) runs `test/torture.mjs` under `--expose-gc` on the working-tree
engine and on five mutant engines built in a temp dir. The live run must end `| ok` with full drains
(1021/1021 nodes, 4095/4095 links) and retention 0/966. Each mutant must exit 1 with a `| FAIL` GATE line AND
its own breach (observed): every 1000th disposal skipping the node free list -> `free=811/1021n`; skipping the
link free list -> `4032/4095l`; disposal keeping `node.value` -> `retention=1/966`. A crashed child (no GATE
line) fails the test, and a mutant whose anchor text is not found exactly once fails it (re-anchor). The
unobserve-leaves-its-entry mutant of the NEST lane entry above is not in the set: since LEDGER #40 disposal
drops the entry and torture cannot see it by design. Runs inside `npm test` (count verdicts; the torture's
only timing term is its 4 ms cap on a GC pause inside a window). b72 adds `aset` / `aun`: one `{ n }` retained
per 1000 calls in `read.set` / `untrack` must turn the phase-2b retention-slope lane red (`| alloc=` > 0 and a
`set|untrack alloc fail attempt` line).

`test/65-hot-body-pins.test.mjs` (14 tests) pins the sha256 (first 16 hex) and UTF-8 byte length of the source
text of the 7 hot functions (`flushEffects`, `executeEffect`, `createNode`, `nodeMiss`, `disposeNode`,
`effectTail`, `pullComputed`). V8-independent (source, not bytecode): any edit to a hot body fails with the
function's name until it is re-pinned on purpose in the same change (`HOT_BODY_PRINT=1` prints the current
table). Sibling of `bench/soak/parity.json`, which pins the whole file. Its extractor ignores braces in
strings, templates and comments, and fails closed on a missing or duplicated name.

`test/63-lifecycle-boundary.test.mjs` (33 tests) holds boundary probes for LEDGER #40 (`observeObservers`
lifecycle entries across dispose, slot reuse, stale unobserve, destroy, and the lifecycle-count wrap), ported
from the burst-62 qa scratch suite; 30 of 33 are red on the engine before #40. `test/62` gains row A9 (now 20
tests under `--expose-gc`, 15 without): an unobserve must really delete its entry (a mutant that only
decremented the count while keeping the entry passed test/13 and test/62 before); green on the current and the
pre-#40 engine (a regression pin, not a red-first row). `npm test`: 1584 -> 1637 tests (+53: test/63 33,
test/65 14, test/64 5, test/62 1), 0 fail.

### Changed -- soak models the R2-M1 creation abort; `preb33` control; DIV-F6 widened (dev-only, not shipped)

DELTA 4b (eb5acc2). The soak model predicts the O6 `CycleError` at `effect()` creation when the kernel aborts
a write-cycle creation (`creationAbort`), else at the `cyc:1` set; an unmodelled creation cycle inside a
batch or frame fails closed. New byte-frozen control `preb33` (1.6.0-dev at 7c65afd, the last kernel before
the F-b33-1 fix, post-F21; a DIV-F21 label on it is a FAIL) in `bench/soak/controls/preb33/`. DIV-F6 gains
3 standalone shapes: the known=none `preb33` ERROR heads are the computed-site twin of F6 (`pullComputed`'s
pre-walk has no catch, so a throwing dep leaves the computed's version unchanged and the equality cutoff
hides the recovery; present in 1.5.2). Full unmasked enumeration of all 17039 failing `preb33` worlds:
known=none 0. `_mustfail` P-INTERIM-ERROR-clean now runs on `preb33` with no patches and expects exit 1,
`explained` by [DIV-F5, DIV-F6, DIV-F22]; `preb33` is frozen without a FIX-T kernel, so it stays exit 1
permanently. `bench/soak/parity.mjs` pins 33 files (was 29; adds `adapters/lite.mjs`, `controls.json`,
`controls/preb33/Signal.js` and `Watch.js`). Calibration recut (`calibrate.mjs --write --timed`, quiet-lock,
2026-10-17 UTC, 737 s): every deterministic cell identical, only provenance and `pinnedSha256` moved;
throughput PRELIMINARY (host noisy: load 2.67 at start, 9.30 at end, another process).

### Fixed -- soak wrap job: `soak:wrap` refuses a NEARWRAP config first; semi-space probe tolerance (dev-only, not shipped)

`npm run soak:wrap` (bench/soak/wrap.mjs) now refuses a `SOAK_NEARWRAP` config before it probes the
pinned semi-space. Refusal order: burn-in keys, `SOAK_NEARWRAP`, semi-space pin, kernel import,
`KERNEL_NEARWRAP`, then provenance. The semi-space probe accepts a `new_space` capacity in
(4 MB - 256 KB, 4 MB] on every node major (`SEMI_TOL = SEMI_BYTES / 16`; node 24 / 26 read
4 MB - 256 B, node 22 reads 4 MB - 70,656 B), so the wrap job runs on node 22 and CI's node 22 job
sees the NEARWRAP CONFIG line (test/41 "the wrap job refuses a NEARWRAP kernel" was red on ubuntu
node 22 since f64e05c). The flag parse is unchanged: unpinned, only `--min-...`, only `--max-...` and any
value other than 4 are still refused. Gates: test/41 (`semiSpaceProblem` band + flag vectors,
NEARWRAP with `--expose-gc` only).

### Fixed -- zerogc torture: an under-sampled retained-bytes fail is re-measured (dev-only, not shipped)

`allocStep` in `bench/torture/helpers/alloc-verdict.mjs` (the retained-bytes witness of
`bench/torture/zerogc-torture.mjs`) now re-measures a gc-profiler 1.16.0 verdict `fail` whose min rests on at
most half the batches because the rest inverted (`measuredBatches * 2 <= batches`, `invertedBatches > 0`,
settled), up to `ALLOC_ATTEMPTS` (3) (D-b146-1). A fail on the last attempt still FAILs, and a measured fail is
sticky (D-b146-2, in `bytesWitness`): a fail followed only by all-inverted re-measures still FAILs (with the
last measured fail's report), never INCONCLUSIVE; only a later pass clears it. A well-sampled fail is never
retried; a missing or non-integer batch count fails closed. Previously one CI run failed the `semantic
torture` step on churn-box: 2.9944 B/call vs floor 1, 7 of 8 batches inverted, so the min rested on one batch
(ubuntu node 22, gh run 41369296785; CI class 11). Gates: test/55 (11 new tests, 28 total: under-sampled retry,
last-attempt fail, the 4-of-8 boundary, fail-closed fields, the LAST measured fail reported on every non-pass end, sticky fail ([U, INV, INV] / [U, U, INV] /
[INV, U, INV] -> fail, [U, INV, PASS] -> pass), a real `checkAllocs` on the under-sampled shape);
zerogc-torture with `ZEROGC_BREAK=1` still FAILs on attempt 1/3.

### Fixed -- zerogc torture: an all-inverted retained-bytes witness is re-measured, then reported INCONCLUSIVE (dev-only, not shipped)

The retained-bytes witness in `bench/torture/zerogc-torture.mjs` (new helper
`bench/torture/helpers/alloc-verdict.mjs`) re-measures a run whose every batch bracket inverted
(gc-profiler 1.16.0 verdict `inconclusive`, `bytesPerCall` null, settled) up to 3 attempts
(`ALLOC_ATTEMPTS`). A well-sampled measured fail and an unsettled run are never retried (an unsettled run FAILs as
UNVERIFIABLE). A witness still unmeasured after 3 attempts is a labelled INCONCLUSIVE note, not a
FAIL: the scenario stands on its exact counters (`poolGrowths` / `totalAllocations` / `activeNodes`)
and, for steady scenarios, the scavenge + nursery window, and the PASS line says so ("(byte witness
INCONCLUSIVE on N scenario(s))"). Previously an inconclusive verdict failed the `semantic torture` CI
step (seen once: churn-plain, 8 inverted batches, ubuntu node 22). Gates: new
`test/55-zerogc-alloc-verdict.test.mjs` (17 tests).

### Added -- soak stream schemaVersion 2, `SOAK_NEARWRAP` (dev-only, not shipped)

The soak stream `SCHEMA_VERSION` is 2: the header carries `nearwrap` (null, or `{phase, k, rewrites, baseSha256,
derivedSha256}`) and the gates block carries the wrap job's 8 constants (`SEMI_SPACE_MB`, `WRAP_CHUNK`, `NS_K_CYCLE`,
`WRAP_MAX_NODES`, `W4_SAMPLE_MASK`, `REPR_TIMEOUT_MS`, `BASELINE_MAX_BYTES`, `NEARWRAP_K_MAX`). New key
`SOAK_NEARWRAP=<sign|zero>:<k>` (k 1..64) runs the lanes on a kernel derived by `bench/soak/nearwrap.mjs` with its
wrap counters preset k below their ceiling; it is never release evidence (`soak:report` exits 1 with its own
`NOT A RELEASE SOAK -- nearwrap`, after the mustfail / smoke / non-lite reasons). The header's `nearwrap` must match the config key, and the key is refused with
`SOAK_ENGINE` other than lite. A schemaVersion 1 stream is refused (`INTEGRITY -- header`).

### Added -- CI (dev-only, not shipped)

`.github/workflows/ci.yml` (npm test + torture on Node 22 / 24 / 26 and macOS Node 24;
parity, perf gate and a soak smoke checked by `soak:report` on Node 26.8.2) and
`soak-nightly.yml` (a release-shaped 33 x 200000 burn-in judged by `soak:report`,
`soak:teeth`, `soak:teeth:long`). The tree soak steps are report-only while teeth.mjs GAPS
lists P-TREE. `package-lock.json` is now committed. `test/47` guards the workflow files
(closed-world schema + sha256 pin).

### Changed -- engine: `isTrackingDeps` folded into `currentObserver` (LEDGER #30)

The separate `isTrackingDeps` boolean is gone. Tracking is now on iff
`currentObserver !== null` -- the flag and the observer pointer were always set and cleared
together, so the flag was pure redundancy in every hot read body. The read fast-paths
(`signal`/`computed` closures, `boxGet`/`boxComputedGet`) drop one guard, and
`executeEffect`/`pullComputed` drop two context stores per run. `untrack` and the
`subscribe` callbacks (callable and box) now null the observer for their window and restore
it gen-safely -- the observer is put back only if it survived the window
(`po.gen === pg`), mirroring `disposeNode`'s self-dispose guard so a body that disposes its
own observer inside `untrack` never re-seats a recycled slot. Equivalent to the measured
`futureVersions/K1-candidate-30.diff` (0 per-test conformance diffs, cold-process bench
2-10% faster). New standing witness `test/torture.mjs` (`npm run test:torture`) gates the
two hot paths with maxMajor 0 and a 0 B/op retention slope (b72: the phase-6 QS estimator -- one
measureAllocs call per attempt, 2e4-call pseudo-batches alternating 1 and 5 steps per call, up to 3 attempts;
it replaced min-over-batches, which read a 16 B per-batch constant as 0.0008 B/op),
the create/dispose cycle back to baseline, and the
effect-self-disposes-inside-untrack case; `@zakkster/lite-leak` joins as a devDependency
(runtime `dependencies` stay empty). Boundary suite `test/34-observer-fold.test.mjs` (24
cases: the `isTracking()` truth table, untrack depth 0..64, throwing untrack, self-dispose
inside untrack including slot recycling, subscribe self-dispose, createRoot / runWithOwner
inside untrack, nested-subscribe ownership, 1e4-cycle churn with a resident delta of 38 KB).
Pipeline: planner -> coder -> reviewer (rejected once, on docs) -> qa, all green.

### Added -- gate 1 runner `harness/conformance.mjs` (`node harness/run.mjs conformance [A] [B]`)

Runs the lite column of the external johnsoncodehk reactive-framework-test-suite (178
conformance + 18 behavioral cases, `REACTIVE_SUITE_PATH`) against one or two engines under the
suite's own `vite-node`, and prints a PER-TEST diff (a candidate that fixes one case and
breaks another keeps the same total). #179 is the documented absorption contract (LEDGER
#15). Exit 0 / 1 (difference) / 2 (suite or engine missing -- fail closed). Ported from the
LiteSignalExperimental fork's `harness/reactive-suite/run.mjs`, which counted pass/fail only.

### Added -- two VersionMatrix workloads

- `mux` (256 inputs -> one sum computed -> one effect): the long dep-list walk that exposed
  #10 and #12, absent from the five original workloads.
- `effect-fanout` (one source -> 512 effects): the effect-dense flush (bar 1b). The resident
  `broadcast-fanout` is a KAIROS shape that runs ONE effect per write, so it could not see
  an `executeEffect` / flush-loop regression.

### Added -- `harness/layout-ab.mjs` (`node harness/run.mjs layout [A] <B>`)

The instrument that caught #27, made permanent. One cold child process per cell, A/B order
alternated per rep; eight shapes; a 1e3-1e5 size sweep of a resident graph that states the crossover; a
resident-memory lane (`heapUsed + arrayBuffers`, forced full-GC time) including both sides
of two power-of-two link-count boundaries. Exits 1 if any child fails. Not a gate.

### Changed -- fail closed

- `harness/VersionMatrix/gate.mjs`: a floor or rolling capture missing for any manifest
  workload is now `NO EVIDENCE` (exit 3, recapture). It used to pass that axis vacuously,
  so a newly added workload gated nothing.
- Memory witnesses now count `heapUsed + arrayBuffers`, because `heapUsed` cannot see
  typed-array backing stores: the torture retention witnesses (`torture-soak`,
  `graph-fuzzer`, `scheduler-bench`, via the new `helpers.residentBytes()`), the zero-GC
  tests `04` and `09`, and the microscope's heap column. The perf-gate lane already judged
  `arrayBuffersKB`.

### Added -- soak harness tooling (dev-only, not shipped)

`bench/soak/` is a randomized burn-in of the engine against a naive reference model. Nothing here is in
`files[]`; `Signal.js`, `Watch.js` and `Signal.d.ts` are untouched by it.

- S1a/S1b: fail-closed `SOAK_*` config, seeds, JSONL stream, `SOAK_KERNEL` seam, provenance header, parity pin
  (`npm run soak:parity`); naive model, oracles O1c/O1e/O2/O4/O5/O6/O7a, op-script generator, executor and the GRAPH,
  BATCH, ERROR and NEST lanes (tests 40, 41 and 43). Against the published 1.5.2 the lanes find F5, F6, F7 and F15;
  the ERROR lane found F21 and F22.
- S1c: `gates.mjs` (verdict ladder; check-floor, taint-skip and coverage evidence gates that go INCONCLUSIVE, never
  PASS), `boundary.mjs` (forced-GC drain, tracker and WeakRef witness), `divergences.json` (DIV-F22 is temporary;
  DIV-F21 is fixed, fixedIn "A2-F21"), `main.mjs` (`npm run soak`, `soak:smoke`), `replay.mjs` and `shrink.mjs` (`soak:replay`, `soak:shrink`).
- soak: new hard oracle OB (batch-early-run, QA F5): an effect that already ran must not re-run inside an open batch;
  cycle `checks` gain OB.
- soak: provenance `gitInfo` scrubs GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE / GIT_COMMON_DIR / GIT_OBJECT_DIRECTORY
  from its git child env (exported `GIT_SCRUB_ENV`, QA F6), so an inherited variable can no longer make a soak header
  stamp another tree's SHA or dirty state. `GIT_CONFIG_*` stay inherited; config-level `core.worktree` is a known gap.
  No new config key.
- S1d: `SoakReport.mjs` (`npm run soak:report -- <stream>`) re-derives a stream's verdict with the code that judged it:
  exit 0 `verdict <V> (consistent)`, exit 1 `INTEGRITY -- <class>` or `NOT A RELEASE SOAK -- mustfail|smoke|non-lite|
  nearwrap|overridden-kernel|tree-parity|lane-subset|volume|provenance`, exit 2 CONFIG (test/46, 177 tests). Kernel identity is
  self-reported (residual).
- soak release policy (maintainer decision c): a tree run is release evidence only for the full roster at default
  volume (SOAK_OPS >= DEFAULT_OPS and >= DEFAULT_CYCLES completed cycles per lane; an interrupted cycle does not
  count) from a clean committed tree (gitSha a 40- or 64-hex commit sha, gitDirty false, gitError null); anything else
  prints `NOT A RELEASE
  SOAK -- lane-subset|volume|provenance`. A pinned control kernel skips that tree policy and prints `NOTE -- control
  kernel <name>, not release evidence`, exiting 0 unless mustfail / smoke / non-lite refuses it. The decision is the
  exported pure `releaseRefusal()`. `parity.json` also pins `config.mjs`
  and `SoakReport.mjs` (decision b; 23 pinned files then, 29 since 8c3eb9a, 33 since eb5acc2).
- Calibration: `calibration/calibrate.mjs` + `soak-calibration.json` (seed 0xC0FFEE, 11 x 100000 + smoke, headpatched
  and 1.5.2): DEFAULT_OPS 100000 and SCEN_MIN 8 kept; CHECK_FLOOR 1000 -> 10000, CHECK_FLOOR_SMOKE 250 -> 500,
  TAINT_SKIP_MAX 0.5 -> 0.35; drift guard in test/41 (superseded b74: the binding NEST cells are now the tree kernel's,
  see "Changed -- soak D4" above).
- Teeth: `teeth.mjs` (CHECKS / GAPS, ceiling 26, may only shrink / UNREACHABLE, `audit()`) and `_mustfail.mjs` (30
  controls through the real `main.mjs` on pinned scratch kernels). `npm run soak:teeth` (short), `soak:teeth:long`
  (L-* controls); `MUSTFAIL_LIST=1`, `MUSTFAIL_ONLY=<regex>`, `MUSTFAIL_HEADS=1`. `soak:report` prints
  `NOTE -- teeth GAP gate=<ids> oracle=<ids>`. test/45 audits the registry against literal ceilings.
- soak: the BATCH `cov-off` switch no longer leaks. `lanes/batch.mjs` guarded on script codes while the detector
  (`scenarios.mjs`) compares decoded values with `Object.is`; VALUE_POOL aliasing (codes 0 / -1 and 1 / -3 decode
  equal) let a revert through. The guard now compares decoded values: 0 hits on every `cov-off` cell and every
  `covOffSweep` cell (5 cov-off scenarios x 17 seeds x 2 kernels = 170 cells), clean streams byte-identical, and
  `T-cov-BATCH` is back on `--smoke`.
- soak: the ERROR lane gains OB in its hard oracles (decision e): a clean ERROR run performs OB 193019 (headpatched) /
  115043 (1.5.2) times at 11 x 100000, and OB is now each ERROR cell's least-performed oracle. At 11 x OPS_MIN ERROR
  OB (2152 / 1227) joins BATCH OB (8295 / 1789) and NEST O7a (413 / 502) below `CHECK_FLOOR`; only GRAPH clears it
  (superseded b74: the NEST cells 413 / 502 are fail-stopped rows; tree NEST O7a at 11 x OPS_MIN reads 672, and tree WIE
  O5 14323 also clears).
- soak: test/41 (40 tests, now ~32 s on an M4 Pro) adds a live large-world probe (decision d): main.mjs
  runs GRAPH 11 x 33000 on headpatched and its fold must equal the recorded `probe.fold`, with one LARGE world in
  every
  cycle. The pinned set drops `main.mjs` and `calibrate.mjs` (an edit of either was a ~13-minute recut) and adds
  `kinds.mjs` and `bench/torture/helpers/index.mjs`. Recut 2026-10-17 (UTC): one `--timed` run of 737 s under quiet-lock
  (sequential children, throughput REPORTED and PRELIMINARY: host noisy, load 2.67 at start, 9.30 at end; decides no
  gate); the `kernels.*.full` / `smoke` counts are unchanged.

### Docs

`LEDGER.md` gains the laws' size-axis and allocation-site corollaries, Law 7 (creation cost
is survival, not allocation), section G (#27 / #28 and the independent re-measure), section
H (the 2026-09 weak-point analysis of Andrii's harness: #29 rejected, #30 candidate, #31
null), and the new gate rules. README's VersionMatrix section lists all seven workloads.
`LEDGER.md` section J records two engine defects found by the 1.6.0 soak work: #34 (F20,
int32 closure counters allocate on pointer-compressed V8; open) and #35 (F21, stale queue after a
CycleError; fixed in this cycle, with KNOWN residuals R1 / R2). New `decisions/0001-soak-design.md` (dev-only ADR) records the soak design, the
F5 / F6 decisions and their rejected alternatives.
README's "Counter widths and wrap limits" table (inside "The case for object pooling", also in `llms.txt`) states each
engine counter's width, exact wrap condition and pin; its `nodeSeq` row spells out the consequences of node id 0 at
allocation k * 2^32 (an `onGraphMutation` listener that reads `intB === 0` as "no second id" without the opcode misreads
a link to node 0; `restore()` throws a `TypeError` on a node id or `ownerId` of 0) and that `destroy()` does not reset
`nodeSeq`. Docs only; no engine change.

## [1.5.2] -- 2026-09-19

Dev-only session: a standing, self-validating zero-GC judge. `Signal.js` is
byte-identical to 1.5.1 except the version banner comment; no API change, no
behavior change, no engine logic moved. `Watch.js`, `bench/`, `harness/`, and
`conformance/` are untouched.

### Added -- perf-gate lane (dev-only, engine-frozen)

`@zakkster/lite-perf-gate` (`^1.4.2`, devDependency only -- runtime `dependencies`
stay empty) joins as the standing verdict on lite-signal's headline zero-GC
claim. New file `test/32-perf-gate.test.mjs` wires `zgcSuite()` over seven
claimed-zero steady-state paths, each anchored to its `llms.txt` "Performance
characteristics" claim and warmed inside `setup()` so the measurement window
sees only steady state: `set-propagate` (1 signal -> 8 computeds -> 1 effect,
synchronous flush), `computed-cache-hit`, `computed-recompute-stable`,
`effect-rerun-stable`, `peek`, `batch-flush` (3 sets/batch), and
`box-set-propagate` (the 1.5.0 `signalBox`/`computedBox` surface). Five signals
judge every run -- scavenges, engine counters (`totalAllocations` /
`totalDisposals` / `poolGrowths`, all budgeted to 0 via per-scenario
`statsOf`), retained heap, old-gen, and external/arrayBuffers -- at two scales
(N and k*N), with positive/negative/large detector controls validated on every
invocation. Two permanent negative controls keep the gate honest: a per-op
object allocator and a per-op `signal()`+`dispose` churn (the documented
264 B/op creation path); both MUST trip the gate.

New script `test:gate` (`node --expose-gc --max-semi-space-size=4 --test
test/32-perf-gate.test.mjs`) runs the gate for real; it is appended to
`test:all`. The gate file guards on `--expose-gc` AND `--max-semi-space-size=4`
and otherwise emits ONE loud named skip, so plain `npm test` stays green: this
lane adds exactly one loud named skip over 1.5.1 (pass count unchanged; the
other skip is the architecturally-N/A SSR case). `node:test`'s absolute leaf
tally is node-version-sensitive -- on node v26.8.2 `npm test` reports 513 pass /
2 skip. The 16MB `test:gc` lane never produces a false red. Thresholds are lite-perf-gate
defaults, untouched.

### Docs

`llms.txt` gains the perf-gate version note and the fixed 13-key `RegistryStats`
interface block (`nodePoolPopulation` / `linkPoolPopulation` were described in
prose since 1.5.0 but missing from the interface listing). README Testing
strategy gains the gate lane.

## [1.5.1] -- 2026-09-05

Docs + verification patch. `Signal.js` is byte-identical to 1.5.0 except the
version banner comment; no API change, no behavior change. Ships the corrected
allocation economics below to the `latest` line while `1.6.0-rc` bakes.

### Added -- mint-cycle allocation anatomy probe (harness, no engine change)

A dedicated probe (`harness/mint-anatomy.mjs`, dispatched as `mint`) pins the
per-op heap cost of every creation primitive's mint+dispose cycle on a pre-grown
fixed-ceiling registry (`createRegistry({maxNodes:1<<16, maxLinks:1<<18,
onCapacityExceeded:"throw"})`). Fresh child process per (variant, warmup) cell --
JIT tier state poisons same-process comparisons. `Signal.js` / `Signal.d.ts`
untouched; this is verification + attribution only.

**Corrected numbers** (all-space B/op, node v26.3.1 darwin/arm64, pre-grown
throw-policy registry, slope over ops windows {1000,4000,16000} so the sampler
constant cancels):

| cycle (mint + dispose) | all-space B/op | note                                    |
| ---------------------- | -------------: | --------------------------------------- |
| `signal(1)` + dispose  |            264 | tier-invariant                          |
| `computed(fn)` + dispose |          208 | 4 own props, no `set`/`update`          |
| `effect(fn)` + disposeFn() |        160 | 2-prop disposer + 3-slot context        |
| `signalBox(1)` + dispose |           56 | `Object.create(proto)` handle, 0 closures |
| `computedBox(fn)` + dispose |        56 | same                                    |
| dispose side (all forms) |            0 | mint-and-hold equals the cycle to +-0.3 B |

LiteStore LS-06's ~209 B for the signal cycle was a **new-space-only reading at a
pre-TurboFan tier**: below ~15-25k lifetime mints, ~56 B/op of closure-feedback
plumbing lands in OLD space, invisible to a `new_space` delta. The total was
always 264. `--no-turbofan` freezes the new-space witness at 208 forever;
`--no-maglev` shows 264 immediately; all-space totals never move (264.3 at every
tier). Hence the methodology rule this probe enforces (P3, and the sampling-profiler
cross-check in the findings): **allocation accounting must sum `space_used_size`
over ALL heap spaces** -- a new-space-only delta is valid only for scavenge-churn
characterization, never for per-op cost.

**Pooling accessor closures with their nodes -- evaluated and REJECTED (fail-open).**
Reusing one accessor-closure identity across dispose/reuse makes a retained stale
handle and a fresh handle *the same object* (`a === b`), so both holders share one
captured `birthGen` and the ABA gen-guard -- checked at the only place it runs and
pinned by `probe-c1-stale-set` / `probe-c1-stale-read` -- becomes undecidable: a
stale `a()` reads the recycled slot's new resident, a stale `a.set()` overwrites
it. That fails open; suite law is fail closed. **Fresh accessor identity per mint
is load-bearing** for the stale-handle contract and cannot be repaired by any stamp
placement. The callable path's ~264 B is therefore the documented, irreducible
price of `count()` / `count.set(x)` ergonomics; **`signalBox` (56 B/op, same graph,
same but DECIDABLE guard -- each box carries its own `NODE_GEN`) is the sanctioned
cheap path** (-79%). FinalizationRegistry-gated recycling is semantically sound but
allocates per mint, makes reuse GC-scheduled, and retains every accessor until
finalization -- rejected too.

Run it: `node harness/run.mjs mint [--verify]` (`--verify` applies relative pins
P1..P5; exit 0 iff every cell succeeded and every pin passed).

### Added -- attribution instrument set (harness-only, none ship in the tarball)

- `harness/costmodel.mjs`, `creation-anatomy.mjs` (+ child), `floors.mjs`
  (+ `floors-history.json`), `jit-health.mjs` (+ `jit-baseline.json`),
  `trend.mjs`, `visit-anatomy.mjs`; VersionMatrix `creation-churn` workload +
  same-host 1.3.0/1.5.0 reference baselines. Verification instruments only.

### Changed

- devDependencies: `@zakkster/lite-devtools` ^1.2.0 -> ^1.3.1,
  `@zakkster/lite-gc-profiler` ^1.15.0 -> ^1.16.0 (the instrument versions the
  suite is gated with). Runtime dependencies remain zero.

## [1.5.0] -- 2026-08-21

**Stable 1.5.0.** Graduates `1.5.0-rc.3` to the release line with **no further engine
change** -- `Signal.js` / `Signal.d.ts` are byte-identical to rc.3 past the version
header, and the zero-GC gates (`bench/torture/run.mjs` 22/22) are unchanged. This is
the first stable to carry the **1.4.5 `createRegistry` input validation** (folded in
at rc.3; see below) on top of the 1.5.0 surface: `signalBox` / `computedBox`,
`createRoot`, and `getOwner` / `runWithOwner`. Drop-in over 1.4.5 for the callable
API; the only observable delta on existing code is `stats()` growing 11 -> 13 keys
(purely additive). The full rc/beta history is retained below.

## [1.5.0-rc.3] -- 2026-08-20

Backports the **1.4.5 `createRegistry` input validation** (all four findings) onto
the rc.2 engine. This is the first engine change since the RC line began -- the hot
paths are still byte-identical to 1.4.0; only `createRegistry`'s *cold* construction
path gained validation, so the zero-GC gates (`bench/torture/run.mjs` 22/22) are
unchanged. If you had a typo in your registry config, you will now hear about it.

### Added -- createRegistry validates its config (fail closed)

- **Bounded eager construction.** `prealloc:"eager"` with a non-finite or absurd
  capacity (`maxNodes:Infinity`, `maxNodes:1e9`) previously ran an unbounded
  construction loop and killed the process with an **uncatchable SIGABRT**. It now
  throws a `TypeError` **by name**, before allocating, gated on `(maxNodes+maxLinks)`
  against a ceiling of `1<<24` (16,777,216) objects. `prealloc:"lazy"` keeps its
  unbounded on-demand ledger, untouched.
- **Per-option validation by name.** `maxNodes` / `maxLinks` / `maxFlushPasses` must
  be finite integers `>= 1`; `prealloc` must be exactly `"eager"` | `"lazy"`;
  `onCapacityExceeded` must be exactly `"throw"` | `"grow"`. Each bad value throws a
  `TypeError` prefixed `createRegistry: "<option>"` at construction -- not a delayed
  internal `nextFree` TypeError on first use.
- **Config-shape gate.** A non-object, `null`, or array `config` throws
  `createRegistry: "config"` rather than dying later.
- **Unknown-key rejection with did-you-mean.** An unrecognized key throws with a
  Levenshtein suggestion (`maxNods` -> `maxNodes`, `preAlloc` -> `prealloc`) instead
  of being silently ignored.
- **`stats()` gains `nodePoolPopulation` / `linkPoolPopulation`** -- the TRUE count
  of physically constructed nodes/links (`nodePool.length` / `linkPool.length`),
  distinct from the `*Capacity` ledgers. A silently mis-set `prealloc` is now
  observable (population 0 under lazy) instead of telemetry-blind. **This is the one
  observable API change: `stats()` grows 11 -> 13 keys, purely additive** -- no
  existing key changed; only an exact key-*count* assertion is affected (updated
  in `test/03-pool.test.mjs`).

### Tests

`test/30-config-validation.test.mjs` adds the full 25-config matrix, the did-you-mean
cases, the eager ceiling, the population contract, and the three OOM rows as isolated
child-process cases (`test/30-config-oom.child.mjs`) proving the fixed engine throws
+ exits 0 under a 256 MB cap where the unvalidated engine died.

## [1.5.0-rc.2] -- 2026-08-18

Version-only bump over rc.1; engine byte-identical past the header. Superseded by
rc.3, the first entry to carry an engine change.

## [1.5.0-rc.1] -- 2026-07-27

Release candidate for 1.5.0. Promotes `1.5.0-beta.8` with **no engine change** --
`Signal.js` and `Signal.d.ts` are FROZEN: byte-identical to beta.8, hot paths
byte-identical to 1.4.0. What this RC finalises is the *torture surface*: it is
brought to full **parity with 1.4.4** at **22 scenarios (19 semantic + 3 soak)**.
This work is **verification-only** -- the added test/bench material OBSERVES the
frozen engine and pins its ACTUAL behaviour; nothing in the engine moved.

### Changed -- the torture suite is now at full 1.4.4 parity (22 scenarios)

The `bench/torture/` runner (`run.mjs`) now registers **22** scenarios in two
groups -- **19 semantic + 3 soak** -- up from the sixteen (13 semantic + 3 soak)
the earlier RC listed. Six scenarios are finalised here, ported from 1.4.4 and
re-pointed / re-targeted to the surface 1.5.0 actually ships:

- `owner-torture` -- getOwner/runWithOwner capture-restore, live adoption +
  cascade-dispose, ABA stale-handle -> rooted degradation, dep isolation. 1.5.0
  has no `createScope`, so every owner scope is built from an **effect as the
  unit of ownership** (getOwner() inside an effect body captures that effect;
  its stop() cascade-disposes adopted children).
- `error-torture` -- throwing effect bodies: per-effect buffering, exact-order
  `AggregateError`, single-throw re-thrown unwrapped, buffer drain flat over
  4096 throw/clean cycles. Confirmed byte-identical to 1.4.4 (Signal.js :816 /
  :823-825 / :829-839).
- `deep-chain-torture` -- `pullComputed` recursion fails closed with a
  **RangeError** at depth; the iterative push path stays open at equal depth.
- `zerogc-torture` -- the zero-GC hot path made falsifiable via
  `@zakkster/lite-gc-profiler` (a **dev-only** dependency; `dependencies` stays
  empty). `ZEROGC_BREAK=1` self-test confirmed to reject a planted allocation.
- `introspect-torture` -- describe/forEach*/hasObservers/ownerOf + the ABA
  gen-stamp guard. Section 7 (ownerOf/forEachOwned) re-targeted off `createScope`
  onto an effect-body owner.
- `lifecycle-torture` -- createRoot detachment + destroy registry reset; the
  root-vs-owner scenario nests `createRoot` inside an effect body so detachment
  is observable. `destroy()` leaves `stats().activeNodes === 0`.

**First-time execution on the 1.5.0 engine.** Several lanes that only ever
SKIPPED on earlier cuts now EXECUTE here for the first time: `box-torture`
(signalBox/computedBox), the **`churn-box`** lane inside `zerogc-torture`
(signalBox create+dispose churn -- retains 0 B/call, `poolGrowths` delta 0,
`activeNodes` back to baseline), and the owner/root lifecycle scenarios
(`lifecycle-torture` + `owner-torture` via getOwner/runWithOwner/createRoot).

Every scenario feature-detects and **skips cleanly** below the version that
introduces its feature. On the 1.5.0 engine the runner executes **15 semantic
scenarios** and reports a clean SKIP for the four feature-gated later-version
ones: `scope-torture` (1.6.0 `createScope`), `flush-torture` (1.7.0
`flushStrategy`), `cleanup-return-torture` (1.8.0 effect-return cleanup), and
`dispose-torture` (1.9.0 `Symbol.dispose`). Each of the three soaks now carries
an `Int32Array` value-correctness oracle (allocated once, a rotating sampled
window per tick with zero per-tick allocation, a full sweep at teardown).

**Final verification for this RC (`--expose-gc`):**

| group | result |
| ----- | ------ |
| `torture:semantic` | 19/19 pass -- 15 executed, 4 clean skips (scope/flush/cleanup-return/dispose) |
| `torture:soak` | 3/3 pass -- zero errors, every pool back to its leaf-only floor, oracle sweeps 0 mismatches |

The mutation-evidence table in `bench/torture/README.md` is unchanged and still
holds: the soaks catch 1 of 5 injected engine defects, the semantic files catch
5 of 5, and each of the feature-scoped mutants is caught only by its dedicated
scenario.

### Changed -- README and llms.txt torture sections corrected

Both root docs now describe the **22-scenario suite (19 semantic + 3 soak)**, the
15-run / 4-skip split on the 1.5.0 engine, the six scenarios finalised in this RC,
and the feature gates -- matching `bench/torture/run.mjs`. The unit test count is
updated for the new `test/29-throwing-equals` (7 tests).

### Added -- test/29-throwing-equals

A new `test/29-throwing-equals.test.mjs` (7 `it()` across three call sites)
pins the behaviour of a user `equals` predicate that THROWS at each of the three
LOGICAL sites the engine invokes it on the callable surface: signal-set pre-check
(Signal.js :1096), batch-revert check (:1103), and computed re-eval (:977). A
raw grep shows five physical `eq()` calls because 1.5.0's `signalBox` mirrors the
callable set path with its own pre-check/revert pair (:1201 / :1208); they
collapse to the same three logical sites and are byte-identical in logic. No
behavioral divergence from 1.4.4 was observed -- every assertion holds identically.

### Notes -- unit suite and the devtools real-boot rig

The unit suite is **461 tests: 460 pass + 1 skip, 0 fail** (the architectural SSR
N/A in `17-reactivity`) in the full workspace, i.e. with the sibling
`@zakkster/lite-devtools` resolvable, and now includes the 7-test
`test/29-throwing-equals`. `test/25-devtools-real-boot.test.mjs` is a 10-test
real-rig that boots the installed Devtools against the local engine; a bare
checkout without that sibling cannot resolve the specifier and reports 10 fewer.
No engine test regressed; the gap is purely the sibling package's presence.
`@zakkster/lite-gc-profiler` is added to `devDependencies` for `zerogc-torture`;
it is dev-only and `dependencies` stays empty (zero runtime deps).

Nothing new ships in the tarball: `files[]` still excludes `bench/`, so this RC's
publishable surface (`Signal.js`, `Signal.d.ts`, `Watch.js`, docs) is identical
in bytes to beta.8 apart from the version strings. Drop-in over 1.5.0-beta.8.

## [1.5.0-beta.8] -- 2026-07-22

### Added -- `box-torture`, and the torture suite reaches the box surface

The 1.4.1 torture reorganization -- one runner (`bench/torture/run.mjs`), the
`semantic` / `soak` split, the shared `helpers/`, and the five semantic
scenarios -- is the floor this release builds on. 1.5.0 adds a sixth semantic
scenario, `box-torture`, targeting the new `signalBox` / `computedBox` surface.

The boxes are documented as the same `ReactiveNode` and the same zero-GC
read/write path as the callable forms, with full interop in one graph. That is
precisely the kind of claim that rots silently: a divergence between the two
representations produces correct-looking behaviour in any test that exercises
only one of them. So `box-torture` does not lead with box-specific unit
assertions. Its centrepiece is the same differential fuzz `oracle-fuzzer` runs --
a random DAG checked against an independent uncached reference evaluator -- with
**every node independently realised as either a callable or a box**. The
reference does not know which is which. If the two representations ever disagree
on a value, on equality, or on dynamic dependency tracking, a mixed graph is
where it surfaces and a single-representation suite never would. The remainder
pins the surface the callables do not have (`subscribe` immediate-fire /
untracked-callback / idempotent-disposer, `update`) and the allocation-light
representation itself (zero own enumerable data beyond the two internal handle
slots, a stable shared prototype, never `setPrototypeOf`) -- the last being a
design law, not an implementation detail.

Mutation-verified, and the mixed-graph dimension is not decorative:

| mutant | caught by | missed by |
| ------ | --------- | --------- |
| `boxGet` skips dependency tracking | box-torture (299/300 seeds) + unit `24-signalbox` | -- |
| `computedBox` default equality `Object.is` -> `===` | **box-torture only** (33/300 seeds) | unit `24-signalbox` (12/12 pass), callable-only `oracle-fuzzer` (400/400 pass) |

The second row is the reason the scenario exists. A `computedBox` that silently
downgrades its default equality is invisible to the box unit suite and to the
callable fuzzer; only a graph that mixes both representations and fuzzes the
`-0` / `NaN` value boundary at a box-computed node position catches it.

`24-signalbox` moves from `{skip:true}` (its state on the 1.4.x line, where the
API did not exist) to fully live. The unit count rises to **453 passing** (1
skip, the architectural SSR N/A in `17-reactivity`), up from 405 on 1.4.1.

### Changed -- torture sources are ASCII (again)

`bench/torture/box-torture.mjs` shipped with em dashes and box-drawing
characters, and `helpers/index.mjs` had regained them. `Signal.js` is pure ASCII
and the ecosystem source rule permits only the sanctioned multiplication and
micro signs, so both were normalised (`--`, `<=`, `-`). The published surface is
unaffected either way -- `files[]` excludes `bench/`.

### Changed -- benchmark harness rewritten (bench protocol v3, breaking)

`bench/` is rebuilt around three instruments with fixed, non-shared configs and a
machine-generated `#STAMP` on every output (engine + harness sha256, the live
registry config echoed from the same frozen object handed to `createRegistry`,
host, node): the **microscope** (`benchmark.mjs` -- lite's recommended eager config
on six first-party shapes), the **mirror** (`mirror.mjs` + `sweep.mjs` -- Andrii's
canonical adapter verbatim, cross-framework rows diffing 1:1 against his log), and
**version economics** (`harness/toe-to-toe`). Hand-written result headers are
abolished; nothing is publishable without a `#STAMP`. See `bench/README.md`.

### Deprecated -- `bench-reactive-legacy`

The pre-v3 five-framework reactivity suite (`benchmarkReactive.mjs`) is retained one
release as `bench-reactive-legacy` and will be **removed after 1.5.1**. Use the
mirror for cross-framework standing.

### Added -- Coveralls coverage badge

README carries a Coveralls badge; lcov is produced by `npm run test:report`
(`coveralls-next` in devDependencies).


### Fixed -- dangling re-tracking cursor on source disposal (crash)

Disposing a signal/computed from inside an observer that had linked it on the
previous run, but had not yet re-read it on the current run, crashed with
`TypeError: Cannot set properties of null (setting 'headSub')`. `disposeNode`'s
sub-list teardown freed the link while the observer's re-tracking cursor
(`activeObserverCurrentDep`) was still parked on it; `severTail` then walked from
a freed link, wiped the observer's `headDep`, and double-freed the link. Reachable
from the plain public API (see `COVERAGE-NOTES.md` for the repro). Fixed with a
one-line cursor repair in `disposeNode` (advance the cursor to the next surviving
dep before the free); O(1), disposal path only, no steady-state cost. The now-dead
`freeLink` `-1` defensive ternaries were removed with it. Pinned by a regression
test in `test/12-coverage.test.mjs`.

### Changed -- branch coverage closed to 100%

Branch coverage on `Signal.js` went `97.35% -> 100%`. Three reachable branches
gained tests (`allocateLink` dead-target gate, `executeEffect` scheduler
re-entrancy, `computed` stale-handle read), the new box + owner surface gained
tests (box stale-handle guards, `computedBox` `equals`, top-level `getOwner` /
`runWithOwner` delegators), and the two provably-unreachable clamps (link-ledger,
`batchEpoch` wraparound) carry `/* c8 ignore */` with proofs. See
`COVERAGE-NOTES.md`; reconfirm under codify.

### Tooling -- harness reorganization (no engine change)

The loose `harness/` probes are now routed through a single dispatcher
(`harness/run.mjs`) and exposed as npm scripts: `harness:field`,
`harness:dispose`, `harness:churn`, `harness:owner`, `harness:creation`, and
`harness:all` (field + dispose + churn in sequence). `harness:field` is the
portable fieldkit verify + cold-child A/B bench; the rest map one-to-one to the
existing probe files. Paths resolve from the dispatcher, so the working
directory no longer matters.

The empirical owner-recycling reproducer is documented at its real home,
`harness/owner-hazard-repro.mjs`; the earlier `Publications/...` citations in
README / CHANGELOG / llms.txt pointed at a path the file was never in, and are
corrected. The broken parent/child link in the createComputations matrix
(`creation-isolated.mjs` now resolves `andrii-isolated-child.mjs`) is repaired.

Six settled one-off probes -- the five from the 1.2.0 -> 1.2.1 construction-
shape regression hunt, plus the superseded `repro-set-after-dispose.mjs` (its
invariant now pinned by `test/07-dispose` and `test/26-free-list-invariant`) --
are parked in `harness/attic/` with a README explaining each. `Signal.js` is
untouched and the published `files[]` whitelist is unchanged, so installed
tarballs are byte-identical; this is a repo-tooling change only.

## [1.5.0-beta.2] -- 2026-07-XX

The re-attach companion to `createRoot`: **`getOwner`** and **`runWithOwner`**
ship on the same additive-surface story as 1.5.0. **No engine change.** The
hot-path function bodies (`pullComputed`, `markDownstream`, `executeEffect`,
`flushEffects`, `allocateLink`, `severTail`, `createNode`, `runCleanup`,
`disposeNode`) are **verified byte-identical to 1.5.0-beta.1** via sha256 over
their extracted bodies. The new primitives are ~20 lines of user-API code plus
two top-level bindings; every read of `currentOwner` still happens at the same
sites (creation, effect body save/restore, cleanup), and the propagation path
remains owner-free per the `markDownstream` invariant comment. Drop-in over
1.5.0-beta.1.

### Added -- `getOwner()` and `runWithOwner(ownerHandle, fn)`

`getOwner()` returns an **opaque, gen-stamped handle** for the current
lifecycle owner (or `undefined` outside any effect/computed body).
`runWithOwner(handle, fn)` runs `fn` with that handle re-installed as the
current owner: effects and computeds created directly in `fn` are adopted
by that owner and cascade-dispose when it re-runs or is disposed. Nulls
the tracking observer for the duration of `fn` (Solid semantics, matching
`createRoot`'s pairing) so accidental cross-async edges cannot form.

The handles use the same `describeNode` / `liveNode` ABA-guard machinery
that `describe` / `nodeId` / `forEachOwned` / `ownerOf` have used since
1.2.1: a returned descriptor carries an internal `NODE_GEN` stamp, and
`runWithOwner` resolves via `liveNode()` which checks that the stamp
still matches the pool slot's current gen. Stale, null, undefined, or
non-tracker handles all **degrade to rooted execution** -- `currentOwner`
set to `null`, `fn` runs, created children survive without adoption, and
the caller is responsible for their disposal (the same contract as
`createRoot`).

### Fixed -- the two hazards the gen guard exists to prevent

The design was originally sketched with raw node pointers -- `getOwner()
{ return currentOwner; }` and `runWithOwner(node, fn) { const p =
currentOwner; currentOwner = node; ... }`. That shape is broken in this
engine because nodes are pooled and the LIFO free list recycles a
disposed owner's slot into whatever effect/computed is allocated next.
Two failure modes were empirically reproduced against a 1.5.0-beta
engine patched with the raw-pointer alternative
(`harness/owner-hazard-repro.mjs`):

- **Recycled-slot cascade death.** Owner A captured; A disposed; effect B
  allocated (LIFO -> same slot); `runWithOwner(captured)` silently
  adopts the continuation into B; B's re-run cascade-disposes it.
  Measured on the unsafe engine: continuation ran 1 time before
  stranger disposal, 1 time after (should have been 2, then 3).
- **Corpse adoption = engine crash.** Same capture, slot NOT yet
  recycled; `runWithOwner(captured, () => effect(...))` splices a child
  into a disposed owner's `firstOwned` list; the next disposal walk
  recurses without termination. Measured: `RangeError: Maximum call
  stack size exceeded` at `runCleanup` / `disposeNode`. Not a leak, a
  crash.

Both hazards are pinned in `test/28-run-with-owner.test.mjs` and both
fail on the raw-pointer sketch; both pass on the shipped
`describeNode` / `liveNode` implementation. The safe implementation
degrades both hazards to rooted execution (the continuation runs and
survives independently of any stranger's lifecycle -- the only honest
semantics for "the scope you captured no longer exists").

### Added -- `test/28-run-with-owner.test.mjs`

**16 tests**, structured to catch the failure modes above rather than
just the microtask happy path:

- Basic shape (7 tests): `getOwner()` returns undefined outside any
  effect/computed and a descriptor inside; `runWithOwner` adopts a
  nested effect into the captured owner, nulls the tracking observer
  for reads directly in `fn`, returns whatever `fn` returns, restores
  previous owner/observer/tracking on return AND on throw, and nests
  correctly (inner switches, outer unwinds).
- Degradation (3 tests): `null` / `undefined` / a signal handle all
  degrade to rooted execution and the created effect works normally
  (fires on updates, disposable).
- Hazard pins (3 tests, plus a composed test): the recycled-slot cascade
  and the corpse-adoption case, each with allocation pressure applied
  BEFORE `runWithOwner` (a stranger effect is created to force slot
  recycling), so the ABA guard is genuinely exercised. A follow-up
  composed test asserts the continuation survives both the stranger's
  re-runs and its disposal.

Full test suite on 1.5.0-beta.2: **455 total** (439 pre-existing +
16 new), 444 pass, 0 fail, 1 skip (SSR N/A), 10 cancelled (the
`25-devtools-real-boot` cases that need `@zakkster/lite-devtools`
installed as a peer -- pre-existing, unrelated).

### Added -- `harness/owner-hazard-repro.mjs`

A standalone reproducer for the two hazards, callable against any engine
(`node owner-hazard-repro.mjs <path-to-Signal.js>`). Prints
`VERDICT: SAFE` on the shipping implementation, `VERDICT: CORRUPTED` +
a stack overflow on the raw-pointer sketch. Kept in `harness/`
alongside the other run-on-demand probes rather than under `test/` so it can
travel to other engines (a candidate 1.6, or a rejected candidate you
want to confirm) without dragging the whole test tree along.

### Verified -- no hot-path change vs 1.5.0-beta.1

sha256 over the extracted function bodies of `pullComputed`,
`markDownstream`, `executeEffect`, `flushEffects`, `allocateLink`,
`severTail`, `createNode`, `runCleanup`, and `disposeNode` matches
1.5.0-beta.1 byte-for-byte. `currentOwner` is written by exactly the
sites that wrote it before (creation adoption, effect-body save/restore,
cleanup), plus the two new user-API primitives. Propagation
(`markDownstream`) remains owner-free per its documented invariant.

### Not shipped

- Watch.js needs no changes -- `watch` / `when` / `whenAsync` create
  effects through the normal path and inherit correct adoption under
  `runWithOwner` automatically. Verified against the safe engine.
- `runWithOwner` deliberately does NOT accept a callable `signal`
  handle as an "owner" (signals cannot own). It falls through to
  rooted execution instead, matching the shape of every other
  handle-taking introspection API.

## [1.5.0-beta.1] -- 2026-06-XX

The API-surface minor: two new **non-callable, allocation-light** reactive
primitives, `signalBox` and `computedBox`, land alongside the existing callable
`signal` / `computed`; and **`createRoot`** lands as the ownership escape hatch
the owner tree was designed for. They wrap the same `ReactiveNode` machinery and
interoperate freely in one graph -- a box can depend on a callable and vice
versa -- so this is an additive surface, not a second engine. Drop-in over 1.4.0:
the callable API, hot paths, and `stats()` shape are unchanged; the boxes are new
exports and the `24-signalbox` suite (staged `{skip:true}` since 1.3.0) now runs
and passes. The 1.3.0 eager pool default carries forward (`prealloc: "eager"`).

### Added -- `signalBox(initial, opts?)` and `computedBox(fn, opts?)`

Non-callable variants that return a plain object on a shared prototype instead of
a callable function:

- **`signalBox`** returns `{ get, set, peek, update, subscribe }`.
- **`computedBox`** returns `{ get, peek, subscribe }` (no `set` / `update` --
  it is derived).

Both are exported as registry methods *and* as top-level helpers bound to the
default registry, mirroring `signal` / `computed`. The `opts.equals` custom
equality option is supported on both, same default (`Object.is`).

**Why a second shape.** The callable API (`count()`, `count.set(x)`) is the most
ergonomic surface, but constructing a callable means building a function object
and hanging methods/state off it. For code that creates *many* short-lived
reactive cells, or that wants a plain serializable-looking handle, the box trades
call ergonomics for cheaper construction:

- **Box creation is faster than callable** -- on this host, 10,000 `signalBox`
  in ~10ms vs ~18ms for 10,000 callable `signal` (about 1.7x cheaper),
  because `Object.create(proto)` is cheaper than allocating a closure with
  attached properties.
- **The hot read/write path stays zero-GC** -- 200,000 box writes through a
  256-wide graph allocate nothing and grow the pool zero times. The box is a
  thin handle over the same pooled node; only the *handle object* differs from
  the callable, and it is created once.

### Engineering note -- monomorphic boxes via `Object.create`, not `setPrototypeOf`

Each box is built with `Object.create(SIGNAL_BOX_PROTO)` (resp.
`COMPUTED_BOX_PROTO`) and then has its two own properties (`NODE_PTR`,
`NODE_GEN`) added in a fixed order. This is deliberate: using `setPrototypeOf`
on an already-constructed object transitions it to dictionary mode and forces the
method-call inline caches at `box.get()` / `box.set()` to megamorphic. Building on
the shared prototype from the start keeps every box monomorphic, so the method
calls stay inline-cached and fast. This is the same class of V8-closure-tax
avoidance the engine applies throughout; a rejected earlier prototype that used
`setPrototypeOf` regressed box method calls and was not shipped.

### Interop -- one graph, two handle shapes

A box and a callable handle wrap the same kind of `ReactiveNode`. Verified both
directions: a callable `computed` that reads `box.get()` tracks the box as a
dependency and updates correctly; a `computedBox` that reads a callable
`signal()` does the same. Glitch-freedom, batching, ownership/auto-disposal, and
the introspection surface all apply uniformly -- a box node is indistinguishable
from a callable node to the graph, the owner tree, and devtools.

### Added -- `test/24-signalbox_test.mjs` activated (12 tests)

The suite that was committed-but-skipped since 1.3.0 now runs against the real
implementation. The 9 originally-staged tests cover box get/set/peek/update,
computedBox derive + memoize, peek-does-not-track, subscribe fires-and-untracks,
box<->callable interop both directions, batch coalescing across boxes, dispose
stopping updates with ABA-safety, and the `equals` short-circuit. The 3
box-coverage additions for 1.5.0 cover `computedBox.peek` (track-free read on
the derived shape), the set-then-revert net no-op in a batch (pre-batch revert
applies to box writes too), and the top-level `signalBox` / `computedBox`
helpers binding to the default registry with full callable interop. All 12 pass.

### Added -- `createRoot(fn)` (ownership escape hatch)

`createRoot` runs `fn` in a **detached ownership scope**: effects and computeds
created inside `fn` are not adopted by the enclosing owner, so they survive the
enclosing effect's re-runs and disposal. The caller owns their lifecycle (there
is no parent to auto-dispose them -- `fn` typically returns a disposer or the
created handle). Exported as a registry method and a top-level helper, mirroring
`signal` / `computed` / `untrack`.

**Why it exists.** The owner tree's defining behavior is that owned children
dispose with their parent -- correct and intended (pinned by the cleanup-ordering
tests since 1.2.0). But that makes one pattern a footgun: lazily spawning a
*long-lived* node from *inside* a consumer effect. The spawned node is adopted by
the consumer, so the consumer's next re-run cascade-disposes it. This is not an
engine defect -- it is the ownership model working as designed -- but until now
there was no sanctioned way to opt a child *out* of ownership. `createRoot` is
that opt-out. The engine head comment has named `runWithOwner` / `createRoot` as
the intended future API for exactly this since the owner/observer split shipped
in 1.2.0 (`currentOwner` and `currentObserver` were made distinct pointers
precisely so ownership could be detached without affecting tracking); 1.5.0
delivers the first of the two.

**What it detaches.** For the duration of `fn`, both `currentOwner` and
`currentObserver` (and the tracking flag) are nulled, so neither ownership nor a
reactive dependency leaks from `fn`'s direct body into the enclosing scope. Inner
effect / computed bodies still establish their own owner+observer scopes as
usual -- only the boundary at `fn` is detached. Mirrors Solid's `createRoot` on
the lifecycle axis.

**Who needs it.** Any consumer that lazily creates a watcher/subscription inside
a reactive scope and expects it to outlive that scope -- `lite-query`'s
query-watcher being the first in the ecosystem. Those consumers wrap the spawn in
`createRoot(() => effect(...))` and dispose it themselves; the watcher then
survives consumer re-runs.

### Verified

- **Full suite green** against the 1.5.0 engine: 439 tests, 438 pass, 0 fail,
  1 skip (only the architecturally-N/A SSR case in `17-reactivity`; the 9
  `24-signalbox` tests are now active and the suite carries +3 box-coverage
  additions for a 12-test file, +7 `createRoot` tests in
  `test/27-create-root_test.mjs`). **Coverage** (c8@11,
  Node 22): `Signal.js` 100% statements / 97.35% branches / 100% functions / 100%
  lines; `Watch.js` 100% across all four.
- **Box hot path is zero-GC**: 200,000 writes through a 256-wide box graph,
  0 heap growth, 0 pool growths after warm-up -- identical steady-state profile
  to the callable API.
- **Box creation is allocation-light**: measurably cheaper construction than the
  callable equivalent (~1.7x on this host), the design goal of the second shape.
- **Interop confirmed**: callable-reads-box and box-reads-callable both track and
  update correctly in a single graph; `stats()` counts box nodes in `signals` /
  `computeds` exactly as callable nodes.
- **`stats()` shape unchanged** from 1.4.0 (11 keys); boxes allocate nodes
  through the same `createNode` path, so the 1.4.0 lifecycle counters
  (`totalAllocations` etc.) account for box nodes automatically.
- **`createRoot` detaches ownership without leaking**: a watcher effect spawned
  inside a consumer effect via `createRoot` survives the consumer's re-run (fires
  on later dependency changes where, unwrapped, it would have been cascade-
  disposed), and an explicit disposer on the detached effect still stops it
  cleanly -- detachment costs no auto-cleanup but introduces no leak. Verified
  against the exact lazy-watcher pattern `lite-query` uses.

### Added -- VersionMatrix identical-code guard (harness/VersionMatrix/)

The regression gate (`harness/VersionMatrix/`; its `prepublishOnly` hook existed only in 1.4.0-next.0 and was dropped in the 1.4.0
commit 872fa1b, so it is run by hand with `npm run gate`) gains an **identical-code guard**: each capture records the sha256 of the
engine source (`baselines/<label>/engine.sha256`). If the candidate's hash matches
a baseline's, that axis is running the *same bytes* -- any measured delta is host
noise, not a regression -- so the gate marks it `SKIP` rather than let variance
flag a phantom. This is what saves you when you re-version without a code change:
a `1.5.0-beta.0` that is byte-identical to a published `1.5.0-alpha.1` cannot
regress against it, and the gate says so structurally instead of failing on a
noisy median. Genuine code changes produce a different hash and are gated
normally. Everything else about the harness -- cold-process-per-version,
LCG-deterministic input, two baselines (floor `1.3.0` + rolling), calibrated
tolerances (`frame.avg` 5% rolling / 10% floor, `frame.p99` and `phase.write.p99`
18% / 30%), four workloads mapping to public bench claims -- carries forward
from 1.4.0. Details in `harness/VersionMatrix/README.md`.

### Verified -- fresh 1.5.0-beta bench sweep (Apple M4 Pro / Node 26)

Both v3 instruments were re-run in full on the 1.5.0-beta engine on **Apple
M4 Pro darwin/arm64, Node 26.3.1** (a step up from the 1.4.0 sweep's 2016
Intel MacBook / Node 22 host), with `#STAMP`-verified outputs committed to
`bench/rb.txt` (microscope aggregate, 4 engines across the six first-party
shapes) and `bench/r.txt` (mirror sweep, Andrii's canonical adapter verbatim,
lite vs alien across 47 rows, isolated-per-row, 10 reps). The M4 Pro host has
a lower run-to-run noise floor than the old Intel host, so the sub-percent
parity band tightens and the honest wins/losses stand out cleanly.

- **Microscope aggregate (rb.txt):** on the six v3 microscope shapes, lite
  wins vs alien on **MUX +34.6%** (fan-in), **SELECTIVE DAG +20.0%**, and
  **DYNAMIC DAG +18.4%** -- the allocation-heavy dynamic shapes stay lite's
  home turf; the wins narrow versus the older Intel sweep (fast machine has
  less GC pause to hide behind, so alien's raw propagation surfaces more) but
  the ordering is intact. **BROADCAST is a true tie** (-1.2%, both under the
  GC delta floor). Alien ahead on **KAIROS -15.7%** (1000 shared-source
  computeds -- alien's flatter representation prices in the walk cheaper on
  M4-class silicon) and **DEEP CHAIN -76.9%** (256-deep chain -- the same
  architectural weak spot the honest framing has always named; recursive
  JS-stack computed resolution loses to alien's flatter chain on hot new
  cores by a wider margin than on old Intel). Speed wins vs alien: **3/6**;
  heap wins: **5/6** with the sixth being a shared-zero on BROADCAST.
- **Microscope heap (the actual story):** on every shape where GC pressure
  exists at all, lite allocates **one to four orders of magnitude less
  transient heap than alien** -- DEEP CHAIN 0.5 KB vs 1062 KB (>2000x, on
  the shape lite loses on time), MUX 0 KB vs 781 KB, KAIROS 23 KB vs 802 KB
  (34.8x), DYNAMIC DAG 3.1 MB vs 60.7 MB (19.5x), SELECTIVE DAG 7.7 MB vs
  78.0 MB (10.2x). Against preact-signals and solid-signals the heap gap is
  even wider on the fan-in / fan-out family; solid allocates ~17 MB on MUX
  and ~15 MB on SELECTIVE DAG where lite allocates 0 KB and 7.7 MB on the
  same shapes. The differentiated position is ALLOCATION, not raw
  propagation speed -- competitive-to-winning throughput with dramatically
  lower GC pressure, and that is the headline that reproduces across hosts.
- **Mirror sweep (r.txt):** Andrii's canonical 47-shape suite re-run
  isolated-per-row lite vs alien on M4 Pro reproduces the same honest
  framing: lite runs **parity-to-behind alien on throughput** across the
  suite (wins outright on 4/47 -- `1000x5 - 25 sources (wide dense)` +12%,
  `manySourcesIntoOneComputedEffectWithDirect` +32.5%,
  `manySourcesIntoOneComputedEffect` +31.7%, and `createComputations4to1`
  +19.3%), weak on the deep/layered-burst family. Every row carries a
  `#STAMP` and the counters (`nodesRecomputed` / `edgesTraversed` /
  `sinkReads`) match Andrii's published suite exactly (`mirror.mjs
  --self-verify`), so a lite-vs-alien delta here is identical work, not DCE.
- **Andrii Volynets js-reactivity-benchmark position holds at 4th of 15**
  with geomean **79.3ms** (raw log `bench/AndriiVolynetsReactiveBench.log`,
  Andrii's own host); lite is ahead of 5th-place Preact Signals (99.8) by
  ~21%. Top-3 count: **25/47** (up from 23 on 1.4.0);
  outright-fastest-of-15 wins fluctuate at the top of a very tight
  leaderboard where alien-signals / reflex / lite trade sub-percent margins
  per shape (5 on 1.4.0, **2 on 1.5.0-beta** -- `createComputations4to1`
  and `1000x5 - 25 sources (wide dense)`), plus 9 second-place finishes.
  The stable metric across every published sweep is the geomean rank at #4
  of 15.
- **Third-party version bumps** used in the local head-to-head vs 1.4.0:
  alien-signals 3.1.2 -> 3.2.1, @preact/signals-core 1.14.1 -> 1.14.2,
  @vue/reactivity 3.5.13 -> 3.5.35, solid-js 1.9.12 -> 1.9.13. Any
  within-lib delta between the two sweeps reflects those bumps + the
  Intel -> M4 Pro host change, not lite-signal changes: 1.4.0 -> 1.5.0
  hot-path bytes are byte-identical (1.5.0 adds only the non-callable box
  handle shape, which affects construction cost and handle ergonomics but
  not the pooled-node read/write path).

## [1.4.0] -- 2026-06-XX

The observability minor: `stats()` gains **three cumulative lifecycle counters**
(`totalAllocations`, `totalDisposals`, `poolGrowths`) -- the surface reserved for
1.4.0 in the 1.2.x and 1.3.0 notes, now delivered. This is what lite-devtools /
lite-studio read to chart allocation rate, pool-reuse ratio, and graph churn over
time. Drop-in over 1.3.0 -- no hot-path change, no public callable API change; the
counters are bumped on existing lifecycle edges (acquire / dispose / grow) that
already ran, so steady-state throughput and zero-GC are unchanged. The eager pool
default introduced in 1.3.0 carries forward (`prealloc: "eager"`).

### Added -- cumulative lifecycle counters on `stats()`

`stats()` now returns **11 keys**: the 8 from 1.2.x/1.3.0 plus three monotonic
counters. They are cumulative over the registry's life and reset only by
`destroy()`.

- **`totalAllocations`** -- incremented on every node acquire, whether the node
  is popped from the free list or freshly constructed during a pool-growth chunk.
  This is the true number of nodes the registry has ever handed out, not the
  current live count (`activeNodes` remains the live gauge).
- **`totalDisposals`** -- incremented on every `disposeNode`, i.e. every node
  returned to the pool. `totalAllocations - totalDisposals` tracks the live set
  and should equal `activeNodes` in a quiescent registry.
- **`poolGrowths`** -- incremented whenever a node *or* link refill chunk pushes
  capacity past its current ledger (`maxNodes` / `maxLinks`). A nonzero value
  after warm-up means the initial pool was undersized for the workload and the
  registry grew at runtime -- the signal a tool uses to recommend a larger
  `maxNodes` / `maxLinks`, or that confirms an eager pool was sized correctly
  (stays 0).

The counters are exact, not sampled: they sit on the same `createNode` /
`disposeNode` / chunk-refill edges the engine already executes, so reading them
costs nothing and they cannot drift from the real lifecycle.

### Why these three, and what they enable

The point is *derivable* observability without the engine itself computing rates.
A consumer sampling `stats()` over time gets, with no extra engine work:

- **allocation rate** = delta `totalAllocations` / delta t (graph build pressure),
- **pool-reuse ratio** = `1 - poolGrowths * initialCapacity / totalAllocations`
  (how much work the pool absorbed vs. how much forced growth),
- **approximate average lifetime** ~ `totalDisposals` / allocation rate (churn).

These are exactly the series lite-devtools 1.2 / lite-studio 1.2 plot. The engine
stays a measurement *source*, not a metrics framework -- consistent with the
zero-overhead-in-steady-state contract.

### Changed -- `destroy()` resets the counters

`destroy()` (the in-place arena reset) now also zeroes the three counters along
with the rest of registry state, so a reused registry reports lifecycle numbers
for its current epoch only. Grown pool *capacity* is retained across `destroy()`
as before (the reset keeps the arena warm); only the cumulative counts reset.

### Added -- VersionMatrix regression gate (harness/VersionMatrix/)

A **same-host, cold-process regression gate** for the engine ships alongside the
observability counters, as a `prepublishOnly` step in 1.4.0-next.0 (dropped in the 1.4.0 commit 872fa1b before release; run by hand with
`npm run gate`) -- a candidate that regresses beyond calibrated tolerances fails the gate. Each
version-x-workload is profiled in its own `node` invocation (V8 never carries
inline caches or JIT state across versions), fed an identical LCG write sequence
(delta = engine change, not input), and reduced to a per-metric median-of-N
(default 5). **Two baselines** gate every publish: a **floor** (never moves;
"we shall not regress below this line") and a **rolling** baseline (previous
published version); a candidate must clear BOTH. Tolerances calibrated against
measured self-noise (`npm run calibrate`): `frame.avg` is the stable anchor at
5% vs rolling / 10% vs floor (self-noise <=~3%); `frame.p99` and
`phase.write.p99` sit at 18% / 30% (self-noise up to ~14%, so a p99 fail should
be re-run to confirm). Four workloads map to public bench claims:
`reactive-graph-mix` (KAIROS / mol pattern), `deep-chain` (the DEEP CHAIN weak
spot), `broadcast-fanout` (the BROADCAST fan-out), and `dynamic-dep-churn` (the
DYNAMIC / SELECTIVE DAG wins). Committed median baselines under
`harness/VersionMatrix/baselines/` are the public evidence surface (each
carrying `env` metadata: CPU, node, date); the gate itself always re-captures
floor / rolling / candidate in the same job so it never diffs across hosts.
Manifest at `manifest.json` pins the floor (`1.3.0`), the rolling reference, and
the workload list. Details in `harness/VersionMatrix/README.md`. (The 1.5.0-beta
identical-code guard extending this gate lands in the 1.5.0 entry above.)

### Verified

- **Full suite green** against the 1.4.0 engine: 429 tests, 419 pass, 0 fail,
  10 skip (9 signalBox-staged-for-1.5.0 plus 1 architecturally-N/A SSR skip). The eager-default and the counter additions
  changed no existing test outcome.
- **Counter correctness** confirmed directly: after building a signal ->
  computed -> effect graph, `totalAllocations` equals the node count and
  `totalDisposals` tracks effect/computed teardown; forcing a pool past its
  ledger under `onCapacityExceeded: "grow"` increments `poolGrowths`; an
  eager pool sized to cover its graph keeps `poolGrowths` at 0.
- **Zero-GC steady state holds**: the counters bump only on acquire / dispose /
  grow, none of which occur on the steady-state write path after warm-up. Writing
  through a built graph allocates nothing and moves no counter.
- **`stats()` shape** is now the authoritative 11-key 1.4.x shape, pinned by a
  new shape-and-initial-zeros test in `03-pool` -- the first explicit pin for
  the `stats()` surface (the 1.2.x / 1.3.0 entries described the absence of the
  counters in prose; 1.4.0 codifies the new shape as a test assertion).

## [1.3.0] -- 2026-06-XX

The pool minor: the node and link pools become **growable and incrementally
populated**, the propagation mark phase moves to an **intrusive linked-list
stack**, and a small **registry config surface** (`prealloc`,
`onCapacityExceeded`, `maxFlushPasses`) is exposed. Drop-in over 1.2.2 -- the
hot paths and public callable API are byte-identical; everything here is pool
mechanics, construction-time behavior, and new opt-in config. Steady-state
zero-GC is unchanged: after warm-up the pools recycle exactly as before.

**Default behavior: `prealloc: "eager"`.** The pools are preallocated up front
by default, preserving 1.2.x's deterministic-latency profile (no allocation
inside a hot loop or render frame -- the contract that matters for the 16ms /
120fps Twitch-overlay and canvas use cases this engine targets). Lazy population
is available as an opt-in (`prealloc: "lazy"`) for footprint-sensitive or
fast-cold-start consumers. See the tradeoff note under *Added -- registry config*.

### Added -- growable pools (`onCapacityExceeded: "grow"`)

The node and link pools can now grow past their initial capacity instead of
only throwing. Growth is **chunked and incremental**, not a single doubling
burst:

- **Link pool** refills in contiguous runs of up to **1024** links per
  free-list miss; **node pool** in runs of up to **256**. This bounds any
  single growth pause to roughly `chunk x ~0.5us` and keeps the freshly
  constructed slots contiguous in memory (better locality than scattered
  one-at-a-time `new`).
- `onCapacityExceeded` (default `"throw"`) selects the policy: `"throw"` fails
  fast with a `CapacityError` when a pool is full (the 1.2.x behavior, now
  named); `"grow"` extends the pool on demand. Link growth is bounded by a hard
  ceiling of `maxLinks * 16`.
- The growth path **no longer length-extends the effect queues or mark stack**.
  Previously `arr.length = newCap` permanently converted those arrays from
  PACKED to HOLEY elements-kind -- a silent flush-path tax. They now grow by
  sequential `arr[len++] = x` appends, which keep them packed.

### Added -- registry config surface

`createRegistry(config)` accepts three new options. All are additive and
non-breaking; omitting `config` reproduces 1.2.x behavior with the eager
default.

- **`prealloc`** (`"eager"` default | `"lazy"`). `"eager"` constructs the full
  `maxNodes` / `maxLinks` pools up front -- deterministic latency, zero
  allocation inside any subsequent hot path, at the cost of a larger resident
  heap that every major GC must trace. `"lazy"` treats `maxNodes` / `maxLinks`
  as capacity *ledgers*, constructs nodes/links on first demand, and recycles
  through the free lists thereafter -- smaller heap, faster cold start, lighter
  GC marking, identical zero-GC steady state after warm-up. **Choose eager for
  hard-real-time (render loops, game ticks, extension frame budgets); choose
  lazy for footprint-sensitive or short-lived registries.**
- **`onCapacityExceeded`** (`"throw"` default | `"grow"`) -- see above.
- **`maxFlushPasses`** (default `100`) -- cycle-protection ceiling: the maximum
  number of effect-queue drain passes before the flush throws an `Error`
  prefixed `"CycleError:"`. Exposes what was a fixed internal bound so
  pathological-but-legitimate deep-cascade graphs can raise it.

### Changed -- intrusive mark stack in `markDownstream`

The propagation mark phase now walks an **iterative DFS backed by an intrusive
linked-list stack** (a `nextMark` field on each node) instead of a separate
`markStack` container array. Because `nextMark` sits adjacent to the
`markEpoch` field that the same sweep reads, the stack write lands in an
already-hot cache line. Behaviorally identical -- same nodes marked in the same
order, same glitch-free guarantee -- and it removes the container array's growth
and HOLEY-conversion concerns entirely. The mark stack never grows the JS call
stack regardless of graph depth (the iterative property from 1.2.4 is retained).

### Added -- `ReactiveNode.nextMark`

One field added to the node shape to back the intrusive mark stack. Initialized
to `null` on construction, cleared on pop during a sweep and defensively on
dispose, so the chain stays clean for reuse. This is the only node-shape change
in 1.3.0.

### Verified

- **Full suite green** against the 1.3.0 engine: 423 tests, 413 pass, 0 fail,
  10 skip (9 `24-signalbox` tests `{skip:true}` on 1.3.x -- those primitives
  land in 1.5.0 -- plus 1 architecturally-N/A SSR skip). The eager-default flip
  changed no test outcome.
- **Behavior-preservation difftest**: 20,000 direct + 10,000 batched writes
  against the published 1.1.5 reference, 0 disagreements. Pool growth, chunked
  refill, and the intrusive mark stack do not alter observable propagation.
- **Zero-GC steady state holds**: after warm-up, writing through a built graph
  allocates nothing and the pool does not grow (eager) / does not grow further
  (lazy, post warm-up). Confirmed across deep-chain, wide fan-out, and batched
  scenarios.
- **`stats()` shape unchanged from 1.2.x** (8 keys). The cumulative allocation
  counters (`totalAllocations` / `totalDisposals` / `poolGrowths`) remain
  reserved for 1.4.0 and are still absent here.

## [1.2.2] -- 2026-06-14

A code-deletion ship: a `createNode` audit removes ten redundant field-writes
that defended against a state the engine cannot produce on a clean free-list.
No public surface change, no semantic change, no new tests required for new
behavior (because there is none) -- only an added invariant suite that pins
the cleanliness claim the audit relies on. Drop-in over 1.2.1.

**Version lineage note.** This is the engine previously labeled `1.2.3` in dev.
Renumbered to `1.2.2` to keep semver tidy: the deletion is small, isolated, and
intentionally non-behavioral; bumping the patch rather than the minor reflects
that. The upcoming `1.3.0` (lazy/chunked pool with `prealloc:"eager"` default
and intrusive mark stack) carries the next minor bump.

### Changed -- clean free-list invariant audit in `createNode`

Two clusters of redundant writes removed. Both rely on a single invariant:
**every node leaving the pool has the listed fields at their fresh-construct
default values** because `disposeNode` and `runCleanup` already null them and
the `ReactiveNode` constructor initializes them to the same values on
fresh-pool-growth allocation.

- **Seven graph/batch fields** no longer rewritten on every allocate:
  `headDep`, `tailDep`, `headSub`, `tailSub`, `revertEpoch`, `preBatchValue`,
  `preBatchVersion`. Paired-checked: `disposeNode` clears all seven on the
  recycle path; the `ReactiveNode` constructor inits all seven to the same
  values on the fresh-allocation path used by pool growth.
- **Three owner-tree fields** in the non-adoption path no longer rewritten:
  the `firstOwned = null`, the adoption-path `prevOwned = null`, and the
  else-branch `owner = null`. The `disposeNode` direct path nulls
  `owner / prevOwned / nextOwned`; the `runCleanup` cascade path nulls them
  on every disposed child and sets the parent's `firstOwned = null` at exit.
  The constructor inits all four owner-tree fields to `null` on
  fresh-allocation.

What `createNode` still writes are the *lifetime* writes for the new resident:
`value`, `flags`, `id`, and the three fields `disposeNode` does NOT touch
(`version`, `evalVersion`, `markEpoch` -- propagation state that must reset for
the new lifetime), plus the conditional owner-adoption splice
(`owner`, `nextOwned`, parent chain link).

### Added -- `test/10-free-list-invariant_test.mjs`

A three-test invariant suite that asserts the audit's claim by inspecting
freshly-allocated nodes' underlying field state (via the documented
`describe()` -> `NODE_PTR` surface, the same protocol devtools uses). Tests:

- Recycled slot reports null `headDep/tailDep/headSub/tailSub` and zero
  `revertEpoch/preBatchVersion`, undefined `preBatchValue`, after disposing
  a real signal->computed->effect graph.
- Recycled slot reports null `owner/prevOwned/nextOwned/firstOwned` after an
  owner-cascade tears down a nested observer tree.
- Mixed-pattern churn (simple, batched-write, error-flush) leaves no dirty
  state on the free list across 32 follow-up allocations.

If any future change reintroduces a write to a clean-state field on the
dispose path or removes a write that turns out NOT to be redundant, this
suite catches it.

### Added -- `test/11-devtools-contract_test.mjs`

A 12-test smoke probe of the introspection surface that lite-devtools 1.1 /
lite-studio 1.1 consume. Verifies handle resolution + walkers, owner-tree
walkers, the `onGraphMutation` push hook, the `observeObservers` ghost
contract (zero added nodes under heavy introspection), and pins the
authoritative 1.2.x `stats()` shape (exactly 8 keys: `signals`, `computeds`,
`effects`, `activeNodes`, `activeLinks`, `pooledLinks`, `nodePoolCapacity`,
`linkPoolCapacity`). Also pins the absence of `totalAllocations` /
`totalDisposals` / `poolGrowths` on 1.2.x -- those are reserved for 1.4.0 and
the test fails if they appear early.

### Verified

- **408 tests total: 398 pass, 10 skip, 0 fail** across the 23 active
  suites (01-09 baseline + 11-23 introspection/ownership/perf-pin + my new
  25 devtools-real-boot + 26 free-list-invariant). The 10 skips are 9
  signalBox-staged-for-1.5.0 in `24-signalbox` and 1 architecturally-N/A
  SSR case in `17-reactivity`.
- **Coverage on `Signal.js`: 100% statements, 98.43% branches, 100%
  functions, 100% lines.** `Watch.js`: 100% across all four. (c8@11,
  Node 22.) Better branch coverage than the 1.2.1 baseline documented in
  `llms.txt` (was 98.07%); the engine path that closed the gap was a
  targeted test of the swallow-on-self-dispose-then-throw branch in
  `pullComputed`. The remaining ~5 unreached branches are exactly the
  unreachable-by-construction cases already catalogued as `/* c8 ignore */`
  candidates in `COVERAGE-NOTES.md` (cursor fast path, batch wraparound
  sentinel, etc.).
- **Devtools 1.1.0 + Studio 1.1.0 contract: green.** Test
  `25-devtools-real-boot` boots the actual `Devtools.js` against the
  1.2.2 engine and exercises all 19 exports + the 10 symbols Studio
  imports from Devtools. The ghost contract holds (heavy introspection
  adds zero nodes). One real test-rig finding surfaced during this work:
  if the engine is developed in a repo whose own `package.json` declares
  `name: "@zakkster/lite-signal"`, importing the package by name from the
  project root can resolve to a different module instance than imports
  from inside a sibling `node_modules/@zakkster/lite-devtools/`,
  fragmenting the `defaultRegistry`. This is purely a dev-loop / test-rig
  matter (not an engine, devtools, or studio bug) -- in a real consumer
  installation both packages live in `node_modules` and resolve once.

### Not changed

- Public API: no additions, no removals, no signature changes.
- Type surface: `Signal.d.ts` unchanged.
- Behavior: every existing test case in 01-09 passes unmodified.

### Honest notes

- **Perf**: no microbench numbers cited. Ten removed field writes per
  `createNode` is a real saving on creation-heavy workloads, but creation
  cost is dominated by the owner-adoption splice and the optional mutation
  hook, not by these writes. Any "X% faster on creation" claim would need
  to come from a per-run lite-vs-alien measurement on the project's
  standard benchmark harness; this ship does not include one because the
  audit is justified by correctness (clean invariant beats defensive
  writes) rather than measured speedup.
- **Differential testing**: the retracking difftest harness expects two
  engine builds (REF = prior shipped, CANDIDATE = under review). This ship
  was validated against itself (30,000 writes, 0 disagreements), which
  proves determinism but not 1.2.2-vs-1.2.1 behavioral equivalence --
  equivalence is argued instead from the audit being a code-deletion of
  writes provably-redundant under the existing pre/post-invariants, and
  from the full 01-09 suite passing unmodified.

### Benchmarks

The audit ship does not move the curve on any benchmark -- by design;
the steady-state hot paths are byte-identical to 1.2.1. The bench
results were re-measured against 1.2.2 on the project's reference host
(2016 MacBook Pro, Intel, Node 22) and are published as the baseline
for the next version. See [`bench/results.txt`](./bench/results.txt)
(in-house anti-DCE harness, median-of-3 cold-process runs from
`bench/run-all.sh`), [`bench/resultsReactive.txt`](./bench/resultsReactive.txt)
(community reactive suite, 10 raw runs), and the third-party
[js-reactivity-benchmark](https://github.com/volynetstyle/js-reactivity-benchmark)
results (16 frameworks). Position on the third-party suite: **#4 of 16
by geomean** (2.05× vs alien-signals 1.00×), behind alien-signals,
reflex, and @reactively; ahead of Preact Signals (2.09×), uSignal,
$mol_wire, and 9 others. Outright wins on `manyEffectsFromOneSource`
and `manySourcesIntoOneComputedEffectWithDirect`; top-3 finishes on
18 of 47 tests. The version dependencies used for these numbers are
pinned in [`bench/package.json`](./bench/package.json) at
`lite-signal-bench@2.2.0`.

## [1.2.1] -- 2026-06-12

A correctness-and-pauses patch in two halves: the pool allocator stops paying
for growth in unbounded bursts, and the introspection surface stops lying about
handles the 1.2.0 owner tree disposed behind your back. Plus the graph-mutation
hook -- the keystone that lets lite-devtools 1.1 / lite-studio 1.1 go push-based.
Drop-in over 1.2.0: 404-test suite green, 177/178 on
johnsoncodehk/reactive-framework-test-suite (same single open cell, Inner
Write #179), hot-path regression gate flat on two hosts.

### Fixed -- bounded pool growth (no more construction bursts)
- Under `onCapacityExceeded: "grow"`, exhausting a pool used to double it by
  synchronously constructing `currentCapacity` fresh nodes/links -- at a
  524,288-node pool that is a quarter-million 25-field allocations in one
  pause, in whatever frame triggered it. Growth is now incremental: **one**
  node/link constructed per free-list miss, pushed into the pool, recycled
  forever after. The capacity **ledger** still doubles, so `stats()`
  (`nodePoolCapacity` / `linkPoolCapacity` / `pooledLinks`), the
  `maxLinks × 16` ceiling, and every `CapacityError` are bit-identical to
  1.2.0 -- only the construction schedule changed. Locked by the existing
  `test/03-pool` capacity/ceiling/recycle contracts.
- Benchmark effect (volynetstyle/js-reactivity-benchmark, same host as the
  1.2.0 baseline run): creation group 489 -> 423 ms (-13.5%), with the burst
  cases roughly halved (`1to2` 112 -> 58, `1to8` 113 -> 55, `1to4` 81 -> 54).
  Honest redistribution note: rows that previously *fit inside the doubling
  overshoot* (`createDataSignals` 12.8 -> 71.9, `1to1` 17.8 -> 43.2) now pay
  their construction inside the measured window -- 1.2.0's overshoot was an
  accidental prefetch, and the same mechanism produced the pathological
  bursts. Bounded pauses are the right trade for real applications; the
  group total still improves.
- Steady-state hot paths are untouched (update / dynamic-retracking /
  effect-recycle measured flat on both benchmark hosts).

### Fixed -- effect queues / mark stack stay PACKED
- Pool growth used to pre-size `effectQueueA/B` and the mark stack with
  `arr.length = newCap` -- which permanently converts a PACKED V8 array to
  HOLEY elements, a silent tax on every subsequent flush read. The queues now
  grow by sequential append (packed-preserving, auto-amortised) and
  `destroy()` truncates instead of null-filling to capacity.

### Fixed -- `destroy()` iterates physical pools
- `destroy()` walked `currentNodesCapacity` slots by index; with incremental
  growth (and any future lazy population) the ledger can exceed the physical
  pool. It now walks `nodePool.length` / `linkPool.length` and is safe on an
  empty pool.

### Fixed -- stale-handle introspection (the owner-tree follow-up)
- 1.2.0's owner tree made the engine recycle pool slots **autonomously**: an
  owner re-run cascade-disposes its owned observers, so holding a stale handle
  stopped being a user error and became a routine occurrence. The
  introspection surface -- `nodeId` / `describe` / `forEachObserver` /
  `forEachSource` / `hasObservers` / `observeObservers` -- still resolved
  `NODE_PTR` without a generation check and would happily report the
  **recycled slot's new resident** (wrong id, wrong value, wrong edges)
  through an old handle. All six entry points now resolve through a
  gen-guarded `liveNode()` and report stale handles as `undefined` (or throw
  the existing `TypeError`, for `observeObservers`) -- the same ABA discipline
  `read()` / `set()` / `dispose()` already had.
- `describe()` descriptors are now **gen-stamped** alongside the node
  reference, so the documented "descriptors are re-walkable handles" contract
  survives the guard: a fresh descriptor walks; one held across a recycle
  correctly goes stale. Pinned by the existing
  "forEach* descriptors carry id and are re-walkable" test.
- **Effect dispose handles are now first-class introspection handles.** On
  every prior version, `effect()` returned a bare closure carrying neither
  `NODE_PTR` nor `NODE_GEN` -- so `describe` / `nodeId` / `forEachSource`
  returned `undefined`/empty for a **live** effect handle, and
  `observeObservers(effectHandle)` threw. The dispose function is now stamped
  with the same symbol pair as signal/computed handles (`NODE_GEN` mirrors the
  disposer's own `birthGen`, so introspection validity agrees exactly with its
  stale-guard). After explicit dispose, slot recycle, or owner-cascade the
  handle correctly reads stale. Measured cost: two property stores per effect
  creation (~50 ns on a create/dispose churn microbench) -- symmetric with
  what signal/computed handles already pay, create-path only. Found by the
  lite-devtools 1.1 cross-probe campaign (`track(effectHandle)` threw).
- `peek()` had the same hole: `sharedSignalPeek` / `sharedComputedPeek`
  resolved the slot ungated, so a stale handle's `peek()` returned the new
  resident's value. Both now gen-check first and return `undefined` when
  stale -- closing the last unguarded entry point in the probe-c1 ABA family.
  Measured cost: 4M peeks 7.1 -> 7.4 ms (~0.08 ns/op).

### Added -- `onGraphMutation(fn)`: the graph-mutation hook
- Registry-level (and default-registry module export) debug hook, the
  connection point for push-based tooling. Single nullable listener; every
  fire point is one `if (mutationHook !== null)` branch and the dispatch is
  allocation-free -- `(opcode, intA, intB)`:
    - `1` node create -- `(id, flags)`, end of `createNode`
    - `2` node dispose -- `(id, flags)`, top of `disposeNode` (cascades included)
    - `3` link add -- `(source.id, target.id)`
    - `4` link remove -- `(source.id, target.id)`
    - `5` recompute -- `(id, 0)`, before an effect re-run / computed re-eval
- Cost: **zero when unregistered** (hot-path gate flat); registered, the
  worst case measured is +29% on a dynamic-retracking torture loop (11.4M
  events for 400K writes) -- a debug-mode tax paid only while a consumer is
  attached, proportional to event volume.
- **Listener contract: observe only -- never throw, never mutate the graph.**
  The hook fires synchronously inside mutation points; lite-devtools 1.1
  multiplexes all of its consumers behind one registration, isolates their
  exceptions, and unregisters when the last consumer stops (returning the
  engine to the zero-cost state). `onGraphMutation` returns an unsubscribe
  that restores the previously registered listener.

### Added -- owner-tree introspection: `forEachOwned` / `ownerOf`
- The 1.2.0 owner tree finally gets a (read-only, gen-guarded) window:
  `forEachOwned(handle, fn)` iterates a node's owned children as standard
  re-walkable descriptors; `ownerOf(handle)` returns the owner's descriptor
  or `undefined` (top-level or stale). Same descriptor conventions as
  `forEachObserver` / `forEachSource`; garbage input is a no-op /
  `undefined`. This is what lite-devtools 1.1 builds `ownerTree()` and the
  `graph({owners: true})` ownership edges on
  (`capabilities().owners === true` from this release).

### Compatibility
- No behavioural change for live handles; stale handles now read as stale
  everywhere instead of as the slot's next tenant. Allocation strategy is
  unobservable through the public API. Tooling floor: lite-devtools >= 1.1.0
  detects `onGraphMutation` / `forEachOwned` at load and degrades to its
  1.0 polling behaviour on older engines.

## [1.2.0] -- 2026-06-11

A structural refactor that internally splits the engine into three named layers
(graph topology / ownership-lifecycle / propagation-execution) with a strict
dependency direction, plus a small set of additive features built on top of
that split. No behavioural changes for existing code -- drop-in over 1.1.5.

### Added -- auto-disposal of nested observers (owner tree)
- An effect or computed that creates **observers** (nested `effect`/`computed`)
  now owns them via an internal owner tree. When the owner re-runs or is
  disposed, all owned observers are cascade-disposed before the new run starts.
  This is what closes the long-standing "nested effects leak on re-run" hazard
  that other engines fix with `createRoot` wrappers.
- **Plain signals are deliberately NOT owner-adopted.** Lazy-allocation
  wrappers (`lite-store` allocates a key's signal on first read, `lite-form`
  allocates lazy fields the same way) depend on a lazily-created signal
  surviving its allocating computed's re-runs. The rule is:
  *observers cascade with the owner; signals do not.* Locked in by 5 tests in
  `test/15-owner-lazy-alloc.test.mjs` (the lite-store cross-wire shape) and
  the new `test/19-v12-additions.test.mjs`.

### Added -- pre-batch revert (the "set X, set X back" optimisation)
- Inside a `batch(...)`, if a signal is set and then set back to its
  pre-batch value (under the signal's own `equals`), the version bump is
  reverted and downstream effects/computeds do **not** fire. Eliminates a
  whole class of "spurious re-run from a temporary mutation" patterns common
  in form state and undo/redo. Verified end-to-end (signal, computed, effect)
  in `test/19-v12-additions.test.mjs`.

### Added -- multi-effect throws aggregate to `AggregateError`
- When two or more effects throw in the **same flush pass**, the engine
  collects all errors and rethrows a native `AggregateError` at the
  triggering `set()` / batch boundary. A single thrown error is rethrown
  unwrapped (no change). Effects that don't throw still run. Cycle detection
  unchanged -- a flush exceeding `maxFlushPasses` (default 100) throws an
  `Error` prefixed `"CycleError:"`.

### Added -- scheduler thunk caching with gen-bound ABA guard
- `effect(fn, { scheduler })` now caches the scheduler thunk on the node
  itself (`node.schedulerThunk`) so repeated re-schedules reuse the same
  closure (no allocation per re-schedule). The thunk holds a generation snapshot
  taken at effect creation: after `dispose()` the engine bumps the node's
  generation, so a stale thunk fired by an async scheduler against a recycled
  pool slot is a guaranteed no-op (ABA safe).

### Changed -- internal refactor, no behavioural difference
- The engine is reorganised into three explicit layers with documented
  invariants (see the file header in `Signal.js`):
    - **L1 Graph topology** -- `allocateLink` / `freeLink` / `severTail`. Pure
      edge mechanics. Never touches `owner` / `firstOwned`.
    - **L2 Ownership/lifecycle** -- `createNode` / `disposeNode` / `runCleanup`.
      Owns the owner tree and user cleanup. Never touches the tracking cursor.
    - **L3 Propagation/execution** -- `markDownstream` (cursor-free), and the
      orchestrators `executeEffect` / `pullComputed` that drive the cursor
      (L1) and call `runCleanup` (L2) before a re-run.
- `currentObserver` and `currentOwner` are now distinct pointers. Today they
  move together (no behavioural change), but the split paves the way for
  future `runWithOwner`/`createRoot` without coupling tracking and lifecycle.
- **Shared `peek` (perf).** `signal()` and `computed()` now reuse a single
  `peek` function per registry instead of allocating a fresh closure per
  primitive. Equivalent across registries (each registry has its own pair).
  ~10-14% faster signal/computed creation on the `S:create*` micros, no
  hot-path or behavioural change. Verified by 5 dedicated tests + the full
  309-strong existing suite + 30,000-write differential retracking fuzz vs
  the published 1.1.5.

### Changed -- port-forward of the 1.1.3/1.1.4 perf fixes
- `pullComputed` retains the **`markEpoch` clean short-circuit** -- re-reading
  a computed after an unrelated source changed is O(1).
- `allocateLink` retains the **O(1) `tailSub` dedup** -- divergent re-tracking
  remains O(N), not O(N^2). The same documented edge note applies: a nested
  re-read of the same source after an intervening observer can retain one
  duplicate link per intervening edge, bounded by the loop count and
  dispose-reclaimed.

### Fixed -- conformance regressions surfaced during release prep
- **#141 (`dispose during execution then continue: no re-run`)**: an effect that
  called its own dispose handle mid-run and then continued to read another
  signal would corrupt the link-list bookkeeping in `severTail` (latent crash
  present in 1.1.5 too -- the v1.2 owner tree exercised the path more
  aggressively and made it visible). Fixed by nulling the tracking cursor in
  `disposeNode` when the disposed node is the active observer, plus a
  gen-snapshot guard in `executeEffect` / `pullComputed` so a post-body
  `severTail` on a recycled slot is skipped.
- **#238 / #241 / #243 (cleanup ordering)**: nested effect cleanups must fire
  inside-out on owner-tree disposal -- grandchild before child before outer.
  The previous `runCleanup` ran the node's OWN cleanup before cascading, which
  surfaced on cascade-dispose, on owner re-run, AND on the regression path
  where an inner-only re-run had fired first. Fixed by swapping the order:
  cascade children first, then own. Matches React / Solid (children may rely
  on parent state being live at cleanup time; never the reverse).
- Permanent regression guards for all four landed in
  `test/20-axis-stress.test.mjs` under "Conformance pins" (7 new tests across
  two suites; includes a BONUS test for the re-run cascade path which has the
  same invariant).

### Test suite (released numbers)
- 363 tests / 133 suites total, all passing under `node --expose-gc --test`.
- **100% line coverage** and **98.62% branch coverage** on `Signal.js`
  + `Watch.js` (the few uncovered branches are defensive guards: cycle
  detection, batchEpoch wraparound after 2^3^2 batches, and the self-dispose
  `gen` branches added by the conformance fixes -- unreachable from
  conformance + existing user code).
- New file `test/19-v12-additions.test.mjs` (24 tests) locks in shared peek,
  owner adoption rule, pre-batch revert, AggregateError aggregation,
  CycleError detection, the `maxLinks` config branch, the disposed-signal
  read/set behaviour, and the stop-fn ABA guard.
- New file `test/20-axis-stress.test.mjs` (23 tests) -- eight orthogonal
  engine-invariant "axes" plus the permanent conformance pins for #141,
  #238, #241, #243.
- Existing `test/15-owner-lazy-alloc.test.mjs` skips ("scheduler-thunk
  caching lands in v1.2.0") are removed -- the owner tree exists, the
  tests pass.
- Differential retracking fuzz against the published 1.1.5: 30,000 writes,
  **0 disagreements** (`bench/retracking.difftest.mjs`).

### Notes for users
- **Drop-in.** No public surface removed. Behaviour identical to 1.1.5 except
  for: (i) the owner-cascade auto-dispose of nested observers (was: leaked),
  (ii) the pre-batch revert (was: always fired even if reverted), and
  (iii) multi-throw aggregation. (i) and (ii) are silent wins; if you
  previously caught the first thrown effect in a flush, you now get an
  `AggregateError` whose `.errors[0]` is what you used to get.
- The "scheduler-thunk caching" hint that referenced an older internal
  staging name (Signal-1.3.0-rc) is gone; the file is the public 1.2.0.

## [1.1.5] -- 2026-06-04

Additive release in service of `@zakkster/lite-devtools`: stable node identity on the
introspection surface, so a tool can dedupe and traverse the full reactive DAG. Drop-in
over 1.1.4, no breaking changes.

### Added -- node identity (top-level + per-registry)
- `nodeId(handle)` -> the node's stable per-allocation id (`number`), or `undefined` for a
  non-handle. The dedupe key for graph walks.
- `describe(handle)` -> the handle's own `{ id, kind, value }` descriptor, or `undefined`
  for a non-handle. **Re-walkable**: the descriptor may be passed back into
  `forEachObserver`/`forEachSource` -- the recursion primitive for full DAG discovery.
- `forEachObserver`/`forEachSource` descriptors now carry `id` (`{ id, kind, value }`).
- Every node gains a stable `id` assigned at allocation: one SMI write at creation, node
  shape kept uniform (monomorphic). **Zero steady-state cost.**

### Test suite
- Added `test/15-identity_test.mjs`: 5 tests -- ids unique + stable, `nodeId`/`describe`
  undefined on non-handles, descriptor shape `{ id, kind, value }`, descriptors re-walkable,
  identity walks non-perturbing.

## [1.1.4] -- 2026-05-31

Combined release: a retracking rewrite that closes the two documented chaotic
read-order limitations, plus an observer-lifecycle introspection surface. No
breaking changes, no public-API removals -- drop-in over 1.1.3. (This release
folds in the work that was internally staged as 1.1.4 and 1.1.5; it ships as a
single 1.1.4.)

### Changed -- performance (retracking, no semantic change)
- **Version-stamped O(1) reconciliation + clean-read short-circuit.** The cursor
  reconciliation now stamps each source per evaluation and a `markEpoch` guard
  short-circuits the pull when a subtree is already clean. This replaces the
  prior strategy's O(N)-per-dep degradation under chaotic, high-fan-in, batched
  read-after-write (every read re-validating its dependency subtree). Stable
  read order is unchanged -- still O(1) per dep via cursor reuse, still zero-alloc.
- **Result.** The two rows that were the documented v1.1.x limitation flipped from
  multiples-behind to ahead of `alien-signals`, and are now the fastest of the five
  benchmarked frameworks:
    - `dyn: large web app`  6194ms -> **571ms** (~10.9× faster; +9% vs alien)
    - `dyn: wide dense`     5115ms -> **912ms** (~5.6× faster; +10% vs alien)
  No regressions on the other rows (steady-state update, propagation, and creation
  paths are within noise of 1.1.2). See `resultsReactive.txt`.
- **Correctness.** The new retracking is validated by `retracking.difftest.mjs`
  against a reference reconciler: 20,000 direct writes and 10,000 batched writes,
  **0 disagreements**.

### Added -- observer-lifecycle introspection (top-level + per-registry)
A small, zero-cost-when-unused surface for auto-pausing wrappers and devtools.
All accept a public `Signal`/`Computed` handle.
- **`hasObservers(handle)` -> `boolean`.** O(1) (`node.headSub !== null`). The
  auto-pause predicate: is anything subscribed to this source right now? A `peek`
  does not count.
- **`observeObservers(handle, { onConnect?, onDisconnect? })` -> `unobserve`.**
  Fires `onConnect` on the 0->1 observer transition and `onDisconnect` on 1->0,
  *after* registration (transition-only -- no immediate fire if the handle is
  already observed). Re-tracking a persistently-read source does **not** churn
  connect/disconnect. This is the hook `lite-time` / `lite-raf` use to start a
  ticker only while a derived value is being watched.
- **`forEachObserver(handle, fn)` / `forEachSource(handle, fn)`.** Walk the live
  graph in either direction; `fn` receives a `{ kind, value }` descriptor where
  `kind` is `"signal" | "computed" | "effect"`. For graph inspection (lite-devtools).
- **Cost.** The hooks sit behind an internal lifecycle counter -- when no handle is
  being observed, the hot path adds a single branch-predicted `count !== 0` check
  inside link alloc/free and nothing else. Zero steady-state cost when unused.
- **Error contract.** `hasObservers` / `forEachObserver` / `forEachSource` no-op
  on a non-handle argument; `observeObservers` throws `TypeError`.

### Test suite
- Added `test/13-introspection_test.mjs`: 10 tests across 3 describe blocks --
  `hasObservers` (live observation reflects, peek doesn't count), `observeObservers`
  auto-pause lifecycle (start-on-first/stop-on-last, no extra connect for a 2nd
  observer, re-observe fires again, no churn on re-track, conditional reads toggle
  honestly, transition-only registration, works for computeds), and
  `forEachObserver`/`forEachSource` enumeration (both directions, descriptor carries
  kind + value).

### Migration from 1.1.3
None required. Drop-in upgrade. No existing surface or behavior changed; the
introspection functions are purely additive and the retracking change is internal.

## [1.1.3] -- 2026-05-28

Patch release: one new export, no behavior changes, no engine changes -- drop-in
over 1.1.2.

### Added
- **`isTracking()`** (top-level + per-registry). Returns `true` iff a read RIGHT
  NOW would record a dependency on this registry -- an observer body is on the
  stack AND tracking is enabled. Returns `false` inside `untrack()`, inside the
  callback of `signal.subscribe` (which inlines the same untracked-notify), inside
  `onCleanup` bodies, inside the `watch` / `when` callback path, and outside any
  observer. The predicate mirrors the engine's own read-trap check
  (`isTrackingDeps && currentObserver !== null`) so callers stay in lockstep with
  what the engine actually does on a read, not just whether an observer is on the
  stack.

### Why
Wrapper libraries (lite-store, lite-query, lite-form) need to allocate reactive
primitives lazily on property reads to preserve the zero-GC contract. Without a
predicate they must either always allocate (defeats the point) or inspect engine
internals (fragile coupling). `isTracking()` is the first-class way to gate
allocation on whether the read will actually subscribe anything.

### API notes
- **Per-registry.** A wrapper operating against a non-default registry MUST call
  THAT registry's `isTracking()`, not the top-level one -- each registry has its
  own tracking state. The top-level helper delegates to the default registry,
  matching the existing pattern for `signal`/`computed`/`effect`/`untrack`.
- **Cost.** Two closure-variable loads, one AND, one return; V8 inlines it.
  Roughly 1-2 ns per call.

### Test suite
- Added `test/10-is-tracking_test.mjs`: 11 tests across 5 describe blocks --
  observer-bodies (effect + computed), untracked windows (`untrack`, `subscribe`
  callback, `onCleanup`, `watch` callback), outside-observer (module scope,
  call-site of unobserved computed read), robustness (state restored after
  observer body throws, per-registry isolation), and the top-level binding.

### Migration from 1.1.2
None required. Drop-in upgrade. No existing surface or behavior changed.

## [1.1.2] -- 2026-05-26

Patch release: hot-path micro-optimizations and a zero-allocation cleanup of
the creation path. No behavior changes, no API changes -- drop-in over 1.1.1.

### Changed -- performance (no semantic change)
- **Inlined cursor fast-path in `signal()`/`computed()` reads.** On stable read
  order the cursor match is now handled inline; only a cursor *miss* falls
  through into the (large, non-inlinable) `allocateLink` frame. Removes a
  function call from the steady-state read hot path.
- **Allocation-free creation.** `signal`/`computed`/`effect` now read their
  `opts` argument defensively instead of defaulting the parameter to `{}`. The
  `= {}` default allocated a throwaway object on every no-opts call -- the common
  path when mounting many cells. Creation is now zero-allocation on that path.
- **Single-closure `subscribe`.** The tracked read + untracked notify is inlined
  (one closure instead of two), dropping a per-subscription closure and an
  `untrack` wrapper call on every fire.
- **`markDownstream` micro-cleanup.** Combined `(FLAG_QUEUED | FLAG_COMPUTING)`
  test and tightened stack/queue index arithmetic. The `flags` read stays inside
  the `markEpoch` dedup guard on purpose (hoisting it would add work on the
  already-marked revisit path that the guard exists to keep cheap).

### Changed -- packaging
- Canonical single-engine layout: the implementation is `Signal.js` and the
  watcher utilities are `Watch.js`, which imports `effect`/`untrack` from
  `./Signal.js`. Both the public entry and `Watch.js` resolve to one engine
  instance -- eliminating any chance of a duplicate-module-instance split that
  would silently break cross-module dependency tracking.

### Test suite
- `tests/09-conformance.test.mjs`: the owner-tree conformance items **#209** and
  **#210** (three-level cascading disposal; inner-effect cleanup on outer re-run)
  are marked skipped with a v1.2 pointer. The baseline engine maintains no owner
  tree; these are validated against the v1.2 ownership hybrid. All other
  conformance items pass.

### Performance
- Steady-state hot path remains **0 allocations** (`signal.set`, `peek`, computed
  read, effect re-run, dispose). Creation path now also 0-allocation on the
  no-opts common case. Re-run `npm run bench` on your target host for current
  ops/s; the 1.1.1 numbers stand as a floor.

### Migration from 1.1.x
None required. Drop-in upgrade.

## [1.1.1] -- 2026-05-22

Patch release: cleanup-semantics adapter integration, conformance fixes from
the `johnsoncodehk/reactive-framework-test-suite`, and one targeted
correctness bug in flush error reporting.

### Added
- Top-level `destroy()` export. Wipes the default registry; intended for
  test-suite isolation only. Previously the function existed but was not
  re-exported from the package entrypoint, breaking any adapter that
  destructure-imports it.
- `tailSub` field on `ReactiveNode`. Symmetric with the existing `tailDep`;
  enables O(1) tail insertion into the subscriber list.

### Changed -- conformance fixes

- **#216** Effects now fire in **creation order** on a shared signal.
  Subscriber list insertion is tail-first instead of head-first; traversal
  order in `markDownstream` is unchanged. Brings lite-signal in line with
  every other library in the suite except solid-js and pota.

- **#178** `runCleanup` invokes registered cleanups in an **untracked
  context** (`currentObserver = null`, `isTrackingDeps = false`). Reads
  inside a cleanup body -- including reads triggered by a synchronous
  `dispose()` from a containing effect -- no longer leak into the parent
  observer's dep set.

- **#111** `executeEffect` bails cleanly when a node is disposed by its own
  cleanup. Previously the post-cleanup body invocation hit `undefined()` on
  the cleared `computeFn`.

- **#123 / #132 / #147** **Revert detection in batches.** A signal whose
  in-batch write sequence ends at the pre-batch value (per its `equals`
  predicate) restores its `version` and skips propagation. Captures are
  scoped per top-level batch via a `revertEpoch` counter; the `0` sentinel
  is preserved through SMI wraparound by skipping it on increment.

- **#121** **Throw isolation in flush.** Effects that throw during
  `flushEffects` no longer halt the flush. Errors are collected in a
  reused per-registry buffer; on flush completion, a single thrown error
  re-raises as-is, multiple throws raise as `AggregateError`. `isFlushing`
  is now cleared in a `try/finally`, eliminating the registry-deadlock
  that the prior throw-out path would leave behind.

- **#180 / #213** **No-re-run semantics for self-cycles.** An effect that
  is currently executing on the call stack is no longer re-queued by
  `markDownstream` when its own body's writes propagate back through a
  computed chain. Matches S.js / pre-2.0 Solid. Sibling effects on the
  same chain continue to fire normally.

### Fixed
- Flush error buffer no longer leaks across calls when a `CycleError`
  escapes the flush loop. Buffered effect errors are cleared in the
  outer `finally` if the flush is exiting abnormally.

### Performance
- No regressions observed in MUX, BROADCAST, DEEP CHAIN, KAIROS, or
  SELECTIVE DAG benchmarks. MUX moved from 156K to 226K ops/s -- V8 appears
  to optimise the flush loop more aggressively now that the per-iteration
  `try/catch` shape is stable. Out-of-batch `signal.set` is unchanged
  (revert-detection guards short-circuit on `batchDepth === 0`).

### Conformance score
- Before 1.1.1: 145 / 156 (with v1.1.0 adapter pre-fix), 164 / 177
  (corrected adapter, no library fixes).
- After 1.1.1: TBD pending full conformance re-run. Expected: all
  Tier 1 + Tier 2 items closed (#216, #178, #111, #123, #132, #147, #121,
  #180, #213, #235), leaving `#179`, `#209`, `#210` deferred to v1.2
  (owner-tree / computed-self-write).

### Internal test suite
- Added `tests/09-conformance.test.mjs` collecting the upstream test IDs
  by number, with companion tests pinning the design decisions
  (sibling-effect propagation under no-re-run, cycle precedence over
  buffered errors, custom-equals revert, etc.).

## [1.1.0] -- 2026-05-20

### Added
- `markDownstream` iterative DFS marker backed by preallocated `markStack` -- propagation no longer grows the JS call stack regardless of graph depth.
- Double-buffered effect queue (`effectQueueA` / `effectQueueB`) -- effects scheduled mid-flush land in the next pass, no recursive flush.
- Generation counter (`gen`) per node -- stale handles after dispose+recycle silently no-op instead of corrupting the pool.
- `CapacityError` with `kind` (`"nodes"` | `"links"`) and `capacity` fields, thrown when the `"throw"` policy is set and a pool is exhausted.
- `createRegistry({ onCapacityExceeded: "grow" })` -- opt-in unbounded pool growth, bounded by `maxLinks * 16` ceiling.
- `createRegistry({ maxFlushPasses })` -- configurable cycle-protection limit (default `100`).
- `destroy()` -- full registry reset; all prior handles silently no-op afterward.
- `watch(source, callback, { immediate? })`, `when(predicate, callback)`, `whenAsync(predicate)` -- re-exported from `Watch.js`. Zero-allocation hot paths in `watch` and `when`; `whenAsync` allocates one Promise per call (documented; not for per-frame use).

### Changed
- 32-bit modular epoch arithmetic across `globalVersion`, `evalVersion`, `markEpoch`. Engine survives indefinite uptime without integer-overflow risk.
- `dispose(api)` is now universal across signals, computeds, effect handles, and `.subscribe()` return values. Cross-registry calls are silent no-ops. Foreign reactive primitives are duck-typed (on `.peek`) and not invoked.
- `untrack(fn)` restores prior tracking state via `try / finally` -- safe under thrown errors inside `fn`.
- `onCleanup(fn)` now accepts multiple registrations per scope and works in computeds, not just effects. Stored as a single function or upgraded to an array.

### Fixed
- Diamond dependency reads no longer over-fire effects (versioned pull resolves convergence cleanly in one pass).
- Effect re-runs no longer leak link slots when the dep set shrinks (tail-link severance in `severTail`).
- Disposed-then-recycled slots no longer mis-dispose under stale handles (generation guard in `dispose`).
- Cleanup functions registered inside computeds now fire (previously effect-only).

### Performance
- Steady-state hot path: **0 allocations** across `signal.set`, `signal.peek`, computed read, effect re-run, dispose.
- **249K ops/s** on MUX fan-in (Node 22, 2016 MacBook Pro). +20% vs alien-signals on identical workload.
- **15 KB** transient heap across 20,000 iterations.
- Full methodology and reproducibility recipe in [`bench/README.md`](./bench/README.md).

### Known limitations
- Dependency reconciliation is O(1) per read on stable read order; degrades to O(N) under chaotic read order. v1.2 (in benchmark validation) replaces the cursor-based retracking with per-source version-stamped reconciliation -- see [RFC #N1](https://github.com/PeshoVurtoleta/lite-signal/issues/1).
- Computed resolution is recursive on the JS call stack; bounded by the engine stack limit (~10,000 frames).
- `whenAsync` allocates one Promise per call. Use `when` (callback form) for per-frame paths.

### Migration from 1.0.x
None required. Drop-in upgrade.

## [1.0.0] -- 2026-05-12
Initial public release.