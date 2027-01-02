// parse-refusal-hygiene-s490.test.js — lane s490-parse-hygiene: a construct the bootstrap refuses by name is
// CONSUMED WHOLE, so no later report is a cascade of the refusal (g-boot-refusal-leaves-cascade-s489,
// g-boot-parse-error-inside-refused-span-s489, g-boot-generator-function-head-s489), and an `<md>` body is read
// as raw text (§67.2).
//
// Governing text. §62.2 D30 (S473): "an unexpected parse-phase error is not UNSUPPORTED" — a cascade a refusal
// leaves behind grades the case FAIL. Every named refusal promises the construct is "refused here by name rather
// than misread". §67.2: "After the `<md>` opener's `>`, the block splitter SHALL scan the body as one text run
// with exactly two exits: `${` … and the closing tag `</md>`. No other sequence is active"; "The closing tag is
// `</md>` (ASCII case-insensitive, as §4.17)"; "End of file before `</md>` is `E-CTX-001` against the opener".
// §37: a `server function*` is an SSE generator — scrml the bootstrap does not build (nor any `function*`).
// §14.4.0: an enum's `transitions { … }` block. §53.15.1: an enum-subset refinement `Role oneOf([…])`. §15.10:
// `props-attr ::= 'props' '=' '{' prop-decl (',' prop-decl)* '}'` — a type record, never an expression.
// §21.2 Form 2: a component written as a constant `const Name = <…>`.
//
// THE GUARD (the lane's): a refusal never hides a real independent error OUTSIDE the refused span — the skip
// ends exactly at the construct's close; anything after it is still parsed and reported. If the close cannot
// be found, the construct is refused to the end of its enclosing block and the refusal stands (fail closed).
// Every GUARD test puts a real error right after the construct and asserts it is still reported — on base
// (origin/main 861d30b0a) several of those were HIDDEN: the named-refusal table (refusals.scrml) fired on the
// misread construct's cascade and dropped every cascade-code error in the file with it.
//
// Red on base: every describe below (base reports the cascades this lane removes; see each).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const UNS = "E-BOOTSTRAP-UNSUPPORTED";
const errs = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.filter((d) => d.severity === "Error");
const shown = (src) => errs(src).map((d) => d.code + "@" + src.slice(d.span.start, d.span.end));
const P = (body) => `<program>\n${body}\n</program>\n`;
const L = (body) => P(`\${\n${body}\n}\n<p>x</p>`);
const ROLE = "type Role:enum = { Admin, Editor, Viewer }\n";
const NOT_FOUND = "its close was not found";
// r6 — a generator whose head the function-head reader does not read: its extent read by the head's brackets
const READ = "its extent is read by the head's brackets: the refusal runs through the body written after it";
// r6 — a generator whose head the reader reads and whose body closes: the message carries no note at all
const PROVEN = /so the whole declaration is refused and its body is not read$/;

// ---- item 1: one mechanism (parse.scrml refusedEnd / refuseWhole) ----------------------------------
// Red on base: the refusal named a HEAD (`transitions {`, `const`, the `<` of a lifted element, a parameter
// token) and the rest of the construct was misread — a stray `}`, an EOF cascade, an unclosed element.
describe("item 1 — an enum's `transitions { … }` block (§14.4.0) is refused once, over the whole block", () => {
  const BLOCK = "transitions { .Idle => .Done }";
  test("refused once over the block; the enum's own `}` closes the enum", () => {
    expect(shown(P(`type Ph:enum = { Idle Done ${BLOCK} }\n<p>x</p>`))).toEqual([UNS + "@" + BLOCK]);
  });
  test("a variant after the block is read (no report); a malformed one keeps its report", () => {
    expect(shown(P(`type Ph:enum = { Idle ${BLOCK} Done }\n<p>x</p>`))).toEqual([UNS + "@" + BLOCK]);
    expect(shown(P(`type Ph:enum = { Idle ${BLOCK} done }\n<p>x</p>`))).toEqual([UNS + "@" + BLOCK, "E-ENUM-VARIANT-CASE@done"]);
  });
  test("braces nested in the block are the block's", () => {
    const b = "transitions { .Idle => .Done { a } }";
    expect(shown(P(`type Ph:enum = { Idle Done ${b} }\n<p>x</p>`))).toEqual([UNS + "@" + b]);
  });
  test("GUARD: a real error after the enum is still reported (on base the table's re-label dropped it)", () => {
    expect(shown(P(`type Ph:enum = { Idle Done ${BLOCK} }\n<p>\${undeclaredA}</p>`))).toEqual([UNS + "@" + BLOCK, "E-SCOPE-001@undeclaredA"]);
  });
  test("FAIL CLOSED: a block whose close is not found is refused to the end of the enclosing block, and the file fails", () => {
    const es = errs(P("type Ph:enum = { Idle Done transitions { .Idle => .Done \n<p>x</p>"));
    expect(es.length).toBeGreaterThan(1);
    expect(es.some((d) => d.code === UNS && d.message.includes(NOT_FOUND))).toBe(true);
  });
  test("a stray `)` inside the block is the block's own malformed text: the block's `}` still closes it", () => {
    const b = "transitions { .Idle => .Done ) }";
    expect(shown(P(`type Ph:enum = { Idle Done ${b} }\n<p>\${undeclaredS}</p>`))).toEqual([UNS + "@" + b, "E-SCOPE-001@undeclaredS"]);
  });
  test("`transitions` as a struct FIELD name is untouched", () => {
    expect(shown(P("type S:struct = { transitions: int }\n<p>x</p>"))).toEqual([]);
  });
});

describe("item 2 — a generator `function*` (§37) is refused once, the whole declaration consumed", () => {
  const GEN = "`function* (a generator function)` (§37) is not in the bootstrap yet";
  const one = (src, text) => {
    const es = errs(src);
    expect(es.map((d) => d.code + "@" + src.slice(d.span.start, d.span.end))).toEqual([UNS + "@" + text]);
    expect(es[0].message).toContain(GEN);
  };
  test("no E-PARSE-FN at the `*`, no untyped-parameter report on the name, no per-`yield` refusal", () => {
    one(L("function* gen() { yield 1; }"), "function* gen() { yield 1; }");
    one(L("function *gen() { yield 1; }"), "function *gen() { yield 1; }");
    one(L("fn* gen() { yield 1; }"), "fn* gen() { yield 1; }");
    one(L("export function* gen() { yield 1; }"), "export function* gen() { yield 1; }");
    one(L("server function* gen() { yield 1; }"), "server function* gen() { yield 1; }");
    one(L("function* gen(n: int) -> int { if (true) { yield n; } }"), "function* gen(n: int) -> int { if (true) { yield n; } }");
  });
  test("a body's own parse error is inside the refused span (the body is not read)", () => {
    one(L("function* gen() { const y = ; }"), "function* gen() { const y = ; }");
  });
  test("GUARD: what follows the body is read — the next item, the same line, a nested generator's next statement", () => {
    expect(shown(L("function* gen() { yield 1; }\nfunction ok() -> int { return undeclaredC; }"))).toEqual([UNS + "@function* gen() { yield 1; }", "E-SCOPE-001@undeclaredC"]);
    expect(shown(L("function* gen() { yield 1; } function ok() -> int { return undeclaredD; }"))).toEqual([UNS + "@function* gen() { yield 1; }", "E-SCOPE-001@undeclaredD"]);
    expect(shown(L("function outer() {\n  function* inner() { yield 1; }\n  const x: int = \"s\";\n}"))).toEqual([UNS + "@function* inner() { yield 1; }", "E-TYPE-031@\"s\""]);
  });
  test("a body's malformed brackets are inside the span: its `}` closes over an open `(`, a stray `)` is read past", () => {
    const a = shown(L("function* gen() { yield (1; }\nfunction g() -> int { return undeclaredO; }"));
    expect(a).toContain(UNS + "@function* gen() { yield (1; }");
    expect(a).toContain("E-SCOPE-001@undeclaredO");
    const b = shown(L("function* gen() { yield 1); }\nfunction g() -> int { return undeclaredR; }"));
    expect(b).toContain(UNS + "@function* gen() { yield 1); }");
    expect(b).toContain("E-SCOPE-001@undeclaredR");
  });
  test("FAIL CLOSED: a head with no body (`function* gen();`) is refused up to its `;`, and the next item is read", () => {
    expect(shown(L("function* gen();\nfunction ok() -> int { return undeclaredE; }"))).toEqual([UNS + "@function* gen()", "E-SCOPE-001@undeclaredE"]);
    expect(errs(L("function* gen();")).some((d) => d.message.includes(NOT_FOUND))).toBe(true);
  });
});

describe("item 1 — an enum-subset refinement on a parameter (§53.15.1) is refused once over the refined type", () => {
  const fnOf = (params, rest = "{ }") => P(`${ROLE}\${\nfunction promote(${params}) ${rest}\n}\n<p>x</p>`);
  test("one report over `Role oneOf([…])`; the list's `)` closes the parameter list", () => {
    expect(shown(fnOf("r: Role oneOf([.Admin, .Editor])"))).toEqual([UNS + "@Role oneOf([.Admin, .Editor])"]);
    expect(shown(fnOf("r: Role notIn([.Admin])"))).toEqual([UNS + "@Role notIn([.Admin])"]);
  });
  test("GUARD: the next parameter is read — a typed one cleanly, an untyped one keeps E-PARAM-TYPE-REQUIRED; the body is read", () => {
    expect(shown(fnOf("r: Role oneOf([.Admin]), n: int", "-> int { return n; }"))).toEqual([UNS + "@Role oneOf([.Admin])"]);
    expect(shown(fnOf("r: Role notIn([.Admin]), m"))).toEqual([UNS + "@Role notIn([.Admin])", "E-PARAM-TYPE-REQUIRED@m"]);
    expect(shown(fnOf("r: Role oneOf([.Admin])", "-> int { return undeclaredF; }"))).toEqual([UNS + "@Role oneOf([.Admin])", "E-SCOPE-001@undeclaredF"]);
  });
  test("FAIL CLOSED: a `)` while the `[` is still open may be the parameter list's — refused up to it, not taken", () => {
    const es = errs(fnOf("r: Role oneOf([.Admin"));
    const src = fnOf("r: Role oneOf([.Admin");
    expect(es[0].code + "@" + src.slice(es[0].span.start, es[0].span.end)).toBe(UNS + "@Role oneOf([.Admin");
    expect(es[0].message).toContain(NOT_FOUND);
  });
  test("a parameter NAMED `oneOf`, and `oneOf` with no `(`, keep their readings", () => {
    expect(shown(P("${\nfunction f(a: int, oneOf: int) -> int { return a + oneOf; }\n}\n<p>x</p>"))).toEqual([]);
    expect(shown(fnOf("r: Role oneOf"))).toEqual(["E-PARAM-TYPE-REQUIRED@oneOf"]);
  });
});

describe("item 1 — a component written as a constant (§21.2 Form 2) is refused once, through its statement end", () => {
  const CC = "a component written as a constant";
  test("the one-line `${ export const C = <div props={…}>…</div> }`: no end-of-file cascade (the `}` is the block's)", () => {
    const src = "${ export const Helper = <div props={ label: string }>${label}</div> }\n";
    const es = errs(src).filter((d) => d.code !== "E-PROGRAM-MISSING");
    expect(es.map((d) => d.code)).toEqual([UNS]);
    expect(es[0].message).toContain(CC);
    expect(src.slice(es[0].span.start, es[0].span.end)).toBe("const Helper = <div props={ label: string }>${label}</div>");
  });
  test("GUARD: a statement after the `;` on the same line, after a multi-line value, and on the next line is read", () => {
    expect(shown(P("${\n    const Card = <div>x</div>; const bad: int = \"s\";\n}\n<p>x</p>"))).toEqual([UNS + "@const Card = <div>x</div>;", "E-TYPE-031@\"s\""]);
    expect(shown(P("${\n    const Card = <div class=\"c\">\n      <span>x</span>\n    </div>\n    const bad2: int = \"s\";\n}\n<p>x</p>"))).toEqual([UNS + "@const Card = <div class=\"c\">\n      <span>x</span>\n    </div>", "E-TYPE-031@\"s\""]);
    expect(shown(P("${\n    const Card = <div>x</div>\n    function g() -> int { return undeclaredG; }\n}\n<p>x</p>"))).toEqual([UNS + "@const Card = <div>x</div>", "E-SCOPE-001@undeclaredG"]);
    expect(shown(P("${\n    const <dd> = 1 + 2; const bad4: int = \"s\";\n}\n<p>x</p>"))).toEqual([UNS + "@const <dd> = 1 + 2;", "E-TYPE-031@\"s\""]);
  });
});

describe("item 1 — a lifted ELEMENT (`lift <p>…</p>`) is one markup token, refused once over the element", () => {
  const VIEW = "type V:enum = { A, B }\nlet <v:V=.A/>\n";
  test("the example-21 shape: one refusal per lifted element, no arm-separator / unclosed cascade", () => {
    const src = P(`${VIEW}<div>\n\${ match @v {\n .A :> { lift <p>a</p>; },\n .B :> { lift <p>b</p>; }\n} }\n</div>`);
    expect(shown(src)).toEqual([UNS + "@<p>a</p>", UNS + "@<p>b</p>"]);
  });
  test("GUARD: an error after the match is still reported", () => {
    const src = P(`${VIEW}<div>\${ match @v { .A :> { lift <p>a</p>; }, .B :> { lift <p>b</p>; } } } \${undeclaredI}</div>`);
    expect(shown(src)).toEqual([UNS + "@<p>a</p>", UNS + "@<p>b</p>", "E-SCOPE-001@undeclaredI"]);
  });
  test("a lifted element is never the arm's markup VALUE (not newly accepted); a markup arm keeps its own code", () => {
    const src = P(`${VIEW}<div>\${ match @v { .A :> { lift <p>a</p> }, .B :> <p>b</p> } }</div>`);
    expect(shown(src)).toEqual([UNS + "@<p>a</p>", "E-MATCH-ARM-MARKUP-IN-VALUE@<p>b</p>"]);
  });
  test("an element that does not close by its own name, and a legacy cell read, keep the code reading (still refused)", () => {
    // GUARD: read as one token, the never-closed `<p>` ran to the `</div>` and swallowed the slot's
    // `}` — the error after the `</div>` was lost
    expect(shown(P("<div>\n${ lift <p>a; }\n</div>\n<p>${undeclaredM}</p>"))).toContain("E-SCOPE-001@undeclaredM");
    expect(errs(P("let <n:int=1/>\n<div>${ lift <n>; }</div>")).length).toBeGreaterThan(0);
  });
});

describe("item 1 — a `props={ … }` block (§15.10) is refused once over the attribute, its record unread", () => {
  test("one report; no E-STMT-MISSING-SEMICOLON / E-PARSE-EXPR inside it", () => {
    expect(shown(P("<div props={ label: string }>static</div>"))).toEqual([UNS + "@props={ label: string }"]);
    expect(shown(P("<div props={ a: string, b?: int }>s</div>"))).toEqual([UNS + "@props={ a: string, b?: int }"]);
  });
  test("GUARD: the element's body is read", () => {
    expect(shown(P("<div props={ label: string }>${undeclaredJ}</div>"))).toEqual([UNS + "@props={ label: string }", "E-SCOPE-001@undeclaredJ"]);
  });
  test("a `props={…}` that is ONE expression keeps its reading (analyze's `{…}`-value refusal); another attribute is untouched", () => {
    const es = errs(P("let <x:int=1/>\n<div props={@x}>s</div>"));
    expect(es.map((d) => d.code)).toEqual([UNS]);
    expect(es[0].message).toContain("a `{…}` value on an attribute that is not an event handler");
    expect(errs(P("<div title={ label: string }>s</div>")).map((d) => d.code)).toContain("E-PARSE-EXPR");
  });
  test("an EMPTY `props={}` holds no record to misread: it keeps its reading — an undeclared component keeps E-COMPONENT-035", () => {
    expect(shown(P("<Card props={}>\n<div>x</div>\n</Card>"))).toEqual(["E-COMPONENT-035@<Card props={}>\n<div>x</div>\n</Card>"]);
  });
});

// ---- item 3: the `<md>` body is raw text (§67.2) ------------------------------------------------------
describe("item 3 — an `<md>` body is one raw text run to its `</md>`; the element is refused once", () => {
  const MD = "`<md>` is a scrml structural element (§67 markdown)";
  const oneMd = (src) => {
    const es = errs(src);
    expect(es.map((d) => d.code)).toEqual([UNS]);
    expect(es[0].message).toContain(MD);
  };
  test("a backtick, a `${`, a `:`, a `}`, a tag and a closer in the body are markdown text", () => {
    oneMd(P("<div>\n    <md>\n        ## Title\n\n        Some `code` and ${x} and </div> text: here }\n    </md>\n</div>"));
    oneMd(P("<div>\n    <md>\n        Run `echo ${` to see it.\n    </md>\n</div>"));
    oneMd(P("<div>\n    <md>\n        A `${\"}` shows a quote.\n\n        A later } closes nothing.\n    </md>\n</div>"));
    oneMd(P("<div id=\"w\">\n    <md>\n        Set it with `${DIR}`:\n\n        ```sh\n        export TMP=${HOME:-/tmp}\n        ```\n    </md>\n</div>"));
  });
  test("the closer is ASCII case-insensitive (`</MD>`); an `<md>` with attributes, self-closing, at the program top", () => {
    oneMd(P("<div>\n    <md>\n        hi\n    </MD>\n</div>"));
    oneMd(P("<div><md class=\"prose\">**b**</md></div>"));
    oneMd(P("<div><md/></div>"));
    oneMd(P("<md>\n# T\n</md>"));
  });
  test("GUARD: what follows `</md>` is read", () => {
    const src = P("<div>\n    <md>\n        A `${` here\n    </md>\n    <p>${undeclaredK}</p>\n</div>");
    expect(shown(src)).toEqual([UNS + "@<md>\n        A `${` here\n    </md>", "E-SCOPE-001@undeclaredK"]);
  });
  test("FAIL CLOSED: an `<md>` never closed is E-CTX-001 against the opener (§67.2), its body to the end of the file", () => {
    const es = errs(P("<div>\n    <md>\n        hi ${\n</div>"));
    expect(es.map((d) => d.code)).toContain("E-CTX-001");
    expect(es.map((d) => d.code)).toContain(UNS);
  });
  test("`<Md>`'s body is not read raw (an uppercase-first name is a component name, as `<Pre>` is not raw content)", () => {
    // its body is markup: an unclosed `<p>` in it is a parse error (in an `<md>` body it is text)
    expect(errs(P("<Md><p>x</Md>")).some((d) => d.code.startsWith("E-PARSE-"))).toBe(true);
    expect(errs(P("<md><p>x</md>")).some((d) => d.code.startsWith("E-PARSE-"))).toBe(false);
  });
});

// ---- r1 (#2423 review FIX-ROUND) ----------------------------------------------------------------------
// The S489 lesson, closed as a class: a skip never claims a token it cannot prove belongs to the
// construct. Where the structure is known it is read by structure; where it is not, the refusal fails
// closed ("its close was not found") at the last token proven to belong, and what follows is read.
describe("r1 MED-1 — a generator's head is read by its structure; a head with no body takes nothing after it", () => {
  const GEN = "`function* (a generator function)` (§37) is not in the bootstrap yet";
  test("a bodiless head followed by the next item / statement: refused over the head (not found), the next one is read", () => {
    // red on the PR head: the refusal ran to the next construct's `}` and its error was swallowed
    const a1 = L("function* g()\nfunction ok() -> int { return undeclaredQ; }");
    expect(shown(a1)).toEqual([UNS + "@function* g()", "E-SCOPE-001@undeclaredQ"]);
    const es = errs(a1);
    expect(es[0].message).toContain(GEN);
    expect(es[0].message).toContain(NOT_FOUND);
    expect(shown(L("function outer() {\n  function* g()\n  if (true) { const bad: int = \"s\"; }\n}"))).toEqual([UNS + "@function* g()", "E-TYPE-031@\"s\""]);
    expect(shown(L("function* g() -> int\nfunction ok() -> int { return undeclaredQ; }"))).toEqual([UNS + "@function* g() -> int", "E-SCOPE-001@undeclaredQ"]);
    expect(shown(L("function* g()\nconst bad: int = \"s\";"))).toEqual([UNS + "@function* g()", "E-TYPE-031@\"s\""]);
  });
  test("the head's own parts are the generator's: `!` error type, `->` return type, a `{ name: T }` record type, a default", () => {
    const whole = (decl) => expect(shown(L(decl + "\nfunction ok() -> int { return undeclaredQ; }"))).toEqual([UNS + "@" + decl, "E-SCOPE-001@undeclaredQ"]);
    whole("function* g() -> {a: int} { yield 1; }");
    whole("function* g()! E { yield 1; }");
    whole("function* g()! -> E { yield 1; }");
    whole("function* g(a: int = {x: 1}.x) { yield a; }");
    whole("function* g() -> int { yield 1; }");
    // a `server function*`'s author route (§37.3) is part of its head
    whole("server function* g() route=\"/events/stream\" { yield 1; }");
    // no type written: the `{` after `->` is the body (read as parseFnDecl reads a missing type)
    whole("function* g() -> { yield 1; }");
  });
  test("FAIL CLOSED: a `)` while a `[` is still open in the parameter list may not be the list's — the head is refused up to it, not found", () => {
    // (no `yield` in the body: the named-refusal table's `yield` row would re-label the file, refusals.scrml)
    const src = L("function* g(a: int[) { }");
    const es = errs(src);
    expect(src.slice(es[0].span.start, es[0].span.end)).toBe("function* g(a: int[");
    expect(es[0].message).toContain(NOT_FOUND);
  });
});

describe("r1 MED-1 audit — an enum-subset refinement's extent is its call: one argument and its `)`", () => {
  // (the sources below lack the call's `)`, so the lexer's region for the `${ … }` is unbalanced too: its
  // trailing reports are the file's own, as on origin/main — the pins are on the refusal and the parameters)
  const raw = (head) => P(`${ROLE}\${\nfunction promote(${head} { }\n}\n<p>x</p>`);
  test("a `,` at the call's depth is the PARAMETER LIST's: the refinement stops before it (not found), the next parameter is read", () => {
    // red on the PR head: `oneOf([.Admin], n: int)` took `, n: int)` — the list's own `)` — into the refusal,
    // and `{ }` was then read as parameters (E-BOOTSTRAP-UNSUPPORTED at `{`, E-PARAM-TYPE-REQUIRED, …)
    const src = raw("r: Role oneOf([.Admin], n: int)");
    const es = errs(src);
    expect(src.slice(es[0].span.start, es[0].span.end)).toBe("Role oneOf([.Admin]");
    expect(es[0].message).toContain(NOT_FOUND);
    expect(es.filter((d) => d.code === UNS).length).toBe(1);
    expect(es.map((d) => d.code)).not.toContain("E-PARAM-TYPE-REQUIRED");
    expect(es.map((d) => d.code)).not.toContain("E-BOOTSTRAP-REDECLARE");
  });
  test("a `,` before anything but a name is the call's own text: `oneOf(.A, .B)` is refused whole, once", () => {
    expect(shown(P(`${ROLE}\${\nfunction promote(r: Role oneOf(.Admin, .Editor)) -> int { return undeclaredQ; }\n}\n<p>x</p>`))).toEqual([UNS + "@Role oneOf(.Admin, .Editor)", "E-SCOPE-001@undeclaredQ"]);
  });
  test("a body `{` at the call's depth is not the refinement's", () => {
    // red on the PR head: the refusal ran through the body's `}` and on to the end of the block
    const src = raw("r: Role oneOf([.Admin]");
    const es = errs(src);
    expect(src.slice(es[0].span.start, es[0].span.end)).toBe("Role oneOf([.Admin]");
    expect(es[0].message).toContain(NOT_FOUND);
  });
});

describe("r1 LOW-1 — an `<md>` body honours §67.2's two exits: a `${` slot is taken whole, then `</md>`", () => {
  test("a `</md>` inside a slot's string or template does not close the body", () => {
    expect(shown(P("<div><md>a ${ \"</md>\" } b</md></div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>a ${ \"</md>\" } b</md>", "E-SCOPE-001@undeclaredQ"]);
    expect(shown(P("<div><md>a ${ `</md>` } b</md></div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>a ${ `</md>` } b</md>", "E-SCOPE-001@undeclaredQ"]);
  });
  test("only a slot's string / template text holds a `</md>` back: one in a comment closes, and so does one in a slot whose read stops short of its `}`", () => {
    // §67.2: a `${` "with no balanced closing `}` before `</md>`" — the closer wins, "a literal `</md>` cannot
    // appear in an `<md>` body"; the string / template exception is origin/main's reading (#2423 review LOW-1)
    const mdSpan = (src) => {
      const d = errs(src).find((x) => x.code === UNS && src.startsWith("<md>", x.span.start));
      return src.slice(d.span.start, d.span.end);
    };
    expect(mdSpan(P("<div><md>${ x // </md>\n } c</md></div>"))).toBe("<md>${ x // </md>");
    expect(mdSpan(P("<div><md>a ${ \"</md>\" ] } c</md></div>"))).toBe("<md>a ${ \"</md>");
  });
  test("a `</md>` in a slot's CODE, or after a slot that never closes, is the close (the closer wins)", () => {
    expect(shown(P("<div><md>a ${ x </md> b</div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>a ${ x </md>", "E-SCOPE-001@undeclaredQ"]);
    expect(shown(P("<div><md>a ${ \"x </md>\n</div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>a ${ \"x </md>", "E-SCOPE-001@undeclaredQ"]);
  });
});

describe("r1 LOW-5 — a close tag takes optional whitespace before its `>` (§4.17), shared by `<md>`, `<pre>` / `<code>`", () => {
  test("`</md >`, `</MD⏎>` close the body; `</md x>` does not", () => {
    expect(shown(P("<div>\n<md>\nhi\n</md >\n</div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>\nhi\n</md >", "E-SCOPE-001@undeclaredQ"]);
    expect(shown(P("<div>\n<md>\nhi\n</MD\n>\n</div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>\nhi\n</MD\n>", "E-SCOPE-001@undeclaredQ"]);
    expect(errs(P("<div>\n<md>\nhi\n</md x>\n</div>")).map((d) => d.code)).toContain("E-CTX-001");
  });
  test("`</pre >` and `</code\\t>` close a raw-content body", () => {
    expect(shown(P("<div>\n<pre>a ${x} b</pre >\n</div>\n<p>${undeclaredQ}</p>"))).toEqual(["E-SCOPE-001@undeclaredQ"]);
    expect(shown(P("<div>\n<code>a</code\t>\n</div>\n<p>${undeclaredQ}</p>"))).toEqual(["E-SCOPE-001@undeclaredQ"]);
    // the reader resumes just past the close's `>` — at a `<program>` body top a `>` left behind is display text
    expect(shown(P("<pre>a</pre>\n<p>${undeclaredQ}</p>"))).toEqual(["E-SCOPE-001@undeclaredQ"]);
    expect(shown(P("<pre>a</pre >\n<p>${undeclaredQ}</p>"))).toEqual(["E-SCOPE-001@undeclaredQ"]);
  });
});

describe("r1 LOW-3 — `lift <element>` where an expression is read gets the one named refusal", () => {
  const LIFT = "lifting MARKUP is in the bootstrap only in a Tier-0";
  test("a markup `${ lift … }` (one lift, two lifts): one refusal per lifted element, no `lift` undeclared, no trailing-token cascade", () => {
    const one = P("<ul>${ lift <li>one</li>; }</ul>");
    expect(shown(one)).toEqual([UNS + "@<li>one</li>"]);
    expect(errs(one)[0].message).toContain(LIFT);
    expect(shown(P("let <n:int=1/>\n<ul>${ lift <li>one</li>; lift <li>two</li>; }</ul>"))).toEqual([UNS + "@<li>one</li>", UNS + "@<li>two</li>"]);
  });
  test("a brace-less value-match arm `.A :> lift <p>a</p>`", () => {
    const VIEW = "type V:enum = { A, B }\nlet <v:V=.A/>\n";
    expect(shown(P(`${VIEW}<div>\${ match @v { .A :> lift <p>a</p>, .B :> lift <p>b</p> } }</div>`))).toEqual([UNS + "@<p>a</p>", UNS + "@<p>b</p>"]);
  });
  test("a lifted `<script>` / `<style>` keeps its own code ONLY (§4.17 S462: the same codes at every position)", () => {
    expect(errs(P("<div>${ lift <script>x</script>; }</div>")).map((d) => d.code)).toEqual(["E-SCRIPT-001"]);
    expect(errs(P("<div>${ lift <style>p { }</style>; }</div>")).map((d) => d.code)).toEqual(["E-STYLE-001"]);
    expect(errs(P("<div>${ if (true) { lift <script>x</script>; } }</div>")).map((d) => d.code)).toEqual(["E-SCRIPT-001"]);
  });
  test("GUARD: an error after the block is still reported", () => {
    expect(shown(P("<ul>${ lift <li>one</li>; }</ul>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<li>one</li>", "E-SCOPE-001@undeclaredQ"]);
  });
});

describe("r1 LOW-4 — only §15.10's RECORD shape (`name :` …) is the refused props block; a malformed expression keeps its parse error", () => {
  test("`props={@x +}` and a template expression keep E-PARSE-EXPR", () => {
    expect(errs(P("let <x:int=1/>\n<div props={@x +}>s</div>")).map((d) => d.code)).toContain("E-PARSE-EXPR");
    expect(errs(P("<div props={ `a${\"}\"}` + }>s</div>")).map((d) => d.code)).toContain("E-PARSE-EXPR");
  });
  test("the record shapes stay refused once: `name: T`, `name?: T`, `bind name: T`, a function-typed prop", () => {
    expect(shown(P("<div props={ a?: string }>s</div>"))).toEqual([UNS + "@props={ a?: string }"]);
    expect(shown(P("<div props={ bind v: int }>s</div>"))).toEqual([UNS + "@props={ bind v: int }"]);
    expect(shown(P("<div props={ onPick: (x: int) => void }>s</div>"))).toEqual([UNS + "@props={ onPick: (x: int) => void }"]);
  });
});

describe("r1 NIT-1 — pins for the review's surviving mutants", () => {
  test("O1: a statement form's line is its LAST token's END line (a multi-line markup value continues on its closing line)", () => {
    expect(shown(L("const C = <div>\n</div> + 1;\nconst bad: int = \"s\";"))).toEqual([UNS + "@const C = <div>\n</div> + 1;", "E-TYPE-031@\"s\""]);
  });
  test("O3: the word `transitions` with no `{` after it is not the block (a lowercase variant keeps its case report)", () => {
    expect(shown(P("type Ph:enum = { Idle transitions Done }\n<p>x</p>"))).toEqual(["E-ENUM-VARIANT-CASE@transitions"]);
  });
  test("O7: a legacy cell read `lift <n>;` keeps origin/main's reading even where a `</n>` follows — it is never a lifted element", () => {
    // `<n>` followed by `;` is a legacy cell READ (lex.scrml angleCellReadEnd), so liftValueAhead does not make
    // it a markup-value token even though the `"</n>"` after it would close an element `<n>; "</n>"`. The
    // reading pinned is origin/main's, exactly. (Without the check the element token is formed and read as the
    // legacy read E-CELL-ANGLE-READ — another reading. The check runs where the region lexer forms the token:
    // a handler's or a markup `${ … }`'s code; a body-top `${ … }` is the Tier-0 reader's, lexTier0X.)
    const src = P("let <n:int=1/>\n<div onclick=${ () => { lift <n>; \"</n>\"; } }>x</div>");
    expect(shown(src)).toEqual([UNS + "@<", UNS + "@lift <n>"]);
    expect(errs(src)[0].message).toContain("lifting MARKUP is in the bootstrap only in a Tier-0");
  });
});

// ---- s490-parse-hygiene-r2 (#2423 r1 review FIX-ROUND) ---------------------------------------------------
describe("r2 MED-1 — a slot whose QUOTE reaches its line end is unclosed (§67.2): the scan stops at that line's `</md>`", () => {
  // §67.2: "A `\"` or `'` inside the extent that reaches its line end without its closing quote is not a string
  // token, so the lexing fails and that `${` has no balanced `}` … the scan SHALL NOT continue past that line
  // end to a `}` further on". Red on the r1 head: the code lexer read the quote on across lines, the slot's `}`
  // was the NEXT `<md>`'s, and the markup between (with its real error) was swallowed into the first body.
  test("`${it's}` in a code span: the body closes at its own `</md>`; the markup after it and the next `<md>` are read", () => {
    expect(shown(P("<md>Write `${it's}` carefully.</md>\n<p>${undeclaredQ}</p>\n<md>Don't {x} }</md>"))).toEqual([
      UNS + "@<md>Write `${it's}` carefully.</md>", "E-SCOPE-001@undeclaredQ", UNS + "@<md>Don't {x} }</md>"]);
    // a valid program between the two bodies keeps its reading (its real error is reported)
    expect(shown(P("${ let count = 0; }\n<md>Write `${it's}` carefully.</md>\n<button onclick=${ count = count + undeclaredQ }>go</button>\n<md>Don't }</md>"))).toEqual([
      UNS + "@<md>Write `${it's}` carefully.</md>", "E-SCOPE-001@undeclaredQ", UNS + "@<md>Don't }</md>"]);
  });
  test("the `\"` quote alike (`${\"}` in prose)", () => {
    expect(shown(P("<md>Never `${\"}` in prose.</md>\n<p>${undeclaredQ}</p>\n<md>Say \" }</md>"))).toEqual([
      UNS + "@<md>Never `${\"}` in prose.</md>", "E-SCOPE-001@undeclaredQ", UNS + "@<md>Say \" }</md>"]);
    // (the review's `\"` control — the quote after `Say \"hi` then stays open to the end of the text, so the slot
    // was unclosed on the r1 head too — keeps that reading)
    expect(shown(P("<md>Never `${\"}` in prose.</md>\n<p>${undeclaredQ}</p>\n<md>Say \"hi\" } now</md>"))).toEqual([
      UNS + "@<md>Never `${\"}` in prose.</md>", "E-SCOPE-001@undeclaredQ", UNS + "@<md>Say \"hi\" } now</md>"]);
  });
  test("CONTROL: a template's text may span lines (§67.2 restricts only the quotes) — its `</md>` does not close the body", () => {
    expect(shown(P("<div><md>a ${ `x\n</md>` } b</md></div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>a ${ `x\n</md>` } b</md>", "E-SCOPE-001@undeclaredQ"]);
  });
  test("NIT-2: the close found ahead is carried past each slot — a later slot after one holding a `</md>` in its string", () => {
    expect(shown(P("<div><md>a ${ \"</md>\" } b ${ \"c\" } d</md></div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>a ${ \"</md>\" } b ${ \"c\" } d</md>", "E-SCOPE-001@undeclaredQ"]);
    expect(shown(P("<div><md>a ${ \"</md></md>\" } b ${ `</md>` } d</md></div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>a ${ \"</md></md>\" } b ${ `</md>` } d</md>", "E-SCOPE-001@undeclaredQ"]);
  });
  test("NIT-2: a slot's tokens are walked once — a close in a template chunk that starts where a `}` ends is the chunk's text", () => {
    expect(shown(P("<div><md>a ${ `${x}</md>` } b</md></div>\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@<md>a ${ `${x}</md>` } b</md>", "E-SCOPE-001@undeclaredQ"]);
  });
  test("K14: a slot AFTER the body's close never moves the close (an unclosed one included)", () => {
    const es = errs(P("<div><md>a</md></div>\n<p>${undeclaredQ}</p>\n<p>${ x </p>"));
    expect(es.map((d) => d.code)).toContain("E-SCOPE-001");
    expect(es.map((d) => d.code)).not.toContain("E-CTX-001");
  });
});

describe("r2 LOW-2 + LOW-3 — a generator's head is read by the parser's own function-head reader (parseFnHead)", () => {
  // Red on the r1 head: its hand type grammar took a narrower head than parseFnDecl reads — a union, a
  // parenthesized type, generic parameters, a spaced `- >`, a non-string `route=`, a type after the return type —
  // and the rest of the line was read as code; the named-refusal table answered that cascade by dropping the
  // file's real errors (the sentinel). And a wider one: `!`⏎`function ok() …` took `function` as the error type.
  const GEN = "`function* (a generator function)` (§37) is not in the bootstrap yet";
  const whole = (decl) => {
    const src = L(decl + "\nfunction okE() -> int { return undeclaredQ; }");
    expect(shown(src)).toEqual([UNS + "@" + decl, "E-SCOPE-001@undeclaredQ"]);
    expect(errs(src)[0].message).toContain(GEN);
    return errs(src)[0].message;
  };
  test("a head the reader does not take: refused ONCE through the body written after it (r6: the fallback reads it by its brackets), the next item read", () => {
    for (const decl of [
      "server function* g() route=r { yield 1; }",          // G03
      "function* g() -> int | string { yield 1; }",          // G11, low-genhead-union
      "function* g<T>(a: T) { yield a; }",                   // G24
      "function* g() -> (int) { yield 1; }",                 // G25
      "function* g() - > int { yield 1; }",                  // G33 (K12: a spaced `- >` is no arrow)
      "function* g() -> int ! E { yield 1; }",               // G36
      "function* () { yield 1; }",                           // nameless
      "function* g(a: int = {x: 1}.x) { yield a; }",         // a default the reader does not take
      "function* g() -> fn(int) -> int { yield 1; }",        // the retired `fn(…)` type (E-PARSE-TYPE): a `fn`, not a declaration
    ]) {
      expect(whole(decl)).toContain(READ);
    }
  });
  test("a head the reader takes: refused whole through the body's `}` (found) — incl. a `:` type (E-PARSE-FN, named) and a route after it", () => {
    for (const decl of [
      "server function* g() -> int route=\"/a\" { yield 1; }",   // G05 (K1: the route after the return type is read)
      "server function* g() route=\"/a\" { yield 1; }",          // G01
      "function* g() -> fn (x: int) => int { yield 1; }",       // a `fn` TYPE is a type, not the next declaration
    ]) {
      expect(whole(decl)).toMatch(PROVEN);
    }
    // K11: the `:` spelling is the reader's own named E-PARSE-FN — it reads on, so a body on the next line is the body
    expect(whole("function* g(): int\n{ yield 1; }")).toMatch(PROVEN);
    expect(whole("function* g()! : E\n{ yield 1; }")).toMatch(PROVEN);
  });
  test("r6: a head the reader rejects, continued on the next lines (`(…)`, then an Allman `{`), is one declaration — refused whole", () => {
    // (r2–r5 cut it at the head's first line and read `(a: T)` and the body as code)
    const decl = "function* g<T>\n(a: T)\n{ yield a; }";
    expect(whole(decl)).toContain(READ);
  });
  test("LOW-3: a type position where the next declaration / statement begins holds no type — the head is refused alone", () => {
    // red on the r1 head: `function` was read as the error type, and `function ok` lost its name
    const a = L("function* g() !\nfunction ok() -> int { return undeclaredQ; }");
    expect(shown(a)).toEqual([UNS + "@function* g() !", "E-SCOPE-001@undeclaredQ"]);
    expect(errs(a)[0].message).toContain(NOT_FOUND);
    expect(shown(L("function* g() ! function ok() -> int { return undeclaredQ; }"))).toEqual([UNS + "@function* g() !", "E-SCOPE-001@undeclaredQ"]);
    expect(shown(L("function* g() ->\nconst bad: int = \"s\";"))).toEqual([UNS + "@function* g() ->", "E-TYPE-031@\"s\""]);
    expect(shown(L("function* g() ! ->\nif (true) { const bad: int = \"s\"; }"))).toEqual([UNS + "@function* g() ! ->", "E-TYPE-031@\"s\""]);
    expect(shown(L("function* g() !\nfn ok() -> int { return undeclaredQ; }"))).toEqual([UNS + "@function* g() !", "E-SCOPE-001@undeclaredQ"]);
  });
  test("a record after `!` is read as parseFnDecl reads it — the BODY (§19.4.1: `'!' error-type? block`); never newly accepted", () => {
    expect(shown(L("function* g() ! { code: int } { const y = 1; }\nfunction okE() -> int { return undeclaredQ; }"))).toEqual([UNS + "@function* g() ! { code: int }", "E-SCOPE-001@undeclaredQ"]);
    // a record RETURN type is no type to the reader (E-PARSE-TYPE): the head is not taken — the fallback reads the
    // record's `{ … }` as head text (after `->`) and the next `{` as the body
    expect(whole("function* g() -> { a?: int } { yield 1; }")).toContain(READ);
  });
});

describe("r2 LOW-1 — a markup `${ lift <el>; … }` keeps its block for analyze: the other statements are checked", () => {
  test("a type error, an undeclared cell and an undeclared name after the lifted element are each reported", () => {
    // red on the r1 head: the node held a recovery node and the statements were dropped (only the lift's refusal)
    expect(shown(P("<ul>${ lift <li>a</li>; const bad: int = \"s\"; @nope = undeclaredQ; }</ul>"))).toEqual([
      UNS + "@<li>a</li>", "E-STATE-UNDECLARED@@nope", "E-SCOPE-001@undeclaredQ", "E-TYPE-031@\"s\""]);
    expect(shown(P("<ul>${ lift <li>a</li>; return 1; }</ul>"))).toEqual([UNS + "@<li>a</li>", "E-STMT-RETURN-OUTSIDE-FUNCTION@return 1"]);
  });
  test("the refused lift itself is reported once (no second \"`lift` stands in no loop\" from analyze)", () => {
    expect(shown(P("<ul>${ lift <li>a</li>; lift <li>b</li>; }</ul>"))).toEqual([UNS + "@<li>a</li>", UNS + "@<li>b</li>"]);
    // a `lift` of a VALUE in the block is analyze's to judge, as anywhere
    expect(errs(P("<ul>${ lift <li>a</li>; lift 5; }</ul>")).length).toBe(2);
  });
  test("a block of refused lifts alone holds nothing to check: no run is made (a file with no `<program>` gets no stray-statement refusal)", () => {
    // (a run outside `<program>` is analyze's "logic-block statement outside `<program>`" — strayEffects)
    const src = "<div>\n<ul>${ lift <li>a</li>; }</ul>\n</div>\n";
    expect(errs(src).filter((d) => d.message.includes("logic-block statement outside")).length).toBe(0);
  });
});

describe("r2 NIT-1 — pins for the r1 review's surviving mutants", () => {
  test("K3: a `;` at the refinement call's depth ends it (not found) — the parameter list's reader takes it", () => {
    const src = P(`${ROLE}\${\nfunction f(r: Role oneOf([.Admin]; n: int) -> int { return 1; }\nfunction g() -> int { return undeclaredQ; }\n}\n<p>x</p>`);
    const es = errs(src);
    expect(src.slice(es[0].span.start, es[0].span.end)).toBe("Role oneOf([.Admin]");
    expect(es[0].message).toContain(NOT_FOUND);
  });
  test("K10: `bind` is the modifier only before a name — `props={ bind: int }` names a prop `bind` (a record, refused once)", () => {
    expect(shown(P("<div props={ bind: int }>s</div>"))).toEqual([UNS + "@props={ bind: int }"]);
    expect(shown(P("<Card props={ bind: int }/>"))).toEqual([UNS + "@props={ bind: int }"]);
  });
});

describe("r3 LOW-1 — a generator refused fail-closed never takes the next declaration (r6: the fallback's stops)", () => {
  // Red on the r2 head: a rejected head's refusal took refusedEnd's STATEMENT extent, which balances groups across
  // lines — an unclosed `(` / `[` / `{` in a type position ran on to the enclosing block's `}` and swallowed the next
  // declaration (its E-TYPE-031 gone), and an unclosed parameter list (refusedEnd's group not-found case) the same;
  // `-> int[`⏎…⏎`]` (the reader's grant list across lines) took it as head text. The message says "the refusal
  // ends with the head's own line and what follows is read" — now it does.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const HEAD_LINE = "no body `{` follows it, so the refusal ends where the head does and what follows is read";
  const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
  const headOnly = (lines, head) => {
    const src = L(lines);
    expect(first(src)).toBe(head);
    expect(errs(src)[0].message).toContain(HEAD_LINE);
    expect(shown(src)).toContain(T031);
    return src;
  };
  test("F1: an unclosed `(` in the return type — the head's line is refused, the next declaration read (its error reported)", () => {
    const src = headOnly("function* g() -> (int\n" + OKE, "function* g() -> (int");
    // F1b CONTROL: a plain `function` with the same head — the E-PARSE-UNCLOSED both leave is the lexer's `${` region
    // (an unclosed `(` inside it), not the refusal's
    const ctl = L("function h() -> (int\n" + OKE);
    expect(shown(ctl)).toContain(T031);
    expect(errs(ctl).map((d) => d.code)).toContain("E-PARSE-UNCLOSED");
    expect(errs(src).map((d) => d.code)).toContain("E-PARSE-UNCLOSED");
  });
  test("an unclosed `[` / `{` in a type position, a `(` in a parameter's type, and a `;` after it on the line", () => {
    headOnly("function* g() -> [int\n" + OKE, "function* g() -> [int");
    headOnly("function* g() -> {a: int\n" + OKE, "function* g() -> {a: int");
    headOnly("function* g(a: (int\n" + OKE, "function* g(a: (int");
    // r6: a `;` inside a group left open does not end the head (the list's own `;` — `g(a: int; b)` — does not
    // either); the next line's declaration does
    headOnly("function* g() -> (int; undeclaredQ;\n" + OKE, "function* g() -> (int; undeclaredQ;");
  });
  test("inside a function body: the body's own statements after the head are read", () => {
    const src = L("function o() -> int {\n  function* g() -> (int\n  const bad: int = \"s\";\n  return 1;\n}");
    expect(first(src)).toBe("function* g() -> (int");
    expect(shown(src)).toContain(T031);
  });
  test("an unclosed PARAMETER LIST: refused up to the next declaration (r2: to the enclosing block's `}`)", () => {
    headOnly("function* g(a: int\n" + OKE, "function* g(a: int");
    // over several lines: the parameters the reader read are the head's (r3–r5 cut it after its `(`)
    headOnly("function* g(\n  a: int,\n  b: int\n" + OKE, "function* g(\n  a: int,\n  b: int");
    // a group opened and closed on the line stays inside it
    headOnly("function* g(a: int { yield 1; }\n" + OKE, "function* g(a: int { yield 1; }");
    // R8: the list's scan stops at the next declaration (no parameter list goes on past one) — on the SAME line
    // too, so the declaration after the unclosed list is read (and the scan stays linear in a block of them)
    headOnly("function* g(a: int " + OKE, "function* g(a: int");
  });
  test("a parameter list that closes is read as ever: a keyword-named parameter, a default lambda, a multi-line list", () => {
    const one = (decl) => expect(shown(L(decl + "\n" + OKE))).toEqual([UNS + "@" + decl, T031]);
    one("function* g(type: string, import: int) -> int { yield 1; }");
    one("function* g(f = () => { return 1; }) -> int { yield 1; }");
    one("function* g(a: int; b) -> int { yield 1; }");
    one("function* g(\n  a: int,\n  b: int\n) -> int");
  });
  test("B05: a `(` / `[` group crossing lines from the head's line that holds the next declaration is cut before it — even one the reader took", () => {
    // (B04, the same inside a `{` the author opened, is refused whole since r4 — pa-ruled
    // S490-gen-refusal-extent-own-braces, pinned in the r4 MED-1 describe below)
    headOnly("function* g() -> int[\n" + OKE + "\n]", "function* g() -> int[");
    // r4 (#2423 r3 review MED-1): B03's group closes, holding no declaration — the balanced statement is the
    // author's own and is refused whole (r3 cut it at `Foo(` and read `x) bar` as code); and a `{` on the head's
    // line after text the reader does not take IS refused through its `}` when no declaration begins a line
    // inside it (r3 cut it at the line: its `}` then closed the enclosing block and hid every later error)
    expect(shown(L("function* g() -> Foo(\nx) bar\n" + OKE))).toEqual([UNS + "@function* g() -> Foo(\nx) bar", T031]);
    expect(shown(L("function* g() -> int x {\n  yield 1;\n}\n" + OKE))).toEqual([UNS + "@function* g() -> int x {\n  yield 1;\n}", T031]);
  });
  test("the enclosing block's `}` on the head's line is not taken", () => {
    const src = L("function o() -> int {\n  function* g() -> (int }\n" + OKE);
    expect(first(src)).toBe("function* g() -> (int");
  });
  test("a body `{` whose `}` is never found is refused to the end of the enclosing block, and the message says so", () => {
    // (a body `{` left open INSIDE a block takes that block's `}` as its own by brace count — the inherent
    // residue g18; its close is "not found" only where the text ends first)
    const src = P("${\nfunction* g() -> int {\n  yield 1;\n");
    const m = errs(src).find((d) => d.code === UNS).message;
    expect(m).toContain("its body's `}` is not written, so it is refused to the end of the enclosing block");
    expect(m).not.toContain(HEAD_LINE);
  });
});

describe("r3 NIT-1 — O4: the head reader's own extent is kept when it is longer than the head's first line", () => {
  test("a bodiless head written over six lines: ONE refusal over it, then the real errors (not a 6-error cascade)", () => {
    const src = L("function*\ng\n(\n)\n->\nint\nfoo();\nfunction okE() -> int { const bad: int = \"s\"; return 1; }");
    expect(shown(src)).toEqual([UNS + "@function*\ng\n(\n)\n->\nint", "E-SCOPE-001@foo", "E-TYPE-031@\"s\""]);
  });
});

describe("r3 LOW-2 — a refused lift NESTED in a kept statement is reported once", () => {
  // Red on the r2 head: the run kept the `if` / `for` whole, and analyze reported the nested refused lift a second
  // time ("`lift` appends to a loop BOUND AS A VALUE …").
  test("F2 (`if`), F2b (`for`), nested `if` / `else`, a bare block, a `for (true)`", () => {
    expect(shown(P("${ const xs: int[] = [1, 2]; }\n<ul>${ lift <li>h</li>; if (true) { lift <li>a</li>; } }</ul>"))).toEqual([UNS + "@<li>h</li>", UNS + "@<li>a</li>"]);
    expect(shown(P("${ const xs: int[] = [1, 2]; }\n<ul>${ lift <li>h</li>; for (const x of xs) { lift <li>${x}</li>; } }</ul>"))).toEqual([UNS + "@<li>h</li>", UNS + "@<li>${x}</li>"]);
    expect(shown(P("<ul>${ lift <li>h</li>; if (true) { if (false) { lift <li>a</li>; } } else { lift <li>b</li>; } }</ul>"))).toEqual([UNS + "@<li>h</li>", UNS + "@<li>a</li>", UNS + "@<li>b</li>"]);
    expect(shown(P("<ul>${ lift <li>h</li>; { lift <li>a</li>; } }</ul>"))).toEqual([UNS + "@<li>h</li>", UNS + "@<li>a</li>"]);
    expect(shown(P("<ul>${ lift <li>h</li>; for (true) { lift <li>a</li>; break; } }</ul>"))).toEqual([UNS + "@<li>h</li>", UNS + "@<li>a</li>"]);
  });
  test("the kept statement's other statements are still checked", () => {
    expect(shown(P("<ul>${ lift <li>h</li>; if (true) { lift <li>a</li>; const bad: int = \"s\"; } undeclaredQ; }</ul>"))).toEqual([
      UNS + "@<li>h</li>", UNS + "@<li>a</li>", "E-SCOPE-001@undeclaredQ", "E-TYPE-031@\"s\""]);
    // a lift of a VALUE nested in it is analyze's to judge, as anywhere
    expect(errs(P("<ul>${ lift <li>h</li>; if (true) { lift 1; } }</ul>")).length).toBe(2);
  });
});

describe("r3 NIT-2 — a line feed after an odd run of backslashes is a line continuation (§7 S490), not an unclosed md slot quote", () => {
  // Red on the r2 head: quoteCrossesLine read `"x\`⏎`</md> y"` as a quote left unclosed and closed the body at the
  // `</md>` inside the string.
  const BODY = (q) => `<md>a \${ ${q} } b</md>`;
  test("`\\`⏎ (and `\\`␍⏎, and `'…'`) continues the string: the `</md>` in it does not close the body", () => {
    for (const q of ["\"x\\\n</md> y\"", "'x\\\n</md> y'", "\"x\\\\\\\n</md> y\""]) {
      expect(shown(P(BODY(q) + "\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@" + BODY(q), "E-SCOPE-001@undeclaredQ"]);
    }
    const crlf = "\"x\\\r\n</md> y\"";
    expect(shown(P(BODY(crlf) + "\r\n<p>${undeclaredQ}</p>"))).toEqual([UNS + "@" + BODY(crlf), "E-SCOPE-001@undeclaredQ"]);
  });
  test("an EVEN run (`\\\\`⏎ — an escaped backslash) and a bare line end after a continuation leave the quote unclosed", () => {
    for (const q of ["\"x\\\\\n</md> y\"", "\"x\\\ny\nz</md> w\""]) {
      const src = P(BODY(q) + "\n<p>${undeclaredQ}</p>");
      const close = src.indexOf("</md>") + "</md>".length;
      expect(shown(src)).toContain(UNS + "@" + src.slice(src.indexOf("<md>"), close));
      expect(shown(src)).toContain("E-SCOPE-001@undeclaredQ");
    }
  });
});

describe("r4 MED-1 — a generator refused fail-closed covers its BALANCED statement when that is proven the author's own", () => {
  // Red on the r3 head: every fail-closed head was cut at its line, a `{` the line opened included — the body
  // after it was read as code and its `}` closed the ENCLOSING block, so the next declaration's error and every
  // later one in the file (the markup's undeclared name) were hidden. The repros are the r3 review's
  // (s490-2423rev-r3/repro): ordinary formatted code with a head the bootstrap does not read.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const BAL = READ;   // r6: the fallback's body
  const whole = (decl) => {
    const src = R(decl);
    expect(shown(src).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
    return errs(src).find((d) => d.code === UNS).message;
  };
  test("d1–d10: a head the reader does not take, its body on the next lines — one refusal through the body's `}`", () => {
    for (const decl of [
      "function* g() -> Iterator<int> {\n  yield 1;\n}",                    // d1
      "function* g<T>(x: T) -> T {\n  yield 1;\n}",                         // d3
      "server function* feed() route=ROUTE {\n  yield 1;\n}",              // d4
      "function* g() -> int | string {\n  yield 1;\n}",                     // d7
      "function* g(o: { a: int, b: int }) -> int {\n  yield 1;\n}",         // d8
      "function* g(opts: {\n  a: int,\n  b: int\n}) -> int {\n  yield 1;\n}",   // d9
      "function* g(\n  cb: (int) -> int,\n  n: int\n) -> int {\n  yield 1;\n}", // d10
      "function* g() -> Iterator<int> {\n  let i: int = 0;\n  const k: int = i;\n  if (k == 0) { yield k; }\n}",  // statements in the body
    ]) {
      expect(whole(decl)).toContain(BAL);
    }
    // read as ever (the reader takes the head; its body found): d2 (`:` named), d6 (failable), d12 (export)
    for (const decl of ["function* g(): int {\n  yield 1;\n}", "function* g()! MyErr -> int {\n  yield 1;\n}", "export function* g() -> int {\n  yield 1;\n}"]) {
      expect(whole(decl)).toMatch(PROVEN);
    }
  });
  test("a2–a8: a `{` on the head's line after text the reader does not take, a lambda / match default, keyword-named fields", () => {
    for (const decl of [
      "function* g(f = (x) => {\n  return x;\n}) {\n  yield 1;\n}",                    // a2
      "function* g(f = (x) => {\n  const y = x;\n  y\n}) {\n  yield 1;\n}",             // a2b
      "function* g(s: int =\n  match 1 { _ :> 2 }) {\n  yield 1;\n}",                    // a3: a `match` is a default's value, not a statement
      "function* g() -> int x {\n  yield 1;\n}",                                         // a4 (r3's D1 cut)
      "function* g() route=foo {\n  yield 1;\n}",                                        // a5
      "function* g() -> int = {\n  yield 1;\n}",                                         // a6
      "function* g() -> {\n  function: int,\n  const: int\n} {\n  yield 1;\n}",          // a7: `function:` is a field, not an item
      "function* g(o: {\n  type: string,\n  let: int\n}) {\n  yield 1;\n}",              // a8
    ]) {
      whole(decl);
    }
  });
  test("b1–b5: a parameter list that closes is proven head text — the refusal runs at least through its `)`", () => {
    for (const decl of [
      "function* g(n: int = (() => {\n  return 1;\n})()) -> int {\n  yield n;\n}",                          // b1
      "function* g(s: int =\n  match 1 { _ :> 2 }) -> int {\n  yield s;\n}",                                   // b2
      "function* g(cb: (int) -> int = fn(x: int) -> int {\n  const y: int = x;\n  return y;\n}) -> int {\n  yield 1;\n}",  // b3
      "function* g(\n  a: int,\n  b: int\n) -> int {\n  yield 1;\n}",                                          // b4
      "function* g()\n  -> int {\n  yield 1;\n}",                                                             // b5
    ]) {
      whole(decl);
    }
  });
  test("a10 / a11: a multi-line string or markup value on the head's line is taken to its end", () => {
    whole("function* g() -> int x = \"a\\\nfunction okE2() -> int { return 1; }\"");
    whole("function* g() -> int x = <div>\n</div>");
  });
  test("a12: a `;` on the head's line ends it — the rest of the line is read", () => {
    const src = R("function* g() -> int x; const bad2: int = \"t\";");
    expect(shown(src).sort()).toEqual([UNS + "@function* g() -> int x", "E-TYPE-031@\"t\"", Q, T031].sort());
  });
  test("the balanced extent is NOT taken: a group left open, a declaration line inside a `(` / `[` (r3's cut stands)", () => {
    const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
    expect(first(R("function* g() -> (int"))).toBe("function* g() -> (int");                         // F1
    expect(first(R("function* g() -> int[\n" + OKE + "\n]"))).toBe("function* g() -> int[");            // B05
    expect(first(R("function* g() -> Foo(\n" + OKE + "\n)"))).toBe("function* g() -> Foo(");            // a `(` alike
  });
  test("pa-ruled S490-gen-refusal-extent-own-braces: a declaration line INSIDE a `{ … }` the author opened is the author's construct", () => {
    // D1: a nested generator / function in the body of a generator whose head the reader does not take — the body is
    // refused whole and every later error in the enclosing block is reported (r4 before the ruling cut it at the head's
    // line, and the body's `}` closed the enclosing block)
    whole("function* g() -> Iterator<int> {\n  function* h() { yield 1; }\n  yield 2;\n}");
    whole("function* g() -> Iterator<int> {\n  function helper() -> int { return 1; }\n  type T = int\n  yield helper();\n}");
    // B04: the declarations inside the author's own `{` after `x =` are refused with it (r2's behaviour); nothing
    // outside the braces is hidden — the next declaration's error and the markup's are reported
    const b04 = P(`\${\nfunction* g() -> int x = {\n${OKE}\n}\nfunction okF() -> int { const bad: int = "s"; return 1; }\n}\n<p>\${undeclaredQ}</p>`);
    expect(shown(b04).sort()).toEqual([UNS + "@function* g() -> int x = {\n" + OKE + "\n}", T031, Q].sort());
  });
});

describe("r4 LOW-1 — a block of unread generator heads is read linearly", () => {
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  test("an unclosed parameter list with a `{` open (`function* g(f = {` ×N): each head refused up to the next one", () => {
    const n = 60;
    const heads = (src) => errs(src).filter((d) => d.code === UNS).map((d) => src.slice(d.span.start, d.span.end));
    const src = L(Array(n).fill("function* g(f = {").join("\n") + "\n" + OKE);
    // r6: a default's `{` is the author's own (pa-ruled S490-gen-refusal-extent-own-braces) — the LAST one, never
    // closed, takes what follows it to the end of the text (fail closed, not found); each earlier one ends before the
    // next generator's head
    const hs = heads(src);
    expect(hs.slice(0, n - 1)).toEqual(Array(n - 1).fill("function* g(f = {"));
    expect(hs[n - 1].startsWith("function* g(f = {\n" + OKE)).toBe(true);
    expect(errs(src).find((d) => d.code === UNS).message).toContain(NOT_FOUND);
    // all on ONE line alike: each scan stops at the next generator's head
    const one = L(Array(n).fill("function* g(f = {").join(" ") + "\n" + OKE);
    expect(heads(one).slice(0, n - 1)).toEqual(Array(n - 1).fill("function* g(f = {"));
  });
  test("r6 (#2423 r5 MED-3): a line-start declaration inside a default's `{ … }` is the author's construct — refused with it", () => {
    // r4/r5 ended the parameter list's scan there (paramListClose) and the rest — the default's `}`, the list's `)`,
    // the body — was read as code
    const decl = "function* g(f = {\n  a: 1,\n" + OKE + "\n}) { yield 1; }";
    expect(shown(L(decl + "\nfunction okF() -> int { return undeclaredQ; }"))).toEqual([UNS + "@" + decl, "E-SCOPE-001@undeclaredQ"]);
  });
});

describe("r4 LOW-2 — a generator's refusal never ends inside a template literal", () => {
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  test("a1: a template spanning lines on the head's line is refused whole (r3 cut it after `b`)", () => {
    const decl = "function* g() -> int x = `a${1}\nb${2}c`";
    expect(shown(L(decl + "\n" + OKE))).toEqual([UNS + "@" + decl, "E-TYPE-031@\"s\""]);
    const slot = "function* g() -> int x = `a${\n1}b`";
    expect(shown(L(slot + "\n" + OKE))).toEqual([UNS + "@" + slot, "E-TYPE-031@\"s\""]);
  });
  test("a template is one unit: a line start inside it is no line start (r6: the fallback's line rule; r4: headLineEnd)", () => {
    const src = L("function* g() -> (int x = `a${\n1}b`\n" + OKE);
    expect(shown(src)).toContain(UNS + "@function* g() -> (int x = `a${\n1}b`");
    expect(shown(src)).toContain("E-TYPE-031@\"s\"");
  });
  test("an unclosed parameter list's line cut alike", () => {
    const src = L("function* g(a: int = `x${\n1}`\n" + OKE);
    expect(shown(src)).toContain(UNS + "@function* g(a: int = `x${\n1}`");
    expect(shown(src)).toContain("E-TYPE-031@\"s\"");
  });
});

describe("r4 NIT-1 / NIT-2 — pins for the r3 review's surviving mutants, and a line-start `fn(` in a type", () => {
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  test("W2: a `]` closing across an open `(` ends the head before it (r6: a `;` inside a group does not)", () => {
    const src = L("function* g() -> int x = [(a; b] c\n" + OKE);
    const e = errs(src)[0];
    expect(src.slice(e.span.start, e.span.end)).toBe("function* g() -> int x = [(a; b");
    expect(shown(src)).toContain("E-TYPE-031@\"s\"");
  });
  test("W3: a declaration word on the closing line of a multi-line markup token is not a line start", () => {
    const decl = "function* g() -> int[<b>\n</b> function]";
    expect(shown(L(decl + "\n" + OKE))).toEqual([UNS + "@" + decl, "E-TYPE-031@\"s\""]);
  });
  test("W5: a refused lift nested in a kept `given` over an instance handle is reported once", () => {
    const G = (stmt) => "<program>\nlet <v:string=\"x\"/>\nlet <show:bool=true/>\n<card label:string>\n    let <val:string=\"\"/>\n</> renders <p>${label}</p>\n<div if=@show><card as=h label=\"a\"/></div>\n" + stmt + "\n<p>${@v}</p>\n</program>\n";
    expect(shown(G("<ul>${ lift <li>h</li>; given c = @h :> { lift <li>a</li>; } }</ul>"))).toEqual([UNS + "@<li>h</li>", UNS + "@<li>a</li>"]);
  });
  test("W6 / W7: a nested lift in a `defer` / an effect in a markup run is reported once (analyze judges the statement whole)", () => {
    // (equivalent today: a markup run is never a function body — E-DEFER-OUTSIDE-FUNCTION — and an effect there has
    // no position in the tree; analyze walks neither body. keptStmt walks them for when it does.)
    expect(shown(P("<ul>${ lift <li>h</li>; defer { lift <li>a</li>; } }</ul>"))).toEqual([UNS + "@<li>h</li>", UNS + "@<li>a</li>", "E-DEFER-OUTSIDE-FUNCTION@defer { lift <li>a</li>; }"]);
    expect(shown(P("<ul>${ lift <li>h</li>; when @n changes { lift <li>a</li>; } }</ul>"))).toEqual([UNS + "@<li>h</li>", UNS + "@<li>a</li>", UNS + "@when @n changes { lift <li>a</li>; }"]);
  });
  test("X5: a group left open at the end of the text is not a balanced extent — cut at the head's line, what follows read", () => {
    const src = P("${\nfunction* g() -> Iterator<int> (\nconst bad: int = \"s\";\n");
    const e = errs(src)[0];
    expect(src.slice(e.span.start, e.span.end)).toBe("function* g() -> Iterator<int> (");
    expect(shown(src)).toContain("E-TYPE-031@\"s\"");
  });
  test("X9 / X14: the head's line runs to a multi-line token's END line — a token after it on that line is the head's", () => {
    const a = "function* g() -> (int x = `a${\n1}b` + c";
    expect(shown(L(a + "\n" + OKE))).toContain(UNS + "@" + a);
    // (r5: a later generator's head on that line ends the extent before it — its own scan refuses it)
    const b = "function* g() -> int x = `a${\n1}b` function* h() { yield 1; }";
    expect(shown(L(b + "\n" + OKE))).toEqual([UNS + "@function* g() -> int x = `a${\n1}b`", UNS + "@function* h() { yield 1; }", "E-TYPE-031@\"s\""]);
  });
  test("X15: a declaration that does not BEGIN a line inside the balanced extent is the body's own", () => {
    const decl = "function* g() -> Iterator<int> {\n  const t: int = 1; function h() -> int { return t; }\n  yield 1;\n}";
    expect(shown(L(decl + "\n" + OKE))).toEqual([UNS + "@" + decl, "E-TYPE-031@\"s\""]);
    // r6: inside a group in a head the reader does not read, a NAMED function's head is the next declaration
    // wherever it stands (`function* g(a: int function okE() …`: the list never closes) — h is read, and nothing after
    // it is hidden; an anonymous `function (…)` there is a value and stays the head's
    const paren = "function* g() -> Foo(\n  a, function h() -> int { return 1; }\n)";
    const ps = shown(L(paren + "\n" + OKE));
    expect(ps[0]).toBe(UNS + "@function* g() -> Foo(\n  a,");
    expect(ps).toContain("E-TYPE-031@\"s\"");
    const anon = "function* g() -> Foo(\n  a, function (x) { return x; }\n)";
    expect(shown(L(anon + "\n" + OKE))).toEqual([UNS + "@" + anon, "E-TYPE-031@\"s\""]);
  });
  test("a9 (NIT-2): a line-start `fn(` inside a parameter's type is no declaration — the generator is refused whole", () => {
    const decl = "function* g(cb:\n  fn(int) -> int) {\n  yield 1;\n}";
    expect(shown(P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`)).sort()).toEqual([UNS + "@" + decl, "E-SCOPE-001@undeclaredQ", "E-TYPE-031@\"s\""].sort());
  });
});

describe("r5 — the cut is the HEAD's, never the body's: once an author `{` is open, everything to its `}` is the body's own", () => {
  // pa-ruled S490-gen-refusal-extent-own-braces, PA direction (r5): the declaration-line cut applies ONLY while the scan is
  // still in the generator's head — no author (non-record-type) `{` open at or below the position. Red on the r4 head
  // (the #2423 r4 review's p1/ + p2/ repros, s490-2423rev-r4): r4 classified the INNERMOST group only — a legacy match
  // / `!{}` arm `-> {` (§18.2) inside the body read as a record type, a `(` / `[` in the body as head text — and cut at a
  // nested declaration there; the body's `}` then closed the enclosing block and the next declaration's error and the
  // markup's were hidden.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const whole = (decl, extra = []) => expect(shown(R(decl)).sort()).toEqual([UNS + "@" + decl, Q, T031, ...extra].sort());
  const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
  test("MED 1: a legacy match / `!{}` arm `-> {` in the body is the body's — a nested declaration in it is refused with the generator", () => {
    const arm = (open, decl) => `function* g() -> Iterator<int> {\n  const r: int = ${open} {\n    ${open.startsWith("f()") ? "_ e" : "_"} -> {\n      ${decl}\n      lift 1;\n    }\n  };\n  yield r;\n}`;
    whole(arm("match 1", "function helper() -> int { return 1; }"));     // p01
    whole(arm("f() !", "function helper() -> int { return 1; }"));       // p04 (stdlib/auth/jwt.scrml's shape)
    whole(arm("match 1", "type T = int"));                                // p18
    whole(arm("f() !", "type T = int"));
    whole(arm("match 1", "function* h() { yield 1; }"));                  // a nested generator's head in the arm
    // p05: a statement `match` with an arm block, a nested declaration in it
    whole("function* g() -> Iterator<int> {\n  match 1 {\n    .A -> {\n      function helper() -> int { return 1; }\n      yield helper();\n    },\n    _ -> {}\n  }\n}");
    // p13: a labeled block (`outer: {` — a `:` brace in the body, no record type)
    whole("function* g() -> Iterator<int> {\n  outer: {\n    function helper() -> int { return 1; }\n  }\n  yield 1;\n}");
    // c05: the generator nested in a function body — the enclosing function's own statements after it are read
    const gen = arm("match 1", "function helper() -> int { return 1; }");
    const c05 = P(`\${\nfunction outer() -> int {\n${gen}\n  const bad2: int = "t";\n  return 1;\n}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
    expect(shown(c05).sort()).toEqual([UNS + "@" + gen, "E-TYPE-031@\"t\"", T031, Q].sort());
  });
  test("MED 2: a line-start function expression inside a `(` / `[` NESTED in the body is the body's", () => {
    whole("function* g() -> Iterator<int> {\n  const xs = [1, 2].map(\n    function (x) { return x; }\n  );\n  yield 1;\n}");   // q01
    whole("function* g() -> Iterator<int> {\n  const fs = [\n    function (x) { return x; }\n  ];\n  yield 1;\n}");                  // q02
    whole("function* g() -> Iterator<int> {\n  run(\n    function helper() { return 1; }\n  );\n  yield 1;\n}");                     // q05
    whole("function* g() -> Iterator<int> {\n  const xs = [1, 2].map(function (x) {\n    return x;\n  });\n  yield 1;\n}");       // q03 (as r4)
    // a `(` holding a closed object then a line-start function: still the body's (the author's `{` is open BELOW it)
    whole("function* g() -> Iterator<int> {\n  run(1, {\n    a: 1\n  },\n  function helper() { return 1; }\n  );\n  yield 1;\n}");
  });
  test("an inner author `{ … }` closing does not end the body: a later line-start declaration is still the body's", () => {
    whole("function* g() -> Iterator<int> {\n  if (true) { const a: int = 1; }\n  function helper() -> int { return 1; }\n  yield helper();\n}");
    whole("function* g() -> Iterator<int> {\n  const r: int = match 1 {\n    _ -> { lift 1; }\n  };\n  function helper() -> int { return 1; }\n  yield r;\n}");
    // a record type closed in the head, then the body
    whole("function* g() -> {a: int} {\n  function helper() -> int { return 1; }\n  yield 1;\n}");
  });
  test("in the HEAD the cut stands: a `(` / `[` opened there (B05), a record type's `{` after `->` (X22) or `:`, nested", () => {
    expect(first(R("function* g() -> int[\n" + OKE + "\n]"))).toBe("function* g() -> int[");                // B05
    expect(first(R("function* g() -> Foo(\n" + OKE + "\n)"))).toBe("function* g() -> Foo(");
    expect(first(R("function* g() -> {a: int\n" + OKE + "\n}"))).toBe("function* g() -> {a: int");          // X22
    expect(first(R("function* g(): {a: int\n" + OKE + "\n}"))).toBe("function* g(): {a: int");              // `:` (Y1)
    expect(first(R("function* g() -> {a: {b: int\n" + OKE + "\n}}"))).toBe("function* g() -> {a: {b: int"); // nested `:` (Y1)
    for (const d of ["function* g() -> int[\n" + OKE + "\n]", "function* g(): {a: int\n" + OKE + "\n}", "function* g() -> {a: {b: int\n" + OKE + "\n}}"]) {
      expect(shown(R(d))).toContain(T031);                                    // the cut-off okE is read: its error reported
    }
    // an author `{` closed inside a head `(` returns the scan to the head: a later line-start declaration there cuts
    expect(first(R("function* g() -> Foo({ a: 1 },\n" + OKE + "\n)"))).toBe("function* g() -> Foo({ a: 1 },");
  });
  test("an arrow is `->` TOUCHING: a spaced `- >` before `{` is no return type — the `{` is the author's (Y2)", () => {
    whole("function* g() - > {a: int\n" + OKE + "\n}");
  });
  test("a later generator's head in the head ends the extent BEFORE it — its own scan refuses it (Y6)", () => {
    // r4 rejected the extent there and its line cut (headLineEnd) ran to the line's end, taking h's head and its `{`:
    // h's body was read as code and its `}` closed the enclosing block — okE's error and the markup's were hidden
    const g = "function* g() -> int x", h = "function* h() -> Iterator<int> {\n  yield 1;\n}";
    expect(shown(R(g + " " + h)).sort()).toEqual([UNS + "@" + g, UNS + "@" + h, Q, T031].sort());
    expect(errs(R(g + " " + h))[0].message).toContain(NOT_FOUND);
    // on the closing line of a group the head closed: the balanced extent ends before h (r4 cut at the head's line and
    // the `}` closed the enclosing block)
    const g3 = "function* g() -> int x = {\n  a: 1\n}";
    expect(shown(R(g3 + " " + h)).sort()).toEqual([UNS + "@" + g3, UNS + "@" + h, Q, T031].sort());
    // inside a group left open: the fallback stops before h too (r6; r5: the line cut, headLineEnd)
    const g2 = "function* g() -> (int";
    const src = R(g2 + " " + h);
    expect(shown(src)).toContain(UNS + "@" + g2);
    expect(shown(src)).toContain(UNS + "@" + h);
    expect(shown(src)).toContain(T031);
    expect(errs(src)[0].message).toContain("the refusal ends where the head does");
  });
});

describe("r6 — the generator's extent is the function declaration's: parseFnHead's head and its body's `}` (PA: close the class)", () => {
  // #2423 r5 review (s490-2423rev-r5 own/ + own2/): every one of these lost the file's later diagnostics on the r5
  // head — the head-line cut, the declaration-line cut and the parameter-list stop each guessed the extent. r6 reads a
  // head the function-head reader reads EXACTLY as parseFnDecl does (the same text with the `*` removed), and only a
  // head it does not read takes the bounded fallback (its brackets).
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const whole = (decl, extra = []) => {
    const src = R(decl);
    expect(shown(src).sort()).toEqual([UNS + "@" + decl, Q, T031, ...extra].sort());
    return errs(src).find((d) => d.code === UNS).message;
  };
  test("a head the reader reads is never cut, however it is laid out: refused through its body's `}` (found)", () => {
    for (const decl of [
      "function* g()\n  -> int\n{\n  yield 1;\n}",                       // Allman, the type on its own line
      "function* g()\n  -> int {\n  yield 1;\n}",                         // the type on the next line, `{` on its line
      "function* g(\n  a: int,\n  b: int\n)\n  -> int\n{\n  yield a;\n}",  // every part on its own line
      "function* g(a: int)\n{\n  function helper() -> int { return 1; }\n  yield helper();\n}",  // a declaration in the body
      "function* g()! E\n{\n  yield 1;\n}",
      "function* g()!\n{\n  yield 1;\n}",                                 // a bare `!`: the reader sees the body `{` (its view holds it)
      "server function* g() -> int\n  route=\"/a\"\n{\n  yield 1;\n}",
    ]) {
      expect(whole(decl)).toMatch(PROVEN);
    }
  });
  test("MED-1: a head the reader does not read, continued on the next line with no bracket open — one refusal through the body", () => {
    expect(whole("function* g()\n  -> Iterator<int> {\n  yield 1;\n}")).toContain(READ);                                     // own2/s06
    expect(whole("function* g() -> Iterator<\n  int\n> {\n  function helper() -> int { return 1; }\n  yield 1;\n}")).toContain(READ);  // own2/s12
    expect(whole("function* g()\n  -> Iterator<int>\n{\n  yield 1;\n}")).toContain(READ);                                     // own/r03
    expect(whole("function* g() -> Iterator<int>\n{\n  yield 1;\n}")).toContain(READ);                                      // own2/s05
  });
  test("MED-2: code on the same line after the body's `}` is read (its errors reported)", () => {
    const after = (decl, rest, extra) => {
      const src = R(decl + " " + rest);
      expect(shown(src).sort()).toEqual([UNS + "@" + decl, Q, T031, ...extra].sort());
    };
    after("function* g() -> Iterator<int> { yield 1; }", "function okA() -> int { const bad2: int = \"t\"; return 1; }", ["E-TYPE-031@\"t\""]);   // own/r01
    after("function* g() -> Iterator<int> { yield 1; }", "const k: int = \"t\";", ["E-TYPE-031@\"t\""]);                                      // own2/s01
    after("function* g() -> Iterator<int> { yield 1; }", "type T:struct = { a: int }", []);                                                 // own2/s03
    after("function* g() -> Iterator<int> { yield 1; }", "function okU() -> int { const bad3: int = \"u\"; return 1; }", ["E-TYPE-031@\"u\""]); // own2/s10
    after("function* g() -> Iterator<int> { yield 1; }", "export function okV() -> int { const bad4: int = \"v\"; return 1; }", ["E-TYPE-031@\"v\""]); // own2/s11
    // a head the reader reads, alike
    after("function* g() -> int { yield 1; }", "const k: int = \"t\";", ["E-TYPE-031@\"t\""]);
  });
  test("MED-3: a param-default lambda's `{ … }` is the author's — a declaration in it is refused with the generator", () => {
    expect(whole("function* g(f = (x) => {\n  function inner() -> int { return 1; }\n  return x;\n}) -> Iterator<int> {\n  yield 1;\n}")).toContain(READ);   // own/r05
    expect(whole("function* g(f = (x) => { function inner() -> int { return 1; } return x; }) -> Iterator<int> {\n  yield 1;\n}")).toContain(READ);           // own2/s08
    expect(whole("function* g(o = {\n  run: function () -> int { return 1; }\n}) -> Iterator<int> {\n  yield 1;\n}")).toContain(READ);                     // own2/s09
    // an anonymous generator as a default's value is the default's, not the next head (own/r18)
    expect(whole("function* g(f = function* () { yield 1; }) -> Iterator<int> {\n  yield 1;\n}")).toContain(READ);
  });
  test("a parameter the reader takes that is not a name (a default `=`) sends the head to the fallback — never a lambda's body read as the generator's", () => {
    // the reader takes `=`, `fn`, `(`, `x: int` as parameters and stops at the lambda's `)`: its `{` is NOT the body
    expect(whole("function* g(cb: int = fn(x: int) -> int {\n  return x;\n}) -> int {\n  yield 1;\n}")).toContain(READ);
    expect(whole("function* g(f = run(x) { return 1; }) {\n  yield 1;\n}")).toContain(READ);
  });
  test("a comparison `<` in a default is no group: the list's `)` closes past it (a `<` is closed by the closer of its group)", () => {
    expect(whole("function* g(a: bool = x < y) {\n  yield 1;\n}")).toContain(READ);
    expect(whole("function* g(a: bool = [x < y]) {\n  yield 1;\n}")).toContain(READ);
  });
  test("the fallback: a record type's `{` after `:` / `->` / `<` / `|` / a `,` in `<…>` is head text; after `=` an expression's", () => {
    expect(whole("function* g() -> Map<string, {a: int}> {\n  yield 1;\n}")).toContain(READ);
    expect(whole("function* g() -> Iterator<int> | {a: int} {\n  yield 1;\n}")).toContain(READ);
    expect(whole("function* g() -> Iterator<{a: int}> {\n  yield 1;\n}")).toContain(READ);
    expect(whole("server function* g() route={\"/x\"} -> Iterator<int> {\n  yield 1;\n}")).toContain(READ);   // own/r07
    // inside a `(`, a `,` then `{` is an expression's (a call's argument) — a declaration line in it is the author's
    expect(whole("function* g(a = run(1, {\n  function h() -> int { return 1; }\n})) {\n  yield 1;\n}")).toContain(READ);
  });
  test("the fallback with no body: the head ends at a line that does not go on with it, a declaration word, a `;`", () => {
    const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
    // a statement on the next line (not a keyword) is not the head's
    const s1 = R("function* g() -> Iterator<int>\nfoo();");
    expect(first(s1)).toBe("function* g() -> Iterator<int>");
    expect(shown(s1)).toContain("E-SCOPE-001@foo");
    // a line that begins with a head's continuation goes on (`->`, `!`, `|`, `(`, `route`)
    expect(first(R("function* g()\n  ! E\n  -> Iterator<int>\nfoo();"))).toBe("function* g()\n  ! E\n  -> Iterator<int>");
    expect(first(R("function* g() -> Iterator<int>\n  | int\nfoo();"))).toBe("function* g() -> Iterator<int>\n  | int");
    // a line ending in a token that wants more goes on
    expect(first(R("function* g() -> Iterator<int> |\n  int\nfoo();"))).toBe("function* g() -> Iterator<int> |\n  int");
    // the message says the head ends there
    expect(errs(s1)[0].message).toContain(NOT_FOUND);
  });
  test("a later generator's head ends the fallback (a block of them is read once each); the enclosing block's `}` is never taken", () => {
    const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
    const h = "function* h() -> int { yield 1; }";
    expect(shown(R("function* g() -> Iterator<int> " + h))).toContain(UNS + "@" + h);
    const inner = P(`\${\nfunction o() -> int {\n  function* g() -> Iterator<int>\n}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
    expect(first(inner)).toBe("function* g() -> Iterator<int>");
    expect(shown(inner)).toContain(T031);
  });
});

describe("r7 — a word that starts an EXPRESSION in VALUE POSITION is the author's value, never the next declaration (#2423 r6 MED-1)", () => {
  // #2423 r6 review (s492-2423rev-r6 p2/ + p3/): §7.3.2 "Default values are arbitrary expressions" and §7.5 function
  // expressions "named or anonymous … generator" — so the fallback IS reached on well-formed input, and on the r6 head
  // its declaration / statement-word stops fired INSIDE the author's own group or brace: the rest of the default, the
  // list's `)` and the body were read as code, a leaked `})` closed the enclosing `${`, and the next declaration's
  // E-TYPE-031 and the markup's E-SCOPE-001 were lost. r7 (genValueKwAt): inside an expression, after a token that
  // wants an operand, `function` / `fn` / `match` / `given` / `if` begin the value — no stop fires there.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const whole = (decl) => {
    const src = R(decl);
    expect(shown(src).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
    return errs(src).find((d) => d.code === UNS).message;
  };
  const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
  test("the review's repros: e01, e02, e03, e04 (= f3), e10 (= f4), e17 — one refusal through the body, every later error kept", () => {
    expect(whole("function* g(cb: Fn = function inner(x: int) -> int { return x; }) {\n    yield 1;\n}")).toContain(READ);                    // e01
    expect(whole("function* g(\n    cb: Fn =\n        function (x: int) -> int { return x; }\n) {\n    yield 1;\n}")).toContain(READ);       // e02
    expect(whole("function* g(\n    cb: Fn = wrap(\n        function (x: int) -> int { return x; }\n    )\n) {\n    yield 1;\n}")).toContain(READ);  // e03
    expect(whole("function* g(\n    k: int =\n        given x { 1 => 2, else => 3 }\n) {\n    yield k;\n}")).toContain(READ);         // e04 / f3
    expect(whole("function* g(o: Obj = { run: function* step() { yield 2; } }) {\n    yield 1;\n}")).toContain(READ);                      // e10 / f4
    expect(whole("function* g(cb: Fn = function* inner() { yield 2; }) {\n    yield 1;\n}")).toContain(READ);                               // e17
  });
  test("each exempted word in value position: `function` (named / anonymous / `function*`), `fn`, `match`, `given`, `if`", () => {
    for (const decl of [
      "function* g(cb: Fn =\n    function inner(x: int) -> int { return x; }) {\n  yield 1;\n}",            // named `function`, line start after `=`
      "function* g(cb: Fn = wrap(1, function inner(x: int) -> int { return x; })) {\n  yield 1;\n}",       // named, after `,` in a call
      "function* g(cbs: Fn[] = [\n    function inner(x: int) -> int { return x; }\n]) {\n  yield 1;\n}",  // named, after `[`
      "function* g(cb: Fn = c ? function (x: int) -> int { return x; }\n    : function inner(x: int) -> int { return 0; }) {\n  yield 1;\n}",  // after `?` / `:`
      "function* g(cb: Fn =\n    function* inner() { yield 2; }) {\n  yield 1;\n}",                         // `function*`, line start
      "function* g(o: Obj = {\n  run:\n    function* step() { yield 2; }\n}) {\n  yield 1;\n}",            // `function*` in an object, line start
      "function* g(cb: Fn = fn inner(x: int) -> int { return x; }) {\n  yield 1;\n}",                      // named `fn`
      "function* g(cb: Fn = wrap(1,\n    fn inner(x: int) -> int { return x; })) {\n  yield 1;\n}",       // named `fn`, line start after `,`
      "function* g(k: int = pick(1,\n    match 1 { _ :> 2 })) {\n  yield k;\n}",                           // `match` after `,`
      "function* g(ks: int[] = [\n    given x { 1 => 2, else => 3 }\n]) {\n  yield 1;\n}",               // `given` after `[`
      "function* g(k: int =\n    if (c) { 1 } else { 2 }) {\n  yield k;\n}",                               // `if`, line start after `=`
      "function* g(k: int = if (c) { 1 } else\n    if (d) { 2 } else { 3 }) {\n  yield k;\n}",             // `if` after `else`
    ]) {
      expect(whole(decl)).toContain(READ);
    }
  });
  test("forms that begin an expression and were never a stop stay the default's: a lambda, markup, `new`", () => {
    for (const decl of [
      "function* g(cb: Fn =\n    (x: int) => x) {\n  yield 1;\n}",
      "function* g(m: M =\n    <p>hi</p>) {\n  yield 1;\n}",
      "function* g(d: D =\n    new D(1)) {\n  yield 1;\n}",
    ]) {
      expect(whole(decl)).toContain(READ);
    }
  });
  test("the stops stand after a token that ENDS an operand, in the parameter list itself, in a type, and for a non-expression word", () => {
    // after an operand inside an expression's group: the next line's declaration is the next declaration (unclosed `(`)
    const a = R("function* g(a: int = wrap(x\n" + OKE);
    expect(first(a)).toBe("function* g(a: int = wrap(x");
    expect(shown(a)).toContain(T031);
    // a `,` in the parameter list itself is followed by a PARAMETER, never a value (the default ended at it)
    const b = R("function* g(a: int = 1,\n" + OKE);
    expect(first(b)).toBe("function* g(a: int = 1,");
    expect(shown(b)).toContain(T031);
    // a statement word is no value even after `=` (§7.2.2 rule 3: a declaration is a statement, not an expression)
    const c = R("function* g(a: int =\nconst k: int = \"t\";\n" + OKE);
    expect(first(c)).toBe("function* g(a: int =");
    expect(shown(c)).toContain("E-TYPE-031@\"t\"");
    // inside a TYPE's group a `,` wants no value: a named function there is the next declaration (X15, r6)
    const d = R("function* g() -> Foo(\n  a, function h() -> int { return 1; }\n)");
    expect(first(d)).toBe("function* g() -> Foo(\n  a,");
    // a named generator after a `{` (a statement position in the author's brace) still ends the scan: a block of unclosed
    // heads is read linearly (r4 LOW-1)
    expect(shown(L("function* g(f = { function* h(f = {\n" + OKE)).filter((s) => s.startsWith(UNS))[0]).toBe(UNS + "@function* g(f = {");
  });
});

describe("r7 — value position: the operand test's edges (pins for the r7 mutants)", () => {
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const whole = (decl) => expect(shown(R(decl)).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
  const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
  test("a comparison `<` open in an expression's group does not hide the group: a `,` after it still wants a value", () => {
    whole("function* g(b: int = pick(x < y,\n    fn inner(x: int) -> int { return x; })) {\n  yield 1;\n}");
  });
  test("a `{` after a ternary's `:` in a default is an expression's object, not a record type: a named function in it is the value", () => {
    whole("function* g(o: Obj = c ? { a: 1 } : {\n  run: fn inner(x: int) -> int { return x; }\n}) {\n  yield 1;\n}");
  });
  test("the `>` of a `->` wants a TYPE, not a value: a declaration on the next line is the next declaration", () => {
    const src = R("function* g(a: Fn = wrap(fn(x: int) ->\n" + OKE);
    expect(first(src)).toBe("function* g(a: Fn = wrap(fn(x: int) ->");
    expect(shown(src)).toContain(T031);
  });
});

// ---- r8 (#2423 r7 review: CLEAN with LOWs) — pins only; parse.scrml changed in comments alone ----------------------
describe("r8 LOW-2 — pins for the r7 review's surviving operand-test mutants: each operand-wanting token, in value position", () => {
  // The r7 review mutated genWantsOperand's token list one entry at a time; eleven mutants survived because no pin put
  // a STOP-firing word (a named `function` / `fn` mid-line, a line-start `if`, a named `function*` in an expression's
  // `{`) right after that token. Each probe below is well-formed (§7.3.2 "Default values are arbitrary expressions";
  // §7.2.2 rule 2 lists each token as one that cannot end an expression) and reaches the fallback (its message carries
  // READ); the refusal runs through the generator's body and the next declaration's E-TYPE-031 and the markup's
  // E-SCOPE-001 are kept. (O15, the spread `...` entry, was not pinned here: a spread lexes as three Dots, so that
  // entry never matched — gap g-boot-gen-fallback-spread-not-operand-s492, fixed by s492-gen-spread below.)
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const whole = (decl) => {
    const src = R(decl);
    expect(shown(src).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
    expect(errs(src).find((d) => d.code === UNS).message).toContain(READ);
  };
  const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
  test("O1 `<` (a comparison: its `<` group is skipped by genInner, the token still wants an operand)", () => {
    whole("function* g(b: bool = x < function k() -> int { return 1; }) {\n  yield 1;\n}");
  });
  test("O2 `?` (a spaced conditional `?`, §7.2.2 rule 2) before a NAMED function", () => {
    whole("function* g(cb: Fn = c ? function k(x: int) -> int { return x; } : d) {\n  yield 1;\n}");
  });
  test("O3 `=>` (the reviewer's v10: a lambda whose body is a named function)", () => {
    whole("function* g(cb: Fn = (x) => function k() -> int { return 1; }) {\n  yield 1;\n}");
  });
  test("O4 prefix `!` before a named `fn`", () => {
    whole("function* g(a: bool = !fn k() -> bool { return true; }) {\n  yield 1;\n}");
  });
  test("O11 `+` at a line end, a line-start `if` expression after it", () => {
    whole("function* g(a: int = 1 +\n    if (c) { 1 } else { 2 }) {\n  yield a;\n}");
  });
  test("O12 `??` (the reviewer's v16) before a named function", () => {
    whole("function* g(cb: Fn = d ?? function k() -> int { return 1; }) {\n  yield 1;\n}");
  });
  test("O13 a value-match arm's `:>` inside an expression's `{e`: a named `function*` there is the arm's value", () => {
    whole("function* g(o: Fn = match x { _ :> function* step() { yield 2; } }) {\n  yield 1;\n}");
  });
  test("O14 the infix `in` (§7.2.2 rule 2) at a line end, a line-start `if` expression after it", () => {
    whole("function* g(a: bool = key in\n    if (c) { m } else { n }) {\n  yield 1;\n}");
  });
  test("O10 an ANONYMOUS generator's `(` is its own parameter list (`(p`): a default in it is `(d`, its named function the value", () => {
    whole("function* (cb: Fn = function inner(x: int) -> int { return x; }) {\n  yield 1;\n}");
  });
  test("O9 a `,` ends the default even with a comparison `<` open above it (genInner, not the stack top): a parameter follows", () => {
    // m02-style (malformed: the list never closes) — after the `,` the scan is back in the parameter list, so the
    // line-start declaration is the next declaration: the refusal stops before it and its own error is reported.
    const src = R("function* g(a: bool = x < y,\n" + OKE);
    expect(first(src)).toBe("function* g(a: bool = x < y,");
    expect(shown(src)).toContain(T031);
  });
});

describe("r8 LOW-1 — a MALFORMED head whose last token wants an operand takes the next named function (accepted trade-off, pinned)", () => {
  // CURRENT behavior, pinned on purpose. The fallback cannot tell `a: int =⏎function okF() … }` (malformed: the default
  // and the list never close) from the well-formed n15 `a: int =⏎function okF() … },⏎b: int) { … }` until AFTER
  // okF's `}` — at the line-start `function` both read the same, and r7 (genValueKwAt) gives the word to the value,
  // which n15 needs (the ruling's SHALL is about WELL-FORMED input; pa-ruled S490-gen-refusal-extent-own-braces).
  // The cost on malformed input: okF is inside the refusal (its own E-TYPE-031 "t" is not reported) and the unclosed
  // head leaks a parse cascade; the file is refused either way. Refinement idea (not built — a code change, out of
  // this round): exempt a line-start NAMED `function` in value position only when its `}` is followed by `,` `)` or
  // an operator (parse.scrml genFallbackEnd's comment says the same).
  const OKF = "function okF() -> int { const bad2: int = \"t\"; return 1; }";
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const M = (head) => P(`\${\n${head}\n${OKF}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const takesNext = (head) => {
    const src = M(head);
    const es = errs(src);
    expect(src.slice(es[0].span.start, es[0].span.end)).toBe(head + "\n" + OKF);
    const s = shown(src);
    expect(s).not.toContain("E-TYPE-031@\"t\"");
    expect(s).toContain("E-TYPE-031@\"s\"");
    expect(es.map((d) => d.code).sort()).toEqual([UNS, "E-PARSE-TRAILING", "E-PARSE-UNCLOSED", "E-TYPE-031"]);
  };
  test("m01 `=`, m04 an open call `(`, m10 an open array `[1,`, m17 `in` in an open call", () => {
    takesNext("function* g(a: int =");
    takesNext("function* g(a: int = foo(");
    takesNext("function* g(a: int[] = [1,");
    takesNext("function* g(a: int = f(x in");
  });
  test("m05 `+`, m06 `>`, m13 `*` at the line end", () => {
    takesNext("function* g(a: int = x +");
    takesNext("function* g(a: bool = x >");
    takesNext("function* g(a: int = x *");
  });
  test("m14 `x!` — a `!` glued AFTER an operand is no prefix `!`, but genWantsOperand reads every `!` as one (no form follows it here)", () => {
    // In scrml a `!` after an operand is never negation: it begins a `!{ … }` failure handler (§19, `expr !{ … }`) or
    // marks a failable function head (`fn(x: int)! -> T`, §19.4.1); §7.2.2 rule 2 lists `!` only as a PREFIX operator.
    // A bare `!` ending a line after an operand is no scrml form, so this input is malformed whichever way `!` is
    // read; in the well-formed postfix uses the next token is `{`, an error type or `->` — never an exempted word.
    takesNext("function* g(a: int = x!");
  });
  test("CONTRAST n15 (well-formed: okF IS the default, then `,` and another parameter): one refusal through the body", () => {
    const decl = "function* g(a: int =\n" + OKF + ",\nb: int) { yield a; }";
    const src = P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
    expect(shown(src).sort()).toEqual([UNS + "@" + decl, "E-SCOPE-001@undeclaredQ", "E-TYPE-031@\"s\""].sort());
  });
});

describe("r8 LOW-3 — markup text `}` in a generator body ends the refusal (gap g-boot-gen-body-markup-text-brace-s492, pinned)", () => {
  // CURRENT behavior, pinned; filed as its own gap (docs/known-gaps.md). The body's brace match (refusedEnd) counts a
  // `}` in markup TEXT (`<p>}{</p>`): the refusal ends inside the element, the rest of the body is read as code (its
  // `yield` refused again) and later errors can be lost (e25: the markup's E-SCOPE-001). impl#1 and the bootstrap's
  // PLAIN function reader mis-split the same text (below) — the §4.6 block-splitter class, not this PR's.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const B = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  test("e25 `<p>}{</p>`, b03 `<p>}</p>`, b12 (`<p>}</p>` after a default — the fallback's own brace match)", () => {
    expect(shown(B("function* g(a: int) {\n    const m = <p>}{</p>;\n    yield a;\n}"))).toEqual([
      UNS + "@function* g(a: int) {\n    const m = <p>}", UNS + "@yield", "E-TYPE-031@\"s\""]);
    expect(shown(B("function* g(a: int) {\n    const m = <p>}</p>;\n    yield a;\n}"))).toEqual([
      UNS + "@function* g(a: int) {\n    const m = <p>}", "E-UNQUOTED-DISPLAY-TEXT@}", UNS + "@yield", "E-TYPE-031@\"s\""]);
    expect(shown(B("function* g(a: int = 1) {\n    const m = <p>}</p>;\n    yield a;\n}"))).toEqual([
      UNS + "@function* g(a: int = 1) {\n    const m = <p>}", "E-UNQUOTED-DISPLAY-TEXT@}", UNS + "@yield", "E-TYPE-031@\"s\""]);
  });
  test("the same text in a PLAIN function (b01 / x03) is mis-split by the plain reader too: not this PR's class", () => {
    const s = shown(B("function h(a: int) -> int {\n    const m = <p>}{</p>;\n    return a;\n}"));
    expect(s).toContain("E-CELL-ANGLE-READ@<p>");
    expect(s).toContain("E-PARSE-EXPR@<");
  });
});

// ---- s492-gen-spread (gap g-boot-gen-fallback-spread-not-operand-s492) — a spread `...` wants an operand ----------
describe("s492-gen-spread — a spread `...` (three touching Dots) puts the next word in value position for the fallback", () => {
  // lex.scrml munchDot lexes a spread as THREE Dots (no ellipsis token), so genWantsOperand's old `...` entry never
  // matched and a word after a spread stopped the fallback inside the author's array (the refusal cut at `[0, ...`,
  // the rest of the head and body read as code, the markup's E-SCOPE-001 lost). genSpreadEndsAt reads a spread as
  // isSpread does: three Dots, each touching the next. pa-ruled S490-gen-refusal-extent-own-braces: a refusal SHALL hide
  // no diagnostic outside the author's own construct on well-formed input.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const whole = (decl) => {
    const src = R(decl);
    expect(shown(src).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
    expect(errs(src).find((d) => d.code === UNS).message).toContain(READ);
  };
  const first = (src) => { const e = errs(src)[0]; return src.slice(e.span.start, e.span.end); };
  test("the gap's probe: a line-start `if` expression after a spread — one refusal through the body, every later error kept", () => {
    whole("function* g(xs: int[] = [0, ...\nif (c) { as } else { bs }]) {\n  yield 1;\n}");
  });
  // (`match` passed on base too: the line-start stop exempts it, isMatchKw — kept as a guard.)
  test("twins: `given`, a named `function`, `match` and a named `fn` after a spread", () => {
    whole("function* g(xs: int[] = [0, ...\n    given x { 1 => 2, else => 3 }]) {\n  yield 1;\n}");
    whole("function* g(xs: Fn[] = [0, ...\n    function inner(x: int) -> int { return x; }]) {\n  yield 1;\n}");
    whole("function* g(xs: int[] = [0, ...\n    match x { _ :> ys }]) {\n  yield 1;\n}");
    whole("function* g(xs: Fn[] = [0, ...\n    fn inner(x: int) -> int { return x; }]) {\n  yield 1;\n}");
  });
  test("a spread then a named `function` on the SAME line (the mid-line named-function stop) is the spread's operand", () => {
    whole("function* g(xs: Fn[] = [0, ... function inner(x: int) -> int { return x; }]) {\n  yield 1;\n}");
  });
  // Not a spread. s492-gen-expr changed what follows a lone `.`: a word right after a member `.` / `?.` is a member NAME
  // (genMemberNameAt) and no stop fires there — so the forms below that END in a member Dot are now ONE refusal (`mem`),
  // and only a range token before the word still stops the fallback (`cut`). A spread misread as one of them (a mutant
  // of genSpreadEndsAt) is told apart by a word that begins NO expression (`const`): after a spread it is a declaration
  // word and stops the fallback (genValueKwAt exempts only expression-starting words), after a member dot it is a name.
  const cut = (head) => {
    const src = R(`function* g(xs: int[] = [0, ${head}\nif (c) { as } else { bs }]) {\n  yield 1;\n}`);
    expect(first(src)).toBe(`function* g(xs: int[] = [0, ${head}`);
    expect(shown(src)).toContain(T031);
  };
  const mem = (head, word) => whole(`function* g(xs: int[] = [0, ${head}\n${word}]) {\n  yield 1;\n}`);
  test("a lone `.` (member access `a.`) wants a NAME: a line-start `if` / `const` after it is the member's name (s492-gen-expr)", () => {
    mem("a.", "if");
    mem("a.", "const");     // kills "a spread accepts one Dot"
    whole("function* g(xs: Fn[] = [0, a. function inner(x: int) -> int { return x; }]) {\n  yield 1;\n}");
  });
  test("two dots (`..`, one DotDot token — a range, §49.2.5, is no value) and `1..` are not a spread: the stops stand", () => {
    cut("..");
    cut("1..");
    cut(". ..");
  });
  test("dots with a gap between them (`. . .`, `.. .`) are not a spread: the word after the last Dot is a member name", () => {
    mem(". . .", "if");
    mem(". . .", "const");  // kills "drop adjacency"
    mem(".. .", "const");
  });
  test("a third dot after a GAP (`... .`: the last three are Dot, Dot, gap, Dot) is not a spread: both pairs must touch", () => {
    mem("... .", "if");
    mem("... .", "const");  // kills "drop the second adjacency"
  });
  test("two touching Dots after an optional chain (`a?...` lexes `?.`, `.`, `.`) are not a spread: all three must be Dots", () => {
    // (The mirror case — a gap before two touching Dots — has no lexing: munchDot makes a `.` a Dot only when it begins
    // a `...` run or follows a `.`, so a Dot touching the Dot after it either begins a run (then the token after the pair
    // is a Dot, not a word) or touches the token before it.)
    mem("a?...", "if");
    mem("a?...", "const");  // kills "accept two Dots" and "accept `?.` as the spread's first Dot" (s492-gen-expr item 3)
    mem("a?..", "const");
  });
  test("s492-gen-expr item 3 — `x.y.⏎word`: the middle token must be a Dot too (a member chain is no spread)", () => {
    mem("x.y.", "const");   // kills "drop the middle-Dot check in genSpreadEndsAt"
    mem("x.y.", "if");
  });
  test("a spread's operand that begins no expression (`...⏎const`) still stops the fallback: after a spread the word is a value, not a name", () => {
    const src = R("function* g(xs: int[] = [0, ...\nconst]) {\n  yield 1;\n}");
    expect(first(src)).toBe("function* g(xs: int[] = [0, ...");
  });
});

// ---- s492-gen-expr (g-boot-gen-fallback-member-name-stops-s492) — a word after a member dot is a NAME -------------
describe("s492-gen-expr — a word right after a member `.` / `?.` is a member name: no fallback stop fires there", () => {
  // Keyword-named members are legal (g-boot-keyword-named-member-s481). Before, a line-start `if` / `given` / `function`
  // after a line-ending `e.` stopped the generator fallback inside the author's default: the refusal was cut at `e.`,
  // the rest read as code, its `yield` refused again and the markup's E-SCOPE-001 lost (the D28 `yield` row).
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const whole = (decl) => {
    const src = R(decl);
    expect(shown(src).sort()).toEqual([UNS + "@" + decl, "E-SCOPE-001@undeclaredQ", "E-TYPE-031@\"s\""].sort());
  };
  const G = (d) => `function* g(xs: int[] = ${d}) {\n  yield 1;\n}`;
  test("`e.⏎if`, `e.⏎given`, `e.⏎function`, `e.⏎const`, `e.⏎return` inside the default's array (the line-start stop)", () => {
    for (const w of ["if", "given", "function", "const", "return", "fn"]) whole(G(`[0, e.\n${w}]`));
  });
  test("after `?.` too (`e?.⏎if`, `e?.⏎const`)", () => {
    whole(G("[0, e?.\nif]"));
    whole(G("[0, e?.\nconst]"));
  });
  test("a member named `function` before a name on the same line (the mid-line named-function stop)", () => {
    whole(G("[0, e.function inner]"));
  });
  test("a member named `function` / `fn` times a value (`e.function * k`, the generator-head stop), on the dot's line and the next", () => {
    whole(G("[0, e.function * k]"));
    whole(G("[0, e.\nfunction * k]"));
    whole(G("[0, e.fn * k]"));
  });
  test("with no group open: a return type `-> e.⏎if` (the statement-word and line-start stops)", () => {
    whole("function* g(a: int) -> e.\nif {\n  yield 1;\n}");
  });
  test("in the parameter list: a type `x.⏎const`", () => {
    whole("function* g(a: x.\nconst, b: int = 1) {\n  yield 1;\n}");
  });
});

// ---- s492-gen-expr r2 (#2480 S239 review LOW F1) — a member dot does not swallow a later DECLARATION -----------------
describe("s492-gen-expr r2 — after a dangling member dot, a declaration word before a binding name still stops the fallback (genMemberDeclAt)", () => {
  // genMemberNameAt made every word after a member `.` / `?.` a NAME, so on a MALFORMED head left dangling at the dot
  // (`function* g() -> e.`) the next line's `function next() { … }` was swallowed into the refusal and its own
  // diagnostics were lost (base kept them). `e.function next` is never well-formed (a member then a bare name), so the
  // stop stands there: with no group open anywhere (and a statement word before `(`, and a named generator's head);
  // inside the author's brackets only at a line start. The in-bracket member readings (#2465's pins) stay whole.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const NX = "function next() -> int {\n  const q: int = \"nx\";\n  return 1;\n}";
  const NXE = "E-TYPE-031@\"nx\"";
  const first = (src) => { const e = errs(src).find((d) => d.code === UNS); return src.slice(e.span.start, e.span.end); };
  // the refusal ends at the dangling dot, and the later declaration's error, the next one's and the markup's are kept
  const cut = (head, rest, own) => {
    const src = R(`${head}\n${rest}`);
    expect(first(src)).toBe(head);
    expect(shown(src).sort()).toEqual([UNS + "@" + head, Q, T031, own].sort());
  };
  test("no group open — `-> e.⏎function next`, `-> e?.⏎function next`, `-> e.⏎const k`, `-> e.⏎if (c)` (review k_ret_*)", () => {
    cut("function* g() -> e.", NX, NXE);                                           // k_ret_dot_then_decl
    cut("function* g() -> e?.", NX, NXE);                                          // k_ret_optdot_then_decl
    cut("function* g() -> e.", "const k: int = \"kk\";", "E-TYPE-031@\"kk\"");      // k_ret_dot_then_const
    cut("function* g() -> e.", "if (true) { const k: int = \"kk\"; }", "E-TYPE-031@\"kk\"");   // k_ret_dot_then_if
    cut("function* g() -> e.", "let k: int = \"kk\";", "E-TYPE-031@\"kk\"");
    cut("function* g() -> e.", NX.replace("function", "fn"), NXE);
    cut("function* g() -> e.", "server " + NX, NXE);                              // `server` before `function` (namedFnAt)
  });
  test("no group open — a later generator declaration keeps its own refusal (k_ret_dot_then_decl_body)", () => {
    const h = "function* h() {\n  yield 1;\n}";
    const src = R(`function* g() -> e.\n${NX}\n${h}`);
    expect(shown(src).sort()).toEqual([UNS + "@function* g() -> e.", UNS + "@" + h, Q, T031, NXE].sort());
  });
  test("no group open — a NAMED generator's head after the dot (`-> e.⏎function* next()`) is the next declaration", () => {
    const h = "function* next() {\n  yield 1;\n}";
    const src = R(`function* g() -> e.\n${h}`);
    expect(shown(src).sort()).toEqual([UNS + "@function* g() -> e.", UNS + "@" + h, Q, T031].sort());
  });
  test("in a default (a group open) — a LINE-START `function next` after the dot (k_default_dot_then_decl, k_expr_default_dot_then_decl)", () => {
    // (the head is left unclosed: the parse cascade after it is the r8 LOW-1 leak, as on base — the file is refused)
    for (const head of ["function* g(a: int = e.", "const g = function* (a: int = e."]) {
      const src = R(`${head}\n${NX}`);
      const gen = head.startsWith("const") ? head.slice("const g = ".length) : head;
      expect(first(src)).toBe(gen);
      expect(shown(src)).toContain(NXE);
      expect(shown(src)).toContain(T031);
    }
  });
  test("twins that stay member names: on the dot's line in a group, a line-start word before no binding name, `e.⏎function * k` in a group", () => {
    const G = (d) => `function* g(xs: int[] = ${d}) {\n  yield 1;\n}`;
    const whole = (decl) => expect(shown(R(decl)).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
    whole(G("[0, e.function inner]"));                  // same line, in a group (kills "drop the line-start / no-group condition")
    whole(G("[0, e.function next() -> int { return 1; }]"));
    whole("function* g(xs: Fn[] = [0, a. function inner(x: int) -> int { return x; }]) {\n  yield 1;\n}");
    whole(G("[0, e.\nif]"));                            // kills "drop the binding-name condition" (in a group)
    whole(G("[0, e.\nif (c)]"));                        // a `(` gives way only with no group open: `e.if(c)` is a call
    whole(G("[0, e.\nfunction * k]"));
    whole("function* g(a: int) -> e.\nif {\n  yield 1;\n}");   // no group, `if {` (kills "drop the binding-name condition")
    whole("function* g(a: x.\nconst, b: int = 1) {\n  yield 1;\n}");
  });
});

// ---- s492-gen-expr r3 (#2480 S239 re-review LOW F1-b) — `as` before a spaced `.` / `/` is the OPERATOR (the cast before a `.`), not a binding name ----
describe("s492-gen-expr r3 — a keyword-named member cast across a line break (`e.⏎type as .K`) stays whole; `as` as a binding name still gives way", () => {
  // genMemberDeclAt (r2) read the contextual name `as` as the BINDING NAME after a declaration word, so the well-formed
  // cast `e.⏎type as .K` (the member `e.type`, §7.2; cast to the bare variant `.K`, §14.12.6.2) was cut at `e.` in a
  // default: its body was read as code, the `yield` refused again and the markup's E-SCOPE-001 lost (r1 kept it whole;
  // base cut it too). §14.12.6.2 "adjacency decides": `as` before a SPACED `.` / `/` is the operator (genCastAsAt; a cast before a `.`); touching,
  // or before anything else (`as =`, `as:`, `as(`), it is the name — and `e.const as = 1` is malformed, so that still cuts.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const B = "{\n  yield 1;\n}";
  const whole = (decl) => expect(shown(R(decl)).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
  const first = (src) => { const e = errs(src).find((d) => d.code === UNS); return src.slice(e.span.start, e.span.end); };
  test("the review's f_*_as cases: `type` / `const` / `if` / `return` / `let` as the member, in a default and an array element", () => {
    for (const w of ["type", "const", "if", "return", "let"]) whole(`function* g(k: K = e.\n${w} as .K) ${B}`);   // f_def_*_as
    whole(`function* g(xs: K[] = [e.\ntype as .K]) ${B}`);                                                       // f_arr_type_as
    whole(`function* g(k: K = e.type as .K) ${B}`);                                                              // f_sameline_type_as
    whole(`function* g(k: K = e\n.type as .K) ${B}`);                                                            // f_def_type_as_nl2
    whole(`function* g() -> e.\ntype as .K ${B}`);                                                                // f_noGroup_type_as
  });
  test("a generator EXPRESSION's default (f_expr_def_type_as): the expression is refused whole and the next line's error is kept", () => {
    const gen = `function* (k: K = e.\ntype as .K) ${B}`;
    const src = R(`const g = ${gen};\nconst zz: int = undeclaredZ;`);
    expect(shown(src).sort()).toEqual([UNS + "@" + gen, "E-SCOPE-001@undeclaredZ", Q, T031].sort());
  });
  test("`as` the operator, not a binding name (§14.12.6.2): the cast across a line break `as⏎.K`, a spaced `/` beginning a regular-expression literal `as /re/` (no cast — malformed, but no name), a member named `function` cast", () => {
    whole(`function* g(k: K = e.\ntype as\n.K) ${B}`);
    whole(`function* g(k: K = e.\ntype as /re/) ${B}`);
    whole(`function* g(k: K = e.\ntype as . K) ${B}`);          // a spaced `.` TOKEN (not a `.K` bare variant) after `as`
    whole(`function* g(k: K = e.\ntype as /\n2) ${B}`);         // a spaced `/` at a line end: the one-character `/` token
    whole(`function* g(k: K = e.\ntype as /* c */ .K) ${B}`);   // a comment between `as` and `.` is a separation too
    whole(`function* g(k: K = e.\nfunction as .K) ${B}`);      // namedFnAt's `function as` — the cast, not a head named `as`
    whole(`function* g() -> e.\nfunction as .K ${B}`);
  });
  test("malformed twins still cut: `as` a BINDING name — touching `as.x`, `as =`, `as:`, `as(`", () => {
    const head = "function* g(k: K = e.";
    for (const rest of ["type as.x) " + B, "const as = 1) " + B]) {
      const src = R(`${head}\n${rest}`);
      expect(first(src)).toBe(head);
      expect(shown(src)).toContain(T031);
    }
    const cut = (rest, own) => {
      const src = R(`function* g() -> e.\n${rest}`);
      expect(shown(src).sort()).toEqual([UNS + "@function* g() -> e.", Q, T031, own].sort());
    };
    cut("const as: int = \"kk\";", "E-TYPE-031@\"kk\"");
    cut("function as() -> int {\n  const q: int = \"nx\";\n  return 1;\n}", "E-TYPE-031@\"nx\"");
  });
});

// ---- s492-gen-expr r3 — pins for the r2 re-review's surviving mutants (O1–O4, O6) --------------------------------------
describe("s492-gen-expr r3 — pins for the r2 re-review's surviving mutants", () => {
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const B = "{\n  yield 1;\n}";
  const whole = (decl) => expect(shown(R(decl)).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
  test("O1 — a CONTEXTUAL binding name (`from`, `match`, `as` — Keyword tokens) after the declaration word gives way like an identifier", () => {
    for (const rest of ["const from: int = \"kk\";", "let match: int = \"kk\";", "const as: int = \"kk\";"]) {
      const src = R(`function* g() -> e.\n${rest}`);
      expect(shown(src).sort()).toEqual([UNS + "@function* g() -> e.", Q, T031, "E-TYPE-031@\"kk\""].sort());
    }
  });
  test("O2 — with no group open, only a STATEMENT word before `(` gives way: `fn (a)`, `type (a)` stay the member's", () => {
    whole(`function* g() -> e.\nfn (a) ${B}`);
    whole(`function* g() -> e.\ntype (a) ${B}`);
  });
  test("O3 — with no group open, an ANONYMOUS `function* (` after the dot is no generator head: it stays the member's", () => {
    whole(`function* g() -> e.\nfunction* () ${B}`);
    whole(`function* g() -> e.\nfunction* (a: int) ${B}`);
  });
  test("O4 — the line start is measured from the DOT: a leading-dot `e⏎.function next` / `e⏎.const k` in a group stays the member's", () => {
    whole(`function* g(xs: int[] = [0, e\n.function next]) ${B}`);
    whole(`function* g(a: int = e\n.const k) ${B}`);
  });
  test("O6 — `recoveredCall` is only a call of a REFUSED callee: an untyped constant holding an ordinary call keeps its report", () => {
    const d = errs(P("${\nfunction f() { return 1; }\nconst r = f();\n}\n<p>x</p>"));
    expect(d.some((x) => x.code === UNS && x.message.includes("the type of the file-scope constant `r` is not known"))).toBe(true);
  });
});

// ---- s492-gen-head (#2480 r3 review follow-ups) — a line-leading bare variant / regex continues a generator head ----------
describe("s492-gen-head — a line-leading bare variant `.K` or regular expression continues a generator head with no group open (§7.2.2 rule 4)", () => {
  // genHeadGoesOn's line-start continuations held the `.` token but not the bare-variant token `.K` — the lexer's spelling
  // of a `.` in value position (after `as`, `is`, `=`, …) — nor a RegexLit. §7.2.2 rule 4: "a line break SHALL NOT end,
  // continue or separate a statement … it is whitespace to the grammar"; its "a line that starts with an operator, `.`,
  // `?.`, `?` or `:` continues the expression on the line above" follows from that and is no limit (its Hazard names `/`
  // as a joining line start; its last sentence, with §14.12.6.2, has a `/` after `as` separated by a line break begin a
  // regular expression). So a no-group head `-> e.⏎type as⏎.K` / `-> e.⏎type as⏎/re/` was cut at `as`: its body read as
  // code, the `yield` refused again, the markup's E-SCOPE-001 lost. Both tokens come from the lexer only where
  // regexAllowedAfter says the token before does not end a value: after an Ident, a literal, a `)` / `]` / `}` or a value
  // keyword the `/` is division and the `.` a member dot, so THIS arm never stretches the head there (the line-start
  // list's own `.` entry does: `-> int⏎.K;`, `-> { a: int }⏎.K;` are swallowed whole, as at base). After a `>` closing a
  // type argument or a non-value keyword (`-> void`, the realistic case; `not`) the head CAN be complete, yet a
  // line-leading `/re/` / `.K` is still taken into it: right with a body (pinned below, r3), and on a BODYLESS
  // (malformed) head an ACCEPTED trade-off — a following regex / bare-variant statement is swallowed (pinned below).
  // pa-ruled S490-gen-refusal-extent-own-braces.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const B = "{\n  yield 1;\n}";
  const whole = (decl) => expect(shown(R(decl)).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
  test("the review's cases: `as` then a line break then `.K`, with no group open — one refusal, every later error kept", () => {
    whole(`function* g() -> e.\ntype as\n.K ${B}`);
    whole(`function* g() -> e.type as\n.K ${B}`);
    whole(`function* g() -> e.\nconst as\n.K ${B}`);
    whole(`function* g() -> x as\n.K ${B}`);
  });
  test("not only after `as`: a `.K` line after `is` (a variant test) goes on too; a `.` token line already did", () => {
    whole(`function* g() -> x is\n.K ${B}`);
    whole(`function* g() -> e.\ntype is\n.K ${B}`);
    whole(`function* g() -> x\n.K ${B}`);          // `.K` after a name is the `.` token then a name (unchanged)
  });
  test("a line-leading REGULAR EXPRESSION continues the head too (a newline is whitespace): `as⏎/re/` reads as `as /re/` does — one refusal", () => {
    // `as /re/` is no cast target — malformed — but the same-line form and the in-group form (Q5 below) are one refusal,
    // and a line break SHALL NOT separate them
    whole(`function* g() -> e.\ntype as\n/re/ ${B}`);
    whole(`function* g() -> e.type as\n/re/ ${B}`);
    whole(`function* g() -> x as\n/re/ ${B}`);
    whole(`function* g() -> e.type as /re/ ${B}`);   // the same-line comparator
  });
  test("not only after `as`: a regular-expression line goes on after any token the lexer opens a regex after (`*`, `?`, `is`)", () => {
    // the lexer emits a RegexLit only where regexAllowedAfter wants an operand, so the arm needs no previous-token test
    whole(`function* g() -> x *\n/re/ ${B}`);
    whole(`function* g() -> x ?\n/re/ ${B}`);
    whole(`function* g() -> x is\n/re/ ${B}`);
  });
  test("F2 — a `.K` line goes on after a PUNCTUATION token the previous-token list lacks (`>` closing a type argument, `+`, `?`)", () => {
    whole(`function* g() -> Tape<int>\n.K ${B}`);
    whole(`function* g() -> x +\n.K ${B}`);
    whole(`function* g() -> x ?\n.K ${B}`);
  });
});

describe("s492-gen-head r3 (#2490 S239 r2 review F1) — a regex line after a COMPLETE head (`>`, `not`), across blank lines and comments, with flags", () => {
  // regexAllowedAfter is true after `>` (GreaterThan) and after every non-value keyword, `not` included, so a head that
  // is complete at the line break — `-> Tape<int>`, `-> int | not` — still takes a line-leading RegexLit. With a body
  // after it that is the right reading (one head, as on one line); these pin it (the review's S1: no regex after `>` /
  // `not`; S4: a regex only after a keyword, `*` or `?`). The arm has no line-distance test (S2: only on the very next
  // line) and no spelling test (S3: unflagged only).
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const B = "{\n  yield 1;\n}";
  const whole = (decl) => expect(shown(R(decl)).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
  test("S1 / S4 — after a `>` closing a type argument and after `not`, a regex line with a body is one head", () => {
    whole(`function* g() -> Tape<int>\n/re/ ${B}`);
    whole(`function* g() -> int | not\n/re/ ${B}`);
  });
  test("S2 — a blank line, or a comment on its own line, between `as` and the regex line: still one head (whitespace)", () => {
    whole(`function* g() -> x as\n\n/re/ ${B}`);
    whole(`function* g() -> x as\n// c\n/re/ ${B}`);
    whole(`function* g() -> x as\n/* c */\n/re/ ${B}`);
  });
  test("S3 — a FLAGGED regex line `/re/gi` is one head too", () => {
    whole(`function* g() -> x as\n/re/gi ${B}`);
  });
  test("the accepted trade-off: on a BODYLESS (malformed) head ending in `>`, a following regex statement is swallowed into the refusal", () => {
    // function* g() -> Tape<int>⏎/re/.test("s") ? f() : h(); — the refusal runs through the statement, so the
    // E-SCOPE-001 at `f` and `h` is not reported (base: refused at the head and at `/re/`, both kept). The line start
    // cannot see that no body follows; a generator declaration with no body is malformed. Same as `-> Tape<int>⏎.K;`.
    const d = `function* g() -> Tape<int>\n/re/.test("s") ? f() : h();\nconst zz: int = undeclaredZ;`;
    expect(shown(R(d)).sort()).toEqual([
      UNS + `@function* g() -> Tape<int>\n/re/.test("s") ? f() : h()`, "E-SCOPE-001@undeclaredZ", Q, T031,
    ].sort());
  });
  test("the accepted trade-off: on a BODYLESS (malformed) head ending in `>`, a following `.K` statement is swallowed into the refusal", () => {
    // function* g() -> Tape<int>⏎.K; (a_gt_generic_nobody) (a `.K` line, kept beside its regex sibling) — the refusal
    // runs through the statement, so the statement's E-STMT-NO-EFFECT and E-TYPE-VARIANT at `.K` are not reported
    // (base 017c8d333: refused at the head alone, both kept). The line start cannot see that no body follows; a
    // generator declaration with no body is malformed. The next statement's error is kept.
    const d = `function* g() -> Tape<int>\n.K;\nconst zz: int = undeclaredZ;`;
    expect(shown(R(d)).sort()).toEqual([
      UNS + `@function* g() -> Tape<int>\n.K`, "E-SCOPE-001@undeclaredZ", Q, T031,
    ].sort());
  });
});

describe("s492-gen-head — `as` before a spaced `/` and an UNTERMINATED regular expression (malformed input, pinned)", () => {
  // genCastAsAt counts a multi-character RegexLit after a spaced `as /` even when it is unterminated: the lexer's scan
  // runs to the end of the line, so the token swallows the `)` / `{` written after it, the refusal's extent ends inside
  // the body, and the next declaration reads a stray `}`. Counting only a TERMINATED literal was measured and is worse
  // (the refusal is cut at `e.`, the swallowed brackets are read as code, and the markup's E-SCOPE-001 is lost too).
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const B = "{\n  yield 1;\n}";
  test("`as / 2) {` and `as /= 2) {`: the refusal runs to the `yield` line, E-PARSE-TRAILING at the next declaration, the markup's E-SCOPE-001 kept", () => {
    for (const w of ["type as / 2", "let as /= 2", "type as /[/"]) {
      const src = R(`function* g(k: K = e.\n${w}) ${B}`);
      expect(shown(src)).toEqual([UNS + `@function* g(k: K = e.\n${w}) {\n  yield 1;`, "E-PARSE-TRAILING@function", Q]);
    }
  });
  test("a TERMINATED literal — `as / 2 /`, a `/` inside a class `as /[/]/` — is read whole", () => {
    for (const w of ["type as / 2 /", "type as /[/]/"]) {
      const d = `function* g(k: K = e.\n${w}) ${B}`;
      expect(shown(R(d)).sort()).toEqual([UNS + "@" + d, Q, T031].sort());
    }
  });
});

describe("s492-gen-head — pins for the #2480 r3 review's surviving mutants Q5 and Q7", () => {
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  const B = "{\n  yield 1;\n}";
  const whole = (decl) => expect(shown(R(decl)).sort()).toEqual([UNS + "@" + decl, Q, T031].sort());
  test("Q5 — a regular expression after `as` on the NEXT line still makes `as` the operator (§14.12.6.2: a line break separates)", () => {
    whole(`function* g(k: K = e.\ntype as\n/re/) ${B}`);
    whole(`function* g(k: K = e.\nconst as\n/re/g) ${B}`);
  });
  test("Q7 — only `as` is the operator: `return match .A { … }` and `const of .K` / `const match .K` after a member dot still give way", () => {
    const head = "function* g(k: K = e.";
    const src = R(`${head}\nreturn match .A { .A :> 1 }) ${B}`);
    expect(shown(src)).toContain(UNS + "@" + head);
    expect(shown(src)).toContain(T031);
    expect(shown(src)).not.toContain(Q);
    for (const w of ["const of .K", "const match .K"]) {
      const s = R(`function* g(a: int = e.\n${w}) ${B}`);
      expect(shown(s).sort()).toEqual([UNS + "@function* g(a: int = e.", UNS + "@yield", "E-TYPE-VARIANT@.K", T031].sort());
    }
  });
});

// ---- s492-gen-expr (g-boot-gen-expression-not-refused-whole-s492) — a generator EXPRESSION is refused whole ----------
describe("s492-gen-expr — a generator EXPRESSION (`function* (…) { … }`, `fn* …`) is refused once, by name, over its whole extent", () => {
  // §7.5: a function "declaration or expression — named or anonymous, … generator (`function*`)". Before, the
  // expression reader read `function* (…) { … }` as the name `function` times a group: with a `yield` in the body, the
  // named-refusal table's `yield` row fired (refusals.scrml) and dropped every cascade-code error file-wide — the
  // markup's E-SCOPE-001 below was LOST; with no `yield`, a cascade blaming `function` and a `)`. Now the expression
  // gets the declaration's extent (genFnEndAt — the function-head reader, then the body's brace match) and a Recovered
  // value. pa-ruled S490-gen-refusal-extent-own-braces: a refusal SHALL hide no diagnostic outside the author's own
  // construct on well-formed input.
  const OKE = "function okE() -> int { const bad: int = \"s\"; return 1; }";
  const T031 = "E-TYPE-031@\"s\"";
  const Q = "E-SCOPE-001@undeclaredQ";
  const EXPR = /so the whole function expression is refused and its body is not read$/;
  const RUN = "function run(x: int) -> int { return x; }\n";
  const R = (decl) => P(`\${\n${decl}\n${OKE}\n}\n<p>\${undeclaredQ}</p>`);
  // `decl` holds the generator expression `gen`; the refusal is over `gen` exactly, proven (no note), and every later
  // diagnostic (`extra`, the next declaration's E-TYPE-031, the markup's E-SCOPE-001) is kept
  const ge = (decl, gen, extra = []) => {
    const src = R(decl);
    expect(shown(src).sort()).toEqual([UNS + "@" + gen, Q, T031, ...extra].sort());
    expect(errs(src).find((d) => d.code === UNS).message).toMatch(EXPR);
  };
  const Y = "function* () {\n  yield 1;\n}";
  const YN = "function* inner() {\n  yield 1;\n}";
  const ONE = "function* () { yield 1; }";
  test("a `const` / `let` / typed `const` initialiser", () => {
    ge(`const g = ${Y};`, Y);
    ge(`let g = ${Y};`, Y);
    ge(`const g: int = ${Y};`, Y);
    ge(`const g = ${YN};`, YN);   // (base: E-STMT-MISSING-SEMICOLON beside the `yield` row)
  });
  test("a call argument — anonymous, named, and not the first", () => {
    ge(`${RUN}const n: int = run(${Y});`, Y);
    ge(`${RUN}const n: int = run(${YN});`, YN);
    ge(`function run2(a: int, x: int) -> int { return x; }\nconst n: int = run2(1, ${Y});`, Y);
  });
  test("an array element and an object field", () => {
    ge(`const a: int[] = [${Y}];`, Y);
    ge(`type O:struct = { run: int }\nconst o: O = { run: ${ONE} };`, ONE);
  });
  test("a `return` operand and either ternary arm", () => {
    ge(`function mk() -> int {\n  return ${Y};\n}`, Y);
    // (base, first arm: no refusal at all — E-PARSE-EXPR, E-PARSE-EXPECTED ×4, E-PARSE-TRAILING, E-SCOPE-001 `function`)
    ge(`const c: bool = true;\nconst g: int = c ? ${ONE} : 2;`, ONE);
    ge(`const c: bool = true;\nconst g: int = c ? 2 : ${ONE};`, ONE);
  });
  test("`fn*`, anonymous and named", () => {
    ge("const g = fn* () {\n  yield 1;\n};", "fn* () {\n  yield 1;\n}");
    ge("const g = fn* inner() {\n  yield 1;\n};", "fn* inner() {\n  yield 1;\n}");
  });
  test("a body with NO `yield` is refused by name too (base: E-PARSE-EXPR at `)`, E-SCOPE-001 `function`)", () => {
    const n = "function* () {\n  return 1;\n}";
    ge(`const g = ${n};`, n);
    ge(`${RUN}const n: int = run(${n});`, n);
    ge("const g = fn* () {\n  return 1;\n};", "fn* () {\n  return 1;\n}");
  });
  test("an error INSIDE the body is the refused construct's own (not read), and a head with types is proven", () => {
    const e = "function* () {\n  const z: int = \"inner\";\n  yield z;\n}";
    ge(`const g = ${e};`, e);
    const h = "function* (a: int, b: string) -> int {\n  yield 1;\n}";
    ge(`const g = ${h};`, h);
  });
  test("every unrelated error after it survives: a typo, a second generator, no `;` after it", () => {
    ge(`const g = ${Y};\nconst zz: int = undeclaredZ;`, Y, ["E-SCOPE-001@undeclaredZ"]);
    ge(`const g = ${Y}\nconst zz: int = undeclaredZ;`, Y, ["E-SCOPE-001@undeclaredZ"]);
    const src = R(`const g = ${Y};\nconst h = ${Y};`);
    expect(shown(src).sort()).toEqual([UNS + "@" + Y, UNS + "@" + Y, Q, T031].sort());
  });
  test("a head the reader does not read (a default `= 1`) takes the declaration's fallback: still one refusal through the body", () => {
    const d = "function* (a: int = 1) {\n  yield 1;\n}";
    const src = R(`const g = ${d};`);
    expect(shown(src).sort()).toEqual([UNS + "@" + d, Q, T031].sort());
    expect(errs(src).find((x) => x.code === UNS).message).toContain(READ);
  });
  test("r2 (NIT N2): an IIFE `(function* () { … })()` — the call of the refused value is not refused again; its arguments are read", () => {
    ge(`(${Y})();\nconst zz: int = undeclaredZ;`, Y, ["E-SCOPE-001@undeclaredZ"]);
    ge(`(${Y})(undeclaredArg);`, Y, ["E-SCOPE-001@undeclaredArg"]);   // (a30b8e63d: a second refusal, the argument unread)
    ge("(fn* () {\n  yield 1;\n})(1);", "fn* () {\n  yield 1;\n}");
    // an untyped `const` holding the call gets no "write the type" report for the refused callee (recoveredCall)
    ge(`const r = (${Y})();`, Y);
    ge(`const r: int = (${Y})();`, Y);
    ge(`function m() -> int {\n  const r = (${Y})();\n  return 1;\n}`, Y);
  });
  test("r2 (NIT N2): any Recovered callee — a refused regex literal `(/re/)()` — likewise; a call of a value that is NOT refused still is", () => {
    const src = R("const r = (/re/)();");
    expect(shown(src).sort()).toEqual([UNS + "@/re/", Q, T031].sort());
    expect(shown(R("(1)();"))).toContain(UNS + "@(1)()");
  });
  test("RESIDUAL (not this construct): a `yield` in a PLAIN function still fires the D28 `yield` row and drops the markup's E-SCOPE-001 (g-boot-plain-fn-yield-row-drops-scope-s492)", () => {
    expect(shown(R("function h() -> int {\n  yield 1;\n  return 1;\n}"))).toEqual([UNS + "@yield", T031]);
  });
});
