// fn-param-known-set-s490.test.js — lane s490-analyze-fn-param-set: §6.7.4 rule 4's KNOWN SET of a
// function-typed parameter in the bootstrap analyzer.
//
// SPEC §6.7.4 rule 4, the S490 paragraph ("The known set of a function-typed parameter (S490, PERMANENT)"):
// "A call through a parameter of function type … resolves to the union of the declared scrml functions passed for
// that parameter at the enclosing function's call sites — its write summary is the union of theirs — when every call
// site is visible: the enclosing function is not exported, and does not escape — it is not stored …, not passed on as
// a value, and not returned. Each argument passed for the parameter SHALL itself name a declared scrml function (lane
// reading, owner veto …: an argument that is a function expression, a local holding a function value, another
// function's parameter passed onward, or any other value is not a declared function, so the set is not known …).
// Otherwise … the call is unresolvable and fails closed as above (E-EFFECT-WRITE-UNPROVEN here; E-VALUE-WRITE-UNPROVEN
// in a value position, §6.15 …)."
// ruling:user-voice-scrml.md-S490-fn-param-known-set (owner, verbatim "your rec"): "§6.7.4 rule 4's "known set" for a
// call through a function-typed parameter is the union of the declared functions passed at its call sites when every
// call site is visible (non-exported, non-escaping function); any escape → unresolvable → fail closed. PERMANENT".
// Site: analyze.scrml `knownSets` (built once per run, Tables.kset) and `scanCall` (a call through a parameter in the
// table refers to each function of its set). Gap closed: g-boot-value-write-fn-param-known-set-s490.

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 300000 });
afterEach(() => expectNoPageErrors());

const ENTRY = "app.scrml";
const feFiles = (files) => frontEnd(mods, files, ENTRY);
const fe = (src) => feFiles([{ path: ENTRY, src }]);
const errsOf = (r) => r.diags.filter((d) => d.severity === "Error");
const codes = (src) => errsOf(fe(src)).map((d) => d.code);
const msgs = (src) => errsOf(fe(src)).map((d) => `${d.code}: ${d.message}`);
const $ = (sel) => document.querySelector(sel);
let k = 0;

const UNPROVEN = "E-VALUE-WRITE-UNPROVEN";
const WRITES = "E-VALUE-WRITES-STATE";
const EUNPROVEN = "E-EFFECT-WRITE-UNPROVEN";
const EWRITES = "E-EFFECT-WRITES-STATE";

// conformance/cases/error/failable-fn-value-passed-handled-neg, in a `<program>` (as its §66 twin is)
const CASE_NEG = `<program>
\${
    type LoadError:enum = { Empty }
    function risky(n: int)! -> LoadError {
        if (n < 1) fail LoadError.Empty;
        return n;
    }
    function applyOr(f: (n: int)! LoadError => int, n: int) {
        return f(n) !{ .Empty :> 0 };
    }
    function total() {
        return applyOr(risky, 2);
    }
}

<p id="out">\${total()}</p>
</program>
`;

// A program: a cell `@n`, a pure `one`, a writing `bump`, an applier `ap` (`exp` = "export " to export it), the
// functions `fns`, the markup `mk`.
const P = (fns, mk = "", exp = "") => `<program>
    let <n:int=0/>
    \${
    function one(x: int) -> int { return x; }
    function two(x: int) -> int { return x + x; }
    function bump(x: int) -> int { @n = @n + 1; return x; }
    ${exp}function ap(f: (x: int) => int, x: int) -> int { return f(x); }
${fns}
    }
${mk}
</program>
`;
const SHOW = `    <p id="o">\${total()}</p>`;

describe("§6.7.4 rule 4 (S490) — every call site visible: the union of the declared functions passed", () => {
  test("conformance error/failable-fn-value-passed-handled-neg: clean (no E-VALUE-WRITE-UNPROVEN), Core-checked and run", async () => {
    const r = fe(CASE_NEG);
    expect(errsOf(r).map((d) => `${d.code}: ${d.message}`)).toEqual([]);
    expect(mods.check.checkCore(r.core)).toEqual([]);
    await loadProgram(r.core, "s490-kset-" + k++);
    expect($("#out").textContent).toBe("2");
  });
  test("one call site passing a write-free function: clean", () => {
    expect(codes(P(`    function total() -> int { return ap(one, 1); }`, SHOW))).toEqual([]);
  });
  test("two call sites, two write-free functions: clean", () => {
    expect(codes(P(`    function total() -> int { return ap(one, 1) + ap(two, 2); }`, SHOW))).toEqual([]);
  });
  test("the set is the UNION: a second call site passing the writing `bump` makes the read a write (E-VALUE-WRITES-STATE), the chain through the parameter", () => {
    const src = P(`    function total() -> int { return ap(one, 1); }\n    function other() -> int { return ap(bump, 1); }`, `${SHOW}\n    <button onclick=other()>b</button>`);
    expect(codes(src)).toEqual([WRITES]);
    expect(msgs(src)[0]).toContain("ap()");
    expect(msgs(src)[0]).toContain("bump()");
  });
  test("…whichever call site comes first (order-free)", () => {
    const src = P(`    function other() -> int { return ap(bump, 1); }\n    function total() -> int { return ap(one, 1); }`, `${SHOW}\n    <button onclick=other()>b</button>`);
    expect(codes(src)).toEqual([WRITES]);
  });
  test("a call site in an event handler counts (the handler is collected, not an escape)", () => {
    expect(codes(P(`    function total() -> int { return ap(one, 1); }`, `${SHOW}\n    <button onclick=ap(bump, 1)>b</button>`))).toEqual([WRITES]);
    expect(codes(P(`    function total() -> int { return ap(one, 1); }`, `${SHOW}\n    <button onclick=ap(two, 1)>b</button>`))).toEqual([]);
  });
  test("a call site in markup (an interpolation) counts — `bump` handed on is reported, and so is the call through `ap` (two chains)", () => {
    expect(codes(P(``, `    <p>\${ap(one, 1)}</p>`))).toEqual([]);
    const src = P(``, `    <p>\${ap(bump, 1)}</p>`);
    expect(codes(src)).toEqual([WRITES, WRITES]);
    expect(msgs(src).filter((m) => m.includes("ap()")).length).toBe(1);
  });
  test("a call site in a nested function declaration counts", () => {
    expect(codes(P(`    function total() -> int {\n        function inner() -> int { return ap(one, 1); }\n        return inner();\n    }`, SHOW))).toEqual([]);
  });
  test("a call site in a `<request>` body counts", () => {
    expect(codes(P(`    function total() -> int { return ap(one, 1); }`, `${SHOW}\n    let <r:int=0/>\n    <request id="q">\${ @r = ap(two, 1); }</request>`))).toEqual([]);
  });
  test("call sites at any depth of a body: an `if` block, an expression lambda, a block lambda, a `!{}` arm block", () => {
    const at = (body) => P(`    function total() -> int { return ap(one, 1); }\n    type E:enum = { A }\n    function rk(x: int)! -> E { if (x < 0) fail E.A; return x; }\n    function other() -> int {\n${body}\n    }`, `${SHOW}\n    <button onclick=other()>b</button>`);
    for (const body of [
      "        if (@n > 0) { return ap(bump, 1); }\n        return 0;",
      "        const ys: int[] = [1, 2];\n        const zs: int[] = ys.map((x) => ap(bump, x));\n        return 0;",
      "        const ys: int[] = [1, 2];\n        const zs: int[] = ys.map((x) => { return ap(bump, x); });\n        return 0;",
      "        const v = rk(1) !{ .A :> { const z = ap(bump, 1); return z; } };\n        return v;",
    ]) {
      expect(codes(at(body))).toEqual([WRITES]);
      expect(codes(at(body.replace("bump", "two")))).toEqual([]);
    }
  });
  test("each function-typed parameter has its own set", () => {
    const fns = `    function ap2(f: (x: int) => int, g: (x: int) => int, x: int) -> int { return f(x) + g(x); }\n    function total() -> int { return ap2(one, two, 1); }`;
    expect(codes(P(fns, `${SHOW}\n    <button onclick=ap2(two, one, 1)>b</button>`))).toEqual([]);
    const src = P(fns, `${SHOW}\n    <button onclick=ap2(two, bump, 1)>b</button>`);
    expect(codes(src)).toEqual([WRITES]);
    expect(msgs(src)[0]).toContain("`total() → ap2() → bump() → @n`");
  });
  test("an `<effect>` reaching the call through the parameter: E-EFFECT-WRITES-STATE when the set writes, clean when not", () => {
    expect(codes(P(`    function total() -> int { return ap(two, 1); }`, `    <effect deps=[@n]>\${ total(); }</>`))).toEqual([]);
    expect(codes(P(`    function total() -> int { return ap(bump, 1); }`, `    <effect deps=[@n]>\${ total(); }</>`))).toEqual([EWRITES]);
  });
});

describe("§6.7.4 rule 4 (S490) — not every call site visible, or an argument not a declared function: fail closed", () => {
  const unproven = (src) => {
    const c = codes(src);
    expect(c).toContain(UNPROVEN);
    expect(c).not.toContain(WRITES);
  };
  test("the enclosing function is exported (error/failable-fn-value-escapes-pos's shape)", () => {
    expect(codes(P(`    function total() -> int { return ap(one, 1); }`, SHOW, "export "))).toEqual([UNPROVEN]);
    expect(codes(CASE_NEG.replace("    function applyOr", "    export function applyOr"))).toEqual([UNPROVEN]);
  });
  test("an argument that is a function expression", () => {
    unproven(P(`    function total() -> int { return ap((x: int) => x, 1); }`, SHOW));
  });
  test("an argument that is a local holding a function value", () => {
    unproven(P(`    function total() -> int { const g = one; return ap(g, 1); }`, SHOW));
  });
  test("an argument that is another function's parameter passed onward", () => {
    unproven(P(`    function via(g: (x: int) => int) -> int { return ap(g, 1); }\n    function total() -> int { return via(one); }`, SHOW));
  });
  test("recursion passing the parameter back (its own parameter, passed onward)", () => {
    unproven(P(`    function rec(f: (x: int) => int, x: int) -> int { if (x > 3) return f(x); return rec(f, x + 1); }\n    function total() -> int { return rec(one, 1); }`, SHOW));
  });
  test("mutual recursion passing the parameter on", () => {
    unproven(P(`    function ping(f: (x: int) => int, x: int) -> int { if (x > 3) return f(x); return pong(f, x + 1); }\n    function pong(f: (x: int) => int, x: int) -> int { return ping(f, x + 1); }\n    function total() -> int { return ping(one, 1); }`, SHOW));
  });
  test("the function stored (it escapes)", () => {
    unproven(P(`    function total() -> int { const h = ap; return ap(one, 1); }`, SHOW));
  });
  test("the function passed on as a value (it escapes), and passed to itself", () => {
    unproven(P(`    function use(h: (f: (x: int) => int, x: int) => int) -> int { return 1; }\n    function total() -> int { return use(ap) + ap(one, 1); }`, SHOW));
  });
  test("the function returned (it escapes)", () => {
    unproven(P(`    function get() -> (f: (x: int) => int, x: int) => int { return ap; }\n    function total() -> int { return ap(one, 1); }`, SHOW));
  });
  test("premise: a parameter is never reassigned (E-ASSIGN-CONST), so the values passed are every value it holds", () => {
    expect(codes(P(`    function ap2(f: (x: int) => int, x: int) -> int { f = two; return f(x); }\n    function total() -> int { return ap2(one, 1); }`, SHOW))).toEqual(["E-ASSIGN-CONST"]);
  });
  test("an imported (exported) applier: its call sites in other files are not visible", () => {
    const lib = { path: "lib.scrml", src: "${\n    export function apL(f: (x: int) => int, x: int) -> int { return f(x); }\n}\n" };
    const app = { path: ENTRY, src: `<program>\n    \${\n    import { apL } from "./lib.scrml";\n    function one(x: int) -> int { return x; }\n    function total() -> int { return apL(one, 1); }\n    }\n    <p>\${total()}</p>\n</program>\n` };
    expect(errsOf(feFiles([app, lib])).map((d) => d.code)).toContain(UNPROVEN);
  });
});

// ---- carried pins from the #2446 S239 review (lane s490-analyze-asis-r1; nits-carry "From #2446 S239") -----------------
// Probes: ~/.cache/scrml/review/s490-2446rev/probe/p6.json (o3-*) and p3.json (clock-*). Mutants re-run on 554507c14.
describe("§6.7.4 rule 4 (S490) — #2446 review carry pins", () => {
  const CLOCK = (body, mk) => P(`    function now1(x: int) -> int { return Date.now() + x; }\n${body}`, mk);
  const clockAt = (src) => errsOf(fe(src)).filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes("reads the clock")).map((d) => src.slice(d.span.start, d.span.end));
  test("LOW-1 (mutant O3): a parameter NOT in the table is unknown, never the empty set — three appliers, the lambda-fed middle one is UNPROVEN", () => {
    const src = P(`    function apE(f: (x: int) => int, x: int) -> int { return f(x); }\n    function ap3(f: (x: int) => int, x: int) -> int { return f(x); }\n    function tk() -> int { return ap(one, 1) + apE((x: int) => x, 1) + ap3(one, 1); }`, `    <p>\${tk()}</p>`);
    const r = errsOf(fe(src));
    expect(r.map((d) => d.code)).toEqual([UNPROVEN]);
    expect(src.slice(r[0].span.start, r[0].span.end)).toBe("tk()");
    expect(r[0].message).toContain("tk() → apE()");
  });
  test("LOW-2 (mutant O4): a clock read through a known set is a CALL of each member (asValue false) — reported in markup and in an initializer", () => {
    // the set of `ap`'s `f` is the union {one, now1}, so `total()` (passing `one`) reaches the clock too
    expect(clockAt(CLOCK(`    function total() -> int { return ap(one, 1); }\n    function tk() -> int { return ap(now1, 1); }`, `    <p>\${total()}</p>\n    <p>\${tk()}</p>`))).toEqual(["total()", "tk()"]);
    expect(clockAt(CLOCK(`    function total() -> int { return ap(one, 1); }`, `    <p>\${total()}</p>\n    let <m:int=(ap(now1, 1))/>\n    <p>\${@m}</p>`))).toEqual(["ap(now1, 1)", "total()"]);
  });
  test("LOW-2: …and an `<effect>` body is a host-call surface — only the markup read is refused", () => {
    expect(clockAt(CLOCK(`    function total() -> int { return ap(one, 1); }\n    function tk() -> int { return ap(now1, 1); }`, `    <p>\${total()}</p>\n    <effect deps=[@n]>\${ const z = tk(); }</>`))).toEqual(["total()"]);
  });
  test("NIT (mutant O10): an applier with no call site has the EMPTY set — its body refers to nothing (clean); equivalent today, since nothing reaches a function no one calls", () => {
    expect(codes(P(`    fn apF(f: fn (x: int) => int, x: int) -> int { return f(x); }\n    function apN(f: (x: int) => int, x: int) -> int { return f(x); }`, `    <p>\${one(1)}</p>`))).toEqual([]);
  });
});
