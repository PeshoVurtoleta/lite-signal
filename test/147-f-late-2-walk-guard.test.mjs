/**
 * The limit of a disposal that never settles (R-2 / R-7, 1.6.2; replaces the F-LATE-2 walk guard of 1.6.1, LEDGER #143).
 *
 * The rule, and where every number below comes from:
 *   - The budget of one operation is B = LIMIT + P new nodes: LIMIT = 500000, P = length of the node pool when its first teardown begins. All
 *     teardowns of the operation share it, in every registry of the module; a new operation gets a new one.
 *   - A disposal looks at x = nodes created since the outermost open teardown of its registry began. x > B: the next node that was born in that
 *     window goes without its cleanups, with one CycleError. Older nodes keep their cleanups. x <= 1000 is always exempt.
 *   - LIMIT nodes later (x > B + LIMIT) such nodes also go without graph events and onDisconnect. Until then the events stay paired.
 *   So a cleanup that adds k nodes per run runs floor(B / k) + 1 times. The low copy has LIMIT = 5000: B = 6024 in a registry of 1024 nodes.
 *
 * Controls: NOLIMIT (the low copy without the two limit checks) never ends: every runaway program reaches the cap of its own counter. All programs
 * are cut by such a counter, never by a timeout, so an engine without the limit makes rows red, not the suite hang. Mutants at the end.
 * LS_ENGINE=<Signal.js> runs the rows on another build (fixtures/dispose/kit.mjs); the control and the mutants are then left out: their anchors
 * belong to this engine. On 1.6.1 the rows of "runaway programs" are red: many of them never ended there (reset() among them).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { CHARGES, CYCLE, EM_DEPTH, K as REAL, LOW_LIMIT, OVERRIDE, POOL_LEN, REAL_LIMIT, TEXT, em, grow, live, load, lowered, rep, tr } from "./fixtures/dispose/kit.mjs";

const LOW_TEXT = lowered(TEXT), LOW = await load(LOW_TEXT);
const CHECK_CHILD = "((tdBudget - x) | 0) < 0) { mute = c;", CHECK_TOP = "((tdBudget - x) | 0) < 0) mute = n;";
const ROWS = new Map(); // name -> { want, program, M }
const row = (name, want, program) => {
    assert.ok(!ROWS.has(name));
    ROWS.set(name, { want, program, M: LOW });
};
const rowReal = (name, want, program) => {
    assert.ok(!ROWS.has(name));
    ROWS.set(name, { want, program, M: REAL });
}; // at the limit as shipped

// ---- shared pieces --------------------------------------------------------------------------------------------------------------------------
const counts = (r) => {
    const s = r.stats();
    return [s.signals, s.computeds, s.effects, s.activeLinks].join("/");
}; // "signals/computeds/effects/links"
// the registry still works: an effect follows a write, a batch that reverts runs nothing, no observer or owner is left over, a snapshot is taken
function health(r) {
    const x = r.signal(0), seen = [], c = r.computed(() => x() + 1), e = r.effect(() => { seen.push(c()); });
    x.set(1);
    r.batch(() => {
        x.set(5);
        x.set(1);
    });
    r.dispose(e);
    r.dispose(c);
    r.dispose(x);
    const snap = tr(() => r.snapshot());
    return seen.join() === "1,2" && !r.isTracking() && r.getOwner() == null && snap === "ok"
        ? "healthy"
        : "SICK " + seen + " " + r.isTracking() + " " + snap;
}
// an effect whose late children keep adding: f gets the function that adds one more child
const late = (r, f) => {
    let o;
    const e = r.effect(() => { o = r.getOwner(); });
    const mk = () =>
        r.runWithOwner(o, () =>
            r.effect(() => { r.onCleanup(() => f(mk)); })
        );
    mk();
    return e;
};
// a healthy component that adds one late child
const healthy = (r) => {
    let closed = 0, o;
    const e = r.effect(() => {
        o = r.getOwner();
        r.effect(() => {
            r.onCleanup(() => {
                r.runWithOwner(o, () =>
                    r.effect(() => { r.onCleanup(() => { closed++; }); })
                );
            });
        });
    });
    return {
        e,
        get closed() { return closed; }
    };
};
// a disposal with 3000 new nodes; c counts their cleanups
const add3000 = (r) => {
    let o, c = 0;
    const e = r.effect(() => {
        o = r.getOwner();
        r.onCleanup(() => {
            for (let i = 0; i < 3000; i++)
                r.runWithOwner(o, () =>
                    r.effect(() => { r.onCleanup(() => { c++; }); })
                );
        });
    });
    return {
        e,
        get c() { return c; }
    };
};
const trip3 = (q) => q.map((x) => x.replace("THROW CycleError: dispose did not settle", "TRIP")).join();
const KR = (K, n = 64) => grow(K, n, n);

// ---- who pays, who is spared, which events stay paired (K = the low copy) ---------------------------------------------------------
row("two-branch-recursion", ["ends"], (K) => {
    const r = grow(K);
    let n = 0;
    const boom = () => {
        if (++n > 3e5) return;
        const e = r.effect(() => {
            for (let i = 0; i < 2; i++)
                r.effect(() => { r.onCleanup(boom); });
        });
        r.dispose(e);
    };
    tr(boom);
    return [n > 3e5 ? "ENDLESS" : "ends"];
});
row("limit-trip", ["THROW CycleError: dispose did not settle", "0/0", 3013], (K) => {
    const r = grow(K);
    let n = 0;
    const e = late(r, (mk) => {
        if (++n < 1e5) {
            mk();
            mk();
        }
    });
    const q = tr(() => e());
    return [q, live(r), n];
});
row("limit-old-cleanups-kept", ["THROW CycleError: dispose did not settle", 1000, "0/0"], (K) => {
    const r = grow(K);
    let old = 0, o, n = 0;
    const e = r.effect(() => {
        o = r.getOwner();
        for (let i = 0; i < 1000; i++)
            r.effect(() => { r.onCleanup(() => { old++; }); });
    });
    const mk = () =>
        r.runWithOwner(o, () =>
            r.effect(() => {
                r.onCleanup(() => {
                    if (++n < 1e5) {
                        mk();
                        mk();
                    }
                });
            })
        );
    mk();
    const q = tr(() => e());
    return [q, old, live(r)];
});
row("limit-old-after-trip", ["THROW CycleError: dispose did not settle", 3, "0/0"], (K) => {
    const r = grow(K);
    let old = 0;
    const e = r.effect(() => {
        for (let i = 0; i < 3; i++)
            r.effect(() => { r.onCleanup(() => { old++; }); });
        r.effect(() => { r.onCleanup(() => { for (let i = 0; i < 9000; i++) r.createRoot(() => r.effect(() => {}))(); }); });
    });
    const q = tr(() => e());
    return [q, old, live(r)];
});
// 3013 x 2 new nodes are over the limit: a node freed without its cleanups stays so when one of its own children ends first
row("limit-stripped-parent", [CYCLE, 0, "0/0"], (K) => {
    const r = grow(K);
    let o, c = 0;
    const e = r.effect(() => {
        o = r.getOwner();
        r.onCleanup(() => {
            for (let i = 0; i < 3013; i++)
                r.runWithOwner(o, () =>
                    r.effect(() => {
                        r.effect(() => {});
                        r.onCleanup(() => { c++; });
                    })
                );
        });
    });
    return [tr(() => r.dispose(e)), c, live(r)];
});
row("limit-events-paired", ["THROW CycleError: dispose did not settle", true, true, true, "1/0"], (K) => {
    const r = grow(K), s = r.signal(0);
    const op = [0, 0, 0, 0, 0, 0];
    let c = 0, d = 0, n = 0;
    r.observeObservers(s, {
        onConnect() { c++; },
        onDisconnect() { d++; }
    });
    let o;
    const e = r.effect(() => { o = r.getOwner(); });
    r.onGraphMutation((k) => { op[k]++; });
    const mk = () =>
        r.runWithOwner(o, () =>
            r.effect(() => {
                s();
                r.onCleanup(() => {
                    if (++n < 1e5) {
                        mk();
                        mk();
                    }
                });
            })
        );
    mk();
    const q = tr(() => e());
    return [q, op[2] === op[1] + 1, op[3] === op[4], c === d, live(r)];
});
row("limit-second-step-mutes", ["ends", "1/0"], (K) => {
    const r = grow(K), s = r.signal(0);
    let n = 0, o;
    const e = r.effect(() => {
        o = r.getOwner();
        s();
    });
    const mk = () =>
        r.runWithOwner(o, () =>
            r.effect(() => { s(); })
        );
    r.observeObservers(s, {
        onDisconnect() {
            if (++n < 1e5) {
                mk();
                mk();
            }
        }
    });
    tr(() => e());
    return [n < 1e5 ? "ends" : "ENDLESS", live(r)];
});
row("limit-op2-hook", ["ends", "0/0"], (K) => {
    const r = grow(K);
    let n = 0, o;
    const e = r.effect(() => {
        o = r.getOwner();
        r.effect(() => {});
    });
    r.onGraphMutation((op) => {
        if (op === 2 && ++n < 1e5) {
            r.runWithOwner(o, () => {
                r.effect(() => {});
                r.effect(() => {});
            });
        }
    });
    tr(() => e());
    return [n < 1e5 ? "ends" : "ENDLESS", live(r)];
});
row("limit-collateral-batch", ["ok", 1], (K) => {
    const r = grow(K);
    let n = 0;
    const a = late(r, (mk) => {
            if (++n < 1e5) {
                mk();
                mk();
            }
        }),
        h = healthy(r);
    let m;
    tr(() =>
        r.batch(() => {
            tr(() => a());
            m = tr(() => h.e());
        })
    );
    return [m, h.closed];
});
row("limit-collateral-registry", ["ok", 1], (K) => {
    const r = grow(K), q = grow(K);
    let n = 0;
    const a = late(q, (mk) => {
            if (++n < 1e5) {
                mk();
                mk();
            }
        }),
        h = healthy(r);
    let m;
    r.batch(() => {
        tr(() =>
            q.batch(() => {
                tr(() => a());
                m = tr(() => h.e());
            })
        );
    });
    return [m, h.closed];
});
row("limit-next-op-recharged", ["THROW CycleError: dispose did not settle", "ok", 3000], (K) => {
    const r = grow(K);
    let n = 0;
    const a = late(r, (mk) => {
        if (++n < 1e5) {
            mk();
            mk();
        }
    });
    const q = tr(() => a());
    let c = 0, o;
    const e = r.effect(() => {
        o = r.getOwner();
        r.onCleanup(() => {
            for (let i = 0; i < 3000; i++)
                r.runWithOwner(o, () =>
                    r.effect(() => { r.onCleanup(() => { c++; }); })
                );
        });
    });
    return [q, tr(() => e()), c];
});
row("limit-other-registry-flush", ["ends"], (K) => {
    const r = grow(K), q = grow(K), b = q.signal(0);
    q.effect(() => { b(); });
    let n = 0;
    const e = late(r, (mk) => {
        if (++n < 1e5) {
            b.set(b.peek() + 1);
            mk();
            mk();
        }
    });
    tr(() => e());
    return [n < 1e5 ? "ends" : "ENDLESS"];
});
row("limit-two-registries", ["ends"], (K) => {
    const a = grow(K), b = grow(K);
    let n = 0;
    const boom = (r, q) => () => {
        if (++n > 2e5) return;
        const e = r.effect(() => {
            for (let i = 0; i < 2; i++)
                r.effect(() => { r.onCleanup(boom(q, r)); });
        });
        r.dispose(e);
    };
    tr(boom(a, b));
    return [n > 2e5 ? "ENDLESS" : "ends"];
});
row("limit-rerun", ["THROW CycleError: dispose did not settle", "2/1", "ok", 2], (K) => {
    const r = grow(K), s = r.signal(0);
    let o, n = 0, runs = 0, on = true;
    r.effect(() => {
        o = r.getOwner();
        s();
        runs++;
    });
    const mk = () =>
        r.runWithOwner(o, () =>
            r.effect(() => {
                r.onCleanup(() => {
                    if (on && ++n < 1e5) {
                        mk();
                        mk();
                    }
                });
            })
        );
    mk();
    const q = tr(() => s.set(1));
    on = false;
    return [q, live(r), tr(() => s.set(2)), runs];
});
row("limit-reset", ["THROW CycleError: dispose did not settle", "0/0", "ok"], (K) => {
    const r = grow(K);
    let n = 0;
    const mk = () =>
        r.createRoot(() =>
            r.effect(() => {
                r.onCleanup(() => {
                    if (++n < 1e5) {
                        mk();
                        mk();
                    }
                });
            })
        );
    let o;
    r.effect(() => { o = r.getOwner(); });
    const k = () =>
        r.runWithOwner(o, () =>
            r.effect(() => {
                r.onCleanup(() => {
                    if (++n < 1e5) {
                        k();
                        k();
                    }
                });
            })
        );
    k();
    const q = tr(() => r.reset());
    return [q, live(r), tr(() => r.reset())];
});
rowReal("limit-healthy-real", ["ok", 1], (K) => {
    const r = grow(K);
    let closed = 0, o;
    const e = r.effect(() => {
        o = r.getOwner();
        r.effect(() => {
            r.onCleanup(() => {
                r.createRoot(() => { for (let i = 0; i < 102000; i++) r.effect(() => {}); });
                r.runWithOwner(o, () =>
                    r.effect(() => { r.onCleanup(() => { closed++; }); })
                );
            });
        });
    });
    return [tr(() => e()), closed];
});
row("budget-sum-dispose", ["ok,TRIP,TRIP", "3000,0,0"], (K) => {
    const r = KR(K), a = [add3000(r), add3000(r), add3000(r)];
    let q;
    r.batch(() => { q = a.map((x) => tr(() => x.e())); });
    return [trip3(q), a.map((x) => x.c).join()];
});
row("budget-sum-three-registries", ["ok,TRIP,TRIP", "3000,0,0"], (K) => {
    const q = KR(K), rs = [KR(K), KR(K), KR(K)], a = rs.map(add3000);
    let l;
    const e = q.effect(() => { q.onCleanup(() => { l = a.map((x) => tr(() => x.e())); }); });
    e();
    return [trip3(l), a.map((x) => x.c).join()];
});
row("budget-sum-reset", ["ok,TRIP,TRIP"], (K) => {
    const q = KR(K), rs = [KR(K), KR(K), KR(K)];
    rs.forEach(add3000);
    let l;
    const e = q.effect(() => { q.onCleanup(() => { l = rs.map((x) => tr(() => x.reset())); }); });
    e();
    return [trip3(l)];
});
row("budget-sum-flush", ["THROW AGG[CycleError: dispose did not settle,CycleError: dispose did not settle]"], (K) => {
    const r = KR(K), t = r.signal(0);
    for (let k = 0; k < 3; k++) {
        let o;
        r.effect(() => {
            o = r.getOwner();
            if (t() === 0)
                r.effect(() => { r.onCleanup(() => { for (let i = 0; i < 3000; i++) r.runWithOwner(o, () => r.effect(() => {})); }); });
        });
    }
    return [tr(() => t.set(1))];
});
row("budget-other-flush-inside", ["ok,TRIP,TRIP"], (K) => {
    const r = KR(K), q = KR(K), b = q.signal(0);
    q.effect(() => { b(); });
    const a = [0, 1, 2].map(() => {
        let o;
        return r.effect(() => {
            o = r.getOwner();
            r.onCleanup(() => {
                for (let i = 0; i < 3000; i++) r.runWithOwner(o, () => r.effect(() => {}));
                b.set(b.peek() + 1);
            });
        });
    });
    let l;
    r.batch(() => { l = a.map((e) => tr(() => e())); });
    return [trip3(l)];
});
row("exempt-direct", ["TRIP", 1], (K) => {
    const r = KR(K, 1024);
    let n = 0, c = 0;
    const a = late(r, (mk) => {
        if (++n < 1e5) {
            mk();
            mk();
        }
    });
    const h = r.effect(() => {
        r.onCleanup(() => {
            const t = r.effect(() => { r.onCleanup(() => { c++; }); });
            t();
        });
    });
    let q;
    tr(() =>
        r.batch(() => {
            q = tr(() => a());
            h();
        })
    );
    return [trip3([q]), c];
});
row("old-direct-after-trip", ["1", 1], (K) => {
    const r = KR(K);
    let old = 0;
    const x = r.effect(() => { r.onCleanup(() => { old++; }); });
    const e = r.effect(() => {
        r.onCleanup(() => {
            for (let i = 0; i < 9000; i++) tr(r.createRoot(() => r.effect(() => {})));
            x();
        });
    });
    tr(() => e());
    return [String(old), r.stats().activeNodes === 0 ? 1 : r.stats().activeNodes];
});
row("trip-proxy", [true, "0/0", "ok"], (K) => {
    const r = grow(K);
    let o, n = 0;
    const px = new Proxy(
        {},
        {
            get() { throw new Error("PX"); },
            getPrototypeOf() { throw new Error("GP"); }
        }
    );
    const mk = () =>
        r.effect(() => {
            r.onCleanup(() => {
                if (++n < 20000) r.runWithOwner(o, mk);
                throw px;
            });
        });
    const e = r.effect(() => {
        o = r.getOwner();
        mk();
    });
    const q = tr(() => { try { e(); } catch (x) { throw new Error(x.errors ? "agg" : "one"); } });
    return [q.startsWith("THROW"), live(r), tr(() => r.snapshot())];
});
row("trip-proxy-cycle-kept", [true, "0/0"], (K) => {
    const r = grow(K);
    let o, n = 0, cyc = 0;
    const px = new Proxy(
        {},
        {
            get() { throw new Error("PX"); },
            getPrototypeOf() { throw new Error("GP"); }
        }
    );
    const mk = () =>
        r.effect(() => {
            r.onCleanup(() => {
                if (++n < 20000) r.runWithOwner(o, mk);
                throw px;
            });
        });
    const e = r.effect(() => {
        o = r.getOwner();
        mk();
    });
    try { e(); } catch (x) { for (const y of x.errors) if (y !== px && String(y.message).startsWith("CycleError")) cyc++; }
    return [cyc > 0, live(r)];
});
// The budget counts per registry window: more registries end later, but they end, after about N x 5064 cleanups (the exact numbers are measured).
// The program stops its own recursion at 40 levels, so the count does not depend on the stack; without the limit it would be 2^40.
for (const [N, n] of [
    [2, 10310],
    [4, 22050]
])
    row("limit-registries-" + N, [n, Array(N).fill("0/0").join()], (K) => {
        const R = [];
        for (let i = 0; i < N; i++) R.push(KR(K));
        let n = 0, depth = 0;
        const boom = (k) => () => {
            if (depth >= 40 || ++n > 1e6) return;
            depth++;
            const r = R[k % N];
            for (let i = 0; i < 2; i++)
                tr(() => {
                    const e = r.effect(() => { r.onCleanup(boom(k + 1 + i)); });
                    e();
                });
            depth--;
        };
        tr(boom(0));
        return [n, R.map(live).join()];
    });

// ---- runaway programs (the probes grow2 / grow4 of the redesign) ------------------------------------------------------------------------------
// prog(r, go, M) builds the program and returns the operation; a cleanup calls go() first and stops adding once it returns false (the cap).
const adder = (r, o, go, k, also) => {
    const mk = () =>
        r.runWithOwner(o(), () =>
            r.effect(() => {
                r.onCleanup(() => {
                    if (!go()) return;
                    if (also) also();
                    for (let i = 0; i < k; i++) mk();
                });
            })
        );
    mk();
};
const owner = (r, go, k, also) => {
    let o;
    const s = r.signal(0),
        e = r.effect(() => {
            o = r.getOwner();
            s();
        });
    adder(r, () => o, go, k, also);
    return { e, s };
};
const MANY = 20000;
const PROGRAMS = {
    // name: [cap, callbacks, result, live after it, program]; 2 new nodes per callback: floor(6024 / 2) + 1 = 3013
    dispose: [
        MANY,
        3013,
        CYCLE,
        "1/0",
        (r, go) => {
            const a = owner(r, go, 2);
            return () => r.dispose(a.e);
        }
    ],
    reset: [
        MANY,
        3013,
        CYCLE,
        "0/0",
        (r, go) => {
            owner(r, go, 2);
            return () => r.reset();
        }
    ],
    rerun_live: [
        MANY,
        3013,
        CYCLE,
        "2/1",
        (r, go) => {
            const a = owner(r, go, 2);
            return () => a.s.set(1);
        }
    ],
    child_writes_src: [
        MANY,
        3013,
        CYCLE,
        "2/1",
        (r, go) => {
            const a = owner(r, go, 2, () => a.s.set(a.s.peek() + 1));
            return () => a.s.set(1);
        }
    ],
    // the owner is a computed that a read re-runs (old G8 owner-read): the read throws
    owner_read: [
        MANY,
        3013,
        CYCLE,
        "2/1",
        (r, go) => {
            let o;
            const s = r.signal(0),
                c = r.computed(() => {
                    o = r.getOwner();
                    return s();
                });
            c();
            adder(r, () => o, go, 2);
            return () => {
                s.set(1);
                return c();
            };
        }
    ],
    // old G8 computed-writes-source
    computed_writes_src: [
        MANY,
        3013,
        CYCLE,
        "3/2",
        (r, go) => {
            let o;
            const s = r.signal(0),
                c = r.computed(() => {
                    o = r.getOwner();
                    return s();
                });
            r.effect(() => { c(); });
            adder(r, () => o, go, 2, () => s.set(s.peek() + 1));
            return () => s.set(1);
        }
    ],
    // dispose() inside a body hands its error to that body: the computed catches it here
    body_disposes: [
        MANY,
        3013,
        "ok=" + CYCLE,
        "3/1",
        (r, go) => {
            const t = r.signal(0), a = owner(r, go, 2, () => t.set(t.peek() + 1));
            let first;
            const c = r.computed(() => {
                t();
                const q = tr(() => r.dispose(a.e));
                first ??= q;
                return first;
            });
            return () => c();
        }
    ],
    never_run: [
        MANY,
        3013,
        CYCLE,
        "1/0",
        (r, go) => {
            let h;
            const e = r.effect(() => {}, { scheduler: (f) => { h = f; } });
            adder(r, () => e, go, 2);
            return () => h();
        }
    ],
    kids100: [
        300,
        61,
        CYCLE,
        "1/0",
        (r, go) => {
            const a = owner(r, go, 100);
            return () => r.dispose(a.e);
        }
    ], // floor(6024 / 100) + 1
    // one operation, one budget: the first owner takes it (3013); the other four stop right after their exempt 1000 nodes (501 each)
    owners5_flush: [
        MANY,
        3013 + 4 * 501,
        "THROW AGG[" + Array(5).fill(CYCLE.slice(6)).join() + "]",
        "6/5",
        (r, go) => {
            const t = r.signal(0);
            for (let i = 0; i < 5; i++) {
                let o;
                r.effect(() => {
                    o = r.getOwner();
                    t();
                });
                const own = o;
                adder(r, () => own, go, 2);
            }
            return () => t.set(1);
        }
    ],
    ring2_same_src: [
        MANY,
        3013 + 501,
        "THROW AGG[" + Array(2).fill(CYCLE.slice(6)).join() + "]",
        "3/2",
        (r, go) => {
            const t = r.signal(0);
            for (let i = 0; i < 2; i++) {
                let o;
                r.effect(() => {
                    o = r.getOwner();
                    t();
                });
                const own = o;
                adder(
                    r,
                    () => own,
                    go,
                    2,
                    () => t.set(t.peek() + 1)
                );
            }
            return () => t.set(1);
        }
    ],
    reset_roots: [
        MANY,
        3013,
        CYCLE,
        "0/0",
        (r, go) => {
            const mk = () =>
                r.createRoot(() =>
                    r.effect(() => {
                        r.onCleanup(() => {
                            if (go()) {
                                mk();
                                mk();
                            }
                        });
                    })
                );
            mk();
            return () => r.reset();
        }
    ],
    one_for_one: [
        MANY,
        6025,
        CYCLE,
        "1/0",
        (r, go) => {
            const a = owner(r, go, 1);
            return () => r.dispose(a.e);
        }
    ], // 6024 / 1 + 1
    // a late onCleanup of a node whose cleanups already ran is dropped: ends by itself, also without the limit
    self_oncleanup: [
        MANY,
        1,
        "ok",
        "0/0",
        (r, go) => {
            let o;
            const f = () => { if (go()) r.runWithOwner(o, () => r.onCleanup(f)); };
            const e = r.effect(() => {
                o = r.getOwner();
                r.onCleanup(f);
            });
            return () => r.dispose(e);
        }
    ],
    // the runaway is an onDisconnect listener: it is cut at the second step only, 2 c > B + 5000, floor(11024 / 2) + 1
    ondisconnect_adds: [
        MANY,
        5513,
        CYCLE,
        "1/0",
        (r, go) => {
            let o;
            const s = r.signal(0),
                e = r.effect(() => {
                    o = r.getOwner();
                    s();
                }),
                mk = () =>
                    r.runWithOwner(o, () =>
                        r.effect(() => { s(); })
                    );
            r.observeObservers(s, {
                onDisconnect: () => {
                    if (go()) {
                        mk();
                        mk();
                    }
                }
            });
            return () => r.dispose(e);
        }
    ],
    // each registry counts its own nodes: the first inner disposal takes the budget (3013), the outer one and the 500 inner ones after it stop at 501
    two_registries: [
        400000,
        501 + 3013 + 500 * 501,
        CYCLE,
        "1/0",
        (r, go, M) => {
            const q = grow(M, 1024, 1024);
            const b = () => {
                let o;
                const e = q.effect(() => { o = q.getOwner(); });
                adder(q, () => o, go, 2);
                tr(() => q.dispose(e));
            };
            const a = owner(r, go, 2, b);
            return () => r.dispose(a.e);
        }
    ],
    swallow_nest: [
        MANY,
        3013,
        CYCLE,
        "1/0",
        (r, go) => {
            const also = () => {
                let o;
                const e = r.effect(() => { o = r.getOwner(); });
                const mk = () =>
                    r.runWithOwner(o, () =>
                        r.effect(() => {
                            r.onCleanup(() => {
                                if (go()) {
                                    mk();
                                    mk();
                                }
                            });
                        })
                    );
                mk();
                tr(() => r.dispose(e));
            };
            const a = owner(r, go, 2, also);
            return () => r.dispose(a.e);
        }
    ],
    old_cleanups_kept: [
        MANY,
        3013,
        CYCLE + " old 1000",
        "0/0",
        (r, go) => {
            let old = 0, o;
            const e = r.effect(() => {
                o = r.getOwner();
                for (let i = 0; i < 1000; i++)
                    r.effect(() => { r.onCleanup(() => { old++; }); });
            });
            adder(r, () => o, go, 2);
            return () => { try { r.dispose(e); } catch (x) { throw new Error(em(x) + " old " + old); } };
        }
    ]
};
function runProgram(M, name, cap) {
    const r = grow(M, 1024, 1024);
    let n = 0;
    const op = PROGRAMS[name][4](r, () => ++n < cap, M);
    n = 0;
    const res = tr(op);
    return [n >= cap ? "CAP" : n, res, live(r), health(r), tr(() => r.reset()), live(r)];
}
for (const [name, [cap, n, res, left]] of Object.entries(PROGRAMS))
    row("program " + name, [n, res, left, "healthy", "ok", "0/0"], (K) => runProgram(K, name, cap));

// ways around the limit (probe net.mjs): recursion through a re-run, a scope, a root, reset(), other owners, an op-2 hook. The count depends on the
// stack depth, so only the end is pinned, as the README reset contract: the first reset() ends in one of three ways (AFTER), and a second one
// returns with nothing live. A red around row prints the first reset()'s error class and message, so a CI repeat classifies itself
// (CI 50670672009: 17/0 after one reset(), unexplained). Known and left out: a NEW registry per cleanup (K-1) and a recursion through a flush (K-2).
const two = (r, f) => {
    for (let i = 0; i < 2; i++)
        r.effect(() => { r.onCleanup(f); });
};
// the README reset contract ("### reset / destroy"): the first reset() returns, or throws anything but the KEPT AggregateError, with nothing
// live; or throws the KEPT AggregateError with survivors live. Either way a second reset() returns with nothing live. "no progress" is red.
const KEPT = "[lite-signal] reset: cleanups kept creating nodes (";
const AFTER = [
    ["ok", "0/0", "ok", "0/0"],
    ["threw", "0/0", "ok", "0/0"],
    ["kept", "survivors", "ok", "0/0"]
];
const fitsAfter = (g) => AFTER.some((w) => isDeepStrictEqual(g, w));
let said = ""; // the first reset()'s outcome, as text, of the last settle()
const errText = (e) => {
    try {
        if (e === null || typeof e !== "object") return typeof e + " " + String(e);
        return (e.constructor && e.constructor.name || "?") + ": " + String(e.message).slice(0, 200) + (e.errors ? " | " + em(e).slice(0, 300) : "");
    } catch { return "unprintable"; }
};
// reset() twice: [first end, live after it ("survivors" only after KEPT), the second reset(), live after it]
function settle(r) {
    let e1, threw = false;
    try { r.reset(); } catch (e) { threw = true; e1 = e; }
    const l1 = live(r);
    const first = !threw ? "ok" : e1 instanceof AggregateError && typeof e1.message === "string" && e1.message.startsWith(KEPT) ? "kept" : "threw";
    const shape = first === "kept" && l1 !== "0/0" ? "survivors" : l1;
    said = (threw ? errText(e1) : "returned") + "; live after it " + l1;
    const r2 = tr(() => r.reset());
    return [first, shape, r2, live(r)];
}
const says = (got) => "got " + JSON.stringify(got) + "; the README reset contract allows \"ends\" + one of " + JSON.stringify(AFTER) + "; the first reset(): " + said;
const AROUND_END = "the README reset contract"; // a marker, not a tuple: fits() checks the row against AFTER
const AROUND = {
    rerun_pull: (r, go) => {
        const f = () => {
            if (!go()) return;
            const s = r.signal(0),
                c = r.computed(() => {
                    s();
                    two(r, f);
                    return s();
                });
            r.untrack(c);
            s.set(1);
            r.untrack(c);
            r.dispose(c);
            r.dispose(s);
        };
        return f;
    },
    scope: (r, go) => {
        const f = () => {
            if (go())
                r.createScope((d) => {
                    two(r, f);
                    return d;
                })();
        };
        return f;
    },
    nested_reset: (r, go) => {
        const f = () => {
            if (!go()) return;
            two(r, f);
            r.reset();
        };
        return f;
    },
    other_owner: (r, go) => {
        const os = [];
        let i = 0;
        for (let k = 0; k < 50; k++)
            r.effect(() => { os.push(r.getOwner()); });
        const f = () => {
            if (!go()) return;
            const o = os[i++ % 50];
            r.runWithOwner(o, () => two(r, f));
            r.dispose(o);
        };
        return f;
    }
};
for (const [name, make] of Object.entries(AROUND))
    row("around " + name, AROUND_END, (K) => {
        const r = grow(K);
        let n = 0;
        const f = make(r, () => ++n < 300000), e = r.effect(() => { r.onCleanup(f); });
        tr(() => r.dispose(e));
        return [n < 300000 ? "ends" : "CAP", ...settle(r)];
    });
row("around op2_hook", AROUND_END, (K) => {
    const r = grow(K);
    let n = 0;
    const e = r.effect(() => {});
    r.onGraphMutation((op) => {
        if (op === 2 && ++n < 300000)
            r.dispose(
                r.effect(() => { r.effect(() => {}); })
            );
    });
    tr(() => r.dispose(e));
    return [n < 300000 ? "ends" : "CAP", ...settle(r)];
});
// settle() itself, on ends the engine reaches every time
row("settle: reset() returns", ["ok", "0/0", "ok", "0/0", "returned; live after it 0/0"], (K) => {
    const r = grow(K), s = r.signal(0), c = r.computed(() => s() + 1);
    r.effect(() => { s(); c(); });
    return [...settle(r), said];
});
row("settle: a cleanup throws", ["threw", "0/0", "ok", "0/0", "Error: x; live after it 0/0"], (K) => {
    const r = grow(K);
    r.effect(() => { r.onCleanup(() => { throw new Error("x"); }); });
    return [...settle(r), said];
});
// each cleanup adds one root effect while left > 0, so rounds of reset() keep creating nodes: past maxFlushPasses = 3 counted rounds the first
// reset() throws KEPT with survivors; the second one finds left spent and returns. A round may also tear down a node born in it, so N = 5 is
// measured, not counted: the smallest N that ends so (N = 0..4 return, fix147 probe-settle.txt)
const keptProgram = (K) => {
    const r = K.createRegistry({ onCapacityExceeded: "grow", maxNodes: 1024, maxLinks: 4096, maxFlushPasses: 3 });
    let left = 5;
    const spawn = () => { r.effect(() => { r.onCleanup(() => { if (left-- > 0) spawn(); }); }); };
    spawn();
    return r;
};
row("settle: cleanups kept creating nodes", ["kept", "survivors", "ok", "0/0",
    "AggregateError: [lite-signal] reset: cleanups kept creating nodes (1 still live after 3 counted rounds, maxFlushPasses) | AGG[]; live after it 1/0"
], (K) => [...settle(keptProgram(K)), said]);
row("settle: a red around row prints the first reset()'s error", [
    "got [\"ends\",\"kept\",\"survivors\",\"ok\",\"0/0\"]; the README reset contract allows \"ends\" + one of " +
        "[[\"ok\",\"0/0\",\"ok\",\"0/0\"],[\"threw\",\"0/0\",\"ok\",\"0/0\"],[\"kept\",\"survivors\",\"ok\",\"0/0\"]]; the first reset(): " +
        "AggregateError: [lite-signal] reset: cleanups kept creating nodes (1 still live after 3 counted rounds, maxFlushPasses) | AGG[]; live after it 1/0"
], (K) => [says(["ends", ...settle(keptProgram(K))])]);
// a throw that is not KEPT keeps its live count (reset() inside a batch: the graph is not settled, both resets throw)
row("settle: a throw that is not KEPT keeps its live count", [
    "threw",
    "2/1",
    "THROW [lite-signal] reset: graph not settled",
    "2/1",
    "Error: [lite-signal] reset: graph not settled (batch in progress); live after it 2/1"
], (K) => {
    const r = grow(K), s = r.signal(0);
    r.effect(() => { s(); });
    let got;
    r.batch(() => { got = settle(r); });
    return [...got, said];
});

// ---- the exact edge, and the limit as shipped ------------------------------------------------------------------------------------------------
// one cleanup of the owner adds n children, each with a cleanup: n = B is healthy, n = B + 1 is not and no new cleanup runs
const addOnce = (r, n) => {
    let o, c = 0;
    const e = r.effect(() => {
        o = r.getOwner();
        r.onCleanup(() => {
            for (let i = 0; i < n; i++)
                r.runWithOwner(o, () =>
                    r.effect(() => { r.onCleanup(() => { c++; }); })
                );
        });
    });
    return [tr(() => r.dispose(e)), c, live(r)];
};
row("edge: B new nodes pass", ["ok", LOW_LIMIT + 1024, "0/0"], (K) => addOnce(grow(K), LOW_LIMIT + 1024));
row("edge: B + 1 new nodes trip", [CYCLE, 0, "0/0"], (K) => addOnce(grow(K), LOW_LIMIT + 1024 + 1));
row("edge: the pool at the start counts", ["ok", LOW_LIMIT + 4096, CYCLE, 0], (K) => [
    ...addOnce(grow(K, 4096), LOW_LIMIT + 4096).slice(0, 2),
    ...addOnce(grow(K, 4096), LOW_LIMIT + 4097).slice(0, 2)
]);
row("edge: with the budget used up 1000 new nodes are exempt, 1001 are not", ["ok", LOW_LIMIT + 1024, "ok", 1000, CYCLE, 0], (K) => {
    const r = grow(K);
    let q;
    r.batch(() => { q = [LOW_LIMIT + 1024, 1000, 1001].flatMap((n) => addOnce(r, n).slice(0, 2)); });
    return q;
});
rowReal("real limit: dispose, 2 new nodes per cleanup", [(REAL_LIMIT + 1024) / 2 + 1, CYCLE, "1/0", "healthy", "ok", "0/0"], (K) =>
    runProgram(K, "dispose", 2000000)
);
rowReal("real limit: one for one", [REAL_LIMIT + 1024 + 1, CYCLE, "1/0", "healthy", "ok", "0/0"], (K) => runProgram(K, "one_for_one", 2000000));
rowReal("real limit: edge", ["ok", REAL_LIMIT + 1024, CYCLE, 0], (K) => [
    ...addOnce(grow(K), REAL_LIMIT + 1024).slice(0, 2),
    ...addOnce(grow(K), REAL_LIMIT + 1025).slice(0, 2)
]);

// ---- healthy programs of a legitimate size, at the limit as shipped --------------------------------------------------------------------------
const L = 150000,
    LINKS = 1 << 15; // a grow link pool stops at 16 times its first size
rowReal("healthy 150000 mounted by a cleanup", ["ok", 3, "0/0/150000/0"], (K) => {
    const r = grow(K);
    let n = 0;
    const e = r.effect(() => {
        r.onCleanup(() => { for (let i = 0; i < L; i++) r.effect(() => {}); });
        for (let i = 0; i < 3; i++)
            r.effect(() => { r.onCleanup(() => { n++; }); });
    });
    return [tr(() => r.dispose(e)), n, counts(r)];
});
rowReal("healthy 150000 temporary trees in a cleanup", ["ok", L, "0/0/0/0"], (K) => {
    const r = grow(K);
    let n = 0;
    const e = r.effect(() => {
        r.onCleanup(() => {
            for (let i = 0; i < L; i++)
                r.effect(() => { r.effect(() => { r.onCleanup(() => { n++; }); }); })();
        });
    });
    return [tr(() => r.dispose(e)), n, counts(r)];
});
rowReal("healthy 450000 temporary nodes in a cleanup", ["ok", 450000, "0/0/0/0"], (K) => {
    const r = grow(K);
    let n = 0;
    const e = r.effect(() => {
        r.onCleanup(() => {
            for (let i = 0; i < 450000; i++)
                r.dispose(
                    r.effect(() => { r.onCleanup(() => { n++; }); })
                );
        });
    });
    return [tr(() => r.dispose(e)), n, counts(r)];
});
rowReal("G4 150000 sources with onDisconnect", ["ok", L, L + "/0/0/0"], (K) => {
    const r = grow(K, 1024, LINKS), all = [];
    let n = 0;
    for (let i = 0; i < L; i++) {
        const s = r.signal(1);
        all.push(s);
        r.observeObservers(s, { onDisconnect() { n++; } });
    }
    const c = r.computed(() => {
        let v = 0;
        for (const s of all) v += s();
        return v;
    });
    c();
    return [tr(() => r.dispose(c)), n, counts(r)];
});
rowReal("G4 150000 children, disposed", ["ok", L, "0/0/0/0"], (K) => {
    const r = grow(K);
    let n = 0;
    const c = r.computed(() => {
        for (let i = 0; i < L; i++)
            r.effect(() => { r.onCleanup(() => { n++; }); });
        return 0;
    });
    c();
    return [tr(() => r.dispose(c)), n, counts(r)];
});
rowReal("G4 150000 children, re-run and disposed", ["ok", "ok", 2 * L, "1/0/0/0"], (K) => {
    const r = grow(K), t = r.signal(0);
    let n = 0;
    const e = r.effect(() => {
        t();
        for (let i = 0; i < L; i++)
            r.effect(() => { r.onCleanup(() => { n++; }); });
    });
    return [tr(() => t.set(1)), tr(() => r.dispose(e)), n, counts(r)];
});
rowReal("G4 150000 disposals in one batch", ["ok", "1/0/0/0"], (K) => {
    const r = grow(K, 1024, LINKS), a = r.signal(0), all = [];
    for (let i = 0; i < L; i++)
        all.push(
            r.effect(() => { a(); })
        );
    return [
        tr(() =>
            r.batch(() => { for (const e of all) r.dispose(e); })
        ),
        counts(r)
    ];
});
rowReal("G4 the pool grows during the walk: 400 cleanups x 375 new effects", ["ok", L, "1/0/150000/150000", "1/0/0/0"], (K) => {
    const r = grow(K, 1024, LINKS), z = r.signal(0), keep = [];
    const add = () => {
        for (let k = 0; k < L / 400; k++)
            keep.push(
                r.untrack(() =>
                    r.effect(() => { z(); })
                )
            );
    };
    const c = r.computed(() => {
        for (let i = 0; i < 400; i++)
            r.effect(() => { r.onCleanup(add); });
        return 0;
    });
    c();
    const q = tr(() => r.dispose(c)), after = counts(r), made = keep.length;
    for (const e of keep) e();
    return [q, made, after, counts(r)];
});
// R-7, one limit of 500000 new nodes. 1.6.1 counted the steps of one walk: a single cleanup that adds 150000 children threw there, and the owner stayed live
rowReal("G4 ONE cleanup gives its owner 150000 children", ["ok", L, "0/0"], (K) => addOnce(grow(K), L));
// 1.6.1: a listener that re-read the dying computed gave it 150000 links and the disposal threw. It is dead from its entry: the read runs nothing
rowReal("G4 ONE listener re-reads the dying computed", ["ok", 1, "undefined", "undefined", L + 2 + "/0/0/0"], (K) => {
    const r = grow(K), all = [], p = r.signal(0), w = r.signal(0);
    let n = 0, seen;
    for (let i = 0; i < L; i++) all.push(r.signal(1));
    const c = r.computed(() => {
        p();
        let v = 0;
        if (w()) for (const s of all) v += s();
        return v;
    });
    c();
    r.observeObservers(p, {
        onDisconnect() {
            n++;
            w.set(1);
            seen = String(c.peek());
        }
    });
    return [tr(() => r.dispose(c)), n, seen, String(r.nodeId(c)), counts(r)];
});
// a small pool with the throw policy: the user's own CapacityError comes out, never the limit, and the tree is gone (R-1)
rowReal("G4 small pool, throw policy: a capacity error, no CycleError", ["THROW CapacityError: nodes capacity  exceeded.", "0/0", "ok"], (K) => {
    const r = K.createRegistry({ maxNodes: 32, maxLinks: 64, onCapacityExceeded: "throw" });
    let o, kept;
    const e = r.effect(() => {
        o = r.getOwner();
        r.onCleanup(() => { for (;;) r.runWithOwner(o, () => r.effect(() => {})); });
    });
    kept = tr(() => r.dispose(e));
    return [kept, live(r), tr(() => r.reset())];
});

// ---- callbacks that looped for ever before 1.6.1 ----------------------------------------------------------------------------------------------
// A callback of the dying node writes one of its sources and re-reads it (disc: onDisconnect, kid: the cleanup of a child, op4: the mutation hook).
// Dead at entry: the node never runs again, so there is no loop, no error, and exactly one callback per site. grow: each child cleanup adds one
// child to the node: the limit ends it after B + 1 callbacks. 1.6.1 ran all four up to its walk limit (100000 + pool length callbacks), threw, and
// left the node live; here it reaches the cap of the program first.
for (const site of ["disc", "kid", "op4", "grow"])
    for (const eff of [false, true])
        for (const way of ["dispose", "batch", "flush", "parent", "parent-rerun", "reset"]) {
            const n = site === "op4" ? 2 : site === "grow" ? LOW_LIMIT + 1024 + 1 : 1; // op4: one per dep link, a and b
            row(
                "loop " + site + "/" + (eff ? "effect" : "computed") + "/" + way,
                [n, site === "grow" ? CYCLE : "ok", 1, "undefined", "healthy", "0/0"],
                (K) => {
                    const r = grow(K), a = r.signal(0), b = r.signal(0), t = r.signal(0);
                    let c = 0, runs = 0, on = false, busy = false, N = null, again, parent;
                    const act = () => {
                        if (!on || busy || ++c >= MANY) return;
                        if (site === "grow") {
                            r.runWithOwner(N, kid);
                            return;
                        }
                        busy = true;
                        b.set(c);
                        again();
                        busy = false;
                    };
                    const kid = () =>
                        r.effect(() => { r.onCleanup(act); });
                    const make = () => {
                        const body = () => {
                            runs++;
                            if (site === "kid" || site === "grow") kid();
                            a();
                            return b();
                        };
                        if (eff) {
                            N = r.effect(body, {
                                scheduler: (f) => {
                                    again = f;
                                    f();
                                }
                            });
                        } else {
                            N = r.computed(body);
                            r.untrack(N);
                            again = () => N.peek();
                        }
                    };
                    if (way === "parent" || way === "parent-rerun")
                        parent = r.effect(() => {
                            t();
                            if (N === null) make();
                        });
                    else make();
                    if (way === "flush")
                        r.effect(() => { if (t() === 1) r.untrack(() => r.dispose(N)); });
                    if (site === "disc") r.observeObservers(a, { onDisconnect: act });
                    if (site === "op4")
                        r.onGraphMutation((op, src) => { if (op === 4 && (src === r.nodeId(a) || src === r.nodeId(b))) act(); });
                    on = true;
                    const q = tr(
                        {
                            dispose: () => r.dispose(N),
                            batch: () => r.batch(() => r.dispose(N)),
                            flush: () => t.set(1),
                            parent: () => r.dispose(parent),
                            "parent-rerun": () => t.set(1),
                            reset: () => r.reset()
                        }[way]
                    );
                    on = false;
                    const id = String(r.nodeId(N)), h = health(r);
                    tr(() => r.reset());
                    return [c, q, runs, id, h, live(r)];
                }
            );
        }

// ---- state after the throw, and the next operation ---------------------------------------------------------------------------------------------
const runaway = (r, go) =>
    late(r, (mk) => {
        if (go()) {
            mk();
            mk();
        }
    });
row("a trip inside a body: the body still tracks and owns", [CYCLE, 3, "3/0/0/0"], (K) => {
    const r = grow(K), t = r.signal(0), after = r.signal(0), x = r.signal(0);
    let n = 0, runs = 0, msg;
    const bad = runaway(r, () => ++n < MANY);
    const e = r.effect(() => {
        runs++;
        if (t() === 1 && msg === undefined) msg = tr(() => r.dispose(bad));
        after();
        r.effect(() => { x(); });
    });
    t.set(1);
    after.set(1);
    e();
    return [msg, runs, counts(r)];
});
row("every trip throws a new plain Error", [true, true, "Error", false], (K) => {
    const r = grow(K), E = [];
    for (let i = 0; i < 2; i++) {
        let n = 0;
        try { r.dispose(runaway(r, () => ++n < MANY)); } catch (e) { E.push(e); }
    }
    return [
        E[0] instanceof Error,
        E[1].message === "CycleError: dispose did not settle (a cleanup or listener keeps adding children to the node)",
        E[0].name,
        E[0] === E[1]
    ];
});
row("after five trips a disposal has the whole budget again", [5, "ok", LOW_LIMIT + 1024, "0/0"], (K) => {
    const r = grow(K);
    let trips = 0;
    for (let i = 0; i < 5; i++) {
        let n = 0;
        if (tr(() => r.dispose(runaway(r, () => ++n < MANY))) === CYCLE) trips++;
    }
    return [trips, ...addOnce(grow(K), LOW_LIMIT + 1024)];
});
row("destroy() of another registry inside an open operation gives no budget back", ["ok", "ok", "THROW one"], (K) => {
    const r = KR(K), q = KR(K), a = add3000(q), b = add3000(r);
    let l;
    const e = r.effect(() => { r.onCleanup(() => { l = [tr(() => a.e()), tr(() => q.destroy()), tr(() => b.e())]; }); });
    tr(() => e());
    const c = add3000(r);
    return [l[0], l[1], l[2] === CYCLE && b.c === 0 && tr(() => c.e()) === "ok" ? "THROW one" : l[2] + " " + b.c];
});
// a cascade at top level is one batch, a cascade inside a user batch does not close it, and the same after a trip
for (const where of ["top", "batch", "after-trip"])
    row("bracket " + where, [where === "batch" ? "0" : "0,2", "0,2", "0,1"], (K) => {
        const r = grow(K), k = r.signal(0), s = r.signal(0), x = r.signal(0), log = [], seen = [];
        let n = 0, inside;
        if (where === "after-trip") tr(() => r.dispose(runaway(r, () => ++n < MANY)));
        r.effect(() => { log.push(s()); });
        const c = r.computed(() => {
            const v = k();
            if (v === 0)
                for (let i = 0; i < 2; i++)
                    r.effect(() => { r.onCleanup(() => { s.set(s.peek() + 1); }); });
            return v;
        });
        c();
        if (where === "batch")
            r.batch(() => {
                k.set(1);
                c();
                inside = log.join();
            });
        else {
            k.set(1);
            c();
            inside = log.join();
        }
        r.effect(() => { seen.push(x()); });
        x.set(1);
        return [inside, log.join(), seen.join()];
    });
// rows of the old file that hold on both engines
row("five siblings, each cleanup disposes the next one", ["ok", "4,3,2,1,0", "0/0/0/0"], (K) => {
    const r = grow(K), log = [], kids = [];
    const e = r.effect(() => {
        for (let i = 0; i < 5; i++)
            kids.push(
                r.effect(() => {
                    r.onCleanup(() => {
                        log.push(i);
                        if (i % 2 === 0 || i === 3) r.dispose(kids[i === 4 ? 3 : i + 1]);
                    });
                })
            );
    });
    return [tr(() => r.dispose(e)), log.join(), counts(r)];
});
for (const eff of [true, false])
    row("disposed from its own body, a stranger in the same frame: " + (eff ? "effect" : "computed"), ["ok", 1, 3, "2/0/1/1", "2/0/0/0"], (K) => {
        const r = grow(K, 64), a = r.signal(0), q = r.signal(0);
        let on = false, N, E, runs = 0;
        const body = () => {
            a();
            if (on) {
                on = false;
                r.effect(() => {});
                r.dispose(N);
                E = r.untrack(() =>
                    r.effect(() => {
                        runs++;
                        q();
                    })
                );
                a();
                q();
            }
            return 1;
        };
        N = eff ? r.effect(body) : r.computed(body);
        if (!eff) N();
        on = true;
        const e = tr(() => {
            a.set(1);
            if (!eff) N();
        });
        const first = runs;
        q.set(1);
        q.set(2);
        const c = counts(r);
        r.dispose(E);
        return [e, first, runs, c, counts(r)];
    });
// old G6 owner-write: the re-run reads what its child's cleanup wrote, and does not run once more for it
row("an effect re-run whose child cleanup writes its source", [2, "ok", 2, 2, "4/2"], (K) => {
    const r = grow(K), k = r.signal(0), m = r.signal(0);
    let runs = 0;
    r.effect(() => {
        k();
        runs++;
        r.effect(() => {
            m();
            r.onCleanup(() => { if (k.peek() < 3) k.set(k.peek() + 1); });
        });
    });
    k.set(1);
    const n = runs;
    return [n, tr(() => k.set(2)), runs, k.peek(), live(r)];
});
// nodeSeq is an int32 that wraps: the window crosses 2^31 and 0
const SEQ = "var nodeSeq = 1 | 0;";
const WRAPS = [2147483000, -600];
const wrapRun = async (text, seq) => {
    const K = await load(rep(text, SEQ, "var nodeSeq = " + seq + ";"));
    return ["program dispose", "program old_cleanups_kept", "limit-events-paired", "edge: B new nodes pass"].filter((n) => !same(n, K));
};

// ---- the tests --------------------------------------------------------------------------------------------------------------------------------
const run = (name, K) => { try { return ROWS.get(name).program(K); } catch (e) { return ["ROW THREW " + em(e)]; } };
const fits = (entry, got) => entry.want === AROUND_END ? got[0] === "ends" && fitsAfter(got.slice(1)) : isDeepStrictEqual(got, entry.want);
// the assertion of a row: a red around row says what the first reset() did
const check = (name, got) => {
    const w = ROWS.get(name).want;
    if (w === AROUND_END) assert.ok(fits(ROWS.get(name), got), says(got));
    else assert.deepEqual(got, w);
};
function same(name, K) {
    try { return fits(ROWS.get(name), run(name, K)); } catch { return false; }
}
// the "around" rows throw errors nested as deep as the stack allows, and tr() turns them into text
it("the text of an error: exact up to EM_DEPTH nested lists, cut below, no overflow", () => {
    const nest = (n) => { let e = new Error("x (y)"); while (n-- > 0) e = new AggregateError([e]); return e; };
    const text = (n, inner) => "AGG[".repeat(n) + inner + "]".repeat(n);
    assert.equal(EM_DEPTH, 100);
    assert.equal(em(nest(100)), text(100, "x"));
    assert.equal(em(nest(101)), text(100, "AGG[...]"));
    assert.equal(tr(() => { throw nest(50000); }), "THROW " + text(100, "AGG[...]"));
    const wide = (n, first) => new AggregateError([first, ...Array(n - 1).fill(new Error("b"))], "", { cause: 1 });
    assert.equal(em(wide(8, nest(1))), "AGG[AGG[x],b,b,b,b,b,b,b]+cause");
    assert.equal(em(wide(9, nest(1))), "AGG[9xAGG[x]]+cause");
    let e = wide(9, new Error("a"));
    for (let i = 0; i < 50000; i++) e = wide(9, e);
    assert.equal(em(e), "AGG[9x".repeat(100) + "AGG[...]" + "]+cause".repeat(100));
});
describe("the limit of a disposal that never settles (R-2, R-7)", () => {
    for (const [name, { want, program, M }] of ROWS)
        it(name, () => check(name, program(M)));
});
it("a red around row fails with the first reset()'s error in its message", () => {
    const got = ["CAP", ...settle(keptProgram(LOW))];   // red on purpose
    let caught = null;
    try { check("around rerun_pull", got); } catch (e) { caught = e; }
    assert.ok(caught !== null, "check() did not throw");
    assert.equal(caught.message,
        "got [\"CAP\",\"kept\",\"survivors\",\"ok\",\"0/0\"]; the README reset contract allows \"ends\" + one of " +
        "[[\"ok\",\"0/0\",\"ok\",\"0/0\"],[\"threw\",\"0/0\",\"ok\",\"0/0\"],[\"kept\",\"survivors\",\"ok\",\"0/0\"]]; the first reset(): " +
        "AggregateError: [lite-signal] reset: cleanups kept creating nodes (1 still live after 3 counted rounds, maxFlushPasses) | AGG[]; live after it 1/0");
});
// T6: the oracle of AFTER
it("the README reset contract: three ends, and no one-column change of them fits", () => {
    assert.deepEqual(AFTER, [
        ["ok", "0/0", "ok", "0/0"],
        ["threw", "0/0", "ok", "0/0"],
        ["kept", "survivors", "ok", "0/0"]
    ]);
    const vals = [["ok", "threw", "kept"], ["0/0", "17/0", "survivors"], ["ok", "THROW x"], ["0/0", "17/0"]];
    const fit = [];
    for (const w of AFTER)
        for (let i = 0; i < 4; i++)
            for (const v of vals[i]) {
                if (v === w[i]) continue;
                const g = w.slice();
                g[i] = v;
                if (fitsAfter(g)) fit.push(g.join());
            }
    assert.deepEqual(fit, ["threw,0/0,ok,0/0", "ok,0/0,ok,0/0"]);
});
if (!OVERRIDE) {
    describe("nodeSeq wraps inside the window", () => {
        for (const seq of WRAPS)
            it("nodeSeq starts at " + seq, async () => { assert.deepEqual(await wrapRun(LOW_TEXT, seq), []); });
        it("mutant: the birth test without the wrap is caught", async () => {
            assert.deepEqual(await wrapRun(rep(LOW_TEXT, "((c.id - tdSeq) | 0) >= 0", "c.id >= tdSeq"), 2147483000), [
                "program dispose",
                "program old_cleanups_kept",
                "limit-events-paired"
            ]);
        });
    });
    describe("must-fail control: without the limit no runaway program ends", () => {
        const NOLIMIT = rep(rep(LOW_TEXT, CHECK_CHILD, "false) { mute = c;"), CHECK_TOP, "false) mute = n;");
        for (const name of Object.keys(PROGRAMS))
            it(name + (name === "self_oncleanup" ? " ends by itself" : " reaches the cap of its counter"), async () => {
                const got = runProgram(await load(NOLIMIT), name, Math.min(PROGRAMS[name][0], MANY));
                assert.equal(got[0], name === "self_oncleanup" ? 1 : "CAP");
            });
    });
    const FRESH = "if (tdOpen === 0 && tdFresh === 0) { tdFresh = 1;",
        REST = "if (--tdWalks === 0) tdBudget -= (nodeSeq - tdSeq) | 0;";
    const NOT_SILENT = "(mute === null || ((tdBudget + 5000 - ((nodeSeq - tdSeq) | 0)) | 0) >= 0)";
    const nth = (t, from, to, n, of) => {
        let i = 0;
        const out = rep(t, from, "\u0000", of).replace(/\u0000/g, () => (i++ === n ? to : from));
        return out;
    };
    const MUTANTS = [
        // [name, edit of the low copy, rows that must all fail]
        ["no limit for children", (t) => rep(t, CHECK_CHILD, "false) { mute = c;"), ["limit-trip", "program dispose"]],
        ["no limit for a node disposed directly", (t) => rep(t, CHECK_TOP, "false) mute = n;"), ["budget-sum-flush"]],
        [
            "pool length not in the budget",
            (t) => rep(t, "tdBudget = 5000 + " + POOL_LEN + ";", "tdBudget = 5000;", CHARGES),   // every charge site (3; 4 on 51f142ea with leafDispose's prologue)
            ["program one_for_one", "edge: B new nodes pass"]
        ],
        ["one off", (t) => rep(t, CHECK_CHILD, "((tdBudget - x) | 0) <= 0) { mute = c;"), ["edge: B new nodes pass", "program dispose"]],
        ["trip without an error, child", (t) => rep(t, "mute = c; errs = tripError(errs);", "mute = c;"), ["limit-trip", "program reset"]],
        ["trip without an error, direct", (t) => rep(t, "if (mute !== null) errs = tripError(errs);", ""), ["budget-sum-flush"]],
        [
            "older children lose their cleanups",
            (t) => rep(t, "((c.id - tdSeq) | 0) >= 0 &&", ""),
            ["limit-old-cleanups-kept", "program old_cleanups_kept"]
        ],
        ["an older node disposed directly loses its cleanups", (t) => rep(t, "((n.id - tdSeq) | 0) >= 0 &&", ""), ["old-direct-after-trip"]],
        [
            "no exemption for small disposals, child",
            (t) => rep(t, "mute === null && x > 1000 &&", "mute === null &&"),
            ["limit-collateral-batch", "program two_registries"]
        ],
        [
            "no exemption for small disposals, direct",
            (t) => rep(t, "if (x > 1000 && ((n.id", "if (((n.id"),
            ["exempt-direct", "program owners5_flush"]
        ],
        [
            "a stripped node still runs its cleanups",
            (t) => rep(t, "if (mute !== null) n.cleanupFn = undefined;", "if (false) n.cleanupFn = undefined;"),
            ["limit-trip", "edge: B + 1 new nodes trip"]
        ],
        ["nodes after a stripped one are stripped too", (t) => rep(t, "if (mute === n) mute = null;", ""), ["limit-old-cleanups-kept"]],
        ["op 2 silent at the first step", (t) => nth(t, NOT_SILENT, "mute === null", 0, 2), ["limit-events-paired"]],
        ["op 4 and onDisconnect silent at the first step", (t) => nth(t, NOT_SILENT, "mute === null", 1, 2), ["limit-events-paired"]],
        ["op 2 never silent", (t) => nth(t, NOT_SILENT, "true", 0, 2), ["limit-op2-hook"]],
        ["op 4 and onDisconnect never silent", (t) => nth(t, NOT_SILENT, "true", 1, 2), ["limit-second-step-mutes", "program ondisconnect_adds"]],
        // rungc-163: disposeGuarded's leaf return (after tryLeafDispose) and rung A's finally also write tdFresh = tdOpen; these two mutants keep to the flush's line
        ["no new budget after a flush", (t) => rep(t, "tdFresh = tdOpen;   // the operation is over", "// the operation is over"), ["limit-next-op-recharged"]],
        ["a flush inside an open operation renews the budget", (t) => rep(t, "tdFresh = tdOpen;   // the operation is over", "tdFresh = 0;   // the operation is over"), ["budget-other-flush-inside"]],
        [
            "a budget per registry",
            (t) =>
                rep(
                    t,
                    "var dyingHead = null, dyingCount = 0, tdWalks = 0, tdSeq = 0;",
                    "var dyingHead = null, dyingCount = 0, tdWalks = 0, tdSeq = 0; var tdOpen = 0, tdFresh = 0, tdBudget = 0;"
                ),
            ["budget-sum-three-registries", "budget-sum-reset"]
        ],
        ["dispose does not charge the budget", (t) => nth(t, REST, "--tdWalks;", 0, 3), ["budget-sum-dispose"]],
        ["a re-run does not charge the budget", (t) => nth(t, REST, "--tdWalks;", 1, 3), ["budget-sum-flush"]],
        ["reset does not charge the budget", (t) => nth(t, REST, "--tdWalks;", 2, 3), ["budget-sum-reset"]],
        [
            "a trip per node instead of one error",
            (t) => rep(t, "if (errs[errs.length - 1] instanceof WalkCycleError) return errs;", ""),
            ["limit-trip"]
        ],
        // reset()'s bound: the first reset() returns with survivors live
        ["reset's bound returns without its error", (t) => rep(t, "if (resetFail !== null) {", "if ((resetFail = null) !== null) {"), ["settle: cleanups kept creating nodes"]],
        // the counted rounds outlive the call: the second reset() throws at once, nodes stay live
        [
            "the bound of reset() does not restart with each call",
            (t) =>
                rep(
                    rep(t, "let counted = 0;", ""),
                    "var dyingHead = null, dyingCount = 0, tdWalks = 0, tdSeq = 0;",
                    "var dyingHead = null, dyingCount = 0, tdWalks = 0, tdSeq = 0; var counted = 0;"
                ),
            ["settle: cleanups kept creating nodes"]
        ]
    ];
    describe("mutants of the limit: each is killed by every row it names", () => {
        for (const [name, edit, rows] of MUTANTS)
            it(name, async () => {
                const K = await load(edit(LOW_TEXT));
                for (const n of rows) assert.ok(ROWS.has(n) && ROWS.get(n).M === LOW, "no such low row: " + n);
                assert.deepEqual(
                    rows.filter((n) => same(n, K)),
                    [],
                    "rows that did not see the mutant"
                );
            });
    });
}
