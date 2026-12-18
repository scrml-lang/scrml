// q11q12-binder-cell-clash-s487.test.js — lane s487-q11q12: the owner's S487 hand-off rulings Q11 + Q12
// ("11 and 12 yes.", scrml-support/user-voice-scrml.md "⭐ RULED — S487 hand-off Q11 + Q12").
//
// Q11 (ruling:user-voice-scrml.md-S487-q11-arm-binder-collides): an arm binder named like a cell —
//     `.B(v) :>`, `_ v :>`, `given v = … :>`, block-form `<match>` arm `<B(v)>` — is E-NAME-COLLIDES-STATE
//     (replaces #2303's INTERIM E-BOOTSTRAP-UNSUPPORTED; g-boot-arm-binder-named-like-cell-s487 resolved).
//     `<each as=v>` is NOT covered (not in the question) — not judged here.
// Q12 (ruling:user-voice-scrml.md-S487-q12-program-cell-component-handler): a local in a component's renders
//     handler named like a PROGRAM cell is E-NAME-COLLIDES-STATE (`@v` there is the program cell, §7.6.1).
//     Props stay legal (§15.10.1); a component's own cell beside a program cell of the same name is §7.6's.
//
// The `.B(v) :>` / `_ v :>` forms in function bodies, runs and handlers are pinned (code flipped to
// E-NAME-COLLIDES-STATE) in local-cell-clash-next5-s487.test.js; this file pins the forms #2303 left
// compiling (`given`, `<B(v)>`), every Q12 site, and the one-report checks.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const run = (files) => frontEnd(mods, Array.isArray(files) ? files : [{ path: "app.scrml", src: files }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const C = "E-NAME-COLLIDES-STATE";
const U = "E-BOOTSTRAP-UNSUPPORTED";
const K = "type K:enum = { A, B(n: int), C }\n";

const expectOne = (src, frag) => {
  const r = errs(src);
  expect(r.map((d) => d.code)).toEqual([C]);
  expect(r[0].message).toContain(frag);
  expect(r[0].message).toContain("ruled S487 Q11");
};

describe("Q11 — the `given v = @h :> { … }` binder named like a cell", () => {
  // a conditionally mounted `<card as=h>` gives the `given c = @h :> { … }` statement (§66.7.5)
  const G = (stmt) => `<program>\nlet <v:string="x"/>\nlet <show:bool=true/>\n<card label:string>\n    let <val:string=""/>\n</> renders <p>\${label}</p>\n<div if=@show><card as=h label="a"/></div>\n${stmt}\n<p>\${@v}</p>\n</program>\n`;
  const B = "the `given` binder `v` takes the name of the cell `@v`";
  test("in an inline handler", () => {
    expectOne(G(`<button onclick=\${ given v = @h :> { const w = 1; } }>b</button>`), B);
  });
  test("in a body-top run — at its top level and in a nested block", () => {
    expectOne(G(`\${ given v = @h :> { const w = 1; } }`), B);
    expectOne(G(`\${ if (true) { given v = @h :> { const w = 1; } } }`), B);
  });
  test("in a function body — reported once (resolveGiven, not the markup walk)", () => {
    expectOne(G(`function f() { given v = @h :> { const w = 1; } }\n<button onclick=\${ f() }>b</button>`), B);
    expectOne(G(`function f() { if (true) { given v = @h :> { const w = 1; } } }\n<button onclick=\${ f() }>b</button>`), B);
  });
  test("in a handler lambda's block — once (the callback's own `given` refusal stands beside it)", () => {
    const r = errs(G(`<button onclick=\${ const g = () => { given v = @h :> { const w = 1; } }; g(); }>b</button>`));
    expect(r.filter((d) => d.code === C).length).toBe(1);
    expect(r.filter((d) => d.code === C)[0].message).toContain(B);
  });
  test("a `given` binder of another name — and the handle's own name (an `as=` handle is no cell) — stay clean", () => {
    expect(codes(G(`<button onclick=\${ given c = @h :> { const w = 1; } }>b</button>`))).toEqual([]);
    expect(codes(G(`<button onclick=\${ given h = @h :> { const w = 1; } }>b</button>`))).toEqual([]);
    expect(codes(G(`\${ given c = @h :> { const w = 1; } }`))).toEqual([]);
    expect(codes(G(`function f() { given c = @h :> { const w = 1; } }\n<button onclick=\${ f() }>b</button>`))).toEqual([]);
  });
});

describe("Q11 — the block-form `<match>` arm binder `<B(v)>` named like a cell", () => {
  const M = (arms, head = `for=K on=@k`) => `<program>\n${K}let <v:string="x"/>\nlet <k:K=(K.A)/>\n<match ${head}>\n${arms}\n</match>\n<p>\${@v}</p>\n</program>\n`;
  const B = "the arm binder `v` takes the name of the cell `@v`";
  test("in the program's markup", () => {
    expectOne(M(`<A>"a"</>\n<B(v)>"b"</>\n<C>"c"</>`), B);
  });
  test("`for=` omitted over a proven `on=@cell` (typed arms) — judged, once", () => {
    expectOne(M(`<A>"a"</>\n<B(v)>"b"</>\n<C>"c"</>`, `on=(@k)`), B);
  });
  test("where the arms are untyped (`for=` names no type: resolveArmsUntyped) — still judged, once", () => {
    const r = errs(M(`<A>"a"</>\n<B(v)>"b"</>\n<C>"c"</>`, `for=Nope on=@k`));
    expect(r.filter((d) => d.code === C).length).toBe(1);
    expect(r.filter((d) => d.code === C)[0].message).toContain(B);
    expect(r.map((d) => d.code)).toContain("E-TYPE-UNKNOWN");
    expect(codes(M(`<A>"a"</>\n<B(w)>"b"</>\n<C>"c"</>`, `for=Nope on=@k`))).not.toContain(C);
  });
  test("an invalid arm's binder is judged too (its body is resolved with it bound)", () => {
    const r = codes(M(`<A>"a"</>\n<B(w)>"b"</>\n<C>"c"</>\n<Zed(v)>"z"</>`));
    expect(r.filter((c) => c === C).length).toBe(1);
    expect(r).toContain("E-MATCH-INVALID-ARM");
  });
  test("a binder of another name stays clean; the wildcard `<_(v)>` binds nothing (E-MATCH-INVALID-ARM only)", () => {
    expect(codes(M(`<A>"a"</>\n<B(w)><p>\${w}</p></>\n<C>"c"</>`))).toEqual([]);
    expect(codes(M(`<A>"a"</>\n<_(v)>"b"</>`))).toEqual(["E-MATCH-INVALID-ARM"]);
  });
  const CompM = (arms) => `<program>\n${K}let <v:string="x"/>\n<card title:string="x">\n    let <n:int=0/>\n    let <k:K=(K.A)/>\n</> renders <div><match for=K on=k>${arms}</match></div>\n<main><card title="t"/></main>\n<p>\${@v}</p>\n</program>\n`;
  test("in a component's renders: the component's own cell, and (Q12) a program cell", () => {
    expectOne(CompM(`<A>"a"</><B(n)>"b"</><C>"c"</>`), "the arm binder `n` takes the name of the cell `n` of `<card>`");
    expectOne(CompM(`<A>"a"</><B(v)>"b"</><C>"c"</>`), B);
  });
  test("in a component's renders: a binder named like a PROP stays legal (§15.10.1)", () => {
    expect(codes(CompM(`<A>"a"</><B(title)>"b"</><C>"c"</>`))).toEqual([]);
  });
});

describe("Q12 — a component's renders beside a PROGRAM cell", () => {
  const Comp = (body) => `<program>\n${K}let <v:string="x"/>\n<card title:string="x">\n    let <n:int=0/>\n</> renders <div><button onclick=\${ ${body} }>b</button></div>\n<main><card title="t"/></main>\n<p>\${@v}</p>\n</program>\n`;
  const L = "the local `v` takes the name of the cell `@v`";
  test("a handler local, at the top level and nested; a loop binder", () => {
    for (const body of [`const v = 1;`, `if (true) { const v = 1; }`, `const m = 1; for (const v of [m]) { }`]) {
      const r = errs(Comp(body));
      expect(r.map((d) => d.code)).toEqual([C]);
      expect(r[0].message).toContain("takes the name of the cell `@v`");
    }
  });
  test("the event-parameter (`${(e) => { … }}`) and one-expression handler forms", () => {
    const src = `<program>\nlet <v:string="x"/>\n<card title:string="x">\n</> renders <div><button onclick=\${(e) => { const v = 1; }}>b</button></div>\n<main><card title="t"/></main>\n<p>\${@v}</p>\n</program>\n`;
    expect(codes(src)).toEqual([C]);
    const one = `<program>\nlet <v:string="x"/>\nfunction keep(ys: int[]) { @v = "k"; }\n<card title:string="x">\n</> renders <div><button onclick=keep([1, 2].map((x: int) => { const v = x; return v; }))>b</button></div>\n<main><card title="t"/></main>\n<p>\${@v}</p>\n</program>\n`;
    expect(codes(one)).toEqual([C]);
  });
  test("an arm binder (`.B(v) :>`) in a component's handler", () => {
    expectOne(Comp(`const k = K.B(1); match k { .B(v) :> { }, else :> { } };`), "the arm binder `v` takes the name of the cell `@v`");
  });
  test("a lambda's local in a renders interpolation", () => {
    const src = `<program>\nlet <v:string="x"/>\n<card title:string="x">\n</> renders <p>\${ [1].map((q: int) => { const v = q; return q; })[0] }</p>\n<main><card title="t"/></main>\n<p>\${@v}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain(L);
  });
  test("a local of another name, and a local named like a PROP, stay clean", () => {
    expect(codes(Comp(`const w = 1;`))).toEqual([]);
    expect(codes(Comp(`const title = 1;`))).toEqual([]);
  });
  test("the component's own cell is the inner scope: a local named like both is labelled the component's, once", () => {
    const src = `<program>\nlet <n:string="x"/>\n<card title:string="x">\n    let <n:int=0/>\n</> renders <div><button onclick=\${ const n = 1; }>b</button></div>\n<main><card title="t"/></main>\n<p>\${@n}</p>\n</program>\n`;
    const r = errs(src).filter((d) => d.code === C);
    expect(r.length).toBe(1);
    expect(r[0].message).toContain("the cell `n` of `<card>`");
  });
  test("a component declared in a file with no program: no program cell is in scope there", () => {
    const files = [
      { path: "app.scrml", src: `<program>\nimport { card } from "./lib.scrml";\nlet <v:string="x"/>\n<main><card title="t"/></main>\n<p>\${@v}</p>\n</program>\n` },
      { path: "lib.scrml", src: `export <card title:string="x">\n</> renders <div><button onclick=\${ const v = 1; }>b</button></div>\n` },
    ];
    expect(codes(files)).toEqual([]);
  });
  test("a component's handler with no program cell of that name stays clean (no other cell drawn in)", () => {
    const src = `<program>\nlet <u:string="x"/>\n<card title:string="x">\n</> renders <div><button onclick=\${ const v = 1; }>b</button></div>\n<main><card title="t"/></main>\n<p>\${@u}</p>\n</program>\n`;
    expect(codes(src)).toEqual([]);
  });
});

// S488 Q14 (ruling:user-voice-scrml.md-S488-s487-qs-your-recs: keep) — a PROP named like a program cell does not take
// that cell out of scope: a handler local of the name stays E-NAME-COLLIDES-STATE; the prop itself is legal (§6.1.3).
// Shapes: ~/.cache/scrml/review/s488-qverify/q14/{propcell,propread}.boot.scrml.
describe("Q14 — a prop named like a program cell", () => {
  test("propcell: a handler local named like the prop AND a program cell — E-NAME-COLLIDES-STATE, once", () => {
    const src = `<program>\nlet <v:string="x"/>\n<card v:string="p"/> renders <div><p>\${v}</p><button onclick=\${ const v = "a"; @v = v; }>b</button></div>\n<main><card v="t"/><p>\${@v}</p></main>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the local `v` takes the name of the cell `@v`");
  });
  test("propread: the prop itself, named like a program cell, is legal — `${v}` is the prop, `${@v}` the cell", () => {
    expect(codes(`<program>\nlet <v:string="x"/>\n<card v:string="p"/> renders <div><p>\${v}</p><p>\${@v}</p></div>\n<main><card v="t"/></main>\n</program>\n`)).toEqual([]);
  });
  test("with no program cell of the name, the handler local named like the prop is legal (§15.10.1)", () => {
    expect(codes(`<program>\nlet <w:string="x"/>\n<card v:string="p"/> renders <div><p>\${v}</p><button onclick=\${ const v = "a"; @w = v; }>b</button></div>\n<main><card v="t"/><p>\${@w}</p></main>\n</program>\n`)).toEqual([]);
  });
});

describe("one report per binder — never both the function-body path and the markup walk", () => {
  test("an arm binder in a function body called from a handler: one report", () => {
    const src = `<program>\nlet <v:string="x"/>\n${K}function f(k: K) -> int { match k { .B(v) :> { }, else :> { } }; return 0; }\n<button onclick=\${ const q = f(K.A); }>b</button>\n<p>\${@v}</p>\n</program>\n`;
    expect(codes(src)).toEqual([C]);
  });
  test("a handler arm with the binder and a nested `given` both named like the cell: two binders, two reports", () => {
    const G = `<program>\nlet <v:string="x"/>\nlet <show:bool=true/>\n${K}let <k:K=(K.A)/>\n<card label:string>\n</> renders <p>\${label}</p>\n<div if=@show><card as=h label="a"/></div>\n<button onclick=\${ match @k { .B(v) :> { given v = @h :> { } }, else :> { } }; }>b</button>\n<p>\${@v}</p>\n</program>\n`;
    const r = errs(G).filter((d) => d.code === C);
    expect(r.length).toBe(2);
    expect(r.map((d) => d.message.slice(0, 20)).sort()).toEqual(["the `given` binder `", "the arm binder `v` t"]);
  });
  test("no E-BOOTSTRAP-UNSUPPORTED for a binder named like a cell anywhere (the INTERIM is gone)", () => {
    const src = `<program>\nlet <v:string="x"/>\n${K}function f(k: K) -> int { match k { .B(v) :> { }, else :> { } }; return 0; }\n<p>\${@v}\${f(K.A)}</p>\n</program>\n`;
    expect(codes(src)).not.toContain(U);
  });
});
