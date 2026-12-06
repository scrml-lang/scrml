// parse-next-s487.test.js — lane s487-parse-next: the #2250 review's follow-ups
// (parse.scrml readerLost, the found-token messages) and the operators §7.2 admits.
//
// Governing text. §7.2: "All JavaScript that is valid in a Bun execution context is valid inside
// `${ }`, except the constructs §7.2.1 excludes" (§7.2.1 excludes no operator).
// §7.2.2 rule 1: "A statement also ends at a `;` (rule 6) and at the `}` that closes its
// enclosing statement list."
//
// 1. (#2250 LOW-1) a `;` inside a `(` / `[` that was opened BEFORE the report is not a statement
//    boundary: the reader is still lost in the faulting statement, so a malformed literal there
//    is the earlier report's cascade, not its own fault. Red on #2250: the literal was reported,
//    and in `g(1 +; 2px)` the same token drew two reports at one column.
// 2. (#2250 NIT-1) the depth rule itself: a `;` inside a bracket opened AFTER the report, then a
//    literal, with no report between — silent (reviewer mutants RM1 / RM2).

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

const P = (body) => `<program>
    type E:enum = { Bad }
    let <msg:string="none"/>
    let <n:int=0/>
    function g(a: int, b: int) -> int { return 0; }
${body}
    <main><p>\${@msg}</p></main>
</program>
`;
const fnBody = (stmts) => P(`    function f() { ${stmts} }`);

describe("#2250 LOW-1 — a `;` inside a bracket open at the report is not a statement boundary", () => {
  // the review's reproducers C09, C10, C04, C05, C25, D03, D04, D06
  const cases = [
    "g(1 +; 2px);",
    "if (@n +; 2px) { }",
    "g(@n @n; 2px);",
    "const s = [@n @n; 2px];",
    "const s = { a: (1 +; 2px) };",
    "const v = g(1, 2; 3px);",
    "const v = [1, 2; 3px];",
    "const v = g(1 2; 3px);",
  ];
  for (const s of cases) {
    test(`\`${s}\`: the literal in the still-open bracket is cascade (red on #2250)`, () => {
      const src = fnBody(s);
      expect(litMsgs(src)).toEqual([]);
      expect(errs(src).length).toBeGreaterThan(0);
    });
  }

  test("no token draws two reports at one column (`g(1 +; 2px)`, red on #2250)", () => {
    // (`{ a: (1 +; 2px) }` is not listed: there `2px` draws `expected )` AND `expected }` from
    // the two enclosing readers — two parse reports, the same on #2250's base; the literal
    // report the review saw on top of them is pinned above)
    for (const s of ["g(1 +; 2px);", "if (@n +; 2px) { }"]) {
      const at = errs(fnBody(s)).map((d) => d.span.start);
      expect(new Set(at).size, s).toBe(at.length);
    }
  });

  test("the bracket's close, then a `;`, ends the window: a later statement's literal is reported", () => {
    const src = fnBody("g(1 +; 2); const b: int = 0x;");
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("0x;")]);
  });

  test("a `;` in a statement list inside the open bracket IS a boundary (a callback's block body)", () => {
    // the `{` is the innermost bracket open at the `;`: a statement list (§7.2.2 rule 1)
    const src = fnBody("const h = () => { const a = 1 +; const b = 1s; };");
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("1s;")]);
  });

  test("a stray closer pops nothing: a `)` reported inside a callback's block does not close the call's `(`", () => {
    const src = fnBody("g((x: int) => { const a = 1 + ); const b = 1s; return 0; }, 1);");
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("1s;")]);
  });

  test("#2250's gains are kept: a later statement's literal is reported", () => {
    const src = fnBody("const a = 1 +; const b = 1s;");
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("1s;")]);
  });
});

describe("#2250 NIT-1 — a `;` inside a bracket opened after the report does not end the window", () => {
  // no report between the fault and the literal: only the depth rule keeps it silent
  // (mutant RM1 "any `;` ends", RM2 "the report's own opener is not counted")
  for (const s of [
    "const a = 1 + ) + (() => { g(1, 2); return 1s; })();",
    "const a = 1 + ) + [() => { g(1, 2); return 1s; }];",
  ]) {
    test(`\`${s}\`: silent`, () => {
      const src = fnBody(s);
      expect(litMsgs(src)).toEqual([]);
      expect(errs(src).map((d) => d.message)).toContain("expected an expression, found `)`");
    });
  }

  test("a report AT an opener counts that opener (`{` reported, a `;` inside it, then a literal)", () => {
    const src = fnBody("const v = g(1 {g(1, 2); 1s});");
    expect(errs(src).map((d) => d.message)).toContain("expected `)`, found `{`");
    expect(litMsgs(src)).toEqual([]);
  });

  test("a `;` inside a template slot is not a boundary, even when the slot opened before the report", () => {
    // the `;` is reported (the slot holds one expression) inside the slot opened before the
    // fault: the literal after the template is still the fault's statement
    const src = fnBody("const a: string = `${ g(1 + ); }` + 1s;");
    expect(litMsgs(src)).toEqual([]);
    expect(errs(src).length).toBeGreaterThan(0);
  });
});

describe("#2250 NIT-2 — every parse message names an invisible character it prints", () => {
  // the literal message already did (#2250); the found-token messages printed it raw
  const raw = (msgs, ch) => msgs.filter((m) => m.includes(ch));

  test("E-PARSE-EXPR `found` a zero-width space: escaped (red on #2250)", () => {
    const ms = errs(fnBody("const t: int = 1 + ​;")).map((d) => d.message);
    expect(ms).toContain("expected an expression, found `\\u{200B}`");
    expect(raw(ms, "​")).toEqual([]);
  });

  test("a right-to-left override in a found token is escaped, never printed raw (red on #2250)", () => {
    const ms = errs(fnBody("const t: int = 1 + ‮;")).map((d) => d.message);
    expect(ms.some((m) => m.includes("`\\u{202E}`"))).toBe(true);
    expect(raw(ms, "‮")).toEqual([]);
  });

  test("E-PARSE-TAG `unexpected … in the tag`: an ideographic space is named (red on #2250)", () => {
    const ms = errs(P("    <p title=a　b>x</p>")).map((d) => d.message);
    expect(ms).toContain("unexpected `\\u{3000}` in the tag `<p`");
    expect(raw(ms, "　")).toEqual([]);
  });

  test("a visible found token is shown as itself", () => {
    const ms = errs(fnBody("const t: int = 1 + é;")).map((d) => d.message);
    expect(ms.some((m) => m.includes("`é`"))).toBe(true);
  });

  test("the literal message is unchanged (no double escape)", () => {
    expect(litMsgs(fnBody("const t: int = 1‍;"))[0].message.startsWith("`1\\u{200D}` is not a numeric literal")).toBe(true);
  });

  test("codePointLabel is total: not-a-number and negative inputs return, never loop", () => {
    expect(mods.lex.codePointLabel(NaN)).toBe("U+????");
    expect(mods.lex.codePointLabel(-1)).toBe("U+????");
    expect(mods.lex.codePointLabel(0x200B)).toBe("U+200B");
    expect(mods.lex.codePointLabel(0xE0001)).toBe("U+E0001");
  });
});
