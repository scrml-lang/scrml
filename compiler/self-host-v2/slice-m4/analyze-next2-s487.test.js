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
