// analyze-slot-ctx-s483.test.js — lane s483-analyze-slot-ctx (g-boot-analyze-slot-content-one-context-s483).
//
// SPEC §24.5 item 1 (E-HTML-FOREIGN-BREAKOUT): an HTML breakout element written where the parser builds
// SVG / MathML elements is an error, "gated (`if=`, an arm, an `<each>` row) or not". A use's slot
// content is its own template, inserted at the used declaration's `<slot/>`; the printer builds it once
// per context its `<slot/>` sites can insert it in (print.scrml slotNsTable, #2167). THE RULE: the
// analyzer judges a use's slot content in EVERY context a `<slot/>` site of the used declaration can
// insert it in — each `if=` / `else` arm's, through every pass-on (`<x><slot/></x>`) and around every
// render cycle — statically: a site a value keeps closed at run time still counts (k1: brk1 at its
// default value lands in `foreignObject`, but the `<g else>` site is a place the content is built for).
// analyze.scrml mkSlotTable computes the same least fixed point as the printer's table, with no depth
// cut; mkUse walks the content once per context (memoized, mkSlotKids) and reports a fault it has in
// several of them once at its report site (mkFaultsOnceAt). Before, the walk took the FIRST `<slot/>` site's context, cut at
// depth 16, and stopped judging slot content nested 16 uses deep: all the refusals below compiled on
// main e83688349, and the page threw at load where the content landed in svg.
//
// An SVG element in the content of a component that inserts it in both svg and html (`<circle>` into
// `<g>` or `foreignObject`) is NOT refused: in html the parser builds it as written (an unknown HTML
// element), so nothing is restructured and §24.5 has no rule for it (a §24.2 content-model matter).
//
// Probes ~/.cache/scrml/review/s483-analyze-slot-ctx/p/ (and the gap's brk1 / brk2 / c* / k*).
//
// Fix round r1 (#2170 review, probes ~/.cache/scrml/review/s483-2170rev/p/ and
// ~/.cache/scrml/review/s483-analyze-slot-ctx-r1/p/): HIGH-1 — the `<slot/>`-site walks (mkSiteNs,
// mkSlotPlIn, mkPassOn) took a `<match>` arm's VARIANT name for the element it spells
// (isKnownElementName is case-insensitive: `<Title>` → svg `<title>`, `<Mi>`, `<Desc>`, `<Svg>`,
// `<Optgroup>`) and switched context on it; they now walk each arm's content in the hole's own context,
// as mkMatch judges it and the printer builds it. MED-1 — the dedupe across contexts is per (report
// site, fault), so two uses in one slot content stay two reports.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource, loadBoot } from "../../../scripts/scrml-boot.ts";

let dir;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "s483-analyze-slot-ctx-"));
  await loadBoot({});
});
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
function write(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  return file;
}
async function errs(src) {
  const res = await compileSource(write(src));
  return res.diagnostics.filter((d) => d.severity === "error").map((d) => [d.code, d.message]);
}

// The front end alone, the printer stubbed (as analyze-markup-use-fanout-s483.test.js): "printer" when
// the program got there, else the error codes; and the time it took.
async function frontEnd(src) {
  const boot = await loadBoot({});
  const real = boot.mods.print.printProgram;
  const stop = new Error("s483-stop-at-printer");
  boot.mods.print.printProgram = () => { throw stop; };
  const t0 = performance.now();
  try {
    const res = await compileSource(write(src));
    return { ms: performance.now() - t0, got: res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code) };
  } catch (e) {
    if (e !== stop) throw e;
    return { ms: performance.now() - t0, got: "printer" };
  } finally {
    boot.mods.print.printProgram = real;
  }
}

const P = (...lines) => `<program>\n${lines.join("\n")}\n<p id="z">end</p>\n</program>\n`;
const nest = (tag, k, core) => `<${tag}>`.repeat(k) + core + `</${tag}>`.repeat(k);
// a `<slot/>` in each arm, svg first / html first
const W_G_FO = `<w b:boolean=true>\n</> renders <svg><g if=(b)><slot/></g><foreignObject else><slot/></foreignObject></svg>`;
const W_FO_G = `<w b:boolean=true>\n</> renders <svg><foreignObject if=(b)><slot/></foreignObject><g else><slot/></g></svg>`;
const W_SVG = `<w t:string="c">\n</> renders <svg><g><slot/></g></svg>`;
// the gap's svg ↔ foreignObject render cycle passing its `<slot/>` on
const PA_PB = `<pa d:int=2>\n</> renders <svg>\${d}<g if=(d > 0)><pb d=(d - 1)><slot/></pb></g><g else><slot/></g></svg>\n` +
  `<pb d:int=2>\n</> renders <foreignObject>\${d}<div if=(d > 0)><pa d=(d - 1)><slot/></pa></div><div else><slot/></div></foreignObject>`;
const BREAKOUT_B = "`<b>` cannot be a child of SVG content: the HTML parser ends the foreign content at a `<b>` start tag";

describe("slot content is judged in every context a `<slot/>` site can insert it in (§24.5 item 1)", () => {
  const refused = [
    ["brk1 / k1: the html arm first, the svg arm second (lands in foreignObject at its default value — still refused)",
      P(W_FO_G, `<main id="o"><w><b>x</b></w></main>`)],
    ["k4: an `<i>` given a value that keeps the svg arm closed", P(W_FO_G, `<main id="o"><w b=(true)><i>ok</i></w></main>`)],
    ["a pass-on: the first site in html, the passed-on one in svg",
      P(`<inner t:string="c">\n</> renders <svg><g><slot/></g></svg>`,
        `<outer b:boolean=true>\n</> renders <div><p if=(b)><slot/></p><inner else><slot/></inner></div>`,
        `<main id="o"><outer><b>x</b></outer></main>`)],
    ["MathML: an `<mtext>` arm first, an `<mrow>` arm second",
      P(`<w b:boolean=true>\n</> renders <math><mtext if=(b)><slot/></mtext><mrow else><slot/></mrow></math>`, `<main id="o"><w><b>x</b></w></main>`)],
    ["c01: through the svg ↔ foreignObject render cycle", P(PA_PB, `<main id="o"><pa><b>x</b></pa></main>`)],
    ["c1q2: a pass-on prefix chain into the cycle",
      P(PA_PB, `<q1 t:string="c">\n</> renders <div><pa><slot/></pa></div>`, `<q2 t:string="c">\n</> renders <div><q1><slot/></q1></div>`,
        `<main id="o"><q2><b>x</b></q2></main>`)],
    ["c30: through a MathML annotation-xml ↔ html cycle",
      P(`<ma d:int=2>\n</> renders <math>\${d}<semantics><mi>v</mi><annotation-xml if=(d > 0)><mb d=(d - 1)><slot/></mb></annotation-xml><annotation-xml else><slot/></annotation-xml></semantics></math>`,
        `<mb d:int=2>\n</> renders <math><semantics><mi>w</mi><annotation-xml encoding="text/html">\${d}<div if=(d > 0)><ma d=(d - 1)><slot/></ma></div><div else><slot/></div></annotation-xml></semantics></math>`,
        `<main id="o"><ma><b>x</b></ma></main>`)],
    ["a 40-deep pass-on chain (past the old cut at 16) into a two-context component",
      (() => {
        const ls = [W_G_FO.replace("<w ", "<q0 ")];
        for (let i = 1; i < 40; i++) ls.push(`<q${i} t:string="c">\n</> renders <div><q${i - 1}><slot/></q${i - 1}></div>`);
        return P(...ls, `<main id="o"><q39><b>x</b></q39></main>`);
      })()],
    ["slot content nested 18 uses deep (past the old cut at 16), one context", P(W_SVG, `<main id="o">${nest("w", 18, "<b>x</b>")}</main>`)],
    ["slot content nested 18 uses deep, two contexts", P(W_G_FO, `<main id="o">${nest("w", 18, "<b>x</b>")}</main>`)],
    ["a use 18 deep in slot content whose renders break out in svg",
      P(W_SVG, `<x t:string="c">\n</> renders <b>x</b>`, `<main id="o">${nest("w", 18, "<x/>")}</main>`)],
  ];
  for (const [name, src] of refused) {
    test(name, async () => {
      const e = await errs(src);
      expect(e.map((x) => x[0])).toEqual(["E-HTML-FOREIGN-BREAKOUT"]);
    }, 60000);
  }

  test("brk1: the report is the breakout's own, at the content (once)", async () => {
    const e = await errs(P(W_FO_G, `<main id="o"><w><b>x</b></w></main>`));
    expect(e.length).toBe(1);
    expect(e[0][1]).toStartWith(BREAKOUT_B);
  }, 60000);

  test("brk2 (the svg arm first) is refused as on main — the same one report", async () => {
    const e = await errs(P(W_G_FO, `<main id="o"><w b=(false)><b>x</b></w></main>`));
    expect(e.length).toBe(1);
    expect(e[0][0]).toBe("E-HTML-FOREIGN-BREAKOUT");
    expect(e[0][1]).toStartWith(BREAKOUT_B);
  }, 60000);

  test("a fault reached in several contexts and through nested uses is reported once per use (12 nested two-context uses)", async () => {
    const e = await errs(P(W_G_FO, `<main id="o">${nest("w", 12, "<b>x</b>")}</main>`));
    expect(e.length).toBe(1);
    expect(e[0][1]).toStartWith(BREAKOUT_B);
  }, 60000);

  // prov=pa-ruled S483-fault-once-per-use (reading: per foreign context): the svg and the MathML
  // break-out of the same content are two faults — another parser behaviour and another fix
  // (`foreignObject` vs `mtext`) — so two reports; "not repeated per path" is about identical copies.
  test("two foreign contexts (svg and MathML): one report per context, each naming its own", async () => {
    const e = await errs(P(`<w b:boolean=true>\n</> renders <div><svg if=(b)><g><slot/></g></svg><math else><mrow><slot/></mrow></math></div>`,
      `<main id="o"><w><b>x</b></w></main>`));
    expect(e.map((x) => x[0])).toEqual(["E-HTML-FOREIGN-BREAKOUT", "E-HTML-FOREIGN-BREAKOUT"]);
    expect(e[0][1]).toStartWith(BREAKOUT_B);
    expect(e[1][1]).toStartWith("`<b>` cannot be a child of MathML content");
  }, 60000);
});

describe("content legal in every context a two-context component inserts it in still compiles", () => {
  const ok = [
    ["text and an interpolation", P(W_G_FO, `<main id="o"><w>plain text \${1 + 1}</w></main>`)],
    ["an `<a>` (an element of html and svg alike)", P(W_G_FO, `<main id="o"><w><a href="#x">x</a></w></main>`)],
    ["a `<foreignObject>` holding HTML", P(W_G_FO, `<main id="o"><w><foreignObject><b>x</b></foreignObject></w></main>`)],
    // an SVG element in the html site is built as written (an unknown HTML element): no restructure, no §24.5 rule
    ["a `<circle>` (svg and html sites: not restructured in either)", P(W_G_FO, `<main id="o"><w><circle r="1"/></w></main>`)],
    ["HTML content of a component whose every site is html", P(`<w b:boolean=true>\n</> renders <div><p if=(b)><slot/></p><svg else><foreignObject><slot/></foreignObject></svg></div>`,
      `<main id="o"><w><b>x</b></w></main>`)],
  ];
  for (const [name, src] of ok) {
    test(name, async () => {
      const r = await frontEnd(src);
      expect(r.got).toBe("printer");
    }, 60000);
  }
});

describe("the walk stays linear in nested two-context slot content (timing guard: front end < 2 s)", () => {
  // the #2167 review's n18 shape: walked once per context per level without the memo, 2^18 walks
  test("n18: a two-context component nested 18 deep around a `<circle>`", async () => {
    const r = await frontEnd(P(W_G_FO, `<main id="o">${nest("w", 18, `<circle r="1"/>`)}</main>`));
    expect(r.got).toBe("printer");
    expect(r.ms).toBeLessThan(2000);
  }, 60000);

  test("n24", async () => {
    const r = await frontEnd(P(W_G_FO, `<main id="o">${nest("w", 24, `<circle r="1"/>`)}</main>`));
    expect(r.got).toBe("printer");
    expect(r.ms).toBeLessThan(2000);
  }, 60000);

  test("a dense slot pass-on (6 declarations each passing to every one, two contexts), its content nested 6 deep", async () => {
    const ds = [];
    for (let i = 0; i < 6; i++) {
      let arms = `<g if=(n <= 0)><slot/></g>`;
      for (let j = 0; j < 6; j++) {
        const t = j % 2 === 0 ? "foreignObject" : "g";
        arms += `<${t} else-if=(n == ${j + 1})><d${j} n=(n - 1)><slot/></d${j}></${t}>`;
      }
      ds.push(`<d${i} n:int=0>\n</> renders <svg>${arms}<foreignObject else><slot/></foreignObject></svg>`);
    }
    const r = await frontEnd(P(...ds, `<main id="o">${nest("d5", 6, `<circle r="1"/>`)}</main>`));
    expect(r.got).toBe("printer");
    expect(r.ms).toBeLessThan(2000);
  }, 60000);
});

// r1 (#2170 review HIGH-1): a `<match>` arm is a variant name, never the element it spells. Its content
// is inserted where the `<match>` stands (§18.0.1), so a `<slot/>` in it is a site of the hole's context.
describe("a `<slot/>` in a `<match>` arm is a site of the context the `<match>` stands in", () => {
  const MATCH_SVG = (ty, vs, arm, other) => `type ${ty}:enum = { ${vs} }\nlet <ph:${ty}=(${ty}.${arm})/>\n` +
    `<w t:string="c">\n</> renders <svg><match on=@ph><${arm}><slot/></><${other}><g>o</g></></match></svg>`;
  const refused = [
    ["matchT: a `<Title>` arm in svg (not svg `<title>`, an html-integration point)",
      P(MATCH_SVG("Ph", "Title, Other", "Title", "Other"), `<main id="o"><w><b>x</b></w></main>`)],
    ["matchFO: a `<ForeignObject>` arm in svg (not a `foreignObject`)",
      P(MATCH_SVG("Ph", "ForeignObject, Other", "ForeignObject", "Other"), `<main id="o"><w><b>x</b></w></main>`)],
    ["matchMi: a `<Mi>` arm in MathML (not a text-integration `<mi>`)",
      P(`type K:enum = { Mi, Mrow }\nlet <k:K=(K.Mi)/>`,
        `<w t:string="c">\n</> renders <math><match on=@k><Mi><slot/></><Mrow><mrow>r</mrow></></match></math>`,
        `<main id="o"><w><b>x</b></w></main>`)],
    ["matchDesc: a sort order's `<Desc>` arm in svg, the other arm first",
      P(`type Order:enum = { Asc, Desc }\nlet <order:Order=(Order.Asc)/>`,
        `<chart t:string="c">\n</> renders <svg><g><match on=@order><Asc><g>a</g></><Desc><slot/></></match></g></svg>`,
        `<main id="o"><chart><b>x</b></chart></main>`)],
    ["a `<match>` nested in an arm: `<Html>` then `<Desc>`, both in svg",
      P(`type A:enum = { Html, Other }\ntype B:enum = { ForeignObject, Desc }\nlet <a:A=(A.Html)/>\nlet <bb:B=(B.Desc)/>`,
        `<w t:string="c">\n</> renders <svg><match on=@a><Html><match on=@bb><ForeignObject><g>f</g></><Desc><slot/></></match></><Other><g>o</g></></match></svg>`,
        `<main id="o"><w><b>x</b></w></main>`)],
    ["an arm named like a declaration (`<Panel>`) is no use of it: its `<slot/>` stays in svg",
      P(`type V:enum = { Panel, Other }\nlet <v:V=(V.Panel)/>`,
        `<Panel t:string="c">\n</> renders <svg><foreignObject><slot/></foreignObject></svg>`,
        `<w t:string="c">\n</> renders <svg><match on=@v><Panel><slot/></><Other><g>o</g></></match></svg>`,
        `<main id="o"><w><b>x</b></w></main>`)],
  ];
  for (const [name, src] of refused) {
    test(name, async () => {
      const e = await errs(src);
      expect(e.map((x) => x[0])).toEqual(["E-HTML-FOREIGN-BREAKOUT"]);
      expect(e[0][1]).toContain("`<b>` cannot be a child of");
    }, 60000);
  }

  test("matchSvg: an `<Svg>` arm inside a `<div>` inserts the content in html — accepted (was refused on main)", async () => {
    const r = await frontEnd(P(`type V:enum = { Svg, Html }\nlet <v:V=(V.Html)/>`,
      `<w t:string="c">\n</> renders <div><match on=@v><Svg><slot/></><Html><p>h</p></></match></div>`,
      `<main id="o"><w><b>x</b></w></main>`));
    expect(r.got).toBe("printer");
  }, 60000);

  test("an `<Optgroup>` arm in a `<select>` is no `<optgroup>`: option groups passed to it do not nest (was E-HTML-OPTGROUP-NESTED)", async () => {
    const r = await frontEnd(P(`type G:enum = { Optgroup, Plain }\nlet <g:G=(G.Optgroup)/>`,
      `<w t:string="c">\n</> renders <select><match on=@g><Optgroup><slot/></><Plain><option>p</option></></match></select>`,
      `<main id="o"><w><optgroup label="a"><option>o</option></optgroup></w></main>`));
    expect(r.got).toBe("printer");
  }, 60000);

  test("control: a real `<optgroup>` site still refuses an option group passed into it", async () => {
    const e = await errs(P(`<w t:string="c">\n</> renders <select><optgroup label="z"><slot/></optgroup></select>`,
      `<main id="o"><w><optgroup label="a"><option>o</option></optgroup></w></main>`));
    expect(e.map((x) => x[0])).toEqual(["E-HTML-OPTGROUP-NESTED"]);
  }, 60000);
});

// r1 (#2170 review MED-1): two uses in one slot content are two report sites — two reports whether the
// content has one context or several (the r0 dedupe keyed on the origin alone and kept one).
describe("a fault is reported once per use: two uses in one slot content, two reports", () => {
  const X = `<x t:string="c">\n</> renders <b>x</b>`;
  test("twox: a two-context component (svg and foreignObject sites)", async () => {
    const e = await errs(P(X, W_G_FO, `<main id="o"><w><x/><x/></w></main>`));
    expect(e.map((x) => x[0])).toEqual(["E-HTML-FOREIGN-BREAKOUT", "E-HTML-FOREIGN-BREAKOUT"]);
  }, 60000);
  test("twox1: a one-context component (two svg sites)", async () => {
    const e = await errs(P(X, `<w b:boolean=true>\n</> renders <svg><g if=(b)><slot/></g><g else><slot/></g></svg>`,
      `<main id="o"><w><x/><x/></w></main>`));
    expect(e.map((x) => x[0])).toEqual(["E-HTML-FOREIGN-BREAKOUT", "E-HTML-FOREIGN-BREAKOUT"]);
  }, 60000);
});
