// analyze-rulings-log-s490.test.js — lane s490-analyze-rulings-log: the S490 rulings in the bootstrap analyzer.
//
// Rulings (scrml-support/user-voice-scrml.md "### ⭐ RULED — six open questions from S489 hand-off §3 (S490)"):
//   ruling:user-voice-scrml.md-S490-promise-name-reserved — "`Promise` is a reserved type name; a user `type` /
//     declaration named `Promise` is refused." (owner verbatim "all per your rec"). SPEC §4.15 (S490 bullet): "the same
//     four sites, the same comparisons and the same code, `E-NAME-COLLIDES-RESERVED`"; pa-ruled:S490-promise-reserved-
//     imports (imports and re-exports too); pa-ruled:S489-reserve-type-case-as-written (`type promise` is not refused).
//   ruling:user-voice-scrml.md-S490-arguments-binding-banned — "`arguments` is reserved — refused as any binding name
//     (let / const / parameter / function / declaration)". SPEC §7.2.1 Amendment S490 (1); pa-ruled:S490-arguments-
//     binding-sites ("a `type arguments` is not covered; a later use of the name is judged as if the binding did not
//     exist").
//   ruling:user-voice-scrml.md-S490-arguments-handler-code — "`arguments` in an inline-handler block is
//     E-ARGUMENTS-NOT-IN-SCRML (not E-SCOPE-001)". SPEC §7.2.1 Amendment S490 (5).
// Sites: analyze.scrml `reservedTypeWord` / `reservedTypeName` / `reservedTypeWhy` / `reservedTypeEffect` (Promise);
// `bindingName` (every value-binding site), `notInWord`, `resolveName`, `placeName`, `resolveCall`, `resolveHandler`
// (arguments). Every refusal here is red on base (origin/main 861d30b0a).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const R = "E-NAME-COLLIDES-RESERVED";
const A = "E-ARGUMENTS-NOT-IN-SCRML";
const SCOPE = "E-SCOPE-001";
const errsOf = (files) => frontEnd(mods, files, ENTRY).diags.filter((d) => d.severity === "Error");
const errs = (src) => errsOf([{ path: ENTRY, src }]);
const codes = (src) => errs(src).map((d) => d.code);
const P = (body) => `<program>\n${body}\n<p>hi</p>\n</program>\n`;
const lib = (src) => ({ path: "lib.scrml", src });
const at = (src, d) => src.slice(d.span.start, d.span.end);

// ---- 1a: `Promise` is a reserved type name (§4.15 S490 bullet) -------------------------------------------------------
describe("§4.15 S490 — a declaration, cell or component named `Promise` (compared lowercase)", () => {
  for (const n of ["Promise", "promise", "PROMISE"]) {
    test(`\`<${n} a:int=1/>\` at file scope, exported, and in a \`<program>\` body — one report at the opener`, () => {
      for (const src of [`<${n} a:int=1/>\n<program>\n<p>hi</p>\n</program>\n`, `export <${n} a:int=1/>\n<program>\n<p>hi</p>\n</program>\n`, P(`<${n} a:int=1/>`)]) {
        const r = errs(src);
        expect(r.map((d) => d.code)).toEqual([R]);
        expect(r[0].span.start).toBe(src.indexOf(`<${n} `));
        expect(r[0].message).toContain("`Promise`");
        expect(r[0].message).toContain("§4.15");
      }
    });
    test(`a cell \`${n}\`: file scope, a program cell (bare and \`let\`), a \`<page>\` cell`, () => {
      for (const src of [`<${n}:int=1/>\n<program>\n<p>hi</p>\n</program>\n`, P(`<${n}:int=1/>`), P(`let <${n}:int=1/>`), `<program>\n<page>\nlet <${n}:int=1/>\n</page>\n</program>\n`]) {
        expect(codes(src)).toEqual([R]);
      }
    });
  }
  test("the conformance case components/name-collides-reserved-promise-decl-neg: one report, no E-PROMISE-NOT-IN-SCRML", () => {
    expect(codes("<Promise a:int=1/>\n<program>\n    <p>hi</p>\n</program>\n")).toEqual([R]);
  });
  test("a declaration with a body is refused whole (parse.scrml `reservedDeclName` holds `promise`): one report", () => {
    for (const c of ["<zzz/>", "<Zzz/>", "<slot/>"]) expect(codes(`<Promise a:int=1>\n${c}\n</>\n<program>\n<p>hi</p>\n</program>\n`)).toEqual([R]);
  });
});

describe("§4.15 S490 — a `type` named `Promise` (as written)", () => {
  test("`type Promise` — an enum, a struct, an alias; file scope, a `<program>` body, a logic block — one report, no E-PROMISE-NOT-IN-SCRML", () => {
    for (const src of [
      "type Promise:struct = { a: int }\n<program>\n<p>hi</p>\n</program>\n",
      "type Promise:enum = { A, B }\n<program>\n<p>hi</p>\n</program>\n",
      "${ type Promise = int; }\n<program>\n<p>hi</p>\n</program>\n",
      P("type Promise:enum = { A, B }"),
    ]) {
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([R]);
      expect(r[0].span.start).toBe(src.indexOf("type Promise"));
      expect(r[0].message).toContain("could be declared but never named");
    }
  });
  test("`type promise` / `type PROMISE` rebind nothing and are not refused (pa-ruled:S489-reserve-type-case-as-written)", () => {
    expect(codes("type promise:struct = { a: int }\n<program>\n<p>hi</p>\n</program>\n")).toEqual([]);
    expect(codes("type PROMISE:enum = { A }\n<program>\n<p>hi</p>\n</program>\n")).toEqual([]);
  });
  test("control — a type POSITION naming `Promise` stays E-PROMISE-NOT-IN-SCRML (Amendment S489-b), a separate construct", () => {
    expect(codes(P("${ function f(x: Promise) -> int { return 1; } }"))).toContain("E-PROMISE-NOT-IN-SCRML");
  });
});

describe("§4.15 S490 — an import or re-export binding `Promise` (pa-ruled:S490-promise-reserved-imports)", () => {
  test("`import { Foo as Promise }` (a type), `import { card as Promise }` / `as promise` (a declaration)", () => {
    const a = "<program>\n${ import { Foo as Promise } from './lib.scrml'; }\n<p>hi</p>\n</program>\n";
    const ra = errsOf([lib("${ export type Foo:enum = { A, B } }\n"), { path: ENTRY, src: a }]);
    expect(ra.map((d) => d.code)).toEqual([R]);
    expect(ra[0].span.start).toBe(a.indexOf("Foo as Promise"));
    for (const n of ["Promise", "promise"]) {
      const b = `<program>\n\${ import { card as ${n} } from './lib.scrml'; }\n<p>hi</p>\n</program>\n`;
      expect(errsOf([lib("export <card a:int=1/>\n"), { path: ENTRY, src: b }]).map((d) => d.code)).toEqual([R]);
    }
  });
  test("a type imported as `promise` (lowercase) is not refused — type names are case-sensitive", () => {
    const a = "<program>\n${ import { Foo as promise } from './lib.scrml'; }\n<p>hi</p>\n</program>\n";
    expect(errsOf([lib("${ export type Foo:enum = { A, B } }\n"), { path: ENTRY, src: a }])).toEqual([]);
  });
  test("a named re-export `export { Foo as Promise } from …` is refused at the re-exporter", () => {
    const mid = "${ export { Foo as Promise } from './lib.scrml'; }\n";
    const r = errsOf([lib("${ export type Foo:enum = { A, B } }\n"), { path: "mid.scrml", src: mid }, { path: ENTRY, src: "<program>\n<p>hi</p>\n</program>\n" }]);
    expect(r.map((d) => d.code)).toEqual([R]);
    expect(r[0].file).toBe("mid.scrml");
  });
  test("not covered — a function imported as `Promise` binds no type (§4.15 site 4)", () => {
    const f = "<program>\n${ import { foo as Promise } from './lib.scrml'; }\n<p>hi</p>\n</program>\n";
    expect(errsOf([lib("${ export function foo() -> int { return 1; } }\n"), { path: ENTRY, src: f }]).map((d) => d.code)).not.toContain(R);
  });
});

// ---- 1b: `arguments` as a binding, and in a handler (§7.2.1 Amendment S490) ------------------------------------------
describe("§7.2.1 Amendment S490 (1) — a binding named `arguments` is E-ARGUMENTS-NOT-IN-SCRML, once per binding", () => {
  const F = (b) => P("${ function g(a: int) -> int { " + b + " return 1; } }\n<p>${g(1)}</p>");
  const one = (src, code = A) => expect(codes(src)).toEqual([code]);
  test("the conformance case parse-syntax/notin-arguments-binding: a `const`, a parameter, a `function` name — three", () => {
    const src = "<program>\n    function total(a: int, b: int) -> int {\n        const arguments = a + b;\n        return a + b;\n    }\n    function count(arguments: int) -> int {\n        return 1;\n    }\n    function arguments() -> int {\n        return 1;\n    }\n    <p>${total(1, 2)} ${count(3)}</p>\n</program>\n";
    expect(codes(src)).toEqual([A, A, A]);
  });
  test("`let`, `const`, a destructured name — each one report", () => {
    one(F("let arguments = 1;"));
    one(F("const arguments = 1;"));
    one("type T:struct = { arguments: int }\n" + P("${ function g(t: T) -> int { const { arguments } = t; return 1; } }\n<p>${g({ arguments: 1 })}</p>"));
  });
  test("a parameter of a function, a `fn`, an arrow, a block lambda", () => {
    one(P("${ function g(arguments: int) -> int { return 1; } }\n<p>${g(1)}</p>"));
    one(P("${ fn g(arguments: int) -> int { return 1; } }\n<p>${g(1)}</p>"));
    one(F("const f: (x: int) => int = (arguments: int) => 1;"));
    one(F("const f: (x: int) => int = (arguments: int) => { return 1; };"));
  });
  test("the name of a `function`, a `fn`, a nested function", () => {
    one(P("${ function arguments() -> int { return 1; } }"));
    one(P("${ fn arguments() -> int { return 1; } }"));
    one(F("function arguments() -> int { return 1; }"));
  });
  test("a `for … of` loop binder", () => {
    one(F("for (const arguments of [1, 2]) { }"));
  });
  test("an import binding it: aliased and unaliased", () => {
    const a = "<program>\n${ import { foo as arguments } from './lib.scrml'; }\n<p>hi</p>\n</program>\n";
    const ra = errsOf([lib("${ export function foo() -> int { return 1; } }\n"), { path: ENTRY, src: a }]);
    expect(ra.map((d) => d.code)).toEqual([A]);
    expect(ra[0].file).toBe(ENTRY);
    // unaliased: the exporter's `function arguments` is refused in lib.scrml, and the import binds it again here
    const b = "<program>\n${ import { arguments } from './lib.scrml'; }\n<p>hi</p>\n</program>\n";
    const rb = errsOf([lib("${ export function arguments() -> int { return 1; } }\n"), { path: ENTRY, src: b }]);
    expect(rb.filter((d) => d.code === A).map((d) => d.file).sort()).toEqual([ENTRY, "lib.scrml"]);
  });
  test("a declaration or cell named `arguments`", () => {
    one(P("<arguments a:int=1/>"));
    one(P("let <arguments:int=1/>"));
  });
  test("compared as written — `Arguments` is another identifier: not refused", () => {
    expect(codes(P("${ function Arguments(x: int) -> int { return x; } }\n<p>${Arguments(1)}</p>"))).toEqual([]);
    expect(codes(F("const Arguments = 1;"))).not.toContain(A);
  });
  test("not covered — a `type` named `arguments`, a member name, an object key, a string", () => {
    expect(codes("type arguments:enum = { A }\n<program>\n<p>hi</p>\n</program>\n")).toEqual([]);
    expect(codes("type T:struct = { arguments: int }\n" + P("${ function g(t: T) -> int { return t.arguments; } }\n<p>${g({ arguments: 1 })}</p>"))).toEqual([]);
    expect(codes(P("<p>${\"arguments\"}</p>"))).toEqual([]);
  });
});

describe("§7.2.1 Amendment S490 (1) — a USE is judged as if the binding did not exist", () => {
  test("in a function body: the host object — E-ARGUMENTS-NOT-IN-SCRML at the read too (binding + read = 2)", () => {
    const src = P("${ function g(a: int) -> int { const arguments = a; return arguments; } }\n<p>${g(1)}</p>");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([A, A]);
    expect(r.some((d) => d.span.start === src.lastIndexOf("arguments") && at(src, d) === "arguments")).toBe(true);
  });
  test("a call `arguments()` in a function body is the host object, not a call of the refused function", () => {
    const src = P("${ function arguments() -> int { return 1; }\nfunction g() -> int { return arguments(); } }\n<p>${g()}</p>");
    expect(codes(src)).toEqual([A, A]);
  });
  test("outside a function body or handler: not declared (E-SCOPE-001) — a read and a call", () => {
    expect(codes(P("${ const arguments: int = 1; }\n<p>${arguments}</p>"))).toEqual([A, SCOPE]);
    const r = errs(P("${ function arguments() -> int { return 1; } }\n<p>${arguments()}</p>"));
    expect(r.map((d) => d.code)).toEqual([A, SCOPE]);
    expect(r[1].message).toContain("Amendment S490");
  });
});

describe("§7.2.1 Amendment S490 (5) — `arguments` in a handler is E-ARGUMENTS-NOT-IN-SCRML, not E-SCOPE-001", () => {
  test("the conformance case parse-syntax/notin-arguments-handler: once, at `arguments`", () => {
    const src = "<program>\n    <button id=\"go\" onclick={ const all = arguments; }>go</button>\n</program>\n";
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([A]);
    expect(at(src, r[0])).toBe("arguments");
  });
  test("`onclick={ … }`, `onclick=${ … }`, a member of it, a call argument — each one report, no E-SCOPE-001", () => {
    for (const h of ["{ const all = arguments; }", "${ const all = arguments; }", "{ const n = arguments.length; }"]) {
      const c = codes(P(`let <v:int=0/>\n<button onclick=${h}>go</button>`));
      expect(c).toEqual([A]);
    }
  });
  test("control — an arrow in the handler still reports once (S489)", () => {
    const c = codes(P("let <v:int=1/>\n<button onclick=${ [1, 2].map((x) => arguments.length) }>x</button>"));
    expect(c.filter((x) => x === A).length).toBe(1);
    expect(c).not.toContain(SCOPE);
  });
  test("control — a body-top statement is no handler: E-SCOPE-001", () => {
    expect(codes(P("let <v:int=1/>\nconst a = arguments;"))).toEqual([SCOPE]);
  });
});

// ---- 2: `log(…)` (§20.6) ---------------------------------------------------------------------------------------------
// §20.6.1: "accepts zero or more argument expressions of any type", "valid inside any function body, event-handler,
// lifecycle arm, or logic context (`${...}`), on either side", "no return value usable in an expression". §20.6.5: a
// production build strips it to zero bytes — no `_scrml_log` reference and no argument-evaluation residue (lower:
// `isLogCall`). The bootstrap prints a development build the same (INTERIM, g-boot-log-dev-view-s490).
describe("§20.6 — `log(…)` is built: a statement anywhere logic runs, any argument types", () => {
  test("a function body (zero, one, several arguments of any type), a handler block, a `${ }` handler, an arrow", () => {
    const src = P("let <v:int=1/>\n${ function go(n: string) { log(n); log(); log(n, 1, @v, [1, 2], true); } }\n<button onclick=go(\"x\")>go</button>\n<button onclick={ log(\"click\", @v); @v = 2; }>b</button>\n<button onclick=${ log(\"e\") }>c</button>\n<button onclick=${() => log(\"arrow\")}>d</button>\n<p>${@v}</p>");
    expect(errs(src)).toEqual([]);
  });
  // (a lifecycle `<onTransition>` body is graded by conformance engine/ontransition-no-target-neg, through its §66 twin)
  test("a `fn` body (§48.3.4 bars `print`, not `log`)", () => {
    expect(codes(P("${ fn sq(x: int) -> int { log(x); return x * x; } }\n<p>${sq(2)}</p>"))).toEqual([]);
  });
  test("an argument is still judged: an undeclared name in it is E-SCOPE-001", () => {
    expect(codes(P("${ function go() { log(zz); } }\n<button onclick=go()>go</button>"))).toEqual([SCOPE]);
  });
  test("used as a value it is refused as a `void` call is (E-TYPE-001, §18.3)", () => {
    const r = errs(P("${ function go(n: string) -> int { const x = log(n); return 1; } }\n<p>${go(\"a\")}</p>"));
    expect(r.map((d) => d.code)).toEqual(["E-TYPE-001"]);
    expect(r[0].message).toContain("§20.6.1");
  });
  test("a `!{}` arm: statement position falls through freely; value position is E-ERROR-012 (§19.4.3 names `log(m)`)", () => {
    const pre = "${\n    type LoadError:enum = {\n        NotFound(id: string)\n        Timeout\n    }\n    function f(id: string)! LoadError {\n        if (id == \"x\") fail LoadError.NotFound(id);\n        if (id == \"y\") fail LoadError.Timeout;\n        return id;\n    }\n";
    expect(codes(P(pre + "    function go() {\n        f(\"x\") !{\n            .NotFound(m) :> log(m),\n            .Timeout :> log(\"t\")\n        };\n    }\n}\n<button onclick=go()>go</button>"))).toEqual([]);
    expect(codes(P(pre + "    function go() {\n        let r = f(\"x\") !{\n            .NotFound(m) :> log(m),\n            .Timeout :> \"t\"\n        };\n    }\n}\n<button onclick=go()>go</button>"))).toEqual(["E-ERROR-012"]);
  });
  test("a user `function log` wins (§20.6.7): the call is the user's, W-LOG-SHADOWED (Info) once, at the declaration", () => {
    const src = P("${ function log(s: string) { }\nfunction go(n: string) { log(n); } }\n<button onclick=go(\"x\")>go</button>");
    const ds = frontEnd(mods, [{ path: ENTRY, src }], ENTRY).diags;
    expect(ds.filter((d) => d.severity === "Error")).toEqual([]);
    expect(ds.filter((d) => d.code === "W-LOG-SHADOWED").length).toBe(1);
  });
  test("§20.6.5 — the emitted JavaScript holds no trace of the call and no argument evaluation (a call, a cell read)", () => {
    const src = P("let <v:int=1/>\n${ function twice(n: int) -> int { return n * 2; }\nfunction go(n: string) { log(\"LOGMARK-1\", n, @v, twice(3)); log(n); } }\n<button onclick=go(\"x\")>go</button>\n<button onclick={ log(\"LOGMARK-2\", @v); @v = 2; }>b</button>\n<p>${@v}</p>");
    const r = frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    const out = mods.print.printProgram(r.core, "program.client.js", "scrml-runtime.js");
    expect(out.refused ?? []).toEqual([]);
    const js = out.js;
    expect(js).toMatch(/function go\(n(_\d+)?\) \{\n\}/);
    expect(js).not.toContain("twice(");
    expect(js).not.toContain("log");
    expect(js).not.toContain("LOGMARK");
  });
  test("a user `log` that returns a value is an ordinary call: a value, an arm's value, kept in the JavaScript", () => {
    const pre = "${\n    type LoadError:enum = {\n        NotFound(id: string)\n        Timeout\n    }\n    function f(id: string)! LoadError {\n        if (id == \"x\") fail LoadError.NotFound(id);\n        return id;\n    }\n    function log(s: string) -> string { return s; }\n";
    const src = P(pre + "    function go() {\n        const k = log(\"a\");\n        let r = f(\"x\") !{\n            .NotFound(m) :> log(m),\n            .Timeout :> \"t\"\n        };\n    }\n}\n<button onclick=go()>go</button>");
    const r = frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    const js = mods.print.printProgram(r.core, "program.client.js", "scrml-runtime.js").js;
    expect(js).toContain("log(\"a\")");
  });
  test("the bare name (a function value of the built-in) is still refused by name", () => {
    const r = errs(P("${ function go() { const f = log; } }\n<button onclick=go()>go</button>"));
    expect(r.map((d) => d.code)).toContain("E-BOOTSTRAP-UNSUPPORTED");
    expect(r.find((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED").message).toContain("`log` named without a call");
  });
});

// ---- r1 (#2422 review, S239 r0 verdict FIX-ROUND) --------------------------------------------------------------------
const sorted = (xs) => [...xs].sort();

// HIGH-1: `log(…)` cannot fail and has no value — in every position it is judged as a call of a user `void` function is
// (§20.6.1, §18.3, §19.4.3 ruling 3). Each template is compiled twice: with `log` and with a declared `void` function `vd`.
describe("r1 HIGH-1 — `log(…)` as a handler subject, and in every other position, is judged as a `void` call is", () => {
  const VD = "function vd(n: int) { }\n";
  const LE = "type LE:enum = { NotFound(id: string) }\n";
  const T = {
    "a statement `!{}` subject": "${ function go() { X(1) !{ _ :> { } }; } }\n<button onclick=go()>go</button>",
    "a `let` initializer's subject": "${ function go() { let r = X(1) !{ _ :> 0 }; } }\n<button onclick=go()>go</button>",
    "a subject whose arm value is read": "let <c:int=0/>\n${ function go() { let r = X(1) !{ _ :> 5 }; @c = r; } }\n<button onclick=go()>go</button>\n<p>${@c}</p>",
    "a subject assigned to a cell": "let <c:string=\"a\"/>\n${ function go() { @c = X(1) !{ _ :> \"x\" }; } }\n<button onclick=go()>go</button>\n<p>${@c}</p>",
    "a returned subject": "${ function go() -> int { return X(1) !{ _ :> 2 }; } }\n<p>${go()}</p>",
    "a subject in a handler block": "<button onclick={ X(1) !{ _ :> { } }; }>go</button>",
    "a subject inside another handler's arm": LE + "${ function g()! LE { return \"a\"; }\nfunction go() { g() !{ _ :> { X(1) !{ _ :> { } }; } }; } }\n<button onclick=go()>go</button>",
    "a `match` subject (value)": "${ function go() -> int { return match X(1) { _ :> 1 }; } }\n<p>${go()}</p>",
    "a `match` subject (statement)": "${ function go() { match X(1) { _ :> { } } } }\n<button onclick=go()>go</button>",
    "a `given` subject": "${ function go() { given x = X(1) :> { } } }\n<button onclick=go()>go</button>",
    "`?` (value)": LE + "let <c:int=0/>\n${ function g()! LE { let r = X(1)?; @c = r; return \"a\"; } }\n<button onclick={ g() !{ _ :> { } }; }>go</button>\n<p>${@c}</p>",
    "`?` (statement)": LE + "${ function g()! LE { X(1)?; return \"a\"; } }\n<button onclick={ g() !{ _ :> { } }; }>go</button>",
    "a chained member": "${ function go() { X(1).x; } }\n<button onclick=go()>go</button>",
    "a chained member as a subject": "${ function go() { X(1).x !{ _ :> { } }; } }\n<button onclick=go()>go</button>",
    "an argument of another call": "${ function k(a: int) -> int { return a; }\nfunction go() { const q = k(X(1)); } }\n<button onclick=go()>go</button>",
    "a `const` initializer": "${ function go() { const q = X(1); } }\n<button onclick=go()>go</button>",
    "a return value": "${ function go() -> int { return X(1); } }\n<p>${go()}</p>",
    "a ternary branch": "${ function go(b: bool) { const q = b ? X(1) : 2; } }\n<button onclick=go(true)>go</button>",
    "an operand": "${ function go() { const q = !X(1); } }\n<button onclick=go()>go</button>",
    "a markup interpolation": "<p>${X(1)}</p>",
  };
  const withVd = (body) => {
    const b = body.replace(/X\(/g, "vd(");
    if (b.includes("${ function")) return b.replace("${ function", "${ " + VD + "function");
    return "${ " + VD + "}\n" + b;
  };
  for (const [name, body] of Object.entries(T)) {
    test(name, () => {
      const lg = codes(P(body.replace(/X\(/g, "log(")));
      expect(sorted(lg)).toEqual(sorted(codes(P(withVd(body)))));
      expect(lg.length).toBeGreaterThan(0);
    });
  }
  test("a handler on `log(…)` is E-ERROR-013 alone, at the handled form, naming the built-in", () => {
    for (const body of [T["a statement `!{}` subject"], T["a `let` initializer's subject"], T["a subject whose arm value is read"], T["a returned subject"], T["a subject in a handler block"]]) {
      const src = P(body.replace(/X\(/g, "log("));
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual(["E-ERROR-013"]);
      expect(at(src, r[0]).startsWith("log(1) !{")).toBe(true);
      expect(r[0].message).toContain("§20.6");
    }
  });
});

// MED-1: validity does not depend on the build mode — a development build evaluates `log`'s arguments (§20.6.2–§20.6.4).
// INTERIM (pa-ruled:S490-log-arg-server-call-refused; g-boot-log-dev-view-s490): a wait in an argument is refused.
describe("r1 MED-1 — a `log` argument is judged in every build; a wait in one is refused (INTERIM)", () => {
  const WHY = "a server call inside log() arguments";
  test("a render position reaching `log(bump())` (which writes a cell) is E-VALUE-WRITES-STATE, as `const k = bump()` is", () => {
    const src = P("let <v:int=1/>\n${ function bump() -> int { @v = 2; return 1; }\nfunction show() -> int { log(bump()); return 3; } }\n<p>${show()}</p>");
    expect(codes(src)).toEqual(["E-VALUE-WRITES-STATE"]);
    expect(codes(src.replace("log(bump());", "const k = bump();"))).toEqual(["E-VALUE-WRITES-STATE"]);
  });
  test("a write in a `fn` body's `log` argument is judged as the same call outside `log` is (§48)", () => {
    const src = P("let <v:int=1/>\n${ function bump() -> int { @v = 2; return 1; }\nfn sq(x: int) -> int { log(bump()); return x * x; } }\n<p>${sq(2)}</p>");
    expect(codes(src).length).toBeGreaterThan(0);
    expect(sorted(codes(src))).toEqual(sorted(codes(src.replace("log(bump());", "const k = bump();"))));
  });
  test("a render position reaching a server call in a `log` argument: E-VALUE-SERVER-CALL, and the argument refused", () => {
    const src = P("let <v:int=1/>\n${ server function save(n: int) -> int { return n; }\nfunction show() -> int { log(save(1) !{ _ :> 0 }); return 3; } }\n<p>${show()}</p>");
    const r = errs(src);
    expect(sorted(r.map((d) => d.code))).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-VALUE-SERVER-CALL"]);
    const u = r.find((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED");
    expect(u.message).toContain(WHY);
    expect(at(src, u)).toBe("save(1) !{ _ :> 0 }");
  });
  test("a server call in a `log` argument of a handler block, a function, and a call of a function that waits — each refused once", () => {
    const pre = "let <v:int=1/>\n${ server function save(n: int) -> int { return n; }\n";
    for (const src of [
      P(pre + "}\n<button onclick={ log(save(1) !{ _ :> 0 }); }>x</button>\n<p>${@v}</p>"),
      P(pre + "function go() { log(\"a\", save(1) !{ _ :> 0 }); @v = 2; } }\n<button onclick=go()>x</button>\n<p>${@v}</p>"),
      P(pre + "function w() -> int { const k = save(1) !{ _ :> 0 }; return k; }\nfunction go() { log(w()); } }\n<button onclick=go()>x</button>\n<p>${@v}</p>"),
    ]) {
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(r[0].message).toContain(WHY);
    }
  });
  test("control — the same call as a statement before the `log` is built (the fix the message names)", () => {
    const src = P("let <v:int=1/>\n${ server function save(n: int) -> int { return n; }\nfunction go() { const k = save(1) !{ _ :> 0 }; log(k); @v = k; } }\n<button onclick=go()>x</button>\n<p>${@v}</p>");
    expect(codes(src)).toEqual([]);
  });
});

// LOW-1: a `^{}` body's `arguments` — the binding refused where meta judges the body, the use judged without it.
describe("r1 LOW-1 — `arguments` in a `^{}` body", () => {
  test("a use with a meta-local binding is E-META-001 as with none, and the binding is still refused once", () => {
    const src = "<program>\n^{ const arguments = 1; const y = arguments; }\n<p>hi</p>\n</program>\n";
    const r = errs(src);
    expect(sorted(r.map((d) => d.code))).toEqual([A, "E-META-001"]);
    expect(r.find((d) => d.code === "E-META-001").span.start).toBe(src.lastIndexOf("arguments"));
    expect(codes("<program>\n^{ const x = arguments; }\n<p>hi</p>\n</program>\n")).toEqual(["E-META-001"]);
  });
  test("a captured file-scope binding does not put the word in scope either", () => {
    expect(sorted(codes("<program>\n${ const arguments = 1; }\n^{ const y = arguments; }\n<p>hi</p>\n</program>\n"))).toEqual([A, "E-META-001"]);
  });
  test("each meta binding site — a `const`, a lambda parameter, a loop binder, a function name and parameter, a typed parameter — once", () => {
    expect(codes("<program>\n^{ const arguments = 1; }\n<p>hi</p>\n</program>\n")).toEqual([A]);
    expect(codes("<program>\n<div>^{ const arguments = 1; }</div>\n<p>hi</p>\n</program>\n")).toEqual([A]);
    const src = "<program>\n^{ const xs = [1, 2].map((arguments) => 1); for (const arguments of [1]) { } function arguments() { return 1; } const q = [1].map((arguments: int) => { return 2; }); }\n<p>hi</p>\n</program>\n";
    expect(codes(src)).toEqual([A, A, A, A]);
    expect(codes("<program>\n^{ function g(arguments) { return 1; } }\n<p>hi</p>\n</program>\n")).toEqual([A]);
  });
});

// LOW-2: the listener's event parameter (eventHandler) and the write arm of placeName.
describe("r1 LOW-2 — the listener event parameter; a write of the unbound word", () => {
  test("`onclick=${(arguments) => { … }}` / `=> expr`: the listener's event parameter, once", () => {
    for (const h of ["${(arguments) => { @v = 1; }}", "${(arguments) => @v = 1}"]) {
      expect(codes(P("let <v:int=0/>\n<button onclick=" + h + ">go</button>\n<p>${@v}</p>"))).toEqual([A]);
    }
  });
  test("a write of `arguments` outside a function body: E-SCOPE-001 naming Amendment S490", () => {
    const src = P("let <v:int=0/>\n${ let arguments = 1; arguments = 2; }\n<p>${@v}</p>");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([A, SCOPE]);
    expect(r[1].message).toContain("Amendment S490");
    expect(r[1].span.start).toBe(src.lastIndexOf("arguments = 2"));
  });
});

// NIT-2 (pa-ruled:S490-arguments-reexport): a named re-export under the name.
describe("r1 NIT-2 — `export { f as arguments } from …` is E-ARGUMENTS-NOT-IN-SCRML", () => {
  test("aliased: one report, at the re-exported name, in the re-exporting file", () => {
    const app = "export { f as arguments } from \"./lib.scrml\";\n<program>\n<p>hi</p>\n</program>\n";
    const r = errsOf([lib("export function f() -> int { return 1; }\n"), { path: ENTRY, src: app }]);
    expect(r.map((d) => d.code)).toEqual([A]);
    expect(r[0].file).toBe(ENTRY);
    expect(r[0].message).toContain("Amendment S490");
  });
  test("control — another alias is not refused", () => {
    const app = "export { f as g } from \"./lib.scrml\";\n<program>\n<p>hi</p>\n</program>\n";
    expect(errsOf([lib("export function f() -> int { return 1; }\n"), { path: ENTRY, src: app }])).toEqual([]);
  });
});

// NIT-1: a binding's report at the bound name where the site has its span.
describe("r1 NIT-1 — reports at the bound name", () => {
  test("an `<each as=arguments>` handle, and a typed lambda parameter", () => {
    const e = P("let <xs:int[]=[1]/>\n<each in=@xs as=arguments><p>x</p></each>");
    const re = errs(e).filter((d) => d.code === A);
    expect(re.length).toBe(1);
    expect(at(e, re[0])).toBe("arguments");
    const l = P("${ function g(a: int) -> int { const f: (x: int) => int = (arguments: int) => 1; return 1; } }\n<p>${g(1)}</p>");
    const rl = errs(l);
    expect(rl.map((d) => d.code)).toEqual([A]);
    expect(at(l, rl[0]).startsWith("arguments")).toBe(true);
  });
});
