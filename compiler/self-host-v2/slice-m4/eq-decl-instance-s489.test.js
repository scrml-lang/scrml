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
    expect(m).toContain("compare a field (`@x.n == …`)");
    expect(m).not.toContain("T.parse");
  });
  test("`@x != .A` and the qualified `@x == Other.A`", () => {
    one(prog(O + X, "@x != .A"), "@x != .A");
    one(prog(O + X, "@x == Other.A"), "@x == Other.A");
  });
  test("reversed: `.A == @x` (the declaration on the right) — the same wording, the field hint names `x`", () => {
    const m = one(prog(O + X, ".A == @x"), ".A == @x");
    expect(m).toContain("this is `Other` with an instance of `<x>`");
    expect(m).toContain("`@x.n == …`");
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

// #2355 S239 review LOW-1 — which operand the field hint names when BOTH sides are declarations: the left one.
describe("the field hint (`@d.<field> == …`) names the LEFT declaration when both sides are one", () => {
  test("`@x == @y` hints `@x.n`, `@y == @x` hints `@y.k`", () => {
    const m1 = one(prog(X + Y, "@x == @y"), "@x == @y");
    expect(m1).toContain("compare a field (`@x.n == …`)");
    expect(m1).not.toContain("`@y.k");
    const m2 = one(prog(X + Y, "@y == @x"), "@y == @x");
    expect(m2).toContain("compare a field (`@y.k == …`)");
    expect(m2).not.toContain("`@x.n");
  });
});

// #2355 S239 review MED-1 — a NAMED SHARED INSTANCE (§66.8.2: `<accent:swatch …/>` "is an instance of `swatch`") is
// typed as its own declaration Sym; `==` reads it as the declaration it names (analyze.scrml eqDecl, DeclInfo.instOf).
// The bootstrap refuses the form where it is written (E-BOOTSTRAP-UNSUPPORTED, namedInstanceDiags) — these pin that
// `==` adds no SECOND, bogus refusal (r0: E-EQ-001 "an instance of `<accent>` with an instance of `<warn>`"), while a
// named instance against another type stays E-EQ-001. Repro: ~/.cache/scrml/review/s489-2355rev/repro-named-instance-eq.scrml.
describe("a named shared instance compares as an instance of the declaration it names (§66.8.2)", () => {
  const SWATCH = `<swatch:struct>\nlet <label:string="Brand"/>\nlet <hex:string="#338967"/>\n</>\nrenders <span>\${label}</span>\n`;
  const ACC = `<accent:swatch label="A" hex="#000"/>\n`;
  const U = "E-BOOTSTRAP-UNSUPPORTED";
  const N = "is a named shared instance of `<swatch>` (§66.8.2)";
  const onlyUnsupported = (src, n) => {
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(Array(n).fill(U));
    for (const d of r) expect(d.message).toContain(N);
  };
  test("`@accent == @warn`, two named instances of `swatch`: only the named-instance refusals, no E-EQ-001", () => {
    onlyUnsupported(prog(SWATCH + ACC + `<warn:swatch label="W" hex="#fff"/>\n`, "@accent == @warn"), 2);
  });
  test("`@x.s == @accent`, a child field typed `swatch`: no E-EQ-001", () => {
    onlyUnsupported(prog(SWATCH + ACC + "<x:struct>\nlet <s:swatch/>\n</>\n", "@x.s == @accent"), 1);
  });
  test("`s == @accent` (`s: swatch` parameter), `ss[0] == @accent` (tape element), `g() == @accent` (return): no E-EQ-001", () => {
    const fnSrc = (fn, call) => `${SWATCH}${ACC}<program>\n\${ ${fn} }\n<p>\${${call} ? "a" : "b"}</p>\n</program>\n`;
    for (const src of [
      fnSrc("function f(s: swatch) -> bool { return s == @accent; }", "f(@accent)"),
      fnSrc("function f(ss: swatch[]) -> bool { return ss[0] == @accent; }", "f([@accent])"),
      fnSrc("function g() -> swatch { return @accent; }", "g() == @accent"),
    ]) {
      expect(codes(src)).not.toContain(Q);
      expect(codes(src)).toContain(U);
    }
  });
  test("`let <y:x/>` (a named instance of `x`) against `@x`: no E-EQ-001", () => {
    const r = errs(prog(X + "let <y:x/>\n", "@y == @x"));
    expect(r.map((d) => d.code)).toEqual([U]);
  });
  test("still refused: a named instance against an enum value or another declaration, labelled by its declaration", () => {
    const r1 = errs(prog(O + SWATCH + ACC, "@accent == .A"));
    expect(r1.map((d) => d.code)).toEqual([U, Q]);
    expect(r1[1].message).toContain("this is an instance of `<swatch>` with `Other`");
    expect(r1[1].message).toContain("compare a field (`@accent.label == …`)");
    const r2 = errs(prog(X + SWATCH + ACC, "@accent == @x"));
    expect(r2.map((d) => d.code)).toEqual([U, Q]);
    expect(r2[1].message).toContain("this is an instance of `<swatch>` with an instance of `<x>`");
  });
  // #2355 r1 LOW-1 (reviewer case C03, kills mutant M1 — a one-step walk): a named instance OF a named instance
  // (`<warn:accent/>`, `accent` itself `<accent:swatch/>`) is an instance of `swatch` too.
  test("a chain `<accent:swatch/>`, `<warn:accent/>`: `@accent == @warn` gives no E-EQ-001; against another declaration it is labelled `<swatch>`", () => {
    const CH = SWATCH + `<accent:swatch label="A"/>\n<warn:accent/>\n`;
    const r = errs(prog(CH, "@accent == @warn"));
    expect(r.map((d) => d.code)).toEqual([U, U]);
    const OT = `<other:struct>\nlet <label:string="O"/>\n</>\nrenders <span>\${label}</span>\n`;
    const r2 = errs(prog(CH + OT + "<o:other/>\n", "@o == @warn"));
    expect(r2.map((d) => d.code)).toEqual([U, U, U, Q]);
    expect(r2[3].message).toContain("this is an instance of `<other>` with an instance of `<swatch>`");
  });
  // #2355 r1 NIT (reviewer case C05b) — a cycle of named instances (each refused where written) is answered by one
  // member whichever way the walk enters it (eqDecl / cycleRep), so its members are one type to `==`.
  test("a cycle `<a:b/>`, `<b:a/>`: `@a == @b` and `@a == @c` (`<c:b/>`) give no E-EQ-001", () => {
    const CY = "<a:b/>\n<b:a/>\n";
    expect(codes(prog(CY, "@a == @b"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(prog(CY, "@b == @a"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-BOOTSTRAP-UNSUPPORTED"]);
    expect(codes(prog(CY + "<c:b/>\n", "@a == @c"))).toEqual(Array(3).fill("E-BOOTSTRAP-UNSUPPORTED"));
  });
  // #2355 r2 LOW (reviewer case T1; lane s489-analyze-g) — a TAIL declared before its ring (`<d:a/>` first, then the
  // cycle `<a:b/>` `<b:a/>`): `d` is no member of the ring, so it answers with the ring's lowest-id member as `a` does.
  // Kills the mutant that starts the visited set empty (`ids = []`, the walk then counts `d` as a ring member) and,
  // since the O(chain) rewrite, one that answers a ring by the member the walk first stood on.
  test("a tail declared before its ring: `@d == @a`, `@b == @d` (and a 2-tail into a 3-ring) give no E-EQ-001", () => {
    const TR = "<d:a/>\n<a:b/>\n<b:a/>\n";
    expect(codes(prog(TR, "@d == @a"))).toEqual(Array(3).fill("E-BOOTSTRAP-UNSUPPORTED"));
    expect(codes(prog(TR, "@b == @d"))).toEqual(Array(3).fill("E-BOOTSTRAP-UNSUPPORTED"));
    expect(codes(prog("<e:d/>\n<d:a/>\n<a:b/>\n<b:c/>\n<c:a/>\n", "@e == @c"))).toEqual(Array(5).fill("E-BOOTSTRAP-UNSUPPORTED"));
  });
  // r2 — DeclInfo.instOf survives the rebuild of a declaration whose fields are blamed for a derived cycle
  // (derivedCycles' `hit` arm, kills mutant R3).
  test("a named instance whose own fields form a derived cycle still compares as its declaration: no E-EQ-001", () => {
    const r = errs(prog(SWATCH + ACC.replace("/>", ">") + "<a=(@accent.b + 1)/>\n<b=(@accent.a + 1)/>\n</>\n<warn:swatch/>\n", "@accent == @warn"));
    expect(r.map((d) => d.code)).toEqual([U, U, "E-DERIVED-CIRCULAR-DEP"]);
  });
  // r2 — instOf is looked up by the declaration's identity, not its name (kills mutant R4): a local `<accent:struct>`
  // beside an imported named instance also called `accent` (`<accent:sw/>` in lib.scrml, imported as `acc2`).
  test("two declarations named `accent` (a local struct; an imported named instance of `sw`): each keeps its own type", () => {
    const lib = { path: "lib.scrml", src: "export <sw:struct>\nlet <n:int=0/>\n</>\nexport <accent:sw/>\n" };
    const app = (expr) => ({ path: ENTRY, src: '${ import { accent as acc2 } from "./lib.scrml"; }\n<accent:struct>\nlet <k:int=0/>\n</>\n' + prog("", expr) });
    const r1 = errsOf([lib, app("@acc2 == @accent")]);
    expect(r1.map((d) => d.code)).toEqual([U, Q]);
    expect(r1[1].message).toContain("this is an instance of `<sw>` with an instance of `<accent>`");
    const r2 = errsOf([lib, app("@accent == @acc2")]);
    expect(r2.map((d) => d.code)).toEqual([U, Q]);
    expect(r2[1].message).toContain("this is an instance of `<accent>` with an instance of `<sw>`");
  });
  test("a cycle against another declaration: E-EQ-001, and the cycle is labelled by the same member from either entry", () => {
    const CY = "<a:b/>\n<b:a/>\n";
    const label = (expr) => {
      const r = errs(prog(CY + X, expr));
      expect(r.map((d) => d.code)).toEqual([U, U, Q]);
      const m = r[2].message.match(/this is an instance of `<(\w+)>` with an instance of `<x>`/);
      expect(m).not.toBeNull();
      return m[1];
    };
    const la = label("@a == @x");
    expect(["a", "b"]).toContain(la);
    expect(label("@b == @x")).toBe(la);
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
