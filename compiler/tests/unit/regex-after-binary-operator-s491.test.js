/**
 * g-impl1-regex-after-binary-operator-lexed-as-division-s469 — a `/` after a binary operator opens a
 * regex literal; it used to lex as division, and `"x" + /a,b/.source` compiled to
 * `"x" + / a , b /.source` (a different regex) with no diagnostic. The reverse: `i++ / 2` is
 * division, and used to lex as the start of a regex.
 *
 * The rule: both corrections apply to a content only when every `/` in it is proven (no tag-like text,
 * no `/` that may open a misread regex); otherwise the whole content keeps the old reading.
 *
 * §1 token streams   §2 division stays division   §3 markup characters are not operators
 * §4 a regex that ends an unterminated line        §5 values of the emitted code
 * §6 a regex already misread as division opens nothing   §7 markup text compiles as before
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
  // KNOWN WRONG, before and after: SPEC §7.2.2 rule 4 (a newline is whitespace) makes this a division too.
  test("a `/` on the line after `i++` is still read as a regex", () => {
    expect(regexes("i++\n/ 2 / 3")).toEqual(["/ 2 /"]);
  });
  test("no closing `/` on the line: not a regex", () => expect(regexes("a - / b\n c / d")).toEqual([]));
});

describe("§3 markup characters are not operators", () => {
  for (const src of [
    "<li>a -</li> <li>b / c</li>", "<b>x</b> / <b>y</b>", `<a href="/x">/foo/bar</a>`, `<p class="c" >/foo/ x</p>`,
    "<span>Page - / </span>", "<br/> / <br/>",
    `<li>A+ / <a href="/x">y</a></li>`, `docs - /api <a href="a/b">`, '${x}% / <a href="/x">', `step -> /next <a href="/x">`, "rate - / <br/> a / b",
    "a - /b c/ d", "a - /api/users", `C + / <a href="/x">y</a>`,
    "< dt > Role < / > < dd > x < / >", "< b > x < / b > < i > y < / i >", "a - / < / span >",
  ]) test(src, () => expect(regexes(src)).toEqual([]));
  test("a candidate that runs over an embedded `${…}` is not a regex", () => {
    const src = "a - /x/${y}/z";
    const wide = "a - /x${y}/z";
    const kid = (s) => [{ type: "logic", raw: "${y}", span: { start: s.indexOf("$"), end: s.indexOf("}") + 1 }, children: [] }];
    expect(regexes(src, kid(src))).toEqual([]);
    expect(regexes(wide, kid(wide))).toEqual([]);
  });
});

describe("§4 a bare regex that ends a line with no `;`", () => {
  const body = (re, end) => `export function f() {\n  const log = []\n  const t = "x" + ${re}${end}\n  log.push("kept")\n  return log\n}`;
  test("with `;` the regex is read; with flags and no `;` the next statement is still kept", () => {
    expect(regexes(body("/a b/", ";"))).toEqual(["/a b/"]);
    expect(run(body("/a b/", ";"), "f()")).toEqual(["kept"]);
    expect(run(body("/ab/g", ""), "f()")).toEqual(["kept"]);
  });
  // KNOWN WRONG, before and after: without flags the division reading ends in `/`, which continues
  // onto the next line, and the statement is deleted
  // (g-regex-literal-initializer-without-semicolon-swallows-the-next-statement).
  test("without flags and without `;` the next statement is lost, as it was before", () => {
    expect(regexes(body("/a b/", ""))).toEqual([]);
    expect(run(body("/a b/", ""), "f()")).toEqual([]);
  });
  test("a line break followed by an operator or a closer loses nothing, so it is a regex", () => {
    expect(regexes(`"x" + /a b/\n  + 'y'`)).toEqual(["/a b/"]);
    expect(regexes(`{ return "x" + /a b/\n}`)).toEqual(["/a b/"]);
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
  test("postfix update then division: twice on a line, and as the end of a call argument", () => {
    const src = `export function f(k) {
  let i = 6; let j = 8; const log = [];
  const r = i++ / 2 + /it's/.source.length + j-- / k;
  log.push(k > i++ / 2);
  log.push("kept");
  return [r, i, j, log];
}`;
    expect(run(src, "f(4)")).toEqual([9, 8, 7, [true, "kept"]]);
  });
  // The old `if (i++ / 2 > 1) {` misreading passes the block through verbatim; it must keep doing so while
  // a regex statement after a `}` is re-spelled (g-regex-statement-after-block-closer-lexed-as-division).
  test("a regex after a block, inside a head that divides after `i++`, is not re-spelled", () => {
    const src = `export function f(a, b) {
  const log = [];
  let i = 5;
  if (i++ / 2 > 1) {
if (/ s+/.test("a+")) {
log.push("no");
} /\\*/.test(b) && log.push("a");
}
  log.push("end");
  return [log, i];
}`;
    expect(run(src, 'f("a+/;", "b")')).toEqual([["end"], 6]);
  });
});

describe("§6 a regex already misread as division opens nothing later", () => {
  const fn = (stmts) => `export function f(a) {\n  const log = [];\n${stmts}\n  log.push("end");\n  return log;\n}`;
  // the statement-leading regex follows a block `}` or an unterminated line, and its body ends in an operator
  for (const re of [String.raw`/\d+/`, "/a+/", "/a*/", String.raw`/\+/`, "/[+/]x+/", "/a%/", "/a-/", "/a>/"]) {
    test(`${re} after a block`, () => {
      const src = fn(`  if (a) { log.push("in"); }\n  ${re}.test(a) && /"/.test(a);\n  log.push("kept");`);
      expect(run(src, 'f("a+")')).toEqual(["in", "kept", "end"]);
      expect(regexes(src)).toEqual(['/"/']); // the one after `&&`, as before
    });
  }
  test("nor does a statement-level regex at a line start, or after `assert`", () => {
    expect(regexes(`f()\n/a+/.test(s) &&/=x/.test(s); const v = "x" + /b/.source`)).toEqual(["/=x/"]);
    expect(regexes(`const v = "x" + /b/.source; f()\n/a+/.test(s) &&/=x/.test(s)`)).toEqual(["/=x/"]);
    expect(regexes(`assert /a+/.test(s)&&/=x/.test(s); const v = "x" + /b/.source`)).toEqual(["/=x/"]);
  });
  // The old lexer reads the two quotes as one string and emits the code between them verbatim, which is
  // right. Correcting only the first regex would leave the second quote unpaired.
  test("two misreadings that cancel out are both left alone", () => {
    const src = fn(`  if (a) { log.push(8 / /"/.source.length || 0); }\n  for (let x of [1]) { log.push(x); }\n  /"/.test(a) && log.push("}");`);
    expect(run(src, 'f("a")')).toEqual([8, 1, "end"]);
  });
});

describe("§7 markup text in logic compiles as before", () => {
  const client = (body) => {
    const dir = mkdtempSync(join(tmpdir(), "regex-after-op-s491-"));
    try {
      const file = join(dir, "app.scrml");
      writeFileSync(file, `<program>\n<xs> = [1, 2]\n${body}\n</program>\n`);
      const r = compileScrml({ inputFiles: [file], outputDir: join(dir, "dist"), write: false, log: () => {} });
      return { codes: r.errors.map((e) => e.code).filter((c) => /^E-/.test(c)), js: [...r.outputs.values()][0]?.clientJs ?? "" };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  for (const text of ["A+ / ", "docs - /api ", "50% / ", "step -> /next "]) {
    test(text, () => {
      const { codes, js } = client(`\${ for (let x of @xs) { lift <li>${text}<a href="/x">y</a></li> } }`);
      expect(codes).toEqual([]);
      expect(js).toContain('"/x"');
      expect(js).not.toContain("/ x");
    });
  }
  test("a prose line whose quotes hold a brace (the block splitter lexes single lines)", () => {
    expect(client('${ for (let x of @xs) { lift <li>\ndocs + /"/ - }b"\n</li>; } }').codes).toEqual([]);
  });
});
