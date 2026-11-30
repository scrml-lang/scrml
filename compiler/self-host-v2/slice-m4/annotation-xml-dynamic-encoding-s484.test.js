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

describe("the analyzer still judges the children as MathML (the both-context judge is owed, analyze.scrml)", () => {
  test("a breakout `<b>` in a bound-encoding `annotation-xml` is refused (E-HTML-FOREIGN-BREAKOUT, §24.5 item 1)", async () => {
    const res = await compile(P(`<main id="o"><math><annotation-xml encoding=(@enc)><b>x</b></annotation-xml></math></main>`));
    expect(res.ok).toBe(false);
    expect(res.diagnostics.map((d) => d.code)).toContain("E-HTML-FOREIGN-BREAKOUT");
  }, 120000);
});
