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
// children twice (templates `…/<path>.0` HTML, `…/<path>.1` `data-scrml-ns="annot"`), as the two arms of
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
    expect(c.html).toMatch(/<template id="scrml:program\/0_0_0_0\.0" data-scrml-shape="\d+"><a>t<\/a><circle r="1"><\/circle><\/template>/);
    expect(c.html).toMatch(/<template id="scrml:program\/0_0_0_0\.1" data-scrml-ns="annot" data-scrml-shape="\d+"><math><annotation-xml><a>t<\/a><circle r="1"><\/circle><\/annotation-xml><\/math><\/template>/);
    expect(c.js).toContain(`rt.attr(scope$, n$0_0_0, "encoding", () => `);
    expect(c.js).toMatch(/rt\.cond\(scope\$, n\$0_0_0_0, \[\{ test: \(\) => rt\.htmlEncoding\([^\n]*\), render: \(scope\$, anchor\$\) => \{/);
    expect(c.js).toContain(`rt.template("scrml:program/0_0_0_0.0")`);
    expect(c.js).toContain(`} }, { test: () => true, render: (scope$, anchor$) => {`);
    expect(c.js).toContain(`rt.template("scrml:program/0_0_0_0.1")`);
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

describe("the analyzer still judges the children as MathML (the both-context judge is owed, analyze.scrml)", () => {
  test("a breakout `<b>` in a bound-encoding `annotation-xml` is refused (E-HTML-FOREIGN-BREAKOUT, §24.5 item 1)", async () => {
    const res = await compile(P(`<main id="o"><math><annotation-xml encoding=(@enc)><b>x</b></annotation-xml></math></main>`));
    expect(res.ok).toBe(false);
    expect(res.diagnostics.map((d) => d.code)).toContain("E-HTML-FOREIGN-BREAKOUT");
  }, 120000);
});
