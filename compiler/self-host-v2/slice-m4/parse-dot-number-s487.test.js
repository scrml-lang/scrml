// parse-dot-number-s487.test.js — lane s487-parse-next, item 5: a leading-dot number literal
// (`.5`) in logic (lex.scrml classify / emitDotNumberStep, malformedNumberWhy; parse.scrml
// parsePattern).
//
// Governing text. §7.2: "All JavaScript that is valid in a Bun execution context is valid inside
// `${ }`, except the constructs §7.2.1 excludes" (§7.2.1 excludes no literal form). ECMAScript
// DecimalLiteral :: `. DecimalDigits ExponentPart?` — `.5` is the number 0.5, and a `.` before a
// digit begins a number wherever the lexer sees one in value position (a `.` after a value is
// member access: `a.5` stays refused). The `.Variant` shorthand (§18) is `.` + a NAME, so
// `.5` is never a variant (§14.4: "Enum variant names SHALL begin with an uppercase letter").
// Red on main: every `.5` was E-PARSE-EXPR "expected an expression, found `.`".
//
// s487-parse-q8 (owner ruling Q8, ruling:user-voice-scrml.md-S487-q8-dot-number-arm-build) — in a
// `match` arm's PATTERN too: §18.16.1 "literal-arm-pattern ::= string-literal | number-literal |
// boolean-literal", §18.16.2 "Number literal arms are numeric literals in arm-pattern position".
// `.5 :>` / `-.5 :>` are the number patterns 0.5 / -0.5 (the INTERIM refusal is removed).
// Red before: E-BOOTSTRAP-UNSUPPORTED "a leading-dot number … as an arm's pattern …".

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 120000 });
afterEach(() => expectNoPageErrors());

const run = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  return { ...r, diags: r.diags.filter((d) => d.code !== "E-DG-002") };
};
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const $ = (sel) => document.querySelector(sel);

const P = (fns, extra = "") => `<program>
    let <msg:string="none"/>
    let <x:number=.5/>
${fns}
    <main>
        <button id="go" onclick=go()>go</button>
        <button id="h" onclick={ @x = .25; }>h</button>
        <p id="m">\${@msg}</p>
        <p id="x">\${@x}</p>
${extra}
    </main>
</program>
`;
const fb = (s) => P(`    function go() { ${s} }`);

describe("item 5 — a leading-dot number is the number (§7.2, ECMAScript DecimalLiteral)", () => {
  for (const s of [
    "const a: number = .5; @x = a;",
    "@x = 1 - .5;",
    "@x = -.5;",
    "const a: number[] = [.5, .25e1]; @x = a[1];",
    "@x = .5 * 2;",
    "if (@x > .1) { @msg = \"big\"; }",
  ]) {
    test(`\`${s}\` compiles (red on main)`, () => {
      expect(errs(fb(s)).map((d) => d.code + " " + d.message)).toEqual([]);
    });
  }

  test("it runs as the number it is: `.5`, `1 - .5`, `.25e1`, a cell's own value, a handler", async () => {
    const src = fb("const a: number[] = [1 - .5, .25e1, -.5]; @msg = `${a[0]} ${a[1]} ${a[2]}`; @x = @x + .5;");
    const r = run(src);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "dot-number");
    expect($("#x").textContent).toBe("0.5");
    click($("#go"));
    expect($("#m").textContent).toBe("0.5 2.5 -0.5");
    expect($("#x").textContent).toBe("1");
    click($("#h"));
    expect($("#x").textContent).toBe("0.25");
  });

  test("a malformed one is refused once, at the literal, with its reason", () => {
    const ds = errs(fb("const a: number = .5x; @x = a;"));
    expect(ds.map((d) => d.code)).toEqual(["E-PARSE-EXPR"]);
    expect(ds[0].message).toContain("`.5x` is not a numeric literal: `.5` is followed directly by `x`");
  });

  test("in member position a `.` stays member access: `@x.5` is refused as before", () => {
    const ms = errs(fb("@x = @x.5;")).map((d) => d.message);
    expect(ms).toContain("expected an expression, found `.`");
  });

  test("the range glyph is unchanged: `0..5` is still `0`, `..`, `5`", () => {
    expect(errs(fb("const r: int = 0..5;")).map((d) => d.code)).toEqual(["E-RANGE-OUTSIDE-LOOP-HEAD"]);
  });

  test("in a `match` arm's pattern a leading-dot number is the number pattern (§18.16.1, ruling Q8; red before)", () => {
    for (const s of [
      "@msg = match @x { .5 :> \"a\", _ :> \"b\" };",
      "@msg = match @x { -.5 :> \"a\", _ :> \"b\" };",
      "@msg = match @x { .25 | .5 :> \"a\", _ :> \"b\" };",
      "@msg = match @x { 1 | -.5 :> \"a\", .5e1 :> \"c\", _ :> \"b\" };",
    ]) {
      expect(errs(fb(s)).map((d) => d.code + " " + d.message), s).toEqual([]);
    }
    // the leading-zero spelling is the literal pattern it always was
    expect(errs(fb("@msg = match @x { 0.5 :> \"a\", _ :> \"b\" };"))).toEqual([]);
  });

  test("`.5` and `0.5` are one number pattern: the second arm is the same literal as the first", () => {
    const a = run(fb("@msg = match @x { .5 :> \"a\", 0.5 :> \"c\", _ :> \"b\" };")).diags.map((d) => d.code);
    const b = run(fb("@msg = match @x { 0.5 :> \"a\", 0.5 :> \"c\", _ :> \"b\" };")).diags.map((d) => d.code);
    expect(a).toEqual(b);
    expect(b.length).toBeGreaterThan(0);
  });

  test("a malformed leading-dot number in an arm's pattern is still refused once, with its reason", () => {
    const ds = errs(fb("@msg = match @x { .5x :> \"a\", _ :> \"b\" };"));
    expect(ds.filter((d) => d.code === "E-PARSE-EXPR").length).toBe(1);
    expect(ds.map((d) => d.code)).not.toContain("E-BOOTSTRAP-UNSUPPORTED");
  });

  test("it runs: `.5 :>` / `-.5 :>` match 0.5 / -0.5", async () => {
    const src = P(`    function go() { @msg = match @x { -.5 :> "neg", .5 :> "half", _ :> "other" }; @x = -.5; }
    function h2() { @msg = @msg + (match @x { -.5 :> "+neg", .5 :> "+half", _ :> "+other" }); }`,
      `        <button id="h2" onclick=h2()>h2</button>`);
    const r = run(src);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "dot-number-arm");
    click($("#go"));
    expect($("#m").textContent).toBe("half");
    click($("#h2"));
    expect($("#m").textContent).toBe("half+neg");
  });

  test("a leading-dot number as the `match` subject and in an arm's VALUE is the number", () => {
    expect(errs(fb("@msg = match .5 { 0.5 :> \"a\", _ :> \"b\" };"))).toEqual([]);
    expect(errs(fb("@x = match @msg { \"a\" :> .5, _ :> 1 };"))).toEqual([]);
  });
});
