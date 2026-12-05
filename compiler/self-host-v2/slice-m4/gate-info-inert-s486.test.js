// gate-info-inert-s486.test.js — lane s486-analyze-inert-gate item 6 (gap g-boot-gate-info-counts-inert-s486).
//
// Since s486-gate-reach (#2232) lower.scrml's submit gate skips a validated control inside an HTML
// `<template>`'s content, but analyze.scrml's validator pass still walked that content as markup: the
// compile reported I-FORM-SUBMIT-GATED naming the inert value, and the form got `novalidate`. The pass
// now skips inert content by the walk inertHandleDiags makes (core.scrml allInert over the positions an
// element is printed at). SPEC / ruling:
//  - §24.6 item 1: "A dynamic value written inside [an HTML `<template>`'s] content is inert … The
//    compiled page SHALL NOT update, wire or mount an inert value";
//  - §55.17.3 step 1: the gate covers "every value that carries validators … whose `bind:` is on a
//    native control inside the form";
//  - ruling:user-voice-scrml.md-S486-inert-template-not-gated ("your recs"): (Q1) a control inside
//    inert `<template>` content is NOT counted toward its form's gate; (Q2) a `form="id"` control inside
//    inert `<template>` content does not join that form's gate either.
// On the base: the `<template>` programs below report I-FORM-SUBMIT-GATED (`email` / `kq.email`) and
// carry `novalidate`; the `form="id"` one is gated (its submit blocked by a control never in the page).

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEndNoUnusedLint as frontEnd } from "../slice-m2/no-unused-lint.js";
import { loadProgram, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 120000 });
afterEach(() => expectNoPageErrors());

const run = (src) => frontEnd(mods, [{ path: "g.scrml", src }]);
const clean = (src) => {
  const r = run(src);
  expect(r.diags.filter((d) => d.severity === "Error").map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return r;
};
const gatedBy = (r) => r.infos.filter((i) => i.code === "I-FORM-SUBMIT-GATED").map((i) => i.message.split(" — ")[0]);
const $ = (sel) => document.querySelector(sel);
let seq = 0;
async function novalidate(src) {
  await loadProgram(clean(src).core, "s486gi-" + seq++);
  return $("form").hasAttribute("novalidate");
}
function submit() {
  const e = new window.SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: null });
  $("form").dispatchEvent(e);
  expectNoPageErrors();
}

const TOP = (form, extra = "") => `<program>
let <calls:int=0/>
let <email:string="" req length(>=5)/>
let <name:string="" req/>
function save() { @calls = @calls + 1; }
<main id="o">
${form}
${extra}
<b id="after">\${@calls}</b>
</main>
</program>
`;
const KQ = `<kq note:string="n">
    let <email:string="" req length(>=5)/>
        renders <input type="email" bind:value=@email/>
</>
renders <span><*email/></span>`;
const W = (renders) => `<w note:string="w">
    let <z:int=0/>
</>
renders ${renders}`;
const STAR = (renders) => `<program>
let <calls:int=0/>
${KQ}
${W(renders)}
function save() { @calls = @calls + 1; }
<main id="o">
<form onsubmit=save()><*w/><button type="submit">s</button></form>
<b id="after">\${@calls}</b>
</main>
</program>
`;

describe("Q1 — a validated control inside the form's own `<template>` content gates nothing", () => {
  test("no I-FORM-SUBMIT-GATED and no `novalidate`; the same control outside the `<template>` gates", async () => {
    const inert = TOP(`<form onsubmit=save()><template><input type="email" bind:value=@email/></template><button type="submit">s</button></form>`);
    expect(gatedBy(clean(inert))).toEqual([]);
    expect(await novalidate(inert)).toBe(false);
    const live = TOP(`<form onsubmit=save()><input type="email" bind:value=@email/><button type="submit">s</button></form>`);
    expect(gatedBy(clean(live))).toEqual(["this form's submit is gated by: email"]);
    expect(await novalidate(live)).toBe(true);
  });
  test("beside a live control: only the live value is named", async () => {
    const src = TOP(`<form onsubmit=save()><input bind:value=@name/><template><input type="email" bind:value=@email/></template><button type="submit">s</button></form>`);
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: name"]);
    expect(await novalidate(src)).toBe(true);
  });
  test("through `<*w/>` whose renders holds the control's use in a `<template>` (probe gateinert2)", async () => {
    const src = STAR(`<div><template><kq/></template></div>`);
    expect(gatedBy(clean(src))).toEqual([]);
    expect(await novalidate(src)).toBe(false);
    // the same renders without the `<template>` gates
    expect(gatedBy(clean(STAR(`<div><kq/></div>`)))).toEqual(["this form's submit is gated by: kq.email"]);
  });
  test("a `template` in SVG is a foreign element — its content is live, so it still counts", () => {
    const src = TOP(`<form onsubmit=save()><svg><template><foreignObject><input type="email" bind:value=@email/></foreignObject></template></svg><button type="submit">s</button></form>`);
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: email"]);
  });
});

// #2237 review MED-1 (~/.cache/scrml/review/s486-2237rev/nv/{inform,formattr}): an inert control that turned
// on `novalidate` without gating disabled the author's own native `required` — the form failed OPEN.
// §55.17.2 rule 2: "Every `novalidate` form is a gated form"; with the ruling's Q1 / Q2 an inert control
// makes no form gated, so it adds no `novalidate` (nor `data-scrml-gated`), and the native check stays.
describe("#2237 review MED-1 — an inert control never turns off the form's native validation", () => {
  const NATIVE = (inForm, outside) => TOP(`<form id="f" onsubmit=save()><input name="n" required/>${inForm}<button id="go" type="submit">s</button></form>`, outside);
  async function check(src) {
    expect(gatedBy(clean(src))).toEqual([]);
    await loadProgram(clean(src).core, "s486gi-" + seq++);
    const f = $("form");
    expect(f.hasAttribute("novalidate")).toBe(false);
    expect(f.hasAttribute("data-scrml-gated")).toBe(false);
    // `n` is empty and `required`: the browser's own constraint check blocks the submit
    expect(f.checkValidity()).toBe(false);
  }
  test("in the form's own `<template>` (nv/inform)", async () => {
    await check(NATIVE(`<template><input type="email" bind:value=@email/></template>`, ""));
  });
  test("a `form=\"f\"` control in a `<template>` outside the form (nv/formattr)", async () => {
    await check(NATIVE("", `<template><input type="email" form="f" bind:value=@email/></template>`));
  });
  test("a live gated control still gets `novalidate` (the scrml gate replaces the native check)", async () => {
    const src = NATIVE(`<input type="email" bind:value=@email/>`, "");
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: email"]);
    expect(await novalidate(src)).toBe(true);
  });
  test("an `if=`-hidden (unmounted, not inert) control still counts — RULED S472 \"mounted or not\"", async () => {
    const src = TOP(`<form id="f" onsubmit=save()><input type="email" if=@hide bind:value=@email/><button id="go" type="submit">s</button></form>`)
      .replace("let <calls:int=0/>", "let <calls:int=0/>\nlet <hide:bool=false/>");
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: email"]);
    expect(await novalidate(src)).toBe(true);
  });
});

describe("Q2 — a `form=\"id\"` control inside inert `<template>` content does not join that form's gate", () => {
  test("no I-FORM-SUBMIT-GATED, and the submit runs", async () => {
    const src = TOP(`<form id="f1" onsubmit=save()><button type="submit">s</button></form>`,
      `<template><input type="email" form="f1" bind:value=@email/></template>`);
    expect(gatedBy(clean(src))).toEqual([]);
    await loadProgram(clean(src).core, "s486gi-" + seq++);
    submit();
    expect($("#after").textContent).toBe("1");
  });
  test("outside the `<template>` the same control joins (unchanged, RULED S472)", () => {
    const src = TOP(`<form id="f1" onsubmit=save()><button type="submit">s</button></form>`,
      `<input type="email" form="f1" bind:value=@email/>`);
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: email"]);
  });
  test("its `form=` is still judged: an id naming no form stays E-FORM-OWNER-UNRESOLVED", () => {
    const src = TOP(`<form id="f1" onsubmit=save()><button type="submit">s</button></form>`,
      `<template><input type="email" form="nope" bind:value=@email/></template>`);
    expect(run(src).diags.map((d) => d.code)).toContain("E-FORM-OWNER-UNRESOLVED");
  });
});
