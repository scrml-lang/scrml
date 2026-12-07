// match-block-arms-s486.test.js — s486-match-block-arms: a `{ … }` arm that holds a statement
// and yields with `lift`, and a leaving arm, in a §18 plain `match` whose VALUE is used.
// Before this lane every such arm was refused: "Core's `match` arm is one expression".
//
// SPEC, verbatim:
//   §18.2  "arm-body ::= expression | block-body | leave-stmt"; "leave-stmt ::= 'return' expression?
//          | 'fail' variant-expr | 'break' Label? | 'continue' Label?"; "Leaving arms (S462). … It
//          means exactly what the same statement means as the only statement of a `{ }` block arm
//          (`:> { return }`), and leaves the same way: `return` and `fail` leave the enclosing
//          function, `break` / `continue` leave or continue the enclosing loop"; "it applies wherever
//          a `match-arm` does: a `match` arm in statement, declaration and value position".
//   §18.4  "A leaving arm (a leave-stmt, or a block that leaves on every path) contributes no type to
//          the arm unification."
//   §18.5  "A block arm in a VALUE position — a `match` or `!{}` whose result is used … — yields its
//          value with **`lift <expr>;`**"; "A brace holding exactly ONE expression … is that
//          expression"; "A block arm body's result type SHALL be the type of its `lift` operand; a
//          block arm with no `lift` has result type `void`"; "`lift` in an arm block designates that
//          arm's value at most once on any path".
//   §18.3  "A `match` construct is an **expression**. It produces a value."
//
// The bootstrap builds it where the `match` is a statement's WHOLE value (a block `let` / `const`
// initializer, a `return` operand, an assignment statement's value — and the value of such an arm):
// it is lowered as the statement form, the taken arm's statements run in order and only its, and its
// value is written to one local the statement reads. Elsewhere (an argument, an operand, an
// interpolation, a `lift` operand) it stays refused (INTERIM). An arm that neither yields nor leaves
// is E-TYPE-001 (ruling:user-voice-scrml.md-S486-value-match-void-arm-error, §18.4 — lane
// s486-analyze-voidarm); an arm that lifts on each path is §18.5-legal and not built (INTERIM,
// g-boot-arm-lift-per-path-s486).

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEndNoUnusedLint as frontEnd } from "../slice-m2/no-unused-lint.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 300000 });
afterEach(() => expectNoPageErrors());

const run = (src) => frontEnd(mods, [{ path: "t.scrml", src }]);
const codes = (src) => [...new Set(run(src).diags.filter((d) => d.severity === "Error").map((d) => d.code))].sort();
const diag = (src, code) => run(src).diags.find((d) => d.code === code);
const clean = (src) => {
  const r = run(src);
  expect(r.diags.filter((d) => d.severity === "Error").map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return r;
};
const $ = (sel) => document.querySelector(sel);
let k = 0;
const load = (src, expose = []) => loadProgram(clean(src).core, "s486mba-" + k++, expose);

const TYPES = `type K:enum = { A, B(n: int), C }\ntype E:enum = { Bad(msg: string), Big }\n`;
const prog = (body) => `<program>\n${TYPES}let <log:string=""/>\nlet <out:string=""/>\n${body}\n<p id="o">\${@out}</p>\n</program>\n`;
const UNSUP = "E-BOOTSTRAP-UNSUPPORTED";

// ---------------------------------------------------------------------------
describe("codes — admitted where the `match` is a statement's whole value", () => {
  const BODY = (pos) => prog(`function f(k: K) -> string {
    ${pos} match k {
        .A :> "a",
        .B(n) :> { const d = n * 2; lift \`b\${d}\`; },
        .C :> return "early"
    };
    ${pos.startsWith("return") ? "" : "return y;"}
}`);
  test("a block `const` initializer", () => {
    expect(codes(BODY("const y ="))).toEqual([]);
  });
  test("a `return` operand", () => {
    expect(codes(BODY("return"))).toEqual([]);
  });
  test("an assignment statement's value (a local and a cell)", () => {
    expect(codes(prog(`function f(k: K) -> string {
    let y = "";
    y = match k { .A :> "a", .B(n) :> { const d = n; lift \`\${d}\`; }, .C :> return "c" };
    @out = match k { .A :> { @log = "w"; lift "a"; }, else :> "z" };
    return y;
}`))).toEqual([]);
  });
  test("a `fail` arm in a `!` function, `break` / `continue` arms in a loop", () => {
    expect(codes(prog(`function f(k: K)! -> E {
    const y = match k { .A :> fail E.Big, .B(n) :> { if (n > 3) { fail E.Bad("big"); } lift n; }, .C :> 0 };
    return y;
}
function g(xs: int[]) -> int {
    let s = 0;
    for (const x of xs) {
        const v = match x { 1 :> { continue; }, 2 :> { break; }, _ :> { const t = x * 10; lift t; } };
        s = s + v;
    }
    return s;
}`))).toEqual([]);
  });
  test("the Core: one `value` local, the statement form's `if` chain, no Expr.Match arm holds a statement", () => {
    const r = clean(prog(`function f(k: K) -> string {
    const y = match k { .A :> "a", .B(n) :> { const d = n; lift \`\${d}\`; }, .C :> "c" };
    return y;
}`));
    const js = JSON.stringify(r.core);
    expect(js).toContain('"hint":"value"');
    expect(js).toContain('"hint":"arm"');
  });
});

describe("codes — still refused (INTERIM) inside a larger expression", () => {
  test("an argument / an operand / an interpolation: E-BOOTSTRAP-UNSUPPORTED naming the whole-value positions", () => {
    const arg = prog(`function show(s: string) -> string { return s; }
function f(k: K) -> string {
    return show(match k { .A :> { @log = "x"; lift "a"; }, else :> "z" });
}`);
    expect(codes(arg)).toEqual([UNSUP]);
    expect(diag(arg, UNSUP).message).toContain("whole value of a statement");
    const op = prog(`function f(k: K) -> string {
    const y = "p" + match k { .A :> return "r", else :> "z" };
    return y;
}`);
    expect(codes(op)).toEqual([UNSUP]);
  });
  test("a `lift` operand of a bound loop is not a whole-value position here", () => {
    expect(codes(prog(`function f(xs: int[]) -> int[] {
    const ys = for (const x of xs) { lift match x { 1 :> { const q = 9; lift q; }, _ :> x }; };
    return ys;
}`))).toEqual([UNSUP]);
  });
  // s486-analyze-voidarm r1 (#2229 review NIT-1): a branch `lift` before the closing one is a second
  // `lift` on that path — E-LIFT-002 (§10.1), not a refusal by name; it still appends to no loop
  test("§18.5: a `lift` before the arm block's closing one on its path is E-LIFT-002 — it never appends to a bound loop around the `match`", () => {
    const inFn = prog(`function f(k: K, c: bool) -> int {
    const v = match k { .A :> { if (c) { lift 1; } lift 2; }, else :> 3 };
    return v;
}`);
    expect(codes(inFn)).toEqual(["E-LIFT-002"]);
    expect(diag(inFn, "E-LIFT-002").message).toContain("at most once on any path");
    const inLoop = prog(`function g(xs: int[], c: bool) -> int[] {
    const ys = for (const x of xs) {
        const v = match x { 1 :> { if (c) { lift 100; } lift 2; }, _ :> x };
        lift v;
    };
    return ys;
}`);
    expect(codes(inLoop)).toEqual(["E-LIFT-002"]);
  });
  test("a `lift` in a statement loop inside a value arm is still refused by name", () => {
    const src = prog(`function f(k: K, xs: int[]) -> int {
    const v = match k { .A :> { for (const z of xs) { lift z; } lift 2; }, else :> 3 };
    return v;
}`);
    expect(codes(src)).toEqual([UNSUP]);
    expect(diag(src, UNSUP).message).toContain("is not the arm's closing statement");
  });
  test("a bare tail after a statement stays E-ARM-TAIL-VALUE; a direct `defer` stays E-DEFER-UNSUPPORTED-SITE", () => {
    expect(codes(prog(`function f(k: K) -> string {
    const y = match k { .A :> { @log = "x"; "a"; }, else :> "z" };
    return y;
}`))).toEqual(["E-ARM-TAIL-VALUE"]);
    expect(codes(prog(`function f(k: K) -> string {
    const y = match k { .A :> { defer { @log = "d"; } lift "a"; }, else :> "z" };
    return y;
}`))).toEqual(["E-DEFER-UNSUPPORTED-SITE"]);
  });
});

// ---------------------------------------------------------------------------
// s486-analyze-voidarm — ruling:user-voice-scrml.md-S486-value-match-void-arm-error (owner: "Compile
// error (Recommended)"). SPEC §18.4 (S486): "In a value position … a block arm that neither yields with
// `lift` nor leaves on every path SHALL be a compile error (E-TYPE-001)"; an explicit absent value is
// `lift not;`.
describe("E-TYPE-001 — a value `match` arm that neither yields nor leaves (§18.4, S486 ruling)", () => {
  const VOID = "E-TYPE-001";
  test("in a whole-value position: one E-TYPE-001, at the arm, naming it and suggesting `lift not;`", () => {
    const src = prog(`function f(k: K) -> string {
    const y = match k { .A :> { @log = "x"; @log = "y"; }, else :> "z" };
    return y;
}`);
    const r = run(src).diags.filter((d) => d.severity === "Error");
    expect(r.map((d) => d.code)).toEqual([VOID]);
    expect(r[0].message).toContain("arm `.A` of a `match` whose value is used produces no value");
    expect(r[0].message).toContain("`lift not;`");
    // at the arm (its pattern starts the span)
    expect(src.slice(r[0].span.start, r[0].span.start + 2)).toBe(".A");
  });
  test("every whole-value position: a `let`, a `return` operand, an assignment to a local and to a cell", () => {
    for (const body of [
      `let y = match k { .A :> { @log = "x"; @log = "y"; }, else :> "z" };\n    return y;`,
      `return match k { .B(n) :> { const d = n; @log = "d"; }, else :> "z" };`,
      `let y = "";\n    y = match k { .C :> { @log = "c"; @log = "d"; }, else :> "z" };\n    return y;`,
      `@out = match k { .A :> { @log = "a"; @log = "b"; }, else :> "z" };\n    return @out;`,
    ]) {
      expect(codes(prog(`function f(k: K) -> string {\n    ${body}\n}`))).toEqual([VOID]);
    }
  });
  test("inside a larger expression it is the same type error (not an INTERIM refusal)", () => {
    expect(codes(prog(`function show(s: string) -> string { return s; }
function f(k: K) -> string {
    return show(match k { .A :> { @log = "x"; @log = "y"; }, else :> "z" });
}`))).toEqual([VOID]);
  });
  test("a literal subject and a `T | not` subject", () => {
    expect(codes(prog(`function f(n: int) -> string {
    const y = match n { 1 :> { @log = "1"; @log = "2"; }, _ :> "z" };
    return y;
}`))).toEqual([VOID]);
    expect(codes(prog(`function f(s: string | not) -> string {
    const y = match s { not :> { @log = "n"; @log = "m"; }, else :> "q" };
    return y;
}`))).toEqual([VOID]);
  });
  test("each void arm is reported, once each", () => {
    const r = run(prog(`function f(k: K) -> string {
    const y = match k { .A :> { @log = "a"; @log = "b"; }, .B(n) :> { @log = "b"; @log = "c"; }, .C :> "c" };
    return y;
}`)).diags.filter((d) => d.severity === "Error");
    expect(r.map((d) => d.code)).toEqual([VOID, VOID]);
    expect(r[0].message).toContain("arm `.A`");
    expect(r[1].message).toContain("arm `.B");
  });
  test("`lift not;` is the explicit absent value: the arm yields `not` (`T | not`)", async () => {
    const src = prog(`function f(k: K) -> string | not {
    const y = match k { .A :> { @log = "a"; lift not; }, else :> "z" };
    return y;
}
function o1() -> string { const v = f(K.A); if (v is given) { return v; } return "absent"; }
function o2() -> string { const v = f(K.C); if (v is given) { return v; } return "absent"; }
function logv() -> string { return @log; }`);
    const { program } = await load(src, ["o1", "o2", "logv"]);
    expect(program.o1()).toBe("absent");
    expect(program.logv()).toBe("a");
    expect(program.o2()).toBe("z");
  });
  test("a statement `match` keeps its void arms (§18.5: in a statement position a block arm yields nothing)", () => {
    expect(codes(prog(`function f(k: K) {
    match k { .A :> { @log = "x"; @log = "y"; }, else :> { @log = "z"; } };
}`))).toEqual([]);
  });
});

// s486-analyze-voidarm (#2226 review LOW-2) — `armStmtLeaves`: an arm LEAVES only when every path
// through it leaves (§18.4 "a block that leaves on every path"). An arm that leaves on some paths and
// falls through on another is a void arm (E-TYPE-001 above) — never a leaving arm, whose type is not
// counted: were it counted as leaving, `y` would hold `not` at run time on the falling path.
describe("a leaving arm leaves on EVERY path (armStmtLeaves)", () => {
  const VOID = "E-TYPE-001";
  const F = (arm) => prog(`function f(k: K, c: bool) -> int {
    const y: int = match k { .A :> ${arm}, else :> 3 };
    return y + 100;
}`);
  test("an `if` whose one branch leaves and the other falls through is not leaving", () => {
    expect(codes(F(`{ if (c) { return 1; } else { const z = 0; } }`))).toEqual([VOID]);
    expect(codes(F(`{ if (c) { const z = 0; } else { return 1; } }`))).toEqual([VOID]);
  });
  test("an `if` with no `else` is not leaving", () => {
    expect(codes(F(`{ const z = 0; if (c) { return 1; } }`))).toEqual([VOID]);
  });
  test("a loop that may complete is not leaving; one that never completes is", () => {
    expect(codes(F(`{ for (const x of [1, 2]) { if (c) { return x; } } }`))).toEqual([VOID]);
    expect(codes(F(`{ for { return 1; } }`))).toEqual([]);
  });
  test("both branches leaving, and nested: leaving", () => {
    expect(codes(F(`{ if (c) { return 1; } else { return 2; } }`))).toEqual([]);
    expect(codes(F(`{ const z = 0; if (c) { return 1; } else { if (z > 0) { return 2; } else { return 3; } } }`))).toEqual([]);
  });
  test("runtime: an arm leaving on both branches leaves; the other arms yield", async () => {
    const src = prog(`function f(k: K, c: bool) -> int {
    const y: int = match k { .A :> { if (c) { return 1; } else { return 2; } }, else :> 3 };
    return y + 100;
}
function o1() -> int { return f(K.A, true); }
function o2() -> int { return f(K.A, false); }
function o3() -> int { return f(K.C, false); }`);
    const { program } = await load(src, ["o1", "o2", "o3"]);
    expect([program.o1(), program.o2(), program.o3()]).toEqual([1, 2, 103]);
  });
});

// s486-analyze-voidarm (#2226 review LOW-3) — §18.5: "`lift` in an arm block designates that arm's value
// at most once on any path". An arm that lifts on each path (`{ if (c) { lift q; } else { lift 2; } }`)
// is legal; the bootstrap builds only an arm whose LAST statement is its one `lift`, so it is refused
// by name, once, at the arm (INTERIM, g-boot-arm-lift-per-path-s486) — not as a void arm, and not once
// per `lift`.
describe("a `lift` on each path of an arm: one INTERIM refusal (§18.5)", () => {
  test("in a whole-value position: one E-BOOTSTRAP-UNSUPPORTED citing §18.5 and the gap", () => {
    const r = run(prog(`function f(k: K, c: bool) -> int {
    const v = match k { .A :> { const q = 1; if (c) { lift q; } else { lift 2; } }, else :> 0 };
    return v;
}`)).diags.filter((d) => d.severity === "Error");
    expect(r.map((d) => d.code)).toEqual([UNSUP]);
    expect(r[0].message).toContain("at most once on any path");
    expect(r[0].message).toContain("g-boot-arm-lift-per-path-s486");
    expect(r[0].message).toContain("arm `.A`");
  });
  test("a leaving branch beside a lifting one, and nested `if`s, are the same shape", () => {
    expect(codes(prog(`function f(k: K, c: bool) -> int {
    const v = match k { .A :> { const q = 1; if (c) { return 9; } else { lift q; } }, else :> 0 };
    return v;
}`))).toEqual([UNSUP]);
    expect(codes(prog(`function f(k: K, c: bool, d: bool) -> int {
    const v = match k { .A :> { const q = 1; if (c) { if (d) { lift 1; } else { lift q; } } else { lift 2; } }, else :> 0 };
    return v;
}`))).toEqual([UNSUP]);
  });
  test("inside a larger expression too: one report", () => {
    const r = run(prog(`function show(n: int) -> int { return n; }
function f(k: K, c: bool) -> int {
    return show(match k { .A :> { const q = 1; if (c) { lift q; } else { lift 2; } }, else :> 0 });
}`)).diags.filter((d) => d.severity === "Error");
    expect(r.map((d) => d.code)).toEqual([UNSUP]);
  });
  // s486-analyze-voidarm r1 (#2229 review LOW-1): the arm is reported void ONCE — its `lift`s are
  // not "legal but unbuilt" (the arm is a type error), so they are resolved quietly
  test("a `lift` on only one path is a void arm: E-TYPE-001 alone, its `lift` not reported", () => {
    for (const arm of [
      `{ const q = 1; if (c) { lift q; } else { const z = 2; } }`,
      // an `if` with no `else`: its false path yields nothing
      `{ const q = 1; if (c) { lift q; } }`,
      `{ @log = "a"; if (c) { lift 1; } }`,
      // a statement after the `if`: the lifting path continues, the other still yields nothing
      `{ if (c) { lift 1; } @log = "x"; }`,
    ]) {
      const r = run(prog(`function f(k: K, c: bool) -> int {
    const v = match k { .A :> ${arm}, else :> 0 };
    return v;
}`)).diags.filter((d) => d.severity === "Error");
      expect(r.map((d) => d.code)).toEqual(["E-TYPE-001"]);
      expect(r[0].message).toContain("arm `.A`");
    }
  });
  test("a `lift` on each path, followed by statements, lifts on each path (§10.1: `lift` does not end the block)", () => {
    expect(codes(prog(`function f(k: K, c: bool) -> int {
    const v = match k { .A :> { if (c) { lift 1; } else { lift 2; } @log = "x"; }, else :> 0 };
    return v;
}`))).toEqual([UNSUP]);
  });
});

// s486-analyze-voidarm r1 (#2229 review NIT-1) — §10.1: "If a single arm body contains two or more
// reachable `lift` statements on the same execution path, the compiler SHALL emit E-LIFT-002."
describe("E-LIFT-002 — two `lift`s on one path of a value arm (§10.1, §18.5)", () => {
  const TWICE = "E-LIFT-002";
  test("a branch `lift` then the closing `lift`: E-LIFT-002 alone, at the second", () => {
    const src = prog(`function f(k: K, b: bool) -> int {
    const y = match k { .A :> { if (b) { lift 1; } lift 2; }, else :> 3 };
    return y;
}`);
    const r = run(src).diags.filter((d) => d.severity === "Error");
    expect(r.map((d) => d.code)).toEqual([TWICE]);
    expect(src.slice(r[0].span.start, r[0].span.end)).toContain("2");
  });
  test("a `lift` on each branch, then the closing `lift`; two in a row; in a `!{}` arm", () => {
    expect(codes(prog(`function f(k: K, b: bool) -> int {
    const y = match k { .A :> { if (b) { lift 1; } else { lift 2; } lift 3; }, else :> 3 };
    return y;
}`))).toEqual([TWICE]);
    expect(codes(prog(`function f(k: K, b: bool) -> int {
    const y = match k { .A :> { const q = 1; if (b) { lift q; lift 2; } else { lift 3; } }, else :> 3 };
    return y;
}`))).toEqual([TWICE]);
    expect(codes(prog(`function bad(k: K)! -> E { if (k is .A) { fail E.Big; } return 1; }
function f(k: K, b: bool) -> int {
    const r = bad(k) !{ .Big :> { if (b) { lift 1; } lift 2; }, .Bad(m) :> 0 };
    return r;
}`))).toEqual([TWICE]);
  });
  test("a `!{}` arm lifting on one path before a closing write: E-ERROR-012 alone, its `lift` not reported", () => {
    expect(codes(prog(`function bad(k: K)! -> E { if (k is .A) { fail E.Big; } return 1; }
function f(k: K, b: bool) -> int {
    let z = 0;
    const r = bad(k) !{ .Big :> { if (b) { lift 1; } z = 2; }, .Bad(m) :> 0 };
    return r + z;
}`))).toEqual(["E-ERROR-012"]);
  });
  test("a `lift` on a path that then leaves is not a second one", () => {
    expect(codes(prog(`function f(k: K, b: bool) -> int {
    const y = match k { .A :> { if (b) { return 9; } lift 2; }, else :> 3 };
    return y;
}`))).toEqual([]);
  });
});

// s486-analyze-voidarm r1 (#2229 review MED-1) — the ruling (user-voice S486, "a void block arm in a
// value `match` is a compile error") is about ONE `void` arm beside value arms. §18.4 rule 4: "If all
// arms produce `void`, the match expression has type `void` and is treated as a statement (§18.3)";
// §18.3: "It SHALL NOT be assigned to a variable (E-TYPE-001: void not assignable)", and of `return
// match` with all-`void` arms: "If the function is explicitly typed as `-> void`, this is valid."
describe("an all-`void` value `match` — the void-arm rule needs a value arm (§18.3, §18.4 rule 4)", () => {
  const VOID = "E-TYPE-001";
  const ALLV = `match k { .A :> { @log = "a"; @log = "b"; }, else :> { @log = "c"; @log = "d"; } }`;
  const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
  test("`return` of it in a `-> void` function is not a type error: refused by name per arm (INTERIM)", () => {
    const r = errs(prog(`function g(k: K) -> void { return ${ALLV}; }`));
    expect(r.map((d) => d.code)).toEqual([UNSUP, UNSUP]);
    expect(r[0].message).toContain("§18.3");
    expect(r[0].message).toContain("g-boot-return-void-match-s486");
    expect(r[0].message).toContain("arm `.A`");
  });
  test("its value assigned: ONE E-TYPE-001, at the `match`, \"void not assignable\" (§18.3)", () => {
    const src = prog(`function f(k: K) -> int { const y = ${ALLV}; return 1; }`);
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([VOID]);
    expect(r[0].message).toContain("void not assignable");
    expect(r[0].message).not.toContain("unifies with no arm value");
    expect(src.slice(r[0].span.start, r[0].span.start + 5)).toBe("match");
  });
  // s486-analyze-folds (#2229 r1 review LOW-3): the `return` of an UNANNOTATED function moved out — see
  // "the `return` of a function that declares no return type" below
  test("in a larger expression, an assignment: one E-TYPE-001 each", () => {
    for (const body of [
      `function show(x: int | not) -> int { return 1; }\nfunction f(k: K) -> int { return show(${ALLV}); }`,
      `function f(k: K) -> int { let y = 0; y = ${ALLV}; return y; }`,
    ]) {
      const r = errs(prog(body));
      expect(r.map((d) => d.code)).toEqual([VOID]);
      expect(r[0].message).toContain("void not assignable");
    }
  });
  test("a leaving arm beside `void` arms is not a value arm: still all-`void`", () => {
    const r = errs(prog(`function f(k: K) -> int {
    const y = match k { .A :> { @log = "a"; @log = "b"; }, .B(n) :> return n, else :> { @log = "c"; @log = "d"; } };
    return 1;
}`));
    expect(r.map((d) => d.code)).toEqual([VOID]);
    expect(r[0].message).toContain("void not assignable");
  });
  test("one value arm beside them: each `void` arm is reported (the ruling)", () => {
    const r = errs(prog(`function f(k: K) -> int {
    const y = match k { .A :> { @log = "a"; @log = "b"; }, .B(n) :> 2, else :> { @log = "c"; @log = "d"; } };
    return y;
}`));
    expect(r.map((d) => d.code)).toEqual([VOID, VOID]);
    expect(r[0].message).toContain("unifies with no arm value");
  });
  // #2229 CI (with #2227): a brace that is ONE guard-`match` is that `match` (§7.2.2 rule 3) — a value
  // arm, never `void`; its unbuilt value reading (a guard arm with statements) is refused by name
  test("a `{ match … given … }` arm brace whose guard arm holds statements: refused by name, not E-TYPE-001", () => {
    const r = errs(prog(`function f(k: K, n: int | not) -> int {
    return match k {
        .A :> { match k { given n :> { @log = "x"; lift n; }, .A :> 2, else :> 3 } },
        else :> 0
    };
}`));
    expect(r.map((d) => d.code)).toEqual([UNSUP]);
    expect(r[0].message).toContain("§7.2.2 rule 3");
  });
  test("a statement `match` with all-`void` arms is unchanged (valid)", () => {
    expect(codes(prog(`function f(k: K) -> int { ${ALLV}; return 1; }`))).toEqual([]);
  });
});

// s486-analyze-voidarm (#2226 review NIT-1) — a loop head's `let` is not a block `let`: the refusal
// names the positions without contradicting itself.
describe("a run-form `match` in a `for` head's `let`", () => {
  test("is refused, and the message says a loop head's initializer is not a whole-value position", () => {
    const src = prog(`function f(k: K) -> int {
    let s = 0;
    for (let i = match k { .A :> { @log = "i"; lift 1; }, else :> 2 }; i < 4; i = i + 1) { s = s + i; }
    return s;
}`);
    expect(codes(src)).toEqual([UNSUP]);
    const m = diag(src, UNSUP).message;
    expect(m).toContain("a block's `let` / `const` initializer (not a loop head's");
  });
});

describe("codes — the match's own rules are unchanged", () => {
  test("exhaustiveness: E-TYPE-020 for a missing variant, E-MATCH-012 for `T | not` with no `not` arm", () => {
    expect(codes(prog(`function f(k: K) -> string {
    const y = match k { .A :> { @log = "x"; lift "a"; }, .C :> return "c" };
    return y;
}`))).toEqual(["E-TYPE-020"]);
    expect(codes(prog(`function f(s: string | not) -> string {
    const y = match s { "a" :> { @log = "x"; lift "a"; }, "b" :> return "b" };
    return "q";
}`))).toEqual(["E-MATCH-012"]);
  });
  test("§18.4 rule 3: lifted values of conflicting types are E-TYPE-001; a leaving arm contributes no type", () => {
    expect(codes(prog(`function f(k: K) -> string {
    const y = match k { .A :> { const q = 1; lift q; }, .B(n) :> { const r = "s"; lift r; }, .C :> "c" };
    return "x";
}`))).toEqual(["E-TYPE-001"]);
    expect(codes(prog(`function f(k: K) -> int {
    const y = match k { .A :> { const q = 1; lift q; }, .B(n) :> return 7, .C :> fail_free(n0()) };
    return y;
}
fn n0() -> int { return 0; }
fn fail_free(x: int) -> int { return x; }`))).toEqual([]);
  });
  test("the lifted value's type flows to the binding: a string lifted into an `int` return is a type error", () => {
    const c = codes(prog(`function f(k: K) -> int {
    const y = match k { .A :> { const q = "s"; lift q; }, else :> "t" };
    return y;
}`));
    expect(c.length).toBe(1);
    expect(c[0]).toMatch(/^E-TYPE-/);
  });
  test("§19.16.3: a `return` arm inside a deferred body is E-DEFER-CONTROL-FLOW", () => {
    expect(codes(prog(`function f(k: K) -> int {
    defer {
        const z = match k { .A :> { return 5; }, else :> 3 };
        @log = \`\${z}\`;
    }
    return 1;
}`))).toEqual(["E-DEFER-CONTROL-FLOW"]);
  });
});

// ---------------------------------------------------------------------------
describe("runtime — the taken arm's statements run, in order, and only its", () => {
  const SRC = prog(`function note(s: string) -> string { @log = @log + s; return s; }
function f(k: K) -> string {
    const y = match k {
        .A :> { note("a1"); note("a2"); lift note("a3"); },
        .B(n) :> { const d = n * 2; note(\`b\${d}\`); lift \`B\${d + 1}\`; },
        .C :> { note("c"); lift "C"; }
    };
    note("|");
    return y;
}
<button id="a" onclick={ @log = ""; @out = f(K.A); }>a</button>
<button id="b" onclick={ @log = ""; @out = f(K.B(4)); }>b</button>
<button id="c" onclick={ @log = ""; @out = f(K.C); }>c</button>
<p id="l">\${@log}</p>`);
  test("each arm's side effects only, in source order, before the statement that reads the value", async () => {
    await load(SRC);
    click($("#a"));
    expect($("#l").textContent).toBe("a1a2a3|");
    expect($("#o").textContent).toBe("a3");
    click($("#b"));
    expect($("#l").textContent).toBe("b8|");
    expect($("#o").textContent).toBe("B9");
    click($("#c"));
    expect($("#l").textContent).toBe("c|");
    expect($("#o").textContent).toBe("C");
  });
});

describe("runtime — leaving arms leave as §18.2 says", () => {
  const SRC = prog(`function ret(k: K) -> string {
    const y = match k { .A :> return "early", .B(n) :> { lift \`b\${n}\`; }, .C :> "c" };
    @log = @log + "after";
    return \`got:\${y}\`;
}
function bad(k: K)! -> E {
    const y = match k { .A :> fail E.Big, .B(n) :> { if (n > 3) { fail E.Bad("big"); } lift n; }, .C :> 0 };
    return y + 100;
}
function tryBad(k: K) -> string {
    const r = bad(k) !{ .Big :> -1, .Bad(m) :> -2 };
    return \`\${r}\`;
}
function loops(xs: int[]) -> int {
    let s = 0;
    outer: for (const x of xs) {
        const v = match x { 1 :> { continue outer; }, 2 :> { break outer; }, _ :> { const t = x * 10; lift t; } };
        s = s + v;
    }
    return s;
}
function retA() -> string { return ret(K.A); }
function retB(n: int) -> string { return ret(K.B(n)); }
function badA() -> string { return tryBad(K.A); }
function badB(n: int) -> string { return tryBad(K.B(n)); }
function badC() -> string { return tryBad(K.C); }
function loops1() -> int { return loops([3, 1, 4, 2, 5]); }
function loops2() -> int { return loops([1, 1, 6]); }`);
  test("`return` leaves the function — the statement and the rest never run", async () => {
    const { program } = await load(SRC, ["retA", "retB"]);
    expect(program.retA()).toBe("early");
    expect($("#o").textContent).toBe("");
    expect(program.retB(3)).toBe("got:b3");
  });
  test("`fail` leaves the function with the failure (bare and inside the block)", async () => {
    const { program } = await load(SRC, ["badA", "badB", "badC"]);
    expect(program.badA()).toBe("-1");
    expect(program.badB(9)).toBe("-2");
    expect(program.badB(2)).toBe("102");
    expect(program.badC()).toBe("100");
  });
  test("`continue outer` / `break outer` leave the loop body before the sum", async () => {
    const { program } = await load(SRC, ["loops1", "loops2"]);
    expect(program.loops1()).toBe(70);
    expect(program.loops2()).toBe(60);
  });
});

describe("runtime — nesting, `T | not`, literal subjects, payload binders, one subject evaluation", () => {
  const SRC = prog(`function nested(k: K, j: K) -> string {
    return match k {
        .A :> match j {
            .A :> { const q = "aa"; lift q; },
            .B(m) :> return \`inner\${m}\`,
            .C :> "ac"
        },
        .B(n) :> { const bb = match j { .A :> { lift \`\${n}A\`; }, else :> "x" }; lift \`b\${bb}\`; },
        .C :> "c"
    };
}
function maybe(s: string | not) -> string {
    let r = "";
    r = match s {
        not :> { const z = "none"; lift z; },
        _ :> { lift "some"; }
    };
    return r;
}
function lit(n: int) -> string {
    const v = match n {
        1 :> { const one = "one"; lift one; },
        2 :> "two"
    };
    if (v is given) { return v; }
    return "absent";
}
function pick(k: K) -> K { @log = @log + "p"; return k; }
function once(k: K) -> string {
    const v = match pick(k) { .A :> { lift "A"; }, .B(n) :> { lift \`\${n}\`; }, .C :> return "C" };
    return v;
}
function n1() -> string { return nested(K.A, K.A); }
function n2() -> string { return nested(K.A, K.B(5)); }
function n3() -> string { return nested(K.A, K.C); }
function n4() -> string { return nested(K.B(2), K.A); }
function n5() -> string { return nested(K.B(2), K.C); }
function n6() -> string { return nested(K.C, K.A); }
function m1() -> string { return maybe(not); }
function m2() -> string { return maybe("q"); }
function o1() -> string { @log = ""; return once(K.B(4)); }
function logv() -> string { return @log; }`);
  test("a nested `match` in an arm, and a run-form `match` inside a run-form arm", async () => {
    const { program } = await load(SRC, ["n1", "n2", "n3", "n4", "n5", "n6"]);
    expect([program.n1(), program.n2(), program.n3(), program.n4(), program.n5(), program.n6()]).toEqual(["aa", "inner5", "ac", "b2A", "bx", "c"]);
  });
  test("a `T | not` subject: the `not` arm's block; a literal subject no arm takes gives `not`", async () => {
    const { program } = await load(SRC, ["m1", "m2", "lit"]);
    expect(program.m1()).toBe("none");
    expect(program.m2()).toBe("some");
    expect(program.lit(1)).toBe("one");
    expect(program.lit(2)).toBe("two");
    expect(program.lit(7)).toBe("absent");
  });
  test("the subject is evaluated once", async () => {
    const { program } = await load(SRC, ["o1", "logv"]);
    expect(program.o1()).toBe("4");
    expect(program.logv()).toBe("p");
  });
});

// ---------------------------------------------------------------------------
// s487-analyze-folds (the held s486-analyze-folds items) — the #2229 r1 review follow-ups (LOW-1, LOW-3,
// NIT-1, NIT-2) and #2221 review NIT-2.
describe("s486-analyze-folds — one report per fault in a value arm", () => {
  const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
  // LOW-1: §18.5 "`lift` in an arm block designates that arm's value at most once on any path" — the
  // path `lift`s before a bare tail are legal, so the bare tail's E-ARM-TAIL-VALUE is the one report
  test("a bare tail after path `lift`s: E-ARM-TAIL-VALUE alone (match and `!{}`)", () => {
    for (const arm of [`{ if (b) { lift 1; } else { lift 2; } note("x"); }`, `{ lift 1; note("x"); }`]) {
      expect(errs(prog(`function note(s: string) -> string { return s; }
function f(k: K, b: bool) -> int {
    const y = match k { .A :> ${arm}, else :> 3 };
    return y;
}`)).map((d) => d.code)).toEqual(["E-ARM-TAIL-VALUE"]);
    }
    expect(errs(prog(`function note(s: string) -> string { return s; }
function bad(k: K)! -> E { if (k is .A) { fail E.Big; } return 1; }
function f(k: K, b: bool) -> int {
    const y = bad(k) !{ .Big :> { if (b) { lift 1; } else { lift 2; } note("x"); }, .Bad(m) :> 0 };
    return y;
}`)).map((d) => d.code)).toEqual(["E-ARM-TAIL-VALUE"]);
  });
  // LOW-3: §18.3 "Returning a `void` match expression from a function that has an inferred non-void
  // return type is a type error (E-TYPE-001). If the function is explicitly typed as `-> void`, this is
  // valid." — a function that declares no return type is neither; SPEC is open, so fail closed by name
  test("the `return` of a function that declares no return type: refused by name per arm (INTERIM), not E-TYPE-001", () => {
    const ALLV = `match k { .A :> { @log = "a"; @log = "b"; }, else :> { @log = "c"; @log = "d"; } }`;
    const r = errs(prog(`function g(k: K) { return ${ALLV}; }`));
    expect(r.map((d) => d.code)).toEqual([UNSUP, UNSUP]);
    expect(r[0].message).toContain("§18.3");
    expect(r[0].message).toContain("inferred non-void return type");
    expect(r[0].message).toContain("g-boot-return-void-match-s486");
    expect(r[0].message).toContain("declares no return type");
    // the statement form stays valid; a declared `-> int` is still a type error
    expect(codes(prog(`function g(k: K) { ${ALLV}; return; }`))).toEqual([]);
    expect(errs(prog(`function g(k: K) -> int { return ${ALLV}; }`)).map((d) => d.code)).toEqual(["E-TYPE-001"]);
  });
  // s487-analyze-folds r1 (#2249 review LOW-1): another `return` of the function carries a value, so
  // the function's inferred return type is non-void and §18.3 settles it — E-TYPE-001, not the
  // INTERIM refusal (whose "declare `-> void`" would be the wrong fix)
  test("the `return` of an undeclared function that returns a value elsewhere: E-TYPE-001", () => {
    const ALLV = `match k { .A :> { @log = "a"; @log = "b"; }, else :> { @log = "c"; @log = "d"; } }`;
    for (const other of [`if (c) { return 5; }`, `const h = match k { .A :> { if (c) { return 7; } lift 1; }, else :> 2 }; if (h > 1) { @log = "h"; }`]) {
      const r = errs(prog(`function g(k: K, c: boolean) { ${other} return ${ALLV}; }`));
      expect(r.map((d) => d.code)).toEqual(["E-TYPE-001"]);
    }
    // a lambda's own `return`, and a nested function's, carry no value of the function's: still the
    // INTERIM refusal
    for (const other of [`const fl = (x: int) => { return x + 1; }; if (fl(1) > 1) { @log = "l"; }`, `function inner(x: int) -> int { return x + 1; } if (inner(1) > 1) { @log = "i"; }`]) {
      const r = errs(prog(`function g(k: K, c: boolean) { ${other} return ${ALLV}; }`));
      expect(r.map((d) => d.code)).toEqual([UNSUP, UNSUP]);
      expect(r[0].message).toContain("declares no return type");
    }
  });
  // s487-analyze-next (#2249 r1 review, LOW residual): §18.3's E-TYPE-001 needs "an inferred non-void
  // return type". The other `return` does not settle one when it is itself an all-`void` `match`
  // (§18.4 rule 4: type `void`), or a call whose type is the function's own (`return g(…)` in `g`,
  // directly or through a function that declares no return type): SPEC does not say what those infer,
  // so they stay the INTERIM refusal per arm. Never accepted.
  test("the other `return` is a second all-`void` match, or the function's own type: the INTERIM refusal, not E-TYPE-001", () => {
    const ALLV = `match k { .A :> { @log = "a"; @log = "b"; }, else :> { @log = "c"; @log = "d"; } }`;
    for (const [pre, other] of [
      ["", `if (c) { return ${ALLV}; }`],
      ["", `if (c) { return g(k, false); }`],
      [`function h(k: K, c: boolean) { return g(k, c); }\n`, `if (c) { return h(k, false); }`],
    ]) {
      const r = errs(prog(`${pre}function g(k: K, c: boolean) { ${other} return ${ALLV}; }`));
      expect(r.map((d) => d.code).filter((c) => c === "E-TYPE-001")).toEqual([]);
      expect(r.length).toBeGreaterThan(0);
      expect(r.every((d) => d.code === UNSUP && d.message.includes("declares no return type"))).toBe(true);
    }
    // …but a call that settles a value — a declared `-> int`, or an undeclared function that returns
    // one (even beside a call back into `g`) — gives `g` an inferred non-void type: E-TYPE-001
    for (const [pre, other] of [
      [`function h(k: K) -> int { return 1; }\n`, `if (c) { return h(k); }`],
      [`function h(k: K, c: boolean) { if (c) { return g(k, c); } return 7; }\n`, `if (c) { return h(k, false); }`],
      ["", `if (c) { return g(k, false); } if (k is .A) { return 5; }`],
    ]) {
      const r = errs(prog(`${pre}function g(k: K, c: boolean) { ${other} return ${ALLV}; }`));
      expect(r.map((d) => d.code)).toEqual(["E-TYPE-001"]);
    }
  });
  // s487-analyze-next2 (#2257 review LOW-2): a call of a NESTED function is read against the functions
  // in scope at it (a nested `function inner` shadows a file-scope `inner`, §7.3.1), so a nested
  // recursive one settles nothing, as a top-level one does not — the file scope alone read `inner` as
  // a call of nothing, i.e. settled, and gave E-TYPE-001.
  test("a nested function's call settles the type only as a top-level one would", () => {
    const ALLV = `match k { .A :> { @log = "a"; @log = "b"; }, else :> { @log = "c"; @log = "d"; } }`;
    for (const [pre, other] of [
      ["", `function inner() { return inner(); } if (c) { return inner(); }`],
      ["", `function a() { return d(); } function d() { return a(); } if (c) { return a(); }`],
      // the nested `inner` shadows the file's settled one
      [`function inner() { return 3; }\n`, `function inner() { return inner(); } if (c) { return inner(); }`],
      // `f` reaches itself only through its nested function
      [`function f() { function inner() { return f(); } return inner(); }\n`, `if (c) { return f(); }`],
    ]) {
      const r = errs(prog(`${pre}function g(k: K, c: boolean) { ${other} return ${ALLV}; }`));
      expect(r.map((d) => d.code).filter((x) => x === "E-TYPE-001")).toEqual([]);
      expect(r.length).toBeGreaterThan(0);
      expect(r.every((d) => d.code === UNSUP && d.message.includes("declares no return type"))).toBe(true);
    }
    // a nested function that settles a value (directly, through another nested one, or declared) still does
    for (const [pre, other] of [
      ["", `function inner() { return 1; } if (c) { return inner(); }`],
      ["", `function a() { return d(); } function d() { return 2; } if (c) { return a(); }`],
      ["", `function inner() -> int { return inner(); } if (c) { return inner(); }`],
      [`function f() { function inner() { return 1; } return inner(); }\n`, `if (c) { return f(); }`],
    ]) {
      const r = errs(prog(`${pre}function g(k: K, c: boolean) { ${other} return ${ALLV}; }`));
      expect(r.map((d) => d.code)).toEqual(["E-TYPE-001"]);
    }
  });
  // s487-analyze-folds r1 (#2249 review NIT-2): a block lambda's `return` is the lambda's, not the
  // enclosing function's — the function's missing return type does not route it to the INTERIM
  // refusal; the lambda's own refusals stand beside it. (voidMode's `env.nest.lam < 0` is one guard
  // of this; the lambda body's cleared FailCtx — fnSym -1, so fnRetUndeclared is false — is the
  // other, so dropping `lam < 0` alone is an equivalent mutant. This pins the behaviour.)
  test("a block lambda's `return` of an all-`void` match inside an undeclared function: not the function's case", () => {
    const ALLV = `match k { .A :> { @log = "a"; @log = "b"; }, else :> { @log = "c"; @log = "d"; } }`;
    const r = errs(prog(`function g(k: K) { const fl = (x: int) => { return ${ALLV}; }; fl(1); return; }`));
    expect(r.some((d) => d.message.includes("declares no return type"))).toBe(false);
    expect(r.map((d) => d.code)).toContain("E-TYPE-001");
  });
  // NIT-1: a closing `lift` of markup is refused by the parser ("lifting MARKUP …"); the arm has one
  // path and one `lift`, so it takes no per-path report
  test("an arm whose one closing `lift` is markup: the markup refusal, no per-path message", () => {
    for (const other of [`<p>x</p>`, `{ lift <p>x</p>; }`]) {
      const r = errs(`<program>\n${TYPES}let <kk:K=.A/>\n<div>\${match @kk { .A :> { lift <h1>hi</h1>; }, else :> ${other} }}</div>\n</program>\n`);
      expect(r.some((d) => d.message.includes("lifting MARKUP"))).toBe(true);
      expect(r.filter((d) => d.message.includes("on each path"))).toEqual([]);
    }
  });
  // NIT-2: the per-path message names the `lift`-then-statements shape too (§10.1: `lift` does not end the block)
  test("the per-path message fits `{ lift 1; s = 3; }`", () => {
    const r = errs(prog(`function f(k: K) -> int {
    let s = 0;
    const y = match k { .A :> { lift 1; s = 3; }, else :> 3 };
    return y + s;
}`));
    expect(r.map((d) => d.code)).toEqual([UNSUP]);
    expect(r[0].message).toContain("or by a `lift` followed by statements");
  });
});

// #2221 review NIT-2 — a statement-position arm's `lift` with no bound loop: a guard arm and a plain arm
// get ONE code. In a bare `function` body that is §10.4's: "`lift` inside a bare `function name() { ... }`
// body SHALL be a compile error (E-SYNTAX-002)"; outside one (a handler) the bootstrap's INTERIM refusal.
describe("s486-analyze-folds — a statement arm's `lift` with nowhere to go: one code for guard and plain arms", () => {
  const errs = (src) => run(src).diags.filter((d) => d.severity === "Error").map((d) => d.code);
  const fnArm = (arm) => prog(`function f(n: int | not, k: K) {
    match k {
        ${arm},
        .A :> { @log = "a"; },
        else :> { @log = "z"; }
    }
}`);
  test("in a bare `function` body: E-SYNTAX-002 for both", () => {
    expect(errs(fnArm(`given n :> { lift n; }`))).toEqual(["E-SYNTAX-002"]);
    expect(errs(fnArm(`.B(m) :> { lift m; }`))).toEqual(["E-SYNTAX-002"]);
  });
  test("in an event handler (no function): the INTERIM refusal", () => {
    const hArm = (arm) => `<program>\n${TYPES}let <log:string=""/>\nlet <k:K=.A/>\n<button onclick={ match @k { ${arm}, .A :> { @log = "a"; }, else :> { @log = "z"; } }; }>go</button>\n</program>\n`;
    expect(errs(hArm(`.B(m) :> { lift m; }`))).toEqual([UNSUP]);
  });
});

// s487-analyze-folds — the #2229 r2 review LOWs.
describe("s487-analyze-folds — #2229 r2 review LOW-1 / LOW-2", () => {
  const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
  const BAD = `function note(s: string) -> string { @log = @log + s; return s; }
function bad(k: K)! -> E { if (k is .A) { fail E.Big; } return 1; }`;
  // LOW-1 (k3): the `!{}` value path's braceValueUnbuilt check. §7.2.2 rule 3: "a `{ … }` holding
  // exactly ONE expression and no `;` at its own top level, written as the body of a `match` or `!{}`
  // arm whose value is used (§18.5) … is that expression" — a `{ match … given … }` brace is that
  // `match`, a value; its guard arm with statements is not built there: refused by name, not
  // E-ERROR-012 ("produces no value")
  test("a `!{}` value arm that is a `{ match … given … }` brace: refused by name (§7.2.2 rule 3), not E-ERROR-012", () => {
    const r = errs(prog(`${BAD}
function f(k: K, n: int | not) -> int { const r = bad(k) !{ .Big :> { match k { given n :> { note("g"); lift n; }, .A :> 2, else :> 3 } }, .Bad(m) :> 0 }; return r; }`));
    expect(r.map((d) => d.code)).toEqual([UNSUP]);
    expect(r[0].message).toContain("§7.2.2 rule 3");
  });
  // LOW-1 (k2): braceValueUnbuilt is `a.bare` AND no one expression — a `!{}` arm `{ 6 }` is the
  // one-expression brace (§7.2.2 rule 3), so it builds and yields 6
  test("a `!{}` value arm `{ 6 }` builds and yields 6", async () => {
    const { program } = await load(prog(`${BAD}
function f(k: K) -> int { const r = bad(k) !{ .Big :> { 6 }, .Bad(m) :> 0 }; return r; }
function fa() -> int { return f(K.A); }
function fc() -> int { return f(K.C); }`), ["fa", "fc"]);
    expect(program.fa()).toBe(6);
    expect(program.fc()).toBe(1);
  });
  // LOW-2: a statement `match` led by a `given` guard arm, inside an arm whose value is used, is a
  // statement `match` like its non-guard twin: its arm's `lift` is a statement arm's (§49.6 rule 7 —
  // in a bare `function`, §10.4's E-SYNTAX-002), never a second `lift` of the enclosing arm (E-LIFT-002)
  test("a guard `match` statement in a value arm: the same report as its non-guard twin", () => {
    const twin = (inner, kw) => prog(`${BAD}
${kw} f(k: K, n: int | not) -> int { const y = match k { .A :> { ${inner}; lift 5; }, else :> 0 }; return y; }`);
    const guard = `match k { given n :> { lift n; }, .A :> 2, else :> 3 }`;
    const plain = `match k { .A :> { lift 1; }, else :> 2 }`;
    for (const kw of ["function", "fn"]) {
      const g = errs(twin(guard, kw));
      const p = errs(twin(plain, kw));
      expect(g.map((d) => d.code)).toEqual(p.map((d) => d.code));
      expect(g.map((d) => d.code)).not.toContain("E-LIFT-002");
      expect(g[0].message).toBe(p[0].message);
    }
    expect(errs(twin(guard, "function")).map((d) => d.code)).toEqual(["E-SYNTAX-002"]);
    expect(errs(twin(guard, "fn")).map((d) => d.code)).toEqual([UNSUP]);
    // a guard `match` statement whose arms do not lift is unchanged (valid), and the arm's own `lift` is its value
    expect(codes(twin(`match k { given n :> { note("g"); }, .A :> { note("a"); }, else :> { note("c"); } }`, "function"))).toEqual([]);
  });
});
