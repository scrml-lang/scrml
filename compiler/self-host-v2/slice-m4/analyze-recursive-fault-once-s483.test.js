// analyze-recursive-fault-once-s483.test.js — lane s483-fault-once (g-boot-analyze-recursive-fault-repeats-s483).
//
// RULING (prov=pa-ruled S483-fault-once-per-use): SPEC §24.5 item 1 "That fault is reported at the use" —
// each distinct fault is reported ONCE per use, with the shallowest "is used inside" chain. Before, a
// fault in a recursively used declaration placed in `<svg>` / `<math>` / a `<select>` was relabeled at
// every self-use and again at the use, once per level of the unfold down to the depth cap (16): 16
// nested copies with one self-use, 2^16 - 1 = 65535 with two (f2: 9 s), and f7 (three uses of f2's
// declaration) never finished.
//
// analyze.scrml mkAtUse (at MkMemo): the #2162 memo (keyed by template, namespace, place and depth) already
// computes each use's walk once; what grew was each entry's SIZE, a copy of every inner fault per self-use
// per level. mkFaultsOnce keeps one report per fault (MkFault.org) at each use, the shallowest (MkFault.lv),
// so each entry holds one report per fault. There is no cut on recursion: an earlier revision of this lane
// cut a use reached while its template was being walked, with entries valid only under the cuts they
// relied on; it dropped only copies mkFaultsOnce drops anyway, and made the walk exponential on accepted
// dense mutual recursion (ke11 0.3 s on main -> 80 s; ke12 and rc16-3 never finished). The speed pins
// at the end hold that.
//
// Only programs that are already refused change: no program changes from refused to accepted or
// back, and the codes are the same; only the count of repeated reports of one fault, and the depth of
// their chains, drop. The base texts quoted are main c38820a5f's (the first / shallowest copy).
// Probes ~/.cache/scrml/review/s483-fault-once/w/.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-fault-once-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function compile(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  const t0 = performance.now();
  const res = await compileSource(file);
  return { res, ms: performance.now() - t0 };
}
async function diags(src) {
  const { res } = await compile(src);
  return res.diagnostics.map((d) => [d.severity, d.code, d.line, d.col, d.message]);
}

const P = (body) => `<program>\n${body}\n<p id="z">end</p>\n</program>\n`;
const SVG = "SVG content", MATH = "MathML content", SEL = "a `<select>`";
const BREAK = "E-HTML-FOREIGN-BREAKOUT";
const breakout = (tag, where, parent) => "`<" + tag + ">` cannot be a child of " + where + (parent ? " (inside `<" + parent + ">`)" : "") + ": the HTML parser ends the foreign content at a `<" + tag + ">` start tag and builds it — and the markup after it — outside the `<svg>` / `<math>` (HTML §13.2.6.5, \"breakout\" start tags), so it never renders there (SPEC §24.5). Put HTML inside `<foreignObject>` (SVG) or `<mtext>` (MathML), or use an SVG / MathML element (`<text>`, `<tspan>`, `<g>`, `<mrow>`)";
const used = (tag, where) => "`<" + tag + ">` is used inside " + where + ", where its renders do not hold: ";
const NESTED = "an `<optgroup>` directly inside an `<optgroup>`, placed inside a `<select>` (by an `if=` arm, an `<each>` / `for … lift` row, a component's renders or a `<slot/>`): option groups do not nest in a `<select>` — the inner group's options are not in the `<select>`'s option list, so they cannot be chosen (SPEC §24.5) — write the inner `<optgroup>` after the outer one";
const err = (code, line, col, msg) => ["error", code, line, col, msg];

const tree = (k) => `<tree d:int=2>\n</> renders <g>\${d}<div>x</div>${`<tree d=(d - 1) if=(d > 0)/>`.repeat(k)}</g>`;
const opts = (k) => `<opts d:int=2>\n</> renders <optgroup label="g"><option>\${d}</option>${`<opts d=(d - 1) if=(d > 0)/>`.repeat(k)}</optgroup>`;
const TREE_SVG = used("tree", SVG) + breakout("div", SVG, "g");
const OPTS_SEL = used("opts", SEL).repeat(2) + NESTED;

describe("a fault in a recursively used declaration is reported once per use", () => {
  test("f1: one self-use inside <svg> — base reported it 16 times, each one level deeper", async () => {
    expect(await diags(P(`${tree(1)}\n<main id="o"><svg><tree/></svg></main>`))).toEqual([err(BREAK, 4, 19, TREE_SVG)]);
  }, 60000);

  test("f2: two self-uses inside <svg> — base reported it 65535 times (16 distinct texts) in 9 s", async () => {
    const { res, ms } = await compile(P(`${tree(2)}\n<main id="o"><svg><tree/></svg></main>`));
    expect(res.diagnostics.map((d) => [d.severity, d.code, d.line, d.col, d.message])).toEqual([err(BREAK, 4, 19, TREE_SVG)]);
    expect(ms).toBeLessThan(2000);
  }, 60000);

  test("f7: f2's declaration used in <svg>, a nested <g> and <math> — once at each use, in under 2 s (base never finished)", async () => {
    const { res, ms } = await compile(P(`${tree(2)}\n<main id="o"><svg><tree/><g><tree d=1/></g></svg><math><tree/></math></main>`));
    expect(res.diagnostics.map((d) => [d.severity, d.code, d.line, d.col, d.message])).toEqual([
      err(BREAK, 4, 19, TREE_SVG),
      err(BREAK, 4, 29, TREE_SVG),
      err(BREAK, 4, 56, used("tree", MATH) + breakout("div", MATH, "g")),
    ]);
    expect(ms).toBeLessThan(2000);
  }, 60000);

  test("f6: a recursive <optgroup> with two self-uses in a <select> — base reported it twice, word for word", async () => {
    expect(await diags(P(`${opts(2)}\n<main id="o"><select><opts/></select></main>`))).toEqual([err("E-HTML-OPTGROUP-NESTED", 4, 22, OPTS_SEL)]);
  }, 60000);

  test("rsel4: four self-uses — base reported it four times, word for word", async () => {
    expect(await diags(P(`${opts(4)}\n<main id="o"><select><opts/></select></main>`))).toEqual([err("E-HTML-OPTGROUP-NESTED", 4, 22, OPTS_SEL)]);
  }, 60000);

  test("s1: the recursion re-enters <svg> through <foreignObject>; used in <svg> (no fault) and in <math> — one report (base: 16)", async () => {
    const d = await diags(P(`<tree d:int=2>
</> renders <g>\${d}<foreignObject><div>\${d}<svg><tree d=(d - 1) if=(d > 0)/></svg></div></foreignObject><tree d=(d - 1) if=(d > 0)/></g>
<main id="o"><svg><tree/></svg><math><mrow><tree/></mrow></math></main>`));
    expect(d).toEqual([err(BREAK, 4, 44, used("tree", MATH) + breakout("div", MATH, "foreignobject"))]);
  }, 60000);

  test("r1: the fault after the self-use — the shallowest copy is kept (base listed the deepest first, 16 per use)", async () => {
    const d = await diags(P(`<ra d:int=3>
</> renders <g><text>a</text><ra d=(d - 1) if=(d > 0)/></g>
<rb d:int=3>
</> renders <g><text>a</text><rb d=(d - 1) if=(d > 0)/><p if=(d == 0)>leaf</p></g>
<main id="o"><svg><ra/><rb/></svg><svg><rb/><ra/></svg></main>`));
    const RB = used("rb", SVG) + breakout("p", SVG, "");
    expect(d).toEqual([err(BREAK, 6, 24, RB), err(BREAK, 6, 40, RB)]);
  }, 60000);

  test("r2: mutual recursion ma <-> mb, entered from mc, ma and (in <math>) mb — once per use, the shortest chain", async () => {
    const d = await diags(P(`<ma d:int=3>
</> renders <g><mb d=(d - 1) if=(d > 0)/></g>
<mb d:int=3>
</> renders <g><ma d=(d - 1) if=(d > 0)/><p if=(d == 1)>x</p></g>
<mc d:int=3>
</> renders <g><ma d=(d - 1) if=(d > 0)/></g>
<main id="o"><svg><mc/><ma/></svg><math><mb/></math><select><ma/></select></main>`));
    expect(d).toEqual([
      err(BREAK, 8, 19, used("mc", SVG) + used("ma", SVG) + used("mb", SVG) + breakout("p", SVG, "")),
      err(BREAK, 8, 24, used("ma", SVG) + used("mb", SVG) + breakout("p", SVG, "")),
      err(BREAK, 8, 41, used("mb", MATH) + breakout("p", MATH, "")),
    ]);
  }, 60000);
});

describe("mutual recursion entered from two declarations keeps each use's report (both orders)", () => {
  // <wrap>'s <mb> (depth 1) has the same memo key as the <mb> walked inside <ma>'s walk, so one of the
  // two reuses the other's entry: wrap must still report ma's <p> through mb (a cut on recursion, with
  // its entry reused outside the cut, dropped it).
  const decls = `<ma d:int=3>
</> renders <g><p>x</p><mb d=(d - 1) if=(d > 0)/></g>
<mb d:int=3>
</> renders <g><ma d=(d - 1) if=(d > 0)/></g>
<wrap t:string="c">
</> renders <g><mb/></g>`;
  const MA = used("ma", SVG) + breakout("p", SVG, "g");
  const WRAP = used("wrap", SVG) + used("mb", SVG) + MA;

  test("mr1: <ma/> then <wrap/>", async () => {
    expect(await diags(P(`${decls}\n<main id="o"><svg><ma/><wrap/></svg></main>`))).toEqual([err(BREAK, 8, 19, MA), err(BREAK, 8, 24, WRAP)]);
  }, 60000);

  test("mr2: <wrap/> then <ma/>", async () => {
    expect(await diags(P(`${decls}\n<main id="o"><svg><wrap/><ma/></svg></main>`))).toEqual([err(BREAK, 8, 19, WRAP), err(BREAK, 8, 26, MA)]);
  }, 60000);
});

describe("one fault per use, not one report per program", () => {
  const LEAF = used("leaf", SVG) + breakout("div", SVG, "g");

  test("control: a fault in a non-recursive declaration used twice is reported at each use (as on base)", async () => {
    expect(await diags(P(`<leaf t:string="c">
</> renders <g><div>bad</div></g>
<main id="o"><svg><leaf/><g><leaf/></g></svg></main>`))).toEqual([err(BREAK, 4, 19, LEAF), err(BREAK, 4, 29, LEAF)]);
  }, 60000);

  test("control: two faults with one text are two faults — both reported (as on base)", async () => {
    expect(await diags(P(`<leaf t:string="c">
</> renders <g><div>a</div><div>a</div></g>
<main id="o"><svg><leaf/></svg></main>`))).toEqual([err(BREAK, 4, 19, LEAF), err(BREAK, 4, 19, LEAF)]);
  }, 60000);

  test("a declaration used twice inside the used one: its fault once at the use (base: twice, word for word)", async () => {
    expect(await diags(P(`<bad t:string="c">
</> renders <g><p>bad</p></g>
<two t:string="c">
</> renders <g><bad/><bad/></g>
<main id="o"><svg><two/></svg></main>`))).toEqual([err(BREAK, 6, 19, used("two", SVG) + used("bad", SVG) + breakout("p", SVG, "g"))]);
  }, 60000);

  test("n9: one fault reached on two paths — once at each use, the shorter chain (base: once per path)", async () => {
    const BAD = used("bad", SVG) + breakout("p", SVG, "g");
    expect(await diags(P(`<bad t:string="c">
</> renders <g><p>bad</p></g>
<o1 t:string="c">
</> renders <g><bad/></g>
<o2 t:string="c">
</> renders <g><o1/><bad/></g>
<o3 t:string="c">
</> renders <g><o2/></g>
<main id="o"><svg><o3/><o2/><o1/><bad/></svg><math><o1/></math><div><o3/></div></main>`))).toEqual([
      err(BREAK, 10, 19, used("o3", SVG) + used("o2", SVG) + BAD),
      err(BREAK, 10, 24, used("o2", SVG) + BAD),
      err(BREAK, 10, 29, used("o1", SVG) + BAD),
      err(BREAK, 10, 34, BAD),
      err(BREAK, 10, 52, used("o1", MATH) + used("bad", MATH) + breakout("p", MATH, "g")),
    ]);
  }, 60000);

  test("control: a W-HTML-001 inside a recursion in <svg> is reported as on base (once, at its site; accepted)", async () => {
    const { res } = await compile(P(`<tree d:int=2>
</> renders <g>\${d}<foreignObject><p>a<div if=(d > 1)>b</div></p></foreignObject><tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/></g>
<main id="o"><svg><tree/></svg></main>`));
    expect(res.ok).toBe(true);
    expect(res.diagnostics.map((d) => [d.severity, d.code, d.line, d.col, d.message])).toEqual([["warning", "W-HTML-001", 3, 39,
      "content-model violation (§24.2; W-HTML-001 under the default `html-content-model = warn`, §28.1): this is a branch's content — a `<match>` arm, an `if=` branch or an `<each>` row — which renders where the branch stands, inside an element whose content model does not allow it. Written there directly, `<div>` inside an open `<p>` CLOSES the `<p>` first (HTML §13.2.6.4.7 \"close a p element\"): it becomes the `<p>`'s next sibling. Use a `<div>` for the outer element, or a phrasing element (`<span>`) for the inner one. Inserted by the branch, the page holds the nesting as written, which no HTML parser would build — restructure it so the parent can hold it"]]);
  }, 60000);
});

describe("accepted dense mutual recursion stays fast (no fault; the output is main's)", () => {
  // Accepted programs: the walk finds no fault, and the diagnostics are main's word for word. Each took
  // 0.3–0.6 s on main and on this lane's final walk; the cut revision was killed at 120 s on both.
  const UNUSED = (line) => ["warning", "W-UNUSED-BINDING", line, 35,
    "`it` is bound by this `<each>`'s `as it`, but nothing in the row reads it (§7.3.5). Read it, remove `as it` (the row's value is still `@.`), or name it `_it` if it is deliberately unread"];

  test("ke12: 12 declarations, each using all 12 in an <each> row, in <svg> — under 2 s", async () => {
    const ks = Array.from({ length: 12 }, (_, i) => `<k${i + 1}/>`).join("");
    const decls = Array.from({ length: 12 }, (_, i) => `<k${i + 1} t:string="c">\n</> renders <g><each in=@items as it>${ks}</each></g>`).join("\n");
    const { res, ms } = await compile(P(`<items:int[replace, write]=([1, 2])/>\n${decls}\n<main id="o"><svg><k1/></svg></main>`));
    expect(res.ok).toBe(true);
    expect(res.diagnostics.map((d) => [d.severity, d.code, d.line, d.col, d.message])).toEqual(Array.from({ length: 12 }, (_, i) => UNUSED(4 + 2 * i)));
    expect(ms).toBeLessThan(2000);
  }, 60000);

  test("rc16-3: a ring of 16 declarations, each using the next 3 (`d=(d - 1) if=(d > 0)`), in <svg> — under 2 s", async () => {
    const decls = Array.from({ length: 16 }, (_, i) => `<k${i + 1} d:int=3>\n</> renders <g>${[1, 2, 3].map((j) => `<k${((i + j) % 16) + 1} d=(d - 1) if=(d > 0)/>`).join("")}</g>`).join("\n");
    const { res, ms } = await compile(P(`${decls}\n<main id="o"><svg><k1/></svg></main>`));
    expect(res.ok).toBe(true);
    expect(res.diagnostics).toEqual([]);
    expect(ms).toBeLessThan(2000);
  }, 60000);
});
