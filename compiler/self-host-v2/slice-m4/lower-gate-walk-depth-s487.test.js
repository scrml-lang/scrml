// lower-gate-walk-depth-s487.test.js — lane s487-lower-gates (gap g-boot-lower-gate-walk-stack-depth-s484, LOW).
//
// lower.scrml's gate walk (the fields a Reach / a form's Gate names, namedFields) recursed once per declaration
// it entered — namedFields → viewFields → elFields → instFields → useFields → memoFields → rendersFields →
// namedFields … — so a guarded ring of declarations deep enough ended in `RangeError: Maximum call stack size
// exceeded` inside `lower`, an internal error with no diagnostic (the #2196 review's bigring; in this harness
// on origin/main 2499bf483 a ring 1,200 deep lowered and 1,600 deep did not). The walk now keeps its entries
// into a renders on an explicit stack of frames; the call stack holds one list's markup only.
//
// The test does not build a ring 1,600+ deep: analyze takes ~17 s on one here, and at 3,000 deep the in-process
// analyze itself overflows first (RangeError in analyze.scrml's markup walk, mkElemAt — outside this lane). It
// measures what the property IS: the stack `lower` needs does not grow with the ring's depth. It finds, by
// bisection, how many frames of a probe recursion can stand under `lower` before it throws, for a ring 30 deep
// and one 300 deep. On origin/main 2499bf483 the 300-deep ring left 7,312 fewer probe frames (48,240 against
// 40,928: ~27 per level); with the iterative walk the two are equal (49,056 and 49,056).
// A second test pins the lists such a ring gives (each declaration binds a shared validated value; the form's
// gate names it once) at both depths.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

// k_i renders `<g><k_{i+1} d=(d - 1) if=(d > 0)/></g>` around a ring (the #2196 review's `ring(n, 1)`): every
// use is guarded, so analyze accepts it (no unconditional render cycle), and every root walks the whole ring.
const ring = (n) => {
  let s = "<program>\n";
  for (let i = 1; i <= n; i++) s += `<k${i} d:int=3>\n</> renders <g><k${(i % n) + 1} d=(d - 1) if=(d > 0)/></g>\n`;
  return s + "<main><svg><k1/></svg></main>\n</program>\n";
};

function analyzed(src) {
  const files = [{ path: "app.scrml", src }];
  const linked = mods.link.parseProgram(files, "app.scrml");
  const tp = mods.analyze.analyzeSources(linked.files, files, "app.scrml", "", "", linked.nextId);
  expect(tp.diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([]);
  return tp;
}

// `fn` run under `n` frames of a plain recursion. The result is used after the call (`1 + … - 1`): JSC turns
// `const r = under(…); return r;` into a tail call in a module, and such a probe never fills the stack.
function under(n, fn) {
  if (n === 0) return fn();
  return 1 + under(n - 1, fn) - 1;
}

// Whether `fn` runs under `n` probe frames without a RangeError.
function fits(n, fn) {
  try {
    under(n, fn);
    return true;
  } catch (e) {
    if (e instanceof RangeError) return false;
    throw e;
  }
}

// The most probe frames `fn` runs under (bisection between a depth that fits and one that does not).
function room(fn) {
  let lo = 0;
  let hi = 1024;
  while (fits(hi, fn)) {
    lo = hi;
    hi = hi * 2;
    if (hi > 1 << 22) throw new Error("no stack limit found");
  }
  while (hi - lo > 16) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, fn)) lo = mid; else hi = mid;
  }
  return lo;
}

// origin/main 2499bf483 (the recursive walk): room(30) - room(300) = 7,312 probe frames. The iterative walk: 0.
// The bound sits far from both (a probe frame is smaller than a walk frame, and the JIT tier varies the room).
const GROWTH = 600;

describe("g-boot-lower-gate-walk-stack-depth-s484 — the gate walk's stack does not grow with the ring's depth", () => {
  test("the room left under `lower` is the same for a ring 30 deep and one 300 deep", () => {
    const shallow = analyzed(ring(30));
    const deep = analyzed(ring(300));
    const r30 = room(() => mods.lower.lower(shallow));
    const r300 = room(() => mods.lower.lower(deep));
    expect(r30).toBeGreaterThan(1000);
    expect(r30 - r300).toBeLessThan(GROWTH);
  }, 120000);

  test("the lists a deep ring gives: each renders' Reach and the form's gate name the shared value once", () => {
    // k_i binds the program's validated `e` and holds a guarded use of the next; through a guarded use only
    // shared values are named (its instance is created when it mounts), so each Reach and the gate are [e].
    const bound = (n) => {
      let s = "<program>\nlet <e:string=\"\" req/>\nlet <calls:int=0/>\nfunction save() { @calls = @calls + 1; }\n";
      for (let i = 1; i <= n; i++) {
        s += `<k${i} d:int=3>\n</> renders <span><input bind:value=@e/><k${(i % n) + 1} d=(d - 1) if=(d > 0)/></span>\n`;
      }
      return s + "<main><form onsubmit=save()><k1/><button type=\"submit\">s</button></form></main>\n</program>\n";
    };
    for (const n of [30, 300]) {
      const core = mods.lower.lower(analyzed(bound(n))).core;
      const decls = new Map(core.decls.map((d) => [d.sym.id, d]));
      const field = (f) => {
        const own = f.variant === "OfField" ? "." + decls.get(f.data.decl.id).fields[f.data.idx].sym.hint : "";
        return f.data.decl.hint + own + "@" + f.data.inst.variant;
      };
      const lists = [];
      const walk = (x) => {
        if (Array.isArray(x)) { for (const y of x) walk(y); return; }
        if (x === null || typeof x !== "object") return;
        if (x.variant === "Reach" || x.variant === "Gate") lists.push(x.variant + " " + x.data.fields.map(field).join(" "));
        for (const v of Object.values(x)) walk(v);
      };
      for (const d of core.decls) walk(d.renders ?? []);
      expect(lists.filter((l) => l.startsWith("Reach")).length).toBe(n); // one per k_i (the program's renders has none)
      expect([...new Set(lists)].sort()).toEqual(["Gate program.e@Shared", "Reach program.e@Shared"]);
    }
  }, 120000);
});
