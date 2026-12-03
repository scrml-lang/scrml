// lower-usekey-s484.test.js — lane s484-lower-usekey: the gate's static reach in lower.scrml no longer builds
// declReach(d) (the closure of the reference graph from every declaration), and the use memo's key takes its
// `seen` part from d's strongly connected component (lower.scrml declReaches / useKey).
//
// A CPU profile of `lower` on main aed64b587 (fan chains 800 deep, three runs) put the n^2.6 of the reach walk
// in declReaches' closeReach — a scan of every declaration per member, an indexOf per add: cubic in a chain
// (pfan800x2: 1318 of 1415 ms; ufanb800x2: 1330 of 3377) — not in useKey (9–34 ms). The closure was read
// only for the key's part (the members of `seen` inside declReach(d)) and for starFree. Every member of
// `seen` reaches d (it is the walk's path), so it is in declReach(d) exactly when d reaches it back: when it
// is in d's component. The key keeps the same members — the same hits, misses and stores (a decision trace
// of every key, starFree / mountFree answer, memo hit / store and kid-memo hit was identical to main's on
// every program of the lane's differentials).
//
// The pins: selfuse / selfpair are main's lists. A key that drops d itself where d is on `seen` (a self-using
// declaration: its walk there gives [] and is stored) hands a later root that empty list — h loses e1 (fail
// open). A key that drops the other members of d's component changes the lists of a two-member cycle.
// ring4mid (S485, #2196 review NIT-2) is a ring of four entered in the middle: a Tarjan that does not pass
// the low-link up splits it, and r2 / r3 lose fields — it alone kills that mutant, which selfuse / selfpair
// and the guard pass.
// The timing guard holds three no-bind chains 800 deep (no bind:value, so no per-bind invariant work in
// lowerElem) under an anchor the reach walk does not touch.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEnd } from "../slice-m2/lowered.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);

// Every Reach view and Gate attribute of the lowered Core, one line each (as lower-dense-reach-s484.test.js).
function reaches(core) {
  const decls = new Map(core.decls.map((d) => [d.sym.id, d]));
  const inst = (i) => {
    const x = i.data;
    switch (i.variant) {
      case "Shared": return "S(" + x.decl.hint + ")";
      case "Lexical": return "L" + x.depth;
      case "Kid": return "K(" + inst(x.of) + "," + x.idx + ")";
      case "HandleOf": return "H(" + inst(x.of) + "," + x.sym.hint + ")";
      case "Alias": return "A(" + x.sym.hint + ")";
      default: return i.variant;
    }
  };
  const field = (f) => {
    const d = decls.get(f.data.decl.id);
    const name = f.variant === "OfField" ? "." + (d?.fields[f.data.idx]?.sym.hint ?? "#" + f.data.idx) : "";
    return f.data.decl.hint + name + "@" + inst(f.data.inst);
  };
  const out = [];
  const walk = (n, owner) => {
    if (Array.isArray(n)) { for (const x of n) walk(x, owner); return; }
    if (n === null || typeof n !== "object") return;
    if (n.variant === "Reach") out.push(owner + " Reach " + n.data.fields.map(field).join(" "));
    if (n.variant === "Gate") out.push(owner + " Gate " + n.data.fields.map(field).join(" "));
    for (const v of Object.values(n)) walk(v, owner);
  };
  for (const d of core.decls) walk(d.renders ?? [], d.sym.hint);
  return out;
}

// ---- pins -----------------------------------------------------------------------------------------
// selfuse: k uses itself under `if=` and is gateDecls' first root, so its walk of the self-use runs with k
// on `seen` (rendersFields gives [] at once) and is stored; h, a later root, uses k with k off `seen`.
const SELFUSE = `<program>
    let <e1:string="" req/>
    let <e2:string="" req/>
    <k d:int=3>
    </> renders <g><input bind:value=@e1/><k d=(d - 1) if=(d > 0)/></g>
    <h t:string="c">
    </> renders <span><input bind:value=@e2/><k/><k/></span>
    <main><h/><p>\${@e1}\${@e2}</p></main>
</program>
`;
// selfpair: as selfuse, the self-using k inside a two-member cycle (a ⇄ b) entered from outside: the key's
// component part is {a, b} for a and b, k alone for k.
const SELFPAIR = `<program>
    let <e1:string="" req/>
    let <e2:string="" req/>
    let <e3:string="" req/>
    <k d:int=3>
    </> renders <g><input bind:value=@e1/><k d=(d - 1) if=(d > 0)/></g>
    <a d:int=2>
    </> renders <g><k/><b d=(d - 1) if=(d > 0)/><input bind:value=@e2/></g>
    <b d:int=2>
    </> renders <g><a d=(d - 1) if=(d > 0)/><k/><input bind:value=@e3/></g>
    <h t:string="c">
    </> renders <span><b/><k/><a/></span>
    <main><h/><p>\${@e1}\${@e2}\${@e3}</p></main>
</program>
`;

// ring4mid (S485 review NIT-2): a ring of four (r1 → r2 → r3 → r4 → r1, each binding its own shared value
// and using the next under `if=`) entered in the middle (h uses r3, then r1). Tarjan's walk (lower.scrml
// `sccs`) visits r1 → r2 → r3 → r4 and meets r1 on its stack from r4: the ring is one component only if
// r4's low-link is passed back up to r3 and r2. Without that update (the parent's `low[u] = min(low[u],
// low[v])`) the ring splits into {r3, r4}, {r2}, {r1}, the keys drop ring members, and r2 loses e1, r3 e1
// and e2 — a fail-open this pin catches on its own (checked by mutation, S485).
const RING4MID = `<program>
    let <e1:string="" req/>
    let <e2:string="" req/>
    let <e3:string="" req/>
    let <e4:string="" req/>
    <r1 d:int=2>
    </> renders <g><input bind:value=@e1/><r2 d=(d - 1) if=(d > 0)/></g>
    <r2 d:int=2>
    </> renders <g><input bind:value=@e2/><r3 d=(d - 1) if=(d > 0)/></g>
    <r3 d:int=2>
    </> renders <g><input bind:value=@e3/><r4 d=(d - 1) if=(d > 0)/></g>
    <r4 d:int=2>
    </> renders <g><input bind:value=@e4/><r1 d=(d - 1) if=(d > 0)/></g>
    <h t:string="c">
    </> renders <span><r3/><r1/></span>
    <main><h/><p>\${@e1}\${@e2}\${@e3}\${@e4}</p></main>
</program>
`;

// Computed on main aed64b587 (before this change) with `reaches` above; ring4mid on main b3b9b79d2 (S485).
const BASE = {
  selfuse: [
    "k Reach program.e1@S(program)",
    "h Reach program.e2@S(program) program.e1@S(program)",
  ],
  selfpair: [
    "k Reach program.e1@S(program)",
    "a Reach program.e1@S(program) program.e3@S(program) program.e2@S(program)",
    "b Reach program.e1@S(program) program.e2@S(program) program.e3@S(program)",
    "h Reach program.e1@S(program) program.e2@S(program) program.e3@S(program)",
  ],
  ring4mid: [
    "r1 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program) program.e4@S(program)",
    "r2 Reach program.e2@S(program) program.e3@S(program) program.e4@S(program) program.e1@S(program)",
    "r3 Reach program.e3@S(program) program.e4@S(program) program.e1@S(program) program.e2@S(program)",
    "r4 Reach program.e4@S(program) program.e1@S(program) program.e2@S(program) program.e3@S(program)",
    "h Reach program.e3@S(program) program.e4@S(program) program.e1@S(program) program.e2@S(program)",
  ],
};

describe("lower-usekey-s484: the use memo's key from d's component is main's key", () => {
  const PINS = {
    selfuse: ["selfuse — a self-using declaration walked first on its own path, then from another root (a key without d itself: h loses e1)", SELFUSE],
    selfpair: ["selfpair — a self-use inside a two-member cycle entered from outside (a key without the cycle's members: other lists)", SELFPAIR],
    ring4mid: ["ring4mid — a ring of four entered in the middle: one component only with Tarjan's low-link passed up (without it r2 / r3 lose fields)", RING4MID],
  };
  for (const [key, [name, src]] of Object.entries(PINS)) {
    test(name, () => {
      const r = run(src);
      expect(r.diags.map((d) => d.code)).toEqual([]);
      expect(reaches(r.core)).toEqual(BASE[key]);
    });
  }
});

// ---- timing ---------------------------------------------------------------------------------------
// wide: n declarations, each used once from <main> with slot content — no memo hit, no skip, one-member
// components: the guard's anchor
function wide(n) {
  let s = "<program>\n";
  for (let i = 0; i < n; i++) s += `<w${i} t:string="c">\n</> renders <div><b>${i}</b><svg><g><slot/></g></svg></div>\n`;
  s += '<main id="o">';
  for (let i = 0; i < n; i++) s += `<w${i}><circle r="1"/></w${i}>`;
  return s + '</main>\n<p id="z">end</p>\n</program>\n';
}
// fan: cI renders k uses of cI+1, n deep (the s483 memo test's `fan`)
function fan(n, k) {
  let s = "<program>\n";
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `<c${i} t:string="c">\n</> renders <span>${kids}</span>\n`;
  }
  return s + "<main><c1/></main>\n</program>\n";
}
// pfan: a leaf p; cI renders a use of p before k uses of cI+1 (lower-dense-reach-s484.test.js)
function pfan(n, k) {
  let s = "<program>\n<p t:string=\"c\">\n</> renders <span><u>p</u></span>\n";
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `<c${i} t:string="c">\n</> renders <span><p/>${kids}</span>\n`;
  }
  return s + "<main><c1/></main>\n</program>\n";
}
// rfan: a closed `<*g/>` in a row, g rendering <c1/>, cI mounting cI+1 k times, no binds (live kids)
function rfan(n, k) {
  let s = "<program>\n    let <e:string=\"\" req/>\n    <g note:string=\"n\" single>\n        let <w:string=\"\" req/>\n    </>\n    renders <div><c1/></div>\n";
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `    <c${i} t:string="c">\n        let <v:string="" req/>\n    </>\n    renders <span>${kids}</span>\n`;
  }
  return s + "    <main>\n        <each in=([\"a\"]) as=_r><*g/></each>\n        <p>${@e}</p>\n    </main>\n</program>\n";
}

describe("lower-usekey-s484: the reach walk's set-up is not cubic in a chain", () => {
  const analyzed = (src) => {
    const files = [{ path: "app.scrml", src }];
    const linked = mods.link.parseProgram(files, "app.scrml");
    const tp = mods.analyze.analyzeSources(linked.files, files, "app.scrml", "", "", linked.nextId);
    expect(tp.diags.map((d) => d.code)).toEqual([]);
    return tp;
  };
  const lowerMs = (tps, times) => {
    const ms = tps.map(() => Infinity);
    for (let round = 0; round < 9; round++) {
      tps.forEach((tp, i) => {
        const t = performance.now();
        for (let j = 0; j < times[i]; j++) mods.lower.lower(tp);
        ms[i] = Math.min(ms[i], performance.now() - t);
      });
    }
    return ms;
  };
  // ANCHORED as lower-dense-reach-s484 / lower-star-fans-s484: the limit is 2.5 × (wide800 lowered 3 times)
  // + 20 ms, least of 9 interleaved rounds. In-process ms of exactly this measurement — see the PR /
  // known-gaps g-boot-shared-graph-walk-residue-s480 (lane s484-lower-usekey) for the table.
  test("fan800x2, pfan800x2 and a Star over a fan 800×2 `lower` each under 2.5 × (wide800 lowered 3 times) + 20 ms (main: every probe ~3× over)", () => {
    const tps = [wide(800), fan(800, 2), pfan(800, 2), rfan(800, 2)].map(analyzed);
    const [anchor, ...probes] = lowerMs(tps, [3, 1, 1, 1]);
    const limit = 2.5 * anchor + 20;
    const names = ["fan800x2", "pfan800x2", "rfan800x2"];
    for (let i = 0; i < probes.length; i++) expect([names[i], probes[i] < limit ? "under" : `${probes[i].toFixed(0)} ms, limit ${limit.toFixed(0)}`]).toEqual([names[i], "under"]);
  }, 600000);
});
