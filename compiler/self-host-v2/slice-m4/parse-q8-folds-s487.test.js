// parse-q8-folds-s487.test.js — lane s487-parse-q8: the parse-lane items folded from the #2263
// review (~/.cache/scrml/review/s487-2263rev/review.md) and the PA decision on it.
//
// 1. (#2263 LOW-1) Three messages quoted the offending source character raw, so a zero-width or
//    bidi character "found" read as nothing (or reordered the message): E-PARSE-001 (a malformed
//    display-text escape), E-SYNTAX-011 (a `|` guard) and E-CSS-SYNTAX (css-syntax.scrml's
//    messages, passed through parse.scrml). Each found-character quote goes through
//    lex.scrml shownFound / shownText, as every other found-token quote does.
// 2. (PA DECISION on #2263 Observation 2) The bidi controls — U+202A–202E (embeddings,
//    overrides) and U+2066–2069 (isolates) — are escaped in EVERY message, author-text quotes
//    included (a fix-it, an attribute value, an import path): printed raw they reorder the rest
//    of the message (the Trojan-Source shape). ZWNJ / ZWJ / combining marks stay as written in
//    author text (a Persian or Indic word keeps its joiners). Applied in the ONE Diag
//    constructor, ast.scrml newDiag, so a diagnostic of any phase gets it.
// 3. (#2263 NIT-1) forInitIn reworded an `in` that is valid JavaScript: a conditional's middle
//    operand is read [+In] (ECMA-262 §13.14 "ConditionalExpression[In] : ShortCircuitExpression[?In]
//    ? AssignmentExpression[+In] : AssignmentExpression[?In]"), so `for (let i = c ? "a" in {} :
//    false; …)` is the `in` operator, refused INTERIM as the operator is elsewhere.
// 4. (#2263 NIT-2) An empty arm body mid-file said "found nothing (the text ends here)"; the
//    ARM ends there, not the text.
// 5. (#2263 SPEC note; REVERTED r1 by the #2276 review MED-1 + PA decision) The unparenthesized
//    counted-head `in` stays E-BOOTSTRAP-UNSUPPORTED (INTERIM, fails closed): SPEC is silent on
//    the position (§49.2.1 `for-init` has no `[~In]`), so it is an unbuilt form, not a permanent
//    error; the capable path builds `in` and prints it parenthesized
//    (g-boot-expr-typeof-in-operators-s487). No E-PARSE-FOR-HEAD.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  return { ...r, diags: r.diags.filter((d) => d.code !== "E-DG-002") };
};
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const all = (src) => run(src).diags;

const P = (body) => `<program>
    type C:enum = { A, B }
    let <c:C=.A/>
    let <n:int=0/>
    let <o:int=1/>
${body}
    <main><p>\${@n}</p></main>
</program>
`;
const fnBody = (stmts) => P(`    function f() { ${stmts} }`);

const ZWSP = "\u200B";
const ZWNJ = "\u200C";
const RLO = "\u202E";
const LRI = "\u2066";
const PDI = "\u2069";
const BIDI = /[\u202A-\u202E\u2066-\u2069]/;

describe("#2263 LOW-1 — a found character is escaped in the three messages that printed it raw", () => {
  test("E-PARSE-001: a malformed display-text escape `\\` + ZWSP names the ZWSP (red before)", () => {
    const ds = errs(`<program>\n    "a\\${ZWSP}qb"\n    <p>x</p>\n</program>\n`).filter((d) => d.code === "E-PARSE-001");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("malformed escape `\\\\u{200B}`");
    expect(ds[0].message).not.toContain(ZWSP);
  });

  test("E-PARSE-001: a plain malformed escape is quoted as before", () => {
    const ds = errs(`<program>\n    "a\\qb"\n    <p>x</p>\n</program>\n`).filter((d) => d.code === "E-PARSE-001");
    expect(ds.map((d) => d.message)).toEqual([
      "malformed escape `\\q` in a display-text literal: the escapes are `\\\"`, `\\\\` and `\\${` — write `\\\\` for a literal backslash (§4.18.3)",
    ]);
  });

  test("E-SYNTAX-011: `| ` + ZWSP after an arm pattern names the ZWSP (red before)", () => {
    const ds = errs(fnBody(`@n = match @c { .A |${ZWSP}.B :> 1, else :> 2 };`)).filter((d) => d.code === "E-SYNTAX-011");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("`| \\u{200B}…`");
    expect(ds[0].message).not.toContain(ZWSP);
  });

  test("E-SYNTAX-011: a right-to-left override there cannot reorder the message (red before)", () => {
    const ds = errs(fnBody(`@n = match @c { .A |${RLO}.B :> 1, else :> 2 };`)).filter((d) => d.code === "E-SYNTAX-011");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("`| \\u{202E}…`");
    expect(ds[0].message).not.toMatch(BIDI);
  });

  test("E-SYNTAX-011: a guard word is quoted as before", () => {
    const ds = errs(fnBody("@n = match @c { .A | x.y :> 1, else :> 2 };")).filter((d) => d.code === "E-SYNTAX-011");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("`| x…`");
  });

  for (const [name, css, want] of [
    ["a ZWSP before a property", `#{ p > a {${ZWSP} color: red; } }`, "`\\u{200B} color` is not a CSS property name"],
    ["a ZWSP after a declaration", `#{ p > a { color: red;${ZWSP} } }`, "`\\u{200B}` is not a declaration"],
    ["a ZWSP after a rule", `#{ p > a { color: red; }${ZWSP} }`, "`\\u{200B}` is not a declaration"],
  ]) {
    test(`E-CSS-SYNTAX: ${name} is named, not printed (red before)`, () => {
      const ds = errs(`<program>\n    <p>x</p>\n    ${css}\n</program>\n`).filter((d) => d.code === "E-CSS-SYNTAX");
      expect(ds.length).toBe(1);
      expect(ds[0].message).toContain(want);
      expect(ds[0].message).not.toContain(ZWSP);
    });
  }

  test("E-CSS-SYNTAX: an ordinary CSS fault is quoted as before", () => {
    const ds = errs(`<program>\n    <p>x</p>\n    #{ p > a { 9x: red; } }\n</program>\n`).filter((d) => d.code === "E-CSS-SYNTAX");
    expect(ds.length).toBeGreaterThan(0);
    for (const d of ds) expect(d.message).not.toContain("\\u{");
  });

  // r1 (#2276 review LOW-2, PA decision): only the FOUND text is escaped; author text quoted
  // around it keeps its ZWJ / combining marks (the review's c5 reproducers)
  const ZWJ = "‍";
  const ACUTE = "́";
  const cssErrs = (css) => errs(`<program>\n    <p>x</p>\n    ${css}\n</program>\n`).filter((d) => d.code === "E-CSS-SYNTAX").map((d) => d.message);
  for (const [name, css, want] of [
    ["a ZWJ emoji in a selector", `#{ [title="a👨${ZWJ}👩"] >>> b { color: red; } }`, `the selector \`[title="a👨${ZWJ}👩"] >>> b\` does not parse: unexpected \`>\``],
    ["a combining acute in a selector", `#{ [title="cafe${ACUTE}"] >>> b { color: red; } }`, `the selector \`[title="cafe${ACUTE}"] >>> b\``],
    ["a combining acute in a name before a missing `;`", `#{ p { color: red cafe${ACUTE}: blue; } }`, `a \`;\` is missing before \`cafe${ACUTE}\``],
  ]) {
    test(`E-CSS-SYNTAX: ${name} is quoted as written (red before r1)`, () => {
      const ms = cssErrs(css);
      expect(ms.length).toBe(1);
      expect(ms[0]).toContain(want);
      expect(ms[0]).not.toContain("\\u{");
    });
  }
});

describe("PA decision — bidi controls are escaped in every message, author text included", () => {
  test("a display-text fix-it: the RLO is escaped, the rest as written (red before)", () => {
    const ds = errs(`<program>\n    <p>ok</p>\n    a${RLO}b = 1\n</program>\n`).filter((d) => d.code === "E-UNQUOTED-DISPLAY-TEXT");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("`<p>a\\u{202E}b = 1</p>`");
    expect(ds[0].message).not.toMatch(BIDI);
  });

  test("a display-text fix-it keeps ZWNJ as written (a Persian word), and escapes an isolate beside it", () => {
    const word = "می" + ZWNJ + "خواهم";
    const ds = errs(`<program>\n    <p>ok</p>\n    ${word} ${LRI}x${PDI} = 1\n</program>\n`).filter((d) => d.code === "E-UNQUOTED-DISPLAY-TEXT");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain(word);
    expect(ds[0].message).toContain("\\u{2066}x\\u{2069}");
    expect(ds[0].message).not.toMatch(BIDI);
  });

  test("an unquoted attribute value (E-ATTR-UNQUOTED-OPERATOR, analyze's) is escaped (red before)", () => {
    const ds = errs(P(`    <p if=@n == ${RLO}0>x</p>`));
    expect(ds.length).toBeGreaterThan(0);
    for (const d of ds) expect(d.message, d.code).not.toMatch(BIDI);
    expect(ds.some((d) => d.message.includes("\\u{202E}"))).toBe(true);
  });

  test("an import path, in the parser's message and in the import checker's (red before)", () => {
    const ds = errs(`<program>\n    import d from "${RLO}./m.js";\n    <p>ok</p>\n</program>\n`);
    expect(ds.map((d) => d.code).sort()).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-IMPORT-005"]);
    for (const d of ds) {
      expect(d.message, d.code).not.toMatch(BIDI);
      expect(d.message, d.code).toContain("\\u{202E}./m.js");
    }
  });

  test("every bidi control of the two ranges is escaped; their neighbours are not", () => {
    for (let cp = 0x202A; cp <= 0x202E; cp++) checkOne(cp);
    for (let cp = 0x2066; cp <= 0x2069; cp++) checkOne(cp);
    function checkOne(cp) {
      const ch = String.fromCodePoint(cp);
      const ds = errs(`<program>\n    <p>ok</p>\n    a${ch}b = 1\n</program>\n`);
      const hex = cp.toString(16).toUpperCase();
      expect(ds.length, hex).toBeGreaterThan(0);
      for (const d of ds) expect(d.message, hex).not.toContain(ch);
      expect(ds.some((d) => d.message.includes(`\\u{${hex}}`)), hex).toBe(true);
    }
  });

  test("a message with no bidi control is unchanged (ZWJ / combining mark kept as written)", () => {
    const word = "cafe\u0301 x\u200Dy";
    const ds = errs(`<program>\n    <p>ok</p>\n    ${word} = 1\n</program>\n`).filter((d) => d.code === "E-UNQUOTED-DISPLAY-TEXT");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("`<p>" + word + " = 1</p>`");
  });

  test("newDiag is where it is applied: a Diag built with a bidi control in its message comes out escaped", () => {
    const d = mods.ast.newDiag("E-PARSE-EXPR", `x${RLO}y${LRI}z`, "t.scrml", mods.ast.mkSpan(0, 1));
    expect(d.message).toBe("x\\u{202E}y\\u{2066}z");
    const e = mods.ast.newDiag("E-PARSE-EXPR", "plain `text`", "t.scrml", mods.ast.mkSpan(0, 1));
    expect(e.message).toBe("plain `text`");
  });
});

describe("#2263 NIT-1 — a conditional's middle operand reads `in` as the operator ([+In])", () => {
  // the head's report: E-BOOTSTRAP-UNSUPPORTED (INTERIM) worded for the counted-head position
  const forHead = (src) => errs(fnBody(src)).filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes("in the initializer of a counted")).map((d) => d.message);
  const interim = (src) => errs(fnBody(src)).filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED").map((d) => d.message);
  // the operator's own INTERIM report (not the head's)
  const opOnly = (src) => interim(src).filter((m) => m.includes("it is valid JavaScript in a logic body (§7.2)"));

  test("`c ? \"a\" in {} : false` in a counted head: the operator's INTERIM refusal, not the head's (red before)", () => {
    const src = 'for (let i = @o > 0 ? "a" in {} : false; i; ) { }';
    expect(forHead(src)).toEqual([]);
    const ms = interim(src);
    expect(ms.length).toBe(1);
    expect(ms[0]).toContain("it is valid JavaScript in a logic body (§7.2)");
  });

  test("nested: `c ? d ? \"a\" in {} : 1 : 2` — still the middle operand", () => {
    const src = 'for (let i = @o > 0 ? @o > 1 ? "a" in {} : 1 : 2; i; ) { }';
    expect(forHead(src)).toEqual([]);
  });

  test("the conditional's LAST operand is read [?In]: `c ? 1 : \"a\" in {}` is the head's syntax error", () => {
    expect(forHead('for (let i = @o > 0 ? 1 : "a" in {}; i; ) { }').length).toBe(1);
  });

  test("after a middle operand closes: `c ? 1 : 2, j = \"a\" in {}` is the head's syntax error", () => {
    expect(forHead('for (let i = @o > 0 ? 1 : 2, j = "a" in {}; i; ) { }').length).toBe(1);
  });

  test("a type annotation's `:` is no conditional's: `let i: bool = \"a\" in {}` is the head's syntax error", () => {
    expect(forHead('for (let i: bool = "a" in {}; i; ) { }').length).toBe(1);
  });

  // r1 (#2276 review LOW-3, mutant m2): the middle operand's close is a DEPTH-0 `:` only — a
  // `:` nested inside it (a parenthesized ternary, an object literal) does not close it.
  test("a nested `:` inside the middle operand does not close it: `c ? (d ? 1 : 2) == 1 && \"a\" in {} : false`", () => {
    const src = 'for (let i = @o > 0 ? (@o > 1 ? 1 : 2) == 1 && "a" in {} : false; i; ) { }';
    expect(forHead(src)).toEqual([]);
    expect(opOnly(src).length).toBe(1);
  });

  test("an object literal's `:` inside the middle operand: `c ? g({a: 1}) && \"a\" in {} : false`", () => {
    const src = 'for (let i = @o > 0 ? g({a: 1}) && "a" in {} : false; i; ) { }';
    expect(forHead(src)).toEqual([]);
    expect(opOnly(src).length).toBe(1);
  });
});

describe("#2276 review MED-1 (r1) — the unparenthesized counted-head `in` is INTERIM E-BOOTSTRAP-UNSUPPORTED", () => {
  test("`for (let i = \"a\" in {}; i; )` is the INTERIM refusal naming the workaround, never E-PARSE-FOR-HEAD", () => {
    const ds = errs(fnBody('for (let i = "a" in {}; i; ) { }'));
    expect(ds.filter((d) => d.code === "E-PARSE-FOR-HEAD")).toEqual([]);
    const fh = ds.filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED");
    expect(fh.length).toBe(1);
    expect(fh[0].message).toContain("is not in the bootstrap yet (INTERIM: g-boot-expr-typeof-in-operators-s487)");
    expect(fh[0].message).toContain("`let i = (k in o)`");
    expect(fh[0].message).not.toContain("§49.2.1");
  });
});

describe("#2263 NIT-2 — an empty arm body says the ARM ends there", () => {
  const armProg = (arms) => P(`    function f(v: int) -> int { return match v { ${arms} }; }`);

  test("`5 :> }`: \"found nothing (the arm ends here)\" (red before: \"the text ends here\")", () => {
    const ms = errs(armProg("5 :> ")).map((d) => `${d.code}: ${d.message}`);
    expect(ms).toEqual(["E-PARSE-EXPR: expected an expression, found nothing (the arm ends here)"]);
  });

  test("`- 0x :>` mid-file: no message claims the text ends there", () => {
    for (const d of errs(armProg("- 0x :> 1, else :> 2"))) expect(d.message).not.toContain("the text ends here");
  });

  test("the real end of the file still says the text ends there", () => {
    const ms = errs("<program>\n    function f() { const q: int = 1 +").map((d) => d.message);
    expect(ms).toContain("expected an expression, found nothing (the text ends here)");
  });
});
