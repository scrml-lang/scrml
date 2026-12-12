// analyze-followups-s489.test.js — lane s489-analyze-b: follow-ups from the #2321 r1 review (merged 7fc6efe62).
//
// SPEC:
//   §66.13.4 "The load-bearing invariant survives under its existing code: **`E-COMPONENT-ENGINE-SCOPE` fires when a
//            `single` declaration appears inside a multi-instance declaration** (one declaration site inside N
//            instances cannot be one instance)."
//   §34      E-COMPONENT-ENGINE-SCOPE (Amendment S488): "below a `single` declaration, which has one instance, an
//            `<engine>` in a child field's body stays a state-child naming no variant, `E-DECL-STATE-CHILD`."
//   §4.12.1  a nested `<program>` is its own unit for the cell-name checks (S488 Q6) — at any depth.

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
// Below a `single` declaration the file stays REFUSED — the SPEC states no meaning for a `single` child field
// (g-boot-single-in-single-s489) — but never with E-COMPONENT-ENGINE-SCOPE.
describe("single-in-single is no E-COMPONENT-ENGINE-SCOPE (§66.13.4: only inside a multi-instance declaration)", () => {
  test("depth 1, in a program body: refused by name (E-BOOTSTRAP-UNSUPPORTED, g-boot-single-in-single-s489)", () => {
    const r = errs(`<program>\n${T}<cfg title:string="t" single>\n<sub:Phase=.Idle single>\n${GRAPH}</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([U]);
    expect(r[0].message).toContain("`<sub … single>` is a `single` child field of the `single` declaration `<cfg>`");
    expect(r[0].message).toContain("g-boot-single-in-single-s489");
  });
  test("depth 1, at file scope: the same", () => {
    const src = `${T}<cfg title:string="t" single>\n<sub:Phase=.Idle single>\n${GRAPH}</>\n</>\n<program>\n<p>\${@cfg.title}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([U]);
    expect(src.slice(r[0].span.start)).toMatch(/^<sub:Phase=\.Idle single>/);
    expect(fe(src).core).toBeFalsy();
  });
  test("depth 2: the nested-field refusal only", () => {
    const r = errs(`<program>\n${T}<cfg title:string="t" single>\n<sub:struct>\n<inner:Phase=.Idle single>\n${GRAPH}</>\n</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).not.toContain(E);
    expect(r.some((d) => d.code === U && d.message.includes("`<inner>` is a field nested below a child field (`sub`)"))).toBe(true);
  });
  test("depth 3: the nested-field refusal (of the depth-2 field that holds it) only", () => {
    const r = errs(`<program>\n${T}<cfg title:string="t" single>\n<a:struct>\n<b:struct>\n<inner:Phase=.Idle single>\n${GRAPH}</>\n</>\n</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).not.toContain(E);
    expect(r.some((d) => d.code === U && d.message.includes("`<b>` is a field nested below a child field (`a`)"))).toBe(true);
  });
  test("the multi-instance counterparts stay E-COMPONENT-ENGINE-SCOPE", () => {
    const r = errs(`${T}<card title:string="t">\n<sub:Phase=.Idle single>\n${GRAPH}</>\n</>\nrenders <p>\${title}</p>\n<program>\n<card/>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([E]);
    expect(r[0].message).toContain("`<sub … single>` is a `single` declaration inside the multi-instance declaration `<card>`");
  });
});

describe("an `<engine>` directly in a `single` declaration's body is no E-COMPONENT-ENGINE-SCOPE", () => {
  test("an own value that is a field: a state-child naming no variant (E-DECL-STATE-CHILD), as below a `single` child field", () => {
    const r = errs(`${T}<phase:Phase=.Idle single>\n<engine for=Phase initial=.Idle/>\n${GRAPH}</>\n<program>\n<p>\${@phase}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-DECL-STATE-CHILD"]);
    expect(r[0].message).toContain("`<engine>` is not a variant of `Phase`");
  });
  test("an own value that is not built: refused by name (unbuiltBodyDiags), never dropped", () => {
    const src = `${T}<phase:Phase single>\n<engine for=Phase initial=.Idle/>\n</>\n<program>\n<p>\${@phase}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).not.toContain(E);
    const u = r.find((d) => d.code === U && d.message.startsWith("`<engine>` in the body of `<phase>`"));
    expect(u).toBeTruthy();
    expect(src.slice(u.span.start)).toMatch(/^<engine for=Phase/);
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
  test("the multi-instance counterparts stay E-COMPONENT-ENGINE-SCOPE", () => {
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
  test("an unknown type on a child field is still E-TYPE-UNKNOWN", () => {
    expect(codes(card(`<sub:Zork/>`))).toContain("E-TYPE-UNKNOWN");
  });
});
