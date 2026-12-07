// engine-hooks-s487.test.js — lane s487-engine-stack: an engine's temporal and transition surface.
//   §51.0.M `<onTimeout after=DURATION to=.Variant/>` — "The timer is **armed on entry** to the
//     state-child and **cleared on exit** (whether by `rule=` transition, `<onTimeout>` fire, or
//     external write)" · "Reset-on-reentry semantics match §51.12.4 — re-entering the state-child
//     re-arms a fresh timer" · "Multiple `<onTimeout>` children per state-child are legal — each
//     arms an independent timer" · "The `to=` target MUST be a legal target per the surrounding
//     state-child's `rule=` set" (E-ENGINE-INVALID-TRANSITION) · "Outside an engine state-child →
//     `E-STRUCTURAL-ELEMENT-MISPLACED`". "this subsection is a lowering-shape extension, not new
//     runtime infrastructure".
//   §51.0.H `effect=` (Form 1) and `<onTransition>` (Form 2) — "`effect=` and `<onTransition to=X>`
//     placed in the FROM state-child fire when LEAVING that state. To-side semantics achieved via
//     `<onTransition from=X>` placed in the TARGET state-child" · "Legal ONLY when `rule=` is
//     single-target" (E-ENGINE-EFFECT-AMBIGUOUS) · "The `${...}` logic-block form is REQUIRED"
//     (E-ENGINE-EFFECT-NOT-INTERPOLATED) · §34 E-ONTRANSITION-NO-TARGET · "a single state-child MAY
//     have BOTH an `effect=` attribute … and additional `<onTransition>` children".
//   §51.0.F.1 — a self-write "fires nothing": no `<onTransition>`, "No timer rearm or clear".
//
// The back half (Core TransitionGraph.timers / .hooks → print `rt.engineHooks` → runtime) is
// tested first on a Core built from a program that holds none, so it stands without the front
// half; the front half (parse readers, analyze checks, lowering) after it.

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";
import { FakeClock } from "../../../conformance/fake-clock.ts";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 120000 });
afterEach(() => expectNoPageErrors());

const P = (body, main = `<p>x</p>`) => `<program>\n${body}\n<main>${main}</main>\n</program>\n`;
const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.code.startsWith("E-"));
const codes = (src) => errs(src).map((d) => d.code);
const text = (sel) => document.querySelector(sel).textContent;

async function withClock(core, name, body) {
  const clock = new FakeClock();
  clock.install();
  try {
    await loadProgram(core, name, []);
    await body(clock);
  } finally {
    clock.restore();
  }
}

// Every object in `x` (a Core value) satisfying `pred`, depth first.
function findAll(x, pred, out = []) {
  if (x === null || typeof x !== "object") return out;
  if (pred(x)) out.push(x);
  for (const v of Array.isArray(x) ? x : Object.values(x)) findAll(v, pred, out);
  return out;
}

// ---------------------------------------------------------------------------
// BACK HALF — a Core carrying timers and hooks, printed and run.
// The program holds a hook-shaped handler block (`onhk={ … }`) so the injected hook body is a
// real lowered Block of the program's own context (`.Lexical(0)` is the program record).
// ---------------------------------------------------------------------------
const LIGHT = P(
  `type Light:enum = { Green, Yellow, Red }\nlet <log:int=0/>\n<light:Light=.Green single>\n<Green rule=.Yellow></>\n<Yellow rule=.Red></>\n<Red rule=.Green></>\n</>\n` +
  `function toYellow() { @light = .Yellow; }\nfunction toRed() { @light = .Red; }\nfunction toGreen() { @light = .Green; }`,
  `<p id="s">\${@light}</p><p id="l">\${@log}</p><button id="y" onclick=toYellow()>y</button><button id="r" onclick=toRed()>r</button>` +
  `<button id="g" onclick=toGreen()>g</button><span id="h1" onhk={ @log = @log + 1; }>h</span><span id="h2" onhk={ @log = @log + 10; }>h</span>`);

function lightCore(edit) {
  const r = run(LIGHT);
  expect(r.diags.filter((d) => d.code.startsWith("E-"))).toEqual([]);
  const core = r.core;
  const prog = core.decls.find((d) => d.sym.id === core.program.id);
  const f = prog.fields.find((x) => x.sym.hint === "light");
  const bodies = findAll(prog.renders, (o) => o.event === "hk" && o.body).map((o) => o.body);
  expect(bodies.length).toBe(2);
  // drop the two hook-shaped spans' listeners from the page: their bodies are now the hooks
  edit(f.graph, bodies);
  return core;
}

describe("back half — per-state timers (§51.0.M) through rt.engineHooks", () => {
  test("the initial state's timer is armed at construction and fires its to= through the edge check", async () => {
    const core = lightCore((g) => { g.timers = [{ state: 0, ms: 1000, to: 1 }]; });
    await withClock(core, "bh-t1", async (clock) => {
      expect(text("#s")).toBe("Green");
      await clock.advance(999);
      expect(text("#s")).toBe("Green");
      await clock.advance(1);
      expect(text("#s")).toBe("Yellow");
    });
  }, { timeout: 60000 });

  test("cleared on exit: leaving the state before the deadline means it never fires", async () => {
    const core = lightCore((g) => { g.timers = [{ state: 0, ms: 1000, to: 1 }, { state: 1, ms: 5000, to: 2 }]; });
    await withClock(core, "bh-t2", async (clock) => {
      click(document.querySelector("#y"));        // Green → Yellow at t=0: Green's timer cleared, Yellow's armed
      await clock.advance(1000);
      expect(text("#s")).toBe("Yellow");
      await clock.advance(4000);
      expect(text("#s")).toBe("Red");               // Yellow's own timer, 5s after entry
    });
  }, { timeout: 60000 });

  test("re-entry re-arms a fresh timer (§51.12.4): the elapsed time is discarded", async () => {
    const core = lightCore((g) => { g.timers = [{ state: 0, ms: 1000, to: 1 }]; g.edges = [{ origin: 0, targets: [1, 2] }, { origin: 1, targets: [2] }, { origin: 2, targets: [0] }]; });
    await withClock(core, "bh-t3", async (clock) => {
      await clock.advance(600);
      click(document.querySelector("#r"));        // Green → Red (leave)
      click(document.querySelector("#g"));        // Red → Green (re-enter at t=600)
      await clock.advance(999);
      expect(text("#s")).toBe("Green");
      await clock.advance(1);
      expect(text("#s")).toBe("Yellow");
    });
  }, { timeout: 60000 });

  test("two timers of one state are independent; the first to fire leaves and clears the other", async () => {
    const core = lightCore((g) => { g.timers = [{ state: 0, ms: 3000, to: 2 }, { state: 0, ms: 1000, to: 1 }]; g.edges = [{ origin: 0, targets: [1, 2] }, { origin: 1, targets: [2] }, { origin: 2, targets: [0] }]; });
    await withClock(core, "bh-t4", async (clock) => {
      await clock.advance(1000);
      expect(text("#s")).toBe("Yellow");
      await clock.advance(5000);
      expect(text("#s")).toBe("Yellow");             // the 3s timer was Green's: cleared on exit
    });
  }, { timeout: 60000 });
});

describe("back half — transition hooks (§51.0.H) through rt.engineHooks", () => {
  test("a hook fires on its edge's commit only, after the commit, once per move", async () => {
    const core = lightCore((g, b) => { g.hooks = [{ from: 0, to: 1, body: b[0] }]; });
    await withClock(core, "bh-h1", async () => {
      expect(text("#l")).toBe("0");
      click(document.querySelector("#y"));
      expect(text("#s")).toBe("Yellow");
      expect(text("#l")).toBe("1");
      click(document.querySelector("#r"));         // Yellow → Red: not the hook's edge
      expect(text("#l")).toBe("1");
    });
  }, { timeout: 60000 });

  test("a hook names its edge by both ends: leaving its from-state toward another target fires nothing", async () => {
    const core = lightCore((g, b) => { g.hooks = [{ from: 0, to: 1, body: b[0] }, { from: 2, to: 0, body: b[1] }]; g.edges = [{ origin: 0, targets: [1, 2] }, { origin: 1, targets: [2] }, { origin: 2, targets: [0] }]; });
    await withClock(core, "bh-h1b", async () => {
      click(document.querySelector("#r"));         // Green → Red: from matches the first hook, to does not
      expect(text("#s")).toBe("Red");
      expect(text("#l")).toBe("0");
      click(document.querySelector("#g"));         // Red → Green: the second hook (entering Green from Red)
      expect(text("#l")).toBe("10");
    });
  }, { timeout: 60000 });

  test("two hooks of one edge both run, in order; a timer-caused move fires hooks too (§51.0.M Composition)", async () => {
    const core = lightCore((g, b) => { g.timers = [{ state: 0, ms: 500, to: 1 }]; g.hooks = [{ from: 0, to: 1, body: b[0] }, { from: 0, to: 1, body: b[1] }]; });
    await withClock(core, "bh-h2", async (clock) => {
      await clock.advance(500);
      expect(text("#s")).toBe("Yellow");
      expect(text("#l")).toBe("11");
    });
  }, { timeout: 60000 });

  test("a self-write fires nothing and re-arms nothing (§51.0.F.1)", async () => {
    const core = lightCore((g, b) => { g.timers = [{ state: 1, ms: 1000, to: 2 }]; g.hooks = [{ from: 0, to: 1, body: b[0] }, { from: 1, to: 1, body: b[1] }]; });
    await withClock(core, "bh-h3", async (clock) => {
      click(document.querySelector("#y"));        // Green → Yellow: hook +1, Yellow's timer armed at t=0
      expect(text("#l")).toBe("1");
      await clock.advance(600);
      click(document.querySelector("#y"));        // Yellow → Yellow: a no-op
      expect(text("#l")).toBe("1");
      await clock.advance(400);                    // t=1000 from the FIRST entry: not re-armed
      expect(text("#s")).toBe("Red");
    });
  }, { timeout: 60000 });
});
