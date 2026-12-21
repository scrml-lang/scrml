// parse-j-s490.test.js — lane s490-parse-j: the #2393 r1 review LOWs on the bootstrap's `new` in a `^{ }`
// body (g-boot-new-meta-free-callee-s489).
//
// Governing text. SPEC §7.2.1 Amendment S489-b (ruling:user-voice-scrml.md-S489-new-out): "**`^{ }`
// bodies.** A `new` whose callee is already `E-META-001` there — a free name (`new Date()`, §22.12) or a
// primitive (`new meta.emit(…)`) — is that code, not also this one. Any other `new` in a `^{ }` body is
// this code." Amendment S489: "A `^{ }` body's free names are governed by its §22.12 allow-list: `Promise`
// and `arguments` there are E-META-001, which already refuses them, and these codes are not also
// reported." §22.12: the allow-list "SHALL be applied to a `^{}` body WHEREVER it sits".
//
// Red on base (origin/main c831f2ae0): LOW-1's guard was unpinned (mutant O1 survived); `` new `${Date}`() ``
// was E-NEW + E-META-001 (LOW-2); `new Promise(…)` / `new Function(…)` stopped the meta checker judging
// the body, so a sibling `new Date()` kept E-NEW (LOW-3); `new X[new Date()]()` and a construction in a
// template slot beside another were two E-NEW (LOW-4); the message of a callee with two refusals was not
// pinned to the first (mutant O10 survived).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const shown = (src) => errs(src).map((d) => d.code + "@" + src.slice(d.span.start, d.span.end));
const NEW = "E-NEW-NOT-IN-SCRML", META = "E-META-001";
const P = (body) => `<program>\n${body}\n</program>\n`;
const M = (body) => P(`^{\n${body}\n}`);
const L = (body) => P(`\${\n${body}\n}`);

// ---- LOW-1: the driver's `a.span.start >= d.span.end` (parse.scrml withoutMetaJudgedNew) ----
describe("LOW-1 — an E-META-001 that starts AT a `new` is not that `new`'s (it is an outer construction's)", () => {
  test("`new (new X || Date)()`, X local: the inner `new` keeps E-NEW; the outer one is E-META-001 at its callee", () => {
    // The outer callee `new X || Date` starts at the inner `new`: its E-META-001 shares that start, and
    // is the OUTER construction's report — the inner one (a local callee) is still E-NEW.
    expect(shown(M("  const X = 1;\n  const d = new (new X || Date)();"))).toEqual([NEW + "@new", META + "@new X || Date"]);
  });
  test("the inner construction last in the callee (`new (Date || new X)()`): the same two reports", () => {
    expect(shown(M("  const X = 1;\n  const d = new (Date || new X)();"))).toEqual([NEW + "@new", META + "@Date || new X"]);
  });
  test("the driver, directly: a meta report at the `new`'s own start is not dropped; one after it is", () => {
    const src = "new Date()";
    const nw = { code: NEW, message: "", file: "a.scrml", span: { start: 0, end: 3 } };
    const at = (s, e) => ({ code: META, message: "", file: "a.scrml", span: { start: s, end: e } });
    expect(mods.parse.withoutMetaJudgedNew([nw], [at(0, 8)], ["a.scrml"], [src]).length).toBe(1);
    expect(mods.parse.withoutMetaJudgedNew([nw], [at(4, 8)], ["a.scrml"], [src]).length).toBe(0);
  });
});

// ---- LOW-2: a template callee's opening backtick (parse.scrml onlyGapBefore) ----
describe("LOW-2 — a template callee is one report (the lexer's template span starts past its backtick)", () => {
  test("`` new `${Date}`() `` — E-META-001 at the template only", () => {
    expect(shown(M("  const d = new `${Date}`();"))).toEqual([META + "@${Date}`"]);
  });
  test("with text before the slot, and parenthesized: one report", () => {
    expect(shown(M("  const d = new `a${Date}`();"))).toEqual([META + "@a${Date}`"]);
    expect(shown(M("  const d = new (`${Date}`)();"))).toEqual([META + "@${Date}`"]);
  });
  test("a template callee on a local: E-NEW (the walk refuses nothing)", () => {
    expect(shown(M("  const X = 1;\n  const d = new `${X}`();"))).toEqual([NEW + "@new"]);
  });
  test("the driver, directly: the backtick is a gap character only LAST (right before the report)", () => {
    const nw = { code: NEW, message: "", file: "a.scrml", span: { start: 0, end: 3 } };
    const at = (s) => ({ code: META, message: "", file: "a.scrml", span: { start: s, end: s + 1 } });
    const drop = (src, s) => mods.parse.withoutMetaJudgedNew([nw], [at(s)], ["a.scrml"], [src]).length === 0;
    expect(drop("new `x`", 5)).toBe(true);
    expect(drop("new (`x`", 6)).toBe(true);
    expect(drop("new ` x", 6)).toBe(false);
    expect(drop("new `` x", 7)).toBe(false);
    expect(drop("new x`y", 6)).toBe(false);
  });
});

// ---- LOW-3: `new Promise(…)` / `new Function(…)` no longer stop the body being judged ----
describe("LOW-3 — `new Promise` / `new Function` keep their one report and the body's other constructions are judged", () => {
  const cases = [
    ["`new Promise(…)` then `new Date()`", M("  const p = new Promise((r) => r(1));\n  const d = new Date();"), [META + "@Promise", META + "@Date"]],
    ["`new Function(…)` then `new Date()`", M("  const f = new Function(\"x\");\n  const d = new Date();"), [META + "@Function", META + "@Date"]],
    ["a member chain on it (`new Promise.x(1)`)", M("  const p = new Promise.x(1);\n  const d = new Date();"), [META + "@Promise", META + "@Date"]],
    ["a body-local named `Promise`: still the parser's one report", M("  const Promise = 1;\n  const p = new Promise(1);\n  const d = new Date();"), [META + "@Promise", META + "@Date"]],
    ["in a template slot", M("  const a = `${new Promise(1)}`;\n  const d = new Date();"), [META + "@Promise", META + "@Date"]],
    ["two `new Promise`: one report each (neither is the other's cascade)", M("  const a = new Promise(1);\n  const b = new Promise(2);"), [META + "@Promise", META + "@Promise"]],
    ["at the top of a logic block", L("  ^{ const d = new Promise(1); const e = new Date(); }"), [META + "@Promise", META + "@Date"]],
  ];
  for (const [what, src, want] of cases) {
    test(what, () => {
      expect(shown(src)).toEqual(want);
    });
  }
  test("`new (Promise)()` is no named construction (E-NEW at `new`): the meta checker's E-META-001 at `Promise` replaces it", () => {
    expect(shown(M("  const p = new (Promise)(1);\n  const d = new Date();"))).toEqual([META + "@Promise", META + "@Date"]);
  });
  test("a real fault after it is reported, and keeps the body unjudged (fail closed: the sibling keeps E-NEW)", () => {
    expect(shown(M("  const a = new Promise(1);\n  const b = 1 +;"))).toEqual([META + "@Promise", "E-META-002@;"]);
    expect(shown(M("  const f = new Function(\"x\");\n  const b = 1 +;"))).toEqual([META + "@Function", "E-META-002@;"]);
    expect(shown(M("  const a = new Promise(1);\n  const b = 1 +;\n  const d = new Date();"))).toEqual([META + "@Promise", "E-META-002@;", NEW + "@new"]);
  });
  test("the body is judged: a free name after it is reported", () => {
    expect(shown(M("  const a = new Promise(1);\n  foo(1);"))).toEqual([META + "@Promise", META + "@foo"]);
  });
  test("a TYPE-position `Promise` is unchanged: it still stops the body being judged, and its cascade guard stands", () => {
    expect(shown(M("  function g(p: Promise<int>) -> int { return 1; }\n  const d = new Date();"))).toEqual([META + "@Promise", NEW + "@new"]);
    expect(shown(M("  function h(x: Promise<int>) -> int { return 1; }\n  const b = 1 +;"))).toEqual([META + "@Promise"]);
  });
  test("outside a `^{ }` body nothing changes: E-PROMISE-NOT-IN-SCRML / E-LOGIC-EXECUTABLE-SINK at the name", () => {
    expect(shown(L("  function f() -> int { const p = new Promise(1); return 1; }"))).toEqual(["E-PROMISE-NOT-IN-SCRML@Promise"]);
    expect(shown(L("  function f() -> int { const p = new Function(\"x\"); return 1; }"))).toEqual(["E-LOGIC-EXECUTABLE-SINK@Function"]);
    expect(shown(L("  function f() -> string { const a = `${new Promise(1)}`; return a; }"))).toEqual(["E-PROMISE-NOT-IN-SCRML@Promise"]);
  });
});

// ---- LOW-4: a non-literal key is walked; a template slot's construction is visited ----
describe("LOW-4 — every construction in a body is judged: in a computed key, in a template slot", () => {
  test("`new X[new Date()]()` — two E-META-001 (the computed key, and the free `Date` in it)", () => {
    expect(shown(M("  const X = 1;\n  const d = new X[new Date()]();"))).toEqual([META + "@Date", META + "@X[new Date()]"]);
  });
  test("a computed key holding a free name: both refusals (`X[Date]`)", () => {
    expect(shown(M("  const X = [1];\n  const v = X[Date];"))).toEqual([META + "@Date", META + "@X[Date]"]);
  });
  test("a computed key holding a local construction: E-NEW for it, E-META-001 for the key", () => {
    expect(shown(M("  const X = [1];\n  const Y = 1;\n  const v = X[new Y()];"))).toEqual([NEW + "@new", META + "@X[new Y()]"]);
  });
  test("a local key is unchanged: one refusal", () => {
    expect(shown(M("  const X = [1];\n  const k = 0;\n  const v = X[k];"))).toEqual([META + "@X[k]"]);
  });
  test("a template slot's construction beside a plain one: two E-META-001, either order", () => {
    expect(shown(M("  const a = `${new Date()}`;\n  const b = new Date();"))).toEqual([META + "@Date", META + "@Date"]);
    expect(shown(M("  const b = new Date();\n  const a = `${new Date()}`;"))).toEqual([META + "@Date", META + "@Date"]);
  });
  test("a nested `new new Date()()` in a slot is still a placeholder: E-NEW, and the body unjudged (fail closed)", () => {
    expect(shown(M("  const a = `${new new Date()()}`;\n  const d = new Date();"))).toEqual([NEW + "@new", NEW + "@new"]);
  });
  test("another template fault still refuses the template", () => {
    expect(shown(M("  const a = `${new Date()} ${}`;"))).toEqual([NEW + "@new", "E-PARSE-TEMPLATE@${"]);
  });
  test("outside a `^{ }` body a slot's construction is unchanged: E-NEW", () => {
    expect(shown(L("  function f() -> string { const a = `${new Date()}`; return a; }"))).toEqual([NEW + "@new"]);
  });
  test("outside a body the template stays a placeholder: no type judgment of it (`const n: int = `${new Date()}``)", () => {
    // (were the template kept there, its `string` type would be judged against `int`: E-TYPE-031 — a
    // second report of a value the construction never made)
    expect(shown(L("  function f() -> int { const n: int = `${new Date()}`; return n; }"))).toEqual([NEW + "@new"]);
    expect(shown(P("<s:int=`${new Date()}`/>")).filter((c) => c.startsWith("E-TYPE"))).toEqual([]);
  });
});

// ---- the two #2393 r1 survivors O1 (above) and O10: the construction's message is its FIRST refusal's ----
describe("a callee with two refusals: one E-META-001, with the first refusal's message (meta.scrml fNew)", () => {
  test("`new (Date || Map)()` — one report at the callee, naming `Date`", () => {
    const es = errs(M("  const d = new (Date || Map)();"));
    expect(es.map((d) => d.code)).toEqual([META]);
    expect(es[0].message).toContain("`Date` is not available");
    expect(es[0].message).not.toContain("`Map`");
  });
});

// ---- NIT: the E-COMPONENT-035 residual (recorded in g-boot-new-meta-free-callee-s489; its own OPEN gap since
// s490-parse-k: g-boot-new-component-child-035-s490) ----
describe("RESIDUAL (recorded): a component's `^{ }` child holding a construction is not also E-COMPONENT-035", () => {
  const C = (b) => P(`\${\n  const Foo = <div>x</div>;\n}\n<Foo>^{ ${b} }</Foo>`);
  test("`<Foo>^{ const d = new Date(); }</Foo>` — E-META-001 at `Date`, no E-COMPONENT-035", () => {
    const cs = shown(C("const d = new Date();"));
    expect(cs).toContain(META + "@Date");
    expect(cs.some((c) => c.startsWith("E-COMPONENT-035"))).toBe(false);
  });
  test("without a construction the child is E-COMPONENT-035 (with its E-META-001)", () => {
    expect(shown(C("const d = Date.now();")).some((c) => c.startsWith("E-COMPONENT-035"))).toBe(true);
  });
});
