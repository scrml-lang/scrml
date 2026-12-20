// parse-followups-s489.test.js — lane s489-parse-b: bootstrap parse.scrml items from the #2330 review.
//
// 1. An `<engine>` in the body of a VALUELESS or `:struct` declaration (the bodies parse.scrml fences,
//    `declFence` / `strayStateChild`) was E-COMPONENT-ENGINE-SCOPE whatever the declaration — a `single`
//    one included (review repro ~/.cache/scrml/review/s489-2330rev/en/e05-single-attrs-engine.scrml).
//    SPEC §66.13.4: "**`E-COMPONENT-ENGINE-SCOPE` fires when a `single` declaration appears inside a
//    multi-instance declaration** (one declaration site inside N instances cannot be one instance)"; §34
//    E-COMPONENT-ENGINE-SCOPE (Amendment S488): "below a `single` declaration, which has one instance, an
//    `<engine>` in a child field's body stays a state-child naming no variant, `E-DECL-STATE-CHILD`".
//    Now: under a `single` user declaration (at any depth of its body) the `<engine>` is E-DECL-STATE-CHILD,
//    as a capitalised state-child there is; under a multi-instance one it stays E-COMPONENT-ENGINE-SCOPE.
//    The file stays refused either way. Red on base 01a96cfca: E-COMPONENT-ENGINE-SCOPE for the `single` cases.
// 2. A worker's `when message(data) { … }` written inside a `${ … }` at the nested `<program>`'s body top
//    (conformance/cases/scope/nested-program-local-beside-parent-cell-neg) was read as an expression
//    statement: E-STMT-MISSING-SEMICOLON ×2 on valid code. SPEC §4.12.4: "**`when message(data) { ... }`**
//    is a lifecycle hook valid inside worker `<program>` elements." The `${ … }` reader now reads it as the
//    body-top reader does (nestedWhenMessage, s478): its binding and its body, keeping no item — the
//    bootstrap builds no nested program, which analyze refuses by name (E-BOOTSTRAP-UNSUPPORTED). Red on
//    base 01a96cfca: E-STMT-MISSING-SEMICOLON ×2 beside that refusal.

import { describe, test, expect, beforeAll } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);

describe("item 1 — an `<engine>` in a fenced declaration body: E-COMPONENT-ENGINE-SCOPE only inside a multi-instance declaration (§66.13.4)", () => {
  const app = `<program>\n<p>x</p>\n</program>\n`;
  test("the review's e05: `<cfg title:string=\"t\" single>` holding `<engine/>` — E-DECL-STATE-CHILD, still refused", () => {
    const es = errs(`<cfg title:string="t" single>\n  <engine/>\n</>\n<program>\n<p>\${@cfg.title}</p>\n</program>\n`);
    expect(es.map((d) => d.code)).toEqual(["E-DECL-STATE-CHILD"]);
    expect(es[0].message).toContain("`<engine>` in `<cfg>`");
    // s489-parse-c: multiplicity is threaded through markup (parse.scrml Mult), so a file-scope
    // `single` declaration is KNOWN to have one instance, and the message says so (r2 claimed only
    // the marking, "within a declaration marked `single`", while it was not tracked)
    expect(es[0].message).toContain("`<cfg>` is a declaration marked `single`, which has one instance, §66.13.4");
    expect(es[0].message).not.toContain("an `<engine>` element, which is one");
  });
  test("a `:struct` `single` declaration — E-DECL-STATE-CHILD", () => {
    expect(codes(`<cfg:struct single>\n  let <x:int=0/>\n  <engine/>\n</>\n${app}`)).toEqual(["E-DECL-STATE-CHILD"]);
  });
  test("depth 2 — a `:struct` child field of a `single` declaration: E-DECL-STATE-CHILD, never E-COMPONENT-ENGINE-SCOPE", () => {
    const cs = codes(`<cfg title:string="t" single>\n  <sub:struct>\n    let <x:int=0/>\n    <engine/>\n  </>\n</>\n${app}`);
    expect(cs).toContain("E-DECL-STATE-CHILD");
    expect(cs).not.toContain("E-COMPONENT-ENGINE-SCOPE");
  });
  test("a multi-instance declaration (`<cfg title:string=\"t\">`) keeps E-COMPONENT-ENGINE-SCOPE", () => {
    const es = errs(`<cfg title:string="t">\n  <engine/>\n</>\n${app}`);
    expect(es.map((d) => d.code)).toEqual(["E-COMPONENT-ENGINE-SCOPE"]);
    expect(es[0].message).toContain("`<cfg>`");
  });
  test("a multi-instance `:struct` declaration keeps E-COMPONENT-ENGINE-SCOPE", () => {
    expect(codes(`<cfg:struct>\n  let <x:int=0/>\n  <engine/>\n</>\n${app}`)).toEqual(["E-COMPONENT-ENGINE-SCOPE"]);
  });
  test("depth 2 below a multi-instance declaration — a `single` `:struct` child field's body is still inside it: E-COMPONENT-ENGINE-SCOPE", () => {
    const es = errs(`<cfg title:string="t">\n  <sub:struct single>\n    let <x:int=0/>\n    <engine/>\n  </>\n</>\n${app}`);
    const eng = es.filter((d) => d.code === "E-COMPONENT-ENGINE-SCOPE" && d.message.includes("`<engine>`"));
    expect(eng.length).toBe(1);
    expect(es.map((d) => d.code)).not.toContain("E-DECL-STATE-CHILD");
  });
});

describe("item 2 — a worker's `when message(data) { … }` in a `${ … }` at the nested `<program>` body top (§4.12.4)", () => {
  const worker = (hook) => `<program>\n    <program name="w">\n        \${\n            function calc(n: number) -> number { return n * 2; }\n            ${hook}\n        }\n    </>\n    <p>x</p>\n</program>\n`;
  test("the conformance case scope/nested-program-local-beside-parent-cell-neg: no parse error — the one report is the nested-program refusal", () => {
    const src = readFileSync(join(import.meta.dir, "../../../conformance/cases/scope/nested-program-local-beside-parent-cell-neg/case.scrml"), "utf8");
    expect(codes(src)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("the hook after a function item", () => {
    expect(codes(worker("when message(data) { send(calc(data.n)); }"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("the hook after a statement run (the run stops before it)", () => {
    expect(codes(worker("const k = 2;\n            calc(k);\n            when message(data) { send(calc(data.n)); }"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("an annotated binding `when message(data: number)`", () => {
    expect(codes(worker("when message(data: number) { send(calc(data)); }"))).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("the hook's own body is still read: a syntax error there reports", () => {
    expect(codes(worker("when message(data) { send(calc(data.n) }"))).toContain("E-PARSE-EXPECTED");
  });
  test("a missing binding is named", () => {
    const es = errs(worker("when message() { send(1); }"));
    expect(es.find((d) => d.code === "E-PARSE-EXPECTED").message).toContain("when message(data)");
  });
});

// ---- r1 (#2332 S239 review, ~/.cache/scrml/review/s489-2332rev) -------------------------------------
// MED-1 / LOW-1: the hook is read ONLY in a `${ … }` at a NESTED `<program>`'s body top, and only in the
//   `when message (` shape. A top-level program is no worker: `when message(data) { … }` there stays the
//   malformed expression statement it was (§4.12.4: "valid inside worker `<program>` elements");
//   `when message { … }`, the parent-side `when message from <#w> (data)` (§43) and another name after
//   `when` keep the reports they had before the hook reader existed.
// LOW-2 (reverted in r2, PA decision on the r1 review MED-1): r1 read a declaration directly in an
//   `<engine>` element's body as below a `single` owner. The parser does not track multiplicity through
//   markup, so that reset also dropped the §34 / §66.13.4 E-COMPONENT-ENGINE-SCOPE an `<engine>` element
//   inside a multi-instance state-child body or an `<each>` row needs. Back to the 49f577469 behaviour:
//   an `<engine>` element owner is NOT yet treated as single (known-gaps g-boot-single-in-single-s489).
// NIT-1: the multi-instance message quotes that row, not the superseded "A component declaration body
//   contains an `<engine>` element".
const front = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml");
const errCodes = (r) => r.diags.filter((d) => d.severity === "Error").map((d) => d.code);

describe("r1 MED-1 — `when message(data) { … }` in a `${ … }` at the TOP-LEVEL `<program>` body stays refused", () => {
  test("the review's w01: E-STMT-MISSING-SEMICOLON ×2, no core", () => {
    const r = front(`<program>\n\${\n  when message(data) { console.log(data); }\n}\n<p>x</p>\n</program>\n`);
    expect(errCodes(r).filter((c) => c === "E-STMT-MISSING-SEMICOLON").length).toBe(2);
    expect(r.core).toBeFalsy();
  });
});

describe("r1 LOW-1 — in a nested `<program>`'s `${ … }`, only `when message (` is the hook", () => {
  const worker = (hook) => `<program>\n<program name="w">\n\${\n  ${hook}\n}\n</program>\n<p>x</p>\n</program>\n`;
  test("the review's w06 `when message { … }` (no binding): the expression-statement reports, as before", () => {
    expect(codes(worker("when message { send(1); }"))).toEqual(["E-STMT-MISSING-SEMICOLON", "E-STMT-MISSING-SEMICOLON", "E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("the review's w11 `when message from <#w> (data) { … }` (§43, the parent side): as before", () => {
    expect(codes(worker("when message from <#w> (data) { send(data); }"))).toEqual(["E-STMT-MISSING-SEMICOLON", "E-STMT-MISSING-SEMICOLON", "E-PARSE-EXPR", "E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("`when foo(x) {}` — another name after `when` is no hook: as before", () => {
    expect(codes(worker("when foo(x) {}"))).toEqual(["E-STMT-MISSING-SEMICOLON", "E-STMT-MISSING-SEMICOLON", "E-BOOTSTRAP-UNSUPPORTED"]);
  });
});

// s489-parse-c (#2332 r1 review MED-1 root) — the r2 pins below were INTERIM (multiplicity was not
// tracked through markup, so an `<engine>`-element owner could not be read as single without dropping
// the required E-COMPONENT-ENGINE-SCOPE in a1 / a3). Multiplicity is now threaded (parse.scrml `Mult`):
// an `<engine>` element standing in one instance is one (§34 E-COMPONENT-ENGINE-SCOPE: "or an
// `<engine>` element, which is one (§66.13.3)"), so e14 / e01 / e16 are E-DECL-STATE-CHILD; a1 / a3 /
// e32 keep E-COMPONENT-ENGINE-SCOPE; a11 is E-COMPONENT-ENGINE-SCOPE (§66.13.4). Every file stays
// refused. More pins: parse-multiplicity-s489.test.js.
describe("s489-parse-c — an `<engine>` element owner is single where it stands in one instance; every file refused", () => {
  const scope = (r) => {
    expect(errCodes(r)).toContain("E-COMPONENT-ENGINE-SCOPE");
    expect(errCodes(r)).not.toContain("E-DECL-STATE-CHILD");
    expect(r.core).toBeFalsy();
  };
  const one = (r) => {
    expect(errCodes(r)).toContain("E-DECL-STATE-CHILD");
    expect(errCodes(r)).not.toContain("E-COMPONENT-ENGINE-SCOPE");
    expect(r.core).toBeFalsy();
  };
  const inner = `<sub:struct>\n    let <x:int=0/>\n    <engine/>\n  </>`;
  test("the r1 review's a1: an `<engine>` element in a multi-instance component's state-child body (§34, §66.13.4)", () => {
    scope(front(`<program>\n    type Phase:enum = { Idle, Done }\n    <comp:Phase=.Idle>\n        <Idle rule=.Done>\n            <engine name="E">\n                ${inner}\n            </engine>\n        </>\n        <Done rule=.Idle/>\n    </>\n    <p>x</p>\n</program>\n`));
  });
  test("the r1 review's a3: an `<engine>` element in an `<each>` row", () => {
    scope(front(`<program>\n    <items:int=0/>\n    <ul>\n        <each in=@items as it>\n            <engine name="E">\n                ${inner}\n            </engine>\n        </each>\n    </ul>\n</program>\n`));
  });
  test("the r1 review's e32: the star form `<*engine>` is no `<engine>` element", () => {
    scope(front(`<program>\n<*engine>\n  ${inner}\n</>\n<p>x</p>\n</program>\n`));
  });
  test("the review's e14 (in a `<program>`): E-DECL-STATE-CHILD", () => {
    one(front(`<program>\n<engine name="E">\n  ${inner}\n</engine>\n<p>x</p>\n</program>\n`));
  });
  test("the review's e01 (at the file top level): E-DECL-STATE-CHILD", () => {
    one(front(`<engine name="E">\n  ${inner}\n</engine>\n<program>\n<p>x</p>\n</program>\n`));
  });
  test("the review's e16 (a valueless `<sub title:string=\"t\">`): E-DECL-STATE-CHILD", () => {
    one(front(`<program>\n<engine name="E">\n  <sub title:string="t">\n    <engine/>\n  </>\n</engine>\n<p>x</p>\n</program>\n`));
  });
  test("the same declaration in a plain element is its own, multi-instance: E-COMPONENT-ENGINE-SCOPE", () => {
    expect(codes(`<program>\n<div>\n  ${inner}\n</div>\n<p>x</p>\n</program>\n`)).toContain("E-COMPONENT-ENGINE-SCOPE");
  });
  test("the r1 review's a11: a `single` declaration in a multi-instance component's state-child body is inside N instances — E-COMPONENT-ENGINE-SCOPE (§66.13.4), naming `<comp>`", () => {
    const r = front(`<program>\n    type Phase:enum = { Idle, Done }\n    <comp:Phase=.Idle>\n        <Idle rule=.Done>\n            <s:struct single>\n                <engine/>\n            </>\n        </>\n        <Done rule=.Idle/>\n    </>\n    <p>x</p>\n</program>\n`);
    scope(r);
    const d = r.diags.find((x) => x.code === "E-COMPONENT-ENGINE-SCOPE");
    expect(d.message).toContain("`<s>` is within `<comp>`, a declaration not marked `single`");
  });
});

describe("r1 NIT-1 — the multi-instance E-COMPONENT-ENGINE-SCOPE message quotes the current §34 row (Amendment S488)", () => {
  test("it names the `single` / `<engine>` subject and the multi-instance scope; not the superseded wording", () => {
    const m = errs(`<cfg:struct>\n  let <x:int=0/>\n  <engine/>\n</>\n<program>\n<p>x</p>\n</program>\n`).find((d) => d.code === "E-COMPONENT-ENGINE-SCOPE").message;
    expect(m).toContain("A `single` declaration — or an `<engine>` element, which is one (§66.13.3) — appears anywhere within (at any depth of) a multi-instance declaration's body");
    expect(m).toContain("§66.13.4");
    expect(m).not.toContain("holds no `<engine>` element");
  });
});

// s489-parse-e (folded-next "`single={true}` in a declaration opener also gives E-STMT-MISSING-SEMICOLON"):
// a `{…}` value on an attribute that is not an event handler is ONE expression (§5.2.4: "A value that
// parses whole as ONE expression is one expression"; "A trailing `;` after the one expression … does not
// make a second statement"). parseAttrValue read the braces as a statement list (parseBlock), and the one
// expression drew E-STMT-MISSING-SEMICOLON — a second, wrong report beside the value's own refusal, and in
// a declaration opener one that hid analyze's ("`single` is a bare modifier and takes no value"). The `;`
// after that ONE expression is not owed (dropSemiAt); one owed inside it (a nested function body), or in
// an event handler's statement list, still is. Every case stays refused.
describe("s489-parse-e: a non-handler `{expr}` value owes no `;` (§5.2.4)", () => {
  const semis = (src) => codes(src).filter((c) => c === "E-STMT-MISSING-SEMICOLON").length;
  const app = (b) => `<program>\n${b}\n<p>x</p>\n</program>\n`;
  test("`<cfg:struct single={true}>`: one report — analyze's valued-`single` refusal", () => {
    const es = errs(app(`<cfg:struct single={true}>\n  <x:int=1/>\n</>`));
    expect(es.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(es[0].message).toContain("`single` is a bare modifier and takes no value (§66.13.3)");
  });
  test("`<cfg:struct single={true}>` holding an `<engine/>`: the scope report, which says why `single={…}` marks nothing, and analyze's valued-`single` refusal", () => {
    const es = errs(app(`<cfg:struct single={true}>\n  <engine/>\n</>`));
    // s489-analyze-g (#2364): the scope report lands inside `<cfg>`, which no longer drops analyze's refusal of the
    // valued word itself (valuedSingleDiags: an error on the word's own span is still debris, Rule C)
    expect(es.map((d) => d.code)).toEqual(["E-COMPONENT-ENGINE-SCOPE", "E-BOOTSTRAP-UNSUPPORTED"]);
    expect(es[0].message).toContain("(its `single=…` marks nothing: the modifier takes no value)");
    expect(es[1].message).toContain("`single` is a bare modifier and takes no value (§66.13.3)");
  });
  test("`title={true}` / `{x}` / `{ f() }` / `{true;}` on an element: only the bootstrap's `{…}` refusal", () => {
    for (const v of ["{true}", "{x}", "{ f() }", "{true;}", "{ @n + 1 }"]) {
      const cs = codes(app(`<p title=${v}>x</p>`));
      expect(semis(app(`<p title=${v}>x</p>`))).toBe(0);
      expect(cs).toContain("E-BOOTSTRAP-UNSUPPORTED");
    }
  });
  test("a declaration's braced own value: only E-DECL-OPENER-EXPR-UNPARENTHESIZED", () => {
    expect(codes(app(`<v:int={1}/>`))).toEqual(["E-DECL-OPENER-EXPR-UNPARENTHESIZED"]);
  });
  test("a `;` owed INSIDE the one expression is still reported", () => {
    const src = app(`<p title={ (() => { f() })() }>x</p>`);
    expect(semis(src)).toBe(1);
    const d = errs(src).find((x) => x.code === "E-STMT-MISSING-SEMICOLON");
    expect(src.slice(d.span.start - 3, d.span.start)).toBe("f()");
  });
  test("an event handler's `{ … }` is a statement list: its last statement still owes `;`", () => {
    expect(semis(app(`<button onclick={ f() }>x</button>`))).toBe(1);
  });
  test("two statements stay E-ATTR-MULTI-STATEMENT", () => {
    expect(codes(app(`<p title={f(); 1}>x</p>`))).toContain("E-ATTR-MULTI-STATEMENT");
  });
});

// s489-parse-e-r1 (#2359 r1 S239): the drop's position, and what it must leave.
// MED-1 — the `;` the statement-list reading owes after the ONE expression is reported at the end of the
//    expression's last token (missingSemi). The drop compared it with the expression node's span end, and a
//    parenthesised expression's node is the inner one (parenMark), which ends before the `)` — so
//    `single={(true)}` kept the bogus report and hid analyze's. Now the drop takes the last token's end
//    (oneExprOf `end`).
// LOW-1 — a `;` owed inside the expression, the value's last token followed by a `;`, keeps its report
//    (reviewer mutant R04: "drop the last diagnostic").
// LOW-2 — only E-STMT-MISSING-SEMICOLON is dropped: another report starting at the same offset stays
//    (reviewer mutant R13: "drop any code there").
// NIT-1 — not `effect=`: on an engine opener / state-child its value is a logic block, a statement list
//    (§5.2.4: "An `effect=` value on an engine opener or an engine state-child (§51.0.H) is a logic-context
//    block"), whose last statement owes its `;`.
describe("s489-parse-e-r1: the one-expression `;` drop (#2359 MED-1, LOW-1, LOW-2, NIT-1)", () => {
  const semis = (src) => codes(src).filter((c) => c === "E-STMT-MISSING-SEMICOLON").length;
  const app = (b) => `<program>\nfunction f() -> int { return 1; }\n${b}\n<p>x</p>\n</program>\n`;
  test("MED-1: `<cfg:struct single={(true)}>` — one report, analyze's valued-`single` refusal", () => {
    const es = errs(app(`<cfg:struct single={(true)}>\n  <x:int=0/>\n</>`));
    expect(es.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(es[0].message).toContain("`single` is a bare modifier and takes no value (§66.13.3)");
  });
  test("MED-1: the reviewer's parenthesised values — `(f())`, `(1 + 2)`, `({a: 1})`, nested: only the bootstrap's `{…}` refusal", () => {
    for (const v of ["{ (f()) }", "{ (1 + 2) }", "{ ({a: 1}) }", "{(true)}", "{ ((f())) }", "{ (f()); }", "{ (f()) + (1) }"]) {
      const src = app(`<div title=${v}>x</div>`);
      expect([v, semis(src)]).toEqual([v, 0]);
      expect(codes(src)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    }
  });
  test("LOW-1 (reviewer repro testgap-R04): the `;`s owed inside an IIFE are kept, the value's own trailing `;` notwithstanding", () => {
    const src = app(`<div title={ (() => { const a = 1\n return a })(); }>x</div>`);
    const ss = errs(src).filter((d) => d.code === "E-STMT-MISSING-SEMICOLON");
    expect(ss.map((d) => src.slice(d.span.start - 1, d.span.start))).toEqual(["1", "a"]);
  });
  test("LOW-2: a parse error at the same offset as the dropped `;` stays (`{ f() +;}`: the operand-less `+`)", () => {
    const src = app(`<div title={ f() +;}>x</div>`);
    const pe = errs(src).filter((d) => d.code === "E-PARSE-EXPR");
    expect(pe.length).toBe(1);
    expect(src.slice(pe[0].span.start - 1, pe[0].span.start + 1)).toBe("+;");
    expect(semis(src)).toBe(0);
  });
  test("NIT-1: an engine's `effect={ f() }` keeps the `;` its statement list owes; `effect={ f(); }` owes none", () => {
    // s489-parse-e-r2 (#2359 r1 LOW-3): on the `<engine>` opener — on a `<div>` `effect=` is a plain
    // attribute (the r2 section below)
    const eng = (v) => app(`<engine for=Phase effect=${v}>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</engine>`).replace("function f()", "type Phase:enum = { Idle, Done }\nfunction f()");
    expect(semis(eng(`{ f() }`))).toBe(1);
    expect(semis(eng(`{(true)}`))).toBe(1);
    expect(semis(eng(`{ f(); }`))).toBe(0);
    // another attribute's one expression still owes none
    expect(semis(app(`<div effects={ f() }>x</div>`))).toBe(0);
  });
});

// s489-parse-e-r2 (#2359 r1 S239 LOW-1, LOW-3).
// LOW-1 — r1 called reviewer mutant R13 ("drop any code at the expression's end") equivalent. It is not:
//    expectP reports WITHOUT consuming, so `title={a?.}` reports E-PARSE-EXPECTED at the `}`, whose start is
//    the `.`'s end — the drop's offset. Pinned (reviewer repro low-r13-witness-optchain): that report stays.
// LOW-3 — NIT-1 (r1) kept the `;` for every `effect=`. §5.2.4: "An `effect=` value on an engine opener or an
//    engine state-child (§51.0.H) is a logic-context block and is not judged either; `effect=` on any other
//    element is a plain attribute and is." So `<div effect={ f() }>` carried a `;` report beside analyze's
//    one-expression refusal (reviewer repro low-effect-div-contradiction). The parser now drops it once the
//    opener is classified (parseOpenerB, effectSemis) unless the opener is the `<engine>` element, a
//    declaration, or stands where a state-child stands (a declaration body's child; directly in an
//    `<engine>` element's body).
describe("s489-parse-e-r2: R13's witness; `effect=` is a statement list only where an engine's is (#2359 r1 LOW-1, LOW-3)", () => {
  const semis = (src) => codes(src).filter((c) => c === "E-STMT-MISSING-SEMICOLON").length;
  const app = (b) => `<program>\ntype Phase:enum = { Idle, Done }\nfunction f() -> int { return 1; }\n${b}\n<p>x</p>\n</program>\n`;
  const expectedAtClose = (src) => {
    const pe = errs(src).filter((d) => d.code === "E-PARSE-EXPECTED");
    expect(pe.length).toBe(1);
    expect(src.slice(pe[0].span.start - 1, pe[0].span.start + 1)).toBe(".}");
  };
  test("LOW-1 (R13 witness): `title={a?.}` keeps E-PARSE-EXPECTED at the `}` — the drop's own offset", () => {
    const src = app(`<div title={a?.}>x</div>`);
    expectedAtClose(src);
    expect(semis(src)).toBe(0);
  });
  test("LOW-1 (R13 witness): `single={a?.}` in a declaration opener keeps it too", () => {
    expectedAtClose(app(`<cfg:struct single={a?.}>\n<x:int=0/>\n</>`));
  });
  test("LOW-1: and on a plain `effect={a?.}`, whose `;` is dropped once the opener is classified", () => {
    expectedAtClose(app(`<div effect={a?.}>x</div>`));
  });
  test("LOW-3 (reviewer repro): `<div effect={ f() }>` — one report, the `{…}` refusal", () => {
    const es = errs(app(`<div effect={ f() }>x</div>`));
    expect(es.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(es[0].message).toContain("`effect={…}` on `<div>`");
    for (const v of [`{(true)}`, `{ f(); }`, `{ (f()) + (1) }`]) expect([v, codes(app(`<div effect=${v}>x</div>`))]).toEqual([v, ["E-BOOTSTRAP-UNSUPPORTED"]]);
  });
  test("LOW-3: an element nested below an `<engine>` element's child, an instance use and a markup value: plain", () => {
    expect(semis(app(`<engine for=Phase>\n<div><span effect={ f() }>a</span></div>\n</engine>`))).toBe(0);
    expect(semis(app(`<card label:string="a">\n</>\n<card effect={ f() }/>`))).toBe(0);
    expect(semis(app(`\${\n const m = <span effect={ f() }>q</span>;\n}`))).toBe(0);
    // the star form `<*engine …>` is an instance reference, no `<engine>` element (r1 review e32)
    expect(semis(app(`<*engine effect={ f() }/>`))).toBe(0);
  });
  test("LOW-3: a `;` owed INSIDE a plain `effect=`'s one expression is still reported", () => {
    const src = app(`<div effect={ (() => { const a = 1\n return a })() }>x</div>`);
    const ss = errs(src).filter((d) => d.code === "E-STMT-MISSING-SEMICOLON");
    expect(ss.map((d) => src.slice(d.span.start - 1, d.span.start))).toEqual(["1", "a"]);
  });
  test("LOW-3: the engine opener (`<engine>`, `<Engine>`, §24.4) keeps its statement list's `;`", () => {
    expect(semis(app(`<engine for=Phase effect={ f() }>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</engine>`))).toBe(1);
    expect(semis(app(`<Engine for=Phase effect={ f() }>\n<Idle rule=.Done/>\n</Engine>`))).toBe(1);
  });
  test("LOW-3: an engine state-child keeps it — directly in an `<engine>` element's body, or a declaration's state-child", () => {
    expect(semis(app(`<engine for=Phase>\n<Idle effect={ f() } rule=.Done/>\n<Done rule=.Idle/>\n</engine>`))).toBe(1);
    expect(semis(app(`<div><engine for=Phase>\n<Idle effect={ f() } rule=.Done/>\n</engine></div>`))).toBe(1);
    expect(semis(app(`<cm:Phase=.Idle>\n<Idle effect={ f() } rule=.Done/>\n<Done rule=.Idle/>\n</>`))).toBe(1);
  });
  test("LOW-3: a declaration opener keeps it (a §66 field carries the transition graph) — top level or a child field", () => {
    expect(semis(app(`<cm:Phase=.Idle effect={ f() }>\n<Idle rule=.Done/>\n<Done rule=.Idle/>\n</>`))).toBe(1);
    expect(semis(app(`<card label:string="a" effect={ f() }/>`))).toBe(1);
    expect(semis(app(`<cfg:struct>\n<x:int=0 effect={ f() }/>\n</>`))).toBe(1);
  });
});
