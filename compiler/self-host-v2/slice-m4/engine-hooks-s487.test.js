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

// ---------------------------------------------------------------------------
// FRONT HALF — the readers and the static rules, then the whole path run.
// ---------------------------------------------------------------------------
const PH = `type Phase:enum = { Idle, Loading, Done, TimedOut }\nlet <log:int=0/>\n`;
const ENG = (loading, extra = "") =>
  P(`${PH}<phase:Phase=.Idle single>\n<Idle rule=.Loading></>\n${loading}\n<Done rule=.Idle></>\n<TimedOut rule=.Idle></>\n</>\nfunction load() { @phase = .Loading; }\nfunction finish() { @phase = .Done; }\n${extra}`,
    `<p id="s">\${@phase}</p><p id="l">\${@log}</p><button id="go" onclick=load()>go</button><button id="fin" onclick=finish()>f</button>`);
const progField = (r, name) => {
  const prog = r.core.decls.find((d) => d.sym.id === r.core.program.id);
  return prog.fields.find((f) => f.sym.hint === name);
};
const clean = (src) => {
  const r = run(src);
  expect(r.diags.filter((d) => d.code.startsWith("E-"))).toEqual([]);
  return r;
};

describe("`<onTimeout>` (§51.0.M) — the static rules", () => {
  test("a legal timer compiles clean and lowers to graph.timers (ms folded, by variant index)", () => {
    const r = clean(ENG(`<Loading rule=(.Done | .TimedOut)>\n<onTimeout after=30s to=.TimedOut/>\n"Loading..."\n</>`));
    expect(progField(r, "phase").graph.timers).toEqual([{ state: 1, ms: 30000, to: 3 }]);
  });
  test("two timers on one state-child are two entries", () => {
    const r = clean(ENG(`<Loading rule=(.Done | .TimedOut)>\n<onTimeout after=1s to=.Done/>\n<onTimeout after=2s to=.TimedOut/>\n</>`));
    expect(progField(r, "phase").graph.timers).toEqual([{ state: 1, ms: 1000, to: 2 }, { state: 1, ms: 2000, to: 3 }]);
  });
  test("to= not in the state-child's rule= set → E-ENGINE-INVALID-TRANSITION", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTimeout after=30s to=.TimedOut/>\n</>`))).toEqual(["E-ENGINE-INVALID-TRANSITION"]);
  });
  test("to= not a variant → E-ENGINE-INVALID-TRANSITION", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTimeout after=30s to=.Gone/>\n</>`))).toEqual(["E-ENGINE-INVALID-TRANSITION"]);
  });
  test("in plain markup → E-STRUCTURAL-ELEMENT-MISPLACED, alone (its attributes are not read as HTML)", () => {
    expect(codes(P(`let <x:int=0/>`, `<onTimeout after=30s to=.Idle/><p>\${@x}</p>`))).toEqual(["E-STRUCTURAL-ELEMENT-MISPLACED"]);
  });
  test("deeper inside a state-child's markup (not its direct child) → E-STRUCTURAL-ELEMENT-MISPLACED", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<div><onTimeout after=30s to=.Done/></div>\n</>`))).toEqual(["E-STRUCTURAL-ELEMENT-MISPLACED"]);
  });
  test("a malformed duration → E-SYNTAX-DURATION; a computed one → refused by name", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTimeout after=30sec to=.Done/>\n</>`))).toEqual(["E-SYNTAX-DURATION"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTimeout after=\${@log}ms to=.Done/>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("no after= / no to= / name= / a body → refused by name, never ignored", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTimeout to=.Done/>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTimeout after=1s/>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTimeout name=auto after=1s to=.Done/>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTimeout after=1s to=.Done>"x"</>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("a repeated after= / to= (and to= on <onTransition>) is reported once, as written twice", () => {
    for (const src of [
      ENG(`<Loading rule=(.Done | .TimedOut)>\n<onTimeout after=1s after=2s to=.Done/>\n</>`),
      ENG(`<Loading rule=(.Done | .TimedOut)>\n<onTimeout after=1s to=.Done to=.TimedOut/>\n</>`),
      ENG(`<Loading rule=(.Done | .TimedOut)>\n<onTransition to=.Done to=.TimedOut>\${ @log = 1 }</>\n</>`),
    ]) {
      const e = errs(src);
      expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(e[0].message).toContain("written twice");
    }
  });
  test("on a debounced= engine → refused by name (the fire's composition with a held write is not ruled)", () => {
    const src = P(`${PH}<phase:Phase=.Idle single debounced=100ms>\n<Idle rule=.Loading></>\n<Loading rule=.Done>\n<onTimeout after=1s to=.Done/>\n</>\n<Done rule=.Idle></>\n<TimedOut rule=.Idle></>\n</>\nfunction load() { @phase = .Loading; }`,
      `<p>\${@phase}</p><button onclick=load()>go</button>`);
    expect(codes(src)).toContain("E-BOOTSTRAP-UNSUPPORTED");
  });
});

describe("`effect=` (§51.0.H Form 1) — the static rules", () => {
  test("on a single-target state-child: a hook from the state to its target", () => {
    const r = clean(ENG(`<Loading rule=.Done effect=\${ @log = @log + 1 }></>`));
    expect(progField(r, "phase").graph.hooks.map((h) => [h.from, h.to])).toEqual([[1, 2]]);
  });
  test("multi-target rule= → E-ENGINE-EFFECT-AMBIGUOUS", () => {
    expect(codes(ENG(`<Loading rule=(.Done | .TimedOut) effect=\${ @log = @log + 1 }></>`))).toEqual(["E-ENGINE-EFFECT-AMBIGUOUS"]);
  });
  test("a bare value, a braced block, an empty ${} → E-ENGINE-EFFECT-NOT-INTERPOLATED (not a silent no-op)", () => {
    expect(codes(ENG(`<Loading rule=.Done effect=load()></>`))).toEqual(["E-ENGINE-EFFECT-NOT-INTERPOLATED"]);
    expect(codes(ENG(`<Loading rule=.Done effect={ @log = 1; @log = 2; }></>`))).toEqual(["E-ENGINE-EFFECT-NOT-INTERPOLATED"]);
    expect(codes(ENG(`<Loading rule=.Done effect=\${}></>`))).toEqual(["E-ENGINE-EFFECT-NOT-INTERPOLATED"]);
  });
  test("on a plain element it stays refused by name (an engine's logic block is a state-child's only)", () => {
    expect(codes(P(`let <x:int=0/>`, `<div effect=\${ @x = 1 }>\${@x}</div>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("on a state-child with no rule= target → refused by name (it could never run)", () => {
    expect(codes(P(`${PH}<phase:Phase=.Idle single>\n<Idle rule=.Loading></>\n<Loading rule=.Done></>\n<Done effect=\${ @log = 1 }></>\n<TimedOut rule=.Idle></>\n</>`, `<p>\${@phase}</p>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
});

describe("`<onTransition>` (§51.0.H Form 2) — the static rules", () => {
  test("to= in the FROM state-child, from= in the TARGET state-child: one hook each, by the edge", () => {
    const r = clean(ENG(`<Loading rule=(.Done | .TimedOut)>\n<onTransition to=.Done>\${ @log = @log + 1 }</>\n<onTransition from=.Idle>\${ @log = @log + 10; @log = @log + 100; }</>\n</>`));
    expect(progField(r, "phase").graph.hooks.map((h) => [h.from, h.to])).toEqual([[1, 2], [0, 1]]);
  });
  test("neither to= nor from= → E-ONTRANSITION-NO-TARGET", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition>\${ @log = 1 }</>\n</>`))).toEqual(["E-ONTRANSITION-NO-TARGET"]);
  });
  test("a self-TARGET to= → E-ENGINE-INVALID-TRANSITION (§51.0.F.1 trichotomy)", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Loading>\${ @log = 1 }</>\n</>`))).toEqual(["E-ENGINE-INVALID-TRANSITION"]);
  });
  test("to= / from= naming no edge → E-ENGINE-INVALID-TRANSITION", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.TimedOut>\${ @log = 1 }</>\n</>`))).toEqual(["E-ENGINE-INVALID-TRANSITION"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition from=.Done>\${ @log = 1 }</>\n</>`))).toEqual(["E-ENGINE-INVALID-TRANSITION"]);
  });
  test("once / if= / both to= and from= / text in the body → refused by name", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done once>\${ @log = 1 }</>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done if=(@log == 0)>\${ @log = 1 }</>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done from=.Idle>\${ @log = 1 }</>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done>"done"</>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("§4.15's bare-body (effect statements) and `:`-shorthand bodies → refused by name (gap residue item 9)", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done>@log = 1</>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    // (the `:` reader takes one expression, so the `= 1` is also E-PARSE-TRAILING)
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done : @log = 1>\n</>`))).toContain("E-BOOTSTRAP-UNSUPPORTED");
  });
  test("in plain markup → E-STRUCTURAL-ELEMENT-MISPLACED", () => {
    expect(codes(P(`let <x:int=0/>`, `<onTransition to=.Idle>\${ @x = 1 }</><p>\${@x}</p>`))).toEqual(["E-STRUCTURAL-ELEMENT-MISPLACED"]);
  });
  // §18.0.2 / §34: "`<onTransition>` element used inside a `<match>` block" → E-MATCH-ONTRANSITION-FORBIDDEN
  // — in an arm's body too, nested included (conformance match-codes/e-match-ontransition-forbidden-pos);
  // §51.0.M: an `<onTimeout>` "Inside a `<match>` block-form state-child → `E-STRUCTURAL-ELEMENT-MISPLACED`".
  const MT = (arm) => P(`type Phase:enum = { Idle, Loading }\nlet <c:int=0/>\nlet <phase:Phase=.Idle/>`,
    `<match for=Phase on=@phase>\n<Idle>${arm}<p>i \${@c}</p></>\n<Loading><p>l</p></>\n</match>`);
  test("in a <match> arm's body → E-MATCH-ONTRANSITION-FORBIDDEN, alone; nested deeper too", () => {
    expect(codes(MT(`<onTransition to=.Loading>\${ @c = 1 }</>`))).toEqual(["E-MATCH-ONTRANSITION-FORBIDDEN"]);
    expect(codes(MT(`<div><section><onTransition to=.Loading>\${ @c = 1 }</></section></div>`))).toEqual(["E-MATCH-ONTRANSITION-FORBIDDEN"]);
  });
  test("at a <match> arm position → E-MATCH-ONTRANSITION-FORBIDDEN (unchanged)", () => {
    // (a second report, E-VALUE-WRITES-STATE on the body's write, predates this lane — base ce5188d72 too)
    expect(codes(P(`type Phase:enum = { Idle, Loading }\nlet <c:int=0/>\nlet <phase:Phase=.Idle/>`,
      `<match for=Phase on=@phase>\n<onTransition to=.Loading>\${ @c = 1 }</>\n<Idle><p>i \${@c}</p></>\n<Loading><p>l</p></>\n</match>`))).toContain("E-MATCH-ONTRANSITION-FORBIDDEN");
  });
  test("an <onTimeout> in a <match> arm's body stays E-STRUCTURAL-ELEMENT-MISPLACED (§51.0.M)", () => {
    expect(codes(MT(`<onTimeout after=1s to=.Loading/>`))).toEqual(["E-STRUCTURAL-ELEMENT-MISPLACED"]);
  });
  test("its body is analyzed as a handler's: an undeclared cell, a type error are reported", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done>\${ @nope = 1 }</>\n</>`))).toEqual(["E-STATE-UNDECLARED"]);
    expect(codes(ENG(`<Loading rule=.Done effect=\${ @nope = 1 }></>`))).toEqual(["E-STATE-UNDECLARED"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done>\${ @log = "x" }</>\n</>`)).length).toBeGreaterThan(0);
  });
  test("a hook that writes an engine, or calls a function that writes state → refused by name (E-TRANSITION-WRITE-CYCLE not built)", () => {
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done>\${ @phase = .Idle }</>\n</>`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(ENG(`<Loading rule=.Done>\n<onTransition to=.Done>\${ bump() }</>\n</>`, `function bump() { @log = @log + 1; }`))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("a hook that writes a plain cell compiles", () => {
    clean(ENG(`<Loading rule=.Done>\n<onTransition to=.Done>\${ @log = @log + 1 }</>\n</>`));
  });
  // §6.7.4: "**Reset edges:** from every node of a cell A to the reset target of every cell B whose
  // `reset-on=` lists A" — a write of a cell an engine is `reset-on=` moves the engine (§6.8.4 rule 6
  // "the reset is a real transition"), so a hook writing one is refused as a hook writing the engine.
  const RS = `type Phase:enum = { Idle, Loading, Done }\nlet <q:int=0/>\nlet <r:int=0/>\nlet <log:int=0/>\n`;
  const RSP = (eng, extra = "", main = "") => P(`${RS}${eng}\nfunction load() { @phase = .Loading; }\n${extra}`,
    `<p id="s">\${@phase}</p><p id="q">\${@q}</p><p>\${@r}</p><p>\${@log}</p><button id="go" onclick=load()>go</button>${main}`);
  test("R1: a hook writing a cell the engine is reset-on= (a reset edge into the engine) → refused by name", () => {
    expect(codes(RSP(`<phase:Phase=.Idle single reset-on=[@q]>\n<Idle rule=.Loading></>\n<Loading rule=(.Done | .Idle)>\n<onTransition from=.Idle>\${ @q = @q + 1 }</>\n</>\n<Done rule=.Idle></>\n</>`)))
      .toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("R1b: the §6.7.4 cycle (phase,Idle) → q → reset → (phase,Idle) → refused by name, never compiled", () => {
    const r = run(RSP(`<phase:Phase=.Idle single reset-on=[@q]>\n<Idle rule=.Loading>\n<onTransition from=.Loading>\${ @q = @q + 1 }</>\n</>\n<Loading rule=(.Done | .Idle)></>\n<Done rule=.Idle></>\n</>`));
    const e = r.diags.filter((d) => d.code.startsWith("E-"));
    expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(e[0].message).toContain("reset-on=");
  });
  test("a hook writing a reset-on= source of ANOTHER engine → refused; through a reset chain (q resets r, r resets the engine) too", () => {
    const other = `<other:Phase=.Idle single reset-on=[@q]>\n<Idle rule=.Loading></>\n<Loading rule=(.Done | .Idle)></>\n<Done rule=.Idle></>\n</>\nfunction kick() { @other = .Loading; }\n`;
    expect(codes(RSP(`${other}<phase:Phase=.Idle single>\n<Idle rule=.Loading></>\n<Loading rule=.Done>\n<onTransition from=.Idle>\${ @q = 1 }</>\n</>\n<Done rule=.Idle></>\n</>`, "", `<p>\${@other}</p><button onclick=kick()>k</button>`)))
      .toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    const chain = `let <mid:int=0 reset-on=[@q]/>\n<other:Phase=.Idle single reset-on=[@mid]>\n<Idle rule=.Loading></>\n<Loading rule=(.Done | .Idle)></>\n<Done rule=.Idle></>\n</>\nfunction kick() { @other = .Loading; @mid = 2; }\n`;
    expect(codes(RSP(`${chain}<phase:Phase=.Idle single>\n<Idle rule=.Loading></>\n<Loading rule=.Done>\n<onTransition from=.Idle>\${ @q = 1 }</>\n</>\n<Done rule=.Idle></>\n</>`, "", `<p>\${@other}</p><p>\${@mid}</p><button onclick=kick()>k</button>`)))
      .toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("a hook writing a cell only a PLAIN cell is reset-on= still compiles (no reset edge reaches an engine)", () => {
    clean(RSP(`let <plain:int=0 reset-on=[@q]/>\n<phase:Phase=.Idle single>\n<Idle rule=.Loading></>\n<Loading rule=.Done>\n<onTransition from=.Idle>\${ @q = @q + 1 }</>\n</>\n<Done rule=.Idle></>\n</>`, "", `<p>\${@plain}</p>`));
  });
  test("the via-function form (a hook calling a function that writes the reset-on= source) stays refused", () => {
    expect(codes(RSP(`<phase:Phase=.Idle single reset-on=[@q]>\n<Idle rule=.Loading></>\n<Loading rule=(.Done | .Idle)>\n<onTransition from=.Idle>\${ bump() }</>\n</>\n<Done rule=.Idle></>\n</>`, `function bump() { @q = @q + 1; }`)))
      .toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
});

describe("the whole path — source to runtime", () => {
  test("entering fires from=; the timer armed on entry fires to=, and its move fires to= hooks", async () => {
    const r = clean(ENG(`<Loading rule=(.Done | .TimedOut)>\n<onTimeout after=1s to=.TimedOut/>\n<onTransition from=.Idle>\${ @log = @log + 10 }</>\n<onTransition to=.TimedOut>\${ @log = @log + 100 }</>\n"Loading..."\n</>`));
    await withClock(r.core, "fh-1", async (clock) => {
      expect(text("#s")).toBe("Idle");
      click(document.querySelector("#go"));
      expect(text("#s")).toBe("Loading");
      expect(text("#l")).toBe("10");
      await clock.advance(999);
      expect(text("#s")).toBe("Loading");
      await clock.advance(1);
      expect(text("#s")).toBe("TimedOut");
      expect(text("#l")).toBe("110");
    });
  }, { timeout: 60000 });
  test("effect= runs on leaving its state toward its target, once per move; a move out before the deadline clears the timer", async () => {
    const r = clean(ENG(`<Loading rule=(.Done | .TimedOut)>\n<onTimeout after=1s to=.TimedOut/>\n<onTransition to=.Done>\${ @log = @log + 1 }</>\n</>`));
    await withClock(r.core, "fh-2", async (clock) => {
      click(document.querySelector("#go"));
      expect(text("#l")).toBe("0");
      await clock.advance(500);
      click(document.querySelector("#fin"));
      expect(text("#s")).toBe("Done");
      expect(text("#l")).toBe("1");
      await clock.advance(5000);
      expect(text("#s")).toBe("Done");
    });
  }, { timeout: 60000 });
  test("effect= end to end", async () => {
    const r = clean(ENG(`<Loading rule=.Done effect=\${ @log = @log + 5 }></>`));
    await withClock(r.core, "fh-3", async () => {
      click(document.querySelector("#go"));
      click(document.querySelector("#fin"));
      expect(text("#s")).toBe("Done");
      expect(text("#l")).toBe("5");
    });
  }, { timeout: 60000 });
});

// §51.0.F / §6.13.5: "A timed engine judges `rule=` at commit … `<onTransition>` (§51.0.H) runs, at the
// commit" — the hook observes the committed write, not the held one (gap g-boot-timed-engine-residue-s479
// part 2).
describe("a `debounced=` engine — its `<onTransition>` runs at the commit (§6.13.5)", () => {
  test("a held write fires nothing; its commit fires the hook once", async () => {
    const src = P(`${PH}<phase:Phase=.Idle single debounced=1s>\n<Idle rule=.Loading>\n<onTransition to=.Loading>\${ @log = @log + 1 }</>\n</>\n<Loading rule=.Done></>\n<Done rule=.Idle></>\n<TimedOut rule=.Idle></>\n</>\nfunction load() { @phase = .Loading; }`,
      `<p id="s">\${@phase}</p><p id="l">\${@log}</p><button id="go" onclick=load()>go</button>`);
    const r = clean(src);
    await withClock(r.core, "fh-timed", async (clock) => {
      click(document.querySelector("#go"));
      expect(text("#s")).toBe("Idle");
      expect(text("#l")).toBe("0");
      await clock.advance(1000);
      expect(text("#s")).toBe("Loading");
      expect(text("#l")).toBe("1");
    });
  }, { timeout: 60000 });
});

// "They are features of a transition graph, so a per-instance graph gets per-instance timers,
// disposed with the instance" (kickstarter §4.12; §66.13.4 — a child field's graph is per instance).
describe("a per-instance graph (a component's child field) — its timers and hooks are each instance's own", () => {
  test("each card arms its own timer at construction; each hook writes its own card's field", async () => {
    const src = P(`type Phase:enum = { Idle, Loading, Done }\n<card title:string>\nlet <hits:int=0/>\n<status:Phase=.Idle>\n<Idle rule=.Loading>\n<onTimeout after=1s to=.Loading/>\n</>\n<Loading rule=.Done>\n<onTransition from=.Idle>\${ @card.hits = @card.hits + 1 }</>\n</>\n<Done rule=.Idle/>\n</>\n</>\nrenders <article><p class="st">\${status}</p><p class="h">\${hits}</p></article>`,
      `<card title="One"/><card title="Two"/>`);
    const r = clean(src);
    await withClock(r.core, "fh-comp", async (clock) => {
      const st = () => [...document.querySelectorAll(".st")].map((e) => e.textContent);
      const h = () => [...document.querySelectorAll(".h")].map((e) => e.textContent);
      expect(st()).toEqual(["Idle", "Idle"]);
      await clock.advance(1000);
      expect(st()).toEqual(["Loading", "Loading"]);
      expect(h()).toEqual(["1", "1"]);
    });
  }, { timeout: 60000 });
});

// §51.12.7 "The initial-value assignment … SHALL arm a timer for the initial variant" — the variant
// the seed settles to. A seed is computed "at its place in the sequence" (§7.6 rule (b) S482): the
// watch must not read it earlier (that would compute it before the statements ahead of it ran).
describe("the initial variant is the seed's, computed at its place (§7.6 S482, §51.12.7)", () => {
  test("a held engine seed reads a cell the body wrote before its place: the timer arms on THAT variant", async () => {
    const src = P(`type Phase:enum = { Idle, Loading, Done }\nlet <flag:boolean=false/>\n\${ @flag = true; }\nlet <phase:Phase=(@flag ? .Loading : .Idle) single>\n<Idle rule=.Loading>\n<onTimeout after=1s to=.Loading/>\n</>\n<Loading rule=.Done>\n<onTimeout after=5s to=.Done/>\n</>\n<Done rule=.Idle></>\n</>`,
      `<p id="s">\${@phase}</p><p>\${@flag}</p>`);
    const r = clean(src);
    await withClock(r.core, "fh-held-seed", async (clock) => {
      expect(text("#s")).toBe("Loading");
      await clock.advance(4999);
      expect(text("#s")).toBe("Loading");
      await clock.advance(1);
      expect(text("#s")).toBe("Done");
    });
  }, { timeout: 60000 });
  test("an engine seed that reads a field declared AFTER it: the watch waits for the construction", async () => {
    const src = P(`type Phase:enum = { Idle, Loading, Done }\nlet <phase:Phase=(@flag ? .Loading : .Idle) single>\n<Idle rule=.Loading>\n<onTimeout after=1s to=.Loading/>\n</>\n<Loading rule=.Done>\n<onTimeout after=2s to=.Done/>\n</>\n<Done rule=.Idle></>\n</>\nlet <flag:boolean=true/>`,
      `<p id="s">\${@phase}</p><p>\${@flag}</p>`);
    const r = clean(src);
    await withClock(r.core, "fh-later-seed", async (clock) => {
      expect(text("#s")).toBe("Loading");
      await clock.advance(1999);
      expect(text("#s")).toBe("Loading");
      await clock.advance(1);
      expect(text("#s")).toBe("Done");
    });
  }, { timeout: 60000 });
});

// §51.0.F.1: a self-write "fires nothing" — "No timer rearm or clear". A payload variant written
// again with an EQUAL payload is a fresh object (`Object.is` differs) but the same value: no move.
describe("a payload-equal write of the current state is a self-write (§51.0.F.1)", () => {
  test("`.Wait(1)` written at t=0 and again at t=600: the timer armed at t=0 fires at t=1000", async () => {
    const src = P(`type Phase:enum = { Idle, Wait(n: int), Done }\nlet <log:int=0/>\n<phase:Phase=.Idle single>\n<Idle rule=.Wait></>\n<Wait rule=.Done>\n<onTimeout after=1s to=.Done/>\n<onTransition from=.Idle>\${ @log = @log + 1 }</>\n</>\n<Done rule=.Idle></>\n</>\nfunction w1() { @phase = .Wait(1); }`,
      `<p id="s">\${@phase is .Done}</p><p id="l">\${@log}</p><button id="w" onclick=w1()>w</button>`);
    const r = clean(src);
    await withClock(r.core, "fh-payload-eq", async (clock) => {
      click(document.querySelector("#w"));
      expect(text("#l")).toBe("1");
      await clock.advance(600);
      click(document.querySelector("#w"));         // .Wait(1) → .Wait(1): no move, no hook, no re-arm
      expect(text("#l")).toBe("1");
      await clock.advance(399);
      expect(text("#s")).toBe("false");
      await clock.advance(1);
      expect(text("#s")).toBe("true");
    });
  }, { timeout: 60000 });
});
