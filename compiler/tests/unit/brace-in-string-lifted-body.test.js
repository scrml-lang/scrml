// #2334 (g-impl1-brace-in-string-bare-fn-body-s490) — a bare declaration in a
// `<program>` / `<page>` / `<channel>` body is lifted to a logic context (SPEC
// §40.8), whose content is JavaScript (§7.2). The block splitter counts that
// body's braces itself (`orphanBraceDepth`); a brace inside a string, template,
// regex or comment there is content and must not be counted.
//
// The same counter covers a bare `{` in markup prose, where `don't` opens no
// string: that count is pinned here too.

import { describe, test, expect } from "bun:test";
import { splitBlocks } from "../../src/block-splitter.js";
import { compileScrml } from "../../src/api.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const AFTER = `<p id="after">don't</p>`;

/** Split `body` + a trailing element in a container; the element must survive as its own block. */
function splitBody(body, open = "<program>", close = "</program>") {
  const source = `${open}\n${body}\n${AFTER}\n${close}`;
  const r = splitBlocks("t.scrml", source);
  return { source, codes: r.errors.map((e) => e.code), root: r.blocks[0], blocks: r.blocks };
}

function expectOneRun(body, open, close) {
  const { source, codes, root } = splitBody(body, open, close);
  expect(codes).toEqual([]);
  expect(root.children.map((c) => c.type)).toEqual(["text", "markup", "text"]);
  // Source text and spans are exact.
  expect(root.children[0].raw).toBe(`\n${body}\n`);
  expect(root.children[1].raw).toBe(AFTER);
  for (const c of root.children) {
    expect(source.slice(c.span.start, c.span.end)).toBe(c.raw);
    expect(c.span.line).toBe(source.slice(0, c.span.start).split("\n").length);
  }
}

describe("#2334 — a brace in a literal of a lifted function body", () => {
  const bodies = {
    'open, "…"': 'function f() { return "a { b"; }',
    'close, "…"': 'function f() { return "a } b"; }',
    "open, '…'": "function f() { return 'a { b'; }",
    "close, '…'": "function f() { return 'a } b'; }",
    "escaped quote": 'function f() { return "a \\" { b"; }',
    "escaped backslash before the closing quote": 'function f() { return "{\\\\"; }',
    "the other quote inside": `function f() { return "it's {" + '"}}'; }`,
    "line continuation": 'function f() { return "a \\\n { b"; }',
    "template text": "function f() { return `a { b`; }",
    "template with nested ${…} and a brace string": 'function f(x) { return `a } ${ x ? "{" : `n ${x} }` } {`; }',
    "// comment with an apostrophe": "function f() { // don't {\n  return 1; }",
    "/* */ comment": "function f() { /* it's } \" */ return 1; }",
    "// inside a string": 'function f() { return "http://x/{id"; }',
    "regex class with a quote and a brace": 'function f(s) { return s.replace(/["{]/g, "") }',
    "regex after a control head": "function f(s) { if (s) /['}]/.test(s); return 1 }",
    "division, then a brace string": 'function f(a, b) { return (a + b) / 2 / b + "/ {"; }',
    "?{} SQL": "server function f() { return ?{`select '{' from t`}.all() }",
    "_={ }= foreign code": 'function f() { const x = _={ return "a } b"; }=; return "{"; }',
    "nested function": 'function f() { function g() { return "}" } return g() }',
    "handler object": 'function f() { return { a: "{", b() { return 1 } } }',
    "match arms": 'function f(x) { return match x { .A => "}" .B => "{ {" } }',
    "export": 'export function f() { return "{" }',
    "server function": 'server function f() { return "{" }',
    "fn": 'fn f() { return "}" }',
    "second function in the run": 'function f() { return 1 }\nfunction g() { return "{" }\nfn h() { return "}" }',
    "after a statement": '@x = 1\nfunction f() { return "{" }',
    "CRLF": 'function f() {\r\n  // }\r\n  return "{"\r\n}',
  };
  for (const [name, body] of Object.entries(bodies)) test(name, () => expectOneRun(body));

  for (const tag of ["page", 'channel name="c"']) {
    test(`in a <${tag}> body`, () => {
      expectOneRun('function f() { return "{" }', `<${tag}>`, "</>");
    });
  }

  test("at file root the element after the module's function is still split off", () => {
    const r = splitBlocks("m.scrml", 'export function f() { return "a { b" }\n<div>x</div>');
    expect(r.errors).toEqual([]);
    expect(r.blocks.map((b) => b.type)).toEqual(["text", "markup"]);
  });
});

describe("#2334 — a brace in a one-line string between bodies", () => {
  for (const [name, body] of Object.entries({
    "const initializer, open": 'const OPEN = "a { b"',
    "const initializer, close": "const CLOSE = '}'",
    "array of strings": 'const parts = [\n  "(function () {\\n",\n  "})();"\n]',
    "parameter default": 'function f(x = "{") { return x }',
    "call argument": 'const o = String("{")',
  })) test(name, () => expectOneRun(body));
});

describe("#2334 — markup inside a lifted body stays prose", () => {
  for (const [name, body] of Object.entries({
    "apostrophe before an interpolation": "function f(x) { return <p>don't ${x}</p> }",
    "apostrophes either side of a body's `}`": "function f(a) { if (a) { return <p>don't</p> } return <p>won't</p> }",
    "brace in an attribute value": `function f() { return <p title="a { b">don't</p> }`,
    "brace string in a markup interpolation": `function f() { return <p>it's \${ "}" }</p> }`,
    "void element, then an apostrophe": "function f() { return <p>a<br>don't</> }\nfunction g() { return \"{\" }",
    "arms with an after-`>` body": 'function f(x) { return <match for=T on=x><A> : "a" <_> : "b"</match> }\nfunction g() { return "{" }',
    "less-than is not a tag": 'function f(a, b) { if (a <b && b> 1) { return "}" } return a < b }',
  })) test(name, () => expectOneRun(body));
});

describe("#2334 — prose braces keep their count", () => {
  test("`don't { x } isn't` in an element: the apostrophes open no string", () => {
    // A string-aware count would read `'t { x } isn'` / `'t } it'` as literals.
    for (const text of ["don't { x } isn't", "don't { it's } ok", "function f() { don't } isn't it"]) {
      const { codes, root } = splitBody(`<div>${text}</div>`);
      expect(codes).toEqual([]);
      expect(root.children[1].children.map((c) => c.raw)).toEqual([text]);
    }
  });

  test("an unbalanced prose brace is still reported where it was", () => {
    expect(splitBody("<div>isn't } it's</div>").codes).toEqual(["E-CTX-001"]);
    expect(splitBody('<div>say "}" twice</div>').codes).toEqual(["E-CTX-001"]);
    expect(splitBody("<div>don't { it's</div>").codes).toContain("E-CTX-003");
    // The head of the run looks like a declaration, but an element body is prose.
    expect(splitBody('<div>function f() { "}" }</div>').codes).toEqual(["E-CTX-001"]);
  });
});

describe("#2334 — malformed input", () => {
  test("an unterminated string is still an unclosed / stray brace, not a swallowed file", () => {
    expect(splitBody('function f() { return "a { b; }').codes).toEqual(["E-CTX-003"]);
    expect(splitBody('function f() { return "a } b; }').codes).toEqual(["E-CTX-001"]);
    const ok = splitBody('function f() { return "a b; }');
    expect(ok.codes).toEqual([]);
    expect(ok.root.children[1].raw).toBe(AFTER);
  });

  test("an unterminated template or comment falls back to counting every brace", () => {
    expect(splitBody("function f() { return `a b; }").codes).toEqual([]);
    expect(splitBody("function f() { /* a b; }").codes).toEqual([]);
  });

  test("a genuinely missing `}` is reported", () => {
    expect(splitBody('function f() { return "x"').codes).toEqual(["E-CTX-003"]);
  });

  test("the scan is linear (quadratic work would exceed the test timeout)", () => {
    const n = 100_000;
    expect(splitBody(`function f() { ${'x("{");'.repeat(n)} }`).codes).toEqual([]);
    expect(splitBody('function f() { return "{" }\n'.repeat(n / 10)).codes).toEqual([]);
    splitBody("function f() { x( }}\n".repeat(n / 10));
    splitBody(`const a = "${'\\"'.repeat(n)}`);
  }, 20_000);
});

describe("#2334 — end to end", () => {
  test("the emitted functions return the authored strings", () => {
    const dir = mkdtempSync(join(tmpdir(), "s2334-"));
    try {
      const file = join(dir, "app.scrml");
      writeFileSync(file, `<program>

  const OPEN = "(function () {"
  function f() { return "a { b"; }
  function g() { return 'c } d'; }
  function h(x) { /* it's */ return x.replace(/["{]/g, "}"); }

<div>\${f()} \${g()} \${h("{")} \${OPEN}</div>

</program>
`);
      const r = compileScrml({ inputFiles: [file], write: false, outputDir: join(dir, "out"), log() {} });
      expect(r.errors.map((e) => e.code)).toEqual([]);
      const js = [...r.outputs.values()].map((o) => o.clientJs ?? "").join("\n");
      expect(js).toContain('return "a { b"');
      expect(js).toContain('return "c } d"');
      expect(js).toContain('.replace(/["{]/g, "}")');
      expect(js).toContain('"(function () {"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
