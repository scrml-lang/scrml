// parse-multiplicity-s489.test.js — lane s489-parse-c: bootstrap parse.scrml, multiplicity threaded
// through markup, and the declFence child-field fix.
//
// 1. (#2332 r1 review MED-1 root; r2 LOW-1) The parser decides an `<engine>` in a valueless or `:struct`
//    declaration body (strayStateChild) by how many instances the body stands in. Before, a declaration
//    reached through markup — a state-child body, an `<each>` row, a `renders` body, an `<engine>`
//    element's body — started afresh ("multi-instance unless itself `single`"), so the code could be
//    wrong both ways: E-COMPONENT-ENGINE-SCOPE below an `<engine>` element (which §34 calls a `single`
//    declaration: "A `single` declaration — or an `<engine>` element, which is one (§66.13.3) — appears
//    anywhere within (at any depth of) a multi-instance declaration's body"), and E-DECL-STATE-CHILD for a
//    `single` declaration inside a multi-instance component's state-child body or an `<each>` row, where
//    §66.13.4 ("`E-COMPONENT-ENGINE-SCOPE` fires when a `single` declaration appears inside a
//    multi-instance declaration"; "An `<each>` row is a multi-instance context") wants the scope code.
//    Now parse.scrml threads `Mult` (Single / Multi / Unknown / Marked): KNOWN one instance →
//    E-DECL-STATE-CHILD, saying where the one instance comes from; KNOWN N → E-COMPONENT-ENGINE-SCOPE,
//    naming the multi-instance declaration or the `<each>` row; NOT TRACKED (markup reached through
//    logic, a nested `<program>`, …) → E-COMPONENT-ENGINE-SCOPE worded neutrally (fail closed), or, below
//    a declaration marked `single` there, E-DECL-STATE-CHILD claiming only the marking (as before).
//    `engine` is compared lowercase (§24.4). Every file stays refused: the `<engine>` element itself is
//    E-BOOTSTRAP-UNSUPPORTED, a declaration in markup likewise.
// 2. (s489-reserve-fu S239 F1) declFence skipped the fence for any reservedDeclName name, so a CHILD
//    FIELD named `string` (legal — §4.15 item 4, "Not covered: a child field of a declaration") had its
//    body's `<zzz/>` reach the analyzer as a state-child: E-DECL-STATE-CHILD instead of
//    E-PARSE-DECL-BODY (§66.4 rule 4). The fence is skipped only for a declaration that is no child field.
// 3. (#2330 review NIT, M3) an empty `:struct` program cell / file-scope declaration compiles.
//
// s489-parse-d (follow-ups to #2351):
// 4. (S239 LOW-1) only an `<empty>` ELEMENT among an `<each>`'s children takes the `<each>`'s own
//    multiplicity (§17.7); a DECLARATION named `empty` there stands in the row (emptyElemCx).
// 5. (S239 LOW-2) the `renders` of a declaration whose body stands in one instance is Marked, not
//    Single: it is shown at each mount (§66.6.2 — `<*card/>` may stand in an `<each>` row), and one
//    instance vs one per mount is not settled, so the message claims only the marking (rendersMult).
// 6. (S239 LOW-4) pins: `<match>` arms and an `<each>`'s `<empty>` inside a multi-instance place; the
//    `<engine>` name is exact (`<engineX>` is no `<engine>`) — the review's mutants N01 / N08 / N11.
// 7. (a12) an `<engine>` ELEMENT standing in a KNOWN multi-instance place is E-COMPONENT-ENGINE-SCOPE at
//    its opener (§66.13.4 SHALL; §34), the message naming the per-row form in an `<each>` row.
// 8. (#2332 r2 NIT) a valued `single=` (`single="false"`) is no `single` marking (openerSingle).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const front = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml");
const errs = (r) => r.diags.filter((d) => d.severity === "Error");
const codes = (r) => errs(r).map((d) => d.code);
const inner = `<sub:struct>\n    let <x:int=0/>\n    <engine/>\n  </>`;
const ENUM = `type Phase:enum = { Idle, Done }`;

// the `<engine>` element's own scope report (s489-parse-d a12), at its opener
const elemScope = (d) => /^`<[A-Za-z]+>` here is within /.test(d.message);
// the `<engine>` stray's report, at the inner `<engine/>` (one per file here)
const stray = (r) => {
  const ds = errs(r).filter((d) => (d.code === "E-DECL-STATE-CHILD" || d.code === "E-COMPONENT-ENGINE-SCOPE") && !elemScope(d));
  expect(ds.length).toBe(1);
  expect(r.core).toBeFalsy();
  return ds[0];
};

describe("known ONE instance: an `<engine>` element standing in one instance holds a single owner's body — E-DECL-STATE-CHILD", () => {
  const single = (src) => {
    const d = stray(front(src));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("is within an `<engine>` element, a `single` declaration (§66.13.3), which has one instance, §66.13.4");
    return d;
  };
  test("in a `<program>` body (e14)", () => {
    single(`<program>\n<engine name="E">\n  ${inner}\n</engine>\n<p>x</p>\n</program>\n`);
  });
  test("in a `single` component's state-child body (a2)", () => {
    single(`<program>\n${ENUM}\n<comp:Phase=.Idle single>\n  <Idle rule=.Done>\n    <engine name="E">\n      ${inner}\n    </engine>\n  </>\n  <Done rule=.Idle/>\n</>\n<p>x</p>\n</program>\n`);
  });
  test("a child field of the held declaration, depth 2 (a6)", () => {
    const d = single(`<program>\n<engine name="E">\n  <sub:struct>\n    <inner:struct>\n      let <x:int=0/>\n      <engine/>\n    </>\n  </>\n</engine>\n<p>x</p>\n</program>\n`);
    expect(d.message).toContain("`<engine>` in `<inner>`");
  });
  test("an `<engine>` element in an `<engine>` element (a7)", () => {
    single(`<program>\n<engine name="E">\n  <engine name="F">\n    ${inner}\n  </engine>\n</engine>\n<p>x</p>\n</program>\n`);
  });
  test("`<Engine>` — compared lowercase, §24.4 (a9)", () => {
    single(`<program>\n<Engine name="E">\n  ${inner}\n</Engine>\n<p>x</p>\n</program>\n`);
  });
  test("in a block `<match>` arm at the program body", () => {
    single(`<program>\n${ENUM}\n<p2:Phase=.Idle/>\n<match for=Phase on=@p2>\n  <Idle>\n    <engine name="E">\n      ${inner}\n    </engine>\n  </Idle>\n  <Done/>\n</match>\n</program>\n`);
  });
  test("NOT in a `single` declaration's `renders` (s489-parse-d LOW-2): shown at each mount — Marked, claiming no one instance", () => {
    const d = stray(front(`<program>\n<card title:string single/>\nrenders <article>\n  <engine name="E">\n    ${inner}\n  </engine>\n</article>\n<p>x</p>\n</program>\n`));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<sub>` is within the `renders` of `<card>` (shown at each of its mounts, §66.6.2), §66.13.3; whether it stands inside N instances is not traced here");
    expect(d.message).not.toContain("which has one instance");
  });
  test("in an `<each>`'s `<empty>` body (not a row: it renders when there is none, §17.7)", () => {
    single(`<program>\n<items:int[]=[]/>\n<each in=@items as it>\n  <p>row</p>\n  <empty>\n    <engine name="E">\n      ${inner}\n    </engine>\n  </empty>\n</each>\n</program>\n`);
  });
  test("a file-scope `single` declaration: the message names it", () => {
    const d = stray(front(`<cfg:struct single>\n  let <x:int=0/>\n  <engine/>\n</>\n<program>\n<p>x</p>\n</program>\n`));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<cfg>` is a declaration marked `single`, which has one instance, §66.13.4");
  });
  test("an `<Engine/>` stray in a `single` body: E-DECL-STATE-CHILD naming `<Engine>`", () => {
    const d = stray(front(`<cfg:struct single>\n  let <x:int=0/>\n  <Engine/>\n</>\n<program>\n<p>x</p>\n</program>\n`));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<Engine>` in `<cfg>` — read as a state-child, it names no variant");
  });
});

describe("known N instances: E-COMPONENT-ENGINE-SCOPE, naming where the instances come from", () => {
  const multi = (src, where) => {
    const d = stray(front(src));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain(where);
    expect(d.message).toContain("one declaration site inside N instances cannot be one instance");
    expect(d.message).not.toContain("is not known here");
    return d;
  };
  test("an `<engine>` element in a multi-instance component's state-child body (a1)", () => {
    multi(`<program>\n${ENUM}\n<comp:Phase=.Idle>\n  <Idle rule=.Done>\n    <engine name="E">\n      ${inner}\n    </engine>\n  </>\n  <Done rule=.Idle/>\n</>\n<p>x</p>\n</program>\n`,
      "`<sub>` is within `<comp>`, a declaration not marked `single`, read as multi-instance (§66.13.3)");
  });
  test("an `<engine>` element in an `<each>` row (a3)", () => {
    multi(`<program>\n<items:int[]=[]/>\n<each in=@items as it>\n  <engine name="E">\n    ${inner}\n  </engine>\n</each>\n</program>\n`,
      "`<sub>` is within an `<each>` row — each row is an instance (§66.13.4, S439 #10)");
  });
  test("an `<engine>` element in an element in an `<each>` row", () => {
    multi(`<program>\n<items:int[]=[]/>\n<each in=@items as it>\n  <div>\n    <engine name="E">\n      ${inner}\n    </engine>\n  </div>\n</each>\n</program>\n`,
      "within an `<each>` row");
  });
  test("an `<engine>` element in a multi-instance component's `renders` (a4)", () => {
    multi(`<program>\n<card title:string/>\nrenders <article>\n  <engine name="E">\n    ${inner}\n  </engine>\n</article>\n<card title="a"/>\n</program>\n`,
      "`<sub>` is within `<card>`, a declaration not marked `single`");
  });
  test("a `single` declaration in a multi-instance component's state-child body (a11) — the multi-instance one above wins (§66.13.4)", () => {
    multi(`<program>\n${ENUM}\n<comp:Phase=.Idle>\n  <Idle rule=.Done>\n    <s:struct single>\n      <engine/>\n    </>\n  </>\n  <Done rule=.Idle/>\n</>\n<p>x</p>\n</program>\n`,
      "`<s>` is within `<comp>`, a declaration not marked `single`");
  });
  test("a `single` declaration in an `<each>` row", () => {
    multi(`<program>\n<items:int[]=[]/>\n<each in=@items as it>\n  <s:struct single>\n    let <x:int=0/>\n    <engine/>\n  </>\n</each>\n</program>\n`,
      "`<s>` is within an `<each>` row");
  });
  test("an `<engine>` element in a multi-instance `:struct`'s child field body, then the held declaration", () => {
    multi(`<cfg title:string="t">\n  <sub:struct>\n    let <x:int=0/>\n    <engine/>\n  </>\n</>\n<program>\n<p>x</p>\n</program>\n`,
      "`<sub>` is within `<cfg>`, a declaration not marked `single`");
  });
  test("the declaration's own body: `<card>` IS the multi-instance declaration", () => {
    multi(`<program>\n<card:struct>\n  let <x:int=0/>\n  <engine/>\n</>\n<p>x</p>\n</program>\n`,
      "`<card>` is a declaration not marked `single`, read as multi-instance (§66.13.3)");
  });
  test("a declaration that is no child of the `<engine>` element stands on its own (a self-closed `<engine/>` before it, a10)", () => {
    multi(`<program>\n<engine name="E"/>\n${inner}\n<p>x</p>\n</program>\n`, "`<sub>` is a declaration not marked `single`");
  });
  test("`<Engine/>` stray in a multi-instance body — the element, compared lowercase (§24.4), not an uppercase state-child", () => {
    const d = multi(`<program>\n<card:struct>\n  let <x:int=0/>\n  <Engine/>\n</>\n<p>x</p>\n</program>\n`, "`<card>` is a declaration not marked `single`");
    expect(d.message).toContain("`<Engine>` in the body of `<card>`");
  });
});

describe("NOT tracked: read as multi-instance, worded neutrally (#2332 r2 review LOW-1)", () => {
  test("markup reached through logic: E-COMPONENT-ENGINE-SCOPE, saying the instance count is not known", () => {
    const r = front(`<program>\n\${\n  for (const i of [1]) {\n    lift <engine name="E">\n      ${inner}\n    </engine>;\n  }\n}\n<p>x</p>\n</program>\n`);
    const d = errs(r).find((x) => x.code === "E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("How many instances `<sub>` stands in is not known here");
    expect(d.message).toContain("read as multi-instance and refused (INTERIM, fail closed)");
    expect(d.message).not.toContain("one declaration site inside N instances");
    expect(r.core).toBeFalsy();
  });
  test("a `single` declaration where the count is not tracked (a nested `<program>`): E-DECL-STATE-CHILD claiming only the marking", () => {
    const r = front(`<program>\n<program name="w">\n<cfg:struct single>\n  let <x:int=0/>\n  <engine/>\n</>\n</program>\n<p>x</p>\n</program>\n`);
    const d = errs(r).find((x) => x.code === "E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<cfg>` is a declaration marked `single`, §66.13.3; whether it stands inside N instances is not traced here");
    expect(d.message).not.toContain("which has one instance");
    expect(codes(r)).not.toContain("E-COMPONENT-ENGINE-SCOPE");
    expect(r.core).toBeFalsy();
  });
});

describe("declFence: a child field named with a reserved word is fenced (s489-reserve-fu S239 F1)", () => {
  const one = (src, code, tag) => {
    const r = front(src);
    expect(codes(r)).toEqual([code]);
    expect(errs(r)[0].message).toContain(tag);
  };
  test("`<card:struct><string a:int=1><zzz/></></card>` — E-PARSE-DECL-BODY at `<zzz>`, not E-DECL-STATE-CHILD", () => {
    one(`<card:struct><string a:int=1><zzz/></></card>\n<program>\n<p>hi</p>\n</program>\n`, "E-PARSE-DECL-BODY", "`<zzz>` cannot stand in the body of `<string>`");
  });
  test("a child field named `engine` / `Int` likewise", () => {
    one(`<card:struct><engine a:int=1><zzz/></></card>\n<program>\n<p>hi</p>\n</program>\n`, "E-PARSE-DECL-BODY", "`<zzz>` cannot stand in the body of `<engine>`");
    one(`<card:struct><Int a:int=1><zzz/></></card>\n<program>\n<p>hi</p>\n</program>\n`, "E-PARSE-DECL-BODY", "`<zzz>` cannot stand in the body of `<Int>`");
  });
  test("inside a `single` declaration in a `<program>` body", () => {
    one(`<program>\n<cfg:struct single>\n<string a:int=1>\n<zzz/>\n</>\n</cfg>\n<p>hi</p>\n</program>\n`, "E-PARSE-DECL-BODY", "`<zzz>` cannot stand in the body of `<string>`");
  });
  test("a TOP-LEVEL declaration so named is still refused whole, once (E-NAME-COLLIDES-RESERVED)", () => {
    one(`<string a:int=1><zzz/></>\n<program>\n<p>hi</p>\n</program>\n`, "E-NAME-COLLIDES-RESERVED", "`string`");
  });
  test("the child field's body with a legal child compiles", () => {
    const r = front(`<program>\n<card:struct>\n  <string a:int=1/>\n</>\n<p>hi</p>\n</program>\n`);
    expect(codes(r)).not.toContain("E-PARSE-DECL-BODY");
  });
});

describe("an empty `:struct` cell (#2330 review NIT, M3)", () => {
  test("in a `<program>` body: compiles", () => {
    const r = front(`<program>\n<cfg:struct/>\n<p>hi</p>\n</program>\n`);
    expect(codes(r)).toEqual([]);
    expect(r.core).toBeTruthy();
  });
  test("at file scope: compiles", () => {
    const r = front(`<cfg:struct/>\n<program>\n<p>hi</p>\n</program>\n`);
    expect(codes(r)).toEqual([]);
    expect(r.core).toBeTruthy();
  });
});

// ---- s489-parse-d ----------------------------------------------------------------------------------
const PRE = `${ENUM}\n<items:int[]=[]/>\n<ph:Phase=.Idle/>\n`;
const prog = (b) => `<program>\n${PRE}${b}\n<p>x</p>\n</program>\n`;
const sInner = `<sub:struct single>\n    <engine/>\n  </>`;
const scopeMsgs = (r) => errs(r).filter((d) => d.code === "E-COMPONENT-ENGINE-SCOPE" && elemScope(d));

describe("s489-parse-d LOW-1: a declaration named `empty` in an `<each>` row is no `<empty>` element", () => {
  test("`<empty:struct single>` in a row: E-COMPONENT-ENGINE-SCOPE, within the row (was E-DECL-STATE-CHILD, \"one instance\")", () => {
    const d = stray(front(prog(`<each in=@items as it>\n  <empty:struct single>\n    <engine/>\n  </>\n</each>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<empty>` is within an `<each>` row — each row is an instance (§66.13.4, S439 #10)");
  });
  test("the `<empty>` ELEMENT keeps the `<each>`'s own multiplicity (one instance at a program body)", () => {
    const d = stray(front(prog(`<each in=@items as it>\n  <p/>\n  <empty>\n    ${sInner}\n  </empty>\n</each>`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<sub>` is a declaration marked `single`, which has one instance, §66.13.4");
  });
  test("`<Empty>` is no `<empty>` (§4.15 classifies the lowercase opener; a capitalized tag is a component, §15.14.2): in the row", () => {
    const d = stray(front(prog(`<each in=@items as it>\n  <p/>\n  <Empty>\n    ${sInner}\n  </Empty>\n</each>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within an `<each>` row");
  });
  test("a `<*empty>` reference is no `<empty>` element: its body is in the row", () => {
    const d = stray(front(prog(`<each in=@items as it>\n  <p/>\n  <*empty>\n    ${sInner}\n  </>\n</each>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within an `<each>` row");
  });
  test("an `<empty>` element NOT directly in the `<each>` (inside a `<div>` of the row) is in the row", () => {
    const d = stray(front(prog(`<each in=@items as it>\n  <div>\n    <empty>\n      ${sInner}\n    </empty>\n  </div>\n</each>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within an `<each>` row");
  });
});

describe("s489-parse-d LOW-2: a `single` declaration's `renders` shown by `<*card/>` in an `<each>` row", () => {
  test("Marked: E-DECL-STATE-CHILD, the message claims no one instance", () => {
    const d = stray(front(prog(`<card title:string single/>\nrenders <article>\n  ${sInner}\n</article>\n<each in=@items as i>\n  <*card/>\n</each>`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    // s489-parse-d-r1 (#2353 NIT-1): `<sub>`'s own `single` marking is named alongside the place
    expect(d.message).toContain("`<sub>` is a declaration marked `single`, within the `renders` of `<card>` (shown at each of its mounts, §66.6.2), §66.13.3; whether it stands inside N instances is not traced here");
    expect(d.message).not.toContain("which has one instance");
  });
  test("a multi-instance declaration's `renders` stays Multi", () => {
    const d = stray(front(prog(`<card title:string/>\nrenders <article>\n  ${sInner}\n</article>\n<card title="a"/>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within `<card>`, a declaration not marked `single`");
  });
});

describe("s489-parse-d LOW-4: `<match>` arms and `<empty>` in multi-instance places; the `<engine>` name is exact", () => {
  test("a `<match>` arm in an `<each>` row is in the row (N08)", () => {
    const d = stray(front(prog(`<each in=@items as it>\n  <match for=Phase on=@ph>\n    <Idle>\n      ${sInner}\n    </Idle>\n    <Done/>\n  </match>\n</each>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within an `<each>` row");
  });
  test("a `<match>` arm in a multi-instance declaration's `renders` (N08)", () => {
    const d = stray(front(prog(`<card title:string/>\nrenders <article>\n  <match for=Phase on=@ph>\n    <Idle>\n      ${sInner}\n    </Idle>\n    <Done/>\n  </match>\n</article>\n<card title="a"/>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within `<card>`, a declaration not marked `single`");
  });
  test("an `<each>`'s `<empty>` in an outer `<each>` row is in the outer row (N01)", () => {
    const d = stray(front(prog(`<each in=@items as it>\n  <each in=@items as j>\n    <p/>\n    <empty>\n      ${sInner}\n    </empty>\n  </each>\n</each>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within an `<each>` row");
  });
  test("an `<each>`'s `<empty>` in a multi-instance `renders` (N01)", () => {
    const d = stray(front(prog(`<card title:string/>\nrenders <article><each in=@items as j>\n  <p/>\n  <empty>\n    ${sInner}\n  </empty>\n</each></article>\n<card title="a"/>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within `<card>`, a declaration not marked `single`");
  });
  test("`<engineX/>` in a declaration body is markup, E-PARSE-DECL-BODY — not the `<engine>` element (N11)", () => {
    for (const s of ["", " single"]) {
      const r = front(prog(`<cfg:struct${s}>\n  let <x:int=0/>\n  <engineX/>\n</>`));
      expect(codes(r)).toEqual(["E-PARSE-DECL-BODY"]);
      expect(errs(r)[0].message).toContain("`<engineX>` cannot stand in the body of `<cfg>`");
    }
  });
  test("an `<engineX>` element owns nothing: a `single` declaration in it at a program body is its own (N11)", () => {
    const d = stray(front(prog(`<engineX name="E">\n  ${sInner}\n</engineX>`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<sub>` is a declaration marked `single`, which has one instance");
    expect(d.message).not.toContain("`<engine>` element");
  });
  test("an `<engineX>` element in an `<each>` row gets no element scope report (N11)", () => {
    const r = front(prog(`<each in=@items as it>\n  <engineX name="R">\n    <p/>\n  </engineX>\n</each>`));
    expect(scopeMsgs(r)).toEqual([]);
  });
});

describe("s489-parse-d a12: an `<engine>` element in a KNOWN multi-instance place — E-COMPONENT-ENGINE-SCOPE at its opener", () => {
  const one = (src, where) => {
    const r = front(src);
    const ds = scopeMsgs(r);
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain(where);
    expect(ds[0].message).toContain("one declaration site inside N instances cannot be one instance");
    expect(r.core).toBeFalsy();
    return ds[0];
  };
  test("directly in an `<each>` row: the message names the per-row form (§66.13.4)", () => {
    const src = prog(`<each in=@items as it>\n  <engine name="R">\n    <p/>\n  </engine>\n</each>`);
    const d = one(src, "`<engine>` here is within an `<each>` row — each row is an instance (§66.13.4, S439 #10)");
    expect(d.message).toContain("Per row, write an ordinary (non-`single`) declaration — each row gets its own keyed instance (§66.7.3)");
    expect(src.slice(d.span.start, d.span.start + 7)).toBe("<engine");
  });
  test("self-closing, in a `<div>` of a row", () => {
    one(prog(`<each in=@items as it>\n  <div><engine name="R"/></div>\n</each>`), "within an `<each>` row");
  });
  test("`<Engine>` (compared lowercase, as the element refusal reads it)", () => {
    one(prog(`<each in=@items as it>\n  <Engine name="R">\n    <p/>\n  </Engine>\n</each>`), "`<Engine>` here is within an `<each>` row");
  });
  test("in a multi-instance declaration's state-child body", () => {
    const d = one(prog(`<comp:Phase=.Idle>\n  <Idle rule=.Done>\n    <engine name="E">\n      <p/>\n    </engine>\n  </>\n  <Done rule=.Idle/>\n</>`),
      "`<engine>` here is within `<comp>`, a declaration not marked `single`, read as multi-instance (§66.13.3)");
    expect(d.message).toContain("A component's machine is a child field with a transition graph");
  });
  test("as a multi-instance declaration's `renders` root, and inside it", () => {
    one(prog(`<card title:string/>\nrenders <engine name="E">\n  <p/>\n</engine>\n<card title="a"/>`), "within `<card>`, a declaration not marked `single`");
    one(prog(`<card title:string/>\nrenders <article><engine name="E"><p/></engine></article>\n<card title="a"/>`), "within `<card>`, a declaration not marked `single`");
  });
  test("in a `<match>` arm in an `<each>` row", () => {
    one(prog(`<each in=@items as it>\n  <match for=Phase on=@ph>\n    <Idle>\n      <engine name="E"><p/></engine>\n    </Idle>\n    <Done/>\n  </match>\n</each>`), "within an `<each>` row");
  });
  test("NOT where one instance is known or the count is not tracked", () => {
    for (const src of [
      prog(`<engine name="E">\n  <p/>\n</engine>`),
      prog(`<each in=@items as it>\n  <p/>\n  <empty>\n    <engine name="E"><p/></engine>\n  </empty>\n</each>`),
      prog(`<comp:Phase=.Idle single>\n  <Idle rule=.Done>\n    <engine name="E"><p/></engine>\n  </>\n  <Done rule=.Idle/>\n</>`),
      prog(`<program name="w">\n<engine name="E"><p/></engine>\n</program>`),
      prog(`<each in=@items as it>\n  <*engine/>\n</each>`),
    ]) {
      const r = front(src);
      expect(scopeMsgs(r)).toEqual([]);
      expect(r.core).toBeFalsy();
    }
  });
  test("a stray `<engine/>` in a declaration in an `<each>` row names the per-row form too", () => {
    const d = stray(front(prog(`<each in=@items as it>\n  ${sInner}\n</each>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("Per row, write an ordinary (non-`single`) declaration");
  });
});

describe("s489-parse-d: a valued `single=` is no `single` marking (#2332 r2 NIT)", () => {
  test("`single=\"false\"` / `single=\"true\"`: read as multi-instance (§66.13.3 — `single` is a bare modifier)", () => {
    for (const v of ['"false"', '"true"']) {
      const d = stray(front(prog(`<cfg:struct single=${v}>\n  let <x:int=0/>\n  <engine/>\n</>`)));
      expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
      expect(d.message).toContain("`<cfg>` is a declaration not marked `single` (its `single=…` marks nothing: the modifier takes no value), read as multi-instance (§66.13.3)");
    }
  });
  test("the valued word itself is refused (analyze): `single` takes no value", () => {
    const r = front(prog(`<cfg:struct single="false"/>`));
    expect(codes(r)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(errs(r)[0].message).toContain("`single` is a bare modifier and takes no value (§66.13.3)");
  });
  test("the bare word is still `single`", () => {
    const d = stray(front(prog(`<cfg:struct single>\n  let <x:int=0/>\n  <engine/>\n</>`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
  });
});

// ---- s489-parse-d-r1 (#2353 S239 fix round) ---------------------------------------------------------
describe("s489-parse-d-r1 LOW-A: a valued or wrong-case `single` — the multiplicity message says why it marks nothing", () => {
  test("`single=\"\"` on an owner, a child field's stray `<engine/>` (repro declSingle_q__sDeclEng)", () => {
    // s489-analyze-g: a valued `single=…` owner is multi-instance to analyze too (isSingle), so the bare-`single`
    // FIELD `<sub>` inside it also gets analyze's own report at the field's opener (userFields / nestedEngineDiags),
    // as under a bare multi-instance owner. Scoped to this test: that report is set aside here, and pinned present.
    const r = front(prog(`<cfg:struct single="">\n  <sub:struct single>\n    <engine/>\n  </>\n</>`));
    // s489 lane s489-analyze-i: `<cfg>` is a `<program>`-body `:struct` cell, one value to analyze since S489
    // (ruling:user-voice-scrml.md-S489-program-cell-single), so analyze's report at `<sub>` is E-DECL-SINGLE-REDUNDANT
    // (it was E-COMPONENT-ENGINE-SCOPE); the parser's own multiplicity reading below is unchanged (parse.scrml).
    const singleField = (x) => /^`<[A-Za-z]+ … single>` is a `single` declaration inside /.test(x.message);
    expect(errs(r).filter((x) => x.code === "E-COMPONENT-ENGINE-SCOPE" && singleField(x)).length).toBe(0);
    expect(errs(r).filter((x) => x.code === "E-DECL-SINGLE-REDUNDANT").length).toBe(1);
    const ds = errs(r).filter((x) => (x.code === "E-DECL-STATE-CHILD" || x.code === "E-COMPONENT-ENGINE-SCOPE") && !elemScope(x) && !singleField(x));
    expect(ds.length).toBe(1);
    expect(r.core).toBeFalsy();
    const d = ds[0];
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within `<cfg>`, a declaration not marked `single` (its `single=…` marks nothing: the modifier takes no value), read as multi-instance (§66.13.3)");
  });
  test("`single=\"true\"` on a state-machine component: the `<engine>` element's scope report says it (repro stateSingle_qt__engB)", () => {
    const r = front(prog(`<comp:Phase=.Idle single="true">\n  <Idle rule=.Done>\n    <engine name="R">\n      <p/>\n    </engine>\n  </>\n  <Done rule=.Idle/>\n</>`));
    const ds = scopeMsgs(r);
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("`<engine>` here is within `<comp>`, a declaration not marked `single` (its `single=…` marks nothing: the modifier takes no value), read as multi-instance (§66.13.3)");
    expect(r.core).toBeFalsy();
  });
  test("`SINGLE` / `Single`: `single` is compared exactly — the component is multi-instance, and the message says so (repro stateSingle_up__engB; mutant R06)", () => {
    for (const w of ["SINGLE", "Single"]) {
      const r = front(prog(`<comp:Phase=.Idle ${w}>\n  <Idle rule=.Done>\n    <engine name="R">\n      <p/>\n    </engine>\n  </>\n  <Done rule=.Idle/>\n</>`));
      const ds = scopeMsgs(r);
      expect(ds.length).toBe(1);
      expect(ds[0].message).toContain("`<engine>` here is within `<comp>`, a declaration not marked `single` (its `" + w + "` marks nothing: the modifier `single` is compared exactly), read as multi-instance (§66.13.3)");
      expect(r.core).toBeFalsy();
    }
  });
  test("`SINGLE` on a `:struct` owner: its stray `<engine/>` is E-COMPONENT-ENGINE-SCOPE, not the one-instance E-DECL-STATE-CHILD (mutant R06)", () => {
    const d = stray(front(prog(`<cfg:struct SINGLE>\n  let <x:int=0/>\n  <engine/>\n</>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<cfg>` is a declaration not marked `single` (its `SINGLE` marks nothing: the modifier `single` is compared exactly), read as multi-instance (§66.13.3)");
  });
  test("no `single`-like word: no note", () => {
    const d = stray(front(prog(`<cfg:struct>\n  let <x:int=0/>\n  <engine/>\n</>`)));
    expect(d.message).toContain("`<cfg>` is a declaration not marked `single`, read as multi-instance (§66.13.3)");
    expect(d.message).not.toContain("takes no value");
    expect(d.message).not.toContain("compared exactly");
    expect(d.message).not.toContain("marks nothing");
  });
});

describe("s489-parse-d-r1 LOW-B: the `<engine>` element's own scope report (a12) — pins R01 / R05", () => {
  test("NOT in a `single` declaration's `renders` (Marked — shown at each mount, count not claimed): no E-COMPONENT-ENGINE-SCOPE (mutant R01)", () => {
    for (const e of [`<engine name="R">\n    <p/>\n  </engine>`, `<engine/>`]) {
      for (const mount of [`<*card/>`, `<each in=@items as i>\n  <*card/>\n</each>`]) {
        const r = front(prog(`<card title:string single/>\nrenders <article>\n  ${e}\n</article>\n${mount}`));
        expect(errs(r).filter((d) => d.code === "E-COMPONENT-ENGINE-SCOPE")).toEqual([]);
        expect(r.core).toBeFalsy();
      }
    }
  });
  test("a `:`-shorthand `<engine : \"x\">` in an `<each>` row: E-COMPONENT-ENGINE-SCOPE, the per-row form (mutant R05)", () => {
    const src = prog(`<each in=@items as it>\n  <engine : "x">\n</each>`);
    const ds = scopeMsgs(front(src));
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("`<engine>` here is within an `<each>` row — each row is an instance (§66.13.4, S439 #10)");
    expect(ds[0].message).toContain("Per row, write an ordinary (non-`single`) declaration");
    expect(src.slice(ds[0].span.start, ds[0].span.start + 7)).toBe("<engine");
  });
  test("a `:`-shorthand `<engine : \"x\">` in a multi-instance state-child body: E-COMPONENT-ENGINE-SCOPE (mutant R05)", () => {
    const ds = scopeMsgs(front(prog(`<comp:Phase=.Idle>\n  <Idle rule=.Done>\n    <engine : "x">\n  </>\n  <Done rule=.Idle/>\n</>`)));
    expect(ds.length).toBe(1);
    expect(ds[0].message).toContain("`<engine>` here is within `<comp>`, a declaration not marked `single`, read as multi-instance (§66.13.3)");
    expect(ds[0].message).toContain("A component's machine is a child field with a transition graph");
  });
});

describe("s489-parse-d-r1 NIT-1 / NIT-2: a `single` declaration in a Marked place; an `<empty>` element in a code-default body", () => {
  test("NIT-1: a `single` declaration in a `single` one's `renders` keeps its own marking alongside the place", () => {
    const d = stray(front(prog(`<card title:string single/>\nrenders <article>\n  ${sInner}\n</article>\n<*card/>`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("(Read as a state-child, not E-COMPONENT-ENGINE-SCOPE: `<sub>` is a declaration marked `single`, within the `renders` of `<card>` (shown at each of its mounts, §66.6.2), §66.13.3; whether it stands inside N instances is not traced here.)");
  });
  test("NIT-2: an `<empty>` element in a `single` component's state-child body keeps that body's one instance (mutant R11)", () => {
    const d = stray(front(prog(`<comp:Phase=.Idle single>\n  <Idle rule=.Done>\n    <empty>\n      ${sInner}\n    </empty>\n  </>\n  <Done rule=.Idle/>\n</>`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<sub>` is a declaration marked `single`, which has one instance, §66.13.4");
  });
  test("NIT-2: an `<empty>` element in a multi-instance component's state-child body stands in it (mutant R11)", () => {
    const d = stray(front(prog(`<comp:Phase=.Idle>\n  <Idle rule=.Done>\n    <empty>\n      ${sInner}\n    </empty>\n  </>\n  <Done rule=.Idle/>\n</>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<sub>` is within `<comp>`, a declaration not marked `single`, read as multi-instance (§66.13.3)");
  });
});

// ---- s489-parse-e (#2353 r1 S239 LOW-1 / NIT) ----------------------------------------------------------
// 9. (LOW-1) multPlace decided "this body is the declaration's OWN" by NAME (`owner == tag`), so a
//    same-named declaration nested in a body took the outer one's place and note ("`<card>` is a
//    declaration not marked `single` (… `SINGLE` …)" of an inner `<card:struct single>`). Now by
//    IDENTITY: `Mult.src` Decl + `at` (the opener's start), set only by declBodyMult's own-body returns.
// 10. (NIT) the note on a `single`-like word that marks nothing never rides a declaration that IS marked
//    (`<cfg:struct single SINGLE>`, reviewer mutant S10); one "not marked", one §66.13.3 cite; an `<each>`
//    row is an explicit `src` kind (Row), not an empty owner.
// the parse report at the stray `<engine/>` itself (analyze may also refuse a `single` child field there)
const engineAt = (r) => {
  const ds = errs(r).filter((d) => (d.code === "E-DECL-STATE-CHILD" || d.code === "E-COMPONENT-ENGINE-SCOPE") && d.message.startsWith("`<engine>` in "));
  expect(ds.length).toBe(1);
  expect(r.core).toBeFalsy();
  return ds[0];
};
describe("s489-parse-e LOW-1: a same-named nested declaration is another declaration (identity, not name)", () => {
  // s489-parse-e-r1 (#2359 NIT-2): the outer same-named declaration is named by its line (`prog`'s body
  // starts on line 5)
  const within = (tag, owner, note) => "`<" + tag + ">` is within the `<" + owner + ">` on line 5, a declaration not marked `single`" + note + ", read as multi-instance (§66.13.3)";
  const upNote = " (its `SINGLE` marks nothing: the modifier `single` is compared exactly)";
  test("repro-sameName-rendersUp: `<card … SINGLE/>` renders a `<card:struct single>` — the inner is WITHIN the outer", () => {
    const d = stray(front(prog(`<card title:string SINGLE/>\nrenders <article>\n  <card:struct single>\n    <engine/>\n  </>\n</article>\n<*card/>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain(within("card", "card", upNote));
    expect(d.message).not.toContain("`<card>` is a declaration");
  });
  test("repro-sameName-childUp: a same-named CHILD FIELD of a `SINGLE` owner", () => {
    const d = engineAt(front(prog(`<cfg:struct SINGLE>\n  <cfg:struct single>\n    <engine/>\n  </>\n</>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain(within("cfg", "cfg", upNote));
    expect(d.message).not.toContain("`<cfg>` is a declaration");
  });
  test("repro-sameName-rendersBare: an unmarked `<card>` renders a `<card:struct single>`", () => {
    const d = stray(front(prog(`<card title:string/>\nrenders <article>\n  <card:struct single>\n    <engine/>\n  </>\n</article>\n<card title="a"/>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain(within("card", "card", ""));
    expect(d.message).not.toContain("`<card>` is a declaration");
  });
  test("a same-named child field of a `single` owner: within it, one instance", () => {
    const d = stray(front(prog(`<cfg:struct single>\n  <cfg:struct>\n    <engine/>\n  </>\n</>`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<cfg>` is within the `<cfg>` on line 5, a declaration marked `single`, which has one instance, §66.13.4");
  });
  test("the declaration's OWN body still reads \"`<tag>` is a declaration …\"", () => {
    const d = stray(front(prog(`<card:struct SINGLE>\n  <engine/>\n</>`)));
    expect(d.message).toContain("`<card>` is a declaration not marked `single`" + upNote + ", read as multi-instance (§66.13.3)");
  });
});

describe("s489-parse-e NIT: the note rides only a declaration that is NOT marked; one cite", () => {
  test("`<cfg:struct single SINGLE>` / `SINGLE single` at the top level: marked `single`, no note (reviewer mutant S10)", () => {
    for (const w of ["single SINGLE", "SINGLE single", "single Single", 'single single=""']) {
      const d = stray(front(prog(`<cfg:struct ${w}>\n  <engine/>\n</>`)));
      expect(d.code).toBe("E-DECL-STATE-CHILD");
      expect(d.message).toContain("`<cfg>` is a declaration marked `single`, which has one instance, §66.13.4");
      expect(d.message).not.toContain("marks nothing");
      expect(d.message).not.toContain("not marked");
    }
  });
  test("`<cfg:struct single SINGLE>` where multiplicity is not tracked (Marked): no note", () => {
    const d = stray(front(prog(`\${\n  lift <div><cfg:struct single SINGLE>\n    <engine/>\n  </></div>;\n}`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<cfg>` is a declaration marked `single`, §66.13.3; whether it stands inside N instances is not traced here.");
    expect(d.message).not.toContain("marks nothing");
  });
  test("one \"not marked\" and one §66.13.3 in the multi-instance phrase", () => {
    for (const w of ["SINGLE", 'single="x"']) {
      const d = stray(front(prog(`<cfg:struct ${w}>\n  <engine/>\n</>`)));
      const phrase = d.message.slice(0, d.message.indexOf(" — an `<engine>` element"));
      expect(phrase.split("not marked").length - 1).toBe(1);
      expect(phrase.split("§66.13.3").length - 1).toBe(1);
    }
  });
  test("an `<each>` row names the per-row fix; a multi-instance declaration the component's", () => {
    const row = stray(front(prog(`<each in=@items as it>\n  ${sInner}\n</each>`)));
    expect(row.message).toContain("Per row, write an ordinary (non-`single`) declaration");
    const comp = engineAt(front(prog(`<cfg:struct>\n  ${sInner}\n</>`)));
    expect(comp.message).toContain("A component's machine is a child field with a transition graph");
    expect(comp.message).not.toContain("Per row");
  });
});

// ---- s489-parse-e-r1 (#2359 r1 S239 NIT-2) -------------------------------------------------------------
// 11. A message about a declaration nested in the body of ANOTHER declaration of the same name named both
//    the same way ("`<cfg>` is within `<cfg>`, …"), which reads as one declaration within itself. The outer
//    one is now named by the line of its opener ("within the `<cfg>` on line 5, …", whyFor); a differently
//    named owner reads as before, and a declaration's own body still reads "`<tag>` is a declaration …".
describe("s489-parse-e-r1 NIT-2: a same-named outer declaration is named by its line", () => {
  test("the outer one's line follows the opener (not a fixed line)", () => {
    const d = engineAt(front(prog(`<p>a</p>\n<p>b</p>\n<cfg:struct SINGLE>\n  <cfg:struct single>\n    <engine/>\n  </>\n</>`)));
    expect(d.code).toBe("E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<cfg>` is within the `<cfg>` on line 7, a declaration not marked `single`");
  });
  test("a differently named owner: no line (`<sub>` is within `<cfg>`, …)", () => {
    const d = engineAt(front(prog(`<cfg:struct>\n  ${sInner}\n</>`)));
    expect(d.message).toContain("`<sub>` is within `<cfg>`, a declaration not marked `single`");
    expect(d.message).not.toContain(" on line ");
  });
  test("Marked: a `single` declaration within a same-named `single` one names the outer by line too", () => {
    const d = stray(front(prog(`<card title:string single/>\nrenders <article>\n  <card:struct single>\n    <x:int=0/>\n  </>\n  renders <div>\n    <card:struct single>\n      <engine/>\n    </>\n  </div>\n</article>\n<*card/>`)));
    expect(d.code).toBe("E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<card>` is a declaration marked `single`, within the `<card>` on line 7, a declaration marked `single`, within the `renders` of `<card>`");
  });
});

// ---- s489-parse-e-r2 (#2359 r1 S239 LOW-2, NIT-1, NIT-3) ------------------------------------------------
// 12. LOW-2: a markup value in logic (`return <div>…</div>`, parseMarkupValue) was read by the element's own
//    reader over a copy of the file padded with SPACES up to the token — every offset held, but every line
//    feed before it was gone, so a same-named owner's line (srcLineAt over that copy) counted only the
//    token's own lines ("on line 2" for an opener on line 5). The pad now keeps the file's line feeds
//    (`t.line - 1` of them; lex counts `\n` only, so a CRLF file reads the same lines). Reviewer repro
//    ~/.cache/scrml/review/s489-2359rev-r1/repro/low-markupvalue-wrong-line.scrml.
// 13. NIT-1: reviewer mutants X9 (the Unknown-context `single` branch's line = 0) and X10 (the line read at
//    the opener's `>`, not its `<`) survived r1. Pinned: an outer `single` declaration under a lift (Marked)
//    and a multi-line opener. NIT-3: the line is read lazily now (whyFor, off the opener's `at`), only when a
//    message names it; these pins and section 11's hold its text byte-for-byte.
describe("s489-parse-e-r2: a same-named owner's line is the file's line (LOW-2, NIT-1 pins, NIT-3)", () => {
  const mv = (nl) => `<program>${nl}\${${nl}function g() {${nl}  return <div>${nl}<cfg:struct SINGLE>${nl}  <cfg:struct single>${nl}    <engine/>${nl}  </>${nl}</>${nl}</div>;${nl}}${nl}}${nl}<p>x</p>${nl}</program>${nl}`;
  test("LOW-2 (reviewer repro): a markup value's same-named owner is on line 5, not 2", () => {
    const src = mv("\n");
    const es = errs(front(src));
    const d = es.find((x) => x.code === "E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<cfg>` is within the `<cfg>` on line 5, a declaration not marked `single`");
    expect(src.slice(0, src.indexOf("<cfg:struct SINGLE>")).split("\n").length).toBe(5);
    // every offset holds: the reports stand at their places in the file
    expect(d.span.start).toBe(src.indexOf("<engine/>"));
    const mvd = es.find((x) => x.code === "E-BOOTSTRAP-UNSUPPORTED");
    expect(mvd.span.start).toBe(src.indexOf("<div>"));
  });
  test("LOW-2: CRLF line ends read the same line, at the same offsets", () => {
    const src = mv("\r\n");
    const d = errs(front(src)).find((x) => x.code === "E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<cfg>` is within the `<cfg>` on line 5, a declaration not marked `single`");
    expect(d.span.start).toBe(src.indexOf("<engine/>"));
  });
  test("LOW-2: a markup value further down a logic body, past a blank line in the value", () => {
    const src = `<program>\n<p>a</p>\n\${\nfunction g() {\n  const k = 1;\n  return <div>\n\n<cfg:struct>\n  <cfg:struct single>\n    <engine/>\n  </>\n</>\n</div>;\n}\n}\n<p>x</p>\n</program>\n`;
    const d = errs(front(src)).find((x) => x.code === "E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<cfg>` is within the `<cfg>` on line 8, a declaration not marked `single`");
  });
  test("NIT-1 (reviewer mutant X9): an outer `single` declaration where multiplicity is not tracked (a lift) is named by its line", () => {
    const src = `<program>\n${ENUM}\n\${\n lift <div><cfg:struct single>\n<cfg:struct single>\n<engine/>\n</>\n</></div>;\n}\n<p>x</p>\n</program>\n`;
    const d = errs(front(src)).find((x) => x.code === "E-DECL-STATE-CHILD");
    expect(d.message).toContain("`<cfg>` is within the `<cfg>` on line 4, a declaration marked `single`");
  });
  test("NIT-1 (reviewer mutant X10): a multi-line opener is named by the line of its `<`, not its `>`", () => {
    const src = `<program>\n<cfg:struct\n  title:string="a"\n  SINGLE>\n  <cfg:struct single>\n    <engine/>\n  </>\n</>\n<p>x</p>\n</program>\n`;
    const d = errs(front(src)).find((x) => x.code === "E-COMPONENT-ENGINE-SCOPE" && x.span.start === src.indexOf("<engine/>"));
    expect(d.message).toContain("`<cfg>` is within the `<cfg>` on line 2, a declaration not marked `single`");
  });
});
