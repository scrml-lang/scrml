// not-sign-hint-s487.test.js — s487-not-hint: owner ruling Q13 option C
// (ruling:user-voice-scrml.md-S487-q13-not-minus-hint, owner "C, go").
//
// "Keep the binary reading, but when the left side of `-` or `+` is `not`, add a line to whichever
// error fires: '`not` is the absence value, not negation; to negate, use `!`.'" So `not -5` stays the
// binary `not - 5` (§7.2.2 rule 4, §42.1; no grammar change), and the reports it already raised gain
// the hint: E-UNQUOTED-DISPLAY-TEXT for a body-top statement (§40.8 literal-only), and
// E-OPERATOR-OPERAND-TYPE inside code. Resolves g-not-before-signed-operand-reading-s487.
//
// Pinned decision: the hint fires when the LEFT operand is the `not` literal itself. Parentheses leave
// no AST node, so `(not) - 5` gets it too (its left side is `not` all the same). A name or cell that
// merely HOLDS `not` (`let a = not; a - 5`) keeps the plain message: its source never wrote `not -`.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "../slice-m2/harness.js";
import { frontEndStdlib } from "../slice-m2/lowered.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 180000 });

const run = (src) => frontEndStdlib(mods, [{ path: "s.scrml", src }], "s.scrml");
const errs = (r) => r.diags.filter((d) => d.severity !== "Warning" && d.severity !== "Info");
const codes = (r) => errs(r).map((d) => d.code);
const P = (body) => `<program>\n${body}\n</program>\n`;
const HINT = "`not` is the absence value, not negation; to negate, use `!`";
const withCode = (r, code) => errs(r).filter((d) => d.code === code);

describe("Q13 — a body-top `not -5` statement: E-UNQUOTED-DISPLAY-TEXT gains the hint", () => {
  for (const line of ["not -5;", "not +5;", "not - 5;", "not -.5;", "not -5", "not -(1);", "(not) - 5;"]) {
    test(`\`${line}\``, () => {
      const r = run(P(line));
      expect(codes(r)).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
      expect(errs(r)[0].message).toContain(HINT);
    });
  }

  test("a run of two lines, one of them `not -5`: ONE report, with the hint", () => {
    const r = run(P(`404;\nnot -5;`));
    expect(codes(r)).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
    expect(errs(r)[0].message).toContain(HINT);
  });

  test("the hint does not leak to a later run with no `not -`", () => {
    const r = run(P(`not -5;\nlet <x:int=1/>\n-1;`));
    const ds = withCode(r, "E-UNQUOTED-DISPLAY-TEXT");
    expect(ds.length).toBe(2);
    expect(ds[0].message).toContain(HINT);
    expect(ds[1].message).not.toContain(HINT);
  });

  test("control: `5 - 3;` and `\"a\" - 1;` (no `not`) — plain message", () => {
    for (const line of ["5 - 3;", "\"a\" - 1;", "-1;", "not;"]) {
      const r = run(P(line));
      expect(codes(r)).toEqual(["E-UNQUOTED-DISPLAY-TEXT"]);
      expect(errs(r)[0].message).not.toContain(HINT);
    }
  });

  test("control: `not 5;` stays E-TYPE-045 (a prefix `not`), no hint", () => {
    const r = run(P(`not 5;`));
    expect(codes(r)).toContain("E-TYPE-045");
    for (const d of errs(r)) expect(d.message).not.toContain(HINT);
  });
});

describe("Q13 — `not - x` in code: E-OPERATOR-OPERAND-TYPE gains the hint", () => {
  test("`x = not -5` in a function", () => {
    const r = run(P(`\${ function f() -> int { let x: int = 0; x = not -5; return x; } }`));
    const ds = withCode(r, "E-OPERATOR-OPERAND-TYPE");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain(HINT);
  });

  test("`@x = not - y`", () => {
    const r = run(P(`let <x:int=0/>\n\${ function f(y: int) { @x = not - y; } }`));
    const ds = withCode(r, "E-OPERATOR-OPERAND-TYPE");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain(HINT);
  });

  test("`not + 1` (the `+` arm)", () => {
    const r = run(P(`\${ function f() -> int { return not + 1; } }`));
    const ds = withCode(r, "E-OPERATOR-OPERAND-TYPE");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain(HINT);
  });

  test("a body-top code statement `not -x;` (a name operand): its E-OPERATOR-OPERAND-TYPE has the hint", () => {
    const r = run(P(`not -x;`));
    const ds = withCode(r, "E-OPERATOR-OPERAND-TYPE");
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain(HINT);
  });

  test("control: `\"a\" - 1` — plain message", () => {
    const r = run(P(`\${ function f() -> int { return "a" - 1; } }`));
    const ds = withCode(r, "E-OPERATOR-OPERAND-TYPE");
    expect(ds.length).toBe(1);
    expect(ds[0].message).not.toContain(HINT);
  });

  test("control: a local holding `not` (`a - 5`) — plain message", () => {
    const r = run(P(`\${ function f() -> int { const a = not; return a - 5; } }`));
    const ds = withCode(r, "E-OPERATOR-OPERAND-TYPE");
    expect(ds.length).toBe(1);
    expect(ds[0].message).not.toContain(HINT);
  });

  test("control: `5 - not` (`not` on the RIGHT) — plain message", () => {
    const r = run(P(`\${ function f() -> int { return 5 - not; } }`));
    const ds = withCode(r, "E-OPERATOR-OPERAND-TYPE");
    expect(ds.length).toBe(1);
    expect(ds[0].message).not.toContain(HINT);
  });
});
