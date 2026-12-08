#!/usr/bin/env node
// @zakkster/lite-signal harness dispatcher -- one entry point for the
// run-on-demand probes that live loose in harness/. Zero-dep, ASCII-only.
// Copyright (c) Zahary Shinikchiev <shinikchiev@yahoo.com> -- MIT License
//
// Each probe keeps its own file and its own node flags; this only routes a
// subcommand to the right spawn (mirrors fieldkit's own --child dispatch).
// Paths resolve from THIS file, so the cwd never matters.
//
// USAGE
//   node harness/run.mjs <command> [args...]
//   node harness/run.mjs all
//
// COMMANDS
//   field   [engineA] [engineB]   verify + cold-child A/B bench (fieldkit)
//   dispose                       signal() vs signalBox() vs alien creation cost
//   churn   [engine]              topology-churn-per-recompute (1.11 cone-cache gate)
//   owner   [engine]             async-gap owner-recycling hazard verdict
//   creation                      per-framework-per-process createComputations matrix
//   mint    [--verify]            mint+dispose cycle allocation anatomy (spawns
//                                 its own flagged children; --verify applies pins)
//   layout  [engineA] <engineB>   cold-child layout A/B: 8 shapes + size sweep +
//                                 heap+ArrayBuffer memory (the #27 instrument)
//   conformance [engineA] [engineB]  gate 1: external johnsoncodehk suite, lite
//                                 column, per-test diff (REACTIVE_SUITE_PATH)
//   all                           field + dispose + churn, in sequence
//
// NOTES
//   * Default engine is this repo's ../Signal.js when no path is given.
//   * `dispose` and `creation` compare against alien-signals, an exact-pinned
//     devDependency (3.2.1). `dispose` runs the two lite columns only
//     (FW=lite-callable,lite-box, set here); `creation` resolves alien-signals
//     through bench/package.json (or ALIEN_PATH) and renders n/a for its
//     columns when it cannot.

import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {dirname, resolve} from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = resolve(HERE, "..", "Signal.js");        // ../Signal.js
const NODE = process.execPath;

const COMMANDS = {
    field: {
        script: "fieldkit.mjs",
        flags: ["--expose-gc"],
        engineArg: true,          // default ENGINE appended if user gives none
    },
    dispose: {
        script: "dispose-recycle-box.mjs",
        flags: ["--expose-gc"],
        env: {FW: "lite-callable,lite-box"},
    },
    churn: {
        script: "churnprobe.mjs",
        flags: ["--expose-gc"],
        engineArg: true,
    },
    owner: {
        script: "owner-hazard-repro.mjs",
        flags: [],
        engineArg: true,
    },
    creation: {
        script: "creation-isolated.mjs",
        flags: ["--expose-gc"],
    },
    mint: {
        script: "mint-anatomy.mjs",
        flags: [],                // parent spawns its own flagged children
    },
    layout: {
        script: "layout-ab.mjs",
        flags: ["--expose-gc"],   // parent spawns its own --expose-gc children
        engineArg: true,          // no engines given = self-test against ../Signal.js
    },
    conformance: {
        script: "conformance.mjs",
        flags: [],                // parent spawns the suite's vite-node per engine
    },
};

const ORDER_ALL = ["field", "dispose", "churn"];

function usage() {
    process.stdout.write(
        "harness dispatcher -- run-on-demand probes\n\n" +
        "  node harness/run.mjs <command> [args...]\n\n" +
        "  field   [engineA] [engineB]   verify + cold-child A/B bench\n" +
        "  dispose                       creation cost: signal vs signalBox vs alien\n" +
        "  churn   [engine]              topology-churn-per-recompute\n" +
        "  owner   [engine]              async-gap owner-recycling hazard verdict\n" +
        "  creation                      per-framework createComputations matrix\n" +
        "  mint    [--verify]            mint+dispose cycle allocation anatomy\n" +
        "  layout  [engineA] <engineB>   cold-child layout A/B: shapes, size sweep, memory\n" +
        "  conformance [engineA] [engineB]  gate 1: external suite, per-test diff\n" +
        "  all                           field + dispose + churn\n"
    );
}

function runOne(name, extraArgs) {
    const spec = COMMANDS[name];
    const args = [...spec.flags, resolve(HERE, spec.script), ...extraArgs];
    if (spec.engineArg && extraArgs.length === 0) args.push(ENGINE);
    process.stdout.write(`\n== harness:${name} ==\n`);
    const r = spawnSync(NODE, args, {
        stdio: "inherit",
        env: spec.env ? {...process.env, ...spec.env} : process.env,
    });
    return r.status === null ? 1 : r.status;
}

const [, , cmd, ...rest] = process.argv;

if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    usage();
    process.exit(cmd ? 0 : 1);
}

if (cmd === "all") {
    for (const name of ORDER_ALL) {
        const code = runOne(name, []);
        if (code !== 0) {
            process.stderr.write(`\nharness:${name} exited ${code} -- stopping\n`);
            process.exit(code);
        }
    }
    process.exit(0);
}

if (!COMMANDS[cmd]) {
    process.stderr.write(`unknown command: ${cmd}\n\n`);
    usage();
    process.exit(1);
}

process.exit(runOne(cmd, rest));
