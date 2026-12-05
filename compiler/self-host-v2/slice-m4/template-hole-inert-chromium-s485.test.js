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
//
// Run it in a bun process of its own: NOT together with the happy-dom twin (template-hole-inert-s485.test.js) or any
// other happy-dom file — happy-dom replaces the global `Response`, and this file's static server answers with it.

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
async function chromiumLook(src, decls = []) {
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
    // lane s485-inert-use-records: the records the page built, per declaration (the runtime registry; the
    // page's own module instance — the same URL imports the same module)
    const counts = decls.length === 0 ? {} : await page.evaluate(`import("/scrml-runtime.js").then((rt) => Object.fromEntries(${JSON.stringify(decls)}
      .map((d) => [d, [...rt.devtools.instances.values()].filter((i) => i.decl.name === d).length])))`);
    return { errors, at, then, counts };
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

// lane s485-inert-use-records (g-boot-template-inert-use-records-built-s485): an inert use's record is not
// constructed; numbering kept. The happy-dom twin is the last describe of template-hole-inert-s485.test.js; the
// SVG / MathML contexts are loaded only here (happy-dom parses them as HTML).
suite("Chromium (opt-in): an inert use's record is not constructed", () => {
  const Q = `<kq t:string="c">\n  let <q:int=7/>\n</> renders <i>\${q}</i>`;
  test("top level and in a declaration's renders: kq 2, k5 1 (before: kq 6, k5 2); the live uses render their own records", async () => {
    const r = await chromiumLook(P(`${Q}\n<k5 t:string="c">\n</> renders <div><template><kq/></template><kq/></div>`, `<template><kq/><k5/></template><kq/><k5/>`), ["kq", "k5"]);
    expect(r.errors).toEqual([]);
    expect(r.at.body).toBe(`<template>[<!--kq--><!--k5-->]</template><i>7</i><!--kq--><div><template>[<!--kq-->]</template><i>7</i><!--kq--></div><!--k5-->`);
    expect(r.counts).toEqual({ kq: 2, k5: 1 });
  }, 120000);
  test("contexts: `foreignObject` inert (not built); a declaration also rendered in `<svg>`, and a bound `annotation-xml` `encoding`, live in one context (built)", async () => {
    const fo = await chromiumLook(P(Q, `<svg><foreignObject><template><kq/></template></foreignObject></svg><kq/>`), ["kq"]);
    expect(fo.errors).toEqual([]);
    expect(fo.counts).toEqual({ kq: 1 });
    const G = `<kg t:string="c">\n  let <q:int=7/>\n</> renders <g>\${q}</g>`;
    const both = await chromiumLook(P(`${G}\n<kb t:string="c">\n</> renders <g><template><kg/></template><kg/></g>`, `<svg><kb/></svg><div><kb/></div>`), ["kg"]);
    expect(both.errors).toEqual([]);
    expect(both.at.body).toContain(`<svg><g><template><g>7</g><!--kg--></template><g>7</g><!--kg--></g><!--kb--></svg>`);
    expect(both.counts).toEqual({ kg: 4 });
    // #2212 review F1: the HTML context first — a use and a `<*kb/>` (page-dead when only the first context counted)
    for (const view of [`<div><kb/></div><svg><kb/></svg>`, `<div><*kb/></div><svg><*kb/></svg>`]) {
      const hf = await chromiumLook(P(`${G}\n<kb t:string="c">\n</> renders <g><template><kg/></template><kg/></g>`, view), ["kg"]);
      expect(hf.errors).toEqual([]);
      expect(hf.at).not.toBeNull();
      expect(hf.at.body).toContain(`<svg><g><template><g>7</g><!--kg--></template><g>7</g><!--kg--></g>`);
    }
    const M = `<km t:string="c">\n  let <q:int=7/>\n</> renders <mi>\${q}</mi>`;
    const enc = await chromiumLook(P(`${M}\nlet <enc:string="text/html"/>`, `<math><annotation-xml encoding=(@enc)><template><km/></template></annotation-xml></math>`), ["km"]);
    expect(enc.errors).toEqual([]);
    expect(enc.counts).toEqual({ km: 1 });
  }, 120000);
});

// lane s485-inert-handle-refuse (SPEC §24.6 item 4, E-DECL-HANDLE-INERT): `<template><kq as=h/></template>${@h.q}`
// compiled and showed 7 before; it is now a compile error on the shipping path. An `as=` on a live use beside a
// `<template>`, and on a use in an SVG `template` (a foreign element), compile and show the handle's value.
suite("Chromium (opt-in): an `as=` handle on a use in inert content is a compile error", () => {
  const Q = `<kq t:string="c">\n  let <q:int=7/>\n</> renders <i>\${q}</i>`;
  test("refused on the shipping path", async () => {
    const file = join(dir, "hdl-refused.scrml");
    writeFileSync(file, P(Q, `<template><kq as=h/></template><b id="hv">\${@h.q}</b>`));
    const res = await compileSource(file);
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).toContain("E-DECL-HANDLE-INERT");
  }, 120000);
  test("unchanged: a live use beside a `<template>`, a use in an SVG `template`", async () => {
    const live = await chromiumLook(P(Q, `<template><kq/></template><kq as=h/><b id="hv">\${@h.q}</b>`), ["kq"]);
    expect(live.errors).toEqual([]);
    expect(live.at.body).toContain(`<i>7</i><!--kq--><b id="hv">7</b>`);
    const svg = await chromiumLook(P(Q, `<svg><template><foreignObject><kq as=h/></foreignObject></template></svg><b id="hv">\${@h.q}</b>`), ["kq"]);
    expect(svg.errors).toEqual([]);
    expect(svg.at.body).toContain(`<b id="hv">7</b>`);
    expect(svg.counts).toEqual({ kq: 1 });
  }, 120000);
});
