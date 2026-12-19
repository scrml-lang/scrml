// engine-variant-name-s489.test.js — lane s489-analyze-f-r2 (#2355 r2): REGRESSION PINS of main's behaviour for a
// state-child whose tag is the enum variant `Engine`. analyze.scrml compares the `<engine>` element tag
// case-SENSITIVELY (`s.name == "engine"`, six sites: unbuiltBodyDiags ×2, engineChildDiags, nestedEngineDiags,
// withoutEngines, firstStateChild), so a variant `Engine` is a state-child like any other.
//
// History: r0 / r1 of #2355 read the tag case-blind (`engineTag` / `engineIn`, for #2351 S239 review LOW-3) and
// refused or mis-seeded these legal files (r0 HIGH-1/2; r1 HIGH-1 — the exemption missed an enum imported under an
// alias). PA decision at r2: revert to main's comparison; the LOW-3 inconsistency (`<Engine>` / `<ENGINE>` as a valued
// field's state-child naming no variant is E-DECL-STATE-CHILD where `<engine>` is E-COMPONENT-ENGINE-SCOPE) is filed
// open as `g-boot-engine-tag-case-s489` (docs/known-gaps.md). These pins guard the files a fix must keep clean.
//
// SPEC:
//   §24.4 / §4.15  component, declaration and cell names are reserved (`engine` / `Engine`); an enum VARIANT is not.
//   §66.13.2 / O52 a state-child names a variant of the enclosing field.
//   §66.2.2 O31    "A `single` enum declaration with no initial variant (`<phase:Phase single>`) takes the FIRST
//                  state-child's variant and `W-ENGINE-INITIAL-MISSING` fires".

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 300000 });
afterEach(() => expectNoPageErrors());

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const errs = (src) => fe(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const $ = (sel) => document.querySelector(sel);
const PART = "type Part:enum = { Engine, Wheel }\n";
const LIB = { path: "lib.scrml", src: "export type Part:enum = { Engine, Wheel }\n" };
const ALIAS = '${ import { Part as Pt } from "./lib.scrml"; }\n';
const G = "<Engine rule=.Wheel/>\n<Wheel rule=.Engine/>\n";
const E = "E-COMPONENT-ENGINE-SCOPE";
let k = 0;

describe("`<Engine>` naming a variant of the field's enum is a state-child, not the `<engine>` element", () => {
  test("in a multi-instance declaration's child field (nestedEngineDiags + withoutEngines): clean", () => {
    expect(codes(`${PART}<car:struct>\nlet <part:Part=.Wheel>\n${G}</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`)).toEqual([]);
  });
  test("the same with the field's enum inferred from its initializer (`let <part=(Part.Wheel)>`): clean", () => {
    expect(codes(`${PART}<car:struct>\nlet <part=(Part.Wheel)>\n${G}</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`)).toEqual([]);
  });
  test("directly in a multi-instance valued declaration's own body (engineChildDiags + bodyEngines): clean", () => {
    expect(codes(`${PART}<part:Part=.Wheel>\n${G}</>\n<program>\n<p>\${@part == .Engine ? "a" : "b"}</p>\n</program>\n`)).toEqual([]);
  });
  test("the enum imported under an alias (`import { Part as Pt }`, #2355 r1 HIGH-1): clean in a child field and in a valued declaration", () => {
    const multi = `${ALIAS}<car:struct>\nlet <part:Pt=.Wheel>\n${G}</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`;
    const decl = `${ALIAS}<part:Pt=.Wheel>\n${G}</>\n<program>\n<p>\${@part == .Engine ? "a" : "b"}</p>\n</program>\n`;
    for (const src of [multi, decl]) {
      const r = frontEnd(mods, [{ path: ENTRY, src }, LIB], ENTRY);
      expect(r.diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([]);
    }
  });
  test("a `single` own enum with an initial value: clean, and the graph has both edges", () => {
    const r = fe(`${PART}<part:Part=.Wheel single>\n${G}</>\n<program>\n<p>\${@part == .Engine ? "a" : "b"}</p>\n</program>\n`);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    expect(JSON.stringify(r.core)).toContain('"edges":[{"origin":0,"targets":[1]},{"origin":1,"targets":[0]}]');
  });
  test("`<card:Part>` (no initial value, not `single`) holding the variant `<Engine>`: the unbuilt-body refusal naming it, never E-COMPONENT-ENGINE-SCOPE", () => {
    const r = errs(`${PART}<card:Part>\n${G}</>\n<program>\n<p>x</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(r[0].message).toContain("`<Engine>`, `<Wheel>` in the body of `<card:Part>`");
  });
  test("a `single` own enum with no initial value that is NOT built (a reserved-prefix name): `<Engine>` is named among the unbuilt children, never \"not a variant of `Part`\"", () => {
    const r = errs(`${PART}<_scrml_p:Part single>\n${G}</>\n<program>\n<p>x</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-NAME-COLLIDES-RESERVED-PREFIX", "E-BOOTSTRAP-UNSUPPORTED"]);
    expect(r[1].message).toContain("`<Engine>`, `<Wheel>` in the body of `<_scrml_p>`");
  });
  test("control: the element `<engine/>` is still refused in a multi-instance field body, at its tag", () => {
    const src = `${PART}<car:struct>\nlet <part:Part=.Wheel>\n${G}<engine/>\n</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([E]);
    expect(src.slice(r[0].span.start)).toMatch(/^<engine\/>/);
  });
});

describe("a no-initial `single` enum starts at its FIRST state-child, `<Engine>` included (§66.2.2 O31)", () => {
  const SRC = `${PART}<part:Part single>\n${G}</>\n<program>\n<p id="c">\${@part == .Engine ? "engine" : "wheel"}</p>\n</program>\n`;
  test("W-ENGINE-INITIAL-MISSING names `.Engine`, and the lowered initial value is variant index 0", () => {
    const r = fe(SRC);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    const w = r.diags.filter((d) => d.code === "W-ENGINE-INITIAL-MISSING");
    expect(w.length).toBe(1);
    expect(w[0].message).toContain("its first state-child's variant, `.Engine`");
    expect(w[0].message).toContain("`<part:Part=.Engine single>`");
    const s = JSON.stringify(r.core);
    expect(s).toContain('"init":{"variant":"Lit","data":{"lit":{"variant":"Variant","data":{"enumSym":{"id":0,"hint":"Part"},"idx":0}}}}');
    expect(s).not.toContain('"hint":"Part"},"idx":1}}}}');
  });
  test("runs: the page starts at `.Engine`", async () => {
    const r = fe(SRC);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "s489-engine-variant-" + k++);
    expect($("#c").textContent).toBe("engine");
  });
  test("control: the element `<engine/>` first is skipped as the seed — `.Engine` from the next child", () => {
    const r = fe(`${PART}<part:Part single>\n<engine/>\n${G}</>\n<program>\n<p>x</p>\n</program>\n`);
    const w = r.diags.filter((d) => d.code === "W-ENGINE-INITIAL-MISSING");
    expect(w.length).toBe(1);
    expect(w[0].message).toContain("its first state-child's variant, `.Engine`");
  });
});
