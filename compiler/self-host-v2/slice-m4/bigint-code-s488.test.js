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
// text, one E-UNQUOTED-DISPLAY-TEXT per run (§4.18.7). s488-rulings-a r1 (PA ruling on the #2319
// review, MED-1): a statement holding a BigInt literal is classified as code or prose AS IF the
// literal were the integer it spells (SPEC §7.2.1 Amendment S488, "classified as the integer would
// be") — each pair below is pinned against its integer twin, not only against a fixed list. A code
// statement keeps its twin's diagnostics plus E-BIGINT-NOT-IN-SCRML at the literal. parse.scrml
// bodyTopRun / bigIntsAsInts / bigIntRefusals.
// Red on the first r0 build (the "ends in its own `;`" rule): `Buy 10n;`, `Wait 10n;` were code
// (E-STMT-MISSING-SEMICOLON + E-BIGINT + E-SCOPE-001), `10n;` / `(10n);` were E-BIGINT, `@x = 10n`,
// `@x = 10n // c` and `@x = 1;⏎@x = 10n` were E-UNQUOTED-DISPLAY-TEXT.
describe("Q5 r1 — at a body top, a BigInt literal is classified as its integer would be", () => {
  const top = (line) => `<program>\n    let <x:int=0/>\n${line}\n<p>QQB</p>\n</program>\n`;
  const codes = (src) => run(src).diags.map((d) => d.code);
  const asInt = (line) => line.replace(/\b(0[xXbBoO][0-9a-fA-F_]+|[0-9][0-9_]*)n\b/g, "$1");

  const prose = ["Buy 10n;", "Wait 10n;", "Allocate 2n;", "Items 1n, 2n;", "Price: 10n;", "We need 2n+1 slots",
    "We need 2n slots;", "It costs 10n dollars.", "10n;", "10n", "(10n);"];
  for (const line of prose) {
    test(`prose: \`${line}\` is one E-UNQUOTED-DISPLAY-TEXT, as \`${asInt(line)}\` is`, () => {
      expect(codes(top(asInt(line)))).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
      expect(codes(top(line))).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
    });
  }

  // [line, its integer twin's codes]: the BigInt line is the twin's codes plus E-BIGINT-NOT-IN-SCRML
  const code = [
    ["    @x = 10n", ["E-STMT-MISSING-SEMICOLON"]],
    ["    @x = 10n // big", ["E-STMT-MISSING-SEMICOLON"]],
    ["    @x = 1;\n    @x = 10n", ["E-STMT-MISSING-SEMICOLON"]],
    ["    @x = 10n\n    @x = 2;", ["E-STMT-MISSING-SEMICOLON"]],
    ["    @x = 10n;", []],
    ["    @x = 10n ;", []],
    ["    @x = -5n;", []],
    ["let y = 0x1Fn;", []],
    ["print(10n);", ["E-BOOTSTRAP-UNSUPPORTED"]],
    ["return 10n;", ["E-STMT-RETURN-OUTSIDE-FUNCTION"]],
    ["Set n = 2n;", ["E-STMT-MISSING-SEMICOLON", "E-SCOPE-001"]],
    ["Then -5n;", ["E-STMT-NO-EFFECT", "E-SCOPE-001"]],
  ];
  for (const [line, twin] of code) {
    test(`code: \`${line.trim()}\` is \`${asInt(line).trim()}\`'s diagnostics plus E-BIGINT-NOT-IN-SCRML`, () => {
      expect(codes(top(asInt(line)))).toEqual(twin);
      const got = codes(top(line));
      expect(got.filter((c) => c !== "E-BIGINT-NOT-IN-SCRML")).toEqual(twin);
      expect(got.filter((c) => c === "E-BIGINT-NOT-IN-SCRML").length).toBe(1);
    });
  }

  test("the refusal at a body top is parsePrimary's: at the literal, its message, §7.2.1", () => {
    const src = top("    @x = 0x1Fn");
    const d = run(src).diags.find((x) => x.code === "E-BIGINT-NOT-IN-SCRML");
    expect(d.span.start).toBe(src.indexOf("0x1Fn"));
    expect(d.span.end).toBe(src.indexOf("0x1Fn") + 5);
    expect(d.message).toContain("a BigInt literal (`0x1Fn`) is not in scrml");
    expect(d.message).toContain("(§7.2.1)");
  });

  test("two literals in one code statement: two refusals, in source order", () => {
    const src = top("    @x = 1n + 2n;");
    const ds = run(src).diags.filter((x) => x.code === "E-BIGINT-NOT-IN-SCRML");
    expect(ds.map((d) => d.span.start)).toEqual([src.indexOf("1n"), src.indexOf("2n")]);
  });

  // s488-rulings-a-fu (#2319 r1 review item M5: the mutation that appends every refusal after the
  // statement's own diagnostics survived): bigIntRefusals places each refusal among the statement's
  // diagnostics by source position, both ways — before a report after the literal (the missing `;`
  // at the statement's end), after a report before it (the E-TYPE-045 at a prefix `not`), and
  // between two (a literal between two missing `;`s). Exact order, not a filtered set.
  test("the refusal's place among a statement's diagnostics is source order", () => {
    const src1 = top("    @x = 10n");
    expect(run(src1).diags.map((d) => [d.code, d.span.start])).toEqual([
      ["E-BIGINT-NOT-IN-SCRML", src1.indexOf("10n")],
      ["E-STMT-MISSING-SEMICOLON", src1.indexOf("10n") + 3],
    ]);
    // a report before the literal in the same statement (E-TYPE-045 at the prefix `not`, §42.10)
    expect(codes(top("    @x = not 1 + 10;"))).toEqual(["E-TYPE-045"]);
    const src2 = top("    @x = not 1 + 10n;");
    expect(run(src2).diags.map((d) => [d.code, d.span.start])).toEqual([
      ["E-TYPE-045", src2.indexOf("not")],
      ["E-BIGINT-NOT-IN-SCRML", src2.indexOf("10n")],
    ]);
    const src3 = top("    @x = 1 @x = 2n @x = 3;");
    expect(run(src3).diags.map((d) => d.code)).toEqual(["E-STMT-MISSING-SEMICOLON", "E-BIGINT-NOT-IN-SCRML", "E-STMT-MISSING-SEMICOLON"]);
    // the same order as the integer twin's, the refusal at the literal's place
    expect(run(top("    @x = 1 @x = 2 @x = 3;")).diags.map((d) => d.code)).toEqual(["E-STMT-MISSING-SEMICOLON", "E-STMT-MISSING-SEMICOLON"]);
  });

  // r1 PA ruling (strict rule, no exception): red on the first r1 build, which kept `not 1n` prose
  test("`not 1n` (line end) is code, as `not 1` is: E-TYPE-045 and E-BIGINT-NOT-IN-SCRML", () => {
    expect(codes(top("not 1"))).toEqual(["E-TYPE-045"]);
    expect(codes(top("not 1n"))).toEqual(["E-TYPE-045", "E-BIGINT-NOT-IN-SCRML"]);
  });
  test("`not 1n;` is code, as `not 1;` is: E-TYPE-045 (§42.10) and E-BIGINT-NOT-IN-SCRML", () => {
    expect(codes(top("not 1;"))).toEqual(["E-TYPE-045"]);
    expect(codes(top("not 1n;"))).toEqual(["E-TYPE-045", "E-BIGINT-NOT-IN-SCRML"]);
  });

  // s488-rulings-a-fu (#2319 r1 review NIT-2, mutation M4 survived): bigIntRefusals' readerLost
  // guard is reachable — a statement that is code by a named refusal (E-TYPE-045) can carry an
  // E-PARSE-* report; a literal after it is that fault's cascade, reported no more than its integer.
  test("a literal after the reader lost its place raises nothing, as its integer does", () => {
    expect(codes(top("    @x = not 1 + ) + 10;"))).toEqual(["E-TYPE-045", "E-PARSE-EXPR"]);
    expect(codes(top("    @x = not 1 + ) + 10n;"))).toEqual(["E-TYPE-045", "E-PARSE-EXPR"]);
  });

  test("token-level: `10n.toString()` is code (read as `10` `.` `toString()`), `10.toString()` prose", () => {
    expect(codes(top("    @x = 10.toString();"))).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
    expect(codes(top("    @x = 10n.toString();"))).toContain("E-BIGINT-NOT-IN-SCRML");
    expect(codes(top("    @x = 10n.toString();"))).not.toContain("E-UNQUOTED-DISPLAY-TEXT");
  });

  test("not BigInt literals — unchanged prose: `10nm`, `1e5n`", () => {
    for (const line of ["The gap is 10nm wide", "Count 1e5n items"]) {
      expect(codes(top(line)), line).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
    }
  });

  test("a prose line before a code statement: the run is dropped, the code statement still reports", () => {
    // (the display-text report is made when its run closes, after the next statement is read:
    // the order is the body-top reader's, as for any run — compared unordered)
    expect(codes(top("Buy 10;\n    @x = 10;"))).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
    expect(codes(top("Buy 10n;\n    @x = 10n;")).sort()).toEqual(["E-BIGINT-NOT-IN-SCRML", "E-UNQUOTED-DISPLAY-TEXT"]);
  });
});

// s488-rulings-a-fu (#2319 r1 review LOW-D): inside `${ }` (and a function body) the literal is read
// as the integer it spells too (parse.scrml parsePrimary), and its refusal does not hide what
// follows (hardErrors): a statement reports its integer twin's diagnostics plus one
// E-BIGINT-NOT-IN-SCRML per literal. Red on the r1 build: each line below WITHOUT its `;` was
// E-BIGINT-NOT-IN-SCRML alone, where its twin is E-STMT-MISSING-SEMICOLON (review cases
// lg_const_nosemi, LGB_chain_nl, LGB_if_inner_nosemi, LGB_lone_neg), and `@s = 10n;` lost the
// twin's E-TYPE-031.
describe("Q5 fu — inside `${ }`, a BigInt literal's statement reports as its integer's would", () => {
  const logic = (body) => `<program>\n    let <x:int=0/>\n    let <s:string=""/>\n\${\n${body}\n}\n<p>\${@x}</p>\n</program>\n`;
  const codes = (src) => run(src).diags.map((d) => d.code);
  const asInt = (line) => line.replace(/\b(0[xXbBoO][0-9a-fA-F_]+|[0-9][0-9_]*)n\b/g, "$1");
  const lits = (line) => (line.match(/\b(0[xXbBoO][0-9a-fA-F_]+|[0-9][0-9_]*)n\b/g) ?? []).length;
  // [body, its integer twin's codes] — the twin is measured too, so the pin is "the twin's, plus"
  const cases = [
    ["    const big = 10n", ["E-STMT-MISSING-SEMICOLON"]],
    ["    @x = 10n\n    @x = 2;", ["E-STMT-MISSING-SEMICOLON"]],
    ["    if (@x > 1) { @x = 10n }", ["E-STMT-MISSING-SEMICOLON"]],
    ["    -1n", ["E-STMT-MISSING-SEMICOLON"]],
    ["    @x = 10n", ["E-STMT-MISSING-SEMICOLON"]],
    ["    @x = 10n + 5n", ["E-STMT-MISSING-SEMICOLON"]],
    ["    function f() { return 10n }", ["E-STMT-MISSING-SEMICOLON"]],
    ["    @x = 0x1Fn;", []],
    ["    const big = 10n;", []],
    ["    @s = 10n;", ["E-TYPE-031"]],
  ];
  for (const [body, twin] of cases) {
    test(`\`${body.trim()}\` is \`${asInt(body).trim()}\`'s diagnostics plus E-BIGINT-NOT-IN-SCRML`, () => {
      expect(codes(logic(asInt(body)))).toEqual(twin);
      const got = codes(logic(body));
      expect(got.filter((c) => c !== "E-BIGINT-NOT-IN-SCRML")).toEqual(twin);
      expect(got.filter((c) => c === "E-BIGINT-NOT-IN-SCRML").length).toBe(lits(body));
    });
  }
  test("the refusal is at the literal and comes before the missing `;` after it (source order)", () => {
    const src = logic("    const big = 10n");
    const ds = run(src).diags;
    expect(ds.map((d) => d.code)).toEqual(["E-BIGINT-NOT-IN-SCRML", "E-STMT-MISSING-SEMICOLON"]);
    expect(ds[0].span.start).toBe(src.indexOf("10n"));
    expect(ds[1].span.start).toBe(src.indexOf("10n") + 3);
  });
});

// s488-rulings-a-fu r1 (#2323 review MED-1, MED-2, LOW-1): "the statement gets the diagnostics the same
// statement with the integer gets, plus E-BIGINT-NOT-IN-SCRML at the literal" (§7.2.1) — in a `match`
// arm, in the typer's judgments, and in a `<db>` body. Each case measures its integer twin too, so the pin
// is "the twin's codes, plus one E-BIGINT-NOT-IN-SCRML per literal".
describe("Q5 fu r1 — arms, types and `<db>` bodies report as the integer twin's", () => {
  const P2 = (body) => `<program>\n    let <n:int=0/>\n    let <s:string=""/>\n${body}\n    <main><p>x</p></main>\n</program>\n`;
  const logic = (body) => P2("${\n" + body + "\n}");
  const db = (body) => P2(`    <db src="./app.db">\n${body}\n    </db>`);
  const codes = (src) => run(src).diags.map((d) => d.code);
  const asInt = (line) => line.replace(/\b(0[xXbBoO][0-9a-fA-F_]+|[0-9][0-9_]*)n\b/g, "$1");
  const lits = (line) => (line.match(/\b(0[xXbBoO][0-9a-fA-F_]+|[0-9][0-9_]*)n\b/g) ?? []).length;
  function twinPlus(wrap, body, twin) {
    expect(codes(wrap(asInt(body))), asInt(body)).toEqual(twin);
    const got = codes(wrap(body));
    expect(got.filter((c) => c !== "E-BIGINT-NOT-IN-SCRML"), body).toEqual(twin);
    expect(got.filter((c) => c === "E-BIGINT-NOT-IN-SCRML").length, body).toBe(lits(body));
  }

  // MED-1. Red on d202ec527: `-10n :>` was read as `10` (the `-` dropped) — E-TYPE-023, a duplicate
  // of the `10` arm, where the twin is clean; and `-10n` and `-10` arms were not duplicates.
  for (const [body, twin] of [
    ["    @n = match @n { 10n :> 1, -10n :> 3, else :> 2 };", []],
    ["    @n = match @n { 10 :> 1, -10n :> 3, else :> 2 };", []],
    ["    @n = match @n { 10 | -10n :> 1, else :> 2 };", []],
    ["    @n = match @n { -10n :> 1, -10 :> 3, else :> 2 };", ["E-TYPE-023"]],
    ["    @n = match @n { -1_000n :> 1, -1000 :> 3, else :> 2 };", ["E-TYPE-023"]],
    ["    @n = match @n { 10n :> 1, -10n :> 3, 10n :> 4, else :> 2 };", ["E-TYPE-023"]],
  ]) {
    test(`arm: \`${body.trim()}\` is its integer twin's plus the refusals`, () => twinPlus(logic, body, twin));
  }
  test("arm: the refusal of `-10n :>` is at the literal, once", () => {
    const src = logic("    @n = match @n { 10 :> 1, -10n :> 3, else :> 2 };");
    const ds = run(src).diags;
    expect(ds.map((d) => [d.code, d.span.start])).toEqual([["E-BIGINT-NOT-IN-SCRML", src.indexOf("10n")]]);
  });

  // MED-2. Red on d202ec527: the literal's error span untrusted the expression around it ("not judged
  // across a parse error"), so `10n / 4` lost the twin's E-INT-DIVISION, and `1 / 0n` in a `-> int`
  // was E-TYPE-031 where its twin is E-INT-DIVISION.
  for (const [body, twin] of [
    ["    function f() -> number { return 10n / 4; }", ["E-INT-DIVISION"]],
    ["    function f() -> int { return 1 / 0n; }", ["E-INT-DIVISION"]],
    ["    function f() -> number { return (10n) / 4; }", ["E-INT-DIVISION"]],
    ["    function f() -> string { return 10n + 4; }", ["E-TYPE-031"]],
    ["    function f() -> number { return 10n + 4; }", []],
  ]) {
    test(`type: \`${body.trim()}\` is its integer twin's plus the refusal`, () => twinPlus(P2, body, twin));
  }
  test("type: `const q: number = 10n / 4;` in `${ }` is E-INT-DIVISION as its twin is", () => {
    twinPlus(logic, "    const q: number = 10n / 4;", ["E-INT-DIVISION"]);
  });
  test("type: the refusal still fails the compile — every Error is kept", () => {
    const es = errs(P2("    function f() -> number { return 10n + 4; }"));
    expect(es.map((d) => d.code)).toEqual(["E-BIGINT-NOT-IN-SCRML"]);
  });

  // The r1 re-run of the review's sweep (c1-c4): two placements left. Red before this commit:
  // `- 10n :>` (spaced) cascaded (E-PARSE-ARM ×2, E-PARSE-EXPR, E-MATCH-ARM-SEPARATOR, E-SYNTAX-010 ×2)
  // where `- 10 :>` is E-PARSE-ARM; and a template slot holding the literal made the template a
  // Recovered node, which with MED-2 drew E-INTERNAL-RECOVERED-UNREPORTED.
  for (const [wrap, body, twin] of [
    [P2, "    function f(v: int) -> int { return match v { - 10n :> 1, else :> 2 }; }", ["E-PARSE-ARM"]],
    [P2, "    function f(v: int) -> int { return match v { - 10n :> 1, -10 :> 3, else :> 2 }; }", ["E-PARSE-ARM", "E-TYPE-023"]],
    [logic, "    const a = `v${10n}`;", []],
    [logic, "    @s = `a${`b${10n}`}`;", []],
    [P2, "    <p>${10n}</p>", []],
  ]) {
    test(`sweep: \`${body.trim()}\` is its integer twin's plus the refusal`, () => twinPlus(wrap, body, twin));
  }
  test("sweep: the spaced arm's refusals are at the `-` and at the literal", () => {
    const src = P2("    function f(v: int) -> int { return match v { - 10n :> 1, else :> 2 }; }");
    expect(run(src).diags.map((d) => [d.code, d.span.start])).toEqual([
      ["E-PARSE-ARM", src.indexOf("- 10n")],
      ["E-BIGINT-NOT-IN-SCRML", src.indexOf("10n")],
    ]);
  });

  // r2 MED (#2323 r1 review). Red on b72d6c129: the template-slot slash check (lex.scrml slashWhy)
  // took a `/` after any `.Unknown` token for ambiguous, so `10n / 4` in a slot or a `?{}` bound
  // parameter was E-PARSE-TEMPLATE (the literal's refusal lost) where its twin is E-INT-DIVISION.
  // A numeral-led run divides, as it does in every JavaScript reader (a number is a value).
  const P2db = (body) => `<program db="./data/app.db">\n    let <n:int=0/>\n    let <s:string=""/>\n${body}\n    <main><p>x</p></main>\n</program>\n`;
  for (const [wrap, body, twin] of [
    [logic, "    @s = `a${10n / 4}`;", ["E-INT-DIVISION"]],
    [logic, "    @s = `a${10n/4}`;", ["E-INT-DIVISION"]],
    [logic, "    @s = `a${0x10n / 4}`;", ["E-INT-DIVISION"]],
    [logic, "    @s = `a${0b10n / 4}`;", ["E-INT-DIVISION"]],
    [logic, "    @s = `a${0o10n / 4}`;", ["E-INT-DIVISION"]],
    [logic, "    @s = `a${1_000n / 4}`;", ["E-INT-DIVISION"]],
    [P2, "    <p>${10n / 4}</p>", ["E-INT-DIVISION"]],
    [P2, "    <p title=`a${10n / 4}`>x</p>", ["E-INT-DIVISION"]],
    [P2db, "    function g() -> int { const r = ?{`SELECT ${10n / 4}`}.get(); return 1; }", ["E-ERROR-002", "E-INT-DIVISION"]],
  ]) {
    test(`slot slash: \`${body.trim()}\` is its integer twin's plus the refusal`, () => {
      expect(codes(wrap(asInt(body))), asInt(body)).toEqual(twin);
      const got = codes(wrap(body));
      expect(got.filter((c) => c !== "E-BIGINT-NOT-IN-SCRML"), body).toEqual(twin);
      expect(got.filter((c) => c === "E-BIGINT-NOT-IN-SCRML").length, body).toBe(lits(body));
      expect(got, body).not.toContain("E-PARSE-TEMPLATE");
    });
  }
  test("slot slash: a `/` after a non-numeral `.Unknown` (`@`, `#`, `~`) is still ambiguous — E-PARSE-TEMPLATE", () => {
    for (const u of ["@", "#", "~"]) expect(codes(logic("    @s = `a${" + u + " / 4}`;")), u).toEqual(["E-PARSE-TEMPLATE"]);
  });
  test("slot slash: a malformed numeral-led run divides too — its own refusal, not the slot's", () => {
    for (const u of ["1e", ".5x"]) expect(codes(logic("    @s = `a${" + u + " / 4}`;")), u).toEqual(["E-PARSE-EXPR"]);
  });

  // LOW-2 (the §7.2.1 bullet's token-level sentence, inside `${ }`): `10n.toString()` is the tokens
  // `10` `.` `toString()` — the diagnostics of `(10).toString()` — not those of the text `10.toString()`
  test("token-level in `${ }`: `10n.toString()` reads as `(10).toString()`, not as the text `10.toString()`", () => {
    expect(codes(logic("    @s = 10n.toString();"))).toEqual(["E-BIGINT-NOT-IN-SCRML", "E-BOOTSTRAP-UNSUPPORTED"]);
    // (s492-gen-expr r2, #2480 NIT N2: the text's callee is the parse error's Recovered value, and a call of a
    // Recovered callee is no longer refused a second time — the E-BOOTSTRAP-UNSUPPORTED it had here was that symptom)
    expect(codes(logic("    @s = 10.toString();"))).toEqual(["E-PARSE-EXPR"]);
    expect(codes(logic("    @s = (10).toString();"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });

  // LOW-1. Red on d202ec527: a `<db>` body classifies a run by a scratch read whose diagnostics were
  // dropped, so each line below was E-DB-BODY-STATEMENT alone — the literal's refusal lost.
  for (const body of ["        @n = 10n;", "        10n;", "        const k = 10n;", "        @n = 10n"]) {
    test(`\`<db>\` body: \`${body.trim()}\` is its integer twin's plus the refusal`, () => twinPlus(db, body, ["E-DB-BODY-STATEMENT"]));
  }
  // r2 LOW (#2323 r1 review, M12): a statement whose scratch read also holds a soft error (the missing
  // `,` between arms, E-MATCH-ARM-SEPARATOR) keeps ONLY the literal's refusal beside its
  // E-DB-BODY-STATEMENT, as the twin drops the soft error — dbStatementEnd's refusals are the
  // E-BIGINT-NOT-IN-SCRML diagnostics, not every diagnostic of the read.
  test("`<db>` body: a soft error in the statement is not carried with the refusal", () => {
    const body = "        @n = match @n { 10n :> 1 else :> 2 };";
    twinPlus(db, body, ["E-DB-BODY-STATEMENT"]);
    const src = db(body);
    expect(run(src).diags.map((d) => [d.code, d.span.start])).toEqual([
      ["E-DB-BODY-STATEMENT", src.indexOf("@n = match")],
      ["E-BIGINT-NOT-IN-SCRML", src.indexOf("10n")],
    ]);
  });
  test("`<db>` body: source order — the refusal at the literal, before the report when it starts the statement", () => {
    const s1 = db("        @n = 10n;");
    expect(run(s1).diags.map((d) => [d.code, d.span.start])).toEqual([
      ["E-DB-BODY-STATEMENT", s1.indexOf("@n = 10n")],
      ["E-BIGINT-NOT-IN-SCRML", s1.indexOf("10n")],
    ]);
    const s2 = db("        10n;");
    expect(run(s2).diags.map((d) => [d.code, d.span.start])).toEqual([
      ["E-BIGINT-NOT-IN-SCRML", s2.indexOf("10n")],
      ["E-DB-BODY-STATEMENT", s2.indexOf("10n")],
    ]);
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
