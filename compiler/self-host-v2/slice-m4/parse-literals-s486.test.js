// parse-literals-s486.test.js — lane s486-parse-literals: numeric-literal follow-ups from the
// #2227 review (lex.scrml scanNumber / malformedNumberWhy, parse.scrml numLitWhy).
//
// Governing text. §7.2: "All JavaScript that is valid in a Bun execution context is valid inside
// `${ }`, except the constructs §7.2.1 excludes" — §7.2.1 excludes no literal form, and its
// normative text counts "an attribute-value expression" as logic. A Bun module is strict code.
// ECMAScript (NumericLiteral): "The SourceCharacter immediately following a NumericLiteral must
// not be an IdentifierStart or DecimalDigit"; LegacyOctalIntegerLiteral and
// NonOctalDecimalIntegerLiteral are refused in strict code.
//
// 1. (review item 4) A malformed literal — `0b2`, `1_`, `0x`, `1e`, `1e+` — is ONE `.Unknown`
//    token over its whole run, refused once, at the literal, by a named E-PARSE-EXPR ("… is not a
//    numeric literal: <why>"). Red on base: refused only through follow-on errors (`0` then the
//    name `b2`: E-STMT-MISSING-SEMICOLON + E-SCOPE-001 …).
// 2. (review NIT-1) A number followed directly by a name (`1is given`, `0b1is given`, `1_0x`) is
//    refused the same way. Red on base: `const b: boolean = 1is given;` compiled.
// 3. (review LOW-2) A `0` followed by a digit (`017`, `08`, `00`, `007`) is refused: strict
//    JavaScript refuses it, and the bootstrap emitted it as decimal (`017` -> 17; sloppy JS reads
//    15). Red on base: compiled.
// 4. (review NIT-2) signed exponents `1E-3`, `1e+3`, `0.1e-5` (mutant M1: `sgn == 45` dropped).
// 5. (review NIT-3) a value-position `{ match … given …; 4 }` (mutant M2: guardMatchBrace's `}`
//    check dropped).

import { describe, test, expect, beforeAll, afterAll, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";
import { compileSource } from "../../../scripts/scrml-boot.ts";

let mods;
let dir;
beforeAll(() => {
  ({ mods } = loadM2());
  warmLoadProgram();
  dir = mkdtempSync(join(tmpdir(), "s486-parse-literals-"));
}, { timeout: 120000 });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
afterEach(() => expectNoPageErrors());

const run = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  return { ...r, diags: r.diags.filter((d) => d.code !== "E-DG-002") };
};
const codes = (src) => run(src).diags.map((d) => d.code);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const $ = (sel) => document.querySelector(sel);

const kindOf = (k) => (typeof k === "object" && k !== null ? k.variant : k);
const toks = (src) => mods.lex.lexFrom(src, 0, mods.lex.LexStop?.Balanced ?? { variant: "Balanced" }).tokens
  .filter((t) => kindOf(t.kind) !== "Eof").map((t) => [kindOf(t.kind), t.text]);

let n = 0;
async function compiled(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  return compileSource(file);
}

const prog = (fns, extra = "") => `<program>
    let <msg:string="none"/>
${fns}
    <main>
        <button id="go" onclick=go()>go</button>
        <p id="m">\${@msg}</p>
${extra}
    </main>
</program>
`;
const decl = (ty, v) => prog(`    function go() { const x: ${ty} = ${v}; @msg = \`\${x}\`; }`);
// where the literal stands in decl(): its offset in the source
const at = (ty, v) => decl(ty, v).indexOf(`= ${v};`) + 2;

// exactly one error, the named literal refusal, at the literal
// s488-rulings-a (Q5): a BigInt literal's refusal is E-BIGINT-NOT-IN-SCRML (§7.2.1), every other
// malformed literal's E-PARSE-EXPR
function refusedOnce(ty, v, lit, why, code = "E-PARSE-EXPR") {
  const src = decl(ty, v);
  const es = errs(src);
  expect(es.map((d) => d.code), v).toEqual([code]);
  expect(es[0].message, v).toContain("`" + lit + "` is not a numeric literal");
  expect(es[0].message, v).toContain(why);
  expect(es[0].span.start, v).toBe(at(ty, v));
}

describe("review item 4 — a malformed literal: one token, one named refusal at the literal", () => {
  test("the lexer: the whole run is one `.Unknown` token", () => {
    expect(toks("0b2")).toEqual([["Unknown", "0b2"]]);
    expect(toks("0x")).toEqual([["Unknown", "0x"]]);
    expect(toks("1_")).toEqual([["Unknown", "1_"]]);
    expect(toks("1e")).toEqual([["Unknown", "1e"]]);
    expect(toks("1e+ 2").map((t) => t[1])).toEqual(["1e+", "2"]);
    expect(toks("0x1G")).toEqual([["Unknown", "0x1G"]]);
    // a sign after a hex digit `e` is an operator: `0x1e+1` is 0x1e + 1
    expect(toks("0x1e+1").map((t) => t[0])).toEqual(["NumberLit", "Plus", "NumberLit"]);
  });

  test("`0b2` / `0x` / `1_` / `1e` / `1e+`: E-PARSE-EXPR alone, named, at the literal", () => {
    refusedOnce("number", "0b2", "0b2", "the prefix `0b` needs binary digits");
    refusedOnce("number", "0o8", "0o8", "the prefix `0o` needs octal digits");
    refusedOnce("number", "0x", "0x", "the prefix `0x` needs hexadecimal digits");
    refusedOnce("number", "1_", "1_", "a `_` digit separator stands only between two digits");
    refusedOnce("number", "0b1_", "0b1_", "a `_` digit separator");
    refusedOnce("number", "1__0", "1__0", "a `_` digit separator");
    refusedOnce("number", "1e", "1e", "an exponent needs digits after its `e`");
    refusedOnce("number", "1E+", "1E+", "an exponent needs digits after its `E`");
    refusedOnce("number", "1e_5", "1e_5", "an exponent needs digits");
    refusedOnce("number", "0x1G", "0x1G", "`0x1` is followed directly by `G`");
  });

  test("every malformed form is still refused (never read as another number)", () => {
    for (const v of ["1_", "1__0", "0_1", "0b2", "0o8", "0b", "0x", "0x_1", "1_.5", "1._5", "1e_5", "0b1_", "1e", "1e+", "0x1__0", "0b1_2"]) {
      expect(errs(decl("number", v)).length, v).toBeGreaterThan(0);
    }
  });

  test("in an array, a ternary branch, a cell initialiser and markup `${}`: the same one refusal", () => {
    const one = (src) => errs(src).filter((d) => /is not a numeric literal/.test(d.message)).length;
    expect(one(prog(`    function go() { const xs: number[] = [1e, 2]; @msg = \`\${xs.length}\`; }`))).toBe(1);
    expect(one(prog(`    function go() { const x: int = 1 > 0 ? 0x : 2; @msg = \`\${x}\`; }`))).toBe(1);
    expect(one(prog(`    let <w:int=0b/>\n    function go() { @msg = \`\${@w}\`; }`))).toBe(1);
    expect(one(prog(`    function go() { }`, `        <p>\${1_}</p>`))).toBe(1);
  });

  test("a literal match arm: refused at the literal, not as a missing pattern", () => {
    const src = prog(`    function go() {
        const x: int = 1;
        @msg = match x { 0x :> "a", 1 | 0b2 :> "b", else :> "c" };
    }`);
    const es = errs(src);
    expect(es.filter((d) => /is not a numeric literal/.test(d.message)).map((d) => d.message.slice(0, 6))).toEqual(["`0x` i", "`0b2` "]);
    expect(es.map((d) => d.code)).not.toContain("E-PARSE-ARM");
  });
});

describe("review NIT-1 — a number followed directly by a name is refused", () => {
  test("the lexer: one token", () => {
    expect(toks("1is")).toEqual([["Unknown", "1is"]]);
    expect(toks("0b1is")).toEqual([["Unknown", "0b1is"]]);
    expect(toks("1_0x")).toEqual([["Unknown", "1_0x"]]);
    expect(toks("5px")).toEqual([["Unknown", "5px"]]);
    // a space, an operator or a range glyph still separates
    expect(toks("1 is").map((t) => t[0])).toEqual(["NumberLit", "Keyword"]);
    expect(toks("0..n").map((t) => t[0])).toEqual(["NumberLit", "DotDot", "Ident"]);
  });

  test("`1is given` / `0b1is given`: refused at the literal (red on base: `1is given` compiled)", () => {
    for (const v of ["1is given", "0b1is given"]) {
      const es = errs(decl("boolean", v));
      const lit = v.split(" ")[0];
      const named = es.filter((d) => d.message.includes("`" + lit + "` is not a numeric literal"));
      expect(named.length, v).toBe(1);
      expect(named[0].message).toContain("is followed directly by `is`");
      expect(named[0].span.start).toBe(at("boolean", v));
    }
  });

  test("a BigInt literal `10n` stays refused, by name, under E-BIGINT-NOT-IN-SCRML (§7.2.1, S488 Q5); `1.5n` is no BigInt literal", () => {
    refusedOnce("int", "10n", "10n", "a BigInt literal (`10n`) is not in scrml", "E-BIGINT-NOT-IN-SCRML");
    refusedOnce("int", "0xFn", "0xFn", "a BigInt literal (`0xFn`)", "E-BIGINT-NOT-IN-SCRML");
    refusedOnce("number", "1.5n", "1.5n", "`1.5` is followed directly by `n`");
  });

  test("`1_0x`, `5.toFixed`: refused at the literal", () => {
    refusedOnce("int", "1_0x", "1_0x", "`1_0` is followed directly by `x`");
    const es = errs(decl("string", "5.toFixed(1)"));
    expect(es[0].code).toBe("E-PARSE-EXPR");
    expect(es[0].message).toContain("`5.toFixed` is not a numeric literal");
  });

  test("the well-formed neighbours still compile", () => {
    for (const [ty, v] of [["boolean", "1 is given"], ["int", "1_0 + 1"], ["number", "0e5"], ["number", "5. + 1"]]) {
      expect(errs(decl(ty, v)).map((d) => d.code), v).toEqual([]);
    }
  });
});

describe("review LOW-2 — a `0` followed by a digit (legacy octal-like) is refused", () => {
  test("the lexer: one `.Unknown` token", () => {
    expect(toks("017")).toEqual([["Unknown", "017"]]);
    expect(toks("08")).toEqual([["Unknown", "08"]]);
    expect(toks("00")).toEqual([["Unknown", "00"]]);
    expect(toks("09.5")).toEqual([["Unknown", "09.5"]]);
  });

  test("`017` / `08` / `09` / `00` / `007`: E-PARSE-EXPR alone, naming the fix (red on base: compiled, `017` as 17)", () => {
    refusedOnce("int", "017", "017", "write `17` (or `0o…` for an octal value)");
    refusedOnce("int", "08", "08", "write `8`");
    refusedOnce("int", "09", "09", "a `0` followed by a digit is a legacy octal-like literal");
    refusedOnce("int", "00", "00", "write `0`");
    refusedOnce("int", "007", "007", "write `7`");
    refusedOnce("number", "09.5", "09.5", "write `9.5`");
  });

  test("a lone `0` and every prefixed or fractional zero still compile", () => {
    for (const [ty, v] of [["int", "0"], ["number", "0.5"], ["number", "0e0"], ["int", "0x0"], ["int", "0b0"], ["int", "0o17"], ["int", "-0"]]) {
      expect(errs(decl(ty, v)).map((d) => d.code), v).toEqual([]);
    }
  });

  test("in a range and a match arm", () => {
    const one = (src) => errs(src).filter((d) => /legacy octal-like/.test(d.message)).length;
    expect(one(prog(`    function go() { for (i of 0..07) { @msg = \`\${i}\`; } }`))).toBe(1);
    expect(one(prog(`    function go() { const x: int = 1; @msg = match x { 017 :> "a", -08 :> "b", else :> "c" }; }`))).toBe(2);
  });

  test("`<program trusted-proxies=07>` keeps its own code too (§40.2 E-MW-009: \"a leading zero such as `07`\")", () => {
    const es = errs(`<program trusted-proxies=07>\n    <p>hi</p>\n</program>\n`).map((d) => d.code);
    expect(es).toContain("E-MW-009");
  });
});

describe("review NIT-2 — signed exponents (mutant M1)", () => {
  test("the lexer: one token each", () => {
    expect(toks("1E-3")).toEqual([["NumberLit", "1E-3"]]);
    expect(toks("1e+3")).toEqual([["NumberLit", "1e+3"]]);
    expect(toks("0.1e-5")).toEqual([["NumberLit", "0.1e-5"]]);
  });

  test("their JavaScript values at run time", async () => {
    const src = prog(`    function go() {
        const a: number = 1E-3;
        const b: number = 1e+3;
        const c: number = 0.1e-5;
        @msg = \`\${a} \${b} \${c}\`;
    }`);
    expect(codes(src)).toEqual([]);
    const r = run(src);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "signed-exponents");
    click($("#go"));
    expect($("#m").textContent).toBe("0.001 1000 0.000001");
  });
});

describe("review NIT-3 — a value-position guard-match brace with a statement after the match (mutant M2)", () => {
  // §18.5: "a brace holding ONE expression is that expression"; this brace holds two (the
  // `match` and `4`), so it is not guardMatchBrace's value form — it stays a block arm: its
  // last statement `4` owes its `;` (§7.2.2 rule 1) and a block arm in value position yields
  // with `lift`, not with a tail value (E-ARM-TAIL-VALUE).
  const SRC = `<program>
    type K:enum = { A, B }
    let <k:K=.A/>
    let <msg:string="none"/>
    function f(n: int | not) -> int {
        return match @k {
            .A :> { match @k { given n :> 1, .A :> 2, .B :> 3 }; 4 },
            .B :> 0
        };
    }
    function go() { @msg = \`\${f(5)}\`; }
    <main><button id="go" onclick=go()>go</button><p>\${@msg}</p></main>
</program>
`;
  test("read as a block arm, not as the match alone", () => {
    expect(codes(SRC)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED", "E-STMT-MISSING-SEMICOLON", "E-ARM-TAIL-VALUE"]);
  });
});
