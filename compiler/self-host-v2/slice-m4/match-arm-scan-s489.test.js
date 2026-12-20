// match-arm-scan-s489.test.js — lane s489-parse-h: the §18.2 arm-marker scan (parse.scrml armMarkerIn) counts
// only a marker that can START an arm (ruling:user-voice-scrml.md-S489-match-lambda-arrow), and the §18.2
// no-arm refusal for literal subjects is pinned beyond the three s487-analyze-next4 pinned.
//
// Governing text. SPEC §18.2 (S489): "**A `=>` inside an open bracket is never an arm arrow (S489).** Within
// an arm, a `=>` inside an open `{ }`, `( )` or `[ ]` is never an arm arrow; only a `=>` at the arm's own
// bracket level starts an arm. So the arrow functions in an arm body are the body's own, wherever they sit
// inside brackets". §18.2: "The token `match` SHALL be reserved ONLY where it opens a match-expression — the
// value-return / statement position `match <subject> { <arm>+ }` whose brace block carries at least one arm
// marker (a `:>` / `=>` / `->` arm separator or a `case` arm keyword) … Everywhere else `match` SHALL be a
// legal identifier". `arm-list ::= match-arm (',' match-arm)* ','?`; `match-arm ::= arm-pattern (':>' |
// '=>' | '->') arm-body`.
//
// Lane reading (owner veto): the scan asks, of the first brace after `match <subject>`, whether it "carries
// an arm marker". A marker at that brace's own depth counts only when what stands before it in its arm —
// from the `{`, or from the last `,` at that depth — can be an `arm-pattern`: no lone `:` (a key), no `=`,
// no `;` there. `{ a: 1, h: (y: int) => y }` (an object literal: `h:` is a key, `(y: int) =>` a lambda) and
// `{ const h = (y: int) => y; }` (a statement block) carry no arm.
//
// Red on base (c30810f0a): the #2290 r2 repros (~/.cache/scrml/review/s487-2290rev/r2/q/arm.json) — `match -
// 1 > 0 ? { a: 1, h: (y: int) => y } : …` (with `match` a parameter) was read as a keyword `match` and
// refused with E-PARSE-EXPECTED; `match match - 1 { … }⏎{ const h = (y: int) => y; }` read the block as
// the outer match's arms (three E-PARSE-ARM and E-SCOPE-001 `const`).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const P = (body) => `<program>\n${body}\n</program>\n`;
const fnBody = (stmts) => P(`\${\n    type K:enum = { A, B }\n    type S:enum = { A(x: int), B }\n    function g(a: int) -> int { return a; }\n    function f(n: int, xs: int[], s: string, k: K, sv: S) -> int {\n        ${stmts}\n        return 1;\n    }\n}\n<p>x</p>`);

describe("a `=>` that is a lambda's own does not make a brace an arm block (§18.2 S489)", () => {
  test("#2290 r2 repro: `match - 1 > 0 ? { a: 1, h: (y: int) => y } : …` — `match` is the name", () => {
    const src = P("${\n    fn f(match: int, x: int) -> int { const g = match - 1 > 0 ? { a: 1, h: (y: int) => y } : { a: 2, h: (y: int) => y }; return 0; }\n}\n<p>x</p>");
    const cs = codes(src);
    // the name reading: no `match` refusal; what remains is the lambda-valued field (its own, unrelated refusal)
    expect(cs).not.toContain("E-PARSE-EXPECTED");
    expect(cs).not.toContain("E-PARSE-ARM");
    expect(cs.filter((c) => c !== "E-BOOTSTRAP-UNSUPPORTED" && c !== "E-TYPE-STRUCT-CONTEXT")).toEqual([]);
  });
  test("the same with one lambda-valued key: `{ h: (y: int) => y }`", () => {
    const src = P("${\n    fn f(match: int, x: int) -> int { const g = match - 1 > 0 ? { h: (y: int) => y } : 0; return 0; }\n}\n<p>x</p>");
    expect(codes(src)).not.toContain("E-PARSE-EXPECTED");
  });
  test("#2290 r2 repro: `match match - 1 { … }⏎{ const h = (y: int) => y; }` — the block is a statement block", () => {
    const src = P("${\n    fn f(match: int, x: int) -> int { const s: string = match match - 1 { 4 :> \"a\", else :> \"b\" }\n        { const h = (y: int) => y; }\n        return 0; }\n}\n");
    // only the missing `;` after the `match` (the source has none) — no arm cascade
    expect(codes(src)).toEqual(["E-STMT-MISSING-SEMICOLON"]);
  });
  test("…and with the `;` written, it compiles", () => {
    const src = P("${\n    fn f(match: int, x: int) -> int { const s: string = match match - 1 { 4 :> \"a\", else :> \"b\" };\n        { const h = (y: int) => y; }\n        return 0; }\n}\n");
    expect(codes(src)).toEqual([]);
  });
  test("`match k { a: (y: int) => y }` — a brace with no arm: the §18.2 no-arm refusal, not an arm misread", () => {
    const es = errs(fnBody("const v = match k { a: (y: int) => y };"));
    expect(es[0].code).toBe("E-PARSE-EXPECTED");
    expect(es[0].message).toContain("carries no arm");
    expect(es.map((d) => d.code)).not.toContain("E-SCOPE-001");
  });
  test("`match k { g(1); (y: int) => y }` — a `;` before the arrow: a statement block, the same", () => {
    const es = errs(fnBody("const v = match k { g(1); (y: int) => y };"));
    expect(es[0].code).toBe("E-PARSE-EXPECTED");
    expect(es[0].message).toContain("carries no arm");
  });
  test("`match k { a: 1 :> 2 }` / `{ a: 1 -> 2 }` — a key before the marker: no arm (each marker is judged)", () => {
    for (const b of ["{ a: 1 :> 2 }", "{ a: 1 -> 2 }"]) {
      const es = errs(fnBody(`const v = match k ${b};`));
      expect(es[0].code).toBe("E-PARSE-EXPECTED");
      expect(es[0].message).toContain("carries no arm");
    }
  });
  test("`match k { const h = (y: int) => y; }` — the same", () => {
    const es = errs(fnBody("const v = match k { const h = (y: int) => y; };"));
    expect(es[0].code).toBe("E-PARSE-EXPECTED");
    expect(es[0].message).toContain("carries no arm");
  });
});

describe("real matches are unchanged — every arm head a pattern", () => {
  const clean = [
    ["`:>` arms", "const v = match k { .A :> 1, .B :> 2 };"],
    ["`=>` arms", "const v = match k { .A => 1, .B => 2 };"],
    ["`->` arms", "const v = match k { .A -> 1, .B -> 2 };"],
    ["a trailing `,`", "const v = match k { .A :> 1, .B :> 2, };"],
    ["literal arms, mixed separators", "const v = match n { 1 :> 1, 2 => 2, else -> 3 };"],
    ["string arms", "const v = match s { \"a\" :> 1, else :> 0 };"],
    ["`T.V` arms", "const v = match k { K.A :> 1, K.B :> 0 };"],
    ["`::V` arms (two touching `:` are no lone `:`)", "const v = match k { ::A :> 1, ::B :> 0 };"],
    ["alternatives", "const v = match k { .A | .B :> 1 };"],
    ["a payload binding `.A(x) =>`", "const v = match sv { .A(x) => x, .B => 0 };"],
    ["a block arm with `=` and `;` in its BODY", "const v = match k { .A :> { const h = 1; lift h; }, .B :> 0 };"],
    ["a lambda inside a block arm", "const v = match k { .A :> { const h = (y: int) => y; lift h(1); }, .B :> 0 };"],
    ["a `=>` lambda inside `( )` in a `=>` arm (the SPEC's example)", "const v = match k { .Fast => xs.some((x) => x > 1), .Slow => false };"],
    ["a unary subject `match -n`", "const v = match -n { 1 :> 1, else :> 0 };"],
    ["a tape body", "const v = match k { .A :> [1], .B :> [2] };"],
  ];
  for (const [what, st] of clean) {
    test(what, () => {
      const src = what.includes("SPEC's example") ? fnBody(st.replace(/\.Fast/, ".A").replace(/\.Slow/, ".B")) : fnBody(st);
      expect(codes(src)).toEqual([]);
    });
  }
  test("a named payload binding `.A(x: q) :>` keeps its own report (the `:` is inside `( )`)", () => {
    expect(codes(fnBody("const v = match sv { .A(x: q) :> q, .B :> 0 };"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("an arm body holding an object literal is still an arm (the `:` after the arrow is the body's)", () => {
    // E-TYPE-STRUCT-CONTEXT: an untyped object literal — the body's own, not an arm misread
    expect(codes(fnBody("const v = match k { .A => { a: 1 }, .B => { a: 2 } };"))).toEqual(["E-TYPE-STRUCT-CONTEXT", "E-TYPE-STRUCT-CONTEXT"]);
  });
  test("a later arm after a non-pattern segment still counts (`,` starts a new arm head)", () => {
    // `{ a: 1, .A :> 2 }`: the first segment is no arm head (a key); after the `,` the second is — the keyword
    // `match`, whose arm reader then refuses the first segment (E-PARSE-ARM), never the no-arm refusal at `match`
    // (its first segment refused by the arm reader: E-PARSE-ARM for `a`, a by-name refusal for `a: 1`)
    for (const b of ["{ a, .A :> 2 }", "{ a: 1, .A :> 2 }"]) {
      const es = errs(fnBody(`const v = match k ${b};`));
      expect(es.length).toBeGreaterThan(0);
      expect(es.filter((d) => d.message.includes("carries no arm"))).toEqual([]);
    }
    expect(codes(fnBody("const v = match k { a, .A :> 2 };"))).toContain("E-PARSE-ARM");
  });
  test("`case` after a key is not an arm keyword (`{ a: case }`): the no-arm refusal", () => {
    const es = errs(fnBody("const v = match k { a: case };"));
    expect(es[0].code).toBe("E-PARSE-EXPECTED");
    expect(es[0].message).toContain("carries no arm");
  });
  test("a `case` arm still opens a match", () => {
    expect(errs(fnBody("const v = match k { case .A: 1 };")).filter((d) => d.message.includes("carries no arm"))).toEqual([]);
  });
});

describe("§18.2 no-arm refusal — literal subjects beyond `\"s\"` / `.A` / `not` (match-noarm-subjects-s487)", () => {
  const prog = (subj) => P(`<c:int=1/>\n\${\n    type K:enum = { A, B }\n    fn f(n: int) -> string { return match ${subj} { }; }\n}\n<p>x</p>`);
  for (const subj of ["true", "false", "1", "n", "@c", "\"s\"", ".A", "not"]) {
    test(`\`match ${subj} { }\` — one E-PARSE-EXPECTED naming the missing arm`, () => {
      const es = errs(prog(subj));
      expect(es.map((d) => d.code)).toEqual(["E-PARSE-EXPECTED"]);
      expect(es[0].message).toContain("carries no arm");
    });
  }
});
