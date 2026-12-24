/**
 * g-impl1-regex-after-binary-operator-lexed-as-division-s469 — a `/` after a binary operator opens a
 * regex literal; it used to lex as division, and `"x" + /a,b/.source` compiled to
 * `"x" + / a , b /.source` (a different regex) with no diagnostic. The reverse: `i++ / 2` is
 * division, and used to lex as the start of a regex.
 *
 * §1 token streams   §2 division stays division   §3 markup characters are not operators
 * §4 a regex that ends an unterminated line        §5 values of the emitted code
 */

import { describe, test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { tokenizeLogic } from "../../src/tokenizer.ts";
import { compileScrml } from "../../src/api.js";

const regexes = (src, kids = []) => tokenizeLogic(src, 0, 1, 1, kids).filter((t) => t.kind === "REGEX").map((t) => t.text);

/** Compile a library of functions and run the emitted JS. */
function run(fns, expr) {
  const dir = mkdtempSync(join(tmpdir(), "regex-after-op-s491-"));
  try {
    const file = join(dir, "lib.scrml");
    writeFileSync(file, `\${\n${fns}\n}\n`);
    const r = compileScrml({ inputFiles: [file], outputDir: join(dir, "dist"), write: false, mode: "library", log: () => {} });
    expect(r.errors.filter((e) => /^E-/.test(e.code)).map((e) => e.message)).toEqual([]);
    const js = [...r.outputs.values()][0].libraryJs.replace(/^export \{[^}]*\};?$/gm, "").replace(/^export /gm, "");
    return new Function(`${js}\nreturn ${expr};`)();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("§1 a `/` after a binary operator opens a regex", () => {
  for (const op of ["+", "-", "*", "%", "/", "<", ">", "**", "<=", ">=", "<<", ">>", "==", "!=", "===", "&", "|", "^", "&&", "||", "??"]) {
    test(`n ${op} /a, b/g.lastIndex`, () => expect(regexes(`n ${op} /a, b/g.lastIndex`)).toEqual(["/a, b/g"]));
  }
  test("touching, unary, after a comment, on the next line", () => {
    expect(regexes(`"x" +/a, b/.source`)).toEqual(["/a, b/"]);
    expect(regexes(`-/a, b/.source.length`)).toEqual(["/a, b/"]);
    expect(regexes(`n - /* c / d */ /a, b/.source`)).toEqual(["/a, b/"]);
    expect(regexes(`n +\n  /a, b/.source`)).toEqual(["/a, b/"]);
  });
  test("the deprecated `->` arm arrow", () => expect(regexes(`"a" -> /a, "b/.source`)).toEqual([`/a, "b/`]));
});

describe("§2 division stays division", () => {
  for (const src of [
    "i++ / 2 / 3", "i-- / 2 / 3", "i++/2 + j--/4", "a / b / c", "(a + b) / c / d", "x[0] / c / d", "3 / c / d",
    "a > b / c / d", "a - b / c / d", "a * /* x */ b / c / d", "a < b / c && d > e / f",
  ]) test(src, () => expect(regexes(src)).toEqual([]));
  test("after `i++` and a line break the `/` starts a statement (SPEC §7.2.2 rule 3a)", () => {
    expect(regexes("i++\n/a b/.test(s)")).toEqual(["/a b/"]);
  });
  test("an escaped `\\/` inside a regex misread after a block `}` opens nothing", () => {
    expect(regexes(String.raw`if (s) { f() } /\/x\(/.test(s) ; const v = 2`)).not.toContain(String.raw`/x\(/`);
  });
  test("no closing `/` on the line: not a regex", () => expect(regexes("a - / b\n c / d")).toEqual([]));
});

describe("§3 markup characters are not operators", () => {
  for (const src of [
    "<li>a -</li> <li>b / c</li>", "<b>x</b> / <b>y</b>", `<a href="/x">/foo/bar</a>`, `<p class="c" >/foo/ x</p>`,
    "<span>Page - / </span>", "<br/> / <br/>",
    "< dt > Role < / > < dd > x < / >", "< b > x < / b > < i > y < / i >", "a - / < / span >",
  ]) test(src, () => expect(regexes(src)).toEqual([]));
  test("a candidate that runs over an embedded `${…}` is not a regex", () => {
    const src = "a - /x/${y}/z";
    const wide = "a - /x${y}/z";
    const kid = (s) => [{ type: "logic", raw: "${y}", span: { start: s.indexOf("$"), end: s.indexOf("}") + 1 }, children: [] }];
    expect(regexes(src, kid(src))).toEqual(["/x/"]);
    expect(regexes(wide, kid(wide))).toEqual([]);
  });
});

describe("§4 a bare regex that ends a line with no `;`", () => {
  const body = (end) => `export function f() {\n  const log = []\n  const t = "x" + /ab/g${end}\n  log.push("kept")\n  return log\n}`;
  test("the next statement is not deleted, with or without `;`", () => {
    expect(run(body(";"), "f()")).toEqual(["kept"]);
    expect(run(body(""), "f()")).toEqual(["kept"]);
  });
  test("inside `( … )` a line break ends nothing, so it is a regex", () => {
    expect(regexes(`f("x" + /a b/\n  , 1)`)).toEqual(["/a b/"]);
    expect(regexes(`f(1 < /a b/\n  && y)`)).toEqual(["/a b/"]);
  });
});

describe("§5 the emitted code computes the written regex", () => {
  test("arithmetic and comparison operands", () => {
    const src = `export function f(n) {
  return ["x" + /a,b/.source, n - /a.b/.source.length, n * /a.b/.source.length, n % /a.b/.source.length,
    n / /a.b/.source.length, n < /a.b/.source.length, n > /a.b/.source.length, -/a.b/.source.length];
}`;
    expect(run(src, "f(4)")).toEqual(["xa,b", 1, 12, 1, 4 / 3, false, true, -3]);
  });
  test("postfix update then division, twice on a line", () => {
    const src = `export function f(k) { let i = 6; let j = 8; const r = i++ / 2 + /it's/.source.length + j-- / k; return [r, i, j]; }`;
    expect(run(src, "f(4)")).toEqual([9, 7, 7]);
  });
});
