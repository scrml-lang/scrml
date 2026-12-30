// asis-s490.test.js — lane s490-analyze-asis: the built-in type `asIs` (§14.7) as a LOCAL's written type, the
// rules that read it as unresolved, and the §66.12.6 rule 4 `xs = xs.slice(1)` classification.
//
// SPEC: §14.7 ("`asIs` is a keyword meaning 'accept any type …'"; "Both kinds are UNRESOLVED, and every rule in this
// section that turns on 'is this value resolved?' reads them identically"), §7.5.2 (the split: "`asIs` | a human
// wrote it | silent; passes"; "a `match` over an `unknown` subject SHALL fire `E-TYPE-025` exactly as over an `asIs`
// subject"), §18.8.2 ("A `match` SHALL NOT be valid over `asIs`-typed values. E-TYPE-025 fires."), §42.4 statement 5
// (a value typed `asIs` is an unresolved condition: E-COND-NOT-BOOLEAN), §45.2 ("`asIs` values: `==` generates
// `===` in JS output with compiler warning W-EQ-001"), §66.12.6 rule 2 (an `asIs` value has no grants: the host's
// in-place sequence mutations of it are E-WRITE-NOT-GRANTED; the tape method names are host calls there) and rule 4
// ("`xs = xs.slice(1)` a shrink at the front").
// Gap: g-boot-asis-type-unbuilt-s490 (filed by this lane; the parameter / return / field / cell / element / union
// positions stay refused by name — Core carries a type there and has none for `asIs`). The E-TYPE-030 resolution
// obligation (§34: spec-ahead, no fire site) is unbuilt: s490 r1 (pa-ruled:S490-asis-typed-sink-refused) refuses an
// `asIs` value by name wherever it would take a declared type (VType.AsIs, asIsSink), pinned below.
// Sites: analyze.scrml `isAsIsAnnot`, `resolveLocal`, `signAsIs` / `signedSym` / `signedLocal`, `typeLocal`,
// `typeAssign`, `plainSubjectCheck` (E-TYPE-025), `resolveMethod` / `resolveLocalPartWrite` / `typeLocalEdit`
// (§66.12.6 rule 2), the binary `==` binder (W-EQ-001); `seqEditShapeKey` / `sliceOneArgs` / `shapeResizes` (slice).
// Every assertion that names a new behaviour is red on base (origin/main 77ffe2def): there `asIs` is
// E-BOOTSTRAP-UNSUPPORTED everywhere and `xs = xs.slice(1)` is a `replace`.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const diagsOf = (src) => fe(src).diags;
const errs = (src) => diagsOf(src).filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const at = (src, d) => src.slice(d.span.start, d.span.end);
const P = (body) => `<program>\n${body}\n    <main><p>x</p></main>\n</program>\n`;
const PU = (body, use) => `<program>\n${body}\n    <main><p>\${${use}}</p></main>\n</program>\n`;
const UNS = "E-BOOTSTRAP-UNSUPPORTED";
const NG = "E-WRITE-NOT-GRANTED";

// ---- §42.4 statement 5: an `asIs` value is an unresolved condition (the five condition/unresolved-* cases) ----------
describe("§14.7 / §42.4 — a local written `: asIs`, returned by a function with no return type, is unresolved", () => {
  const G = "    function g() { const v: asIs = true; return v; }\n";
  test("`if (g())` — one E-COND-NOT-BOOLEAN at the condition, nothing else (condition/unresolved-call-neg)", () => {
    const src = P(G + "    function pick() -> int {\n        if (g()) { return 1; }\n        return 0;\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-COND-NOT-BOOLEAN"]);
    expect(at(src, r[0])).toBe("g()");
  });
  test("`if=g()` / `if=!g()` in markup — one E-COND-NOT-BOOLEAN each (…-call-markup-neg, …-operand-markup-neg)", () => {
    expect(codes(`<program>\n${G}    <main>\n        <p if=g()>x</p>\n    </main>\n</program>\n`)).toEqual(["E-COND-NOT-BOOLEAN"]);
    expect(codes(`<program>\n${G}    <main>\n        <p if=!g()>x</p>\n    </main>\n</program>\n`)).toEqual(["E-COND-NOT-BOOLEAN"]);
  });
  test("an operand of `!` / `&&`, and ternary arms — once per site (…-operand-not-neg, …-ternary-arm-neg)", () => {
    expect(codes(P(G + "    function pick(ready: bool) -> int {\n        if (!g()) { return 1; }\n        if (ready && g()) { return 2; }\n        return 0;\n    }"))).toEqual(["E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN"]);
    expect(codes(P(G + "    function pick(b: bool, ready: bool) -> int {\n        if (b ? !g() : ready) { return 1; }\n        if (b ? (g() && ready) : ready) { return 2; }\n        if ((b ? g() : ready) && ready) { return 3; }\n        return 0;\n    }"))).toEqual(["E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN"]);
  });
  test("the local itself, read as a condition: E-COND-NOT-BOOLEAN — its `true` initializer does not type it", () => {
    const src = P("    function pick() -> int {\n        const v: asIs = true;\n        if (v) { return 1; }\n        return 0;\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-COND-NOT-BOOLEAN"]);
    expect(at(src, r[0])).toBe("v");
  });
  test("control: the same local unannotated is `bool` (its initializer types it) — clean", () => {
    expect(codes(P("    function g() { const v = true; return v; }\n    function pick() -> int {\n        if (g()) { return 1; }\n        return 0;\n    }"))).toEqual([]);
  });
  test("a `let` local written `: asIs` stays unresolved after a rebinding to a `bool` (never joined from its writes)", () => {
    expect(codes(P("    function pick() -> int {\n        let v: asIs = 1;\n        v = true;\n        if (v) { return 1; }\n        return 0;\n    }"))).toEqual(["E-COND-NOT-BOOLEAN"]);
  });
  test("a presence test of it is a test, not a condition over it — clean", () => {
    expect(codes(P("    function pick() -> int {\n        const v: asIs = 1;\n        if (v is given) { return 1; }\n        return 0;\n    }"))).toEqual([]);
  });
});

// ---- §18.8.2 / §7.5.2: E-TYPE-025 ---------------------------------------------------------------------------------
describe("§18.8.2 E-TYPE-025 — a `match` over an unresolved subject", () => {
  const M = (decl) => P(`    function label() -> string {\n        ${decl}\n        match x {\n            "a" :> { return "a"; },\n            else :> { return "b"; }\n        }\n    }`);
  test("over a local written `: asIs` — one E-TYPE-025 at the subject", () => {
    const src = M("const x: asIs = \"a\";");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-TYPE-025"]);
    expect(at(src, r[0])).toBe("x");
    expect(r[0].message).toContain("§18.8.2");
  });
  test("control: over the same local unannotated (a `string`) — clean", () => {
    expect(codes(M("const x = \"a\";"))).toEqual([]);
  });
  test("over a foreign block's value (§23.2.4a: \"typed `asIs` … by DEFAULT\"), in a tool — E-TYPE-025", () => {
    const src = "<program kind=\"tool\" lang=\"ts\">\n    function g() { const x = _={ return 1 }=; return x; }\n    function main() -> int {\n        const y = g();\n        match y {\n          \"a\" :> { return 1; },\n          else :> { return 0; }\n        }\n    }\n</program>\n";
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-TYPE-025"]);
    expect(at(src, r[0])).toBe("y");
  });
  test("§18.17 — `v is .A` over it is E-TYPE-062 (the operand is not known to be an enum); control: an enum local is clean", () => {
    const T = (decl) => PU(`    type E:enum = { A, B }\n    function t() -> bool {\n        ${decl}\n        return v is .A;\n    }`, "t() ? \"y\" : \"n\"");
    const src = T("const v: asIs = E.A;");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-TYPE-062"]);
    expect(at(src, r[0])).toBe("v");
    expect(codes(T("const v = E.A;"))).toEqual([]);
  });
  test("a subject whose Unknown is an error already reported (an undeclared name) is not reported again", () => {
    const r = codes(P("    function label() -> string {\n        match nope {\n            \"a\" :> { return \"a\"; },\n            else :> { return \"b\"; }\n        }\n    }"));
    expect(r).not.toContain("E-TYPE-025");
    expect(r.length).toBeGreaterThan(0);
  });
});

// ---- what a local written `: asIs` accepts, and what it emits -----------------------------------------------------
describe("§14.7 — a local written `: asIs` accepts any value; §45.2 `==` on it is `===` with W-EQ-001", () => {
  // s490 r1: no declared-type sink here (pa-ruled:S490-asis-typed-sink-refused refuses `const n: int = v`)
  const SRC = PU("    function pick() -> int {\n        let v: asIs = 3;\n        v = \"s\";\n        v = [1, 2];\n        v = 4;\n        if (v == 4) { return 1; }\n        return 0;\n    }", "pick()");
  test("rebinding it to values of different types is not a type error, nor a tape write (§66.12.6 rule 4 is for a tape-typed name)", () => {
    expect(codes(SRC)).toEqual([]);
  });
  test("`v == 4` — W-EQ-001 (a warning) at the comparison", () => {
    const ws = diagsOf(SRC).filter((d) => d.code === "W-EQ-001");
    expect(ws.length).toBe(1);
    expect(ws[0].severity).toBe("Warning");
    expect(at(SRC, ws[0])).toBe("v == 4");
  });
  test("emit: a plain JS `let`, rebound as written; the comparison is `===`", () => {
    const r = fe(SRC);
    const js = mods.print.printProgram(r.core, "program.client.js", "scrml-runtime.js").js;
    expect(js).toContain("let v = 3;");
    expect(js).toContain("v = \"s\";");
    expect(js).toContain("v === 4");
  });
  test("`!=` too, and on either side; a comparison of a struct with it is not made structural", () => {
    const ws = (src) => diagsOf(src).filter((d) => d.code === "W-EQ-001").length;
    expect(ws(P("    function f() -> bool {\n        const v: asIs = 1;\n        return 1 != v;\n    }"))).toBe(1);
    const src = PU("    type S:struct = { a: int }\n    function f() -> bool {\n        const v: asIs = 1;\n        const s: S = { a: 1 };\n        return s == v;\n    }", "f() ? \"y\" : \"n\"");
    expect(ws(src)).toBe(1);
    const js = mods.print.printProgram(fe(src).core, "program.client.js", "scrml-runtime.js").js;
    expect(js).toContain("s === v");
  });
  test("control: `==` on two unannotated ints — no W-EQ-001", () => {
    expect(diagsOf(P("    function f() -> bool {\n        const v = 1;\n        return v == 1;\n    }")).map((d) => d.code)).not.toContain("W-EQ-001");
  });
  test("as a text slot it is a value whose type is unresolved — E-TEXT-NON-PRIMITIVE (§14.13.2, fail closed)", () => {
    expect(codes(P("    function f() -> string {\n        const v: asIs = \"s\";\n        return `${v}`;\n    }"))).toEqual(["E-TEXT-NON-PRIMITIVE"]);
  });
  test("nothing is inferred from its initializer: not iterable as a tape, not callable as a function, no `.length` — each refused", () => {
    const one = (body) => errs(P(`    function take(n: int) -> int { return n; }\n    function f() -> int {\n${body}\n        return 0;\n    }`));
    const r1 = one("        const v: asIs = [1, 2];\n        for (const x of v) { }");
    expect(r1.map((d) => d.code)).toEqual([UNS]);
    expect(r1[0].message).toContain("accepts an `asIs` value only as");      // s490 r3: iteration is no allowed use
    const r2 = one("        const g: asIs = take;\n        const k = g(1);");
    expect(r2.map((d) => d.code)).toEqual([UNS, UNS]);
    expect(r2.some((d) => d.message.includes("calling a function VALUE"))).toBe(true);
    const r3 = one("        const s: asIs = \"abc\";\n        const k = s.length;");
    expect(r3.map((d) => d.code)).toEqual([UNS]);
  });
  test("a function value held by it is refused by name (its purity / colour / writes are tracked through the holder's type)", () => {
    const src = P("    function take(n: int) -> int { return n; }\n    function f() -> int {\n        const g: asIs = take;\n        return 0;\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(at(src, r[0])).toBe("take");
    expect(r[0].message).toContain("g-boot-asis-type-unbuilt-s490");
    expect(r[0].message).toContain("(x: T) => R");
  });
  test("control: the same initializers unannotated are typed (a tape iterates; a string has `.length`)", () => {
    const one = (body) => codes(P(`    function f() -> int {\n${body}\n        return 0;\n    }`));
    expect(one("        const v = [1, 2];\n        for (const x of v) { }")).toEqual([]);
    expect(one("        const s = \"abc\";\n        const k = s.length;")).toEqual([]);
  });
  test("s490 r1: taking it into a declared type is refused by name (E-TYPE-030 unbuilt — pa-ruled:S490-asis-typed-sink-refused)", () => {
    const src = P("    function take(n: int) -> int { return n; }\n    function f() -> int {\n        const v: asIs = \"s\";\n        const n: int = v;\n        return take(v) + n;\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([UNS, UNS]);
    expect(r.map((d) => at(src, d))).toEqual(["v", "v"]);
    for (const d of r) {
      expect(d.message).toContain("§14.7");
      expect(d.message).toContain("E-TYPE-030");
      expect(d.message).toContain("g-boot-asis-type-unbuilt-s490");
    }
  });
});

// ---- s490 r1 (PR #2450 review HIGH-1): an `asIs` value into a declared-type sink ------------------------------------
// pa-ruled:S490-asis-typed-sink-refused — "INTERIM the bootstrap refuses by name (citing E-TYPE-030 unbuilt, gap
// g-boot-asis-type-unbuilt-s490) wherever an `asIs` local flows into a declared-type sink — a typed parameter, a typed
// return, an annotated local / field / tape element / cell, an arithmetic or relational or unary operand, a spread, a
// server-call argument. Untyped returns, conditions, `==` (W-EQ-001) and presence tests stay accepted." Each probe below
// is from ~/.cache/scrml/review/s490-2450rev/ (probe2/, probe3/) and compiled CLEAN at 872d1ca21.
describe("pa-ruled:S490-asis-typed-sink-refused — an `asIs` value flowing into a declared-type sink is refused by name", () => {
  const fn = (ret, body) => P(`    function f() ${ret}{\n${body}\n    }`);
  const one = (src, text) => {
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(at(src, r[0])).toBe(text);
    expect(r[0].message).toContain("`asIs`");
    expect(r[0].message).toContain("E-TYPE-030");
    expect(r[0].message).toContain("g-boot-asis-type-unbuilt-s490");
    return r[0];
  };
  for (const [name, src, text] of [
    ["p01 a typed parameter", P("    function take(n: int) -> int { return n + 1; }\n    function f() -> int {\n        const v: asIs = \"s\";\n        return take(v);\n    }"), "v"],
    ["p02 a typed return", fn("-> int ", "        const v: asIs = \"s\";\n        return v;"), "v"],
    ["p04 a struct field", P("    type T:struct = { a: int, b: string }\n    function f() -> int {\n        const v: asIs = \"s\";\n        const t: T = { a: v, b: \"x\" };\n        return t.a;\n    }"), "v"],
    ["p05 a tape element (the literal holding it, whole)", fn("-> int ", "        const v: asIs = \"s\";\n        const xs: int[] = [v, 2];\n        return xs[0];"), "v"],
    ["p06 an untyped alias (`const b = a`) carries it — its arithmetic operand", fn("-> int ", "        const a: asIs = \"s\";\n        const b = a;\n        const n: int = b + 1;\n        return n;"), "b"],
    ["p06b an untyped alias into an annotated local", fn("-> int ", "        const a: asIs = \"s\";\n        const b = a;\n        const n: int = b;\n        return n;"), "b"],
    ["p07 an arithmetic operand", fn("-> int ", "        const v: asIs = \"s\";\n        const n: int = v * 2;\n        return n;"), "v"],
    ["p08 a `+` (concat) operand", fn("-> string ", "        const v: asIs = [1];\n        return \"a\" + v;"), "v"],
    ["p09 a relational operand", fn("-> bool ", "        const v: asIs = \"s\";\n        return v < 3;"), "v"],
    ["p10 a tape index", fn("-> int ", "        const xs: int[] = [1, 2];\n        const v: asIs = \"s\";\n        return xs[v];"), "v"],
    ["p20 a unary `!` operand outside a condition", fn("-> bool ", "        const v: asIs = \"s\";\n        return !v;"), "v"],
    ["p21 a unary `-` operand", fn("-> int ", "        const v: asIs = \"s\";\n        return -v;"), "v"],
    ["`&&` operand outside a condition", P("    function keep(x: bool) -> bool { return x; }\n    function f() -> bool {\n        const v: asIs = true;\n        return keep(v && true);\n    }"), "v"],
    ["q24 a presence test, then a typed return (the test narrows nothing it can resolve)", fn("-> int ", "        const v: asIs = \"s\";\n        if (v is given) { return v; }\n        return 0;"), "v"],
    ["m06 a cell write", "<program>\n    let <c:int=0/>\n    function f() {\n        const v: asIs = \"s\";\n        @c = v;\n    }\n    <main><button onclick={ f(); }>b</button><p>${@c}</p></main>\n</program>\n", "v"],
    ["m08 an annotated local of an enum type (`const e: E = v`)", P("    type E:enum = { A, B }\n    function f() -> bool {\n        const v: asIs = E.A;\n        const e: E = v;\n        return e is .A;\n    }"), "v"],
    ["m12 a `??` over it, into an annotated local", fn("-> int ", "        const v: asIs = 3;\n        const n: int = v ?? 4;\n        return n;"), "v"],
    ["a ternary arm, into an annotated local (a join with it is it)", P("    function f(c: bool) -> int {\n        const v: asIs = 3;\n        const n: int = c ? v : 1;\n        return n;\n    }"), "v"],
    ["a `let` joined from it, returned typed", fn("-> int ", "        const v: asIs = 3;\n        let w = 1;\n        w = v;\n        return w;"), "w"],
    ["a tape literal holding it, bound untyped, then into a typed local", fn("-> int ", "        const v: asIs = 3;\n        const xs = [v, 2];\n        const ys: int[] = xs;\n        return ys.length;"), "v"],
    ["a tape literal holding it, as a typed argument", P("    function take(xs: int[]) -> int { return xs.length; }\n    function f() -> int {\n        const v: asIs = 3;\n        return take([v, 1]);\n    }"), "v"],
    ["p14 a spread", fn("-> int ", "        const v: asIs = [1, 2];\n        const xs: int[] = [...v];\n        return xs.length;"), "...v"],
    ["s04 (LOW-1) a spread of an `asIs` string — refused, never lowered to an alias", fn("-> int ", "        const v: asIs = \"abc\";\n        const xs: int[] = [...v];\n        return xs.length;"), "...v"],
    ["s03 a spread beside a plain element", fn("-> int ", "        const v: asIs = [1, 2];\n        const xs: int[] = [0, ...v];\n        return xs.length;"), "...v"],
  ]) {
    test(name, () => { one(src, text); });
  }
  test("m03 an untyped function returning it carries it on: its call into a cell write is refused", () => {
    one("<program>\n    let <c:int=0/>\n    function g() { const v: asIs = \"s\"; return v; }\n    <main><button onclick={ @c = g(); }>b</button><p>${@c}</p></main>\n</program>\n", "g()");
  });
  test("an untyped function returning it, as a typed argument", () => {
    one(P("    function g() { const v: asIs = 3; return v; }\n    function take(n: int) -> int { return n; }\n    function f() -> int { return take(g()); }"), "g()");
  });
  test("w01 a server-call argument (the wire codec would carry an unresolved value)", () => {
    const src = "<program db=\"./app.db\">\n    let <r:int=0/>\n    function both(a: int) -> int {\n        ?{`INSERT INTO log (a) VALUES (${a})`}.run() !{ _ :> { return 0; } };\n        return a + 1;\n    }\n    function go() -> int {\n        const v: asIs = \"s\";\n        const y: int = both(v) !{ _ :> { return 0; } };\n        return y;\n    }\n    <main>\n        <button id=\"b\" onclick={ @r = go(); }>b</button>\n        <p id=\"r\">${@r}</p>\n    </main>\n</program>\n";
    const d = one(src, "v");
    expect(d.message).toContain("argument 1 of `both`");
  });
  test("p12 a closure's operand (captured)", () => {
    const src = P("    function f() -> int {\n        const v: asIs = \"s\";\n        const g = (k: int) => k + v;\n        return g(1);\n    }");
    const r = errs(src).filter((d) => d.code === UNS);
    expect(r.map((d) => at(src, d))).toEqual(["v"]);
  });
  test("`!` / `&&` operands inside a condition stay the condition rule's: E-COND-NOT-BOOLEAN once per site, no sink refusal", () => {
    expect(codes(P("    function f(ready: bool) -> int {\n        const v: asIs = true;\n        if (!v) { return 1; }\n        if (ready && v) { return 2; }\n        if (v) { return 3; }\n        return 0;\n    }"))).toEqual(["E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN"]);
    expect(codes(P("    function f(b: bool, ready: bool) -> int {\n        const v: asIs = true;\n        if (b ? !v : ready) { return 1; }\n        if ((b ? v : ready) && ready) { return 3; }\n        return 0;\n    }"))).toEqual(["E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN"]);
  });
  test("a ternary's TEST is a condition of its own (TEnv.cond): `!v ? 1 : 0` is E-COND-NOT-BOOLEAN, not a sink refusal", () => {
    expect(codes(fn("-> int ", "        const v: asIs = true;\n        return !v ? 1 : 0;"))).toEqual(["E-COND-NOT-BOOLEAN"]);
  });
  test("a join of a value the typer could not type with an `asIs` one carries `asIs` (joinUnknown) — refused at the typed return", () => {
    const src = "<program kind=\"tool\" lang=\"ts\">\n    function f(c: bool) -> int {\n        const x = _={ return 1 }=;\n        const v: asIs = 2;\n        return c ? x : v;\n    }\n    function main() -> int { return f(true); }\n</program>\n";
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(at(src, r[0])).toBe("v");     // s490 r3: an arm outside a condition is no allowed use
  });
  test("a `!` inside a condition but in a VALUE position (a call's argument) is a sink — refused, not the condition rule's", () => {
    const src = P("    function keep(x: bool) -> bool { return x; }\n    function f() -> int {\n        const v: asIs = true;\n        if (keep(!v)) { return 1; }\n        return 0;\n    }");
    one(src, "v");
  });
  test("an untyped alias keeps E-TYPE-025 (a `match` over it)", () => {
    const src = fn("-> int ", "        const v: asIs = 3;\n        const w = v;\n        return match w {\n            3 :> 1,\n            _ :> 0\n        };");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-TYPE-025"]);
    expect(at(src, r[0])).toBe("w");
  });
  test("stays accepted: an untyped return, a presence test, `==` (W-EQ-001), a markup slot of an untyped call", () => {
    expect(codes(P("    function g() { const v: asIs = \"s\"; return v; }\n    function f() -> int {\n        const v: asIs = 3;\n        if (v is given) { return 1; }\n        if (v == 3) { return 2; }\n        return 0;\n    }"))).toEqual([]);
    expect(codes("<program>\n    function g() { const v: asIs = \"<b>x</b>\"; return v; }\n    <main><p>${g()}</p></main>\n</program>\n")).toEqual([]);
  });
  test("control: the same sinks with a declared type — clean", () => {
    expect(codes(P("    function take(n: int) -> int { return n + 1; }\n    function f() -> int {\n        const v: int = 3;\n        const w = v;\n        const xs: int[] = [v, w];\n        return take(v) + -w + xs[v];\n    }"))).toEqual([]);
  });
});

// ---- s490 r1 (review MED-1): no message teaches binding to a typed local as narrowing --------------------------------
describe("MED-1 — an `asIs` refusal never names binding it to a typed local as the fix", () => {
  const bad = /bind it to a local|narrow it first|Narrow the value|Resolve its type first/;
  for (const [what, src] of [
    ["a host method call", P("    function f() -> int {\n        const v: asIs = \"s\";\n        const t = v.trim();\n        return 0;\n    }")],
    ["a part write", P("    function f() -> int {\n        let v: asIs = [1];\n        v.x = 1;\n        return 0;\n    }")],
    ["E-TYPE-062", PU("    type E:enum = { A, B }\n    function t() -> bool {\n        const v: asIs = E.A;\n        return v is .A;\n    }", "t() ? \"y\" : \"n\"")],
    ["E-TYPE-025", P("    function label() -> string {\n        const x: asIs = \"a\";\n        match x {\n            \"a\" :> { return \"a\"; },\n            else :> { return \"b\"; }\n        }\n    }")],
    ["W-EQ-001", P("    function f() -> bool {\n        const v: asIs = 1;\n        return v == 1;\n    }")],
    ["a sink", P("    function f() -> int {\n        const v: asIs = 1;\n        const n: int = v;\n        return n;\n    }")],
  ]) {
    test(`${what}: says the value cannot be resolved in the bootstrap yet, and points at the gap`, () => {
      const ds = diagsOf(src).filter((d) => d.message.includes("asIs"));
      expect(ds.length).toBeGreaterThan(0);
      for (const d of ds) {
        expect(d.message).not.toMatch(bad);
        expect(d.message).toContain("g-boot-asis-type-unbuilt-s490");
        expect(d.message).toContain("E-TYPE-030");
      }
    });
  }
});

// ---- s490 r1 (review LOW-2): E-TYPE-025 does not stack on a report already made --------------------------------------
describe("LOW-2 — E-TYPE-025 over a value already blamed is not reported again", () => {
  test("a `match` over an untyped parameter (E-PARAM-TYPE-REQUIRED) — that report only", () => {
    expect(codes(P("    function f(p) -> int {\n        return match p {\n            1 :> 1,\n            _ :> 0\n        };\n    }"))).toEqual(["E-PARAM-TYPE-REQUIRED"]);
  });
  test("a `match` over a loop binder of a refused iterable (an undeclared cell) — that report only", () => {
    expect(codes(P("    function f() -> int {\n        for (const x of @nope) {\n            return match x {\n                1 :> 1,\n                _ :> 0\n            };\n        }\n        return 0;\n    }"))).toEqual(["E-STATE-UNDECLARED"]);
  });
  test("the condition rule is unchanged: an `if` over an untyped parameter is still reported (S460, slice-m2/typer-s460)", () => {
    expect(codes(P("    function f(p) -> int {\n        if (p) { return 1; }\n        return 0;\n    }"))).toEqual(["E-PARAM-TYPE-REQUIRED", "E-COND-NOT-BOOLEAN"]);
  });
});

// ---- s490 r1 (review LOW-3): pins for the review's surviving mutants O1, O2, O11, O12 --------------------------------
describe("LOW-3 — the pins", () => {
  test("O11: `let v: asIs = ?{…}` takes no row type from its initializer (`written` counts `asIs`) — rebinding it to an `int` is clean", () => {
    const src = "<program db=\"./app.db\">\n    let <r:int=0/>\n    function both() -> int {\n        let v: asIs = ?{`SELECT a FROM log`}.get() !{ _ :> { return 0; } };\n        v = 5;\n        return 1;\n    }\n    <main>\n        <button id=\"b\" onclick={ @r = both() !{ _ :> 9, }; }>b</button>\n        <p id=\"r\">${@r}</p>\n    </main>\n</program>\n";
    expect(codes(src)).toEqual([]);
  });
  test("O12: a `match` over a CHOICE (`int | string`, resolved) is not E-TYPE-025 — only an unresolved subject is", () => {
    expect(codes(P("    function f(c: bool) -> int {\n        const x = c ? 1 : \"s\";\n        return match x {\n            1 :> 1,\n            _ :> 0\n        };\n    }"))).not.toContain("E-TYPE-025");
  });
  test("O1: a user type or declaration named `asIs` is refused where it is written (§14.7: `asIs` is a keyword)", () => {
    const t = P("    type asIs:struct = { a: int }\n    function f() -> int {\n        const v: asIs = { a: 1 };\n        return v.a;\n    }");
    const r = errs(t);
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(at(t, r[0])).toBe("type asIs:struct = { a: int }");
    expect(r[0].message).toContain("§14.7");
    const d = "<program>\n    <asIs a:int=1/>\n    function f() -> int { return 1; }\n    <main><p>${f()}</p></main>\n</program>\n";
    expect(codes(d)).toEqual([UNS]);
  });
  test("O2: a method of an `asIs` local is answered once, by the call resolver (asIsMethodCall) — one report", () => {
    const r = errs(P("    function f() -> int {\n        const v: asIs = \"s\";\n        const t = v.trim();\n        return 0;\n    }"));
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(r[0].message).toContain("host call");
  });
});

// ---- s490 r2 (review of 0a145f356): asIs is STICKY — every value derived from it is it ---------------------------------
// The class (S489 lesson, close it, not the instance): anywhere the typer turned an `asIs` input into Unknown — or read
// `asIs` as equal to Unknown — the value reached a declared-type sink clean. Each probe below compiled clean on r1.
const G1 = "    function g() { const v: asIs = \"s\"; return v; }\n";
const GT = "    function g() { const v: asIs = [1, 2]; return v; }\n";
const MAIN = (use) => `    <main><p>\${${use}}</p></main>\n`;
const prog = (body, use = "f()") => `<program>\n${body}${MAIN(use)}</program>\n`;
const refusedAt = (src, text) => {
  const r = errs(src);
  expect(r.map((d) => d.code)).toEqual([UNS]);
  expect(at(src, r[0])).toBe(text);
  expect(r[0].message).toContain("`asIs`");
  expect(r[0].message).toContain("g-boot-asis-type-unbuilt-s490");
  return r[0];
};

describe("s490 r2 HIGH-1 — `asIs` is never the same type as Unknown: the fixed point does not settle an `asIs` local as Unknown (sameVT)", () => {
  for (const [name, body, text] of [
    ["y01 an alias of an untyped call, into an annotated local", G1 + "    function f() -> int {\n        const w = g();\n        const n: int = w;\n        return n;\n    }\n", "w"],
    ["y03 an alias of an untyped call, as a typed argument", G1 + "    function take(n: int) -> int { return n; }\n    function f() -> int {\n        const w = g();\n        return take(w);\n    }\n", "w"],
    ["y07 an alias of an untyped call, an arithmetic operand", G1 + "    function f() -> int {\n        const w = g();\n        const n: int = w * 2;\n        return n;\n    }\n", "w"],
    ["x26 an alias of an untyped call, a `+` operand", G1 + "    function f() -> int {\n        const w = g();\n        const n: int = w + 1;\n        return n;\n    }\n", "w"],
    ["z04 a `let` rebound to an untyped call", G1 + "    function f() -> int {\n        let w = 0;\n        w = g();\n        const n: int = w;\n        return n;\n    }\n", "w"],
    ["a10 a `let` initialized and rebound from an untyped call, returned typed", G1 + "    function h() -> int {\n        let w = g();\n        w = g();\n        return w;\n    }\n    function f() -> int { return h(); }\n", "w"],
    ["z07 an untyped function returning an alias of an untyped call", G1 + "    function h() { const w = g(); return w; }\n    function take(n: int) -> int { return n; }\n    function f() -> int { return take(h()); }\n", "h()"],
    ["h05 an alias of an untyped call, returned typed", G1 + "    function f() -> int {\n        const w = g();\n        return w;\n    }\n", "w"],
    ["a12 a chain of untyped functions and aliases", G1 + "    function h() { return g(); }\n    function k() { const a = h(); return a; }\n    function f() -> int { const z = k(); return z; }\n", "z"],
  ]) {
    test(name, () => { refusedAt(prog(body), text); });
  }
  test("e04 an alias of an untyped call in a handler, into a cell write", () => {
    refusedAt("<program>\n    let <c:int=0/>\n" + G1 + "    <main><button onclick={ const w = g(); @c = w; }>b</button><p>${@c}</p></main>\n</program>\n", "w");
  });
  test("a30 the same through a function a handler calls, an arithmetic operand", () => {
    refusedAt("<program>\n    function g() { const v: asIs = 1; return v; }\n    let <c:int=0/>\n    function f() { const w = g(); @c = w + 0; }\n    <main><button onclick={ f(); }>b</button><p>${@c}</p></main>\n</program>\n", "w");
  });
  test("a function one of whose returns is `asIs` returns `asIs`, a bare `return;` beside it notwithstanding (inferReturn)", () => {
    const src = prog("    function g(c: bool) { const v: asIs = \"s\"; if (c) { return; } return v; }\n    function take(n: int) -> int { return n; }\n    function f() -> int { return take(g(true)); }\n");
    const r = errs(src).filter((d) => d.code === UNS);
    expect(r.map((d) => at(src, d))).toEqual(["g(true)"]);
  });
});

describe("s490 r2 HIGH-2 — a part, an element, a callback's value or a call's result derived from `asIs` is `asIs`", () => {
  for (const [name, body, text, use = "f()"] of [
    ["x27 a `.map` whose callback gives it, into an annotated local", "    function f() -> int {\n        const v: asIs = \"s\";\n        const xs: int[] = [1, 2];\n        const ys: int[] = xs.map((k) => v);\n        return ys[0];\n    }\n", "(k) => v"],
    ["h01 the same, returned typed", "    function f() -> int[] {\n        const v: asIs = \"s\";\n        const xs: int[] = [1, 2];\n        return xs.map((k) => v);\n    }\n", "(k) => v", "f().length"],
    ["h02 a block callback returning it", "    function f() -> int[] {\n        const v: asIs = \"s\";\n        const xs: int[] = [1, 2];\n        const ys: int[] = xs.map((k) => { return v; });\n        return ys;\n    }\n", "(k) => { return v; }", "f().length"],
    ["x28 the mapped tape bound untyped, as a typed argument", "    function take(n: int[]) -> int { return n.length; }\n    function f() -> int {\n        const v: asIs = \"s\";\n        const xs: int[] = [1, 2];\n        const ys = xs.map((k) => v);\n        return take(ys);\n    }\n", "(k) => v"],
    ["a17 a `.map` of the mapped tape", "    function f() -> int[] {\n        const v: asIs = \"s\";\n        const xs: int[] = [1, 2];\n        const ys = xs.map((k) => v).map((j) => j);\n        return ys;\n    }\n", "(k) => v", "f().length"],
    ["a18 a `.filter` of the mapped tape", "    function f() -> int[] {\n        const v: asIs = \"s\";\n        const xs: int[] = [1, 2];\n        const ys = xs.map((k) => v);\n        const zs = ys.filter((j) => true);\n        return zs;\n    }\n", "(k) => v", "f().length"],
    ["a04 a `.filter` over an `asIs` receiver (an untyped call)", GT + "    function f() -> int[] {\n        const ys: int[] = g().filter((k) => true);\n        return ys;\n    }\n", "g()", "f().length"],
    ["a45 a `.filter` over an `asIs` alias, as a typed argument", GT + "    function take(n: int[]) -> int { return n.length; }\n    function f() -> int {\n        const w = g();\n        return take(w.filter((k) => true));\n    }\n", "w"],
    ["a56 an element of a `let` (a `string` by its initializer) rebound to an `asIs` value", G1 + "    function f() -> string {\n        let s = \"ab\";\n        s = g();\n        const t: string = s[0];\n        return t;\n    }\n", "s"],
    ["a58 a method of the same", G1 + "    function f() -> string {\n        let s = \"ab\";\n        s = g();\n        const t: string = s.trim();\n        return t;\n    }\n", "s"],
    ["a59 a `.map` of a `let` tape rebound to an `asIs` value", GT + "    function f() -> int[] {\n        let xs = [1, 2];\n        xs = g();\n        const ys: int[] = xs.map((k) => k);\n        return ys;\n    }\n", "xs", "f().length"],
  ]) {
    test(name, () => { refusedAt(prog(body, use), text); });
  }
  test("a member / element / method of a local written `: asIs` is the binder's one report — not carried on to a second (asIsBlamed)", () => {
    for (const [stmt, text] of [["const n: int = v[0];", "v[0]"], ["const n: int = v.x;", "v.x"], ["const t: string = v.trim();", "v.trim()"]]) {
      const src = P(`    function f() -> int {\n        const v: asIs = [1];\n        ${stmt}\n        return 0;\n    }`);
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([UNS]);
      expect(at(src, r[0])).toBe(text);
    }
  });
  test("a52 a call through an `asIs` alias: the binder's one refusal (a function VALUE is not callable here) — not a second", () => {
    const src = prog(G1 + "    function f() -> int {\n        const w = g();\n        const n: int = w(1);\n        return n;\n    }\n");
    const r = errs(src).filter((d) => d.code === UNS);
    expect(r.map((d) => at(src, d))).toEqual(["w(1)"]);
  });
  test("a predicate refused for giving an `asIs` value is that one report — the filter is not carried on to a second", () => {
    const src = P("    function f() -> int[] {\n        const v: asIs = true;\n        const xs: int[] = [1, 2];\n        return xs.filter((k) => v);\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(at(src, r[0])).toBe("v");
  });
  test("controls: the same shapes over a declared type — clean", () => {
    expect(codes(prog("    function f() -> int[] {\n        const s: int = 1;\n        const xs: int[] = [1, 2];\n        return xs.map((k) => s).filter((j) => true);\n    }\n", "f().length"))).toEqual([]);
    expect(codes("<program>\n    function g() -> int[] { return [1, 2]; }\n    function take(n: int) -> int { return n + 1; }\n    <main><ul><each in=g() as it key=it><li>${take(it)}</li></each></ul></main>\n</program>\n")).toEqual([]);
  });
});

describe("s490 r3 — `<each in=…>` over an `asIs` value is refused at the source (iteration is no allowed use); its row is not carried on", () => {
  const T = "    function take(n: int) -> int { return n + 1; }\n";
  for (const [name, src, text] of [
    ["e01 the item `as it`, as a typed argument", `<program>\n${GT}${T}    <main><ul><each in=g() as it><li>\${take(it)}</li></each></ul></main>\n</program>\n`, "g()"],
    ["e02 `@.`, as a typed argument", `<program>\n${GT}${T}    <main><ul><each in=g()><li>\${take(@.)}</li></each></ul></main>\n</program>\n`, "g()"],
    ["a06 the item, an arithmetic operand", `<program>\n${GT}    <main><ul><each in=g() as it><li>\${it + 1}</li></each></ul></main>\n</program>\n`, "g()"],
    ["a19 over an untyped function returning an alias of it", `<program>\n${GT}${T}    function rows() { const r = g(); return r; }\n    <main><ul><each in=rows() as it><li>\${take(it)}</li></each></ul></main>\n</program>\n`, "rows()"],
    ["a20 the item as the row `key` (a string or a number)", `<program>\n${GT}    <main><ul><each in=g() as it key=it><li>x</li></each></ul></main>\n</program>\n`, "g()"],
  ]) {
    test(name, () => { refusedAt(src, text); });
  }
  test("m04 iterating it with no sink is refused too (s490 r3: iteration is no allowed use — pa-ruled:S490-asis-allowed-uses-only)", () => {
    refusedAt(`<program>\n${GT}    <main><ul><each in=g()><li>x</li></each></ul></main>\n</program>\n`, "g()");
  });
});

describe("s490 r2 LOW-1 — the joins and the condition flag, pinned (review N1, N2, N3, N6, N7–N10)", () => {
  test("N1 `c ? not : v` (joinAbsent) into an annotated `int | not` local — refused", () => {
    refusedAt(P("    function f(c: bool) -> int | not {\n        const v: asIs = \"s\";\n        const n: int | not = c ? not : v;\n        return n;\n    }"), "v");
  });
  test("N2 a choice joined with it (joinOneOf) — refused by name, not E-TYPE-031 on the choice", () => {
    refusedAt(P("    function f(c: bool, d: bool) -> int {\n        const v: asIs = \"s\";\n        const n: int = c ? (d ? 1 : \"s\") : v;\n        return 0;\n    }"), "v");
  });
  test("N3 a partial join (a branch the typer could not type) joined with it (joinPartial) — refused", () => {
    const src = "<program kind=\"tool\" lang=\"ts\">\n    function f(c: bool, d: bool) -> int {\n        const x = _={ return 1 }=;\n        const v: asIs = 2;\n        const n: int = c ? (d ? 1 : x) : v;\n        return n;\n    }\n    function main() -> int { return f(true, true); }\n</program>\n";
    refusedAt(src, "v");
  });
  test("N6 the index of a tape WRITE (`xs[v] = 5`) is a sink — refused at `v`", () => {
    const src = P("    function f() -> int {\n        const v: asIs = 0;\n        let xs: int[free, replace] = [1, 2];\n        xs[v] = 5;\n        return xs.length;\n    }");
    const r = errs(src).filter((d) => d.code === UNS);
    expect(r.map((d) => at(src, d))).toEqual(["v"]);
  });
  const GB = "    function g() { const v: asIs = true; return v; }\n";
  for (const [name, src, text] of [
    ["N7 `show=${!g()}`", `<program>\n${GB}    <main><p show=\${!g()}>x</p></main>\n</program>\n`, "g()"],
    ["N8 `class:on=${!g()}`", `<program>\n${GB}    <main><p class:on=\${!g()}>x</p></main>\n</program>\n`, "g()"],
    ["N10 a `for (; !v; )` condition", P("    function f() -> int {\n        const v: asIs = true;\n        let n = 0;\n        for (; !v; ) { n = n + 1; }\n        return n;\n    }"), "v"],
    ["N9 a `rule=` guard `given (!g())` (§51.0.F.2)", `<program>\n${GB}    type Column:enum = { Todo, Doing, Done }\n    <column:Column=.Done single>\n    <Todo rule=.Doing/>\n    <Doing rule=.Done/>\n    <Done rule=(.Todo given (!g()) | .Doing)/>\n    </>\n    function reopen() { @column = .Todo; }\n    <main><p>\${@column}</p><button onclick=reopen()>r</button></main>\n</program>\n`, "g()"],
  ]) {
    test(`${name} is a condition (TEnv.cond): E-COND-NOT-BOOLEAN, not a sink refusal`, () => {
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual(["E-COND-NOT-BOOLEAN"]);
      expect(at(src, r[0])).toBe(text);
    });
  }
});

describe("s490 r2 LOW-2 — an imported type bound to the name `asIs` is refused at the import, as `type asIs` is (O1)", () => {
  const LIB = "export type Foo:struct = { a: int }\nexport function fnx() -> int { return 1; }\n";
  const feM = (files) => frontEnd(mods, files.map(([path, src]) => ({ path, src })), ENTRY).diags.filter((d) => d.severity === "Error");
  const app = (imp, body = "    function f() -> int { return 1; }\n") => `<program>\n    ${imp}\n${body}    <main><p>\${f()}</p></main>\n</program>\n`;
  test("`import { Foo as asIs }` — E-BOOTSTRAP-UNSUPPORTED at the import name, naming §14.7 and the gap", () => {
    const src = app("import { Foo as asIs } from \"./lib.scrml\";");
    const r = feM([["lib.scrml", LIB], [ENTRY, src]]);
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(at(src, r[0])).toBe("Foo as asIs");
    expect(r[0].message).toContain("§14.7");
    expect(r[0].message).toContain("g-boot-asis-type-unbuilt-s490");
  });
  test("a user DECLARATION imported as `asIs` (`import { card as asIs }`) — refused the same way", () => {
    const src = app("import { card as asIs } from \"./lib.scrml\";");
    const r = feM([["lib.scrml", "export <card a:int=1/>\n"], [ENTRY, src]]);
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(at(src, r[0])).toBe("card as asIs");
  });
  test("`export { Foo as asIs } from …` is refused at the re-export, and its `import { asIs }` at the import", () => {
    const mid = "export { Foo as asIs } from \"./lib.scrml\";\n";
    const src = app("import { asIs } from \"./mid.scrml\";");
    const r = feM([["lib.scrml", LIB], ["mid.scrml", mid], [ENTRY, src]]);
    expect(r.map((d) => `${d.code}@${d.file}`).sort()).toEqual([`${UNS}@${ENTRY}`, `${UNS}@mid.scrml`]);
  });
  test("controls: a FUNCTION imported as `asIs` is no type (not refused); a type imported under another name is clean", () => {
    expect(feM([["lib.scrml", LIB], [ENTRY, app("import { fnx as asIs } from \"./lib.scrml\";")]])).toEqual([]);
    expect(feM([["lib.scrml", LIB], [ENTRY, app("import { Foo as Foo2 } from \"./lib.scrml\";", "    function f() -> int { const v: Foo2 = { a: 1 }; return v.a; }\n")]])).toEqual([]);
  });
});

// ---- §66.12.6 rule 2: an `asIs` value has no grants ----------------------------------------------------------------
describe("§66.12.6 rule 2 — the host's in-place sequence mutations of an `asIs` local are E-WRITE-NOT-GRANTED", () => {
  const F = (stmt) => P(`    function f() -> int {\n        let v: asIs = [1];\n        ${stmt}\n        return 0;\n    }`);
  for (const m of ["v.push(2);", "v.unshift(2);", "v.splice(0, 1);", "v.sort();", "v.reverse();", "v.fill(0);", "v.copyWithin(0, 1);", "v.pop();", "v.shift();", "v[0] = 2;", "v.length = 0;"]) {
    test(`\`${m}\` — E-WRITE-NOT-GRANTED naming \`asIs\``, () => {
      const r = errs(F(m));
      expect(r.map((d) => d.code)).toEqual([NG]);
      expect(r[0].message).toContain("`asIs`");
      expect(r[0].message).toContain("§66.12.6 rule 2");
    });
  }
  for (const m of ["v.append(2);", "v.prepend(2);", "v.insert(0, 2);", "v.remove(0);"]) {
    test(`\`${m}\` — a host call there, not a tape edit: refused by name (not built)`, () => {
      const r = errs(F(m));
      expect(r.map((d) => d.code)).toEqual([UNS]);
      expect(r[0].message).toContain("host call");
    });
  }
  test("`v.x = 1` — a part write needs the part's type: refused by name", () => {
    const r = errs(F("v.x = 1;"));
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(r[0].message).toContain("`asIs`");
  });
  test("another method of it (`v.trim()`) is a host call: refused by name, naming `asIs`", () => {
    const r = errs(P("    function f() -> int {\n        const v: asIs = \"s\";\n        const t = v.trim();\n        return 0;\n    }"));
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(r[0].message).toContain("`asIs`");
  });
});

// ---- the positions still refused by name ---------------------------------------------------------------------------
describe("g-boot-asis-type-unbuilt-s490 — `asIs` outside a local's written type stays refused by name (INTERIM)", () => {
  for (const [what, src] of [
    ["a parameter", P("    function p(x: asIs) -> int { return 0; }")],
    ["a return type", P("    function r() -> asIs { return 1; }")],
    ["a struct field", "${\n    type T:struct = { a: asIs, b: string }\n}\n<program><p id=\"p\">ok</></>\n"],
    ["a tape element", P("    function u() -> int {\n        const xs: asIs[] = [];\n        return 0;\n    }")],
    ["a file-scope `const`", "${\n    const top: asIs = 1;\n}\n<program>\n    <main><p>x</p></main>\n</program>\n"],
    ["a `| not` member", P("    function u() -> int {\n        const m: asIs | not = not;\n        return 0;\n    }")],
  ]) {
    test(`${what} — E-BOOTSTRAP-UNSUPPORTED naming the gap`, () => {
      const r = errs(src);
      expect(r.map((d) => d.code)).toContain(UNS);
      const d = r.find((x) => x.code === UNS);
      expect(at(src, d)).toBe("asIs");
      expect(d.message).toContain("g-boot-asis-type-unbuilt-s490");
    });
  }
});

// ---- §66.12.6 rule 4: `xs = xs.slice(1)` is a shrink at the front ----------------------------------------------------
describe("§66.12.6 rule 4 — `xs = xs.slice(1)` is a shrink at the front (`shift`), not a `replace`", () => {
  const SLICE = "is not in the bootstrap — its built-in methods are";
  const real = (src) => errs(src).filter((d) => !(d.code === UNS && d.message.includes(SLICE)));
  const cell = (ty) => P(`    <xs:${ty}=([1, 2, 3])/>\n    function drop() {\n        @xs = @xs.slice(1);\n    }`);
  const local = (ty, v) => P(`    function f() -> int {\n        let a: ${ty} = [1, 2];\n        a = a.${v};\n        return 0;\n    }`);
  test("a cell granting `shift` (or `remove`): no grant error — only the tape `slice` refusal (INTERIM, unchanged)", () => {
    expect(real(cell("int[free, shift]"))).toEqual([]);
    expect(real(cell("int[free, remove]"))).toEqual([]);
    expect(errs(cell("int[free, shift]")).map((d) => d.code)).toEqual([UNS]);
  });
  test("a cell granting only `append` — E-WRITE-NOT-GRANTED naming the front shrink", () => {
    const r = real(cell("int[free, append]"));
    expect(r.map((d) => d.code)).toEqual([NG]);
    expect(r[0].message).toContain("a shrink at the front");
  });
  test("a fixed-length cell (`shift`, no `free`) — E-WRITE-INVARIANT: the shrink breaks the length", () => {
    expect(real(cell("int[shift]")).map((d) => d.code)).toEqual(["E-WRITE-INVARIANT"]);
  });
  test("a local: granted by `shift` / `remove`; refused under `append`; fixed length is E-WRITE-INVARIANT", () => {
    expect(real(local("int[free, shift]", "slice(1)"))).toEqual([]);
    expect(real(local("int[free, remove]", "slice(1)"))).toEqual([]);
    const r = real(local("int[free, append]", "slice(1)"));
    expect(r.map((d) => d.code)).toEqual([NG]);
    expect(r[0].message).toContain("a shrink at the front");
    expect(real(local("int[shift]", "slice(1)")).map((d) => d.code)).toEqual(["E-WRITE-INVARIANT"]);
  });
  test("only the spelling the SPEC names: `slice(2)`, `slice(0)`, `slice(1, 2)` and a computed `slice(n)` stay a `replace`", () => {
    for (const v of ["slice(2)", "slice(0)", "slice(1, 2)"]) {
      const r = real(local("int[free, shift]", v));
      expect(r.map((d) => d.code)).toEqual([NG]);
      expect(r[0].message).toContain("`replace`");
    }
    const src = P("    function f(n: int) -> int {\n        let a: int[free, shift] = [1, 2];\n        a = a.slice(n);\n        return 0;\n    }");
    expect(real(src).map((d) => d.code)).toEqual([NG]);
  });
  test("`slice` is a string method too: on a `string` cell or local it is a plain rebinding — clean, as on base", () => {
    expect(codes(PU("    let <name:string=\"abc\"/>\n    function drop() {\n        @name = @name.slice(1);\n    }", "@name"))).toEqual([]);
    expect(codes(P("    function f() -> string {\n        let s = \"abc\";\n        s = s.slice(1);\n        let t: string = \"abc\";\n        t = t.slice(1);\n        return s + t;\n    }"))).toEqual([]);
  });
  test("a local whose type the typer could not settle is not taken for a tape by `x = x.slice(1)` (no new refusal)", () => {
    const src = "<program kind=\"tool\" lang=\"ts\">\n    function main() -> int {\n        let rest = _={ return \"abc\" }=;\n        rest = rest.slice(1);\n        return 0;\n    }\n</program>\n";
    expect(codes(src)).not.toContain(NG);
  });
  test("of ANOTHER tape (`a = b.slice(1)`) is a `replace` of `a`, not a shrink of it", () => {
    const src = P("    function f() -> int {\n        const b: int[] = [1, 2];\n        let a: int[free, shift] = [1, 2];\n        a = b.slice(1);\n        return 0;\n    }");
    const r = real(src);
    expect(r.map((d) => d.code)).toEqual([NG]);
    expect(r[0].message).toContain("`replace`");
  });
});

// ---- s490 r3 (PR #2450 r2 review; pa-ruled:S490-asis-allowed-uses-only): the ALLOW-LIST -----------------------------
// Three review rounds each found an `asIs`-derived value reaching a sink through a carrier nobody listed (r2: a callback
// parameter over an `asIs` receiver). Inverted: an `asIs` value is accepted ONLY as (1) an untyped local's initializer,
// (2) an untyped `return`'s operand, (3) a condition, (4) an `==` / `!=` operand, (5) a presence test, (6) markup text /
// an attribute value / an SQL bound parameter. Every other use is refused by name at the use (asIsUses / AsIsPos).
// Each probe below is from ~/.cache/scrml/review/s490-2450rev-r2/p/ and compiled CLEAN at d2c264b42.
const ALLOW = "accepts an `asIs` value only as";
describe("s490 r3 — every r2-review probe is refused at the use (a method / host call on it is no allowed use)", () => {
  for (const [name, src, text] of [
    ["f03-cb-param-filter", "<program>\n    function take(n: int) -> boolean { return n > 0; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() -> int {\n        const w = g();\n        const ys = w.filter((k) => take(k));\n        return 0;\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["f07-cb-param-g-direct", "<program>\n    function take(n: int) -> boolean { return n > 0; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() -> int {\n        const ys = g().filter((k) => take(k));\n        return 0;\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "g()"],
    ["f08-cb-param-map-used-untyped", "<program>\n    function take(n: int) -> int { return n * 2; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() {\n        const w = g();\n        const ys = w.map((k) => take(k));\n        return ys;\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["f09-cb-param-each-handler", "<program>\n    function take(n: int) -> int { return n * 2; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() -> boolean {\n        const w = g();\n        return w.some((k) => take(k) > 1) == true;\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["g-cb-map", "<program>\n    function take(n: int) -> int { return n * 2; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() {\n        const w = g();\n        const ys = w.map((k) => take(k));\n        return ys;\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["g-direct-g-map", "<program>\n    function take(n: int) -> int { return n * 2; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() {\n        return g().map((k) => take(k));\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "g()"],
    ["g-block", "<program>\n    function take(n: int) -> int { return n * 2; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() {\n        const w = g();\n        return w.map((k) => { return take(k); });\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["g-cb-typed-param", "<program>\n    function take(n: int) -> int { return n * 2; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() {\n        const w = g();\n        return w.map((k: int) => take(k));\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["i08-cb-param-to-typed-local", "<program>\n    function g() { const v: asIs = [1]; return v; }\n    function f() {\n        const w = g();\n        return w.map((k) => { const n: int = k; return n; });\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["g-arith", "<program>\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() {\n        const w = g();\n        return w.map((k) => k + 1);\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["j04-each-row-map-attr", "<program>\n    function take(n: int) -> int { return n; }\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() {\n        return g().map((k) => k * 2);\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "g()"],
    ["g-rel", "<program>\n    function g() { const v: asIs = [1, 2]; return v; }\n    function f() {\n        const w = g();\n        return w.filter((k) => k > 1);\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "w"],
    ["i04-cb-param-each-inner", "<program>\n    function take(n: int) -> int { return n; }\n    function g() { const v: asIs = [[1], [2]]; return v; }\n    <main><ul><each in=g() as row><li>${row.map((k) => take(k))}</li></each></ul></main>\n</program>\n", "g()"],
    ["i05-cb-param-tern-recv", "<program>\n    function take(n: int) -> int { return n; }\n    function g() { const v: asIs = [1]; return v; }\n    function f(c: boolean) {\n        const xs: int[] = [1];\n        return (c ? xs : g()).map((k) => take(k));\n    }\n    <main><p>${f(true)}</p></main>\n</program>\n", "g()"],
    ["j05-cb-param-compare-eq-and-take", "<program>\n    function take(n: string) -> string { return n; }\n    function g() { const v: asIs = [\"a\"]; return v; }\n    function f() {\n        return g().map((k) => take(k));\n    }\n    <main><p>${f()}</p></main>\n</program>\n", "g()"],
  ]) {
    test(name, () => {
      const r = errs(src).filter((d) => d.code === UNS);
      expect(r.length).toBeGreaterThan(0);
      expect(at(src, r[0])).toBe(text);
      expect(r[0].message).toContain("g-boot-asis-type-unbuilt-s490");
    });
  }
  test("p13 (r0): a callback whose value is `asIs`, as an argument (`xs.map((k) => v)`), is refused — no longer a no-sink pass", () => {
    const src = P("    function f() -> int {\n        const v: asIs = [1, 2];\n        const xs: int[] = [1, 2];\n        const ys = xs.map((k) => v);\n        return 0;\n    }");
    refusedAt(src, "(k) => v");
  });
});

describe("s490 r3 — the uses no allowed position names are refused by name (each, one report)", () => {
  const H = "    function g() { const v: asIs = [1, 2]; return v; }\n";
  const fnp = (body) => prog(H + `    function f() {\n${body}\n    }\n`);
  for (const [name, src, text, gap, code] of [
    // (a method, member or element of a local the binder cannot type is the binder's one refusal, at the whole
    // expression — rooted at `w`, so not reported again; errAtSpan)
    ["a method call on it", fnp("        const w = g();\n        const n = w.indexOf(1);\n        return n;"), "w.indexOf(1)", false],
    ["a member read", fnp("        const w = g();\n        const n = w.length;\n        return n;"), "w.length", false],
    ["an element read", fnp("        const w = g();\n        const n = w[0];\n        return n;"), "w[0]", false],
    ["an argument of an untyped-parameter-free host call", fnp("        const w = g();\n        log(w);\n        return 0;"), "w"],
    ["a spread", fnp("        const w = g();\n        const xs = [...w];\n        return xs;"), "...w"],
    ["a tape literal element", fnp("        const w = g();\n        const xs = [w];\n        return xs;"), "w"],
    ["a struct field value", prog(H + "    type T:struct = { a: int }\n    function f() -> int {\n        const w = g();\n        const t: T = { a: w };\n        return t.a;\n    }\n"), "w"],
    ["`for … of` iteration", fnp("        for (const x of g()) { }\n        return 0;"), "g()"],
    ["`<each in=…>` iteration", `<program>\n${H}    <main><ul><each in=g()><li>x</li></each></ul></main>\n</program>\n`, "g()"],
    ["an arithmetic operand", fnp("        const w = g();\n        const z = w + 1;\n        return z;"), "w"],
    ["a relational operand", fnp("        const w = g();\n        const z = w < 1;\n        return z;"), "w"],
    ["unary `-`", fnp("        const w = g();\n        const z = -w;\n        return z;"), "w"],
    ["`!` outside a condition", fnp("        const w = g();\n        const z = !w;\n        return z;"), "w"],
    ["`&&` outside a condition", fnp("        const w = g();\n        const z = w && true;\n        return z;"), "w"],
    ["a `??` operand", fnp("        const w = g();\n        const z = w ?? 1;\n        return z;"), "w"],
    ["a ternary arm outside a condition", prog(H + "    function f(c: bool) {\n        const z = c ? g() : 1;\n        return z;\n    }\n", "f(true)"), "g()"],
    ["a `match` arm's value", prog(H + "    function f(c: int) {\n        const z = match c {\n            1 :> g(),\n            _ :> 2\n        };\n        return z;\n    }\n", "f(1)"), "g()"],
    ["an annotated binding (`: asIs` included)", fnp("        const w: asIs = g();\n        return w;"), "g()"],
    ["a logic template slot (the text sink's own refusal of an unresolved value, E-TEXT-NON-PRIMITIVE)", fnp("        const w = g();\n        return `a${w}`;"), "w", false, "E-TEXT-NON-PRIMITIVE"],
    ["a bound loop's lifted element", fnp("        const ys = for (const i of [1, 2]) { lift g(); };\n        return ys;"), "g()"],
    ["a field write into it", prog(H + "    function f() -> int {\n        const w = g();\n        w.a = 1;\n        return 0;\n    }\n"), "w.a", false],
    ["a `key=`", `<program>\n${H}    <main><ul><each in=[1, 2] key=g()><li>x</li></each></ul></main>\n</program>\n`, "g()"],
  ].map(([n, s2, t, g = true, c = UNS]) => [n, s2, t, g, c])) {
    test(name, () => {
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([code]);
      expect(at(src, r[0])).toBe(text);
      if (gap) expect(r[0].message).toContain("g-boot-asis-type-unbuilt-s490");
    });
  }
  test("the refusal names the six allowed uses and does not teach binding to a typed local", () => {
    const r = errs(prog(H + "    function f(c: bool) {\n        const z = c ? g() : 1;\n        return z;\n    }\n", "f(true)"));
    expect(r[0].message).toContain(ALLOW);
    expect(r[0].message).toContain("E-TYPE-030");
    expect(r[0].message).not.toMatch(/bind it to a local|narrow it first|Narrow the value/);
  });
});

describe("s490 r3 — the six allowed uses stay accepted", () => {
  const H = "    function g() { const v: asIs = [1, 2]; return v; }\n";
  for (const [name, src] of [
    ["(1) an untyped local's initializer, and rebinding an untyped `let` to it", prog(H + "    function f() {\n        const w = g();\n        let a = 1;\n        a = g();\n        return w;\n    }\n")],
    ["(2) an untyped `return`'s operand (also a block callback's untyped `return`)", prog(H + "    function f() { return g(); }\n")],
    ["(4) an `==` / `!=` operand (W-EQ-001, a warning)", prog(H + "    function f() -> bool {\n        const w = g();\n        return w == 1 || w != 2;\n    }\n")],
    ["(5) a presence test (`is given`, `is not`, `given`)", prog(H + "    function f() -> int {\n        const w = g();\n        given w :> { return 1; }\n        if (w is not) { return 2; }\n        if (g() is given) { return 3; }\n        return 0;\n    }\n")],
    ["(6) a markup text slot, an attribute value, a gather's `lift`, a handler call (its value discarded)", `<program>\n${H}    <main><p title=\${g()}>\${g()}</p>\${ for (const i of [1]) { lift g(); } }<button onclick=\${g()}>b</button></main>\n</program>\n`],
    ["(6) an SQL bound parameter (r0 probe w02)", "<program db=\"./app.db\">\n    let <r:int=0/>\n    function both() -> int {\n        const v: asIs = \"x'); DROP TABLE log; --\";\n        ?{`INSERT INTO log (a) VALUES (${v})`}.run() !{ _ :> { return 0; } };\n        return 1;\n    }\n    <main>\n        <button id=\"b\" onclick={ @r = both() !{ _ :> 9, }; }>b</button>\n        <p id=\"r\">${@r}</p>\n    </main>\n</program>\n"],
    ["a call statement whose value is discarded", prog(H + "    function f() -> int {\n        g();\n        return 0;\n    }\n")],
  ]) {
    test(name, () => {
      expect(codes(src)).toEqual([]);
    });
  }
  test("(3) a condition — `if`, a `for` condition, a ternary test, `!` / `&&` / `||` / a ternary's arms inside one, `if=` / `show=` / `class:` — is the condition rule's (E-COND-NOT-BOOLEAN), never an allow-list refusal", () => {
    const src = `<program>\n${H}    function f(r: bool) -> int {\n        if (g()) { return 1; }\n        if (!g() || (r && g())) { return 2; }\n        if (r ? g() : r) { return 3; }\n        for (; g(); ) { return 4; }\n        return g() ? 5 : 0;\n    }\n    <main><p if=g() show=g() class:on=g()>\${f(true)}</p></main>\n</program>\n`;
    const r = errs(src);
    expect(r.length).toBe(9);
    expect([...new Set(r.map((d) => d.code))]).toEqual(["E-COND-NOT-BOOLEAN"]);
  });
  test("the five condition/unresolved-* conformance cases give exactly their expected codes", () => {
    const { readFileSync } = require("node:fs");
    const { join } = require("node:path");
    const root = join(import.meta.dir, "..", "..", "..", "conformance", "cases", "condition");
    for (const c of ["unresolved-call-markup-neg", "unresolved-call-neg", "unresolved-operand-markup-neg", "unresolved-operand-not-neg", "unresolved-ternary-arm-neg"]) {
      const src = readFileSync(join(root, c, "case.scrml"), "utf8");
      const exp = JSON.parse(readFileSync(join(root, c, "expected.json"), "utf8")).expect;
      const got = codes(src);
      expect([...new Set(got)]).toEqual(exp.codes);
      expect(got.length).toBe(exp.codeCounts["E-COND-NOT-BOOLEAN"]);
    }
  });
});

describe("s490 r3 — one report per fault (asIsBlamed / errAtSpan, r2 review LOW-1 and O6)", () => {
  test("O6: an Error in a SIBLING operand does not suppress the refusal (only one inside the `asIs` operand's own span does)", () => {
    const src = P("    function take(n: int[]) -> int { return n.length; }\n    function f() -> int {\n        const v: asIs = 1;\n        const xs: int[] = [1, 2];\n        return take(xs.map((k) => k == zz ? v : v));\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-SCOPE-001", UNS, UNS]);
    expect(r.slice(1).map((d) => at(src, d))).toEqual(["v", "v"]);
  });
  test("LOW-1: an Error in ANOTHER file lying inside this file's operand offsets does not blame it (`d.file == env.file`) — without the check the program compiled", () => {
    // lib's E-TYPE-031 (at `"s"`, offset ~342) lies inside the app's `asIs` operand `g("xxx…")` (offsets ~150–955)
    const lib = "// " + "y".repeat(300) + "\nexport function bad() -> int { return \"s\"; }\n";
    const src = "<program>\n    import { bad } from \"./lib.scrml\";\n    function g(s: string) { const v: asIs = [1, 2]; return v; }\n    function f() {\n        const z = g(\"" + "x".repeat(800) + "\") + bad();\n        return z;\n    }\n    <main><p>${f()}</p></main>\n</program>\n";
    const ds = frontEnd(mods, [{ path: "lib.scrml", src: lib }, { path: ENTRY, src }], ENTRY).diags.filter((d) => d.severity === "Error");
    expect(ds.filter((d) => d.file === "lib.scrml").map((d) => d.code)).toEqual(["E-TYPE-031"]);
    const mine = ds.filter((d) => d.file === ENTRY);
    expect(mine.map((d) => d.code)).toEqual([UNS]);
    expect(at(src, mine[0]).startsWith("g(\"xxx")).toBe(true);
  });
  test("a refused `asIs` use is not carried on: `[v]` / `c ? v : 1` / `g() !{…}` is the one report, not again where it goes", () => {
    for (const [body, text] of [
      ["        const v: asIs = 1;\n        const xs = [v];\n        const n: int[] = xs;\n        return 0;", "v"],
      ["        const v: asIs = 1;\n        const z = true ? v : 1;\n        const n: int = z;\n        return n;", "v"],
    ]) {
      const src = P(`    function f() -> int {\n${body}\n    }`);
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([UNS]);
      expect(at(src, r[0])).toBe(text);
    }
  });
});

describe("s490 r3 — mutant pins (one report per fault; a refused use is not carried on)", () => {
  const GF = "    type E:enum = { Bad }\n    function g(c: bool)! E {\n        const v: asIs = 1;\n        if (c) { fail E.Bad; }\n        return v;\n    }\n";
  test("`!{}` over a failable call whose success value is `asIs` is refused at the subject (no later use needed)", () => {
    refusedAt(prog(GF + "    function f() -> int {\n        const w = g(true) !{ _ :> 3 };\n        return 0;\n    }\n"), "g(true)");
  });
  test("its `.Ok(x)` binder is not carried on as `asIs` — `match g(true) { .Ok(x) :> take(x), … }` is one report, at the subject", () => {
    refusedAt(prog(GF + "    function take(n: int) -> int { return n; }\n    function f() -> int {\n        return match g(true) {\n            .Ok(x) :> take(x),\n            .Bad :> 0\n        };\n    }\n"), "g(true)");
  });
  test("rebinding a local written `: asIs` to an `asIs` value is an annotated binding — refused at the value", () => {
    refusedAt(prog(GT + "    function f() -> int {\n        let v: asIs = 1;\n        const w = g();\n        v = w;\n        return 0;\n    }\n"), "w");
  });
  test("a nested part write of a local written `: asIs` (`v.a.b = 1`) is the binder's one report — not again at `v`", () => {
    refusedAt(P("    function f() -> int {\n        let v: asIs = [1];\n        v.a.b = 1;\n        return 0;\n    }"), "v.a.b");
  });
  test("a bare `w;` discards its value: the statement rule's E-STMT-NO-EFFECT, not an `asIs` refusal", () => {
    expect(codes(prog(GT + "    function f() -> int {\n        const w = g();\n        w;\n        return 0;\n    }\n"))).toEqual(["E-STMT-NO-EFFECT"]);
  });
});

describe("s490 r3 LOW-2 — O9: a DECLARATION re-exported as `asIs` is refused at the re-export", () => {
  test("`export { card as asIs } from …` — E-BOOTSTRAP-UNSUPPORTED in the re-exporting file", () => {
    const mid = "export { card as asIs } from \"./lib.scrml\";\n";
    const src = "<program>\n    import { asIs } from \"./mid.scrml\";\n    function f() -> int { return 1; }\n    <main><p>${f()}</p></main>\n</program>\n";
    const r = frontEnd(mods, [{ path: "lib.scrml", src: "export <card a:int=1/>\n" }, { path: "mid.scrml", src: mid }, { path: ENTRY, src }], ENTRY).diags.filter((d) => d.severity === "Error");
    const m = r.filter((d) => d.file === "mid.scrml");
    expect(m.map((d) => d.code)).toEqual([UNS]);
    expect(mid.slice(m[0].span.start, m[0].span.end)).toBe("card as asIs");
    expect(m[0].message).toContain("§14.7");
  });
});
