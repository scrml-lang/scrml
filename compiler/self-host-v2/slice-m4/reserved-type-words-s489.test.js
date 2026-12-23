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

// s489-reserve-fu (#2342 review L1/L2): parse.scrml `reservedDeclName` (which does not fence the body of a
// declaration analyze refuses whole) lacked the five words, so `<int a:int=1><zzz/></>` gave TWO reports (the
// fenced child's E-PARSE-DECL-BODY / E-DECL-STATE-CHILD / E-COMPONENT-ENGINE-SCOPE, then the refusal) where
// `<theme …>` gives one. Each case below is exactly one E-NAME-COLLIDES-RESERVED, at the opener.
describe("a reserved-word declaration with a body is refused whole: one report, as `<theme …>`", () => {
  const F = (b) => `${b}\n<program>\n<p>hi</p>\n</program>\n`;
  const one = (src, word) => {
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([R]);
    expect(r[0].span.start).toBe(src.indexOf("<" + word));
  };
  for (const w of WORDS) {
    test(`\`<${w} a:int=1>\` holding \`<zzz/>\`, \`<Zzz/>\`, \`<engine/>\`, \`<slot/>\``, () => {
      for (const c of ["<zzz/>", "<Zzz/>", "<engine/>", "<slot/>"]) one(F(`<${w} a:int=1>\n${c}\n</>`), w);
    });
  }
  test("`<int a:int=1><slot/></>`, `<int:number><Zzz/></>`, `<string:struct><slot/></>` (L2)", () => {
    one(F("<int a:int=1>\n<slot/>\n</>"), "int");
    one(F("<int:number>\n<Zzz/>\n</>"), "int");
    one(F("<string:struct>\n<slot/>\n</>"), "string");
  });
  test("a capitalised spelling is refused whole too (compared lowercase): `<Int a:int=1><zzz/></>`", () => {
    one(F("<Int a:int=1>\n<zzz/>\n</>"), "Int");
    one(F("<Struct a:int=1>\n<Zzz/>\n</>"), "Struct");
  });
  test("the control: `<theme a:int=1><zzz/></>` is one report", () => {
    expect(errs(F("<theme a:int=1>\n<zzz/>\n</>")).map((d) => d.code)).toEqual([R]);
  });
});

// The two lists are copies (parse does not import analyze): read both sources and require them equal, so a word
// added to one cannot drift from the other again.
describe("parse.scrml `reservedDeclName` == analyze.scrml `reservedElementName` (+ `reservedTypeWord`)", () => {
  test("the same names, compared lowercase", () => {
    const { readFileSync } = require("node:fs");
    const { join } = require("node:path");
    const dir = join(import.meta.dir, "..");
    const parse = readFileSync(join(dir, "parse.scrml"), "utf8");
    const analyze = readFileSync(join(dir, "analyze.scrml"), "utf8");
    const pm = parse.match(/fn reservedDeclName\(name: string\) -> boolean \{\s*return \[([^\]]*)\]\.indexOf\(name\.toLowerCase\(\)\) >= 0;/);
    expect(pm).not.toBeNull();
    const fromParse = [...pm[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
    const em = analyze.match(/fn reservedElementName\(name: string\) -> boolean \{([\s\S]*?)\n    \}\n/);
    expect(em).not.toBeNull();
    expect(em[1]).toContain("_              :> reservedTypeWord(name)");
    const arms = [...em[1].matchAll(/"([^"]+)"\s*:> true/g)].map((m) => m[1]);
    const tm = analyze.match(/fn reservedTypeWord\(name: string\) -> boolean \{([\s\S]*?)\n    \}\n/);
    expect(tm).not.toBeNull();
    const words = [...tm[1].matchAll(/t == "([^"]+)"/g)].map((m) => m[1]);
    // s490: `promise` joins the tail (§4.15 S490 bullet; slice-m4/analyze-rulings-log-s490.test.js)
    expect(words.sort()).toEqual([...WORDS, "promise"].sort());
    const fromAnalyze = arms.concat(words).sort();
    expect(fromParse).toEqual(fromAnalyze);
    for (const n of fromParse) expect(n).toBe(n.toLowerCase());
  });
});

// s489-reserve-fu — ruling:user-voice-scrml.md-S489-reserve-reexports (owner verbatim "refuse re-exports"): a
// named re-export that exports one of the five names is E-NAME-COLLIDES-RESERVED at the RE-EXPORTER, by the
// import rule (a type as written, a declaration compared lowercase). Red on #2342's head (accepted there).
describe("a re-export binding a reserved type word is E-NAME-COLLIDES-RESERVED at the re-exporter", () => {
  const MID = "mid.scrml";
  const mid = (src) => ({ path: MID, src });
  const app = { path: ENTRY, src: "<program>\n<p>hi</p>\n</program>\n" };
  const libType = lib("${ export type Foo:enum = { A, B } }\n");
  const libDecl = lib("export <card a:int=1/>\n");
  const reAt = (files, src, at) => {
    const r = errsOf(files);
    expect(r.map((d) => d.code)).toEqual([R]);
    expect(r[0].file).toBe(MID);
    expect(r[0].span.start).toBe(src.indexOf(at));
    return r[0];
  };
  for (const w of WORDS) {
    test(`\`export { Foo as ${w} } from\` (a type), \`export { card as ${w} } from\` (a declaration)`, () => {
      const a = `\${ export { Foo as ${w} } from './lib.scrml'; }\n`;
      const d = reAt([libType, mid(a), app], a, `Foo as ${w}`);
      expect(d.message).toContain(`export { Foo as ${w} } from "./lib.scrml"`);
      expect(d.message).toContain("§4.15");
      const b = `\${ export { card as ${w} } from './lib.scrml'; }\n`;
      reAt([libDecl, mid(b), app], b, `card as ${w}`);
    });
  }
  test("a declaration re-exported under a capitalised word (`as Struct`, `as String`) is refused (compared lowercase)", () => {
    for (const n of ["Struct", "Int", "String"]) {
      const b = `\${ export { card as ${n} } from './lib.scrml'; }\n`;
      reAt([libDecl, mid(b), app], b, `card as ${n}`);
    }
  });
  test("an unaliased re-export of a reserved name (`export { Int } from`) is refused at the re-exporter too", () => {
    // lib's own `<Int …>` is refused where it is declared; the re-export is a second binding, refused in its file
    const b = "${ export { Int } from './lib.scrml'; }\n";
    const r = errsOf([lib("export <Int a:int=1/>\n"), mid(b), app]);
    expect(r.map((d) => d.code + "@" + d.file).sort()).toEqual([R + "@lib.scrml", R + "@" + MID]);
    expect(r.find((d) => d.file === MID).span.start).toBe(b.indexOf("Int }"));
  });
  test("a type re-exported under a capitalised word (`as Int`) is not (type names are case-sensitive)", () => {
    expect(errsOf([libType, mid("${ export { Foo as Int } from './lib.scrml'; }\n"), app])).toEqual([]);
  });
  test("a function re-exported as `int` is not a type: not covered", () => {
    expect(errsOf([lib("${ export function foo() { return 1; } }\n"), mid("${ export { foo as int } from './lib.scrml'; }\n"), app])).toEqual([]);
  });
  test("aliased at the importer (`import { int as Bar }`), only the re-exporter is refused", () => {
    const a = "${ export { Foo as int } from './lib.scrml'; }\n";
    const imp = { path: ENTRY, src: "<program>\n${ import { int as Bar } from './mid.scrml'; }\n<x:Bar=.A/>\n<p>hi</p>\n</program>\n" };
    expect(errsOf([libType, mid(a), imp]).map((d) => d.code + "@" + d.file)).toEqual([R + "@" + MID]);
  });
  test("`export *` adds no rule: a reserved name reaches an importer only by binding it, refused there", () => {
    const star = mid("${ export * from './lib.scrml'; }\n");
    expect(errsOf([libType, star, app])).toEqual([]);
    const imp = { path: ENTRY, src: "<program>\n${ import { Foo as bool } from './mid.scrml'; }\n<p>hi</p>\n</program>\n" };
    expect(errsOf([libType, star, imp]).map((d) => d.code + "@" + d.file)).toEqual([R + "@" + ENTRY]);
  });
  test("a re-export under an ordinary name is unchanged", () => {
    expect(errsOf([libType, mid("${ export { Foo as Kind } from './lib.scrml'; }\n"), app])).toEqual([]);
  });
});
