/**
 * A locked field whose initializer reads a sibling cell by its BARE name is derived (§66.9 rule 3, §66.5.2), in a
 * REAL browser (Playwright Chromium). change-id: s483-bare-sibling-derived (gap g-boot-bare-sibling-read-not-derived-s483).
 *
 * Probe h11: a `<card>` with `let <o:boolean=false/>` and a graph field `<cs:Ph=(o ? Ph.B : Ph.A)>` whose `.B` arm
 * shows `<*ph/>`, a button setting `@card.o = true`. On base e1c1fd1f2 Chromium showed "opencend" and a click changed
 * nothing (the bare read left `cs` locked: seeded once, never following `o`); the `@card.o` spelling (h18) opened one
 * level per click. Now both open one level per click. compiler/self-host-v2/slice-m4/bare-sibling-derived-s483.test.js
 * pins the write refusals and the controls.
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
  dir = mkdtempSync(join(tmpdir(), "s483-bare-sibling-chromium-"));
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

function skip() {
  if (!browser) { console.log(`[skip] Chromium unavailable: ${launchError}`); return true; }
  return false;
}

// load `out`, then click the last `button.open` `clicks` times: the text of `#o` after each step
async function clicks(out, count) {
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
    const text = () => page.evaluate(() => (document.getElementById("o")?.textContent ?? "<none>").replace(/\s+/g, "").trim());
    const seen = [await text()];
    for (let i = 0; i < count; i++) {
      const b = page.locator("button.open");
      await b.nth((await b.count()) - 1).click();
      await page.waitForTimeout(300);
      seen.push(await text());
    }
    return { errors, seen };
  } finally {
    await page.close();
    srv.stop();
  }
}

const PH = `\${ type Ph:enum = { A, B } }\n`;
const STATE_ARM = (read) => `<program>\n${PH}<ph:Ph=.B single>\n  <A rule=.B><b>x</b></>\n  <B rule=.A><div><card/></div></>\n</>\n<card t:string="c">\n  let <o:boolean=false/>\n  <cs:Ph=(${read} ? Ph.B : Ph.A)>\n    <A><b>c</b></>\n    <B><i>[<*ph/>]</i></>\n  </>\n</> renders <span><button class="open" onclick=(@card.o = true)>open</button><*cs/></span>\n<main id="o"><*ph/></main>\n<p id="z">end</p>\n</program>\n`;
const ATTR = (read) => `<program>\n${PH}<card t:string="c" sh:boolean=(${read})>\n  let <o:boolean=false/>\n  <cs:Ph=(sh ? Ph.B : Ph.A)>\n    <A><b>a</b></>\n    <B><b>b</b></>\n  </>\n</> renders <span><button class="open" onclick=(@card.o = true)>w</button><*cs/></span>\n<main id="o"><card/></main>\n<p id="z">end</p>\n</program>\n`;

describe("a graph field initialized from a sibling cell follows it (Chromium)", () => {
  test("h11 (bare `o`) and h18 (`@card.o`): one level per click, no error (base h11: \"openc\" after every click)", async () => {
    if (skip()) return;
    const want = ["openc", "open[openc]", "open[open[openc]]", "open[open[open[openc]]]"];
    for (const read of ["o", "@card.o"]) {
      expect([read, await clicks(build(STATE_ARM(read)), 3)]).toEqual([read, { errors: [], seen: want }]);
    }
  }, 240000);

  test("an attribute default reading the own `let` (bare or `@`), a graph field reading the attribute: follows (base: \"wa\" after the click)", async () => {
    if (skip()) return;
    for (const read of ["o", "@card.o"]) {
      expect([read, await clicks(build(ATTR(read)), 1)]).toEqual([read, { errors: [], seen: ["wa", "wb"] }]);
    }
  }, 240000);

  test("us01: an attribute given a live value at the use (`<card sh=(@flag)/>`), a graph field reading it bare or `@card.sh`: follows (base bare: \"wa\" after the click)", async () => {
    if (skip()) return;
    for (const read of ["sh", "@card.sh"]) {
      const src = `<program>\n${PH}let <flag:boolean=false/>\n<card t:string="c" sh:boolean=false>\n  <cs:Ph=(${read} ? Ph.B : Ph.A)>\n    <A><b>a</b></>\n    <B><b>b</b></>\n  </>\n</> renders <span><*cs/></span>\n<main id="o"><button class="open" onclick=(@flag = true)>w</button><card sh=(@flag)/></main>\n<p id="z">end</p>\n</program>\n`;
      expect([read, await clicks(build(src), 1)]).toEqual([read, { errors: [], seen: ["wa", "wb"] }]);
    }
  }, 240000);
});
