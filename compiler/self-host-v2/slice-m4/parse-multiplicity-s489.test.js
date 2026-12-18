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

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const front = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml");
const errs = (r) => r.diags.filter((d) => d.severity === "Error");
const codes = (r) => errs(r).map((d) => d.code);
const inner = `<sub:struct>\n    let <x:int=0/>\n    <engine/>\n  </>`;
const ENUM = `type Phase:enum = { Idle, Done }`;

// the `<engine>` stray's report, at the inner `<engine/>` (one per file here)
const stray = (r) => {
  const ds = errs(r).filter((d) => d.code === "E-DECL-STATE-CHILD" || d.code === "E-COMPONENT-ENGINE-SCOPE");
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
  test("in a `single` declaration's `renders`", () => {
    single(`<program>\n<card title:string single/>\nrenders <article>\n  <engine name="E">\n    ${inner}\n  </engine>\n</article>\n<p>x</p>\n</program>\n`);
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
