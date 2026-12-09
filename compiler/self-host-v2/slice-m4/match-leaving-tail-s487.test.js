// match-leaving-tail-s487.test.js — lane s487-analyze-next4: a value arm (`!{}` or `match`) whose LAST
// statement is a statement `match` that takes every value and whose every arm leaves, LEAVES on every path
// (g-boot-blockdiverges-exhaustive-match-return-s487, g-boot-arm-leaves-through-stmt-match-s487).
//
// SPEC, verbatim:
//   §18.4  "A leaving arm (a leave-stmt, or a block that leaves on every path) contributes no type to the
//          arm unification."
//   §19.4.3 (ruling 1a) — in a value position an arm "SHALL either yield a value of the call's success type
//          or leave (`return` / `fail`)".
//   §18.8.1 — a `match` over an enum covers every variant or ends with `else :>` (E-TYPE-020); §42.7 — a
//          `match` over `T | not` has a `not` arm or an `else` arm (E-MATCH-012).
//
// Before this lane analyze's `stmtDiverges` (the `!{}` arm, via blockDiverges) and `armStmtLeaves` (the
// `match` arm, via armBlockLeaves) read `.Eval(…) :> false`: the arm `{ @log = "x"; match k { .A :> { return
// 1; }, else :> { return 2; } }; }` was falsely refused — E-ERROR-012 on the `!{}` arm, E-TYPE-001 on the
// `match` arm — though it leaves exactly as `{ @log = "x"; if (c) { return 1; } else { return 2; } }` does
// (accepted). Both now ask one helper (exhaustiveLeaveArms): a plain `match` whose arms are all blocks and
// take every value (armsExhaustive, the pattern reading matchEndsPath already uses). A `match` that does not
// take every value, an arm of it that falls through, or an expression arm stays refused.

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
const load = (src, expose = []) => loadProgram(clean(src).core, "s487mlt-" + k++, expose);

const HEAD = `type K:enum = { A, B(n: int), C }\ntype E:enum = { Bad }\nlet <log:string=""/>\nlet <out:string=""/>\nfunction risky(n: int)! E { if (n > 3) { fail E.Bad; } return n; }\n`;
const prog = (body) => `<program>\n${HEAD}${body}\n<p id="o">\${@out}</p>\n</program>\n`;
// the `!{}` value arm ending in a statement `match` (reproducer b1 / b4 shape)
const H = (inner) => prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match k { ${inner} }; } }; return r; }`);
// the `match` value arm ending in a statement `match` (reproducer b2 shape)
const M = (inner) => prog(`function f(k: K, n: int) -> int { const y = match k { .A :> { @log = "x"; match k { ${inner} }; }, else :> 0 }; return y; }`);

describe("s487-analyze-next4 — a value arm ending in an exhaustive statement `match` whose every arm leaves", () => {
  test("the `!{}` arm: an `else` arm, every variant listed, an alternation — accepted (was E-ERROR-012)", () => {
    for (const inner of [
      `.A :> { return 1; }, else :> { return 2; }`,
      `.A :> { return 1; }, .B(m) :> { return m; }, .C :> { return 3; }`,
      `.A | .C :> { return 1; }, .B(m) :> { return m; }`,
      `.A :> return 1, _ :> return 2`,
    ]) expect(codes(H(inner))).toEqual([]);
  });
  test("the `match` arm: the same shapes — accepted (was E-TYPE-001)", () => {
    for (const inner of [
      `.B(m) :> { return 1; }, else :> { return 2; }`,
      `.A :> { return 1; }, .B(m) :> { return m; }, .C :> { return 3; }`,
      `.A | .C :> { return 1; }, .B(m) :> { return m; }`,
    ]) expect(codes(M(inner))).toEqual([]);
  });
  test("each inner arm leaves by any path: an `if` both of whose branches leave, a nested such `match`", () => {
    const inner = `.A :> { if (n > 1) { return 1; } else { return 2; } }, .B(m) :> { @log = "b"; match k { .C :> { return 3; }, else :> { return 4; } }; }, .C :> { return 5; }`;
    expect(codes(H(inner))).toEqual([]);
    expect(codes(M(inner))).toEqual([]);
  });
  test("a `T | not` subject with its `not` arm, and a `true` / `false` literal pair, take every value", () => {
    expect(codes(prog(`function f(k: K | not, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match k { .A :> { return 1; }, .B(m) :> { return m; }, .C :> { return 3; }, not :> { return 0; } }; } }; return r; }`))).toEqual([]);
    expect(codes(prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match n > 2 { true :> { return 1; }, false :> { return 2; } }; } }; return r; }`))).toEqual([]);
  });
  test("a `fail` leaves too", () => {
    expect(codes(prog(`function f(k: K, n: int)! E { const r = risky(n) !{ _ :> { @log = "x"; match k { .A :> { fail E.Bad; }, else :> { return 2; } }; } }; return r; }\nfunction go() { f(.A, 5) !{ _ :> { @out = "bad"; } }; }\n<button onclick=\${go()}>go</button>`))).toEqual([]);
  });
});

describe("s487-analyze-next4 — still refused: the inner `match` does not leave on every path", () => {
  test("an inner arm that falls through: E-ERROR-012 (`!{}`), E-TYPE-001 (`match`)", () => {
    expect(codes(H(`.A :> { return 1; }, else :> { @log = "c"; }`))).toEqual(["E-ERROR-012"]);
    expect(codes(M(`.B(m) :> { return 1; }, else :> { @log = "c"; }`))).toEqual(["E-TYPE-001"]);
    // an inner arm that leaves on one path only
    expect(codes(H(`.A :> { if (n > 1) { return 1; } }, else :> { return 2; }`))).toEqual(["E-ERROR-012"]);
  });
  test("an inner `match` missing a variant: refused for its coverage (E-TYPE-020 / E-MATCH-012)", () => {
    expect(codes(H(`.A :> { return 1; }, .B(m) :> { return m; }`))).toContain("E-TYPE-020");
    expect(codes(M(`.A :> { return 1; }, .C :> { return 2; }`))).toContain("E-TYPE-020");
    expect(codes(prog(`function f(k: K | not, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match k { .A :> { return 1; }, .B(m) :> { return m; }, .C :> { return 3; } }; } }; return r; }`))).toContain("E-MATCH-012");
  });
  test("a literal `match` with no wildcard may fall through (W-MATCH-002): E-ERROR-012 (`!{}`), E-TYPE-001 (`match`)", () => {
    expect(codes(prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match n { 1 :> { return 1; }, 2 :> { return 2; } }; } }; return r; }`))).toEqual(["E-ERROR-012"]);
    expect(codes(prog(`function f(k: K, n: int) -> int { const y = match k { .A :> { @log = "x"; match n { 1 :> { return 1; }, 2 :> { return 2; } }; }, else :> 0 }; return y; }`))).toEqual(["E-TYPE-001"]);
  });
  test("a trailing `!{}` (its subject may succeed) is not a leaving `match`", () => {
    expect(codes(prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; risky(n) !{ _ :> { return 1; } }; } }; return r; }`)).length).toBeGreaterThan(0);
  });
  test("an inner EXPRESSION arm yields a value — the arm is a bare tail, not a leaving one", () => {
    expect(codes(H(`.A :> { return 1; }, else :> 2`))).toContain("E-ARM-TAIL-VALUE");
  });
});

describe("s487-analyze-next4 — runs: the taken inner arm leaves the function", () => {
  test("the `!{}` arm (reproducer b1): a failure runs the arm and returns from the inner `match`", async () => {
    const { program } = await load(prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { @log = @log + "x"; match k { .A :> { return 10; }, else :> { return 20; } }; } }; return r; }
function o1() -> int { return f(K.A, 5); }
function o2() -> int { return f(K.C, 5); }
function o3() -> int { return f(K.A, 2); }
function logv() -> string { return @log; }`), ["o1", "o2", "o3", "logv"]);
    expect(program.o1()).toBe(10);
    expect(program.o2()).toBe(20);
    expect(program.logv()).toBe("xx");
    expect(program.o3()).toBe(2);
    expect(program.logv()).toBe("xx");
  });
  test("the `!{}` arm, every variant listed (reproducer b4): the payload binder is the returned value", async () => {
    const { program } = await load(prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match k { .A :> { return 1; }, .B(m) :> { return m; }, .C :> { return 3; } }; } }; return r; }
function o1() -> int { return f(K.B(7), 9); }
function o2() -> int { return f(K.C, 9); }
function o3() -> int { return f(K.B(7), 3); }`), ["o1", "o2", "o3"]);
    expect(program.o1()).toBe(7);
    expect(program.o2()).toBe(3);
    expect(program.o3()).toBe(3);
  });
  test("the `match` arm (reproducer b2): the taken arm's statements run, then the inner `match` returns", async () => {
    const { program } = await load(prog(`function f(k: K, j: K) -> int { const y = match k { .A :> { @log = @log + "a"; match j { .B(m) :> { return m; }, else :> { return 2; } }; }, else :> 0 }; return y + 100; }
function o1() -> int { return f(K.A, K.B(7)); }
function o2() -> int { return f(K.A, K.C); }
function o3() -> int { return f(K.C, K.B(7)); }
function logv() -> string { return @log; }`), ["o1", "o2", "o3", "logv"]);
    expect(program.o1()).toBe(7);
    expect(program.o2()).toBe(2);
    expect(program.logv()).toBe("aa");
    expect(program.o3()).toBe(100);
    expect(program.logv()).toBe("aa");
  });
  test("nested: an inner arm leaving through an `if` and through a further such `match`; a `bool` pair", async () => {
    const { program } = await load(prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match k { .A :> { if (n > 6) { return 1; } else { return 2; } }, .B(m) :> { @log = "b"; match k { .C :> { return 3; }, else :> { return m + 40; } }; }, .C :> { return 5; } }; } }; return r; }
function g(n: int) -> int { const r = risky(n) !{ _ :> { @log = "y"; match n > 6 { true :> { return 60; }, false :> { return 50; } }; } }; return r; }
function o1() -> int { return f(K.A, 9); }
function o2() -> int { return f(K.A, 5); }
function o3() -> int { return f(K.B(2), 5); }
function o4() -> int { return f(K.C, 5); }
function o5() -> int { return g(9); }
function o6() -> int { return g(5); }
function o7() -> int { return g(1); }`), ["o1", "o2", "o3", "o4", "o5", "o6", "o7"]);
    expect([program.o1(), program.o2(), program.o3(), program.o4()]).toEqual([1, 2, 42, 5]);
    expect([program.o5(), program.o6(), program.o7()]).toEqual([60, 50, 1]);
  });
  test("a `fail` in the inner `match` leaves the failable function; one wildcard arm alone; a `not` arm", async () => {
    const { program } = await load(prog(`function f(k: K, n: int)! E { const r = risky(n) !{ _ :> { @log = "x"; match k { .A :> { fail E.Bad; }, else :> { return 2; } }; } }; return r; }
function h(n: int) -> int { const q = 7; const r = risky(n) !{ _ :> { @log = "x"; match n { else :> { const q = 30; return q + 1; } }; } }; return r + q; }
function p(k: K | not, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match k { .A :> { return 1; }, .B(m) :> { return m; }, .C :> { return 3; }, not :> { return 0; } }; } }; return r; }
function o1() -> int { const v = f(.A, 5) !{ _ :> -1 }; return v; }
function o2() -> int { const v = f(.C, 5) !{ _ :> -1 }; return v; }
function o3() -> int { const v = f(.A, 1) !{ _ :> -1 }; return v; }
function o4() -> int { return h(9); }
function o5() -> int { return h(1); }
function o6() -> int { return p(not, 9); }
function o7() -> int { return p(K.B(8), 9); }`), ["o1", "o2", "o3", "o4", "o5", "o6", "o7"]);
    expect([program.o1(), program.o2(), program.o3()]).toEqual([-1, 2, 1]);
    expect([program.o4(), program.o5()]).toEqual([31, 8]);
    expect([program.o6(), program.o7()]).toEqual([0, 8]);
  });
  test("the `match` arm leaving its loop through the inner `match` (`break` / `continue` leave the ARM, not the function)", async () => {
    const src = prog(`function f(k: K) -> int { let t = 0; for (const j of [K.A, K.B(5), K.C, K.A]) { const y = match k { .A :> { @log = "x"; match j { .B(m) :> { break; }, else :> { continue; } }; }, else :> 1 }; t = t + y; } return t; }
function o1() -> int { return f(K.A); }
function o2() -> int { return f(K.C); }`);
    expect(codes(src)).toEqual([]);
    const { program } = await load(src, ["o1", "o2"]);
    expect(program.o1()).toBe(0);
    expect(program.o2()).toBe(4);
  });
  test("a statement `match` that is NOT exhaustive keeps its tested last arm: a value with no arm runs none", async () => {
    const { program } = await load(prog(`function f(n: int) -> string { @log = "-"; match n { 1 :> { @log = "one"; }, 2 :> { @log = "two"; } }; return @log; }
function o1() -> string { return f(1); }
function o2() -> string { return f(2); }
function o3() -> string { return f(3); }`), ["o1", "o2", "o3"]);
    expect([program.o1(), program.o2(), program.o3()]).toEqual(["one", "two", "-"]);
  });
  test("a function whose body ends in such a `match` (no trailing `return`) still runs its arms", async () => {
    const { program } = await load(prog(`function f(k: K) -> int { @log = "x"; match k { .A :> { return 1; }, .B(m) :> { return m; }, else :> { return 3; } }; }
function o1() -> int { return f(K.A); }
function o2() -> int { return f(K.B(6)); }
function o3() -> int { return f(K.C); }`), ["o1", "o2", "o3"]);
    expect([program.o1(), program.o2(), program.o3()]).toEqual([1, 6, 3]);
  });
});
