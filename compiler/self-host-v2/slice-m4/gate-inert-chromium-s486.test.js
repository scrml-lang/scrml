// gate-inert-chromium-s486.test.js — lane s486-analyze-next (#2239 review MED-1; gap g-boot-gate-info-counts-inert-s486)
// in a REAL browser. A `<template>` inside a child field's `renders`, shown through `<*em3/>` in a form, turned on the
// form's `novalidate` while nothing gated it, so Chromium's native check of the author's own `required` input was off
// and the submit ran `save()` with it empty (~/.cache/scrml/review/s486-2239rev/nv/p9: `calls: 1`). §55.17.2 rule 2:
// "Every `novalidate` form is a gated form". The happy-dom twin is the "#2239 review MED-1" describe of
// gate-info-inert-s486.test.js (happy-dom runs no native constraint validation on a submit, so only a browser can show
// the block itself).
//
// OPT-IN, as template-hole-inert-chromium-s485.test.js: it needs a Chromium binary, which CI and the pre-commit hook do
// not provide, so it runs only with SCRML_BROWSER_TESTS=1 (binary: $SCRML_CHROMIUM, else /usr/bin/chromium).
//
//   SCRML_BROWSER_TESTS=1 bun test slice-m4/gate-inert-chromium-s486.test.js   (from compiler/self-host-v2)
//
// Run it in a bun process of its own (not with a happy-dom file: happy-dom replaces the global `Response`, and this
// file's static server answers with it).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";

const ON = process.env.SCRML_BROWSER_TESTS === "1";
const BIN = process.env.SCRML_CHROMIUM || "/usr/bin/chromium";
const suite = ON ? describe : describe.skip;
let browser, server, dir;
beforeAll(async () => {
  if (!ON) return;
  if (!existsSync(BIN)) throw new Error(`SCRML_BROWSER_TESTS=1 but no Chromium at ${BIN} (set SCRML_CHROMIUM)`);
  dir = mkdtempSync(join(tmpdir(), "s486-gate-inert-chromium-"));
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

const KF = (fieldRenders, renders = `<span><*em3/></span>`) => `<kq note:string="n">
    let <em3:string="" req length(>=5)/>
        renders ${fieldRenders}
</>
renders ${renders}`;
const FORM = (decls, inner) => `<program>
let <calls:int=0/>
${decls}
function save() { @calls = @calls + 1; }
<main id="o">
<form id="f" onsubmit=save()><input name="n" required/>${inner}<button id="go" type="submit">s</button></form>
<b id="after">\${@calls}</b>
</main>
</program>
`;

let cseq = 0;
// Compile on the shipping path, load, click the submit button (`fill`: type into the visible email first, `n`: the
// value of the native `required` input), and report what the browser did.
async function clickSubmit(src, { fill = "", n = "" } = {}) {
  const name = `g${cseq++}`;
  const file = join(dir, `${name}.scrml`);
  writeFileSync(file, src);
  const res = await compileSource(file);
  expect(res.ok).toBe(true);
  writeFileSync(join(dir, `${name}.html`), res.client.html.replace(/src="[^"]*\.client\.js"/, `src="${name}.client.js"`));
  writeFileSync(join(dir, `${name}.client.js`), res.client.js);
  if (!existsSync(join(dir, "scrml-runtime.js"))) writeFileSync(join(dir, "scrml-runtime.js"), await Bun.file(join(import.meta.dir, "..", "slice-m1", "runtime", "runtime.js")).text());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await page.goto(`http://localhost:${server.port}/${name}.html`);
    await page.waitForSelector("#go", { timeout: 5000 });
    // a submit EVENT reaching the window: the browser's native check let the submission through
    await page.evaluate(() => { window.__sub = 0; window.addEventListener("submit", (e) => { window.__sub++; e.preventDefault(); }); });
    if (n !== "") await page.type("input[name=n]", n);
    if (fill !== "") await page.type("input[type=email]", fill);
    await page.click("#go");
    await new Promise((r) => setTimeout(r, 150));
    return await page.evaluate(() => ({
      novalidate: document.querySelector("form").hasAttribute("novalidate"),
      submitEvents: window.__sub,
      calls: document.getElementById("after").textContent,
      emails: document.querySelectorAll("input[type=email]").length,
    })).then((r) => ({ ...r, errors }));
  } finally {
    await page.close();
  }
}

suite("Chromium (opt-in): an inert child-field `<template>` leaves the form's native check armed", () => {
  test("p9 — the native `required` blocks the submit (before: `novalidate`, `save()` ran with `n` empty)", async () => {
    const r = await clickSubmit(FORM(KF(`<template><input type="email" bind:value=@em3/></template>`), `<*kq/>`));
    expect(r).toEqual({ novalidate: false, submitEvents: 0, calls: "0", emails: 0, errors: [] });
  }, 120000);
  test("p9 control — `n` filled: the submit runs", async () => {
    const r = await clickSubmit(FORM(KF(`<template><input type="email" bind:value=@em3/></template>`), `<*kq/>`), { n: "x" });
    expect([r.submitEvents, r.calls, r.errors]).toEqual([1, "1", []]);
  }, 120000);
  test("nv/ctl — the field's control live in a `<span>`: `novalidate`, and the scrml gate blocks the empty value", async () => {
    const r = await clickSubmit(FORM(KF(`<span><input type="email" bind:value=@em3/></span>`), `<*kq/>`), { n: "x" });
    expect(r).toEqual({ novalidate: true, submitEvents: 0, calls: "0", emails: 1, errors: [] });
  }, 120000);
  test("a live child-field control beside an inert one (P12): gated — blocked empty, runs when filled", async () => {
    const src = FORM(KF(`<input type="email" bind:value=@em3/>`, `<span><template><*em3/></template><*em3/></span>`), `<kq/>`);
    const empty = await clickSubmit(src, { n: "x" });
    expect(empty).toEqual({ novalidate: true, submitEvents: 0, calls: "0", emails: 1, errors: [] });
    const filled = await clickSubmit(src, { n: "x", fill: "abcdef" });
    expect([filled.calls, filled.errors]).toEqual(["1", []]);
  }, 120000);
});
