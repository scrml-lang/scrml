/**
 * Guarded recursive renders inside <svg> / <math>, and self-uses carrying slot content, in a REAL browser
 * (Playwright Chromium). change-id: s483-analyze-fanout (g-boot-analyze-markup-use-fanout-hang-s483).
 *
 * On base ac7c4e202 the bootstrap compile of each of these never returned: analyze.scrml's markup walk
 * (mkAtUse / mkSlotNs) unfolded every use again to the depth cap, and print.scrml did the same
 * (g-boot-printer-multi-self-use-hang-s483). Now the bootstrap CLI compiles them and Chromium renders the
 * finite trees, each <g> / <mrow> in its foreign namespace, with no page error.
 * compiler/self-host-v2/slice-m4/analyze-markup-use-fanout-s483.test.js pins the rest.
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
  dir = mkdtempSync(join(tmpdir(), "s483-analyze-fanout-chromium-"));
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

// serve `out`, load it: the text of #o, and the namespace of every element named `tag` in it
async function run(out, tag) {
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
    const got = await page.evaluate((t) => {
      const o = document.getElementById("o");
      const els = o ? [...o.getElementsByTagName(t)] : [];
      return { text: (o?.textContent ?? "<none>").replace(/\s+/g, "").trim(), n: els.length, ns: [...new Set(els.map((e) => e.namespaceURI))] };
    }, tag);
    return { errors, ...got };
  } finally {
    await page.close();
    srv.stop();
  }
}

function skip() {
  if (!browser) { console.log(`[skip] Chromium unavailable: ${launchError}`); return true; }
  return false;
}

const SVG = "http://www.w3.org/2000/svg";
const MATH = "http://www.w3.org/1998/Math/MathML";
const P = (body) => `<program>\n${body}\n<p id="z">end</p>\n</program>\n`;
const uses = (k) => Array.from({ length: k }, () => `<tree d=(d - 1) if=(d > 0)/>`).join("");

describe("guarded recursion inside <svg> / <math> and through slot content compiles and renders (Chromium)", () => {
  test("svg14: a binary <g> tree inside <svg>; a ternary one — every <g> an SVG element", async () => {
    if (skip()) return;
    expect(await run(build(P(`<tree d:int=2>\n</> renders <g>\${d}${uses(2)}</g>\n<main id="o"><svg><tree/></svg></main>`)), "g")).toEqual({ errors: [], text: "2100100", n: 7, ns: [SVG] });
    expect(await run(build(P(`<tree d:int=2>\n</> renders <g>\${d}${uses(3)}</g>\n<main id="o"><svg><tree/></svg></main>`)), "g")).toEqual({ errors: [], text: "2100010001000", n: 13, ns: [SVG] });
  }, 240000);

  test("a binary <mrow> tree inside <math> — every <mrow> a MathML element", async () => {
    if (skip()) return;
    expect(await run(build(P(`<tree d:int=2>\n</> renders <mrow><mi>\${d}</mi>${uses(2)}</mrow>\n<main id="o"><math><tree/></math></main>`)), "mrow")).toEqual({ errors: [], text: "2100100", n: 7, ns: [MATH] });
  }, 240000);

  test("slot07k3: three self-uses with slot content, the declaration's own <slot/> after them", async () => {
    if (skip()) return;
    expect(await run(build(P(`<tree d:int=2>\n</> renders <div>\${d}<tree d=(d - 1) if=(d > 0)><b>x</b></tree><tree d=(d - 1) if=(d > 0)><i>y</i></tree><tree d=(d - 1) if=(d > 0)><u>w</u></tree><slot/></div>\n<main id="o"><tree><u>s</u></tree></main>`)), "b")).toEqual({ errors: [], text: "210x0y0wx10x0y0wy10x0y0wws", n: 4, ns: ["http://www.w3.org/1999/xhtml"] });
  }, 240000);

  test("a16: two self-uses nested in each other's slot content, passing the <slot/> on", async () => {
    if (skip()) return;
    expect(await run(build(P(`<x d:int=3>\n</> renders <div>\${d}<div if=(d > 0)><x d=(d - 1)><x d=(d - 1)><slot/></x></x></div><div else><slot/></div></div>\n<main id="o"><x><b>s</b></x></main>`)), "b")).toEqual({ errors: [], text: "321001002100100s", n: 1, ns: ["http://www.w3.org/1999/xhtml"] });
  }, 240000);
});
