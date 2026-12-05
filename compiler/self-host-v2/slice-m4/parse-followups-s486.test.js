// parse-followups-s486.test.js — lane s486-parse-followups: bootstrap parse.scrml / lex.scrml follow-ups.
//
// 1. (#2221 review LOW-2) A `{ match s { given x :> …, … } }` brace that is an arm's or a value-`if`
//    branch's ONE expression is that expression (§18.5: "a brace holding ONE expression is that
//    expression"; §7.2.2 rule 3), so its `match` is the value form (guardedMatchValue), not the
//    statement form guardedMatchStmt builds. In a statement position the brace is a statement list
//    again (§18.5 "In a STATEMENT position a block arm yields nothing"; armTails re-reads it).
//    Red on base: E-BOOTSTRAP-UNSUPPORTED "a `{ … }` arm with statements …" for a brace that holds
//    none. (#2221 review NIT-1) The refusal of a guard arm the bootstrap does not build names its
//    one reason.
// 2. (g-boot-bare-break-continue-arm-refused-s486) §18.2: `leave-stmt ::= … | 'break' Label? |
//    'continue' Label?`; "It means exactly what the same statement means as the only statement of
//    a `{ }` block arm"; "A bare leave arm is legal exactly where the braced one is." Red on base:
//    E-BOOTSTRAP-UNSUPPORTED "… loops are not in the bootstrap".
// 3. Numeric literals (§7.2: "All JavaScript that is valid in a Bun execution context is valid
//    inside `${ }`, except the constructs §7.2.1 excludes"; §66.3 rule 3: "An integer literal infers
//    `int`"): binary `0b101`, octal `0o17` and digit separators `1_000` / `0x1_0` are JavaScript
//    numeric literals (ECMAScript NumericLiteral, NumericLiteralSeparator) and §7.2.1 excludes none
//    of them. Red on base: E-STMT-MISSING-SEMICOLON + E-SCOPE-001 (`0` then the name `b101`).

import { describe, test, expect, beforeAll, afterAll, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";
import { compileSource } from "../../../scripts/scrml-boot.ts";

let mods;
let dir;
beforeAll(() => {
  ({ mods } = loadM2());
  warmLoadProgram();
  dir = mkdtempSync(join(tmpdir(), "s486-parse-followups-"));
}, { timeout: 120000 });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
afterEach(() => expectNoPageErrors());

const run = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  return { ...r, diags: r.diags.filter((d) => d.code !== "E-DG-002") };
};
const codes = (src) => run(src).diags.map((d) => d.code);
const errors = (src) => run(src).diags.filter((d) => d.severity === "Error").map((d) => d.code);
const $ = (sel) => document.querySelector(sel);

let n = 0;
async function clientJs(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  const res = await compileSource(file);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  return res.client.js;
}

const prog = (fns, extra = "") => `<program>
    type K:enum = { A, B }
    let <k:K=.A/>
    let <msg:string="none"/>
    let <w:int=0/>
    function lg(x: string) { @msg = x; }
${fns}
    <main>
        <button id="go" onclick=go()>go</button>
        <button id="b" onclick={ @k = .B; }>b</button>
        <p id="m">\${@msg}</p>
        <p id="w">\${@w}</p>
${extra}
    </main>
</program>
`;

describe("#2221 LOW-2 — a `{ match … given … }` brace whose value is used is that value", () => {
  const ARM = prog(`    function f(n: int | not) -> int {
        return match @k {
            .A :> { match @k { given n :> 1, .A :> 2, .B :> 3 } },
            .B :> 0
        };
    }
    function go() { @msg = \`\${f(5)} \${f(not)}\`; }`);
  const VIF = prog(`    function f(n: int | not) -> int {
        const v: int = if (@k == .A) { match @k { given n :> 1, .A :> 2, .B :> 3 } } else { 0 };
        return v;
    }
    function go() { @msg = \`\${f(5)} \${f(not)}\`; }`);

  test("a match arm's `{ match … }`: only the deprecation note", () => {
    expect(codes(ARM)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED"]);
  });

  test("a value-`if` branch's `{ match … }`: only the deprecation note", () => {
    expect(codes(VIF)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED"]);
  });

  test("both run in arm order (runtime)", async () => {
    for (const [src, name] of [[ARM, "lowtwo-arm"], [VIF, "lowtwo-vif"]]) {
      const r = run(src);
      expect(mods.check.checkCore(r.core)).toEqual([]);
      await loadProgram(r.core, name);
      click($("#go"));
      expect($("#m").textContent).toBe("1 2");
    }
  });

  test("the emitted JS equals the canonical form's (the inner choice written out)", async () => {
    const canon = ARM.replace("{ match @k { given n :> 1, .A :> 2, .B :> 3 } }", "{ n is given ? 1 : match @k { .A :> 2, .B :> 3 } }");
    expect(canon).not.toBe(ARM);
    expect(await clientJs(ARM)).toBe(await clientJs(canon));
  }, 240000);

  // the statement reading is kept where the brace is a statement list (armTails re-reads it)
  const STMT = prog(`    function f(n: int | not) {
        match @k {
            .A :> { match @k { given n :> { @w = n; }, .A :> lg("a"), .B :> lg("b") } },
            .B :> lg("outer b")
        }
    }
    function go() { f(not); f(7); }`);

  test("in a statement `match` the brace is still a statement list: guard arm with statements, no report", () => {
    expect(codes(STMT)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED"]);
  });

  test("…and it runs as the statement form (runtime)", async () => {
    const r = run(STMT);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "lowtwo-stmt");
    click($("#go"));
    expect($("#m").textContent).toBe("a");
    expect($("#w").textContent).toBe("7");
  });

  test("a statement-position brace that holds one expression still owes its `;` (§7.2.2 rule 1)", () => {
    const src = prog(`    function f(n: int | not) {
        match @k {
            .A :> { match @k { given n :> { @w = n; }, .A :> lg("a"), .B :> lg("b") } },
            .B :> { lg("outer b") }
        }
    }
    function go() { f(not); }`);
    expect(codes(src)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED", "E-STMT-MISSING-SEMICOLON"]);
  });

  test("a value-used inner guard arm with statements is still refused", () => {
    const src = prog(`    function f(n: int | not) -> int {
        return match @k {
            .A :> { match @k { given n :> { lg("x"); lift n; }, .A :> 2, .B :> 3 } },
            .B :> 0
        };
    }
    function go() { @msg = \`\${f(5)}\`; }`);
    expect(errors(src)).toContain("E-BOOTSTRAP-UNSUPPORTED");
  });
});

describe("#2221 NIT-1 — a refused guard arm names its reason", () => {
  const one = (subject, arms) => prog(`    function pick() -> K { return .A; }
    function go() {
        let n: int | not = 5;
        const xs: K[] = [.A];
        @msg = match ${subject} {
${arms}
        };
    }`);
  const msgOf = (src) => {
    const ds = run(src).diags.filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED");
    expect(ds.length).toBe(1);
    return ds[0].message;
  };

  test("a subject that is not a plain read: names the whitelist, not an effect", () => {
    for (const s of ["pick()", "xs[0]"]) {
      const m = msgOf(one(s, `            given n :> "n",\n            .A :> "a",\n            .B :> "b"`));
      expect(m).toContain("this one's subject is not a name, a cell, `@.`, a literal, a variant or a member of one");
      expect(m).not.toContain("effect");
    }
  });

  test("after a pattern arm", () => {
    expect(msgOf(one("K.A", `            .A :> "a",\n            given n :> "n",\n            .B :> "b"`))).toContain("this one comes after a pattern arm");
  });

  test("with no arm after it", () => {
    expect(msgOf(one("K.A", `            given n :> "n"`))).toContain("this one has no arm after it");
  });
});

describe("§18.2 — a bare `break` / `continue` arm is the braced one", () => {
  const BARE = prog(`    function f() -> int {
        let s: int = 0;
        for (const x of [1, 2, 3, 4]) {
            match x {
                1 :> continue,
                3 :> break,
                else :> { s = s + x; }
            }
        }
        return s;
    }
    function g() -> int {
        let s: int = 0;
        outer: for (const x of [1, 2, 3]) {
            for (const y of [10, 20]) {
                match y {
                    10 :> { s = s + x; },
                    else :> continue outer
                }
            }
        }
        for (const z of [1, 2]) {
            match z { 2 :> break outer2, else :> { s = s + 100; } }
        }
        return s;
    }
    function go() { @msg = \`\${f()} \${g()}\`; }`);
  const BRACED = BARE
    .replace("1 :> continue,", "1 :> { continue; },")
    .replace("3 :> break,", "3 :> { break; },")
    .replace("else :> continue outer", "else :> { continue outer; }")
    .replace("2 :> break outer2,", "2 :> { break outer2; },");

  test("the same diagnostics as the braced form (an unknown label included)", () => {
    expect(BRACED).not.toBe(BARE);
    const bare = codes(BARE);
    expect(bare).not.toContain("E-BOOTSTRAP-UNSUPPORTED");
    expect(bare).toEqual(codes(BRACED));
  });

  const OK = BARE.replace("match z { 2 :> break outer2, else :> { s = s + 100; } }", "match z { 2 :> break, else :> { s = s + 100; } }");

  test("clean, and runs as the braced form (runtime)", async () => {
    expect(codes(OK)).toEqual([]);
    const r = run(OK);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "bare-break-continue");
    click($("#go"));
    expect($("#m").textContent).toBe("2 106");
  });

  test("the emitted JS equals the braced form's", async () => {
    const braced = OK
      .replace("1 :> continue,", "1 :> { continue; },")
      .replace("3 :> break,", "3 :> { break; },")
      .replace("else :> continue outer", "else :> { continue outer; }")
      .replace("2 :> break,", "2 :> { break; },");
    expect(braced).not.toBe(OK);
    expect(await clientJs(OK)).toBe(await clientJs(braced));
  }, 240000);

  test("outside a loop: the braced form's report (§18.2 \"legal exactly where the braced one is\")", () => {
    const fn = (arm) => prog(`    function f(x: int) {
        match x { 1 :> ${arm}, else :> lg("e") }
    }
    function go() { f(1); }`);
    for (const [bare, braced] of [["break", "{ break; }"], ["continue", "{ continue; }"]]) {
      const c = errors(fn(bare));
      expect(c.length).toBeGreaterThan(0);
      expect(c).not.toContain("E-BOOTSTRAP-UNSUPPORTED");
      expect(c).toEqual(errors(fn(braced)));
    }
  });

  test("something after the leave in a bare arm is a parse error, as after a bare `return`", () => {
    const src = prog(`    function f() {
        for (const x of [1, 2]) {
            match x { 1 :> break 2, else :> lg("e") }
        }
    }
    function go() { f(); }`);
    expect(errors(src)).toContain("E-PARSE-ARM");
  });
});

describe("§7.2 / §66.3 — binary, octal and digit-separated numeric literals", () => {
  const NUMS = prog(`    function go() {
        const a: int = 0b101;
        const b: int = 0o17;
        const c: int = 1_000;
        const d: int = 0x1_0;
        const e: number = 1_000.5;
        const f: int = 0B1_1;
        const g: int = 0O1_0;
        const h: number = 1e1_0;
        const i: number = 0.000_5;
        @msg = \`\${a} \${b} \${c} \${d} \${e} \${f} \${g} \${h} \${i}\`;
    }`);

  test("the lexer: one token, its text as written, its payload without separators", () => {
    const kindOf = (k) => (typeof k === "object" && k !== null ? k.variant : k);
    const toks = (src) => mods.lex.lexFrom(src, 0, mods.lex.LexStop?.Balanced ?? { variant: "Balanced" }).tokens
      .filter((t) => kindOf(t.kind) !== "Eof").map((t) => [kindOf(t.kind), t.text, t.kind.data?.raw]);
    expect(toks("0b101")).toEqual([["NumberLit", "0b101", "0b101"]]);
    expect(toks("0O17")).toEqual([["NumberLit", "0O17", "0O17"]]);
    expect(toks("1_000_000")).toEqual([["NumberLit", "1_000_000", "1000000"]]);
    expect(toks("0xF_F")).toEqual([["NumberLit", "0xF_F", "0xFF"]]);
    expect(toks("1_0.2_5e1_0")).toEqual([["NumberLit", "1_0.2_5e1_0", "10.25e10"]]);
    expect(toks("0..1_0").map((t) => t[0])).toEqual(["NumberLit", "DotDot", "NumberLit"]);
    // s486-parse-literals: a malformed literal is one `.Unknown` token over its run
    // (parse-literals-s486.test.js)
    expect(toks("1_").map((t) => t[1])).toEqual(["1_"]);
    expect(toks("0_1").map((t) => t[1])).toEqual(["0_1"]);
    expect(toks("0b2").map((t) => t[1])).toEqual(["0b2"]);
    expect(toks("1e").map((t) => t[1])).toEqual(["1e"]);
  });

  test("lexed as one numeric token each: no diagnostic", () => {
    expect(codes(NUMS)).toEqual([]);
  });

  test("each has its JavaScript value at run time", async () => {
    const r = run(NUMS);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "num-literals");
    click($("#go"));
    expect($("#m").textContent).toBe("5 15 1000 16 1000.5 3 8 10000000000 0.0005");
  });

  test("an integer literal in any base infers `int`; a fraction or exponent `number` (§66.3 rule 3)", () => {
    const decl = (t, v) => prog(`    function go() { const x: ${t} = ${v}; @msg = \`\${x}\`; }`);
    for (const v of ["0b101", "0o17", "1_000", "0x1_0"]) expect(codes(decl("int", v))).toEqual([]);
    for (const v of ["1_000.5", "1e1_0"]) expect(errors(decl("int", v)).length).toBeGreaterThan(0);
  });

  test("a separator-written literal is the same value as the plain one (the emitted JS is equal)", async () => {
    const a = prog(`    function go() { const c: int = 1_000; const d: int = 0x1_0; @msg = \`\${c + d}\`; }`);
    const b = prog(`    function go() { const c: int = 1000; const d: int = 0x10; @msg = \`\${c + d}\`; }`);
    expect(await clientJs(a)).toBe(await clientJs(b));
  }, 240000);

  test("a literal-match arm and a value fact read the separated literal's value", async () => {
    const src = prog(`    function go() {
        const x: int = 1000;
        @msg = match x { 1_000 :> "thousand", 0b11 :> "three", else :> "other" };
    }`);
    expect(codes(src)).toEqual([]);
    const r = run(src);
    await loadProgram(r.core, "num-literal-arms");
    click($("#go"));
    expect($("#m").textContent).toBe("thousand");
  });

  test("a malformed literal is refused (never read as another number)", () => {
    const bad = (v) => prog(`    function go() { const x: number = ${v}; @msg = \`\${x}\`; }`);
    for (const v of ["1_", "1__0", "0_1", "0b2", "0o8", "0b", "0x", "0x_1", "1_.5", "1._5", "1e_5", "0b1_", "1e", "1e+", "0x1__0", "0b1_2"]) {
      expect(errors(bad(v)).length, v).toBeGreaterThan(0);
    }
  });
});
