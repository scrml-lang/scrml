// eq-decl-instance-s489.test.js — lane s489-analyze-f: `==` / `!=` with an operand typed as a user declaration's
// instance (#2339 review, "not this PR": "`@x == .A` compiles against any `:struct` container whenever any enum with
// variant A is in scope (loose `==` variant check)").
//
// SPEC:
//   §45.3   "`==` between incompatible types is a compile error. `0 == false` is E-EQ-001. The type system prevents
//           cross-type comparison before the operator is evaluated."
//   §45.5   "`==` compares two values of the same type" (RULED S469, "Ratify: same type only (Rec)").
//   §66.2.2 "A pure container with neither an own value nor a typed attribute spells its kind explicitly:
//           `<name:struct>…</>`" — its value is the struct of its fields, never an enum.
//   §14.10  a bare variant resolves from the type at its position; `@x` (a struct) gives `.A` none, so the bootstrap
//           resolves it against the one enum in scope that has `A` — and the pair is then that enum with `x`.
//
// Before: analyze.scrml `eqSameType` was silent whenever either side's named type was a user declaration
// ("a shared cell's read can stand for its value, `@mode == .Dark`, §66.19.4"). Since s475-boot-file-scope-own-value
// a declaration's own value is read as its own-value field's type (`resolveAtOf` → `ownFieldOf`), so a read typed
// as the declaration is its instance: it now equals only another instance of the same declaration. Every refusal
// here is red on base (origin/s489-reserve-fu 31875a63b); every control is green on both.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const Q = "E-EQ-001";
const errsOf = (files) => frontEnd(mods, files, ENTRY).diags.filter((d) => d.severity === "Error");
const errs = (src) => errsOf([{ path: ENTRY, src }]);
const codes = (src) => errs(src).map((d) => d.code);
const O = "type Other:enum = { A, B }\n";
const X = "<x:struct>\nlet <n:int=0/>\n</>\n";
const Y = "<y:struct>\nlet <k:int=0/>\n</>\n";
const SW = `<sw label:string="x"/>\n`;
const CARD = `<card t:string="x">\n</>\nrenders <p>\${t}</p>\n`;
// `pre` at file scope, then a program reading `expr` as a condition
const prog = (pre, expr) => `${pre}<program>\n<p>\${${expr} ? "a" : "b"}</p>\n</program>\n`;
const one = (src, expr) => {
  const r = errs(src);
  expect(r.map((d) => d.code)).toEqual([Q]);
  expect(src.slice(r[0].span.start, r[0].span.end)).toBe(expr);
  return r[0].message;
};

describe("a declaration's instance against an enum value is E-EQ-001 (§45.3)", () => {
  test("`@x == .A`, `x` a `:struct` container, `A` a variant of an unrelated enum in scope", () => {
    const m = one(prog(O + X, "@x == .A"), "@x == .A");
    expect(m).toContain("this is an instance of `<x>` with `Other`");
    expect(m).toContain("a declaration's instance is the struct of its fields (§66.2.2)");
    expect(m).toContain("compare a field (`@x.f == …`)");
    expect(m).not.toContain("T.parse");
  });
  test("`@x != .A` and the qualified `@x == Other.A`", () => {
    one(prog(O + X, "@x != .A"), "@x != .A");
    one(prog(O + X, "@x == Other.A"), "@x == Other.A");
  });
  test("reversed: `.A == @x` (the declaration on the right) — the same wording, the field hint names `x`", () => {
    const m = one(prog(O + X, ".A == @x"), ".A == @x");
    expect(m).toContain("this is `Other` with an instance of `<x>`");
    expect(m).toContain("`@x.f == …`");
  });
  test("a `:struct` cell in a `<program>` body", () => {
    one(`${O}<program>\n${X}<p>\${@x == .A ? "a" : "b"}</p>\n</program>\n`, "@x == .A");
  });
  test("a declaration with typed attributes (`<sw label:string=…/>`)", () => {
    expect(one(prog(O + SW, "@sw == .A"), "@sw == .A")).toContain("an instance of `<sw>` with `Other`");
  });
  test("a component instance through its `as=` handle", () => {
    const src = `${O}${CARD}<program>\n<card as=c1/>\n<p>\${@c1 == .A ? "a" : "b"}</p>\n</program>\n`;
    expect(one(src, "@c1 == .A")).toContain("an instance of `<card>` with `Other`");
  });
  test("a declaration imported from another file", () => {
    const lib = { path: "lib.scrml", src: "${ export type Other:enum = { A, B } }\nexport <x:struct>\nlet <n:int=0/>\n</>\n" };
    const src = `<program>\n\${ import { Other, x } from './lib.scrml'; }\n<p>\${@x == .A ? "a" : "b"}</p>\n</program>\n`;
    const r = errsOf([lib, { path: ENTRY, src }]);
    expect(r.map((d) => d.code)).toEqual([Q]);
    expect(r[0].file).toBe(ENTRY);
    expect(r[0].message).toContain("an instance of `<x>` with `Other`");
  });
});

describe("a declaration's instance against another type's value is E-EQ-001", () => {
  test("two different declarations: `@x == @y`", () => {
    expect(one(prog(X + Y, "@x == @y"), "@x == @y")).toContain("this is an instance of `<x>` with an instance of `<y>`");
    expect(one(prog(X + SW, "@sw == @x"), "@sw == @x")).toContain("this is an instance of `<sw>` with an instance of `<x>`");
  });
  test("a declaration against a `type P:struct` value", () => {
    const src = `${X}type P:struct = { n: int }\n<program>\n\${ function f(p: P) -> bool { return @x == p; } }\n<p>\${f({ n: 0 }) ? "a" : "b"}</p>\n</program>\n`;
    expect(one(src, "@x == p")).toContain("an instance of `<x>` with `P`");
  });
  test("a declaration against a primitive keeps E-EQ-001, now in the declaration wording", () => {
    expect(one(prog(X, "@x == 1"), "@x == 1")).toContain("this is an instance of `<x>` with `int`");
    expect(one(prog(SW, '@sw == "s"'), '@sw == "s"')).toContain("this is an instance of `<sw>` with `string`");
  });
});

describe("controls (unchanged): same declaration, own values, fields, enums", () => {
  test("an instance against itself / another instance of the same declaration compiles", () => {
    expect(codes(prog(X, "@x == @x"))).toEqual([]);
    expect(codes(prog(SW, "@sw != @sw"))).toEqual([]);
    expect(codes(`${CARD}<program>\n<card as=c1/>\n<card as=c2/>\n<p>\${@c1 == @c2 ? "a" : "b"}</p>\n</program>\n`)).toEqual([]);
    expect(codes(`<program>\n${X}<p>\${@x == @x ? "a" : "b"}</p>\n</program>\n`)).toEqual([]);
  });
  test("a field of the instance compares as its own type", () => {
    expect(codes(prog(X, "@x.n == 1"))).toEqual([]);
  });
  test("a declaration's own value reads as its type (§66.19.4 `@mode == .Dark`), local and imported", () => {
    expect(codes(prog("type Mode:enum = { Light, Dark }\nexport let <mode:Mode=.Light/>\n", "@mode == .Dark"))).toEqual([]);
    expect(codes(prog("let <cnt:int=7/>\n", "@cnt == 7"))).toEqual([]);
    const lib = { path: "theme.scrml", src: "${ export type Mode:enum = { Light, Dark } }\nexport let <mode:Mode=.Light/>\n" };
    const src = `<program>\n\${ import { Mode, mode } from './theme.scrml'; }\n<p>\${@mode == .Dark ? "a" : "b"}</p>\n</program>\n`;
    expect(errsOf([lib, { path: ENTRY, src }])).toEqual([]);
  });
  test("two different enums keep the generic E-EQ-001 wording (no declaration involved)", () => {
    const src = prog(O + "type Phase:enum = { Idle, Done }\n<m:Phase=.Idle/>\n", "@m == Other.A");
    const m = one(src, "@m == Other.A");
    expect(m).toContain("this is `Phase` with `Other`");
    expect(m).toContain("convert one first");
    expect(m).not.toContain("instance of");
  });
  test("no enum in scope has the variant: E-TYPE-VARIANT, not E-EQ-001", () => {
    expect(codes(prog(X, "@x == .A"))).toEqual(["E-TYPE-VARIANT"]);
  });
});
