// local-cell-clash-s487.test.js — lane s487-analyze-next4 (g-bootstrap-local-shadows-state-accepted-s469):
// a LOCAL named like a cell outside a function body — in a NESTED block of a body-top run
// (`${ if (true) { const v = 1; } }`), in an inline handler's block, in a lambda's body there — or a loop binder
// there (`${ for (const v of …) { } }`), beside the cell `v` — compiled before (only W-UNUSED-BINDING); now
// E-NAME-COLLIDES-STATE.
//
// SPEC, verbatim:
//   §6.1.3  "**E-NAME-COLLIDES-STATE** (compile error): A local identifier declaration uses the same name as a
//           registered state cell in scope. Local names cannot shadow state names."
//   §7.3.3  "Shadowing in a NESTED block (an `if` / loop / `match`-arm body declaring a name the enclosing
//           block or the parameter list already binds) is legal and unaffected. It never extends to a reactive
//           cell's name: a local named like a cell in scope, in any block, is `E-NAME-COLLIDES-STATE` (§6.1.3;
//           S473 D14 …)."
//   §7.6    "a LOCAL — a `let` / `const` / `lin` declared inside a function body (at any nesting depth) — with
//           the name of a reactive cell in scope is `E-NAME-COLLIDES-STATE` (§6.1.3), exactly as at file scope.
//           *(Parameters and nested `function` declarations are not decided by this ruling.)*"
// A function body's locals and loop binders were already refused (localCellClash); a run's TOP-LEVEL local is
// a file-scope binding (owner ruling S478) and keeps its one file-scope report — E-SCOPE-010 since S488 Q4
// (fileNameClashes; was dupConsts' E-NAME-COLLIDES-STATE). A parameter stays legal.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const P = (logic, extra = "") => `<program>\n\${ ${logic} }\n<v="x"/>\n<p>\${@v}</p>${extra}\n</program>\n`;
const C = "E-NAME-COLLIDES-STATE";

describe("s487-analyze-next4 — a body-top run's nested local named like a cell", () => {
  test("`const` / `let` / `lin` in an `if` or `else` body (reproducer ifblock-semi-out)", () => {
    for (const logic of [`if (true) { const v = 1; }`, `if (true) { let v = 1; }`, `if (false) { } else { const v = 1; }`, `if (true) { if (true) { const v = 1; } }`]) {
      const r = errs(P(logic));
      expect(r.map((d) => d.code)).toEqual([C]);
      expect(r[0].message).toContain("the local `v` takes the name of the cell `@v`");
    }
    expect(codes(P(`if (true) { lin v = 1; }`))).toContain(C);
  });
  test("a loop body, a `for { }` body, a counted head's `let`, a `match` arm", () => {
    for (const logic of [`for (const i of [1]) { const v = i; }`, `for { const v = 1; break; }`, `for (let v = 0; v < 1; v = v + 1) { }`, `match 1 { 1 :> { const v = 2; }, else :> { } }`]) {
      expect(codes(P(logic))).toEqual([C]);
    }
  });
  test("a destructuring local binds its names one by one: each is a local", () => {
    expect(codes(P(`if (true) { const [v, w] = [1, 2]; }`))).toContain(C);
  });
  test("a `for … of` binder, at the run's top level or nested (reproducer forloop-out)", () => {
    for (const logic of [`for (const v of [1]) { }`, `for (let v of [1]) { }`, `if (true) { for (const v of [1]) { } }`]) {
      const r = errs(P(logic));
      expect(r.map((d) => d.code)).toEqual([C]);
      expect(r[0].message).toContain("the loop binder `v`");
    }
  });
});

describe("s487-analyze-next4 — an inline handler's local, and a lambda body's outside a function", () => {
  const H = (body) => `<program>\nlet <v:string="x"/>\n<button onclick=\${ ${body} }>b</button>\n<p>\${@v}</p>\n</program>\n`;
  test("a handler block's local, at its top level or nested", () => {
    for (const body of [`const v = 1; @v = "y";`, `if (true) { const v = 1; } @v = "y";`]) {
      const r = errs(H(body));
      expect(r.map((d) => d.code)).toEqual([C]);
      expect(r[0].message).toContain("the local `v` takes the name of the cell `@v`");
    }
    expect(codes(H(`const w = 1; @v = "y";`))).toEqual([]);
  });
  test("a block lambda's body in a run, or in a handler; its parameter named like the cell stays legal", () => {
    expect(codes(P(`if (true) { const xs = [1].map((x: int) => { const v = x; return v; }); }`))).toEqual([C]);
    expect(codes(H(`const xs = [1].map((x: int) => { const v = x; return v; }); @v = "y";`))).toEqual([C]);
    expect(codes(P(`if (true) { const xs = [1].map((v: int) => { const w = v; return w; }); }`))).toEqual([]);
  });
});

describe("s487-analyze-next4 — unchanged", () => {
  test("a nested local or a binder of another name compiles", () => {
    for (const logic of [`if (true) { const w = 1; }`, `for (const w of [1]) { const u = w; }`]) expect(codes(P(logic))).toEqual([]);
  });
  // S488 Q4 (ruling:user-voice-scrml.md-S488-s487-qs-your-recs): a file-scope binding beside a cell of its name is
  // §7.6's E-SCOPE-010 (two file-scope bindings of one name), reported once at the LATER binding, naming the earlier
  test("the run's top-level local keeps its one file-scope report — E-SCOPE-010 (S488 Q4), not a second", () => {
    for (const logic of [`const v = 1;`, `if (true) { } const v = 1;`, `let v = 1;`]) {
      const r = errs(P(logic));
      expect(r.map((d) => d.code)).toEqual(["E-SCOPE-010"]);
      expect(r[0].message).toMatch(/^`v` is already bound in this file by the (constant|body-top local) `v`/);   // at the cell
    }
    // a bare body-top run (§40.8) — no `\${ }` — AFTER the cell: reported at the local, naming the cell
    const r2 = errs(`<program>\n<v="x"/>\nconst v = 1;\n<p>\${@v}</p>\n</program>\n`);
    expect(r2.map((d) => d.code)).toEqual(["E-SCOPE-010"]);
    expect(r2[0].message).toContain("`v` is already bound in this file by the cell `@v`");
    // a file-scope constant outside `<program>`, beside a program cell
    const r3 = errs(`\${ const v = 1; }\n<program>\n<v="x"/>\n<p>\${@v}</p>\n</program>\n`);
    expect(r3.map((d) => d.code)).toEqual(["E-SCOPE-010"]);
    expect(r3[0].message).toContain("the constant `v`");
  });
  test("inside a body the local stays E-NAME-COLLIDES-STATE (S488 Q4)", () => {
    expect(codes(P(`if (true) { const v = 1; }`))).toEqual([C]);
    expect(codes(P(`function f() { const v = 1; }`, `\n<button onclick=\${f()}>b</button>`))).toEqual([C]);
  });
  test("a function body's local and loop binder keep their one report", () => {
    expect(codes(P(`function f() { if (true) { const v = 1; } }`, `\n<button onclick=\${f()}>b</button>`))).toEqual([C]);
    expect(codes(P(`function f() { for (const v of [1]) { } }`, `\n<button onclick=\${f()}>b</button>`))).toEqual([C]);
  });
  // S488 Q7 flipped this; s489 lane s489-analyze-i flips it back — ruling:user-voice-scrml.md-S489-meta-local-names
  // ("a `^{ }` body-local may reuse a cell's name"; a runtime body too, pa-ruled:S489-meta-locals-runtime)
  test("a runtime `^{}` block's local is NOT judged (S489 supersedes S488 Q7)", () => {
    expect(codes(`<program>\nlet <v:string="x"/>\n<div id="o">^{ if (true) { let v = "a"; meta.emit("<p>" + v + "</p>"); } }</div>\n<p>\${@v}</p>\n</program>\n`)).toEqual([]);
  });
  test("a parameter named like a cell stays legal (S488 Q3: a name the caller supplies)", () => {
    expect(codes(P(`function f(v: int) -> int { return v; }`, `\n<p>\${f(1)}</p>`))).toEqual([]);
  });
});
