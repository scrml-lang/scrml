// analyze-unfold-depth-s484.test.js — lane s484-analyze-unfold (g-boot-analyze-unfold-depth-cut-s483).
//
// SPEC §24.5 item 1: "The same holds for a declaration's renders where the declaration is **used**
// in such a position. That fault is reported at the use, because the renders are inserted, and
// parsed, in the use's context." (item 4, E-HTML-OPTGROUP-NESTED, judges a template placed inside a
// `<select>` the same way.) A use's renders are inserted in the use's context however the use is
// reached, so the analyzer judges them there through ANY number of nested uses. Before, analyze.scrml mkUse / mkStar unfolded renders only while the walk's depth
// was below 16: a declaration reached in a foreign / `<select>` context only through 16 or more
// nested uses of other declarations was never judged there, and the page threw at load (blank).
// Now the walk has no depth: its memo is keyed (template, ns, place); a render cycle (a strongly
// connected set of keyed walks, found as the walk runs) is walked again on its own (analyze.scrml
// mkOpen .. mkLevels, #2175 r2): climbed from its first walk where it only grows, else unfolded in
// rounds from nothing until the faults its entries hold repeat a round's, then given the shortest
// chain of uses for each — a fault with none (it holds at every depth only because the cut is empty)
// is not reported. Every refusal in the first block compiled on main f9ece3ebe; every control compiles
// on both. Probes: ~/.cache/scrml/review/s484-analyze-unfold/p/, the gap's
// ~/.cache/scrml/review/s483-analyze-slot-ctx-r1/pd/, the #2175 reviews' ~/.cache/scrml/review/s484-2175rev/p/
// (m1, m2, twopass, bcN), s484-2175-r1rev/p/ (h1-h3, h399) and pc/ (ringf), and fz4/.
// The last blocks (#2175 reviews MED-1) pin what only the cycle machinery gets right; its mutants
// each fail a test here: ~/.cache/scrml/review/s484-analyze-unfold-r2/mut-summary.txt.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource, loadBoot } from "../../../scripts/scrml-boot.ts";

let dir;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "s484-analyze-unfold-"));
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

// The front end alone, the printer stubbed (as analyze-slot-ctx-s483.test.js): "printer" when the
// program got there, else the error codes; and the time it took.
async function frontEnd(src) {
  const boot = await loadBoot({});
  const real = boot.mods.print.printProgram;
  const stop = new Error("s484-stop-at-printer");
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
// `<q0>` renders `leaf`; `<qi>` renders `<q(i-1)/>` (wrapped by `wrap`) for i = 1..k; `top` holds `TOP` for `<qk/>`
function chain(k, leaf, top, pre = [], wrap = (x) => x) {
  const ls = [...pre, `<q0 t:string="c">\n</> renders ${leaf}`];
  for (let i = 1; i <= k; i++) ls.push(`<q${i} t:string="c">\n</> renders ${wrap(`<q${i - 1}/>`)}`);
  return P(...ls, top.replace("TOP", `<q${k}/>`));
}
const SVG = `<main id="o"><svg><g>TOP</g></svg></main>`;
const SEL = `<main id="o"><select><optgroup label="o">TOP</optgroup></select></main>`;
const MATH = `<main id="o"><math><mrow>TOP</mrow></math></main>`;
const OPTGROUP = `<optgroup label="a"><option>x</option></optgroup>`;
// a self-recursive leaf (guarded, §66.6.2 rule 2) whose fault is in the recursion
const REC = (x) => `<r d:int=3>\n</> renders <g><r d=(d - 1) if=(d > 0)/>${x}</g>`;
// a slot cycle: `<s>` passes itself to `<w>` as slot content; the fault only through the content's unfold
const SLOTCYC = (x) => [`<w t:string="c">\n</> renders <g><slot/></g>`, `<p2 t:string="c">\n</> renders ${x}`,
  `<s d:int=2>\n</> renders <w><s d=(d - 1) if=(d > 0)/><p2/></w>`];
// a graph field's state-child body (`<*phase/>`, MStateView) in a component
const STATEVIEW = (x) => [`type Phase:enum = { Idle, Done }`,
  `<x t:string="c">\n    <phase:Phase=.Idle>\n        <Idle rule=.Done>${x}</>\n        <Done rule=.Idle><text>d</text></>\n    </>\n</> renders <g><*phase/></g>`];
// a ring of k declarations, each using the next `fan` (guarded); r0 holds `x`; entered at r1
function ring(k, fan, x) {
  const ls = [];
  for (let i = 0; i < k; i++) {
    let uses = "";
    for (let j = 1; j <= fan; j++) uses += `<r${(i + j) % k} d=(d - 1) if=(d > 0)/>`;
    ls.push(`<r${i} d:int=3>\n</> renders <g>${uses}${i == 0 ? x : ""}</g>`);
  }
  return P(...ls, `<main id="o"><svg><r1/></svg></main>`);
}
// k declarations, each using all k in an `<each>` row (#2166 review ke*); k_k holds `x`
function dense(k, x) {
  let us = "";
  for (let j = 1; j <= k; j++) us += `<k${j}/>`;
  const ls = [`<items:int[replace, write]=([1, 2])/>`];
  for (let i = 1; i <= k; i++) ls.push(`<k${i} t:string="c">\n</> renders <g><each in=@items as it>${us}</each>${i == k ? x : ""}</g>`);
  return P(...ls, `<main id="o"><svg><k1/></svg></main>`);
}
const BRK = "E-HTML-FOREIGN-BREAKOUT";

describe("a use's renders are judged in its foreign / `<select>` context through any number of nested uses (§24.5)", () => {
  const refused = [
    ["chain16: `<b>` 17 declarations below `<svg>` (the gap's first compiling depth)", chain(16, "<b>x</b>", SVG), BRK],
    ["chain40", chain(40, "<b>x</b>", SVG), BRK],
    ["gchain40: each render wraps the next in `<g>`", chain(40, "<b>x</b>", SVG, [], (x) => `<g>${x}</g>`), BRK],
    ["slotchain40: the `<b>` is literal slot content in q0's render",
      chain(40, "<x><b>x</b></x>", SVG, [`<x t:string="c">\n</> renders <g><slot/></g>`]), BRK],
    ["MathML: a `<div>` 41 declarations below `<mrow>`", chain(40, "<div>x</div>", MATH), BRK],
    ["selchain40: an `<optgroup>` 41 declarations below a `<select>`'s `<optgroup>` (§24.5 item 4)", chain(40, OPTGROUP, SEL), "E-HTML-OPTGROUP-NESTED"],
    ["a 40-deep chain into a self-recursive leaf", chain(40, "<r/>", SVG, [REC("<b>x</b>")]), BRK],
    ["a ring of 20, the fault 19 uses from where it is entered", ring(20, 1, "<b>x</b>"), BRK],
    ["a 40-deep chain into a slot cycle", chain(40, "<s/>", SVG, SLOTCYC("<b>x</b>")), BRK],
    ["a 40-deep chain into a state-child body (`<*phase/>`)", chain(40, "<x/>", SVG, STATEVIEW("<p>x</p>")), BRK],
  ];
  for (const [name, src, code] of refused) {
    test(name, async () => {
      const e = await errs(src);
      expect(e.map((x) => x[0])).toEqual([code]);
    }, 60000);
  }

  test("controls: the same shapes with markup that holds there compile", async () => {
    const ok = [
      chain(40, "<text>x</text>", SVG),
      chain(40, "<option>x</option>", SEL),
      chain(40, "<r/>", SVG, [REC("<text>x</text>")]),
      ring(20, 1, "<text>x</text>"),
      chain(40, "<s/>", SVG, SLOTCYC("<text>x</text>")),
      chain(40, "<x/>", SVG, STATEVIEW("<text>x</text>")),
      chain(40, "<b>x</b>", `<main id="o"><div>TOP</div></main>`),
    ];
    for (const src of ok) expect(await errs(src)).toEqual([]);
  }, 120000);

  test("the report is at the outer use, named down the chain, once", async () => {
    const e = await errs(chain(40, "<b>x</b>", SVG));
    expect(e.length).toBe(1);
    expect(e[0][1]).toStartWith("`<q40>` is used inside SVG content, where its renders do not hold: `<q39>` is used inside SVG content");
    expect(e[0][1]).toContain("`<q0>` is used inside SVG content, where its renders do not hold: `<b>` cannot be a child of SVG content");
  }, 60000);

  test("a cycle with two faults on paths of different length: each reported once, at the use", async () => {
    const e = await errs(P(`<a d:int=2>\n</> renders <g><b2 d=(d - 1) if=(d > 0)/><p>x</p></g>`,
      `<b2 d:int=2>\n</> renders <g><a d=(d - 1) if=(d > 0)/><b>y</b></g>`, `<main id="o"><svg><a/></svg></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK]);
    expect(e[0][1]).toStartWith("`<a>` is used inside SVG content, where its renders do not hold: `<b2>` is used inside SVG content");
    expect(e[1][1]).toStartWith("`<a>` is used inside SVG content, where its renders do not hold: `<p>` cannot be a child");
  }, 60000);
});

describe("cost: no depth, no blow-up (#2166 review HIGH-1: dense recursion must stay linear)", () => {
  const cases = [
    ["a 60-deep chain, refused", chain(60, "<b>x</b>", SVG), [BRK]],
    ["a 60-deep chain, accepted", chain(60, "<text>x</text>", SVG), "printer"],
    ["16 declarations each using all 16 in svg, accepted (ke16)", dense(16, ""), "printer"],
    ["the same with a fault in the cycle (several passes)", dense(16, "<b>x</b>"), [BRK]],
    ["a ring of 24 each using the next 3, a fault in the cycle", ring(24, 3, "<b>x</b>"), [BRK]],
  ];
  for (const [name, src, want] of cases) {
    test(name + " — under 2 s", async () => {
      const r = await frontEnd(src);
      expect(r.got).toEqual(want);
      expect(r.ms).toBeLessThan(2000);
    }, 60000);
  }
});

// #2175 review MED-1 / HIGH-1 / HIGH-2 — the render-cycle machinery itself (mkOpen .. mkLevels). Each
// case compiles to exactly the diagnostics of main's depth-16 unfold, and of the same unfold cut at 47
// and at 48 (checked on those builds), in well under 2 s.
describe("render cycles: settled per cycle, as the unfold (#2175 review)", () => {
  // the review's backchain: q_i uses q_(i+1) (tree) and q_(i-1) (a back edge); the fault in q0
  function backchain(n, fault) {
    const ls = [];
    for (let i = 0; i <= n; i++) {
      let kids = (i == 0 && fault) ? "<b>x</b>" : "";
      if (i < n) kids += `<q${i + 1} d=(d - 1) if=(d > 0)/>`;
      if (i > 0) kids += `<q${i - 1} d=(d - 1) if=(d > 0)/>`;
      ls.push(`<q${i} d:int=3>\n</> renders <g>${kids}</g>`);
    }
    return P(...ls, `<main id="o"><svg><g><q0/></g></svg></main>`);
  }
  // f267 (review fz), reduced: main 2x E-COMPONENT-021 and the `<b>` once; r0 never returned
  const M1 = P(`<a0 d:int=3>\n</> renders <g></g>`,
    `<a1 d:int=3>\n</> renders <g><a1 d=(d - 1) if=(d > 0)><math><a0 d=(d - 1) if=(d > 0)/><a1 d=(d - 1) if=(d > 0)><b>x</b></a1></math></a1></g>`,
    `<main id="o"></main>`);
  // f136 (review fz), reduced: four declarations, an empty `<main>`; r0 never returned (capped, a phantom)
  const M2 = P(`<a0 d:int=3>\n</> renders <g><a3 d=(d - 1) if=(d > 0)><a1 d=(d - 1) if=(d > 0)/></a3><annotation-xml encoding="text/html"><a3 d=(d - 1) if=(d > 0)/></annotation-xml></g>`,
    `<a1 d:int=3>\n</> renders <g><tspan><a0 d=(d - 1) if=(d > 0)/></tspan></g>`,
    `<a2 d:int=3>\n</> renders <g></g>`,
    `<a3 d:int=3>\n</> renders <g><foreignObject><a0 d=(d - 1) if=(d > 0)/><select><a1 d=(d - 1) if=(d > 0)/></select><a3 d=(d - 1) if=(d > 0)/></foreignObject><a3 d=(d - 1) if=(d > 0)/><span><math><slot/></math><a3 d=(d - 1) if=(d > 0)><a2 d=(d - 1) if=(d > 0)/><a0 d=(d - 1) if=(d > 0)/></a3><mtext><a0 d=(d - 1) if=(d > 0)/></mtext></span></g>`,
    `<main id="o"></main>`);

  test("two uses of one cycle: the second reads the entry the first settled (review p/twopass)", async () => {
    const e = await errs(P(`<a d:int=3>\n</> renders <g><b2 d=(d - 1) if=(d > 0)/><b>x</b></g>`,
      `<b2 d:int=3>\n</> renders <g><a d=(d - 1) if=(d > 0)/></g>`,
      `<main id="o"><svg><a/></svg><svg><b2/></svg></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK]);
    expect(e[0][1]).toStartWith("`<a>` is used inside SVG content, where its renders do not hold: `<b>` cannot be a child");
    expect(e[1][1]).toStartWith("`<b2>` is used inside SVG content, where its renders do not hold: `<a>` is used inside SVG content, where its renders do not hold: `<b>` cannot be a child");
  }, 60000);

  test("a back-edge chain of 20: one report at the use, the cycle walked as one (review bcN)", async () => {
    const r = await frontEnd(backchain(20, true));
    expect(r.got).toEqual([BRK]);
    expect(r.ms).toBeLessThan(2000);
    const ok = await frontEnd(backchain(20, false));
    expect(ok.got).toEqual("printer");
  }, 60000);

  test("a cycle whose `alone` walk reads the cycle ends, as main answers (review HIGH-2 p/m1)", async () => {
    const r = await frontEnd(M1);
    expect(r.got).toEqual(["E-COMPONENT-021", "E-COMPONENT-021", BRK]);
    expect(r.ms).toBeLessThan(2000);
  }, 60000);

  test("four declarations in one cycle through slot content and a `<select>` end, as main answers (review HIGH-2 p/m2)", async () => {
    const r = await frontEnd(M2);
    expect(r.got).toEqual([BRK, BRK]);
    expect(r.ms).toBeLessThan(2000);
    const e = await errs(M2);
    expect(e[0][1]).toStartWith("`<a1>` is used inside MathML content, where its renders do not hold: `<a0>` is used inside MathML content, where its renders do not hold: `<a3>` is used inside MathML content, where its renders do not hold: `<span>` cannot be a child");
    expect(e[1][1]).toStartWith("`<a0>` is used inside MathML content, where its renders do not hold: `<a3>` is used inside MathML content, where its renders do not hold: `<span>` cannot be a child");
  }, 60000);

  test("one fault on two equally shallow paths: the first in walk order, though the other settles first", async () => {
    // a reaches z's `<b>` through x (via w's slot content: one round more) and through y, both two
    // uses deep: a round settles the y path first, then the entry changes to the x path at the same
    // length — the report names x, as main's unfold does
    const e = await errs(P(`<w t:string="c">\n</> renders <g><slot/></g>`,
      `<a d:int=3>\n</> renders <g><x d=(d - 1) if=(d > 0)/><y d=(d - 1) if=(d > 0)/></g>`,
      `<x d:int=3>\n</> renders <g><w><z d=(d - 1) if=(d > 0)/></w></g>`,
      `<y d:int=3>\n</> renders <g><z d=(d - 1) if=(d > 0)/></g>`,
      `<z d:int=3>\n</> renders <g><a d=(d - 1) if=(d > 0)/><b>x</b></g>`,
      `<main id="o"><svg><a/></svg></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK]);
    expect(e[0][1]).toStartWith("`<a>` is used inside SVG content, where its renders do not hold: `<x>` is used inside SVG content, where its renders do not hold: `<z>` is used inside SVG content");
  }, 60000);

  test("a subtracted read that grows under the cycle: unfolded in rounds, as main answers", async () => {
    // q's `alone` walk reads y in MathML (q's `<math>` is SVG's own element in q's SVG walk), and y's
    // `<p>` breaks out of SVG but not out of MathML's `<mi>`: the unfold first keeps y's `<p>` at q,
    // then drops it when y-in-MathML gains q's `<b>` a round later — not an ascent
    const e = await errs(P(`<q d:int=3>\n</> renders <g><math><y d=(d - 1) if=(d > 0)/></math><svg><q d=(d - 1) if=(d > 0)/></svg><b>x</b></g>`,
      `<y d:int=3>\n</> renders <g><mrow><q d=(d - 1) if=(d > 0)/></mrow><mi><p>y</p></mi></g>`,
      `<main id="o"><svg><q/></svg><math><q/></math><svg><y/></svg><math><y/></math></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK, BRK, BRK, BRK, BRK, BRK]);
  }, 60000);

  test("a cycle the unfold settles though r1's stages alone would alternate (review fz f1246): the unfold's answer", async () => {
    const src = P(`type Phase:enum = { Idle, Done }`, `<items:int[replace, write]=([1, 2])/>`,
      `<x0 t:string="c">\n    <phase:Phase=.Idle>\n        <Idle rule=.Done><mi>m</mi></>\n        <Done rule=.Idle><text>d</text></>\n    </>\n</> renders <g><*phase/></g>`,
      `<a0 d:int=3>\n</> renders <g><semantics><a1 d=(d - 1) if=(d > 0)><semantics><a2 d=(d - 1) if=(d > 0)/></semantics><a2 d=(d - 1) if=(d > 0)/></a1><each in=@items as it><text>t</text><mtext if=(d > 1)><a1 d=(d - 1) if=(d > 0)/><a2 d=(d - 1) if=(d > 0)/><a0 d=(d - 1) if=(d > 0)/></mtext><select><a3 d=(d - 1) if=(d > 0)/><b>x</b><mi>i</mi></select></each></semantics><a2 d=(d - 1) if=(d > 0)><semantics><a2 d=(d - 1) if=(d > 0)/><g><text>t</text></g></semantics><a0 d=(d - 1) if=(d > 0)><annotation-xml encoding="text/html"><optgroup label="a"><option>x</option></optgroup><tspan>t</tspan></annotation-xml><a0 d=(d - 1) if=(d > 0)><tspan>t</tspan><text>t</text></a0><a2 d=(d - 1) if=(d > 0)><optgroup label="a"><option>x</option></optgroup><a3 d=(d - 1) if=(d > 0)/></a2></a0><a2 d=(d - 1) if=(d > 0)/></a2><a1 d=(d - 1) if=(d > 0)/></g>`,
      `<a1 d:int=3>\n</> renders <g><a3 d=(d - 1) if=(d > 0)><svg><a4 d=(d - 1) if=(d > 0)/><x0/></svg></a3><a1 d=(d - 1) if=(d > 0)/></g>`,
      `<a2 d:int=3>\n</> renders <g><a3 d=(d - 1) if=(d > 0)/></g>`,
      `<a3 d:int=3>\n</> renders <g><a0 d=(d - 1) if=(d > 0)><a2 d=(d - 1) if=(d > 0)/></a0></g>`,
      `<a4 d:int=3>\n</> renders <g><select if=(d > 1)><text>t</text><a1 d=(d - 1) if=(d > 0)/></select><math><semantics><option>o</option><a0 d=(d - 1) if=(d > 0)><option>o</option><optgroup label="a"><option>x</option></optgroup></a0><a1 d=(d - 1) if=(d > 0)/></semantics><svg><a3 d=(d - 1) if=(d > 0)/><mrow><mi>i</mi><optgroup label="a"><option>x</option></optgroup></mrow><x0/></svg><slot/></math><foreignObject><a3 d=(d - 1) if=(d > 0)/><option>o</option><a3 d=(d - 1) if=(d > 0)/></foreignObject></g>`,
      `<main id="o"><select><a3/></select><div><a2/></div></main>`);
    const r = await frontEnd(src);
    expect(r.got.filter((c) => c == BRK).length).toBe(4);
    expect(r.got.filter((c) => c == "E-COMPONENT-021").length).toBe(8);
    expect(r.got.length).toBe(12);
    expect(r.ms).toBeLessThan(2000);
  }, 60000);

  test("a `${ for … lift }` row inside a recursive render's slot content: judged, and the cycle ends", async () => {
    // the lifted row's nodes are walked in the use's context; a parser stand-in (nid < 0) would be
    // named in the memo key by its span and text (mkMemoKey) — lifted markup rows carry parsed nodes
    const e = await errs(P(`<items:int[replace, write]=([1, 2])/>`, `<w t:string="c">\n</> renders <g><slot/></g>`,
      `<q d:int=3>\n</> renders <g><w>\${ for (it of @items) { lift <q d=(d - 1) if=(d > 0)/>; } }<b>x</b></w></g>`,
      `<main id="o"><svg><q/></svg></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK]);
    expect(e[0][1]).toStartWith("`<q>` is used inside SVG content, where its renders do not hold: `<b>` cannot be a child");
  }, 60000);
});

// #2175 r1 review HIGH-1 / MED-1 / HIGH-2 — the unfold of a cycle whose subtracted `alone` walk reads
// the cycle is not an ascent: an entry loses a fault in a round and the rounds still settle (h2), or a
// fault holds at every depth only through the cut (h1099). r1 walked both in "stages", which invented
// an alternation on h2 (an internal error where main, main47 and main48 all give 2 reports) and, with
// the stages removed, looped on h1099. And a ring of n declarations with a fault each built n entries
// of n report texts n uses long (n^3, out of memory at n = 400).
describe("render cycles whose unfold is not an ascent; report text built once (#2175 r1 review)", () => {
  const G = "d=(d - 1) if=(d > 0)";
  // p/h2 (review fz4 h399, reduced): every use guarded, an empty `<main>` — the declarations' own walks
  // reach the cycle; the unfold loses `<a1>`'s `<b>` at `<a0>` in a round, and settles
  const H2 = [`<a0 d:int=3>\n</> renders <select><annotation-xml encoding="text/html"><div>v</div></annotation-xml><a1 ${G}/></select>`,
    `<a1 d:int=3>\n</> renders <g><b>x</b><math><a3 ${G}/><a4 ${G}/></math></g>`,
    `<a2 d:int=3>\n</> renders <g><a1 ${G}/></g>`,
    `<a3 d:int=3>\n</> renders <g><a0 ${G}/></g>`,
    `<a4 d:int=3>\n</> renders <svg><a2 ${G}/></svg>`];
  const A3 = "`<a3>` is used inside MathML content, where its renders do not hold: `<a0>` is used inside MathML content, where its renders do not hold: `<a1>` is used inside MathML content, where its renders do not hold: `<b>` cannot be a child of MathML content";
  const A2 = "`<a2>` is used inside SVG content, where its renders do not hold: `<a1>` is used inside SVG content, where its renders do not hold: `<b>` cannot be a child of SVG content";

  test("an unfold that loses a fault in a round and settles: its answer, no internal error (review p/h2)", async () => {
    const r = await frontEnd(P(...H2, `<main id="o"></main>`));
    expect(r.got).toEqual([BRK, BRK]);
    expect(r.ms).toBeLessThan(2000);
    const e = await errs(P(...H2, `<main id="o"></main>`));
    expect(e.filter((x) => x[1].startsWith(A2)).length).toBe(1);
    expect(e.filter((x) => x[1].startsWith(A3)).length).toBe(1);
  }, 60000);

  test("the same cycle used once more from `<main>` (review p/h3): three reports", async () => {
    const e = await errs(P(...H2, `<main id="o"><svg><a2/></svg><p>ok</p></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK, BRK]);
    expect(e.filter((x) => x[1].startsWith(A2)).length).toBe(2);
    expect(e.filter((x) => x[1].startsWith(A3)).length).toBe(1);
  }, 60000);

  // fz4 h1099, reduced (and guarded): `<a1>`'s `<hr>` in SVG reaches `<a4>` round the cycle a4 → a0 →
  // a3 → a4 → a1, and at every depth `alone` (`<a1>` in HTML) cancels it — except at the cut, where
  // the entry it would be cancelled by is empty. main reports it with a chain exactly as long as its
  // cut (14 "is used inside" on main, 47 on main48): no finite chain holds it, so it is not reported.
  // r1 with its stages removed never ended here (the fault's level rose with every round).
  const H1099 = [`<a0 d:int=3>\n</> renders <a3 ${G}/>`,
    `<a1 d:int=3>\n</> renders <g><mi><hr/></mi><a4 ${G}/><svg><a4 ${G}/></svg></g>`,
    `<a3 d:int=3>\n</> renders <g><a4 ${G}/><b>x</b></g>`,
    `<a4 d:int=3>\n</> renders <a0 ${G}><math><a1 ${G}/></math></a0>`];

  test("a fault that holds only through the unfold's cut is not reported, and the cycle ends (review fz4 h1099)", async () => {
    const r = await frontEnd(P(...H1099, `<main id="o"></main>`));
    expect(r.got).toEqual(["E-COMPONENT-021", BRK, BRK]);
    expect(r.ms).toBeLessThan(2000);
    const e = await errs(P(...H1099, `<main id="o"></main>`));
    expect(e.some((x) => x[1].includes("`<hr>` cannot be a child"))).toBe(false);
    expect(e.filter((x) => x[1].startsWith("`<a4>` is used inside SVG content, where its renders do not hold: `<a0>` is used inside SVG content, where its renders do not hold: `<a3>` is used inside SVG content, where its renders do not hold: `<b>` cannot be a child")).length).toBe(1);
    expect(Math.max(...e.map((x) => x[1].split("is used inside").length - 1))).toBe(4);
  }, 60000);

  // a ring of n declarations, `<b>` in each, used once in `<svg>` (review pc/ringfN): n reports at the
  // use, the i-th with a chain i uses long
  function ringf(n) {
    const ls = [];
    for (let i = 0; i < n; i++) ls.push(`<r${i} d:int=3>\n</> renders <g><r${(i + 1) % n} ${G}/><b>x${i}</b></g>`);
    return P(...ls, `<main id="o"><svg><r0/></svg></main>`);
  }

  test("a ring of 200 with a fault in each: 200 reports, each fault once, chains up to 200 long — under 4 s", async () => {
    const r = await frontEnd(ringf(200));
    expect(r.got.length).toBe(200);
    expect(r.got.every((c) => c == BRK)).toBe(true);
    expect(r.ms).toBeLessThan(4000);
    const e = await errs(ringf(12));
    expect(e.length).toBe(12);
    const longest = e.map((x) => x[1].split("is used inside").length - 1).sort((a, b) => b - a)[0];
    expect(longest).toBe(12);
    expect(e.some((x) => x[1].startsWith("`<r0>` is used inside SVG content, where its renders do not hold: `<b>` cannot be a child"))).toBe(true);
  }, 60000);
});

