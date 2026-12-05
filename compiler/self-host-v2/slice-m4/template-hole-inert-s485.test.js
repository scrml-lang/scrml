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
// wired there — a use inside is numbered, never mounted, and (lane s485-inert-use-records,
// g-boot-template-inert-use-records-built-s485) its record is not constructed either (print.scrml inertKids; the
// last describe below; an `as=` handle on such a use is a compile error, E-DECL-HANDLE-INERT, SPEC §24.6 item 4:
// slice-m4/inert-handle-refuse-s485.test.js; since s486-gate-reach no form gate names one either). A hole that
// needs no node (an `<effect>`, a body-top `${ const … }`, a `<request>`) is logic, wired as anywhere. A
// `<template>` in SVG / MathML is a foreign element: its children are live child nodes, as before.
//
// Every compiled case runs bootstrap-compiled scrml in happy-dom against the bootstrap runtime (the probe set:
// template-hole-fixtures-s485.js); the same shapes in a REAL browser, on the shipping path:
// template-hole-inert-chromium-s485.test.js (opt-in, SCRML_BROWSER_TESTS=1). happy-dom builds a `<template>`
// in SVG / MathML as an HTML one, so the foreign case is there only.

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram, instancesOf } from "../slice-m1/load-program.js";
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

// lane s485-inert-use-records (g-boot-template-inert-use-records-built-s485; SPEC §24.6 item 1). A use inside an
// HTML `<template>`'s content is never mounted, and now its record is not CONSTRUCTED either: no `mk_*` call, no
// nested records, no seeds. Before, the factory built it (and, recursively, the records its renders mounts) and
// computed every seed — for content nothing shows. Its NUMBER is kept (the numbering pins above), so its slot
// `inst.kids[k]` is left empty and the factory prints a comment there. The runtime registry
// (`rt.devtools.instances`, instancesOf) counts the records the page built.
describe("S485: an inert use's record is not constructed (numbering kept)", () => {
  const Q = `<kq t:string="c">\n  let <q:int=7/>\n</> renders <i>\${q}</i>`;
  const K5 = `<k5 t:string="c">\n</> renders <div><template><kq/></template><kq/></div>`;
  const KP2 = `<kp t:string="d">\n</> renders <i>\${t}:\${@c}</i>`;
  // a writable field whose seed reads a cell: a live seed (print.scrml seedLive), held and run at the mount
  const KL = `<kl t:string="c">\n  let <q:int=(@c + 1)/>\n</> renders <i>\${q}</i>`;
  const NEVER = (k, d) => `// kids[${k}] <${d}> is inside an HTML <template>'s content: inert, never constructed (SPEC §24.6)`;
  let n = 0;
  async function load(decls, view) {
    const { rt, out } = await loadProgram(clean(P(decls, view)).core, "s485rec-" + n++);
    return { js: out.js, count: (d) => instancesOf(rt, d).length };
  }
  // the text of the factory `mk_<name>…` in the emitted module
  const factory = (js, name) => new RegExp(`function mk_${name}\\w*\\(inst\\$[^)]*\\) \\{[\\s\\S]*?\\n\\}`).exec(js)[0];

  test("top level and in a declaration's renders: only the live uses' records are built (kq 2, k5 1 — before: kq 6, k5 2)", async () => {
    const { js, count } = await load(`${Q}\n${K5}`, `<template><kq/><k5/></template><kq/><k5/>`);
    expect(body()).toBe(`<template>[<!--kq--><!--k5-->]</template><i>7</i><!--kq--><div><template>[<!--kq-->]</template><i>7</i><!--kq--></div><!--k5-->`);
    expect([count("kq"), count("k5")]).toEqual([2, 1]);
    // the program's factory: kids 0 and 1 are a comment, kids 2 and 3 are built; <k5>'s: kid 0 a comment, kid 1 built
    const prog = factory(js, "program");
    expect(prog).toContain(NEVER(0, "kq"));
    expect(prog).toContain(NEVER(1, "k5"));
    expect(prog).not.toMatch(/kids\[[01] \/\*/);
    expect(prog).toMatch(/inst\$\.kids\[2 \/\* kq \*\/\] = mk_kq_\w+\(/);
    expect(prog).toMatch(/inst\$\.kids\[3 \/\* k5 \*\/\] = mk_k5_\w+\(/);
    const k5 = factory(js, "k5");
    expect(k5).toContain(NEVER(0, "kq"));
    expect(k5).toMatch(/inst\$\.kids\[1 \/\* kq \*\/\] = mk_kq_\w+\(/);
    expect((js.match(/= mk_kq_\w+\(/g) ?? []).length).toBe(2);
    click(document.getElementById("inc"));
    expect([count("kq"), count("k5")]).toEqual([2, 1]);
  });

  test("a live seed only an inert use holds is neither held nor computed", async () => {
    const { js, count } = await load(`${KL}\n${KP2}`, `<template><kl/></template><kp t="OUT"/>`);
    expect(body()).toBe(`<template>[<!--kl-->]</template><i>OUT:0</i><!--kp-->`);
    expect(count("kl")).toBe(0);
    expect(js).not.toContain("rt.hold(");
  });

  test("a held record whose renders has an inert use is seeded at its mount past the empty slot (rt.seedAll)", async () => {
    const { js, count } = await load(`${Q}\n${KL}\n<kd2 t:string="c">\n</> renders <div><template><kq/></template><kl/></div>`, `<kd2/>`);
    expect(js).toMatch(/rt\.hold\(inst\$\.kids\[0 \/\* kd2 \*\/\]\)/);
    expect(js).toContain("rt.seedAll(");
    expect(body()).toBe(`<div><template>[<!--kq-->]</template><i>1</i><!--kl--></div><!--kd2-->`);
    expect([count("kq"), count("kl"), count("kd2")]).toEqual([0, 1, 1]);
  });

  // s485-inert-handle-refuse: the printer's `as=` keep is gone — such a program never reaches it (E-DECL-HANDLE-INERT)
  test("an inert use with an `as=` handle is refused at compile time (it was kept constructed for the handle)", () => {
    const r = frontEnd(mods, [{ path: "t.scrml", src: P(Q, `<template><kq as=h/></template><b id="hv">\${@h.q}</b>`) }]);
    expect(r.diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual(["E-DECL-HANDLE-INERT"]);
  });

  // s486-gate-reach (g-boot-template-inert-use-gate-reach-s485): this was KEPT constructed because the form's gate
  // through `<*w/>` read `shared_w().kids[0]`. The gate no longer reaches an inert use (lower.scrml, the same
  // core.scrml mountedInert rule), so nothing names kid 0 and its record is not built: the gate names the live kid 1
  // only. The submit behaviour: slice-m4/gate-reach-inert-s486.test.js.
  test("an inert use behind a `<*w/>` in a form: the gate does not name it, and it is not constructed", async () => {
    const KQ = `<kq note:string="n">\n    let <email:string="" req length(>=5)/>\n        renders <input type="email" bind:value=@email/>\n</>\nrenders <span><*email/></span>`;
    const W = `<w note:string="w">\n    let <z:int=0/>\n</>\nrenders <div><template><kq/></template><kq/></div>`;
    const { js, count } = await load(`${KQ}\n${W}`, `<form><*w/><button type="submit">s</button></form>`);
    expect(js).toMatch(/rt\.gate\(scope\$, n\$\w+, \(\) => \[rt\.validity\(shared_w\w*\(\)\.kids\[1 \/\* kq \*\/\], 1 \/\* email \*\/\)\]\);/);
    expect(js).not.toMatch(/kids\[0 \/\* kq \*\/\], 1/);
    expect(factory(js, "w")).toContain(NEVER(0, "kq"));
    expect(count("kq")).toBe(1);
  });

  // happy-dom parses SVG / MathML content as HTML (see the header), so these are checked on the emitted module
  // here, and loaded in Chromium in template-hole-inert-chromium-s485.test.js (CTX there)
  test("contexts: an HTML `<template>` in `foreignObject` is inert (not built); in a declaration also rendered in `<svg>`, or under a bound `annotation-xml` `encoding`, it is live in one context (built)", () => {
    const js = (decls, view) => mods.print.printProgram(clean(P(decls, view)).core, "x.client.js", "scrml-runtime.js").js;
    const fo = js(Q, `<svg><foreignObject><template><kq/></template></foreignObject></svg><kq/>`);
    expect(factory(fo, "program")).toContain(NEVER(0, "kq"));
    expect((fo.match(/= mk_kq_\w+\(/g) ?? []).length).toBe(1);
    const G = `<kg t:string="c">\n  let <q:int=7/>\n</> renders <g>\${q}</g>`;
    const both = js(`${G}\n<kb t:string="c">\n</> renders <g><template><kg/></template><kg/></g>`, `<svg><kb/></svg><div><kb/></div>`);
    expect(both).not.toContain("never constructed");
    expect(factory(both, "kb")).toMatch(/inst\$\.kids\[0 \/\* kg \*\/\] = mk_kg_\w+\(/);
    // #2212 review F1: the HTML context first (the table ANDs every context, not only the first) — a use and a `<*kb/>`
    for (const view of [`<div><kb/></div><svg><kb/></svg>`, `<div><*kb/></div><svg><*kb/></svg>`]) {
      const hf = js(`${G}\n<kb t:string="c">\n</> renders <g><template><kg/></template><kg/></g>`, view);
      expect(hf).not.toContain("never constructed");
      expect(factory(hf, "kb")).toMatch(/inst\$\.kids\[0 \/\* kg \*\/\] = mk_kg_\w+\(/);
    }
    const M = `<km t:string="c">\n  let <q:int=7/>\n</> renders <mi>\${q}</mi>`;
    const enc = js(`${M}\nlet <enc:string="text/html"/>`, `<math><annotation-xml encoding=(@enc)><template><km/></template></annotation-xml></math>`);
    expect(enc).not.toContain("never constructed");
    expect(factory(enc, "program")).toMatch(/inst\$\.kids\[0 \/\* km \*\/\] = mk_km_\w+\(/);
  });
});
