// analyze-l-s489.test.js — lane s489-analyze-l: the mutants that survived #2391 r1 (lane s489-analyze-k's
// objCut / heldObj / scopeHeldObj in the bootstrap's analyzer).
//
// SPEC:
//   §14.3    "An index write that builds an object by key — `const o = {}; o[k] = v;` … SHALL be a compile error,
//            `E-DYNAMIC-KEY-NOT-IN-SCRML`, reported once, at the write's `[`, where the key is not a literal and the
//            receiver is an object value the program built (an object literal, or a value of a struct type)."
//            (ruling:user-voice-scrml.md-S489-dynamic-keys-map; code pa-ruled:S489-dynamic-key-code)
//
// "`p.a` holds an object literal" is a CLAIM about what the receiver holds at the write. A write in scope that may
// replace the field withdraws it (#2385 review LOW-1); the write is refused either way, under its earlier code.
//
// V7  — the cut an alias carries is its own scope's cut CONCATENATED to the one it was bound from. Replaced instead
//       (`objCut: c.fields`), an alias whose own scope writes another field forgot the outer write of the one it
//       follows. HEAD answers right; pinned below (red under V7).
// V12 — `reflectWrite`'s `ch.length != 2`. Its mutant (`< 2`) cut `Object.assign.call(o, …)`, which HEAD did NOT:
//       HEAD claimed `o.a` held its literal after a reflection write reached through `.call` / `.apply` / `.bind`, an
//       alias, `Reflect.apply`, a root (`globalThis.Object`) or a run-time key (`Object[k]`). Fixed (fail-closed — it
//       only withdraws the claim): a reflection writer cuts wherever it is named, and `Object` / `Reflect` used as a
//       value cuts too. Pinned below (red on base b84c72c16 / 66fa115b8 except the controls).
// V9 / V11 — equivalent; the proof is a comment at each site (analyze.scrml scopeHeldObj).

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
const FN = (body) => prog(`    function one(k: string) -> int {\n${body}\n        return 1;\n    }\n    <p>\${one("a")}</p>`);
const H = (run, handler) => prog(`    let <v:int=1/>\n    \${ ${run} }\n    <button onclick=\${ ${handler} }>x</button>\n    <p>\${@v}</p>`);

// ---- V7: an alias carries the cut it was bound with ------------------------------------------------------------------
describe("V7: an alias's own field write does not erase the cut it carries", () => {
  test("an alias in a nested block that writes another field (`p.c = 2`) still does not follow `o.a`, rebound outside", () => {
    const src = FN("        const o = { a: { b: 1 }, c: 1 };\n        o.a = [1];\n        if (k == \"x\") {\n            const p = o;\n            p.c = 2;\n            p.a[k] = 1;\n        }");
    expect(pairs(src)).toEqual([
      SC + " @{ b: 1 }",
      SC + " @{ a: { b: 1 }, c: 1 }",
      "E-BOOTSTRAP-UNSUPPORTED @o.a",
      "E-BOOTSTRAP-UNSUPPORTED @p.c",
      SINK + " @p.a[k] = 1",
    ]);
  });
  test("a field alias (`const p = o.a`) that writes another field keeps the outer cut of `o.a.b`", () => {
    const src = FN("        const o = { a: { b: { d: 1 } }, c: 1 };\n        o.a.b = [1];\n        if (k == \"x\") {\n            const p = o.a;\n            p.c = 2;\n            p.b[k] = 1;\n        }");
    const ps = pairs(src);
    expect(ps).not.toContain(DK + " @[k]");
    expect(ps).toContain(SINK + " @p.b[k] = 1");
    expect(ps).toContain(SC + " @{ d: 1 }");
  });
  test("a handler alias of a run's constant (cut `*`) that writes a field still follows no field", () => {
    const src = H("const o = { a: { b: 1 }, c: 1 };", "const p = o; p.c = 2; p.a[@v] = 1;");
    expect(pairs(src)).toEqual([
      SC + " @{ b: 1 }",
      SC + " @{ a: { b: 1 }, c: 1 }",
      "E-BOOTSTRAP-UNSUPPORTED @p.c",
      "E-BOOTSTRAP-UNSUPPORTED @p.a[@v]",
    ]);
  });
  test("control: with no outer write, the alias's write of another field leaves `p.a` followed", () => {
    const src = FN("        const o = { a: { b: 1 }, c: 1 };\n        if (k == \"x\") {\n            const p = o;\n            p.c = 2;\n            p.a[k] = 1;\n        }");
    expect(pairs(src)).toContain(DK + " @[k]");
    expect(pairs(src)).not.toContain(SC + " @{ b: 1 }");
  });
});

// ---- V12: a reflection writer however it is reached ------------------------------------------------------------------
describe("V12: a reflection writer named anywhere in scope withdraws `holds an object literal`", () => {
  const cut = (stmt) => {
    const src = FN(`        const o = { a: { b: 1 } };\n${stmt}\n        o.a[k] = 1;`);
    const ps = pairs(src);
    expect(ps).not.toContain(DK + " @[k]");
    expect(ps).toContain(SINK + " @o.a[k] = 1");     // still refused, under its earlier code
    expect(ps).toContain(SC + " @{ b: 1 }");          // the field's literal reports again
  };
  const kept = (stmt) => {
    const src = FN(`        const o = { a: { b: 1 } };\n${stmt}\n        o.a[k] = 1;`);
    expect(pairs(src)).toContain(DK + " @[k]");
  };
  test("`.call` / `.apply` / `.bind` of a writer", () => {
    cut("        Object.assign.call(o, o, { a: [1] });");
    cut("        Reflect.set.apply(o, [o, \"a\", [1]]);");
    cut("        Object.assign.bind(not, o)({ a: [1] });");
  });
  test("a writer passed (`Reflect.apply(Object.assign, …)`) or aliased (`const f = Object.assign`, `const g = Reflect.set`)", () => {
    cut("        Reflect.apply(Object.assign, o, [o, { a: [1] }]);");
    cut("        const f = Object.assign;\n        f(o, { a: [1] });");
    cut("        const g = Reflect.set;");
    cut("        const z = Object.assign.length;");
  });
  test("a writer reached through a root (`globalThis.Object.assign`), by a string key, or by a key computed at run time", () => {
    cut("        globalThis.Object.assign(o, { a: [1] });");
    cut("        Object[\"assign\"](o, { a: [1] });");
    cut("        Object[k](o, { a: [1] });");
    cut("        Reflect[k](o, \"a\", [1]);");
  });
  test("`Object` / `Reflect` itself used as a value (`const O = Object; O.assign(…)`)", () => {
    cut("        const O = Object;\n        O.assign(o, { a: [1] });");
    cut("        const R = Reflect;\n        R.set(o, \"a\", [1]);");
  });
  test("control: a reflection READ, by any route, cuts nothing", () => {
    kept("        const ks = Object.keys(o);");
    kept("        const ks = Object[\"keys\"](o);");
    kept("        const ks = globalThis.Object.keys(o);");
    kept("        const z = Reflect.has(o, \"a\");");
    // s490-analyze-m-r1 (#2399 review LOW-1): `Reflect.get(o, "a")` now cuts — a keyed read (`Reflect.get(o,
    // "constructor")` is `Object`), not on analyze.scrml rootReadStep's list
    cut("        const z = Reflect.get(o, \"a\");");
  });
});
