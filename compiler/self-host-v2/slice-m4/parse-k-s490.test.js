// parse-k-s490.test.js — lane s490-parse-k: the #2401 review follow-ups on the bootstrap's `new Promise(…)` /
// `new Function(…)` in a `^{ }` body (g-boot-new-meta-free-callee-s489).
//
// Governing text. SPEC §22.11: a parse error in a `^{}` body is E-META-002, one code per fault (S473 D29:
// "the body's FIRST report names the fault, and the reader's later ones are its cascade"). §7.2.1 Amendment
// S489: "A `^{ }` body's free names are governed by its §22.12 allow-list: `Promise` and `arguments` there
// are E-META-001, which already refuses them, and these codes are not also reported." §22.12: the allow-list
// "SHALL be applied to a `^{}` body WHEREVER it sits" — a nested body too.
//
// Red on base (origin/main 89b8ceed9):
//   LOW-1  a NESTED body's `new Promise(…)` / `new Function(…)`: that body's own pass re-codes the report
//          E-META-001, and the OUTER pass read that E-META-001 as a fault — it armed the cascade guard and
//          dropped a later real fault (`1 +;`, `null`, `===`), while the outer body was judged. The outer
//          pass now tells the construction's report by its own span (parse.scrml namedConstructionReport:
//          the one token right after `new`), not by its code or message.
//   item 4 a `new Promise` / `new Function` report AFTER an earlier fault was dropped as that fault's cascade,
//          while an E-NEW one was kept. The construction is read whole: it is no cascade, either way.
//   NIT-1  meta.scrml fExpr took a two-argument `^new` mark as named by its ARITY, never reading the flag
//          (mutant K6 — the parser writing `false` — survived). It reads the value now (isNamedFlag).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const shown = (src) => errs(src).map((d) => d.code + "@" + src.slice(d.span.start, d.span.end));
const NEW = "E-NEW-NOT-IN-SCRML", META = "E-META-001", M2 = "E-META-002";
const P = (body) => `<program>\n${body}\n</program>\n`;
const M = (body) => P(`^{\n${body}\n}`);
const L = (body) => P(`\${\n${body}\n}`);

// ---- LOW-1: a nested body's construction does not arm the outer body's cascade guard ----
describe("LOW-1 — a nested `^{ }` body's `new Promise` / `new Function` is no fault of the outer body", () => {
  const cases = [
    ["nested `new Promise`, then `1 +;`", M("  ^{ const p = new Promise(f); }\n  const a = 1 +;"), [META + "@Promise", M2 + "@;"]],
    ["nested `new Function`, then `1 +;`", M("  ^{ const p = new Function(\"x\"); }\n  const a = 1 +;"), [META + "@Function", M2 + "@;"]],
    ["nested `new Promise`, then `null`", M("  ^{ const p = new Promise(f); }\n  const a = null;"), [META + "@Promise", "E-PARSE-NO-NULL@null"]],
    ["nested `new Function`, then `null`", M("  ^{ const p = new Function(\"x\"); }\n  const a = null;"), [META + "@Function", "E-PARSE-NO-NULL@null"]],
    ["nested `new Promise`, then `===`", M("  ^{ const p = new Promise(f); }\n  const a = 1 === 2;"), [META + "@Promise", "E-PARSE-STRICT-EQ@==="]],
    ["nested `new Promise.x(…)` (a member chain on it), then `1 +;`", M("  ^{ const p = new Promise.x(1); }\n  const a = 1 +;"), [META + "@Promise", M2 + "@;"]],
    ["nested in a template slot, then `1 +;`", M("  ^{ const s = `${new Promise(1)}`; }\n  const a = 1 +;"), [META + "@Promise", M2 + "@;"]],
    ["two levels deep, then `1 +;`", M("  ^{ ^{ const p = new Promise(f); } }\n  const a = 1 +;"), [META + "@Promise", M2 + "@;"]],
    ["two levels deep, then `null` in the middle body's sibling", M("  ^{ ^{ const p = new Promise(f); } const b = 2; }\n  const a = null;"), [META + "@Promise", "E-PARSE-NO-NULL@null"]],
    ["a `^{ }` in a logic block holding a nested one, then `1 +;`", L("  ^{ ^{ const p = new Promise(1); } const a = 1 +; }"), [META + "@Promise", M2 + "@;"]],
    // the fault keeps the outer body unjudged (fail closed): its construction keeps E-NEW
    ["nested `new Promise`, `1 +;`, then `new Date()`", M("  ^{ const p = new Promise(f); }\n  const a = 1 +;\n  const d = new Date();"), [META + "@Promise", M2 + "@;", NEW + "@new"]],
  ];
  for (const [what, src, want] of cases) test(what, () => { expect(shown(src)).toEqual(want); });

  test("the siblings: flat `new Promise` then a fault, nested `new Date()` (E-NEW) then a fault — unchanged", () => {
    expect(shown(M("  const p = new Promise(f);\n  const a = 1 +;"))).toEqual([META + "@Promise", M2 + "@;"]);
    expect(shown(M("  const p = new Promise(f);\n  const a = null;"))).toEqual([META + "@Promise", "E-PARSE-NO-NULL@null"]);
    expect(shown(M("  ^{ const p = new Date(); }\n  const a = 1 +;"))).toEqual([NEW + "@new", M2 + "@;"]);
  });
  test("with no fault the outer body is judged: a nested construction, then a free name / `new Date()`", () => {
    expect(shown(M("  ^{ const p = new Promise(f); }\n  foo(1);"))).toEqual([META + "@Promise", META + "@foo"]);
    expect(shown(M("  ^{ const p = new Promise(f); }\n  const d = new Date();"))).toEqual([META + "@Promise", META + "@Date"]);
  });
  test("each report names its own construct (`Promise` / `Function`, §22.12)", () => {
    const p = errs(M("  ^{ const p = new Promise(f); }\n  const a = 1 +;"));
    expect(p[0].message).toContain("`Promise` is not available inside `^{}` meta blocks");
    const f = errs(M("  ^{ const p = new Function(\"x\"); }\n  const a = 1 +;"));
    expect(f[0].message).toContain("`Function` is not available inside `^{}` meta blocks");
    const g = errs(M("  const a = 1 +;\n  const f = new Function(\"x\");"));
    expect(g[1].message).toContain("`Function` is not available inside `^{}` meta blocks");
  });
  test("a nested body's REAL fault still arms the outer guard: one report (its E-META-002)", () => {
    expect(shown(M("  ^{ const a = 1 +; }\n  const b = 1 +;"))).toEqual([M2 + "@;"]);
  });
  test("a nested TYPE-position `Promise` is no construction: it still arms the outer guard", () => {
    expect(shown(M("  ^{ function g(p: Promise<int>) -> int { return 1; } }\n  const a = 1 +;"))).toEqual([META + "@Promise"]);
  });
  test("`new (Promise)()` nested is no named construction (E-NEW): unchanged", () => {
    expect(shown(M("  ^{ const p = new (Promise)(1); }\n  const a = 1 +;"))).toEqual([NEW + "@new", M2 + "@;"]);
  });
});

// ---- item 4: a construction's report after an earlier fault is kept, as an E-NEW one is ----
describe("item 4 — a `new Promise` / `new Function` after an earlier fault is reported (no cascade of it)", () => {
  test("`1 +;` then `new Promise(…)` / `new Function(…)` / `new Date()`: two reports each", () => {
    expect(shown(M("  const a = 1 +;\n  const p = new Promise((r) => r(1));"))).toEqual([M2 + "@;", META + "@Promise"]);
    expect(shown(M("  const a = 1 +;\n  const f = new Function(\"x\");"))).toEqual([M2 + "@;", META + "@Function"]);
    expect(shown(M("  const a = 1 +;\n  const d = new Date();"))).toEqual([M2 + "@;", NEW + "@new"]);
  });
  test("a fault in the construction's own arguments: the fault, the construction, and a later `new`", () => {
    expect(shown(M("  const p = new Promise(1 +);\n  const d = new Date();"))).toEqual([M2 + "@)", META + "@Promise", NEW + "@new"]);
    expect(shown(M("  const p = new Function(1 +);\n  const d = new Date();"))).toEqual([M2 + "@)", META + "@Function", NEW + "@new"]);
  });
  test("after a TYPE-position `Promise` (which arms the guard): the construction is reported too", () => {
    expect(shown(M("  function g(p: Promise<int>) -> int { return 1; }\n  const q = new Promise((r) => r(1));"))).toEqual([META + "@Promise", META + "@Promise"]);
  });
  test("after a fault, in a nested body: reported", () => {
    expect(shown(M("  const a = 1 +;\n  ^{ const p = new Promise(f); }"))).toEqual([M2 + "@;", META + "@Promise"]);
  });
  test("a non-construction after a fault is still the fault's cascade: dropped", () => {
    expect(shown(M("  const a = 1 +;\n  const b = 2 +;\n  const p = new Promise(f);"))).toEqual([M2 + "@;", META + "@Promise"]);
    expect(shown(M("  function h(x: Promise<int>) -> int { return 1; }\n  const b = 1 +;"))).toEqual([META + "@Promise"]);
  });
});

// ---- NIT-1: meta.scrml reads the mark's flag ----
describe("NIT-1 — a named mark is told by its flag's VALUE (meta.scrml isNamedFlag), not by its arity", () => {
  test("`new Promise(…)` / `new Function(…)` then `new Date()`: the named report is the one, the body judged", () => {
    expect(shown(M("  const p = new Promise((r) => r(1));\n  const d = new Date();"))).toEqual([META + "@Promise", META + "@Date"]);
    expect(shown(M("  const f = new Function(\"x\");\n  const d = new Date();"))).toEqual([META + "@Function", META + "@Date"]);
  });
});

// ---- s490-analyze-n: the #2406 review's NIT-1 — the word before the reported token must be `new` ----
// namedConstructionReport takes a report as a construction's only when the token before it is the word `new`.
// A type-position `Promise` after an identifier (`waiting Promise<int>`) is no construction: it arms the guard,
// and a later fault is its cascade (review reproducers ~/.cache/scrml/review/s490-2406rev/extra2.json
// `y-waiting-promise-fault`, extra3.json `w-waiting-promise-null`; mutant R4 — any word before it — survived).
describe("s490-analyze-n — a type-position `Promise` after an identifier is no construction", () => {
  test("`p: waiting Promise<int>` then `1 +;` / `null`: one report, E-META-001 at `Promise`", () => {
    expect(shown(M("  function g(p: waiting Promise<int>) -> int { return 1; }\n  const a = 1 +;"))).toEqual([META + "@Promise"]);
    expect(shown(M("  function g(p: waiting Promise<int>) -> int { return 1; }\n  const a = null;"))).toEqual([META + "@Promise"]);
  });
});

// ---- s490-analyze-n r1: the #2413 review's MED-1 — a construction in a markup slot / attribute of a `^{ }` body ----
// A markup slot or attribute is lexed in a token run of its own, so namedConstructionReport found no token of the
// body's run spanning the report. With the `E-LOGIC-EXECUTABLE-SINK && notInCode` branch removed, that report
// reached the last branch: kept as E-LOGIC-EXECUTABLE-SINK, it armed the guard and dropped the markup's own later
// report (review probes ~/.cache/scrml/review/s490-2413rev/pp.json q01–q06, q14; pp2/pp2.json q18, q20; mutants
// PO1 / PO2, which restore the branch, survived). namedConstructionReport now falls back to parseNew's own message
// (newFunctionMsg / newPromiseMsg, made nowhere else): re-coded E-META-001, arming nothing — as on main, and as the
// same construction written directly in the body. `new Promise` in a markup slot (q19) armed the guard on main too;
// the same fallback takes it.
describe("s490-analyze-n r1 — a `new Function` / `new Promise` in a markup slot or attribute of a `^{ }` body arms nothing", () => {
  const BU = "E-BOOTSTRAP-UNSUPPORTED";
  test("a markup slot (q01), the markup's own report kept", () => {
    expect(shown(M("  const m = <div>${new Function(\"x\")}</div>;"))).toEqual([META + "@Function", BU + "@<div>${new Function(\"x\")}</div>"]);
  });
  test("an attribute (q05) and a nested element's slot (q14)", () => {
    expect(shown(M("  const m = <div title=${new Function(\"x\")}></div>;"))).toEqual([META + "@Function", BU + "@<div title=${new Function(\"x\")}></div>"]);
    expect(shown(M("  const m = <div><span>${new Function(\"x\")}</span></div>;\n  const a = 1 +;"))).toEqual([META + "@Function", BU + "@<div><span>${new Function(\"x\")}</span></div>"]);
  });
  // (q18 / q20: the body holding the markup is not judged by the meta checker — `new Date()` keeps E-NEW, `eval`
  // gets no report of its own — on main as here; the program is refused either way. What moved is the markup's
  // report, which the armed guard dropped.)
  test("then `new Date()` (q18) / `eval` (q20): the markup's report is not dropped as a cascade", () => {
    expect(shown(M("  const m = <div>${new Function(\"x\")}</div>;\n  const d = new Date();"))).toEqual([META + "@Function", BU + "@<div>${new Function(\"x\")}</div>", NEW + "@new"]);
    expect(shown(M("  const m = <div>${new Function(\"x\")}</div>;\n  const z = eval(\"1\");"))).toEqual([META + "@Function", BU + "@<div>${new Function(\"x\")}</div>"]);
  });
  test("`new Promise` in a markup slot (q19): E-META-001, arming nothing", () => {
    expect(shown(M("  const m = <div>${new Promise(f)}</div>;"))).toEqual([META + "@Promise", BU + "@<div>${new Promise(f)}</div>"]);
  });
  // The fallback is parseNew's MESSAGE, not the code alone (own mutants F3 / F4): a report in a markup run that is no
  // construction's still arms the guard, and the markup's later report is its cascade — as on main.
  test("control: a type-position `Promise` in a markup slot / attribute arms the guard (E-META-001 only)", () => {
    expect(shown(M("  const m = <div>${(p: Promise<int>) => 1}</div>;"))).toEqual([META + "@Promise"]);
    expect(shown(M("  const m = <div title=${(p: Promise<int>) => 1}></div>;"))).toEqual([META + "@Promise"]);
  });
  test("control: a compound sink assignment in a markup slot arms the guard", () => {
    expect(shown(M("  const m = <div>${el.innerHTML += x}</div>;"))).toEqual(["E-LOGIC-EXECUTABLE-SINK@+"]);
  });
  // A nested body's construction in a markup slot: that body's pass re-codes it E-META-001, whose message is the
  // free name's — the same as a type-position `Promise`'s — so it is not taken, and it arms the guard (fail closed;
  // main alike). Message-level only: the program is refused at the construction.
  test("control: a nested `^{ }` body's construction in a markup slot arms the guard (fail closed)", () => {
    expect(shown(M("  const m = <div>${ ^{ new Function(\"x\") } }</div>;"))).toEqual([META + "@Function"]);
  });
  test("control: a markup slot with no construction (q21), and a construction in the body before markup (q23)", () => {
    expect(shown(M("  const m = <div>${1}</div>;"))).toEqual([BU + "@<div>${1}</div>"]);
    expect(shown(M("  const f = new Function(\"x\");\n  const m = <div>${1}</div>;"))).toEqual([META + "@Function", BU + "@<div>${1}</div>"]);
  });
});
