// printer-multi-self-use-s483.test.js — lane s483-printer-hang: a terminating recursive render that
// reaches itself again by two or more ways compiles (g-boot-printer-multi-self-use-hang-s483).
//
// SPEC §66.6.2 rule 2: a use of a declaration inside its own render is legal when some path does not
// mount it (guarded recursion) — it terminates at run time. On base a91014ace these never returned:
// print.scrml `nsSitesOf` looked up the used declaration's `<slot/>` context (`slotNsOf`) for EVERY
// use, empty slot or not, and that lookup walked the used declaration's renders through `nsSites`,
// whose uses looked it up again — k uses reaching the render again cost k^33 walks before the depth
// cap (32) ended it. Now an empty slot has no sites (no lookup), and `slotNsOf` finds the first
// `<slot/>` site directly, entering a use's slot content only when that content holds a `<slot/>`.
// S483 r1 (#2160 review MED-1): that lookup was still a tree when uses that pass a `<slot/>` on are
// NESTED in a render that reaches them again (a16: `<x><x><slot/></x></x>` in `<x>`'s render —
// Fibonacci to the cut; three nested, tribonacci, killed at 120 s on 34cd799eb); now `slotNsOf` reads
// a table filled once per print over (declaration, context, depth), each entry one walk.
//
// Every case runs on the SHIPPING path (scripts/scrml-boot.ts compileSource; values through the
// conformance runner's runBootstrapArtifact, happy-dom). Chromium:
// compiler/tests/browser/printer-multi-self-use-chromium-s483.browser.test.js.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-printer-hang-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function result(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  return await compileSource(file);
}
async function errors(src) {
  const res = await result(src);
  return res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code);
}
async function texts(src, ids) {
  const res = await result(src);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  const run = await runBootstrapArtifact(res.client.html, res.client.js, [], {}, [], undefined);
  return ids.map((id) => String(run.body.querySelector("#" + id)?.textContent ?? "<none>").replace(/\s+/g, " ").trim());
}
const P = (body) => `<program>\n${body}\n<p id="z">end</p>\n</program>\n`;
const PH = `\${ type Ph:enum = { A, B } }`;
const tree = (d, kids) => P(`<tree d:int=${d}>\n</> renders <div>\${d}${kids}</div>\n<main id="o"><tree/></main>`);
// S483 r1: each level renders `d`, then k nested uses of the level below around the slot content (a16 shape)
const nest = (k) => P(`<x d:int=3>\n</> renders <div>\${d}<div if=(d > 0)>${"<x d=(d - 1)>".repeat(k)}<slot/>${"</x>".repeat(k)}</div><div else><slot/></div></div>\n<main id="o"><x><b>s</b></x></main>`);

describe("guarded recursion with two or more self-uses compiles and renders the finite tree", () => {
  test("o14: two `<tree d=(d - 1) if=(d > 0)/>` uses — a binary tree", async () => {
    expect(await texts(tree(2, `<tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/>`), ["o", "z"])).toEqual(["2100100", "end"]);
  }, 120000);

  test("o13: `else-if` / `else` self-uses after a leaf branch", async () => {
    expect(await texts(tree(3, `<b if=(d == 0)>leaf</b><tree d=(d - 1) else-if=(d > 1)/><tree d=(d - 1) else/>`), ["o", "z"])).toEqual(["3210leaf", "end"]);
  }, 120000);

  test("three self-uses — a ternary tree", async () => {
    expect(await texts(tree(2, `<tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/>`), ["o"])).toEqual(["2100010001000"]);
  }, 120000);

  test("u13: several `<*ph/>` of a program field inside the render of a use that field's arm mounts", async () => {
    expect(await texts(P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><card/></div></>
</>
<card t:string="c">
  let <open:boolean=false/>
  let <o2:boolean=false/>
</> renders <span><button class="open" onclick=(@card.o2 = true)>open</button><div if=(open)><i if=(o2)>[<*ph/>]</i><b else>(<*ph/>)</b></div><div else><i if=(o2)>[<*ph/>]</i><b else>leaf</b></div></span>
<main id="o"><*ph/></main>`), ["o", "z"])).toEqual(["openleaf", "end"]);
  }, 120000);

  // S483 r1 (#2160 review MED-1): nested uses that pass the declaration's own `<slot/>` on —
  // a16 ran 33.4 s on base 21bb90ded and 14.1 s on 34cd799eb; a16k3 / a16k4 killed at 120 s on both.
  test("a16: two nested self-uses passing the `<slot/>` on", async () => {
    expect(await texts(nest(2), ["o", "z"])).toEqual(["321001002100100s", "end"]);
  }, 120000);

  test("a16k3 / a16k4: three and four nested self-uses passing the `<slot/>` on", async () => {
    expect(await texts(nest(3), ["o"])).toEqual(["3" + ("2" + "1000".repeat(3)).repeat(3) + "s"]);
    expect(await texts(nest(4), ["o"])).toEqual(["3" + ("2" + "10000".repeat(4)).repeat(4) + "s"]);
  }, 120000);

  test("two self-uses carrying slot content (no `<slot/>` in it), with the declaration's own `<slot/>` after them", async () => {
    expect(await texts(tree(1, `<tree d=(d - 1) if=(d > 0)><b>x</b></tree><tree d=(d - 1) if=(d > 0)><i>y</i></tree><slot/>`), ["o"])).toEqual(["10x0y"]);
  }, 120000);
});

describe("the printer's `<slot/>`-context lookup is a per-print table, not an unfold per use: these shapes compile in seconds (timing guard)", () => {
  test("a binary and a ternary self-recursion, a 14-level chain of own-guarded uses, and two / three / four nested self-uses passing the `<slot/>` on — each well under 10 s", async () => {
    const chain = (k) => {
      let s = `${PH}\n<ph:Ph=.B single>\n  <A rule=.B><b>x</b></>\n  <B rule=.A><div><lv1/></div></>\n</>\n`;
      for (let i = 1; i < k; i++) s += `<lv${i} t:string="c">\n  let <open:boolean=false/>\n</> renders <span><button class="open" onclick=(@lv${i}.open = true)>o</button><i if=(open)><lv${i + 1}/><*ph/></i><b else><lv${i + 1}/></b></span>\n`;
      s += `<lv${k} t:string="c">\n</> renders <u>leaf</u>\n<main id="o"><*ph/></main>`;
      return P(s);
    };
    for (const src of [
      tree(6, `<tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/>`),
      tree(6, `<tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/>`),
      chain(14),
      nest(2),
      nest(3),
      nest(4),
    ]) {
      const t0 = performance.now();
      const res = await result(src);
      const ms = performance.now() - t0;
      expect(res.ok).toBe(true);
      expect(ms).toBeLessThan(10000);
    }
  }, 120000);
});

describe("controls", () => {
  // #2160 review LOW-1: a control, not a hang pin — it compiled in under 1 s on base too.
  test("control: two self-uses in the slot content of a wrapper whose `<slot/>` sits in one branch", async () => {
    expect(await texts(P(`<wrap t:string="w">
</> renders <div><b if=(t == "q")><slot/></b><i else>none</i></div>
<card t:string="x">
</> renders <wrap><card/><card/></wrap>
<main id="o"><card/></main>`), ["o"])).toEqual(["none"]);
  }, 120000);

  test("a single self-use renders as before", async () => {
    expect(await texts(tree(3, `<tree d=(d - 1) if=(d > 0)/>`), ["o"])).toEqual(["3210"]);
  }, 120000);

  test("non-recursive multi-use, and a slot passed on into an `<svg>` keeps its context", async () => {
    expect(await texts(P(`<leaf t:string="L">
</> renders <b>\${t}</b>
<row t:string="r">
</> renders <span><leaf/><leaf t="M"/><leaf/></span>
<main id="o"><row/><row/></main>`), ["o"])).toEqual(["LMLLML"]);
    const res = await result(P(`<pic t:string="c">
</> renders <svg><g><slot/></g></svg>
<outer t:string="c">
</> renders <div><pic><slot/></pic></div>
<main id="o"><outer><circle r="3"/></outer></main>`));
    expect(res.ok).toBe(true);
    // the program's slot content and <outer>'s passed-on <slot/> are both inserted in <pic>'s svg
    expect(res.client.html).toContain(`<template id="scrml:program/0_0.slot" data-scrml-ns="svg"`);
    expect(res.client.html).toMatch(/<template id="scrml:outer~[0-9a-f]+\/0_0\.slot" data-scrml-ns="svg"/);
  }, 120000);

  test("an unguarded `<*f/>` cycle is still E-DECL-RENDER-CYCLE-STAR; unguarded self-uses still E-DECL-RENDER-CYCLE-USE", async () => {
    expect(await errors(P(`${PH}
<ph:Ph=.A single>
  <A rule=.B><b id="o">x</b></>
  <B rule=.A><div><*ph/></div></>
</>
<main><*ph/></main>`))).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(await errors(tree(2, `<tree d=(d - 1)/><tree d=(d - 1)/>`))).toEqual(["E-DECL-RENDER-CYCLE-USE", "E-DECL-RENDER-CYCLE-USE"]);
  }, 120000);

  test("an analysis error in the same program still returns at once (p4/o14e)", async () => {
    expect(await errors(tree(2, `\${nosuchname}<tree d=(d - 1) if=(d > 0)/><tree d=(d - 1) if=(d > 0)/>`))).toEqual(["E-SCOPE-001"]);
  }, 120000);
});
