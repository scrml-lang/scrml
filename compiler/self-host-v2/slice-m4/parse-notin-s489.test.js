// parse-notin-s489.test.js — lane s489-parse-g: the bootstrap parser reports the §7.2.1 Amendment S489
// codes for the S440 JS-WAT ruling #4 constructs it can recognise in PARSE (g-boot-notin-codes-s489).
//
// Governing text. SPEC §7.2.1 Amendment S489: "Each construct below SHALL be a compile error anywhere in
// scrml logic … reported **once, at the construct**, under its own code. Where the construct also makes
// its statement unreadable as JavaScript would read it, the rest of the statement is still read (the
// operand of `void` / `delete`, the body of `with`, the members of the object literal), so a separate
// error elsewhere in the statement is still reported, and the construct's refusal is not followed by a
// parse cascade. Code inside `_{ }` foreign code is opaque … **The word is not at fault** … a member name
// (`m.delete`, `xs.with(…)`, `x.this`), an object-literal or destructuring key, a struct field, an enum
// variant, a string, a comment, markup text, CSS (`var(--x)`) and an HTML element (`<var>`) do not fire."
// Table rows used here: `var` (E-VAR-NOT-IN-SCRML, "the `var` keyword"); unary `void` / `delete`
// (E-VOID- / E-DELETE-NOT-IN-SCRML, at the word; "`void` as a TYPE … not the operator"); `with`
// (E-WITH-NOT-IN-SCRML, at `with`); `new Function(…)` (E-LOGIC-EXECUTABLE-SINK, §5.2 rule 3); the host
// `Promise` as a value incl. `new Promise(…)` (E-PROMISE-NOT-IN-SCRML, "the name `Promise`"; "`new
// Promise(…)` is one report … not also a refusal of the `new`"); an object-literal getter / setter /
// method shorthand (E-OBJECT-METHOD-NOT-IN-SCRML, "the member's `get` / `set` keyword, or its name for a
// method shorthand (`*` for a generator)"; "not also under E-VALUE-FUNCTION-STORED"). `^{ }`: "`Promise`
// and `arguments` there are E-META-001 … these codes are not also reported".
// NOT here (name resolution, analyze.scrml — another lane): `this`, `arguments`, `Promise` as a bare
// value (`Promise.resolve(1)`): they keep their pre-S489 codes (see the last block).
//
// Red on base (origin/main 297ac2570) unless a test says otherwise: there `var` / `with` were undeclared
// names (E-SCOPE-001 + E-STMT-MISSING-SEMICOLON, a cascade in a `for` head), `void` / `delete` /
// `new Promise` / `new Function` E-BOOTSTRAP-UNSUPPORTED, and an object-literal method a parse cascade.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const shown = (src) => errs(src).map((d) => d.code + "@" + src.slice(d.span.start, d.span.end));
const VAR = "E-VAR-NOT-IN-SCRML", VOID = "E-VOID-NOT-IN-SCRML", DEL = "E-DELETE-NOT-IN-SCRML", WITH = "E-WITH-NOT-IN-SCRML";
const OBJ = "E-OBJECT-METHOD-NOT-IN-SCRML", PROM = "E-PROMISE-NOT-IN-SCRML", SINK = "E-LOGIC-EXECUTABLE-SINK";
const UNS = "E-BOOTSTRAP-UNSUPPORTED", UDT = "E-UNQUOTED-DISPLAY-TEXT";
const NEW = "E-NEW-NOT-IN-SCRML"; // s489-parse-h (§7.2.1 Amendment S489-b)

const P = (body) => `<program>\n${body}\n</program>\n`;
// a function body (its parameters declared): `n: int`, `xs: int[]`
const fnBody = (stmts) => P(`\${\nfunction g(a: int) -> int { return a; }\nfunction f(n: int, xs: int[], s: string) -> int {\n  ${stmts}\n  return 1;\n}\n}\n<p>x</p>`);
const STMT = {
  fn: fnBody,
  server: (s) => P(`\${\nserver function sv(n: int, xs: int[]) -> int {\n  ${s}\n  return 1;\n}\n}\n<p>x</p>`),
  handler: (s) => P(`<n:int=1/>\n<button onclick={ ${s} }>b</button>`),
  logictop: (s) => P(`\${\n${s}\n}\n<p>x</p>`),
  bodytop: (s) => P(`<n:int=1/>\n${s}\n<p>x</p>`),
};
// expression positions (each a statement where the construct is the value)
const EXPR = {
  init: (e) => fnBody(`const v = ${e};`),
  arg: (e) => fnBody(`const v = g(${e});`),
  arm: (e) => fnBody(`const v = match n { 1 :> ${e}, _ :> 0 };`),
  server: (e) => P(`\${\nserver function sv(n: int) -> int {\n  const v = ${e};\n  return 1;\n}\n}\n<p>x</p>`),
  cellp: (e) => P(`<n:int=1/>\n<v:int=(${e})/>\n<p>x</p>`),
  interp: (e) => P(`<n:int=1/>\n<p>\${${e}}</p>`),
  tplslot: (e) => fnBody("const t = `a${" + e + "}b`;"),
  assign: (e) => P(`<n:int=1/>\n@n = ${e}\n<p>x</p>`),
};

describe("`var` — E-VAR-NOT-IN-SCRML once, at `var`; the declaration read as `let`'s (no cascade)", () => {
  const forms = [
    "var x = 1;", "var x: int = 1;", "for (var i = 0; i < 3; i = i + 1) { g(i); }", "for (var x of xs) { g(x); }",
    "var { a } = xs;", "var x = 1;\n  var y = x;",
    // a missing `;` after it is still reported, as after `let` (E-VAR does not trip the cascade guard)
    "var x = 1\n  const y = 2;",
  ];
  for (const [pn, mk] of Object.entries(STMT)) {
    for (const s of forms) {
      test(`${pn}: \`${s}\``, () => {
        const src = mk(s);
        const vs = errs(src).filter((d) => d.code === VAR);
        expect(vs.length).toBe(s.split("var ").length - 1);
        expect(src.slice(vs[0].span.start, vs[0].span.end)).toBe("var");
        expect(vs[0].message).toContain("write `let` (or `const`)");
        // exactly the reports of the `let` twin, plus the one refusal (no E-SCOPE-001 / E-STMT-MISSING-SEMICOLON)
        const rest = errs(src).filter((d) => d.code !== VAR).map((d) => d.code + "@" + d.span.start);
        const twin = errs(mk(s.split("var ").join("let "))).map((d) => d.code + "@" + d.span.start);
        expect(rest.sort()).toEqual(twin.sort());
      });
    }
  }
  test("the declared name is bound: a later use is no E-SCOPE-001", () => {
    expect(shown(fnBody("var x = 1;\n  const y = x + 1;"))).toEqual([VAR + "@var"]);
    // a body-top `var` is the body-top `let` item: markup reads its name
    expect(shown(P("<n:int=1/>\nvar x = 1;\n<p>${x}</p>"))).toEqual([VAR + "@var"]);
    expect(shown(P("<n:int=1/>\nvar x = 1;\nconst y = x + 1;\n<p>${y}</p>"))).toEqual([VAR + "@var"]);
  });
  test("`export var` and a file-scope `var` are the file-scope `let` item", () => {
    expect(shown(P("${\nexport var x = 1;\nfunction f() -> int { return x; }\n}\n<p>${f()}</p>"))).toEqual([VAR + "@var"]);
    expect(shown(P("${\nvar x = 1;\nfunction f() -> int { return x; }\n}\n<p>${f()}</p>"))).toEqual([VAR + "@var"]);
    expect(shown(P("export var x = 1;\n<p>${x}</p>"))).toEqual(shown(P("export let x = 1;\n<p>${x}</p>")).concat([VAR + "@var"]));
  });
  test("`for (var k in xs)`: the `var` AND the `for … in` (E-CTRL-011) — two constructs", () => {
    expect(shown(fnBody("for (var k in xs) { g(1); }"))).toEqual([VAR + "@var", "E-CTRL-011@for"]);
  });
  test("the conformance shape (notin-var): one report, no E-SCOPE-001 / E-ASSIGN-POSITION / E-PARSE-EXPECTED", () => {
    const src = P("    function total() -> int {\n        let s = 0;\n        for (var i = 0; i < 3; i = i + 1) {\n            s = s + i;\n        }\n        return s;\n    }\n    <p>${total()}</p>");
    expect(shown(src)).toEqual([VAR + "@var"]);
  });
  test("a `var` that declares nothing keeps its pre-S489 reports (`var;`, `var = 1`)", () => {
    expect(errs(fnBody("var;")).map((d) => d.code)).not.toContain(VAR);
    expect(errs(fnBody("var = 1;")).map((d) => d.code)).not.toContain(VAR);
  });
});

describe("`with (…)` — E-WITH-NOT-IN-SCRML once, at `with`; its object and body read", () => {
  for (const [pn, mk] of Object.entries(STMT)) {
    for (const s of ["with (xs) { g(1); }", "with (xs) g(1);", "with(1);"]) {
      test(`${pn}: \`${s}\``, () => {
        const es = errs(mk(s));
        expect(es.filter((d) => d.code === WITH).length).toBe(1);
        expect(es.map((d) => d.code).filter((c) => c.startsWith("E-SCOPE-") || c === "E-STMT-MISSING-SEMICOLON")).toEqual([]);
      });
    }
  }
  test("a syntax error in the body is still reported; a name in it is not resolved (no E-SCOPE-001 cascade)", () => {
    expect(shown(fnBody("with (xs) { g(1 +); }")).slice(0, 2)).toEqual([WITH + "@with", "E-PARSE-EXPR@)"]);
    expect(shown(fnBody("with (xs) { g(zz); }"))).toEqual([WITH + "@with"]);
  });
  test("the conformance shape (notin-with)", () => {
    const src = P("    type Box:struct = { a: int }\n    function bump() -> int {\n        const b: Box = { a: 1 };\n        let n = 0;\n        with (b) {\n            n = n + 1;\n        }\n        return n;\n    }\n    <p>${bump()}</p>");
    expect(shown(src)).toEqual([WITH + "@with"]);
  });
});

describe("`void` / `delete` — their codes in every expression position (the word, one report)", () => {
  const cases = [["void 0", VOID, "void"], ["void g(1)", VOID, "void"], ["delete xs[0]", DEL, "delete"], ["delete @n", DEL, "delete"]];
  for (const [e, code, at] of cases) {
    for (const [pn, mk] of Object.entries(EXPR)) {
      if (pn === "assign" || pn === "cellp" || pn === "interp") { if (e.includes("xs")) continue; }
      test(`${pn}: \`${e}\``, () => {
        const es = errs(mk(e)).filter((d) => d.code === code);
        expect(es.length).toBe(1);
        expect(mk(e).slice(es[0].span.start, es[0].span.end)).toBe(at);
        expect(errs(mk(e)).map((d) => d.code)).not.toContain(UNS);
      });
    }
  }
  test("the messages name the scrml form", () => {
    expect(errs(fnBody("void g(1);"))[0].message).toContain("write the call as a statement (`f();`)");
    expect(errs(fnBody("delete xs[0];"))[0].message).toContain("`.remove(k)` (§59)");
  });
});

describe("#2366 r1 LOW-1 — an object-literal operand (`{`) is admitted: one named refusal, not a cascade", () => {
  for (const [e, code, at] of [["void {a: 1}", VOID, "void"], ["void {}", VOID, "void"], ["delete {}", DEL, "delete"], ["delete {k: 1}", DEL, "delete"], ["new {}", NEW, "new"]]) {
    test(`\`${e}\` as a statement and as a value`, () => {
      expect(shown(fnBody(`${e};`))).toEqual([code + "@" + at]);
      const v = shown(fnBody(`const v = ${e};`));
      expect(v[0]).toBe(code + "@" + at);
      expect(v.filter((x) => x.startsWith("E-PARSE-") || x.startsWith("E-SCOPE-") || x.startsWith("E-STMT-"))).toEqual([]);
    });
  }
  test("a `{` on the NEXT line is not the operand (`void⏎{}`): the word stays a name, as at base", () => {
    expect(shown(fnBody("const v = void\n{};"))).toEqual(["E-STMT-MISSING-SEMICOLON@", "E-SCOPE-001@void"]);
  });
  test("type positions unchanged: a `{` after a function type's `void` result is not its operand", () => {
    const comp = (p) => P(`<Comp props={ ${p} }>\n  <p>x</p>\n</>\n<Comp/>`);
    // exactly the base (297ac2570) reports — but for the props block:
    // s490-parse-hygiene: the `props={ … }` block (§15.10) is refused ONCE by the parser over the whole
    // attribute and its record is not read (refusedPropsBlock) — its inner E-STMT / E-PARSE cascade is gone
    expect(shown(comp("onGo?: () => void {}"))).toEqual([UNS + "@props={ onGo?: () => void {} }", "E-COMPONENT-035@<Comp/>"]);
    expect(shown(P("${\nfunction f() -> void { }\n}\n<p>x</p>"))).toEqual([]);
  });
});

describe("`new Promise(…)` / `new Function(…)` — one report, at the name, not also the `new` refusal", () => {
  for (const [pn, mk] of Object.entries(EXPR)) {
    test(`${pn}: \`new Promise((r) => r(1))\`, \`new Function("x")\``, () => {
      const p = mk("new Promise((r) => r(1))");
      const ps = errs(p).filter((d) => d.code === PROM || d.code === UNS);
      expect(ps.length).toBe(1);
      expect(ps[0].code).toBe(PROM);
      expect(p.slice(ps[0].span.start, ps[0].span.end)).toBe("Promise");
      const f = mk("new Function(\"return 1\")");
      const fs = errs(f).filter((d) => d.code === SINK || d.code === UNS);
      expect(fs.length).toBe(1);
      expect(fs[0].code).toBe(SINK);
      expect(f.slice(fs[0].span.start, fs[0].span.end)).toBe("Function");
    });
  }
  test("`new Promise` with no arguments, and on a member (`new Promise.x()`): the global as a value", () => {
    expect(shown(fnBody("const v = new Promise;"))).toEqual([PROM + "@Promise"]);
    expect(shown(fnBody("const v = new Promise.x();"))).toEqual([PROM + "@Promise"]);
  });
  // s489-parse-h: no longer INTERIM — `new` is not scrml (§7.2.1 Amendment S489-b)
  test("any other construction is E-NEW-NOT-IN-SCRML, at `new`", () => {
    expect(shown(fnBody("const v = new Map();"))).toEqual([NEW + "@new"]);
  });
  test("in a `^{}` body: `Promise` / `Function` are E-META-001 (the §22.12 allow-list), not these codes", () => {
    const meta = (e) => P(`^{\n  const v = ${e};\n  emit("<p>x</p>");\n}\n<p>x</p>`);
    expect(shown(meta("new Promise((r) => r(1))"))).toEqual(["E-META-001@Promise"]);
    expect(shown(meta("new Function(\"1\")"))).toEqual(["E-META-001@Function"]);
  });
});

describe("object-literal getter / setter / method shorthand — E-OBJECT-METHOD-NOT-IN-SCRML once per member", () => {
  const members = [
    ["get a() { return 1; }", "get"], ["set a(v) { }", "set"], ["m() { return 1; }", "m"], ["*g() { }", "*"],
    ["[k]() { }", "["], ["\"m\"() { }", "\"m\""], ["delete() { }", "delete"], ["get() { }", "get"],
  ];
  for (const [m, at] of members) {
    for (const pn of ["init", "arg", "server", "cellp", "interp", "assign"]) {
      test(`${pn}: \`{ ${m} }\``, () => {
        const src = EXPR[pn](`{ w: 2, ${m} }`);
        const es = errs(src);
        const om = es.filter((d) => d.code === OBJ);
        expect(om.length).toBe(1);
        expect(src.slice(om[0].span.start, om[0].span.end)).toBe(at);
        expect(es.map((d) => d.code).filter((c) => c.startsWith("E-PARSE-") || c === "E-SCOPE-001" || c === "E-VALUE-FUNCTION-STORED")).toEqual([]);
      });
    }
  }
  test("the conformance shape (notin-object-method): one report, at `get`", () => {
    const src = P("    type Rect:struct = { w: int, h: int, area: int }\n    function make() -> int {\n        const r: Rect = { w: 2, h: 3, get area() { return 6; } };\n        return r.w;\n    }\n    <p>${make()}</p>");
    expect(shown(src)).toEqual([OBJ + "@get"]);
  });
  test("a getter and a setter of one name: two constructs, two reports — no duplicate-key cascade", () => {
    const src = fnBody("const r: Rect = { get a() { return 1; }, set a(v) { } };").replace("${\n", "${\ntype Rect:struct = { a: int }\n");
    expect(shown(src)).toEqual([OBJ + "@get", OBJ + "@set"]);
  });
  test("the member's body is read: its syntax error is reported", () => {
    expect(shown(fnBody("const v = g({ get a() { return 1 +; } });"))).toContain("E-PARSE-EXPR@;");
  });
  test("`async m() { … }` — two constructs: E-ASYNC-NOT-IN-SCRML and the method", () => {
    const typed = (lit) => P(`\${\ntype R:struct = { m: int }\nfunction f() -> int {\n  const r: R = ${lit};\n  return 1;\n}\n}\n<p>x</p>`);
    expect(shown(typed("{ async m() { } }"))).toEqual(["E-ASYNC-NOT-IN-SCRML@async", OBJ + "@m"]);
    expect(shown(typed("{\n    async m() { }\n  }"))).toEqual(["E-ASYNC-NOT-IN-SCRML@async", OBJ + "@m"]);
    // r1 (#2375 review LOW-1): where an unrelated cascade code lands on the same line, refusals.scrml's
    // `async` row re-labels that line — but leaves the parser's E-OBJECT-METHOD-NOT-IN-SCRML standing
    // (parseNamedNotIn): both constructs keep one report each (red on d4db5815d: E-ASYNC only)
    expect(shown(fnBody("const v = g({ async m() { } });"))).toEqual([OBJ + "@m", "E-ASYNC-NOT-IN-SCRML@async"]);
  });
  test("not fired: a key named get / set, a shorthand `{ get }`, a function-valued field, a call in an arm", () => {
    for (const e of ["{ get: 1 }", "{ set: 1, get: 2 }", "{ get }", "{ m: () => 1 }", "{ get: () => 1 }"]) {
      expect(errs(fnBody(`const v = g(${e});`)).map((d) => d.code)).not.toContain(OBJ);
    }
    expect(errs(fnBody("const o = match n { _ :> { f(1) } };")).map((d) => d.code)).not.toContain(OBJ);
    // a key followed by a call with no `{ … }` body after it is no method (MethodDefinition needs the body)
    expect(errs(fnBody("const v = g({ f(1) });")).map((d) => d.code)).not.toContain(OBJ);
    expect(errs(fnBody("const v = g({ get a(), b: 1 });")).map((d) => d.code)).not.toContain(OBJ);
  });
});

describe("the word is not at fault (§7.2.1 Amendment S489 'does not fire')", () => {
  const none = (src) => expect(errs(src).map((d) => d.code).filter((c) => /NOT-IN-SCRML$/.test(c))).toEqual([]);
  test("member names, keys, struct fields, enum variants, strings, comments, markup text", () => {
    none(fnBody("const v = xs.delete(1);"));
    none(fnBody("const v = xs.with(1);"));
    none(P("${\ntype R:struct = { get: int, set: int }\nfunction f() -> int { const r: R = { get: 1, set: 2 }; return r.get; }\n}\n<p>${f()}</p>"));
    none(P("${\ntype E:enum = { Var, With, This }\n}\n<p>x</p>"));
    none(fnBody("const v = \"var x = 1; with (o) {} void 0\";"));
    none(fnBody("// var x = 1; with (o) {} void 0 delete o.a\n  const v = 1;"));
    none(P("<p>var x = 1 with this void delete</p>"));
  });
  test("CSS `var(--x)`, the `<var>` element, `_{ }` foreign code", () => {
    expect(shown(P("<p style=\"color: var(--x)\">x</p>"))).toEqual([]);
    expect(shown(P("#{\n  p { color: var(--x); }\n}\n<p>x</p>"))).toEqual([]);
    expect(shown(P("<var>x</var>"))).toEqual([]);
    none(fnBody("const v = _{ var x = 1; with (o) { } void 0; delete o.a; ({ get a() { return 1; } }) };"));
  });
  test("`void` as a type", () => {
    expect(shown(P("${\nfunction f() -> void { }\n}\n<p>x</p>"))).toEqual([]);
  });
});

describe("body-top prose stays prose (§4.18.7 — the s489-parse-f r1 judgment)", () => {
  const top = (line) => P(`<n:int=1/>\n${line}\n<p>x</p>`);
  for (const line of ["with (love) from me", "new Promise of a better day", "new Function is here", "delete the old rows first"]) {
    test(`\`${line}\``, () => { expect(shown(top(line))).toEqual([UDT + "@" + line]); });
  }
  test("code keeps its refusal: `with (xs) { g(1); }`, `var x = 1;`, `@n = void 0`", () => {
    expect(shown(top("with (xs) { g(1); }"))).toEqual([WITH + "@with"]);
    expect(shown(top("var x = 1;"))).toEqual([VAR + "@var"]);
    expect(shown(top("@n = void 0"))).toContain(VOID + "@void");
    expect(shown(top("@n = void 0")).filter((x) => x.startsWith(UDT))).toEqual([]);
  });
});

describe("#2366 r1 LOW-2 — `<w:int=+1/>` is judged as `<w:int=-1/>` is (no 'must be parenthesized')", () => {
  const OPR = "E-DECL-OPENER-EXPR-UNPARENTHESIZED";
  for (const lit of ["+1", "+1.5", "+0x1F", "+1e-5", "+ 2"]) {
    test(`\`<w:int=${lit}/>\`: the unary \`+\` refusal only`, () => {
      expect(shown(P(`<w:int=${lit}/>\n<p>x</p>`))).toEqual([UNS + "@+"]);
    });
  }
  test("not a number: `+@n`, `+(@n)` keep the opener report; `<v:int=new X()/>` gets it too (not 'again': base 31882d49c read `new` as a name)", () => {
    expect(shown(P("<n:int=1/>\n<v:int=+@n/>\n<p>x</p>"))).toEqual([UNS + "@+", OPR + "@+@n"]);
    expect(shown(P("<n:int=1/>\n<v:int=+(@n)/>\n<p>x</p>"))).toEqual([UNS + "@+", OPR + "@+(@n)"]);
    expect(shown(P("<v:int=new Map()/>\n<p>x</p>"))).toEqual([NEW + "@new", OPR + "@new Map()"]);
  });
});

describe("#2366 r1 NIT-1 — reviewer shapes M1 M3 M5 M7 M9 M10 pinned (head of s489-parse-f; unchanged here)", () => {
  const bt = (b) => `<program>\n<n:int=1/>\n\${\nfunction g(a: int) -> int { return a; }\n}\n${b}\n<p>x</p>\n</program>\n`;
  test("M1 `+@n; @n = 2` at a body top: the `+` refusal, then the next statement read", () => {
    expect(shown(bt("+@n; @n = 2"))).toEqual([UNS + "@+", "E-STMT-MISSING-SEMICOLON@", "E-WRITE-NOT-GRANTED@@n = 2"]);
  });
  test("M3 `if (…) { … } +@n` at a body top", () => {
    expect(shown(bt("if (@n == 1) { @n = 2 } +@n"))).toEqual(["E-STMT-MISSING-SEMICOLON@", UNS + "@+", "E-WRITE-NOT-GRANTED@@n = 2"]);
  });
  test("M5 `<v:int=new X(1 +)/>` — the parse error and the `new` refusal, no opener report", () => {
    expect(shown(P("<v:int=new X(1 +)/>\n<p>x</p>"))).toEqual(["E-PARSE-EXPR@)", "E-PARSE-EXPECTED@", NEW + "@new"]);
  });
  test("M7 `` `a${void}b` `` — a `void` with no operand is a name (E-SCOPE-001)", () => {
    expect(shown(fnBody("const t = `a${void}b`;"))).toEqual(["E-SCOPE-001@void"]);
  });
  test("M9 `+\"a\"` at a body top is literal-only display text (§40.8)", () => {
    expect(shown(P("<n:int=1/>\n+\"a\"\n<p>x</p>"))).toEqual([UDT + "@+\"a\""]);
    expect(shown(P("<n:int=1/>\n+\"a\";\n<p>x</p>"))).toEqual([UDT + "@+\"a\";"]);
  });
  test("M10 `new X()` then a template on the next line — E-STMT-SPLIT-CONTINUATION kept", () => {
    expect(shown(fnBody("const v = new X()\n`a`;"))).toEqual([NEW + "@new", "E-STMT-SPLIT-CONTINUATION@"]);
  });
});

describe("not this lane's — name resolution's (analyze): `this`, `arguments`, `Promise` as a bare value", () => {
  // r2: built by lane s489-analyze-h (#2374, merged into this branch at ce40651e8) — before it they were
  // E-SCOPE-001 / E-SCOPE-001 / E-BOOTSTRAP-UNSUPPORTED (this pin then read "unchanged here")
  test("each is its own Amendment S489 code, from analyze (#2374)", () => {
    expect(errs(fnBody("const v = this;")).map((d) => d.code)).toEqual(["E-THIS-NOT-IN-SCRML"]);
    expect(errs(fnBody("const v = arguments;")).map((d) => d.code)).toEqual(["E-ARGUMENTS-NOT-IN-SCRML"]);
    expect(errs(fnBody("const v = Promise.resolve(1);")).map((d) => d.code)).toEqual([PROM]);
  });
});

// ---- r1 (PR #2375 review, fix round) — red on d4db5815d unless a test says otherwise ----

describe("r1 MED-1 — `var` / `with` FIRST in a markup-nested `${ }`: one report, as the `let` twin", () => {
  const at = (src) => errs(src).map((d) => d.code + "@" + d.span.start + "-" + d.span.end);
  const cases = {
    // the reviewer's F1 / F1c repros (~/.cache/scrml/review/s489-2375rev/repro/)
    F1: P("<div>\n${\nvar x = 1;\n}\n<p>${x}</p>\n</div>"),
    F1c: P("<p>a ${ var x = 1; } b</p>"),
    div: P("<div>${ var x = 1; }</div>"),
    each: P("<xs:int[]=[1]/>\n<each in=@xs as=\"r\">${ var { a } = r; }</each>"),
    comp: P("<C>\n  <p>${ var { a } = o; }</p>\n</>\n<C/>"),
  };
  for (const [n, src] of Object.entries(cases)) {
    test(`${n}: E-VAR-NOT-IN-SCRML at \`var\`, then exactly the \`let\` twin's reports`, () => {
      const s = shown(src);
      expect(s.filter((x) => x === VAR + "@var").length).toBe(1);
      // (by span: a twin's report on the declaration names `let` where this one names `var`)
      expect(at(src).filter((x) => !x.startsWith(VAR + "@"))).toEqual(at(src.split("var ").join("let ")));
      expect(s.filter((x) => /^E-(PARSE|SCOPE)-/.test(x))).toEqual([]);
    });
  }
  test("F1b: `with` first — one E-WITH-NOT-IN-SCRML, no statement refusal beside it (its run is the refused statement alone)", () => {
    expect(shown(P("<div>\n${\nwith (o) { g(1); }\n}\n<p>x</p>\n</div>"))).toEqual([WITH + "@with"]);
    expect(shown(P("<div>${ with (o) { g(1); } }</div>"))).toEqual([WITH + "@with"]);
    expect(shown(P("<div>${ let x = 1; with (o) { g(1); } }</div>"))).toEqual([WITH + "@with"]);
  });
  test("a `with` beside another statement: the nested block's statement refusal still names the run — from its first statement not already refused (r2 LOW-1: was `@with (o) { g(1); } g(2)`)", () => {
    expect(shown(P("<div>${ with (o) { g(1); } g(2); }</div>"))).toEqual([WITH + "@with", UNS + "@g(2)"]);
  });
  test("`${ with }` / `${ var }` with nothing a declaration needs after them stay interpolations (no new report)", () => {
    expect(errs(P("<p>${ with }</p>")).map((d) => d.code)).not.toContain(WITH);
    expect(errs(P("<p>${ var }</p>")).map((d) => d.code)).not.toContain(VAR);
  });
});

describe("r1 LOW-2 — `var` / `with` are reserved: a line break after them changes nothing", () => {
  const forms = [
    ["var\n  x = 1;\n  g(x);", VAR + "@var"],
    ["for (var\n i of xs) { g(i); }", VAR + "@var"],
    ["with\n(xs) { g(1); }", WITH + "@with"],
  ];
  for (const [s, one] of forms) {
    test(`F3: \`${s.replace(/\n/g, "⏎")}\` — one report, no cascade`, () => {
      expect(shown(fnBody(s))).toEqual([one]);
    });
  }
  test("at a body top, a logic-block top and after `export`", () => {
    expect(shown(P("<n:int=1/>\nvar\nx = 1;\n<p>x</p>"))).toEqual([VAR + "@var"]);
    expect(shown(P("${\nvar\nx = 1;\n}\n<p>x</p>"))).toEqual([VAR + "@var"]);
    expect(shown(P("${\nexport var\nx = 1;\n}\n<p>x</p>"))).toEqual([VAR + "@var"]);
  });
});

describe("r1 LOW-3 — `void {…}` after a conditional's or an object field's `:` is the operator; after an annotation it is type text", () => {
  for (const e of ["n > 0 ? 1 : void {}", "n > 0 ? g(1) : void {}", "n > 0 ? (1) : void {}"]) {
    test(`\`${e}\`: one E-VOID-NOT-IN-SCRML`, () => {
      expect(shown(fnBody(`const v = ${e};`))).toEqual([VOID + "@void"]);
    });
  }
  test("`{ a: void {} }`: one E-VOID-NOT-IN-SCRML, no parse cascade", () => {
    for (const s of ["const v = { a: void {} };", "const v = g({ a: void {} });"]) {
      const r = shown(fnBody(s));
      expect(r.filter((x) => x.startsWith("E-VOID"))).toEqual([VOID + "@void"]);
      expect(r.filter((x) => /^E-(PARSE|SCOPE|STMT)-/.test(x))).toEqual([]);
    }
  });
  test("type text keeps its reports (green on d4db5815d): `() => void {}`, `-> void {`, `x: void`, `onGo?: void {}`, `(a: int): void {`", () => {
    expect(shown(fnBody("const h = () => void {};"))).toEqual(["E-STMT-MISSING-SEMICOLON@", "E-SCOPE-001@void", UNS + "@() => void"]);
    expect(shown(P("${\nfunction h() -> void {\n  return;\n}\n}\n<p>x</p>"))).toEqual([]);
    expect(shown(fnBody("let x: void = g(1);"))).toEqual(["E-TYPE-UNKNOWN@void"]);
    const comp = (p) => P(`<Comp props={ ${p} }>\n  <p>x</p>\n</>\n<Comp/>`);
    // s490-parse-hygiene: the `props={ … }` block (§15.10) is refused ONCE by the parser over the whole
    // attribute and its record is not read (refusedPropsBlock) — its inner E-STMT / E-PARSE cascade is gone
    expect(shown(comp("onGo?: void {}"))).toEqual([UNS + "@props={ onGo?: void {} }", "E-COMPONENT-035@<Comp/>"]);
    expect(errs(fnBody("const h = (a: int): void { };")).map((d) => d.code)).not.toContain(VOID);
  });
  test("the conditional scan (condOpenBefore) stops at another `:` and looks only at depth 0 (mutant-killing pins, r1)", () => {
    // a return annotation in a conditional's else-branch: the `?` before the branch's `:` is not this colon's
    expect(errs(fnBody("const v = n > 0 ? 1 : (a: int): void {};")).map((d) => d.code)).not.toContain(VOID);
    // a `?` inside the group the `)` closes is that group's own conditional
    expect(errs(fnBody("const v = g(n > 0 ? 1 : 2): void {};")).map((d) => d.code)).not.toContain(VOID);
  });
});

describe("r1 LOW-4 — a scrml-typed method shorthand `m(x: int) -> int { … }`: one E-OBJECT-METHOD-NOT-IN-SCRML", () => {
  test("F4", () => {
    expect(shown(P("${\nfunction f() -> int {\n  const o = { m(x: int) -> int { return x; } };\n  return 1;\n}\n}\n<p>x</p>"))).toEqual([OBJ + "@m", "E-TYPE-STRUCT-CONTEXT@{ m(x: int) -> int { return x; } }"]);
    const r = shown(fnBody("const v = g({ m(x: int) -> int { return x; } });"));
    expect(r.filter((x) => x.startsWith(OBJ))).toEqual([OBJ + "@m"]);
    expect(r.filter((x) => /^E-(PARSE|SCOPE|STMT)-/.test(x))).toEqual([]);
  });
  test("a call then `->` with no body is no method (green on d4db5815d)", () => {
    expect(errs(fnBody("const v = g({ f(1) -> 2 });")).map((d) => d.code)).not.toContain(OBJ);
  });
});

describe("r1 LOW-1 — F2: `{ async m() { } }` keeps both reports where the `async` row fires", () => {
  test("the reviewer's F2 repro", () => {
    expect(shown(P("${\nfunction g(a: int) -> int { return a; }\nfunction f() -> int {\n  const o = { async m() { } };\n  return 1;\n}\n}\n<p>x</p>"))).toEqual([OBJ + "@m", "E-ASYNC-NOT-IN-SCRML@async"]);
  });
});

describe("r1 NIT-3 — the O11 path: `<v:int=new Promise(g)/>` (green on d4db5815d)", () => {
  test("E-PROMISE-NOT-IN-SCRML at the name, and the opener's E-DECL-OPENER-EXPR-UNPARENTHESIZED kept", () => {
    expect(shown(P("<v:int=new Promise(g)/>\n<p>x</p>"))).toEqual([PROM + "@Promise", "E-DECL-OPENER-EXPR-UNPARENTHESIZED@new Promise(g)"]);
  });
});

// ---- r2 (PR #2375 r1 review, fix round) — red on 2cd27a3b3 unless a test says otherwise ----
// Reviewer repros: ~/.cache/scrml/review/s489-2375rev-r1/repro/; the lane's probe set:
// ~/.cache/scrml/review/s489-parse-g-r2/t/gen.py.

const AWAIT = "E-AWAIT-NOT-IN-SCRML", ASYNC = "E-ASYNC-NOT-IN-SCRML";
const PRE = "<n:int=1/>\n${\nfunction g(a: int) -> int { return a; }\n}\n";

describe("r2 LOW-1 — after a `with` in a markup-nested `${ }`, the next refused statement keeps its named code", () => {
  // what each statement reports after `let z = 1;` (its twin) — after `with (g) { }` it is that, plus the one E-WITH
  const NEXT = {
    await: ["await g(1);", [AWAIT + "@await"]],
    switch: ["switch (n) { }", ["E-SWITCH-FORBIDDEN@switch (n) {"]],
    try: ["try { } catch (e) { }", ["E-TRY-NOT-IN-SCRML@try {", "E-TRY-NOT-IN-SCRML@} catch (e) {"]],
    throw: ["throw 1;", ["E-THROW-NOT-IN-SCRML@throw"]],
    "async function": ["async function h() { }", [ASYNC + "@async"]],
    "for await": ["for await (const x of xs) { }", ["E-FOR-AWAIT-NOT-IN-SCRML@for await (const x of xs) {"]],
  };
  for (const [k, [s, named]] of Object.entries(NEXT)) {
    test(`\`with (g) { } ${k}\` — one line and across lines, as the \`let\` twin plus E-WITH`, () => {
      expect(shown(P(PRE + `<div>\${ let z = 1; ${s} }</div>`))).toEqual(named);
      expect(shown(P(PRE + `<div>\${ with (g) { } ${s} }</div>`))).toEqual([WITH + "@with", ...named]);
      expect(shown(P(PRE + `<div>\n\${\nwith (g) { }\n${s}\n}\n</div>`))).toEqual([WITH + "@with", ...named]);
    });
  }
  test("`class` on its own line (a same-line `class K { }` reads as the `let` twin reads it)", () => {
    expect(shown(P(PRE + "<div>\n${\nwith (g) { }\nclass K { }\n}\n</div>"))).toEqual([WITH + "@with", "E-CLASS-NOT-IN-SCRML@class K"]);
  });
  test("in `<p>` text and an `<each>` body; and a braceless `with` and two `with`s first", () => {
    expect(shown(P(PRE + "<p>a ${ with (g) { } await g(1); } b</p>"))).toEqual([WITH + "@with", AWAIT + "@await"]);
    expect(shown(P("<xs:int[]=([1])/>\n" + PRE + "<each in=@xs as=\"r\">${ with (g) { } await g(1); }</each>"))).toEqual([WITH + "@with", AWAIT + "@await"]);
    expect(shown(P(PRE + "<div>${ with (g) g(1); await g(1); }</div>"))).toEqual([WITH + "@with", AWAIT + "@await"]);
    expect(shown(P(PRE + "<div>${ with (g) { } with (g) { } await g(1); }</div>"))).toEqual([WITH + "@with", WITH + "@with", AWAIT + "@await"]);
  });
  test("a refusal read whole arms no cascade guard: the statements after it are judged for `;` and effect", () => {
    expect(shown(fnBody("with (g) { } n;"))).toEqual([WITH + "@with", "E-STMT-NO-EFFECT@n"]);
    expect(shown(fnBody("with (g) { }\n  g(1)\n  g(2);"))).toEqual([WITH + "@with", "E-STMT-MISSING-SEMICOLON@"]);
    expect(shown(fnBody("void 0;\n  g(1)\n  g(2);"))).toEqual([VOID + "@void", "E-STMT-MISSING-SEMICOLON@"]);
  });
});

describe("r2 LOW-2 — `void await x` / `delete await x`: E-VOID / E-DELETE beside the `await` row's E-AWAIT", () => {
  const forms = {
    statement: fnBody("void await n;"),
    "statement, a call operand": fnBody("void await g(1);"),
    "statement, split": fnBody("void await\n  n;"),
    initializer: fnBody("const v = void await n;"),
    return: fnBody("return void await n;"),
    argument: fnBody("g(void await n);"),
    "conditional branch": fnBody("const v = n > 0 ? 1 : void await n;"),
    interpolation: P("<n:int=1/>\n<p>${ void await @n }</p>"),
    "parenthesized opener": P("<n:int=1/>\n<v:int=(void await @n)/>\n<p>x</p>"),
    "logic-block top": P("${\nlet r = void await 1;\n}\n<p>x</p>"),
    "markup-nested statement": P("<n:int=1/>\n<div>${ let z = 1; void await z; }</div>"),
  };
  for (const [k, src] of Object.entries(forms)) {
    test(`${k}`, () => {
      expect(shown(src)).toEqual([VOID + "@void", AWAIT + "@await"]);
    });
  }
  test("`delete await x` as a statement and an initializer", () => {
    expect(shown(fnBody("delete await n;"))).toEqual([DEL + "@delete", AWAIT + "@await"]);
    expect(shown(fnBody("const v = delete await n;"))).toEqual([DEL + "@delete", AWAIT + "@await"]);
  });
  test("a `void` / `new Promise(…)` statement takes its `;` (its placeholder is no misreading)", () => {
    expect(shown(fnBody("void 0\n  g(1);"))).toEqual([VOID + "@void", "E-STMT-MISSING-SEMICOLON@"]);
    expect(shown(fnBody("new Promise(g)\n  g(1);"))).toEqual([PROM + "@Promise", "E-STMT-MISSING-SEMICOLON@"]);
  });
  test("where it does not hold (recorded, g-boot-notin-codes-s489 limit 5; green on 2cd27a3b3): `^{}`, a bare opener, a body-top line, an operand split inside a group", () => {
    expect(shown(fnBody("^{ void await 1; }"))).toEqual([VOID + "@void"]);
    expect(shown(P("<v:int=void await 1/>\n<p>x</p>"))).toEqual([AWAIT + "@await"]);
    expect(shown(P("<n:int=1/>\nvoid await @n;\n<p>x</p>"))).toEqual([AWAIT + "@await"]);
    expect(shown(fnBody("g(void await\n  n);"))).toEqual([VOID + "@void", "E-PARSE-EXPECTED@n", "E-PARSE-EXPR@)"]);
  });
});

describe("r2 LOW-4 — `async get` / `async set` / `async [k]()` in an object literal: E-OBJECT-METHOD + E-ASYNC, the body a function's", () => {
  const forms = {
    "async get a()": ["async get a() { return 1; }", [OBJ + "@get", ASYNC + "@async"]],
    "async set a(v)": ["async set a(v) { }", [OBJ + "@set", ASYNC + "@async"]],
    "async [s]()": ["async [s]() { return 1; }", [ASYNC + "@async", OBJ + "@["]],
    "async *[s]()": ["async *[s]() { }", [ASYNC + "@async", OBJ + "@*"]],
    "async get [s]()": ["async get [s]() { return 1; }", [ASYNC + "@async", OBJ + "@get"]],
  };
  for (const [k, [m, want]] of Object.entries(forms)) {
    test(`\`{ ${k} {…} }\` as an initializer and an argument — no E-STMT-RETURN-OUTSIDE-FUNCTION`, () => {
      expect(shown(fnBody(`const v = { ${m} };`))).toEqual(want);
      expect(shown(fnBody(`g({ ${m} });`))).toEqual(want);
    });
  }
  test("the message names the accessor, as without `async` (mutant-killing pin, r2)", () => {
    const msg = (m) => errs(fnBody(`const v = { ${m} };`)).find((d) => d.code === OBJ).message;
    expect(msg("async get a() { return 1; }")).toContain("a getter `get a() { … }`");
    expect(msg("async set a(v) { }")).toContain("a setter `set a(v) { … }`");
    expect(msg("async [s]() { return 1; }")).toContain("a computed-name method shorthand");
  });
  test("a getter and a setter of one name: two members, two pairs, no duplicate key", () => {
    expect(shown(fnBody("const v = { async get a() { return 1; }, async set a(v) { } };"))).toEqual([OBJ + "@get", OBJ + "@set", ASYNC + "@async", ASYNC + "@async"]);
  });
  test("not a method (green on 2cd27a3b3): `{ async: 1 }`, `{ async get }`", () => {
    expect(shown(fnBody("const v = { async: 1 };"))).toEqual([ASYNC + "@async"]);
    expect(shown(fnBody("const v = { async get };"))).toEqual([ASYNC + "@async"]);
  });
});

describe("r2 NIT-1 — a nested conditional before `void {…}`: its `:` pairs with its own `?`, the outer `?` is still open", () => {
  for (const e of ["n > 0 ? n > 1 ? (1) : (2) : void {}", "n > 0 ? n > 1 ? n > 2 ? (1) : (2) : (3) : void {}", "n > 0 ? n > 1 ? g(1) : g(2) : void {}"]) {
    test(`\`${e}\`: one E-VOID-NOT-IN-SCRML`, () => {
      expect(shown(fnBody(`const v = ${e};`))).toEqual([VOID + "@void"]);
    });
  }
  test("`delete {}` there too; an annotation after a whole conditional keeps its reports", () => {
    expect(shown(fnBody("const v = n > 0 ? n > 1 ? (1) : (2) : delete {};"))).toEqual([DEL + "@delete"]);
    expect(errs(fnBody("const v = n > 0 ? n > 1 ? 1 : 2 : (a: int): void {};")).map((d) => d.code)).not.toContain(VOID);
  });
  test("the scan counts only depth-0 `:` (mutant R11 re-expressed): a group holding a field's `:` is skipped whole", () => {
    // (the struct literal's own E-TYPE-STRUCT-CONTEXT is analyze's, unrelated; the mutant reads the
    // `:` inside the group, pairs the `?` with it and takes `void {}` for type text: no E-VOID)
    expect(shown(fnBody("const v = n > 0 ? g({ a: 1 }) : void {};"))).toEqual([VOID + "@void", "E-TYPE-STRUCT-CONTEXT@{ a: 1 }"]);
  });
});

describe("r2 LOW-3 — the r1 reviewer's surviving mutants M9 / M10 / M11 / R11, pinned (green on 2cd27a3b3)", () => {
  test("M10: E-VOID survives the `async` / `await` row on its line (refusals.scrml parseNamedNotIn)", () => {
    expect(shown(fnBody("const v = { async m() { void 0; } };"))).toEqual([OBJ + "@m", VOID + "@void", ASYNC + "@async"]);
    expect(shown(fnBody("await void g(1);"))).toEqual([VOID + "@void", AWAIT + "@await"]);
    expect(shown(fnBody("void (await g(1));"))).toEqual([VOID + "@void", AWAIT + "@await"]);
  });
  test("M9: `new Promise(async (r) => {})` keeps E-PROMISE beside the `async` row's E-ASYNC", () => {
    expect(shown(fnBody("const p = new Promise(async (r) => {});"))).toEqual([PROM + "@Promise", ASYNC + "@async"]);
  });
  test("M11: `<p>${ with⏎(g) { } }</p>` — the line break after `with` still opens the nested block: one E-WITH", () => {
    expect(shown(P(PRE + "<p>${ with\n(g) { } }</p>"))).toEqual([WITH + "@with"]);
  });
  test("R11: `n > 0 ? (n > 1 ? 1 : 2) : void {}` — one E-VOID", () => {
    expect(shown(fnBody("const v = n > 0 ? (n > 1 ? 1 : 2) : void {};"))).toEqual([VOID + "@void"]);
  });
});

describe("r3 LOW-1 — the r2 reviewer's surviving mutants O2 / O6 / O7 / O11 / O15, pinned (green on d5bd55324)", () => {
  const SEMI = "E-STMT-MISSING-SEMICOLON";
  const semis = (src) => errs(src).filter((d) => d.code === SEMI).length;
  test("O2: an object-literal method refusal arms no cascade guard — a later `g(1) g(2);` keeps its missing-`;` report", () => {
    const forms = [["m() { return 1; }", 1], ["get a() { return 1; }", 1], ["set a(v) { }", 1], ["*m() { }", 1], ["m() { }, k() { }", 2]];
    for (const [m, objs] of forms) {
      const src = fnBody(`const o2 = { ${m} }; g(1) g(2);`);
      expect(errs(src).filter((d) => d.code === OBJ).length).toBe(objs);
      expect(semis(src)).toBe(1);
    }
    expect(shown(fnBody("const o2 = { m() { return 1; } }; g(1) g(2);"))).toEqual([OBJ + "@m", SEMI + "@", "E-TYPE-STRUCT-CONTEXT@{ m() { return 1; } }"]);
  });
  test("O6: `delete o.a` with no `;`, then a statement — E-DELETE + E-STMT-MISSING-SEMICOLON", () => {
    for (const next of ["g(1);", "let z = 1;", "if (n > 0) { g(1); }"]) {
      const src = fnBody(`delete xs.a ${next}`);
      expect(errs(src).filter((d) => d.code === DEL).length).toBe(1);
      expect(semis(src)).toBe(1);
    }
    expect(shown(fnBody("delete xs.a g(1);"))).toEqual([DEL + "@delete", SEMI + "@"]);
  });
  test("O7: an earlier E-VOID / E-DELETE / E-PROMISE does not give a later Recovered statement (`class A { }`) an extra `;` report", () => {
    const twin = semis(fnBody("g(1); class A { }"));
    expect(twin).toBe(2);
    expect(semis(fnBody("void g(1); class A { }"))).toBe(twin);
    expect(semis(fnBody("delete xs.a; class A { }"))).toBe(twin);
    expect(semis(fnBody("new Promise(g); class A { }"))).toBe(twin);
  });
  test("O11: after a FIRST `with` in a markup-nested `${ }`, E-BOOTSTRAP-UNSUPPORTED is anchored at the `if` / `for`, not the `with`", () => {
    expect(shown(P(PRE + "<div>${ with (g) { g(1); } if (n > 0) { g(1); } }</div>"))).toEqual([WITH + "@with", UNS + "@if (n > 0) { g(1); }"]);
    expect(shown(P("<xs:int[]=([1])/>\n" + PRE + "<div>${ with (g) { g(1); } for (const x of @xs) { g(x); } }</div>"))).toEqual([WITH + "@with", UNS + "@for (const x of @xs) { g(x); }"]);
    expect(shown(P(PRE + "<div>\n${\nwith (g) { g(1); }\nif (n > 0) { g(1); }\n}\n</div>"))).toEqual([WITH + "@with", UNS + "@if (n > 0) { g(1); }"]);
    expect(shown(P(PRE + "<div>${ with (g) g(1); if (n > 0) { g(1); } }</div>"))).toEqual([WITH + "@with", UNS + "@if (n > 0) { g(1); }"]);
    expect(shown(P(PRE + "<div>${ with (g) { with (g) { } } if (n > 0) { g(1); } }</div>"))).toEqual([WITH + "@with", WITH + "@with", UNS + "@if (n > 0) { g(1); }"]);
  });
  test("O15: `n > 0 ? (a: int): void {} : 0` — its parse errors, one E-VOID, and no E-STMT-MISSING-SEMICOLON", () => {
    const top = P("<n:int=1/>\n${\nfunction g(a: int) -> int { return a; }\nconst t = n > 0 ? (a: int): void {} : 0;\n}\n");
    const inFn = fnBody("const t = n > 0 ? (a: int): void {} : 0;");
    for (const src of [top, inFn]) {
      expect(semis(src)).toBe(0);
      expect(errs(src).filter((d) => d.code.indexOf("E-PARSE") === 0).map((d) => d.code + "@" + src.slice(d.span.start, d.span.end)))
        .toEqual(["E-PARSE-EXPECTED@:", "E-PARSE-EXPR@)", "E-PARSE-EXPR@:", "E-PARSE-EXPR@:"]);
      expect(errs(src).filter((d) => d.code === VOID).length).toBe(1);
    }
  });
});
