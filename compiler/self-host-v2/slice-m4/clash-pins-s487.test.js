// clash-pins-s487.test.js — lane s487-clash-pins: the #2309 review's two LOW pin gaps, and a
// deterministic sample of the cell-clash double-report fuzz (TESTS ONLY; no source change).
//
// The rulings pinned are #2309's: ruling:user-voice-scrml.md-S487-q11-arm-binder-collides (an arm /
// `given` binder named like a cell is E-NAME-COLLIDES-STATE) and
// ruling:user-voice-scrml.md-S487-q12-program-cell-component-handler (a local in a declaration's renders
// named like a PROGRAM cell is E-NAME-COLLIDES-STATE). SPEC §6.1.3 / §7.3.3 / §7.6.1.
//
// LOW-1 (#2309 review, mutant R11 survived): a `given` binder in a component's renders named like the
//   component's OWN cell — judged against the declaration's scope (own cells + program cells), so the
//   report names "the cell `show` of `<card>`". A walk that judged `given` against the program scope
//   only would lose it.
// LOW-2 (#2309 review, mutant R13 survived): a program-level child field WITH `renders` — its handler
//   local / `<B(v)>` arm named like a program cell is refused once. Such a field is its own nested user
//   declaration (analyze.scrml isNestedUserDecl: `renders` given), so its renders resolve in that
//   declaration's context (declCellScope), never in the program's with `env.own` set. These pins hold
//   the shape's behaviour (one report, at the local, naming `@v`); they do not reach handlerCellScope's
//   `inProgramCtx && env.own != ""` arm — see the lane report (R13 is an equivalent mutant).
//
// FUZZ SAMPLE: 40 programs drawn (seeded) from the lane's generator (~/.cache/scrml/review/s487-clash-pins
// gen.js): each clashing local / binder is reported exactly once, at its span; each non-clashing
// program reports no E-NAME-COLLIDES-STATE.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const C = "E-NAME-COLLIDES-STATE";
const K = "type K:enum = { A, B(n: int), C }\n";

describe("#2309 LOW-1 — a `given` binder in a component's renders named like the component's OWN cell", () => {
  const D09 = (binder) => `<program>\n<kid label:string>\n</> renders <p>\${label}</p>\n<card t:string="x">\n    let <show:bool=true/>\n</> renders <div><div if=show><kid as=h label="a"/></div><button onclick=\${ given ${binder} = @h :> { const w = 1; } }>b</button></div>\n<main><card t="t"/></main>\n</program>\n`;
  test("one E-NAME-COLLIDES-STATE, at the `given` statement, naming the cell `show` of `<card>`", () => {
    const src = D09("show");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the `given` binder `show` takes the name of the cell `show` of `<card>`");
    expect(r[0].message).toContain("ruled S487 Q11");
    // the `given` binder has no span of its own (#2309 review NIT-2): the report spans the statement
    expect(r[0].span.start).toBe(src.indexOf("given show"));
  });
  test("a `given` binder of another name stays clean", () => {
    expect(errs(D09("c")).map((d) => d.code)).toEqual([]);
  });
});

describe("#2309 LOW-2 — a program-level child field's own `renders`, a local / binder named like a program cell", () => {
  const FIELD = (renders) => `<program>\n${K}let <v:string="x"/>\nlet <k:K=(K.A)/>\nlet <email:string=""/>\n    renders ${renders}\n<p>\${@v}</p>\n</program>\n`;
  const one = (src, at, frag) => {
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain(frag);
    expect(r[0].span.start).toBe(src.indexOf(at));
  };
  test("FO07: a handler local `v` — one report naming `@v`", () => {
    const src = FIELD(`<input type="email" onclick=\${ const v = 1; }/>`);
    one(src, "const v", "the local `v` takes the name of the cell `@v`");
  });
  test("FO07: the local in a nested block of the handler — still once", () => {
    const src = FIELD(`<input type="email" onclick=\${ if (true) { const v = 1; } }/>`);
    one(src, "const v", "the local `v` takes the name of the cell `@v`");
  });
  test("FO08: a block-form `<match>` arm `<B(v)>` — one report naming `@v`", () => {
    const src = FIELD(`<div><match for=K on=@k><A>"a"</><B(v)>"b"</><C>"c"</></match></div>`);
    one(src, "v)>\"b\"", "the arm binder `v` takes the name of the cell `@v`");   // at the binder
  });
  test("a local named like the field itself is judged against the field's declaration (once)", () => {
    const src = FIELD(`<input type="email" onclick=\${ const email = 1; }/>`);
    one(src, "const email", "the local `email` takes the name of the cell");
  });
  test("an unrelated local / binder stays clean", () => {
    expect(errs(FIELD(`<input type="email" onclick=\${ const q = 1; }/>`)).map((d) => d.code)).toEqual([]);
    expect(errs(FIELD(`<div><match for=K on=@k><A>"a"</><B(w)>"b"</><C>"c"</></match></div>`)).map((d) => d.code)).toEqual([]);
  });
});

// ---- the fuzz sample -------------------------------------------------------------------------------
// 40 programs from the lane's generator (gen.js, seed 487, N=2400), picked by select.js to cover every
// binding form (const local, for-of, `.B(n)` / `_ n` arm binders, `given`, lambda-body local, `!{}`
// arm-block local, one-expression arm binders in a handler / interpolation / attribute, `<B(n)>`), every
// container (function body, body-top run, handler block, single-statement handler, one-expression lambda /
// `!{}` handler, interpolation, non-handler attribute, a `<match>` arm's handler), every owner (a program
// cell, `<card>`'s own cell, a program cell inside `<card>`'s renders) and nesting depth 0..3 (if / for /
// `match` arm / lambda blocks); the last ten clash nothing (binders named like a prop, a lambda / function
// parameter, a pool name with no cell). Each was picked where its non-clash twin compiles with no Error,
// so the program's Errors are its clash reports and nothing else. `⟦…⟧` marks a binding; `want[i]` is the
// owner its report names ("" = that binding is not reported).
const SAMPLE = [
  { id: 2088, owner: {"v":"program","u":"program"}, card: "<match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w2 = 0; match @k { .A :> { if (true) { for (const z1 of [1]) { risky() !{ _ :> { ⟦const v = 1;⟧ } }; } } }, else :> { } }; }>b</button></><C>\"c\"</></match>", top: "", prog: "<p class=${ match @k { .B(⟦v⟧) :> \"b\", else :> \"o\" } }>x</p><button onclick=${ risky() !{ _ :> { match @k { .A :> { if (true) { ⟦for (const v of [1, 2]) { }⟧ } }, else :> { } }; } } }>b</button>", want: ["`@v`","`@v`","`@v`"] },
  { id: 82, owner: {"v":"program","u":"program"}, card: "<match for=K on=@k><A>\"a\"</><B(⟦u⟧)>\"b\"</><C>\"c\"</></match>", top: "", prog: "<p>${ [1].map((p2: int) => { const g1 = [1].map((⟦u⟧: int) => 1); return p2; })[0] }</p><match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w4 = 0; for (const z3 of [1]) { ⟦given u = @h :> { const w = 1; }⟧ } }>b</button></><C>\"c\"</></match>", want: ["`@u`","","`@u`"] },
  { id: 1087, owner: {"v":"own","u":"own"}, card: "<button onclick=${ risky() !{ _ :> { match @k { .A :> { for (const z1 of [1]) { ⟦risky() !{ _ u :> { } };⟧ } }, else :> { } }; } } }>b</button><div class=${ [1].map((p7: int) => { if (true) { if (true) { ⟦const u = 1;⟧ } } return \"a\"; })[0] }>x</div>", top: "", prog: "<match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w6 = 0; if (true) { if (true) { const f5 = [1].map((p4: int) => { const g2 = [1].map((q3: int) => { ⟦const u = 1;⟧ return 1; }); return p4; }); } } }>b</button></><C>\"c\"</></match>", want: ["of `<card>`","of `<card>`",""] },
  { id: 367, owner: {"v":"program","u":"prop"}, card: "<button onclick=${ const w6 = 0; for (const z5 of [1]) { const f4 = [1].map((p3: int) => { const g1 = [1].map((q2: int) => { ⟦const u = 1;⟧ return 1; }); return p3; }); } }>b</button><match for=K on=@k><A>\"a\"</><B(⟦u⟧)>\"b\"</><C>\"c\"</></match>", top: "", prog: "<button onclick=${ if (true) { if (true) { ⟦match @k { .B(v) :> { }, else :> { } };⟧ } } }>b</button>", want: ["","","`@v`"] },
  { id: 552, owner: {"v":"own","u":"none"}, card: "<button onclick=${ const w4 = 0; match @k { .A :> { if (true) { for (const z3 of [1]) { const g1 = [1].map((q2: int) => { ⟦const v = 1;⟧ return 1; }); } } }, else :> { } }; }>b</button>", top: "function fn5(⟦v⟧: int) { const w6 = 1; }\n${ const w8 = 0; for (const z7 of [1]) { ⟦const u = 1;⟧ } }\n", prog: "<button onclick=${ fn5(1) }>f</button>", want: ["of `<card>`","",""] },
  { id: 525, owner: {"v":"program","u":"prop"}, card: "<button onclick=${ const w7 = 0; for (const z6 of [1]) { if (true) { for (const z5 of [1]) { const g4 = [1].map((⟦v⟧: int) => 1); } } } }>b</button>", top: "${ const w3 = 0; match @k { .A :> { const g1 = [1].map((q2: int) => { ⟦const u = 1;⟧ return 1; }); }, else :> { } }; }\n", prog: "<button onclick=${ @m = match @k { .B(⟦v⟧) :> 1, else :> 2 } }>b</button>", want: ["","","`@v`"] },
  { id: 1948, owner: {"v":"program","u":"prop"}, card: "<p>${ match @k { .B(⟦v⟧) :> 1, else :> 2 } }</p><button onclick=${ @m = match @k { .B(⟦u⟧) :> 1, else :> 2 } }>b</button>", top: "", prog: "<button onclick=${ risky() !{ _ :> { ⟦const u = 1;⟧ } } }>b</button>", want: ["`@v`","",""] },
  { id: 2156, owner: {"v":"none","u":"program"}, card: "", top: "${ const w1 = 0; match @k { .A :> { match @k { .A :> { ⟦for (const v of [1, 2]) { }⟧ }, else :> { } }; }, else :> { } }; }\nfunction fn6() { for (const z5 of [1]) { for (const z4 of [1]) { if (true) { const g2 = [1].map((q3: int) => { ⟦const v = 1;⟧ return 1; }); } } } }\n", prog: "<button onclick=${ fn6() }>f</button><button onclick=${ const w9 = 0; match @k { .A :> { const g7 = [1].map((q8: int) => { ⟦const u = 1;⟧ return 1; }); }, else :> { } }; }>b</button>", want: ["","","`@u`"] },
  { id: 100, owner: {"v":"prop","u":"program"}, card: "", top: "${ const w2 = 0; for (const z1 of [1]) { match @k { .A :> { match @k { .A :> { ⟦const u = 1;⟧ }, else :> { } }; }, else :> { } }; } }\n", prog: "<match for=K on=@k><A>\"a\"</><B(⟦v⟧)>\"b\"</><C>\"c\"</></match>", want: ["`@u`",""] },
  { id: 131, owner: {"v":"program","u":"own"}, card: "<p>${ [1].map((p3: int) => { const g1 = [1].map((q2: int) => { ⟦const u = 1;⟧ return 1; }); return p3; })[0] }</p><p>${ [1].map((p5: int) => { if (true) { if (true) { const g4 = [1].map((⟦u⟧: int) => 1); } } return p5; })[0] }</p><button onclick=${ ⟦const q2 = 1;⟧ }>b</button>", top: "", prog: "", want: ["of `<card>`","",""] },
  { id: 245, owner: {"v":"own","u":"prop"}, card: "<button onclick=${ const w3 = 0; if (true) { for (const z2 of [1]) { for (const z1 of [1]) { ⟦given v = @h :> { const w = 1; }⟧ } } } }>b</button>", top: "function fn6() { for (const z5 of [1]) { match @k { .A :> { for (const z4 of [1]) { ⟦for (const v of [1, 2]) { }⟧ } }, else :> { } }; } }\n", prog: "<p>${ match @k { .B(⟦u⟧) :> 1, else :> 2 } }</p><button onclick=${ fn6() }>f</button>", want: ["of `<card>`","",""] },
  { id: 393, owner: {"v":"program","u":"prop"}, card: "<button onclick=${ ⟦match @k { .B(v) :> { }, else :> { } };⟧ }>b</button>", top: "", prog: "<p class=${ match @k { .B(⟦v⟧) :> \"b\", else :> \"o\" } }>x</p><button onclick=${ @m = match @k { .B(⟦u⟧) :> 1, else :> 2 } }>b</button>", want: ["`@v`","`@v`",""] },
  { id: 430, owner: {"v":"program","u":"own"}, card: "", top: "function fn4() { for (const z3 of [1]) { for (const z2 of [1]) { for (const z1 of [1]) { risky() !{ _ :> { ⟦const v = 1;⟧ } }; } } } }\n", prog: "<button onclick=${ fn4() }>f</button><button onclick=${ [1].map((p5: int) => { ⟦const v = 1;⟧ return p5; }) }>b</button>", want: ["`@v`","`@v`"] },
  { id: 500, owner: {"v":"none","u":"program"}, card: "<p class=${ match @k { .B(⟦q0⟧) :> \"b\", else :> \"o\" } }>x</p>", top: "function fn6(⟦q2⟧: int) { const w7 = 1; }\n", prog: "<p>${ [1].map((p5: int) => { const f4 = [1].map((p3: int) => { const g1 = [1].map((q2: int) => { ⟦const u = 1;⟧ return 1; }); return p3; }); return p5; })[0] }</p><button onclick=${ fn6(1) }>f</button>", want: ["","","`@u`"] },
  { id: 802, owner: {"v":"own","u":"prop"}, card: "<p class=${ match @k { .B(⟦u⟧) :> \"b\", else :> \"o\" } }>x</p><match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w1 = 0; ⟦const u = 1;⟧ }>b</button></><C>\"c\"</></match><button onclick=${ @m = match @k { .B(⟦v⟧) :> 1, else :> 2 } }>b</button>", top: "", prog: "", want: ["","","of `<card>`"] },
  { id: 838, owner: {"v":"own","u":"none"}, card: "<match for=K on=@k><A>\"a\"</><B(⟦v⟧)>\"b\"</><C>\"c\"</></match>", top: "${ const w1 = 0; match @k { .A :> { match @k { .A :> { ⟦given u = @h :> { const w = 1; }⟧ }, else :> { } }; }, else :> { } }; }\n", prog: "<match for=K on=@k><A>\"a\"</><B(⟦v⟧)>\"b\"</><C>\"c\"</></match>", want: ["of `<card>`","",""] },
  { id: 991, owner: {"v":"none","u":"program"}, card: "<button onclick=${ risky() !{ _ :> { match @k { .A :> { match @k { .A :> { match @k { .A :> { ⟦const v = 1;⟧ }, else :> { } }; }, else :> { } }; }, else :> { } }; } } }>b</button>", top: "function fn1(⟦u⟧: int) { const w2 = 1; }\n", prog: "<button onclick=${ fn1(1) }>f</button><button onclick=${ @m = match @k { .B(⟦u⟧) :> 1, else :> 2 } }>b</button>", want: ["","","`@u`"] },
  { id: 2225, owner: {"v":"own","u":"own"}, card: "<button onclick=${ [1].map((p4: int) => { ⟦const u = 1;⟧ return p4; }) }>b</button>", top: "${ const w3 = 0; if (true) { const f2 = [1].map((p1: int) => { ⟦const q0 = 1;⟧ return p1; }); } }\n", prog: "<button onclick=${ const w5 = 0; ⟦given u = @h :> { const w = 1; }⟧ }>b</button>", want: ["of `<card>`","",""] },
  { id: 2271, owner: {"v":"none","u":"own"}, card: "<button onclick=${ const w5 = 0; ⟦for (const u of [1, 2]) { }⟧ }>b</button>", top: "${ const w3 = 0; for (const z2 of [1]) { for (const z1 of [1]) { if (true) { ⟦risky() !{ _ v :> { } };⟧ } } } }\nfunction fn4() { risky() !{ _ :> { ⟦const u = 1;⟧ } }; }\n", prog: "<button onclick=${ fn4() }>f</button>", want: ["of `<card>`","",""] },
  { id: 78, owner: {"v":"none","u":"program"}, card: "<button onclick=${ risky() !{ _ :> { for (const z2 of [1]) { const g1 = [1].map((⟦v⟧: int) => 1); } } } }>b</button><button onclick=${ const w3 = 0; ⟦given u = @h :> { const w = 1; }⟧ }>b</button>", top: "${ const w4 = 0; ⟦for (const v of [1, 2]) { }⟧ }\n", prog: "", want: ["","`@u`",""] },
  { id: 114, owner: {"v":"own","u":"none"}, card: "<p class=${ match @k { .B(⟦v⟧) :> \"b\", else :> \"o\" } }>x</p><button onclick=${ @m = match @k { .B(⟦u⟧) :> 1, else :> 2 } }>b</button><button onclick=${ const w1 = 0; ⟦for (const v of [1, 2]) { }⟧ }>b</button>", top: "", prog: "", want: ["of `<card>`","","of `<card>`"] },
  { id: 118, owner: {"v":"prop","u":"program"}, card: "", top: "${ const w2 = 0; match @k { .A :> { ⟦for (const v of [1, 2]) { }⟧ }, else :> { } }; }\n", prog: "<button onclick=${ const w1 = 0; ⟦const u = 1;⟧ }>b</button>", want: ["","`@u`"] },
  { id: 122, owner: {"v":"program","u":"prop"}, card: "<match for=K on=@k><A>\"a\"</><B(⟦v⟧)>\"b\"</><C>\"c\"</></match>", top: "", prog: "<button onclick=${ match @k { .A :> { if (true) { for (const z1 of [1]) { ⟦given u = @h :> { const w = 1; }⟧ } } }, else :> { } }; }>b</button>", want: ["`@v`",""] },
  { id: 134, owner: {"v":"prop","u":"program"}, card: "", top: "${ const w1 = 0; if (true) { if (true) { ⟦given q0 = @h :> { const w = 1; }⟧ } } }\n", prog: "<button onclick=${ risky() !{ _ :> { match @k { .A :> { const g2 = [1].map((⟦v⟧: int) => 1); }, else :> { } }; } } }>b</button><p>${ match @k { .B(⟦u⟧) :> 1, else :> 2 } }</p>", want: ["","","`@u`"] },
  { id: 184, owner: {"v":"prop","u":"own"}, card: "<button onclick=${ const w2 = 0; for (const z1 of [1]) { if (true) { if (true) { ⟦risky() !{ _ u :> { } };⟧ } } } }>b</button>", top: "function fn3() { match @k { .A :> { if (true) { ⟦risky() !{ _ v :> { } };⟧ } }, else :> { } }; }\n${ const w6 = 0; match @k { .A :> { const g4 = [1].map((q5: int) => { ⟦const v = 1;⟧ return 1; }); }, else :> { } }; }\n", prog: "<button onclick=${ fn3() }>f</button>", want: ["of `<card>`","",""] },
  { id: 197, owner: {"v":"own","u":"own"}, card: "<p class=${ match @k { .B(⟦u⟧) :> \"b\", else :> \"o\" } }>x</p>", top: "function fn1(⟦q0⟧: int) { const w2 = 1; }\n${ const w3 = 0; ⟦const u = 1;⟧ }\n", prog: "<button onclick=${ fn1(1) }>f</button>", want: ["of `<card>`","",""] },
  { id: 232, owner: {"v":"program","u":"prop"}, card: "<p>${ match @k { .B(⟦v⟧) :> 1, else :> 2 } }</p><match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w2 = 0; const g1 = [1].map((⟦u⟧: int) => 1); }>b</button></><C>\"c\"</></match><match for=K on=@k><A>\"a\"</><B(⟦q2⟧)>\"b\"</><C>\"c\"</></match>", top: "", prog: "", want: ["`@v`","",""] },
  { id: 238, owner: {"v":"prop","u":"program"}, card: "", top: "", prog: "<match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w2 = 0; for (const z1 of [1]) { ⟦match @k { .B(u) :> { }, else :> { } };⟧ } }>b</button></><C>\"c\"</></match><button onclick=${ ⟦match @k { .B(v) :> { }, else :> { } };⟧ }>b</button>", want: ["`@u`",""] },
  { id: 278, owner: {"v":"prop","u":"program"}, card: "", top: "${ const w3 = 0; if (true) { if (true) { match @k { .A :> { const g1 = [1].map((q2: int) => { ⟦const u = 1;⟧ return 1; }); }, else :> { } }; } } }\n${ const w4 = 0; if (true) { if (true) { risky() !{ _ :> { ⟦const v = 1;⟧ } }; } } }\n${ const w8 = 0; for (const z7 of [1]) { if (true) { for (const z6 of [1]) { const g5 = [1].map((⟦u⟧: int) => 1); } } } }\n", prog: "", want: ["`@u`","",""] },
  { id: 368, owner: {"v":"program","u":"none"}, card: "<button onclick=${ @m = match @k { .B(⟦v⟧) :> 1, else :> 2 } }>b</button><p class=${ match @k { .B(⟦q1⟧) :> \"b\", else :> \"o\" } }>x</p><match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w2 = 0; for (const z1 of [1]) { risky() !{ _ :> { ⟦const u = 1;⟧ } }; } }>b</button></><C>\"c\"</></match>", top: "", prog: "", want: ["`@v`","",""] },
  { id: 3, owner: {"v":"prop","u":"none"}, card: "<match for=K on=@k><A>\"a\"</><B(⟦v⟧)>\"b\"</><C>\"c\"</></match><match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w5 = 0; for (const z4 of [1]) { if (true) { for (const z3 of [1]) { risky() !{ _ :> { ⟦const u = 1;⟧ } }; } } } }>b</button></><C>\"c\"</></match>", top: "", prog: "<button onclick=${ risky() !{ _ :> { match @k { .A :> { const g1 = [1].map((q2: int) => { ⟦const v = 1;⟧ return 1; }); }, else :> { } }; } } }>b</button>", want: ["","",""] },
  { id: 8, owner: {"v":"own","u":"none"}, card: "<p class=${ match @k { .B(⟦u⟧) :> \"b\", else :> \"o\" } }>x</p>", top: "function fn5() { ⟦match @k { .B(u) :> { }, else :> { } };⟧ }\n", prog: "<match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w4 = 0; if (true) { for (const z3 of [1]) { match @k { .A :> { const g1 = [1].map((q2: int) => { ⟦const u = 1;⟧ return 1; }); }, else :> { } }; } } }>b</button></><C>\"c\"</></match><button onclick=${ fn5() }>f</button>", want: ["","",""] },
  { id: 295, owner: {"v":"prop","u":"prop"}, card: "<button onclick=${ risky() !{ _ :> { for (const z5 of [1]) { for (const z4 of [1]) { for (const z3 of [1]) { ⟦risky() !{ _ u :> { } };⟧ } } } } } }>b</button><p>${ match @k { .B(⟦u⟧) :> 1, else :> 2 } }</p>", top: "function fn1(⟦v⟧: int) { const w2 = 1; }\n", prog: "<button onclick=${ fn1(1) }>f</button>", want: ["","",""] },
  { id: 521, owner: {"v":"own","u":"prop"}, card: "<p>${ [1].map((p7: int) => { const g6 = [1].map((⟦v⟧: int) => 1); return p7; })[0] }</p>", top: "${ const w8 = 0; match @k { .A :> { match @k { .A :> { ⟦given v = @h :> { const w = 1; }⟧ }, else :> { } }; }, else :> { } }; }\n", prog: "<button onclick=${ const w5 = 0; if (true) { const f4 = [1].map((p3: int) => { const f2 = [1].map((p1: int) => { ⟦const v = 1;⟧ return p1; }); return p3; }); } }>b</button>", want: ["","",""] },
  { id: 540, owner: {"v":"none","u":"none"}, card: "<button onclick=${ const g1 = [1].map((⟦v⟧: int) => 1); }>b</button>", top: "${ const w4 = 0; risky() !{ _ :> { ⟦const v = 1;⟧ } }; }\n", prog: "<button onclick=${ [1].map((p3: int) => { if (true) { if (true) { const g2 = [1].map((⟦u⟧: int) => 1); } } return p3; }) }>b</button>", want: ["","",""] },
  { id: 827, owner: {"v":"prop","u":"none"}, card: "", top: "function fn1() { ⟦for (const u of [1, 2]) { }⟧ }\nfunction fn3() { if (true) { match @k { .A :> { ⟦given u = @h :> { const w = 1; }⟧ }, else :> { } }; } }\n", prog: "<button onclick=${ fn1() }>f</button><match for=K on=@k><A>\"a\"</><B(w)><button onclick=${ const w2 = 0; if (true) { match @k { .A :> { ⟦given v = @h :> { const w = 1; }⟧ }, else :> { } }; } }>b</button></><C>\"c\"</></match><button onclick=${ fn3() }>f</button>", want: ["","",""] },
  { id: 1103, owner: {"v":"prop","u":"none"}, card: "<button onclick=${ if (true) { ⟦match @k { .B(u) :> { }, else :> { } };⟧ } }>b</button><button onclick=${ @m = match @k { .B(⟦v⟧) :> 1, else :> 2 } }>b</button>", top: "", prog: "<match for=K on=@k><A>\"a\"</><B(⟦u⟧)>\"b\"</><C>\"c\"</></match>", want: ["","",""] },
  { id: 1396, owner: {"v":"own","u":"prop"}, card: "<button onclick=${ risky() !{ _ :> { if (true) { ⟦for (const u of [1, 2]) { }⟧ } } } }>b</button>", top: "function fn1(⟦v⟧: int) { const w2 = 1; }\n${ const w3 = 0; match @k { .A :> { if (true) { match @k { .A :> { ⟦match @k { .B(u) :> { }, else :> { } };⟧ }, else :> { } }; } }, else :> { } }; }\n", prog: "<button onclick=${ fn1(1) }>f</button>", want: ["","",""] },
  { id: 1511, owner: {"v":"prop","u":"prop"}, card: "<button onclick=${ risky() !{ _ :> { ⟦given v = @h :> { const w = 1; }⟧ } } }>b</button>", top: "", prog: "<button onclick=${ if (true) { for (const z1 of [1]) { ⟦for (const v of [1, 2]) { }⟧ } } }>b</button><div class=${ [1].map((p2: int) => { ⟦const u = 1;⟧ return \"a\"; })[0] }>x</div>", want: ["","",""] },
  { id: 1938, owner: {"v":"own","u":"program"}, card: "<div class=${ [1].map((p6: int) => { const g5 = [1].map((⟦u⟧: int) => 1); return \"a\"; })[0] }>x</div>", top: "function fn4() { if (true) { match @k { .A :> { for (const z3 of [1]) { const g1 = [1].map((q2: int) => { ⟦const v = 1;⟧ return 1; }); } }, else :> { } }; } }\n", prog: "<p>${ match @k { .B(⟦v⟧) :> 1, else :> 2 } }</p><button onclick=${ fn4() }>f</button>", want: ["","",""] },
];

const POOL = ["v", "u"];
// the program gen.js lays out around the three fragments (card renders, program body top, <main> markup)
const build = (owner, card, top, prog) => {
  const own = (o) => POOL.filter((n) => owner[n] === o);
  return "<program>\ntype K:enum = { A, B(n: int), C }\ntype E:enum = { Bad }\nfunction risky()! E { fail E.Bad; }\n"
    + own("program").map((n) => `let <${n}:string="x"/>\n`).join("") + "let <k:K=(K.A)/>\nlet <m:int=0/>\nlet <show:bool=true/>\n"
    + "<kid label:string>\n</> renders <p>${label}</p>\n"
    + `<card t:string="x"${own("prop").map((n) => ` ${n}:string="y"`).join("")}>\n` + own("own").map((n) => `    let <${n}:string=""/>\n`).join("")
    + "    let <show2:bool=true/>\n</> renders <div><div if=show2><kid as=h label=\"a\"/></div>" + card + "</div>\n"
    + "<div if=@show><kid as=h label=\"a\"/></div>\n" + top
    + `<main><card t="t"${own("prop").map((n) => ` ${n}="z"`).join("")}/>` + prog + "</main>\n"
    + own("program").map((n) => `<p>\${@${n}}</p>\n`).join("") + "</program>\n";
};
// strip the ⟦…⟧ marks: the source and each binding's [start, end]; `twin` renames each binding's pool name
const unmark = (s, twin) => {
  let out = "", i = 0, k = 0, open = -1;
  const spans = [];
  while (i < s.length) {
    if (s[i] === "⟦") { open = out.length; i++; continue; }
    if (s[i] === "⟧") {
      if (twin) out = out.slice(0, open) + out.slice(open).replace(/\b(v|u)\b/, `r${k}`);
      spans.push({ start: open, end: out.length }); k++; i++; continue;
    }
    out += s[i]; i++;
  }
  return { src: out, spans };
};

describe("cell-clash fuzz sample (seed 487) — each clashing binding reported exactly once, nothing else", () => {
  for (const s of SAMPLE) {
    test(`#${s.id}`, () => {
      const m = unmark(build(s.owner, s.card, s.top, s.prog), false);
      const r = errs(m.src);
      expect(r.every((d) => d.code === C)).toBe(true);
      expect(m.spans.length).toBe(s.want.length);
      m.spans.forEach((sp, i) => {
        const at = r.filter((d) => d.span.start >= sp.start && d.span.start <= sp.end);
        expect(at.length).toBe(s.want[i] === "" ? 0 : 1);
        if (s.want[i] !== "") expect(at[0].message).toContain(s.want[i]);
      });
      expect(r.length).toBe(s.want.filter((w) => w !== "").length);
      // the twin (every binding renamed off the pool) compiles with no Error
      expect(errs(unmark(build(s.owner, s.card, s.top, s.prog), true).src)).toEqual([]);
    });
  }
});
