/**
 * is-not-operand-extent-s494.test.js — the OPERAND EXTENT reading that
 * `codegen/is-operand-extent.ts` makes for the §42 `is` predicates on the STRING
 * rewrite path, and the hazards the fix must not create.
 *
 * SPEC §42.8: "The `is not` operator SHALL compile to
 * `(x === null || x === undefined)`". SPEC §42.2.4: "`expr is not` and
 * `expr is given` … SHALL be valid for any expression `expr`", operand read ONCE.
 *
 * The companion suite (is-not-literal-key-in-text-s491.test.js) pins the ANSWERS
 * the fix must give, executed in a page. This one pins the MECHANISM and its
 * edges, where a regression would otherwise be invisible:
 *
 *   §1 a bracket WRITE TARGET is not a read — the three forms #2473 pinned, alone
 *      and beside a lowered `is not` (the fix must not refuse valid code)
 *   §2 byte identity wherever the segment reader already reads the operand
 *   §3 the atom view: a bracket, quote, comment or the operator's own words
 *      inside a literal are TEXT, never structure
 *   §4 the declines, each for its stated reason
 *   §5 the code/atom view agrees with the compiler's own literal fence
 *   §6 linear time
 */
import { describe, test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { compileScrml } from "../../src/api.js";
import { rewriteNotKeyword, rewriteExpr } from "../../src/codegen/rewrite.ts";
import { lowerIsOpsByOperandExtent, scanCodeAtoms, findIsOperandExtent } from "../../src/codegen/is-operand-extent.ts";
import { codeOnlyView, NON_CODE } from "../../src/codegen/code-segments.ts";

const TMP = mkdtempSync(join(tmpdir(), "is-operand-extent-s494-"));
let seq = 0;

/** Compile one whole-file source; return its error codes and the client JS. */
function compileOne(src) {
  const dir = join(TMP, "c" + ++seq);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "app.scrml"), src, "utf8");
  const outDir = join(dir, "out");
  const result = compileScrml({ inputFiles: [join(dir, "app.scrml")], outputDir: outDir, write: true, log: () => {} });
  const codes = (result.errors || [])
    .filter((e) => e.severity == null || e.severity === "error")
    .map((e) => e.code || String(e.message).slice(0, 60));
  let js = "";
  try {
    for (const fn of readdirSync(outDir)) {
      if (fn.endsWith(".js") && !fn.startsWith("scrml-runtime")) js += readFileSync(join(outDir, fn), "utf8") + "\n";
    }
  } catch { /* no artifact — `codes` carries why */ }
  return { codes, js };
}

/** The arrow event-handler body — the host whose statements take the STRING path. */
const handler = (body) => `<div>\n\${\n<bans>: [string: string] = ["u1": "spam"]\n<hit>: bool = false\n}\n`
  + `<button onclick=\${() => { ${body} }}>x</button>\n</div>\n`;

// §59.6's hazard, pinned by #2473 and re-pinned here: a bracket on the LEFT of an
// assignment, in a destructuring pattern, or as a `for … of` binding is a WRITE
// TARGET, never a read. The draft this rebuild replaces over-reached and refused
// valid code, so each form is pinned to the diagnostic the BASE gives it — two of
// the three are already refused on the base and must stay refused the SAME way,
// and the swap must keep compiling.
const WRITE_TARGETS = [
  {
    name: "array-destructuring swap of two bracket targets",
    body: "const xs = [1, 2]\n            [xs[0], xs[1]] = [xs[1], xs[0]]\n            @hit = xs[0] == 2",
    codes: [],
  },
  {
    name: "a parenthesized bracket target",
    body: 'const o = { a: 1 }\n            (o["a"]) = 3\n            @hit = o["a"] == 3',
    codes: ["E-CODEGEN-INVALID-LOGIC"],
  },
  {
    name: "a for-of bracket target",
    body: 'const o = { a: 0 }\n            for (o["a"] of [1, 2, 3]) { @hit = true }',
    codes: ["E-IMPL1-RULED-FORM-UNSUPPORTED"],
  },
];

describe("§1 a bracket write target is not a read", () => {
  for (const { name, body, codes } of WRITE_TARGETS) {
    test(`keeps its base diagnostic alone: ${name}`, () => {
      expect(compileOne(handler(body)).codes).toEqual(codes);
    });
    test(`keeps its base diagnostic beside a lowered \`is not\`: ${name}`, () => {
      const got = compileOne(handler(`const probe = { }\n            @hit = probe["gone"] is not\n            ${body}`));
      expect(got.codes).toEqual(codes);
      // Not vacuous: where the file compiles at all, the predicate WAS lowered.
      if (codes.length === 0) expect(got.js).toContain("=== undefined");
    });
  }
});

describe("§2 byte identity where the segment reader reads the operand", () => {
  // Every operand the existing per-segment patterns match whole — no literal and
  // no comment anywhere from the operand's first character to the operator's
  // last — must reach them untouched, so the fix changes no output that was
  // already right.
  const LEFT_TO_THE_SEGMENT_PASS = [
    "a.b is not",
    "@x is not",
    "@x is given",
    "arr[i] is not",
    "a.b.c is not not",
    "obj . field is some",
    "f(x) is not",
    "(a + b) is not",
    "<#typo>.data is some",
    "x is .Variant",
    "x is null",
    "1 // o[\"k\"] is not",
    '"x is not"',
    "`k is not`",
  ];
  for (const src of LEFT_TO_THE_SEGMENT_PASS) {
    test(`identity: ${src}`, () => { expect(lowerIsOpsByOperandExtent(src)).toBe(src); });
  }
  test("the segment pass's own output for a dotted operand is unchanged", () => {
    expect(rewriteNotKeyword("a.b is not")).toBe("(a.b === null || a.b === undefined)");
    expect(rewriteNotKeyword("a.b is given")).toBe("(a.b !== null && a.b !== undefined)");
    expect(rewriteNotKeyword("a.b is not not")).toBe("(a.b !== null && a.b !== undefined)");
  });
  test("text with no `is` at all is returned byte for byte", () => {
    const src = 'const o = { a: "is", b: `is not`, c: /is/ }; o["a"] = 1';
    expect(lowerIsOpsByOperandExtent(src)).toBe(src);
  });
});

describe("§3 the atom view: a literal's insides are text, not structure", () => {
  /** The operand text `findIsOperandExtent` reads for the `is` in `src`. */
  const operandOf = (src) => {
    const atoms = scanCodeAtoms(src);
    const at = src.lastIndexOf(" is ");
    const extent = findIsOperandExtent(src, atoms, at + 1);
    return extent === null ? null : src.slice(extent.start, extent.end);
  };

  const EXTENTS = [
    ['@m["k"] is not', '@m["k"]'],
    ["@m['k'] is not", "@m['k']"],
    ["@m[`k`] is not", "@m[`k`]"],
    ['@m["a["] is not', '@m["a["]'],                       // a bracket inside the key
    ['@m["a]"] is not', '@m["a]"]'],
    ['@m["a//b"] is not', '@m["a//b"]'],                   // a comment opener inside the key
    ['@m["x is not"] is not', '@m["x is not"]'],            // the operator inside the key
    ['@m["p" + "q"] is not', '@m["p" + "q"]'],
    ['o[o[o[o["gone"]]]] is not', 'o[o[o[o["gone"]]]]'],    // four levels of brackets
    ['g("z")["k"] is not', 'g("z")["k"]'],
    ['/zz/.exec("a") is not', '/zz/.exec("a")'],            // a regex literal base
    ['`${i}:x`.split(":")[1] is not', '`${i}:x`.split(":")[1]'],
    ['`a${o["p"]}b${`${i}`}`["zz"] is not', '`a${o["p"]}b${`${i}`}`["zz"]'],
    ['o.gone /* "c */ is not', "o.gone"],                   // a comment is trivia
    ["o.gone\n is not", "o.gone"],
    ['(o["gone"] ?? o["p"]) is not', '(o["gone"] ?? o["p"])'],
    ['({ a: 1 }["b"] is not)', '{ a: 1 }["b"]'],       // an object literal where an expression starts
  ];
  for (const [src, want] of EXTENTS) {
    test(`${JSON.stringify(src)} → ${JSON.stringify(want)}`, () => { expect(operandOf(src)).toBe(want); });
  }

  test("an `is not` written INSIDE a template interpolation is lowered too", () => {
    // A bare name there is read by the segment pass (an interpolation interior IS
    // code to the fence), so this path leaves it; a literal KEY there is not.
    expect(lowerIsOpsByOperandExtent("`${ x is not }`")).toBe("`${ x is not }`");
    expect(rewriteNotKeyword("`${ x is not }`")).toBe("`${ (x === null || x === undefined) }`");
    const out = lowerIsOpsByOperandExtent('`${ o["k"] is not }`');
    expect(out).toStartWith("`${ ((__scrml_is_v) => __scrml_is_v === null || __scrml_is_v === undefined)(");
    expect(out).toEndWith('(o, ("k"))) }`');
  });
  test("an `is not` inside a string or a comment is never touched", () => {
    for (const src of ['"@m[\'k\'] is not"', '// @m["k"] is not', '/* @m["k"] is not */', '/@m\\["k"\\] is not/']) {
      expect(lowerIsOpsByOperandExtent(src)).toBe(src);
    }
  });
});

describe("§4 the declines, each for its reason", () => {
  const declined = (src) => expect(lowerIsOpsByOperandExtent(src)).toBe(src);
  test("an optional link would lose its short-circuit", () => {
    declined('o?.["k"] is not');
    declined('o?.k["j"] is not');
  });
  test("an operator or an unruled unary word leaves the extent undecided", () => {
    declined('n + o["k"] is not');
    declined('-o["k"] is not');
    declined('typeof o["k"] is not');
    declined('void o["k"] is not');
    declined('delete o["k"] is not');
  });
  test("a PRESENCE test on a bracket index keeps the base's refusal", () => {
    declined('o["k"] is given');
    declined('o["k"] is some');
    declined('o["k"] is not not');
    // …while a presence test on a CALL operand, which cannot be a map read, is lowered.
    expect(lowerIsOpsByOperandExtent('f("k") is given')).not.toBe('f("k") is given');
  });
  test("a text holding a raw map read this path cannot lower is left as the base has it", () => {
    declined('@m["k"] is not && !@bans.has("u1")');
    declined('@m["k"] is not && @bans.size == 0');
    declined('@m["k"] is not && @bans?.["u1"] == "x"');
    // The same text WITHOUT the unlowerable read is lowered.
    expect(lowerIsOpsByOperandExtent('@m["k"] is not && !@bans["u1"]')).not.toBe('@m["k"] is not && !@bans["u1"]');
  });
  test("a map method named inside a STRING does not trigger the decline", () => {
    expect(lowerIsOpsByOperandExtent('@m["k"] is not && s == ".has("')).not.toBe('@m["k"] is not && s == ".has("');
  });
  test("an index tail with no receiver is not an operand", () => {
    declined('["a"] is not');
  });
  test("the operand is read ONCE (§42.2.4) — the IIFE, never a repeated read", () => {
    let reads = 0;
    const js = rewriteExpr('h("k") is given');
    expect(new Function("h", `return ${js}`)(() => { reads++; return 1; })).toBe(true);
    expect(reads).toBe(1);
  });
});

describe("§5 the atom view agrees with the compiler's own literal fence", () => {
  const SAMPLES = [
    'a["k"] is not',
    "a[`t${ b['x'] }u`] is not",
    'f(/re[/]/.test(s)) is not',
    "x // a comment with \" and ` in it\ny is not",
    'x /* b */ is not',
    'a / b / c is not',
    's = "he said \\"hi\\"" is not',
    "`outer ${ `inner ${ q } end` } done`[0] is not",
  ];
  for (const src of SAMPLES) {
    test(`code positions match codeOnlyView: ${JSON.stringify(src)}`, () => {
      const view = codeOnlyView(src);
      const atoms = scanCodeAtoms(src);
      const mine = Array.from(atoms.code, (c) => (c === 1 ? "1" : "0")).join("");
      const theirs = Array.from(view, (ch) => (ch === NON_CODE ? "0" : "1")).join("");
      expect({ src, mine }).toEqual({ src, mine: theirs });
    });
  }
});

describe("§6 linear time", () => {
  test("4,000 predicates in one text stay linear", () => {
    const text = (n) => 'if (o["k"] is not) { x = 1 }\n'.repeat(n);
    lowerIsOpsByOperandExtent(text(500)); // warm
    const time = (n) => {
      const s = text(n);
      const t0 = performance.now();
      lowerIsOpsByOperandExtent(s);
      return performance.now() - t0;
    };
    const small = Math.min(time(1000), time(1000), time(1000));
    expect(Math.min(time(4000), time(4000))).toBeLessThan(Math.max(small, 5) * 12); // quadratic would be 16x
  });
});
