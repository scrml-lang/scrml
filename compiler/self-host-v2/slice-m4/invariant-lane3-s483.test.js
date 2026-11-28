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
// the first compile builds (and caches) the bootstrap — done here, so the timed tests time only their compile
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "s483-invariant-lane3-"));
  await result(`<program>\n<p>warm</p>\n</program>\n`);
}, 300_000);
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

// ---------------------------------------------------------------------------------------------------------------
// Item 2 — boundaries: a value from outside the program is checked at entry (§66.13.5 "Boundaries and bindings")
// ---------------------------------------------------------------------------------------------------------------
describe("boundaries — server parameter, SQL row, server return, channel frame", () => {
  test("a server function's parameter of an invariant-bearing type is checked at entry, and in its route (a 400)", async () => {
    const r = await result(`<program db="./app.db">
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    function span(r: Range) -> int {
        const t: Range = ?{\`SELECT lo, hi FROM rs WHERE id = 1\`}.get() !{ _ :> { return 0; } };
        return r.hi - r.lo + t.lo * 0;
    }
}
let <out:int=0/>
<main><p id="s">\${@out}</p>
<button id="go" onclick={ const v: int = span({ lo: 1, hi: 4 }) !{ .Transport(_) :> return }; @out = v; }>go</button></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    const sjs = r.serverJs;
    expect(sjs).toMatch(/rt\.invariantEntry\(args\$\[0\], \[\[\[\], \(lo, hi\) => lo <= hi, \["lo", "hi"\], "type Range", "\[rng\]"\]\], "main\.scrml:\d+", "r"\)/);
    expect(sjs).toMatch(/rt\.invariantValue\(null, \[\], "set", r, \[\[\[\], \(lo, hi\) => lo <= hi/);
  }, 60_000);

  test("a SQL row bound to a local of an invariant-bearing type is checked server-side; the call's settled value is checked in the client", async () => {
    const r = await result(`<program db="./app.db">
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    function one(a: int) -> Range {
        const t: Range = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { const z: Range = { lo: 0, hi: 0 }; return z; } };
        return t;
    }
}
let <out:int=0/>
<main><p id="s">\${@out}</p>
<button id="go" onclick={ const x: Range = one(1) !{ .Transport(_) :> return }; @out = x.lo; }>go</button></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    // s483 r1 (#2143 review F3): judged where the row TAKES the type — the local's initializer (lower takeChecked)
    expect(r.serverJs).toMatch(/const t = rt\.invariantValue\(null, \[\], "set", handled_\d+, \[\[\[\], \(lo, hi\) => lo <= hi/);
    // and once: `return t` returns a Range (no second check)
    expect(r.serverJs.split("rt.invariantValue(").length - 1).toBe(1);
    // the client continuation: the settled value, before the handler reads it (#2128 r3 "STILL OWED")
    expect(r.client.js).toMatch(/rt\.invariantValue\(null, \[\], "set", \w+, \[\[\[\], \(lo, hi\) => lo <= hi, \["lo", "hi"\], "type Range", "\[rng\]"\]\], "main\.scrml:\d+"\);/);
  }, 60_000);

  test("a channel cell's receiver check (3) carries its type's invariants (client and relay)", async () => {
    const r = await result(`<program>
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
}
<channel name="room">
  let <r:Range=({ lo: 1, hi: 2 })/>
  function wide() { @r = { lo: 1, hi: 9 }; }
</channel>
<main><p id="s">\${@r.lo}</p><button id="b" onclick=wide()>b</button></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    expect(r.client.js).toContain(`edges: null, invs: [[[], (lo, hi) => lo <= hi, ["lo", "hi"], "type Range", "[rng]"]] }`);
    expect(r.serverJs).toContain(`edges: null, invs: [[[], (lo, hi) => lo <= hi, ["lo", "hi"], "type Range", "[rng]"]]`);
  }, 60_000);

  test("runtime channelJudge: a frame that breaks an invariant is refused (not applied); one that keeps it passes", () => {
    const c = { key: "r", table: null, edges: null, invs: [[[], (lo, hi) => lo <= hi, ["lo", "hi"], "type Range", "[rng]"]] };
    expect(rt.channelJudge(c, { lo: 1, hi: 2 }, "replace", { lo: 1, hi: 9 })).toBe(null);
    expect(rt.channelJudge(c, { lo: 1, hi: 2 }, "replace", { lo: 9, hi: 1 })).toMatch(/a `replace` of @r that breaks an invariant .*\[rng\]/);
    const t = { key: "rs", table: { defs: [], root: { k: "tape", elem: { k: "int" }, bound: { k: "free" } } }, edges: null, invs: [[["*"], (lo, hi) => lo <= hi, ["lo", "hi"], "type Range", "[rng]"]] };
    expect(rt.channelJudge(t, [], "append", { lo: 0, hi: 1 })).toBe(null);
    expect(rt.channelJudge(t, [], "append", { lo: 5, hi: 1 })).toMatch(/an `append` of @rs that breaks an invariant/);
    // no invariants: unchanged
    expect(rt.channelJudge({ key: "x", table: null, edges: null, invs: null }, 1, "replace", 2)).toBe(null);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Items 3, 4 — the bind refusal-with-keep and W-BIND-INVARIANT-FIELD; W-INVARIANT-SPLIT-WRITE
// ---------------------------------------------------------------------------------------------------------------
describe("bind refusal-with-keep (W-BIND-INVARIANT-FIELD) and W-INVARIANT-SPLIT-WRITE", () => {
  test("bind:value to a field an invariant reads: compiles with W-BIND-INVARIANT-FIELD, the input's write is checked", async () => {
    const r = await result(`<program>
\${
    type Name:struct = { first: string, last: string } invariant (first.length <= 3) [short]
}
let <nm:Name=({ first: "ab", last: "c" })/>
<main><input id="i" bind:value=@nm.first/><p id="s">\${@nm.first}</p></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    expect(warns(r)).toEqual(["W-BIND-INVARIANT-FIELD"]);
    const w = r.diagnostics.find((d) => d.code === "W-BIND-INVARIANT-FIELD");
    expect(w.message).toContain("draft cell");
    expect(w.message).toContain("§55.11");
    expect(r.client.js).toMatch(/rt\.bind\(scope\$, n\$\w+, "value", \(\) => inst\$\.fields\[0 \/\* nm \*\/\]\.get\(\)\.first, v => \{\n\s+rt\.setIn\(inst\$\.fields\[0 \/\* nm \*\/\], \["first"\], rt\.invariantGuard\(/);
  }, 60_000);

  test("a bind to a field no invariant reads: no warning, no check", async () => {
    const r = await result(`<program>
\${
    type Name:struct = { first: string, last: string } invariant (first.length <= 3) [short]
}
let <nm:Name=({ first: "ab", last: "c" })/>
<main><input id="i" bind:value=@nm.last/><p id="s">\${@nm.last}</p></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    expect(warns(r)).toEqual([]);
    expect(r.client.js).not.toContain("invariantGuard");
  }, 60_000);

  test("two consecutive field writes one invariant reads together: W-INVARIANT-SPLIT-WRITE at the second, with the spread", async () => {
    const r = await result(`<program>
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [ordered]
}
let <r:Range=({ lo: 1, hi: 5 })/>
function move(a: int, b: int) {
    @r.lo = a;
    @r.hi = b;
}
<main><button id="b" onclick=move(7, 9)>b</button><p id="s">\${@r.lo}</p></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    expect(warns(r)).toEqual(["W-INVARIANT-SPLIT-WRITE"]);
    const w = r.diagnostics.find((d) => d.code === "W-INVARIANT-SPLIT-WRITE");
    expect(w.message).toContain("`@r.lo` and `@r.hi`");
    expect(w.message).toContain("`@r = { ...@r, lo: …, hi: … };`");
    expect(w.message).toContain("g-boot-invariant-flow-discharge-s483");
  }, 60_000);

  test("no split warning: one field written twice, fields no common invariant reads, or a statement between", async () => {
    const r = await result(`<program>
\${
    type Range:struct = { lo: int, hi: int, tag: string } invariant (lo <= hi) [ordered]
}
let <r:Range=({ lo: 1, hi: 5, tag: "a" })/>
let <k:int=0/>
function a1(a: int) {
    @r.lo = a;
    @r.lo = a + 1;
}
function a2(a: int) {
    @r.lo = a;
    @r.tag = "b";
}
function a3(a: int, b: int) {
    @r.lo = a;
    @k = 1;
    @r.hi = b;
}
<main><button id="b" onclick={ a1(1); a2(1); a3(1, 2); }>b</button><p id="s">\${@r.lo}\${@k}</p></main>
</program>
`);
    expect(codes(r)).toEqual([]);
    expect(warns(r)).toEqual([]);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------------------
// Item 5 — an `<each>` row construction checked at the source write (ruling:user-voice-scrml.md-S483-each-row-check-at-source)
// ---------------------------------------------------------------------------------------------------------------
const EACH = (use, extra = "") => `<program>
    <seg:struct>
        let <start:int=0/>
        let <end:int=10/>
    </>
    invariant (start <= end) [ordered]
    renders <i>\${start}</i>
    <xs:int[replace]=([1, 2])/>
    let <k:int=0/>
${extra}
    <main><p id="n">\${@xs.length}\${@k}</p><div id="rows"><each in=(@xs) as=x>${use}</each></div>
    <button id="b" onclick={ @xs = [1, 20]; }>b</button></main>
</program>
`;

describe("`<each>` row check-at-source", () => {
  test("a use whose values read only the binder and constants: the each is handed a pre-check naming the USE", async () => {
    const r = await result(EACH(`<seg start=(x + 1)/>`));
    expect(codes(r)).toEqual([]);
    expect(r.client.js).toMatch(/\}, \{ cell: inst\$\.fields\[\d+ \/\* xs \*\/\], check: x\w* => \{\n/);
    expect(r.client.js).toMatch(/rt\.invariantValue\(null, \[\], "set", \{ start: x\w* \+ 1, end: 10 \}, \[\[\[\], \(start, end\) => start <= end, \["start", "end"\], "<seg>", "\[ordered\]"\]\], "main\.scrml:11"\);/);
  }, 60_000);

  test("a use whose value reads a cell keeps the S479 behaviour (no pre-check)", async () => {
    const r = await result(EACH(`<seg start=(x + @k)/>`));
    expect(codes(r)).toEqual([]);
    expect(r.client.js).not.toContain("check: ");
  }, 60_000);

  test("a use under `if=` inside the row keeps the S479 behaviour (not constructed every time)", async () => {
    const r = await result(EACH(`<p if=(x > 1)><seg start=(x)/></p>`));
    expect(codes(r)).toEqual([]);
    expect(r.client.js).not.toContain("check: ");
  }, 60_000);

  test("runtime each: only items that would CONSTRUCT a row are judged; a refused write writes nothing", () => {
    const { Cell } = rt;
    const judged = [];
    const cell = new Cell([1, 2]);
    const pre = { cell, check: (x) => { judged.push(x); if (x > 10) throw new rt.ScrmlTrap("E-WRITE-INVARIANT-RT", "row " + x, {}); } };
    // a cell with a registered pre-check: drive it as `each` registers one (no DOM needed for the guard itself)
    const rows = [{ key: 0 }, { key: 1 }];
    const guard = (items) => { const have = new Set(rows.map((r) => r.key)); items.forEach((it, i) => { if (!have.has(i)) pre.check(it); }); };
    cell.pre = new Set([guard]);
    cell.set([5, 6, 7]);                 // positions 0, 1 survive; 2 constructs
    expect(judged).toEqual([7]);
    expect(cell.peek()).toEqual([5, 6, 7]);
    expect(() => cell.set([1, 2, 30])).toThrow(/row 30/);
    expect(cell.peek()).toEqual([5, 6, 7]);   // nothing written
  });
});
