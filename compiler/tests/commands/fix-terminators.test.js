/**
 * fix-terminators.test.js — the `scrml fix` rules `stmt-semi` and `arm-comma` (S469 dpa-073 F1 / F2 /
 * F3 / F5; S480 "Track M first"). change-id: s480-fix-dialect.
 *
 * Rulings (user-voice-scrml.md S469): "`;` ends a statement; newlines are whitespace"; "`;` after every
 * non-block statement including the last before `}` (`onclick={ @n = @n + 1; }`); block-like
 * statements and closer-delimited items take none"; "the arm list is a comma list (`match x { .A :> 1,
 * .B :> 2, }`) … trailing comma optional"; "a `scrml fix` rule inserts `;` and arm `,` at
 * impl#1-legacy's parsed boundaries, verified by emit diff".
 *
 * Covered: where `;` goes (incl. multi-line expressions, handlers, arm blocks, program bodies, module
 * roots); where it does not (strings, comments, markup text, regex, block-like statements, a markup
 * interpolation's lone value, a legacy `<x> = v` declaration); `,` between arms (match, `!{}`,
 * multi-line alternation heads); idempotence; the impl#1 verify (identical artifacts); the fixS66 /
 * CLI wiring; and the S480 unwrap-logic split (no §66 cell declaration left inside `${}`).
 */

import { describe, test, expect } from "bun:test";
import { fixTerminators, planTerminators, logicBlockStatements, normalizedArtifact, SEMI_RULE, COMMA_RULE } from "../../src/commands/fix-terminators.js";
import { fixS66, S66_RULES, IMPL1_SAFE_RULES } from "../../src/commands/fix-s66.js";

const F = "/virtual/app.scrml";
/** Plan + apply without the impl#1 verify (the planner is what most cases test). */
function apply(src) {
  const p = planTerminators(F, src);
  let out = "";
  let cur = 0;
  for (const e of p.edits) { out += src.slice(cur, e.at) + e.text; cur = e.at; }
  return out + src.slice(cur);
}
/** Apply, and assert a second run plans nothing (idempotence). */
function fixed(src) {
  const out = apply(src);
  expect(planTerminators(F, out).edits).toEqual([]);
  return out;
}
const prog = (body) => `<program>\n\${\n${body}\n}\n</program>\n`;

describe("stmt-semi — where a `;` goes", () => {
  test("every non-block statement of a logic block, the last one included", () => {
    expect(fixed(prog("  let a = 1\n  const b = a + 2\n  log(b)"))).toBe(prog("  let a = 1;\n  const b = a + 2;\n  log(b);"));
  });

  test("an import takes `;` (dpa-073 F3: a statement, not a closer-delimited item)", () => {
    expect(fixed(prog('  import { x } from "./y.scrml"'))).toBe(prog('  import { x } from "./y.scrml";'));
  });

  test("a multi-line expression gets ONE `;`, after its last line", () => {
    const src = prog("  const xs = [\n    1,\n    2\n  ]\n  const t = a +\n    b\n  const u = obj\n    .map(f)\n    .filter(g)");
    expect(fixed(src)).toBe(prog("  const xs = [\n    1,\n    2\n  ];\n  const t = a +\n    b;\n  const u = obj\n    .map(f)\n    .filter(g);"));
  });

  test("inside function bodies and one-line blocks, before the closing `}`", () => {
    const src = prog("  function f(n) {\n    if (n > 1) { return n }\n    return 0\n  }");
    expect(fixed(src)).toBe(prog("  function f(n) {\n    if (n > 1) { return n; }\n    return 0;\n  }"));
  });

  test("a value `match` bound by `const` takes `;` after its `}`; a statement `match` takes none", () => {
    const src = prog("  const r = match n {\n    1 :> \"a\"\n    _ :> \"b\"\n  }\n  match n {\n    1 :> log(1)\n    _ :> log(2)\n  }");
    expect(fixed(src)).toBe(prog("  const r = match n {\n    1 :> \"a\",\n    _ :> \"b\"\n  };\n  match n {\n    1 :> log(1),\n    _ :> log(2)\n  }"));
  });

  test("an arrow-function body is a statement list; the binding takes `;`", () => {
    const src = prog("  const f = (x) => {\n    log(x)\n    return x\n  }\n  xs.forEach((x) => {\n    log(x)\n  })");
    expect(fixed(src)).toBe(prog("  const f = (x) => {\n    log(x);\n    return x;\n  };\n  xs.forEach((x) => {\n    log(x);\n  });"));
  });

  test("an event handler `on…={ … }` is a statement list (dpa-073 F3's own example)", () => {
    expect(fixed("<program>\n<button onclick={ @n = @n + 1 }>+</button>\n</program>\n"))
      .toBe("<program>\n<button onclick={ @n = @n + 1; }>+</button>\n</program>\n");
  });

  test("a program body's bare code (S441) and a module file's root code", () => {
    expect(fixed("<program>\n    import { f } from \"./m.scrml\"\n    fn g() -> int { return f() }\n</program>\n"))
      .toBe("<program>\n    import { f } from \"./m.scrml\";\n    fn g() -> int { return f(); }\n</program>\n");
    expect(fixed("import { T } from './t.scrml'\nexport function g(x) {\n  return x\n}\n"))
      .toBe("import { T } from './t.scrml';\nexport function g(x) {\n  return x;\n}\n");
  });

  test("`lift <markup>` inside a loop takes `;` after the element", () => {
    const src = "<program>\n<ul>\n  ${ for (let m of xs) {\n    lift <li>\n      ${m.name}\n    </li>\n  } }\n</ul>\n</program>\n";
    expect(fixed(src)).toBe("<program>\n<ul>\n  ${ for (let m of xs) {\n    lift <li>\n      ${m.name}\n    </li>;\n  } }\n</ul>\n</program>\n");
  });

  test("a `?` glued to its operand (§19.5 propagation) ends the statement at its line end", () => {
    expect(fixed(prog("  function g(id) {\n    let user = getUser(id)?\n    return user\n  }"))).toBe(prog("  function g(id) {\n    let user = getUser(id)?;\n    return user;\n  }"));
  });

  test("a trailing comment stays after the inserted `;`", () => {
    expect(fixed(prog("  let a = 1 // one"))).toBe(prog("  let a = 1; // one"));
  });
});

describe("stmt-semi — where it does NOT go", () => {
  test("block-like statements: if / else, for, while, function / fn declarations, when, type :kind", () => {
    const src = prog("  if (a) {\n    f()\n  } else {\n    g()\n  }\n  for (const x of xs) {\n    h(x)\n  }\n  fn k() -> int { return 1 }\n  type P:enum = { A, B }\n  when @x changes {\n    f()\n  }");
    const out = fixed(src);
    expect(out).toContain("  } else {\n    g();\n  }\n  for");
    expect(out).toContain("type P:enum = { A, B }\n");
    expect(out).toContain("  }\n  fn k() -> int { return 1; }\n");
    expect(out.match(/\}\s*;/g)).toBe(null);
  });

  test("a braceless `if` body that returns an object literal: the `;` goes after the object, not inside it", () => {
    expect(fixed(prog("  function f(t) {\n    if (t is not) return { code: \"\", why: \"\" }\n    for (const x of xs) if (x) return { a: 1 }\n    return { code: \"x\", why: \"\" }\n  }")))
      .toBe(prog("  function f(t) {\n    if (t is not) return { code: \"\", why: \"\" };\n    for (const x of xs) if (x) return { a: 1 };\n    return { code: \"x\", why: \"\" };\n  }"));
  });

  test("a type alias takes `;` (it is a statement, §40.8)", () => {
    expect(fixed(prog("  type N = number"))).toBe(prog("  type N = number;"));
  });

  test("strings, templates, comments and regex literals are never edited", () => {
    const src = prog("  const s = \"a\nb\"\n  const t = `x\n${y}\nz`\n  // const c = 1\n  /* let d = 2\n  */\n  const r = /a+\\/b/g");
    const out = fixed(src);
    expect(out).toContain("const t = `x\n${y}\nz`;");
    expect(out).toContain("// const c = 1\n");
    expect(out).toContain("/* let d = 2\n  */");
    expect(out).toContain("const r = /a+\\/b/g;");
  });

  test("markup text is not code: a markup interpolation's lone value takes no `;`", () => {
    const src = "<program>\n<p>Don't stop ${@n + 1} here</p>\n<li>${item.name}</li>\n</program>\n";
    expect(fixed(src)).toBe(src);
  });

  test("a legacy reactive declaration `<x> = v` is left for the §66 rules", () => {
    const src = prog("  <count> = 0\n  <name>: string = \"\"\n  bump()");
    expect(fixed(src)).toBe(prog("  <count> = 0\n  <name>: string = \"\"\n  bump();"));
  });

  test("a §66 declaration (`let <x:T=v/>`, `renders <…>`) is a declaration, not a statement", () => {
    const src = "<program>\n    let <count:int=0/>\n    <step:int=1/>\n    fn inc() { @count = @count + @step }\n</program>\n";
    expect(fixed(src)).toBe("<program>\n    let <count:int=0/>\n    <step:int=1/>\n    fn inc() { @count = @count + @step; }\n</program>\n");
  });

  test("an already-terminated program is untouched (idempotence on ruled input)", () => {
    const src = prog("  let a = 1;\n  fn f() -> int { return a; }\n  const r = match a { 1 :> 2, _ :> 3, };");
    expect(apply(src)).toBe(src);
  });

  test("`return` with its value on the next line is reported, never guessed", () => {
    const p = planTerminators(F, prog("  function f() {\n    return\n    g()\n  }"));
    expect(p.notes.map((n) => n.reason).join("\n")).toContain("`return` whose value starts on the next line");
    expect(p.edits.filter((e) => e.line === 4)).toEqual([]);
  });

  test("an unbalanced region is left as written and noted", () => {
    const p = planTerminators(F, prog("  const a = (1\n  let b = 2"));
    expect(p.edits).toEqual([]);
    expect(p.notes.length).toBeGreaterThan(0);
  });
});

describe("arm-comma", () => {
  test("a `,` after every arm another arm follows; block arms included; the trailing one stays optional", () => {
    const src = prog("  const c = match r {\n    .Admin :> \"red\"\n    .Mod :> {\n      log(1)\n      lift \"blue\"\n    }\n    _ :> \"gray\"\n  }");
    expect(fixed(src)).toBe(prog("  const c = match r {\n    .Admin :> \"red\",\n    .Mod :> {\n      log(1);\n      lift \"blue\";\n    },\n    _ :> \"gray\"\n  };"));
  });

  test("an existing `,` is kept; a multi-line alternation head is one arm", () => {
    const src = prog("  const k = match t {\n    .A | .B |\n      .C :> 1,\n    .D :> 2\n    _ :> 3\n  }");
    expect(fixed(src)).toBe(prog("  const k = match t {\n    .A | .B |\n      .C :> 1,\n    .D :> 2,\n    _ :> 3\n  };"));
  });

  test("`!{ … }` handler arms", () => {
    const src = prog("  function g() {\n    load() !{\n      .Bad(m) :> log(m)\n      _ :> log(\"x\")\n    }\n  }");
    expect(fixed(src)).toBe(prog("  function g() {\n    load() !{\n      .Bad(m) :> log(m),\n      _ :> log(\"x\")\n    };\n  }"));
  });

  test("a value arm's lone `{ e }` takes no `;` (§18.5); a statement match's arm block does", () => {
    const src = prog("  const v = match n {\n    1 :> { a + 1 }\n    _ :> { 0 }\n  }\n  match n {\n    1 :> { f() }\n    _ :> { g() }\n  }");
    expect(fixed(src)).toBe(prog("  const v = match n {\n    1 :> { a + 1 },\n    _ :> { 0 }\n  };\n  match n {\n    1 :> { f(); },\n    _ :> { g(); }\n  }"));
  });

  test("the rules can run alone", () => {
    const src = prog("  const c = match r {\n    .A :> 1\n    .B :> 2\n  }");
    const semi = planTerminators(F, src, { semi: true, comma: false }).edits.map((e) => e.rule);
    const comma = planTerminators(F, src, { semi: false, comma: true }).edits.map((e) => e.rule);
    expect(semi).toEqual([SEMI_RULE]);
    expect(comma).toEqual([COMMA_RULE]);
  });
});

describe("verify — impl#1 compiles the file before and after (identical artifacts)", () => {
  test("a program impl#1 compiles is rewritten, and impl#1 reads it the same", () => {
    const src = "<program>\n${\n    <count> = 0\n    function inc() {\n        @count = @count + 1\n    }\n    function label(n: number) -> string {\n        return match n {\n            0 :> \"none\"\n            _ :> \"some\"\n        }\n    }\n}\n<button onclick=inc()>${label(@count)}</button>\n</program>\n";
    const r = fixTerminators(src, { filePath: F });
    expect(r.blockers).toEqual([]);
    expect(r.applied.map((a) => a.rule).sort()).toEqual([COMMA_RULE, SEMI_RULE, SEMI_RULE]);
    expect(r.output).toContain("@count = @count + 1;");
    expect(r.output).toContain("0 :> \"none\",\n");
    expect(r.output).toContain("        };\n    }");
    // idempotent through the verify too
    const r2 = fixTerminators(r.output, { filePath: F });
    expect(r2.changed).toBe(false);
  });

  test("a `;` impl#1 copies verbatim into its emit (a function body inside a call) is the same JS", () => {
    const src = "<program>\n${\n    <todos> = [1, 2]\n    function bump() {\n        @todos = @todos.map(function(t) {\n            return t + 1\n        })\n    }\n}\n<button onclick=bump()>+</button>\n</program>\n";
    const r = fixTerminators(src, { filePath: F });
    expect(r.blockers).toEqual([]);
    expect(r.output).toContain("return t + 1;\n        });");
  });

  test("normalizedArtifact: JS compared as its tree (`;` / empty statements aside), the build identity folded", () => {
    expect(normalizedArtifact("function f() { return 1 }")).toBe(normalizedArtifact("function f() { return 1 ; } ;"));
    expect(normalizedArtifact("f(); g()")).not.toBe(normalizedArtifact("f(); h()"));
    expect(normalizedArtifact('<html data-scrml-build="0123abcd">')).toBe(normalizedArtifact('<html data-scrml-build="zz99yy88">'));
  });

  test("a file that does not compile is not rewritten (no vacuous verify)", () => {
    const src = "<program>\n${\n    function f() {\n        return undeclaredThing\n    }\n}\n</program>\n";
    const r = fixTerminators(src, { filePath: F });
    expect(r.changed).toBe(false);
    expect(r.blockers.map((b) => b.reason).join("\n")).toContain("cannot verify");
  });
});

describe("wiring — fixS66 / the CLI rule set", () => {
  test("stmt-semi and arm-comma are impl#1-safe default rules, chained before the §66 declaration rules", () => {
    expect(IMPL1_SAFE_RULES).toContain("stmt-semi");
    expect(IMPL1_SAFE_RULES).toContain("arm-comma");
    expect(S66_RULES.indexOf("arm-comma")).toBeLessThan(S66_RULES.indexOf("rhs-decl"));
  });

  test("fixS66 with the default rules terminates statements", () => {
    const src = "<program>\n${\n    function inc() {\n        @count = @count + 1\n    }\n}\n</program>\n";
    const r = fixS66(src, { filePath: F, rules: ["stmt-semi"], verify: false });
    expect(r.output).toContain("@count = @count + 1;");
  });
});

describe("unwrap-logic split (S480) — no §66 cell declaration is left inside `${}`", () => {
  test("a depth-0 `${}` holding legacy declarations and a statement is split around the declarations", () => {
    const src = "<program>\n${\n    <query> = \"\"\n    <page> = 1\n    when @query changes {\n        @page = 1\n    }\n}\n<p>${@page}</p>\n</program>\n";
    const r = fixS66(src, { filePath: F, verify: false });
    expect(r.output).toBe("<program>\n    let <query=\"\"/>\n    let <page:number=1/>\n${\n    when @query changes {\n        @page = 1;\n    }\n}\n<p>${@page}</p>\n</program>\n");
    expect(r.output).not.toMatch(/\$\{\s*let </);
  });

  test("statements before and after a declaration keep their own blocks, in order", () => {
    const src = "<program>\n${\n    const k = 3\n    <x> = 1\n    init()\n}\n</program>\n";
    const r = fixS66(src, { filePath: F, verify: false });
    expect(r.output).toBe("<program>\n${\n    const k = 3;\n}\n    <x:number=1/>\n${\n    init();\n}\n</program>\n");
    // idempotent
    expect(fixS66(r.output, { filePath: F, verify: false }).changed).toBe(false);
  });

  test("statement extents come from the `;`-rule scanner", () => {
    const src = "<program>\n${\n    <x> = 1\n    const ys = [\n      1\n    ]\n    f()\n}\n</program>\n";
    const s = src.indexOf("${");
    const st = logicBlockStatements(F, src, s);
    expect(st.map((x) => src.slice(x.start, x.end))).toEqual(["<x> = 1", "const ys = [\n      1\n    ]", "f()"]);
    expect(st.map((x) => x.legacy)).toEqual([true, false, false]);
  });
});

describe("S480 r1 (PR #2025 review) — F2 / F3 / F4 and the verify's withdraw / allowNonCompiling paths", () => {
  // F2: a named closer that is not the open element's is not its end. Before: any `</…>` closed it, so a
  // stray `</span>` (after a `</>` that already closed the span) ended the enclosing `<button>` early and
  // a `;` landed in markup text (gauntlet-r10-odin-filebrowser.scrml l.436 / l.438, -ts-components l.162).
  const STRAY = "<program>\n${\n    function rows(xs) {\n        for (const x of xs) {\n            lift <li>\n                <button onclick=pick(x)>\n                    <span>\n                        ${x}</>\n                    </span>\n                    <b>after</b>\n                </button>\n                <i>tail</>\n            </li>\n        }\n    }\n}\n</program>\n";
  test("F2: a stray named closer in markup inside code — no edit inside the markup, the region is noted", () => {
    const p = planTerminators(F, STRAY);
    const ms = STRAY.indexOf("lift <li>") + 5;
    const me = STRAY.indexOf("</li>") + 5;
    expect(p.edits.filter((e) => e.at > ms && e.at < me)).toEqual([]);
    expect(p.notes.map((n) => n.reason).join("\n")).toContain("markup inside code whose end this rule cannot find");
  });

  test("F2: the gauntlet shapes get no `;` in markup text", () => {
    const { readFileSync } = require("node:fs");
    const { join } = require("node:path");
    const root = join(import.meta.dir, "../../../samples/compilation-tests");
    for (const [file, lines] of [["gauntlet-r10-odin-filebrowser.scrml", [436, 438]], ["gauntlet-r10-ts-components.scrml", [162]]]) {
      const src = readFileSync(join(root, file), "utf8");
      const p = planTerminators(join(root, file), src);
      expect(p.edits.filter((e) => lines.includes(e.line))).toEqual([]);
    }
  });

  test("F2: a bare `</>` closes the innermost element; a matching named closer closes its own", () => {
    const src = "<program>\n${\n    for (const x of xs) {\n        lift <li><b>${x}</> and <i>more</i></li>\n    }\n}\n</program>\n";
    expect(fixed(src)).toBe("<program>\n${\n    for (const x of xs) {\n        lift <li><b>${x}</> and <i>more</i></li>;\n    }\n}\n</program>\n");
  });

  // F3: impl#1's newline boundary starts a statement at a prefix keyword (ast-builder.js tokStartsStmt).
  test("F3: a line starting with `new` / `typeof` / `void` / `delete` / `await` is a new statement", () => {
    expect(fixed(prog("  const b = a\n  new Date()"))).toBe(prog("  const b = a;\n  new Date();"));
    expect(fixed(prog("  let t = x\n  typeof t"))).toBe(prog("  let t = x;\n  typeof t;"));
    expect(fixed(prog("  let o = p\n  delete o.k"))).toBe(prog("  let o = p;\n  delete o.k;"));
    // the infix words still continue (`a⏎in b`, `a⏎and b`)
    expect(fixed(prog("  const c = a\n    and b"))).toBe(prog("  const c = a\n    and b;"));
  });

  test("F3: impl#1 reads `const b = a⏎new Date()` as two statements, so the verify keeps the `;`", () => {
    const src = "<program>\n${\n    const a = 1\n    const b = a\n    new Date()\n}\n<p>${b}</p>\n</program>\n";
    const r = fixTerminators(src, { filePath: F });
    expect(r.blockers).toEqual([]);
    expect(r.output).toContain("const b = a;\n    new Date();");
  });

  // F4: spots the rule used to leave without saying so.
  test("F4: a regex literal ends a value — the statement after it is its own", () => {
    expect(fixed(prog("  const re = /a+/g\n  f(re)"))).toBe(prog("  const re = /a+/g;\n  f(re);"));
  });

  test("F4: an `on…=${ (e) => { … } }` handler's function body is read (a lone value takes no `;`)", () => {
    const src = "<program>\n<button onclick=${(e) => {\n    @a = 1\n    f(e)\n}}>x</button>\n<button onclick=${toggle}>y</button>\n</program>\n";
    expect(fixed(src)).toBe("<program>\n<button onclick=${(e) => {\n    @a = 1;\n    f(e);\n}}>x</button>\n<button onclick=${toggle}>y</button>\n</program>\n");
  });

  test("F4: a multi-line alternation head that LEADS with `|` is one arm head", () => {
    const src = prog("  const k = match t {\n    .Z :> 0\n    .A\n      | .B :> 1\n    _ :> 3\n  }");
    expect(fixed(src)).toBe(prog("  const k = match t {\n    .Z :> 0,\n    .A\n      | .B :> 1,\n    _ :> 3\n  };"));
  });

  test("F4: code the rule does not enter is noted per site, never skipped silently", () => {
    const tpl = planTerminators(F, prog("  const s = `${xs.map((x) => {\n    const y = x\n    return y\n  })}`"));
    expect(tpl.notes.map((n) => n.reason).join("\n")).toContain("template literal");
    const inl = planTerminators(F, prog("  for (const x of xs) {\n    lift <li>${ for (const y of x.ys) {\n      lift <b>${y}</b>\n    } }</li>\n  }"));
    expect(inl.notes.map((n) => n.reason).join("\n")).toContain("inside markup written in code");
  });

  // The verify's withdraw path: an edit impl#1 reads differently is bisected out and reported, the rest kept.
  // S486 (e): the withdrawn edit takes the rest of ITS statement list with it (a list is rewritten whole
  // or left as written); another list keeps its edits.
  test("verify: an edit that changes impl#1's reading is withdrawn and reported, with its list; the other lists are kept", () => {
    const src = "${\n    let placeholder\n    placeholder = \"later\"\n}\n${\n    const shown = \"x\"\n    console.log(shown)\n}\n<p>${placeholder}</>\n";
    const r = fixTerminators(src, { filePath: F });
    const why = r.blockers.map((b) => `${b.line}: ${b.reason}`).join("\n");
    expect(why).toContain("2: inserting `;` here changes impl#1's reading");
    expect(why).toContain("3: not inserted: another `;` of the same list could not be inserted");
    expect(r.output).toBe("${\n    let placeholder\n    placeholder = \"later\"\n}\n${\n    const shown = \"x\";\n    console.log(shown);\n}\n<p>${placeholder}</>\n");
  });

  // allowNonCompiling (measurement / conformance-twin only; no shipped path runs the terminator rules with
  // it): the verify still compares impl#1's codes and artifacts before / after on the failing file, so an
  // edit that changes them is still withdrawn — it does NOT turn the verify off. Without it, a file impl#1
  // does not compile gets no edit at all.
  test("allowNonCompiling: edits on a non-compiling file are still compared (codes + artifacts); without it, none are made", () => {
    const src = "<program>\n${\n    let a = 1\n    let placeholder\n    placeholder = \"later\"\n}\n${\n    const b = 2\n    console.log(b)\n}\n<p>${a} ${placeholder} ${nope}</p>\n</program>\n";
    const strict = fixTerminators(src, { filePath: F });
    expect(strict.changed).toBe(false);
    expect(strict.blockers.map((b) => b.reason).join("\n")).toContain("cannot verify");
    const loose = fixTerminators(src, { filePath: F, allowNonCompiling: true });
    // (the first block's list lost its line-4 `;`, so none of its `;` goes in — S486 (e))
    expect(loose.output).toBe("<program>\n${\n    let a = 1\n    let placeholder\n    placeholder = \"later\"\n}\n${\n    const b = 2;\n    console.log(b);\n}\n<p>${a} ${placeholder} ${nope}</p>\n</program>\n");
    expect(loose.blockers.map((b) => `${b.line}: ${b.reason}`).join("\n")).toContain("4: inserting `;` here changes impl#1's reading");
  });
});

describe("S480 r2 (PR #2025 re-review N4) — a PascalCase component is never a void element", () => {
  // N4: scanMarkup treated `<Link>` (lowercased: `link`, a void HTML element) as void, so its body and
  // closer were read as code and a `;` landed in the component's text. Void is a lowercase-HTML-only fact.
  // Probes v5–v7 of the re-review (~/.cache/scrml/review/s480-2025-r1rev/scratch/p/f2/).
  const comp = (def, lift) => `<program>\nconst Link = ${def}\n\${\n    for (const x of [1, 2]) {\n${lift}\n    }\n    let n = 1\n}\n<p>end</p>\n</program>\n`;
  const cases = [
    ["v5: `<Link t=\"hi\">` ⏎ `</Link>` (no body text)", comp('<a props={t:string} href="/x">${t}</a>', '        lift <Link t="hi">\n        </Link>')],
    ["v6: `<Link t=\"a\">` with body text", comp('<a props={t:string} href="/x">${t}</a>', '        lift <Link t="a">\n            text here\n        </Link>')],
    ["v7: `<Link>` with body text, no attributes", comp('<a href="/x">${children}</a>', "        lift <Link>\n            text here\n        </Link>")],
  ];
  for (const [name, src] of cases) {
    test(`${name}: the \`;\` goes after \`</Link>\` and \`let n = 1\`, never in the component's opener or text`, () => {
      const p = planTerminators(F, src);
      const os = src.indexOf("lift <Link");
      const ce = src.indexOf("</Link>");
      expect(p.edits.filter((e) => e.at > os && e.at < ce + 7)).toEqual([]);
      expect(p.edits.map((e) => src.slice(e.at - 9, e.at))).toEqual(["  </Link>", "let n = 1"]);
    });
  }
  test("every PascalCase spelling of a void element name has a body (`Input`, `Source`, `Meta`, …)", () => {
    for (const nm of ["Area", "Base", "Br", "Col", "Embed", "Hr", "Img", "Input", "Link", "Meta", "Source", "Track", "Wbr"]) {
      const src = `<program>\n\${\n    for (const x of xs) {\n        lift <${nm}>\n            text here\n        </${nm}>\n    }\n}\n</program>\n`;
      const p = planTerminators(F, src);
      const os = src.indexOf(`lift <${nm}`);
      const ce = src.indexOf(`</${nm}>`) + nm.length + 3;
      expect([nm, p.edits.filter((e) => e.at > os && e.at < ce)]).toEqual([nm, []]);
    }
  });
  test("a lowercase void element is still void (`lift <input>` ends at its `>`)", () => {
    const src = "<program>\n${\n    for (const x of xs) {\n        lift <input>\n    }\n}\n</program>\n";
    expect(fixed(src)).toBe("<program>\n${\n    for (const x of xs) {\n        lift <input>;\n    }\n}\n</program>\n");
  });
});

// S486 (s486-semi-rule-fix) — the five defects lane s486-trackm-semi (PR #2223) found applying `stmt-semi`
// over conformance/cases. impl#1 accepts every wrong output, so its verify could not catch them; each test
// is the real case shape. SPEC §7.2.2 rule 2: "A block-like statement, whose `{ … }` body ends it" and "An
// item delimited by its own closer: a `let <x/>` declaration, a markup child, a standalone display-text
// literal (§40.8), a `type … = { … }` declaration" take no `;`; rule 3: "a markup `${ … }` interpolation in a
// render position … hold[s] one expression and take[s] no `;`".
describe("S486 — stmt-semi defects found over the conformance corpus (#2223)", () => {
  test("(a) a `${ … }` inside a body-top display-text literal is an interpolation, never a statement list (body-top/declared-prose-renders)", () => {
    const src = "<program>\n<count> = 3\n<p id=\"a\">Welcome to the dashboard.</p>\n\"Items ship on Friday.\"\n\"Count is ${@count} now.\"\n\"a < b & c\"\n</program>\n";
    const p = planTerminators(F, src);
    expect(p.edits).toEqual([]);
  });

  test("(a) a standalone display-text literal at a body top is closer-delimited; the code beside it still takes `;`", () => {
    const src = "<program>\n\"Hello.\"\nconst a = 1\n\"Count is ${a} now.\"\n</program>\n";
    expect(fixed(src)).toBe("<program>\n\"Hello.\"\nconst a = 1;\n\"Count is ${a} now.\"\n</program>\n");
    // a `"…"` that starts a line of code is not a display-text literal: it does not cut the line above
    // (body-top/prose-before-code-line-rejected keeps its one `;`)
    const code = "<program>\ncareful, world\n\"a,b\".split(\",\").forEach(x => console.log(x))\n<p id=\"z\">end</p>\n</program>\n";
    expect(planTerminators(F, code).edits.map((e) => e.line)).toEqual([3]);
  });

  test("(b) `invariant (…) [label]` clauses after a declaration's closer take no `;` (invariant/accepted)", () => {
    const src = "// §66.13.5\n<program>\n    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [ordered]\n    fn width(a: int, b: int) -> int { return b - a; }\n    fn spread(a: int, b: int) -> bool { return width(a, b) >= 0; }\n    <band:struct>\n        let <low:int=18/>\n        let <mid:int=21/>\n        let <high:int=24/>\n    </>\n    invariant (low <= mid) [lowBelowMid]\n    renders <span class=\"band\">${low}-${high}</span>\n    invariant (mid <= high)\n    invariant (spread(low, high) && [low, mid, high].every(x => x > 0))\n    let <r:Range=({ lo: 1, hi: 2 })/>\n    <main>\n        <p id=\"lo\">${@band.low}</p>\n        <p id=\"r\">${@r.hi}</p>\n    </main>\n</program>\n";
    expect(planTerminators(F, src).edits).toEqual([]);
  });

  test("(b) a `type X:struct = { … }` with an invariant tail on the next line; a call `invariant(x)` elsewhere is a call", () => {
    const src = prog("  type R:struct = { a: int, b: int }\n  invariant (a <= b)\n  log(1)\n  invariant(2)");
    expect(fixed(src)).toBe(prog("  type R:struct = { a: int, b: int }\n  invariant (a <= b)\n  log(1);\n  invariant(2);"));
  });

  test("(c) a nested `<effect>` inside a logic body is closer-delimited — no `;` after its `</>` (lifecycle/effect-nested-pos)", () => {
    const src = "// §6.7.4 — a nested effect.\n<program>\n  <n> = 0\n  <m> = 0\n  function beacon(v: number) {\n    return v;\n  }\n  <effect deps=[@n]>${\n    beacon(@n);\n    <effect deps=[@m]>${ beacon(@m); }</>\n  }</>\n  <p>${@n}</p>\n</program>\n";
    expect(planTerminators(F, src).edits).toEqual([]);
  });

  test("(d) a labelled loop is block-like (loop/loop-006-pos, match-leave/argument-match-arm-labelled-break-outer-neg)", () => {
    const src = "${\n    outer: for (let i = 0; i < 10; i = i + 1) {\n        let a = i\n    }\n    outer: for (let j = 0; j < 10; j = j + 1) {\n        let b = j\n    }\n}\n<p>x</>\n";
    expect(fixed(src)).toBe("${\n    outer: for (let i = 0; i < 10; i = i + 1) {\n        let a = i;\n    }\n    outer: for (let j = 0; j < 10; j = j + 1) {\n        let b = j;\n    }\n}\n<p>x</>\n");
    const nested = prog("  function scan(k) {\n    let s = \"\";\n    outer: for (const i of [1, 2]) {\n      s = show(i);\n    }\n    return s;\n  }");
    expect(fixed(nested)).toBe(nested);
  });

  test("(d) the retiring `on mount { … }` is block-like; its body is a statement list (server-db/on-mount-server-call-some-runtime)", () => {
    const src = "<program>\n<verdict> = \"unset\"\nserver function isOk(n: int) { return n > 100; }\non mount {\n  function inner(x) { return isOk(x); }\n  const any = [1, 2, 3].some(x => inner(x))\n}\n<p id=\"out\">${@verdict}</p>\n</program>\n";
    expect(fixed(src)).toBe(src.replace("inner(x))\n", "inner(x));\n"));
  });

  test("(d) a `class` declaration ends at its body's `}` (body-top/js-construct-class)", () => {
    const src = "<program>\nclass Foo { }\n<p>x</p>\n</program>\n";
    expect(planTerminators(F, src).edits).toEqual([]);
    expect(fixed(prog("  class A extends B {\n    x = 1\n  }\n  const C = class { }"))).toBe(prog("  class A extends B {\n    x = 1\n  }\n  const C = class { };"));
  });

  test("(d) a line ending in `.` before a line that starts a declaration: the boundary is unknown — nothing inserted, noted (control-flow/ctrl-012-default-logic-multiline-prose-neg)", () => {
    const src = "<program>\nif (you get stuck) contact support.\nfunction greet() { return 1; }\n<page>\n  <h1>Hi</h1>\n</page>\n</program>\n";
    const p = planTerminators(F, src);
    expect(p.edits).toEqual([]);
    expect(p.notes.map((n) => n.reason).join("\n")).toContain("ends in `.`");
  });

  test("(e) a markup-ref statement `<#id>.refetch()` is a statement, not a legacy `<x>` declaration (lifecycle/request-refetch-fn-body-stmt-rt)", () => {
    const src = "<program>\nfunction showSecond() {\n    @userId = 2\n    <#userReq>.refetch()\n}\n</program>\n";
    expect(fixed(src)).toBe("<program>\nfunction showSecond() {\n    @userId = 2;\n    <#userReq>.refetch();\n}\n</program>\n");
  });

  test("(e) a statement list with a `;` the rule cannot place gets none — never a partial list", () => {
    const p = planTerminators(F, prog("  function f() {\n    a()\n    return\n    g()\n  }\n  h()"));
    // the function body is refused whole (its `return⏎g()` is noted); the outer list is complete on its own
    expect(p.edits.map((e) => e.line)).toEqual([8]);
    expect(p.notes.map((n) => n.reason).join("\n")).toContain("`return` whose value starts on the next line");
  });
});

// S486 r1 (PR #2225 review). SPEC §66.13.5 rule 2: "`invariant` is a **contextual keyword** only right after a
// declaration's closer or a `:struct` type body, and only when a `(` follows it. Anywhere else it is an ordinary
// name: a function named `invariant` is called as any other." A declaration is an opener the bootstrap classifies
// as one (parse.scrml isDeclOpener: an own type `<x:T…>`, an own value `<x=…>`, or a typed attribute `a:T`).
describe("S486 r1 — review findings on PR #2225", () => {
  test("MED-1: `invariant(x)` after a `:enum` type or a render element is a call — it takes its `;` (c/inv2)", () => {
    const src = "<program>\nfunction invariant(x: int) { return x; }\ntype E:enum = { A, B }\ninvariant(1)\n<p>hello</p>\ninvariant(2)\n</program>\n";
    expect(fixed(src)).toBe(src.replace("invariant(1)\n", "invariant(1);\n").replace("invariant(2)\n", "invariant(2);\n"));
  });

  test("MED-1: inside `${ }` — after `:enum`, a render element, a legacy `const <c> = 5`: a call", () => {
    const src = prog("  type F:enum = { A, B }\n  invariant(3)\n  const <c> = 5\n  invariant(5)");
    expect(apply(src)).toBe(prog("  type F:enum = { A, B }\n  invariant(3);\n  const <c> = 5\n  invariant(5);"));
    // (a render element first in its list — after a statement's line it is the LOW-2 refusal below)
    const markup = prog("  <p>x</p>\n  invariant(4)");
    expect(apply(markup)).toContain("invariant(4);");
  });

  test("MED-1: a one-line `type X:enum = { … } invariant(x)` is a call after the type (not a :struct tail)", () => {
    expect(apply(prog("  type E:enum = { A, B } invariant(1)"))).toBe(prog("  type E:enum = { A, B } invariant(1);"));
    // the :struct form is the declaration's tail
    expect(planTerminators(F, prog("  type S:struct = { a: int } invariant (a > 0)")).edits).toEqual([]);
  });

  test("MED-1: the clause reading still holds after a real declaration closer (body top and `${ }`)", () => {
    const body = "<program>\n    let <n:int=0/> invariant (n >= 0)\n    <r:struct>\n        let <a:int=0/>\n    </>\n    invariant (a >= 0) [pos]\n    renders <p>x</p>\n    invariant (a < 9)\n    <main><p>${@n}</p></main>\n</program>\n";
    expect(planTerminators(F, body).edits).toEqual([]);
    const logic = prog("  <r:struct>\n    let <a:int=0/>\n  </>\n  invariant (a >= 0)\n  let <k:int=1/>\n  invariant (k > 0)\n  renders <p>x</p>\n  invariant (k < 9)");
    expect(planTerminators(F, logic).edits).toEqual([]);
    // a bare `renders` with no declaration before it opens no tail: `invariant(…)` after its element is a call
    const noDecl = prog("  f()\n  renders <p>x</p>\n  invariant(9)");
    expect(apply(noDecl)).toContain("invariant(9);");
  });

  test("MED-1: after a typed-attribute declaration (`<card title:string>`) the clause holds; after a namespaced attribute it is a call", () => {
    const decl = "<program>\n<card title:string=\"x\" n:int=0/>\ninvariant (n >= 0)\n</program>\n";
    expect(planTerminators(F, decl).edits).toEqual([]);
    const use = "<program>\n<input bind:value=@v class:on=@b/>\ninvariant(1)\n</program>\n";
    expect(apply(use)).toBe(use.replace("invariant(1)\n", "invariant(1);\n"));
  });

  test("LOW-1 (M1): a run's first `invariant(x)` NOT after a child is a call", () => {
    const src = "<program>\ninvariant(1)\nf()\n</program>\n";
    expect(fixed(src)).toBe("<program>\ninvariant(1);\nf();\n</program>\n");
  });

  test("LOW-1 (M2): only a `\"…\"` is a display-text literal — a lone `'x'` at a body top is code", () => {
    expect(apply("<program>\n'x'\nf()\n</program>\n")).toBe("<program>\n'x';\nf();\n</program>\n");
  });

  test("LOW-2: markup on the line after a statement in a logic body — the list is refused whole and reported (c/h)", () => {
    const src = "<program>\nfunction go() {\n  a = 1\n  <p>hi</p>\n  z = 9\n  y = 2\n}\n</program>\n";
    const p = planTerminators(F, src);
    expect(p.edits).toEqual([]);
    expect(p.notes.map((n) => n.reason).join("\n")).toContain("markup on the line after a statement");
    const inLogic = prog("  b = 1\n  <effect deps=[@n]>${ w() }</>\n  c = 2");
    expect(planTerminators(F, inLogic).edits.filter((e) => e.text === ";")).toEqual([]);
  });

  test("LOW-3: an open apostrophe in prose before a `${ }` — the run is left as written and reported (c/pr)", () => {
    const src = "<program>\nlet n = 1\nDon't panic\n${\n  a()\n  b()\n}\nf()\n</program>\n";
    const p = planTerminators(F, src);
    expect(p.edits).toEqual([]);
    expect(p.notes.map((n) => n.reason).join("\n")).toContain("left open");
  });

  test("LOW-3: a `\"` in a regex before a `${ }` — left as written and reported (c/q)", () => {
    const src = "<program>\nlet r = /\"/\nf()\n${\n  a()\n  b()\n}\ng()\n</program>\n";
    const p = planTerminators(F, src);
    expect(p.edits).toEqual([]);
    expect(p.notes.length).toBeGreaterThan(0);
  });
});
