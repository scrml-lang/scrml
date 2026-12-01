// lower-dense-reach-s484.test.js — lane s484-lower-dense: the gate's static reach in lower.scrml
// (gateDecls → namedFields → viewFields `.Instance` → useFields → rendersFields) is linear in a dense
// group of mutually recursive declarations (g-boot-lower-dense-mutual-recursion-slow-s483).
//
// The walk cuts a declaration already on its path, so inside a group where each declaration uses several
// others it went through the group once per simple path: 12 declarations each using all 12 never finished
// (killed at 120 s), a ring of 24 each using the next 3 took 105 s. The s483 memo (keyed on the path) has
// nothing to reuse there. Now a use already walked in this root's walk is not walked again where that is
// exact (lower.scrml DeclReach / useFields: no declaration the use reaches holds a Star a use's renders
// names) — one walk per root. Star and kid walks keep the path check alone; the livekid probes below hold
// a Star whose two kids are of one declaration, where a skip keyed by the declaration on those walks would
// drop the second kid's fields (fail open), and a dense group walked under the Star's live nodes.
//
// The lists are base's (main f9ece3ebe, before this change), to the field and the order.
//
// r1 (review s484-2178rev F-1 / F-2): a walk that skipped a use is stored in the s483 memo when every node
// it skipped finished inside it (lower.scrml DeclReach, "What the memo may store"). r0 stored no skipping
// walk; in a fan chain (each declaration using the next k times) every walk skips, so every root re-walked
// its whole tail — one factor of the depth slower than main (fan400x2 `lower` 64 → 346 ms). The fan guard
// below holds fan400x4 to the unskipped chain of the same depth, measured in the same run; skipfold (built
// by hand) and gen23 (the review's gen2 seed 23) fail if a walk that skipped a node finished BEFORE it is
// stored.
//
// r2 (review s484-2178-r1rev H-1 / M-1): a skip that would refuse the open walks a store first takes the
// use's memo entry at that point (lower.scrml "A memo hit at a skip"): in pfan (each level uses a shared
// leaf before descending) r1 stored nothing below a root, as r0 did on the fan. The fan guard is now also
// anchored on a walk the memo does not touch (wide800), so a regression that slows the chain as well (the
// memo off) no longer moves its limit.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEnd } from "../slice-m2/lowered.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);

// Every Reach view and Gate attribute of the lowered Core, one line each:
// "<declaration> Reach|Gate <field>…", a field as "<owner>.<field name>@<instance>".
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

// ---- the probes -----------------------------------------------------------------------------------
const FORM = (site) => `    function save() { @calls = @calls + 1; }
    <main>
        <form onsubmit=save()>${site}<button type="submit">go</button></form>
        <p class="calls">\${@calls}</p>
    </main>
</program>
`;

// kn (the #2166 review's knN): N declarations, each using all N (itself included) under `if=`
function kn(n) {
  let s = "<program>\n";
  for (let i = 1; i <= n; i++) {
    const uses = Array.from({ length: n }, (_, j) => `<k${j + 1} d=(d - 1) if=(d > 0)/>`).join("");
    s += `<k${i} d:int=3>\n</> renders <g>${uses}</g>\n`;
  }
  return s + `<main><svg><k1/></svg></main>\n</program>\n`;
}

// ring (the #2166 review's rcN-k): N declarations in a ring, each using the next k under `if=`
function ring(n, k) {
  let s = "<program>\n";
  for (let i = 1; i <= n; i++) {
    const uses = Array.from({ length: k }, (_, j) => `<k${((i + j) % n) + 1} d=(d - 1) if=(d > 0)/>`).join("");
    s += `<k${i} d:int=3>\n</> renders <g>${uses}</g>\n`;
  }
  return s + `<main><svg><k1/></svg></main>\n</program>\n`;
}

// fan (the s483 memo test's `fan`): cI renders k uses of cI+1, n deep; fan(n, 1) is the plain chain
function fan(n, k) {
  let s = "<program>\n";
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `<c${i} t:string="c">\n</> renders <span>${kids}</span>\n`;
  }
  return s + "<main><c1/></main>\n</program>\n";
}

// pfan (review s484-2178-r1rev H-1): a leaf p; cI renders a use of p BEFORE k uses of cI+1 — p finishes first in
// the root's walk, so every walk below the root skips its own <p/> at an index below its start
function pfan(n, k) {
  let s = "<program>\n<p t:string=\"c\">\n</> renders <span><u>p</u></span>\n";
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `<c${i} t:string="c">\n</> renders <span><p/>${kids}</span>\n`;
  }
  return s + "<main><c1/></main>\n</program>\n";
}

// wide: n declarations, each used once from <main> with slot content — a walk the memo and the skip do not
// touch (one use per declaration), so its `lower` time is the guard's anchor
function wide(n) {
  let s = "<program>\n";
  for (let i = 0; i < n; i++) s += `<w${i} t:string="c">\n</> renders <div><b>${i}</b><svg><g><slot/></g></svg></div>\n`;
  s += '<main id="o">';
  for (let i = 0; i < n; i++) s += `<w${i}><circle r="1"/></w${i}>`;
  return s + '</main>\n<p id="z">end</p>\n</program>\n';
}

// gkn: N declarations, each binding its own shared validated value between uses of all N under `if=`
// (the bind sits at a different place in each list, so the order of each list depends on where its walk
// is cut). `site` holds the program's uses of the group.
function gkn(n, site) {
  let s = "<program>\n    let <calls:int=0/>\n";
  for (let i = 1; i <= n; i++) s += `    let <e${i}:string="" req/>\n`;
  for (let i = 1; i <= n; i++) {
    const uses = Array.from({ length: n }, (_, j) => `<i if=o><k${((i + j) % n) + 1}/></i>`);
    uses.splice(i % n, 0, `<input bind:value=@e${i}/>`);
    s += `    <k${i} note:string="n">\n        let <o:bool=false/>\n    </>\n    renders <span>${uses.join("")}</span>\n`;
  }
  return s + site;
}
const GKN_FORM = FORM("<k2/><k1/>");
// No <form>: analyze's validator pass also walks guarded uses inside a form once per path (item 5 of
// g-boot-shared-graph-walk-residue-s480 — gkn9 with the form: 2.4 s in analyze), so the timing guard
// measures `lower` on a program with no form; every declaration's renders still opens with a Reach.
const GKN_NOFORM = "    <main><div><k2/><k1/></div><p>${@calls}</p></main>\n</program>\n";

// livekid: a closed `<*g/>` mounts <c1> twice (live kids `.Kid(S(g), 0)` and `.Kid(S(g), 1)`: one
// declaration, two instances), and c1, c2, c3 are a dense group (each using the others and itself under
// `if=`), each binding its own field and a shared value. In A the form walks <c2/> first (the group's use
// walks are made, then skipped under the Star); in B the Star first (the group's use walks are made while
// live nodes of c1 are on the path — a use of c1 is cut there by c1's kid — and skipped when <c2/> and
// <c3/> are walked later). A skip keyed by the declaration on the live walks drops c1.v@K(S(g),1).
const livekid = (site) => `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    let <e3:string="" req/>
    <g note:string="n" single>
        let <w:string="" req/>
    </>
    renders <div><input bind:value=@g.w/><c1/><c1/></div>
    <c1 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
    </>
    renders <span><input bind:value=@c1.v/><i if=o><c2/></i><input bind:value=@e1/><i if=o><c3/></i><i if=o><c1/></i></span>
    <c2 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
    </>
    renders <span><i if=o><c3/></i><input bind:value=@c2.v/><i if=o><c1/></i><input bind:value=@e2/></span>
    <c3 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
    </>
    renders <span><i if=o><c1/></i><i if=o><c2/></i><input bind:value=@e3/><input bind:value=@c3.v/></span>
` + FORM(site);

// ---- timing guards ---------------------------------------------------------------------------------
describe("a dense group of mutually recursive declarations is walked once per root (timing guard: `lower` under 2 s)", () => {
  // main f9ece3ebe (and #2166 / #2168 alike), front end: kn12 killed at 120 s, rc24-3 105 s, gkn12 (no
  // form) killed at 200 s with the bundle load — each in `lower`. Head: each under 0.05 s in `lower`.
  const cases = [
    ["kn12: 12 declarations, each using all 12 under `if=`", kn(12)],
    ["kn16", kn(16)],
    ["rc24-3: a ring of 24, each using the next 3 under `if=`", ring(24, 3)],
    ["gkn12: 12 declarations each using all 12 and binding a shared value", gkn(12, GKN_NOFORM)],
  ];
  for (const [name, src] of cases) {
    test(name, () => {
      const r = run(src);
      expect(r.diags.map((d) => d.code)).toEqual([]);
      expect(r.ms.lower).toBeLessThan(2000);
    }, 30000);
  }
});

describe("a fan chain is as fast as the plain chain of its depth (s484 r1/r2; reviews s484-2178rev F-1, s484-2178-r1rev H-1/M-1)", () => {
  // `lower` alone, timed here: each program is parsed and analyzed ONCE, then lowered again and again (lower
  // makes its memo tables afresh per call, so the runs are independent). The probes are lowered in turn, nine
  // rounds, and each keeps its least time: a load spike in one run is dropped, and a load that comes and goes
  // falls on every probe alike.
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
  // ANCHORED (review s484-2178-r1rev M-1): a limit relative to the plain chain moves with anything that also
  // slows the chain — the memo lost or weakened (the mutant `o.m.lo <= start` stores no walk at all) slowed
  // fan400x1 as much as fan400x4 and passed. So the limit is measured on wide800 (800 declarations, each used
  // once from <main>), which neither the s483 memo nor the s484 skip touches, lowered 3 times in a row per
  // sample so that it runs about as long as a probe. In-process ms, 8 samples of exactly this measurement
  // (nine rounds each; review s484-2178-r2rev L-1), main f9ece3ebe / r1 48c29be4d / memo off (on r2) / r2:
  //   wide800 ×3  40–42 / 43–45 / 41–45 / 43–47
  //   fan400x1    49–51 / 54–55 / 260–271 / 52–54
  //   fan400x4    54–56 / 56–58 / 340–356 / 55–57
  //   pfan400x2   52–53 / 314–320 / 308–317 / 55–58
  // Against the limit, 2.5 × the anchor + 20 ms: main at most 0.45 of it, r2 0.45, r1 at least 2.39×
  // (pfan400x2), memo off at least 2.65× (every probe). Under 48 CPU burners on 32 cores: r2 40 samples,
  // 0 fails, median 0.54, worst 0.78 of the limit; r1 at least 2.28× over, memo off at least 2.04× (8 each).
  // With five rounds (r2) the load worst was 0.83 (lane) and 0.91 (review).
  test("fan400x1, fan400x4 and pfan400x2 `lower` each under 2.5 × (wide800 lowered 3 times) + 20 ms (r1: pfan400x2 over it 2.3×; memo off: every probe 2×)", () => {
    const tps = [wide(800), fan(400, 1), fan(400, 4), pfan(400, 2)].map(analyzed);
    const [anchor, chain, wide4, pfan2] = lowerMs(tps, [3, 1, 1, 1]);
    const limit = 2.5 * anchor + 20;
    expect(chain).toBeLessThan(limit);
    expect(wide4).toBeLessThan(limit);
    expect(pfan2).toBeLessThan(limit);
    // RELATIVE (r1): fan400x4 against the unskipped chain of the same depth (r0: 5.5×; r2 at most 0.6 of it
    // under the same load).
    expect(wide4).toBeLessThan(2.5 * chain + 20);
  }, 240000);
});

// ---- the same lists as base ------------------------------------------------------------------------
describe("the Reach and Gate lists are base's, to the field and the order", () => {
  test("gkn7 — a dense group with binds: every use walk after the first is skipped", () => {
    const r = run(gkn(7, GKN_FORM));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gkn7);
  });
  test("livekidA — a Star's two kids of one declaration; a dense group used before the Star", () => {
    const r = run(livekid("<c2/><div if=(@calls == 1)><*g/></div><c3/>"));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.livekidA);
  });
  test("livekidB — the Star first: the group's use walks made under live nodes of c1, skipped later", () => {
    const r = run(livekid("<div if=(@calls == 1)><*g/></div><c2/><c3/>"));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.livekidB);
  });
  test("skipfold — a walk skips a node finished before it began, then opens another: the skip takes the memo's list (r2), or the walk is not stored (r1)", () => {
    const r = run(SKIPFOLD);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.skipfold);
  });
  test("skipmiss — a skip the memo cannot answer (the use's key there was never stored) still refuses the store (r2)", () => {
    const r = run(SKIPMISS);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.skipmiss);
  });
  test("gen23 — the review's fuzz seed that catches storing every walk", () => {
    const r = run(GEN23);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gen23);
  });
});

// skipfold: the first root, r1, walks <p1/> (it finishes first), then <a1/>: a1's walk skips its own <p1/>
// (finished BEFORE a1's walk began), then walks <b1/> (stored: it skipped nothing). a1's list lacks e1
// (p1's), so a1's walk must not be stored — the memo is shared, and r2's root, where p1 was not walked,
// would take it: r2's Reach would leave out e1 (a gate that does not wait for a field — fail open).
// On r1: killed by storing every walk, and by losing a1's skip when b1's walk opens (`lo` not folded back).
// On r2 the skip is answered by the memo (p1's entry at a1's key, stored in r1's walk): a1 gets p1's list in
// place of [] and IS stored, with e1. So skipfold now pins the hit (killed by a hit that returns [] and keeps
// `lo`: a1 stored without e1); `skipmiss` below pins the store rule on a skip the memo cannot answer.
const SKIPFOLD = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    <r1 note:string="n">
    </>
    renders <span><p1/><a1/></span>
    <r2 note:string="n">
    </>
    renders <span><a1/></span>
    <a1 note:string="n">
    </>
    renders <span><p1/><b1/></span>
    <b1 note:string="n">
    </>
    renders <span><input bind:value=@e2/></span>
    <p1 note:string="n">
    </>
    renders <span><input bind:value=@e1/></span>
    function save() { @calls = @calls + 1; }
    <main>
        <form onsubmit=save()><r1/><r2/><button type="submit">go</button></form>
        <p class="calls">\${@calls}</p>
    </main>
</program>
`;

// skipmiss (r2): under r2 skipfold's skip of p1 is answered by the memo (p1's entry at a1's key), so it no
// longer reaches the store rule. Here it cannot be: in the program's root, r1 walks <q1/> → <x1/> (x1 stored at
// its key with q1 on the path — x1 reaches q1 through its guarded use), then <w1/>, whose walk skips its own
// <x1/> (finished before w1's walk began) where x1's key holds nothing of the path — never stored, so the memo
// has no answer and `lo` drops — and then walks <z1/>. w1's list lacks e1 (x1's), so w1 must not be stored:
// r2's root, where x1 was not walked, would take it and its Reach would leave out e1 (fail open). Killed by
// storing every walk, by losing w1's skip when z1's walk opens (`lo` not folded back, or folded by the
// greater), and by a skip that never lowers `lo`.
const SKIPMISS = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    <r1 note:string="n">
    </>
    renders <span><q1/><w1/></span>
    <r2 note:string="n">
    </>
    renders <span><w1/></span>
    <q1 note:string="n">
    </>
    renders <span><x1/></span>
    <w1 note:string="n">
    </>
    renders <span><x1/><z1/></span>
    <x1 note:string="n">
        let <o:bool=false/>
    </>
    renders <span><input bind:value=@e1/><i if=o><q1/></i></span>
    <z1 note:string="n">
    </>
    renders <span><input bind:value=@e2/></span>
    function save() { @calls = @calls + 1; }
    <main>
        <form onsubmit=save()><r1/><r2/><button type="submit">go</button></form>
        <p class="calls">\${@calls}</p>
    </main>
</program>
`;

// gen2 seed 23 (review s484-2178rev, tools/gen2.mjs): a dense group k1..k6 with slots, `as=` handles,
// rows, nested forms and a `single` shown by `<*g1/>`. Storing every walk (r0's guard, or r1's, dropped) changes
// the order of k3's Reach (killed in the review's fuzz on 12 of 500 seeds; this file pins one).
const GEN23 = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    let <e3:string="" req/>
    <g1 note:string="n" single>
        let <o:bool=false/>
        let <w:string="" req/>
    </>
    renders <div><b>t</b><input bind:value=@g1.w/></div>
    <k1 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><i if=o><k1/></i><i if=o><k2/></i><i if=o><k3/></i><input bind:value=@e1/><i if=o><k4/></i><i if=o><k5/></i><slot/></span>
    <k2 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><i if=o><i if=o><i if=o><k6/><b>t</b><i if=o><k2/></i></i><b else><b>t</b><i if=o><k5/></i><input bind:value=@e3/></b><i if=o><input bind:value=@k2.v/><input bind:value=@k2.v/><b>t</b></i><b else><i if=o><k2/></i><b>t</b></b><i if=o><k1/></i></i><b else><i if=o><k4/></i><k6/></b><k3/><i if=o><k5/></i></i><b else><k4/><k1/><i if=o><input bind:value=@e2/></i><b else><k5/><input bind:value=@e3/></b></b><input bind:value=@k2.v/><input bind:value=@e2/><i if=o><k3/></i><i if=o><k5/></i><slot/></span>
    <k3 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><i if=o><k1/></i><i if=o><k2/></i><span><b>t</b><k4/><k4/></span><i if=o><k3/></i><i if=o><k5/></i><i if=o><k6/></i></span>
    <k4 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><i if=o><k2/></i><each in=(["a", "b"]) as=_it><i if=o><i if=o><k6/></i><input bind:value=@k4.v/></i><b else><i if=o><k3/></i><i if=o><b>t</b></i><b else><i if=o><k4/></i><i if=o><k3/></i><b>t</b></b></b></each><k5/><input bind:value=@k4.v/><input bind:value=@e3/><i if=o><k4/></i><slot/></span>
    <k5 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><i if=o><form onsubmit=save()><k6/><i if=o><k6/></i><i if=o><k2/></i><i if=o><k4/></i><button type="submit">go</button></form><i if=o><input bind:value=@e1/><b>t</b><each in=(["a", "b"]) as=_it><b>t</b><input bind:value=@e2/></each></i><b else><i if=o><k4/></i><i if=o><b>t</b></i><b else><b>t</b><k2/><b>t</b></b></b><i if=o><k4/></i></i><b else><k5><k1><b>t</b><input bind:value=@e3/></k1><b>t</b><input bind:value=@e3/></k5><form onsubmit=save()><k4/><i if=o><k1/></i><k1><b>t</b></k1><button type="submit">go</button></form></b><k6/><k6 as=h0/><input bind:value=@h0.w/><i if=o><k3/></i><i if=o><k4/></i><i if=o><k6/></i><slot/></span>
    <k6 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><input bind:value=@k6.v/><i if=o><k2/></i><i if=o><k3/></i><i if=o><k5/></i></span>
    function save() { @calls = @calls + 1; }
    <main>
        <form onsubmit=save()><div if=(@calls == 0)><*g1/></div><span><span></span></span><k5/><i if=(@calls == 2)><b>t</b><k4/><input bind:value=@e1/></i><b else><k5/><i if=(@calls == 1)><k3/></i></b><k5><span><k5/><i if=(@calls == 1)><k3/></i></span></k5><div if=(@calls == 4)><*g1/></div><button type="submit">go</button></form>
        <p class="calls">\${@calls}\${@e1}\${@e2}\${@e3}</p>
    </main>
</program>
`;

// Computed on main f9ece3ebe (before this change) with `reaches` above.
const BASE = {
  gkn7: [
    "program Gate program.e7@S(program) program.e1@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program)",
    "k1 Reach program.e7@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "k2 Reach program.e7@S(program) program.e1@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program)",
    "k3 Reach program.e7@S(program) program.e2@S(program) program.e1@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program)",
    "k4 Reach program.e7@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program)",
    "k5 Reach program.e7@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program) program.e6@S(program) program.e5@S(program)",
    "k6 Reach program.e7@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program) program.e6@S(program)",
    "k7 Reach program.e7@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program)",
  ],
  skipmiss: [
    "program Gate program.e1@S(program) program.e2@S(program)",
    "r1 Reach program.e1@S(program) program.e2@S(program)",
    "r2 Reach program.e1@S(program) program.e2@S(program)",
    "q1 Reach program.e1@S(program)",
    "w1 Reach program.e1@S(program) program.e2@S(program)",
    "x1 Reach program.e1@S(program)",
    "z1 Reach program.e2@S(program)",
  ],
  skipfold: [
    "program Gate program.e1@S(program) program.e2@S(program)",
    "r1 Reach program.e1@S(program) program.e2@S(program)",
    "r2 Reach program.e1@S(program) program.e2@S(program)",
    "a1 Reach program.e1@S(program) program.e2@S(program)",
    "b1 Reach program.e2@S(program)",
    "p1 Reach program.e1@S(program)",
  ],
  livekidA: [
    "program Gate program.e1@S(program) program.e3@S(program) program.e2@S(program) g.w@S(g) c1.v@K(S(g),0) c1.v@K(S(g),1)",
    "g Reach g.w@L0 program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "c1 Reach c1.v@L0 program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "c2 Reach program.e1@S(program) program.e3@S(program) c2.v@L0 program.e2@S(program)",
    "c3 Reach program.e2@S(program) program.e1@S(program) program.e3@S(program) c3.v@L0",
  ],
  gen23: [
    "program Gate g1.w@S(g1) program.e3@S(program) program.e1@S(program) program.e2@S(program) program.e1@L0",
    "program Reach program.e3@S(program) program.e1@S(program) program.e2@S(program)",
    "g1 Reach g1.w@L0",
    "k1 Reach program.e1@S(program) program.e3@S(program) program.e2@S(program)",
    "k2 Reach program.e1@S(program) program.e3@S(program) k2.v@L0 program.e2@S(program)",
    "k3 Reach program.e3@S(program) program.e1@S(program) program.e2@S(program)",
    "k4 Reach program.e1@S(program) program.e3@S(program) program.e2@S(program) k4.v@L0",
    "k4 Reach program.e3@S(program) program.e1@S(program) program.e2@S(program) k4.v@L0",
    "k5 Reach program.e3@S(program) program.e1@S(program) program.e2@S(program) k6.w@A(h0)",
    "k5 Gate program.e3@S(program) program.e1@S(program) program.e2@S(program)",
    "k5 Reach program.e2@S(program)",
    "k5 Reach program.e3@S(program) program.e1@S(program) program.e2@S(program)",
    "k5 Reach program.e3@S(program)",
    "k5 Gate program.e1@S(program) program.e3@S(program) program.e2@S(program)",
    "k6 Reach k6.v@L0 program.e3@S(program) program.e1@S(program) program.e2@S(program)",
  ],
  livekidB: [
    "program Gate g.w@S(g) program.e3@S(program) program.e2@S(program) program.e1@S(program) c1.v@K(S(g),0) c1.v@K(S(g),1)",
    "g Reach g.w@L0 program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "c1 Reach c1.v@L0 program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "c2 Reach program.e1@S(program) program.e3@S(program) c2.v@L0 program.e2@S(program)",
    "c3 Reach program.e2@S(program) program.e1@S(program) program.e3@S(program) c3.v@L0",
  ],
};
