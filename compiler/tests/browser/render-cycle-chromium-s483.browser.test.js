/**
 * A render that holds itself (§66.6.2 S483), in a REAL browser (Playwright Chromium). change-id: s483-self-render.
 *
 * Rulings: ruling:user-voice-scrml.md-S483-star-self-render-error (a `<*f/>` inside the markup it renders is
 * E-DECL-RENDER-CYCLE-STAR, guarded or not) and ruling:user-voice-scrml.md-S483-component-self-mount-error (a use
 * of a declaration inside its own render, unconditional on every path, is E-DECL-RENDER-CYCLE-USE at the use;
 * guarded recursion stays legal). Before this lane (base d58e768e8) the self-mounting component compiled and
 * Chromium threw "Maximum call stack size exceeded" at load, with nothing on the page; the `<*f/>` shapes were
 * refused as E-BOOTSTRAP-UNSUPPORTED. Now the bootstrap CLI refuses both by their codes (exit 1), and the guarded
 * forms the messages name render finite trees in Chromium.
 * compiler/self-host-v2/slice-m4/render-cycle-s483.test.js pins the messages in detail.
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
  dir = mkdtempSync(join(tmpdir(), "s483-render-cycle-chromium-"));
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
function compile(src) {
  const case_ = join(dir, `c${n++}`);
  const file = case_ + ".scrml";
  writeFileSync(file, src);
  const p = Bun.spawnSync(["bun", join(ROOT, "scripts/scrml-boot.ts"), "compile", file, "--output-dir", case_], { cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { out: case_, exitCode: p.exitCode, text: p.stderr.toString() + p.stdout.toString() };
}
function build(src) {
  const r = compile(src);
  if (r.exitCode !== 0) throw new Error("did not compile: " + r.text);
  return r.out;
}

// serve `out` over http (the page loads ES modules), load it, read the text of each `#id`
async function load(out, ids) {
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
    await page.waitForFunction((id) => document.getElementById(id) !== null, ids[ids.length - 1], { timeout: 5000 }).catch(() => {});
    const texts = await page.evaluate((xs) => xs.map((id) => document.getElementById(id)?.textContent ?? "<none>"), ids);
    return { errors, texts };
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

describe("a render that holds itself is refused (the bootstrap CLI)", () => {
  test("c05: a component whose render mounts itself — E-DECL-RENDER-CYCLE-USE, exit 1 (base: compiled, stack overflow at load)", () => {
    const r = compile(`<program>\n<card t:string="x">\n</> renders <div id="o"><card/></div>\n<main><card/></main>\n<p id="z">end</p>\n</program>\n`);
    expect(r.exitCode).toBe(1);
    expect(r.text).toContain("E-DECL-RENDER-CYCLE-USE");
    expect(r.text).toContain("without end");
  }, 120000);

  test("a mutual pair and a use as slot content of an unconditional `<slot/>` — refused, exit 1", () => {
    const m = compile(`<program>\n<pa t:string="x">\n</> renders <div><pb/></div>\n<pb t:string="y">\n</> renders <span><pa/></span>\n<main><pa/></main>\n</program>\n`);
    expect(m.exitCode).toBe(1);
    expect(m.text).toContain("E-DECL-RENDER-CYCLE-USE");
    const s = compile(`<program>\n<wrap t:string="w">\n</> renders <div><slot/></div>\n<card t:string="x">\n</> renders <wrap><card/></wrap>\n<main><card/></main>\n</program>\n`);
    expect(s.exitCode).toBe(1);
    expect(s.text).toContain("E-DECL-RENDER-CYCLE-USE");
  }, 120000);

  test("s08 / c03: `<*ph/>` in its own state arm, guarded by `if=` or not — E-DECL-RENDER-CYCLE-STAR, exit 1", () => {
    for (const arm of [`<div><*ph/></div>`, `<div if=(@show)><*ph/></div>`]) {
      const r = compile(`<program>\n${PH}let <show:bool=false/>\n<ph:Ph=.A single>\n  <A rule=.B><b id="o">x</b></>\n  <B rule=.A>${arm}</>\n</>\n<main><*ph/></main>\n</program>\n`);
      expect([arm, r.exitCode]).toEqual([arm, 1]);
      expect(r.text).toContain("E-DECL-RENDER-CYCLE-STAR");
    }
  }, 120000);
});

describe("guarded recursion renders a finite tree (Chromium)", () => {
  test("a depth attribute: `if=` on the nested use, `if=` on an ancestor, `else`", async () => {
    if (skip()) return;
    const shapes = [
      [`<tree depth=(depth - 1) if=(depth > 0)/>`, "3210"],
      [`<span if=(depth > 0)><tree depth=(depth - 1)/></span>`, "3210"],
      [`<b if=(depth == 0)>leaf</b><tree depth=(depth - 1) else/>`, "3210leaf"],
    ];
    for (const [nested, want] of shapes) {
      const out = build(`<program>\n<tree depth:int=3>\n</> renders <div>\${depth}${nested}</div>\n<main id="o"><tree/></main>\n<p id="z">end</p>\n</program>\n`);
      expect([nested, await load(out, ["o", "z"])]).toEqual([nested, { errors: [], texts: [want, "end"] }]);
    }
  }, 240000);

  test("a `<match>` arm, an `<each>` row, a field arm that mounts a new instance (#2116 y04)", async () => {
    if (skip()) return;
    const m = build(`<program>\n${PH}<tree depth:int=2>\n</> renders <div>\${depth}<match for=Ph on=(depth > 0 ? Ph.B : Ph.A)><A><b>leaf</b></A><B><tree depth=(depth - 1)/></B></match></div>\n<main id="o"><tree/></main>\n<p id="z">end</p>\n</program>\n`);
    expect(await load(m, ["o", "z"])).toEqual({ errors: [], texts: ["210leaf", "end"] });
    const e = build(`<program>\n<tree depth:int=2>\n</> renders <div>\${depth}<each in=(depth > 0 ? [depth - 1] : []) as d><tree depth=(d)/></each></div>\n<main id="o"><tree/></main>\n<p id="z">end</p>\n</program>\n`);
    expect(await load(e, ["o", "z"])).toEqual({ errors: [], texts: ["210", "end"] });
    const y = build(`<program>\n${PH}<card t:string="x">\n    <ph:Ph=.A>\n      <A rule=.B><b>leaf</b></>\n      <B rule=.A><div><card/></div></>\n    </>\n</> renders <div id="o"><*ph/></div>\n<card/>\n<p id="z">end</p>\n</program>\n`);
    expect(await load(y, ["o", "z"])).toEqual({ errors: [], texts: ["leaf", "end"] });
  }, 240000);

  test("c02: a nested `<*qh/>` that does not lead back still renders", async () => {
    if (skip()) return;
    const out = build(`<program>\n${PH}<qh:Ph=.A single>\n  <A rule=.B><b>y</b></>\n  <B rule=.A><i>q</i></>\n</>\n<ph:Ph=.A single>\n  <A rule=.B><div id="o"><*qh/></div></>\n  <B rule=.A><b>x</b></>\n</>\n<main><*ph/></main>\n<p id="z">end</p>\n</program>\n`);
    expect(await load(out, ["o", "z"])).toEqual({ errors: [], texts: ["y", "end"] });
  }, 120000);
});

// s483 r2 (#2139 r1 re-review HIGH-1 / MED-1). A rule-1 cycle through a use, guarded by that new
// instance's OWN state (PA reading pa-ruled:S483-star-cycle-same-instance), compiles and renders as on
// base (merge-base e25c84674): each click on the last `button.open` opens exactly one level, whose new
// `<card>` starts closed again — no error. Every branch mounting the declaration through other
// declarations' renders is refused (base and r1: compiled, then "Maximum call stack size exceeded").
const CARD_PROGRAM = (cardBody, renders) => `<program>\n${PH}<ph:Ph=.B single>\n  <A rule=.B><b>x</b></>\n  <B rule=.A><div><card/></div></>\n</>\n<card t:string="c">\n${cardBody}\n</> renders ${renders}\n<main id="o"><*ph/></main>\n<p id="z">end</p>\n</program>\n`;

// load `out`, then click the last `button.open` `clicks` times: the text of `#o` after each step
async function clicks(out, clicks) {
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

describe("r2: a guard on the new instance's own state ends a `<*f/>` cycle through a use (Chromium)", () => {
  test("q02d / q02e / q23: `if=` on a `let` cell, a graph field's arm, a `<match>` — one level per click, no error", async () => {
    if (skip()) return;
    const shapes = [
      ["q02d", `  let <open:boolean=false/>`, `<span><button class="open" onclick=(@card.open = true)>open</button><i if=(open)>[<*ph/>]</i></span>`],
      ["q02e", `    <cs:Ph=.A>\n      <A rule=.B><button class="open" onclick=(@card.cs = .B)>open</button></>\n      <B rule=.A><i>[<*ph/>]</i></>\n    </>`, `<span><*cs/></span>`],
      ["q23", `  let <open:boolean=false/>`, `<span><match for=Ph on=(open ? Ph.B : Ph.A)><A><button class="open" onclick=(@card.open = true)>open</button></A><B><i>[<*ph/>]</i></B></match></span>`],
    ];
    const want = {
      q02d: ["open", "open[open]", "open[open[open]]"],
      q02e: ["open", "[open]", "[[open]]"],
      q23: ["open", "[open]", "[[open]]"],
    };
    for (const [id, body, renders] of shapes) {
      const out = build(CARD_PROGRAM(body, renders));
      expect([id, await clicks(out, 2)]).toEqual([id, { errors: [], seen: want[id] }]);
    }
  }, 240000);

  test("q01: card's own graph field starts in an arm without `<*ph/>` — renders \"closed\"", async () => {
    if (skip()) return;
    const out = build(CARD_PROGRAM(`    <cs:Ph=.A>\n      <A rule=.B><b>closed</b></>\n      <B rule=.A><i><*ph/></i></>\n    </>`, `<span><*cs/></span>`));
    expect(await load(out, ["o", "z"])).toEqual({ errors: [], texts: ["closed", "end"] });
  }, 120000);

  test("q04 / q21 / q24: every branch mounts `<card>` through `<pa>` / `<pb>`'s renders — E-DECL-RENDER-CYCLE-USE, exit 1", () => {
    const pa = `<pa t:string="a">\n</> renders <b><card/></b>\n`;
    const pb = `<pb t:string="b">\n</> renders <i><card/></i>\n`;
    const shapes = [
      ["q04", pa + pb, `<pa if=(d > 0)/><pb else/>`],
      ["q21", pa, `<pa if=(d > 0)/><card else/>`],
      ["q24", pa + pb, `<match for=Ph on=(d > 0 ? Ph.A : Ph.B)><A><pa/></A><B><pb/></B></match>`],
    ];
    for (const [id, decls, body] of shapes) {
      const r = compile(`<program>\n${PH}${decls}<card d:int=3>\n</> renders <span>${body}</span>\n<main><card/></main>\n<p id="z">end</p>\n</program>\n`);
      expect([id, r.exitCode, r.text.includes("E-DECL-RENDER-CYCLE-USE")]).toEqual([id, 1, true]);
    }
  }, 120000);
});

// s483 r3 (#2139 r2 re-review HIGH-1): a field whose initializer reads the new instance's own state by its BARE
// name (`<open:boolean=(o)/>`) is that instance's own state too — r2 refused these (E-DECL-RENDER-CYCLE-STAR);
// base 679b8a8a7 rendered them, one level per click, exactly as below. A field derived from an attribute only
// (u08) gives the same answer at every level and stays refused.
describe("r3: a field derived from the new instance's own state by a bare read ends the cycle (Chromium)", () => {
  test("u07 / u23 / u27: `if=` on `(o)`, `<each>` over a field derived from a `let`, `if=` on a field derived from a graph field — one level per click, no error", async () => {
    if (skip()) return;
    const shapes = [
      ["u07", `  let <o:boolean=false/>\n  <open:boolean=(o)/>`, `<span><button class="open" onclick=(@card.o = true)>open</button><i if=(open)>[<*ph/>]</i></span>`],
      ["u23", `  let <n:int=0/>\n  <xs:int[]=(n > 0 ? [1] : [])/>`, `<span><button class="open" onclick=(@card.n = 1)>open</button><each in=(xs) as=(v)><i>[<*ph/>]</i></each>k</span>`],
      ["u27", `    <cs:Ph=.A>\n      <A rule=.B><button class="open" onclick=(@card.cs = .B)>open</button></>\n      <B rule=.A><b>o</b></>\n    </>\n    <isB:boolean=(cs == Ph.B)/>`, `<span><*cs/><i if=(isB)>[<*ph/>]</i></span>`],
    ];
    const want = {
      u07: ["open", "open[open]", "open[open[open]]", "open[open[open[open]]]"],
      u23: ["openk", "open[openk]k", "open[open[openk]k]k", "open[open[open[openk]k]k]k"],
      u27: ["open", "o[open]", "o[o[open]]", "o[o[o[open]]]"],
    };
    for (const [id, body, renders] of shapes) {
      const out = build(CARD_PROGRAM(body, renders));
      expect([id, await clicks(out, 3)]).toEqual([id, { errors: [], seen: want[id] }]);
    }
  }, 360000);

  test("u08: a field derived from an attribute only — E-DECL-RENDER-CYCLE-STAR, exit 1, and the message does not say the render never ends", () => {
    const r = compile(CARD_PROGRAM(`  <open:boolean=(t == "q")/>`, `<span><i if=(open)>[<*ph/>]</i>k</span>`));
    expect([r.exitCode, r.text.includes("E-DECL-RENDER-CYCLE-STAR"), r.text.includes("Rendering it never ends")]).toEqual([1, true, false]);
  }, 120000);
});

// s483 r4 (#2139 r3 re-review MED-1 / LOW-1): an attribute's value at a new instance is the use's. Left out by the
// use, it has its default — own state when the default reads the instance's own `let`, by the bare name `(o)` as
// by `(@card.o)`: r3 refused a06, which base 679b8a8a7 renders and opens one level per click exactly as below.
// Set by the use (`sh=(true)` / `sh=(false)`), it is a guard on an attribute, walked through: refused by the rule
// (r3 accepted both; a12 overflowed the stack at load on base and r3, a13 rendered "openend").
const ATTR_PROGRAM = (attrs, use) => `<program>\n${PH}<ph:Ph=.B single>\n  <A rule=.B><b>x</b></>\n  <B rule=.A><div>${use}</div></>\n</>\n<card t:string="c" ${attrs}>\n  let <o:boolean=false/>\n</> renders <span><button class="open" onclick=(@card.o = true)>open</button><i if=(sh)>[<*ph/>]</i></span>\n<main id="o"><*ph/></main>\n<p id="z">end</p>\n</program>\n`;

describe("r4: an attribute default on the new instance's own state ends the cycle unless the use sets it (Chromium)", () => {
  test("a06 / a07: `sh:boolean=(o)` / `(@card.o)`, mounted as `<card/>` — one level per click, no error", async () => {
    if (skip()) return;
    for (const [id, attrs] of [["a06", `sh:boolean=(o)`], ["a07", `sh:boolean=(@card.o)`]]) {
      const out = build(ATTR_PROGRAM(attrs, `<card/>`));
      expect([id, await clicks(out, 3)]).toEqual([id, { errors: [], seen: ["open", "open[open]", "open[open[open]]", "open[open[open[open]]]"] }]);
    }
  }, 240000);

  test("a12 / a13: `<card sh=(true)/>` / `<card sh=(false)/>` over `sh:boolean=(@card.o)` — E-DECL-RENDER-CYCLE-STAR, exit 1", () => {
    for (const [id, v] of [["a12", "true"], ["a13", "false"]]) {
      const r = compile(ATTR_PROGRAM(`sh:boolean=(@card.o)`, `<card sh=(${v})/>`));
      expect([id, r.exitCode, r.text.includes("E-DECL-RENDER-CYCLE-STAR"), r.text.includes("Rendering it never ends")]).toEqual([id, 1, true, false]);
    }
  }, 120000);
});

// s483 r5 (#2139 r4 re-review MED-1): an attribute a use sets from the enclosing new instance's own state is own
// state of the instance it makes — `<inner sh=(o)/>` in `<card>`'s render (`o` card's own `let`), by `(@card.o)`,
// and passed through (`<card sh:boolean=(o)>` rendering `<inner sh=(sh)/>`). r3 and r4 refused all three; base
// 679b8a8a7 renders them and opens one level per click exactly as below. `sh=(true)` stays refused.
const TWO_PROGRAM = (innerUse, cardAttrs = "", outerUse = "<card/>") => `<program>\n${PH}<ph:Ph=.B single>\n  <A rule=.B><b>x</b></>\n  <B rule=.A><div>${outerUse}</div></>\n</>\n<inner sh:boolean>\n</> renders <i if=(sh)>[<*ph/>]</i>\n<card t:string="c"${cardAttrs}>\n  let <o:boolean=false/>\n</> renders <span><button class="open" onclick=(@card.o = true)>open</button>${innerUse}k</span>\n<main id="o"><*ph/></main>\n<p id="z">end</p>\n</program>\n`;

describe("r5: an attribute a use sets from the enclosing new instance's own state ends the cycle (Chromium)", () => {
  test("e01 / e02 / e07: `sh=(o)`, `sh=(@card.o)`, the pass-through `sh=(sh)` — one level per click, no error", async () => {
    if (skip()) return;
    const shapes = [
      ["e01", `<inner sh=(o)/>`, ""],
      ["e02", `<inner sh=(@card.o)/>`, ""],
      ["e07", `<inner sh=(sh)/>`, ` sh:boolean=(o)`],
    ];
    for (const [id, use, attrs] of shapes) {
      const out = build(TWO_PROGRAM(use, attrs));
      expect([id, await clicks(out, 3)]).toEqual([id, { errors: [], seen: ["openk", "open[openk]k", "open[open[openk]k]k", "open[open[open[openk]k]k]k"] }]);
    }
  }, 360000);

  test("e03 / e08: `<inner sh=(true)/>`, and `<card sh=(true)/>` passed through — E-DECL-RENDER-CYCLE-STAR, exit 1", () => {
    for (const [id, use, attrs, outer] of [["e03", `<inner sh=(true)/>`, "", "<card/>"], ["e08", `<inner sh=(sh)/>`, ` sh:boolean=(o)`, "<card sh=(true)/>"]]) {
      const r = compile(TWO_PROGRAM(use, attrs, outer));
      expect([id, r.exitCode, r.text.includes("E-DECL-RENDER-CYCLE-STAR")]).toEqual([id, 1, true]);
    }
  }, 120000);
});
