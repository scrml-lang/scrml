// analyze-rulings-s488.test.js — lane s488-analyze-rulings: the S488 owner-delegated rulings in the bootstrap analyzer.
//
// Rulings: ruling:user-voice-scrml.md-S488-s487-qs-your-recs ("your recs"),
// ruling:user-voice-scrml.md-S488-q7-meta-locals-not-exempt and
// ruling:user-voice-scrml.md-S488-o19-own-value-beside-fields-error ("your recs on both").
// SPEC, as amended (S488):
//   §6.1.3  "Names a caller supplies (function / `fn` / lambda parameters, component props §15.10.1) are legal; names a
//           body introduces (`let` / `const` / `lin`, a nested function, loop / arm / `given` binders, `<each as>`) are
//           `E-NAME-COLLIDES-STATE`."
//   §17.7.3 "The bound `name` is a local identifier per §6.1 … named like a reactive cell in scope it is
//           `E-NAME-COLLIDES-STATE` (§6.1.3), as an arm binder is (S487 Q11)."
//   §22.12  "(This admits the name for E-META-001 only; a body-local named like a cell in scope is still
//           `E-NAME-COLLIDES-STATE`, §6.1.3, §7.3.3.)"
//   §66.3   O19 RULED: "An own value or an own `:T` beside attributes or child fields … is a compile error,
//           `E-DECL-OWN-VALUE-BESIDE-FIELDS`".
//   §66.2.2 O31 (RULED S473 D6): "A `single` enum declaration with no initial variant (`<phase:Phase single>`) takes the
//           FIRST state-child's variant and `W-ENGINE-INITIAL-MISSING` fires".
//   §34     E-COMPONENT-ENGINE-SCOPE — an `<engine>` (or a `single` declaration) at ANY depth of a multi-instance
//           declaration (S488 Q8).
// Q3 (nested function) is pinned in nested-fn-s477.test.js, Q4 (E-SCOPE-010) in local-cell-clash-s487.test.js,
// Q14 (a prop does not shield a program cell) in q11q12-binder-cell-clash-s487.test.js.

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 300000 });
afterEach(() => expectNoPageErrors());

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const errs = (src) => fe(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const C = "E-NAME-COLLIDES-STATE";
const $ = (sel) => document.querySelector(sel);
let k = 0;

describe("`<each as=v>` — an explicit row name named like a cell in scope (S488)", () => {
  const P = (each) => `<program>\n<v:string="x"/>\n<xs:string[]=(["a"])/>\n<ul>${each}</ul>\n<p>\${@v}</p>\n</program>\n`;
  test("`as v` and `as=v` beside the program cell `v`: E-NAME-COLLIDES-STATE at the `as` attribute, once each", () => {
    for (const each of [`<each in=@xs as v><li>\${v}</li></each>`, `<each in=@xs as=v><li>\${v}</li></each>`]) {
      const src = P(each);
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([C]);
      expect(r[0].message).toContain("the `<each>` row name `v` (`as v`) takes the name of the cell `@v`");
      expect(src.slice(r[0].span.start, r[0].span.end)).toMatch(/^as=?\s*v$/);
    }
  });
  test("another row name compiles; no `as` beside a cell named `item` compiles (the minted name is never judged)", () => {
    expect(codes(P(`<each in=@xs as w><li>\${w}</li></each>`))).toEqual([]);
    expect(codes(`<program>\n<item:string="x"/>\n<xs:string[]=(["a"])/>\n<ul><each in=@xs><li>\${@.}</li></each></ul>\n<p>\${@item}</p>\n</program>\n`)).toEqual([]);
  });
  test("in a component's renders: its own cell, and (Q12) the program's", () => {
    const src = `<program>\n<v:string="x"/>\n<card t:string="a"> let <n:int=0/> </> renders <ul><each in=(["a"]) as n><li>\${n}</li></each><each in=(["a"]) as v><li>\${v}</li></each><each in=(["a"]) as t><li>\${t}</li></each></ul>\n<card/>\n<p>\${@v}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([C, C]);
    expect(r[0].message).toContain("the `<each>` row name `n` (`as n`) takes the name of the cell `n` of `<card>`");
    expect(r[1].message).toContain("the `<each>` row name `v` (`as v`) takes the name of the cell `@v`");
  });
});

describe("Tier-0 `${ for … }` in markup — its binder and its body's locals (S487 #2299 PA ruling, built S488)", () => {
  const P = (loop) => `<program>\n<v:string="x"/>\n<ul>${loop}</ul>\n<p>\${@v}</p>\n</program>\n`;
  test("the `for … of` binder named like a cell — once", () => {
    const r = errs(P(`\${ for (const v of ["a"]) { lift <li>\${v}</li>; } }`));
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the loop binder `v` takes the name of the cell `@v`");
  });
  test("a body local named like a cell — once (the lifted markup is not walked twice)", () => {
    const r = errs(P(`\${ for (const q of ["a"]) { const v = q; lift <li>\${v}</li>; } }`));
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the local `v` takes the name of the cell `@v`");
  });
  test("a lambda body's local in the lifted markup's interpolation — once", () => {
    const r = errs(P(`\${ for (const q of ["a"]) { lift <li>\${ ["b"].map((s: string) => { const v = s; return v; })[0] }</li>; } }`));
    expect(r.map((d) => d.code)).toEqual([C]);
  });
  test("other names compile", () => {
    expect(codes(P(`\${ for (const q of ["a"]) { const w = q; lift <li>\${w}</li>; } }`))).toEqual([]);
  });
});
