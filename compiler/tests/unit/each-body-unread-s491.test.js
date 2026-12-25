/**
 * each-body-unread-s491.test.js — g-impl1-each-body-splitter-errors-dropped-s491.
 *
 * Several bodies are cut out of the file and split again on their own: an `<each>` body, a component
 * body, a snippet lambda, a `<column :let>` slot, an error-boundary template. (A `<match>` arm body is
 * too, and is not covered: g-match-arm-content-silently-lost-s491.) The splitter's errors for that
 * second split were dropped, so an element it could not close vanished from the output at exit 0. The
 * reported case: a `{` in a string in a row handler removed the whole list. SPEC §3.2: "An unclosed context at end of file SHALL be a compile error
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

  test("a refused <script> in a row is reported once, with its own code", () => {
    expect(compile(page(list("<script>x</script>"))).codes).toEqual(["E-SCRIPT-001"]);
  });
});

describe("an interpolation after a lone { in a row is still an interpolation", () => {
  const rows = {
    "text on both sides": ["a { ${r.name} b", ["a { ", " b"], "r.name"],
    "nothing else": ["{ ${r.name}", ["{ "], "r.name"],
    "a comment that holds a tag": ["T { <!-- <b> --> ${r.id}: x", ["T { ", ": x"], "r.id"],
  };
  const frames = {
    row: (each) => page(each),
    "row in a <match> arm": (each) => page(`<match for=K on=@k><A>${each}</><B><i>z</i></></match>`),
    "row in a component": (each) => page(`const Card = ${each}\n<Card/>`),
  };
  for (const [name, [row, texts, value]] of Object.entries(rows)) {
    for (const [where, frame] of Object.entries(frames)) {
      test(`${name}, ${where}: accepted and complete`, () => {
        const r = compile(frame(`<div><each in=@rows as r>${row}</each></div>`));
        expect(r.codes).toEqual([]);
        for (const t of texts) expect(r.js).toContain(`createTextNode(${JSON.stringify(t)})`);
        expect(r.js).toContain(`String(${value})`);
      });
    }
  }

  test("inside an element the { keeps it open and the row is lost: refused", () => {
    expect(compile(page("<div><each in=@rows as r><li>a { ${r.name}</li></each></div>")).codes).toContain("E-CTX-003");
  });
});

describe("the brace advice", () => {
  test("gives the string form and the text form, and blames neither", () => {
    for (const row of [btn('"{"'), '<b title=${ "a { b" }>keep</b>', 'a { b ${r.name}<b>keep</b>']) {
      const m = compile(page(list(row))).errors[0].message;
      expect(m).toContain('in a string as `\\x7b` or `\\x7d`, and in text as `${"\\x7b"}` or `${"\\x7d"}`');
      expect(m).not.toContain("A string in this body");
    }
  });

  test("the text form compiles in a row", () => {
    const r = compile(page(list('${"\\x7b"}<b>keep</b>')));
    expect(r.codes).toEqual([]);
    expect(r.js).toContain('createTextNode("keep")');
  });

  test("no brace in the body, no brace advice", () => {
    const r = compile(page("<div><each in=@rows as r><p>keep</each></div>"));
    expect(r.codes.length).toBeGreaterThan(0);
    expect(r.errors[0].message).not.toContain("\\x7b");
  });
});
