// parse-fixes-s487.test.js — lane s487-parse-fixes: the #2259 review's findings
// (~/.cache/scrml/review/s487-2259rev/review.md).
//
// 1. (LOW-1) #2259 escaped every invisible character in every parse message (shownDiags), so a
//    fix-it that quotes the author's own text was rewritten: E-UNQUOTED-DISPLAY-TEXT suggested
//    `<p>می\u{200C}خواهم = 1</p>` for the Persian word می‌خواهم (ZWNJ is part of the word), and
//    markup text does not read JavaScript escapes — pasted, it renders a literal `\u{200C}`.
//    Now only the found token is escaped, where a message quotes it (lex.scrml shownFound).
// 2. (NIT-1) `a?.5:1`. ECMAScript: "OptionalChainingPunctuator :: ?. [lookahead ∉ DecimalDigit]"
//    (ECMA-262 §12.8) — the lexer already reads `?.5` as `?` then `.5` (lex.scrml munchQuestion,
//    s478). What the parser does with that `?` is the SPEC's: §7.2.2 rule 4, "A `?` is decided by
//    adjacency only: glued (`x?`) it is the §19.5 propagation operator, spaced it is the
//    conditional". So `a ?.5 : 1` is the conditional and `a?.5:1` is refused (its first report
//    says how to write the conditional). Pinned here; `?.` chains unchanged.
// 3. (NIT-2) `for (let i = "a" in {}; i; )` is a JavaScript SyntaxError (ECMA-262 §14.7.4: the
//    counted head's initializer is read [~In]); the refusal no longer calls it "valid JavaScript".
// 4. (NIT-3) `- 5 :>` no longer reports "expected an expression, found ``" (the empty arm body
//    behind a failed pattern): the spaced minus is refused once, by name.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  return { ...r, diags: r.diags.filter((d) => d.code !== "E-DG-002") };
};
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const msgs = (src) => errs(src).map((d) => `${d.code}: ${d.message}`);

const kindOf = (k) => (typeof k === "object" && k !== null ? k.variant : k);
const toks = (src) => mods.lex.lexFrom(src, 0, mods.lex.LexStop?.Balanced ?? { variant: "Balanced" }).tokens
  .filter((t) => kindOf(t.kind) !== "Eof").map((t) => [kindOf(t.kind), t.text]);

const P = (body) => `<program>
    let <n:int=0/>
    let <x:number=0/>
${body}
    <main><p>\${@n}</p></main>
</program>
`;
const fnBody = (stmts) => P(`    function f() { ${stmts} }`);
const bodyText = (line) => `<program>\n    <p>ok</p>\n    ${line}\n</program>\n`;

const ZWNJ = "‌";
const ZWJ = "‍";

describe("#2259 LOW-1 — a fix-it quotes the author's text as written", () => {
  const disp = (line) => errs(bodyText(line)).filter((d) => d.code === "E-UNQUOTED-DISPLAY-TEXT").map((d) => d.message);

  test("Persian ZWNJ inside a word: the `<p>…</p>` suggestion keeps it (red on #2259)", () => {
    const word = "می" + ZWNJ + "خواهم";
    const ms = disp(`${word} = 1`);
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("`<p>" + word + " = 1</p>`");
    expect(ms[0]).toContain("`\"" + word + " = 1\"`");
    expect(ms[0]).not.toContain("\\u{");
  });

  test("a combining mark (decomposed é) is kept in the suggestion (red on #2259)", () => {
    const word = "café";
    const ms = disp(`${word} = 1`);
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("`<p>" + word + " = 1</p>`");
    expect(ms[0]).not.toContain("\\u{0301}");
  });

  test("an emoji ZWJ sequence is kept in the suggestion (red on #2259)", () => {
    const fam = "\u{1F468}" + ZWJ + "\u{1F469}" + ZWJ + "\u{1F467}";
    const ms = disp(`hi ${fam} = 1`);
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("`<p>hi " + fam + " = 1</p>`");
    expect(ms[0]).not.toContain("\\u{200D}");
  });

  test("#2259's found-token naming is kept: a zero-width space found is escaped", () => {
    const ms = errs(fnBody("const t: int = 1 + ​;")).map((d) => d.message);
    expect(ms).toContain("expected an expression, found `\\u{200B}`");
    expect(ms.filter((m) => m.includes("​"))).toEqual([]);
  });

  test("#2259's found-token naming is kept: a right-to-left override found is escaped", () => {
    const ms = errs(fnBody("const t: int = 1 + ‮;")).map((d) => d.message);
    expect(ms.some((m) => m.includes("`\\u{202E}`"))).toBe(true);
    expect(ms.filter((m) => m.includes("‮"))).toEqual([]);
  });

  test("a lone ZWNJ found where an expression stands is escaped (no visible neighbour in the quote)", () => {
    const ms = errs(fnBody(`let q: int = 1 a${ZWNJ}b;`)).map((d) => d.message);
    expect(ms).toContain("expected an expression, found `\\u{200C}`");
    expect(ms.filter((m) => m.includes(ZWNJ))).toEqual([]);
  });
});

describe("#2259 NIT-1 — `?.` before a digit is `?` then the number (ECMA-262 §12.8); §7.2.2 rule 4 decides the `?`", () => {
  test("the lexer: `a?.5:1` is `?` then `.5`", () => {
    expect(toks("a?.5:1")).toEqual([["Ident", "a"], ["Question", "?"], ["NumberLit", ".5"], ["Colon", ":"], ["NumberLit", "1"]]);
  });

  test("the lexer: `?.` before anything but a digit is the optional-chain punctuator", () => {
    expect(toks("a?.b")).toEqual([["Ident", "a"], ["OptionalChain", "?."], ["Ident", "b"]]);
    expect(toks("a?.[0]")).toEqual([["Ident", "a"], ["OptionalChain", "?."], ["LBracket", "["], ["NumberLit", "0"], ["RBracket", "]"]]);
    expect(toks("a?.(x)")).toEqual([["Ident", "a"], ["OptionalChain", "?."], ["LParen", "("], ["Ident", "x"], ["RParen", ")"]]);
  });

  test("spaced `?` is the conditional: `@n > 0 ?.5:1` compiles clean", () => {
    expect(msgs(P("    function f() -> number { return @n > 0 ?.5:1; }"))).toEqual([]);
  });

  test("glued `?` is propagation (§7.2.2 rule 4): `@n>0?.5:1` is refused, and the first report says to space the `?`", () => {
    const es = errs(P("    function f() -> number { return @n>0?.5:1; }"));
    expect(es.length > 0).toBe(true);
    expect(es[0].code).toBe("E-STMT-MISSING-SEMICOLON");
    expect(es[0].message).toContain("for the conditional, put a space before it: `c ? a : b`");
  });

  test("`?.` chains are unchanged: `a?.b` reads through a `T | not`", () => {
    const src = `<program>
    type Addr:struct = { city: string }
    let <a:Addr | not=(not)/>
    function f() -> string | not { return @a?.city; }
    <main><p>ok</p></main>
</program>
`;
    expect(msgs(src)).toEqual([]);
  });
});

describe("#2259 NIT-2 — an unparenthesized `in` in a counted head's initializer is not JavaScript", () => {
  const inMsgs = (src) => errs(src).filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED").map((d) => d.message);

  // s487-parse-q8 r1 (#2276 review MED-1, PA decision): the head's report stays
  // E-BOOTSTRAP-UNSUPPORTED, INTERIM — SPEC is silent on the position, so it is an unbuilt form.
  const headMsgs = (src) => inMsgs(src).filter((m) => m.includes("in the initializer of a counted"));

  test("`for (let i = \"a\" in {}; i; )`: the head's INTERIM refusal, never \"valid JavaScript\" (red on #2259)", () => {
    const ms = inMsgs(fnBody('for (let i = "a" in {}; i; ) {}'));
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("unparenthesized in the initializer of a counted `for (init; cond; step)` head is not in the bootstrap yet (INTERIM");
    expect(ms[0]).toContain("`let i = (k in o)`");
    expect(ms[0]).not.toContain("valid JavaScript");
  });

  test("the assignment initializer is the same (`for (i = k in o; …)`)", () => {
    const ms = headMsgs(fnBody('let i = false; for (i = "a" in {}; i; ) {}'));
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("INTERIM: g-boot-expr-typeof-in-operators-s487");
  });

  test("parenthesized, it is the `in` operator: the INTERIM refusal as before", () => {
    const ms = inMsgs(fnBody('for (let i = ("a" in {}); i; ) {}'));
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("it is valid JavaScript in a logic body (§7.2)");
  });

  test("in the condition (not the initializer) it is the operator, as before", () => {
    const ms = inMsgs(fnBody('for (let i = 0; "a" in {}; i = i + 1) {}'));
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("it is valid JavaScript in a logic body (§7.2)");
  });

  test("outside a `for` head it is the operator, as before", () => {
    const ms = inMsgs(fnBody('let i = "a" in {};'));
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("it is valid JavaScript in a logic body (§7.2)");
  });
});

describe("#2259 NIT-3 — a spaced minus in an arm head is refused by name (no \"found ``\")", () => {
  const armProg = (ty, arms) => P(`    function f(v: ${ty}) -> int { return match v { ${arms} }; }`);

  test("`- 5 :>`: one report, naming `-5 :>` (red on #2259: three reports, one \"found ``\")", () => {
    expect(msgs(armProg("int", "- 5 :> 1, else :> 2"))).toEqual([
      "E-PARSE-ARM: a negative number as an arm's pattern is written with its `-` against the number — `-5 :>`, not `- 5 :>` (§18.16.1: a literal arm)",
    ]);
  });

  test("`- .5 :>`: one report, the literal written with its zero", () => {
    expect(msgs(armProg("number", "- .5 :> 1, else :> 2"))).toEqual([
      "E-PARSE-ARM: a negative number as an arm's pattern is written with its `-` against the number — `-0.5 :>`, not `- .5 :>` (§18.16.1: a literal arm)",
    ]);
  });

  test("`-5 :>` is still the literal pattern", () => {
    expect(msgs(armProg("int", "-5 :> 1, else :> 2"))).toEqual([]);
  });

  test("no message anywhere quotes an empty found token", () => {
    for (const arms of ["- 5 :> 1, else :> 2", "5 :> , else :> 2", "- 5 | 1 :> 1, else :> 2"]) {
      for (const m of msgs(armProg("int", arms))) expect(m).not.toContain("found ``");
    }
  });

  test("an empty arm body says it found nothing (was \"found ``\")", () => {
    // s487-parse-q8 (#2263 review NIT-2): the ARM ends there, not the text
    expect(msgs(armProg("int", "5 :> "))).toEqual(["E-PARSE-EXPR: expected an expression, found nothing (the arm ends here)"]);
  });

  test("the end of the file: `expected `}`, found nothing` (was \"found ``\")", () => {
    const ms = msgs("<program>\n    function f() { const q: int = 1 +");
    expect(ms).toContain("E-PARSE-EXPR: expected an expression, found nothing (the text ends here)");
    expect(ms).toContain("E-PARSE-EXPECTED: expected `}`, found nothing (the text ends here)");
    for (const m of ms) expect(m).not.toContain("found ``");
  });
});
