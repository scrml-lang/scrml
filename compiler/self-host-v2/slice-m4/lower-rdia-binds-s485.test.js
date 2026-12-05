// lower-rdia-binds-s485.test.js — lane s485-lower-rdia-binds (gap g-boot-lower-diamond-ladder-binds-exponential-s485):
// lower.scrml `addFields` no longer tests each field against the keys so far by a string search.
//
// A live diamond ladder whose rungs each bind their own field (rdia: `<*g/>` in a row or a form, g renders
// `<a1/>`, a_i and b_i each bind `@x_i.v`, mount a_{i+1} and b_{i+1} and hold a guarded `<a1/>`) has
// 2^n - 1 live rung instances n deep (g's a1, then two kids per instance per level), and every one's
// field is named in the row's Reach (or the form's Gate): the list is 2^n - 1 fields long however it is
// built. A CPU profile of `lower` on main 09d31a550 at 14 deep (1.8 s, 16383 fields) put 1971 of 2012 ms
// in the last merge, gateList → namedFields → addFields([], list): one `indexOf` over the "|"-joined keys
// so far per field, quadratic in the list (12 / 14 / 16 deep: 99 ms / 1.7 s / 29.5 s, ×17 per 4× more
// fields). The walk that builds the list was already linear in it (the s484 kid memo). addFields now
// sorts the new keys once and finds the old ones by binary search (one field: addOne, a scan): 12 / 14 /
// 16 / 20 deep 9 / 43 / 236 / 4900 ms — the order of the output, whose keys also grow with the depth.
//
// The pins are main's lists: rdia3 / rdiaf3 (the shapes, in a row and in a form), and dups — shared values
// bound on several rungs and around the Star, so lists merged into one another hold keys the other has,
// before and after, and in both orders; rowxs — the topmost merge of a row / form meets a key it already
// holds (it alone kills an addFields that skips the test against `xs`, which a merge above masks in dups,
// and an addOne — the one-field merge — that always adds, or tests only the first field of `xs`; the
// lane's fuzz kills each too). Mutants that survive, equivalent: dropping the test WITHIN `ys`, or its
// tie order, or which equal key the binary search lands on — every `ys` a correct walk hands addFields is
// itself an addFields result (or a one-to-one renaming / filtering of one), so has no repeated key; the
// test stays so that addFields is main's function of its two lists by construction. The timing guard
// holds rdia14 (row) and rdiaf13 (form) under an anchor the merge does not dominate.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEnd } from "../slice-m2/lowered.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);

// Every Reach view and Gate attribute of the lowered Core, one line each (as lower-usekey-s484.test.js).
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

const HEAD = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    let <e3:string="" req/>
    function save() { @calls = @calls + 1; }
`;
const P = (main) => `    <main>${main}<p>\${@calls}\${@e1}\${@e2}\${@e3}</p></main>\n</program>\n`;
const R = (name, body) => `    <${name} t:string="c">\n        let <o:bool=false/>\n        let <v:string="" req/>\n    </>\n    renders <span>${body}</span>\n`;
const G = (body) => `    <g note:string="n" single>\n        let <w:string="" req/>\n    </>\n    renders <div>${body}</div>\n`;
function ladder(n) {
  let s = "";
  for (let i = 1; i <= n; i++) for (const x of ["a", "b"]) {
    const nx = i < n ? `<a${i + 1}/><b${i + 1}/>` : "<u>t</u>";
    s += R(`${x}${i}`, `<input bind:value=@${x}${i}.v/>${nx}<i if=o><a1/></i>`);
  }
  return s;
}
// rdia: the Star in a row (the row's Reach); rdiaf: in a form (the form's Gate)
const rdia = (n) => HEAD + G("<a1/>") + ladder(n) + P(`<each in=(["a"]) as=_r><*g/></each>`);
const rdiaf = (n) => HEAD + G("<a1/>") + ladder(n) + P(`<form onsubmit=save()><*g/><button type="submit">go</button></form>`);
// dups: shared values bound on several rungs and around the Star
const DUPS = HEAD
  + G(`<input bind:value=@e2/><a1/><b1/><input bind:value=@g.w/>`)
  + R("a1", `<input bind:value=@e3/><a2/><b2/><input bind:value=@a1.v/><i if=o><a1/></i>`)
  + R("b1", `<input bind:value=@b1.v/><b2/><a2/><input bind:value=@e1/><i if=o><b1/></i>`)
  + R("a2", `<input bind:value=@e1/><input bind:value=@a2.v/><input bind:value=@e3/><u>t</u>`)
  + R("b2", `<input bind:value=@b2.v/><input bind:value=@e2/><input bind:value=@e1/><i if=o><a1/></i>`)
  + P(`<form onsubmit=save()><input bind:value=@e1/><*g/><button type="submit">go</button></form><each in=(["a"]) as=_r><input bind:value=@e3/><*g/><input bind:value=@e2/></each>`);
// rowxs: two uses side by side in a row and in a form, the second binding a shared value the first does.
// The row's (the form's) list is the topmost merge: no merge from an empty list above it re-dedups, so an
// addFields that skips the test against `xs` names e1 twice here (in dups a merge above masks it).
const ROWXS = HEAD
  + R("p1", `<input bind:value=@e1/><input bind:value=@p1.v/><u>t</u>`)
  + R("p2", `<input bind:value=@e2/><input bind:value=@e1/><u>t</u>`)
  + P(`<each in=(["a"]) as=_r><p1/><p2/></each><form onsubmit=save()><p2/><p1/><button type="submit">go</button></form>`);

// ---- pins -----------------------------------------------------------------------------------------
// Computed on main 09d31a550 (before this change) with `reaches` above.
const RUNGS3 = ["a1 Reach a1.v@L0", "b1 Reach b1.v@L0", "a2 Reach a2.v@L0", "b2 Reach b2.v@L0", "a3 Reach a3.v@L0", "b3 Reach b3.v@L0"];
const LADDER3 = "a1.v@K(S(g),0) a2.v@K(K(S(g),0),0) a3.v@K(K(K(S(g),0),0),0) b3.v@K(K(K(S(g),0),0),1) b2.v@K(K(S(g),0),1) a3.v@K(K(K(S(g),0),1),0) b3.v@K(K(K(S(g),0),1),1)";
const BASE = {
  rdia3: ["program Reach " + LADDER3, ...RUNGS3],
  rdiaf3: ["program Gate " + LADDER3, ...RUNGS3],
  dups: [
    "program Gate program.e1@L0 program.e2@S(program) program.e3@S(program) program.e1@S(program) g.w@S(g) a1.v@K(S(g),0) a2.v@K(K(S(g),0),0) b2.v@K(K(S(g),0),1) b1.v@K(S(g),1) b2.v@K(K(S(g),1),0) a2.v@K(K(S(g),1),1)",
    "program Reach program.e3@L0 program.e2@S(program) program.e3@S(program) program.e1@S(program) g.w@S(g) a1.v@K(S(g),0) a2.v@K(K(S(g),0),0) b2.v@K(K(S(g),0),1) b1.v@K(S(g),1) b2.v@K(K(S(g),1),0) a2.v@K(K(S(g),1),1) program.e2@L0",
    "g Reach program.e2@S(program) program.e3@S(program) program.e1@S(program) g.w@L0",
    "a1 Reach program.e3@S(program) program.e1@S(program) program.e2@S(program) a1.v@L0",
    "b1 Reach b1.v@L0 program.e2@S(program) program.e1@S(program) program.e3@S(program)",
    "a2 Reach program.e1@S(program) a2.v@L0 program.e3@S(program)",
    "b2 Reach b2.v@L0 program.e2@S(program) program.e1@S(program) program.e3@S(program)",
  ],
  rowxs: [
    "program Reach program.e1@S(program) program.e2@S(program)",
    "program Gate program.e2@S(program) program.e1@S(program)",
    "p1 Reach program.e1@S(program) p1.v@L0",
    "p2 Reach program.e2@S(program) program.e1@S(program)",
  ],
};

describe("lower-rdia-binds-s485: addFields' lists are main's", () => {
  const PINS = {
    rdia3: ["rdia3 — a bind-carrying diamond ladder under a Star in a row: every live rung instance, in walk order", rdia(3)],
    rdiaf3: ["rdiaf3 — the same ladder under a Star in a form: the form's Gate", rdiaf(3)],
    dups: ["dups — shared values bound on several rungs and around the Star: each field once, at its first occurrence", DUPS],
    rowxs: ["rowxs — a use whose shared value an earlier use in the same row / form names: dropped (the merge's test against what is already listed)", ROWXS],
  };
  for (const [key, [name, src]] of Object.entries(PINS)) {
    test(name, () => {
      const r = run(src);
      expect(r.diags.map((d) => d.code)).toEqual([]);
      expect(reaches(r.core)).toEqual(BASE[key]);
    });
  }
  test("rdia n deep names 2^n - 1 fields in the row's Reach, each once", () => {
    for (const n of [4, 6, 8]) {
      const fs = run(rdia(n)).core.decls[0].renders[0].data.kids[0].data.row[0].data.fields;
      const keys = fs.map((f) => JSON.stringify(f));
      expect([n, fs.length, new Set(keys).size]).toEqual([n, 2 ** n - 1, 2 ** n - 1]);
    }
  });
});

// ---- timing ---------------------------------------------------------------------------------------
// wide: n declarations, each used once from <main> with slot content — no memo hit, no skip, one-member
// components, short lists: the guard's anchor (as lower-usekey-s484.test.js)
function wide(n) {
  let s = "<program>\n";
  for (let i = 0; i < n; i++) s += `<w${i} t:string="c">\n</> renders <div><b>${i}</b><svg><g><slot/></g></svg></div>\n`;
  s += '<main id="o">';
  for (let i = 0; i < n; i++) s += `<w${i}><circle r="1"/></w${i}>`;
  return s + '</main>\n<p id="z">end</p>\n</program>\n';
}

describe("lower-rdia-binds-s485: merging a bind-carrying diamond ladder's fields is not quadratic in the list", () => {
  const analyzed = (src) => {
    const files = [{ path: "app.scrml", src }];
    const linked = mods.link.parseProgram(files, "app.scrml");
    const tp = mods.analyze.analyzeSources(linked.files, files, "app.scrml", "", "", linked.nextId);
    expect(tp.diags.map((d) => d.code)).toEqual([]);
    return tp;
  };
  const lowerMs = (tps, times, rounds) => {
    const ms = tps.map(() => Infinity);
    for (let round = 0; round < rounds; round++) {
      tps.forEach((tp, i) => {
        const t = performance.now();
        for (let j = 0; j < times[i]; j++) mods.lower.lower(tp);
        ms[i] = Math.min(ms[i], performance.now() - t);
      });
    }
    return ms;
  };
  // ANCHORED as lower-usekey-s484: the limit is 2.5 × (wide800 lowered 3 times) + 20 ms, least of 5
  // interleaved rounds. In-process ms of exactly this measurement — see the PR / known-gaps
  // g-boot-lower-diamond-ladder-binds-exponential-s485 for the table. Main fails in ~20 s (5 rounds of
  // rdia14 ~2.2 s + rdiaf13 ~0.55 s, plus set-up).
  test("rdia14 (16383 fields in a row's Reach) and rdiaf13 (8191 in a form's Gate) `lower` each under 2.5 × (wide800 lowered 3 times) + 20 ms (main: ~9× / ~2× over)", () => {
    const tps = [wide(800), rdia(14), rdiaf(13)].map(analyzed);
    const [anchor, ...probes] = lowerMs(tps, [3, 1, 1], 5);
    const limit = 2.5 * anchor + 20;
    const names = ["rdia14", "rdiaf13"];
    for (let i = 0; i < probes.length; i++) expect([names[i], probes[i] < limit ? "under" : `${probes[i].toFixed(0)} ms, limit ${limit.toFixed(0)}`]).toEqual([names[i], "under"]);
  }, 600000);
});
