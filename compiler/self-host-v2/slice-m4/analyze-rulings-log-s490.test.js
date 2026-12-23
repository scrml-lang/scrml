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
  test("§20.6.5 — the emitted JavaScript holds no trace of the call and no argument evaluation (a server call, a cell read)", () => {
    const src = P("let <v:int=1/>\n${ server function save(n: int) -> int { return n; }\nfunction go(n: string) { log(\"LOGMARK-1\", n, @v, save(1) !{ _ :> 0 }); log(n); } }\n<button onclick=go(\"x\")>go</button>\n<button onclick={ log(\"LOGMARK-2\", @v); @v = 2; }>b</button>\n<p>${@v}</p>");
    const r = frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    const out = mods.print.printProgram(r.core, "program.client.js", "scrml-runtime.js");
    expect(out.refused ?? []).toEqual([]);
    const js = out.js;
    expect(js).toContain("function go(n) {\n}");   // the server call in the argument made `go` wait for nothing
    expect(js).not.toContain("log");
    expect(js).not.toContain("LOGMARK");
  });
  // INTERIM with the strip (g-boot-log-dev-view-s490): an argument runs in no build, so it is in no write summary — a
  // render expression reaching a `log` whose argument would write a cell is not E-VALUE-WRITES-STATE
  test("a `log` argument is in no write summary: `${ show() }` with `show` logging `bump()` (which writes) is clean", () => {
    const src = P("let <v:int=1/>\n${ function bump() -> int { @v = 2; return 1; }\nfunction show() -> int { log(bump()); return 3; } }\n<p>${show()}</p>");
    expect(codes(src)).toEqual([]);
    expect(codes(src.replace("log(bump());", "const k = bump();"))).toContain("E-VALUE-WRITES-STATE");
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
