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

// s486-analyze-next (#2239 review MED-1, ~/.cache/scrml/review/s486-2239rev/nv/p9; probes P9 P10 Q6 P12) — a
// `<template>` inside a CHILD FIELD's `renders`, shown through `<*em3/>`: the walk inlines that renders in place
// (the same place lower.scrml lowers it), but the "does the program hold a `<template>`" gate read only the
// declarations' renders and state-child bodies, so the index came back empty and the control counted: the form
// got `novalidate` + `data-scrml-gated="kq.em3"` with nothing gated, and Chromium ran `save()` with the native
// `required` `n` empty. Now no `novalidate` (§55.17.2 rule 2: "Every `novalidate` form is a gated form").
describe("#2239 review MED-1 — a `<template>` in a child field's `renders`, reached through `<*em3/>`", () => {
  const KF = (fieldRenders, renders = `<span><*em3/></span>`) => `<kq note:string="n">
    let <em3:string="" req length(>=5)/>
        renders ${fieldRenders}
</>
renders ${renders}`;
  const FORM = (decls, inner) => `<program>
let <calls:int=0/>
${decls}
function save() { @calls = @calls + 1; }
<main id="o">
<form id="f" onsubmit=save()><input name="n" required/>${inner}<button id="go" type="submit">s</button></form>
<b id="after">\${@calls}</b>
</main>
</program>
`;
  async function nativeOnly(src) {
    expect(gatedBy(clean(src))).toEqual([]);
    await loadProgram(clean(src).core, "s486gi-" + seq++);
    const f = $("form");
    expect(f.hasAttribute("novalidate")).toBe(false);
    expect(f.hasAttribute("data-scrml-gated")).toBe(false);
    expect(f.checkValidity()).toBe(false);   // `n` is empty and `required`: the browser's own check blocks
  }
  const TPL = `<template><input type="email" bind:value=@em3/></template>`;
  test("p9 — `<*kq/>` in the form: no `novalidate`, no `data-scrml-gated`, the native check stays", async () => {
    await nativeOnly(FORM(KF(TPL), `<*kq/>`));
  });
  test("P10 — the same through a use `<kq/>`", async () => {
    await nativeOnly(FORM(KF(TPL), `<kq/>`));
  });
  test("Q6 — the `<template>` nested in a `<span>` of the field's renders", async () => {
    await nativeOnly(FORM(KF(`<span>${TPL}</span>`), `<*kq/>`));
  });
  test("control (nv/ctl) — the field's control live in a `<span>`: gated, `novalidate`, the empty value blocks", async () => {
    const src = FORM(KF(`<span><input type="email" bind:value=@em3/></span>`), `<*kq/>`);
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: kq.em3"]);
    expect(await novalidate(src)).toBe(true);
    submit();
    expect($("#after").textContent).toBe("0");
  });
  test("P11 — the field's live control shown only by a `<*em3/>` inside a `<template>`: not counted", async () => {
    await nativeOnly(FORM(KF(`<input type="email" bind:value=@em3/>`, `<span><template><*em3/></template></span>`), `<kq/>`));
  });
  // #2239 review LOW-1: the per-element "live wins" merge — the same control printed inside a `<template>` AND
  // live — is load-bearing in the fail-OPEN direction (mutant M1 dropped it: the form lost its gate, an invalid
  // live value submitted).
  test("P12 — the field's control shown both inside a `<template>` and live: the live one gates", async () => {
    const src = FORM(KF(`<input type="email" bind:value=@em3/>`, `<span><template><*em3/></template><*em3/></span>`), `<kq/>`);
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: kq.em3"]);
    expect(await novalidate(src)).toBe(true);
    submit();
    expect($("#after").textContent).toBe("0");
    const live = [...document.querySelectorAll("input[type=email]")];
    expect(live.length).toBe(1);
    live[0].value = "abcdef";
    live[0].dispatchEvent(new window.Event("input", { bubbles: true }));
    submit();
    expect($("#after").textContent).toBe("1");
  });
});

// s486-analyze-next — an element no walk reaches, in a program holding a `<template>`, fails CLOSED: it binds
// (the form is listed, so lower prints its gate) but adds no `novalidate` (the native checks stay armed). Either
// answer alone fails open one way: "live" gives `novalidate` with nothing gated when lower cuts it; "inert" gives
// no gate at all when lower keeps it. A declaration printed nowhere is such markup: its form keeps the gate,
// and (unlike before) takes no `novalidate`.
describe("an element no walk reaches: gated, no `novalidate` (fail closed)", () => {
  const SRC = (tpl) => `<program>
let <calls:int=0/>
let <email:string="" req length(>=5)/>
<dd note:string="d">
    let <z:int=0/>
</>
renders <form id="g" onsubmit=save()><input type="email" bind:value=@email/><button type="submit">s</button></form>
function save() { @calls = @calls + 1; }
<main id="o">
${tpl}
<form id="f" onsubmit=save()><input name="n" required/><button id="go" type="submit">s</button></form>
<b id="after">\${@calls}</b>
</main>
</program>
`;
  const formAttrs = (r) => {
    const dd = r.core.decls.find((d) => d.sym.hint === "dd");
    const form = dd.renders.find((v) => v.variant === "El" && v.data.tag === "form");
    return form.data.attrs.map((a) => (a.variant === "Static" ? a.data.name : a.variant)).filter((n) => n === "Gate" || n === "novalidate");
  };
  test("`<dd>` is printed nowhere and the program holds a `<template>`: its form is gated, without `novalidate`", () => {
    expect(formAttrs(clean(SRC(`<template><p>t</p></template>`)))).toEqual(["Gate"]);
  });
  test("control — no `<template>` in the program: nothing is inert, every element counts as before", () => {
    expect(formAttrs(clean(SRC("")))).toEqual(["Gate", "novalidate"]);
  });
});

// s487-analyze-folds (#2243 review LOW-1, ~/.cache/scrml/review/s486-2243rev/nv/U3-db) — a `<db>` renders its
// children in place (lower.scrml `.MDb :> lowerNodes(c, e.kids)`), so the inert walk reads them in place too.
// It skipped them: a LIVE validated control in `<db>` children was "not reached" whenever the program held a
// `<template>` anywhere, and lost its form's `novalidate` (fail closed, but against §55.17.2 rule 1: "The
// compiler SHALL add `novalidate` to every `<form>` whose markup contains a native control carrying an
// attribute lowered under §55.17.1", and dependent on unrelated markup).
describe("#2243 review LOW-1 — a control in `<db>` children is judged where the `<db>` stands", () => {
  const DB = (inner) => `<form id="f" onsubmit=save()><input name="n" required/><db src="x.db">${inner}</db><button id="go" type="submit">s</button></form>`;
  const LIVE = `<input type="email" bind:value=@email/>`;
  test("live in `<db>` children, an unrelated `<template>` in the program: gated, with `novalidate`", async () => {
    const src = TOP(DB(LIVE), `<template><p>x</p></template>`);
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: email"]);
    expect(await novalidate(src)).toBe(true);
    expect($("form").getAttribute("data-scrml-gated")).toBe("email");
  });
  test("control — no `<template>` anywhere: the same (unchanged)", async () => {
    const src = TOP(DB(LIVE));
    expect(gatedBy(clean(src))).toEqual(["this form's submit is gated by: email"]);
    expect(await novalidate(src)).toBe(true);
  });
  test("inside a `<template>` within `<db>` children: inert — not gated, no `novalidate`", async () => {
    const src = TOP(DB(`<template>${LIVE}</template>`));
    expect(gatedBy(clean(src))).toEqual([]);
    expect(await novalidate(src)).toBe(false);
  });
});
