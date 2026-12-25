// analyze-h-s489.test.js — lane s489-analyze-h: analyze.scrml follow-ups of #2364 (its r1 review) and two S489 items.
//
// SPEC:
//   §14.13.2 "only a `string`, `int`, `number`, `bool` or unit enum value has one honest text" — E-TEXT-NON-PRIMITIVE.
//   §45.3    "`==` between incompatible types is a compile error … E-EQ-001".
//   §66.3    O19 (ruled S488): a declaration with fields has no scalar own value — E-DECL-OWN-VALUE-BESIDE-FIELDS,
//            reported where it is declared.
//   §7.3     (S440 PA reading, flagged for veto) "a spread argument at the call site is not counted (arity is unchecked
//            for that call)"; §7.5 rest parameters (not built: g-boot-call-spread-s477).
//   §7.2.1   Amendment S489 (S440 JS-WAT ruling #4): `this` → E-THIS-NOT-IN-SCRML, `arguments` in a function body →
//            E-ARGUMENTS-NOT-IN-SCRML, the host global `Promise` as a value → E-PROMISE-NOT-IN-SCRML — "reported once,
//            at the construct"; "a member name (`x.this`), an object-literal or destructuring key, a struct field … a
//            string … do not fire"; "Code inside `_{ }` foreign code is opaque"; in a `^{ }` body `Promise` and
//            `arguments` are E-META-001 "and these codes are not also reported".
//
// Every pin below is red on base (origin/main 1e8d39055) unless it says "control", or pins a mutant only (item 3).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const errsOf = (files) => frontEnd(mods, files, ENTRY).diags.filter((d) => d.severity === "Error");
const errs = (src) => errsOf([{ path: ENTRY, src }]);
const codes = (src) => errs(src).map((d) => d.code);
const prog = (b) => `<program>\n${b}\n</program>\n`;
const TXT = "E-TEXT-NON-PRIMITIVE";
const U = "E-BOOTSTRAP-UNSUPPORTED";
const Q = "E-EQ-001";
const O19 = "E-DECL-OWN-VALUE-BESIDE-FIELDS";
const at = (src, d) => src.slice(d.span.start, d.span.end);
const fnT = (e) => "${ fn f() -> string { return `v=${" + e + "}`; } }\n<p>x</p>";
const txt = (src) => {
  const r = errs(src).filter((d) => d.code === TXT);
  expect(r.length).toBe(1);
  return r[0].message;
};

// item 1 — #2364 r1 LOW-1: the E-TEXT-NON-PRIMITIVE hint named the declaration's FIRST field whatever it was — a
// `:struct` child or a tape, itself no text. It names the first field with one honest text, else none.
describe("item 1: the E-TEXT-NON-PRIMITIVE hint names a field that has one honest text", () => {
  test("a `:struct` child field first (unbuilt, untrusted): the hint skips it and names `title`", () => {
    const CFG = "<cfg:struct>\n<sub:struct>\n</>\nlet <title:string=\"t\"/>\n</>\n";
    expect(txt(prog(CFG + "<p>${@cfg}</p>"))).toContain("Interpolate one of its fields (such as `title`), a `scrml:format` call");
    expect(txt(prog(CFG + fnT("@cfg")))).toContain("Interpolate one of its fields (such as `title`), a `scrml:format` call");
  });
  test("a tape attribute first: the hint names `name`, never `tags`", () => {
    const m = txt(prog("<sw tags:string[]=[] name:string=\"a\"/>\n<p>${@sw}</p>"));
    expect(m).toContain("(such as `name`)");
    expect(m).not.toContain("`tags`");
  });
  test("a maybe field is skipped too; no field with one text: \"one of its fields\", naming none", () => {
    expect(txt(prog("<sw a:string | not=not b:int=1/>\n<p>${@sw}</p>"))).toContain("(such as `b`)");
    const m = txt(prog("<sw tags:string[]=[] c:string | not=not/>\n<p>${@sw}</p>"));
    expect(m).toContain("Interpolate one of its fields, a `scrml:format` call");
  });
  test("a unit enum field has one text and is named (the first field, `xs`, a tape, is not)", () => {
    const m = txt("type Ph:enum = { A, B }\n" + prog("<sw xs:int[]=[] ph:Ph=Ph.A/>\n<p>${@sw}</p>"));
    expect(m).toContain("(such as `ph`)");
  });
});

// item 2 — #2364 r1 LOW-2: an O19 declaration's read was refused again in a template slot (markup text already skipped
// it): one report, where it is declared.
describe("item 2: an O19 declaration read in a template slot is reported once, where declared", () => {
  test("`` `v=${@sw}` `` of `<sw:int=0 n:int=1/>`: only E-DECL-OWN-VALUE-BESIDE-FIELDS", () => {
    expect(codes(prog("<sw:int=0 n:int=1/>\n" + fnT("@sw")))).toEqual([O19]);
    expect(codes("<sw:int=0 n:int=1/>\n" + prog("${ fn f(v: sw | not) -> string { return `v=${v}`; } }\n<p>x</p>"))).toEqual([O19]);
  });
  test("control — markup text is one report too; a non-O19 declaration in a template slot is still refused", () => {
    expect(codes(prog("<sw:int=0 n:int=1/>\n<p>${@sw}</p>"))).toEqual([O19]);
    expect(codes(prog("<swatch:struct>\nlet <n:int=0/>\n</>\n" + fnT("@swatch")))).toEqual([TXT]);
  });
});

// item 3 — #2364 r1 LOW-3 + NIT: pins for two surviving mutants. O2: markup text of a `T | not`, `T` no declaration,
// names the `T | not` (not `T`'s own wording). O6: the generic fix text in a template slot.
describe("item 3: the `T | not` markup wording and the generic fix text", () => {
  test("markup text of `P | not` (a struct type) and `E | not` (a payload enum): \"this is a `P | not`\" (mutant O2)", () => {
    const a = txt(prog("type P:struct = { name: string }\n${ const p: P | not = not; }\n<p>${p}</p>"));
    expect(a).toContain("markup text `${…}` is text, and this is a `P | not` — only a `string`");
    expect(a).not.toContain("(a struct or an instance)");
    const b = txt(prog("type E:enum = { A(n: int), B }\n${ const e: E | not = not; }\n<p>${e}</p>"));
    expect(b).toContain("this is a `E | not` — only a `string`");
    expect(b).not.toContain("an enum with payload variants");
  });
  test("a template slot of a `type P:struct` value: the generic fix text, whole (mutant O6)", () => {
    const m = txt(prog("type P:struct = { name: string }\n${ fn f(p: P) -> string { return `v=${p}`; } }\n<p>x</p>"));
    expect(m).toBe("a template slot is text, and this is a `P` value (a struct or an instance) — only a `string`, `int`, `number`, `bool` or unit enum value has one honest text (§14.13.2). Interpolate a field (`p.name`), a `scrml:format` call, or show it with `log()`");
  });
});

// item 4 — E-EQ-001 hinted "compare a field (`@x.f == …`)": `f`, a field no program declared. It names the field the
// E-TEXT-NON-PRIMITIVE hint names, else a wording that names none.
describe("item 4: the E-EQ-001 hint for a declaration's instance names a real field", () => {
  const O = "type Other:enum = { A, B }\n";
  const eq = (pre, expr) => {
    const r = errs(`${pre}<program>\n<p>\${${expr} ? "a" : "b"}</p>\n</program>\n`);
    expect(r.map((d) => d.code)).toEqual([Q]);
    return r[0].message;
  };
  test("the first field with one text: `@cfg.title`; `!=` written as `!=`", () => {
    const CFG = "<cfg:struct>\n<sub:struct>\n</>\nlet <xs:int[]=[]/>\nlet <title:string=\"t\"/>\n</>\n";
    const r = errs(`${O}${CFG}<program>\n<p>\${@cfg == .A ? "a" : "b"}</p>\n</program>\n`).filter((d) => d.code === Q);
    expect(r.length).toBe(1);
    expect(r[0].message).toContain("compare a field (`@cfg.title == …`) (§45.3)");
    expect(eq(O + "<sw label:string=\"x\"/>\n", "@sw != .A")).toContain("compare a field (`@sw.label != …`)");
  });
  test("no field with one text: \"compare one of its fields instead\", no `.f`", () => {
    for (const d of ["<e:struct>\n</>\n", "<e xs:int[]=[]/>\n"]) {
      const m = eq(O + d, "@e == .A");
      expect(m).toContain("equals only another instance of the same declaration; compare one of its fields instead (§45.3)");
      expect(m).not.toContain(".f ");
    }
  });
  test("a named instance: the operand's name, the field of the declaration it names", () => {
    const SW = "<swatch:struct>\nlet <xs:int[]=[]/>\nlet <hex:string=\"#000\"/>\n</>\n<accent:swatch/>\n";
    const r = errs(`${O}${SW}<program>\n<p>\${@accent == .A ? "a" : "b"}</p>\n</program>\n`).filter((d) => d.code === Q);
    expect(r.length).toBe(1);
    expect(r[0].message).toContain("compare a field (`@accent.hex == …`)");
  });
});

// item 5 — §7.3 "a spread argument at the call site is not counted (arity is unchecked for that call)". The parser
// still refuses a spread argument and leaves a Recovered placeholder (lane s489-parse-f; retiring it is the parse
// lane's), so no source program reaches analyze with one: the AST is built here — the call parsed with a marker
// argument `SP_x`, then that argument wrapped in `.Spread(x)` — and handed to analyze directly.
describe("item 5: a call holding a spread argument gets no arity check; the spread's operand is resolved", () => {
  const FNS = "function g(a: int) -> int { return a; }\nfunction h3(a: int, b: int, c: int) -> int { return a; }\n";
  const body = (stmts) => `<program>\n\${\n${FNS}function f(xs: int[], s: string) -> int {\n  ${stmts}\n  return 1;\n}\n}\n<p>x</p>\n</program>\n`;
  // analyze a program in which every argument named `SP_<x>` is the spread `...<x>`
  const spreadDiags = (src) => {
    const linked = mods.link.parseProgram([{ path: ENTRY, src }], ENTRY);
    expect(linked.diags.filter((d) => d.severity === "Error")).toEqual([]);
    let next = linked.nextId;
    let wrapped = 0;
    const seen = new Set();
    const walk = (v) => {
      if (v === null || typeof v !== "object" || seen.has(v)) return;
      seen.add(v);
      if (v.k && v.k.variant === "Call") {
        const args = v.k.data.args;
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a.k.variant === "Name" && a.k.data.name.startsWith("SP_")) {
            const inner = { nid: a.nid, span: { start: a.span.start + 3, end: a.span.end }, k: { variant: "Name", data: { name: a.k.data.name.slice(3) } } };
            args[i] = { nid: next++, span: a.span, k: { variant: "Spread", data: { e: inner } } };
            wrapped++;
          }
        }
      }
      for (const k in v) walk(v[k]);
    };
    walk(linked.files);
    expect(wrapped).toBeGreaterThan(0);
    const tp = mods.analyze.analyzeSources(linked.files, [{ path: ENTRY, src }], ENTRY, "", "", next);
    return tp.diags.filter((d) => d.severity === "Error").map((d) => d.code + "@" + at(src, d));
  };
  const SPREAD = U + "@SP_xs";
  test("`g(...xs)`, `h3(...xs)`, `g(1, ...xs)`, `g(...xs, ...xs)`: the spread refused once each, no E-CALL-ARITY", () => {
    expect(spreadDiags(body("const v = g(SP_xs);"))).toEqual([SPREAD]);
    expect(spreadDiags(body("const v = h3(SP_xs);"))).toEqual([SPREAD]);
    expect(spreadDiags(body("const v = g(1, SP_xs);"))).toEqual([SPREAD]);
    expect(spreadDiags(body("const v = g(SP_xs, SP_xs);"))).toEqual([SPREAD, SPREAD]);
  });
  test("the callee and the other arguments are judged; the spread's operand is resolved (E-SCOPE-001 `qq`)", () => {
    expect(spreadDiags(body("const v = g(SP_xs, zz);"))).toEqual([SPREAD, "E-SCOPE-001@zz"]);
    expect(spreadDiags(body("const v = gg(SP_xs);"))).toEqual(["E-SCOPE-001@gg", SPREAD]);
    expect(spreadDiags(body("const v = g(SP_qq);"))).toEqual(["E-SCOPE-001@qq", U + "@SP_qq"]);
  });
  test("from the spread on, a position names no parameter: an object literal there has no struct type from it", () => {
    const src = body("const v = kp(SP_xs, { n: 1 });").replace("function f(", "type P:struct = { n: int }\nfunction kp(n: int, p: P) -> int { return n; }\nfunction f(");
    expect(spreadDiags(src)).toEqual([SPREAD, "E-TYPE-STRUCT-CONTEXT@{ n: 1 }"]);
  });
  test("a built-in method and a call through a function value: no E-CALL-ARITY", () => {
    expect(spreadDiags(body("const t = s.slice(SP_xs);"))).toEqual([SPREAD]);
    expect(spreadDiags(body("const t = s.slice(1, 2, SP_xs);"))).toEqual([SPREAD]);
    expect(spreadDiags(body("const fv: (a: int) => int = g;\n  const v = fv(1, SP_xs);"))).toEqual([SPREAD]);
  });
  test("r1 LOW-3 — a spread call keeps the callee's return type: declared (`g`), and an unannotated callee's inferred one", () => {
    // the call's type is `int`: a `string` local initialized from it is a mismatch (Unknown would be silent)
    const d = spreadDiags(body("const v: string = g(SP_xs);"));
    expect(d[0]).toBe(SPREAD);
    expect(d.length).toBe(2);
    expect(d[1]).toMatch(/@g\(SP_xs\)$/);
    const src = body("const v: string = gu(SP_xs);").replace("function f(", "function gu(a: int) { return a + 1; }\nfunction f(");
    const du = spreadDiags(src);
    expect(du[0]).toBe(SPREAD);
    expect(du.length).toBe(2);
    expect(du[1]).toMatch(/@gu\(SP_xs\)$/);
  });
  test("r1 — a spread call whose written count equals the arity gets no positional check either (`h2(...xs, 1)`)", () => {
    // `1` stands where `b: string` would be if the spread filled one position — which parameter it fills is unknown
    const src = body("const v = h2(SP_xs, 1);").replace("function f(", "function h2(a: int, b: string) -> int { return a; }\nfunction f(");
    expect(spreadDiags(src)).toEqual([SPREAD]);
  });
  test("control — with no spread, arity is still checked (the same seam, no marker)", () => {
    const src = body("const v = g(1, 2);\n  const w = g(SP_xs);");
    expect(spreadDiags(src)).toEqual([SPREAD, "E-CALL-ARITY@g(1, 2)"]);   // the resolver's reports, then the typer's
    expect(spreadDiags(body("const t = s.slice(1, 2, 3);\n  const w = g(SP_xs);"))).toEqual(["E-CALL-ARITY@s.slice(1, 2, 3)", SPREAD]);
  });
  test("control — a source spread argument is still the parser's one refusal (inert until parse emits the node)", () => {
    const r = errs(body("const v = g(...xs);"));
    expect(r.map((d) => d.code)).toEqual([U]);
    expect(r[0].message).toContain("a spread argument `...` is not in the bootstrap yet");
  });
});

// item 6 — §7.2.1 Amendment S489, the name-resolution half of g-boot-notin-codes-s489.
describe("item 6: `this`, `arguments`, `Promise` are refused once, at the name, under their own codes (§7.2.1)", () => {
  const fn = (b) => prog("${ function g(a: int) -> int { " + b + " return 1; } }\n<p>${g(1)}</p>");
  const one = (src, code, word) => {
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([code]);
    expect(at(src, r[0])).toBe(word);
    return r[0].message;
  };
  const THIS = "E-THIS-NOT-IN-SCRML";
  const ARGS = "E-ARGUMENTS-NOT-IN-SCRML";
  const PROM = "E-PROMISE-NOT-IN-SCRML";
  test("`this`: a function body, a `fn`, a member / call / index on it, a write through it, a body top, markup, a cell", () => {
    expect(one(fn("const s = this;"), THIS, "this")).toContain("pass the value as a parameter");
    for (const b of ["const s = this.x;", "const s = this.f(1);", "this.x = 1;", "const b = this == 1;", "if (this is given) { }"]) one(fn(b), THIS, "this");
    one(prog("${ fn g(a: int) -> int { const s = this; return 1; } }\n<p>${g(1)}</p>"), THIS, "this");
    one(prog("${ const s = this; }\n<p>x</p>"), THIS, "this");
    one(prog("<p>${this}</p>"), THIS, "this");
    one(prog("<p class=${this}>x</p>"), THIS, "this");
    one(prog("<v:int=(this)/>\n<p>x</p>"), THIS, "this");
  });
  test("`arguments` in a function body, no user binding of the name (the host's implicit object)", () => {
    expect(one(fn("const s = arguments;"), ARGS, "arguments")).toContain("name each parameter in the function's head");
    for (const b of ["const s = arguments.length;", "const s = arguments[0];", "const s = arguments.f(1);", "function h() -> int { const s = arguments; return 1; }"]) one(fn(b), ARGS, "arguments");
  });
  test("control — `arguments` outside a function body is no host object: still E-SCOPE-001", () => {
    one(prog("${ const s = arguments; }\n<p>x</p>"), "E-SCOPE-001", "arguments");
  });
  test("`Promise` as a value: `.resolve(…)`, `.all(…)`, a chained `.then`, a bare read, a write, a cell, a server function", () => {
    expect(one(fn("const p = Promise.resolve(1);"), PROM, "Promise")).toContain("the compiler manages asynchrony (§13.2)");
    for (const b of ["const p = Promise.all([]);", "const p = Promise.resolve(1).then(1);", "const P = Promise;", "const p = Promise.x;", "const p = Promise[0];", "Promise.x = 1;", "const s = Promise(1);"]) one(fn(b), PROM, "Promise");
    one(prog("<v:int=(Promise.resolve(1))/>\n<p>x</p>"), PROM, "Promise");
    one(prog("<p>${Promise}</p>"), PROM, "Promise");
  });
  test("a call's arguments are still judged: `Promise.all([zz])` adds E-SCOPE-001 `zz`", () => {
    const src = fn("const p = Promise.all([zz]);");
    expect(errs(src).map((d) => d.code + "@" + at(src, d))).toEqual([PROM + "@Promise", "E-SCOPE-001@zz"]);
  });
  test("control — does not fire: a member / struct field / key named so, a string, a user binding of `Promise`", () => {
    for (const w of ["this", "arguments", "Promise"]) {
      expect(codes(prog(`type T:struct = { ${w}: int }\n\${ function g(t: T) -> int { return t.${w}; } }\n<p>\${g({ ${w}: 1 })}</p>`))).toEqual([]);
      expect(codes(prog(`<p>\${"${w}"}</p>`))).toEqual([]);
    }
    expect(codes(prog("${ function g(Promise: int) -> int { return Promise; } }\n<p>${g(1)}</p>"))).toEqual([]);
    expect(codes(fn("const Promise = 1; const q = Promise;"))).toEqual([]);
  });
  test("control — a `^{ }` body's free `Promise` / `arguments` stay E-META-001, not also these codes", () => {
    expect(codes(prog("^{ const P = Promise; }\n<p>x</p>"))).toEqual(["E-META-001"]);
    expect(codes(prog("^{ const s = arguments; }\n<p>x</p>"))).toEqual(["E-META-001"]);
  });
});

// r1 — PR #2374 review fix round.
describe("r1: #2374 review fixes", () => {
  const fn = (b) => prog("${ function g(a: int) -> int { " + b + " return 1; } }\n<p>${g(1)}</p>");
  const ARGS = "E-ARGUMENTS-NOT-IN-SCRML";
  const THIS = "E-THIS-NOT-IN-SCRML";
  const SCOPE = "E-SCOPE-001";
  const where = (src) => errs(src).map((d) => d.code + "@" + at(src, d));

  // MED (PA decision, SPEC-literal at the time): a user binding named `arguments` was read freely (as `Promise`).
  // SUPERSEDED S490 — §7.2.1 Amendment S490 (1) (ruling:user-voice-scrml.md-S490-arguments-binding-banned): every
  // binding of the word is E-ARGUMENTS-NOT-IN-SCRML, and "a use of the name is judged … exactly as it would be
  // without the binding" — the host object in a function body (E-ARGUMENTS-NOT-IN-SCRML again), not declared
  // elsewhere (E-SCOPE-001). The same programs, re-pinned (slice-m4/analyze-rulings-log-s490.test.js has the rest).
  test("MED (S490) — a binding named `arguments` is refused, and its read is judged as if it did not exist", () => {
    expect(codes(fn("const arguments = 1; const s = arguments;"))).toEqual([ARGS, ARGS]);
    expect(codes(prog("${ function g(arguments: int) -> int { return arguments; } }\n<p>${g(1)}</p>"))).toEqual([ARGS, ARGS]);
    expect(codes(prog("type T:struct = { arguments: int }\n${ function g(t: T) -> int { const { arguments } = t; return arguments; } }\n<p>${g({ arguments: 1 })}</p>"))).toEqual([ARGS, ARGS]);   // P17
    expect(codes(fn("for (const arguments of [1, 2]) { const s = arguments; }"))).toEqual([ARGS, ARGS]);                    // A03
    // A04 (typed, so the arrow's unprovable return — the refused read has no type — adds no INTERIM refusal)
    expect(codes(fn("const f: (x: int) => int = (arguments: int) => arguments + 1;"))).toEqual([ARGS, ARGS]);
    expect(codes(prog("${ const arguments: int = 1; }\n<p>${arguments}</p>"))).toEqual([ARGS, SCOPE]);                        // A10
    expect(codes(prog("${ const arguments: int = 1; function g() -> int { return arguments; } }\n<p>${g()}</p>"))).toEqual([ARGS, ARGS]);
  });
  test("MED control — the host form is still refused once: a function, a `fn` (A06), beside another function's parameter of that name", () => {
    expect(where(fn("const s = arguments.length;"))).toEqual([ARGS + "@arguments"]);
    expect(where(prog("${ fn g(a: int) -> int { return arguments.length; } }\n<p>${g(1)}</p>"))).toEqual([ARGS + "@arguments"]);
    // S490: the other function's parameter is itself refused, and its read is the host object's
    expect(codes(prog("${ function h(arguments: int) -> int { return arguments; }\nfunction g(a: int) -> int { return arguments.length; } }\n<p>${g(1)}${h(1)}</p>")).filter((c) => c === ARGS).length).toBe(3);
  });

  test("LOW-1 — `arguments[zz]`: the word once, and the index is still judged (E-SCOPE-001 `zz`)", () => {
    expect(where(fn("const s = arguments[zz];"))).toEqual([ARGS + "@arguments", SCOPE + "@zz"]);
  });

  test("LOW-2 — a user `function Promise(…)` and a file-scope `const Promise` win over the host global", () => {
    expect(codes(prog("${ function Promise(x: int) -> int { return x; } }\n<p>${Promise(1)}</p>"))).toEqual([]);              // S2
    expect(codes(prog("${ const Promise: int = 1; function g() -> int { return Promise; } }\n<p>${g()}</p>"))).toEqual([]);   // S5
  });

  test("LOW (optional chain) — `this?.x`, `this?.f(1)`, `arguments?.length` report once; what the chain holds is still judged", () => {
    expect(where(fn("const s = this?.x;"))).toEqual([THIS + "@this"]);          // R06
    expect(where(fn("const s = this?.f(1);"))).toEqual([THIS + "@this"]);       // R07
    expect(where(fn("const s = arguments?.length;"))).toEqual([ARGS + "@arguments"]);   // A08
    expect(where(fn("const s = this?.x?.y;"))).toEqual([THIS + "@this"]);
    expect(where(fn("const s = this?.f(zz);"))).toEqual([THIS + "@this", SCOPE + "@zz"]);
    expect(where(fn("const s = arguments[zz]?.x;"))).toEqual([ARGS + "@arguments", SCOPE + "@zz"]);
    // #2374 r1 review LOW-B (mutant V6): `Promise` is the third refused word — once on a `?.` chain too
    expect(where(fn("const s = Promise?.x;"))).toEqual(["E-PROMISE-NOT-IN-SCRML@Promise"]);
  });

  // #2374 r1 review LOW-A (mutant V1): only a `?.` chain's cloned `is given` test is skipped — a written
  // `this is given ? 1 : 2` keeps its refusal (without the optChain guard it compiled clean)
  test("LOW-A control — a written `x is given` ternary test on a refused word is still refused", () => {
    expect(where(fn("const s = this is given ? 1 : 2;"))).toEqual([THIS + "@this"]);
  });

  test("NIT — E-EQ-001 between two declarations' instances names the field of the side that has one (H07)", () => {
    const m = errs(prog("<sw xs:int[]=[]/>\n<ot lbl:string=\"x\"/>\n<p>${@sw == @ot}</p>")).filter((d) => d.code === Q);
    expect(m.length).toBe(1);
    expect(m[0].message).toContain("compare a field (`@ot.lbl == …`)");
    // both have one: the left is named
    const b = errs(prog("<sw nm:string=\"a\"/>\n<ot lbl:string=\"x\"/>\n<p>${@sw == @ot}</p>")).filter((d) => d.code === Q);
    expect(b.length).toBe(1);
    expect(b[0].message).toContain("compare a field (`@sw.nm == …`)");
  });
});
