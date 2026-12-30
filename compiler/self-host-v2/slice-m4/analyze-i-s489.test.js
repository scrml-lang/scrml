// analyze-i-s489.test.js — lane s489-analyze-i: the S489 rulings on the bootstrap's analyzer (analyze.scrml, meta.scrml).
//
// SPEC (PR #2378, lane s489-spec-rulings):
//   §66.13.3 "A `<program>`-body `:struct` cell is one value (S489) … a `single` field anywhere below it is
//            `E-DECL-SINGLE-REDUNDANT`, not `E-COMPONENT-ENGINE-SCOPE`." (ruling:user-voice-scrml.md-S489-program-cell-single)
//   §66.8.1  "When a declaration has an own value (§66.3) and no fields — no attribute, no child field — a parameter, or
//            any value, typed by it has the own value's type." (ruling:user-voice-scrml.md-S489-own-value-param-type)
//   §14.3    "An index write that builds an object by key — `const o = {}; o[k] = v;` … SHALL be a compile error,
//            `E-DYNAMIC-KEY-NOT-IN-SCRML`, reported once, at the write's `[` … The message SHALL name the `map` form."
//            (ruling:user-voice-scrml.md-S489-dynamic-keys-map; code pa-ruled:S489-dynamic-key-code)
//   §22.3    "a `^{ }` body-local may reuse a cell's name" (ruling:user-voice-scrml.md-S489-meta-local-names; a runtime
//            body too, pa-ruled:S489-meta-locals-runtime)
//   §7.2.1   Amendment S489: "`this` … not free names; in a `^{ }` body they get the codes above" (E-THIS-NOT-IN-SCRML);
//            "`arguments` (the host's implicit arguments object) in any function body" (E-ARGUMENTS-NOT-IN-SCRML).
//
// Every pin below is red on base (origin/s489-spec-rulings + origin/main 2401009f8) unless it says "control".

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const errs = (src) => fe(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const prog = (b) => `<program>\n${b}\n</program>\n`;
const at = (src, d) => src.slice(d.span.start, d.span.end);
const only = (src, code) => {
  const r = errs(src);
  expect(r.map((d) => d.code)).toEqual([code]);
  return r[0];
};

// ---- item 1: a `<program>`-body `:struct` cell is one value --------------------------------------------------------
describe("item 1: a `single` field below a program `:struct` cell is E-DECL-SINGLE-REDUNDANT", () => {
  const CELL = (inner) => prog(`    let <cfg:struct>\n${inner}\n    </>\n    <p>\${@cfg.sub}</p>`);
  test("the conformance shape: one E-DECL-SINGLE-REDUNDANT naming the program cell, no E-COMPONENT-ENGINE-SCOPE", () => {
    const src = CELL("        <sub:int=1 single/>");
    const d = only(src, "E-DECL-SINGLE-REDUNDANT");
    expect(d.message).toContain("the program cell `<cfg>`");
    expect(d.message).toContain("is one value");
    expect(d.message).toContain("`@cfg.sub`");
    expect(at(src, d)).toContain("<sub");
  });
  test("any depth: below a child field of the cell, the message names the field between", () => {
    const src = prog("    let <cfg:struct>\n        <a:struct>\n            <sub:int=1 single/>\n        </>\n    </>\n    <p>x</p>");
    const r = errs(src);
    expect(r.map((d) => d.code)).toContain("E-DECL-SINGLE-REDUNDANT");
    expect(r.map((d) => d.code)).not.toContain("E-COMPONENT-ENGINE-SCOPE");
    expect(r.find((d) => d.code === "E-DECL-SINGLE-REDUNDANT").message).toContain("(below its field `a`)");
  });
  test("control: a TOP-LEVEL `:struct` declaration is multi-instance — E-COMPONENT-ENGINE-SCOPE, unchanged", () => {
    const src = "<cfg:struct>\n    <sub:int=1 single/>\n</>\n" + prog("    <p>hi</p>");
    expect(codes(src)).toEqual(["E-COMPONENT-ENGINE-SCOPE"]);
  });
  test("control: a program-body `:struct` declaration with a `renders` is a component (instanced by its uses) — unchanged", () => {
    const src = prog("    let <cfg:struct>\n        <sub:int=1 single/>\n    </>\n    renders <p>c</p>\n    <p>x</p>");
    expect(codes(src)).toContain("E-COMPONENT-ENGINE-SCOPE");
    expect(codes(src)).not.toContain("E-DECL-SINGLE-REDUNDANT");
  });
  test("control: the cell without `single` below it compiles", () => {
    expect(codes(CELL("        <sub:int=1/>"))).toEqual([]);
  });
  test("an `<engine>` in a child field's body below the cell is judged as below a `single` one (E-DECL-STATE-CHILD)", () => {
    const c = codes(CELL("        <sub:int=1>\n            <engine/>\n        </>"));
    expect(c).toEqual(["E-DECL-STATE-CHILD"]);
  });
});

// ---- item 2: a field-less own-value declaration is its own value's type ---------------------------------------------
describe("item 2: a value typed by a field-less own-value declaration has the own value's type", () => {
  const TWICE = (decl, call) => `${decl}\n` + prog(`    fn twice(v: cnt) -> int { return v * 2; }\n    <p id="o">\${${call}}</p>`);
  test("the conformance shape: `<cnt:int=0/>`, `v: cnt` — `v * 2` and `twice(3)` type-check", () => {
    expect(codes(TWICE("<cnt:int=0/>", "twice(3)"))).toEqual([]);
  });
  test("`twice(@cnt)` too — the cell reads an `int`", () => {
    expect(codes(TWICE("<cnt:int=0/>", "twice(@cnt)"))).toEqual([]);
  });
  test("a wrong argument is judged against the own value's type: E-TYPE-031 \"expects `int`\"", () => {
    const d = only(TWICE("<cnt:int=0/>", "twice(\"x\")"), "E-TYPE-031");
    expect(d.message).toContain("expects `int`");
  });
  test("an unwritten own type takes the literal initializer's type (`<cnt=0/>` is `int`)", () => {
    expect(codes(TWICE("<cnt=0/>", "twice(3)"))).toEqual([]);
  });
  test("a string own value, a local annotation and a tape of it", () => {
    expect(codes("<nm:string=\"a\"/>\n" + prog("    fn shout(v: nm) -> string { return v + \"!\"; }\n    <p>${shout(\"b\")}</p>"))).toEqual([]);
    expect(codes("<cnt:int=0/>\n" + prog("    fn f() -> int { const x: cnt = 4; return x * 2; }\n    <p>${f()}</p>"))).toEqual([]);
    expect(codes("<cnt:int=0/>\n" + prog("    fn n(v: cnt[]) -> int { return v.length; }\n    <p>${n([1, 2])}</p>"))).toEqual([]);
  });
  test("an unwritten own type with a non-literal initializer is refused by name at the type (INTERIM), once", () => {
    const src = TWICE("<cnt=(1 + 2)/>", "twice(3)");
    const d = only(src, "E-BOOTSTRAP-UNSUPPORTED");
    expect(d.message).toContain("g-boot-own-value-param-type-s489");
    expect(at(src, d)).toBe("cnt");
  });
  test("control: a declaration with fields keeps its struct type (not decided by the ruling)", () => {
    const c = codes(TWICE("<cnt:int=0 a:int=1/>", "twice(3)"));
    expect(c).toContain("E-OPERATOR-OPERAND-TYPE");
  });
});

// ---- item 3: an index write building an object by key ---------------------------------------------------------------
describe("item 3: `o[k] = v` on an object the program built is E-DYNAMIC-KEY-NOT-IN-SCRML, once", () => {
  const FN = (body) => prog(`    function one(k: string) -> int {\n${body}\n        return 1;\n    }\n    <p>\${one("a")}</p>`);
  test("the conformance shape: one report, at the `[`, naming the `map` form — not E-TYPE-STRUCT-CONTEXT / E-WRITE-NOT-GRANTED", () => {
    const src = FN("        const o = {};\n        o[k] = 1;");
    const d = only(src, "E-DYNAMIC-KEY-NOT-IN-SCRML");
    expect(at(src, d)).toBe("[k]");
    expect(d.message).toContain("`map`");
    expect(d.message).toContain("m.insert(k, v)");
  });
  test("a `let` receiver (was E-LOGIC-EXECUTABLE-SINK) and one with fields", () => {
    expect(codes(FN("        let o = {};\n        o[k] = 1;"))).toEqual(["E-DYNAMIC-KEY-NOT-IN-SCRML"]);
    expect(codes(FN("        const o = { a: 1 };\n        o[k] = 1;"))).toEqual(["E-DYNAMIC-KEY-NOT-IN-SCRML"]);
  });
  test("an object literal stored by the write is not a second report (its slot has no type because of the fault)", () => {
    expect(codes(FN("        const o = {};\n        o[k] = { a: 1 };"))).toEqual(["E-DYNAMIC-KEY-NOT-IN-SCRML"]);
    const T = "type U:struct = { a: int, b: int }\n";
    expect(codes(T + prog("    function one(u: U, k: string) -> int {\n        u[k] = { a: 1 };\n        return u.a;\n    }\n    <p>${one({ a: 1, b: 2 }, \"a\")}</p>"))).toEqual(["E-DYNAMIC-KEY-NOT-IN-SCRML"]);
  });
  test("two writes: two reports, and still no E-TYPE-STRUCT-CONTEXT", () => {
    expect(codes(FN("        const o = {};\n        o[k] = 1;\n        o[k + \"x\"] = 2;"))).toEqual(["E-DYNAMIC-KEY-NOT-IN-SCRML", "E-DYNAMIC-KEY-NOT-IN-SCRML"]);
  });
  test("a struct-typed local and a struct-typed parameter (was E-ASSIGN-TARGET)", () => {
    const T = "type U:struct = { a: int, b: int }\n";
    const s1 = T + prog("    function one(k: string) -> int {\n        let u: U = { a: 1, b: 2 };\n        u[k] = 3;\n        return u.a;\n    }\n    <p>${one(\"a\")}</p>");
    const d = only(s1, "E-DYNAMIC-KEY-NOT-IN-SCRML");
    expect(at(s1, d)).toBe("[k]");
    expect(d.message).toContain("a struct value");
    expect(codes(T + prog("    function one(u: U, k: string) -> int {\n        u[k] = 3;\n        return u.a;\n    }\n    <p>${one({ a: 1, b: 2 }, \"a\")}</p>"))).toEqual(["E-DYNAMIC-KEY-NOT-IN-SCRML"]);
  });
  test("control: a key step that is not the write's last (`u[k].a = 3`) is not this code (not decided by the ruling)", () => {
    const T = "type U:struct = { a: int, b: int }\n";
    const c = codes(T + prog("    function one(k: string) -> int {\n        let u: U = { a: 1, b: 2 };\n        u[k].a = 3;\n        return u.a;\n    }\n    <p>${one(\"a\")}</p>"));
    expect(c).not.toContain("E-DYNAMIC-KEY-NOT-IN-SCRML");
    expect(c.length).toBeGreaterThan(0);
  });
  test("control: a literal key, a deeper write, a lone `{}` and a tape position write are not this code", () => {
    expect(codes(FN("        const o = {};\n        o[\"a\"] = 1;"))).not.toContain("E-DYNAMIC-KEY-NOT-IN-SCRML");
    expect(codes(FN("        const o = {};\n        o[k].f = 1;"))).not.toContain("E-DYNAMIC-KEY-NOT-IN-SCRML");
    expect(codes(FN("        const o = {};"))).toEqual(["E-TYPE-STRUCT-CONTEXT"]);
    expect(codes(FN("        const xs = [1, 2];\n        xs[0] = 3;"))).toEqual(["E-WRITE-NOT-GRANTED"]);
    expect(codes(prog("    function one(i: int) -> int {\n        let xs: int[write] = [1, 2];\n        xs[i] = 3;\n        return xs[0];\n    }\n    <p>${one(1)}</p>"))).toEqual([]);
  });
});

// ---- item 4: a runtime `^{}` body-local may reuse a cell's name -----------------------------------------------------
describe("item 4: a `^{}` body-local named like a cell is not E-NAME-COLLIDES-STATE", () => {
  test("the conformance shape (runtime body) compiles", () => {
    expect(codes(prog("    let <v:string=\"x\"/>\n    <div id=\"o\">^{ let v = \"a\"; meta.emit(\"<p>\" + v + \"</p>\"); }</div>\n    <p>${@v}</p>"))).toEqual([]);
  });
  test("emit: the local is the JS local, the cell is read through its instance", () => {
    const r = fe(prog("    let <v:string=\"cell\"/>\n    <div id=\"o\">^{ let v = \"local\"; meta.emit(\"<p>\" + v + \"|\" + @v + \"</p>\"); }</div>"));
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    const js = mods.print.printProgram(r.core, "program.client.js", "scrml-runtime.js").js;
    expect(js).toContain("const v = \"local\";");
    expect(js).toMatch(/"<p>" \+ v \+ "\|" \+ (meta\$\.get\(\(\) => )?inst\$\.fields\[0 \/\* v \*\/\]\.get\(\)/);
  });
  test("a local in a nested block of the body too", () => {
    expect(codes(prog("    let <v:int=1/>\n    <div>^{ if (@v > 0) { const v = \"5\"; meta.emit(\"<p>\" + v + \"</p>\"); } }</div>"))).toEqual([]);
  });
  test("control: a plain body-top run's nested block and an inline handler still clash; the message no longer lists `^{}`", () => {
    const d = only(prog("    let <v:int=1/>\n    if (@v > 0) { const v = 5; }\n    <p>${@v}</p>"), "E-NAME-COLLIDES-STATE");
    expect(d.message).not.toContain("`^{}` body");
    expect(codes(prog("    let <v:int=1/>\n    <button onclick=${ const v = 2; @v = v; }>x</button>"))).toEqual(["E-NAME-COLLIDES-STATE"]);
  });
});

// ---- item 5: `this` in a `^{}` body ---------------------------------------------------------------------------------
describe("item 5: `this` in a `^{}` body is E-THIS-NOT-IN-SCRML, not E-META-001", () => {
  test("a runtime body", () => {
    const src = prog("    let <v:int=1/>\n    <div>^{ const t = this; meta.emit(\"<p>\" + @v + \"</p>\"); }</div>");
    const d = only(src, "E-THIS-NOT-IN-SCRML");
    expect(at(src, d)).toBe("this");
  });
  test("a compile-time body (`this.x`): one report", () => {
    expect(codes(prog("    <div>^{ emit(\"<p>\" + this.x + \"</p>\"); }</div>"))).toEqual(["E-THIS-NOT-IN-SCRML"]);
  });
  test("control: `arguments` in a `^{}` body stays E-META-001 (§7.2.1: \"not also reported\")", () => {
    expect(codes(prog("    let <v:int=1/>\n    <div>^{ const a = arguments; meta.emit(\"<p>\" + @v + \"</p>\"); }</div>"))).toEqual(["E-META-001"]);
    expect(codes(prog("    let <v:int=1/>\n    <div>^{ meta.cleanup(() => { const a = arguments; }); meta.emit(\"<p>\" + @v + \"</p>\"); }</div>"))).toEqual(["E-META-001"]);
  });
});

// ---- item 6: `arguments` in a lambda body outside a named function --------------------------------------------------
describe("item 6: `arguments` in a lambda's body is E-ARGUMENTS-NOT-IN-SCRML, outside a named function too", () => {
  const A = "E-ARGUMENTS-NOT-IN-SCRML";
  test("an inline handler's arrow: one report at `arguments`, no E-SCOPE-001", () => {
    const src = prog("    let <v:int=1/>\n    <button onclick=${ [1, 2].map((x) => arguments.length) }>x</button>");
    const d = only(src, A);
    expect(at(src, d)).toBe("arguments");
  });
  test("an interpolation's arrow and block lambda", () => {
    expect(codes(prog("    <p>${ [1, 2].map((x) => arguments.length)[0] }</p>"))).toContain(A);
    expect(codes(prog("    <p>${ [1, 2].map((x) => { return arguments.length; })[0] }</p>"))).toContain(A);
    expect(codes(prog("    <p>${ [1, 2].map((x) => { return arguments.length; })[0] }</p>"))).not.toContain("E-SCOPE-001");
  });
  test("a function value bound in a named function (its body had no error context, so it was E-SCOPE-001)", () => {
    const c = codes(prog("    function f() -> int {\n        const g: (x: int) => int = (x) => arguments.length;\n        return g(1);\n    }\n    <p>${f()}</p>"));
    expect(c).toContain(A);
    expect(c).not.toContain("E-SCOPE-001");
  });
  // S490 (§7.2.1 Amendment S490 (1), ruling:user-voice-scrml.md-S490-arguments-binding-banned): a lambda parameter
  // named `arguments` is a binding of the word — refused — and the body's read is the host object (re-pinned; was
  // "a user binding — not refused").
  test("S490: a lambda parameter named `arguments` is refused, and its read in the body is the host object", () => {
    // the refused read has no type, so the mapped tape's element type is unproven: the INTERIM refusal of that is
    // expected beside the two reports (as for any refused name)
    const c = codes(prog("    <p>${ [1, 2].map((arguments) => arguments)[0] }</p>"));
    expect(c.filter((x) => x === A).length).toBe(2);
    expect(c).not.toContain("E-SCOPE-001");
  });
  // S490 (§7.2.1 Amendment S490 (5), ruling:user-voice-scrml.md-S490-arguments-handler-code): "A handler block is a
  // function body for this code" — re-pinned (was: the handler block stays E-SCOPE-001). A body-top run is no
  // function body: still E-SCOPE-001.
  test("control: a body-top run stays E-SCOPE-001; an inline handler block is E-ARGUMENTS-NOT-IN-SCRML (S490)", () => {
    expect(codes(prog("    let <v:int=1/>\n    const a = arguments;\n    <p>${@v}</p>"))).toEqual(["E-SCOPE-001"]);
    const h = codes(prog("    let <v:int=1/>\n    <button onclick=${ @v = arguments.length; }>x</button>"));
    expect(h).toContain(A);
    expect(h).not.toContain("E-SCOPE-001");
  });
});
