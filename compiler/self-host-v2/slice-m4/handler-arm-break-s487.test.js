// handler-arm-break-s487.test.js — lane s487-analyze-next5 (g-boot-handler-value-arm-break-continue-refused-s487):
// a `!{}` arm in a VALUE position that leaves through `break` / `continue` to a loop around the statement was
// refused E-ERROR-012 ("produces no value"): analyze's armBlock asked blockDiverges (return / fail only), while
// its `match`-arm twin asked armBlockLeaves (which counts break / continue). It now asks armBlockLeaves, and
// check.scrml's C-E3 reads a failure arm that ends in Break / Continue as leaving (leavesToLoop).
//
// SPEC, verbatim:
//   §19.4.3 rule 2 (Leave): "the arm ends in `return` or `fail` on every path through it (an `if` whose two
//          branches each leave, leaves). A `break` or `continue` that targets a loop enclosing the whole
//          statement also leaves, where §7 makes it legal there."
//   §18.4  "A leaving arm (a leave-stmt, or a block that leaves on every path) contributes no type to the
//          arm unification."

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEndNoUnusedLint as frontEnd } from "../slice-m2/no-unused-lint.js";
import { loadProgram, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 300000 });
afterEach(() => expectNoPageErrors());

const run = (src) => frontEnd(mods, [{ path: "t.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const clean = (src) => {
  const r = run(src);
  expect(r.diags.filter((d) => d.severity === "Error").map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return r;
};
let k = 0;
const load = (src, expose = []) => loadProgram(clean(src).core, "s487hab-" + k++, expose);

const HEAD = `type K:enum = { A, B(n: int), C }\ntype E:enum = { Bad }\nlet <log:string=""/>\nfunction risky(n: int)! E { if (n > 3) { fail E.Bad; } return n; }\n`;
const prog = (body) => `<program>\n${HEAD}${body}\n<p id="o">\${@log}</p>\n</program>\n`;

describe("s487-analyze-next5 — a `!{}` value arm leaving through `break` / `continue`: accepted, and it leaves the loop", () => {
  test("`break` (the gap's reproducer shape): the sum stops at the first failure", async () => {
    const { program } = await load(prog(`function f() -> int { let t = 0; for (const j of [1, 2, 5, 3]) { const r = risky(j) !{ _ :> { @log = @log + "x"; break; } }; t = t + r; } return t; }
function o1() -> int { return f(); }
function logv() -> string { return @log; }`), ["o1", "logv"]);
    expect(program.o1()).toBe(3);
    expect(program.logv()).toBe("x");
  });
  test("`continue`: a failure skips its element", async () => {
    const { program } = await load(prog(`function f() -> int { let t = 0; for (const j of [1, 2, 5, 3]) { const r = risky(j) !{ _ :> { continue; } }; t = t + r; } return t; }
function o1() -> int { return f(); }`), ["o1"]);
    expect(program.o1()).toBe(6);
  });
  test("through an exhaustive statement `match` (the gap's reproducer) and through an `if` both of whose branches leave", async () => {
    const { program } = await load(prog(`function f(k: K) -> int { let t = 0; for (const j of [1, 5, 2]) { const r = risky(j) !{ _ :> { @log = "x"; match k { .A :> { break; }, else :> { continue; } }; } }; t = t + r; } return t; }
function g(b: bool) -> int { let t = 0; for (const j of [1, 5, 2]) { const r = risky(j) !{ _ :> { if (b) { break; } else { continue; } } }; t = t + r; } return t; }
function h(b: bool) -> int { let t = 0; for (const j of [1, 5, 2]) { const r = risky(j) !{ _ :> { if (b) { return 99; } else { continue; } } }; t = t + r; } return t; }
function o1() -> int { return f(K.A); }
function o2() -> int { return f(K.C); }
function o3() -> int { return g(true); }
function o4() -> int { return g(false); }
function o5() -> int { return h(true); }
function o6() -> int { return h(false); }`), ["o1", "o2", "o3", "o4", "o5", "o6"]);
    expect(program.o1()).toBe(1);
    expect(program.o2()).toBe(3);
    expect(program.o3()).toBe(1);
    expect(program.o4()).toBe(3);
    expect(program.o5()).toBe(99);
    expect(program.o6()).toBe(3);
  });
  test("a labelled `continue outer` leaves the inner loop too", async () => {
    const { program } = await load(prog(`function f() -> int { let t = 0; outer: for (const i of [1, 2]) { for (const j of [1, 5, 2]) { const r = risky(j) !{ _ :> { continue outer; } }; t = t + r; } t = t + 100; } return t; }
function o1() -> int { return f(); }`), ["o1"]);
    expect(program.o1()).toBe(2);
  });
});

describe("s487-analyze-next5 — check.scrml C-E3: a failure arm leaves to a loop only when EVERY path does", () => {
  // the first Attempt in `x` (a Core value), found by its tag
  const firstAttempt = (x) => {
    if (x === null || typeof x !== "object") return null;
    if (x.variant === "Attempt") return x;
    for (const v of Object.values(x)) { const a = firstAttempt(v); if (a) return a; }
    return null;
  };
  // the last `If` among the statements of `b` and its nested blocks
  const lastIf = (b) => b.stmts[b.stmts.length - 1];
  test("graft: drop the `continue` from the else branch — C-E3 (the then branch's `break` alone does not leave)", () => {
    const core = structuredClone(run(prog(`function g(b: bool) -> int { let t = 0; for (const j of [1, 5, 2]) { const r = risky(j) !{ _ :> { if (b) { break; } else { continue; } } }; t = t + r; } return t; }`)).core);
    expect(mods.check.checkCore(core)).toEqual([]);
    const at = firstAttempt(core);
    expect(at).not.toBeNull();
    const ifs = lastIf(at.data.arms[0].body);
    expect(ifs.variant).toBe("If");
    ifs.data.elseB.stmts = [];
    expect(mods.check.checkCore(core).filter((s) => s.startsWith("C-E3")).length).toBeGreaterThan(0);
  });
  // #2303 review LOW-2 (mutants R22 / R24 / R25): the Core-level backstop for each non-leaving tail
  const c3 = (core) => mods.check.checkCore(core).filter((s) => String(s).startsWith("C-E3")).length;
  const armOf = (src) => {
    const core = structuredClone(run(prog(src)).core);
    expect(mods.check.checkCore(core)).toEqual([]);
    const at = firstAttempt(core);
    expect(at).not.toBeNull();
    return { core, body: at.data.arms[0].body };
  };
  test("graft: an `if` with NO else (elseB absent) — C-E3: its then branch's `break` is not every path (R22)", () => {
    const { core, body } = armOf(`function g(b: bool) -> int { let t = 0; for (const j of [1, 5, 2]) { const r = risky(j) !{ _ :> { if (b) { break; } else { continue; } } }; t = t + r; } return t; }`);
    const ifs = lastIf(body);
    expect(ifs.variant).toBe("If");
    ifs.data.elseB = null;
    expect(c3(core)).toBeGreaterThan(0);
  });
  test("graft: the arm ends in a LOOP of its own (its final `break` removed) — C-E3: a loop that ends is not a leave (R24)", () => {
    const { core, body } = armOf(`function g() -> int { let t = 0; for (const j of [1, 5, 2]) { const r = risky(j) !{ _ :> { for (const q of [1]) { t = t + q; } break; } }; t = t + r; } return t; }`);
    expect(body.stmts[body.stmts.length - 1].variant).toBe("Break");
    body.stmts = body.stmts.slice(0, -1);
    expect(body.stmts[body.stmts.length - 1].variant).toBe("Loop");
    expect(c3(core)).toBeGreaterThan(0);
  });
  test("graft: the arm ends in an EVAL (a call statement; its final `break` removed) — C-E3 (R25)", () => {
    const { core, body } = armOf(`function noop() { @log = "n"; }\nfunction g() -> int { let t = 0; for (const j of [1, 5, 2]) { const r = risky(j) !{ _ :> { noop(); break; } }; t = t + r; } return t; }`);
    expect(body.stmts[body.stmts.length - 1].variant).toBe("Break");
    body.stmts = body.stmts.slice(0, -1);
    expect(body.stmts[body.stmts.length - 1].variant).toBe("Eval");
    expect(c3(core)).toBeGreaterThan(0);
  });
});

describe("s487-analyze-next5 — still refused", () => {
  test("no loop around the statement: E-LOOP-001 (§7 does not make it legal there), not E-ERROR-012", () => {
    expect(codes(prog(`function f() -> int { const r = risky(5) !{ _ :> { break; } }; return r; }`))).toEqual(["E-LOOP-001"]);
  });
  test("leaving on some paths only: E-ERROR-012", () => {
    expect(codes(prog(`function f(b: bool) -> int { let t = 0; for (const j of [1, 5]) { const r = risky(j) !{ _ :> { if (b) { break; } } }; t = t + r; } return t; }`))).toEqual(["E-ERROR-012"]);
  });
  test("a `break` inside a loop of the arm's own leaves that loop, not the arm: E-ERROR-012", () => {
    expect(codes(prog(`function f() -> int { let t = 0; for (const j of [1, 5]) { const r = risky(j) !{ _ :> { for (const q of [1]) { break; } } }; t = t + r; } return t; }`))).toEqual(["E-ERROR-012"]);
  });
});
