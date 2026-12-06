// gate-reach-inert-s486.test.js — lane s486-gate-reach (gap g-boot-template-inert-use-gate-reach-s485, MED).
// Run in happy-dom (the submit gate is the runtime's `rt.gate`, wired by the printer).
//
// Governing text. SPEC §24.6: "A dynamic value written inside that content is **inert**. This covers … a bound
// or reactive attribute, an event handler, `bind:` … a component use" and item 1: "The compiled page SHALL NOT
// update, wire or mount an inert value, at load or after any change. … no component use is mounted there."
// §55.17.3 step 1: "Mark `touched = true` on every **bound validated value** of the form — every value that
// carries validators … whose `bind:` is on a native control inside the form (the §55.17.2 rule 1 composed
// subtree)"; step 3: "If **any** of those values has `isValid == false`, cancel the submission".
//
// Before (origin/main 78b5a094e, Chromium and happy-dom): a form's gate counted a validated value bound inside
// an HTML `<template>`'s content — a control never in the page, never filled — so the submit was blocked on
// every attempt. Probes (~/.cache/scrml/review/s486-gate-reach/probes): `gatestar` (`<w>` renders
// `<div><template><kq/></template><kq/></div>`, `<form><*w/>…`: filling the one visible email and submitting
// never ran `save()`; the gate read `shared_w().kids[0]`, the inert use), `gateinert2` (only the inert use:
// no input shown, the form never submits while `@w.isValid` reads true), and the same through the form's own
// markup (`tplbind`), `<*w/>`'s own field (`starbind`), a use's shared value (`useshared`, `starshared`) and a
// kid of an inert kid (`nested`). Now the gate pass (lower.scrml) reads every list with its inert content cut
// (core.scrml inertPruned / mountedInert — the rule the printer uses for the records it does not construct).

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEndNoUnusedLint as frontEnd } from "../slice-m2/no-unused-lint.js";
import { loadProgram, expectNoPageErrors, warmLoadProgram, instancesOf } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 120000 });
afterEach(() => expectNoPageErrors());

const clean = (src) => {
  const r = frontEnd(mods, [{ path: "g.scrml", src }]);
  expect(r.diags.filter((d) => d.severity === "Error").map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return r.core;
};
const $ = (sel) => document.querySelector(sel);
const type = (el, v) => { el.value = v; el.dispatchEvent(new window.Event("input", { bubbles: true })); };
function submit() {
  expectNoPageErrors();
  const e = new window.SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: null });
  $("form").dispatchEvent(e);
  expectNoPageErrors();
  return e;
}
const after = () => $("#after").textContent;
// the gate's list of validity reads, as printed
// s486-analyze-inert-gate (#2237 review MED-1, §55.17.2 rule 2 "Every `novalidate` form is a gated form" +
// ruling:user-voice-scrml.md-S486-inert-template-not-gated): a form whose only validated controls are inert
// is NOT a gated form — analyze lists no gate for it, so nothing is printed (no `rt.gate`, no `novalidate`);
// gateList reads that as the empty list ("nothing gates"), as it read the `() => []` gate before.
// s486-analyze-next (#2239 review NIT-1): so an in-form case whose ONLY validated control is inert now pins
// analyze (no gate listed), not lower.scrml's cut, which never sees that form. Lower's in-form cut is pinned by
// "lower's own cut" below: the same inert markup beside a live validated control, so analyze lists the form and
// lower must print a gate equal to the live control's alone.
const gateList = (js) => {
  const m = /rt\.gate\(scope\$, n\$\w+, \(\) => \[(.*)\]\);/.exec(js);
  if (m === null) {
    expect(js).not.toContain("rt.gate(");
    return "";
  }
  return m[1];
};

// `<kq>`: one required email, bound to a visible input. `decls`: more declarations; `form`: the form's inside.
const KQ = `<kq note:string="n">
    let <email:string="" req length(>=5)/>
        renders <input type="email" bind:value=@email/>
</>
renders <span><*email/></span>`;
const prog = (decls, form, tail = "") => `<program>
let <calls:int=0/>
${KQ}
${decls}
function save() { @calls = @calls + 1; }
<main id="o">
<form onsubmit=save()>${form}<button type="submit">s</button></form>
<b id="after">\${@calls}${tail}</b>
</main>
</program>
`;
const W = (renders) => `<w note:string="w">
    let <z:int=0/>
</>
renders ${renders}`;

let seq = 0;
async function load(src) {
  const { rt, out } = await loadProgram(clean(src), "s486gate-" + seq++);
  return { js: out.js, rt };
}

describe("a form gate reaches no use inside an HTML `<template>`'s content (§24.6 item 1, §55.17.3)", () => {
  test("gatestar — `<*w/>` whose renders holds an inert `<kq/>` then a live one: the live field alone gates", async () => {
    const { js, rt } = await load(prog(W(`<div><template><kq/></template><kq/></div>`), `<*w/>`));
    expect(gateList(js)).toMatch(/^rt\.validity\(shared_w\w*\(\)\.kids\[1 \/\* kq \*\/\], 1 \/\* email \*\/\)$/);
    expect(instancesOf(rt, "kq").length).toBe(1);
    const inputs = document.querySelectorAll("input");
    expect(inputs.length).toBe(1);
    // the visible field is empty: blocked (the live control still gates)
    expect(submit().defaultPrevented).toBe(true);
    expect(after()).toBe("0");
    // filled: the submit runs (main: blocked forever by the inert kid 0)
    type(inputs[0], "valid@example.com");
    submit();
    expect(after()).toBe("1");
  });

  test("gatectl (control) — the same without the `<template>`: blocked empty, runs when filled", async () => {
    const { js } = await load(prog(W(`<div><kq/></div>`), `<*w/>`));
    expect(gateList(js)).toMatch(/^rt\.validity\(shared_w\w*\(\)\.kids\[0 \/\* kq \*\/\], 1 \/\* email \*\/\)$/);
    expect(submit().defaultPrevented).toBe(true);
    expect(after()).toBe("0");
    type($("input"), "valid@example.com");
    submit();
    expect(after()).toBe("1");
  });

  test("gateinert2 — `<w>` renders only an inert `<kq/>`: nothing gates, the submit runs, `@w.isValid` agrees (true)", async () => {
    const { js, rt } = await load(prog(W(`<div><template><kq/></template></div>`), `<*w/>`, `|\${@w.isValid}`));
    expect(gateList(js)).toBe("");
    expect(js).toContain("// kids[0] <kq> is inside an HTML <template>'s content: inert, never constructed (SPEC §24.6)");
    expect(instancesOf(rt, "kq").length).toBe(0);
    expect(document.querySelectorAll("input").length).toBe(0);
    expect(after()).toBe("0|true");
    expect(submit().defaultPrevented).toBe(false);
    expect(after()).toBe("1|true");
  });

  test("gatedirect (unchanged) — a USE `<w/>`: its own fields gate through its renders' Reach; the inert use adds none", async () => {
    const { js } = await load(prog(W(`<div><template><kq/></template><kq/></div>`), `<w/>`));
    expect(gateList(js)).toBe("");
    expect(submit().defaultPrevented).toBe(true);
    expect(after()).toBe("0");
    type($("input"), "valid@example.com");
    submit();
    expect(after()).toBe("1");
  });

  test("nested — a live kid of an inert kid (`<template><v/></template>`, v renders `<kq/>`) is not named either", async () => {
    const V = `<v note:string="v">\n    let <z:int=0/>\n</>\nrenders <i><kq/></i>`;
    const { js, rt } = await load(prog(`${V}\n${W(`<div><template><v/></template><kq/></div>`)}`, `<*w/>`));
    expect(gateList(js)).toMatch(/^rt\.validity\(shared_w\w*\(\)\.kids\[1 \/\* kq \*\/\], 1 \/\* email \*\/\)$/);
    expect(instancesOf(rt, "kq").length).toBe(1);
    expect(instancesOf(rt, "v").length).toBe(0);
    type($("input"), "valid@example.com");
    submit();
    expect(after()).toBe("1");
  });
});

describe("the same rule for every list the gate reads — a bind in inert content gates nothing", () => {
  const EM = `let <email:string="" req length(>=5)/>`;
  test("tplbind — the form's own `<template>` holds a bound validated control", async () => {
    const { js } = await load(prog(EM, `<template><input type="email" bind:value=@email/></template>`));
    expect(gateList(js)).toBe("");
    expect(submit().defaultPrevented).toBe(false);
    expect(after()).toBe("1");
  });

  test("starbind — `<*w/>`'s OWN validated field bound only in a `<template>` of its renders", async () => {
    const WB = `<w note:string="w">\n    let <em:string="" req length(>=5)/>\n        renders <input type="email" bind:value=@em/>\n</>\nrenders <div><template><*em/></template></div>`;
    const { js } = await load(prog(WB, `<*w/>`));
    expect(gateList(js)).toBe("");
    expect(submit().defaultPrevented).toBe(false);
    expect(after()).toBe("1");
  });

  for (const [name, site] of [["useshared — a use `<w/>`", `<w/>`], ["starshared — `<*w/>`", `<*w/>`]]) {
    test(`${name}: a shared value bound by a use inside a \`<template>\` of w's renders`, async () => {
      const KS = `<ks note:string="n">\n    let <z:int=0/>\n</>\nrenders <span><input type="email" bind:value=@email/></span>`;
      const { js } = await load(prog(`${EM}\n${KS}\n${W(`<div><template><ks/></template></div>`)}`, site));
      expect(gateList(js)).toBe("");
      expect(submit().defaultPrevented).toBe(false);
      expect(after()).toBe("1");
    });
  }

  test("slot content at an inert `<slot/>` site gates nothing; at a live one it gates (passed-on content followed)", async () => {
    const IN = `<x note:string="x">\n    let <z:int=0/>\n</>\nrenders <div><template><slot/></template></div>`;
    const LIVE = `<x note:string="x">\n    let <z:int=0/>\n</>\nrenders <div><slot/></div>`;
    const PASS = (x) => `${x}\n<y note:string="y">\n    let <z:int=0/>\n</>\nrenders <p><x><slot/></x></p>`;
    const ctl = `<input type="email" bind:value=@email/>`;
    for (const [decls, site, gated] of [
      [IN, `<x>${ctl}</x>`, false], [LIVE, `<x>${ctl}</x>`, true],
      [PASS(IN), `<y>${ctl}</y>`, false], [PASS(LIVE), `<y>${ctl}</y>`, true],
    ]) {
      const js = mods.print.printProgram(clean(prog(`${EM}\n${decls}`, site)), "s.client.js", "scrml-runtime.js").js;
      expect([site, decls.includes("<template>"), gateList(js) !== ""]).toEqual([site, decls.includes("<template>"), gated]);
    }
  });
});

// #2239 review NIT-1 — lower.scrml's in-form cut (#2237), at the lower/print layer. Each inert shape above stands
// beside a live control bound to another validated value (`@pe`), so analyze lists the form as gated and lower prints
// its gate: the gate must be exactly the live control's (the inert value cut), and an empty submit is blocked by the
// live value alone.
describe("lower's own cut — inert markup beside a live validated control (the form stays gated)", () => {
  const EM = `let <email:string="" req length(>=5)/>\nlet <pe:string="" req/>`;
  const LIVE = `<input class="pe" bind:value=@pe/>`;
  const KS = `<ks note:string="n">\n    let <z:int=0/>\n</>\nrenders <span><input type="email" bind:value=@email/></span>`;
  const WB = `<w note:string="w">\n    let <em:string="" req length(>=5)/>\n        renders <input type="email" bind:value=@em/>\n</>\nrenders <div><template><*em/></template></div>`;
  const IN = `<x note:string="x">\n    let <z:int=0/>\n</>\nrenders <div><template><slot/></template></div>`;
  const js = (decls, form) => mods.print.printProgram(clean(prog(`${EM}\n${decls}`, form)), "l.client.js", "scrml-runtime.js").js;
  const only = () => gateList(js("", LIVE));
  test("control: the live control alone — one entry", () => {
    expect(only().match(/rt\.validity\(/g)).toHaveLength(1);
    expect(only()).toContain("/* pe */");
  });
  for (const [name, decls, form] of [
    ["tplbind", "", `<template><input type="email" bind:value=@email/></template>${LIVE}`],
    ["gateinert2", W(`<div><template><kq/></template></div>`), `<*w/>${LIVE}`],
    ["starbind", WB, `<*w/>${LIVE}`],
    ["useshared", `${KS}\n${W(`<div><template><ks/></template></div>`)}`, `<w/>${LIVE}`],
    ["starshared", `${KS}\n${W(`<div><template><ks/></template></div>`)}`, `<*w/>${LIVE}`],
    ["slot content at an inert `<slot/>`", IN, `<x><input type="email" bind:value=@email/></x>${LIVE}`],
  ]) {
    test(`${name}: the gate names the live value only`, async () => {
      const out = js(decls, form);
      expect(gateList(out)).toBe(only());
      await load(prog(`${EM}\n${decls}`, form));
      expect(submit().defaultPrevented).toBe(true);
      type($("input.pe"), "x");
      expect(submit().defaultPrevented).toBe(false);
      expect(after()).toBe("1");
    });
  }
});

describe("contexts: inert in EVERY context the renders is printed in (core.scrml mountedInert, the printer's rule)", () => {
  const js = (decls, form) => mods.print.printProgram(clean(prog(decls, form)), "c.client.js", "scrml-runtime.js").js;
  // `<kg>`: kq's field, rendered so it holds in SVG content too (a `<g>`, the control in `foreignObject`)
  const KG = `<kg note:string="n">
    let <email:string="" req length(>=5)/>
        renders <input type="email" bind:value=@email/>
</>
renders <g><foreignObject><*email/></foreignObject></g>`;
  test("a `template` in SVG is a foreign element whose children are live: its use is named", () => {
    const out = js(`${KG}\n${W(`<svg><template><kg/></template></svg>`)}`, `<*w/>`);
    expect(gateList(out)).toMatch(/kids\[0 \/\* kg \*\/\], 1 \/\* email \*\/\)/);
    expect(out).not.toContain("never constructed");
  });
  test("an HTML `<template>` in `foreignObject` is inert: not named, not built", () => {
    const out = js(W(`<svg><foreignObject><template><kq/></template></foreignObject></svg>`), `<*w/>`);
    expect(gateList(out)).toBe("");
    expect(out).toContain("never constructed");
  });
  test("a declaration printed in HTML and in SVG: a top-level `<template>` is live in SVG, so its use is built and named", () => {
    const out = js(`${KG}\n${W(`<template><kg/></template>`)}`, `<*w/><svg><*w/></svg>`);
    expect(gateList(out)).toMatch(/kids\[0 \/\* kg \*\/\], 1 \/\* email \*\/\)/);
    expect(out).not.toContain("never constructed");
  });
});

// ---------------------------------------------------------------------------
// S486 (lane s486-gate-template-rule) — the #2232 review's LOW-2: two parts of the inert rule its tests did not
// pin (a mutant of each survived them). M1: an element INSIDE template content keeps its children inert
// (core.scrml childPositions, `posInert(p) ||`). M2: a use standing in inert content passes on inert slot
// content (core.scrml slotContentPos, `|| posInert(p)`).
// ---------------------------------------------------------------------------
describe("pins — the inert flag is carried down (review LOW-2 mutants M1, M2)", () => {
  test("M1 — a use nested in elements inside the content (`<template><span><b><kq/></b></span></template>`) is not named; the live kid is kids[1]", async () => {
    const { js, rt } = await load(prog(W(`<div><template><span><b><kq/></b></span></template><kq/></div>`), `<*w/>`));
    expect(gateList(js)).toMatch(/^rt\.validity\(shared_w\w*\(\)\.kids\[1 \/\* kq \*\/\], 1 \/\* email \*\/\)$/);
    expect(instancesOf(rt, "kq").length).toBe(1);
    type($("input"), "valid@example.com");
    submit();
    expect(after()).toBe("1");
  });

  test("M2 — content passed on out of a `<template>` (`y` renders `<template><x><slot/></x></template>`, x's `<slot/>` live): inert, nothing gates", async () => {
    const X = `<x note:string="x">\n    let <z:int=0/>\n</>\nrenders <div><slot/></div>`;
    const Y = `<y note:string="y">\n    let <z:int=0/>\n</>\nrenders <template><x><slot/></x></template>`;
    const { js } = await load(prog(`let <email:string="" req length(>=5)/>\n${X}\n${Y}`, `<y><input type="email" bind:value=@email/></y>`));
    expect(gateList(js)).toBe("");
    expect(document.querySelectorAll("input").length).toBe(0);
    expect(submit().defaultPrevented).toBe(false);
    expect(after()).toBe("1");
  });
});

// ---------------------------------------------------------------------------
// S486 (lane s486-gate-template-rule) — RULED (ruling:user-voice-scrml.md-S486-inert-template-not-gated), SPEC
// §55.17.3 "The HTML form owner": a control inside an HTML `<template>`'s content does not join the gate of the
// form its `form` attribute names either; S472's "mounted or not" stays for a control the page can mount (an
// `if=`-hidden one). The #2232 review's LOW-1: lower.scrml programExt walked the program's markup with no inert
// cut, so a `form="f"` control in a `<template>` kept f blocked forever (no input in the page, blocked empty and
// "filled").
// ---------------------------------------------------------------------------
describe("the HTML form owner (`form=\"id\"`) and inert content (§55.17.3, S486 ruling Q2)", () => {
  const owner = (outside) => `<program>
let <calls:int=0/>
let <show:boolean=false/>
let <email:string="" req length(>=5)/>
function save() { @calls = @calls + 1; }
<main id="o">
<form id="f" onsubmit=save()><button type="submit">s</button></form>
${outside}
<b id="after">\${@calls}</b>
</main>
</program>
`;
  const CTL = `<input type="email" form="f" bind:value=@email/>`;

  test("Q2 repro — a `form=\"f\"` control inside a `<template>` outside f: f's gate is empty and the submit runs", async () => {
    const { js } = await load(owner(`<template>${CTL}</template>`));
    expect(gateList(js)).toBe("");
    expect(document.querySelectorAll("input").length).toBe(0);
    expect(submit().defaultPrevented).toBe(false);
    expect(after()).toBe("1");
  });

  test("…nested in elements and an `if=` arm inside the content: still inert, still not joined", async () => {
    const { js } = await load(owner(`<template><div><p if=@show>${CTL}</p></div></template>`));
    expect(gateList(js)).toBe("");
    expect(submit().defaultPrevented).toBe(false);
    expect(after()).toBe("1");
  });

  test("…a `form=\"f\"` control in f's OWN `<template>` content joins nothing either", async () => {
    const src = owner("").replace(`<form id="f" onsubmit=save()>`, `<form id="f" onsubmit=save()><template>${CTL}</template>`);
    const { js } = await load(src);
    expect(gateList(js)).toBe("");
    expect(submit().defaultPrevented).toBe(false);
    expect(after()).toBe("1");
  });

  test("S472 \"mounted or not\" kept — an `if=`-hidden `form=\"f\"` control still joins f: blocked while required and empty", async () => {
    const { js } = await load(owner(`<div if=@show>${CTL}</div>`));
    expect(gateList(js)).toMatch(/^rt\.validity\(inst\$, \d+ \/\* email \*\/\)$/);
    expect(document.querySelectorAll("input").length).toBe(0);
    expect(submit().defaultPrevented).toBe(true);
    expect(after()).toBe("0");
  });

  test("control — the same control live outside f joins it: blocked empty, runs when filled", async () => {
    const { js } = await load(owner(CTL));
    expect(gateList(js)).toMatch(/^rt\.validity\(inst\$, \d+ \/\* email \*\/\)$/);
    expect(submit().defaultPrevented).toBe(true);
    expect(after()).toBe("0");
    type($("input"), "valid@example.com");
    submit();
    expect(after()).toBe("1");
  });

  test("a `template` in SVG is a foreign element: a `form=\"f\"` control in its `foreignObject` stays live and joins f", async () => {
    const { js } = await load(owner(`<svg><template><foreignObject>${CTL}</foreignObject></template></svg>`));
    expect(gateList(js)).toMatch(/^rt\.validity\(inst\$, \d+ \/\* email \*\/\)$/);
  });

  test("an HTML `<template>` back in HTML (`<svg><foreignObject><template>…`) is inert: not joined (printed gate; happy-dom refuses this page)", () => {
    const js = mods.print.printProgram(clean(owner(`<svg><foreignObject><template>${CTL}</template></foreignObject></svg>`)), "o.client.js", "scrml-runtime.js").js;
    expect(gateList(js)).toBe("");
  });

  // #2237 review LOW-1: programExt's cut also reads the `<slot/>` position table (core.scrml slotContentPos), so
  // slot content is judged where the used declaration's `<slot/>` stands. Mutant M2 (programExt handed an EMPTY
  // slot-position table) passed every test above and returned these shapes to blocked-forever (fail closed).
  const withX = (renders, outside) =>
    owner(outside).replace(`function save()`, `<x note:string="x">\n    let <z:int=0/>\n</>\nrenders ${renders}\nfunction save()`);
  const printed = (src) => mods.print.printProgram(clean(src), "o.client.js", "scrml-runtime.js").js;

  test("M2 pin (A10) — a `form=\"f\"` control in slot content placed at an inert `<slot/>` (`<div><template><slot/></template></div>`): not joined, the submit runs", async () => {
    const { js } = await load(withX(`<div><template><slot/></template></div>`, `<x>${CTL}</x>`));
    expect(gateList(js)).toBe("");
    expect(document.querySelectorAll("input").length).toBe(0);
    expect(submit().defaultPrevented).toBe(false);
    expect(after()).toBe("1");
  });

  test("…control: the same slot content at a live `<slot/>` joins f (blocked empty, runs when filled)", async () => {
    const { js } = await load(withX(`<div><slot/></div>`, `<x>${CTL}</x>`));
    expect(gateList(js)).toMatch(/^rt\.validity\(inst\$, \d+ \/\* email \*\/\)$/);
    expect(submit().defaultPrevented).toBe(true);
    expect(after()).toBe("0");
    type($("input"), "valid@example.com");
    submit();
    expect(after()).toBe("1");
  });

  // B2 / B3: `x` renders `<template><slot/></template>` and is used once in HTML (its `<template>` is HTML: the
  // slot inert) and once in SVG (a foreign `template`: the slot live). Slot content is judged per use.
  test("M2 pin (B2) — x used in HTML and in SVG, the control in the SVG use's slot content: live there, joins f", () => {
    const js = printed(withX(`<template><slot/></template>`,
      `<x><i>a</i></x><svg><x><foreignObject>${CTL}</foreignObject></x></svg>`));
    expect(gateList(js)).toMatch(/^rt\.validity\(inst\$, \d+ \/\* email \*\/\)$/);
  });

  test("M2 pin (B3) — the same pair, the control in the HTML use's slot content: inert there, not joined", () => {
    const js = printed(withX(`<template><slot/></template>`,
      `<x>${CTL}</x><svg><x><foreignObject><i>a</i></foreignObject></x></svg>`));
    expect(gateList(js)).toBe("");
  });
});
