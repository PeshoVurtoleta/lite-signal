/**
 * Dispose redesign "dead at entry" (1.6.2; rulings R-1 .. R-8 of the maintainer, 2026-12-20). One `it` = one whole program with its exact result.
 * The rows of the limit (R-2 / R-7) are in test/147.
 *
 * Rulings: R-1 a disposal always finishes and throws at the end: one error as it is, several as one flat AggregateError in throw order.
 * R-3 observeObservers() of a dying node is a quiet no-op. R-4 a dying owner still adopts; the child dies with it. R-5 a disposal runs every own
 * cleanup of a node, an effect re-run still skips the ones after a throw. R-8 a nested reset() also disposes the children that wait under a dying
 * owner; nodes already being disposed finish after reset() returned.
 *
 * Teeth: LS_ENGINE=<Signal.js> runs this file on another build (see fixtures/dispose/kit.mjs). Rows "of-..." plant the overflow at one call.
 *
 * NOT HERE: the control "the shared counters tdOpen / tdWalks are 0 after a stack overflow inside reset()". It is statistical (3 of 30 processes
 * red on the rejected port eb0800d3, 0 of 100 on 4f6a61f2), so it is a manual release check: .handoff/b1-port/probes/leak.sh,
 * which is kept on the maintainer's machine only, not in the repository. The row
 * static-no-loop-with-counters below pins its cause: no function that holds the counters has a loop.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { K, KP, TEXT, ENGINE_PATH, PLANT_SITES, ROW_SITES, PTR, OVERFLOW, arm, disarm, live, plant, tr } from "./fixtures/dispose/kit.mjs";
import { MODES, build, verdict } from "./fixtures/dispose/overflow.mjs";

const row = (name, want, program) =>
    it(name, () => { assert.deepEqual(program(), want); });
const UNSETTLED = "THROW [lite-signal] snapshot: graph not settled";

describe("R-1 (a disposal always finishes; all errors, in throw order) and R-5 (later own cleanups)", () => {
    row("one-throw", ["THROW c", "0/0", "bac"], () => {
        const r = K.createRegistry();
        let l = "";
        const e = r.effect(() => {
            r.effect(() => { r.onCleanup(() => { l += "a"; }); });
            r.effect(() => {
                r.onCleanup(() => {
                    l += "b";
                    throw new Error("c");
                });
            });
            r.onCleanup(() => { l += "c"; });
        });
        const q = tr(() => r.dispose(e));
        return [q, live(r), l];
    });
    row("error-order", ["THROW AGG[g2,k2,g1,k1,own1,own3]", "g2 k2 g1 k1 own1 own2 own3", "0/0"], () => {
        const r = K.createRegistry(), l = [];
        const c = (n, t) =>
            r.onCleanup(() => {
                l.push(n);
                if (t) throw new Error(n);
            });
        const e = r.effect(() => {
            for (const i of [1, 2])
                r.effect(() => {
                    c("k" + i, 1);
                    r.effect(() => c("g" + i, 1));
                });
            c("own1", 1);
            c("own2", 0);
            c("own3", 1);
        });
        const q = tr(() => e());
        return [q, l.join(" "), live(r)];
    });
    row("rerun-skips-later-own", ["THROW c1", "c1", "ok", "c1"], () => {
        const r = K.createRegistry(), s = r.signal(0), l = [];
        let t = true;
        r.effect(() => {
            if (s() === 0) {
                r.onCleanup(() => {
                    l.push("c1");
                    if (t) throw new Error("c1");
                });
                r.onCleanup(() => { l.push("c2"); });
            }
        });
        const a = tr(() => s.set(1)), x = l.join();
        t = false;
        return [a, x, tr(() => s.set(2)), l.join()];
    });
    row("rerun-child-throws", ["THROW k", 0, 1, "ok", 2], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let runs = 0, kids = 0;
        r.effect(() => {
            runs++;
            s();
            if (runs === 1)
                for (let i = 0; i < 3; i++)
                    r.effect(() => {
                        kids++;
                        r.onCleanup(() => {
                            kids--;
                            if (i === 1) throw new Error("k");
                        });
                    });
        });
        const a = tr(() => s.set(1));
        const k = kids, n = runs;
        return [a, k, n, tr(() => s.set(2)), runs];
    });
    row("watch-stop-once", ["THROW C", 0, "ok", 0], () => {
        const b0 = K.stats().effects, s = K.signal(0);
        let armed = false;
        const stop = K.watch(
            () => {
                const v = s();
                K.effect(() => {
                    K.onCleanup(() => {
                        if (armed) {
                            armed = false;
                            throw new Error("C");
                        }
                    });
                });
                return v;
            },
            () => {}
        );
        armed = true;
        const a = tr(() => stop()), l = K.stats().effects - b0, b = tr(() => stop());
        return [a, l, b, K.stats().effects - b0];
    });
    row("stop-once", ["THROW c", "0/0", "ok"], () => {
        const r = K.createRegistry();
        const e = r.effect(() => { r.onCleanup(() => { throw new Error("c"); }); });
        return [tr(() => e()), live(r), tr(() => e())];
    });
    row("one-op2-per-node", ["THROW AGG[op2,a]", "1:1 2:1 3:1", "0/0"], () => {
        const r = K.createRegistry();
        const c = {};
        const e = r.effect(() => {
            r.effect(() => { r.onCleanup(() => { throw new Error("a"); }); });
            r.effect(() => {});
        });
        r.onGraphMutation((op, id) => {
            if (op === 2) {
                c[id] = (c[id] | 0) + 1;
                if (id === 2) throw new Error("op2");
            }
        });
        const q = tr(() => r.reset());
        return [
            q,
            Object.keys(c)
                .map((k) => k + ":" + c[k])
                .join(" "),
            live(r)
        ];
    });
    row("op4-and-disconnect-throw", ["THROW AGG[op4,d]", "2/0", 2], () => {
        const r = K.createRegistry(), a = r.signal(0), b = r.signal(0);
        let n = 0;
        const e = r.effect(() => {
            a();
            b();
        });
        r.observeObservers(b, {
            onDisconnect() {
                n++;
                throw new Error("d");
            }
        });
        r.onGraphMutation((op, s) => {
            if (op === 4 && s === 1) {
                n++;
                throw new Error("op4");
            }
        });
        return [tr(() => e()), live(r), n];
    });
    row("op2-throw-finishes", ["THROW x", "0/0", "ok"], () => {
        const r = K.createRegistry();
        const e = r.effect(() => {});
        let on = true;
        r.onGraphMutation((op) => {
            if (op === 2 && on) {
                on = false;
                throw new Error("x");
            }
        });
        return [tr(() => e()), live(r), tr(() => r.snapshot())];
    });
    row("accessor-error", ["AGG2", "0/0"], () => {
        const r = K.createRegistry();
        const bad = { get constructor() { throw new Error("getter"); } };
        const e = r.effect(() => {
            r.onCleanup(() => { throw bad; });
            r.onCleanup(() => { throw new Error("b"); });
        });
        let x;
        try { e(); } catch (y) { x = y; }
        return [x instanceof AggregateError ? "AGG" + x.errors.length : String(x && x.message), live(r)];
    });
    row("odd-throws", ["null", "undefined", "AGG null,undefined,0"], () => {
        const r = K.createRegistry();
        const go = (...v) => {
            const e = r.effect(() => {
                for (const x of v)
                    r.onCleanup(() => { throw x; });
            });
            try {
                e();
                return "none";
            } catch (x) { return x instanceof AggregateError ? "AGG " + x.errors.map(String) : String(x); }
        };
        return [go(null), go(undefined), go(null, undefined, 0)];
    });
    row("child-writes-own-source", [2, "ok=1"], () => {
        const r = K.createRegistry(), s = r.signal(0), t = r.signal(0);
        let runs = 0;
        const c = r.computed(() => {
            runs++;
            const v = s();
            if (v === 0)
                r.effect(() => { r.onCleanup(() => { s.set(1); }); });
            return v;
        });
        r.effect(() => {
            t();
            c();
        });
        s.set(0.5);
        const x = runs;
        return [runs, "ok=" + c()];
    });
});

describe("dead at entry: what a callback sees of a dying node (PROPOSAL, The design 1)", () => {
    row("dead-at-entry", ["undefined", "undefined", "undefined", "false", "ok", "0/0"], () => {
        const r = K.createRegistry();
        let o;
        const x = [];
        const c = r.computed(() => {
            o = r.getOwner();
            r.effect(() => { r.onCleanup(() => { x.push(String(c()), String(c.peek()), String(r.nodeId(c)), String(r.hasObservers(c))); }); });
            return 7;
        });
        c();
        const q = tr(() => r.dispose(c));
        return [...x, q, live(r)];
    });
    row("late-body-not-run", [1, 1, "1/0"], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let n = 0;
        const c = r.computed(() => {
            n++;
            const v = s();
            r.onCleanup(() => {
                s.set(5);
                c();
            });
            return v;
        });
        c();
        let m = 0;
        let h;
        const e = r.effect(
            () => {
                m++;
                s();
                r.onCleanup(() => { h(); });
            },
            {
                scheduler: (f) => {
                    h = f;
                    if (m === 0) f();
                }
            }
        );
        r.dispose(c);
        r.dispose(e);
        return [n, m, live(r)];
    });
    row("op2-recycle", [2, "2/1"], () => {
        const r = K.createRegistry({ maxNodes: 2, maxLinks: 4 }), s = r.signal(0);
        let n = 0, armed = false, made = false;
        const x = r.effect(() => {});
        const off = r.onGraphMutation((op) => {
            if (armed && op === 2 && !made) {
                made = true;
                armed = false;
                x();
            }
        });
        armed = true;
        x();
        r.effect(() => {
            s();
            n++;
        });
        s.set(1);
        off();
        return [n, live(r)];
    });
    row("descriptor-outlives", ["undefined", "ok", 1], () => {
        const r = K.createRegistry({ maxNodes: 2, maxLinks: 4 });
        const s = r.signal(0);
        let o, d;
        let e = r.effect(() => {
            o = r.getOwner();
            r.onCleanup(() => { r.runWithOwner(o, () => { d = r.getOwner(); }); });
        });
        e();
        let n = 0;
        const e2 = r.effect(() => { s(); });
        const a = String(r.nodeId(d));
        const b = tr(() => r.dispose(d));
        return [a, b, r.stats().effects];
    });
    row("descriptor-dying", ["undefined", "undefined", "ok", 1], () => {
        const r = K.createRegistry();
        let o, d, a, b, q, n = 0;
        const e = r.effect(() => {
            o = r.getOwner();
            r.onCleanup(() => {
                n++;
                r.runWithOwner(o, () => { d = r.getOwner(); });
                a = String(r.nodeId(d));
                b = String(r.describe(d));
                q = tr(() => r.dispose(d));
            });
        });
        e();
        return [a, b, q, n];
    });
    row("stale-handle-dying-resident", ["undefined", "ok", "0/0"], () => {
        const r = K.createRegistry({ maxNodes: 1, maxLinks: 4 });
        const old = r.effect(() => {});
        old();
        let saw = "x";
        const e = r.effect(() => { r.onCleanup(() => { r.runWithOwner(old, () => { saw = String(r.getOwner()); }); }); });
        return [
            (() => {
                e();
                return saw;
            })(),
            tr(() => r.dispose(old)),
            live(r)
        ];
    });
    // R-9, dead at entry: C's body never runs once its disposal has begun, so E finds no changed source and keeps its last value until another of its
    // sources changes, exactly as after a plain t.set(5); dispose(C) on 1.5.2, 1.6.1 and now. 1.6.1 here: ['run run E5','ok=5','3/1'], by one late run
    // of C's body.
    row("reader-of-dying", ["run E0", "ok=0", "3/1"], () => {
        const r = K.createRegistry(), s = r.signal(0), t = r.signal(0), l = [];
        const C = r.computed(() => {
            r.onCleanup(() => {
                t.set(5);
                l.push("E" + E.peek());
            });
            return t();
        });
        const E = r.computed(() => {
            l.push("run");
            return C() + s();
        });
        E();
        r.dispose(C);
        return [l.join(" "), tr(E), live(r)];
    });
    // the plain program of R-9 (no read in the cleanup): the same on 1.6.1 and now
    row("reader-of-disposed", ["run", "ok=0", "3/1"], () => {
        const r = K.createRegistry(), s = r.signal(0), t = r.signal(0), l = [];
        const C = r.computed(() => { return t(); });
        const E = r.computed(() => {
            l.push("run");
            return C() + s();
        });
        E();
        t.set(5);
        r.dispose(C);
        return [l.join(" "), tr(E), live(r)];
    });
    row("self-dispose-context", ["false", "undefined"], () => {
        const r = K.createRegistry();
        let a, b;
        r.onGraphMutation((op) => {
            if (op === 2) {
                a = String(r.isTracking());
                b = String(r.getOwner());
            }
        });
        r.effect(() => { r.dispose(r.getOwner()); });
        return [a, b];
    });
    row("cleanup-context", ["false", "4/1", "ok", "3/0"], () => {
        const r = K.createRegistry(), s = r.signal(0), g = r.signal(0);
        const x = r.effect(() => {
            r.onCleanup(() => {
                s();
                r.effect(() => {});
            });
        });
        let h;
        const a = r.effect(() => {
            g();
            x();
        });
        const t = String(r.hasObservers(s)), l = live(r);
        return [t, l, tr(() => a()), live(r)];
    });
    row("self-dispose-in-cleanup", ["ok", "1/0", 1], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let n = 0, e;
        e = r.effect(() => {
            s();
            r.onCleanup(() => {
                n++;
                e();
                r.dispose(e);
            });
        });
        return [tr(() => e()), live(r), n];
    });
    row("dying-observer-no-link", ["ok", "2/0", "false"], () => {
        const r = K.createRegistry(), a = r.signal(0), b = r.signal(0);
        const e = r.effect(() => {
            const me = r.getOwner();
            a();
            r.dispose(me);
            b();
        });
        const q = tr(() => e());
        return [q, live(r), String(r.hasObservers(b))];
    });
    row("nested-frame-dying", ["ok", "2/0", 1], () => {
        const r = K.createRegistry(), a = r.signal(0), b = r.signal(0);
        let o, n = 0;
        const e = r.effect(() => {
            o = r.getOwner();
            a();
            r.effect(() => {
                n++;
                b();
                r.dispose(o);
                b();
                a();
            });
            a();
            b();
        });
        a.set(1);
        b.set(1);
        return [tr(() => e()), live(r), n];
    });
    row("op2-flags", ["2:2 3:32 4:1"], () => {
        const r = K.createRegistry();
        const z = r.signal(0), e = r.effect(() => {}), s = r.signal(0), c = r.computed(() => 1);
        const l = [];
        r.onGraphMutation((op, id, f) => { if (op === 2) l.push(id + ":" + (f & ~(4 | 8 | 16 | 64 | 128))); });
        e();
        r.dispose(s);
        r.dispose(c);
        return [l.join(" ")];
    });
});

describe("R-3 (observeObservers of a dying node) and R-4 (a dying owner adopts)", () => {
    row("observe-dying-quiet", ["ok", "ok", "THROW observeObservers: argument is not a reactive handle"], () => {
        const r = K.createRegistry();
        let q = "no", q2 = "no";
        const c = r.computed(() => {
            r.onCleanup(() => {
                let off;
                q = tr(() => { off = r.observeObservers(c, { onConnect() {} }); });
                q2 = tr(() => off());
            });
            return 1;
        });
        c();
        r.dispose(c);
        return [q, q2, tr(() => r.observeObservers(c, {}))];
    });
    row("late-child", ["ok", "runs 1 cleanups 1", "ok", "1/0", "ok"], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let o, n = 0, cl = 0;
        const e = r.effect(() => {
            o = r.getOwner();
            r.onCleanup(() => {
                r.runWithOwner(o, () =>
                    r.effect(() => {
                        s();
                        n++;
                        r.onCleanup(() => { cl++; });
                    })
                );
            });
        });
        const a = tr(() => e());
        const b = tr(() => s.set(1));
        return [a, `runs ${n} cleanups ${cl}`, b, live(r), tr(() => r.reset())];
    });
    row("late-child-from-disconnect", ["ok", "1/0", 1], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let o, cl = 0, once = true;
        const e = r.effect(() => {
            o = r.getOwner();
            s();
        });
        r.observeObservers(s, {
            onDisconnect: () => {
                if (once) {
                    once = false;
                    r.runWithOwner(o, () =>
                        r.effect(() => { r.onCleanup(() => { cl++; }); })
                    );
                }
            }
        });
        const a = tr(() => e());
        return [a, live(r), cl];
    });
    row("getowner-dying", ["effect", 1, "1/0", 1], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let o, saw, n = 0, cl = 0;
        const e = r.effect(() => {
            o = r.getOwner();
            r.effect(() => {
                r.onCleanup(() => {
                    r.runWithOwner(o, () => {
                        const me = r.getOwner();
                        saw = me && me.kind;
                        r.runWithOwner(me, () => {
                            r.effect(() => {
                                s();
                                n++;
                            });
                            r.onCleanup(() => { cl++; });
                        });
                    });
                });
            });
        });
        e();
        s.set(1);
        return [String(saw), n, live(r), cl];
    });
    row("rwo-dying-signal", ["undefined", "1/0"], () => {
        const r = K.createRegistry();
        const s = r.signal(0);
        let saw = "x", keep;
        r.onGraphMutation((op) => {
            if (op === 2 && saw === "x") {
                saw = 0;
                r.runWithOwner(s, () => {
                    saw = String(r.getOwner());
                    keep = r.effect(() => {});
                });
            }
        });
        r.dispose(s);
        return [saw, live(r)];
    });
    row("unowned-after", ["ok", "1/0"], () => {
        const r = K.createRegistry();
        let o;
        const e = r.effect(() => { o = r.getOwner(); });
        e();
        let k;
        const q = tr(() =>
            r.runWithOwner(o, () => { k = r.effect(() => {}); })
        );
        return [q, live(r)];
    });
    row("late-own-cleanup-dropped", ["ok", "ab", "0/0"], () => {
        const r = K.createRegistry();
        let o, l = "";
        const e = r.effect(() => {
            o = r.getOwner();
            r.onCleanup(() => {
                l += "a";
                r.runWithOwner(o, () =>
                    r.onCleanup(() => { l += "L"; })
                );
            });
            r.onCleanup(() => { l += "b"; });
        });
        return [tr(() => e()), l, live(r)];
    });
    row("late-own-not-inherited", ["a", "ok", "a"], () => {
        const r = K.createRegistry({ maxNodes: 1, maxLinks: 4 });
        let o, l = "";
        const e = r.effect(() => {
            o = r.getOwner();
            r.onCleanup(() => {
                l += "a";
                r.runWithOwner(o, () =>
                    r.onCleanup(() => { l += "L"; })
                );
            });
        });
        e();
        const x = l;
        const e2 = r.effect(() => {});
        return [x, tr(() => e2()), l];
    });
});

describe("defects of the builds before 4f6a61f2 (each was live in d3, d4 or d5)", () => {
    row("birth-mark-evalVersion", [1], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let n = 0;
        r.effect(() => {
            s();
            n++;
        });
        const x = r.effect(() => {
            s();
            r.onCleanup(() => {
                s.set(1);
                s.set(0);
            });
        });
        r.dispose(x);
        return [n];
    });
    row("oneshot", ["ok", 1, "ok", 1], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let runs = 0;
        const mk = () => {
            const c = r.computed(() => {
                const v = s();
                r.onCleanup(() => { s.set(s.peek() + 1); });
                r.dispose(c);
                return v;
            });
            c();
        };
        const a = tr(() =>
            r.effect(() => {
                runs++;
                mk();
            })
        );
        const r1 = runs;
        const go = r.signal(0);
        let n = 0;
        r.effect(() => {
            n++;
            if (go()) mk();
        });
        n = 0;
        return [a, r1, tr(() => go.set(1)), n];
    });
    row("reset-sibling", ["ok ok 0/0", "ok ok 0/0", "ok ok 0/0"], () =>
        [1, 2, 3].map((k) => {
            const r = K.createRegistry(), s = r.signal(0);
            let on = false, res = "not run";
            const c = r.computed(() => {
                if (s() === 0)
                    r.effect(() => {
                        for (let i = 0; i < k; i++)
                            r.effect(() => {
                                r.onCleanup(() => {
                                    if (on) {
                                        on = false;
                                        res = tr(() => r.reset());
                                    }
                                });
                            });
                    });
                return 1;
            });
            c();
            on = true;
            s.set(1);
            const rd = tr(c);
            return `${res} ${rd} ${live(r)}`;
        })
    );
    row("revert-in-dying", [1, "2/1"], () => {
        const r = K.createRegistry(), s = r.signal(0);
        const x = r.effect(() => {
            s();
            r.onCleanup(() => {
                s.set(1);
                s.set(0);
            });
        });
        let m = 0;
        r.effect(() => {
            s();
            m++;
        });
        r.batch(() => { x(); });
        return [m, live(r)];
    });
});

describe("the walk: links, slots, pins, lists", () => {
    row("dying-source-cursor", ["3/2", 2, "3/2", 3], () => {
        const r = K.createRegistry(), a = r.signal(0), b = r.signal(0), g = r.signal(0);
        let n = 0;
        r.effect(() => {
            n++;
            g();
            if (g.peek() === 1) r.dispose(a);
            else a();
            b();
        });
        g.set(1);
        const s1 = live(r);
        const n1 = n;
        b.set(1);
        return [s1, n1, live(r), n];
    });
    row("pin-own-slot", ["THROW CapacityError: nodes capacity  exceeded.", 1, "ok", "2/1"], () => {
        const r = K.createRegistry({ maxNodes: 2, maxLinks: 8 }), s = r.signal(0);
        let n = 0, q;
        r.effect(() => {
            n++;
            r.dispose(r.getOwner());
            q = tr(() => r.effect(() => {}));
        });
        return [
            q,
            n,
            tr(() =>
                r.effect(() => { s(); })
            ),
            live(r)
        ];
    });
    row("scope-pin", ["ok", "THROW CapacityError: nodes capacity  exceeded.", "ok", "2/1"], () => {
        const r = K.createRegistry({ maxNodes: 2, maxLinks: 8 }), s = r.signal(0);
        let q;
        const e = r.effect(() => {});
        const a = tr(() =>
            r.runWithOwner(e, () => {
                r.dispose(e);
                q = tr(() => r.effect(() => {}));
            })
        );
        return [
            a,
            q,
            tr(() =>
                r.effect(() => { s(); })
            ),
            live(r)
        ];
    });
    row("hooks-dropped", [0, "2/1"], () => {
        const r = K.createRegistry({ maxNodes: 2, maxLinks: 4 });
        let n = 0;
        const a = r.signal(0);
        r.observeObservers(a, { onConnect() { n++; } });
        r.dispose(a);
        const b = r.signal(0);
        r.effect(() => { b(); });
        return [n, live(r)];
    });
    row("snapshot-in-cascade", ["THROW [lite-signal] snapshot: graph not settled", "ok"], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let q;
        const c = r.computed(() => {
            r.effect(() => { r.onCleanup(() => { q = tr(() => r.snapshot()); }); });
            return s();
        });
        c();
        s.set(1);
        c();
        return [q, tr(() => r.snapshot())];
    });
    row("cascade-batch", ["1", 2], () => {
        const r = K.createRegistry(), s = r.signal(0), t = r.signal(0);
        const seen = [];
        let runs = 0;
        r.effect(() => {
            runs++;
            seen.push(t());
        });
        const c = r.computed(() => {
            r.effect(() => {
                r.onCleanup(() => {
                    t.set(1);
                    t.set(2);
                    t.set(1);
                });
            });
            return s();
        });
        c();
        s.set(1);
        c();
        return [String(seen[seen.length - 1]), runs];
    });
    row("slots-all-back", ["ok", 64, "64/0"], () => {
        const r = K.createRegistry({ maxNodes: 64, maxLinks: 128 }), s = r.signal(0);
        for (let i = 0; i < 5; i++) {
            let o, e = () => {};
            tr(() => {
                e = r.effect(() => {
                    o = r.getOwner();
                    for (let k = 0; k < 10; k++)
                        r.effect(() => {
                            s();
                            r.onCleanup(() => {
                                if (k === 4) throw new Error("x");
                                if (k === 5) tr(() => r.runWithOwner(o, () => r.effect(() => {})));
                            });
                        });
                    if (i & 1) r.dispose(o);
                });
            });
            tr(() => e());
        }
        const q = tr(() => r.reset());
        let n = 0;
        try {
            for (;;) {
                r.signal(0);
                n++;
            }
        } catch {}
        return [q, n, live(r)];
    });
    row("fields-after", ["[]", "[]", "[]"], () => {
        const r = K.createRegistry(), s = r.signal({}, { equals: () => false });
        const bad = (n) =>
            JSON.stringify(
                Object.keys(n).filter(
                    (k) =>
                        !["gen", "id", "version", "evalVersion", "markEpoch", "nextFree"].includes(k) &&
                        n[k] !== undefined &&
                        n[k] !== null &&
                        n[k] !== 0
                )
            );
        const out = r.effect(() => {
            for (let i = 0; i < 3; i++)
                r.effect(
                    () => {
                        s();
                        r.onCleanup(() => {});
                    },
                    { scheduler: (f) => f() }
                );
        });
        const kids = [];
        r.forEachOwned(out, (d) => kids.push(PTR(d)));
        const link = kids[1].headDep;
        r.batch(() => { s.set({}); });
        r.dispose(out);
        const sn = PTR(s);
        r.dispose(s);
        return [bad(kids[1]), bad(sn), bad(link)];
    });
    row("shadow-mark-cleared", ["object", "null"], () => {
        const r = K.createRegistry(), s = r.signal(0), t = r.signal(0);
        let on = false;
        const c1 = r.computed(() => {
            const v = s();
            t();
            if (on) {
                on = false;
                s.set(v + 1);
            }
            return v;
        });
        const c2 = r.computed(() => c1());
        const c3 = r.computed(() => c2());
        c3();
        const n = PTR(c2), n3 = PTR(c3);
        on = true;
        t.set(1);
        c1();
        const a = n.nextMark !== null || n3.nextMark !== null ? "object" : "none";
        r.dispose(c3);
        r.dispose(c2);
        return [a, String(n.nextMark === null && n3.nextMark === null ? null : "kept")];
    });
    row("waiting-sibling", ["ok", "b c a", "0/0", 4], () => {
        const r = K.createRegistry({ maxNodes: 4, maxLinks: 4 }), l = [];
        const h = [];
        const e = r.effect(() => {
            for (const k of ["c", "a", "b"])
                h.push(
                    r.effect(() => {
                        r.onCleanup(() => {
                            l.push(k);
                            if (k === "b") h[0]();
                        });
                    })
                );
        });
        const q = tr(() => e());
        const n = l.join(" "), x = live(r);
        let m = 0;
        try {
            for (;;) {
                r.signal(0);
                m++;
            }
        } catch {}
        return [q, n, x, m];
    });
    row("links-back", ["ok", "2/0"], () => {
        const r = K.createRegistry({ maxNodes: 8, maxLinks: 4 }), a = r.signal(0), b = r.signal(0);
        return [
            tr(() => {
                for (let i = 0; i < 50; i++) {
                    const c = r.computed(() => a() + b());
                    const e = r.effect(() => { c(); });
                    if (i & 1) {
                        r.dispose(c);
                        e();
                    } else {
                        e();
                        r.dispose(c);
                    }
                }
            }),
            live(r)
        ];
    });
    row("sublist-tail", [2, 2], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let n = 0, m = 0;
        r.effect(() => {
            s();
            n++;
        });
        const b = r.effect(() => { s(); });
        b();
        r.effect(() => {
            s();
            m++;
        });
        s.set(1);
        return [n, m];
    });
    row("deplist-mid", [3, 2, "4/3"], () => {
        const r = K.createRegistry(), a = r.signal(0), b = r.signal(0), c = r.signal(0), d = r.signal(0);
        let n = 0;
        r.effect(() => {
            a();
            b();
            c();
            d();
            n++;
        });
        r.dispose(b);
        r.forEachSource;
        a.set(1);
        const n1 = n;
        d.set(1);
        return [n, n1, live(r)];
    });
    row("tail-dep-source-dies", [2, "3/2", 3, "ok", "2/0"], () => {
        const r = K.createRegistry(), a = r.signal(0), b = r.signal(0), c = r.signal(0), l = [];
        let f = false, n = 0;
        const e = r.effect(() => {
            n++;
            a();
            if (f) c();
            else b();
        });
        r.dispose(b);
        f = true;
        a.set(1);
        const x = n, y = live(r);
        c.set(1);
        const z = n;
        const q = tr(() => r.snapshot());
        e();
        return [x, y, z, q, live(r)];
    });
    row("mid-sibling", ["bca", "0/0"], () => {
        const r = K.createRegistry(), l = [], h = [];
        const p = r.effect(() => {
            for (const k of ["a", "b", "c"])
                h.push(
                    r.effect(() => { r.onCleanup(() => { l.push(k); }); })
                );
        });
        h[1]();
        p();
        return [l.join(""), live(r)];
    });
    row("mid-waiting", ["dbca", "0/0"], () => {
        const r = K.createRegistry(), l = [], h = [];
        const p = r.effect(() => {
            for (const k of ["a", "b", "c", "d"])
                h.push(
                    r.effect(() => {
                        r.onCleanup(() => {
                            l.push(k);
                            if (k === "d") h[1]();
                        });
                    })
                );
        });
        p();
        return [l.join(""), live(r)];
    });
    row("restore-in-cleanup", ["ok", "5/4", "ok", "ic oc", "3/2", "ok", "ok"], () => {
        const r = K.createRegistry(), a = r.signal(1), l = [];
        let R = r, A = a;
        const inner = () => {
                A();
                R.onCleanup(() => l.push("ic"));
            },
            outer = () => {
                A();
                R.effect(inner);
                R.onCleanup(() => l.push("oc"));
            };
        const e = r.effect(outer), c = r.computed(() => A() * 2), c2 = r.effect(() => { c(); });
        let kid;
        r.forEachOwned(e, (d) => { kid = d.id; });
        const snap = r.snapshot(), hs = {}, ids = [a, e, c, c2].map((h) => r.nodeId(h));
        let q;
        const x = r.effect(() => {
            r.onCleanup(() => {
                q = tr(() => {
                    R = r.restore(snap, {
                        fnsById: {
                            [ids[1]]: outer,
                            [kid]: inner,
                            [ids[2]]: () => A() * 2,
                            [ids[3]]: () => { hs[ids[2]](); }
                        },
                        handles: hs
                    });
                });
            });
        });
        x();
        A = hs[ids[0]];
        const b = live(R);
        A.set(2);
        l.length = 0;
        const d = tr(() => hs[ids[1]]());
        return [q, b, d, l.join(" "), live(R), tr(() => R.snapshot()), tr(() => R.reset())];
    });
});

describe("R-8: reset() inside a cleanup; the order of reset()", () => {
    row("nested-reset-passes", ["ok", "0/0"], () => {
        const r = K.createRegistry({ maxFlushPasses: 1 }), s = r.signal(0);
        let q;
        r.effect(() => { r.onCleanup(() => { r.dispose(r.signal(1)); }); });
        const c = r.computed(() => {
            if (s() === 0)
                r.effect(() => { r.onCleanup(() => { q = tr(() => r.reset()); }); });
            return 1;
        });
        c();
        s.set(1);
        c();
        return [q, live(r)];
    });
    for (const lvl of [1, 2])
        row("reset-live-" + lvl, ["old cleanup, world=null", `reset: undefined false live ${lvl}`, "new", 0, 0], () => {
            const r = K.createRegistry(), s = r.signal(0), l = [];
            let w, runs = 0, world = null;
            const kids = () => {
                w = r.computed(() => {
                    runs++;
                    return "old";
                });
                r.effect(() => {
                    r.onCleanup(() => {
                        l.push("old cleanup, world=" + world);
                        world = null;
                    });
                });
                r.effect(() => {
                    r.onCleanup(() => {
                        r.reset();
                        l.push(`reset: ${w()} ${r.nodeId(w) !== undefined} live ${r.stats().activeNodes}`);
                        world = "new";
                    });
                });
            };
            const c = r.computed(() => {
                if (s() === 0) {
                    if (lvl === 1) kids();
                    else r.effect(kids);
                }
                return 1;
            });
            c();
            s.set(1);
            c();
            return [...l, world, runs, r.stats().activeNodes];
        });
    row("reset-dying-own-cleanup-later", ["kid,reset:1,own", "0/0"], () => {
        const r = K.createRegistry(), s = r.signal(0), l = [];
        const c = r.computed(() => {
            if (s() === 0)
                r.effect(() => {
                    r.effect(() => {
                        r.onCleanup(() => {
                            l.push("kid");
                            r.reset();
                            l.push("reset:" + (r.stats().activeNodes - 1));
                        });
                    });
                    r.onCleanup(() => { l.push("own"); });
                });
            return 1;
        });
        c();
        s.set(1);
        c();
        return [l.join(), live(r)];
    });
    row("reset-order-recycled", ["k2 k1 P", "0/0"], () => {
        const r = K.createRegistry(), l = [];
        const a = r.signal(0), b = r.signal(0), c = r.signal(0);
        r.dispose(b);
        r.dispose(c);
        r.dispose(a);
        r.effect(() => {
            for (const k of ["k1", "k2"])
                r.effect(() => { r.onCleanup(() => { l.push(k); }); });
            r.onCleanup(() => { l.push("P"); });
        });
        r.reset();
        return [l.join(" "), live(r)];
    });
    row("reset-order-recycled-2", ["k2 k1 P", "0/0"], () => {
        const r = K.createRegistry(), l = [];
        const a = r.signal(0), b = r.signal(0), c = r.signal(0);
        r.dispose(b);
        r.dispose(a);
        r.dispose(c);
        r.effect(() => {
            for (const k of ["k1", "k2"])
                r.effect(() => { r.onCleanup(() => { l.push(k); }); });
            r.onCleanup(() => { l.push("P"); });
        });
        r.reset();
        return [l.join(" "), live(r)];
    });
    row("reset-order-ops", ["2:1 2:3 k2 2:2 k1 p", "0/0"], () => {
        const r = K.createRegistry(), l = [];
        r.effect(() => {
            for (const k of ["k1", "k2"])
                r.effect(() => { r.onCleanup(() => { l.push(k); }); });
            r.onCleanup(() => { l.push("p"); });
        });
        r.onGraphMutation((op, a) => { if (op === 2) l.push("2:" + a); });
        r.reset();
        return [l.join(" "), live(r)];
    });
});

describe("destroy() inside a cleanup: the walk stops, the rebuilt registry is whole", () => {
    row("destroy-in-cascade", ["ok", "0/0", 0], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let q, ops = 0;
        const c = r.computed(() => {
            if (s() === 0)
                r.effect(() => {
                    r.effect(() => {
                        r.onCleanup(() => {
                            q = tr(() => r.destroy());
                            r.onGraphMutation(() => { ops++; });
                        });
                    });
                });
            return 1;
        });
        c();
        s.set(1);
        tr(c);
        return [q, live(r), ops];
    });
    const slots = (r, cap) => {
        const seen = new Set();
        let n = 0;
        try {
            for (;;) {
                const q = PTR(r.signal(0));
                if (seen.has(q)) return "DOUBLE";
                seen.add(q);
                n++;
                if (n > cap) return "MORE";
            }
        } catch {}
        return n;
    };
    for (const where of ["cleanup", "grandchild", "array", "disconnect", "late", "nested-walk", "peek", "own-of-computed"])
        row("destroy-noop-" + where, ["ok", "0/0", 0, "none"], () => {
            const r = K.createRegistry(), s = r.signal(0), d = r.signal(0), w = r.signal(0);
            let q = "no", o;
            const ops = [];
            const boom = () => {
                q = tr(() => r.destroy());
                r.onGraphMutation((op, a, b) => { ops.push(op + ":" + a + ":" + b); });
            };
            const i = r.computed(() => {
                const v = w();
                if (v === 0)
                    r.effect(() => { r.onCleanup(boom); });
                return v;
            });
            if (where === "nested-walk") i();
            const c = r.computed(() => {
                o = r.getOwner();
                const v = s();
                if (v === 0) {
                    if (where === "cleanup" || where === "peek")
                        r.effect(() => { r.onCleanup(boom); });
                    if (where === "grandchild")
                        r.effect(() => {
                            r.effect(() => { r.effect(() => { r.onCleanup(boom); }); });
                            r.effect(() => {});
                        });
                    if (where === "array")
                        r.effect(() => {
                            r.onCleanup(() => {});
                            r.onCleanup(boom);
                            r.onCleanup(() => {});
                        });
                    if (where === "disconnect")
                        r.effect(() => {
                            d();
                            s();
                        });
                    if (where === "late")
                        r.effect(() => {
                            r.onCleanup(() => {
                                r.runWithOwner(o, () =>
                                    r.effect(() => { r.onCleanup(boom); })
                                );
                            });
                        });
                    if (where === "nested-walk")
                        r.effect(() => {
                            r.onCleanup(() => {
                                w.set(1);
                                tr(i);
                            });
                        });
                    if (where === "own-of-computed") r.onCleanup(boom);
                }
                return v;
            });
            if (where === "disconnect") r.observeObservers(d, { onDisconnect: boom });
            c();
            s.set(1);
            tr(where === "peek" ? () => c.peek() : c);
            return [q, live(r), r.stats().totalDisposals, ops.join(" ") || "none"];
        });
    for (const [where, ops0, l0] of [
        ["child", "2:7 2:9 4:6 4:6 2:6", "E1 k1 kc E2 k2 tc kc"],
        ["grandchild", "2:9 2:11 4:8 4:8 2:8", "E1 k1 kc E2 k2 tc kc"],
        ["array", "2:7 2:9 4:6 4:6 2:6", "E1 k1 kc E2 k2 tc after kc"],
        ["disconnect", "2:7 2:9 4:6 4:6 2:6", "E1 k1 kc E2 k2 tc kc"],
        ["after-nested-cascade", "2:9 2:11 4:8 4:8 2:8", "E1 k1 kc E2 k2 tc kc"],
        ["late-child", "2:8 2:10 4:7 4:7 2:7", "E1 k1 kc E2 k2 tc kc"]
    ])
        row("destroy-rebuild-" + where, ["ok", "ok", "3/2", "ok", "ok", "0/0", l0, ops0, 32], () => {
            const r = K.createRegistry({ maxNodes: 32, maxLinks: 64 });
            const s = r.signal(0), d = r.signal(0), z = r.signal(0);
            const ops = [], l = [];
            let q = "no", E, o, armed = true;
            const boom = () => {
                if (!armed) return;
                armed = false;
                q = tr(() => r.destroy());
                r.onGraphMutation((op, a) => { ops.push(op + ":" + a); });
                const a = r.signal(1);
                E = r.effect(() => {
                    l.push("E" + a());
                    r.effect(() => {
                        l.push("k" + a());
                        r.onCleanup(() => l.push("kc"));
                    });
                });
                a.set(2);
                const t = r.effect(() => {
                    a();
                    r.effect(() => { r.onCleanup(() => l.push("tc")); });
                });
                t();
            };
            const c = r.computed(() => {
                o = r.getOwner();
                const v = s();
                if (v === 0) {
                    if (where === "child")
                        r.effect(() => { r.onCleanup(boom); });
                    if (where === "grandchild") {
                        r.effect(() => {});
                        r.effect(() => {
                            r.effect(() => {
                                d();
                                r.onCleanup(boom);
                            });
                            r.onCleanup(() => l.push("never?"));
                        });
                    }
                    if (where === "array")
                        r.effect(() => {
                            r.onCleanup(boom);
                            r.onCleanup(() => l.push("after"));
                        });
                    if (where === "disconnect")
                        r.effect(() => {
                            d();
                            z();
                        });
                    if (where === "late-child")
                        r.effect(() => {
                            r.onCleanup(() => {
                                r.runWithOwner(o, () =>
                                    r.effect(() => { r.onCleanup(boom); })
                                );
                            });
                        });
                    if (where === "after-nested-cascade") {
                        const i = r.computed(() => {
                            const w = z();
                            if (w === 0)
                                r.effect(() => { r.onCleanup(boom); });
                            return w;
                        });
                        i();
                        r.effect(() => {
                            r.onCleanup(() => {
                                z.set(1);
                                tr(i);
                            });
                        });
                    }
                }
                return v;
            });
            if (where === "disconnect") r.observeObservers(d, { onDisconnect: boom });
            c();
            s.set(1);
            const rd = tr(c);
            const st = live(r);
            const sn = tr(() => r.snapshot());
            ops.length = 0;
            const un = tr(() => r.reset());
            return [q, rd, st, sn, un, live(r), l.join(" "), ops.join(" "), slots(r, 32)];
        });
    row("destroy-then-throw", ["ok", "ok", "0/0", "ok", "1/0", "ok", "0/0"], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let q;
        const c = r.computed(() => {
            if (s() === 0)
                r.effect(() => {
                    r.onCleanup(() => {
                        q = tr(() => r.destroy());
                        throw new Error("x");
                    });
                });
            return 1;
        });
        c();
        s.set(1);
        const a = tr(c), b = live(r), d = tr(() => r.reset());
        r.signal(0);
        return [a, q, b, d, live(r), tr(() => r.reset()), live(r)];
    });
});

describe("stack overflow: in a user callback, and planted at one call of the walk (The design 6)", () => {
    row("overflow-combined-not-cached", ["ok=1", "ok=1"], () => {
        const r = K.createRegistry(), s = r.signal(0);
        const inf = () => inf() + 1;
        let on = true;
        const c = r.computed(() => {
            const v = s();
            for (let i = 0; i < 2; i++)
                r.effect(() => { r.onCleanup(() => { if (on) inf(); }); });
            return v;
        });
        c();
        s.set(1);
        tr(c);
        on = false;
        return [tr(c), tr(c)];
    });
    row("overflow-cause", [true, true], () => {
        const r = K.createRegistry();
        const inf = () => inf() + 1;
        const e = r.effect(() => {
            for (let i = 0; i < 2; i++)
                r.effect(() => {
                    r.onCleanup(() => {
                        if (i) inf();
                        else throw new Error("u");
                    });
                });
        });
        let x;
        try { e(); } catch (y) { x = y; }
        return [x instanceof AggregateError, x.cause instanceof RangeError];
    });
    row("user-aggregate-is-cached", [1], () => {
        const r = K.createRegistry(), s = r.signal(0);
        let n = 0;
        const c = r.computed(() => {
            s();
            n++;
            throw new AggregateError([new RangeError("x")], "mine");
        });
        tr(c);
        tr(c);
        return [n];
    });
    const parked = (r, l, n = "A") => {
        const e = r.effect(() => {
            r.effect(() => { r.onCleanup(() => { l.push(n + "k"); }); });
            r.onCleanup(() => { l.push(n + "o"); });
        });
        const q = plant("runDyingCleanup", 0, () => tr(() => r.dispose(e)));
        return { e, q: q.join() };
    };
    row("of-resume-next-dispose", [OVERFLOW + ",1", "", "2/0", UNSETTLED, "ok", "Ak,Ao", "0/0", "ok"], () => {
        const r = KP.createRegistry(), l = [], p = parked(r, l);
        const a = l.join(), b = live(r), c = tr(() => r.snapshot());
        return [p.q, a, b, c, tr(() => r.dispose(r.signal(0))), l.join(), live(r), tr(() => r.snapshot())];
    });
    row("of-resume-same-handle", ["ok", "Ak,Ao", "0/0", 8], () => {
        const r = KP.createRegistry({ maxNodes: 8, maxLinks: 8 }), l = [], p = parked(r, l);
        const q = tr(() => r.dispose(p.e));
        const a = l.join(), b = live(r);
        const seen = new Set();
        try { for (;;) seen.add(PTR(r.signal(0))); } catch {}
        return [q, a, b, seen.size];
    });
    row("of-resume-reset", ["ok", "Ak,Ao", "0/0", "ok"], () => {
        const r = KP.createRegistry(), l = [];
        parked(r, l);
        return [tr(() => r.reset()), l.join(), live(r), tr(() => r.snapshot())];
    });
    row("of-resume-order", ["B,C,B2,Ak,Ao", "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        parked(r, l);
        const c = r.effect(() => {
                r.onCleanup(() => { l.push("C"); });
            }),
            b = r.effect(() => {
                r.onCleanup(() => {
                    l.push("B");
                    c();
                    l.push("B2");
                });
            });
        b();
        return [l.join(), live(r)];
    });
    row("of-snapshot-refuses", [OVERFLOW + ",1", "THROW flush/batch/track in progress", "ok", "ok"], () => {
        const r = KP.createRegistry();
        const e = r.effect(() => { r.onCleanup(() => {}); });
        const q = plant("runDyingCleanup", 0, () => tr(() => e())).join();
        const m = (() => {
            try {
                r.snapshot();
                return "ok";
            } catch (x) { return "THROW " + /\((.*)\)/.exec(x.message)[1]; }
        })();
        return [q, m, tr(() => r.reset()), tr(() => r.snapshot())];
    });
    row("of-two-parked", ["3/0", "Ak,Ao,Bk,Bo", "0/0", "ok"], () => {
        const r = KP.createRegistry(), l = [];
        const mk = (n) =>
            r.effect(() => {
                r.onCleanup(() => { l.push(n + "o"); });
                if (n === "A")
                    r.effect(() => { r.onCleanup(() => { l.push("Ak"); }); });
                else
                    r.onCleanup(() => { l.push("Bk"); });
            });
        const a = mk("A"), b = mk("B");
        plant(
            "runDyingCleanup",
            0,
            () => {
                tr(() => a());
                tr(() => b());
            },
            true
        );
        const x = live(r);
        tr(() => r.reset());
        return [x, l.sort().join(), live(r), tr(() => r.snapshot())];
    });
    row("of-destroy", ["ok", "0/0", "ok", "ok", "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        parked(r, l);
        const a = tr(() => r.destroy()), b = live(r);
        r.effect(() => {});
        const c = tr(() => r.snapshot());
        return [a, b, c, tr(() => r.reset()), live(r)];
    });
    row("of-resume-overflows-at-entry", [OVERFLOW + ",1", "2/0", "ok", "Ak,Ao", "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        parked(r, l);
        const x = r.signal(0);
        const q = plant("teardown", 1, () => tr(() => r.dispose(x))).join();
        const b = live(r);
        return [q, b, tr(() => r.dispose(r.signal(0))), l.join(), live(r)];
    });
    row(
        "of-always",
        ["THROW AGG[Maximum call stack size exceeded,Maximum call stack size exceeded,Maximum call stack size exceeded]+cause", "3/0", "ok", "0/0"],
        () => {
            const r = KP.createRegistry(), k = r.signal(0);
            r.observeObservers(k, {});
            const e = r.effect(() => {});
            plant("dropLifecycleHooks", 0, () => tr(() => e()), true);
            const q = plant("dropLifecycleHooks", 0, () => tr(() => r.dispose(r.signal(0))), true)[0];
            const b = live(r);
            return [q, b, tr(() => r.reset()), live(r)];
        }
    );
    row("of-reset-entry", [OVERFLOW + ",1", "0/0"], () => {
        const r = KP.createRegistry();
        for (let i = 0; i < 3; i++) r.effect(() => {});
        return [plant("teardown", 0, () => tr(() => r.reset())).join(), live(r)];
    });
    row("of-child-entry", [OVERFLOW + ",1", "ok", "0/0", "k,o"], () => {
        const r = KP.createRegistry(), l = [];
        const e = r.effect(() => {
            r.effect(() => { r.onCleanup(() => { l.push("k"); }); });
            r.onCleanup(() => { l.push("o"); });
        });
        return [plant("enterDeath", 1, () => tr(() => e())).join(), tr(() => r.dispose(r.signal(0))), live(r), l.join()];
    });
    row("of-dying-observer", ["false", "2/0", "ok"], () => {
        const r = KP.createRegistry(), b = r.signal(0), g = r.signal(0);
        let o;
        r.effect(() => {
            o = r.getOwner();
            r.onCleanup(() => {});
            r.effect(() => { plant("runDyingCleanup", 0, () => tr(() => r.dispose(o))); });
            b();
        });
        const h = String(r.hasObservers(b));
        const q = tr(() => r.dispose(r.signal(0)));
        return [h, live(r), q];
    });
    // firstRunErrors builds this list, not the disposal: it carries the overflow as `cause` too (NB-1; up to 4f6a61f2 without)
    row("of-pre-run", ["THROW AGG[Maximum call stack size exceeded,body]+cause", 1], () => {
        const r = KP.createRegistry();
        let f, n = 0;
        const e = r.effect(
            () => {
                n++;
                throw new Error("body");
            },
            { scheduler: (x) => { f = x; } }
        );
        r.runWithOwner(e, () => r.effect(() => {}));
        return [plant("cascadeOwned", 0, () => tr(() => f()))[0], n];
    });
    row("of-sub-links", [1, "ok", "5/3", 1, "ok", "0/0"], () => {
        const r = KP.createRegistry(), x = r.signal(0), k = r.signal(0), o = r.signal(0);
        let go = false;
        r.effect(() => {
            k();
            x();
        });
        r.effect(() => {
            x();
            o();
            if (go) {
                go = false;
                tr(() => r.dispose(x));
            }
        });
        r.effect(() => {
            k();
            x();
        });
        go = true;
        const hit = plant("repairCursor", 0, () => tr(() => o.set(1)))[1];
        k.set(1);
        o.set(2);
        const y = r.signal(0);
        let n = 0;
        const e4 = r.effect(() => {
            y();
            n++;
        });
        r.dispose(r.signal(0));
        n = 0;
        const q = tr(() => y.set(1));
        e4();
        r.dispose(y);
        return [hit, q, live(r), n, tr(() => r.snapshot()), (r.reset(), live(r))];
    });
    // the cut comes before the link leaves the source: when its observer runs again after the slot was reused, the new resident keeps its subscriber
    row("of-sub-link-stays-whole", [1, "ok", 1, "ok", "4/2"], () => {
        const r = KP.createRegistry(), x = r.signal(0), o = r.signal(0);
        let go = false;
        r.effect(() => {
            x();
            o();
            if (go) {
                go = false;
                tr(() => r.dispose(x));
            }
        });
        go = true;
        const hit = plant("repairCursor", 0, () => tr(() => o.set(1)))[1];
        const z = tr(() => r.dispose(r.signal(0)));
        const y = r.signal(0);
        let n = 0;
        r.effect(() => {
            y();
            n++;
        });
        o.set(2);
        n = 0;
        const q = tr(() => y.set(1));
        return [hit, z, n, q, live(r)];
    });
    row("of-entry-keeps-errors", ["THROW AGG[a,Maximum call stack size exceeded]+cause,1", 1, "ok", "1,0", 2], () => {
        const r = KP.createRegistry(), s = r.signal(0), l = [];
        let n = 0;
        r.effect(() => {
            s();
            if (n++ === 0)
                for (let i = 0; i < 3; i++)
                    r.effect(() => {
                        r.onCleanup(() => {
                            if (i === 2) throw new Error("a");
                            l.push(i);
                        });
                    });
        });
        const q = plant("teardown", 1, () => tr(() => s.set(1))).join(), k = n;
        return [q, k, tr(() => s.set(2)), l.join(), n];
    });
    row("of-resume-keeps-errors", ["THROW AGG[own,Maximum call stack size exceeded]+cause,1", "ok", "Ak,Ao", "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        parked(r, l);
        const e = r.effect(() => { r.onCleanup(() => { throw new Error("own"); }); });
        return [plant("teardown", 1, () => tr(() => e())).join(), tr(() => r.reset()), l.join(), live(r)];
    });
    row("of-entry-stops", ["", 2, "1,0", "0/0"], () => {
        const r = KP.createRegistry(), s = r.signal(0), l = [];
        let n = 0;
        const e = r.effect(() => {
            s();
            if (n++ === 0)
                for (let i = 0; i < 3; i++)
                    r.effect(() => { r.onCleanup(() => { if (i < 2) l.push(i); }); });
        });
        plant("teardown", 1, () => tr(() => s.set(1)));
        const a = l.join(), b = r.stats().effects - 1;
        s.set(2);
        const c = l.join();
        e();
        r.dispose(s);
        return [a, b, c, live(r)];
    });
    row("of-entry-persists", [OVERFLOW + ",1", "ok", "0/0"], () => {
        const r = KP.createRegistry(), s = r.signal(0);
        let n = 0;
        const e = r.effect(() => {
            s();
            // rungc-163: an own cleanup keeps the child off the leaf path (tryLeafDispose), so the cascade still enters teardown
            if (n++ === 0) r.effect(() => { r.onCleanup(() => {}); });
        });
        const q = plant("teardown", 0, () => tr(() => s.set(1)), true).join();
        const b = tr(() => s.set(2));
        e();
        r.dispose(s);
        return [q, b, live(r)];
    });
    row("of-finish-entry-dispose", ["THROW AGG[own,Maximum call stack size exceeded]+cause,1", "ok", "Ak,Ao", "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        parked(r, l);
        const e = r.effect(() => { r.onCleanup(() => { throw new Error("own"); }); });
        return [plant("finishDying", 0, () => tr(() => e())).join(), tr(() => r.dispose(r.signal(0))), l.join(), live(r)];
    });
    // reset() builds its own list, without `cause`
    row("of-finish-entry-reset", ["THROW AGG[Maximum call stack size exceeded,own],1", "Ak,Ao", "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        parked(r, l);
        r.effect(() => { r.onCleanup(() => { throw new Error("own"); }); });
        return [plant("finishDying", 0, () => tr(() => r.reset())).join(), l.join(), live(r)];
    });
    const park2 = (r, l) => {
        for (const n of ["B", "A"]) {
            const e = r.effect(() => {
                r.onCleanup(() => {
                    l.push(n);
                    if (n === "A") throw new Error("A");
                });
            });
            plant("runDyingCleanup", 0, () => tr(() => e()), true);
        }
    };
    row("of-finish-second", ["THROW AGG[A,Maximum call stack size exceeded]+cause,1", "A", "2/0", "ok", "A,B", "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        park2(r, l);
        const x = r.signal(0), y = r.signal(0);
        const q = plant("teardown", 2, () => tr(() => r.dispose(x))).join(), a = l.join(), b = live(r);
        return [q, a, b, tr(() => r.dispose(y)), l.join(), live(r)];
    });
    row("of-finish-first", [OVERFLOW + ",1", "", "3/0", "THROW A", "A,B", "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        park2(r, l);
        const x = r.signal(0), y = r.signal(0);
        const q = plant("teardown", 1, () => tr(() => r.dispose(x))).join(), a = l.join(), b = live(r);
        return [q, a, b, tr(() => r.dispose(y)), l.join(), live(r)];
    });
    // as above: the list of reset(), without `cause`
    row("of-nested-reset-persists", ["THROW AGG[" + Array(3).fill("Maximum call stack size exceeded").join() + "]", "kid,wait", "0/0"], () => {
        const r = KP.createRegistry({ maxFlushPasses: 3 }), s = r.signal(0), l = [];
        let q;
        const c = r.computed(() => {
            if (s() === 0)
                r.effect(() => {
                    r.effect(() => { r.onCleanup(() => { l.push("wait"); }); });
                    r.effect(() => {
                        r.onCleanup(() => {
                            l.push("kid");
                            q = plant("enterDeath", 0, () => tr(() => r.reset()), true)[0];
                        });
                    });
                });
            return 1;
        });
        c();
        s.set(1);
        tr(c);
        r.reset();
        return [q, l.join(), live(r)];
    });
    row("of-after-destroy", ["ok,1", "0/0", "ok", "ok", "1/0", "ok", "0/0"], () => {
        const r = KP.createRegistry(), s = r.signal(0);
        const c = r.computed(() => {
            if (s() === 0)
                r.effect(() => {
                    r.onCleanup(() => {
                        r.destroy();
                        arm("walkLoop", 0);
                    });
                });
            return 1;
        });
        c();
        s.set(1);
        tr(c);
        const h = disarm();
        const a = live(r), b = tr(() => r.snapshot()), d = tr(() => r.reset());
        r.signal(0);
        return ["ok," + h, a, b, d, live(r), tr(() => r.reset()), live(r)];
    });
    row("of-cascade-owner-cut", [OVERFLOW + ",1", "k3", "k3,k2,k1", "1/0"], () => {
        const r = KP.createRegistry(), s = r.signal(0), l = [];
        let q;
        const c = r.computed(() => {
            if (s() === 0)
                for (const k of ["k1", "k2", "k3"])
                    r.effect(() => {
                        r.onCleanup(() => {
                            l.push(k);
                            if (k === "k3") q = plant("runDyingCleanup", 0, () => tr(() => r.dispose(c)));
                        });
                    });
            return 1;
        });
        c();
        s.set(1);
        tr(c);
        const a = l.join();
        tr(() => r.dispose(r.signal(0)));
        return [q.join(), a, l.join(), live(r)];
    });
    row("of-prerun-owner-cut", [OVERFLOW + ",1", "kid", "kid,own", 0, "0/0"], () => {
        const r = KP.createRegistry(), l = [];
        let f, n = 0, q;
        const e = r.effect(
            () => { n++; },
            { scheduler: (x) => { f = x; } }
        );
        r.runWithOwner(e, () => {
            r.onCleanup(() => { l.push("own"); });
            r.effect(() => {
                r.onCleanup(() => {
                    l.push("kid");
                    q = plant("runDyingCleanup", 0, () => tr(() => e()));
                });
            });
        });
        tr(() => f());
        const a = l.join();
        tr(() => r.dispose(r.signal(0)));
        return [q.join(), a, l.join(), n, live(r)];
    });
});

describe("static", () => {
    row("static-no-loop-with-counters", ["disposeNode,cascadeOwned,resetRounds", ""], () => {
        const t = TEXT.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""), holders = [], bad = [];
        for (const part of t
            .split(/\btdOpen\+\+/)
            .slice(0, -1)
            .map((x, i, all) => all.slice(0, i + 1).join("tdOpen++"))) {
            const at = [...part.matchAll(/\bfunction (\w+)\([^)]*\) \{/g)].pop();
            let end = at.index + at[0].length, depth = 1;
            while (depth !== 0) {
                const c = t[end++];
                if (c === "{") depth++;
                else if (c === "}") depth--;
            }
            holders.push(at[1]);
            if (/\b(for|while|do)\b/.test(t.slice(at.index, end))) bad.push(at[1]);
        }
        return [holders.join(), bad.join()];
    });
});

// Every planted site, every pass, every way into a disposal: one overflow anywhere in the walk leaves a tree that a later dispose() / reset() finishes,
// with every cleanup run exactly once (the plants hit engine code, never the entry of a user cleanup, so none may be lost).
describe("overflow injection: one planted overflow at each pass of each site", () => {
    // rungc-163: build() installs onGraphMutation, so the leaf sites are never reached here, nor is disposeStale (ROW_SITES); their rows are below
    for (const site of PLANT_SITES.filter((s) => !ROW_SITES.includes(s)))
        it(site + ": every cell ends clean", () => {
            let cells = 0;
            const bad = [];
            for (const mode of MODES)
                for (let k = 0; k < 400; k++) {
                    const w = build(KP, mode);
                    if (site === "finishDying") {
                        // only reached when an earlier disposal was cut: park one node first
                        const e = w.r.effect(() => { w.r.onCleanup(() => {}); });
                        plant("runDyingCleanup", 0, () => tr(() => e()));
                    }
                    const [res, hits] = plant(site, k, () => tr(w.op));
                    const v = verdict(w, mode);
                    if (v.bad.length !== 0 || v.skipped.length !== 0)
                        bad.push(
                            mode + " pass " + k + " (" + res + "): " + [...v.bad, ...v.skipped.map((c) => "cleanup " + c + " skipped")].join(", ")
                        );
                    if (hits === 0) break; // past the last pass of this mode
                    cells++;
                    assert.equal(hits, 1);
                }
            assert.deepEqual(bad, []);
            assert.ok(cells > 0, "the site was never reached");
        });
});

// rungc-163: the overflow sites of the leaf paths, with no mutation hook (build() above installs one, so the leaf bodies never run there).
// S1 / S2: a planted RangeError in tryLeafDispose right after its shape test (kit ROW_SITES leafTop: the call from disposeGuarded, tdWalks 0;
// leafChild: the call from cascadeLoop, inside the walk). S4 disposeStale's entry (L6b). S3 rung A's disposeNode call (the same site
// name as 1.6.2's bracket call, so it is pinned by state, not by name): the plant at enterDeath, the first call of that disposal.
// Teeth: S2 fails on the prototype .handoff/speed-163/rung/stage/9eCC (the leaf body called outside cascadeLoop's try: the RangeError
// escapes raw and c1 is lost); S3 fails with rung A's `disposeDepth--` dropped (snapshot refuses: "dispose in progress").
describe("rungc-163 leaf paths: a planted overflow at S1 / S2 / S3 / S4", () => {
    row("of-leafTop (S1, tryLeafDispose from disposeGuarded): RangeError before any write; the node stays live, attached and reactive; a later dispose finishes",
        [OVERFLOW, 1, "3/2", "3/2", "ok", 2, "ok", "2/0", 2], () => {
            const r = KP.createRegistry(), a = r.signal(0), b = r.signal(0);
            let runs = 0;
            const e = r.effect(() => { runs++; a(); b(); });
            const before = live(r);
            const [q, hits] = plant("leafTop", 0, () => tr(() => r.dispose(e)));
            const mid = live(r), snap = tr(() => { r.snapshot(); });
            a.set(1);
            const after = runs;
            const q2 = tr(() => r.dispose(e));
            a.set(2);
            return [q, hits, before, mid, snap, after, q2, live(r), runs];
        });
    row("of-leafChild (S2, tryLeafDispose from cascadeLoop): the RangeError joins the cascade's errors after c1, in throw order; the leaf child stays live and attached",
        ["THROW AGG[c1,Maximum call stack size exceeded]+cause", 1, "k0,c0", "4/2", "ok", "k0,c0,k0", "ok", "k0,c0,k0", "2/0"], () => {
            const r = KP.createRegistry(), q = r.signal(0), s = r.signal(0), l = [];
            const P = r.effect(() => {
                const v = q();
                r.effect(() => { s(); l.push("k" + v); });   // a leaf child (1 dep, no cleanup): disposed second (the cascade takes the newest first)
                r.effect(() => { r.onCleanup(() => { throw new Error("c1"); }); l.push("c" + v); });   // teardown path, throws c1 first
            });
            const [res, hits] = plant("leafChild", 0, () => tr(() => q.set(1)));
            const a = l.join(), m = live(r), snap = tr(() => { r.snapshot(); });
            s.set(1);   // the leaf child survived the overflow: it reacts once
            const b = l.join();
            const d = tr(() => r.dispose(P));
            s.set(2);
            return [res, hits, a, m, snap, b, d, l.join(), live(r)];
        });
    row("of-disposeStale (S4): RangeError at disposeStale's entry before any write; the node stays stranded dying; a later dispose finishes it",
        [[OVERFLOW, 1, 0, "2/1"], [OVERFLOW, 1, 0, "2/1", UNSETTLED], ["ok", 1, "1/0", "ok"]], () => {
            const r = KP.createRegistry(), a = r.signal(0);
            let cl = 0;
            const E = r.effect(() => { a(); r.onCleanup(() => { cl++; }); });
            const [q1, h1] = plant("runDyingCleanup", 0, () => tr(() => r.dispose(E)));   // E stranded dying: dyingHead !== null, E's gen moved
            const s1 = [q1, h1, cl, live(r)];
            const [q2, h2] = plant("disposeStale", 0, () => tr(() => r.dispose(E)));   // the stale handle: dispose -> disposeStale
            const s2 = [q2, h2, cl, live(r), tr(() => { r.snapshot(); })];
            const q3 = tr(() => r.dispose(E));   // no plant: disposeStale resumes the cut teardown
            return [s1, s2, [q3, cl, live(r), tr(() => { r.snapshot(); })]];
        });
    row("of-rungA (S3): disposeDepth restored after the throw (snapshot works), the signal live and attached; a later dispose finishes",
        [OVERFLOW, 1, "3/2", "3/2", "ok", 3, "ok", "2/1", 4], () => {
            const r = KP.createRegistry(), a = r.signal(0), c = r.signal(0);
            let runs = 0;
            r.effect(() => { runs++; a(); c(); });   // a subscribed signal, no hook, no queue, no pin -> disposeGuarded's rung A
            const before = live(r);
            const [q, hits] = plant("enterDeath", 0, () => tr(() => r.dispose(a)));
            const mid = live(r), snap = tr(() => { r.snapshot(); });
            a.set(1);
            c.set(1);
            const after = runs;
            const q2 = tr(() => r.dispose(a));
            c.set(2);
            return [q, hits, before, mid, snap, after, q2, live(r), runs];
        });
});

// Real overflows, in child processes: the compiler flags move the frame sizes. No depth, site or cell count is pinned (they are host-bound);
// the verdict per cell is: graph whole, nothing of the tree reacts, reset() works. 1.6.1 leaves broken cells in every mode but reset.
function child(flags, mode) {
    return new Promise((done) => {
        const c = spawn(
            process.execPath,
            [...flags, "--max-old-space-size=512", fileURLToPath(new URL("./fixtures/dispose/overflow.mjs", import.meta.url)), ENGINE_PATH, mode],
            {
                stdio: ["ignore", "pipe", "pipe"],
                timeout: 120000,
                killSignal: "SIGKILL",
                env: { ...process.env, NODE_OPTIONS: "", NODE_V8_COVERAGE: undefined }
            }
        );
        let out = "", err = "";
        c.stdout.on("data", (d) => { out += d; });
        c.stderr.on("data", (d) => { err += d; });
        c.on("error", (e) => done({ failed: String(e) }));
        c.on("close", (code, signal) => done(code === 0 ? JSON.parse(out) : { failed: "child " + code + "/" + signal + " " + err.slice(-300) }));
    });
}
describe("overflow sweep: real overflows at 24 stack depths x 16 stack phases per mode", () => {
    for (const flags of [["--jitless"], ["--no-opt", "--no-maglev"]])
        for (const mode of MODES)
            it(mode + " " + flags.join(" ") + ": every cell ends clean", async (t) => {
                const o = await child(flags, mode);
                t.diagnostic(JSON.stringify(o));
                assert.equal(o.failed, undefined);
                assert.deepEqual(o.bad, []);
                assert.deepEqual([o.badCells, o.other, o.cells, o.fit + o.overflow], [0, [], 384, 384]);
                assert.ok(o.inside > 0, "no overflow inside a walk: the sweep is empty");
            });
});
