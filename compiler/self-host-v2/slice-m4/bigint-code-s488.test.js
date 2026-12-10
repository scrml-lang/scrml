// bigint-code-s488.test.js — lane s488-rulings-a, ruling Q5
// (ruling:user-voice-scrml.md-S488-s487-qs-your-recs): a BigInt literal is refused under its own
// code, E-BIGINT-NOT-IN-SCRML (lex.scrml bigIntNumeral / malformedNumberCode, parse.scrml
// parsePrimary).
//
// Governing text. SPEC §7.2.1 row: "a BigInt literal (`10n`, `0x1Fn`) … | `E-BIGINT-NOT-IN-SCRML`
// (INTERIM)". Amendment S487: "A BigInt literal is an integer numeral followed directly by `n`
// (`10n`, `0x1Fn`); it SHALL be a compile error." Amendment S488 names the code, INTERIM until a
// wide-integer type is designed (capability ledger PS-29).
//
// Red on base (5caa33734): every literal below was refused as E-PARSE-EXPR. Direction: a code
// rename only — the same programs are refused, at the same place, once.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  return { ...r, diags: r.diags.filter((d) => d.code !== "E-DG-002") };
};
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");

const P = (body, markup = `    <main><p>x</p></main>`) => `<program>
    let <n:int=0/>
${body}
${markup}
</program>
`;
const inFn = (v) => P(`    function f() -> int { const t: int = ${v}; return 1; }`);

// exactly one error, E-BIGINT-NOT-IN-SCRML, at the literal `lit` in `src`
function bigIntOnce(src, lit) {
  const es = errs(src);
  expect(es.map((d) => d.code), lit).toEqual(["E-BIGINT-NOT-IN-SCRML"]);
  expect(es[0].message, lit).toContain("a BigInt literal (`" + lit + "`) is not in scrml");
  expect(es[0].message, lit).toContain("INTERIM");
  expect(es[0].message, lit).toContain("(§7.2.1)");
  expect(es[0].span.start, lit).toBe(src.indexOf(lit));
}

describe("Q5 — a BigInt literal is E-BIGINT-NOT-IN-SCRML", () => {
  test("in logic: decimal, hex, binary, octal, separated, zero", () => {
    for (const lit of ["10n", "0x1Fn", "0X1fn", "0b101n", "0o17n", "1_000n", "0n"]) bigIntOnce(inFn(lit), lit);
  });

  test("an own value (`let <c=10n/>`)", () => {
    bigIntOnce(P(`    let <c=10n/>`), "10n");
  });

  test("a handler (`onclick=${@n = 1_000n;}`)", () => {
    bigIntOnce(P("", "    <main><button onclick=${@n = 1_000n;}>x</button></main>"), "1_000n");
  });

  test("a body-top binding", () => {
    bigIntOnce(P(`    const big = 10n;`), "10n");
  });
});

// A `<program>` body top is a code-default body (§40.8): a line that is not valid code is display
// text, one E-UNQUOTED-DISPLAY-TEXT per run (§4.18.7). A BigInt refusal is named, so a statement
// closed by its own `;` (§7.2.2 rule 6, "`;` is never text") is code and reports
// E-BIGINT-NOT-IN-SCRML; without its `;` the line reads as it did before the code was named
// (prose). parse.scrml proseFault.
describe("Q5 — at a body top: a `;`-closed statement is code, a prose line stays prose", () => {
  const top = (line) => `<program>\n    let <x:int=0/>\n${line}\n<p>QQB</p>\n</program>\n`;
  const codes = (src) => run(src).diags.map((d) => d.code);
  test("code: `@x = 10n;`, `10n;`, `let y = 0x1Fn;`", () => {
    for (const line of ["@x = 10n;", "10n;", "let y = 0x1Fn;"]) {
      expect(codes(top(line)), line).toEqual(["E-BIGINT-NOT-IN-SCRML"]);
    }
  });
  test("`not 1n;` is code: E-TYPE-045 (§42.10) and E-BIGINT-NOT-IN-SCRML", () => {
    expect(codes(top("not 1n;"))).toEqual(["E-TYPE-045", "E-BIGINT-NOT-IN-SCRML"]);
  });
  test("prose: `We need 2n+1 slots`, `It costs 10n dollars.`, `not 1n`, `10n` — one E-UNQUOTED-DISPLAY-TEXT (red on the first build of this lane: a 7-diagnostic run)", () => {
    for (const line of ["We need 2n+1 slots", "It costs 10n dollars.", "not 1n", "10n"]) {
      expect(codes(top(line)), line).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
    }
  });
});

describe("Q5 — what is NOT a BigInt literal keeps its own refusal", () => {
  test("`1.5n`, `1e3n`: no integer numeral — a malformed number, E-PARSE-EXPR", () => {
    for (const lit of ["1.5n", "1e3n"]) {
      const es = errs(inFn(lit));
      expect(es.map((d) => d.code), lit).toEqual(["E-PARSE-EXPR"]);
      expect(es[0].message, lit).toContain("is followed directly by `n`");
    }
  });

  test("`01n`: a legacy octal-like start is that fault, E-PARSE-EXPR", () => {
    const es = errs(inFn("01n"));
    expect(es.map((d) => d.code)).toEqual(["E-PARSE-EXPR"]);
    expect(es[0].message).toContain("legacy octal-like literal");
  });

  test("`10nn`, `0xn`: not a BigInt literal — E-PARSE-EXPR", () => {
    for (const lit of ["10nn", "0xn"]) {
      expect(errs(inFn(lit)).map((d) => d.code), lit).toEqual(["E-PARSE-EXPR"]);
    }
  });

  test("controls: `10`, and `n` after a space, compile with no literal refusal", () => {
    expect(errs(inFn("10"))).toEqual([]);
    expect(errs(inFn("10 + @n")).map((d) => d.code)).toEqual([]);
  });

  test("the lexer: a BigInt literal is still one `.Unknown` token", () => {
    const kindOf = (k) => (typeof k === "object" && k !== null ? k.variant : k);
    const toks = mods.lex.lexFrom("0x1Fn", 0, mods.lex.LexStop?.Balanced ?? { variant: "Balanced" }).tokens
      .filter((t) => kindOf(t.kind) !== "Eof").map((t) => [kindOf(t.kind), t.text]);
    expect(toks).toEqual([["Unknown", "0x1Fn"]]);
  });

  test("malformedNumberCode", () => {
    expect(mods.lex.malformedNumberCode("10n")).toBe("E-BIGINT-NOT-IN-SCRML");
    expect(mods.lex.malformedNumberCode("1_000n")).toBe("E-BIGINT-NOT-IN-SCRML");
    expect(mods.lex.malformedNumberCode("1.5n")).toBe("E-PARSE-EXPR");
    expect(mods.lex.malformedNumberCode("01n")).toBe("E-PARSE-EXPR");
    expect(mods.lex.malformedNumberCode("0b2")).toBe("E-PARSE-EXPR");
  });
});
