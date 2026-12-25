/**
 * s491-no-declare-statement.test.js
 *
 * Bun 1.3.x (inside this package's `engines` range) reads ANY expression statement
 * that starts with the identifier `declare` in a `.ts` file as an ambient
 * declaration and erases it: `declare(scope, name);` never runs, at exit 0, with no
 * diagnostic. Bun 1.4.3 keeps it. That emptied every scope table in
 * codegen/fn-name-rename.ts, so a user `function id` renamed the click dispatcher's
 * own local and no click handler ran (g-user-function-named-id-breaks-click-
 * dispatch-s457); type-system.ts and value-function-stored.ts lost statements too.
 *
 * CI runs a Bun without the defect, so behaviour tests cannot catch a new instance
 * there. This one reads the SOURCE, so it fails on every Bun version.
 */

import { describe, test, expect } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { join, relative, resolve } from "path";
import ts from "typescript";

const ROOT = resolve(import.meta.dir, "../../..");

/** Lines of expression statements whose first token is the identifier `declare`. */
function declareStatements(text, file = "probe.ts") {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false);
  const lines = [];
  const visit = (node) => {
    if (ts.isExpressionStatement(node)) {
      const start = node.getStart(sf);
      if (/^declare(?![\w$])/.test(text.slice(start, start + 8))) {
        lines.push(sf.getLineAndCharacterOfPosition(start).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

function tsSources(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...tsSources(p));
    else if (/\.[cm]?tsx?$/.test(e.name) && !/\.d\.[cm]?ts$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("no .ts source has a statement that starts with `declare`", () => {
  test("the detector sees each erased shape, and only those", () => {
    for (const s of ["declare(a, b);", "for (const n of ns) declare(n);", "if (x) y(); else declare(n);", "declare.x();", "declare[a] = 1;", "declare = a;"]) {
      expect({ s, n: declareStatements(s).length }).toEqual({ s, n: 1 });
    }
    for (const s of ["this.declare(a);", "declare const x: number;", "class C { declare(n: string): void {} }", "declareName(a);", "const v = declare(a);"]) {
      expect({ s, n: declareStatements(s).length }).toEqual({ s, n: 0 });
    }
  });

  test("compiler/src and scripts", () => {
    const files = [...tsSources(join(ROOT, "compiler/src")), ...tsSources(join(ROOT, "scripts"))];
    expect(files.length).toBeGreaterThan(200);
    const hits = files.flatMap((f) =>
      declareStatements(readFileSync(f, "utf8"), f).map((l) => `${relative(ROOT, f).replace(/\\/g, "/")}:${l}`));
    expect(hits).toEqual([]);
  }, 60_000);
});
