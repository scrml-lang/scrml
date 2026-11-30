// derived-cycle-component-s483.test.js — lane s483-derived-cycle-component (gap
// g-boot-derived-cycle-component-fields-s483).
//
// SPEC §6.6.10: "The compiler SHALL detect all cycles in the derived reactive dependency graph"
// (E-DERIVED-CIRCULAR-DEP); the message "SHALL identify all nodes in the cycle". Red on base d8f9ebe63:
// derivedCycles' graph (derivedNodes) held only derived PROGRAM cells and declarations' derived OWN
// values, so a cycle among a component declaration's fields — child field ↔ child field (cy02), an
// attribute default ↔ a child field (cy03) — compiled clean, for both spellings, and every run threw
// "Maximum call stack size exceeded" at the mount.
//
// Built (analyze.scrml derivedNodes / derivedCycles / memberNode / fieldAtReads): each DERIVED field of a
// component declaration — a child field, or an attribute whose default reads a cell — is a node, one per
// declaration field. Edges: a bare sibling read (as sibCellReads resolves it), a `@card.f` read, a bare
// read of the field's own name, and `@other.f` (the other declaration's shared instance's field). A
// locked (non-`let`) field whose initializer reads its own name bare is a node too, with that self-edge
// (r1, #2155 review F1: its only read is itself, so it is not derived; a shadowed name is no read). A
// SEEDED (`let`) field is no node — it reads once, so a cycle through it is no derived cycle and still
// stops at run time with the runtime's "reads itself … while it is being computed" (cy04 / cy05 / the
// self-referencing `let`, unchanged). Every case runs on the shipping path (scripts/scrml-boot.ts
// compileSource; values through the conformance runner's runBootstrapArtifact, happy-dom).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-derived-cycle-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function compile(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  return compileSource(file);
}
async function errors(src) {
  const res = await compile(src);
  return res.diagnostics.filter((d) => d.severity === "error");
}
// the text of `#o` after the load and after each click of `button.open`
async function steps(src, clicks) {
  const res = await compile(src);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  const seen = [];
  for (let i = 0; i <= clicks; i++) {
    const input = [];
    for (let k = 0; k < i; k++) input.push({ click: "button.open" });
    const run = await runBootstrapArtifact(res.client.html, res.client.js, input, {}, [], undefined);
    seen.push(String(run.body.querySelector("#o")?.textContent ?? "<none>").replace(/\s+/g, ""));
  }
  return seen;
}
// a program that compiles and stops at the mount: the thrown message
async function mountThrow(src) {
  const res = await compile(src);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  try {
    await runBootstrapArtifact(res.client.html, res.client.js, [], {}, [], undefined);
  } catch (e) {
    return String(e?.message ?? e);
  }
  return "";
}
async function cycle(src) {
  const es = await errors(src);
  expect(es.map((d) => d.code)).toEqual(["E-DERIVED-CIRCULAR-DEP"]);
  return es[0].message;
}

const P = (body) => `<program>\n${body}\n</program>\n`;

// cy02: two child fields that read each other, both derived (each reads the `let` z or the other)
const CY02 = (a, b) => P(`<card t:string="c">
  let <z:int=0/>
  <a:int=(${a})/>
  <b:int=(${b})/>
</> renders <span><button class="open" onclick=(@card.z = @card.z + 1)>w</button>\${a}</span>
<main id="o"><card/></main>`);

// cy03: an attribute default and a child field that read each other; the use takes the default
const CY03 = (x, y) => P(`<card t:string="c" x:int=(${x})>
  <y:int=(${y})/>
</> renders <span>\${y}</span>
<main id="o"><card/></main>`);

describe("a derived cycle among a component declaration's fields is E-DERIVED-CIRCULAR-DEP (§6.6.10)", () => {
  test("cy02 child field ↔ child field, bare spelling (base: compiled, stack overflow at mount)", async () => {
    const m = await cycle(CY02("b + z", "a + 1"));
    expect(m).toContain("`@card.a` is derived from itself: @card.a → @card.b → @card.a");
  }, 240000);
  test("cy02 child field ↔ child field, `@card.f` spelling", async () => {
    const m = await cycle(CY02("@card.b + @card.z", "@card.a + 1"));
    expect(m).toContain("@card.a → @card.b → @card.a");
  }, 240000);
  test("cy03 attribute default ↔ child field, bare spelling", async () => {
    const m = await cycle(CY03("y + 1", "x"));
    expect(m).toContain("`@card.x` is derived from itself: @card.x → @card.y → @card.x");
  }, 240000);
  test("cy03 attribute default ↔ child field, `@card.f` spelling", async () => {
    const m = await cycle(CY03("@card.y + 1", "@card.x"));
    expect(m).toContain("@card.x → @card.y → @card.x");
  }, 240000);
  test("a three-field cycle names every node, in order", async () => {
    const m = await cycle(P(`<card t:string="c">
  let <z:int=0/>
  <a:int=(b + z)/>
  <b:int=(@card.c + 1)/>
  <c:int=(a * 2)/>
</> renders <span>\${a}</span>
<main id="o"><card/></main>`));
    expect(m).toContain("@card.a → @card.b → @card.c → @card.a");
  }, 240000);
  test("a derived field reading its own name is a one-node cycle, both spellings", async () => {
    for (const r of ["a + z", "@card.a + z"]) {
      const m = await cycle(P(`<card t:string="c">
  let <z:int=0/>
  <a:int=(${r})/>
</> renders <span>\${a}</span>
<main id="o"><card/></main>`));
      expect(m).toContain("`@card.a` is derived from itself: @card.a → @card.a");
    }
  }, 240000);
  // r1 (#2155 review F1): a field whose ONLY read is its own name reads no sibling cell (sibCellReads
  // leaves the own name out), so it is locked, not derived — on dfaa980b6 these compiled and every run
  // threw "Maximum call stack size exceeded" (probes g01 / f14 / g03), while the `@card.f` spelling was
  // refused. A locked field reading its own name bare is now a node with a self-edge (derivedNodes).
  test("a non-`let` child field whose only read is its own name is a one-node cycle, both spellings: locked as `a + 1`, derived as `@card.a + 1` (g01 / g04)", async () => {
    for (const r of ["a + 1", "@card.a + 1"]) {
      const m = await cycle(P(`<card t:string="c">
  <a:int=(${r})/>
</> renders <span>\${a}</span>
<main id="o"><card/></main>`));
      expect(m).toContain("`@card.a` is derived from itself: @card.a → @card.a");
    }
  }, 240000);
  test("an attribute default whose only read is its own name is a one-node cycle, both spellings, whether the use takes or sets it (f14 / g03)", async () => {
    for (const r of ["x + 1", "@card.x + 1"]) {
      for (const [kid, use] of [["let <z:int=0/>", "<card/>"], ["<y:int=(x * 2)/>", "<card/>"], ["<y:int=(x * 2)/>", "<card x=(4)/>"]]) {
        const m = await cycle(P(`<card t:string="c" x:int=(${r})>
  ${kid}
</> renders <span>\${x}</span>
<main id="o">${use}</main>`));
        expect(m).toContain("`@card.x` is derived from itself: @card.x → @card.x");
      }
    }
  }, 240000);
  test("two attribute defaults that read each other", async () => {
    const m = await cycle(P(`<card t:string="c" x:int=(w + z) w:int=(x + 1)>
  let <z:int=0/>
</> renders <span>\${x}</span>
<main id="o"><card/></main>`));
    expect(m).toContain("@card.x → @card.w → @card.x");
  }, 240000);
  test("across two declarations' shared instances (`@pane.b` ↔ `@card.a`)", async () => {
    const m = await cycle(P(`<card t:string="c">
  let <z:int=0/>
  <a:int=(@pane.b + z)/>
</> renders <span>\${a}</span>
<pane t:string="p">
  <b:int=(@card.a + 1)/>
</> renders <span>\${b}</span>
<main id="o"><card/></main>`));
    expect(m).toContain("@card.a → @pane.b → @card.a");
  }, 240000);
  test("an attribute default in a cycle is refused at the declaration even where every use sets it (the default is the declaration's)", async () => {
    const m = await cycle(P(`<card t:string="c" x:int=(y + 1)>
  let <z:int=0/>
  <y:int=(x + z)/>
</> renders <span>\${y}</span>
<main id="o"><card x=(3)/></main>`));
    expect(m).toContain("@card.x → @card.y → @card.x");
  }, 240000);
});

describe("controls: no false cycle", () => {
  test("a non-cyclic chain of derived fields compiles and follows its cell, both spellings", async () => {
    for (const [a, b] of [["b + z", "z + 1"], ["@card.b + @card.z", "@card.z + 1"]]) {
      expect(await steps(P(`<card t:string="c">
  let <z:int=0/>
  <a:int=(${a})/>
  <b:int=(${b})/>
</> renders <span><button class="open" onclick=(@card.z = @card.z + 1)>w</button>\${a}/\${b}</span>
<main id="o"><card/></main>`), 2)).toEqual(["w1/1", "w3/2", "w5/3"]);
    }
  }, 240000);
  test("same-named fields of two declarations that read each other's names do not make a cycle, both spellings", async () => {
    for (const [ca, pb] of [["b + z", "a + z"], ["@card.b + @card.z", "@pane.a + @pane.z"]]) {
      expect(await steps(P(`<card t:string="c">
  let <z:int=0/>
  <a:int=(${ca})/>
  <b:int=(z + 1)/>
</> renders <span><button class="open" onclick=(@card.z = @card.z + 1)>w</button>\${a}/\${b}</span>
<pane t:string="p">
  let <z:int=0/>
  <b:int=(${pb})/>
  <a:int=(z + 2)/>
</> renders <span>\${a}/\${b}</span>
<main id="o"><card/><pane/></main>`), 1)).toEqual(["w1/12/2", "w3/22/2"]);
    }
  }, 240000);
  test("a self-referencing seeded `let` compiles and still stops at run time, both spellings", async () => {
    for (const r of ["a + 1", "@card.a + 1"]) {
      const src = P(`<card t:string="c">
  let <a:int=(${r})/>
</> renders <span>\${a}</span>
<main id="o"><card/></main>`);
      expect(await mountThrow(src)).toContain("reads itself, directly or through another cell's initializer, while it is being computed");
    }
  }, 240000);
  test("a field whose own name is shadowed by a match arm's binder does not read itself: no cycle, it renders (locked and derived)", async () => {
    for (const k of ["", "let "]) {
      expect(await steps(P(`\${ type R:enum = { P(n: int), Q } }
<card t:string="c">
  ${k}<k:R=(R.P(2))/>
  <a:int=(match k { .P(a) :> a + 1, .Q :> 0 })/>
</> renders <span>\${a}</span>
<main id="o"><card/></main>`), 0)).toEqual(["3"]);
    }
  }, 240000);
  test("a cycle broken by a `let` field (cy04 / cy05) is no derived cycle: it compiles and stops at run time", async () => {
    for (const [a, b] of [["b + o", "a + 1"], ["@card.b + @card.o", "@card.a + 1"]]) {
      const src = P(`<card t:string="c">
  let <o:int=0/>
  <a:int=(${a})/>
  let <b:int=(${b})/>
</> renders <span>\${a}/\${b}</span>
<main id="o"><card/></main>`);
      expect(await mountThrow(src)).toContain("reads itself, directly or through another cell's initializer, while it is being computed");
    }
  }, 240000);
  test("a constant attribute default read by a derived child field: no cycle, the use's value applies", async () => {
    expect(await steps(P(`<card t:string="c" x:int=(3)>
  <y:int=(x + 1)/>
</> renders <span>\${y}</span>
<main id="o"><card/><card x=(5)/></main>`), 0)).toEqual(["46"]);
  }, 240000);
});
