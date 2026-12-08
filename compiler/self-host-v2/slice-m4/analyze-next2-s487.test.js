// analyze-next2-s487.test.js — lane s487-analyze-next2: the folded analyze-lane review items
// (folded-next.md "## analyze lane").

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");

// #2257 review NIT-1: `settledFns` (the functions whose inferred type is a settled non-void one — a
// whole-program least fixed point) ran once per `return` of an all-`void` `match`; it is computed once,
// into Globals.settled. ANCHORED timing guard: on a 250-function call chain, 30 such sites cost under
// 1.6 × one site (lane measurements, N = 300: one site 3.1 s, 30 sites 3.8 s = 1.23×; the per-site
// fixed point: 6.3 s = 2.0×). Least of 3 interleaved rounds.
describe("s487-analyze-next2 — the settled-type fixed point runs once a program", () => {
  const VM = `match k { .A :> { @log = "a"; @log = "b"; }, else :> { @log = "c"; @log = "d"; } }`;
  const chain = (n, sites) => {
    let s = `type K:enum = { A, B(n: int), C }\nlet <log:string=""/>\n`;
    for (let i = 0; i < n; i++) s += `function f${i}(k: K) { return f${i + 1}(k); }\n`;
    s += `function f${n}(k: K) { return 1; }\n`;
    for (let j = 0; j < sites; j++) s += `function g${j}(k: K, b: bool) { if (b) { return f0(k); } return ${VM}; }\n`;
    return `<program>\n${s}<p>\${@log}</p>\n</program>\n`;
  };
  test("30 sites on a 250-function chain cost under 1.6 × one site", () => {
    const one = chain(250, 1), many = chain(250, 30);
    let t1 = Infinity, tn = Infinity;
    for (let r = 0; r < 3; r++) {
      let t0 = performance.now();
      const a = errs(one);
      t1 = Math.min(t1, performance.now() - t0);
      t0 = performance.now();
      const b = errs(many);
      tn = Math.min(tn, performance.now() - t0);
      expect(a.map((d) => d.code)).toEqual(["E-TYPE-001"]);
      expect(b.length).toBe(30);
    }
    expect(tn).toBeLessThan(1.6 * t1);
  }, 300000);
});

// #2260 review L4 (g-boot-across-tenants-query-not-failable-s487): `?{…}.acrossTenants().get() !{…}` drew
// E-ERROR-013 ("a `!{}` handler on an expression that cannot fail"). SPEC §8.1.2 lists the chain: "any
// `?{}` … with any chain (`.all()` / `.get()` / `.run()` / `.acrossTenants()` / none)"; §19.8.3: "A `?{}`
// query is a **failable expression everywhere**"; E-ERROR-013 (§34) excludes it: "… not a `?{}`". The
// parser leaves a chain through `.acrossTenants()` as method calls on the query: analyze reads them as the
// query (no E-ERROR-013) and refuses the opt-out by name (the tenant floor is not built — INTERIM).
describe("s487-analyze-next2 — a `?{}` chained through `.acrossTenants()` is the query", () => {
  const prog = (fn) => `<program db="./app.db">\n    <schema>\n        ?{\`CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)\`}\n    </>\n    \${\n${fn}\n    }\n    <button onclick=\${ f() !{ .Transport(_) :> return } }>go</button>\n</program>\n`;
  const H = `!{ _ :> { return 0; } }`;
  test("a handler on `?{…}.acrossTenants().get()` / `.run()` / bare: no E-ERROR-013; the opt-out refused by name, once", () => {
    for (const chain of [".acrossTenants().get()", ".acrossTenants().run()", ".acrossTenants()", ".get().acrossTenants()"]) {
      const r = errs(prog(`function f() -> int { const u = ?{\`SELECT id FROM notes\`}${chain} ${H}; return 1; }`));
      expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(r[0].message).toContain("`.acrossTenants()` is the §14.8.10 tenant opt-out");
    }
  });
  test("a method on the query's VALUE is not the query: the handler on it is still E-ERROR-013", () => {
    // `.all().filter(…)` — the handler stands on the filter's result (and the query itself is unhandled)
    expect(errs(prog(`function f() -> int { const u = ?{\`SELECT id FROM notes\`}.all().filter(x => true) ${H}; return 1; }`)).map((d) => d.code).sort()).toEqual(["E-ERROR-002", "E-ERROR-013"]);
    const r = errs(prog(`function f() -> int { const u = ?{\`SELECT id FROM notes\`}.acrossTenants().all().filter(x => true) ${H}; return 1; }`));
    expect(r.map((d) => d.code).sort()).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-ERROR-013"]);
    // an unknown method is not a chain word: the generic refusal and E-ERROR-013, as before
    expect(errs(prog(`function f() -> int { const u = ?{\`SELECT id FROM notes\`}.foo().get() ${H}; return 1; }`)).map((d) => d.code).sort()).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-ERROR-013"]);
  });
});

// #2259 review NIT (analyze side): a literal arm the parser could not read (`0x :>`, `.5x :>`, `1x :>`) is
// reported there (E-PARSE-EXPR) and left as the parser's recovery node; the literal-arm kind check read
// that node as "an enum" and added "E-TYPE-001 the literal arm `this expression` is an enum" (E-TYPE-028
// over an enum subject) — a fault the author did not write. One report per fault.
describe("s487-analyze-next2 — an unreadable literal arm is reported once, by the parser", () => {
  const prog = (body) => `<program>\n    type K:enum = { A, B }\n    let <n:number=0/>\n    let <s:string=""/>\n    let <k:K=.A/>\n    function f() { ${body} }\n    <button onclick=\${f()}>\${@n}</button>\n</program>\n`;
  test("`0x` / `.5x` / `1x` arms over a number, a string and an enum subject: E-PARSE-EXPR only", () => {
    for (const [subj, arm] of [["@n", "0x"], ["@n", ".5x"], ["@n", "1x"], ["@s", "1x"], ["@k", "0x"]]) {
      expect(errs(prog(`@n = match ${subj} { ${arm} :> 1, else :> 2 };`)).map((d) => d.code)).toEqual(["E-PARSE-EXPR"]);
    }
    // a statement match, and two unreadable arms beside a good one: one report each, no duplicate-arm report
    expect(errs(prog(`match @n { 0x :> { @n = 1; }, else :> { @n = 2; } }`)).map((d) => d.code)).toEqual(["E-PARSE-EXPR"]);
    expect(errs(prog(`@n = match @n { 1 :> 1, 0x :> 2, 1x :> 3, else :> 4 };`)).map((d) => d.code)).toEqual(["E-PARSE-EXPR", "E-PARSE-EXPR"]);
  });
  test("a readable literal of the wrong kind is still E-TYPE-001 / E-TYPE-028", () => {
    expect(errs(prog(`@n = match @n { "a" :> 1, else :> 2 };`)).map((d) => d.code)).toEqual(["E-TYPE-001"]);
    expect(errs(prog(`@n = match @k { 1 :> 1, else :> 2 };`)).map((d) => d.code)).toEqual(["E-TYPE-028"]);
  });
});

// #2249 review NIT-1: a value arm whose last statement is a `match` that yields no value (each arm a `{ … }`
// block that runs statements, is one write, or leaves — an expression arm yields a value even when it writes) got E-ARM-TAIL-VALUE ("ends in a bare expression"), while its guard twin
// (`given n :> { return 1; }` — desugared to an `if`) got E-TYPE-001 "produces no value". §18.4 rule 4:
// "If all arms produce `void`, the match expression has type `void` and is treated as a statement
// (§18.3)" — the trailing `match` is a statement, not a bare value, so the arm is the §18.5 no-`lift`
// arm ("a block arm with no `lift` has result type `void`"): E-TYPE-001 for both twins.
describe("s487-analyze-next2 — a value arm ending in a statement `match`: one code for guard and plain twins", () => {
  const prog = (body) => `<program>\ntype K:enum = { A, B(n: int), C }\nlet <log:string=""/>\nlet <out:string=""/>\n${body}\n<p id="o">\${@out}</p>\n</program>\n`;
  const arm = (inner) => prog(`function f(k: K, n: int | not) -> int { const y = match k { .A :> { @log = "x"; match k { ${inner} }; }, else :> 0 }; return y; }`);
  test("the plain twin and the guard twin both get E-TYPE-001", () => {
    for (const first of [`.B(m) :> { return 1; }`, `given n :> { return 1; }`]) {
      const r = errs(arm(`${first}, .A :> { @log = "a"; }, else :> { @log = "c"; }`));
      expect(r.map((d) => d.code)).toEqual(["E-TYPE-001"]);
      expect(r[0].message).toContain("produces no value");
    }
    // writes only
    expect(errs(arm(`.B(m) :> { @log = "b"; }, else :> { @log = "c"; }`)).map((d) => d.code)).toEqual(["E-TYPE-001"]);
  });
  test("a trailing `match` that yields values is still a bare expression: E-ARM-TAIL-VALUE", () => {
    expect(errs(arm(`.B(m) :> 1, else :> 2`)).map((d) => d.code)).toEqual(["E-ARM-TAIL-VALUE"]);
  });
});

// #2257 review NIT-2: the bootstrap reads the refused named payload binding `.LiftTo(lam: m)` (§18.7; the
// refusal names it) as the binders `lam`, `m` — and typed them BY POSITION, so `m` took the second
// field's type (`bool`) and the arms "did not unify" (a second, false E-TYPE-001 — analyze.scrml's own
// standalone self-compile hit it at `liftLam`). A plain arity mismatch (E-TYPE-021, §18.7: "bind one name
// (or `_`) per payload field, in declaration order") cascaded the same way. A pattern whose binder count
// is not the variant's field count now binds every binder untyped: one report per fault.
describe("s487-analyze-next2 — a binder list of the wrong arity types no binder by position", () => {
  const prog = (arms) => `<program>\ntype L:enum = { No, To(into: string, tier0: bool, lam: int) }\nlet <out:int=0/>\nfunction g(l: L) -> int {\n    return match l {\n        ${arms}\n    };\n}\n<p>\${g(L.No)}</p>\n</program>\n`;
  test("a named binding on a non-first field: the refusal alone", () => {
    for (const arms of [`.To(lam: m) :> m,\n        .No :> -1`, `.No :> -1,\n        .To(lam: m) :> m`]) {
      const r = errs(prog(arms));
      expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(r[0].message).toContain("named payload binding");
    }
  });
  test("a positional binder list of the wrong arity: E-TYPE-021 alone", () => {
    expect(errs(prog(`.To(a, m) :> m,\n        .No :> -1`)).map((d) => d.code)).toEqual(["E-TYPE-021"]);
  });
  test("the right arity still types each binder by its field", () => {
    expect(errs(prog(`.To(a, t, m) :> m,\n        .No :> -1`)).map((d) => d.code)).toEqual([]);
    expect(errs(prog(`.To(a, t, m) :> t,\n        .No :> -1`)).map((d) => d.code)).toEqual(["E-TYPE-001"]);
  });
});

// s487-analyze-next2 (found measuring the lane's cost): allExprsIn walked each block a statement holds
// two or three times (nestedBlocks AND stmtKidBlocks, and the arm blocks allExprsOf already walks), so a
// body nested N deep cost 2^N on programs that compile clean — 16 nested `if`s ~1.3 s, 16 nested statement
// `match`es ~2 s, doubling per level (22 levels: over a minute). Now each block once: 22 levels of either
// compile in well under a second (lane: 0.05 s at 24). Bound 5 s, ~2^6 below the old cost at 22.
describe("s487-analyze-next2 — the expression walk visits each nested block once", () => {
  const nest = (n, wrap) => {
    let inner = `{ @log = "z"; }`;
    for (let i = 0; i < n; i++) inner = wrap(inner);
    return `<program>\ntype K:enum = { A, B(n: int), C }\nlet <log:string=""/>\nfunction f(k: K) { match k { .A :> ${inner}, else :> { @log = "q"; } } }\n<p>\${@log}</p>\n<button onclick=\${f(.A)}>go</button>\n</program>\n`;
  };
  for (const [label, wrap] of [
    ["`if`", (x) => `{ @log = "x"; if (k is .A) ${x} else { @log = "c"; } }`],
    ["statement `match`", (x) => `{ @log = "x"; match k { .B(m) :> ${x}, .A :> { @log = "a"; }, else :> { @log = "c"; } }; }`],
  ]) {
    test(`22 nested ${label}s compile clean in under 5 s`, () => {
      const t0 = performance.now();
      const r = errs(nest(22, wrap));
      expect(performance.now() - t0).toBeLessThan(5000);
      expect(r.map((d) => d.code)).toEqual([]);
    }, 120000);
  }
});

// …and the walk still reaches every block once: a trap site only inside an `if` / `given` / loop body
// of a called function keeps the construct's initializer refused (E-FILE-SCOPE-INIT-IN-CONSTRUCT, the
// trap-site walk is one of allExprsIn's callers — fnTrapSites).
describe("s487-analyze-next2 — a trap site in a nested block is still seen", () => {
  const prog = (fn) => `<program>\n\${ const items: int[] = []; }\n\${ ${fn} }\n<p id="a" if=(items.length > 0)>\${ const first: int = firstIn(items); }in</p>\n<p id="z">end</p>\n</program>\n`;
  for (const [label, fn] of [
    ["an `if` body", `function firstIn(xs: int[]) -> int { if (xs.length > 0) { return xs[0]; } return 0; }`],
    ["an `else` body", `function firstIn(xs: int[]) -> int { if (xs.length == 0) { return 0; } else { return xs[0]; } }`],
    ["a loop body", `function firstIn(xs: int[]) -> int { let s = 0; for (const x of xs) { s = xs[0]; } return s; }`],
  ]) {
    test(`an index read only in ${label}: E-FILE-SCOPE-INIT-IN-CONSTRUCT`, () => {
      expect(errs(prog(fn)).map((d) => d.code)).toEqual(["E-FILE-SCOPE-INIT-IN-CONSTRUCT"]);
    });
  }
});
