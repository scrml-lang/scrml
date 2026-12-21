// analyze-k-s489.test.js — lane s489-analyze-k: follow-ups to #2385 (lane s489-analyze-j) on the bootstrap's analyzer.
//
// SPEC:
//   §14.3    "An index write that builds an object by key — `const o = {}; o[k] = v;` … SHALL be a compile error,
//            `E-DYNAMIC-KEY-NOT-IN-SCRML`, reported once, at the write's `[`, where the key is not a literal and the
//            receiver is an object value the program built (an object literal, or a value of a struct type)."
//            (ruling:user-voice-scrml.md-S489-dynamic-keys-map; code pa-ruled:S489-dynamic-key-code)
//
// LOW-1 (#2385 review): the literal a local holds was tracked through an alias and into a field, but not past a
// rebinding — `let p = o; p = [1, 2]; p[k] = 1` was reported as "`p` holds an object literal" for what is a tape
// there. A rebinding of the local (anywhere in its scope) withdraws the claim; a field write withdraws that field's.
// The write is still refused (its earlier judgement), and the rebinding keeps its own refusal.
// LOW-2 (#2385 review): `const p = o.a; p[k] = 1` (a20) and `const p = o; p[@v] = 1` in a handler, `o` a body-top
// run's `const o = {}` (a14), now take E-DYNAMIC-KEY-NOT-IN-SCRML.
// NIT-1 (#2385 review): the instanceKeyWhy guards the review's mutants R1 / R2 dropped are pinned here; R4 / R5 / R7
// were provably dead and are gone from the source (see analyze.scrml instanceKeyWhy / fieldsInstanceWhy).
//
// The LOW-1 / LOW-2 pins are red on base 8127fc98c unless they say "control"; the NIT-1 pins are green on base (they
// pin guards the source already had, which no test killed a mutant of).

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
const pairs = (src) => errs(src).map((d) => d.code + " @" + at(src, d));
const DK = "E-DYNAMIC-KEY-NOT-IN-SCRML";
const SC = "E-TYPE-STRUCT-CONTEXT";
const FN = (body) => prog(`    function one(k: string) -> int {\n${body}\n        return 1;\n    }\n    <p>\${one("a")}</p>`);
const H = (run, handler) => prog(`    let <v:int=1/>\n    \${ ${run} }\n    <button onclick=\${ ${handler} }>x</button>\n    <p>\${@v}</p>`);

// ---- LOW-1: a rebinding withdraws the literal ------------------------------------------------------------------------
describe("LOW-1: a whole rebinding of the local, or of a field, withdraws `holds an object literal`", () => {
  test("an alias rebound to a tape (probe a1): no E-DYNAMIC-KEY-NOT-IN-SCRML; the write is still refused, and so is the rebinding", () => {
    const src = FN("        const o = {};\n        let p = o;\n        p = [1, 2];\n        p[k] = 1;");
    const ps = pairs(src);
    expect(ps).not.toContain(DK + " @[k]");
    expect(ps).toContain("E-LOGIC-EXECUTABLE-SINK @p[k] = 1");   // a string key on a value of no scrml type — its earlier refusal
    expect(ps).toContain("E-WRITE-NOT-GRANTED @p");
    expect(ps).toContain(SC + " @{}");     // the literal has no struct type — its report stands again
  });
  test("an `int` key (the probes' own shape): the write keeps the tape judgement it had (E-WRITE-NOT-GRANTED)", () => {
    const FI = (body) => prog(`    function one(k: int) -> int {\n${body}\n        return 1;\n    }\n    <p>\${one(0)}</p>`);
    expect(pairs(FI("        const o = {};\n        let p = o;\n        p = [1, 2];\n        p[k] = 1;"))).toEqual([SC + " @{}", "E-WRITE-NOT-GRANTED @p[k] = 1", "E-WRITE-NOT-GRANTED @p"]);
    expect(pairs(FI("        let o = {};\n        o = [1, 2];\n        o[k] = 1;"))).toEqual([SC + " @{}", "E-WRITE-NOT-GRANTED @o[k] = 1", "E-WRITE-NOT-GRANTED @o"]);
    expect(pairs(FI("        let o = { a: { b: 1 } };\n        o.a = [1, 2];\n        o.a[k] = 1;"))).toContain("E-BOOTSTRAP-UNSUPPORTED @o.a[k]");
  });
  test("the local itself rebound (probe a3)", () => {
    const ps = pairs(FN("        let o = {};\n        o = [1, 2];\n        o[k] = 1;"));
    expect(ps).not.toContain(DK + " @[k]");
    expect(ps).toContain("E-LOGIC-EXECUTABLE-SINK @o[k] = 1");
  });
  test("a rebinding in a nested block, after the write in a loop, or in a lambda — flow-insensitive: the write is refused, not as a held literal", () => {
    for (const body of [
      "        let o = {};\n        if (k == \"x\") { o = [1, 2]; }\n        o[k] = 1;",
      "        let o = {};\n        for (let i = 0; i < 2; i = i + 1) { o[k] = i; o = [1]; }",
      "        let o = {};\n        o[k] = 1;\n        o = { c: 2 };",
    ]) {
      const src = FN(body);
      const r = errs(src);
      expect(r.map((d) => d.code)).not.toContain(DK);
      expect(r.some((d) => at(src, d).startsWith("o[k] = "))).toBe(true);   // the write: refused
    }
  });
  test("a field rebound (probe a8): `o.a[k] = 1` is not reported as a held literal; refused at the write; `{ b: 1 }` reports again", () => {
    const src = FN("        let o = { a: { b: 1 } };\n        o.a = [1, 2];\n        o.a[k] = 1;");
    const ps = pairs(src);
    expect(ps).not.toContain(DK + " @[k]");
    expect(ps).toContain("E-LOGIC-EXECUTABLE-SINK @o.a[k] = 1");
    expect(ps).toContain(SC + " @{ b: 1 }");
  });
  test("a field rebound by a literal key, or in a lambda, cuts it too", () => {
    expect(codes(FN("        const o = { a: { b: 1 } };\n        o[\"a\"] = [1];\n        o.a[k] = 1;"))).not.toContain(DK);
    expect(codes(FN("        const o = { a: { b: 1 } };\n        const g = () => { o.a = [1]; return 1; };\n        o.a[k] = 1;"))).not.toContain(DK);
  });
  test("a reflection write (`Object.assign`) or a foreign block in scope cuts every field — `o.a[k]` is not a held literal's write", () => {
    expect(codes(FN("        const o = { a: { b: 1 } };\n        Object.assign(o, { a: [1] });\n        o.a[k] = 1;"))).not.toContain(DK);
    expect(codes(FN("        const o = { a: { b: 1 } };\n        const r = _={ in: { o } o.a = [1]; return 1 }=;\n        o.a[k] = 1;"))).not.toContain(DK);
  });
  test("a cut is carried: an alias declared in a nested block, and a field two steps down, see the outer scope's field write", () => {
    expect(codes(FN("        const o = { a: { b: 1 } };\n        o.a = [1];\n        if (k == \"x\") {\n            const p = o;\n            p.a[k] = 1;\n        }"))).not.toContain(DK);
    expect(codes(FN("        const o = { a: { c: { d: 1 } } };\n        o.a.c = [1];\n        o.a.c[k] = 1;"))).not.toContain(DK);
    expect(codes(FN("        const o = { a: { c: { d: 1 } } };\n        o.a.c = [1];\n        if (k == \"x\") {\n            const p = o.a;\n            p.c[k] = 1;\n        }"))).not.toContain(DK);
  });
  test("control (of LOW-2's member alias): an alias of a field taken where the field is rebound (`const p = o.a; o.a = …`) holds no literal either", () => {
    expect(codes(FN("        const o = { a: { b: 1 } };\n        const p = o.a;\n        o.a = { b: 2 };\n        p[k] = 1;"))).not.toContain(DK);
  });
  test("control: another field's write cuts only that field — `o.a = [1]; o.c[k] = 1` is still the held literal's write", () => {
    const src = FN("        const o = { a: { b: 1 }, c: { d: 1 } };\n        o.a = [1];\n        o.c[k] = 1;");
    expect(pairs(src)).toContain(DK + " @[k]");
    expect(pairs(src)).not.toContain(SC + " @{ d: 1 }");
  });
  test("control: a number-key write cuts the field of that number only (`o[0] = 1` leaves `o.a` followed)", () => {
    expect(pairs(FN("        const o = { a: { b: 1 } };\n        o[0] = 1;\n        o.a[k] = 1;"))).toContain(DK + " @[k]");
  });
  test("control: a rebinding of another name clears nothing", () => {
    expect(codes(FN("        const o = {};\n        let q = 1;\n        q = 2;\n        o[k] = 1;"))).toEqual([DK]);
  });
});

// ---- LOW-2: a member alias, and a handler alias of a run's constant ---------------------------------------------------
describe("LOW-2: E-DYNAMIC-KEY-NOT-IN-SCRML for `const p = o.a` and for a handler alias of a body-top run's constant", () => {
  test("`const p = o.a; p[k] = 1` (probe a20): one E-DYNAMIC-KEY-NOT-IN-SCRML at the `[` (was E-LOGIC-EXECUTABLE-SINK); the field literal's E-TYPE-STRUCT-CONTEXT is dropped", () => {
    const src = FN("        const o = { a: { b: 1 } };\n        const p = o.a;\n        p[k] = 1;");
    const ps = pairs(src);
    expect(ps).toContain(DK + " @[k]");
    expect(ps).not.toContain("E-LOGIC-EXECUTABLE-SINK @p[k] = 1");
    expect(ps).not.toContain(SC + " @{ b: 1 }");
    expect(ps).toContain(SC + " @{ a: { b: 1 } }");          // the outer literal is still built with no type
    expect(ps).toContain("E-BOOTSTRAP-UNSUPPORTED @o.a");     // the read of `.a` keeps its own refusal
    expect(errs(src).find((d) => d.code === DK).message).toContain("`p` holds an object literal");
  });
  test("a handler `const p = o; p[@v] = 1`, `o` a body-top run's `const o = {}` (probe a14): the one report (was E-TYPE-STRUCT-CONTEXT + E-WRITE-NOT-GRANTED)", () => {
    const src = H("const o = {};", "const p = o; p[@v] = 1;");
    expect(pairs(src)).toEqual([DK + " @[@v]"]);
  });
  test("control: a handler alias of a run's `let` is not followed (any handler may rebind it) — still refused", () => {
    const src = H("let o = {};", "const p = o; p[@v] = 1;");
    expect(codes(src)).not.toContain(DK);
    expect(pairs(src)).toContain("E-WRITE-NOT-GRANTED @p[@v] = 1");
  });
  test("control: a field of a run's constant is not followed from a handler (its writes may stand in any handler)", () => {
    const src = H("const o = { a: { b: 1 } };", "const p = o.a; p[@v] = 1;");
    expect(codes(src)).not.toContain(DK);
    expect(codes(src).length).toBeGreaterThan(0);
  });
  test("control: through a handler alias of a run's constant, a field is not followed (`const p = o; p.a[@v] = 1`)", () => {
    const src = H("const o = { a: { b: 1 } };", "const p = o; p.a[@v] = 1;");
    expect(codes(src)).not.toContain(DK);
    expect(codes(src).length).toBeGreaterThan(0);
  });
  test("control: a run's constant that is not an object literal, or is annotated with a struct type, is not 'an object literal' held", () => {
    expect(codes(H("const o = [1, 2];", "const p = o; p[@v] = 1;"))).not.toContain(DK);
    const T = `<program>\n    type S:struct = { a: int }\n    let <v:int=1/>\n    \${ const o: S = { a: 1 }; }\n    <button onclick=\${ const p = o; p[@v] = 1; }>x</button>\n    <p>\${@v}</p>\n</program>\n`;
    for (const d of errs(T)) expect(d.message).not.toContain("holds an object literal");
  });
  test("control: a direct write of the run's constant keeps E-ASSIGN-004 (a file-scope binding written)", () => {
    expect(codes(H("const o = {};", "o[@v] = 1;"))).toEqual([SC, "E-ASSIGN-004"]);
  });
});

// ---- NIT-1: the instanceKeyWhy guards ----------------------------------------------------------------------------------
describe("NIT-1: instanceKeyWhy's guards — a cell or own field named like a declaration is not that declaration's instance", () => {
  test("R2: a program cell `a` (an `int`) beside a struct declaration `<a>` — `@a[k] = 3` writes the cell: E-ASSIGN-TARGET, not E-DYNAMIC-KEY-NOT-IN-SCRML", () => {
    const src = `<a:struct>\n    let <x:int=1/>\n</>\n<program>\n    let <a:int=1/>\n    function f(k: string) { @a[k] = 3; }\n    <button onclick=f("x")>x</button>\n</program>\n`;
    expect(codes(src)).toContain("E-ASSIGN-TARGET");
    expect(codes(src)).not.toContain(DK);
  });
  test("R1: inside a child field's own renders, `@email` is that field (a `string`, O54) — not the instance of a struct declaration also named `email`", () => {
    const src = `<email:struct>\n    let <x:int=1/>\n</>\n<signup:struct>\n    let <email:string=""/>\n    renders <input onclick=\${ const k = "x"; @email[k] = 1; }/>\n</>\nrenders <div><*email/></div>\n<program>\n    <*signup/>\n</program>\n`;
    expect(pairs(src)).toEqual(["E-ASSIGN-TARGET @@email[k] = 1"]);
  });
});

// ---- r1 (#2391 review): pins for the surviving reviewer mutants -------------------------------------------------------
// Each test names the mutant it kills (the #2391 review's mutant table). S0 / S1 / S2: the three arm-block sites that
// resolve a statement with its block in hand (resolveStmtIn — in plainRunBlock, armBlock, resolveArmStmts). Mutated back
// to resolveStmt they lose the block's rebinding / field-write scan, and a local declared in the arm block is then
// reported as "holds an object literal" for what the arm rebinds whole (or for a field it rebinds).
const LOADF = `    type LoadError:enum = { NotFound(id: string), Timeout }\n    function load(id: string)! LoadError {\n        if (id == "x") fail LoadError.NotFound(id);\n        return 1;\n    }`;
const FK = (pre, body) => prog(`${pre}\n    function f(k: int) -> int {\n${body}\n    }\n    <p>\${f(0)}</p>`);
const ARM_REB = "                let o = { a: { b: 1 } };\n                o = [1, 2];\n                o[k] = 1;";
const ARM_FLD = "                const o = { a: { b: 1 } };\n                o.a = [1, 2];\n                o.a[k] = 1;";
// the rebinding withdraws the literal: no held-literal report; the write keeps its tape judgement; the literal reports again
const armReb = (src) => {
  const ps = pairs(src);
  expect(ps).not.toContain(DK + " @[k]");
  expect(ps).toContain("E-WRITE-NOT-GRANTED @o[k] = 1");
  expect(ps).toContain(SC + " @{ a: { b: 1 } }");
};
// the field write cuts the field: no held-literal report; refused at the write; the field's literal reports again
const armFld = (src) => {
  const ps = pairs(src);
  expect(ps).not.toContain(DK + " @[k]");
  expect(ps).toContain("E-BOOTSTRAP-UNSUPPORTED @o.a[k]");
  expect(ps).toContain(SC + " @{ b: 1 }");
};
describe("r1: an arm block's statements see the block's rebindings and field writes (S0 / S1 / S2)", () => {
  test("S0 (plainRunBlock): a value-position `match` arm `{ …; lift 1; }` — probes s01 / s02", () => {
    armReb(FK("", `        const r = match k {\n            0 :> {\n${ARM_REB}\n                lift 1;\n            },\n            _ :> 2,\n        };\n        return r;`));
    armFld(FK("", `        const r = match k {\n            0 :> {\n${ARM_FLD}\n                lift 1;\n            },\n            _ :> 2,\n        };\n        return r;`));
  });
  test("S1 (armBlock): a `!{}` arm, and a failable `match`'s `.Ok` arm, whose value is used", () => {
    armReb(FK(LOADF, `        const r = load("a") !{ _ :> {\n${ARM_REB}\n                lift 1;\n            } };\n        return r;`));
    armFld(FK(LOADF, `        const r = load("a") !{ _ :> {\n${ARM_FLD}\n                lift 1;\n            } };\n        return r;`));
    armReb(FK(LOADF, `        return match load("a") {\n            .Ok(v) :> {\n${ARM_REB}\n                lift v;\n            },\n            _ e :> 0\n        };`));
    armFld(FK(LOADF, `        return match load("a") {\n            .Ok(v) :> {\n${ARM_FLD}\n                lift v;\n            },\n            _ e :> 0\n        };`));
  });
  test("S2 (resolveArmStmts): an arm resolved where its value is refused — a `match` inside a larger expression, a `defer` in a value arm", () => {
    const inExpr = (inner) => FK("", `        return 1 + match k {\n            0 :> {\n${inner}\n                lift 1;\n            },\n            _ :> 2,\n        };`);
    const deferArm = (inner) => FK("", `        const r = match k {\n            0 :> {\n                defer { k; }\n${inner}\n                lift 1;\n            },\n            _ :> 2,\n        };\n        return r;`);
    const deferBang = (inner) => FK(LOADF, `        const r = load("a") !{ _ :> {\n                defer { k; }\n${inner}\n                lift 1;\n            } };\n        return r;`);
    for (const mk of [inExpr, deferArm, deferBang]) {
      armReb(mk(ARM_REB));
      armFld(mk(ARM_FLD));
    }
  });
});

describe("r1: the reflection writes and a string key (V1 / V2 / V3)", () => {
  const reflectCut = (call) => {
    const src = FN(`        const o = { a: { b: 1 } };\n        ${call};\n        o.a[k] = 1;`);
    const ps = pairs(src);
    expect(ps).not.toContain(DK + " @[k]");
    expect(ps).toContain("E-LOGIC-EXECUTABLE-SINK @o.a[k] = 1");
    expect(ps).toContain(SC + " @{ b: 1 }");
  };
  test("V1: `Object.defineProperty(o, …)` cuts every field", () => {
    reflectCut(`Object.defineProperty(o, "a", { value: [1] })`);
  });
  test("V2: `Reflect.set(o, …)` and `Reflect.defineProperty(o, …)` cut every field", () => {
    reflectCut(`Reflect.set(o, "a", [1])`);
    reflectCut(`Reflect.defineProperty(o, "a", { value: [1] })`);
  });
  test("control: a reflection READ (`Reflect.ownKeys`) cuts nothing — `o.a[k] = 1` is still the held literal's write", () => {
    // s490-analyze-m-r1 (#2399 review LOW-1): was `Reflect.get(o, "a")`, which now cuts — `Reflect.get(x, key)` is a
    // keyed read (`Reflect.get(o, "constructor")` is `Object`), so its step is no read (analyze.scrml rootReadStep)
    expect(pairs(FN(`        const o = { a: { b: 1 } };\n        const z = Reflect.ownKeys(o);\n        o.a[k] = 1;`))).toContain(DK + " @[k]");
  });
  test("V3: a string-key write `o[\"a\"] = …` cuts only `a` — `o.c` is still followed (control), `o.a` is not", () => {
    const keep = FN(`        const o = { a: { b: 1 }, c: { d: 1 } };\n        o["a"] = [1];\n        o.c[k] = 1;`);
    expect(pairs(keep)).toContain(DK + " @[k]");
    expect(pairs(keep)).not.toContain(SC + " @{ d: 1 }");
    const cut = FN(`        const o = { a: { b: 1 }, c: { d: 1 } };\n        o["a"] = [1];\n        o.a[k] = 1;`);
    expect(pairs(cut)).not.toContain(DK + " @[k]");
    expect(pairs(cut)).toContain("E-LOGIC-EXECUTABLE-SINK @o.a[k] = 1");
  });
});

describe("r1: a handler alias of a run's constant (V5 / V6)", () => {
  test("V5 (probe q12): a handler `let o = [1, 2]` shadowing the run's `const o = {}` — the alias holds the handler's tape, not the constant", () => {
    for (const decl of ["let o = [1, 2];", "const o = [1, 2];"]) {
      const src = H("const o = {};", `${decl} const p = o; p[@v] = 1;`);
      expect(pairs(src)).toEqual([SC + " @{}", "E-WRITE-NOT-GRANTED @p[@v] = 1"]);
      for (const d of errs(src)) expect(d.message).not.toContain("holds an object literal");
    }
  });
  test("V6: a constant imported from another file is not followed (`c.file != env.file`) — its writes there are out of view", () => {
    const lib = "${\n    export const o = {};\n}\n";
    const app = `<program>\n\${\n    import { o } from "./lib.scrml";\n}\n    let <v:int=1/>\n    <button onclick=\${ const p = o; p[@v] = 1; }>x</button>\n    <p>\${@v}</p>\n</program>\n`;
    const r = frontEnd(mods, [{ path: "lib.scrml", src: lib }, { path: ENTRY, src: app }], ENTRY).diags.filter((d) => d.severity === "Error");
    expect(r.map((d) => d.code)).toEqual([SC, "E-WRITE-NOT-GRANTED"]);
    for (const d of r) expect(d.message).not.toContain("holds an object literal");
  });
});
