// local-cell-clash-r1-s487.test.js — lane s487-analyze-next5 fix round r1 (#2303 review), residue of
// g-bootstrap-local-shadows-state-accepted-s469.
//
// MED-1: a handler that is ONE expression (`onclick=${ e }`, `onclick=e`, `onclick=(e)`) was walked for its arm
//        binders and its lambdas' bodies, but not for its in-place arm BLOCKS: `${ risky() !{ _ :> { const v = …; } } }`
//        compiled beside the cell `@v` (and a nested `.B(v)` binder there bypassed the arm-binder INTERIM — since s487-q11q12 E-NAME-COLLIDES-STATE, Q11).
//        handlerExprCellClashes now walks inPlaceExprBlocks(e) too — at the handler entry only (a block-form
//        handler reaches them through runInPlaceBlocks: one report).
// LOW-1: a lambda body's locals in a markup interpolation (`<p>${ … }</p>`) and in the value of an attribute
//        that is not an event handler (`class=${ … }`, `if=(…)`, a component's prop, `<each key=…>`) compiled.
//        The same walk now runs there (interpCellClashes, attrsCellClashes).
// LOW-2 (R15): an arm binder bound by bindArmTyped (a `match` on a failable call, `.Ok(v) :>`) in a function body.
//
// SPEC, verbatim:
//   §6.1.3  "**E-NAME-COLLIDES-STATE** (compile error): A local identifier declaration uses the same name as a
//           registered state cell in scope. Local names cannot shadow state names."
//   §7.3.3  "Shadowing in a NESTED block … is legal and unaffected. It never extends to a reactive cell's name:
//           a local named like a cell in scope, in any block, is `E-NAME-COLLIDES-STATE`".

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEndNoUnusedLint as frontEnd } from "../slice-m2/no-unused-lint.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const run = (src) => frontEnd(mods, [{ path: "t.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const C = "E-NAME-COLLIDES-STATE";
const U = "E-BOOTSTRAP-UNSUPPORTED";   // no longer an arm binder's code (s487-q11q12, ruling:user-voice-scrml.md-S487-q11-arm-binder-collides)
const K = "type K:enum = { A, B(n: int), C }\ntype E:enum = { Bad }\nfunction risky()! E { if (true) { fail E.Bad; } return 1; }\nfunction keep(ys: int[]) { }\n";
const H = (attr) => `<program>\n${K}let <v:string="x"/>\nlet <k:K=(K.A)/>\n<button onclick=${attr}>b</button>\n<p>\${@v}</p>\n</program>\n`;
const Comp = (attr) => `<program>\n${K}<card title:string="x">\n    let <n:int=0/>\n</> renders <div><button onclick=${attr}>b</button></div>\n<main><card title="t"/></main>\n</program>\n`;
const once = (src, code, needle) => {
  const r = errs(src);
  expect(r.map((d) => d.code)).toEqual([code]);
  expect(r[0].message).toContain(needle);
};
const local = (src, name = "v") => once(src, C, "`" + name + "` takes the name of");
const binder = (src, name = "v") => once(src, C, "the arm binder `" + name + "` takes the name of");   // s487-q11q12: ruled (Q11), was the INTERIM U

describe("r1 MED-1 — a ONE-expression handler's in-place arm blocks", () => {
  test("a `!{}` arm block's local: braced `${ … }`, `;`-terminated, unquoted, parenthesized (p8, p7 att_semi)", () => {
    local(H(`\${ risky() !{ _ :> { const v = "q"; @v = v; } } }`));
    local(H(`\${ risky() !{ _ :> { const v = "q"; @v = v; } }; }`));
    local(H(`risky() !{ _ :> { const v = "q"; @v = v; } }`));
    local(H(`(risky() !{ _ :> { const v = "q"; @v = v; } })`));
  });
  test("a statement `match` arm block's local", () => {
    local(H(`\${ match @k { .B(w) :> { const v = "q"; @v = v; }, else :> { } } }`));
  });
  test("a `.B(v)` binder nested in that arm block: E-NAME-COLLIDES-STATE (Q11 ruled; was the INTERIM) (p8 bare_arm_block_binder)", () => {
    binder(H(`\${ risky() !{ _ :> { match @k { .B(v) :> { }, else :> { } }; } } }`));
  });
  test("a lambda local and a for-binder inside that arm block (p8 bare_arm_block_lambda / _for)", () => {
    local(H(`\${ risky() !{ _ :> { keep([1].map((x: int) => { const v = x; return v; })); } } }`));
    once(H(`\${ risky() !{ _ :> { for (const v of [1]) { } } } }`), C, "the loop binder `v`");
  });
  test("a component handler: an arm block's local named like the component's cell `n` (p8 comp_braced_attempt_local)", () => {
    const r = errs(Comp(`\${ risky() !{ _ :> { const n = 1; } }; }`));
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the cell `n` of `<card>`");
  });
  test("a block-form handler still reports once (the arm block is reached through runInPlaceBlocks only)", () => {
    local(H(`\${ const z = 1; risky() !{ _ :> { const v = "q"; @v = v; } }; }`));
    local(H(`\${ if (true) { risky() !{ _ :> { const v = "q"; @v = v; } }; } }`));
  });
  test("an arm block local of another name stays clean", () => {
    expect(codes(H(`\${ risky() !{ _ :> { const u = "q"; @v = u; } } }`))).toEqual([]);
    expect(codes(H(`risky() !{ _ :> { const u = "q"; @v = u; } }`))).toEqual([]);
    expect(codes(Comp(`\${ risky() !{ _ :> { const m = 1; } }; }`))).toEqual([]);
  });
});

describe("r1 LOW-1 — markup interpolations and non-handler attribute values", () => {
  const P = (body) => `<program>\n${K}let <v:string="x"/>\nlet <k:K=(K.A)/>\n${body}\n<p>\${@v}</p>\n</program>\n`;
  test("a lambda local in a non-handler attribute value: `class=${ … }`, `class=(…)`, `if=(…)` (p5 FO_nonhandler_attr_lambda)", () => {
    local(P(`<div class=\${ [1].map((q: int) => { const v = q; return "a"; })[0] }>d</div>`));
    local(P(`<div class=([1].map((q: int) => { const v = q; return "a"; })[0])>d</div>`));
    local(P(`<p if=([1].map((q: int) => { const v = q; return true; })[0])>x</p>`));
  });
  test("a lambda local in a markup interpolation, at any element depth (p5 FO_interp_lambda)", () => {
    local(P(`<p>\${ [1].map((q: int) => { const v = q; return q; })[0] }</p>`));
    local(P(`<div><span><p>\${ [1].map((q: int) => { const v = q; return q; })[0] }</p></span></div>`));
  });
  test("an arm binder in an interpolation: E-NAME-COLLIDES-STATE (Q11 ruled; was the INTERIM)", () => {
    binder(P(`<p>\${ match @k { .B(v) :> v, else :> 0 } }</p>`));
  });
  test("a component's prop value, an `<each key=…>`, a Tier-0 lifted element's interpolation and attribute", () => {
    local(`<program>\n${K}let <v:string="x"/>\n<card title:string="x"/> renders <div>\${title}</div>\n<main><card title=\${ [1].map((q: int) => { const v = q; return "a"; })[0] }/><p>\${@v}</p></main>\n</program>\n`);
    local(P(`<each in=[1, 2] as=it key=\${ [1].map((q: int) => { const v = q; return q; })[0] }><p>x</p></each>`));
    local(P(`<ul>\${ for (const q of [1]) { lift <li>\${ [1].map((z: int) => { const v = z; return z; })[0] }</li>; } }</ul>`));
    local(P(`<ul>\${ for (const q of [1]) { lift <li class=\${ [1].map((z: int) => { const v = z; return "a"; })[0] }>x</li>; } }</ul>`));
  });
  // s487-q11q12 (Q12, ruling:user-voice-scrml.md-S487-q12-program-cell-component-handler): the program's cell `v` is
  // in scope in a component's renders too — these two pins were "the program's cell `v` is not" (flipped).
  test("a component's renders: its own cell `n` is in scope, and (Q12) the program's cell `v`", () => {
    const r = errs(`<program>\n${K}<card title:string="x">\n    let <n:int=0/>\n</> renders <div><p>\${ [1].map((q: int) => { const n = q; return q; })[0] }</p></div>\n<main><card title="t"/></main>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the cell `n` of `<card>`");
    expect(codes(`<program>\n${K}let <v:string="x"/>\n<card title:string="x">\n    let <n:int=0/>\n</> renders <div><p>\${ [1].map((q: int) => { const v = q; return q; })[0] }</p></div>\n<main><card title="t"/><p>\${@v}</p></main>\n</program>\n`)).toEqual([C]);
  });
  test("a component's renders, an attribute value: its own cell `n` is in scope, and (Q12) the program's cell `v`", () => {
    const D = (nm) => `<program>\n${K}let <v:string="x"/>\n<card title:string="x">\n    let <n:int=0/>\n</> renders <div class=\${ [1].map((q: int) => { const ${nm} = q; return "a"; })[0] }>d</div>\n<main><card title="t"/><p>\${@v}</p></main>\n</program>\n`;
    const r = errs(D("n"));
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the cell `n` of `<card>`");
    const rv = errs(D("v"));
    expect(rv.map((d) => d.code)).toEqual([C]);
    expect(rv[0].message).toContain("the cell `@v`");
    expect(codes(D("w"))).toEqual([]);
  });
  test("an event handler attribute is walked once (by the handler walk, not again here)", () => {
    local(P(`<button onclick=\${ [1].map((q: int) => { const v = q; return q; }) }>b</button>`));
  });
  test("locals of another name stay clean", () => {
    expect(codes(P(`<div class=\${ [1].map((q: int) => { const u = q; return "a"; })[0] }>d</div>`))).toEqual([]);
    expect(codes(P(`<p>\${ [1].map((q: int) => { const u = q; return q; })[0] }</p>`))).toEqual([]);
  });
});

describe("r1 LOW-2 — R15: an arm binder bound by bindArmTyped (a `match` on a failable call) in a function body", () => {
  test("`.Ok(v) :>` beside the cell `v`: E-NAME-COLLIDES-STATE (Q11 ruled; was the INTERIM) (p11)", () => {
    const src = `<program>\ntype E:enum = { Bad }\nfunction risky()! E { if (true) { fail E.Bad; } return 1; }\nlet <v:int=0/>\nfunction f() -> int { const r = match risky() { .Ok(v) :> v, .Bad :> 0 }; return r; }\n<p>\${@v}\${f()}</p>\n</program>\n`;
    binder(src);
    expect(codes(src.replace(".Ok(v) :> v", ".Ok(w) :> w"))).toEqual([]);
  });
});
