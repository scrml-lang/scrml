// local-cell-clash-next5-s487.test.js — lane s487-analyze-next5, the #2299 review LOW-2 residue of
// g-bootstrap-local-shadows-state-accepted-s469, plus the #2299 NIT-1 / LOW-1 pins.
//
// (a) A local in a component's renders handler named like that component's OWN cell
//     (`<card> let <n:int=0/> </> renders … onclick=${ const n = 1; }`) compiled. The renders read the cell
//     by its bare name (§66.5.2), so it is in scope there: now E-NAME-COLLIDES-STATE. A component's
//     ATTRIBUTE is a prop, not a cell — §15.10: "A local declaration, parameter or loop binder named like the
//     prop is not the prop (§15.10.1 Shadowing) and is writable" — and stays legal. A PROGRAM cell beside a
//     component's handler local was pinned clean here (#2299 review mutant M16); s487-q11q12 flips that pin:
//     ruling:user-voice-scrml.md-S487-q12-program-cell-component-handler — E-NAME-COLLIDES-STATE.
// (b) A `match` / `!{}` arm binder named like a cell (`.B(v) :>`, `_ v :>`) compiled, in function bodies too.
//     #2303 refused it E-BOOTSTRAP-UNSUPPORTED (INTERIM); s487-q11q12 builds the ruling
//     (ruling:user-voice-scrml.md-S487-q11-arm-binder-collides): E-NAME-COLLIDES-STATE.
//
// SPEC, verbatim:
//   §6.1.3  "**E-NAME-COLLIDES-STATE** (compile error): A local identifier declaration uses the same name as a
//           registered state cell in scope. Local names cannot shadow state names."
//   §7.3.3  "Shadowing in a NESTED block … is legal and unaffected. It never extends to a reactive cell's name:
//           a local named like a cell in scope, in any block, is `E-NAME-COLLIDES-STATE`" and (S479) "an arm
//           binder may shadow a name of the enclosing scope (nested-block shadowing, above)".
//   §7.6    "a LOCAL — a `let` / `const` / `lin` declared inside a function body (at any nesting depth) — with
//           the name of a reactive cell in scope is `E-NAME-COLLIDES-STATE` (§6.1.3) … *(Parameters and nested
//           `function` declarations are not decided by this ruling.)*"

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const C = "E-NAME-COLLIDES-STATE";
const U = "E-BOOTSTRAP-UNSUPPORTED";   // the handling form in a callback is still refused on its own
const K = "type K:enum = { A, B(n: int), C }\n";

// a component `<card>` with an attribute `title` and a child cell `n`; its renders hold a handler `body`
const Comp = (body) => `<program>\n${K}let <v:string="x"/>\n<card title:string="x">\n    let <n:int=0/>\n</> renders <div><button onclick=\${ ${body} }>b</button></div>\n<main><card title="t"/></main>\n<p>\${@v}</p>\n</program>\n`;

describe("s487-analyze-next5 (a) — a component's renders handler: its OWN cells are in scope", () => {
  test("a local named like the component's cell, at the handler's top level or nested: E-NAME-COLLIDES-STATE (p6 comp_cell_vs_handler_local_inside)", () => {
    for (const body of [`const n = 1;`, `if (true) { const n = 1; }`, `const m = 1; for (const n of [m]) { }`]) {
      const r = errs(Comp(body));
      expect(r.map((d) => d.code)).toEqual([C]);
      expect(r[0].message).toContain("takes the name of the cell `n` of `<card>`");
    }
  });
  test("the event-parameter handler form `${(e) => { … }}` is judged the same (bracedHandler `ev != \"\"`, #2299 N08)", () => {
    const src = `<program>\n<card title:string="x">\n    let <n:int=0/>\n</> renders <div><button onclick=\${(e) => { const n = 1; }}>b</button></div>\n<main><card title="t"/></main>\n</program>\n`;
    expect(codes(src)).toEqual([C]);
  });
  test("a child field's own renders inside the component sees the component's cells", () => {
    const src = `<program>\n<card title:string>\n    let <n:int=0/>\n    <inner x:int=0>\n    </> renders <button onclick=\${ const n = 1; }>b</button>\n</> renders <div>\${title}</div>\n<main><card title="t"/></main>\n</program>\n`;
    expect(codes(src)).toContain(C);
  });
  test("a local named like the component's ATTRIBUTE (a prop) stays legal (§15.10.1)", () => {
    expect(codes(Comp(`const title = 1;`))).toEqual([]);
  });
  test("a local of another name stays clean", () => {
    expect(codes(Comp(`const m = 1;`))).toEqual([]);
  });
  test("s487-q11q12 (Q12, flipped pin) — a PROGRAM cell beside a component renders handler local: E-NAME-COLLIDES-STATE (p6 comp_renders_handler; #2299 M16)", () => {
    const r = errs(Comp(`const v = 1;`));
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("takes the name of the cell `@v`");
    const nested = `<program>\nlet <v:string="x"/>\n<card title:string="x">\n</> renders <div><button onclick=\${ if (true) { const v = 1; } }>b</button></div>\n<main><card title="t"/></main>\n<p>\${@v}</p>\n</program>\n`;
    expect(codes(nested)).toEqual([C]);
  });
});

describe("s487-analyze-next5 (b) — an arm binder named like a cell: E-NAME-COLLIDES-STATE (s487-q11q12, Q11 ruled)", () => {
  const F = (body) => `<program>\nlet <v:string="x"/>\n${K}function f(k: K) -> int { ${body} return 0; }\n<p>\${@v}\${f(K.A)}</p>\n</program>\n`;
  const H = (body) => `<program>\n${K}let <v:string="x"/>\nlet <k:K=(K.A)/>\n<button onclick=\${ ${body} }>b</button>\n<p>\${@v}</p>\n</program>\n`;
  const RISKY = `type E:enum = { Bad }\nfunction risky()! E { fail E.Bad; }\n`;
  const expectInterim = (src, name = "v") => {
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the arm binder `" + name + "` takes the name of");
    expect(r[0].message).toContain("ruled S487 Q11");
    expect(r[0].message).not.toContain("INTERIM");
  };
  test("a payload binder `.B(v) :>` in a function body — statement, value, nested (p5 arm_binder_fn)", () => {
    expectInterim(F(`match k { .B(v) :> { }, else :> { } };`));
    expectInterim(F(`const q = match k { .B(v) :> v, else :> 0 };`));
    expectInterim(F(`if (true) { match k { .B(v) :> { }, else :> { } }; }`));
  });
  test("a whole-error binder `_ v :>` in a function body, in a run (top level and nested) (p5 whole_binder_*)", () => {
    expectInterim(`<program>\nlet <v:string="x"/>\n${RISKY}function f() -> int { risky() !{ _ v :> { } }; return 0; }\n<p>\${@v}\${f()}</p>\n</program>\n`);
    expectInterim(`<program>\nlet <v:string="x"/>\n${RISKY}\${ if (true) { risky() !{ _ v :> { } }; } }\n<p>\${@v}</p>\n</program>\n`);
    expectInterim(`<program>\nlet <v:string="x"/>\n${RISKY}\${ risky() !{ _ v :> { } }; }\n<p>\${@v}</p>\n</program>\n`);
  });
  test("a payload binder in a run's nested block, in a handler, in a handler's nested arm (p5 arm_binder_run / _handler)", () => {
    expectInterim(`<program>\n${K}let <v:string="x"/>\n\${ if (true) { const k = K.B(1); match k { .B(v) :> { }, else :> { } }; } }\n<p>\${@v}</p>\n</program>\n`);
    expectInterim(H(`match @k { .B(v) :> { @v = "q"; }, else :> { } };`));
    expectInterim(H(`match @k { .B(w) :> { match @k { .B(v) :> { }, else :> { } }; }, else :> { } };`));
  });
  test("an arm nested inside an expression (a value `match` written to a cell) is reached — as a ONE-expression handler and after a statement", () => {
    expectInterim(H(`@v = match @k { .B(v) :> "b", else :> "o" };`));
    expectInterim(H(`const q = 1; @v = "a" + match @k { .B(v) :> "b", else :> "o" };`));
    expect(codes(H(`@v = match @k { .B(w) :> "b", else :> "o" };`))).toEqual([]);
  });
  test("a component's handler: an arm binder named like the component's own cell", () => {
    expectInterim(Comp(`const k = K.B(1); match k { .B(n) :> { }, else :> { } };`), "n");
  });
  test("an arm binder in an expression lambda's body in a handler is found (one report)", () => {
    const r = codes(H(`const g = (z: K) => match z { .B(v) :> v, else :> 0 }; @v = "q";`));
    expect(r.filter((c) => c === U).length).toBe(1);   // the handling form in a callback (refused on its own)
    expect(r.filter((c) => c === C).length).toBe(1);   // the binder, once
    expect(errs(H(`const g = (z: K) => match z { .B(v) :> v, else :> 0 }; @v = "q";`)).filter((d) => d.message.includes("the arm binder `v`")).length).toBe(1);
  });
  test("a binder of another name, and `_`, stay clean", () => {
    expect(codes(F(`match k { .B(w) :> { }, else :> { } };`))).toEqual([]);
    expect(codes(F(`match k { .B(_) :> { }, else :> { } };`))).toEqual([]);
    expect(codes(H(`match @k { .B(w) :> { @v = "q"; }, else :> { } };`))).toEqual([]);
  });
});

describe("s487-analyze-next5 — #2299 NIT-1 pins: walks the clash check reaches", () => {
  // a conditionally mounted `<card as=h>` gives the `given c = @h :> { … }` statement (§66.7.5)
  const G = (stmt) => `<program>\nlet <v:string="x"/>\nlet <show:bool=true/>\n<card label:string>\n    let <val:string=""/>\n</> renders <p>\${label}</p>\n<div if=@show><card as=h label="a"/></div>\n${stmt}\n<p>\${@v}</p>\n</program>\n`;
  test("a `given` statement's body — in a handler and in a run's nested block (#2299 N03)", () => {
    expect(codes(G(`<button onclick=\${ given c = @h :> { const v = 1; } }>b</button>`))).toEqual([C]);
    expect(codes(G(`\${ if (true) { given c = @h :> { const v = 1; } } }`))).toEqual([C]);
    expect(codes(G(`<button onclick=\${ given c = @h :> { const w = 1; } }>b</button>`))).toEqual([]);
  });
  test("an arm block inside an expression-bodied lambda (#2299 N06)", () => {
    const H = (body) => `<program>\n${K}let <v:string="x"/>\n<button onclick=\${ ${body} }>b</button>\n<p>\${@v}</p>\n</program>\n`;
    // the handling form in a callback is refused on its own (E-BOOTSTRAP-UNSUPPORTED); the local is reached
    expect(codes(H(`const g = (z: K) => match z { .B(m) :> { const v = m; lift v; }, else :> 0 }; @v = "q";`))).toContain(C);
    expect(codes(H(`const g = (z: K) => match z { .B(m) :> { const w = m; lift w; }, else :> 0 }; @v = "q";`))).not.toContain(C);
  });
  test("a ONE-expression handler (`onclick=${ e }`, not a block): a lambda body's local in it is judged, once", () => {
    const H1 = (e) => `<program>\nlet <v:string="x"/>\nlet <xs:int[]=[1]/>\n<button onclick=\${ ${e} }>b</button>\n<p>\${@v}</p>\n</program>\n`;
    const r = codes(H1(`@xs = @xs.map((x: int) => { const v = x; return v; })`));
    expect(r.filter((c) => c === C).length).toBe(1);
    expect(codes(H1(`@xs = @xs.map((x: int) => { const w = x; return w; })`))).not.toContain(C);
    // the unquoted (Bare) and parenthesized (Paren) handler values, a call holding a block lambda
    const H2 = (attr) => `<program>\nlet <v:string="x"/>\nfunction keep(ys: int[]) { @v = "k"; }\n<button onclick=${attr}>b</button>\n<p>\${@v}</p>\n</program>\n`;
    expect(codes(H2(`keep([1, 2].map((x: int) => { const v = x; return v; }))`))).toEqual([C]);
    expect(codes(H2(`(keep([1, 2].map((x: int) => { const v = x; return v; })))`))).toEqual([C]);
    expect(codes(H2(`keep([1, 2].map((x: int) => { const w = x; return w; }))`))).toEqual([]);
    // the arrow handler `${() => { … }}` keeps one report
    expect(codes(`<program>\nlet <v:string="x"/>\n<button onclick=\${() => { const v = 1; }}>b</button>\n<p>\${@v}</p>\n</program>\n`)).toEqual([C]);
  });
  test("the event-parameter handler `${(e) => { … }}` beside a program cell (#2299 N08)", () => {
    expect(codes(`<program>\nlet <v:string="x"/>\n<button onclick=\${(e) => { const v = 1; }}>b</button>\n<p>\${@v}</p>\n</program>\n`)).toEqual([C]);
    expect(codes(`<program>\nlet <v:string="x"/>\n<button onclick=\${(e) => { const w = 1; @v = "y"; }}>b</button>\n<p>\${@v}</p>\n</program>\n`)).toEqual([]);
  });
});
