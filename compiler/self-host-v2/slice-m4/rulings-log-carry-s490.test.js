// rulings-log-carry-s490.test.js — lane s490-analyze-fn-param-set: the items carried from the review of #2422
// (lane s490-analyze-rulings-log, r1 S239, CLEAN): its LOW-A, its LOW-B, the NITs X6 / X1 (mutants that
// survived its suite) and the m05 double report. Each refusal pinned here is §7.2.1 Amendment S490 (1):
// "A binding whose name is `arguments` SHALL be `E-ARGUMENTS-NOT-IN-SCRML`, reported once, at the bound name,
// wherever scrml binds a name" (ruling:user-voice-scrml.md-S490-arguments-binding-banned).
// Sites: analyze.scrml `lamParamSpan` (LOW-A), meta.scrml `fxBindName` at a `match` arm's variant binder (LOW-B)
// and at a `given` (X6), analyze.scrml `isLogBuiltinCall` (X1), meta.scrml `selfStepInit` (m05).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const A = "E-ARGUMENTS-NOT-IN-SCRML";
const errs = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const at = (src, d) => src.slice(d.span.start, d.span.end);

describe("LOW-A — a lambda parameter named `arguments` is reported at the parameter, never on a zero-width span", () => {
  test("a function expression's typed parameter: at the parameter (`arguments: int`)", () => {
    const src = "<program>\n${ function go(xs: int[]) -> int[] { return xs.map(function (arguments: int) { return 1; }); } }\n<button onclick=go([1])>go</button>\n</program>\n";
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([A]);
    expect(at(src, r[0])).toBe("arguments: int");
  });
  test("a bare block arrow's parameter (the parser gives it no span): at the lambda — a tape callback, and an argument to a function-typed parameter", () => {
    for (const [src, lam] of [
      ["<program>\n${ function go2(xs: int[]) -> int[] { return xs.map((arguments) => { return 1; }); } }\n<button onclick=go2([1])>go</button>\n</program>\n", "(arguments) => { return 1; }"],
      ["<program>\n${ function ap(g: (int) => int) -> int { return g(1); }\nfunction go() -> int { return ap((arguments) => { return 1; }); } }\n<button onclick=go()>go</button>\n</program>\n", "(arguments) => { return 1; }"],
    ]) {
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([A]);
      expect(r[0].span.end).toBeGreaterThan(r[0].span.start);
      expect(at(src, r[0])).toBe(lam);
    }
  });
});

describe("LOW-B / X6 — the `^{}` binding sites the #2422 suite left unpinned", () => {
  test("a `match` arm's variant binder `.A(arguments)`: one report, at the binder", () => {
    const src = "<program>\ntype T:enum = { A(n: int), B }\n^{ function g(t: T) -> int { return match t { .A(arguments) :> 1, .B :> 2 }; } emit(\"<p>x</p>\"); }\n<p>hi</p>\n</program>\n";
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([A]);
    expect(r[0].span.start).toBe(src.indexOf("arguments"));
    expect(at(src, r[0])).toBe("arguments");
  });
  test("a `given arguments = …` binding: one report", () => {
    expect(codes("<program>\n^{ const q: int | not = 1; given arguments = q :> { emit(\"<p>x</p>\"); } }\n<p>hi</p>\n</program>\n")).toEqual([A]);
  });
});

describe("X1 — a parameter named `log` is the user's binding: a handler on its call is judged as a user call's", () => {
  test("`log(\"x\") !{ … }` through a parameter `log`: E-ERROR-013 naming the parameter, not the §20.6 built-in", () => {
    const src = "<program>\n${ type LE:enum = { Bad }\nfunction f(m: string)! LE { if (m == \"x\") fail LE.Bad; return; }\nfunction go(log: (string) => void) { log(\"x\") !{ _ :> { } }; }\nfunction run() { go(f); } }\n<button onclick=run()>go</button>\n</program>\n";
    const r = errs(src).filter((d) => d.code === "E-ERROR-013");
    expect(r.length).toBe(1);
    expect(r[0].message).toContain("'log' is not a failable function");
    expect(r[0].message).not.toContain("§20.6 built-in");
  });
});

describe("m05 — one report per token: a destructuring step that binds `arguments` in a `^{}` body", () => {
  test("`const { arguments } = { arguments: 1 }`: the binding's one report, no member refusal at the same token", () => {
    const src = "<program>\n^{ const { arguments } = { arguments: 1 }; }\n<p>hi</p>\n</program>\n";
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([A]);
    expect(at(src, r[0])).toBe("arguments");
  });
  test("control — `{ arguments: a }` binds `a`: the member read keeps its refusal (E-META-001); a plain `.arguments` read too", () => {
    expect(codes("<program>\n^{ const { arguments: a } = { arguments: 1 }; }\n<p>hi</p>\n</program>\n")).toEqual(["E-META-001"]);
    expect(codes("<program>\n^{ const o = { b: 1 }; const z = o.arguments; }\n<p>hi</p>\n</program>\n")).toEqual(["E-META-001"]);
  });
  test("control — `{ caller: arguments }` reads the refused member `caller` and binds `arguments`: both reported", () => {
    expect(codes("<program>\n^{ const { caller: arguments } = { caller: 1 }; }\n<p>hi</p>\n</program>\n").sort()).toEqual([A, "E-META-001"]);
  });
});
