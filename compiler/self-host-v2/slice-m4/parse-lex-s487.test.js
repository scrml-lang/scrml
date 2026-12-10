// parse-lex-s487.test.js — lane s487-parse-lex: the #2240 review's follow-ups
// (parse.scrml readerLost / lostAt, lex.scrml isWhitespace / numTailCh / malformedNumberWhy).
//
// Governing text. §7.2: "All JavaScript that is valid in a Bun execution context is valid inside
// `${ }`, except the constructs §7.2.1 excludes" (§7.2.1 excludes no whitespace or literal form).
// §7.2.2 rule 1: "A statement also ends at a `;` (rule 6) and at the `}` that closes its
// enclosing statement list." ECMAScript WhiteSpace: TAB, VT, FF, ZWNBSP (U+FEFF) and every
// Unicode "Space_Separator" (Zs) code point; LineTerminator: LF, CR, LS (U+2028), PS (U+2029).
//
// 1. (LOW-1) readerLost's window ends at a `;` at the reported token's own bracket depth (or
//    shallower): a malformed literal in a LATER statement is its own fault and is reported.
//    Red on #2240: `const a = 1 +; const b = 1s;` reported only the first fault.
// 2. (NIT-1) the code lexer's whitespace is ECMAScript's: U+1680, U+2000–U+200A, U+202F,
//    U+205F, U+3000 and U+FEFF are whitespace. Red on #2240: `@n = 1　;` refused.
// 3. (NIT-2) an invisible code point after a number is named (`U+200D ZERO WIDTH JOINER`).
// 4. (NIT-3) readerLost's earlier-than-`t` clause and Error-severity guard (mutants MX1, MX3).
// 5. (hand-off Q4) the BigInt literal refusal says it is INTERIM (no behaviour change).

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
    let <n:int=0/>
${body}
    <main><p>\${@msg}</p></main>
</program>
`;
const fnBody = (stmts) => P(`    function f() { ${stmts} }`);

describe("LOW-1 — a `;` at the report's depth ends readerLost's window", () => {
  // the #2240 review's reproducers G04, G36, G40: the earlier fault does not end the statement's
  // region, the later statement's literal is its own fault
  test("`1 +;` then `1s` in the next statement: both reported (red on #2240)", () => {
    const src = fnBody("const a = 1 +; const b = 1s;");
    expect(errs(src).map((d) => d.message.slice(0, 40))).toEqual([
      "expected an expression, found `;`",
      "`1s` is not a numeric literal: `1` is fo",
    ]);
    expect(litMsgs(src)[0].span.start).toBe(src.indexOf("1s;"));
  });

  test("`#;` then `0x`: both reported (red on #2240)", () => {
    const src = fnBody("const a = #; const b: int = 0x;");
    expect(errs(src).map((d) => d.message)).toContain("expected an expression, found `#`");
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("0x;")]);
  });

  test("`\"a\" + ;` then `2中`: both reported (red on #2240)", () => {
    const src = fnBody("const s = \"a\" + ; const b = 2中;");
    expect(errs(src).map((d) => d.message)).toContain("expected an expression, found `;`");
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("2中")]);
  });

  test("several statements after the fault: each later literal is reported", () => {
    const src = fnBody("const a = 1 +; const s = 0; const b = 1s; const c = 0b2;");
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("1s;"), src.indexOf("0b2")]);
  });

  test("a `;` inside a bracket opened after the fault does not end the window (`#{ a: 4px; b: 2px; }`)", () => {
    const src = `<program>
\${ const chrome = #{ padding: 4px; margin: 2px; }; }
<p style=chrome>x</p>
</program>
`;
    expect(litMsgs(src)).toEqual([]);
    expect(errs(src).map((d) => d.message)).toContain("expected an expression, found `#`");
  });

  test("but the `;` after that bracket closes does end it", () => {
    const src = `<program>
\${ const chrome = #{ padding: 4px; }; const w: int = 0x; }
<p style=chrome>x</p>
</program>
`;
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("0x;")]);
  });

  test("a `;` in a template slot after the fault does not end the window", () => {
    const src = fnBody("const a = 1 + ) + `${ g(); }` + 1s;");
    expect(litMsgs(src)).toEqual([]);
  });

  test("within the fault's own statement the literal stays silent (the cascade guard)", () => {
    for (const s of ["const a = [1, ), 0x];", "const a = 1 + ) + 1s;"]) {
      expect(litMsgs(fnBody(s)), s).toEqual([]);
      expect(errs(fnBody(s)).length, s).toBeGreaterThan(0);
    }
  });
});

describe("NIT-1 — the code lexer's whitespace is ECMAScript's", () => {
  const ZS = [0x1680, 0x2000, 0x2001, 0x2005, 0x2009, 0x200A, 0x202F, 0x205F, 0x3000];
  const ALL = [0x09, 0x0B, 0x0C, 0x20, 0xA0, 0xFEFF, ...ZS];

  test("every WhiteSpace code point separates two tokens", () => {
    for (const cp of ALL) {
      const ch = String.fromCodePoint(cp);
      expect(toks("a" + ch + "+" + ch + "1"), cp.toString(16)).toEqual([["Ident", "a"], ["Plus", "+"], ["NumberLit", "1"]]
        .map(([k, t]) => [toks(t)[0][0], t]));
    }
  });

  test("a WhiteSpace code point after a number ends it, and the program compiles (red on #2240)", () => {
    for (const cp of [0x3000, 0xFEFF, 0x2000, 0x2003, 0x200A, 0x1680, 0x202F, 0x205F]) {
      const ch = String.fromCodePoint(cp);
      const src = fnBody(`@n = 1${ch};`);
      expect(errs(src).map((d) => d.code + " " + d.message), cp.toString(16)).toEqual([]);
    }
  });

  test("a LineTerminator (U+2028 / U+2029) is still a line break, not whitespace", () => {
    expect(toks("a b")).toEqual([["Ident", "a"], ["Ident", "b"]]);
    expect(errs(fnBody("@n = 1 ;")).map((d) => d.code)).toEqual([]);
  });

  test("not whitespace in JavaScript: ZWSP (U+200B), NEL (U+0085), U+180E — refused after a number", () => {
    for (const cp of [0x200B, 0x85, 0x180E]) {
      expect(litMsgs(fnBody(`const t: int = 1${String.fromCodePoint(cp)};`)).length, cp.toString(16)).toBe(1);
    }
  });

  test("markup is untouched: an ideographic space in text and in a quoted attribute stays text", () => {
    const src = P(`    <div title="a　b">x　y</div>`);
    expect(errs(src).map((d) => d.code)).toEqual([]);
  });
});

describe("NIT-2 — an invisible character after a number is named", () => {
  test("ZWJ, ZWNJ, ZWSP, NEL, a combining mark: named by code point", () => {
    const cases = [
      [0x200D, "U+200D ZERO WIDTH JOINER"],
      [0x200C, "U+200C ZERO WIDTH NON-JOINER"],
      [0x200B, "U+200B ZERO WIDTH SPACE"],
      [0x85, "U+0085 NEXT LINE"],
      [0x301, "U+0301 COMBINING ACUTE ACCENT"],
    ];
    for (const [cp, name] of cases) {
      const m = litMsgs(fnBody(`const t: int = 1${String.fromCodePoint(cp)};`));
      expect(m.length, name).toBe(1);
      expect(m[0].message, name).toContain("`1` is followed directly by " + name);
      expect(m[0].message, name).not.toContain(String.fromCodePoint(cp));
    }
  });

  test("the literal itself is quoted with the invisible character escaped (`1\\u{200D}`)", () => {
    expect(litMsgs(fnBody("const t: int = 1‍;"))[0].message.startsWith("`1\\u{200D}` is not a numeric literal")).toBe(true);
    expect(litMsgs(fnBody("const t: int = 1a​b;"))[0].message.startsWith("`1a\\u{200B}b` is not a numeric literal: `1` is followed directly by `a\\u{200B}b`")).toBe(true);
    expect(litMsgs(fnBody("const t: int = 1\u{E0041};"))[0].message).toContain("`1\\u{E0041}` is not a numeric literal: `1` is followed directly by U+E0041 —");
  });

  test("an unnamed invisible code point is still named by its number", () => {
    const m = litMsgs(fnBody("const t: int = 1⁠;"));
    expect(m[0].message).toContain("`1` is followed directly by U+2060");
  });

  test("a visible character is shown as itself", () => {
    expect(litMsgs(fnBody("const t: int = 1é;"))[0].message).toContain("`1` is followed directly by `é`");
    expect(litMsgs(fnBody("const t: int = 1s;"))[0].message).toContain("`1` is followed directly by `s`");
  });
});

describe("NIT-3 — readerLost's redundant guards (mutants MX1, MX3) are gone; what made them redundant is pinned", () => {
  // MX1 (`d.span.start < t.start` -> `<=`) and MX3 (the Error-severity check dropped) were
  // EQUIVALENT mutants: lostAt only matched tokens before the current one, and every
  // token-level code is an Error. readerLost is now ONE forward scan of the run's tokens before
  // the literal, so neither clause exists; these tests pin the two facts that made them
  // redundant, so a change that breaks either fails here.
  test("every token-level parse code (metaTokenCode) is an Error — a report there refuses the file", () => {
    for (const c of ["E-PARSE-EXPR", "E-PARSE-EXPECTED", "E-PARSE-TRAILING", "E-PARSE-ITEM", "E-PARSE-UNCLOSED"]) {
      expect(String(mods.severity.severityOf(c)), c).toBe("Error");
    }
  });

  test("a report AFTER the literal (later in the run) does not silence it", () => {
    const src = fnBody("const b = 0x + ); const a = );");
    expect(litMsgs(src).map((d) => d.span.start)).toEqual([src.indexOf("0x")]);
  });

  test("a report at an earlier malformed literal does not silence a later one in the same statement", () => {
    const src = fnBody("const a = 0x + 0b2;");
    expect(litMsgs(src).length).toBe(2);
  });
});

describe("hand-off Q4 — a BigInt literal is refused by name, INTERIM", () => {
  test("`10n`: the message says the SPEC defines no BigInt literal and that the refusal is interim", () => {
    const m = litMsgs(fnBody("const t: int = 10n;"));
    expect(m.length).toBe(1);
    expect(m[0].message).toContain("the SPEC defines no BigInt literal");
    expect(m[0].message).toContain("INTERIM");
    // s488-rulings-a (Q5): the code is named — E-BIGINT-NOT-IN-SCRML (§7.2.1), INTERIM
    expect(m[0].code).toBe("E-BIGINT-NOT-IN-SCRML");
  });
});
