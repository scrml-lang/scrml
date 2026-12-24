// #2334 (g-impl1-brace-in-string-bare-fn-body-s490) — a bare declaration in a
// `<program>` / `<page>` / `<channel>` body is lifted to a logic context (SPEC
// §40.8), whose content is JavaScript (§7.2): a brace in a string there is text.
//
// The block splitter reads a file by plain brace counting and, only when that
// reports E-CTX-001 / E-CTX-003, once more by lexing each lifted body. So:
//   1. a file the plain count accepts is split exactly as it always was;
//   2. a file it rejects is accepted only when the emitted program is right;
//      otherwise the plain count's error stands.
// Every case compiles through compileScrml; accepted ones run the emitted code.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { splitBlocks } from "../../src/block-splitter.js";
import { compileScrml } from "../../src/api.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s2334-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

function compile(source) {
  const file = join(dir, "app.scrml");
  writeFileSync(file, source);
  const r = compileScrml({ inputFiles: [file], write: false, outputDir: join(dir, "out"), log() {} });
  return {
    codes: r.errors.map((e) => e.code),
    js: [...r.outputs.values()].map((o) => o.clientJs ?? "").join("\n"),
  };
}

/** Run the emitted `name(...args)` inside the bundle's own block of authored functions. */
function run(js, name, args) {
  const from = js.search(/^function _scrml_[a-z]+_\d+\(/m);
  const to = js.indexOf("\n// ---", from);
  const code = js.slice(from, to < 0 ? undefined : to);
  const fn = code.match(new RegExp(`function (_scrml_${name}_\\d+)\\(`));
  expect(fn).not.toBeNull();
  return Function(`${code}\nreturn ${fn[1]}(...arguments);`)(...args);
}

const program = (body) => `<program>\n${body}\n<div>\${f("q")}</div>\n</program>\n`;

describe("#2334 — a brace in a string of a bare function body: accepted, and the emitted function returns the authored value", () => {
  const cases = {
    'open, "…"': ['function f() { return "a { b"; }', "a { b"],
    'close, "…"': ['function f() { return "a } b"; }', "a } b"],
    "open, '…'": ["function f() { return 'a { b'; }", "a { b"],
    "close, '…'": ["function f() { return 'a } b'; }", "a } b"],
    "escaped quote": ['function f() { return "a \\" { b"; }', 'a " { b'],
    "escaped backslash before the closing quote": ['function f() { return "{\\\\"; }', "{\\"],
    "the other quote inside": [`function f() { return "it's {" + '"}}'; }`, `it's {"}}`],
    "`//` and an HTML comment inside": ['function f() { return "http://x/{id" + "<!-- c -->"; }', "http://x/{id<!-- c -->"],
    "the issue's trigger": ['function f() { return "(function () {\\n" + "})();" }', "(function () {\n})();"],
    "a sigil before the brace": ['function f() { return "${" + "?{" + "#{" }', "${?{#{"],
    "beside a balanced template": ["function f(x) { const a = \"{\"\n  return `<${x}>` + a }", "<q>{"],
    "beside division": ['function f(x) { return x.length / 2 / 1 + "/ {"; }', "0.5/ {"],
    "beside comments": ['function f() { // don\'t\n  /* it\'s "ok" */ return "{" }', "{"],
    "beside a regex holding a quote": ['function f(x) { return x.replace(/["\']/g, "") + "}" }', "q}"],
    "nested function": ['function f() { function g() { return "}" }\n  return g() }', "}"],
    "strings in several branches": ['function f(x) { if (x < "{") { return "}" } else { return "{" } }', "}"],
    "second function in the run": ['function g() { return "{" }\nfunction f() { return g() + "x" }', "{x"],
    "after a JSDoc `{@link}` holding a URL": ['/** See {@link https://a.b/c} for details. */\nfunction f() { return "a { b" }', "a { b"],
    "after a comment naming both braces": ['/*\n * Emits "{" first,\n * then the } line.\n */\nfunction f() { return "{" }', "{"],
    "after a string whose braces pair": ['const K = "a {} b"\nfunction f() { return "{" }', "{"],
    "beside a function returning markup": ['function m(a) { return <p class="x">hi ${a}</p> }\nfunction f() { return "{" }', "{"],
    "beside a display-text literal": ['"Hello ${f("q")} it\'s"\nfunction f() { return "{" }', "{"],
    "beside a server function with SQL": ['server function k() { return ?{`select 1 as a`}.all() }\nfunction f() { return "a { b" }', "a { b"],
    "CRLF": ['function f() {\r\n  // x\r\n  return "{"\r\n}', "{"],
  };
  for (const [name, [body, want]] of Object.entries(cases)) {
    test(name, () => {
      const source = name.includes("SQL")
        ? program(body).replace("<program>", '<program db="sqlite:./x.db">')
        : program(body);
      const { codes, js } = compile(source);
      expect(codes).toEqual([]);
      expect(run(js, "f", ["q"])).toBe(want);
    });
  }

  for (const [open, close] of [["<page>", "</page>"], ['<channel name="c">', "</channel>"]]) {
    test(`split in a ${open} body; text and spans are exact`, () => {
      const body = '\nfunction f() { return "a { b" }\n';
      const source = `${open}${body}<p>don't</p>${close}`;
      const r = splitBlocks("t.scrml", source);
      expect(r.errors).toEqual([]);
      expect(r.blocks[0].children.map((c) => c.raw)).toEqual([body, "<p>don't</p>"]);
      for (const c of r.blocks[0].children) expect(source.slice(c.span.start, c.span.end)).toBe(c.raw);
    });
  }

  test("at file root the element after the module's function is still split off", () => {
    const r = splitBlocks("m.scrml", 'export function f() { return "a } b" }\n<div>x</div>');
    expect(r.errors).toEqual([]);
    expect(r.blocks.map((b) => b.type)).toEqual(["text", "markup"]);
  });
});

describe("#2334 — what the plain count accepts is still accepted", () => {
  const F = "\nfunction f() { return 1 }";
  const cases = {
    "a quote in a regex of a display literal": '<a> = "xy"\n"Name: ${@a.replace(/"/g, "")}"' + F,
    "a comment with a quoted `{` and a bare `}`": '/*\n * Emits "{" first,\n * then the fields, then the } line.\n */' + F,
    "a regex with a quote and both braces": 'const R = /"[a-z{]+"[}]/' + F,
    "a regex after `:>`": 'type X:enum = { A, B }\nfunction g(x: X, s) {\n  const q = "q"\n  return match x {\n    .A :> /"/.test(s) ? { "k": 1 } : { "k": 2 }\n    .B :> { "k": 3 }\n  }\n}' + F,
    "element prose with apostrophes around braces": "<p>don't { x } isn't</p>" + F,
  };
  for (const [name, body] of Object.entries(cases)) {
    test(name, () => { expect(compile(program(body)).codes).toEqual([]); });
  }
});

describe("#2334 — not certain, so the plain count's error stands", () => {
  const G = '\nfunction g() { return "{" }';
  const F = "\nfunction f(a) { return a }";
  const cases = {
    "a regex with a brace in a template": ['function f(a) {\n  let v = `x ${a.replace(/[{]/g, "")} y`\n  let w = 2\n  return a\n}', "E-CTX-003"],
    "a missing `}`": ['function g() { return "{" }\nfunction f() { if (1) { return "}" }\nfunction h() { return 3 }', "E-CTX-003"],
    "a parameter default": ['function f(x = "{") { return x }', "E-CTX-003"],
    "an unterminated string": ['function f() { return "a { b; }', "E-CTX-003"],
    "template text": ["function f() { return `a { b` }", "E-CTX-003"],
    "a comment": ["function f() { /* { */ return 1 }", "E-CTX-003"],
    "a regex": ["function f(a) { return /[{]/.test(a) }", "E-CTX-003"],
    "a string outside a body": ['const K = "a { b"' + F, "E-CTX-003"],
    // Compiled alone, each of these loses text or fails further on: accepting the
    // file for g's sake would ship that.
    "beside a quote in a regex in a template": ['function f(a) { return `x ${a.replace(/"/g, "")} y` }' + G, "E-CTX-003"],
    "beside an escaped backslash in a template": ["function f() { return `a\\\\b` }" + G, "E-CTX-003"],
    "beside foreign code": ["function f(a) { return _={ a }= }" + G, "E-CTX-003"],
    "beside markup with an apostrophe": ["function f(a) { return <p>don't ${a}</p> }" + G, "E-CTX-003"],
    "beside a comment holding `${}`": ["/* ${}it's */" + F + G, "E-CTX-003"],
  };
  for (const [name, [body, code]] of Object.entries(cases)) {
    test(name, () => { expect(compile(program(body)).codes).toEqual([code]); });
  }

  test("an unbalanced prose brace", () => {
    const codes = (s) => splitBlocks("t.scrml", `<program>\n${s}\n</program>`).errors.map((e) => e.code);
    expect(codes("<div>isn't } it's</div>")).toEqual(["E-CTX-001"]);
    expect(codes('<div>say "}" twice</div>')).toEqual(["E-CTX-001"]);
    expect(codes('<div>function f() { "}" }</div>')).toEqual(["E-CTX-001"]);
  });

  test("explicit `${ … }` contexts whose miscounts cancel out", () => {
    const own = '${ const a = "x".replace(/[{]/, "") }\n<p>x</p>\n${ const b = "x".replace(/[}]/, "") }';
    expect(splitBlocks("t.scrml", `<program>${G}\n${own}\n</program>`).errors.length).toBeGreaterThan(0);
  });
});

test("#2334 — the second reading stays linear (quadratic work would exceed the timeout)", () => {
  const G = 'function g() { return "{" }\n';
  const errs = (s) => splitBlocks("t.scrml", `<program>\n${G}${s}\n</program>`).errors.length;
  const n = 20_000;
  expect(errs(`function f() { ${'x("{");'.repeat(n)} }`)).toBe(0);
  expect(errs('function f(a) { return a / 2 + "}" }\n'.repeat(n))).toBe(0);
  errs("function f() { x = a / b } ".repeat(n));
  errs("function f() { x( }}\n".repeat(n));
  errs("/* {} {} */\n".repeat(n));
}, 20_000);
