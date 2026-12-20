// analyze-rulings-s488.test.js — lane s488-analyze-rulings: the S488 owner-delegated rulings in the bootstrap analyzer.
//
// Rulings: ruling:user-voice-scrml.md-S488-s487-qs-your-recs ("your recs"),
// ruling:user-voice-scrml.md-S488-q7-meta-locals-not-exempt and
// ruling:user-voice-scrml.md-S488-o19-own-value-beside-fields-error ("your recs on both").
// SPEC, as amended (S488):
//   §6.1.3  "Names a caller supplies (function / `fn` / lambda parameters, component props §15.10.1) are legal; names a
//           body introduces (`let` / `const` / `lin`, a nested function, loop / arm / `given` binders, `<each as>`) are
//           `E-NAME-COLLIDES-STATE`."
//   §17.7.3 "The bound `name` is a local identifier per §6.1 … named like a reactive cell in scope it is
//           `E-NAME-COLLIDES-STATE` (§6.1.3), as an arm binder is (S487 Q11)."
//   §22.12  "(This admits the name for E-META-001 only; a body-local named like a cell in scope is still
//           `E-NAME-COLLIDES-STATE`, §6.1.3, §7.3.3.)"
//   §66.3   O19 RULED: "An own value or an own `:T` beside attributes or child fields … is a compile error,
//           `E-DECL-OWN-VALUE-BESIDE-FIELDS`".
//   §66.2.2 O31 (RULED S473 D6): "A `single` enum declaration with no initial variant (`<phase:Phase single>`) takes the
//           FIRST state-child's variant and `W-ENGINE-INITIAL-MISSING` fires".
//   §34     E-COMPONENT-ENGINE-SCOPE — an `<engine>` (or a `single` declaration) at ANY depth of a multi-instance
//           declaration (S488 Q8).
// Q3 (nested function) is pinned in nested-fn-s477.test.js, Q4 (E-SCOPE-010) in local-cell-clash-s487.test.js,
// Q14 (a prop does not shield a program cell) in q11q12-binder-cell-clash-s487.test.js.

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 300000 });
afterEach(() => expectNoPageErrors());

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const errs = (src) => fe(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const C = "E-NAME-COLLIDES-STATE";
const $ = (sel) => document.querySelector(sel);
let k = 0;

describe("`<each as=v>` — an explicit row name named like a cell in scope (S488)", () => {
  const P = (each) => `<program>\n<v:string="x"/>\n<xs:string[]=(["a"])/>\n<ul>${each}</ul>\n<p>\${@v}</p>\n</program>\n`;
  test("`as v` and `as=v` beside the program cell `v`: E-NAME-COLLIDES-STATE at the `as` attribute, once each", () => {
    for (const each of [`<each in=@xs as v><li>\${v}</li></each>`, `<each in=@xs as=v><li>\${v}</li></each>`]) {
      const src = P(each);
      const r = errs(src);
      expect(r.map((d) => d.code)).toEqual([C]);
      expect(r[0].message).toContain("the `<each>` row name `v` takes the name of the cell `@v`");
      expect(src.slice(r[0].span.start, r[0].span.end)).toMatch(/^as=?\s*v$/);
    }
  });
  test("another row name compiles; no `as` beside a cell named `item` compiles (the minted name is never judged)", () => {
    expect(codes(P(`<each in=@xs as w><li>\${w}</li></each>`))).toEqual([]);
    expect(codes(`<program>\n<item:string="x"/>\n<xs:string[]=(["a"])/>\n<ul><each in=@xs><li>\${@.}</li></each></ul>\n<p>\${@item}</p>\n</program>\n`)).toEqual([]);
  });
  test("in a component's renders: its own cell, and (Q12) the program's", () => {
    const src = `<program>\n<v:string="x"/>\n<card t:string="a"> let <n:int=0/> </> renders <ul><each in=(["a"]) as n><li>\${n}</li></each><each in=(["a"]) as v><li>\${v}</li></each><each in=(["a"]) as t><li>\${t}</li></each></ul>\n<card/>\n<p>\${@v}</p>\n</program>\n`;
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([C, C]);
    expect(r[0].message).toContain("the `<each>` row name `n` takes the name of the cell `n` of `<card>`");
    expect(r[1].message).toContain("the `<each>` row name `v` takes the name of the cell `@v`");
  });
});

describe("Tier-0 `${ for … }` in markup — its binder and its body's locals (S487 #2299 PA ruling, built S488)", () => {
  const P = (loop) => `<program>\n<v:string="x"/>\n<ul>${loop}</ul>\n<p>\${@v}</p>\n</program>\n`;
  test("the `for … of` binder named like a cell — once", () => {
    const r = errs(P(`\${ for (const v of ["a"]) { lift <li>\${v}</li>; } }`));
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the loop binder `v` takes the name of the cell `@v`");
  });
  test("a body local named like a cell — once (the lifted markup is not walked twice)", () => {
    const r = errs(P(`\${ for (const q of ["a"]) { const v = q; lift <li>\${v}</li>; } }`));
    expect(r.map((d) => d.code)).toEqual([C]);
    expect(r[0].message).toContain("the local `v` takes the name of the cell `@v`");
  });
  test("a lambda body's local in the lifted markup's interpolation — once", () => {
    const r = errs(P(`\${ for (const q of ["a"]) { lift <li>\${ ["b"].map((s: string) => { const v = s; return v; })[0] }</li>; } }`));
    expect(r.map((d) => d.code)).toEqual([C]);
  });
  test("other names compile", () => {
    expect(codes(P(`\${ for (const q of ["a"]) { const w = q; lift <li>\${w}</li>; } }`))).toEqual([]);
  });
});

// Q7 is superseded (s489 lane s489-analyze-i): ruling:user-voice-scrml.md-S489-meta-local-names — "a `^{ }` body-local
// may reuse a cell's name (§22.12 meta scope)"; a runtime body too (pa-ruled:S489-meta-locals-runtime). The pins are
// inverted, not dropped: the shapes S488 Q7 refused now compile. (analyze-i-s489.test.js pins the rest.)
describe("Q7 superseded by S489 — a `^{}` body-local named like a cell is NOT E-NAME-COLLIDES-STATE", () => {
  test("a runtime `^{}`: at its top level and nested", () => {
    for (const body of [`let v = "a"; meta.emit("<p>" + v + "</p>");`, `if (true) { let v = "a"; meta.emit("<p>" + v + "</p>"); }`]) {
      expect(codes(`<program>\n<v:string="x"/>\n<div id="o">^{ ${body} }</div>\n<p>\${@v}</p>\n</program>\n`)).toEqual([]);
    }
  });
  test("a compile-time `^{}`", () => {
    expect(codes(`<program>\n<v:string="x"/>\n^{ const v = 1; }\n<p>\${@v}</p>\n</program>\n`)).toEqual([]);
  });
  test("another name compiles", () => {
    expect(codes(`<program>\n<v:string="x"/>\n<div id="o">^{ let w = "a"; meta.emit("<p>" + w + "</p>"); }</div>\n<p>\${@v}</p>\n</program>\n`)).toEqual([]);
  });
});

describe("O19 RULED — an own value / own `:T` beside attributes or child fields: E-DECL-OWN-VALUE-BESIDE-FIELDS", () => {
  const D = "E-DECL-OWN-VALUE-BESIDE-FIELDS";
  const TOP = (decl) => `${decl}\nrenders <p>c</p>\n<program>\n<card/>\n</program>\n`;
  test("beside an attribute, beside a child field, an own type beside a child field", () => {
    for (const [decl, what] of [
      [`<card:int=0 step:int=1/>`, "has an own value AND attributes (`step`)"],
      [`<card:int=0>\nlet <ok:bool=false/>\n</>`, "has an own value AND child fields (`<ok>`)"],
      [`<card:int>\nlet <ok:bool=false/>\n</>`, "has an own type `:int` AND child fields (`<ok>`)"],
    ]) {
      const r = errs(TOP(decl));
      expect(r.map((d) => d.code)).toEqual([D]);
      expect(r[0].message).toContain("`<card>` " + what);
      expect(r[0].message).toContain("`<card> <phase:Phase=.Idle>…</> </>`, read as `@card.phase`");
    }
  });
  test("at depth: a child field with an own value and fields of its own; a program cell with child fields — one report each", () => {
    const r = errs(`<card title:string="t">\n<sub:int=0>\nlet <ok:bool=false/>\n</>\n</>\nrenders <p>c</p>\n<program>\n<card/>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([D]);
    expect(r[0].message).toContain("`<sub>` has an own value AND child fields (`<ok>`)");
    const r2 = errs(`<program>\nlet <card:int=0>\nlet <ok:bool=false/>\n</>\n<p>\${@card}</p>\n</program>\n`);
    expect(r2.map((d) => d.code)).toEqual([D]);
  });
  test("not this error: the child-field spelling, and an own value with state-children only", () => {
    expect(codes(`type Phase:enum = { Idle, Done }\n<card>\nlet <phase:Phase=.Idle>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n</>\nrenders <p>\${@card.phase}</p>\n<program>\n<card/>\n</program>\n`)).not.toContain(D);
    expect(codes(`type Phase:enum = { Idle, Done }\n<phase:Phase=.Idle single>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n<program>\n<p>\${@phase}</p>\n</program>\n`)).toEqual([]);
  });
});

describe("Q8 — `<engine>` at any depth of a multi-instance declaration: E-COMPONENT-ENGINE-SCOPE", () => {
  test("in a child field's body (was E-DECL-STATE-CHILD)", () => {
    const r = errs(`type Phase:enum = { Idle, Done }\n<card title:string="t">\n<sub:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n</>\nrenders <p>c</p>\n<program>\n<card/>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-COMPONENT-ENGINE-SCOPE"]);
    expect(r[0].message).toContain("`<engine>` in the body of the field `sub` of `<card>`");
  });
  test("in a program cell's body it stays E-DECL-STATE-CHILD (a program cell is no component)", () => {
    const r = errs(`type Phase:enum = { Idle, Done }\n<program>\n<sub:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n<p>\${@sub}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toContain("E-DECL-STATE-CHILD");
    expect(r.map((d) => d.code)).not.toContain("E-COMPONENT-ENGINE-SCOPE");
  });
});

describe("Q1-S1 (O31) — an own `:T` with no `=` carrying a transition graph", () => {
  const SINGLE = `type Phase:enum = { Idle, Done }\n<phase:Phase single>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n<program>\n<button id="b" onclick=\${ @phase = .Done; }>b</button>\n<p id="c">\${@phase}</p>\n</program>\n`;
  test("`single`: builds — starts at the first state-child's variant, W-ENGINE-INITIAL-MISSING (a Warning)", () => {
    const r = fe(SINGLE);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    const w = r.diags.filter((d) => d.code === "W-ENGINE-INITIAL-MISSING");
    expect(w.length).toBe(1);
    expect(w[0].severity).toBe("Warning");
    expect(w[0].message).toContain("starts at its first state-child's variant, `.Idle`");
  });
  test("`single`: runs — `.Idle`, then a click follows the edge to `.Done`", async () => {
    const r = fe(SINGLE);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "s488-o31-" + k++);
    expect($("#c").textContent).toContain("Idle");
    click($("#b"));
    expect($("#c").textContent).toContain("Done");
  });
  test("a `single` program cell with no `=`: builds and runs the same way (was refused naming O33)", async () => {
    const src = `<program>\ntype Phase:enum = { Idle, Done }\n<phase:Phase single>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\nfunction finish() { @phase = .Done; }\n<button id="b" onclick=finish()>b</button>\n<p id="c">\${@phase == .Done ? "done" : "idle"}</p>\n</program>\n`;
    const r = fe(src);
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    expect(r.diags.filter((d) => d.code === "W-ENGINE-INITIAL-MISSING").length).toBe(1);
    await loadProgram(r.core, "s488-o31p-" + k++);
    expect($("#c").textContent).toBe("idle");
    click($("#b"));
    expect($("#c").textContent).toBe("done");
  });
  test("a non-enum own type, or no state-children: not this build (unchanged)", () => {
    expect(errs(`type Phase:enum = { Idle, Done }\n<phase:Phase single>\n</>\n<program>\n<p>c</p>\n</program>\n`).map((d) => d.code)).not.toContain("W-ENGINE-INITIAL-MISSING");
  });
  test("not `single`: refused by name (INTERIM — a lifecycle beside a graph is not built), never dropped", () => {
    const r = errs(`type Phase:enum = { Idle, Done }\n<phase:Phase>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n<program>\n<p>c</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(r[0].message).toContain("starts it at `not` with the implicit `(not to Phase)` lifecycle");
    expect(r[0].message).toContain("g-boot-owntype-noinit-graph-plain-s488");
  });
});

// r1 (#2321 review LOW-1) — Q8 at depth >= 2: the recursion of nestedEngineDiags (mutant M12) and its `single` check of a
// grandchild field (mutant M13) are pinned. (`:struct` marks the middle field a struct of fields — a bare `<sub>` with a
// body is markup in a declaration body, E-PARSE-DECL-BODY.)
describe("Q8 at depth ≥ 2 of a multi-instance declaration (r1 LOW-1)", () => {
  const E = "E-COMPONENT-ENGINE-SCOPE";
  test("an `<engine>` in a grandchild field's body", () => {
    const r = errs(`type Phase:enum = { Idle, Done }\n<card title:string="t">\n<sub:struct>\n<inner:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n</>\n</>\nrenders <p>\${title}</p>\n<program>\n<card/>\n</program>\n`);
    const e = r.filter((d) => d.code === E);
    expect(e.length).toBe(1);
    expect(e[0].message).toContain("`<engine>` in the body of the field `inner` of `<card>`");
  });
  test("an `<engine>` at depth 3", () => {
    const r = errs(`type Phase:enum = { Idle, Done }\n<card title:string="t">\n<a:struct>\n<b:struct>\n<c:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n</>\n</>\n</>\nrenders <p>\${title}</p>\n<program>\n<card/>\n</program>\n`);
    const e = r.filter((d) => d.code === E);
    expect(e.length).toBe(1);
    expect(e[0].message).toContain("`<engine>` in the body of the field `c` of `<card>`");
  });
  test("a `single` grandchild field", () => {
    const r = errs(`type Phase:enum = { Idle, Done }\n<card title:string="t">\n<sub:struct>\n<inner:Phase=.Idle single>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n</>\n</>\nrenders <p>\${title}</p>\n<program>\n<card/>\n</program>\n`);
    const e = r.filter((d) => d.code === E);
    expect(e.length).toBe(1);
    expect(e[0].message).toContain("`<inner … single>` is a `single` declaration inside the multi-instance declaration `<card>` (below its field `sub`)");
  });
});

// r1 (#2321 review LOW-2) — Q8 is about a MULTI-instance owner ("at ANY depth of a multi-instance declaration"). Below a
// `single` declaration an `<engine>` in a child field's body is what it was on base 5caa33734: a state-child naming no
// variant (E-DECL-STATE-CHILD, §66.4 rule 4 / O52); deeper, the nested-field refusal alone (as on base).
describe("Q8 — a `single` owner is no multi-instance declaration (r1 LOW-2)", () => {
  const E = "E-COMPONENT-ENGINE-SCOPE";
  test("an `<engine>` in a child field of a `single` declaration: E-DECL-STATE-CHILD, as on base", () => {
    const r = errs(`<program>\ntype Phase:enum = { Idle, Done }\n<cfg title:string="t" single>\n<sub:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual(["E-DECL-STATE-CHILD"]);
    expect(r[0].message).toContain("`<engine>` is not a variant of `Phase`");
  });
  test("an `<engine>` in a grandchild field of a `single` declaration: the nested-field refusal only, as on base", () => {
    const r = errs(`<program>\ntype Phase:enum = { Idle, Done }\n<cfg title:string="t" single>\n<sub:struct>\n<inner:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n</>\n</>\n<p>\${@cfg.title}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).not.toContain(E);
    expect(r.some((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes("`<inner>` is a field nested below a child field (`sub`)"))).toBe(true);
  });
  test("the same body under a multi-instance declaration stays E-COMPONENT-ENGINE-SCOPE", () => {
    const r = errs(`<program>\ntype Phase:enum = { Idle, Done }\n<cfg title:string="t">\n<sub:Phase=.Idle>\n<engine for=Phase initial=.Idle/>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n</>\n<cfg/>\n</program>\n`);
    expect(r.map((d) => d.code)).toContain(E);
    expect(r.map((d) => d.code)).not.toContain("E-DECL-STATE-CHILD");
  });
});

// r1 (#2321 review LOW-3) — Q6: "a nested `<program>` is its own name scope for E-NAME-COLLIDES-STATE and E-SCOPE-010"
// (ruling:user-voice-scrml.md-S488-s487-qs-your-recs); §4.12.1 "consider only the innermost enclosing `<program>` unit".
// The file still gets E-BOOTSTRAP-UNSUPPORTED for the nested program (not in the bootstrap).
describe("Q6 — a nested `<program>` is its own unit for the cell-name checks (r1 LOW-3)", () => {
  const NESTED = "a nested `<program>` (§4.12";
  test("a body-top `const` of a worker beside the parent's cell: no E-SCOPE-010", () => {
    const r = errs(`<program>\n<program name="w">\n\${ const result = 3; }\n</>\nlet <result:number=0/>\n<p>\${@result}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).not.toContain("E-SCOPE-010");
    expect(r.map((d) => d.code)).not.toContain(C);
    expect(r.some((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes(NESTED))).toBe(true);
  });
  test("a worker function-body local and nested function beside the parent's cell: no E-NAME-COLLIDES-STATE", () => {
    const r = errs(`<program>\n<program name="w">\n\${\nfunction calc(n: number) -> number { const result = n * 2; function total() -> number { return 1; } return result + total(); }\n}\n</>\nlet <result:number=0/>\nlet <total:number=0/>\n<p>\${@result}\${@total}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).not.toContain(C);
    expect(r.some((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes(NESTED))).toBe(true);
  });
  test("the same names in the parent's own unit are still judged", () => {
    expect(codes(`<program>\n\${ const result = 3; }\nlet <result:number=0/>\n<p>\${@result}</p>\n</program>\n`)).toContain("E-SCOPE-010");
    expect(codes(`<program>\nfunction calc(n: number) -> number { const result = n * 2; return result; }\nlet <result:number=0/>\n<p>\${@result}\${calc(1)}</p>\n</program>\n`)).toContain(C);
  });
});

// r1 (#2321 review LOW-4) — one report per span: a depth-2 field with an own value AND child fields of its own gets the
// ruled E-DECL-OWN-VALUE-BESIDE-FIELDS (O19) at its opener, not also the "nested below a child field" refusal there.
describe("O19 at depth 2 — one report per span (r1 LOW-4)", () => {
  test("a grandchild field with an own value and fields: E-DECL-OWN-VALUE-BESIDE-FIELDS only, at its opener", () => {
    const src = `<card title:string="t">\n<sub:struct>\n<leaf:int=0>\nlet <ok:bool=false/>\n</>\n</>\n</>\nrenders <p>c</p>\n<program>\n<card/>\n</program>\n`;
    const r = errs(src);
    const at = src.indexOf("<leaf");
    const here = r.filter((d) => d.span.start === at);
    expect(here.map((d) => d.code)).toEqual(["E-DECL-OWN-VALUE-BESIDE-FIELDS"]);
    expect(here[0].message).toContain("`<leaf>` has an own value AND child fields (`<ok>`)");
  });
  test("a grandchild field WITHOUT an own value is still refused as an unbuilt depth", () => {
    const src = `<card title:string="t">\n<sub:struct>\n<leaf:struct>\nlet <ok:bool=false/>\n</>\n</>\n</>\nrenders <p>c</p>\n<program>\n<card/>\n</program>\n`;
    const r = errs(src);
    expect(r.some((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes("`<leaf>` is a field nested below a child field (`sub`)"))).toBe(true);
  });
});

// r1 (#2321 review NIT) — W-ENGINE-INITIAL-MISSING suggests only a variant.
describe("W-ENGINE-INITIAL-MISSING never suggests a non-variant (r1 NIT)", () => {
  test("a first state-child naming no variant: the warning states the rule and suggests no `=.Bogus`", () => {
    const r = fe(`type Phase:enum = { Idle, Done }\n<phase:Phase single>\n<Bogus rule=.Done/>\n<Done rule=.Idle/>\n</>\n<program>\n<p>\${@phase}</p>\n</program>\n`);
    const w = r.diags.filter((d) => d.code === "W-ENGINE-INITIAL-MISSING");
    expect(w.length).toBe(1);
    expect(w[0].message).toContain("its first state-child `<Bogus>` names no variant of `Phase`");
    expect(w[0].message).not.toContain("=.Bogus");
    expect(r.diags.map((d) => d.code)).toContain("E-DECL-STATE-CHILD");
  });
});
