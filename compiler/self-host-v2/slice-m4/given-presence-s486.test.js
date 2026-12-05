// given-presence-s486.test.js — lane s486-parse-presence: the bootstrap builds two more shapes of
// the soft-deprecated in-place presence guard (SPEC §42.2.3, §63.1 Stage 1).
//
// §42.2.3: the guard "— `given x :> { … }`, the multi-name `given x, y :> { … }`, the same guard
// inside a markup `${ … }`, and the `given x :>` match arm — is soft-deprecated. It is NOT removed:
// during the window it parses, lowers and runs exactly as this section states, and every site
// surfaces W-GIVEN-PRESENCE-DEPRECATED". Its canonical-form table: "`${ given @u :> { <p>…</p> } }`
// | `${ if (@u is given) { <p>…</p> } }`"; "Multi-narrowing is all-or-nothing". §42.5: "`given x`
// in a match arm → the arm's generated condition is `x !== null && x !== undefined`"; §42.2.3:
// "Inside the body, each named variable is narrowed".
//
// 1. The markup guard `${ given x, y :> { … } }` reads as its canonical `${ if (x is given && y is
//    given) { … } }` (parse.scrml markupGivenBuilt) — the emitted JS is the canonical form's.
// 2. A LEADING `given` guard arm of a `match` over an effect-free subject (parse.scrml givenArms /
//    guardedMatchValue / guardedMatchStmt): `match s { given x :> A, rest }` is `x is given ? A :
//    match s { rest }` where the value is used, `if (x is given) { A } else { match s { rest } }`
//    where the match starts a statement — again the canonical form's JS.
// Red on base 7ee93046a: every built shape below was E-BOOTSTRAP-UNSUPPORTED.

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
  dir = mkdtempSync(join(tmpdir(), "s486-given-presence-"));
}, { timeout: 120000 });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
afterEach(() => expectNoPageErrors());

const run = (src) => {
  const r = frontEnd(mods, [{ path: "t.scrml", src }]);
  return { ...r, diags: r.diags.filter((d) => d.code !== "E-DG-002") };
};
const codes = (src) => run(src).diags.map((d) => d.code);
const $ = (sel) => document.querySelector(sel);

// the emitted client JS of a program (scrml-boot's compile path)
let n = 0;
async function clientJs(src) {
  const file = join(dir, `app${n++}.scrml`);
  writeFileSync(file, src);
  const res = await compileSource(file);
  if (!res.ok) throw new Error("did not compile: " + res.diagnostics.filter((d) => d.severity === "error").map((d) => d.code + " " + d.message).join("; "));
  return res.client.js;
}

const CELLS = `    type Item:struct = { name: string }
    let <a:Item | not=not/>
    let <b:Item | not=not/>
    let <msg:string="none"/>
    function setA() { @a = { name: "x" }; }
    function setB() { @b = { name: "y" }; }`;
const prog = (fns, markup) => `<program>\n${CELLS}\n${fns}\n    <main>\n        <button id="setA" onclick=setA()>a</button>\n        <button id="setB" onclick=setB()>b</button>\n${markup}\n    </main>\n</program>\n`;

describe("§42.2.3 — the markup `${ given … :> { … } }` guard is built as its canonical `if`", () => {
  const ONE = `        <div id="g">\${ given @a :> { <p class="who">\${@a.name}</p> } }</div>`;
  const TWO = `        <div id="g">\${ given @a, @b :> { <p class="pair">\${@a.name}\${@b.name}</p> } }</div>`;

  test("one W-GIVEN-PRESENCE-DEPRECATED (Info), its span the head, naming the canonical form", () => {
    const src = prog("", ONE);
    const r = run(src);
    expect(r.diags.map((d) => d.code)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED"]);
    const [d] = r.diags;
    expect(d.severity).toBe("Info");
    expect(src.slice(d.span.start, d.span.end)).toBe("given @a :>");
    expect(d.message).toContain("if (@a is given)");
    expect(d.message).toContain("§42.2.3");
  });

  test("renders nothing while absent, the narrowed body once present (runtime)", async () => {
    const r = run(prog("", ONE));
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "given-markup-s486-one");
    expect(document.querySelectorAll("#g .who").length).toBe(0);
    click($("#setA"));
    expect(document.querySelectorAll("#g .who").length).toBe(1);
    expect($("#g .who").textContent).toBe("x");
  });

  test("multi-name is all-or-nothing (runtime)", async () => {
    const r = run(prog("", TWO));
    expect(r.diags.map((d) => d.code)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED"]);
    await loadProgram(r.core, "given-markup-s486-two");
    click($("#setA"));
    expect(document.querySelectorAll("#g .pair").length).toBe(0);
    click($("#setB"));
    expect($("#g .pair").textContent).toBe("xy");
  });

  test("a body that is one expression (no markup) is the value-form `if` (runtime)", async () => {
    const r = run(prog("", `        <p id="v">\${ given @a :> { @a.name } }</p>`));
    expect(r.diags.map((d) => d.code)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED"]);
    await loadProgram(r.core, "given-markup-s486-value");
    expect($("#v").textContent.trim()).toBe("");
    click($("#setA"));
    expect($("#v").textContent.trim()).toBe("x");
  });

  test("the emitted JS equals the canonical form's — markup body and value body", async () => {
    const canon = (s) => s.replace("given @a, @b :>", "if (@a is given && @b is given)").replace("given @a :>", "if (@a is given)");
    for (const m of [ONE, TWO, `        <p id="v">\${ given @a :> { @a.name } }</p>`]) {
      expect(await clientJs(prog("", m))).toBe(await clientJs(prog("", canon(m))));
    }
  }, 240000);

  test("still refused: a `->` separator (a standalone guard takes `:>`), a comparison head, a brace-less body", () => {
    expect(codes(prog("", `        \${ given @a -> { <p>x</p> } }`))).toEqual(["E-SYNTAX-044"]);
    expect(codes(prog("", `        \${ given @a > 0 :> { <p>x</p> } }`))).toEqual(["E-SYNTAX-044"]);
    expect(codes(prog("", `        \${ given @a :> "x" }`))).toEqual(["E-SYNTAX-044"]);
  });
});

describe("§42.2.3 / §42.5 — a leading `given` guard arm of a `match` is built", () => {
  const FNS = `    type K:enum = { A, B }
    <k:K=.B/>
    let <w:int=0/>
    function lg(x: string) { @msg = x; }
    function f(n: int | not, m: int | not) -> int {
        return match @k {
            given n :> n + 1,
            given m :> { m * 2 },
            .A :> 2,
            .B :> 3
        };
    }
    function g(n: int | not) {
        match K.A {
            given n :> { @w = n; },
            .A :> lg("a"),
            .B :> { lg("b"); }
        }
    }
    function go() {
        @msg = \`\${f(5, not)} \${f(not, 4)} \${f(not, not)}\`;
    }
    function go2() { g(not); }
    function go3() { g(9); }`;
  const MK = `        <button id="go" onclick=go()>go</button>\n        <button id="go2" onclick=go2()>go2</button>\n        <button id="go3" onclick=go3()>go3</button>\n        <p id="m">\${@msg}</p>\n        <p id="w">\${@w}</p>`;

  test("one W-GIVEN-PRESENCE-DEPRECATED per guard arm and nothing else; the arm body is narrowed", () => {
    const src = prog(FNS, MK);
    const r = run(src);
    expect(r.diags.map((d) => d.code)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED", "W-GIVEN-PRESENCE-DEPRECATED", "W-GIVEN-PRESENCE-DEPRECATED"]);
    expect(src.slice(r.diags[0].span.start, r.diags[0].span.end)).toBe("given n :>");
  });

  test("value and statement position run in arm order (runtime)", async () => {
    const r = run(prog(FNS, MK));
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "given-arm-s486");
    click($("#go"));
    expect($("#m").textContent).toBe("6 8 3");
    click($("#go2"));
    expect($("#m").textContent).toBe("a");
    click($("#go3"));
    expect($("#w").textContent).toBe("9");
  });

  test("the emitted JS equals the canonical form's (choice / if-else before the match)", async () => {
    const canonFns = FNS
      .replace(`        return match @k {
            given n :> n + 1,
            given m :> { m * 2 },
            .A :> 2,
            .B :> 3
        };`, `        return n is given ? n + 1 : m is given ? m * 2 : match @k {
            .A :> 2,
            .B :> 3
        };`)
      .replace(`        match K.A {
            given n :> { @w = n; },
            .A :> lg("a"),
            .B :> { lg("b"); }
        }`, `        if (n is given) { @w = n; } else {
            match K.A {
                .A :> lg("a"),
                .B :> { lg("b"); }
            }
        }`);
    expect(canonFns).not.toBe(FNS);
    expect(await clientJs(prog(FNS, MK))).toBe(await clientJs(prog(canonFns, MK)));
  }, 240000);

  const only = (src) => expect(codes(src)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  const one = (subject, arms) => prog(`    type K:enum = { A, B }
    function pick() -> K { return .A; }
    function go() {
        let n: int | not = 5;
        @msg = match ${subject} {
${arms}
        };
    }`, `        <button onclick=go()>go</button>`);

  test("still refused: a guard arm after a pattern arm", () => {
    only(one("K.A", `            .A :> "a",\n            given n :> "n",\n            .B :> "b"`));
  });

  test("still refused: a subject with an effect (the test would run before it)", () => {
    only(one("pick()", `            given n :> "n",\n            .A :> "a",\n            .B :> "b"`));
  });

  test("still refused: a guard arm with no arm after it", () => {
    only(one("K.A", `            given n :> "n"`));
  });

  test("a value-position guard arm with statements is refused by name", () => {
    expect(codes(one("K.A", `            given n :> { lg(); lift "n"; },\n            .A :> "a",\n            .B :> "b"`))).toContain("E-BOOTSTRAP-UNSUPPORTED");
  });
});

// s486-parse-followups (LOW-1 of the #2221 review): guardedMatchStmt judges the arms with armTails
// and keeps the arms armTails hands back (`if (rx is given) all = handledArms(rx);`). Without that
// line a guard arm's `lift` outside a loop is silently dropped (fail open), and a `lift` inside a
// loop is read as a value arm. §10.4: "`lift` is forbidden in bare `function` bodies (E-SYNTAX-002)";
// §18.5: a block arm in a statement position yields nothing — its `lift` accumulates into the
// enclosing loop's value.
describe("§42.2.3 / §18.5 — a statement guard arm's `lift` is judged as a plain arm's", () => {
  test("a guard arm `{ lift n; }` in a statement `match` of a plain function, no loop: E-SYNTAX-002", () => {
    const src = `<program>
    type K:enum = { A, B }
    let <k:K=.A/>
    let <msg:string="none"/>
    function f(n: int | not) {
        match @k {
            given n :> { lift n; },
            .A :> { @msg = "a"; },
            .B :> { @msg = "b"; }
        }
    }
    <main>
        <p>\${@msg}</p>
    </main>
</program>
`;
    const r = run(src);
    expect(r.diags.map((d) => d.code)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED", "E-SYNTAX-002"]);
    const d = r.diags[1];
    expect(src.slice(d.span.start, d.span.end)).toBe("lift n");
  });

  const LOOP = `<program>
    type K:enum = { A, B }
    <k:K=.B/>
    let <msg:string="none"/>
    function f(n: int | not) -> int[] {
        const xs: int[] = [1, 2];
        const ys: int[] = for (const x of xs) {
            match @k {
                given n :> { lift x + n; },
                .A :> { lift x; },
                .B :> { lift 0; }
            }
        };
        return ys;
    }
    function go() {
        const a: int[] = f(5);
        const b: int[] = f(not);
        @msg = \`\${a.length}:\${a[0]},\${a[1]} \${b.length}:\${b[0]},\${b[1]}\`;
    }
    <main>
        <button id="go" onclick=go()>go</button>
        <p id="m">\${@msg}</p>
    </main>
</program>
`;

  test("the same arm inside a bound `for`: only the deprecation note", () => {
    expect(codes(LOOP)).toEqual(["W-GIVEN-PRESENCE-DEPRECATED"]);
  });

  test("the same arm inside a bound `for` lifts into the loop's tape, in arm order (runtime)", async () => {
    const r = run(LOOP);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "given-arm-s486-lift-loop");
    click($("#go"));
    expect($("#m").textContent).toBe("2:6,7 2:0,0");
  });
});
