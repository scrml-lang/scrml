/**
 * A terminating recursive render that reaches itself again by two or more ways (§66.6.2 rule 2), in a REAL
 * browser (Playwright Chromium). change-id: s483-printer-hang (g-boot-printer-multi-self-use-hang-s483).
 *
 * On base a91014ace the bootstrap compile of each of these never returned (print.scrml `nsSitesOf` /
 * `slotNsOf`: a `<slot/>`-context lookup per use, unfolding the used declaration's renders again — k^33
 * walks). Now the bootstrap CLI compiles them and Chromium renders the finite trees the guards give, with
 * no page error. compiler/self-host-v2/slice-m4/printer-multi-self-use-s483.test.js pins the rest.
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
  dir = mkdtempSync(join(tmpdir(), "s483-printer-hang-chromium-"));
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

// serve `out`, load it, then click the last `button.open` `clicks` times: the text of `#o` after each step
async function run(out, clicks) {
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
    for (let i = 0; i < clicks; i++) {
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

function skip() {
  if (!browser) { console.log(`[skip] Chromium unavailable: ${launchError}`); return true; }
  return false;
}

const PH = `\${ type Ph:enum = { A, B } }\n`;
const tree = (d, kids) => `<program>\n<tree d:int=${d}>\n</> renders <div>\${d}${kids}</div>\n<main id="o"><tree/></main>\n<p id="z">end</p>\n</program>\n`;

describe("guarded recursion reaching itself by two or more ways compiles and renders (Chromium)", () => {
  test("o14 / o13 at depth 3: two `if=` self-uses (a binary tree), `else-if` / `else` self-uses after a leaf", async () => {
    if (skip()) return;
    const o14 = build(tree(3, `<tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/>`));
    expect(await run(o14, 0)).toEqual({ errors: [], seen: ["321001002100100"] });
    const o13 = build(tree(3, `<b if=(d == 0)>leaf</b><tree d=(d - 1) else-if=(d > 1)/><tree d=(d - 1) else/>`));
    expect(await run(o13, 0)).toEqual({ errors: [], seen: ["3210leaf"] });
  }, 240000);

  test("u13: several `<*ph/>` in the render of the use ph's arm mounts — each click opens one level", async () => {
    if (skip()) return;
    const out = build(`<program>\n${PH}<ph:Ph=.B single>\n  <A rule=.B><b>x</b></>\n  <B rule=.A><div><card/></div></>\n</>\n<card t:string="c">\n  let <open:boolean=false/>\n  let <o2:boolean=false/>\n</> renders <span><button class="open" onclick=(@card.o2 = true)>open</button><div if=(open)><i if=(o2)>[<*ph/>]</i><b else>(<*ph/>)</b></div><div else><i if=(o2)>[<*ph/>]</i><b else>leaf</b></div></span>\n<main id="o"><*ph/></main>\n<p id="z">end</p>\n</program>\n`);
    // each new <card> starts with o2 false (the `leaf` branch); a click sets the last one's o2, which shows
    // <*ph/> — the same shared field, arm B — and so one more <card>
    expect(await run(out, 2)).toEqual({ errors: [], seen: ["openleaf", "open[openleaf]", "open[open[openleaf]]"] });
  }, 240000);
});
