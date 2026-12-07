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
