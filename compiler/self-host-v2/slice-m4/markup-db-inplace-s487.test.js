// markup-db-inplace-s487.test.js — lane s487-analyze-next, item 3: the markup-fault walk (analyze.scrml
// mkNodes / mkElemAt, `markupParseDiags`) reads a `<db>` block's children IN PLACE.
//
// A `<db>` block renders its children where it stands (lower.scrml `.MDb :> lowerNodes(c, e.kids)`; SPEC
// §4.18.1, S472: "only markup elements (d) and display-text literals (e) render, as markup"), so the
// page's HTML parser reads them as children of the element around the `<db>`. SPEC §24.5: "Markup the
// parser restructures can never appear on the page as written … So such markup SHALL be a compile
// error." The walk skipped a `<db>`'s children (`mkElemAt`: `e.tag == "db"` → no faults), so
// `<p><db …><div>x</div></db></p>` compiled clean and the parser closed the `<p>` at the `<div>` —
// every hole after it misaddressed (§24.5's measured failure). #2249 made the inert walk (`ihElem`)
// read them in place; this makes the fault walk do the same.
//
// RED ON BASE: every "refused" test below compiled clean on base.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (body) => frontEnd(mods, [{ path: "app.scrml", src: `<program>\n${body}\n</program>\n` }]).diags.filter((d) => d.code.startsWith("E-"));
const codes = (body) => errs(body).map((d) => d.code);
const BRK = "E-HTML-FOREIGN-BREAKOUT";
const REP = "E-HTML-PARSER-REPAIR";
const DB = `<db src="a.db">`;

describe("§24.5 — a `<db>` block's children are judged where the page has them", () => {
  test("a `<div>` in a `<db>` inside an open `<p>` closes the `<p>`: E-HTML-PARSER-REPAIR, at the `<div>`", () => {
    const src = `<p>${DB}<div>x</div></db></p>`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([REP]);
    expect(r[0].message).toContain("`<div>` inside an open `<p>`");
  });
  test("an HTML breakout tag in a `<db>` inside `<svg>`: E-HTML-FOREIGN-BREAKOUT (also through a declaration's renders)", () => {
    expect(codes(`<svg>${DB}<p>x</p></db></svg>`)).toEqual([BRK]);
    expect(codes(`<k1 d:int=3>\n</> renders <svg>${DB}<p>x</p></db></svg>\n<k1/>`)).toEqual([BRK]);
  });
  test("a `<div>` in a `<db>` inside a `<table>` is foster-parented: E-HTML-PARSER-REPAIR", () => {
    expect(codes(`${DB}<table>${DB}<div>x</div></db></table></db>`)).toEqual([REP]);
  });
  test("a `<db>` inside a `<db>` is read in place too", () => {
    expect(codes(`<p>${DB}<db src="b.db"><div>x</div></db></db></p>`)).toEqual([REP]);
  });
  test("the template root's first element is read through a `<db>` (\"in template\" mode, HTML §13.2.6.4.18)", () => {
    const r = errs(`<template>${DB}<tr><td>x</td></tr><td>y</td></db></template>`);
    expect(r.map((d) => d.code)).toEqual([REP]);
    expect(r[0].message).toContain("at the root of a template that starts with a `<tr>`");
    // …across the `<db>`'s edge too: the root's first element outside it sets the mode its children are
    // read in (they are the template root's own members on the page — mkInPlace)
    for (const body of [`<template><tr><td>x</td></tr>${DB}<td>y</td></db></template>`, `<template>${DB}<tr><td>x</td></tr></db><td>y</td></template>`]) {
      const r2 = errs(body);
      expect(r2.map((d) => d.code)).toEqual([REP]);
      expect(r2[0].message).toContain("at the root of a template that starts with a `<tr>`");
    }
  });
  // s487-analyze-next2 (#2257 review LOW-1): a `<db>` NESTED in a `<db>` at a template root. The open-`<p>`
  // test above is caught by mkElemAt's own fallback, so it does not pin that mkInPlace flattens at every
  // depth; here only the recursion reaches the inner `<db>`'s `<tr>` (one-level flattening read the root
  // as starting with the inner `<db>`, not the `<tr>`, and the program compiled clean).
  test("a `<db>` inside a `<db>` at a template root (and a renders root) is flattened at every depth", () => {
    const E = `<db src="b.db">`;
    const r = errs(`<template>${DB}${E}<tr><td>x</td></tr></db><td>y</td></db></template>`);
    expect(r.map((d) => d.code)).toEqual([REP]);
    expect(r[0].message).toContain("at the root of a template that starts with a `<tr>`");
    expect(codes(`<template>${DB}${E}<col/></db>"t"<div/></db></template>`)).toEqual([REP]);
    // three deep, each inner `<db>` holding one child
    expect(codes(`<template>${DB}${E}<db src="c.db"><tr><td>x</td></tr></db></db><td>y</td></db></template>`)).toEqual([REP]);
    expect(codes(`<k1 d:int=3>\n</> renders ${DB}${E}<tr><td>y</td></tr></db><td>z</td></db>\n<table><tbody><k1/></tbody></table>`)).toEqual([REP]);
  });
  test("a declaration's renders used inside a `<tr>`: a `<td>` in its `<db>` is judged in the renders' own template", () => {
    expect(codes(`<k1 d:int=3>\n</> renders <span>${DB}<td>y</td></db></span>\n<table><tbody><tr><k1/></tr></tbody></table>`)).toEqual([REP]);
  });
});

describe("unchanged — what the page holds as written stays legal; a `<db>` in raw text stays refused", () => {
  test("legal nestings through a `<db>` compile clean", () => {
    expect(codes(`${DB}<p>ok</p></db>`)).toEqual([]);
    expect(codes(`<ul>${DB}<li>x</li></db></ul>`)).toEqual([]);
    expect(codes(`<svg>${DB}<circle/></db></svg>`)).toEqual([]);
    expect(codes(`<p>${DB}<span>x</span></db></p>`)).toEqual([]);
  });
  test("inside `<textarea>` the `<db>` itself is still refused as an element (as on base)", () => {
    const r = errs(`<textarea>${DB}"hi"</db></textarea>`);
    expect(r.map((d) => d.code)).toEqual([REP]);
    expect(r[0].message).toContain("`<db>` inside `<textarea>`");
  });
});
