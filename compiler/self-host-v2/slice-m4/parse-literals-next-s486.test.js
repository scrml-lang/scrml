// parse-literals-next-s486.test.js — lane s486-parse-next: the #2235 review's follow-ups
// (lex.scrml scanNumber / numTailCh / malformedNumberWhy, parse.scrml parsePrimary / readerLost).
//
// Governing text. §7.2: "All JavaScript that is valid in a Bun execution context is valid inside
// `${ }`". ECMAScript (NumericLiteral): "The SourceCharacter immediately following a
// NumericLiteral must not be an IdentifierStart or DecimalDigit"; DecimalIntegerLiteral is `0`
// or a NonZeroDigit with (separated) digits after it, so no separator follows a lone leading `0`.
// §6.13.3: a DURATION (`300ms`, `2s`) is an attribute value's form, never a code literal.
//
// 1. (LOW-1) When the reader has lost its place — a generic token-level report earlier in the
//    same token run — a duration or CSS length it then reads as code (`1s`, `4px`) is not also
//    called a malformed JavaScript literal: the earlier report is the one cause. Red on #2235:
//    "`1s` is not a numeric literal …" beside the real reports.
// 2. (NIT-1) the `numLike` call sites: `fail 0x;` (failAhead), the glued-`?` hint
//    (exprStartTok), `not 0x` (notOperandAt).
// 3. (NIT-2) `0_1` / `0_0` name the leading `0` as the fault.
// 4. (NIT-3) a non-ASCII character right after a number is one token, one report (`1é`).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  return { ...r, diags: r.diags.filter((d) => d.code !== "E-DG-002") };
};
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const litMsgs = (src) => errs(src).filter((d) => /is not a numeric literal/.test(d.message));

const kindOf = (k) => (typeof k === "object" && k !== null ? k.variant : k);
const toks = (src) => mods.lex.lexFrom(src, 0, mods.lex.LexStop?.Balanced ?? { variant: "Balanced" }).tokens
  .filter((t) => kindOf(t.kind) !== "Eof").map((t) => [kindOf(t.kind), t.text]);

const P = (body) => `<program>
    type E:enum = { Bad }
    let <msg:string="none"/>
${body}
    <main><p>\${@msg}</p></main>
</program>
`;
const fnBody = (stmts) => P(`    function f() { ${stmts} }`);

// exactly one error, the named literal refusal, at the literal
function refusedOnce(stmts, lit, why) {
  const src = fnBody(stmts);
  const es = errs(src);
  expect(es.map((d) => d.code), stmts).toEqual(["E-PARSE-EXPR"]);
  expect(es[0].message, stmts).toContain("`" + lit + "` is not a numeric literal: " + why);
  expect(es[0].span.start, stmts).toBe(src.indexOf(lit, src.indexOf("function f")));
  expect(es[0].span.end, stmts).toBe(es[0].span.start + lit.length);
}

describe("LOW-1 — a duration or CSS length read as code after the reader lost its place", () => {
  // conformance/cases/reactive/debounce-trailing-commit (and throttle-trailing-commit): the
  // legacy `<x debounced=…> = …` declaration inside `${ }`, read as code
  const DEBOUNCE = `\${
    <clicks> = 0
    <val debounced=1s> = 0
    function bump() {
        @clicks = @clicks + 1;
        @val = @clicks;
    }
}
<button id="b" onclick=bump()>Bump</>
<p id="v">Val: \${@val}</>
`;
  // docs/changes/s473-spec-coverage/probes/part-6/B/p65-style-hash-value.scrml: `#{}` as a value
  const STYLE = `<program>
\${ const chrome = #{ padding: 4px; }; }
<p style=chrome>x</p>
</program>
`;

  test("`debounced=1s`: the parse reports stand, no literal report (red on #2235)", () => {
    const es = errs(DEBOUNCE);
    expect(litMsgs(DEBOUNCE)).toEqual([]);
    const parse = es.filter((d) => d.code.startsWith("E-PARSE"));
    expect(parse.map((d) => d.message)).toEqual(["expected an expression, found `<`", "expected an expression, found `=`", "expected an expression, found `=`"]);
    // nothing at the duration
    const at = DEBOUNCE.indexOf("1s>");
    expect(es.filter((d) => d.span.start <= at && d.span.end > at && d.code.startsWith("E-PARSE"))).toEqual([]);
  });

  test("`throttled=100ms`: the same", () => {
    expect(litMsgs(DEBOUNCE.replace("debounced=1s", "throttled=100ms"))).toEqual([]);
  });

  test("`#{ padding: 4px; }` as a value: the `#` report stands, no literal report (red on #2235)", () => {
    expect(litMsgs(STYLE)).toEqual([]);
    expect(errs(STYLE).map((d) => d.message)).toContain("expected an expression, found `#`");
  });

  test("without an earlier report the same text IS refused as a literal, once, at the literal", () => {
    refusedOnce("const t: int = 1s;", "1s", "`1` is followed directly by `s`");
    refusedOnce("const w: int = 4px;", "4px", "`4` is followed directly by `px`");
  });

  test("a named refusal or another malformed literal earlier does not hide one", () => {
    // E-PARSE-NO-NULL reads past `null` exactly
    const a = fnBody("const a = null; const b = 0x;");
    expect(errs(a).map((d) => d.code)).toEqual(["E-PARSE-NO-NULL", "E-PARSE-EXPR"]);
    expect(litMsgs(a).length).toBe(1);
    // a malformed literal is one token: the second one is reported too
    const b = fnBody("const a = 0b2; const b = 1e;");
    expect(litMsgs(b).map((d) => d.message.slice(0, 5))).toEqual(["`0b2`", "`1e` "]);
  });

  test("an earlier report in ANOTHER token run does not hide one", () => {
    // an earlier element's handler value is its own run; the later function body is another
    const src = P(`    <p onclick=${"$"}{ const a = ); }>a</p>\n    function f() { const b = 0x; }`);
    const es = errs(src);
    const earlier = es.filter((d) => d.message == "expected an expression, found `)`");
    expect(earlier.length).toBe(1);
    expect(earlier[0].span.start).toBeLessThan(src.indexOf("0x;"));
    expect(litMsgs(src).length).toBe(1);
  });

  test("a report AFTER the literal does not hide it (only an earlier one does)", () => {
    const src = fnBody("const b = 0x; const a = );");
    expect(litMsgs(src).length).toBe(1);
    expect(errs(src).map((d) => d.message)).toContain("expected an expression, found `)`");
  });
});

describe("NIT-1 — the numLike call sites", () => {
  test("`fail 0x;` (failAhead): one report at the literal — the literal's own", () => {
    const src = P(`    function f()! E {\n        fail 0x;\n    }`);
    const at = src.indexOf("0x;");
    const es = errs(src);
    const atLit = es.filter((d) => d.span.start == at);
    expect(atLit.map((d) => d.code)).toEqual(["E-PARSE-EXPR"]);
    expect(atLit[0].message).toContain("`0x` is not a numeric literal");
    // no "expected the failure after `fail`" — `fail` took the literal as its operand
    expect(es.filter((d) => /after `fail`/.test(d.message))).toEqual([]);
  });

  test("`f(@c? 0x : 2)` (exprStartTok): the glued-`?` note is given, as for `1`", () => {
    for (const v of ["1", "0x"]) {
      const src = P(`    function f() -> int { return g(@msg? ${v} : 2); }\n    function g(x: int) -> int { return x; }`);
      const exp = errs(src).find((d) => d.code == "E-PARSE-EXPECTED");
      expect(exp.message, v).toContain("expected `)`, found `" + v + "`");
      expect(exp.message, v).toContain("is the propagation operator, §19.5");
    }
  });

  test("`not 0x` (notOperandAt): read as `not` before an operand, as `not 5` is", () => {
    expect(errs(fnBody("const b = not 5;")).map((d) => d.code)).toEqual(["E-TYPE-045"]);
    const src = fnBody("const b = not 0x;");
    expect(errs(src).map((d) => d.code)).toEqual(["E-TYPE-045", "E-PARSE-EXPR"]);
    expect(litMsgs(src).length).toBe(1);
  });

  test("a body-top `not 0x` line after a faulty statement reads as it does alone (s487 LOW-1)", () => {
    // s486 pinned E-TYPE-045 here because the literal's report was withheld (readerLost — the
    // `)` before it). s487-parse-lex (#2240 review LOW-1): the `;` after `)` ends that window,
    // so `not 0x` is its own statement with its own literal fault, and the line is what it is
    // with no earlier fault — display text (§4.18.7); `not 5` keeps its E-TYPE-045
    const at = (v, pre) => `<program>\n    let <msg:string="none"/>\n${pre}    not ${v}\n    <p>\${@msg}</p>\n</program>\n`;
    const five = at("5", "    ${ const a = ); }\n");
    expect(errs(five).filter((d) => d.code == "E-TYPE-045").map((d) => d.span.start)).toEqual([five.indexOf("not 5")]);
    const alone = errs(at("0x", ""));
    expect(alone.map((d) => d.code)).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
    const src = at("0x", "    ${ const a = ); }\n");
    const es = errs(src);
    expect(es.filter((d) => d.code == "E-TYPE-045")).toEqual([]);
    const shown = es.filter((d) => d.code == "E-UNQUOTED-DISPLAY-TEXT");
    expect(shown.length).toBe(1);
    expect(shown[0].message).toContain("not 0x");
  });
});


describe("NIT-2 — a separator after a leading `0`", () => {
  test("`0_1` / `0_0`: the leading `0` is named, with the fix", () => {
    refusedOnce("const t: int = 0_1;", "0_1", "a `_` digit separator cannot follow a leading `0`");
    refusedOnce("const t: int = 0_0;", "0_0", "a `_` digit separator cannot follow a leading `0`");
    expect(litMsgs(fnBody("const t: int = 0_1;"))[0].message).toContain("drop the `0_` (`0_1` is `1`, `0_0` is `0`)");
  });

  test("elsewhere the separator reason is unchanged", () => {
    refusedOnce("const t: int = 1__0;", "1__0", "a `_` digit separator stands only between two digits");
    refusedOnce("const t: int = 1_;", "1_", "a `_` digit separator stands only between two digits");
    refusedOnce("const t: int = 10_;", "10_", "a `_` digit separator stands only between two digits");
  });
});

describe("NIT-3 — a non-ASCII character right after a number", () => {
  test("the lexer: one `.Unknown` token over the run (a letter, CJK, an astral letter, a symbol)", () => {
    expect(toks("1é")).toEqual([["Unknown", "1é"]]);
    expect(toks("1中")).toEqual([["Unknown", "1中"]]);
    expect(toks("1\u{1D465}")).toEqual([["Unknown", "1\u{1D465}"]]);
    expect(toks("2éa1")).toEqual([["Unknown", "2éa1"]]);
    expect(toks("1×2")).toEqual([["Unknown", "1×2"]]);
  });

  test("a JavaScript space or line break after a number still ends it", () => {
    for (const cp of [0xA0, 0x1680, 0x2000, 0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF]) {
      expect(toks("1" + String.fromCharCode(cp))[0], cp.toString(16)).toEqual(["NumberLit", "1"]);
    }
  });

  test("`1é`: E-PARSE-EXPR alone, at the literal (red on #2235: two errors)", () => {
    refusedOnce("const t: int = 1é;", "1é", "`1` is followed directly by `é`");
    refusedOnce("const t: int = 0x1中;", "0x1中", "`0x1` is followed directly by `中`");
    expect(litMsgs(fnBody("const t: int = 1é;"))[0].message).toContain("does not allow a letter or any other character but a space, a line break or an operator");
  });

  test("a non-ASCII character in a string or a comment beside a number is untouched", () => {
    expect(errs(fnBody("const s: string = \"1é\"; const n: int = 1; /* 1é 2中 */")).map((d) => d.code)).toEqual([]);
  });
});
