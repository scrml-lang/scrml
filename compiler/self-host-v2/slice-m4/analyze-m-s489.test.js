// analyze-m-s489.test.js — lane s489-analyze-m: the #2394 review LOWs on lane s489-analyze-l's reflection-writer cut
// (analyze.scrml objCutBlock / objCutExpr / reflectWrite).
//
// SPEC:
//   §14.3    "An index write that builds an object by key — `const o = {}; o[k] = v;` … SHALL be a compile error,
//            `E-DYNAMIC-KEY-NOT-IN-SCRML`, reported once, at the write's `[`, where the key is not a literal and the
//            receiver is an object value the program built (an object literal, or a value of a struct type)."
//            (ruling:user-voice-scrml.md-S489-dynamic-keys-map; code pa-ruled:S489-dynamic-key-code)
//
// "`o.a` holds an object literal" is a CLAIM about what the receiver holds at the write. Anything in scope that may
// replace the field withdraws it (fail closed); the write is refused either way, under its earlier code. Every
// program here is refused — what moves is which code the index write gets.
//
// L5 / L6 — `const O = globalThis.Object; O.assign(o, …)` and `Object.defineProperties(o, …)` were cut but pinned by
//           no test (#2394 mutants R5, R9 survived). Pinned.
// L4      — an alias of `Object` / a writer bound OUTSIDE the scope (an enclosing block, file scope / a body-top run,
//           an outer binding declared later) kept the claim. Fixed: each bare name read in the scope is judged by
//           what it may hold (nameCarries); the global object read other than as its step to `Object` / `Reflect`
//           cuts too (isGlobalObj).
// L1 / L2 / L3 — over-cuts: a step named `Object` on a local holding a writer-free literal (`o.Object`), a bare
//           `Object` that a typed parameter shadows, and `Object?.keys(o)` (its presence test read `Object` a
//           second time) cut. Fixed; their fail-closed neighbours (`x.Object.assign`, an untyped parameter named
//           `Object`, a nested binder named `Object`) still cut.
// N1 / N2 — a spread call, an optional call and `delete` are parse-error placeholders holding none of their code,
//           so the walk missed the writer; `Reflect.deleteProperty`, `Object.setPrototypeOf`, `o.__defineGetter__`
//           were not writers. Fixed: a placeholder cuts every field; the writers are read.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const errs = (src) => fe(src).diags.filter((d) => d.severity === "Error");
const prog = (b) => `<program>\n${b}\n</program>\n`;
const at = (src, d) => src.slice(d.span.start, d.span.end);
const pairs = (src) => errs(src).map((d) => d.code + " @" + at(src, d));
const DK = "E-DYNAMIC-KEY-NOT-IN-SCRML";
const SC = "E-TYPE-STRUCT-CONTEXT";
const SINK = "E-LOGIC-EXECUTABLE-SINK";
const FN = (body, sig = "function one(k: string) -> int") => prog(`    ${sig} {\n${body}\n        return 1;\n    }\n    <p>\${one("a")}</p>`);
const O = "        const o = { a: { b: 1 } };\n";
const W = "\n        o.a[k] = 1;";

// the claim withdrawn: the write keeps its earlier refusal, and the field's literal reports again
const isCut = (src) => {
  const ps = pairs(src);
  expect(ps).not.toContain(DK + " @[k]");
  expect(ps).toContain(SINK + " @o.a[k] = 1");
  expect(ps).toContain(SC + " @{ b: 1 }");
};
// the claim kept
const isKept = (src) => {
  const ps = pairs(src);
  expect(ps).toContain(DK + " @[k]");
  expect(ps).not.toContain(SC + " @{ b: 1 }");
};
const cut = (stmt, sig) => isCut(FN(O + stmt + W, sig));
const kept = (stmt, sig) => isKept(FN(O + stmt + W, sig));

// ---- L5 / L6 ----------------------------------------------------------------------------------------------------------
describe("L5/L6: `globalThis.Object` bound to a name, and `Object.defineProperties`", () => {
  test("`const O = globalThis.Object; O.assign(o, …)` (a step named `Object` is the global's root)", () => {
    cut("        const O = globalThis.Object;\n        O.assign(o, { a: [1] });");
  });
  test("a step named `Object` on any other receiver is read as the global's too, fail closed (`k.Object`)", () => {
    cut("        const O = k.Object;\n        O.assign(o, { a: [1] });");
    cut("        const O = window[\"Object\"];\n        O.assign(o, { a: [1] });");
  });
  test("`Object.defineProperties(o, …)` and `Reflect.defineProperty(o, …)` are writers", () => {
    cut("        Object.defineProperties(o, { a: { value: [1] } });");
    cut("        Reflect.defineProperty(o, \"a\", { value: [1] });");
  });
});

// ---- L4 ---------------------------------------------------------------------------------------------------------------
describe("L4: an alias bound outside the scope of `o`", () => {
  test("in an enclosing block: `const O = Object` / `const f = Object.assign`", () => {
    isCut(FN("        const O = Object;\n        if (k == \"x\") {\n" + O + "            O.assign(o, { a: [1] });\n            o.a[k] = 1;\n        }"));
    isCut(FN("        const f = Object.assign;\n        if (k == \"x\") {\n" + O + "            f(o, { a: [1] });\n            o.a[k] = 1;\n        }"));
  });
  test("at file scope (a body-top run's constant)", () => {
    isCut(prog("    ${ const AS = Object.assign; }\n    function one(k: string) -> int {\n" + O + "        AS(o, { a: [1] });" + W + "\n        return 1;\n    }\n    <p>${one(\"a\")}</p>"));
  });
  test("an untyped parameter (a function value from the caller)", () => {
    cut("        f(o, { a: [1] });", "function one(k: string, f) -> int");
  });
  test("an outer binding declared after the scope (a closure reads it)", () => {
    isCut(FN("        const g = () => {\n" + O + "            F(o, { a: [1] });\n            o.a[k] = 1;\n        };\n        const F = Object.assign;"));
  });
  test("the global object read other than as its step to `Object` / `Reflect` (`globalThis[k]`)", () => {
    cut("        const O = globalThis[k];\n        O.assign(o, { a: [1] });");
    cut("        const g = window;");
  });
  test("control: outer bindings of a known scrml type, a writer-free literal, a host namespace — nothing cut", () => {
    isKept(FN("        const n: int = 2;\n        if (k == \"x\") {\n" + O + "            const m = n + 1;\n            o.a[k] = 1;\n        }"));
    kept("        const m = Math.max(1, 2);");
    kept("        const ks = globalThis.Object.keys(o);");
    kept("        const ks = globalThis[\"Object\"].keys(o);");
    kept("        const xs = [1, 2];\n        for (const x of xs) {\n            const y = x;\n        }");
    kept("        const f = (x) => x + 1;");
  });
  test("control: a file-scope constant that is plain data (an object literal of literals) cuts nothing", () => {
    isKept(prog("    ${ const cfg = { n: 1 }; }\n    function one(k: string) -> int {\n" + O + "        const m = cfg.n;" + W + "\n        return 1;\n    }\n    <p>${one(\"a\")}</p>"));
  });
});

// ---- L1 / L2 / L3 -----------------------------------------------------------------------------------------------------
describe("L1/L2/L3: `Object` that is not the global cuts nothing", () => {
  test("L1: a step named `Object` on the local's own writer-free literal (`o.Object`)", () => {
    isKept(FN("        const o = { a: { b: 1 }, Object: 1 };\n        const z = o.Object;" + W));
  });
  test("L1, fail closed: a step named `Object` on a binding not followed here (`x.Object.assign`) still cuts", () => {
    isCut(FN(O + "        const x = { Object: { assign: 1 } };\n        const z = x.Object.assign;" + W));
  });
  test("L1, fail closed: a nested binder named like the local (`(o) => o.Object`) is not the local", () => {
    cut("        const h = (o) => o.Object;");
  });
  test("L2: a bare `Object` that a parameter of a known type shadows", () => {
    expect(pairs(FN(O + "        const z = Object;" + W, "function one(k: string, Object: int) -> int"))).toContain(DK + " @[k]");
  });
  test("L2, fail closed: an untyped parameter `Object`, or a nested binder `Object`, still cuts", () => {
    isCut(FN(O + "        const z = Object;" + W, "function one(k: string, Object) -> int"));
    cut("        const h = (Object) => 1;\n        const z = Object;", "function one(k: string, Object: int) -> int");
  });
  test("L3: `Object?.keys(o)` is a read (its presence test reads the same `Object`)", () => {
    kept("        const ks = Object?.keys(o);");
  });
  test("L3, still a writer: `Object?.assign(o, …)`", () => {
    cut("        Object?.assign(o, { a: [1] });");
  });
});

// ---- N1 / N2 ----------------------------------------------------------------------------------------------------------
describe("N1/N2: writers the walk could not see", () => {
  test("a spread call, an optional call, `delete` — parse-error placeholders, cut", () => {
    cut("        Object.assign(...[o, { a: [1] }]);");
    cut("        delete o.a;");
    // the optional call's refusal is a parse error that withholds the literal's E-TYPE-STRUCT-CONTEXT either way
    const ps = pairs(FN(O + "        Object.assign?.(o, { a: [1] });" + W));
    expect(ps).toEqual(["E-BOOTSTRAP-UNSUPPORTED @?.(", SINK + " @o.a[k] = 1"]);
  });
  test("`Reflect.deleteProperty`, `Object.setPrototypeOf` / `Reflect.setPrototypeOf`, a prototype write", () => {
    cut("        Reflect.deleteProperty(o, \"a\");");
    cut("        Object.setPrototypeOf(o, { a: [1] });");
    cut("        Reflect.setPrototypeOf(o, { a: [1] });");
    cut("        o.__proto__ = { a: [1] };");
  });
  test("`o.__defineGetter__` / `__defineSetter__`, `o.constructor.assign`, `Array.prototype.….call(o, …)`", () => {
    cut("        o.__defineGetter__(\"a\", () => [1]);");
    cut("        o.__defineSetter__(\"a\", (v) => 1);");
    cut("        o.constructor.assign(o, { a: [1] });");
    cut("        const C = o.constructor;\n        C.assign(o, { a: [1] });");
    cut("        Array.prototype.push.call(o, 1);");
  });
  test("a refused `typeof` is the same placeholder and cuts too (the walk cannot tell them apart)", () => {
    cut("        const t = typeof Object;");
  });
  test("control: reads of the reflection API and of `Array` cut nothing", () => {
    kept("        const n = Object.keys(o).length;");
    kept("        for (const e of Object.entries(o)) { }");
    kept("        Object.freeze(o);");
    kept("        const t = Array.isArray(o);");
    kept("        const t = Object.prototype.toString.call(o);");
  });
});
