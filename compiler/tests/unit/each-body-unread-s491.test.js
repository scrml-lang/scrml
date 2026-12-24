/**
 * each-body-unread-s491.test.js — g-impl1-each-body-splitter-errors-dropped-s491.
 *
 * Several bodies are cut out of the file and split again on their own: an `<each>` body, a
 * `<match>` arm, a component body, a snippet lambda, a `<column :let>` slot, an error-boundary
 * template. The splitter's errors for that second split were dropped, so an element it could not
 * close vanished from the output at exit 0. The reported case: a `{` in a string in a row handler
 * removed the whole list. SPEC §3.2: "An unclosed context at end of file SHALL be a compile error
 * (E-CTX-003)."
 *
 * The rule under test: content lost ⇒ an error at the author's position; nothing lost ⇒ no new error.
 */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { writeFileSync, rmSync, existsSync, mkdtempSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { compileScrml } from "../../src/api.js";

let TMP;
beforeAll(() => { TMP = mkdtempSync(join(tmpdir(), "each-unread-")); });
afterAll(() => { if (TMP && existsSync(TMP)) rmSync(TMP, { recursive: true, force: true }); });

let seq = 0;
function compile(source) {
  const abs = join(TMP, `case-${++seq}.scrml`);
  writeFileSync(abs, source);
  const result = compileScrml({ inputFiles: [abs], outputDir: join(TMP, "dist"), write: false, log: () => {} });
  const errors = (result.errors || []).filter((e) => (e.severity ?? "error") === "error");
  const out = [...(result.outputs || new Map()).values()][0];
  return { errors, codes: errors.map((e) => e.code), js: `${out?.html ?? ""}\n${out?.clientJs ?? ""}` };
}
const at = (e) => { const s = e.span ?? e.tabSpan ?? e.bsSpan; return `${s?.line}:${s?.col}`; };

const PRE = `<program>
<s> = ""
<rows> = [{ id: 1, name: "n" }]
type K:enum = { A, B }
<k>:K = .A
`;
const page = (body) => `${PRE}${body}\n</program>\n`; // body starts on line 6
const btn = (lit) => `<button onclick=\${ @s = ${lit} }>keep</button>`;
const list = (row) => `<ul><each in=@rows as r><li>${row}</li></each></ul>`;

const BRACE_LITERALS = ['"{"', '"}"', "'{'", "'}'", '"a { b"'];

describe("a brace in a string in an <each> row is an error, never a missing list", () => {
  for (const lit of BRACE_LITERALS) {
    test(`onclick=\${ @s = ${lit} }`, () => {
      const r = compile(page(list(btn(lit))));
      expect(r.codes).toContain("E-CTX-003");
      expect(at(r.errors[0])).toBe("6:29"); // the <button>
      expect(r.errors[0].message).toContain("Unclosed 'button'");
      expect(r.errors[0].message).toContain("`<each>` body");
      expect(r.errors[0].message).toContain("\\x7b");
      expect(r.errors[0].message).toContain("\\x7d");
    });
  }

  for (const [name, attr] of [
    ["a { … } handler", 'onclick={ @s = "{" }'],
    ["an expression arrow", 'onclick=${() => @s = "{"}'],
    ["a block arrow", 'onclick=${() => { @s = "{" }}'],
    ["a template slot", 'onclick=${ @s = `${"{" + r.name}` }'],
    ["a class value", 'class=${r.name + "}"}'],
  ]) {
    test(name, () => {
      expect(compile(page(list(`<b ${attr}>keep</b>`))).codes).toContain("E-CTX-003");
    });
  }

  test("the position is right on a later line", () => {
    const r = compile(page(`<ul>\n  <each in=@rows as r>\n    <li>\n      ${btn('"{"')}\n    </li>\n  </each>\n</ul>`));
    expect(r.errors.map(at)).toEqual(["9:7", "8:5"]);
  });

  test("the escape the message names compiles and keeps the list", () => {
    const r = compile(page(list(btn('"\\x7b"'))));
    expect(r.codes).toEqual([]);
    expect(r.js).toContain('createTextNode("keep")');
  });
});

describe("the same loss in every enclosing body", () => {
  const each = list(btn('"{"'));
  for (const [name, body] of [
    ["<empty>", `<ul><each in=@rows as r><li>a</li><empty><li>${btn('"{"')}</li></empty></each></ul>`],
    ["an each in an each", `<div><each in=@rows as q><div>${each}</div></each></div>`],
    ["an each in a <match> arm", `<match for=K on=@k><A>${each}</><B><i>z</i></></match>`],
    ["an each in an engine state", `<engine for=K initial=.A><A rule=.B>${each}</><B><i>z</i></></>`],
    ["an each in an if= element", `<div if=(@s == "")>${each}</div>`],
    ["an each in slot content", `const Card = <div>\${children}</div>\n<Card>${each}</Card>`],
    ["an interpolation in a <match> arm", '<match for=K on=@k><A><b>${"a { b"}keep</b></><B><i>z</i></></match>'],
    ["a <match> arm that holds a component", "const Card = <u>c</u>\n<match for=K on=@k><A><Card/><b>a { keep</b></><B><i>z</i></></match>"],
  ]) {
    test(name, () => { expect(compile(page(body)).codes).toContain("E-CTX-003"); });
  }

  test("an each in a component body", () => {
    const r = compile(page(`const Card = <div>${each}</div>\n<Card/>`));
    expect(r.codes).toContain("E-COMPONENT-021");
    expect(r.errors.find((e) => e.code === "E-COMPONENT-021").message).toContain("Unclosed 'button'");
  });
});

describe("other bodies that are split on their own", () => {
  const BAD = "<div>keep<b>x</div>";
  const GOOD = "<div>keep<b>x</b></div>";
  const shapes = {
    snippet: (m) => page(`const Card = <div props={ foot: snippet(v: string) }>\${render foot("q")}</div>\n<Card foot={ (v) => ${m} }/>`),
    column: (m) => `<program>\n\${ import { tableFor } from 'scrml:data' }\ntype R:struct = { id: number, name: string }\n<rs>: R[] = []\n<tableFor for=R rows=@rs><column field="name" :let={(row) => ${m}}/></tableFor>\n</program>\n`,
    fallback: (m) => page(`type E:enum = { Bad(m: string), Z }\nfunction g()! E { fail E.Bad("m") }\n<errorBoundary fallback={${m}}><p>\${g()}</p></errorBoundary>`),
    renders: (m) => page(`type E:enum = { Bad(m: string) renders ${m} }\nfunction g()! E { fail E.Bad("m") }\n<errorBoundary><p>\${g()}</p></errorBoundary>`),
  };
  const line = { snippet: 7, column: 5, fallback: 8, renders: 6 };
  for (const k of Object.keys(shapes)) {
    test(`${k}: an unclosed element is reported once, at its site`, () => {
      const r = compile(shapes[k](BAD));
      expect(r.codes).toEqual(["E-CTX-001"]);
      expect(r.errors[0].message).toContain("tries to close '<b>'");
      expect(at(r.errors[0]).split(":")[0]).toBe(String(line[k]));
    });
    test(`${k}: the closed twin compiles and is emitted`, () => {
      const r = compile(shapes[k](GOOD));
      expect(r.codes).toEqual([]);
      expect(r.js).toContain("keep");
    });
    test(`${k}: the text form the brace advice names compiles`, () => {
      const r = compile(shapes[k]('<div>${"\\x7b"}<b>keep</b></div>'));
      expect(r.codes).toEqual([]);
      expect(r.js).toContain("keep");
    });
  }
});

describe("tags swallowed by an unclosed `{` in a body", () => {
  test("an <each> body: error at the brace", () => {
    const r = compile(page("<div><each in=@rows as r>a { b <b>x</b></each></div>"));
    expect(r.codes).toEqual(["E-CTX-003"]);
    expect(at(r.errors[0])).toBe("6:28");
    expect(r.errors[0].message).toContain("Unclosed '{'");
  });
  test("no tag after the brace: nothing is lost, no error", () => {
    const r = compile(page("<div><each in=@rows as r><b>x</b> a { b</each></div>"));
    expect(r.codes).toEqual([]);
  });
});

describe("nothing lost ⇒ still accepted", () => {
  for (const [name, row] of [
    ["a balanced pair in a string", btn('"{}"')],
    ["a brace in a call argument", '<b onclick=f("{")>keep</b>'],
    ["a brace in an if= condition", '<b if=(r.name != "{")>keep</b>'],
    ["a brace in an interpolation", '<b>${r.name + "}"}</b>keep'],
    ["a brace in a quoted attribute", '<b title="{">keep</b>'],
    ["a stray } in text", "a } keep"],
    ["a mismatched closer that recovers", "<b>keep</i>"],
  ]) {
    test(name, () => {
      const r = compile(page(`function f(a) { @s = a }\n${list(row)}`));
      expect(r.codes).toEqual([]);
      expect(r.js).toContain("keep");
    });
  }

  test("a lone { in the text of a <match> arm, which the native parser reads", () => {
    const r = compile(page("<match for=K on=@k><A><p>a { keep</p></><B><i>z</i></></match>"));
    expect(r.codes).toEqual([]);
    expect(r.js).toContain("a { keep");
  });

  test("the escape works in a <match> arm interpolation", () => {
    const r = compile(page('<match for=K on=@k><A><b>${"a \\x7b b"}keep</b></><B><i>z</i></></match>'));
    expect(r.codes).toEqual([]);
    expect(r.js).toContain("keep");
  });

  test("a refused <script> in a row is reported once, with its own code", () => {
    expect(compile(page(list("<script>x</script>"))).codes).toEqual(["E-SCRIPT-001"]);
  });
});

// PR #2432 r1 — an arm is judged by the parse codegen lowers (`bareArmBodyRoute`): the ast-builder's
// own, a splitter re-parse, or the native parser. They lose different things.
describe("a <match> arm: refused only when the parse codegen lowers has lost content", () => {
  const armPage = (body) => page(`function f(a) { @s = a }\nconst Card = <u>c</u>\n<match for=K on=@k><A>${body}</><B><i>z</i></></match>`);

  // Correct programs. `out` is what the arm must still emit.
  for (const [name, body, out] of [
    ["a component only in a comment, a string interpolation", '<!-- <X/> --><p>${"a { b"}keep</p>', "a { bkeep"],
    ["a custom element that starts with md-", "<md-icon>x</md-icon><p>a { keep</p>", "a { keep"],
    ["a component-like quoted attribute", '<p title="<Name >">a { keep</p>', "a { keep"],
    ["a lone { and then a balanced pair, an empty element last", "<p>keep { b</p> } <b></b>", "keep { b"],
    ["a tag in a /* */ comment", "/* <form> */<p>keep</p>", "keep"],
    ["plain HTML after a lone {, next to a component", '<Card/> a { <b class="x">keep</b><br/>', '<b class=\\"x\\">keep</b>'],
    ["plain HTML after a lone {, <each> in a comment", "<!-- <each> -->a { <b>keep</b>", "<b>keep</b>"],
    ["an <svg> after a lone {", '<p>a { b</p><svg viewBox="0 0 1 1"><path d="keep"/></svg>', '<path d=\\"keep\\"/>'],
    ["an inferred closer after a lone {", "<p>a { keep</>", "a { keep"],
    ["the text form the message names", '<p>#${"\\x7b"} keep</p><i>keep2</i>', "#{ keep</p><i>keep2"],
    ["the text form, next to a component", '<Card/><p>#${"\\x7b"} keep</p><i>keep2</i>', "keep</p><i>keep2"],
  ]) {
    test(`accepted: ${name}`, () => {
      const r = compile(armPage(body));
      expect(r.codes).toEqual([]);
      expect(r.js).toContain(out);
    });
  }

  // Each of these compiled at exit 0 with the text, an element or an interpolation missing.
  for (const [name, body, what] of [
    ["a component in a comment, a lone { in text", "<i>one</i><!-- was <Card/> --><p>two { b</p>", "'p'"],
    ["a component in a comment, a handler", '<i>one</i><!-- was <Card/> --><button onclick=${() => f("{")}>keep</button>', "'button'"],
    ["an <md> in a comment", "<i>one</i><!-- <md> --><p>two { b</p>", "'p'"],
    ["an <each> in a comment", "<i>one</i><!-- <each> --><p>two { b</p>", "'p'"],
    ["an unrelated } later in the arm", '<p>${"a { b"}keep</p><button onclick=f("}")>x</button>', "'p'"],
    ["an interpolation outside every element", '${"a { b"}keep', "'${'"],
    ["an unclosed #{ outside every element", "keep #{ keep2", "'#{'"],
    ["an unclosed #{ in an element", "<p>keep #{ x</p>", "'p'"],
    ["an interpolation after a lone {", "<p>a { b ${@s}</p>", "'{'"],
    ["a handler after a lone {", "<p>a { b</p><button onclick=f(1)>x</button>", "'{'"],
    ["a component next to a lone {", "<p><Card/> a { b</p>", "'p'"],
  ]) {
    test(`refused: ${name}`, () => {
      const r = compile(armPage(body));
      expect(r.codes[0]).toBe("E-CTX-003");
      expect(r.errors[0].message).toContain(`Unclosed ${what}`);
      expect(r.errors[0].message).toContain("`<A>` arm body");
      expect(at(r.errors[0]).split(":")[0]).toBe("8");
    });
  }

  test("refused: a lowercase <formfor>, which codegen reads as <formFor>", () => {
    const form = (tail) => `<program>\n\${ import { formFor } from 'scrml:data' }\ntype R:struct = { name: string }\ntype K:enum = { A, B }\n<k>:K = .A\nfunction save(r) { @k = .B }\n<match for=K on=@k><A><formfor for=R onsubmit=save(@r)/>${tail}</><B><i>z</i></></match>\n</program>\n`;
    expect(compile(form("<p>two { b</p>")).errors.some((e) => e.code === "E-CTX-003" && e.message.includes("`<A>` arm body"))).toBe(true);
    expect(compile(form("<p>two</p>")).errors.some((e) => e.code === "E-CTX-003")).toBe(false);
  });

  test("the message gives the string form and the text form, and blames neither", () => {
    for (const body of ["<p>keep #{ x</p>", '<Card/><p>he said "a { b"</p><i title=${@s}>x</i>', '<p>${"a { b"}keep</p>']) {
      const m = compile(armPage(body)).errors[0].message;
      expect(m).toContain('in a string as `\\x7b` or `\\x7d`, and in text as `${"\\x7b"}` or `${"\\x7d"}`');
      expect(m).not.toContain("A string in this body");
    }
  });

  test("no brace in the body, no brace advice", () => {
    const r = compile(page("<div><each in=@rows as r><p>keep</each></div>"));
    expect(r.codes.length).toBeGreaterThan(0);
    expect(r.errors[0].message).not.toContain("\\x7b");
  });
});
