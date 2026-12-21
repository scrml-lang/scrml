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
    // (`Object.freeze(o)` cuts since s490-analyze-m-r1: `freeze` returns its argument — `Object.freeze(Object)` is
    // `Object` — so its step is no read; pinned below)
    kept("        const t = Array.isArray(o);");
    kept("        const t = Object.prototype.toString.call(o);");
  });
});

// ---- s490-analyze-m-r1: #2399 review LOW-1..LOW-3, surviving mutants O1 O4 O6 O7 O18 -----------------------------------
// LOW-1 — a step from `Object` / `Reflect` counted as a READ whatever it named, so `Object.valueOf()` (which returns
//         `Object`) balanced its root and `.assign` on the result was missed. Now only rootReadStep's members are reads.
// LOW-2 — `p.Object` on a local whose literal's `Object` field was written (`p.Object = getO()`) was not a root.
// LOW-3 — a chain based on an inert host name (`Math`, `JSON`, `Date`, `Array`) with a computed, `constructor` or
//         `prototype` step escaped the cut (`Math[kk]` may be `Object`; `Array[kp].push.call(o, …)`).
describe("s490-analyze-m-r1 LOW-1: a step from a root is a read only for a member that writes nothing and returns no root", () => {
  test("`valueOf` returns the root itself — inline, aliased, on `Reflect`, optional, through `prototype.valueOf.call`", () => {
    cut("        Object.valueOf().assign(o, { a: [1] });");                                                    // r01
    cut("        const O = Object.valueOf();\n        O.assign(o, { a: [1] });");                              // r02
    cut("        const R = Reflect.valueOf();\n        R.set(o, \"a\", [1]);");                                 // r03
    cut("        const O = Object.prototype.valueOf.call(Object.valueOf());\n        O.assign(o, { a: [1] });"); // r11
    cut("        const O = Object?.valueOf();\n        O.assign(o, { a: [1] });");                              // r12
  });
  test("a literal holding `Object.valueOf()` under the field `Object`, read as `p.Object` (r09)", () => {
    isCut(FN("        const p = { Object: Object.valueOf() };\n" + O + "        const O2 = p.Object;\n        O2.assign(o, { a: [1] });" + W));
  });
  test("members returning their argument, a member's value or a new prototype chain: `freeze`, descriptors, `Reflect.get`, `create`, `getPrototypeOf`", () => {
    cut("        Object.freeze(o);");
    cut("        const d = Object.getOwnPropertyDescriptor(Object, \"assign\");");
    cut("        const f = Reflect.get(Object, \"assign\");");
    cut("        const p = Object.create(Object);");
    cut("        const p = Object.getPrototypeOf(o);");
    cut("        const P = Object.prototype;");
  });
  test("control: the read-only members cut nothing (`keys`, `values`, `entries`, `getOwnPropertyNames`, `is`, `isFrozen`, `Reflect.has` / `ownKeys`, `Object.prototype.hasOwnProperty.call`)", () => {
    kept("        const n = Object.keys(o).length;");
    kept("        const vs = Object.values(o);");
    kept("        const es = Object.entries(o);");
    kept("        const ns = Object.getOwnPropertyNames(o);");
    kept("        const t = Object.is(o, o);");
    kept("        const t = Object.isFrozen(o);");
    kept("        const t = Reflect.has(o, \"a\");");
    kept("        const ks = Reflect.ownKeys(o);");
    kept("        const t = Object.prototype.hasOwnProperty.call(o, \"a\");");
    kept("        const t = Object.prototype.toString.call(o);");
  });
  test("a `prototype.toString` step is a read only on a root's `prototype` (`o.prototype.toString` balances no bare `Object`)", () => {
    cut("        const O = Object;\n        const t = o.prototype.toString;");
  });
  test("only the listed `Object.prototype` methods are reads (`Object.prototype.valueOf` returns its receiver)", () => {
    cut("        const v = Object.prototype.valueOf;");
  });
  test("the legacy accessor lookups hand out the accessor itself (`o.__lookupSetter__(\"__proto__\")` is the prototype setter)", () => {
    cut("        const s = o.__lookupSetter__(\"__proto__\");\n        s.call(o, { a: [1] });");
    cut("        const g = o.__lookupGetter__(\"a\");");
  });
});

describe("s490-analyze-m-r1 LOW-2: a step named `Object` on a local whose literal's field of that name was written", () => {
  test("`p.Object = getO()` then `const O2 = p.Object; O2.assign(o, …)` (r10)", () => {
    isCut(prog("    function getO() { return Object; }\n    function one(k: string) -> int {\n        const p = { Object: 1 };\n        p.Object = getO();\n" + O + "        const O2 = p.Object;\n        O2.assign(o, { a: [1] });" + W + "\n        return 1;\n    }\n    <p>${one(\"a\")}</p>"));
  });
});

describe("s490-analyze-m-r1 LOW-3: an inert host namespace reached by a computed, `constructor` or `prototype` step", () => {
  test("`Math[kk]` (r04), `JSON[\"constr\" + \"uctor\"]` (r05), `Date[kk]` keyed from an outer scope (r06)", () => {
    cut("        const kk = \"constructor\";\n        const C = Math[kk];\n        C.assign(o, { a: [1] });");
    cut("        JSON[\"constr\" + \"uctor\"].assign(o, { a: [1] });");
    isCut(FN("        const kk = \"constructor\";\n        if (k == \"x\") {\n" + O + "            Date[kk].assign(o, { a: [1] });\n            o.a[k] = 1;\n        }"));
  });
  test("`Array[kp].push.call(o, 1)` writes `o.length` (r13)", () => {
    const ps = pairs(FN("        const kp = \"prototype\";\n        const o = { length: { b: 1 } };\n        Array[kp].push.call(o, 1);\n        o.length[k] = 1;"));
    expect(ps).not.toContain(DK + " @[k]");
    expect(ps).toContain(SINK + " @o.length[k] = 1");
    expect(ps).toContain(SC + " @{ b: 1 }");
  });
  test("through a call's result (`JSON.parse(s)[k]`) and a `prototype` step (`Date.prototype`)", () => {
    cut("        const v = JSON.parse(\"{}\")[k];");
    cut("        const P = Date.prototype;");
  });
  test("control: `Math.constructor.assign(o, …)` was cut already (r14); named steps of an inert namespace cut nothing", () => {
    cut("        Math.constructor.assign(o, { a: [1] });");
    kept("        const m = Math.max(1, 2);");
    kept("        const t = Array.isArray(o);");
    kept("        const s = JSON.stringify(o);");
  });
});

describe("s490-analyze-m-r1: pins for the #2399 review's surviving mutants", () => {
  test("O4: a host binding (`import:host`) read in the scope cuts — it may hold any host function", () => {
    const ps = pairs('import:host { hw } from "./h.js";\n' + FN(O + "        hw(o, { a: [1] });" + W));
    expect(ps).not.toContain(DK + " @[k]");
    expect(ps).toContain(SC + " @{ b: 1 }");
  });
  test("O6: a file constant bound to a name (`${ const B = AS; }`) is no plain data — it cuts", () => {
    isCut(prog("    ${ const AS = Object.assign; const B = AS; }\n    function one(k: string) -> int {\n" + O + "        B(o, { a: [1] });" + W + "\n        return 1;\n    }\n    <p>${one(\"a\")}</p>"));
  });
  test("O7: `o[\"__proto__\"] = …` (the index form) is a prototype write — every field cut", () => {
    cut("        o[\"__proto__\"] = { a: [1] };");
  });
  test("O18: a file-scope `let` of no known type may be rebound — reading it cuts, though its initializer is plain data", () => {
    isCut(prog("    ${ let cfg = { n: 1 }; }\n    function one(k: string) -> int {\n" + O + "        const m = cfg.n;" + W + "\n        return 1;\n    }\n    <p>${one(\"a\")}</p>"));
  });
  test("O1: a binding named like the global object (`top`, `parent`) is that binding, not the global — nothing cut", () => {
    kept("        const top = 2;\n        const z = top + 1;");
    isKept(FN(O + "        const z = parent + 1;" + W, "function one(k: string, parent: int) -> int"));
  });
});
