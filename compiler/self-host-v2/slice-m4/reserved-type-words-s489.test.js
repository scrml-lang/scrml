// reserved-type-words-s489.test.js — lane s489-reserve-struct: the built-in type words `struct`, `int`, `number`,
// `string` and `bool` are reserved (§4.15, E-NAME-COLLIDES-RESERVED).
//
// Rulings (scrml-support/user-voice-scrml.md "### ⭐ RULED — reserve `struct` (S489, 2026-12-18)"):
//   ruling:user-voice-scrml.md-S489-reserve-struct — owner verbatim "reserve struct, per your rec": `struct` is
//     reserved — added to §4.15's reserved list (E-NAME-COLLIDES-RESERVED, compared lowercase per §24.4) for
//     declarations, cells and components, and refused as a `type` name.
//   ruling:user-voice-scrml.md-S489-reserve-int — owner verbatim "int too, same rule".
//   ruling:user-voice-scrml.md-S489-reserve-number-string-bool — owner verbatim "number, string and bool too, same rule".
//   NOT ruled: any other built-in type name (`boolean`, `integer`, …) — pinned below as unchanged.
// SPEC §4.15 (Amendment S489). Sites: analyze.scrml `reservedTypeWord` (through `reservedElementName`, used by
// `userDeclStub` and `programFields`), `reservedTypeNames` (a `type` declaration), the import check in `linkage`.
// A child field (S480 rule) and an attribute are not covered. Every refusal here is red on base (origin/main 36b094c81).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const R = "E-NAME-COLLIDES-RESERVED";
const errsOf = (files) => frontEnd(mods, files, ENTRY).diags.filter((d) => d.severity === "Error");
const errs = (src) => errsOf([{ path: ENTRY, src }]);
const codes = (src) => errs(src).map((d) => d.code);
const P = (body) => `<program>\n${body}\n<p>hi</p>\n</program>\n`;
const WORDS = ["struct", "int", "number", "string", "bool"];
// a type other than the word (`<number:number=1/>` would also name the refused declaration as its own type)
const other = (w) => (w.toLowerCase() === "number" ? "int" : "number");
const lib = (src) => ({ path: "lib.scrml", src });

// one refusal, at `at`, whose message names the word and §4.15
const refusedAt = (src, at, word) => {
  const r = errs(src);
  expect(r.map((d) => d.code)).toEqual([R]);
  expect(r[0].span.start).toBe(src.indexOf(at));
  expect(r[0].message).toContain("`" + word.toLowerCase() + "`");
  expect(r[0].message).toContain("§4.15");
};

describe("a user declaration named with a reserved type word is E-NAME-COLLIDES-RESERVED (compared lowercase)", () => {
  for (const w of WORDS) {
    for (const n of [w, w[0].toUpperCase() + w.slice(1), w.toUpperCase()]) {
      test(`\`<${n} a:int=1/>\` at file scope, exported, and in a \`<program>\` body`, () => {
        refusedAt(`<${n} a:int=1/>\n<program>\n<p>hi</p>\n</program>\n`, `<${n} `, w);
        refusedAt(`export <${n} a:int=1/>\n<program>\n<p>hi</p>\n</program>\n`, `<${n} `, w);
        refusedAt(P(`<${n} a:int=1/>`), `<${n} `, w);
      });
    }
  }
});

describe("a cell named with a reserved type word is E-NAME-COLLIDES-RESERVED (compared lowercase)", () => {
  for (const w of WORDS) {
    for (const n of [w, w[0].toUpperCase() + w.slice(1)]) {
      test(`\`${n}\`: a file-scope cell, a program cell (bare and \`let\`), a \`<page>\` cell`, () => {
        refusedAt(`<${n}:${other(n)}=1/>\n<program>\n<p>hi</p>\n</program>\n`, `<${n}:`, w);
        refusedAt(P(`<${n}:${other(n)}=1/>`), `<${n}:`, w);
        refusedAt(P(`let <${n}:${other(n)}=1/>`), `<${n}:`, w);
        refusedAt(`<program>\n<page>\nlet <${n}:${other(n)}=1/>\n</page>\n</program>\n`, `<${n}:`, w);
      });
    }
  }
  test("the cell message says what the word is: the `:struct` marker, or a built-in type", () => {
    expect(errs(P("<struct:number=1/>"))[0].message).toContain("declaration marker");
    expect(errs(P("<int:number=1/>"))[0].message).toContain("`int` is a built-in type");
  });
});

describe("a `type` named with a reserved type word is E-NAME-COLLIDES-RESERVED (as written)", () => {
  for (const w of WORDS) {
    test(`\`type ${w}\`: an enum, a struct, an alias; at file scope, in a \`<program>\` body, in a logic block`, () => {
      refusedAt(`type ${w}:enum = { A, B }\n<program>\n<p>hi</p>\n</program>\n`, `type ${w}`, w);
      refusedAt(`type ${w}:struct = { a: number }\n<program>\n<p>hi</p>\n</program>\n`, `type ${w}`, w);
      refusedAt(`\${ type ${w} = ${other(w)}; }\n<program>\n<p>hi</p>\n</program>\n`, `type ${w}`, w);
      refusedAt(P(`type ${w}:enum = { A, B }`), `type ${w}`, w);
      refusedAt(`\${ type ${w}:enum = { A, B } }\n<program>\n<p>hi</p>\n</program>\n`, `type ${w}`, w);
    });
  }
  test("`type int:enum` is no longer accepted-and-ignored: refused at the declaration", () => {
    const r = errs(`type int:enum = { A, B }\n<x:int=.A/>\n<program>\n<p>hi</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toContain(R);
    const d = r.find((x) => x.code === R);
    expect(d.span.start).toBe(0);
  });
  test("a capitalised type name (`type Struct`, `type Int`, `type Number`, `type String`, `type Bool`) is not reserved", () => {
    for (const w of WORDS) {
      const n = w[0].toUpperCase() + w.slice(1);
      expect(codes(`type ${n}:enum = { A, B }\n<program>\n<p>hi</p>\n</program>\n`)).toEqual([]);
    }
  });
});

describe("an import binding a reserved type word is E-NAME-COLLIDES-RESERVED at the import", () => {
  for (const w of WORDS) {
    test(`\`import { Foo as ${w} }\` (a type), \`import { card as ${w} }\` (a declaration)`, () => {
      const a = `<program>\n\${ import { Foo as ${w} } from './lib.scrml'; }\n<p>hi</p>\n</program>\n`;
      const ra = errsOf([lib("${ export type Foo:enum = { A, B } }\n"), { path: ENTRY, src: a }]);
      expect(ra.map((d) => d.code)).toEqual([R]);
      expect(ra[0].file).toBe(ENTRY);
      expect(ra[0].span.start).toBe(a.indexOf(`Foo as ${w}`));
      expect(ra[0].message).toContain(`import { Foo as ${w} }`);
      const b = `<program>\n\${ import { card as ${w} } from './lib.scrml'; }\n<p>hi</p>\n</program>\n`;
      const rb = errsOf([lib("export <card a:int=1/>\n"), { path: ENTRY, src: b }]);
      expect(rb.map((d) => d.code)).toEqual([R]);
      expect(rb[0].file).toBe(ENTRY);
    });
  }
  test("a declaration imported under a capitalised word (`as Struct`, `as Int`) is refused too (compared lowercase)", () => {
    for (const n of ["Struct", "Int", "String"]) {
      const b = `<program>\n\${ import { card as ${n} } from './lib.scrml'; }\n<p>hi</p>\n</program>\n`;
      expect(errsOf([lib("export <card a:int=1/>\n"), { path: ENTRY, src: b }]).map((d) => d.code)).toEqual([R]);
    }
  });
  test("a type imported under a capitalised word (`as Struct`) is not (type names are case-sensitive)", () => {
    const a = `<program>\n\${ import { Foo as Struct } from './lib.scrml'; }\n<p>hi</p>\n</program>\n`;
    expect(errsOf([lib("${ export type Foo:enum = { A, B } }\n"), { path: ENTRY, src: a }])).toEqual([]);
  });
  test("a function or a namespace bound under the word is not a type: not covered (unchanged)", () => {
    const f = `<program>\n\${ import { foo as int } from './lib.scrml'; }\n<p>hi</p>\n</program>\n`;
    expect(errsOf([lib("${ export function foo() { return 1; } }\n"), { path: ENTRY, src: f }])).toEqual([]);
    const n = `<program>\n\${ import * as struct from './lib.scrml'; }\n<p>hi</p>\n</program>\n`;
    expect(errsOf([lib("${ export type Foo:enum = { A, B } }\n"), { path: ENTRY, src: n }])).toEqual([]);
  });
});

describe("not covered (unchanged): child fields (S480 rule), attributes, other built-in type names", () => {
  test("a child field named with a word (`<card:struct><struct:int=1/></card>`, read `@card.struct`) compiles", () => {
    for (const w of WORDS) {
      expect(codes(`<card:struct>\n<${w}:number=1/>\n</card>\n<program>\n<p>\${@card.${w}}</p>\n</program>\n`)).toEqual([]);
      expect(codes(`<card t:string="x">\n<${w}:number=1/>\n</>\nrenders <p>\${t}</p>\n<program>\n<card/>\n</program>\n`)).toEqual([]);
    }
  });
  test("an attribute named `string` compiles", () => {
    expect(codes(`<card string:number=1>\n</>\nrenders <p>hi</p>\n<program>\n<card/>\n</program>\n`)).toEqual([]);
  });
  test("`boolean` / `integer` (not ruled) stay usable as a cell and a type name", () => {
    expect(codes(P("<boolean:number=1/>"))).toEqual([]);
    expect(codes(`type boolean:enum = { A }\n<program>\n<p>hi</p>\n</program>\n`)).toEqual([]);
    expect(codes(P("<integer:number=1/>"))).toEqual([]);
  });
  test("the reserved structural-element names keep their own message", () => {
    const r = errs(P("let <engine:int=3/>"));
    expect(r.map((d) => d.code)).toEqual([R]);
    expect(r[0].message).toContain("structural-element");
  });
});
