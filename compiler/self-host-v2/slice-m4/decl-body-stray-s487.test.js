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

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const APP = `<program>\nimport { card } from "./lib.scrml";\n<main><card title="One"/></main>\n</program>\n`;
const lib = (child) => `type Phase:enum = { Idle, Loading, Done }\nexport <card title:string>\nlet <ok:bool=false/>\n${child}\n</>\nrenders <article><p>\${title}</p></article>\n`;
const errs = (src) => frontEnd(mods, [{ path: "lib.scrml", src }, { path: "app.scrml", src: APP }], "app.scrml").diags.filter((d) => d.severity === "Error");
const codesOf = (child) => errs(lib(child)).map((d) => d.code);
const one = (child, code, words) => {
  const es = errs(lib(child));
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
    ["<engine>", `<engine name="e" for=Phase></engine>`],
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
});

describe("declarations that keep their children (no regression)", () => {
  test("a component with child declarations only compiles clean", () => {
    expect(codesOf(`let <n:int=0/>`)).toEqual([]);
  });
  test("an enum-valued field's state-children are its graph (analyze still judges them)", () => {
    const src = `<program>\n\${\n    type Phase:enum = { Idle, Done }\n}\nlet <phase:Phase=.Idle>\n<Idle rule=.Done/>\n<Done/>\n</>\n<p>\${@phase}</p>\n</program>\n`;
    expect(frontEnd(mods, [{ path: "s.scrml", src }]).diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([]);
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
