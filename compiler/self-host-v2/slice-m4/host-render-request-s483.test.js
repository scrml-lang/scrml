// host-render-request-s483.test.js — s483 (s483-host-render-request): host calls on the render path
// and in `<request>` bodies (gaps g-boot-render-host-call-hang-s482, g-boot-request-host-call-s482;
// RULED S483, ruling:user-voice-scrml.md-S483-host-calls-render-request).
//
//   Q15: "both — (a) a run cap on the render queue now, matching the S482 effect cap, so no shape can
//        hang; (b) the compile-time refusal: a markup interpolation or derived formula that reaches
//        unproven host code (hostChain, with the `pureHostFile` stdlib allow-list) is refused, as
//        `<effect>` bodies already are."
//   Q14: "apply hostChain in requestPass — a `<request>` body reaching unproven host code is refused
//        like an `<effect>` body."
//
// Pinned here:
//   1. Q15 (b), the compile — a render expression (an interpolation, a markup attribute value) or a
//      derived formula reaching an UNPROVEN host-backed function, directly or through a scrml wrapper
//      at any depth, is E-VALUE-WRITE-UNPROVEN naming the position and the chain (analyze.scrml
//      valueHostDiags, over hostChain). The allow-listed `scrml:math` stays proven; an initializer, a
//      locked value that reads no cell, and an event handler are not judged. Red on base 2d40d8407:
//      every refusal below compiled clean there (probe F9 hung the page). A `fn`-declared `<host>` binding
//      is proven in these positions (ruling:user-voice-scrml.md-S483-q15b-pure-marker) — pinned in
//      q15b-pure-marker-s483.test.js;
//   2. Q14 — a `<request>` body reaching unproven host code is E-REQUEST-WRITE-UNPROVEN (analyze.scrml
//      requestHostDiags) — probes F6 / F7 / G2 compiled on base and ran 100 times a click;
//   3. Q15 (a), the runtime backstop (happy-dom, the bootstrap runtime module): a render effect taken
//      from the render queue runs at most 100 times in one flush (`globalThis.__scrml_max_meta_runs`
//      overrides), logging the cycle once — on base the same drive never returned; and (s483 fix r2,
//      RULED S483, ruling:user-voice-scrml.md-S483-render-bound-time, "Time without yielding") the
//      stall bound ACROSS flushes: once the page has gone RENDER_STALL_MS (1000 ms;
//      `globalThis.__scrml_render_stall_ms` overrides) without yielding, a render effect's re-run is
//      skipped and the stall logged once, whether the loop's writes are caused (a request's settle) or
//      not (a microtask); a finite chain of any number of laps that finishes inside the bound, a long
//      chain of different runs, and a loop whose laps yield, all complete (the r1 lap cap stopped the
//      first and the last at 100);
//   4. Chromium (SCRML_BROWSER_TESTS=1), the COMPILED programs: probe F9 (p-R1_interp — an
//      interpolation whose glue clicks a button whose handler writes the cell it reads), probe R10
//      (p-R10_req_settle — the same loop through a `<request>`'s settle) and probe X2 (the glue's own
//      microtask writes) leave the page responsive, one log per stall; probe P5 (a finite 299-step
//      chain through `if=` arm remounts, no host code) completes as on base; probe P6 (the same ring
//      without a limit) is bounded;
//   5. s483 fix r3 (review r2): a runtime `^{}` block is under the same stall bound (pa-ruled:
//      S483-render-bound-covers-markup-meta; probes M1 / M1c — a `^{}` + `<request>` ring that froze the
//      page at load); a re-run is skipped only past STALL_MIN_RERUNS (3) re-runs in the watch AND the time
//      bound (probes loading_forever / M2b, a fake clock installed before load); every skipped effect runs
//      again once the page yields, and a loop that run restarts is stopped at its first re-run; the clock
//      is read at each update's start (slow laps stop about the bound in); a MessageChannel that never
//      delivers falls back to the load-time setTimeout.
//   6. s483 fix r4 (review r3): a rendering opportunity (`requestAnimationFrame`) ends a watch, so a page
//      that yields between tasks but falls behind a task backlog is not a stall (probe stream); a retry
//      whose re-run is skipped runs once more about the bound later, so a late write is never lost
//      (probes taskwrite / taskreq) and a real loop laps about once per bound; past twice the bound an
//      effect's second re-run is skipped whatever the count (probe slow_rerun).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { loadM2, frontEnd } from "./harness.js";
import { frontEndStdlib } from "../slice-m2/lowered.js";

const RUNTIME = join(import.meta.dir, "..", "slice-m1", "runtime", "runtime.js");

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (r) => r.diags.filter((d) => d.severity === "Error").map((d) => d.code);
const errMsgs = (r) => r.diags.filter((d) => d.severity === "Error").map((d) => `${d.code}: ${d.message}`);

// probe F9's glue: clicks the button whose handler writes `@n`
const HOST = `<host src="./glue.js">\n  clickB() -> int\n</host>\n`;
const CK = "function ck() -> int { return clickB(); }";
const P = (body, pre = "", head = HOST) => `${head}<program>\n${CK}\n${pre}\nlet <n:int=0/>\n${body}\n<p id="c">\${@n}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
const refused = (code, src, ...needles) => {
  const r = run(src);
  expect(errs(r)).toEqual([code]);
  for (const n of needles) expect(errMsgs(r)[0]).toContain(n);
};
const clean = (r) => {
  expect(errMsgs(r)).toEqual([]);
  return r;
};

// ---------------------------------------------------------------------------
// 1. Q15 (b) — render expressions and derived formulas
// ---------------------------------------------------------------------------
describe("s483 Q15 (b) — a render expression or derived formula reaching unproven host code is E-VALUE-WRITE-UNPROVEN", () => {
  test("probe F9: an interpolation through a wrapper is refused, naming the position, the chain and the fix", () => {
    refused("E-VALUE-WRITE-UNPROVEN", P(`<p id="o">\${ck() + @n}</p>`),
      "the interpolation: it calls `clickB()`, a `<host>`-backed function (§21.3.1), through `ck() → clickB()`",
      "a value position fails closed (§6.15)",
      "Call the host function from an event handler and keep its result in a cell, or compute the value in scrml");
  });

  test("a direct call, and a wrapper at depth two", () => {
    refused("E-VALUE-WRITE-UNPROVEN", P(`<p id="o">\${clickB() + @n}</p>`), "the interpolation: it calls `clickB()`, a `<host>`-backed function (§21.3.1) —");
    refused("E-VALUE-WRITE-UNPROVEN", P(`<p id="o">\${ck2() + @n}</p>`, "function ck2() -> int { return ck(); }"), "through `ck2() → ck() → clickB()`");
  });

  test("an attribute expression (`title=`, `if=`) is refused", () => {
    refused("E-VALUE-WRITE-UNPROVEN", P(`<p id="o" title=\${ck() + @n}>t</p>`), "the `title=` value on `<p>`: it calls `clickB()`");
    refused("E-VALUE-WRITE-UNPROVEN", P(`<p id="o" if=(ck() == @n)>t</p>`), "the `if=` condition on `<p>`: it calls `clickB()`");
  });

  test("a derived formula is refused at its declaration, once — its readers are not reported again", () => {
    refused("E-VALUE-WRITE-UNPROVEN", P(`<d:int=(ck() + @n)/>\n<p id="o" title=\${@d}>\${@d}</p>`),
      "the formula of derived `@d`: it calls `clickB()`", "is recomputed without end");
  });

  test("not judged (the ruling covers interpolations / attributes and derived formulas): a `let` seed, a locked value reading no cell, a handler", () => {
    clean(run(P(`let <s:int=(ck())/>\n<p id="o">\${@s + @n}</p>`)));
    clean(run(P(`<d:int=(ck())/>\n<p id="o">\${@d + @n}</p>`)));
    clean(run(P(`<button id="h" onclick=\${() => { const z = ck(); @n = z; }}>h</button>`)));
  });

  test("an interpolation calling no host function still compiles", () => {
    clean(run(P(`<p id="o">\${inc(@n)}</p>`, "function inc(x: int) -> int { return x + 1; }")));
  });

  test("a runtime `^{}` block with no single place is refused once, by the block rule (not again as a value position)", () => {
    const r = run(P(`<div if=(@n > -1)>^{ const q = meta.get("n"); const z = ck(); meta.emit(\`<p>\${q}</p>\`); }</div>`));
    expect(errs(r)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(errMsgs(r)[0]).toContain("this runtime `^{}` block calls `clickB()`");
  });
});

const MATH = `import { floor } from "scrml:math";\n`;
const stdRun = (src) => frontEndStdlib(mods, [{ path: "app.scrml", src }], "app.scrml");

describe("s483 Q15 (b) — the allow-list (pureHostFile) is reused, not `f.host is given`", () => {
  test("`scrml:math` floor in an interpolation, an attribute and a derived formula stays proven", () => {
    const src = `${MATH}<program>\nlet <n:int=0/>\n<d:int=(floor(1.5) + @n)/>\n<p id="o" title=\${floor(2.5) + @n}>\${floor(2.5) + @n}:\${@d}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
    const r = stdRun(src);
    expect(errMsgs(r)).toEqual([]);
    expect(r.stdlib.refused).toEqual([]);
  });

  test("a stdlib host module NOT on the list is refused in an interpolation, named by its module, never as a `<host>`", () => {
    const STD = "scrml:hb/index.scrml";
    const r = frontEnd(mods, [
      { path: STD, src: 'import:host { hf } from "./h.js";\n${\n    export fn f(x: int) -> int {\n        return hf(x);\n    }\n}\n' },
      { path: "app.scrml", src: `import { f } from "scrml:hb";\n<program>\nlet <n:int=0/>\n<p id="o">\${f(@n)}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n` },
    ], "app.scrml", { stdlibPaths: [STD] });
    expect(errs(r)).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    expect(errMsgs(r)[0]).toContain("the interpolation: it calls `f()`, a host-backed function of the stdlib module `scrml:hb`");
    expect(errMsgs(r)[0]).toContain("joins the compiler's proven list");
    expect(errMsgs(r)[0]).not.toContain("`<host>`");
  });
});

// ---------------------------------------------------------------------------
// 2. Q14 — `<request>` bodies
// ---------------------------------------------------------------------------
describe("s483 Q14 — a `<request>` body reaching unproven host code is E-REQUEST-WRITE-UNPROVEN", () => {
  test("probe F6: through a wrapper, naming the chain", () => {
    refused("E-REQUEST-WRITE-UNPROVEN", P(`let <r:int=0/>\n<request id="rq" deps=[@n]>\${ @r = ck(); }</><b>\${@r}</b>`),
      "this `<request>` body calls `clickB()`, a `<host>`-backed function (§21.3.1), through `ck() → clickB()`",
      "a `<request>` body fails closed as an `<effect>` body does (§6.7.7)");
  });

  test("probe F7: a direct call", () => {
    refused("E-REQUEST-WRITE-UNPROVEN", P(`let <r:int=0/>\n<request id="rq" deps=[@n]>\${ @r = clickB(); }</><b>\${@r}</b>`), "this `<request>` body calls `clickB()`, a `<host>`-backed function (§21.3.1) —");
  });

  test("probe G2: a host call as a server function's argument", () => {
    refused("E-REQUEST-WRITE-UNPROVEN", P(`let <r:int=0/>\n<request id="rq" deps=[@n]>\${ @r = srv(ck()); }</><b>\${@r}</b>`, "server function srv(a: int) -> int { return a; }"), "through `ck() → clickB()`");
  });

  test("whatever the request's dependencies: a mount-only request is refused too", () => {
    refused("E-REQUEST-WRITE-UNPROVEN", P(`let <r:int=0/>\n<request id="rq" deps=[]>\${ @r = ck(); }</><b>\${@r}</b>`), "this `<request>` body calls `clickB()`");
  });

  test("`scrml:math` in a request body stays proven; a request calling no host function still compiles", () => {
    const src = `${MATH}<program>\nlet <n:int=0/>\nlet <r:int=0/>\n<request id="rq" deps=[@n]>\${ @r = floor(2.5) + @n; }</><b>\${@r}</b>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
    expect(errMsgs(stdRun(src))).toEqual([]);
    clean(run(P(`let <r:int=0/>\n<request id="rq" deps=[@n]>\${ @r = inc(@n); }</><b>\${@r}</b>`, "function inc(x: int) -> int { return x + 1; }")));
  });
});

// ---------------------------------------------------------------------------
// 3. Q15 (a) — the render queue's run cap (the backstop)
// ---------------------------------------------------------------------------
let rt, dir;
let registered = false;
beforeAll(async () => {
  if (!globalThis.document) { GlobalRegistrator.register({ url: "http://localhost/" }); registered = true; }
  dir = mkdtempSync(join(tmpdir(), "s483-host-render-rt-"));
  copyFileSync(RUNTIME, join(dir, "scrml-runtime.js"));
  rt = await import(join(dir, "scrml-runtime.js"));
}, { timeout: 60000 });
afterAll(async () => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  if (registered) { await GlobalRegistrator.unregister(); registered = false; }
});

describe("s483 Q15 (a) — the render queue's run cap", () => {
  test("a render effect whose run writes the cell it reads (below the compiler's refusal) stops at 100 runs in one flush and logs the cycle once", async () => {
    const scope = rt.root.child();
    const n = rt.cell(0);
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    let runs = 0;
    let armed = false;
    try {
      rt.effect(scope, () => { runs++; const v = n.get(); if (armed) n.set(v + 1); });
      expect(runs).toBe(1);                          // the mount run
      armed = true;
      runs = 0;
      const t0 = Date.now();
      n.set(1);                                      // the click
      expect(Date.now() - t0).toBeLessThan(5000);
      expect(runs).toBe(100);
      expect(logged.length).toBe(1);
      expect(logged[0]).toContain("[scrml] render effect exceeded 100 runs in one update — possible infinite loop");
      runs = 0;
      n.set(1000);                                   // the next flush counts afresh
      expect(runs).toBe(100);
      // s483 r2: logged once per effect until the page yields (a loop that laps through a request
      // meets the cap in every lap's flush; it is reported once, not once a lap)
      expect(logged.length).toBe(1);
      await new Promise((r) => setTimeout(r, 5));    // the page yields
      runs = 0;
      n.set(2000);
      expect(runs).toBe(100);
      expect(logged.length).toBe(2);
    } finally {
      console.error = savedErr;
      scope.dispose();
    }
  });

  test("the cap is `globalThis.__scrml_max_meta_runs`; two render effects writing each other's reads settle too", async () => {
    await new Promise((r) => setTimeout(r, 5));      // the page yields: the last test's report is behind it (one per stall)
    const scope = rt.root.child();
    const a = rt.cell(0);
    const b = rt.cell(0);
    const logged = [];
    const savedErr = console.error;
    console.error = (...x) => logged.push(x.join(" "));
    globalThis.__scrml_max_meta_runs = 5;
    let armed = false;
    try {
      rt.effect(scope, () => { const v = a.get(); if (armed) b.set(v + 1); });
      rt.effect(scope, () => { const v = b.get(); if (armed) a.set(v + 1); });
      armed = true;
      a.set(1);
      expect(logged.length).toBeGreaterThan(0);
      expect(logged[0]).toContain("render effect exceeded 5 runs");
      expect(a.get()).toBeLessThan(20);
    } finally {
      delete globalThis.__scrml_max_meta_runs;
      console.error = savedErr;
      scope.dispose();
    }
  });

  test("a render effect that writes no cell runs once per change, as before (no log)", () => {
    const scope = rt.root.child();
    const n = rt.cell(0);
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    const seen = [];
    try {
      rt.effect(scope, () => { seen.push(n.get()); });
      for (let i = 1; i <= 150; i++) n.set(i);       // 150 flushes, one run each
      expect(seen.length).toBe(151);                 // the mount run + 150
      expect(logged).toEqual([]);
    } finally {
      console.error = savedErr;
      scope.dispose();
    }
  });
});

const macrotask = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// s492-ci-flakes — WHAT A STALL TEST MAY ASSERT ABOUT HOW FAR THE LOOP GOT (ruling:user-voice-scrml.md-S483-render-bound-time:
// "stop re-running render effects once the page has gone ~1 s without yielding … Cost accepted: the trip point
// depends on timing"). How many laps fit in the bound is the MACHINE's speed: `runs > 100` within a 50 ms
// bound failed on a slow CI runner that managed 15 (merge_group run 52795984372, slices 2/4). The ruled
// property is TIME, not a count, so these tests assert it directly and speed-free:
//   - the loop really lapped: at least STALL_MIN_RERUNS re-runs ran (runtime.js — a watch lets that many
//     re-runs through whatever the clock says, so this floor holds on any machine);
//   - it was stopped by the clock: the stall was logged no sooner than the bound after the write that began
//     it (the watch begins at that write's flush, so `logAt - t0 >= bound` holds on any machine, and a COUNT
//     cap — the r1 lap cap stopped this loop at 100 laps, a few ms on a fast machine — fails it).
//   Both need the watch to BEGIN at that write: a test first lets the page yield (`yieldPage`), else the watch a
//   previous flush began (the mount, or the previous test) is still open and, on a slow runner, already past
//   the bound when the write lands (measured: logged 0.3 ms after the write, under a 10% CPU quota).
// STALL_MIN_RERUNS and RENDER_STALL_MS are runtime.js's own constants (it exports neither), read from its source
// so a change there cannot leave these assertions pinned to a stale copy.
function runtimeConst(name) {
  const m = readFileSync(RUNTIME, "utf8").match(new RegExp(`^const ${name} = (\\d+);`, "m"));
  if (m === null) throw new Error(`runtime.js: no \`const ${name} = <int>;\` — update runtimeConst`);
  return Number(m[1]);
}
const STALL_MIN_RERUNS = runtimeConst("STALL_MIN_RERUNS");
// the page yields: the runtime's yield tick (a MessageChannel message posted when the open watch began) runs,
// ending that watch — two timer turns, as a `setTimeout(0)` may run before the tick (s483 r6 flake F/U)
const yieldPage = async () => { await macrotask(); await macrotask(); };

// s492-test-budgets — "NO FURTHER STALL OF THE BOUND" after a loop is stopped, asserted speed-free (same ruling).
// These tests used to run a 5 ms timer heartbeat and pin its largest gap `< 45` ms (bound 50 ms): any gap the
// MACHINE makes fails that — under `systemd-run -p CPUQuota=10%` the scheduler alone leaves ~92 ms gaps, with
// the runtime doing nothing wrong. What a further stall of the bound IS, by runtime.js's own rule: a watch that
// gives an effect a fresh bound lets it re-run STALL_MIN_RERUNS times whatever the clock says, and then on until
// the clock passes the bound — so one task holds MORE than STALL_MIN_RERUNS runs of it, on any machine. A
// stopped loop's retry runs an effect once and skips its re-run. So count each effect's runs per task (a task
// ends at a `setTimeout(0)` armed by its first counted run) and pin the most at STALL_MIN_RERUNS.
// LIMITATION (#2464 review LOW-1): this counts RUNS, so it cannot see a freeze that does not re-run anything — a
// retry path that busy-waits the bound and then skips (review mutant m5-retry-spin) passes it; the old heartbeat
// caught that, at the price of failing on the machine's own scheduling. No speed-free check here catches it (a
// heartbeat gap spanning the retry is >= the 50 ms bound under a 10% CPU quota with the runtime doing nothing
// wrong). The Chromium probes N3/N4 and chain_retry (below; SCRML_BROWSER_TESTS=1, local only) cover it: there the
// bound is the full RENDER_STALL_MS, and a retry freeze of it breaks their responsiveness assertions.
function perTaskRuns() {
  let task = 0;
  let armed = false;
  let max = 0;
  const seen = new Map();
  return {
    note(i) {
      if (!armed) { armed = true; setTimeout(() => { armed = false; task++; }, 0); }
      const k = `${task}:${i}`;
      const c = (seen.get(k) ?? 0) + 1;
      seen.set(k, c);
      if (c > max) max = c;
    },
    max: () => max,
  };
}

describe("s483 fix r2 — the stall bound (RULED S483, ruling:user-voice-scrml.md-S483-render-bound-time)", () => {
  // probe R10's runtime shape: a render effect reads `r` and (the host glue's click) writes `n`; a
  // request on `n` sets `r` when it settles — a microtask, so every lap is a NEW flush, and the
  // per-flush caps never see more than one run of either. The microtask chain never lets the page
  // yield: before the stall bound it hung.
  async function lapLoop(drive, { stallMs = 50 } = {}) {
    const scope = rt.root.child();
    const n = rt.cell(0);
    const r = rt.cell(0);
    const logged = [];
    const loggedAt = [];                             // performance.now() of each log (s492-ci-flakes)
    const savedErr = console.error;
    console.error = (...a) => { loggedAt.push(performance.now()); logged.push(a.join(" ")); };
    if (stallMs !== null) globalThis.__scrml_render_stall_ms = stallMs;
    let runs = 0;
    let armed = false;
    try {
      rt.requestOn(scope, r, [n], () => ({ on: n.peek() + 1, then: (v) => { r.set(v); } }));
      rt.effect(scope, () => { runs++; r.get(); if (armed) n.set(n.peek() + 1); });
      await yieldPage();                             // the mount run settles; its watch ends
      armed = true;
      await drive({ n, r, logged, loggedAt, runs: () => runs, reset: () => { runs = 0; } });
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  }
  const STALL_LOG = "[scrml] render effects stopped: the page has gone ";

  test("a loop lapping through a request's settle stops once the page has gone the bound without yielding, logged once; after the page yields, a write runs again (r5: the loop it restarts is not given another bound)", async () => {
    await lapLoop(async ({ n, r, logged, loggedAt, runs, reset }) => {
      reset();
      const t0 = performance.now();
      n.set(n.peek() + 1);                           // the click
      await macrotask();                             // before the stall bound the microtask chain never yielded: this never resolved
      const ms = performance.now() - t0;
      expect(ms).toBeGreaterThanOrEqual(50);
      expect(ms).toBeLessThan(5000);
      // not a lap count (the r1 lap cap stopped this at 100): it lapped, and the clock stopped it — see STALL_MIN_RERUNS
      expect(runs()).toBeGreaterThanOrEqual(STALL_MIN_RERUNS);
      expect(loggedAt[0] - t0).toBeGreaterThanOrEqual(50);
      expect(logged.length).toBe(1);
      expect(logged[0]).toContain(STALL_LOG + "50 ms without yielding to the browser");
      expect(r.peek()).toBe(n.peek() + 1);           // the request's last settle landed; the render re-run was skipped
      reset();
      n.set(n.peek() + 1);                           // the page yielded: the write runs the render again
      await macrotask();
      expect(runs()).toBeGreaterThanOrEqual(1);
      // s483 r5 (#2123 r4 review HIGH-1): the render was skipped in the last watch it ran in, so it is still
      // a stopped loop — the write runs it, and the loop that run restarts is stopped at its next re-run
      // (r2–r4: another full bound, frozen again and logged again — with two drivers, without end)
      expect(runs()).toBeLessThan(10);
      expect(logged.length).toBe(1);                 // the stall is reported once
    });
  });

  test("the bound is RENDER_STALL_MS, 1000 ms by default (`globalThis.__scrml_render_stall_ms` overrides)", async () => {
    await lapLoop(async ({ n, logged, loggedAt, runs, reset }) => {
      reset();
      const t0 = performance.now();
      n.set(n.peek() + 1);
      await macrotask();
      const ms = performance.now() - t0;
      expect(ms).toBeGreaterThanOrEqual(1000);
      expect(ms).toBeLessThan(10000);
      expect(logged.length).toBe(1);
      expect(logged[0]).toContain(STALL_LOG + "1000 ms without yielding");
      expect(loggedAt[0] - t0).toBeGreaterThanOrEqual(1000);   // stopped by the clock (see STALL_MIN_RERUNS)
      expect(runs()).toBeGreaterThanOrEqual(STALL_MIN_RERUNS);
    }, { stallMs: null });
  }, 30000);

  test("a FINITE chain of 150 laps through one render effect, every lap a microtask (review r1 HIGH-1: P5, rowmount150), completes: every value, no log", async () => {
    // a render effect mounts, for each new row, a row request whose settle appends the next row (an
    // infinite-load sentinel whose answer is already available)
    const scope = rt.root.child();
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    try {
      const xs = rt.cell([0]);
      const mounted = new Set();
      let renders = 0;
      let shownLen = 0;
      rt.effect(scope, () => {
        renders++;
        const v = xs.get();
        shownLen = v.length;
        for (const i of v) {
          if (mounted.has(i)) continue;
          mounted.add(i);
          const t = rt.cell(0);
          rt.requestOn(scope.child(), t, [], () => ({ on: i, then: (k) => { t.set(k); if (k + 1 < 150) xs.set([...xs.peek(), k + 1]); } }));
        }
      });
      await macrotask(20);
      expect(xs.peek().length).toBe(150);
      expect(shownLen).toBe(150);
      expect(renders).toBe(150);
      expect(logged).toEqual([]);
    } finally {
      console.error = savedErr;
      scope.dispose();
    }
  });

  test("an uncaused write stream bounds the same way (probe X2's shape: the render's own microtask writes what it reads) — one principle for caused and uncaused writes", async () => {
    const scope = rt.root.child();
    const logged = [];
    const loggedAt = [];
    const savedErr = console.error;
    console.error = (...a) => { loggedAt.push(performance.now()); logged.push(a.join(" ")); };
    globalThis.__scrml_render_stall_ms = 50;
    try {
      const n = rt.cell(0);
      let runs = 0;
      let armed = false;
      rt.effect(scope, () => { runs++; n.get(); if (armed) queueMicrotask(() => n.set(n.peek() + 1)); });
      await yieldPage();                             // s492-ci-flakes: the watch begins at the write below
      armed = true;
      runs = 0;                                      // count the re-runs only (the mount run is not one)
      const t0 = performance.now();
      n.set(1);
      const res = await Promise.race([macrotask().then(() => "yielded"), new Promise((x) => setTimeout(() => x("hung"), 10000))]);
      expect(res).toBe("yielded");
      // s492-ci-flakes: was `runs > 100` — a machine-speed pin (15 on a slow runner); see STALL_MIN_RERUNS
      expect(runs).toBeGreaterThanOrEqual(STALL_MIN_RERUNS);
      expect(loggedAt[0] - t0).toBeGreaterThanOrEqual(50);
      expect(logged.length).toBe(1);
      expect(logged[0]).toContain(STALL_LOG);
      armed = false;
      // s483 r6 (#2123 r5 review flake F/U): one more macrotask, so the runtime's own yield tick has run
      // (a `setTimeout(0)` can run before it, landing the write in the stall's own watch — skipped, shown at
      // the tick a few ms later; not lost, but not the "after the yield" this test means)
      await macrotask();
      runs = 0;
      n.set(-1);                                     // after the yield: runs as usual
      expect(runs).toBe(1);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  });

  test("only a RE-run past the count is skipped: a render effect mounted past the bound still runs its first run; after the yield, every one runs", async () => {
    const scope = rt.root.child();
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    globalThis.__scrml_render_stall_ms = 0;          // past the bound as soon as a watch begins
    try {
      const a = rt.cell(0);
      let runsA = 0;
      let runsB = 0;
      rt.effect(scope, () => { runsA++; a.get(); }); // the mount run
      await macrotask();
      a.set(1);                                      // a flush: a watch begins; A's first run in it runs
      expect(runsA).toBe(2);
      a.set(2);                                      // s483 r3: up to STALL_MIN_RERUNS (3) re-runs in a
      a.set(3);                                      // watch run whatever the clock says
      a.set(4);
      expect(runsA).toBe(5);
      expect(logged).toEqual([]);
      a.set(5);                                      // a 4th re-run during the same watch, past the bound: skipped
      expect(runsA).toBe(5);
      expect(logged.length).toBe(1);
      expect(logged[0]).toContain(STALL_LOG + "0 ms");
      rt.effect(scope, () => { runsB++; a.get(); }); // a mount during the stall: its first run runs
      expect(runsB).toBe(1);
      await macrotask(5);                            // the page yields: A's skipped run runs (s483 r3)
      expect(runsA).toBe(6);
      a.set(6);                                      // a new watch: each effect's first run in it runs
      expect(runsA).toBe(7);
      expect(runsB).toBe(2);
      expect(logged.length).toBe(1);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  });

  test("a chain of 120 DIFFERENT requests, each on the last one's target, with one interpolation reading them all: no bound, every value", async () => {
    const scope = rt.root.child();
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    // s492-ci-flakes: what this pins is that no COUNT stops a long chain of different runs (the r1 lap cap
    // stopped it at 100). Under the default 1000 ms bound it also asserted the machine runs 120 settles in a
    // second — the time bound tripped here under a 5% CPU quota (ruled: the trip point depends on timing).
    // A bound far past any runner's time keeps the count question and drops the speed one.
    globalThis.__scrml_render_stall_ms = 60000;
    try {
      const n = rt.cell(0);
      const rs = [];
      let prev = n;
      for (let i = 0; i < 120; i++) {
        const t = rt.cell(0);
        const dep = prev;
        rt.requestOn(scope, t, [dep], () => ({ on: dep.peek() + 1, then: (v) => { t.set(v); } }));
        rs.push(t);
        prev = t;
      }
      let shown = null;
      let renders = 0;
      rt.effect(scope, () => { renders++; shown = rs.reduce((a, c) => a + c.get(), 0); });
      await macrotask(20);
      expect(shown).toBe((120 * 121) / 2);           // r_i = i
      renders = 0;
      n.set(1);
      await macrotask(20);
      expect(shown).toBe((120 * 121) / 2 + 120);     // r_i = i + 1
      expect(renders).toBeGreaterThan(100);          // a re-render per settle
      expect(logged).toEqual([]);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  });

  // a loop of 150 laps, each answer from `answer(v)` — a later task of some kind
  async function yieldingLoop(answer, after = async () => { await macrotask(1); }) {
    const scope = rt.root.child();
    const n = rt.cell(0);
    const r = rt.cell(0);
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    let runs = 0;
    let armed = false;
    try {
      rt.requestOn(scope, r, [n], () => { const v = n.peek() + 1; return { on: answer(v), then: (x) => { r.set(x); } }; });
      rt.effect(scope, () => { runs++; r.get(); if (armed && n.peek() < 150) n.set(n.peek() + 1); });
      for (let i = 0; i < 5; i++) await after();
      armed = true;
      runs = 0;
      n.set(n.peek() + 1);
      for (let i = 0; i < 600 && r.peek() < 151; i++) await after();
      expect(n.peek()).toBe(150);
      expect(r.peek()).toBe(151);
      expect(runs).toBeGreaterThanOrEqual(149);
      expect(logged).toEqual([]);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  }

  test("a loop whose laps yield — answers through setTimeout, setImmediate or a MessageChannel — completes: 150 laps, no log (review r1 MED-1: the r1 lap cap stopped them at 100)", async () => {
    await yieldingLoop((v) => new Promise((res) => setTimeout(() => res(v), 0)));
    await yieldingLoop((v) => new Promise((res) => setImmediate(() => res(v))));
    const mc = new MessageChannel();
    const waiting = [];
    mc.port1.onmessage = () => { const f = waiting.shift(); if (f) f(); };
    try {
      await yieldingLoop((v) => new Promise((res) => { waiting.push(() => res(v)); mc.port2.postMessage(0); }));
    } finally {
      mc.port1.close();
    }
  }, 30000);

  test("a fake clock installed after the runtime loaded, advanced by the test between microtask awaits, does not trip it (review r1 MED-1)", async () => {
    const realST = globalThis.setTimeout;
    const fakeQ = [];
    const fakeST = (f) => { fakeQ.push(f); return fakeQ.length; };
    globalThis.setTimeout = fakeST;
    try {
      // each lap's answer is a fake timer; the test fires them and awaits microtasks only (the
      // jest / sinon pattern): the whole chain finishes well inside the bound, so it completes
      await yieldingLoop(
        (v) => new Promise((res) => fakeST(() => res(v))),
        async () => {
          for (const f of fakeQ.splice(0)) f();
          for (let i = 0; i < 20; i++) await Promise.resolve();
        },
      );
    } finally {
      globalThis.setTimeout = realST;
    }
  }, 30000);
});

// ---------------------------------------------------------------------------
// 3b. s483 fix r3 — the stall bound, review r2's findings
// ---------------------------------------------------------------------------
describe("s483 fix r3 — the stall bound: runtime `^{}` blocks, the re-run count, the re-run on the yield", () => {
  const STALL_LOG = "[scrml] render effects stopped: the page has gone ";
  const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* spin */ } };

  // console.error captured, `__scrml_render_stall_ms` set, a scope disposed at the end
  async function withStall(stallMs, fn) {
    const scope = rt.root.child();
    const logged = [];
    const loggedAt = [];                             // performance.now() of each log (s492-ci-flakes)
    const savedErr = console.error;
    console.error = (...a) => { loggedAt.push(performance.now()); logged.push(a.join(" ")); };
    if (stallMs !== null) globalThis.__scrml_render_stall_ms = stallMs;
    try {
      await fn(scope, logged, loggedAt);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  }

  // A FRESH runtime module, loaded after `setup()` replaced host globals (a fake clock, a dead
  // MessageChannel) — the runtime binds them at load. `teardown()` puts them back.
  async function freshRuntime(tag, setup, teardown, fn) {
    const d = mkdtempSync(join(tmpdir(), "s483-r3-" + tag + "-"));
    copyFileSync(RUNTIME, join(d, "scrml-runtime.js"));
    setup();
    let fresh;
    try {
      fresh = await import(join(d, "scrml-runtime.js"));
    } catch (err) {
      teardown();
      throw err;
    }
    const scope = fresh.root.child();
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    try {
      await fn(fresh, scope, logged);
    } finally {
      console.error = savedErr;
      teardown();
      scope.dispose();
      delete globalThis.__scrml_render_stall_ms;
      rmSync(d, { recursive: true, force: true });
    }
  }

  test("HIGH-1 (probe M1, pa-ruled:S483-render-bound-covers-markup-meta): a runtime `^{}` block's ring through a `<request>` (`meta.set` of the request's dependency) is bounded by the same stall bound, logged once", async () => {
    await withStall(50, async (scope, logged, loggedAt) => {
      const n = rt.cell(0);
      const r = rt.cell(0);
      let runs = 0;
      const afterLog = [];                           // performance.now() of each run once the stall is logged
      const tasks = perTaskRuns();                   // ... and how many of them one task holds
      rt.requestOn(scope, r, [n], () => ({ on: n.peek() + 1, then: (v) => { r.set(v); } }));
      await yieldPage();                             // s492-ci-flakes: the watch begins with the block's ring
      const t0 = performance.now();
      // the compiled `^{ meta.set("n", meta.get("r")); }`: every lap is the request's settle (a
      // microtask) re-running the block — a new flush each lap, below the block's per-flush cap.
      // Before r3 the block was outside the stall bound and the page never finished loading.
      rt.metaEffect(scope, document.createElement("div"), "m1", (task, meta) => {
        runs++;
        if (logged.length > 0) { afterLog.push(performance.now()); tasks.note(0); }
        n.set(meta.get(() => r.get()));
      });
      const res = await Promise.race([macrotask(20).then(() => "yielded"), new Promise((x) => setTimeout(() => x("hung"), 10000))]);
      expect(res).toBe("yielded");
      // s492-ci-flakes: was `runs > 100` — a machine-speed pin; see STALL_MIN_RERUNS (+1: the block's first run)
      expect(runs).toBeGreaterThanOrEqual(1 + STALL_MIN_RERUNS);
      expect(loggedAt[0] - t0).toBeGreaterThanOrEqual(50);
      expect(logged.length).toBe(1);
      expect(logged[0]).toContain(STALL_LOG + "50 ms without yielding");
      // STOPPED: nothing after the stall restarts it — not the re-run on the yield, not a delayed retry
      // (s492-stall-flakes: was `runs` unchanged over a `macrotask(30)` — a machine-speed pin. runtime.js
      // runs a stopped loop once more about the bound later (stallRetryLater, s483 r4): a retry lap runs the
      // block ONCE and skips its re-run, about once per bound, for as long as the ring lasts. A 30 ms wait
      // after a 20 ms one straddles the first retry's 50 ms timer, so under a 10% CPU quota it caught that
      // designed lap: off by exactly one, 109 vs 108.) So wait for the laps themselves — two retries past
      // the settle, however long they take — and assert what a stopped loop IS, speed-free: every lap after
      // the log runs the block once in its task (a restart with a fresh bound runs it more than
      // STALL_MIN_RERUNS times in one task, on any machine), the laps are a bound apart (a timer never fires
      // early; a slow machine only widens the gap), and the stall is not logged again.
      // s492-stall-flakes2 (#2482 review NIT): the retry laps are counted from the first run after the log — the
      // runs a bound or more after it — not from `runs` when the 20 ms wait returned: under a CPU quota a retry
      // lap can already have run by then, so that count depended on where the wait fell
      const retryLaps = () => afterLog.filter((t) => t - afterLog[0] >= 50 - 2).length;
      const waitFrom = performance.now();
      while (retryLaps() < 2 && performance.now() - waitFrom < 10000) await macrotask(5);
      expect(retryLaps()).toBeGreaterThanOrEqual(2);      // the designed retry laps ran (a write is never lost)
      expect(tasks.max()).toBe(1);
      for (let i = 1; i < afterLog.length; i++) expect(afterLog[i] - afterLog[i - 1]).toBeGreaterThanOrEqual(50 - 2);
      expect(logged.length).toBe(1);
    });
  }, 30000);

  test("HIGH-1: a `^{}` block's first run always runs, and a block re-run a few times in a slow stretch is not skipped", async () => {
    await withStall(0, async (scope, logged) => {
      const a = rt.cell(0);
      let runs = 0;
      rt.metaEffect(scope, document.createElement("div"), "m2", (task, meta) => { runs++; meta.get(() => a.get()); });
      expect(runs).toBe(1);
      await macrotask();
      for (let i = 1; i <= 4; i++) a.set(i);         // its first run in the watch + 3 re-runs: all run
      expect(runs).toBe(5);
      a.set(5);                                      // a 4th re-run, past the bound: skipped
      expect(runs).toBe(5);
      expect(logged.length).toBe(1);
      await macrotask(5);                            // the page yields: the skipped run runs
      expect(runs).toBe(6);
    });
  });

  test("MED-1 (probe loading_forever / M2b): one slow update that re-runs a display once or twice is not a loop — the display shows the cell, no log", async () => {
    await withStall(0, async (scope, logged) => {
      // the click sets a "loading" flag; a settle starts a heavy render; another settle clears the flag.
      // The flag's display re-runs once in the stretch — under r2 that re-run was skipped (the stretch
      // was past the bound) and never run again: "Loading" for good.
      const loading = rt.cell(false);
      const list = rt.cell(0);
      let shown = "";
      rt.effect(scope, () => { shown = loading.get() ? "Loading" : "Done"; });
      rt.effect(scope, () => { if (list.get() > 0) busy(5); });
      await macrotask();
      loading.set(true);
      await Promise.resolve().then(() => list.set(1));
      await Promise.resolve().then(() => loading.set(false));
      expect(shown).toBe("Done");
      expect(logged).toEqual([]);
    });
  });

  test("MED-1: a synchronous write, a busy stretch, a write — no batch (review r2 sync_handler_busy) — shows the last value", async () => {
    await withStall(0, async (scope, logged) => {
      const st = rt.cell("idle");
      let shown = "";
      rt.effect(scope, () => { shown = st.get(); });
      await macrotask();
      st.set("working");
      busy(5);
      st.set("done");
      expect(shown).toBe("done");
      expect(logged).toEqual([]);
    });
  });

  test("MED-1 (ii): every effect the stall skipped runs again once the page yields — the display catches up with the cell", async () => {
    await withStall(0, async (scope, logged) => {
      // a FINITE chain of 8 settles, each writing what a display reads, without a yield: past the
      // bound, the display's 4th re-run is skipped; after the yield it runs and shows the last value
      const x = rt.cell(0);
      let shown = -1;
      let runs = 0;
      rt.effect(scope, () => { runs++; shown = x.get(); });
      await macrotask();
      runs = 0;
      for (let i = 1; i <= 8; i++) { await Promise.resolve(); x.set(i); }
      expect(runs).toBe(4);                          // its first run in the watch + 3 re-runs
      expect(shown).toBe(4);
      expect(logged.length).toBe(1);
      expect(logged[0]).toContain("the skipped renders run again once the page yields");
      await macrotask(5);
      expect(shown).toBe(8);
      expect(runs).toBe(5);                          // once, not once per skipped write
      expect(logged.length).toBe(1);
    });
  });

  test("MED-1 (ii): a disposed effect the stall skipped is not run on the yield", async () => {
    await withStall(0, async (scope, logged) => {
      const x = rt.cell(0);
      const inner = scope.child();
      let runs = 0;
      rt.effect(inner, () => { runs++; x.get(); });
      await macrotask();
      for (let i = 1; i <= 5; i++) x.set(i);         // first run in the watch + 3 re-runs, then skipped
      expect(runs).toBe(5);
      inner.dispose();
      await macrotask(5);
      expect(runs).toBe(5);
      expect(logged.length).toBe(1);
    });
  });

  test("MED-1 (ii): a LOOP the re-run on the yield restarts is not given another second — stopped at its first re-run, not logged again; (r4) it laps once per bound after, never once per task", async () => {
    await withStall(50, async (scope, logged) => {
      const n = rt.cell(0);
      const r = rt.cell(0);
      let runs = 0;
      let armed = false;
      rt.requestOn(scope, r, [n], () => ({ on: n.peek() + 1, then: (v) => { r.set(v); } }));
      rt.effect(scope, () => { runs++; r.get(); if (armed) n.set(n.peek() + 1); });
      await macrotask();
      armed = true;
      const t0 = performance.now();
      n.set(n.peek() + 1);
      await macrotask(20);                           // the stall, the yield, the re-run on the yield
      const ms = performance.now() - t0;
      expect(ms).toBeLessThan(2000);                 // not a second stall of 50 ms per yield, forever
      expect(logged.length).toBe(1);
      // s483 r4 (#2123 r3 review MED-1): the skipped retry runs once more about one bound (50 ms) later, so
      // the loop laps about once per bound — each lap one run, then stopped again — not once per task
      // (r3: stopped for good, which also lost a later write from a task; protoA: once per task, 100% CPU)
      const settled = runs;
      await macrotask(260);
      const laps = runs - settled;
      expect(laps).toBeGreaterThanOrEqual(1);
      expect(laps).toBeLessThanOrEqual(8);           // ~5 at one per 50 ms; a loop let go would be thousands
      expect(logged.length).toBe(1);                 // not logged again
      armed = false;
      n.set(n.peek() + 1);                           // a later write: runs as usual, in a new watch
      await macrotask(5);
      expect(runs).toBeGreaterThan(settled);
    });
  });

  test("MED-2: a fake clock (performance.now + setTimeout) installed BEFORE the runtime loads, advanced synchronously by the test, does not trip it", async () => {
    const realST = globalThis.setTimeout;
    const realNow = performance.now;
    let fakeNow = 0;
    const fq = [];
    const advance = (ms) => {
      fakeNow += ms;
      for (;;) {
        fq.sort((p, q) => p.at - q.at);
        if (fq.length === 0 || fq[0].at > fakeNow) break;
        fq.shift().f();
      }
    };
    await freshRuntime("fakeclock", () => {
      performance.now = () => fakeNow;
      globalThis.setTimeout = (f, ms = 0) => { fq.push({ at: fakeNow + ms, f }); return fq.length; };
    }, () => {
      performance.now = realNow;
      globalThis.setTimeout = realST;
    }, async (fresh, scope, logged) => {
      // jest `advanceTimersByTime(3000)`: the click writes "saving" and arms a 3 s timer writing "saved"
      const status = fresh.cell("idle");
      let shown = "";
      fresh.effect(scope, () => { shown = status.get(); });
      for (let i = 0; i < 3; i++) await new Promise((r) => realST(r, 0));
      status.set("saving");
      globalThis.setTimeout(() => status.set("saved"), 3000);
      advance(3000);
      expect(shown).toBe("saved");                   // r2: "saving", with a false "infinite loop" log
      expect(logged).toEqual([]);
    });
  });

  test("MED-3: the clock is read at the start of each update — a loop whose every lap is slow stops about the bound in, not up to 64 laps later", async () => {
    await withStall(100, async (scope, logged) => {
      const n = rt.cell(0);
      const r = rt.cell(0);
      let runs = 0;
      let armed = false;
      rt.requestOn(scope, r, [n], () => ({ on: n.peek() + 1, then: (v) => { r.set(v); } }));
      rt.effect(scope, () => { runs++; r.get(); if (armed) { busy(30); n.set(n.peek() + 1); } });
      await macrotask();
      armed = true;
      runs = 0;
      const t0 = performance.now();
      n.set(n.peek() + 1);
      await new Promise((x) => setTimeout(x, 0));
      const ms = performance.now() - t0;
      armed = false;
      // r2 sampled the clock on the first re-run and every 64th: 64 laps of 30 ms, about 2 s
      expect(runs).toBeLessThan(12);
      expect(ms).toBeLessThan(600);
      expect(logged.length).toBe(1);
    });
  }, 30000);

  test("LOW-2: a MessageChannel that never delivers (replaced before load) — the load-time setTimeout ends the watch; later writes re-render", async () => {
    const RealMC = globalThis.MessageChannel;
    const realST = globalThis.setTimeout;
    await freshRuntime("deadmc", () => {
      globalThis.MessageChannel = class { constructor() { this.port1 = { onmessage: null }; this.port2 = { postMessage() {} }; } };
    }, () => {
      globalThis.MessageChannel = RealMC;
    }, async (fresh, scope, logged) => {
      globalThis.__scrml_render_stall_ms = 50;
      const a = fresh.cell(0);
      let shown = -1;
      fresh.effect(scope, () => { shown = a.get(); });
      a.set(1);
      await new Promise((r) => realST(r, 120));     // real yields, past the bound
      const seen = [];
      for (let i = 2; i <= 8; i++) {
        a.set(i);
        seen.push(shown);
        await new Promise((r) => realST(r, 0));
      }
      expect(seen).toEqual([2, 3, 4, 5, 6, 7, 8]);   // r2: the watch never ended — [1, 1, 1, …] from the 2nd
      expect(logged).toEqual([]);
    });
  });
});

describe("s483 fix r4 — a frame is a yield, a skipped retry runs again later, slow laps stop about twice the bound in", () => {
  const STALL_LOG = "[scrml] render effects stopped: the page has gone ";
  const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* spin */ } };

  // a FRESH runtime module loaded after `setup()` replaced host globals; `teardown()` puts them back
  async function freshRuntime(tag, setup, teardown, fn) {
    const d = mkdtempSync(join(tmpdir(), "s483-r4-" + tag + "-"));
    copyFileSync(RUNTIME, join(d, "scrml-runtime.js"));
    setup();
    let fresh;
    try {
      fresh = await import(join(d, "scrml-runtime.js"));
    } catch (err) {
      teardown();
      throw err;
    }
    const scope = fresh.root.child();
    const logged = [];
    const loggedAt = [];                             // performance.now() of each log (s492-stall-flakes2)
    const savedErr = console.error;
    console.error = (...a) => { loggedAt.push(performance.now()); logged.push(a.join(" ")); };
    try {
      await fn(fresh, scope, logged, loggedAt);
    } finally {
      console.error = savedErr;
      teardown();
      scope.dispose();
      delete globalThis.__scrml_render_stall_ms;
      rmSync(d, { recursive: true, force: true });
    }
  }
  // a MessageChannel that never delivers, and a `requestAnimationFrame` whose frames the test fires
  const deadMC = class { constructor() { this.port1 = { onmessage: null }; this.port2 = { postMessage() {} }; } };

  // s492-stall-flakes2 — WHERE A SLOW CHAIN IN ONE WATCH IS STOPPED, asserted speed-free (ruling:user-voice-scrml.md-
  // S483-render-bound-time: "stop re-running render effects once the page has gone ~1 s without yielding … Cost
  // accepted: the trip point depends on timing"). These tests used to pin the value shown at the stop (12 = the
  // first run + 3 re-runs; 4 likewise): every write is `busy(20)` apart against a 50 ms bound, so at normal speed
  // the re-run count (STALL_MIN_RERUNS) runs out at about 80 ms and the clock, past the bound, skips re-run 4. Under
  // `systemd-run -p CPUQuota=10%` the busy spin eats the period's quota and the scheduler holds the process ~90 ms
  // (a wall-clock spin then returns at once), so two writes are already past TWICE the bound — and runtime.js's
  // r4 slow-lap rule (`stallLong`: past 2 × the bound the count stops applying from an effect's second re-run in
  // the watch) skips re-run 2: 10 shown, not 12 (base and head, every run). That is the runtime as designed, on a
  // slow machine. So assert what runtime.js's stallSkips allows, on any machine, against the time the stall was
  // LOGGED (the log is written as the first skip is decided, and the watch began at or after `t0`):
  //   - the first re-run in a watch always ran (the skip needs an effect's second re-run at the least);
  //   - at most STALL_MIN_RERUNS re-runs ran (writes a busy spin apart are past the bound by then, at any speed);
  //   - the skip came the bound or more after the watch began (the clock stopped it, not a count);
  //   - it came before the count ran out only if the watch was past TWICE the bound (the slow-lap rule).
  // The last one keeps the old pin's bite at normal speed (a runtime that skips re-run 2 or 3 early — e.g. the
  // slow-lap rule at one bound — logs at ~40-60 ms, under twice the bound); under the quota a WALL-clock test cannot
  // tell it from the runtime doing nothing wrong. The exact trip point is pinned, at any speed, under a FAKE clock
  // by "the trip point of a slow chain, under a fake clock" (below).
  function stoppedInWatch({ first, shown, t0, logAt, bound }) {
    const reRuns = shown - first;
    expect(reRuns).toBeGreaterThanOrEqual(1);
    expect(reRuns).toBeLessThanOrEqual(STALL_MIN_RERUNS);
    expect(logAt - t0).toBeGreaterThanOrEqual(bound);
    if (reRuns < STALL_MIN_RERUNS) expect(logAt - t0).toBeGreaterThanOrEqual(2 * bound);
  }

  test("HIGH-1 (#2123 r3 review, probe stream): a rendering opportunity ends the watch — writes from tasks the runtime's own tick is queued behind are not taken for a stall", async () => {
    // The tick is a message queued behind every waiting task; a page with a backlog of tasks yields
    // between each but its tick arrives late. Modelled: a MessageChannel that never delivers, and
    // frames the test fires between the busy writes (each its own task in the browser). r3: the 5th
    // write was skipped as a stall, with a false "possible infinite loop" log.
    const RealMC = globalThis.MessageChannel;
    const realRaf = globalThis.requestAnimationFrame;
    const frames = [];
    await freshRuntime("frame", () => {
      globalThis.MessageChannel = deadMC;
      globalThis.requestAnimationFrame = (f) => { frames.push(f); return frames.length; };
    }, () => {
      globalThis.MessageChannel = RealMC;
      globalThis.requestAnimationFrame = realRaf;
    }, async (fresh, scope, logged, loggedAt) => {
      globalThis.__scrml_render_stall_ms = 50;
      const x = fresh.cell(0);
      const seen = [];
      fresh.effect(scope, () => { seen.push(x.get()); });
      const frame = () => { const fs = frames.splice(0); for (const f of fs) f(performance.now()); };
      frame();
      for (let i = 1; i <= 8; i++) { busy(20); x.set(i); frame(); }
      expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
      expect(logged).toEqual([]);
      expect(frames.length).toBeLessThanOrEqual(1);  // one frame callback pending at a time
      // with NO frame (a microtask-only loop never reaches one) the same writes are still bounded
      // (the last frame ended the last watch: the write of 9 begins a new one, at or after t0)
      let t0 = 0;
      for (let i = 9; i <= 16; i++) { busy(20); if (i === 9) t0 = performance.now(); x.set(i); }
      expect(logged.length).toBe(1);
      expect(logged[0]).toContain(STALL_LOG + "50 ms");
      // s492-stall-flakes2: was `seen.at(-1)` 12 — a machine-speed pin; see stoppedInWatch
      expect(seen.slice(9)).toEqual(Array.from({ length: seen.length - 9 }, (_, k) => 9 + k));  // each write, in order
      stoppedInWatch({ first: 9, shown: seen.at(-1), t0, logAt: loggedAt[0], bound: 50 });
      frame();                                       // a frame: the skipped run runs
      expect(seen.at(-1)).toBe(16);
    });
  });

  // s492-stall-flakes2 r2 (#2488 review LOW-A) — the trip point of a slow chain in one watch, EXACT and
  // speed-free: a fake `performance.now` (and `setTimeout`) installed before the runtime loads, as MED-2 does,
  // so the clock moves only when the test moves it. No MessageChannel tick arrives and there are no frames, so
  // one watch spans the chain. Against a 50 ms bound, by runtime.js's stallSkips / readStallClock:
  //   laps 20 ms apart: the write of 1 (t=0) is the watch's first run; re-runs 1-3 at 20/40/60 ms are within the
  //   count (at 60 the clock is past one bound, not two); re-run 4 at 80 ms is past the count and the bound:
  //   skipped and logged. Shown: 4.
  //   laps 35 ms apart: re-run 1 at 35 ms runs; re-run 2 at 70 ms is past one bound but not two — within the
  //   count, it runs; at 105 ms the watch is past TWICE the bound (stallLong) and re-run 3, an effect's second
  //   re-run or later, is skipped though the count has not run out. Shown: 3.
  // A count of 1 (mutant mS1) shows 3 and 2; the slow-lap rule at ONE bound (mS2) shows 3 and 2.
  for (const [lap, shownAtStop, logAt] of [[20, 4, 80], [35, 3, 105]]) {
    test(`LOW-A: the trip point of a slow chain, under a fake clock — laps ${lap} ms apart against a 50 ms bound show ${shownAtStop}, logged at ${logAt} ms`, async () => {
      const RealMC = globalThis.MessageChannel;
      const realRaf = globalThis.requestAnimationFrame;
      const realST = globalThis.setTimeout;
      const realNow = performance.now;
      let fakeNow = 1000;
      const fq = [];
      const advance = (ms) => {
        fakeNow += ms;
        for (;;) {
          fq.sort((p, q) => p.at - q.at);
          if (fq.length === 0 || fq[0].at > fakeNow) break;
          fq.shift().f();
        }
      };
      await freshRuntime("tripclock", () => {
        performance.now = () => fakeNow;
        globalThis.setTimeout = (f, ms = 0) => { fq.push({ at: fakeNow + ms, f }); return fq.length; };
        globalThis.MessageChannel = deadMC;
        globalThis.requestAnimationFrame = undefined;
      }, () => {
        performance.now = realNow;
        globalThis.setTimeout = realST;
        globalThis.MessageChannel = RealMC;
        globalThis.requestAnimationFrame = realRaf;
      }, async (fresh, scope, logged, loggedAt) => {
        globalThis.__scrml_render_stall_ms = 50;
        const x = fresh.cell(0);
        const seen = [];
        fresh.effect(scope, () => { seen.push(x.get()); });   // the mount's run: no flush, no watch
        const t0 = fakeNow;
        for (let i = 1; i <= 8; i++) { x.set(i); fakeNow += lap; }   // the clock alone moves: no timer is due
        expect(seen).toEqual(Array.from({ length: shownAtStop + 1 }, (_, k) => k));
        expect(logged.length).toBe(1);
        expect(logged[0]).toContain(STALL_LOG + "50 ms");
        expect(loggedAt[0] - t0).toBe(logAt);
        advance(0);                                  // the fallback yield timer armed past the bound: the skipped run runs
        expect(seen.at(-1)).toBe(8);
        expect(logged.length).toBe(1);
      });
    });
  }

  test("HIGH-1: a frame callback that finds a watch begun after it was asked asks again rather than ending that watch", async () => {
    const RealMC = globalThis.MessageChannel;
    const realRaf = globalThis.requestAnimationFrame;
    const frames = [];
    let port = null;
    await freshRuntime("frame2", () => {
      // a MessageChannel the test delivers by hand
      globalThis.MessageChannel = class { constructor() { const p1 = { onmessage: null }; this.port1 = p1; this.port2 = { postMessage() { port = p1; } }; } };
      globalThis.requestAnimationFrame = (f) => { frames.push(f); return frames.length; };
    }, () => {
      globalThis.MessageChannel = RealMC;
      globalThis.requestAnimationFrame = realRaf;
    }, async (fresh, scope, logged) => {
      globalThis.__scrml_render_stall_ms = 50;
      const x = fresh.cell(0);
      const seen = [];
      fresh.effect(scope, () => { seen.push(x.get()); });
      x.set(1);                                      // watch W1 begins; a frame is asked for W1
      expect(frames.length).toBe(1);
      port.onmessage();                              // W1's tick: W1 ends
      x.set(2);                                      // W2 begins (no second frame asked while one is pending)
      expect(frames.length).toBe(1);
      frames.shift()(0);                             // the frame asked for W1 finds W2: it asks again
      expect(frames.length).toBe(1);
      for (let i = 3; i <= 7; i++) { busy(20); x.set(i); }   // still W2: bounded
      expect(logged.length).toBe(1);
      frames.shift()(0);                             // W2's frame: W2 ends, the skipped run runs
      expect(seen.at(-1)).toBe(7);
    });
  });

  test("MED-1 (#2123 r3 review, probes taskwrite / taskreq): a write arriving in the retry's watch is not lost — the skipped retry runs once more about the bound later", async () => {
    // r3: the effect re-queued on the yield ran once; a write in the same watch re-ran it, the re-run
    // was skipped as the retry's, and nothing ever ran it again — the display stayed stale for good.
    const realRaf = globalThis.requestAnimationFrame;
    await freshRuntime("retry", () => {
      globalThis.requestAnimationFrame = undefined;   // no frames (a hidden tab): the tick alone
    }, () => {
      globalThis.requestAnimationFrame = realRaf;
    }, async (fresh, scope, logged, loggedAt) => {
      globalThis.__scrml_render_stall_ms = 50;
      const x = fresh.cell(0);
      let shown = -1;
      let runs = 0;
      let late = false;
      let lateAt = 0;                                // when the late write was made (s492-stall-flakes2)
      let shownAt = 0;                               // when the last run ran
      fresh.effect(scope, () => {
        runs++;
        shown = x.get();
        shownAt = performance.now();
        // the late write: it lands in the retry's own watch, after the retry run
        if (late) { late = false; queueMicrotask(() => { lateAt = performance.now(); x.set(100); }); }
      });
      await yieldPage();                             // s492-stall-flakes2: the watch begins at the write of 1
      let t0 = 0;
      for (let i = 1; i <= 8; i++) { await Promise.resolve(); busy(20); if (i === 1) t0 = performance.now(); x.set(i); }
      // tripped (a finite slow chain: the ruled cost). s492-stall-flakes2: was `shown` 4 — a machine-speed
      // pin (2 under a 10% CPU quota); see stoppedInWatch
      expect(logged.length).toBe(1);
      stoppedInWatch({ first: 1, shown, t0, logAt: loggedAt[0], bound: 50 });
      late = true;
      await macrotask(5);                            // the yield: the retry run shows 8; the late write's
      expect(x.peek()).toBe(100);                    // re-run in that watch is skipped as the retry's
      expect(shown).toBe(8);
      // about the bound later: run once more. s492-stall-flakes2: was a fixed `macrotask(150)` (three bounds)
      // then `shown` 100 — a wait for the runtime's timer, timed by the test. Wait for the run itself, however
      // long the machine takes, and assert WHEN it came: the delayed retry (stallRetryLater) is armed at the
      // skip, after `lateAt`, for the bound, and a timer never fires early (2 ms for clock granularity) — so a
      // retry sooner than the bound (at half of it, say) fails here; the old fixed wait passed it
      const waitFrom = performance.now();
      while (shown !== 100 && performance.now() - waitFrom < 10000) await macrotask(5);
      expect(shown).toBe(100);                       // r3: 8 for good
      expect(shownAt - lateAt).toBeGreaterThanOrEqual(50 - 2);
      expect(logged.length).toBe(1);                 // not logged again
      const settled = runs;
      // (speed-free: any further retry would be armed, for one bound, before this three-bound timer)
      await macrotask(150);
      expect(runs).toBe(settled);                    // nothing more to show: no further runs
    });
  }, 30000);                                         // s492-stall-flakes2: room for the 10 s wait above

  test("LOW-1 (#2123 r3 review, probe slow_rerun): a loop whose every lap is slow stops about twice the bound in — the re-run count no longer applies there", async () => {
    globalThis.__scrml_render_stall_ms = 50;
    const scope = rt.root.child();
    const logged = [];
    const savedErr = console.error;
    let runs = 0;
    let runsAtLog = -1;
    console.error = (...a) => { if (runsAtLog < 0) runsAtLog = runs; logged.push(a.join(" ")); };
    try {
      const n = rt.cell(0);
      const r = rt.cell(0);
      let armed = false;
      rt.requestOn(scope, r, [n], () => ({ on: n.peek() + 1, then: (v) => { r.set(v); } }));
      rt.effect(scope, () => { runs++; r.get(); if (armed) { busy(60); n.set(n.peek() + 1); } });
      await macrotask();
      armed = true;
      runs = 0;
      n.set(n.peek() + 1);
      await macrotask();
      armed = false;
      // laps of 60 ms against a 50 ms bound: the first re-run (at ~60 ms) runs, the second (at ~120 ms,
      // past twice the bound) is skipped. r3 ran the count out first: four re-runs, ~240 ms frozen —
      // with 1 s laps at the default bound, five seconds.
      expect(runsAtLog).toBeLessThanOrEqual(3);
      expect(logged.length).toBe(1);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  });

  test("LOW-1: a first re-run past twice the bound still runs — one slow update is not a loop", async () => {
    globalThis.__scrml_render_stall_ms = 20;
    const scope = rt.root.child();
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    try {
      const status = rt.cell("idle");
      let shown = "";
      rt.effect(scope, () => { shown = status.get(); });
      await macrotask();
      await Promise.resolve();
      status.set("saving");
      busy(60);                                      // three bounds without a yield
      await Promise.resolve();
      status.set("saved");
      expect(shown).toBe("saved");
      expect(logged).toEqual([]);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  });
});

describe("s483 fix r5 — a stopped loop stays stopped across its drivers; the delayed retry runs only what is left to show", () => {
  async function withStall(stallMs, fn) {
    const scope = rt.root.child();
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    globalThis.__scrml_render_stall_ms = stallMs;
    try {
      await fn(scope, logged);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  }
  const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* spin */ } };

  test("HIGH-1 (#2123 r4 review, probe chain_retry K=2): a loop with two drivers is stopped once — one freeze, one log; after it the page answers and the loop laps about once per bound", async () => {
    // Each effect reads its own cell; its run's microtask writes its own cell (a self-loop) and the
    // other's. r4: each delayed retry's lap re-ran the OTHER effect outside its retry, with a fresh bound —
    // a stall of the bound, then another, back to back without end, logged every time (killed at 40 s
    // at the default bound; no timer task got through).
    await withStall(50, async (scope, logged) => {
      const K = 2;
      const c = Array.from({ length: K }, () => rt.cell(0));
      const runs = new Array(K).fill(0);
      let armed = false;
      let tasks = null;                              // s492: per-task run counts once the loop is stopped
      for (let i = 0; i < K; i++) {
        rt.effect(scope, () => {
          runs[i]++;
          if (tasks) tasks.note(i);
          c[i].get();
          if (armed) Promise.resolve().then(() => { c[i].set(c[i].peek() + 1); const j = (i + 1) % K; c[j].set(c[j].peek() + 1); });
        });
      }
      await macrotask();
      armed = true;
      c[0].set(1);
      await macrotask(20);                           // the stall (about the bound), the yield
      expect(logged.length).toBe(1);
      // the page answers over 12 bounds — r4 froze the bound, back to back
      const settled = runs[0] + runs[1];
      tasks = perTaskRuns();
      await macrotask(600);
      armed = false;
      const most = tasks.max();
      tasks = null;
      // s492: was a 5 ms heartbeat's largest gap `< 45` — the machine's scheduling; see perTaskRuns
      expect(most).toBeLessThanOrEqual(STALL_MIN_RERUNS);   // no further stall of the bound
      expect(logged.length).toBe(1);                 // reported once
      const laps = runs[0] + runs[1] - settled;
      expect(laps).toBeGreaterThanOrEqual(2);        // still lapping, about once per bound each
      expect(laps).toBeLessThanOrEqual(60);          // a loop let go would be thousands
    });
  }, 20000);

  test("HIGH-1: a stopped loop's mark clears after one watch it runs in without a skip — a later two-run update shows its last value at once", async () => {
    await withStall(50, async (scope, logged) => {
      const x = rt.cell(0);
      let shown = -1;
      rt.effect(scope, () => { shown = x.get(); });
      await macrotask();
      for (let i = 1; i <= 8; i++) { await Promise.resolve(); busy(20); x.set(i); }   // a finite slow chain trips
      expect(logged.length).toBe(1);
      await macrotask(5);                            // the yield: the skipped display runs again
      expect(shown).toBe(8);
      await macrotask(120);                          // a watch it ran in without a skip
      x.set(20);
      await Promise.resolve();
      x.set(21);                                     // re-run in the same watch: not deferred
      expect(shown).toBe(21);
      expect(logged.length).toBe(1);
    });
  });

  test("LOW-1 (#2123 r4 review, probe spurious3): the delayed retry does not run an effect again that has run since it was skipped", async () => {
    await withStall(50, async (scope, logged) => {
      const x = rt.cell(0);
      let shown = -1;
      let runs = 0;
      let late = false;
      rt.effect(scope, () => {
        runs++;
        shown = x.get();
        if (late) { late = false; queueMicrotask(() => x.set(x.peek() + 1000)); }   // lands in the retry's watch
      });
      await macrotask();
      for (let i = 1; i <= 8; i++) { await Promise.resolve(); busy(20); x.set(i); }   // a finite slow chain trips
      expect(logged.length).toBe(1);
      late = true;
      await macrotask(5);                            // the yield: the retry runs (8); its re-run (1008) is
      expect(shown).toBe(8);                         // skipped, and a delayed retry is armed
      x.set(5000);                                   // a later write runs it as usual
      expect(shown).toBe(5000);
      const runsAfterWrite = runs;
      await macrotask(150);                          // past the delayed retry
      expect(runs).toBe(runsAfterWrite);             // r4: one more run, nothing changed
      expect(shown).toBe(5000);
      expect(logged.length).toBe(1);
    });
  });
});

describe("s483 fix r6 — the watch a delayed retry begins is a retry for every effect in it", () => {
  async function withStall(stallMs, fn) {
    const scope = rt.root.child();
    const logged = [];
    const savedErr = console.error;
    console.error = (...a) => logged.push(a.join(" "));
    globalThis.__scrml_render_stall_ms = stallMs;
    try {
      await fn(scope, logged);
    } finally {
      delete globalThis.__scrml_render_stall_ms;
      console.error = savedErr;
      scope.dispose();
    }
  }

  test("HIGH-1 (#2123 r5 review, probe alt_gate): a ring gated by a stopped loop's value (open on every other lap) is stopped once — one freeze, one log; the page then answers", async () => {
    // Effect A is a self-ring whose every lap also bumps g. Effect B rings through b only while g is odd.
    // r4 / r5: in the delayed-retry lap where g turned even, B ran once without a skip and its stopped
    // mark cleared; the next lap made g odd and B started its own ring with a fresh bound — a freeze of
    // the bound in every two, a log each time, without end (r5 at the default bound: 50% frozen, 4 logs
    // in 8 s). r3 and r6: one freeze, one log.
    await withStall(50, async (scope, logged) => {
      const a = rt.cell(0);
      const b = rt.cell(0);
      const g = rt.cell(0);
      let ra = 0;
      let rb = 0;
      let armed = false;
      let tasks = null;                              // s492: per-task run counts once the loop is stopped
      rt.effect(scope, () => { ra++; if (tasks) tasks.note(0); a.get(); if (armed) Promise.resolve().then(() => { a.set(a.peek() + 1); g.set(g.peek() + 1); }); });
      rt.effect(scope, () => { rb++; if (tasks) tasks.note(1); b.get(); const gv = g.get(); if (armed && gv % 2 === 1) Promise.resolve().then(() => b.set(b.peek() + 1)); });
      await macrotask();
      armed = true;
      a.set(1);
      await macrotask(20);                           // the stall (about the bound), the yield
      expect(logged.length).toBe(1);
      // the page answers over 16 bounds — r5 froze the bound in every two
      const settled = ra + rb;
      tasks = perTaskRuns();
      await macrotask(800);
      armed = false;
      const most = tasks.max();
      tasks = null;
      // s492: was a 5 ms heartbeat's largest gap `< 45` — the machine's scheduling; see perTaskRuns
      expect(most).toBeLessThanOrEqual(STALL_MIN_RERUNS);   // no further stall of the bound
      expect(logged.length).toBe(1);                 // reported once (r5: a log every ~2 bounds)
      const laps = ra + rb - settled;
      expect(laps).toBeGreaterThanOrEqual(2);        // A still laps, about once per bound
      expect(laps).toBeLessThanOrEqual(80);          // a ring let go would be thousands
    });
  }, 20000);
});

// ---------------------------------------------------------------------------
// 4. Chromium (SCRML_BROWSER_TESTS=1; SCRML_CHROMIUM names the binary) — the COMPILED probes
// ---------------------------------------------------------------------------
const ON = process.env.SCRML_BROWSER_TESTS === "1";
const BIN = process.env.SCRML_CHROMIUM || "/usr/bin/chromium";
const suite = ON ? describe : describe.skip;
const PBASE = join(homedir(), ".cache", "scrml-agent-tmp", "host-render-request-s483");
// the reviewer's probe glue (p-R1_interp, p-R10_req_settle): every call clicks #b
const GLUE = "export function clickB() { const b = document.getElementById('b'); if (b) b.click(); return 0; }\n";
// probe X2's glue (p-X2_glue_microtask): the click comes from the glue's OWN microtask
const GLUE_X2 = "export function clickB() { queueMicrotask(() => { const b = document.getElementById('b'); if (b) b.click(); }); return 0; }\n";
// probes P5 / P6 (review r1): an `if=` / `else` pair whose arms each hold a mount request advancing the other
// arm's condition — no host code; P5 stops at 150, P6 never stops (a request ring through arm mounts)
const IF_STEPS = (adv, test) => `<program>\nfunction adv(s: int) -> int { return ${adv}; }\nlet <sa:int=0/>\nlet <sb:int=0/>\n` +
  `<div if=\${${test}}><request id="ea" deps=[]>\${ @sa = adv(@sb); }</>even</div>\n` +
  `<div else>odd<request id="eb" deps=[]>\${ @sb = adv(@sa); }</></div>\n` +
  `<p id="o">\${@sa + @sb}</p>\n<p id="c">\${@sb}</p>\n<button id="b" onclick=\${() => { @sa = 0; @sb = 0; }}>b</button>\n</program>\n`;
const META_RING = (display) => `<program>\nlet <n:int=0/>\nlet <r:int=0/>\n<request id="rq" deps=[@n]>\${ @r = @n + 1; }</>\n` +
  `<div>^{ meta.set("n", meta.get("r")); }</div>\n` + (display ? `<p id="o">\${@r}</p>\n` : "") +
  `<p id="c">\${@n}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
const LOADING = `<program>\nfunction spin(k: int) -> int {\n  let s: int = 0;\n  for (let i: int = 0; i < k; i = i + 1) { s = s + (i % 7); }\n  return s;\n}\n` +
  `let <k:int=0/>\nlet <big:int=0/>\nlet <done:int=0/>\n` +
  `<request id="rq" deps=[@k]>\${ @big = @k; }</>\n<request id="rq2" deps=[@big]>\${ @done = @big; }</>\n` +
  `<p id="o">\${@done == @k ? "Done" : "Loading"}</p>\n<p id="c">\${@big > 0 ? spin(@big) : 0}</p>\n` +
  `<button id="b" onclick=\${() => { @k = @k + 1500000000; }}>b</button>\n</program>\n`;
const COUPLED_META = `<program>\nlet <n:int=0/>\nlet <m:int=0/>\nlet <r:int=0/>\nlet <s:int=0/>\n` +
  `<request id="rq1" deps=[@n]>\${ @r = @n + 1; }</>\n<request id="rq2" deps=[@m]>\${ @s = @m + 1; }</>\n` +
  `<div>^{ meta.set("n", meta.get("r") + meta.get("s") - meta.get("s")); }</div>\n` +
  `<div>^{ meta.set("m", meta.get("s") + meta.get("r") - meta.get("r")); }</div>\n` +
  `<p id="o">\${@r + @s}</p>\n<p id="c">\${@n}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
// s483 r6 — #2123 r5 review HIGH-1, probes N4_alt_gate / N4b_alt_gate_top: the M1 ring, and a second ring
// through rq2 that is open only while @r is odd (every lap of the first flips @r's parity). `top` puts the
// two `^{}` blocks at body top instead of in markup.
const ALT_GATE = (top) => {
  const blk = (b) => top ? `^{ ${b} }\n` : `<div>^{ ${b} }</div>\n`;
  return `<program>\nlet <n:int=0/>\nlet <m:int=0/>\nlet <r:int=0/>\nlet <s:int=0/>\n` +
    `<request id="rq1" deps=[@n]>\${ @r = @n + 1; }</>\n<request id="rq2" deps=[@m]>\${ @s = @m + 1; }</>\n` +
    blk(`meta.set("n", meta.get("r"));`) + blk(`if (meta.get("r") % 2 == 1) { meta.set("m", meta.get("s")); }`) +
    `<p id="o">\${@r + @s}</p>\n<p id="c">\${@n}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
};
// s483 (s483-q15b-pure-marker): since Q15 (b) is built, the F9 / R10 / X2 interpolations over a binding NOT declared
// `fn` are refused at compile time (section 1). The run-time bound is the backstop for what the compiler cannot
// see: a binding declared `fn` (proven in a value position on its author's unchecked claim, §21.3.3 rule 11)
// whose glue is NOT in fact effect-free. So these probes declare the clicking glue `fn` — a false claim.
const LYING_FN = `<host src="./glue.js">\n  fn clickB() -> int\n</host>\n`;
const PL = (body) => P(body, "", LYING_FN);
// s483 q15b r1: a component whose prop is shown, for the use-site probes
const USE_CARD = `<card t:int=0>\n</> renders <b id="o">\${t}</b>\n`;
// s483 q15b r3: a locked field reading a constant-default sibling, for the A1 probes
const A1_CARD = `<card t:int=0>\n    <k:int=3/>\n    <v:int=(ck() + k)/>\n</> renders <b id="o">\${v}</b>\n`;
const PROBES = {
  // probe F9 (p-R1_interp): an interpolation whose glue clicks a button whose handler writes the cell it reads
  f9: { src: PL(`<p id="o">\${ck() + @n}</p>`), glue: GLUE },
  // probe R10 (p-R10_req_settle): the same loop through a `<request>`'s settle — a new flush each lap
  r10: { src: PL(`let <r:int=0/>\n<request id="rq" deps=[@n]>\${ @r = @n + 1; }</>\n<p id="o">\${ck() + @r}</p>`), glue: GLUE },
  // probe X2 (p-X2_glue_microtask): the loop's writes come from the glue's own microtask
  x2: { src: PL(`<p id="o">\${ck() + @n}</p>`), glue: GLUE_X2 },
  // s483 q15b r1 (#2150 review HIGH-1, probe use_site with X2=1): the X2 loop through a live use-site value —
  // a derived formula (§66.9 rule 1) the compiler now judges; here over the lying `fn` binding (the backstop case)
  x2use: { src: P(`<card t=(ck() + @n)/>`, "", LYING_FN + USE_CARD), glue: GLUE_X2 },
  // s483 q15b r3 (#2150 r2 review HIGH-1, probe a1_host with X2=1): the X2 loop through a locked field reading a
  // constant-default sibling (`<k:int=3/>`) that a use gives a live value (`<card k=(@n)/>`) — the field tracks
  // it (§66.9 rule 8), so the formula re-runs; here over the lying `fn` binding (the backstop case)
  x2a1: { src: P(`<card k=(@n)/>`, "", LYING_FN + A1_CARD), glue: GLUE_X2 },
  p5: { src: IF_STEPS("s < 150 ? s + 1 : s", "@sa <= @sb && @sb < 150"), glue: null },
  p6: { src: IF_STEPS("s + 1", "@sa <= @sb"), glue: null },
  // s483 r3 — review r2 HIGH-1, probes M1 / M1c: a runtime `^{}` block and a `<request>` in a ring
  // through `meta.set` — no host code, 0 diagnostics; on base and r2 the page never finished loading
  m1: { src: META_RING(true), glue: null },
  m1c: { src: META_RING(false), glue: null },
  // s483 r3 — review r2 MED-1, probe M2b: one slow update (a ~1.5 s render between two settles) that
  // re-runs the "Done" / "Loading" display once — r2 skipped that re-run and showed "Loading" for good
  m2b: { src: LOADING, glue: null },
  // s483 r5 — #2123 r4 review HIGH-1, probe N3_coupled_meta: two `^{}` + `<request>` rings, each block reading
  // the other's target — a loop with two drivers, no host code, 0 diagnostics. r4: ~1 s freezes back to back,
  // a log every second, a click not delivered for over 6 s
  n3: { src: COUPLED_META, glue: null },
  // s483 r6 — #2123 r5 review HIGH-1, probes N4_alt_gate / N4b_alt_gate_top: a ring gated by a stopped loop's
  // value — no host code, 0 diagnostics. r4 / r5: a ~1 s freeze in every ~2 s, a log each time, without end
  n4: { src: ALT_GATE(false), glue: null },
  n4b: { src: ALT_GATE(true), glue: null },
};
const STALL = "[scrml] render effects stopped: the page has gone 1000 ms without yielding to the browser";
// s483 r4 — runtime-level Chromium pages (#2123 r3 review probes stream / taskwrite): the page imports the
// bootstrap runtime and leaves its result in `window.__res`
const RT_SCEN = (body) => `import * as rt from "./rt.js";\nconst logged = [];\n` +
  `console.error = (...a) => { logged.push(a.join(" ")); };\n` +
  `const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms) {} };\n` +
  `const sleep = (ms) => new Promise((r) => setTimeout(r, ms));\nconst scope = rt.root.child();\n` +
  `const res = await (async () => {\n${body}\n})();\nwindow.__res = { ...res, logs: logged.length };\n`;
// s492-stall-flakes2 — the stream probe, sized by TIME, not a count. It was 2000 messages streamed 2 per ms and
// handled with `busy(3)` each: ~6 s of CPU at normal speed, so under `systemd-run -p CPUQuota=10%` (the browser is
// in the same cgroup) about a minute — past rtPage's 40 s wait on every run, with the runtime doing nothing wrong.
// What the probe needs is a page that yields between every message and is still behind by more than the bound
// (the runtime's MessageChannel tick is queued behind that backlog — r3 took it for a stall). So the worker posts
// the whole stream at once, and the page spends STREAM_BUSY_MS of WALL clock on each message — a wall-clock
// spin, so the backlog is at least (STREAM_N - 1) × STREAM_BUSY_MS, 2.5 bounds, on any machine (a slow one only
// lengthens it); every message stamps its post time and the page reports the largest lag it saw, which the test
// asserts is past twice the bound, so the probe cannot pass by never being behind. Few, longer messages keep it
// short under a CPU quota: the scheduler's hold on the process counts toward each spin, about 1 message per
// 100 ms period at 10%, ~6 s where 2000 short ones took a minute.
// s492-stall-flakes2 r2 (#2488 review LOW-B): one message per 40 ms slot let a frame in between EVERY message, so
// no watch held more than one re-run and the re-run COUNT was never exercised — a runtime that skips every re-run
// past STALL_MIN_RERUNS whatever the clock says (review mutant mH-no-clock) passed; the 2000-message probe caught
// it. So each slot is a BURST: STREAM_BURST - 1 short messages (STREAM_SHORT_MS each, well inside one frame
// interval, so one frame window holds the burst: more than STALL_MIN_RERUNS re-runs in one watch) and one long one
// that spins the rest of the slot. The backlog (slots × STREAM_BUSY_MS) and the total spin are what they were.
const STREAM_BUSY_MS = 40;                  // one slot: a burst's total wall-clock spin
const STREAM_BURST = 6;                     // messages per slot (> STALL_MIN_RERUNS + 1: a first run + 4 re-runs)
const STREAM_SHORT_MS = 1;                  // the spin of each short message in a burst
const STREAM_SLOTS = Math.ceil(2.5 * runtimeConst("RENDER_STALL_MS") / STREAM_BUSY_MS);
const STREAM_N = STREAM_SLOTS * STREAM_BURST;
const STREAM_LONG_MS = STREAM_BUSY_MS - (STREAM_BURST - 1) * STREAM_SHORT_MS;
const RT_PAGES = {
  // a worker streams messages faster than the page handles them: the page yields between every message but
  // falls behind by more than the bound — r3 took that for a stall
  "stream.html": `<script type="module" src="./stream.js"></script>`,
  "stream.js": RT_SCEN(`const x = rt.cell(0); let shown = -1;
  rt.effect(scope, () => { shown = x.get(); });
  await sleep(20);
  const N = ${STREAM_N}; let lag = 0;
  // the most messages handled between two frames (the page's own frame loop, to report the burst shape)
  let inFrame = 0, perFrame = 0, streaming = true;
  const onFrame = () => { inFrame = 0; if (streaming) requestAnimationFrame(onFrame); };
  requestAnimationFrame(onFrame);
  const w = new Worker("./stream-worker.js");
  await new Promise((done) => { w.onmessage = (e) => { const [i, at] = e.data; lag = Math.max(lag, performance.timeOrigin + performance.now() - at); busy(i % ${STREAM_BURST} === 0 ? ${STREAM_LONG_MS} : ${STREAM_SHORT_MS}); x.set(i); perFrame = Math.max(perFrame, ++inFrame); if (i === N) done(null); }; w.postMessage(N); });
  streaming = false;
  const atEnd = shown; await sleep(300);
  return { cell: x.peek(), atEnd, after: shown, n: N, lag, perFrame };`),
  "stream-worker.js": `onmessage = (e) => { const n = e.data; for (let i = 1; i <= n; i++) postMessage([i, performance.timeOrigin + performance.now()]); };\n`,
  // a finite slow chain (8 × 200 ms, the ruled cost: it trips), and a write from a timer queued during it
  // — r3 dropped that write for good (the display stayed 8)
  "taskwrite.html": `<script type="module" src="./taskwrite.js"></script>`,
  "taskwrite.js": RT_SCEN(`const x = rt.cell(0); let shown = -1;
  rt.effect(scope, () => { shown = x.get(); });
  await sleep(20);
  for (let i = 1; i <= 8; i++) { await Promise.resolve(); busy(200); x.set(i); if (i === 1) setTimeout(() => x.set(100), 0); }
  await sleep(1600);
  return { cell: x.peek(), after: shown };`),
  // s483 r5 — #2123 r4 review HIGH-1, probe chain_retry K=2: two self-looping effects, each kicking the
  // other through a settle; a 10 ms heartbeat over 6 s. r4: 92% frozen, a log every second
  "chain2.html": `<script type="module" src="./chain2.js"></script>`,
  "chain2.js": RT_SCEN(`const K = 2; const c = Array.from({ length: K }, () => rt.cell(0)); const runs = new Array(K).fill(0); let armed = false;
  for (let i = 0; i < K; i++) rt.effect(scope, () => { runs[i]++; c[i].get(); if (armed) Promise.resolve().then(() => { c[i].set(c[i].peek() + 1); const j = (i + 1) % K; c[j].set(c[j].peek() + 1); }); });
  await sleep(20); armed = true;
  const gaps = []; let last = performance.now(); const t0 = last; let stop = false;
  const hb = () => { const t = performance.now(); if (t - last > 150) gaps.push(Math.round(t - last)); last = t; if (!stop) setTimeout(hb, 10); };
  setTimeout(hb, 10);
  c[0].set(1);
  await sleep(6000);
  stop = true; armed = false;
  const elapsed = performance.now() - t0;
  return { elapsed, gaps, frozen: gaps.reduce((a, b) => a + b, 0), runs };`),
};
let browser, server, cdir, port;
beforeAll(async () => {
  if (!ON) return;
  if (!existsSync(BIN)) throw new Error(`SCRML_BROWSER_TESTS=1 but no Chromium at ${BIN} (set SCRML_CHROMIUM)`);
  mkdirSync(PBASE, { recursive: true });
  cdir = mkdtempSync(join(PBASE, "t-"));
  const { compileFile } = await import("../../../scripts/scrml-boot.ts");
  for (const [name, { src, glue }] of Object.entries(PROBES)) {
    const d = join(cdir, name);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "scrml.toml"), "");
    if (glue !== null) writeFileSync(join(d, "glue.js"), glue);
    writeFileSync(join(d, "app.scrml"), src);
    const r = await compileFile(join(d, "app.scrml"), { outDir: join(d, "dist") });
    const bad = r.diagnostics.filter((x) => x.severity === "error").map((x) => `${x.code}: ${x.message}`);
    if (bad.length > 0) throw new Error(`probe ${name} did not compile: ${bad.join("; ")}`);
  }
  server = createServer((req, res) => {
    const p = new URL(req.url, "http://localhost").pathname;
    if (p === "/favicon.ico") { res.writeHead(204); res.end(); return; }
    if (p.startsWith("/rt/")) {
      // s483 r4 — runtime-level pages: the runtime module, a scenario page, a worker
      const f = p.slice(4);
      if (f === "rt.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(readFileSync(RUNTIME)); return; }
      if (f in RT_PAGES) { res.writeHead(200, { "content-type": f.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(RT_PAGES[f]); return; }
      res.writeHead(404); res.end(); return;
    }
    const [, name, ...rest] = p.split("/");
    const f = join(cdir, name ?? "", "dist", rest.join("/") || "index.html");
    if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": f.endsWith(".js") ? "text/javascript" : "text/html" });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
  const { default: puppeteer } = await import("puppeteer");
  browser = await puppeteer.launch({ executablePath: BIN, headless: true, args: ["--no-sandbox"] });
}, { timeout: 300000 });
afterAll(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((r) => server.close(r));
  if (cdir) rmSync(cdir, { recursive: true, force: true });
});

// s492-test-budgets — A LOAD-TIME LOOP WAS STOPPED BY THE CLOCK, asserted as time, with a machine-speed backstop (ruling:user-voice-scrml.md-
// S483-render-bound-time: "stop re-running render effects once the page has gone ~1 s without yielding … Cost
// accepted: the trip point depends on timing"). These probes used to pin `before > 100`: how many laps fit in the
// 1000 ms bound, i.e. the machine's speed (the r1 lap cap stopped them at exactly 100). The ruled property is
// TIME, so assert it directly, in the direction a slow machine cannot break:
//   - the loop lapped: #c moved at least STALL_MIN_RERUNS times (runtime.js lets that many re-runs through in a
//     watch whatever the clock says, so this floor holds on any machine);
//   - the page went at least the bound without yielding AROUND THE LOOP'S LOG: an in-page 10 ms timer heartbeat,
//     started before any page script, records when each timer task ran, and a `console.error` wrapper records
//     when the runtime logged the loop (the first `[scrml]` message: the stall bound's, logged as it stops the
//     loop, or the per-flush cap's, logged in its first lap — either lies inside the freeze). The heartbeat gap
//     that SPANS that log is the freeze that contains it: at least RENDER_STALL_MS when the clock stopped the
//     loop, on any machine (a slower machine only lengthens a freeze). A COUNT stop (the r1 lap cap, or the
//     re-run count alone) ends the freeze after a few laps. (s492 r2: r1 took the LARGEST gap of the whole load;
//     under a 10% CPU quota the page's own loading makes gaps of up to 1400 ms whatever the loop does, so a
//     runtime capped at 50 laps passed — #2464 review MED-1.)
// RENDER_STALL_MS: the runtime's default bound (no override here), read from runtime.js itself.
const RENDER_STALL_MS = runtimeConst("RENDER_STALL_MS");
const LOAD_WATCH = () => {
  const beats = [performance.now()];
  const logs = [];
  window.__beats = beats;
  window.__scrmlLogAt = logs;
  const err = console.error;
  console.error = function (...a) {
    if (typeof a[0] === "string" && a[0].startsWith("[scrml]")) logs.push(performance.now());
    return err.apply(this, a);
  };
  const beat = () => { beats.push(performance.now()); setTimeout(beat, 10); };
  setTimeout(beat, 10);
  // s492-stall-flakes: when the page dispatched the probe's click (capture phase, before its handler runs)
  window.addEventListener("click", () => { if (window.__clickAt === undefined) window.__clickAt = performance.now(); }, true);
};
// around the first `[scrml]` log (ms): `span`, the heartbeat gap spanning it, and `fwd`, from the log to the
// first heartbeat after it (the part of that gap the loop ran AFTER its log); both null when there was no log
// or no beat after it
const spanOfLog = async (page) => page.evaluate(() => {
  const at = window.__scrmlLogAt[0];
  if (at === undefined) return { span: null, fwd: null };
  const beats = window.__beats;
  let prev = beats[0];
  for (const b of beats) {
    if (b <= at) { prev = b; continue; }
    return { span: b - prev, fwd: b - at };
  }
  return { span: null, fwd: null };
});
// THE SPAN'S LIMIT, and why `before > 100` stays beside it (s492 r2, r3). The span can only tell a count stop from
// a clock stop when the freeze is longer than whatever else ran in the same no-timer stretch. The page's own script
// evaluation runs there too (the loop starts at mount), so when the CPU is throttled hard enough that evaluation
// alone takes about the bound, a count stop passes it. Worst for R10, whose anchor (the per-flush cap's message,
// logged in lap 1) sits inside that evaluation stretch: under `systemd-run -p CPUQuota=10%`, count-stop runtimes
// gave R10 spans of 700-2300 ms (#2464 r2 re-review: a runtime stopping on the re-run count alone — it stops at
// 4-6 laps — 1021 ms, one capped at 50 laps 1200 ms, one at 150 laps 2299 ms; this lane's r3 runs: 1201, 800,
// 908 ms and, capped at 1000 laps, 702 ms), so there the span alone passes them. At normal speed every count stop
// spans 18-33 ms and the clock stop 1019-1031 ms (1300-2400 ms at 10%).
// R10 therefore also measures FORWARD from its log (`stallFwd`: the log to the first heartbeat after it), which
// leaves out the evaluation before the log; after a lap-1 log the clock stop still has most of the bound to run.
// Measured (r3): the clock stop 1004-1006 ms at normal speed and 1304-1596 ms at CPUQuota=10% (3 runs each); the
// count stops 4-13 ms at normal speed; at 10%, the re-run count alone and the 50- and 150-lap caps 4-301 ms (2 runs
// each), so R10 now fails them under throttle too. Asserted at 3/4 of the bound (the log comes a little after the
// watch began, so the forward part is the bound less that lead). THE LIMIT THAT REMAINS: a 1000-lap cap, at 10%,
// takes longer than the bound to run its laps (forward 201 ms in one run, 1399 ms in the next, and that run passed
// R10 whole) — at that speed a lap cap that large is not a count stop any time measure can tell from the clock,
// and `before > 100` cannot catch it either; only normal-speed runs catch it (forward 13 ms). The other probes
// log AT the stop (the stall bound's own message), so their forward part is ~0 and they keep the span alone.
// The lap count stays as a backstop for the span's limit on those probes: it catches a count stop under 100 laps
// (the re-run count alone stops at 4-6; a cap of 150 or 1000 laps passes it, and the span alone passes those at
// 10%, so on X2 / P6 / M1 / M1c such a cap is caught at normal speed only), while the clock stop has never come
// near 100 (>= 3,493 laps at CPUQuota=10%, ~300,000 at normal speed). It is a machine-speed pin (about 35x margin
// at 10%), kept because it never flaked (#2464 review; this lane's 10% runs) — a machine that fits under 100 laps
// in a second fails it with the runtime doing nothing wrong.
const stoppedByClock = ({ before, stallSpan, stallFwd }, { forward = false } = {}) => {
  expect(before).toBeGreaterThanOrEqual(STALL_MIN_RERUNS);   // it lapped
  expect(stallSpan).toBeGreaterThanOrEqual(RENDER_STALL_MS); // and the page froze the bound around its log
  // a lap-1 log (R10): the freeze ran on for most of the bound AFTER it (above)
  if (forward) expect(stallFwd).toBeGreaterThanOrEqual(RENDER_STALL_MS * 3 / 4);
  expect(before).toBeGreaterThan(100);                       // backstop for the span's limit (above)
};

/**
 * Load the compiled probe, read #c, click #b, and report whether the page answers within 8s: #c
 * before and after, the errors logged during the load and after the click, and how long the page went
 * without running a timer task around the loop's first log during the load (`stallSpan`, ms; LOAD_WATCH).
 */
async function clickProbe(name, { expectLog = true, loadLog = false, lapWatch = 0 } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror " + e.message));
  await page.evaluateOnNewDocument(LOAD_WATCH);
  await page.goto(`http://127.0.0.1:${port}/${name}/`);
  await page.waitForSelector("#c", { timeout: 10000 });
  for (let i = 0; i < 30 && (i < 3 || (loadLog && errors.length === 0)); i++) await new Promise((r) => setTimeout(r, 100));
  const before = Number(await page.evaluate(() => document.querySelector("#c").textContent));
  const { span: stallSpan, fwd: stallFwd } = await spanOfLog(page);
  const atLoad = errors.splice(0);
  page.click("#b").catch(() => {});
  const t = await Promise.race([
    (async () => {
      await new Promise((r) => setTimeout(r, 500));
      return Number(await page.evaluate(() => document.querySelector("#c").textContent));
    })(),
    new Promise((r) => setTimeout(() => r("PAGE UNRESPONSIVE after 8s"), 8000)),
  ]);
  const o = typeof t === "number" ? Number(await page.evaluate(() => document.querySelector("#o")?.textContent)) : null;
  // s492-stall-flakes — `lapWatch` (ms): wait, in the page, for the click to be DISPATCHED (not a fixed 500 ms —
  // under a CPU quota it can come later), then until `lapWatch` ms after it; report #o then and how long after
  // the click that was (`sinceClick`, page clock; read after #o, so never short). null: no click within 8 s.
  const late = lapWatch > 0 && typeof t === "number" ? await page.evaluate(async (wait) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const from = performance.now();
    while (window.__clickAt === undefined && performance.now() - from < 8000) await sleep(20);
    if (window.__clickAt === undefined) return null;
    while (performance.now() - window.__clickAt < wait) await sleep(20);
    const lo = Number(document.querySelector("#o")?.textContent);
    return { o: lo, sinceClick: performance.now() - window.__clickAt };
  }, lapWatch) : null;
  // console messages arrive over CDP after the page answers; a loop the click started reports once
  for (let i = 0; i < 30 && (i < 3 || (expectLog && errors.length === 0)); i++) await new Promise((r) => setTimeout(r, 100));
  page.close().catch(() => {});
  return { before, stallSpan, stallFwd, atLoad, clicks: typeof t === "number" ? t - before : t, errors, o, late };
}

suite("s483 host-render-request — Chromium, the compiled probes", () => {
  test("probe F9 (p-R1_interp, compiled): the page stays responsive, the cap logged once", async () => {
    const { before, atLoad, clicks, errors } = await clickProbe("f9");
    expect(before).toBe(0);                          // the mount run clicked before the handler was bound
    expect(atLoad).toEqual([]);
    // the click, then 100 render runs each clicking #b once
    expect(clicks).toBe(101);
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain("[scrml] render effect exceeded 100 runs in one update");
  }, 60000);

  test("probe R10 (p-R10_req_settle, compiled — the loop laps through a `<request>`'s settle): the page stays responsive, the loop reported once", async () => {
    const { before, stallSpan, stallFwd, atLoad, clicks, errors } = await clickProbe("r10", { loadLog: true });
    // The request's MOUNT settle re-runs the interpolation with the handler bound: a loop already, at
    // load. Each lap's flush meets the per-flush cap (the handler's read subscribes the interpolation to
    // `@n`), logged once; the request carries the loop into its settle's flush, lap after lap, until the
    // page has gone RENDER_STALL_MS without yielding — then the stall bound skips the render's re-run,
    // not logged a second time. Before r1: PAGE UNRESPONSIVE, the cap logged on
    // every lap; under the r1 lap cap it stopped at 100 laps (before = 100). How many laps fit in the
    // bound depends on the machine (the ruling accepts a timing-dependent trip point), so the stop is
    // asserted as time (stoppedByClock), the lap count kept only as its backstop.
    // the load's one log first (s492 r3): the clock assertions below read the time around it
    expect(atLoad.length).toBe(1);
    expect(atLoad[0]).toContain("[scrml] render effect exceeded 100 runs in one update");
    // s492: was `before > 100` alone — see LOAD_WATCH; forward from the lap-1 log (r3) — see THE SPAN'S LIMIT
    stoppedByClock({ before, stallSpan, stallFwd }, { forward: true });
    expect(typeof clicks).toBe("number");
    // s483 r5 (#2123 r4 review HIGH-1): the click runs the stopped loop's render again, and the loop it
    // restarts is still a stopped loop — stopped at its next re-run, lapping about once per bound, not
    // logged again (r2–r4: the click bought it another full second, frozen and logged again)
    expect(clicks).toBeGreaterThanOrEqual(1);
    expect(clicks).toBeLessThan(100);                // r4: > 101, the per-flush cap met again
    expect(errors).toEqual([]);
  }, 60000);

  test("probe X2 (p-X2_glue_microtask, compiled — the glue writes from its own microtask): the page loads and stays responsive, the stall logged once", async () => {
    // on base and under the r1 lap cap the page never finished loading
    const { before, stallSpan, atLoad, clicks, errors } = await clickProbe("x2", { loadLog: true });
    expect(atLoad.length).toBe(1);                  // the load's one log first (s492 r3)
    expect(atLoad[0]).toContain(STALL);
    stoppedByClock({ before, stallSpan });          // s492: was `before > 100` alone — see LOAD_WATCH
    expect(typeof clicks).toBe("number");
    // s483 r5 (#2123 r4 review HIGH-1): the click runs the stopped loop's render again, and the loop it
    // restarts is still a stopped loop — stopped at its next re-run, lapping about once per bound, not
    // logged again (r2–r4: the click bought it another full second, frozen and logged again)
    expect(errors).toEqual([]);
  }, 60000);

  test("s483 q15b r1 (#2150 review HIGH-1) — the X2 loop through a live use-site value: refused at compile over a binding NOT declared `fn`", async () => {
    // on e6f5ee26e this compiled clean and, under X2's glue, looped ~390k times at load until the stall bound
    const { compileFile } = await import("../../../scripts/scrml-boot.ts");
    const d = join(cdir, "x2use-nonfn");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "scrml.toml"), "");
    writeFileSync(join(d, "glue.js"), GLUE_X2);
    writeFileSync(join(d, "app.scrml"), P(`<card t=(ck() + @n)/>`, "", HOST + USE_CARD));
    const r = await compileFile(join(d, "app.scrml"), { outDir: join(d, "dist") });
    const bad = r.diagnostics.filter((x) => x.severity === "error");
    expect(bad.map((x) => x.code)).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    expect(bad[0].message).toContain("the use-site value `t=` of `<card>`: it calls `clickB()`, a `<host>`-backed function (§21.3.1), through `ck() → clickB()`");
  }, 60000);

  test("s483 q15b r1 — the same use-site X2 loop over a binding declared `fn` (a false claim, the backstop case): the page loads and stays responsive, the stall logged once", async () => {
    const { before, stallSpan, atLoad, clicks, errors } = await clickProbe("x2use", { loadLog: true });
    expect(atLoad.length).toBe(1);                  // the load's one log first (s492 r3)
    expect(atLoad[0]).toContain(STALL);
    stoppedByClock({ before, stallSpan });          // s492: was `before > 100` alone — see LOAD_WATCH
    expect(typeof clicks).toBe("number");
    expect(errors).toEqual([]);
  }, 60000);

  test("s483 q15b r3 (#2150 r2 review HIGH-1, probe a1_host) — the X2 loop through a locked field reading a sibling a use gives a live value: refused at compile over a binding NOT declared `fn`", async () => {
    // on r2 76fefbbad this compiled clean and, under X2's glue, looped 397707 times at load until the stall bound
    const { compileFile } = await import("../../../scripts/scrml-boot.ts");
    const d = join(cdir, "x2a1-nonfn");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "scrml.toml"), "");
    writeFileSync(join(d, "glue.js"), GLUE_X2);
    writeFileSync(join(d, "app.scrml"), P(`<card k=(@n)/>`, "", HOST + A1_CARD));
    const r = await compileFile(join(d, "app.scrml"), { outDir: join(d, "dist") });
    const bad = r.diagnostics.filter((x) => x.severity === "error");
    expect(bad.map((x) => x.code)).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    expect(bad[0].message).toContain("the initializer of locked field `@card.v`");
    expect(bad[0].message).toContain("a use gives it a live value");
    expect(bad[0].message).toContain("it calls `clickB()`, a `<host>`-backed function (§21.3.1), through `ck() → clickB()`");
  }, 60000);

  test("s483 q15b r3 — the same A1 X2 loop over a binding declared `fn` (a false claim, the backstop case): the page loads and stays responsive, the stall logged once", async () => {
    const { before, stallSpan, atLoad, clicks, errors } = await clickProbe("x2a1", { loadLog: true });
    expect(atLoad.length).toBe(1);                  // the load's one log first (s492 r3)
    expect(atLoad[0]).toContain(STALL);
    stoppedByClock({ before, stallSpan });          // s492: was `before > 100` alone — see LOAD_WATCH
    expect(typeof clicks).toBe("number");
    expect(errors).toEqual([]);
  }, 60000);

  test("probe P5 (review r1 HIGH-1, compiled, no host code — a finite 299-step chain through `if=` arm remounts) completes, as on base: o=299, no log", async () => {
    const { before, atLoad, clicks, errors, o } = await clickProbe("p5", { expectLog: false });
    expect(before).toBe(150);
    expect(atLoad).toEqual([]);
    expect(clicks).toBe(0);                          // the click resets both cells and the chain runs again to 150
    expect(o).toBe(299);
    expect(errors).toEqual([]);
  }, 60000);

  test("probe P6 (compiled, no host code — a request ring through `if=` arm remounts the analyzer does not refuse): bounded, the page loads and stays responsive, one log per stall", async () => {
    // on base the page never finished loading (gap g-boot-request-ring-if-arm-s483)
    const { before, stallSpan, atLoad, clicks, errors, late } = await clickProbe("p6", { loadLog: true, lapWatch: 5 * RENDER_STALL_MS });
    expect(atLoad.length).toBe(1);                  // the load's one log first (s492 r3)
    expect(atLoad[0]).toContain(STALL);
    stoppedByClock({ before, stallSpan });          // s492: was `before > 100` alone — see LOAD_WATCH
    expect(typeof clicks).toBe("number");
    // The click sets both cells to 0, so the `if=` test is true. Where the stall left the "even" arm mounted
    // and its test true, nothing remounts and the page shows 0. Where it left "odd" mounted (the `if=`
    // effect's re-run skipped), the test turning true remounts "even" and the ring runs again — as a STOPPED
    // loop (s483 r5: the click runs the stopped `if=` effect once, its next re-run is skipped and deferred;
    // each arm's request is a mount request, so every lap needs that effect): about one lap per bound, not
    // logged again. Which arm the stall leaves depends on timing (normal speed: "even"; a 10% CPU quota
    // often leaves "odd").
    // s492-stall-flakes: was, when nothing was logged, `o` 0 and `clicks` -before 500 ms after the click — true
    // of the "even" case only; in the "odd" case the silent slow laps give 3, 5, 7 …, and under a 10% CPU quota
    // the click itself may land after those 500 ms (4 of 7 runs failed on main, `o` 3 or 5113). Now, speed-free:
    // no log after the click, and at `lapWatch` after the click's dispatch (awaited, not timed) #o is at most
    // what a stopped ring reaches: each lap (one remount, +2 on #o) is the `if=` effect's one run in a watch —
    // the click's, or a delayed retry's, whose timer fires a bound or more after the last — so at most
    // 4 + sinceClick / bound laps (slack for the click's watch and a retry pending from the load). A click that
    // buys the ring a fresh bound laps thousands of times (and logs); a click whose write is lost shows the
    // load's #o (2 × before > 200).
    // s492-stall-flakes2 (#2482 review LOW): that ceiling admitted about twice the designed rate over a 2-bound
    // watch (a retry at HALF the bound, mutant r1, showed 7 there under a 10% CPU quota). Tightened from the
    // probe's arithmetic and measured data: every arm mount moves #o to the next odd number (the click's write
    // zeroes both; mount k shows 2k - 1), and the mounts after the click are the click's own, at most one retry
    // pending from the load, and one per bound after (a timer never fires early) — so #o <= 2 × (2 + sinceClick /
    // bound) - 1. Measured at 10%, "odd" left mounted: 11 at 5 s (6 mounts), 2 runs of 3; r1: 21. The watch is
    // now 5 bounds, so the 2 × rate a half-bound retry makes stands clear of the slack (ceiling 14 at 5 s).
    expect(errors).toEqual([]);
    expect(late).not.toBeNull();                     // the click was dispatched within 8 s
    expect(late.o).toBeLessThanOrEqual(2 * (2 + late.sinceClick / RENDER_STALL_MS));
  }, 60000);

  test("probe M1 (review r2 HIGH-1, compiled, no host code — a `^{}` block and a `<request>` in a ring through `meta.set`): the page loads and stays responsive, the stall logged once", async () => {
    // on base and r2 the page never finished loading: the block was outside the stall bound
    // (pa-ruled:S483-render-bound-covers-markup-meta — a runtime `^{}` block in markup is rendering work)
    const { before, stallSpan, atLoad, clicks, errors } = await clickProbe("m1", { loadLog: true });
    expect(atLoad.length).toBe(1);                  // the load's one log first (s492 r3)
    expect(atLoad[0]).toContain(STALL);
    stoppedByClock({ before, stallSpan });          // s492: was `before > 100` alone — see LOAD_WATCH
    expect(typeof clicks).toBe("number");
    // s483 r5 (#2123 r4 review HIGH-1): the click runs the stopped loop's render again, and the loop it
    // restarts is still a stopped loop — stopped at its next re-run, lapping about once per bound, not
    // logged again (r2–r4: the click bought it another full second, frozen and logged again)
    expect(errors).toEqual([]);
  }, 60000);

  test("probe M1c (the same ring, no render effect reading `@r`): the page loads and stays responsive, the stall logged once", async () => {
    const { before, stallSpan, atLoad, clicks, errors } = await clickProbe("m1c", { loadLog: true });
    expect(atLoad.length).toBe(1);                  // the load's one log first (s492 r3)
    expect(atLoad[0]).toContain(STALL);
    stoppedByClock({ before, stallSpan });          // s492: was `before > 100` alone — see LOAD_WATCH
    expect(typeof clicks).toBe("number");
    // s483 r5 (#2123 r4 review HIGH-1): the click runs the stopped loop's render again, and the loop it
    // restarts is still a stopped loop — stopped at its next re-run, lapping about once per bound, not
    // logged again (r2–r4: the click bought it another full second, frozen and logged again)
    expect(errors).toEqual([]);
  }, 60000);

  test("probe M2b (review r2 MED-1, compiled — one slow update re-runs the display once): it shows \"Done\", as on base, no log", async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push("pageerror " + e.message));
    try {
      await page.goto(`http://127.0.0.1:${port}/m2b/`);
      await page.waitForSelector("#o", { timeout: 10000 });
      expect(await page.evaluate(() => document.querySelector("#o").textContent)).toBe("Done");
      await page.click("#b");
      // the ~1.5 s render runs between the two settles; r2 left "Loading" for good
      await page.waitForFunction(() => document.querySelector("#o").textContent === "Done" && document.querySelector("#c").textContent !== "0", { timeout: 15000, polling: 100 });
      await new Promise((r) => setTimeout(r, 300));
      expect(await page.evaluate(() => document.querySelector("#o").textContent)).toBe("Done");
      expect(errors).toEqual([]);
    } finally {
      page.close().catch(() => {});
    }
  }, 60000);

  // s483 r4 — runtime-level pages
  async function rtPage(name) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push("pageerror " + e.message));
    try {
      await page.goto(`http://127.0.0.1:${port}/rt/${name}.html`);
      await page.waitForFunction(() => window.__res !== undefined, { timeout: 40000, polling: 200 });
      return { ...(await page.evaluate(() => window.__res)), errors };
    } finally {
      page.close().catch(() => {});
    }
  }

  test("r4 HIGH-1 (#2123 r3 review, probe stream): a message stream the page falls behind on — yielding between every message — is not a stall: every value shown, no log", async () => {
    const r = await rtPage("stream");
    expect(r.errors).toEqual([]);
    // s492-stall-flakes2: was 2000 short messages — a minute of work under a CPU quota; see STREAM_BUSY_MS
    expect(r.lag).toBeGreaterThanOrEqual(2 * RENDER_STALL_MS);   // the page really fell behind past the bound
    // r2 (#2488 LOW-B): some frame window held more than a first run + STALL_MIN_RERUNS re-runs, so a runtime
    // that skips past the count whatever the clock says cannot pass (measured: 18 at normal speed, 7 at 10% CPU)
    expect(r.perFrame).toBeGreaterThan(STALL_MIN_RERUNS + 1);
    expect(r.cell).toBe(STREAM_N);
    expect(r.atEnd).toBe(STREAM_N);                  // r3: 1438–1915 of 2000, with a false log
    expect(r.after).toBe(STREAM_N);
    expect(r.logs).toBe(0);
  }, 60000);

  test("r4 MED-1 (#2123 r3 review, probe taskwrite): a write from a timer queued during a stall is shown — not lost", async () => {
    const r = await rtPage("taskwrite");
    expect(r.errors).toEqual([]);
    expect(r.cell).toBe(100);
    expect(r.after).toBe(100);                       // r3: 8 for good
    expect(r.logs).toBe(1);                          // the finite slow chain trips: the ruled cost
  }, 60000);

  test("r5 HIGH-1 (#2123 r4 review, probe N3_coupled_meta, compiled — a loop with two drivers): stopped once at load; the page then answers and a click is delivered at once, logged once", async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push("pageerror " + e.message));
    const answer = async () => {
      const t = Date.now();
      const v = await Promise.race([page.evaluate(() => document.querySelector("#o")?.textContent), new Promise((r) => setTimeout(() => r("TIMEOUT"), 6000))]);
      return { ms: Date.now() - t, v };
    };
    try {
      await page.goto(`http://127.0.0.1:${port}/n3/`, { timeout: 15000 });   // base: never loads
      await page.waitForSelector("#c", { timeout: 10000 });
      const lat = [];
      let clickMs = -1;
      for (let i = 0; i < 20; i++) {                 // ~4 s of samples (r4: a freeze of ~1 s each second)
        lat.push((await answer()).ms);
        if (i === 10) {
          const t = Date.now();
          await Promise.race([page.click("#b"), new Promise((r) => setTimeout(r, 6000))]);
          clickMs = Date.now() - t;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(Math.max(...lat)).toBeLessThan(300);
      expect(clickMs).toBeGreaterThanOrEqual(0);
      expect(clickMs).toBeLessThan(1000);            // r4: not delivered in 6 s
      expect((await answer()).v).not.toBe("TIMEOUT");
      expect(errors.length).toBe(1);                 // r4: 14 in 10 s
      expect(errors[0]).toContain(STALL);
    } finally {
      page.close().catch(() => {});
    }
  }, 60000);

  test("r5 HIGH-1 (#2123 r4 review, probe chain_retry K=2): two self-looping effects kicking each other freeze the page once, about the bound, logged once", async () => {
    const r = await rtPage("chain2");
    expect(r.errors).toEqual([]);
    expect(r.gaps.length).toBeGreaterThanOrEqual(1);   // the one stall
    expect(r.gaps[0]).toBeLessThan(2500);
    expect(r.frozen).toBeLessThan(0.5 * r.elapsed);    // r4: 92% frozen; r3 / r5: ~17–20%
    expect(r.gaps.slice(1).every((g) => g < 500)).toBe(true);
    expect(r.logs).toBe(1);                            // r4: 11
    expect(r.runs[0]).toBeGreaterThan(0);
  }, 60000);

  // s483 r6 — #2123 r5 review HIGH-1: load the probe, then sample the page every ~200 ms for `samples` rounds,
  // clicking #b half-way; each sample's latency, the click's, and the errors logged
  async function sampleProbe(name, samples) {
    const page = await browser.newPage();
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push("pageerror " + e.message));
    const answer = async () => {
      const t = Date.now();
      const v = await Promise.race([page.evaluate(() => document.querySelector("#o")?.textContent), new Promise((r) => setTimeout(() => r("TIMEOUT"), 6000))]);
      return { ms: Date.now() - t, v };
    };
    try {
      await page.goto(`http://127.0.0.1:${port}/${name}/`, { timeout: 15000 });   // base: never loads
      await page.waitForSelector("#c", { timeout: 10000 });
      const lat = [];
      let clickMs = -1;
      for (let i = 0; i < samples; i++) {
        lat.push((await answer()).ms);
        if (i === samples >> 1) {
          const t = Date.now();
          await Promise.race([page.click("#b"), new Promise((r) => setTimeout(r, 6000))]);
          clickMs = Date.now() - t;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      const last = (await answer()).v;
      return { lat, clickMs, last, errors };
    } finally {
      page.close().catch(() => {});
    }
  }

  for (const [name, form] of [["n4", "`^{}` blocks in markup"], ["n4b", "`^{}` blocks at body top"]]) {
    test(`r6 HIGH-1 (#2123 r5 review, probe ${name === "n4" ? "N4_alt_gate" : "N4b_alt_gate_top"}, compiled, ${form} — a ring gated by a stopped loop's value): stopped once at load; the page then answers, logged once`, async () => {
      // r4 / r5: the gated ring restarted on every other lap of the stopped one, with a fresh bound — a ~1 s
      // freeze in every ~2 s, logged each time, without end (r5, 12 s: 14% of samples over 300 ms, 7 logs)
      const { lat, clickMs, last, errors } = await sampleProbe(name, 30);   // ~6 s or more of samples
      expect(Math.max(...lat)).toBeLessThan(300);
      expect(clickMs).toBeGreaterThanOrEqual(0);
      expect(clickMs).toBeLessThan(1000);
      expect(last).not.toBe("TIMEOUT");
      expect(errors.length).toBe(1);
      expect(errors[0]).toContain(STALL);
    }, 90000);
  }
});
