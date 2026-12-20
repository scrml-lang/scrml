// analyze-g-s489.test.js — lane s489-analyze-g: analyze.scrml follow-ups (S489 backlog).
//
// SPEC:
//   §14.13.2 "Refused: a struct, a tape, a tuple, … In markup text, a quoted attribute or a logic template this SHALL
//            be compile error `E-TEXT-NON-PRIMITIVE`" — "only a `string`, `int`, `number`, `bool` or unit enum value
//            has one honest text".
//   §66.2.2  a `<name:struct>…</>` is "a pure container with neither an own value nor a typed attribute" — its
//            instance is the struct of its fields.
//   §66.13.3 "`single` is a bare modifier and takes no value".
//   §66.13.4 "`E-COMPONENT-ENGINE-SCOPE` fires when a `single` declaration appears inside a multi-instance
//            declaration".
//   §45.3    "`==` between incompatible types is a compile error … E-EQ-001" (`!=` is its negation, §45.5).
//
// Every refusal / wording pin here is red on base (origin/main a2a038a4a); every control is green on both.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const errsOf = (files) => frontEnd(mods, files, ENTRY).diags.filter((d) => d.severity === "Error");
const errs = (src) => errsOf([{ path: ENTRY, src }]);
const codes = (src) => errs(src).map((d) => d.code);
const prog = (b) => `<program>\n${b}\n</program>\n`;
const X = "<x:struct>\nlet <n:int=0/>\n</>\n";
const TXT = "E-TEXT-NON-PRIMITIVE";
const U = "E-BOOTSTRAP-UNSUPPORTED";
const E = "E-COMPONENT-ENGINE-SCOPE";
const R = "E-DECL-SINGLE-REDUNDANT";
const Q = "E-EQ-001";
const lineOf = (src, d) => src.slice(0, d.span.start).split("\n").length;

// g-boot-text-decl-instance-silent-s489 / g-boot-markup-text-decl-instance-unjudged-s473 — `markupTextKnown` skipped
// every user declaration's type ("a shared cell's read can stand for its value (§66.19.4)"), so `${@x}` of a
// declaration's instance compiled silently (and rendered `[object Object]`) while a `type P:struct` value there was
// E-TEXT-NON-PRIMITIVE. A declaration's own value is read as its own-value field's type (resolveAtOf: `ownFieldOf`),
// so a read typed as the declaration is its instance: refused as a struct.
describe("a declaration's instance in markup text is E-TEXT-NON-PRIMITIVE (§14.13.2)", () => {
  const one = (src, at) => {
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([TXT]);
    expect(src.slice(r[0].span.start, r[0].span.end)).toBe(at);
    return r[0].message;
  };
  test("`${@x}`, `x` a `:struct` container: refused, named as the instance, with the field fix", () => {
    const m = one(prog(X + "<p>${@x}</p>"), "@x");
    expect(m).toContain("markup text `${…}` is text, and this is an instance of `<x>` (a declaration's instance is the struct of its fields, §66.2.2)");
    expect(m).toContain("Interpolate one of its fields (such as `n`)");
  });
  test("a declaration with typed attributes, a `single` container, an `as=` handle, an imported declaration", () => {
    one(prog("<sw color:string=\"red\"/>\n<p>${@sw}</p>"), "@sw");
    one(prog("<cfg:struct single>\nlet <n:int=0/>\n</>\n<p>${@cfg}</p>"), "@cfg");
    expect(one("<card t:string=\"x\">\n</>\nrenders <p>${t}</p>\n" + prog("<card as=c1/>\n<p>${@c1}</p>"), "@c1")).toContain("an instance of `<card>`");
    const r = errsOf([
      { path: "lib.scrml", src: "export <x:struct>\nlet <n:int=0/>\n</>\n" },
      { path: ENTRY, src: "${ import { x } from \"./lib.scrml\"; }\n" + prog("<p>${@x}</p>") },
    ]);
    expect(r.map((d) => d.code)).toEqual([TXT]);
  });
  test("through a choice, a `T | not`, and a markup gather's `lift`", () => {
    one("<counter:struct>\nlet <n:int=0/>\n</>\nrenders <span>${n}</span>\n" + prog("let <b:bool=true/>\n<p>${@b ? @counter : \"x\"}</p>"), "@b ? @counter : \"x\"");
    expect(one(prog(X + "let <ok:bool=true/>\n<p>${@ok ? @x : not}</p>"), "@ok ? @x : not")).toContain("this is a `x | not` — an instance of `<x>` (a declaration's instance is the struct of its fields, §66.2.2), or `not`");
    expect(codes(prog(X + "<ul>${ for (const i of [1, 2]) { lift @x; } }</ul>"))).toEqual([TXT]);
  });
  test("a named shared instance is labelled by the declaration it names, beside the form's own refusal", () => {
    const r = errs(prog("<swatch:struct>\nlet <n:int=0/>\n</>\n<accent:swatch/>\n<p>${@accent}</p>"));
    expect(r.map((d) => d.code)).toEqual([U, TXT]);
    expect(r[1].message).toContain("this is an instance of `<swatch>`");
  });
  test("an own value beside attributes / child fields (O19, refused where declared): not reported again at the read", () => {
    for (const src of [
      prog("<count:int=0 step:int=1/>\n<p>${@count}</p>"),
      "<c4:int=1>\nlet <k:int=2/>\n</>\n" + prog("<p>${@c4}</p>"),
    ]) expect(codes(src)).toEqual(["E-DECL-OWN-VALUE-BESIDE-FIELDS"]);
  });
  test("controls — a declaration's OWN VALUE and a field are text: clean", () => {
    for (const src of [
      prog(X + "<p>${@x.n}</p>"),                                                       // a field
      prog("<cnt:int=0/>\n<p>${@cnt}</p>"),                                             // an own value
      "let <count:int=7/>\n" + prog("<p>${@count}</p>"),                                // a file-scope own value
      prog("type Mode:enum = { Light, Dark }\n<mode:Mode=.Light/>\n<p>${@mode}</p>"),   // a unit enum own value
      prog("type Mode:enum = { Light, Dark }\n<mode:Mode=.Light single/>\n<p>${@mode}</p>"),
    ]) expect(codes(src)).toEqual([]);
  });
});

// Valued `single=` — §66.13.3 "`single` is a bare modifier and takes no value". analyze read `hasFlag(d.mods,
// "single")`, so `single="false"` made a declaration `single` (parse.scrml reads it as NOT marked): an inner bare
// `single` got E-DECL-SINGLE-REDUNDANT beside parse's E-COMPONENT-ENGINE-SCOPE, and the parse error inside the
// declaration dropped analyze's own valued-`single=` refusal (Rule C).
describe("only a bare `single` is the modifier; a valued `single=` is refused and makes nothing single", () => {
  const VAL = "`single=` — `single` is a bare modifier and takes no value (§66.13.3)";
  test("`<cfg:struct single=\"false\"><sub:struct single><engine/></></>`: no E-DECL-SINGLE-REDUNDANT; the valued word is still refused", () => {
    // s489 lane s489-analyze-i: at the top level — a `<program>`-body `:struct` cell is one value since S489
    // (ruling:user-voice-scrml.md-S489-program-cell-single), so the multi-instance owner is written outside it
    const src = "<cfg:struct single=\"false\">\n<sub:struct single>\n<engine/>\n</>\n</>\n" + prog("<p>x</p>");
    const r = errs(src);
    expect(r.map((d) => d.code)).not.toContain(R);
    const val = r.filter((d) => d.code === U && d.message.includes(VAL));
    expect(val.length).toBe(1);
    expect(lineOf(src, val[0])).toBe(1);
    // `<sub … single>` inside the multi-instance `<cfg>`: analyze agrees with parse
    const sub = r.filter((d) => d.code === E && d.message.includes("`<sub … single>` is a `single` declaration inside the multi-instance declaration `<cfg>`"));
    expect(sub.length).toBe(1);
  });
  test("`single=\"false\"` / `single=false` on the outer declaration: the inner bare `single` is E-COMPONENT-ENGINE-SCOPE, not E-DECL-SINGLE-REDUNDANT", () => {
    for (const v of ["single=\"false\"", "single=false"]) {
      const src = `<cfg:struct ${v}>\n<sub:struct single>\nlet <n:int=0/>\n</>\n</>\n` + prog("<p>x</p>");
      expect(codes(src)).toEqual([U, E, U]);
      expect(errs(src)[0].message).toContain(VAL);
    }
  });
  test("`single=\"true\"` on the inner field of a `single` declaration: refused as valued, never redundant", () => {
    const src = prog("<cfg:struct single>\n<sub:struct single=\"true\">\nlet <n:int=0/>\n</>\n</>\n<p>x</p>");
    expect(codes(src)).toEqual([U, U]);
    expect(errs(src)[0].message).toContain(VAL);
  });
  test("controls — bare `single` in bare `single` is E-DECL-SINGLE-REDUNDANT; bare in multi is E-COMPONENT-ENGINE-SCOPE", () => {
    expect(codes(prog("<cfg:struct single>\n<sub:struct single>\nlet <n:int=0/>\n</>\n</>\n<p>x</p>"))).toEqual([R, U]);
    expect(codes("<cfg:struct>\n<sub:struct single>\nlet <n:int=0/>\n</>\n</>\n" + prog("<p>x</p>"))).toEqual([E, U]);
    // s489 lane s489-analyze-i — the same in a `<program>` body: a program cell is one value (S489), so redundant
    expect(codes(prog("<cfg:struct>\n<sub:struct single>\nlet <n:int=0/>\n</>\n</>\n<p>x</p>"))).toEqual([R, U]);
  });
});

// A `single` field that shares the multi-instance owner's name read "`<cfg … single>` is a `single` declaration inside
// the multi-instance declaration `<cfg>`" — the outer one is now named by its line, as parse.scrml names a same-named
// owner (#2359: "the `<cfg>` on line N").
describe("a same-named `single` field names its multi-instance owner by line", () => {
  test("depth 1", () => {
    // s489 lane s489-analyze-i: the multi-instance owner at the top level (a program-body `:struct` cell is one value)
    const src = "<cfg:struct>\n<cfg:struct single>\nlet <n:int=0/>\n</>\n</>\n" + prog("<p>x</p>");
    const r = errs(src).filter((d) => d.code === E);
    expect(r.length).toBe(1);
    expect(r[0].message).toContain("`<cfg … single>` is a `single` declaration inside the `<cfg>` on line 1, a multi-instance declaration — every `<cfg>` instance would share one `cfg`");
  });
  test("below a field (depth 2)", () => {
    const src = "<x:struct>\nlet <k:int=0/>\n</>\n<cfg:struct>\n<a:struct>\n<cfg:struct single>\nlet <n:int=0/>\n</>\n</>\n</>\n" + prog("<p>x</p>");
    const r = errs(src).filter((d) => d.code === E);
    expect(r.length).toBe(1);
    expect(r[0].message).toContain("`<cfg … single>` is a `single` declaration inside the `<cfg>` on line 4, a multi-instance declaration (below its field `a`)");
  });
  test("control — different names keep the wording without a line", () => {
    const m = errs("<cfg:struct>\n<sub:struct single>\nlet <n:int=0/>\n</>\n</>\n" + prog("<p>x</p>")).filter((d) => d.code === E)[0].message;
    expect(m).toContain("inside the multi-instance declaration `<cfg>` — every `<cfg>` instance would share one `sub`");
    expect(m).not.toContain(" on line ");
  });
});

// E-EQ-001 named `==` for `!=` too.
describe("E-EQ-001 names the operator as written", () => {
  const msg = (expr, pre = "") => {
    const r = errs(prog(pre + `<p>\${${expr} ? "a" : "b"}</p>`));
    expect(r.map((d) => d.code)).toEqual([Q]);
    return r[0].message;
  };
  test("`!=` on two primitives, a declaration's instance, and a choice", () => {
    expect(msg("1 != \"s\"")).toStartWith("`!=` compares values of one type, and this is `int` with `string`");
    const m = msg("@x != .A", "type Other:enum = { A, B }\n" + X);
    expect(m).toStartWith("`!=` compares values of one type, and this is an instance of `<x>` with `Other`");
    expect(m).toContain("compare a field (`@x.n != …`)");
    expect(msg("(@ok ? 1 : \"s\") != 1", "let <ok:bool=true/>\n")).toStartWith("`!=` compares values of one type, and one side may be `string`");
  });
  test("control — `==` keeps its wording", () => {
    expect(msg("1 == \"s\"")).toStartWith("`==` compares values of one type, and this is `int` with `string`");
    expect(msg("@x == .A", "type Other:enum = { A, B }\n" + X)).toContain("compare a field (`@x.n == …`)");
  });
});

// ---- s489-analyze-g-r1 (#2364 S239 fix round) ------------------------------------------------------------------
// NIT — the E-TEXT-NON-PRIMITIVE fix named `@x.n` whatever the declaration: a field and a name the program may not
// have. It now names the declaration's first field (other than its own value), or says "one of its fields"; the
// `| not` form keeps "an instance of `<x>`"; a template slot is worded as markup text (instTextWhat / instTextFix).
describe("r1: the E-TEXT-NON-PRIMITIVE wording for a declaration's instance names a real field", () => {
  const txt = (src) => {
    const r = errs(src).filter((d) => d.code === TXT);
    expect(r.length).toBe(1);
    return r[0].message;
  };
  test("the first field: a typed attribute, a child field; none: \"one of its fields\"", () => {
    const a = txt(prog("<sw color:string=\"red\" size:int=1/>\n<p>${@sw}</p>"));
    expect(a).toContain("Interpolate one of its fields (such as `color`), a `scrml:format` call");
    const c = txt(prog("<cfg:struct>\nlet <title:string=\"t\"/>\nlet <n:int=0/>\n</>\n<p>${@cfg}</p>"));
    expect(c).toContain("Interpolate one of its fields (such as `title`), a `scrml:format` call");
    const e = txt(prog("<e:struct>\n</>\n<p>${@e}</p>"));
    expect(e).toContain("Interpolate one of its fields, a `scrml:format` call");
    for (const m of [a, c, e]) expect(m).not.toContain("@x.n");
  });
  test("a `T | not` (`as=` handle of a conditional instance) keeps \"an instance of `<card>`\" and names `t`", () => {
    const m = txt("<card t:string=\"x\">\n</>\nrenders <p>${t}</p>\n" + prog("let <b:bool=true/>\n<card if=(@b) as=c1/>\n<p>${@c1}</p>"));
    expect(m).toContain("this is a `card | not` — an instance of `<card>` (a declaration's instance is the struct of its fields, §66.2.2), or `not`");
    expect(m).toContain("(such as `t`)");
  });
  test("a template slot is worded as markup text: the instance of the declaration a named instance names (mutant M8)", () => {
    const SW = "<swatch:struct>\nlet <n:int=0/>\n</>\n<accent:swatch/>\n";
    const m = txt(SW + prog("${ fn f(x: accent) -> string { return `v=${x}`; } }\n<p>x</p>"));
    expect(m).toContain("a template slot is text, and this is an instance of `<swatch>` (a declaration's instance is the struct of its fields, §66.2.2)");
    expect(m).toContain("Interpolate one of its fields (such as `n`)");
    // markup text — `${@accent}` names `<swatch>`, the declaration `accent` is an instance of
    expect(txt(prog(SW + "<p>${@accent}</p>"))).toContain("this is an instance of `<swatch>`");
    expect(txt(SW + prog("<each in=[@accent] as a>\n<p>${a}</p>\n</each>"))).toContain("this is an instance of `<swatch>`");
  });
  test("a template slot of a `x | not` keeps \"an instance of `<x>`\" and names `n`", () => {
    const m = txt(X + prog("${ fn f(v: x | not) -> string { return `v=${v}`; } }\n<p>x</p>"));
    expect(m).toContain("a template slot is text, and this is a `x | not` — an instance of `<x>` (a declaration's instance is the struct of its fields, §66.2.2), or `not`");
    expect(m).toContain("Interpolate one of its fields (such as `n`)");
  });
  // the own value is no field to interpolate: an O19 declaration (refused where declared) read through a parameter
  // typed as it names `step`, never `count` (mutant N7).
  // s489-analyze-h (#2364 r1 LOW-2): a template slot no longer refuses an O19 declaration's read again (one report,
  // E-DECL-OWN-VALUE-BESIDE-FIELDS, as markup text) — the own-value skip is pinned through E-EQ-001's fix, which
  // names the same field (declTextField).
  test("the hint skips the own-value field: `<count:int=0 step:int=1/>` names `step`; an own value alone names none", () => {
    const r = errs("<count:int=0 step:int=1/>\n" + prog("${ fn f(v: count) -> string { return `v=${v}`; } }\n<p>x</p>"));
    expect(r.map((d) => d.code)).toEqual(["E-DECL-OWN-VALUE-BESIDE-FIELDS"]);
    const q = errs("type Other:enum = { A, B }\n<count:int=0 step:int=1/>\n" + prog("${ fn f(v: count) -> bool { return v == .A; } }\n<p>x</p>"));
    expect(q.map((d) => d.code)).toEqual(["E-DECL-OWN-VALUE-BESIDE-FIELDS", "E-EQ-001"]);
    expect(q[1].message).toContain("compare a field (`@count.step == …`)");
    // an own value and nothing else (`<cnt:int=0/>`, a parameter typed as it): s489 lane s489-analyze-i — §66.8.1
    // (S489, ruling:user-voice-scrml.md-S489-own-value-param-type) "a parameter, or any value, typed by it has the own
    // value's type": `v` is an `int` / a unit `Phase`, each with one honest text, so the slot is clean (it was
    // E-TEXT-NON-PRIMITIVE "an instance of `<cnt>`" before the ruling)
    for (const [d, n] of [["<cnt:int=0/>\n", "cnt"], ["type Phase:enum = { Idle, Done }\n<comp:Phase=.Idle>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>\n", "comp"]]) {
      expect(codes(d + prog(`\${ fn f(v: ${n}) -> string { return \`v=\${v}\`; } }\n<p>x</p>`))).toEqual([]);
    }
  });
  test("control — a `type P:struct` value keeps the struct wording in both sinks", () => {
    const T = "type P:struct = { name: string }\n";
    expect(txt(prog(T + "${ const p: P = { name: \"a\" }; const s: string = `v=${p}`; }\n<p>x</p>"))).toContain("this is a `P` value (a struct or an instance) — only a `string`");
  });
});

// LOW pins for the reviewer's surviving mutants (M2, M3, M7).
describe("r1: pins for valuedSingleDiags and the cycle representative", () => {
  const VAL = "`single=` — `single` is a bare modifier and takes no value (§66.13.3)";
  // M2 — valuedSingleDiags recurses: a valued `single=` two levels below an owner that holds a parse error
  // (here parse's E-COMPONENT-ENGINE-SCOPE for the `<engine/>`, inside `<cfg>`) is still refused, at its own line.
  test("a valued `single=` at depth 2 / 3 below an owner holding an error is still refused where written", () => {
    for (const [src, lines] of [
      [prog("<cfg:struct single=\"false\">\n<a:struct>\n<sub:struct single=\"x\">\n<engine/>\n</>\n</>\n</>\n<p>x</p>"), [2, 4]],
      [prog("<cfg:struct single=\"false\">\n<a:struct>\n<b:struct>\n<sub:struct single=\"x\">\n<engine/>\n</>\n</>\n</>\n</>\n<p>x</p>"), [2, 5]],
    ]) {
      const v = errs(src).filter((d) => d.code === U && d.message.includes(VAL));
      expect(v.map((d) => lineOf(src, d))).toEqual(lines);
    }
  });
  // M3 — the `!hasErrIn(errs, a.span)` guard: a `single=` whose own value holds the parse error is recovery debris
  // (Rule C) — only the parse errors and the stray's scope report, no valued-word refusal.
  test("`single=(1 +)` (the error in the word's own value): no valued-`single=` refusal", () => {
    for (const v of ["single=(1 +)", "single={1 +}"]) {
      const r = errs(prog(`<cfg:struct ${v}>\n<engine/>\n</>\n<p>x</p>`));
      expect(r.filter((d) => d.message.includes(VAL)).length).toBe(0);
      expect(r.map((d) => d.code)).toEqual(["E-PARSE-EXPR", "E-PARSE-EXPECTED", E]);
    }
  });
  // M7 — a ring of named instances is answered by its lowest-id member, whichever member is read.
  test("a ring `<a:b/> <b:c/> <c:a/>`: `${@b}` and `${@c}` are each an instance of `<a>`", () => {
    const RING = "<a:b/>\n<b:c/>\n<c:a/>\n";
    for (const at of ["@b", "@c"]) {
      const m = errs(RING + prog(`<p>\${${at}}</p>`)).filter((d) => d.code === TXT);
      expect(m.length).toBe(1);
      expect(m[0].message).toContain("this is an instance of `<a>` (a declaration's instance is the struct of its fields, §66.2.2)");
      expect(m[0].message).toContain("Interpolate one of its fields, a `scrml:format` call");
    }
  });
});
