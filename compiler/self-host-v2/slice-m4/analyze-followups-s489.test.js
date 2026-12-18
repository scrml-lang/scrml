// analyze-followups-s489.test.js — lane s489-analyze-b: follow-ups from the #2321 r1 review (merged 7fc6efe62).
//
// SPEC:
//   §66.13.4 "The load-bearing invariant survives under its existing code: **`E-COMPONENT-ENGINE-SCOPE` fires when a
//            `single` declaration appears inside a multi-instance declaration** (one declaration site inside N
//            instances cannot be one instance)."
//   §34      E-COMPONENT-ENGINE-SCOPE (Amendment S488): "below a `single` declaration, which has one instance, an
//            `<engine>` in a child field's body stays a state-child naming no variant, `E-DECL-STATE-CHILD`."
//   §4.12.1  a nested `<program>` is its own unit for the cell-name checks (S488 Q6) — at any depth.
//   §66.13.3 (Amendment S489, lane s489-analyze-c) a `single` modifier on a field (any depth) of a `single` declaration
//            is `E-DECL-SINGLE-REDUNDANT`; a multi-instance declaration anywhere above → E-COMPONENT-ENGINE-SCOPE instead.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const errs = (src) => fe(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const E = "E-COMPONENT-ENGINE-SCOPE";
const U = "E-BOOTSTRAP-UNSUPPORTED";
const T = "type Phase:enum = { Idle, Done }\n";
const GRAPH = "<Idle rule=.Done/>\n<Done rule=.Idle/>\n";

// #2321 r1 review LOW-1 — the s442 depth-1 `single` child check (userFields) and engineChildDiags were not guarded by
// the multi-instance test the depth ≥ 2 walk uses, so a `single` owner got "inside the multi-instance declaration".
// s489 lane s489-analyze-c — RULED (ruling:user-voice-scrml.md-S489-single-in-single; owner verbatim "single-in-single
// per your rec"; rec as put: "make it an error that says it's redundant, since every child field of a `single`
// declaration already has exactly one instance"): §66.13.3 (Amendment S489) "a `single` modifier on a field of a
// `single` declaration, at any depth, is an error, `E-DECL-SINGLE-REDUNDANT`" — it replaces the INTERIM
// E-BOOTSTRAP-UNSUPPORTED of g-boot-single-in-single-s489 (resolved). With a multi-instance declaration anywhere above,
// E-COMPONENT-ENGINE-SCOPE (§66.13.4) applies instead.
describe("single-in-single is E-DECL-SINGLE-REDUNDANT (§66.13.3, S489), never E-COMPONENT-ENGINE-SCOPE", () => {
  const R = "E-DECL-SINGLE-REDUNDANT";
  test("depth 1, in a program body: exactly E-DECL-SINGLE-REDUNDANT, at the inner `single` field", () => {
    const src = `<program>\n${T}<cfg title:string="t" single>\n<sub:Phase=.Idle single>\n${GRAPH}</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([R]);
    expect(src.slice(r[0].span.start)).toMatch(/^<sub:Phase=\.Idle single>/);
    expect(r[0].message).toContain("`<sub … single>` — `single` is redundant here: `sub` is a field of the `single` declaration `<cfg>`");
    expect(r[0].message).toContain("every field of it already has exactly one instance (§66.13.3). Drop `single`");
    expect(r[0].message).toContain("`@cfg.sub`");
    expect(r[0].message).not.toContain("g-boot-single-in-single-s489");
  });
  test("depth 1, at file scope: the same", () => {
    const src = `${T}<cfg title:string="t" single>\n<sub:Phase=.Idle single>\n${GRAPH}</>\n</>\n<program>\n<p>\${@cfg.title}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([R]);
    expect(src.slice(r[0].span.start)).toMatch(/^<sub:Phase=\.Idle single>/);
    expect(fe(src).core).toBeFalsy();
  });
  test("depth 1, a `:struct` owner and a plain `let` field: the same", () => {
    expect(codes(`<program>\n${T}<cfg:struct single>\n<sub:Phase=.Idle single>\n${GRAPH}</>\n</>\n<p>\${@cfg.sub}</p>\n</program>\n`)).toEqual([R]);
    expect(codes(`<program>\n<cfg title:string="t" single>\nlet <n:int=0 single/>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`)).toEqual([R]);
  });
  test("depth 2: exactly E-DECL-SINGLE-REDUNDANT at the inner field — not also the nested-field refusal there (one report per span)", () => {
    const src = `<program>\n${T}<cfg title:string="t" single>\n<sub:struct>\n<inner:Phase=.Idle single>\n${GRAPH}</>\n</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([R]);
    expect(src.slice(r[0].span.start)).toMatch(/^<inner:Phase=\.Idle single>/);
    expect(r[0].message).toContain("`inner` is a field of the `single` declaration `<cfg>` (below its field `sub`)");
    expect(r[0].message).toContain("`@cfg.sub.inner`");
  });
  test("depth 2 below a `single` depth-1 field: each `single` is reported, once, at its own opener", () => {
    const src = `<program>\n${T}<cfg title:string="t" single>\n<sub:struct single>\n<inner:Phase=.Idle single>\n${GRAPH}</>\n</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([R, R]);
    expect(r.map((d) => src.slice(d.span.start).split(">")[0]).sort()).toEqual(["<inner:Phase=.Idle single", "<sub:struct single"]);
  });
  test("depth 3: E-DECL-SINGLE-REDUNDANT at the inner field; the depth-2 field that holds it keeps its own nested-field refusal", () => {
    const src = `<program>\n${T}<cfg title:string="t" single>\n<a:struct>\n<b:struct>\n<inner:Phase=.Idle single>\n${GRAPH}</>\n</>\n</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`;
    const r = errs(src);
    const red = r.filter((d) => d.code === R);
    expect(red.length).toBe(1);
    expect(src.slice(red[0].span.start)).toMatch(/^<inner:Phase=\.Idle single>/);
    expect(red[0].message).toContain("(below its field `a.b`)");
    expect(r.map((d) => d.code)).not.toContain(E);
    // `b` (not `single`) is a field below a child field — a different span, a different fault (INTERIM, not built)
    const rest = r.filter((d) => d.code !== R);
    expect(rest.length).toBe(1);
    expect(rest[0].code).toBe(U);
    expect(rest[0].message).toContain("`<b>` is a field nested below a child field (`a`)");
  });
  test("depth 2 `single` with a non-single field below it: exactly E-DECL-SINGLE-REDUNDANT", () => {
    expect(codes(`<program>\n${T}<cfg title:string="t" single>\n<a:struct>\n<b:struct single>\n<inner:Phase=.Idle/>\n</>\n</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`)).toEqual([R]);
  });
  test("a `single` top-level declaration with a non-single child field: unchanged (compiles)", () => {
    const src = `<program>\n${T}<cfg title:string="t" single>\n<sub:Phase=.Idle>\n${GRAPH}</>\n</>\n<p>\${@cfg.sub == .Idle ? "idle" : "done"}</p>\n</program>\n`;
    const r = fe(src);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    expect(r.core).toBeTruthy();
  });
  test("single-in-single-in-multi: E-COMPONENT-ENGINE-SCOPE (unchanged), never E-DECL-SINGLE-REDUNDANT", () => {
    const r = errs(`${T}<card title:string="t">\n<sub:struct single>\n<inner:Phase=.Idle single>\n${GRAPH}</>\n</>\n</>\nrenders <p>\${title}</p>\n<program>\n<card/>\n</program>\n`);
    expect(r.map((d) => d.code)).not.toContain(R);
    expect(r.filter((d) => d.code === E).length).toBe(2);
    expect(r.some((d) => d.code === E && d.message.includes("`<inner … single>` is a `single` declaration inside the multi-instance declaration `<card>` (below its field `sub`)"))).toBe(true);
  });
  test("the multi-instance counterparts stay E-COMPONENT-ENGINE-SCOPE", () => {
    const r = errs(`${T}<card title:string="t">\n<sub:Phase=.Idle single>\n${GRAPH}</>\n</>\nrenders <p>\${title}</p>\n<program>\n<card/>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([E]);
    expect(r[0].message).toContain("`<sub … single>` is a `single` declaration inside the multi-instance declaration `<card>`");
  });
  // r1 (#2337 review LOW-1) — `fieldOf`'s `one` keeps the nested-field refusal off a `single` field's span ONLY below a
  // `single` owner (one report per span, the ruled code). Below a multi-instance owner nothing changed: a `single` field
  // at depth 2 is E-COMPONENT-ENGINE-SCOPE AND, at the same opener, the nested-field refusal
  // (g-boot-field-child-decl-dropped-s487) — two faults, two reports, whether or not the depth-1 field is `single`.
  test("below a multi-instance owner, a depth-2 `single` field keeps the nested-field refusal beside E-COMPONENT-ENGINE-SCOPE", () => {
    const nested = "`<inner>` is a field nested below a child field (`sub`)";
    for (const [mid, nE] of [["<sub:struct>", 1], ["<sub:struct single>", 2]]) {
      const src = `${T}<card title:string="t">\n${mid}\n<inner:Phase=.Idle single>\n${GRAPH}</>\n</>\n</>\nrenders <p>\${title}</p>\n<program>\n<card/>\n</program>\n`;
      const r = errs(src);
      const at = src.indexOf("<inner:");
      expect(r.map((d) => d.code)).not.toContain("E-DECL-SINGLE-REDUNDANT");
      expect(r.filter((d) => d.code === E).length).toBe(nE);
      expect(r.filter((d) => d.code === U).length).toBe(1);
      const u = r.find((d) => d.code === U);
      expect(u.message).toContain(nested);
      expect(u.span.start).toBe(at);
      expect(r.some((d) => d.code === E && d.span.start === at)).toBe(true);
    }
  });
});

describe("an `<engine>` directly in a `single` declaration's body is no E-COMPONENT-ENGINE-SCOPE", () => {
  test("an own value that is a field: a state-child naming no variant (E-DECL-STATE-CHILD), as below a `single` child field", () => {
    const r = errs(`${T}<phase:Phase=.Idle single>\n<engine for=Phase initial=.Idle/>\n${GRAPH}</>\n<program>\n<p>\${@phase}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-DECL-STATE-CHILD"]);
    expect(r[0].message).toContain("`<engine>` is not a variant of `Phase`");
  });
  // s489 lane s489-analyze-c (#2330 review LOW-2) — with no initial value the own value is not built, but an `<engine>`
  // there is never legal (§66.4 rule 4), so it is E-DECL-STATE-CHILD like its valued siblings — no longer the INTERIM
  // E-BOOTSTRAP-UNSUPPORTED "would be dropped" refusal of an unbuilt form. (The `@phase` read stays refused: that own
  // value is not built — a separate fault at another span.)
  test("an own value with no initial value: E-DECL-STATE-CHILD at the `<engine>`, as where the own value is built", () => {
    for (const eng of ["<engine for=Phase initial=.Idle/>", "<engine/>"]) {
      const src = `${T}<phase:Phase single>\n${eng}\n</>\n<program>\n<p>\${@phase}</p>\n</program>\n`;
      const r = errs(src);
      expect(r.map((d) => d.code)).not.toContain(E);
      const sc = r.filter((d) => d.code === "E-DECL-STATE-CHILD");
      expect(sc.length).toBe(1);
      expect(sc[0].message).toContain("`<engine>` is not a variant of `Phase`");
      expect(src.slice(sc[0].span.start)).toMatch(/^<engine/);
      expect(r.some((d) => d.code === U && d.message.startsWith("`<engine>`"))).toBe(false);
    }
  });
  test("an own value with no initial value, not an enum: E-DECL-STATE-CHILD (state-children need an enum-valued field)", () => {
    const src = `<phase:int single>\n<engine/>\n</>\n<program>\n<p>x</p>\n</program>\n`;
    const r = errs(src);
    const sc = r.filter((d) => d.code === "E-DECL-STATE-CHILD");
    expect(sc.length).toBe(1);
    expect(sc[0].message).toContain("state-children need an enum-valued field (§66.13.2)");
    expect(r.some((d) => d.code === U && d.message.startsWith("`<engine>`"))).toBe(false);
  });
  test("an `<engine>` beside other state-children with no initial value: unchanged (built from the first state-child; E-DECL-STATE-CHILD)", () => {
    expect(codes(`${T}<phase:Phase single>\n<engine for=Phase initial=.Idle/>\n${GRAPH}</>\n<program>\n<p>\${@phase}</p>\n</program>\n`)).toEqual(["E-DECL-STATE-CHILD"]);
  });
  test("an own value beside attributes (O19): refused whole, once — the `<engine>` is no fault of its own there", () => {
    expect(codes(`${T}<cfg:Phase=.Idle title:string="t" single>\n<engine for=Phase initial=.Idle/>\n</>\n<program>\n<p>x</p>\n</program>\n`)).toEqual(["E-DECL-OWN-VALUE-BESIDE-FIELDS"]);
  });
  test("a valueless `single` body: still refused — by the parser's fence (parse.scrml strayStateChild, not this lane)", () => {
    // DEFERRED (parse-owned): parse.scrml strayStateChild reports E-COMPONENT-ENGINE-SCOPE for an `<engine>` in any
    // valueless / `:struct` body, `single` or not. Pinned here only as REFUSED.
    const r = errs(`<program>\n${T}<cfg title:string="t" single>\n<engine for=Phase initial=.Idle>\n${GRAPH}</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`);
    expect(r.length).toBeGreaterThan(0);
  });
  test("the multi-instance counterparts stay E-COMPONENT-ENGINE-SCOPE — the message is the S488 §34 row's", () => {
    // s489 lane s489-analyze-c (folded-next NIT): §34 E-COMPONENT-ENGINE-SCOPE (Amendment S488) "A `single` declaration
    // — or an `<engine>` element, which is one (§66.13.3) — appears anywhere within (at any depth of) a multi-instance
    // declaration's body", superseding "A component declaration body contains an `<engine>` element."
    const m = errs(`${T}<phase:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n${GRAPH}</>\n<program>\n<p>\${@phase}</p>\n</program>\n`);
    expect(m[0].message).toContain("an `<engine>` element is a `single` declaration (§66.13.3), and none appears anywhere within a multi-instance declaration's body");
    expect(m[0].message).not.toContain("component declaration body");
    expect(codes(`${T}<phase:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n${GRAPH}</>\n<program>\n<p>\${@phase}</p>\n</program>\n`)).toEqual([E]);
    expect(codes(`${T}<phase:Phase>\n<engine for=Phase initial=.Idle/>\n</>\n<program>\n<p>x</p>\n</program>\n`)).toEqual([E]);
  });
});

// #2321 r1 review LOW-2 — mutant R4 (nestedProgramIn without its recursion: a site in `<program v>` inside `<program w>`
// counted as w's) survived: no test had a nested program at depth ≥ 2. A body-top `const a` in w and another in v are
// in two units (§4.12.1 "consider only the innermost enclosing `<program>` unit"; S488 Q6), so no E-SCOPE-010.
describe("a nested `<program>` at depth ≥ 2 is its own unit (Q6; r1 LOW-2)", () => {
  const NESTED = "a nested `<program>` (§4.12";
  test("`const a` in `<program w>` beside `const a` in `<program w><program v>`: no E-SCOPE-010", () => {
    const r = errs(`<program>\n<program name="w">\n\${ const a = 1; }\n<program name="v">\n\${ const a = 2; }\n</>\n</>\n<p>x</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([U, U]);
    expect(r.every((d) => d.message.includes(NESTED))).toBe(true);
  });
  test("depth 3: `<program w><program v><program u>`, one `const a` in each: no E-SCOPE-010", () => {
    const r = errs(`<program>\n<program name="w">\n\${ const a = 1; }\n<program name="v">\n\${ const a = 2; }\n<program name="u">\n\${ const a = 3; }\n</>\n</>\n</>\n<p>x</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([U, U, U]);
  });
  test("two `const a` in the SAME depth-2 unit are still E-SCOPE-010", () => {
    const r = errs(`<program>\n<program name="w">\n<program name="v">\n\${ const a = 1; }\n\${ const a = 2; }\n</>\n</>\n<p>x</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toContain("E-SCOPE-010");
  });
});

// #2321 r1 review NIT-1 — progCellOutOfUnit's callers (mutant R1: it returning `false`). binderCellClash IS reached
// inside a nested program — an arm binder in a function body there (functions are resolved wherever they stand);
// runCellClash / eachAsCellClash are not (the resolve walk does not enter a nested program's markup, handlers or
// body-top runs — see the comment on progCellOutOfUnit).
describe("an arm binder in a nested program's function body is not judged against the parent's cells (Q6; r1 NIT-1)", () => {
  const K = "type K:enum = { A(n: number), B }\n";
  test("a statement `match` arm binder: no E-NAME-COLLIDES-STATE", () => {
    const r = errs(`<program>\n${K}let <result:number=0/>\n<program name="w">\n\${\nfunction f(k: K) -> number {\nmatch k { .A(result) :> { return result; }, .B :> { return 0; } }\n}\n}\n</>\n<p>\${@result}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([U]);
  });
  test("a value `match` arm binder: no E-NAME-COLLIDES-STATE", () => {
    const r = errs(`<program>\n${K}let <result:number=0/>\n<program name="w">\n\${\nfunction f(k: K) -> number {\nconst v: number = match k { .A(result) :> result, .B :> 0 };\nreturn v;\n}\n}\n</>\n<p>\${@result}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([U]);
  });
  test("the same function in the parent's own unit: E-NAME-COLLIDES-STATE at the binder", () => {
    const src = `<program>\n${K}let <result:number=0/>\n\${\nfunction f(k: K) -> number {\nmatch k { .A(result) :> { return result; }, .B :> { return 0; } }\n}\n}\n<p>\${@result}\${f(K.B)}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-NAME-COLLIDES-STATE"]);
    expect(src.slice(r[0].span.start)).toMatch(/^result\) :>/);
  });
});

// #2321 r1 review aside — `<sub:struct>` on a child field was E-TYPE-UNKNOWN "unknown type `struct`". §66.2.2: "A pure
// container with neither an own value nor a typed attribute spells its kind explicitly: `<name:struct>…</>`" — the
// declaration marker, legal on a child declaration (§66.4 rule 2). The bootstrap builds no field below a child field
// (g-boot-field-child-decl-dropped-s487), so the file stays refused — by name, never as an unknown type.
describe("a `:struct` child field is the declaration marker, not an unknown type", () => {
  const card = (body) => `<card title:string="t">\n${body}\n</>\nrenders <p>\${title}</p>\n<program>\n<card/>\n</program>\n`;
  test("with fields: the nested-field refusal only", () => {
    const r = errs(card(`<sub:struct>\nlet <x:int=0/>\n</>`));
    expect(r.map((d) => d.code)).toEqual([U]);
    expect(r[0].message).toContain("`<x>` is a field nested below a child field (`sub`)");
  });
  test("with none (`<sub:struct></sub>`, `<sub:struct/>`): refused by name at the field", () => {
    for (const body of [`<sub:struct></sub>`, `<sub:struct/>`]) {
      const src = card(body);
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([U]);
      expect(r[0].message).toContain("`<sub:struct>` is a child field whose value is a struct of its own fields");
      expect(src.slice(r[0].span.start)).toMatch(/^<sub:struct/);
    }
  });
  // s489 lane s489-analyze-c (#2330 review LOW-1) — an own value on the marker is the author's mistake: §66.2.2 "A pure
  // container with neither an own value nor a typed attribute spells its kind explicitly: `<name:struct>…</>`". The
  // SPEC names no code for it, so the code stays; the message names the mistake, not an unbuilt form.
  test("with an own value and no fields (`<sub:struct=5/>`): the message names the author's mistake", () => {
    for (const body of [`<sub:struct=5/>`, `<sub:struct=5></sub>`]) {
      const src = card(body);
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([U]);
      expect(r[0].message).toContain("`<sub:struct=…>` gives an own value to the `:struct` marker — `:struct` marks a pure container");
      expect(r[0].message).toContain("Give `sub` a value type instead (`<sub:int=…/>`), or drop the `=` and give it fields");
      expect(r[0].message).not.toContain("g-boot-field-child-decl-dropped-s487");
      expect(src.slice(r[0].span.start)).toMatch(/^<sub:struct=5/);
    }
  });
  // r1 (#2337 review LOW-2) — the same own value on a TOP-LEVEL `:struct` declaration (file scope, or in a `<program>`
  // body) was E-TYPE-UNKNOWN "unknown type `struct`"; it is the same mistake, so the same code and message.
  test("with an own value at file scope or in a `<program>` body: the same code and message, no E-TYPE-UNKNOWN", () => {
    const shapes = [
      `<x:struct=5/>\n<program>\n<p>\${@x}</p>\n</program>\n`,
      `export <x:struct=5/>\n<program>\n<p>hi</p>\n</program>\n`,
      `let <x:struct=5/>\n<program>\n<p>\${@x}</p>\n</program>\n`,
      `<program>\n<x:struct=5/>\n<p>\${@x}</p>\n</program>\n`,
      `<program>\n<x:struct=5></x>\n<p>\${@x}</p>\n</program>\n`,
      `<program>\nlet <x:struct=5/>\n<p>\${@x}</p>\n</program>\n`,
    ];
    for (const src of shapes) {
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([U]);
      expect(r[0].message).toContain("`<x:struct=…>` gives an own value to the `:struct` marker — `:struct` marks a pure container");
      expect(r[0].message).toContain("Give `x` a value type instead (`<x:int=…/>`), or drop the `=` and give it fields");
      expect(r[0].message).not.toContain("g-boot-field-child-decl-dropped-s487");
      expect(src.slice(r[0].span.start)).toMatch(/^<x:struct=5/);
    }
  });
  test("a top-level `:struct` with no own value is unchanged (compiles, with fields or without)", () => {
    for (const src of [
      `<program>\n<x:struct/>\n<p>hi</p>\n</program>\n`,
      `<x:struct/>\n<program>\n<p>hi</p>\n</program>\n`,
      `<program>\n<x:struct>\nlet <n:int=0/>\n</>\n<p>\${@x.n}</p>\n</program>\n`,
    ]) expect(errs(src)).toEqual([]);
  });
  test("an unknown type on a top-level own value is still E-TYPE-UNKNOWN", () => {
    expect(codes(`<program>\n<x:Zork=5/>\n<p>\${@x}</p>\n</program>\n`)).toEqual(["E-TYPE-UNKNOWN"]);
  });
  test("with an own value and fields: O19 (E-DECL-OWN-VALUE-BESIDE-FIELDS), unchanged", () => {
    expect(codes(card(`<sub:struct=5>\nlet <x:int=0/>\n</>`))).toEqual(["E-DECL-OWN-VALUE-BESIDE-FIELDS"]);
  });
  test("an unknown type on a child field is still E-TYPE-UNKNOWN", () => {
    expect(codes(card(`<sub:Zork/>`))).toContain("E-TYPE-UNKNOWN");
  });
});

// lane s489-reserve-struct — the INTERIM of lane s489-analyze-d (a user type named `struct` in scope turned the `:struct`
// marker reading off, g-boot-user-type-named-struct-s489) is superseded: `struct` is reserved (§4.15,
// ruling:user-voice-scrml.md-S489-reserve-struct, owner verbatim "reserve struct, per your rec"), so no user type or
// declaration named `struct` can be in scope. `type struct …`, a type imported as `struct` and a declaration named
// `struct` are each E-NAME-COLLIDES-RESERVED; `:struct` is always the marker. The full reservation (`struct`, `int`,
// `number`, `string`, `bool`) is pinned in reserved-type-words-s489.test.js.
describe("`struct` is reserved: a user type / declaration named `struct` is refused, and `:struct` is always the marker", () => {
  const TS = "type struct:enum = { A, B }\n";
  const R = "E-NAME-COLLIDES-RESERVED";
  test("`type struct:enum` is refused at the type, in every scope the INTERIM pinned", () => {
    for (const src of [
      `${TS}<x:struct/>\n<program>\n<p>hi</p>\n</program>\n`,
      `${TS}let <x:struct/>\n<program>\n<p>hi</p>\n</program>\n`,
      `${TS}<program>\n<x:struct/>\n<p>hi</p>\n</program>\n`,
    ]) {
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([R]);
      expect(src.slice(r[0].span.start)).toMatch(/^type struct:enum/);
    }
  });
  test("with the type refused, `<x:struct=.A/>` is the marker given an own value (no user type is in scope)", () => {
    const r = errs(`${TS}<x:struct=.A/>\n<program>\n<p>hi</p>\n</program>\n`);
    expect(r.map((d) => d.code).sort()).toEqual([U, R]);
    expect(r.find((d) => d.code === U).message).toContain("`<x:struct=…>` gives an own value to the `:struct` marker");
  });
  test("a child field `<sub:struct=.A/>` with `type struct` declared: the type refused, the field read as the marker", () => {
    const r = errs(`${TS}<card t:string="x">\n<sub:struct=.A/>\n</>\nrenders <p>\${t}</p>\n<program>\n<card/>\n</program>\n`);
    expect(r.map((d) => d.code).sort()).toEqual([U, R]);
    expect(r.find((d) => d.code === U).message).toContain("`<sub:struct=…>` gives an own value to the `:struct` marker");
  });
  test("an imported user type named `struct` is refused at the import and at its declaration", () => {
    const lib = { path: "lib.scrml", src: "${ export type struct:enum = { A, B } }\n" };
    const src = `<program>\n\${ import { struct } from './lib.scrml'; }\n<x:struct/>\n<p>hi</p>\n</program>\n`;
    const r = frontEnd(mods, [lib, { path: ENTRY, src }], ENTRY).diags.filter((d) => d.severity === "Error");
    expect(r.map((d) => d.code)).toEqual([R, R]);
    expect(r.map((d) => d.file).sort()).toEqual([ENTRY, "lib.scrml"]);
  });
  test("a user DECLARATION named `struct` is refused; a child field `:struct` is the marker, not typed by it", () => {
    const card = (decl, body) => `${decl}<card t:string="x">\n${body}\n</>\nrenders <p>\${t}</p>\n<program>\n<card/>\n</program>\n`;
    expect(errs(card(`<foo a:int=1/>\n`, `<sub:foo/>`))).toEqual([]);
    const r = errs(card(`<struct a:int=1/>\n`, `<sub:struct=5/>`));
    expect(r.map((d) => d.code).sort()).toEqual([U, R]);
    expect(r.find((d) => d.code === U).message).toContain("`<sub:struct=…>` gives an own value to the `:struct` marker");
  });
  test("controls: no user `struct` type → the marker message, at file scope and on a child field (unchanged)", () => {
    for (const [src, n] of [
      [`<x:struct=5/>\n<program>\n<p>hi</p>\n</program>\n`, "x"],
      [`<card t:string="x">\n<sub:struct=5/>\n</>\nrenders <p>\${t}</p>\n<program>\n<card/>\n</program>\n`, "sub"],
    ]) {
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([U]);
      expect(r[0].message).toContain("`<" + n + ":struct=…>` gives an own value to the `:struct` marker");
    }
  });
  test("`type Struct` (capital) is not reserved as a type name and does not shadow the marker (unchanged)", () => {
    const TC = "type Struct:enum = { A, B }\n";
    const m = errs(`${TC}<x:struct=5/>\n<program>\n<p>hi</p>\n</program>\n`);
    expect(m.map((d) => d.code)).toEqual([U]);
    expect(m[0].message).toContain("`<x:struct=…>` gives an own value to the `:struct` marker");
    expect(errs(`${TC}<x:Struct=.A/>\n<program>\n<p>\${@x == .A ? "a" : "b"}</p>\n</program>\n`)).toEqual([]);
  });
});
