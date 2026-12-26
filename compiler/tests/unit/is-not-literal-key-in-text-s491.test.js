/**
 * is-not-literal-key-in-text-s491.test.js — g-impl1-when-body-is-not-literal-key-null-only-s491.
 *
 * SPEC §42.8: "The `is not` operator SHALL compile to `(x === null || x === undefined)`"; §42.2.4:
 * "`expr is not` and `expr is given` … SHALL be valid for any expression `expr`, including … array
 * access".
 *
 * The bug: an `if` in a `when … changes` body is lowered as text, one code segment at a time. A
 * string key ends a segment, so `@m["k"] is not` lost its operand and became `=== null`: a missing
 * key (`undefined`) read as present, and `if (!(@bans["u"] is not))` was true for a user with no
 * entry. The same lowering serves `on mount`, handler ternaries, rows and library exports.
 *
 * What the lowering cannot answer it leaves alone: `is given` with a literal key stays refused.
 *
 *   §1 executed page — the same condition in a `when` body and in a function, against the truth
 *   §2 the text lowering, evaluated
 *   §3 typed maps and sets: this path has no types, and a raw `map["k"]` is always undefined
 *   §4 seeded differential — generated conditions against a JavaScript oracle
 *   §5 operand bases: `<#id>`, a template, an object literal
 *   §6 the statement around the condition: `; else`, writes, cost
 */
import { describe, test, expect, afterAll } from "bun:test";
import { resolve } from "path";
import { tmpdir } from "os";
import { writeFileSync, readFileSync, rmSync, mkdirSync } from "fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { compileScrml } from "../../src/api.js";
import { SCRML_RUNTIME } from "../../src/runtime-template.js";
import { rewriteExpr, rewriteServerExpr, rewriteNotKeyword } from "../../src/codegen/rewrite.ts";

afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

const CELL = `{ n: not, f: false, z: 0, e: "", p: 1, "a]": 2, "a[": not, "a//b": 3 }`;
const VALUE = { n: null, f: false, z: 0, e: "", p: 1, "a]": 2, "a[": null, "a//b": 3 };

/** Compile a page whose statements each run once in a function and once in a `when` body. */
async function runBoth(stmts, { decls = "", seed = "" } = {}) {
  const src = `<program>
<m> = ${CELL}
<r> = ""
${decls}
\${
 function seed() { ${seed} }
${stmts.map((b, k) => ` function ref${k}() { ${b} }`).join("\n")}
 function clear() { @r = "" }
}
${stmts.map((b, k) => `<go${k}> = 0
\${ when @go${k} changes { ${b} } }
<button id="w${k}" onclick=\${ @go${k} = @go${k} + 1 }>w</button><button id="f${k}" onclick=ref${k}()>f</button>`).join("\n")}
<button id="seed" onclick=seed()>s</button><button id="clr" onclick=clear()>c</button><p id="o">\${@r}</p>
</program>`;
  await runPage(src);
  document.querySelector("#seed").click();
  const go = (id) => {
    document.querySelector("#clr").click();
    document.querySelector(id).click();
    return document.querySelector("#o").textContent;
  };
  return stmts.map((_, k) => ({ fn: go(`#f${k}`), when: go(`#w${k}`) }));
}

/** Compile and mount one page, click `#b` when it has one, and return the text of `#o`. */
async function runPage(src) {
  const dir = resolve(tmpdir(), `scrml-s491-isnot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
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
    document.querySelector("#b")?.click();
    return document.querySelector("#o").textContent;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const branch = (c) => `if (${c}) { @r = "T" } else { @r = "F" }`;

describe("§1 a `when` body decides absence as a function does", () => {
  test("missing, null, false, 0, \"\", present — `is not` and the negated access check", async () => {
    const keys = ["missing", ...Object.keys(VALUE)];
    const conds = keys.flatMap((k) => [
      [`@m["${k}"] is not`, VALUE[k] == null],
      [`!(@m["${k}"] is not)`, VALUE[k] != null],
    ]);
    const got = await runBoth(conds.map(([c]) => branch(c)));
    conds.forEach(([c, truth], i) => {
      const want = truth ? "T" : "F";
      // `"a["` in a FUNCTION is its own open defect (g-is-predicate-bracket-in-key-text-s491).
      expect({ c, ...got[i] }).toEqual({ c, fn: c.includes('"a["') ? got[i].fn : want, when: want });
    });
  });

  test("every statement position of the body", async () => {
    const C = `@m["missing"] is not`;
    const got = await runBoth([
      `if (@m["p"] is not) { @r = "x" } else if (${C}) { @r = "T" } else { @r = "F" }`,
      `for (let j of [1]) { ${branch(C)} }`,
      `if (!(@m["p"] is not)) { ${branch(C)} }`,
      `let w = 0; while (${C} && w < 1) { w = w + 1; @r = "T" }`,
      `@r = (${C}) ? "T" : "F"`,
      `${branch(`!(@m["p"] is not) && ${C} && @m["n"] is not || @m["f"] is not`)}`,
    ]);
    for (const g of got) expect(g).toEqual({ fn: "T", when: "T" });
  });
});

/** Evaluate emitted text with `m` / `o` in scope. */
const SCOPE = { o: { ...VALUE, s: { p: 1, "a]": null } }, x: null, i: "p", f: (k) => VALUE[k], g: () => VALUE };
const run = (js) => new Function("_scrml_reactive_get", "_scrml_map_get", ...Object.keys(SCOPE), `return (${js});`)(() => VALUE, null, ...Object.values(SCOPE));

const SHAPES = [
  [`@m["gone"] is not`, true],
  [`@m['gone'] is not`, true],
  ["@m[`gone`] is not", true],
  ["@m[`${i}`] is not", false],
  ["@m[`${x is not ? \"gone\" : \"p\"}`] is not", true],
  [`@m["p" + "q"] is not`, true],
  [`@m["a["] is not`, true],
  [`@m["a]"] is not`, false],
  [`@m["a//b"] is not`, false],
  [`@m["x is not"] is not`, true],
  [`f("gone") is not`, true],
  [`f("p") is given`, true],
  [`g("z")["gone"] is not`, true],
  [`o["s"]["a]"] is not`, true],
  [`(o["gone"] ?? o["p"]) is not`, false],
  [`o["gone"] is not && !(o["p"] is not) && o[i] is given`, true],
  [`o[o["n"] is not ? "gone" : "p"] is not`, true],
  [`o[o[o[o["gone"]]]] is not`, true],
  [`/zz/.exec("a") is not`, true],
];

describe("§2 the text lowering", () => {
  for (const [src, want] of SHAPES) {
    test(src, () => { expect(run(rewriteExpr(src))).toBe(want); });
  }
  test("white space or a comment before `is`", () => {
    expect(run(rewriteExpr("o.gone  is not"))).toBe(true);
    expect(run(rewriteExpr("o.gone\n is not"))).toBe(true);
    expect(run(rewriteExpr("o.gone /* \"c */ is not"))).toBe(true);
  });
  test("`is given` / `is some` with a literal key is left as it was (refused)", () => {
    for (const s of [`o["k"] is given`, `o["k"] is some`]) expect(rewriteNotKeyword(s)).toBe(s);
  });
  test("an operand whose extent is not ruled, or an optional link, is left as it was", () => {
    for (const s of [`n + o["k"] is not`, `typeof o["k"] is not`, `o?.["k"] is not`]) expect(rewriteNotKeyword(s)).toBe(s.replace("is not", "is null"));
  });
  test("the server pipeline", () => {
    expect(run(rewriteServerExpr(`o["gone"] is not`))).toBe(true);
    expect(run(rewriteServerExpr(`!(o["gone"] is not)`))).toBe(false);
  });
  test("the operand is read once (§42.2.4)", () => {
    let n = 0;
    const js = rewriteExpr(`h("k") is given`);
    expect(new Function("h", `return ${js}`)(() => { n++; return 1; })).toBe(true);
    expect(n).toBe(1);
  });
  test("literals and comments are not touched", () => {
    for (const s of [`"x is not"`, "`k is not`", `f(/a is not/)`, `1 // o["k"] is not`]) expect(rewriteNotKeyword(s)).toBe(s);
  });
  test("an operand the segment pass read before keeps its text", () => {
    expect(rewriteNotKeyword("a.b is not")).toBe("(a.b === null || a.b === undefined)");
    expect(rewriteNotKeyword(`("L") is some`)).toBe(`("L" !== null && "L" !== undefined)`);
  });
  test("the lowering's own `null` is not reported as the author's (E-SYNTAX-010)", () => {
    const errors = [];
    rewriteNotKeyword(`o["k"] is not`, errors);
    expect(errors).toEqual([]);
    rewriteNotKeyword(`o["k"] is not || x == null`, errors);
    expect(errors.map((e) => e.code)).toEqual(["E-SYNTAX-010"]);
  });
});

const MAPS = {
  decls: `<bans>: [string: string] = ["u1": "spam"]
<nest>: [string: [string: int]] = ["a": ["b": 1]]
<st> = { bans: ["u1": "spam"] }
<tags>: set[string] = [:]
<u> = "u1"`,
  seed: `@tags = @tags.add("u1")`,
};

describe("§3 a typed map is read through its own lookup", () => {
  test("a ban check in a `when` body: a listed key is present, an unlisted one absent", async () => {
    const conds = [
      [`@bans["u1"] is not`, false], [`@bans["zz"] is not`, true], [`@bans["u" + 1] is not`, false],
      [`@nest["a"]["b"] is not`, false], [`@nest["a"]["c"] is not`, true],
      [`(@bans["u1"] ?? @m["zz"]) is not`, false], [`@m[@bans["u1"] ?? "p"] is not`, true],
      [`@tags["u1"] is not`, false], [`@tags["zz"] is not`, true],
      // The test beside it: with `@m["zz"] is not` answering, these reads run too.
      [`@m["zz"] is not && !@bans["u1"]`, false],
      [`@m["zz"] is not && @bans["u1"] == "spam"`, true],
      [`@m["zz"] is not && @bans[@u] is not`, false],
      [`@m["zz"] is not && @bans[@u] is given`, true],
      // `.has` / `.size` are not lowered in this text: the statement keeps its old answer.
      [`@m["zz"] is not && !@bans.has("u1")`, false],
      [`@m["zz"] is not && @bans.size == 0`, false],
    ];
    const got = await runBoth(conds.map(([c]) => branch(c)), MAPS);
    conds.forEach(([c, truth], i) => {
      const want = truth ? "T" : "F";
      expect({ c, ...got[i] }).toEqual({ c, fn: want, when: want });
    });
  });

  test("a map in a struct field, a returned map, a local, an `.insert`ed map, a nested `if`", async () => {
    const got = await runBoth([
      branch(`@st.bans["u1"] is not`), branch(`@st["bans"]["u1"] is not`), branch(`@st["bans"]["zz"] is not`),
      branch(`mk()["u1"] is not`),
      `const b = @bans; ${branch(`b["u1"] is not`)}`,
      `if (@m["zz"] is not) { if (!@bans["u1"]) { @r = "T" } else { @r = "F" } }`,
      branch(`@bans["u2"] is not`),
    ], { decls: MAPS.decls + `\n\${ function mk() -> [string: string] { return ["u1": "spam"] } }`, seed: `@bans = @bans.insert("u2", "x")` });
    expect(got.map((g) => g.when)).toEqual(["F", "F", "T", "F", "F", "F", "F"]);
  });

  test("`is given` on a map stays refused in a `when` body", async () => {
    await expect(runBoth([branch(`@bans["u1"] is given`)], MAPS)).rejects.toThrow("E-CODEGEN-INVALID-LOGIC");
  });

  test("clicked: `on mount`, a handler ternary and an `<each>` row", async () => {
    const page = (body) => runPage(`<program>\n<m> = ${CELL}\n<r> = "-"\n${MAPS.decls}\n${body}<p id="o">\${@r}</p>\n</program>`);
    const btn = (c) => `<button id="b" onclick=\${ @r = (${c}) ? "ALLOWED" : "DENIED" }>x</button>`;
    for (const [k, want] of [["u1", "DENIED"], ["zz", "ALLOWED"]]) {
      expect(await page(`on mount { if (@bans["${k}"] is not) { @r = "ALLOWED" } else { @r = "DENIED" } }\n`)).toBe(want);
      expect(await page(btn(`@bans["${k}"] is not`))).toBe(want);
    }
    const row = (c) => `<rows> = [{ id: 1, tag: "x" }]\n<ul><each in=@rows as row key=row.id><li if=(${c}) class="a">ADMIN</li></each></ul>`;
    const shown = (c) => page(row(c)).then(() => document.querySelectorAll("li.a").length);
    expect(await shown("!(`${row.tag}`.split(\":\")[1] is not)")).toBe(0);
    await expect(shown("!(`${row.tag}`.split(\":\")[1] is not) && @m[\"p\"] is given")).rejects.toThrow("E-");
  });
});

describe("§4 generated conditions", () => {
  test("300 seeded conditions agree with JavaScript", () => {
    let s = 491;
    const R = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
    const P = (a) => a[Math.floor(R() * a.length)];
    const KEYS = [...Object.keys(VALUE), "gone", "a(", "a)", "is not"];
    const lit = (k) => (R() < 0.8 ? JSON.stringify(k) : "`" + k + "`");
    // `«operand¦op»` marks one predicate: printed as scrml, or as the oracle's `A(operand)`.
    const operand = (d) => {
      const key = R() < 0.15 && d > 0 ? `(${pred(d - 1)}) ? "p" : "gone"` : R() < 0.1 ? "`${i}`" : lit(P(KEYS));
      return P([`o[${key}]`, `f(${key})`, `g("a[")[${key}]`, `(o[${key}])`, `(o[${key}] ?? o["p"])`, "o.gone", "x"]);
    };
    const pred = (d) => `«${operand(d)}¦is not»`;
    const cond = (d) => (d === 0 || R() < 0.4 ? pred(1) : P([`!(${cond(d - 1)})`, `${cond(d - 1)} && ${cond(d - 1)}`, `${cond(d - 1)} || ${cond(d - 1)}`]));
    for (let k = 0; k < 300; k++) {
      const c = cond(2);
      const src = c.replace(/[«»]/g, "").replace(/¦/g, " ");
      const want = run(c.replace(/«/g, "(((v) => v == null)(").replace(/¦is not»/g, "))"));
      expect({ src, got: run(rewriteExpr(src)) }).toEqual({ src, got: want });
    }
  });
});

describe("§5 the operand's base", () => {
  test("a template with `${}` is read whole", () => {
    expect(run(rewriteExpr("`${i}:x`.split(\":\")[1] is not"))).toBe(false);
    expect(run(rewriteExpr("`${i}`.split(\":\")[1] is not"))).toBe(true);
    expect(run(rewriteExpr("`a${o[\"p\"]}b${`${i}`}`[\"zz\"] is not"))).toBe(true);
  });
  test("an object literal is a base where an expression starts, else the text is left", () => {
    expect(run(rewriteExpr(`({ a: 1 }["b"] is not)`))).toBe(true);
    expect(run(rewriteExpr(`({ a: 1 }["a"] is not)`))).toBe(false);
    expect(rewriteNotKeyword(`{ a: 1 }["b"] is not`)).toBe(`{ a: 1 }["b"] is null`);
  });
  test("a string key under a request is read whole", () => {
    const out = rewriteNotKeyword(`<#r>.data["k"] is not`);
    expect(out).toStartWith("((__scrml_is_v) => __scrml_is_v === null || __scrml_is_v === undefined)(");
    expect(out).toEndWith(`(<#r>.data, ("k")))`);
  });
  test("the other shapes stay unread, so an unknown id is still dropped or refused", () => {
    expect(rewriteNotKeyword(`<#typo>.data is some`)).toBe(`<#typo>.(data !== null && data !== undefined)`);
  });
});

describe("§6 the statement around the condition", () => {
  test("a braceless `if … ; else …` keeps compiling", async () => {
    const got = await runBoth([`if (@m["zz"] is not) @r = "T"; else @r = "F"`, `if (@m["p"] is not) @r = "T"; else @r = "F"`]);
    expect(got.map((g) => g.when)).toEqual(["T", "F"]);
  });
  test("write targets and patterns keep their text", () => {
    for (const s of [`o["a"].b = 1`, `o["a"] += 1`, `o["l"].push(1)`, `const [a, b] = [1, 2]`, `for (const [k, v] of xs) { }`, `if (c) [1].map(f)`]) {
      expect(rewriteNotKeyword(`if (o["k"] is not) { ${s} }`)).toEndWith(`{ ${s} }`);
    }
  });
  test("linear: 4,000 tests in one text", () => {
    const text = (n) => `if (o["k"] is not) { x = 1 }\n`.repeat(n);
    rewriteNotKeyword(text(500));
    const time = (n) => { const s = text(n); const t0 = performance.now(); rewriteNotKeyword(s); return performance.now() - t0; };
    const small = Math.min(time(1000), time(1000), time(1000));
    expect(Math.min(time(4000), time(4000))).toBeLessThan(Math.max(small, 5) * 12); // quadratic: 16x
  });
});
