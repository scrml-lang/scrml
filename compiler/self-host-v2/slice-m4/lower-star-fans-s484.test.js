// lower-star-fans-s484.test.js — lane s484-lower-star-fans: the gate's static reach through LIVE nodes (a
// Star's kids, and theirs) is walked once per declaration and key, not once per instance
// (g-boot-shared-graph-walk-residue-s480 item 5, the lower half; review s484-2178-r1rev O-2).
//
// A Star's instance exists, so its kids exist (`inst.kids[k]`), and theirs: the gate names their own fields
// through `.Kid(…)` refs. The walk made one kid walk per instance. Under a fan (each declaration mounting the
// next k times) that is k^depth walks even when the kids name nothing of their own: a `single` g rendering
// <c1/>, cI mounting cI+1 twice, shown by `<*g/>` in a row took `lower` 1.1 s at 20 deep on main 5c6e6b694
// and about 4× more per two levels; the same chain under a plain use is polynomial, not linear (~n^2.3 from
// 200 to 400 deep, steeper after: 35 / 169 / 1064 ms at 200 / 400 / 800 deep, measured on main 5c6e6b694,
// before #2196 — S485, #2185 review N1).
// Now (lower.scrml liveKidFields): a kid walk is memoized by declaration and key, as a use's walk is (s483),
// walked as a fresh root (`done` empty, so it can always be stored), and given to another instance by
// renaming the instance it was walked for (`rebasedFields`). addFields builds each field's key once (gen3
// seed 816: 3.6 million key builds for a Star's list of 300 fields).
//
// The lists below are main's (5c6e6b694, before this change), to the field and the order.
//
// Lane s484-lower-kid-linkonly (review s484-2185rev F1/F2): the kid memo above was keyed by `seen` (useKey), so
// where kid keys never repeat it never hit — a live DIAMOND ladder with guarded back-edges (rdia: every path to
// a_i has its own `seen`) stayed exponential (20 deep: `lower` 2.5 s). Now a kid is keyed by its declaration
// and the table holds only its linked fields (lower.scrml liveKidFields: why that is exact); rdia 20 deep takes
// 12 ms. The diamond and rdia lists below are main's (a7410670b, the same on 5c6e6b694).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEnd } from "../slice-m2/lowered.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);

// Every Reach view and Gate attribute of the lowered Core, one line each (as lower-dense-reach-s484):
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
        <p class="calls">\${@calls}\${@e1}\${@e2}</p>
    </main>
</program>
`;
const HEAD = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
`;

// rebase: g mounts c three times (kids K(S(g),0..2), one key: every kid after the first is a hit, rebased).
// c binds its own field, the single's field (a link-free .Shared ref — kept), a shared value, its own `as=`
// handle (.HandleOf(I, h)), and mounts d (twice, one wrapped) which mounts e: refs one and two links below I.
const REBASE = HEAD + `    <g note:string="n" single>
        let <w:string="" req/>
    </>
    renders <div><c/><b><c/></b><input bind:value=@g.w/><c/></div>
    <c note:string="n">
        let <v:string="" req/>
    </>
    renders <span><input bind:value=@c.v/><d as=h/><input bind:value=@h.v/><input bind:value=@g.w/><b><d/></b><input bind:value=@e1/></span>
    <d note:string="n">
        let <v:string="" req/>
    </>
    renders <span><e/><input bind:value=@d.v/></span>
    <e note:string="n">
        let <v:string="" req/>
    </>
    renders <span><input bind:value=@e.v/><input bind:value=@e2/></span>
` + FORM("<*g/><div if=(@calls == 1)><*g/></div>");

// twostars: two singles share a kid tree (f mounts the same c d chain as g, in another order), shown by
// Stars in a form and in a row (two roots: the form's Gate and the row's Reach), with a plain use of c
// first in the form (its use walks finish before the kids': fresh kid roots re-walk them).
const TWOSTARS = HEAD + `    <g note:string="n" single>
        let <w:string="" req/>
    </>
    renders <div><c/><d/><c/></div>
    <f note:string="n" single>
        let <w:string="" req/>
    </>
    renders <div><d/><c/><input bind:value=@f.w/></div>
    <c note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
    </>
    renders <span><d/><input bind:value=@c.v/><i if=o><c/></i></span>
    <d note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
    </>
    renders <span><input bind:value=@e2/><i if=o><c/></i><input bind:value=@d.v/></span>
` + FORM("<c/><*g/><*f/><each in=([\"a\"]) as=_r><*f/><*g/></each>");

// gen3 seed 816 (review s484-2178-r1rev O-2, tools/gen3.mjs): a `single` g1 mounting a fan into a group of
// six with guarded back-edges, slots, `as=` handles, rows and a nested form, shown twice by `<*g1/>`.
// main: `lower` 0.64 s (1430 live walks, none stored under the r1 rule).
const G3816 = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    let <e3:string="" req/>
    <g1 note:string="n" single>
        let <o:bool=false/>
        let <w:string="" req/>
    </>
    renders <div><k3/><k2/><k3/><k3/><k2/><k2/><input bind:value=@e3/></div>
    <k1 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><i if=o><k1/></i><k4/><k6 as=h0/><input bind:value=@h0.w/><k2/><k4/></span>
    <k2 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><form onsubmit=save()><k4><k4><k4/><k4/><k5/><k4/></k4><k3/><input bind:value=@k2.v/><k4><k5/><k5/><k5/></k4></k4><k3/><k3/><k4><k3/><input bind:value=@e3/><k3/><k3/><k5/><k5/><k5/></k4><k5/><k4><k4/><k3/><k4><k4/><input bind:value=@e3/><k6/><k4/><k6/><k4/></k4><k3/></k4><k3/><button type="submit">go</button></form><k5/><k4><slot/></k4><k5/><k4/><i if=o><k5/></i></span>
    <k3 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><i if=o><k5/></i><i if=o><k4/></i><each in=(["a", "b"]) as=_it><b>t</b><k6/><k6/><k6/></each><k4><k5/><k5/><k4/><k5/><k4><input bind:value=@k3.v/><k5/><k5/><k5/></k4></k4><k4><input bind:value=@e3/><k4/></k4><k4/></span>
    <k4 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><i if=o><k2/></i><k5/><k5/><k5/><input bind:value=@k4.v/><slot/></span>
    <k5 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><k6><input bind:value=@e1/></k6><k6/><k6/><i if=o><k4/></i></span>
    <k6 note:string="n">
        let <o:bool=false/>
        let <v:string="" req/>
        let <w:string="" req/>
    </>
    renders <span><input bind:value=@k6.v/><i if=o><k1/></i><i if=o><k3/></i><slot/></span>
    function save() { @calls = @calls + 1; }
    <main>
        <form onsubmit=save()><*g1/><div if=(@calls == 0)><k3/></div><div><div if=(@calls == 1)><k1/></div><div if=(@calls == 1)><k4/></div><div if=(@calls == 1)><k2/></div><div if=(@calls == 9)><*g1/></div></div><button type="submit">go</button></form>
        <p class="calls">\${@calls}\${@e1}\${@e2}\${@e3}</p>
    </main>
</program>
`;

// rfan (n, k, own): a `single` g renders <c1/>; cI binds the shared @e (with `own`: its own field @cI.v) and
// mounts cI+1 k times, n deep; the Star is
// in an <each> row (lower's gateList walks it; with no <form>, analyze's form walk — residue item 5, the
// analyze half — does not run).
function chain(n, k, own) {
  let s = "";
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    const b = own ? `<input bind:value=@c${i}.v/>` : "<input bind:value=@e/>";
    s += `    <c${i} t:string="c">\n        let <v:string="" req/>\n    </>\n    renders <span>${b}${kids}</span>\n`;
  }
  return s;
}
const SINGLE = `<program>\n    let <e:string="" req/>\n    <g note:string="n" single>\n        let <w:string="" req/>\n    </>\n    renders <div><c1/></div>\n`;
const ROW = `    <main>\n        <each in=(["a"]) as=_r><*g/></each>\n        <p>\${@e}</p>\n    </main>\n</program>\n`;
const rfan = (n, k, own) => SINGLE + chain(n, k, own) + ROW;
// rwide (w): g mounts w copies of <c1/>, c1 binds its own field — w kids of one node, w fields
const rwide = (w) => SINGLE.replace("<c1/>", "<c1/>".repeat(w)) + chain(1, 1, true) + ROW;
// rpre (n, k): rfan where each cI also holds a guarded use of c1 (a back-edge: a use's key holds the path),
// and the row uses <c2/> plainly BEFORE the Star — the chain's use nodes finish first, at keys without c1,
// so every kid walk skips uses whose key there was never stored. Under the s484 r1 store rule (`lo`) no kid
// walk would be stored and the kid tree would be walked per instance; a fresh root is always stored.
function backChain(n, k) {
  let s = "";
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `    <c${i} t:string="c">\n        let <o:bool=false/>\n        let <v:string="" req/>\n    </>\n    renders <span><input bind:value=@e/>${kids}<i if=o><c1/></i></span>\n`;
  }
  return s;
}
const PREROW = `    <main>\n        <each in=(["a"]) as=_r><c2/><*g/></each>\n        <p>\${@e}</p>\n    </main>\n</program>\n`;
const rpre = (n, k) => SINGLE + backChain(n, k) + PREROW;

// diamond: g mounts p1 and q1; both mount p2 and q2 (p1 also r3, two levels down); p2 and q2 mount r3 — so r3 is
// reached by five paths, each with its own `seen`. Guarded back-edges, `as=` handles (one on a kid two links down),
// a conditional mount with an else-arm, shared and own binds, and Stars in a form (Gate) and a row (Reach), the row
// using q1 plainly first.
const decl = (name, body) => `    <${name} note:string="n">\n        let <o:bool=false/>\n        let <v:string="" req/>\n    </>\n    renders <span>${body}</span>\n`;
const DIAMOND = HEAD + `    <g note:string="n" single>
        let <w:string="" req/>
    </>
    renders <div><p1/><q1/><input bind:value=@g.w/></div>
` + decl("p1", `<input bind:value=@p1.v/><p2 as=h/><input bind:value=@h.v/><q2/><r3/><i if=o><q1/></i>`)
  + decl("q1", `<input bind:value=@e1/><p2/><b><q2/></b><i if=o><r3/></i><b else><p2/></b>`)
  + decl("p2", `<r3/><input bind:value=@p2.v/><i if=o><p1/></i>`)
  + decl("q2", `<input bind:value=@q2.v/><r3 as=k/><input bind:value=@k.v/><i if=o><q1/></i>`)
  + decl("r3", `<input bind:value=@r3.v/><input bind:value=@e2/><i if=o><p1/></i>`)
  + FORM(`<*g/><each in=(["a"]) as=_r><q1/><*g/></each>`);

// rdia (n, own): a `single` g renders <a1/>; a_i and b_i each mount a_{i+1} and b_{i+1} and hold a guarded
// back-edge <i if=o><a1/></i>; each binds the shared @e (with `own`: its own field) — 2^n − 1 instances below g
// (review s484-2185rev, tools/mkdia.mjs).
function ladder(n, own) {
  let s = "";
  for (let i = 1; i <= n; i++) for (const x of ["a", "b"]) {
    const kids = i < n ? `<a${i + 1}/><b${i + 1}/>` : "<u>t</u>";
    const b = own ? `<input bind:value=@${x}${i}.v/>` : "<input bind:value=@e/>";
    s += `    <${x}${i} t:string="c">\n        let <o:bool=false/>\n        let <v:string="" req/>\n    </>\n    renders <span>${b}${kids}<i if=o><a1/></i></span>\n`;
  }
  return s;
}
const rdia = (n, own) => SINGLE.replace("<c1/>", "<a1/>") + ladder(n, own) + ROW;

// wide (lower-dense-reach-s484's anchor): n declarations, each used once from <main> with slot content —
// a walk neither memo touches
function wide(n) {
  let s = "<program>\n";
  for (let i = 0; i < n; i++) s += `<w${i} t:string="c">\n</> renders <div><b>${i}</b><svg><g><slot/></g></svg></div>\n`;
  s += '<main id="o">';
  for (let i = 0; i < n; i++) s += `<w${i}><circle r="1"/></w${i}>`;
  return s + '</main>\n<p id="z">end</p>\n</program>\n';
}

// ---- the same lists as main ------------------------------------------------------------------------
describe("the Reach and Gate lists through live kids are main's, to the field and the order", () => {
  test("rebase — three kids of one declaration under one key: the second and third take the first's list, renamed", () => {
    const r = run(REBASE);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.rebase);
  });
  test("twostars — two singles share a kid tree, in a form and in a row, after a plain use of the tree", () => {
    const r = run(TWOSTARS);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.twostars);
  });
  test("g3-816 — a fan into a group under a Star shown twice (review s484-2178-r1rev O-2)", () => {
    const r = run(G3816);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.g3816);
  });
  test("rfan own 6×2 — every kid binds its own field: 63 instances, 63 fields, in main's order", () => {
    const r = run(rfan(6, 2, true));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    const gate = reaches(r.core).filter((l) => l.startsWith("program Reach"));
    expect(gate.length).toBe(1);
    const fs = gate[0].split(" ").slice(2);
    expect(fs.length).toBe(63);
    // depth first, kid 0 before kid 1, each instance's own field before its kids'
    expect(fs.slice(0, 7)).toEqual(["c1.v@K(S(g),0)", "c2.v@K(K(S(g),0),0)", "c3.v@K(K(K(S(g),0),0),0)",
      "c4.v@K(K(K(K(S(g),0),0),0),0)", "c5.v@K(K(K(K(K(S(g),0),0),0),0),0)",
      "c6.v@K(K(K(K(K(K(S(g),0),0),0),0),0),0)", "c6.v@K(K(K(K(K(K(S(g),0),0),0),0),0),1)"]);
    expect(new Set(fs).size).toBe(63);
  });
  test("diamond — one declaration reached by five paths under two Stars, with handles and back-edges (s484-lower-kid-linkonly)", () => {
    const r = run(DIAMOND);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.diamond);
  });
  test("rdia own 4 — a diamond ladder with back-edges, every instance binding its own field: 15 fields, in main's order", () => {
    const r = run(rdia(4, true));
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(reaches(r.core)).toEqual(BASE.rdia4own);
  });
});

// ---- timing guards ---------------------------------------------------------------------------------
describe("live kid trees are walked once per declaration and key (timing guard, anchored on a walk no memo touches)", () => {
  // `lower` alone, as lower-dense-reach-s484's fan guard: each program parsed and analyzed ONCE, then lowered in
  // nine interleaved rounds, the least time of each kept (lower makes its tables afresh per call).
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
  // The limit is 2.5 × (wide800 lowered 3 times) + 20 ms — neither memo touches wide800, so a change that
  // slows the probes does not move it. Each probe pins one part. In-process ms of exactly this measurement,
  // head (8 samples) / main 5c6e6b694 / mutants of head: the kid memo off (kids walked as on main), the s484 r1
  // store rule in place of the fresh root (`lo`), the kid merge off (addFields for every kid), addFields as
  // on main (two key builds per pair):
  //                    head      main   memo off  r1 rule  merge off  addFields main
  //   wide800 ×3       44–53     47     47        48       47         49
  //   rfan20x2         0.8–1.0   1094   1803      0.9      1.0        0.9
  //   rpre18x2         1.7–1.9   —      710       668      1.8        1.7
  //   g3-816           12–13     492    19        19       17         402
  //   rfan own 200×1   40–42     6130   39        36       248        130
  //   rwide3200        39–43     1838   49        41       651        999
  // Head is at most 0.32 of the limit; every mutant at least 4.7× over it on one probe or more. Under 48 CPU
  // burners on 32 cores: head 20 samples, 0 fails, worst 0.44 of the limit (median 0.28); the four mutants at
  // least 5.0× over.
  // s484-lower-kid-linkonly adds rdia20 (a live diamond ladder: every kid key distinct under #2185's useKey
  // key). The same measurement, all seven probes, one interleaved run (guard-idle.txt): head rdia20 8.7 ms,
  // limit 144, worst probe 0.29 of the limit; main a7410670b rdia20 2736 ms (21.8× over); the kid key back to
  // useKey (with this lane's shared-`done` miss) 2633 ms (18× over); equivalent mutants — the table storing the
  // link-free fields too, no cap, the `mountFree` guard dropped — at most 0.28. Under load (16 differential
  // processes on 32 cores) head stayed at 0.29 and main / the useKey mutant at 19× / 17× over.
  test("rfan20x2, rpre18x2, g3-816, rfan own 200×1, rwide3200 and rdia20 `lower` each under 2.5 × (wide800 lowered 3 times) + 20 ms", () => {
    const tps = [wide(800), rfan(20, 2, false), rpre(18, 2), G3816, rfan(200, 1, true), rwide(3200), rdia(20, false)].map(analyzed);
    const [anchor, ...probes] = lowerMs(tps, [3, 1, 1, 1, 1, 1, 1]);
    const limit = 2.5 * anchor + 20;
    const names = ["rfan20x2", "rpre18x2", "g3-816", "rfan own 200x1", "rwide3200", "rdia20"];
    for (let i = 0; i < probes.length; i++) expect([names[i], probes[i] < limit ? "under" : `${probes[i].toFixed(0)} ms, limit ${limit.toFixed(0)}`]).toEqual([names[i], "under"]);
  }, 600000);
});

// Computed on main 5c6e6b694 (before this change) with `reaches` above; diamond and rdia4own on main a7410670b
// (lane s484-lower-kid-linkonly) — the same on 5c6e6b694.
const BASE = {
  diamond: [
    "program Gate program.e2@S(program) program.e1@S(program) g.w@S(g) p1.v@K(S(g),0) p2.v@H(K(S(g),0),h) p2.v@K(K(S(g),0),0) r3.v@K(K(K(S(g),0),0),0) q2.v@K(K(S(g),0),1) r3.v@H(K(K(S(g),0),1),k) r3.v@K(K(K(S(g),0),1),0) r3.v@K(K(S(g),0),2) p2.v@K(K(S(g),1),0) r3.v@K(K(K(S(g),1),0),0) q2.v@K(K(S(g),1),1) r3.v@H(K(K(S(g),1),1),k) r3.v@K(K(K(S(g),1),1),0)",
    "program Reach program.e1@S(program) program.e2@S(program) g.w@S(g) p1.v@K(S(g),0) p2.v@H(K(S(g),0),h) p2.v@K(K(S(g),0),0) r3.v@K(K(K(S(g),0),0),0) q2.v@K(K(S(g),0),1) r3.v@H(K(K(S(g),0),1),k) r3.v@K(K(K(S(g),0),1),0) r3.v@K(K(S(g),0),2) p2.v@K(K(S(g),1),0) r3.v@K(K(K(S(g),1),0),0) q2.v@K(K(S(g),1),1) r3.v@H(K(K(S(g),1),1),k) r3.v@K(K(K(S(g),1),1),0)",
    "g Reach program.e2@S(program) program.e1@S(program) g.w@L0",
    "p1 Reach p1.v@L0 program.e2@S(program) p2.v@A(h) program.e1@S(program)",
    "q1 Reach program.e1@S(program) program.e2@S(program)",
    "p2 Reach program.e2@S(program) program.e1@S(program) p2.v@L0",
    "q2 Reach q2.v@L0 program.e2@S(program) program.e1@S(program) r3.v@A(k)",
    "r3 Reach r3.v@L0 program.e2@S(program) program.e1@S(program)",
  ],
  rdia4own: [
    "program Reach a1.v@K(S(g),0) a2.v@K(K(S(g),0),0) a3.v@K(K(K(S(g),0),0),0) a4.v@K(K(K(K(S(g),0),0),0),0) b4.v@K(K(K(K(S(g),0),0),0),1) b3.v@K(K(K(S(g),0),0),1) a4.v@K(K(K(K(S(g),0),0),1),0) b4.v@K(K(K(K(S(g),0),0),1),1) b2.v@K(K(S(g),0),1) a3.v@K(K(K(S(g),0),1),0) a4.v@K(K(K(K(S(g),0),1),0),0) b4.v@K(K(K(K(S(g),0),1),0),1) b3.v@K(K(K(S(g),0),1),1) a4.v@K(K(K(K(S(g),0),1),1),0) b4.v@K(K(K(K(S(g),0),1),1),1)",
    "a1 Reach a1.v@L0",
    "b1 Reach b1.v@L0",
    "a2 Reach a2.v@L0",
    "b2 Reach b2.v@L0",
    "a3 Reach a3.v@L0",
    "b3 Reach b3.v@L0",
    "a4 Reach a4.v@L0",
    "b4 Reach b4.v@L0",
  ],
  rebase: [
    "program Gate program.e2@S(program) g.w@S(g) program.e1@S(program) c.v@K(S(g),0) d.v@H(K(S(g),0),h) d.v@K(K(S(g),0),0) e.v@K(K(K(S(g),0),0),0) d.v@K(K(S(g),0),1) e.v@K(K(K(S(g),0),1),0) c.v@K(S(g),1) d.v@H(K(S(g),1),h) d.v@K(K(S(g),1),0) e.v@K(K(K(S(g),1),0),0) d.v@K(K(S(g),1),1) e.v@K(K(K(S(g),1),1),0) c.v@K(S(g),2) d.v@H(K(S(g),2),h) d.v@K(K(S(g),2),0) e.v@K(K(K(S(g),2),0),0) d.v@K(K(S(g),2),1) e.v@K(K(K(S(g),2),1),0)",
    "g Reach program.e2@S(program) g.w@S(g) program.e1@S(program) g.w@L0",
    "c Reach c.v@L0 program.e2@S(program) d.v@A(h) g.w@S(g) program.e1@S(program)",
    "d Reach program.e2@S(program) d.v@L0",
    "e Reach e.v@L0 program.e2@S(program)",
  ],
  twostars: [
    "program Gate program.e2@S(program) c.v@K(S(g),0) d.v@K(K(S(g),0),0) d.v@K(S(g),1) c.v@K(S(g),2) d.v@K(K(S(g),2),0) f.w@S(f) d.v@K(S(f),0) c.v@K(S(f),1) d.v@K(K(S(f),1),0)",
    "program Reach program.e2@S(program) f.w@S(f) d.v@K(S(f),0) c.v@K(S(f),1) d.v@K(K(S(f),1),0) c.v@K(S(g),0) d.v@K(K(S(g),0),0) d.v@K(S(g),1) c.v@K(S(g),2) d.v@K(K(S(g),2),0)",
    "g Reach program.e2@S(program)",
    "f Reach program.e2@S(program) f.w@L0",
    "c Reach program.e2@S(program) c.v@L0",
    "d Reach program.e2@S(program) d.v@L0",
  ],
  g3816: [
    "program Gate program.e1@S(program) program.e3@S(program) k3.v@K(S(g1),0) k4.v@K(K(S(g1),0),0) k6.v@K(K(K(K(S(g1),0),0),0),0) k6.v@K(K(K(K(S(g1),0),0),0),1) k6.v@K(K(K(K(S(g1),0),0),0),2) k6.v@K(K(K(K(S(g1),0),0),1),0) k6.v@K(K(K(K(S(g1),0),0),1),1) k6.v@K(K(K(K(S(g1),0),0),1),2) k6.v@K(K(K(K(S(g1),0),0),2),0) k6.v@K(K(K(K(S(g1),0),0),2),1) k6.v@K(K(K(K(S(g1),0),0),2),2) k4.v@K(K(S(g1),0),1) k6.v@K(K(K(K(S(g1),0),1),0),0) k6.v@K(K(K(K(S(g1),0),1),0),1) k6.v@K(K(K(K(S(g1),0),1),0),2) k6.v@K(K(K(K(S(g1),0),1),1),0) k6.v@K(K(K(K(S(g1),0),1),1),1) k6.v@K(K(K(K(S(g1),0),1),1),2) k6.v@K(K(K(K(S(g1),0),1),2),0) k6.v@K(K(K(K(S(g1),0),1),2),1) k6.v@K(K(K(K(S(g1),0),1),2),2) k4.v@K(K(S(g1),0),2) k6.v@K(K(K(K(S(g1),0),2),0),0) k6.v@K(K(K(K(S(g1),0),2),0),1) k6.v@K(K(K(K(S(g1),0),2),0),2) k6.v@K(K(K(K(S(g1),0),2),1),0) k6.v@K(K(K(K(S(g1),0),2),1),1) k6.v@K(K(K(K(S(g1),0),2),1),2) k6.v@K(K(K(K(S(g1),0),2),2),0) k6.v@K(K(K(K(S(g1),0),2),2),1) k6.v@K(K(K(K(S(g1),0),2),2),2) k2.v@K(S(g1),1) k4.v@K(K(S(g1),1),0) k6.v@K(K(K(K(S(g1),1),0),0),0) k6.v@K(K(K(K(S(g1),1),0),0),1) k6.v@K(K(K(K(S(g1),1),0),0),2) k6.v@K(K(K(K(S(g1),1),0),1),0) k6.v@K(K(K(K(S(g1),1),0),1),1) k6.v@K(K(K(K(S(g1),1),0),1),2) k6.v@K(K(K(K(S(g1),1),0),2),0) k6.v@K(K(K(K(S(g1),1),0),2),1) k6.v@K(K(K(K(S(g1),1),0),2),2) k3.v@K(K(S(g1),1),1) k4.v@K(K(K(S(g1),1),1),0) k6.v@K(K(K(K(K(S(g1),1),1),0),0),0) k6.v@K(K(K(K(K(S(g1),1),1),0),0),1) k6.v@K(K(K(K(K(S(g1),1),1),0),0),2) k6.v@K(K(K(K(K(S(g1),1),1),0),1),0) k6.v@K(K(K(K(K(S(g1),1),1),0),1),1) k6.v@K(K(K(K(K(S(g1),1),1),0),1),2) k6.v@K(K(K(K(K(S(g1),1),1),0),2),0) k6.v@K(K(K(K(K(S(g1),1),1),0),2),1) k6.v@K(K(K(K(K(S(g1),1),1),0),2),2) k4.v@K(K(K(S(g1),1),1),1) k6.v@K(K(K(K(K(S(g1),1),1),1),0),0) k6.v@K(K(K(K(K(S(g1),1),1),1),0),1) k6.v@K(K(K(K(K(S(g1),1),1),1),0),2) k6.v@K(K(K(K(K(S(g1),1),1),1),1),0) k6.v@K(K(K(K(K(S(g1),1),1),1),1),1) k6.v@K(K(K(K(K(S(g1),1),1),1),1),2) k6.v@K(K(K(K(K(S(g1),1),1),1),2),0) k6.v@K(K(K(K(K(S(g1),1),1),1),2),1) k6.v@K(K(K(K(K(S(g1),1),1),1),2),2) k4.v@K(K(K(S(g1),1),1),2) k6.v@K(K(K(K(K(S(g1),1),1),2),0),0) k6.v@K(K(K(K(K(S(g1),1),1),2),0),1) k6.v@K(K(K(K(K(S(g1),1),1),2),0),2) k6.v@K(K(K(K(K(S(g1),1),1),2),1),0) k6.v@K(K(K(K(K(S(g1),1),1),2),1),1) k6.v@K(K(K(K(K(S(g1),1),1),2),1),2) k6.v@K(K(K(K(K(S(g1),1),1),2),2),0) k6.v@K(K(K(K(K(S(g1),1),1),2),2),1) k6.v@K(K(K(K(K(S(g1),1),1),2),2),2) k3.v@K(K(S(g1),1),2) k4.v@K(K(K(S(g1),1),2),0) k6.v@K(K(K(K(K(S(g1),1),2),0),0),0) k6.v@K(K(K(K(K(S(g1),1),2),0),0),1) k6.v@K(K(K(K(K(S(g1),1),2),0),0),2) k6.v@K(K(K(K(K(S(g1),1),2),0),1),0) k6.v@K(K(K(K(K(S(g1),1),2),0),1),1) k6.v@K(K(K(K(K(S(g1),1),2),0),1),2) k6.v@K(K(K(K(K(S(g1),1),2),0),2),0) k6.v@K(K(K(K(K(S(g1),1),2),0),2),1) k6.v@K(K(K(K(K(S(g1),1),2),0),2),2) k4.v@K(K(K(S(g1),1),2),1) k6.v@K(K(K(K(K(S(g1),1),2),1),0),0) k6.v@K(K(K(K(K(S(g1),1),2),1),0),1) k6.v@K(K(K(K(K(S(g1),1),2),1),0),2) k6.v@K(K(K(K(K(S(g1),1),2),1),1),0) k6.v@K(K(K(K(K(S(g1),1),2),1),1),1) k6.v@K(K(K(K(K(S(g1),1),2),1),1),2) k6.v@K(K(K(K(K(S(g1),1),2),1),2),0) k6.v@K(K(K(K(K(S(g1),1),2),1),2),1) k6.v@K(K(K(K(K(S(g1),1),2),1),2),2) k4.v@K(K(K(S(g1),1),2),2) k6.v@K(K(K(K(K(S(g1),1),2),2),0),0) k6.v@K(K(K(K(K(S(g1),1),2),2),0),1) k6.v@K(K(K(K(K(S(g1),1),2),2),0),2) k6.v@K(K(K(K(K(S(g1),1),2),2),1),0) k6.v@K(K(K(K(K(S(g1),1),2),2),1),1) k6.v@K(K(K(K(K(S(g1),1),2),2),1),2) k6.v@K(K(K(K(K(S(g1),1),2),2),2),0) k6.v@K(K(K(K(K(S(g1),1),2),2),2),1) k6.v@K(K(K(K(K(S(g1),1),2),2),2),2) k4.v@K(K(S(g1),1),3) k6.v@K(K(K(K(S(g1),1),3),0),0) k6.v@K(K(K(K(S(g1),1),3),0),1) k6.v@K(K(K(K(S(g1),1),3),0),2) k6.v@K(K(K(K(S(g1),1),3),1),0) k6.v@K(K(K(K(S(g1),1),3),1),1) k6.v@K(K(K(K(S(g1),1),3),1),2) k6.v@K(K(K(K(S(g1),1),3),2),0) k6.v@K(K(K(K(S(g1),1),3),2),1) k6.v@K(K(K(K(S(g1),1),3),2),2) k6.v@K(K(K(S(g1),1),4),0) k6.v@K(K(K(S(g1),1),4),1) k6.v@K(K(K(S(g1),1),4),2) k4.v@K(K(S(g1),1),5) k6.v@K(K(K(K(S(g1),1),5),0),0) k6.v@K(K(K(K(S(g1),1),5),0),1) k6.v@K(K(K(K(S(g1),1),5),0),2) k6.v@K(K(K(K(S(g1),1),5),1),0) k6.v@K(K(K(K(S(g1),1),5),1),1) k6.v@K(K(K(K(S(g1),1),5),1),2) k6.v@K(K(K(K(S(g1),1),5),2),0) k6.v@K(K(K(K(S(g1),1),5),2),1) k6.v@K(K(K(K(S(g1),1),5),2),2) k3.v@K(K(S(g1),1),6) k4.v@K(K(K(S(g1),1),6),0) k6.v@K(K(K(K(K(S(g1),1),6),0),0),0) k6.v@K(K(K(K(K(S(g1),1),6),0),0),1) k6.v@K(K(K(K(K(S(g1),1),6),0),0),2) k6.v@K(K(K(K(K(S(g1),1),6),0),1),0) k6.v@K(K(K(K(K(S(g1),1),6),0),1),1) k6.v@K(K(K(K(K(S(g1),1),6),0),1),2) k6.v@K(K(K(K(K(S(g1),1),6),0),2),0) k6.v@K(K(K(K(K(S(g1),1),6),0),2),1) k6.v@K(K(K(K(K(S(g1),1),6),0),2),2) k4.v@K(K(K(S(g1),1),6),1) k6.v@K(K(K(K(K(S(g1),1),6),1),0),0) k6.v@K(K(K(K(K(S(g1),1),6),1),0),1) k6.v@K(K(K(K(K(S(g1),1),6),1),0),2) k6.v@K(K(K(K(K(S(g1),1),6),1),1),0) k6.v@K(K(K(K(K(S(g1),1),6),1),1),1) k6.v@K(K(K(K(K(S(g1),1),6),1),1),2) k6.v@K(K(K(K(K(S(g1),1),6),1),2),0) k6.v@K(K(K(K(K(S(g1),1),6),1),2),1) k6.v@K(K(K(K(K(S(g1),1),6),1),2),2) k4.v@K(K(K(S(g1),1),6),2) k6.v@K(K(K(K(K(S(g1),1),6),2),0),0) k6.v@K(K(K(K(K(S(g1),1),6),2),0),1) k6.v@K(K(K(K(K(S(g1),1),6),2),0),2) k6.v@K(K(K(K(K(S(g1),1),6),2),1),0) k6.v@K(K(K(K(K(S(g1),1),6),2),1),1) k6.v@K(K(K(K(K(S(g1),1),6),2),1),2) k6.v@K(K(K(K(K(S(g1),1),6),2),2),0) k6.v@K(K(K(K(K(S(g1),1),6),2),2),1) k6.v@K(K(K(K(K(S(g1),1),6),2),2),2) k6.v@K(K(K(S(g1),1),7),0) k6.v@K(K(K(S(g1),1),7),1) k6.v@K(K(K(S(g1),1),7),2) k4.v@K(K(S(g1),1),8) k6.v@K(K(K(K(S(g1),1),8),0),0) k6.v@K(K(K(K(S(g1),1),8),0),1) k6.v@K(K(K(K(S(g1),1),8),0),2) k6.v@K(K(K(K(S(g1),1),8),1),0) k6.v@K(K(K(K(S(g1),1),8),1),1) k6.v@K(K(K(K(S(g1),1),8),1),2) k6.v@K(K(K(K(S(g1),1),8),2),0) k6.v@K(K(K(K(S(g1),1),8),2),1) k6.v@K(K(K(K(S(g1),1),8),2),2) k6.v@K(K(K(S(g1),1),9),0) k6.v@K(K(K(S(g1),1),9),1) k6.v@K(K(K(S(g1),1),9),2) k4.v@K(K(S(g1),1),10) k6.v@K(K(K(K(S(g1),1),10),0),0) k6.v@K(K(K(K(S(g1),1),10),0),1) k6.v@K(K(K(K(S(g1),1),10),0),2) k6.v@K(K(K(K(S(g1),1),10),1),0) k6.v@K(K(K(K(S(g1),1),10),1),1) k6.v@K(K(K(K(S(g1),1),10),1),2) k6.v@K(K(K(K(S(g1),1),10),2),0) k6.v@K(K(K(K(S(g1),1),10),2),1) k6.v@K(K(K(K(S(g1),1),10),2),2) k3.v@K(S(g1),2) k4.v@K(K(S(g1),2),0) k6.v@K(K(K(K(S(g1),2),0),0),0) k6.v@K(K(K(K(S(g1),2),0),0),1) k6.v@K(K(K(K(S(g1),2),0),0),2) k6.v@K(K(K(K(S(g1),2),0),1),0) k6.v@K(K(K(K(S(g1),2),0),1),1) k6.v@K(K(K(K(S(g1),2),0),1),2) k6.v@K(K(K(K(S(g1),2),0),2),0) k6.v@K(K(K(K(S(g1),2),0),2),1) k6.v@K(K(K(K(S(g1),2),0),2),2) k4.v@K(K(S(g1),2),1) k6.v@K(K(K(K(S(g1),2),1),0),0) k6.v@K(K(K(K(S(g1),2),1),0),1) k6.v@K(K(K(K(S(g1),2),1),0),2) k6.v@K(K(K(K(S(g1),2),1),1),0) k6.v@K(K(K(K(S(g1),2),1),1),1) k6.v@K(K(K(K(S(g1),2),1),1),2) k6.v@K(K(K(K(S(g1),2),1),2),0) k6.v@K(K(K(K(S(g1),2),1),2),1) k6.v@K(K(K(K(S(g1),2),1),2),2) k4.v@K(K(S(g1),2),2) k6.v@K(K(K(K(S(g1),2),2),0),0) k6.v@K(K(K(K(S(g1),2),2),0),1) k6.v@K(K(K(K(S(g1),2),2),0),2) k6.v@K(K(K(K(S(g1),2),2),1),0) k6.v@K(K(K(K(S(g1),2),2),1),1) k6.v@K(K(K(K(S(g1),2),2),1),2) k6.v@K(K(K(K(S(g1),2),2),2),0) k6.v@K(K(K(K(S(g1),2),2),2),1) k6.v@K(K(K(K(S(g1),2),2),2),2) k3.v@K(S(g1),3) k4.v@K(K(S(g1),3),0) k6.v@K(K(K(K(S(g1),3),0),0),0) k6.v@K(K(K(K(S(g1),3),0),0),1) k6.v@K(K(K(K(S(g1),3),0),0),2) k6.v@K(K(K(K(S(g1),3),0),1),0) k6.v@K(K(K(K(S(g1),3),0),1),1) k6.v@K(K(K(K(S(g1),3),0),1),2) k6.v@K(K(K(K(S(g1),3),0),2),0) k6.v@K(K(K(K(S(g1),3),0),2),1) k6.v@K(K(K(K(S(g1),3),0),2),2) k4.v@K(K(S(g1),3),1) k6.v@K(K(K(K(S(g1),3),1),0),0) k6.v@K(K(K(K(S(g1),3),1),0),1) k6.v@K(K(K(K(S(g1),3),1),0),2) k6.v@K(K(K(K(S(g1),3),1),1),0) k6.v@K(K(K(K(S(g1),3),1),1),1) k6.v@K(K(K(K(S(g1),3),1),1),2) k6.v@K(K(K(K(S(g1),3),1),2),0) k6.v@K(K(K(K(S(g1),3),1),2),1) k6.v@K(K(K(K(S(g1),3),1),2),2) k4.v@K(K(S(g1),3),2) k6.v@K(K(K(K(S(g1),3),2),0),0) k6.v@K(K(K(K(S(g1),3),2),0),1) k6.v@K(K(K(K(S(g1),3),2),0),2) k6.v@K(K(K(K(S(g1),3),2),1),0) k6.v@K(K(K(K(S(g1),3),2),1),1) k6.v@K(K(K(K(S(g1),3),2),1),2) k6.v@K(K(K(K(S(g1),3),2),2),0) k6.v@K(K(K(K(S(g1),3),2),2),1) k6.v@K(K(K(K(S(g1),3),2),2),2) k2.v@K(S(g1),4) k4.v@K(K(S(g1),4),0) k6.v@K(K(K(K(S(g1),4),0),0),0) k6.v@K(K(K(K(S(g1),4),0),0),1) k6.v@K(K(K(K(S(g1),4),0),0),2) k6.v@K(K(K(K(S(g1),4),0),1),0) k6.v@K(K(K(K(S(g1),4),0),1),1) k6.v@K(K(K(K(S(g1),4),0),1),2) k6.v@K(K(K(K(S(g1),4),0),2),0) k6.v@K(K(K(K(S(g1),4),0),2),1) k6.v@K(K(K(K(S(g1),4),0),2),2) k3.v@K(K(S(g1),4),1) k4.v@K(K(K(S(g1),4),1),0) k6.v@K(K(K(K(K(S(g1),4),1),0),0),0) k6.v@K(K(K(K(K(S(g1),4),1),0),0),1) k6.v@K(K(K(K(K(S(g1),4),1),0),0),2) k6.v@K(K(K(K(K(S(g1),4),1),0),1),0) k6.v@K(K(K(K(K(S(g1),4),1),0),1),1) k6.v@K(K(K(K(K(S(g1),4),1),0),1),2) k6.v@K(K(K(K(K(S(g1),4),1),0),2),0) k6.v@K(K(K(K(K(S(g1),4),1),0),2),1) k6.v@K(K(K(K(K(S(g1),4),1),0),2),2) k4.v@K(K(K(S(g1),4),1),1) k6.v@K(K(K(K(K(S(g1),4),1),1),0),0) k6.v@K(K(K(K(K(S(g1),4),1),1),0),1) k6.v@K(K(K(K(K(S(g1),4),1),1),0),2) k6.v@K(K(K(K(K(S(g1),4),1),1),1),0) k6.v@K(K(K(K(K(S(g1),4),1),1),1),1) k6.v@K(K(K(K(K(S(g1),4),1),1),1),2) k6.v@K(K(K(K(K(S(g1),4),1),1),2),0) k6.v@K(K(K(K(K(S(g1),4),1),1),2),1) k6.v@K(K(K(K(K(S(g1),4),1),1),2),2) k4.v@K(K(K(S(g1),4),1),2) k6.v@K(K(K(K(K(S(g1),4),1),2),0),0) k6.v@K(K(K(K(K(S(g1),4),1),2),0),1) k6.v@K(K(K(K(K(S(g1),4),1),2),0),2) k6.v@K(K(K(K(K(S(g1),4),1),2),1),0) k6.v@K(K(K(K(K(S(g1),4),1),2),1),1) k6.v@K(K(K(K(K(S(g1),4),1),2),1),2) k6.v@K(K(K(K(K(S(g1),4),1),2),2),0) k6.v@K(K(K(K(K(S(g1),4),1),2),2),1) k6.v@K(K(K(K(K(S(g1),4),1),2),2),2) k3.v@K(K(S(g1),4),2) k4.v@K(K(K(S(g1),4),2),0) k6.v@K(K(K(K(K(S(g1),4),2),0),0),0) k6.v@K(K(K(K(K(S(g1),4),2),0),0),1) k6.v@K(K(K(K(K(S(g1),4),2),0),0),2) k6.v@K(K(K(K(K(S(g1),4),2),0),1),0) k6.v@K(K(K(K(K(S(g1),4),2),0),1),1) k6.v@K(K(K(K(K(S(g1),4),2),0),1),2) k6.v@K(K(K(K(K(S(g1),4),2),0),2),0) k6.v@K(K(K(K(K(S(g1),4),2),0),2),1) k6.v@K(K(K(K(K(S(g1),4),2),0),2),2) k4.v@K(K(K(S(g1),4),2),1) k6.v@K(K(K(K(K(S(g1),4),2),1),0),0) k6.v@K(K(K(K(K(S(g1),4),2),1),0),1) k6.v@K(K(K(K(K(S(g1),4),2),1),0),2) k6.v@K(K(K(K(K(S(g1),4),2),1),1),0) k6.v@K(K(K(K(K(S(g1),4),2),1),1),1) k6.v@K(K(K(K(K(S(g1),4),2),1),1),2) k6.v@K(K(K(K(K(S(g1),4),2),1),2),0) k6.v@K(K(K(K(K(S(g1),4),2),1),2),1) k6.v@K(K(K(K(K(S(g1),4),2),1),2),2) k4.v@K(K(K(S(g1),4),2),2) k6.v@K(K(K(K(K(S(g1),4),2),2),0),0) k6.v@K(K(K(K(K(S(g1),4),2),2),0),1) k6.v@K(K(K(K(K(S(g1),4),2),2),0),2) k6.v@K(K(K(K(K(S(g1),4),2),2),1),0) k6.v@K(K(K(K(K(S(g1),4),2),2),1),1) k6.v@K(K(K(K(K(S(g1),4),2),2),1),2) k6.v@K(K(K(K(K(S(g1),4),2),2),2),0) k6.v@K(K(K(K(K(S(g1),4),2),2),2),1) k6.v@K(K(K(K(K(S(g1),4),2),2),2),2) k4.v@K(K(S(g1),4),3) k6.v@K(K(K(K(S(g1),4),3),0),0) k6.v@K(K(K(K(S(g1),4),3),0),1) k6.v@K(K(K(K(S(g1),4),3),0),2) k6.v@K(K(K(K(S(g1),4),3),1),0) k6.v@K(K(K(K(S(g1),4),3),1),1) k6.v@K(K(K(K(S(g1),4),3),1),2) k6.v@K(K(K(K(S(g1),4),3),2),0) k6.v@K(K(K(K(S(g1),4),3),2),1) k6.v@K(K(K(K(S(g1),4),3),2),2) k6.v@K(K(K(S(g1),4),4),0) k6.v@K(K(K(S(g1),4),4),1) k6.v@K(K(K(S(g1),4),4),2) k4.v@K(K(S(g1),4),5) k6.v@K(K(K(K(S(g1),4),5),0),0) k6.v@K(K(K(K(S(g1),4),5),0),1) k6.v@K(K(K(K(S(g1),4),5),0),2) k6.v@K(K(K(K(S(g1),4),5),1),0) k6.v@K(K(K(K(S(g1),4),5),1),1) k6.v@K(K(K(K(S(g1),4),5),1),2) k6.v@K(K(K(K(S(g1),4),5),2),0) k6.v@K(K(K(K(S(g1),4),5),2),1) k6.v@K(K(K(K(S(g1),4),5),2),2) k3.v@K(K(S(g1),4),6) k4.v@K(K(K(S(g1),4),6),0) k6.v@K(K(K(K(K(S(g1),4),6),0),0),0) k6.v@K(K(K(K(K(S(g1),4),6),0),0),1) k6.v@K(K(K(K(K(S(g1),4),6),0),0),2) k6.v@K(K(K(K(K(S(g1),4),6),0),1),0) k6.v@K(K(K(K(K(S(g1),4),6),0),1),1) k6.v@K(K(K(K(K(S(g1),4),6),0),1),2) k6.v@K(K(K(K(K(S(g1),4),6),0),2),0) k6.v@K(K(K(K(K(S(g1),4),6),0),2),1) k6.v@K(K(K(K(K(S(g1),4),6),0),2),2) k4.v@K(K(K(S(g1),4),6),1) k6.v@K(K(K(K(K(S(g1),4),6),1),0),0) k6.v@K(K(K(K(K(S(g1),4),6),1),0),1) k6.v@K(K(K(K(K(S(g1),4),6),1),0),2) k6.v@K(K(K(K(K(S(g1),4),6),1),1),0) k6.v@K(K(K(K(K(S(g1),4),6),1),1),1) k6.v@K(K(K(K(K(S(g1),4),6),1),1),2) k6.v@K(K(K(K(K(S(g1),4),6),1),2),0) k6.v@K(K(K(K(K(S(g1),4),6),1),2),1) k6.v@K(K(K(K(K(S(g1),4),6),1),2),2) k4.v@K(K(K(S(g1),4),6),2) k6.v@K(K(K(K(K(S(g1),4),6),2),0),0) k6.v@K(K(K(K(K(S(g1),4),6),2),0),1) k6.v@K(K(K(K(K(S(g1),4),6),2),0),2) k6.v@K(K(K(K(K(S(g1),4),6),2),1),0) k6.v@K(K(K(K(K(S(g1),4),6),2),1),1) k6.v@K(K(K(K(K(S(g1),4),6),2),1),2) k6.v@K(K(K(K(K(S(g1),4),6),2),2),0) k6.v@K(K(K(K(K(S(g1),4),6),2),2),1) k6.v@K(K(K(K(K(S(g1),4),6),2),2),2) k6.v@K(K(K(S(g1),4),7),0) k6.v@K(K(K(S(g1),4),7),1) k6.v@K(K(K(S(g1),4),7),2) k4.v@K(K(S(g1),4),8) k6.v@K(K(K(K(S(g1),4),8),0),0) k6.v@K(K(K(K(S(g1),4),8),0),1) k6.v@K(K(K(K(S(g1),4),8),0),2) k6.v@K(K(K(K(S(g1),4),8),1),0) k6.v@K(K(K(K(S(g1),4),8),1),1) k6.v@K(K(K(K(S(g1),4),8),1),2) k6.v@K(K(K(K(S(g1),4),8),2),0) k6.v@K(K(K(K(S(g1),4),8),2),1) k6.v@K(K(K(K(S(g1),4),8),2),2) k6.v@K(K(K(S(g1),4),9),0) k6.v@K(K(K(S(g1),4),9),1) k6.v@K(K(K(S(g1),4),9),2) k4.v@K(K(S(g1),4),10) k6.v@K(K(K(K(S(g1),4),10),0),0) k6.v@K(K(K(K(S(g1),4),10),0),1) k6.v@K(K(K(K(S(g1),4),10),0),2) k6.v@K(K(K(K(S(g1),4),10),1),0) k6.v@K(K(K(K(S(g1),4),10),1),1) k6.v@K(K(K(K(S(g1),4),10),1),2) k6.v@K(K(K(K(S(g1),4),10),2),0) k6.v@K(K(K(K(S(g1),4),10),2),1) k6.v@K(K(K(K(S(g1),4),10),2),2) k2.v@K(S(g1),5) k4.v@K(K(S(g1),5),0) k6.v@K(K(K(K(S(g1),5),0),0),0) k6.v@K(K(K(K(S(g1),5),0),0),1) k6.v@K(K(K(K(S(g1),5),0),0),2) k6.v@K(K(K(K(S(g1),5),0),1),0) k6.v@K(K(K(K(S(g1),5),0),1),1) k6.v@K(K(K(K(S(g1),5),0),1),2) k6.v@K(K(K(K(S(g1),5),0),2),0) k6.v@K(K(K(K(S(g1),5),0),2),1) k6.v@K(K(K(K(S(g1),5),0),2),2) k3.v@K(K(S(g1),5),1) k4.v@K(K(K(S(g1),5),1),0) k6.v@K(K(K(K(K(S(g1),5),1),0),0),0) k6.v@K(K(K(K(K(S(g1),5),1),0),0),1) k6.v@K(K(K(K(K(S(g1),5),1),0),0),2) k6.v@K(K(K(K(K(S(g1),5),1),0),1),0) k6.v@K(K(K(K(K(S(g1),5),1),0),1),1) k6.v@K(K(K(K(K(S(g1),5),1),0),1),2) k6.v@K(K(K(K(K(S(g1),5),1),0),2),0) k6.v@K(K(K(K(K(S(g1),5),1),0),2),1) k6.v@K(K(K(K(K(S(g1),5),1),0),2),2) k4.v@K(K(K(S(g1),5),1),1) k6.v@K(K(K(K(K(S(g1),5),1),1),0),0) k6.v@K(K(K(K(K(S(g1),5),1),1),0),1) k6.v@K(K(K(K(K(S(g1),5),1),1),0),2) k6.v@K(K(K(K(K(S(g1),5),1),1),1),0) k6.v@K(K(K(K(K(S(g1),5),1),1),1),1) k6.v@K(K(K(K(K(S(g1),5),1),1),1),2) k6.v@K(K(K(K(K(S(g1),5),1),1),2),0) k6.v@K(K(K(K(K(S(g1),5),1),1),2),1) k6.v@K(K(K(K(K(S(g1),5),1),1),2),2) k4.v@K(K(K(S(g1),5),1),2) k6.v@K(K(K(K(K(S(g1),5),1),2),0),0) k6.v@K(K(K(K(K(S(g1),5),1),2),0),1) k6.v@K(K(K(K(K(S(g1),5),1),2),0),2) k6.v@K(K(K(K(K(S(g1),5),1),2),1),0) k6.v@K(K(K(K(K(S(g1),5),1),2),1),1) k6.v@K(K(K(K(K(S(g1),5),1),2),1),2) k6.v@K(K(K(K(K(S(g1),5),1),2),2),0) k6.v@K(K(K(K(K(S(g1),5),1),2),2),1) k6.v@K(K(K(K(K(S(g1),5),1),2),2),2) k3.v@K(K(S(g1),5),2) k4.v@K(K(K(S(g1),5),2),0) k6.v@K(K(K(K(K(S(g1),5),2),0),0),0) k6.v@K(K(K(K(K(S(g1),5),2),0),0),1) k6.v@K(K(K(K(K(S(g1),5),2),0),0),2) k6.v@K(K(K(K(K(S(g1),5),2),0),1),0) k6.v@K(K(K(K(K(S(g1),5),2),0),1),1) k6.v@K(K(K(K(K(S(g1),5),2),0),1),2) k6.v@K(K(K(K(K(S(g1),5),2),0),2),0) k6.v@K(K(K(K(K(S(g1),5),2),0),2),1) k6.v@K(K(K(K(K(S(g1),5),2),0),2),2) k4.v@K(K(K(S(g1),5),2),1) k6.v@K(K(K(K(K(S(g1),5),2),1),0),0) k6.v@K(K(K(K(K(S(g1),5),2),1),0),1) k6.v@K(K(K(K(K(S(g1),5),2),1),0),2) k6.v@K(K(K(K(K(S(g1),5),2),1),1),0) k6.v@K(K(K(K(K(S(g1),5),2),1),1),1) k6.v@K(K(K(K(K(S(g1),5),2),1),1),2) k6.v@K(K(K(K(K(S(g1),5),2),1),2),0) k6.v@K(K(K(K(K(S(g1),5),2),1),2),1) k6.v@K(K(K(K(K(S(g1),5),2),1),2),2) k4.v@K(K(K(S(g1),5),2),2) k6.v@K(K(K(K(K(S(g1),5),2),2),0),0) k6.v@K(K(K(K(K(S(g1),5),2),2),0),1) k6.v@K(K(K(K(K(S(g1),5),2),2),0),2) k6.v@K(K(K(K(K(S(g1),5),2),2),1),0) k6.v@K(K(K(K(K(S(g1),5),2),2),1),1) k6.v@K(K(K(K(K(S(g1),5),2),2),1),2) k6.v@K(K(K(K(K(S(g1),5),2),2),2),0) k6.v@K(K(K(K(K(S(g1),5),2),2),2),1) k6.v@K(K(K(K(K(S(g1),5),2),2),2),2) k4.v@K(K(S(g1),5),3) k6.v@K(K(K(K(S(g1),5),3),0),0) k6.v@K(K(K(K(S(g1),5),3),0),1) k6.v@K(K(K(K(S(g1),5),3),0),2) k6.v@K(K(K(K(S(g1),5),3),1),0) k6.v@K(K(K(K(S(g1),5),3),1),1) k6.v@K(K(K(K(S(g1),5),3),1),2) k6.v@K(K(K(K(S(g1),5),3),2),0) k6.v@K(K(K(K(S(g1),5),3),2),1) k6.v@K(K(K(K(S(g1),5),3),2),2) k6.v@K(K(K(S(g1),5),4),0) k6.v@K(K(K(S(g1),5),4),1) k6.v@K(K(K(S(g1),5),4),2) k4.v@K(K(S(g1),5),5) k6.v@K(K(K(K(S(g1),5),5),0),0) k6.v@K(K(K(K(S(g1),5),5),0),1) k6.v@K(K(K(K(S(g1),5),5),0),2) k6.v@K(K(K(K(S(g1),5),5),1),0) k6.v@K(K(K(K(S(g1),5),5),1),1) k6.v@K(K(K(K(S(g1),5),5),1),2) k6.v@K(K(K(K(S(g1),5),5),2),0) k6.v@K(K(K(K(S(g1),5),5),2),1) k6.v@K(K(K(K(S(g1),5),5),2),2) k3.v@K(K(S(g1),5),6) k4.v@K(K(K(S(g1),5),6),0) k6.v@K(K(K(K(K(S(g1),5),6),0),0),0) k6.v@K(K(K(K(K(S(g1),5),6),0),0),1) k6.v@K(K(K(K(K(S(g1),5),6),0),0),2) k6.v@K(K(K(K(K(S(g1),5),6),0),1),0) k6.v@K(K(K(K(K(S(g1),5),6),0),1),1) k6.v@K(K(K(K(K(S(g1),5),6),0),1),2) k6.v@K(K(K(K(K(S(g1),5),6),0),2),0) k6.v@K(K(K(K(K(S(g1),5),6),0),2),1) k6.v@K(K(K(K(K(S(g1),5),6),0),2),2) k4.v@K(K(K(S(g1),5),6),1) k6.v@K(K(K(K(K(S(g1),5),6),1),0),0) k6.v@K(K(K(K(K(S(g1),5),6),1),0),1) k6.v@K(K(K(K(K(S(g1),5),6),1),0),2) k6.v@K(K(K(K(K(S(g1),5),6),1),1),0) k6.v@K(K(K(K(K(S(g1),5),6),1),1),1) k6.v@K(K(K(K(K(S(g1),5),6),1),1),2) k6.v@K(K(K(K(K(S(g1),5),6),1),2),0) k6.v@K(K(K(K(K(S(g1),5),6),1),2),1) k6.v@K(K(K(K(K(S(g1),5),6),1),2),2) k4.v@K(K(K(S(g1),5),6),2) k6.v@K(K(K(K(K(S(g1),5),6),2),0),0) k6.v@K(K(K(K(K(S(g1),5),6),2),0),1) k6.v@K(K(K(K(K(S(g1),5),6),2),0),2) k6.v@K(K(K(K(K(S(g1),5),6),2),1),0) k6.v@K(K(K(K(K(S(g1),5),6),2),1),1) k6.v@K(K(K(K(K(S(g1),5),6),2),1),2) k6.v@K(K(K(K(K(S(g1),5),6),2),2),0) k6.v@K(K(K(K(K(S(g1),5),6),2),2),1) k6.v@K(K(K(K(K(S(g1),5),6),2),2),2) k6.v@K(K(K(S(g1),5),7),0) k6.v@K(K(K(S(g1),5),7),1) k6.v@K(K(K(S(g1),5),7),2) k4.v@K(K(S(g1),5),8) k6.v@K(K(K(K(S(g1),5),8),0),0) k6.v@K(K(K(K(S(g1),5),8),0),1) k6.v@K(K(K(K(S(g1),5),8),0),2) k6.v@K(K(K(K(S(g1),5),8),1),0) k6.v@K(K(K(K(S(g1),5),8),1),1) k6.v@K(K(K(K(S(g1),5),8),1),2) k6.v@K(K(K(K(S(g1),5),8),2),0) k6.v@K(K(K(K(S(g1),5),8),2),1) k6.v@K(K(K(K(S(g1),5),8),2),2) k6.v@K(K(K(S(g1),5),9),0) k6.v@K(K(K(S(g1),5),9),1) k6.v@K(K(K(S(g1),5),9),2) k4.v@K(K(S(g1),5),10) k6.v@K(K(K(K(S(g1),5),10),0),0) k6.v@K(K(K(K(S(g1),5),10),0),1) k6.v@K(K(K(K(S(g1),5),10),0),2) k6.v@K(K(K(K(S(g1),5),10),1),0) k6.v@K(K(K(K(S(g1),5),10),1),1) k6.v@K(K(K(K(S(g1),5),10),1),2) k6.v@K(K(K(K(S(g1),5),10),2),0) k6.v@K(K(K(K(S(g1),5),10),2),1) k6.v@K(K(K(K(S(g1),5),10),2),2)",
    "g1 Reach program.e1@S(program) program.e3@S(program)",
    "k1 Reach program.e1@S(program) program.e3@S(program) k6.w@A(h0)",
    "k2 Reach program.e1@S(program) program.e3@S(program) k2.v@L0",
    "k2 Gate program.e1@S(program) program.e3@S(program) k2.v@L0",
    "k2 Reach program.e1@S(program) program.e3@S(program) k2.v@L0",
    "k2 Reach program.e1@S(program) program.e3@S(program)",
    "k2 Reach program.e1@S(program) program.e3@S(program)",
    "k2 Reach program.e1@S(program) program.e3@S(program)",
    "k2 Reach program.e1@S(program) program.e3@S(program)",
    "k2 Reach program.e1@S(program) program.e3@S(program)",
    "k3 Reach program.e1@S(program) program.e3@S(program) k3.v@L0",
    "k3 Reach program.e1@S(program) program.e3@S(program)",
    "k3 Reach program.e1@S(program) program.e3@S(program) k3.v@L0",
    "k3 Reach k3.v@L0 program.e1@S(program) program.e3@S(program)",
    "k3 Reach program.e3@S(program) program.e1@S(program)",
    "k4 Reach program.e1@S(program) program.e3@S(program) k4.v@L0",
    "k5 Reach program.e1@S(program) program.e3@S(program)",
    "k5 Reach program.e1@S(program)",
    "k6 Reach k6.v@L0 program.e1@S(program) program.e3@S(program)",
  ],
};
