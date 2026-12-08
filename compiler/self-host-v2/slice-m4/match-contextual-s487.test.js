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
  test("the `=>` and `->` arm separators are arm markers too", () => {
    clean(prog(`${ENUM}\n    fn f(k: K) -> int { return match k { .A => 1, .B => 2 }; }`));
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
  test("`match -x { … }` — an operator right after `match` is a value-use tell: one E-PARSE-EXPECTED", () => {
    const src = prog(`    fn f(x: int) -> int { return match -x { 1 :> 1, else :> 2 }; }`);
    expect(codes(src)).toEqual(["E-PARSE-EXPECTED"]);
    expect(errorsOf(src)[0]).toContain("parenthesize it");
    expect(errorsOf(src)[0]).not.toContain("__scrml_");
  });
  test("`!` likewise, in a value position", () => {
    const src = prog(`    fn f(b: boolean) -> int { const v: int = match !b { true :> 1, false :> 2 }; return v; }`);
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
});
