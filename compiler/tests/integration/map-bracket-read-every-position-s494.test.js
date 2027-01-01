/**
 * g-impl1-map-bracket-read-raw-outside-functions-s491 — §59.6 map bracket-READ
 * lowering in EVERY emit position, and in every READ SHAPE within a position.
 *
 * SPEC.md:3638, §59.6: "Map reads ARE bracket-native (`@m[k]` → `V | not`,
 * §59.6)." The structured emitter (`emit-expr.ts emitIndex`) honours that by
 * emitting `_scrml_map_get(<receiver>, <key>)`, which returns `not` on a key MISS
 * and the VALUE on a hit. Before this fix several emit positions instead left a
 * RAW property read on the runtime map's internal representation
 * (`_scrml_cs_reactive_get("bans")["u1"]`), which is ALWAYS `undefined` — so a
 * PRESENT key read as ABSENT, `is not` went true, and the program took the wrong
 * branch at exit 0 with no diagnostic. Fail-open: the gap's own example turned a
 * DENY into an ALLOW.
 *
 * THE DISCRIMINATOR WAS NEVER THE POSITION ALONE. Within one position, a
 * statement that is a bare `@cell = expr` took the STRUCTURED path and lowered
 * correctly, while a `const` declaration or an `if (…) {…}` in the same body fell
 * to a TEXT path that had no map awareness at all. So this suite is a PRODUCT:
 * every position × every shape (one read, two reads, nested-in-`if`, a nested map
 * chain), each asserted BOTH ways — the lowered call is present AND no raw
 * bracket read on the cell survives.
 *
 * Three mechanical causes, one rule:
 *   - `codegen/if-gate-condition.ts` + `codegen/emit-bindings.ts` built an
 *     `EmitExprContext` with no `mapVarNames` (`if=` / `show=` / `class:`);
 *   - the client STRING pipeline (`codegen/rewrite.ts`) had no map-bracket pass
 *     at all (arrow + block handler bodies, `when … changes` body statements);
 *   - `codegen/emit-each.ts`'s row lowering never ran that pass (`<each>` row
 *     `if=` and row text).
 *
 * HAZARD, pinned below: a bracket WRITE TARGET is not a read.
 * `[xs[0], xs[1]] = [xs[1], xs[0]]`, `(o["a"]) = 3` and `for (o["a"] of xs)` must
 * compile exactly as they did before, and `@m[k] = v` on a map cell must stay
 * `E-MAP-BRACKET-WRITE` (§59.7).
 */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { compileScrml } from "../../src/api.js";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
// @ts-ignore — acorn ships its own types
import { parse as acornParse } from "acorn";

let TMP;
beforeAll(() => { TMP = mkdtempSync(join(tmpdir(), "map-bracket-read-s494-")); });
afterAll(() => { if (TMP) rmSync(TMP, { recursive: true, force: true }); });

let caseSeq = 0;

/** Compile one whole-file source; return its diagnostics + concatenated non-runtime client JS. */
function compileOne(src) {
  const dir = join(TMP, "c" + ++caseSeq);
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, "app.scrml");
  writeFileSync(filePath, src, "utf8");
  const outDir = join(dir, "out");
  const result = compileScrml({ inputFiles: [filePath], outputDir: outDir, write: true, log: () => {} });
  const errors = (result.errors || []).filter((e) => e.severity == null || e.severity === "error");
  let js = "";
  try {
    for (const fn of readdirSync(outDir)) {
      if (fn.endsWith(".js") && !fn.startsWith("scrml-runtime")) js += readFileSync(join(outDir, fn), "utf8") + "\n";
    }
  } catch { /* no artifact — `errors` carries why */ }
  return { errors, codes: errors.map((e) => e.code || String(e.message).slice(0, 60)), js };
}

/** The cell preamble every read case shares: a map with ONE PRESENT key. */
const PREAMBLE =
  '        <bans>: [string: string] = ["u1": "spam"]\n' +
  "        <hit>: bool = false\n" +
  "        <n>: int = 0\n" +
  '        <k>: string = "u1"\n';

function prog(logic, markup) {
  return `<div>\n\${\n${PREAMBLE}${logic}\n}\n${markup}\n</div>\n`;
}

/**
 * A RAW map-cell bracket read in the emitted JS: the cell getter (either the
 * plain or the chunk cell-scope spelling) immediately indexed. This is the exact
 * defect text, so an assertion of zero here cannot pass vacuously on a case whose
 * read vanished — `expectedGets` below pins that the read is actually there.
 */
const RAW_READ = /_scrml_(?:cs_)?(?:reactive|derived)_get\(\s*["'](?:bans|deep|idx)["']\s*\)\s*\[/g;

/**
 * position × shape matrix. `src` is a whole `.scrml` file; `gets` is the minimum
 * number of `_scrml_map_get(` calls the emitted client JS must carry (one per
 * source read per emit pass — a position emitted by more than one pass, e.g. a
 * markup interpolation with an SSR + a client wiring emission, carries more; the
 * assertion is >= so a pass count change does not make the pin brittle, while
 * dropping a read still fails).
 */
const READ_CASES = [
  // ---- attribute positions -------------------------------------------------
  { name: "if= attribute, one read", gets: 1, src: prog("", '<p if="@bans[@k] is not">no</p>') },
  { name: "if= attribute, TWO reads", gets: 2, src: prog("", '<p if=(@bans[@k] is not || @bans[@k] == "x")>no</p>') },
  { name: "show= attribute", gets: 1, src: prog("", "<p show=(@bans[@k] is not)>no</p>") },
  { name: "class: directive", gets: 1, src: prog("", "<p class:flag=(@bans[@k] is not)>no</p>") },

  // ---- event-handler positions --------------------------------------------
  { name: "arrow handler, one read", gets: 1, src: prog("", '<button onclick=${() => { @hit = @bans["u1"] is not }}>x</button>') },
  {
    name: "arrow handler, TWO reads (the second was the silent one)",
    gets: 2,
    src: prog("", '<button onclick=${() => { const m = @bans["u1"] is not\n            @hit = m && @bans["u1"] != "spam" }}>x</button>'),
  },
  { name: "block handler, one read", gets: 1, src: prog("", '<button onclick={ @hit = @bans["u1"] is not }>x</button>') },
  { name: "block handler, read NESTED in if", gets: 1, src: prog("", '<button onclick={ if (@bans["u1"] is not) { @hit = true } }>x</button>') },

  // ---- `when … changes` body ----------------------------------------------
  { name: "when body, one read", gets: 1, src: prog('when @n changes { @hit = @bans["u1"] is not }', "<p>x</p>") },
  {
    name: "when body, TWO reads (the const declaration was the silent one)",
    gets: 2,
    src: prog('when @n changes { const m = @bans["u1"] is not\n            @hit = m && @bans["u1"] != "spam" }', "<p>x</p>"),
  },
  { name: "when body, read NESTED in if", gets: 1, src: prog('when @n changes { if (@bans["u1"] is not) { @hit = true } }', "<p>x</p>") },

  // ---- `<each>` row --------------------------------------------------------
  {
    name: "each row if=",
    gets: 1,
    src: prog('        <rows>: string[] = ["u1"]', '<each in=@rows as item>\n    <p if="@bans[@k] is not">${item}</p>\n  </each>'),
  },
  {
    name: "each row text interpolation",
    gets: 1,
    src: prog('        <rows>: string[] = ["u1"]', '<each in=@rows as item>\n    <p>${@bans["u1"] is not}</p>\n  </each>'),
  },
  {
    name: "each row text, NESTED map chain",
    gets: 2,
    src: prog(
      '        <rows>: string[] = ["u1"]\n        <deep>: [string: [string: string]] = ["a": ["b": "c"]]',
      '<each in=@rows as item>\n    <p>${@deep["a"]["b"] is not}</p>\n  </each>',
    ),
  },

  // ---- `<onTransition>` body ----------------------------------------------
  {
    name: "onTransition body, read NESTED in if",
    gets: 1,
    src: prog(
      "        <machine>: machine = machine { state idle { on go -> busy } state busy { } }",
      '<onTransition machine=@machine>\n    ${ if (@bans["u1"] is not) { @hit = true } }\n  </onTransition>',
    ),
  },

  // ---- positions that were already correct (regression pins) ---------------
  { name: "markup text interpolation", gets: 1, src: prog("", '<p>${@bans["u1"] is not}</p>') },
  { name: "markup text, NESTED map chain", gets: 2, src: prog('        <deep>: [string: [string: string]] = ["a": ["b": "c"]]', '<p>${@deep["a"]["b"] is not}</p>') },
  { name: "top-level run", gets: 1, src: prog('@hit = @bans["u1"] is not', "<p>x</p>") },
  { name: "named function body, TWO reads", gets: 2, src: prog('function f() -> bool { const m = @bans["u1"] is not\n            return m && @bans["u1"] != "spam" }', "<p>${f()}</p>") },
];

/**
 * ⚑ ROUND 2. The §51 ENGINE statement bodies. The first pass of this suite only
 * built the DEPRECATED `<onTransition machine=@m>` markup form — which was already
 * correct — and therefore read the brief's `<onTransition>` RAW row as an
 * over-report. It was not: the §51.0.H hook placed INSIDE an `<engine>` is lowered
 * by `emit-engine.ts emitHookArm` → `emitLogicBody`, whose opts carried no
 * `mapVarNames`, and the SAME omission sat in all THREE hand-copied assemblies of
 * the engine emit-opts object — so the state-child `effect=`, the opener `effect=`
 * and a `(state × message)` arm body were raw too. Every one of them is pinned here.
 *
 * These bodies DO hold ExprNodes and DO take the structured path; the statement-kind
 * rule above is intact. What was missing was only the name set in `EmitLogicOpts`
 * ("NULL or empty → no map interception", emit-logic.ts:299).
 *
 * An `<onTransition if=…>` GUARD is a different limb: it reaches
 * `rewriteHookExprText` → `rewriteExpr`, so it is closed by the string pipeline's
 * Pass 20, not by the opts. Measured — with `emit-engine.ts` reverted to base and
 * the rest of the fix in place, the guard rows pass and the body rows fail — so both
 * limbs are pinned and a regression in either is attributable.
 */
const ENGINE_PRE =
  '<bans>: [string: string] = ["u1": "spam"]\n' +
  "<hit> = false\n" +
  "type Ph:enum = { Idle, Busy }\n";

/** `<program>`-shaped engine case. `states` is the engine's children; `openerAttrs` its extra attributes. */
function engineProg(pre, openerAttrs, states) {
  return `<program>\n${pre}<engine for=Ph initial=.Idle${openerAttrs}>\n${states}\n</>\n</program>\n`;
}

const ENGINE_CASES = [
  {
    name: "engine <onTransition> body in a state-child, bare cell write",
    gets: 1,
    src: engineProg(ENGINE_PRE, "", '<Idle rule=.Busy>i<onTransition to=.Busy>${ @hit = @bans["u1"] is not }</></>\n<Busy>b</>'),
  },
  {
    name: "engine <onTransition> body, read NESTED in if",
    gets: 1,
    src: engineProg(ENGINE_PRE, "", '<Idle rule=.Busy>i<onTransition to=.Busy>${ if (@bans["u1"] is not) { @hit = true } }</></>\n<Busy>b</>'),
  },
  {
    name: "engine <onTransition> body, TWO reads",
    gets: 2,
    src: engineProg(
      ENGINE_PRE,
      "",
      '<Idle rule=.Busy>i<onTransition to=.Busy>${ const m = @bans["u1"] is not\n  @hit = m && @bans["u1"] != "spam" }</></>\n<Busy>b</>',
    ),
  },
  {
    name: "engine <onTransition> body, NESTED map chain",
    gets: 2,
    src: engineProg(
      '<deep>: [string: [string: string]] = ["a": ["b": "c"]]\n<hit> = false\ntype Ph:enum = { Idle, Busy }\n',
      "",
      '<Idle rule=.Busy>i<onTransition to=.Busy>${ @hit = @deep["a"]["b"] is not }</></>\n<Busy>b</>',
    ),
  },
  {
    name: "engine <onTransition> if= GUARD (closed by the string pipeline, not the opts)",
    gets: 1,
    src: engineProg(ENGINE_PRE, "", '<Idle rule=.Busy>i<onTransition to=.Busy if=(@bans["u1"] is not)>${ @hit = true }</></>\n<Busy>b</>'),
  },
  {
    name: "engine OPENER effect= body",
    gets: 1,
    src: engineProg(ENGINE_PRE, ' effect=${ @hit = @bans["u1"] is not }', "<Idle rule=.Busy>i</>\n<Busy>b</>"),
  },
  {
    name: "engine state-child effect= body",
    gets: 1,
    src: engineProg(ENGINE_PRE, "", '<Idle rule=.Busy effect=${ @hit = @bans["u1"] is not }>i</>\n<Busy>b</>'),
  },
  {
    name: "engine (state × message) arm body",
    gets: 1,
    src: `<program>\n${ENGINE_PRE}type Msg:enum = { Go }\n<engine for=Ph initial=.Idle accepts=Msg>\n<Idle rule=.Busy>\n    | .Go :> { @hit = @bans["u1"] is not\n      .Busy }\n    | _   :> @ph\n</>\n<Busy>b</>\n</>\n</program>\n`,
  },
];

describe("§59.6 — a map cell's bracket READ lowers to _scrml_map_get in every position", () => {
  for (const c of [...READ_CASES, ...ENGINE_CASES]) {
    test(c.name, () => {
      const { codes, js } = compileOne(c.src);
      expect(codes).toEqual([]);
      // (a) the read IS lowered …
      const gets = (js.match(/_scrml_map_get\(/g) || []).length;
      expect(gets).toBeGreaterThanOrEqual(c.gets);
      // (b) … and NO raw bracket read on the cell survives anywhere.
      const raw = js.match(RAW_READ) || [];
      expect(raw).toEqual([]);
      // (c) the emitted client JS still parses (the lowering rewrites text).
      expect(() => acornParse(js, { ecmaVersion: "latest", sourceType: "script" })).not.toThrow();
    });
  }
});

/**
 * ⚑ The hazard side. A binding / assignment TARGET is not a read: wrapping one
 * either breaks the emit or newly REFUSES source that compiled before. These four
 * shapes are the ones the earlier draft of this fix broke; each is pinned against
 * the emitted text / diagnostic it carries, with a map cell declared in the file
 * so the lowering's per-file registry is NON-EMPTY (an empty registry would make
 * the pin vacuous).
 */
const WRITE_PREAMBLE = '        <bans>: [string: string] = ["u1": "spam"]\n        <hit>: bool = false\n';
function writeProg(logic, markup) { return `<div>\n\${\n${WRITE_PREAMBLE}${logic}\n}\n${markup}\n</div>\n`; }

describe("§59.7 / the write-target hazard — a bracket TARGET is never wrapped", () => {
  test("array-destructuring swap of two bracket targets still compiles", () => {
    const { codes, js } = compileOne(writeProg("", '<button onclick=${() => { const xs = [1, 2]\n            [xs[0], xs[1]] = [xs[1], xs[0]]\n            @hit = xs[0] == 2 }}>x</button>'));
    expect(codes).toEqual([]);
    expect(js).toContain("[(xs[0], xs[1])] = [xs[1], xs[0]]");
    expect(js).not.toContain("_scrml_map_get(xs");
  });

  test("a PARENTHESIZED bracket target keeps its base diagnostic", () => {
    const { codes } = compileOne(writeProg("", '<button onclick=${() => { const o = { a: 1 }\n            (o["a"]) = 3\n            @hit = o["a"] == 3 }}>x</button>'));
    expect(codes).toEqual(["E-CODEGEN-INVALID-LOGIC"]);
  });

  test("a for-of bracket target keeps its base diagnostic", () => {
    const { codes } = compileOne(writeProg("", '<button onclick=${() => { const o = { a: 0 }\n            for (o["a"] of [1, 2, 3]) { @hit = true } }}>x</button>'));
    expect(codes).toEqual(["E-IMPL1-RULED-FORM-UNSUPPORTED"]);
  });

  test("a map-cell bracket WRITE stays E-MAP-BRACKET-WRITE (§59.7)", () => {
    const { codes } = compileOne(writeProg("", '<button onclick={ @bans["u2"] = "x" }>x</button>'));
    expect(codes).toContain("E-MAP-BRACKET-WRITE");
  });

  test("an ARRAY cell's index WRITE is untouched", () => {
    const { codes, js } = compileOne(writeProg("        <rows>: int[] = [1, 2, 3]", "<button onclick=${() => { @rows[0] = 9 }}>x</button>"));
    expect(codes).toEqual([]);
    expect(js).toContain('_scrml_cs_reactive_get("rows")[0] = 9');
  });

  test("a compound assignment / delete on a bracket target is untouched", () => {
    const compound = compileOne(writeProg("", '<button onclick=${() => { const o = { a: 1 }\n            o["a"] += 2\n            @hit = o["a"] == 3 }}>x</button>'));
    expect(compound.codes).toEqual([]);
    expect(compound.js).toContain('o["a"] += 2');
    const del = compileOne(writeProg("", '<button onclick=${() => { const o = { a: 1 }\n            delete o["a"]\n            @hit = true }}>x</button>'));
    expect(del.codes).toEqual([]);
    expect(del.js).toContain('delete o["a"]');
  });

  test("a map READ used as the KEY of a write target IS still lowered", () => {
    // The target-spine marking stops at the member chain's `object`; a computed
    // `property` is a genuine read and must lower. This is the one shape whose
    // emission the fix deliberately CHANGES on the write side of the matrix.
    const { codes, js } = compileOne(writeProg('        <idx>: [string: string] = ["k": "a"]', '<button onclick=${() => { const o = { a: 1 }\n            o[@idx["k"]] = 7\n            @hit = true }}>x</button>'));
    expect(codes).toEqual([]);
    expect(js).toContain('o[_scrml_map_get(_scrml_cs_reactive_get("idx"), "k")] = 7');
  });
});
