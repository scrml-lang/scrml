// bare-sibling-derived-s483.test.js — lane s483-bare-sibling-derived (gap g-boot-bare-sibling-read-not-derived-s483).
//
// SPEC §66.9 rule 3: "A locked declaration whose initializer reads cells is DERIVED"; §66.5.2: inside a
// declaration, its attributes and child fields are bare read-only names of the current instance. So
// `<cs:Ph=(o ? Ph.B : Ph.A)>` (a bare read of the sibling `let <o/>`) reads a cell exactly as
// `(@card.o ? Ph.B : Ph.A)` does. Red on base e1c1fd1f2: the field mode came from valueReads → exprReads,
// which collects only `@name` reads, so the bare spelling was LOCKED — a graph field so initialized was
// seeded once and never followed the cell (probe h11: Chromium "opencend", a click changed nothing, while
// the `@card.o` spelling, h18, opened one level per click); a write to such a field was E-WRITE-NOT-GRANTED
// (or E-ENGINE-INVALID-TRANSITION on a graph) where the `@` spelling is E-DERIVED-WRITE; and §6.15 A3
// (E-DERIVED-READS-UNTRACKED) did not apply to it.
//
// Built (analyze.scrml sibCellReads / bareSibReads): a bare name read in a field's initializer (an
// attribute's default, a child field's initializer) that the binder resolves to a SIBLING field — not to a
// nearer lambda / block / arm / loop / `given` binder or an `import:host` binding — counts as a cell read
// when that sibling is a cell (an attribute — its value is the use's, live or not, §66.9 rule 8 — a grant,
// a graph, derived, seeded; to a fixed point). A child-field CONSTANT is not a cell: reading it leaves the
// field locked. Every case runs on the shipping path (scripts/scrml-boot.ts
// compileSource; values through the conformance runner's runBootstrapArtifact, happy-dom). Chromium:
// compiler/tests/browser/bare-sibling-derived-chromium-s483.browser.test.js.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-bare-sibling-")); });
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
async function codes(src) {
  return (await errors(src)).map((d) => d.code);
}
// the text of `#o` after each step: the load, then each click of `sel`
async function steps(src, sel, clicks) {
  const res = await compile(src);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  const seen = [];
  for (let i = 0; i <= clicks; i++) {
    const input = [];
    for (let k = 0; k < i; k++) input.push({ click: sel });
    const run = await runBootstrapArtifact(res.client.html, res.client.js, input, {}, [], undefined);
    seen.push(String(run.body.querySelector("#o")?.textContent ?? "<none>").replace(/\s+/g, ""));
  }
  return seen;
}

const PH = `\${ type Ph:enum = { A, B } }`;
const P = (body) => `<program>\n${PH}\n${body}\n</program>\n`;

// h11 / h18: the graph field `cs` of a new `<card>` in `ph`'s `.B` arm, initialized from card's own `o`
const STATE_ARM = (read) => P(`<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><card/></div></>
</>
<card t:string="c">
  let <o:boolean=false/>
  <cs:Ph=(${read} ? Ph.B : Ph.A)>
    <A><b>c</b></>
    <B><i>[<*ph/>]</i></>
  </>
</> renders <span><button class="open" onclick=(@card.o = true)>open</button><*cs/></span>
<main id="o"><*ph/></main>`);

describe("a graph field initialized from a sibling cell follows it, bare or `@` (h11 / h18)", () => {
  test("h11 (bare `o`) opens one level per click, as h18 (`@card.o`) does (base h11: stale \"openc\")", async () => {
    expect(await steps(STATE_ARM("o"), "button.open", 1)).toEqual(["openc", "open[openc]"]);
    expect(await steps(STATE_ARM("@card.o"), "button.open", 1)).toEqual(["openc", "open[openc]"]);
  }, 240000);
});

// a field `v` / graph `cs` / tape `xs` whose initializer reads card's own `let` cell, and a write to it
const WRITE = (field, write, show) => P(`<card t:string="c">
  let <n:int=0/>
  let <o:boolean=false/>
${field}
</> renders <span><button id="w" onclick=(${write})>w</button>${show}</span>
<main id="o"><card/></main>`);

describe("a write to a field derived by a bare sibling read is refused as the `@` spelling's is (§66.9 rule 5, §6.6.18)", () => {
  test("a plain field: E-DERIVED-WRITE, naming the read (base bare: E-WRITE-NOT-GRANTED)", async () => {
    for (const r of ["n", "@card.n"]) {
      const es = await errors(WRITE(`  <v:int=(${r} + 1)/>`, `@card.v = 3`, `\${v}`));
      expect([r, es.map((d) => d.code)]).toEqual([r, ["E-DERIVED-WRITE"]]);
      expect(es[0].message).toContain("`v` is derived (a locked declaration whose initializer reads `@card");
    }
    const bare = await errors(WRITE(`  <v:int=(n + 1)/>`, `@card.v = 3`, `\${v}`));
    expect(bare[0].message).toContain("reads `@card.n`");
  }, 240000);

  test("a graph field: E-DERIVED-WRITE (base bare: E-ENGINE-INVALID-TRANSITION — it was a locked graph)", async () => {
    const g = (r) => WRITE(`  <cs:Ph=(${r} ? Ph.B : Ph.A)>\n    <A><b>a</b></>\n    <B><b>b</b></>\n  </>`, `@card.cs = .B`, `<*cs/>`);
    expect(await codes(g("o"))).toEqual(["E-DERIVED-WRITE"]);
    expect(await codes(g("@card.o"))).toEqual(["E-DERIVED-WRITE"]);
  }, 240000);

  test("an in-place edit of a tape: E-DERIVED-VALUE-MUTATE (base bare: E-WRITE-NOT-GRANTED)", async () => {
    const t = (r) => WRITE(`  <xs:int[]=(${r} > 0 ? [1] : [2])/>`, `@card.xs[0] = 5`, `\${xs.length}`);
    expect(await codes(t("n"))).toEqual(["E-DERIVED-VALUE-MUTATE"]);
    expect(await codes(t("@card.n"))).toEqual(["E-DERIVED-VALUE-MUTATE"]);
  }, 240000);

  test("a `rule=` on a state-child of such a graph: E-DERIVED-ENGINE-NO-RULES, \"of a derived value\" (base bare: accepted)", async () => {
    for (const r of ["o", "@card.o"]) {
      const es = await errors(WRITE(`  <cs:Ph=(${r} ? Ph.B : Ph.A)>\n    <A rule=.B><b>a</b></>\n    <B rule=.A><b>b</b></>\n  </>`, `@card.n = 1`, `<*cs/>`));
      expect([r, es.map((d) => d.code)]).toEqual([r, ["E-DERIVED-ENGINE-NO-RULES", "E-DERIVED-ENGINE-NO-RULES"]]);
      expect(es[0].message).toContain("of a derived value");
    }
  }, 240000);

  test("a `let` graph seeded from a bare sibling cell stays writable along its rules", async () => {
    const src = P(`<card t:string="c">
  let <o:boolean=true/>
  let <cs:Ph=(o ? Ph.B : Ph.A)>
    <A rule=.B><b>a</b></>
    <B rule=.A><b>b</b></>
  </>
</> renders <span><button id="w" onclick=(@card.cs = .A)>w</button><*cs/></span>
<main id="o"><card/></main>`);
    expect(await steps(src, "#w", 1)).toEqual(["wb", "wa"]);
  }, 240000);
});

describe("§6.15 A3 applies to a formula derived by a bare sibling read", () => {
  test("E-DERIVED-READS-UNTRACKED, bare and `@` alike (base bare: compiled)", async () => {
    const src = (r) => P(`\${ let n: int = 1; }
<card t:string="c">
  let <s:int=100/>
  <dd:int=(${r} + n)/>
</> renders <span>\${dd}</span>
\${ n = 10; }
<main id="o"><card/></main>`);
    for (const r of ["s", "@card.s"]) {
      const es = await errors(src(r));
      expect([r, es.map((d) => d.code)]).toEqual([r, ["E-DERIVED-READS-UNTRACKED"]]);
      expect(es[0].message).toContain("the formula of derived `@card.dd` reads `n`");
    }
  }, 240000);
});

// an attribute default reading card's own `let` (bare or `@`), and a graph field reading the attribute bare
const ATTR = (read) => P(`<card t:string="c" sh:boolean=(${read})>
  let <o:boolean=false/>
  <cs:Ph=(sh ? Ph.B : Ph.A)>
    <A><b>a</b></>
    <B><b>b</b></>
  </>
</> renders <span><button id="w" onclick=(@card.o = true)>w</button><*cs/></span>
<main id="o"><card/></main>`);

describe("an attribute default reading a sibling cell bare is derived, as `(@card.o)` is", () => {
  test("a graph field reading such an attribute follows the cell, both spellings (base: stale \"wa\" for both)", async () => {
    expect(await steps(ATTR("o"), "#w", 1)).toEqual(["wa", "wb"]);
    expect(await steps(ATTR("@card.o"), "#w", 1)).toEqual(["wa", "wb"]);
  }, 240000);
});

// us01: an attribute with a constant default, given a LIVE value at the use (§66.9 rule 8: derived for
// that instance); a graph field reads it bare or as `@card.sh`
const USE_LIVE = (read) => P(`let <flag:boolean=false/>
<card t:string="c" sh:boolean=false>
  <cs:Ph=(${read} ? Ph.B : Ph.A)>
    <A><b>a</b></>
    <B><b>b</b></>
  </>
</> renders <span><*cs/></span>
<main id="o"><button id="w" onclick=(@flag = true)>w</button><card sh=(@flag)/></main>`);

describe("an attribute is a cell to the fields that read it — the use may give it a live value", () => {
  test("us01: a graph field reading `sh` bare follows `<card sh=(@flag)/>`, as `@card.sh` does (base bare: stale \"wa\")", async () => {
    expect(await steps(USE_LIVE("sh"), "#w", 1)).toEqual(["wa", "wb"]);
    expect(await steps(USE_LIVE("@card.sh"), "#w", 1)).toEqual(["wa", "wb"]);
  }, 240000);

  test("so a `rule=` under a graph reading an attribute is E-DERIVED-ENGINE-NO-RULES, both spellings (base bare: accepted)", async () => {
    const src = (read) => P(`<card t:string="c" sh:boolean=false>
  <cs:Ph=(${read} ? Ph.B : Ph.A)>
    <A rule=.B><b>a</b></>
    <B rule=.A><b>b</b></>
  </>
</> renders <span><*cs/></span>
<main id="o"><card/></main>`);
    for (const r of ["sh", "@card.sh"]) {
      expect([r, await codes(src(r))]).toEqual([r, ["E-DERIVED-ENGINE-NO-RULES", "E-DERIVED-ENGINE-NO-RULES"]]);
    }
  }, 240000);
});

// controls: a bare name that is NOT a sibling-cell read leaves the field locked — a graph with `rule=`
// state-children compiles and its transition is writable
const LOCKED = (pre, field, read) => P(`${pre}<card t:string="c">
${field}  <cs:Ph=(${read} ? Ph.B : Ph.A)>
    <A rule=.B><b>a</b></>
    <B rule=.A><b>b</b></>
  </>
</> renders <span><button id="w" onclick=(@card.cs = .B)>w</button><*cs/></span>
<main id="o"><card/></main>`);

describe("controls: what is not a bare read of a sibling cell stays locked", () => {
  test("a sibling CONSTANT (locked, no grant, reads no cell)", async () => {
    expect(await steps(LOCKED("", "  <k:boolean=false/>\n", "k"), "#w", 1)).toEqual(["wa", "wb"]);
  }, 240000);

  test("a file-scope `const` (not a field)", async () => {
    expect(await steps(LOCKED("${ const K = false; }\n", "", "K"), "#w", 1)).toEqual(["wa", "wb"]);
  }, 240000);

  // A call already makes a locked initializer derived (valueReads: "a call counts as reading cells"), so a
  // lambda's scope shows in what the E-DERIVED-WRITE message says the field READS: the sibling only when the
  // lambda reads it outside its own parameter.
  test("a name shadowed by a lambda parameter (`(o) => o` reads the parameter) is no read of the sibling `let` cell `o`", async () => {
    const src = (lam) => P(`<card t:string="c">
  let <o:boolean=true/>
  <v:boolean=([false].some(${lam}))/>
</> renders <span><button id="w" onclick=(@card.v = true)>w</button>\${v}</span>
<main id="o"><card/></main>`);
    const shadowed = await errors(src("(o) => o"));
    expect(shadowed.map((d) => d.code)).toEqual(["E-DERIVED-WRITE"]);
    expect(shadowed[0].message).toContain("calls a function");
    expect(shadowed[0].message).not.toContain("@card.o");
    const free = await errors(src("(x) => o"));
    expect(free.map((d) => d.code)).toEqual(["E-DERIVED-WRITE"]);
    expect(free[0].message).toContain("reads `@card.o`");
  }, 240000);

  test("a name of ANOTHER declaration's cell field is no sibling — unresolved here (E-SCOPE-001, as on base)", async () => {
    expect(await codes(P(`<other t:string="x">
  let <o:boolean=false/>
</>
<card t:string="c">
  <cs:Ph=(o ? Ph.B : Ph.A)>
    <A rule=.B><b>a</b></>
    <B rule=.A><b>b</b></>
  </>
</> renders <span><*cs/></span>
<main id="o"><card/></main>`))).toEqual(["E-SCOPE-001"]);
  }, 240000);
});
