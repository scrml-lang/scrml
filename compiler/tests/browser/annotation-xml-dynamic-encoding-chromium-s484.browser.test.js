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

  test("a STATIC encoding is unchanged: `encoding=\"text/html\"` HTML, none MathML", async () => {
    if (skip()) return;
    const out = build(P(`<main id="o"><math><annotation-xml encoding="text/html"><a>t</a></annotation-xml><annotation-xml><circle r="1"/></annotation-xml></math></main>`));
    const r = await run(out, "a, circle", []);
    expect(r.errors).toEqual([]);
    expect(r.seen[0].bad).toEqual([]);
    expect(r.seen[0].ns).toEqual(["xhtml", "MathML"]);
  }, 240000);
});
