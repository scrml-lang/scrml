// analyze-graph-walk-s485.test.js — lane s485-analyze-ab-land: two graph walks in analyze.scrml no longer go once
// per path (g-boot-analyze-dense-mount-dag-slow-s484; the analyze half of g-boot-shared-graph-walk-residue-s480
// item 5). Both changes are exact — the output is main's, byte for byte (see the comments at the code).
//
// A — selfMountPass (E-DECL-RENDER-CYCLE-USE). Main ran mountCycle, a BFS of PATHS, from every hop of every
// declaration: in a dense DAG (ukd: x_i uses every x_j, j > i) that is ~n^2 searches that find nothing, each
// O(n·E). A1 runs the search only on a hop that closes a cycle (mountsBack: the fixed point's `reach` already
// holds the closure of exactly the edges the search reads); A2 reads each cycle off one BFS tree per source
// declaration (mountGraph / mountTree / treeCycle) — the same path mountCycle returned.
// B — validatorPass (gatesIn / formsIn). elemBound / elemCarries expanded a use's or a Star's declaration once
// per PATH (only the path `seen` cut the walk): a fan k^depth, a dense group ~n!. A `done` set, threaded through
// one root walk, expands each declaration at most once (BoundOut / CarryOut).
//
// The pins are main's answers (computed on main c9075de2d, before this change) and kill these mutants of the
// change (each checked by mutation, S485):
//   M1 — one `done` shared by gatesIn's two root walks (the `all` walk's then the validated one's): the
//        gated-values list loses the names of the declarations the first walk expanded (fail open: a form
//        with validators is no longer gated on them). Killed by `gate1`.
//   M3 — a slot-content walk (slotBound) counted as its owner's expansion (the owner marked done): a later use of
//        the owner in the same root walk is skipped and its names are lost. Killed by `slot1`.
//   M5 — mountTree scanning a node's hops in reverse: on a tie a different shortest cycle is named. Killed by
//        `diamond`.
//   M6 — the A1 gate without the reach closure (only a direct self-use passes): every longer cycle is dropped
//        (fail open). Killed by `ukc4`.
//   Md — the A1 gate reading the FIRST fixed-point round's `reach` (the stale-reach hazard the
//        `FAILS OPEN IF REORDERED` comment warns of): a hop that closes a cycle only through branch reach found
//        in a later round is dropped (fail open). Killed by `late4` (S485 r1).
//   M3' — a slot-content walk counting the slot's OWN declaration (`cx.slot`) done: a later use of it inside its
//        own form, in the same root walk, is skipped and its bound names are lost (fail open). Killed by
//        `slot2` (S485 r1).
// The timing guards hold the four shapes of the two gaps under a fixed anchor the changed walks barely touch.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2 } from "./harness.js";
import { frontEnd } from "../slice-m2/lowered.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);

// ---- generators (the s485-analyze-profile probes) ------------------------------------------------
// ukd n: x_i has three lets and renders an input bound to @e, then <x_j/> for every j > i (a dense DAG)
function ukd(n) {
  let s = "<program>\n    let <e:string=\"\" req/>\n";
  for (let i = 1; i <= n; i++) {
    let uses = "";
    for (let j = i + 1; j <= n; j++) uses += `<x${j}/>`;
    s += `    <x${i} t:string="c">\n        let <a:int=0/>\n        let <b:string="b"/>\n        let <c:bool=false/>\n    </>\n    renders <span><input bind:value=@e/>${uses}</span>\n`;
  }
  return s + "    <main><x1/><p>${@e}</p></main>\n</program>\n";
}
// ukc n: ukd plus one unconditional back-edge x_n -> x_1 — all n one cycle group, refused at every hop
function ukc(n) {
  const head = `<x${n} t:string="c">\n        let <a:int=0/>\n        let <b:string="b"/>\n        let <c:bool=false/>\n    </>\n    renders <span><input bind:value=@e/>`;
  return ukd(n).replace(head, head + "<x1/>");
}
const FORM = (site) => `    function save() { @calls = @calls + 1; }
    <main>
        <form onsubmit=save()>${site}<button type="submit">go</button></form>
        <p class="calls">\${@calls}\${@e}</p>
    </main>
</program>
`;
// sfan n k: a `single` g renders <c1/>, cI mounts cI+1 k times, n deep; `<*g/>` inside a <form>
function sfan(n, k) {
  let s = `<program>\n    let <calls:int=0/>\n    let <e:string="" req/>\n    <g note:string="n" single>\n        let <w:string="" req/>\n    </>\n    renders <div><c1/></div>\n`;
  for (let i = 1; i <= n; i++) {
    const kids = i < n ? Array.from({ length: k }, () => `<c${i + 1}/>`).join("") : "<u>t</u>";
    s += `    <c${i} t:string="c">\n        let <v:string="" req/>\n    </>\n    renders <span>${kids}</span>\n`;
  }
  return s + FORM("<*g/>");
}
// gknf n: n declarations, each using all n under if= and binding its own @eI, the group used inside a <form>
function gknf(n) {
  let s = "<program>\n    let <calls:int=0/>\n    let <e:string=\"\"/>\n";
  for (let i = 1; i <= n; i++) s += `    let <e${i}:string="" req/>\n`;
  for (let i = 1; i <= n; i++) {
    const uses = Array.from({ length: n }, (_, j) => `<i if=o><k${((i + j) % n) + 1}/></i>`);
    uses.splice(i % n, 0, `<input bind:value=@e${i}/>`);
    s += `    <k${i} note:string="n">\n        let <o:bool=false/>\n    </>\n    renders <span>${uses.join("")}</span>\n`;
  }
  return s + FORM("<k2/><k1/>");
}

// ---- pins -----------------------------------------------------------------------------------------
// gate1: a form whose only content is a use; the use's render binds a validated value, a validated field
// of the declaration and an unvalidated value (gated on the first two).
const GATE1 = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string=""/>
    <k t:string="c">
        let <v:string="" req/>
    </>
    renders <span><input bind:value=@e1/><input bind:value=@k.v/><input bind:value=@e2/></span>
    function save() { @calls = @calls + 1; }
    <main>
        <form onsubmit=save()><k/><button type="submit">go</button></form>
        <p>\${@calls}\${@e1}\${@e2}</p>
    </main>
</program>
`;
// slot1: w's form shows its <slot/> (o's use of w gives it e2), then o itself under if=; the root walk of
// w's form walks o's slot content first and expands o after — both names are in the list.
const SLOT1 = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    function save() { @calls = @calls + 1; }
    <w t:string="c">
        let <f:bool=false/>
    </>
    renders <div><form onsubmit=save()><slot/><i if=f><o/></i><button type="submit">go</button></form></div>
    <o t:string="c">
    </>
    renders <span><input bind:value=@e1/><w><input bind:value=@e2/></w></span>
    <main>
        <o/>
        <p>\${@calls}\${@e1}\${@e2}</p>
    </main>
</program>
`;
// ukc4: every hop of x1..x4 is on a cycle; the path part of each message (main's: hop order, first discovery)
const UKC4_PATHS = [
  "this `<x2>` mounts `<x1>` again inside `<x1>`'s own render: `<x1>`'s render mounts `<x2>` (app.scrml:8:41); `<x2>`'s render mounts `<x4>` (app.scrml:14:46); `<x4>`'s render mounts `<x1>` (app.scrml:26:41)",
  "this `<x3>` mounts `<x1>` again inside `<x1>`'s own render: `<x1>`'s render mounts `<x3>` (app.scrml:8:46); `<x3>`'s render mounts `<x4>` (app.scrml:20:41); `<x4>`'s render mounts `<x1>` (app.scrml:26:41)",
  "this `<x4>` mounts `<x1>` again inside `<x1>`'s own render: `<x1>`'s render mounts `<x4>` (app.scrml:8:51); `<x4>`'s render mounts `<x1>` (app.scrml:26:41)",
  "this `<x3>` mounts `<x2>` again inside `<x2>`'s own render: `<x2>`'s render mounts `<x3>` (app.scrml:14:41); `<x3>`'s render mounts `<x4>` (app.scrml:20:41); `<x4>`'s render mounts `<x1>` (app.scrml:26:41); `<x1>`'s render mounts `<x2>` (app.scrml:8:41)",
  "this `<x4>` mounts `<x2>` again inside `<x2>`'s own render: `<x2>`'s render mounts `<x4>` (app.scrml:14:46); `<x4>`'s render mounts `<x1>` (app.scrml:26:41); `<x1>`'s render mounts `<x2>` (app.scrml:8:41)",
  "this `<x4>` mounts `<x3>` again inside `<x3>`'s own render: `<x3>`'s render mounts `<x4>` (app.scrml:20:41); `<x4>`'s render mounts `<x1>` (app.scrml:26:41); `<x1>`'s render mounts `<x3>` (app.scrml:8:46)",
  "this `<x1>` mounts `<x4>` again inside `<x4>`'s own render: `<x4>`'s render mounts `<x1>` (app.scrml:26:41); `<x1>`'s render mounts `<x4>` (app.scrml:8:51)",
];

// diamond: a -> b, a -> c, b -> d, c -> d, d -> a. From d's hop to a the two shortest ways back to d tie
// (through b, through c); main named the first in hop order (b).
const DIAMOND = `<program>
    <a t:string="c">
    </>
    renders <span><b/><c/></span>
    <b t:string="c">
    </>
    renders <span><d/></span>
    <c t:string="c">
    </>
    renders <span><d/></span>
    <d t:string="c">
    </>
    renders <span><a/></span>
    <main><a/></main>
</program>
`;
const DIAMOND_PATHS = [
  "this `<b>` mounts `<a>` again inside `<a>`'s own render: `<a>`'s render mounts `<b>` (app.scrml:4:19); `<b>`'s render mounts `<d>` (app.scrml:7:19); `<d>`'s render mounts `<a>` (app.scrml:13:19)",
  "this `<c>` mounts `<a>` again inside `<a>`'s own render: `<a>`'s render mounts `<c>` (app.scrml:4:23); `<c>`'s render mounts `<d>` (app.scrml:10:19); `<d>`'s render mounts `<a>` (app.scrml:13:19)",
  "this `<d>` mounts `<b>` again inside `<b>`'s own render: `<b>`'s render mounts `<d>` (app.scrml:7:19); `<d>`'s render mounts `<a>` (app.scrml:13:19); `<a>`'s render mounts `<b>` (app.scrml:4:19)",
  "this `<d>` mounts `<c>` again inside `<c>`'s own render: `<c>`'s render mounts `<d>` (app.scrml:10:19); `<d>`'s render mounts `<a>` (app.scrml:13:19); `<a>`'s render mounts `<c>` (app.scrml:4:23)",
  "this `<a>` mounts `<d>` again inside `<d>`'s own render: `<d>`'s render mounts `<a>` (app.scrml:13:19); `<a>`'s render mounts `<b>` (app.scrml:4:19); `<b>`'s render mounts `<d>` (app.scrml:7:19)",
];
// late4: k1 renders <k2/> under if= and <k3/> under else; k2 and k3 each render <k4/>; k4 renders <k1/>. The
// hop k1 -> k4 exists only through branch reach (every branch of k1's if/else mounts k4), which the fixed point
// finds in its second round — so the A1 gate must read the final round's reach. Main's two messages, whole.
const LATE4 = `<program>
    <k1 t:string="c">
        let <o:bool=false/>
    </>
    renders <span><i if=o><k2/></i><b else><k3/></b></span>
    <k2 t:string="c">
    </>
    renders <span><k4/></span>
    <k3 t:string="c">
    </>
    renders <span><k4/></span>
    <k4 t:string="c">
    </>
    renders <span><k1/></span>
    <main><k1/></main>
</program>
`;
const LATE4_BRANCHES = "`<k1>`'s render mounts `<k4>` in every branch of the `if=` chain at app.scrml:5:19 (`<k2>` (app.scrml:5:27), whose render mounts `<k4>` (app.scrml:8:19) in the `if=` branch (app.scrml:5:19); `<k3>` (app.scrml:5:44), whose render mounts `<k4>` (app.scrml:11:19) in the `else` branch (app.scrml:5:36))";
const cycleTail = (d) => ". Every use on the way mounts on every path — it has no `if=` / `else-if=` / `else` on it or around it and stands in no `<each>` row, or every branch around it mounts it (each branch of an `if=` chain ending in `else`, each arm of a `<match>` that covers every variant, each state arm of a field) — and a plain use is a new instance whose render runs at its mount (§66.6.1, §66.7.6), so mounting one `<" + d + ">` mounts another, without end (§66.6.2). Guard the nested use so that some path does not mount it, with something that changes per level: `<" + d + " depth=(depth - 1) if=(depth > 0)/>`, or a `<match>` arm on a value that reaches a leaf";
const LATE4_MESSAGES = [
  "E-DECL-RENDER-CYCLE-USE this `<k2>` (whose render mounts `<k4>` on every path) mounts `<k1>` again inside `<k1>`'s own render: " + LATE4_BRANCHES + "; `<k4>`'s render mounts `<k1>` (app.scrml:14:19)" + cycleTail("k1"),
  "E-DECL-RENDER-CYCLE-USE this `<k1>` mounts `<k4>` again inside `<k4>`'s own render: `<k4>`'s render mounts `<k1>` (app.scrml:14:19); " + LATE4_BRANCHES + cycleTail("k4"),
];

// slot2: w binds e1 outside its form; the form shows <slot/> (main's use of w gives it e2), then a use of w
// itself under if=. The root walk of w's form walks the slot content first, then expands w — e1 must survive.
const SLOT2 = `<program>
    let <calls:int=0/>
    let <e1:string="" req/>
    let <e2:string="" req/>
    function save() { @calls = @calls + 1; }
    <w t:string="c">
        let <f:bool=false/>
    </>
    renders <div><input bind:value=@e1/><form onsubmit=save()><slot/><i if=f><w><b>x</b></w></i><button type="submit">go</button></form></div>
    <main>
        <w><input bind:value=@e2/></w>
        <p>\${@calls}\${@e1}\${@e2}</p>
    </main>
</program>
`;
const cyclePaths = (r) => r.diags.map((d) => d.code + " " + d.message.slice(0, d.message.indexOf(". Every use")));

describe("analyze-graph-walk-s485: the walks give main's answers", () => {
  test("gate1 — a form gated through a use: values e1, k.v (M1: one `done` across gatesIn's two walks loses both)", () => {
    const r = run(GATE1);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(r.typed.tables.gated.map((g) => g.values)).toEqual([["e1", "k.v"]]);
    expect(r.typed.tables.novalidate.length).toBe(1);
  });
  test("slot1 — slot content, then the slot owner's own expansion, in one root walk: values e2, e1 (M3: the owner counted done loses e1)", () => {
    const r = run(SLOT1);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(r.typed.tables.gated.map((g) => g.values)).toEqual([["e2", "e1"]]);
    expect(r.typed.tables.novalidate.length).toBe(1);
  });
  test("ukc4 — one E-DECL-RENDER-CYCLE-USE per hop, each naming main's shortest cycle (M6: no reach closure drops all of them)", () => {
    expect(cyclePaths(run(ukc(4)))).toEqual(UKC4_PATHS.map((p) => "E-DECL-RENDER-CYCLE-USE " + p));
  });
  test("late4 — a cycle hop found only in a later fixed-point round: main's two messages (Md: round 1's reach drops the k1 -> k4 one)", () => {
    const r = run(LATE4);
    expect(r.diags.map((d) => d.code + " " + d.message)).toEqual(LATE4_MESSAGES);
  });
  test("slot2 — the slot's own declaration used again inside its form: values e2, e1 (M3': the slot's declaration counted done loses e1)", () => {
    const r = run(SLOT2);
    expect(r.diags.map((d) => d.code)).toEqual([]);
    expect(r.typed.tables.gated.map((g) => g.values)).toEqual([["e2", "e1"]]);
    expect(r.typed.tables.novalidate.length).toBe(1);
  });
  test("diamond — on a tie the cycle through the first hop in order is named (M5: reversed hop order names the other)", () => {
    expect(cyclePaths(run(DIAMOND))).toEqual(DIAMOND_PATHS.map((p) => "E-DECL-RENDER-CYCLE-USE " + p));
  });
});

// ---- timing ---------------------------------------------------------------------------------------
// wide: n declarations, each used once from <main> with slot content — no cycle, no form: the anchor
// (lower-usekey-s484's anchor shape, analyzed instead of lowered)
function wide(n) {
  let s = "<program>\n";
  for (let i = 0; i < n; i++) s += `<w${i} t:string="c">\n</> renders <div><b>${i}</b><svg><g><slot/></g></svg></div>\n`;
  s += '<main id="o">';
  for (let i = 0; i < n; i++) s += `<w${i}><circle r="1"/></w${i}>`;
  return s + '</main>\n<p id="z">end</p>\n</program>\n';
}

describe("analyze-graph-walk-s485: the walks are not once per path", () => {
  const linked = (src) => {
    const files = [{ path: "app.scrml", src }];
    return [files, mods.link.parseProgram(files, "app.scrml")];
  };
  const analyzeMs = ([files, l]) => {
    const t = performance.now();
    const tp = mods.analyze.analyzeSources(l.files, files, "app.scrml", "", "", l.nextId);
    return [performance.now() - t, [...new Set(tp.diags.map((d) => d.code))]];
  };
  // ANCHORED as lower-usekey-s484: the limit is 2.5 × (wide400 analyzed) + 20 ms, each the least of 5
  // interleaved rounds. On main c9075de2d every probe fails it (S485, theRog): ukd200 148 s against a limit of
  // 1.3 s, ukc120 41 s / 1.5 s, sfan22x2 3.8 s / 1.2 s, gkn10f 17.8 s / 1.15 s (failing in ~18 s, S485 r1). With
  // this change each is at most ~1.4 × the anchor (wide400 ~470 ms; ukd200 ~470–670, ukc120 ~230–290,
  // sfan22x2 ~5, gkn10f ~8 ms). A probe twice over the limit on its first run stops the rounds there.
  // The dense group is gkn10f, not gkn12f: analyzeSources is synchronous, so bun's per-test timeout cannot
  // interrupt it and the round-0 break never runs if the first call never returns — on main gkn12f did not
  // finish in 400 s, which would hold a CI shard until the job is cancelled. A regression must fail in bounded
  // time; gkn10f is still ×15 over its limit on main, so the exponential signal stays.
  const PROBES = [
    ["ukd200 (a dense mount DAG, 200 deep)", () => ukd(200), []],
    ["ukc120 (the same, closed into one 120-cycle group)", () => ukc(120), ["E-DECL-RENDER-CYCLE-USE"]],
    ["sfan22x2 (a Star over a fan 22 deep in a form)", () => sfan(22, 2), []],
    ["gkn10f (a dense group of 10 under if= in a form)", () => gknf(10), []],
  ];
  for (const [name, gen, codes] of PROBES) {
    test(`${name}: analyze under 2.5 × (wide400 analyzed) + 20 ms`, () => {
      const anchorIn = linked(wide(400));
      const probeIn = linked(gen());
      let anchor = Infinity, probe = Infinity;
      for (let round = 0; round < 5; round++) {
        anchor = Math.min(anchor, analyzeMs(anchorIn)[0]);
        const [ms, got] = analyzeMs(probeIn);
        expect(got).toEqual(codes);
        probe = Math.min(probe, ms);
        if (round === 0 && probe > 2 * (2.5 * anchor + 20)) break; // twice over at once: no noise saves it
      }
      const limit = 2.5 * anchor + 20;
      expect(probe < limit ? "under" : `${probe.toFixed(0)} ms, limit ${limit.toFixed(0)}`).toBe("under");
    }, 600000);
  }
});
