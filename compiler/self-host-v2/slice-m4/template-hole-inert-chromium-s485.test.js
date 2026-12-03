// template-hole-inert-chromium-s485.test.js — lane s485-tplhole-runtime (g-boot-html-template-element-hole-crash-s484;
// ruling:user-voice-scrml.md-S484-template-hole-runtime-fix) in a REAL browser: every hole kind and position of
// template-hole-fixtures-s485.js, compiled on the shipping path (scripts/scrml-boot.ts compileSource) and loaded in
// Chromium — no page error, `#o` mounted, each HTML `<template>`'s content the static markup at load and after a
// change (inert, as impl#1 leaves it), the page around it live; and a `<template>` in SVG / MathML (a foreign
// element) live. Before the fix every case died at load ("Cannot read properties of undefined (reading
// 'childNodes')" or the same on parentNode / style / addEventListener …) with `#o` absent. The happy-dom twin:
// template-hole-inert-s485.test.js.
//
// OPT-IN, as namespace-import-chromium-s475.test.js: it needs a Chromium binary, which CI and the pre-commit
// hook do not provide, so it runs only with SCRML_BROWSER_TESTS=1 (binary: $SCRML_CHROMIUM, else /usr/bin/chromium).
//
//   SCRML_BROWSER_TESTS=1 bun test slice-m4/template-hole-inert-chromium-s485.test.js   (from compiler/self-host-v2)

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { P, ser, KINDS, POS } from "./template-hole-fixtures-s485.js";

const ON = process.env.SCRML_BROWSER_TESTS === "1";
const BIN = process.env.SCRML_CHROMIUM || "/usr/bin/chromium";
const suite = ON ? describe : describe.skip;
let browser, server, dir;
beforeAll(async () => {
  if (!ON) return;
  if (!existsSync(BIN)) throw new Error(`SCRML_BROWSER_TESTS=1 but no Chromium at ${BIN} (set SCRML_CHROMIUM)`);
  dir = mkdtempSync(join(tmpdir(), "s485-tpl-chromium-"));
  server = Bun.serve({ port: 0, fetch: (req) => {
    const p = new URL(req.url).pathname;
    if (p === "/favicon.ico") return new Response("", { status: 204 });
    return new Response(Bun.file(join(dir, p.slice(1))), { headers: { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" } });
  } });
  const { default: puppeteer } = await import("puppeteer");
  browser = await puppeteer.launch({ executablePath: BIN, headless: true, args: ["--no-sandbox"] });
}, { timeout: 180000 });
afterAll(async () => {
  if (browser) await browser.close();
  if (server) server.stop(true);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

let cseq = 0;
async function chromiumLook(src) {
  const name = `c${cseq++}`;
  const file = join(dir, `${name}.scrml`);
  writeFileSync(file, src);
  const res = await compileSource(file);
  expect(res.ok).toBe(true);
  writeFileSync(join(dir, `${name}.html`), res.client.html.replace(/src="[^"]*\.client\.js"/, `src="${name}.client.js"`));
  writeFileSync(join(dir, `${name}.client.js`), res.client.js.replace(/from "\.\/scrml-runtime\.js"/, `from "./scrml-runtime.js"`));
  if (!existsSync(join(dir, "scrml-runtime.js"))) writeFileSync(join(dir, "scrml-runtime.js"), await Bun.file(join(import.meta.dir, "..", "slice-m1", "runtime", "runtime.js")).text());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await page.goto(`http://localhost:${server.port}/${name}.html`);
    await page.waitForFunction(() => document.getElementById("z") !== null || document.body.children.length > 0, { timeout: 5000 }).catch(() => {});
    const grab = () => page.evaluate(`(() => { ${ser.toString()}; const o = document.getElementById("o"); if (!o) return null;
      return { body: [...o.childNodes].filter((n) => !(n.nodeType === 1 && (n.id === "after" || n.id === "inc"))).map(ser).join(""), after: document.getElementById("after").textContent }; })()`);
    const at = await grab();
    await page.evaluate(() => document.getElementById("inc") && document.getElementById("inc").click());
    await new Promise((r) => setTimeout(r, 100));
    const then = await grab();
    return { errors, at, then };
  } finally {
    await page.close();
  }
}

suite("Chromium (opt-in): every `<template>` hole kind and position — no page error; the content inert", () => {
  for (const [name, [decls, view, want]] of Object.entries(KINDS)) {
    test(`kind: ${name}`, async () => {
      const r = await chromiumLook(P(decls, view));
      expect(r.errors).toEqual([]);
      expect([r.at.body, r.then.body]).toEqual([want, want]);
      expect([r.at.after, r.then.after]).toEqual(["0", "1"]);
    }, 120000);
  }
  for (const [name, [decls, view, want]] of Object.entries(POS)) {
    test(`position: ${name}`, async () => {
      const r = await chromiumLook(P(decls, view));
      expect(r.errors).toEqual([]);
      expect([r.at.body, r.then.body]).toEqual(want);
      expect([r.at.after, r.then.after]).toEqual(["0", "1"]);
    }, 120000);
  }
  test("a `<template>` in SVG / MathML is a foreign element: its children are live child nodes, as before", async () => {
    for (const [view, w0, w1] of [
      [`<svg><template><text>\${@c}</text></template></svg>`, `<svg><template><text>0</text></template></svg>`, `<svg><template><text>1</text></template></svg>`],
      [`<math><template><mi>\${@c}</mi></template></math>`, `<math><template><mi>0</mi></template></math>`, `<math><template><mi>1</mi></template></math>`]]) {
      const r = await chromiumLook(P("", view));
      expect(r.errors).toEqual([]);
      expect([r.at.body, r.then.body]).toEqual([w0, w1]);
    }
  }, 120000);
});
