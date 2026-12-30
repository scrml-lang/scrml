/**
 * g-impl1-regex-after-binary-operator-lexed-as-division-s469 — a `/` after a binary operator opens a
 * regex literal; it used to lex as division, and `"x" + /a,b/.source` compiled to
 * `"x" + / a , b /.source` (a different regex) with no diagnostic.
 *
 * The rule: the correction applies to a content only when every `/` in it is proven (no tag-like text,
 * no `/` that may open a misread regex); otherwise the whole content keeps the old reading.
 *
 * §1 token streams   §2 division stays division   §3 markup characters are not operators
 * §4 a regex that ends an unterminated line        §5 values of the emitted code
 * §6 a regex already misread as division opens nothing   §7 markup text compiles as before
 * §8 a content with any other unproven `/` keeps the old reading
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
    test(`n ${op} /a, b/.source`, () => expect(regexes(`n ${op} /a, b/.source`)).toEqual(["/a, b/"]));
  }
  test("touching, unary, after a comment, on the next line", () => {
    expect(regexes(`"x" +/a, b/.source`)).toEqual(["/a, b/"]);
    expect(regexes(`-/a, b/.source.length`)).toEqual(["/a, b/"]);
    expect(regexes(`n - /* c / d */ /a, b/.source`)).toEqual(["/a, b/"]);
    expect(regexes(`n +\n  /a, b/.source`)).toEqual(["/a, b/"]);
  });
  test("the deprecated `->` arm arrow", () => expect(regexes(`"a" -> /a, b/.source`)).toEqual(["/a, b/"]));
});

describe("§2 division stays division", () => {
  for (const src of [
    "a / b / c", "(a + b) / c / d", "x[0] / c / d", "3 / c / d",
    "a > b / c / d", "a - b / c / d", "a * /* x */ b / c / d", "a < b / c && d > e / f",
  ]) test(src, () => expect(regexes(src)).toEqual([]));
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

describe("§8 a content with any other unproven `/` keeps the old reading", () => {
  const body = (stmt) => `export function f(n, o) {\n  const log = [];\n  let i = 9;\n  ${stmt}\n  log.push("kept");\n  return log;\n}`;
  const o = "{ in: 2, catch: (x) => x }";
  // Each of these was right before: two misreadings cancel out. Correcting one of them deleted statements.
  for (const [stmt, want] of [
    ["log.push(i++ / 2 + o.in / 4);", 5],
    ["log.push(i++ / 2 + o.catch(3) / 4);", 5.25],
    [String.raw`log.push(i++ / "a\/b".length / 2);`, 1.5],
    ["log.push(i++ / (n >>> 1) / 2);", 2.25],
    // the code between the two quotes is passed through; as code, `>>>` would be split
    [`log.push(n - /"/.flags.length + (n >>> 1) - /"/.flags.length);`, 6],
  ]) test(stmt, () => expect(run(body(stmt), `f(4, ${o})`)).toEqual([want, "kept"]));

  // The old text of each of these regexes does not parse, and the statement is passed through verbatim.
  for (const re of [String.raw`/a\/b/`, "/a b/i", String.raw`/\[a/`]) {
    test(`${re}: the statement is still passed through`, () => {
      const stmt = `if (/@s/.flags.length + n / ${re}.source.length) log.push(n >>> 1);`;
      expect(run(body(stmt), "f(4)")).toEqual([2, "kept"]);
    });
  }

  // As a REGEX token these are rewritten by a later pass (/match_scrml_reactive_get("example")/).
  for (const [expr, want] of [
    [`"x" + /match@example/.source`, "xmatch@example"],
    [`"x" + /a@b is not/.source`, "xa@b is not"],
    ["n + /a@s is some/.source.length", 15],
  ]) {
    test(`${expr}: an \`@name\` in the body keeps the old reading, which is right`, () => {
      const src = `export function f(n) { return ${expr}; }`;
      expect(regexes(src)).toEqual([]);
      expect(run(src, "f(4)")).toEqual(want);
    });
  }

  test("`_={` in the body: the `match` beside it is still lowered", () => {
    const src = "export function f(n: number) { const m = match n { 1 :> 5, 4 :> 2, else :> 3 };\n const log = [];\n log.push(m, 1 + /a_={d}=b/.lastIndex);\n return log; }";
    expect(regexes(src)).toEqual([]);
    expect(run(src, "f(4)")).toEqual([2, 1]);
  });

  const plain = `const v = "x" + /a, b/.source;`;
  test("the control is read as a regex", () => expect(regexes(body(plain))).toEqual(["/a, b/"]));
  for (const other of [
    "log.push(i++ / 2);", "log.push(i-- / 2);", "log.push(o.in / 2);", "log.push(o?.in / 2);", "log.push(o /* c */ . /* d */ in / 2);",
    "log.push(o.catch(3) / 2);", "log.push(of / 2);", "log.push(!/a b);",
    `log.push("x" + /"/.source);`, `log.push("x" + /'/.source);`, `log.push("x" + /[/*]/.source);`, "log.push(\"x\" + /{/.source);",
    "log.push(\"x\" + /a/g.source);", String.raw`log.push("x" + /\(/.source);`, "log.push(\"x\" + /a=/.source);", "log.push(\"x\" + /not in/.source);",
  ]) test(`not next to ${other}`, () => expect(regexes(body(`${plain}\n  ${other}`))).not.toContain("/a, b/"));
  test("a paired brace is fine", () => expect(regexes(body("log.push(n - /a{2} b/.source.length);"))).toEqual(["/a{2} b/"]));

  // An `<md>` slot the block splitter refused must not open: it lost its content with no diagnostic.
  for (const slot of [`\${ "q" + /{/.source } t`, `\${ "q" + /'/.source +\n "<b>" } tail`]) {
    test(`<md>${slot}`, () => {
      const dir = mkdtempSync(join(tmpdir(), "regex-after-op-s491-"));
      try {
        const file = join(dir, "app.scrml");
        writeFileSync(file, `<program>\n<md>\n${slot}\n</md>\n</program>\n`);
        const r = compileScrml({ inputFiles: [file], outputDir: join(dir, "dist"), write: false, log: () => {} });
        expect(r.errors.map((e) => e.code)).toContain("E-MD-INTERP-UNCLOSED");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
