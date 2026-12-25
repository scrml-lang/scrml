// parse-i-s489.test.js — lane s489-parse-i: the #2386 S239 review follow-ups on the bootstrap's S489-b
// refusals (g-boot-promise-type-s489, g-boot-new-meta-free-callee-s489).
//
// Governing text. SPEC §7.2.1 Amendment S489-b (ruling:user-voice-scrml.md-S489-promise-type-out): "`Promise`
// named in any type position — a return type (`-> Promise<T>`), a parameter or local annotation (`x:
// Promise<T>`), a struct field's type, a type argument, a union member, the right side of a `type`
// declaration — with or without a type argument, SHALL be `E-PROMISE-NOT-IN-SCRML`, reported once, at the
// name `Promise`, and not also an unknown-type error (§14.1.2). The message SHALL name **`waiting T`**".
// (ruling:user-voice-scrml.md-S489-new-out): "A construction `new X(…)` … SHALL be a compile error,
// **`E-NEW-NOT-IN-SCRML`**, reported **once, at `new`**. The construction is still read (its callee and
// its arguments), so a separate error elsewhere in the statement is still reported and no parse cascade
// follows"; "**`^{ }` bodies.** A `new` whose callee is already `E-META-001` there — a free name (`new
// Date()`, §22.12) or a primitive (`new meta.emit(…)`) — is that code, not also this one. Any other `new`
// in a `^{ }` body is this code." §34 E-NEW-NOT-IN-SCRML: the message names "a `map` (§59) for `new Map`
// … where scrml has no form yet … it names none".
//
// Red on base (origin/s489-parse-h + origin/main, 1e05967db): a `Promise` union member was a parse
// cascade (or E-BOOTSTRAP-UNSUPPORTED on a `type` alias); `waiting Promise<int>` was E-TYPE-UNKNOWN
// `waiting` + a parameter cascade; `new Map<string, int>()` cascaded after E-NEW; `Promise<>` added
// E-PARSE-TYPE + E-PARSE-EXPECTED; `^{ new Date() }` was E-NEW; a user `type Map` still got the `map`
// suggestion.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const shown = (src) => errs(src).map((d) => d.code + "@" + src.slice(d.span.start, d.span.end));
const NEW = "E-NEW-NOT-IN-SCRML", PROM = "E-PROMISE-NOT-IN-SCRML", META = "E-META-001";
const P = (body) => `<program>\n${body}\n</program>\n`;
const L = (body) => P(`\${\n${body}\n}\n<p>x</p>`);

// ---- (1) #2386 review LOW-1: the two surviving mutants ----
describe("a `<` on the NEXT line is no `Promise` type argument (promiseTypeAhead's line test, mutant M11)", () => {
  // The line test is the parser's newline discipline for a continuation (a `(` / `[` on the next line does
  // not continue an expression either). It decides only where the next line's `<` is a `<` token: in a
  // `${ }` body or a program body a markup line is its own token, so `type Q = Promise⏎<p>x</p>` reads the
  // same either way (parse-new-promise-type-s489.test.js). Where it does decide — a type split across lines
  // inside brackets — it leaves a cascade after the refusal (recorded residual):
  test("RESIDUAL (recorded, g-boot-promise-type-s489): `fn h(x: Promise⏎<int>)` — the `<int>` on the next line is not its argument", () => {
    // The refusal is the first report, at `Promise`; the `<int>` is then read as more parameters.
    const es = shown(L("    function h(x: Promise\n<int>) -> int { return 1; }"));
    expect(es[0]).toBe(PROM + "@Promise");
    expect(es.length).toBeGreaterThan(1);
  });
  test("on its line, the same list is the type argument: one report", () => {
    expect(shown(L("    function h(x: Promise<int>) -> int { return 1; }"))).toEqual([PROM + "@Promise"]);
  });
});

describe("the E-NEW message's callee test: a `.` hop is a member (newRefusalMsg)", () => {
  // (#2386 mutant M9: the bare-variant conjunct was dead — after an identifier the lexer reads `.Foo` as
  // `.` then a name, never as a bare variant — and is removed)
  test("`new Map.Foo()` is no bare `Map`: the general forms, not the `map` suggestion", () => {
    const es = errs(L("    function f() { const m = new Map.Foo(); return m; }"));
    expect(es.map((d) => d.code)).toEqual([NEW]);
    expect(es[0].message).not.toContain("dictionary");
    expect(es[0].message).toContain("a struct or enum value (§14)");
  });
  test("`new Map.x()` too", () => {
    const es = errs(L("    function f() { const m = new Map.x(); return m; }"));
    expect(es[0].message).not.toContain("dictionary");
  });
  test("a bare `new Map()` gets the `map` suggestion", () => {
    const es = errs(L("    function f() { const m = new Map(); return m; }"));
    expect(es[0].message).toContain("a dictionary is a `map` (§59)");
  });
});

// ---- (2) #2386 review LOW-2: `Promise` as a union member ----
describe("`Promise` as a union member — E-PROMISE-NOT-IN-SCRML once, at `Promise`, no union cascade", () => {
  const one = [
    ["a struct field `a: int | Promise<int>`", L("    type S:struct = { a: int | Promise<int> }")],
    ["a struct field then another", L("    type S:struct = { a: int | Promise<int>, b: int }")],
    ["a bare struct-field member `int | Promise`", L("    type S:struct = { a: int | Promise }")],
    ["a variant field", L("    type V:enum = { A(p: int | Promise<int>), B }")],
    ["a local `const x: int | Promise`", L("    function f() -> int { const x: int | Promise = 1; return 1; }")],
    ["a local `const x: int | Promise<int>`", L("    function f() -> int { const x: int | Promise<int> = 1; return 1; }")],
    ["a parameter", L("    function f(x: int | Promise<int>) -> int { return 1; }")],
    ["a bare parameter member", L("    function f(x: int | Promise) -> int { return 1; }")],
    ["a third member, then another parameter", L("    function f(x: int | string | Promise<int>, y: int) -> int { return y; }")],
    ["after a `| not`", L("    function f(x: int | not | Promise<int>) -> int { return 1; }")],
    ["a type alias `type U = int | Promise<int>`", L("    type U = int | Promise<int>;")],
    ["a bare alias member", L("    type U = int | Promise;")],
    ["the first member", L("    type U = Promise<int> | int;")],
    ["a return type", L("    function f() -> int | Promise<int> { return 1; }")],
    ["a lambda parameter", L("    function f() -> int { const h = (p: int | Promise<int>) => 1; return 1; }")],
    ["a function type's result", L("    function f(cb: (n: int) => int | Promise<int>) -> int { return 1; }")],
  ];
  for (const [what, src] of one) {
    test(what, () => {
      const es = errs(src);
      expect(es.map((d) => d.code + "@" + src.slice(d.span.start, d.span.end))).toEqual([PROM + "@Promise"]);
      expect(es[0].message).toContain("`waiting T`");
    });
  }
  test("a member inside a member: `Promise | not | int`, a function type `int | (p: Promise) => int`, its result `int | (n: int) => Promise`", () => {
    expect(shown(L("    function f(x: Promise | not | int) -> int { return 1; }"))).toEqual([PROM + "@Promise"]);
    expect(shown(L("    function f(x: int | (p: Promise) => int) -> int { return 1; }"))).toEqual([PROM + "@Promise"]);
    expect(shown(L("    function f(x: int | (n: int) => Promise) -> int { return 1; }"))).toEqual([PROM + "@Promise"]);
  });
  test("two `Promise` members are two reports (each a `Promise` named)", () => {
    expect(shown(L("    function f(x: Promise<int> | Promise<string>) -> int { return 1; }"))).toEqual([PROM + "@Promise", PROM + "@Promise"]);
  });
  // s490: the declaration itself is now refused too — §4.15 S490 bullet (ruling:user-voice-scrml.md-S490-promise-name-
  // reserved), E-NAME-COLLIDES-RESERVED, a separate construct from the member (analyze-rulings-log-s490.test.js)
  test("a user `type Promise` as a member: still refused, under this code (the bootstrap has no general union)", () => {
    expect(errs(L("    type Promise:struct = { a: int }\n    function f(x: int | Promise) -> int { return 1; }")).map((d) => d.code).sort()).toEqual(["E-NAME-COLLIDES-RESERVED", PROM]);
  });
  test("a union with no `Promise` member is read as before (alias: E-BOOTSTRAP-UNSUPPORTED; parameter: its cascade)", () => {
    expect(errs(L("    type U = int | string;")).map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(errs(L("    function f(x: int | string) -> int { return 1; }")).map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-PARAM-TYPE-REQUIRED"]);
  });
  test("`T | not` is unchanged", () => {
    expect(errs(L("    function f(x: int | not) -> int { return 1; }")).map((d) => d.code)).toEqual([]);
  });
});

// ---- (3) #2386 review LOW-3: `waiting Promise<T>` ----
describe("`waiting Promise<T>` — the form the message steers to, written around the refused type: one report", () => {
  const one = [
    ["a parameter", L("    function f(x: waiting Promise<int>) -> int { return 1; }")],
    ["a bare `waiting Promise` parameter", L("    function f(x: waiting Promise) -> int { return 1; }")],
    ["a return type", L("    function f() -> waiting Promise<int> { return 1; }")],
    ["a local annotation", L("    function f() -> int { const p: waiting Promise<int> = 1; return 1; }")],
    ["a union after it", L("    function f(x: waiting Promise<int> | int) -> int { return 1; }")],
  ];
  for (const [what, src] of one) {
    test(what, () => {
      expect(shown(src)).toEqual([PROM + "@Promise"]);
    });
  }
  test("`waiting int` is read as before (no `Promise`: not this lane's)", () => {
    expect(errs(L("    function f(x: waiting int) -> int { return 1; }")).map((d) => d.code)).toEqual(["E-TYPE-UNKNOWN", "E-PARAM-TYPE-REQUIRED"]);
  });
});

// ---- (4) #2386 review NIT-1: a user declaration named like the host callee ----
describe("E-NEW's host-specific suggestion only when the callee's name is not the file's own", () => {
  test("a user `type Map:struct` in the file: the general forms", () => {
    const es = errs(L("    type Map:struct = { a: int }\n    function f() { const m = new Map(); return m; }"));
    expect(es.map((d) => d.code)).toEqual([NEW]);
    expect(es[0].message).not.toContain("dictionary");
    expect(es[0].message).toContain("a struct or enum value (§14)");
  });
  test("a user function `Date`: no 'no form yet for what `Date` makes'", () => {
    const es = errs(L("    function Date() -> int { return 1; }\n    function f() { const m = new Date(); return m; }"));
    expect(es[0].message).not.toContain("no form yet");
  });
  test("an imported `Map` (declared in another file, named by the import here): the general forms", () => {
    const files = [
      { path: "app.scrml", src: "<program>\n${\n    import { Map } from \"./t.scrml\";\n    function f() { const m = new Map(); return m; }\n}\n<p>x</p>\n</program>\n" },
      { path: "t.scrml", src: "${\n    export type Map:struct = { a: int }\n}\n" },
    ];
    const es = frontEnd(mods, files, "app.scrml").diags.filter((d) => d.severity === "Error");
    expect(es.map((d) => d.code)).toEqual([NEW]);
    expect(es[0].message).not.toContain("dictionary");
  });
  test("a host read of the name elsewhere (`Date.now()`, a comment) is no declaration: the suggestion stays", () => {
    const es = errs(L("    // a Date, as JS writes it\n    function g() -> number { return Date.now(); }\n    function f() { const m = new Date(); return m; }"));
    expect(es.find((d) => d.code === NEW).message).toContain("no form yet for what `Date` makes");
  });
  test("two `new Map()` and nothing else naming `Map`: both keep the `map` suggestion", () => {
    const es = errs(L("    function f() { const m = new Map(); const n = new Map(); return m; }"));
    expect(es.map((d) => d.code)).toEqual([NEW, NEW]);
    for (const d of es) expect(d.message).toContain("a dictionary is a `map` (§59)");
  });
  test("the code and the span do not change — only the suggestion", () => {
    expect(shown(L("    type Map:struct = { a: int }\n    function f() { const m = new Map(); return m; }"))).toEqual([NEW + "@new"]);
  });
});

// ---- (5) #2386 review NIT-2: cascades after the one report ----
describe("no cascade after the one report", () => {
  const one = [
    ["`new Map<string,int>()`", "new Map<string,int>()", [NEW + "@new"]],
    ["`new Map<string, int>()`", "new Map<string, int>()", [NEW + "@new"]],
    ["`new Set<string>()`", "new Set<string>()", [NEW + "@new"]],
    ["`new Map<string, Set<int>>()` (a generic argument)", "new Map<string, Set<int>>()", [NEW + "@new"]],
    ["`new Map<string, int>` (no argument list)", "new Map<string, int>", [NEW + "@new"]],
    ["`new Map<string, Promise<int>>()` — two constructs, two reports", "new Map<string, Promise<int>>()", [PROM + "@Promise", NEW + "@new"]],
  ];
  for (const [what, e, want] of one) {
    test(what, () => {
      expect(shown(L(`    function f() { const m = ${e}; return m; }`))).toEqual(want);
    });
  }
  test("a `<` that does not open a type list is read as before (`new Map<5>()`: no type-list report)", () => {
    const codes = errs(L("    function f() { const m = new Map<5>(); return m; }")).map((d) => d.code);
    expect(codes[0]).toBe(NEW);
    expect(codes).not.toContain("E-PARSE-TYPE");
  });
  test("the type-argument list keeps the `map` suggestion (`new Map<…>()` is a bare `Map`)", () => {
    expect(errs(L("    function f() { const m = new Map<string, int>(); return m; }"))[0].message).toContain("a dictionary is a `map` (§59)");
  });
  test("`Promise<>` — one report", () => {
    expect(shown(L("    function f() -> Promise<> { return 1; }"))).toEqual([PROM + "@Promise"]);
    expect(shown(L("    const p: Promise<> = 1;"))).toEqual([PROM + "@Promise"]);
  });
});

// ---- (7) g-boot-new-meta-free-callee-s489: `new` in a `^{ }` body ----
describe("`new` in a `^{ }` body: E-META-001 where the callee is free or a primitive, else E-NEW (§7.2.1 S489-b)", () => {
  const M = (body) => P(`^{\n${body}\n}`);
  const cases = [
    ["a free name `new Date()`", M("  const d = new Date();"), [META + "@Date"]],
    ["a free name `new Map()`", M("  const d = new Map();"), [META + "@Map"]],
    ["a member chain on a free name `new Intl.NumberFormat(\"en\")`", M("  const d = new Intl.NumberFormat(\"en\");"), [META + "@Intl.NumberFormat"]],
    ["a hop after it `new Date().getTime()`", M("  const d = new Date().getTime();"), [META + "@Date"]],
    ["type arguments `new Map<string, int>()`", M("  const d = new Map<string, int>();"), [META + "@Map"]],
    ["a primitive `new meta.emit(1)`", M("  const d = new meta.emit(1);"), [META + "@meta.emit"]],
    ["a primitive `new emit(1)`", M("  const d = new emit(1);"), [META + "@emit"]],
    ["in a function declared in the body", M("  function g() { return new Date(); }"), [META + "@Date"]],
    ["a body-local callee `const X = 1; new X()`: E-NEW", M("  const X = 1;\n  const d = new X();"), [NEW + "@new"]],
    ["a parameter callee: E-NEW", M("  function g(X: int) { return new X(); }"), [NEW + "@new"]],
    ["a callee captured from the enclosing scope: E-NEW", P("${\n  const D = 1;\n}\n^{\n  const d = new D();\n}"), [NEW + "@new"]],
    ["one of each: two reports (the parser's report leads, as every parse report does)", M("  const a = new Date();\n  const X = 1;\n  const b = new X();"), [NEW + "@new", META + "@Date"]],
    ["`new Promise(…)` stays E-META-001 at `Promise` (unchanged)", M("  const d = new Promise(1);"), [META + "@Promise"]],
    ["a `^{ }` in a logic body", P("${\n  function f() -> int { ^{ const d = new Date(); } return 1; }\n}"), [META + "@Date"]],
    ["a `^{ }` at the top of a logic block", P("${\n  ^{ const d = new Date(); }\n}"), [META + "@Date"]],
  ];
  for (const [what, src, want] of cases) {
    test(what, () => {
      expect(shown(src)).toEqual(want);
    });
  }
  test("the E-NEW message there is the parser's (names the forms)", () => {
    const es = errs(M("  const X = 1;\n  const d = new X();"));
    expect(es[0].message).toContain("`new` is not scrml (§7.2.1)");
  });
  test("the callee is judged as the expression it is: an index, a parenthesized name", () => {
    expect(shown(M("  const X = [1];\n  const d = new X[0]();"))).toEqual([NEW + "@new"]);
    expect(shown(M("  const d = new D[0]();"))).toEqual([META + "@D[0]"]);
    expect(shown(M("  const d = new (Date)();"))).toEqual([META + "@Date"]);
    expect(shown(M("  const X = [1];\n  const k = 0;\n  const d = new X[k]();"))).toEqual([META + "@X[k]"]);
  });
  test("a nested `new new Date()()` — the callee is a construction: E-NEW once, at the first `new`", () => {
    expect(shown(M("  const d = new new Date()();"))).toEqual([NEW + "@new"]);
  });
  test("a body with another parse error: the meta checker does not judge it, and the construction keeps its report (no cascade either way)", () => {
    expect(shown(M("  const a = new Date();\n  const b = 1 +;"))).toEqual([NEW + "@new", "E-META-002@;"]);
    expect(shown(M("  const b = 1 +;\n  const a = new Date();"))).toEqual(["E-META-002@;", NEW + "@new"]);
  });
  test("outside a `^{ }` body nothing changes: one E-NEW at `new`", () => {
    expect(shown(L("    function f() -> int { const d = new Date(); return 1; }"))).toEqual([NEW + "@new"]);
  });
});

// ---- s489-parse-i r1 (#2393 review HIGH-1, LOW-1, LOW-2, mutants): the parser's E-NEW is never dropped ----
// The parser reports every construction E-NEW-NOT-IN-SCRML at `new` and never takes that report out; only
// the meta checker, VISITING the construction's `^new(callee)` mark, replaces it (E-META-001 at the callee —
// the driver drops the parser's report for it, parse.scrml withoutMetaJudgedNew). A construction the meta
// checker never visits keeps its E-NEW. Red on 190766a41: every HIGH-1 shape below compiled CLEAN (or with
// E-INTERNAL-RECOVERED-UNREPORTED / E-META-EVAL-001 only) — the parser dropped the report on token evidence
// (the `new` inside a `^{ }`), and the template around it became a placeholder the meta checker skips.
describe("r1 — a `new` never loses every report", () => {
  const M = (body) => P(`^{\n${body}\n}`);
  const hasNewReport = (src) => {
    const cs = errs(src).map((d) => d.code);
    return cs.includes(NEW) || cs.includes(META);
  };
  const high1 = [
    ["a template slot in a dead ternary branch", M("  const s = false ? `${new Date()}` : \"a\";\n  emit(\"<p>\" + s + \"</p>\");")],
    ["a template slot in an uncalled lambda, the block emitting", M("  const f = () => `${new Date()}`;\n  emit(\"<p>x</p>\");")],
    ["a template slot in an uncalled function, the block emitting", M("  function g() -> string { return `${new Date()}`; }\n  emit(\"<p>x</p>\");")],
    ["a template slot in a markup-position block", P("<div>^{ const s = `${new Date()}`; }</div>")],
    ["a template slot under `if (false)`", M("  if (false) { const s = `${new Date()}`; }")],
    ["a template slot in a runtime block's branch", P("<n:int=1/>\n^{\n  if (meta.get(\"n\") > 5) { meta.emit(`${new Date()}`); }\n}")],
    ["a template slot with a local callee", M("  const X = 1;\n  const d = `a ${new X()} b`;")],
    ["a template slot in an emit argument", M("  emit(`<p>${new Date()}</p>`);")],
  ];
  // s490-parse-j (#2393 r1 review LOW-4): in a `^{ }` body a construction's E-NEW no longer makes its
  // template a placeholder (parse.scrml tmplErrorCount) — the slot holds the mark and the meta checker
  // visits it: a free callee is E-META-001 at it (§7.2.1 S489-b), a local one keeps E-NEW. One report each.
  for (const [what, src] of high1) {
    const local = what.includes("local callee");
    test(`HIGH-1: ${what} — one report: ${local ? "E-NEW at `new`" : "E-META-001 at `Date`"} (the meta checker visits the template's slot)`, () => {
      expect(shown(src)).toEqual([local ? NEW + "@new" : META + "@Date"]);
    });
  }
  const low1 = [
    ["a `match` arm's markup", (b) => P(`<n:int=1/>\n<div>\${ match @n { 1 :> <p>^{ ${b} }</p>, _ :> <p>b</p> } }</div>`)],
    ["a ternary's markup", (b) => P(`<n:int=1/>\n<div>\${ @n > 0 ? <p>^{ ${b} }</p> : <p>b</p> }</div>`)],
    ["a returned markup value", (b) => P(`\${\n  function f() -> markup { return <p>^{ ${b} }</p>; }\n}\n<div>\${ f() }</div>`)],
    ["a cell initializer", (b) => P(`<n:int=^{ ${b} }/>`)],
    ["a `lift` in a function", (b) => P(`\${\n  function f() { lift <p>^{ ${b} }</p>; }\n}`)],
    ["an `effect` body", (b) => P(`<n:int=1/>\n\${\n  effect (@n) { ^{ ${b} } }\n}`)],
  ];
  for (const [what, wrap] of low1) {
    test(`LOW-1: ${what} (the meta checker never judges the block) — E-NEW stands, free or local callee`, () => {
      expect(errs(wrap("const d = new Date();")).map((d) => d.code)).toContain(NEW);
      expect(errs(wrap("const X = 1; const d = new X();")).map((d) => d.code)).toContain(NEW);
    });
  }
  test("LOW-2: a construction among a dropped hop's operands keeps its report (`new X().foo(new Date())`)", () => {
    expect(shown(M("  const X = 1;\n  const d = new X().foo(new Date());"))).toEqual([NEW + "@new", NEW + "@new"]);
    expect(shown(M("  const d = new Date().foo(new Map());"))).toEqual([NEW + "@new", NEW + "@new"]);
    expect(shown(L("    function f() -> int { const d = new Date().foo(new Map()); return 1; }"))).toEqual([NEW + "@new", NEW + "@new"]);
  });
  test("every shape above has a report for its `new`", () => {
    for (const [, src] of high1) expect(hasNewReport(src)).toBe(true);
  });
  test("`^{ new new Date()() }` — one E-NEW (the inner construction is the outer's callee)", () => {
    expect(shown(M("  new new Date()();"))).toEqual([NEW + "@new"]);
  });
  test("the E-NEW in a body is the parser's, with its message (a body-local `Date` / `Map`: the general forms, NIT-1)", () => {
    const d = errs(M("  const Date = 1;\n  const d = new Date();"));
    expect(d.map((x) => x.code)).toEqual([NEW]);
    expect(d[0].message).toContain("a declaration and its instances (§66)");
    expect(d[0].message).not.toContain("no form yet");
    const m = errs(M("  const Map = 1;\n  const d = new Map();"));
    expect(m[0].message).not.toContain("a dictionary is a `map`");
    const h = errs(M("  const D = 1;\n  const d = new D();\n  const e = Date.now;"));
    expect(h.map((x) => x.code)).toEqual([NEW, META]);
  });
  test("a member callee on a keyword root is the whole chain (`new not.Foo.constructor()`: E-META-001 at it)", () => {
    expect(shown(M("  const d = new not.Foo.constructor();"))).toEqual([META + "@not.Foo.constructor"]);
    expect(shown(M("  const d = new not.Foo();"))).toEqual([NEW + "@new"]);
  });
  test("NIT-1: a parameter named as the callee (`f(Map: int)`) makes the message the general forms", () => {
    const d = errs(L("    function f(Map: int) -> int { const m = new Map(); return 1; }"));
    expect(d.map((x) => x.code)).toEqual([NEW]);
    expect(d[0].message).not.toContain("a dictionary is a `map`");
    expect(d[0].message).toContain("a declaration and its instances (§66)");
  });
  test("NIT-1: a member callee on a declared name keeps the general forms (`type Map …; new Map.Foo()`)", () => {
    const d = errs(L("    type Map:struct = { a: int }\n    function f() -> int { const m = new Map.Foo(); return 1; }"));
    expect(d.filter((x) => x.code === NEW)[0].message).toContain("a declaration and its instances (§66)");
  });
  test("a parser warning in the body does not change the verdict (local callee: E-NEW; free: E-META-001)", () => {
    const w = frontEnd(mods, [{ path: "app.scrml", src: M("  const X = 1;\n  const d = new X();\n  const s = \"a ${x} b\";") }], "app.scrml").diags;
    expect(w.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([NEW]);
    expect(w.map((d) => d.code)).toContain("W-STRING-INTERP-LITERAL");
    expect(shown(M("  const d = new Date();\n  const s = \"a ${x} b\";"))).toEqual([META + "@Date"]);
  });
  test("each construction is its own report: `Date.now(); new Date()` and two `new Date()` — two E-META-001", () => {
    expect(shown(M("  const a = Date.now();\n  const d = new Date();"))).toEqual([META + "@Date", META + "@Date"]);
    expect(shown(M("  const a = new Date();\n  const b = new Date();"))).toEqual([META + "@Date", META + "@Date"]);
  });
  test("an E-META-001 elsewhere does not take a local construction's E-NEW (it stands at that callee only)", () => {
    expect(shown(M("  const X = 1;\n  const b = new X();\n  const a = new Date();"))).toEqual([NEW + "@new", META + "@Date"]);
    expect(shown(M("  const X = 1;\n  const b = new X();\n  const a = Date.now();"))).toEqual([NEW + "@new", META + "@Date"]);
  });
  test("the callee after a line break is still the callee; after a comment the two reports both stand (fail closed)", () => {
    expect(shown(M("  const d = new\n    Date();"))).toEqual([META + "@Date"]);
    expect(shown(M("  const d = new /* c */ Date();"))).toEqual([NEW + "@new", META + "@Date"]);
  });
  test("a `^{ }` block before a function is no body around the function's `new` (inMetaBody's depth)", () => {
    expect(shown(L("    ^{ const a = 1; }\n    function f() -> int { const d = new Date(); return 1; }"))).toEqual([NEW + "@new", "E-BOOTSTRAP-UNSUPPORTED@^{ const a = 1; }"]);
    expect(shown(P("^{ const a = 1; }\n${\n  function f() -> int { const d = new Date(); return 1; }\n}"))).toEqual([NEW + "@new"]);
  });
  test("a member hop on a local is the local's member (`o.B`: E-NEW), and a free chain's message names its root", () => {
    expect(shown(M("  const o = { B: 1 };\n  const d = new o.B();"))).toEqual([NEW + "@new"]);
    expect(errs(M("  const d = new Intl.NumberFormat(\"en\");"))[0].message).toContain("`Intl` is not available");
  });
  test("a primitive constructed twice: two E-META-001 (each construction its own report, never merged)", () => {
    expect(shown(M("  const a = new emit(1);\n  const b = new emit(2);"))).toEqual([META + "@emit", META + "@emit"]);
  });
  test("a one-argument call in a body is no construction (`emit(…)` evaluates, `reflect(T)` is judged as itself)", () => {
    expect(errs(P("<div>^{ emit(\"<b>x</b>\"); }</div>"))).toEqual([]);
    expect(shown(M("  const t = reflect(Nope);"))).toEqual(["E-META-003@Nope"]);
  });
  test("a local named as a primitive is the local (`const emit = 1; new emit()`, a parameter `meta`): E-NEW", () => {
    expect(shown(M("  const emit = 1;\n  const d = new emit();"))).toEqual([NEW + "@new"]);
    expect(shown(M("  function g(meta: int) -> int { const d = new meta(); return 1; }"))).toEqual([NEW + "@new"]);
  });
  test("a mark outside a body (a string `\"^\"` before a `{`) changes nothing: E-NEW stands", () => {
    expect(shown(P("<n:int=1/>\n${\n  function f() -> int { const v = match \"^\" { _ :> new Date() }; return 1; }\n}"))).toEqual([NEW + "@new"]);
  });
  test("the driver pairs a report with a meta report of ITS file only", () => {
    const a = "<program>\n^{\n  const X = 1;\n  const d = new X();\n}\n</program>\n";
    const b = "<program>\n^{\n  const X = 1;\n  const d = new D();\n}\n</program>\n";
    const ds = frontEnd(mods, [{ path: "a.scrml", src: a }, { path: "b.scrml", src: b }], "a.scrml").diags.filter((d) => d.severity === "Error");
    // (b.scrml's second `<program>` is its own E-BOOTSTRAP-UNSUPPORTED — not this test's)
    expect(ds.filter((d) => d.code === NEW || d.code === META).map((d) => d.file + ":" + d.code)).toEqual(["a.scrml:" + NEW, "b.scrml:" + META]);
  });
  test("a nested block's construction is judged with the outer body's scope", () => {
    expect(shown(M("  const X = 1;\n  ^{ const d = new X(); }"))).toEqual([NEW + "@new"]);
    expect(shown(M("  ^{ const d = new Date(); }"))).toEqual([META + "@Date"]);
  });
});
