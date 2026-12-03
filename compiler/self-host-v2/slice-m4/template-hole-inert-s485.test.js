// template-hole-inert-s485.test.js — lane s485-tplhole-runtime (g-boot-html-template-element-hole-crash-s484).
//
// Ruling: ruling:user-voice-scrml.md-S484-template-hole-runtime-fix — the owner chose "Fix bootstrap at run
// time (Recommended)": keep SPEC §52.8; make holes inside HTML `<template>` content work at run time in the
// bootstrap. It supersedes ruling:user-voice-scrml.md-S484-template-hole-refuse.
//
// Before: a hole inside an HTML `<template>` — a `${}`, an element with a run-time attribute (`if=`, `show=`,
// `class:`, an event, `bind:`, a bound one), a use, an `<each>` / `<match>` / `<slot/>`, a `${ for … lift }` —
// compiled, and the page died at load: the printer addressed it through the `<template>`'s child nodes, but
// an HTML-parsed `<template>` has none (its content is a separate DocumentFragment, `template.content`, HTML
// §4.12.3), so `rt.at` read `undefined.childNodes` ("Cannot read properties of undefined (reading
// 'childNodes')", or the same on `parentNode` / `style` / `addEventListener` …) and NOTHING of the program
// rendered.
//
// Now (print.scrml inertHoles): such a hole is printed in the content as it is anywhere — its static markup
// and its placeholder — and is never wired. SPEC names no meaning for a reactive hole in inert content; the
// semantic oracle is impl#1, measured in Chromium (lane probes): its wiring looks nodes up through the
// document, which never reaches a `<template>`'s content, so the content stays the static markup at load and
// after every change (no value shown, no listener, no `<each>` row, no `if=` arm, no use mounted). The
// bootstrap now leaves it the same (ruling:user-voice-scrml.md-S485-template-content-inert): nothing is mounted or
// wired there — a use inside still has its record constructed and numbered, never mounted (print.scrml inertHoles;
// g-boot-template-inert-use-records-built-s485). A hole that
// needs no node (an `<effect>`, a body-top `${ const … }`, a `<request>`) is logic, wired as anywhere. A
// `<template>` in SVG / MathML is a foreign element: its children are live child nodes, as before.
//
// Every compiled case runs bootstrap-compiled scrml in happy-dom against the bootstrap runtime (the probe set:
// template-hole-fixtures-s485.js); the same shapes in a REAL browser, on the shipping path:
// template-hole-inert-chromium-s485.test.js (opt-in, SCRML_BROWSER_TESTS=1). happy-dom builds a `<template>`
// in SVG / MathML as an HTML one, so the foreign case is there only.

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";
import { P, ser, KINDS, POS } from "./template-hole-fixtures-s485.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 120000 });
afterEach(() => { expectNoPageErrors(); });

const clean = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  expect(r.diags.filter((d) => d.severity === "Error").map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return r;
};

// the inside of #o without the `#after` / `#inc` tail
const body = () => {
  const o = document.getElementById("o");
  expect(o).not.toBeNull();
  return [...o.childNodes].filter((n) => !(n.nodeType === 1 && (n.id === "after" || n.id === "inc"))).map(ser).join("");
};

let seq = 0;
// load `src`; the body at load and after `#inc`, and `#after` (a hole after the `<template>`) both times
async function look(src) {
  await loadProgram(clean(src).core, "s485tpl-" + seq++);
  const at = { body: body(), after: document.getElementById("after").textContent };
  click(document.getElementById("inc"));
  const then = { body: body(), after: document.getElementById("after").textContent };
  return [at, then];
}

describe("S485: every hole kind inside an HTML `<template>` — the page loads; the content is printed and inert", () => {
  for (const [name, [decls, view, want]] of Object.entries(KINDS)) {
    test(name, async () => {
      const [at, then] = await look(P(decls, view));
      expect(at.body).toBe(want);
      expect(then.body).toBe(want);
      // the rest of the page is live: a hole after the `<template>` renders and updates
      expect([at.after, then.after]).toEqual(["0", "1"]);
    });
  }
});

describe("S485: a `<template>` hole in every position — the page loads; the content is inert", () => {
  for (const [name, [decls, view, want]] of Object.entries(POS)) {
    test(name, async () => {
      const [at, then] = await look(P(decls, view));
      expect([at.body, then.body]).toEqual(want);
      expect([at.after, then.after]).toEqual(["0", "1"]);
    });
  }
});

describe("S485: what stays live around and beside an inert `<template>`", () => {
  test("the `<template>` element's own attributes and `if=` are wired (it is in the page; only its content is inert)", async () => {
    const [at, then] = await look(P("", `<template title=(@s) id="tt"><span>\${@c}</span></template>`));
    expect([at.body, then.body]).toEqual([`<template id="tt" title="a">[<span><!----></span>]</template>`, `<template id="tt" title="b">[<span><!----></span>]</template>`]);
    const [a2, t2] = await look(P("", `<template if=(@c == 0)><span>\${@c}</span></template>`));
    expect([a2.body, t2.body]).toEqual([`<template>[<span><!----></span>]</template><!--if-->`, `<!--if-->`]);
  });

  test("a use after an inert use mounts its own instance (instance numbering kept) — top level and in a declaration's renders", async () => {
    const Q = `<kq t:string="c">\n  let <q:int=7/>\n</> renders <i>\${q}</i>`;
    const [at] = await look(P(Q, `<template><kq/></template><kq/>`));
    expect(at.body).toBe(`<template>[<!--kq-->]</template><i>7</i><!--kq-->`);
    const [a2] = await look(P(`${Q}\n<k5 t:string="c">\n</> renders <div><template><kq/></template><kq/></div>`, `<k5/>`));
    expect(a2.body).toBe(`<div><template>[<!--kq-->]</template><i>7</i><!--kq--></div><!--k5-->`);
  });

  // r1 (review MED-1): the pin above uses the same declaration with the same props on both sides, so it cannot
  // tell WHICH record the live use rendered. These give the inert and the live use different props / different
  // declarations and assert on the live text: an off-by-one in the kid count (an inert use not counted) draws the
  // live use from the inert use's record — `IN:0`, or `c:0` from a `kk` record — silently, with no error.
  const KP = `<kp t:string="d">\n</> renders <i>\${t}:\${@c}</i>\n<kk t:string="c">\n</> renders <u>\${@c}k</u>`;
  test("instance numbering: an inert `<kp t=\"IN\"/>` then a live `<kp t=\"OUT\"/>` — the live one renders OUT (top level)", async () => {
    const [at, then] = await look(P(KP, `<template><kp t="IN"/></template><kp t="OUT"/>`));
    expect([at.body, then.body]).toEqual([`<template>[<!--kp-->]</template><i>OUT:0</i><!--kp-->`, `<template>[<!--kp-->]</template><i>OUT:1</i><!--kp-->`]);
  });
  test("instance numbering: an inert `<kp t=\"IN\"/>` then a live `<kp t=\"OUT\"/>` in a declaration's renders", async () => {
    const [at, then] = await look(P(`${KP}\n<kd t:string="c">\n</> renders <div><template><kp t="IN"/></template><kp t="OUT"/></div>`, `<kd/>`));
    expect([at.body, then.body]).toEqual([`<div><template>[<!--kp-->]</template><i>OUT:0</i><!--kp--></div><!--kd-->`, `<div><template>[<!--kp-->]</template><i>OUT:1</i><!--kp--></div><!--kd-->`]);
  });
  test("instance numbering: an inert `<kk/>` then a live `<kp t=\"OUT\"/>` — different declarations (top level and in a declaration)", async () => {
    const [at, then] = await look(P(KP, `<template><kk/></template><kp t="OUT"/>`));
    expect([at.body, then.body]).toEqual([`<template>[<!--kk-->]</template><i>OUT:0</i><!--kp-->`, `<template>[<!--kk-->]</template><i>OUT:1</i><!--kp-->`]);
    const [a2, t2] = await look(P(`${KP}\n<kd t:string="c">\n</> renders <div><template><kk/></template><kp t="OUT"/></div>`, `<kd/>`));
    expect([a2.body, t2.body]).toEqual([`<div><template>[<!--kk-->]</template><i>OUT:0</i><!--kp--></div><!--kd-->`, `<div><template>[<!--kk-->]</template><i>OUT:1</i><!--kp--></div><!--kd-->`]);
  });

  test("logic in a `<template>` (a body-top `${ const }`, an `<effect>`) runs as anywhere", async () => {
    const [at] = await look(P("", `<template><i>\${ const z: int = 5; }</i></template><b id="zz">\${z}</b>`));
    expect(at.body).toBe(`<template>[<i></i>]</template><b id="zz">5</b>`);
    const r = clean(P("", `<template><effect deps=[@c]/></template>`));
    const js = mods.print.printProgram(r.core, "e.client.js", "scrml-runtime.js").js;
    expect(js).toContain("rt.effectOn(scope$, [inst$.fields[0 /* c */]], () => {});");
  });
});

describe("S485 emission: no node inside an HTML `<template>`'s content is addressed or wired", () => {
  test("the content keeps its placeholders; no rt.at / rt.text / rt.on / rt.each / rt.cond for it", () => {
    const r = clean(P("", `<template><span>\${@c}</span><span show=(@c == 0) onclick={ @c = 1; }>s</span><ul><each in=@xs><li>\${@.}</li></each></ul></template>`));
    const out = mods.print.printProgram(r.core, "x.client.js", "scrml-runtime.js");
    expect(out.html).toContain(`<template><span><!----></span><span>s</span><ul><!--each--></ul></template><b id="after"><!----></b>`);
    // only `#after` (0_1_0) and `#inc` (0_2) are addressed; one rt.text (#after), one rt.on (#inc)
    expect([...out.js.matchAll(/rt\.at\(root\$, ([\d, ]+)\)/g)].map((m) => m[1])).toEqual(["0, 1, 0", "0, 2"]);
    expect((out.js.match(/rt\.text\(/g) ?? []).length).toBe(1);
    expect((out.js.match(/rt\.on\(/g) ?? []).length).toBe(1);
    expect(out.js).not.toContain("rt.each(");
    expect(out.js).not.toContain("rt.show(");
  });
});
