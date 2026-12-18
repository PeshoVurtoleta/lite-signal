// U-17 C1 (PLAN-census-and-ab Rung 4): the test/128 inlining-DECISION census for the node that runs this file. REPORTED only:
// no gate, no pin; the per-(os, node) artifacts of .github/workflows/inlining-census.yml feed the C3 ruling (Q-HB-9: BIND / REPORT / DROP).
//   node test/fixtures/inlining-decisions/census.mjs <out-dir>      -> <out-dir>/census.json (every run, raw) + <out-dir>/summary.txt
// Builds: fix = ../Signal-1ba7a831.js, hist = ../Signal-da5ddb86.js, pad = fix with test/128's PAD at test/128's ANCHOR; each staged as
// test/128 stages it (Watch re-export line stripped, driver copied as ./driver.mjs) plus ./entry.mjs = `import './driver.mjs'` and a
// completion line. A run is VOID when the child errored, was killed, exited non-zero, or never printed the completion line; a VOID run is
// recorded and counted, never dropped, and never feeds a cell value. Cells: test/128's 4 CELLS x 3 runs under test/128's FLAGS + TIER;
// fix and pad Maglev cells again at test/128's MAGLEV_PAD_FLAG. Children: spawnSync with test/128's SPAWN (NODE_OPTIONS stripped,
// SIGKILL at 300000 ms), one at a time. If `--v8-options` shows --turbolev or --turbolev-future default-on, the TurboFan cells still run
// and are labelled "void under Turbolev" in summary.txt (the TurboFan trace then describes another compiler). If that state cannot be read
// (--v8-options failed, lacks max-inlined-bytecode-size, or prints an unparsed turbolev default), every TurboFan cell is "UNKNOWN: unverified".
// Drift guard: every test/128 declaration this file reuses is copied verbatim below; at start each one's declaration block must equal the
// block of the same name in ../../128-inlining-decisions.test.mjs, else exit 2. Exit codes: 0 = census completed (findings are data);
// 1 = crash; 2 = drift guard; 3 = fixture identity (sha prefix, Watch line, pad anchor); 4 = usage.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir, loadavg } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF_PATH = fileURLToPath(import.meta.url);
const HERE = dirname(SELF_PATH);
const T128_PATH = join(HERE, "..", "..", "128-inlining-decisions.test.mjs");
const FIX_PATH = join(HERE, "..", "Signal-1ba7a831.js"), HIST_PATH = join(HERE, "..", "Signal-da5ddb86.js");
const DRIVERS = { hot118: join(HERE, "..", "bytecode-budget", "hot-driver.mjs"), effect: join(HERE, "effect-driver.mjs") };
const FIX_SHA12 = "1ba7a831190a", HIST_SHA8 = "da5ddb86";
const TOKEN = "XG-CENSUS-DONE";
const ENTRY = "import './driver.mjs';\nconsole.log('" + TOKEN + "');\n";
const RUNS = 3;
const COPIED = ["CELLS", "WATCH_LINE", "FLAGS", "TIER", "SPAWN", "PAD", "ANCHOR", "PAD_LEN", "MAGLEV_PAD_FLAG", "PIN", "PIN_COUNT", "HIST_LOSSES",
    "OURS", "OURS_NAMES", "nm", "mnorm", "mrnorm", "parse", "ms", "diff", "losses", "gains", "lit", "floorOk"];
const die = (code, msg) => { console.error("census: " + msg); process.exit(code); };

// ---- copied verbatim from test/128-inlining-decisions.test.mjs (drift-guarded) ----
const CELLS = [["hot118", "turbo"], ["hot118", "maglev"], ["effect", "turbo"], ["effect", "maglev"]];
const WATCH_LINE = 'export {watch, when, whenAsync} from "./Watch.js";';
const FLAGS = ["--no-concurrent-recompilation", "--single-threaded"];
const TIER = { turbo: "--trace-turbo-inlining", maglev: "--trace-maglev-inlining" };
const SPAWN = { encoding: "utf8", timeout: 300000, killSignal: "SIGKILL", maxBuffer: 1 << 28, env: { ...process.env, NODE_OPTIONS: "", NODE_V8_COVERAGE: undefined } };
// test/128's pad control
const PAD = "        let xgPad = 0;\n" + "        xgPad = (xgPad + 1) | 0;\n".repeat(40);
const ANCHOR = "    function executeEffect(node) {\n        if ((node.flags & 8 /* FLAG_COMPUTING */) !== 0) throwEffectCycle();\n";
const PAD_LEN = 681, CAP = 460;
// test/128's Maglev pad cap
const MAGLEV_PAD_FLAG = "--max-maglev-inlined-bytecode-size=399";
// test/128's census literals
const PIN = {
    "hot118/turbo": {
        "(anon) -> batch [try]": 1, "(anon) -> executeEffect [try]": 1, "(anon) -> flushEffects [try]": 1, "batch -> step": 2,
        "effectTail -> executeEffect": 1, "effectTail -> flushEffects [try]": 1, "executeEffect -> flushEffects [try]": 1,
        "fireRecompute -> executeEffect [try]": 1, "fireRecompute -> flushEffects [try]": 1, "fireRecompute -> refreshComputed [try]": 1,
        "flushEffects -> read.set": 1, "markDownstream -> read.set": 1, "onCleanup -> (anon)": 2, "onCleanup -> executeEffect [try]": 2,
        "onCleanup -> flushEffects [try]": 2, "peekComputed -> step": 1, "pullMoved -> executeEffect": 1, "pullMoved -> flushEffects [try]": 1,
        "read -> (anon)": 3, "read -> executeEffect [try]": 1, "read -> flushEffects [try]": 1, "read -> step": 1, "rerunCleanupComputed -> refreshComputed": 1,
        "rerunCleanupComputed -> runCleanupC": 1, "runCleanup -> refreshComputed [try]": 1, "runCleanup -> rerunCleanupEffect [try]": 1,
        "runCleanup -> runCleanupC [try]": 1, "runCleanupC -> refreshComputed": 1, "runCleanupE -> executeEffect": 1,
        "runCleanupE -> flushEffects [try]": 1, "runOwnCleanup -> refreshComputed [try]": 1, "runOwnCleanup -> rerunCleanupEffect [try]": 1,
        "runOwnCleanup -> runCleanupC [try]": 1,
    },
    "hot118/maglev": {
        "== Inlining <SharedFunctionInfo batch>": 1, "== Inlining <SharedFunctionInfo onCleanup>": 5, "== Inlining <SharedFunctionInfo peekComputed>": 1,
        "== Inlining <SharedFunctionInfo pullComputed>": 1, "== Inlining <SharedFunctionInfo pullMoved>": 2, "== Inlining <SharedFunctionInfo runCleanup>": 2,
        "== Inlining <SharedFunctionInfo severTail>": 1, "greedy inlining {<SharedFunctionInfo batch>}: small function, skipping max-depth": 1,
        "greedy inlining {<SharedFunctionInfo onCleanup>}: small function, skipping max-depth": 2,
        "greedy inlining {<SharedFunctionInfo runCleanup>}: small function, skipping max-depth": 2,
    },
    "effect/turbo": {
        "(anon) -> flushEffects [try]": 1, "effectTail -> flushEffects [try]": 1, "executeEffect -> flushEffects [try]": 1,
        "fireRecompute -> flushEffects [try]": 1, "markDownstream -> drive": 1, "markDownstream -> read.set": 1, "read -> flushEffects [try]": 1,
        "read.set -> drive": 1, "runCleanupE -> flushEffects [try]": 1,
    },
    "effect/maglev": {
        "== Inlining <SharedFunctionInfo effectTail>": 1, "== Inlining <SharedFunctionInfo fireRecompute>": 1, "== Inlining <SharedFunctionInfo runCleanupE>": 1,
        "greedy inlining {<SharedFunctionInfo fireRecompute>}: small function, skipping max-depth": 1,
        "greedy inlining {<SharedFunctionInfo runCleanupE>}: small function, skipping max-depth": 1,
    },
};
const PIN_COUNT = { "hot118/turbo": 39, "hot118/maglev": 18, "effect/turbo": 9, "effect/maglev": 5 };
const HIST_LOSSES = {
    "hot118/turbo": ["-1 rerunCleanupEffect -> executeEffect", "-1 runCleanup -> executeEffect [try]", "-1 runOwnCleanup -> executeEffect [try]"],
    "hot118/maglev": [],
    "effect/turbo": [],
    "effect/maglev": ["-1 greedy inlining {<SharedFunctionInfo effectTail>}: small function, skipping max-depth"],
};
// test/128's filter and parse
const OURS = /SharedFunctionInfo (read|read\.set|executeEffect|flushEffects|effectTail|refreshComputed|rerunCleanup\w+|firstRunCleanup\w+|runCleanup\w*|runOwnCleanup|fireRecompute|pullMoved|pullComputed|peekComputed|markDownstream\w*|batch|onCleanup|severStale|severTail|unpinOwn|fixCursor|computedRunTail|allocateLink|freeLink)>/;
const OURS_NAMES = ["read", "read\\.set", "executeEffect", "flushEffects", "effectTail", "refreshComputed", "rerunCleanup\\w+", "firstRunCleanup\\w+", "runCleanup\\w*",
    "runOwnCleanup", "fireRecompute", "pullMoved", "pullComputed", "peekComputed", "markDownstream\\w*", "batch", "onCleanup", "severStale", "severTail", "unpinOwn",
    "fixCursor", "computedRunTail", "allocateLink", "freeLink"];
const nm = (s) => { const m = /<SharedFunctionInfo ?([^>]*)>/.exec(s); return m ? (m[1] || "(anon)") : "?"; };
const mnorm = (s) => s.replace(/0x[0-9a-f]+/gi, "").replace(/\{ /g, "{").replace(/\([0-9.]+\)/g, "(N)").replace(/size \(N\)/g, "size(N)").replace(/\s+/g, " ").trim();
const mrnorm = (s) => s.replace(/0x[0-9a-f]+/gi, "").replace(/\{ /g, "{").replace(/\s+/g, " ").trim();
function parse(tn, out) {
    const pos = [], ref = [];
    for (const l of out.split("\n")) {
        if (!OURS.test(l)) continue;
        let m;
        if (tn === "turbo") {
            if ((m = /^Inlining (.*?) into (.*?)( \(inside try-block\))?$/.exec(l))) pos.push(nm(m[1]) + " -> " + nm(m[2]) + (m[3] ? " [try]" : ""));
            else if ((m = /^Cannot consider (.*?) for inlining \(reason: (.*)\)/.exec(l))) ref.push(nm(m[1]) + " : " + m[2]);
        } else if (!/call frequency/.test(l)) {
            if (/^\s*(greedy inlining|== Inlining)/.test(l)) pos.push(mnorm(l));
            else if (/^\s*cannot inline/.test(l)) ref.push(mrnorm(l));
        }
    }
    return { pos, ref };
}
const ms = (a) => { const m = new Map(); for (const x of a) m.set(x, (m.get(x) || 0) + 1); return m; };
function diff(a, b) { const A = ms(a), B = ms(b), r = []; for (const k of [...new Set([...A.keys(), ...B.keys()])].sort()) { const d = (B.get(k) || 0) - (A.get(k) || 0); if (d) r.push((d > 0 ? "+" : "") + d + " " + k); } return r; }
const losses = (from, to) => diff(from, to).filter((x) => x.startsWith("-"));
const gains = (from, to) => diff(from, to).filter((x) => x.startsWith("+"));
const lit = (a) => Object.fromEntries([...ms(a)].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)));
const floorOk = (pos) => pos.length >= 1;
// ---- end of the copied block ----

// A declaration block = its `const NAME` / `function NAME` head line plus every following line that starts with whitespace or a closer.
function declBlock(text, name) {
    const lines = text.split(/\r?\n/), head = new RegExp("^(const|function) " + name + "\\b"), at = [];
    for (let i = 0; i < lines.length; i++) if (head.test(lines[i])) at.push(i);
    if (at.length !== 1) return null;
    let j = at[0] + 1;
    while (j < lines.length && lines[j].trim() !== "" && /^[\s}\])]/.test(lines[j])) j++;
    return lines.slice(at[0], j).join("\n");
}
function driftGuard() {
    let t128, self;
    try { t128 = readFileSync(T128_PATH, "utf8"); self = readFileSync(SELF_PATH, "utf8"); } catch (e) { die(2, "drift guard: cannot read " + T128_PATH + " (" + e.message + ")"); }
    for (const name of COPIED) {
        const a = declBlock(self, name), b = declBlock(t128, name);
        if (a === null || b === null) die(2, "drift guard: declaration " + name + " found " + (a === null ? "0 or >1 times here" : "0 or >1 times in test/128"));
        if (a !== b) die(2, "drift guard: declaration " + name + " differs from test/128 (copy it verbatim again)");
    }
    for (const s of ['"' + FIX_SHA12 + '"', '"' + HIST_SHA8 + '"', "Signal-1ba7a831.js", "Signal-da5ddb86.js", 'hot118: here("./fixtures/bytecode-budget/hot-driver.mjs")', 'effect: here("./fixtures/inlining-decisions/effect-driver.mjs")', '[...FLAGS, TIER[tn], ...extra, "driver.mjs"]'])
        if (!t128.includes(s)) die(2, "drift guard: test/128 no longer names " + s);
    return { t128Sha8: createHash("sha256").update(t128).digest("hex").slice(0, 8), selfSha8: createHash("sha256").update(self).digest("hex").slice(0, 8) };
}

// --v8-options facts: the inlining caps, maglev, turbolev, turbolev-future (name, the description line, the type/default line, the default).
const V8_WANT = /^\s*--(maglev|turbolev|turbolev-future|max-inlined-bytecode-size[a-z-]*|max-maglev-inlined-bytecode-size[a-z-]*) \(/;
function v8Options() {
    const r = spawnSync(process.execPath, ["--v8-options"], SPAWN);
    const rec = { status: r.status, signal: r.signal, error: r.error ? r.error.message : null, flags: {} };
    const lines = String(r.stdout || "").split("\n");
    for (let i = 0; i < lines.length; i++) {
        const m = V8_WANT.exec(lines[i]);
        if (!m) continue;
        const next = lines[i + 1] || "", d = /default: (\S+)/.exec(next);
        rec.flags[m[1]] = { line: lines[i].trim(), typeLine: next.trim(), default: d ? d[1] : null };
    }
    return rec;
}
function boolOn(rec, name) {
    const f = rec.flags[name];
    if (!f || f.default === null) return null;
    if (f.default === "true" || f.default === "--" + name || f.default === "--" + name + "=true") return true;
    if (f.default === "false" || f.default === "--no-" + name || f.default === "--" + name + "=false") return false;
    return null;
}

const dirs = [];
function stageText(text, dn) {
    const dir = mkdtempSync(join(tmpdir(), "xg-census-"));
    dirs.push(dir);
    writeFileSync(join(dir, "Signal.js"), text);
    copyFileSync(DRIVERS[dn], join(dir, "driver.mjs"));
    writeFileSync(join(dir, "entry.mjs"), ENTRY);
    return dir;
}
function child(dir, args) {
    const t0 = Date.now(), r = spawnSync(process.execPath, args, { ...SPAWN, cwd: dir });
    const out = String(r.stdout || ""), err = String(r.stderr || "");
    const token = new RegExp("^" + TOKEN + "$", "m").test(out);
    const reason = r.error ? "error: " + r.error.message : r.signal !== null ? "killed by " + r.signal : r.status !== 0 ? "exit " + r.status : !token ? "no completion line" : null;
    return { out, rec: { status: r.status, signal: r.signal, error: r.error ? r.error.message : null, token, void: reason !== null, reason, ms: Date.now() - t0, stderrTail: err.slice(-600) } };
}
function rawLen(dir) {
    const { out, rec } = child(dir, ["--print-bytecode", "--print-bytecode-filter=executeEffect", "entry.mjs"]);
    const lines = out.split("\n"), lens = [];
    for (let i = 0; i < lines.length; i++) if (/^\[generated bytecode for function: executeEffect \(/.test(lines[i]))
        for (let j = i + 1; j < lines.length && j < i + 12; j++) { const m = lines[j].match(/^Bytecode length: (\d+)$/); if (m) { lens.push(Number(m[1])); break; } }
    return { ...rec, lens };
}

function main() {
    const outDir = process.argv[2];
    if (!outDir || process.argv.length !== 3) die(4, "usage: node census.mjs <out-dir>");
    const guard = driftGuard();
    const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
    const fixSha = sha(FIX_PATH), histSha = sha(HIST_PATH);
    if (fixSha.slice(0, 12) !== FIX_SHA12) die(3, "fixture sha256 " + fixSha.slice(0, 12) + " is not " + FIX_SHA12 + " (" + FIX_PATH + ")");
    if (histSha.slice(0, 8) !== HIST_SHA8) die(3, "historical sha256 " + histSha.slice(0, 8) + " is not " + HIST_SHA8 + " (" + HIST_PATH + ")");
    const strip = (p) => { const parts = readFileSync(p, "utf8").split(WATCH_LINE); if (parts.length !== 2) die(3, "Watch re-export line matched " + (parts.length - 1) + " times in " + p); return parts[0] + parts[1]; };
    const fixText = strip(FIX_PATH), histText = strip(HIST_PATH), ap = fixText.split(ANCHOR);
    if (ap.length !== 2) die(3, "executeEffect pad anchor matched " + (ap.length - 1) + " times");
    const SRC = { fix: fixText, hist: histText, pad: ap[0] + ANCHOR + PAD + ap[1] };
    mkdirSync(outDir, { recursive: true });

    const v8o = v8Options(), turbolev = boolOn(v8o, "turbolev"), turbolevFuture = boolOn(v8o, "turbolev-future");
    const tlOn = turbolev === true || turbolevFuture === true, offOrAbsent = (n) => !v8o.flags[n] || boolOn(v8o, n) === false;
    const tlUnknown = !tlOn && !(v8o.status === 0 && !!v8o.flags["max-inlined-bytecode-size"] && offOrAbsent("turbolev") && offOrAbsent("turbolev-future"));
    const t0 = Date.now(), runs = [], S = {};
    for (const b of Object.keys(SRC)) for (const dn of Object.keys(DRIVERS)) S[b + "/" + dn] = stageText(SRC[b], dn);
    // per cell: fix, hist, pad at the default caps; Maglev cells again for fix and pad at test/128's Maglev pad cap (its pad row)
    const plan = [];
    for (const [dn, tn] of CELLS) {
        for (const b of ["fix", "hist", "pad"]) plan.push([b, dn, tn, []]);
        if (tn === "maglev") for (const b of ["fix", "pad"]) plan.push([b, dn, tn, [MAGLEV_PAD_FLAG]]);
    }
    for (const [b, dn, tn, extra] of plan) for (let k = 1; k <= RUNS; k++) {
        const { out, rec } = child(S[b + "/" + dn], [...FLAGS, TIER[tn], ...extra, "entry.mjs"]);
        const p = rec.void ? { pos: [], ref: [] } : parse(tn, out);
        runs.push({ build: b, driver: dn, tier: tn, extra, run: k, ...rec, pos: p.pos, ref: p.ref });
        console.log("run " + b + " " + dn + "/" + tn + (extra.length ? " " + extra.join(" ") : "") + " #" + k + ": " + (rec.void ? "VOID (" + rec.reason + ")" : p.pos.length + " pos, " + p.ref.length + " ref") + " " + rec.ms + " ms");
    }
    const padLen = { pad: rawLen(S["pad/effect"]), fix: rawLen(S["fix/effect"]) };

    // ---- per-cell facts (valid runs only: a VOID run feeds no cell value) ----
    const sel = (b, dn, tn, ex) => runs.filter((r) => r.build === b && r.driver === dn && r.tier === tn && r.extra.join(" ") === ex);
    const first = (rs) => rs.find((r) => !r.void) || null;
    const aa = (rs) => {
        const v = rs.filter((r) => !r.void);
        if (v.length !== RUNS) return "n/a (" + v.length + "/" + RUNS + " valid)";
        const same = v.every((r) => diff(v[0].pos, r.pos).length === 0 && diff(v[0].ref, r.ref).length === 0);
        return same ? (v[0].pos.length ? "identical (pos and ref, " + RUNS + "/" + RUNS + ")" : "n/a (empty: 0 positive lines, " + RUNS + "/" + RUNS + ")") : "DIFFERS";
    };
    const cells = {}, L = [];
    const yn = (x, why = "VOID") => (x === null ? "n/a (" + why + ")" : x ? "yes" : "NO");
    const dflt = (n) => (v8o.flags[n] ? v8o.flags[n].default : "(absent)");
    L.push("inlining census (U-17 C1, REPORTED only) -- node " + process.version + " v8 " + process.versions.v8 + " " + process.platform + "-" + process.arch);
    L.push("builds: fix " + fixSha.slice(0, 12) + ", hist " + histSha.slice(0, 8) + ", pad = fix + test/128 PAD; test/128 " + guard.t128Sha8 + ", census.mjs " + guard.selfSha8 + "; drift guard ok (" + COPIED.length + " declarations)");
    L.push("v8-options defaults: turbolev " + dflt("turbolev") + ", turbolev-future " + dflt("turbolev-future") + ", maglev " + dflt("maglev") + ", max-inlined-bytecode-size " + dflt("max-inlined-bytecode-size") +
        ", max-maglev-inlined-bytecode-size " + dflt("max-maglev-inlined-bytecode-size") + (v8o.status === 0 ? "" : " (--v8-options exit " + v8o.status + ")"));
    if (tlOn) L.push("TURBOLEV DEFAULT-ON: every TurboFan cell below is void under Turbolev (recorded, not comparable to test/128's TurboFan pins)");
    else if (tlUnknown) L.push("TURBOLEV STATE UNKNOWN (--v8-options unparsed or exit " + v8o.status + "): every TurboFan cell below is unverified");
    else if (turbolev === null || turbolevFuture === null) L.push("turbolev state: " + (v8o.flags.turbolev || v8o.flags["turbolev-future"] ? "UNKNOWN (unparsed default)" : "flags absent (pre-Turbolev V8)"));
    const lensTxt = (r) => (r.void ? "VOID (" + r.reason + ")" : r.lens.length ? r.lens.join(",") : "not printed");
    const padLenOk = padLen.pad.void || padLen.pad.lens.length === 0 ? null : padLen.pad.lens.every((x) => x === PAD_LEN);
    L.push("executeEffect bytecode length (effect driver): pad " + lensTxt(padLen.pad) + " (== PAD_LEN " + PAD_LEN + ": " + yn(padLenOk) + "; > CAP " + CAP + ": " +
        yn(padLenOk === null ? null : padLen.pad.lens.every((x) => x > CAP)) + "), fix " + lensTxt(padLen.fix) + " (" + MAGLEV_PAD_FLAG + " assumes 399)");
    for (const [dn, tn] of CELLS) {
        const c = dn + "/" + tn, cellRuns = runs.filter((r) => r.driver === dn && r.tier === tn);
        const fR = sel("fix", dn, tn, ""), hR = sel("hist", dn, tn, ""), pR = sel("pad", dn, tn, "");
        const f = first(fR), h = first(hR), p = first(pR);
        const pin = Object.entries(PIN[c]).flatMap(([k, v]) => Array(v).fill(k));
        const multisetEq = f ? JSON.stringify(lit(f.pos)) === JSON.stringify(lit(pin)) && f.pos.length === PIN_COUNT[c] : null;
        const histGot = f && h ? losses(h.pos, f.pos) : null;
        let padLost, padBasis;
        if (tn === "turbo") { padLost = f && p ? losses(f.pos, p.pos) : null; padBasis = "default caps"; }
        else {
            const fx = first(sel("fix", dn, tn, MAGLEV_PAD_FLAG)), px = first(sel("pad", dn, tn, MAGLEV_PAD_FLAG));
            padLost = fx && px ? losses(fx.pos, px.pos) : null; padBasis = MAGLEV_PAD_FLAG + ", fix vs pad at the same flag";
        }
        const voids = cellRuns.filter((r) => r.void).length;
        const cell = {
            turbolevVoid: tn === "turbo" && tlOn, turbolevUnknown: tn === "turbo" && tlUnknown, fixPos: f ? f.pos.length : null, pinCount: PIN_COUNT[c], multisetEq, multisetDiff: f ? diff(pin, f.pos) : null,
            histLosses: histGot, histReproduced: histGot === null || !floorOk(f.pos) || !floorOk(h.pos) ? null : JSON.stringify(histGot) === JSON.stringify(HIST_LOSSES[c]),
            padLosses: padLost, padBasis, padLoses: padLost === null ? null : padLost.length >= 1,
            gainsFixToPad: f && p ? gains(f.pos, p.pos) : null,
            aa: { fix: aa(fR), hist: aa(hR), pad: aa(pR) }, nonEmpty: f ? floorOk(f.pos) : null, voids, runs: cellRuns.length,
        };
        if (tn === "maglev") {
            cell.aa["fix@flag"] = aa(sel("fix", dn, tn, MAGLEV_PAD_FLAG));
            cell.aa["pad@flag"] = aa(sel("pad", dn, tn, MAGLEV_PAD_FLAG));
            cell.padLossesDefaultCaps = f && p ? losses(f.pos, p.pos) : null;
        }
        cells[c] = cell;
        L.push("");
        L.push("cell " + c + (cell.turbolevVoid ? "  [void under Turbolev]" : cell.turbolevUnknown ? "  [Turbolev state UNKNOWN: unverified]" : ""));
        L.push("  fix pos count " + (f ? f.pos.length : "n/a (VOID)") + " vs test/128 PIN_COUNT " + PIN_COUNT[c] + ": " + yn(f ? f.pos.length === PIN_COUNT[c] : null));
        L.push("  fix multiset == test/128 PIN (v26.8.2 key): " + yn(multisetEq) + (multisetEq === false ? "  diff " + JSON.stringify(cell.multisetDiff) : ""));
        L.push("  hist->fix losses reproduce HIST_LOSSES: " + yn(cell.histReproduced, histGot === null ? "VOID" : "empty trace") + (histGot ? "  got " + JSON.stringify(histGot) : ""));
        L.push("  pad loses >= 1 (" + padBasis + "): " + yn(cell.padLoses) + (padLost ? "  lost " + padLost.length + " " + JSON.stringify(padLost) : ""));
        L.push("  A/A: " + Object.entries(cell.aa).map(([k, v]) => k + " " + v).join("; "));
        L.push("  " + (tn === "maglev" ? "Maglev" : "TurboFan") + " cell non-empty: " + yn(cell.nonEmpty) + (f ? " (" + f.pos.length + " positive, " + f.ref.length + " refusal lines)" : ""));
        L.push("  void runs: " + voids + " of " + cellRuns.length + (voids ? "  (" + cellRuns.filter((r) => r.void).map((r) => r.build + (r.extra.length ? "@flag" : "") + "#" + r.run + " " + r.reason).join("; ") + ")" : ""));
    }
    const totalVoid = runs.filter((r) => r.void).length + (padLen.pad.void ? 1 : 0) + (padLen.fix.void ? 1 : 0);
    L.push("");
    L.push("VOID runs total: " + totalVoid + " of " + (runs.length + 2) + (totalVoid ? " -- a VOID run feeds no cell value" : ""));
    L.push("CENSUS COMPLETE (" + runs.length + " trace children + 2 bytecode children, " + Math.round((Date.now() - t0) / 1000) + " s, load1 " + loadavg()[0].toFixed(2) + ")");
    const rec = {
        census: "U-17 C1", node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch, when: new Date().toISOString(), load1: loadavg()[0],
        files: { test128: guard.t128Sha8, census: guard.selfSha8, fix: fixSha, hist: histSha }, token: TOKEN, runsPerCell: RUNS, flags: FLAGS, tier: TIER, maglevPadFlag: MAGLEV_PAD_FLAG,
        v8Options: v8o, turbolev, turbolevFuture, turbolevVoid: tlOn, turbolevUnknown: tlUnknown, executeEffectLength: padLen, totalVoid, cells, runs,
    };
    writeFileSync(join(outDir, "census.json"), JSON.stringify(rec, null, 1) + "\n");
    writeFileSync(join(outDir, "summary.txt"), L.join("\n") + "\n");
    console.log(L.join("\n"));
    console.log("census: wrote " + resolve(outDir, "census.json") + " and summary.txt");
}

try { main(); } finally { for (const d of dirs) rmSync(d, { recursive: true, force: true }); }
