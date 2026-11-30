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
});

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
  livekidA: [
    "program Gate program.e1@S(program) program.e3@S(program) program.e2@S(program) g.w@S(g) c1.v@K(S(g),0) c1.v@K(S(g),1)",
    "g Reach g.w@L0 program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "c1 Reach c1.v@L0 program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "c2 Reach program.e1@S(program) program.e3@S(program) c2.v@L0 program.e2@S(program)",
    "c3 Reach program.e2@S(program) program.e1@S(program) program.e3@S(program) c3.v@L0",
  ],
  livekidB: [
    "program Gate g.w@S(g) program.e3@S(program) program.e2@S(program) program.e1@S(program) c1.v@K(S(g),0) c1.v@K(S(g),1)",
    "g Reach g.w@L0 program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "c1 Reach c1.v@L0 program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "c2 Reach program.e1@S(program) program.e3@S(program) c2.v@L0 program.e2@S(program)",
    "c3 Reach program.e2@S(program) program.e1@S(program) program.e3@S(program) c3.v@L0",
  ],
};
