// parse-followups-s489.test.js — lane s489-parse-b: bootstrap parse.scrml items from the #2330 review.
//
// 1. An `<engine>` in the body of a VALUELESS or `:struct` declaration (the bodies parse.scrml fences,
//    `declFence` / `strayStateChild`) was E-COMPONENT-ENGINE-SCOPE whatever the declaration — a `single`
//    one included (review repro ~/.cache/scrml/review/s489-2330rev/en/e05-single-attrs-engine.scrml).
//    SPEC §66.13.4: "**`E-COMPONENT-ENGINE-SCOPE` fires when a `single` declaration appears inside a
//    multi-instance declaration** (one declaration site inside N instances cannot be one instance)"; §34
//    E-COMPONENT-ENGINE-SCOPE (Amendment S488): "below a `single` declaration, which has one instance, an
//    `<engine>` in a child field's body stays a state-child naming no variant, `E-DECL-STATE-CHILD`".
//    Now: under a `single` user declaration (at any depth of its body) the `<engine>` is E-DECL-STATE-CHILD,
//    as a capitalised state-child there is; under a multi-instance one it stays E-COMPONENT-ENGINE-SCOPE.
//    The file stays refused either way. Red on base 01a96cfca: E-COMPONENT-ENGINE-SCOPE for the `single` cases.
// 2. A worker's `when message(data) { … }` written inside a `${ … }` at the nested `<program>`'s body top
//    (conformance/cases/scope/nested-program-local-beside-parent-cell-neg) was read as an expression
//    statement: E-STMT-MISSING-SEMICOLON ×2 on valid code. SPEC §4.12.4: "**`when message(data) { ... }`**
//    is a lifecycle hook valid inside worker `<program>` elements." The `${ … }` reader now reads it as the
//    body-top reader does (nestedWhenMessage, s478): its binding and its body, keeping no item — the
//    bootstrap builds no nested program, which analyze refuses by name (E-BOOTSTRAP-UNSUPPORTED). Red on
//    base 01a96cfca: E-STMT-MISSING-SEMICOLON ×2 beside that refusal.

import { describe, test, expect, beforeAll } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);

describe("item 1 — an `<engine>` in a fenced declaration body: E-COMPONENT-ENGINE-SCOPE only inside a multi-instance declaration (§66.13.4)", () => {
  const app = `<program>\n<p>x</p>\n</program>\n`;
  test("the review's e05: `<cfg title:string=\"t\" single>` holding `<engine/>` — E-DECL-STATE-CHILD, still refused", () => {
    const es = errs(`<cfg title:string="t" single>\n  <engine/>\n</>\n<program>\n<p>\${@cfg.title}</p>\n</program>\n`);
    expect(es.map((d) => d.code)).toEqual(["E-DECL-STATE-CHILD"]);
    expect(es[0].message).toContain("`<engine>` in `<cfg>`");
    expect(es[0].message).toContain("§66.13.4");
  });
  test("a `:struct` `single` declaration — E-DECL-STATE-CHILD", () => {
    expect(codes(`<cfg:struct single>\n  let <x:int=0/>\n  <engine/>\n</>\n${app}`)).toEqual(["E-DECL-STATE-CHILD"]);
  });
  test("depth 2 — a `:struct` child field of a `single` declaration: E-DECL-STATE-CHILD, never E-COMPONENT-ENGINE-SCOPE", () => {
    const cs = codes(`<cfg title:string="t" single>\n  <sub:struct>\n    let <x:int=0/>\n    <engine/>\n  </>\n</>\n${app}`);
    expect(cs).toContain("E-DECL-STATE-CHILD");
    expect(cs).not.toContain("E-COMPONENT-ENGINE-SCOPE");
  });
  test("a multi-instance declaration (`<cfg title:string=\"t\">`) keeps E-COMPONENT-ENGINE-SCOPE", () => {
    const es = errs(`<cfg title:string="t">\n  <engine/>\n</>\n${app}`);
    expect(es.map((d) => d.code)).toEqual(["E-COMPONENT-ENGINE-SCOPE"]);
    expect(es[0].message).toContain("`<cfg>`");
  });
  test("a multi-instance `:struct` declaration keeps E-COMPONENT-ENGINE-SCOPE", () => {
    expect(codes(`<cfg:struct>\n  let <x:int=0/>\n  <engine/>\n</>\n${app}`)).toEqual(["E-COMPONENT-ENGINE-SCOPE"]);
  });
  test("depth 2 below a multi-instance declaration — a `single` `:struct` child field's body is still inside it: E-COMPONENT-ENGINE-SCOPE", () => {
    const es = errs(`<cfg title:string="t">\n  <sub:struct single>\n    let <x:int=0/>\n    <engine/>\n  </>\n</>\n${app}`);
    const eng = es.filter((d) => d.code === "E-COMPONENT-ENGINE-SCOPE" && d.message.includes("`<engine>`"));
    expect(eng.length).toBe(1);
    expect(es.map((d) => d.code)).not.toContain("E-DECL-STATE-CHILD");
  });
});

describe("item 2 — a worker's `when message(data) { … }` in a `${ … }` at the nested `<program>` body top (§4.12.4)", () => {
  const worker = (hook) => `<program>\n    <program name="w">\n        \${\n            function calc(n: number) -> number { return n * 2; }\n            ${hook}\n        }\n    </>\n    <p>x</p>\n</program>\n`;
  test("the conformance case scope/nested-program-local-beside-parent-cell-neg: no parse error — the one report is the nested-program refusal", () => {
    const src = readFileSync(join(import.meta.dir, "../../../conformance/cases/scope/nested-program-local-beside-parent-cell-neg/case.scrml"), "utf8");
    expect(codes(src)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("the hook after a function item", () => {
    expect(codes(worker("when message(data) { send(calc(data.n)); }"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("the hook after a statement run (the run stops before it)", () => {
    expect(codes(worker("const k = 2;\n            calc(k);\n            when message(data) { send(calc(data.n)); }"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("an annotated binding `when message(data: number)`", () => {
    expect(codes(worker("when message(data: number) { send(calc(data)); }"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("the hook's own body is still read: a syntax error there reports", () => {
    expect(codes(worker("when message(data) { send(calc(data.n) }"))).toContain("E-PARSE-EXPECTED");
  });
  test("a missing binding is named", () => {
    const es = errs(worker("when message() { send(1); }"));
    expect(es.find((d) => d.code === "E-PARSE-EXPECTED").message).toContain("when message(data)");
  });
});
