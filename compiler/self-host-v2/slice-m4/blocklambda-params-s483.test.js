// blocklambda-params-s483.test.js — lane s483-blocklambda-params.
//
// A block-bodied lambda's parameters (`x => { … }`, `(x: int) => { … }`, `function (x: int) { … }`) bind
// their names exactly as an expression lambda's (`x => …`) do: §7.2 — both are JavaScript arrow / function
// expressions, whose parameters are the names nearest their body. ast.scrml declared
// `BlockLambda(params: string[])` but the parser has always built AParam records there (parseLambda's
// bareParams; parseTypedLambda / parseFnExpr's parseParamList), and analyze / meta / parse read them so
// (lambdaAParams, blockParams, aparamNames). One walk took the declaration at its word: analyze.scrml
// bareExprSibs bound `bound.concat(ps)` — records, not names — so `bound.indexOf("x")` never matched and a
// block-lambda parameter sharing a name with a sibling field, an enclosing field or a row binding was read
// as that outer name. Two consumers of that walk over-refused:
//   - #2155's field-cycle graph (derivedCycles, a bare read of a field's own name): `<a:int=(xs.map(a =>
//     { return a + 1; }).length)/>` was a false E-DERIVED-CIRCULAR-DEP "@card.a → @card.a" (it compiled,
//     and rendered 2, on d8f9ebe63 before #2155; the expression form `a => a + 1` compiled throughout);
//   - the §6.15 use-site judgement (useLiveReads → bareSibReads, #2150 r3): `[5].map(x => { return x +
//     clickB(); })[0]` over a non-`fn` `<host>` binding was E-VALUE-WRITE-UNPROVEN — `x` taken as a free
//     local — where the expression form is a constant seed the ruling does not judge (residue (2) of
//     g-boot-render-host-call-hang-s482).
// Fixed at the root: the declaration now says `params: AParam[]` (what every producer builds and every other
// consumer reads) and bareExprSibs binds paramNames(ps). Each case is a block / expression pair; a refusal
// stays wherever the lambda really reads the outer name. Red on main a91014ace: 4 of the 8 tests (the block
// forms of the cycle and use-site acceptances, the field-mode shadow — main named `@card.o` among the field's
// reads for the block form only — and the run of the accepted use-site values); their expression twins pass there.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";
import { loadM2, frontEnd } from "./harness.js";

let dir;
let mods;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-blocklambda-")); ({ mods } = loadM2()); }, { timeout: 300000 });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function compile(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  return compileSource(file);
}
async function codes(src) {
  return (await compile(src)).diagnostics.filter((d) => d.severity === "error").map((d) => d.code);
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
    expect(run.errors ?? []).toEqual([]);
    seen.push(String(run.body.querySelector("#o")?.textContent ?? "<none>").replace(/\s+/g, ""));
  }
  return seen;
}

// ---- the field-cycle graph (#2155): a parameter named like the field is no self-read -----------------------
const CYC = (lam) => `<program>
<card t:string="c">
  <xs:int[]=([1, 2])/>
  <a:int=(xs.map(${lam}).length)/>
</> renders <span>\${a}</span>
<main id="o"><card/></main>
</program>
`;

describe("a block-lambda parameter named like the field is not a read of the field (derived cycle, #2155)", () => {
  test("accepted and rendered, every lambda form (block, parenthesized, typed, function expression) as the expression form", async () => {
    for (const lam of ["a => a + 1", "a => { return a + 1; }", "(a) => { return a + 1; }", "(a: int) => { return a + 1; }", "(a: int) => a + 1", "function (a: int) { return a + 1; }"]) {
      expect(await codes(CYC(lam))).toEqual([]);
      expect(await steps(CYC(lam), 0)).toEqual(["2"]);
    }
  });

  test("still E-DERIVED-CIRCULAR-DEP: the lambda reads the field itself — directly, or after an inner lambda's same-named parameter ends", async () => {
    for (const lam of ["z => z + a", "z => { return z + a; }", "z => { const f = [1].map(a => { return a; })[0]; return f + a; }"]) {
      expect(await codes(CYC(lam))).toEqual(["E-DERIVED-CIRCULAR-DEP"]);
    }
  });
});

// ---- the field mode (#2149): a parameter named like a sibling cell does not make the field derived ---------
const FM = (lam, extra = "") => `<program>
<card t:string="c">
  let <o:int=1/>
  <a:int=([5].map(${lam})[0])/>
</> renders <span><button class="open" onclick=(@card.o = @card.o + 1)>open</button>\${a}-\${o}${extra}</span>
<main id="o"><card/></main>
</program>
`;
const WRITE_A = `<button class="w" onclick=(@card.a = 9)>w</button>`;

// A `.map(…)` call makes the field derived whatever it reads (§66.9: "a call counts as reading cells"), so the
// mode is Derived for both; what the shadow changes is the read set the field is judged and reported with.
async function writeMsg(src) {
  const res = await compile(src);
  return res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + ": " + d.message);
}

describe("a block-lambda parameter named like a sibling cell is not a read of the sibling (field mode, #2149)", () => {
  test("shadowed: the field's reads do not include `@card.o` (main named it for the block form only), and its value stays as the sibling changes", async () => {
    for (const lam of ["o => o + 1", "o => { return o + 1; }", "(o: int) => { return o + 1; }", "function (o: int) { return o + 1; }"]) {
      const m = await writeMsg(FM(lam, WRITE_A));
      expect(m.length).toBe(1);
      expect(m[0]).toStartWith("E-DERIVED-WRITE: ");
      expect(m[0]).not.toContain("`@card.o`");
      expect(await steps(FM(lam), 2)).toEqual(["open6-1", "open6-2", "open6-3"]);
    }
  });

  test("reading the real sibling: its reads include `@card.o`, and it follows the sibling", async () => {
    for (const lam of ["z => z + o", "z => { return z + o; }"]) {
      const m = await writeMsg(FM(lam, WRITE_A));
      expect(m.length).toBe(1);
      expect(m[0]).toStartWith("E-DERIVED-WRITE: ");
      expect(m[0]).toContain("reads `@card.o`");
      expect(await steps(FM(lam), 2)).toEqual(["open6-1", "open7-2", "open8-3"]);
    }
  });
});

// ---- a program derived formula: a parameter named like a program cell -----------------------------------
const PC = (lam) => `<program>
let <n:int=1/>
<d:int=([5].map(${lam})[0] + @n)/>
<button class="open" onclick=\${() => { @n = @n + 1; }}>open</button>
<main id="o">\${@d}</main>
</program>
`;

describe("a block-lambda parameter named like a program cell (or the derived cell itself) in a derived formula", () => {
  test("the parameter is the lambda's: compiled, and the formula follows `@n` only", async () => {
    for (const lam of ["n => n + 1", "n => { return n + 1; }", "function (n: int) { return n + 1; }", "d => d + 1", "d => { return d + 1; }"]) {
      expect(await codes(PC(lam))).toEqual([]);
      expect(await steps(PC(lam), 2)).toEqual(["7", "8", "9"]);
    }
  });
});

// ---- the §6.15 use-site judgement (#2150 r3 residue (2)) -----------------------------------------------
const HOST = `<host src="./glue.js">\n  clickB() -> int\n  fn twice(x: int) -> int\n</host>\n`;
const CARD = `<card t:int=0>\n</> renders <b id="o">\${t}</b>\n`;
const C = (body, pre = "", decl = CARD) => `${HOST}${decl}<program>\n${pre}\nlet <n:int=0/>\n${body}\n<p id="c">\${@n}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
const OUTER = (v) => CARD + `<outer s:int=0>\n</> renders <card t=(${v})/>\n`;
const KCARD = (f) => `<card t:int=0>\n    <k:int=3/>\n    <v:int=(${f})/>\n</> renders <b id="o">\${v}\${t}</b>\n`;
const fe = (src) => frontEnd(mods, [{ path: "app.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code);

describe("a use-site value over a non-`fn` `<host>` binding: a block-lambda parameter is the lambda's own (§6.15, #2150 r3)", () => {
  test("accepted — a constant seed, as the expression form: the parameter alone, and a parameter shadowing a live field / row binding", () => {
    for (const lam of ["x => x + clickB()", "x => { return x + clickB(); }", "x => { const y = x; return y + clickB(); }",
      "x => { const s = 2; return s + x + clickB(); }", "(x) => { return x + clickB(); }", "(x: int) => { return x + clickB(); }", "function (x: int) { return x + clickB(); }"]) {
      expect(fe(C(`<card t=([5].map(${lam})[0])/>`))).toEqual([]);
      expect(fe(C(`<outer s=(@n)/>`, "", OUTER(`[5].map(${lam})[0]`)))).toEqual([]);
    }
    for (const lam of ["s => s + clickB()", "s => { return s + clickB(); }", "(s: int) => { return s + clickB(); }", "function (s: int) { return s + clickB(); }", "x => { const s = x; return s + clickB(); }"]) {
      expect(fe(C(`<outer s=(@n)/>`, "", OUTER(`[5].map(${lam})[0]`)))).toEqual([]);
    }
    for (const lam of ["r => r + clickB()", "r => { return r + clickB(); }"]) {
      expect(fe(C(`<ul><each in=([1, 2]) as r><card t=([5].map(${lam})[0])/></each></ul>`))).toEqual([]);
    }
    for (const lam of ["k => k + clickB()", "k => { return k + clickB(); }"]) {
      expect(fe(C(`<card k=(@n)/>`, "", KCARD(`[5].map(${lam})[0]`)))).toEqual([]);
    }
  });

  test("still E-VALUE-WRITE-UNPROVEN — the lambda reads what changes: a live field, a cell, a row binding, a live sibling", () => {
    for (const lam of ["x => x + s + clickB()", "x => { return x + s + clickB(); }",
      "x => { const f = [1].map(s => { return s; })[0]; return f + s + clickB(); }"]) {
      expect(fe(C(`<outer s=(@n)/>`, "", OUTER(`[5].map(${lam})[0]`)))).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    }
    for (const lam of ["x => x + @n + clickB()", "x => { return x + @n + clickB(); }"]) {
      expect(fe(C(`<card t=([5].map(${lam})[0])/>`))).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    }
    for (const lam of ["x => x + r + clickB()", "x => { return x + r + clickB(); }"]) {
      expect(fe(C(`<ul><each in=([1, 2]) as r><card t=([5].map(${lam})[0])/></each></ul>`))).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    }
    for (const lam of ["x => x + k + clickB()", "x => { return x + k + clickB(); }"]) {
      expect(fe(C(`<card k=(@n)/>`, "", KCARD(`[5].map(${lam})[0]`)))).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    }
  });
});

describe("the newly accepted use-site values run (happy-dom), as the expression form: a constant seed", () => {
  test("`[5].map(x => { return x + clickB(); })[0]`, and the parameter shadowing a live field, render 6 and stay 6 as `@n` changes", async () => {
    writeFileSync(join(dir, "glue.js"), "export function clickB() { return 1; }\nexport function twice(x) { return 2 * x; }\n");
    for (const src of [C(`<card t=([5].map(x => { return x + clickB(); })[0])/>`), C(`<card t=([5].map(x => x + clickB())[0])/>`),
      C(`<outer s=(@n)/>`, "", OUTER(`[5].map(s => { return s + clickB(); })[0]`))]) {
      const res = await compile(src);
      expect(res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code)).toEqual([]);
      // the runner holds no host modules: the client's import of the glue is pointed at the file
      const js = String(res.client.js).split("./_scrml/host-src/0.js").join(join(dir, "glue.js"));
      const seen = [];
      for (let i = 0; i <= 2; i++) {
        const input = [];
        for (let k = 0; k < i; k++) input.push({ click: "#b" });
        const run = await runBootstrapArtifact(res.client.html, js, input, {}, [], undefined);
        expect(run.errors ?? []).toEqual([]);
        seen.push(String(run.body.querySelector("#o")?.textContent ?? "<none>").trim() + "/" + String(run.body.querySelector("#c")?.textContent ?? "").trim());
      }
      expect(seen).toEqual(["6/0", "6/1", "6/2"]);
    }
  });
});
