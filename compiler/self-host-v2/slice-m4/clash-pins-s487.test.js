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
