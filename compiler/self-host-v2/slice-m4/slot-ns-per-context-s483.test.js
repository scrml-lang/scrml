// slot-ns-per-context-s483.test.js — lane s483-slot-ns: slot content is built in the namespace of the
// place it is inserted, at EVERY `<slot/>` site it can reach (g-boot-printer-slot-ns-depth-cut-s483).
//
// SPEC §24.5 (the HTML parsing model the compiler mirrors): content is parsed in the context of the place
// it stands — an svg child under `<g>` is an SVG element, under `<foreignObject>` an HTML one. Slot content
// is inserted at the used declaration's `<slot/>`; before this lane the printer built it ONCE, in the
// context of the FIRST `<slot/>` site (print.scrml slotSiteNs), with a depth cut (32) deciding a render
// cycle that changes context. So `<slot/>` in `if=` / `else` arms under `<foreignObject>` and `<g>` (arm1 /
// arm2) built the content for one arm wherever it landed, and a recursion alternating svg / html through
// `foreignObject` got the context the cut's parity gave (ns01 wrong at d=1; ns30–ns36 alternating with the
// length of a pass-on prefix chain).
//
// Now the `<slot/>` table holds the SET of contexts every reachable site can insert the content in (each
// arm, row and pass-on chain; a least fixed point — no depth cut), the use passes one fill per context
// (`{ html: …, svg: … }`, templates `….slot@<ns>`), and each `<slot/>` site takes the one for its own
// context (`slot$ && slot$.svg`): the site's context is static in each printed render (one render per
// context). A program whose slot content has ONE reachable context prints as before.
//
// Every case runs on the SHIPPING path (scripts/scrml-boot.ts compileSource; values through the
// conformance runner's runBootstrapArtifact, happy-dom). Chromium (namespaces against the HTML parser's
// own re-parse): compiler/tests/browser/slot-ns-per-context-chromium-s483.browser.test.js.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-slot-ns-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function client(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  const res = await compileSource(file);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  return res.client;
}
const SVG = "http://www.w3.org/2000/svg";
const XHTML = "http://www.w3.org/1999/xhtml";

// the namespace of every element matching `sel` under #o, in document order
async function nsOf(src, sel) {
  const c = await client(src);
  const run = await runBootstrapArtifact(c.html, c.js, [], {}, [], undefined);
  return [...run.body.querySelectorAll("#o " + sel)].map((e) => e.namespaceURI);
}
const P = (body) => `<program>\n${body}\n<p id="z">end</p>\n</program>\n`;
const W_FO_G = `<w b:boolean=true>\n</> renders <svg><foreignObject if=(b)><slot/></foreignObject><g else><slot/></g></svg>`;
const W_G_FO = `<w b:boolean=true>\n</> renders <svg><g if=(b)><slot/></g><foreignObject else><slot/></foreignObject></svg>`;
// the guarded svg ↔ foreignObject mutual recursion of the gap entry (pb sits in svg, pa in html)
const PAB = `<pa d:int=2>\n</> renders <svg>\${d}<g if=(d > 0)><pb d=(d - 1)><slot/></pb></g><g else><slot/></g></svg>\n` +
  `<pb d:int=2>\n</> renders <foreignObject>\${d}<div if=(d > 0)><pa d=(d - 1)><slot/></pa></div><div else><slot/></div></foreignObject>`;
// k pass-on wrappers in front of pa (`<qk>` → … → `<q1>` → `<pa>`): the depth cut's parity decided these
function chain(k) {
  let s = `<q1 t:string="c">\n</> renders <div><pa><slot/></pa></div>`;
  for (let i = 2; i <= k; i++) s += `\n<q${i} t:string="c">\n</> renders <div><q${i - 1}><slot/></q${i - 1}></div>`;
  return s;
}

describe("emission: one fill per reachable context, picked at the <slot/> site", () => {
  test("one reachable context: a plain fill, the site passes `slot$` (unchanged)", async () => {
    const c = await client(P(`<w t:string="c">\n</> renders <svg><g><slot/></g></svg>\n<main id="o"><w><circle r="1"/></w></main>`));
    expect(c.js).toContain("rt.slot(scope$, n$0_0_0, slot$);");
    expect(c.js).toMatch(/render_w_[0-9a-f]+\(i\$0_0, scope\$, n\$0_0, \(scope\$, anchor\$\) => \{/);
    expect(c.js).not.toContain("slot$ &&");
    expect(c.html).toContain(`<template id="scrml:program/0_0.slot" data-scrml-ns="svg"`);
    expect(c.html).not.toContain(".slot@");
  }, 120000);

  test("arm2 (`<foreignObject if=>` / `<g else>`): fills keyed html / svg; each arm's site takes its own", async () => {
    const c = await client(P(`${W_FO_G}\n<main id="o"><w b=(false)><circle r="1"/></w></main>`));
    expect(c.js).toMatch(/render_w_[0-9a-f]+\(i\$0_0, scope\$, n\$0_0, \{ html: \(scope\$, anchor\$\) => \{/);
    expect(c.js).toContain(`}, svg: (scope$, anchor$) => {`);
    expect(c.js).toContain(`rt.slot(scope$, n$0_0, slot$ && slot$.html);`);
    expect(c.js).toContain(`rt.slot(scope$, n$0_0, slot$ && slot$.svg);`);
    expect(c.html).toContain(`<template id="scrml:program/0_0.slot" data-scrml-shape=`);
    expect(c.html).toContain(`<template id="scrml:program/0_0.slot@svg" data-scrml-ns="svg"`);
  }, 120000);

  test("a context that is not an identifier is a quoted key and an index (`math-text`, under `<mi>`)", async () => {
    const c = await client(P(`<w b:boolean=true>\n</> renders <math><mi if=(b)><slot/></mi><mrow else><slot/></mrow></math>\n<main id="o"><w><mi>x</mi></w></main>`));
    expect(c.js).toContain(`math: (scope$, anchor$) => {`);
    expect(c.js).toContain(`"math-text": (scope$, anchor$) => {`);
    expect(c.js).toContain(`rt.slot(scope$, n$0_0, slot$ && slot$["math-text"]);`);
    expect(c.js).toContain(`rt.slot(scope$, n$0_0, slot$ && slot$.math);`);
    expect(c.html).toContain(`.slot@math-text"`);
  }, 120000);

  test("a use with no slot content passes null to a keyed render (`slot$ && …` inserts nothing)", async () => {
    const c = await client(P(`${W_FO_G}\n<main id="o"><w/><w b=(false)/></main>`));
    expect(c.js).toContain(`slot$ && slot$.svg`);
    const run = await runBootstrapArtifact(c.html, c.js, [], {}, [], undefined);
    expect(run.body.querySelector("#z")?.textContent).toBe("end");
    expect(run.body.querySelectorAll("#o svg").length).toBe(2);
  }, 120000);
});

describe("namespaces at run time (happy-dom): the content is built for the place it lands", () => {
  test("arm2 / arm1: the `<circle>` is SVG in `<g>`, HTML in `<foreignObject>` — both arm orders", async () => {
    expect(await nsOf(P(`${W_FO_G}\n<main id="o"><w b=(false)><circle r="1"/></w></main>`), "circle")).toEqual([SVG]);
    expect(await nsOf(P(`${W_FO_G}\n<main id="o"><w><circle r="1"/></w></main>`), "circle")).toEqual([XHTML]);
    expect(await nsOf(P(`${W_G_FO}\n<main id="o"><w><circle r="1"/></w></main>`), "circle")).toEqual([SVG]);
    expect(await nsOf(P(`${W_G_FO}\n<main id="o"><w b=(false)><circle r="1"/></w></main>`), "circle")).toEqual([XHTML]);
  }, 120000);

  test("svg ↔ foreignObject recursion: the namespace follows the recursion's value at every depth", async () => {
    // pb(d) in svg: d odd ends in pa(0)'s `<g else>` (svg), d even in pb(0)'s `<div else>` (html)
    const uses = [0, 1, 2, 3].map((d) => `<pb d=(${d})><circle r="1"/></pb>`).join("");
    expect(await nsOf(P(`${PAB}\n<main id="o"><svg>${uses}</svg></main>`), "circle")).toEqual([XHTML, SVG, XHTML, SVG]);
    // pa(d) in html: the reverse
    const uses2 = [0, 1, 2, 3].map((d) => `<pa d=(${d})><circle r="1"/></pa>`).join("");
    expect(await nsOf(P(`${PAB}\n<main id="o">${uses2}</main>`), "circle")).toEqual([SVG, XHTML, SVG, XHTML]);
  }, 120000);

  test("a pass-on chain longer than the old depth cut (33, 34, 40 wrappers) — no parity", async () => {
    for (const k of [33, 34, 40]) {
      // q_k → … → pa(2) → pb(1) → pa(0): the `<g else>` — svg, whatever k
      expect(await nsOf(P(`${PAB}\n${chain(k)}\n<main id="o"><q${k}><circle r="1"/></q${k}></main>`), "circle")).toEqual([SVG]);
    }
  }, 240000);

  test("MathML: `annotation-xml` / `annotation-xml encoding=\"text/html\"` arms — fills keyed annot / html", async () => {
    // (happy-dom does not build MathML `<a>` under `annotation-xml` as the HTML parser does; the
    // namespaces are asserted in Chromium — slot-ns-per-context-chromium-s483.browser.test.js)
    const M = `<m b:boolean=true>\n</> renders <math><semantics><mi>v</mi><annotation-xml if=(b)><slot/></annotation-xml><annotation-xml encoding="text/html" else><slot/></annotation-xml></semantics></math>`;
    const c = await client(P(`${M}\n<main id="o"><m><a>t</a></m><m b=(false)><a>t</a></m></main>`));
    expect(c.js).toContain(`{ html: (scope$, anchor$) => {`);
    expect(c.js).toContain(`}, annot: (scope$, anchor$) => {`);
    expect(c.js).toContain(`rt.slot(scope$, n$0_0, slot$ && slot$.annot);`);
    expect(c.js).toContain(`rt.slot(scope$, n$0_0, slot$ && slot$.html);`);
    expect(c.html).toContain(`.slot@annot"`);
  }, 120000);

  test("keyed slot content holding a keyed use of its own (nested), and passed on through a plain declaration", async () => {
    const U = `<u c:boolean=true>\n</> renders <div><w b=(c)><a>u</a><slot/></w></div>`;
    expect(await nsOf(P(`${W_FO_G}\n${U}\n<main id="o"><u><circle r="1"/></u><u c=(false)><circle r="1"/></u></main>`), "circle")).toEqual([XHTML, SVG]);
    expect(await nsOf(P(`${W_FO_G}\n<main id="o"><w b=(false)><w><a>i</a></w><a>o</a></w></main>`), "a")).toEqual([XHTML, SVG]);
  }, 120000);
});

// #2167 review F1 (HIGH): a keyed fill prints its slot content once per context, and a use nested in that
// content was printed inside every copy — N nested uses of a two-context component printed 2^N copies
// (n12: 3.2 MB of client.js; n18 did not compile in 120 s, where main compiled it in 0.3 s). Now the keyed
// use is a fill FRAME: each nested use's fill is printed once per context, as a const before the use
// renders, and every copy refers to it by name (print.scrml slotFillOf / fillFrame / fillPlans).
describe("nested keyed slot content: printed size and compile time linear in nesting depth", () => {
  const nest = (k, inner) => `${"<w>".repeat(k)}${inner}${"</w>".repeat(k)}`;
  const nSeries = (k) => P(`${W_G_FO}\n<main id="o">${nest(k, `<circle r="1"/>`)}</main>`);
  // k levels of `<w><each … as rK>`: each nested fill reads every row binding above it
  const eachSeries = (k) => {
    let o = "";
    for (let i = 1; i <= k; i++) o += `<w><each in=@one key=@.id as r${i}>`;
    return `type Row:struct = { id: int }\n` +
      P(`<one:Row[]=([{ id: 7 }])/>\n${W_G_FO}\n<main id="o">${o}<circle r=(r${k}.id)/><a>\${r1.id}</a>${"</each></w>".repeat(k)}</main>`);
  };

  test("each nested use's fill is printed once per context, as a const every copy names", async () => {
    const c = await client(nSeries(4));
    // 3 nested uses × 2 contexts; the outer use's two copies name them
    expect((c.js.match(/const fill\$0_0\$\d+ = \(scope\$, anchor\$\) => \{/g) ?? []).length).toBe(6);
    expect(c.js).toMatch(/\{ html: fill\$0_0\$\d+, svg: fill\$0_0\$\d+ \}/);
    // a nested fill's template is named by its use's path, without the contexts of the copies it sits in
    expect(c.html).toContain(`<template id="scrml:program/0_0.slot/0.slot/0.slot/0.slot@svg"`);
    expect(c.html).not.toMatch(/id="[^"]*\.slot@[a-z-]+\/[^"]*"/);
    expect(await nsOf(nSeries(4), "circle")).toEqual([SVG]);
  }, 120000);

  test("n24 compiles in under 10 s, and its client.js is linear in the depth (size(n24) < 4 × size(n12))", async () => {
    const n12 = await client(nSeries(12));
    const t0 = performance.now();
    const n24 = await client(nSeries(24));
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(10000);
    expect(n24.js.length).toBeLessThan(4 * n12.js.length);
    expect(n24.html.length).toBeLessThan(4 * n12.html.length);
    const run = await runBootstrapArtifact(n24.html, n24.js, [], {}, [], undefined);
    expect([...run.body.querySelectorAll("#o circle")].map((e) => e.namespaceURI)).toEqual([SVG]);
  }, 240000);

  test("through `<each>` rows: the hoisted fill takes the row bindings as parameters; still linear", async () => {
    const c = await client(eachSeries(3));
    expect(c.js).toMatch(/const fill\$0_0\$\d+ = \(r1, r2\) => \(scope\$, anchor\$\) => \{/);
    expect(c.js).toMatch(/html: fill\$0_0\$\d+\(r1\), svg: fill\$0_0\$\d+\(r1\)/);
    const run = await runBootstrapArtifact(c.html, c.js, [], {}, [], undefined);
    expect([...run.body.querySelectorAll("#o circle")].map((e) => [e.namespaceURI, e.getAttribute("r")])).toEqual([[SVG, "7"]]);
    expect(run.body.querySelector("#o a")?.textContent).toBe("7");
    const e12 = await client(eachSeries(12));
    const e24 = await client(eachSeries(24));
    expect(e24.js.length).toBeLessThan(4 * e12.js.length);
  }, 240000);

  test("content whose body-top statements declare locals, and Tier-0 rows, are printed where they stand", async () => {
    // `k` is a local of the content's own statements: the fills below it are not hoisted out of its reach
    const run1 = await client(P(`${W_G_FO}\n<main id="o"><w>\${ const k: int = 3; }<w><w><circle r=(k)/><a>\${k}</a></w></w></w></main>`));
    const r1 = await runBootstrapArtifact(run1.html, run1.js, [], {}, [], undefined);
    expect([...r1.body.querySelectorAll("#o circle")].map((e) => e.getAttribute("r"))).toEqual(["3"]);
    expect(r1.body.querySelector("#o a")?.textContent).toBe("3");
    // a `${ for … lift }` row reads the loop's locals
    const run2 = await client(P(`${W_G_FO}\n<main id="o"><w>\${ for (i of [1, 2]) { lift <w><w><circle r=(i)/><a>\${i}</a></w></w>; } }</w></main>`));
    const r2 = await runBootstrapArtifact(run2.html, run2.js, [], {}, [], undefined);
    expect([...r2.body.querySelectorAll("#o circle")].map((e) => [e.namespaceURI, e.getAttribute("r")])).toEqual([[SVG, "1"], [SVG, "2"]]);
  }, 240000);
});
