// parse-new-promise-type-s489.test.js — lane s489-parse-h: the bootstrap parser reports the S489-b codes
// for `new X(…)` and for `Promise` in a type position (g-boot-new-not-in-scrml-s489,
// g-boot-promise-type-s489).
//
// Governing text. SPEC §7.2.1 Amendment S489-b (1), ruling:user-voice-scrml.md-S489-new-out: "A construction
// `new X(…)` — any `X`: a name (`new Date()`), a member chain (`new Intl.NumberFormat("en")`), with or without
// an argument list (`new Map`), and with a call or member after it (`new Date().getTime()`) — anywhere in
// scrml logic … SHALL be a compile error, **`E-NEW-NOT-IN-SCRML`**, reported **once, at `new`**. The
// construction is still read (its callee and its arguments), so a separate error elsewhere in the statement
// is still reported and no parse cascade follows. A nested `new new X()()` is one report, at the first
// `new`"; "**One report per construct.** `new Promise(…)` is `E-PROMISE-NOT-IN-SCRML` …, and `new
// Function(…)` is `E-LOGIC-EXECUTABLE-SINK`"; "**The scrml form the message names.** … a `map` (§59) where
// JavaScript writes `new Map`, a `set[K]` (§59.12) for `new Set`, a tape (§66.12) for `new Array`, a failure
// variant (`fail .E`, §19) for `new Error`. Where scrml has no form yet for what a constructor made (a date,
// a regular expression, a typed array), the message names none"; "**The word is not at fault.**"; "**A
// `<host>` binding's target is not scrml logic**" (pa-ruled:S489-new-host-target).
// (2), ruling:user-voice-scrml.md-S489-promise-type-out: "`Promise` named in any type position — a return
// type (`-> Promise<T>`), a parameter or local annotation (`x: Promise<T>`), a struct field's type, a type
// argument, a union member, the right side of a `type` declaration — with or without a type argument, SHALL
// be `E-PROMISE-NOT-IN-SCRML`, reported once, at the name `Promise`, and not also an unknown-type error
// (§14.1.2). The message SHALL name **`waiting T`**". "⚑ **Not decided by the ruling:** a user type DECLARED
// with the name `Promise`" — so a declared `type Promise` keeps resolving as before.
//
// Red on base (origin/s489-parse-g + origin/main, c30810f0a): every `new X(…)` was E-BOOTSTRAP-UNSUPPORTED
// ("not in the bootstrap yet", INTERIM); `-> Promise<int>` was E-TYPE-UNKNOWN plus a parse cascade at `<`.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const shown = (src) => errs(src).map((d) => d.code + "@" + src.slice(d.span.start, d.span.end));
const NEW = "E-NEW-NOT-IN-SCRML", PROM = "E-PROMISE-NOT-IN-SCRML", SINK = "E-LOGIC-EXECUTABLE-SINK";

const P = (body) => `<program>\n${body}\n</program>\n`;
const fnBody = (stmts) => P(`\${\n    type K:enum = { A, B }\n    function g(a: int) -> int { return a; }\n    function f(n: int, xs: int[], s: string, k: K) -> int {\n        ${stmts}\n        return 1;\n    }\n}\n<p>x</p>`);
const POS = {
  init: (e) => fnBody(`const v = ${e};`),
  stmt: (e) => fnBody(`${e};`),
  arg: (e) => fnBody(`const v = g(${e});`),
  arm: (e) => fnBody(`const v = match n { 1 :> ${e}, else :> 0 };`),
  cell: (e) => P(`<v:int=(${e})/>\n<p>x</p>`),
  interp: (e) => P(`<n:int=1/>\n<p>\${${e}}</p>`),
  handler: (e) => P(`<n:int=1/>\n<button onclick={ const d = ${e}; }>b</button>`),
  server: (e) => P(`\${\n    server function sv() -> int { const d = ${e}; return 1; }\n}\n<p>x</p>`),
};

describe("`new X(…)` — E-NEW-NOT-IN-SCRML once, at `new` (§7.2.1 Amendment S489-b)", () => {
  const forms = ["new Date()", "new Map()", "new Map", "new Intl.NumberFormat(\"en\")", "new Intl.NumberFormat(\"en\").format(1)",
    "new Date().getTime()", "new new X()()", "new X`a`", "new window.Map()", "new (g)(1)", "new X()?.[0]", "new {}"];
  for (const [pn, mk] of Object.entries(POS)) {
    for (const e of forms) {
      test(`${pn}: \`${e}\``, () => {
        expect(shown(mk(e))).toEqual([NEW + "@new"]);
      });
    }
  }
  test("PERMANENT: the message says `new` is not scrml, never 'not in the bootstrap yet' / INTERIM", () => {
    const m = errs(POS.init("new Date()"))[0].message;
    expect(m).toContain("`new` is not scrml (§7.2.1)");
    expect(m).not.toContain("not in the bootstrap");
    expect(m).not.toContain("INTERIM");
  });
  test("the code is an Error", () => {
    expect(String(mods.severity.severityOf(NEW))).toBe("Error");
  });
});

describe("the message names the scrml form (§34 E-NEW-NOT-IN-SCRML row)", () => {
  const msg = (e) => errs(POS.init(e))[0].message;
  test("`new Map` → a `map` (§59)", () => { expect(msg("new Map()")).toContain("a dictionary is a `map` (§59)"); });
  test("`new Set` → a `set[K]` (§59.12)", () => { expect(msg("new Set([1])")).toContain("a `set[K]` (§59.12)"); });
  test("`new Array` → a tape (§66.12)", () => { expect(msg("new Array(3)")).toContain("a sequence is a tape (§66.12)"); });
  test("`new Error` → a failure variant (§19)", () => { expect(msg("new Error(\"x\")")).toContain("`fail .V` (§19)"); });
  for (const c of ["Date", "RegExp", "Float32Array", "Uint8Array", "ArrayBuffer"]) {
    test(`\`new ${c}\` → no form yet (Appendix D), and none named`, () => {
      const m = msg(`new ${c}(1)`);
      expect(m).toContain("scrml has no form yet for what `" + c + "` makes (Appendix D)");
      expect(m).not.toContain("§59");
      expect(m).not.toContain("§66");
    });
  }
  test("any other callee → the general forms (a declaration, a struct / enum value, a map, a tape)", () => {
    const m = msg("new Widget(1)");
    expect(m).toContain("a declaration and its instances (§66), a struct or enum value (§14), a `map` (§59), a tape (§66.12)");
  });
  test("only a BARE-name callee picks a specific form: `new window.Map()`, `new Map.x()` get the general one", () => {
    expect(msg("new window.Map()")).toContain("a declaration and its instances (§66)");
    expect(msg("new Map.x()")).toContain("a declaration and its instances (§66)");
    expect(msg("new Date.x()")).not.toContain("Appendix D");
    // `.Entry` touching the name lexes as a bare variant — a member here, so the callee is no bare name
    expect(msg("new Map.Entry()")).toContain("a declaration and its instances (§66)");
  });
});

describe("one report per construct — `new Promise` / `new Function` keep their codes", () => {
  test("`new Promise(…)` is E-PROMISE-NOT-IN-SCRML at `Promise`, not also E-NEW", () => {
    expect(shown(POS.init("new Promise((r) => r(1))"))).toEqual([PROM + "@Promise"]);
    expect(shown(POS.init("new Promise"))).toEqual([PROM + "@Promise"]);
  });
  test("`new Function(…)` is E-LOGIC-EXECUTABLE-SINK at `Function`, not also E-NEW", () => {
    expect(shown(POS.init("new Function(\"return 1\")"))).toEqual([SINK + "@Function"]);
  });
  test("`new.target` is not a construction (refused by its own name, not E-NEW)", () => {
    expect(errs(POS.init("new.target")).map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
});

describe("the construction is read whole: no cascade, a separate error is still reported", () => {
  test("a name outside the construction is judged (`new Date() + zz`)", () => {
    expect(shown(POS.init("new Date() + zz")).sort()).toEqual([NEW + "@new", "E-SCOPE-001@zz"].sort());
  });
  test("inside it nothing is judged (`new Zz(zz)`): one report", () => {
    expect(shown(POS.init("new Zz(zz)"))).toEqual([NEW + "@new"]);
  });
  test("a missing `;` after it is still reported (E-NEW arms no cascade guard — readWholeNotIn)", () => {
    expect(shown(fnBody("const v = new Map()\n        const w = 2;"))).toEqual([NEW + "@new", "E-STMT-MISSING-SEMICOLON@"]);
  });
  test("an expression statement of it takes its `;` judgment (namedOperatorStmt)", () => {
    expect(shown(fnBody("new Map()\n        const w = 2;"))).toEqual([NEW + "@new", "E-STMT-MISSING-SEMICOLON@"]);
  });
  test("two constructions, two reports", () => {
    expect(shown(fnBody("const v = new Map(); const w = new Set();"))).toEqual([NEW + "@new", NEW + "@new"]);
  });
  test("a body-top `new Map();` is code (its refusal stands); `new features are coming` is prose", () => {
    expect(shown(P("<n:int=1/>\nnew Map();\n<p>x</p>"))).toEqual([NEW + "@new"]);
    expect(errs(P("<n:int=1/>\nnew features are coming\n<p>x</p>")).map((d) => d.code)).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
  });
  test("`throw new Error(…)`: the `throw` and the `new` are two constructs, one report each", () => {
    expect(errs(fnBody("throw new Error(\"x\");")).map((d) => d.code).sort()).toEqual([NEW, "E-THROW-NOT-IN-SCRML"].sort());
  });
});

describe("not fired: the word, and a `<host>` binding's target (pa-ruled:S489-new-host-target)", () => {
  test("a struct field / member / key named `new`, `new` in a string and in markup text", () => {
    const src = P("    type Box:struct = { new: int }\n    function one(b: Box) -> int {\n        const k: Box = { new: 2 };\n        const s = \"new Date()\";\n        return b.new + k.new + s.length;\n    }\n    <p id=\"o\">${one({ new: 1 })} new Date()</p>");
    expect(errs(src).map((d) => d.code)).toEqual([]);
  });
  test("`_{ }` foreign code is opaque", () => {
    expect(errs(P("${\n    function f() -> int { return 1; }\n}\n_{ const d = new Date(); }\n<p>x</p>")).map((d) => d.code)).not.toContain(NEW);
  });
  test("`-> T = new window.X(…)` in a `<host>` is the binding's `construct` access, not refused", () => {
    const src = P("<host>\n    watch(onChange: (es: int) => int) -> IntersectionObserver = new window.IntersectionObserver(onChange)\n</host>\n<p>x</p>");
    expect(errs(src).map((d) => d.code)).not.toContain(NEW);
    const src2 = P("<host>\n    fmt(n: number) -> string = new Intl.NumberFormat(\"en\").format(n)\n</host>\n<p>x</p>");
    expect(errs(src2).map((d) => d.code)).not.toContain(NEW);
  });
});

describe("the refusals-table `new X(…)` row is retired (the parser names the construct)", () => {
  test("no row names `new`", () => {
    const rows = mods.refusals.refusalTable();
    expect(rows.filter((r) => r.pattern[0] === "new")).toEqual([]);
  });
  test("a real E-SCOPE-001 on the `new`'s line is reported beside it, not re-labelled", () => {
    expect(shown(fnBody("const v = new Date(); g(zz);")).sort()).toEqual([NEW + "@new", "E-SCOPE-001@zz"].sort());
  });
});

describe("`^{ }` body (§7.2.1 Amendment S489-b: a `new` whose callee is E-META-001 there is that code only)", () => {
  // s489-parse-i (g-boot-new-meta-free-callee-s489): the parser keeps the callee in the tree inside a `^{ }`
  // body, and the meta checker judges it as the name read it is (slice-m4/parse-i-s489.test.js has the rest).
  test("`^{ const d = new Date(); }` — E-META-001 at `Date`, not also E-NEW", () => {
    const src = P("<n:int=1/>\n^{\n    const d = new Date();\n    emit(\"<p>x</p>\");\n}\n<p>y</p>");
    expect(shown(src)).toEqual(["E-META-001@Date"]);
  });
  test("`new Promise` there stays E-META-001 (unchanged)", () => {
    const src = P("<n:int=1/>\n^{\n    const d = new Promise((r) => r(1));\n    emit(\"<p>x</p>\");\n}\n<p>y</p>");
    expect(shown(src)).toEqual(["E-META-001@Promise"]);
  });
});

// ---- (2) `Promise` in a type position ----
const T = (decls, fnSig, body = "return 1;") => P(`\${\n    type E:enum = { Bad }\n${decls}\n    function one${fnSig} {\n        ${body}\n    }\n}\n<p>x</p>`);

describe("`Promise` in a type position — E-PROMISE-NOT-IN-SCRML once, at `Promise`, naming `waiting T`", () => {
  const cases = [
    ["a return type `-> Promise<int>`", T("", "(n: int) -> Promise<int>")],
    ["a bare return type `-> Promise`", T("", "(n: int) -> Promise")],
    ["a parameter `p: Promise<int>`", T("", "(p: Promise<int>) -> int")],
    ["a parameter then another", T("", "(p: Promise<int>, q: int) -> int", "return q;")],
    ["a `const` annotation", T("", "(n: int) -> int", "const p: Promise<int> = n;\n        return n;")],
    ["a `let` annotation", T("", "(n: int) -> int", "let p: Promise<string> = \"a\";\n        return n;")],
    ["a struct field", T("    type S:struct = { p: Promise<int>, a: int }", "(n: int) -> int")],
    ["a bare struct field", T("    type S:struct = { p: Promise, a: int }", "(n: int) -> int")],
    ["a variant field", T("    type V:enum = { A(p: Promise<int>), B }", "(n: int) -> int")],
    ["a type alias's right side", T("    type Q = Promise<int>;", "(n: int) -> int")],
    ["a bare type alias's right side", T("    type Q = Promise;", "(n: int) -> int")],
    ["a lambda parameter", T("", "(n: int) -> int", "const h = (p: Promise<int>) => 1;\n        return n;")],
    ["a function type's result", T("", "(cb: (n: int) => Promise<int>) -> int")],
    ["an element type `Promise<int[]>`", T("", "(n: int) -> Promise<int[]>")],
    ["a tape of it `Promise<int>[]`", T("", "(n: int) -> Promise<int>[]", "return [];")],
    ["a union member `Promise<int> | not`", T("", "(n: int) -> Promise<int> | not", "return not;")],
    ["a union inside `Promise<int | not>`", T("", "(n: int) -> Promise<int | not>")],
    ["two type arguments `Promise<int, string>`", T("", "(n: int) -> Promise<int, string>")],
    ["a spaced `Promise <int>`", T("", "(n: int) -> Promise <int>")],
    ["a `server` function's return type", P("${\n    server function one(n: int) -> Promise<int> {\n        return n;\n    }\n}\n<p>x</p>")],
    ["a bare program-cell type `<p2:Promise/>`", P("<p2:Promise/>\n<p>x</p>")],
    ["a `<host>` binding's result `-> Promise<int>` (rule 17 declares `-> waiting T`)", P("<host>\n    later() -> Promise<int> = window.fetchSomething()\n</host>\n<p>x</p>")],
  ];
  for (const [what, src] of cases) {
    test(what, () => {
      const es = errs(src);
      expect(es.map((d) => d.code + "@" + src.slice(d.span.start, d.span.end))).toEqual([PROM + "@Promise"]);
      expect(es[0].message).toContain("`waiting T`");
      expect(es[0].message).toContain("as a type");
    });
  }
  test("a type alias is reported once, at its declaration, not at each use", () => {
    expect(shown(T("    type Q = Promise<int>;\n    function two(p: Q) -> int { return 2; }", "(p: Q) -> int"))).toEqual([PROM + "@Promise"]);
  });
  test("a nested `Promise<Promise<int>>`: the inner `Promise` is a type argument — refused in its own right", () => {
    expect(shown(T("", "(n: int) -> Promise<Promise<int>>"))).toEqual([PROM + "@Promise", PROM + "@Promise"]);
  });
  test("never also an unknown-type error, a `<` cascade, or a scope error on the argument", () => {
    const codes = errs(T("", "(n: int) -> Promise<Nope>")).map((d) => d.code);
    expect(codes).toEqual([PROM]);
  });
  test("a `<` on the NEXT line is no type argument (`type Q = Promise⏎<p>x</p>`: the bare `Promise`, then markup)", () => {
    expect(errs(P("    type Q = Promise\n    <p>x</p>")).map((d) => d.code)).toEqual(["E-STMT-MISSING-SEMICOLON", PROM]);
  });
  test("an unclosed type argument: the refusal, then the missing `>`", () => {
    expect(errs(T("", "(n: int) -> Promise<int")).map((d) => d.code)).toEqual([PROM, "E-PARSE-EXPECTED"]);
  });
});

describe("`Promise` that is not the host's type", () => {
  // s490 — the ⚑ OPEN question is decided (§4.15 S490 bullet, ruling:user-voice-scrml.md-S490-promise-name-reserved):
  // a user `type Promise` is E-NAME-COLLIDES-RESERVED, and "a type position that names the refused type (`x: Promise`)
  // is still `E-PROMISE-NOT-IN-SCRML` (Amendment S489-b), a separate construct". Was: "keeps resolving", clean.
  test("a user-declared `type Promise` is refused, and `p: Promise` is still the host's type (S490)", () => {
    const src = P("    type Promise:struct = { a: int }\n    function one(p: Promise) -> int {\n        return 1;\n    }\n    <p>x</p>");
    expect(errs(src).map((d) => d.code).sort()).toEqual(["E-NAME-COLLIDES-RESERVED", PROM]);
  });
  test("…and `Promise<int>` is the host's generic `Promise` either way", () => {
    const src = P("    type Promise:struct = { a: int }\n    function one(p: Promise<int>) -> int {\n        return 1;\n    }\n    <p>x</p>");
    expect(errs(src).map((d) => d.code).sort()).toEqual(["E-NAME-COLLIDES-RESERVED", PROM]);
  });
  test("a value named like it, and a `<` comparison between names, are no type", () => {
    expect(errs(P("${\n    function one(Promise2: int, int2: int) -> bool {\n        return Promise2 < int2;\n    }\n}\n<p>x</p>")).map((d) => d.code)).toEqual([]);
  });
  test("another unknown type name is still E-TYPE-UNKNOWN", () => {
    expect(errs(T("", "(n: int) -> Promises")).map((d) => d.code)).toEqual(["E-TYPE-UNKNOWN"]);
  });
});
