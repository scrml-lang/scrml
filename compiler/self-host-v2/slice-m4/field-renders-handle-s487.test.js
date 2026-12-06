// field-renders-handle-s487.test.js — lane s487-analyze-folds (#2243 review NIT-1; gaps
// g-boot-field-renders-handle-unallocated-s486, g-boot-field-renders-handle-inert-unchecked-s486).
//
// An `as=` handle on a use inside a user declaration's CHILD FIELD `renders` was never built: the
// handle pass (analyze.scrml handlesIn) walks a declaration's own renders only, so the compiled client
// had no `rt.handle()` for it and nothing refused the attribute — live (review probe HL3) or inside an
// HTML `<template>` (HA3, where §24.6 / ruling:user-voice-scrml.md-S485-inert-use-handle-refuse make it
// E-DECL-HANDLE-INERT). It is now refused by name (INTERIM, fail closed) until it is built.
// On the base every program below compiles with no error.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEndNoUnusedLint as frontEnd } from "../slice-m2/no-unused-lint.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const KZ = `<kz t:string="c">\n  let <q:int=7/>\n</> renders <i>\${q}</i>`;
const KQ = (fieldRenders, extra = "") => `<program>
${KZ}
<kq t:string="c">
    let <em3:string="a"/>
        renders ${fieldRenders}
${extra}</> renders <span><*em3/></span>
<main id="o"><*kq/><kz as=h2/></main>
</program>
`;

describe("an `as=` on a use in a child field's `renders`: refused by name (INTERIM)", () => {
  test("live (review HL3): E-BOOTSTRAP-UNSUPPORTED at the `as=`, naming the gap", () => {
    const src = KQ(`<div><kz as=h/></div>`);
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(r[0].message).toContain("g-boot-field-renders-handle-unallocated-s486");
    expect(src.slice(r[0].span.start, r[0].span.end)).toBe("as=h");
  });
  test("inside an HTML `<template>` (review HA3): refused too, not accepted unchecked", () => {
    expect(errs(KQ(`<template><kz as=h/></template>`)).map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("controls — the same use without `as=`, and an `as=` in the declaration's own renders, are unchanged", () => {
    expect(errs(KQ(`<div><kz/></div>`))).toEqual([]);
    const own = `<program>\n${KZ}\n<kq t:string="c">\n    let <em3:string="a"/>\n</> renders <span><kz as=h/></span>\n<main id="o"><*kq/></main>\n</program>\n`;
    expect(errs(own)).toEqual([]);
  });
});
