// analyze-markup-use-fanout-s483.test.js — lane s483-analyze-fanout: the analyzer's markup-context walk
// (SPEC §24.5: the foreign-content and `<select>` placement checks, analyze.scrml markupParseDiags) is
// polynomial in the program (g-boot-analyze-markup-use-fanout-hang-s483).
//
// A use inside `<svg>` / `<math>` / a `<select>` walks the used declaration's renders in that context
// (mkAtUse), and a use with slot content looks up the used declaration's `<slot/>` context and place
// (mkSlotNs / mkSlotPlace). With no memo, a guarded recursive render (§66.6.2 rule 2 — legal, it
// terminates at run time) was unfolded again at every use to the depth cap (16): k self-uses, each an
// `if=` arm judged twice (its own template and where it stands, mkSoft), cost (2k)^16 walks; self-uses
// nested in each other's slot content looked the declaration up again at every holder. Now the walk
// threads a memo (MkMemo) keyed by everything those walks read — the file, each walked node by its parsed
// identity (a declaration's renders by its element's NodeId, not the -1 wrapper's: #2162 r1), the
// context's namespace and place, and the depth — so each is computed once; the diagnostics are the same, to the
// text and order (the depth is part of the key, so the cap cuts where it did). Since s483-fault-once a
// recursively used declaration with a fault reports it once per use, not once per level of the unfold
// (analyze-recursive-fault-once-s483.test.js).
//
// Probes ~/.cache/scrml/review/s483-analyze-fanout/w/. The printer had the same unfold
// (g-boot-printer-multi-self-use-hang-s483, #2160), so the "reaches the printer" cases stub the
// printer: this file pins the ANALYZER's share, whatever the printer does.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource, loadBoot } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-analyze-fanout-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
function write(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  return file;
}
async function result(src) {
  return await compileSource(write(src));
}
async function diags(src) {
  const res = await result(src);
  return res.diagnostics.map((d) => [d.severity, d.code, d.message]);
}
async function texts(src, ids) {
  const res = await result(src);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  const run = await runBootstrapArtifact(res.client.html, res.client.js, [], {}, [], undefined);
  return ids.map((id) => String(run.body.querySelector("#" + id)?.textContent ?? "<none>").replace(/\s+/g, " ").trim());
}

// The front end alone (parse … analyze … check), the printer stubbed: "printer" when the program got
// there (no front-end error), else the error codes; and the time it took.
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

const P = (body) => `<program>\n${body}\n<p id="z">end</p>\n</program>\n`;
const selfUses = (k, use) => Array.from({ length: k }, () => use).join("");
const svgTree = (k) => P(`<tree d:int=2>\n</> renders <g>\${d}${selfUses(k, `<tree d=(d - 1) if=(d > 0)/>`)}</g>\n<main id="o"><svg><tree/></svg></main>`);
const mathTree = (k) => P(`<tree d:int=2>\n</> renders <mrow><mi>\${d}</mi>${selfUses(k, `<tree d=(d - 1) if=(d > 0)/>`)}</mrow>\n<main id="o"><math><tree/></math></main>`);
const slotTree = (k) => P(`<tree d:int=2>\n</> renders <div>\${d}${Array.from({ length: k }, (_, i) => `<tree d=(d - 1) if=(d > 0)><b>x${i}</b></tree>`).join("")}<slot/></div>\n<main id="o"><tree><u>s</u></tree></main>`);
// a16 (the #2160 review's probe): k self-uses nested in each other's slot content, passing the `<slot/>` on
const nestedSlot = (k) => P(`<x d:int=3>\n</> renders <div>\${d}<div if=(d > 0)>${"<x d=(d - 1)>".repeat(k)}<slot/>${"</x>".repeat(k)}</div><div else><slot/></div></div>\n<main id="o"><x><b>s</b></x></main>`);
// an L-deep chain of distinct declarations in <svg>, each using the next twice under `if=` (not recursive)
const dag = (L) => {
  let s = `<n${L} t:string="c">\n</> renders <circle r="1"/>\n`;
  for (let i = L - 1; i >= 0; i--) s += `<n${i} t:string="c">\n  let <ok:boolean=true/>\n</> renders <g><n${i + 1} if=(ok)/><n${i + 1} if=(ok)/></g>\n`;
  return P(s + `<main id="o"><svg><n0/></svg></main>`);
};

describe("the analyzer's markup walk is polynomial in the uses (timing guard: each well under 10 s)", () => {
  // on base ac7c4e202 every one but svgTree(1) / slotTree(2) / nestedSlot(*) was killed at 60 s
  // (front end alone); svgTree(1) took 1.2 s, slotTree(2) 1.1 s, dag(10) 33 s
  const cases = [
    ["svg14: two `if=` self-uses inside <svg>", svgTree(2)],
    ["three and four `if=` self-uses inside <svg>", svgTree(3)],
    ["four", svgTree(4)],
    ["two and three self-uses inside <math>", mathTree(2)],
    ["three in <math>", mathTree(3)],
    ["slot07k3: three self-uses with slot content (no <slot/> in it), the declaration's <slot/> after them", slotTree(3)],
    ["four of them", slotTree(4)],
    ["a16: two self-uses nested in each other's slot content", nestedSlot(2)],
    ["a16k3", nestedSlot(3)],
    ["a16k4", nestedSlot(4)],
    ["a 14-deep chain of distinct declarations, two `if=` uses per level, inside <svg>", dag(14)],
  ];
  for (const [name, src] of cases) {
    test(name, async () => {
      const r = await frontEnd(src);
      expect(r.got).toBe("printer");
      expect(r.ms).toBeLessThan(10000);
    }, 60000);
  }

  test("slot09: a <g> recursion passing its <slot/> on through `if=` / `else` self-uses inside <svg> — refused at once", async () => {
    const r = await frontEnd(P(`<tree d:int=2>\n</> renders <g>\${d}<tree d=(d - 1) if=(d > 0)><slot/></tree><tree d=(d - 1) else><slot/></tree></g>\n<main id="o"><svg><tree><circle r="1"/></tree></svg></main>`));
    // every branch of the `if=` chain mounts <tree> (§66.6.2 rule 2): it would never end at run time
    expect(r.got).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(r.ms).toBeLessThan(10000);
  }, 60000);
});

describe("controls — the diagnostics and the page are as before", () => {
  const BREAKOUT = "`<div>` cannot be a child of SVG content (inside `<g>`): the HTML parser ends the foreign content at a `<div>` start tag and builds it — and the markup after it — outside the `<svg>` / `<math>` (HTML §13.2.6.5, \"breakout\" start tags), so it never renders there (SPEC §24.5). Put HTML inside `<foreignObject>` (SVG) or `<mtext>` (MathML), or use an SVG / MathML element (`<text>`, `<tspan>`, `<g>`, `<mrow>`)";
  const USED = "`<tree>` is used inside SVG content, where its renders do not hold: ";

  test("a single self-use inside <svg> compiles and renders", async () => {
    expect(await texts(svgTree(1), ["o", "z"])).toEqual(["210", "end"]);
  }, 60000);

  test("a single self-use inside <math> compiles and renders", async () => {
    expect(await texts(mathTree(1), ["o", "z"])).toEqual(["210", "end"]);
  }, 60000);

  test("a self-use carrying slot content (no <slot/> in it) renders the finite tree", async () => {
    expect(await texts(slotTree(1), ["o", "z"])).toEqual(["210x0x0s", "end"]);
  }, 60000);

  test("the svg context is carried into slot content, through a passed-on <slot/>; a math context into <mrow>", async () => {
    const res = await result(P(`<pic t:string="c">
</> renders <svg><g><slot/></g></svg>
<outer t:string="c">
</> renders <div><pic><slot/></pic></div>
<main id="o"><outer><circle r="3"/></outer></main>`));
    expect(res.ok).toBe(true);
    // slot content placed in <pic>'s svg is judged there: an HTML <div> in it breaks out
    expect(await diags(P(`<pic t:string="c">
</> renders <svg><g><slot/></g></svg>
<main id="o"><pic><circle r="3"/><div>no</div></pic></main>`))).toEqual([["error", "E-HTML-FOREIGN-BREAKOUT", "`<div>` cannot be a child of SVG content: the HTML parser ends the foreign content at a `<div>` start tag and builds it — and the markup after it — outside the `<svg>` / `<math>` (HTML §13.2.6.5, \"breakout\" start tags), so it never renders there (SPEC §24.5). Put HTML inside `<foreignObject>` (SVG) or `<mtext>` (MathML), or use an SVG / MathML element (`<text>`, `<tspan>`, `<g>`, `<mrow>`)"]]);
    expect(await texts(P(`<eq t:string="c">
</> renders <math><mrow><slot/></mrow></math>
<main id="o"><eq><mi>x</mi></eq></main>`), ["o"])).toEqual(["x"]);
  }, 60000);

  test("a fault in a declaration used once inside <svg> is reported once, at the use, with the same text", async () => {
    expect(await diags(P(`<leaf t:string="c">
</> renders <g><div>bad</div></g>
<main id="o"><svg><leaf/></svg></main>`))).toEqual([["error", "E-HTML-FOREIGN-BREAKOUT", "`<leaf>` is used inside SVG content, where its renders do not hold: " + BREAKOUT]]);
  }, 60000);

  test("an error inside a recursively used declaration (in HTML) is reported once, at its site", async () => {
    const d = await diags(P(`<tree d:int=2>
</> renders <div>\${d}<table><b>x</b></table><tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/></div>
<main id="o"><tree/></main>`));
    expect(d.length).toBe(1);
    expect(d[0][1]).toBe("E-HTML-PARSER-REPAIR");
    expect(d[0][2]).toStartWith("`<b>` directly inside `<table>` is moved or wrapped by the HTML parser");
  }, 60000);

  test("a fault in a recursively used declaration inside <svg> (one self-use): reported once at the use", async () => {
    // s483-fault-once (g-boot-analyze-recursive-fault-repeats-s483, prov=pa-ruled S483-fault-once-per-use):
    // base reported it 16 times, once per level of the unfold, each one "is used inside" deeper; the
    // repeats are now deduped (mkFaultsOnce, analyze.scrml MkMemo: one report per fault, the
    // shallowest), so the use reports the fault once, with the first (shallowest) copy's text. analyze-recursive-fault-once-s483.test.js pins the rest.
    const d = await diags(P(`<tree d:int=2>
</> renders <g>\${d}<div>x</div><tree d=(d - 1) if=(d > 0)/></g>
<main id="o"><svg><tree/></svg></main>`));
    expect(d).toEqual([["error", "E-HTML-FOREIGN-BREAKOUT", USED + BREAKOUT]]);
  }, 60000);

  test("a recursive <optgroup> placed in a <select> is still E-HTML-OPTGROUP-NESTED", async () => {
    const d = await diags(P(`<opts d:int=2>
</> renders <optgroup label="g"><option>\${d}</option><opts d=(d - 1) if=(d > 0)/></optgroup>
<main id="o"><select><opts/></select></main>`));
    expect(d.map((x) => x[1])).toContain("E-HTML-OPTGROUP-NESTED");
  }, 60000);
});

// #2162 r1 (HIGH-1): the memo keyed every declaration of a file alike (the renders wrapper's nid, -1), so
// the first declaration walked in a context answered for the others — a fault in a second component
// was missed (six programs accepted that §24.5 refuses) or reported on the wrong one. Several
// declarations per foreign / `<select>` context, each program in both declaration orders; the
// diagnostics are base's (main 3f8d479ba, the walk without the memo), to the text, position and order.
describe("several declarations in one context — the diagnostics of base, in both declaration orders", () => {
  const P2 = (body) => `<program>\n${body}\n<p id="z">end</p>\n</program>\n`;
  const decl = (name, renders) => `<${name} t:string="c">\n</> renders ${renders}`;
  const GOOD = decl("good", `<g><circle r="2"/></g>`);
  const BAD = decl("bad", `<g><p>bad</p></g>`);
  const PIC = decl("pic", `<svg><g><slot/></g></svg>`);
  const BOX = decl("box", `<div><slot/></div>`);
  const MTH = decl("mth", `<math><mrow><slot/></mrow></math>`);
  const FINE = `<fine d:int=1>\n</> renders <optgroup label="a"><option>\${d}</option></optgroup>`;
  const OPTS = `<opts d:int=2>\n</> renders <optgroup label="g"><option>\${d}</option><opts d=(d - 1) if=(d > 0)/></optgroup>`;
  const OUTER = decl("outer", `<g><good/><bad/><good/></g>`);
  const LIB_GOOD = `export <good t:string="c"/>\nrenders <g><circle r="2"/></g>\n`;
  const LIB_BAD = `export <bad t:string="c"/>\nrenders <g><p>bad</p></g>\n`;

  const breakout = (tag, where, inG) => "`<" + tag + ">` cannot be a child of " + where + (inG ? " (inside `<g>`)" : "") + ": the HTML parser ends the foreign content at a `<" + tag + ">` start tag and builds it — and the markup after it — outside the `<svg>` / `<math>` (HTML §13.2.6.5, \"breakout\" start tags), so it never renders there (SPEC §24.5). Put HTML inside `<foreignObject>` (SVG) or `<mtext>` (MathML), or use an SVG / MathML element (`<text>`, `<tspan>`, `<g>`, `<mrow>`)";
  const usedIn = (tag, where) => "`<" + tag + ">` is used inside " + where + ", where its renders do not hold: ";
  const SVG = "SVG content", MATH = "MathML content", SEL = "a `<select>`";
  const NESTED = "an `<optgroup>` directly inside an `<optgroup>`, placed inside a `<select>` (by an `if=` arm, an `<each>` / `for … lift` row, a component's renders or a `<slot/>`): option groups do not nest in a `<select>` — the inner group's options are not in the `<select>`'s option list, so they cannot be chosen (SPEC §24.5) — write the inner `<optgroup>` after the outer one";
  const BREAK = "E-HTML-FOREIGN-BREAKOUT";
  const BAD_IN_SVG = usedIn("bad", SVG) + breakout("p", SVG, true);

  // [name, declarations, main, expected [code, line, col, message] — base's], lib (x2: [in order, reversed])
  const cases = [
    ["c1: <good/> then <bad/> in <svg> (bad's renders hold a <p>)", [GOOD, BAD], `<main id="o"><svg><good/><bad/></svg></main>`,
      [[BREAK, 6, 26, BAD_IN_SVG]]],
    ["c2: <bad/> then <good/> in <svg> — no false breakout on <good>", [GOOD, BAD], `<main id="o"><svg><bad/><good/></svg></main>`,
      [[BREAK, 6, 19, BAD_IN_SVG]]],
    ["c3: <box> (slot in a div) used before <pic> (slot in svg); pic's slot content holds a <div>", [PIC, BOX],
      `<main id="o"><div><box><span>a</span></box><pic><circle r="3"/><div>no</div></pic><box><circle r="3"/></box></div></main>`,
      [[BREAK, 6, 64, breakout("div", SVG, false)]]],
    ["c4: the slot-namespace lookup of <pic> after <box>", [BOX, PIC],
      `<main id="o"><div><box><div>ok</div></box><pic><circle r="3"/><div>no</div></pic></div></main>`,
      [[BREAK, 6, 63, breakout("div", SVG, false)]]],
    ["x1: <fine/> and a recursive <opts/> (nested optgroup) in <select>, both use orders", [FINE, OPTS],
      `<main id="o"><select><fine/><opts/></select><select><opts/><fine/></select></main>`,
      [["E-HTML-OPTGROUP-NESTED", 6, 29, usedIn("opts", SEL).repeat(2) + NESTED], ["E-HTML-OPTGROUP-NESTED", 6, 53, usedIn("opts", SEL).repeat(2) + NESTED]]],
    ["x2: two IMPORTED declarations, used in <svg> and <math>", null,
      `import { good, bad } from './lib.scrml';\n<main id="o"><svg><good/><bad/></svg><math><bad/></math></main>`,
      [[BREAK, 3, 26, BAD_IN_SVG], [BREAK, 3, 44, usedIn("bad", MATH) + breakout("p", MATH, true)]],
      [LIB_GOOD + LIB_BAD, LIB_BAD + LIB_GOOD]],
    ["x3: <outer> using good / bad / good, and a <bad> in a nested <g>", [GOOD, BAD, OUTER],
      `<main id="o"><svg><outer/></svg><svg><g><bad/></g></svg><math><good/></math></main>`,
      [[BREAK, 8, 19, usedIn("outer", SVG) + BAD_IN_SVG], [BREAK, 8, 41, BAD_IN_SVG]]],
    ["x4: three slot holders (div / math / svg), breakouts in the math and svg slot content", [PIC, MTH, BOX],
      `<main id="o"><box><div>a</div></box><mth><mi>x</mi><div>no</div></mth><pic><circle r="3"/><div>no</div></pic><box><circle r="3"/></box></main>`,
      [[BREAK, 8, 52, breakout("div", MATH, false)], [BREAK, 8, 91, breakout("div", SVG, false)]]],
  ];

  let k = 0;
  async function diagsOf(app, lib) {
    const sub = join(dir, `multi${k++}`);
    mkdirSync(sub);
    writeFileSync(join(sub, "app.scrml"), app);
    if (lib !== undefined) writeFileSync(join(sub, "lib.scrml"), lib);
    const res = await compileSource(join(sub, "app.scrml"));
    return res.diagnostics.map((d) => [d.severity, d.code, d.line, d.col, d.message]);
  }

  for (const [name, decls, main, want, lib] of cases) {
    for (const [order, ix] of [["declared in order", 0], ["declared in reverse", 1]]) {
      test(`${name} (${order})`, async () => {
        const app = decls === null ? P2(main) : P2((ix === 0 ? decls : [...decls].reverse()).join("\n") + "\n" + main);
        const got = await diagsOf(app, lib === undefined ? undefined : lib[ix]);
        expect(got).toEqual(want.map(([code, line, col, msg]) => ["error", code, line, col, msg]));
      }, 60000);
    }
  }
});
