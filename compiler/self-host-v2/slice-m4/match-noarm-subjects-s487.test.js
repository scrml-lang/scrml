// match-noarm-subjects-s487.test.js — lane s487-analyze-next4, item 3 (#2290 r2 review LOW-A): pin the
// §18.2 no-arm refusal for the subjects the #2290 tests left unpinned — a string, a variant and the `not`
// literal keyword (`match "s" { }`, `match .A { }`, `match not { }`). Mutants Z4 / Z5 of that
// review (dropping the string / variant / literal-keyword ends from parse.scrml valueEndIdx) survived the
// suite; reverted, the brace after such a subject is no longer read as directly following a value, and the
// program is not refused by name (repro ~/.cache/scrml/review/s487-2290rev/r2/q/z45.json).
//
// SPEC §18.2: "The token `match` SHALL be reserved ONLY where it opens a match-expression — the
// value-return / statement position `match <subject> { <arm>+ }` whose brace block carries at least one
// arm marker"; `arm-list ::= match-arm (',' match-arm)*` (one arm at least). A `match <value> { }` whose
// brace carries no arm opens no `match` expression — refused by name, E-PARSE-EXPECTED, once.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error");
const prog = (subj) => `<program>\n\${\n    type K:enum = { A, B }\n    type O:struct = { a: int }\n    fn f(x: int) -> string { return match ${subj} { }; }\n}\n</program>\n`;

describe("s487-analyze-next4 — the §18.2 no-arm refusal after a string, variant or `not` subject (#2290 r2 LOW-A)", () => {
  for (const [label, subj] of [
    ["a string `match \"s\" { }`", `"s"`],
    ["a variant `match .A { }`", ".A"],
    ["the literal keyword `match not { }`", "not"],
  ]) {
    test(label + ": one E-PARSE-EXPECTED naming the missing arm", () => {
      const r = errs(prog(subj));
      expect(r.map((d) => d.code)).toEqual(["E-PARSE-EXPECTED"]);
      expect(r[0].message).toContain("carries no arm");
      expect(r[0].message).toContain("does not open a `match` expression");
    });
  }
  // A template subject is not pinned here: `match \`a\` { }` reads `match` as the NAME (no arm-bearing brace,
  // §18.2) followed by a template — a tagged template, refused by name (E-BOOTSTRAP-UNSUPPORTED) — so
  // valueEndIdx's template branch is never reached from this shape (#2290 r2 NIT: "unreachable").
  test("an arm-bearing brace after a template subject is a `match`", () => {
    expect(errs(`<program>\n\${\n    fn f(x: int) -> int { return match \`a\${x}\` { "a1" :> 1, else :> 2 }; }\n}\n</program>\n`).map((d) => d.code)).toEqual([]);
  });
});
