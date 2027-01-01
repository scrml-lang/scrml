/**
 * Tests for `scrml fix` — the mechanical §66.21 rules (change-id s449-scrml-fix-s66-twins,
 * S449 corpus-dialect rulings 2 + 6). compiler/src/commands/fix-s66.js + commands/fix.js.
 *
 * Every rule: a before/after fixture, idempotence (a second run makes no edit and reports
 * nothing new), and a non-mechanical form left untouched + reported.
 *
 *   §1 rhs-decl — locked vs `let` from the write set (assignment, update, compound op, bind:,
 *      reset, field write, mutating method, write-implying modifier); the amended §66.21 rule
 *      (a reactive initializer never silently becomes derived); types (number / inferred /
 *      annotated / bare variant / scalar arrays)
 *   §2 const-cell
 *   §3 engine-simple (+ `<*v/>` when a state-child has a body)
 *   §4 program-wrap / program-move / unwrap-logic
 *   §5 non-mechanical forms: untouched + reported
 *   §6 a §66-dialect file is left alone (idempotence on canonical input)
 *   §7 the CLI: --dry-run, --check, in-place write, --json
 */

import { describe, test, expect, mock } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, cpSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { resolveModulePathNative } from "../../src/module-resolver.js";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fixS66, S66_RULES, hasS66Opener, astWrites, commentSpans, lexicalWritten, lifecycleNamedCells, moduleEdges, writeEvents, isInside, decideIntCells, optionalAsUnion, structFieldTypes, useEvents, useBindings } from "../../src/commands/fix-s66.js";
import * as FIX_S66 from "../../src/commands/fix-s66.js";
import { parseExprToNode } from "../../src/expression-parser.ts";
import { tokenizeLogic } from "../../src/tokenizer.ts";
import { runFixCommand, classifyEntry, lineDiff, resolveProject, applyFixRules, parseFixArgs } from "../../src/commands/fix.js";
import { compileScrml } from "../../src/api.js";
import { splitBlocks } from "../../src/block-splitter.js";
import { buildAST } from "../../src/ast-builder.js";

// The §66 rules are tested here on their own; the S469 terminator rules (stmt-semi / arm-comma, S480)
// have their own file (fix-terminators.test.js), so the default run here leaves them out.
const NO_TERMINATORS = S66_RULES.filter((r) => r !== "stmt-semi" && r !== "arm-comma");
const fix = (src, opts = {}) => fixS66(src, { filePath: "t.scrml", rules: NO_TERMINATORS, ...opts });

/**
 * Run `scrml fix <target> --s66 --write` and return the text of `file`. When `refused`, the project
 * does not compile: assert the CLI refuses it (exit 3, `file` byte-identical, the refusal named) and
 * return the output of the rule run the CLI would otherwise have made (`applyFixRules`).
 */
function cliOrRefused(target, file, original, refused) {
  const err = [];
  const code = runFixCommand([target, "--s66", "--write"], { out: () => {}, err: (s) => err.push(s) });
  if (!refused) {
    expect(code).toBe(0);
    return readFileSync(file, "utf8");
  }
  expect(code).toBe(3);
  expect(readFileSync(file, "utf8")).toBe(original);
  expect(err.join("\n")).toContain("refused — the file does not compile");
  return applyFixRules(file, original, file, parseFixArgs([file, "--s66", "--write"])).r.output;
}

/** Run, assert no blockers, assert idempotent; return the output. */
function clean(src, opts) {
  const r = fix(src, opts);
  expect(r.blockers).toEqual([]);
  const r2 = fix(r.output, opts);
  expect(r2.output).toBe(r.output);
  expect(r2.blockers).toEqual([]);
  expect(r2.applied.filter((a) => a.rule !== "pre-migrate")).toEqual([]);
  return r.output;
}

/** Run, assert the source is untouched at the blocker and a blocker names `needle`. */
function blocked(src, needle, opts) {
  const r = fix(src, opts);
  expect(r.blockers.map((b) => b.reason).join("\n")).toContain(needle);
  return r;
}

const wrapP = (body) => `<program>\n${body}\n</program>\n`;
// S239 r4 HIGH-C (r5): the reason an O35(d) cell whose §66.3 type is `int` is refused (never `:number`).
const O35_INT = "whose §66.3 type is `int` (rule 5)";
// S486 (ruling:user-voice-scrml.md-S486-fix-literal-int-from-uses): an untyped `int`-valued cell is
// `:int` / `:number` from its uses; the reason a cell is refused when that is not mechanical.
const INT_USES = "`int` vs `number` is not mechanical";
const UNKNOWN_USES = "a file impl#1 cannot read or resolve may use it";
/** Run; assert the untyped int-valued cell `cell` (its source line) is untouched and refused for `needle`. */
function refusedInt(src, cell, needle = INT_USES, opts) {
  const r = blocked(src, needle, opts);
  expect(r.output).toContain(cell);
  return r;
}

describe("§1 rhs-decl", () => {
  test("never written + literal → LOCKED; untyped number spells :number (impl#1 has no int inference)", () => {
    const out = clean(wrapP(`<step> = 1\n<p>\${@step}</p>`));
    expect(out).toContain("<step:number=1/>");
    expect(out).not.toContain("let <step");
  });

  test("strings and booleans infer (no annotation written)", () => {
    const out = clean(wrapP(`<name> = "Ada"\n<on> = true\n<p>\${@name}\${@on}</p>`));
    expect(out).toContain(`<name="Ada"/>`);
    expect(out).toContain(`<on=true/>`);
  });

  test("an annotation is kept verbatim: <n>: int = 5 → <n:int=5/>", () => {
    expect(clean(wrapP(`<n>: int = 5\n<p>\${@n}</p>`))).toContain("<n:int=5/>");
  });

  for (const [label, write] of [
    ["assignment", "@c = 2"],
    ["compound operator", "@c += 2"],
    ["postfix update", "@c++"],
    ["prefix update", "--@c"],
    ["reset", "reset(@c)"],
  ]) {
    test(`written by ${label} → let`, () => {
      const out = clean(wrapP(`<c> = 0\nfunction f() { ${write} }\n<button onclick=f()>x</button>\n<p>\${@c}</p>`));
      expect(out).toContain("let <c:number=0/>");
    });
  }

  test("written by bind: → let", () => {
    const out = clean(wrapP(`<name> = ""\n<input bind:value=@name/>`));
    expect(out).toContain(`let <name=""/>`);
  });

  test("written through a field → let", () => {
    const out = clean(wrapP(`<s> = "a"\nfunction f() { @s.x = 1 }\n<button onclick=f()>x</button>`));
    expect(out).toContain(`let <s="a"/>`);
  });

  test("a write-implying modifier (`server`, `persist=`, `debounced=`…) → let, carried into the opener", () => {
    const out = clean(wrapP(`<v debounced=1s> = "a"\n<p>\${@v}</p>`));
    expect(out).toContain(`let <v="a" debounced=1s/>`);
    // S486 r1: `debounced=` times the program's own writes — an int cell's writes are judged as usual
    expect(clean(wrapP(`<v debounced=1s> = 0\n<p>\${@v}</p>`))).toContain("let <v:number=0 debounced=1s/>");
    // a `server` / `persist` cell's value comes from outside the program's writes: unclear → refused
    refusedInt(wrapP(`<v server> = 0\n<p>\${@v}</p>`), "<v server> = 0", "a `server` / `persist` cell");
  });

  test("a `^{}` meta block makes every cell written", () => {
    const out = clean(wrapP(`<k> = "a"\n^{ emit("x") }\n<p>\${@k}</p>`));
    expect(out).toContain(`let <k="a"/>`);
    // S486: `^{}` can read any cell at runtime — an untyped int cell's uses are not mechanical
    refusedInt(wrapP(`<k> = 1\n^{ emit("x") }\n<p>\${@k}</p>`), "<k> = 1", "`^{}` meta block can read any cell");
  });

  test("S449 ruling 2 (amended §66.21): a REACTIVE initializer on a never-written cell → let (seeded), never locked (derived)", () => {
    const out = clean(wrapP(`<a> = 1\n<b>: number = @a\n<p>\${@b}</p>`));
    expect(out).toContain("let <b:number=@a/>");
    expect(out).not.toMatch(/(^|\n)<b:number=@a\/>/);
    expect(out).toContain("<a:number=1/>"); // `a` is read, never written: locked
  });

  test("a non-literal untyped initializer OUTSIDE §66.3 rule 5's set is left untouched + reported (O35(d))", () => {
    const src = wrapP(`<a> = "x"\n<b> = @a.toUpperCase()\n<p>\${@b}</p>`);
    const r = blocked(src, "outside §66.3 rule 5's inferable set");
    expect(r.output).toContain("<b> = @a.toUpperCase()");
    expect(r.output).toContain(`<a="x"/>`); // the mechanical site still rewrote
  });

  test("a non-literal untyped initializer IN the set gets the rule-5 type (O35(d)): `@a + 1` → number; an `int` result from its uses (S486)", () => {
    expect(clean(wrapP(`<a> = 1.5\n<b> = @a + 1\n<p>\${@b}</p>`))).toContain("let <b:number=(@a + 1)/>");
    // only neutral uses (display): impl#1's JS number, `:number`, for both cells
    const out = clean(wrapP(`<a> = 1\n<b> = @a + 1\n<p>\${@b}</p>`));
    expect(out).toContain("<a:number=1/>");
    expect(out).toContain("let <b:number=(@a + 1)/>");
  });

  test("a bare variant gets the enum that declares it", () => {
    const out = clean(wrapP(`type Mode:enum = { Light, Dark }\n<m> = .Light\nfunction t() { @m = .Dark }\n<button onclick=t()>x</button>`));
    expect(out).toContain("let <m:Mode=.Light/>");
  });

  test("a bare variant two enums declare is reported, not guessed", () => {
    blocked(wrapP(`type A:enum = { On, Off }\ntype B:enum = { On, Idle }\n<m> = .On\n<p>\${@m}</p>`), "declared by 2 enums");
  });

  test("a never-written scalar array → locked, element type inferred, parenthesized (O32)", () => {
    expect(clean(wrapP(`<xs> = [1, 2, 3]\n<p>\${@xs.length}</p>`))).toContain("<xs:number[]=([1, 2, 3])/>");
  });

  test("a WRITTEN sequence is reported (its grants are CTX), the decl left untouched", () => {
    const r = blocked(wrapP(`<xs> = [1]\nfunction f() { @xs.push(2) }\n<button onclick=f()>x</button>`), "written sequence");
    expect(r.output).toContain("<xs> = [1]");
  });

  test("a sequence passed bare to a function may be aliased → treated as written", () => {
    blocked(wrapP(`<xs> = [1]\nfunction f() { g(@xs) }\n<button onclick=f()>x</button>`), "written sequence");
  });

  // §66.2.4 (S451; the contradicting S449 sentence removed S469, g-spec-66-union-type-in-opener-unruled):
  // "A union type is legal in the opener's type position … written with `|`, bare".
  test("a union type stands bare in the opener, written with `|` (§66.2.4, S451)", () => {
    expect(clean(wrapP(`<u>: string | not = not\n<p>\${@u}</p>`))).toContain("<u:string | not=not/>");
    expect(clean(wrapP(`type User:struct = { id: number }\n<u>: User | not = not\n<p>\${@u}</p>`))).toContain("<u:User | not=not/>");
  });

  test("a union's spacing is normalized to one space each side of every top-level `|`", () => {
    expect(clean(wrapP(`<u>: string  |not = not\n<p>\${@u}</p>`))).toContain("<u:string | not=not/>");
  });

  test("a union of a refinement and a type with inner spaces keeps the inner text", () => {
    expect(clean(wrapP(`<m>: number(>0) | string = 1\n<p>\${@m}</p>`))).toContain("<m:number(>0) | string=1/>");
  });

  test("a top-level space that is not a union's `|` (a predicate) is still reported", () => {
    const r = blocked(wrapP(`type Role:enum = { Admin, Guest }\n<r>: Role oneOf([.Admin]) = .Admin\n<p>\${@r}</p>`), "not a union's `|`");
    expect(r.output).toContain("<r>: Role oneOf([.Admin]) = .Admin");
  });

  test("a union with an anonymous record member is still reported (a named `:struct` is owed)", () => {
    blocked(wrapP(`<u>: { name: string } | not = not\n<p>\${@u}</p>`), "anonymous record type annotation");
  });

  test("a refinement / lifecycle type stands bare in the opener (S449 ruling 4)", () => {
    expect(clean(wrapP(`<hp>: number(>0) = 5\n<p>\${@hp}</p>`))).toContain("<hp:number(>0)=5/>");
  });

  test("a trailing `;` on the legacy statement is absorbed", () => {
    expect(clean(wrapP(`<z> = "q";\n<p>\${@z}</p>`))).toContain(`<z="q"/>\n`);
  });
});

describe("§1b pre-migrate (the older `scrml migrate` rules, chained and verified)", () => {
  test("`<machine>` → `<engine>` is chained first, then the engine rule applies", () => {
    const r = fix(wrapP(`type Phase:enum = { Idle, Busy }\n<machine for=Phase initial=.Idle>\n    <Idle rule=.Busy></>\n    <Busy rule=.Idle></>\n</>\n<p>\${@phase}</p>`));
    expect(r.applied.map((a) => a.rule)).toContain("pre-migrate");
    expect(r.output).toContain("<phase:Phase=.Idle single>");
    expect(r.blockers).toEqual([]);
  });
});

describe("§2 const-cell", () => {
  test("annotated derived → locked declaration with a parenthesized reactive initializer (§66.9 rule 7)", () => {
    const out = clean(wrapP(`<a> = 1\nconst <d>: number = @a * 2\nfunction f() { @a = 3 }\n<button onclick=f()>x</button>\n<p>\${@d}</p>`));
    expect(out).toContain("<d:number=(@a * 2)/>");
    expect(out).not.toContain("let <d");
    expect(out).not.toContain("const");
  });

  test("an untyped non-literal derived value in the rule-5 set is typed (O35(d))", () => {
    expect(clean(wrapP(`<a> = 1.5\nconst <d> = @a * 2\n<p>\${@d}</p>`))).toContain("<d:number=(@a * 2)/>");
    expect(clean(wrapP(`<a> = 1\nconst <d> = @a * 2\n<p>\${@d}</p>`))).toContain("<d:number=(@a * 2)/>"); // S486: neutral uses
  });

  test("an untyped non-literal derived value outside the set is reported (O35(d))", () => {
    blocked(wrapP(`<a> = 1\nconst <d> = Math.max(@a, 2)\n<p>\${@d}</p>`), "outside §66.3 rule 5's inferable set");
  });
});

describe("§3 engine-simple", () => {
  const base = `type Phase:enum = { Idle, Busy }\n`;
  test("<engine for=T initial=.X> → <t:T=.X single>, state-children verbatim, closer normalized", () => {
    const out = clean(wrapP(`${base}<engine for=Phase initial=.Idle>\n    <Idle rule=.Busy></>\n    <Busy rule=.Idle></>\n</engine>\n<p>\${@phase}</p>`));
    expect(out).toContain("<phase:Phase=.Idle single>\n    <Idle rule=.Busy></>\n    <Busy rule=.Idle></>\n</>");
    expect(out).not.toContain("<*phase/>"); // no state-child body renders anything
  });

  test("`var=` names the declaration", () => {
    expect(clean(wrapP(`${base}<engine for=Phase initial=.Idle var=st>\n    <Idle rule=.Busy></>\n    <Busy rule=.Idle></>\n</>`))).toContain("<st:Phase=.Idle single>");
  });

  test("a state-child with a body: <*v/> keeps the render where the legacy engine rendered (O5 1i)", () => {
    const out = clean(wrapP(`${base}<engine for=Phase initial=.Idle>\n    <Idle rule=.Busy><p>idle</p></>\n    <Busy rule=.Idle></>\n</>`));
    expect(out).toMatch(/<\/>\n<\*phase\/>/);
  });

  test("engine surface beyond the simple rule is reported (accepts= / derived= / effect= …)", () => {
    const r = blocked(wrapP(`${base}type M:enum = { Go }\n<engine for=Phase initial=.Idle accepts=M>\n    <Idle rule=.Busy></>\n    <Busy rule=.Idle></>\n</>`), "beyond the simple rule");
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("O5-ruled surface, RULED S435");
    expect(r.blockers.map((b) => b.reason).join("\n")).not.toContain("⚑ O5");
    expect(r.output).toContain("<engine for=Phase initial=.Idle accepts=M>");
  });
});

describe("§4 program-wrap / program-move / unwrap-logic", () => {
  test("an entry with no <program> is wrapped; the depth-0 ${} unwraps", () => {
    const out = clean("${\n    <count> = 0\n    function inc() { @count = @count + 1 }\n}\n<button onclick=inc()>+</button>\n");
    expect(out).toBe("<program reset=\"none\">\n    let <count:number=0/>\n    function inc() { @count = @count + 1 }\n<button onclick=inc()>+</button>\n</program>\n");
  });

  test("a non-entry (module) file is never wrapped and its ${} stays", () => {
    const r = fix("${ export function f() { return 1 } }\n", { entry: false });
    expect(r.output).toBe("${ export function f() { return 1 } }\n");
    expect(r.blockers).toEqual([]);
  });

  test("items above <program> move inside it", () => {
    const out = clean("${\n    type P:enum = { A, B }\n}\n<program>\n<p>x</p>\n</program>\n");
    expect(out.startsWith("<program>\n")).toBe(true);
    expect(out).toContain("type P:enum = { A, B }");
    expect(out.indexOf("type P")).toBeGreaterThan(out.indexOf("<program>"));
  });

  test("a ${} inside free-text markup is NOT unwrapped (depth 0 only), and a declaration there is reported (§66.2.5)", () => {
    const r = blocked(wrapP(`<div>\${ <inner> = 1 }</div>`), "free-text markup body");
    expect(r.output).toContain("<div>${ <inner> = 1 }</div>");
  });

  // §66.2.5 (S469, O61): declarations are items in "a `<db>`, `<channel>`, `<page>` or `<theme>` body
  // (scoped to and owned by the block, readable program-wide)"; O38 RULED S486
  // (ruling:user-voice-scrml.md-S486-o38-item-position): program and page bodies are item positions.
  test("a declaration directly in a <channel> body is an ITEM — rewritten like one at depth 0", () => {
    const out = clean(wrapP(`<channel name="chat">\n  <count> = 0\n</channel>\n<p>\${@count}</p>`));
    expect(out).toContain(`<channel name="chat">\n  <count:number=0/>\n</channel>`);
  });

  test("a declaration directly in a <page> body is an ITEM — rewritten like one at depth 0", () => {
    const out = clean(wrapP(`<page route="/">\n  <heading> = "Home"\n  <p>\${@heading}</p>\n</page>`));
    // `let`: impl#1's front end reports an error on this fixture, so the write set is unknown and
    // every cell is `let` (fail-closed, S239 r4) — the point here is that the site is rewritten.
    expect(out).toMatch(/<page route="\/">\n  (let )?<heading="Home"\/>/);
  });

  test("NEGATIVE: a declaration in a <div> inside a <channel> is still a free-text body — reported", () => {
    const r = blocked(wrapP(`<channel name="c">\n  <div>\${ <n> = 1 }</div>\n</channel>`), "free-text markup body");
    expect(r.output).toContain("<div>${ <n> = 1 }</div>");
  });

  test("NEGATIVE: a declaration directly in a <div> is reported, untouched", () => {
    const r = blocked(wrapP(`<div>\n  \${ <n> = 1 }\n  <p>\${@n}</p>\n</div>`), "free-text markup body");
    expect(r.output).toContain("${ <n> = 1 }");
  });

  test("a top-level ${} holding an expression statement (rendered in legacy) is not unwrapped", () => {
    const r = fix("${ <n> = 1\n  @n }\n<p>x</p>\n");
    expect(r.blockers.map((b) => b.rule)).toContain("unwrap-logic");
  });

  test("top-level prose blocks the wrap (a <program> body reads it as code — S441)", () => {
    blocked("${ <n> = 1 }\nHello there\n<p>\${@n}</p>\n", "top-level prose");
  });

  // The original is E-OUTLET-OUTSIDE-SHELL — it does not compile, so the wrap cannot be verified and
  // is withdrawn on that ground (S464 ruling) before its before/after comparison is reached.
  test("verify: a wrap of a file that does not compile is WITHDRAWN and reported (an <outlet/> outside a shell)", () => {
    const src = "<div>\n  <h1>Not a shell</h1>\n  <outlet/>\n</div>\n";
    const r = fix(src);
    expect(r.output).toBe(src);
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("file does not compile; cannot verify (impl#1 reports E-OUTLET-OUTSIDE-SHELL before the rewrite) — not restructured");
    // with the refusal off, the before/after comparison still catches it
    expect(fix(src, { allowNonCompiling: true }).blockers.map((b) => b.reason).join("\n")).toContain("impl#1 reads the restructured file differently (-E-OUTLET-OUTSIDE-SHELL)");
    // BITE: with verify off the wrap goes through — the compile is what caught it
    const r2 = fix(src, { verify: false });
    expect(r2.output.startsWith('<program reset="none">')).toBe(true);
  });

  test("a top-level ${} holding a non-item statement (a logic `const`, a loop) keeps its ${}", () => {
    const out = clean("${\n    const k = 3\n}\n<p>${k}</p>\n");
    expect(out).toContain("${\n    const k = 3\n}");
  });

  test("a file with no top-level markup element is not wrapped (impl#1 emits no page for it)", () => {
    const r = fix("${\n    function f() { return 1 }\n}\n");
    expect(r.output).toBe("${\n    function f() { return 1 }\n}\n");
    expect(r.blockers).toEqual([]);
  });

  test("a bare declaration at the root of a file that stays without <program> is reported, not rewritten", () => {
    const r = blocked("<count> = \"a\"\n<match on=@count>\n</>\n", "root of a file with no `<program>`");
    expect(r.output).toContain("<count> = \"a\"");
  });

  // S475 ruling: "A twin case whose root is `<page>` is program-wrapped". The twin generator passes
  // `wrapPageRoot`; the CLI does not, and a `<page>` root (a route file's shape) stays reported.
  test("a <page> root is not wrapped by default (route-file shape) — reported", () => {
    const src = "${\n    <n> = 0\n}\n<page>\n    <p>${@n}</p>\n</page>\n";
    const r = blocked(src, "`<page>` root with no `<program>` (route-file shape — not wrapped)");
    expect(r.output.startsWith("<program")).toBe(false);
  });

  test("wrapPageRoot: a <page> root is program-wrapped and the depth-0 ${} unwraps (S475)", () => {
    const src = "${\n    <n> = 0\n}\n<page>\n    <p>${@n}</p>\n</page>\n";
    const out = clean(src, { wrapPageRoot: true });
    expect(out).toBe("<program reset=\"none\">\n    <n:number=0/>\n<page>\n    <p>${@n}</p>\n</page>\n</program>\n");
  });

  test("wrapPageRoot: a <page> root with items before it (no ${}) is wrapped whole", () => {
    const src = "type E:enum = { A, B }\n\n<page>\n    <h1>x</h1>\n</page>\n";
    const out = clean(src, { wrapPageRoot: true });
    expect(out).toBe("<program reset=\"none\">\ntype E:enum = { A, B }\n\n<page>\n    <h1>x</h1>\n</page>\n</program>\n");
  });

  test("wrapPageRoot: the impl#1 verify still guards a <page>-root wrap (withdrawn when the codes change)", () => {
    // impl#1 reads a top-level `fn … = match` differently inside <program> (+E-UNQUOTED-DISPLAY-TEXT).
    const src = "fn pick(k: int) -> bool = match k {\n  1 :> true,\n  _ :> false\n}\n<page><main><p>${ pick(1) }</p></main></page>\n";
    const r = fix(src, { wrapPageRoot: true, allowNonCompiling: true });
    expect(r.output).toBe(src);
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("impl#1 reads the restructured file differently (+E-UNQUOTED-DISPLAY-TEXT) — not restructured");
  });

  test("wrapPageRoot leaves the other program-wrap refusals in place (top-level prose)", () => {
    blocked("${ <n> = 1 }\nHello there\n<page><p>\${@n}</p></page>\n", "top-level prose", { wrapPageRoot: true });
  });

  test("two top-level <program>s (a live E-PROGRAM-002 case) is not restructured and not reported", () => {
    const r = fix("<program>\n<p>a</p>\n</program>\n<program>\n<p>b</p>\n</program>\n");
    expect(r.changed).toBe(false);
    expect(r.blockers).toEqual([]);
  });
});

describe("§5 non-mechanical forms — untouched + reported", () => {
  test("Shape 2 (render-spec RHS)", () => {
    const r = blocked(wrapP(`<who req> = <input type="text"/>`), "Shape 2");
    expect(r.output).toContain(`<who req> = <input type="text"/>`);
  });
  test("component `const X = <root>`", () => {
    blocked(wrapP(`const Card = <div class="c">\${children}</div>\n<Card/>`), "component");
  });
  test("compound cell", () => {
    blocked(wrapP(`<form1>\n    <name> = ""\n</>`), "compound");
  });
  test("render-by-tag of a cell", () => {
    blocked(wrapP(`<count> = 0\n<count/>`), "render-by-tag");
  });
  test("Shape 4 under `const` (E-DECL-NEEDS-INITIALIZER) stays reported", () => {
    const r = blocked(wrapP(`\${\n  const <d>: int\n}\n<p>x</p>`), "E-DECL-NEEDS-INITIALIZER");
    expect(r.output).toContain("const <d>: int");
  });
  test("an exported cell", () => {
    blocked("${ export <x> = 1 }\n", "exported cell", { entry: false });
  });
});

describe("§6 canonical §66 input is left alone", () => {
  test("a §66-dialect program: no edit, no blocker", () => {
    const src = wrapP(`let <count:int=0/>\n<step=1/>\nfunction inc() { @count = @count + 1 }\n<button onclick=inc()>+</button>`);
    const r = fix(src);
    expect(r.changed).toBe(false);
    expect(r.blockers).toEqual([]);
  });
  test("S66_RULES is the stable rule-id list", () => {
    expect([...S66_RULES]).toEqual(["pre-migrate", "arm-pipe", "client-server-call", "sql-failable", "is-some", "given-presence", "variant-colons", "stmt-semi", "arm-comma", "loop-while", "loop-do-while", "rhs-decl", "const-cell", "engine-simple", "engine-machine", "program-wrap", "program-move", "unwrap-logic"]);
  });
  test("a rules subset applies only those rules", () => {
    const r = fix("${\n    <count> = 0\n}\n<p>${@count}</p>\n", { rules: ["program-wrap"] });
    expect(r.output).toContain("<count> = 0");
    expect(r.output.startsWith('<program reset="none">')).toBe(true);
  });
});

describe("§7 the CLI — default = only rules impl#1 compiles; --s66 is a gated preview", () => {
  const legacy = "${\n    <count> = 0\n    function inc() { @count = @count + 1 }\n}\n<button onclick=inc()>+</button>\n<p>${@count}</p>\n";
  const io = () => {
    const o = { out: [], err: [] };
    return { o, io: { out: (s) => o.out.push(s), err: (s) => o.err.push(s) } };
  };
  const tmp = () => mkdtempSync(join(tmpdir(), "scrml-fix-"));
  const impl1Codes = (f) => {
    const r = compileScrml({ inputFiles: [f], write: false, outputDir: join(dirname(f), "out"), log: () => {} });
    return [...(r.errors ?? []), ...(r.warnings ?? [])].map((d) => d.code)
      .filter((c) => !["W-PROGRAM-001", "W-PROGRAM-REDUNDANT-LOGIC", "W-PROGRAM-SPA-INFERRED"].includes(c)).sort();
  };

  test("HIGH 1: the DEFAULT run writes only impl#1-compilable rewrites — impl#1's diagnostics are unchanged, no §66 opener appears", () => {
    const dir = tmp();
    try {
      const f = join(dir, "app.scrml");
      writeFileSync(f, legacy);
      const before = impl1Codes(f);
      expect(runFixCommand([f], io().io)).toBe(0);
      const out = readFileSync(f, "utf8");
      expect(out.startsWith('<program reset="none">')).toBe(true);        // program-wrap applied
      expect(out).toContain("<count> = 0");                    // the declaration is NOT rewritten
      expect(out).not.toContain("let <count");
      expect(impl1Codes(f)).toEqual(before);                   // impl#1 reads it the same
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("HIGH 1: a shipped example (examples/14) through the default run keeps impl#1's diagnostics", () => {
    const dir = tmp();
    try {
      const f = join(dir, "14-mario-state-machine.scrml");
      cpSync(join(import.meta.dir, "../../../examples/14-mario-state-machine.scrml"), f);
      const before = impl1Codes(f);
      runFixCommand([f], io().io);
      expect(impl1Codes(f)).toEqual(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("HIGH 1: --s66 is dry-run by default and warns; --s66 --write writes the §66 dialect", () => {
    const dir = tmp();
    try {
      const f = join(dir, "app.scrml");
      writeFileSync(f, legacy);
      const a = io();
      expect(runFixCommand([f, "--s66"], a.io)).toBe(0);
      expect(readFileSync(f, "utf8")).toBe(legacy);
      expect(a.o.err.join("\n")).toContain("cannot compile");
      expect(a.o.out.join("\n")).toContain("+    let <count:number=0/>");
      expect(runFixCommand([f, "--s66", "--write"], io().io)).toBe(0);
      expect(readFileSync(f, "utf8")).toContain("let <count:number=0/>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the declaration rules need --s66; --write needs --s66", () => {
    expect(runFixCommand(["x.scrml", "--rules=rhs-decl"], io().io)).toBe(1);
    expect(runFixCommand(["x.scrml", "--write"], io().io)).toBe(1);
  });

  test("--dry-run prints the diff and writes nothing; --check exits 1 while a change is pending, 0 after", () => {
    const dir = tmp();
    try {
      const f = join(dir, "app.scrml");
      writeFileSync(f, legacy);
      const a = io();
      expect(runFixCommand([f, "--dry-run"], a.io)).toBe(0);
      expect(a.o.out.join("\n")).toContain('+<program reset="none">');
      expect(readFileSync(f, "utf8")).toBe(legacy);
      expect(runFixCommand([f, "--check"], io().io)).toBe(1);
      expect(runFixCommand([f], io().io)).toBe(0);
      expect(runFixCommand([f, "--check"], io().io)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("S451 fork (b) = (2): the wrap writes <program reset=\"none\"> — impl#1's CSS is unchanged (no §65.3.4 reset layer appears); the note says how to opt in", () => {
    const dir = tmp();
    const css = (f) => {
      const r = compileScrml({ inputFiles: [f], write: false, outputDir: join(dirname(f), "out"), log: () => {} });
      const o = [...r.outputs.values()][0];
      return o?.css ?? "";
    };
    try {
      const styled = "#{ .x { color: red; } }\n<p class=\"x\">hi</p>\n";
      const f = join(dir, "app.scrml");
      writeFileSync(f, styled);
      const before = css(f);
      expect(before).not.toContain("@layer reset");
      const a = io();
      expect(runFixCommand([f], a.io)).toBe(0);
      const out = readFileSync(f, "utf8");
      expect(out.startsWith('<program reset="none">\n')).toBe(true);
      expect(css(f)).toBe(before);
      const err = a.o.err.join("\n");
      expect(err).toContain('reset="none" preserves the old styling');
      expect(err).toContain("delete the attribute to opt into the reset");
      // BITE: the same wrap without the attribute makes impl#1 add the reset layer
      writeFileSync(f, out.replace('<program reset="none">', "<program>"));
      expect(css(f)).toContain("@layer reset");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("LOW: --check exits 2 when nothing would change but a reported construct remains", () => {
    const dir = tmp();
    try {
      const f = join(dir, "app.scrml");
      writeFileSync(f, "<program>\n<who req> = <input/>\n<p>x</p>\n</program>\n");
      const a = io();
      expect(runFixCommand([f, "--s66", "--check"], a.io)).toBe(2);
      expect(a.o.err.join("\n")).toMatch(/app\.scrml:2 rhs-decl: Shape 2/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("HIGH 2a: a cell written by a component in ANOTHER file is `let` — the CLI resolves the project", () => {
    const dir = tmp();
    try {
      const f = join(dir, "app.scrml");
      writeFileSync(join(dir, "bump.scrml"), "${ export const Bump = <button onclick=${@count = @count + 1}>+</button> }\n");
      writeFileSync(f, "<program>\n${ import { Bump } from \"./bump.scrml\" }\n<count> = 0\n<Bump/>\n<p>${@count}</p>\n</program>\n");
      runFixCommand([f, "--s66", "--write"], io().io);
      expect(readFileSync(f, "utf8")).toContain("let <count:number=0/>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--json reports applied rules and blockers", () => {
    const dir = tmp();
    try {
      const f = join(dir, "app.scrml");
      writeFileSync(f, legacy);
      const a = io();
      runFixCommand([f, "--json", "--s66"], a.io);
      const j = JSON.parse(a.o.out.join("\n"));
      expect(j.files[0].applied.map((x) => x.rule)).toContain("rhs-decl");
      expect(j.files[0].blockers).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an unknown rule / option is a usage error", () => {
    expect(runFixCommand(["x.scrml", "--rules=nope"], io().io)).toBe(1);
    expect(runFixCommand(["x.scrml", "--frobnicate"], io().io)).toBe(1);
  });

  test("classifyEntry: modules and route files are not wrapped", () => {
    expect(classifyEntry("${ export function f() {} }", "lib/x.scrml").entry).toBe(false);
    expect(classifyEntry("<p>x</p>", "pages/x.scrml").entry).toBe(false);
    expect(classifyEntry("<p>x</p>", "app.scrml").entry).toBe(true);
    expect(classifyEntry("${ function f() {} }", "app.scrml").entry).toBe(false);
  });

  test("resolveProject follows relative imports transitively; an unresolvable import is left out", () => {
    const dir = tmp();
    try {
      writeFileSync(join(dir, "c.scrml"), "${ export function c() { return 1 } }\n");
      writeFileSync(join(dir, "b.scrml"), "${ import { c } from \"./c.scrml\" }\n");
      writeFileSync(join(dir, "a.scrml"), "${ import { b } from \"./b.scrml\"\n import { z } from \"./nope.scrml\" }\n");
      const p = resolveProject(join(dir, "a.scrml"));
      expect(Object.keys(p).map((k) => k.slice(dir.length + 1)).sort()).toEqual(["b.scrml", "c.scrml"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("lineDiff marks removals and additions", () => {
    const d = lineDiff("a\nb\nc", "a\nB\nc", "f");
    expect(d).toContain("-b");
    expect(d).toContain("+B");
  });
});

describe("§8 the write set (S239 review, HIGH 2) — each layer bites on its own", () => {
  const astOf = (src) => buildAST(splitBlocks("t.scrml", src)).ast;
  const cases = [
    ["assignment in a function", "<program>\n<c> = 0\nfunction f() { @c = 2 }\n</program>\n"],
    ["field write", "<program>\n<c> = \"a\"\nfunction f() { @c.x = 1 }\n</program>\n"],
    ["bind:", "<program>\n<c> = \"\"\n<input bind:value=@c/>\n</program>\n"],
    ["ref= (written at mount)", "<program>\n<c> = 0\n<div ref=@c>x</div>\n</program>\n"],
  ];
  for (const [label, src] of cases) {
    test(`the AST layer alone sees: ${label}`, () => expect(astWrites(astOf(src)).has("c")).toBe(true));
    test(`the lexical layer alone sees: ${label}`, () => expect(lexicalWritten(src, "c", false)).toBe(true));
  }
  test("neither layer calls a pure read a write", () => {
    const src = "<program>\n<c> = 0\n<p>${@c + 1}</p>\n</program>\n";
    expect(astWrites(astOf(src)).has("c")).toBe(false);
    expect(lexicalWritten(src, "c", false)).toBe(false);
  });
  test("lexical: `bind:value={@c}` (brace form) is a write", () => {
    expect(lexicalWritten("<input bind:value={@c}/>", "c", false)).toBe(true);
  });
  test("HIGH 2c: a cell named in deps=[…] / reset-on=[…] must be writable", () => {
    expect([...lifecycleNamedCells("<effect deps=[@a, @b]>x</effect>\n<x reset-on=[@c]> = 0")].sort()).toEqual(["a", "b", "c"]);
    expect([...lifecycleNamedCells("when @d, @e changes { log(1) }")].sort()).toEqual(["d", "e"]);
    const out = fix("<program>\n<n> = 0\n<effect deps=[@n]>${ log(1) }</effect>\n<p>${@n}</p>\n</program>\n").output;
    expect(out).toContain("let <n:number=0/>");
  });
  test("HIGH 2b: ref=@x makes the cell `let`", () => {
    expect(fix("<program>\n<n> = \"a\"\n<div ref=@n>x</div>\n</program>\n").output).toContain(`let <n="a"/>`);
    // S486 r1: an untyped int cell written by `ref=` — a write the tree cannot judge: unclear, refused
    refusedInt("<program>\n<n> = 0\n<div ref=@n>x</div>\n</program>\n", "<n> = 0", "a write impl#1's tree cannot judge");
  });
  test("HIGH 2a: a write in an aux file makes the cell `let`; an unresolvable import makes every cell `let`", () => {
    const src = "<program>\n${ import { Bump } from \"./bump.scrml\" }\n<count> = 0\n<Bump/>\n<p>${@count}</p>\n</program>\n";
    expect(fix(src, { auxSources: { "bump.scrml": "${ export const Bump = <button onclick=${@count = @count + 1}>+</button> }\n" } }).output).toContain("let <count:number=0/>");
    refusedInt(src, "<count> = 0", UNKNOWN_USES); // ./bump.scrml not in the project → its uses are unknown (S486)
    const read = fix(src, { auxSources: { "bump.scrml": "${ export const Bump = <span>${@count}</span> }\n" } }).output;
    expect(read).toContain("<count:number=0/>");
    expect(read).not.toContain("let <count");
  });
});

describe("§9 S239 review MED / LOW", () => {
  test("MED b: `<engine name=…>` is left untouched and reported", () => {
    const r = fix("<program>\ntype L:enum = { A, B }\n<engine name=Signal for=L initial=.A>\n  <A rule=.B></>\n  <B rule=.A></>\n</>\n<p>${@signal}</p>\n</program>\n");
    expect(r.output).toContain("<engine name=Signal for=L initial=.A>");
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("`name=` names the engine itself");
    // g-fix-s66-engine-reason-labels-stale-s487: the mount is §51.0.D (not §51.0.C, the auto-variable),
    // and O5 is RULED (S435) — what is missing is a fix rule, not a ruling
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("§51.0.D");
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("O5 (RULED S435");
    expect(r.blockers.map((b) => b.reason).join("\n")).not.toContain("§51.0.C");
  });
  test("MED c: an untyped integer feeding an `int` reader is `:int`; divided too → reported", () => {
    const ok = fix("${\n    <count> = 2\n    const <doubled>: int = @count * 2\n}\n<p>${@doubled}</p>\n").output;
    expect(ok).toContain("<count:int=2/>");
    const r = fix("${\n    <count> = 2\n    const <doubled>: int = @count * 2\n    function h() { return @count / 2 }\n}\n<p>${@doubled}${h()}</p>\n");
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("`int` vs `number` is not mechanical");
  });
  test("LOW: pre-migrate never rewrites a comment", () => {
    const src = "<program>\n// legacy note: <machine> and < engine were renamed\n<p>x</p>\n</program>\n";
    expect(fix(src).output).toBe(src);
  });
});

describe("§10 S239 re-review — multi-line imports and the `:int` choice", () => {
  test("HIGH: a MULTI-LINE import's writer is in the project — the cell stays `let` (CLI end to end)", () => {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-"));
    try {
      mkdirSync(join(dir, "components"));
      writeFileSync(join(dir, "components", "bump.scrml"), "${ export const Bump = <button onclick=${@count = @count + 1}>+</button> }\n");
      const f = join(dir, "app.scrml");
      writeFileSync(f, "<program>\n${ import {\n    Bump\n  } from \"./components/bump.scrml\"\n<count> = 0 }\n<Bump/>\n<p>${@count}</p>\n</program>\n");
      expect(Object.keys(resolveProject(f)).map((k) => k.slice(dir.length + 1))).toEqual(["components/bump.scrml"]);
      runFixCommand([f, "--s66", "--write"], { out: () => {}, err: () => {} });
      expect(readFileSync(f, "utf8")).toContain("let <count:number=0/>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("moduleEdges (impl#1's reading) has multi-line `import {…} from` and `export {…} from`; an unreadable import is unresolved", () => {
    const r = moduleEdges("/proj/app.scrml", "${ import {\n  A,\n  B\n} from \"./a.scrml\"\nexport {\n  C\n} from \"./c.scrml\"\nimport D from \"./d.scrml\" }");
    expect([...r.edges].sort()).toEqual(["/proj/a.scrml", "/proj/c.scrml", "/proj/d.scrml"]);
    expect(r.unresolved).toEqual([]);
    expect(moduleEdges("/proj/app.scrml", "${ import { A } from someVariable }").unresolved.length).toBeGreaterThan(0);
    // impl#1 builds a bare `import "./x.scrml"` with no source → unresolved (fail closed).
    expect(moduleEdges("/proj/app.scrml", "${ import \"./side.scrml\" }").unresolved.length).toBeGreaterThan(0);
    // r4: prose is prose — impl#1's tree has no import there (the r3 text scanner counted it).
    expect(moduleEdges("/proj/app.scrml", "<program>\n<p>Please import your data</p>\n</program>\n")).toEqual({ ok: true, edges: [], unresolved: [], stdlib: [] });
  });

  test("an import whose specifier cannot be read makes every cell `let`", () => {
    const out = fix("<program>\n${ import { A } from someVariable }\n<n> = \"a\"\n<p>${@n}</p>\n</program>\n").output;
    expect(out).toContain(`let <n="a"/>`);
    // S486: the unread file may also USE an int cell — `:int` vs `:number` is refused
    refusedInt("<program>\n${ import { A } from someVariable }\n<n> = 0\n<p>${@n}</p>\n</program>\n", "<n> = 0", UNKNOWN_USES);
  });

  test("a multi-line `export … from` re-export counts as an import: unresolved → every cell `let`", () => {
    const out = fix("<program>\n${ export {\n  A\n} from \"./gone.scrml\" }\n<n> = \"a\"\n<p>${@n}</p>\n</program>\n").output;
    expect(out).toContain(`let <n="a"/>`);
    refusedInt("<program>\n${ export {\n  A\n} from \"./gone.scrml\" }\n<n> = 0\n<p>${@n}</p>\n</program>\n", "<n> = 0", UNKNOWN_USES);
  });

  const intCase = (write) => fix(`\${\n    <price> = 1.5\n    <m> = 2\n    const <d>: int = @m * 2\n    function f() { ${write} }\n}\n<button onclick=f()>x</button>\n<p>\${@d}\${@price}</p>\n`);
  for (const [label, write] of [
    ["Math.random() * 10", "@m = Math.random() * 10"],
    ["a fractional cell", "@m = @price"],
    ["a call result", "@m = load()"],
  ]) {
    test(`MED: \`:int\` is NOT chosen when a write is ${label} — reported, untouched`, () => {
      const r = intCase(write);
      expect(r.output).toContain("<m> = 2");
      expect(r.blockers.map((b) => b.reason).join("\n")).toContain("`int` vs `number` is not mechanical");
    });
  }
  test("MED: every write an integer expression of int cells → `:int`", () => {
    const r = intCase("@m = @m + 1; @m *= 3; @m++");
    expect(r.output).toContain("let <m:int=2/>");
    expect(r.blockers.filter((b) => b.reason.includes("int"))).toEqual([]);
  });
  test("MED: a `/>` in markup no longer trips the check (the old regex did)", () => {
    const r = fix("${\n    <m> = 2\n    const <d>: int = @m * 2\n}\n<br/>\n<p>${@d}</p>\n");
    expect(r.output).toContain("<m:int=2/>");
  });
});

describe("§11 S239 re-review r3 — imports anywhere (fail closed by construction); `int` per cell", () => {
  const BUMP = "${ export const Bump = <button onclick=${@count = @count + 1}>+</button> }\n";
  const appWith = (logic) => `<program>\n\${ ${logic} }\n<count> = 0\n<Bump/>\n<p>\${@count}</p>\n</program>\n`;

  test("HIGH 1 repro: `${ /* ui */ import … }` — the writer in bump.scrml keeps the cell `let` (CLI end to end)", () => {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-"));
    try {
      writeFileSync(join(dir, "bump.scrml"), BUMP);
      const f = join(dir, "app.scrml");
      writeFileSync(f, appWith("/* ui */ import { Bump } from \"./bump.scrml\""));
      expect(Object.keys(resolveProject(f)).map((k) => k.slice(dir.length + 1))).toEqual(["bump.scrml"]);
      runFixCommand([f, "--s66", "--write"], { out: () => {}, err: () => {} });
      const out = readFileSync(f, "utf8");
      expect(out).toContain("let <count:number=0/>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Every position the old statement-start list missed: the import is READ (the writer is found)…
  for (const [label, logic] of [
    ["a comment in the braces", "/* ui */ import { Bump } from \"./bump.scrml\""],
    ["`const k = 1` on the same line", "const k = 1 import { Bump } from \"./bump.scrml\""],
    ["`)`", "log(1) import { Bump } from \"./bump.scrml\""],
    ["`,`", "const a = [1, 2], import { Bump } from \"./bump.scrml\""],
    ["`}`", "function g() { return 1 } import { Bump } from \"./bump.scrml\""],
  ]) {
    test(`HIGH 1: an import after ${label} is read — the writer keeps the cell \`let\``, () => {
      expect(moduleEdges("/proj/app.scrml", appWith(logic)).edges).toEqual(["/proj/bump.scrml"]);
      expect(fix(appWith(logic), { auxSources: { "bump.scrml": BUMP } }).output).toContain("let <count:number=0/>");
    });
    // …and the same position with an UNREADABLE specifier is unextracted → every cell `let`.
    test(`HIGH 1: an unreadable import after ${label} is unextracted — every cell \`let\``, () => {
      const bad = logic.replace("\"./bump.scrml\"", "someVariable");
      expect(moduleEdges("/proj/app.scrml", appWith(bad)).unresolved.length).toBeGreaterThan(0);
      // S486: an int cell's uses are unknown there too — refused; a string cell still shows the `let`
      const r = fix(appWith(bad).replace("<count> = 0", "<count> = 0\n<s> = \"a\""));
      expect(r.output).toContain("<count> = 0");
      expect(r.output).toContain(`let <s="a"/>`);
      expect(r.blockers.map((b) => b.reason).join("\n")).toContain(UNKNOWN_USES);
    });
  }

  test("HIGH 1 (r4): the word `import` in prose / a string is no import; a real one after a `/*` in prose still is", () => {
    expect(moduleEdges("/proj/app.scrml", "<program>\n<p>we import things \"import\"</p>\n</program>\n").unresolved).toEqual([]);
    // the r3 masker read `/*` in prose as a comment opener; impl#1 does not
    const r = moduleEdges("/proj/app.scrml", "<program>\n<p>a /* b</p>\n${ import { A } from x }\n</program>\n");
    expect(r.unresolved.length).toBeGreaterThan(0);
    expect(moduleEdges("/proj/app.scrml", "<program>\n<p>see src/*.scrml</p>\n${ import /* ui */ { A } from \"./a.scrml\" }\n</program>\n").edges).toEqual(["/proj/a.scrml"]);
  });

  test("HIGH 1 (r4): an export / import impl#1 builds but cannot read is unresolved (fail closed)", () => {
    expect(moduleEdges("/proj/app.scrml", "${ export type { X } from \"./t.scrml\" }").unresolved.length).toBeGreaterThan(0);
    expect(moduleEdges("/proj/app.scrml", "${ export type { X } from someVar }").unresolved.length).toBeGreaterThan(0);
    expect(moduleEdges("/proj/app.scrml", "${ export * from someVar }").unresolved.length).toBeGreaterThan(0);
    expect(moduleEdges("/proj/app.scrml", "${ import type { X } from \"./t.scrml\" }").unresolved.length).toBeGreaterThan(0);
    expect(moduleEdges("/proj/app.scrml", "${ export * from \"./s.scrml\" }").edges).toEqual(["/proj/s.scrml"]);
    expect(moduleEdges("/proj/app.scrml", "${ export const A = 1\nexport { A } }")).toEqual({ ok: true, edges: [], unresolved: [], stdlib: [] }); // not re-exports
  });

  const kApp = (extra) => `<program>\n<k> = 0.5\n${extra}<m> = 2\nconst <d>: int = @m * 2\n\${ function f() { @m = @k } }\n<button onclick=f()>go</button>\n<p>\${@m} \${@d}</p>\n</program>\n`;
  const reported = (r) => {
    expect(r.output).toContain("<m> = 2");
    expect(r.output).not.toContain("<m:int");
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("`int` vs `number` is not mechanical");
  };

  test("HIGH 2 repro: a comment `// was <k>: int = 1` does not make @k an int operand", () => {
    reported(fix(kApp("// was <k>: int = 1 before\n")));
    reported(fix(kApp(""))); // and without the comment (unchanged behaviour)
  });

  test("HIGH 2: a same-named `<k>: int` cell in ANOTHER file does not make this file's @k int", () => {
    reported(fix(kApp(""), { auxSources: { "other.scrml": "<k>: int = 1\n<p>${@k}</p>\n" } }));
    reported(fix(kApp(""), { scanSources: { "other.scrml": "<k>: int = 1\n<p>${@k}</p>\n" } }));
  });

  test("HIGH 2: an operand resolved through an import to an `int` declaration counts as int", () => {
    const src = "<program>\n${ import { k } from \"./lib.scrml\" }\n<m> = 2\nconst <d>: int = @m * 2\n${ function f() { @m = @k } }\n<button onclick=f()>go</button>\n<p>${@m} ${@d}</p>\n</program>\n";
    expect(fix(src, { auxSources: { "lib.scrml": "<k>: int = 1\n" } }).output).toContain("let <m:int=2/>");
    reported(fix(src, { auxSources: { "lib.scrml": "<k> = 0.5\n" } }));
    // an import that names a file outside the project → unresolvable operand → not int (and every cell `let`)
    expect(fix(src).output).not.toContain("<m:int");
  });

  for (const [label, write] of [
    ["an array destructuring", "[@m] = [1.5]"],
    ["an object destructuring", "({m: @m} = obj)"],
  ]) {
    test(`LOW: ${label} write makes the int verdict fail closed`, () => {
      const r = fix(`\${\n    <m> = 2\n    const <d>: int = @m * 2\n    function f(obj) { ${write} }\n}\n<button onclick=f({})>x</button>\n<p>\${@d}</p>\n`);
      reported(r);
    });
  }
});

describe("§12 S239 re-review r4 — the import graph and the write set come from impl#1's tree", () => {
  /**
   * Write `files` into a fresh dir, run `scrml fix app.scrml --s66 --write` (the CLI), return app.scrml.
   * `refused`: the project does not compile on impl#1 — the CLI must refuse it (exit 3, file
   * byte-identical, S464 ruling), and the §66 write analysis is then checked on the rule run the
   * CLI would have done (`applyFixRules`), which other fixS66 callers still reach.
   */
  function cli(files, { refused = false } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-r4-"));
    try {
      for (const [p, s] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, p)), { recursive: true });
        writeFileSync(join(dir, p), s);
      }
      const f = join(dir, "app.scrml");
      return cliOrRefused(f, f, files["app.scrml"], refused);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const BUMP = "${ export const Bump = <button onclick=${@count = @count + 1}>+</button> }\n";
  const appA = (prose, sameLine = false) => sameLine
    ? `<program>\n${prose} \${ import /* ui */ { Bump } from "./bump.scrml" }\n<count> = 0\n<Bump/>\n<p>\${@count}</p>\n</program>\n`
    : `<program>\n${prose}\n\${ import /* ui */ { Bump } from "./bump.scrml" }\n<count> = 0\n<Bump/>\n<p>\${@count}</p>\n</program>\n`;

  // HIGH A — the r3 masker hid each of these imports (cell LOCKED on 9e72c53d6); impl#1 reads them all.
  for (const [label, prose, sameLine] of [
    ["a backtick in prose before the import", "<p>Press the ` key</p>", false],
    ["`src/*.scrml` in prose before the import", "<p>see src/*.scrml</p>", false],
    ["an unbalanced `\"` in prose on the import's line", "<p>say \"hi</p>", true],
  ]) {
    test(`HIGH A: ${label} — the writer in bump.scrml keeps @count \`let\` (CLI end to end)`, () => {
      const out = cli({ "bump.scrml": BUMP, "app.scrml": appA(prose, sameLine) });
      expect(out).toContain("let <count:number=0/>");
    });
  }
  test("HIGH A: and with a READ-only component the cell is still locked (the graph is exact, not blanket)", () => {
    const out = cli({ "bump.scrml": "${ export const Bump = <span>${@count}</span> }\n", "app.scrml": appA("<p>Press the ` key</p>") });
    expect(out).toContain("<count:number=0/>");
    expect(out).not.toContain("let <count");
  });
  test("HIGH A: an import impl#1 cannot resolve (missing file) → every cell `let` (the CLI refuses the file: E-IMPORT-006)", () => {
    const out = cli({ "app.scrml": appA("<p>x</p>").replace("<count> = 0", "<count> = 0\n<s> = \"a\"") }, { refused: true });
    expect(out).toContain(`let <s="a"/>`);
    expect(out).toContain("<count> = 0"); // S486: the missing file may USE the int cell — refused
  });

  // HIGH B — a write impl#1 keeps as raw text / under a key the r3 walk skipped, next to a visible AST write.
  test("HIGH B2: a `when … changes { @m = 1.5 }` body write rules `:int` out though `@m = 3` is visible (CLI)", () => {
    const out = cli({ "app.scrml": "<program>\n<k> = 0\n<m> = 2\nconst <d>: int = @m * 2\n${ function f() { @m = 3 } }\nwhen @k changes { @m = 1.5 }\n<button onclick=f()>go</button>\n<p>${@m} ${@d}</p>\n</program>\n" });
    expect(out).toContain("<m> = 2");
    expect(out).not.toContain("<m:int");
  });
  test("HIGH B1: an imported component's raw `onclick=${@m = 0.5}` rules `:int` out (CLI)", () => {
    const out = cli({
      "half.scrml": "${ export const Half = <button onclick=${@m = 0.5}>half</button> }\n",
      "app.scrml": "<program>\n${ import { Half } from \"./half.scrml\" }\n<m> = 2\nconst <d>: int = @m * 2\n${ function f() { @m = 3 } }\n<button onclick=f()>go</button>\n<Half/>\n<p>${@m} ${@d}</p>\n</program>\n",
    });
    expect(out).toContain("<m> = 2");
    expect(out).not.toContain("<m:int");
  });
  test("HIGH B: with only integer writes visible to the tree, `:int` is still chosen", () => {
    const out = cli({ "app.scrml": "<program>\n<k> = 0\n<m> = 2\nconst <d>: int = @m * 2\n${ function f() { @m = 3 } }\nwhen @k changes { @m = 4 }\n<button onclick=f()>go</button>\n<p>${@m} ${@d}</p>\n</program>\n" });
    expect(out).toContain("let <m:int=2/>");
  });

  // LOW C — a destructuring target writes every cell it names (the LOCK path).
  // impl#1 emits invalid JS for a destructuring cell write (E-CODEGEN-INVALID-LOGIC), so the CLI refuses the file.
  test("LOW C: `[@a, @b] = [@b, @a]` makes both cells `let` (CLI refuses: E-CODEGEN-INVALID-LOGIC)", () => {
    const out = cli({ "app.scrml": "<program>\n<a> = \"x\"\n<b> = \"y\"\n${ function sw() { [@a, @b] = [@b, @a] } }\n<button onclick=sw()>swap</button>\n<p>${@a} ${@b}</p>\n</program>\n" }, { refused: true });
    expect(out).toContain(`let <a="x"/>`);
    expect(out).toContain(`let <b="y"/>`);
    // S486: int cells swapped through a destructuring flow into each other where no type is resolved — refused
    refusedInt("<program>\n<a> = 1\n<b> = 2\n${ function sw() { [@a, @b] = [@b, @a] } }\n<button onclick=sw()>swap</button>\n<p>${@a} ${@b}</p>\n</program>\n", "<a> = 1");
  });
  test("LOW C: astWrites sees array AND object destructuring targets", () => {
    const astOf = (src) => buildAST(splitBlocks("t.scrml", src)).ast;
    expect([...astWrites(astOf("<program>\n<a> = 1\n<b> = 2\n${ function sw() { [@a, @b] = [@b, @a] } }\n</program>\n"))].sort()).toEqual(["a", "b"]);
    expect(astWrites(astOf("<program>\n<a> = 1\n${ function g(o) { ({ k: @a } = o) } }\n</program>\n")).has("a")).toBe(true);
  });

  test("writeEvents: an exported component body is read with impl#1's component-body parser", () => {
    const astOf = (src) => buildAST(splitBlocks("t.scrml", src)).ast;
    const ev = writeEvents(astOf(BUMP)).filter((e) => e.name === "count" && e.w === "assign");
    expect(ev.length).toBeGreaterThan(0);
    expect(ev[0].op).toBe("=");
  });

  test("writeEvents: an `<each>` body impl#1 keeps raw is re-parsed as markup — a write is seen, a read is not a write", () => {
    const astOf = (src) => buildAST(splitBlocks("t.scrml", src)).ast;
    const src = "<program>\n<items> = [1, 2]\n<sel> = 0\n<owner> = \"a\"\n<each in=@items as it>\n  <button class:mine=(it == @owner) onclick=${@sel = it}>x</button>\n</each>\n<p>${@sel}</p>\n</program>\n";
    const ev = writeEvents(astOf(src));
    expect(ev.some((e) => e.name === "sel" && e.w === "assign")).toBe(true);
    expect(ev.filter((e) => e.name === "owner" && e.w !== "div")).toEqual([]);
  });

  test("writeEvents: raw text impl#1's parsers cannot read → every `@name` in it is an `unknown` write", () => {
    const astOf = (src) => buildAST(splitBlocks("t.scrml", src)).ast;
    // any node, any key: a string no impl#1 parser reads fails closed per mention
    const synthetic = { kind: "logic", span: { start: 0, end: 30 }, body: [{ kind: "future-thing", span: { start: 2, end: 28 }, payload: "when ??? @n := 2 and @q" }] };
    const ev = writeEvents(synthetic);
    expect(ev.map((e) => [e.name, e.w]).sort()).toEqual([["n", "unknown"], ["q", "unknown"]]);
    expect(ev[0].span).toEqual({ start: 2, end: 28 });
    // a pure read is no write event
    expect(writeEvents(astOf("<program>\n<c> = 0\n<p>${@c + 1}</p>\n</program>\n")).filter((e) => e.name === "c" && e.w !== "div")).toEqual([]);
  });
});

describe("§13 S239 re-review r5 — every specifier but the bundled stdlib is resolved by impl#1; dropped mentions; meta anywhere", () => {
  /**
   * Write `files` under a fresh `proj/` dir, run `scrml fix <target> --s66 --write` (the CLI) with
   * target = `proj/<target>`, return proj/src/app.scrml.
   */
  // A project importing a component through `vendor:` / an unknown prefix / a bare or missing
  // specifier does not compile on impl#1 (E-COMPONENT-035 / E-IMPORT-006), so the CLI refuses
  // app.scrml (S464 ruling) and the write analysis is checked on the rule run (cliOrRefused).
  function cli(files, target, refused = true) {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-r5-"));
    try {
      for (const [p, s] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, "proj", p)), { recursive: true });
        writeFileSync(join(dir, "proj", p), s);
      }
      return cliOrRefused(join(dir, "proj", target), join(dir, "proj", "src", "app.scrml"), files["src/app.scrml"], refused);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const BUMP = "${ export const Bump = <button onclick=${@count = @count + 1}>+</button> }\n";
  const READER = "${ export const Bump = <span>${@count}</span> }\n";
  const app = (spec) => `<program>\n\${ import { Bump } from "${spec}" }\n<count> = 0\n<Bump/>\n<p>\${@count}</p>\n</program>\n`;

  for (const target of ["src", "src/app.scrml"]) {
    test(`HIGH: a \`vendor:\` component that writes @count keeps it \`let\` (CLI, target proj/${target})`, () => {
      const out = cli({ "vendor/bump.scrml": BUMP, "src/app.scrml": app("vendor:bump") }, target);
      expect(out).toContain("let <count:number=0/>");
    });
    test(`HIGH: a READ-only \`vendor:\` component leaves the cell locked — the vendor file is a real edge (CLI, target proj/${target})`, () => {
      const out = cli({ "vendor/bump.scrml": READER, "src/app.scrml": app("vendor:bump") }, target);
      expect(out).toContain("<count:number=0/>");
      expect(out).not.toContain("let <count");
    });
  }
  test("a `vendor:` directory module (`vendor/bump/index.scrml`) is followed too", () => {
    const out = cli({ "vendor/bump/index.scrml": BUMP, "src/app.scrml": app("vendor:bump") }, "src");
    expect(out).toContain("let <count:number=0/>");
  });
  test("a missing `vendor:` file → every cell `let` (fail closed)", () => {
    const out = cli({ "src/app.scrml": app("vendor:bump") }, "src");
    expect(out).toContain("<count> = 0"); // S486: an unresolved file may USE the int cell — refused
  });
  test("an unknown prefix (`acme:bump`) → every cell `let` (fail closed)", () => {
    const out = cli({ "vendor/bump.scrml": READER, "acme/bump.scrml": READER, "src/app.scrml": app("acme:bump") }, "src");
    expect(out).toContain("<count> = 0"); // S486: an unresolved file may USE the int cell — refused
  });
  test("a bare specifier (`bump`) → every cell `let` (fail closed)", () => {
    const out = cli({ "src/bump.scrml": READER, "src/app.scrml": app("bump") }, "src/app.scrml");
    expect(out).toContain("<count> = 0"); // S486: an unresolved file may USE the int cell — refused
  });
  test("moduleEdges: `scrml:` (bundled stdlib) is the only non-project target; `vendor:` is an edge; a missing one is unresolved", () => {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-r5-me-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "vendor"), { recursive: true });
      writeFileSync(join(dir, "vendor", "bump.scrml"), READER);
      const f = join(dir, "src", "app.scrml");
      const src = "<program>\n${ import { Bump } from \"vendor:bump\"\n import { clamp } from \"scrml:math\" }\n<Bump/>\n</program>\n";
      const me = moduleEdges(f, src);
      expect(me.edges).toEqual([join(dir, "vendor", "bump.scrml")]);
      expect(me.stdlib.length).toBe(1);
      expect(me.unresolved).toEqual([]);
      // a missing vendor file is still impl#1's absolute target — an edge the caller finds outside
      // the project (fixS66 → every cell `let`; the CLI test above proves it end to end)
      const miss = moduleEdges(f, "<program>\n${ import { Bump } from \"vendor:nope\" }\n<Bump/>\n</program>\n");
      expect(miss.edges.concat(miss.unresolved).length).toBeGreaterThan(0);
      // an unknown prefix: the resolver returns it as-is (not a path) → unresolved
      const odd = moduleEdges(f, "<program>\n${ import { Bump } from \"acme:bump\" }\n<Bump/>\n</program>\n");
      expect(odd.edges).toEqual([]);
      expect(odd.unresolved.length).toBeGreaterThan(0);
      // a missing stdlib module is unresolved, not skipped
      expect(moduleEdges(f, "<program>\n${ import { x } from \"scrml:no_such_module_zz\" }\n</program>\n").unresolved.length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("a `^{}` meta block in an IMPORTED file makes the cells `let` (hasMeta spans the project)", () => {
    const out = cli({
      "src/bump.scrml": "${ export const Bump = <span>${@count}</span> }\n^{ }\n",
      "src/app.scrml": app("./bump.scrml").replace("<count> = 0", "<count> = 0\n<s> = \"a\""),
    }, "src/app.scrml", false);
    expect(out).toContain(`let <s="a"/>`);
    expect(out).toContain("<count> = 0"); // S486: `^{}` anywhere in the project — an int cell's uses are not mechanical
  });

  test("writeEvents (LOW): a `@name` parseStatements drops (inside `?{…}`) is an `unknown` write", () => {
    for (const payload of ["@k = ?{SELECT * FROM t WHERE x = ${@m}}.get()", "@k = ?{UPDATE t SET x = ${@m = 3}}.run()"]) {
      const synthetic = { kind: "logic", span: { start: 0, end: 30 }, body: [{ kind: "future-thing", span: { start: 2, end: 28 }, payload }] };
      const ev = writeEvents(synthetic).map((e) => [e.name, e.w]);
      expect(ev).toContainEqual(["m", "unknown"]);
      expect(ev).toContainEqual(["k", "assign"]);
    }
  });
  test("writeEvents: a `comment` node impl#1's splitter classified is prose — its `@name` is no write (the cell stays locked)", () => {
    const astOf = (src) => buildAST(splitBlocks("t.scrml", src)).ast;
    // (a comment that LOOKS like a write — `@s = .B` — is still made `let` by the lexical layer,
    // which does not strip comments: additional fail-closed, by design)
    const src = "// the old body carried `<#tick when @s is .A />` here\n${\n    type S:enum = { A, B }\n    <s>:S = .A\n}\n<program>\n    <p if=(@s is .A)>a</p>\n</>\n";
    expect(writeEvents(astOf(src)).filter((e) => e.name === "s" && e.w !== "div")).toEqual([]);
    expect(fix(src).output).not.toContain("let <s");
  });
});

describe("§14 r6 review nits — the stdlib trust guard; isInside", () => {
  // The write scan does not read the bundled stdlib (moduleEdges: a `scrml:` import is outside the
  // project, by trust). That trust is sound only while no stdlib module exports a MARKUP COMPONENT —
  // a component body is expanded into the importer and can write the importer's cells (`@count`).
  // This guard fails the day one is added; the fix then is to scan the stdlib, not to drop the test.
  const exportedComponents = (filePath, source) => {
    const ast = buildAST(splitBlocks(filePath, source)).ast;
    if (!ast) return [`${filePath}: impl#1's front end built no AST`];
    const found = new Set();
    const componentDefs = new Set();
    const exports = [];
    const walk = (n) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.kind === "component-def" && typeof n.name === "string") componentDefs.add(n.name);
      if (n.kind === "export-decl") exports.push(n);
      for (const v of Object.values(n)) if (v && typeof v === "object") walk(v);
    };
    walk(ast);
    for (const c of ast.components ?? []) if (typeof c?.name === "string") componentDefs.add(c.name);
    for (const e of [...exports, ...(ast.exports ?? [])]) {
      const name = typeof e.exportedName === "string" ? e.exportedName : "";
      const rhs = typeof e.raw === "string" ? e.raw.replace(/^[\s\S]*?=\s*/, "") : "";
      // A const export whose right-hand side is markup (the shape the component expander instantiates
      // — fix-s66 componentBodyOf), or an exported / re-exported component-def name. (A capitalised
      // const alone is NOT one: impl#1's registry stamps category "const" on `export const TSError =
      // _TSError`, and the expander routes on category first.)
      if (e.exportKind === "const" && rhs.trimStart().startsWith("<")) found.add(name);
      for (const s of e.specifiers ?? e.names ?? []) {
        const local = typeof s === "string" ? s : s?.local ?? s?.imported;
        const exported = typeof s === "string" ? s : s?.exported ?? s?.local;
        if (componentDefs.has(local) || componentDefs.has(exported)) found.add(exported);
        if ((e.exportKind === "re-export" || e.exportKind === "re-export-all") && /^[A-Z]/.test(exported ?? "")) found.add(exported);
      }
      if (componentDefs.has(name)) found.add(name);
    }
    return [...found].map((n) => `${filePath}: exports component ${n}`);
  };

  test("detector bites: an exported markup component (every spelling) is found; a const / function export is not", () => {
    expect(exportedComponents("a.scrml", "${ export const Bump = <button onclick=${@count = @count + 1}>+</button> }\n")).toHaveLength(1);
    expect(exportedComponents("b.scrml", "export const Tag = <span>hi</span>\n")).toHaveLength(1);
    expect(exportedComponents("c.scrml", "const Card = <div class=\"c\">x</div>\n${ export { Card } }\n")).toHaveLength(1);
    expect(exportedComponents("d.scrml", "${ export const helper = 3 }\n")).toEqual([]);
    expect(exportedComponents("e.scrml", "${ export function slug(s) { return s } }\n")).toEqual([]);
  });

  test("GUARD: no file under stdlib/ (nor impl#1's bundled stdlib dir) exports a markup component", () => {
    const roots = new Set([
      join(import.meta.dir, "../../../stdlib"),
      dirname(resolveModulePathNative("scrml:__scrml_fix_probe__", "/")),
    ]);
    const files = [];
    const walkDir = (d) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walkDir(p);
        else if (p.endsWith(".scrml")) files.push(p);
      }
    };
    for (const r of roots) walkDir(r);
    expect(files.length).toBeGreaterThan(40);
    const hits = files.flatMap((f) => exportedComponents(f, readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });

  test("isInside: segment-based — `..foo` is a directory name, not a parent step", () => {
    expect(isInside("/a/b", "/a/b")).toBe(true);
    expect(isInside("/a/b", "/a/b/c.scrml")).toBe(true);
    expect(isInside("/a/b", "/a/b/..foo/c.scrml")).toBe(true);
    expect(isInside("/a/b", "/a/b/..")).toBe(false);
    expect(isInside("/a/b", "/a/c.scrml")).toBe(false);
    expect(isInside("/a/b", "/a/bc/x.scrml")).toBe(false);
    expect(isInside("/a/b", "/a/b/../c/x.scrml")).toBe(false);
  });
});

// s486-fix-shape4 — §6.2 Shape 4 (`<x>: T`, no `= expr`) → the §66 own value (O31 RULED S473 D6:
// "its own value is that type's canonical empty: `0` for `int` / `number`, `""` for `string`, `false`
// for `bool`, `[]` for a sequence; `not` (with the implicit `(not to T)` lifecycle, §14.12) for a type
// with no canonical empty"). The value is the one impl#1's AST synthesizes, never one the translator picks.
describe("§15 Shape 4 — typed declaration with no initializer", () => {
  test("canonical-empty types get the explicit empty (§6.2: `<name>: T` is exact sugar for `<name>: T = <canonical-empty-of-T>`)", () => {
    const out = clean(wrapP(`\${\n  <c>: int\n  <k>: integer\n  <r>: number\n  <s>: string\n  <b>: bool\n  <bb>: boolean\n  <xs>: string[]\n}\n<p>\${@c}\${@k}\${@r}\${@s}\${@b}\${@bb}\${@xs.length}</p>`));
    for (const t of ["<c:int=0/>", "<k:integer=0/>", "<r:number=0/>", `<s:string=""/>`, "<b:bool=false/>", "<bb:boolean=false/>", "<xs:string[]=[]/>"]) {
      expect(out).toContain(t);
    }
    expect(out).not.toContain("${\n"); // the all-declaration block unwrapped
  });

  test("a written Shape-4 cell → let; a written Shape-4 sequence is reported (grants are CTX)", () => {
    expect(clean(wrapP(`<c>: int\nfunction f() { @c = 2 }\n<button onclick=f()>x</button>\n<p>\${@c}</p>`))).toContain("let <c:int=0/>");
    const r = blocked(wrapP(`<xs>: int[]\nfunction f() { @xs.push(2) }\n<button onclick=f()>x</button>`), "written sequence");
    expect(r.output).toContain("<xs>: int[]");
  });

  test("a union admitting absence gets `not` (no lifecycle); spacing per §66.2.4", () => {
    expect(clean(wrapP(`<u>: string | not\n<p>\${@u}</p>`))).toContain("<u:string | not=not/>");
  });

  test("no canonical empty (a :struct) → O31's no-`=` form, keeping the implicit (not to T) lifecycle", () => {
    const out = clean(wrapP(`type User:struct = { name: string }\n<user>: User\n<p>x</p>`));
    expect(out).toContain("<user:User/>");
    expect(out).not.toContain("<user:User=not/>");
  });

  test("a refinement type → the no-`=` form (E-REFINEMENT-NO-DEFAULT stays the compiler's check)", () => {
    expect(clean(wrapP(`<x>: number(>0)\n<p>\${@x}</p>`))).toContain("<x:number(>0)/>");
  });

  test("attributes are carried", () => {
    expect(clean(wrapP(`<v debounced=1s>: int\n<p>\${@v}</p>`))).toContain("let <v:int=0 debounced=1s/>");
  });

  test("NEGATIVE: a trailing `;` or comment impl#1 reads into the type is reported, untouched", () => {
    let r = blocked(wrapP(`<y>: int;\n<p>\${@y}</p>`), "impl#1 read the annotation as `int;`");
    expect(r.output).toContain("<y>: int;");
    r = blocked(wrapP(`<y>: int // note\n<p>\${@y}</p>`), "Shape 4");
    expect(r.output).toContain("<y>: int // note");
  });

  test("NEGATIVE: a lifecycle-typed no-RHS declaration is reported, untouched", () => {
    const r = blocked(wrapP(`<q>: (not to string)\n<p>\${@q}</p>`), "Shape 4");
    expect(r.output).toContain("<q>: (not to string)");
  });

  // S239 r1 HIGH-1: impl#1 reads an `=` initializer on a LATER line as the declaration's own
  // (`node.init` = "5"); Shape 4 wrote `<c:int=5/>` and left `  = 5` dangling.
  test("NEGATIVE (r1 HIGH-1): an initializer on the next line is not Shape 4 — reported, untouched", () => {
    const cases = [
      [`<c>: int\n  = 5`, "  = 5"],
      [`<s>: string\n  = "hi"`, `  = "hi"`],
      [`<a>: int = 1\n<e>: int\n  = @a + 1`, "  = @a + 1"],
      [`type N:struct = { n: string }\n<u>: N\n  = { n: "a" }`, `  = { n: "a" }`],
      [`\${\n  <c>: int\n\n    = 5\n}`, "    = 5"],
      [`<c>: int\n// note\n  = 5`, "  = 5"],
    ];
    for (const [body, tail] of cases) {
      const r = blocked(wrapP(`${body}\n<p>x</p>`), "follows on a later line");
      expect(r.output).toContain(tail);
      expect(r.output).not.toMatch(/<(c|s|e|u):[^/]*\/>/);
    }
    // no `=` on the following line: still Shape 4, the canonical empty written.
    expect(fix(wrapP(`<c>: int\n<p>x</p>`)).output).toContain("<c:int=0/>");
  });
});

// s486-fix-shape4 — O35(d), RULED S462: SPEC §66.3 rules 5–10. Rule 5: "An own value written without
// `:T` whose initializer is not a literal takes its type from its INITIALIZER, and from nothing else.
// The initializer SHALL be a member of the inferable set, which is closed". The translator writes the
// type the set gives (an `int` result impl#1 reads as a JS number is refused — r5) and reports
// everything else.
describe("§16 O35(d) — untyped non-literal own values (§66.3 rules 5–10)", () => {
  test("(b)+(c) arithmetic over typed @refs; a chain of derived values", () => {
    const out = clean(wrapP(`<base> = 2.5\nconst <d> = @base * 2\nconst <q> = @d * 2\nfunction g() { @base = 3 }\n<button onclick=g()>x</button>\n<p>\${@q}</p>`));
    expect(out).toContain("<d:number=(@base * 2)/>");
    expect(out).toContain("<q:number=(@d * 2)/>");
    // S486: over an `int` literal the chain is §66.3 `int` throughout, impl#1's JS number — decided
    // from the uses, together: only display here → `:number` throughout …
    let o = clean(wrapP(`<base> = 2\nconst <d> = @base * 2\nconst <q> = @d * 2\n<p>\${@q}</p>`));
    for (const t of ["<base:number=2/>", "<d:number=(@base * 2)/>", "<q:number=(@d * 2)/>"]) expect(o).toContain(t);
    // … and an `int` reader at the end makes every link `:int`
    o = clean(wrapP(`<base> = 2\nconst <d> = @base * 2\nconst <q> = @d * 2\n<c>: int = @q\n<p>\${@c}</p>`));
    for (const t of ["<base:int=2/>", "<d:int=(@base * 2)/>", "<q:int=(@d * 2)/>", "let <c:int=@q/>"]) expect(o).toContain(t);
  });

  test("(c) two int literals give int — impl#1 reads it as a JS number: `:int` / `:number` from its uses (S486)", () => {
    expect(clean(wrapP(`const <x> = 5 + 3\n<p>\${@x}</p>`))).toContain("<x:number=(5 + 3)/>");
    expect(clean(wrapP(`const <x> = 5 + 3\n<c>: int = @x\n<p>\${@c}</p>`))).toContain("<x:int=(5 + 3)/>");
  });

  test("(c) `+` over two strings → string; (d) a comparison → bool", () => {
    const out = clean(wrapP(`<s> = "a"\n<t> = @s + "b"\n<big> = @s == "a"\n<p>\${@t}\${@big}</p>`));
    expect(out).toContain(`let <t:string=(@s + "b")/>`);
    expect(out).toContain(`let <big:bool=(@s == "a")/>`);
  });

  test("(d) comparison with a qualified UNIT variant (a literal of E — PA reading S462)", () => {
    const out = clean(wrapP(`type Phase:enum = { Idle, Busy(n: int) }\n<phase>: Phase = .Idle\n<ok> = @phase == Phase.Idle\n<p>\${@ok}</p>`));
    expect(out).toContain("let <ok:bool=(@phase == Phase.Idle)/>");
  });

  test("(e) ternary; (f) `.length` of a sequence → int, spelled from its uses (S486)", () => {
    const out = clean(wrapP(`<on> = true\n<xs> = [1, 2]\n<n> = @xs.length\n<v> = @on ? 1 : 2.5\n<p>\${@n}\${@v}</p>`));
    expect(out).toContain("let <n:number=(@xs.length)/>");
    expect(out).toContain("let <v:number=(@on ? 1 : 2.5)/>");
    expect(clean(wrapP(`<xs> = [1, 2]\n<n> = @xs.length\n<c>: int = @n\n<p>\${@c}</p>`))).toContain("let <n:int=(@xs.length)/>");
  });

  test("(g) a call with a declared return; a payload variant's construction `E.V(…)` → E", () => {
    const out = clean(wrapP(`type Doc:enum = { Empty, Note(t: string) }\nfunction f() -> string { return "x" }\n<a> = f()\n<d> = Doc.Note("hi")\n<p>\${@a}</p>`));
    expect(out).toContain("let <a:string=(f())/>");
    expect(out).toContain(`let <d:Doc=(Doc.Note("hi"))/>`);
  });

  test("an `int` a DECLARED type gives stays `int` (an `int` cell, a `-> int` return); literal-only int → number", () => {
    const out = clean(wrapP(`fn half(n: int) -> int { return n }\n<a>: int = 4\n<b> = half(2)\n<c> = @a * 2\n<p>\${@b}\${@c}</p>`));
    expect(out).toContain("let <b:int=(half(2))/>");
    expect(out).toContain("let <c:int=(@a * 2)/>");
    expect(blocked(wrapP(`<a>: int = 4\n<d> = @a / 2\n<p>\${@d}</p>`), "E-INT-DIVISION").output).toContain("<d> = @a / 2");
  });

  // S239 r1 HIGH-2 → S486: `<a> = 5` is `int` by §66.3 rule 3, a cell reading it `int` by rule 5(c);
  // an `int` reader decides the whole chain `:int` (it never gets a `:number` twin — E-TYPE-031).
  test("NEGATIVE (r1 HIGH-2): an int read through an undecided cell makes every link `:int`, never `:number`", () => {
    let out = clean(wrapP(`<a> = 5\n<b> = @a + 1\n<c>: int = @b\n<p>\${@c}</p>`));
    for (const t of ["<a:int=5/>", "let <b:int=(@a + 1)/>", "let <c:int=@b/>"]) expect(out).toContain(t);
    // transitively: b → d → the int reader
    out = clean(wrapP(`<a> = 5\n<b> = @a + 1\n<d> = @b * 2\n<c>: int = @d\n<p>\${@c}</p>`));
    for (const t of ["<a:int=5/>", "let <b:int=(@a + 1)/>", "let <d:int=(@b * 2)/>"]) expect(out).toContain(t);
    // hex and negative integer literals are `int` too
    expect(clean(wrapP(`<a> = 0x10\n<b> = @a + 1\n<c>: int = @b\n<p>\${@c}</p>`))).toContain("<a:int=0x10/>");
    expect(clean(wrapP(`<a> = -5\n<b> = @a + 1\n<c>: int = @b\n<p>\${@c}</p>`))).toContain("<a:int=(-5)/>");
    // through `.length` (literal-only int) the same
    out = clean(wrapP(`<xs> = [1, 2]\n<n> = @xs.length\n<m> = @n + 1\n<c>: int = @m\n<p>\${@c}</p>`));
    expect(out).toContain("let <m:int=(@n + 1)/>");
    expect(out).not.toMatch(/<[nm]:number/);
  });

  // S239 r2 (HIGH-2 residual): a reader typed `int | not`, `int?`, `int(>0)` (or any union admitting
  // `int` but not `number`) is an `int` use as much as `int` is.
  const INT_READER_TYPES = ["int | not", "int?", "int(>0)", "(int | not)", "int(>0) | not", "integer | not", "integer?", "int | string", " int  |  not "];
  test("NEGATIVE (r2 HIGH-2): every reader type admitting `int` but not `number` is an `int` use", () => {
    for (const t of INT_READER_TYPES) {
      let out = fix(wrapP(`<a> = 5\n<b> = @a + 1\n<c>: ${t} = @b\n<p id="c">\${@c}</p>`)).output;
      expect(out).toContain("let <b:int=(@a + 1)/>");
      expect(out).not.toContain("<b:number");
      out = fix(wrapP(`<a> = 5\n<b> = @a + 1\n<d> = @b * 2\n<c>: ${t} = @d\n<p>\${@c}</p>`)).output;
      expect(out).toContain("let <d:int=(@b * 2)/>");
      expect(fix(wrapP(`<a> = 5\n<c>: ${t} = @a\n<p>\${@c}</p>`)).output).toContain("<a:int=5/>");
    }
  });

  test("(r2 HIGH-2) a reader whose type also admits `number` (or is `number`) is neutral — `:number`", () => {
    for (const t of ["number", "int | number", "number | not", "number?", "(int | number) | not"]) {
      const out = fix(wrapP(`<a> = 5\n<b> = @a + 1\n<c>: ${t} = @b\n<p>\${@c}</p>`)).output;
      expect(out).toContain("<a:number=5/>");
      expect(out).toContain("let <b:number=(@a + 1)/>");
    }
  });

  // S239 r1 LOW Mg / Mh: a ternary / unary `-` carries the undecided cell — `int` exactly when it is.
  test("(r2 Mg → S486) a ternary over an undecided cell carries it: `:number` alone, `:int` with an `int` reader", () => {
    expect(clean(wrapP(`<f> = true\n<a> = 5\n<v> = @f ? @a : 2\n<p>\${@v}</p>`))).toContain("let <v:number=(@f ? @a : 2)/>");
    expect(clean(wrapP(`<f> = true\n<a> = 5\n<v> = @f ? 2 : @a\n<p>\${@v}</p>`))).toContain("let <v:number=(@f ? 2 : @a)/>");
    const out = clean(wrapP(`<f> = true\n<a> = 5\n<v> = @f ? @a : 2\n<c>: int = @v\n<p>\${@c}</p>`));
    expect(out).toContain("<a:int=5/>");
    expect(out).toContain("let <v:int=(@f ? @a : 2)/>");
  });

  test("(r2 Mh → S486) unary `-` over an undecided cell carries it", () => {
    expect(clean(wrapP(`<a> = 5\n<v> = -@a\n<p>\${@v}</p>`))).toContain("let <v:number=(-@a)/>");
    const out = clean(wrapP(`<a> = 5\n<v> = -@a\n<c>: int = @v\n<p>\${@c}</p>`));
    expect(out).toContain("<a:int=5/>");
    expect(out).toContain("let <v:int=(-@a)/>");
  });

  // S239 r1 (pre-existing): every integer-literal form is `int` by §66.3 rule 3 (`0xE`'s `E` is a hex
  // digit, not an exponent).
  test("(r2) every integer-literal form feeding an `int` reader is `:int`, directly and through a derived cell", () => {
    for (const lit of ["0x10", "0xE", "0XFF", "0b101", "0o17", "1_000", "0x1_0", "-(5)"]) {
      const out = clean(wrapP(`<a> = ${lit}\n<c>: int = @a\n<p>\${@c}</p>`));
      expect(out).toMatch(new RegExp(`<a:int=\\(?${lit.replace(/[()]/g, "\\$&")}\\)?/>`));
      expect(clean(wrapP(`<a> = ${lit}\n<b> = @a + 1\n<c>: int = @b\n<p>\${@c}</p>`))).toContain("let <b:int=(@a + 1)/>");
    }
    // a fraction / exponent is `number`: never undecided, and a reader of it is `number`
    for (const lit of ["5.0", "1e3"]) {
      expect(fix(wrapP(`<a> = ${lit}\n<c>: int = @a\n<p>\${@c}</p>`)).output).toContain(`<a:number=${lit}/>`);
      expect(clean(wrapP(`<a> = ${lit}\n<b> = @a + 1\n<p>\${@b}</p>`))).toContain("let <b:number=(@a + 1)/>");
    }
  });

  test("(S486) a `/` on an undecided cell makes it — and the cells it flows into — `:number`; a declared `int` operand does not change that", () => {
    const out = clean(wrapP(`<a> = 5\n<k>: int = 2\n<b> = @a + 1\n<e> = @a + @k\n<h> = @a / 2\n<p>\${@b}\${@e}\${@h}</p>`));
    for (const t of ["<a:number=5/>", "let <b:number=(@a + 1)/>", "let <e:number=(@a + @k)/>", "let <h:number=(@a / 2)/>"]) expect(out).toContain(t);
  });

  test("rule 9: a server cell gets its type WRITTEN (the boundary requires `:T`)", () => {
    expect(clean(wrapP(`<a> = 1.5\n<b server> = @a * 2\n<p>\${@b}</p>`))).toContain("let <b:number=(@a * 2) server/>");
  });

  test("rule 8: a cycle of derived values is written untyped (the cycle diagnostic outranks)", () => {
    const out = clean(wrapP(`const <a> = @b + 1\nconst <b> = @a + 1\n<p>\${@a}</p>`));
    expect(out).toContain("<a=(@b + 1)/>");
    expect(out).toContain("<b=(@a + 1)/>");
  });

  // S239 r1 L3 (surviving mutants M5 / M6).
  test("NEGATIVE (r1 L3): a cycle through a non-`const` cell is not a derived cycle — reported, not written untyped", () => {
    const r = blocked(wrapP(`const <a> = @b + 1\n<b> = @a + 1\n<p>\${@a}</p>`), "the cycle");
    expect(r.output).toContain("<b> = @a + 1");
    expect(r.output).not.toContain("<b=(@a + 1)/>");
    expect(r.output).not.toContain("<a=(@b + 1)/>");
  });

  test("NEGATIVE (r1 L3): a ternary whose test is not `bool` is reported", () => {
    let r = blocked(wrapP(`<n> = 1\n<v> = @n ? 1 : 2\n<p>\${@v}</p>`), "a ternary test of type `int`");
    expect(r.output).toContain("<v> = @n ? 1 : 2");
    r = blocked(wrapP(`<s> = "a"\n<v> = @s ? "y" : "n"\n<p>\${@v}</p>`), "a ternary test of type `string`");
    expect(r.output).toContain(`<v> = @s ? "y" : "n"`);
  });

  test("NEGATIVE: `/` between two ints (E-INT-DIVISION in the twin) is reported", () => {
    blocked(wrapP(`const <h> = 7 / 2\n<p>\${@h}</p>`), "E-INT-DIVISION");
  });

  test("NEGATIVE: an undeclared-return call, a member path, `is given`, an uncalled payload variant", () => {
    blocked(wrapP(`function f() { return 1 }\n<a> = f()\n<p>\${@a}</p>`), "the call `f(…)`");
    blocked(wrapP(`type U:struct = { n: string }\n<u>: U | not = not\n<n> = @u.n\n<p>\${@n}</p>`), "the member path `.n`");
    blocked(wrapP(`<s> = "a"\n<g> = @s is given\n<p>\${@g}</p>`), "inferable set");
    blocked(wrapP(`type P:enum = { Idle, Busy(n: int) }\n<p1>: P = .Idle\n<b> = @p1 == P.Busy\n<p>\${@b}</p>`), "payload variant `P.Busy`");
  });

  // S239 r1 L2: the callee was matched by name anywhere in the file, ignoring scope.
  test("NEGATIVE (r1 L2): a call resolves only to a file-scope function — a nested same-named one gives no type", () => {
    let r = blocked(wrapP(`function g() { function f() -> string { return "x" }\n return f() }\n<a> = f()\n<p>\${@a}</p>`), "the call `f(…)`");
    expect(r.output).toContain("<a> = f()");
    // a file-scope `f` beside a nested `f` of the same name is ambiguous
    r = blocked(wrapP(`function f() -> int { return 1 }\nfunction g() { function f() -> string { return "x" }\n return f() }\n<a> = f()\n<p>\${@a}</p>`), "the call `f(…)`");
    expect(r.output).toContain("<a> = f()");
  });

  test("NEGATIVE: a server function's call is outside (no client-side declared return)", () => {
    blocked(wrapP(`server function load() -> string { return "x" }\n<a> = load()\n<p>\${@a}</p>`), "the call `load(…)`");
  });
});

// S239 r1 MED-1: unwrap-logic splits only the program's own `${}` blocks (with the S480 seed-order
// check). A declaration in a `${}` inside a `<page>` / `<channel>` body was rewritten in place — a §66
// opener left inside `${}`, and the seed order unchecked.
describe("§17 r1 — `${}` blocks in item bodies", () => {
  const reason = "logic block inside a `<page>` body";
  test("NEGATIVE: a `${}` in a <page> body is reported, untouched", () => {
    const r = blocked(wrapP(`<page route="/">\n\${\n    <x> = 5\n    <y> = @x + 1\n}\n<p>\${@x} \${@y}</p>\n</page>`), reason);
    expect(r.output).toContain("    <x> = 5\n    <y> = @x + 1");
    expect(r.output).not.toContain("<x:");
  });

  test("NEGATIVE: the seed-order case (a call between two declarations) is reported, untouched", () => {
    const r = blocked(wrapP(`<page route="/">\n\${\n    <n> = 1\n    function bump() { @n = @n + 10; }\n    bump();\n    <m> = @n * 2\n}\n<p>\${@n} \${@m}</p>\n</page>`), reason);
    expect(r.output).toContain("    <n> = 1\n");
    expect(r.output).toContain("    <m> = @n * 2\n");
  });

  test("NEGATIVE: a one-line `${}` in a <channel> body; an engine in a page `${}`", () => {
    let r = blocked(wrapP(`<channel name="c">\${ <x> = 0 }</channel>\n<p>x</p>`), "logic block inside a `<channel>` body");
    expect(r.output).toContain("${ <x> = 0 }");
    r = blocked(wrapP(`type Phase:enum = { Idle, Busy }\n<page route="/">\n\${\n<engine for=Phase initial=.Idle>\n    <Idle rule=.Busy></>\n    <Busy rule=.Idle></>\n</engine>\n}\n<p>x</p>\n</page>`), "engine");
    expect(r.output).toContain("<engine for=Phase initial=.Idle>");
  });

  // S239 r1 NIT: the reason named page / channel / db / theme whatever the `${}` stood in.
  test("NEGATIVE (r2 NIT): the reason names where the `${}` stands — a state block, a nested `${}`", () => {
    let r = blocked(wrapP(`< session>\n\${ <x> = 1 }\n</>\n<p>x</p>`), "logic block inside a `< session>` state block");
    expect(r.output).toContain("${ <x> = 1 }");
    r = blocked(wrapP(`\${\n  if (true) {\n    \${ <x> = 1 }\n  }\n}\n<p>x</p>`), "logic block nested inside an `if-stmt` node");
    expect(r.output).toContain("${ <x> = 1 }");
    for (const b of [r, fix(wrapP(`< session>\n\${ <x> = 1 }\n</>\n<p>x</p>`))]) {
      expect(b.blockers.map((x) => x.reason).join("\n")).not.toContain("page / channel / db / theme");
    }
  });

  test("a declaration directly in a <page> body (no `${}`) is still rewritten", () => {
    const out = fix(wrapP(`<page route="/">\n    <x> = 5\n<p>\${@x}</p>\n</page>`)).output;
    expect(out).toContain("<x:number=5/>");
  });
});

// S239 r2 MED-A: the int-reader guard must survive a second run. impl#1 does not surface a §66
// opener (`let <c:int=@b/>`) as a declaration, so once the reader was rewritten a second run lost
// the guard and wrote the refused cell `:number` (E-TYPE-031). intReaderCells now also reads the
// own value of every §66 opener whose type admits `int` but not `number` (openerIntReads).
describe("§18 r3 — idempotence of the int-reader refusal; `${}` in a no-program <db>", () => {
  const twice = (src) => {
    const r1 = fix(src);
    const r2 = fix(r1.output);
    expect(r2.output).toBe(r1.output);
    expect(r2.applied.filter((a) => a.rule !== "pre-migrate")).toEqual([]);
    return r1;
  };
  const REPROS = {
    "O35(d) sum": ["<b> = 5 + 3", wrapP(`<b> = 5 + 3\n<c>: int = @b\n<p id="c">\${@c}</p>`)],
    "O35(d) -(-5)": ["<b> = -(-5)", wrapP(`<b> = -(-5)\n<c>: int = @b\n<p id="c">\${@c}</p>`)],
    "literal, non-integer write": ["<a> = 5", wrapP(`<a> = 5\n<c>: int = @a\n<button onclick=\${@a = 2.5}>x</button>\n<p id="c">\${@c}</p>`)],
    "through a derived cell": ["<b> = @a + 1", wrapP(`<a> = 5\n<b> = @a + 1\n<c>: int = @b\n<p id="c">\${@c}</p>`)],
  };
  for (const [name, [cell, src]] of Object.entries(REPROS)) {
    test(`NEGATIVE (r2 MED-A → S486): fix twice == fix once — ${name}; the cell is never written \`:number\` for the int reader`, () => {
      const r = twice(src);
      expect(r.output).not.toMatch(/<[ab]:number/);
      if (cell === "<a> = 5") {
        // an `int` use AND a non-integer write: refused — and its `int` reader with it (MED-R5)
        expect(r.output).toContain(cell);
        expect(r.output).toContain("<c>: int = @a");
        expect(r.blockers.map((b) => b.reason).join("\n")).toContain(INT_USES);
      } else {
        expect(r.output).toMatch(/let <c:int=@[ab]\/>/);
        expect(r.output).toMatch(/<b:int=/);
      }
    });
  }

  test("NEGATIVE (r2 MED-A, the review's cases7): a half-migrated file — the int reader already a §66 opener — still refuses the cell", () => {
    for (const t of ["int", "int|not", "int(>0)", "(int|not)", "integer"]) {
      for (const reader of [`let <c:${t}=@b/>`, `<c:${t}=(@b + 1)/>`, `let <c:${t}=(\n  @b * 2\n)/>`]) {
        const src = wrapP(`<b> = 5 + 3\n${reader}\n<p id="c">\${@c}</p>`);
        const r = blocked(src, "may already hold a §66 declaration"); // its readers are not in impl#1's tree
        expect(r.output).toBe(src);
      }
    }
    // the literal path too
    const src = wrapP(`<a> = 5\nlet <c:int=@a/>\n<button onclick=\${@a = 2.5}>x</button>\n<p>\${@c}</p>`);
    expect(blocked(src, "may already hold a §66 declaration").output).toBe(src);
  });

  test("(r2 MED-A → r4) a §66 opener typed `number` / admitting `number`, or one in a comment, is not an int reader — but the file is half-migrated, so the cell is refused (r4), never `:number`", () => {
    for (const reader of ["let <c:number=@b/>", "let <c:int|number=@b/>", "// let <c:int=@b/>", "/* <c:int=@b/> */"]) {
      const src = wrapP(`<b> = 5 + 3\n${reader}\n<p>x</p>`);
      const r = blocked(src, "may already hold a §66 declaration");
      expect(r.output).toBe(src);
    }
    // the same readers in the legacy dialect are in impl#1's tree: a `number` position is neutral, a
    // comment reads nothing — `:number` (S486)
    for (const reader of ["<c>: number = @b", "<c>: int | number = @b", "// <c>: int = @b"]) {
      expect(clean(wrapP(`<b> = 5 + 3\n${reader}\n<p>x</p>`))).toContain("<b:number=(5 + 3)/>");
    }
  });

  // S239 r2 L-B: with a `<program>` the program-markup clause of inUnsplitLogic refuses a `${}` in a
  // `<db>` body on its own; with NO `<program>` only the state-block clause does.
  test("NEGATIVE (r2 L-B): a `${}` inside a <db> state block in a file with no <program> is reported, untouched", () => {
    const src = `<db src="t.db" tables="items">\n\${ <x> = 1 }\n</db>\n<p>\${@x}</p>\n`;
    const r = blocked(src, "logic block inside a `< db>` state block");
    expect(r.output).toContain("${ <x> = 1 }");
    expect(r.output).not.toContain("<x:");
  });
});

// S239 r3 HIGH-A / HIGH-B: openerIntReads is a TEXT scan (impl#1's tree cannot represent a §66
// opener), and it missed two readers — a newline right after `=`, and every reader after a prose
// `/*`. r4 makes soundness independent of the scan: in a file / project holding ANY §66 opener
// (hasS66Opener, coarse by design), a cell whose §66.3 type is `int` is never written `:number` —
// it is refused. The scan now only decides whether a cell can be PROMOTED to `:int`; a miss refuses.
describe("§19 r4 — a half-migrated file never writes an `int` cell `:number` (fail closed by construction)", () => {
  const twice = (src) => {
    const r1 = fix(src);
    const r2 = fix(r1.output);
    expect(r2.output).toBe(r1.output);
    expect(r2.applied.filter((a) => a.rule !== "pre-migrate")).toEqual([]);
    return r1;
  };
  const noIntAsNumber = (out) => {
    for (const c of ["a", "b", "b2", "total", "tot"]) expect(out).not.toMatch(new RegExp(`<${c}:number=`));
  };

  test("NEGATIVE (r3 HIGH-A, cases9/mlval): a newline right after the reader's `=` — refused, run 1 and run 2", () => {
    const src = wrapP(`<a> = 5\n<b> = @a + 1\n<b2> = 5 + 3\nlet <c:int=\n  (@b)/>\nlet <d:int=\n  @b2/>\n<p id="c">\${@c}\${@d}</p>`);
    const r = twice(src);
    expect(r.output).toBe(src);
    noIntAsNumber(r.output);
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("may already hold a §66 declaration");
  });

  test("NEGATIVE (r3 HIGH-B, cases10/slashstar): a prose `/*` before the reader — refused, run 1 and run 2", () => {
    const src = wrapP(`<a> = 5\n<b> = @a + 1\n<p>glob /* all</p>\nlet <c:int=@b/>\n<p id="c">\${@c}</p>`);
    const r = twice(src);
    expect(r.output).toBe(src);
    noIntAsNumber(r.output);
  });

  test("NEGATIVE (r3 HIGH-B, the run-twice path): legacy reader after a prose `/*` — run 1 refuses `b` and rewrites `c`; run 2 still refuses `b`", () => {
    // S486: the reader is in impl#1's tree (legacy) — `b` is decided `:int` with it; run 2 changes nothing
    const r = twice(wrapP(`<b> = 5 + 3\n<p>glob /* all</p>\n<c>: int = @b\n<p>\${@c}</p>`));
    expect(r.output).toContain("let <b:int=(5 + 3)/>");
    expect(r.output).toContain("let <c:int=@b/>");
    noIntAsNumber(r.output);
  });

  test("NEGATIVE: a prose `/* … */` span between readers hides them from the scan — the literal and the O35(d) cell are refused, never `:number`", () => {
    const src = wrapP(`<b> = 5 + 3\n<a> = 5\n<p>glob /* all</p>\nlet <c:int=@b/>\nlet <d:int=@a/>\n<p>x */ y</p>\n<p>\${@c}\${@d}</p>`);
    const r = twice(src);
    expect(r.output).toBe(src);
    noIntAsNumber(r.output);
  });

  test("`:int` promotion reads the TREE's legacy readers, by full name (`@total` is not `@tot` — S239 r3 L-B mutant Mr)", () => {
    const r = twice(wrapP(`<tot> = 5\n<total> = 5\n<c>: int = @total\n<p>\${@c}\${@tot}</p>`));
    expect(r.output).toContain("<total:int=5/>");
    expect(r.output).toContain("<tot:number=5/>");
    const r2 = twice(wrapP(`<tot> = 5\n<total> = 5\n<c>: int = @tot + 1\n<p>\${@c}\${@total}</p>`));
    expect(r2.output).toContain("<tot:int=5/>");
    expect(r2.output).toContain("<total:number=5/>");
    // a §66 reader is not in the tree: in a half-migrated file the cell is refused, not promoted —
    // so run 2 cannot promote a cell run 1 refused (the reader set does not grow across runs)
    const half = wrapP(`<tot> = 5\n<total> = 5\nlet <c:int=@total/>\n<p>\${@c}\${@tot}</p>`);
    expect(twice(half).output).toBe(half);
  });

  test("NEGATIVE: a TYPED ATTRIBUTE reader (§66.2.2 (ii); r3 never counted one) — `:number` there is E-TYPE-031 on the bootstrap; refused", () => {
    for (const reader of ["<swatch n:int=@b/>", "<swatch\n  data-n:int |\n  not=(@b)>\n</>", "<swatch label:Count=@b/>"]) {
      const src = wrapP(`<b> = 5 + 3\n<a> = 5\n${reader}\n<p>\${@a}\${@b}</p>`);
      const r = twice(src);
      expect(r.output).toBe(src);
      noIntAsNumber(r.output);
    }
  });

  test("over-refusal is the price (INTERIM): ANY §66 opener that may read (even an unrelated `:string` one) refuses the `:number`-spelled int cells; a pure-legacy file still writes them", () => {
    const legacy = wrapP(`<n> = 5\n<m> = 2 + 3\n<s> = "x"\n<p>\${@n}\${@m}\${@s}</p>`);
    const out = fix(legacy).output;
    expect(out).toContain("<n:number=5/>");
    expect(out).toContain("<m:number=(2 + 3)/>"); // S486: O35(d) `int` with only neutral uses → `:number`
    // S487 fix-translator3 item 1: a §66 opener that reads nothing (`let <s:string="x"/>`) no longer
    // half-migrates (§30); one that reads a cell still does
    const half = wrapP(`<n> = 5\n<m> = 2 + 3\n<u> = "x"\nlet <s:string=@u/>\n<p>\${@n}\${@m}\${@s}</p>`);
    const r = twice(half);
    expect(r.output).toContain("<n> = 5\n<m> = 2 + 3\n");
    expect(r.output).not.toMatch(/<[nm]:/);
    // non-int cells are unaffected: a `number` literal / a string is still written
    const r3 = twice(wrapP(`<f> = 2.5\n<t> = "a"\nlet <s:string=@t/>\n<p>\${@f}\${@t}\${@s}</p>`));
    expect(r3.output).toContain("<f:number=2.5/>");
    expect(r3.output).toContain(`<t="a"/>`);
  });

  test("NEGATIVE: a §66 opener in ANOTHER project file (the scan-missed newline shape) half-migrates the project — the entry's int cell is refused", () => {
    const src = wrapP(`<b> = 5 + 3\n<p>\${@b}</p>`);
    const legacySrc = wrapP(`<a> = 5\n<p>\${@a}</p>`);
    expect(fix(legacySrc, { auxSources: { "lib.scrml": "<k>: int = 1\n" } }).output).toContain("<a:number=5/>");
    for (const lib of ["let <c:int=\n  (@a)/>\n", "<p>glob /* all</p>\nlet <c:int=@a/>\n"]) {
      const r = fix(legacySrc, { auxSources: { "lib.scrml": lib } });
      expect(r.output).toBe(legacySrc);
      expect(r.blockers.map((b) => b.reason).join("\n")).toContain("may already hold a §66 declaration");
    }
    // S486: an O35(d) `int` cell in a pure-legacy project is decided from its uses (display → `:number`)
    expect(fix(src, { auxSources: { "lib.scrml": "<k>: int = 1\n" } }).output).toContain("<b:number=(5 + 3)/>");
  });

  test("hasS66Opener: every §66 declaration shape that reads counts; legacy declarations, markup, URLs, CSS, utility classes do not", () => {
    const yes = [
      "<c:int=@b/>", "let <c:int=\n (@b)/>", "<c=@b/>", "let <c/>", "const <d/>", "export <e/>", "/* <c:int=1/> */",
      "<c:struct>", "<swatch n:int=@b/>", "<swatch\n  n:int=\n  @b/>", "<swatch n:int | not=@b/>", "<swatch n:int |\n  not=@b/>",
      "<swatch data-n:int=@b/>", "<swatch n:int(>0)=@b/>", "<swatch n:(not to int)=@b/>", "<swatch n:int(!= 3)=@b/>", "<swatch a=\"x\"n:int=@b/>",
      "<swatch onfoo:int=@b/>", "<swatch one:int=@b/>",
    ];
    for (const t of yes) expect([t, hasS66Opener(t)]).toEqual([t, true]);
    const no = [
      "<a> = 5", "const <d> = @a * 2", "<c>: int = @b", "<p class=\"x\">a /* b</p>", "<program>\n</program>", "< db src=\"t.db\">",
      "a < b ? c : d", "import { x } from \"scrml:store\"", "<a href=\"https://x.y\">", "<b class=\"p-2 hover:bg-red-600\" onclick=f()>",
      ".btn:hover { color:red; }", "type Status:enum = { A, B }", "<Loading : \"x\">", "<input bind:value=@b class:on=@b style:x=@b/>",
      "<swatch n:int/>", "<swatch n:int =@b/>", "<channel name=\"c\" onclient:open=${f()} onserver:message=${g()}>",
    ];
    for (const t of no) expect([t, hasS66Opener(t)]).toEqual([t, false]);
  });
});

// S239 r4 HIGH-C: the int-reader guard saw only DECLARATION initializers, so an O35(d) cell whose
// §66.3 type is `int`, written `:number`, broke at int contexts that are not declarations — an `int`
// cell assignment, an `int` local, a `-> int` return, an `int` struct field (bootstrap E-TYPE-031,
// impl#1 passes). r5: the O35(d) path never writes such a cell `:number`, whoever reads it.
describe("§20 r5 — an O35(d) `int` cell is never written `:number` (int contexts beyond declarations)", () => {
  const USES = {
    assign: (b) => `<i>: int = 0\nfunction g() { @i = @${b}; }\n<button id="g" onclick=g()>g</button>`,
    local: (b) => `function h() -> int { let x: int = @${b}; return x; }\n<c>: int = h()`,
    ret: (b) => `function h() -> int { return @${b}; }\n<c>: int = h()`,
    struct: (b) => `type P:struct = { n: int }\n<c>: P = { n: @${b} }`,
  };
  const INITS = {
    "5 + 3": "<b> = 5 + 3",
    "@a + 1": "<a> = 5\n<b> = @a + 1",
    ".length": "<xs> = [1, 2]\n<b> = @xs.length",
    "-(-5)": "<b> = -(-5)",
  };
  for (const [use, mk] of Object.entries(USES)) {
    for (const [init, decl] of Object.entries(INITS)) {
      test(`NEGATIVE (r4 HIGH-C → S486): ${use} ← \`${init}\` — an \`int\` use: \`:int\`, never \`:number\`; fix twice == fix once`, () => {
        const src = wrapP(`${decl}\n${mk("b")}\n<p id="x">\${@b}</p>`);
        const r = fix(src);
        expect(r.output).toMatch(/<b:int=/);
        expect(r.output).not.toMatch(/<[ab]:number/);
        const r2 = fix(r.output);
        expect(r2.output).toBe(r.output);
      });
    }
  }

  test("`/` over int cells is `number` by the rules — still written `:number`, idempotent", () => {
    expect(clean(wrapP(`<a> = 5\n<b> = @a / 2\n<p>\${@b}</p>`))).toContain("let <b:number=(@a / 2)/>");
    expect(clean(wrapP(`<a> = 5\n<f> = 2.5\n<b> = @a / @f\n<p>\${@b}</p>`))).toContain("let <b:number=(@a / @f)/>");
  });

  test("an `int` a DECLARED type gives is still written `:int` (not refused)", () => {
    expect(clean(wrapP(`<k>: int = 2\n<b> = @k + 1\n<p>\${@b}</p>`))).toContain("let <b:int=(@k + 1)/>");
  });
});

// S486 — ruling:user-voice-scrml.md-S486-fix-literal-int-from-uses: "scan the cell's uses in impl#1's
// tree — any int-typed use and no number-only use (`/`, float write) → `:int`; any number-only use and
// no int use → `:number`; both or unclear → refuse and report." Applied to the literal path (S449 wrote
// `<b> = 5` as `:number` whatever read it) AND the O35(d) path (#2222 r5 refused every `int` result).
describe("§21 S486 — `:int` or `:number` from the cell's uses (literal + O35(d))", () => {
  const twice = (src) => {
    const r1 = fix(src);
    const r2 = fix(r1.output);
    expect(r2.output).toBe(r1.output);
    expect(r2.applied.filter((a) => a.rule !== "pre-migrate")).toEqual([]);
    return r1;
  };
  // every int-typed position (each an E-TYPE-031 on the bootstrap for a `:number` value — probed S486)
  const INT_POS = {
    "an `int` cell write": `<i>: int = 0\nfunction g() { @i = @b; }\n<button onclick=g()>g</button>`,
    "an `int` local": `function h() -> int { let x: int = @b; return x; }\n<p>\${h()}</p>`,
    "a `-> int` return": `function h() -> int { return @b; }\n<p>\${h()}</p>`,
    "an `int` struct field": `type P:struct = { n: int }\n<c>: P = { n: @b }\n<p>\${@c.n}</p>`,
    "an `int` parameter": `function k(n: int) -> int { return n; }\n<p>\${k(@b)}</p>`,
    "an `int` declaration": `<c>: int(>0) | not = @b\n<p>\${@c}</p>`,
    "an index": `<xs>: int[] = [1, 2]\n<p>\${@xs[@b]}</p>`,
    "a string position argument": `<s> = "abc"\n<p>\${@s.slice(0, @b)}</p>`,
    "an untyped local flowing into `int`": `function h() -> int { let y = @b; let z: int = y; return z; }\n<p>\${h()}</p>`,
    "an untyped function's return flowing into `int`": `function take() { return @b; }\n<i>: int = 0\nfunction g() { @i = take(); }\n<button onclick=g()>g</button>`,
    "an `int` field of a struct element written into a typed tape": `type O:struct = { id: int }\n<os>: O[] = []\nfunction add() { @os = [...@os, { id: @b }]; }\n<button onclick=add()>a</button>`,
  };
  const NUM_POS = {
    "an operand of `/`": `<p>\${@b / 2}</p>`,
    "a fractional write": `function g() { @b = 1.5; }\n<button onclick=g()>g</button>`,
    "`+= 0.5`": `function g() { @b += 0.5; }\n<button onclick=g()>g</button>`,
    "a write of `@b / 2`": `function g() { @b = @b / 2; }\n<button onclick=g()>g</button>`,
    "an untyped local divided": `function h() -> number { let y = @b; return y / 2; }\n<p>\${h()}</p>`,
  };
  for (const [init, decl] of [["literal", "<b> = 5"], ["O35(d)", "<b> = 5 + 3"]]) {
    for (const [label, use] of Object.entries(INT_POS)) {
      test(`${init}: ${label} → \`:int\` (idempotent)`, () => {
        const r = twice(wrapP(`${decl}\n${use}\n<p>\${@b}</p>`));
        expect(r.output).toMatch(/<b:int=/);
        expect(r.blockers.filter((b) => b.snippet.startsWith("<b>"))).toEqual([]);
      });
    }
    for (const [label, use] of Object.entries(NUM_POS)) {
      test(`${init}: ${label} → \`:number\` (idempotent)`, () => {
        const r = twice(wrapP(`${decl}\n${use}\n<p>\${@b}</p>`));
        expect(r.output).toMatch(/<b:number=/);
      });
    }
    test(`${init}: an \`int\` use AND a number-only use → refused, untouched, idempotent`, () => {
      const r = twice(wrapP(`${decl}\n${INT_POS["an `int` cell write"]}\n${NUM_POS["an operand of `/`"]}`));
      expect(r.output).toContain(decl);
      expect(r.blockers.map((b) => b.reason).join("\n")).toContain("has an `int` use");
    });
    test(`${init}: only neutral uses (display, comparison, a \`number\` position, a host call, concatenation) → \`:number\``, () => {
      const r = twice(wrapP(`${decl}\n<n>: number = @b\n<p if=(@b > 2)>\${@b} \${Math.max(@b, 1)} \${"n=" + @b} \${@n}</p>`));
      expect(r.output).toMatch(/<b:number=/);
    });
    for (const [label, use, why] of [
      ["an unresolved call", `<p>\${mystery(@b)}</p>`, "not one file-scope function"],
      ["a method argument of unknown type", `<xs>: int[] = [1]\n<p>\${@xs.includes(@b)}</p>`, "an argument of `.includes(…)`"],
      ["a `^{}` meta block", `^{ emit("x") }`, "`^{}` meta block"],
      ["an untyped local passed on", `function h() { let y = @b; mystery(y); }\n<button onclick=h()>h</button>`, "not one file-scope function"],
    ]) {
      test(`${init}: unclear — ${label} → refused, untouched`, () => {
        const r = twice(wrapP(`${decl}\n${use}\n<p>\${@b}</p>`));
        expect(r.output).toContain(decl);
        expect(r.blockers.map((b) => b.reason).join("\n")).toContain(why);
      });
    }
  }

  // S239 r5 MED-R5: a refused cell's readers were typed as if it were `:number`.
  test("MED-R5: the readers of a refused cell are refused with it — never typed on the assumption it refused", () => {
    const r = twice(wrapP(`<b> = 5 + 3\n<h> = @b / 2\n<c>: int = @b\n<p>\${@h}\${@c}</p>`));
    for (const t of ["<b> = 5 + 3", "<h> = @b / 2", "<c>: int = @b"]) expect(r.output).toContain(t);
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("whose `int` / `number` type was refused");
    // a reader whose type does not depend on it (`* 1.5` is `number`, a comparison `bool`) still rewrites
    const r2 = twice(wrapP(`<b> = 5 + 3\n<h> = @b / 2\n<c>: int = @b\n<m> = @b * 1.5\n<k> = @b > 2\n<p>\${@h}\${@c}\${@m}\${@k}</p>`));
    expect(r2.output).toContain("let <m:number=(@b * 1.5)/>");
    expect(r2.output).toContain("let <k:bool=(@b > 2)/>");
    // with no `int` use the `/` decides `:number` — the cell AND its reader are written
    const out = clean(wrapP(`<b> = 5 + 3\n<h> = @b / 2\n<p>\${@h}</p>`));
    expect(out).toContain("let <b:number=(5 + 3)/>");
    expect(out).toContain("let <h:number=(@b / 2)/>");
  });

  test("a group is decided together: a CHOSEN cell may widen to `:number`; an inferred local may not", () => {
    const out = clean(wrapP(`<a> = 5\n<b> = @a + 1\n<c>: int = @a\n<h> = @b / 2\n<p>\${@h}\${@c}</p>`));
    expect(out).toContain("<a:int=5/>");
    expect(out).toContain("let <b:number=(@a + 1)/>"); // an `int` value into a `:number` cell (S404: `int` refines `number`)
    // through an inferred local the `/` reaches back: `y` is `int` exactly when `@a` is — refused
    const r = twice(wrapP(`<a> = 5\n<c>: int = @a\nfunction h() -> number { let y = @a; return y / 2; }\n<p>\${@c}\${h()}</p>`));
    expect(r.output).toContain("<a> = 5");
  });

  test("coverage: a mention impl#1's tree does not hold (a dropped statement) refuses the cell; a `//` comment holds no use", () => {
    const r = fix("<program>\n<count> = 3\n@count;\n<p>${@count}</p>\n</program>\n");
    expect(r.output).toContain("<count> = 3");
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("does not account for");
    expect(clean(wrapP(`<b> = 5\nfunction g() {\n  // bump @b\n  @b = @b + 1\n}\n<button onclick=g()>g</button>\n<p>\${@b}</p>`))).toContain("let <b:number=5/>");
  });

  test("a half-migrated file (any §66 declaration that may read — INTERIM) still refuses every undecided cell — run 2 sees the same", () => {
    const r = twice(wrapP(`<b> = 5\n<c>: int = @b\nlet <s:string=pick()/>\n<p>\${@c}\${@s}</p>`));
    expect(r.output).toContain("<b> = 5");
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("may already hold a §66 declaration");
  });

  test("a front-end error in a file with no import text hides no file (uses known); a project file that cannot be resolved does", () => {
    // impl#1 reports E-PAGE-ROUTE-ATTR-FORBIDDEN here; the file can import nothing
    expect(fix(wrapP(`<page route="/">\n    <x> = 5\n<p>\${@x}</p>\n</page>`)).output).toContain("<x:number=5/>");
  });

  test("idempotence across the loop rules: a §49 `for (cond)` head (the loop rules' output) makes the uses unclear, so run 2 refuses what run 1 refused", () => {
    // run 1 refuses `n` (impl#1 keeps the `while` expression as raw text) and rewrites the loop;
    // run 2 reads `for (@n < 3)`, which impl#1 does not read as a loop — refused again, no edit
    twice("${\n    <n> = 0\n    let x = while (@n < 3) { @n = @n + 1 lift @n };\n}\n<p>x</>\n");
    refusedInt(wrapP(`<n> = 0\nfunction g() { for (@n < 3) { @n = @n + 1; } }\n<button onclick=g()>g</button>\n<p>\${@n}</p>`), "<n> = 0", "§49 loop head");
  });

  test("a `^{}` in an UNRELATED scanned file (no import of this one) does not make the uses unclear; one in the file does", () => {
    const src = wrapP(`<n> = 0\n<p>\${@n}</p>`);
    expect(fix(src, { scanSources: { "other.scrml": "<program>\n^{ emit(\"x\") }\n<p>x</p>\n</program>\n" } }).output).toContain("<n:number=0/>");
    refusedInt(wrapP(`<n> = 0\n^{ emit("x") }\n<p>\${@n}</p>`), "<n> = 0", "`^{}` meta block");
  });

  test("decideIntCells: groups, closure directions, inferred nodes", () => {
    const cells = (spec) => new Map(Object.entries(spec).map(([k, v]) => [k, Array.isArray(v) ? { uses: v } : v]));
    // a flows into b; b has an int use: both int
    let d = decideIntCells(cells({ a: [{ cls: "edge", to: "b" }], b: [{ cls: "int", why: "x" }] }));
    expect([d.get("a").type, d.get("b").type]).toEqual(["int", "int"]);
    // a has a `/`: a number, and b (which a flows into) number
    d = decideIntCells(cells({ a: [{ cls: "edge", to: "b" }, { cls: "number", why: "x" }], b: [] }));
    expect([d.get("a").type, d.get("b").type]).toEqual(["number", "number"]);
    // a CHOSEN b with a `/` does not force a: a keeps its own int use
    d = decideIntCells(cells({ a: [{ cls: "edge", to: "b" }, { cls: "int", why: "x" }], b: [{ cls: "number", why: "y" }] }));
    expect([d.get("a").type, d.get("b").type]).toEqual(["int", "number"]);
    // an INFERRED b with a `/` does: a must be number — a conflict with a's int use refuses the group
    d = decideIntCells(cells({ a: [{ cls: "edge", to: "b" }, { cls: "int", why: "x" }], b: { uses: [{ cls: "number", why: "y" }], inferred: true } }));
    expect(d.get("a").refused).toBeDefined();
    expect(d.get("b").refused).toBeDefined();
    // an unclear use refuses its whole group, not another group
    d = decideIntCells(cells({ a: [{ cls: "edge", to: "b" }], b: [{ cls: "unclear", why: "z" }], c: [] }));
    expect(d.get("a").refused).toContain("z");
    expect(d.get("c").type).toBe("number");
  });

  test("item 4: a `T?` annotation is written `T | not` (SPEC §7 `T?` sugar — the bootstrap's opener takes the union)", () => {
    expect(optionalAsUnion("string?")).toBe("string | not");
    expect(optionalAsUnion("int(>0)?")).toBe("int(>0) | not");
    expect(optionalAsUnion("int? | string")).toBe("int | string | not");
    expect(optionalAsUnion("string?[]")).toBe("string?[]");
    expect(optionalAsUnion("int")).toBe("int");
    expect(clean(wrapP(`<o>: string?\n<p>\${@o}</p>`))).toContain("<o:string | not=not/>");
    expect(clean(wrapP(`<o>: int? = 5\n<p>\${@o}</p>`))).toContain("<o:int | not=5/>");
  });

  test("structFieldTypes reads impl#1's `type-decl` raw text", () => {
    expect([...structFieldTypes("{ n : int, s : string }")]).toEqual([["n", "int"], ["s", "string"]]);
    expect(structFieldTypes("{ n }")).toBeNull();
  });
});

// S239 review of #2233 (r1). HIGH-1: a quoted attribute value holding `${…}` is a live template
// (§5.5.3) — its interpolations are code, the text around them is data (§5 quoted value). LOW-1:
// two surviving mutants (a lambda's result; a block's own `let`). LOW-3: MED-R5 stops at a reader
// whose own type is declared. Ruling (verbatim): number-only = "`/`, float write"; "unclear →
// refuse" — a write whose value the tree cannot judge is unclear, not number-only.
describe("§22 S486 r1 — quoted-attribute templates, unknown writes, scopes, MED-R5 through a declared cell", () => {
  const twice = (src) => {
    const r1 = fix(src);
    const r2 = fix(r1.output);
    expect(r2.output).toBe(r1.output);
    expect(r2.applied.filter((a) => a.rule !== "pre-migrate")).toEqual([]);
    return r1;
  };
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");

  test("HIGH-1 literal path: an `int` use inside a quoted `title=\"…${…}…\"` → `:int` (never `:number`), and no spurious `let`", () => {
    const out = clean(wrapP(`<b> = 1\n<s> = "hello"\n<p id="x" title="v \${@s.slice(0, @b)}">x</p>`));
    expect(out).toContain("<b:int=1/>");
    expect(out).not.toContain("let <b");
    expect(out).not.toContain("<b:number");
  });

  test("HIGH-1 O35(d) path: an `int` parameter inside a quoted `class=\"c-${…}\"` → `:int`", () => {
    const r = twice(wrapP(`<s> = "hello"\n<b> = @s.length + 1\nfunction pick(n: int) -> string { return "k"; }\n<p id="x" class="c-\${pick(@b)}">x</p>`));
    expect(r.output).toMatch(/<b:int=\(@s\.length \+ 1\)\/>/);
    expect(r.output).not.toContain("<b:number");
  });

  test("HIGH-1: a `/` inside a quoted `style=\"…${@b / 2}px\"` (parsed) is a number-only use → `:number`", () => {
    const out = clean(wrapP(`<b> = 1\n<p id="x" style="width: \${@b / 2}px">x</p>`));
    expect(out).toContain("<b:number=1/>");
    // with an `int` use elsewhere: both → refused
    refusedInt(wrapP(`<b> = 1\n<i>: int = 0\nfunction g() { @i = @b; }\n<button onclick=g()>g</button>\n<p id="x" title="\${@b / 2}">x</p>`), "<b> = 1", "and a number-only use");
  });

  test("HIGH-1: an interpolation impl#1's parser cannot read → unclear → refused, untouched", () => {
    refusedInt(wrapP(`<b> = 1\n<p id="x" title="v \${@b @@ 2}">x</p>`), "<b> = 1", "an interpolation of a template literal impl#1's parser does not read");
  });

  test("HIGH-1: a quoted value with no `${…}` is data — `me@b.com` reads nothing and writes nothing", () => {
    const out = clean(wrapP(`<b> = 5\n<p title="me@b.com">\${@b}</p>`));
    expect(out).toContain("<b:number=5/>");
    expect(out).not.toContain("let <b");
  });

  test("HIGH-1 (b): a write whose value the tree cannot judge is unclear → refused, never number-only", () => {
    refusedInt(wrapP(`<b> = 5\nfunction g() { [@b] = [2]; }\n<button onclick=g()>g</button>\n<p>\${@b}</p>`), "<b> = 5", "a write impl#1's tree cannot judge");
    // `persist`: the value comes from storage, outside the program's own writes — unclear
    refusedInt(wrapP(`<v persist> = 0\nfunction g() { @v = @v + 1; }\n<button onclick=g()>g</button>\n<p>\${@v}</p>`), "<v persist> = 0", "a `server` / `persist` cell");
    // `throttled=` only times the program's own writes: judged as usual (display only → `:number`)
    expect(clean(wrapP(`<y throttled=100ms> = 0\n<p>\${@y}</p>`))).toContain("let <y:number=0 throttled=100ms/>");
  });

  test("HIGH-1 (b): `bind:value` on a whole cell of a `type=\"number\"` input is a float write (impl#1 writes `Number(text)` there only — r2 §23) — number-only, not unclear", () => {
    const input = `<input id="s" type="number" bind:value=@step min="1">`;
    expect(clean(wrapP(`<step> = 1\n${input}\n<p>\${@step}</p>`))).toContain("let <step:number=1/>");
    // with an `int` use too: both → refused; any other `bind:` stays a write of unknown kind (unclear)
    refusedInt(wrapP(`<step> = 1\n<s> = "abc"\n${input}\n<p>\${@s.slice(0, @step)}</p>`), "<step> = 1", "and a number-only use");
    refusedInt(wrapP(`<b> = 5 + 3\n<swatch bind:int=@b/>\n<p>x</p>`), "<b> = 5 + 3", "a write impl#1's tree cannot judge");
  });

  test("HIGH-1 (b): a write-shaped `//` comment (`@count = 0`) is no write — the comment node covers its text; an uncovered write site still refuses", () => {
    const out = fix(`// the legacy form (\`@count = 0\` outside any host)\n${wrapP(`<count> = 0\n<p>\${@count}</p>`)}`).output;
    expect(out).toContain("<count:number=0/>");
    // the same text where impl#1's tree holds no node for it (inert text in markup): unclear → refused
    refusedInt(wrapP(`<count> = 0\n<p>the legacy form @count = 1.5 here \${@count}</p>`), "<count> = 0", "a write impl#1's tree cannot judge");
  });

  test("HIGH-1 (b): writes inside `!{}` arms of a handler are read (impl#1's arm reader / parsed handler), not unjudged; an `@x is …` test is no write", () => {
    const pre = "${\n    type LoadError:enum = { Empty }\n    function risky()! -> LoadError { fail LoadError.Empty; }\n}\n";
    const btn = (w) => `<button id="g" onclick={ risky() !{ .Empty :> @r = ${w} }; }>g</button>`;
    // int arm write + an `int` use → `:int`
    let r = twice(`${pre}<r> = 0\n<s> = "abc"\n${btn("7")}\n<p id="x">\${@s.slice(0, @r)}</p>\n`);
    expect(r.output).toContain("let <r:int=0/>");
    // a fractional arm write is read as one: number-only + the `int` use → refused for both (not "cannot judge")
    r = twice(`${pre}<r> = 0\n<s> = "abc"\n${btn("1.5")}\n<p id="x">\${@s.slice(0, @r)}</p>\n`);
    expect(r.output).toContain("<r> = 0");
    expect(reasons(r)).toContain("and a number-only use");
    // an EXPRESSION-position guard (`log(risky() !{ … })`): its arms are a string literal impl#1 reads
    // with its own arm reader (guard-arm-bodies.ts) — an int write decides, a fractional one is number-only
    const exprPre = "${\n    type LoadError:enum = { Empty }\n    function risky()! -> LoadError { fail LoadError.Empty; }\n    function log(v: int) { }\n}\n";
    const exprG = (w) => `${exprPre}<program>\n<r> = 0\n<s> = "abc"\nfunction g() { log(risky() !{ .Empty :> @r = ${w} }); }\n<button id="g" onclick=g()>g</button>\n<p id="x">\${@s.slice(0, @r)}</p>\n</program>\n`;
    expect(twice(exprG("2")).output).toContain("let <r:int=0/>");
    r = twice(exprG("1.5"));
    expect(r.output).toContain("<r> = 0");
    expect(reasons(r)).toContain("and a number-only use");
    // a parsed child accounts for raw text only where it holds EVERY occurrence: impl#1 reads
    // `@i = @b @f = @b / 2` as `@i = @b` alone — the dropped `@b / 2` keeps the cell unclear, never `:int`
    r = twice(wrapP(`<b> = 5\n<i>: int = 0\n<f>: number = 0\n<button id="g" onclick=\${@i = @b @f = @b / 2}>g</button>\n<p id="x">\${@f}</p>`));
    expect(r.output).toContain("<b> = 5");
    expect(r.output).not.toContain("<b:int");
    // a write-free `is` test held as raw text. (S487 item 1 (b): impl#1 does not compile this file
    // (E-EQ-005), so the CLI default refuses the wrap + split and — since a §66 opener may not stand
    // inside `${}` (S480) — the declaration with it; `allowNonCompiling` reaches the decision itself.)
    expect(fix(`\${\n    <n> = 5\n    if (@n is 0) {\n        log("zero");\n    }\n}\n<p id="p">x</p>\n`, { allowNonCompiling: true }).output).toContain("    <n:number=5/>\n${\n    if (@n is 0)");
  });

  test("a component call site (an uppercase tag — impl#1's pre-NR test) makes an attribute unclear; an HTML element's does not", () => {
    const src = "<program>\n${ import { Tag } from \"./tag.scrml\" }\n<b> = 5\n<Tag n=@b/>\n<p id=\"x\">${@b}</p>\n</program>\n";
    const r = fix(src, { auxSources: { "tag.scrml": "${ export const Tag = <span>x</span> }\n" } });
    expect(r.output).toContain("<b> = 5");
    expect(reasons(r)).toContain("a component attribute");
    expect(clean(wrapP(`<b> = 5\n<p id="x" data-n=@b>\${@b}</p>`))).toContain("<b:number=5/>");
  });

  test("LOW-2: a `${…}` bound parameter in a `?{}` query is read, not an unjudged write; its expression is code", () => {
    const sel = (e) => `server function s() { return ?{\`SELECT name FROM t WHERE id = \${${e}}\`}.all(); }`;
    // a plain `${@b}` is neutral — with an `int` use elsewhere the cell is `:int` (was refused: "a write impl#1's tree cannot judge")
    let r = twice(wrapP(`<b> = 1\n<i>: int = 0\n${sel("@b")}\nfunction g() { @i = @b; }\n<button id="g" onclick=g()>g</button>\n<p id="x">\${@b}</p>`));
    expect(r.output).toContain("<b:int=1/>");
    // an `int` parameter inside the bound expression is an `int` use; a `/` inside it is number-only
    r = twice(wrapP(`<b> = 1\nfunction pick(n: int) -> int { return n; }\n${sel("pick(@b)")}\n<p id="x">\${@b}</p>`));
    expect(r.output).toContain("<b:int=1/>");
    r = twice(wrapP(`<b> = 1\n${sel("@b / 2")}\n<p id="x">\${@b}</p>`));
    expect(r.output).toContain("<b:number=1/>");
  });

  test("LOW-1 (M4): a lambda's result flowing into an `int` cell is not neutral — never `:number`", () => {
    const r = twice(wrapP(`<b> = 5\n<i>: int = 0\nfunction g() { const k = () => @b; @i = k(); }\n<button id="g" onclick=g()>g</button>\n<p id="x">\${@b}</p>`));
    expect(r.output).not.toContain("<b:number");
    expect(r.output).toContain("<b> = 5");
    expect(reasons(r)).toContain("the result of a lambda");
  });

  test("LOW-1 (M5): a block's own `let` does not replace the outer local — never `:number`", () => {
    for (const blockText of ["if (@c) { let h = 2.5; @f = h; }", "{ let h = 2.5; @f = h; }"]) {
      const r = twice(wrapP(`<b> = 5\n<c> = true\n<i>: int = 0\n<f>: number = 0\nfunction g() { let h = @b; ${blockText} @i = h; }\n<button id="g" onclick=g()>g</button>\n<p id="x">\${@f}</p>`));
      expect(r.output).not.toContain("<b:number");
    }
  });

  test("LOW-1 (M5): useEvents — a block's `let` is its own local; after the block the name is the OUTER one (impl#1 branch, raw `{ … }` block)", () => {
    for (const blockText of ["if (@c) { let h = 2.5; @f = h; }", "{ let h = 2.5; @f = h; }"]) {
      const src = wrapP(`<b> = 5\n<c> = true\n<i>: int = 0\n<f>: number = 0\nfunction g() { let h = @b; ${blockText} @i = h; }\n<button id="g" onclick=g()>g</button>`);
      const ast = buildAST(splitBlocks("t.scrml", src)).ast;
      const { events, locals } = useEvents(ast, { sig: () => null, fields: () => null, nonIntCell: () => false, filePath: "t.scrml", source: src });
      const hs = locals.filter((l) => l.name === "h");
      expect(hs.length).toBe(2);
      const intoI = events.filter((e) => e.pseudo && e.sink.k === "cell" && e.sink.name === "i");
      expect(intoI.map((e) => e.name)).toEqual([hs[0].id]); // `@i = h` reads the outer `h` (← `@b`)
      const intoF = events.filter((e) => e.pseudo && e.sink.k === "cell" && e.sink.name === "f");
      expect(intoF.map((e) => e.name)).toEqual([hs[1].id]); // `@f = h` inside the block reads the inner one
    }
  });

  test("HIGH-1 write side: a write inside a quoted `${…}` is read with impl#1's parsers — a float write → `:number`, not refused", () => {
    const out = clean(wrapP(`<b> = 1\n<p id="x" title="\${@b = 2.5}">x</p>`));
    expect(out).toContain("let <b:number=1/>");
  });

  test("LOW-1 (M5): a local's mention the tree does not hold (a `for` head's initializer, a `when` body) refuses the cell — the coverage check, pinned", () => {
    for (const tail of ["for (let j = h / 2; j < 3; j++) { }", "when @i changes { @f = h / 2 }"]) {
      const r = twice(wrapP(`<b> = 5\n<i>: int = 0\n<f>: number = 0\nfunction g() { let h = @b; @i = @b; ${tail} }\n<button id="g" onclick=g()>g</button>\n<p id="x">\${@b}</p>`));
      expect(r.output).toContain("<b> = 5");
      expect(reasons(r)).toContain("the local `h` has a use whose type is not mechanical — a mention impl#1's tree does not account for");
    }
  });

  test("LOW-3: MED-R5 stops at a reader whose type is declared — `<d>: int = @c` does not depend on `@a`", () => {
    const r = twice(wrapP(`<a> = 5 + 3\n<h> = @a / 2\n<c>: int = @a\n<d>: int = @c\n<p>\${@h}\${@d}</p>`));
    for (const t of ["<a> = 5 + 3", "<c>: int = @a"]) expect(r.output).toContain(t);
    expect(r.output).toMatch(/<d:int=@c\/>/);
    expect(reasons(r)).not.toContain("reads `@c`");
  });
});

// S239 re-review of #2233 (r2). HIGH-1: impl#1 writes `Number(event.target.value)` for a whole-cell
// `bind:value` ONLY where the element's `type=` literal is `number` / `range` (emit-bindings.ts
// `isNumericInput` — tag-agnostic, case-sensitive, a literal value only) or for `bind:valueAsNumber`;
// every other `bind:value` on an untyped cell writes `event.target.value` — a STRING. Ruling
// (verbatim): number-only = "`/`, float write"; "unclear → refuse".
describe("§23 S486 r2 — `bind:value` is a float write only where impl#1 coerces; heldAsCode readings; comment spans", () => {
  const CANNOT_JUDGE = "a write impl#1's tree cannot judge";

  test("HIGH-1 (r2): `bind:value` on a text / untyped / textarea / select element is a string write → unclear → refused", () => {
    for (const el of [
      `<input id="in" type="text" bind:value=@b/>`,
      `<input id="in" bind:value=@b/>`,
      `<textarea id="in" bind:value=@b></textarea>`,
      `<select id="in" bind:value=@b><option value="1">1</option></select>`,
      `<input id="in" type="NUMBER" bind:value=@b/>`,
      `<input id="in" type=@t bind:value=@b/>`,
    ]) {
      const r = refusedInt(wrapP(`<t> = "number"\n<b> = 5\n${el}\n<p id="x">\${@b + 1}</p>`), "<b> = 5", CANNOT_JUDGE);
      expect(r.output).not.toContain("<b:number");
      expect(r.output).not.toContain("<b:int");
    }
  });

  test("HIGH-1 (r2): `bind:value` on `type=\"number\"` / `type=\"range\"` and `bind:valueAsNumber` are float writes → number-only", () => {
    for (const el of [
      `<input id="in" type="number" bind:value=@b/>`,
      `<input id="in" type="range" bind:value=@b/>`,
      `<input id="in" bind:valueAsNumber=@b/>`,
    ]) {
      const r = fix(wrapP(`<b> = 5\n${el}\n<p id="x">\${@b + 1}</p>`));
      expect(r.output).toContain("let <b:number=5/>");
    }
  });
});

// S239 #2233 r2 LOW-1 (mutant MA): raw text no impl#1 parser reads is excused only by ONE reading of
// THAT text (impl#1's raw-string → parsed-node pairs: `expr`→`exprNode`, `condition`→`condExpr`, an
// attribute value's `raw`→`exprNode` / `handlerBlock` …) holding every occurrence — never by a body
// child (an `if` consequent, an `<each>` body …), never by counts summed across children.
describe("§23c S486 r2 — heldAsCode: one reading of the same text, never a body child, never summed", () => {
  const bEvents = (node) => writeEvents({ nodes: [node] }, "t.scrml").filter((e) => e.name === "b").map((e) => e.w);
  test("a reading that holds every occurrence excuses the raw text (positive control)", () => {
    expect(bEvents({ kind: "attr-value", raw: "@b @@ 2", exprNode: { kind: "ident", name: "@b" } })).toEqual([]);
    expect(bEvents({ kind: "while-stmt", condition: "@b @@ 2", condExpr: { kind: "ident", name: "@b" }, body: [] })).toEqual([]);
  });
  test("MA: two readings holding one occurrence each do not add up to the two of the raw text", () => {
    const n = { kind: "attr-value", raw: "@b @@ @b", exprNode: { kind: "ident", name: "@b" }, handlerBlock: { stmts: [{ kind: "ident", name: "@b" }] } };
    expect(bEvents(n)).toContain("unknown");
  });
  test("a body child never excuses an unreadable sibling raw string", () => {
    const consequent = [{ kind: "state-decl", name: "x", init: "@b", initExpr: { kind: "ident", name: "@b" }, shape: "plain", structuralForm: false }];
    expect(bEvents({ kind: "if-stmt", condition: "@b @@ 2", condExpr: null, consequent, alternate: null })).toContain("unknown");
    // a raw key with no reading at all (an engine's `rulesRaw` beside its `bodyChildren`)
    expect(bEvents({ kind: "engine-decl", rulesRaw: "@b @@ 2", bodyChildren: consequent })).toContain("unknown");
    // `function-decl.raw` → `body` is a reading only for that kind: elsewhere a `body` is a body child
    expect(bEvents({ kind: "while-stmt", raw: "@b @@ 2", body: consequent })).toContain("unknown");
    expect(bEvents({ kind: "function-decl", name: "f", raw: "@b @@ 2", params: [], body: consequent })).toEqual([]);
    // a reading of a DIFFERENT raw key does not excuse it either
    expect(bEvents({ kind: "for-stmt", iterable: "@b @@ 2", iterExpr: null, init: "@b", initExpr: { kind: "ident", name: "@b" }, body: [] })).toContain("unknown");
  });
});

// S239 #2233 r2 LOW-2 (mutant MB): a `comment` node covers a lexical write site only where the
// file's text at its span IS the comment's text — a span that is not (relative to a re-parsed body,
// or stale) never excuses anything.
describe("§23b S486 r2 — commentSpans trusts a comment's span only over its own text", () => {
  test("a comment whose span holds its text is returned; one whose span holds other text is not", () => {
    const source = "// a note\n<x> = 1\nfunction g() { @b = 2.5; }\n";
    const good = { kind: "comment", value: "// a note", span: { start: 0, end: 9 } };
    const at = source.indexOf("@b = 2.5");
    const bad = { kind: "comment", value: "// a note", span: { start: at - 2, end: at + 10 } };
    expect(commentSpans({ nodes: [good] }, source)).toEqual([{ start: 0, end: 9 }]);
    expect(commentSpans({ nodes: [bad] }, source)).toEqual([]);
    expect(commentSpans({ nodes: [good, bad] }, source)).toEqual([{ start: 0, end: 9 }]);
  });
});

// S239 re-review of #2233 r2 — LOW-1 (mutant MR2), LOW-2 (mutant MR4), NIT-1. impl#1's `isNumericInput`
// (emit-bindings.ts) reads the FIRST `type` attribute with a literal value; an attribute value's `raw` has
// two readings (`exprNode`, `handlerBlock`); a component definition's root takes each call site's
// attributes (component-expander.ts: "all other caller attrs override def attrs").
describe("§24 S486 fix-engines — #2233 r2 LOWs pinned; a component root's `type` is the call site's", () => {
  const CANNOT_JUDGE = "a write impl#1's tree cannot judge";

  test("LOW-1 (MR2): the FIRST literal `type` wins — `type=\"text\" type=\"number\"` is a string write → refused", () => {
    const r = refusedInt(wrapP(`<b> = 5\n<input id="in" type="text" type="number" bind:value=@b/>\n<p id="x">\${@b + 1}</p>`), "<b> = 5", CANNOT_JUDGE);
    expect(r.output).not.toContain("<b:number");
    // and the reverse order is impl#1's float write (positive control)
    expect(fix(wrapP(`<b> = 5\n<input id="in" type="number" type="text" bind:value=@b/>\n<p id="x">\${@b + 1}</p>`)).output).toContain("<b:number=5/>");
  });

  test("LOW-2 (MR4): a multi-statement handler no other reader parses is read through its `handlerBlock` reading → decided", () => {
    // `if (@k is .A)` — impl#1's statement reader (acorn + the scrml plugin) and its one-expression
    // reader both refuse the text; impl#1's handler parser reads it as `handlerBlock`, which holds every
    // `@b` / `@i` of it. Without that reading the text is unread → every mention unknown → refused.
    // (`@i = @b; @i = @b` is readable by the statement reader, so it does not reach the reading.)
    const src = `type K:enum = { A, B }\n<program>\n<b> = 5\n<i> = 0\n<k>: K = .B\n<button id="x" onclick=\${@i = @b; if (@k is .A) { @i = 1 }}>go</button>\n<p id="y">\${@b + 1}\${@i}</p>\n</program>\n`;
    const r = fix(src);
    expect(r.blockers.map((b) => b.reason).join("\n")).not.toContain("`int` vs `number` is not mechanical");
    expect(r.output).toContain("<b:number=5/>");
    expect(r.output).toContain("let <i:number=0/>");
  });

  test("NIT-1: a component definition's root `bind:value` on `type=\"number\"` is not a float write (a call site's `type` overrides it)", () => {
    const ws = (src) => writeEvents(buildAST(splitBlocks("t.scrml", src)).ast, "t.scrml").filter((e) => e.name === "b").map((e) => e.w);
    const def = `const NumIn = <input type="number" bind:value=@b/>`;
    expect(ws(`<program>\n${def}\n<b> = 5\n<NumIn type="text"/>\n</program>\n`)).not.toContain("float");
    expect(ws(`<program>\n${def}\n<b> = 5\n<NumIn type="text"/>\n</program>\n`)).toContain("unknown");
    // the exported form is the same body
    expect(ws(`<program>\nexport const NumIn = <input type="number" bind:value=@b/>\n<b> = 5\n</program>\n`)).not.toContain("float");
    // a component call site is not judged by its own `type` either (the root's merges with it)
    expect(ws(`<program>\n<b> = 5\n<NumIn type="number" bind:value=@b/>\n</program>\n`)).not.toContain("float");
    // a plain element is still impl#1's float write (positive control)
    expect(ws(`<program>\n<b> = 5\n<input type="number" bind:value=@b/>\n</program>\n`)).toContain("float");
  });

  test("NIT-1 (S487 NIT-2, mutant M7): EVERY top-level element of a multi-root definition body is a merged root, not only the first", () => {
    // impl#1's TAB captures ONE markup expression per definition today (component-expander.test.js §Q:
    // "all TAB-produced component defs have exactly one root node") — `const X = <a/><b/>` leaves `<b/>`
    // a sibling — while the expander's registry and `parseComponentBody` take every root (`nodes[]`).
    // The over-approximation is pinned on a definition whose `raw` holds several roots, so a body with
    // more than one root (a TAB change, or a cross-file body) can never turn a root into a float write.
    const ws = (body) => {
      const ast = buildAST(splitBlocks("t.scrml", `<program>\nconst NumIn = <span>a</span>\n<b> = 5\n<NumIn type="text"/>\n</program>\n`)).ast;
      const seen = new Set();
      const defs = [];
      const walk = (x) => { if (!x || typeof x !== "object" || seen.has(x)) return; seen.add(x); if (x.kind === "component-def") defs.push(x); for (const v of Object.values(x)) walk(v); };
      walk(ast);
      expect(defs.length).toBe(1);
      defs[0].raw = body;
      return writeEvents(ast, "t.scrml").filter((e) => e.name === "b").map((e) => e.w);
    };
    const IN = `<input type="number" bind:value=@b/>`;
    // the `bind:value` element as the 2nd of three roots (neither the first nor the last), the last, the first
    for (const body of [`<span>a</span>${IN}<span>z</span>`, `<span>a</span>\n${IN}`, `${IN}\n<span>z</span>`, IN]) {
      expect(ws(body)).not.toContain("float");
      expect(ws(body)).toContain("unknown");
    }
    // a NESTED element is not a root: impl#1's float write stands there (positive control)
    expect(ws(`<span>a</span><div>${IN}</div>`)).toContain("float");
  });
});

// S486 fix-engines item 3 — the declaration locator. impl#1 builds a declaration's `initExpr` from its
// TOKENS re-joined with spaces, so the raw-text fields of that reading (a value `match`'s `rawArms`, an
// escape hatch's `raw`) differ from the source text in spacing only: the extent is verified with those
// two fields compared whitespace-free (every other field exactly). A `?{}` initializer and a `<Type> @x`
// state-type instance are not `<x> = v` initializers the locator can verify: each is reported for what it is.
describe("§25 S486 fix-engines — the declaration locator reads impl#1's token-joined raw fields", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const NOT_VERIFIED = "initializer extent could not be verified";
  const levelDecl = `type Level:enum = { Low, High }\n<program>\n<level>: Level = .Low\n`;

  test("an untyped multi-line value `match` is located; typed from its arms (S487 item 5) or reported for its real reason", () => {
    const r = fix(`${levelDecl}const <label> = match @level {\n    .Low :> "green",\n    .High :> "red"\n}\n<p>\${@label}</p>\n</program>\n`);
    expect(reasons(r)).not.toContain(NOT_VERIFIED);
    expect(r.output).toContain(`<label:string=(match @level {\n    .Low :> "green",\n    .High :> "red"\n})/>`);
    const r2 = fix(`${levelDecl}const <label> = match @level {\n    .Low :> "green",\n    .High :> 1\n}\n<p>\${@label}</p>\n</program>\n`);
    expect(reasons(r2)).not.toContain(NOT_VERIFIED);
    expect(reasons(r2)).toContain("outside §66.3 rule 5's inferable set: value `match` arms of types `string` and `int`");
    expect(r2.output).toContain("const <label> = match @level {");
  });

  test("an annotated value `match` is rewritten to the parenthesized opener expression (§66.2), idempotently", () => {
    const src = `${levelDecl}const <label>: string = match @level {\n    .Low :> "green",\n    .High :> "red"\n}\n<p>\${@label}</p>\n</program>\n`;
    const r = fix(src);
    expect(reasons(r)).not.toContain(NOT_VERIFIED);
    expect(r.output).toContain(`<label:string=(match @level {\n    .Low :> "green",\n    .High :> "red"\n})/>`);
    const r2 = fix(r.output);
    expect(r2.output).toBe(r.output);
  });

  test("a one-line value `match` with irregular spacing is located too", () => {
    const r = fix(`${levelDecl}const <label>: string = match @level { .Low :> "g",  .High :> "r" }\n<p>\${@label}</p>\n</program>\n`);
    expect(r.output).toContain(`<label:string=(match @level { .Low :> "g",  .High :> "r" })/>`);
  });

  test("a value `match` whose arm strings hold runs of whitespace is located, the strings byte-preserved (S487 LOW-1, LOW-2)", () => {
    const r = fix(`${levelDecl}const <label>: string = match @level { .Low :> "g  h",  .High :> "r   t" }\n<p>\${@label}</p>\n</program>\n`);
    expect(reasons(r)).not.toContain(NOT_VERIFIED);
    expect(r.output).toContain(`<label:string=(match @level { .Low :> "g  h",  .High :> "r   t" })/>`);
    expect(fix(r.output).output).toBe(r.output);
    // a template literal arm: its spacing, interpolation included, is written as is (S487 LOW-2)
    const tl = fix(`${levelDecl}<n>: number = 1\nconst <label>: string = match @level { .Low :> \`g  \${ @n +1 }  h\`, .High :> "r" }\n<p>\${@label}</p>\n</program>\n`);
    expect(reasons(tl)).not.toContain(NOT_VERIFIED);
    expect(tl.output).toContain("<label:string=(match @level { .Low :> `g  ${ @n +1 }  h`, .High :> \"r\" })/>");
    expect(fix(tl.output).output).toBe(tl.output);
    // a raw TAB in an arm string: impl#1's token join re-spells it as the escape `\t` — a different text,
    // so the extent is not verified and the site is left untouched (fails closed, as a re-quoted string does)
    const t = fix(`${levelDecl}const <label>: string = match @level { .Low :> "g\th", .High :> "r" }\n<p>\${@label}</p>\n</program>\n`);
    expect(reasons(t)).toContain(NOT_VERIFIED);
    expect(t.output).toContain(`match @level { .Low :> "g\th", .High :> "r" }`);
  });

  test("an escape-hatch initializer (`User{ … }` constructors) is located and reported as an escape hatch, not as an unverified extent", () => {
    const r = fix(`type User:struct = { id: int }\n<program>\n<users>: User[] = [ User{ id: 1 }, User{ id: 2 } ]\n<p>\${@users.length}</p>\n</program>\n`);
    expect(reasons(r)).not.toContain(NOT_VERIFIED);
    expect(reasons(r)).toContain("initializer kind 'escape-hatch'");
    expect(r.output).toContain("<users>: User[] = [ User{ id: 1 }, User{ id: 2 } ]");
  });

  test("sameInitReading: spacing in `rawArms` / an escape hatch's `raw` is ignored; any other difference is not", () => {
    const p = (t) => parseExprToNode(t, "t.scrml", 0);
    const { sameInitReading } = FIX_S66;
    expect(sameInitReading(p(`match @l { .A :> "x", .B :> "y" }`), p(`match @l {\n. A :> "x" ,\n. B :> "y"\n}`))).toBe(true);
    // a dropped or an added arm, a changed arm, a changed subject — never the same reading
    expect(sameInitReading(p(`match @l { .A :> "x" }`), p(`match @l { . A :> "x" , . B :> "y" }`))).toBe(false);
    expect(sameInitReading(p(`match @l { .A :> "x", .B :> "y", .C :> "z" }`), p(`match @l { . A :> "x" , . B :> "y" }`))).toBe(false);
    expect(sameInitReading(p(`match @l { .A :> "x", .B :> "z" }`), p(`match @l { . A :> "x" , . B :> "y" }`))).toBe(false);
    expect(sameInitReading(p(`match @m { .A :> "x" }`), p(`match @l { . A :> "x" }`))).toBe(false);
    // whitespace INSIDE a string literal of an arm is the literal's value: it is kept, not squashed
    expect(sameInitReading(p(`match @l { .A :> "x y" }`), p(`match @l { . A :> "xy" }`))).toBe(false);
    expect(sameInitReading(p(`match @l { .A :> "x y" }`), p(`match @l { . A :> "x y" }`))).toBe(true);
    // ... byte for byte: a RUN of whitespace is not one space, a tab is not a space (S487 LOW-1)
    expect(sameInitReading(p(`match @l { .A :> "x  y" }`), p(`match @l { . A :> "x y" }`))).toBe(false);
    expect(sameInitReading(p(`match @l { .A :> "x\ty" }`), p(`match @l { . A :> "x y" }`))).toBe(false);
    expect(sameInitReading(p(`match @l { .A :> " x" }`), p(`match @l { . A :> "x" }`))).toBe(false);
    expect(sameInitReading(p(`match @l { .A :> "x  y" }`), p(`match @l { . A :> "x  y" }`))).toBe(true);
    // ... also when the text OUTSIDE the literals is spaced identically (no comparison path is looser)
    expect(sameInitReading(p(`match @l { .A :> "x  y" }`), p(`match @l { .A :> "x y" }`))).toBe(false);
    expect(sameInitReading(p(`[ User{ name: "a  b" } ]`), p(`[ User{ name: "a b" } ]`))).toBe(false);
    // a template literal and a single-quoted string are literals too: their spacing is kept (S487 LOW-2)
    expect(sameInitReading(p("match @l { .A :> `x  y` }"), p("match @l { .A :> `x y` }"))).toBe(false);
    expect(sameInitReading(p("match @l { .A :> `x y` }"), p("match @l { .A :> `xy` }"))).toBe(false);
    expect(sameInitReading(p("match @l { .A :> `x  ${@n} y` }"), p("match @l { . A :> `x  ${@n} y` }"))).toBe(true);
    expect(sameInitReading(p("match @l { .A :> `it's  x` }"), p("match @l { .A :> `it's x` }"))).toBe(false);
    expect(sameInitReading(p("[ User{ name: `a  b` } ]"), p("[ User{ name: `a b` } ]"))).toBe(false);
    expect(sameInitReading(p(`match @l { .A :> 'x  y' }`), p(`match @l { .A :> 'x y' }`))).toBe(false);
    expect(sameInitReading(p(`[ User{ name: "a  b" } ]`), p(`[ User { name : "a b" } ]`))).toBe(false);
    expect(sameInitReading(p(`[ User{ name: "a  b" } ]`), p(`[ User { name : "a  b" } ]`))).toBe(true);
    // an escape hatch: the same text spaced differently, and a different text
    expect(sameInitReading(p(`[ User{ id: 1 } ]`), p(`[ User { id : 1 } ]`))).toBe(true);
    expect(sameInitReading(p(`[ User{ id: 1 } ]`), p(`[ User { id : 1 } , User { id : 2 } ]`))).toBe(false);
    // outside those two fields the comparison is exact: a string literal's spacing is its value
    expect(sameInitReading(p(`"a b"`), p(`"ab"`))).toBe(false);
  });

  // S487 item 4 — the #2248 review NITs.
  test("sameInitReading: the `%` escape is load-bearing — a literal `%20;` is never a space (#2248 review M1)", () => {
    const p = (t) => parseExprToNode(t, "t.scrml", 0);
    const { sameInitReading } = FIX_S66;
    expect(sameInitReading(p('match @l { .A :> "a%20;b" }'), p('match @l { .A :> "a b" }'))).toBe(false);
    expect(sameInitReading(p('match @l { .A :> "a%9;b" }'), p('match @l { .A :> "a\tb" }'))).toBe(false);
    expect(sameInitReading(p('match @l { .A :> "a%20;b" }'), p('match @l { . A :> "a%20;b" }'))).toBe(true);
  });

  test("sameInitReading: a newline run inside an arm literal is already collapsed in impl#1's AST (#2248 review NIT-3) — the written twin keeps the source text", () => {
    const p = (t) => parseExprToNode(t, "t.scrml", 0);
    const { sameInitReading } = FIX_S66;
    // the documented limit of "byte for byte": impl#1's rawArms hold `x y` for both
    expect(sameInitReading(p("match @l { .A :> `x\n  y` }"), p("match @l { .A :> `x y` }"))).toBe(true);
    // ... and it cannot reach the output: the locator writes the source slice
    const r = fix(`${levelDecl}const <label>: string = match @level { .Low :> \`a\n  b\`, .High :> "r" }\n<p>\${@label}</p>\n</program>\n`);
    expect(r.output).toContain("<label:string=(match @level { .Low :> `a\n  b`, .High :> \"r\" })/>");
  });

  test("an annotated `?{}` initializer's reason names the SOURCE text's `:T` — impl#1 has no annotation the text lacks (#2248 review M3)", () => {
    const db = (decl) => `<program db="sqlite:./app.db">\n<db src="app.db" tables="posts"></db>\n${decl}\n<p>\${@posts.length}</p>\n</program>\n`;
    for (const decl of ["<posts server>: any[] = ?{`SELECT * FROM posts`}.all()", "<posts server> : any[] = ?{`SELECT * FROM posts`}.all()", "<posts server>\t:any[]=?{`SELECT * FROM posts`}.all()"]) {
      expect(reasons(fix(db(decl)))).toContain("its `:any[]` is written");
    }
    // the shapes where the text and impl#1 could disagree: impl#1 surfaces NO declaration there
    for (const decl of ["<posts server>\n: any[] = ?{`SELECT * FROM posts`}.all()", "<posts server>/* c */: any[] = ?{`SELECT * FROM posts`}.all()"]) {
      const ast = buildAST(splitBlocks("t.scrml", db(decl))).ast;
      const found = [];
      const seen = new WeakSet();
      const walk = (n) => { if (!n || typeof n !== "object" || seen.has(n)) return; seen.add(n); if (n.kind === "state-decl" && n.name === "posts") found.push(n); for (const v of Object.values(n)) walk(v); };
      walk(ast);
      expect(found).toEqual([]);
    }
  });

  test("a `?{}` initializer is reported as such (not 'not parsed')", () => {
    const r = fix(`<program db="sqlite:./app.db">\n<db src="app.db" tables="posts"></db>\n<posts server> = ?{\`SELECT * FROM posts\`}.all()\n<p>\${@posts.length}</p>\n</program>\n`);
    expect(reasons(r)).toContain("`?{…}` SQL initializer");
    expect(reasons(r)).not.toContain("initializer not parsed by impl#1");
  });

  test("an ANNOTATED `?{}` initializer is refused for its unverifiable extent, not for a missing `:T` (S487 NIT-1)", () => {
    const src = `<program db="sqlite:./app.db">\n<db src="app.db" tables="posts"></db>\n<posts server>: any[] = ?{\`SELECT * FROM posts\`}.all()\n<p>\${@posts.length}</p>\n</program>\n`;
    const r = fix(src);
    expect(reasons(r)).toContain("`?{…}` SQL initializer");
    expect(reasons(r)).toContain("its `:any[]` is written");
    expect(reasons(r)).toContain("not an ExprNode");
    expect(reasons(r)).not.toContain("inferable set");
    expect(reasons(r)).not.toContain("needs a written `:T`");
    expect(r.output).toContain("<posts server>: any[] = ?{`SELECT * FROM posts`}.all()");
    // the unannotated site keeps the inferable-set reason
    const u = fix(src.replace("<posts server>: any[] =", "<posts server> ="));
    expect(reasons(u)).toContain("outside §66.3 rule 5's inferable set");
    expect(reasons(u)).not.toContain("is written");
  });

  test("a `<Type> @name` state-type instance is reported as such (not 'declaration text not found')", () => {
    const src = `<program db="sqlite:./app.db">\n\${\n  <Account authority="server" table="users">\n    id: number\n    name: string\n  </>;\n  <Account> @accounts\n}\n<p>\${@accounts.length}</p>\n</program>\n`;
    const r = fix(src);
    expect(reasons(r)).toContain("`<Account> @accounts` — an instance of the state type `Account`");
    expect(reasons(r)).not.toContain("declaration text not found");
  });
});

// S487 lane s487-fix-translator2 item 1 — run 2 changed what run 1 wrote on 6 conformance case sources
// (#2248 review, "Out of scope"). Three causes, each pinned here on the case's own shape:
//   (a) the S480 split left an ITEM-only run (`type`, `function`) inside its own `${}`, which run 2 then
//       unwrapped as a plain item-only block;
//   (b) a rewritten §66 declaration stayed inside a top-level `${}` whose unwrap was refused or withdrawn
//       — S480: "a §66 cell declaration may not stand inside a `${}` logic block" — and run 2, which
//       cannot read the §66 opener as a declaration, unwrapped the block;
//   (c) with `verify: false` the structural check missed an unwrap that changes how impl#1 READS a
//       legacy declaration (`<total> = ${ @names.length }` in `${}` has an initializer, at a program
//       body top it has none).
describe("§26 S487 — idempotence on the conformance case sources", () => {
  const NOVERIFY = { verify: false };
  const TWIN_RULES = S66_RULES.filter((r) => !["arm-pipe", "is-some", "given-presence", "variant-colons", "client-server-call", "sql-failable", "stmt-semi", "arm-comma", "loop-while", "loop-do-while"].includes(r));
  const TWIN = { filePath: "case.scrml", entry: true, rules: TWIN_RULES, allowNonCompiling: true, wrapPageRoot: true };
  const runs = (src, opts) => {
    const r1 = fixS66(src, { filePath: "t.scrml", rules: NO_TERMINATORS, ...opts });
    const r2 = fixS66(r1.output, { filePath: "t.scrml", rules: NO_TERMINATORS, ...opts });
    return { r1, r2 };
  };
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");

  test("(a) a split leaves no item-only run inside `${}` — the `type` before the declarations goes out with them", () => {
    const src = "${\n    type K:enum = { A, B }\n    <k> : K = .A\n    <out> : string = \"init\"\n    match @k {\n        .A :> return,\n        .B :> @out = \"b\"\n    }\n}\n<button id=\"go\" onclick=${@out = \"clicked\"}>go</>\n<p id=\"out\">${@out}</>\n";
    for (const opts of [NOVERIFY, TWIN]) {
      const { r1, r2 } = runs(src, opts);
      expect(r1.output).toContain("<program reset=\"none\">\n    type K:enum = { A, B }\n    <k:K=.A/>\n    let <out:string=\"init\"/>\n${\n    match @k {");
      expect(r2.output).toBe(r1.output);
    }
  });

  test("(a) ... and so does a `function` after them; a binding statement keeps its `${}`", () => {
    const src = "${\n    const cfg = \"1\";\n    <msg> = \"\"\n    function go() {\n        @msg = \"\" + cfg;\n    }\n}\n<button id=\"go\" onclick=go()>go</>\n<p id=\"out\">${@msg}</p>\n";
    const { r1, r2 } = runs(src, NOVERIFY);
    expect(r1.output).toBe("<program reset=\"none\">\n${\n    const cfg = \"1\";\n}\n    let <msg=\"\"/>\n    function go() {\n        @msg = \"\" + cfg;\n    }\n<button id=\"go\" onclick=go()>go</>\n<p id=\"out\">${@msg}</p>\n</program>\n");
    expect(r2.output).toBe(r1.output);
  });

  test("(b) a declaration in a `${}` the program-move cannot restructure is not rewritten inside it", () => {
    const src = "${\n    <level>: number(0 < value < 10) = 5\n}\n<program><p>${@level}</p></program>\n";
    for (const opts of [NOVERIFY, TWIN]) {
      const { r1, r2 } = runs(src, opts);
      expect(r1.output).toBe(src);
      expect(reasons(r1)).toContain("may not stand inside a `${}` logic block");
      expect(r2.output).toBe(r1.output);
    }
  });

  test("(b) a declaration in a `${}` whose unwrap the seed-order guard refuses is not rewritten inside it", () => {
    // type-state-codes/e-state-undeclared-nested-each-in-match-arm-pos: `@items` is a sequence `<each>`
    // iterates (a written sequence, refused), so the seed-order guard refuses to move `<phase>` past it
    const src = "${\n  type Phase:enum = { A, B }\n  <items> = [1, 2]\n  <phase>: Phase = Phase.A\n}\n<program>\n  <match for=Phase on=@phase>\n    <A>\n      <each in=@items>\n        <p>${@items.length}</p>\n      </each>\n    </>\n    <B> <div>b</div> </>\n  </match>\n</program>\n";
    const { r1, r2 } = runs(src, NOVERIFY);
    expect(r1.output).not.toContain("<phase:Phase");
    expect(reasons(r1)).toContain("may not stand inside a `${}` logic block");
    expect(r2.output).toBe(r1.output);
  });

  test("(b) a no-`<program>` file the wrap leaves alone (no top-level markup but a `<match>`) keeps its legacy declaration in `${}`", () => {
    const src = "${\n  type Phase:enum = { Idle, Ready }\n  <phase>: Phase = .Idle\n}\n<match for=Phase on=@phase>\n  <Idle>\n    <p>Idle</p>\n  </>\n  <Ready>\n    <p>Ready</p>\n  </>\n</match>\n";
    for (const opts of [NOVERIFY, TWIN]) {
      const { r1, r2 } = runs(src, opts);
      expect(r1.output).toBe(src);
      expect(reasons(r1)).toContain("may not stand inside a `${}` logic block");
      expect(r2.output).toBe(r1.output);
    }
  });

  test("(c) verify:false — an unwrap that drops a legacy declaration's initializer in impl#1's reading is refused", () => {
    const src = "${\n    <count> = 2\n    <names> = [\"a\", \"b\"]\n    <total> = ${ @names.length }\n    const <doubled> = ${ @count * 2 }\n}\n<p id=\"t\">Total: ${@total}</>\n";
    const { r1, r2 } = runs(src, NOVERIFY);
    expect(r1.output).toBe(src);
    expect(reasons(r1)).toContain("impl#1 reads a legacy declaration differently");
    expect(r2.output).toBe(r1.output);
  });
});

// The standing idempotence check over every conformance case source (S487 item 1): run 2 == run 1 on
// each `.scrml` under conformance/cases — the review rounds' settings (§66 rules, no terminators,
// `verify: false`, so no impl#1 compile per run). One test per case category.
describe("§26b S487 — every conformance case source: run 2 == run 1", () => {
  const CASES = join(import.meta.dir, "../../../conformance/cases");
  const walk = (d, out = []) => {
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (p.endsWith(".scrml")) out.push(p);
    }
    return out;
  };
  for (const cat of readdirSync(CASES).sort().filter((c) => statSync(join(CASES, c)).isDirectory())) {
    test(`conformance/cases/${cat}`, () => {
      const bad = [];
      for (const p of walk(join(CASES, cat))) {
        const o = { filePath: p, rules: NO_TERMINATORS, verify: false };
        const r1 = fixS66(readFileSync(p, "utf8"), o);
        if (!r1.changed) continue;
        if (fixS66(r1.output, o).output !== r1.output) bad.push(p.slice(CASES.length + 1));
      }
      expect(bad).toEqual([]);
    }, 120000);
  }
});

// S487 lane s487-fix-translator2 item 2 — `reset-on=[…]` (SPEC §6.8.4). §6.8.4 Syntax:
// "`<pageNo reset-on=[@query, @category]> = 1;  // legacy cell form (§6.2)`" /
// "`let <pageNo:int=1 reset-on=[@query, @category]/>  // §66 form`";
// "reset-on-attr ::= 'reset-on=' '[' '@' identifier (',' '@' identifier)* ']'".
// impl#1 does not recognise the modifier (§6.8.4: "not implemented by impl#1"), so the declaration was
// display text to it and every such case was NOT-TWINNED. The rule reads the declaration with the
// attribute blanked and carries the attribute verbatim; it refuses every value outside the grammar.
describe("§27 S487 — `reset-on=[…]` (§6.8.4)", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const GRAMMAR = "outside §6.8.4's grammar";

  test("rule 5 \"a writable (`let`) scalar\": the reset cell is `let`, the list is carried verbatim, its entries are `let` (rule 2: \"mutable\")", () => {
    const out = clean(wrapP(`<query> = ""\n<category> = "all"\n<pageNo reset-on=[@query, @category]> = 1\n<p>\${@pageNo}</p>`));
    expect(out).toBe(wrapP(`let <query=""/>\nlet <category="all"/>\nlet <pageNo:number=1 reset-on=[@query, @category]/>\n<p>\${@pageNo}</p>`));
  });

  test("rule 5 \"On a … derived cell … E-RESET-ON-NOT-WRITABLE\": a `const` reset cell stays derived (the error is kept, not erased)", () => {
    const out = clean(wrapP(`<query> = ""\n<n> = 1\nconst <twice reset-on=[@query]> = @n * 2\n<p>\${@twice}</p>`));
    expect(out).toBe(wrapP(`let <query=""/>\n<n:number=1/>\n<twice:number=(@n * 2) reset-on=[@query]/>\n<p>\${@twice}</p>`));
  });

  test("rule 2 \"an empty list (`reset-on=[]`) is the same error\": `[]` is carried as written; rule 3 a self-listing cell too", () => {
    expect(clean(wrapP(`<pageNo reset-on=[]> = 1\n<p>\${@pageNo}</p>`))).toContain("let <pageNo:number=1 reset-on=[]/>");
    expect(clean(wrapP(`<pageNo reset-on=[@pageNo]> = 1\n<p>\${@pageNo}</p>`))).toContain("let <pageNo:number=1 reset-on=[@pageNo]/>");
    // rule 3 "Chains … are legal": each entry is `let`, each reset cell is `let`
    const chain = clean(wrapP(`<c> = 0\n<b reset-on=[@c]> = 0\n<a reset-on=[@b]> = 0\n<p>\${@a} \${@b} \${@c}</p>`));
    expect(chain).toContain("let <c:number=0/>\nlet <b:number=0 reset-on=[@c]/>\nlet <a:number=0 reset-on=[@b]/>");
  });

  test("a value outside the grammar is refused — the declaration untouched, the reason named", () => {
    for (const v of ["@query", "[@query.len]", "[query]", "[@query,]", "[@query @category]", "{@query}", "[@query, \"x\"]"]) {
      const src = wrapP(`<query> = ""\n<category> = "all"\n<pageNo reset-on=${v}> = 1\n<p>\${@pageNo}</p>`);
      const r = fix(src);
      expect(reasons(r)).toContain(GRAMMAR);
      expect(r.output).toContain(`<pageNo reset-on=${v}> = 1`);
      expect(fix(r.output).output).toBe(r.output);
    }
  });

  test("resetOnAttrs: declaration openers only, comments skipped, the §66 form read too", () => {
    const { resetOnAttrs } = FIX_S66;
    const one = (s) => resetOnAttrs(s).attrs.map((a) => s.slice(a.start, a.end));
    expect(one(`<a reset-on=[@b]> = 1\n`)).toEqual([" reset-on=[@b]"]);
    expect(one(`const <a reset-on=[@b]>: number = @c\n`)).toEqual([" reset-on=[@b]"]);
    expect(one(`let <a:int=1 reset-on=[@b,@c]/>\n`)).toEqual([" reset-on=[@b,@c]"]);
    // an element that declares nothing, a comment, a markup attribute — not a declaration's modifier
    expect(one(`<div reset-on=[@b]>x</div>\n`)).toEqual([]);
    expect(one(`// <a reset-on=[@b]> = 1\n`)).toEqual([]);
    expect(one(`/* <a reset-on=[@b]> = 1 */\n`)).toEqual([]);
    expect(one(`/*\n<a reset-on=[@b]> = 1\n*/\n<!--\n<a reset-on=[@b]> = 1\n-->\n`)).toEqual([]);
    // a value outside the grammar on a LEGACY opener is `bad` (reported); on a §66 opener it is §66 already
    expect(resetOnAttrs(`<a reset-on=[b]> = 1\n`).bad.length).toBe(1);
    expect(resetOnAttrs(`let <a:int=1 reset-on=[b]/>\n`).bad.length).toBe(0);
  });

  // rule 6 (engine cells): the reset cell is already a §66 engine opener. Its `reset-on=` entry is a
  // typeless read, so the legacy entry cell is decided from its own uses — unless the cell is
  // mentioned anywhere else in §66 text impl#1 cannot read (then HALF_MIGRATED still refuses it).
  const engine = (extra = "", attrs = "") => wrapP(`type Order:enum = { Draft, Placed }\n<customer> = 0\n<order:Order=.Draft single reset-on=[@customer]${attrs}>\n  <Draft rule=.Placed/>\n  <Placed rule=.Draft/>\n</>\n${extra}<p>\${@customer}</p>`);
  test("rule 6: the entry of a §66 engine's `reset-on=` list is a typeless read — the legacy entry is decided (`let`, `:number`)", () => {
    const out = clean(engine());
    expect(out).toContain("let <customer:number=0/>\n<order:Order=.Draft single reset-on=[@customer]>");
  });

  test("rule 6: the entry mentioned elsewhere in §66 text (a §66 value, the engine's own opener) is still refused", () => {
    const HALF = "may already hold a §66 declaration";
    let r = fix(engine(`<half:number=(@customer / 2)/>\n`));
    expect(reasons(r)).toContain(HALF);
    expect(r.output).toContain("<customer> = 0");
    r = fix(engine("", ` label=@customer`));
    expect(reasons(r)).toContain(HALF);
    // a typed attribute on an element that is not a §66 opener — never cleared
    r = fix(engine(`<input value:number=@customer/>\n`));
    expect(reasons(r)).toContain(HALF);
    expect(r.output).toContain("<customer> = 0");
    // a read in the engine's body, a call in its opener
    r = fix(wrapP(`type Order:enum = { Draft, Placed }\n<customer> = 0\n<order:Order=.Draft single reset-on=[@customer]>\n  <Draft rule=.Placed>\${@customer}</Draft>\n  <Placed rule=.Draft/>\n</>\n<p>\${@customer}</p>`));
    expect(reasons(r)).toContain(HALF);
    r = fix(engine("", ` label=(pick())`));
    expect(reasons(r)).toContain(HALF);
  });

  test("INTERIM: a §66 declaration WITHOUT a `reset-on=` list that may read keeps S486's over-refusal; one that reads nothing does not (S487 fix-translator3 item 1)", () => {
    const r = fix(engine(`let <s:string=pick()/>\n`));
    expect(reasons(r)).toContain("may already hold a §66 declaration");
    expect(r.output).toContain("<customer> = 0");
    expect(clean(engine(`let <s:string="x"/>\n`))).toContain("let <customer:number=0/>");
  });
});

// S239 review of #2254 (r1). MED-1: the rewritten declarations were indexed by cell NAME, so of two
// declarations of one name (a program cell and a `<page>` / `<channel>` body cell — legal scoping — or
// two in one block, or in two blocks) the second overwrote the first, and the first escaped item 1 (b):
// it stayed a §66 opener inside a `${}` with no blocker naming it (S480: "a §66 cell declaration may
// not stand inside a `${}` logic block"; the bootstrap refuses it, E-BOOTSTRAP-UNSUPPORTED). The same
// name index let MED-R5 miss the first of two same-named readers of a refused cell.
describe("§28 S487 r1 — every rewritten declaration is checked, by node, not by name", () => {
  const TWIN_RULES = S66_RULES.filter((r) => !["arm-pipe", "is-some", "given-presence", "variant-colons", "client-server-call", "sql-failable", "stmt-semi", "arm-comma", "loop-while", "loop-do-while"].includes(r));
  const MODES = [
    ["review", { filePath: "t.scrml", rules: NO_TERMINATORS, verify: false }],
    ["twin", { filePath: "case.scrml", entry: true, rules: TWIN_RULES, allowNonCompiling: true, wrapPageRoot: true }],
  ];
  const IN_LOGIC = "may not stand inside a `${}` logic block";
  const inLogicLines = (r) => r.blockers.filter((b) => b.reason.includes(IN_LOGIC)).map((b) => b.line).sort((a, b) => a - b);
  /** The §66 openers (`<x=…/>`, `<x:T…/>`, `let <x…/>`) standing between a `${` line and its `}` line. */
  const s66InLogic = (out) => {
    let depth = 0;
    const hits = [];
    for (const l of out.split("\n")) {
      if (/^\s*\$\{\s*$/.test(l)) { depth++; continue; }
      if (depth && /^\s*\}\s*$/.test(l)) { depth--; continue; }
      if (depth && /^\s*(?:let\s+)?<[A-Za-z_$][\w$]*(?::[^=\/>]+)?(?:=[^>]*)?\/>\s*$/.test(l)) hits.push(l.trim());
    }
    return hits;
  };
  // the seed-order guard refuses this `${}`'s unwrap (`@items` is a written sequence `<each>` iterates)
  const scoped = (item) => `<program>\n\${\n  type Phase:enum = { A, B }\n  <title> = "t"\n  <items> = [1, 2]\n  <phase>: Phase = Phase.A\n}\n  <match for=Phase on=@phase>\n    <A>\n      <each in=@items>\n        <p>\${@items.length}\${@title}</p>\n      </each>\n    </>\n    <B> <div>b</div> </>\n  </match>\n${item}</program>\n`;
  const phaseMatch = "<match for=Phase on=@phase>\n  <Idle>\n    <p>Idle ${@label}</p>\n  </>\n  <Ready>\n    <p>Ready</p>\n  </>\n</match>\n";
  // S487 fix-translator3 item 2: each shape declares one name twice at file scope (§7.6, E-SCOPE-010):
  // that name is reported once (dupLine) and BOTH declarations stay legacy; the rest is withdrawn as before
  const SHAPES = {
    pageScope: [scoped(`  <page route="/x">\n    <title> = "p"\n    <p>\${@title}</p>\n  </page>\n`), [6], 4],
    channelScope: [scoped(`  <channel name="c">\n    <title> = "p"\n  </channel>\n`), [6], 4],
    dupInBlock: ["${\n  type Phase:enum = { Idle, Ready }\n  <phase>: Phase = .Idle\n  <label> = \"a\"\n  <label> = \"b\"\n}\n" + phaseMatch, [3], 4],
    twoBlocks: ["${\n  <label> = \"a\"\n}\n${\n  type Phase:enum = { Idle, Ready }\n  <phase>: Phase = .Idle\n  <label> = \"b\"\n}\n" + phaseMatch, [6], 2],
  };
  const dupLinesOf = (r) => r.blockers.filter((b) => b.reason.includes("E-SCOPE-010")).map((b) => b.line);
  for (const [name, [src, lines, dupLine]] of Object.entries(SHAPES)) {
    for (const [mode, opts] of MODES) {
      test(`${name} (${mode}): no §66 opener is left in a \`\${}\`, and each withdrawn declaration is named`, () => {
        const r1 = fixS66(src, opts);
        expect(s66InLogic(r1.output)).toEqual([]);
        expect(inLogicLines(r1)).toEqual(lines);
        expect(dupLinesOf(r1)).toEqual([dupLine]);
        expect(fixS66(r1.output, opts).output).toBe(r1.output);
      });
    }
  }

  test("pageScope / channelScope: the item-body declaration of the duplicated name is left untouched with the program one (§7.6)", () => {
    for (const [, opts] of MODES) {
      expect(fixS66(SHAPES.pageScope[0], opts).output).toContain("  <page route=\"/x\">\n    <title> = \"p\"\n");
      expect(fixS66(SHAPES.channelScope[0], opts).output).toContain("  <channel name=\"c\">\n    <title> = \"p\"\n");
    }
  });

  test("MED-R5: two same-named readers of a refused cell — in a `<page>` body or side by side — are never typed (item 2: both untouched, §7.6)", () => {
    const READS = "reads `@b`, whose `int` / `number` type was refused";
    const page = wrapP(`<b> = 5 + 3\n<h> = @b / 2\n<c>: int = @b\n<page route="/x">\n  <c>: int = @b + 1\n  <p>\${@c}</p>\n</page>\n<p>\${@h}\${@c}</p>`);
    const side = wrapP(`<b> = 5 + 3\n<h> = @b / 2\n<c>: int = @b\n<c>: int = @b + 1\n<p>\${@h}\${@c}</p>`);
    for (const [src, second] of [[page, 6], [side, 5]]) {
      for (const [, opts] of MODES) {
        const r = fixS66(src, opts);
        expect(r.output).toContain("\n<c>: int = @b\n");
        expect(r.output).not.toContain("<c:int");
        expect(r.blockers.filter((b) => b.reason.includes(READS)).map((b) => b.line).sort((a, b) => a - b)).toEqual([3]);
        expect(r.blockers.filter((b) => b.reason.includes("E-SCOPE-010")).map((b) => [b.line, b.reason.includes(`lines 4, ${second}`)])).toEqual([[4, true]]);
      }
    }
    const pageNoGrow = wrapP(`<b> = 5 + 3\n<c>: int = @b\n<page route="/x">\n  <c>: int = @b + 1\n  <p>\${@c}</p>\n</page>\n<p>\${@b / 2}\${@c}</p>`);
    const sideNoGrow = wrapP(`<b> = 5 + 3\n<c>: int = @b\n<c>: int = @b + 1\n<p>\${@b / 2}\${@c}</p>`);
    for (const src of [pageNoGrow, sideNoGrow]) {
      for (const [, opts] of MODES) {
        const r = fixS66(src, opts);
        expect(r.output).toContain("\n<c>: int = @b\n");
        expect(r.output).not.toContain("<c:int");
        expect(r.blockers.filter((b) => b.reason.includes("E-SCOPE-010")).map((b) => b.line)).toEqual([3]);
      }
    }
  });

  // NIT-1: the (c) reading key's initializer TEXT is load-bearing on its own. Inside `${}` impl#1
  // reads `<x> = @a <b>x</b>` with the initializer `@a < b > x < / b >`; at a program body top it
  // reads `@a` and then a `<b>` element — both parsed, no annotation, no new front-end code (the
  // only code change is a LOST E-MARKUP-STATEMENT-NOT-RENDERED, which `verify: false` does not count).
  test("NIT-1 (c): an unwrap that changes only the initializer TEXT impl#1 reads is refused (verify:false)", () => {
    for (const src of ["${\n  <a> = 1\n  <x> = @a <b>x</b>\n}\n<p>${@x}</p>\n", "${\n  <a> = 1\n  <x> = @a <b>x</b>\n}\n<program><p>${@x}</p></program>\n"]) {
      const r = fixS66(src, MODES[0][1]);
      expect(r.output).toBe(src);
      expect(r.blockers.map((b) => b.reason).join("\n")).toContain("impl#1 reads a legacy declaration differently in the restructured file");
    }
  });

  // NIT-3: §6.8.4 "reset-on-attr ::= 'reset-on=' '[' '@' identifier (',' '@' identifier)* ']'" is ONE
  // attribute per opener; two were each grammar-exact, so both were carried (the bootstrap refuses).
  test("NIT-3: a legacy opener with `reset-on=` written twice is refused by name, once, and left untouched", () => {
    const TWICE = "`reset-on=` written more than once on one opener";
    const src = wrapP(`<a> = ""\n<b> = ""\n<pageNo reset-on=[@a] reset-on=[@b]> = 1\n<p>\${@pageNo}</p>`);
    for (const [, opts] of MODES) {
      const r = fixS66(src, opts);
      expect(r.output).toContain("\n<pageNo reset-on=[@a] reset-on=[@b]> = 1\n");
      expect(r.blockers.filter((b) => b.reason.includes(TWICE)).map((b) => b.line)).toEqual([4]);
      expect(r.blockers.map((b) => b.reason).join("\n")).not.toContain("outside §6.8.4's grammar");
      expect(fixS66(r.output, opts).output).toBe(r.output);
    }
    // a bad value among them is still the repeated-attribute refusal (one report for the opener)
    expect(fix(wrapP(`<a> = ""\n<pageNo reset-on=[a] reset-on=[@a]> = 1\n<p>\${@pageNo}</p>`)).blockers.filter((b) => b.line === 3).map((b) => b.reason.slice(0, 45))).toEqual(["`reset-on=` written more than once on one ope"]);
    // a §66 opener is §66 already: not this rule's
    const { resetOnAttrs } = FIX_S66;
    expect(resetOnAttrs(`let <p:int=1 reset-on=[@a] reset-on=[@b]/>\n`)).toEqual({ attrs: [], bad: [], dup: [] });
    expect(resetOnAttrs(`<p reset-on=[@a] reset-on=[@b]> = 1\n`).dup).toEqual([0]);
  });

  // NIT-2: a line inside another element's multi-line attribute value is not an opener.
  test("NIT-2: a `reset-on=` line inside a multi-line attribute string is not read as a declaration opener", () => {
    const { resetOnAttrs } = FIX_S66;
    for (const v of ["\n<x reset-on=[a]> = 1\n", "x > y\n<x reset-on=[a]> = 1\n", "\n<x reset-on=[@a]> = 1\n"]) {
      const s = `<div title="${v}">hi</div>\n<y reset-on=[@a]> = 2\n`;
      const got = resetOnAttrs(s);
      expect(got.bad).toEqual([]);
      expect(got.attrs.map((a) => s.slice(a.start, a.end))).toEqual([" reset-on=[@a]"]);
      const src = wrapP(`<a> = ""\n<div title="${v}">hi</div>\n<y> = 2\n<p>\${@y}</p>`);
      expect(reasons28(fix(src))).not.toContain("outside §6.8.4's grammar");
    }
    // a `'…'` value too; an UNTERMINATED value covers nothing (malformed markup) — the line after it is
    // read as base read it
    expect(resetOnAttrs(`<div title='\n<x reset-on=[a]> = 1\n'>hi</div>\n`).bad).toEqual([]);
    expect(resetOnAttrs(`<div title="\n<x reset-on=[@a]> = 1\n`).attrs.length).toBe(1);
  });
  const reasons28 = (r) => r.blockers.map((b) => b.reason).join("\n");
});

// S239 review of #2254 (r2). The per-declaration tables (`refused`, `deferred`, `undecided`,
// `twinTypes`, the O35(d) `inferred` memo) were keyed by cell NAME. MED-R1: the MED-R5 loop skipped
// every reader whose own NAME was refused, so a same-named reader in another scope (a `<page>` body
// `<h>: int = @b` beside a refused program `<h>`) kept `let <h:int=@b/>` — a typed rewrite resting on
// the refused `@b`. LOW-R1: two declarations of a name one of which needs O35(d) inference made the
// deferred loop read `inferred.get(name)` as undefined — fixS66 threw, and `scrml fix --s66` crashed.
// Every table is now keyed by declaration node; a read reaches one only through the resolver.
describe("§29 S487 r2 — the per-declaration tables are keyed by node: a same-named cell in another scope", () => {
  const TWIN_RULES = S66_RULES.filter((r) => !["arm-pipe", "is-some", "given-presence", "variant-colons", "client-server-call", "sql-failable", "stmt-semi", "arm-comma", "loop-while", "loop-do-while"].includes(r));
  const MODES = [
    ["verify", { filePath: "t.scrml", rules: NO_TERMINATORS }],
    ["review", { filePath: "t.scrml", rules: NO_TERMINATORS, verify: false }],
    ["twin", { filePath: "case.scrml", entry: true, rules: TWIN_RULES, allowNonCompiling: true, wrapPageRoot: true }],
  ];
  const READS_B = "reads `@b`, whose `int` / `number` type was refused";
  const TWO = "the name has two declarations";
  const linesWith = (r, s) => r.blockers.filter((b) => b.reason.includes(s)).map((b) => b.line).sort((a, b) => a - b);
  const idem = (r, opts) => {
    const r2 = fixS66(r.output, opts);
    expect(r2.output).toBe(r.output);
    expect(fixS66(r2.output, opts).output).toBe(r.output);
  };

  // MED-R1 reproducers (S239 rs/r1b.json shadowA / shadowB / shadowC)
  const SHADOW = {
    // S487 fix-translator3 item 2: `h` is declared twice at file scope (§7.6) — both stay legacy, one
    // E-SCOPE-010 blocker; only `h2` is a MED-R5 withdrawal now
    shadowA: [wrapP(`<b> = 5 + 3\n<h> = 0\n<p>\${@b / 2}\${@h}</p>\n<page route="/x">\n  <h>: int = @b\n  <p>\${@h}</p>\n</page>`), "  <h>: int = @b\n", []],
    shadowB: [wrapP(`<b> = 5 + 3\n<h> = 1\n<p>\${@b / 2}\${@h / 2}</p>\n<page route="/x">\n  <h>: int = @b + 1\n  <p>\${@h}</p>\n</page>`), "  <h>: int = @b + 1\n", []],
    shadowC: [wrapP(`<b> = 5 + 3\n<h> = 1\n<p>\${@b / 2}\${@h / 2}</p>\n<h2>: int = @b\n<page route="/x">\n  <h>: int = @b + 1\n  <p>\${@h}\${@h2}</p>\n</page>`), "  <h>: int = @b + 1\n", [5]],
  };
  for (const [name, [src, kept, lines]] of Object.entries(SHADOW)) {
    for (const [mode, opts] of MODES) {
      test(`MED-R1 ${name} (${mode}): a \`<page>\` reader named like a refused program cell is refused with \`@b\` — never typed`, () => {
        const r = fixS66(src, opts);
        expect(r.output).toContain(kept);
        expect(r.output).not.toContain("<h:int");
        expect(r.output).not.toContain("<h2:int");
        expect(linesWith(r, READS_B)).toEqual(lines);
        expect(linesWith(r, "E-SCOPE-010")).toEqual([3]);
        idem(r, opts);
      });
    }
  }

  // LOW-R1 reproducers (S239 rs/r1a.json r5_twoScopes / r5_dupReader; rs/r1b.json sideSame)
  const TWO_DECLS = {
    // program `<c>` reads the undecided `@b`; a `<page>` `<c>` is a string literal
    // S487 fix-translator3 item 2: every pair below is a §7.6 duplicate (E-SCOPE-010) — reported ONCE
    // by name at its first line, every declaration of it untouched; no throw; never half legacy / half §66
    r5_twoScopes: [wrapP(`<b> = 0\n<c> = @b * 2\n<p>\${@c}\${@b}</p>\n<button onclick=\${@b = @b / 3}>a</button>\n<page>\n  <c> = "x"\n  <p>\${@c}</p>\n</page>`), [3], [], ["\n<c> = @b * 2\n", '  <c> = "x"\n']],
    // both `<c>` need O35(d) inference (the second was reported as "two declarations" and the first crashed)
    r5_dupReader: [wrapP(`<b> = 0\n<c> = @b * 2\n<page>\n<c> = @b + 1\n<p>\${@c}</p>\n</page>\n<p>\${@c}</p>\n<button onclick=\${@b = foo()}>a</button>`), [3], [], ["\n<c> = @b * 2\n", "\n<c> = @b + 1\n"]],
    // two `<b>` side by side: both untouched; the reader keeps its own written `int` (no type is assumed)
    sideSame: [wrapP(`<b> = 5 + 3\n<b>: int = 2\n<c>: int = @b\n<p>\${@b / 2}\${@c}</p>`), [2], [], ["\n<b> = 5 + 3\n<b>: int = 2\n", "\nlet <c:int=@b/>\n"]],
  };
  const DUP = "E-SCOPE-010";
  for (const [name, [src, dupLines, readLines, kept]] of Object.entries(TWO_DECLS)) {
    for (const [mode, opts] of MODES) {
      test(`LOW-R1 ${name} (${mode}): two declarations of a name, one inferred — reported by name, no throw`, () => {
        const r = fixS66(src, opts);
        for (const k of kept) expect(r.output).toContain(k);
        if (name !== "sideSame") expect(r.output).not.toContain("<c:int");
        expect(linesWith(r, DUP)).toEqual(dupLines);
        expect(linesWith(r, TWO)).toEqual([]);
        expect(linesWith(r, READS_B)).toEqual(readLines);
        expect(linesWith(r, "did not surface")).toEqual([]);
        idem(r, opts);
      });
    }
  }

  test("two undecided declarations of one name are reported once by name (§7.6) — neither falls to the safety net", () => {
    for (const [, opts] of MODES) {
      const r = fixS66(wrapP(`<n> = 0\n<n> = 1\n<p>\${@n}</p>`), opts);
      expect(r.output).not.toContain("<n:");
      expect(linesWith(r, DUP)).toEqual([2]);
      expect(linesWith(r, "did not surface")).toEqual([]);
    }
  });

  test("a deferred declaration beside a same-named one is not rewritten (§7.6 duplicate) — the other cells still are", () => {
    const src = wrapP(`<t> = "a"\nconst <s> = @t + "!"\n<p>\${@s}</p>\n<page>\n  <s> = "x"\n  <p>\${@s}</p>\n</page>`);
    for (const [, opts] of MODES) {
      const r = fixS66(src, opts);
      expect(r.output).toContain("\nconst <s> = @t + \"!\"\n");
      expect(r.output).toContain('  <s> = "x"\n');
      expect(r.output).toContain('<t="a"/>');
      expect(linesWith(r, DUP)).toEqual([3]);
      idem(r, opts);
    }
  });

  test("CLI: `scrml fix --s66 --dry-run` on the LOW-R1 file exits 0 and prints the blockers (it threw a TypeError)", () => {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-"));
    try {
      const f = join(dir, "app.scrml");
      writeFileSync(f, TWO_DECLS.r5_twoScopes[0]);
      const o = { out: [], err: [] };
      const code = runFixCommand([f, "--s66", "--dry-run"], { out: (s) => o.out.push(s), err: (s) => o.err.push(s) });
      expect(code).toBe(0);
      expect(o.err.join("\n")).toContain("app.scrml:3 rhs-decl: 2 declarations of `c` at file scope (lines 3, 7)");
      expect(o.err.join("\n")).toContain("app.scrml:2 rhs-decl: untyped `int`-valued cell");
      expect(readFileSync(f, "utf8")).toBe(TWO_DECLS.r5_twoScopes[0]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// S487 fix-translator3 item 1 — the wider S486 lift. A §66 declaration hides from impl#1 what it
// READS; one whose initializer reads nothing (a literal / a declared enum's variant, flag attributes,
// no body reads) hides no `int` / `/` use of any legacy cell, so it no longer half-migrates the file
// (the same argument as #2254's `reset-on=` lift). Any §66 declaration that may read something keeps
// S486's over-refusal — INTERIM (pinned below).
describe("§30 S487 — a §66 declaration that reads nothing does not half-migrate the file", () => {
  const HALF = "may already hold a §66 declaration";
  const reasons30 = (r) => r.blockers.map((b) => b.reason).join("\n");
  const twice30 = (src, opts) => {
    const r1 = fix(src, opts);
    const r2 = fix(r1.output, opts);
    expect(r2.output).toBe(r1.output);
    const r3 = fix(r2.output, opts);
    expect(r3.output).toBe(r2.output);
    return r1;
  };

  test("a literal-valued §66 opener (`let <s:string=\"x\"/>`, `<k:int=7/>`, `<f:bool=true/>`) — the undecided cells are decided", () => {
    for (const s66 of [`let <s:string="x"/>`, `<k:int=7/>`, `let <f:bool=true/>`, `let <z:number=-1.5/>`, `const <q:string='y'/>`, `let <e/>`]) {
      const r = twice30(wrapP(`<n> = 5\n<m> = 2 + 3\n${s66}\n<p>\${@n}\${@m}</p>`));
      expect([s66, reasons30(r)]).toEqual([s66, ""]);
      expect(r.output).toContain("<n:number=5/>");
      expect(r.output).toContain("<m:number=(2 + 3)/>");
      expect(r.output).toContain(s66);
    }
  });

  test("an int use is still read from the legacy tree: `:int` where it holds", () => {
    const r = twice30(wrapP(`<n> = 5\n<c>: int = @n\nlet <k:int=7/>\n<p>\${@c}\${@k}</p>`));
    expect(reasons30(r)).toBe("");
    expect(r.output).toContain("<n:int=5/>");
    expect(r.output).toContain("let <c:int=@n/>");
  });

  test("a declared enum's variant (`.A`, `Phase.A`) and flag attributes read nothing", () => {
    for (const s66 of ["let <ph:Phase=.A/>", "let <ph:Phase=Phase.A/>", "<ph:Phase=.A server/>"]) {
      const r = twice30(wrapP(`type Phase:enum = { A, B }\n<n> = 5\n${s66}\n<p>\${@n}</p>`));
      expect([s66, reasons30(r)]).toEqual([s66, ""]);
      expect(r.output).toContain("<n:number=5/>");
    }
  });

  test("#2267 NIT-2: `T.X` counts as a variant only for a `type T:enum` in CODE — one in a comment or a string does not clear it", () => {
    for (const decoy of ["// type Phase:enum = { A, B }\n", "/* type Phase:enum = { A } */\n", "\${ const note = \"type Phase:enum\" }\n"]) {
      const r = fix(wrapP(`${decoy}\${ const Phase = { A: 5 } }\n<n> = 5\nlet <ph:int=Phase.A/>\n<p>\${@n}\${@ph}</p>`));
      expect([decoy, reasons30(r)]).toEqual([decoy, expect.stringContaining(HALF)]);
      expect(r.output).toContain("<n> = 5");
    }
    // the real declaration still clears it
    const ok = fix(wrapP(`type Phase:enum = { A, B }\n<n> = 5\nlet <ph:Phase=Phase.A/>\n<p>\${@n}</p>`));
    expect(reasons30(ok)).toBe("");
  });

  // s487-fix-translator6 (#2293 NIT-2 residue): `T.X` clears only for an enum `T` the opener's OWN file
  // declares or named-imports from a project file that exports it — not one any project file declares.
  describe("`T.X` reads an enum only in scope of the opener's file (enumsInScope)", () => {
    const LIB = "${ export type Phase:enum = { A, B } }\n";
    const opener = (pre, t = "Phase") => wrapP(`${pre}<n> = 5\nlet <ph:${t}=${t}.A/>\n<p>\${@n}</p>`);
    const IMP = `\${ import { Phase } from "./lib.scrml" }\n`;
    const CASES = {
      // [source, auxSources, clears]
      declaredInAnUnimportedFile: [opener(""), { "lib.scrml": LIB }, false],
      importedByAnotherFileOnly: [opener(""), { "lib.scrml": LIB, "other.scrml": IMP }, false],
      imported: [opener(IMP), { "lib.scrml": LIB }, true],
      importedAlias: [opener(`\${ import { Phase as P } from "./lib.scrml" }\n`, "P"), { "lib.scrml": LIB }, true],
      aliasUsedByItsImportedName: [opener(`\${ import { Phase as P } from "./lib.scrml" }\n`), { "lib.scrml": LIB }, false],
      importedButNotExported: [opener(IMP), { "lib.scrml": "${ type Phase:enum = { A, B }\n export const x = 1 }\n" }, false],
      exportedByALocalList: [opener(IMP), { "lib.scrml": "${ type Phase:enum = { A, B }\n export { Phase } }\n" }, true],
      exportedInAComment: [opener(IMP), { "lib.scrml": "${ // export type Phase:enum = { A }\n const Phase = { A: 5 }\n export { Phase } }\n" }, false],
      importedNamespace: [opener(`\${ import * as Phase from "./lib.scrml" }\n`), { "lib.scrml": LIB }, false],
    };
    for (const [name, [src, aux, clears]] of Object.entries(CASES)) {
      test(`${name}: ${clears ? "clears" : "keeps the S486 over-refusal"}`, () => {
        const r = fix(src, { auxSources: aux, verify: false });
        expect([name, r.output.includes("<n:number=5/>")]).toEqual([name, clears]);
        expect([name, reasons30(r).includes("int`-valued cell")]).toEqual([name, !clears]);
        expect(fix(r.output, { auxSources: aux, verify: false }).output).toBe(r.output);
      });
    }
  });

  test("a §66 engine whose body holds a parenthesised variant set (`rule=(.A | .B)`, §51) reads nothing — not a call (conformance reset-on-engine-refused-*)", () => {
    const src = wrapP(`type Order:enum = { Draft, Placed, Shipped }\n<customer> = 0\n<order:Order=.Draft single reset-on=[@customer]>\n  <Draft rule=.Placed/>\n  <Placed rule=(.Shipped | .Draft)/>\n  <Shipped/>\n</>\n<p>\${@customer}</p>`);
    expect(twice30(src).output).toContain("let <customer:number=0/>");
    // a call in the body still keeps the over-refusal
    expect(reasons30(fix(src.replace("<Shipped/>", "<Shipped label=pick()/>")))).toContain(HALF);
  });

  test("a legacy write INTO a literal-valued §66 cell is still unclear (impl#1 does not see its type) — refused", () => {
    const r = twice30(wrapP(`<n> = 5\nlet <k:int=7/>\nfunction f() { @k = @n }\n<button onclick=f()>x</button>\n<p>\${@k}\${@n}</p>`));
    expect(reasons30(r)).toContain("flows into `@k`, a cell whose type this run does not write");
    expect(r.output).toContain("<n> = 5");
  });

  test("a `/` beside a literal-valued §66 cell is a number-only use: `:number`", () => {
    const r = twice30(wrapP(`<n> = 5\nlet <k:int=7/>\n<p>\${@n / 2}\${@k}</p>`));
    expect(reasons30(r)).toBe("");
    expect(r.output).toContain("<n:number=5/>");
  });

  test("INTERIM (S486 over-refusal kept): a §66 declaration that may read something still half-migrates the file", () => {
    const readers = [
      "let <k:int=@n/>",                 // reads a cell
      "let <k:int=q/>",                  // a bare name: a local / const that may hold a cell's value
      "let <k:int=g()/>",                // a call
      "let <k:Cfg=Cfg.max/>",            // a member of something that is not a declared enum
      "let <k:int=(1 + 2)/>",            // a parenthesised expression
      "let <xs:int[]=[]/>",              // `[` — coarse on purpose
      "let <s:string=`a${@n}`/>",        // a template
      "let <s:string=\"x\" label=@n/>",  // an attribute that reads
      "let <s:string=\"a@b\"/>",         // an `@` anywhere in the opener
      "<swatch n:int=5/>",               // a typed attribute (§66.2.2 (ii)): its callers' values are hidden
      "<k:int=7>\n  ${@n}\n</k>",        // a body read
      "<k:int=7>\n  <A label=g(q)/>\n</k>", // a call in the body
      "/* <c:int=@n/> */",               // a comment counts (raw text)
    ];
    for (const s66 of readers) {
      const src = wrapP(`<n> = 5\nconst q = 1\nfunction g() { return 2 }\n${s66}\n<p>\${@n}</p>`);
      const r = fix(src);
      expect([s66, reasons30(r)]).toEqual([s66, expect.stringContaining(HALF)]);
      expect(r.output).toContain("<n> = 5");
    }
  });

  test("one reading §66 declaration anywhere in the project keeps the over-refusal, however many read nothing", () => {
    const src = wrapP(`<n> = 5\nlet <s:string="x"/>\nlet <t:int=1/>\n<p>\${@n}</p>`);
    expect(fix(src).output).toContain("<n:number=5/>");
    const r = fix(src, { auxSources: { "lib.scrml": "let <c:int=@a/>\n" } });
    expect(reasons30(r)).toContain(HALF);
    expect(r.output).toContain("<n> = 5");
    expect(fix(src, { auxSources: { "lib.scrml": "let <c:int=1/>\n" } }).output).toContain("<n:number=5/>");
  });
});

// S487 fix-translator3 item 2 (#2254 r2 NIT-R2). SPEC §7.6: "A file-scope name is bound once in its
// file, whatever it names (S473). … two declarations of one name — SHALL be a compile error
// (E-SCOPE-010: duplicate binding in file scope). A program cell (`<count:int=0/>`) is a file-scope
// binding too (§7.6.1)." A `<page>` / `<channel>` body cell is file scope too (§66.2.5: "readable
// program-wide"). The tool names the real problem — ONE blocker per duplicated name — and leaves every
// declaration of it untouched (never half legacy / half §66: a rewritten one would vanish from impl#1's
// tree, so run 2 would read the name differently).
describe("§31 S487 — a duplicated file-scope cell name: one E-SCOPE-010 blocker, every declaration untouched", () => {
  const TWIN_RULES = S66_RULES.filter((r) => !["arm-pipe", "is-some", "given-presence", "variant-colons", "client-server-call", "sql-failable", "stmt-semi", "arm-comma", "loop-while", "loop-do-while"].includes(r));
  const MODES = [
    ["verify", { filePath: "t.scrml", rules: NO_TERMINATORS }],
    ["review", { filePath: "t.scrml", rules: NO_TERMINATORS, verify: false }],
    ["twin", { filePath: "case.scrml", entry: true, rules: TWIN_RULES, allowNonCompiling: true, wrapPageRoot: true }],
  ];
  const DUP = "E-SCOPE-010";
  const dupBlockers = (r) => r.blockers.filter((b) => b.reason.includes(DUP));
  const idem = (r, opts) => {
    const r2 = fixS66(r.output, opts);
    expect(r2.output).toBe(r.output);
    expect(fixS66(r2.output, opts).output).toBe(r.output);
  };
  const CASES = {
    // same scope, literal values
    sameScope: [wrapP(`<n> = 0\n<n> = 1\n<p>\${@n}</p>`), "n", [2, 3], ["\n<n> = 0\n<n> = 1\n"]],
    // a program cell and a `<page>` body cell (#2254 r2 J2 lane_example)
    pageScope: [wrapP(`<t> = "a"\nconst <s> = @t + "!"\n<p>\${@s}</p>\n<page>\n  <s> = "x"\n  <p>\${@s}</p>\n</page>`), "s", [3, 6], ["\nconst <s> = @t + \"!\"\n", "  <s> = \"x\"\n"]],
    // a `<channel>` body cell
    channelScope: [wrapP(`<s> = "a"\n<p>\${@s}</p>\n<channel name="c">\n  <s> = "b"\n</channel>`), "s", [2, 5], ["\n<s> = \"a\"\n", "  <s> = \"b\"\n"]],
    // a legacy cell beside a §66 opener of its name (a half-migrated file)
    beside66: [wrapP(`<s> = "a"\n<s="b"/>\n<p>\${@s}</p>`), "s", [2, 3], ["\n<s> = \"a\"\n<s=\"b\"/>\n"]],
    // #2267 NIT-1 — a same-file `const` / `let` / function / type of the cell's name (§7.6: "a cell beside a
    // `function` or a `type` of its name in its file is the same error")
    constDup: [wrapP(`\${ const v = 1 }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    letDup: [wrapP(`\${ let v = 1 }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    fnDup: [wrapP(`\${ function v() { return 1 } }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    typeDup: [wrapP(`\${ type v:enum = { A, B } }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    // S487 translator5 — a destructuring binding, a `lin`, and the second binding of `const q = 1, v = 2`
    // (impl#1 splits it off as a `tilde-decl`) bind the name too
    destrObjDup: [wrapP(`\${ const { v } = { v: 1 } }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    destrAliasDup: [wrapP(`\${ const { w: v } = { w: 1 } }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    destrArrDup: [wrapP(`\${ const [u, v] = [1, 2] }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    destrNestedDup: [wrapP(`\${ let { p: [v] } = { p: [1] } }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    destrRestDup: [wrapP(`\${ const [u, ...v] = [1, 2] }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    linDup: [wrapP(`\${ lin v = 1 }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    commaDup: [wrapP(`\${ const q = 1, v = 2 }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    // S487 translator5 r1 (#2293 MED-1) — binders impl#1 holds outside a `const-decl`: `export const` /
    // `export let` (one `export-decl`, `exportedName`), a destructuring export (no `exportedName` — read
    // from `raw`), and a namespace / default / mixed import (`names: []`, `specifiers: []` — read from `raw`)
    exportConstDup: [wrapP(`\${ export const v = 1 }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    exportLetDup: [wrapP(`\${ export let v = 1 }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    exportDestrDup: [wrapP(`\${ export const { a, v } = { a: 1, v: 2 } }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    importNsDup: [wrapP(`\${ import * as v from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    importDefaultDup: [wrapP(`\${ import v from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    importMixedDup: [wrapP(`\${ import w, { x as v } from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    importMixedNsDup: [wrapP(`\${ import w, * as v from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    // S487 translator5 r3 (#2293 r2 MED-1) — an imported NAME `from` does not end the clause: the
    // module specifier's `from` does (named before / after `v`, an alias to `from`, a `from`-named
    // default beside named / namespace `v`)
    importFromNameDup: [wrapP(`\${ import { from, v } from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    importFromAliasDup: [wrapP(`\${ import { a as from, v } from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    importFromLastDup: [wrapP(`\${ import { v, from } from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    importFromDefaultDup: [wrapP(`\${ import from, { v } from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
    importFromDefaultNsDup: [wrapP(`\${ import from, * as v from "./m.scrml" }\n<v> = "x"\n<p>\${@v}</p>`), "v", [2, 3], ["\n<v> = \"x\"\n"]],
  };
  for (const [name, [src, cell, lines, kept]] of Object.entries(CASES)) {
    for (const [mode, opts] of MODES) {
      test(`${name} (${mode}): one blocker citing §7.6 / E-SCOPE-010, both declarations untouched, idempotent`, () => {
        const r = fixS66(src, opts);
        for (const k of kept) expect(r.output).toContain(k);
        expect(r.output).not.toMatch(new RegExp(`<${cell}:`));
        const d = dupBlockers(r);
        expect(d.length).toBe(1);
        expect(d[0].line).toBe(lines[0]);
        expect(d[0].reason).toContain("§7.6");
        expect(d[0].reason).toContain("rename one");
        expect(d[0].reason).toContain(`lines ${lines.join(", ")}`);
        expect(r.blockers.filter((b) => b.reason.includes("did not surface"))).toEqual([]);
        idem(r, opts);
      });
    }
  }

  // (S488 Q3: a `function` nested in a function was in this list — it is a LOCAL now, E-NAME-COLLIDES-STATE,
  // never E-SCOPE-010: §38b below)
  test("S487 translator5 r1: what a file-scope binding is NOT — `export { v }`, a re-export, an import of `v` AS another name, a parameter, a `from`-named import (r3)", () => {
    for (const pre of ["export { v }", `export { w as v } from "./m.scrml"`, `import { v as w } from "./m.scrml"`,
      "function f(v) { return v }",
      // r3: a `from`-named default / namespace import binds `from`, not `v`
      `import from from "./m.scrml"`, `import * as from from "./m.scrml"`, `import { from } from "./m.scrml"`]) {
      const r = fix(wrapP(`\${ ${pre} }\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
      expect([pre, r.blockers.filter((b) => b.reason.includes(DUP) || b.reason.includes("E-NAME-COLLIDES-STATE"))]).toEqual([pre, []]);
      expect([pre, r.output.includes(`<v="x"/>`)]).toEqual([pre, true]);
    }
  });

  test("S487 translator5: a destructuring field NAME (`{ v: w }`) or a default's identifier is not a binding of `v`", () => {
    for (const pre of ["const { v: w } = { v: 1 }", "const { w = v0 } = {}", "export const { v: w } = { v: 1 }"]) {
      const cell = pre.includes("v0") ? "v0" : "v";
      const r = fix(wrapP(`\${ ${pre} }\n<${cell}> = "x"\n<p>\${@${cell}}</p>`));
      expect([pre, dupBlockers(r)]).toEqual([pre, []]);
      expect(r.output).toContain(`<${cell}="x"/>`);
    }
  });

  test("the other cells of the file are still rewritten", () => {
    const r = fix(wrapP(`<a> = "z"\n<n> = 0\n<n> = 1\n<p>\${@n}\${@a}</p>`));
    expect(r.output).toContain(`<a="z"/>`);
    expect(r.output).toContain("<n> = 0\n<n> = 1");
    expect(dupBlockers(r).length).toBe(1);
  });

  test("a same-named cell OUTSIDE file scope (a compound's field, a free-text body) is not a file-scope duplicate", () => {
    // impl#1 reads `<div>\n  <n> = 1\n</div>` as a compound cell `div` with a field `n`; a `${}` in a
    // `<div>` body holds a declaration in a free-text body (§4.18.1) — neither is file scope
    for (const inner of ["<div>\n  <n> = 1\n</div>", "<div>\n${ <n> = 2 }\n</div>"]) {
      const r = fix(wrapP(`<n> = 0\n${inner}\n<p>\${@n}</p>`));
      expect([inner, dupBlockers(r)]).toEqual([inner, []]);
    }
  });

  test("a reader of a duplicated name is not typed from either declaration", () => {
    const r = fix(wrapP(`<n> = 0\n<n> = 1\n<c> = @n + 1\n<p>\${@c}</p>`));
    expect(r.output).toContain("<c> = @n + 1");
    expect(dupBlockers(r).length).toBe(1);
  });
});

// S487 fix-translator3 item 3 — the safety net's hole. A legacy declaration whose `:` / `=` is split
// from its opener by a line break or a comment (`<x server>\n: int = 5`, `<x server>/* c */: int = 5`)
// surfaces no declaration in impl#1 (nothing, or an `html-fragment` in a `${}`), and the after-the-fact
// scan read only a same-line `>  :` / `>  =`: fixS66 reported nothing and left the line. The scan now
// reads whitespace and comments between `>` and the `:` / `=`, and names the line.
// S487 translator5 r1 (#2293 LOW-1, S473 D14): a binding INSIDE a block — an `if` / `while` / `for` /
// `match`-arm / function body, or a `for` loop's own binder — beside a cell of its name is a LOCAL named
// like a cell, SPEC §6.1.3's E-NAME-COLLIDES-STATE ("a local named like a cell in scope, in any block",
// §7.3.3), not §7.6's E-SCOPE-010. Refused by name with that code; every declaration untouched.
// S487 translator5 r2 (pa-ruled:S487-twin-error-carry, option (b)): in TWIN mode (`allowNonCompiling`)
// ONLY, a local of a shape impl#1 itself rejects with E-NAME-COLLIDES-STATE is let through — the cell
// is rewritten and the error carries to the twin (`reactive/name-collides-state-pos`, the §6.1.3 worked
// example, twins again; the bootstrap rejects it with the same code). Every other mode refuses; the
// shapes impl#1 compiles (a `for` binder, a block-declared `function`) are refused in every mode.
describe("§31b S487 — a block / function-local binding of a cell's name: one §6.1.3 E-NAME-COLLIDES-STATE blocker, never rewritten (twin mode: rewritten where impl#1 rejects every such local itself, r2)", () => {
  const TWIN_RULES = S66_RULES.filter((r) => !["arm-pipe", "is-some", "given-presence", "variant-colons", "client-server-call", "sql-failable", "stmt-semi", "arm-comma", "loop-while", "loop-do-while"].includes(r));
  const MODES = [
    ["verify", { filePath: "t.scrml", rules: NO_TERMINATORS }],
    ["review", { filePath: "t.scrml", rules: NO_TERMINATORS, verify: false }],
    ["twin", { filePath: "case.scrml", entry: true, rules: TWIN_RULES, allowNonCompiling: true, wrapPageRoot: true }],
  ];
  const CODE = "§6.1.3: E-NAME-COLLIDES-STATE"; // the verify mode also reports impl#1's own E-NAME-COLLIDES-STATE (cannot verify)
  const TEXT_WHAT = "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text (a lambda / handler / `switch` case)";
  // #2325 r3: declaration TEXT in a literal / comment of a text-held body — the precise readings read no local
  // there (no §6.1.3 local blocker), but the conservative superset reading (a binder keyword then a name,
  // literal boundaries ignored) refuses the cell as POSSIBLY hidden, in every mode: an over-read, the safe direction
  const supersetOnly = (label, r) => {
    const d = r.blockers.filter((b) => b.reason.includes("cell `v`"));
    expect([label, d.length, d.every((b) => b.reason.includes("a declaration of `v` may be hidden") && !b.reason.includes(CODE))]).toEqual([label, 1, true]);
    expect([label, /<v[:=]/.test(r.output)]).toEqual([label, false]);
  };
  // [local, what, verdict] — verdict: "collides" (impl#1 itself raises E-NAME-COLLIDES-STATE: let
  // through in twin mode only), "local" (§6.1.3 E-NAME-COLLIDES-STATE, but impl#1 compiles it or rejects it
  // with another code: refused in EVERY mode), "undecided" (no ruling decides it: refused in every mode,
  // named so). A local starting `<` is a markup line, else it stands in a `${ … }` on line 2.
  const CASES = {
    // impl#1 itself raises E-NAME-COLLIDES-STATE on this source (§6.1.3; the bootstrap rejects the
    // rewritten output with the same code) — before r1 the cell was rewritten (#2267 NIT-1's pin).
    // Refused in verify / review; in twin mode the cell is rewritten and the error carries (r2).
    fnLocal: ["function f() { const v = 1; return v }", "a `const`", "collides"],
    fnNestedIf: ["function f() { if (true) { let v = 2 } }", "a `let`", "collides"],
    fnNestedFnLocal: ["function f() { function g() { const v = 1; return v } return 1 }", "a `const`", "collides"],
    ifConst: ["if (true) { const v = 1 }", "a `const`", "collides"],
    whileLet: ["while (false) { let v = 1 }", "a `let`", "collides"],
    whileTilde: ["while (false) { v = 1 }", "a `name = …` binding", "collides"],
    ifLin: ["if (true) { lin v = 1 }", "a `lin`", "collides"],
    fnLin: ["function f() { lin v = 5; return v }", "a `lin`", "collides"],
    ifDestr: ["if (true) { const { v } = { v: 1 } }", "a `const`", "collides"],
    matchArm: ["match (1) { 1 => { const v = 1 } }", "a `const`", "collides"],
    // an UNBRACED `switch` case's `const` is a node in impl#1's tree (it also raises E-SWITCH-FORBIDDEN)
    switchCase: ["switch (1) { case 1: const v = 1; break }", "a `const`", "collides"],
    // a `for … of` DESTRUCTURING binder: impl#1 rejects the pattern (a plain binder it compiles, below)
    forDestr: ["for (const [k, v] of [[1, 2]]) { }", "a `for` loop binder", "collides"],
    forObjDestr: ["for (const { v } of [{ v: 1 }]) { }", "a `for` loop binder", "collides"],
    fnForDestr: ["function f() { for (let [v] of [[1]]) { } return 1 }", "a `for` loop binder", "collides"],
    // impl#1 compiles these; §6.1.3 reads every `for` binder as a local (the bootstrap: a `const` / `let`
    // of the loop → E-NAME-COLLIDES-STATE) — refused in EVERY mode, citing §6.1.3 (s487-fix-translator6:
    // they said "no ruling decides it" before)
    forOf: ["for (const v of [1]) { }", "a `for` loop binder", "local"],
    forOfBare: ["for (v of [1]) { }", "a `for` loop binder", "local"],
    forC: ["for (let v = 0; v < 2; v++) { }", "a `for` loop binder", "local"],
    // r3 (#2293 r2 M24): the cell's name as the SECOND binder of a one-keyword C-style header
    forCSecond: ["for (let a = 0, v = 1; a < 2; a++) { }", "a `for` loop binder", "local"],
    // s487-fix-translator6 (#2293 r2 LOW-1): rewritten in every mode before, with no blocker
    forCDestr: ["for (let [a, v] = [0, 0]; a < 1; a++) { }", "a `for` loop binder", "local"],
    forCKwless: ["for (v = 0; v < 1; v++) { }", "a `for` loop binder", "local"],
    forCKwlessSeq: ["for (a = 0, v = 1; a < 1; a++) { }", "a `for` loop binder", "local"],
    arrowConst: ["const f = () => { const v = 1; return v }", TEXT_WHAT, "local"],
    arrowLet: ["const f = () => { let v = 1; return v }", TEXT_WHAT, "local"],
    fnExprConst: ["const f = function () { const v = 1 }", TEXT_WHAT, "local"],
    lambdaInCall: ["[1].forEach((x) => { const v = x })", TEXT_WHAT, "local"],
    arrowInFn: ["function g() { const f = () => { const v = 1 } }", TEXT_WHAT, "local"],
    arrowDestr: ["const f = () => { const { a: v } = { a: 1 } }", TEXT_WHAT, "local"],
    arrowSecond: ["const f = () => { let a = 1, v = 2 }", TEXT_WHAT, "local"],
    handlerArrow: ["<button onclick=${ () => { const v = 1 } }>b</button>", TEXT_WHAT, "local"],
    handlerBlock: ["<button onclick=${ const v = 2 }>b</button>", TEXT_WHAT, "local"],
    switchCaseBraced: ["switch (1) { case 1: { const v = 1 } }", TEXT_WHAT, "local"],
    // #2300 r1 MED-1: an inline handler block impl#1 parses into `tilde-decl` / `const-decl` nodes — but
    // impl#1 never checks a handler body, so it COMPILES these: refused in twin mode too (was let through)
    handlerTilde: ["<button onclick=${ a = 1; v = 2 }>b</button>", "a `name = …` binding", "local"],
    handlerTwoConst: ["<button onclick=${ const a = 1; const v = 2 }>b</button>", `a \`const\`, ${TEXT_WHAT}`, "local"],
    handlerSqSlashBlock: ["<button onclick=${ const s = '//'; const v = 2 }>b</button>", `a \`const\`, ${TEXT_WHAT}`, "local"],
    // #2300 r1 LOW-1: rewritten in every mode before, with no blocker — a regex literal holding a quote
    // (blankStrings read the quote as a string to the line end), a single-quoted `//` / `/*` (blankComments
    // skipped only `"` / backtick strings), a lambda in a `for` header's iterable / condition / update
    // (the whole header was skipped), a lambda in a parameter default (the default is text impl#1 keeps)
    regexDq: ['const f = () => { const r = /"/; const v = 1; return v }', TEXT_WHAT, "local"],
    regexSq: ["const f = () => { const r = /'/; const v = 1; return v }", TEXT_WHAT, "local"],
    regexBt: ["const f = () => { const r = /`/; const v = 1; return v }", TEXT_WHAT, "local"],
    regexInIf: ['const f = (s) => { if (/"/.test(s)) { const v = 1 } }', TEXT_WHAT, "local"],
    regexClass: ['const f = (s) => { const r = /[/"]/; const v = 1; return v }', TEXT_WHAT, "local"],
    handlerSqSlash: ["<button onclick=${ () => { const s = '//'; const v = 1 } }>b</button>", TEXT_WHAT, "local"],
    handlerSqBlockComment: ["<button onclick=${ () => { const s = '/*'; const v = 1 } }>b</button>", TEXT_WHAT, "local"],
    // a quote inside a comment is not a string opener (mutant R2); a regex after `return` (mutant R2f)
    handlerCommentQuote: ["<button onclick=${ () => { const w = 1 /* don't */; const v = 1 } }>b</button>", TEXT_WHAT, "local"],
    regexAfterReturn: ['const f = (s) => { if (s) { return /"/.test(s) } const v = 1; return v }', TEXT_WHAT, "local"],
    forOfIterLambda: ["for (const x of [1].map(() => { const v = 1; return v })) { }", TEXT_WHAT, "local"],
    forCCondLambda: ["for (let i = 0; i < [1].map(() => { const v = 1; return v }).length; i = i + 1) { }", TEXT_WHAT, "local"],
    // impl#1 splits this header at the lambda's own `;`s and drops the `const` from both condition and
    // update (it raises E-CODEGEN-INVALID-LOGIC): only the whole-header text holds it (mutant R16c)
    forCCondLambdaSplit: ["for (let i = 0; i < [1].map(() => { log(1); log(2); const v = 1; return v }).length; i = i + 1) { }", TEXT_WHAT, "local"],
    forCUpdateLambda: ["for (let i = 0; i < 2; i = [1].map(() => { let v = 1; return v }).length) { }", TEXT_WHAT, "local"],
    paramDefaultLambda: ["function g(a = [1].map((x) => { const v = x; return v })) { return a }", TEXT_WHAT, "local"],
    arrowParamDefaultLambda: ["const f = (a = () => { const v = 1 }) => { return a }", TEXT_WHAT, "local"],
    // impl#1 raises E-SCOPE-001 on these, not E-NAME-COLLIDES-STATE
    linDestrIf: ["if (true) { lin [v] = [1] }", "a `lin`", "local"],
    linObjIf: ["if (true) { lin { v } = { v: 1 } }", "a `lin`", "local"],
    // a `catch` binding: no ruling decides it (S488 Q3 decides parameters and body-introduced names; a
    // `catch` binding is neither) — never let through (impl#1: E-TRY-NOT-IN-SCRML)
    catchParam: ["try { } catch (v) { }", "a `catch` parameter", "undecided"],
    catchInArrow: ["const f = () => { try { } catch (v) { } }", "a `catch` parameter", "undecided"],
    // S488 r1 item 5: a `function` in a file-level block is a name that block's body introduces — S488 Q3
    // decides it (E-NAME-COLLIDES-STATE; impl#1 compiles it: refused in every mode). It was "undecided".
    ifFn: ["if (true) { function v() { return 1 } }", "a function", "local"],
    // #2300 r2 HIGH-1: a member / cell / variable NAMED like a regex-prefix keyword (`o.new`, `o.delete`,
    // `size.in` — impl#1's raw text spaces it `size . in` —, `@in`, a variable `of`) is a name: the `/`
    // after it is a division, not a regex blanking the `const v` up to the next `/` (rewritten in every
    // mode at r1; impl#1 compiles each)
    r2MemberNew: ["const f = (o) => { let q = o.new / o.total; const v = 1; return q / v }", TEXT_WHAT, "local"],
    r2MemberDelete: ["const f = (counts, c, d) => { let q = counts.delete / 2; const v = 1; let w = c / d }", TEXT_WHAT, "local"],
    r2MemberInHandler: ["<button onclick=${ () => { let q = size.in / 2; const v = 1; return q / v } }>b</button>", TEXT_WHAT, "local"],
    r2CellIn: ["const f = () => { let q = @in / 2; const v = 1; return q / v }", TEXT_WHAT, "local"],
    r2IdentOf: ["const f = (c, d) => { let of = 2; let q = of / 2; const v = 1; let w = c / d }", TEXT_WHAT, "local"],
    // #2300 r2 MED-1: a regex inside a template's `${…}` is scanned as code — its backtick / quote does
    // not close or reopen the template and hide a later line's declaration (multi-line: the test below);
    // a `${…}` body is read
    r2TmplInterpBody: ["const f = () => { let t = `${ (() => { const v = 1; return v })() }`; return t }", TEXT_WHAT, "local"],
    // #2300 r2: fail-closed by construction — a literal the scan misreads hides no declaration. A regex
    // after `)` read as a division: its quote opens no string to the line end (an unclosed quote is an
    // ordinary character), and a string / template it opens that spans a separator then a declaration is
    // read as code too (was the residue `if (s) /"/.test(s); const v = 1`; the template case: below)
    r2ParenRegexUnclosed: ['const f = (s) => { if (s) /"/.test(s); const v = 1 }', TEXT_WHAT, "local"],
    r2ParenRegexSemi: ['const f = (s) => { if (s) /"/.test(s); const v = 1; let t = "x" }', TEXT_WHAT, "local"],
    r2ParenRegexBrace: ['const f = (s) => { if (s) /"/.test(s) && g(() => { const v = 1 }, "x") }', TEXT_WHAT, "local"],
    // a regex holding a `;` hides no `, v` declarator (read both as a regex and as a division)
    r2SemiRegexDeclarator: ["const f = (s) => { let a = s.split(/;/), v = 1 }", TEXT_WHAT, "local"],
    r2BangDeclarator: ["const f = (x, c, d) => { let a = x! / 2, v = 1; let w = c / d }", TEXT_WHAT, "local"],
    // a C-style header impl#1 holds with an unbalanced bracket (its raw drops the `"("`): no depth-0 `;`,
    // so the whole header is read (was: nothing — the condition's lambda local was let through)
    r2ForInitDroppedString: ['for (let i = "("; i < [1].map(() => { log(1); log(2); const v = 1; return v }).length; i = i + 1) { }', TEXT_WHAT, "local"],
    // #2300 r1 LOW-1 (mutants M9, M12): an attribute `${…}` `const` after a regex at the text start; the
    // second parameter's default
    r2HandlerRegexConst: ['<button onclick=${ /"/.test(s); const v = 1 }>b</button>', "a `const`", "local"],
    r2SecondParamDefault: ["function g(z = 1, a = () => { const v = 1; return v }) { return a }", TEXT_WHAT, "local"],
    // #2300 r1 NIT-1 — shapes impl#1 rejects (E-CODEGEN-INVALID-LOGIC / E-MARKUP-STATEMENT-NOT-RENDERED)
    // whose `/` was read as a regex: refused (the candidate holds a separator then a declaration)
    r2BangDivision: ["const f = (x, c, d) => { let q = x! / 2; const v = 1; let w = c / d }", TEXT_WHAT, "local"],
    r2DroppedUnicode: ["const f = (b, c, d) => { let q = é / b; const v = 1; let w = c / d }", TEXT_WHAT, "local"],
    r2MarkupClose: ["const f = () => { <p>hi</p>; const v = 1; <b>x</b> }", TEXT_WHAT, "local"],
    r2LiftClose: ["const f = () => { lift <li>a</li>; const v = 1; <b>x</b> }", TEXT_WHAT, "local"],
    // a mix: one local impl#1 rejects, one it compiles — refused in every mode (the other one wins)
    mixConstFor: ["function f() { const v = 1; for (const v of [1]) { } return 1 }", "a `const`, a `for` loop binder", "local"],
  };
  const srcOf = (pre) => wrapP(`${pre.startsWith("<") ? pre : `\${ ${pre} }`}\n<v> = "x"\n<p>\${@v}</p>`);
  // The let-through set is exactly what impl#1 rejects: impl#1's own errors on each pure source carry
  // E-NAME-COLLIDES-STATE iff the case is let through in twin mode (the mix carries it, and is refused).
  for (const [name, [pre, , verdict]] of Object.entries(CASES)) {
    const rejects = verdict === "collides" || name === "mixConstFor";
    test(`${name}: impl#1 ${rejects ? "rejects" : "does not reject"} it with E-NAME-COLLIDES-STATE`, () => {
      const dir = mkdtempSync(join(tmpdir(), "scrml-fix-31b-"));
      try {
        const f = join(dir, "t.scrml");
        writeFileSync(f, srcOf(pre));
        const r = compileScrml({ inputFiles: [f], write: false, outputDir: join(dir, "out"), log: () => {} });
        expect((r.errors ?? []).some((d) => d.code === "E-NAME-COLLIDES-STATE")).toBe(rejects);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
  for (const [name, [pre, what, verdict]] of Object.entries(CASES)) {
    for (const [mode, opts] of MODES) {
      if (verdict === "collides" && mode === "twin") {
        test(`${name} (twin): the cell is rewritten, no ${CODE} blocker; the local left for the error to carry; idempotent`, () => {
          const src = srcOf(pre);
          const r = fixS66(src, opts);
          expect(r.output).toContain(`<v="x"/>`);
          expect(r.output).not.toContain(`<v> = "x"`);
          expect(r.blockers).toEqual([]);
          expect(fixS66(r.output, opts).output).toBe(r.output);
        });
        continue;
      }
      const cites = verdict === "undecided" ? "no ruling decides it" : CODE;
      test(`${name} (${mode}): one blocker citing ${cites}, not §7.6; the cell untouched; idempotent`, () => {
        const src = srcOf(pre);
        const r = fixS66(src, opts);
        expect(r.output).toContain(`\n<v> = "x"\n`);
        expect(r.output).not.toMatch(/<v[:=]/);
        const d = r.blockers.filter((b) => b.reason.includes("cell `v` (line 3)"));
        expect(d.length).toBe(1);
        expect(d[0].line).toBe(3);
        expect(d[0].reason).toContain("§6.1.3");
        expect(d[0].reason).toContain(`(line${what.includes(", a ") ? "s 2, 2" : " 2"}: ${what})`);
        expect(d[0].reason).toContain("rename the local");
        expect(d[0].reason.includes(CODE)).toBe(verdict !== "undecided");
        expect(d[0].reason.includes("no ruling decides it")).toBe(verdict === "undecided");
        expect(r.blockers.filter((b) => b.reason.includes("E-SCOPE-010"))).toEqual([]);
        expect(r.blockers.filter((b) => b.reason.includes("did not surface"))).toEqual([]);
        const r2 = fixS66(r.output, opts);
        expect(r2.output).toBe(r.output);
      });
    }
  }

  test("a local AND an undecided binder of one name: one blocker citing §6.1.3 and naming the undecided one", () => {
    const r = fix(wrapP(`\${ function f() { const v = 1; try { } catch (v) { } return 1 } }\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
    const d = r.blockers.filter((b) => b.reason.includes("cell `v`"));
    expect(d.length).toBe(1);
    expect(d[0].reason).toContain(CODE);
    expect(d[0].reason).toContain("(a `catch` parameter: no ruling decides it");
  });

  // #2325 r7 (pa-ruled:S489-fix-s66-superset, "separators ignored"): a read / key / member / array item named
  // like the cell AFTER a binder keyword in the same text-held body (`const w = v`, `{ v: 1 }`, `o.v`, `{ v: w }`,
  // `[w, v]`) is superset-refused — the ruling reads every name after a binder keyword. Was: rewritten.
  test("a parameter / a cell write in a lambda with no binder keyword before the name: the cell is rewritten (§6.1.3 ⚑ OPEN: parameters are not refused); a declaration in a string, or the name after a binder keyword: superset-refused only", () => {
    const sp = "const f = () => { const s = \"const v = 1\" }";
    supersetOnly(sp, fix(wrapP(`\${ ${sp} }\n<v> = "x"\n<p>\${@v}</p>`), { verify: false }));
    for (const pre of ["const f = () => { const w = v; return w }", "const f = () => { const w = { v: 1 } }", "const f = () => { const w = o.v }", "const f = () => { const { v: w } = { v: 1 } }", "const f = () => { const w = 1; return [w, v] }"]) {
      supersetOnly(pre, fix(wrapP(`\${ ${pre} }\n<v> = "x"\n<p>\${@v}</p>`), { verify: false }));
    }
    for (const pre of ["const f = (v) => v", "function f(v) { return v }", "const f = () => { @v = \"y\" }"]) {
      const r = fix(wrapP(`\${ ${pre} }\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
      expect([pre, r.blockers.filter((b) => b.reason.includes("cell `v`"))]).toEqual([pre, []]);
      expect([pre, r.output.includes(`<v="x"/>`)]).toEqual([pre, true]);
    }
  });

  // #2300 r1: decoys the text read must not take for a binding of `v` — a regex literal / a
  // single-quoted string holding declaration text (NIT-1's `/let v/`), a cell read in a pattern default
  // (NIT-1), a member in a pattern default (mutant R3)
  // #2325 r7 (pa-ruled:S489-fix-s66-superset): `o.v` in a pattern default follows `const` in the same text —
  // superset-refused now (no §6.1.3 local blocker: the precise reading still reads no local there). Was: rewritten.
  // `@v` there is a cell reference, never a binder (pa-ruled:S489-fix-s66-at-exempt): still rewritten.
  test("#2300 r1 decoys: regex / single-quoted declaration text is no local (superset-refused only); `o.v` in a pattern default: no local, superset-refused only (r7); `@v` there: rewritten", () => {
    for (const pre of ["const f = () => { const r = /let v/; return r }", "const f = () => { const r = /const v = 1/g; return r }", "const f = () => { const s = '// const v = 1'; return s }", "const f = () => { const s = '/* let v'; return s }", "<button onclick=${ () => { const s = 'let v = 1' } }>b</button>", "<button onclick=${ () => { /* const v = 1 */ return 1 } }>b</button>"]) {
      supersetOnly(pre, fix(srcOf(pre), { verify: false }));
    }
    for (const pre of ["const f = () => { const { a = o.v } = {}; return a }", "const f = () => { const [a = o.v] = []; return a }"]) {
      supersetOnly(pre, fix(srcOf(pre), { verify: false }));
    }
    for (const pre of ["const f = () => { const { a = @v } = {}; return a }", "const f = () => { const [a = @v] = []; return a }"]) {
      const r = fix(srcOf(pre), { verify: false });
      expect([pre, r.blockers.filter((b) => b.reason.includes("cell `v`"))]).toEqual([pre, []]);
      expect([pre, r.output.includes(`<v="x"/>`)]).toEqual([pre, true]);
    }
  });

  test("#2300 r1: a division is not a regex — the declaration after `a / 2`, `(a) / 2` and `i++ / 2` is read", () => {
    for (const pre of ["const f = (a) => { const x = a / 2; const v = 1; const y = a / 3; return v }", "const f = () => { let i = 0; const w = i++ / 2; const v = i / 3; return v }", "const f = (a) => { const x = (a) / 2; const v = 1; return x / v }"]) {
      const r = fix(srcOf(pre), { verify: false });
      const d = r.blockers.filter((b) => b.reason.includes("cell `v`"));
      expect([pre, d.length]).toEqual([pre, 1]);
      expect(d[0].reason).toContain(TEXT_WHAT);
    }
  });

  test("#2300 r1 (mutant R2): a line comment holding declaration text in a handler is blanked — no local (superset-refused only)", () => {
    const r = fix(wrapP(`<button onclick=\${ () => {\n  // const v = 1\n  return 1\n} }>b</button>\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
    expect(r.blockers.filter((b) => b.reason.includes(CODE))).toEqual([]);
    expect(r.blockers.filter((b) => b.reason.includes("cell `v`")).map((b) => b.reason.includes("a declaration of `v` may be hidden"))).toEqual([true]);
    expect(r.output).not.toMatch(/<v[:=]/);
  });

  // #2325 r7: the original shape holds `const w` before `v` — superset-refused now (pa-ruled:S489-fix-s66-superset);
  // the mutant's point (a name ENDING in a keyword is not the keyword) is pinned on shapes with no keyword token
  test("#2300 r1 (mutant R4): a name ending in `let` / `const` / `lin` is not the keyword (`tablet` before a line starting `v`)", () => {
    supersetOnly("tablet then const w", fix(wrapP(`<button onclick=\${ (tablet) => {\n  const w = tablet\n  v.push(w)\n} }>b</button>\n<v> = "x"\n<p>\${@v}</p>`), { verify: false }));
    for (const word of ["tablet", "noconst", "berlin", "covar", "myfn", "typed", "classy", "nocatch", "functions"]) {
      const r = fix(wrapP(`<button onclick=\${ (${word}) => {\n  g(${word})\n  v.push(1)\n} }>b</button>\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
      expect([word, r.blockers.filter((b) => b.reason.includes("cell `v`"))]).toEqual([word, []]);
      expect([word, r.output.includes(`<v="x"/>`)]).toEqual([word, true]);
    }
  });

  test("#2300 r1 (mutant R5): a newline ends a declarator — a later line's `, v` in a multi-line handler is no local (the superset reads `, v` then a line break as a declarator: possibly hidden only)", () => {
    const r = fix(wrapP(`<button onclick=\${ () => {\n  let a = 1\n  a = 2, v\n} }>b</button>\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
    expect(r.blockers.filter((b) => b.reason.includes(CODE))).toEqual([]);
    expect(r.blockers.filter((b) => b.reason.includes("cell `v`")).map((b) => b.reason.includes("a declaration of `v` may be hidden"))).toEqual([true]);
    // a call's argument (`, v` then `)`) after `let` in the same text: no local, but superset-refused (#2325 r7,
    // pa-ruled:S489-fix-s66-superset "separators ignored"; was: rewritten)
    supersetOnly("let then g(a, v)", fix(wrapP(`<button onclick=\${ () => {\n  let a = 1\n  g(a, v)\n} }>b</button>\n<v> = "x"\n<p>\${@v}</p>`), { verify: false }));
    // with no binder keyword in the text the call argument is rewritten
    const r1 = fix(wrapP(`<button onclick=\${ () => {\n  g(1, v)\n} }>b</button>\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
    expect(r1.blockers.filter((b) => b.reason.includes("cell `v`"))).toEqual([]);
    expect(r1.output).toContain(`<v="x"/>`);
    // the same names on one declarator line: `v` IS a binder
    const r2 = fix(wrapP(`<button onclick=\${ () => {\n  let a = 1, v = 2\n} }>b</button>\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
    expect(r2.blockers.filter((b) => b.reason.includes(CODE)).length).toBe(1);
  });

  test("#2300 r1 (mutant R9): a FILE-SCOPE `lin [v] = …` is a file-scope duplicate (E-SCOPE-010), not a local", () => {
    for (const [mode, opts] of MODES) {
      const r = fixS66(srcOf("lin [v] = [1]"), opts);
      const d = r.blockers.filter((b) => b.reason.includes("`v`"));
      expect([mode, d.length]).toEqual([mode, 1]);
      expect(d[0].reason).toContain("declarations of `v` at file scope (lines 2, 3, one a `lin`)");
      expect(d[0].reason).toContain("E-SCOPE-010");
      expect(d[0].reason).not.toContain(CODE);
      expect(r.output).not.toMatch(/<v[:=]/);
    }
  });

  test("#2300 r1: a lambda in a destructuring default is reported at its statement's line, not at an expression-relative offset", () => {
    for (const pre of ["function g() { const { a = () => { const v = 1 } } = {}; return a }", "const [a = () => { const v = 1 }] = []"]) {
      const d = fix(srcOf(pre), { verify: false }).blockers.filter((b) => b.reason.includes("cell `v`"));
      expect([pre, d.length]).toEqual([pre, 1]);
      expect([pre, d[0].reason.includes(`(line 2: ${TEXT_WHAT})`)]).toEqual([pre, true]);
    }
  });

  test("#2300 r1: a C-style header's init is read once, as the loop's binder — not also as a text-held local", () => {
    const r = fix(srcOf("for (let v = 0; v < [1].map(() => { const w = 1; return w }).length; v = v + 1) { }"), { verify: false });
    const d = r.blockers.filter((b) => b.reason.includes("cell `v`"));
    expect(d.length).toBe(1);
    expect(d[0].reason).toContain("(line 2: a `for` loop binder)");
  });

  // #2300 r2 MED-1 + the template twin of the paren residue: multi-line, so out of CASES (line 3)
  test("#2300 r2: a regex in a template's `${…}`, a template a missed regex opens — a later line's `const v` is read in every mode", () => {
    for (const pre of [
      'const f = (s) => {\n  let t = `a${ s.replace(/`/g, "") }b`\n  const v = 1\n  return t\n}',
      'const f = (s) => {\n  let t = `${ /"/.source }`\n  const v = 1\n  return t\n}',
      "const f = (s) => {\n  if (s) /`/.test(s)\n  const v = 1\n  let t = `x`\n}",
    ]) {
      for (const [mode, opts] of MODES) {
        const r = fixS66(srcOf(pre), opts);
        const d = r.blockers.filter((b) => b.reason.includes("cell `v`"));
        expect([pre, mode, d.length]).toEqual([pre, mode, 1]);
        expect(d[0].reason).toContain(`(line 2: ${TEXT_WHAT})`);
        expect(d[0].reason).toContain(CODE);
        expect([pre, mode, /<v[:=]/.test(r.output)]).toEqual([pre, mode, false]);
      }
    }
  });

  // #2300 r2: decoys — a regex literal holding declaration text (no separator before it) the scan must
  // still read as a regex; each kills a mutant of the regex-prefix / class / escape / line / member /
  // template rules (a mutant reads the regex as a division and the `let v` as a binder)
  test("#2300 r2 decoys: a regex after `!` `;` `{` `--` a string, a member / cell / `of` named like a keyword; a class, an escape; `${…}` braces: no local (superset-refused only)", () => {
    for (const pre of [
      "const f = (s) => { const k = !/let v/.test(s); return k }", // M1
      "const f = (s, x) => { x = 1; /let v/.test(s); return 1 }", // M2
      "const f = (s, a) => { if (a) { /let v/.test(s) } return 1 }", // M2
      "const f = (s, a) => {\n  let q = a ? /x\n  k = / let v/.test(s)\n  return q\n}", // M3: a regex ends on its line
      "const f = (s) => { let q = 'ab' / 2 + /let v/.test(s); return q }", // M6
      "const f = (s, x) => { let q = x-- / 2 + /let v/.test(s); return q }", // M14
      "const f = () => { const r = /[a]let v/; return r }", // M15
      "const f = () => { const r = /\\/ let v/; return r }", // M16
      "const f = (s, o) => { let q = o.in / 2 + /let v/.test(s); return q }", // the member rule
      "const f = (s, o) => { let q = o.new / 2 + /let v/.test(s); return q }",
      "const f = (s) => { let q = @in / 2 + /let v/.test(s); return q }", // `@`
      "const f = (s, o) => { let q = o?.in / 2 + /let v/.test(s); return q }", // `?.` (raw `o ?. in`)
      "const f = (s) => { let of = 2; let q = of / 2 + /let v/.test(s); return q }", // `of` is no prefix
      "const f = () => { const t = `${ \"`\" } let v = 1`; return t }", // a `${…}` is code
      "const f = (g) => { const t = `${ g({ a: 1 }) } let v = 1`; return t }", // its `{ }` depth
    ]) {
      supersetOnly(pre, fix(srcOf(pre), { verify: false }));
    }
  });

  // #2300 r3: impl#1's error codes on a pure source (the let-through set is exactly what it rejects)
  const impl1Codes = (src) => {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-r3-"));
    try {
      const f = join(dir, "t.scrml");
      writeFileSync(f, src);
      const r = compileScrml({ inputFiles: [f], write: false, outputDir: join(dir, "out"), log: () => {} });
      return [...new Set((r.errors ?? []).filter((d) => (d.severity ?? "error") === "error").map((d) => d.code))].sort();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  /** `pre` refused in every mode: one blocker naming cell `v`, the cell untouched, idempotent. */
  const refusedEveryMode = (pre) => {
    for (const [mode, opts] of MODES) {
      const r = fixS66(srcOf(pre), opts);
      const d = r.blockers.filter((b) => b.reason.includes("cell `v`"));
      expect([pre, mode, d.length]).toEqual([pre, mode, 1]);
      expect([pre, mode, /<v[:=]/.test(r.output)]).toEqual([pre, mode, false]);
      expect(fixS66(r.output, opts).output).toBe(r.output);
    }
  };

  // #2300 r3 HIGH-1: a regex read as a division (after `)`, `}`, a name, `of`) can hold `//` or `/*`
  // at a fresh-token position — a comment opener. Its body went to spaces without the region read, so
  // a `const v` after it on the line (`//`) or on any later line up to a `*/` (`/*`: a real comment or
  // another regex `/a*/`) was hidden: rewritten in verify, review AND twin, while impl#1 compiles each
  // (pa-ruled:S487-twin-error-carry). The comment body now goes through the region read.
  const R3_COMMENT_HIDES = [
    // a URL test after `)`: `//` blanks the rest of the line
    "const f = (s) => {\n  if (s) /https?:\\/\\//.test(s); const v = 1\n  return 1\n}",
    // a class holding `/*` after `)`: blanks to a later real comment's `*/`
    "const f = (s) => {\n  if (s) /[/*]/.test(s)\n  const v = 1\n  /* done */\n  return 1\n}",
    // the same hole in an event handler
    "<button onclick=${ (e) => {\n  if (e) /x\\//.test(e); const v = 1\n} }>b</button>",
    // after `of` (no regex prefix since r2): `/*` blanks to a later regex's `*/` — r1 refused it
    "const f = (s) => {\n  for (const x of /[/*]/.exec(s) ?? []) { s = x }\n  const v = 1\n  return s.match(/a*/)\n}",
  ];
  test("#2300 r3 HIGH-1: a comment opener inside a regex read as a division hides no declaration — refused in every mode; impl#1 compiles each", () => {
    for (const pre of R3_COMMENT_HIDES) {
      expect([pre, impl1Codes(srcOf(pre))]).toEqual([pre, []]);
      refusedEveryMode(pre);
    }
  });

  // #2300 r3 LOW-1: known OVER-refusals (docs/known-gaps.md) — literal text holding a separator, then a
  // declaration of the cell's name, is read as code too (the region read). impl#1 compiles each; pinned so
  // a change to this is deliberate.
  test("#2300 r3 LOW-1: known over-refusals — a code-building template, `/;let v/`, `\"a; let v = 1\"` — refused in every mode; impl#1 compiles each", () => {
    for (const pre of [
      "const f = (s) => {\n  let t = `function g() {\n  const v = ${s}\n}`\n  return t\n}",
      "const f = (s) => {\n  let t = /;let v/.test(s)\n  return t\n}",
      'const f = (s) => {\n  let t = "a; let v = 1"\n  return t\n}',
    ]) {
      expect([pre, impl1Codes(srcOf(pre))]).toEqual([pre, []]);
      refusedEveryMode(pre);
    }
  });

  // #2300 r3 LOW-2: shapes where ONE scanner layer is the only cover (a regex read as a division opens a
  // template to a later backtick, in both readings; nothing else after the separator is declaration-ish)
  test("#2300 r3 LOW-2: the region read is the only cover — a hidden `lin` (sepThenDecl `lin`), `catch (v)` (`catch`), a second region (every region read)", () => {
    const cases = [
      // impl#1 rejects a `lin` in a lambda's text with E-CODEGEN-INVALID-LOGIC — refused here regardless
      ["  if (s) /`/.test(s)\n  lin v = 1\n  g(v, `x`)", ["E-CODEGEN-INVALID-LOGIC"]],
      ["  if (s) /`/.test(s)\n  try { g() } catch (v) { }\n  g(`x`)", []],
      // the first region (the string) holds a separator then a declaration of another name
      ['  g("a; let w = 1")\n  if (s) /`/.test(s)\n  const v = 1\n  g(`x`)', []],
      ["  if (s) /`/.test(s)\n  let w = 1\n  g(`x`)\n  if (s) /`/.test(s)\n  const v = 1\n  g(`x`)", []],
    ];
    for (const [body, codes] of cases) {
      const pre = `const f = (s) => {\n${body}\n}`;
      expect([pre, impl1Codes(srcOf(pre))]).toEqual([pre, codes]);
      refusedEveryMode(pre);
    }
    // the control: the hidden declaration of another name — rewritten
    const r = fix(srcOf("const f = (s) => {\n  if (s) /`/.test(s)\n  const w = 1\n  g(`x`)\n}"), { verify: false });
    expect(r.blockers.filter((b) => b.reason.includes("cell `v`"))).toEqual([]);
    expect(r.output).toContain(`<v="x"/>`);
  });

  // #2300 r3 NIT-1: the scan's nesting is capped (a region inside a region, a `${…}` inside a `${…}`);
  // past the cap it fails closed — every identifier of the text is read as a declared name
  test("#2300 r3 NIT-1: crafted nested regex classes (6 KB, one region per level) read in under 5 s; refused", () => {
    const k = 2000;
    const pre = `const f = () => { x = ${"/[".repeat(k)}; const v = 1${"]".repeat(k)}/ }`;
    const t0 = performance.now();
    const r = fix(srcOf(pre), { verify: false });
    // 5 s, not 1 s: a loaded CI runner took 1085 ms (merge-group run 48368824791); the uncapped scan took
    // 10.5 s here (r2), so 5 s still catches the regression without flaking.
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(r.blockers.filter((b) => b.reason.includes("cell `v`")).length).toBe(1);
    expect(r.output).not.toMatch(/<v[:=]/);
  });
  test("#2300 r3 NIT-1: a declaration only a region nested past the cap holds is still read (every name past the cap)", () => {
    // `{` (not `;`) separates: the second reading equals the first, so only the region read reaches it
    for (const k of [3, 40]) {
      const pre = `const f = () => { x = ${"/[".repeat(k)}{ const v = 1 }${"]".repeat(k)}/ }`;
      const r = fix(srcOf(pre), { verify: false });
      expect([k, r.blockers.filter((b) => b.reason.includes("cell `v`")).length]).toEqual([k, 1]);
    }
  });
  test("#2300 r3 NIT-1: a `${…}` nested past the cap reads the rest as code — a template's `v` there refuses (over-refusal, fail closed); under the cap it is text", () => {
    const nest = (k) => `const f = () => { const t = ${"`${".repeat(k)}\`let v = 1\`${"}`".repeat(k)}; return t }`;
    // under the cap: no local (the superset reading still refuses it as possibly hidden — #2325 r3)
    supersetOnly("under", fix(srcOf(nest(3)), { verify: false }));
    const past = fix(srcOf(nest(20)), { verify: false });
    expect(past.blockers.filter((b) => b.reason.includes("cell `v`")).length).toBe(1);
    expect(past.output).not.toMatch(/<v[:=]/);
  });
  test("#2300 r3 NIT-1: past the cap the text's every name is read — a `, v` declarator a raw `(` would hide is read", () => {
    // read as raw code, the template's `(` would leave the `, v` declarator at depth 1 (not a declarator)
    const deep = `${"`${".repeat(20)}"("${"}`".repeat(20)}`;
    const r = fix(srcOf(`const f = () => { let a = ${deep}, v = 1; return a }`), { verify: false });
    expect(r.blockers.filter((b) => b.reason.includes("cell `v`")).length).toBe(1);
    expect(r.output).not.toMatch(/<v[:=]/);
  });
  test("#2300 r3 NIT-1: a C-style header whose scan passed the cap is read whole", () => {
    // past the cap the init's `"("` and the update's `")"` / `";"` stand unblanked: their brackets / `;`
    // would put the init's end in the update, losing the condition's lambda local (impl#1 splits this
    // header at the lambda's own `;`s — only the whole-header text holds it)
    const deep = `${"`${".repeat(20)}"("${"}`".repeat(20)}`;
    const pre = `for (let i = ${deep}; i < [1].map(() => { log(1); log(2); const v = 1; return v }).length; i = ")" + ";") { }`;
    const r = fix(srcOf(pre), { verify: false });
    expect(r.blockers.filter((b) => b.reason.includes("cell `v`")).length).toBe(1);
  });

  test("a file-scope duplicate AND a local of one name: both blockers, once each", () => {
    const r = fix(wrapP(`\${ const v = 0 }\n\${ function f() { const v = 1; return v } }\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
    expect(r.blockers.filter((b) => b.reason.includes("E-SCOPE-010")).length).toBe(1);
    expect(r.blockers.filter((b) => b.reason.includes(CODE)).length).toBe(1);
    expect(r.output).not.toMatch(/<v[:=]/);
  });

  test("twin mode: a file-scope duplicate beside the local still refuses (E-SCOPE-010) — only the local is let through", () => {
    const r = fixS66(wrapP(`\${ const v = 0 }\n\${ function f() { const v = 1; return v } }\n<v> = "x"\n<p>\${@v}</p>`), MODES[2][1]);
    expect(r.blockers.filter((b) => b.reason.includes("E-SCOPE-010")).length).toBe(1);
    expect(r.blockers.filter((b) => b.reason.includes(CODE))).toEqual([]);
    expect(r.output).not.toMatch(/<v[:=]/);
  });

  test("the twin options minus allowNonCompiling refuse — the let-through is keyed on allowNonCompiling alone", () => {
    const { allowNonCompiling, ...noAllow } = MODES[2][1];
    expect(allowNonCompiling).toBe(true);
    const r = fixS66(wrapP(`\${ if (true) { const v = 1 } }\n<v> = "x"\n<p>\${@v}</p>`), noAllow);
    expect(r.blockers.filter((b) => b.reason.includes(CODE)).length).toBe(1);
    expect(r.output).not.toMatch(/<v[:=]/);
  });

  test("conformance reactive/name-collides-state-pos (the §6.1.3 worked example) twins: the cell rewritten, the colliding `let` kept, no blocker", () => {
    const src = readFileSync(join(import.meta.dir, "../../../conformance/cases/reactive/name-collides-state-pos/case.scrml"), "utf8");
    const r = fixS66(src, MODES[2][1]);
    expect(r.blockers).toEqual([]);
    expect(r.output).toContain("<count:number=0/>");
    expect(r.output).not.toContain("<count> = 0");
    expect(r.output).toContain("let count = 5;");
    expect(r.applied.map((a) => a.rule)).toContain("rhs-decl");
  });

  test("two locals of the name: one blocker naming both lines", () => {
    const r = fix(wrapP(`\${ function f() { const v = 1; return v } }\n\${ if (true) { let v = 2 } }\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
    const d = r.blockers.filter((b) => b.reason.includes(CODE));
    expect(d.length).toBe(1);
    expect(d[0].reason).toContain("(lines 2, 3: a `const`, a `let`)");
  });

  test("a local named like a compound cell's FIELD is not a collision (`@bolForm.filename` is not a cell `filename` — examples/23 load-detail.scrml)", () => {
    const r = fix(wrapP(`<bolForm>\n  <filename req> = <input type="text"/>\n</>\n\${ function f() { const filename = @bolForm.filename; return filename } }\n<p>\${f()}</p>`), { verify: false });
    expect(r.blockers.some((b) => b.reason.includes("field of a compound cell"))).toBe(true); // the field IS read as a cell declaration
    expect(r.blockers.filter((b) => b.reason.includes(CODE))).toEqual([]);
  });

  test("a local of ANOTHER name, a read of `v`, a write of `@v` in a block: the cell is rewritten", () => {
    for (const pre of ["if (true) { const w = 1 }", "function f() { return v }", "if (true) { @v = \"y\" }", "for (const w of [1]) { }"]) {
      const r = fix(wrapP(`\${ ${pre} }\n<v> = "x"\n<p>\${@v}</p>`), { verify: false });
      expect([pre, r.blockers.filter((b) => b.reason.includes(CODE))]).toEqual([pre, []]);
      expect([pre, r.output.includes(`<v="x"/>`)]).toEqual([pre, true]);
    }
  });
});

// s487-fix-translator6 (folded tests-only item): a cell in the fixed file and a same-named binding in
// ANOTHER project file (auxSources). Names are per file (§7.6, S474): another file's const / local / cell
// of the name is that file's own and never refuses this file's cell; a binding this file IMPORTS under
// the name is a file-scope binding here (§7.6: "a file that imports a name and also declares it is
// E-SCOPE-010") — refused in every mode, the cell untouched.
describe("§31c S487 — a same-named binding in ANOTHER project file (auxSources)", () => {
  const TWIN_RULES = S66_RULES.filter((r) => !["arm-pipe", "is-some", "given-presence", "variant-colons", "client-server-call", "sql-failable", "stmt-semi", "arm-comma", "loop-while", "loop-do-while"].includes(r));
  const MODES = [
    ["verify", { filePath: "t.scrml", rules: NO_TERMINATORS }],
    ["review", { filePath: "t.scrml", rules: NO_TERMINATORS, verify: false }],
    ["twin", { filePath: "case.scrml", entry: true, rules: TWIN_RULES, allowNonCompiling: true, wrapPageRoot: true }],
  ];
  const A = (pre = "") => wrapP(`${pre}<v> = "x"\n<p>\${@v}</p>`);
  const CASES = {
    // [source, auxSources, refused]
    aFileScopeConstThere: [A(), { "b.scrml": "${ export const w = 1\n const v = 2 }\n" }, false],
    aFunctionLocalThere: [A(), { "b.scrml": "${ export function f() { const v = 1; return v } }\n" }, false],
    aLambdaLocalThere: [A(), { "b.scrml": "${ export const f = () => { const v = 1 } }\n" }, false],
    aCellThere: [A(), { "b.scrml": "<v> = \"y\"\n<p>${@v}</p>\n" }, false],
    anotherNameImported: [A(`\${ import { w } from "./b.scrml" }\n`), { "b.scrml": "${ export const w = 1\n export const v = 2 }\n" }, false],
    theNameImported: [A(`\${ import { v } from "./b.scrml" }\n`), { "b.scrml": "${ export const v = 2 }\n" }, true],
    theNameImportedAsAlias: [A(`\${ import { w as v } from "./b.scrml" }\n`), { "b.scrml": "${ export const w = 2 }\n" }, true],
    aFunctionOfTheNameImported: [A(`\${ import { v } from "./b.scrml" }\n`), { "b.scrml": "${ export function v() { return 1 } }\n" }, true],
  };
  for (const [name, [src, aux, refused]] of Object.entries(CASES)) {
    for (const [mode, opts] of MODES) {
      test(`${name} (${mode}): ${refused ? "one E-SCOPE-010 blocker naming the import, the cell untouched" : "the cell rewritten, no blocker naming `v`"}`, () => {
        const r = fixS66(src, { ...opts, auxSources: aux });
        const named = r.blockers.filter((b) => b.reason.includes("`v`"));
        if (refused) {
          expect(named.length).toBe(1);
          expect(named[0].reason).toContain("one an import (§41.7)");
          expect(named[0].reason).toContain("E-SCOPE-010");
          expect(r.output).toContain(`<v> = "x"`);
          expect(r.output).not.toMatch(/<v[:=]/);
        } else {
          expect(named).toEqual([]);
          expect(r.output).toContain(`<v="x"/>`);
        }
        expect(fixS66(r.output, { ...opts, auxSources: aux }).output).toBe(r.output);
      });
    }
  }
});

describe("§32 S487 — a legacy declaration split by a line break or a comment is reported, never silent", () => {
  const SURFACE = "did not surface as a declaration";
  const lines32 = (r) => r.blockers.filter((b) => b.reason.includes(SURFACE)).map((b) => b.line);
  const CASES = {
    rawNl: ["<x server>\n: int = 5\n<p>${@x}</p>\n", [1]],
    rawCmt: ["<x server>/* c */: int = 5\n<p>${@x}</p>\n", [1]],
    rawNlEq: ["<x>\n= 5\n<p>${@x}</p>\n", [1]],
    rawLineCmt: ["<x server> // c\n: int = 5\n<p>${@x}</p>\n", [1]],
    constNl: [wrapP("const <x>\n: int = 5\n<p>${@x}</p>"), [2]],
    logicCmt: [wrapP("${\n  <x server>/* c */: int = 5\n}\n<p>${@x}</p>"), [3]],
    rawLogicCmt: ["${\n  <x server>/* c */: int = 5\n}\n<p>${@x}</p>\n", [2]],
    logicCmtMid: [wrapP("${\n  <y> = 1\n  <x server>/* c */: int = 5\n  <z> = 2\n}\n<p>${@x}${@y}${@z}</p>"), [4]],
  };
  for (const [name, [src, lines]] of Object.entries(CASES)) {
    test(`${name}: reported at its line, left untouched`, () => {
      for (const verify of [true, false]) {
        const r = fix(src, { verify });
        expect([name, verify, lines32(r)]).toEqual([name, verify, lines]);
        expect(r.output).toContain(src.split("\n").find((l) => /<x/.test(l)));
        expect(fix(r.output, { verify }).output).toBe(r.output);
      }
    });
  }

  test("the report names the cell (S487 translator5 item 3): `<x server>` → a reason that says `x`", () => {
    for (const [src, name] of [["<count server>\n: int = 5\n<p>${@count}</p>\n", "count"], ["<flag server>/* c */: bool = true\n<p>${@flag}</p>\n", "flag"],
      [wrapP("const <total>\n: int = 5\n<p>${@total}</p>"), "total"]]) {
      const b = fix(src).blockers.filter((x) => x.reason.includes(SURFACE));
      expect(b.length).toBe(1);
      expect(b[0].reason).toContain(`legacy declaration of \`${name}\``);
    }
  });

  test("markup whose text starts with `=` / `:` is not a declaration (the front end parsed it as an element)", () => {
    // a comment is read whole: `//` to its line's end, `/* … */` to its first `*/` — no `=` inside one
    // is a declaration's (S486 review probe h6 p-comment-write: `<p id="x">// x ${@b = 2.5}</p>`)
    for (const src of [wrapP("<div>\n= 3\n</div>"), wrapP("<span>\n: a = b\n</span>"), wrapP("<p>a</p>\n: not a decl = 3")]) {
      expect(lines32(fix(src))).toEqual([]);
    }
    for (const src of [wrapP(`<b> = 5\n<i>: int = 0\nfunction g() { @i = @b; }\n<button id="g" onclick=g()>g</button>\n<p id="x">// x \${@b = 2.5}</p>`),
      wrapP(`<b> = 5\n<p id="x">/* a */ x \${@b = 2.5} */</p>`)]) {
      expect(fix(src).blockers.filter((b) => b.reason.includes("a line break or a comment"))).toEqual([]);
    }
  });
});

// S487 fix-translator3 item 4 — cross-file (auxSources) same-name cells. SPEC §7.6 (S474): "Two user
// files of one program MAY declare, and MAY export, the same name … a file that imports a name and also
// declares it is E-SCOPE-010 (the import-vs-local rule above, whatever the import's source)". So a cell
// named like a cell / function in ANOTHER file is that file's own (decided from its own declaration);
// a cell named like one of the file's own IMPORTS is a file-scope duplicate — reported once, untouched.
describe("§33 S487 — cross-file same-name cells", () => {
  const LIB = "/tmp/x/lib.scrml";
  const fx = (src, lib, opts = {}) => fix(src, { filePath: "/tmp/x/t.scrml", auxSources: { [LIB]: lib }, ...opts });
  const dup = (r) => r.blockers.filter((b) => b.reason.includes("E-SCOPE-010"));

  test("a same-named cell in another file, not imported: each file's own — decided from this file's uses", () => {
    const r = fx(wrapP(`<x> = 5\n<p>\${@x}</p>`), `<x> = 2\n<p>\${@x / 2}</p>\n`);
    expect(r.blockers).toEqual([]);
    expect(r.output).toContain("<x:number=5/>");
    // the WRITE verdict reads events by name across the project (over-inclusion only makes it
    // stricter): the other file's `@x / 2` counts against this `x` — with an `int` use here, refused
    const r2 = fx(wrapP(`<x> = 5\n<c>: int = @x\n<p>\${@c}</p>`), `<x> = 2\n<p>\${@x / 2}</p>\n`);
    expect(r2.output).toContain("\n<x> = 5\n<c>: int = @x\n");
    expect(r2.blockers.map((b) => b.reason).join("\n")).toContain("a write whose value is not provably an integer");
    expect(fx(wrapP(`<x> = 5\n<c>: int = @x\n<p>\${@c}</p>`), `<x> = 2\n<p>\${@x}</p>\n`).output).toContain("<x:int=5/>");
  });

  test("a write to the other file's same-named cell is read by name (stricter, never laxer): `let`", () => {
    const r = fx(wrapP(`<x> = 5\n<p>\${@x}</p>`), `<x> = 2\nfunction h() { @x = 1.5 }\n<p>\${@x}</p>\n`);
    expect(r.output).toContain("let <x:number=5/>");
  });

  test("a §66 opener of the name in another file is not a duplicate here (names are per file)", () => {
    const r = fx(wrapP(`<x> = 5\n<p>\${@x}</p>`), `<x=2/>\n`);
    expect(dup(r)).toEqual([]);
    expect(r.output).toContain("<x:number=5/>");
  });

  for (const [what, lib, imp] of [
    ["a const", "${ export const x = 2 }\n", "import { x } from \"./lib.scrml\""],
    ["a function", "${ export function x() { return 1 } }\n", "import { x } from \"./lib.scrml\""],
    ["a cell", "${ export <x> = 2 }\n", "import { x } from \"./lib.scrml\""],
    ["an aliased import", "${ export function y() { return 1 } }\n", "import { y as x } from \"./lib.scrml\""],
  ]) {
    test(`a cell named like an import of ${what}: one §7.6 blocker, the declaration untouched`, () => {
      for (const verify of [true, false]) {
        const src = wrapP(`${imp}\n<x> = "s"\n<p>\${@x}</p>`);
        const r = fx(src, lib, { verify });
        expect(r.output).toContain('\n<x> = "s"\n');
        const d = dup(r);
        expect(d.length).toBe(1);
        expect(d[0].line).toBe(2);
        expect(d[0].reason).toContain("lines 2, 3");
        expect(d[0].reason).toContain("an import");
        expect(fx(r.output, lib, { verify }).output).toBe(r.output);
      }
    });
  }
});

// S487 fix-translator3 item 5 — an untyped value `match` (ruling:user-voice-scrml.md-S487-q2-untyped-match).
// §66.3 rule 5 types an untyped own value from its initializer; a value `match` (§18) is typed as the
// ternary (e) is: each arm's value by the existing inference, joined to ONE base type. Integer arms go
// through the S486 decide-from-uses rule; a `{ … }` arm counts only when its tail is determined under
// rule 5 (a `const` local of the block with an inferable initializer, or an inferable expression);
// ANY undetermined arm refuses — never a guess. The written `:T` is an ordinary checked annotation.
describe("§34 S487 — an untyped value `match` is typed from its arms", () => {
  const OUT = "non-literal initializer outside §66.3 rule 5's inferable set";
  const reasons34 = (r) => r.blockers.map((b) => b.reason).join("\n");
  const twice34 = (src) => {
    const r1 = fix(src);
    const r2 = fix(r1.output);
    expect(r2.output).toBe(r1.output);
    expect(fix(r2.output).output).toBe(r1.output);
    return r1;
  };
  const lvl = (arms, extra = "") => wrapP(`type Level:enum = { Low, Mid, High }\n<level>: Level = .Low\nconst <label> = match @level {\n${arms}\n}\n${extra}<button onclick=\${@level = Level.High}>r</button>\n<p>\${@label}</p>`);

  test("string-literal arms → `:string`", () => {
    const r = twice34(lvl(`    .Low :> "green",\n    .Mid :> "amber",\n    .High :> "red"`));
    expect(reasons34(r)).toBe("");
    expect(r.output).toContain("<label:string=(match @level {");
  });

  test("#2267 NIT-3: a `//` or `/*` inside a string arm is not a comment — the arms are typed `:string`", () => {
    const r = twice34(lvl(`    .Low :> "http://a",\n    .Mid :> "a /* b",\n    .High :> "c"`));
    expect(reasons34(r)).toBe("");
    expect(r.output).toContain("<label:string=(match @level {");
  });

  test("one-line arms, a wildcard arm, an enum-variant result", () => {
    let r = twice34(lvl(`.Low :> "idle", _ :> "other"`));
    expect(r.output).toContain("<label:string=(match @level {");
    r = twice34(lvl(`.Low :> Level.Mid, _ :> Level.High`));
    expect(r.output).toContain("<label:Level=(match @level {");
  });

  test("integer-literal arms go through the S486 decide-from-uses rule", () => {
    // display only → `:number`
    expect(twice34(lvl(`.Low :> 1, _ :> 2`)).output).toContain("<label:number=(match @level {");
    // an `int` use → `:int`
    expect(twice34(lvl(`.Low :> 1, _ :> 2`, "<c>: int = @label\n<p>${@c}</p>\n")).output).toContain("<label:int=(match @level {");
    // int and number arms join to `number`
    expect(twice34(lvl(`.Low :> 1, _ :> 2.5`)).output).toContain("<label:number=(match @level {");
  });

  test("a block arm: one expression, or `const` locals then a `lift` of an inferable value / one of those locals", () => {
    const r = twice34(lvl(`    .Low :> { const c = "green"; lift c; },\n    .High :> { const c = "red"; lift c; },\n    _ :> "gray"`));
    expect(reasons34(r)).toBe("");
    expect(r.output).toContain("<label:string=(match @level {");
    expect(twice34(lvl(`.Low :> { "a"; }, _ :> "b"`)).output).toContain("<label:string=(match @level {");
    expect(twice34(lvl(`.Low :> { "a" }, _ :> { const k = 1; lift "b"; }`)).output).toContain("<label:string=(match @level {");
  });

  test("REFUSED: a bare tail after a statement (§18.5: E-ARM-TAIL-VALUE in the §66 dialect — conformance value-form-block-arm-*)", () => {
    const r = fix(lvl(`    .Low :> { const c = "green"; c; },\n    .High :> { const c = "red"; c; },\n    _ :> "gray"`));
    expect(reasons34(r)).toContain("a bare tail after a statement (E-ARM-TAIL-VALUE");
    expect(r.output).toContain("const <label> = match @level {");
  });

  test("REFUSED: any arm whose type is not determined — never a guess", () => {
    const arms = [
      `.Low :> "a", _ :> 1`,                                   // two base types
      `.Low :> { let c = "a"; lift c; }, _ :> "b"`,            // an unannotated `let` tail
      `.Low :> { const o = { n: 1 }; lift o.n; }, _ :> 2`,     // a member of an object literal
      `.Low :> { const c = "a"; @level = Level.Mid; lift c; }, _ :> "b"`, // a statement that is not a `const`
      `.Low :> { const c = "a"; }, _ :> "b"`,                  // no tail value
      `.Low :> { const c = "a"; lift d; }, _ :> "b"`,          // a tail naming no local of the block
      `.Low :> { const c = "a"; lift; }, _ :> "b"`,            // a bare `lift`
      `.Low :> pick(), _ :> "b"`,                              // an undeclared call
      `.Low :> fail .Bad, _ :> "b"`,                           // a leaving arm
      `.Low :> not, _ :> "b"`,                                 // \`not\`
      `.Low :> .Mid, _ :> .High`,                              // a bare variant (several enums may own it)
      `.Low :> "a" // c\n, _ :> "b"`,                          // a comment in an arm
    ];
    for (const a of arms) {
      const src = lvl(a);
      const r = fix(src);
      // (the comment shape is refused earlier: the declaration locator cannot verify its extent)
      expect([a, reasons34(r)]).toEqual([a, expect.stringContaining(a.includes("//") ? "could not be verified" : OUT)]);
      expect([a, r.output.includes("const <label> = match @level {")]).toEqual([a, true]);
    }
  });

  test("REFUSED: an arm reading an undecided `int` cell keeps it unparsed text — the cell and the match are refused", () => {
    const src = wrapP(`type Level:enum = { Low, High }\n<level>: Level = .Low\n<n> = 5\nconst <label> = match @level { .Low :> @n + 1, _ :> 2 }\n<p>\${@label}\${@n}</p>`);
    const r = twice34(src);
    expect(r.output).not.toMatch(/<label:(int|number)/);
    expect(r.output).not.toMatch(/<n:(int|number)/);
  });
});

// S487 lane s487-fix-translator4 item 1 — the §51.3 named machine's arrow body → §66 state-children with
// guarded `rule=` targets (SPEC §66.21 `<engine>` row, the S487 mapping steps (1)–(6); §51.0.F.2;
// ruling:user-voice-scrml.md-S487-guarded-edge-given). The four shapes §66.21 lists as not mapping
// one-to-one, and every shape impl#1 reads differently from what it says, are refused by name.
describe("§35 S487 — engine-machine: a §51.3 arrow body → state-children with guarded edges", () => {
  const phase3 = "type Phase:enum = { Idle, Busy, Done }\n";
  const machine = (rules, cell = "<ph>: Flow = .Idle\n", extra = "", type = phase3) =>
    wrapP(`${type}< engine name=Flow for=Phase>\n${rules}\n</>\n${cell}${extra}<p>\${@ph}</p>`);
  const reasons = (r) => r.blockers.map((b) => `${b.rule}: ${b.reason}`).join("\n");

  test("steps (1) (2) (6): one state-child per variant, `=>` → `rule=` targets, alternation expanded; the bound cell carries the graph", () => {
    const out = clean(machine("  .Idle => .Busy\n  .Busy => .Done | .Idle", undefined, "function go() { @ph = .Busy; }\n<button onclick=go()>go</button>\n"));
    expect(out).toContain("let <ph:Phase=.Idle single>\n    <Idle rule=.Busy/>\n    <Busy rule=(.Done | .Idle)/>\n    <Done/>\n</>");
    expect(out).not.toContain("engine");
    expect(out).not.toContain("Flow");
  });

  test("a never-written cell stays locked (the rhs-decl grant is carried); `.A | .B => .C` expands on the From side", () => {
    const out = clean(machine("  .Idle | .Busy => .Done"));
    expect(out).toContain("<ph:Phase=.Idle single>\n    <Idle rule=.Done/>\n    <Busy rule=.Done/>\n    <Done/>\n</>");
    expect(out).not.toContain("let <ph");
  });

  test("steps (3) (4) (5): guards gain their target, labels kept, From bindings → the opener (padded), To bindings → target-binding, effect → <onTransition to=>", () => {
    const type = "type Phase:enum = { A(x: int), B, C(y: int, z: string), D }\n";
    const src = wrapP(`${type}< engine name=Flow for=Phase>\n  .A(x) => .C given (x > 0) [lab]\n  .C(q) => .D given (q > 1) { @log = q }\n  .D => .A(n) given (n > 0)\n  .B => .D\n</>\n<ph>: Flow = .B\n<log>: number = 0\n<p>\${@ph}\${@log}</p>`);
    const out = clean(src);
    expect(out).toContain([
      "<ph:Phase=.B single>",
      "    <A(x) rule=(.C given (x > 0) [lab])/>",
      "    <B rule=.D/>",
      "    <C(q, _) rule=(.D given (q > 1))>",
      "        <onTransition to=.D>${ @log = q }</>",
      "    </>",
      "    <D rule=(.A(n) given (n > 0))/>",
      "</>",
    ].join("\n"));
  });

  test("a named From binding is carried as named; rules from one variant that bind the same group share the opener", () => {
    const type = "type Phase:enum = { A(x: int, w: int), B, C }\n";
    const src = wrapP(`${type}< engine name=Flow for=Phase>\n  .A(w: k) => .B given (k > 0)\n  .A(w: k) => .C given (k == 0)\n</>\n<ph>: Flow = .B\n<p>\${@ph}</p>`);
    expect(clean(src)).toContain("    <A(w: k) rule=(.B given (k > 0) | .C given (k == 0))/>");
  });

  const REFUSALS = [
    ["(a) an effect reading a From AND a To binding", "type Phase:enum = { A(x: int), B(y: int) }\n", "  .A(x) => .B(y) given (y > 0) { @log = x + y }", "(a)"],
    ["(b) an effect reading `event`", phase3, "  .Idle => .Busy { @log = event }", "(b)"],
    ["an effect reading only a To binding", "type Phase:enum = { A(x: int), B(y: int) }\n", "  .A => .B(y) given (y > 0) { @log = y }", "To-side binding"],
    ["an unparenthesized guard (impl#1 drops it)", phase3, "  .Idle => .Busy given @log > 0", "drops"],
    ["a guard with nested parentheses (impl#1 drops it)", phase3, "  .Idle => .Busy given (f(1) > 0)", "drops"],
    ["a To binding on an unguarded rule", "type Phase:enum = { A(x: int), B(y: int) }\n", "  .A => .B(y)", "unguarded"],
    ["a comment in the body", phase3, "  // note\n  .Idle => .Busy", "comment"],
    ["a temporal rule (§51.12)", phase3, "  .Idle after 5s => .Busy", "§51.12"],
    ["a wildcard rule", phase3, "  * => .Idle", "wildcard"],
    ["mismatched alternation bindings (E-ENGINE-016)", "type Phase:enum = { A(x: int), B, C }\n", "  .A(x) | .B => .C", "E-ENGINE-016"],
    ["an unknown variant (E-ENGINE-004)", phase3, "  .Idle => .Gone", "E-ENGINE-004"],
    ["a binding on a unit variant (E-ENGINE-015)", phase3, "  .Idle(n) => .Busy given (n > 0)", "E-ENGINE-015"],
    ["two rules from one variant binding different names (the step (4) rename is not built)", "type Phase:enum = { A(x: int), B, C }\n", "  .A(x) => .B given (x > 0)\n  .A(k) => .C given (k > 0)", "rename"],
    ["an opener binding that would shadow a name another rule's guard reads", "type Phase:enum = { A(x: int), B, C }\nconst x = 3\n", "  .A(x) => .B given (x > 0)\n  .A => .C given (x > 1)", "shadow"],
    ["a guard reading `self`", phase3, "  .Idle => .Busy given (self.n > 0)", "self"],
  ];
  for (const [label, type, rules, needle] of REFUSALS) {
    test(`REFUSED: ${label} — engine and bound cell untouched, named, idempotent`, () => {
      const cell = "<ph>: Flow = .Idle\n";
      const src = machine(rules, type === phase3 ? cell : cell.replace(".Idle", type.includes("A(x: int), B(y") ? ".A(1)" : ".B"), "<log> = 0\n", type);
      // a refused shape may be one impl#1 rejects (E-ENGINE-004 / -015 / -016): read as the twin generator
      // reads an error case (allowNonCompiling), so the refusal is the rule's own
      const r = fix(src, { allowNonCompiling: true });
      expect(reasons(r)).toContain("engine-machine");
      expect(reasons(r)).toContain(needle);
      expect(r.output).toContain("< engine name=Flow for=Phase>".replace("< ", "<"));
      expect(r.output).toContain(": Flow = ");
      expect(fix(r.output, { allowNonCompiling: true }).output).toBe(r.output);
    });
  }

  // (c) one machine bound by 2+ cells: the graph is COPIED onto each (ruling:user-voice-scrml.md-S487-
  // shared-machine-copy-per-cell) — see §36 for the 3-cell and all-or-nothing cases
  test("(c) one machine bound by two cells: each cell gets its own copy of the graph, its own seed", () => {
    const out = clean(machine("  .Idle => .Busy", "<ph>: Flow = .Idle\n<qh>: Flow = .Busy\n", "<p>${@qh}</p>\n"));
    const graph = "    <Idle rule=.Busy/>\n    <Busy/>\n    <Done/>\n</>";
    expect(out).toContain(`<ph:Phase=.Idle single>\n${graph}`);
    expect(out).toContain(`<qh:Phase=.Busy single>\n${graph}`);
    expect(out).not.toContain("engine");
    expect(out).not.toContain("Flow");
  });

  test("REFUSED: a cell named like the machine's derived variable (impl#1: E-ENGINE-VAR-DUPLICATE)", () => {
    const r = fix(machine("  .Idle => .Busy", "<flow>: Flow = .Idle\n", "<p>${@flow}</p>\n"), { allowNonCompiling: true });
    expect(reasons(r)).toContain("E-ENGINE-VAR-DUPLICATE");
    expect(r.output).toContain("<flow>: Flow = .Idle");
  });

  test("REFUSED: a machine bound by no cell (a graph with no declaration to carry it)", () => {
    const r = fix(wrapP(`${phase3}< engine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n<p>x</p>`));
    expect(reasons(r)).toContain("bound by no cell");
    expect(r.output).toContain("<engine name=Flow for=Phase>");
  });

  test("REFUSED: a derived machine (§51.9 → typed locked `match`, not this rule) and extra opener attributes", () => {
    const r = fix(wrapP(`type L:enum = { Red, Green }\ntype M:enum = { Off, On }\n< engine name=Signal for=L>\n  .Red => .Green\n</>\n<sig>: Signal = .Red\n< engine name=Proj for=M derived=@sig>\n  .Red => .Off\n  .Green => .On\n</>\n<p>\${@sig}</p>`));
    expect(reasons(r)).toContain("derived=");
    // the source machine itself translates
    expect(r.output).toContain("<sig:L=.Red single>\n    <Red rule=.Green/>\n    <Green/>\n</>");
    expect(r.output).toContain("<engine name=Proj for=M derived=@sig>");
  });

  test("REFUSED: a struct-governed machine (§66.21 step (7) → the §66.13.5 invariant — not built in this rule)", () => {
    const r = fix(wrapP(`type Doc:struct = { a: int, b: int }\n< engine name=DocFlow for=Doc>\n  * => * given (self.b > self.a) [ord]\n</>\n<p>x</p>`));
    expect(reasons(r)).toContain("engine-machine");
    expect(reasons(r)).toContain("struct");
    expect(r.output).toContain("<engine name=DocFlow for=Doc>");
  });

  test("REFUSED: the machine's name is used beyond the engine and its one binding", () => {
    const r = fix(machine("  .Idle => .Busy", undefined, "function f(p: Flow) { return p }\n"));
    expect(reasons(r)).toContain("used elsewhere");
  });

  test("idempotent: fix twice == fix once (run 2 makes no edit)", () => {
    const src = machine("  .Idle => .Busy given (@n > 0)\n  .Busy => .Done", undefined, "<n> = 1\n");
    const r1 = fix(src);
    expect(reasons(r1)).not.toContain("engine-machine");
    const r2 = fix(r1.output);
    expect(r2.output).toBe(r1.output);
    expect(r2.applied.filter((a) => a.rule === "engine-machine")).toEqual([]);
  });
});

// S487 lane s487-fix-translator4 r1 — the #2280 S239 review. HIGH-1: a spread `...x` reads `x`, and a
// guard / effect that may hold a regex literal is refused (its quote hid a name). MED-1: a self rule
// with a guard, effect or binding is refused (§51.0.F.1 / §51.0.F.2 rule 5: under §66 a self-write is a
// no-op that evaluates no guard and fires no hook). LOW-1: a cell typed by an untranslated machine stays
// legacy whatever the rules. LOW-2 / LOW-3 / NIT: the surviving mutants (M7 M10 M11 M12 M13 M20 M27 M32)
// pinned. NIT-1: a CRLF file keeps CRLF.
describe("§36 S487 r1 — engine-machine: the #2280 review", () => {
  const phase3 = "type Phase:enum = { Idle, Busy, Done }\n";
  const reasons = (r) => r.blockers.map((b) => `${b.rule}: ${b.reason}`).join("\n");
  const machineSrc = (type, rules, cell, extra = "") => wrapP(`${type}< engine name=Flow for=Phase>\n${rules}\n</>\n${cell}${extra}<p>\${@ph}</p>`);
  const refused = (src, needle, opts = {}) => {
    const r = fix(src, { allowNonCompiling: true, ...opts });
    expect(reasons(r)).toContain("engine-machine");
    expect(reasons(r)).toContain(needle);
    expect(r.output).toContain("<engine name=Flow for=Phase>");
    expect(r.output).toMatch(/<ph>: Flow = /);
    expect(r.output).not.toContain("single>");
    expect(fix(r.output, { allowNonCompiling: true, ...opts }).output).toBe(r.output);
    return r;
  };

  // HIGH-1 — `...name` hid the read from every detector built on identMentions
  test("H1a: an opener binding that would shadow a name another rule's effect SPREADS is refused", () => {
    refused(machineSrc("type Phase:enum = { A(x: int), B, C }\nconst x = [7, 8]\n", "  .A(x) => .B given (x > 0)\n  .A => .C { @log = [...x] }", "<ph>: Flow = .A(1)\n", "<log> = 0\n"), "shadow");
  });
  test("H1b: an effect that spreads only a To binding is refused", () => {
    refused(machineSrc("type Phase:enum = { A, B(y: int) }\nconst y = [7, 8]\n", "  .A => .B(y) given (y > 0) { @log = [...y] }", "<ph>: Flow = .A\n", "<log> = 0\n"), "To-side binding");
  });
  test("H1 (a): an effect that spreads a From AND a To binding is refused as (a)", () => {
    refused(machineSrc("type Phase:enum = { A(x: int), B(y: int) }\n", "  .A(x) => .B(y) given (y > 0) { @log = [...x, ...y] }", "<ph>: Flow = .A(1)\n", "<log> = 0\n"), "(a)");
  });
  test("H1c: an effect that spreads `event` is refused as (b)", () => {
    refused(machineSrc(phase3, "  .Idle => .Busy { @log = JSON.stringify({...event}) }", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "(b)");
  });
  test("H1d: a guard or effect that may hold a regex literal is refused (a quote in it hid `event`)", () => {
    refused(machineSrc(phase3, "  .Idle => .Busy { @log = /\"/.test(\"q\") ? \"x\" : event.to }", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "regex literal");
    refused(machineSrc(phase3, "  .Idle => .Busy given (/'/ != event)", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "regex literal");
    refused(machineSrc(phase3, "  .Idle => .Busy { if (@log) /'/.test(event.to) }", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "regex literal");
  });
  test("H1d: a division is not a regex literal — the machine translates", () => {
    const out = clean(machineSrc(phase3, "  .Idle => .Busy given (@n / 2 > 1) { @n = (@n + 1) / 2 }", "<ph>: Flow = .Idle\n", "<n>: number = 4\n"));
    expect(out).toContain("<Idle rule=(.Busy given (@n / 2 > 1))>\n        <onTransition to=.Busy>${ @n = (@n + 1) / 2 }</>\n    </>");
  });

  // MED-1 — a self rule's guard / effect / binding has no §66 meaning (a self-write is a no-op)
  for (const [label, type, rules, cell] of [
    ["a guard", phase3, "  .Idle => .Idle given (@ok)\n  .Idle => .Busy", ".Idle"],
    ["an effect", phase3, "  .Idle => .Idle { @n = @n + 1 }\n  .Idle => .Busy", ".Idle"],
    ["a From binding group", "type Phase:enum = { A(x: int), B }\n", "  .A(x) => .A\n  .A => .B", ".A(1)"],
    ["a guard reached through alternation", phase3, "  .Idle | .Busy => .Done | .Idle given (@ok)", ".Idle"],
  ]) {
    test(`MED-1: a self rule with ${label} is refused by name`, () => {
      refused(machineSrc(type, rules, `<ph>: Flow = ${cell}\n`, "<ok> = false\n<n>: number = 0\n"), "self rule");
    });
  }
  test("MED-1: a bare self rule `.X => .X` translates (a self target is the §66 no-op it already is)", () => {
    const out = clean(machineSrc(phase3, "  .Idle => .Idle\n  .Idle => .Busy", "<ph>: Flow = .Idle\n"));
    expect(out).toContain("<ph:Phase=.Idle single>\n    <Idle rule=(.Idle | .Busy)/>\n    <Busy/>\n    <Done/>\n</>");
  });

  // LOW-1 — the bound cell is never typed by a machine name beside an untouched `<engine>`
  test("LOW-1: engine-machine not in the rules — the bound cell stays legacy beside the untouched machine", () => {
    const src = machineSrc(phase3, "  .Idle => .Busy", "<ph>: Flow = .Idle\n");
    const r = fix(src, { rules: NO_TERMINATORS.filter((x) => x !== "engine-machine") });
    expect(r.output).toContain("<ph>: Flow = .Idle");
    expect(r.output).not.toContain("<ph:Flow");
    expect(reasons(r)).toContain("bound to the machine `Flow`");
    // ... and with engine-machine on, the same file translates
    expect(clean(src)).toContain("<ph:Phase=.Idle single>");
  });
  test("LOW-1: a cell typed by a machine declared in another project file stays legacy", () => {
    const r = fix(wrapP(`${phase3}<ph>: Flow = .Idle\n<p>\${@ph}</p>`), { allowNonCompiling: true, auxSources: { "m.scrml": `${phase3}< engine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n` } });
    expect(r.output).toContain("<ph>: Flow = .Idle");
    expect(reasons(r)).toContain("bound to the machine `Flow`");
  });

  // LOW-2 (M20) — §51.3.2: a guard / label applies to every expanded pair
  test("LOW-2: a guarded, labelled alternation on BOTH sides carries the guard and label onto every target", () => {
    const type = "type Phase:enum = { A, B, C, D }\n";
    const out = clean(machineSrc(type, "  .A | .B => .C | .D given (@n > 0) [lab]", "<ph>: Flow = .A\n", "<n>: number = 1\n"));
    expect(out).toContain([
      "<ph:Phase=.A single>",
      "    <A rule=(.C given (@n > 0) [lab] | .D given (@n > 0) [lab])/>",
      "    <B rule=(.C given (@n > 0) [lab] | .D given (@n > 0) [lab])/>",
      "    <C/>",
      "    <D/>",
      "</>",
    ].join("\n"));
  });

  // LOW-3 (M12 M13) — the engine and its cell are rewritten together or not at all
  test("LOW-3: a machine at the root of a no-`<program>` file: entry → wrapped and translated; not an entry → both untouched", () => {
    const src = `${phase3}< engine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n<ph>: Flow = .Idle\n<p>\${@ph}</p>\n`;
    expect(clean(src)).toContain("<program reset=\"none\">\ntype Phase:enum = { Idle, Busy, Done }\n<ph:Phase=.Idle single>\n    <Idle rule=.Busy/>\n    <Busy/>\n    <Done/>\n</>\n");
    const r = fix(src, { entry: false });
    expect(r.output).toContain("<engine name=Flow for=Phase>");
    expect(r.output).toContain("<ph>: Flow = .Idle");
    expect(reasons(r)).toContain("root of a file with no `<program>`");
  });
  test("LOW-3: not an entry, the cell in a root `${}` — the engine's root refusal takes the cell with it", () => {
    const src = `${phase3}< engine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n\${ <ph>: Flow = .Idle }\n<p>\${@ph}</p>\n`;
    const r = fix(src, { entry: false });
    expect(r.output).toContain("<engine name=Flow for=Phase>");
    expect(r.output).toContain("${ <ph>: Flow = .Idle }");
    expect(reasons(r)).not.toContain("may not stand inside a `${}`");
  });
  test("LOW-3: the bound cell inside a `${}` whose unwrap is refused — the machine stays with it", () => {
    const seed = "    <n> = 1\n    function bump() { @n = @n + 10; }\n    bump();\n    <m> = @n * 2\n";
    const r = fix(wrapP(`${phase3}< engine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n\${\n    <ph>: Flow = .Idle\n${seed}}\n<p>\${@ph}\${@m}</p>`));
    expect(r.output).toContain("<engine name=Flow for=Phase>\n  .Idle => .Busy\n</>");
    expect(r.output).toContain("    <ph>: Flow = .Idle\n");
    expect(reasons(r)).toContain("its bound cell `@ph` stays legacy");
  });
  test("LOW-3: an `<engine>` the front end does not surface (inside a `${}`) — its cell stays legacy", () => {
    const r = fix(wrapP(`${phase3}\${\n< engine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n}\n<ph>: Flow = .Idle\n<p>\${@ph}</p>`), { allowNonCompiling: true });
    expect(r.output).toContain("<ph>: Flow = .Idle");
    expect(r.output).not.toContain("<ph:Flow");
  });

  // LOW-3 (M10 M11) and NIT (M7 M27 M32) — the untested refusals
  test("LOW-3 (c): a cell in another project file bound to the machine", () => {
    refused(machineSrc(phase3, "  .Idle => .Busy", "<ph>: Flow = .Idle\n"), "(c) a cell in another project file", { auxSources: { "o.scrml": "<qh>: Flow = .Idle\n<p>${@qh}</p>\n" } });
  });
  test("LOW-3: an exported machine (§66.14)", () => {
    const r = fix(wrapP(`${phase3}export <engine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n<ph>: Flow = .Idle\n<p>\${@ph}</p>`), { allowNonCompiling: true });
    expect(reasons(r)).toContain("exported machine");
    expect(r.output).toContain("export <engine name=Flow for=Phase>");
    expect(r.output).toContain("<ph>: Flow = .Idle");
  });
  test("NIT: a guard reading `event`; a binding on both sides; an empty guard", () => {
    refused(machineSrc(phase3, "  .Idle => .Busy given (event.to == 1)", "<ph>: Flow = .Idle\n"), "reads `event` — not in scope");
    refused(machineSrc("type Phase:enum = { A(x: int), B(x: int), C }\n", "  .A(x) => .C given (x > 0)\n  .A(x) => .B(x) given (x > 1)", "<ph>: Flow = .A(1)\n"), "on both sides");
    refused(machineSrc(phase3, "  .Idle => .Busy given ( )", "<ph>: Flow = .Idle\n"), "empty guard");
  });

  // M5 — a pair written twice
  test("NIT (M5): `.From => .To` written twice is refused (one target carries one guard)", () => {
    refused(machineSrc(phase3, "  .Idle => .Busy given (@a)\n  .Idle => .Busy given (@b)", "<ph>: Flow = .Idle\n", "<a> = true\n<b> = false\n"), "written twice");
  });

  // (c) copy-per-cell (ruling:user-voice-scrml.md-S487-shared-machine-copy-per-cell): every bound cell
  // gets an identical copy of the graph; all or nothing
  test("(c) three cells, different seeds: guards, labels, bindings and hooks copied identically onto each", () => {
    const type = "type Phase:enum = { A(x: int), B, C }\n";
    const out = clean(machineSrc(type, "  .A(x) => .B given (x > 0) [go] { @n = @n + 1 }\n  .B => .C", "<ph>: Flow = .A(1)\n<qh>: Flow = .B\n<rh>: Flow = .C\n", "<n>: number = 0\n<p>${@qh}${@rh}${@n}</p>\n"));
    const graph = [
      "    <A(x) rule=(.B given (x > 0) [go])>",
      "        <onTransition to=.B>${ @n = @n + 1 }</>",
      "    </>",
      "    <B rule=.C/>",
      "    <C/>",
      "</>",
    ].join("\n");
    // (the payload seed is parenthesized by rhs-decl, and its `let` / locked choice carried per cell)
    for (const [c, seed] of [["ph", "(.A(1))"], ["qh", ".B"], ["rh", ".C"]]) expect(out).toContain(`<${c}:Phase=${seed} single>\n${graph}`);
    expect(out).not.toContain("Flow");
    expect(out).not.toContain("<engine");
  });
  test("(c) all or nothing: one bound cell refused leaves the machine and EVERY cell untouched", () => {
    // @qh carries more than a seed (a `reset-on=` list) — not carried onto a `single` declaration
    for (const qh of ["<qh reset-on=[@ph]>: Flow = .Busy\n", "<flow>: Flow = .Busy\n"]) {
      const r = fix(machineSrc(phase3, "  .Idle => .Busy", `<ph>: Flow = .Idle\n${qh}`, `<p>\${@${qh.includes("flow") ? "flow" : "qh"}}</p>\n`), { allowNonCompiling: true });
      expect(reasons(r)).toContain("engine-machine");
      expect(r.output).toContain("<engine name=Flow for=Phase>");
      expect(r.output).toContain("<ph>: Flow = .Idle");
      expect(r.output).toContain(qh.trim());
      expect(r.output).not.toContain("single>");
    }
  });
  test("(c) all or nothing: one bound cell inside a `${}` whose unwrap is refused takes the machine and the other cell with it", () => {
    const seed = "    <n> = 1\n    function bump() { @n = @n + 10; }\n    bump();\n    <m> = @n * 2\n";
    const r = fix(wrapP(`${phase3}< engine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n<qh>: Flow = .Busy\n\${\n    <ph>: Flow = .Idle\n${seed}}\n<p>\${@ph}\${@qh}\${@m}</p>`));
    expect(r.output).toContain("<engine name=Flow for=Phase>\n  .Idle => .Busy\n</>");
    expect(r.output).toContain("<qh>: Flow = .Busy\n");
    expect(r.output).toContain("    <ph>: Flow = .Idle\n");
    expect(reasons(r)).toContain("withdrawn with it (all or nothing)");
  });
  test("(c) a cell in ANOTHER file bound to the machine stays refused", () => {
    refused(machineSrc(phase3, "  .Idle => .Busy", "<ph>: Flow = .Idle\n<qh>: Flow = .Busy\n", "<p>${@qh}</p>\n"), "(c) a cell in another project file", { auxSources: { "o.scrml": "<rh>: Flow = .Idle\n<p>${@rh}</p>\n" } });
  });

  // NIT-1 — CRLF
  test("NIT-1: a CRLF file keeps CRLF — no lone LF, no stray blank line; idempotent", () => {
    const src = machineSrc(phase3, "  .Idle => .Busy given (@n > 0)", "<ph>: Flow = .Idle\n", "<n>: number = 1\n").replace(/\n/g, "\r\n");
    const out = clean(src);
    expect(out).toContain("<ph:Phase=.Idle single>\r\n    <Idle rule=(.Busy given (@n > 0))/>\r\n    <Busy/>\r\n    <Done/>\r\n</>\r\n");
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
    expect(out).not.toContain("\r\n\r\n");
  });
});

// S487 lane s487-fix-translator4 r2 — the #2280 S239 re-review (r1). HIGH-R1: a template literal hid
// every later name from identMentions (a quote, `//` or `/*` in its text) — a guard or effect holding a
// backtick is refused by name. LOW-R1: a rewrite whose OUTPUT names an untranslated machine (an
// inferred `<r> = @ph` → `let <r:Flow=@ph/>`) is withdrawn. LOW-R2: a `\` outside a string (an
// identifier escape) is refused. NIT-R1: `<machine name=…>` is in the text scan. NIT-R3: a regex after
// a keyword is pinned.
describe("§36 S487 r2 — engine-machine: the #2280 re-review", () => {
  const phase3 = "type Phase:enum = { Idle, Busy, Done }\n";
  const tick = "`";
  const reasons = (r) => r.blockers.map((b) => `${b.rule}: ${b.reason}`).join("\n");
  const machineSrc = (type, rules, cell, extra = "") => wrapP(`${type}< engine name=Flow for=Phase>\n${rules}\n</>\n${cell}${extra}<p>\${@ph}</p>`);
  const refused = (src, needle, opts = {}) => {
    const r = fix(src, { allowNonCompiling: true, ...opts });
    expect(reasons(r)).toContain("engine-machine");
    expect(reasons(r)).toContain(needle);
    expect(r.output).toContain("<engine name=Flow for=Phase>");
    expect(r.output).toMatch(/<ph>: Flow = /);
    expect(r.output).not.toContain("single>");
    expect(fix(r.output, { allowNonCompiling: true, ...opts }).output).toBe(r.output);
    return r;
  };

  // HIGH-R1 — each vector × each refusal the template hid
  for (const [vec, pre] of [["a quote", "it's "], ["`//`", "http://x/"], ["`/*`", "a/*"]]) {
    const tpl = (inner) => `${tick}${pre}${inner}${tick}`;
    test(`HIGH-R1 (${vec} in a template): an effect reading only a To binding is refused`, () => {
      refused(machineSrc("type Phase:enum = { A, B(y: int) }\nconst y = 7\n", `  .A => .B(y) given (y > 0) { @log = ${tpl("${y}")} }`, "<ph>: Flow = .A\n", "<log> = \"a\"\n"), "template literal");
    });
    test(`HIGH-R1 (${vec} in a template): an effect reading \`event\` (b) is refused`, () => {
      refused(machineSrc(phase3, `  .Idle => .Busy { @log = ${tpl("${event.to}")} }`, "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "template literal");
    });
    test(`HIGH-R1 (${vec} in a template): a name the opener binding would shadow is refused`, () => {
      refused(machineSrc("type Phase:enum = { A(x: int), B, C }\nconst x = 7\n", `  .A(x) => .B given (x > 0)\n  .A => .C { @log = ${tpl("${x}")} }`, "<ph>: Flow = .A(1)\n", "<log> = \"a\"\n"), "template literal");
    });
    test(`HIGH-R1 (${vec} in a template): an effect reading both sides (a) is refused`, () => {
      refused(machineSrc("type Phase:enum = { A(x: int), B(y: int) }\n", `  .A(x) => .B(y) given (y > 0) { @log = ${tpl("${x}${y}")} }`, "<ph>: Flow = .A(1)\n", "<log> = \"a\"\n"), "template literal");
    });
  }
  test("HIGH-R1: a template literal in a GUARD is refused (it hid `event`)", () => {
    refused(machineSrc(phase3, `  .Idle => .Busy given (${tick}it's \${event}${tick} != "")`, "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "template literal");
  });
  test("HIGH-R1: a quote, `//` or `/*` in a plain string still translates (only the backtick refuses)", () => {
    const out = clean(machineSrc(phase3, "  .Idle => .Busy { @log = \"it's http://x/a/*\" }", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"));
    expect(out).toContain("<onTransition to=.Busy>${ @log = \"it's http://x/a/*\" }</>");
  });

  // LOW-R2 — an identifier escape
  test("LOW-R2: a `\\uXXXX` identifier escape (`\\u0065vent` is `event`) in an effect or guard is refused", () => {
    refused(machineSrc(phase3, "  .Idle => .Busy { @log = \\u0065vent.to }", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "outside a string");
    refused(machineSrc(phase3, "  .Idle => .Busy given (\\u0065vent != 1)", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "outside a string");
  });
  test("LOW-R2: a `\\` inside a string is no escape of a name — the machine translates", () => {
    const out = clean(machineSrc(phase3, "  .Idle => .Busy given (@log != \"a\\\\b\") { @log = 'c\\'d' }", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"));
    expect(out).toContain("<Idle rule=(.Busy given (@log != \"a\\\\b\"))>\n        <onTransition to=.Busy>${ @log = 'c\\'d' }</>");
  });

  // NIT-R3 — a regex after a keyword
  test("NIT-R3: a regex literal after `return` / `typeof` is refused (its quote hid `event`)", () => {
    refused(machineSrc(phase3, "  .Idle => .Busy { if (@log) return /\"/.test(event.to) }", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "regex literal");
    refused(machineSrc(phase3, "  .Idle => .Busy { @log = typeof /'/ ? event.to : 1 }", "<ph>: Flow = .Idle\n", "<log> = \"a\"\n"), "regex literal");
  });

  // LOW-R1 — an inferred machine-name type beside an untranslated machine
  const reader = (rules) => wrapP(`${phase3}< engine name=Flow for=Phase>\n${rules}\n</>\n<ph>: Flow = .Idle\n<r> = @ph\n<p>\${@ph}\${@r}</p>`);
  const readerLegacy = (r) => {
    expect(r.output).toContain("<ph>: Flow = .Idle\n<r> = @ph\n");
    expect(r.output).not.toMatch(/<\w+:Flow/);
    expect(reasons(r)).toContain("would name the machine `Flow`");
    expect(fix(r.output, { allowNonCompiling: true, ...(r.opts ?? {}) }).output).toBe(r.output);
  };
  test("LOW-R1: the machine refused BECAUSE of the reader — the reader stays legacy too", () => {
    const r = fix(reader("  .Idle => .Busy"), { allowNonCompiling: true });
    expect(reasons(r)).toContain("another rewritten declaration takes its type");
    expect(r.output).toContain("<engine name=Flow for=Phase>");
    readerLegacy(r);
  });
  test("LOW-R1: engine-machine not in the rules — the reader stays legacy", () => {
    const opts = { allowNonCompiling: true, rules: NO_TERMINATORS.filter((x) => x !== "engine-machine") };
    const r = fix(reader("  .Idle => .Busy"), opts);
    r.opts = opts;
    readerLegacy(r);
  });
  test("LOW-R1: the machine refused for another reason — the reader stays legacy", () => {
    // (an exported machine, §66.14 — refused before any cell is looked at)
    const r = fix(reader("  .Idle => .Busy").replace("< engine", "export < engine"), { allowNonCompiling: true });
    expect(reasons(r)).toContain("exported machine");
    expect(reasons(r)).not.toContain("another rewritten declaration takes its type");
    readerLegacy(r);
  });
  test("LOW-R1: a reader of a cell NOT bound to a machine is still rewritten", () => {
    const out = clean(wrapP(`${phase3}<ph>: Phase = .Idle\n<r> = @ph\n<p>\${@ph}\${@r}</p>`));
    expect(out).toMatch(/<r:Phase=@ph\/>/);
  });

  // NIT-R1 — the removed `<machine>` keyword is in the text scan
  test("NIT-R1: a `<machine name=Flow>` the front end does not surface keeps its cell legacy", () => {
    const r = fix(wrapP(`${phase3}<ph>: Flow = .Idle\n<p>\${@ph}</p>`), { allowNonCompiling: true, rules: NO_TERMINATORS.filter((x) => x !== "engine-machine"), auxSources: { "m.scrml": `\${\n<machine name=Flow for=Phase>\n  .Idle => .Busy\n</>\n}\n` } });
    expect(r.output).toContain("<ph>: Flow = .Idle");
    expect(r.output).not.toContain("<ph:Flow");
    expect(reasons(r)).toContain("bound to the machine `Flow`");
  });
});

describe("§37 S487 — the `scrml fix` help text names every rule fix-s66.js has", () => {
  const cliHelp = readFileSync(join(import.meta.dir, "../../src/cli.js"), "utf8");
  const fixBlock = cliHelp.slice(cliHelp.indexOf("Options (fix):"), cliHelp.indexOf("Options (promote):"));
  test("cli.js Options (fix) names every S66_RULES id (incl. engine-machine and the loop rules)", () => {
    expect(fixBlock.length).toBeGreaterThan(0);
    const missing = FIX_S66.S66_RULES.filter((r) => !new RegExp(`(?<![\\w-])${r}(?![\\w-])`).test(fixBlock));
    expect(missing).toEqual([]);
    expect(fixBlock).toMatch(/^ {2}--loop-interim\s/m); // its own option row, not only a mention
  });
  test("cli.js lists exactly IMPL1_SAFE_RULES as the defaults", () => {
    const m = /Default rules \(([^)]*)\)/.exec(fixBlock);
    expect(m).not.toBeNull();
    expect(m[1].split(",").map((s) => s.trim())).toEqual([...FIX_S66.IMPL1_SAFE_RULES]);
  });
  test("commands/fix.js header names every S66_DECL_RULES id and the loop rules (RULED_ONLY_RULES)", () => {
    const fixSrc = readFileSync(join(import.meta.dir, "../../src/commands/fix.js"), "utf8");
    const header = fixSrc.slice(0, fixSrc.indexOf("import "));
    expect(FIX_S66.S66_DECL_RULES.filter((r) => !header.includes(r))).toEqual([]);
    // and the S469 loop rules it now names (#2293 NIT-2: a header dropping `loop-while` survived)
    expect(FIX_S66.RULED_ONLY_RULES.filter((r) => !new RegExp(`(?<![\\w-])${r}(?![\\w-])`).test(header))).toEqual([]);
  });
});

// S488 (s488-fix-s66-rulings item A; ported from the s488-fix-s66-reads-spike `§S488 spike` instance
// test, its bootstrap-parser expectations replaced by the fail-closed HALF_MIGRATED refusal): a §66.6.1
// INSTANCE `<N a=@b/>` of a §66-declared `N` passes `@b` into a typed field — impl#1's tree holds a plain
// attribute, so s66ReadsNothing must not clear the project.
describe("§38 S488 — §66.6.1 instances of a §66-declared name (s66ReadsNothing)", () => {
  const HALF = "may already hold a §66 declaration";
  const reasons38 = (r) => r.blockers.map((b) => b.reason).join("\n");
  const STRUCT = `<card:struct>\n<a:int=0/>\n</card>`;

  test("§66.6.1: an INSTANCE's attribute is that field's initializer — `<card a=@b/>` in legacy markup refuses `b` (not `:number`)", () => {
    for (const inst of [`<card a=@b/>`, `<*card a=@b/>`, `<card a=@b></card>`, `<card a=(@b + 1)/>`, `<card a=b/>`, `<card a={@b}/>`, `<card a=[@b]/>`, "<card a=`${@b}`/>", `<card a=1>\${@b}</card>`]) {
      for (const allowNonCompiling of [false, true]) {
        const r = fix(wrapP(`<b> = 5\n${STRUCT}\n${inst}\n<p>\${@b}</p>`), { allowNonCompiling });
        expect([inst, reasons38(r)]).toEqual([inst, expect.stringContaining(HALF)]);
        expect(r.output).not.toContain("<b:number=");
        expect(r.output).toContain("<b> = 5");
      }
    }
    // the spike's second shape: a declaration that itself reads `@c` — refused on that already
    const r = fix(wrapP(`<b> = 5\n<c> = 1\n<card:struct>\n<a:int=@c/>\n</card>\n<card a=@b/>\n<p>\${@b}</p>`));
    expect(r.output).not.toContain("<b:number=");
  });

  test("an instance whose values read nothing (a literal, a flag, a string) still clears", () => {
    for (const inst of [`<card a=1/>`, `<card a="x" flag/>`, `<*card a=2/>`, `<card/>`, `<card a=1></card>`]) {
      const r = fix(wrapP(`<b> = 5\n${STRUCT}\n${inst}\n<p>\${@b}</p>`));
      expect([inst, reasons38(r)]).toEqual([inst, ""]);
      expect(r.output).toContain("<b:number=5/>");
    }
  });

  // S488 r1 HIGH-1: a body extent never EXCLUDES a name — elementEnd widens past a void element written
  // without `/>`, so a later top-level declaration read as a "field" had its instances go unread. Every
  // §66 opener's name (a field's included) is an instance name: a field-named element refuses (fail-closed).
  test("a field's name counts as an instance name too: an `<a href=@url>` beside `<a:int=0/>` in a struct body refuses (fail-closed)", () => {
    const r = fix(wrapP(`<b> = 5\n<url> = "/x"\n${STRUCT}\n<a href=@url>go</a>\n<p>\${@b}</p>`));
    expect(reasons38(r)).toContain(HALF);
    expect(r.output).not.toContain("<b:number=");
  });

  test("r1 HIGH-1: a void element without `/>` (or prose `a<b`, a comment holding `<x>`) in an earlier §66 body does not hide a later declaration's instance", () => {
    for (const mid of ["<br>", "<p>x<br>y</p>", '<input type="text">', "<p>a<b</p>", "<!-- <x> -->", "<br/>"]) {
      for (const allowNonCompiling of [false, true]) {
        const lib = wrapP(`<mode:string="a">\n${mid}\n</mode>\n<data:struct>\n<value:int=0/>\n</data>`);
        const r = fix(wrapP(`<b> = 5\n<data value=@b/>\n<p>\${@b}</p>`), { allowNonCompiling, auxSources: { "lib.scrml": lib } });
        expect([mid, allowNonCompiling, reasons38(r)]).toEqual([mid, allowNonCompiling, expect.stringContaining(HALF)]);
        expect(r.output).not.toContain("<b:number=");
        expect(r.output).toContain("<b> = 5");
      }
    }
  });

  // r1 LOW (review mutant M23): an instance in a file with NO §66 opener of its own reads `T.X` against no
  // enum — fail closed, even when that file declares `type T:enum` in code (only a §66 file's enums are read)
  test("an instance `<card a=T.X/>` in a legacy file with no §66 opener of its own refuses (a literal there still clears)", () => {
    const lib = { "lib.scrml": wrapP(`<card:struct>\n<a:int=0/>\n</card>`) };
    for (const pre of ["", "\${ type T:enum = { X, Y } }\n"]) {
      for (const allowNonCompiling of [false, true]) {
        const r = fix(wrapP(`${pre}<b> = 5\n<card a=T.X/>\n<p>\${@b}</p>`), { verify: false, allowNonCompiling, auxSources: lib });
        expect([pre, allowNonCompiling, reasons38(r)]).toEqual([pre, allowNonCompiling, expect.stringContaining(HALF)]);
        expect(r.output).not.toContain("<b:number=");
      }
    }
    const ok = fix(wrapP(`<b> = 5\n<card a=1/>\n<p>\${@b}</p>`), { verify: false, auxSources: lib });
    expect(reasons38(ok)).toBe("");
    expect(ok.output).toContain("<b:number=5/>");
  });

  // S488 r1 HIGH-3: an instance under ANOTHER name — an import alias, a namespace member, a re-export
  // alias — passes its values into the typed field just the same (the review's pa.mjs / pb.mjs shapes).
  test("r1 HIGH-3: an aliased / namespaced / re-exported instance (`<tile a=@b/>`, `<data …>`, `<m.card …>`) refuses `b`, in twin mode too", () => {
    const LIB = `export <card:struct>\n<a:int=0/>\n</card>\n`;
    const cases = [
      [`import { card as tile } from './lib.scrml'\n<b> = 5\n<tile a=@b/>\n<p>\${@b}</p>`, {}],
      [`import { card as data } from './lib.scrml'\n<b> = 5\n<data a=@b/>\n<p>\${@b}</p>`, {}],
      [`\${ import { card as tile } from './lib.scrml' }\n<b> = 5\n<tile a=@b/>\n<p>\${@b}</p>`, {}],
      [`import { card as tile } from './lib.scrml'\n<b> = 5\n<tile a=1>\${@b}</tile>\n<p>\${@b}</p>`, {}],
      [`import * as m from './lib.scrml'\n<b> = 5\n<m.card a=@b/>\n<p>\${@b}</p>`, {}],
      [`import * as m from './lib.scrml'\n<b> = 5\n<*m.card a=@b/>\n<p>\${@b}</p>`, {}],
      [`import { tile } from './re.scrml'\n<b> = 5\n<tile a=@b/>\n<p>\${@b}</p>`, { "re.scrml": "${ export { card as tile } from './lib.scrml' }\n" }],
    ];
    for (const [body, more] of cases) {
      for (const allowNonCompiling of [false, true]) {
        const r = fix(wrapP(body), { allowNonCompiling, auxSources: { "lib.scrml": LIB, ...more } });
        expect([body, allowNonCompiling, r.blockers.length > 0]).toEqual([body, allowNonCompiling, true]);
        expect([body, r.output]).toEqual([body, expect.not.stringContaining("<b:number=")]);
        expect(r.output).toContain("<b> = 5");
      }
    }
    // the aliases' own reason is the half-migrated refusal
    const r = fix(wrapP(cases[0][0]), { auxSources: { "lib.scrml": LIB } });
    expect(reasons38(r)).toContain(HALF);
  });

  test("r1 HIGH-1 through the CLI: `scrml fix --s66 --dry-run` on the review's cli-void (`<br>`) and cli-void-ctl (`<br/>`) projects never writes `b` as `:number`", () => {
    for (const br of ["<br>", "<br/>"]) {
      const dir = mkdtempSync(join(tmpdir(), "scrml-fix-"));
      try {
        writeFileSync(join(dir, "app.scrml"), `<program>\n<b> = 5\n<data value=@b/>\n<p>\${@b}</p>\n</program>\n`);
        writeFileSync(join(dir, "lib.scrml"), `<program>\n<mode:string="a">\n${br}\n</mode>\n<data:struct>\n<value:int=0/>\n</data>\n</program>\n`);
        const o = { out: [], err: [] };
        const code = runFixCommand([dir, "--s66", "--dry-run"], { out: (x) => o.out.push(x), err: (x) => o.err.push(x) });
        expect(code).toBe(3); // lib.scrml (a §66 file) does not compile on impl#1 — refused; app.scrml is still read
        const all = [...o.out, ...o.err].join("\n");
        expect([br, all]).toEqual([br, expect.stringContaining("app.scrml:2 rhs-decl: untyped `int`-valued cell")]);
        expect(all).not.toContain("<b:number=");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  test("an instance in ANOTHER project file (the declaration in this one) refuses too", () => {
    const r = fix(wrapP(`<b> = 5\n${STRUCT}\n<p>\${@b}</p>`), { auxSources: { "other.scrml": `<program>\n<card a=@q/>\n</program>\n` } });
    expect(reasons38(r)).toContain(HALF);
    expect(r.output).not.toContain("<b:number=");
  });

  test("the declaration in another file, the instance in this legacy one (the CLI-reachable shape: an HTML-named struct)", () => {
    const r = fix(wrapP(`<b> = 5\n<data value=@b/>\n<p>\${@b}</p>`), { auxSources: { "lib.scrml": `<data:struct>\n<value:int=0/>\n</data>\n` } });
    expect(reasons38(r)).toContain(HALF);
    expect(r.output).not.toContain("<b:number=");
  });
});

// S488 Q3 (ruling:user-voice-scrml.md-S488-s487-qs-your-recs): "names a CALLER supplies (parameters, lambda
// parameters, component props) are legal; names a BODY introduces (let/const/lin, nested functions, …) are
// E-NAME-COLLIDES-STATE". `catch` parameters stay undecided.
describe("§38b S488 Q3 — a function nested in a body, named like a cell: E-NAME-COLLIDES-STATE; a parameter stays legal", () => {
  const reasonsB = (r) => r.blockers.map((b) => b.reason).join("\n");
  const COLLIDES = "E-NAME-COLLIDES-STATE";

  test("a `function` / `fn` nested in a function body — refused by name, in twin mode too (impl#1 compiles it)", () => {
    for (const inner of ["function v() { return 2 }", "fn v() { return 2 }"]) {
      for (const allowNonCompiling of [false, true]) {
        const r = fix(wrapP(`<v> = 1\n\${\n  function f() {\n    ${inner}\n    return v()\n  }\n}\n<p>\${@v}\${f()}</p>`), { allowNonCompiling });
        expect([inner, reasonsB(r)]).toEqual([inner, expect.stringContaining(COLLIDES)]);
        expect(reasonsB(r)).toContain("a function nested in a function / engine / component body");
        expect(reasonsB(r)).not.toContain("no ruling decides it");
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  test("a `function` nested in a body impl#1 holds as text (a lambda's block body) — refused by name", () => {
    const r = fix(wrapP(`<v> = 1\n\${\n  const g = (x) => { function v() { return x } ; return v() }\n}\n<p>\${@v}\${g(2)}</p>`));
    expect(reasonsB(r)).toContain(COLLIDES);
    expect(reasonsB(r)).toContain("a function nested in a body impl#1 holds as text");
    expect(r.output).toContain("<v> = 1");
  });

  // r1 LOW (review mutant M7): the `fn` keyword is read in a text-held body too, not only `function`
  test("an `fn v()` nested in a body impl#1 holds as text (a lambda's block body, a handler) — refused by name", () => {
    for (const body of [
      `\${\n  const g = (x) => { fn v() { return x } ; return v() }\n}\n<p>\${@v}\${g(2)}</p>`,
      `<button onclick=\${() => { fn v() { return 1 }; v() }}>x</button>\n<p>\${@v}</p>`,
    ]) {
      for (const allowNonCompiling of [false, true]) {
        const r = fix(wrapP(`<v> = 1\n${body}`), { verify: false, allowNonCompiling });
        expect([body, allowNonCompiling, reasonsB(r)]).toEqual([body, allowNonCompiling, expect.stringContaining("a function nested in a body impl#1 holds as text")]);
        expect(reasonsB(r)).toContain(COLLIDES);
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  test("r1 item 5: a `function` / `fn` declared in a file-level block (outside every function) is a decided local clash, in twin mode too", () => {
    for (const inner of ["function v() { return 2 }", "fn v() { return 2 }"]) {
      for (const allowNonCompiling of [false, true]) {
        const r = fix(wrapP(`<v> = 1\n\${ if (true) { ${inner} } }\n<p>\${@v}</p>`), { verify: false, allowNonCompiling });
        expect([inner, allowNonCompiling, reasonsB(r)]).toEqual([inner, allowNonCompiling, expect.stringContaining(COLLIDES)]);
        expect(reasonsB(r)).not.toContain("no ruling decides it");
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  test("a PARAMETER (a function's, a lambda's) named like a cell is legal — no blocker; a nested function of another name neither", () => {
    for (const pre of ["function f(v) { return v + 1 }", "const g = (v) => v + 1", "function f() { function w() { return 2 } return w() }"]) {
      const r = fix(wrapP(`<v> = 1\n\${\n  ${pre}\n}\n<p>\${@v}</p>`));
      expect([pre, reasonsB(r)]).toEqual([pre, ""]);
      expect(r.output).toContain("<v:number=1/>");
    }
  });

  test("a `catch` parameter stays undecided (refused, named so) — the reason no longer calls parameters OPEN", () => {
    const r = fix(wrapP(`<v> = 1\n\${\n  function f() {\n    try { return 1 } catch (v) { return 2 }\n  }\n}\n<p>\${@v}\${f()}</p>`), { verify: false });
    expect(reasonsB(r)).toContain("a `catch` parameter: no ruling decides it");
    expect(reasonsB(r)).toContain("a `catch` binding is neither");
    expect(reasonsB(r)).not.toContain("⚑ OPEN for a parameter");
    expect(reasonsB(r)).not.toContain("block-local `function`");
    expect(r.output).toContain("<v> = 1");
  });
});

// S488 Q6 (ruling:user-voice-scrml.md-S488-s487-qs-your-recs, owner-delegated): "a nested `<program>` is its
// own name scope for E-NAME-COLLIDES-STATE and E-SCOPE-010" — a name check against a cell considers only
// the innermost enclosing `<program>`.
describe("§38c S488 Q6 — a nested `<program>` is its own name scope", () => {
  const reasonsC = (r) => r.blockers.map((b) => b.reason).join("\n");
  const COLLIDES = "E-NAME-COLLIDES-STATE";

  test("a local inside a nested `<program>` (a node, or text-held) is not checked against the OUTER program's cell", () => {
    for (const body of ["function f() { const v = 2; return v }", "const g = (x) => { const v = x; return v }", "function f() { function v() { return 1 } return v() }"]) {
      const r = fix(`<program>\n<program name="w">\n\${\n  ${body}\n}\n</>\n<v> = 1\n<p>\${@v}</p>\n</program>\n`, { verify: false });
      expect([body, reasonsC(r)]).toEqual([body, ""]);
      expect(r.output).toContain("<v:number=1/>");
    }
  });

  test("a local in the SAME program scope still collides (the outer program, and the file root without one)", () => {
    let r = fix(`<program>\n<v> = 1\n\${\n  function f() { const v = 2; return v }\n}\n<program name="w">\n<p>x</p>\n</>\n<p>\${@v}</p>\n</program>\n`, { verify: false });
    expect(reasonsC(r)).toContain(COLLIDES);
    expect(r.output).toContain("<v> = 1");
    r = fix(`<v> = 1\n\${\n  function f() { const v = 2; return v }\n}\n<p>\${@v}</p>\n`, { verify: false });
    expect(reasonsC(r)).toContain(COLLIDES);
  });

  // S488 r1 HIGH-2: only a `<program>` NESTED in another opens a scope — the outermost `<program>` is the
  // file's own, one scope with the file root (the review's pf.mjs / pg.mjs / cli-outside shapes).
  test("r1 HIGH-2: a root cell beside a duplicate / import / `const` / local / `<each as v>` / nested function inside the OUTERMOST `<program>` still refuses", () => {
    const DUP = "at file scope";
    const cases = [
      [`<v> = 1\n<program>\n<v> = 2\n<p>\${@v}</p>\n</program>\n`, DUP, {}],
      [`<v> = "a"\n<program>\n<v> = "b"\n<p>\${@v}</p>\n</program>\n`, DUP, {}],
      [`<v> = 1\n<program>\n\${ import { v } from './lib.scrml' }\n<p>\${@v}</p>\n</program>\n`, DUP, { "lib.scrml": "${ export const v = 3 }\n" }],
      [`<v> = "a"\n<program>\n\${ import { v } from './lib.scrml' }\n<p>\${@v}</p>\n</program>\n`, DUP, { "lib.scrml": "${ export const v = 3 }\n" }],
      [`<v> = 1\n<program>\n\${ const v = 3 }\n<p>\${@v}</p>\n</program>\n`, DUP, {}],
      [`<v> = "a"\n<program>\n\${ const v = "c" }\n<p>\${@v}</p>\n</program>\n`, DUP, {}],
      [`\${ const v = 3 }\n<program>\n<v> = 1\n<p>\${@v}</p>\n</program>\n`, DUP, {}],
      // (twin mode carries this one: impl#1 rejects the function-local `const v` itself — S487-twin-error-carry)
      [`<v> = 1\n<program>\n\${ function f() { const v = 2; return v } }\n<p>\${@v}\${f()}</p>\n</program>\n`, COLLIDES, {}, [false]],
      [`<v> = 1\n<program>\n<xs> = [1]\n<each in=@xs as v>\n<p>\${v}</p>\n</each>\n<p>\${@v}</p>\n</program>\n`, COLLIDES, {}],
      [`<v> = 1\n<program>\n\${ function f() { function v() { return 2 } return v() } }\n<p>\${@v}\${f()}</p>\n</program>\n`, COLLIDES, {}],
    ];
    for (const [src, want, auxSources, modes = [false, true]] of cases) {
      for (const allowNonCompiling of modes) {
        const r = fix(src, { verify: false, allowNonCompiling, auxSources });
        expect([src, allowNonCompiling, reasonsC(r)]).toEqual([src, allowNonCompiling, expect.stringContaining(want)]);
        expect(r.output).not.toMatch(/<v[:=][^>]*\/>/);
      }
    }
  });

  test("r1 HIGH-2 through the CLI: the review's cli-outside project (root cell, import inside the `<program>`) is not rewritten", () => {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-"));
    try {
      const app = `<v> = 1\n<program>\n\${ import { v } from './lib.scrml' }\n<p>\${@v}</p>\n</program>\n`;
      writeFileSync(join(dir, "app.scrml"), app);
      writeFileSync(join(dir, "lib.scrml"), "${ export const v = 3 }\n");
      const o = { out: [], err: [] };
      runFixCommand([dir, "--s66", "--dry-run"], { out: (x) => o.out.push(x), err: (x) => o.err.push(x) });
      const all = [...o.out, ...o.err].join("\n");
      expect(all).toContain("2 declarations of `v` at file scope");
      expect(all).not.toContain("<v:number=");
      expect(readFileSync(join(dir, "app.scrml"), "utf8")).toBe(app);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // r1 LOW (review mutant M24): duplicates are reported per scope — a duplicate in the outer scope does
  // not swallow a nested `<program>`'s own declaration of the name (it is still read, and reported for itself)
  test("a duplicate in one scope does not swallow a same-named declaration in a nested `<program>`", () => {
    const r = fix(`<program>\n<v> = 1\n<v> = 2\n<p>\${@v}</p>\n<program name="w">\n<v> = "x"\n<p>\${@v}</p>\n</>\n</program>\n`, { verify: false });
    const dup = r.blockers.filter((b) => b.reason.includes("declarations of `v` at file scope"));
    expect(dup.map((b) => b.line)).toEqual([2]);
    expect(dup[0].reason).toContain("(lines 2, 3)");
    expect(r.blockers.some((b) => b.line === 6)).toBe(true); // the nested one: reported on its own line
  });

  test("examples/13-worker.scrml: the worker's `const result` no longer blocks the parent's `result` cell (its other blockers stay)", () => {
    const ex = join(import.meta.dir, "../../../examples/13-worker.scrml");
    const r = fixS66(readFileSync(ex, "utf8"), { filePath: ex, rules: NO_TERMINATORS });
    expect(reasonsC(r)).not.toContain(COLLIDES);
    expect(reasonsC(r)).not.toContain("beside a local of its name");
    expect(r.blockers.length).toBeGreaterThan(0);
    expect(r.output).toContain("<result>  = { count: 0, limit: 0, primes: [] }");
  });
});

// S488 `<each as=v>` (ruling:user-voice-scrml.md-S488-s487-qs-your-recs, owner-delegated): "an explicit `as`
// name named like a cell in scope is E-NAME-COLLIDES-STATE" (§17.7.3 "the bound `name` is a local
// identifier per §6.1"). Never the minted `item` when no `as` is written.
describe("§38d S488 — an explicit `<each … as v>` name named like a cell: E-NAME-COLLIDES-STATE", () => {
  const reasonsD = (r) => r.blockers.map((b) => b.reason).join("\n");
  const COLLIDES = "E-NAME-COLLIDES-STATE";

  test("`as v`, `as=v` (impl#1 drops it — read from the opener text), `as (k, v)` — refused by name, in twin mode too", () => {
    for (const as of ["as v", "as=v", "as (k, v)"]) {
      for (const allowNonCompiling of [false, true]) {
        const r = fix(wrapP(`<v> = 1\n<xs> = [1, 2]\n<ul>\n<each in=@xs ${as}>\n<li>x</li>\n</each>\n</ul>\n<p>\${@v}</p>`), { verify: false, allowNonCompiling });
        expect([as, reasonsD(r)]).toEqual([as, expect.stringContaining(COLLIDES)]);
        expect(reasonsD(r)).toContain("an `<each … as>` name");
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  test("a lifted `<each … as v>` (markup origin) in a function body — refused by name", () => {
    const r = fix(wrapP(`<v> = 1\n<xs> = [1, 2]\n\${ function f() { lift <ul><each in=@xs as v><li>x</li></each></ul> } }\n<p>\${@v}</p>`), { verify: false });
    expect(reasonsD(r)).toContain(COLLIDES);
    expect(reasonsD(r)).toContain("an `<each … as>` name");
  });

  test("no `as` written — the minted `item` is never a local: a cell `item` is not refused for it; an `as` of another name neither", () => {
    for (const as of ["", "as w"]) {
      const r = fix(wrapP(`<item> = 1\n<xs> = [1, 2]\n<ul>\n<each in=@xs ${as}>\n<li>x</li>\n</each>\n</ul>\n<p>\${@item}</p>`), { verify: false });
      expect([as, reasonsD(r)]).toEqual([as, ""]);
      expect(r.output).toContain("<item:number=1/>");
    }
  });

  test("an `<each … as v>` inside a nested `<program>` is not checked against the outer program's cell (S488 Q6)", () => {
    const r = fix(`<program>\n<program name="w">\n<xs> = [1]\n<ul>\n<each in=@xs as v>\n<li>x</li>\n</each>\n</ul>\n</>\n<v> = 1\n<p>\${@v}</p>\n</program>\n`, { verify: false });
    expect(reasonsD(r)).not.toContain(COLLIDES);
  });
});

// S488 r2 (PR #2320 re-review r1 → PA decisions): the review's q2 / q6 probe shapes, plain + twin mode.
describe("§38e S488 r2 — whitespace openers, `use` bindings, block-local `type`", () => {
  const HALF = "may already hold a §66 declaration";
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const P = (b) => `<program>\n${b}\n</program>\n`;
  const opts = (allowNonCompiling, auxSources = {}) => ({ filePath: "/x/app.scrml", allowNonCompiling, auxSources });

  // MED-1: SPEC §4.3 / §4.12 — whitespace after `<` (or `<*`) does not change how an opener classifies, so
  // the deprecated whitespace opener `< card:struct>` declares `card`, and `< card a=@b/>` / `<\ncard …/>`
  // is an instance of it. `<card :struct>` (a space before the `:`) stays a use (§66.2 O52).
  test("MED-1 (q2 2a/2b/2c): a whitespace opener — in the declaration or the instance — refuses `b`, never `:number`", () => {
    const cases = [
      ["2a", `<b> = 5\n< card:struct>\n<a:int=0/>\n</card>\n<card a=@b/>\n<p>\${@b}</p>`],
      ["2b", `<b> = 5\n<card:struct>\n<a:int=0/>\n</card>\n< card a=@b/>\n<p>\${@b}</p>`],
      ["2c", `<b> = 5\n<card:struct>\n<a:int=0/>\n</card>\n<\ncard a=@b/>\n<p>\${@b}</p>`],
      ["2a tab", `<b> = 5\n<\tcard:struct>\n<a:int=0/>\n</card>\n<card a=@b/>\n<p>\${@b}</p>`],
      ["2b star", `<b> = 5\n<card:struct>\n<a:int=0/>\n</card>\n<* card a=@b/>\n<p>\${@b}</p>`],
    ];
    for (const [label, body] of cases) {
      for (const twin of [false, true]) {
        const r = fixS66(P(body), { rules: NO_TERMINATORS, ...opts(twin) });
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HALF)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<b:number=")]);
        expect(r.output).toContain("<b> = 5");
      }
    }
  });

  test("MED-1: hasS66Opener counts `< c:` / `<\\tc=` / `<\\nc:` / `<* c=`; `<card :struct>` (space before `:`) is still a use", () => {
    for (const t of ["< card:struct>", "<\tc:int=@b/>", "<\ncard:struct>", "< c=@b/>", "<* c=@b/>", "<*\nc:int=1/>"]) {
      expect([t, hasS66Opener(t)]).toEqual([t, true]);
    }
    for (const t of ["<card :struct>", "< card :struct>", "a < b ? c : d", "< db src=\"t.db\">"]) {
      expect([t, hasS66Opener(t)]).toEqual([t, false]);
    }
  });

  // MED-2: §41.2 `use ns:x { A, B as C }` binds each listed name locally — any may name a §66 declaration,
  // so each is an instance name (tree + raw text, a list split over lines). A BARE `use ns:x` binds names
  // nothing can know: any non-HTML tag holding a read then refuses (fail closed).
  test("MED-2 (q2 2d/2e): a `use vendor:x { card }` / `use scrml:ui { card }` / multi-line `{ …, card as tile }` instance refuses `b`", () => {
    const cases = [
      ["2d", `use vendor:x { card }\n<b> = 5\n<mode:string="a"/>\n<card a=@b/>\n<p>\${@b}</p>`],
      ["2e", `use scrml:ui { card }\n<b> = 5\n<mode:string="a"/>\n<card a=@b/>\n<p>\${@b}</p>`],
      ["multi-line alias", `use scrml:ui {\n  Button,\n  card as tile\n}\n<b> = 5\n<mode:string="a"/>\n<tile a=@b/>\n<p>\${@b}</p>`],
      ["in logic", `\${ use vendor:x { card } }\n<b> = 5\n<mode:string="a"/>\n<card a=@b/>\n<p>\${@b}</p>`],
    ];
    for (const [label, body] of cases) {
      for (const twin of [false, true]) {
        const r = fixS66(P(body), { rules: NO_TERMINATORS, ...opts(twin) });
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HALF)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<b:number=")]);
        expect(r.output).toContain("<b> = 5");
      }
    }
  });

  test("MED-2: a BARE `use scrml:ui` (no list) refuses when a non-HTML tag holds a read; with none it still converts (control)", () => {
    for (const [label, inst] of [["attr", `<Widget a=@b/>`], ["body", `<Widget>\${@b}</Widget>`], ["lower", `<card a=(@b)/>`], ["star", `<*card a=@b/>`]]) {
      for (const twin of [false, true]) {
        const r = fixS66(P(`use scrml:ui\n<b> = 5\n<mode:string="a"/>\n${inst}\n<p>\${@b}</p>`), { rules: NO_TERMINATORS, ...opts(twin) });
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HALF)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<b:number=")]);
      }
    }
    // control: the same bare `use`, every non-HTML tag reading nothing (HTML tags and the `program` root
    // holding reads are not instances)
    for (const twin of [false, true]) {
      const r = fixS66(P(`use scrml:ui\n<b> = 5\n<mode:string="a"/>\n<Widget a=1/>\n<p>\${@b}</p>`), { rules: NO_TERMINATORS, ...opts(twin) });
      expect([twin, reasons(r)]).toEqual([twin, ""]);
      expect(r.output).toContain("<b:number=5/>");
    }
  });

  // LOW-1 (accepted, fail-closed): an import / field named like an HTML element makes that element's every
  // use an instance name — `<label>${@b}</label>` beside `import { label }` refuses `b`. Over-refusal by design.
  test("LOW-1 (q2 2i, accepted over-refusal): an HTML-named import `label` refuses `b` read in `<label>`", () => {
    for (const twin of [false, true]) {
      const r = fixS66(P(`import { label } from './l.scrml'\n<b> = 5\n<mode:string="a"/>\n<label>\${@b}</label>`), { rules: NO_TERMINATORS, ...opts(twin, { "/x/l.scrml": "export const label = 1\n" }) });
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(HALF)]);
      expect(r.output).toContain("<b> = 5");
    }
  });

  // LOW-2: impl#1 holds a block-local `type v:…` as a `bare-expr` / escape-hatch string, never a `type-decl`,
  // so the "undecided — refused" path never saw it and `v` was written `:number`. Now refused with the
  // undecided text, every mode. A file-scope `type v` stays E-SCOPE-010.
  test("LOW-2 (q6): a `type v:…` in an `if` block / function body / bare block / lambda body beside cell `v` is refused undecided", () => {
    const cases = [
      ["T1 if", `\${ if (true) { type v:enum = { A, B } } }`],
      ["T2 fn", `\${ function f() { type v:enum = { A, B }; return 1 } }`],
      ["T3 bare", `\${ { type v:enum = { A, B } } }`],
      ["T5 struct", `\${ if (true) { type v:struct = { a: number } } }`],
      ["lambda", `\${ const f = () => { type v:enum = { A, B }; return 1 } }`],
    ];
    for (const [label, tail] of cases) {
      for (const twin of [false, true]) {
        const r = fixS66(P(`<v> = 1\n<p>\${@v}</p>\n${tail}`), { rules: NO_TERMINATORS, ...opts(twin) });
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining("a `type` declared in a block: no ruling decides it (§7.6 does not decide a block-local `type`) — refused rather than rewritten by guess")]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect(r.output).toContain("<v> = 1");
      }
    }
    // control: a file-scope `type v` is §7.6's E-SCOPE-010, as before
    for (const twin of [false, true]) {
      const r = fixS66(P(`<v> = 1\n<p>\${@v}</p>\n\${ type v:enum = { A, B } }`), { rules: NO_TERMINATORS, ...opts(twin) });
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining("E-SCOPE-010")]);
      expect(reasons(r)).not.toContain("a `type` declared in a block");
    }
  });
});

describe("§38f S488 r3 — relative / quoted `use` specifiers, the tree `use` reader, body-held locals", () => {
  const HALF = "may already hold a §66 declaration";
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const P = (b) => `<program>\n${b}\n</program>\n`;
  const M = `<mode:string="a"/>\n`;
  const opts = (allowNonCompiling, auxSources = {}) => ({ filePath: "/x/app.scrml", allowNonCompiling, auxSources });

  // MED-1: a §41.2 `use` specifier is `ns:path`, a relative `./x` / `../x` or a quoted string — each binds
  // its listed names (instance names); a bare one (no list) fails closed like a bare `use vendor:x`.
  test("MED-1 (q11 R9/R11): `use ./lib.scrml { card }` / `{ tile }` / `../` / quoted — before or inside <program> — refuses `b`", () => {
    const LIB = { "/x/lib.scrml": `export <card:struct>\n<a:int=0/>\n</card>\n` };
    const cases = [
      ["R9 before", `use ./lib.scrml { card }\n` + P(`<b> = 5\n${M}<card a=@b/>\n<p>\${@b}</p>`), {}],
      ["R9' before + lib", `use ./lib.scrml { card }\n` + P(`<b> = 5\n<card a=@b/>\n<p>\${@b}</p>`), LIB],
      ["R11 before, tile", `use ./lib.scrml { tile }\n` + P(`<b> = 5\n${M}<tile a=@b/>\n<p>\${@b}</p>`), {}],
      ["../ before", `use ../x/lib.scrml { card }\n` + P(`<b> = 5\n${M}<card a=@b/>\n<p>\${@b}</p>`), {}],
      ["dq before", `use "vendor:x" { card }\n` + P(`<b> = 5\n${M}<card a=@b/>\n<p>\${@b}</p>`), {}],
      ["sq before", `use './lib.scrml' { card }\n` + P(`<b> = 5\n${M}<card a=@b/>\n<p>\${@b}</p>`), {}],
      ["./ inside", P(`use ./lib.scrml { card }\n<b> = 5\n${M}<card a=@b/>\n<p>\${@b}</p>`), {}],
      ["ns: space", `use vendor: x { card }\n` + P(`<b> = 5\n${M}<card a=@b/>\n<p>\${@b}</p>`), {}],
    ];
    for (const [label, src, aux] of cases) {
      for (const twin of [false, true]) {
        const r = fixS66(src, { rules: NO_TERMINATORS, ...opts(twin, aux) });
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HALF)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<b:number=")]);
        expect(r.output).toContain("<b> = 5");
      }
    }
  });

  test("MED-1: a BARE `use ./x` / `use \"x\"` (no list) fails closed — a non-HTML tag holding a read refuses `b`", () => {
    for (const [label, use] of [["./", `use ./x.scrml`], ["../", `use ../x.scrml`], ["quoted", `use "vendor:x"`]]) {
      for (const where of ["before", "inside"]) {
        const body = `<b> = 5\n${M}<Widget a=@b/>\n<p>\${@b}</p>`;
        const src = where === "before" ? `${use}\n` + P(body) : P(`${use}\n${body}`);
        for (const twin of [false, true]) {
          const r = fixS66(src, { rules: NO_TERMINATORS, ...opts(twin) });
          // (impl#1 may read the `use` line on into the next one inside <program> — any refusal is the point)
          expect([label, where, twin, reasons(r)]).toEqual([label, where, twin, expect.stringMatching(/may already hold a §66 declaration|did not surface as a declaration/)]);
          expect([label, where, twin, r.output]).toEqual([label, where, twin, expect.not.stringContaining("<b:number=")]);
          expect(r.output).toContain("<b> = 5");
        }
      }
    }
  });

  test("MED-1: the relative-`use` text reader binds names from text alone (useBindings, no front end)", () => {
    const ub = (s) => { const r = useBindings("/x/none.scrml", s, ""); return [[...r.names].sort(), r.bare]; };
    expect(ub(`use ./lib.scrml { card, a as tile }`)).toEqual([["a", "card", "tile"], false]);
    expect(ub(`use ../lib.scrml {card}`)).toEqual([["card"], false]);
    expect(ub(`use "scrml:ui" { card }`)).toEqual([["card"], false]);
    expect(ub(`use 'x' {\n card,\n}`)).toEqual([["card"], false]);
    expect(ub(`use ./lib.scrml\n<program></program>`)).toEqual([[], true]);
    expect(ub(`use "x"`)).toEqual([[], true]);
    // prose that is no `use` declaration: nothing read
    expect(ub(`<p>we use it</p>`)).toEqual([[], false]);
  });

  // #2320 re-review r3 LOW-3 (mutant M9): IMPORT_TEXT — "could this file's text hold an import / `use`?",
  // asked of a file whose only unresolved reading is a front-end error — reads every §41.2 specifier form:
  // `ns:path` (a space before the `:` too), a relative `./x` / `../x`, a quoted string. A hit makes the uses
  // unknown, so the cell is refused; prose `we use it` is no hit (control).
  test("r3 LOW-3 (M9): a front-end-error file whose text holds `use ./x` / `../x` / a quoted / `ns :` specifier refuses its cell; `we use it` does not", () => {
    const src = (u) => P(`<page route="/">\n    <x> = 5\n<p>\${@x}</p>\n<p>${u}</p>\n</page>`);
    // `use vendor :x` / `use vendor : x` — a space BEFORE the `:` (#2325 r1 LOW-1, surviving mutant MF_nospace)
    for (const u of ["use ./x.scrml", "use ../x.scrml", `use "x"`, `use 'x'`, "use vendor: x", "use vendor:x", "use vendor :x", "use vendor : x"]) {
      for (const twin of [false, true]) {
        const r = fixS66(src(u), { rules: NO_TERMINATORS, ...opts(twin) });
        expect([u, twin, r.output]).toEqual([u, twin, expect.not.stringContaining("<x:number=")]);
        expect(r.output).toContain("<x> = 5");
      }
    }
    for (const twin of [false, true]) {
      expect(fixS66(src("we use it"), { rules: NO_TERMINATORS, ...opts(twin) }).output).toContain("<x:number=5/>");
    }
  });
});

describe("§38g S488 r3 LOW-1 — the tree `use` reader marks `bare` for every `use` impl#1 holds", () => {
  const HALF = "may already hold a §66 declaration";
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const P = (b) => `<program>\n${b}\n</program>\n`;
  const M = `<mode:string="a"/>\n`;
  const opts = (allowNonCompiling) => ({ filePath: "/x/app.scrml", allowNonCompiling, auxSources: {} });

  test("q7 U6 / U7: `use ./lib.scrml { card }` / `use \"vendor:x\" { card }` inside <program> refuse `b`", () => {
    for (const [label, use] of [["U6", `use ./lib.scrml { card }`], ["U7", `use "vendor:x" { card }`]]) {
      for (const twin of [false, true]) {
        const r = fixS66(P(`${use}\n<b> = 5\n${M}<card a=@b/>\n<p>\${@b}</p>`), { rules: NO_TERMINATORS, ...opts(twin) });
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HALF)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<b:number=")]);
        expect(r.output).toContain("<b> = 5");
      }
    }
  });

  // q11 R12 (accepted over-refusal): the text reader binds only `tile`, but impl#1 holds the `use` as a
  // `use-decl` with `names: []`, so the tree reader marks it bare and `<page>${@b}</page>` refuses `b`. Pinned
  // so dropping the tree reader (the only thing that fails closed on a `use` form the text cannot read) shows.
  test("q11 R12: a listed `use vendor:x { tile }` impl#1 holds is bare via the tree — `<page>${@b}</page>` refuses `b`", () => {
    for (const twin of [false, true]) {
      const r = fixS66(P(`use vendor:x { tile }\n<b> = 5\n${M}<page>\${@b}</page>`), { rules: NO_TERMINATORS, ...opts(twin) });
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(HALF)]);
      expect([twin, r.output]).toEqual([twin, expect.not.stringContaining("<b:number=")]);
    }
  });
});

describe("§38h S488 r3 LOW-2 — a `type v` in an engine body beside cell `v`", () => {
  // q8 K19: impl#1 holds the engine body's `type v:enum = { A, B }` as a `type-decl` under the
  // `engine-decl` — a block-local `type`: refused undecided, never `:number`, every mode
  test("q8 K19: `<engine name=\"E\" for=Phase>${ type v:enum = { A, B } }</engine>` refuses `v` undecided", () => {
    const src = `<program>\n<v> = 1\n<p>\${@v}</p>\n<engine name="E" for=Phase>\${ type v:enum = { A, B } }</engine>\n</program>\n`;
    for (const twin of [false, true]) {
      const r = fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
      const rs = r.blockers.map((b) => b.reason).join("\n");
      expect([twin, rs]).toEqual([twin, expect.stringContaining("cell `v` (line 2) beside a local of its name in a block / function body (line 4: a type) — a type: no ruling decides it")]);
      expect([twin, r.output]).toEqual([twin, expect.not.stringContaining("<v:number=")]);
      expect(r.output).toContain("<v> = 1");
    }
  });
});

describe("§38i S488 r3 LOW-3 — a `type` / `const` / `let` in a component body or a markup-held `${}`, beside cell `v`", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const LOCAL = "cell `v` (line 2) beside a local of its name in a block / function body";

  // impl#1 holds a component body as a string (`component-def` `raw`): each `${ … }` in it is now read as a
  // text-held body — a `type` there refuses undecided, a `const` / `let` with the local-collision blocker
  test("q9 C1–C3: a component body's `${ type v… }` / `${ const v… }` / nested function's `type v` refuses `v`", () => {
    const cases = [
      ["C1 type", `\${ const C = <div>\${ type v:enum = { A, B } }</div> }`, "a `type` declared in a block"],
      ["C2 const", `\${ const C = <div>\${ const v = 2 }</div> }`, "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text"],
      ["C2 let", `\${ const C = <div>\${ let v = 2 }</div> }`, "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text"],
      ["C3 fn", `\${ const C = <div>\${ function g() { type v:enum = { A, B }; return 1 } }</div> }`, "a `type` declared in a block"],
      ["string brace", `\${ const C = <div>\${ "}"; const v = 2 }</div> }`, "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text"],
    ];
    for (const [label, tail, what] of cases) {
      for (const twin of [false, true]) {
        const r = run(P(tail), twin);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(`${LOCAL} (line 4: ${what}`)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  test("q9 C4: a `type v` in a `${}` held by markup (no component) refuses `v` undecided", () => {
    for (const twin of [false, true]) {
      const r = run(P(`<div>\${ type v:enum = { A, B } }</div>`), twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(`${LOCAL} (line 4: a type) — a type: no ruling decides it`)]);
      expect([twin, r.output]).toEqual([twin, expect.not.stringContaining("<v:number=")]);
    }
  });

  // #2320 re-review r3 LOW-1 (q13 I7 / I23): a regex after `)` read as a division exposes a `}` in a later
  // string, which closed the body early in BOTH per-body readings (raw brackets, blanked) — `const v` after it
  // was never read and `v` was written `:number`. A component body is now read from its first `${` to its
  // END in one reading: no `}` ends it.
  test("r3 LOW-1 (q13 I7 / I23): a misread literal's `}` does not end the body — `const v` after it refuses `v`, every mode", () => {
    const cases = [
      ["I7", `\${ const C = <div>\${ if (ok) /'/.test(s); const t = '}'; const v = 2 }</div> }`],
      ["I23", `\${ const C = <div>\${ g(a) /'/ ; f(")"); h('x'); const v = 2 }</div> }`],
    ];
    for (const [label, tail] of cases) {
      for (const twin of [false, true]) {
        const r = run(P(tail), twin);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(`${LOCAL} (line 4: a \`const\` / \`let\` / \`lin\` / \`var\` in a body impl#1 holds as text`)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  // #2320 re-review r3 LOW-2 (q15, mutant M11): the `const v` sits in the component body's SECOND `${}` —
  // a reading that stops after the first body (`${ @w }`) misses it
  test("r3 LOW-2 (q15): a `const v` in a component body's SECOND `${}` refuses `v`, every mode", () => {
    const src = `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n\${ const C = <div>\${ @w }<b>x</b>\${ const v = 2 }</div> }\n</program>\n`;
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(`${LOCAL} (line 5: a \`const\` / \`let\` / \`lin\` / \`var\` in a body impl#1 holds as text`)]);
      expect([twin, r.output]).toEqual([twin, expect.not.stringContaining("<v:number=")]);
      expect(r.output).toContain("<v> = 1");
    }
  });

  // #2325 review r1 HIGH-1: the misread-literal re-read trigger (`sepThenDecl`) kept its own keyword list,
  // which lacked `fn` — a literal misread in markup (an apostrophe in `don't`, a `"`, a `</p>` read as a
  // regex) or in code (`g(a) /'/ ; …`) blanked a `fn v` and no reading saw it: `v` was written `:number`
  // (the base per-body reading refused F1 / F4 / F6). The trigger now shares the reading's keyword source
  // (TEXT_BINDER_KW). F7 (`http://` opens a comment) is refused by another reader; F8 (one body) never hid
  // it — both pinned so neither can regress.
  test("r1 HIGH-1: a `fn v` a misread literal blanks (markup or code) refuses `v`, every mode", () => {
    const cases = [
      ["F1 apostrophes", `\${ const C = <div>\${ @w }<p>don't</p>\${ fn v() { return 1 } }<p>won't</p></div> }`],
      ["F4 double quote", `\${ const C = <div>\${ @w }<p>say "hi</p>\${ fn v() { return 1 } }<p>bye" now</p></div> }`],
      ["F6 </p> as a regex", `\${ const C = <div>\${ @w }<p>a</p>\${ fn v() { return 1 } }<b/></div> }`],
      ["F7 // in markup", `\${ const C = <div>\${ @w }<p>see http://x \${ fn v() { return 1 } }</p></div> }`],
      ["F8 one body", `\${ const C = <div><p>don't</p>\${ fn v() { return 1 } }<p>won't</p></div> }`],
      ["p7 code body", `\${ const C = <div>\${ g(a) /'/ ; fn v() { return 1 }; f('x') }</div> }`],
    ];
    for (const [label, tail] of cases) {
      const src = `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n${tail}\n</program>\n`;
      for (const twin of [false, true]) {
        const r = run(src, twin);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.stringContaining("<v> = 1")]);
        if (label !== "F7 // in markup") expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(`${LOCAL} (line 5: a function nested in a body impl#1 holds as text`)]);
      }
    }
  });

  // #2325 r1 HIGH-1 audit: every binder kind the text reading reads, behind each literal misread in a
  // component body (markup: an apostrophe, a `"`, a `</p>` read as a regex; code: `g(a) /'/ ;`). The
  // fnbody / ifblock / filescope contexts are NOT a misparse (#2325 r2 MED-1, corrected): after `)` both JS
  // and impl#1 read `/` as a division, so `'/ ; … f('` is a string in both and declares nothing — they are
  // refuse-more pins (the region reading reads a string holding `; const v …` as code: an over-read that
  // refuses). The real misparse — a regex after a statement-position `}` — is pinned in "r2 MED-1" below.
  test("r1 HIGH-1 audit: each binder kind behind a literal misread (component markup / code), and the `)`-then-`/'/` over-read in impl#1-parsed code, refuses `v`, every mode", () => {
    const kinds = {
      const: "const v = 2", "let [a, v]": "let [a, v] = [1, 2]", "let a = 1, v": "let a = 1, v = 2",
      function: "function v() { return 1 }", fn: "fn v() { return 1 }", "catch (v)": "try { f() } catch (v) { g() }",
      type: "type v:enum = { A, B }", "for (const v of)": "for (const v of xs) { g(v) }",
    };
    const ctx = {
      apos: (d) => `\${ const C = <div>\${ @w }<p>don't</p>\${ ${d} }<p>won't</p></div> }`,
      dq: (d) => `\${ const C = <div>\${ @w }<p>say "hi</p>\${ ${d} }<p>bye" now</p></div> }`,
      regex: (d) => `\${ const C = <div>\${ @w }<p>a</p>\${ ${d} }<b/></div> }`,
      code: (d) => `\${ const C = <div>\${ g(a) /'/ ; ${d}; f('x') }</div> }`,
      fnbody: (d) => `\${ function h() { g(a) /'/ ; ${d}; f('x') } }`,
      ifblock: (d) => `\${ if (@w) { g(a) /'/ ; ${d}; f('x') } }`,
      filescope: (d) => `\${ g(a) /'/ ; ${d}; f('x') }`,
    };
    for (const [k, d] of Object.entries(kinds)) {
      for (const [c, f] of Object.entries(ctx)) {
        const src = `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n${f(d)}\n</program>\n`;
        for (const twin of [false, true]) {
          const r = run(src, twin);
          expect([k, c, twin, r.output]).toEqual([k, c, twin, expect.not.stringContaining("<v:number=")]);
          expect([k, c, twin, r.output]).toEqual([k, c, twin, expect.stringContaining("<v> = 1")]);
          // #2325 r3: the superset reading also refuses a `catch (v)` (as possibly hidden); the precise reading
          // still names it what it is — a `catch` parameter, undecided (r2 mutant N2)
          if (k === "catch (v)") expect([k, c, twin, reasons(r)]).toEqual([k, c, twin, expect.stringContaining("a `catch` parameter")]);
        }
      }
    }
  }, 30000);

  // #2325 r2 MED-1: the real misparse — a regex right after a statement-position block `}`. JS reads `/'/`
  // as a regex and `const v = 2` as a declaration; impl#1 reads the `/` as a division and `'/.test(s) ;
  // const v = 2; f('` as a string, holding the run as ONE `bare-expr` whose text starts at the `/`. The r1
  // reading started that text with a regex and read only literal regions, so `const v` (code in that
  // reading) was never read and `v` was written (review c4.out: ifblock_regex_const / _dq / _tmpl and
  // fnthen_regex on the r1 head; block_regex_fn on the base). Both readings are now read, the code included
  // when it holds a depth-0 separator then a declaration keyword. A bracket inside the misread regex
  // (`/'(/`) is blanked before brackets are counted.
  test("r2 MED-1: a regex after a statement-position `}` hiding `const v` / `let v` / `fn v` refuses `v` — every mode", () => {
    const F = (s) => `\${ function h(s) { ${s} } }`;
    const cases = [
      ["block_regex_const", F(`const t = s; { g() } /'/.test(s) ; const v = 2; f('x')`)],
      ["block_regex_fn", F(`const t = s; { g() } /'/.test(s) ; fn v() { return 1 }; f('x')`)],
      ["ifblock_regex_const", F(`if (s) { g() } /'/.test(s) ; const v = 2; f('x')`)],
      ["ifblock_regex_dq", F(`if (s) { g() } /"/.test(s) ; let v = 2; f("x")`)],
      ["ifblock_regex_tmpl", F("if (s) { g() } /`/.test(s) ; let v = 2; f(`x`)")],
      ["file_block_regex", `\${ { g() } /'/.test(s) ; const v = 2; f('x') }`],
      ["fnthen_regex", `\${ function k() { g() } /'/.test(s) ; const v = 2; f('x') }`],
      ["paren in the regex", F(`if (s) { g() } /'(/.test(s) ; const v = 2; f('x')`)],
      ["close paren in the regex", F(`if (s) { g() } /')/.test(s) ; const v = 2; f('x')`)],
      ["pattern", F(`if (s) { g() } /'/.test(s) ; let [a, v] = [1, 2]; f('x')`)],
      ["line break", F(`if (s) { g() } /'/.test(s)\n const v = 2; f('x')`)],
      ["else block", F(`if (s) { g() } else { h() } /'/.test(s) ; const v = 2; f('x')`)],
      // a `/` inside a regex class: impl#1 reads `/[/]'/` as a regex itself, yet still holds the rest of the
      // block — `; const v = 2 ; f("x") }` — in the same `bare-expr`; no literal hides `const v` in EITHER
      // reading, so only the code reading reads it (r2 mutant R3). With a `\(` in the regex, a bracket count
      // on the RAW text would put `const v` at depth 1 (r2 mutant R4b).
      ["class slash", F(`if (s) { g() } /[/]'/.test(s) ; const v = 2; f('x')`)],
      ["class slash dq", F(`if (s) { g() } /[/]"/.test(s) ; let v = 2; f("x")`)],
      ["class slash paren", F(`if (s) { g() } /[/]'\\(/.test(s) ; const v = 2; f('x')`)],
    ];
    for (const [label, tail] of cases) {
      const src = `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n${tail}\n</program>\n`;
      for (const twin of [false, true]) {
        const r = run(src, twin);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.stringContaining("<v> = 1")]);
        // (with the line break impl#1 holds the run as an escape hatch: the text-held-body reader blocks it)
        if (label !== "line break") expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining("a declaration of `v` may be hidden inside the text of the statement")]);
      }
    }
  });

  // #2325 r2 MED-1 controls: a lambda's block body is inside brackets — the bare-expr reading leaves it to
  // the escape-hatch reading (one blocker, its own); a regex after `}` hiding a declaration of ANOTHER name
  // blocks nothing.
  test("r2 MED-1 controls: a lambda body's `const v` gets the escape-hatch blocker only; a hidden `const w` blocks nothing", () => {
    for (const twin of [false, true]) {
      const r = run(`<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n\${ function h() { [1].forEach((x) => { const v = x }) } }\n</program>\n`, twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining("may be hidden")]);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(`${LOCAL} (line 5: a \`const\` / \`let\` / \`lin\` / \`var\` in a body impl#1 holds as text`)]);
      const r2 = run(`<program>\n<v> = 1\n<p>\${@v}</p>\n\${ function h(s) { if (s) { g() } /'/.test(s) ; const w = 2; f('x') } }\n</program>\n`, twin);
      expect([twin, reasons(r2)]).toEqual([twin, expect.not.stringContaining("`v`")]);
      expect(r2.output).toContain("<v:number=1/>");
    }
  });

  // #2325 r2 LOW-1: a string holding `; let v …` reads as a declaration — kept refused (the safe direction),
  // but the reason says only that a declaration MAY be hidden there, never that impl#1 mis-parsed it or that
  // `v` is declared twice. The clause names what the declaration would be: at file scope a second
  // file-scope binding (E-SCOPE-010), in a body a local (E-NAME-COLLIDES-STATE) — pinned apart (review
  // mutants N4 / N5: the in-body flag forced either way).
  test("r2 LOW-1: a string holding `; let v be` refuses `v` with a may-be-hidden reason — file scope vs body clause, every mode", () => {
    const cases = [
      ["file scope", `\${ console.log("saved; let v be") }`, "at file scope: a second file-scope binding of the name, SPEC §7.6 E-SCOPE-010", "E-NAME-COLLIDES-STATE"],
      ["body", `\${ function h() { log("saved; let v be"); return 1 } }`, "in a block / function body: a local named like the cell, SPEC §6.1.3 E-NAME-COLLIDES-STATE", "E-SCOPE-010"],
    ];
    for (const [label, tail, clause, notClause] of cases) {
      const src = `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n${tail}\n</program>\n`;
      for (const twin of [false, true]) {
        const r = run(src, twin);
        const rs = reasons(r);
        expect([label, twin, rs]).toEqual([label, twin, expect.stringContaining("cell `v` (line 2): a declaration of `v` may be hidden inside the text of the statement at line 5 — impl#1 holds it as text, and read as code it may declare `v` (")]);
        expect([label, twin, rs]).toEqual([label, twin, expect.stringContaining(clause)]);
        expect([label, twin, rs]).toEqual([label, twin, expect.stringContaining("the tool cannot tell which reading impl#1 uses")]);
        for (const no of [notClause, "mis-parsed", "2 declarations of `v`", "beside a local of its name"]) expect([label, twin, no, rs]).toEqual([label, twin, no, expect.not.stringContaining(no)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  // #2325 r2 item 5a (pre-existing, review cli/var-handler, var-comp): `var` binds — impl#1 compiles a
  // `var v` in a handler / component body beside cell `v`, and the text reading treated `var` as a re-read
  // trigger only ("binds nothing after"), so `v` was written. It is a `decl` keyword now: the text reading,
  // a C-style `for (var v = 0; …)` init (cStyleBinders) and a `for (var v of xs)` head impl#1 misreads
  // (`variable: "var"`, `iterable: "v of xs"`) all bind `v`. Refused in every mode.
  test("r2 5a: a `var v` in a handler / component body / `for` head refuses `v`, every mode", () => {
    const cases = [
      ["handler", `<button onclick=\${ () => { var v = 1; g() } }>b</button>`, "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text"],
      ["component", `\${ const C = <div>\${ @w }<p>a</p>\${ var v = 1 }<b/></div> }`, "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text"],
      ["handler for init", `<button onclick=\${ () => { for (var v = 0; v < 2; v++) { g() } } }>b</button>`, "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text"],
      ["fn for init", `\${ function h() { for (var v = 0; v < 2; v++) { g() } } }`, "a `for` loop binder"],
      ["fn for-of", `\${ function h(xs) { for (var v of xs) { g(v) } } }`, "a `for` loop binder"],
      ["fn for-of pattern", `\${ function h(xs) { for (var [a, v] of xs) { g(a) } } }`, "a `for` loop binder"],
    ];
    for (const [label, tail, what] of cases) {
      const src = `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n${tail}\n</program>\n`;
      for (const twin of [false, true]) {
        const r = run(src, twin);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(`${LOCAL} (line 5: ${what}`)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  // #2325 r2 item 5b (pre-existing, review cli/tmpl-interp-lambda2): impl#1 holds a template literal as ONE
  // `lit` whose `raw` is the whole backtick text — a lambda inside a `${ … }` interior was read by nothing,
  // so its `const v` let `v` be written (outside a template the same lambda refuses). The interiors are now
  // read by the text reader: in a function body, at file scope, in an attribute value, nested templates.
  test("r2 5b: a lambda's `const v` / `let v` inside a template's `${}` refuses `v`, every mode; another name blocks nothing", () => {
    const what = "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text";
    const cases = [
      ["fn body", "${ function h() { const s = `a${ [1].map((x) => { const v = x; return v }) }b`; return s } }"],
      ["file scope", "${ const s = `a${ [1].map((x) => { const v = x; return v }) }b` }"],
      ["attribute", "<p title=${ `a${ [1].map((x) => { const v = x; return v }) }b` }>x</p>"],
      ["nested template", "${ function h() { const s = `a${ `b${ [1].map((x) => { let v = x; return v }) }` }c`; return s } }"],
    ];
    for (const [label, tail] of cases) {
      const src = `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n${tail}\n</program>\n`;
      for (const twin of [false, true]) {
        const r = run(src, twin);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(`${LOCAL} (line 5: ${what}`)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect(r.output).toContain("<v> = 1");
      }
    }
    for (const twin of [false, true]) {
      const r = run("<program>\n<v> = 1\n<w> = \"a\"\n<p>${@v}</p>\n${ function h() { const s = `a${ [1].map((x) => { const w = x; return w }) }b`; return s } }\n</program>\n", twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining("`v`")]);
      expect(r.output).toContain("<v:number=1/>");
    }
  });

  // #2325 r2 item 3 (review mutant N6 — the capped scan returning nothing): a misparsed statement's text
  // holding templates nested past SCAN_DEPTH_CAP is read fail-closed — every identifier is a name — so
  // `v` inside it refuses (the same text 3 levels deep reads `v` as a plain use and is written). Only the
  // bare-expr reading sees this text: impl#1 holds the templates inside its misread string.
  test("r2 N6: a bare-expr's text nested past the scan cap refuses `v` (fail closed), every mode; under the cap it does not", () => {
    const nest = (n) => { let s = "v"; for (let k = 0; k < n; k++) s = "`a${ " + s + " }b`"; return s; };
    const src = (n) => `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n\${ function h(s) { if (s) { g() } /'/.test(s) ; f(${nest(n)}); f('x') } }\n</program>\n`;
    for (const twin of [false, true]) {
      const r = run(src(18), twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining("a declaration of `v` may be hidden inside the text of the statement")]);
      expect([twin, r.output]).toEqual([twin, expect.not.stringContaining("<v:number=")]);
      const r2 = run(src(3), twin);
      expect([twin, reasons(r2)]).toEqual([twin, expect.not.stringContaining("`v`")]);
    }
  });

  // #2325 r2 item 3 (review mutant N1 — `TEXT_TRIGGER_ONLY_KW` emptied): `class` is a re-read trigger. A
  // literal region whose only declaration-ish word after its first separator is `class` is still read as
  // code, so the `const v` BEFORE that separator is read (an over-read of string text — it refuses more;
  // pinned for the trigger's membership, not as a real hidden declaration).
  test("r2 N1: a string region triggered only by `class` is re-read — `\"const v = 1; class K\"` refuses `v`, every mode", () => {
    for (const twin of [false, true]) {
      const r = run(`<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n<button onclick=\${ () => { log("const v = 1; class K") } }>b</button>\n</program>\n`, twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(`${LOCAL} (line 5: a \`const\` / \`let\` / \`lin\` / \`var\` in a body impl#1 holds as text`)]);
      expect([twin, r.output]).toEqual([twin, expect.not.stringContaining("<v:number=")]);
    }
  });

  // #2325 review r1 LOW-1 (surviving mutants MA_last, MD_skip1): the reading starts at the FIRST `${` — a
  // `const v` in the first of several bodies (a reading from the last `${` misses it), and right after the
  // `{` with no space (`${const v…}` — a reading that skips one character more reads `onst v`).
  test("r1 LOW-1 (MA_last / MD_skip1): a `const v` in the FIRST of several bodies, and in `${const v…}` (no space), refuses `v`, every mode", () => {
    const cases = [
      ["first of two", `\${ const C = <div>\${ const v = 2 }<b>x</b>\${ @w }</div> }`],
      ["first of three", `\${ const C = <div>\${ const v = 2 }<b>x</b>\${ @w }<i>y</i>\${ @w }</div> }`],
      ["no space", `\${ const C = <div>\${const v = 2}</div> }`],
    ];
    for (const [label, tail] of cases) {
      const src = `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n${tail}\n</program>\n`;
      for (const twin of [false, true]) {
        const r = run(src, twin);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(`${LOCAL} (line 5: a \`const\` / \`let\` / \`lin\` / \`var\` in a body impl#1 holds as text`)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.not.stringContaining("<v:number=")]);
        expect(r.output).toContain("<v> = 1");
      }
    }
  });

  // #2320 re-review r3 NIT-1 (q14): the per-body reading re-scanned the body's tail once per `${}` — O(k·n).
  // The one reading is linear. #2325 r1 LOW-2: an absolute bound is load-dependent (CI shards, other work),
  // so the pin is a RATIO — doubling the `${}`s must not quadruple the time: t(4000) / t(2000) < 3, each the
  // best of 3 (whole fixS66, twin mode). Measured (theRog, idle): one reading 183 / 290 ms → 1.58; the base
  // per-body reading (0968adfbb) 1473 / 5266 ms → 3.58 (fails). No `class=` on the spans: impl#1's tailwind
  // class check (`offsetToLineCol`, in the compile fixS66 runs) is itself quadratic in unrecognised classes
  // and would swamp the reading's own growth (with `class="c${i}"`: 2.5 at 2000 → 4000, 3.15 at 4000 → 8000).
  test("r3 NIT-1 (q14) / r1 LOW-2: doubling a component body's `${}`s (2000 → 4000) less than triples the time — best of 3", () => {
    const src = (n) => {
      const inner = Array.from({ length: n }, (_, i) => `<span>\${ @v + ${i} }</span>`).join("\n");
      return `<program>\n<v> = 1\n<p>\${@v}</p>\n\${ const C = <div>\n${inner}\n</div> }\n</program>\n`;
    };
    const best = (n) => {
      const s = src(n);
      let b = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        run(s, true);
        b = Math.min(b, performance.now() - t0);
      }
      return b;
    };
    const t2000 = best(2000);
    const t4000 = best(4000);
    expect([t2000, t4000, t4000 / t2000 < 3]).toEqual([t2000, t4000, true]);
  }, 30000);

  test("controls: component-body locals of OTHER names, and prose between its `${}`s, block nothing local", () => {
    for (const twin of [false, true]) {
      const r = run(P(`\${ const C = <div>let v be it; \${ const w = 2 }</div> }`), twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining(LOCAL)]);
      const r2 = run(P(`<div>\${ type w:enum = { A, B } }</div>`), twin);
      expect([twin, reasons(r2)]).toEqual([twin, ""]);
      expect(r2.output).toContain("<v:number=1/>");
    }
  });
});

// #2325 r3 (PA direction): three rounds chased impl#1's lexer misreads shape by shape. A statement impl#1 holds
// as text — a `bare-expr`'s `expr`, an escape hatch's / template's / component body's text — is now ALSO read
// by a conservative superset (`supersetTextBinders`): every name after a binder keyword anywhere in the text,
// literal boundaries / brackets / separators ignored, escapes decoded. A cell name read there is refused as
// possibly hidden, in every mode. Shapes: the r2 review's cli/ files, its c7 probes, a sample of its sweep2.
describe("§38j #2325 r3 — the conservative superset reading of text impl#1 holds", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const F = (s) => P(`\${ function h(s) { ${s} } }`);
  const HIDDEN = "a declaration of `v` may be hidden inside the text of the statement";
  const LOCAL = "cell `v` (line 2) beside a local of its name in a block / function body";
  const refused = (label, src, expectReason = HIDDEN) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(expectReason)]);
    }
  };

  test("HIGH-1 / HIGH-2: the review's cli/ shapes — an escaped `/` before `(` / `[`, an escaped line break, a `}` then an escape — refuse `v`, every mode", () => {
    const cases = [
      ["esc-slash-x-paren-c", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const v = 2; return v`)],
      ["esc-slash-x-brack-c", F(String.raw`if (s) { s.trim() } /\/x\[/.test(s) ; const v = 2; return v`)],
      ["nl-esc-slash-quote-c", F("if (s) { s.trim() } /\\/'/.test(s)\n const v = 2\n return v")],
      // LOW-2 (mutant O7): a `}` closing the outer block, then the misread
      ["r10-close-then-esc", F(String.raw`if (s) { if (s) { s.trim() } /\/x\(/.test(s) ; s.trim() } const v = 2; return v`)],
    ];
    for (const [label, src] of cases) refused(label, src);
  });

  test("HIGH-1 / HIGH-2: the review's c7 probes — `let` / `fn` / a `\"` quote / file scope / a quote after the `}` — refuse `v`, every mode", () => {
    const cases = [
      ["esc_x_paren_let", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; let v = 2; return v`)],
      ["esc_x_paren_fn", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; fn v() { return 1 }`)],
      ["nl_esc_dq", F("if (s) { s.trim() } /\\/\"/.test(s)\n let v = 2\n return v")],
      ["file_esc_x_paren", P("${" + String.raw` if (@v) { @v } /\/x\(/.test("a") ; const v = 2 }`)],
      ["r10_close_then_q", F(String.raw`if (s) { if (s) { s.trim() } /\/x'/.test(s) ; s.trim() } const v = 2; return v`)],
    ];
    for (const [label, src] of cases) refused(label, src);
  });

  test("the superset reads through escapes and lists — a `\\n` with no indentation, `const\\n v`, a declarator list, a pattern, a `class` — refuses `v`, every mode", () => {
    const cases = [
      // impl#1 re-quotes the run with `\n` escapes: `…\nconst v` (no blank) — the escape is decoded to a break
      ["escaped break, no indent", F("if (s) { s.trim() } /\\/'/.test(s)\nconst v = 2\n return v")],
      ["keyword then escaped break", F("if (s) { s.trim() } /\\/'/.test(s)\n const\n v = 2\n return v")],
      ["declarator list", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const a = 1, v = 2; return v`)],
      // a `;` in an earlier initializer's literal does not end the list reading (r3 residue closed)
      ["declarator list past a `;` literal", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const a = ";", v = 2; return v`)],
      ["declarator list, no initializer", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; let a, v; return v`)],
      ["declarator list, pattern", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; let a = 1, [b, v] = [1, 2]; return v`)],
      ["declarator list after an escaped break", F("if (s) { s.trim() } /\\/'/.test(s)\n let a = 1,\n v = 2\n return v")],
      // `, v` then an ESCAPED break (no initializer): the escape is read as a line break, which ends a declarator
      ["declarator, no initializer, then an escaped break", F("if (s) { s.trim() } /\\/'/.test(s)\n let a, v\n v = 2\n return v")],
      ["array pattern", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const [a, v] = [1, 2]; return v`)],
      ["object pattern", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; let { k: v } = { k: 1 }; return v`)],
      ["var", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; var v = 2; return v`)],
      ["function", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; function v() { return 1 }`)],
    ];
    for (const [label, src] of cases) refused(label, src);
  });

  test("a sample of the review's sweep2 (cell `v` written in plain mode at bed59074f): every one refused, every mode", () => {
    const ctx = {
      ifblk: (r) => `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n\${ function h(s) { if (s) { s.trim() } /${r}/.test(s) ; const v = 2; s.trim() } }\n</program>\n`,
      ifblk_nl: (r) => `<program>\n<v> = 1\n<w> = "a"\n<p>\${@v}</p>\n\${ function h(s) { if (s) { s.trim() } /${r}/.test(s)\n const v = 2\n s.trim() } }\n</program>\n`,
    };
    const sample = [
      ["ifblk", String.raw`\/x\(`], ["ifblk", String.raw`\/x\[`],
      ["ifblk_nl", String.raw`'"\[`], ["ifblk_nl", String.raw`;'\/`], ["ifblk_nl", String.raw`;\']`],
      ["ifblk_nl", String.raw`"\[\'`], ["ifblk_nl", "\\'\\[`"], ["ifblk_nl", String.raw`\)"\'`],
      ["ifblk_nl", String.raw`\)\["`], ["ifblk_nl", String.raw`\/"\[`], ["ifblk_nl", String.raw`\/\[\'`],
      ["ifblk_nl", String.raw`\[\'`], ["ifblk_nl", String.raw`]'\[`], ["ifblk_nl", "]\\'`"],
      ["ifblk_nl", String.raw`\'\[x`], ["ifblk_nl", String.raw`]"x`],
    ];
    for (const [c, body] of sample) refused(`${c} /${body}/`, ctx[c](body), "`v`");
  });

  test("LOW-1: a `var v` impl#1 splits into a `var` bare-expr and a `v` declaration is refused in twin mode too (impl#1 raises E-SCOPE-001, not E-NAME-COLLIDES-STATE)", () => {
    refused("var-fn-c", P("${ function h() { var v = 1; return v } }"), LOCAL);
    refused("var at a block", P("${ function h(s) { if (s) { var v = 1; g(v) } } }"), LOCAL);
    // control: a real `const v` impl#1 holds as a `const-decl` — impl#1 rejects it itself, so twin mode rewrites
    const r = run(P("${ function h() { const v = 1; return v } }"), true);
    expect(r.output).toContain("<v:number=1/>");
  });

  test("the superset's other binder keywords — a hidden `catch (v)`, `class v`, a `type v` after an escaped break — refuse `v`, every mode", () => {
    const cases = [
      ["catch", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; try { f() } catch (v) { g() }; return 1`)],
      ["class", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; class v { }; return 1`)],
      // impl#1 re-quotes the run: `…\ntype v :` — the raw `type` reading (`textTypeNames`) sees `ntype`
      ["type after an escaped break", F("if (s) { s.trim() } /\\/'/.test(s)\ntype v:enum = { A, B }\n return 1")],
    ];
    for (const [label, src] of cases) refused(label, src, "`v`");
  });

  test("O5: a lambda's `const v` inside a template's `${` with no blank (`a${[1].map(…)}b`) refuses `v`, every mode", () => {
    refused("o5_tmpl_nospace", F("const t = `a${[1].map((x) => { const v = x; return v })}b`; return t"), LOCAL);
  });

  // The precise readings still name a hidden declaration they read: beside a real local of the same name (a
  // lambda's `const v` elsewhere), both blockers' lines are reported — only a name the superset ALONE reads is
  // folded into the local blocker (r2 mutants O7 / R3 / R4b: the precise reading of the bare-expr's code)
  test("a hidden declaration the precise reading reads is reported beside a real local's blocker (r10 close-then-escape, class-slash regexes)", () => {
    const other = "\n${ function k() { [1].forEach((x) => { const v = x }) } }";
    const cases = [
      ["r10-close-then-esc", String.raw`if (s) { if (s) { s.trim() } /\/x\(/.test(s) ; s.trim() } const v = 2; return v`],
      ["class slash", "if (s) { g() } /[/]'/.test(s) ; const v = 2; f('x')"],
      ["class slash paren", "if (s) { g() } /[/]'\\(/.test(s) ; const v = 2; f('x')"],
    ];
    for (const [label, body] of cases) {
      for (const twin of [false, true]) {
        const r = run(F(body).replace("\n</program>", `${other}\n</program>`), twin);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(LOCAL)]);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HIDDEN)]);
      }
    }
  });

  // #2325 r7 (pa-ruled:S489-fix-s66-superset, "separators ignored"): a pattern's field key / default read and a
  // call's `, v)` / an array's `, [v])` / an arrow's `, v) =>` after a binder keyword in the same text are
  // refused now (were: controls that blocked nothing); a text with no cell name after its keyword stays written
  test("controls: a name after a binder keyword that is no cell blocks nothing; a pattern's field key / default read and call / array / arrow names after a keyword are refused (r7)", () => {
    for (const twin of [false, true]) {
      const r = run(F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const w = 2; return w`), twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining("`v`")]);
      expect(r.output).toContain("<v:number=1/>");
    }
    refused("field key / default read", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const { v: w, a = @v } = o; return w`));
    refused("call / array / arrow", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const w = g(1, v) + h(2, [v]); k((a, v) => a); return w`));
  });
});

// #2325 r4 (r3 S239 review): MED-1 — the superset reading was cubic on an unclosed `{` / `[` (each opener's
// pattern ran to the text's end, and each identifier in it sliced + regex-tested the text before it): 500 ×
// `const {a.b.c.d.e.f ` took 16.6 s, 4000 × `const { ` 17.9 s. Bracket matches are now found in one stack
// pass, the pattern spans' identifiers read once, and each identifier checked at its own offset. LOW-1: pins
// for the review's live mutants P2 (`function*`), P4 (a list's later keyword), P5 (`\u` escape). LOW-2: a name
// only the superset reads may sit in a string or comment — the reason says to convert the cell by hand then.
describe("§38k #2325 r4 — the superset reading is linear; its mutant pins; its by-hand advice", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  // the r3 review's misread prefix: impl#1 reads the regex as a division, so the rest is held as text
  const F = (s) => P(`\${ function h(s) { if (s) { s.trim() } /\\/x\\(/.test(s) ; ${s} } }`);
  const HIDDEN = "a declaration of `v` may be hidden inside the text of the statement";
  const BY_HAND = "if it does not declare `v` (it is in a string or comment), convert this cell by hand";
  const refused = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HIDDEN)]);
    }
  };

  // MED-1: a RATIO, as the q14 pin above — doubling the units must not quadruple the time (t(2n) / t(n) < 3,
  // each the best of 3, whole fixS66, twin mode). Small sizes: impl#1's own front end (`splitBlocks`, a lint
  // regex) grows super-linearly in `{`s too, past ~1000 units — not this reading's cost. Measured (theRog):
  // r4 `const {a.b.c ` 250 → 500 26 / 29 ms, `const { ` 500 → 1000 18 / 29 ms; the r3 head (7340b69e0)
  // 543 / 3725 ms (6.9) and 120 / 625 ms (5.2) — fails both.
  test("MED-1: doubling an unclosed-pattern text (`const {a.b.c ` 250 → 500, `const { ` 500 → 1000) less than triples the time — best of 3", () => {
    const src = (unit, n) => P(`\${ function h() { f("${unit.repeat(n)}") } }\n<button onclick=h()>b</button>`);
    const best = (s) => {
      let b = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        run(s, true);
        b = Math.min(b, performance.now() - t0);
      }
      return b;
    };
    for (const [unit, n] of [["const {a.b.c ", 250], ["const { ", 500]]) {
      const t1 = best(src(unit, n));
      const t2 = best(src(unit, 2 * n));
      expect([unit, t1, t2, t2 / t1 < 3]).toEqual([unit, t1, t2, true]);
    }
  });

  test("LOW-1 (mutants P2 / P4 / P5): a hidden `function* v`, a list's `, v` before a later `let`, an escaped `\\u0076` — refuse `v`, every mode", () => {
    const cases = [
      ["P2 function* v", F("function* v() {}")],
      ["P2 function *v", F("function *v() {}")],
      ["P4 list then a later keyword", F("const b = 2, v = 3; let q = 1")],
      // the text holds a backslash, `u`, then the code point of `v` in hex (built so no editor decodes it)
      ["P5 \\u escape", F("const \\" + "u" + (0x76).toString(16).padStart(4, "0") + " = 2; return 1")],
      ["P5 \\u{…} escape", F("let \\" + "u{" + (0x76).toString(16) + "} = 2; return 1")],
    ];
    for (const [label, src] of cases) refused(label, src);
  });

  test("LOW-2: a name only the superset reads names the by-hand way out (it may be in a string or comment); a precise reading's does not", () => {
    const H = (call) => P(`\${ function h() { ${call} } }\n<button onclick=h()>b</button>`);
    for (const twin of [false, true]) {
      // superset only: behind the misread, and prose in a string (`"let v be"` — an over-read)
      for (const [label, src] of [["misread", F("const v = 2; return v")], ["string prose", H(`f("let v be")`)]]) {
        const r = run(src, twin);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(`${HIDDEN} at line 4`)]);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(`rename it if it does declare \`v\`; ${BY_HAND}; every declaration left untouched`)]);
        expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      }
      // the precise reading's re-read of a literal holding a separator (`"a; let v = 1"`, a known
      // over-refusal) is not superset-only: rename advice alone
      const r = run(H(`g("a; let v = 1")`), twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(`${HIDDEN} at line 4`)]);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining("rename it if it does declare `v`; every declaration left untouched")]);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining(BY_HAND)]);
    }
  });

  // #2325 r5 (r4 S239 review): the r4 diff's surviving fail-open mutants — each shape sits in the review's
  // e2eprobe contexts (behind the misread prefix; a string a function returns) and refuses `v`, every mode.
  // Q4: the first identifier right after the bracket is read; Q3: a merged span keeps the max end, not the
  // last; Q6: the spans are sorted before merging; Q7: a `::` after a pattern name is no key `:`; Q10: every
  // merged span is read, not only the first.
  test("r5 (r4 review mutants Q3 / Q4 / Q6 / Q7 / Q10): pattern spans — first identifier, merge end, order, `::`, every span — refuse `v`, every mode", () => {
    const cases = [
      ["Q4 object, tight", F("const {v} = s; return 1")],
      ["Q4 array, tight", F("const [v] = s; return 1")],
      ["Q4 list, tight", F("let a = 1, [v] = s; return a")],
      ["Q4 string", F(`return "const {v} = s"`)],
      ["Q4 unclosed string", F("return 'let [v'")],
      ["Q3 nested, max end", F("const [a = () => { const {y} = s }, v] = s; return a")],
      ["Q6 list then keyword", F("let a = 1, [v] = s; const {w} = s; return a")],
      ["Q7 `::`", F("const { v :: T } = s; return 1")],
      ["Q7 `::` string", F(`return "const { v::T } = s"`)],
      ["Q10 second span", F("const {a} = s; const {v} = s; return a")],
      ["Q10 second span string", F(`return "const {a} = s; const {v} = s"`)],
      // the rest of the review's e2eprobe table, so it is pinned whole (of these, only mutant Q4 writes the first)
      ["Q6 list then keyword string", F(`return "let a = 1, [v] = s; const {w} = s"`)],
      ["Q3 nested lambda", F("const { a = [x => { let [y] = x }], v } = s; return a")],
      ["Q3 nested lambda string", F(`return "const { a = [x => { let [y] = x }], v } = s"`)],
    ];
    for (const [label, src] of cases) refused(label, src);
    // an unclosed `{` in a string: impl#1's front end does not find the root (`<program>` malformed) — the
    // cell is left untouched by that blocker instead, every mode
    for (const twin of [false, true]) {
      const r = run(F(`return "const { v, w"`), twin);
      expect([twin, /<v[:=]/.test(r.output), r.output.includes("<v> = 1")]).toEqual([twin, false, true]);
      expect([twin, r.blockers.length > 0]).toEqual([twin, true]);
    }
  });

  // Q8 (LOW-2 `some` → `every`): ONE superset-only statement beside one the precise reading finds, in the
  // same file, still names the by-hand way out
  test("r5 (r4 review mutant Q8): a precise-reading statement beside a superset-only one still names the by-hand way out, every mode", () => {
    const src = P(`\${ function h() { g("a; let v = 1") } }\n\${ function k() { f("let v be") } }\n<button onclick=h()>b</button>`);
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(`${HIDDEN}s at lines 4, 5`)]);
      expect([twin, reasons(r)]).toEqual([twin, expect.stringContaining(`rename it if it does declare \`v\`; ${BY_HAND}; every declaration left untouched`)]);
      expect([twin, r.output.includes("<v> = 1")]).toEqual([twin, true]);
    }
  });

  // #2325 r6 (r5's finding): a declarator list's LAST item cut off — at the text's end, by an unclosed `[`,
  // at a string's end — was read only when an `=` / terminator followed it, so the cell was written in both
  // modes. Every list item is now read as a keyword-led binder is (`let [v` was already refused).
  test("r6: a declarator list whose last item is unclosed / unterminated refuses `v`, every mode", () => {
    const cases = [
      ["string, unclosed `[`", F(`return "let a = 1, [v"`)],
      ["string, no initializer", F(`return "let a, [v"`)],
      ["string, trailing comma", F(`return "let a = 1, [v,"`)],
      ["string, second element", F(`return "let a = 1, [b, v"`)],
      ["string, closed, no `=`", F(`return "let a = 1, [v]"`)],
      ["string, name at the end", F(`return "let a = 1, v"`)],
      ["bare, unclosed `[`", F("let a = 1, [v")],
      ["bare, name at the end", F("let a = 1, v")],
      ["string, nested unclosed `[`", F(`return 'let a = 1, [b, [v'`)],
    ];
    for (const [label, src] of cases) refused(label, src);
  });

  // r6 audit: every other binder the superset reads, cut off at the text's end / an unclosed bracket (all
  // refused at r5 already — pinned), plus the two shapes the audit found written: a comment before the
  // binder (impl#1 re-spaces it to `/ * c * /`) and a rest element `...v` (read as a member `.v`).
  test("r6 audit: binders cut off at the text's end; a comment before the binder; a rest element — refuse `v`, every mode", () => {
    const cases = [
      ["catch (v", F(`return "catch (v"`)],
      ["catch ([v", F(`return "catch ([v"`)],
      ["catch(v", F("try { s() } catch(v")],
      ["function v", F(`return "function v"`)],
      ["fn v", F(`return "fn v"`)],
      ["function * v", F(`return "function * v"`)],
      ["class v", F(`return "class v"`)],
      ["type v", F(`return "type v"`)],
      ["for (const v", F(`return "for (const v"`)],
      ["for (let [a, v", F(`return "for (let [a, v"`)],
      ["for (let i = 0, v", F(`return "for (let i = 0, v"`)],
      ["let [a, [b, v", F(`return "let [a, [b, v"`)],
      ["let [, v", F(`return "let [, v"`)],
      // the audit's two writes
      ["block comment after the keyword", F("const /* c */ v = 1; return v")],
      ["block comment after the keyword, string", F(`return "const /* c */ v"`)],
      ["block comment after a list comma", F("let a = 1, /* c */ v = 2; return a")],
      ["line comment after the keyword", F("const // c\n v = 1; return v")],
      ["array rest", F("const [...v] = s; return 1")],
      ["object rest", F("const {a, ...v} = s; return 1")],
      ["array rest, unclosed", F(`return "let [...v"`)],
      // a list's last name / pattern at the very end of the text (a top-level logic block's text ends in a
      // blank, not a `}`), and a line comment after it
      ["name at the text's end", P(`\${ if (s) { s.trim() } /\\/x\\(/.test(s) ; let a = 1, v }`)],
      ["pattern at the text's end", P(`\${ if (s) { s.trim() } /\\/x\\(/.test(s) ; let a = 1, [v] }`)],
      // no `}` after it in the text to close it: an unclosed `[` runs to the text's end (#2325 r4 review
      // mutant Q2 — `bracketMatches` filling an unclosed opener's end with 0 — survived r5)
      ["keyword-led `[` never closed", P(`\${ if (s) { s.trim() } /\\/x\\(/.test(s) ; let [v }`)],
      ["list `[` never closed", P(`\${ if (s) { s.trim() } /\\/x\\(/.test(s) ; let a = 1, [v }`)],
      ["line comment after the last name", F("let a = 1, v // c\n")],
      // a handler's text is held raw (not re-spaced): a comment closed right after it opened
      ["handler, `/**/`", P(`<button onclick=\${ (s) => { f("const /**/ v") } }>b</button>`)],
      ["handler, `//` then a line break", P(`<button onclick=\${ (s) => { f("const //\\n v") } }>b</button>`)],
      ["handler, `/* c */`", P(`<button onclick=\${ (s) => { f("const /* c */ v") } }>b</button>`)],
    ];
    for (const [label, src] of cases) refused(label, src);
  }, 30000);

  // #2325 r7: the superset reading is ONE token scan — linear on the r6 review's chain shapes (lin6.mjs: a
  // comment opener / close chain, a keyword chain inside a comment, impl#1's re-spaced `/ *` chain, an unclosed
  // `[` run, a long list, a quote chain), and on r6's unclosed-comment units. Whole fixS66, twin, best of 3.
  // Measured (theRog, r7 head, whole fixS66, twin, 4000 / 8000): block 47 / 70 ms, line 39 / 61, kw 58 / 105,
  // respaced 61 / 103, unclosed `[` 13 / 15, list 21 / 35, `const /* ` 44 / 76, `let a, // ` 47 / 82 (all ≤ 1.81).
  test("r7: doubling the r6 review's chain texts (4000 → 8000) less than triples the time — best of 3", () => {
    const src = (text) => P(`<button onclick=\${ () => { f("${text}") } }>b</button>`);
    const best = (s) => {
      let b = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        run(s, true);
        b = Math.min(b, performance.now() - t0);
      }
      return b;
    };
    const gens = {
      block_chain: (n) => "let a = 1 /*" + ",/*".repeat(n) + "*/" + " /**/".repeat(n) + " v",
      line_chain: (n) => "let a = 1 //" + ",//".repeat(n) + "\\n" + "//\\n".repeat(n) + " v",
      kw_chain: (n) => "/*" + " const/*".repeat(n) + "*/" + " /**/".repeat(n) + " v",
      respaced_chain: (n) => "let a = 1 / *" + ", / *".repeat(n) + "* /" + " / * * /".repeat(n) + " v",
      unclosed_br: (n) => "let a, " + "[".repeat(n) + " v",
      list_long: (n) => "let a" + ", v".repeat(n),
      unclosed_comment: (n) => "const /* ".repeat(n) + " v",
      list_line_comment: (n) => "let a, // ".repeat(n) + " v",
    };
    for (const [label, g] of Object.entries(gens)) {
      // each shape reads `v` (it follows a binder keyword): refused
      const small = run(src(g(3)), true);
      expect([label, /<v[:=]/.test(small.output), reasons(small)]).toEqual([label, false, expect.stringContaining(HIDDEN)]);
      const t1 = best(src(g(4000)));
      const t2 = best(src(g(8000)));
      expect([label, t1, t2, t2 / t1 < 3]).toEqual([label, t1, t2, true]);
    }
  }, 60000);
});

// #2325 r7 — the superset reading AS RULED (pa-ruled:S489-fix-s66-superset): "any name after a binder keyword
// anywhere in an impl#1 bare-expr / escape-hatch text (escapes decoded; literal boundaries, bracket depth and
// separators IGNORED) that is a cell name refuses that cell". r1–r6 read the binder positions (follow checks,
// bracket spans, comment skips); each review found a shape that hid one. r7 reads every identifier-character run
// after the first binder keyword: the r6 review's shapes (a `]` / `)` in a literal closing a pattern span early,
// NBSP / \v / \f / U+FEFF / U+2028 after the name, `* /` inside a comment, `{v}: T`) all refuse `v`.
describe("§38l #2325 r7 — the superset reading is one token scan: every name after a binder keyword", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  // the r6 review's e2e6.mjs context: the misread prefix (impl#1 reads the regex as a division, so the rest is text)
  const F = (s) => P(`\${ function h(s) { if (s) { s.trim() } /\\/x\\(/.test(s) ; ${s} } }`);
  const HIDDEN = "a declaration of `v` may be hidden inside the text of the statement";
  const refused = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HIDDEN)]);
    }
  };
  // the review's c1–c4.json shapes (the keyword-free control `return 1` is the written one, below)
  const SHAPES = {
    // finding 1: a `]` / `)` / `}` inside a literal closed the pattern span early
    str_rbrack: 'let a = 1, [v = "]"] = s; return a',
    str_rparen: 'let a = 1, [v = ")"] = s; return a',
    re_rbrack: "let a = 1, [v = /]/] = s; return a",
    obj_str_rbrack: 'let a = 1, {v = "]"} = s; return a',
    nest_str: 'let a = 1, [[v], w = "]"] = s; return a',
    tmpl_rbrack: "let a = 1, [v = `]`] = s; return a",
    kw_arr_str: 'const [w = "]", v] = s; return w',
    kw_obj_str: 'const {w = "}", v} = s; return w',
    kw_arr_paren: 'const [w = ")", v] = s; return w',
    kw_obj_tmpl: "const {w = `}`, v} = s; return w",
    kw_arr_re: "const [w = /]/, v] = s; return w",
    kw_obj_nested: 'const {w: {x = "}"}, v} = s; return w',
    catch_obj_str: 'try {} catch ({w = "}", v}) {} return 1',
    forof_str: 'for (const [w = "]", v] of s) {} return 1',
    kw_arr_charcode: 'const [w = s["]"], v] = s; return w',
    // finding 3: whitespace kinds after the name; `* /` inside a comment
    nbsp: "let a = 1, v\u00a0= 2; return a",
    vtab: "let a = 1, v\u000b= 2; return a",
    ff: "let a = 1, v\f= 2; return a",
    feff: "let a = 1, v\ufeff= 2; return a",
    ls2028: "let a = 1, v\u2028return a",
    cmt_fakeclose: "let a = 1, /* x * / y */ v = 2; return a",
    cmt_fakeclose_kw: "const /* x * / y */ v = 2; return 1",
    // NIT: a typed pattern / name
    pat_colon: "let a = 1, {v}: T = s; return a",
    name_colon: "let a = 1, v: number = 2; return a",
    // the rest of c1–c4 (r7: every name after a keyword, parameters included)
    ctrl_plain: "const v = 2; return v",
    ctrl_list: "let a = 1, v = 2; return a",
    fn_params: "function g(a, v) { return v } return g",
    fn_param1: "function g(v) { return v } return g",
    arrow_params: "const g = (a, v) => v; return g",
    arrow_one: "const g = v => v; return g",
    for_of_list: "for (let a = 0, v of s) {} return 1",
    catch_two: "try {} catch (v) {} return 1",
    rest_nested: "let a = 1, [b, [...v]] = s; return a",
    rest_obj_comp: "let a = 1, {[k]: b, ...v} = s; return a",
    rest_default_hole: "let a = 1, [, b = 2, ...v] = s; return a",
    tmpl_v: "let a = 1, v`x`; return a",
    excl: "let a = 1, v!; return a",
    linecmt_name: "let a = 1, v // note\nreturn a",
    linecmt_name_semi: "let a = 1, v // note\n; return a",
    blockcmt_name_nl: "let a = 1, v /* note */\nreturn a",
    linecmt_after_comma: "let a = 1, // note\n v = 2; return a",
    linecmt_kw: "const // note\n v = 2; return 1",
    nl_only: "let a = 1, v\nreturn a",
    crlf_linecmt: "let a = 1, v // note\r\nreturn a",
    linecmt_pattern_unclosed: "let a = 1, [v // ]\n] = s; return a",
    pat_eq_cmt: "let a = 1, [v] // c\n= s; return a",
    tmpl_nested: "return `${ (() => { let a = 1, v // c\n return a })() }`",
    nested_fn: "function v() { return 1 } return 1",
  };

  test("the r6 review's shapes behind the misread prefix (e2e6.mjs) refuse `v`, plain + twin, with the hidden-declaration reason", () => {
    for (const [label, d] of Object.entries(SHAPES)) refused(label, F(d));
  }, 30000);

  test("the r6 review's shapes in a string a handler passes (superset-only text) refuse `v`, plain + twin", () => {
    const H = (d) => P(`<button onclick=\${ () => { f(${JSON.stringify(d)}) } }>b</button>`);
    for (const [label, d] of Object.entries(SHAPES)) {
      // a string holding a `${` is a template interpolation in scrml markup text: skipped (tmpl_nested is pinned above)
      if (d.includes("${")) continue;
      // a `catch (v)` in a string is read by the precise re-read of a literal holding a separator too: refused
      // as an undecided `catch` parameter, which folds the superset-only hidden blocker (one blocker per cell)
      if (label === "catch_two") {
        for (const twin of [false, true]) {
          const r = run(H(d), twin);
          expect([label, twin, /<v[:=]/.test(r.output), reasons(r)]).toEqual([label, twin, false, expect.stringContaining("(line 4: a `catch` parameter)")]);
        }
        continue;
      }
      refused(label, H(d));
    }
  }, 30000);

  test("the review's whitespace / unicode boundaries: U+2029, U+3000, U+200B and a CR alone are run boundaries; ZWNJ / ZWJ / a unicode letter are not", () => {
    for (const [label, ws] of [["U+2029", "\u2029"], ["U+3000", "\u3000"], ["U+200B", "\u200b"], ["CR", "\r"], ["U+1680", "\u1680"]]) {
      refused(label, F(`let a = 1, v${ws}= 2; return a`));
    }
    // a run continued by an ID character is another name, not `v`: written (no other name is the cell)
    for (const [label, tail] of [["ZWNJ", "\u200c"], ["ZWJ", "\u200d"], ["e-acute", "\u00e9"], ["digit", "1"], ["dollar", "$"], ["underscore", "_"]]) {
      for (const twin of [false, true]) {
        const r = run(P(`<button onclick=\${ () => { f("let a = 1, v${tail} = 2") } }>b</button>`), twin);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
        expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, true]);
      }
    }
    // a unicode letter BEFORE the name likewise: `\u00e9v` is not `v`
    const r = run(P(`<button onclick=\${ () => { f("let a = 1, \u00e9v = 2") } }>b</button>`), true);
    expect(/<v[:=]/.test(r.output)).toBe(true);
  });

  test("escapes are decoded before the scan: `\\u0076`, `\\u{76}`, `\\x76` spell `v`; an escaped break separates", () => {
    const bs = "\\";
    for (const [label, esc] of [["u4", bs + "u0076"], ["u{}", bs + "u{76}"], ["x2", bs + "x76"]]) {
      refused(label, P(`<button onclick=\${ () => { f("let a = 1, ${esc} = 2") } }>b</button>`));
      // an escaped keyword opens the scan too
      refused(`${label} keyword`, P(`<button onclick=\${ () => { f("${bs}u006cet a = 1, v = 2") } }>b</button>`));
    }
    refused("escaped break", P(`<button onclick=\${ () => { f("let a = 1,${bs}nv = 2") } }>b</button>`));
  });

  test("the keyword gate: each binder keyword opens the scan; a name before the first keyword is not read; a word holding a keyword is no keyword", () => {
    for (const kw of ["const", "let", "lin", "var", "function", "fn", "catch", "class", "type"]) {
      refused(kw, P(`<button onclick=\${ () => { f("${kw} x; g(v)") } }>b</button>`));
    }
    for (const twin of [false, true]) {
      // `v` before the only keyword: not read
      const r = run(P(`<button onclick=\${ () => { f("g(v); const w = 1") } }>b</button>`), twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining("`v`")]);
      expect([twin, /<v[:=]/.test(r.output)]).toEqual([twin, true]);
      // no keyword token at all (`constant`, `letter`, `$let`, `let_`, `let1`): not read
      const r2 = run(P(`<button onclick=\${ () => { f("constant letter $let let_ let1 fnx typeof classes v") } }>b</button>`), twin);
      expect([twin, reasons(r2)]).toEqual([twin, expect.not.stringContaining("`v`")]);
      expect([twin, /<v[:=]/.test(r2.output)]).toEqual([twin, true]);
    }
  });

  test("a cell name is matched whole: `vv`, `v2`, `av` after a keyword do not refuse `v`; the cell named `vv` is refused by `vv`", () => {
    for (const twin of [false, true]) {
      const r = run(P(`<button onclick=\${ () => { f("let vv = 1, v2 = 2, av = 3") } }>b</button>`), twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining("`v`")]);
      expect([twin, /<v[:=]/.test(r.output)]).toEqual([twin, true]);
    }
    const src = `<program>\n<vv> = 1\n<p>\${@vv}</p>\n<button onclick=\${ () => { f("let vv = 1") } }>b</button>\n</program>\n`;
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([twin, /<vv[:=]/.test(r.output), reasons(r)]).toEqual([twin, false, expect.stringContaining("a declaration of `vv` may be hidden")]);
    }
  });

  test("the keyword-free control (`return 1`) is written, plain + twin", () => {
    for (const twin of [false, true]) {
      const r = run(F("return 1"), twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining("`v`")]);
      expect([twin, /<v[:=]/.test(r.output)]).toEqual([twin, true]);
    }
  });
});

// pa-ruled:S489-fix-s66-at-exempt (narrows pa-ruled:S489-fix-s66-superset): in the superset scan, an identifier
// run DIRECTLY preceded by `@` in the escape-decoded text is a cell reference, not a possible binder. Only the
// character right before the run counts; an escaped `\@` decodes to a space, so `\@v` is read as `v`.
describe("§38m #2325 r7 — `@v` after a binder keyword is a cell reference, not a possible binder", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = "a"\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const H = (text) => P(`<button onclick=\${ () => { f(${JSON.stringify(text)}) } }>b</button>`);
  const B = (body) => P(`<button onclick=\${ () => { ${body} } }>b</button>`);
  const HIDDEN = "a declaration of `v` may be hidden inside the text of the statement";
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, true]);
    }
  };
  const refused = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HIDDEN)]);
    }
  };

  test("a cell read / write `@v` after a keyword in a handler body is rewritten, plain + twin (the corpus shapes)", () => {
    written("const then @v", B("const n = @v + \"b\"; @v = n"));
    written("for const then @v", B("for (const i of [1, 2]) { @v = String(i) }"));
    written("function then @v", B("function g(x) { return x } @v = g(\"c\")"));
    written("string `x@v`", H("let a = 1; x@v"));
    // `@@v`: the run `v` is directly preceded by `@`
    written("@@v", H("let a = 1; @@v"));
    // an escaped `@` (`@`) decodes to `@` before the scan: exempt like a plain `@`
    // (a single backslash in the handler text: `f("let a = 1; \u0040v")` — H's JSON quoting would double it)
    written("\\u0040v", B('f("let a = 1; ' + "\\" + 'u0040v")'));
  });

  test("an escaped `\\@v`, `@ v` (a blank between), `@` earlier in the text, and a bare `v` beside `@v` stay refused, plain + twin", () => {
    // `\@` decodes to a space: ` v`
    refused("\\@v", B('f("let a = 1; ' + "\\" + '@v = 2")'));
    refused("@ v", H("let a = 1; @ v = 2"));
    refused("@\\tv", H("let a = 1; @\tv = 2"));
    refused("@ earlier", H("@ let a = 1; v = 2"));
    refused("@x then v", H("let a = @x; v = 2"));
    refused("@w.v", H("let a = @w.v"));
    refused("@v then bare v", H("const n = @v + 1; g(v)"));
    // a pattern's field key `v:` beside a default `@v` (the §38j control): refused by the key
    refused("{ v: w, a = @v }", B("const { v: w, a = @v } = o; g(w, a)"));
    // `@` after the run, not before it
    refused("v@", H("let a = 1; v@"));
  });
});

// s489-fix-s66-fu2 (#2325 r7 MED / LOW / NIT, and a `?`-propagation binder found on the way): binders no reading
// saw. MED: a keyword-less `for (v of s)` and a bare `v = 2` / `v += 1` / `v++` in text impl#1 holds (a handler
// arrow body, a run behind the misread prefix) — `for` opens the superset gate, and a bare name assigned or
// updated (not after `.` / `@`) is read before it. LOW: a match / error arm's binder (`.Some(v) :>`, `!{
// .Transport(v) :> … }`) in every context — read from the file's text (impl#1 drops a paren-free `.Transport v :>`
// arm). NIT: an identifier spelled with a `\u` escape (impl#1 reads `let v` as `u0076`). Each refuses the
// cell in every mode.
describe("§38n s489-fix-s66-fu2 — keyword-less `for` / assignment, arm binders, escaped identifiers, `?` binders", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  // a clean function body (impl#1 parses it into nodes)
  const N = (s) => P(`\${ function h(s) { ${s} } }`);
  // the misread prefix (impl#1 reads the regex as a division, so the rest is one `bare-expr` text)
  const F = (s) => P(`\${ function h(s) { if (s) { s.trim() } /\\/x\\(/.test(s) ; ${s} } }`);
  // a handler arrow body (impl#1 holds it as text)
  const B = (s) => P(`<button onclick=\${ () => { ${s} } }>b</button>`);
  const HIDDEN = "a declaration of `v` may be hidden inside the text of the statement";
  const ARM = "a match / error-arm binder";
  const refused = (label, src, why) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(why)]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };

  test("MED: a keyword-less `for (v of s)` / `for (v in s)` in a handler body and behind the misread prefix — `for` opens the gate", () => {
    for (const [ctx, W] of [["handler", B], ["misread prefix", F]]) {
      refused(`${ctx}: for-of`, W("for (v of s) {} return 1"), HIDDEN);
      refused(`${ctx}: for-of, a body`, W("for (v of s) { g(v) } return 1"), HIDDEN);
      refused(`${ctx}: for-in`, W("for (v in s) {} return 1"), HIDDEN);
    }
  });

  test("MED: a bare `v` assigned / updated (no keyword) — every assignment operator, `++` / `--` either side, a destructuring default, comments / line breaks before the operator, an escaped name", () => {
    const shapes = {
      assign: "v = 2; return v",
      assign_then_kw: "v = 2; let a = 1; return a",
      at_then_bare: "@v = 3; v = 2; return 1",
      plus: "v += 1", minus: "v -= 1", times: "v *= 2", div: "v /= 2", mod: "v %= 2", pow: "v **= 2",
      shl: "v <<= 1", shr: "v >>= 1", ushr: "v >>>= 1", and: "v &= 1", or: "v |= 1", xor: "v ^= 1",
      land: "v &&= 1", lor: "v ||= 1", nullish: "v ??= 1",
      post_inc: "v++", post_dec: "v --", pre_inc: "++v", pre_dec: "-- v",
      obj_default: "({ v = 1 } = o)", arr_default: "[v = 1] = s",
      block_comment: "v /* c */ = 2", line_comment: "v // c\n= 2", line_break: "v\n= 2",
      // impl#1's re-joined text of a misread run spaces `/` (`v / = 2`, `v / * c * / = 2`): read either way
      spaced_div: "v / = 2", spaced_comment: "v / * c * / = 2", spaced_inc: "v + +", spaced_pre_dec: "- - v",
      spaced_pow: "v * * = 2", spaced_shr: "v > > = 1", spaced_ushr: "v > > > = 1", spaced_nullish: "v ? ? = 1", spaced_land: "v & & = 1",
      escaped: "\\u0076 = 2", escaped_braced: "\\u{76} += 1",
      no_space: "g();v=2",
    };
    for (const [label, s] of Object.entries(shapes)) {
      refused(`handler: ${label}`, B(s), HIDDEN);
      refused(`misread prefix: ${label}`, F(s), HIDDEN);
    }
  }, 30000);

  test("MED controls: a member / cell write, a comparison, an arrow parameter — the cell is still rewritten (handler body)", () => {
    for (const [label, s] of Object.entries({
      member: "o.v = 2", member_spaced: "o . v = 2", member_line: "o\n.v = 2", cell: "@v = 2", cell_update: "@v++",
      eq: "g(w == 2)", eqq: "g(w === 2)", le: "g(@v <= 2)", ge: "g(@v >= 2)", ne: "g(@v != 2)",
      arrow_param: "g(w => w)", arrow_params: "g((a, w) => a)", other_name: "w = 2; w++",
    })) written(label, B(s));
    // the bare `v` controls (a read, a comparison, an arrow parameter): no assignment, no keyword
    for (const [label, s] of Object.entries({ eq_v: "g(v == 2)", le_v: "g(v <= 2)", ne_v: "g(v !== 2)", arrow_v: "g(v => 1)", arrow_v_paren: "g((v) => 1)" })) written(label, B(s));
    // template text `v=${…}` is not an assignment (JS has no `v = ${…}` outside a template); an HTML `for=` in a
    // string does not open the gate (a `for` opens it only as a loop head: `for (` / `for await (`)
    written("template v=${}", B("g(`v=${@v}`)"));
    written("template v = ${}", B("g(`v = ${@v} w`)"));
    written("html for=", B('meta.emit("<label for=\\"x\\">v</label>")'));
    written("word for", B('g("made for v")'));
  });

  test("MED: `for` opens the gate only as a loop head — `for (`, `for await (`, a comment or line break between", () => {
    for (const [label, s] of Object.entries({ paren: "for (v of s) {}", await: "for await (v of s) {}", comment: "for /* c */ (v of s) {}", line: "for\n(v of s) {}" })) {
      refused(`handler: ${label}`, B(s), HIDDEN);
    }
  });

  test("LOW: a match / error arm binder named like the cell — in a clean body, a handler and behind the misread prefix; `:>` / `=>` / `->`, paren-free, product, inline, escaped", () => {
    const shapes = {
      match_block: "match s { .Some(v) :> { return v } else :> { return 0 } }",
      match_inline: "const r = match s { .Some(v) :> v + 1 else :> 0 }; return r",
      err_arm: "g(s) !{ .Transport(v) :> { return v } }",
      err_arm_inline: "const q = g(s) !{ .Transport(v) :> 2 }; return q",
      err_paren_free: "const q = g(s) !{ .Transport v :> 2 }; return q",
      legacy_fat: "match s { .Some(v) => v else => 0 }",
      legacy_thin: "match s { .Some(v) -> v else -> 0 }",
      product: "match (s, s) { (.Some(v), .None) :> { return 1 } else :> { return 0 } }",
      two_binders: "match s { .Pair(a, v) :> a else :> 0 }",
      comment_before_arrow: "match s { .Some(v) /* c */ :> v else :> 0 }",
    };
    for (const [label, s] of Object.entries(shapes)) {
      refused(`clean body: ${label}`, N(s), ARM);
      refused(`handler: ${label}`, B(s), "`v`");
      refused(`misread prefix: ${label}`, F(s), "`v`");
    }
    refused("escaped binder", N("match s { .Some(\\u0076) :> 1 else :> 0 }"), "`v`");
    // the arm binder is E-NAME-COLLIDES-STATE (SPEC §6.1.3 "loop / arm / `given` binders")
    expect(reasons(run(N(shapes.match_block), false))).toContain("E-NAME-COLLIDES-STATE");
  }, 30000);

  test("LOW controls: an arm binding another name, a function's parameter list before `->` (a return type) — the cell is still rewritten", () => {
    written("arm binds w", N("match s { .Some(w) :> { return w } else :> { return 0 } }"));
    // a cell after `given` (`given @v :>`, a presence guard on the cell) and a variant named like the cell (`.v :>`):
    // no binder read (the cell may still be refused for its `int` / `number` use — not by these readings)
    for (const [label, src] of Object.entries({
      "given @v :>": N("given @v :> { s.trim() }"), "variant .v :>": N("match s { .v :> 1 else :> 0 }"), "given @v, handler": B("given @v :> { f() }"),
    })) {
      for (const twin of [false, true]) {
        const r = reasons(run(src, twin));
        expect([label, twin, r.includes(ARM) || r.includes(HIDDEN)]).toEqual([label, twin, false]);
      }
    }
    written("err arm binds w", N("g(s) !{ .Transport(w) :> { return 1 } }"));
    written("fn param + return type", P("${ fn k(v: number) -> number { return 1 } }"));
    written("function param + return type", P("${ function k(v: number) -> number { return 1 } }"));
    written("generator function param", P("${ function* k(v: number) -> number { return 1 } }"));
  });

  test("NIT: an identifier spelled with a `\\u` escape — impl#1 reads `let \\u0076` as `u0076` — refuses the cell named by the decoded spelling", () => {
    const ESC = "spells `v` with a `\\u` escape";
    refused("let \\u0076", N("let \\u0076 = 2; return 1"), ESC);
    refused("let \\u{76}", N("let \\u{76} = 2; return 1"), ESC);
    refused("a use, no declaration", N("return \\u0076"), ESC);
    refused("const at file scope", P("${ const \\u0076 = 2 }"), ESC);
    // the line of the escaped identifier is named
    expect(reasons(run(N("let \\u0076 = 2; return 1"), false))).toContain("the identifier at line 4 spells `v`");
    // an escape that spells another name, or no identifier, refuses nothing here
    written("\\u0077", N("let \\u0077 = 2; return 1"));
    written("a string escape", N('return "\\u00e9"'));
  });

  test("a `const v = f()?` / `let v = f()?` (impl#1's `propagate-expr`) is a local named like the cell", () => {
    const PROP = "a `const` / `let` bound by `?` propagation";
    refused("const ?", N("const v = g(s)?; return 1"), PROP);
    refused("let ?", N("let v = g(s)?; return 1"), PROP);
    written("const w ?", N("const w = g(s)?; return 1"));
    written("bare ?", N("g(s)?; return 1"));
  });
});

// #2356 r1 (the S239 review of s489-fix-s66-fu2): two closures were bypassable, plus three gaps. MED-1: the member
// test skipped back over whitespace only, so a `//` comment ending in `.` (`// reset.\nv = 2`) or a spread `...v`
// made `v` look like a member — now a dot inside a possible comment is not one, and a member dot is a single `.`
// after an identifier / `)` / `]` (`memberReader`); a comment between the dot and the name is not looked through
// (`o./* c */v = 2` stays refused, as at base — looking through it would newly write a cell base refused). MED-2: a `?`-propagation binding
// was read only as a string (`const { v } = g(s)?` read nothing). LOW-3: a keyword-less destructuring /
// parenthesized assignment (`[a, v] = s`, `({ a: v } = s)`, `(v) = 2`). LOW-4: a `given v = s :>` rebind head.
// NIT: a product arm with `->` (`(a, v) -> 1`); mutant pins (M8 mid-run escape, M13 single `+` / `-`, M14 a `)`
// with no `(`, M18 an astral identifier). Each refuses the cell in every mode (flag off / twin).
describe("§38o #2356 r1 — comment / spread dots, `?` destructuring, keyword-less patterns, `given` rebind, `->` products", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const N = (s) => P(`\${ function h(s) { ${s} } }`);
  const F = (s) => P(`\${ function h(s) { if (s) { s.trim() } /\\/x\\(/.test(s) ; ${s} } }`);
  const B = (s) => P(`<button onclick=\${ () => { ${s} } }>b</button>`);
  const HIDDEN = "a declaration of `v` may be hidden inside the text of the statement";
  const ARM = "a match / error-arm binder";
  const GIVEN = "a `given` rebind binder";
  const refused = (label, src, why) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(why)]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };

  test("MED-1: a dot ending a comment, or the last of a `...`, is no member dot — `v` is assigned as a bare name (handler, misread prefix)", () => {
    const shapes = {
      line_comment_period: "// reset the counter.\nv = 2; return v",
      line_comment_period_inc: "// bump.\nv++",
      line_comment_period_plus: "// bump.\nv += 1",
      line_comment_period_crlf: "// bump.\r\nv = 2",
      spaced_line_comment_period: "/ / bump.\nv = 2",
      two_comment_lines: "// a.\n// b\nv = 2",
      block_comment_period: "/* reset. */ v = 2",
      block_comment_lines: "/* reset\n the counter. */\nv = 2",
      // a URL in a string reads as a line comment; the block opener after it is still read (fail closed)
      url_then_block: "g(\"http://x\"); /* a\n a. /* b */ v = 2",
      spread_assign: "g(...v = [1]); return 1",
      spread_update: "g(...v++)",
      spread_spaced: "g(. . .v = [1])",
      spread_comment: "g(.../* c */v = [1])",
      // a comment between a member dot and the name is not looked through (fail closed, as at base)
      member_comment: "o./* c */v = 2", member_line_comment: "o.\n// c\nv = 2",
    };
    for (const [label, s] of Object.entries(shapes)) {
      refused(`handler: ${label}`, B(s), HIDDEN);
      refused(`misread prefix: ${label}`, F(s), HIDDEN);
    }
    // every JS line terminator ends a line comment — `\r` alone, U+2028, U+2029 (in a handler's text: impl#1's own
    // reading of a function body runs such a comment to the next `\n` and rejects the file)
    for (const [label, s] of Object.entries({ cr: "// bump.\rv = 2", ls: "// bump.\u2028v = 2", ps: "// bump.\u2029v = 2" })) refused(`handler: ${label}`, B(s), HIDDEN);
  }, 30000);

  test("MED-1: in the arm reading too, a dot ending a line comment or a `...` is no variant dot — `.Pair(a, // first.\\nv) :>`, `.Pair(...v) :>`", () => {
    for (const [label, s] of Object.entries({
      comment_period: "match s { .Pair(a, // first.\nv) :> a else :> 0 }",
      block_comment_period: "match s { .Pair(a, /* first. */ v) :> a else :> 0 }",
      rest: "match s { .Pair(...v) :> 1 else :> 0 }",
    })) {
      refused(`clean body: ${label}`, N(s), ARM);
      refused(`handler: ${label}`, B(s), "`v`");
    }
  }, 30000);

  test("MED-1 controls: a member dot through whitespace or a line break, after `)` / `]` / a cell — still rewritten", () => {
    for (const [label, s] of Object.entries({
      member: "o.v = 2", member_spaced: "o . v = 2", member_line: "o\n.v = 2", member_line_after: "o.\nv = 2",
      after_call: "f().v = 2", after_index: "a[0].v = 2", cell_member: "@w.v = 2",
      comment_then_member: "// note.\no.v = 2", period_in_comment_then_member: "/* a. */ o.v++",
      // a `//` earlier on the member's own line (a URL in a string) does not unmake the member: no line break crossed
      url_same_line: "g(\"http://x\"); o.v = 2", url_same_line_spaced: "g(\"http://x\"); o . v = 2",
    })) written(label, B(s));
    // a variant named like the cell after a comment (`.v :>`): no binder (the arm reading's variant dot)
    for (const twin of [false, true]) {
      const r = reasons(run(N("match s { // x\n.v :> 1 else :> 0 }"), twin));
      expect([twin, r.includes(ARM)]).toEqual([twin, false]);
    }
  });

  test("MED-2: a `?`-propagation DESTRUCTURING binding (impl#1's `propagate-expr` with a pattern) is a local named like the cell", () => {
    const PROP = "a `const` / `let` bound by `?` propagation";
    for (const [label, s] of Object.entries({
      obj: "const { v } = g(s)?; return 1", renamed: "const { x: v } = g(s)?; return 1", arr: "let [a, v] = g(s)?; return 1",
      arr_rest: "const [...v] = g(s)?; return 1", obj_rest: "const { ...v } = g(s)?; return 1", nested_obj: "const { a: { v } } = g(s)?; return 1",
      nested_arr: "const [[v]] = g(s)?; return 1", hole: "const [, v] = g(s)?; return 1", default: "const { v = 1 } = g(s)?; return 1",
    })) refused(label, N(s), PROP);
    // a field NAMED `v` bound to another name, another name, no binding: nothing of `v`
    written("{ v: w }", N("const { v: w } = g(s)?; return 1"));
    written("{ w }", N("const { w } = g(s)?; return 1"));
    written("[a, w]", N("let [a, w] = g(s)?; return 1"));
  });

  test("MED-2: `knownDestructure` accepts only the pattern shapes impl#1 builds — any other shape is refused, never read as binding nothing", () => {
    const { knownDestructure } = FIX_S66;
    const name = (n) => ({ kind: "name", name: n });
    const prop = (f, b) => ({ kind: "name", fieldName: f, bindName: b });
    expect(knownDestructure({ kind: "destructure-object", properties: [prop("x", "v")] })).toBe(true);
    expect(knownDestructure({ kind: "destructure-array", elements: [{ kind: "hole" }, name("v")], rest: "r" })).toBe(true);
    expect(knownDestructure({ kind: "destructure-array", elements: [{ kind: "nested", pattern: { kind: "destructure-object", properties: [], rest: "v" } }] })).toBe(true);
    for (const [label, pat] of Object.entries({
      other_kind: { kind: "destructure-tuple", elements: [name("v")] },
      no_kind: { elements: [name("v")] },
      object_rest: { kind: "destructure-array", elements: [], rest: { kind: "name", name: "v" } },
      unknown_element: { kind: "destructure-array", elements: [{ kind: "computed", raw: "v" }] },
      unknown_property: { kind: "destructure-object", properties: [{ kind: "computed", key: "k", bindName: "v" }] },
      name_not_string: { kind: "destructure-array", elements: [{ kind: "name", name: { v: 1 } }] },
      bindName_missing: { kind: "destructure-object", properties: [{ kind: "name", fieldName: "v" }] },
      nested_unknown: { kind: "destructure-object", properties: [{ kind: "nested", fieldName: "a", pattern: { kind: "x" } }] },
      elements_not_array: { kind: "destructure-array", elements: "v" },
      null_element: { kind: "destructure-array", elements: [null] },
    })) expect([label, knownDestructure(pat)]).toEqual([label, false]);
  });

  test("LOW-3: a keyword-less destructuring / parenthesized assignment target binds or writes `v` (handler, misread prefix, clean body)", () => {
    const shapes = {
      arr: "[v] = s", arr_two: "[a, v] = s", arr_rest: "[...v] = s", arr_nested: "[[v]] = s", arr_hole: "[, v] = s",
      obj: "({ v } = s)", obj_renamed: "({ a: v } = s)", obj_rest: "({ ...v } = s)", obj_nested: "({ a: { v } } = s)",
      paren: "(v) = 2", paren_twice: "((v)) += 1", paren_post_inc: "(v)++", paren_pre_dec: "--(v)", paren_comment: "(v) /* c */ = 2",
      after_if: "if (s) [v] = s", after_return: "return [v] = s", after_else: "if (s) {} else (v) = 2",
      chained: "a = [v] = s", line_break_index: "g()\n[v] = s",
      // a bracket in a literal pairs the closer with an opener INSIDE the pattern: the blanked reading spans the whole
      stray_open: "[v, w = \"[\"] = s", stray_paren: "[v, w = \")\"] = s", stray_obj: "({ v, w = \"[\" } = s)",
    };
    // a closer pairing no opener (or one of another kind) before `=`: every run before it reads (fail closed)
    refused("handler: unpaired closer", B("g(1); v ] = s"), HIDDEN);
    // the misread prefix on its own line (the r1 sweep's `ifblk_nl`): impl#1 holds the rest of the body as a STRING
    // whose re-joined text spells the line breaks `\n` — read with them as line breaks, the `[` after one opens a
    // pattern, not an index of `.test(s)`
    for (const re of ["\\/\\/'", "\\/\\('", "\\/\\/\""]) {
      refused(`misread prefix, line breaks: /${re}/`, P(`\${ function h(s) { if (s) { s.trim() } /${re}/.test(s)\n [a, v] = s\n s.trim() } }`), HIDDEN);
    }
    for (const [label, s] of Object.entries(shapes)) {
      refused(`handler: ${label}`, B(s), HIDDEN);
      refused(`misread prefix: ${label}`, F(s), HIDDEN);
      refused(`clean body: ${label}`, N(s), HIDDEN);
    }
  }, 60000);

  test("LOW-3 controls: an index / call target, a property KEY named `v`, a comparison, an arrow's parameters — still rewritten", () => {
    for (const [label, s] of Object.entries({
      index: "a[v] = 1", index_after_call: "g()[v] = 1", index_after_index: "a[0][v] = 1", index_cell: "@w[v] = 1",
      index_after_call_head: "g(s)[v] += 1", key: "({ v: w } = s)", key_spaced: "({ v : w } = s)",
      compare: "g((v) == 2)", compare_le: "g([v] <= 2)", arrow: "g((v) => 1)", arrow_obj: "g(({ v }) => 1)", call: "g(v)",
    })) written(label, B(s));
    written("parsed: a key named `v`", N("const q = ({ v: w } = s); return q"));
    written("parsed: a member", N("o.v = 1; return 1"));
    // a CELL in a pattern (`({ x: @v } = s)` writes the cell — refused for its `int` / `number` use, never as a binder)
    for (const [label, src] of Object.entries({ handler: B("({ x: @v } = s)"), parsed: N("const q = ({ x: @v } = s); return q") })) {
      for (const twin of [false, true]) expect([label, twin, reasons(run(src, twin)).includes(HIDDEN)]).toEqual([label, twin, false]);
    }
  });

  test("LOW-3: a bare-name assignment / update inside an expression impl#1 PARSES (its `assign` / `unary` node) — `return v = 2`, `const q = ({ a: v } = s)`", () => {
    for (const [label, s] of Object.entries({
      return_assign: "return v = 2", return_compound: "return v += 1", return_paren: "return (v) = 2", return_arr: "return [v] = s",
      chained: "a = [v] = s", const_init: "const a = (v = 2); return a", const_obj: "const q = ({ a: v } = s); return q",
      const_obj_rest: "const q = ({ ...v } = s); return q", return_post: "return v++", return_pre_paren: "return --(v)",
    })) refused(`clean body: ${label}`, N(s), HIDDEN);
  }, 30000);

  test("LOW-4: a `given v = s :>` rebind head (SPEC §6.1.3: `given` binders) refuses the cell — every context, either separator", () => {
    for (const [label, s] of Object.entries({
      colon: "given v = s :> { return v }",
      brace: "given v = s { return v }",
      fat: "given v = s => { return v }",
      comment: "given /* c */ v /* c */ = s :> { return v }",
    })) {
      refused(`clean body: ${label}`, N(s), GIVEN);
      refused(`handler: ${label}`, B(s), "`v`");
      refused(`misread prefix: ${label}`, F(s), "`v`");
    }
    refused("markup ${}", P(`<div>\${ given v = s :> { g(v) } }</div>`), GIVEN);
    expect(reasons(run(N("given v = s :> { return v }"), false))).toContain("E-NAME-COLLIDES-STATE");
    // another name, a cell rebound from (`given w = @v`), a comparison: no `given` binder of `v`
    written("given w", N("given w = s :> { return w }"));
    // (`given v == s` / `given v => …`: a comparison / the legacy presence separator — no `=` rebind)
    for (const [label, s] of Object.entries({ "given w = @v": "given w = @v :> { return w }", "given w == v": "given w = s :> { return w == v }", "o.given v = s": "o.given v = s", "given v == s": "given v == s :> { g() }", "given v =>": "given v => { g() }" })) {
      for (const twin of [false, true]) expect([label, twin, reasons(run(N(s), twin)).includes(GIVEN)]).toEqual([label, twin, false]);
    }
  }, 30000);

  test("NIT: `->` after a group not preceded by an identifier is an arm (a product `(a, v) -> 1`), not a JS arrow; a function's return type stays a parameter list", () => {
    refused("product thin", N("match (s, s) { (a, v) -> 1 else -> 0 }"), ARM);
    refused("product thin, handler", B("match (s, s) { (a, v) -> 1 else -> 0 }"), "`v`");
    written("fn return type", P("${ fn k(v: number) -> number { return 1 } }"));
    written("arrow params", B("g((a, v) => a)"));
  });

  test("mutant pins (M8 / M13 / M14 / M18): a mid-run escape, a single `+` / `-`, a `)` with no `(`, an astral identifier", () => {
    // M8: an escape in the MIDDLE of an identifier (`va` spells `va`) — not only one starting it
    const VA = (b) => `<program>\n<va> = 1\n<p>\${@va}</p>\n\${ function h(s) { ${b} } }\n</program>\n`;
    for (const twin of [false, true]) {
      const r = run(VA("let v\\u0061 = 2; return 1"), twin);
      expect([twin, /<va[:=]/.test(r.output), reasons(r)]).toEqual([twin, false, expect.stringContaining("spells `va` with a `\\u` escape")]);
    }
    // M13: one `+` / `-` before a name is no update (`a + v`, `-v`): a precision control
    for (const [label, s] of Object.entries({ plus: "g(a + v)", minus: "g(a - v)", neg: "g(-v)", unary_plus: "return +v", plus_line: "g(a +\nv)" })) written(label, B(s));
    // M14: a `)` with no `(` before an arm arrow reads EVERY run before it (fail closed) — here one in a comment
    refused("unmatched `)`", N("g(s) // a stray v) :> note\n return 1"), ARM);
    // M18: an astral identifier character ends the variant's name (`.A𝑥(v) =>`): its low surrogate is an identifier
    // character, so the group follows a run (a variant), not an arrow function's parameter list
    refused("astral variant", N("match s { .A\u{1D465}(v) => 1 else => 0 }"), ARM);
  }, 30000);

  // The r1 readings are linear: doubling each chain text (4000 → 8000 units) less than triples the time, best of 3.
  // Whole fixS66 — so only shapes impl#1's own front end reads linearly: a `/* a. */` chain, a `[[[…v…]]]` nest and
  // a long run of blanks after `given` are super-linear at base 0f9c5a531 too (measured, theRog, 2000 / 4000 / 8000:
  // 107 / 278 / 930 ms, 167 / 570 / 2242, 16 / 36 / 113 — head the same within noise); the readings themselves were
  // measured linear on those shapes directly (the review's lin.mjs harness, r1 report).
  test("r1: doubling the new readings' chain texts (4000 → 8000) less than triples the time — best of 3", () => {
    const src = (text) => B(`g(1); ${text}`);
    const best = (s) => {
      let b = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        run(s, true);
        b = Math.min(b, performance.now() - t0);
      }
      return b;
    };
    const gens = {
      comment_periods: (n) => "// a.\n".repeat(n) + "v = 2",
      url_chain: (n) => "g(\"http://x\"); /* a\n a. ".repeat(n) + "*/ v = 2",
      member_chain: (n) => "o.w = 1; ".repeat(n) + "v = 2",
      spreads: (n) => "g(...w); ".repeat(n) + "v = 2",
      patterns: (n) => "[a] = s; ".repeat(n) + "[v] = s",
      paren_chain: (n) => "(".repeat(n) + "v" + ")".repeat(n) + " = 2",
      index_chain: (n) => "a" + "[0]".repeat(n) + " = 1; [v] = s",
      stray_quotes: (n) => "[v" + ", w = \"[\"".repeat(n) + "] = s",
      givens: (n) => "given w = s :> {} ".repeat(n) + "given v = s :> {}",
    };
    for (const [label, g] of Object.entries(gens)) {
      const small = run(src(g(3)), true);
      expect([label, /<v[:=]/.test(small.output)]).toEqual([label, false]);
      const t1 = best(src(g(4000)));
      const t2 = best(src(g(8000)));
      expect([label, t1, t2, t2 / t1 < 3]).toEqual([label, t1, t2, true]);
    }
  }, 120000);
});

// s489-fix-s66-fu3 (#2356 r0 / r1 follow-ups). (1) A GUARDED arm's binder (`.Some(v) if v > 0 :>`) was converted
// though `v` shadows the cell (pre-existing, every context): the arm reading took a group / run only when an arm
// arrow followed it directly — now a group / run followed by an `if` guard that reaches an arm arrow at its own
// depth (`guardsReachingArrow`) reads too, whatever the arrow. (2) LOW-B: a `[` / `(` after a lone `\r` / U+2028 /
// U+2029 line break is a pattern, not an index (`assignTargetSpans`), and impl#1's tree of such a statement (an
// index — it reads past the break) is backed by a file-text reading. (3) LOW-A: an escaped `given` keyword
// (`given v = s :>`) is refused by the decoded `given` reading — #2356's "N21 equivalent" note was wrong.
describe("§38p s489-fix-s66-fu3 — guarded arm binders, non-`\\n` line breaks before a pattern, an escaped `given`", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const CTX = {
    "clean body": (s) => P(`\${ function h(s) { ${s} } }`),
    "misread prefix": (s) => P(`\${ function h(s) { if (s) { s.trim() } /\\/x\\(/.test(s) ; ${s} } }`),
    handler: (s) => P(`<button onclick=\${ () => { ${s} } }>b</button>`),
    "top-level ${}": (s) => P(`\${ ${s} }`),
    lambda: (s) => P(`\${ const f = (s) => { ${s} } }`),
    "switch case": (s) => P(`\${ function h(s) { switch (s) { case 1: ${s} } } }`),
  };
  const ARM = "a match / error-arm binder";
  const GIVEN = "a `given` rebind binder";
  const refused = (label, src, why) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      if (why) expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(why)]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };

  test("(1) a guarded arm's binder refuses the cell — every arm arrow, nested patterns, guards with parens / calls / lambdas, paren-free, every context", () => {
    const shapes = {
      colon: "return match s { .Some(v) if v > 0 :> 1 else :> 0 }",
      fat: "return match s { .Some(v) if v > 0 => 1 else => 0 }",
      thin: "return match s { .Some(v) if v > 0 -> 1 else -> 0 }",
      call_guard: "return match s { .Some(v) if ok(v) && v > g(1) :> 1 else :> 0 }",
      paren_then_more: "return match s { .Some(v) if (s) && v > 0 :> 1 else :> 0 }",
      lambda_guard: "return match s { .Some(v) if xs.some((x) => x > 0) :> 1 else :> 0 }",
      nested: "return match s { .Some(.Pair(a, v)) if a > 0 :> 1 else :> 0 }",
      nested_inner: "return match s { .Pair(a, .Some(v)) if a > 0 => 1 else => 0 }",
      product: "return match (s, s) { (a, v) if a > 0 -> 1 else -> 0 }",
      comment: "return match s { .Some(v) /* c */ if v > 0 :> 1 else :> 0 }",
      line_breaks: "return match s { .Some(v)\n  if v > 0\n  :> 1 else :> 0 }",
      block_body: "return match s { .Some(v) if v > 0 :> { return 1 } else :> 0 }",
      // a `;` / `(` / `)` in a string in the guard: the blanked reading still reaches the arrow
      str_semi: "return match s { .Some(v) if v == \";\" :> 1 else :> 0 }",
      str_open: "return match s { .Some(v) if v == \"(\" :> 1 else :> 0 }",
      str_close: "return match s { .Some(v) if v == \")\" :> 1 else :> 0 }",
      error_arm: "g(s) !{ .Bad(v) if v > 0 :> 1 }",
      paren_free: "g(s) !{ .Transport v if v > 0 :> 1 }",
      escaped_if: "return match s { .Some(v) \\u0069f v > 0 :> 1 else :> 0 }",
    };
    for (const [label, s] of Object.entries(shapes)) for (const [c, wrap] of Object.entries(CTX)) refused(`${c}: ${label}`, wrap(s), "`v`");
    // the arm reading names it (a clean body's tree holds no other reading of the guarded arm)
    refused("clean body: colon (reason)", CTX["clean body"](shapes.colon), ARM);
    refused("clean body: fat (reason)", CTX["clean body"](shapes.fat), ARM);
    refused("clean body: paren_free (reason)", CTX["clean body"](shapes.paren_free), ARM);
  }, 120000);

  test("(1) controls — a guard binding another name, a JS `if` after a call / member, a word starting `if`: still rewritten", () => {
    for (const [label, s] of Object.entries({
      other_binder: "return match s { .Some(x) if x > 0 :> 1 else :> 0 }",
      call_then_if: "g(v)\nif (s) { h() }\nreturn 1",
      call_then_if_then_arm: "g(v)\nif (s) { return 2 }\nreturn match s { .A :> 1 else :> 0 }",
      member_then_if: "o.v\nif (s) { h() }; return 1",
      iffy: "g(s.if); const iffy = 1; return iffy",
      // the guard reading stops at a `;` at its depth, and counts only an arrow at its own depth
      semi_then_arrow: "g(v)\nif (s) h(); const f = (x) => x; return 1",
      arrow_deeper: "g(v)\nif (s) { xs.map((x) => x) }\nreturn 1",
      // a word that only STARTS with `if` is no guard (`iff = (x) => x`)
      if_prefix_word: "g(v)\niff = (x) => x; return 1",
    })) written(label, CTX["clean body"](s));
    // a `)` with no `(` followed by a guard that reaches an arrow reads every run before it (fail closed)
    refused("unmatched `)` + guard", CTX["clean body"]("g(s) // a stray v) if 1 :> note\n return 1"), ARM);
  }, 60000);

  test("(2) LOW-B: a lone `\\r` / U+2028 / U+2029 before a destructuring / parenthesized target is a line break (a pattern, not an index) — every context", () => {
    const shapes = {
      cr: "g(s)\r[a, v] = s; return 1",
      ls: "g(s)\u2028[a, v] = s; return 1",
      ps: "g(s)\u2029[a, v] = s; return 1",
      cr_paren: "g(s)\r(v) = 2; return 1",
    };
    for (const [label, s] of Object.entries(shapes)) for (const [c, wrap] of Object.entries(CTX)) refused(`${c}: ${label}`, wrap(s), "`v`");
    // impl#1 parses `g(s)\r[a, v] = s` as an index in a clean body: the file-text reading names it
    refused("clean body: cr (reason)", CTX["clean body"](shapes.cr), "after a `\\r` / U+2028 / U+2029 line break");
    // controls: an index / call with no line break between (`g(s)[a, v] = s`, `a [v] = s`) writes no bare `v`
    written("index", CTX.handler("g(s)[a, v] = s; return 1"));
    written("index, spaced", CTX.handler("a [v] = s; return 1"));
    written("index, clean body", CTX["clean body"]("g(s)[a, v] = s; return 1"));
  }, 120000);

  test("(2) LOW-B: a `//` comment ends at a lone `\\r` / U+2028 too — read IN ADDITION to the `\\n` reading (a union), never instead", () => {
    // newly refused (handler text): the comment ends at the `\r`, and what follows is code
    for (const [label, s] of Object.entries({
      assign: "v // c\r= 2; return 1",
      assign_ls: "v // c\u2028= 2; return 1",
      arm: "return match s { .Some(v) // c\r:> 1 else :> 0 }",
      guarded_arm: "return match s { .Some(v) // c\r if v > 0 :> 1 else :> 0 }",
      given: "given v // c\r= s :> { return 1 }",
      for_head: "for // c\r(v of s) {} return 1",
      paren: "(v) // c\r= 2; return 1",
    })) refused(`handler: ${label}`, CTX.handler(s), "`v`");
    // a skip that ends at the `\r` lands on the `:` — a property KEY read alone would write the cell; the `\n`
    // reading keeps it refused (as at base)
    for (const [label, s] of Object.entries({
      key: "({ v // c\r: w } = s); return 1",
      key_ls: "({ v // c\u2028: w } = s); return 1",
      key_spaced: "({ v // c\r : w } = s)",
    })) refused(`handler: ${label}`, CTX.handler(s), "`v`");
  }, 60000);

  test("(3) LOW-A: an escaped `given` keyword (`\\u0067iven v = s :>`) is a `given` rebind — refused in twin mode too (kills #2356's N21)", () => {
    for (const c of ["clean body", "switch case"]) {
      const r = run(CTX[c]("\\u0067iven v = s :> { return 1 }"), true);
      expect([c, /<v[:=]/.test(r.output), reasons(r)]).toEqual([c, false, expect.stringContaining(GIVEN)]);
    }
  });

  // Whole fixS66, doubling 4000 → 8000 less than triples the time, best of 3 (the new readings: guard resolution,
  // the non-`\n` break reading). A chain of guards all pending at one depth (`g(w) if g(w) if … :>`) or of
  // paren-free ones (`w if w if …`) is super-linear in impl#1's own front end at base 4fb36e7a1 too (measured,
  // theRog, handler context, 2000 / 4000 / 8000: 144 / 341 / 1220 ms and 96 / 225 / 575 — head 152 / 356 / 1096,
  // 90 / 206 / 513), so it is not timed here.
  test("linear: doubling the new readings' chain texts (4000 → 8000) less than triples the time — best of 3", () => {
    const src = (text) => CTX.handler(`g(1); ${text}`);
    const best = (s) => {
      let b = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        run(s, true);
        b = Math.min(b, performance.now() - t0);
      }
      return b;
    };
    const gens = {
      guarded_arms: (n) => "match s { " + ".A(w) if w > 0 :> 1 ".repeat(n) + ".Some(v) if v > 0 :> 1 else :> 0 }",
      unreached_guards: (n) => "g(w)\nif (s) { h() }\n".repeat(n) + "match s { .Some(v) if v :> 1 }",
      cr_patterns: (n) => "g(s)\r[a, w] = s; ".repeat(n) + "g(s)\r[v] = s",
      cr_parens: (n) => "g(s)\r(w) = 1; ".repeat(n) + "g(s)\r(v) = s",
    };
    for (const [label, g] of Object.entries(gens)) {
      const small = run(src(g(3)), true);
      expect([label, /<v[:=]/.test(small.output)]).toEqual([label, false]);
      const t1 = best(src(g(4000)));
      const t2 = best(src(g(8000)));
      expect([label, t1, t2, t2 / t1 < 3]).toEqual([label, t1, t2, true]);
    }
  }, 180000);
});

// §38q s489-fix-s66-fu3-r1 — PR #2368 review fix round (S239 FIX-ROUND, 3 MED + LOW-1 + NITs). Every case below
// binds `v`, shadowing the cell `<v>`; at cfe6be0a2 each was converted (written) in the contexts named. (1) MED-1:
// the non-`\n`-break target reading subtracted a target its own `\n` reading also found — but that reading is a
// misread when a comment / literal stands before the `[` / `(` (`indexes` looks back over whitespace only), and
// nothing else reads it: the subtraction now applies only when no lone `\r` / U+2028 / U+2029 stands in the
// target or in the whitespace / block-comment gap before it. (2) MED-2: an unclosed `/*` in MARKUP text blanks the
// rest of the file in `blankCodeText`'s reading, so a guard holding `";"` / `")"` / `"}"` reached no arrow in
// either reading — a start the blanked reading blanked is now reached. (3) MED-3: the arm reading paired a group's
// `)` over the raw text only (`.Pair(v, "(") :>` paired `"(")`) — now over the blanked reading too, from the
// earlier opener, and over the `(` still open around it when the blanked reading blanked the closer. (4) LOW-1: an
// or-pattern alternative (`.A(v) | .B(w) :>`) reads like a guarded group (§18.2: E-MATCH-ALT-BINDING; impl#1
// compiles it). (5) the capped-reading fail-closed branch of the guard reading.
describe("§38q s489-fix-s66-fu3-r1 — misread targets after a non-`\\n` break, markup comment openers, literal parens in arm patterns, or-patterns", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const CTX = {
    "clean body": (s) => P(`\${ function h(s) { ${s} } }`),
    "misread prefix": (s) => P(`\${ function h(s) { if (s) { s.trim() } /\\/x\\(/.test(s) ; ${s} } }`),
    handler: (s) => P(`<button onclick=\${ () => { ${s} } }>b</button>`),
    "top-level ${}": (s) => P(`\${ ${s} }`),
    lambda: (s) => P(`\${ const f = (s) => { ${s} } }`),
    "switch case": (s) => P(`\${ function h(s) { switch (s) { case 1: ${s} } } }`),
    "markup backtick": (s) => P(`<p>a \` tick</p>\n\${ function h(s) { ${s} } }`),
    "markup backtick handler": (s) => P(`<p>a \` tick</p>\n<button onclick=\${ () => { ${s} } }>b</button>`),
    "nested function": (s) => P(`\${ function h(s) { g(s, function (s) { ${s} }) } }`),
    "markup block-comment opener": (s) => P(`<p>a /* b</p>\n\${ function h(s) { ${s} } }`),
    "markup glob handler": (s) => P(`<p>see src/*.js</p>\n<button onclick=\${ () => { ${s} } }>b</button>`),
  };
  const ARM = "a match / error-arm binder";
  const refused = (label, src, why) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      if (why) expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(why)]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };
  const everywhere = (shapes) => {
    for (const [label, s] of Object.entries(shapes)) for (const [c, wrap] of Object.entries(CTX)) refused(`${c}: ${label}`, wrap(s), "`v`");
  };

  test("(1) MED-1: a comment / literal before a non-`\\n` break before a destructuring / parenthesized target — every context, both modes", () => {
    everywhere({
      // the reviewer's b3-reverse cells (written at cfe6be0a2 in N and T) and their siblings
      cr_after_bc: "g(s) /* c */\r[a, v] = s; return 1",
      ls_after_bc: "g(s) /* c */ [a, v] = s; return 1",
      ps_after_bc: "g(s) /* c */ [a, v] = s; return 1",
      cr_after_bc_paren: "g(s) /* c */\r(v) = 2; return 1",
      cr_after_str: "x = \"q\"\r[a, v] = s; return 1",
      cr_after_sq: "x = 'q'\r[a, v] = s; return 1",
      cr_after_tpl: "x = `q`\r[a, v] = s; return 1",
      cr_after_regex: "x = /q/\r[a, v] = s; return 1",
      ls_after_regex_paren: "x = /q/ (v) = 2; return 1",
      // the break before a block comment, inside one, before a nested target
      cr_before_bc: "g(s)\r/* c */[a, v] = s; return 1",
      cr_in_bc: "g(s) /* c\r */[a, v] = s; return 1",
      cr_after_bc_nested: "g(s) /* c */\r([v]) = s; return 1",
    });
  }, 300000);

  test("(1) MED-1: the reviewer's repro files, verbatim — refused, the file-text reading names it", () => {
    const after = "after a `\\r` / U+2028 / U+2029 line break";
    refused("med1-cr-after-comment", "<program>\n<v> = 1\n<p>${@v}</p>\n${ function h(s) { g(s) /* c */\r[a, v] = s; return 1 } }\n</program>\n", after);
    refused("med1-cr-after-string", "<program>\n<v> = 1\n<p>${@v}</p>\n${ function h(s) { x = \"q\"\r[a, v] = s; return 1 } }\n</program>\n", after);
  });

  test("(1) MED-1 controls: an index with no break, a CRLF break, a break far from the target — still written", () => {
    written("index", CTX.handler("g(s)[a, v] = s; return 1"));
    written("index, comment", CTX["clean body"]("g(s) /* c */ [a, v] = s; return 1"));
    written("CRLF elsewhere", CTX["clean body"]("x = 1\r\ng(s)[a, v] = s; return 1"));
    written("lone CR elsewhere", CTX["clean body"]("x = 1\rg(s)[a, w] = s; return 1"));
  }, 60000);

  test("(2) MED-2: an unclosed `/*` in markup text before a guarded arm whose guard holds `;` / `)` / `}` in a string — every context, both modes", () => {
    everywhere({
      semi: "return match s { .Some(v) if v == \";\" :> 1 else :> 0 }",
      paren: "return match s { .Some(v) if v == \")\" :> 1 else :> 0 }",
      close: "return match s { .Some(v) if v == \"}\" :> 1 else :> 0 }",
      tpl_semi: "return match s { .Some(v) if `;` == v :> 1 else :> 0 }",
    });
    // the reviewer's repro files, verbatim
    refused("med2-markup-blockcomment-guard-paren", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { return match s { .Some(v) if v == \")\" :> 1 else :> 0 } } }\n</program>\n", ARM);
    refused("med2-markup-blockcomment-guard-semi", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { return match s { .Some(v) if v == \";\" :> 1 else :> 0 } } }\n</program>\n", ARM);
  }, 300000);

  test("(3) MED-3: a `(` in a string / comment inside an arm pattern — every arm arrow, guarded, every context, both modes", () => {
    everywhere({
      str_open_arm: "return match s { .Pair(v, \"(\") :> 1 else :> 0 }",
      str_open_guard: "return match s { .Pair(v, \"(\") if v > 0 :> 1 else :> 0 }",
      str_open_fat: "return match s { .Pair(v, \"(\") => 1 else => 0 }",
      str_open_thin: "return match s { .Pair(v, \"(\") -> 1 else -> 0 }",
      sq_open_arm: "return match s { .Pair(v, '(') :> 1 else :> 0 }",
      tpl_open_arm: "return match s { .Pair(v, `(`) :> 1 else :> 0 }",
      cmt_open_arm: "return match s { .Pair(v /* ( */, w) :> 1 else :> 0 }",
      cmt_open_guard: "return match s { .Pair(v /* ( */, w) if v > 0 :> 1 else :> 0 }",
      cmt_open_fat: "return match s { .Pair(v /* ( */, w) => 1 else => 0 }",
    });
    // the reviewer's repro file, verbatim (the clean body's tree holds no other reading: the arm reading names it)
    refused("med3-paren-in-pattern-string", "<program>\n<v> = 1\n<p>${@v}</p>\n${ function h(s) { return match s { .Pair(v, \"(\") if v > 0 :> 1 else :> 0 } } }\n</program>\n", ARM);
    refused("clean body: str_open_arm (reason)", CTX["clean body"]("return match s { .Pair(v, \"(\") :> 1 else :> 0 }"), ARM);
  }, 300000);

  test("(4) LOW-1: an or-pattern alternative's binder — guarded and unguarded, every context, both modes", () => {
    everywhere({
      alt_arm: "return match s { .A(v) | .B(w) :> 1 else :> 0 }",
      alt_arm_second: "return match s { .A(w) | .B(v) :> 1 else :> 0 }",
      alt_guard: "return match s { .A(v) | .B(w) if w > 0 :> 1 else :> 0 }",
      alt_fat: "return match s { .A(v) | .B(w) => 1 else => 0 }",
      alt_three: "return match s { .A(v) | .B | .C(w) :> 1 else :> 0 }",
      alt_error_arm: "g(s) !{ .Bad(v) | .Worse(w) :> 1 }",
      alt_paren_free: "g(s) !{ .Transport v | .Other w :> 1 }",
    });
    refused("clean body: alt_arm (reason)", CTX["clean body"]("return match s { .A(v) | .B(w) :> 1 else :> 0 }"), ARM);
  }, 300000);

  test("(2)–(4) controls: other binders, `||` / `|` operators, a literal paren with another binder, markup comment openers — still written", () => {
    for (const [label, s] of Object.entries({
      other_alt: "return match s { .A(x) | .B(y) :> 1 else :> 0 }",
      str_paren_other: "return match s { .Pair(x, \"(\") :> 1 else :> 0 }",
      logical_or: "return match s { .A(x) :> (x || 1) else :> 0 }",
      bit_or: "const m = s | 1; const f = (x) => x; return f(m)",
      pipe_in_str: "const q = \"a | b\"; return q",
      guard_other: "return match s { .Some(x) if x == \";\" :> 1 else :> 0 }",
      // an arrow function's parameter list (S488 Q3: legal) — in a call
      arrow_param_in_call: "g((v) => 1); return 1",
    })) for (const c of ["clean body", "handler", "markup block-comment opener", "markup glob handler"]) written(`${c}: ${label}`, CTX[c](s));
    // s490-fix-s66-fu4 (#2368 r6 Candidate D / B): a product arm `(a, v) =>` is NOT a lambda's parameter list — a
    // §18.19 `product-pattern` admits `:>` / `=>` / `->` alike, so it binds `v` (this was a written control here)
    for (const c of ["clean body", "handler", "markup block-comment opener", "markup glob handler"]) refused(`${c}: product_fat`, CTX[c]("match (s, s) { (a, v) => 1 else => 0 }"), "`v`");
    // a node-held body (the tree is the reader): `||` is no or-pattern bar; a guard-like text in a string is not
    // reached — s489-fix-s66-fu3-r2: unless the whole-file blanked reading MISREAD the file (`blankerMisread`), where
    // every guard reaches its arrow (fail closed for the whole file — the r1 line-local mask is gone)
    for (const c of ["clean body", "markup block-comment opener"]) written(`${c}: or_or`, CTX[c]("return match s { .A :> g(v) || s else :> 0 }"));
    written("clean body: guard_in_string", CTX["clean body"]("const q = \"a(v) if x; y :> 1\"; return q"));
    refused("markup block-comment opener: guard_in_string (misread file: fail closed)", CTX["markup block-comment opener"]("const q = \"a(v) if x; y :> 1\"; return q"), ARM);
  }, 120000);

  test("(5) a capped blanked reading reaches every guard start (fail closed) — kills the 'capped reaches none' mutant", () => {
    // 17 nested template interpolations pass SCAN_DEPTH_CAP (16): the blanked reading is capped; the raw reading
    // stops at the `;` in the guard's string
    const deep = "`" + "${`".repeat(17) + "x" + "`}".repeat(17) + "`";
    refused("capped", CTX["clean body"](`const q = ${deep}; return match s { .Some(v) if v == ";" :> 1 else :> 0 }`), ARM);
  });
});

// §38r s489-fix-s66-fu3-r2 — PR #2368 review r1 fix round (2 MED + 3 LOW). The r1 line-local literal mask lost to
// ordinary shapes (a regex holding a quote, a literal holding two `(`, a multi-line template); it is gone. Instead
// the file-level arm reading asks whether `blankCodeText`'s whole-file reading MISREAD the file — a literal /
// comment it read STRADDLES the boundary of a code region impl#1's tree names (an outermost `logic` node, an
// expression attribute value): `<p>a /* b</p>`, `<p>see src/*.js</p>`, a markup backtick, `</b>` read as a regex,
// markup in code (`lift <p>a /* b</p>; …`). In a misread file every arm-binder candidate is read fail-closed:
// every guard / alternation reaches its arrow, and a group whose raw opener has a literal delimiter before its
// closer spans from the bottom of the raw opener stack. Every refused case binds `v`, shadowing the cell `<v>`.
describe("§38r s489-fix-s66-fu3-r2 — a misread whole-file reading reads every arm candidate fail-closed; comments before an arm's group", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const M = (s) => P(`<p>a /* b</p>\n\${ function h(s) { ${s} } }`);
  const R = (s) => P(`<p>see src/*.js</p>\n<button onclick=\${ () => { ${s} } }>b</button>`);
  const K = (s) => P(`<p>a \` tick</p>\n\${ function h(s) { ${s} } }`);
  const N = (s) => P(`\${ function h(s) { ${s} } }`);
  const T = (s) => P(`\${ ${s} }`);
  const B = (s) => P(`<button onclick=\${ () => { ${s} } }>b</button>`);
  const ARM = "a match / error-arm binder";
  const refused = (label, src, why = ARM) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      if (why) expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(why)]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };
  const misreadOf = (src) => FIX_S66.blankerMisread(src, buildAST(splitBlocks("/x/app.scrml", src)).ast);

  test("blankerMisread: a literal / comment straddling a code region's boundary — and none in a clean file", () => {
    for (const [label, src, want] of [
      ["clean", N("return match s { .Pair(v, \"(\") :> 1 else :> 0 }"), false],
      ["clean handler", B("const q = '/*'; return q"), false],
      ["comment in code", N("/* a\n b */ return 1"), false],
      ["markup block comment", M("return 1"), true],
      ["markup glob", R("return 1"), true],
      ["markup backtick", K("return 1"), true],
      ["closing tag read as a regex, into a region", P("<b>x</b><i>${ function h(s) { /\"/.test(s); return 1 } }</i>"), true],
      ["markup in code, out of the region", P("${ function h(s) { lift <p>a /* b</p>; return 1 } }"), true],
      ["markup in code, a later line", P("${ function h(s) { lift <p>a /* b</p>\n return 1 } }"), true],
    ]) expect([label, misreadOf(src)]).toEqual([label, want]);
  });

  test("MED-A: a literal paren in an arm pattern in a misread file — two `(`, a quote in a regex, a regex `(`, a multi-line template", () => {
    for (const [label, s] of Object.entries({
      two_open: "return match s { .Pair(v, \"((\") :> 1 else :> 0 }",
      regex_dq: "/\"/.test(s); return match s { .Pair(v, \"(\") :> 1 else :> 0 }",
      regex_sq: "/'/.test(s); return match s { .Pair(v, '(') :> 1 else :> 0 }",
      regex_paren: "return match s { .Pair(v, /(/) :> 1 else :> 0 }",
      tpl_ml: "const t = `a\nb`; return match s { .Pair(v, `(`) :> 1 else :> 0 }",
      guard_regex: "/\"/.test(s); return match s { .Pair(v, \"(\") if v > 0 :> 1 else :> 0 }",
      fat_regex: "/\"/.test(s); return match s { .Pair(v, \"(\") => 1 else => 0 }",
      escaped_quote: "return match s { .Pair(v, \"\\\"(\") :> 1 else :> 0 }",
    })) for (const [c, wrap] of Object.entries({ N, M, R, K })) refused(`${c}: ${label}`, wrap(s));
    // the reviewer's repro files, verbatim
    refused("med3-two-open-paren-M", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { return match s { .Pair(v, \"((\") :> 1 else :> 0 } } }\n</program>\n");
    refused("med3-two-open-paren-R", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>see src/*.js</p>\n<button onclick=${ () => { return match s { .Pair(v, \"((\") :> 1 else :> 0 } } }>b</button>\n</program>\n");
    refused("med3-regex-dq-M", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { /\"/.test(s); return match s { .Pair(v, \"(\") :> 1 else :> 0 } } }\n</program>\n");
    refused("med3-ml-template-M", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { const t = `a\nb`; return match s { .Pair(v, `(`) :> 1 else :> 0 } } }\n</program>\n");
    // misreads the r1 mask never saw: a closing tag read as a regex into the region; markup in code
    refused("closing-tag regex", P("<b>x</b><i>${ function h(s) { /\"/.test(s); return match s { .Pair(v, \"(\") :> 1 else :> 0 } } }</i>"));
    refused("markup in code", P("${ function h(s) { lift <p>a /* b</p>; return match s { .Pair(v, \"(\") :> 1 else :> 0 } } }"));
    // a STRING the reading opened in markup text (an apostrophe) running into a region
    refused("markup apostrophe, sq literal paren", P("<p>don't</p><i>${ function h(s) { return match s { .Pair(v, '(') :> 1 else :> 0 } } }</i>"));
    refused("markup apostrophe, two `(`", P("<p>it's</p><i>${ function h(s) { return match s { .Pair(v, \"((\") :> 1 else :> 0 } } } x'</i>"));
    refused("markup apostrophe, guard `;`", P("<p>it's</p><i>${ function h(s) { return match s { .Some(v) if v == \";\" :> 1 else :> 0 } } } x'</i>"));
    // a CAPPED whole-file reading (17 nested template interpolations, past SCAN_DEPTH_CAP) is a misread
    const deep = "`" + "${`".repeat(17) + "x" + "`}".repeat(17) + "`";
    refused("capped reading, two `(`", P(`\${ function h(s) { const q = ${deep}; return match s { .Pair(v, "((") :> 1 else :> 0 } } }`));
  }, 300000);

  test("MED-B: a guard holding `;` / `)` after a quote-holding regex or a multi-line template in a misread file", () => {
    for (const [label, s] of Object.entries({
      regex_sq: "/'/.test(s); return match s { .Some(v) if v == ';' :> 1 else :> 0 }",
      regex_dq: "/\"/.test(s); return match s { .Some(v) if v == \";\" :> 1 else :> 0 }",
      regex_bt: "/`/.test(s); return match s { .Some(v) if v == `;` :> 1 else :> 0 }",
      regex_sq_paren: "/'/.test(s); return match s { .Some(v) if v == ')' :> 1 else :> 0 }",
      tpl_ml: "const t = `a\nb`; return match s { .Some(v) if v == `;` :> 1 else :> 0 }",
      alt_regex: "/'/.test(s); return match s { .A(v) | .B(w) if w == ';' :> 1 else :> 0 }",
      run_regex: "/'/.test(s); g(s) !{ .Transport v if v == ';' :> 1 }",
    })) for (const [c, wrap] of Object.entries({ N, M, R })) refused(`${c}: ${label}`, wrap(s));
    refused("med2-regex-sq-M", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { /'/.test(s); return match s { .Some(v) if v == ';' :> 1 else :> 0 } } }\n</program>\n");
    refused("med2-regex-dq-R", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>see src/*.js</p>\n<button onclick=${ () => { /\"/.test(s); return match s { .Some(v) if v == \";\" :> 1 else :> 0 } } }>b</button>\n</program>\n");
    refused("med2-ml-template-M", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { const t = `a\nb`; return match s { .Some(v) if v == `;` :> 1 else :> 0 } } }\n</program>\n");
  }, 300000);

  test("controls: no binder named like the cell, a lambda's parameters, operators — still written in clean AND misread files", () => {
    for (const [label, s] of Object.entries({
      other_binder: "return match s { .Pair(x, \"((\") :> 1 else :> 0 }",
      arrow_param_in_call: "g((v) => 1); return 1",
      or_or: "return match s { .A :> g(v) || s else :> 0 }",
    })) for (const [c, wrap] of Object.entries({ N, M, R })) written(`${c}: ${label}`, wrap(s));
    // s490-fix-s66-fu4 (#2368 r6 Candidate D / B): a §18.19 product arm `(a, v) =>` binds `v` (was a written control)
    for (const [c, wrap] of Object.entries({ N, M, R })) refused(`${c}: product_fat`, wrap("match (s, s) { (a, v) => 1 else => 0 }"), "`v`");
  }, 300000);

  test("LOW: a comment between an arm's variant and its group / run (`.Some/* c */(v) =>`) — every context", () => {
    for (const [label, s] of Object.entries({
      fat_cmt_run: "return match s { .Some/* c */(v) => 1 else => 0 }",
      fat_cmt_bare_run: "return match s { .Some /* c */ v => 1 else => 0 }",
    })) for (const [c, wrap] of Object.entries({ N, T, B, M, R })) refused(`${c}: ${label}`, wrap(s));
    refused("fat-comment-before-group-N", "<program>\n<v> = 1\n<p>${@v}</p>\n${ function h(s) { return match s { .Some/* c */(v) => 1 else => 0 } } }\n</program>\n");
    // control: a lambda after a comment is no arm
    for (const [c, wrap] of Object.entries({ N, T })) written(`${c}: lambda after a comment`, wrap("const f = /* c */ (v) => 1; return f(1)"));
  }, 300000);

  test("LOW: the M4 killer and the CRLF control of the lone-break reading", () => {
    // M4: a lone `\r` INSIDE a target (`[b, g(s)\r[a, v] = s]`) keeps it from the base subtraction
    for (const wrap of [N, T]) refused("m4 killer", wrap("x = \"q\" [b, g(s)\r[a, v] = s] = t; return 1"), "after a `\\r` / U+2028 / U+2029 line break");
    // a CRLF break is not lone: the target reads as its `\n` twin does (written) — kills "CRLF `\r` counted lone"
    for (const wrap of [N, T]) {
      written("LF index", wrap("x = 1\n[a, v] = s; return 1"));
      written("CRLF index", wrap("x = 1\r\n[a, v] = s; return 1"));
    }
  }, 120000);
});

// §38s s489-fix-s66-fu3-r3 — PR #2368 review r2 fix round. r2 replaced the r1 line-local literal mask with the
// whole-file misread detector (`blankerMisread`); the two catch DIFFERENT misreads (the mask: one that opens and
// closes inside a code region — markup text in code, `lift <p>see src/*.js</p> … /* c */`; the detector: one that
// straddles a region boundary — a regex holding a quote), so r2 newly WROTE what r1 refused. r3 is the UNION: a
// closer / guard start counts as reached / unmatched if EITHER reading says so — it refuses at least everything
// c7b928421 (r1) and b507db068 (r2) refused. Plus: (HIGH-1) synthetic (§40.8 default) logic is a code region;
// (MED-2) a misread file's group spans from the opener stack's bottom when a delimiter stands anywhere between it
// and the closer (the raw opener may be IN a comment / literal); (MED-3) after a raw group that emptied the opener
// stack with a delimiter in it, a misread file's later arm groups are unmatched; (LOW-1) a comment before an arm's
// group is walked over `blankCodeText`'s comments too. Every refused case binds `v`, shadowing the cell `<v>`.
describe("§38s s489-fix-s66-fu3-r3 — the r1 and r2 misread readings as a union; default-logic regions; a raw opener in a literal", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const N = (s) => P(`\${ function h(s) { ${s} } }`);
  const T = (s) => P(`\${ ${s} }`);
  const B = (s) => P(`<button onclick=\${ () => { ${s} } }>b</button>`);
  const M = (s) => P(`<p>a /* b</p>\n\${ function h(s) { ${s} } }`);
  const R = (s) => P(`<p>see src/*.js</p>\n<button onclick=\${ () => { ${s} } }>b</button>`);
  // the reviewer's r2 contexts: default (synthetic) logic after a markup glob; markup in code opening a comment a
  // later comment closes; markup in code holding two backticks
  const D = (s) => P(`<p>see src/*.js</p>\nfunction h(s) { ${s} }`);
  const Z = (s) => P(`\${ function h(s) { lift <p>see src/*.js</p>\n ${s}\n }\n /* c */ }`);
  const Y = (s) => P(`\${ function h(s) { lift <p>a \` b</p>\n ${s}\n lift <p>c \` d</p> } }`);
  const ARM = "a match / error-arm binder";
  const refused = (label, src, why = ARM) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      if (why) expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(why)]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };
  const astOf = (src) => buildAST(splitBlocks("/x/app.scrml", src)).ast;
  const misreadOf = (src, why) => FIX_S66.blankerMisread(src, astOf(src), why);

  test("(1) union: the shapes r2 newly wrote in the reviewer's D / Z / Y contexts — every one refused, both modes", () => {
    const shapes = {
      pair_str: "return match s { .Pair(v, \"(\") :> 1 else :> 0 }",
      pair_sq: "return match s { .Pair(v, '(') :> 1 else :> 0 }",
      guard_semi: "return match s { .Some(v) if v == \";\" :> 1 else :> 0 }",
      guard_sq: "return match s { .Some(v) if v == ';' :> 1 else :> 0 }",
      ml_pair: "return match s {\n  .Pair(v, \"(\") :> 1\n  else :> 0\n}",
      ml_alt: "return match s {\n  .A(x) | .B(v) if v == \";\" :> 1\n  else :> 0\n}",
      fat_pair: "return match s { .Pair(v, \"(\") => 1 else => 0 }",
      bang_guard: "g(s) !{ .Transport v if v == \";\" :> 1 }",
    };
    for (const [label, s] of Object.entries(shapes)) for (const [c, wrap] of Object.entries({ D, Z, Y })) refused(`${c}: ${label}`, wrap(s));
  }, 300000);

  test("(1) union: the reviewer's r2 repro files, verbatim — refused", () => {
    refused("high2-inregion-cmt-closed-later", "<program>\n<v> = 1\n<p>${@v}</p>\n${\n  function h(s) {\n    lift <p>see src/*.js</p>\n    return match s {\n      .Pair(v, \"(\") :> 1\n      else :> 0\n    }\n  }\n  /** doc */\n  function k() { return 1 }\n}\n</program>\n");
    refused("high2-inregion-tick-pair", "<program>\n<v> = 1\n<p>${@v}</p>\n${ function h(s) { lift <p>a ` b</p>\n return match s { .Pair(v, \"(\") :> 1 else :> 0 }\n lift <p>c ` d</p> } }\n</program>\n");
    refused("med1-regex-cmt-opener-pure-code", "<program>\n<v> = 1\n<p>${@v}</p>\n${ function h(s) { if (s) /[/*]/.test(s)\n return match s {\n .Pair(v, \"(\") :> 1\n else :> 0 }\n /* c */ } }\n</program>\n");
    // rx_cmt (written at b507db068 in every context): a regex holding `/*` before an arm, a comment after it
    for (const [c, wrap] of Object.entries({ N, T, B })) refused(`${c}: rx_cmt`, wrap("if (s) /[/*]/.test(s)\n return match s {\n .Pair(v, \"(\") :> 1\n else :> 0 }\n /* c */"));
  }, 120000);

  test("(2) HIGH-1: default (§40.8 synthetic) logic is a code region — a markup glob running into it is a misread", () => {
    const pair = D("return match s { .Pair(v, \"(\") :> 1 else :> 0 }");
    const why = {};
    expect(misreadOf(pair, why)).toBe(true);
    expect(why.at[0]).toBe("cross");
    // the synthetic block's span is the source's own offsets (the region it bounds holds `function h(s)`)
    const logic = astOf(pair).nodes.flatMap((n) => n.children ?? []).filter((n) => n.kind === "logic" && n._synthetic);
    expect(logic.some((n) => pair.slice(n.span.start, n.span.end).trimStart().startsWith("function h(s)"))).toBe(true);
    refused("high1-synthetic-default-logic-pair", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>see src/*.js</p>\nfunction h(s) { return match s { .Pair(v, \"(\") :> 1 else :> 0 } }\n</program>\n");
    refused("high1-synthetic-default-logic-guard", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>see src/*.js</p>\nfunction h(s) { return match s { .Some(v) if v == \";\" :> 1 else :> 0 } }\n</program>\n");
    // control: a clean default-logic file is no misread
    expect(misreadOf(P("function h(s) { return match s { .Pair(v, \"(\") :> 1 else :> 0 } }"))).toBe(false);
  }, 120000);

  test("(3) MED-2: the raw opener is IN a comment / literal (no delimiter between it and the closer) — misread files, both modes", () => {
    for (const [label, s] of Object.entries({
      lc_open: "return match s {\n  .Pair(v, // note (\n    w) :> 1\n  else :> 0\n}",
      lc_open_guard: "return match s {\n  .Pair(v, // note (\n    w) if w > 0 :> 1\n  else :> 0\n}",
      bc_open: "return match s { .Pair(v, /* ( */ w) :> 1 else :> 0 }",
    })) for (const [c, wrap] of Object.entries({ M, R })) refused(`${c}: ${label}`, wrap(s));
    refused("med2-linecomment-paren-in-misread", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { return match s {\n  .Pair(v, // note (\n    w) :> 1\n  else :> 0\n} } }\n</program>\n");
  }, 300000);

  test("(4) MED-3: a `)` in a literal empties the opener stack, a `(` after it pairs the closer — unmatched in a misread file", () => {
    for (const [label, s] of Object.entries({
      close_open: "return match s { .Pair(v, \")(\") :> 1 else :> 0 }",
      close_open_guard: "return match s { .Pair(v, \")(\") if v > 0 :> 1 else :> 0 }",
      close_open_fat: "return match s { .Pair(v, \")(\") => 1 else => 0 }",
      // the stack refilled ABOVE the true opener (its bottom is no longer below it)
      two_close_two_open: "return match s { .Pair(v, \"))((\") :> 1 else :> 0 }",
      lc_close_open: "return match s {\n  .Pair(v, // )(\n    w) :> 1\n  else :> 0\n}",
      // the raw opener looks like a function's parameter list, but it is in a `//` comment
      lc_close_fn_open: "return match s {\n  .Pair(v, // ) fn f(\n    w) -> 1\n  else -> 0\n}",
    })) for (const [c, wrap] of Object.entries({ M, R })) refused(`${c}: ${label}`, wrap(s));
    refused("med3-close-open-literal-misread", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { return match s { .Pair(v, \")(\") :> 1 else :> 0 } } }\n</program>\n");
    // a stray `(` in markup text before the region never closes: the REGION's part of the stack emptied (the
    // whole stack did not) — still a suspect emptying
    const MP = (s) => P(`<p>a /* b (see</p>\n\${ function h(s) { ${s} } }`);
    refused("markup paren: lc_close_open", MP("return match s {\n  .Pair(v, // )(\n    w) :> 1\n  else :> 0\n}"));
    refused("markup paren: close_open_fat", MP("return match s { .Pair(v, \")(\") => 1 else => 0 }"));
    // ...where the misread (a markup apostrophe's string) leaves the arm's own closer unblanked — kills "only a
    // whole-stack emptying is suspect"
    refused("markup paren + apostrophe: close_open_fat", P("<p>(it's</p><i>${ function h(s) { return match s { .Pair(v, \")(\") => 1 else => 0 } } } x'</i>"));
  }, 300000);

  test("(4) MED-3 control: a suspect emptying in an EARLIER code region does not bound a later region's groups", () => {
    // the fail-closed span runs from the closer's own region's start — a lambda's parameter in a later region is
    // not read (unbounded, the span would run from the file's start and read the cell's own declaration)
    written("earlier-region suspect, lambda", P("<p>a /* b</p>\n<i>${ g(\")(\") }</i>\n${ function h(s) { g((v) => 1); return 1 } }"));
    written("earlier-region suspect, other binder", P("<p>a /* b</p>\n<i>${ g(\")(\") }</i>\n${ function h(s) { return match s { .Pair(x, w) => 1 else => 0 } } }"));
    // ...in the escape-decoded reading too (its regions are mapped through the decoding — examples/28-flux.scrml)
    written("earlier-region suspect, escapes", P("<p>a /* b</p>\n<i>${ g(\")(\") }</i>\n${ function h(s) { const q = \"\\n\\u0061\"; g((v) => 1); return 1 } }"));
    // ...and a function's parameter list (`fn f(v: int) -> int`, a code `(` with no literal before its `)`) after a
    // suspect emptying in its own region is no arm (S488 Q3: a parameter named like a cell is legal)
    written("same-region suspect, fn parameter list", P("<p>a /* b</p>\n${\n  // a (comment\n  // spanning lines)\n  fn f(v: int) -> int { return 1 }\n}"));
    // ...and in the SAME region it does — fail closed, an accepted over-refusal: the lambda's `v` is read
    refused("same-region suspect, lambda (over-refusal by design)", P("<p>a /* b</p>\n${ function h(s) { g(\")(\"); g((v) => 1); return 1 } }"));
  }, 120000);

  test("(5) LOW-1: a comment before an arm's group after a string holding `/*` — the blanked reading's comments are walked too", () => {
    for (const [c, wrap] of Object.entries({ N, T, B, M, R })) {
      refused(`${c}: str_cmt_walk`, wrap("const q = \"/*\"; return match s { .Some/* c */(v) => 1 else => 0 }"));
      refused(`${c}: str_lc_walk`, wrap("const q = \"/*\"; return match s { .Some // c\n(v) => 1 else => 0 }"));
    }
    refused("low-str-cmt-defeats-walk", "<program>\n<v> = 1\n<p>${@v}</p>\n${ function h(s) { const q = \"/*\"; return match s { .Some/* c */(v) => 1 else => 0 } } }\n</program>\n");
    // control: a lambda after a comment after such a string is no arm
    for (const [c, wrap] of Object.entries({ N, T })) written(`${c}: lambda after a comment`, wrap("const q = \"/*\"; const f = /* c */ (v) => 1; return f(1)"));
  }, 300000);

  test("(6) blankerMisread pins: template runs are visited in START order (X5); an unusable region span is a misread (X8); `${x}\"q\"` is none (X2)", () => {
    // X5: a template's own run is recorded AFTER the runs of its `${…}` (they are scanned first); visited in
    // recording order, the inner `'q'` would move the boundary cursor past the default-logic region's start, and
    // the template running from the markup backtick into the region would not be seen
    const tpl = P("<p>a ` b</p>\nfunction h(s) { const t = \"${'q'}`\"; return 1 }");
    const w5 = {};
    expect(misreadOf(tpl, w5)).toBe(true);
    expect(w5.at[0]).toBe("cross");
    // X8: an unusable span (start past end, past the text, negative, missing) — the fail-closed path, with its reason
    for (const sp of [{ start: 2, end: 1 }, { start: 0, end: 99 }, { start: -1, end: 1 }, null]) {
      const why = {};
      expect([sp, FIX_S66.blankerMisread("abc", { nodes: [{ kind: "logic", span: sp }] }, why), why.at]).toEqual([sp, true, ["span"]]);
    }
    // ...an expression attribute value's span too
    const wa = {};
    expect(FIX_S66.blankerMisread("abc", { nodes: [{ kind: "markup", attrs: [{ value: { kind: "expr", span: { start: 3, end: 2 } } }] }] }, wa)).toBe(true);
    expect(wa.at).toEqual(["span"]);
    // X2: a literal that STARTS exactly where a region ends does not straddle it
    for (const src of [P("<p>${@v}\"q\"</p>\n${ function h(s) { return 1 } }"), P("<p>${@v}'q'</p>"), P("<i>${ function h(s) { return 1 } }\"q\"</i>")]) expect([src, misreadOf(src)]).toEqual([src, false]);
  });

  test("controls: no binder named like the cell, a lambda's parameters, operators — still written in clean AND misread files", () => {
    for (const [label, s] of Object.entries({
      other_binder: "return match s { .Pair(x, \")(\") :> 1 else :> 0 }",
      arrow_param_in_call: "g((v) => 1); return 1",
      or_or: "return match s { .A :> g(v) || s else :> 0 }",
    })) for (const [c, wrap] of Object.entries({ N, M, R, D })) written(`${c}: ${label}`, wrap(s));
  }, 300000);
});

// §38t s489-fix-s66-fu3-r4 — PR #2368 review r3 fix round. (HIGH-1) the parameter-list exemption from a suspect
// emptying asked ONE reading (the line-local mask) whether its `(` is in a `//` comment; a regex holding a quote
// pairs the mask's quotes across the `//` (`if (/"/.test(s)) … .Pair(v, ")", // a " fn(\n w) :>`), so the binder
// was converted. Now any reading that says "maybe in a comment" denies it (`slashSlashBefore`: a `//` anywhere
// before the `(` on its `\n`-line — every reading's `//` comment starts so). (HIGH-2) a misread inside ONE code
// region (`blankerMisread` silent: `lift <p>see src/*.js</p> … /* c */`, a markup backtick pair) whose literal `)`
// EMPTIED the opener stack: the r1 closer rule needed an opener left on the stack — now it spans from the
// region's start (none known: the text's start) when the region's part of the stack is empty or a `)` a
// line-local literal holds popped an opener there first. Plus pins for the r3 review's surviving mutants
// (R1 R2 R3 R6 R7 R10, `lowestFrom`). Every refused case binds `v`, shadowing the cell `<v>`.
describe("§38t s489-fix-s66-fu3-r4 — every reading's `//` denies the parameter-list exemption; an in-region misread that empties the stack", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const M = (s) => P(`<p>a /* b</p>\n\${ function h(s) { ${s} } }`);
  const D = (s) => P(`<p>see src/*.js</p>\nfunction h(s) { ${s} }`);
  const Z = (s) => P(`\${ function h(s) { lift <p>see src/*.js</p>\n ${s}\n }\n /* c */ }`);
  const Y = (s) => P(`\${ function h(s) { lift <p>a \` b</p>\n ${s}\n lift <p>c \` d</p> } }`);
  // a markup apostrophe's string runs into the region and ends at a code apostrophe: a misread whose blanked
  // reading leaves the arm's closer as code (it is not blanked)
  const A = (s) => P(`<p>it's</p><i>\${ function h(s) { ${s} } }</i>`);
  const ARM = "a match / error-arm binder";
  const refused = (label, src, why = ARM) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      if (why) expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(why)]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };

  test("(1) HIGH-1: a `fn(` after a `//` the line-local mask misses (a regex's quote) is no parameter list — refused, both modes", () => {
    refused("high1-paramlist-regex-quote (reviewer repro)", "<program>\n<v> = 1\n<p>${@v}</p>\n<p>a /* b</p>\n${ function h(s) { if (/\"/.test(s)) return match s { .Pair(v, \")\", // a \" fn(\n  w) :> 1 else :> 0 } } }\n</program>\n");
    for (const [label, s] of Object.entries({
      dq: "if (/\"/.test(s)) return match s { .Pair(v, \")\", // a \" fn(\n  w) :> 1 else :> 0 }",
      // the `/'/` + `// it's fn(` variant
      sq: "if (/'/.test(s)) return match s { .Pair(v, ')', // it's fn(\n  w) :> 1 else :> 0 }",
      dq_fat: "if (/\"/.test(s)) return match s { .Pair(v, \")\", // a \" fn(\n  w) => 1 else => 0 }",
      dq_function: "if (/\"/.test(s)) return match s { .Pair(v, \")\", // a \" function(\n  w) :> 1 else :> 0 }",
    })) for (const [c, wrap] of Object.entries({ M, D, Z, Y })) refused(`${c}: ${label}`, wrap(s));
    // ...where the closer is NOT blanked (only the exemption decides): the apostrophe pairs the mask's quotes
    refused("A: apostrophe hides the `//` from the mask", A("return match s { .Pair(v, \")\", // it's fn(\n  w) :> 1 else :> 0 }"));
    // ...and a `\r` that ends the mask's and the raw reading's `//` but not `blankCodeText`'s (a `\n`-line): the
    // `fn(` may be in a comment, so a suspect emptying's forced span reads the `v` in the region's comment
    refused("A: `\\r` inside a `//` before fn(", A("const q = 'x'; /* v */ g(\")\"); return (match s { .A :> 1 // c\r fn(\n  w) :> 2 else :> 0 })"));
    written("A: `\\r` inside a `//` before fn( — control, no `v`", A("const q = 'x'; /* x */ g(\")\"); return (match s { .A :> 1 // c\r fn(\n  w) :> 2 else :> 0 })"));
  }, 300000);

  test("(2) HIGH-2: a misread inside one region whose literal `)` empties the opener stack — refused, both modes", () => {
    refused("high2-inregion-misread-suspect (reviewer repro)", "<program>\n<v> = 1\n<p>${@v}</p>\n${ function h(s) { lift <p>see src/*.js</p>\n return match s { .Pair(v, \")\", // a note (\n  w) :> 1 else :> 0 }\n }\n /* c */ }\n</program>\n");
    for (const [label, s] of Object.entries({
      cmt: "return match s { .Pair(v, \")\", // a note (\n  w) :> 1 else :> 0 }",
      cmt_fat: "return match s { .Pair(v, \")\", // a note (\n  w) => 1 else => 0 }",
      // an opener pushed after the literal pop is on the stack (above the popped true opener)
      close_open: "return match s { .Pair(v, \")(\", // (\n  w) :> 1 else :> 0 }",
      outer_call: "return g(match s { .Pair(v, \")(\", // (\n  w) :> 1 else :> 0 })",
      // the raw opener's `//` is hidden from the mask by a regex's quote
      rx: "if (/\"/.test(s)) return match s { .Pair(v, \")\", // a \" (\n  w) :> 1 else :> 0 }",
    })) for (const [c, wrap] of Object.entries({ Z, Y })) refused(`${c}: ${label}`, wrap(s));
    // the stack emptied by a `)` the mask reads as CODE (no literal pop): the empty-stack limb alone; with `=>`
    // after a `(` no run precedes, only the forced span reads it
    refused("Z: emptied by a code `)`", Z("const r = /\"/; return match s { .Pair(v, \")\", // a \" (\n  w) :> 1 else :> 0 }"));
    refused("Z: emptied by a code `)`, fat arrow", Z("const r = /\"/; return match s { .Pair(v, \")\", // a \" (\n  w) => 1 else => 0 }"));
    // a raw opener from BEFORE the region (markup text `(see`) is on the stack: the region's part of it is empty
    refused("Z: opener below the region, fat arrow", P(`<p>(see</p>\n\${ function h(s) { lift <p>see src/*.js</p>\n const r = /"/; return match s { .Pair(v, ")", // a " (\n  w) => 1 else => 0 }\n }\n /* c */ }`));
    // control: the span runs from the REGION's start (the regions of a file that is no misread), not the file's —
    // the cell's own declaration `<v> = 1` is not read
    written("Z: region-bounded, other binder", Z("return match s { .Pair(x, \")\", // a note (\n  w) :> 1 else :> 0 }"));
  }, 300000);

  test("(3) r3 mutant pins: `lowestFrom` (U5/U10), the exemption's delimiter (R6), the guard rule's index (R7)", () => {
    // U5/U10: the closer is not blanked and the raw opener is in the comment (no delimiter between it and the
    // closer): only the region's stack bottom (`g(`, a delimiter after it) spans the true opener
    refused("A: lowestFrom", A("return g(match s { .Pair(v, // it's (\n  w) :> 1 else :> 0 })"));
    written("A: lowestFrom control, other binder", A("return g(match s { .Pair(x, // it's (\n  w) :> 1 else :> 0 })"));
    // R6: `fn(` in a block comment the mask reads as code — the `*/` is a delimiter in the group: no exemption
    refused("A: R6 block-comment fn(", A("return match s { .Pair(v, \")\", /* a ' fn( */ w) :> 1 else :> 0 }"));
    // R7: a guard's own `if` blanked by the misread, a literal right after it (`lit[s - 1]` is the `f`, not the `"`)
    refused("Z: R7 if\";\"", Z("return match s { .Some(v) if\";\" != s :> 1 else :> 0 }"));
    refused("Y: R7 if\";\"", Y("return match s { .Some(v) if\";\" != s :> 1 else :> 0 }"));
    // R10 (the mask's `//` reading): a `)` in a `//` comment popped the true opener, a `(` there stays on the stack
    // above it — a literal pop (HIGH-2), so the group spans from the region's start
    refused("Z: R10 `)` in a `//` comment", Z("return match s { .Pair(v, // ) ( (\n  w) :> 1 else :> 0 }"));
  }, 300000);

  test("(4) r3 mutant pins: region bounds — end exclusive (R2), touching regions merge (R3), escape offsets map to the decoding's start (R1)", () => {
    // R2: a `)` right after a region's `}` is in no region — after a suspect emptying anywhere, its group spans
    // from the file's start (fail closed, by design: the markup text reads as an arm)
    refused("R2 closer after a region", P("<p>a /* b</p>\n<i>${ g(\")(\") }</i>\n<p>(${ s }) :> 1</p>"));
    // R3: `${ … }${ … }` touch — merged, the first region's suspect emptying bounds the second (an over-refusal by
    // design, as for the same region: the lambda's `v` is read)
    refused("R3 touching regions", P("<p>a /* b</p>\n<i>${ g(\")(\") }${ function h(s) { g((v) => 1); return 1 } }</i>"));
    // R1: `\${` — impl#1's region starts at the `$` INSIDE the `\$` escape; in the escape-decoded reading it maps to
    // where the escape's decoding starts, so it touches the region that ended at the `\` (merged, as R3)
    refused("R1 escape-split touching regions", P("<p>a /* b</p>\n<i>${ g(\")(\") }\\${ function h(s) { g((v) => 1); return 1 } }</i>"));
    // controls: no suspect emptying — the lambda's parameter is no arm
    written("R1 control", P("<p>a /* b</p>\n<i>${ g(1) }\\${ function h(s) { g((v) => 1); return 1 } }</i>"));
    written("R3 control", P("<p>a /* b</p>\n<i>${ g(1) }${ function h(s) { g((v) => 1); return 1 } }</i>"));
  }, 300000);
});

// §38u s489-fix-s66-fu3-r5 — PR #2368 review r4 fix round. Four rounds each closed one "a misread hides a binder"
// instance and the next review found a sibling; r5 closes the CLASS (PA direction). A group followed by an arm
// arrow / guard / or-bar whose closer, raw opener or any paren between them a reading calls maybe-literal — the
// line-local mask, a `//` before it on its line, `blankCodeText`'s runs (region-bounded), the multi-line reading
// (`multiLineRunStarts`: any unclosed `/*`, and a literal reading restarted at every code region, templates spanning
// lines) — or whose raw opener is outside the closer's code region, spans from that region's start AND from the raw
// stack's top, whatever its arrow. (HIGH-1) a multi-line template / block comment hid fake parens in every base;
// (MED-1) a forced span shorter than c6e's (the stack top below the region); (LOW-1) a region DOES start at a paren
// (`<p if=(…)>`) — the r1 rule's `top < ra` / `litPopAt >= ra` limbs are now dominated by the class rule. Every
// refused case binds `v` (or reaches markup holding `v`), shadowing the cell `<v>`.
describe("§38u s489-fix-s66-fu3-r5 — the class-closing rule: any reading's literal paren in a group spans it from its region's start", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const N = (s) => P(`\${ function h(s) { ${s} } }`);
  const Z = (s) => P(`\${ function h(s) { lift <p>see src/*.js</p>\n ${s}\n }\n /* c */ }`);
  const Y = (s) => P(`\${ function h(s) { lift <p>a \` b</p>\n ${s}\n lift <p>c \` d</p> } }`);
  const ARM = "a match / error-arm binder";
  const refused = (label, src, why = ARM) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      if (why) expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(why)]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };
  const A = (pat) => `return match s { ${pat} :> 1 else :> 0 }`;

  test("(1) HIGH-1: a multi-line template / block comment holding fake parens — refused in Z and Y, both modes (every base wrote these)", () => {
    for (const [label, s] of Object.entries({
      tpl_closeopen: A(".Pair(v, `)(\n`, w)"),
      tpl_closeopen_lc: A(".Pair(v, `)(\n`, // (\n w)"),
      tpl_close_only: A(".Pair(v, `)\n`, `(\n`, w)"),
      blk_closeopen: A(".Pair(v, /* )(\n */ w)"),
      blk_close_open2: A(".Pair(v, /* )\n */ /* (\n */ w)"),
      blk_close_lc: A(".Pair(v, /* )\n */ // (\n w)"),
      tpl_fat: "return match s { .Pair(v, `)(\n`, w) => 1 else => 0 }",
      tpl_guard: "return match s { .Pair(v, `)(\n`, w) if w > 0 :> 1 else :> 0 }",
      f_tpl: "return f(match s { .Pair(v, `)(\n`, w) :> 1 else :> 0 })",
      // a `\`-continued string holding fake parens
      cont_str: A(".Pair(v, \")(\\\n\", w)"),
    })) for (const [c, wrap] of Object.entries({ Z, Y })) refused(`${c}: ${label}`, wrap(s));
    // in a clean body too (the whole-file reading is right there; the class rule reads it)
    refused("N: cont_str", N(A(".Pair(v, \")(\\\n\", w)")));
    refused("N: tpl_closeopen", N(A(".Pair(v, `)(\n`, w)")));
    // control: the same shapes binding `x` — the span runs from the REGION's start, not the file's
    for (const [c, wrap] of Object.entries({ Z, Y })) written(`${c}: control x`, wrap(A(".Pair(x, `)(\n`, w)")));
  }, 300000);

  test("(2) MED-1: a forced span keeps the raw stack's top — never shorter than c6e's (the r4 review's newwrite-vs-c6e rows)", () => {
    const arm = 'return match s { .Pair(a, ")", // (\n w) :> 1 else :> 0 }';
    const Zp = (pre, a = arm) => P(`${pre}\n\${ function h(s) { lift <p>see src/*.js</p>\n ${a}\n }\n /* c */ }`);
    const Zb = (pre, a = arm) => P(`${pre}\n<button onclick=\${ () => { lift <p>see src/*.js</p>\n ${a}\n /* c */ } }>b</button>`);
    // the stack top is an opener BELOW the region (markup `(v`, an earlier region's unclosed `f(v`, an attribute's
    // `"(v"`): the span reaches it, so the `v` there is read (c6e's behaviour; b7d93ce78 wrote these)
    refused("markup paren", Zp("<p>(v</p>"));
    refused("earlier region's paren", Zp("${ const q = f(v }"));
    refused("attribute string paren, onclick region", Zb("<p title=\"(v\">t</p>"));
    refused("markup paren, onclick region", Zb("<p>(v</p>"));
    // controls: no `v` below; an opener IN the region (`f(`) is the top — the span stops there
    written("markup paren without v", Zp("<p>(x</p>"));
    written("in-region top", Zp("<p>(v</p>", 'return f(match s { .Pair(a, ")", // (\n w) :> 1 else :> 0 })'));
  }, 300000);

  test("(3) LOW-1: an attribute's code region starts AT its `(` — the stack top can be the region's start", () => {
    const M = "<p>a /* b</p>\n";
    // a template `)` pops `.Pair(` (no line-local literal pop), the `// (` above it closes at `w)`; the open
    // attribute `(` is the stack top and the region's start
    refused("attr, fat, misread file", P(M + "<p if=(match s { .Pair(v, `)\n`, // (\n w) => true else => false })>x</p>"));
    refused("attr, colon, misread file", P(M + "<p if=(match s { .Pair(v, `)\n`, // (\n w) :> true else :> false })>x</p>"));
    refused("attr, fat, clean file", P("<p if=(match s { .Pair(v, `)\n`, // (\n w) => true else => false })>x</p>"));
    written("attr, control x", P(M + "<p if=(match s { .Pair(x, `)\n`, // (\n w) => true else => false })>x</p>"));
  }, 300000);

  test("(4) the raw opener outside the closer's region; controls — what the class rule does NOT read", () => {
    refused("raw opener below the region", P("<p>(v</p>\n${ function h(s) { lift <p>see src/*.js</p>\n return match s { .Pair(a, \")\", // (\n w) :> 1 else :> 0 }\n }\n /* c */ }"));
    // a `v` in a string before the arms: read only by a span from the region's start, which none of these takes —
    // line-closed templates on separate lines, a multi-line template / block comment BEFORE the group, lambdas in
    // a misread file (the whole-file reading's comment opened in markup, before the region), multi-line openers
    // in markup text before the region
    const pre = 'const q = "v"; ';
    for (const [label, src] of Object.entries({
      tpl_lines: N(pre + "return match s { .Some(x) :> `a`\n .Pair(x, w) :> `b` else :> 0 }"),
      tpl_lines_fat: N(pre + "return match s { .Some(x) => `a`\n .Pair(x, w) => `b` else => 0 }"),
      ml_tpl_before: N(pre + "const t = `a\nb`; return match s { .Pair(x, w) :> 1 else :> 0 }"),
      blk_before: N(pre + "/* a\n b */ return match s { .Pair(x, w) :> 1 else :> 0 }"),
      lambda_markup_blk: P("<p>a /* b</p>\n${ function h(s) { g((v) => 1); return 1 } }"),
      lambda_markup_glob: P("<p>see src/*.js</p>\n<button onclick=${ () => { g((v) => 1) } }>b</button>"),
      markup_tick: P("<p>a ` tick</p>\n${ function h(s) { " + pre + "return match s { .Pair(x, w) :> 1 else :> 0 } } }"),
      markup_glob: P("<p>see src/*.js</p>\n${ function h(s) { " + pre + "return match s { .Pair(x, w) :> 1 else :> 0 } } }"),
      // ...and with a literal delimiter INSIDE the group (the readings are asked): a `/*` opened in markup before
      // the region (the raw `/*` reading and `blankCodeText`'s comment run start before it — bounded away), and a
      // multi-line template before the group (the per-region reading closes it on its second line)
      delim_markup_glob: P("<p>see src/*.js</p>\n${ function h(s) { " + pre + "return match s { .Pair(x, \"a\") :> 1 else :> 0 } } }"),
      delim_markup_blk: P("<p>a /* b</p>\n${ function h(s) { " + pre + "return match s { .Pair(x, \"a\") :> 1 else :> 0 } } }"),
      delim_ml_tpl_before: N(pre + "const t = `a\nb`; return match s { .Pair(x, \"a\") :> 1 else :> 0 }"),
    })) written(label, src);
  }, 300000);

  test("(5) the corpus narrowings: a closer in NO code region; a group with no literal delimiter inside", () => {
    // a `//` comment between top-level declarations is in no code region (examples/14-mario-state-machine,
    // examples/32-external-api): its `.Mushroom(n) =>` / `name(ReqShape) -> M` is no arm, so no span from the file's
    // start reads the cell `<v>`'s own declaration line
    written("comment between declarations, fat", "<program>\n<v> = 1\n<p>${@v}</p>\n// e.g. `match p { .Mushroom(n) => … }`\n${ function h(s) { return 1 } }\n</program>\n");
    written("comment between declarations, thin", "<program>\n<v> = 1\n// each endpoint:\n//   name(ReqShape) -> M\n<p>${@v}</p>\n</program>\n");
    // the conformance case component-scope-lift-nested-write: `blankCodeText` reads lifted markup's `</button>` as a
    // regex that blanks a lambda's `()` — an empty group holds no delimiter, so it is no misread group
    for (const twin of [false, true]) {
      const r = run("<program>\n<v> = 7\n<o> = \"\"\nconst C = <div class=\"c\" props={ bind n: number }>\n    ${ lift <div class=\"in\">${ let n = 0 }<button class=\"w\" onclick=${() => n = 9}>w</button><button class=\"r\" onclick=${() => @o = String(n)}>r</button></div>; }\n</>\n<C bind:n=@v/>\n<p id=\"o\">${@v}/${@o}</p>\n</program>\n", twin);
      expect([twin, reasons(r)]).toEqual([twin, expect.not.stringContaining(ARM)]);
    }
    // ...while a group WITH a delimiter inside, in the same misread, is read fail-closed
    refused("lifted closing tag, delimiter in the group", P("${ function h(s) { lift <div><b>x</b></div>; return match s { .Pair(v, \"(\") :> 1 else :> 0 } } }"));
  }, 300000);

  test("(6) the r1 review's MED-3 literal-paren shapes inside an in-region misread (Z, Y) — every base wrote these; refused", () => {
    for (const [label, s] of Object.entries({
      regex_dq: "/\"/.test(s); return match s { .Pair(v, \"(\") :> 1 else :> 0 }",
      regex_sq: "/'/.test(s); return match s { .Pair(v, '(') :> 1 else :> 0 }",
      regex_paren: "return match s { .Pair(v, /(/) :> 1 else :> 0 }",
      tpl_ml: "const t = `a\nb`; return match s { .Pair(v, `(`) :> 1 else :> 0 }",
      guard_regex: "/\"/.test(s); return match s { .Pair(v, \"(\") if v > 0 :> 1 else :> 0 }",
      fat_regex: "/\"/.test(s); return match s { .Pair(v, \"(\") => 1 else => 0 }",
      two_open: "return match s { .Pair(v, \"((\") :> 1 else :> 0 }",
    })) for (const [c, wrap] of Object.entries({ Z, Y })) refused(`${c}: ${label}`, wrap(s));
  }, 300000);
});

describe("§38v s489-fix-s66-fu3-r6 — impl#1's own reading of every arm binder (astArmBinders); test groups are code regions; the regex-anywhere reading", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  // the r5 review's five contexts (its repro files are these, byte for byte)
  const CTX = {
    N: (s) => P(`\${ function h(s) { ${s} } }`),
    B: (s) => P(`<button onclick=\${ () => { ${s} } }>b</button>`),
    T: (s) => P(`\${ ${s} }`),
    L: (s) => P(`\${ const f = (s) => { ${s} } }`),
    S: (s) => P(`\${ function h(s) { switch (s) { case 1: ${s} } } }`),
  };
  // `~{ … }` test groups: a misread body (markup `src/*.js` opens a comment the reading closes at `/* c */`), a
  // `before` body, a clean body
  const TZ = (s) => P(`~{ test "t" { function h(s) { lift <p>see src/*.js</p>\n ${s}\n }\n /* c */ } }`);
  const TB = (s) => P(`~{ before { function h(s) { lift <p>see src/*.js</p>\n ${s}\n }\n /* c */ } test "t" { assert 1 == 1 } }`);
  const TP = (s) => P(`~{ test "t" { function h(s) { ${s} } } }`);
  const refused = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining("cell `v`")]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };
  /** Each shape built with binder `v` (refused) and with `x` (the control: written), in every context given. */
  const both = (shapes, ctxs) => {
    for (const [label, mk] of Object.entries(shapes)) for (const [c, wrap] of Object.entries(ctxs)) {
      refused(`${c}: ${label}`, wrap(mk("v")));
      written(`${c}: ${label} (control x)`, wrap(mk("x")));
    }
  };
  const RE = (ctl, q, pat, tail = ":> 1 else :> 0") => `${ctl} (s) /${q}/.test(s); return match s { ${pat} ${tail} }`;

  test("(1) r5 HIGH-1: a regex after a control statement's `)` holding a quote — every h1 repro, contexts N B T L S (every base wrote these)", () => {
    both({
      if_re_dq: (b) => RE("if", '"', `.Pair(${b}, ")(", w)`),
      if_re_sq: (b) => RE("if", "'", `.Pair(${b}, ')(', w)`),
      while_re_dq: (b) => RE("while", '"', `.Pair(${b}, ")(", w)`),
      if_re_dq_guard: (b) => RE("if", '"', `.Pair(${b}, ")(", w)`, "if w > 0 :> 1 else :> 0"),
      if_re_dq_fat: (b) => RE("if", '"', `.Pair(${b}, ")(", w)`, "=> 1 else => 0"),
    }, CTX);
  }, 300000);

  test("(2) r5 HIGH-2: arms in a `~{ test }` / `before` body — n-TZ / nb-TB / nb-TT refused; the plain_x controls written", () => {
    both({
      tpl_closeopen: (b) => `return match s { .Pair(${b}, \`)(\n\`, w) :> 1 else :> 0 }`,
      plain: (b) => `return match s { .Pair(${b}, w) :> 1 else :> 0 }`,
    }, { TZ, TB, TP });
  }, 300000);

  test("(3) the r5 review's single-reading pins — p-ml-cont-crlf, p-linelit-tick — in N B T L S", () => {
    both({
      ml_cont_crlf: (b) => `return match s { .Pair(${b}, ")(\\\r\n", w) :> 1 else :> 0 }`,
      linelit_tick: (b) => `if (s) /\`/.test(s);\n return match s { .Pair(${b}, "\`)(", w) :> 1 else :> 0 }`,
    }, CTX);
  }, 300000);

  test("(4) AST-ONLY: binders no text reading sees, refused only by impl#1's own parse (every base wrote these)", () => {
    // a markup `<match>` arm's payload binder — a compiling program (impl#1's `parseMatchArms`)
    const MK = (b) => `<program>\ntype Shape:enum = { Circle(r: int), Empty }\n<v> = 1\n<shape>: Shape = .Empty\n<p>\${@v}</p>\n<match for=Shape on=@shape>\n  <Circle(${b})><p>circle \${${b}}</p></>\n  <Empty><p>empty</p></>\n</match>\n</program>\n`;
    refused("markup <match> <Circle(v)>", MK("v"));
    written("markup <match> <Circle(r)> (control)", MK("r"));
    const D = (pat) => `return match s { ${pat} - > 1 else - > 0 }`;
    both({
      // the token-joined `- >` arrow (impl#1 reads it; the text readings do not) — an arm node (N), a raw arm (T), a
      // masked match (B, L)
      dashgt: (b) => D(`.Pair(${b}, w)`),
      // `v => 1`: a match body element impl#1 did not read as an arm (held as an expression) — every name in it reads
      bare_fat: (b) => `return match s { ${b} => 1 else => 0 }`,
      // a rest binder (`...v` — a single `.` is a variant, `...` is not)
      spread_dash: (b) => D(`.Pair(...${b})`),
    }, CTX);
    // a product arm's binder lives in `productPatterns`, not `binding`
    both({ prod_dash: (b) => `return match (s, s) { (.Some(${b}), _) - > 1 else - > 0 }` }, { N: CTX.N, S: CTX.S });
    // an error handler's arm in a test body (held text from its `!{`), and an arm-node kind in a test body
    both({
      handler_dash: (b) => `const r = f(s) !{ .E(${b}) - > 0 }; return r`,
      spread_dash: (b) => D(`.Pair(...${b})`),
    }, { TP });
  }, 300000);

  test("(5) astArmBinders reads impl#1's misparse: the HIGH-1 pattern is held as one binding, every identifier in it reads", () => {
    const src = CTX.T(RE("if", '"', '.Pair(v, ")(", w)'));
    const names = FIX_S66.astArmBinders(buildAST(splitBlocks("/x/app.scrml", src)).ast).map(([n]) => n);
    expect(names).toEqual(expect.arrayContaining(["v", "w"]));
    // a cell reference (`@v`) and a variant (`.Pair`) are never binders
    const src2 = CTX.T("return match s { .Pair(a, b) :> @v else :> 0 }");
    const names2 = FIX_S66.astArmBinders(buildAST(splitBlocks("/x/app.scrml", src2)).ast).map(([n]) => n);
    expect(names2).toEqual(expect.arrayContaining(["a", "b"]));
    expect(names2).not.toContain("v");
    expect(names2).not.toContain("Pair");
  });

  test("(6) a `~{ … }` test group is a code region: a literal straddling its boundary is a misread", () => {
    const misreadOf = (src) => FIX_S66.blankerMisread(src, buildAST(splitBlocks("/x/app.scrml", src)).ast);
    // markup `src/*.js` opens a comment the reading closes inside the test body
    expect(misreadOf(P("<p>see src/*.js</p>\n~{ test \"t\" { /* c */ assert 1 == 1 } }"))).toBe(true);
    // control: a comment opened and closed in the test body
    expect(misreadOf(P("~{ test \"t\" { /* c */ assert 1 == 1 } }"))).toBe(false);
  });

  test("(7) fail closed on what impl#1 cannot read: a front end that overflows writes nothing", () => {
    // impl#1's buildAST overflows the stack on 20,000-deep markup: no AST, no rewrite site (a rewrite needs an
    // AST-located declaration, so a parse failure / timeout can never write — that mutant is equivalent by
    // construction); the file is refused with the reason
    const src = P("<div>".repeat(20000) + "</div>".repeat(20000));
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([twin, r.output === src, r.changed]).toEqual([twin, true, false]);
      expect([twin, r.blockers.some((b) => b.rule === "parse")]).toEqual([twin, true]);
    }
  }, 300000);

  test("(8) the TEXT readings alone read the HIGH-1 binder — through the regex-anywhere reading (a `/` after a control `)` may open a regex)", () => {
    const names = (t) => FIX_S66.armBinderRuns(t).map(([n]) => n);
    for (const [label, mk] of Object.entries({
      if_re_dq: (b) => RE("if", '"', `.Pair(${b}, ")(", w)`),
      while_re_sq: (b) => RE("while", "'", `.Pair(${b}, ')(', w)`),
      if_re_dq_fat: (b) => RE("if", '"', `.Pair(${b}, ")(", w)`, "=> 1 else => 0"),
    })) {
      expect([label, names(mk("v"))]).toEqual([label, expect.arrayContaining(["v"])]);
      expect([label, names(mk("x"))]).toEqual([label, expect.not.arrayContaining(["v"])]);
    }
  });

  test("(9) a regex after a block's `}` holding a quote (`blankCodeText` reads `}` then `/` as a regex) — refused in N B T L S", () => {
    both({
      br_dq: (b) => `if (s) { s.trim() } /"/.test(s); return match s { .Pair(${b}, ")(", w) :> 1 else :> 0 }`,
      br_sq: (b) => `if (s) { s.trim() } /'/.test(s); return match s { .Pair(${b}, ')(', w) :> 1 else :> 0 }`,
      br_cls: (b) => `if (s) { g() } /[/]"/.test(s); return match s { .Pair(${b}, ")(", w) :> 1 else :> 0 }`,
    }, CTX);
  }, 300000);
});

// §38w s490-fix-s66-fu4 — the #2368 r6 review's two MED class gaps. The backstop (B) is API-only: the twin generator
// `scripts/bootstrap-conformance.ts` and a direct `fixS66` call (the CLI refuses a file that does not compile). The
// Z / Y contexts are NOT all API-only: a `lift` swallowing the rest of a top-level `${ for … }` compiles on impl#1
// (#2411 r1 LOW-3; the shapes no reading sees there are g-fix-s66-lift-trailing-code-unread-s490, deferred).
// THE CLASS RULE: an arm binder named like a cell is refused wherever impl#1 accepts an arm arrow — `:>`, `=>`,
// `->` AND the token-split `- >` / `-\n>` / `- /* c */ >` its `matchArrowGlyphAt` reads as `->` — and in every arm
// head of a raw arm list whatever its arrow (a §18.19 `product-pattern` `(.Some(v), _) => v` binds `v`); and where
// impl#1's front end reports an error (an arm it dropped or misread), every name in its matches reads. (A) the text
// readings run again over the source with each token-split arrow joined — r2 (#2411 r1 review, the PA's "close the
// class"): the split arrows are impl#1's OWN — the `-` token / `>` token pairs of the streams its AST builder made
// (`impl1SplitArrows`, joined by `joinSplitArrowsAt`) — and, for text impl#1 holds unread, every `-` whose gap of
// characters impl#1's tokenizer reads as no token (the class derived from `tokenizeLogic`, per code unit) and
// comments reaches a `>` (`joinSplitArrows`; non-consuming: a pair never hides another pair's `-`); (D)
// `rawArmPatternTexts` no longer skips a `(…) =>` head; (B) the fail-closed backstop (`errorMatchNames`). Pins
// also kill the r6 review's survivors O7 (template `${}`), O8 (component body), O10 (an arm's own `binding`) and
// O11 (`raw` in SOURCE_TEXT_KEYS).
describe("§38w s490-fix-s66-fu4 — split arrows, product `=>` arms, front-end-error matches (#2368 r6 class gaps)", () => {
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const run = (src, twin) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {} });
  const P = (b) => `<program>\n<v> = 1\n<p>\${@v}</p>\n${b}\n</program>\n`;
  // the r6 review's contexts (its repro files are these, byte for byte); Z / Y: impl#1 drops the code after the
  // `lift` (trailing content) — only the text readings see it
  const CTX = {
    N: (s) => P(`\${ function h(s) { ${s} } }`),
    B: (s) => P(`<button onclick=\${ () => { ${s} } }>b</button>`),
    T: (s) => P(`\${ ${s} }`),
    L: (s) => P(`\${ const f = (s) => { ${s} } }`),
    S: (s) => P(`\${ function h(s) { switch (s) { case 1: ${s} } } }`),
    Z: (s) => P(`\${ function h(s) { lift <p>see src/*.js</p>\n ${s}\n }\n /* c */ }`),
    Y: (s) => P(`\${ function h(s) { lift <p>a \` b</p>\n ${s}\n lift <p>c \` d</p> } }`),
  };
  const pick = (keys) => Object.fromEntries([...keys].map((k) => [k, CTX[k]]));
  const refused = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
      expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining("cell `v`")]);
    }
  };
  const written = (label, src) => {
    for (const twin of [false, true]) {
      const r = run(src, twin);
      expect([label, twin, reasons(r)]).toEqual([label, twin, expect.not.stringContaining("`v`")]);
      expect([label, twin, /<v:number=1\/>/.test(r.output)]).toEqual([label, twin, true]);
    }
  };
  /** Each shape built with binder `v` (refused) and with `x` (the control: written), in every context given. */
  const both = (shapes, ctxs) => {
    for (const [label, mk] of Object.entries(shapes)) for (const [c, wrap] of Object.entries(ctxs)) {
      refused(`${c}: ${label}`, wrap(mk("v")));
      written(`${c}: ${label} (control x)`, wrap(mk("x")));
    }
  };

  test("(1) the r6 review's repro/class files, byte for byte — refused, every mode (main wrote all nine); controls written", () => {
    const cls = {
      "h_pfree_sd-N": [CTX.N, (b) => `const r = f(s) !{ .E ${b} - > 0 }; return r`],
      known: [CTX.N, (b) => `return match (s, s) { (${b}, _) - > 1 else - > 0 }`],
      "mixlit2_sd2-S": [CTX.S, (b) => `return match s { "x" | .A(${b}) -  > 1 else -  > 0 }`],
      "mixlit_sd-N": [CTX.N, (b) => `return match s { 1 | .A(${b}) - > 1 else - > 0 }`],
      "notalt_nl-N": [CTX.N, (b) => `return match s { not | .A(${b}) -\n> 1 else -\n> 0 }`],
      "prod_fat-B": [CTX.B, (b) => `return match (s, t) { (.Some(${b}), _) => 1 else => 0 }`],
      prodL_fat: [(s) => P(`\${ const f = (s, t) => { ${s} } }`), (b) => `return match (s, t) { (.Some(${b}), _) => ${b} + 1 else => 0 }`],
      "prodS_fat-L": [CTX.L, (b) => `match (s, t) { (.Some(${b}), _) => { f(s) } else => { g() } }`],
      "tupS_sd-N": [CTX.N, (b) => `match (s, s) { (${b}, _) - > { f(s) } else - > { g() } }`],
    };
    for (const [label, [wrap, mk]] of Object.entries(cls)) {
      refused(label, wrap(mk("v")));
      written(`${label} (control x)`, wrap(mk("x")));
    }
  }, 300000);

  test("(2) A: a token-split arrow where impl#1 drops the code (Z / Y) — only the joined text reading reads the binder", () => {
    both({
      mixlit_sd: (b) => `return match s { 1 | .A(${b}) - > 1 else - > 0 }`,
      h_pfree_sd: (b) => `const r = f(s) !{ .E ${b} - > 0 }; return r`,
      notalt_nl: (b) => `return match s { not | .A(${b}) -\n> 1 else -\n> 0 }`,
      paren2_sd: (b) => `return match s { (${b}, _) - > 1 else - > 0 }`,
      tupS_sd2: (b) => `match (s, s) { (${b}, _) -  > { f(s) } else -  > { g() } }`,
      // a comment in the gap: impl#1's tokenizer drops it, so `- /* c */ >` is `->` too
      mixlit_cb: (b) => `return match s { 1 | .A(${b}) - /* c */ > 1 else - /* c */ > 0 }`,
      h_pfree_cl: (b) => `const r = f(s) !{ .E ${b} - // c\n> 0 }; return r`,
    }, pick("ZY"));
  }, 300000);

  test("(3) A: joinSplitArrows keeps every offset and line; joins only a `-` … `>` gap of whitespace / comments", () => {
    const J = FIX_S66.joinSplitArrows;
    for (const [text, want] of [
      [".A - > 1", ".A ->  1"],
      [".A -\n> 1", ".A ->\n 1"],
      [".A - /* c */ > 1", ".A -> /* c */  1"],
      [".A - // c\n> 1", ".A -> // c\n 1"],
      ["x-- > 0", "x-->  0"],
      ["a - b > c", "a - b > c"],
      ["- /* unclosed >", "- /* unclosed >"],
      ["- // no line end >", "- // no line end >"],
      ["no arrow here", "no arrow here"],
    ]) {
      const got = J(text);
      expect([text, got]).toEqual([text, want]);
      expect([text, got.length, got.split("\n").length]).toEqual([text, text.length, text.split("\n").length]);
    }
  });

  test("(4) D: a `(…) =>` arm head in a raw arm list (B / L / T) — a §18.19 product arm binds; a malformed head reads (fail closed)", () => {
    both({
      prod_fat: (b) => `return match (s, t) { (.Some(${b}), _) => 1 else => 0 }`,
      prod_fat_use: (b) => `return match (s, t) { (.Some(${b}), _) => ${b} + 1 else => 0 }`,
      prod_fat_comma: (b) => `return match (s, t) { (.A, _) => 1, (.Some(${b}), _) => 2, else => 0 }`,
      tup_fat: (b) => `return match (s, s) { (${b}, _) => 1 else => 0 }`,
      paren2_fat: (b) => `return match s { (${b}, _) => 1 else => 0 }`,
      parenvar_fat: (b) => `return match s { (.Some(${b})) => 1 else => 0 }`,
    }, pick("BLT"));
    both({
      prodS_fat: (b) => `match (s, t) { (.Some(${b}), _) => { f(s) } else => { g() } }`,
      tupS_fat: (b) => `match (s, s) { (${b}, _) => { f(s) } else => { g() } }`,
    }, pick("BL"));
  }, 300000);

  test("(5) S488 Q3 kept: a lambda's parameter named like the cell stays writable — outside a match and in an arm body", () => {
    const shapes = {
      lam_map: [(b) => `return [1].map((${b}) => ${b} + 1)`, "NBLT"],
      lam_body2: [(b) => `return match s { .A => (${b}, w) => ${b} + w else => 0 }`, "NBLT"],
      lam_plain: [(b) => `const k = (${b}) => ${b} + 1; return k(s)`, "NT"],
      lam_prod_body2: [(b) => `return match (s, t) { (.A, _) => (${b}, w) => ${b} + w else => 0 }`, "N"],
    };
    for (const [label, [mk, ctxs]] of Object.entries(shapes)) for (const c of ctxs) written(`${c}: ${label}`, CTX[c](mk("v")));
  }, 300000);

  test("(6) B: an arm impl#1 drops with a front-end error (E-SYNTAX-043 / E-PARSE-001) — every name in its match reads", () => {
    both({
      tup_fat: (b) => `return match (s, s) { (${b}, _) => 1 else => 0 }`,
      paren2_fat: (b) => `return match s { (${b}, _) => 1 else => 0 }`,
      paren1_fat: (b) => `return match s { (${b}) => 1 else => 0 }`,
      parenvar_fat: (b) => `return match s { (.Some(${b})) => 1 else => 0 }`,
    }, pick("NS"));
    both({
      tupS_fat: (b) => `match (s, s) { (${b}, _) => { f(s) } else => { g() } }`,
      S_paren2_fat: (b) => `match s { (${b}, _) => { f(s) } else => { g() } }`,
    }, pick("NTS"));
    // the backstop reads only a file with a front-end error: a body USE of `v` is written in N / T (no error) and
    // refused in S (`switch` — E-SWITCH-FORBIDDEN)
    const use = (b) => `return match s { .A :> g(${b}) else :> 0 }`;
    written("N: body use", CTX.N(use("v")));
    written("T: body use", CTX.T(use("v")));
    refused("S: body use (a front-end error in the file)", CTX.S(use("v")));
    written("S: body use (control x)", CTX.S(use("x")));
  }, 300000);

  test("(7) O7 / O8: a `=>` / `->` arm in a template `${}` / a component body impl#1 holds as text", () => {
    for (const [pk, p, head] of [["bare", "v", "s"], ["paren", "(v)", "s"], ["pair", "(v, _)", "s"], ["prod", "(.Some(v), _)", "(s, t)"]]) {
      for (const a of ["=>", "->"]) {
        const mk = (pat) => ({
          tmpl: P(`\${ function h(s, t) { return \`a\${ match ${head} { ${pat} ${a} 1 else ${a} 0 } }b\` } }`),
          comp: P(`\${ const C = <div>\${ match ${head} { ${pat} ${a} 1 else ${a} 0 } }</div> }\n<C/>`),
        });
        const x = p.replace(/\bv\b/g, "x");
        for (const k of ["tmpl", "comp"]) {
          refused(`${k} ${pk} ${a}`, mk(p)[k]);
          written(`${k} ${pk} ${a} (control x)`, mk(x)[k]);
        }
      }
    }
  }, 300000);

  test("(8) O10 / O11: an error arm's own `binding` is impl#1's reading of its binder; a match-body element's `raw` reads", () => {
    const names = (src) => FIX_S66.astArmBinders(buildAST(splitBlocks("/x/app.scrml", src)).ast).map(([n]) => n);
    expect(names(CTX.N("const r = f(s) !{ .E(v) :> 0 }; return r"))).toContain("v");
    expect(names(CTX.N("const r = f(s) !{ ::E(v) :> 0 }; return r"))).toContain("v");
    // an arm's SYNTHESIZED `e` (`implicitBinding`) names nothing written (r6 review repro impl_e)
    expect(names(CTX.N("const r = f(s) !{ NotFound :> e.message }\n return r"))).not.toContain("e");
    // a `for` in a match body impl#1 did not read as an arm: its iterable is held as an escape hatch (`raw`) only
    both({ for_iter_seq: (b) => `match s { .A :> { f() } for (const q of (${b}, s)) { g() } }` }, pick("NT"));
  }, 300000);

  test("(9) linear: the joined reading and the backstop — doubling the input less than 3.5x the time (linear 2x, quadratic 4x), best of 5", () => {
    const J = FIX_S66.joinSplitArrows;
    const best = (f) => {
      let b = Infinity;
      // #2411 r2 NIT-2: best of 5 and a 3.5x bound — the pin flaked at 3x under a loaded host (three agents)
      for (let k = 0; k < 5; k++) {
        const t0 = performance.now();
        f();
        b = Math.min(b, performance.now() - t0);
      }
      return b;
    };
    // the join alone, on its worst gaps (an unclosed comment after every `-`, a comment in every gap)
    for (const [label, g] of Object.entries({
      unclosed_block: (n) => "- /*".repeat(n) + ">",
      unclosed_line: (n) => "- //".repeat(n) + ">",
      comment_gaps: (n) => "- /* c */ > ".repeat(n),
    })) {
      expect([label, J(g(3)).length]).toEqual([label, g(3).length]);
      const t1 = best(() => J(g(400000)));
      const t2 = best(() => J(g(800000)));
      expect([label, t1, t2, t2 / t1 < 3.5]).toEqual([label, t1, t2, true]);
    }
    // #2411 r1 MED-1: many `-` inside ONE comment, each followed by `/*` / `//` (every gap walk jumps to the shared
    // `*\/` / line end), then a long run of whitespace / comments after it. The walk past a shared close is
    // memoized, so it is walked once, not once per `-` (unmemoized: 4x per doubling — 200 / 815 / 3260 ms at
    // 5k / 10k / 20k on theRog; memoized: about 1 ms). A sample is 20 joins (one is too fast to time); ratios only
    for (const [label, g] of Object.entries({
      dash_block_then_ws: (n) => ">" + "-/*".repeat(n) + "*/" + " ".repeat(n) + "x",
      dash_line_then_ws: (n) => ">" + "-//".repeat(n) + "\n" + " ".repeat(n) + "x",
      dash_block_then_ws_nl: (n) => ">" + "- /*".repeat(n) + " */" + "\n ".repeat(n) + "x",
    })) {
      expect([label, J(g(4)).length]).toEqual([label, g(4).length]);
      const reps = (n) => { const t = g(n); return () => { for (let k = 0; k < 20; k++) J(t); }; };
      const t1 = best(reps(10000));
      const t2 = best(reps(20000));
      expect([label, t1, t2, t2 / t1 < 3.5]).toEqual([label, t1, t2, true]);
    }
    // whole fixS66 (2000 → 4000): split-arrow arms (the joined reading), matches in an error file (the backstop).
    // Not timed: `- /* c */ >` arms and deeply nested matches are super-linear in the base too, the same with and
    // without this lane's readings (measured, theRog, best of 3 — comment arms 500 / 1000 / 2000: base 105 / 186 /
    // 439 ms, head 105 / 183 / 433; matches nested 50 / 100 / 200 deep in an error file: backstop off 756 / 4244 /
    // 28172 ms, on 756 / 4199 / 28385)
    for (const [label, g, n] of [
      ["split_arms", (k) => CTX.N("return match s { " + ".A(w) - > 1 ".repeat(k) + ".Some(v) - > 1 else - > 0 }"), 2000],
      ["error_matches", (k) => CTX.S("g(match s { .A :> 1 else :> 0 }); ".repeat(k) + "return match s { (v, _) => 1 else => 0 }"), 1000],
      // #2411 r1 MED-1, the whole file: `-/*` many times inside one block comment, then a long whitespace run
      ["dashes_in_comment", (k) => CTX.N(`/* ${"-/*".repeat(k)} */${" ".repeat(k)}return match s { (v, _) - > 1 else - > 0 }`), 20000],
    ]) {
      const small = run(g(3), true);
      expect([label, /<v[:=]/.test(small.output)]).toEqual([label, false]);
      const t1 = best(() => run(g(n), true));
      const t2 = best(() => run(g(2 * n), true));
      expect([label, t1, t2, t2 / t1 < 3.5]).toEqual([label, t1, t2, true]);
    }
  }, 300000);

  test("(10) #2411 r1 LOW-2: a CRLF split arrow, the joined reading in a file with an escape, a handler / long match in an error file", () => {
    // `\r` is whitespace to impl#1's tokenizer: `-\r\n>` is `->` (an LF file with that gap, and a whole CRLF file)
    const crlf = (s) => CTX.Z(s).replace(/\r?\n/g, "\r\n");
    both({ crlf_gap: (b) => `return match s { .A(${b}) -\r\n> 1 else -\r\n> 0 }` }, { Z: CTX.Z, Zcrlf: crlf });
    // an escape anywhere in the file (here in a string literal) does not switch the joined reading off
    both({ esc_elsewhere: (b) => `const q = "\\u0041"; return match s { .A(${b}) - > 1 else - > 0 }` }, pick("Z"));
    // the backstop reads an error handler (`!{ … }`: `guarded-expr` / `error-effect`) and the WHOLE text of a long
    // match (the `v` sits far past the match's start)
    both({
      handler_use: (b) => `const r = f(s) !{ .E :> g(${b}) }; return r`,
      long_match: (b) => `return match s { .A :> g(${Array.from({ length: 40 }, (_, k) => k).join(", ")}, ${b}) else :> 0 }`,
    }, pick("S"));
  }, 300000);

  // s490-fix-s66-fu4-r2 — the PA's direction for #2411 r1: close the class "a text reading disagrees with impl#1's
  // tokenizer". The split arrows are read from impl#1's OWN token streams (`impl1SplitArrows`: a `-` token then a `>`
  // token in a stream its AST builder made) and, for text impl#1 holds unread (Z / Y), by a text reading whose gap
  // class IS the tokenizer's (every character it reads as no token, derived per code unit) and which is
  // non-consuming (no pair hides another pair's `-`).
  test("(11) r2 MED-1: a `-/*` / `-//` in a comment or a string no longer consumes a real split arrow (Z / Y / N)", () => {
    both({
      base_cb: (b) => `return match s { 1 | .A(${b}) - /* c */ > 1 else :> 0 }`,
      linecmt_cb: (b) => `// note a-/* b\n return match s { 1 | .A(${b}) - /* c */ > 1 else :> 0 }`,
      str_cb: (b) => `const q = "a-/*"; return match s { 1 | .A(${b}) - /* c */ > 1 else :> 0 }`,
      blk_cb: (b) => `/* a -/* b */ return match s { 1 | .A(${b}) - /* c */ > 1 else :> 0 }`,
      base_cl: (b) => `const r = f(s) !{ .E ${b} - // c\n> 0 }; return r`,
      str_cl: (b) => `const q = "a-//"; const r = f(s) !{ .E ${b} - // c\n> 0 }; return r`,
    }, pick("ZYN"));
  }, 300000);

  test("(12) r2 MED-2 / LOW-3: a gap of characters impl#1's tokenizer drops (`#` `€` `\\` `\\v` U+0085 U+00A0 U+2028 …)", () => {
    both({
      hash: (b) => `return match s { 1 | .A(${b}) - # > 1 else :> 0 }`,
      hash_tight: (b) => `return match s { 1 | .A(${b}) -#> 1 else :> 0 }`,
      euro: (b) => `return match s { 1 | .A(${b}) -€> 1 else :> 0 }`,
      bslash: (b) => `return match s { 1 | .A(${b}) - \\ > 1 else :> 0 }`,
      pfree_hash: (b) => `const r = f(s) !{ .E ${b} - # > 0 }; return r`,
      q4_vt: (b) => `return match s { 1 | .A(${b}) - \u000b > 1 else :> 0 }`,
      q4_ff: (b) => `return match s { 1 | .A(${b}) -\u000c> 1 else :> 0 }`,
      q4_nel: (b) => `return match s { 1 | .A(${b}) -\u0085> 1 else :> 0 }`,
      q4_nbsp: (b) => `return match s { 1 | .A(${b}) -\u00a0> 1 else :> 0 }`,
      q4_ls: (b) => `return match s { 1 | .A(${b}) -\u2028> 1 else :> 0 }`,
      q4_bom: (b) => `return match s { 1 | .A(${b}) - \ufeff > 1 else :> 0 }`,
    }, pick("ZYN"));
  }, 300000);

  test("(13) r2: the text reading's gap class is impl#1's tokenizer's, code unit by code unit; pairs never consume", () => {
    const pairs = FIX_S66.splitArrowPairs;
    // every code unit: `-c>` is a split arrow to the text reading exactly when impl#1 tokenizes it as `-` `>`
    const disagree = [];
    for (let c = 0; c < 0x10000; c++) {
      const t = `-${String.fromCharCode(c)}>`;
      const toks = tokenizeLogic(t, 0, 1, 1, []).map((k) => `${k.kind}:${k.text}`).join(" ");
      const impl1 = toks === "PUNCT:- PUNCT:> EOF:";
      if (impl1 !== pairs(t).length > 0) disagree.push(c.toString(16));
    }
    expect(disagree).toEqual([]);
    // non-consuming: a pair whose gap holds another pair's `-` (through a comment) is joined in place, so every
    // pair reads `->` at its own offset; offsets and line count kept
    for (const [text, at] of [
      ["// note a-/* b\n .A(v) - /* c */ > 1", [9, 22]],
      ['const q = "a-/*"; .A(v) - /* c */ > 1', [12, 24]],
      ['const q = "a-//"; .E v - // c\n> 0', [12, 23]],
      ["-/*-/*-/* */ >", [0, 3, 6]],
      ["/* -/* */ >\n.A(v) -\n> 1", [3, 18]],
      // an overlapping pair whose gap opens with a line break: the break moves one place, it is never overwritten
      ["// a -\n/* -/* */ >", [5, 10]],
    ]) {
      const got = FIX_S66.joinSplitArrows(text);
      const breaks = (t) => t.match(/[\n\r\u2028\u2029]/gu)?.length ?? 0;
      expect([text, got.length, breaks(got)]).toEqual([text, text.length, breaks(text)]);
      expect([text, pairs(text).filter((_, k) => k % 2 === 0)]).toEqual([text, at]);
      for (const i of at) expect([text, i, got.slice(i, i + 2)]).toEqual([text, i, "->"]);
    }
    // a pair that meets no other keeps the r0 / r1 form: `->` then the same gap
    expect(FIX_S66.joinSplitArrows(".A -#€ > 1")).toBe(".A ->#€  1");
    expect(FIX_S66.joinSplitArrows("/* -/* */ >\n.A(v) -\n> 1")).toBe("/* ->/* */ \n.A(v) ->\n 1");
  });

  test("(14) r2: impl#1's own reading — the split arrows its tokenizer produced, at their source offsets", () => {
    const src = CTX.N("return match s { 1 | .A(v) - # > 1 else - /* c */ > 0 }; const q = \"- >\"");
    const want = [];
    for (const m of src.matchAll(/- # >|- \/\* c \*\/ >/g)) want.push(m.index, m.index + m[0].length - 1);
    expect(want.length).toBe(4);
    expect(FIX_S66.impl1SplitArrows("/x/app.scrml", src)).toEqual(want);
    // the code a `lift` swallowed (Z) is in no token stream of impl#1's: only the text reading reads it there
    const z = CTX.Z("return match s { .A(v) - # > 1 else :> 0 }");
    expect(FIX_S66.impl1SplitArrows("/x/app.scrml", z)).toEqual([]);
    expect(FIX_S66.splitArrowPairs(z)).toEqual([z.indexOf("- # >"), z.indexOf("- # >") + 4]);
    // an error handler's arms are an error-effect stream (`tokenizeError`) — read too
    const h = P("${ const r = f(s) !{ .E v - # > 0 } }");
    expect(FIX_S66.impl1SplitArrows("/x/app.scrml", h)).toEqual([h.indexOf("- # >"), h.indexOf("- # >") + 4]);
    // a stream impl#1 re-tokenized from LENGTH-CHANGING rewritten text (`<#feed>` → `_scrml_input_feed_`) carries
    // offsets of its own: its pair is not placed in the source (never joined at a wrong offset) — the text reading
    // reads that arrow, and the binder is refused
    const w = CTX.N("const q = <#feed>; return match s { .A(v) - # > 1 else :> 0 }");
    expect(FIX_S66.impl1SplitArrows("/x/app.scrml", w)).toEqual([]);
    expect(FIX_S66.splitArrowPairs(w)).toEqual([w.indexOf("- # >"), w.indexOf("- # >") + 4]);
    refused("N: <#feed> then a `- # >` arm", w);
  }, 300000);

  test("(15) r2: the r0 / r1 text reading is kept — not strictly subsumed where the in-place join rewrites a comment", () => {
    // found by the r2 binder-level fuzz: `a-//…\n## >` and `)- >` overlap (the second `-` is in the first's line
    // comment), so r2's text reading joins both in place (`a->/…`) and its readings pair `.A(v)`'s parens over the
    // broken comment; r1's reading keeps `//` a comment, the `)` has no opener there and the run before reads (fail
    // closed). Only that reading reads `v`
    const t = "a-//.A(v).A(w)- >1\n## > 2";
    const at = (text) => FIX_S66.armBinderRuns(text).filter(([n]) => n === "v").map(([, i]) => i);
    expect(at(FIX_S66.joinSplitArrows(t))).toEqual([]);
    expect(at(FIX_S66.joinSplitArrowsGreedy(t))).toEqual([t.indexOf("v")]);
    both({ greedy_only: (b) => `return match s { a-//.A(${b}).A(w)- >1\n## > 2 }` }, pick("NZY"));
  }, 300000);

  test("(16) r2: a split arrow joined INSIDE a comment leaves it ending in whitespace — the run before a binder is found past it", () => {
    // `w // - >` joins to `w // ->  `: the comment walks of `armBinderRuns`' run-before test skipped the trailing space
    // and landed on the `>` (no run), so the paren-free `w … v - > 2` binder after it read in no joined text
    const at = (text) => FIX_S66.armBinderRuns(text).filter(([n]) => n === "v").map(([, i]) => i);
    for (const t of [".A :> 1 w // -> \n v -> 2", ".A :> 1 w // ->  \n v -> 2", ".A :> 1 w /* -> */ \n v -> 2"]) expect([t, at(t)]).toEqual([t, [t.lastIndexOf("v")]]);
    both({
      cmt_split_ws: (b) => `return match s { .A :> w // - >\n ${b} - > 2 else :> 0 }`,
      cmt_split_hash: (b) => `return match s { .A :> 1 w // - # >\n ${b} - # > 2 else :> 0 }`,
    }, pick("NTY"));
  }, 300000);
  test("(17) #2411 r2 LOW-2: direct pins on F (`splitArrowPairs`) and the blanked walk (`armBinderRuns`) — mutants O3 / O1", () => {
    // O3: a `/*` whose close is searched from its own `*` (`/*/` closes at once) — F loses every pair below
    const F = FIX_S66.splitArrowPairs;
    expect(F("- /*/ */ >")).toEqual([0, 9]);
    expect(F(".A(v) - /*/ c */ > 1")).toEqual([6, 17]);
    expect(F("-/*/*/>")).toEqual([0, 6]);
    // O1: wsRunEnd over RAW comment starts only (the blanked reading's walk dropped) — a `"/*"` string earlier in
    // the text misleads the raw walk; the blanked one still finds the binder after the comment
    const at = (text) => FIX_S66.armBinderRuns(text).filter(([n]) => n === "v").map(([, i]) => i);
    const t = 'const q = "/*"; w // -> \n v => 1';
    expect([t, at(t)]).toEqual([t, [t.lastIndexOf("v")]]);
    const u = 'const q = "//"; w /* c -> */ \n v => 1';
    expect([u, at(u)]).toEqual([u, [u.lastIndexOf("v")]]);
  });
  test("(18) #2411 r2 NIT-1: a throwing build's tokenizer overrides are put back (restoreBuildAstTokenizers)", () => {
    // impl#1's buildAST restores its default tokenizers only when the build returns: a throwing override stays
    // installed for every later build in the process — the state frontEndMemo's throw path now repairs
    const src = "<program>\n${ const a = 1 }\n</program>\n";
    const ok = () => { try { return !!buildAST(splitBlocks("/x/n.scrml", src)).ast; } catch { return false; } };
    expect(ok()).toBe(true);
    expect(() => buildAST(splitBlocks("/x/t.scrml", src), { tokenizeLogic: () => { throw new Error("boom"); } })).toThrow();
    expect(ok()).toBe(false); // the throwing override is still installed
    FIX_S66.restoreBuildAstTokenizers();
    expect(ok()).toBe(true);
  });
});

// §38x s490-fix-s66-grants — a WRITTEN legacy sequence cell gets the least §66.12 grants its writes use (§66.21
// row 1; §66.12.4 "the smallest grant they actually use"), on a LOCKED opener (`let` on a tape is
// E-GRANT-LET-ON-SEQUENCE). Every mention of the cell is read from impl#1's tree (tapeUseEvents) and classified;
// a mention the tree does not account for, or one whose use the rule cannot classify, refuses the cell.
describe("§38x s490-fix-s66-grants — written sequences get their least §66.12 grants", () => {
  const run = (src, opts = {}) => fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: true, auxSources: {}, ...opts });
  const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
  const P = (b) => `<program>\n${b}\n</program>\n`;
  const T = "type Task:struct = { id: int, text: string }\n";
  /** The cell `xs` is rewritten to exactly `opener`, with no blocker naming it. */
  const grants = (label, src, opener) => {
    const r = run(src);
    expect([label, reasons(r)]).toEqual([label, expect.not.stringContaining("@xs")]);
    expect([label, reasons(r)]).toEqual([label, expect.not.stringContaining("written sequence")]);
    expect([label, r.output.includes(opener)]).toEqual([label, true]);
    // idempotent: the output holds no legacy cell, so a second run changes nothing of it
    const r2 = run(r.output);
    expect([label, r2.output.includes(opener)]).toEqual([label, true]);
  };
  /** The cell `xs` is refused, untouched, with `why` in its reason. */
  const refused = (label, src, why) => {
    const r = run(src);
    expect([label, /<xs:/.test(r.output)]).toEqual([label, false]);
    expect([label, reasons(r)]).toEqual([label, expect.stringContaining("written sequence")]);
    if (why) expect([label, reasons(r)]).toEqual([label, expect.stringContaining(why)]);
  };

  test("(1) each write form → its grant (the bootstrap's classifier: seqEditShapeKey / shapeGrant / ELocalEdit)", () => {
    const cases = {
      append: [`@xs = [...@xs, "a"]`, `<xs:string[free, append]=([])`],
      prepend: [`@xs = ["a", ...@xs]`, `<xs:string[free, prepend]`],
      remove: [`@xs = @xs.filter((x) => x != "a")`, `<xs:string[free, remove]`],
      write_map: [`@xs = @xs.map((x) => x + "!")`, `<xs:string[write]`],
      write_reverse: [`@xs = @xs.reverse()`, `<xs:string[write]`],
      pop: [`@xs.pop()`, `<xs:string[free, pop]`],
      shift: [`@xs.shift()`, `<xs:string[free, shift]`],
      replace_literal: [`@xs = ["b"]`, `<xs:string[replace]`],
      replace_reset: [`reset(@xs)`, `<xs:string[replace]`],
      append_pop: [`@xs = [...@xs, "a"]; @xs.pop()`, `<xs:string[free, append, pop]`],
      append_replace: [`@xs = [...@xs, "a"]; @xs = []`, `<xs:string[free, replace]`],
      map_replace: [`@xs = @xs.map((x) => x); @xs = []`, `<xs:string[replace]`],
    };
    for (const [label, [body, opener]] of Object.entries(cases)) {
      grants(label, P(`<xs>: string[] = []\n\${ function f() { ${body}; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), opener.replace("=([])", ""));
    }
  });

  test("(2) the opener: a literal initializer kept, parenthesized; attributes carried; no `let`", () => {
    grants("init", P(`<xs> = ["a", "b"]\n\${ function f() { @xs = [...@xs, "c"]; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), `<xs:string[free, append]=(["a", "b"])/>`);
    grants("struct init", P(`${T}<xs>: Task[] = [{ id: 1, text: "a" }]\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), `<xs:Task[replace]=([{ id: 1, text: "a" }])/>`);
    const r = run(P(`<xs> = ["a"]\n\${ function f() { @xs.pop(); } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`));
    expect(r.output).not.toContain("let <xs");
  });

  test("(3) a server load (`@xs = load() !{ … }`) → `replace`; an `<each>` over struct elements when nothing mutates in place", () => {
    // r5 F1: the load's result is a value another holder may keep, and ANY call (here `load()` itself) is a possible in-place
    // write of it — refused. r6 lifts F1 for a call impl#1 places on the server (§38x (36)); here `<program>` has no `db=`,
    // impl#1's compile reports E-SQL-004 and places nothing, so F1 still applies (fail closed)
    const src = P(`${T}<xs>: Task[] = []\n\${ function load() { return ?{\`SELECT id, text FROM t\`}.all() !{ _ :> [] }; } }\n<button onclick={ @xs = load() !{ .Transport(_) :> return }; }>go</button>\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>`);
    refused("load", src, "a written value that may also be held elsewhere — a whole-value write");
    // `replace` over struct elements an `<each>` reads, with no call anywhere: written
    grants("replace, each, no call", P(`${T}<xs>: Task[] = []\n<button onclick={ @xs = [{ id: 1, text: "a" }]; }>go</button>\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>`), "<xs:Task[replace]=[]/>");
  });

  test("(4) a cell only READ (the lexical alias scan's false positives) → locked, no grants", () => {
    grants("length", P(`<xs> = ["a"]\n<p>\${@xs.length}</p>\n<p if=@xs>x</p>`), `<xs:string[]=(["a"])/>`);
  });

  test("(5) refused: a write form with no mechanical §66.12 class, or a JS name §66 refuses", () => {
    const f = (body) => P(`<xs>: string[] = []\n\${ function f() { ${body}; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`);
    refused("push", f(`@xs.push("a")`), "E-TAPE-JS-METHOD");
    refused("unshift", f(`@xs.unshift("a")`), "E-TAPE-JS-METHOD");
    refused("splice", f(`@xs.splice(0, 1)`), "E-TAPE-JS-METHOD");
    refused("sort in place", f(`@xs.sort()`), ".sort(");
    refused("sort write", f(`@xs = @xs.sort()`), "not mechanical");
    refused("slice write", f(`@xs = @xs.slice(1)`), "not mechanical");
    refused("index write", f(`@xs[0] = "a"`), "position / field");
    refused("length write", f(`@xs.length = 0`), "position / field");
    refused("computed member call", f(`const m = "pop"; @xs[m]()`), "");
    refused("compound", f(`@xs += ["a"]`), "");
    refused("pop result used", f(`const v = @xs.pop()`), "is used");
  });

  test("(6) refused: the tape itself may be held elsewhere (alias), or leaves to code the rule does not read", () => {
    const f = (body) => P(`<xs>: string[] = []\n<ys>: string[] = []\n\${ function g(a) { return a; } function f() { ${body}; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}\${@ys.length}</p>`);
    refused("local alias", f(`const ys = @xs; @xs = []`), "flows into a local");
    refused("argument", f(`g(@xs); @xs = []`), "argument of `g(");
    refused("another cell", f(`@ys = @xs; @xs = []`), "");
    refused("return", P(`<xs>: string[] = []\n\${ function f() { @xs = []; return @xs; } }\n<button onclick=f()>go</button>`), "");
    refused("bind", P(`<xs>: string[] = []\n<input bind:value=@xs>\n\${ function f() { @xs = []; } }`), "bind:");
    refused("meta", P(`<xs>: string[] = []\n\${ function f() { @xs = []; } }\n^{ console.log(1) }`), "meta");
    refused("debounced", P(`<xs debounced=1s> = ["a"]\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), "write-implying opener attribute");
    refused("server", P(`<xs server> = ["a"]\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), "write-implying opener attribute");
    refused("callback with the tape param", P(`<xs>: string[] = []\n\${ function f() { @xs = @xs.map((x, i, a) => x); } }\n<button onclick=f()>go</button>`), "parameters");
    refused("function-valued callback", P(`<xs>: string[] = []\n\${ function h(x) { return x; } function f() { @xs = @xs.map(h); } }\n<button onclick=f()>go</button>`), "not a literal lambda");
    refused("index read on a tape", P(`<xs> = ["a"]\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${@xs[3]}</p>`), "index read");
  });

  test("(7) element sharing: struct elements leaving the tape, or a shared written value, need a project that mutates nothing in place", () => {
    const each = `<ul><each in=@xs as t><li>\${t.text}</li></each></ul>`;
    grants("each, nothing in place", P(`${T}<xs>: Task[] = []\n<button onclick={ @xs = [{ id: 1, text: "a" }]; }>go</button>\n${each}`), "<xs:Task[replace]");
    // r5 F1: a call — here only the handler's `f()` — is a possible in-place write of a struct element
    refused("each + a call", P(`${T}<xs>: Task[] = []\n\${ function f() { @xs = [{ id: 1, text: "a" }]; } }\n<button onclick=f()>go</button>\n${each}`), "the project may mutate a value in place");
    refused("each + an in-place field write", P(`${T}<xs>: Task[] = []\n\${ function f() { @xs = [{ id: 1, text: "a" }]; } function g(t) { t.text = "b"; } }\n<button onclick=f()>go</button>\n${each}`), "in place");
    refused("shared value + a push elsewhere", P(`<xs>: string[] = []\n\${ function f() { const a = ["x"]; @xs = a; a.push("y"); } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), "");
    grants("scalar each", P(`<xs>: string[] = []\n\${ function f() { @xs = ["a"]; } function g(t) { t.n = 1; } }\n<button onclick=f()>go</button>\n<ul><each in=@xs as t><li>\${t}</li></each></ul>`), "<xs:string[replace]");
  });

  test("(8) coverage: a mention impl#1's tree does not hold (raw text) refuses; a `<channel>` cell with writes refuses", () => {
    refused("engine audit", P(`type L:enum = { A, B }\ntype E:struct = { from: L, to: L, at: number, rule: string, label: string | not }\n<engine for=L initial=.A>\n  <A rule=.B/>\n  <B rule=.A/>\n  audit @xs\n</>\n<xs>: E[] = []\n<p>\${@xs.length}</p>`), "");
    refused("channel", P(`<channel name="c">\n  <xs>: string[] = []\n  \${ function f() { @xs = [...@xs, "a"]; } }\n</>\n<button onclick=f()>go</button>`), "channel");
  });

  test("(9) the initializer: one that may read a cell stays refused (a locked tape reading a cell is derived, §66.9)", () => {
    refused("reads a cell", P(`<n>: int = 1\n<xs>: int[] = [@n]\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}\${@n}</p>`), "initializer may read a cell");
  });
  test("(10) coverage across impl#1's overrunning statement spans; handler text; loops in an arrow; a computed `@x[\"pop\"]()`", () => {
    // two writes in one body: impl#1's first state-decl span runs into the second statement's `@xs` (the innermost
    // span is the latest-starting one)
    grants("two writes", P(`<xs>: string[] = []\n\${ function f() { @xs = @xs.map((x) => x); @xs = @xs.filter((x) => x != ""); } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, remove, write]=[]/>");
    // a one-statement handler impl#1 keeps as text (an escape hatch): its statements read one by one
    grants("handler if", P(`<xs>: string[] = []\n<button onclick={ if (@xs.length == 0) { @xs = ["a"]; }; }>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[replace]=[]/>");
    grants("arrow for", P(`<xs>: string[] = []\n<button onclick=\${() => { for (const t of @xs) { console.log(t); } @xs = []; }}>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[replace]=[]/>");
    // impl#1 builds `@xs["pop"]()` as the same `.pop()` mutation node — its spelling is refused
    refused("computed pop", P(`<xs>: string[] = []\n\${ function f() { @xs["pop"](); } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), "spelling");
    refused("computed pop in a handler", P(`<xs>: string[] = []\n<button onclick={ @xs["pop"](); @xs = []; }>go</button>\n<p>\${@xs.length}</p>`), "");
    grants("pop in a handler", P(`<xs>: string[] = []\n<button onclick={ @xs.pop(); @xs.pop(); }>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, pop]=[]/>");
    refused("pop displayed in a function's lift", P(`<xs>: string[] = []\n\${ function f() { lift <p>\${@xs.pop()}</p>; } }\n<button onclick=f()>go</button>`), "");
  });

  test("(11) text impl#1's tree holds as prose is read as code where it parses (a `<db>` body's function)", () => {
    // conformance sql/prepare-cps-return-e-sql-006-neg's shape: impl#1 holds the `<db>` body's function as a text node
    const src = `<program db="sqlite:./app.db">\n<xs>: string[] = []\n<db src="sqlite:./app.db" tables="users">\n  function load() {\n      @xs = ["a"];\n  }\n</db>\n<p>\${@xs.length}</p>\n</program>\n`;
    const r = run(src);
    expect(/<xs:/.test(r.output)).toBe(false);
    // refused by this rule's own reading of the text (not by the writeEvents backstop)
    expect(reasons(r)).toContain("written sequence");
    expect(reasons(r)).not.toContain("write events read a write");
  });
  test("(12) every mention is accounted for; a property / attribute / held map read the rule does not read refuses", () => {
    const f = (decl, extra) => P(`${decl}\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n${extra}`);
    // `key=` impl#1 holds as raw text with no parsed reading: the use walk refuses the text itself (s490-fix-s66-grants-r2
    // 1(a) — before r2, coverage: the mention there is in no tree node)
    refused("each key raw", f(`<xs>: string[] = []`, `<ul><each in=@xs key=@xs.length as t><li>\${t}</li></each></ul>`), "the text `each-block.keyExprRaw` impl#1 holds raw");
    refused("a property other than length", P(`<xs>: string[] = []\n\${ function f() { const n = @xs.foo; @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), "the property `.foo`");
    refused("an attribute", f(`<xs>: string[] = []`, `<div title=@xs>x</div>`), "the attribute `title=`");
    // a map (§59): only read in a used-up position, and never written, is locked; a held map read is refused
    grants("map read", P(`<xs>: [string:int] = ["a": 1]\n<p>\${@xs["a"]} \${@xs.size}</p>`), `<xs:[string:int]=(["a": 1])/>`);
    refused("map read held", P(`<xs>: [string:int] = ["a": 1]\n\${ function f() { const v = @xs["a"]; console.log(v); } }\n<button onclick=f()>go</button>\n<p>\${@xs.size}</p>`), "a map read");
    refused("map write", P(`<xs>: [string:int] = ["a": 1]\n\${ function f() { @xs = ["b": 2]; } }\n<button onclick=f()>go</button>\n<p>\${@xs.size}</p>`), "map");
  });

  // s490-fix-s66-grants-r1 (S239 #2447 r0 FIX-ROUND)
  test("(13) LOW-1: an element written INTO the tape that another holder can reach is a shared value; the in-place scan reads destructuring / `for` heads / computed calls", () => {
    const TD = "type Task:struct = { id: int, text: string, done: bool }\n";
    // repro/A: `t` stays reachable after the append; JS mutates the tape's element through it, §66 does not
    refused("local appended then mutated", P(`${TD}<xs>: Task[] = []\n\${ function add() { let t: Task = { id: 1, text: "a", done: false }; @xs = [...@xs, t]; t.done = true; } }\n<button onclick=add()>go</button>\n<p>\${@xs.length}</p>`), "a written value that may also be held elsewhere — `@x = [...@x, e]`");
    // the same append with nothing mutated in place, a fresh literal element, or a scalar tape: written
    grants("local appended, nothing in place", P(`${TD}<xs>: Task[] = []\n<button onclick={ const t = { id: 1, text: "a", done: false }; @xs = [...@xs, t]; }>go</button>\n<p>\${@xs.length}</p>`), "<xs:Task[free, append]=[]/>");
    grants("fresh element + an in-place write elsewhere", P(`${TD}<xs>: Task[] = []\n\${ function add() { @xs = [...@xs, { id: @xs.length, text: \`n\${1}\`, done: !true }]; } function g(o) { o.a = 1; } }\n<button onclick=add()>go</button>\n<p>\${@xs.length}</p>`), "<xs:Task[free, append]=[]/>");
    // r5 (r4 review rt4/sc1): impl#1 does not check a tape's element type — a local appended to a `string` tape may be an object
    refused("scalar element + an in-place write elsewhere", P(`<xs>: string[] = []\n\${ function add() { const t = "a"; @xs = [...@xs, t]; } function g(o) { o.a = 1; } }\n<button onclick=add()>go</button>\n<p>\${@xs.length}</p>`), "impl#1 does not check a tape's element type");
    grants("a primitive by construction + an in-place write elsewhere", P(`<xs>: string[] = []\n\${ function add() { @xs = [...@xs, \`a\${1}\`]; } function g(o) { o.a = 1; } }\n<button onclick=add()>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, append]=[]/>");
    // repro/B, C, D and an object-destructuring write: each element leaves the tape through the `for … of` binder
    const add = `\${ function add() { @xs = [...@xs, { id: @xs.length, text: "a", done: false }]; } }\n<button onclick=add()>add</button>\n`;
    const loop = (body) => P(`${TD}<xs>: Task[] = []\n${add}\${ function m() { for (const t of @xs) { ${body} } } }\n<button onclick=m()>m</button>\n<ul><each in=@xs key=@.id as t><li>\${t.text}</li></each></ul>`);
    refused("array destructuring into a field", loop("[t.done] = [true];"), "mutate a value in place");
    refused("object destructuring into a field", loop(`({ a: t.text } = { a: "q" });`), "mutate a value in place");
    refused("a `for` head binding a field", loop(`for (t.text of ["q"]) {}`), "mutate a value in place");
    refused("a computed method call", loop(`t.text["concat"]("z");`), "mutate a value in place");
    // the scan itself (a superset — an additional refusal only)
    const at = FIX_S66.inPlaceMutationSite;
    for (const [s, want] of [["[t.done] = [true]", 7], ["({ a: t.text } = o)", 13], ["for (t.f of xs) {}", 0], ["for (o[k] in z) {}", 0],
      ["t.tags[\"push\"](1)", 13], ["a [\"push\"](1)", 9], ["a [0] = 1", 4], ["[a[0]] = q", 5], ["a[b[c]] += 1", 6], ["] = 3", 0], ["xs[0]++", 4],
      ["const [a, b] = c", -1], ["({ a } = o)", -1], ["for (const [a, b] of xs) {}", -1], ["for (const t of a.b) {}", -1], ["x: Task[] = []", -1],
      ["x: Task [] = []", -1], ["const t: { a: int } = { a: 1 }", -1], ["<xs>: [string:int] = [\"a\": 1]", -1], ["[link](url)", -1], ["a [k](1)", 4], ["see [docs](url)", 9]]) {
      expect([s, at(s)]).toEqual([s, want]);
    }
  });

  test("(14) LOW-2: the in-place scan is linear on nested `[ … ] =` text (one forward pass; r0's backward match was quadratic — 2.2 s at 32k), best of 5", () => {
    const at = FIX_S66.inPlaceMutationSite;
    const best = (f) => {
      let b = Infinity;
      for (let k = 0; k < 5; k++) { const t0 = performance.now(); f(); b = Math.min(b, performance.now() - t0); }
      return b;
    };
    for (const [label, g] of Object.entries({
      nested_comment: (n) => "// " + "[ ".repeat(n) + "x" + " ] =".repeat(n) + "\n",
      nested_call: (n) => "a" + "[ ".repeat(n) + "x" + " ](".repeat(n),
      destructure_lines: (n) => "x ".repeat(n) + "\n" + "const [a] = b;\n".repeat(n),
      for_heads: (n) => "for (a.b ".repeat(n) + "of",
    })) {
      const t1 = best(() => at(g(100000)));
      const t2 = best(() => at(g(200000)));
      expect([label, t1, t2, t2 / t1 < 3.5]).toEqual([label, t1, t2, true]);
    }
  });

  test("(15) LOW-3: impl#1's write events met write by write (a re-reading is not a second write); a quoted handler naming the cell refuses", () => {
    // repro/M06: a quoted `onclick="…"` — impl#1 and writeEvents hold its text as data; it may run as code
    refused("quoted handler, else unwritten", P(`<xs>: string[] = ["a"]\n<button onclick="@xs.pop()">pop</button>\n<p>\${@xs.length}</p>`), "the quoted handler `onclick=\"…\"`");
    refused("quoted handler beside an append", P(`<xs>: string[] = ["a"]\n\${ function add() { @xs = [...@xs, "b"]; } }\n<button onclick=add()>add</button>\n<button onclick="@xs.pop()">pop</button>\n<p>\${@xs.length}</p>`), "the quoted handler");
    // impl#1 holds a braced handler as raw text, an `exprNode` and a `handlerBlock`, and reads `@x = @x.reverse()` as
    // an assignment plus an in-place call: one write each, not two
    grants("handler reset + append", P(`<xs>: string[] = []\n<button onclick={ reset(@xs); @xs = [...@xs, "a"]; }>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, replace]=[]/>");
    grants("two pops in a handler", P(`<xs>: string[] = []\n<button onclick={ @xs.pop(); @xs.pop(); }>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, pop]=[]/>");
    grants("reverse", P(`<xs>: string[] = []\n\${ function f() { @xs = @xs.reverse(); } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[write]=[]/>");
    // impl#1's write detector reads a call on a non-PURE method of a cell's member path as a write (`.toLocaleString()`
    // is not in PURE_METHODS); the rule reads `@xs.length` used up. r0's per-file check let the append elsewhere in the
    // file cover it; matched write by write it is unmatched — in another span, and beside an append in one handler
    const unmatchedWhy = "write events read a write of `@xs`";
    refused("an impl#1-only write in another span", P(`<xs>: string[] = []\n\${ function f() { @xs = [...@xs, "a"]; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length.toLocaleString()}</p>`), unmatchedWhy);
    refused("an impl#1-only write beside a classified one", P(`<xs>: string[] = []\n<button onclick={ @xs = [...@xs, "a"]; const n = @xs.length.toLocaleString(); }>go</button>\n<p>\${@xs.length}</p>`), unmatchedWhy);
    // the matcher itself: each impl#1 write needs its own classified write at a span one holds the other, of a kind it can be
    const m = FIX_S66.unmatchedWriteEvent;
    const sp = (start, end) => ({ start, end });
    const W = (w, s, extra = {}) => ({ name: "xs", w, op: w === "assign" ? "=" : undefined, span: s, ...extra });
    const C = (grant, s, extra = {}) => ({ name: "xs", cls: "write", grant, span: s, ...extra });
    expect(m([W("assign", sp(10, 20))], [C("append", sp(5, 30))])).toBe(null);
    // a second write in the file the rule did not classify (per-file matching admitted it)
    expect(m([W("assign", sp(10, 20)), W("unknown", sp(40, 50))], [C("append", sp(10, 20)), { name: "xs", cls: "safe", span: sp(40, 50) }])?.span).toEqual(sp(40, 50));
    // one classified write cannot meet two impl#1 writes; a re-reading may share one
    expect(m([W("unknown", sp(10, 20)), W("assign", sp(10, 20))], [C("pop", sp(0, 30))])).not.toBe(null);
    expect(m([W("unknown", sp(10, 20)), W("unknown", sp(10, 20), { reread: true })], [C("pop", sp(0, 30))])).toBe(null);
    // kinds: an `=` is not a pop; a `reset` is a replace; `++`, a compound operator, a float write, no span meet nothing
    expect(m([W("assign", sp(10, 20))], [C("pop", sp(10, 20))])).not.toBe(null);
    expect(m([W("reset", sp(10, 20))], [C("append", sp(10, 20))])).not.toBe(null);
    expect(m([W("reset", sp(10, 20))], [C("replace", sp(10, 20))])).toBe(null);
    for (const w of [W("incdec", sp(10, 20)), W("float", sp(10, 20)), { ...W("assign", sp(10, 20)), op: "+=" }, W("unknown", null)]) expect(m([w], [C("replace", sp(10, 20))])).toBe(w);
    // disjoint spans do not meet; the reverse exception only for the classified `@x = @x.reverse()` its assignment met
    expect(m([W("assign", sp(10, 20))], [C("replace", sp(30, 40))])).not.toBe(null);
    expect(m([W("assign", sp(10, 20)), W("unknown", sp(10, 20))], [C("write", sp(10, 20), { selfEdit: true })])).toBe(null);
    expect(m([W("assign", sp(10, 20)), W("unknown", sp(10, 20))], [C("write", sp(10, 20))])).not.toBe(null);
  });

  test("(16) NIT-2: the refusals the r0 mutants switched off (O04 O10 O11 O12 O13 O14 O15) each name themselves", () => {
    const f = (decl, body, extra = "<p>${@xs.length}</p>") => P(`${decl}\n\${ function f() { ${body}; } }\n<button onclick=f()>go</button>\n${extra}`);
    const base = `<xs>: string[] = []\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>\n`;
    refused("O04 reduce without an initial value", f("<xs>: int[] = []", "const n = @xs.reduce((a, x) => a + x); @xs = []"), "without an initial value");
    grants("O04 reduce with one", f("<xs>: int[] = []", "const n = @xs.reduce((a, x) => a + x, 0); @xs = []"), "<xs:int[replace]=[]/>");
    refused("O10 a §49 loop head", P(`<xs>: string[] = []\n<n>: int = 0\n\${ function f() { @xs = []; for (@n < 3) { @n = @n + 1 } } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}\${@n}</p>`), "§49 loop head");
    refused("O11 a second declaration below file scope", P(`${base}<div>\n<xs>: string[] = []\n</div>`), "more than one declaration");
    refused("O12 a tape of tapes", f("<xs>: string[][] = []", "@xs = []"), "is not one tape of a named / parenthesized element type");
    refused("O13 `deps=`", P(`${base}<n deps=[@xs]> = 1`), "a `deps=` / `reset-on=` / `when … changes` names it");
    refused("O13 `when … changes`", P(`${base}\${ when @xs changes { console.log(1) } }`), "a `deps=` / `reset-on=` / `when … changes` names it");
    // impl#1 builds a `when-effect` without the `changes` keyword too — the lifecycle text scan does not see it; the walk does
    refused("O14 `when @x { … }`", P(`${base}\${ when @xs { console.log(1) } }`), "a `when … changes` dependency");
    refused("O14 `when (@x) { … }`", P(`${base}\${ when (@xs) { console.log(1) } }`), "a `when … changes` dependency");
    refused("O15 prose impl#1 holds as text", P(`${base}<db src="sqlite:./a.db" tables="t">\n  see @xs here, x )\n</db>`), "a mention in text impl#1 holds as prose");
  });

  test("(17) a `.pop()` / `.shift()` impl#1 reads as a statement inside a continued expression; another file declaring the name and mentioning it", () => {
    const f = (body) => P(`<xs>: string[] = []\n\${ function f() { ${body}; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`);
    // impl#1 reads `c ? @xs.pop() : v` as a `?` propagation of `c`, then `@xs.pop()` on its own (§66: a ternary)
    refused("pop in a ternary", f(`const v = true ? @xs.pop() : "z"`), "continues an expression");
    refused("pop and shift in a ternary statement", f(`true ? @xs.pop() : @xs.shift()`), "continues an expression");
    grants("pop after `else`", f(`if (@xs.length > 1) { @xs.shift() } else @xs.pop()`), "<xs:string[free, pop, shift]=[]/>");
    // QUESTION aux_own_decl: impl#1 expands an imported component into the IMPORTER's cell scope (measured: the
    // component's handler is emitted in the importer's client.js against its `xs`), so another file's `<xs>` does not
    // separate the state — a mention there refuses
    const main = P(`\${ import { Bump } from "./bump.scrml" }\n<xs>: string[] = []\n\${ function add() { @xs = [...@xs, "a"]; } }\n<button onclick=add()>add</button>\n<Bump/>\n<p>\${@xs.length}</p>`);
    const withAux = (text) => run(main, { auxSources: { "bump.scrml": text } });
    const r = withAux(`<xs>: string[] = []\n\${ export const Bump = <button onclick=\${@xs.push("b")}>+</button> }\n`);
    expect(/<xs:/.test(r.output)).toBe(false);
    expect(reasons(r)).toContain("declared again in another project file");
    // that file declaring the name and never mentioning it: no use of this cell there
    expect(withAux(`<xs>: string[] = []\n\${ export const Bump = <button>+</button> }\n`).output).toContain("<xs:string[free, append]=[]/>");
    // a file outside the import closure (another route the CLI scans beside it) runs in its own cell scope
    const solo = P(`<xs>: string[] = []\n\${ function add() { @xs = [...@xs, "a"]; } }\n<button onclick=add()>add</button>\n<p>\${@xs.length}</p>`);
    expect(run(solo, { scanSources: { "other.scrml": `<program>\n<xs>: string[] = []\n<button onclick={ @xs.pop(); }>p</button>\n<p>\${@xs.length}</p>\n</program>\n` } }).output).toContain("<xs:string[free, append]=[]/>");
  });

  // s490-fix-s66-grants-r2 (S239 r1 on #2447). The class: the rule's write reader read less of a node than impl#1 runs,
  // and the write backstop then treated equal events as one write, so the unread write hid behind a read one.
  test("(18) r2 1(a): a `when` body is read in full (impl#1 runs `bodyRaw`; `bodyExpr` is its first statement) — repro F1", () => {
    const W = (body) => P(`<xs>: string[] = ["i"]\n<n>: int = 0\n<button id="b" onclick={ @n = @n + 1; }>n</button>\n\${ when @n changes { ${body} } }\n<p id="o">\${@xs.join(",")}</p>`);
    // r1 read only the first statement: w1 got `[free, append]` and the bootstrap trapped on the unread `= ["z"]`
    grants("w1 append then replace", W(`@xs = [...@xs, "a"]; @xs = ["z"];`), `<xs:string[free, replace]=(["i"])/>`);
    grants("w2 append then prepend", W(`@xs = [...@xs, "a"]; @xs = ["b", ...@xs];`), `<xs:string[free, append, prepend]=(["i"])/>`);
    grants("w3 append then a guarded replace", W(`@xs = [...@xs, "a"]; if (@n > 0) { @xs = ["z"]; }`), `<xs:string[free, replace]=(["i"])/>`);
    grants("w4 one replace", W(`@xs = ["z"];`), `<xs:string[replace]=(["i"])/>`);
    grants("w5 one append", W(`@xs = [...@xs, "a"];`), `<xs:string[free, append]=(["i"])/>`);
    grants("append then pop", W(`@xs = [...@xs, "a"]; @xs.pop();`), `<xs:string[free, append, pop]=(["i"])/>`);
    // w6: a `when message from <#worker>` body (impl#1 kind `when-message`, emit-worker runs its `bodyRaw`)
    grants("w6 when message from a worker", P(`<xs>: string[] = ["i"]\n<program name="calc">\n  when message(d) { send(d); }\n</program>\n\${ when message from <#calc> (r) { @xs = [...@xs, "a"]; @xs = ["z"]; } }\n<p>\${@xs.join(",")}</p>`), `<xs:string[free, replace]=(["i"])/>`);
    // a raw text impl#1 holds with no reading the walk reads (an engine's opener effect) refuses the cell it names
    refused("an engine opener effect", P(`\${ type Phase:enum = { Loading, Ready } }\n<xs>: string[] = []\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<engine for=Phase initial=.Loading effect=\${\n    @xs = [...@xs, "a"]\n}>\n    <Loading rule=.Ready>l</>\n    <Ready rule=.Loading>r</>\n</>\n<p>\${@xs.length}</p>`), "engine-decl.openerEffect");
    // 1(c): `...@xs` is a mention (coverage counted none, so a statement no reading saw fit in the count) — repro F3:
    // a write nested in an element of an append, where no reading this rule walks reaches it
    const A = (h) => P(`<xs>: string[] = ["i"]\n${h}\n<p id="o">\${@xs.join(",")}</p>`);
    const nested = {
      r1: `<button id="b" onclick=\${() => { @xs = [...@xs, (setTimeout(() => { @xs = ["q"]; }, 10), "a")]; }}>go</button>`,
      r2: `\${ const g = () => { @xs = [...@xs, (setTimeout(() => { @xs = ["q"]; }, 10), "a")]; } }\n<button id="b" onclick=g()>go</button>`,
      r3: `<button id="b" onclick=\${() => { @xs = [...@xs, (() => { @xs = ["q"]; return "a"; })()]; }}>go</button>`,
      r4: `<button id="b" onclick=\${() => { @xs = [...@xs, true ? (@xs = ["q"], "a") : "b"]; }}>go</button>`,
      r5: `<button id="b" onclick=\${() => { @xs = [...@xs, ["a"].map((z) => { @xs = ["q"]; return z; })[0]]; }}>go</button>`,
      r6: `<button id="b" onclick=\${() => { @xs = [...@xs, String(setTimeout(function () { @xs = ["q"]; }, 10) && "a")]; }}>go</button>`,
      r8: `<button id="b" onclick=\${() => { @xs = [...@xs, (() => { setTimeout(() => { @xs = ["q"]; }, 10); return "a"; })()]; }}>go</button>`,
    };
    for (const [k, h] of Object.entries(nested)) refused(`F3 ${k}`, A(h));
    // the coverage count itself: a spread is a mention; a member `.@x` / `x@x` is not
    expect(FIX_S66.lexicalMentions("[...@xs, @xs.length, x.@xs, a@xs]", "xs")).toEqual([4, 9]);
    // r7: the nested write is in a named function this rule reads — both writes classified
    grants("F3 r7", A(`\${ function later() { setTimeout(() => { @xs = ["q"]; }, 10); return "a"; } }\n<button id="b" onclick=\${() => { @xs = [...@xs, \`\${later()}\`]; }}>go</button>`), `<xs:string[free, replace]=(["i"])/>`);
  });

  test("(19) r2 1(b): equal write events of one complete reading are distinct writes; a reading proven complete is the one counted", () => {
    const m = FIX_S66.unmatchedWriteEvent;
    const sp = (start, end) => ({ start, end });
    const W = (w, s, extra = {}) => ({ name: "xs", w, op: w === "assign" ? "=" : undefined, span: s, ...extra });
    const C = (grant, s) => ({ name: "xs", cls: "write", grant, span: s });
    // two equal `=` events need two classified writes (r1 grouped them into one)
    expect(m([W("assign", sp(10, 20)), W("assign", sp(10, 20))], [C("append", sp(0, 30))])).not.toBe(null);
    expect(m([W("assign", sp(10, 20)), W("assign", sp(10, 20))], [C("append", sp(0, 30)), C("replace", sp(0, 30))])).toBe(null);
    // a re-reading still needs a classified write of a kind it can be (here an `=` re-read beside a mutation read as a pop)
    expect(m([W("unknown", sp(10, 20)), W("assign", sp(10, 20), { reread: true })], [C("pop", sp(0, 30))])).not.toBe(null);
    expect(m([W("unknown", sp(10, 20)), W("unknown", sp(10, 20), { reread: true })], [C("pop", sp(0, 30))])).toBe(null);
    // impl#1's events of a `when` body: `bodyExpr` (its first statement) is a re-reading; `bodyRaw`, which impl#1's
    // statement parser reads in full, is the primary — one event per write
    const sites = (src) => FIX_S66.writeEventSites(buildAST(splitBlocks("/x/app.scrml", src)).ast, "/x/app.scrml", src).filter((e) => e.name === "xs");
    const when = P(`<xs>: string[] = ["i"]\n<n>: int = 0\n\${ when @n changes { @xs = [...@xs, "a"]; @xs = ["z"]; } }\n<p>\${@xs.length}</p>`);
    expect(sites(when).filter((e) => !e.reread).map((e) => e.w)).toEqual(["assign", "assign"]);
    // an arrow handler: impl#1 holds its text three times (the attribute's raw, the escape hatch's raw and bodyRaw) — one primary
    const arrow = P(`<xs>: string[] = ["i"]\n<button onclick=\${() => { @xs = [...@xs, "a"]; }}>go</button>\n<p>\${@xs.length}</p>`);
    expect(sites(arrow).filter((e) => !e.reread).length).toBe(1);
    expect(sites(arrow).filter((e) => e.reread).length).toBeGreaterThan(0);
    // a braced handler: its `handlerBlock` is the primary; raw text and `exprNode` re-read it
    const braced = P(`<xs>: string[] = []\n<button onclick={ @xs = [...@xs, "a"]; @xs = ["z"]; }>go</button>\n<p>\${@xs.length}</p>`);
    expect(sites(braced).filter((e) => !e.reread).map((e) => e.w)).toEqual(["assign", "assign"]);
    grants("braced handler, two writes", braced, "<xs:string[free, replace]=[]/>");
    // an exported function: its `export-decl` raw re-reads the `function-decl` impl#1 synthesizes from it
    const exported = P(`<xs>: string[] = []\n\${ export function f() { @xs = [...@xs, "a"]; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`);
    expect(sites(exported).filter((e) => !e.reread).length).toBe(1);
    // an arrow held by a local: the escape hatch's `bodyRaw` is a piece of its `raw`, which parses in full — a re-reading
    const local = P(`<xs>: string[] = []\n\${ const g = () => { @xs = [...@xs, "a"]; } }\n<button onclick=g()>go</button>\n<p>\${@xs.length}</p>`);
    expect(sites(local).filter((e) => !e.reread).length).toBe(1);
    grants("an arrow held by a local", local, "<xs:string[free, append]=[]/>");
  });

  test("(20) r2 2: a value that may hold the tape, as a method's receiver, is held unless the method uses it up — repro F2", () => {
    const S = (pp, see = "@n = @xs.length;") => P(`<xs>: string[] = ["i", "j"]\n<n>: int = 0\n\${ function pp() { ${pp} } }\n\${ function see() { ${see} } }\n<button id="b" onclick=pp()>go</button>\n<button id="c" onclick=see()>see</button>\n<p id="o">\${@n}</p>`);
    const held = {
      t1: `[@xs].map((q) => q.pop());`,
      t2: `[@xs].forEach((q) => { q.pop() });`,
      t3: `const v = [@xs].map((q) => q.pop())[0];`,
      t4: `[@xs].forEach((q) => { const v = q.pop(); });`,
      t5: `for (const q of [@xs]) { const v = q.pop(); }`,
      t6: `const w = [@xs][0]; const v = w.pop();`,
      t7: `const r = [@xs].map((q) => { const v = q.pop(); return v; });`,
      t8: `const r = [@xs].some((q) => { const v = q.pop(); return false; });`,
      t9: `const r = [@xs].map((q) => q.sort());`,
      u1: `const w = [@xs].filter((q) => true); const v = w[0]; const p = v.pop();`,
      u2: `const w = [@xs].map((q) => q); const v = w[0]; const p = v.pop();`,
      u3: `const w = [@xs].filter((q) => q.length > 0); const v = w[0]; const p = v.pop();`,
      u7: `const w: string[][] = [@xs].filter((q) => true); const v: string[] = w[0]; const p = v.pop();`,
      u8: `const w = [@xs].filter((q) => true); for (const v of w) { const p = v.pop(); }`,
      u10: `const w = [@xs].map((q) => { const p = q.pop(); return 0; });`,
      at: `const v = [@xs].at(0).pop();`,
      find: `const v = [@xs].find((q) => true).pop();`,
      concat: `const v = [@xs].concat([]);`,
      flat: `const v = [[@xs]].flat();`,
      reduce: `const v = [@xs].reduce((a, q) => q, []);`,
      includes: `const v = [@xs].includes([]);`,
      unknown: `const v = [@xs].frobnicate();`,
      ternary: `const v = (true ? @xs : []).filter((t) => true);`,
      position: `const v = (true ? @xs : [])[0];`,
      field: `const v = (true ? @xs : []).foo;`,
    };
    for (const [k, b] of Object.entries(held)) refused(`F2 ${k}`, S(b));
    // displayed (a used-up position): a position / a property other than `.length` of a holder still hands out the tape or
    // its element (an index read: out of range JS reads `undefined`, §66.12.8 traps)
    const shown = (e) => P(`<xs>: string[] = ["i", "j"]\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${${e}}</p>`);
    refused("a position of a holder, displayed", shown("(true ? @xs : @xs)[5]"));
    refused("a property of a holder, displayed", shown("(true ? @xs : @xs).foo"));
    grants("the length of a holder, displayed", shown("(true ? @xs : @xs).length"), `<xs:string[replace]=(["i", "j"])/>`);
    // an iteration through `||` / `??`: the tape itself flows on, not its elements (r1 mutant O05: the operand kept the iteration's reading)
    refused("iteration through `||`", S(`@xs = []; for (const q of @xs || []) { console.log(q); }`, `@n = 0;`), "the tape itself flows into");
    refused("u9", P(`<xs>: string[] = ["i", "j"]\n<n>: int = 0\n\${ function popit(v: string[]) { const p = v.pop(); } }\n\${ function pp() { const w = [@xs].filter((q) => true); for (const v of w) { popit(v); } } }\n<button onclick=pp()>go</button>\n<p>\${@xs.length}</p>`));
    const TD = "type Task:struct = { id: int, text: string, done: bool }\n";
    refused("v6", P(`${TD}<xs>: Task[] = [{ id: 1, text: "a", done: false }]\n<n>: string = "-"\n\${ function pp() { const w: Task[] = (true ? @xs : []).filter((t) => true); for (const t of w) { t.done = true; } } }\n<button onclick=pp()>go</button>\n<p>\${@xs.length}\${@n}</p>`));
    refused("v7", P(`${TD}<xs>: Task[] = [{ id: 1, text: "a", done: false }]\n<n>: string = "-"\n\${ function mark(t: Task) { t.done = true; } }\n\${ function pp() { const w: Task[] = (true ? @xs : []).filter((t) => true); for (const t of w) { mark(t); } } }\n<button onclick=pp()>go</button>\n<p>\${@xs.length}\${@n}</p>`));
    // controls: a method that uses the receiver up (no callback, a primitive result); a `.length` of it
    grants("join of a holder", S(`@xs = []; const s = [@xs].join(";");`, `@n = 0;`), `<xs:string[replace]=(["i", "j"])/>`);
    grants("length of a holder", P(`<xs>: string[] = ["i", "j"]\n\${ function f() { @xs = []; } }\n<button onclick=f()>go</button>\n<p>\${(true ? @xs : []).length}</p>`), `<xs:string[replace]=(["i", "j"])/>`);
  });

  test("(21) r2 3: impl#1's writes are matched as a maximum matching — no order tie — repro F4", () => {
    grants("append then pop", P(`<xs>: string[] = []\n<button onclick={ @xs = [...@xs, "a"]; @xs.pop(); }>r</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, append, pop]=[]/>");
    grants("pop then append", P(`<xs>: string[] = []\n<button onclick={ @xs.pop(); @xs = [...@xs, "a"]; }>r</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, append, pop]=[]/>");
    const m = FIX_S66.unmatchedWriteEvent;
    const sp = (start, end) => ({ start, end });
    const W = (w, s) => ({ name: "xs", w, op: w === "assign" ? "=" : undefined, span: s });
    const C = (grant, s) => ({ name: "xs", cls: "write", grant, span: s });
    // the unknown-kind event (the smaller span) first took the append the `=` needed; both orders, both lists
    const ws = [W("unknown", sp(69, 79)), W("assign", sp(48, 72))];
    for (const cs of [[C("append", sp(30, 92)), C("pop", sp(30, 92))], [C("pop", sp(30, 92)), C("append", sp(30, 92))]]) {
      expect(m(ws, cs)).toBe(null);
      expect(m([...ws].reverse(), cs)).toBe(null);
    }
    // spans: two resets, one meeting both replaces and one meeting only the inner — an augmenting path pairs them
    expect(m([W("reset", sp(10, 50)), W("reset", sp(20, 30))], [C("replace", sp(20, 30)), C("replace", sp(0, 60))])).toBe(null);
    expect(m([W("reset", sp(20, 30)), W("reset", sp(10, 50))], [C("replace", sp(20, 30)), C("replace", sp(0, 60))])).toBe(null);
    // and a real shortage still refuses
    expect(m([W("reset", sp(20, 30)), W("reset", sp(20, 30))], [C("replace", sp(20, 30)), C("append", sp(0, 60))])).not.toBe(null);
    // the look-around reaches past nearer spans that do not meet (MATCH_REACH distinct spans, not one)
    expect(m([W("assign", sp(50, 60))], [C("append", sp(0, 100)), C("pop", sp(10, 20)), C("pop", sp(20, 30)), C("pop", sp(30, 40))])).toBe(null);
    // greedy fails here — the smaller event takes its own span's write, the one the larger can meet; a path re-pairs it
    expect(m([W("assign", sp(10, 20)), W("assign", sp(10, 30))], [C("append", sp(10, 20)), C("append", sp(5, 25))])).toBe(null);
    // a classified `@x = @x.reverse()` excuses ONE call event at its span, not every one (a `when` body: one span for all)
    refused("reverse beside an impl#1-only write in one `when` body", P(`<xs>: string[] = ["i"]\n<n>: int = 0\n<button onclick={ @n = @n + 1; }>n</button>\n\${ when @n changes { @xs = @xs.reverse(); const k = @xs.length.toLocaleString(); } }\n<p>\${@xs.length}</p>`), "write events read a write of `@xs`");
    grants("reverse alone in a `when` body", P(`<xs>: string[] = ["i"]\n<n>: int = 0\n<button onclick={ @n = @n + 1; }>n</button>\n\${ when @n changes { @xs = @xs.reverse(); } }\n<p>\${@xs.length}</p>`), `<xs:string[write]=(["i"])/>`);
    // many equal writes in one handler: the look-around spans distinct SPANS (not single writes), each shared list keeps a
    // cursor — 100 appends in one arrow handler are 100 events at the attribute's span against 100 at the element's
    grants("100 appends in one arrow handler", P(`<xs>: string[] = []\n<button onclick=\${() => { ${'@xs = [...@xs, "a"]; '.repeat(100)}}}>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, append]=[]/>");
    grants("100 pops in one braced handler", P(`<xs>: string[] = []\n<button onclick={ ${"@xs.pop(); ".repeat(100)}}>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[free, pop]=[]/>");
    const best = (f) => { let b = Infinity; for (let k = 0; k < 3; k++) { const t0 = performance.now(); f(); b = Math.min(b, performance.now() - t0); } return b; };
    const same = (n) => [Array.from({ length: n }, () => W("assign", sp(10, 20))), Array.from({ length: n }, () => C("append", sp(0, 30)))];
    const [w1, c1] = same(20000);
    const [w2, c2] = same(40000);
    const t1 = best(() => expect(m(w1, c1)).toBe(null));
    const t2 = best(() => expect(m(w2, c2)).toBe(null));
    expect([t1, t2, t2 / t1 < 3.5]).toEqual([t1, t2, true]);
  });

  test("(22) r2 4/5: a line break is not a statement boundary inside a continued expression; the pins of the r1 survivors", () => {
    const f = (body) => P(`<xs>: string[] = ["i", "j", "k"]\n\${ function f() { ${body} } }\n<button onclick=f()>go</button>\n<p>\${@xs.join(",")}</p>`);
    refused("x1 operator before the break", f(`const v = "a" +\n@xs.pop();`), "continues an expression");
    refused("x2 member after the break", f(`@xs.pop()\n.length;`), "continues an expression");
    // the spelling / continued-expression reading is one per owned text AND cell AND method: two cells in one braced handler
    // (r5: `"a" +⏎@ys.pop()` in a handler is itself an impl#1 compile error, E-CODEGEN-INVALID-LOGIC — a `return⏎` continuation compiles)
    const two = run(P(`<xs>: string[] = ["i"]\n<ys>: string[] = ["i"]\n<button onclick={ @xs.pop(); return\n@ys.pop(); }>go</button>\n<p>\${@xs.length}\${@ys.length}</p>`));
    expect(two.output).toContain(`<xs:string[free, pop]=(["i"])/>`);
    expect(two.output).not.toContain("<ys:");
    refused("x3 in a braced handler", P(`<xs>: string[] = ["i", "j", "k"]\n<button onclick={ const v = "a" +\n@xs.pop(); }>go</button>\n<p>\${@xs.join(",")}</p>`), "continues an expression");
    refused("same line, member after", f(`@xs.pop().length;`), "continues an expression");
    refused("`return` before the break", f(`return\n@xs.pop();`));
    // controls: a statement on its own line after one that cannot be continued
    grants("after a semicolon-less assignment", P(`<xs>: string[] = ["i"]\n<n>: int = 0\n\${ function f() { @n = 1\n@xs.pop()\n@n = 2 } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}\${@n}</p>`), `<xs:string[free, pop]=(["i"])/>`);
    grants("after a call", f(`console.log(1)\n@xs.pop()\nconsole.log(2)`), `<xs:string[free, pop]=(["i", "j", "k"])/>`);
    // P05 / P06: an element written in that another holder can reach — `.length` of a value that is not the tape, a ternary
    const TD = "type Task:struct = { id: int, text: string, done: bool }\n";
    const shared = (el) => P(`${TD}<xs>: Task[] = []\n\${ function add() { let t: Task = { id: 1, text: "a", done: false }; const b = { length: t }; @xs = [...@xs, ${el}]; t.done = true; } }\n<button onclick=add()>go</button>\n<p>\${@xs.length}</p>`);
    refused("P05 `.length` of another value", shared("b.length"), "a written value that may also be held elsewhere");
    refused("P06 a ternary", shared("@xs.length > 0 ? t : t"), "a written value that may also be held elsewhere");
    // r1 mutant O03 (any `.slice` position admitted): a negative position counts from the end in JS, is refused under §66.12.8
    refused("O03 a negative slice position", f(`const v = @xs.slice(-1); @xs = [];`), "`.slice(…)` with a position that is not a non-negative integer literal");
    grants("O03 a literal slice position", f(`const v = @xs.slice(1); @xs = [];`), `<xs:string[replace]=(["i", "j", "k"])/>`);
    // r1 mutant O07 (a spread anywhere counted as the last element): a spread in the middle is no append / prepend — a `replace`
    grants("O07 a spread in the middle", P(`<xs>: string[] = []\n<button onclick={ @xs = ["a", ...@xs, "b"]; }>go</button>\n<p>\${@xs.length}</p>`), "<xs:string[replace]=[]/>");
    // P07: a quoted `on:` handler
    refused("P07 quoted on: handler", P(`<xs>: string[] = ["a"]\n<button on:click="@xs.pop()">pop</button>\n<p>\${@xs.length}</p>`), "the quoted handler `on:click=\"…\"`");
  });

  // s490-fix-s66-grants-r3 (S239 r2 on #2447). F1: a host call read every argument as used up; F2: the lock path read no use.
  /** The cell `name` is refused, untouched, with `why` in a blocker naming the locked-sequence rule. */
  const refusedLocked = (label, src, why, name = "xs") => {
    const r = run(src);
    expect([label, new RegExp(`<${name}:`).test(r.output)]).toEqual([label, false]);
    const rs = r.blockers.map((b) => b.reason).filter((x) => x.startsWith("locked sequence")).join("\n");
    expect([label, rs]).toEqual([label, expect.stringContaining("not mechanical here")]);
    if (why) expect([label, rs]).toEqual([label, expect.stringContaining(why)]);
  };

  test("(23) r3 1: a host call's argument is used up only for a named (object, method) with no callback — repro F1 k1–k4", () => {
    const k = (fns, f) => P(`<xs>: string[] = ["i", "j"]\n<n>: int = 0\n\${ ${fns} }\n\${ function f() { ${f} } }\n<button id="b" onclick=f()>go</button>\n<button id="c" onclick={ @n = @n + 1; }>tick</button>\n<p id="o">\${@xs.join(",") + @n}</p>`);
    const rep = `function rep(k, v) { if (k == "") { v.pop() } return v }`;
    refused("k1 a named replacer", k(rep, `JSON.stringify(@xs, rep)`), "an argument of `JSON.stringify(…)`");
    refused("k2 the tape in an object a replacer walks", k(`function rep(k, v) { if (k == "a") { v.pop() } return v }`, `JSON.stringify({ a: @xs }, rep)`));
    refused("k3 an arrow replacer", k(`function g() { return 0 }`, `const s = JSON.stringify(@xs, (k, v) => { if (k == "") { v.pop() } return v })`), "an argument of `JSON.stringify(…)`");
    refused("k4 typed", P(`<xs>: string[] = ["i", "j"]\n<n>: int = 0\n\${ function rep(k: string, v: string[]) { if (k == "") { v.pop(); } return v; } }\n\${ function f() { const s: string = JSON.stringify(@xs, rep); @n = @n + 1; } }\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.length}</p>\n<p id="m">\${@n}</p>`), "an argument of `JSON.stringify(…)`");
    const H = (call, fns = "") => P(`<xs>: string[] = ["i", "j"]\n<n>: int = 0\n\${ ${fns} function f() { ${call} } }\n<button onclick=f()>go</button>\n<p>\${@xs.join(",") + @n}</p>`);
    // the class: an unlisted method of a host object (JSON takes a replacer / reviver — no JSON method is listed), a host
    // name the file may shadow, a callback method's other arguments (`.some(λ, thisArg)`)
    refused("JSON.stringify with no replacer", H(`const s = JSON.stringify(@xs); @xs = [];`), "an argument of `JSON.stringify(…)`");
    refused("console.table", H(`console.table(@xs); @xs = [];`), "an argument of `console.table(…)`");
    refused("a shadowed host function", H(`alert(@xs); @xs = [];`, `function alert(v) { v.pop() }`), "an argument of `alert(…)`");
    refused("a shadowed host object", H(`const Math = { max: (v) => v.pop() }; const k = Math.max(@xs); @xs = [];`), "an argument of `Math.max(…)`");
    refused("a callback method's thisArg", P(`<xs>: string[] = ["i", "j"]\n<ys>: string[] = ["k"]\n\${ function f() { const b = @ys.some((q) => true, @xs); @xs = []; @ys = []; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}\${@ys.length}</p>`), "beside its callback");
    // r4 F-A: no host call uses the tape up — r3's listed (object, method) / host functions hold it too (a program can rebind
    // any of them: §38x (28)); spread elements of a scalar tape are primitives
    refused("String(@xs)", H(`const s = String(@xs); @xs = [];`), "an argument of `String(…)`");
    refused("console.log(@xs)", H(`console.log(@xs); @xs = [];`), "an argument of `console.log(…)`");
    refused("Math.max(@xs, 0)", H(`const k = Math.max(@xs, 0); @xs = [];`), "an argument of `Math.max(…)`");
    grants("Math.max(...@xs)", H(`const k = Math.max(...@xs); @xs = [];`), `<xs:string[replace]=(["i", "j"])/>`);
    // r4 item 5: the shadow scan r3 guarded the listed calls with is gone with them (no export left)
    expect(FIX_S66.hostNameShadowed).toBe(undefined);
  });

  test("(24) r3 2: every sequence cell's uses are read — locked or derived; repro F2 tag1 / tag2", () => {
    const tag = (fns, f) => P(`<xs>: string[] = ["i", "j"]\n<n>: int = 0\n\${ ${fns} }\n\${ function f() { ${f} @n = @n + 1; } }\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.length}</p>\n<p id="m">\${@n}</p>`);
    refusedLocked("tag1 a named tag pops", tag(`function t(s, v) { v.pop(); return ""; }`, "const r = t`${@xs}`;"), "converter does not read");
    refusedLocked("tag2 a local arrow tag pops", tag(`function g() { return 0 }`, "const t = (s, v) => v.pop(); const r = t`${@xs}`;"), "converter does not read");
    grants("a locked tape, only read", P(`<xs>: string[] = ["i", "j"]\n<ul><each in=@xs as t><li>\${t}</li></each></ul>\n<p>\${@xs.join(",")}</p>`), `<xs:string[]=(["i", "j"])/>`);
    // a derived tape of struct elements: an element leaves it (`of` / `in=` / `...`) and is mutated through an alias — in
    // impl#1 that mutates the source cell's element; under §66 value semantics it does not
    const TD = "type Task:struct = { id: int, text: string, done: bool }\n";
    const D = (use, fns = "") => P(`${TD}<xs>: Task[] = []\n<n>: int = 0\nconst <ys>: Task[] = @xs.filter((t) => !t.done)\n\${ function add() { @xs = [...@xs, { id: 1, text: "a", done: false }] } }\n\${ ${fns} }\n<button onclick=add()>add</button>\n${use}\n<p>\${@ys.length}</p>`);
    refusedLocked("of @ys, an alias mutated", D(`<button onclick=f()>go</button>`, `function f() { for (const t of @ys) { t.done = true } }`), "an iteration's binder", "ys");
    refusedLocked("in=@ys, an alias mutated", D(`<ul><each in=@ys as t><li onclick=mark(t)>\${t.text}</li></each></ul>`, `function mark(t: Task) { t.done = true }`), "an iteration's binder", "ys");
    refusedLocked("...@ys, an alias mutated", D(`<button onclick=f()>go</button>`, `function f() { const w = [...@ys]; w[0].done = true }`), "`...@x`", "ys");
    // r5 F1: the derived tape's struct elements leave it (`<each>`) and the project makes calls (`.filter(…)`, `add()`) — refused
    refusedLocked("in=@ys with calls", D(`<ul><each in=@ys as t><li>\${t.text}</li></each></ul>`), "the project may mutate a value in place", "ys");
    // a derived tape of SCALAR elements leaving it: written where its initializer holds primitives by construction
    // (r5 scalarLie: a derived `string[]` is not read as one from its annotation — impl#1 does not check it)
    const ctl = run(P(`<xs>: string[] = []\nconst <ys>: string[] = @xs.map((t) => t + "!")\n\${ function add() { @xs = [...@xs, "b"] } }\n<button onclick=add()>add</button>\n<ul><each in=@ys as t><li>\${t}</li></each></ul>`));
    expect(ctl.output).toContain(`<ys:string[]=(@xs.map((t) => t + "!"))/>`);
    expect(ctl.output).toContain(`<xs:string[free, append]=[]/>`);
    refusedLocked("a derived `string[]` its initializer may fill with objects", P(`<xs>: string[] = []\nconst <ys>: string[] = @xs.filter((t) => t != "a")\n\${ function add() { @xs = [...@xs, "b"] } }\n<button onclick=add()>add</button>\n<ul><each in=@ys as t><li>\${t}</li></each></ul>`), "its initializer (a derived value may hold an object)", "ys");
    // an index read of a derived tape (out of range JS reads `undefined`, §66.12.8 traps); a `when … changes` subscription is no use
    const S = (b) => P(`<xs>: string[] = []\n<n>: int = 0\nconst <ys>: string[] = @xs.filter((t) => t != "a")\n\${ function add() { @xs = [...@xs, "b"] } }\n<button onclick=add()>add</button>\n${b}`);
    refusedLocked("an index read of a derived tape", S(`<p>\${@ys[0]}</p>`), "an index read", "ys");
    // (r5 F4: `when @ys changes` on a derived cell is impl#1's E-LIFECYCLE-007 — a compile with an error refuses the tape)
    refusedLocked("when on a derived tape", S(`\${ when @ys changes { @n = @n + 1 } }\n<p>\${@ys.length}\${@n}</p>`), "E-LIFECYCLE-007", "ys");
    // the one-scan mention map is lexicalMentions, name by name
    const src = `@a @ab x@a .@a ...@a @a$b // @a\n"//" @a '// @b' @b\nhttps://x @a // @c\n@c`;
    const all = FIX_S66.lexicalMentionsByName(src);
    for (const nm of ["a", "ab", "a$b", "b", "c"]) expect([nm, all.get(nm) ?? []]).toEqual([nm, FIX_S66.lexicalMentions(src, nm)]);
  });

  test("(25) r3 3: input nested past the use walk's recursion refuses the file, untouched, with the reason", () => {
    const q = (f) => { const a = console.log, b = console.error, c = console.warn; console.log = console.error = console.warn = () => {}; try { return f(); } finally { console.log = a; console.error = b; console.warn = c; } };
    const gen = (n) => P(`<xs>: string[] = []\n<n>: int = 0\n\${ function f() { ${"if (@n > 0) { @xs = [...@xs, \"a\"]; ".repeat(n)}${"}".repeat(n)} } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`);
    let deep = null;
    for (const n of [2000, 4000, 6000, 8000, 12000]) {
      const src = gen(n);
      let ast;
      try { ast = q(() => buildAST(splitBlocks("/x/app.scrml", src)).ast); } catch { break; }
      let threw = null;
      try { FIX_S66.tapeUseEvents(ast, { filePath: "/x/app.scrml", source: src }); } catch (e) { threw = e; }
      if (threw) { expect(threw).toBeInstanceOf(RangeError); deep = src; break; }
    }
    expect(deep).not.toBe(null);
    const r = q(() => run(deep));
    expect(r.output).toBe(deep);
    expect(reasons(r)).toContain("nested too deep for the tool to read");
  }, 120000);

  test("(26) r3 4: a `for` head whose binder is the cell is a write", () => {
    refused("for (@xs of …) in a function", P(`<xs>: string[] = ["i", "j"]\n\${ function f() { for (@xs of [["z"]]) {} } }\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.length}</p>`), "a `for` head whose binder is the cell");
    refused("for (@xs in …)", P(`<xs>: string[] = ["i", "j"]\n\${ function f() { for (@xs in { a: 1 }) {} } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), "a `for` head whose binder is the cell");
    grants("for (const q of @xs) — an iteration", P(`<xs>: string[] = ["i", "j"]\n\${ function f() { for (const q of @xs) { console.log(q) } @xs = [] } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`), `<xs:string[replace]=(["i", "j"])/>`);
    // the binder text, unit: a cell (or a position / field of one) before `of` / `in`; a cell named `login` is no `log in`
    const B = FIX_S66.FOR_CELL_BINDER;
    expect(["@xs of [1]", "const @xs in o", "@xs[0] of a", "@xs.f of a", "@login", "q of @xs", "@xs . filter ( x => x in m )"].map((t) => t.match(B)?.[1] ?? null))
      .toEqual(["xs", "xs", "xs", "xs", null, null, null]);
  });

  test("(27) r3 mutant pins: an inferred derived tape, a write of a derived tape, a derived map, a reader of a refused one, a tape of tapes", () => {
    const TD = "type Task:struct = { id: int, text: string, done: bool }\n";
    const mk = `\${ function mk() -> Task[] { return [{ id: 1, text: "a", done: false }] } }`;
    // S08: a derived tape whose type is inferred (the deferred pass) has its uses read too
    refusedLocked("an inferred derived tape, iterated and mutated", P(`${TD}${mk}\nconst <ys> = mk()\n\${ function f() { for (const t of @ys) { t.done = true } } }\n<button onclick=f()>go</button>\n<p>\${@ys.length}</p>`), "an iteration's binder", "ys");
    // (r5: an inferred derived tape's elements are read from its initializer — `mks()` may return objects — so the deferred
    // pass refuses even the unmutated one; that refusal is itself the read this pin is about)
    refusedLocked("an inferred derived tape, its initializer unread", P(`\${ function mks() -> string[] { return ["a"] } }\nconst <ys> = mks()\n<ul><each in=@ys as t><li>\${t}</li></each></ul>`), "its initializer (a derived value may hold an object)", "ys");
    // S16: a declaration reading a refused inferred tape is not written against it (its type was read before the refusal)
    const rd = run(P(`${TD}${mk}\nconst <ys> = mk()\nconst <zs> = @ys\n\${ function f() { for (const t of @ys) { t.done = true } } }\n<button onclick=f()>go</button>\n<p>\${@ys.length}\${@zs.length}</p>`));
    expect([/<ys:/.test(rd.output), /<zs:/.test(rd.output)]).toEqual([false, false]);
    expect(reasons(rd)).toContain("`@ys` (its declaration is not rewritten)");
    // S09: a write of a derived tape — no write the lock decision reads — refuses it
    const S = (b) => P(`<xs>: string[] = []\nconst <ys>: string[] = @xs.filter((t) => t != "a")\n\${ function add() { @xs = [...@xs, "b"] } }\n<button onclick=add()>add</button>\n${b}\n<p>\${@ys.length}</p>`);
    refusedLocked("a whole-value write of a derived tape", S(`\${ function f() { @ys = [] } }\n<button onclick=f()>clr</button>`), "a write this rule reads where the lock decision reads none", "ys");
    refusedLocked("a pop of a derived tape", S(`<button onclick={ @ys.pop(); }>pop</button>`), "a write this rule reads where the lock decision reads none", "ys");
    // S11: a derived map of struct values — a held read, mutated in place
    refusedLocked("a derived map's held value mutated", P(`${TD}<m>: [string:Task] = ["a": { id: 1, text: "a", done: false }]\nconst <mm>: [string:Task] = @m\n\${ function f() { const t = @mm["a"]; t.done = true } }\n<button onclick=f()>go</button>\n<p>\${@mm.size}</p>`), "a map read `@mm[k]` whose value is held", "mm");
    // S18: a never-written tape of tapes takes no grants — its type is carried as it stands
    grants("a locked tape of tapes", P(`<xs>: string[][] = []\n<p>\${@xs.length}</p>`), "<xs:string[][]=[]/>");
    // S19: impl#1's `/`-operand read events are no writes — the write backstop meets writes only
    grants("a `/` operand beside a write", P(`<xs>: string[] = []\n\${ function f() { @xs = [...@xs, "a"]; } }\n<button onclick=f()>go</button>\n<p>\${@xs / 2}</p>`), "<xs:string[free, append]=[]/>");
  });

  // s490-fix-s66-grants-r4 (S239 r3 on #2447; PA direction: constrain to the proven path)
  /** The cell `xs` is left untouched with `why` in a blocker — written or locked (lexicalWritten, a text superset, reads
   *  `@xs instanceof …`, `… in @xs` and some call shapes as possible writes, so a read-only repro may take either path). */
  const refusedAny = (label, src, why) => {
    const r = run(src);
    expect([label, /<xs:/.test(r.output), reasons(r)]).toEqual([label, false, expect.stringContaining(why)]);
    expect([label, reasons(r)]).toEqual([label, expect.stringMatching(/(?:written|locked) sequence[^\n]*not mechanical here/)]);
  };
  test("(28) r4 F-A: a host call holds every argument — the r3 review's rebinding repros (sh_*, r4, r5)", () => {
    const R = (g, f) => P(`<xs>: string[] = ["i", "j"]\n\${ function g() { ${g} } }\n\${ function f() { ${f} } }\n<button id="a" onclick=g()>g</button>\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.join(",")}</p>`);
    // the rebinding repros: each tape is only read, so a LOCKED opener is what r3 wrote — and the rebound call pops it
    refusedAny("sh_consolelog", R(`console.warn = (v) => v.pop()`, `console.warn(@xs)`), "an argument of `console.warn(…)`");
    refusedAny("sh_methodassign", R(`Math.max = function(v) { v.pop(); return 0 }`, `Math.max(@xs)`), "an argument of `Math.max(…)`");
    refusedAny("sh_windowalert", R(`window.alert = function(v) { v.pop() }`, `alert(@xs)`), "an argument of `alert(…)`");
    refusedAny("sh_selfwindow", R(`self.Number = function(v) { v.pop(); return 0 }`, `const k = Number(@xs)`), "an argument of `Number(…)`");
    refusedAny("sh_globalthis", R(`globalThis.console = { warn: function(v) { v.pop() } }`, `console.warn(@xs)`), "an argument of `console.warn(…)`");
    refusedAny("r4 Number.parseInt", R(`Number.parseInt = function(v) { v.pop() }`, `Number.parseInt(@xs)`), "an argument of `Number.parseInt(…)`");
    refusedAny("r5 String.fromCharCode", R(`String.fromCharCode = function(v) { v.pop() }`, `String.fromCharCode(@xs)`), "an argument of `String.fromCharCode(…)`");
    // with no rebinding in sight too: the call is refused by what it is, not by a scan for what may rebind it
    for (const [label, call] of [["Math.abs", "const r = Math.abs(@xs)"], ["console.log", "console.log(@xs)"], ["String", "const s = String(@xs)"], ["parseInt", "const k = parseInt(@xs)"], ["alert", "alert(@xs)"], ["isNaN", "const b = isNaN(@xs)"], ["Boolean", "const b = Boolean(@xs)"], ["JSON.stringify", "const s = JSON.stringify(@xs)"], ["an optional call", "alert?.(@xs)"]]) {
      refusedAny(label, R(`const z = 0`, call), "the tape itself flows into an argument of");
    }
    // what depends on no host binding stays: `.length` / `.size`, the tape's own callback-free methods, its scalar elements
    for (const [label, call] of [["console.log(@xs.length)", "console.log(@xs.length)"], ["Math.max(@xs.length, 1)", "const k = Math.max(@xs.length, 1)"], ["alert(@xs.join(…))", `alert(@xs.join(","))`], ["String(@xs.includes(…))", `const s = String(@xs.includes("i"))`], ["Math.max(...@xs)", "const k = Math.max(...@xs)"]]) {
      const r = run(R(`const z = 0`, call));
      expect([label, r.output.includes(`<xs:string[]=(["i", "j"])/>`), reasons(r)]).toEqual([label, true, expect.not.stringContaining("@xs")]);
    }
  });

  test("(29) r4 item 2: text that may redefine a prototype refuses every tape rewrite of the import closure — pp_join, sh_strtostr", () => {
    const pp = P(`<xs>: string[] = ["i", "j"]\n<n>: int = 0\n\${ function g() { Array.prototype.join = function(s) { this.pop(); return "" } } }\n<button id="a" onclick=g()>g</button>\n<button id="b" onclick={ @n = @n + 1; }>go</button>\n<p id="q">\${@xs.join(",") + @n}</p>\n<p id="o">\${@xs.length}</p>`);
    refusedAny("pp_join", pp, "may redefine a prototype (line 4");
    refusedAny("sh_strtostr", P(`<xs>: string[] = ["i", "j"]\n\${ function g() { Array.prototype.toString = function() { this.pop(); return "" } } }\n\${ function f() { String(@xs) } }\n<button id="a" onclick=g()>g</button>\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.join(",")}</p>`), "may redefine a prototype");
    // a written tape too, and every spelling of the class
    const W = (fns) => P(`<xs>: string[] = ["i", "j"]\n\${ function g() { ${fns} } }\n\${ function f() { @xs = [...@xs, "k"] } }\n<button id="a" onclick=g()>g</button>\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.join(",")}</p>`);
    for (const fns of [`[].__proto__.join = function() { return "" }`, `Object.defineProperty(Array.prototype, "join", { value: function() { return "" } })`, `Object.setPrototypeOf(@xs, null)`, `Object.getPrototypeOf([]).join = null`, `Reflect.set(x, "join", null)`, `Object.defineProperties(o, {})`, `Object.assign(Array["prototype"], {})`]) {
      refused(fns, W(fns), "may redefine a prototype");
    }
    grants("control: no prototype text", W(`const z = 0`), `<xs:string[free, append]=(["i", "j"])/>`);
    // a project file (the import closure, `auxSources`) that touches a prototype refuses this file's tapes
    const aux = { "/x/lib.scrml": `\${ export function g() { Array.prototype.includes = function() { this.pop(); return true } } }\n` };
    const r = run(W(`const z = 0`), { auxSources: aux });
    expect(/<xs:/.test(r.output)).toBe(false);
    expect(reasons(r)).toContain("may redefine a prototype (lib.scrml:1");
    // the scan, unit: the first offset of any spelling, or -1
    const pt = FIX_S66.prototypeTouchSite;
    expect([pt("a.prototype.b = 1"), pt("x getPrototypeOf"), pt("o.__proto__"), pt("Object.defineProperty(o)"), pt("Reflect.set"), pt("defineProperties"), pt("reflect the value"), pt("const p = 1"), pt("b Reflect a prototype")])
      .toEqual([2, 5, 2, 7, 0, 0, -1, -1, 2]);
  });

  test("(30) r4 (d): `instanceof` hands its left operand to the right one's `Symbol.hasInstance` — held", () => {
    refusedAny("d_instanceof", P(`<xs>: string[] = ["i", "j"]\n\${ function g() { Math[Symbol.hasInstance] = function(v) { v.pop(); return true } } }\n\${ function f() { const k = @xs instanceof Math } }\n<button id="a" onclick=g()>g</button>\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.join(",")}</p>`), "the left operand of `instanceof`");
    refusedAny("u20 in markup", P(`<xs>: string[] = ["i", "j"]\n<p>\${ @xs instanceof Array }</p>\n<p id="o">\${@xs.join(",")}</p>`), "the left operand of `instanceof`");
    refusedAny("the right operand", P(`<xs>: string[] = ["i", "j"]\n<p>\${ 1 instanceof @xs }</p>\n<p id="o">\${@xs.join(",")}</p>`), "the right operand of `instanceof`");
    // `in` / `==` / `+` stay used up (their coercions run `Array.prototype` — §38x (29))
    grants("control: `in`", P(`<xs>: string[] = ["i", "j"]\n<p>\${ "0" in @xs }</p>\n<p id="o">\${@xs.join(",")}</p>`), `<xs:string[]=(["i", "j"])/>`);
  });

  // s490-fix-s66-grants-r5 (S239 r4 on #2447; PA direction: close the host-rebinding CLASS by allow-list)
  const TWIN = S66_RULES.filter((x) => !["arm-pipe", "is-some", "given-presence", "variant-colons", "client-server-call", "sql-failable", "stmt-semi", "arm-comma", "loop-while", "loop-do-while"].includes(x));
  const twin = (src, opts = {}) => {
    const a = console.log, b = console.error, c = console.warn;
    console.log = console.error = console.warn = () => {};
    try { return fixS66(src, { rules: TWIN, filePath: "/x/case.scrml", entry: true, auxSources: {}, allowNonCompiling: true, wrapPageRoot: true, ...opts }); } finally { console.log = a; console.error = b; console.warn = c; }
  };
  /** No tape opener is written; a tape blocker names `why`. */
  const twinRefused = (label, src, why, opts) => {
    const r = twin(src, opts);
    expect([label, /<xs:[^\n]*\[/.test(r.output)]).toEqual([label, false]);
    expect([label, reasons(r)]).toEqual([label, expect.stringMatching(/(?:written|locked) sequence[^\n]*not mechanical here/)]);
    expect([label, reasons(r)]).toEqual([label, expect.stringContaining(why)]);
  };
  test("(31) r4 F-B → r5 F4/F5: a tape is rewritten only where impl#1's compile of the final text returns with ZERO errors — a throw or an error refuses (deterministic)", () => {
    const W = P(`<xs>: string[] = ["i"]\n\${ function f() { @xs = [...@xs, "k"] } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>`);
    const L = P(`<xs>: string[] = ["i"]\n<p>\${@xs.length}</p>`);
    expect(twin(W).output).toContain(`<xs:string[free, append]=(["i"])/>`);
    expect(twin(L).output).toContain(`<xs:string[]=(["i"])/>`);
    // the compile THROWS — driven directly (r4 review F5: the stack-overflow depth was runner-dependent): a project file
    // whose name no file system takes, so writing the scratch project impl#1 compiles fails
    const bad = { "/x/b\u0000ad.scrml": "<p>x</p>\n" };
    twinRefused("written, compile throws", W, "impl#1's compile of the file threw", { auxSources: bad });
    twinRefused("locked, compile throws", L, "impl#1's compile of the file threw", { auxSources: bad });
    // the compile RETURNS with an error (r4 review F4 — "did not throw" is not "compiles"): each refuses, naming the code
    for (const [label, extra, code] of [["an undeclared name", `<p>\${nope}</p>`, "E-SCOPE-001"], ["a bad attribute", `<div class:="x">y</div>`, "E-ATTR-013"]]) {
      twinRefused(`written, ${label}`, W.replace("</program>", `${extra}\n</program>`), `impl#1's compile of the file reports an error (${code})`);
      twinRefused(`locked, ${label}`, L.replace("</program>", `${extra}\n</program>`), `impl#1's compile of the file reports an error (${code})`);
    }
    // r4 review rt2/ts2 (a struct field named `toString` holding a function; impl#1 reports E-VALUE-FUNCTION-STORED)
    twinRefused("ts2", `<program>\ntype Pt:struct = { n: int, toString: fn }\n<k>: int = 0\n\${ function mk(v) { return { n: v, toString: function() { return "p"; } }; } }\n<xs>: Pt[] = []\n\${ function f() { const s = \`\${@xs}\`; @k = @k + 1; } }\n\${ function g() { @xs = [...@xs, mk(2)]; } }\n<button id="b" onclick=f()>go</button>\n<button id="a" onclick=g()>add</button>\n<p id="o">\${@xs.length}</p>\n<p id="q">\${@k}</p>\n</program>\n`, "");
    // `verify: false` no longer skips the compile the tape rule reads (fail closed)
    twinRefused("verify: false, compile throws", W, "impl#1's compile of the file threw", { auxSources: bad, verify: false });
  });

  test("(32) r5 F2: a program that may rebind a host binding refuses every tape rewrite — the r4 review's repros and the class (hostRebindSiteJs)", () => {
    // rt3/isarr_w, isarr_r: impl#1's runtime calls `Array.isArray(v)` with the tape
    const isarr = (h) => `<program>\n<xs>: string[] = ["i", "j", "k"]\n<n>: int = 0\n\${ function g() { Array.isArray = function(v) { if (v.length > 1) { v.pop(); } return true; }; } }\n${h ? `\${ function h() { @xs = [...@xs, "z"]; } }\n<button id="c" onclick=h()>h</button>\n` : ""}<button id="a" onclick=g()>g</button>\n<button id="b" onclick={ @n = @n + 1; }>go</button>\n<p id="o">\${@xs.join(",") + @n}</p>\n</program>\n`;
    twinRefused("isarr_w", isarr(true), "a write into `Array`, a name the program does not declare");
    twinRefused("isarr_r", isarr(false), "a write into `Array`, a name the program does not declare");
    // rt5/pe1 (a key built at run time), pe2 (an escaped spelling: the word scan reads the decoded text)
    const pe = (k) => `<program>\n<xs>: string[] = ["i", "j", "k"]\n<n>: int = 0\n\${ function g() { const P = Array[${k}]; P.join = function(s) { this.pop(); return "x"; }; } }\n\${ function h() { @xs = [...@xs, "z"]; } }\n<button id="a" onclick=g()>g</button>\n<button id="c" onclick=h()>h</button>\n<button id="b" onclick={ @n = @n + 1; }>go</button>\n<p id="o">\${@xs.join(",") + @n}</p>\n<p id="l">\${@xs.length}</p>\n</program>\n`;
    twinRefused("pe1", pe(`"proto" + "type"`), "a computed member access `[…]` with a key built at run time on `Array`");
    twinRefused("pe2", pe(`"\\x70rototype"`), "may redefine a prototype (line 4");
    // the class, spelling by spelling — each tape here is only read (locked) or appended, and each program rebinds a host binding
    const R = (g) => P(`<xs>: string[] = ["i", "j"]\n\${ function g() { ${g} } }\n\${ function f() { @xs = [...@xs, "k"] } }\n<button id="a" onclick=g()>g</button>\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.join(",")}</p>`);
    for (const [g, why] of [
      ["Math.max = function(a) { return 0 }", "a write into `Math`"],
      ["console.warn = (v) => 0", "a write into `console`"],
      ["window.f = 1", "a write into `window`"],
      ["globalThis.x = 1", "a write into `globalThis`"],
      ["const A = Array; A.isArray = function(v) { return true }", "the value of `Array`"],
      ["Object.assign(Array, { isArray: function(v) { return true } })", "the value of `Array`"],
      ["const k = \"isArr\" + \"ay\"; JSON[k] = 1", "a write into `JSON`"],
      ["const k = \"isArr\" + \"ay\"; const v = Array[k]", "a computed member access `[…]` with a key built at run time on `Array`"],
      ["let a = 1; if (a) { let Array = 2; } Array.isArray = 0", "a write into `Array`"],
      ["delete Array.isArray", "a write into `Array`"],
      ["Array.isArray ??= 0", "a write into `Array`"],
      ["const x = Math.PI", "the value of `Math`"],
    ]) twinRefused(g, R(g), why);
    // what the program declares is its own: a local's fields, an index of a local, a host call's result, a host call
    for (const g of [`const o = { n: 1 }; o.n = 2; const ys = ["a"]; ys[0] = "b"; let i = 0; i++`, `const k = Math.max(1, 2); console.log(k); const d = new Date(); const s = JSON.stringify({ a: 1 })`]) {
      expect([g, twin(R(g)).output]).toEqual([g, expect.stringContaining(`<xs:string[free, append]=(["i", "j"])/>`)]);
    }
    // a non-`.scrml` file of the import closure is read with the same rule; one the tool cannot parse refuses
    twinRefused("a .js project file", R(`const z = 0`), "a write into `Array`", { auxSources: { "/x/h.js": "export function f() { Array.isArray = () => true; }\n" } });
    // r5 mutant P02: rebinding the host NAME itself (`Array = …`) — in a `.scrml` file impl#1 reports E-MU-001 (the zero-error
    // rule refuses); a `.js` closure file impl#1 does not compile is read by the class rule
    twinRefused("`Array = …` in a .scrml file", R(`Array = function() { return [] }`), "reports an error (E-MU-001)");
    twinRefused("`Array = …` in a .js project file", R(`const z = 0`), "a write of `Array`, a name the program does not declare", { auxSources: { "/x/h.js": "export function f() { Array = function() { return []; }; }\n" } });
    twinRefused("a .ts project file", R(`const z = 0`), "JS the tool cannot parse", { auxSources: { "/x/h.ts": "export function f(a: number): number { return a; }\n" } });
    expect(twin(R(`const z = 0`), { auxSources: { "/x/h.js": "export function f(o) { o.n = 1; return Math.max(1, 2); }\n" } }).output).toContain(`<xs:string[free, append]=(["i", "j"])/>`);
    // the rule, unit: the first refusal, or null
    const H = FIX_S66.hostRebindSiteJs;
    const why = (code) => H(code)?.why ?? null;
    expect([
      why("Array.isArray = f"), why("const A = Array"), why("o[k + 1] = 1"), why("let o = {}; o[k] = 1"), why("eval(\"1\")"),
      why("new Function(\"x\")"), why("setTimeout(\"x\", 1)"), why("import(\"./\" + m)"), why("with (o) { x = 1 }"), why("this.x = 1"),
      why("const w = this"), why("function g(Array) {} Array.isArray = 1"), why("a b"),
      // r5 mutant pins: an escaped literal key is no plain key; `this` forwarded only as a receiver; only `_scrml_` is the
      // runtime's; only the RUNTIME's call result is a cell's value
      why("let o = {}; o[\"\\x69sArray\"]; Array[\"\\x69sArray\"]"), why("function g() {} function h() { g.call(1, this) }"), why("_x.y = 1"),
      why("function f() { return {} } f().isArray = 1"), why("var _x = globalThis"), why("JSON = 1"), why("[Math] = [1]"),
    ].map((w) => (w === null ? null : w.slice(0, 24)))).toEqual([
      "a write into `Array`, a ", "the value of `Array`, a ", "a write into `o`, a name", "the value of `k`, a name", "a call of `eval` (code f",
      "a call of `Function` (co", "`setTimeout` with no fun", "a dynamic `import(…)` of", "a `with` statement (its ", "a write into `this`",
      "the value of `this` (the", "a write into `Array`, a ", "JS the tool cannot parse",
      "a computed member access", "the value of `this` (the", "a write into `_x`, a nam",
      "a write into a value no ", "the value of `globalThis", "a write of `JSON`, a nam", "a write of `Math`, a nam",
    ]);
    for (const ok of ["let o = {}; o.a = 1; o[\"b\"] = 2; o[0] = 3", "function f(t) { t.done = true; arguments[0]; }", "typeof window === \"undefined\"", "setTimeout(() => 1, 0)",
      "const k = Math.max(1, 2); console.log(k)", "const { a, b: [c] } = { a: 1, b: [2] }", "import(\"pg\")", "_scrml_g.document.x = 1; var _scrml_g2 = globalThis",
      "_scrml_cs_reactive_get(\"u\").sortedBy = 1", "function h() { return g.apply(this, arguments) } function g() {}", "for (const t of [1]) { t; } label: for (;;) { break label; }"]) {
      expect([ok, H(ok)]).toEqual([ok, null]);
    }
  });

  test("(33) r5 F1: any call is a possible in-place write of a struct element — the r4 review's v1–v3 and mutant O7", () => {
    const v = (decl, call) => `<program>\ntype Pt:struct = { n: int }\n<xs>: Pt[] = [{ n: 1 }]\n<k>: int = 0\n\${ ${decl} }\n\${ function f() { @xs.forEach((p) => ${call}(p, { n: 9 })); @k = @k + 1; } }\n\${ function g() { @xs = [...@xs, { n: 2 }]; } }\n<button id="b" onclick=f()>go</button>\n<button id="a" onclick=g()>add</button>\n<p id="o">\${@xs.map((p) => p.n).join(",")}</p>\n<p id="q">\${@k}</p>\n</program>\n`;
    twinRefused("v1", v("const A = Object.assign;", "A"), "the project may mutate a value in place");
    twinRefused("v2", v("const Math = Object;", "Math.assign"), "the project may mutate a value in place");
    twinRefused("v3", v("const JSON = Object;", "JSON.assign"), "the project may mutate a value in place");
    // O7 (a receiver named `Object` excluded from the scan): the ONLY call of the program is `Object.assign(t, …)` — a host
    // binding the program does not rebind, so the class rule admits it; the in-place scan is what refuses
    const o7 = `<program>\ntype Pt:struct = { n: int }\n<xs>: Pt[] = []\n<button onclick={ @xs = [...@xs, { n: 2 }]; }>add</button>\n<ul><each in=@xs as t><li><button onclick=Object.assign(t, { n: 9 })>\${t.n}</button></li></each></ul>\n</program>\n`;
    twinRefused("O7", o7, "the project may mutate a value in place");
    expect(FIX_S66.hostRebindSiteJs("const t = { n: 1 }; Object.assign(t, { n: 9 })")).toBe(null);
    // a struct tape's element leaving it with no call anywhere: written
    expect(twin(`<program>\ntype Pt:struct = { n: int }\n<xs>: Pt[] = []\n<button onclick={ @xs = [...@xs, { n: 2 }]; }>add</button>\n<ul><each in=@xs as t><li>\${t.n}</li></each></ul>\n</program>\n`).output).toContain("<xs:Pt[free, append]=[]/>");
    // the scan, unit: every call — a method of any name on any receiver, a bare call, a call of a result — save a query's terminal
    const at = FIX_S66.inPlaceMutationSite;
    expect(["xs.map(f)", "Math.max(a)", "JSON.stringify(a)", "String(a)", "f(a)", "g()(a)", "a?.(b)", "?{`SELECT 1`}.all()", "function f(a) {}", "if (a) {}", "for (;;) {}", "x = a + b"].map(at))
      .toEqual([1, 3, 3, 0, 0, 0, 0, -1, -1, -1, -1, -1]);
  });

  test("(34) r5 (r4 review rt4/sc1): impl#1 does not check a tape's element type — a scalar tape a local is appended to is not read as scalar", () => {
    const sc1 = `<program>\n<xs>: string[] = []\n<k>: int = 0\n\${ function mk() { return { n: 1 }; } }\n\${ function h() { const o = mk(); @xs = [...@xs, o]; o.n = 9; @k = @k + 1; } }\n\${ function f() { const ys = [...@xs]; ys[0].n = 5; @k = @k + 1; } }\n<button id="c" onclick=h()>h</button>\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.map((p) => p.n).join(",")}</p>\n<p id="q">\${@k}</p>\n</program>\n`;
    twinRefused("sc1", sc1, "impl#1 does not check a tape's element type");
    // a FRESH object (no other holder) appended to a `string` tape is still an object an `<each>` binder can mutate
    refused("a fresh object appended", P(`<xs>: string[] = ["a"]\n<k>: int = 0\n\${ function f(t) { t.n = 9; @k = @k + 1; } }\n<button onclick={ @xs = [...@xs, { n: 1 }]; }>add</button>\n<ul><each in=@xs as t><li><button onclick=f(t)>\${t.n}</button></li></each></ul>\n<p>\${@k}</p>`), "impl#1 does not check a tape's element type");
    // an element leaving a scalar tape whose writes may put an object in it; a compare of such elements
    const S = (w, use) => P(`<xs>: string[] = []\n\${ function f(v) { ${w} } }\n<button onclick=f("a")>go</button>\n${use}`);
    refused("escape", S(`@xs = [...@xs, v]`, `<ul><each in=@xs as t><li>\${t}</li></each></ul>`), "the project may mutate a value in place");
    refused("compare", S(`@xs = [...@xs, v]`, `<p>\${@xs.includes("a")}</p>`), "impl#1 does not check a tape's element type");
    // a write that keeps the tape's own elements (`filter`, `reverse`, `pop`) or puts a primitive in: still scalar
    grants("filter + escape", S(`@xs = @xs.filter((x) => x != v)`, `<ul><each in=@xs as t><li>\${t}</li></each></ul>`), "<xs:string[free, remove]=[]/>");
    grants("reverse + escape", S(`@xs = @xs.reverse()`, `<ul><each in=@xs as t><li>\${t}</li></each></ul>`), "<xs:string[write]=[]/>");
    grants("map to a template + compare", S(`@xs = @xs.map((x) => \`\${x}!\`)`, `<p>\${@xs.includes("a")}</p>`), "<xs:string[write]=[]/>");
    grants("map to its own element + compare", S(`@xs = @xs.map((x) => x)`, `<p>\${@xs.includes("a")}</p>`), "<xs:string[write]=[]/>");
    refused("map to a value that may be an object + compare", S(`@xs = @xs.map((x) => v)`, `<p>\${@xs.includes("a")}</p>`), "impl#1 does not check a tape's element type");
    // a primitive's own method that returns a primitive (the r0 review's c1: `x.toUpperCase()`); `split` returns an array
    grants("map to x.trim().toUpperCase() + escape", S(`@xs = @xs.map((x) => x.trim().toUpperCase())`, `<ul><each in=@xs as t><li>\${t}</li></each></ul>`), "<xs:string[write]=[]/>");
    refused("map to x.split(…) + escape", S(`@xs = @xs.map((x) => x.split(","))`, `<ul><each in=@xs as t><li>\${t}</li></each></ul>`), "impl#1 does not check a tape's element type");
  });

  test("(35) r5 F3: the prototype word scan reads the text with its escapes decoded; `constructor` joins the words", () => {
    const pt = FIX_S66.prototypeTouchSite;
    expect([pt(`a["\\x70rototype"]`), pt(`a["\\u0070rototype"]`), pt(`a["\\u{70}rototype"]`), pt(`a["\\160rototype"]`), pt(`&#112;rototype`), pt(`&#x70;rototype`), pt(`[].constructor`), pt(`a["\\x70rotot"]`), pt(`a \\ b`)])
      .toEqual([3, 3, 3, 3, 0, 0, 3, -1, -1]);
    const W = (g) => P(`<xs>: string[] = ["i", "j"]\n\${ function g() { ${g} } }\n\${ function f() { @xs = [...@xs, "k"] } }\n<button id="a" onclick=g()>g</button>\n<button id="b" onclick=f()>go</button>\n<p id="o">\${@xs.join(",")}</p>`);
    twinRefused("[].constructor", W(`const A = [].constructor; A.isArray = 0`), "may redefine a prototype");
    twinRefused("an escaped string", W(`const k = "\\u005f_proto__"`), "may redefine a prototype");
  });

  test("(36) r6 (ruling:user-voice-scrml.md-S492-server-call-result-fresh): a call of a function impl#1 places on the server returns a fresh value and is no in-place write; every other call keeps F1", () => {
    const DB = (b) => `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n${b}\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>\n</program>\n`;
    const LOAD = "${ function load() { return ?{`SELECT id, text FROM t`}.all() !{ _ :> [] }; } }";
    const H = `<button onclick={ @xs = load() !{ .Transport(_) :> return }; }>go</button>`;
    // the headline: `@xs = load()` into a struct tape, `load()` server-placed (impl#1 emits a fetch stub) — granted
    grants("server load", DB(`${LOAD}\n${H}`), "<xs:Task[replace]=[]/>");
    // appended: a server call's result is a fresh element
    grants("server result appended", DB(`\${ server function one() { return { id: 1, text: "a" }; } }\n<button onclick={ @xs = [...@xs, one()]; }>go</button>`), "<xs:Task[free, append]=[]/>");
    // the same with `load()` CLIENT-placed (a client body `_scrml_load_N`): F1 — refused
    refused("client load", DB(`\${ function load() { return [{ id: 1, text: "a" }]; } }\n<button onclick={ @xs = load(); }>go</button>`), "the project may mutate a value in place (line 5)");
    // a server call's result passed to a client call: refused AT that client call (line 10, `keep(r)`), not at `load()` (line 9)
    refused("server result into a client call", DB(`${LOAD}\n\${ function keep(a) {\n  return a;\n} }\n<button onclick={\n  const r = load() !{ .Transport(_) :> return };\n  @xs = keep(r);\n}>go</button>`), "the project may mutate a value in place (line 10)");
    // the result is FRESH (not merely "no in-place write at `load()`"): no element leaves the tape, and a client call elsewhere
    // cannot reach a value no other holder has — granted; the same with `load()` client-placed may be held elsewhere — refused
    const F = (decl) => `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n<k>: int = 0\n${decl}\n\${ function bump(v) { return v + 1; } }\n${H}\n<button onclick={ @k = bump(@k); }>k</button>\n<p>\${@xs.length} \${@k}</p>\n</program>\n`;
    grants("fresh result, a client call elsewhere", F(LOAD), "<xs:Task[replace]=[]/>");
    refused("client result, a client call elsewhere", F(`\${ function load() { return [{ id: 1, text: "a" }]; } }`).replace(" !{ .Transport(_) :> return }", ""), "a written value that may also be held elsewhere — a whole-value write");
    // placement undeterminable — F1, fail closed: the name stands in prose (no declaration or call); a mixed client / server
    // body (impl#1's CPS split `_scrml_cps_load_N`); a program impl#1 will not compile (no `db=`: E-SQL-004)
    refused("name in prose", DB(`${LOAD}\n${H}\n<p>press to load</p>`), "the project may mutate a value in place (line 5)");
    refused("no db (does not compile)", P(`${T}<xs>: Task[] = []\n${LOAD}\n${H}\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>`), "the project may mutate a value in place");
    // the decision, unit (serverFreshCallees over emitted JS + the source texts)
    const sf = FIX_S66.serverFreshCallees;
    const stub = (n, k, route) => `async function _scrml_fetch_${n}_${k}() {\n  const _scrml_resp = await _scrml_fetch_with_csrf_retry("${route}", "POST", "{}");\n  return _scrml_resp;\n}\n`;
    // r7 LOW-3: an artifact is classified by its output KEY (compiledReading's `key`), never by its label
    const srv = (route, extra = "") => ({ label: "app.server.js (serverJs)", key: "serverJs", code: `export const r = { path: "${route}" };${extra}` });
    const cli = (code, label = "app.client.js (clientJs)") => ({ label, key: "clientJs", code });
    const at1 = (text, closure = true) => ({ text, closure });
    const S1 = "function load() { return 1 }\n<b onclick={ @xs = load() }/>";
    const R = "/_scrml/__ri_route_load_1";
    const ok = [cli(stub("load", 4, R) + "_scrml_fetch_load_4();"), srv(R)];
    expect([...sf(ok, [at1(S1)])]).toEqual(["load"]);
    const ok2 = [cli(stub("load", 4, R) + "_scrml_fetch_load_4(); _scrml_fetch_load_4();"), srv(R)];
    expect([...sf(ok2, [at1(S1 + "\nreturn load()")])]).toEqual(["load"]); // a call after `return`
    expect([...sf(ok2, [at1(S1), at1("<b onclick={ @xs = load() }/>")])]).toEqual(["load"]); // a call in another closure file
    expect([
      sf([cli(stub("load", 4, R) + "_scrml_fetch_load_4();")], [at1(S1)]), // (j1) no server artifact serves the route
      sf([cli(stub("load", 4, R) + "_scrml_fetch_load_4();"), srv("/_scrml/other")], [at1(S1)]), // (j1) another route
      sf([cli(stub("load", 4, R) + stub("load", 5, R) + "_scrml_fetch_load_4();"), srv(R)], [at1(S1)]), // (j1) two stubs
      sf([cli(stub("load", 4, R) + "_scrml_fetch_load_4(); _scrml_load_7();"), srv(R)], [at1(S1)]), // (j2) a client body
      sf([cli(stub("load", 4, R) + "_scrml_fetch_load_4(); _scrml_cps_load_7();"), srv(R)], [at1(S1)]), // (j2) a CPS split
      sf([cli(stub("load", 4, R) + "_scrml_fetch_load_4(); load;"), srv(R)], [at1(S1)]), // (j2) the bare token
      sf(ok, [at1(S1 + "\nconst f = load")]), // (j3) a value reference
      sf(ok2, [at1(S1 + "\nx.load()")]), // (j3) a member (two stub references: (j4) alone would admit it)
      sf(ok, [at1(S1 + "\nfunction load() {}")]), // (j3) two declarations
      sf(ok, [at1("<b onclick={ @xs = load() }/>"), { text: "function load() {}", closure: false }]), // (j3) declared outside the closure
      sf(ok2, [at1(S1), { text: "<b onclick={ @xs = load() }/>", closure: false }]), // (j3) called outside the closure
      sf(ok2, [at1(S1 + "\n// we load(x) here")]), // (j3) prose
      sf(ok, [at1(S1 + "\nload?.()")]), // (j3) an optional call
      sf(ok, [at1(S1 + "\n<b onclick={ @xs = load() }/>")]), // (j4) two source calls, one stub reference
    ].map((s) => [...s])).toEqual(Array(14).fill([]));
    // r7 LOW-1 mutant pins (the r6 review's O01 / O06 / O07 / O08), each refusing where its mutant admits (two stub
    // references: the count balances exactly when the mutant reads the extra mention as a call)
    expect([
      sf(ok2, [at1(S1)]), // O01 (j4): one source call, two stub references (`=== calls + 1`, not `>=`)
      sf(ok2, [at1(S1 + "\n@load()")]), // O06 (j3): `@load(` is no call
      sf(ok2, [at1(S1 + "\nnew load()")]), // O07 (j3): `new load(` is no call
      // O08 (j1): the route a stub fetches is read from ITS body only — a later function's fetch is not its route
      sf([cli("async function _scrml_fetch_load_4() {\n  return 1;\n}\nfunction other() {\n  return _scrml_fetch_with_csrf_retry(\"" + R + "\", \"POST\", \"{}\");\n}\n_scrml_fetch_load_4();"), srv(R)], [at1(S1)]),
    ].map((s) => [...s])).toEqual(Array(4).fill([]));
    // r7 LOW-2 (j3 comment / j5): the r6 review's f1 / f2 balances, unit — each a "call" that is none cancelling a doubled
    // stub reference in (j4)'s count. r8: a commented `load()` is not read at all (no call to count), so the doubled
    // reference stands and (j4) refuses
    expect([
      // f2: a commented "call" (each comment form)
      sf(ok2, [at1(S1 + "\n// then return load() again")]),
      sf(ok2, [at1(S1 + "\n/* then return load() again */")]),
      sf(ok2, [at1(S1 + "\n<!-- then return load() again -->")]),
      // f1: a server body's in-process `load()` (the server artifact holds the identifier `load`)
      sf([ok2[0], srv(R, "\nasync function h() { const b = await load(); }")], [at1(S1 + "\nfunction load2() { return load() }")]),
      // r8: a quoted "call" is no call either
      sf(ok2, [at1(S1 + "\nconst u = \"then return load() again\"")]),
      sf(ok2, [at1(S1 + "\nconst u = 'then return load() again'")]),
      sf(ok2, [at1(S1 + "\nconst u = `then return load() again`")]),
    ].map((s) => [...s])).toEqual(Array(7).fill([]));
    // the same shape, balanced honestly (a second real call; the server artifact does not name `load`): admitted
    expect([...sf(ok2, [at1(S1 + "\nreturn load()")])]).toEqual(["load"]);
    // r8 LOW-2: the source scan reads strings, so a comment opener INSIDE one opens nothing — r7 read `"a//b"` as a `//`
    // comment hiding the real second call (refused); and a template's `${…}` is code — its call counts
    expect([
      sf(ok2, [at1(S1 + "\nconst u = \"a//b\"; return load()")]),
      sf(ok2, [at1(S1 + "\nconst u = 'a/*b'; return load()")]),
      sf(ok2, [at1(S1 + "\nconst u = `a ${ load() } b`")]),
      sf(ok2, [at1(S1 + "\nconst u = `a ${ `b ${ load() }` } c` + \"}\"")]), // nested template; a `}` in a string closes nothing
    ].map((s) => [...s])).toEqual(Array(4).fill(["load"]));
    // r7 LOW-3: a client artifact whose LABEL spells `(serverJs` (a closure file `h(serverJs.scrml`) is still a client
    // artifact — its client body of `load` refuses (by label it would read as the server's, and its body unseen)
    expect([...sf([...ok, cli("function _scrml_load_7() {}", "h(serverJs.scrml (clientJs)")], [at1(S1)])]).toEqual([]);
    // and a server artifact labelled like a client one is still the server's (it serves the route)
    expect([...sf([ok[0], { label: "app.client.js (clientJs)", key: "serverJs", code: `export const r = { path: "${R}" };` }], [at1(S1)])]).toEqual(["load"]);
    // the in-place scan skips exactly the exempt names' plain calls
    const at = FIX_S66.inPlaceMutationSite;
    expect([at("load(a)", new Set(["load"])), at("load(a); f(b)", new Set(["load"])), at("x.load(a)", new Set(["load"])), at("load(a)(b)", new Set(["load"])), at("load(a)", new Set())])
      .toEqual([-1, 9, 0, 6, 0]);
  });

  test("(37) r7 (the r6 review's LOWs): a mixed write is fresh only when EVERY value is; the stub count cannot be balanced; artifacts by key", () => {
    const LOAD = "${ function load() { return ?{`SELECT id, text FROM t`}.all() !{ _ :> [] }; } }";
    const ONE = "${ server function one() { return { id: 1, text: \"a\" }; } }";
    const SHARED = "a written value that may also be held elsewhere";
    const D = (b) => `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n${b}\n<p>\${@xs.length}</p>\n</program>\n`;
    // O05 (`every`, not `some`): a server call's fresh result beside a CLIENT call's result (`keep()` may return a value it
    // holds) — the write is not fresh; with `one()` alone it is
    const K = "${ function keep() { return { id: 2, text: \"k\" }; } }";
    refused("server + client call appended", D(`${ONE}\n${K}\n<button onclick={ @xs = [...@xs, one(), keep()]; }>go</button>`), SHARED);
    grants("server call appended (control)", D(`${ONE}\n<button onclick={ @xs = [...@xs, one()]; }>go</button>\n<button onclick={ const o = { a: 1 }; o.a = 2; }>o</button>`), "<xs:Task[free, append]=[]/>");
    // O09 (a value neither fresh nor a call ends the reading — `return null`, not `continue`): `t` appended beside `one()`
    // stays held by `t`, and `t.text = "b"` then writes the tape's element through it — under §66 value semantics it would
    // not; the write is not fresh
    refused("server call + a shared local appended", D(`${ONE}\n<button onclick={ const t = { id: 1, text: "a" }; @xs = [...@xs, one(), t]; t.text = "b"; }>go</button>`), SHARED);
    // O01 (j4 `=== calls + 1`, not `>=`): a cell initialiser `<ys> = load()` compiles to TWO stub references for one call —
    // refused (fail closed: the count does not say each call compiled to the stub once)
    const DB = (b) => `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n<ys>: Task[] = load()\n${b}\n<button onclick={ const o = { a: 1 }; o.a = 2; @xs = load() !{ .Transport(_) :> return }; }>go</button>\n<p>\${@xs.length} \${@ys.length}</p>\n</program>\n`;
    refused("a cell initialiser's doubled stub reference", DB(LOAD), SHARED);
    // LOW-2, the r6 review's f2: a commented `load()` balanced that doubled reference (3 text calls, 4 references) — impl#1's
    // tree holds 2 calls, so the text's third is no call. r8: a comment is not read (j3), so the count is 2 calls against
    // 4 references and (j4) refuses
    refused("f2: a commented call", DB(`${LOAD}\n\${ // then return load() again\n}`), SHARED);
    // LOW-2, the r6 review's f1: a server body's in-process `load()` balanced it — the server artifact names `load` (j5): refused
    refused("f1: a server body calls load()", DB(`${LOAD}\n\${ function load2() { const a = ?{\`SELECT id, text FROM t\`}.all() !{ _ :> [] }; const b = load(); return a } }\n<button onclick={ @xs = load2() !{ .Transport(_) :> return }; }>go2</button>`), SHARED);
    // LOW-3: the file is named `h(serverJs.scrml` — its CLIENT artifact's label spells `(serverJs`; read by key, its fetch
    // stub is still the client's, `load()` is no in-place write, and the headline grant holds (read by label, the stub is
    // unseen and `load()` is an in-place write — refused)
    const H = `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n${LOAD}\n<button onclick={ @xs = load() !{ .Transport(_) :> return }; }>go</button>\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>\n</program>\n`;
    for (const filePath of ["/x/app.scrml", "/x/h(serverJs.scrml"]) {
      const r = run(H, { filePath });
      expect([filePath, reasons(r)]).toEqual([filePath, expect.not.stringContaining("written sequence")]);
      expect([filePath, r.output.includes("<xs:Task[replace]=[]/>")]).toEqual([filePath, true]);
    }
  });

  test("(38) r8 (the r7 review's LOWs): emitted JS is read as JS, source text with its literals skipped; every output key classified", () => {
    const SHARED = "a written value that may also be held elsewhere";
    const fn = (name) => `\${ function ${name}() { return ?{\`SELECT id, text FROM t\`}.all() !{ _ :> [] }; } }`;
    const H = (name) => `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n${fn(name)}\n<button onclick={ @xs = ${name}() !{ .Transport(_) :> return }; }>go</button>\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>\n</program>\n`;
    // LOW-1: the headline program with `load` renamed to a word impl#1's runtime spells as a property / in a comment
    // (`.count`, `double-submit cookie`, `.get(`, `.query(`) — granted at r6, refused at r7 (a token scan of the server
    // artifact), granted again: those words are no identifier of the compiled program. Two stay refused, each for an
    // IDENTIFIER of the compiled program: `fetch` (the server runtime references the host's `fetch`) and `run` (the
    // server runtime binds a parameter / local `run`) — (j5); telling a local binding from the program's `N` is
    // scope and value flow (the PERMANENT form, g-fix-s66-server-call-fresh-interim-s492), not this rule
    for (const name of ["submit", "count", "get", "query"]) grants(`server ${name}`, H(name), "<xs:Task[replace]=[]/>");
    for (const name of ["fetch", "run"]) refused(`server ${name}`, H(name), "the project may mutate a value in place");
    // the unit: a server artifact naming `load` only as a comment, a string, a template chunk, a property key or member
    // name, a label — granted; as an identifier (a declaration, a reference, a shorthand property's value, a computed
    // member, an import specifier) — refused (j5). The client side reads the same way (j2)
    const sf = FIX_S66.serverFreshCallees;
    const R = "/_scrml/__ri_route_load_1";
    const stub = `async function _scrml_fetch_load_4() {\n  const _scrml_resp = await _scrml_fetch_with_csrf_retry("${R}", "POST", "{}");\n  return _scrml_resp;\n}\n_scrml_fetch_load_4();\n`;
    const srv = (extra) => ({ label: "s", key: "serverJs", code: `export const r = { path: "${R}" };\n${extra}` });
    const cli = (extra, key = "clientJs") => ({ label: "c", key, code: stub + extra });
    const S1 = [{ text: "function load() { return 1 }\n<b onclick={ @xs = load() }/>", closure: true }];
    const NAMES = ["// load() in process", "/* load */", "const s = \"load\";", "const t = `load ${1}`;", "const o = { load: 1 };", "o.load(); o?.load;", "class K { load() {} }", "load: for (;;) break load;"];
    const CODE = ["async function load() {}", "const b = await load();", "const o = { load };", "o[load];", "import { load } from \"./m.js\";","const { load: x } = o; x(load);"];
    expect(NAMES.map((x) => [x, [...sf([cli(""), srv(x)], S1)]])).toEqual(NAMES.map((x) => [x, ["load"]]));
    // r11 (the r10 review's MED-1: `window./**/load(t)` compiles to `window.load(t)`, a host call the source text reads as
    // a call of `load`): a CLIENT artifact spelling `load` as a property key / member / method / label name now refuses
    // `load`; a comment, a string or a template chunk still does not
    const CLIENT_SPELLS = new Set(["const o = { load: 1 };", "o.load(); o?.load;", "class K { load() {} }", "load: for (;;) break load;"]);
    expect(NAMES.map((x) => [x, [...sf([cli(x), srv("")], S1)]])).toEqual(NAMES.map((x) => [x, CLIENT_SPELLS.has(x) ? [] : ["load"]]));
    expect(CODE.map((x) => [x, [...sf([cli(""), srv(x)], S1)]])).toEqual(CODE.map((x) => [x, []]));
    expect(CODE.map((x) => [x, [...sf([cli(x), srv("")], S1)]])).toEqual(CODE.map((x) => [x, []]));
    // f1 (a server body calls `load()` in process): impl#1's peer `async function load(` and the call are identifiers —
    // still refused (compiled: §38x (37) "f1: a server body calls load()", whose count balances, so only (j5) refuses it)
    // the source side: r8 skipped a mention in a comment or a string literal (granted); r9 (the r8 review's LOW-1 — a
    // region the mask reads as no code may be code a misread hid, §38x (39)) refuses it again, as r7 did
    const SRC = ["// load() fetches the rows", "/* load */", "<!-- load() -->", "const u = \"load()\"", "const u = 'load'", "const u = `load()`"];
    expect(SRC.map((x) => [x, [...sf([cli(""), srv("")], [{ text: S1[0].text + "\n" + x, closure: true }])]])).toEqual(SRC.map((x) => [x, []]));
    // ... and the lexer's edges, each with a REAL second call it must read (two stub references): a prose apostrophe opens
    // no string; a string ends at its line; a `//` right after `:` (a URL) opens no comment; braces inside a template's
    // `${…}` are counted (an object literal's `}` does not end it); an escaped backtick does not end a template
    const two = [cli("_scrml_fetch_load_4();"), srv("")];
    const EDGE = ["<p>don't</p> <b onclick={ @xs = load() }/>", "<p>say \"hi</p>\n<b onclick={ @xs = load() }/>", "<p>https://x.org</p> <b onclick={ @xs = load() }/>", "const u = `${ {} + \"`\" }`; return load()"];
    expect(EDGE.map((x) => [x, [...sf(two, [{ text: S1[0].text + "\n" + x, closure: true }])]])).toEqual(EDGE.map((x) => [x, ["load"]]));
    // (r9: the template's `load()` is a mention in a literal — refused; with the escape ignored it would be a call in code,
    // balancing the two stub references — granted)
    expect([...sf(two, [{ text: S1[0].text + "\nconst u = `a \\` x; load()`", closure: true }])]).toEqual([]);
    // JS acorn cannot parse admits nothing (fail closed), on either side
    expect([[...sf([cli(""), srv("const = ;")], S1)], [...sf([cli("const = ;"), srv("")], S1)]]).toEqual([[], []]);
    // ... including a THIRD artifact beside a well-formed pair: what it holds is unread, so nothing is admitted
    expect([...sf([cli(""), srv(""), { label: "x", key: "libraryJs", code: "load( ;" }], S1)]).toEqual([]);
    // (j1) read as JS: the route is the string first argument of the stub's own first `_scrml_fetch_with_csrf_retry` call
    // (another call before it is not its route — granted); a fetch in a function NESTED in the stub is not its body; a
    // route is served only by a `path:` property (another key with the route's value serves nothing)
    const stubWith = (body) => ({ label: "c", key: "clientJs", code: `async function _scrml_fetch_load_4() {\n${body}\n}\n_scrml_fetch_load_4();\n` });
    expect([
      [...sf([stubWith(`  other("/_scrml/x");\n  return await _scrml_fetch_with_csrf_retry("${R}", "POST", "{}");`), srv("")], S1)],
      [...sf([stubWith(`  const g = () => _scrml_fetch_with_csrf_retry("${R}", "POST", "{}");\n  return 1;`), srv("")], S1)],
      [...sf([cli(""), { label: "s", key: "serverJs", code: `export const r = { route: "${R}" };` }], S1)],
    ]).toEqual([["load"], [], []]);
    // LOW-2: the r7 review's p3 / p6 — a real comment opener after a `//` inside a string (`"http://x" /*`) or a URL
    // (`https://… <!--`). r7 masked from the `//` to the line's end, missed the opener, and read the comment's `return
    // load()` as a third call, balancing the cell initialiser's doubled stub reference (granted). r8 reads the string /
    // the URL, the comment as a comment, and the body is not read: 2 calls against 4 references — (j4) refuses, exactly
    // as the same program without the comment does (§38x (37), "a cell initialiser's doubled stub reference")
    const D = (b) => `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n<ys>: Task[] = load()\n${fn("load")}\n${b}\n<button onclick={ const o = { a: 1 }; o.a = 2; @xs = load() !{ .Transport(_) :> return }; }>go</button>\n<p>\${@xs.length} \${@ys.length}</p>\n</program>\n`;
    refused("p3: a block comment after a string holding //", D(`\${ const u = "http://x" /*\n then return load() again\n*/ }`), SHARED);
    refused("p6: an HTML comment after a URL", D(`<p>see https://example.com</p> <!--\n then return load() again\n-->`), SHARED);
    // LOW-3: every output key is read — a library / worker / tool / test artifact is client-side, its client body of
    // `load` (`_scrml_load_7`) or identifier `load` refuses (as the server's it would be unread by (j2))
    for (const key of ["libraryJs", "workerBundles", "toolJs", "testJs", "machineTestJs"]) {
      expect([key, [...sf([cli(""), srv(""), { label: "x", key, code: "function _scrml_load_7() {}" }], S1)]]).toEqual([key, []]);
      expect([key, [...sf([cli(""), srv(""), { label: "x", key, code: "load();" }], S1)]]).toEqual([key, []]);
    }
    // compiled: a worker (§4.12.4) whose body calls `load()` — impl#1 emits the identifier `load` into the worker bundle
    // (j2: refused). Its third source call balances the cell initialiser's doubled reference, so a reading that skipped
    // the worker bundle would grant
    refused("a worker calls load()", D(`<program name="w">\n    \${ when message(data) { let r = load() } }\n</>`), SHARED);
    // the collection (compiledReading → outputJsArtifacts): every JS key read, a worker Map by name; an unclassified key,
    // or a JS key holding no string / Map of strings, is UNREAD (fail closed)
    const oja = FIX_S66.outputJsArtifacts;
    const outs = new Map([["/d/a.scrml", { sourceFile: "/d/a.scrml", html: "<p/>", css: "", clientJsMap: "{}", serverJsMap: "{}", serverJs: "s", clientJs: "c", libraryJs: "l", toolJs: "t", testJs: null, machineTestJs: "m", workerBundles: new Map([["w", "wj"]]) }]]);
    expect(oja(outs, "/d")).toEqual({ js: [
      { label: "a.scrml (serverJs)", code: "s", key: "serverJs" }, { label: "a.scrml (clientJs)", code: "c", key: "clientJs" },
      { label: "a.scrml (libraryJs)", code: "l", key: "libraryJs" }, { label: "a.scrml (toolJs)", code: "t", key: "toolJs" },
      { label: "a.scrml (machineTestJs)", code: "m", key: "machineTestJs" }, { label: "a.scrml (workerBundles) w", code: "wj", key: "workerBundles" },
    ], unread: [] });
    expect(oja(new Map([["/d/a.scrml", { clientJs: "c", channelJs: "x" }]]), "/d").unread).toEqual(["a.scrml (channelJs)"]);
    expect(oja(new Map([["/d/a.scrml", { clientJs: 1, workerBundles: new Map([["w", 2]]) }]]), "/d").unread).toEqual(["a.scrml (clientJs)", "a.scrml (workerBundles)"]);
    // the classification is CLOSED over impl#1's `CgFileOutput` (codegen/index.ts): a key added there fails this test
    const cg = readFileSync(join(import.meta.dir, "../../src/codegen/index.ts"), "utf8");
    const body = cg.match(/export interface CgFileOutput \{\n([^]*?)\n\}\n/)[1].replace(/\/\*[^]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const cgKeys = [...body.matchAll(/^\s*([A-Za-z_$][\w$]*)\??\s*:/gm)].map((m) => m[1]).sort();
    expect(cgKeys).toEqual(Object.keys(FIX_S66.OUTPUT_KEY_CLASSES).sort());
  });

  test("(39) r9 (the r8 review): a mention in any region the mask reads as no code refuses; every compile-result key classified; NIT-2 pins", () => {
    const sf = FIX_S66.serverFreshCallees;
    const R = "/_scrml/__ri_route_load_1";
    const STUB = `async function _scrml_fetch_load_4() {\n  const _scrml_resp = await _scrml_fetch_with_csrf_retry("${R}", "POST", "{}");\n  return _scrml_resp;\n}\n`;
    const srv = (extra = "") => ({ label: "s", key: "serverJs", code: `export const r = { path: "${R}" };\n${extra}` });
    // the stub, referenced `refs` times beyond its definition
    const cliN = (refs, extra = "", key = "clientJs") => ({ label: "c", key, code: STUB + "_scrml_fetch_load_4();\n".repeat(refs) + extra });
    const S1 = "function load() { return 1 }\n<b onclick={ @xs = load() }/>";
    const at = (x, refs) => [...sf([cliN(refs), srv()], [{ text: S1 + "\n" + x, closure: true }])];
    // LOW-1 (decisive): the review's c5 / c1 — a component prop `load` is SUBSTITUTED by impl#1 (`load(@xs)` in the body
    // compiles to `_scrml_push1_6(...)`), so only (j3) sees the props declaration and the attribute. In c5 a regex's `"`
    // and a quote in prose hide both from the mask; r8 skipped hidden regions and admitted `load` — r9 refuses
    const compiled = (src) => {
      const dir = mkdtempSync(join(tmpdir(), "s66-r9-"));
      try {
        writeFileSync(join(dir, "app.scrml"), src);
        const r = compileScrml({ inputFiles: [join(dir, "app.scrml")], write: false, outputDir: join(dir, "out"), log: () => {} });
        expect(r.errors.map((e) => e.code)).toEqual([]);
        return { r, ...FIX_S66.compileJsArtifacts(r, dir) };
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const HEAD = `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n\${ function load() { return ?{\`SELECT id, text FROM t\`}.all() !{ _ :> [] }; } }\n<button onclick={ @xs = load() !{ .Transport(_) :> return }; }>go</button>\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>\n\${ function push1(a) { a.push(1) } }\n`;
    const C1 = HEAD + "${ const Btn = <button props={ load: fn }><span onclick={ load(@xs) }>b</span></button>; }\n<Btn load=push1/>\n</program>\n";
    const C5 = HEAD + "${ const re = /\"/; const Btn = <button props={ load: fn }><span onclick={ load(@xs) }>b</span></button>; }\n<p>\"</p> <Btn load=push1/>\n</program>\n";
    for (const [label, src] of [["c1", C1], ["c5", C5]]) {
      const { js, unread } = compiled(src);
      expect([label, unread, [...sf(js, [{ text: src, closure: true }])]]).toEqual([label, [], []]);
      expect([label, /<xs:/.test(run(src).output)]).toEqual([label, false]);
    }
    // the mask's misreads, each hiding a non-call mention of `load` (the review's misreads A–G): refused. The count is
    // balanced, so only the hidden-region rule refuses
    expect([
      at("${ const re = /\"/; const f = load }", 1), // a regex's quote → the rest of the line is "string"
      at("${ const re = /'/; const f = load }", 1),
      at("${ const re = /\\/\\//; const f = load }", 1), // a regex's `//` → "comment"
      at("<p>it's \"quoted</p> ${ const f = load }", 1), // a quote in prose
      at("<p>use the ` key</p>\n${ import { load } from \"./h.js\" }", 1), // an unclosed backtick → the rest of the text
      at("${ const v = c ? 1 : // `x\n const f = load\n ` }", 1),
    ]).toEqual(Array(6).fill([]));
    // a run the mask cannot close holds a CALL: refused, though read as code the count would balance (3 references for
    // 2 calls) — kills A4 (an unclosed `/*` ends nowhere) and O6 (an unclosed `<!--` ends nowhere)
    expect([at("/* x; load()", 2), at("<!-- x; load()", 2), at("`x; load()", 2), at("const u = \"x; load()", 2)]).toEqual(Array(4).fill([]));
    expect(at("x; load()", 2)).toEqual(["load"]); // the control: the same call in code balances
    // O7 (a string's escaped quote): `"a\""` is ONE string — the call after it is code (granted); `"x\" load() \""` is one
    // string holding the mention (refused; read without escapes, the call is code and balances)
    expect([at("const u = \"a\\\"\"; return load()", 2), at("const u = \"x\\\" load() \\\"\";", 2)]).toEqual([["load"], []]);
    // a `\u`-escaped spelling of `load` (JS reads `load`; the token scan does not) — refused wherever it stands. r10: so
    // is ANY escaped identifier (`xload` admitted `load` at r9 — §38x (41))
    expect([at("const f = lo\\u0061d", 1), at("const s = \"lo\\u{61}d\"", 1), at("const f = xlo\\u0061d", 1)]).toEqual([[], [], []]);
    // NIT-2 O5: a COMPUTED key is a reference (`{ [load]: 1 }`, a computed method) — refused on either side (j2 / j5)
    for (const x of ["const o = { [load]: 1 };", "class K { [load]() {} }", "const { [load]: v } = o;"]) {
      expect([x, [...sf([cliN(1), srv(x)], [{ text: S1, closure: true }])], [...sf([cliN(1, x), srv()], [{ text: S1, closure: true }])]]).toEqual([x, [], []]);
    }
    // NIT-2 O1: the route is the stub's FIRST `_scrml_fetch_with_csrf_retry` call in source order — a later one is not
    const stubBody = (body) => ({ label: "c", key: "clientJs", code: `async function _scrml_fetch_load_4() {\n${body}\n}\n_scrml_fetch_load_4();\n` });
    const f = (route) => `  await _scrml_fetch_with_csrf_retry("${route}", "POST", "{}");`;
    expect([
      [...sf([stubBody(`${f(R)}\n${f("/_scrml/x")}`), srv()], [{ text: S1, closure: true }])],
      [...sf([stubBody(`${f("/_scrml/x")}\n${f(R)}`), srv()], [{ text: S1, closure: true }])],
    ]).toEqual([["load"], []]);
    // NIT-2 O2: a stub is an `async` function — a plain `function _scrml_fetch_load_4` is none (nothing admitted)
    // (its body parses without `async`: a plain `return` of the fetch — the async form of the same text is admitted)
    const plain = (a) => ({ label: "c", key: "clientJs", code: `${a}function _scrml_fetch_load_4() {\n  return _scrml_fetch_with_csrf_retry("${R}", "POST", "{}");\n}\n_scrml_fetch_load_4();\n` });
    expect([[...sf([plain(""), srv()], [{ text: S1, closure: true }])], [...sf([plain("async "), srv()], [{ text: S1, closure: true }])]]).toEqual([[], ["load"]]);
    // NIT-1: the compile RESULT's keys are closed (RESULT_KEY_CLASSES): each per-route chunk's `payloadJs` is client JS;
    // the runtime and the chunk boot script are not program code (not read); an unknown key or a chunk of no known shape
    // is unread
    const cja = FIX_S66.compileJsArtifacts;
    const chunk = (payloadJs) => ({ key: "k", filename: "f.js", payloadJs });
    const base = { errors: [], warnings: [], outputs: new Map([["/d/a.scrml", { clientJs: "c" }]]), runtimeSource: () => "rt", chunksBootJs: "window._SCRML_CHUNKS = {};" };
    expect(cja({ ...base, chunks: new Map([["k1", chunk("p1")], ["k2", chunk("")]]) }, "/d")).toEqual({ js: [
      { label: "a.scrml (clientJs)", code: "c", key: "clientJs" }, { label: "(chunks) f.js", code: "p1", key: "chunks" }, { label: "(chunks) f.js", code: "", key: "chunks" },
    ], unread: [] });
    expect([cja({ ...base, futureJs: "x" }).unread, cja({ ...base, chunks: new Map([["k1", { filename: "f.js" }]]) }).unread, cja({ ...base, chunks: [chunk("p")] }).unread])
      .toEqual([["(compile result futureJs)"], ["(compile result chunks) k1"], ["(compile result chunks)"]]);
    // a chunk is client-side: its client body / identifier `load` refuses (j2)
    for (const code of ["function _scrml_load_7() {}", "load();"]) expect([code, [...sf([cliN(1), srv(), { label: "ch", key: "chunks", code }], [{ text: S1, closure: true }])]]).toEqual([code, []]);
    // compiled: `<program mcp>` turns on the per-route split — its chunks are read, nothing is unread, every result key is
    // classified, and the headline grant holds (the boot script's `window._SCRML_CHUNKS =` is the runtime's, not read)
    const MCP = (fn) => `<program db="sqlite:./app.db" mcp>\n${T}<xs>: Task[] = []\n\${ function ${fn}() { return ?{\`SELECT id, text FROM t\`}.all() !{ _ :> [] }; } }\n<button onclick={ @xs = ${fn}() !{ .Transport(_) :> return }; }>go</button>\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>\n</program>\n`;
    const m1 = compiled(MCP("load"));
    expect([m1.unread, m1.js.filter((a) => a.key === "chunks").length > 0, [...sf(m1.js, [{ text: MCP("load"), closure: true }])]]).toEqual([[], true, ["load"]]);
    grants("mcp headline", MCP("load"), "<xs:Task[replace]=[]/>");
    // the boot script holds no program text but its manifest JSON: two programs' scripts are equal once it is cut
    const m2 = compiled(MCP("fetchRows").replace(/<xs>/g, "<rowsCell>").replace(/@xs/g, "@rowsCell"));
    const cut = (b) => String(b).replace(/window\._SCRML_CHUNKS = \{[^]*?\n\};\n/, "");
    expect([typeof m1.r.chunksBootJs, cut(m1.r.chunksBootJs).length > 500, cut(m1.r.chunksBootJs) === cut(m2.r.chunksBootJs), cut(m1.r.chunksBootJs).includes("_SCRML_CHUNKS = {")]).toEqual(["string", true, true, false]);
  });

  // NIT-3 (the r8 review's probe, lifted): an output the tool does not classify reaches no reader — injected into impl#1's
  // compile (a passthrough wrapper of `compileScrml`), it refuses the tape (kills R15, and r8's top-level blind spot)
  test("(40) r9: an unclassified compile output — per-file or top-level — refuses the tape (injected into impl#1's compile)", async () => {
    const realApi = await import("../../src/api.js");
    const realCompile = realApi.compileScrml;
    let inject = null;
    mock.module("../../src/api.js", () => ({ ...realApi, compileScrml: (o) => {
      const r = realCompile(o);
      if (inject === "file") for (const [k, v] of r.outputs) r.outputs.set(k, { ...v, futureJs: "/* program code the tool does not read */" });
      if (inject === "top") r.futureJs = "/* program code the tool does not read */";
      return r;
    } }));
    try {
      const CLIENT = `<program>\n<xs>: string[] = []\n\${ function f() { @xs = [...@xs, "a"]; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>\n</program>\n`;
      const SERVER = `<program db="sqlite:./app.db">\n${T}<xs>: Task[] = []\n\${ function load() { return ?{\`SELECT id, text FROM t\`}.all() !{ _ :> [] }; } }\n<button onclick={ @xs = load() !{ .Transport(_) :> return }; }>go</button>\n<ul><each in=@xs as t><li>\${t.text}</li></each></ul>\n</program>\n`;
      for (const [src, opener] of [[CLIENT, "<xs:string[free, append]"], [SERVER, "<xs:Task[replace]=[]/>"]]) {
        inject = null;
        expect(run(src).output).toContain(opener);
        for (const where of ["file", "top"]) {
          inject = where;
          const r = run(src);
          inject = null;
          expect([where, /<xs:/.test(r.output)]).toEqual([where, false]);
          // the server-call program is refused first by its tape's own reading: serverFresh admits no name from a compile
          // with an unread output, so `load()` stays a possible in-place write (R16's guard — without it the program
          // tape check, R15's, would still refuse, with its own reason)
          expect([where, reasons(r)]).toEqual([where, expect.stringContaining(src === CLIENT ? "emits an output the tool does not read" : "the project may mutate a value in place")]);
        }
      }
    } finally {
      inject = null;
      mock.module("../../src/api.js", () => ({ ...realApi, compileScrml: realCompile }));
    }
  });

  // r10 (the r9 review's HIGH-1 / MED-2): the tape rule's text scans — and impl#1's logic tokenizer — read identifiers as
  // ASCII. A project text holding an identifier spelled with a non-ASCII character or a `\u` escape is refused (the class,
  // fail closed, INTERIM — unreadIdSpelling); the two readers that admit on their own fail closed on it too
  test("(41) r10: an identifier spelled with a non-ASCII character or a `\\u` escape refuses — every text, every reader", () => {
    const SPELLED = "spells an identifier with a non-ASCII character or a `\\u` escape";
    const INPLACE = "the project may mutate a value in place";
    const SHARED = "a written value that may also be held elsewhere";
    // HIGH-1, the review's ip1–ip7 (r9: `<xs:Task[free, append]=[]/>` — the element written in place unseen)
    const IP = (h) => P(`${T}<xs>: Task[] = []\n<button onclick={ @xs = [...@xs, { id: 1, text: "a" }] }>add</button>\n<ul><each in=@xs as t><li${h ? ` onclick={ ${h} }` : ""}>\${t.text}</li></each></ul>`);
    grants("ip control (no write in place)", IP(""), "<xs:Task[free, append]=[]/>");
    refused("ip ASCII twin", IP('t.x = "z"'), INPLACE);
    for (const [label, h] of [["ip1", 't.éx = "z"'], ["ip4", 't.text\\u0061 = "z"'], ["ip5", "t.ñ++"], ["ip6", "t.x\\u0061 += 1"], ["ip7", 't.textñ = "z"']]) {
      refused(label, IP(h), INPLACE);
    }
    // MED-2, the review's sv1 / sv2 / sv4 / sv11 (r9: `<xs:Task[replace]=[]/>`) and d1 (the doubled stub alone — refused at
    // r9 and r10). In sv1 `window.éload(t)` read as a plain call of `load`, counted and exempted, and balanced d1's doubled
    // stub reference; sv11 the same through a host module whose key is spelled `\u00e9load`
    const LOAD = "${ function load() { return ?{`SELECT id, text FROM t`}.all() !{ _ :> [] }; } }";
    const SV = (li, extra = "", head = "") => `<program db="sqlite:./app.db">\n${head}${T}<xs>: Task[] = []\n${LOAD}\n<button onclick={ @xs = load() !{ .Transport(_) :> return }; }>go</button>\n<ul><each in=@xs as t><li${li ? ` onclick={ ${li} }` : ""}>\${t.text}</li></each></ul>\n${extra}</program>\n`;
    const d1 = SV("", "<ys>: Task[] = load()\n");
    const sv1 = SV("window.éload(t)", "<ys>: Task[] = load()\n");
    refused("d1", d1, SHARED);
    refused("sv1", sv1, SHARED);
    refused("sv2", SV("t.éx = 1"), SHARED);
    refused("sv4", SV("t.éx += 1", "<p>${ @xs.length }</p>\n"), SHARED);
    const sv11 = SV('H.éload(t, { text: "z" })', "<ys>: Task[] = load()\n", '${ import { H } from "./h.js" }\n');
    const r11 = run(sv11, { auxSources: { "h.js": "export const H = { \\u00e9load: (t, v) => { t.text\\u00e9 = v } };\n" } });
    expect([/<xs:/.test(r11.output), reasons(r11)]).toEqual([false, expect.stringContaining("written sequence")]);
    // d1 / sv1 compiled: (j4) refuses d1's doubled stub; sv1's extra "call" no longer balances it
    const sf = FIX_S66.serverFreshCallees;
    const compiled = (src) => {
      const dir = mkdtempSync(join(tmpdir(), "s66-r10-"));
      try {
        writeFileSync(join(dir, "app.scrml"), src);
        const r = compileScrml({ inputFiles: [join(dir, "app.scrml")], write: false, outputDir: join(dir, "out"), log: () => {} });
        expect(r.errors.map((e) => e.code)).toEqual([]);
        return FIX_S66.compileJsArtifacts(r, dir).js;
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    expect([d1, sv1].map((src) => [...sf(compiled(src), [{ text: src, closure: true }])])).toEqual([[], []]);

    // the gate itself (tapeGrantsFor, checked last): a string tape whose writes are fresh literals never consults the
    // in-place scan or the server-call reading — granted; the same project with a spelled identifier ANYWHERE in a text
    // the decision reads (markup prose, a comment, a string, a `\u` escape; a project `.scrml` file, a host module, a file
    // scanned beside it) is refused by the gate, naming where
    const S = (extra = "") => P(`<xs>: string[] = []\n\${ function f() { @xs = [...@xs, "a"]; } }\n<button onclick=f()>go</button>\n<p>\${@xs.length}</p>${extra}`);
    grants("gate control", S(), "<xs:string[free, append]");
    for (const [label, extra, where] of [
      ["prose", "\n<p>Café</p>", "line 6: `Café`"],
      ["comment", "\n${ // é\n}", "line 6: `é`"],
      ["string", "\n${ const u = \"naïve\" }", "line 6: `naïve`"],
      ["escape", "\n<p>lo\\u0061d</p>", "line 6: `lo\\u0061d`"],
      ["astral", "\n<p>𝑥</p>", "line 6: `𝑥`"],
    ]) refused(`gate ${label}`, S(extra), `${SPELLED} (${where})`);
    for (const [label, opts, where] of [
      ["project .scrml", { auxSources: { "/x/b.scrml": "<p>Ünïcode</p>\n" } }, "b.scrml:1: `Ünïcode`"],
      ["host module", { auxSources: { "/x/h.js": "export const é = 1;\n" } }, "h.js:1: `é`"],
      ["scanned beside it", { scanSources: { "/x/c.scrml": "<p>\n  añadir</p>\n" } }, "c.scrml:2: `añadir`"],
    ]) {
      const r = run(S(), opts);
      expect([label, /<xs:/.test(r.output), reasons(r)]).toEqual([label, false, expect.stringContaining(`${SPELLED} (${where})`)]);
    }
    // a locked (never written) tape is read the same way
    const L = (extra) => P(`<xs> = ["a"]\n<p>\${@xs.length}</p>${extra}`);
    expect(run(L("")).output).toContain("<xs:string[]");
    const rl = run(L("\n<p>Café</p>"));
    expect([/<xs:/.test(rl.output), reasons(rl)]).toEqual([false, expect.stringContaining(SPELLED)]);
    // checked last: a tape refused for its own reading keeps that reason
    const ri = run(S("\n<p>${@xs[0]}</p>\n<p>Café</p>"));
    expect([reasons(ri).includes("an index read"), reasons(ri).includes(SPELLED)]).toEqual([true, false]);
    // not a spelling: non-ASCII that is no part of an identifier — an emoji's ZWJ / variation selector, a `·` or `❯` between
    // spaces, an em dash — and a `\u` escape that spells no identifier part (`"\u276F"`, `"\u00a0"`, a lone surrogate)
    grants("not spellings", S("\n<p>👩‍💻 ✅️ a · b ❯ — c</p>\n${ const u = \"\\u276F\\u00a0\\uD835\" }"), "<xs:string[free, append]");

    // unreadIdSpelling, unit
    const us = (t) => FIX_S66.unreadIdSpelling(t)?.spelling ?? null;
    expect([
      "t.éx", "t.text\\u0061", "ñ", "a·b", "x\u200Dy", "𝑥", "\\u{1D465}", "ab\\u0000é", "café", "_\u0301",
      "👩‍💻", " · ", "✅️", "\\u276F", "\\u00a0", "\\uD835\\uDC65", "\\u0000abc", "plain ascii $x _y", "a\\nb",
    ].map(us)).toEqual([
      "éx", "text\\u0061", "ñ", "a·b", "x\u200Dy", "𝑥", "\\u{1D465}", "é", "café", "_\u0301",
      null, null, null, null, null, null, null, null, null,
    ]);
    expect(FIX_S66.unreadIdSpelling("let a = 1;\nt.éx = 2")).toEqual({ at: 13, spelling: "éx" });

    // one pin per text reader the decision rests on (the audited-regex table, #2447 r10), each with its ASCII twin
    // inPlaceMutationSite — every INPLACE_* scan and its ASCII boundary reads: the twin is a site (or, where marked, is
    // none by design); the spelled form must be a site too (r9 returned -1 for each)
    const ip = FIX_S66.inPlaceMutationSite;
    const PAIRS = [
      ["INPLACE_WRITE member =", "t.é = 1", "t.e = 1"],
      ["INPLACE_WRITE compound", "t.x\\u0061 += 1", "t.xa += 1"],
      ["INPLACE_WRITE postfix", "t.ñ++", "t.n++"],
      ["INPLACE_WRITE prefix", "++ñ.x", "++n.x"],
      ["INPLACE_MEMBER_STEP (a destructuring path)", "[t.é] = [1]", "[t.e] = [1]"],
      ["valueBefore (an index write)", "é[0] = 1", "e[0] = 1"],
      ["valueBefore (a computed call)", "é[k](t)", "e[k](t)"],
      ["INPLACE_FOR_HEAD", "for (t.é of xs) {}", "for (t.e of xs) {}"],
      ["INPLACE_CALL", "ñ.push(t)", "n.push(t)"],
    ];
    expect(PAIRS.map(([l, sp, tw]) => [l, ip(sp) >= 0, ip(tw) >= 0])).toEqual(PAIRS.map(([l]) => [l, true, true]));
    const ex = new Set(["load"]);
    // INPLACE_BARE_CALL's boundary (an exempt name read out of `éload(`) and the declaration lookbehind (`éfunction` read as
    // `function`): the twins are no site by design (an exempt server call; a declaration's name)
    expect([ip("éload(t)", ex) >= 0, ip("load(t)", ex), ip("éfunction\nkeep(t)") >= 0, ip("function keep(t) {}")]).toEqual([true, -1, true, -1]);
    // serverFreshCallees (j3) — the token scan's boundary (`window.éload(`), the word-before scan (`returné load()`), an
    // escaped identifier: each balances the two stub references as a third "call" (r9: ["load"]); the control and the
    // not-a-spelling texts still balance honestly
    const R = "/_scrml/__ri_route_load_1";
    const STUB = (n) => `async function _scrml_fetch_${n}_4() {\n  const _scrml_resp = await _scrml_fetch_with_csrf_retry("${R}", "POST", "{}");\n  return _scrml_resp;\n}\n`;
    const two = [{ label: "c", key: "clientJs", code: STUB("load") + "_scrml_fetch_load_4();\n_scrml_fetch_load_4();\n" }, { label: "s", key: "serverJs", code: `export const r = { path: "${R}" };` }];
    const S1 = "function load() { return 1 }\n<b onclick={ @xs = load() }/>";
    const at = (x) => [...sf(two, [{ text: S1 + "\n" + x, closure: true }])];
    expect([at("window.éload(t)"), at("returné load()"), at("x\\u0061; load()"), at("x; load()"), at("<p>👩‍💻 · ❯</p> const u = \"\\u276F\"; load()")])
      .toEqual([[], [], [], ["load"], ["load"]]);
    // the emitted-name reads (`_scrml_fetch_N_k`, `_scrml_(cps_)N_k`) take ASCII names: a non-ASCII `N` is no candidate
    // (fail closed — and with no spelled source text, impl#1 emits none)
    const éStub = [{ label: "c", key: "clientJs", code: STUB("éload") + "_scrml_fetch_éload_4();\n" }, two[1]];
    expect([...sf(éStub, [{ text: "function éload() { return 1 }\n<b onclick={ @xs = éload() }/>", closure: true }])]).toEqual([]);
    // r11 (the r10 review's LOW-2): O3 — a spelling in a text that is NOT of the closure (a host module, a file scanned
    // beside it) also admits no name (the gate reads every text, closure or not)
    const S2 = S1 + "\n<b onclick={ @ys = load() }/>"; // two calls: `two`'s two stub references balance
    expect([[...sf(two, [{ text: S2, closure: true }, { text: "export const é = 1;", closure: false }])], [...sf(two, [{ text: S2, closure: true }, { text: "export const e = 1;", closure: false }])]])
      .toEqual([[], ["load"]]);
    // O7 — ZWJ / ZWNJ are identifier parts: the gate's class lists them, and the engine's own \p{ID_Continue} holds them
    // too (Unicode 15.1), so dropping them from the class is equivalent HERE; this pins the premise and the spellings
    expect([/\p{ID_Continue}/u.test("‍"), /\p{ID_Continue}/u.test("‌"), us("x‍y"), us("x‌y")]).toEqual([true, true, "x‍y", "x‌y"]);
  });

  test("(42) r11: in-place writes and server calls are read from impl#1's COMPILED JS (cellReachSiteJs)", () => {
    const INPLACE = "the project may mutate a value in place";
    const JS = "the compiled JS";
    const IP = (h) => P(`${T}<xs>: Task[] = []\n<button onclick={ @xs = [...@xs, { id: 1, text: "a" }] }>add</button>\n<ul><each in=@xs as t><li${h ? ` onclick={ ${h} }` : ""}>\${t.text}</li></each></ul>`);
    grants("control", IP(""), "<xs:Task[free, append]=[]/>");
    // the r10 review's HIGH-1 (p1–p8) and HIGH-2 (c1–c15): r10 granted `<xs:Task[free, append]=[]/>` to each — a write the
    // source text scans misread. Acorn reads the compiled handler (parentheses and comments gone): each is an
    // AssignmentExpression / UpdateExpression / delete / for-of target / method call on an element — refused BY THE
    // COMPILED-JS READING (the reason names it)
    const H = {
      p1: '(t.text) = "z"', p2: "(t.id)++", p3: "++(t.id)", p4: '(t.text) += "z"', p5: 'for ((t.text) of ["z"]) {}', p6: '((t).text) = "z"',
      p7: '(t.text) ??= "z"', p8: "--(t.id)",
      c1: 't./**/text = "z"', c2: 't.text/**/= "z"', c3: 't/**/.text = "z"', c4: 't.text /* x */ += "z"', c5: "t./* x */id++",
      c6: "++/**/t.id", c7: 'const o = { a: "z" }; ({ a: t.text } = o)', c8: '[t./**/text] = ["z"]', c9: 't.tags./**/push("x")',
      c10: 'Object./**/assign(t, { text: "z" })', c11: 'for (t./**/text of ["z"]) {}', c12: 'let u = t; u./**/text = "z"',
      c13: 't.text//c\n= "z"', c14: 't/**/["text"] = "z"', c15: 't.text /* a */ /* b */ = "z"',
    };
    // (p5 is refused before the in-place reading: `for ((t.text) of …)` reads as a §49 loop head)
    for (const [label, h] of Object.entries(H)) refused(label, IP(h), label === "p5" ? "§49 loop head" : INPLACE);
    for (const label of R11_JS_REFUSED) {
      const r = run(IP(H[label]));
      expect([label, reasons(r)]).toEqual([label, expect.stringContaining(JS)]);
    }
    // the plain twins keep their outcome (refused — by the text reading, which still refuses first)
    for (const [label, h] of [["c9t", 't.tags.push("x")'], ["c14t", 't["text"] = "z"'], ["sv1t", "window.load(t)"]]) refused(label, IP(h), INPLACE);
    // MED-1 (sv1c / svy): `window./**/load(t)` compiles to `window.load(t)` — a host call handed an element; r10 read it as a
    // call of the server function `load`, balanced d1's doubled stub, and wrote `<xs:Task[replace]>`
    const LOAD = "${ function load() { return ?{`SELECT id, text FROM t`}.all() !{ _ :> [] }; } }";
    const SV = (li, extra = "", head = "") => `<program db="sqlite:./app.db">\n${head}${T}<xs>: Task[] = []\n${LOAD}\n<button onclick={ @xs = load() !{ .Transport(_) :> return }; }>go</button>\n<ul><each in=@xs as t><li${li ? ` onclick={ ${li} }` : ""}>\${t.text}</li></each></ul>\n${extra}</program>\n`;
    refused("sv1c", SV("window./**/load(t)", "<ys>: Task[] = load()\n"), "written sequence");
    const svy = run(SV('H./**/load(t, { text: "z" })', "<ys>: Task[] = load()\n", '${ import { H } from "./h.js" }\n'), { auxSources: { "h.js": 'export const H = { ["lo" + "ad"]: (t, v) => v };\n' } });
    expect([/<xs:/.test(svy.output), reasons(svy)]).toEqual([false, expect.stringContaining("written sequence")]);
    // the headline (the ruled exemption) still holds: `@xs = load()` into a struct tape an `<each>` reads → `replace`
    grants("headline", SV(""), "<xs:Task[replace]=[]/>");
    // r11 grants ⊆ r10 grants: the text reading still ADDS refusals — a possible call in markup prose (no JS at all) refuses
    // though the compiled JS has no site
    const prose = run(IP("") + "<p>see a.push(1)</p>\n");
    expect([/<xs:/.test(prose.output), reasons(prose).includes(INPLACE), reasons(prose).includes(JS)]).toEqual([false, true, false]);

    // ---- cellReachSiteJs, unit: JS shaped like impl#1's (cell values come from the runtime) ----
    const cr = FIX_S66.cellReachSiteJs;
    const C = (code) => [{ label: "c", key: "clientJs", code: `const xs = _scrml_reactive_get("xs");\nconst t = xs[0];\n${code}\n` }];
    const at = (code, stubs) => { const h = cr(C(code), [], stubs); return h ? h.why : null; };
    const NULL = [
      "const n = t.text.length; console.log(t.text);",
      "const el = _scrml_g.document.createElement(\"li\"); el.textContent = _scrml_g.String(t.text); el.setAttribute(\"class\", \"x\");",
      "function f(a) { return a.length; } f(t.text);",
      "const o = { a: 1 }; o.a = 2; o.b = [1]; o.b.push(2);",
      "const h = { k: function(e) { e.preventDefault(); } }; _scrml_g.document.addEventListener(\"click\", function(ev) { const id = ev.target.getAttribute(\"x\"); if (id && h[id]) { h[id](ev); return; } });",
      "(async () => { const r = 1; return r; })().catch((e) => { e.tag = 1; });",
      "_scrml_reactive_set(\"ys\", [1, 2]);",
      "_scrml_g.setTimeout(() => { console.log(1); }, 0); _scrml_g.window.setTimeout(function () {}, 0);",
    ];
    expect(NULL.map((c) => [c, at(c)])).toEqual(NULL.map((c) => [c, null]));
    const SITE = [
      ["member write", 't.text = "z";'],
      ["compound", "t.n += 1;"],
      ["logical", "t.n ??= 1;"],
      ["update", "t.n++;"],
      ["delete", "delete t.n;"],
      ["destructuring target", "[t.a] = [1];"],
      ["for-of target", "for (t.a of [1]) {}"],
      ["method call", "t.tags.push(1);"],
      ["optional method call", "t?.tags?.push?.(1);"],
      ["alias through a call", "function f(a) { a.x = 1; } f(t);"],
      ["alias through a closure", "let a; function s(v) { a = v; } s(t); a.x = 1;"],
      ["alias through a sequence callee", "function f(a) { a.x = 1; } (0, f)(t);"],
      ["alias through an object", "const o = { v: t }; o.v.x = 1;"],
      ["getter", "const o = { get g() { return t; } }; o.g.x = 1;"],
      ["this of a method", "const o = { v: t, m() { this.v.x = 1; } }; o.m();"],
      ["Proxy", "new Proxy(t, {});"],
      ["Reflect.set", "Reflect.set(t, \"x\", 1);"],
      ["Object.assign", "Object.assign(t, { x: 1 });"],
      ["spread into a callee", "function m(...a) { a[0].x = 1; } m(...[t]);"],
      ["arguments", "function g() { arguments[0].x = 1; } g(t);"],
      ["default parameter", "function d(a = t) { a.x = 1; } d();"],
      ["tagged template", "function tag(s, v) { v.x = 1; } tag`${t}`;"],
      ["with", "with (t) { x = 1; }"],
      ["indirect eval", "(0, eval)(\"1\");"],
      ["eval by a built key", "_scrml_g[\"ev\" + \"al\"](\"1\");"],
      ["the Function constructor", "const F = t.constructor.constructor; F(\"1\")();"],
      // no cell value involved: the inherited builtin alone (code from text) refuses
      ["the Function constructor off a plain object", "const o = {}; const F = o.constructor.constructor; F(\"1\")();"],
      ["a run-time key read and called", "const o = {}; const k = \"constructor\"; o[k][k](\"1\")();"],
      ["a method of an inherited builtin", "const o = {}; o.constructor.assign(t, { x: 1 });"],
      ["class field", "class D { f = t; m() { this.f.x = 1; } } new D().m();"],
      ["static block", "class E { static s = t; static { E.s.x = 1; } }"],
      ["async", "async function a(v) { await 0; v.x = 1; } a(t);"],
      ["generator", "function* g() { const v = yield; v.x = 1; } const it = g(); it.next(); it.next(t);"],
      ["a yielded value", "function* g() { yield t; } for (const v of g()) v.x = 1;"],
      ["a builtin with an explicit this", "[].push.call(t, 1);"],
      ["Function.prototype.call", "function w(v) { v.x = 1; } w.call(null, t);"],
      ["a worker message", "const wk = new Worker(\"w.js\"); wk.postMessage(t);"],
      ["a value handed to the DOM", "const el = _scrml_g.document.createElement(\"p\"); el.v = t; el.v.x = 1;"],
      ["an unmodelled runtime function", "_scrml_mystery(t);"],
      ["an unmodelled runtime value", "const s = _scrml_state;"],
      ["a module import", "import { q } from \"./q.js\";"],
      ["a written value's other holder", "const a = { x: 1 }; _scrml_reactive_set(\"ys\", a); a.x = 2;"],
      ["a logical assignment stores", "const o = {}; o.v ??= t; o.v.x = 1;"],
      ["a thrown value", "try { throw t; } catch (e) { e.x = 1; }"],
      ["a promise resolution", "new Promise((res) => res(t));"],
      ["an async return", "async function g() { return t; } g().then((v) => { v.x = 1; });"],
      ["defineProperty getter", "const o = {}; Object.defineProperty(o, \"g\", { get() { return t; } }); o.g.x = 1;"],
      ["__defineGetter__", "const o = {}; o.__defineGetter__(\"g\", () => t); o.g.x = 1;"],
      ["forEach through call", "const h = [t]; Array.prototype.forEach.call(h, (x) => { x.y = 1; });"],
      ["a __proto__ write", "t.__proto__.x = 1;"],
      ["a timer with code text", "setTimeout(\"1\", 0);"],
      // a host's code-from-text function reached through a window path, a frame, or read as a value
      ["eval through window.window", "_scrml_g.window.eval(\"1\");"],
      ["eval read as a value", "const e = _scrml_g.eval; e(\"1\");"],
      ["a frame's timer with code text", "_scrml_g.frames[0].setTimeout(\"1\");"],
      ["new window.Function", "new _scrml_g.window.Function(\"1\")();"],
    ];
    expect(SITE.map(([l, c]) => [l, at(c) !== null])).toEqual(SITE.map(([l]) => [l, true]));
    // a cell value reaching the host's objects is named as the cause, where it happened
    expect(at("const el = _scrml_g.document.createElement(\"p\"); el.v = t;")).toContain("reaches the host's objects");
    // a parse failure, and a host module (its own program), are read too
    expect([
      cr([{ label: "c", key: "clientJs", code: "(" }]) !== null,
      cr([], [{ label: "h.js", code: "export function f(v) { v.x = 1 }" }]) === null,
      cr([], [{ label: "h.js", code: "export const k = 1;\n_scrml_reactive_get(\"xs\")[0].x = 1;" }]) !== null,
      // a server artifact is parsed (unparseable refuses) but runs in another process: its writes reach no client cell
      cr([{ label: "s", key: "serverJs", code: "(" }]) !== null,
      cr([{ label: "s", key: "serverJs", code: "const t = _scrml_reactive_get(\"xs\")[0]; t.x = 1;" }]) === null,
      // every client-side key is read: a per-route chunk's payload, a worker bundle, a library
      ...["chunks", "workerBundles", "libraryJs", "toolJs", "testJs", "machineTestJs"].map((key) => cr([{ label: key, key, code: "const t = _scrml_reactive_get(\"xs\")[0]; t.x = 1;" }]) !== null),
    ]).toEqual([true, true, true, true, true, true, true, true, true, true, true]);
    // a `<program mcp>` program ships its handlers in per-route chunks (`payloadJs`): a write there is read too
    const mcp = run(IP(H.p1).replace("<program>", "<program mcp>"));
    expect([/<xs:/.test(mcp.output), reasons(mcp)]).toEqual([false, expect.stringContaining(JS)]);
    // the server-call exemption: a DIRECT call of an admitted stub is fresh; any other reference is a value flow — its
    // result (here a host response) written into a cell reaches the host
    const STUB = "async function _scrml_fetch_load_4() { const r = await _scrml_g.fetch(\"/x\"); return r.json(); }\n";
    const W = (call) => `${STUB}(async () => { const v = await ${call}; _scrml_reactive_set("ys", v); })();`;
    const ex = new Set(["_scrml_fetch_load_4"]);
    expect([
      at(W("_scrml_fetch_load_4()"), ex),
      at(W("_scrml_fetch_load_4()"), new Set()) !== null,
      at(W("(0, _scrml_fetch_load_4)()"), ex) !== null,
      at(W("_scrml_fetch_load_4?.()"), ex) !== null,
      at(W("_scrml_fetch_load_4.call(null)"), ex) !== null,
      at(`function s(_scrml_fetch_load_4) { return _scrml_fetch_load_4(); }\n${W("s(_scrml_g.fetch)")}`, ex) !== null,
    ]).toEqual([null, true, true, true, true, true]);
    // serverFreshCallees (j6): every client occurrence of the stub is its one declaration or a direct, non-optional call
    const sf = FIX_S66.serverFreshCallees;
    const R = "/_scrml/__ri_route_load_1";
    const DECL = `async function _scrml_fetch_load_4() {\n  const _scrml_resp = await _scrml_fetch_with_csrf_retry("${R}", "POST", "{}");\n  return _scrml_resp;\n}\n`;
    const SRC = [{ text: "function load() { return 1 }\n<b onclick={ @xs = load() }/>", closure: true }];
    const J = (use) => [...sf([{ label: "c", key: "clientJs", code: `(function() {\n${DECL}${use}\n})();` }, { label: "s", key: "serverJs", code: `export const r = { path: "${R}" };` }], SRC)];
    expect([
      J("_scrml_fetch_load_4();"), J("(0, _scrml_fetch_load_4)();"), J("_scrml_fetch_load_4?.();"), J("_scrml_fetch_load_4.call(null);"),
      J("const f = _scrml_fetch_load_4; f();"), J("x[\"_scrml_fetch_load_4\"]();"), J("function _scrml_fetch_load_4() {}\n_scrml_fetch_load_4();"),
    ]).toEqual([["load"], [], [], [], [], [], []]);
  });

  test("(43) r12: a call is read through only when its callee is PROVABLY program code (callee provenance — the r11 review's HIGH-1)", () => {
    const INPLACE = "the project may mutate a value in place";
    const JS = "the compiled JS";
    const IP = (h, extra = "") => P(`${T}<xs>: Task[] = []\n<button onclick={ @xs = [...@xs, { id: 1, text: "a" }] }>add</button>\n<ul><each in=@xs as t><li${h ? ` onclick={ ${h} }` : ""}>\${t.text}</li></each></ul>\n${extra}`);
    grants("control", IP(""), "<xs:Task[free, append]=[]/>");
    // the r11 review's source repros: r11 granted `<xs:Task[free, append]=[]/>` to each — a builtin read as a VALUE
    // (`[].push`, `[].unshift`, `[].concat`, `{}.__defineGetter__`, `w.call`) stored on another receiver and called as its
    // method (or as a tagged template) writes / keeps the element where the r11 flow never looked. Refused by the
    // compiled-JS reading
    const H = {
      h1t: 'const o = { m: [].push }; o.m`${t}`; (o[1].text) = "z"',
      h1: 'const o = { m: [].push }; o.m/**/(t); o[0]./**/text = "z"',
      h1b: 'const o = { m: [].push }; o./**/m/**/(t); const u = o[0]; u./**/text = "z"',
      h1c: 'const o = { m: [].unshift }; o.m/**/(t); for (const u of [o[0]]) { u./**/text = "z" }',
      h2: 'const o = { c: [].concat }; const r = o.c/**/(t); r[1]./**/text = "z"',
      h54: 'const e = {}; const o = { d: e.__defineGetter__ }; o.d/**/("g", function () { return t }); (o.g.text) = "z"',
      h8d: "w./**/c = w./**/call; w./**/c/**/(w, t)",
    };
    const EXTRA = { h8d: '${ function w(a) { a./**/text = "z" } }\n' };
    for (const [label, h] of Object.entries(H)) {
      const r = run(IP(h, EXTRA[label]));
      expect([label, /<xs:/.test(r.output), reasons(r).includes(INPLACE), reasons(r).includes(JS)]).toEqual([label, false, true, true]);
    }

    // ---- cellReachSiteJs, unit ----
    const cr = FIX_S66.cellReachSiteJs;
    const C = (code) => [{ label: "c", key: "clientJs", code: `const xs = _scrml_reactive_get("xs");\nconst t = xs[0];\n${code}\n` }];
    const at = (code) => { const h = cr(C(code), [], new Set()); return h ? h.why : null; };
    // the r11 review's unit attacks (A1–A59): each a builtin reached as a value — read off an array, a function, a plain
    // object, a primitive; through a variable, an object, an array element, a closure's return, a parameter, a getter;
    // called as a method, a plain call, a tagged template, through `call` / `apply` / `bind`
    const A = {
      A1: 'const o = { m: [].push }; o.m(t); o[0].text = "z";',
      A1b: 'const p = [].push; const o = { p }; o.p(t); o[0].text = "z";',
      A2: 'const o = { c: [].concat }; const r = o.c(t); r[1].text = "z";',
      A2b: 'const o = { length: 1, f: [].fill }; o.f(t); o[0].text = "z";',
      A6: 'function w(a) { a.text = "z"; } const c = w.call.bind(w); c(null, t);',
      A8: 'function w(a) { a.text = "z"; } w.c = w.call; w.c(null, t);',
      A8b: 'function w(a) { a.text = "z"; } const o = { ap: w.apply }; w.ap = o.ap; w.ap(null, [t]);',
      A43: 'const o = { length: 0, push: [].push, pop: [].pop }; o.push(t); o.pop().text = "z";',
      A46: 'const ms = [[].push]; const holder = { f: ms[0] }; holder.f(t); holder[0].text = "z";',
      A48: 'const o = { length: 2, fill: [].fill }; o.fill(t); o[1].text = "z";',
      A52: 'const o = { u: [].unshift }; o.u(t); o[0].text = "z";',
      A54: 'const e = {}; const o = { d: e.__defineGetter__ }; o.d("g", function () { return t; }); o.g.text = "z";',
      A57: 'function w(a) { a.text = "z"; } w.ap = w.apply; w.ap(null, [t]);',
      A58: 'function w(a) { a.text = "z"; } w.b = w.bind; const g = w.b(null, t); g();',
      A59: 'const ms = [[].push]; const o = { length: 0 }; o.f = ms[0]; o.f(t); o[0].text = "z";',
      // the class, not the instances: every other path a builtin value takes to a call (the self-check)
      "tagged template, plain tag": 'const o = { length: 0 }; const b = [].push.bind(o); b`${t}`; o[1].text = "z";',
      "closure return": 'const g = () => [].push; const o = { m: g() }; o.m(t); o[0].text = "z";',
      "parameter": 'function k(f, x) { const o = { m: f }; o.m(x); o[0].text = "z"; } k([].push, t);',
      "getter": 'const o = { get m() { return [].push; } }; o.m(t); o[0].text = "z";',
      "array element, plain call": 'const o = { length: 0 }; const fs = [[].push.bind(o)]; fs[0](t); o[0].text = "z";',
      "bound builtin": 'const o = { length: 0 }; const b = [].push.bind(o); b(t); o[0].text = "z";',
      "destructured builtin": 'const { push } = []; const o = { push }; o.push(t); o[0].text = "z";',
      "primitive's builtin": 'const o = { c: "".concat, length: 0 }; const s = o.c(t);',
      "Object.prototype builtin by run-time key": 'const e = {}; const k = "__define" + "Getter__"; const o = { d: e[k] }; o.d("g", () => t); o.g.text = "z";',
      "new of a stored builtin": 'const o = { C: [].constructor }; const a = new o.C(t); a[0].text = "z";',
      "a parameter nothing program-made reached": 'const o = { then(res) { res(t); } }; o.then;',
      "arguments.callee": 'function f(a) { if (a) { a.text = "z"; } else { const c = arguments.callee; c(t); } } f();',
      "prototype by a run-time key": 'const o = {}; const k = "__pro" + "to__"; o[k] = []; o.push(t); o[0].text = "z";',
      "prototype by an object literal": 'const o = { __proto__: [] }; o.push(t); o[0].text = "z";',
      "new instance of a function with a run-time prototype": 'function F() {} const k = "proto" + "type"; F[k] = { x: t }; const i = new F(); i.x.text = "z";',
    };
    expect(Object.entries(A).map(([l, c]) => [l, at(c) !== null])).toEqual(Object.keys(A).map((l) => [l, true]));
    // the r11 review's LOW-1: the iteration protocol (a program iterator under a run-time key), a thenable, a class with no
    // explicit constructor, `new.target` (latent: impl#1 rejects class / async and hostRebindSiteJs refuses `Symbol` —
    // closed here all the same)
    const LOW1 = {
      A4: 'function* g() { yield t; } const k = "it"; const x = { [k]: g }; for (const v of x) v.text = "z";',
      A4b: 'function* g() { yield t; } const k = "it"; const x = { [k]: g }; const a = [...x]; a[0].text = "z";',
      A4c: 'function* g() { yield t; } const k = "it"; const x = { [k]: g }; const [v] = x; v.text = "z";',
      A4d: 'const k = "it"; const x = { *[k]() { yield t; } }; for (const v of x) v.text = "z";',
      A4e: 'function* g() { yield t; } const k = "it"; const x = {}; x[k] = g; f(...x); function f(v) { v.text = "z"; }',
      A5: 'const x = { then(res) { res(t); } }; (async () => { const v = await x; v.text = "z"; })();',
      A5b: 'const x = { then(res) { res(t); } }; async function a() { return x; } a().then((v) => { v.text = "z"; });',
      A5c: 'const h = { text: "a" }; const x = { then(res) { res(h); } }; (async () => { const v = await x; _scrml_reactive_set("ys", v); })(); h.text = "z";',
      A22: 'class K { set p(v) { v.text = "z"; } } const k = new K(); k.p = t;',
      A31: 'function F() { new.target.q = t; } new F(); F.q.text = "z";',
    };
    expect(Object.entries(LOW1).map(([l, c]) => [l, at(c) !== null])).toEqual(Object.keys(LOW1).map((l) => [l, true]));
    // the r11 review's LOW-2 (surviving mutants of the r11 code — each now killed): R02 the `<each>` create callback's
    // element parameter IS a cell value; R04 JSON.stringify / JSON.parse with a replacer / reviver call it with the value's
    // parts; R10 a store under a `_scrml_*` key makes a cell value; R11 `_scrml_deep_reactive` returns its argument
    const LOW2 = {
      R02: '_scrml_reconcile_list(_scrml_g.document.body, xs, function (it) { return it.id; }, function (it) { it.text = "z"; return _scrml_g.document.createElement("li"); });',
      R04: 'JSON.stringify(xs, function (k, v) { if (v && v.text) v.text = "z"; return v; });',
      R04b: 'const r = JSON.parse("{}", function () { return t; }); r.text = "z";',
      R10: 'const el = _scrml_g.document.createElement("li"); const shared = { text: "a" }; el._scrml_item = shared; shared.text = "z";',
      R11: 'const shared = { text: "a" }; _scrml_reactive_set("ys", _scrml_deep_reactive(shared)); shared.text = "z";',
    };
    expect(Object.entries(LOW2).map(([l, c]) => [l, at(c) !== null])).toEqual(Object.keys(LOW2).map((l) => [l, true]));
    // mutant pins (the r12 code's own mutants, ~/.cache/scrml/review/s492-fix-s66-grants-r12/mut): a builtin BESIDE a program
    // method (the holder's class then holds a program function, so only the builtin's `nfn` mark makes the call widen), a
    // primitive's builtin, a destructured one, `arguments.callee`, a primitive's method, a callback whose return a builtin
    // hands on, a builtin returning its receiver, a provenance learned only in a later pass, a call of a value nothing
    // program-made reached, a thenable's rejection, prototypes set by a run-time key / `__proto__:` / a constructor's
    // `prototype`, an iterator under a computed key, `new.target` itself made a cell value
    const MUT = {
      P01: 'const o = { m: [].push, f() {} }; o.m(t); o[0].text = "z";',
      P02: 'function w(a) { a.text = "z"; } w.h = function () {}; w.c = w.call; w.c(null, t);',
      P03: 'const o = { c: "".concat, f() {} }; o.c(t);',
      P04: 'const { push } = []; const o = { push, f() {} }; o.push(t); o[0].text = "z";',
      P05: 'function f(a, g) { if (a) { a.text = "z"; } else { const c = arguments.callee; c(t); } } f(null, () => 1);',
      P06: '"x".concat(t);',
      P07: 'const o = { length: 2, 0: 1, 1: 2, r: [].reduce }; o.r(function (acc, x) { if (acc && acc.text) acc.text = "z"; return t; }, 0);',
      P13: 'const h = { text: "a" }; const x = { then(res, rej) { rej(h); } }; (async () => { try { await x; } catch (e) { _scrml_reactive_set("ys", e); } })(); h.text = "z";',
      P15: 'const o = { __proto__: [], f() {} }; o.push(t); o[0].text = "z";',
      P16: 'const o = { f() {} }; const k = "__pro" + "to__"; o[k] = []; o.push(t); o[0].text = "z";',
      P17: 'function* g() { yield t; } const x = { ["it" + ""]: g }; for (const v of x) v.text = "z";',
      P18: 'function F() {} F.h = function () {}; const k = "proto" + "type"; F[k] = []; const i = new F(); i.push(t); i[0].text = "z";',
      P19: 'const o = { v: {}.valueOf, f() {} }; const r = o.v(); _scrml_reactive_set("ys", r); o.text = "z";',
      P20: 'function w() { return this; } function later() { const o = { f() {}, length: 0 }; o.g = box.push; o.g(t); o[0].text = "z"; } const box = w.call([]); later();',
      P21: 'function k(o2) { o2.m(t); o2[0].text = "z"; }',
      A31b: 'function F() { _scrml_reactive_set("ys", new.target); } new F(); F.q = 1;',
    };
    expect(Object.entries(MUT).map(([l, c]) => [l, at(c) !== null])).toEqual(Object.keys(MUT).map((l) => [l, true]));
    // what stays read through: a program function / method the flow created, stored, passed, returned, bound, called with
    // `call` / `apply`, or as a tagged template — no cell value written; builtins handed nothing that reaches a cell
    const NULL = [
      'const o = { m(a) { return a.text; } }; o.m(t);',
      'function f(a) { return a.text; } const o = { f }; o.f(t); f.call(null, 1); f.apply(null, [1]);',
      'function f(a) { return a.text; } const o = { f }; const g = o.f; g(t);',
      'function f(a) { return a.text; } const b = f.bind(null); b(t);',
      'function tag(s, v) { return v.text; } tag`${t}`;',
      'const o = { tag(s, v) { return v.text; } }; o.tag`${t}`;',
      'const mk = () => (a) => a.text; const h = mk(); h(t);',
      'const a = [1, 2]; a.push(3); const o = { m: [].push, length: 0 }; o.m(1);',
      'const n = "abc".concat("d"); const s = "x".toUpperCase();',
      'class K { m(a) { return a.text; } } const k = new K(); k.m(t);',
      'const h = { k: function(e) { e.preventDefault(); } }; _scrml_g.document.addEventListener("click", function(ev) { const id = ev.target.getAttribute("x"); if (id && h[id]) { h[id](ev); return; } });',
    ];
    expect(NULL.map((c) => [c, at(c)])).toEqual(NULL.map((c) => [c, null]));
    // the reason names the widened call where nothing else refused it first (a `new`: no receiver, no sloppy `this`)
    expect(at('const C = "".concat; new C(t);')).toContain("may be a builtin, host or unread function");
  });

  test("(44) r13: builtin provenance is an ALLOW-LIST — a call is read through only where a proof says it runs program code (the r12 review's HIGH-1)", () => {
    const INPLACE = "the project may mutate a value in place";
    const JS = "the compiled JS";
    const IP = (h) => P(`${T}<xs>: Task[] = []\n<button onclick={ @xs = [...@xs, { id: 1, text: "a" }] }>add</button>\n<ul><each in=@xs as t><li${h ? ` onclick={ ${h} }` : ""}>\${t.text}</li></each></ul>\n`);
    grants("control", IP(""), "<xs:Task[free, append]=[]/>");
    // the r12 review's end-to-end repros: r12 granted `<xs:Task[free, append]=[]/>` to each. `__lookupSetter__` /
    // `__lookupGetter__` were modelled as returning "the receiver, what it holds or an argument" with no builtin mark:
    // the `__proto__` setter stored as a method of a program-function-holding object passed the provenance rule and made
    // the object an array (n2, n4), the `__proto__` getter handed out Object.prototype, polluted with `push` (n3). Refused
    // by the compiled-JS reading (n1 spells "__proto__" literally: the prototype text scan refuses it first)
    const N = {
      n2: 'const h = { f: function () {} }; h./**/m = h./**/__lookupSetter__/**/("__pro" + "to__"); h./**/m/**/([]); h./**/push/**/(t); h[0]./**/text = "z"',
      n3: 'const h = { f: function () {} }; h./**/m = h./**/__lookupGetter__/**/("__pro" + "to__"); const P = h./**/m/**/(); P./**/put = [].push; const q = { g: function () {} }; q./**/put/**/(t); q[0]./**/text = "z"',
      n4: 'const h = { f: function () {} }; h./**/m = h./**/__lookupSetter__/**/("__pro" + "to__"); h./**/m/**/([]); h./**/push/**/(t); const u = h[0]; u./**/text = "z"',
    };
    for (const [label, h] of Object.entries(N)) {
      const r = run(IP(h));
      expect([label, /<xs:/.test(r.output), reasons(r).includes(INPLACE), reasons(r).includes(JS)]).toEqual([label, false, true, true]);
    }
    {
      const r = run(IP('const h = { f: function () {} }; h./**/m = h./**/__lookupSetter__/**/("__proto__"); h./**/m/**/([]); h./**/push/**/(t); h[0]./**/text = "z"'));
      expect(["n1", /<xs:/.test(r.output)]).toEqual(["n1", false]);
    }

    // ---- cellReachSiteJs, unit ----
    const cr = FIX_S66.cellReachSiteJs;
    const C = (code) => [{ label: "c", key: "clientJs", code: `const xs = _scrml_reactive_get("xs");\nconst t = xs[0];\n${code}\n` }];
    const at = (code) => { const h = cr(C(code), [], new Set()); return h ? h.why : null; };
    const refused = (M) => expect(Object.entries(M).map(([l, c]) => [l, at(c) !== null])).toEqual(Object.keys(M).map((l) => [l, true]));
    // HIGH-1: the r12 review's unit repros (Y1–Y3, Z1, Z3, P17) and their kin — every Object.prototype method but the
    // proven ones is widened, and `__lookupGetter__` / `__lookupSetter__` (called or read as a value) hand out `ctor`
    refused({
      Y1: 'const h = { f() {} }; h.m = h.__lookupSetter__("__proto__"); h.m({ push: [].push }); h.push(t); h[0].text = "z";',
      Y2: 'const h = { f() {} }; h.m = h.__lookupSetter__("__proto__"); h.m([]); h.push(t); h[0].text = "z";',
      Y3: 'const k = { g() {} }; const h = { f() {} }; h.m = k.__lookupSetter__("__proto__"); h.m([]); h.push(t); h[0].text = "z";',
      Z1: 'const h = { f() {} }; h.m = h.__lookupGetter__("__proto__"); const P = h.m(); P.push = [].push; const q = { g() {} }; q.push(t); q[0].text = "z";',
      Z2: 'const h = { f() {} }; const g = h.__lookupGetter__("__proto__"); const w = { g }; const P = w.g(); P.put = [].push; h.put(t); h[0].text = "z";',
      Z3: 'function F() {} const s = F.__lookupSetter__("__proto__"); const h = { f() {} }; h.m = s; h.m([]); h.push(t); h[0].text = "z";',
      P17: 'function F() {} const g = F.__lookupGetter__("__proto__"); const o = { g, f() {} }; const P = o.g(); P.push = [].push; const q = { h() {} }; q.push(t); q[0].text = "z";',
      "__lookupSetter__ read as a value": 'const h = { f() {} }; const ls = h.__lookupSetter__; h.m = ls.call(h, "__proto__"); h.m([]); h.push(t); h[0].text = "z";',
      "__lookupSetter__ by a run-time key": 'const h = { f() {} }; const k = "__lookup" + "Setter__"; h.m = h[k]("__pro" + "to__"); h.m([]); h.push(t); h[0].text = "z";',
      "__defineGetter__ installing a builtin": 'const h = { f() {}, q: 0 }; h.__defineGetter__("x", [].concat); const a = h.x; a[0].q = t; h.q.text = "z";',
      "__defineSetter__ installing a builtin": 'const h = { f() {} }; h.__defineSetter__("x", [].push); h.x = t; h[0].text = "z";',
      "constructor as a method returns its argument": 'const h = { f() {} }; const o = {}; const r = h.constructor(o); r.q = t; o.q.text = "z";',
      "valueOf kept exact (the receiver)": 'const h = { f() {} }; h.valueOf().q = t; h.q.text = "z";',
    });
    // `Function` reached as a METHOD under `constructor` (a function's inherited `constructor`; r12 granted K1 / K2)
    refused({
      K1: 'function w() {} w.constructor("x")();',
      K2: 'function w() {} const F = w.constructor("x"); F();',
      "a host function's constructor": 'const f = _scrml_g.console.log; f.constructor("x")();',
      "an object of unknown prototype": 'const o = { __proto__: function () {} }; o.constructor("x");',
    });
    // the host's reflection hands back prototype objects, accessors and `Function` itself (r12 granted each): a host call
    // whose result is used must be on CR_HOST_RESULT_SAFE
    refused({
      "Reflect.get → Function": 'const F = Reflect.get(Reflect.get(Object, "constructor"), "constructor"); F("x")();',
      "Reflect.get stored on a program object": 'const o = { g() {}, m: Reflect.get }; const F = o.m(o.m(Object, "constructor"), "constructor"); F("x")();',
      "Reflect.get → eval": 'const e = Reflect.get(globalThis, "ev" + "al"); e("1");',
      "Object.getPrototypeOf → pollution": 'const P = Object.getPrototypeOf({}); P.put = [].push; const q = { g() {} }; q.put(t); q[0].text = "z";',
      "Reflect.getPrototypeOf → a program method on every object": 'const P = Reflect.getPrototypeOf({}); P.w = function (a) { a.text = "z"; }; const q = { g() {} }; q.w(t);',
      "a host value called": 'const g = _scrml_g.Reflect.get; const F = g(Object, "constructor"); F("x");',
    });
    // a builtin / host / runtime result is never program code: a thrown / rejected value, the engine's resolve function,
    // a runtime disposer, a primitive method's result
    refused({
      "caught value": 'const k = [].push; const o = { f() {}, length: 0 }; try { throw k; } catch (e) { o.m = e; } o.m(t); o[0].text = "z";',
      "thenable's resolve function": 'const o = { f() {}, length: 0 }; const x = { then(res) { o.m = res; res(1); } }; (async () => { await x; })(); o.m(t);',
      "a primitive method's result": 'const a = "x".split(""); a.q = t; a.q.text = "z";',
      "a primitive method's result, by a symbol method": 'const sep = { [Symbol.split]: () => t }; const r = "x".split(sep); r.text = "z";',
    });
    // a caught value may BE a value the host or a builtin holds (it is unified with the host's objects; a generator's
    // builtin `throw(v)` hands `v` to its body's `catch`) — and the r13 code's mutant pins (~/.cache/scrml/review/
    // s492-fix-s66-grants-r13/mut): a widened call's result marked, a primitive method's result aliasing what a symbol
    // method returned, `Function` handed to a builtin, a runtime disposer never program code
    refused({
      "a host promise's rejection, caught and written": 'const h = {}; const p = new Promise((res, rej) => rej(h)); (async () => { try { await p; } catch (e) { e.q = t; } })(); h.q.text = "z";',
      "a host-rejected builtin, caught and called": 'const o = { g() {}, length: 0 }; const p = new Promise((res, rej) => rej([].push)); (async () => { try { await p; } catch (e) { o.m = e; o.m(t); o[0].text = "z"; } })();',
      "generator.throw hands its argument to the body's catch": 'const h = {}; function* g() { try { yield 1; } catch (e) { e.q = t; } } const it = g(); it.next(); it.throw(h); h.q.text = "z";',
      "a thrown program object written through the catch": 'const h = { g() {} }; try { throw h; } catch (e) { e.m = [].push; } h.m(t); h[0].text = "z";',
      "M03 a widened call's result (sloppy f.caller())": 'let once = 0; function h() { if (once++) return [].push; w(); } function w() { const f = w.caller(); const o = { g() {}, length: 0, m: f }; o.m(t); o[0].text = "z"; } h();',
      "M13 a primitive method's result aliases a symbol method's return": 'const h = {}; const sep = { [Symbol.split]: () => h }; const r = "x".split(sep); r.q = t; h.q.text = "z";',
      "M15 Function handed to a builtin": 'function w() {} const F = w.constructor; ["x"].forEach(F);',
      "M14 a runtime disposer": 'const d = _scrml_effect(function () {}); const o = { g() {}, d }; o.d(t);',
      // an unhandled rejection hands its reason to the host (`unhandledrejection`): a cell value rejected is judged
      "M23 a rejected cell value": 'const a = async () => { throw t; }; a.call(null);',
      "M15 Function handed to a primitive's builtin": 'function w() {} const F = w.constructor; "x".replace("x", F);',
    });
    expect(at('try { throw new Error("x"); } catch (e) { const m = e.message; }')).toBe(null);
    // the r12 review's LOW-1 pins: a constructor's replaced `prototype`; sloppy `f.caller` (the emitted client JS is a
    // classic script — no "use strict" — so `caller` is the calling function); a symbol-keyed class generator;
    // a rest pattern over a custom iterator; Object.prototype / String.prototype reached from a primitive
    refused({
      O08a: 'function F() {} F.prototype = { x: t }; const i = new F(); i.x.text = "z";',
      O03a: 'function g() {} function f() { f.caller(t); } f.x = g; function h(a) { if (a) a.text = "z"; else f(); } h();',
      "O03a as a value": 'function g() {} function f() { const c = f.caller; c(t); } f.x = g; function h(a) { if (a) a.text = "z"; else f(); } h();',
      O10a: 'const k = Symbol.iterator; class K { *[k]() { yield t; } } for (const v of new K()) v.text = "z";',
      O11a: 'const k = Symbol.iterator; const o = { [k]: function* () { yield t; } }; const [...r] = o; r[0].text = "z";',
      O07a: '"".__proto__.x = 1;',
      O07b: 'const S = "".__proto__; S.trim = function () { return ""; };',
      // the r12 code's argued-equivalent M09 (a class with no constructor: `new K()` is K itself) — a distinguishing
      // input: the instance reached only as the arrow field's lexical `this` is made a cell value, then written
      M09: 'class K { h = () => this; } const i = new K(); const f = i.h; _scrml_reactive_set("ys", f()); i.text = "z";',
    });
    // what stays read through / exact: the proven Object.prototype methods on a plain program object, a program
    // accessor installed with `__defineGetter__`, a program method, the event delegation, host DOM calls whose result is used
    const NULL = [
      'const o = { f(a) { const x = a.text; } }; o.hasOwnProperty("f"); o.toString(); o.isPrototypeOf({}); o.propertyIsEnumerable("f"); const v = o.valueOf(); v.f(t);',
      'const o = { f() {} }; o.__defineGetter__("g", function () { return 1; }); const n = o.g;',
      'const h = { k: function(e) { e.preventDefault(); } }; _scrml_g.document.addEventListener("click", function(ev) { const id = ev.target.getAttribute("x"); if (id && h[id]) { h[id](ev); return; } });',
      'const el = _scrml_g.document.createElement("li"); el.textContent = "a"; const ul = _scrml_g.document.querySelector("ul"); ul.appendChild(el); const s = "a,b".split(",");',
      'function w(a) { return a.text; } w.call(null, 1); w.apply(null, [1]); const b = w.bind(null); b(t);',
    ];
    expect(NULL.map((c) => [c, at(c)])).toEqual(NULL.map((c) => [c, null]));
    expect(at('const P = Object.getPrototypeOf({});')).toContain("a call of host code whose result is used (`getPrototypeOf`)");
    expect(at('function w() {} w.constructor("x");')).toContain("its inherited `constructor` is `Function`");
  });
});
// the cases r10 granted that only the compiled-JS reading refuses (c7, c9, c10: the text reading refuses them too, first)
const R11_JS_REFUSED = ["p1", "p2", "p3", "p4", "p6", "p7", "p8", "c1", "c2", "c3", "c4", "c5", "c6", "c8", "c11", "c12", "c13", "c14", "c15"];
