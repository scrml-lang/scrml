// engine-variant-name-s489.test.js — lane s489-analyze-f-r1 (#2355 S239 review HIGH-1 / HIGH-2): a state-child is
// the `<engine>` element only when its tag is NOT a variant of the enclosing field's enum (analyze.scrml `engineIn`).
//
// SPEC:
//   §24.4 / §4.15  "These element names SHALL NOT be valid component names. Defining `const engine = <article>`
//                  (lowercase) or `const Engine = <div>` is `E-NAME-COLLIDES-RESERVED`" — component, declaration and
//                  cell names are reserved; an enum VARIANT named `Engine` is not.
//   §66.13.2 / O52 a state-child names a variant of the enclosing field.
//   §66.2.2 O31    "A `single` enum declaration with no initial variant (`<phase:Phase single>`) takes the FIRST
//                  state-child's variant and `W-ENGINE-INITIAL-MISSING` fires".
//
// Before (r0 of #2355, engineTag compared case-blind with no variant check): `type Part:enum = { Engine, Wheel }` with
// `let <part:Part=.Wheel> <Engine rule=.Wheel/> <Wheel rule=.Engine/> </>` in a multi-instance declaration was
// E-COMPONENT-ENGINE-SCOPE + E-ENGINE-STATE-CHILD-MISSING (main: clean) — HIGH-1; and `<part:Part single>` with the
// same children started at `.Wheel` instead of `.Engine` (W-ENGINE-INITIAL-MISSING named `.Wheel`, lowered init idx 1)
// — a silent miscompile, HIGH-2. Repros: ~/.cache/scrml/review/s489-2355rev/repro-engine-variant-{multi,initial}.scrml.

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
const G = "<Engine rule=.Wheel/>\n<Wheel rule=.Engine/>\n";
const E = "E-COMPONENT-ENGINE-SCOPE";
let k = 0;

describe("HIGH-1 — `<Engine>` naming a variant of the field's enum is a state-child, not the `<engine>` element", () => {
  test("in a multi-instance declaration's child field (nestedEngineDiags + withoutEngines): clean (the review repro)", () => {
    expect(codes(`${PART}<car:struct>\nlet <part:Part=.Wheel>\n${G}</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`)).toEqual([]);
  });
  test("the same with the field's enum inferred from its initializer (`let <part=(Part.Wheel)>`): clean", () => {
    expect(codes(`${PART}<car:struct>\nlet <part=(Part.Wheel)>\n${G}</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`)).toEqual([]);
  });
  test("directly in a multi-instance valued declaration's own body (engineChildDiags + bodyEngines): clean", () => {
    expect(codes(`${PART}<part:Part=.Wheel>\n${G}</>\n<program>\n<p>\${@part == .Engine ? "a" : "b"}</p>\n</program>\n`)).toEqual([]);
  });
  test("a `single` own enum with an initial value: clean, and the graph has both edges", () => {
    const r = fe(`${PART}<part:Part=.Wheel single>\n${G}</>\n<program>\n<p>\${@part == .Engine ? "a" : "b"}</p>\n</program>\n`);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    expect(JSON.stringify(r.core)).toContain('"edges":[{"origin":0,"targets":[1]},{"origin":1,"targets":[0]}]');
  });
  test("`<card:Part>` (no initial value, not `single`) holding the variant `<Engine>`: the unbuilt-body refusal naming it (unbuiltBodyDiags' kids arm), never E-COMPONENT-ENGINE-SCOPE", () => {
    const r = errs(`${PART}<card:Part>\n${G}</>\n<program>\n<p>x</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(r[0].message).toContain("`<Engine>`, `<Wheel>` in the body of `<card:Part>`");
  });
  test("a `single` own enum with no initial value that is NOT built (a reserved-prefix name — unbuiltBodyDiags' noInit arm): `<Engine>` is named among the unbuilt children, never \"not a variant of `Part`\"", () => {
    const r = errs(`${PART}<_scrml_p:Part single>\n${G}</>\n<program>\n<p>x</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-NAME-COLLIDES-RESERVED-PREFIX", "E-BOOTSTRAP-UNSUPPORTED"]);
    expect(r[1].message).toContain("`<Engine>`, `<Wheel>` in the body of `<_scrml_p>`");
  });
  test("controls: the element spelled `<engine>` / `<ENGINE>` (no such variant) is still refused in a multi-instance field body", () => {
    for (const w of ["engine", "ENGINE"]) {
      const src = `${PART}<car:struct>\nlet <part:Part=.Wheel>\n${G}<${w}/>\n</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`;
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([E]);
      expect(src.slice(r[0].span.start)).toMatch(new RegExp("^<" + w + "/>"));
    }
  });
  test("control: `<Engine/>` where the field's enum has no such variant stays the element (E-COMPONENT-ENGINE-SCOPE)", () => {
    const src = `type Ph:enum = { A, B }\n<car:struct>\nlet <ph:Ph=.A>\n<A rule=.B/>\n<B rule=.A/>\n<Engine/>\n</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`;
    expect(codes(src)).toEqual([E]);
  });
  test("control: a variant `Engine` of ANOTHER enum does not exempt `<Engine/>` in this field's body", () => {
    const src = `${PART}type Ph:enum = { A, B }\n<car:struct>\nlet <ph:Ph=.A>\n<A rule=.B/>\n<B rule=.A/>\n<Engine/>\n</>\n</>\nrenders <p>x</p>\n<program>\n<car/>\n</program>\n`;
    expect(codes(src)).toEqual([E]);
  });
});

describe("HIGH-2 — a no-initial `single` enum starts at its FIRST state-child, `<Engine>` included (§66.2.2 O31)", () => {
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
  test("control: the element `<engine/>` first (no such variant) is skipped as the seed — `.Engine` from the next child", () => {
    const r = fe(`${PART}<part:Part single>\n<engine/>\n${G}</>\n<program>\n<p>x</p>\n</program>\n`);
    const w = r.diags.filter((d) => d.code === "W-ENGINE-INITIAL-MISSING");
    expect(w.length).toBe(1);
    expect(w[0].message).toContain("its first state-child's variant, `.Engine`");
  });
});
