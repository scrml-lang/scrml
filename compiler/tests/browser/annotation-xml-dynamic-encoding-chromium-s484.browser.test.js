/**
 * The children of a MathML `annotation-xml` whose `encoding` is BOUND are built in the context the value
 * names, at load and after every change (SPEC §24.5; HTML §13.2.6.5 — an `annotation-xml` whose `encoding`
 * is an ASCII case-insensitive match for `text/html` or `application/xhtml+xml` is an HTML integration
 * point), in a REAL browser (Playwright Chromium). change-id: s484-annotation-xml
 * (g-boot-printer-annotation-xml-dynamic-encoding-ns-s483; ruling S484-annotation-xml-both-contexts:
 * "build both contexts and choose by the value at run time").
 *
 * The oracle: every element under `#o` against what the HTML parser builds from `#o`'s own serialized
 * markup (a `<template>` re-parse — the bound `encoding` is in that markup) — "as if the rendered tree
 * were written inline". On main f9ece3ebe the printer read only a STATIC `encoding`, so the children were
 * built as MathML whatever the value: the review probe r12 had 2 elements in the wrong namespace at load.
 * compiler/self-host-v2/slice-m4/annotation-xml-dynamic-encoding-s484.test.js pins the emission.
 *
 * Skipped (with a note) when Chromium cannot be launched on this machine.
 */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../../..");

let chromium = null;
try {
  ({ chromium } = await import("playwright"));
} catch {
  chromium = null;
}

let browser = null;
let launchError = null;
let dir = null;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "s484-annotation-xml-chromium-"));
  if (!chromium) { launchError = "playwright not installed"; return; }
  try {
    browser = await chromium.launch();
  } catch (e) {
    launchError = String(e?.message ?? e).split("\n")[0];
  }
});

afterAll(async () => {
  if (browser) await browser.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

let n = 0;
// compile with the bootstrap CLI (the shipping path) into a fresh dir
function build(src) {
  const case_ = join(dir, `c${n++}`);
  const file = case_ + ".scrml";
  writeFileSync(file, src);
  const p = Bun.spawnSync(["bun", join(ROOT, "scripts/scrml-boot.ts"), "compile", file, "--output-dir", case_], { cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  if (p.exitCode !== 0) throw new Error("did not compile: " + p.stderr.toString() + p.stdout.toString());
  return case_;
}

// serve `out`, load it; after load and after each step (a CSS selector whose first match gets a click
// event): the `ns:localName` of every element under #o whose namespace differs from the HTML parser's
// re-parse of #o's markup, the namespaces of the elements matching `sel`, their texts, and whether each
// is the SAME node as at the previous look (a property set on it at every look)
async function run(out, sel, steps) {
  const srv = Bun.serve({ port: 0, fetch(req) {
    const p = new URL(req.url).pathname;
    return new Response(Bun.file(join(out, p === "/" ? "index.html" : p)), { headers: { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" } });
  } });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(`http://localhost:${srv.port}/`);
    await page.waitForFunction(() => document.getElementById("z") !== null, null, { timeout: 5000 }).catch(() => {});
    const look = () => page.evaluate((sel) => {
      const o = document.getElementById("o");
      if (!o) return null;
      const sig = (root) => [...root.querySelectorAll("*")].map((e) => (e.namespaceURI ?? "").split("/").pop() + ":" + e.localName);
      const t = document.createElement("template");
      t.innerHTML = o.outerHTML;
      const live = sig(o);
      const re = sig(t.content.firstElementChild);
      const bad = [];
      for (let i = 0; i < Math.max(live.length, re.length); i++) if (live[i] !== re[i]) bad.push(`${live[i]}≠${re[i]}`);
      const els = [...o.querySelectorAll(sel)];
      const ns = els.map((e) => (e.namespaceURI ?? "").split("/").pop());
      const txt = els.map((e) => e.textContent);
      const same = els.map((e) => e.__seen === true);
      for (const e of els) e.__seen = true;
      return { bad, ns, txt, same };
    }, sel);
    const seen = [await look()];
    for (const step of steps) {
      await page.evaluate((s) => {
        document.querySelector(s).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      }, step);
      await page.waitForTimeout(150);
      seen.push(await look());
    }
    return { errors, seen };
  } finally {
    await page.close();
    srv.stop();
  }
}

function skip() {
  if (!browser) { console.log(`[skip] Chromium unavailable: ${launchError}`); return true; }
  return false;
}

const P = (body) => `<program>\n${body}\n<p id="z">end</p>\n</program>\n`;
// buttons that set the encoding: `.h` an HTML one (mixed case), `.x` another, `.k` application/xhtml+xml
const BTN = `<button class="h" onclick=(@enc = "Text/HTML")>h</button><button class="x" onclick=(@enc = "x")>x</button>` +
  `<button class="k" onclick=(@enc = "APPLICATION/xhtml+xml")>k</button>`;

describe("a bound `annotation-xml` encoding builds the children in the context its value names (Chromium)", () => {
  test("review probe r12: slot content `<a>` / `<circle>` in a component — HTML at load, MathML after a change, HTML again", async () => {
    if (skip()) return;
    const out = build(P(`let <enc:string="text/html"/>\n<m t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><slot/></annotation-xml></math>\n` +
      `<main id="o">${BTN}<m><a>t</a><circle r="1"/></m></main>`));
    const r = await run(out, "a, circle", [".x", ".h", ".h", ".k"]);
    expect(r.errors).toEqual([]);
    expect(r.seen.map((s) => s.bad)).toEqual([[], [], [], [], []]);
    expect(r.seen.map((s) => s.ns)).toEqual([
      ["xhtml", "xhtml"], ["MathML", "MathML"], ["xhtml", "xhtml"], ["xhtml", "xhtml"], ["xhtml", "xhtml"],
    ]);
    // rebuilt on a change of context; kept when the value changes and the context does not
    // ("Text/HTML" → "Text/HTML" writes nothing; → "APPLICATION/xhtml+xml" is HTML again)
    expect(r.seen.map((s) => s.same)).toEqual([[false, false], [false, false], [false, false], [true, true], [true, true]]);
  }, 240000);

  test("the element's own children in the program body; an absent / non-HTML value at load is MathML", async () => {
    if (skip()) return;
    const out = build(P(`let <enc:string="none"/>\n<main id="o">${BTN}<math><annotation-xml encoding=(@enc)><a>t</a><circle r="1"/><svg><g/></svg></annotation-xml></math></main>`));
    const r = await run(out, "a, circle, g", [".k", ".x"]);
    expect(r.errors).toEqual([]);
    expect(r.seen.map((s) => s.bad)).toEqual([[], [], []]);
    // `<svg>` inside a MathML `annotation-xml` opens SVG; inside an HTML one it is SVG too
    expect(r.seen.map((s) => s.ns)).toEqual([["MathML", "MathML", "svg"], ["xhtml", "xhtml", "svg"], ["MathML", "MathML", "svg"]]);
  }, 240000);

  test("a component instance in the children keeps its state across a change of context", async () => {
    if (skip()) return;
    const K = `<k t:string="c">\n  let <c:int=0/>\n</> renders <a class="inc" onclick=(@k.c = c + 1)>\${c}</a>`;
    const W = `<w t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><k/></annotation-xml></math>`;
    const out = build(P(`let <enc:string="text/html"/>\n${K}\n${W}\n<main id="o">${BTN}<w/></main>`));
    const r = await run(out, "a", ["a.inc", "a.inc", ".x", "a.inc", ".h"]);
    expect(r.errors).toEqual([]);
    expect(r.seen.map((s) => s.bad)).toEqual([[], [], [], [], [], []]);
    expect(r.seen.map((s) => s.ns)).toEqual([["xhtml"], ["xhtml"], ["xhtml"], ["MathML"], ["MathML"], ["xhtml"]]);
    expect(r.seen.map((s) => s.txt)).toEqual([["0"], ["1"], ["2"], ["2"], ["3"], ["3"]]);
  }, 240000);

  // S484 r1 (#2176 review F2; §7.6 rule (b), S482: "each seed is computed at its place in the sequence"):
  // the bound form computes what its static twin does — the second card's seed runs after `setN()`, at
  // its place in the arm (before r1 every seed in the children ran before the choice: `2 | 2`).
  test("seed order: a statement between two instances runs between their seeds, as with a static encoding", async () => {
    if (skip()) return;
    const SO = `\${ let n: int = 1; }\n\${ function rn() -> int { return n; } }\n\${ function setN() -> int { n = 10; return 0; } }\n` +
      `let <enc:string="text/html"/>\n<card t:string="x">\n    <v:int=(rn() + 1)/>\n</> renders <mi class="v">\${v}</mi>\n`;
    const kids = `<card/>\${ const q: int = setN(); }<card/>`;
    const dyn = await run(build(P(`${SO}<main id="o"><math><annotation-xml encoding=(@enc)>${kids}</annotation-xml></math></main>`)), ".v", []);
    const stat = await run(build(P(`${SO}<main id="o"><math><annotation-xml encoding="text/html">${kids}</annotation-xml></math></main>`)), ".v", []);
    expect(dyn.errors).toEqual([]);
    expect(stat.errors).toEqual([]);
    expect(stat.seen[0].txt).toEqual(["2", "11"]);
    expect(dyn.seen[0].txt).toEqual(["2", "11"]);
    expect(dyn.seen[0].ns).toEqual(["xhtml", "xhtml"]);
  }, 240000);

  // S484 r1 (#2176 review F1): a nested choice's arms are printed once and referred to from both outer
  // arms — the shared arms build the right context at every level, at load and across changes.
  test("nested choices (3 deep, each re-entering <math>): every level in the value's context, across changes", async () => {
    if (skip()) return;
    let body = `<a>c</a><circle r="1"/>`;
    for (const t of ["b", "a0"]) body = `<a>${t}</a><math><annotation-xml encoding=(@enc)>${body}</annotation-xml></math>`;
    const out = build(P(`let <enc:string="text/html"/>\n<main id="o">${BTN}<math><annotation-xml encoding=(@enc)>${body}</annotation-xml></math></main>`));
    const r = await run(out, "a, circle", [".x", ".h", ".x", ".k"]);
    expect(r.errors).toEqual([]);
    expect(r.seen.map((s) => s.bad)).toEqual([[], [], [], [], []]);
    const H = ["xhtml", "xhtml", "xhtml", "xhtml"], M = ["MathML", "MathML", "MathML", "MathML"];
    expect(r.seen.map((s) => s.ns)).toEqual([H, M, H, M, H]);
    expect(r.seen.map((s) => s.txt)).toEqual(Array(5).fill(["a0", "b", "c", ""]));
  }, 240000);

  test("instances in a nested choice of a declaration's renders mount the record's own kids, state kept across changes", async () => {
    if (skip()) return;
    const KA = `<ka t:string="c">\n  let <c:int=0/>\n</> renders <a class="ka" onclick=(@ka.c = c + 1)>\${c}</a>`;
    const KB = `<kb t:string="c">\n  let <c:int=0/>\n</> renders <a class="kb" onclick=(@kb.c = c + 1)>\${c}</a>`;
    const W = `<w t:string="c">\n</> renders <math><annotation-xml encoding=(@enc)><ka/><math><annotation-xml encoding=(@enc)><kb/></annotation-xml></math></annotation-xml></math>`;
    const out = build(P(`let <enc:string="text/html"/>\n${KA}\n${KB}\n${W}\n<main id="o">${BTN}<w/></main>`));
    const r = await run(out, "a.ka, a.kb", ["a.kb", "a.kb", ".x", "a.ka", "a.kb", ".h"]);
    expect(r.errors).toEqual([]);
    expect(r.seen.map((s) => s.bad)).toEqual([[], [], [], [], [], [], []]);
    expect(r.seen.map((s) => s.txt)).toEqual([["0", "0"], ["0", "1"], ["0", "2"], ["0", "2"], ["1", "2"], ["1", "3"], ["1", "3"]]);
    expect(r.seen.map((s) => s.ns[1])).toEqual(["xhtml", "xhtml", "xhtml", "MathML", "MathML", "MathML", "xhtml"]);
  }, 240000);

  // S484 r2 (#2176 review F3 / F4): what the HTML parser restructures in the HTML position is now a compile
  // error (slice-m4 file), so a `<plaintext>` / an element in a `<textarea>` never reaches the page. What the
  // analyzer KEEPS — HTML text holders with text and an interpolation — is built as written in both arms:
  // no restructure (the re-parse oracle), the page after it intact (`#z`, the next element), no error.
  test("text holders the analyzer keeps (`<textarea>` with a hole, `<title>`, `<xmp>`) build as written in both arms", async () => {
    if (skip()) return;
    const kids = `<textarea class="t">v \${@enc}</textarea><title class="t">t</title><xmp class="t">x</xmp><mi class="t">m</mi>`;
    const out = build(P(`let <enc:string="text/html"/>\n<main id="o">${BTN}<math><annotation-xml encoding=(@enc)>${kids}</annotation-xml></math><b id="after">after</b></main>`));
    const r = await run(out, ".t, #after", [".x", ".h"]);
    expect(r.errors).toEqual([]);
    expect(r.seen.map((s) => s.bad)).toEqual([[], [], []]);
    const H = ["xhtml", "xhtml", "xhtml", "xhtml", "xhtml"], M = ["MathML", "MathML", "MathML", "MathML", "xhtml"];
    expect(r.seen.map((s) => s.ns)).toEqual([H, M, H]);
    expect(r.seen.map((s) => s.txt)).toEqual([
      ["v text/html", "t", "x", "m", "after"], ["v x", "t", "x", "m", "after"], ["v Text/HTML", "t", "x", "m", "after"],
    ]);
  }, 240000);

  // S484 r3 refused a hole inside an HTML `<template>` in the HTML position at compile time (the review's
  // d_templateH rendered on main, and was page-dead with the HTML arm) — INTERIM. S485 (lane
  // s485-tplhole-runtime; ruling:user-voice-scrml.md-S484-template-hole-runtime-fix): print.scrml prints such a
  // hole in the template's content and never wires it, so d_templateH builds in both arms with the page alive —
  // with `text/html` at load and after every change. A `<template>` with static content, and a hole after it, as before.
  test("a `<template>` in the children: static content and a hole inside it build in both arms, the page alive", async () => {
    if (skip()) return;
    const dt = build(P(`let <enc:string="text/html"/>\nlet <c:int=0/>\n<main id="o">${BTN}<button class="c" onclick=(@c = @c + 1)>c</button><math><annotation-xml encoding=(@enc)><template class="tp"><mi>\${@c}</mi></template></annotation-xml></math><b id="after" class="tp">after</b></main>`));
    const rd = await run(dt, ".tp", [".c", ".x", ".c", ".h", ".c"]);
    expect(rd.errors).toEqual([]);
    expect(rd.seen.map((s) => s.bad)).toEqual([[], [], [], [], [], []]);
    // HTML arm: an HTML `<template>` (its content inert — no text); MathML arm: a MathML `template` whose `<mi>` is live
    expect(rd.seen.map((s) => s.ns)).toEqual([["xhtml", "xhtml"], ["xhtml", "xhtml"], ["MathML", "xhtml"], ["MathML", "xhtml"], ["xhtml", "xhtml"], ["xhtml", "xhtml"]]);
    expect(rd.seen.map((s) => s.txt)).toEqual([["", "after"], ["", "after"], ["1", "after"], ["2", "after"], ["", "after"], ["", "after"]]);
    const out = build(P(`let <enc:string="text/html"/>\n<main id="o">${BTN}<math><annotation-xml encoding=(@enc)><template><mi>x</mi></template><mi class="t">\${@enc}</mi></annotation-xml></math><b id="after" class="t">after</b></main>`));
    const r = await run(out, ".t", [".x", ".h"]);
    expect(r.errors).toEqual([]);
    expect(r.seen.map((s) => s.bad)).toEqual([[], [], []]);
    expect(r.seen.map((s) => s.ns)).toEqual([["xhtml", "xhtml"], ["MathML", "xhtml"], ["xhtml", "xhtml"]]);
    expect(r.seen.map((s) => s.txt)).toEqual([["text/html", "after"], ["x", "after"], ["Text/HTML", "after"]]);
  }, 240000);

  // S484 r4 (#2176 r3 review F-HIGH-1 / F-LOW-4) refused a `<template>` hole reached through a `${ for … lift }`
  // row (it was page-dead in the HTML arm); S485 lifts that: it builds in both arms, the page alive. A `<match>`
  // arm NAMED `Template` is no `<template>`: its ordinary hole compiles and renders in both arms.
  test("a lifted `<template>` hole builds in both arms; a `<match>` arm named `Template` renders in both arms", async () => {
    if (skip()) return;
    const lt = build(P(`let <enc:string="text/html"/>\n<xs:int[replace]=([1, 2])/>\n<main id="o">${BTN}<math><annotation-xml encoding=(@enc)>\${ for (x of @xs) { lift <template class="tp"><mi>\${x}</mi></template>; } }</annotation-xml></math></main>`));
    const rl = await run(lt, ".tp", [".x", ".h"]);
    expect(rl.errors).toEqual([]);
    expect(rl.seen.map((s) => s.bad)).toEqual([[], [], []]);
    expect(rl.seen.map((s) => s.ns)).toEqual([["xhtml", "xhtml"], ["MathML", "MathML"], ["xhtml", "xhtml"]]);
    expect(rl.seen.map((s) => s.txt)).toEqual([["", ""], ["1", "2"], ["", ""]]);
    const out = build(P(`type K:enum = { Template, Svg }\nlet <enc:string="text/html"/>\nlet <c:int=0/>\nlet <k:K=(K.Template)/>\n` +
      `<main id="o">${BTN}<math><annotation-xml encoding=(@enc)><match on=@k><Template><mi class="t">\${@c}</mi></><Svg><mi>s</mi></></match></annotation-xml></math><b id="after" class="t">after</b></main>`));
    const r = await run(out, ".t", [".x", ".h"]);
    expect(r.errors).toEqual([]);
    expect(r.seen.map((s) => s.bad)).toEqual([[], [], []]);
    expect(r.seen.map((s) => s.ns)).toEqual([["xhtml", "xhtml"], ["MathML", "xhtml"], ["xhtml", "xhtml"]]);
    expect(r.seen.map((s) => s.txt)).toEqual([["0", "after"], ["0", "after"], ["0", "after"]]);
  }, 240000);

  test("a STATIC encoding is unchanged: `encoding=\"text/html\"` HTML, none MathML", async () => {
    if (skip()) return;
    const out = build(P(`<main id="o"><math><annotation-xml encoding="text/html"><a>t</a></annotation-xml><annotation-xml><circle r="1"/></annotation-xml></math></main>`));
    const r = await run(out, "a, circle", []);
    expect(r.errors).toEqual([]);
    expect(r.seen[0].bad).toEqual([]);
    expect(r.seen[0].ns).toEqual(["xhtml", "MathML"]);
  }, 240000);
});
