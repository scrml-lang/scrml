// render-cycle-s483.test.js — lane s483-self-render: a render that holds itself (§66.6.2 S483).
//
// Rulings: ruling:user-voice-scrml.md-S483-star-self-render-error (item 1 — a `<*f/>` inside the
// markup it renders is E-DECL-RENDER-CYCLE-STAR, every cycle, guarded too: "Guards do not make it
// legal") and ruling:user-voice-scrml.md-S483-component-self-mount-error (item 2 — a use of a
// declaration inside its own render, unconditional on every path, is E-DECL-RENDER-CYCLE-USE at the
// use; "Guarded recursion (under `if=` / `<match>`, a new instance each level) stays legal").
//
// Red on base d58e768e8: every item-1 refusal was E-BOOTSTRAP-UNSUPPORTED (INTERIM); every item-2
// refusal compiled and its page overflowed the stack at load (Chromium: "Maximum call stack size
// exceeded"). The legal shapes rendered the same finite trees on base and head. Every case runs on the
// SHIPPING path (scripts/scrml-boot.ts compileSource; values through the conformance runner's
// runBootstrapArtifact, happy-dom).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-render-cycle-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function result(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  return { res: await compileSource(file), name: `app${n - 1}.scrml` };
}
async function errors(src) {
  const { res, name } = await result(src);
  return { es: res.diagnostics.filter((d) => d.severity === "error"), name };
}
async function texts(src, ids) {
  const { res } = await result(src);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  const run = await runBootstrapArtifact(res.client.html, res.client.js, [], {}, [], undefined);
  return ids.map((id) => String(run.body.querySelector("#" + id)?.textContent ?? "<none>").replace(/\s+/g, " ").trim());
}
const P = (body) => `<program>\n${body}\n</program>\n`;
const PH = `\${ type Ph:enum = { A, B } }`;

describe("item 1: E-DECL-RENDER-CYCLE-STAR — a `<*f/>` inside the markup it renders", () => {
  test("s08: a state arm showing its own field (direct) — names the place", async () => {
    const { es, name } = await errors(P(`${PH}
<ph:Ph=.A single>
  <A rule=.B><b id="o">x</b></>
  <B rule=.A><div><*ph/></div></>
</>
<main><*ph/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(es[0].message).toContain("`<*ph/>` (" + name + ":5:19) stands inside the markup it renders");
    expect(es[0].message).toContain("same field of the same instance at every level");
    expect(es[0].message).toContain("Show a different field there, or make the nested part a component with a depth attribute");
  }, 120000);

  test("c03: guarded by `if=` — still refused (guards do not make it legal)", async () => {
    const { es } = await errors(P(`${PH}
let <show:bool=false/>
<ph:Ph=.A single>
  <A rule=.B><b id="o">x</b></>
  <B rule=.A><div if=(@show)><*ph/></div></>
</>
<main><*ph/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
  }, 120000);

  test("y02: a three-field cycle names every `<*f/>` on it, in order, with its place", async () => {
    const { es, name } = await errors(P(`${PH}
<ah:Ph=.A single>
  <A rule=.B><b id="o">a</b></>
  <B rule=.A><div><*bh/></div></>
</>
<bh:Ph=.A single>
  <A rule=.B><b>b</b></>
  <B rule=.A><div><*ch/></div></>
</>
<ch:Ph=.A single>
  <A rule=.B><b>c</b></>
  <B rule=.A><div><*ah/></div></>
</>
<main><*ah/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(es[0].message).toContain(`through the cycle \`<*ah/>\` (${name}:13:19) → \`<*bh/>\` (${name}:5:19) → \`<*ch/>\` (${name}:9:19) → \`<*ah/>\` (${name}:13:19)`);
  }, 120000);

  test("c02 / y03: a nested `<*qh/>` that does not lead back still compiles and renders", async () => {
    expect(await texts(P(`${PH}
<qh:Ph=.A single>
  <A rule=.B><b>y</b></>
  <B rule=.A><i>q</i></>
</>
<ph:Ph=.A single>
  <A rule=.B><div id="o"><*qh/></div></>
  <B rule=.A><b>x</b></>
</>
<main><*ph/></main>`), ["o"])).toEqual(["y"]);
  }, 120000);

  // s483 r1 (#2139 review MED-1) — the cycle runs through a declaration's render
  test("s08 (r1): a program field's arm mounts `<card/>`, whose render shows that field — refused, every hop named", async () => {
    const { es, name } = await errors(P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><card/></div></>
</>
<card t:string="c">
</> renders <i><*ph/></i>
<main><*ph/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(es[0].message).toContain(`through the cycle \`<*ph/>\` (${name}:8:16) → \`<card>\` (${name}:5:19) → \`<*ph/>\` (${name}:8:16)`);
    expect(es[0].message).toContain("`<*ph/>`'s `<B>` state-child body holds `<card>`; `<card>`'s `renders` (a new `<card>` instance) holds `<*ph/>`");
  }, 120000);

  test("s09 (r1): through the shared instance `<*card/>`, and guarded inside the render — refused", async () => {
    const { es, name } = await errors(P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><*card/></div></>
</>
<card t:string="c">
</> renders <i><*ph/></i>
<main><*ph/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(es[0].message).toContain("`renders` (the shared `<card>` instance) holds `<*ph/>`");
    const g = await errors(P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><card/></div></>
</>
<card t:string="c">
</> renders <i><span if=(t == "q")><*ph/></span></i>
<main><*ph/></main>`));
    expect(g.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    void name;
  }, 120000);

  test("r1: a component's render showing a program field that does not lead back still renders", async () => {
    expect(await texts(P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><b>y</b></>
</>
<card t:string="c">
</> renders <i id="o"><*ph/></i>
<main><card/></main>`), ["o"])).toEqual(["y"]);
  }, 120000);
});

describe("item 2: E-DECL-RENDER-CYCLE-USE — a use inside its own render, unconditional on every path", () => {
  test("c05: `<card>`'s render mounts `<card>` — refused at the use, not a stack overflow at load", async () => {
    const { es, name } = await errors(P(`<card t:string="x">
</> renders <div id="o"><card/></div>
<main><card/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(es[0].message).toContain("`<card>` is used inside its own render: `<card>`'s render mounts `<card>` (" + name + ":3:25)");
    expect(es[0].message).toContain("without end");
    expect(es[0].message).toContain("`<card depth=(depth - 1) if=(depth > 0)/>`");
    expect([es[0].line, es[0].col]).toEqual([3, 25]);
  }, 120000);

  test("a mutual pair: one report at each use, each naming the cycle", async () => {
    const { es, name } = await errors(P(`<pa t:string="x">
</> renders <div><pb/></div>
<pb t:string="y">
</> renders <span><pa/></span>
<main id="o"><pa/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE", "E-DECL-RENDER-CYCLE-USE"]);
    expect(es[0].message).toContain(`\`<pa>\`'s render mounts \`<pb>\` (${name}:3:18); \`<pb>\`'s render mounts \`<pa>\` (${name}:5:19)`);
  }, 120000);

  test("through a child field's own `renders` shown by `<*v/>` — refused", async () => {
    const { es } = await errors(P(`<card t:string="x">
    let <v:int=1/>
    renders <i><card/></i>
</>
renders <div id="o"><*v/></div>
<main><card/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
  }, 120000);

  test("as slot content of a use whose declaration shows its `<slot/>` unconditionally — refused", async () => {
    const { es } = await errors(P(`<wrap t:string="w">
</> renders <div><slot/></div>
<card t:string="x">
</> renders <wrap><card/></wrap>
<main id="o"><card/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
  }, 120000);

  test("guarded recursion is legal and renders a finite tree: `if=` on the use, an ancestor `if=`, `else`", async () => {
    expect(await texts(P(`<tree depth:int=3>
</> renders <div>\${depth}<tree depth=(depth - 1) if=(depth > 0)/></div>
<main id="o"><tree/></main>`), ["o"])).toEqual(["3210"]);
    expect(await texts(P(`<tree depth:int=3>
</> renders <div>\${depth}<span if=(depth > 0)><tree depth=(depth - 1)/></span></div>
<main id="o"><tree/></main>`), ["o"])).toEqual(["3210"]);
    expect(await texts(P(`<tree depth:int=3>
</> renders <div>\${depth}<b if=(depth == 0)>leaf</b><tree depth=(depth - 1) else/></div>
<main id="o"><tree/></main>`), ["o"])).toEqual(["3210leaf"]);
  }, 240000);

  test("guarded recursion: a `<match>` arm, an `<each>` row, a state arm (#2116 y04)", async () => {
    expect(await texts(P(`${PH}
<tree depth:int=2>
</> renders <div>\${depth}<match for=Ph on=(depth > 0 ? Ph.B : Ph.A)><A><b>leaf</b></A><B><tree depth=(depth - 1)/></B></match></div>
<main id="o"><tree/></main>`), ["o"])).toEqual(["210leaf"]);
    expect(await texts(P(`<tree depth:int=2>
</> renders <div>\${depth}<each in=(depth > 0 ? [depth - 1] : []) as d><tree depth=(d)/></each></div>
<main id="o"><tree/></main>`), ["o"])).toEqual(["210"]);
    expect(await texts(P(`${PH}
<card t:string="x">
    <ph:Ph=.A>
      <A rule=.B><b>leaf</b></>
      <B rule=.A><div><card/></div></>
    </>
</> renders <div id="o"><*ph/></div>
<card/>`), ["o"])).toEqual(["leaf"]);
  }, 240000);

  test("a chain that does not lead back, and slot content a guarded `<slot/>` holds, stay legal", async () => {
    expect(await texts(P(`<pc t:string="c">
</> renders <b>c</b>
<pb t:string="b">
</> renders <div><pc/><pc/></div>
<pa t:string="a">
</> renders <div><pb/></div>
<main id="o"><pa/></main>`), ["o"])).toEqual(["cc"]);
    expect(await texts(P(`<wrap t:string="w">
</> renders <div><b if=(t == "q")><slot/></b></div>
<card t:string="x">
</> renders <wrap><card/></wrap>
<main id="o"><card/></main>
<p id="o2">z</p>`), ["o", "o2"])).toEqual(["", "z"]);
  }, 240000);
});

describe("item 2 (r1, #2139 review MED-2): every branch mounts it — PA reading pa-ruled:S483-every-path-mounts", () => {
  test("m03: both branches of an `if=` / `else` chain — refused quickly (was a compile hang), one use per branch named", async () => {
    const { es, name } = await errors(P(`<card t:string="x">
</> renders <div><card if=(t == "a")/><card else/></div>
<main><card/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(es[0].message).toContain(`\`<card>\` in every branch of the \`if=\` chain at ${name}:3:18 (\`<card>\` (${name}:3:18) in the \`if=\` branch; \`<card>\` (${name}:3:39) in the \`else\` branch)`);
  }, 120000);

  test("m03b / n11: wrapped branches, and a three-branch chain into a mutual pair — refused", async () => {
    const a = await errors(P(`<card t:string="x">
</> renders <div><span if=(t == "a")><card/></span><span else><card/></span></div>
<main><card/></main>`));
    expect(a.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    const b = await errors(P(`<pa t:string="x">
</> renders <div><pb if=(t == "a")/><span else-if=(t == "b")><pb/></span><pb else/></div>
<pb t:string="y">
</> renders <p><pa/></p>
<main><pa/></main>`));
    expect(b.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE", "E-DECL-RENDER-CYCLE-USE"]);
  }, 120000);

  test("m04 / n10: every arm of an exhaustive `<match>` (variants, or `<_>`) — refused (was a compile hang)", async () => {
    const a = await errors(P(`${PH}
<card t:string="x">
</> renders <div><match for=Ph on=(t == "a" ? Ph.A : Ph.B)><A><card/></A><B><card/></B></match></div>
<main><card/></main>`));
    expect(a.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(a.es[0].message).toContain("in every arm of the `<match>`");
    expect(a.es[0].message).toContain("in the `<A>` arm");
    expect(a.es[0].message).toContain("in the `<B>` arm");
    const b = await errors(P(`\${ type Ph3:enum = { A, B, C } }
<card t:string="x">
</> renders <div><match for=Ph3 on=(t == "a" ? Ph3.A : Ph3.B)><A><card/></A><_><span><card/></span></_></match></div>
<main><card/></main>`));
    expect(b.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
  }, 120000);

  test("m15: a `<slot/>` in both branches of an `if=` / `else` — slot content mounting its holder is refused", async () => {
    const { es } = await errors(P(`<wrap t:string="w">
</> renders <div><b if=(t == "q")><slot/></b><i else><slot/></i></div>
<card t:string="x">
</> renders <wrap><card/></wrap>
<main><card/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(es[0].message).toContain("whose render shows its `<slot/>` in every branch of the `if=` chain");
  }, 120000);

  test("n03: every state arm of the declaration's own field mounts it — refused", async () => {
    const { es } = await errors(P(`${PH}
<card t:string="x">
    <ph:Ph=.B>
      <A rule=.B><i><card/></i></>
      <B rule=.A><div><card/></div></>
    </>
</> renders <div><*ph/></div>
<main><card/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(es[0].message).toContain("in every state arm of `<*ph/>`");
  }, 120000);

  test("LOW-1: the message names every hop — the slot carriers, the `<*v/>` / `<*w/>` a use stands in", async () => {
    const a = await errors(P(`<w2 t:string="w">
</> renders <div><slot/></div>
<w1 t:string="w">
</> renders <w2><slot/></w2>
<card t:string="x">
</> renders <w1><card/></w1>
<main><card/></main>`));
    expect(a.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(a.es[0].message).toContain(`\`<card>\` (${a.name}:7:17) in the slot content of \`<w1>\` (${a.name}:7:13), whose render shows its \`<slot/>\` through \`<w2>\` (${a.name}:5:13)`);
    const b = await errors(P(`<card t:string="x">
    let <v:int=1/>
    renders <i><*w/></i>
    let <w:int=2/>
    renders <u><card/></u>
</>
renders <div><*v/></div>
<main><card/></main>`));
    expect(b.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(b.es[0].message).toContain(`in \`<*w/>\` (${b.name}:4:16)'s own \`renders\` in \`<*v/>\` (${b.name}:8:14)'s own \`renders\``);
  }, 120000);

  test("legal: a branch that does not mount it ends the recursion — chain, `<match>` arm into a mutual pair, slot in one branch", async () => {
    expect(await texts(P(`<leaf t:string="L">
</> renders <b>\${t}</b>
<tree d:int=2>
</> renders <div>\${d}<leaf if=(d == 0)/><tree d=(d - 1) else/></div>
<main id="o"><tree/></main>`), ["o"])).toEqual(["210L"]);
    expect(await texts(P(`${PH}
<pa d:int=2>
</> renders <div>\${d}<match for=Ph on=(d > 0 ? Ph.B : Ph.A)><A><b>leaf</b></A><B><pb d=(d - 1)/></B></match></div>
<pb d:int=2>
</> renders <span><pa d=(d)/></span>
<main id="o"><pa/></main>`), ["o"])).toEqual(["210leaf"]);
    expect(await texts(P(`<wrap t:string="w">
</> renders <div><b if=(t == "q")><slot/></b><i else>none</i></div>
<card t:string="x">
</> renders <wrap><card/></wrap>
<main id="o"><card/></main>`), ["o"])).toEqual(["none"]);
  }, 240000);
});

// s483 r2 (#2139 r1 re-review HIGH-1; PA reading pa-ruled:S483-star-cycle-same-instance) — a rule-1
// cycle through a use, guarded by that NEW instance's own state (a `let` child, a graph field): each
// instance's state is its own and starts again from its initial value, so the guard can end it (a click
// opens one level). Not rule 1's shape; it compiles and renders as on base (merge-base e25c84674).
// Guards on attributes, program state and shared instances stay walked through (s08, s09, n08 above),
// and a guard on the new instance's own state every branch of which leads back stays refused.
const PHB = (cardBody, renders, more = "") => P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><card/></div></>
</>
<card t:string="c">
${cardBody}
</> renders ${renders}
${more}<main id="o"><*ph/></main>`);

describe("item 1 (r2, #2139 r1 re-review HIGH-1): a guard on the new instance's own state ends the walk", () => {
  test("q01 / q02e: `<*cs/>` of card's own graph field, `<*ph/>` in one arm — compiles and renders (base: the same)", async () => {
    const cs = (b) => `    <cs:Ph=.A>
      <A rule=.B>${b}</>
      <B rule=.A><i>[<*ph/>]</i></>
    </>`;
    expect(await texts(PHB(cs(`<b>closed</b>`), `<span><*cs/></span>`), ["o"])).toEqual(["closed"]);
    expect(await texts(PHB(cs(`<button class="open" onclick=(@card.cs = .B)>open</button>`), `<span><*cs/></span>`), ["o"])).toEqual(["open"]);
  }, 240000);

  test("q02d / q23: `if=` on card's own `let` cell, and a `<match>` on it — compiles and renders (base: the same)", async () => {
    expect(await texts(PHB(`  let <open:boolean=false/>`, `<span><button class="open" onclick=(@card.open = true)>open</button><i if=(open)>[<*ph/>]</i></span>`), ["o"])).toEqual(["open"]);
    expect(await texts(PHB(`  let <open:boolean=false/>`, `<span><match for=Ph on=(open ? Ph.B : Ph.A)><A><button class="open" onclick=(@card.open = true)>open</button></A><B><i>[<*ph/>]</i></B></match></span>`), ["o"])).toEqual(["open"]);
  }, 240000);

  test("still refused: every branch of the own-state guard leads back (state arms, `if=` / `else`, `<match>`)", async () => {
    const a = await errors(PHB(`    <cs:Ph=.A>
      <A rule=.B><b><*ph/></b></>
      <B rule=.A><i><*ph/></i></>
    </>`, `<span><*cs/></span>`));
    // one report at each `<*ph/>` on a cycle (each closes its own)
    expect(a.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR", "E-DECL-RENDER-CYCLE-STAR"]);
    const b = await errors(PHB(`  let <open:boolean=false/>`, `<span><i if=(open)><*ph/></i><b else><*ph/></b></span>`));
    expect(b.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR", "E-DECL-RENDER-CYCLE-STAR"]);
    expect(b.es[0].message).toContain("`if=` chain (on the new instance's own state, and every branch of it leads back");
    const c = await errors(PHB(`  let <open:boolean=false/>`, `<span><match for=Ph on=(open ? Ph.B : Ph.A)><A><*ph/></A><B><i><*ph/></i></B></match></span>`));
    expect(c.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR", "E-DECL-RENDER-CYCLE-STAR"]);
  }, 240000);

  test("the message for a cycle through a use never says \"same instance\" of the hop that crosses it", async () => {
    const { es, name } = await errors(PHB(``, `<i><*ph/></i>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(es[0].message).not.toContain("same field of the same instance");
    expect(es[0].message).toContain(`the cycle comes back to \`<*ph/>\` (${name}:9:16), the same field of one instance (the program's, or a shared instance's), at every level`);
    expect(es[0].message).toContain("Each use on the way (`<card>`) mounts a new instance, but no guard on the way ends the cycle");
    expect(es[0].message).not.toContain("Rendering it never ends");
    expect(es[0].message).toContain("show the nested `<*ph/>` only under that instance's own state");
  }, 120000);

  test("an attribute guard after the use stays walked through (n08); an own-state guard on the `<slot/>` of a new `<wrap>` ends it", async () => {
    const n08 = await errors(PHB(``, `<i><span if=(t == "q")><*ph/></span></i>`));
    expect(n08.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    const wrapOwn = `<wrap t:string="w">
  let <open:boolean=false/>
</> renders <span>w<i if=(open)>[<slot/>]</i></span>
`;
    expect(await texts(PHB(``, `<i><wrap><*ph/></wrap></i>`, wrapOwn), ["o"])).toEqual(["w"]);
    const wrapAll = `<wrap t:string="w">
</> renders <span>[<slot/>]</span>
`;
    const r = await errors(PHB(``, `<i><wrap><*ph/></wrap></i>`, wrapAll));
    expect(r.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
  }, 240000);

  test("q22 (pinned, owner question g-boot-star-own-arm-new-instance-guard-s483): `<*ph/>` in ph's own arm inside a new `<wrap>`'s guarded slot — still refused (base: E-BOOTSTRAP-UNSUPPORTED; r1 and r2: E-DECL-RENDER-CYCLE-STAR)", async () => {
    const { es } = await errors(P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><wrap><*ph/></wrap></div></>
</>
<wrap t:string="w">
  let <open:boolean=false/>
</> renders <span><button class="open" onclick=(@wrap.open = true)>open</button><i if=(open)>[<slot/>]</i></span>
<main><*ph/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
  }, 120000);
});

// s483 r2 (#2139 r1 re-review MED-1) — every branch mounts the declaration through another
// declaration's render, not only by a use written in it (base and r1: compiled, Chromium overflowed).
describe("item 2 (r2, #2139 r1 re-review MED-1): every branch mounts it through other renders", () => {
  const decls = `<pa t:string="a">
</> renders <b><card/></b>
<pb t:string="b">
</> renders <i><card/></i>`;
  test("q04 / q24: `<pa>` / `<pb>` each render `<card/>` — the `if=` chain and the `<match>` refused, one hop per branch named", async () => {
    const a = await errors(P(`${decls}
<card d:int=3>
</> renders <span><pa if=(d > 0)/><pb else/></span>
<main><card/></main>`));
    expect(a.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(a.es[0].message).toContain(`\`<card>\` in every branch of the \`if=\` chain at ${a.name}:7:19 (\`<pa>\` (${a.name}:7:19), whose render mounts \`<card>\` (${a.name}:3:16) in the \`if=\` branch; \`<pb>\` (${a.name}:7:35), whose render mounts \`<card>\` (${a.name}:5:16) in the \`else\` branch)`);
    const b = await errors(P(`${PH}
${decls}
<card d:int=3>
</> renders <span><match for=Ph on=(d > 0 ? Ph.A : Ph.B)><A><pa/></A><B><pb/></B></match></span>
<main><card/></main>`));
    expect(b.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
    expect(b.es[0].message).toContain("in every arm of the `<match>`");
  }, 240000);

  test("q21: one branch through `<pa>`'s render, the other a direct use — refused", async () => {
    const { es } = await errors(P(`<pa t:string="a">
</> renders <b><card/></b>
<card d:int=3>
</> renders <span><pa if=(d > 0)/><card else/></span>
<main><card/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE"]);
  }, 120000);

  test("legal: a branch that mounts it only through a GUARDED render does not count", async () => {
    expect(await texts(P(`<pa t:string="a">
</> renders <b>a<card if=(t == "zz")/></b>
<pb t:string="b">
</> renders <i>b</i>
<card d:int=3>
</> renders <span><pa if=(d > 0)/><pb else/></span>
<main id="o"><card/></main>`), ["o"])).toEqual(["a"]);
  }, 120000);
});

// s483 r3 (#2139 r2 re-review HIGH-1) — a field whose initializer reads the new instance's own state
// by its BARE name (`<open:boolean=(o)/>`) was left Locked (the mode reads only `@name`s), so the guard
// on it was walked through and the program refused; base compiled and rendered it, one level per click
// (Chromium: render-cycle-chromium-s483.browser.test.js). ownField now reads a child field's
// initializer whatever its mode.
describe("item 1 (r3, #2139 r2 re-review HIGH-1): a field derived from the new instance's own state by a bare read ends the walk", () => {
  const BTN = (w) => `<button class="open" onclick=(@card.${w})>open</button>`;
  test("u07 / u23 / u27: `if=` on a field derived from a `let`, an `<each>` over one, a field derived from a graph field — compile and render (base: the same)", async () => {
    expect(await texts(PHB(`  let <o:boolean=false/>\n  <open:boolean=(o)/>`, `<span>${BTN("o = true")}<i if=(open)>[<*ph/>]</i></span>`), ["o"])).toEqual(["open"]);
    expect(await texts(PHB(`  let <n:int=0/>\n  <xs:int[]=(n > 0 ? [1] : [])/>`, `<span>${BTN("n = 1")}<each in=(xs) as=(v)><i>[<*ph/>]</i></each>k</span>`), ["o"])).toEqual(["openk"]);
    expect(await texts(PHB(`    <cs:Ph=.A>\n      <A rule=.B>${BTN("cs = .B")}</>\n      <B rule=.A><b>o</b></>\n    </>\n    <isB:boolean=(cs == Ph.B)/>`, `<span><*cs/><i if=(isB)>[<*ph/>]</i></span>`), ["o"])).toEqual(["open"]);
  }, 360000);

  test("a chain of such fields (bare and `@card.` spellings mixed) ends it too", async () => {
    expect(await texts(PHB(`  let <o:boolean=false/>\n  <a:boolean=(o)/>\n  <open:boolean=(a)/>`, `<span>${BTN("o = true")}<i if=(open)>[<*ph/>]</i></span>`), ["o"])).toEqual(["open"]);
    expect(await texts(PHB(`  let <o:boolean=false/>\n  <a:boolean=(@card.o)/>\n  <open:boolean=(a)/>`, `<span>${BTN("o = true")}<i if=(open)>[<*ph/>]</i></span>`), ["o"])).toEqual(["open"]);
  }, 240000);

  test("u08: a field derived from an attribute only (directly, or through another such field) — still refused", async () => {
    const a = await errors(PHB(`  <open:boolean=(t == "q")/>`, `<span><i if=(open)>[<*ph/>]</i>k</span>`));
    expect(a.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    const b = await errors(PHB(`  <a:boolean=(t == "q")/>\n  <open:boolean=(a)/>`, `<span><i if=(open)>[<*ph/>]</i>k</span>`));
    expect(b.es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
  }, 240000);
});

// s483 r3 (#2139 r2 re-review LOW-2 / NIT-2) — the messages say what the rule says.
describe("messages (r3, #2139 r2 re-review LOW-2 / NIT-2)", () => {
  test("LOW-2: a cycle refused by the rule whose guard is false at every level (n08, u08, a locked own field) — never \"Rendering it never ends\"; the locked field is named as a guard that gives the same answer", async () => {
    for (const [body, renders] of [
      [``, `<i><span if=(t == "q")><*ph/></span></i>`],
      [`  <open:boolean=(t == "q")/>`, `<span><i if=(open)>[<*ph/>]</i>k</span>`],
      [`  <open:boolean=false/>`, `<span><i if=(open)>[<*ph/>]</i>k</span>`],
    ]) {
      const { es } = await errors(PHB(body, renders));
      expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
      expect(es[0].message).not.toContain("Rendering it never ends");
      expect(es[0].message).toContain("It is refused (§66.6.2)");
      expect(es[0].message).toContain("a guard on a constant, on the program's state, on a shared instance's, on an attribute (one the use on the way sets to a value that reads no new instance's own state — a constant, the program's state, a shared instance's — or a default that reads none), or on a locked field of the new instance (one it never writes, or one derived only from those) gives the same answer at every level");
      expect(es[0].message).toContain("so if the render shows the nested `<*ph/>` once, it shows it at every level, and that never ends");
    }
  }, 360000);

  test("LOW-2: the same-field cycle (no use on the way) says the same", async () => {
    const { es } = await errors(P(`${PH}
<ph:Ph=.A single>
  <A rule=.B><b id="o">x</b></>
  <B rule=.A><div if=(false)><*ph/></div></>
</>
<main><*ph/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(es[0].message).not.toContain("Rendering it never ends");
    expect(es[0].message).toContain("so every guard on the way (an `if=`, the state arm holding it) gives the same answer at every level — if the render shows the nested `<*ph/>` once, it shows it at every level, and that never ends");
  }, 120000);

  test("NIT-1 (u12): every `<*ph/>` on a cycle gets its own report — four `<*ph/>` under nested every-branch own guards, four reports", async () => {
    const { es, name } = await errors(PHB(`  let <open:boolean=false/>\n  let <o2:boolean=false/>`, `<span><div if=(open)><i if=(o2)>[<*ph/>]</i><b else>(<*ph/>)</b></div><div else><i if=(o2)>[<*ph/>]</i><b else>(<*ph/>)</b></div></span>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR", "E-DECL-RENDER-CYCLE-STAR", "E-DECL-RENDER-CYCLE-STAR", "E-DECL-RENDER-CYCLE-STAR"]);
    expect(new Set(es.map((d) => d.message.split(" stands inside")[0])).size).toBe(4);
    expect(name).toBeTruthy();
  }, 120000);

  test("NIT-2 (v08 ring): the report at a branch's use names that use, and the declaration its render reaches", async () => {
    const { es } = await errors(P(`<r1 t:string="x">
</> renders <b><r2 if=(t == "x")/><r3 else/></b>
<r2 t:string="x">
</> renders <b><r4/></b>
<r3 t:string="x">
</> renders <b><r4/></b>
<r4 t:string="x">
</> renders <b><r5 if=(t == "x")/><r6 else/></b>
<r5 t:string="x">
</> renders <b><r1/></b>
<r6 t:string="x">
</> renders <b><r1/></b>
<main><r1/></main>`));
    expect(es.map((d) => d.code)).toEqual(["E-DECL-RENDER-CYCLE-USE", "E-DECL-RENDER-CYCLE-USE"]);
    expect(es.some((d) => d.message.startsWith("this `<r2>` (whose render mounts `<r4>` on every path) mounts `<r1>` again inside `<r1>`'s own render"))).toBe(true);
    expect(es.some((d) => d.message.startsWith("this `<r4>` mounts `<r1>`"))).toBe(false);
  }, 120000);
});

// s483 r4 (#2139 r3 re-review MED-1 / LOW-1) — an attribute's value at a new instance is the value of the use
// that made it. An attribute the use leaves out has its default, own state when it reads the new instance's own
// `let` — by the bare name too (r3 read an attribute default only when its mode was Derived, i.e. an `@card.o`
// read, and refused a06, which base renders and opens one level per click). An attribute the use sets has the
// use site's value, a guard on an attribute: walked through (r3 accepted a12, which overflows at load).
const ATTR = (attrs, use, btn = true, more = "") => P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div>${use}</div></>
</>
<card t:string="c" ${attrs}>
  let <o:boolean=false/>${more}
</> renders <span>${btn ? `<button class="open" onclick=(@card.o = true)>open</button>` : ""}<i if=(sh)>[<*ph/>]</i>k</span>
<main id="o"><*ph/></main>`);

describe("item 1 (r4, #2139 r3 re-review MED-1 / LOW-1): an attribute default reads own state unless the use sets it", () => {
  test("a06 / a07 / c03: `sh:boolean=(o)` or `(@card.o)`, mounted as `<card/>` — compile and render (base: the same)", async () => {
    expect(await texts(ATTR(`sh:boolean=(o)`, `<card/>`), ["o"])).toEqual(["openk"]);
    expect(await texts(ATTR(`sh:boolean=(@card.o)`, `<card/>`), ["o"])).toEqual(["openk"]);
    expect(await texts(ATTR(`sh:boolean=(o)`, `<card/>`, false), ["o"])).toEqual(["k"]);
  }, 360000);

  test("a12 / a13: the use sets the attribute (`sh=(true)`, `sh=(false)`) — a guard on an attribute, refused by the rule", async () => {
    for (const v of ["true", "false"]) {
      for (const d of ["(o)", "(@card.o)"]) {
        const r = await errors(ATTR(`sh:boolean=${d}`, `<card sh=(${v})/>`));
        expect([v, d, r.es.map((x) => x.code)]).toEqual([v, d, ["E-DECL-RENDER-CYCLE-STAR"]]);
        expect(r.es[0].message).toContain("on an attribute (one the use on the way sets to a value that reads no new instance's own state — a constant, the program's state, a shared instance's — or a default that reads none)");
      }
    }
  }, 360000);

  test("two uses of the declaration on the way, one leaving the attribute out and one setting it — each is judged: refused", async () => {
    const r = await errors(ATTR(`sh:boolean=(o)`, `<card/><card sh=(true)/>`));
    expect(r.es.map((x) => x.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    const s = await errors(ATTR(`sh:boolean=(o)`, `<card sh=(true)/><card/>`));
    expect(s.es.map((x) => x.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
  }, 240000);

  test("a child field derived from an attribute: from one the use sets, not own state; from one it leaves out (default on `o`), own state", async () => {
    const a = await errors(ATTR(`sh0:boolean=(o)`, `<card sh0=(true)/>`, true, `\n  <sh:boolean=(sh0)/>`));
    expect(a.es.map((x) => x.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(await texts(ATTR(`sh0:boolean=(o)`, `<card/>`, true, `\n  <sh:boolean=(sh0)/>`), ["o"])).toEqual(["openk"]);
  }, 240000);
});

// s483 r5 (#2139 r4 re-review MED-1) — an attribute a use sets is judged where the use stands. `<inner sh=(o)/>`
// written in `<card>`'s render, `o` card's own `let`: the value reads the enclosing new instance's own state, so it
// is own state of the `<inner>` the use makes — each level's card starts with `o` false and a click opens one level
// (base 679b8a8a7 renders these and opens one level per click; r3 and r4 refused them). A value of no own state
// (`sh=(true)`) is the same at every level: walked through, refused (it overflows on base).
const TWO = (innerUse, cardAttrs = "") => P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><card/></div></>
</>
<inner sh:boolean>
</> renders <i if=(sh)>[<*ph/>]</i>
<card t:string="c"${cardAttrs}>
  let <o:boolean=false/>
</> renders <span><button class="open" onclick=(@card.o = true)>open</button>${innerUse}k</span>
<main id="o"><*ph/></main>`);

describe("item 1 (r5, #2139 r4 re-review MED-1): an attribute a use sets from the enclosing new instance's own state is own state", () => {
  test("e01 / e02 / e07: `<inner sh=(o)/>`, `<inner sh=(@card.o)/>`, the pass-through `sh=(sh)` over `sh:boolean=(o)` — compile and render (base: the same)", async () => {
    expect(await texts(TWO(`<inner sh=(o)/>`), ["o"])).toEqual(["openk"]);
    expect(await texts(TWO(`<inner sh=(@card.o)/>`), ["o"])).toEqual(["openk"]);
    expect(await texts(TWO(`<inner sh=(sh)/>`, ` sh:boolean=(o)`), ["o"])).toEqual(["openk"]);
  }, 360000);

  test("e03 / e08: the attribute set to a value of no own state (`sh=(true)`; the outer use `<card sh=(true)/>` passed through) — refused", async () => {
    const a = await errors(TWO(`<inner sh=(true)/>`));
    expect(a.es.map((x) => x.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(a.es[0].message).toContain("on an attribute (one the use on the way sets to a value that reads no new instance's own state — a constant, the program's state, a shared instance's — or a default that reads none)");
    const b = await errors(TWO(`<inner sh=(sh)/>`, ` sh:boolean=(o)`).replace(`<div><card/></div>`, `<div><card sh=(true)/></div>`));
    expect(b.es.map((x) => x.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
  }, 240000);

  test("e06: `<inner sh:boolean=(q)>` with its own `let q`, set to `true` by `<card>` — refused", async () => {
    const src = P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><card/></div></>
</>
<inner sh:boolean=(q)>
  let <q:boolean=false/>
</> renders <span><button class="open" onclick=(@inner.q = true)>open</button><i if=(sh)>[<*ph/>]</i></span>
<card t:string="c">
</> renders <span><inner sh=(true)/>k</span>
<main id="o"><*ph/></main>`);
    const r = await errors(src);
    expect(r.es.map((x) => x.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
  }, 240000);
});

// s483 r5 (#2139 r4 re-review LOW-2) — a chain of declarations, each rendering `<i if=(o)><next/></i><b else><next
// a=(true)/></b>`: every branch leads back, refused. r4 judged each chain again once per branch of every chain
// before it (w/chainu14 52.9 s, chainu16 killed at 120 s); the answer is reused now (well under a second).
describe("item 3 (r5, #2139 r4 re-review LOW-2): a chain of every-branch guards is judged once per guard", () => {
  test("w/chainu16: sixteen declarations, every branch leading back — refused, quickly", async () => {
    const N = 16;
    let decls = "";
    for (let i = 1; i <= N; i++) {
      const nx = i < N ? `<span><i if=(o)><c${i + 1}/></i><b else><c${i + 1} a=(true)/></b></span>` : `<i>[<*ph/>]</i>`;
      decls += `<c${i} a:boolean=(o) b:boolean=(o)>\n  let <o:boolean=false/>\n</> renders ${nx}\n`;
    }
    const t0 = performance.now();
    const r = await errors(P(`${PH}
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><c1/></div></>
</>
${decls}<main id="o"><*ph/></main>`));
    expect(r.es.map((x) => x.code)).toEqual(["E-DECL-RENDER-CYCLE-STAR"]);
    expect(performance.now() - t0).toBeLessThan(60000);
  }, 120000);
});
