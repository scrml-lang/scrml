// parse-expr-refusals-s489.test.js — lane s489-parse-f: expression forms §7.2 admits that the bootstrap's
// expression parser did not READ (found by the #2362 conformance FAILs). Each is now read as written and
// refused ONCE, by name, at the construct (E-BOOTSTRAP-UNSUPPORTED, INTERIM), instead of a parse cascade.
//
// Governing text. §7.2: "All JavaScript that is valid in a Bun execution context is valid inside `${ }`,
// except the constructs §7.2.1 excludes" — §7.2.1's table has no row for unary `+`, `delete`, `void`,
// `new`, a regex literal or a spread argument. §14.8.9 reads `+u.pin` as live arithmetic ("of unary `+`
// / `-` / `~`"). §7.2.2 rule 5 lists "a regex literal" among the tokens that start an expression;
// Appendix D leaves `RegExp` (and the other constructors) "⚑ OPEN (not yet decided in or out)". §7.5:
// "A rest parameter is annotated like any other (`...xs: int[]`)" — not built (g-boot-call-spread-s477).
//
// 1. unary `+` (conformance protect/arithmetic-e006): at `-`'s level. Red on base: E-PARSE-EXPR at `+`
//    and, in a cell value, E-PARSE-EXPECTED + E-PARSE-TRAILING after it.
// 2. `delete` / `void` (protect/descriptor-symbol-e006, protect/marker-removal-alias-e006): unary word
//    operators. Red on base: E-SCOPE-001 "`delete` is not declared" + E-STMT-MISSING-SEMICOLON.
//    `new`: a construction (callee member chain, optional arguments); red on base only where the
//    refusals table's re-label did not land (`new` was an undeclared name, its cascade re-labelled
//    file-wide); now refused at `new` by the parser.
// 3. a regex literal (g-boot-regex-literal-parse-reject-s489): red on base E-PARSE-EXPR "found `/a/`".
// 4. a call-argument spread `f(...xs)` (g-boot-call-spread-s477): red on base E-PARSE-EXPR at each `.`,
//    E-PARSE-EXPECTED, E-TYPE-VARIANT `.xs`, E-SCOPE-001 on the callee.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const UNS = "E-BOOTSTRAP-UNSUPPORTED";
// s489-parse-g: §7.2.1 Amendment S489 codes the parser now reports for `void` / `delete`
const VOID = "E-VOID-NOT-IN-SCRML";
const DEL = "E-DELETE-NOT-IN-SCRML";
// s489-parse-h: and `new` its §7.2.1 Amendment S489-b code (ruling:user-voice-scrml.md-S489-new-out)
const NEW = "E-NEW-NOT-IN-SCRML";
const codeOf = (tok) => (tok === "void" ? VOID : tok === "delete" ? DEL : tok === "new" ? NEW : UNS);
const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const shown = (src) => errs(src).map((d) => d.code + "@" + src.slice(d.span.start, d.span.end));

// a function body (its parameters declared), a markup interpolation, a value `match` arm, a cell value
const fnBody = (stmts) => `<program>\n\${\nfunction g(a: int) -> int { return a; }\nfunction f(n: int, xs: int[], s: string) -> int {\n  ${stmts}\n  return 1;\n}\n}\n<p>x</p>\n</program>\n`;
const POS = {
  init: (e) => fnBody(`const v = ${e};`),
  stmt: (e) => fnBody(`${e};`),
  arg: (e) => fnBody(`const v = g(${e});`),
  arm: (e) => fnBody(`const v = match n { 1 :> ${e}, _ :> 0 };`),
  cell: (e) => `<program>\n<k:int=1/>\n<v:int=(${e})/>\n<p>x</p>\n</program>\n`,
  interp: (e) => `<program>\n<k:int=1/>\n<p>\${${e}}</p>\n</program>\n`,
};

// [expression (fn positions use `n` / `xs`; the cell / interp positions `@k`), the refused token's text, a message fragment]
const CASES = [
  ["+n", "+@k", "+", "unary `+` is not in the bootstrap yet"],
  ["+n * 2", "+@k * 2", "+", "unary `+` is not in the bootstrap yet"],
  ["delete xs[0]", "delete @k", "delete", "the unary `delete` operator is not scrml (§7.2.1)"],
  ["void 0", "void @k", "void", "the unary `void` operator is not scrml (§7.2.1)"],
  ["new Date()", "new Date()", "new", "`new` is not scrml (§7.2.1)"],
  ["new Intl.NumberFormat(\"en\").format(n)", "new Map", "new", "`new` is not scrml (§7.2.1)"],
  ["/a+b/gi", "/a/", null, "a regular-expression literal"],
  ["/a/.test(s)", "/a/.test(\"s\")", null, "a regular-expression literal"],
  ["g(...xs)", "g(...@k)", "...", "a spread argument `...` is not in the bootstrap yet"],
  ["g(1, ...xs, ...xs)", "g(1, ...@k)", "...", "a spread argument `...` is not in the bootstrap yet"],
];

describe("each construct is read and refused ONCE, at the construct, by name (§7.2)", () => {
  for (const [fe, me, tokText, frag] of CASES) {
    for (const [pn, mk] of Object.entries(POS)) {
      const e = pn === "cell" || pn === "interp" ? me : fe;
      test(`${pn}: \`${e}\``, () => {
        const src = mk(e);
        const es = errs(src);
        // s489-parse-g: `delete` / `void` carry their §7.2.1 Amendment S489 codes (PERMANENT, not INTERIM)
        expect(es.map((d) => d.code)).toEqual([codeOf(tokText)]);
        expect(es[0].message).toContain(frag);
        if (codeOf(tokText) === UNS) expect(es[0].message).toContain("INTERIM");
        const at = src.slice(es[0].span.start, es[0].span.end);
        if (tokText === null) expect(at).toMatch(/^\/.+\/[a-z]*$/);
        else expect(at).toBe(tokText);
      });
    }
  }
});

describe("the program around the construct parses as written (precedence and extent)", () => {
  // a name the refused operand does not hold is still judged: `zz` is undeclared, so E-SCOPE-001
  // lands on it exactly when the operator stops before it
  const outside = [
    ["+n * zz", "+", "unary `+` binds tighter than `*` (ECMAScript UnaryExpression)"],
    ["1 + +n + zz", "+", "a unary `+` after a binary `+`"],
    ["void 0 + zz", "void", "`void` binds one UnaryExpression"],
    ["delete xs[0] || zz", "delete", "`delete` binds one UnaryExpression"],
    ["new Date().getTime() + zz", "new", "a member call on the construction belongs to it; `+` ends it"],
    ["/a/.test(s) && zz", "/a/", "a member call on the literal belongs to it; `&&` ends it"],
    ["g(...xs) + zz", "...", "the call with a spread ends at its `)`"],
  ];
  for (const [e, at, why] of outside) {
    test(`\`${e}\` — ${why}`, () => {
      const src = fnBody(`const v = ${e};`);
      expect(shown(src).sort()).toEqual([codeOf(at) + "@" + at, "E-SCOPE-001@zz"].sort());
    });
  }
  // inside the refused operand nothing is judged (a Recovered placeholder): one report, not two
  const inside = [
    "+zz", "delete zz.a", "void zz", "new Zz(zz)", "new Date(zz).getTime(zz)", "/a/.test(zz)", "g(...zz)", "zz(...xs)",
  ];
  for (const e of inside) {
    test(`\`${e}\` — the operand is not judged`, () => {
      expect(errs(fnBody(`const v = ${e};`)).map((d) => d.code)).toEqual([codeOf(e.split(" ")[0])]);
    });
  }
  test("`+ +n`, `void void 0`: each operator is its own report", () => {
    expect(shown(fnBody("const v = + +n;"))).toEqual([UNS + "@+", UNS + "@+"]);
    expect(shown(fnBody("const v = void void 0;"))).toEqual([VOID + "@void", VOID + "@void"]);
  });
  test("two spreads in one call: one report, at the first `...`", () => {
    const src = fnBody("const v = g(...xs, ...xs);");
    const es = errs(src);
    expect(es.length).toBe(1);
    expect(es[0].span.start).toBe(src.indexOf("..."));
  });
  test("`new new X()()` and a statement after it: one report", () => {
    expect(shown(fnBody("const v = new new X()();\n  const w = 1;"))).toEqual([NEW + "@new"]);
  });
  test("the conformance shapes: `b: +u.pin` beside other arithmetic, `delete c[k];` in a loop body", () => {
    expect(shown(fnBody("const o = [n * 1, +n, n - 0];"))).toEqual([UNS + "@+"]);
    expect(shown(fnBody("for (const k of xs) {\n    delete xs[k];\n  }"))).toEqual([DEL + "@delete"]);
  });
});

describe("where a `/…/` token is NOT read as a regex literal (the generic E-PARSE-EXPR stays)", () => {
  test("after the reader lost its place: `g(1 +; /a/)` — the literal in the still-open bracket is cascade", () => {
    const es = errs(fnBody("g(1 +; /a/);"));
    expect(es.length).toBeGreaterThan(0);
    expect(es.filter((d) => d.message.includes("regular-expression literal"))).toEqual([]);
  });
  test("touching a `<`: a body-top prose line `not (really` then `<p>hi</p>` stays prose (parser-lows-s482 (2))", () => {
    const src = `<program>\n    <main><p>x</p></main>\n    not (really\n    <p>hi</p>\n</program>\n`;
    const cs = errs(src).map((d) => d.code);
    expect(cs).toContain("E-UNQUOTED-DISPLAY-TEXT");
    expect(cs).not.toContain("E-TYPE-045");
    expect(errs(src).filter((d) => d.message.includes("regular-expression literal"))).toEqual([]);
  });
});

describe("unchanged neighbours", () => {
  const clean = (src) => expect(shown(src)).toEqual([]);
  test("a binary `+`, unary `-`, division (never a regex after an operand), an array spread compile", () => {
    clean(fnBody("const a = n + 1;\n  const b = -n;\n  const c = [...xs, 1];\n  const d = g(n) + g(-n);"));
    clean(`<program>\n\${\nfunction h(x: number) -> number { return x / 2 / 4; }\n}\n<p>\${h(16)}</p>\n</program>\n`);
  });
  test("`.delete(k)` / `.new` as member names are not the operators", () => {
    const es = shown(fnBody("const v = xs.delete(1);"));
    expect(es.join(" ")).not.toContain("operator is not in the bootstrap");
  });
  test("a `void` / `delete` / `new` with no operand after it is not the operator (`props={ onGo?: () => void }`)", () => {
    for (const s of ["const f = () => void;", "const o = [void, delete, new];", "g(void);"]) {
      const es = errs(fnBody(s));
      expect(es.length).toBeGreaterThan(0);
      expect(es.filter((d) => /operator is not in the bootstrap|`new X\(…\)` \(App\. D\) is not in the bootstrap yet —/.test(d.message) || d.code === NEW)).toEqual([]);
    }
    const comp = `<program>\nconst Opt = <div class="opt" props={ onGo?: () => void }>\n  <button onclick=\${onGo}>go</button>\n</div>\n<Opt/>\n</program>\n`;
    expect(errs(comp).filter((d) => d.message.includes("operator is not in the bootstrap"))).toEqual([]);
  });
  test("`typeof` keeps its own refusal; prefix `++` is unchanged (E-PARSE-EXPR)", () => {
    expect(shown(fnBody("const v = typeof n;"))).toEqual([UNS + "@typeof"]);
    expect(errs(fnBody("const v = ++n;")).map((d) => d.code)).toContain("E-PARSE-EXPR");
  });
  test("an array / object spread still parses (no spread-argument report)", () => {
    const es = errs(fnBody("const v = [...xs];")).concat(errs(fnBody("const v = { ...xs };")));
    expect(es.filter((d) => d.message.includes("spread argument"))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------
// r1 (#2366 review). Each pin below was red on 8922b5348 (the PR's first head) unless it says otherwise.
// ---------------------------------------------------------------------------------------------------
const UDT = "E-UNQUOTED-DISPLAY-TEXT";
const top = (line) => `<program>\n${line}\n<p>x</p>\n</program>\n`;

describe("r1 F1 — a construct refusal does not turn a body-top prose line into code (§4.18.7)", () => {
  // before s489-parse-f each of these failed to parse (E-PARSE-EXPR) or was a name cascade; now ONE display-text report
  const prose = [
    "+44 is the country code", "/api/users is the endpoint", "/s/ marks a typo", "+ add another item",
    "call g(...args) to spread them", "+1 for this idea", "void (see below)",
    "delete the old rows first", "new features are coming", "new X() is how you build it",
  ];
  for (const line of prose) {
    test(`prose: \`${line}\``, () => {
      expect(shown(top(line))).toEqual([UDT + "@" + line]);
    });
  }
  test("a construct ending a line of words is prose: `call g(...args)` (another statement before it on its line)", () => {
    expect(shown(top("call g(...args)"))).toEqual([UDT + "@call g(...args)"]);
  });
  test("a code line continued by a prose line is one display-text run, as before s489-parse-f", () => {
    expect(shown(top("<a:int=1/>\n@a = +@a\n+44 is the country code"))).toEqual([UDT + "@@a = +@a\n+44 is the country code"]);
  });
  // code-shaped: closed by its own `;`, or ending its line with no statement before it on the line (green on 8922b5348 — guards)
  const code = [
    ["+n;", "+"], ["g(...xs);", "..."], ["/a/.test(s);", "/a/"], ["new Map();", "new"], ["delete o.a;", "delete"],
    ["void n;", "void"], ["+n * 2", "+"], ["@x = new Map()", "new"], ["+{};", "+"], ["+(() => 1);", "+"],
  ];
  // the `not` rule's fragment (`not done⏎`): an operator and one bare word, no `;`
  for (const line of ["+n", "+ add", "new Map", "void x"]) {
    test(`fragment: \`${line}\` is display text`, () => {
      expect(shown(top(line))).toEqual([UDT + "@" + line]);
    });
  }
  // §40.8: built only from literals and operators — display text, as `-1` / `-1;` are
  for (const line of ["+1", "+44;", "+1 + 1;", "void 0", "void 0;", "/s/", "/api/;"]) {
    test(`literal-only: \`${line}\` is display text (§40.8)`, () => {
      expect(shown(top(line))).toEqual([UDT + "@" + line]);
    });
  }
  for (const [line, at] of code) {
    test(`code keeps its named refusal: \`${line}\``, () => {
      const s = shown(top(line));
      expect(s).toContain(codeOf(at) + "@" + at);
      expect(s.filter((x) => x.startsWith(UDT))).toEqual([]);
    });
  }
  test("a statement after `;` on its line is code: `${ @a = 1; @a = +@a }`", () => {
    const s = shown(top("<a:int=1/>\n${ @a = 1; @a = +@a }"));
    expect(s).toContain(UNS + "@+");
    expect(s.filter((x) => x.startsWith(UDT))).toEqual([]);
  });
});

describe("r1 F2 — hops on a spread call fold into its one refusal", () => {
  for (const e of ["g(...xs).toString()", "g(...xs)(1)", "g(...xs)[0]", "xs.concat(...xs).length"]) {
    test(`\`${e}\``, () => {
      expect(shown(fnBody(`const v = ${e};`))).toEqual([UNS + "@..."]);
    });
  }
});

describe("r1 F3 — an opener value holding a refused construct is still judged by §66.2.4", () => {
  const OPR = "E-DECL-OPENER-EXPR-UNPARENTHESIZED";
  const fnDecl = "${\nfunction g(a: int) -> int { return a; }\n}\n";
  const cases = [
    [fnDecl + "<v:int=g(...[1])/>", "...", "g(...[1])"],
    ["<n:int=1/>\n<v:int=+(@n)/>", "+", "+(@n)"],
    ["<v:int=new X()/>", "new", "new X()"],
    ["<v:bool=/a/.test(\"s\")/>", "/a/", "/a/.test(\"s\")"],
  ];
  for (const [body, at, whole] of cases) {
    test(`\`${whole}\` bare: the construct refusal AND ${OPR}`, () => {
      expect(shown(top(body))).toEqual([codeOf(at) + "@" + at, OPR + "@" + whole]);
    });
  }
  test("parenthesized, only the construct refusal; a lone regex literal is a literal (no opener report)", () => {
    expect(shown(top("<n:int=1/>\n<v:int=(+@n)/>"))).toEqual([UNS + "@+"]);
    expect(shown(top("<v:int=/a/ />"))).toEqual([UNS + "@/a/"]);
  });
});

describe("r1 F4 — `void` in a TYPE written where an expression is read is not the operator (pre-s489-parse-f reports)", () => {
  const comp = (p) => `<program>\n<Comp props={ ${p} }>\n  <p>x</p>\n</>\n<Comp/>\n</program>\n`;
  const fnTop = (s) => `<program>\n\${\nfunction f(n: int) -> int {\n  ${s}\n  return 1;\n}\n}\n<p>x</p>\n</program>\n`;
  // each expected list is exactly the reports at 31882d49c (before s489-parse-f)
  const pins = [
    ["`() => void | not`", comp("onGo?: () => void | not"), ["E-STMT-MISSING-SEMICOLON@", "E-PARSE-EXPR@:", "E-PARSE-EXPR@=>", UNS + "@props={ onGo?: () => void | not }", "E-COMPONENT-035@<Comp/>"]],
    ["`() => void⏎ onStop?: …`", comp("onGo?: () => void\n   onStop?: () => void"), ["E-STMT-MISSING-SEMICOLON@", "E-PARSE-EXPR@:", "E-PARSE-EXPR@=>", "E-PARSE-EXPR@:", "E-PARSE-EXPR@=>", UNS + "@props={ onGo?: () => void\n   onStop?: () => void }", "E-COMPONENT-035@<Comp/>"]],
    // s489-parse-h: `Promise<…>` in a type position is one E-PROMISE-NOT-IN-SCRML (§7.2.1 Amendment S489-b,
    // ruling:user-voice-scrml.md-S489-promise-type-out) — its `<void>` argument is read as a type, no cascade
    ["`-> Promise<void>`", "<program>\n${\nserver function f() -> Promise<void> { }\n}\n<p>x</p>\n</program>\n", ["E-PROMISE-NOT-IN-SCRML@Promise"]],
    ["props `Promise<void>`", comp("onGo: Promise<void>"), ["E-STMT-MISSING-SEMICOLON@", "E-PARSE-EXPR@:", "E-PARSE-EXPR@}", "E-PARSE-EXPECTED@", UNS + "@props={ onGo: Promise<void> }", "E-COMPONENT-035@<Comp/>"]],
    ["type alias `Promise<void>`", "<program>\n${\ntype P = Promise<void>\n}\n<p>x</p>\n</program>\n", ["E-PROMISE-NOT-IN-SCRML@Promise", "E-STMT-MISSING-SEMICOLON@"]],
    ["`g<void>(1)` keeps E-OPERATOR-OPERAND-TYPE", fnTop("const a = g<void>(1);"), ["E-SCOPE-001@g", "E-SCOPE-001@void", "E-OPERATOR-OPERAND-TYPE@g<void"]],
    ["`() => void & X`", comp("onGo?: () => void & X"), ["E-STMT-MISSING-SEMICOLON@", "E-PARSE-EXPR@:", "E-PARSE-EXPR@=>", "E-PARSE-EXPR@&", UNS + "@props={ onGo?: () => void & X }", "E-COMPONENT-035@<Comp/>"]],
    ["`void ? 1 : 2`", fnTop("const a = void ? 1 : 2;"), ["E-SCOPE-001@void"]],
    ["`void.length` (a member of the word)", fnTop("const a = void.length;"), ["E-STMT-MISSING-SEMICOLON@", "E-SCOPE-001@void", "E-TYPE-VARIANT@.length"]],
    ["`void[]` (an index touching the word)", fnTop("const a = void[];"), ["E-PARSE-EXPR@]", "E-PARSE-EXPECTED@;", "E-SCOPE-001@void", UNS + "@void[]"]],
  ];
  for (const [what, src, want] of pins) {
    test(what, () => { expect(shown(src)).toEqual(want); });
  }
});

describe("r1 F6 / reviewer mutants R2–R4 — single refusals and kept neighbours", () => {
  test("`new.target` is refused by its own name, once; its hops fold", () => {
    for (const e of ["new.target", "new.target.name"]) {
      const es = errs(fnBody(`const v = ${e};`));
      expect(es.map((d) => d.code)).toEqual([UNS]);
      expect(es[0].message).toContain("`new.target` is not in the bootstrap");
    }
  });
  test("`new X`a`` — the tagged template is the callee's: one refusal", () => {
    expect(shown(fnBody("const v = new X`a`;"))).toEqual([NEW + "@new"]);
  });
  test("R2: `?.[…]` on a refused value folds (`/a/?.[0]`, `new X()?.[0]`)", () => {
    expect(shown(fnBody("const v = /a/?.[0];"))).toEqual([UNS + "@/a/"]);
    expect(shown(fnBody("const v = new X()?.[0];"))).toEqual([NEW + "@new"]);
  });
  test("R3: a spaced `n < /a/` is a regex (its refusal, no E-PARSE-EXPR); a touching `n </a/` is not", () => {
    expect(shown(fnBody("const v = n < /a/;"))).toEqual([UNS + "@/a/"]);
    expect(shown(fnBody("const v = n </a/;"))).toEqual(["E-PARSE-EXPR@/a/"]);
  });
  test("R4: `new Map⏎(1)` — the `(` on the next line is not its argument list (E-STMT-SPLIT-CONTINUATION kept)", () => {
    expect(shown(fnBody("const v = new Map\n(1);"))).toEqual([NEW + "@new", "E-STMT-SPLIT-CONTINUATION@"]);
  });
});
