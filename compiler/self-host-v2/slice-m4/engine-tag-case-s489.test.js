// engine-tag-case-s489.test.js — lane s489-analyze-f (#2351 S239 review LOW-3): analyze.scrml compares an
// `<engine>` state-child tag LOWERCASE (`engineTag`), as parse.scrml `engineName` does since #2351 (s489-parse-c).
//
// SPEC §24.4: `engine` / `Engine` are one reserved structural-element name ("Defining `const engine = <article>`
// (lowercase) or `const Engine = <div>` is `E-NAME-COLLIDES-RESERVED`"). §34 E-COMPONENT-ENGINE-SCOPE / §66.13.4: an
// `<engine>` within a multi-instance declaration's body, at any depth. Before: `<Engine/>` / `<ENGINE/>` in a
// multi-instance declaration's field body were E-DECL-STATE-CHILD ("not a variant of `Phase`") where `<engine/>` is
// E-COMPONENT-ENGINE-SCOPE. Every case here was refused before too (only the code / wording changes).
// Repros: ~/.cache/scrml/review/s489-2351rev/rp/valuedField_{engine,Engine,ENGINE}.scrml.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const errs = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY).diags.filter((d) => d.severity === "Error");
const E = "E-COMPONENT-ENGINE-SCOPE";
const S = "E-DECL-STATE-CHILD";
const T = "type Phase:enum = { Idle, Done }\n";
const G = "<Idle rule=.Done/>\n<Done rule=.Idle/>\n";
const SPELLINGS = ["engine", "Engine", "ENGINE"];
const at = (src, r, tag) => expect(src.slice(r.span.start)).toMatch(new RegExp("^<" + tag + "/>"));

describe("an `<engine>` in any letter case is the same element (§24.4)", () => {
  for (const w of SPELLINGS) {
    test(`\`<${w}/>\` in a multi-instance declaration's field body: E-COMPONENT-ENGINE-SCOPE (valuedField)`, () => {
      const src = `<program>\n${T}<card:struct>\n<f:Phase=.Idle>\n${G}<${w}/>\n</>\n</card>\n<p>x</p>\n</program>\n`;
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([E]);
      at(src, r[0], w);
      expect(r[0].message).toContain("`<" + w + ">` in the body of the field `f` of `<card>`");
    });
    // A file-scope valued declaration's own body (the parser does not fence it; engineChildDiags). A component body
    // with attributes is fenced by the parser, whose capitalised reading is #2351's (not on this lane's base).
    test(`\`<${w}/>\` directly in a multi-instance valued declaration's body: E-COMPONENT-ENGINE-SCOPE (engineChildDiags)`, () => {
      const src = `${T}<card:Phase=.Idle>\n${G}<${w}/>\n</>\n<program>\n<p>x</p>\n</program>\n`;
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([E]);
      at(src, r[0], w);
      expect(r[0].message).toContain("`<" + w + ">` in the body of `<card>`");
    });
    test(`\`<${w}/>\` beside O19 (own value AND fields): E-COMPONENT-ENGINE-SCOPE as well as the O19 refusal`, () => {
      const src = `${T}<card:Phase=.Idle>\n<f:int=0/>\n${G}<${w}/>\n</>\n<program>\n<p>x</p>\n</program>\n`;
      expect(errs(src).map((d) => d.code)).toEqual(["E-DECL-OWN-VALUE-BESIDE-FIELDS", E]);
    });
    test(`\`<${w}/>\` in a valueless-initial \`single\` enum declaration: E-DECL-STATE-CHILD naming the written tag`, () => {
      const src = `<program>\n${T}<phase:Phase single>\n${G}<${w}/>\n</>\n<p>x</p>\n</program>\n`;
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([S]);
      at(src, r[0], w);
      expect(r[0].message).toContain("`<" + w + ">` is not a variant of `Phase`");
    });
  }
  // The file-scope declarations that are not ownValued (no graph built) go through unbuiltBodyDiags.
  test("`<phase:Phase single>` holding only `<Engine/>` (no graph, unbuiltBodyDiags' noInit arm): one E-DECL-STATE-CHILD", () => {
    const src = `${T}<phase:Phase single>\n<Engine/>\n</>\n<program>\n<p>x</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([S]);
    expect(r[0].message).toContain("`<Engine>` is not a variant of `Phase`");
  });
  test("`<card:Phase>` (no initial value, not `single`) holding `<Engine/>`: E-COMPONENT-ENGINE-SCOPE only, not also an unbuilt-body refusal", () => {
    const src = `${T}<card:Phase>\n<Engine/>\n</>\n<program>\n<p>x</p>\n</program>\n`;
    expect(errs(src).map((d) => d.code)).toEqual([E]);
  });
  test("`<Engine/>` FIRST in a `single` declaration with no initial value: the seed is the first variant state-child (`.Idle`), not `.Engine`", () => {
    const src = `${T}<phase:Phase single>\n<Engine/>\n${G}</>\n<program>\n<p>x</p>\n</program>\n`;
    const all = frontEnd(mods, [{ path: ENTRY, src }], ENTRY).diags;
    expect(all.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([S]);
    const w = all.filter((d) => d.code === "W-ENGINE-INITIAL-MISSING");
    expect(w.length).toBe(1);
    expect(w[0].message).toContain("its first state-child's variant, `.Idle`");
  });
  test("a single-owner field body is unchanged: `<Engine/>` there is a state-child naming no variant", () => {
    const src = `<program>\n${T}<comp:Phase=.Idle single>\n${G}<Engine/>\n</>\n<p>x</p>\n</program>\n`;
    expect(errs(src).map((d) => d.code)).toEqual([S]);
  });
});
