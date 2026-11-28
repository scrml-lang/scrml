// invariant-lane3-s483.test.js — lane s483-invariant-3 (Q21 lane 3 of 3): perf, boundaries, bindings, lints.
// SPEC §66.13.5 ("When it is checked", "Boundaries and bindings"), §53.9.4, §53.7.2, §38.4.2 receiver check (3).
//
// RULED:
// - ruling:user-voice-scrml.md-S483-struct-invariant-syntax items 2 and 3 — "check every write … W-INVARIANT-SPLIT-WRITE
//   offers the merge fix-it"; "refused, the field keeps its prior value (§53.7.2 parity), plus W-BIND-INVARIANT-FIELD
//   naming the draft-cell + §55.11 validator pattern".
// - ruling:user-voice-scrml.md-S483-each-row-check-at-source — "a write to an `<each>` source is checked against the
//   invariants of every row it would construct, when the rows' use-site values read only the binder and constants; if
//   one fails nothing is written".
// - ruling:user-voice-scrml.md-S483-request-trap-not-error — the trap is logged with its code, never a `!` error.
//
// P1 (#2128 r3 review, MED perf): a whole-depth check is one function PER TYPE (lower invTypeFns), not one check per
// path through a struct graph with sharing — compile time and client size O(types).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../../../scripts/scrml-boot.ts";
import * as rt from "../slice-m1/runtime/runtime.js";

let dir;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "s483-invariant-lane3-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let k = 0;
async function result(src, extra = {}) {
  const d = join(dir, `p${k++}`);
  mkdirSync(d);
  const file = join(d, "main.scrml");
  writeFileSync(file, src);
  for (const [f, text] of Object.entries(extra)) writeFileSync(join(d, f), text);
  return await compileSource(file);
}
const errs = (r) => r.diagnostics.filter((d) => d.severity === "error");
const codes = (r) => errs(r).map((d) => d.code);
const warns = (r) => r.diagnostics.filter((d) => d.severity === "warning").map((d) => d.code);

// the r3 review's P1 shape: `n` levels, each `w`-wide, sharing the next level; a Range at the bottom; one whole write
const graph = (n, w) => {
  const L = ["    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]"];
  for (let i = 0; i < n; i++) L.push(`    type D${i}:struct = { ${Array.from({ length: w }, (_, j) => `f${j}: D${i + 1}`).join(", ")} }`);
  L.push(`    type D${n}:struct = { r: Range }`);
  return `<program>\n\${\n${L.join("\n")}\n}\nlet <b:D0 | not=(not)/>\nlet <c:D0 | not=(not)/>\n<main><p id="s">\${@b is given}</p><button id="b" onclick={ @b = @c; }>b</button></main>\n</program>\n`;
};

describe("P1 — a whole-depth check is one function per type, not one check per path", () => {
  for (const [n, w] of [[12, 2], [14, 2], [16, 2], [16, 3]]) {
    test(`${w}-wide × ${n} deep (${w}^${n} paths): compiles in well under a second's work, client O(types)`, async () => {
      const t0 = performance.now();
      const r = await result(graph(n, w));
      const ms = performance.now() - t0;
      expect(codes(r)).toEqual([]);
      const js = r.client.js;
      // r3: n = 12 was 595 KB and 6 s, n = 14 2.57 MB and 101 s; one function per type now
      expect(js.length).toBeLessThan(12_000);
      expect(ms).toBeLessThan(20_000);
      for (let i = 1; i <= n; i++) expect(js.split(`function invariantsOfD${i}(`).length - 1).toBe(1);
      expect(js.split("function invariantsOfRange(").length - 1).toBe(1);
      // the write's own check: one deep check per member of the written type
      const line = js.split("\n").find((l) => l.includes("rt.invariantGuard("));
      expect(line.split(`invariantsOfD1, [], "D1", "deep"]`).length - 1).toBe(w);
    }, 60_000);
  }

  test("a recursive type is one function that calls itself — checked at every depth (r1 stopped at the first repeat)", async () => {
    const r = await result(`<program>
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    type Tree:struct = { r: Range, kids: Tree[replace] }
}
let <tree:Tree | not=(not)/>
let <src:Tree | not=(not)/>
<main><p id="s">\${@tree is given}</p><button id="b" onclick={ @tree = @src; }>b</button></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    const js = r.client.js;
    expect(js).toMatch(/function invariantsOfTree\(v\w*, loc\w*\) \{\n  rt\.invariantValue\(null, \[\], "set", v\w*, \[\[\["r"\], invariantsOfRange, \[\], "Range", "deep"\], \[\["kids", "\*"\], invariantsOfTree, \[\], "Tree", "deep"\]\], loc\w*\);/);
  }, 60_000);

  test("a program with no invariant-bearing type prints no check function", async () => {
    const r = await result(`<program>
\${
    type P:struct = { a: int }
}
let <pt:P=({ a: 1 })/>
<main><p id="s">\${@pt.a}</p><button id="b" onclick={ @pt = { a: 2 }; }>b</button></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    expect(r.client.js).not.toContain("invariantsOf");
  }, 60_000);
});

describe("P1 run time — the per-type functions (runtime invDeep)", () => {
  // checks as the compiler prints them: Range's own clause, D's members handed to Range's function
  let rangeCalls = 0;
  function invariantsOfRange(v, loc) {
    rangeCalls++;
    rt.invariantValue(null, [], "set", v, [[[], (lo, hi) => lo <= hi, ["lo", "hi"], "type Range", "[rng]"]], loc);
  }
  function invariantsOfD(v, loc) {
    rt.invariantValue(null, [], "set", v, [[["a"], invariantsOfRange, [], "Range", "deep"], [["b"], invariantsOfRange, [], "Range", "deep"], [["xs", "*"], invariantsOfD, [], "D", "deep"]], loc);
  }
  const deep = [[[], invariantsOfD, [], "D", "deep"]];

  test("a value that keeps every invariant passes; one deep inside a tape traps, naming the clause", () => {
    const ok = { a: { lo: 1, hi: 2 }, b: { lo: 0, hi: 0 }, xs: [{ a: { lo: 1, hi: 1 }, b: { lo: 2, hi: 3 }, xs: [] }] };
    expect(rt.invariantValue(null, [], "set", ok, deep, "t:1")).toBe(ok);
    const bad = { a: { lo: 1, hi: 2 }, b: { lo: 0, hi: 0 }, xs: [{ a: { lo: 1, hi: 1 }, b: { lo: 5, hi: 3 }, xs: [] }] };
    expect(() => rt.invariantValue(null, [], "set", bad, deep, "t:2")).toThrow(/E-WRITE-INVARIANT-RT|\[rng\]/);
  });

  test("a shared object is judged once per type per check (a DAG value costs its distinct objects, not its paths)", () => {
    // 20 levels, each holding the next twice: 2^20 paths, 21 distinct objects
    const r0 = { lo: 0, hi: 1 };
    let v = { a: r0, b: r0, xs: [] };
    for (let i = 0; i < 20; i++) v = { a: r0, b: r0, xs: [v, v] };
    rangeCalls = 0;
    rt.invariantValue(null, [], "set", v, deep, "t:3");
    expect(rangeCalls).toBe(1);
    // a second check starts a fresh visited set
    rangeCalls = 0;
    rt.invariantValue(null, [], "set", v, deep, "t:4");
    expect(rangeCalls).toBe(1);
  });

  test("a trap leaves no visited set behind (the next check judges again)", () => {
    const bad = { a: { lo: 9, hi: 1 }, b: { lo: 0, hi: 0 }, xs: [] };
    expect(() => rt.invariantValue(null, [], "set", bad, deep, "t:5")).toThrow();
    expect(() => rt.invariantValue(null, [], "set", bad, deep, "t:6")).toThrow();
  });
});
