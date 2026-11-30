// lower-gate-reach-memo-s483.test.js — lane s483-lower-gate-memo: the gate's static reach in
// lower.scrml (gateDecls → namedFields → viewFields `.Instance` → useFields → rendersFields) is
// polynomial in the program (g-boot-lower-gate-reach-use-fanout-exponential-s483).
//
// Every user declaration's renders opens with a Reach naming the fields its composed subtree binds,
// and each `<form>`'s Gate names the fields of its subtree. Through a USE the walk goes into the used
// declaration's renders (useFields). With no memo a declaration used k times was walked k times, and k
// multiplied at every level of a chain: 6 attributes and 4 uses per level, 12 deep 8.2 s and 16 deep
// over 120 s in `lower` alone. Now useFields is memoized, keyed by the declaration and the members of
// the path `seen` the walk can read (lower.scrml FieldMemo), so each declaration's reach through a use
// is computed once per distinct input — and the Reach / Gate lists are the ones base computed, to the
// field and the order (the "same as base" tests below pin base 7c812309c's lists).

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

// manyattrN (#2139 r5 re-review): <cI> has six boolean attributes and an own `let`, and renders four
// uses of <cI+1> across an if / else-if / else chain; the last shows the single <ph>.
function manyattr(n) {
  const attrs = "a0:boolean=(o) a1:boolean=(o) a2:boolean=(o) a3:boolean=(o) a4:boolean=(o) a5:boolean=(o)";
  let s = "<program>\n${ type Ph:enum = { A, B } }\n<ph:Ph=.B single>\n  <A rule=.B><b>x</b></>\n  <B rule=.A><div><c1/></div></>\n</>\n";
  for (let i = 1; i <= n; i++) {
    const c = `c${i + 1}`;
    const body = i < n
      ? `<span><i if=(a0)><${c} a0=(o)/><${c} a1=(true) a2=(o)/></i><b else-if=(o)><${c} a3=(a0) a4=(o) a5=(true)/></b><b else><${c} /></b></span>`
      : `<i if=(a0 || a1 || a2)>[<*ph/>]</i>`;
    s += `<c${i} t:string="c" ${attrs}>\n  let <o:boolean=false/>\n</> renders ${body}\n`;
  }
  return s + `<main><*ph/></main>\n<p id="z">end</p>\n</program>\n`;
}

// fan: <cI> renders k uses of <cI+1> (no attributes, no guards)
function fan(n, k) {
  let s = "<program>\n";
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `<c${i} t:string="c">\n</> renders <span>${kids}</span>\n`;
  }
  return s + "<main><c1/></main>\n</program>\n";
}

// diamond: <aI> and <bI> each use <aI+1> and <bI+1> — 2^N distinct paths reach the last level
function diamond(n) {
  let s = "<program>\n";
  for (let i = 1; i <= n; i++) {
    const a = i < n ? `<a${i + 1}/><b${i + 1}/>` : "<u>a</u>";
    const b = i < n ? `<b${i + 1}/><a${i + 1}/>` : "<u>b</u>";
    s += `<a${i} t:string="c">\n</> renders <span>${a}</span>\n<b${i} t:string="c">\n</> renders <span>${b}</span>\n`;
  }
  return s + "<main><a1/><b1/></main>\n</program>\n";
}

// gfan: <cI> binds the shared validated value eI, then uses <cI+1> k times (every other one under `if=`)
function gfan(n, k) {
  let s = "<program>\n    let <calls:int=0/>\n";
  for (let i = 1; i <= n; i++) s += `    let <e${i}:string="" req/>\n`;
  for (let i = 1; i <= n; i++) {
    const nx = i < n ? Array.from({ length: k }, (_, j) => j % 2 == 0 ? `<i if=o><c${i + 1}/></i>` : `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `    <c${i} note:string="n">\n        let <o:bool=false/>\n    </>\n    renders <span><input class="e${i}" bind:value=@e${i}/>${nx}</span>\n`;
  }
  return s + FORM("<c1/>");
}

// gdiam: <AI> / <BI> bind their own shared values and use <AI+1>, <BI+1> (B in the other order)
function gdiam(n) {
  let s = "<program>\n    let <calls:int=0/>\n";
  for (let i = 1; i <= n; i++) s += `    let <ea${i}:string="" req/>\n    let <eb${i}:string="" req/>\n`;
  for (let i = 1; i <= n; i++) {
    const a = i < n ? `<A${i + 1}/><B${i + 1}/>` : "";
    const b = i < n ? `<B${i + 1}/><A${i + 1}/>` : "";
    s += `    <A${i} note:string="n">\n        let <o:bool=false/>\n    </>\n    renders <span><input bind:value=@ea${i}/>${a}</span>\n`;
    s += `    <B${i} note:string="n">\n        let <o:bool=false/>\n    </>\n    renders <span>${b}<input bind:value=@eb${i}/></span>\n`;
  }
  return s + FORM("<A1/><B1/>");
}

// gcyc: guarded recursion a → b → c → a through uses, and a self-use, each binding a shared value
const GCYC = `<program>
    let <calls:int=0/>
    let <ea:string="" req/>
    let <eb:string="" req/>
    let <ec:string="" req/>
    <a note:string="n">
        let <o:bool=false/>
    </>
    renders <span><input bind:value=@ea/><i if=o><b/></i><i if=o><a/></i></span>
    <b note:string="n">
        let <o:bool=false/>
    </>
    renders <span><i if=o><c/></i><input bind:value=@eb/><i if=o><a/></i></span>
    <c note:string="n">
        let <o:bool=false/>
    </>
    renders <span><i if=o><a/></i><i if=o><b/></i><input bind:value=@ec/></span>
` + FORM("<b/><a/><c/>");

// gstar: the single <ph> shown by <*ph/>; its arm uses a chain whose last level shows <*ph/> again
function gstar(n) {
  let s = `<program>
    let <calls:int=0/>
\${ type Ph:enum = { A, B } }
<ph:Ph=.B single>
  <A rule=.B><b>x</b></>
  <B rule=.A><div><c1/><c1/></div></>
</>
`;
  for (let i = 1; i <= n; i++) s += `    let <e${i}:string="" req/>\n`;
  for (let i = 1; i <= n; i++) {
    const nx = i < n ? `<i if=(o)><c${i + 1}/></i><b else><c${i + 1}/><c${i + 1}/></b>` : `<i if=(o)>[<*ph/>]</i>`;
    s += `<c${i} t:string="c">\n  let <o:boolean=false/>\n</> renders <span><input bind:value=@e${i}/>${nx}</span>\n`;
  }
  return s + FORM("<*ph/>");
}

// gslot: uses carrying slot content that holds further uses
function gslot(n) {
  let s = "<program>\n    let <calls:int=0/>\n";
  for (let i = 1; i <= n; i++) s += `    let <e${i}:string="" req/>\n`;
  for (let i = 1; i <= n; i++) {
    const nx = i < n ? `<c${i + 1}><i if=o><c${i + 1}/></i></c${i + 1}><c${i + 1}/>` : "";
    s += `    <c${i} note:string="n">\n        let <o:bool=false/>\n    </>\n    renders <div><slot/><input bind:value=@e${i}/>${nx}</div>\n`;
  }
  return s + FORM("<c1><c2/></c1>");
}

// gkid: a closed <*g/> in the form; g mounts <c1>, each <cI> mounts two <cI+1> (live kids, `.Kid`)
function gkid(n) {
  let s = `<program>\n    let <calls:int=0/>\n    let <e:string="" req/>\n    <g note:string="n" single>\n        let <w:string="" req/>\n    </>\n    renders <div><input bind:value=@g.w/><c1/></div>\n`;
  for (let i = 1; i <= n; i++) {
    const k = i < n ? `<c${i + 1}/><c${i + 1}/>` : `<input bind:value=@e/>`;
    s += `    <c${i} note:string="n">\n        let <v:string="" req/>\n    </>\n    renders <span><input bind:value=@c${i}.v/>${k}</span>\n`;
  }
  return s + FORM(`<div if=(@calls == 1)><*g/></div>`);
}

// ring (the #2166 review's rcN-k): N declarations in a ring, each using the next k under `if=` — one
// render cycle in which nearly every path is a memo key of its own
function ring(n, k) {
  let s = "<program>\n";
  for (let i = 1; i <= n; i++) {
    const uses = Array.from({ length: k }, (_, j) => `<k${((i + j) % n) + 1} d=(d - 1) if=(d > 0)/>`).join("");
    s += `<k${i} d:int=3>\n</> renders <g>${uses}</g>\n`;
  }
  return s + `<main><svg><k1/></svg></main>\n</program>\n`;
}

// gring: a ring of N declarations each binding its own shared value and using the next k under `if=`
function gring(n, k) {
  let s = "<program>\n    let <calls:int=0/>\n";
  for (let i = 1; i <= n; i++) s += `    let <e${i}:string="" req/>\n`;
  for (let i = 1; i <= n; i++) {
    const uses = Array.from({ length: k }, (_, j) => `<i if=o><k${((i + j) % n) + 1}/></i>`).join("");
    s += `    <k${i} note:string="n">\n        let <o:bool=false/>\n    </>\n    renders <span>${uses}<input bind:value=@e${i}/></span>\n`;
  }
  return s + FORM("<k1/>");
}

// ---- cycles closing through slot content, a Star's kid, an <each> row (#2168 review F2) -------------
const decl3 = (name, body, extra = "") =>
  `    <${name} note:string="n">\n        let <o:bool=false/>\n${extra}    </>\n    renders ${body}\n`;
const shared = (n) => "<program>\n    let <calls:int=0/>\n" + Array.from({ length: n }, (_, i) => `    let <e${i + 1}:string="" req/>\n`).join("");

// s552: the #2168 review's fuzz seed 552 — c2 renders <c4 t="y"><b>t</b><c3 t="x"/></c4>, c3 uses c4, c4
// uses c2 (under `if=`): the cycle c4 → c2 → c4 closes only through the slot content <c3/> of c2's use
// of c4. A declReach that leaves slot content out keys c4's walk without c3, reuses a walk made off c3's
// path on c3's path, and c4's Reach comes out in another order.
const S552 = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    let <e3:string="" req/>
    <c1 t:string="c">
        let <o:bool=false/>
        let <v:string="" req/>
        renders <span><input bind:value=@v/><i if=(o)><b>t</b><b>t</b></i><b else><b>t</b><b>t</b></b><each in=(["a", "b"]) as=_it><c4 t="x"/><b>t</b></each></span>
        let <w:string="" req/>
    </>
    renders <div><input bind:value=@e3/><span><each in=(["a", "b"]) as=_it><input bind:value=@e1/><form onsubmit=save()><button type="submit">go</button></form></each><b>t</b></span><span><each in=(["a", "b"]) as=_it><span><b>t</b></span></each><span></span></span></div>
    <c2 t:string="c">
        let <o:bool=false/>
        let <v:string="" req/>
        renders <span><input bind:value=@v/></span>
        let <w:string="" req/>
    </>
    renders <div><form onsubmit=save()><b>t</b><span><c4 t="y"><b>t</b><c3 t="x"/></c4></span><button type="submit">go</button></form><span></span></div>
    <c3 t:string="c">
        let <o:bool=false/>
        let <v:string="" req/>
        renders <span><input bind:value=@v/><c4 t="y"><b>t</b></c4></span>
        let <w:string="" req/>
    </>
    renders <div><span><c4 t="x"/><*v/><c4 t="x"/></span><span><input bind:value=@e3/><c4 t="y"></c4></span></div>
    <c4 t:string="c">
        let <o:bool=false/>
        let <v:string="" req/>
        renders <span><input bind:value=@v/><b>t</b><form onsubmit=save()><button type="submit">go</button></form></span>
        let <w:string="" req/>
    </>
    renders <div><i if=(o)><i if=(o)><c2 t="x"/><c2 t="x"/></i><b else><b>t</b><*v/></b><form onsubmit=save()><button type="submit">go</button></form></i><b else><input bind:value=@e1/><c4 t="y"></c4></b><span><span><span><input bind:value=@e3/><input bind:value=@e3/></span><input bind:value=@e1/></span></span><slot/></div>
    function save() { @calls = @calls + 1; }
    <main>
        <form onsubmit=save()><form onsubmit=save()><span><b>t</b><b>t</b></span><each in=(["a", "b"]) as=_it><b>t</b><input bind:value=@e2/></each><button type="submit">go</button></form><button type="submit">go</button></form>
        <p class="calls">\${@calls}\${@e1}\${@e2}\${@e3}</p>
    </main>
</program>
`;

// slotA (s552 reduced): c2 renders <c4><c3/></c4>, c3 uses c4, c4 uses c2 and shows <slot/>. Without slot
// content in declReach, c4's Reach loses e3.
const SLOTA = shared(3)
  + decl3("c2", `<span><input bind:value=@e2/><c4><c3/></c4></span>`)
  + decl3("c3", `<span><input bind:value=@e3/><i if=o><c4/></i></span>`)
  + decl3("c4", `<div><input bind:value=@e1/><i if=o><c2/></i><slot/></div>`)
  + FORM("<c3/><c2/>");

// starA: a cycle through a Star's kid — c1's child field v renders a use of c2, c1 shows <*v/>, c2 and
// c3 use c1 back (under `if=`)
const STARA = shared(3)
  + decl3("c1", `<div><input bind:value=@e1/><*v/></div>`, `        let <v:string="" req/>\n        renders <span><input bind:value=@v/><c2/></span>\n`)
  + decl3("c2", `<span><input bind:value=@e2/><i if=o><c1/></i><c3/></span>`)
  + decl3("c3", `<span><i if=o><c1/></i><input bind:value=@e3/></span>`)
  + FORM("<c3/><c1/><c2/>");

// starC: the live walk around a cycle — a closed <*g/> mounts c1; c1 and c2 use each other (c2 → c1 under
// `if=`), each binding its own field, seen as `.Kid` of the Star's instance
const STARC = `<program>
    let <calls:int=0/>
    let <e:string="" req/>
    <g note:string="n" single>
        let <w:string="" req/>
    </>
    renders <div><input bind:value=@g.w/><c1/></div>
    <c1 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
    </>
    renders <span><input bind:value=@c1.v/><c2/><i if=o><c1/></i></span>
    <c2 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
    </>
    renders <span><i if=o><c1/></i><input bind:value=@c2.v/><input bind:value=@e/></span>
` + FORM(`<div if=(@calls == 1)><*g/></div>`);

// eachA: cycles closing through <each> rows (c1 ↔ c2 in rows, c3 → c1 in a row, c3 → c2 under `if=`)
const EACHA = shared(3)
  + decl3("c1", `<div><input bind:value=@e1/><each in=(["a", "b"]) as=_it><c2/></each><c3/></div>`)
  + decl3("c2", `<span><input bind:value=@e2/><each in=(["a", "b"]) as=_it><c1/><input bind:value=@e3/></each></span>`)
  + decl3("c3", `<span><i if=o><c2/></i><each in=(["a", "b"]) as=_it><c1/></each><input bind:value=@e3/></span>`)
  + FORM("<c3/><c2/><c1/>");

// ---- timing guards ---------------------------------------------------------------------------------
describe("the gate's reach through uses is polynomial (timing guard: `lower` well under 10 s)", () => {
  // base 7c812309c, front end alone: manyattr12 8.3 s, manyattr16 killed at 120 s; fan k=4 14 deep 42.6 s;
  // fan k=2 24 deep 5.2 s (28 deep: about 16x that); the diamond 16 deep (with binds) 1.9 s in `lower`,
  // and 2^N paths — 24 deep did not finish. Head: each under 0.2 s in `lower`.
  const cases = [
    ["manyattr16: six attributes and four uses per level across if / else-if / else, 16 deep", manyattr(16)],
    ["manyattr24", manyattr(24)],
    ["fan: four uses per level, 14 deep", fan(14, 4)],
    ["fan: two uses per level, 28 deep", fan(28, 2)],
    ["diamond: two declarations per level, each using both of the next, 24 deep (2^24 paths)", diamond(24)],
  ];
  for (const [name, src] of cases) {
    test(name, () => {
      const r = run(src);
      expect(r.diags.map((d) => d.code)).toEqual([]);
      expect(r.ms.lower).toBeLessThan(10000);
    }, 60000);
  }

  // A dense render cycle gains nothing from the memo (nearly every path is its own key); the per-declaration
  // cap (useMemoCap) keeps the table from costing more than the walk. Base: 0.3 s in `lower`; without the cap
  // over 120 s.
  test("a ring of 16, each using the next 3 under `if=`: no slower than the unmemoized walk", () => {
    const r = run(ring(16, 3));
    expect(r.ms.lower).toBeLessThan(10000);
  }, 60000);
});

// ---- the same lists as base ------------------------------------------------------------------------
describe("the Reach and Gate lists are base's, to the field and the order", () => {
  test("gcyc — guarded recursion through uses (a → b → c → a, a self-use): the cycle cut is unchanged", () => {
    const r = run(GCYC);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gcyc);
  });
  test("gdiam5 — the same declaration reached on different paths (different `seen`)", () => {
    const r = run(gdiam(5));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gdiam5);
  });
  test("gfan5k3 — three uses per level, two of them under `if=`", () => {
    const r = run(gfan(5, 3));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gfan5k3);
  });
  test("gstar4 — a `<*ph/>` cycle through a chain of uses (the live walk inside a memoized one)", () => {
    const r = run(gstar(4));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gstar4);
  });
  test("gslot4 — uses carrying slot content that holds further uses", () => {
    const r = run(gslot(4));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gslot4);
  });
  test("gkid3 — a closed `<*g/>` whose renders mounts uses: their own fields as `.Kid` of the Star's instance", () => {
    const r = run(gkid(3));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gkid3);
  });
  test("gring8 — a ring of 8, each using the next 3 under `if=`: keys holding path members, the cycle cut on every path", () => {
    const r = run(gring(8, 3));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.gring8);
  });
  test("s552 — a cycle that closes through slot content (the #2168 review's fuzz seed): declReach covers slot content", () => {
    const r = run(S552);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.s552);
  });
  test("slotA — s552 reduced: c2 renders <c4><c3/></c4>, c3 uses c4, c4 uses c2", () => {
    const r = run(SLOTA);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.slotA);
  });
  test("starA — a cycle through a Star's kid (`<*v/>` whose renders mounts a use that uses back)", () => {
    const r = run(STARA);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.starA);
  });
  test("starC — a closed `<*g/>` mounting a guarded cycle: the live `.Kid` fields around it", () => {
    const r = run(STARC);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.starC);
  });
  test("eachA — cycles that close through `<each>` rows", () => {
    const r = run(EACHA);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.eachA);
  });
});

// Computed on base 7c812309c (before the memo) with `reaches` above.
const BASE = {
  gcyc: [
    "program Gate program.ea@S(program) program.ec@S(program) program.eb@S(program)",
    "a Reach program.ea@S(program) program.ec@S(program) program.eb@S(program)",
    "b Reach program.ea@S(program) program.ec@S(program) program.eb@S(program)",
    "c Reach program.ea@S(program) program.eb@S(program) program.ec@S(program)",
  ],
  gdiam5: [
    "program Gate program.ea1@S(program) program.ea2@S(program) program.ea3@S(program) program.ea4@S(program) program.ea5@S(program) program.eb5@S(program) program.eb4@S(program) program.eb3@S(program) program.eb2@S(program) program.eb1@S(program)",
    "A1 Reach program.ea1@S(program) program.ea2@S(program) program.ea3@S(program) program.ea4@S(program) program.ea5@S(program) program.eb5@S(program) program.eb4@S(program) program.eb3@S(program) program.eb2@S(program)",
    "B1 Reach program.eb5@S(program) program.ea5@S(program) program.eb4@S(program) program.ea4@S(program) program.eb3@S(program) program.ea3@S(program) program.eb2@S(program) program.ea2@S(program) program.eb1@S(program)",
    "A2 Reach program.ea2@S(program) program.ea3@S(program) program.ea4@S(program) program.ea5@S(program) program.eb5@S(program) program.eb4@S(program) program.eb3@S(program)",
    "B2 Reach program.eb5@S(program) program.ea5@S(program) program.eb4@S(program) program.ea4@S(program) program.eb3@S(program) program.ea3@S(program) program.eb2@S(program)",
    "A3 Reach program.ea3@S(program) program.ea4@S(program) program.ea5@S(program) program.eb5@S(program) program.eb4@S(program)",
    "B3 Reach program.eb5@S(program) program.ea5@S(program) program.eb4@S(program) program.ea4@S(program) program.eb3@S(program)",
    "A4 Reach program.ea4@S(program) program.ea5@S(program) program.eb5@S(program)",
    "B4 Reach program.eb5@S(program) program.ea5@S(program) program.eb4@S(program)",
    "A5 Reach program.ea5@S(program)",
    "B5 Reach program.eb5@S(program)",
  ],
  gfan5k3: [
    "program Gate program.e1@S(program) program.e2@S(program) program.e3@S(program) program.e4@S(program) program.e5@S(program)",
    "c1 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program) program.e4@S(program) program.e5@S(program)",
    "c2 Reach program.e2@S(program) program.e3@S(program) program.e4@S(program) program.e5@S(program)",
    "c3 Reach program.e3@S(program) program.e4@S(program) program.e5@S(program)",
    "c4 Reach program.e4@S(program) program.e5@S(program)",
    "c5 Reach program.e5@S(program)",
  ],
  gstar4: [
    "program Gate program.e1@S(program) program.e2@S(program) program.e3@S(program) program.e4@S(program)",
    "c1 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program) program.e4@S(program)",
    "c2 Reach program.e2@S(program) program.e3@S(program) program.e4@S(program) program.e1@S(program)",
    "c3 Reach program.e3@S(program) program.e4@S(program) program.e1@S(program) program.e2@S(program)",
    "c4 Reach program.e4@S(program) program.e1@S(program) program.e2@S(program) program.e3@S(program)",
  ],
  gslot4: [
    "program Gate program.e2@S(program) program.e3@S(program) program.e4@S(program) program.e1@S(program)",
    "program Reach program.e2@S(program) program.e3@S(program) program.e4@S(program)",
    "c1 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program) program.e4@S(program)",
    "c1 Reach program.e2@S(program) program.e3@S(program) program.e4@S(program)",
    "c2 Reach program.e2@S(program) program.e3@S(program) program.e4@S(program)",
    "c2 Reach program.e3@S(program) program.e4@S(program)",
    "c3 Reach program.e3@S(program) program.e4@S(program)",
    "c3 Reach program.e4@S(program)",
    "c4 Reach program.e4@S(program)",
  ],
  gkid3: [
    "program Gate g.w@S(g) program.e@S(program) c1.v@K(S(g),0) c2.v@K(K(S(g),0),0) c3.v@K(K(K(S(g),0),0),0) c3.v@K(K(K(S(g),0),0),1) c2.v@K(K(S(g),0),1) c3.v@K(K(K(S(g),0),1),0) c3.v@K(K(K(S(g),0),1),1)",
    "g Reach g.w@L0 program.e@S(program)",
    "c1 Reach c1.v@L0 program.e@S(program)",
    "c2 Reach c2.v@L0 program.e@S(program)",
    "c3 Reach c3.v@L0 program.e@S(program)",
  ],
  gring8: [
    "program Gate program.e8@S(program) program.e7@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "k1 Reach program.e8@S(program) program.e7@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program)",
    "k2 Reach program.e1@S(program) program.e8@S(program) program.e7@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program)",
    "k3 Reach program.e2@S(program) program.e1@S(program) program.e8@S(program) program.e7@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program)",
    "k4 Reach program.e3@S(program) program.e2@S(program) program.e1@S(program) program.e8@S(program) program.e7@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program)",
    "k5 Reach program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program) program.e8@S(program) program.e7@S(program) program.e6@S(program) program.e5@S(program)",
    "k6 Reach program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program) program.e8@S(program) program.e7@S(program) program.e6@S(program)",
    "k7 Reach program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program) program.e8@S(program) program.e7@S(program)",
    "k8 Reach program.e7@S(program) program.e6@S(program) program.e5@S(program) program.e4@S(program) program.e3@S(program) program.e2@S(program) program.e1@S(program) program.e8@S(program)",
  ],
  // #2168 review F2 — base 7c812309c, the same reaches(); the slot-drop mutant (declReach without slot
  // content) differs on s552 and slotA (c4 Reach: order / e3 dropped)
  s552: [
    "program Gate ",
    "program Gate ",
    "program Reach program.e2@L0",
    "c1 Reach program.e3@S(program)",
    "c1 Reach program.e1@S(program)",
    "c2 Reach program.e1@S(program) program.e3@S(program)",
    "c2 Gate program.e1@S(program) program.e3@S(program)",
    "c2 Reach program.e1@S(program) program.e3@S(program)",
    "c3 Reach program.e1@S(program) program.e3@S(program) c3.v@L0",
    "c4 Reach program.e3@S(program) c4.v@L0 program.e1@S(program)",
  ],
  slotA: [
    "program Gate program.e3@S(program) program.e1@S(program) program.e2@S(program)",
    "c2 Reach program.e2@S(program) program.e3@S(program) program.e1@S(program)",
    "c2 Reach program.e3@S(program) program.e1@S(program) program.e2@S(program)",
    "c3 Reach program.e3@S(program) program.e1@S(program) program.e2@S(program)",
    "c4 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program)",
  ],
  starA: [
    "program Gate program.e1@S(program) program.e2@S(program) program.e3@S(program)",
    "c1 Reach program.e1@S(program) c1.v@L0 program.e2@S(program) program.e3@S(program)",
    "c2 Reach program.e2@S(program) program.e1@S(program) program.e3@S(program)",
    "c3 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program)",
  ],
  starC: [
    "program Gate g.w@S(g) program.e@S(program) c1.v@K(S(g),0) c2.v@K(K(S(g),0),0)",
    "g Reach g.w@L0 program.e@S(program)",
    "c1 Reach c1.v@L0 program.e@S(program)",
    "c2 Reach c2.v@L0 program.e@S(program)",
  ],
  eachA: [
    "program Gate program.e2@S(program) program.e3@S(program) program.e1@S(program)",
    "c1 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program)",
    "c1 Reach program.e2@S(program)",
    "c2 Reach program.e2@S(program)",
    "c2 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program)",
    "c3 Reach program.e2@S(program) program.e3@S(program)",
    "c3 Reach program.e1@S(program) program.e2@S(program) program.e3@S(program)",
  ],
};
