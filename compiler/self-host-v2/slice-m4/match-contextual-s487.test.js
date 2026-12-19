// match-contextual-s487.test.js — lane s487-parse-next2, item 1 (g-boot-match-contextual-identifier-s487).
//
// SPEC §18.2: "The token `match` SHALL be reserved ONLY where it opens a match-expression — the
// value-return / statement position `match <subject> { <arm>+ }` whose brace block carries at least one
// arm marker (a `:>` / `=>` / `->` arm separator or a `case` arm keyword) — and as the `<match>`
// structural element (§18.0.1). Everywhere else `match` SHALL be a legal identifier." And: "a `match`
// immediately followed by an operator / `is` / `=` / `?` / `:` / `,` / `)` / `.` (the value-use tells),
// or by a `{` with no subject, or reaching a statement boundary before any arm-bearing brace block, is
// the identifier."
//
// The bootstrap read `match` as the keyword everywhere (lex.scrml isKeyword; parse.scrml opened a
// match expression at every `match`). parse.scrml matchKwIdx is now the one look-ahead every keyword
// site consults; binding sites read it through bindNameTok (isContextualName); the lexer reads a `.` or
// `/` after it as after a name (lex.scrml isContextualNameWord).
//
// Red on base 22aa1d435: every "compiles clean" case below reported E-PARSE-LOCAL / E-PARSE-EXPECTED /
// E-PARSE-FN (and E-SCOPE-001 follow-ons); `match.x` lexed as Keyword + BareVariant.
//
// s487 r1 (#2290 review M1; INTERIM, pa-ruled:S487-match-unary-subject): a unary `-` / `+` / `!` / `~`
// right after `match` begins its SUBJECT (base and impl#1 behaviour — impl#1 tokenizer.ts
// MATCH_IDENTIFIER_TELL_TOKENS leaves them out); the SPEC question (§18.2's "operator" = a binary
// value-use operator) is filed. The last describe pins the review's surviving mutants (M2 M3 M6 M14 M15 M16).
//
// s487 r2 (#2290 re-review): MED-1 — the no-arm refusal (parse.scrml matchMisreadIdx) fires only when the
// brace directly follows the END of a value (valueEndIdx: a name, number, string, variant, literal keyword,
// `)` / `]`) — PA option (b); after `?` / `:` / `=>` / `,` / `(` / `=` or an operator the brace opens a
// value of the NAME reading (`match - 1 > 0 ? { a: 1 } : { a: 2 }`, as impl#1 reads it). Red at r1
// ba35d96ad: every "tern-obj" case gave E-PARSE-EXPECTED twice. LOW-1 — `match match -x { … } { … }`: the
// inner `match` is the keyword exactly when a SECOND arm-bearing brace follows its own (armBraceAfter);
// red at r1. LOW-4 X12 — `~` lexes as no punctuation (TC.Other; §32's accumulator), so its disjunct in
// the unary set was dead code: removed (the mutant no longer exists); X2 pinned below.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadM2, frontEnd } from "./harness.js";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";

let mods;
let dir;
beforeAll(() => {
  ({ mods } = loadM2());
  dir = mkdtempSync(join(tmpdir(), "s487-match-contextual-"));
}, { timeout: 120000 });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

const allDiags = (src) => frontEnd(mods, [{ path: "s.scrml", src }]).diags;
const errorsOf = (src) => allDiags(src).filter((d) => d.severity === "Error").map((d) => d.code + ": " + d.message);
const codes = (src) => allDiags(src).filter((d) => d.severity === "Error").map((d) => d.code);
const clean = (src) => expect(errorsOf(src)).toEqual([]);
const prog = (decls) => `<program>\n\${\n${decls}\n}\n</program>\n`;

const kindOf = (k) => (typeof k === "object" && k !== null ? k.variant : k);
const lexed = (src) => mods.lex.lexFrom(src, 0, mods.lex.LexStop?.Balanced ?? { variant: "Balanced" }).tokens.map((t) => kindOf(t.kind) + ":" + t.text);

let n = 0;
async function run(src, ids) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  const res = await compileSource(file);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  const out = await runBootstrapArtifact(res.client.html, res.client.js, [], {}, [], undefined);
  return ids.map((id) => String(out.body.querySelector("#" + id)?.textContent ?? "<none>").trim());
}

const ENUM = `    type K:enum = { A, B }`;

describe("`match` is the identifier outside a match expression (§18.2)", () => {
  test("`const match = …` and a read of it", () => {
    clean(prog(`    fn f(x: int) -> int { const match: int = x; return match + 1; }`));
  });
  test("`let match` as an assignment target", () => {
    clean(prog(`    fn f(x: int) -> int { let match: int = x; match = match * 2; return match; }`));
  });
  test("a parameter named `match`", () => {
    clean(prog(`    fn f(match: int) -> int { return match - 1; }`));
  });
  test("a function named `match`, and its call (`match(…)` reaches `;` before any brace)", () => {
    clean(prog(`    fn match(a: int, b: int) -> int { return a + b; }\n    fn g() -> int { return match(1, 2); }`));
  });
  test("`match.length` — a member read (the lexer reads `.` after `match` as after a name)", () => {
    clean(prog(`    fn f(s: string) -> int { const match: string = s; return match.length; }`));
  });
  test("`match[0]` — an index", () => {
    clean(prog(`    fn f(xs: int[]) -> int { const match: int[] = xs; return match[0]; }`));
  });
  test("`match is given ? … : …` (§18.2's own example shape)", () => {
    clean(prog(`    fn f(s: string | not) -> string { const match: string | not = s; return match is given ? match : "none"; }`));
  });
  test("`match` as an argument and in a comparison", () => {
    clean(prog(`    fn id(x: int) -> int { return x; }\n    fn f(match: int) -> boolean { return id(match) == match; }`));
  });
  test("`match => …` — an arrow's one parameter", () => {
    clean(prog(`    fn f(xs: int[]) -> int[] { return xs.map(match => match + 1); }`));
  });
});

describe("`match` still opens a match expression where §18.2 reserves it", () => {
  test("value position", () => {
    clean(prog(`${ENUM}\n    fn f(k: K) -> int { const v: int = match k { .A :> 1, .B :> 2 }; return v; }`));
  });
  test("statement position", () => {
    clean(prog(`${ENUM}\n    fn f(k: K) -> int { let v: int = 0; match k { .A :> { v = 1; }, .B :> { v = 2; } } return v; }`));
  });
  test("a parenthesized subject (`match (k) { … }` — `(` is not a value-use tell)", () => {
    clean(prog(`${ENUM}\n    fn f(k: K) -> int { return match (k) { .A :> 1, .B :> 2 }; }`));
  });
  test("a subject that is a binding named `match` (`match match { … }`)", () => {
    clean(prog(`${ENUM}\n    fn f(match: K) -> int { return match match { .A :> 1, .B :> 2 }; }`));
  });
  test("a `?{ … }` SQL subject — `?` touching `{` is no conditional `?` (server-db/sql-handled-match-scrutinee-rt)", () => {
    const src = prog(`    fn f() -> int { const r: int = match ?{\`SELECT id FROM t\`}.get() { _ e :> 0, else :> 1 }; return r; }`);
    expect(errorsOf(src).filter((e) => /E-PARSE|E-STMT-MISSING|E-SCOPE-001/.test(e))).toEqual([]);
  });
  test("the `=>` arm separator is an arm marker too", () => {
    clean(prog(`${ENUM}\n    fn f(k: K) -> int { return match k { .A => 1, .B => 2 }; }`));
  });
  test("the `->` arm separator is an arm marker too (#2290 review L3 / mutant M2)", () => {
    clean(prog(`${ENUM}\n    fn f(k: K) -> int { return match k { .A -> 1, .B -> 2 }; }`));
  });
});

describe("a unary `-` / `+` / `!` / `~` after `match` begins its subject (#2290 review M1; base + impl#1 behaviour)", () => {
  test("`match -x { … }` is a match", () => {
    clean(prog(`    fn f(x: int) -> string { return match -x { -1 :> "a", _ :> "b" }; }`));
  });
  test("`match !b { … }` is a match, in a value position", () => {
    clean(prog(`    fn f(b: boolean) -> int { const v: int = match !b { true :> 1, false :> 2 }; return v; }`));
  });
  test("`match +x { … }` is read as a match (its subject's unary `+` is the bootstrap's own report — not a `match` refusal)", () => {
    const es = errorsOf(prog(`    fn f(x: int) -> string { return match +x { 1 :> "a", _ :> "b" }; }`));
    // s489-parse-f: unary `+` is read and refused by name (was E-PARSE-EXPR "found `+`")
    expect(es.length).toBe(1);
    expect(es[0]).toStartWith("E-BOOTSTRAP-UNSUPPORTED: unary `+` is not in the bootstrap yet");
    expect(es.join("\n")).not.toContain("NAME `match`");
    expect(es.join("\n")).not.toContain("`match` is not declared");
  });
  test("`match ~x { … }` is read as a match (its subject's `~` is refused by name — §32, not in the bootstrap)", () => {
    const es = errorsOf(prog(`    fn f(x: int) -> string { return match ~x { -1 :> "a", _ :> "b" }; }`));
    expect(es.length).toBe(1);
    expect(es[0]).toContain("E-BOOTSTRAP-UNSUPPORTED");
    expect(es[0]).toContain("`~");
  });
  test("with no arm-bearing brace the name stays a name: `match - 1`, `match + 1`", () => {
    clean(prog(`    fn f(match: int) -> int { const y: int = match + 1; return match - y; }`));
  });
  test("`match -x { }` — a brace with no arm: the §18.2 refusal by name", () => {
    const src = prog(`    fn f(x: int) -> int { match -x { } return 1; }`);
    expect(codes(src)).toEqual(["E-PARSE-EXPECTED"]);
    expect(errorsOf(src)[0]).toContain("carries no arm");
  });
});

describe("a `match` read as the name in a match expression's shape is refused by name (fail closed, no cascade)", () => {
  test("`match k { }` — a brace with no arm marker: one E-PARSE-EXPECTED naming §18.2", () => {
    const src = prog(`${ENUM}\n    fn f(k: K) -> int { match k { } return 1; }`);
    expect(codes(src)).toEqual(["E-PARSE-EXPECTED"]);
    expect(errorsOf(src)[0]).toContain("carries no arm");
    expect(errorsOf(src)[0]).toContain("does not open a `match` expression");
    expect(errorsOf(src)[0]).not.toContain("__scrml_");
  });
  test("a zero-arm `match v { }` over an empty enum (§18.2 `arm-list ::= match-arm (',' match-arm)*` — one arm at least) is the same refusal", () => {
    const src = prog(`    type V:enum = { }\n    fn f(v: V) -> int { return match v { }; }`);
    expect(codes(src)).toEqual(["E-PARSE-EXPECTED"]);
  });
  test("`match(…)` and `match + …` with a brace later are NOT that shape (no false refusal)", () => {
    clean(prog(`    fn match(a: int) -> int { return a; }\n    fn f(x: int) -> int { if (match(x) > 0) { return 1; } return 0; }`));
  });
});

describe("the lexer: a `.` touching `match` reads the name; a `/` after it divides; a spaced `.` is the subject's", () => {
  test("`match.x` is a member read, not a bare variant", () => {
    expect(lexed("match.x")).toEqual(["Keyword:match", "Dot:.", "Ident:x", "Eof:"]);
  });
  test("`match / 2` and `match/2` divide", () => {
    expect(lexed("match / 2")).toEqual(["Keyword:match", "Slash:/", "NumberLit:2", "Eof:"]);
    expect(lexed("match/2")).toEqual(["Keyword:match", "Slash:/", "NumberLit:2", "Eof:"]);
  });
  test("a spaced `match .A` keeps the bare-variant subject", () => {
    expect(lexed("match .A")).toEqual(["Keyword:match", "BareVariant:.A", "Eof:"]);
  });
});

describe("subjects that begin with punctuation other than `(` / `[`", () => {
  test("a leading-dot number `match .5 { … }` (parse-dot-number-s487)", () => {
    clean(prog(`    fn f() -> string { return match .5 { 0.5 :> "a", _ :> "b" }; }`));
  });
  test("a `match` subject read as a member of `match` (`match match.n { … }`)", () => {
    clean(prog(`    type S:struct = { n: int }\n    fn f(match: S) -> string { return match match.n { 1 :> "a", _ :> "b" }; }`));
  });
});

describe("pins for the #2290 review's surviving mutants", () => {
  test("M3 — the subject scan stops at a depth-0 `,`: a call `match (1, 2)` beside a later real `match`", () => {
    clean(prog(`${ENUM}\n    fn match(a: int, b: int) -> int { return a + b; }\n    fn pick(a: int, b: int) -> int { return a; }\n    fn f(k: K) -> int { return pick(match (1, 2), match k { .A :> 1, .B :> 2 }); }`));
  });
  test("M6 — a `<#id>` request reference begins a subject (`match <#r>.loading { … }`)", () => {
    const D = "$" + "{";
    clean(`<program>\n    let <a:int=1/>\n    let <x:int=0/>\n    fn f(n: int) -> int { return n + 1; }\n    <request id="r">${D} @x = f(@a); }</request>\n    <main><p>${D}match <` + `#r>.loading { true :> "l", false :> "d" }}</p></main>\n</program>\n`);
  });
  test("M14 — a non-handler `${ … }` led by the NAME `match` is one expression's report, not a statement list", () => {
    const D = "$" + "{";
    const src = `<program>\n${D}\n    fn f(match: int) -> int { return match; }\n}\n<p title=${D} match k }>x</p>\n</program>\n`;
    const cs = codes(src);
    expect(cs).toContain("E-PARSE-TRAILING");
    expect(cs).not.toContain("E-STMT-MISSING-SEMICOLON");
  });
  test("M15 — `match match - 1 { … }`: the inner `match` is the NAME (the subject), subtracted from", () => {
    clean(prog(`    fn f(match: int) -> string { return match match - 1 { 0 :> "z", _ :> "n" }; }`));
  });
  test("M16 — an arm marker counts only at the block's own depth: `match k { g(a :> 1) }` is no match", () => {
    const es = errorsOf(prog(`${ENUM}\n    fn g(x: int) -> int { return x; }\n    fn f(k: K, a: int) -> int { match k { g(a :> 1) } return 1; }`));
    expect(es[0]).toContain("E-PARSE-EXPECTED");
    expect(es[0]).toContain("carries no arm");
  });
});

describe("the values run", () => {
  test("a `match` binding and a real `match` in one program", async () => {
    const src = `<program>
\${
    type K:enum = { A, B }
    fn twice(match: int) -> int { const r: int = match * 2; return r; }
    fn pick(k: K) -> string { const match: string = "m"; return match + (match k { .A :> "a", .B :> "b" }); }
}
<p id="a">\${twice(21)}</p>
<p id="b">\${pick(K.B)}</p>
</program>
`;
    expect(await run(src, ["a", "b"])).toEqual(["42", "mb"]);
  }, 60000);
  test("`match -x { … }` and `match !b { … }` run as matches (#2290 review M1)", async () => {
    const src = `<program>
\${
    fn neg(x: int) -> string { return match -x { -1 :> "a", _ :> "b" }; }
    fn nb(b: boolean) -> int { const v: int = match !b { true :> 1, false :> 2 }; return v; }
}
<p id="c">\${neg(1)}</p>
<p id="d">\${nb(false)}</p>
</program>
`;
    expect(await run(src, ["c", "d"])).toEqual(["a", "1"]);
  }, 60000);
});

// s487 r2 (#2290 re-review MED-1 / LOW-1 / LOW-4).
describe("a brace after an operator is no arm block: the NAME `match` in a ternary with object arms (#2290 re-review MED-1)", () => {
  const O = `    type O:struct = { a: int }`;
  for (const [label, body] of [
    ["`-` in a const initializer (repro-H tern-obj-minus)", `fn f(match: int) -> O { const o: O = match - 1 > 0 ? { a: 1 } : { a: 2 }; return o; }`],
    ["`+` in a const initializer", `fn f(match: int) -> O { const o: O = match + 1 > 0 ? { a: 1 } : { a: 2 }; return o; }`],
    ["`-` in a return", `fn f(match: int) -> O { return match - 1 > 0 ? { a: 1 } : { a: 2 }; }`],
    ["`*` (a binary-only operator)", `fn f(match: int) -> O { return match * 2 > 0 ? { a: 1 } : { a: 2 }; }`],
    ["`-` then a comparison and `&&` before `?`", `fn f(match: int, b: boolean) -> O { return match - 1 > 0 && b ? { a: 1 } : { a: 2 }; }`],
  ]) {
    test(label + " compiles clean", () => { clean(prog(`${O}
    ${body}`)); });
  }
  test("a real `match` nested in an object arm of the NAME's ternary", () => {
    clean(prog(`    type S:struct = { a: string }
    fn f(match: int) -> S { return match - 1 > 0 ? { a: match match { 1 :> "x", else :> "y" } } : { a: "z" }; }`));
  });
  test("a no-arm brace right after a value is still refused by name: `match -x { }`, `match -(x) { }`, `match -xs[0] { }`, `match -1 { }`", () => {
    for (const subj of ["-x", "-(x)", "-xs[0]", "-1"]) {
      const src = prog(`    fn f(x: int, xs: int[]) -> int { match ${subj} { } return 1; }`);
      expect(codes(src)).toEqual(["E-PARSE-EXPECTED"]);
      expect(errorsOf(src)[0]).toContain("carries no arm");
    }
  });
  test("the object-arm ternary runs: the name's value picks the arm", async () => {
    const src = `<program>
\${
    type O:struct = { a: int }
    fn f(match: int) -> O { const o: O = match - 1 > 0 ? { a: 1 } : { a: 2 }; return o; }
    fn g(n: int) -> int { const o: O = f(n); return o.a; }
}
<p id="e">\${g(5)}</p>
<p id="f">\${g(0)}</p>
</program>
`;
    expect(await run(src, ["e", "f"])).toEqual(["1", "2"]);
  }, 60000);
});

describe("`match match …`: the inner `match` is the keyword exactly when a second arm-bearing brace follows (#2290 re-review LOW-1)", () => {
  test("`match match -x { … } { … }` — two arm blocks: the inner is a match, the outer's subject", () => {
    clean(prog(`    fn f(x: int) -> string { return match match -x { 1 :> 1, else :> 2 } { 1 :> "a", else :> "b" }; }`));
  });
  test("`match match - 1 { … }` — one arm block: the inner is the NAME, subtracted from (M15 stays)", () => {
    clean(prog(`    fn f(match: int) -> string { return match match - 1 { 0 :> "z", _ :> "n" }; }`));
  });
  test("a following brace with no arm does not make the inner a keyword: `match match - 1 { … }` then a plain block", () => {
    clean(prog(`    fn f(match: int) -> string { const s: string = match match - 1 { 0 :> "z", _ :> "n" }; if (match > 0) { return s; } return "q"; }`));
  });
  test("a brace with NO arm directly after the arm block (a block statement) keeps the inner `match` the name", () => {
    clean(prog(`    fn f(match: int) -> int { let r: int = 0; match match - 1 { 0 :> { r = 1; }, _ :> { r = 2; } } { r = r + 1; } return r; }`));
  });
  test("X2 — the exception is `-` / `+` only: `match match !b { … }` (one arm block) reads the inner as the keyword, so the outer lacks its arms", () => {
    const es = errorsOf(prog(`    fn f(b: boolean) -> string { return match match !b { true :> "a", else :> "b" }; }`));
    expect(es).toEqual(["E-PARSE-EXPECTED: expected `{` to open the `match` arms, found `;`"]);
  });
  test("`match match !b { … } { … }` is clean", () => {
    clean(prog(`    fn f(b: boolean) -> string { return match match !b { true :> 1, else :> 2 } { 1 :> "a", else :> "b" }; }`));
  });
  test("the nested form runs", async () => {
    const src = `<program>
\${
    fn g(x: int) -> string { return match match -x { -1 :> 1, else :> 2 } { 1 :> "one", else :> "two" }; }
}
<p id="g">\${g(1)}</p>
<p id="h">\${g(3)}</p>
</program>
`;
    expect(await run(src, ["g", "h"])).toEqual(["one", "two"]);
  }, 60000);
});

// s489-parse-a (#2290 r2 review LOW-A, mutants Z4 / Z5; NIT-1). valueEndIdx's string / variant /
// template and literal-keyword disjuncts each decide a no-arm refusal: without them the brace after
// such a subject is not "directly after the end of a value", the `match` is read as the name, and the
// refusal becomes a cascade. NIT-1 said the template disjunct was unreachable — a template SUBJECT is
// (`match \`a\` { }` lexes as a tagged template, E-BOOTSTRAP-UNSUPPORTED, before this check), but a
// subject that ENDS in a template reaches it: `match x + \`a\` { }`. Pinned rather than removed.
describe("the no-arm refusal after each kind of value end (valueEndIdx; #2290 r2 LOW-A, Z4 / Z5)", () => {
  const refused = (body) => {
    const src = prog(`${ENUM}\n    ${body}`);
    expect(errorsOf(src).length).toBe(1);
    expect(errorsOf(src)[0]).toContain("E-PARSE-EXPECTED");
    expect(errorsOf(src)[0]).toContain("carries no arm");
  };
  test("a string subject: `match \"s\" { }` (Z4)", () => {
    refused(`fn f(x: int) -> string { return match "s" { }; }`);
  });
  test("a bare-variant subject: `match .A { }` (Z4)", () => {
    refused(`fn f(x: int) -> string { return match .A { }; }`);
  });
  test("a subject that ends in a template: `match x + \`a\` { }`, `match x + \`a\${x}\` { }` (Z4; NIT-1)", () => {
    refused(`fn f(x: string) -> string { return match x + \`a\` { }; }`);
    refused(`fn f(x: string) -> string { return match x + \`a\${x}\` { }; }`);
  });
  test("a literal-keyword subject: `match not { }`, `match true { }`, `match false { }`, `match this { }` (Z5; #2327 r1 LOW-1)", () => {
    refused(`fn f(x: int) -> string { return match not { }; }`);
    refused(`fn f(x: int) -> string { return match true { }; }`);
    refused(`fn f(x: int) -> string { return match false { }; }`);
    refused(`fn f(x: int) -> string { return match this { }; }`);
  });
  test("the same subjects with an arm are matches (no false refusal)", () => {
    clean(prog(`${ENUM}\n    fn f(x: string) -> string { return match x + \`a\` { "ba" :> "y", else :> "z" }; }`));
    clean(prog(`${ENUM}\n    fn f(x: int) -> string { return match "s" { "s" :> "y", else :> "z" }; }`));
  });
});
