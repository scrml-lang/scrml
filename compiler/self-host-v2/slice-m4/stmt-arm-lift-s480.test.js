// stmt-arm-lift-s480.test.js — s480-runtime item 17 (g-bootstrap-loop-value-form-residue-s469, the
// statement-arm `lift` bullet).
//
// Ruling (user-voice-scrml.md S479 "⭐ RULED — the rest of S478 hand-off §3.B", item 17):
//   "**g-bootstrap-loop-value-form-residue-s469** — Rec: INTERIM refusal lifted by building §49.6 rule 7
//    (a statement-arm `lift` goes to the nearest bound loop)."
// SPEC §49.6 rule 7: "A `lift` goes to the **nearest enclosing bound loop** — through any statement loops,
//   `if`s, `match` arms and `!{}` arms in between. A nested `for-binding` captures its own lifts; they do
//   not reach the outer loop."
// SPEC §18.5: "In a STATEMENT position a block arm yields nothing and needs no `lift`." — a VALUE-position
//   arm's `lift` stays the arm's value (unchanged, pinned below).
//
// RED ON BASE: every runtime test — base refused a `lift` in a statement-position arm block with
// E-BOOTSTRAP-UNSUPPORTED.

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 120000 });
afterEach(() => expectNoPageErrors());

const run = (src) => frontEnd(mods, [{ path: "t.scrml", src }]);
const codes = (src) => [...new Set(run(src).diags.map((d) => d.code))].sort();
const clean = (src) => {
  const r = run(src);
  expect(r.diags.map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return r;
};
const $ = (sel) => document.querySelector(sel);
let k = 0;

const T = `    type E:enum = { A, B, C }\n    type BadError:enum = { Bad }`;
// `f(ys, e)` over `[3, 4, 5]`; its result, shown as text in `#o`
const prog = (body, ret = "string", extra = "") => `<program>
${T}
    <zs:int[]=([3, 4, 5])/>
${extra}    function f(ys: int[], e: E) -> ${ret} {
${body}
    }
    <main>
        <p id="o">\${f(@zs, E.A)}</p>
        <p id="b">\${f(@zs, E.B)}</p>
    </main>
</program>
`;
const shows = async (body, a, b, extra = "") => {
  await loadProgram(clean(prog(body, "string", extra)).core, "s480sal-" + k++, []);
  expect($("#o").textContent).toBe(a);
  expect($("#b").textContent).toBe(b);
};
const txt = `return xs.map(v => \`\${v}\`).join(",");`;

describe("§49.6 rule 7 — a statement-position arm's `lift` goes to the nearest bound loop (runtime)", () => {
  test("a statement `match` arm block's LAST-statement `lift`, and a `lift` before it", async () => {
    await shows(`        const xs = for (y of ys) {
            match e {
                .A :> { lift y; lift 0; },
                .B :> { lift y * 10; },
                .C :> { }
            }
        };
        ${txt}`, "3,0,4,0,5,0", "30,40,50");
  });

  test("a `match` on a value inside the loop (per iteration), arms that lift and arms that do not", async () => {
    await shows(`        const xs = for (y of ys) {
            match y {
                3 :> { lift 1; },
                5 :> { lift y; },
                else :> { }
            }
        };
        ${txt}`, "1,5", "1,5");
  });

  test("through an `if` and a statement loop inside the arm", async () => {
    await shows(`        const xs = for (y of ys) {
            match e {
                .A :> {
                    if (y > 3) { lift y; }
                    for (i of 0..2) { lift i; }
                },
                .B :> { },
                .C :> { }
            }
        };
        ${txt}`, "0,1,4,0,1,5,0,1", "");
  });

  test("a statement `!{}` arm block's `lift` goes to the loop; the success path lifts after it", async () => {
    const extra = `    function g(n: int)! BadError {\n        if (n == 4) fail .Bad;\n        return n;\n    }\n`;
    await shows(`        const xs = for (y of ys) {
            g(y) !{ .Bad :> { lift 99; } };
            lift y;
        };
        ${txt}`, "3,99,4,5", "3,99,4,5", extra);
  });

  test("a nested bound loop inside the arm captures its own lifts (rule 7, second sentence)", async () => {
    await shows(`        const xs = for (y of ys) {
            match e {
                .A :> {
                    const inner = for (i of 0..2) { lift i + y; };
                    lift inner.length;
                },
                .B :> { lift 7; },
                .C :> { }
            }
        };
        ${txt}`, "2,2,2", "7,7,7");
  });

  test("the binder is typed by its arm lifts: `.length` reads it, and a written element type checks them (E-TYPE-031)", async () => {
    await shows(`        const xs = for (y of ys) {
            match e {
                .A :> { lift y; lift 0; },
                .B :> { },
                .C :> { }
            }
        };
        return \`\${xs.length}\`;`, "6", "0");
    expect(codes(prog(`        const xs: string[] = for (y of ys) {
            match e {
                .A :> { lift y; },
                .B :> { },
                .C :> { }
            }
        };
        return xs.join(",");`))).toEqual(["E-TYPE-031"]);
  });

  test("E-LOOP-007 counts a lift reached only through a statement arm", () => {
    expect(codes(prog(`        const xs = for (y of ys) {
            match e {
                .A :> { lift y; },
                .B :> { },
                .C :> { }
            }
        };
        ${txt}`))).toEqual([]);
  });
});

describe("unchanged — what rule 7 does not reach", () => {
  test("a VALUE-position arm block's `lift` is the arm's value (§18.5), not a loop lift", async () => {
    await shows(`        const xs = for (y of ys) {
            const v = match e {
                .A :> { lift y + 1; },
                .B :> { lift 0; },
                .C :> { lift 0; }
            };
            lift v;
        };
        ${txt}`, "4,5,6", "0,0,0");
  });

  // s486-analyze-folds (#2221 review NIT-2): in a bare `function` body no bound loop takes it, so it is
  // §10.4's "`lift` inside a bare `function name() { ... }` body SHALL be a compile error (E-SYNTAX-002)"
  // — the code a guard arm's `lift` gets there too; elsewhere (a handler) the INTERIM refusal by name
  test("a statement-arm `lift` with no bound loop around it: E-SYNTAX-002 in a bare `function`", () => {
    const src = prog(`        match e {
            .A :> { lift 1; },
            .B :> { },
            .C :> { }
        }
        return "x";`);
    const r = run(src);
    expect(r.diags.map((d) => d.code)).toEqual(["E-SYNTAX-002"]);
    expect(r.diags[0].message).toContain("bare `function` body (§10.4)");
  });

  // s487-analyze-folds r1 (#2249 review MED-1): §49.6.2 "… (E-SYNTAX-002) … unless the loop is bound
  // (rule 7: the `lift` goes to the bound loop)" — a statement `match` inside a VALUE arm inside a
  // bound `for` in a bare `function` has a bound loop around it, so it is not §10.4's fault: it keeps
  // the INTERIM refusal (the value arm between them is not routed through), by name, as on base. The
  // guard twin (a `given` arm, read as the parser's `if` chain — guardIfEnv) reports the same.
  for (const [label, arm] of [["plain", ".B(m) :> { lift 9; }"], ["guard", "given n :> { lift 9; }"]]) {
    test(`a statement-arm \`lift\` inside a value arm inside a bound loop in a bare \`function\` (${label}): not E-SYNTAX-002`, () => {
      const src = `<program>
    type K:enum = { A, B(n: int), C }
    let <log:string=""/>
    function f(k: K, n: int | not) -> int[] { const xs = for (const i of [1, 2]) { const y = match k { .A :> { match k { ${arm}, .A :> { @log = "a"; }, else :> { @log = "c"; } }; lift 5; }, else :> 0 }; lift y; }; return xs; }
    <p id="o">\${@log}</p>
</program>
`;
      const errs = run(src).diags.filter((d) => d.code.startsWith("E-"));
      expect(errs.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(errs[0].message).toContain("inside a loop");
      expect(errs[0].message).toContain("§49.6 rule 7");
    });
  }

  // s487-analyze-next (#2249 r1 review NIT-A): the same holds two statement arms deeper — a statement arm
  // inside a statement arm inside a value arm inside a bound loop. Each statement arm keeps the `outer` of
  // the context it stands in (armLift: `.LiftInArm(outer: ou) :> LiftInArm(ou)`), so the innermost `lift`
  // still knows the bound loop is there, past the value arm: the INTERIM refusal, not §10.4's E-SYNTAX-002
  // (§49.6.2: "… (E-SYNTAX-002) … unless the loop is bound"). The middle arm plain, and a guard arm (read
  // as the parser's `if` chain, guardIfEnv); the innermost arm is a plain one either way, so it goes
  // through armLift's `LiftInArm` case.
  for (const [label, arm] of [["plain", ".B(m) :>"], ["guard", "given n :>"]]) {
    test(`a \`lift\` two statement arms deep inside a value arm inside a bound loop (${label} middle arm): not E-SYNTAX-002`, () => {
      const src = `<program>
    type K:enum = { A, B(n: int), C }
    let <log:string=""/>
    function f(k: K, n: int | not) -> int[] { const xs = for (const i of [1, 2]) { const y = match k { .A :> { match k { ${arm} { match k { .B(z) :> { lift 9; }, else :> { @log = "q"; } }; }, else :> { @log = "c"; } }; lift 5; }, else :> 0 }; lift y; }; return xs; }
    <p>\${@log}</p>
</program>
`;
      const errs = run(src).diags.filter((d) => d.code.startsWith("E-"));
      expect(errs.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(errs[0].message).toContain("inside a loop");
      expect(errs[0].message).toContain("the value arm between them");
    });
  }

  // s487-analyze-next (#2249 r1 review NIT-B): when a BLOCK LAMBDA stands between the `lift` and the bound
  // loop — the lambda in the loop around the value `match`, or inside the value arm — the lambda is the
  // nearer boundary (§49.4.3: "An arrow function inside a loop body does not participate in the enclosing
  // loop's break/continue scope"), so the refusal names it, not "the value arm between them". Refusal and
  // code unchanged (the block-callback INTERIM refusals report as before).
  const lamProg = (fbody) => `<program>
    type K:enum = { A, B(n: int), C }
    let <log:string=""/>
    function f(k: K, n: int | not) -> int[] { ${fbody} }
    <p>\${@log}</p>
</program>
`;
  const inner = `match k { .B(m) :> { lift 9; }, .A :> { @log = "a"; }, else :> { @log = "c"; } }`;
  for (const [label, fbody] of [
    ["the lambda around the value `match`", `const xs = for (const i of [1, 2]) { const g = (q: int) => { const y = match k { .A :> { ${inner}; lift 5; }, else :> 0 }; return y; }; lift g(i); }; return xs;`],
    ["the lambda inside the value arm", `const xs = for (const i of [1, 2]) { const y = match k { .A :> { const g = (q: int) => { ${inner}; return 0; }; lift g(1); }, else :> 0 }; lift y; }; return xs;`],
  ]) {
    test(`a statement-arm \`lift\` with a block lambda between it and the bound loop (${label}): the refusal names the lambda`, () => {
      const r = run(lamProg(fbody));
      const lifts = r.diags.filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.startsWith("this `lift` in a statement-position"));
      expect(lifts.length).toBe(1);
      expect(lifts[0].message).toContain("inside a block lambda");
      expect(lifts[0].message).not.toContain("the value arm between them");
      // s487-analyze-next2 (#2257 review NIT-3): the value arm that also stands between them is named too
      expect(lifts[0].message).toContain("An arm whose value is used also stands between the `lift` and the loop");
      expect(r.diags.filter((d) => d.code.startsWith("E-") && d.code !== "E-BOOTSTRAP-UNSUPPORTED")).toEqual([]);
    });
  }
  // …and a lambda that holds the whole loop is not between them: the value-arm message stays
  test("a block lambda AROUND the bound loop is not between the `lift` and the loop: the value-arm refusal", () => {
    const r = run(lamProg(`const g = (q: int) => { const xs = for (const i of [1, 2]) { const y = match k { .A :> { ${inner}; lift 5; }, else :> 0 }; lift y; }; return 0; }; return [g(1)];`));
    const lifts = r.diags.filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.startsWith("this `lift` in a statement-position"));
    expect(lifts.length).toBe(1);
    expect(lifts[0].message).toContain("the value arm between them");
  });

  // …and with the same shape but NO loop around the value `match`, it is §10.4's E-SYNTAX-002 (both twins)
  for (const [label, arm] of [["plain", ".B(m) :> { lift 9; }"], ["guard", "given n :> { lift 9; }"]]) {
    test(`a statement-arm \`lift\` inside a value arm with no loop around it in a bare \`function\` (${label}): E-SYNTAX-002`, () => {
      const src = `<program>
    type K:enum = { A, B(n: int), C }
    let <log:string=""/>
    function f(k: K, n: int | not) -> int { const y = match k { .A :> { match k { ${arm}, .A :> { @log = "a"; }, else :> { @log = "c"; } }; lift 5; }, else :> 0 }; return y; }
    <p id="o">\${@log}</p>
</program>
`;
      const errs = run(src).diags.filter((d) => d.code.startsWith("E-"));
      expect(errs.map((d) => d.code)).toEqual(["E-SYNTAX-002"]);
    });
  }

  test("INTERIM — a Tier-0 `${ for … }` loop's statement-arm `lift` is still refused by name (its rows are not read)", () => {
    const src = `<program>\n    type E:enum = { A, B }\n    <zs:int[]=([3, 4, 5])/>\n    <e:E=(E.A)/>\n    <main>\n        <ul>\${ for (y of @zs) { match @e { .A :> { lift <li>\${y}</li>; }, .B :> { lift <b>\${y}</b>; } } } }</ul>\n    </main>\n</program>\n`;
    const r = run(src);
    // (the loop then lifts nothing that counts, so E-LOOP-007 follows — as on base)
    expect([...new Set(r.diags.map((d) => d.code))].sort()).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-LOOP-007"]);
    expect(r.diags.find((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED").message).toContain("Tier-0");
    expect(r.diags.some((d) => d.message.includes("internal"))).toBe(false);
  });

  test("a non-last `lift` in a VALUE-position arm block is still refused by name", () => {
    const src = prog(`        const xs = for (y of ys) {
            const v = match e {
                .A :> { lift y; lift 1; },
                .B :> { lift 0; },
                .C :> { lift 0; }
            };
            lift v;
        };
        ${txt}`);
    expect(codes(src).length).toBeGreaterThan(0);
  });
});
