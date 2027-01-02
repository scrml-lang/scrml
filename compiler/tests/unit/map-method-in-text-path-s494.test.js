/**
 * map-method-in-text-path-s494.test.js — g-impl1-map-method-raw-call-in-text-path-s494.
 *
 * SPEC §59 makes the value-native map's surface METHODS (`.has` / `.getOr` / `.insert` / … ) and its
 * `.size` MEMBER part of the language; §59.12 adds the set-native vocabulary. The runtime map is a
 * tagged PLAIN object with no methods on it, so every one of those must lower to a `_scrml_map_*`
 * helper. The STRUCTURED emitter (`emit-expr.ts`) did; the STRING TEXT path did not, and emitted a
 * RAW operation on the map's internal representation instead.
 *
 * Two silent-wrong shapes, both at exit 0 with no diagnostic:
 *   - a METHOD call THREW (`.has is not a function`) and the runtime's subscriber CAUGHT and logged
 *     it, so the statement silently failed to complete and the write it guarded never happened;
 *   - ⚡ `.size` did NOT throw. It is a MEMBER read, so there is no call to trip over: `undefined > 0`
 *     is simply `false` and the body completed with a PLAUSIBLE WRONG ANSWER, no console error at
 *     all. An `if (@bans.size > 0)` answered "NONE" where the truth was "SOME".
 * In an `<each>` row `if=` it was worse still: the throw is NOT inside a subscriber, so it escapes
 * and the whole page fails to mount.
 *
 * ⚡ A passing test can HIDE this: in `@m["zz"] is not && !@bans.has("u1")` the `is not` answers
 * false and `&&` SHORT-CIRCUITS, so `.has` never runs and the case reads green. §4 therefore asserts
 * the EMITTED TEXT — that the method is lowered, not merely that an answer looked right.
 *
 *   §0 the lowering itself, called directly
 *   §1 the gap's own table — each row in a `function` and in a `when` body, against the truth
 *   §2 the CLASS: every §59 map method, `.size`, and the §59.12 set vocabulary
 *   §3 every text path that reaches the pass: `when` body, arrow handler, block handler, each rows
 *   §4 the emitted text — the method is LOWERED (not short-circuited past)
 *   §5 controls: a non-map receiver is untouched
 *   §6 write targets are untouched and the §59.7 refusal is unchanged
 *   §7 pins for the shapes BOTH paths leave raw, so a future fix moves the two together
 */
import { describe, test, expect, afterAll } from "bun:test";
import { resolve } from "path";
import { tmpdir } from "os";
import { writeFileSync, readFileSync, rmSync, mkdirSync } from "fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { compileScrml } from "../../src/api.js";
import { SCRML_RUNTIME } from "../../src/runtime-template.js";
import { lowerMapCellBracketReads } from "../../src/codegen/map-bracket-read-lowering.ts";

afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

// §59.12 is explicit: "**Empty literal `[:]`** (the §59 map's empty literal). There is **NO distinct
// set literal** — seed via `.add`." So every set case below seeds with `[:]` + `.add`, which is also
// what makes the two runs start from the same state.
const DECLS = `<bans>: [string: string] = ["u1": "spam"]
<tags>: set[string] = [:]
<more>: set[string] = [:]
<other>: [string: string] = ["z": "zz"]
<rows> = ["u1", "u2"]`;

/** Compile + mount one page; returns a DOM-reading probe over it. */
async function mount(src) {
  const dir = resolve(tmpdir(), `scrml-s494-mm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(resolve(dir, "app.scrml"), src);
    const result = compileScrml({ inputFiles: [resolve(dir, "app.scrml")], write: true, outputDir: resolve(dir, "out"), log: () => {} });
    const codes = (result.errors ?? []).filter((e) => /^E-/.test(e.code ?? "") && e.severity !== "warning").map((e) => e.code);
    if (codes.length > 0) throw new Error(`compile errors: ${codes.join(", ")}`);
    const html = readFileSync(resolve(dir, "out", "app.html"), "utf8");
    const js = readFileSync(resolve(dir, "out", "app.client.js"), "utf8");
    if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
    GlobalRegistrator.register();
    document.body.innerHTML = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html).replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    // eslint-disable-next-line no-eval
    (0, eval)(`(function() {\n${SCRML_RUNTIME}\n${js}\n})();`);
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
    return { js };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Run each statement ONCE inside `function refN()` (the STRUCTURED path — the oracle) and ONCE
 * inside `when @goN changes { … }` (the TEXT path under test), and report both answers.
 *
 * Every case below re-seeds the cell it mutates as its first statement, so the two runs start from
 * the same state and the comparison is of the LOWERING, not of accumulated mutation.
 */
async function runBoth(stmts) {
  const src = `<program>
${DECLS}
<r> = ""
\${
${stmts.map((b, k) => ` function ref${k}() { ${b} }`).join("\n")}
 function clear() { @r = "" }
}
${stmts.map((b, k) => `<go${k}> = 0
\${ when @go${k} changes { ${b} } }
<button id="w${k}" onclick=\${ @go${k} = @go${k} + 1 }>w</button><button id="f${k}" onclick=ref${k}()>f</button>`).join("\n")}
<button id="clr" onclick=clear()>c</button><p id="o">\${@r}</p>
</program>`;
  await mount(src);
  const go = (id) => {
    document.querySelector("#clr").click();
    document.querySelector(id).click();
    return document.querySelector("#o").textContent;
  };
  return stmts.map((_, k) => ({ fn: go(`#f${k}`), when: go(`#w${k}`) }));
}

/** A `[label, statement, truth]` table, run as one page and asserted row by row. */
function tableTest(title, rows) {
  describe(title, () => {
    let answers = null;
    test("compiles and runs", async () => {
      answers = await runBoth(rows.map((r) => r[1]));
      expect(answers.length).toBe(rows.length);
    }, 60000);
    for (const [i, [label, , truth]] of rows.entries()) {
      test(`${label} — the \`when\` body answers as the function does, and both answer the truth`, () => {
        expect(answers).not.toBeNull();
        // The truth is asserted on BOTH, so "equally wrong" cannot read green.
        expect(answers[i].fn).toBe(truth);
        expect(answers[i].when).toBe(truth);
      });
    }
  });
}

// ---------------------------------------------------------------------------
// §0 — the lowering, called directly
// ---------------------------------------------------------------------------

describe("§0 the text lowering, called directly", () => {
  const MAPS = new Set(["m", "s"]);
  const SETS = new Set(["s"]);
  const low = (t) => lowerMapCellBracketReads(t, MAPS, SETS);

  test("a map method lowers to its §59 helper, receiver first", () => {
    expect(low(`_scrml_reactive_get("m").has("a")`)).toBe(`_scrml_map_has(_scrml_reactive_get("m"), "a")`);
    expect(low(`_scrml_reactive_get("m").getOr("a", "x")`)).toBe(`_scrml_map_get_or(_scrml_reactive_get("m"), "a", "x")`);
    expect(low(`_scrml_reactive_get("m").sortedBy("k")`)).toBe(`_scrml_map_sorted_by(_scrml_reactive_get("m"), "k")`);
  });

  test("`.size` is a MEMBER, and lowers as one", () => {
    expect(low(`_scrml_reactive_get("m").size`)).toBe(`_scrml_map_size(_scrml_reactive_get("m"))`);
  });

  test("a set receiver takes the set-NATIVE vocabulary, and the SHARED surface via the map table", () => {
    expect(low(`_scrml_reactive_get("s").add("a")`)).toBe(`_scrml_map_insert(_scrml_reactive_get("s"), "a", true)`);
    expect(low(`_scrml_reactive_get("s").elements()`)).toBe(`_scrml_map_keys(_scrml_reactive_get("s"))`);
    expect(low(`_scrml_reactive_get("s").has("a")`)).toBe(`_scrml_map_has(_scrml_reactive_get("s"), "a")`);
  });

  test("the set algebra delegates to `scrml:data` and rebuilds a set", () => {
    expect(low(`_scrml_reactive_get("s").union(_scrml_reactive_get("s"))`)).toBe(
      `_scrml_map_from_entries(_scrml_stdlib.data.union(_scrml_map_keys(_scrml_reactive_get("s")), ` +
      `_scrml_map_keys(_scrml_reactive_get("s"))).map(function(_e) { return [_e, true]; }), false)`,
    );
  });

  test("a read nested in a method ARGUMENT lowers too", () => {
    expect(low(`_scrml_reactive_get("m").has(_scrml_reactive_get("m")["k"])`))
      .toBe(`_scrml_map_has(_scrml_reactive_get("m"), _scrml_map_get(_scrml_reactive_get("m"), "k"))`);
  });

  test("two accesses in one expression both lower", () => {
    expect(low(`_scrml_reactive_get("m").has("a") && _scrml_reactive_get("m").size > 0`))
      .toBe(`_scrml_map_has(_scrml_reactive_get("m"), "a") && _scrml_map_size(_scrml_reactive_get("m")) > 0`);
  });

  test("a `)` inside a string argument is not a call boundary", () => {
    expect(low(`_scrml_reactive_get("m").has("a)b")`)).toBe(`_scrml_map_has(_scrml_reactive_get("m"), "a)b")`);
  });

  test("what the pass leaves ALONE", () => {
    const untouched = [
      // Not a registered cell.
      `_scrml_reactive_get("other").has("a")`,
      // Not in the §59 surface — falls through to ordinary member-call emission.
      `_scrml_reactive_get("m").frobnicate("a")`,
      // A WRITE TARGET spine is never rewritten (§59.7 is refused upstream, not here).
      `_scrml_reactive_get("m").size = 3`,
      // An optional member would lose its short-circuit as a call.
      `_scrml_reactive_get("m")?.has("a")`,
      // Text that does not parse is returned UNCHANGED — never a new refusal.
      `if (@x {{{ broken`,
    ];
    for (const t of untouched) expect(low(t)).toBe(t);
  });

  test("an empty / absent registry makes the pass inert", () => {
    const t = `_scrml_reactive_get("m").has("a")`;
    expect(lowerMapCellBracketReads(t, null)).toBe(t);
    expect(lowerMapCellBracketReads(t, new Set())).toBe(t);
    // No SET registry → the set-native spellings are not set-native here, and `.add` is not in the
    // map surface either, so it stays raw (what a `function` body with no set names also does).
    expect(lowerMapCellBracketReads(`_scrml_reactive_get("s").add("a")`, new Set(["s"]))).toBe(`_scrml_reactive_get("s").add("a")`);
  });
});

// ---------------------------------------------------------------------------
// §1 — the gap's own table
// ---------------------------------------------------------------------------

tableTest("§1 the reported table: a `when` body decides as a function does", [
  ["has", `if (!@bans.has("u1")) { @r = "NO-BAN" } else { @r = "BANNED" }`, "BANNED"],
  // ⚡ The headline: `.size` did not throw, it ANSWERED — "NONE" where the truth is "SOME".
  ["size", `if (@bans.size > 0) { @r = "SOME" } else { @r = "NONE" }`, "SOME"],
  ["getOr", `if (@bans.getOr("u1", "x") == "spam") { @r = "SPAM" } else { @r = "OTHER" }`, "SPAM"],
  ["set .has", `if (@tags.has("x")) { @r = "HAS" } else { @r = "NOPE" }`, "NOPE"],
  ["insert then .size", `@bans = ["u1": "spam"]\n   @bans = @bans.insert("u2", "y")\n   if (@bans.size == 2) { @r = "TWO" } else { @r = "NOT2" }`, "TWO"],
  ["keys in a for-of", `@bans = ["u1": "spam"]\n   for (let k of @bans.keys()) { @r = k }`, "u1"],
]);

// ---------------------------------------------------------------------------
// §2 — the CLASS, not the instance
// ---------------------------------------------------------------------------

tableTest("§2 every §59 map method and `.size`", [
  ["get", `if (@bans.get("u1") == "spam") { @r = "G" } else { @r = "NG" }`, "G"],
  ["has", `if (@bans.has("u1")) { @r = "H" } else { @r = "NH" }`, "H"],
  ["getOr (miss)", `if (@bans.getOr("zz", "fb") == "fb") { @r = "FB" } else { @r = "NFB" }`, "FB"],
  ["insert", `@bans = ["u1": "spam"]\n   @bans = @bans.insert("u2", "y")\n   if (@bans.getOr("u2", "?") == "y") { @r = "I" } else { @r = "NI" }`, "I"],
  ["remove", `@bans = ["u1": "spam"]\n   @bans = @bans.remove("u1")\n   if (@bans.size == 0) { @r = "RM" } else { @r = "NRM" }`, "RM"],
  ["update", `@bans = ["u1": "spam"]\n   @bans = @bans.update("u1", (v) => v + "!")\n   if (@bans.getOr("u1", "?") == "spam!") { @r = "UP" } else { @r = "NUP" }`, "UP"],
  ["insertAll", `@bans = ["u1": "spam"]\n   @bans = @bans.insertAll(["z": "zz"])\n   if (@bans.size == 2) { @r = "IA" } else { @r = "NIA" }`, "IA"],
  ["keys", `@bans = ["u1": "spam"]\n   for (let k of @bans.keys()) { @r = "K:" + k }`, "K:u1"],
  ["values", `@bans = ["u1": "spam"]\n   for (let v of @bans.values()) { @r = "V:" + v }`, "V:spam"],
  ["entries", `@bans = ["u1": "spam"]\n   for (let e of @bans.entries()) { @r = "E" }`, "E"],
  ["sorted", `@bans = ["u1": "spam"]\n   if (@bans.sorted().length == 1) { @r = "S" } else { @r = "NS" }`, "S"],
  ["size", `if (@bans.size == 1) { @r = "SZ" } else { @r = "NSZ" }`, "SZ"],
  ["size in a const decl", `const n = @bans.size\n   if (n == 1) { @r = "CN" } else { @r = "NCN" }`, "CN"],
]);

tableTest("§2.12 the §59.12 set vocabulary", [
  ["has (shared)", `@tags = [:]\n   @tags = @tags.add("t1")\n   if (@tags.has("t1")) { @r = "H" } else { @r = "NH" }`, "H"],
  ["size (shared)", `@tags = [:]\n   @tags = @tags.add("t1")\n   if (@tags.size == 1) { @r = "SZ" } else { @r = "NSZ" }`, "SZ"],
  ["add", `@tags = [:]\n   @tags = @tags.add("t1")\n   @tags = @tags.add("x")\n   if (@tags.has("x") && @tags.size == 2) { @r = "ADD" } else { @r = "NADD" }`, "ADD"],
  ["remove (shared)", `@tags = [:]\n   @tags = @tags.add("t1")\n   @tags = @tags.remove("t1")\n   if (@tags.size == 0) { @r = "RM" } else { @r = "NRM" }`, "RM"],
  ["elements", `@tags = [:]\n   @tags = @tags.add("t1")\n   for (let e of @tags.elements()) { @r = "E:" + e }`, "E:t1"],
  ["union", `@tags = [:]\n   @tags = @tags.add("t1")\n   @more = [:]\n   @more = @more.add("x")\n   @tags = @tags.union(@more)\n   if (@tags.size == 2) { @r = "U" } else { @r = "NU" }`, "U"],
  ["intersect", `@tags = [:]\n   @tags = @tags.add("t1")\n   @more = [:]\n   @more = @more.add("x")\n   @tags = @tags.add("x")\n   @tags = @tags.intersect(@more)\n   if (@tags.size == 1 && @tags.has("x")) { @r = "IX" } else { @r = "NIX" }`, "IX"],
  ["difference", `@tags = [:]\n   @tags = @tags.add("t1")\n   @more = [:]\n   @more = @more.add("x")\n   @tags = @tags.add("x")\n   @tags = @tags.difference(@more)\n   if (@tags.size == 1 && @tags.has("t1")) { @r = "DF" } else { @r = "NDF" }`, "DF"],
]);

tableTest("§2.6 a method nested in another lowering", [
  // The equality lowering wraps its operands; the method inside must still be lowered.
  ["under `==`", `if (@bans.getOr("u1", "x") == "spam") { @r = "EQ" } else { @r = "NEQ" }`, "EQ"],
  ["under `is not`", `if (@bans.getOr("zz", not) is not) { @r = "ABSENT" } else { @r = "PRESENT" }`, "ABSENT"],
  ["under `!`", `if (!@bans.has("zz")) { @r = "NOTHAS" } else { @r = "HAS" }`, "NOTHAS"],
  ["chained off the result", `if (@bans.keys().length == 1) { @r = "CH" } else { @r = "NCH" }`, "CH"],
  ["a read inside a method argument", `if (@bans.has("u1") && @bans["u1"] == "spam") { @r = "BOTH" } else { @r = "NBOTH" }`, "BOTH"],
]);

// ---------------------------------------------------------------------------
// §3 — every text path
// ---------------------------------------------------------------------------

describe("§3 every text path that reaches the pass", () => {
  const PAGE = `<program>
${DECLS}
<r> = ""
\${
 function clear() { @r = "" }
}
<button id="blk" onclick=\${ if (@bans.has("u1")) { @r = "BLK-Y" } else { @r = "BLK-N" } }>b</button>
<button id="arrow" onclick=\${ (e) => { if (@bans.has("u1")) { @r = "ARR-Y" } else { @r = "ARR-N" } } }>a</button>
<button id="sz" onclick=\${ if (@bans.size > 0) { @r = "SZ-Y" } else { @r = "SZ-N" } }>s</button>
<each in=@rows as u>
  <p class="row" if=@bans.has(u)>HIT:\${u}</p>
  <span class="rowtext">T:\${@bans.getOr(u, "none")}:\${@bans.size}</span>
</each>
<button id="clr" onclick=clear()>c</button><p id="o">\${@r}</p>
</program>`;

  let js = null;
  test("the page MOUNTS — an each-row `if=` throw is not inside a subscriber, so it killed the boot", async () => {
    ({ js } = await mount(PAGE));
    expect(document.querySelector("#o")).not.toBeNull();
  }, 60000);

  const click = (id) => {
    document.querySelector("#clr").click();
    document.querySelector(id).click();
    return document.querySelector("#o").textContent;
  };

  test("a BLOCK event-handler body", () => { expect(click("#blk")).toBe("BLK-Y"); });
  test("an ARROW event-handler body (emitEscapeHatch)", () => { expect(click("#arrow")).toBe("ARR-Y"); });
  test("`.size` in a handler body", () => { expect(click("#sz")).toBe("SZ-Y"); });

  test("an `<each>` row `if=` gate", () => {
    expect([...document.querySelectorAll(".row")].map((e) => e.textContent)).toEqual(["HIT:u1"]);
  });

  test("an `<each>` row's interpolated TEXT — a method and `.size`", () => {
    expect([...document.querySelectorAll(".rowtext")].map((e) => e.textContent)).toEqual(["T:spam:1", "T:none:1"]);
  });

  test("the each row's emitted gate is the HELPER, not a raw call", () => {
    expect(js).toContain(`_scrml_map_has(_scrml_cs_reactive_get("bans"), u)`);
    expect(js).not.toContain(`_scrml_cs_reactive_get("bans").has(u)`);
  });
});

// ---------------------------------------------------------------------------
// §3.5 — the two MARKUP-ATTRIBUTE text positions the §59 lowering never reached
// ---------------------------------------------------------------------------

describe("§3.5 the markup-attribute text positions", () => {
  // Found by enumerating the class rather than the reported rows, and NOT in the dispatch brief's
  // list. Both were raw for the METHOD surface AND for the bracket READ — i.e. the residual of
  // g-impl1-map-bracket-read-raw-outside-functions-s491 in these two positions:
  //   - a quoted attribute TEMPLATE (`title="n=${@m.size}"`) never met any §59 lowering;
  //   - an UNPARENTHESIZED `class:` directive took the call-ref route, while the PARENTHESIZED
  //     spelling of the SAME directive took the structured route and lowered — two spellings of one
  //     directive disagreeing.
  const PAGE = `<program>
${DECLS}
<p id="gate" if=@bans.has("u1")>GATED</p>
<p id="show" show="@bans.size > 0">SHOWN</p>
<p id="cls" class:hit=@bans.has("u1")>CLS</p>
<p id="clsparen" class:hit=(@bans.has("u1"))>CLSP</p>
<p id="txt" title="n=\${@bans.size}">TXT:\${@bans.getOr("u1", "none")}:\${@bans.size}:\${@bans["u1"]}</p>
</program>`;

  let js = null;
  test("compiles and mounts", async () => {
    ({ js } = await mount(PAGE));
    expect(document.querySelector("#txt")).not.toBeNull();
  }, 60000);

  test("no RAW map-cell access survives anywhere in the output", () => {
    expect(js).not.toMatch(/_scrml_cs_reactive_get\("bans"\)\s*(?:\.\w|\[)/);
  });

  test("an `if=` gate on a method", () => { expect(document.querySelector("#gate")).not.toBeNull(); });
  test("a `show=` gate on `.size`", () => { expect(document.querySelector("#show").style.display).not.toBe("none"); });
  test("a `class:` directive on a method — BOTH spellings agree", () => {
    expect(document.querySelector("#cls").className).toBe("hit");
    expect(document.querySelector("#clsparen").className).toBe("hit");
  });
  test("a quoted attribute TEMPLATE reads `.size`", () => {
    expect(document.querySelector("#txt").getAttribute("title")).toBe("n=1");
  });
  test("interpolated row text: a method, `.size` and a bracket READ", () => {
    expect(document.querySelector("#txt").textContent).toBe("TXT:spam:1:spam");
  });
});

// ---------------------------------------------------------------------------
// §4 — the emitted text: assert the method RUNS
// ---------------------------------------------------------------------------

describe("§4 the emitted text — the method is LOWERED, not short-circuited past", () => {
  // ⚡ The short-circuit trap: `@m["zz"] is not && !@bans.has("u1")` answers `false` at the FIRST
  // operand, so `.has` never runs and any answer-only assertion reads green on the defect. The
  // emission is the only honest witness for a case like this.
  const SURFACE = [
    ["get", `@bans.get("u1")`, "_scrml_map_get("],
    ["has", `@bans.has("u1")`, "_scrml_map_has("],
    ["getOr", `@bans.getOr("u1", "x")`, "_scrml_map_get_or("],
    ["insert", `@bans.insert("a", "b")`, "_scrml_map_insert("],
    ["remove", `@bans.remove("u1")`, "_scrml_map_remove("],
    ["update", `@bans.update("u1", (v) => v)`, "_scrml_map_update("],
    // A map LITERAL argument in a text statement is refused PRE-EXISTING and unchanged by this fix
    // (`const v = @m.insertAll(["z": "zz"])` → E-CODEGEN-INVALID-LOGIC, identical on base) — a LOUD
    // refusal, not a silent wrong, and pinned in §6. A map-cell argument exercises the lowering.
    ["insertAll", `@bans.insertAll(@other)`, "_scrml_map_insert_all("],
    ["keys", `@bans.keys()`, "_scrml_map_keys("],
    ["values", `@bans.values()`, "_scrml_map_values("],
    ["entries", `@bans.entries()`, "_scrml_map_entries("],
    ["sorted", `@bans.sorted()`, "_scrml_map_sorted("],
    ["sortedBy", `@bans.sortedBy("k")`, "_scrml_map_sorted_by("],
    ["size", `@bans.size`, "_scrml_map_size("],
    ["set add", `@tags.add("x")`, "_scrml_map_insert("],
    ["set elements", `@tags.elements()`, "_scrml_map_keys("],
    ["set union", `@tags.union(@more)`, "_scrml_stdlib.data.union("],
    ["set intersect", `@tags.intersect(@more)`, "_scrml_stdlib.data.intersection("],
    ["set difference", `@tags.difference(@more)`, "_scrml_stdlib.data.difference("],
  ];

  let whenBody = null;
  test("compiles", async () => {
    // A `const` declaration is a plain TEXT-path statement (not a bare `@cell = expr`, which takes
    // the structured route), so every one of these reaches the pass under test.
    const stmts = SURFACE.map(([, expr], k) => `const _v${k} = ${expr}`);
    const src = `<program>
${DECLS}
<r> = ""
<go> = 0
\${ when @go changes {
${stmts.map((s) => `   ${s}`).join("\n")}
} }
<p id="o">\${@r}</p>
</program>`;
    const { js } = await mount(src);
    const i = js.indexOf("_scrml_when_changes");
    expect(i).toBeGreaterThan(-1);
    whenBody = js.slice(i);
  }, 60000);

  for (const [label, expr, helper] of SURFACE) {
    test(`${label} is lowered in the \`when\` body`, () => {
      expect(whenBody).toContain(helper);
      // And the RAW access on the map's internal representation is gone: `@bans.has(` would have
      // emitted `_scrml_cs_reactive_get("bans").has`, the exact text that threw.
      const [, cell, member] = /^@(\w+)\.(\w+)/.exec(expr);
      expect(whenBody).not.toContain(`_scrml_cs_reactive_get("${cell}").${member}`);
    });
  }

  test("no raw map-cell member access survives in the `when` body at all", () => {
    expect(whenBody).not.toMatch(/_scrml_cs_reactive_get\("(?:bans|tags|more|other)"\)\s*\./);
  });
});

// ---------------------------------------------------------------------------
// §5 — controls: a non-map receiver is untouched
// ---------------------------------------------------------------------------

tableTest("§5 a receiver the registry does not name is UNTOUCHED", [
  // `.keys` / `.values` / `.entries` collide EXACTLY with the §59 surface, so an array cell is the
  // strongest control there is: mis-routing one to `_scrml_map_*` would break it loudly.
  ["array .keys()", `for (let i of @rows.keys()) { @r = "K" + i }`, "K1"],
  ["array .values()", `for (let v of @rows.values()) { @r = "V" + v }`, "Vu2"],
  ["array .entries()", `for (let e of @rows.entries()) { @r = "E" + e[0] }`, "E1"],
  ["array .includes()", `if (@rows.includes("u1")) { @r = "INC" } else { @r = "NINC" }`, "INC"],
  ["array .length", `if (@rows.length == 2) { @r = "LEN" } else { @r = "NLEN" }`, "LEN"],
  ["array .indexOf()", `if (@rows.indexOf("u2") == 1) { @r = "IDX" } else { @r = "NIDX" }`, "IDX"],
]);

// ---------------------------------------------------------------------------
// §6 — write targets
// ---------------------------------------------------------------------------

describe("§6 a WRITE TARGET is never lowered, and the §59.7 refusal is unchanged", () => {
  function compileOnly(src) {
    const dir = resolve(tmpdir(), `scrml-s494-w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
    mkdirSync(dir, { recursive: true });
    try {
      writeFileSync(resolve(dir, "app.scrml"), src);
      const r = compileScrml({ inputFiles: [resolve(dir, "app.scrml")], write: true, outputDir: resolve(dir, "out"), log: () => {} });
      let js = "";
      try { js = readFileSync(resolve(dir, "out", "app.client.js"), "utf8"); } catch { /* refused */ }
      return { codes: (r.errors ?? []).map((e) => e.code), js };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("§59.7 — `@m[k] = v` in a function body still refuses with E-MAP-BRACKET-WRITE", () => {
    const { codes } = compileOnly(`<program>
${DECLS}
\${
 function f() { @bans["k"] = "v" }
}
<button id="b" onclick=f()>b</button>
</program>`);
    expect(codes).toContain("E-MAP-BRACKET-WRITE");
  });

  test("a bracket write in a `when` body is still refused", () => {
    const { codes } = compileOnly(`<program>
${DECLS}
<go> = 0
\${ when @go changes { @bans["k"] = "v" } }
</program>`);
    expect(codes.length).toBeGreaterThan(0);
  });

  test("a target spine inside an `if` keeps its RAW bytes — the pass never wraps a target", () => {
    // PRE-EXISTING and unchanged by this fix: this form escapes the §59.7 refusal (filed as
    // g-impl1-map-bracket-write-in-nested-text-statement-unrefused-s495). What is pinned HERE is
    // only that the lowering pass leaves the target alone — wrapping it would be a new refusal or
    // broken output.
    const { js } = compileOnly(`<program>
${DECLS}
<r> = ""
<go> = 0
\${ when @go changes { if (@r == "") { @bans["k"] = "v" } } }
<p id="o">\${@r}</p>
</program>`);
    expect(js).toContain(`_scrml_cs_reactive_get("bans")["k"] = "v"`);
    expect(js).not.toContain(`_scrml_map_get(_scrml_cs_reactive_get("bans"), "k") = "v"`);
  });

  test("`delete @m.size` keeps its RAW bytes — `.size` on a target spine is not lowered", () => {
    const { js } = compileOnly(`<program>
${DECLS}
<r> = ""
<go> = 0
\${ when @go changes { if (@r == "") { delete @bans.size } } }
<p id="o">\${@r}</p>
</program>`);
    expect(js).toContain(`delete _scrml_cs_reactive_get("bans").size`);
  });
});

// ---------------------------------------------------------------------------
// §7 — pins for what BOTH paths leave raw
// ---------------------------------------------------------------------------

describe("§7 the shapes BOTH paths leave raw, pinned so a future fix moves the two TOGETHER", () => {
  // MEASURED on both paths: a receiver that is not a direct cell ident is not lowered in a
  // `function` body either (`emit-expr.ts mapCellBareName` requires an ident), so the text path
  // mirrors it. That is a separate, path-INDEPENDENT gap:
  // g-impl1-map-method-on-non-ident-receiver-raw-both-paths-s495. If a later fix lowers these,
  // BOTH emissions below change together — which is what this pin is for.
  let js = null;
  test("compiles", async () => {
    const src = `<program>
<nest>: [string: [string: string]] = ["a": ["b": "bb"]]
<r> = ""
<go> = 0
\${
 function f() { if (@nest["a"].has("b")) { @r = "Y" } else { @r = "N" } }
}
\${ when @go changes { if (@nest["a"].has("b")) { @r = "Y" } else { @r = "N" } } }
<button id="b" onclick=f()>b</button><p id="o">\${@r}</p>
</program>`;
    ({ js } = await mount(src));
    expect(js).not.toBeNull();
  }, 60000);

  test("a NESTED receiver emits identically on both paths", () => {
    const sites = [...js.matchAll(/_scrml_map_get\(_scrml_cs_reactive_get\("nest"\), "a"\)\.has\("b"\)/g)];
    // Once in the function body (structured) and once in the `when` body (text).
    expect(sites.length).toBe(2);
  });
});
