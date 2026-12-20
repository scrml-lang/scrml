// analyze-j-s489.test.js — lane s489-analyze-j: follow-ups to #2380 (lane s489-analyze-i) on the bootstrap's analyzer,
// and two S489 rulings measured on the bootstrap.
//
// SPEC:
//   §14.3    "An index write that builds an object by key — `const o = {}; o[k] = v;` … SHALL be a compile error,
//            `E-DYNAMIC-KEY-NOT-IN-SCRML`, reported once, at the write's `[`, where the key is not a literal and the
//            receiver is an object value the program built (an object literal, or a value of a struct type)."
//            (ruling:user-voice-scrml.md-S489-dynamic-keys-map; code pa-ruled:S489-dynamic-key-code)
//   §66.6.2  "A `single` declaration shown more than once is one shared instance (S489) … every mount shows the same
//            state, and a write through one is seen at all of them." (ruling:user-voice-scrml.md-S489-single-mounts-shared)
//   §4.12.1  "A worker is its own scope (S489, owner-ruled). A nested worker `<program name=…>` is an isolated scope;
//            its locals may reuse a parent cell's name, with no `E-NAME-COLLIDES-STATE`."
//            (ruling:user-voice-scrml.md-S489-worker-scope)
//
// The item-1 pins (LOW-3) are red on base e639c40c4 unless they say "control"; the ruling-D and ruling-E pins are
// measurements (green on base — the bootstrap already does what the ruling says, or refuses the shape by name).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadM2, frontEnd } from "./harness.js";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import { runBootstrapArtifact } from "../../../scripts/bootstrap-conformance.ts";

let mods;
let dir;
beforeAll(() => { ({ mods } = loadM2()); dir = mkdtempSync(join(tmpdir(), "s489-analyze-j-")); }, { timeout: 300000 });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

const ENTRY = "app.scrml";
const fe = (src) => frontEnd(mods, [{ path: ENTRY, src }], ENTRY);
const errs = (src) => fe(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);
const prog = (b) => `<program>\n${b}\n</program>\n`;
const at = (src, d) => src.slice(d.span.start, d.span.end);
const only = (src, code) => {
  const r = errs(src);
  expect(r.map((d) => d.code)).toEqual([code]);
  return r[0];
};
const DK = "E-DYNAMIC-KEY-NOT-IN-SCRML";
const SC = "E-TYPE-STRUCT-CONTEXT";
const SINK = "E-LOGIC-EXECUTABLE-SINK";

// ---- #2380 review LOW-3: the three receivers it missed ---------------------------------------------------------------
describe("LOW-3: E-DYNAMIC-KEY-NOT-IN-SCRML through an alias, a nested literal field, a program `:struct` cell", () => {
  const FN = (body) => prog(`    function one(k: string) -> int {\n${body}\n        return 1;\n    }\n    <p>\${one("a")}</p>`);

  test("an alias `const p = o`: one report at the `[`, no E-TYPE-STRUCT-CONTEXT / E-LOGIC-EXECUTABLE-SINK (both were)", () => {
    const src = FN("        const o = {};\n        const p = o;\n        p[k] = 1;");
    const d = only(src, DK);
    expect(at(src, d)).toBe("[k]");
    expect(d.message).toContain("`p[…] = …`");
    expect(d.message).toContain("`p` holds an object literal");
    expect(d.message).toContain("`map`");
  });
  test("a `let` alias, an alias of an alias, a `let` receiver literal", () => {
    expect(codes(FN("        const o = {};\n        let p = o;\n        p[k] = 1;"))).toEqual([DK]);
    expect(codes(FN("        const o = {};\n        const p = o;\n        const q = p;\n        q[k] = 1;"))).toEqual([DK]);
    expect(codes(FN("        let o = { a: 1 };\n        const p = o;\n        p[k] = 1;"))).toEqual([DK]);
  });
  test("an alias in an inline handler (was E-TYPE-STRUCT-CONTEXT + E-WRITE-NOT-GRANTED)", () => {
    const src = prog("    let <v:int=1/>\n    <button onclick=${ const o = {}; const p = o; p[@v] = 1; }>x</button>\n    <p>${@v}</p>");
    expect(at(src, only(src, DK))).toBe("[@v]");
  });
  test("a nested literal field `o.a[k] = 1`: one report at the `[`; the receiver literal's E-TYPE-STRUCT-CONTEXT is dropped, the outer one stands", () => {
    const src = FN("        const o = { a: { b: 1 } };\n        o.a[k] = 1;");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([SC, DK]);
    expect(at(src, r[0]).startsWith("{ a:")).toBe(true);       // the outer literal: built with no struct type, a fault of its own
    expect(at(src, r[1])).toBe("[k]");
    expect(r[1].message).toContain("`o.a[…] = …`");
    expect(r[1].message).toContain("`o.a` holds an object literal");
  });
  test("any depth: `o.a.b[k] = 1`, and through an alias `p.a[k] = 1`", () => {
    const r = errs(FN("        const o = { a: { b: { c: 1 } } };\n        o.a.b[k] = 1;"));
    expect(r.map((d) => d.code)).toEqual([SC, SC, DK]);
    expect(r[2].message).toContain("`o.a.b` holds an object literal");
    expect(codes(FN("        const o = { a: { b: 1 } };\n        const p = o;\n        p.a[k] = 1;"))).toEqual([SC, DK]);
  });
  test("the field is found by its name among the literal's fields", () => {
    expect(codes(FN("        const o = { a: { b: 1 }, n: 2 };\n        o.a[k] = 1;"))).toEqual([SC, DK]);
  });
  test("control: an ANNOTATED alias is a struct-typed local — its own message, and the source literal keeps its report", () => {
    const src = "type U:struct = { a: int }\n" + FN("        const o = { a: 1 };\n        const p: U = o;\n        p[k] = 1;");
    const r = errs(src);
    expect(r.map((d) => d.code)).toEqual([SC, DK]);
    expect(r[1].message).toContain("`p` is a `U`, a struct value");
  });
  test("a lone nested literal keeps both of its reports (control: the drop is the write's)", () => {
    expect(codes(FN("        const o = { a: { b: 1 } };"))).toEqual([SC, SC]);
  });
  const CFG = (fn) => prog(`    let <cfg:struct>\n        <a:int=1/>\n        <b:int=2/>\n    </>\n${fn}\n    <p>\${@cfg.a}</p>`);
  test("a program `:struct` cell `@cfg[k] = 3` in a function (was E-LOGIC-EXECUTABLE-SINK)", () => {
    const src = CFG(`    function f(k: string) { @cfg[k] = 3; }\n    <button onclick=f("a")>x</button>`);
    const d = only(src, DK);
    expect(at(src, d)).toBe("[k]");
    expect(d.message).toContain("`@cfg[…] = …`");
    expect(d.message).toContain("`@cfg` is the instance of `<cfg>`, a struct value");
  });
  test("a program `:struct` cell in an inline handler, and from a declaration's renders", () => {
    expect(codes(CFG(`    let <k:string="a"/>\n    <button onclick=\${ @cfg[@k] = 3; }>x</button>`))).toEqual([DK]);
    const src = `<program>\n    let <cfg:struct>\n        <a:int=1/>\n    </>\n    let <k:string="a"/>\n    <p>\${@cfg.a}</p>\n</program>\n<box:struct>\n    let <n:int=0/>\n</> renders <button onclick=\${ @cfg[@k] = 3; }>x</button>\n`;
    expect(codes(src)).toEqual([DK]);
  });
  test("a `single` declaration's instance `@card[k] = 3` — a struct value too (was E-LOGIC-EXECUTABLE-SINK)", () => {
    const src = `<card:struct single>\n    let <a:int=1/>\n</>\n<program>\n    function f(k: string) { @card[k] = 3; }\n    <p>\${@card.a}</p>\n    <button onclick=f("a")>x</button>\n</program>\n`;
    expect(only(src, DK).message).toContain("`@card` is the instance of `<card>`");
  });
  const CARDD = `<card:struct>\n    let <a:int=1/>\n</> renders <p>\${a}</p>\n`;
  test("an `as=` handle's instance `@c[k]` and a `given`-narrowed one `c[k]` (were E-LOGIC-EXECUTABLE-SINK)", () => {
    const s1 = CARDD + `<program>\n    <card as=c/>\n    <button onclick=\${ const k = "a"; @c[k] = 3; }>x</button>\n</program>\n`;
    expect(only(s1, DK).message).toContain("`@c` is an instance of `<card>`");
    const s2 = CARDD + `<program>\n    <card as=c if=(true)/>\n    <button onclick=\${ given c = @c :> { const k = "a"; c[k] = 3; } }>x</button>\n</program>\n`;
    expect(only(s2, DK).message).toContain("`c` is an instance of `<card>`");
    const s3 = CARDD + `<program>\n    <card as=c if=(true)/>\n    <button onclick=\${ given h = @c :> { const k = "a"; @c[k] = 3; } }>x</button>\n</program>\n`;
    expect(only(s3, DK).message).toContain("`@c` is an instance of `<card>`");
  });
  test("control: a handle on an own-valued declaration is not a struct value — not this code", () => {
    expect(codes(`<cnt:int=0/>\n<program>\n    <cnt as=c/>\n    <button onclick=\${ const k = "a"; @c[k] = 3; }>x</button>\n</program>\n`)).not.toContain(DK);
  });
  test("control: a conditional handle read unnarrowed keeps its E-DECL-HANDLE-NOT-NARROWED and the write its old refusal (no second report at the receiver)", () => {
    const src = CARDD + `<program>\n    <card as=c if=(true)/>\n    <button onclick=\${ const k = "a"; @c[k] = 3; }>x</button>\n</program>\n`;
    expect(codes(src)).not.toContain(DK);
    expect(codes(src).filter((c) => c === "E-DECL-HANDLE-NOT-NARROWED").length).toBeLessThanOrEqual(1);
  });
  test("control: a literal key on the nested field or the cell, a nested tape position, a spread literal, an untyped parameter alias — not this code", () => {
    const lit = codes(FN("        const o = { a: { b: 1 } };\n        o.a[\"b\"] = 1;"));
    expect(lit).not.toContain(DK);
    expect(lit.length).toBeGreaterThan(0);
    expect(codes(CFG(`    function f() { @cfg["a"] = 3; }\n    <button onclick=f()>x</button>`))).not.toContain(DK);
    const tape = FN("        const o = { a: [1, 2] };\n        o.a[k] = 1;").replace("k: string", "k: int");
    expect(codes(tape)).not.toContain(DK);
    const spread = codes(FN("        const b = { b: 1 };\n        const o = { ...b, a: { c: 1 } };\n        o.a[k] = 1;"));
    expect(spread).not.toContain(DK);
    expect(spread).toContain(SINK);
    expect(codes(prog("    function one(o: string, k: string) -> int {\n        const p = o;\n        p[k] = 1;\n        return 1;\n    }\n    <p>${one(\"x\", \"a\")}</p>"))).toEqual(["E-ASSIGN-TARGET"]);
  });
  test("control: an own-valued `single` declaration and an undeclared cell keep the §5.2 sink refusal", () => {
    expect(codes(`<cnt:int=0 single/>\n<program>\n    function f(k: string) { @cnt[k] = 3; }\n    <p>\${@cnt}</p>\n    <button onclick=f("a")>x</button>\n</program>\n`)).toEqual([SINK]);
    expect(codes(prog(`    function f(k: string) { @zz[k] = 3; }\n    <button onclick=f("a")>x</button>`))).toEqual([SINK]);
  });
  test("control: `o[k] += 1` and `o[k]++` keep their earlier refusals by name (not judged as a write)", () => {
    const c1 = codes(FN("        const o = { a: 1 };\n        o[k] += 1;"));
    expect(c1).toContain("E-BOOTSTRAP-UNSUPPORTED");
    expect(c1).not.toContain(DK);
    const c2 = codes(FN("        const o = { a: 1 };\n        o[k]++;"));
    expect(c2).toContain("E-BOOTSTRAP-UNSUPPORTED");
    expect(c2).not.toContain(DK);
  });
});

// ---- #2380 review LOW-1 / LOW-2: unreachable code, measured -----------------------------------------------------------
describe("LOW-1 / LOW-2: the paths the #2380 mutants R8 / R11 changed are not reachable", () => {
  test("LOW-1: a duration is never a declaration's own value — `<t=500ms/>` is a parse error, so no `.Dur` own type is read", () => {
    const c = codes(`<t=500ms/>\n<program>\n    fn f(v: t) -> string { return v; }\n    <p>\${f(@t)}</p>\n</program>\n`);
    expect(c[0]).toBe("E-PARSE-EXPR");
  });
  test("LOW-2: a value lambda's body sets its own lambda context — `arguments` in one is one E-ARGUMENTS-NOT-IN-SCRML (expression and block body)", () => {
    const s1 = prog("    let <v:int=1/>\n    <button onclick=${ const g: (x: int) => int = (x) => arguments.length; @v = g(1); }>x</button>\n    <p>${@v}</p>");
    expect(at(s1, only(s1, "E-ARGUMENTS-NOT-IN-SCRML"))).toBe("arguments");
    const s2 = prog("    function f() -> int {\n        const g: (x: int) => int = (x) => { return arguments.length; };\n        return g(1);\n    }\n    <p>${f()}</p>");
    expect(codes(s2)).toContain("E-ARGUMENTS-NOT-IN-SCRML");
    expect(codes(s2)).not.toContain("E-SCOPE-001");
  });
});

// ---- ruling E: a nested worker `<program>` is its own scope ----------------------------------------------------------
describe("ruling E (S489-worker-scope): measured — the bootstrap refuses a nested `<program>` by name, never as a name collision", () => {
  const NESTED = "a nested `<program>`";
  test("the §4.12.1 example: E-BOOTSTRAP-UNSUPPORTED for the nested `<program>`, no E-NAME-COLLIDES-STATE", () => {
    const src = `<program>\n    let <count:int=0/>\n    <program name="crunch">\n        fn work() -> int { const count = 5; return count; }\n    </program>\n    <p>\${@count}</p>\n</program>\n`;
    const d = only(src, "E-BOOTSTRAP-UNSUPPORTED");
    expect(d.message).toContain(NESTED);
  });
  test("the other direction (a worker local named like the WORKER's own cell) is refused too — by the same name refusal (fails closed)", () => {
    const src = `<program>\n    <program name="crunch">\n        let <count:int=0/>\n        fn work() -> int { const count = 5; return count; }\n    </program>\n    <p>a</p>\n</program>\n`;
    const r = errs(src);
    expect(r.length).toBeGreaterThan(0);
    expect(r.map((d) => d.code)).not.toContain("E-NAME-COLLIDES-STATE");
    expect(r.some((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes(NESTED))).toBe(true);
  });
  test("examples/13-worker.scrml: refused, with no E-NAME-COLLIDES-STATE", async () => {
    const res = await compileSource(join(import.meta.dir, "../../../examples/13-worker.scrml"));
    const e = res.diagnostics.filter((d) => d.severity === "error");
    expect(res.ok).toBe(false);
    expect(e.map((d) => d.code)).not.toContain("E-NAME-COLLIDES-STATE");
    expect(e.some((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes(NESTED))).toBe(true);
  }, 120000);
});

// ---- ruling D: a `single` declaration shown more than once is ONE instance -------------------------------------------
describe("ruling D (S489-single-mounts-shared): every mount of a `single` declaration is the same instance (shipping path, happy-dom)", () => {
  let n = 0;
  async function shown(src, clicks, sel) {
    const file = join(dir, `d${n++}.scrml`);
    writeFileSync(file, src);
    const res = await compileSource(file);
    if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
    const run = await runBootstrapArtifact(res.client.html, res.client.js, clicks.map((c) => ({ click: c })), {}, [], undefined);
    return [...run.body.querySelectorAll(sel)].map((e) => String(e.textContent).replace(/\s+/g, " ").trim());
  }
  const CARD = `<card:struct single>\n    let <open:bool=false/>\n</> renders <div class="c"><button class="t" onclick=(@card.open = !open)>t</button><span class="s">\${open ? "open" : "shut"}</span></div>\n`;
  const ROWS = (extra = "") => CARD + `<program>\n    <rows:int[replace]=([1, 2, 3])/>\n    <ul>\n    <each in=@rows>\n        <li><*card/></li>\n    </each>\n    </ul>\n${extra}</program>\n`;
  test("`<*card/>` in an `<each>`: every row shows the card; a click in the LAST row opens it in every row", async () => {
    expect(await shown(ROWS(), [], ".s")).toEqual(["shut", "shut", "shut"]);
    expect(await shown(ROWS(), ["li:nth-child(3) .t"], ".s")).toEqual(["open", "open", "open"]);
  }, 120000);
  test("`<*card/>` at two places, and a program read of `@card.open`: a click in one mount shows in both and in the read", async () => {
    const src = CARD + `<program>\n    <div id="a"><*card/></div>\n    <div id="b"><*card/></div>\n    <p id="r">\${@card.open ? "O" : "S"}</p>\n</program>\n`;
    expect(await shown(src, [], ".s, #r")).toEqual(["shut", "shut", "S"]);
    expect(await shown(src, ["#b .t"], ".s, #r")).toEqual(["open", "open", "O"]);
  }, 120000);
  test("a program write `@card.open = true` shows at every mount — in the `<each>` rows and outside it", async () => {
    expect(await shown(ROWS(`    <div id="o"><*card/></div>\n    <button id="w" onclick=\${ @card.open = true; }>w</button>\n`), ["#w"], ".s")).toEqual(["open", "open", "open", "open"]);
  }, 120000);
  test("a row added after the write mounts the same instance (it shows the state, not a fresh card)", async () => {
    const src = CARD + `<program>\n    <rows:int[free, append]=([1])/>\n    <each in=@rows>\n        <*card/>\n    </each>\n    <button id="add" onclick=\${ @rows.append(2); }>+</button>\n</program>\n`;
    expect(await shown(src, [".t", "#add"], ".s")).toEqual(["open", "open"]);
  }, 120000);
});
