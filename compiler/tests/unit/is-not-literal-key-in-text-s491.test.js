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
 * entry. The same lowering serves handler blocks, engine hooks, server functions and libraries.
 * A key holding a bracket (`"a["`) broke the function path too: the placeholder went INTO the key.
 *
 *   §1 executed page — the same condition in a `when` body and in a function, against the truth
 *   §2 the text lowering, evaluated
 *   §3 the expression reader, evaluated
 *   §4 seeded differential — generated conditions against a JavaScript oracle
 */
import { describe, test, expect, afterAll } from "bun:test";
import { resolve } from "path";
import { tmpdir } from "os";
import { writeFileSync, readFileSync, rmSync, mkdirSync } from "fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { compileScrml } from "../../src/api.js";
import { SCRML_RUNTIME } from "../../src/runtime-template.js";
import { rewriteExpr, rewriteServerExpr, rewriteNotKeyword } from "../../src/codegen/rewrite.ts";
import { parseExprToNode } from "../../src/expression-parser.ts";
import { emitExpr } from "../../src/codegen/emit-expr.ts";

afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

const CELL = `{ n: not, f: false, z: 0, e: "", p: 1, "a]": 2, "a[": not, "a//b": 3 }`;
const VALUE = { n: null, f: false, z: 0, e: "", p: 1, "a]": 2, "a[": null, "a//b": 3 };

/** Compile a page whose statements each run once in a function and once in a `when` body. */
async function runBoth(stmts) {
  const dir = resolve(tmpdir(), `scrml-s491-isnot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  const src = `<program>
<m> = ${CELL}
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
    const go = (id) => {
      document.querySelector("#clr").click();
      document.querySelector(id).click();
      return document.querySelector("#o").textContent;
    };
    return stmts.map((_, k) => ({ fn: go(`#f${k}`), when: go(`#w${k}`) }));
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
      [`@m["${k}"] is given`, VALUE[k] != null],
    ]);
    const got = await runBoth(conds.map(([c]) => branch(c)));
    conds.forEach(([c, truth], i) => {
      const want = truth ? "T" : "F";
      expect({ c, ...got[i] }).toEqual({ c, fn: want, when: want });
    });
  });

  test("every statement position of the body", async () => {
    const C = `@m["missing"] is not`;
    const got = await runBoth([
      `if (@m["p"] is not) { @r = "x" } else if (${C}) { @r = "T" } else { @r = "F" }`,
      `for (let j of [1]) { ${branch(C)} }`,
      `if (@m["p"] is given) { ${branch(C)} }`,
      `let w = 0; while (${C} && w < 1) { w = w + 1; @r = "T" }`,
      `@r = (${C}) ? "T" : "F"`,
      `${branch(`@m["p"] is given && ${C} && !(@m["n"] is given) || @m["f"] is not`)}`,
    ]);
    for (const g of got) expect(g).toEqual({ fn: "T", when: "T" });
  });
});

/** Evaluate emitted text with `m` / `o` in scope. */
const SCOPE = { o: { ...VALUE, s: { p: 1, "a]": null } }, x: null, i: "p", f: (k) => VALUE[k], g: () => VALUE };
const run = (js) => new Function("_scrml_reactive_get", ...Object.keys(SCOPE), `return (${js});`)(() => VALUE, ...Object.values(SCOPE));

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
  [`o["s"]["a]"] is given`, false],
  [`f("gone") is not`, true],
  [`f("p") is given`, true],
  [`g("z")["gone"] is not`, true],
  [`(o["gone"] ?? o["p"]) is given`, true],
  [`o["gone"] is not && o["p"] is given && !(o["n"] is given)`, true],
  [`o[o["n"] is not ? "gone" : "p"] is not`, true],
  [`o[o[o[o["gone"]]]] is not`, true],
  [`o?.["gone"] is not`, true],
  [`o?.p is given`, true],
  [`o["gone"]?.q is not`, true],
  [`/zz/.exec("a") is not`, true],
  [`o["gone"] is not not`, false],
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

describe("§3 the expression reader", () => {
  for (const [src, want] of SHAPES) {
    test(src, () => { expect(run(emitExpr(parseExprToNode(src, "t.scrml", 0), { mode: "client" }))).toBe(want); });
  }
});

describe("§4 generated conditions", () => {
  test("300 seeded conditions agree with JavaScript on both paths", () => {
    let s = 491;
    const R = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
    const P = (a) => a[Math.floor(R() * a.length)];
    const KEYS = [...Object.keys(VALUE), "gone", "a(", "a)", "is not"];
    const lit = (k) => (R() < 0.8 ? JSON.stringify(k) : "`" + k + "`");
    // `«operand¦op»` marks one predicate: printed as scrml, or as the oracle's `A(operand)`.
    const operand = (d) => {
      const key = R() < 0.15 && d > 0 ? `(${pred(d - 1)}) ? "p" : "gone"` : R() < 0.1 ? "`${i}`" : lit(P(KEYS));
      return P([`o[${key}]`, `f(${key})`, `g("a[")[${key}]`, `(o[${key}])`, `o?.[${key}]`, `(o[${key}] ?? o["p"])`, "o.gone", "x"]);
    };
    const pred = (d) => `«${operand(d)}¦${P(["is not", "is given", "is some"])}»`;
    const cond = (d) => (d === 0 || R() < 0.4 ? pred(1) : P([`!(${cond(d - 1)})`, `${cond(d - 1)} && ${cond(d - 1)}`, `${cond(d - 1)} || ${cond(d - 1)}`]));
    for (let k = 0; k < 300; k++) {
      const c = cond(2);
      const src = c.replace(/[«»]/g, "").replace(/¦/g, " ");
      const want = run(c.replace(/«/g, "(((v) => v == null)(").replace(/¦is not»/g, "))").replace(/¦is (?:given|some)»/g, ") === false)"));
      expect({ src, got: run(rewriteExpr(src)) }).toEqual({ src, got: want });
      expect({ src, got: run(emitExpr(parseExprToNode(src, "t.scrml", 0), { mode: "client" })) }).toEqual({ src, got: want });
    }
  });
});

describe("§5 a `<#id>` base in the text lowering", () => {
  test("a string key under a request is read whole", () => {
    expect(rewriteNotKeyword(`<#r>.data["k"] is not`)).toBe(
      `((__scrml_is_v) => __scrml_is_v === null || __scrml_is_v === undefined)(<#r>.data["k"])`);
  });
  test("the other shapes stay unread, so an unknown id is still dropped or refused", () => {
    expect(rewriteNotKeyword(`<#typo>.data is some`)).toBe(`<#typo>.(data !== null && data !== undefined)`);
  });
});
