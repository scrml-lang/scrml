// asis-s490.test.js — lane s490-analyze-asis: the built-in type `asIs` (§14.7) as a LOCAL's written type, the
// rules that read it as unresolved, and the §66.12.6 rule 4 `xs = xs.slice(1)` classification.
//
// SPEC: §14.7 ("`asIs` is a keyword meaning 'accept any type …'"; "Both kinds are UNRESOLVED, and every rule in this
// section that turns on 'is this value resolved?' reads them identically"), §7.5.2 (the split: "`asIs` | a human
// wrote it | silent; passes"; "a `match` over an `unknown` subject SHALL fire `E-TYPE-025` exactly as over an `asIs`
// subject"), §18.8.2 ("A `match` SHALL NOT be valid over `asIs`-typed values. E-TYPE-025 fires."), §42.4 statement 5
// (a value typed `asIs` is an unresolved condition: E-COND-NOT-BOOLEAN), §45.2 ("`asIs` values: `==` generates
// `===` in JS output with compiler warning W-EQ-001"), §66.12.6 rule 2 (an `asIs` value has no grants: the host's
// in-place sequence mutations of it are E-WRITE-NOT-GRANTED; the tape method names are host calls there) and rule 4
// ("`xs = xs.slice(1)` a shrink at the front").
// Gap: g-boot-asis-type-unbuilt-s490 (filed by this lane; the parameter / return / field / cell / element / union
// positions stay refused by name — Core carries a type there and has none for `asIs`). Open in SPEC itself: the
// E-TYPE-030 resolution obligation (§34: spec-ahead, no fire site) — pinned below as what the bootstrap does today.
// Sites: analyze.scrml `isAsIsAnnot`, `resolveLocal`, `signAsIs` / `signedSym` / `signedLocal`, `typeLocal`,
// `typeAssign`, `plainSubjectCheck` (E-TYPE-025), `resolveMethod` / `resolveLocalPartWrite` / `typeLocalEdit`
// (§66.12.6 rule 2), the binary `==` binder (W-EQ-001); `seqEditShapeKey` / `sliceOneArgs` / `shapeResizes` (slice).
// Every assertion that names a new behaviour is red on base (origin/main 77ffe2def): there `asIs` is
// E-BOOTSTRAP-UNSUPPORTED everywhere and `xs = xs.slice(1)` is a `replace`.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const diagsOf = (src) => fe(src).diags;
const errs = (src) => diagsOf(src).filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const at = (src, d) => src.slice(d.span.start, d.span.end);
const P = (body) => `<program>\n${body}\n    <main><p>x</p></main>\n</program>\n`;
const PU = (body, use) => `<program>\n${body}\n    <main><p>\${${use}}</p></main>\n</program>\n`;
const UNS = "E-BOOTSTRAP-UNSUPPORTED";
const NG = "E-WRITE-NOT-GRANTED";

// ---- §42.4 statement 5: an `asIs` value is an unresolved condition (the five condition/unresolved-* cases) ----------
describe("§14.7 / §42.4 — a local written `: asIs`, returned by a function with no return type, is unresolved", () => {
  const G = "    function g() { const v: asIs = true; return v; }\n";
  test("`if (g())` — one E-COND-NOT-BOOLEAN at the condition, nothing else (condition/unresolved-call-neg)", () => {
    const src = P(G + "    function pick() -> int {\n        if (g()) { return 1; }\n        return 0;\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-COND-NOT-BOOLEAN"]);
    expect(at(src, r[0])).toBe("g()");
  });
  test("`if=g()` / `if=!g()` in markup — one E-COND-NOT-BOOLEAN each (…-call-markup-neg, …-operand-markup-neg)", () => {
    expect(codes(`<program>\n${G}    <main>\n        <p if=g()>x</p>\n    </main>\n</program>\n`)).toEqual(["E-COND-NOT-BOOLEAN"]);
    expect(codes(`<program>\n${G}    <main>\n        <p if=!g()>x</p>\n    </main>\n</program>\n`)).toEqual(["E-COND-NOT-BOOLEAN"]);
  });
  test("an operand of `!` / `&&`, and ternary arms — once per site (…-operand-not-neg, …-ternary-arm-neg)", () => {
    expect(codes(P(G + "    function pick(ready: bool) -> int {\n        if (!g()) { return 1; }\n        if (ready && g()) { return 2; }\n        return 0;\n    }"))).toEqual(["E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN"]);
    expect(codes(P(G + "    function pick(b: bool, ready: bool) -> int {\n        if (b ? !g() : ready) { return 1; }\n        if (b ? (g() && ready) : ready) { return 2; }\n        if ((b ? g() : ready) && ready) { return 3; }\n        return 0;\n    }"))).toEqual(["E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN", "E-COND-NOT-BOOLEAN"]);
  });
  test("the local itself, read as a condition: E-COND-NOT-BOOLEAN — its `true` initializer does not type it", () => {
    const src = P("    function pick() -> int {\n        const v: asIs = true;\n        if (v) { return 1; }\n        return 0;\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-COND-NOT-BOOLEAN"]);
    expect(at(src, r[0])).toBe("v");
  });
  test("control: the same local unannotated is `bool` (its initializer types it) — clean", () => {
    expect(codes(P("    function g() { const v = true; return v; }\n    function pick() -> int {\n        if (g()) { return 1; }\n        return 0;\n    }"))).toEqual([]);
  });
  test("a `let` local written `: asIs` stays unresolved after a rebinding to a `bool` (never joined from its writes)", () => {
    expect(codes(P("    function pick() -> int {\n        let v: asIs = 1;\n        v = true;\n        if (v) { return 1; }\n        return 0;\n    }"))).toEqual(["E-COND-NOT-BOOLEAN"]);
  });
  test("a presence test of it is a test, not a condition over it — clean", () => {
    expect(codes(P("    function pick() -> int {\n        const v: asIs = 1;\n        if (v is given) { return 1; }\n        return 0;\n    }"))).toEqual([]);
  });
});

// ---- §18.8.2 / §7.5.2: E-TYPE-025 ---------------------------------------------------------------------------------
describe("§18.8.2 E-TYPE-025 — a `match` over an unresolved subject", () => {
  const M = (decl) => P(`    function label() -> string {\n        ${decl}\n        match x {\n            "a" :> { return "a"; },\n            else :> { return "b"; }\n        }\n    }`);
  test("over a local written `: asIs` — one E-TYPE-025 at the subject", () => {
    const src = M("const x: asIs = \"a\";");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-TYPE-025"]);
    expect(at(src, r[0])).toBe("x");
    expect(r[0].message).toContain("§18.8.2");
  });
  test("control: over the same local unannotated (a `string`) — clean", () => {
    expect(codes(M("const x = \"a\";"))).toEqual([]);
  });
  test("over a foreign block's value (§23.2.4a: \"typed `asIs` … by DEFAULT\"), in a tool — E-TYPE-025", () => {
    const src = "<program kind=\"tool\" lang=\"ts\">\n    function g() { const x = _={ return 1 }=; return x; }\n    function main() -> int {\n        const y = g();\n        match y {\n          \"a\" :> { return 1; },\n          else :> { return 0; }\n        }\n    }\n</program>\n";
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-TYPE-025"]);
    expect(at(src, r[0])).toBe("y");
  });
  test("§18.17 — `v is .A` over it is E-TYPE-062 (the operand is not known to be an enum); control: an enum local is clean", () => {
    const T = (decl) => PU(`    type E:enum = { A, B }\n    function t() -> bool {\n        ${decl}\n        return v is .A;\n    }`, "t() ? \"y\" : \"n\"");
    const src = T("const v: asIs = E.A;");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual(["E-TYPE-062"]);
    expect(at(src, r[0])).toBe("v");
    expect(codes(T("const v = E.A;"))).toEqual([]);
  });
  test("a subject whose Unknown is an error already reported (an undeclared name) is not reported again", () => {
    const r = codes(P("    function label() -> string {\n        match nope {\n            \"a\" :> { return \"a\"; },\n            else :> { return \"b\"; }\n        }\n    }"));
    expect(r).not.toContain("E-TYPE-025");
    expect(r.length).toBeGreaterThan(0);
  });
});

// ---- what a local written `: asIs` accepts, and what it emits -----------------------------------------------------
describe("§14.7 — a local written `: asIs` accepts any value; §45.2 `==` on it is `===` with W-EQ-001", () => {
  const SRC = PU("    function take(n: int) -> int { return n; }\n    function pick() -> int {\n        let v: asIs = 3;\n        v = \"s\";\n        v = [1, 2];\n        v = 4;\n        const n: int = v;\n        if (v == 4) { return take(n); }\n        return 0;\n    }", "pick()");
  test("rebinding it to values of different types is not a type error, nor a tape write (§66.12.6 rule 4 is for a tape-typed name)", () => {
    expect(codes(SRC)).toEqual([]);
  });
  test("`v == 4` — W-EQ-001 (a warning) at the comparison", () => {
    const ws = diagsOf(SRC).filter((d) => d.code === "W-EQ-001");
    expect(ws.length).toBe(1);
    expect(ws[0].severity).toBe("Warning");
    expect(at(SRC, ws[0])).toBe("v == 4");
  });
  test("emit: a plain JS `let`, rebound as written; the comparison is `===`", () => {
    const r = fe(SRC);
    const js = mods.print.printProgram(r.core, "program.client.js", "scrml-runtime.js").js;
    expect(js).toContain("let v = 3;");
    expect(js).toContain("v = \"s\";");
    expect(js).toContain("v === 4");
  });
  test("`!=` too, and on either side; a comparison of a struct with it is not made structural", () => {
    const ws = (src) => diagsOf(src).filter((d) => d.code === "W-EQ-001").length;
    expect(ws(P("    function f() -> bool {\n        const v: asIs = 1;\n        return 1 != v;\n    }"))).toBe(1);
    const src = PU("    type S:struct = { a: int }\n    function f() -> bool {\n        const v: asIs = 1;\n        const s: S = { a: 1 };\n        return s == v;\n    }", "f() ? \"y\" : \"n\"");
    expect(ws(src)).toBe(1);
    const js = mods.print.printProgram(fe(src).core, "program.client.js", "scrml-runtime.js").js;
    expect(js).toContain("s === v");
  });
  test("control: `==` on two unannotated ints — no W-EQ-001", () => {
    expect(diagsOf(P("    function f() -> bool {\n        const v = 1;\n        return v == 1;\n    }")).map((d) => d.code)).not.toContain("W-EQ-001");
  });
  test("as a text slot it is a value whose type is unresolved — E-TEXT-NON-PRIMITIVE (§14.13.2, fail closed)", () => {
    expect(codes(P("    function f() -> string {\n        const v: asIs = \"s\";\n        return `${v}`;\n    }"))).toEqual(["E-TEXT-NON-PRIMITIVE"]);
  });
  test("nothing is inferred from its initializer: not iterable as a tape, not callable as a function, no `.length` — each refused", () => {
    const one = (body) => errs(P(`    function take(n: int) -> int { return n; }\n    function f() -> int {\n${body}\n        return 0;\n    }`));
    const r1 = one("        const v: asIs = [1, 2];\n        for (const x of v) { }");
    expect(r1.map((d) => d.code)).toEqual([UNS]);
    expect(r1[0].message).toContain("iterable is not known");
    const r2 = one("        const g: asIs = take;\n        const k = g(1);");
    expect(r2.map((d) => d.code)).toEqual([UNS, UNS]);
    expect(r2.some((d) => d.message.includes("calling a function VALUE"))).toBe(true);
    const r3 = one("        const s: asIs = \"abc\";\n        const k = s.length;");
    expect(r3.map((d) => d.code)).toEqual([UNS]);
  });
  test("a function value held by it is refused by name (its purity / colour / writes are tracked through the holder's type)", () => {
    const src = P("    function take(n: int) -> int { return n; }\n    function f() -> int {\n        const g: asIs = take;\n        return 0;\n    }");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(at(src, r[0])).toBe("take");
    expect(r[0].message).toContain("g-boot-asis-type-unbuilt-s490");
    expect(r[0].message).toContain("(x: T) => R");
  });
  test("control: the same initializers unannotated are typed (a tape iterates; a string has `.length`)", () => {
    const one = (body) => codes(P(`    function f() -> int {\n${body}\n        return 0;\n    }`));
    expect(one("        const v = [1, 2];\n        for (const x of v) { }")).toEqual([]);
    expect(one("        const s = \"abc\";\n        const k = s.length;")).toEqual([]);
  });
  test("OPEN in SPEC (E-TYPE-030 is spec-ahead, §34): taking it into a declared type is not checked — pinned as today's behaviour", () => {
    expect(codes(P("    function take(n: int) -> int { return n; }\n    function f() -> int {\n        const v: asIs = \"s\";\n        const n: int = v;\n        return take(v) + n;\n    }"))).toEqual([]);
  });
});

// ---- §66.12.6 rule 2: an `asIs` value has no grants ----------------------------------------------------------------
describe("§66.12.6 rule 2 — the host's in-place sequence mutations of an `asIs` local are E-WRITE-NOT-GRANTED", () => {
  const F = (stmt) => P(`    function f() -> int {\n        let v: asIs = [1];\n        ${stmt}\n        return 0;\n    }`);
  for (const m of ["v.push(2);", "v.unshift(2);", "v.splice(0, 1);", "v.sort();", "v.reverse();", "v.fill(0);", "v.copyWithin(0, 1);", "v.pop();", "v.shift();", "v[0] = 2;", "v.length = 0;"]) {
    test(`\`${m}\` — E-WRITE-NOT-GRANTED naming \`asIs\``, () => {
      const r = errs(F(m));
      expect(r.map((d) => d.code)).toEqual([NG]);
      expect(r[0].message).toContain("`asIs`");
      expect(r[0].message).toContain("§66.12.6 rule 2");
    });
  }
  for (const m of ["v.append(2);", "v.prepend(2);", "v.insert(0, 2);", "v.remove(0);"]) {
    test(`\`${m}\` — a host call there, not a tape edit: refused by name (not built)`, () => {
      const r = errs(F(m));
      expect(r.map((d) => d.code)).toEqual([UNS]);
      expect(r[0].message).toContain("host call");
    });
  }
  test("`v.x = 1` — a part write needs the part's type: refused by name", () => {
    const r = errs(F("v.x = 1;"));
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(r[0].message).toContain("`asIs`");
  });
  test("another method of it (`v.trim()`) is a host call: refused by name, naming `asIs`", () => {
    const r = errs(P("    function f() -> int {\n        const v: asIs = \"s\";\n        const t = v.trim();\n        return 0;\n    }"));
    expect(r.map((d) => d.code)).toEqual([UNS]);
    expect(r[0].message).toContain("`asIs`");
  });
});

// ---- the positions still refused by name ---------------------------------------------------------------------------
describe("g-boot-asis-type-unbuilt-s490 — `asIs` outside a local's written type stays refused by name (INTERIM)", () => {
  for (const [what, src] of [
    ["a parameter", P("    function p(x: asIs) -> int { return 0; }")],
    ["a return type", P("    function r() -> asIs { return 1; }")],
    ["a struct field", "${\n    type T:struct = { a: asIs, b: string }\n}\n<program><p id=\"p\">ok</></>\n"],
    ["a tape element", P("    function u() -> int {\n        const xs: asIs[] = [];\n        return 0;\n    }")],
    ["a file-scope `const`", "${\n    const top: asIs = 1;\n}\n<program>\n    <main><p>x</p></main>\n</program>\n"],
    ["a `| not` member", P("    function u() -> int {\n        const m: asIs | not = not;\n        return 0;\n    }")],
  ]) {
    test(`${what} — E-BOOTSTRAP-UNSUPPORTED naming the gap`, () => {
      const r = errs(src);
      expect(r.map((d) => d.code)).toContain(UNS);
      const d = r.find((x) => x.code === UNS);
      expect(at(src, d)).toBe("asIs");
      expect(d.message).toContain("g-boot-asis-type-unbuilt-s490");
    });
  }
});

// ---- §66.12.6 rule 4: `xs = xs.slice(1)` is a shrink at the front ----------------------------------------------------
describe("§66.12.6 rule 4 — `xs = xs.slice(1)` is a shrink at the front (`shift`), not a `replace`", () => {
  const SLICE = "is not in the bootstrap — its built-in methods are";
  const real = (src) => errs(src).filter((d) => !(d.code === UNS && d.message.includes(SLICE)));
  const cell = (ty) => P(`    <xs:${ty}=([1, 2, 3])/>\n    function drop() {\n        @xs = @xs.slice(1);\n    }`);
  const local = (ty, v) => P(`    function f() -> int {\n        let a: ${ty} = [1, 2];\n        a = a.${v};\n        return 0;\n    }`);
  test("a cell granting `shift` (or `remove`): no grant error — only the tape `slice` refusal (INTERIM, unchanged)", () => {
    expect(real(cell("int[free, shift]"))).toEqual([]);
    expect(real(cell("int[free, remove]"))).toEqual([]);
    expect(errs(cell("int[free, shift]")).map((d) => d.code)).toEqual([UNS]);
  });
  test("a cell granting only `append` — E-WRITE-NOT-GRANTED naming the front shrink", () => {
    const r = real(cell("int[free, append]"));
    expect(r.map((d) => d.code)).toEqual([NG]);
    expect(r[0].message).toContain("a shrink at the front");
  });
  test("a fixed-length cell (`shift`, no `free`) — E-WRITE-INVARIANT: the shrink breaks the length", () => {
    expect(real(cell("int[shift]")).map((d) => d.code)).toEqual(["E-WRITE-INVARIANT"]);
  });
  test("a local: granted by `shift` / `remove`; refused under `append`; fixed length is E-WRITE-INVARIANT", () => {
    expect(real(local("int[free, shift]", "slice(1)"))).toEqual([]);
    expect(real(local("int[free, remove]", "slice(1)"))).toEqual([]);
    const r = real(local("int[free, append]", "slice(1)"));
    expect(r.map((d) => d.code)).toEqual([NG]);
    expect(r[0].message).toContain("a shrink at the front");
    expect(real(local("int[shift]", "slice(1)")).map((d) => d.code)).toEqual(["E-WRITE-INVARIANT"]);
  });
  test("only the spelling the SPEC names: `slice(2)`, `slice(0)`, `slice(1, 2)` and a computed `slice(n)` stay a `replace`", () => {
    for (const v of ["slice(2)", "slice(0)", "slice(1, 2)"]) {
      const r = real(local("int[free, shift]", v));
      expect(r.map((d) => d.code)).toEqual([NG]);
      expect(r[0].message).toContain("`replace`");
    }
    const src = P("    function f(n: int) -> int {\n        let a: int[free, shift] = [1, 2];\n        a = a.slice(n);\n        return 0;\n    }");
    expect(real(src).map((d) => d.code)).toEqual([NG]);
  });
  test("`slice` is a string method too: on a `string` cell or local it is a plain rebinding — clean, as on base", () => {
    expect(codes(PU("    let <name:string=\"abc\"/>\n    function drop() {\n        @name = @name.slice(1);\n    }", "@name"))).toEqual([]);
    expect(codes(P("    function f() -> string {\n        let s = \"abc\";\n        s = s.slice(1);\n        let t: string = \"abc\";\n        t = t.slice(1);\n        return s + t;\n    }"))).toEqual([]);
  });
  test("a local whose type the typer could not settle is not taken for a tape by `x = x.slice(1)` (no new refusal)", () => {
    const src = "<program kind=\"tool\" lang=\"ts\">\n    function main() -> int {\n        let rest = _={ return \"abc\" }=;\n        rest = rest.slice(1);\n        return 0;\n    }\n</program>\n";
    expect(codes(src)).not.toContain(NG);
  });
  test("of ANOTHER tape (`a = b.slice(1)`) is a `replace` of `a`, not a shrink of it", () => {
    const src = P("    function f() -> int {\n        const b: int[] = [1, 2];\n        let a: int[free, shift] = [1, 2];\n        a = b.slice(1);\n        return 0;\n    }");
    const r = real(src);
    expect(r.map((d) => d.code)).toEqual([NG]);
    expect(r[0].message).toContain("`replace`");
  });
});
