// annotation-xml-dynamic-encoding-s484.test.js — lane s484-annotation-xml: the children of a MathML
// `annotation-xml` whose `encoding` is BOUND are built in both contexts the HTML parser can build them in,
// and chosen by the value at run time (g-boot-printer-annotation-xml-dynamic-encoding-ns-s483; ruling
// S484-annotation-xml-both-contexts, user-voice-scrml.md §S484 item 4: "build both contexts and choose by
// the value at run time").
//
// HTML §13.2.6.5: an `annotation-xml` is an HTML integration point when its start tag has an `encoding`
// that is an ASCII case-insensitive match for `text/html` or `application/xhtml+xml` — its children are
// HTML; otherwise they are MathML (`svg` opens SVG). Before this lane the printer read only a STATIC
// `encoding` (print.scrml elChildNs → staticAttrValue), so a bound one was read as none and the children
// were built as MathML whatever the value. Now the element is printed with one choice hole and its
// children twice (templates `…/<path>.enc` HTML, `…/<path>.enc@annot` `data-scrml-ns="annot"`), as the two arms of
// `rt.cond` tested by `rt.htmlEncoding(<value>)`. A static `encoding` (or none) prints as before.
//
// Every case runs on the SHIPPING path (scripts/scrml-boot.ts compileSource). Namespaces against
// Chromium's own parser: compiler/tests/browser/annotation-xml-dynamic-encoding-chromium-s484.browser.test.js
// (happy-dom does not build MathML content under `annotation-xml` as the HTML parser does).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { htmlEncoding } from "../slice-m1/runtime/runtime.js";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s484-annotation-xml-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function compile(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  return compileSource(file);
}
async function client(src) {
  const res = await compile(src);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  return res.client;
}
const P = (body) => `<program>\nlet <enc:string="text/html"/>\n${body}\n<p id="z">end</p>\n</program>\n`;

describe("rt.htmlEncoding — the HTML parser's integration-point rule for a bound value", () => {
  test("text/html and application/xhtml+xml, ASCII case-insensitive", () => {
    for (const v of ["text/html", "TEXT/HTML", "Text/Html", "application/xhtml+xml", "APPLICATION/XHTML+XML"]) expect(htmlEncoding(v)).toBe(true);
  });
  test("anything else, an absent value and a boolean are not (no trimming; only ASCII letters fold)", () => {
    for (const v of ["", "x", "text/html ", " text/html", "text/htm", "application/mathml+xml", "text/htmİ", null, undefined, false, true, 0])
      expect(htmlEncoding(v)).toBe(false);
  });
});

describe("emission: a bound `encoding` prints the children in both contexts, chosen at run time", () => {
  test("the element holds one choice hole; HTML and MathML templates; rt.cond on rt.htmlEncoding(value)", async () => {
    const c = await client(P(`<main id="o"><math><annotation-xml encoding=(@enc)><a>t</a><circle r="1"/></annotation-xml></math></main>`));
    expect(c.html).toContain(`<math><annotation-xml><!--encoding--></annotation-xml></math>`);
    expect(c.html).toMatch(/<template id="scrml:program\/0_0_0_0\.enc" data-scrml-shape="\d+"><a>t<\/a><circle r="1"><\/circle><\/template>/);
    expect(c.html).toMatch(/<template id="scrml:program\/0_0_0_0\.enc@annot" data-scrml-ns="annot" data-scrml-shape="\d+"><math><annotation-xml><a>t<\/a><circle r="1"><\/circle><\/annotation-xml><\/math><\/template>/);
    expect(c.js).toContain(`rt.attr(scope$, n$0_0_0, "encoding", () => `);
    expect(c.js).toMatch(/rt\.cond\(scope\$, n\$0_0_0_0, \[\{ test: \(\) => rt\.htmlEncoding\([^\n]*\), render: \(scope\$, anchor\$\) => \{/);
    expect(c.js).toContain(`rt.template("scrml:program/0_0_0_0.enc")`);
    expect(c.js).toContain(`} }, { test: () => true, render: (scope$, anchor$) => {`);
    expect(c.js).toContain(`rt.template("scrml:program/0_0_0_0.enc@annot")`);
  }, 120000);

  test("slot content inside it is printed for both contexts (the r12 probe: fills keyed html / annot)", async () => {
    const c = await client(P(`<m t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><slot/></annotation-xml></math>\n<main id="o"><m><a>t</a><circle r="1"/></m></main>`));
    expect(c.js).toContain(`rt.slot(scope$, n$0, slot$ && slot$.html);`);
    expect(c.js).toContain(`rt.slot(scope$, n$0, slot$ && slot$.annot);`);
    expect(c.html).toContain(`.slot@annot" data-scrml-ns="annot"`);
  }, 120000);

  test("a component in the children of a declaration's renders is MOUNTED (created with the record), in both arms", async () => {
    const K = `<k t:string="c">\n  let <c:int=0/>\n</> renders <a>\${c}</a>`;
    const c = await client(P(`${K}\n<w t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><k/><k/></annotation-xml></math>\n<main id="o"><w/></main>`));
    // the two arms mount kids 0 and 1, in the HTML and the MathML render of <k>
    const kids = [...c.js.matchAll(/const i\$0 = inst\$\.kids\[(\d) \/\* k \*\/\];/g)].map((m) => m[1]);
    const kids1 = [...c.js.matchAll(/const i\$1 = inst\$\.kids\[(\d) \/\* k \*\/\];/g)].map((m) => m[1]);
    expect(kids).toEqual(["0", "0"]);
    expect(kids1).toEqual(["1", "1"]);
  }, 120000);

  test("a STATIC encoding prints as before: the children inline, no choice", async () => {
    const c = await client(P(`<main id="o"><math><annotation-xml encoding="text/html"><a>t</a></annotation-xml><annotation-xml><circle r="1"/></annotation-xml></math></main>`));
    expect(c.html).toContain(`<math><annotation-xml encoding="text/html"><a>t</a></annotation-xml><annotation-xml><circle r="1"></circle></annotation-xml></math>`);
    expect(c.js).not.toContain("htmlEncoding");
    expect(c.html).not.toContain("<!--encoding-->");
  }, 120000);

  test("a bound encoding OUTSIDE MathML context (an HTML `annotation-xml`, under `<mi>`) is no choice", async () => {
    const c = await client(P(`<main id="o"><math><mi><annotation-xml encoding=(@enc)>t</annotation-xml></mi></math></main>`));
    expect(c.js).not.toContain("htmlEncoding");
  }, 120000);
});

// S484 r1 (#2176 review F1): a bound-encoding `annotation-xml` nested in another's children (each level
// re-entering `<math>`) — the inner choice's arms are the same in both outer arms, so each is printed ONCE
// (a choice is a frame, as a keyed slot fill is: encChoiceJs / fillPlansChoice). Before: 2^depth copies
// (16 deep: 34 MB of HTML, 68 MB of JS, 23 s).
const nestSrc = (d) => {
  let body = `<mi>x</mi>`;
  for (let i = 0; i < d; i++) body = `<math><annotation-xml encoding=(@enc)>${body}</annotation-xml></math>`;
  return P(`<main id="o">${body}</main>`);
};
// the same through a component whose `<slot/>` sits in a bound-encoding `annotation-xml`, its slot content
// holding the next level (the review's fpn probes: a keyed fill frame holding choices holding uses)
const fpnSrc = (d) => {
  let body = `<mi>x</mi>`;
  for (let i = 0; i < d; i++) body = `<ax><math><annotation-xml encoding=(@enc)>${body}</annotation-xml></math></ax>`;
  return P(`<ax t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><slot/></annotation-xml></math>\n<main id="o">${body}</main>`);
};
const templates = (html) => [...html.matchAll(/<template id="([^"]+)"/g)].map((m) => m[1]);

describe("nested choices are printed once each — output linear in the nesting depth (review F1)", () => {
  test("bound-encoding annotation-xml nested 4 / 8 / 16 deep: 1 + 2·depth templates, each printed once; linear size", async () => {
    const out = {};
    for (const d of [4, 8, 16]) out[d] = await client(nestSrc(d));
    for (const d of [4, 8, 16]) {
      const ids = templates(out[d].html);
      expect(ids.length).toBe(1 + 2 * d);
      expect(new Set(ids).size).toBe(ids.length);
      // every arm's render is printed once: one rt.template call per template
      expect((out[d].js.match(/rt\.template\(/g) ?? []).length).toBe(1 + 2 * d);
    }
    // the innermost choice's arms, named by its path with the outer copies' contexts left out
    expect(out[4].html).toContain(`<template id="scrml:program/0_0_0_0.enc/0_0_0.enc/0_0_0.enc/0_0_0.enc" data-scrml-shape=`);
    expect(out[4].html).toContain(`<template id="scrml:program/0_0_0_0.enc/0_0_0.enc/0_0_0.enc/0_0_0.enc@annot" data-scrml-ns="annot"`);
    // doubling the depth about doubles the output (2^depth copies: 8 → 16 deep was ×340)
    for (const k of ["html", "js"]) {
      expect(out[16][k].length - out[8][k].length).toBeLessThan(2.6 * (out[8][k].length - out[4][k].length));
      expect(out[16][k].length).toBeLessThan(40000);
    }
  }, 120000);

  test("16 deep compiles in under 2 s (2^depth printing took 23 s)", async () => {
    await client(nestSrc(2)); // warm
    const t0 = performance.now();
    await client(nestSrc(16));
    expect(performance.now() - t0).toBeLessThan(2000);
  }, 120000);

  test("a choice nested in a keyed fill's content, holding the next use (fpn 3 / 6): each fill and arm printed once", async () => {
    const c3 = await client(fpnSrc(3));
    const c6 = await client(fpnSrc(6));
    const t3 = templates(c3.html), t6 = templates(c6.html);
    expect(new Set(t6).size).toBe(t6.length);
    // four templates a level (the use's two fills, the choice's two arms) — 2^depth before
    expect(t6.length - t3.length).toBe(12);
    expect(c6.html.length).toBeLessThan(2 * c3.html.length);
    expect(c6.js.length).toBeLessThan(2 * c3.js.length);
  }, 120000);
});

// S484 r1 (#2176 review F2; §7.6 rule (b), S482: "each seed is computed at its place in the sequence"): an
// instance in the children of the program body's choice is seeded at its place in the arm — not hoisted
// before the choice — so a statement between two instances runs between their seeds, as in the static
// twin. Chromium: compiler/tests/browser/annotation-xml-dynamic-encoding-chromium-s484.browser.test.js.
describe("seeds run at the instance's place in each arm (review F2)", () => {
  test("program body: `rt.seedAll(i$…)` at each instance in both arms, none before the choice", async () => {
    const SO = `\${ let n: int = 1; }\n\${ function rn() -> int { return n; } }\n\${ function setN() -> int { n = 10; return 0; } }\n` +
      `<card t:string="x">\n    <v:int=(rn() + 1)/>\n</> renders <mi class="v">\${v}</mi>\n`;
    const c = await client(P(`${SO}<main id="o"><math><annotation-xml encoding=(@enc)><card/>\${ const q: int = setN(); }<card/></annotation-xml></math></main>`));
    const render = c.js.slice(c.js.indexOf("function render_program("));
    const beforeCond = render.slice(0, render.indexOf("rt.cond("));
    expect(beforeCond).not.toContain("seedAll");
    const arms = render.slice(render.indexOf("rt.cond("));
    const armRe = /const i\$0 = inst\$\.kids\[0 \/\* card \*\/\];\n\s*rt\.seedAll\(i\$0\);\n[^]*?q = setN\(\);[^]*?const i\$2 = inst\$\.kids\[1 \/\* card \*\/\];\n\s*rt\.seedAll\(i\$2\);/g;
    expect((arms.match(armRe) ?? []).length).toBe(2);
  }, 120000);
});


// S484 r2 (#2176 review F3 / F4; g-boot-analyze-annotation-xml-dynamic-encoding-s484; SPEC §24.5, S484: "A
// bound `encoding` puts the children in both positions: item 1 applies, and item 2 applies to each as a
// template of its own") — the analyzer judges the children of a bound-encoding `annotation-xml` in BOTH
// positions the printer builds them in (analyze.scrml mkEncKids): the MathML one (item 1, a breakout) and
// the HTML one (item 2, an HTML repair), each a template of its own. Content the HTML parser restructures
// in the HTML position is a compile error, exactly as with a static `encoding="text/html"`, whatever the
// value at load — before r2 it compiled, and a `<plaintext>` there killed the whole page at load even on a
// MathML value (review F3), and an element inside a `<textarea>` / `<title>` / `<xmp>` / `<noembed>` /
// `<noscript>` mounted silently as text (review F4).
const errs = (res) => res.diagnostics.filter((d) => d.severity === "error");
const codes = (res) => errs(res).map((d) => d.code);
const BOUND = (kids) => P(`<main id="o"><math><annotation-xml encoding=(@enc)>${kids}</annotation-xml></math></main>`);
const STATIC = (kids) => P(`<main id="o"><math><annotation-xml encoding="text/html">${kids}</annotation-xml></math></main>`);
const NONE = (kids) => P(`<main id="o"><math><annotation-xml>${kids}</annotation-xml></math></main>`);
// the children the HTML parser restructures in HTML context (§24.5 item 2) and builds as written in MathML
const HTML_ONLY = {
  "plaintext (element inside)": `<plaintext><mi>x</mi></plaintext>`,
  "plaintext (text only)": `<plaintext>p</plaintext>`,
  textarea: `<textarea><mi>x</mi></textarea>`,
  "textarea (a hole inside)": `<textarea><mi>\${@enc}</mi></textarea>`,
  title: `<title><mi>x</mi></title>`,
  xmp: `<xmp><mi>x</mi></xmp>`,
  noembed: `<noembed><mi>x</mi></noembed>`,
  noscript: `<noscript><mi>x</mi></noscript>`,
  "nested a": `<a>u<a>x</a></a>`,
  "nested button": `<button>a<button>b</button></button>`,
  frameset: `<frameset></frameset>`,
};

describe("the analyzer judges the children in both positions (review F3 / F4)", () => {
  for (const [name, kids] of Object.entries(HTML_ONLY)) {
    test(`${name}: refused in the HTML position (E-HTML-PARSER-REPAIR, named), as its static text/html twin; MathML alone compiles`, async () => {
      const d = await compile(BOUND(kids));
      expect(d.ok).toBe(false);
      expect(codes(d)).toEqual(["E-HTML-PARSER-REPAIR"]);
      expect(errs(d)[0].message).toContain("in the HTML position of `<annotation-xml>`");
      expect(errs(d)[0].message).toContain("SPEC §24.5");
      const s = await compile(STATIC(kids));
      expect(codes(s)).toEqual(["E-HTML-PARSER-REPAIR"]);
      // the bound report is the static one, with the position named before it
      expect(errs(d)[0].message.endsWith(errs(s)[0].message)).toBe(true);
      const nn = await compile(NONE(kids));
      expect(nn.ok).toBe(true);
    }, 120000);
  }

  test("a breakout is still refused in the MathML position (item 1), once, not named as the HTML position's", async () => {
    const res = await compile(BOUND(`<b>x</b>`));
    expect(codes(res)).toEqual(["E-HTML-FOREIGN-BREAKOUT"]);
    expect(errs(res)[0].message).not.toContain("HTML position");
  }, 120000);

  test("a fault both positions have (a nested `<a>` under `<mi>`) is reported once, unnamed", async () => {
    const res = await compile(BOUND(`<mi><a>u<a>x</a></a></mi>`));
    expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
    expect(errs(res)[0].message).not.toContain("HTML position");
  }, 120000);

  test("both positions' faults together: a breakout and an HTML-only repair, one report each", async () => {
    const res = await compile(BOUND(`<b>x</b><textarea><mi>x</mi></textarea>`));
    expect(codes(res).sort()).toEqual(["E-HTML-FOREIGN-BREAKOUT", "E-HTML-PARSER-REPAIR"]);
  }, 120000);

  test("content valid in both positions compiles (MathML, HTML text holders, an interpolation in a textarea, an inert <template>)", async () => {
    for (const kids of [`<mi>x</mi><mrow><mo>+</mo></mrow>`, `<a>t</a><circle r="1"/>`, `<textarea>t \${@enc}</textarea><title>t</title><xmp>x</xmp>`,
      `<template><mi>x</mi></template>`, `<svg><g/></svg>`]) {
      const res = await compile(BOUND(kids));
      expect(codes(res)).toEqual([]);
      expect(res.ok).toBe(true);
    }
  }, 120000);

  test("slot content in a bound-encoding position (the review's sl_* probes) is judged in HTML too", async () => {
    const M = `<m t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><slot/></annotation-xml></math>\n`;
    for (const kids of [`<plaintext>p</plaintext>`, `<textarea><mi>x</mi></textarea>`, `<a>u<a>x</a></a>`]) {
      const res = await compile(P(`${M}<main id="o"><m>${kids}</m></main>`));
      expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
    }
    // the same slot content in a MathML-only (no encoding) position compiles
    const N = `<m t:string="c">\n</> renders <math><annotation-xml><slot/></annotation-xml></math>\n`;
    expect((await compile(P(`${N}<main id="o"><m><textarea><mi>x</mi></textarea></m></main>`))).ok).toBe(true);
  }, 120000);

  test("slot content passed on to a declaration whose `<slot/>` is in a bound-encoding position (the <slot/> table)", async () => {
    const M = `<m t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><slot/></annotation-xml></math>\n`;
    const O = `<outer t:string="c">\n</> renders <div><m><slot/></m></div>\n`;
    const res = await compile(P(`${M}${O}<main id="o"><outer><plaintext>p</plaintext></outer></main>`));
    expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
  }, 120000);

  test("inside a declaration's renders, and in an `if=` arm / `<each>` row of the children", async () => {
    const W = `<w t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><textarea><mi>x</mi></textarea></annotation-xml></math>\n`;
    expect(codes(await compile(P(`${W}<main id="o"><w/></main>`)))).toEqual(["E-HTML-PARSER-REPAIR"]);
    expect(codes(await compile(BOUND(`<mrow if=(@enc == "x")><plaintext>p</plaintext></mrow>`)))).toEqual(["E-HTML-PARSER-REPAIR"]);
  }, 120000);
});

// The nested shapes: each bound `annotation-xml` re-enters `<math>`, so an inner one's two templates are the
// same whichever outer position holds it — walked once per (children, context), keyed (mkOwnKids): linear in
// depth. Without the key every level walks the next twice (2^depth).
const deepSrc = (d, leaf) => {
  let body = leaf;
  for (let i = 0; i < d; i++) body = `<math><annotation-xml encoding=(@enc)><mrow><mi>a</mi></mrow>${body}<mo>+</mo></annotation-xml></math>`;
  return P(`<main id="o">${body}</main>`);
};
describe("nested bound-encoding annotation-xml: judged in both positions at every level, linear in depth", () => {
  test("an HTML-only repair 3 deep is refused once; the same leaf in MathML-only nesting compiles", async () => {
    const res = await compile(deepSrc(3, `<a>u<a>x</a></a>`));
    expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
    expect(errs(res)[0].message).toContain("HTML position");
    let none = `<a>u<a>x</a></a>`;
    for (let i = 0; i < 3; i++) none = `<math><annotation-xml>${none}</annotation-xml></math>`;
    expect((await compile(P(`<main id="o">${none}</main>`))).ok).toBe(true);
  }, 120000);

  // r3 (#2176 r2 review F-LOW-3): a compile is synchronous, so bun's per-test timeout cannot stop an
  // unkeyed (2^depth) walk — 64 deep it HANGS the run (and the pre-commit hook) rather than failing. 18
  // deep the unkeyed walk takes seconds, so it fails here, against a bound the keyed walk (milliseconds)
  // meets by far; and the 64-deep case runs only after this one held.
  let deep18Held = false;
  test("18 deep, with a fault at the bottom, is judged in under 1.5 s (an unkeyed walk fails here in seconds, not a hang)", async () => {
    await compile(deepSrc(2, `<mi>x</mi>`)); // warm
    const t0 = performance.now();
    const bad = await compile(deepSrc(18, `<plaintext>p</plaintext>`));
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(codes(bad)).toEqual(["E-HTML-PARSER-REPAIR"]);
    deep18Held = true;
  }, 120000);

  test("64 deep, with and without a fault at the bottom, is judged in well under 5 s (2^64 walks without the key)", async () => {
    // not run when the 18-deep bound failed: unkeyed, 64 deep would never return
    expect(deep18Held).toBe(true);
    await compile(deepSrc(2, `<mi>x</mi>`)); // warm
    let t0 = performance.now();
    const bad = await compile(deepSrc(64, `<plaintext>p</plaintext>`));
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(codes(bad)).toEqual(["E-HTML-PARSER-REPAIR"]);
    t0 = performance.now();
    const good = await compile(deepSrc(64, `<mi>x</mi>`));
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(good.ok).toBe(true);
  }, 120000);
});

// S484 r3 (#2176 r2 review F-MED-1): two mechanisms of the r2 judging, pinned — mutants M8 / M9 survived
// the r2 file. (a) mkBoundEncIn takes a bound `annotation-xml` in the `annot` context too (the children of
// a plain MathML `annotation-xml`), not only directly under `<math>`: there a `<plaintext>` — direct, or
// as slot content — is the r0 F3 page-dead shape. (b) mkSlotPlElem looks the `<slot/>`'s place up in the
// HTML position, where an HTML `<select>` holds it: nested `<optgroup>` slot content is refused there as
// with a static `encoding="text/html"`.
describe("a bound annotation-xml in an `annot` context; a `<slot/>` place in the HTML position (review F-MED-1)", () => {
  const AN = (kids) => P(`<main id="o"><math><annotation-xml><annotation-xml encoding=(@enc)>${kids}</annotation-xml></annotation-xml></math></main>`);
  test("an_pt: `<plaintext>` in a bound annotation-xml inside a plain annotation-xml is refused, named", async () => {
    const res = await compile(AN(`<plaintext>p</plaintext>`));
    expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
    expect(errs(res)[0].message).toContain("in the HTML position of `<annotation-xml>`");
    expect(errs(res)[0].message).toContain("`<plaintext>`");
  }, 120000);

  test("an_sl: the same `<plaintext>` as slot content of a `<slot/>` there is refused", async () => {
    const M = `<m t:string="c">\n</> renders <math><annotation-xml><annotation-xml encoding=(@enc)><slot/></annotation-xml></annotation-xml></math>\n`;
    const res = await compile(P(`${M}<main id="o"><m><plaintext>p</plaintext></m></main>`));
    expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
    expect(errs(res)[0].message).toContain("`<plaintext>`");
  }, 120000);

  test("an_ok: valid children there compile", async () => {
    const res = await compile(AN(`<mi>ok</mi>`));
    expect(codes(res)).toEqual([]);
    expect(res.ok).toBe(true);
  }, 120000);

  test("sp_og: nested `<optgroup>` slot content of a `<select><slot/></select>` in the HTML position — refused as its static twin", async () => {
    const OG = `<optgroup label="a"><optgroup label="b"><option>x</option></optgroup></optgroup>`;
    const dec = (enc) => `<m t:string="c">\n</> renders <math><annotation-xml encoding=${enc}><select><slot/></select></annotation-xml></math>\n`;
    const d = await compile(P(`${dec("(@enc)")}<main id="o"><m>${OG}</m></main>`));
    const s = await compile(P(`${dec(`"text/html"`)}<main id="o"><m>${OG}</m></main>`));
    expect(codes(s)).toEqual(["E-HTML-OPTGROUP-NESTED"]);
    expect(codes(d)).toEqual(["E-HTML-OPTGROUP-NESTED"]);
    // one group is fine
    const ok = await compile(P(`${dec("(@enc)")}<main id="o"><m><optgroup label="a"><option>x</option></optgroup></m></main>`));
    expect(ok.ok).toBe(true);
  }, 120000);
});

// S484 r3 (#2176 r2 review F-MED-2; PA ruling, narrow — scoped to the bound `encoding`; INTERIM until the
// run-time fix of ruling:user-voice-scrml.md-S484-template-hole-runtime-fix lands): in the HTML
// position of a bound-encoding `annotation-xml`, a `<template>` is an HTML `<template>` (inert content,
// HTML §4.12.3), and a hole inside it — a `${}`, an attribute with a run-time value, a use, an `<each>` /
// `<match>` / `<slot/>` — is refused at compile time (analyze.scrml mkEncTplHoles), named as the HTML
// position's fault. On main these children were MathML only and the review's `d_templateH` rendered; with
// the HTML arm it was page-dead with an HTML value at load, and a change to one threw. The general
// `<template>`-hole behavior (plain HTML, a static `encoding="text/html"`, a `<template>` reached through
// `<svg>` / `<math>`) is unchanged: g-boot-html-template-element-hole-crash-s484.
describe("a hole inside an HTML `<template>` in the HTML position is refused (review F-MED-2)", () => {
  const C = (enc, kids) => `<program>\nlet <enc:string="${enc}"/>\nlet <c:int=0/>\n<k t:string="c">\n</> renders <mi>k</mi>\n` +
    `<main id="o"><math><annotation-xml encoding=(@enc)>${kids}</annotation-xml></math></main>\n<p id="z">end</p>\n</program>\n`;
  const HOLES = {
    "d_templateH (`${}`)": `<template><mi>\${@c}</mi></template>`,
    "an `if=` under an element": `<mrow><template><mi if=(@c == 0)>y</mi></template></mrow>`,
    "an event, in an `if=` arm of the children": `<mrow if=(@c == 0)><template><mi onclick=(@c = 1)>y</mi></template></mrow>`,
    "a bound attribute": `<template><mi title=(@c)>t</mi></template>`,
    "a use": `<template><k/></template>`,
    "a `show=` deeper, after static content": `<mrow><template><mi>t</mi><mrow show=(@c == 1)><mi>\${@c}</mi></mrow></template></mrow>`,
    "a nested `<template>`": `<template><mrow><template><mi>\${@c}</mi></template></mrow></template>`,
  };
  for (const [name, kids] of Object.entries(HOLES)) {
    test(`${name}: refused once, named as the HTML position's — whatever the value at load`, async () => {
      for (const enc of ["text/html", "x"]) {
        const res = await compile(C(enc, kids));
        expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
        expect(errs(res)[0].message).toContain("in the HTML position of `<annotation-xml>`");
        expect(errs(res)[0].message).toContain("inside an HTML `<template>`");
      }
    }, 120000);
  }

  test("a nested bound annotation-xml's `<template>` hole is reported once (named as the inner one's)", async () => {
    const res = await compile(C("text/html", `<math><annotation-xml encoding=(@enc)><template><mi>\${@c}</mi></template></annotation-xml></math>`));
    expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
  }, 120000);

  test("compiles: static template content, a hole after the `<template>`, static attributes", async () => {
    for (const kids of [`<template><mi>x</mi></template>`, `<template><mi>t</mi></template><mi>\${@c}</mi>`,
      `<template><mi>x</mi><mo title="t">s</mo></template>`]) {
      const res = await compile(C("text/html", kids));
      expect(codes(res)).toEqual([]);
    }
  }, 120000);

  // r4 (#2176 r3 review F-HIGH-1): a `<template>` reached through a `${ for … lift }` row — in the
  // children, under an element there, or a lifted element holding it — is in the HTML position too (the
  // judging walk enters a Gather's rows, mkNode → mkBranch). Before r4 these compiled and were page-dead
  // in Chromium (`#o` never mounted), where main rendered them as MathML.
  const G = (kids) => `<program>\nlet <enc:string="text/html"/>\nlet <c:int=0/>\n<xs:int[replace]=([1, 2])/>\n` +
    `<main id="o"><math><annotation-xml encoding=(@enc)>${kids}</annotation-xml></math></main>\n<p id="z">end</p>\n</program>\n`;
  const GATHER = {
    "q02 (a lifted `<template>` in the children)": `\${ for (x of @xs) { lift <template><mi>\${x}</mi></template>; } }`,
    "g1 (the same under `<mrow>`)": `<mrow>\${ for (x of @xs) { lift <template><mi>\${x}</mi></template>; } }</mrow>`,
    "g2 (a lifted `<mrow>` holding the `<template>`)": `\${ for (x of @xs) { lift <mrow><template><mi show=(@c == 0)>t</mi></template></mrow>; } }`,
  };
  for (const [name, kids] of Object.entries(GATHER)) {
    test(`${name}: refused once, named as the HTML position's`, async () => {
      const res = await compile(G(kids));
      expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
      expect(errs(res)[0].message).toContain("in the HTML position of `<annotation-xml>`");
      expect(errs(res)[0].message).toContain("inside an HTML `<template>`");
    }, 120000);
  }
  test("a `${ for … lift }` of static `<template>` content compiles", async () => {
    const res = await compile(G(`\${ for (x of @xs) { lift <mrow><template><mi>t</mi></template></mrow>; } }`));
    expect(codes(res)).toEqual([]);
  }, 120000);

  // r4 (F-LOW-4): a `<match>` arm is read by its content (mkMatch), never as an element named by its variant.
  const M = (arms) => `<program>\ntype K:enum = { Template, Svg, Mi }\nlet <enc:string="text/html"/>\nlet <c:int=0/>\nlet <k:K=(K.Template)/>\n` +
    `<main id="o"><math><annotation-xml encoding=(@enc)><match on=@k>${arms}</match></annotation-xml></math></main>\n<p id="z">end</p>\n</program>\n`;
  test("m1: an arm named `Template` is no `<template>` — its ordinary hole compiles", async () => {
    const res = await compile(M(`<Template><mi>\${@c}</mi></><Svg><mi>s</mi></><Mi><mi>m</mi></>`));
    expect(codes(res)).toEqual([]);
  }, 120000);
  test("m2: an arm named `Svg` does not stop the walk — its `<template>` hole is refused", async () => {
    const res = await compile(M(`<Template><mi>t</mi></><Svg><template><mi>\${@c}</mi></template></><Mi><mi>m</mi></>`));
    expect(codes(res)).toEqual(["E-HTML-PARSER-REPAIR"]);
    expect(errs(res)[0].message).toContain("in the HTML position of `<annotation-xml>`");
    expect(errs(res)[0].message).toContain("inside an HTML `<template>`");
  }, 120000);

  test("unchanged (the general gap): a `<template>` hole in plain HTML, with a static text/html encoding, or reached through <svg> / a static annotation-xml", async () => {
    const H = `<program>\nlet <c:int=0/>\n<main id="o"><template><mi>\${@c}</mi></template></main>\n</program>\n`;
    const S = `<program>\nlet <c:int=0/>\n<main id="o"><math><annotation-xml encoding="text/html"><template><mi>\${@c}</mi></template></annotation-xml></math></main>\n</program>\n`;
    for (const src of [H, S, C("text/html", `<svg><foreignObject><template><i>\${@c}</i></template></foreignObject></svg>`),
      C("text/html", `<math><annotation-xml encoding="text/html"><template><i>\${@c}</i></template></annotation-xml></math>`)]) {
      const res = await compile(src);
      expect(codes(res)).toEqual([]);
    }
  }, 120000);
});
