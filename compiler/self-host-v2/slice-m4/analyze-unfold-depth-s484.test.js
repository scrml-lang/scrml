// analyze-unfold-depth-s484.test.js — lane s484-analyze-unfold (g-boot-analyze-unfold-depth-cut-s483).
//
// SPEC §24.5 item 1: "The same holds for a declaration's renders where the declaration is **used**
// in such a position. That fault is reported at the use, because the renders are inserted, and
// parsed, in the use's context." (item 4, E-HTML-OPTGROUP-NESTED, judges a template placed inside a
// `<select>` the same way.) A use's renders are inserted in the use's context however the use is
// reached, so the analyzer judges them there through ANY number of nested uses. Before, analyze.scrml mkUse / mkStar unfolded renders only while the walk's depth
// was below 16: a declaration reached in a foreign / `<select>` context only through 16 or more
// nested uses of other declarations was never judged there, and the page threw at load (blank).
// Now the walk has no depth: its memo is keyed (template, ns, place), a render cycle reads its own
// entry as it stands and the pass is run again until every such read is the entry it ended with
// (mkWipOf / mkSettled, a least fixed point). Every refusal below compiled on main f9ece3ebe; every
// control compiles on both. Probes: ~/.cache/scrml/review/s484-analyze-unfold/p/ and the gap's
// ~/.cache/scrml/review/s483-analyze-slot-ctx-r1/pd/.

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
