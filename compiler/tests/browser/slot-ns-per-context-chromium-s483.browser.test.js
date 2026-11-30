/**
 * Slot content built in the namespace of the place it is inserted, at every `<slot/>` site it can reach
 * (SPEC §24.5), in a REAL browser (Playwright Chromium). change-id: s483-slot-ns
 * (g-boot-printer-slot-ns-depth-cut-s483).
 *
 * The oracle: every element under `#o` against what the HTML parser builds from `#o`'s own serialized
 * markup (a `<template>` re-parse) — "as if the rendered tree were written inline". On main c38820a5f the
 * printer built slot content in ONE context (the first `<slot/>` site's; a render cycle's by the depth
 * cut's parity): arm1 / arm2 built 1 element in the wrong namespace each, the svg ↔ foreignObject
 * recursion at d = 0..3 8 (cyc4), the annotation-xml arms 1, the `<mi>` / `<mrow>` arms 1, a pass-on chain of
 * 33 wrappers 1. Now 0 everywhere, before and after the arm flips at run time.
 * compiler/self-host-v2/slice-m4/slot-ns-per-context-s483.test.js pins the emission.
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
  dir = mkdtempSync(join(tmpdir(), "s483-slot-ns-chromium-"));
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

// serve `out`, load it; after load and after each click of `button.flip`: the `ns:localName` of every
// element under #o whose namespace differs from the HTML parser's re-parse of #o's markup, and the
// namespaces of the elements matching `sel`
async function run(out, sel, clicks) {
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
      return { bad, ns: [...o.querySelectorAll(sel)].map((e) => (e.namespaceURI ?? "").split("/").pop()) };
    }, sel);
    const seen = [await look()];
    for (let i = 0; i < clicks; i++) {
      await page.locator("button.flip").first().click();
      await page.waitForTimeout(200);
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
const PAB = `<pa d:int=2>\n</> renders <svg>\${d}<g if=(d > 0)><pb d=(d - 1)><slot/></pb></g><g else><slot/></g></svg>\n` +
  `<pb d:int=2>\n</> renders <foreignObject>\${d}<div if=(d > 0)><pa d=(d - 1)><slot/></pa></div><div else><slot/></div></foreignObject>`;
const ok = (ns) => ({ bad: [], ns });

describe("slot content is built in the namespace of each place it lands (Chromium)", () => {
  test("arm1 / arm2 — `<slot/>` in `if=` / `else` arms under `<g>` and `<foreignObject>`, flipped at run time", async () => {
    if (skip()) return;
    // the arm flips on a click: the slot content is built again, for the other arm's context
    const W = (a, b) => `<w t:string="c">\n  let <b:boolean=true/>\n</> renders <div><button class="flip" onclick=(@w.b = !b)>flip</button><svg><${a} if=(b)><slot/></${a}><${b} else><slot/></${b}></svg></div>`;
    const arm2 = build(P(`${W("foreignObject", "g")}\n<main id="o"><w><circle r="1"/></w></main>`));
    expect(await run(arm2, "circle", 2)).toEqual({ errors: [], seen: [ok(["xhtml"]), ok(["svg"]), ok(["xhtml"])] });
    const arm1 = build(P(`${W("g", "foreignObject")}\n<main id="o"><w><circle r="1"/></w></main>`));
    expect(await run(arm1, "circle", 2)).toEqual({ errors: [], seen: [ok(["svg"]), ok(["xhtml"]), ok(["svg"])] });
  }, 240000);

  test("svg ↔ foreignObject recursion (ns01 / ns02 shape) at d = 0..3, used in svg and in html", async () => {
    if (skip()) return;
    const uses = (x) => [0, 1, 2, 3].map((d) => `<${x} d=(${d})><circle r="1"/><a>t</a></${x}>`).join("");
    const out = build(P(`${PAB}\n<main id="o"><svg>${uses("pb")}</svg>${uses("pa")}</main>`));
    expect(await run(out, "circle", 0)).toEqual({ errors: [], seen: [ok(["xhtml", "svg", "xhtml", "svg", "svg", "xhtml", "svg", "xhtml"])] });
  }, 240000);

  test("a pass-on chain of 33 / 34 wrappers in front of the recursion — the old depth cut's parity", async () => {
    if (skip()) return;
    for (const k of [33, 34]) {
      let q = `<q1 t:string="c">\n</> renders <div><pa><slot/></pa></div>`;
      for (let i = 2; i <= k; i++) q += `\n<q${i} t:string="c">\n</> renders <div><q${i - 1}><slot/></q${i - 1}></div>`;
      const out = build(P(`${PAB}\n${q}\n<main id="o"><q${k}><circle r="1"/></q${k}></main>`));
      expect(await run(out, "circle", 0)).toEqual({ errors: [], seen: [ok(["svg"])] });
    }
  }, 240000);

  test("MathML: `annotation-xml` / `encoding=\"text/html\"` arms, and `<mi>` (math-text) / `<mrow>` arms", async () => {
    if (skip()) return;
    const M = `<m b:boolean=true>\n</> renders <math><semantics><mi>v</mi><annotation-xml if=(b)><slot/></annotation-xml><annotation-xml encoding="text/html" else><slot/></annotation-xml></semantics></math>`;
    const annot = build(P(`${M}\n<main id="o"><m><a>t</a></m><m b=(false)><a>t</a></m></main>`));
    expect(await run(annot, "a", 0)).toEqual({ errors: [], seen: [ok(["MathML", "xhtml"])] });
    const T = `<w b:boolean=true>\n</> renders <math><mi if=(b)><slot/></mi><mrow else><slot/></mrow></math>`;
    const mt = build(P(`${T}\n<main id="o"><w><mi>x</mi></w><w b=(false)><mi>y</mi></w></main>`));
    // the outer <mi> of each <math>, then the slot content's
    expect(await run(mt, "mi", 0)).toEqual({ errors: [], seen: [ok(["MathML", "xhtml", "MathML"])] });
  }, 240000);
});
