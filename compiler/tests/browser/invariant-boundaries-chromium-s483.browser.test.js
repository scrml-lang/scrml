/**
 * s483-invariant-3 (Q21 lane 3) — declaration invariants at the boundaries, in a REAL browser (Playwright Chromium).
 * SPEC §66.13.5 "Boundaries and bindings", "When it is checked"; §53.7.2; §53.9.4; §19.17.
 *
 * RULED: ruling:user-voice-scrml.md-S483-struct-invariant-syntax item 3 — "refused, the field keeps its prior value
 * (§53.7.2 parity), plus W-BIND-INVARIANT-FIELD"; ruling:user-voice-scrml.md-S483-each-row-check-at-source — "a write
 * to an `<each>` source is checked against the invariants of every row it would construct … if one fails nothing is
 * written … The trap names the use site, not the declaration."; ruling:user-voice-scrml.md-S483-request-trap-not-error.
 * Each refusal: the value on screen is unchanged and the page reports E-WRITE-INVARIANT-RT. The compile-side pins:
 * compiler/self-host-v2/slice-m4/invariant-lane3-s483.test.js.
 *
 * Skipped (with a note) when Chromium cannot be launched on this machine.
 */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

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
  dir = mkdtempSync(join(tmpdir(), "s483-invariant-lane3-chromium-"));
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
function build(src, db = null) {
  const case_ = join(dir, `c${n++}`);
  mkdirSync(case_, { recursive: true });
  const file = join(case_, "main.scrml");
  writeFileSync(file, src);
  if (db) {
    const { Database } = require("bun:sqlite");
    const d = new Database(join(case_, "app.db"), { create: true });
    d.exec(db);
    d.close();
  }
  const out = join(case_, "out");
  const p = Bun.spawnSync(["bun", join(ROOT, "scripts/scrml-boot.ts"), "compile", file, "--output-dir", out], { cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  if (p.exitCode !== 0) throw new Error("did not compile: " + p.stderr.toString() + p.stdout.toString());
  return { out, root: case_ };
}

// load `out` (with its server answering `/_scrml/*` when it has one), read each `#id` after the load and after each
// step: a selector to click, `fill:<sel>:<text>` to type into an input, `js:<code>` to evaluate; `route` (optional)
// rewrites a matching request's answer
async function load(b, ids, steps = [], route = null) {
  let server = null;
  try {
    const mod = await import(pathToFileURL(join(b.out, "program.server.js")).href + "?v=" + n);
    server = mod.createServer({ root: b.root, log: () => {} });
  } catch { server = null; }
  const srv = Bun.serve({ port: 0, async fetch(req) {
    const p = new URL(req.url).pathname;
    if (server && p.startsWith("/_scrml/")) return (await server.fetch(req)) ?? new Response("not found", { status: 404 });
    return new Response(Bun.file(join(b.out, p === "/" ? "index.html" : p)), { headers: { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" } });
  } });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  if (route) await page.route(route.match, (r) => r.fulfill(route.answer));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const read = () => page.evaluate((xs) => xs.map((id) => {
    const el = document.getElementById(id);
    if (!el) return "<none>";
    return (el.tagName === "INPUT" ? el.value : el.textContent).replace(/\s+/g, " ").trim();
  }), ids);
  try {
    await page.goto(`http://localhost:${srv.port}/`);
    await page.waitForTimeout(300);
    const texts = [await read()];
    for (const c of steps) {
      if (c.startsWith("fill:")) {
        const [, sel, val] = c.split(":");
        await page.fill(sel, val);
      } else if (c.startsWith("js:")) await page.evaluate(c.slice(3));
      else await page.click(c);
      await page.waitForTimeout(400);
      texts.push(await read());
    }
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

const traps = (errors) => errors.filter((e) => e.includes("E-WRITE-INVARIANT-RT"));

describe("Chromium lane 3: bind refusal-with-keep (the input snaps back)", () => {
  test("typing a value that breaks the invariant: the field keeps its value and the input shows it again", async () => {
    if (skip()) return;
    const b = build(`<program>
\${
    type Name:struct = { first: string, last: string } invariant (first.length <= 3) [short]
}
let <nm:Name=({ first: "ab", last: "c" })/>
<main><input id="i" bind:value=@nm.first/><p id="s">\${@nm.first}</p></main>
</program>
`);
    const r = await load(b, ["i", "s"], ["fill:#i:abc", "fill:#i:abcdef", "fill:#i:x"]);
    expect(r.texts[0]).toEqual(["ab", "ab"]);
    expect(r.texts[1]).toEqual(["abc", "abc"]);      // kept: written
    expect(r.texts[2]).toEqual(["abc", "abc"]);      // refused: nothing written, the input shows the prior value
    expect(r.texts[3]).toEqual(["x", "x"]);          // a later valid value is written
    expect(traps(r.errors).length).toBe(1);
  }, 60_000);
});

describe("Chromium lane 3: a server function's return checked in the client continuation", () => {
  test("a settled value that breaks the invariant traps before the continuation reads it (held in a local)", async () => {
    if (skip()) return;
    const b = build(`<program db="./app.db">
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    function one(a: int) -> Range {
        const t: Range = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { const z: Range = { lo: 0, hi: 0 }; return z; } };
        return t;
    }
}
let <out:int=0/>
<main><p id="s">\${@out}</p>
<button id="go" onclick={ const x: Range = one(1) !{ .Transport(_) :> return }; @out = x.lo; }>go</button></main>
</program>
`, "CREATE TABLE rs (id INTEGER PRIMARY KEY, lo INTEGER, hi INTEGER); INSERT INTO rs VALUES (1, 2, 5);");
    // the server answers lo 2 / hi 5 (kept: shown); a tampered answer lo 9 / hi 3 is refused in the client
    const ok = await load(b, ["s"], ["#go"]);
    expect(ok.texts).toEqual([["0"], ["2"]]);
    const bad = await load(b, ["s"], ["#go"], { match: /\/_scrml\/call\//, answer: { status: 200, contentType: "application/json", body: JSON.stringify({ lo: 9, hi: 3 }) } });
    expect(bad.texts).toEqual([["0"], ["0"]]);
    expect(traps(bad.errors).length).toBeGreaterThan(0);
  }, 60_000);

  test("a SQL row that breaks the invariant traps on the server (the client shows nothing new)", async () => {
    if (skip()) return;
    const b = build(`<program db="./app.db">
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    function one(a: int) -> Range {
        const t: Range = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { const z: Range = { lo: 0, hi: 0 }; return z; } };
        return t;
    }
}
let <out:int=0/>
<main><p id="s">\${@out}</p>
<button id="go" onclick={ const x: Range = one(1) !{ .Transport(_) :> return }; @out = x.lo; }>go</button></main>
</program>
`, "CREATE TABLE rs (id INTEGER PRIMARY KEY, lo INTEGER, hi INTEGER); INSERT INTO rs VALUES (1, 9, 3);");
    const r = await load(b, ["s"], ["#go"]);
    expect(r.texts).toEqual([["0"], ["0"]]);       // r3: 9 (unchecked)
  }, 60_000);
});

describe("Chromium lane 3: a server function's parameter checked at entry (§53.9.4)", () => {
  test("a raw request whose argument breaks the invariant is answered 400, naming the parameter — the body never runs", async () => {
    if (skip()) return;
    const b = build(`<program db="./app.db">
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    function span(r: Range) -> int {
        ?{\`INSERT INTO log (n) VALUES (\${r.hi})\`}.run() !{ _ :> { return 0; } };
        return r.hi - r.lo;
    }
}
let <out:int=0/>
<main><p id="s">\${@out}</p>
<button id="go" onclick={ const v: int = span({ lo: 1, hi: 4 }) !{ .Transport(_) :> return }; @out = v; }>go</button></main>
</program>
`, "CREATE TABLE log (n INTEGER);");
    const js = readFileSync(join(b.out, "program.client.js"), "utf8");
    const path = (js.match(/"(\/_scrml\/call\/\d+)"/) ?? [])[1];
    expect(path).toBeTruthy();
    const mod = await import(pathToFileURL(join(b.out, "program.server.js")).href + "?raw");
    const server = mod.createServer({ root: b.root, log: () => {} });
    const call = (arg) => server.fetch(new Request("http://localhost" + path, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": "t", Cookie: "scrml_csrf=t", Origin: "http://localhost" }, body: JSON.stringify([arg]) }));
    const good = await call({ lo: 1, hi: 4 });
    expect(good.status).toBe(200);
    const bad = await call({ lo: 9, hi: 3 });
    expect(bad.status).toBe(400);
    const body = await bad.json();
    expect(body.error).toContain("E-WRITE-INVARIANT-RT");
    expect(body.parameter).toBe("r");
    expect(body.invariant).toBe("[rng]");
    expect(JSON.stringify(body)).not.toContain("9");
    const { Database } = require("bun:sqlite");
    const d = new Database(join(b.root, "app.db"));
    expect(d.query("SELECT n FROM log").all()).toEqual([{ n: 4 }]);   // the refused call wrote nothing
    d.close();
  }, 60_000);
});

describe("Chromium lane 3: an `<each>` row construction checked at the source write", () => {
  const SRC = `<program>
    <seg:struct>
        let <start:int=0/>
        let <end:int=10/>
    </>
    invariant (start <= end) [ordered]
    renders <i>\${start}</i>
    <xs:int[replace]=([1, 2])/>
    let <after:string="-"/>
    function put(v: int[]) { @xs = v; @after = "ran"; }
    <main>
        <p id="n">\${@xs.length}</p><p id="a">\${@after}</p>
        <div id="rows"><each in=(@xs) as=x><seg start=(x)/></each></div>
        <button id="ok" onclick=put([1, 2, 3])>ok</button>
        <button id="bad" onclick=put([1, 2, 3, 20])>bad</button>
    </main>
</program>
`;
  test("a write that would construct a breaking row writes nothing (the rows stay); the trap names the use", async () => {
    if (skip()) return;
    const b = build(SRC);
    const r = await load(b, ["n", "a", "rows"], ["#ok", "#bad"]);
    expect(r.texts[0]).toEqual(["2", "-", "12"]);
    expect(r.texts[1]).toEqual(["3", "ran", "123"]);
    expect(r.texts[2]).toEqual(["3", "ran", "123"]);   // S479 would have written it and blanked every row
    const t = traps(r.errors);
    expect(t.length).toBe(1);
    expect(t[0]).toContain("main.scrml:13");           // the use `<seg start=(x)/>`, not the declaration (line 2)
  }, 60_000);
});
