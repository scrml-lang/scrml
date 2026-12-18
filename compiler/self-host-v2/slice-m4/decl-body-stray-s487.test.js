// decl-body-stray-s487.test.js — lane s487-parse-next2, item 2 (g-boot-channel-in-component-body-dropped-s487).
//
// A child of a VALUELESS declaration's body (a component: `<card title:string>` — no `:T`, no own
// initializer) that is not a child declaration was kept as a state-child and then dropped by analyze,
// which reads state-children only through a value (graphOf). No diagnostic: a `<channel>` there (the
// #2281 r1 reproducer, ~/.cache/scrml/review/s487-2281rev/r1/probe-c5.test.js) vanished with its cells,
// engines and even an undeclared name; so did `<div>`, `<page>`, `<endpoint>` (g-boot-endpoint-review-1940-s478 item 1),
// `<engine>`, `<db>`, `<request>`,
// `<effect>`, `<each>`, `<match>`, `<zzz>`, `<Zzz>`, `<onTransition>`, `<onTimeout>`, `<onIdle>`.
//
// SPEC: §66.4 rule 4 — "A declaration's body holds child declarations (and the transition-graph children
// of §66.13), never markup." §34 E-PARSE-DECL-BODY — "A declaration body holding something other than
// child declarations and state-children (§66.4 rule 4, O52)." §14 — "Enum variant names SHALL begin with
// an uppercase letter" (so a lowercase-led child is never a state-child). §34 E-DECL-STATE-CHILD —
// "state-children on a field whose value is not an enum". §51.0.R — `<onIdle>` "Placement: ONLY at
// engine-root scope". §4.15 — locus-bound structural elements: "Use outside the owning locus is
// `E-STRUCTURAL-ELEMENT-MISPLACED`" (`<page>`, `<endpoint>` §61.2, `<onTransition>`, `<onTimeout>`, `<theme>`).
// §38.1 — "the channel is a CHILD of `<program>`".
//
// Red on base 22aa1d435: every refusal below compiled with NO error.
//
// s487 r1 (#2290 review): H1 — a `:struct` declaration (§66.4 rule 6, the canonical component marker) is
// fenced like a valueless one (its value is its fields, never an enum — no state-child can name a variant
// of it); and a top-level declaration whose own value is no field (analyze ownValued — a `:T` with no own
// initializer, or one beside attributes / child fields) had its children dropped the same way: analyze now
// refuses each by name (unbuiltBodyDiags, E-BOOTSTRAP-UNSUPPORTED, INTERIM g-boot-decl-own-value-beside-fields-s487).
// M2 — `<slot/>` is E-DECL-SLOT-OUTSIDE-RENDERS (§66.15.2 rule 3, analyze), `<engine>` in a component body
// E-COMPONENT-ENGINE-SCOPE (§34). L4 — a refused child's own body reports nothing before the refusal.
//
// s487 r2 (#2290 re-review): MED-2 — a CHILD DECLARATION in the body of a program cell or of a child field
// was dropped silently (base and r1: CLEAN, its undeclared names, bad rules and whole `single` engines
// with it); only its validators were refused. analyze.scrml fieldOf now refuses each by name
// (nestedDeclDiags, E-BOOTSTRAP-UNSUPPORTED, INTERIM g-boot-field-child-decl-dropped-s487), once — its
// validators with it. LOW-2 — an unbuilt body is ONE report naming its children, and none when the
// declaration is already refused whole (⚑ O19: an own value / type beside attributes). LOW-3 — an
// `<engine>` in any user declaration's body is §34's E-COMPONENT-ENGINE-SCOPE. LOW-4 X7 — a report
// AFTER a withdrawn region stays (dropDiagsIn's end bound).
//
// S488 (lane s488-analyze-rulings) — O19 RULED (ruling:user-voice-scrml.md-S488-o19-own-value-beside-fields-error):
// an own value / own `:T` beside attributes OR CHILD FIELDS is E-DECL-OWN-VALUE-BESIDE-FIELDS, refused whole. `lib()`
// always adds the child field `ok`, so its valued openers are that error now; the unbuilt-body refusals are pinned on
// `libNF()` (no child field). A valued field or program cell with fields below it is the same error (no longer
// nestedDeclDiags' INTERIM). Q1-S1: a non-`single` enum own type with no `=` names g-boot-owntype-noinit-graph-plain-s488.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const APP = `<program>\nimport { card } from "./lib.scrml";\n<main><card title="One"/></main>\n</program>\n`;
const lib = (child, opener = "<card title:string>") => `type Phase:enum = { Idle, Loading, Done }\nexport ${opener}\nlet <ok:bool=false/>\n${child}\n</>\nrenders <article><p>\${${opener.includes("title") ? "title" : "ok"}}</p></article>\n`;
const APP_BARE = `<program>\nimport { card } from "./lib.scrml";\n<main><card/></main>\n</program>\n`;
// S488: `lib` without the child field — a valued opener beside a child field is O19 (E-DECL-OWN-VALUE-BESIDE-FIELDS)
const libNF = (child, opener) => `type Phase:enum = { Idle, Loading, Done }\nexport ${opener}\n${child}\n</>\nrenders <article><p>x</p></article>\n`;
const O19 = "E-DECL-OWN-VALUE-BESIDE-FIELDS";
const errs = (src, app = APP) => frontEnd(mods, [{ path: "lib.scrml", src }, { path: "app.scrml", src: app }], "app.scrml").diags.filter((d) => d.severity === "Error");
const codesOf = (child) => errs(lib(child)).map((d) => d.code);
const one = (child, code, words, opener) => {
  const es = opener ? errs(lib(child, opener), APP_BARE) : errs(lib(child));
  expect(es.map((d) => d.code)).toEqual([code]);
  for (const w of words) expect(es[0].message).toContain(w);
};

describe("a `<channel>` in a component body is refused by name (§66.4 rule 4, §38.1)", () => {
  test("the #2281 r1 reproducer: a guarded engine in the channel", () => {
    one(`<channel name="c">\n<phase:Phase=.Idle single>\n<Idle rule=(.Loading given (ok))></>\n<Loading rule=.Done></>\n<Done></>\n</>\n</channel>`, "E-PARSE-DECL-BODY", ["`<channel>`", "§38.1", "<program>"]);
  });
  test("a plain cell in the channel", () => {
    one(`<channel name="c">\n<k:int=0/>\n</channel>`, "E-PARSE-DECL-BODY", ["`<channel>`"]);
  });
  test("an undeclared name in the channel no longer vanishes: the channel itself is the report", () => {
    expect(codesOf(`<channel name="c">\n<k:int=(zzz)/>\n</channel>`)).toEqual(["E-PARSE-DECL-BODY"]);
  });
});

describe("every other non-declaration child of a valueless declaration is refused the same way", () => {
  for (const [label, child] of [
    ["<div>", `<div>hi</div>`],
    ["<db>", `<db src="x.db"></db>`],
    ["<request>", `<request id="r" url="/x"/>`],
    ["<each>", `<each in=(xs)><p>x</p></each>`],
    ["<match>", `<match for=Phase on=(.Idle)><Idle>x</Idle></match>`],
    ["<zzz>", `<zzz/>`],
  ]) {
    test(`${label} — E-PARSE-DECL-BODY`, () => { one(child, "E-PARSE-DECL-BODY", ["`" + label + "`", "§66.4 rule 4"]); });
  }
  // §4.15: "Use outside the owning locus is `E-STRUCTURAL-ELEMENT-MISPLACED`"; §61.2 for `<endpoint>`
  for (const [label, child] of [
    ["<page>", `<page><p>x</p></page>`],
    ["<endpoint>", `<endpoint path="/x"></endpoint>`],
    ["<onTimeout>", `<onTimeout after=1s to=.Done/>`],
    ["<onTransition>", `<onTransition to=.Done></onTransition>`],
    ["<theme>", `<theme></theme>`],
  ]) {
    test(`${label} — E-STRUCTURAL-ELEMENT-MISPLACED (a locus-bound structural element)`, () => { one(child, "E-STRUCTURAL-ELEMENT-MISPLACED", ["`" + label + "`", "§4.15"]); });
  }
  test("an uppercase-led `<Zzz>` — E-DECL-STATE-CHILD (no value, so no enum for a state-child)", () => {
    one(`<Zzz/>`, "E-DECL-STATE-CHILD", ["`<Zzz>`", "§66.13.2"]);
  });
  test("`<onIdle>` — E-IDLE-MISPLACED (§51.0.R)", () => {
    one(`<onIdle after=1s to=.Done/>`, "E-IDLE-MISPLACED", ["§51.0.R"]);
  });
  test("a comment is still nothing", () => {
    expect(codesOf(`<!-- note -->`)).toEqual([]);
  });
  test("`<engine>` — E-COMPONENT-ENGINE-SCOPE (§34, Amendment S488: \"A `single` declaration — or an `<engine>` element, which is one (§66.13.3) — appears anywhere within (at any depth of) a multi-instance declaration's body\"; #2290 review M2)", () => {
    one(`<engine name="e" for=Phase></engine>`, "E-COMPONENT-ENGINE-SCOPE", ["`<engine>`", "<card>"]);
  });
  test("`<slot/>` — E-DECL-SLOT-OUTSIDE-RENDERS, analyze's (§66.15.2 rule 3: \"a declaration body outside `renders`\"; #2290 review M2)", () => {
    one(`<slot/>`, "E-DECL-SLOT-OUTSIDE-RENDERS", ["§66.15.2 rule 3"], "<card:struct>");
  });
  test("a refused child's own body reports nothing before the refusal (#2290 review L4)", () => {
    expect(codesOf(`<onMount>\${ ok = true; }</onMount>`)).toEqual(["E-PARSE-DECL-BODY"]);
  });
});

// #2290 review H1: `:struct` — §66.4 rule 6 "the declaration/use marker then comes from `:struct`" — has no
// enum value, so it is fenced exactly like a valueless declaration; every child kind, each one report.
describe("a `:struct` declaration's body is fenced like a valueless one (#2290 review H1)", () => {
  for (const [opener, label] of [["<card:struct>", "`:struct`"], ["<card:struct title:string>", "`:struct` with an attribute"]]) {
    for (const [kid, child, code] of [
      ["<channel>", `<channel name="c">\n<k:int=(zzz)/>\n</channel>`, "E-PARSE-DECL-BODY"],
      ["<div>", `<div>\${zzz}</div>`, "E-PARSE-DECL-BODY"],
      ["<zzz>", `<zzz/>`, "E-PARSE-DECL-BODY"],
      ["<db>", `<db src="x.db"></db>`, "E-PARSE-DECL-BODY"],
      ["<request>", `<request id="r" url="/x"/>`, "E-PARSE-DECL-BODY"],
      ["<each>", `<each in=(xs)><p>x</p></each>`, "E-PARSE-DECL-BODY"],
      ["<match>", `<match for=Phase on=(.Idle)><Idle>x</Idle></match>`, "E-PARSE-DECL-BODY"],
      ["<onMount>", `<onMount>\${ ok = true; }</onMount>`, "E-PARSE-DECL-BODY"],
      ["<page>", `<page><p>\${zzz}</p></page>`, "E-STRUCTURAL-ELEMENT-MISPLACED"],
      ["<endpoint>", `<endpoint path="/x"></endpoint>`, "E-STRUCTURAL-ELEMENT-MISPLACED"],
      ["<onTimeout>", `<onTimeout after=1s to=.Done/>`, "E-STRUCTURAL-ELEMENT-MISPLACED"],
      ["<onTransition>", `<onTransition to=.Done></onTransition>`, "E-STRUCTURAL-ELEMENT-MISPLACED"],
      ["<theme>", `<theme></theme>`, "E-STRUCTURAL-ELEMENT-MISPLACED"],
      ["<engine>", `<engine name="e" for=Phase></engine>`, "E-COMPONENT-ENGINE-SCOPE"],
      ["<Zzz>", `<Zzz/>`, "E-DECL-STATE-CHILD"],
      ["<Idle>", `<Idle rule=.Done/>`, "E-DECL-STATE-CHILD"],
      ["<onIdle>", `<onIdle after=1s to=.Done/>`, "E-IDLE-MISPLACED"],
      ["<slot/>", `<slot/>`, "E-DECL-SLOT-OUTSIDE-RENDERS"],
    ]) {
      test(`${label}: ${kid} — ${code}`, () => {
        const es = errs(lib(child, opener), opener.includes("title") ? APP : APP_BARE).map((d) => d.code);
        expect(es).toEqual([code]);
      });
    }
  }
  test("the review's p4 reproducer — `<card:struct>` in `<program>` with a `<channel>` holding an undeclared name", () => {
    const src = `<program>\n\${\n    type Phase:enum = { Idle, Loading, Done }\n}\n<card:struct>\nlet <ok:bool=false/>\n<channel name="c">\n<k:int=(zzz)/>\n</channel>\n</>\n<p>\${@card.ok}</p>\n</program>\n`;
    expect(frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual(["E-PARSE-DECL-BODY"]);
  });
  test("a `:struct` declaration with child declarations only compiles clean", () => {
    expect(errs(lib(`let <n:int=0/>`, "<card:struct>"), APP_BARE).map((d) => d.code)).toEqual([]);
  });
});

// The same drop, found in this round: a top-level declaration with an own `:T` / initializer beside its
// fields builds no own value (analyze ownValued), so graphOf never read its body — every child vanished.
describe("a top-level declaration whose own value is no field: each child refused by name (INTERIM)", () => {
  const KIDS = [["<channel>", `<channel name="c">\n<k:int=0/>\n</channel>`], ["<div>", `<div>x</div>`], ["<Idle>", `<Idle rule=.Done/>`], ["<onIdle>", `<onIdle after=1s to=.Done/>`]];
  // S488 O19: beside the child field `ok` (lib), a valued opener is refused whole — its body adds nothing
  for (const opener of [`<card:string="x">`, "<card:Phase=.Idle>", "<card:int>"]) {
    for (const [kid, child] of KIDS) {
      test(`${opener} beside a child field: ${kid} — ${O19} (refused whole, S488)`, () => {
        const es = errs(lib(child, opener), APP_BARE);
        expect(es.map((d) => d.code)).toEqual([O19]);
        expect(es[0].message).toContain("AND child fields (`<ok>`)");
      });
    }
    test(`${opener} beside a child field: <slot/> — its own code too (a different fault)`, () => {
      expect(errs(lib(`<slot/>`, opener), APP_BARE).map((d) => d.code).sort()).toEqual(["E-DECL-SLOT-OUTSIDE-RENDERS", O19].sort());
    });
  }
  // no child field: a non-enum own type with no `=` is still unbuilt (INTERIM)
  for (const [kid, child] of KIDS) {
    test(`<card:int> (no field): ${kid} — E-BOOTSTRAP-UNSUPPORTED`, () => {
      const es = errs(libNF(child, "<card:int>"), APP_BARE);
      expect(es.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(es[0].message).toContain("g-boot-decl-own-value-beside-fields-s487");
    });
  }
  test(`<card:int> (no field): <slot/> — E-DECL-SLOT-OUTSIDE-RENDERS`, () => {
    expect(errs(libNF(`<slot/>`, "<card:int>"), APP_BARE).map((d) => d.code)).toEqual(["E-DECL-SLOT-OUTSIDE-RENDERS"]);
  });
});

describe("declarations that keep their children (no regression)", () => {
  test("a component with child declarations only compiles clean", () => {
    expect(codesOf(`let <n:int=0/>`)).toEqual([]);
  });
  test("an enum-valued field's state-children are its graph (analyze still judges them)", () => {
    const src = `<program>\n\${\n    type Phase:enum = { Idle, Done }\n}\nlet <phase:Phase=.Idle>\n<Idle rule=.Done/>\n<Done/>\n</>\n<p>\${@phase}</p>\n</program>\n`;
    expect(frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([]);
  });
  test("an INFERRED enum field (`let <phase=(Phase.Idle)>`, an own initializer, no `:T`) keeps its state-children (mutant M11)", () => {
    const src = `<program>\n\${\n    type Phase:enum = { Idle, Done }\n}\nlet <phase=(Phase.Idle)>\n<Idle rule=.Done/>\n<Done/>\n</>\n<p>\${@phase}</p>\n</program>\n`;
    expect(frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([]);
  });
  test("a `<slot/>` in an enum-valued field's body is E-DECL-SLOT-OUTSIDE-RENDERS, not a variant (§66.15.2 rule 3)", () => {
    const src = `<program>\n\${\n    type Phase:enum = { Idle, Done }\n}\nlet <phase:Phase=.Idle>\n<Idle rule=.Done/>\n<Done/>\n<slot/>\n</>\n<p>\${@phase}</p>\n</program>\n`;
    expect(frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual(["E-DECL-SLOT-OUTSIDE-RENDERS"]);
  });
  test("a valued field with a stray lowercase child keeps analyze's E-DECL-STATE-CHILD (not double-reported)", () => {
    const src = `<program>\n\${\n    type Phase:enum = { Idle, Done }\n}\nlet <phase:Phase=.Idle>\n<Idle rule=.Done/>\n<Done/>\n<zzz/>\n</>\n<p>\${@phase}</p>\n</program>\n`;
    expect(frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual(["E-DECL-STATE-CHILD"]);
  });
  test("a declaration with a reserved name is refused whole, its body not fenced again (endpoint/typed-attr-declaration-neg)", () => {
    const src = `<program>\ntype FspMethod:enum = {\n  FleetStatus\n}\n<endpoint path="/fsp" method="POST" accepts=FspMethod x:string="*">\n  <FleetStatus : { jsonrpc: "2.0", result: { active: 3 } }>\n</endpoint>\n</program>\n`;
    expect(frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual(["E-NAME-COLLIDES-RESERVED"]);
  });
  test("a `<channel>` in the `<program>` body is untouched", () => {
    const src = `<program>\n<channel name="c">\n<k:int=0/>\n</channel>\n<p>\${@k}</p>\n</program>\n`;
    expect(frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([]);
  });
});

// s487 r2 (#2290 re-review MED-2).
const progErrs = (src) => frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error");
describe("a child declaration below a program cell or a child field is refused by name, never dropped (#2290 re-review MED-2)", () => {
  // S488 O19: a VALUED program cell / child field with child declarations is E-DECL-OWN-VALUE-BESIDE-FIELDS, once
  test("repro-H prog-cell-child-dropped: the program cell `ph` (an own value) with child declarations — O19, one report", () => {
    const src = `<program>\n\${ type Phase:enum = { Idle, Loading, Done } }\n<ph:int=0>\nlet <q:int=(zzz)/>\n<sub:Phase=.Idle single>\n<Idle rule=.Nope/>\n<Loading/>\n<Done/>\n</>\n</>\n<p>\${@ph}</p>\n</program>\n`;
    const es = progErrs(src);
    expect(es.map((d) => d.code)).toEqual([O19]);
    expect(es[0].message).toContain("`<ph>` has an own value AND child fields (`<q>`, `<sub>`)");
  });
  test("repro-H childfield-grandchild-dropped: a valued child field's own child declaration — O19, one report", () => {
    const src = `\${ export type Phase:enum = { Idle, Loading, Done } }\nexport <card title:string>\nlet <sub:int=0>\nlet <q:int="str"/>\n</>\n</>\nrenders <span>\${title}</span>\n`;
    const es = errs(src);
    expect(es.map((d) => d.code)).toEqual([O19]);
    expect(es[0].message).toContain("`<sub>` has an own value AND child fields (`<q>`)");
  });
  test("below a VALUELESS child field (`:struct`) the bootstrap still builds one level: refused by name, its validators with it", () => {
    const src = `\${ export type Phase:enum = { Idle, Loading, Done } }\nexport <card title:string>\nlet <sub:struct>\nlet <w:string="" req/>\n</>\n</>\nrenders <span>\${title}</span>\n`;
    // (a `:struct` child field reports its own E-TYPE-UNKNOWN on the bootstrap — not this refusal's concern)
    const es = errs(src).filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED");
    expect(es.length).toBe(1);
    expect(es[0].message).toContain("its validators");
    expect(es[0].message).toContain("nested below a child field");
    expect(es[0].message).toContain("g-boot-field-child-decl-dropped-s487");
  });
  test("a program cell with a valid child declaration (base: dropped clean) is refused too — `@ph.ok` never existed (O19)", () => {
    const src = `<program>\n\${ type Phase:enum = { Idle, Done } }\n<ph:Phase=.Idle>\nlet <ok:bool=false/>\n<Idle rule=.Done/>\n<Done/>\n</>\n<p>\${@ph}</p>\n</program>\n`;
    expect(progErrs(src).map((d) => d.code)).toEqual([O19]);
  });
  test("one level of fields is unchanged: a program cell and a component's child fields with no children of their own compile clean", () => {
    expect(progErrs(`<program>\n<ph:int=0/>\nlet <q:int=1/>\n<p>\${@ph + @q}</p>\n</program>\n`).map((d) => d.code)).toEqual([]);
    expect(errs(lib(`let <n:int=0/>`)).map((d) => d.code)).toEqual([]);
  });
  test("a child field with a transition graph keeps it (its state-children are no declarations)", () => {
    const src = `\${ export type Phase:enum = { Idle, Done } }\nexport <card title:string>\nlet <sub:Phase=.Idle>\n<Idle rule=.Done/>\n<Done/>\n</>\n</>\nrenders <span>\${title}</span>\n`;
    expect(errs(src).map((d) => d.code)).toEqual([]);
  });
});

// s487 r2 (#2290 re-review LOW-2 / LOW-3).
describe("an unbuilt body is one report, and none under a whole-declaration refusal (#2290 re-review LOW-2)", () => {
  const states = `<Idle rule=.Nope/>\n<Loading/>\n<Done/>`;
  test("`<card:Phase>` (no initializer, no field): ONE report naming every state-child (S488: the non-`single` O31 case)", () => {
    const es = errs(libNF(states, "<card:Phase>"), APP_BARE);
    expect(es.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(es[0].message).toContain("`<Idle>`, `<Loading>`, `<Done>` in the body of `<card:Phase>`");
    expect(es[0].message).toContain("g-boot-owntype-noinit-graph-plain-s488");
  });
  test("one child: `this child`", () => {
    const es = errs(libNF(`<Idle rule=.Done/>`, "<card:int>"), APP_BARE);
    expect(es.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(es[0].message).toContain("this child would be dropped");
  });
  for (const opener of ["<card:Phase=.Idle title:string>", "<card:Phase title:string>", "<card:int=0 title:string>"]) {
    test(`${opener} — own value / type beside an attribute is refused whole (O19, ruled S488): its body adds nothing`, () => {
      const es = errs(lib(states, opener));
      expect(es.map((d) => d.code)).toEqual([O19]);
      expect(es[0].message).toContain("O19");
    });
  }
  test("the program-body `<ph:Phase=.Idle title:string>` too (p1 C): one report", () => {
    const src = `<program>\n\${ type Phase:enum = { Idle, Loading, Done } }\n<ph:Phase=.Idle title:string>\n${states}\n<onIdle after=1s to=.Nope/>\n</>\n<p>\${@ph}</p>\n</program>\n`;
    expect(progErrs(src).map((d) => d.code)).toEqual([O19]);
  });
  test("a `<slot/>` keeps its own code under O19 (a different fault): two reports at most", () => {
    expect(errs(lib(`<slot/>`, "<card:Phase=.Idle title:string>")).map((d) => d.code).sort()).toEqual([O19, "E-DECL-SLOT-OUTSIDE-RENDERS"].sort());
  });
});

describe("an `<engine>` in any user declaration's body is E-COMPONENT-ENGINE-SCOPE (§34; #2290 re-review LOW-3)", () => {
  const eng = `<engine name="e" for=Phase></engine>`;
  for (const opener of ["<card:Phase=.Idle>", "<card:Phase>", `<card:string="x">\nlet <k:int=0/>`]) {
    // S488: beside lib()'s child field the valued opener is O19 too — a different fault, reported with it
    test(`${opener.split("\n")[0]}: one E-COMPONENT-ENGINE-SCOPE (and O19, beside the child field), no graph cascade`, () => {
      const es = errs(lib(eng, opener), APP_BARE).filter((d) => d.code !== "E-DECL-SINGLE-INSTANTIATED");
      expect(es.map((d) => d.code).sort()).toEqual(["E-COMPONENT-ENGINE-SCOPE", O19].sort());
      expect(es.find((d) => d.code === "E-COMPONENT-ENGINE-SCOPE").message).toContain("`<card>`");
    });
  }
  // s489 (#2321 r1 review LOW-1) — a `single` declaration is no multi-instance one: §66.13.4 "`E-COMPONENT-ENGINE-SCOPE`
  // fires when a `single` declaration appears inside a multi-instance declaration". Refused whole by O19, once.
  test("<card:Phase=.Idle single>: O19 only (no E-COMPONENT-ENGINE-SCOPE below a `single` declaration, §66.13.4)", () => {
    const es = errs(lib(eng, "<card:Phase=.Idle single>"), APP_BARE).filter((d) => d.code !== "E-DECL-SINGLE-INSTANTIATED");
    expect(es.map((d) => d.code)).toEqual([O19]);
  });
  // (lib() always adds a child field, so those openers are the UNBUILT kind; these two are a built own value)
  const own = (body) => `\${ export type Phase:enum = { Idle, Loading, Done } }\nexport <card:Phase=.Idle>\n${body}\n</>\nrenders <span>x</span>\n`;
  test("a built own value (`<card:Phase=.Idle>`, nothing beside it): one E-COMPONENT-ENGINE-SCOPE, not a variant + 3 missing", () => {
    expect(errs(own(eng), APP_BARE).map((d) => d.code)).toEqual(["E-COMPONENT-ENGINE-SCOPE"]);
  });
  test("beside the state-children of a built own value, the graph is still judged without it", () => {
    expect(errs(own(`${eng}\n<Idle rule=.Loading/>\n<Loading rule=.Done/>\n<Done/>`), APP_BARE).map((d) => d.code)).toEqual(["E-COMPONENT-ENGINE-SCOPE"]);
    expect(errs(own(`${eng}\n<Idle rule=.Nope/>\n<Loading/>\n<Done/>`), APP_BARE).map((d) => d.code)).toEqual(["E-COMPONENT-ENGINE-SCOPE", "E-DECL-STATE-CHILD"]);
  });
  test("beside unbuilt state-children: the engine's code, then the one unbuilt report (which does not list it)", () => {
    const es = errs(libNF(`${eng}\n<Idle/>`, "<card:Phase>"), APP_BARE);
    expect(es.map((d) => d.code)).toEqual(["E-COMPONENT-ENGINE-SCOPE", "E-BOOTSTRAP-UNSUPPORTED"]);
    expect(es[1].message).not.toContain("<engine>");
  });
  test("a program cell is no component: there it stays a state-child naming no variant (E-DECL-STATE-CHILD)", () => {
    const src = `<program>\n\${ type Phase:enum = { Idle, Done } }\n<ph:Phase=.Idle>\n${eng}\n<Idle rule=.Done/>\n<Done/>\n</>\n<p>\${@ph}</p>\n</program>\n`;
    expect(progErrs(src).map((d) => d.code)).toEqual(["E-DECL-STATE-CHILD"]);
  });
});

describe("a report after a withdrawn region stays (#2290 re-review LOW-4, mutant X7: dropDiagsIn's end bound)", () => {
  test("a guarded `rule=` (its opener reports withdrawn) then a malformed attribute on the same state-child: that attribute's parse reports stay", () => {
    const src = `<program>\n\${\n    type Phase:enum = { Idle, Done }\n}\nlet <ok:bool=false/>\nlet <phase:Phase=.Idle>\n<Idle rule=(.Done given (@ok)) zz=(1 +)/>\n<Done/>\n</>\n<p>\${@phase}</p>\n</program>\n`;
    const cs = progErrs(src).map((d) => d.code);
    expect(cs).toContain("E-PARSE-EXPR");
    expect(cs).toContain("E-PARSE-EXPECTED");
  });
  test("a refused child, then a sibling's parse report on the same line: kept", () => {
    const src = `\${ export type Phase:enum = { Idle, Loading, Done } }\nexport <card title:string>\n<div></div>let <q:int=(1 +)/>\n</>\nrenders <span>\${title}</span>\n`;
    expect(errs(src).map((d) => d.code)).toEqual(["E-PARSE-DECL-BODY", "E-PARSE-EXPR", "E-PARSE-EXPECTED"]);
  });
});
