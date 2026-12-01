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
// mkOpen .. mkAlternate, #2175 r3): each entry holds its DEFINITE faults and its POSSIBLE ones (the
// reported ones), each a least fixed point climbed with the dedupe's side held fixed (the
// well-founded semantics' alternating fixed point) — no depth, no order and no round count picks an
// answer, every fault has a finite chain, and a fault the dedupe drops whose origin nothing reported
// stands for is reported after all. Every refusal in the first block compiled on main f9ece3ebe; every
// control compiles on both. Probes: ~/.cache/scrml/review/s484-analyze-unfold/p/, the gap's
// ~/.cache/scrml/review/s483-analyze-slot-ctx-r1/pd/, the #2175 reviews' ~/.cache/scrml/review/s484-2175rev/p/
// (m1, m2, twopass, bcN), s484-2175-r1rev/p/ (h1-h3, h399) and pc/ (ringf), s484-2175-r2rev/p/
// (na1, alt2m, nr1, nr3, x9989, x9989i), and fz4/.
// The last blocks (#2175 reviews MED-1) pin what only the cycle machinery gets right; its mutants
// each fail a test here: ~/.cache/scrml/review/s484-analyze-unfold-r3/mut-summary.txt.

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

  // r3: main's 4 reports (13:46, 19:119, 19:216, 19:259), and 3 more where an `<a1>` / `<a3>` is used
  // inside a `<select>` (20:22, 11:280, 19:49): faults whose dedupe the cycle cannot decide (held in
  // some consistent answer — main's unfold settled the other) are reported, never chosen between
  test("a cycle the unfold settles though r1's stages alone would alternate (review fz f1246): every fault some answer holds", async () => {
    const src = P(`type Phase:enum = { Idle, Done }`, `<items:int[replace, write]=([1, 2])/>`,
      `<x0 t:string="c">\n    <phase:Phase=.Idle>\n        <Idle rule=.Done><mi>m</mi></>\n        <Done rule=.Idle><text>d</text></>\n    </>\n</> renders <g><*phase/></g>`,
      `<a0 d:int=3>\n</> renders <g><semantics><a1 d=(d - 1) if=(d > 0)><semantics><a2 d=(d - 1) if=(d > 0)/></semantics><a2 d=(d - 1) if=(d > 0)/></a1><each in=@items as it><text>t</text><mtext if=(d > 1)><a1 d=(d - 1) if=(d > 0)/><a2 d=(d - 1) if=(d > 0)/><a0 d=(d - 1) if=(d > 0)/></mtext><select><a3 d=(d - 1) if=(d > 0)/><b>x</b><mi>i</mi></select></each></semantics><a2 d=(d - 1) if=(d > 0)><semantics><a2 d=(d - 1) if=(d > 0)/><g><text>t</text></g></semantics><a0 d=(d - 1) if=(d > 0)><annotation-xml encoding="text/html"><optgroup label="a"><option>x</option></optgroup><tspan>t</tspan></annotation-xml><a0 d=(d - 1) if=(d > 0)><tspan>t</tspan><text>t</text></a0><a2 d=(d - 1) if=(d > 0)><optgroup label="a"><option>x</option></optgroup><a3 d=(d - 1) if=(d > 0)/></a2></a0><a2 d=(d - 1) if=(d > 0)/></a2><a1 d=(d - 1) if=(d > 0)/></g>`,
      `<a1 d:int=3>\n</> renders <g><a3 d=(d - 1) if=(d > 0)><svg><a4 d=(d - 1) if=(d > 0)/><x0/></svg></a3><a1 d=(d - 1) if=(d > 0)/></g>`,
      `<a2 d:int=3>\n</> renders <g><a3 d=(d - 1) if=(d > 0)/></g>`,
      `<a3 d:int=3>\n</> renders <g><a0 d=(d - 1) if=(d > 0)><a2 d=(d - 1) if=(d > 0)/></a0></g>`,
      `<a4 d:int=3>\n</> renders <g><select if=(d > 1)><text>t</text><a1 d=(d - 1) if=(d > 0)/></select><math><semantics><option>o</option><a0 d=(d - 1) if=(d > 0)><option>o</option><optgroup label="a"><option>x</option></optgroup></a0><a1 d=(d - 1) if=(d > 0)/></semantics><svg><a3 d=(d - 1) if=(d > 0)/><mrow><mi>i</mi><optgroup label="a"><option>x</option></optgroup></mrow><x0/></svg><slot/></math><foreignObject><a3 d=(d - 1) if=(d > 0)/><option>o</option><a3 d=(d - 1) if=(d > 0)/></foreignObject></g>`,
      `<main id="o"><select><a3/></select><div><a2/></div></main>`);
    const r = await frontEnd(src);
    expect(r.got.filter((c) => c == BRK).length).toBe(7);
    expect(r.got.filter((c) => c == "E-COMPONENT-021").length).toBe(8);
    expect(r.got.length).toBe(15);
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

  // r3 (#2175 r2 review HIGH-2): h2 has two consistent answers — `<a1>` in a `<select>` holds the
  // `<b>` that `<a3>` in MathML carries exactly when `<a3>` in MathML (its `alone` walk) does not, and
  // the reverse — and main's unfold settles one by the order its entries arrive in (the review's
  // x9989 / x9989i: one program, two answers). Both are reported: main's two (A2, A3), the `<b>` at
  // `<a1>` in the `<select>` (A1), and the `<div>` `<a2>` in SVG reaches through `<a3>` and `<a0>`.
  const A1 = "`<a1>` is used inside a `<select>`, where its renders do not hold: `<a3>` is used inside MathML content";
  const A2D = "`<a2>` is used inside SVG content, where its renders do not hold: `<a1>` is used inside SVG content, where its renders do not hold: `<a3>` is used inside SVG content, where its renders do not hold: `<a0>` is used inside SVG content, where its renders do not hold: `<div>` cannot be a child";

  test("a cycle whose dedupe has two consistent answers: every fault either holds, no internal error (review p/h2)", async () => {
    const r = await frontEnd(P(...H2, `<main id="o"></main>`));
    expect(r.got).toEqual([BRK, BRK, BRK, BRK]);
    expect(r.ms).toBeLessThan(2000);
    const e = await errs(P(...H2, `<main id="o"></main>`));
    expect(e.filter((x) => x[1].startsWith(A2)).length).toBe(1);
    expect(e.filter((x) => x[1].startsWith(A3)).length).toBe(1);
    expect(e.filter((x) => x[1].startsWith(A1)).length).toBe(1);
    expect(e.filter((x) => x[1].startsWith(A2D)).length).toBe(1);
  }, 60000);

  test("the same cycle used once more from `<main>` (review p/h3): the use reports what `<a2>` in SVG holds", async () => {
    const e = await errs(P(...H2, `<main id="o"><svg><a2/></svg><p>ok</p></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK, BRK, BRK, BRK, BRK]);
    expect(e.filter((x) => x[1].startsWith(A2)).length).toBe(2);
    expect(e.filter((x) => x[1].startsWith(A3)).length).toBe(1);
    expect(e.filter((x) => x[1].startsWith(A2D)).length).toBe(2);
  }, 60000);

  // fz4 h1099, reduced (and guarded): `<a1>`'s `<hr>` in SVG reaches `<a4>` round the cycle a4 → a0 →
  // a3 → a4 → a1, and at every depth the dedupe drops it (`<a1>` in MathML, the `alone` walk, holds a
  // breakout at the same use — another fault) — except at the cut, where that entry is empty. main
  // reports it with a chain exactly as long as its cut (14 "is used inside" on main, 47 on main48).
  // r1 with its stages removed never ended here (the fault's level rose with every round); r2 dropped
  // it (no finite chain survives the dedupe) — and nothing else reported the `<hr>`. r3: the dedupe
  // dropped it, nothing reported stands for its origin, so it is reported — at `<a4/>`, through its
  // shortest chain (two uses), not the cut's.
  const H1099 = [`<a0 d:int=3>\n</> renders <a3 ${G}/>`,
    `<a1 d:int=3>\n</> renders <g><mi><hr/></mi><a4 ${G}/><svg><a4 ${G}/></svg></g>`,
    `<a3 d:int=3>\n</> renders <g><a4 ${G}/><b>x</b></g>`,
    `<a4 d:int=3>\n</> renders <a0 ${G}><math><a1 ${G}/></math></a0>`];

  test("a fault main holds only through its cut, its origin reported nowhere else: reported through its shortest chain (review fz4 h1099)", async () => {
    const r = await frontEnd(P(...H1099, `<main id="o"></main>`));
    expect(r.got).toEqual(["E-COMPONENT-021", BRK, BRK, BRK]);
    expect(r.ms).toBeLessThan(2000);
    const e = await errs(P(...H1099, `<main id="o"></main>`));
    expect(e.filter((x) => x[1].includes("`<hr>` cannot be a child")).length).toBe(1);
    expect(e.filter((x) => x[1].startsWith("`<a4>` is used inside SVG content, where its renders do not hold: `<a1>` is used inside SVG content, where its renders do not hold: `<hr>` cannot be a child")).length).toBe(1);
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

// #2175 r2 review HIGH-1 / HIGH-2 / HIGH-3 / MED-1 — r2 subtracted inside the unfold: a fault that held
// only through the cut cancelled a real one and was then dropped itself (na1: nothing reported, the
// page breaks), the order entries outside the cycle arrived in picked the answer (x9989 / x9989i: one
// program, two answers on main), and a cycle whose dedupe has two consistent answers stopped the build
// with an internal error (alt2m, nr3) or picked one (nr1). r3: each entry's definite and possible faults
// as least fixed points (mkAlternate); the possible ones reported; a dropped fault whose origin nothing
// reported stands for, reported (mkRescued).
describe("the dedupe settled apart from the walk (#2175 r2 review)", () => {
  const G = "d=(d - 1) if=(d > 0)";
  const H = " is used inside ";
  const SV = "SVG content, where its renders do not hold: ";
  const MA = "MathML content, where its renders do not hold: ";

  // p/na1: main reports these three (with chains the cut's length); r2 reported nothing
  test("a fault a cut-only fault cancelled is reported, and nothing twice (review p/na1)", async () => {
    const e = await errs(P(`<a0 d:int=3>\n</> renders <g><math><svg><a2 ${G}/></svg></math><svg><a0 ${G}/></svg><foreignObject><b>x</b></foreignObject></g>`,
      `<a1 d:int=3>\n</> renders <g><mi><b>y</b></mi><svg><math><a0 ${G}/></math></svg><desc><a1 ${G}/></desc></g>`,
      `<a2 d:int=3>\n</> renders <g><math><a1 ${G}/></math><math><svg><a2 ${G}/></svg></math></g>`,
      `<main id="o"></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK, BRK]);
    expect(e.filter((x) => x[1].startsWith("`<a0>`" + H + SV + "`<a2>`" + H + SV + "`<a1>`" + H + SV + "`<b>` cannot be a child")).length).toBe(2);
    expect(e.filter((x) => x[1].startsWith("`<a1>`" + H + MA + "`<a0>`" + H + MA + "`<b>` cannot be a child")).length).toBe(1);
  }, 60000);

  // p/x9989 and p/x9989i (a3 inlined into a2): main reports only the `<b>x` at 5:140 on the first and
  // only the `<b>y` / `<div>` chains at `<a1>` on the second — the arrival order of a3's entry picks
  const X9989 = (a2) => [`<a0 d:int=3>\n</> renders <g><mi><b>y</b></mi><mi><b>y</b></mi></g>`,
    `<a1 d:int=3>\n</> renders <g><foreignObject><b>x</b></foreignObject><mi><a1 ${G}/></mi><desc><a0 ${G}/></desc><math><svg><a2 ${G}/></svg></math></g>`,
    a2, `<a3 d:int=3>\n</> renders <g><mi><b>y</b></mi><mtext><div>t</div></mtext><math><a0 ${G}/></math></g>`, `<main id="o"></main>`];
  test("one program, one answer, whatever order its entries arrive in (review p/x9989, p/x9989i)", async () => {
    const e1 = await errs(P(...X9989(`<a2 d:int=3>\n</> renders <g><math><a3 ${G}/></math><svg><a1 ${G}/></svg><mi><a3 ${G}/></mi></g>`)));
    const e2 = await errs(P(...X9989(`<a2 d:int=3>\n</> renders <g><math><g><mi><b>y</b></mi><mtext><div>t</div></mtext></g></math><svg><a1 ${G}/></svg><mi><a3 ${G}/></mi></g>`)));
    const bx = "`<a2>`" + H + MA + "`<a1>`" + H + MA + "`<b>` cannot be a child of MathML content (inside `<foreignobject>`)";
    for (const e of [e1, e2]) {
      expect(e.every((x) => x[0] == BRK)).toBe(true);
      expect(e.filter((x) => x[1].startsWith(bx)).length).toBe(1);
      expect(e.some((x) => x[1].startsWith("`<a1>`" + H + SV + "`<a2>`" + H + SV) && x[1].includes("`<b>` cannot be a child of SVG content (inside `<mi>`)"))).toBe(true);
      expect(e.some((x) => x[1].startsWith("`<a1>`" + H + SV + "`<a2>`" + H + SV) && x[1].includes("`<div>` cannot be a child of SVG content (inside `<mtext>`)"))).toBe(true);
    }
    expect(e1.length).toBe(5);
    expect(e2.length).toBe(7);
  }, 60000);

  // p/alt2m: a0 in SVG holds a fault exactly when a1 in MathML does not, and the reverse (main47
  // accepted it; r2 stopped with an internal error, "period 2")
  const ALT = (lf) => [`<a0 d:int=3>\n</> renders <g><foreignObject>${lf ? `<lg ${G}/>` : "<b>x</b>"}</foreignObject><math><a1 ${G}/></math></g>`,
    `<a1 d:int=3>\n</> renders <g><mi>${lf ? `<lf ${G}/>` : "<b>y</b>"}</mi><svg><a0 ${G}/></svg></g>`,
    ...(lf ? [`<lf d:int=3>\n</> renders <g><b>y</b></g>`, `<lg d:int=3>\n</> renders <g><b>x</b></g>`] : [])];
  test("a cycle whose two consistent answers alternate with the depth: both faults, no internal error (review p/alt2m)", async () => {
    const e = await errs(P(...ALT(false), `<main id="o"><svg><a0/></svg></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK, BRK]);
    expect(e.some((x) => x[0] == "E-BOOTSTRAP-UNSUPPORTED")).toBe(false);
    expect(e.filter((x) => x[1].startsWith("`<a1>`" + H + MA + "`<a0>`" + H + MA + "`<b>` cannot be a child")).length).toBe(1);
    expect(e.filter((x) => x[1].startsWith("`<a0>`" + H + SV + "`<a1>`" + H + SV + "`<b>` cannot be a child")).length).toBe(2);
  }, 60000);

  // p/nr3: alt2 with both `<b>`s in leaf declarations — main and main48 compile it (their cut's parity
  // drops both), main47 refuses it; r2 stopped with an internal error
  test("the same with both faults in leaf declarations: both reported (review p/nr3; main compiles it)", async () => {
    const e = await errs(P(...ALT(true), `<main id="o"></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK]);
    expect(e[0][1]).toStartWith("`<a1>`" + H + MA + "`<a0>`" + H + MA + "`<lg>`" + H + MA + "`<b>` cannot be a child");
    expect(e[1][1]).toStartWith("`<a0>`" + H + SV + "`<a1>`" + H + SV + "`<lf>`" + H + SV + "`<b>` cannot be a child");
  }, 60000);

  // p/nr1: one leaf; main, main47 and main48 all report only the first — the leaf's one-depth delay
  // settles the unfold on that answer; r2 stopped with an internal error
  test("one fault in a leaf declaration: both faults, whatever the leaf's delay (review p/nr1)", async () => {
    const e = await errs(P(`<a0 d:int=3>\n</> renders <g><foreignObject><b>x</b></foreignObject><math><a1 ${G}/></math></g>`,
      `<a1 d:int=3>\n</> renders <g><mi><lf ${G}/></mi><svg><a0 ${G}/></svg></g>`,
      `<lf d:int=3>\n</> renders <g><b>y</b></g>`, `<main id="o"></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK]);
    expect(e[0][1]).toStartWith("`<a1>`" + H + MA + "`<a0>`" + H + MA + "`<b>` cannot be a child");
    expect(e[1][1]).toStartWith("`<a0>`" + H + SV + "`<a1>`" + H + SV + "`<lf>`" + H + SV + "`<b>` cannot be a child");
  }, 60000);

  // no cycle: `<t>` in SVG puts `<x>` in SVG (its `<math>` is SVG's own element there), where `<x>`'s
  // `<b>y` breaks out; alone, `<t>` puts `<x>` in MathML, where its `<b>z` does — another fault at the
  // same use, which the dedupe (by node and code) takes for the same. main reports the `<b>z` at `<t>`'s
  // own site and the `<b>y` nowhere (the page breaks at `<svg><t/></svg>`).
  test("a fault the dedupe drops for another fault's sake, reported nowhere else: reported at the use", async () => {
    const e = await errs(P(`<x t:string="c">\n</> renders <g><mi><b>y</b></mi><foreignObject><b>z</b></foreignObject></g>`,
      `<t t:string="c">\n</> renders <g><math><x/></math></g>`, `<main id="o"><svg><t/></svg></main>`));
    expect(e.map((x) => x[0])).toEqual([BRK, BRK]);
    expect(e.filter((x) => x[1].startsWith("`<t>`" + H + SV + "`<x>`" + H + SV + "`<b>` cannot be a child of SVG content (inside `<mi>`)")).length).toBe(1);
    expect(e.filter((x) => x[1].startsWith("`<x>`" + H + MA + "`<b>` cannot be a child of MathML content (inside `<foreignobject>`)")).length).toBe(1);
  }, 60000);
});

// #2175 r3 review HIGH-1 / HIGH-2 (r4) — a rescued report's site was the first in WALK order
// (declaration order, `<main>` child order), and a marked cycle climbed both values from nothing
// (ringm ~N^2, densem ~N^3, slower than main). r4: the tie is broken by what order does not move
// (mkRscBefore); `t` is seeded against anything, `d` climbed from it, and a rescue the reported walk
// covers is not carried (mkAlternate, mkSubtract `pr`).
describe("one answer whatever the order; marked cycles linear (#2175 r3 review)", () => {
  const G = "d=(d - 1) if=(d > 0)";
  // the review's g6p h200008: a0 and a2 both hold `<svg><math><a2/></math></svg>` (one entry); the two
  // rescued origins went to whichever declaration came first. v1 = the declarations reversed.
  const DECLS = [
    `<a0 d:int=3>\n</> renders <g><math><svg><a1 ${G}/></svg></math><svg><math><a2 ${G}/></math></svg><annotation-xml encoding="text/html"><a2 ${G}/></annotation-xml><mtext><div>t</div></mtext></g>`,
    `<a1 d:int=3>\n</> renders <g><g if=(d > 1)><a0 ${G}/><b>q</b></g><mi><a2 ${G}/></mi></g>`,
    `<a2 d:int=3>\n</> renders <g><svg><math><a2 ${G}/></math></svg><b>z</b><math><svg><a1 ${G}/></svg></math><mtext><div>t</div></mtext></g>`,
    `<a3 d:int=3>\n</> renders <g><mi><b>y</b></mi><annotation-xml encoding="text/html"><a2 ${G}/></annotation-xml><mtext><div>t</div></mtext></g>`,
  ];
  const MAINU = `<main id="o"><svg><g><a3/></g></svg></main>`;
  const byKey = (a, b) => (a.join("\u0001") < b.join("\u0001") ? -1 : 1);
  // each error as (the declaration whose renders hold it — "main" for the program's markup —, column, code, words), sorted
  async function bySite(src) {
    const res = await compileSource(write(src));
    const ls = src.split("\n");
    return res.diagnostics.filter((d) => d.severity === "error").map((d) => {
      const m = /^<(a\d+) d:int=3>$/.exec(ls[d.line - 2] ?? "");
      if (!m) return ["main", 0, d.code, d.message];
      return [m[1], d.col, d.code, d.message];
    }).sort(byKey);
  }

  test("a rescued origin is reported at the same use whatever the declaration order (review g6p h200008 v0 / v1)", async () => {
    const v0 = await bySite(P(...DECLS, MAINU));
    const v1 = await bySite(P(...[...DECLS].reverse(), MAINU));
    expect(v0.length).toBe(13);
    expect(v1).toEqual(v0);
    // the tie (one level, one use's words) goes to the declaration that sorts first: a0, not a2
    const sh = (x) => x[3].startsWith("`<a1>` is used inside MathML content, where its renders do not hold: `<a0>`");
    expect(v0.filter(sh).map((x) => x[0])).toEqual(["a0"]);
  }, 60000);

  // the review's g6p h200299: `<main>`'s two children swapped — `<a1/>` lost both its reports to `<a0/>`
  test("the same through `<main>` child order (review g6p h200299): the reports do not move", async () => {
    const d = [`<a0 d:int=3>\n</> renders <g><mi><a2 ${G}/></mi><b>z</b><svg><a2 ${G}/></svg></g>`,
      `<a1 d:int=3>\n</> renders <g><svg><a2 ${G}/></svg><desc><a1 ${G}/></desc></g>`,
      `<a2 d:int=3>\n</> renders <g><annotation-xml encoding="text/html"><a0 ${G}/></annotation-xml><g if=(d > 1)><a2 ${G}/><b>q</b></g><desc><b>w</b></desc><mi><b>y</b></mi></g>`];
    const main = (x, y) => `<main id="o"><math><${x}/></math><math><${y}/></math></main>`;
    // a report at `<main>` keyed by the use that carries it (its first words), not its column
    const site = (xs) => xs.map((x) => (x[0] == "main" ? ["main", x[3].split(" is used ")[0], x[2], x[3]] : x)).sort(byKey);
    const a = site(await bySite(P(...d, main("a1", "a0"))));
    const b = site(await bySite(P(...d, main("a0", "a1"))));
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  }, 60000);

  // #2175 r4 review HIGH-1' (r5): r4's key sees element TAGS only, so two uses of one component that
  // differ only by a prop, a text sibling or an ancestor's attribute tied on all of it but the offset —
  // sibling order — and the rescued report went to whichever twin came first. r5: a tie is reported at
  // every tied use. Each error of a0 is named by the ELEMENT that carries it (the nearest `<g…>` above
  // it, the text just before it, its own open tag), not by its column or its first words.
  const twin = (x, y) => `<a0 d:int=3>\n</> renders <g>${x}${y}<svg><math><a2 ${G}/></math></svg><annotation-xml encoding="text/html"><a2 ${G}/></annotation-xml><mtext><div>t</div></mtext></g>`;
  async function byElement(src) {
    const res = await compileSource(write(src));
    const ls = src.split("\n");
    return res.diagnostics.filter((d) => d.severity === "error").map((d) => {
      const line = ls[d.line - 1] ?? "";
      if (!/^<a0 d:int=3>$/.test(ls[d.line - 2] ?? "")) return [String(d.line), d.col, d.code, d.message];
      const pre = line.slice(0, d.col - 1);
      const gs = [];
      for (const t of pre.match(/<g(?:\s[^>]*)?>|<\/g>/g) ?? []) { if (t == "</g>") gs.pop(); else gs.push(t); }
      const own = line.slice(d.col - 1, line.indexOf("/>", d.col - 1) + 2);
      return [gs[gs.length - 1] + "|" + pre.slice(pre.lastIndexOf(">") + 1) + "|" + own, 0, d.code, d.message];
    }).sort(byKey);
  }
  const CHAIN = "`<a1>` is used inside MathML content, where its renders do not hold: `<a0>` is used inside MathML content, where its renders do not hold: `<a2>`";
  for (const [name, x, y, sites] of [
    ["prop twins (review p/tw4 / tw5): `d - 1` vs `d - 2`", `<math><svg><a1 ${G}/></svg></math>`, `<math><svg><a1 d=(d - 2) if=(d > 0)/></svg></math>`,
      [`<g>||<a1 d=(d - 2) if=(d > 0)/>`, `<g>||<a1 ${G}/>`]],
    ["a text sibling (review p/tw2 / tw3)", `<math><svg><a1 ${G}/></svg></math>`, `<math><svg>hi<a1 ${G}/></svg></math>`,
      [`<g>|hi|<a1 ${G}/>`, `<g>||<a1 ${G}/>`]],
    ["an ancestor's attribute and other children (review p/tw6 / tw7)", `<g class="p"><math><svg><a1 ${G}/></svg></math></g>`, `<g><math><svg><a1 ${G}/></svg></math><b>x</b></g>`,
      [`<g class="p">||<a1 ${G}/>`, `<g>||<a1 ${G}/>`]],
  ]) {
    test(`a rescued origin tied on every order-free key is reported at every tied use: ${name}`, async () => {
      const v0 = await byElement(P(twin(x, y), ...DECLS.slice(1), MAINU));
      const v1 = await byElement(P(twin(y, x), ...DECLS.slice(1), MAINU));
      expect(v1).toEqual(v0);
      // the rescued a1 → a0 → a2 → `<b>` chain is at BOTH twins, not at whichever is first
      expect(v0.filter((e) => e[3].startsWith(CHAIN)).map((e) => e[0]).sort()).toEqual([...sites].sort());
    }, 60000);
  }

  // ANCHORED timing guard (as lower-dense-reach-s484.test.js): ringm(200) — a ring whose every use is
  // both in MathML and (through `annotation-xml`) in SVG, so its dedupe reads the cycle (a MARKED cycle,
  // mkAlternate) — against ringf(200), the same ring unmarked (it never reaches mkAlternate), least of
  // 9 interleaved rounds each. In-process ms (least of 9), lane runs: head ringm 348–355 / ringf
  // 241–261 (0.55 of the limit); r3's from-nothing alternation (no seed, `d` from nothing) 1132 / 240,
  // the seed alone off 1193 / 249, the rescue prune off 1013 / 227 — each at least 1.6× over it.
  test("ringm200 (a marked ring) under 2.5 × ringf200 (the same ring unmarked) + 20 ms (r3's from-nothing alternation: 1.8× over)", async () => {
    const ringm = (n) => {
      const ls = [];
      for (let i = 0; i < n; i++) ls.push(`<r${i} d:int=3>\n</> renders <g><b>x${i}</b><math><r${(i + 1) % n} ${G}/></math><annotation-xml><svg><r${(i + 1) % n} ${G}/></svg></annotation-xml></g>`);
      return P(...ls, `<main id="o"><svg><r0/></svg></main>`);
    };
    const ringf = (n) => {
      const ls = [];
      for (let i = 0; i < n; i++) ls.push(`<r${i} d:int=3>\n</> renders <g><r${(i + 1) % n} ${G}/><b>x${i}</b></g>`);
      return P(...ls, `<main id="o"><svg><r0/></svg></main>`);
    };
    const srcs = [ringm(200), ringf(200)];
    const ms = [Infinity, Infinity];
    for (let round = 0; round < 9; round++) {
      for (let i = 0; i < 2; i++) {
        const r = await frontEnd(srcs[i]);
        expect(r.got.length).toBe(i == 0 ? 401 : 200);
        ms[i] = Math.min(ms[i], r.ms);
      }
    }
    expect(ms[0]).toBeLessThan(2.5 * ms[1] + 20);
  }, 240000);
});
