// inert-handle-refuse-s485.test.js — lane s485-inert-handle-refuse (g-boot-template-inert-use-handle-s485;
// SPEC §24.6, ruling:user-voice-scrml.md-S485-inert-use-handle-refuse "as= compiler error").
//
// A component use inside an HTML `<template>`'s content is inert (§24.6 item 1): it is never mounted. An `as=`
// handle on it could never name a mounted instance, yet `<template><kq as=h/></template>${@h.q}` compiled and
// showed a value (the handle was typed `kq`, and the printer kept constructing the record for it). It is now a
// compile error, E-DECL-HANDLE-INERT, wherever the use is inside such content in EVERY place it is printed — the
// rule print.scrml inertKids uses (slot content: where its declNsUses / slotNsTable insert it): top level, rows, arms, a declaration's renders (in each context it is printed
// in), slot content (at the used declaration's `<slot/>` sites), nested templates; foreignObject / an
// HTML-encoded `annotation-xml` is HTML; a bound `annotation-xml` `encoding` is judged in both of its contexts.
// A `template` in SVG / MathML is a foreign element (its content is live); a use beside a `<template>`, a use
// without `as=`, and a declaration rendered in HTML and SVG with the `<template>` at its top keep compiling.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { P } from "./template-hole-fixtures-s485.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const CODE = "E-DECL-HANDLE-INERT";
const run = (decls, body) => frontEnd(mods, [{ path: "c.scrml", src: P(decls, body) }]);
// the diagnostics other than the fixture's unread cells (E-DG-002, a warning)
const diags = (decls, body) => run(decls, body).diags.filter((d) => d.code !== "E-DG-002");
const codes = (decls, body) => diags(decls, body).map((d) => d.code);

const KQ = `<kq t:string="c">\n  let <q:int=7/>\n</> renders <i>\${q}</i>`;
// slot holders: the slot live; inside a <template>; passed on into a <template>; a live arm and an inert one
const W = `<w t:string="c">\n</> renders <div><slot/></div>`;
const WT = `<wt t:string="c">\n</> renders <div><template><slot/></template></div>`;
const WP = `<wp t:string="c">\n</> renders <div><w><template><slot/></template></w></div>`;
const WM = `<wm t:string="c">\n</> renders <div><span if=(@c == 0)><slot/></span><span else><template><slot/></template></span></div>`;

describe("refused — an `as=` use inside an HTML <template>'s content", () => {
  const CASES = {
    "top level": [KQ, `<template><kq as=h/></template>`],
    "top level, the handle read": [KQ, `<template><kq as=h/></template><b>\${@h.q}</b>`],
    "nested in an element": [KQ, `<template><div><p><kq as=h/></p></div></template>`],
    "in an `<each>` row": [KQ, `<each in=@xs><template><kq as=h/></template></each>`],
    "in an `if=` arm": [KQ, `<div if=(@c == 0)><template><kq as=h/></template></div>`],
    "an `if=` use inside the content": [KQ, `<template><kq as=h if=(@c == 0)/></template>`],
    "in a `<match>` arm": [KQ, `<match on=@k><A><div><template><kq as=h/></template></div></><B><b>b</b></></match>`],
    "in a `${ for … lift }` row": [KQ, `\${ for (x of @xs) { lift <div><template><kq as=h/></template></div>; } }`],
    "a nested `<template>`": [KQ, `<template><template><kq as=h/></template></template>`],
    "upper-case `<TEMPLATE>`": [KQ, `<TEMPLATE><kq as=h/></TEMPLATE>`],
    "inside SVG foreignObject": [KQ, `<svg><foreignObject><template><kq as=h/></template></foreignObject></svg>`],
    "inside an HTML-encoded annotation-xml": [KQ, `<math><annotation-xml encoding="text/html"><template><kq as=h/></template></annotation-xml></math>`],
    "in slot content inside the <template>": [KQ + "\n" + W, `<template><w><kq as=h/></w></template>`],
    "slot content placed only inside a <template>": [KQ + "\n" + WT, `<wt><kq as=h/></wt>`],
    "slot content passed on into a <template>": [KQ + "\n" + W + "\n" + WP, `<wp><kq as=h/></wp>`],
  };
  for (const [name, [decls, body]] of Object.entries(CASES)) {
    test(name, () => {
      expect(codes(decls, body)).toEqual([CODE]);
    });
  }
  test("in a declaration's renders printed only in HTML", () => {
    const K2 = `<k2 t:string="c">\n</> renders <div><template><kq as=h/></template></div>`;
    expect(codes(KQ + "\n" + K2, `<k2/><k2/>`)).toEqual([CODE]);
  });
  test("the message names the use, the handle, the <template>, and that the content is inert (§24.6)", () => {
    const [d] = diags(KQ, `<template><kq as=h/></template>`);
    expect(d.message).toBe("`as=h` on `<kq>` names a use inside an HTML `<template>`'s content, which is inert (SPEC §24.6): the use is never mounted wherever the `<template>` is printed, so the handle `@h` could never name a mounted instance — remove `as=h`, or move `<kq>` out of the `<template>`");
  });
  test("one report per handle", () => {
    expect(codes(KQ, `<template><kq as=h/><kq as=h2/></template>`)).toEqual([CODE, CODE]);
  });
});

describe("kept — a handle that can name a mounted instance", () => {
  const CASES = {
    "a live use beside a <template>": [KQ, `<template><kq/></template><kq as=h/><b>\${@h.q}</b>`],
    "a use without `as=` inside a <template>": [KQ, `<template><kq/></template>`],
    "a use in an SVG `template` (a foreign element)": [KQ, `<svg><template><foreignObject><kq as=h/></foreignObject></template></svg>`],
    "a use in a MathML `template`": [KQ, `<math><template><mtext><kq as=h/></mtext></template></math>`],
    "a use beside a <template> with its own `if=`": [KQ, `<template if=(@c == 0)><i>t</i></template><kq as=h/>`],
    "slot content live at one site, inert at another": [KQ + "\n" + WM, `<wm><kq as=h/></wm>`],
    "slot content of a live slot": [KQ + "\n" + W, `<w><kq as=h/></w>`],
  };
  for (const [name, [decls, body]] of Object.entries(CASES)) {
    test(name, () => {
      expect(codes(decls, body)).toEqual([]);
    });
  }
  test("a declaration printed in HTML and SVG, the <template> at its renders' top (inert in one, live in the other)", () => {
    const K3 = `<k3 t:string="c">\n</> renders <template><foreignObject><kq as=h/></foreignObject></template>`;
    expect(codes(KQ + "\n" + K3, `<div><k3/></div><svg><k3/></svg>`)).toEqual([]);
  });
  test("a declaration printed in HTML and SVG — every order, a use or a `<*kb/>` (each context counts, not the first)", () => {
    const KG = `<kg t:string="c">\n  let <q:int=7/>\n</> renders <g>\${q}</g>`;
    const KB = `<kb t:string="c">\n</> renders <g><template><kg as=h/></template><kg/></g>`;
    for (const view of [`<div><kb/></div><svg><kb/></svg>`, `<svg><kb/></svg><div><kb/></div>`, `<div><*kb/></div><svg><*kb/></svg>`, `<svg><*kb/></svg><div><*kb/></div>`]) {
      expect(codes(KG + "\n" + KB, view)).toEqual([]);
    }
    // and in HTML only, it is refused (a use and a `<*kb/>`)
    expect(codes(KG + "\n" + KB, `<div><kb/></div>`)).toEqual([CODE]);
    expect(codes(KG + "\n" + KB, `<div><*kb/></div>`)).toEqual([CODE]);
  });
  test("a bound annotation-xml `encoding` — the <template> is inert in the HTML arm, live in the MathML one", () => {
    const M = `let <enc:string="text/html"/>`;
    expect(codes(KQ + "\n" + M, `<math><annotation-xml encoding=@enc><template><mtext><kq as=h/></mtext></template></annotation-xml></math>`)).toEqual([]);
  });
});

// s486 (lane s486-match-block-arms, #2218 review LOW-1 / NIT-3) — ihCtxTable and ihSlotTable are worklists
// (print.scrml slotNsTable's shape): a declaration chain in the worst order is near-linear, and the slot
// table has no round cap. The verdicts are the round-robin's (a fuzz differential, 2,700 programs: the
// diagnostics and the Core identical — see the PR); these pin a long chain both ways and the cost.
describe("s486 — the context and slot tables are worklists", () => {
  // n declarations, each passing its slot on to the next one DECLARED BEFORE it (the worst order for a
  // round-robin), the last `<slot/>` inside a <template> (or live)
  const slotChain = (n, inert) => {
    let decls = `<s0 t:string="c">\n</> renders <div>${inert ? "<template><slot/></template>" : "<slot/>"}</div>\n`;
    for (let i = 1; i < n; i++) decls += `<s${i} t:string="c">\n</> renders <div><s${i - 1}><slot/></s${i - 1}></div>\n`;
    return decls;
  };
  test("a 40-deep slot pass-on chain: the `as=` use in the slot content is refused when the last slot is inert, kept when it is live", () => {
    expect(codes(KQ + "\n" + slotChain(40, true), `<s39><kq as=h/></s39>`)).toEqual([CODE]);
    expect(codes(KQ + "\n" + slotChain(40, false), `<s39><kq as=h/></s39>`)).toEqual([]);
  });
  // perf2's chain (the #2218 review's tools/perf2.mjs): n declarations in adverse order, each holding a
  // `<T><kq/></T>` and the next one; <section> skips the pass (no <template> anywhere), <template> runs it
  const chain = (n, T) => {
    let decls = "";
    for (let i = n - 1; i >= 0; i--) {
      const next = i + 1 < n ? `<d${i + 1}/>` : `<kq as=hz/>`;
      decls += `<d${i} t:string="c">\n</> renders <div><${T}><kq/></${T}>${next}</div>\n`;
    }
    return `<program>\n${KQ}\n${decls}<main><${T}><kq/></${T}><kq as=h/><d0/></main>\n</program>\n`;
  };
  // ANCHORED: the <template> chain's front end under 1.3 × the <section> chain's (the same program with the
  // pass gated off) + 100 ms, least of 3 interleaved rounds, n = 400. Measured (ms, n = 400, section /
  // template): main 0efe48ac6 ~600 / ~1,110 here (perf2.mjs out of process: ~605 / ~1,375; n = 800:
  // ~3,600 / ~9,000); this lane ~585 / ~600.
  test("a 400-declaration chain in the worst order: the pass adds under a third of the front end (main: ~1.9×)", () => {
    const srcs = [chain(400, "section"), chain(400, "template")];
    const ms = [Infinity, Infinity];
    for (let round = 0; round < 3; round++) {
      srcs.forEach((src, i) => {
        const t = performance.now();
        const r = frontEnd(mods, [{ path: "app.scrml", src }]);
        ms[i] = Math.min(ms[i], performance.now() - t);
        expect(r.diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([]);
      });
    }
    const limit = 1.3 * ms[0] + 100;
    expect(ms[1] < limit ? "under" : `${ms[1].toFixed(0)} ms, limit ${limit.toFixed(0)}`).toBe("under");
  }, 300000);
});

// s486 (lane s486-analyze-voidarm, #2226 review MED-1 / LOW-1) — the slot table is a least fixed point:
// while it is computed a holder's entry is read RAW (print.scrml slotNsEntry), and the live default applies
// only to the final table (print.scrml slotNsSet). Reading the defaulted entry inside the iteration put a
// live guess into a reader declared BEFORE the holder it passes its slot to; entries only grow, so the
// verdict depended on declaration order. These pin both orders, and — with the raw read — the worklist's
// requeue (without it the reader's entry never grows, and the final default makes the content live).
describe("s486 — the slot table does not depend on declaration order", () => {
  const D0 = `<d0 t:string="c">\n</> renders <div><d1><slot/></d1></div>`;
  const D1 = `<d1 t:string="c">\n</> renders <div><template><slot/></template></div>`;
  const D1L = `<d1 t:string="c">\n</> renders <div><slot/></div>`;
  test("the reader declared before the holder (adverse order): refused", () => {
    expect(codes(KQ + "\n" + D0 + "\n" + D1, `<d0><kq as=h/></d0>`)).toEqual([CODE]);
  });
  test("the holder declared before the reader: refused", () => {
    expect(codes(KQ + "\n" + D1 + "\n" + D0, `<d0><kq as=h/></d0>`)).toEqual([CODE]);
  });
  test("the holder's slot live: kept in both orders", () => {
    expect(codes(KQ + "\n" + D0 + "\n" + D1L, `<d0><kq as=h/></d0>`)).toEqual([]);
    expect(codes(KQ + "\n" + D1L + "\n" + D0, `<d0><kq as=h/></d0>`)).toEqual([]);
  });
  // n declarations, each passing its slot on to the next one DECLARED AFTER it — every reader before its
  // holder, so each entry is empty when first read and fills only through the requeue
  const revChain = (n, inert) => {
    let decls = "";
    for (let i = n - 1; i >= 1; i--) decls += `<s${i} t:string="c">\n</> renders <div><s${i - 1}><slot/></s${i - 1}></div>\n`;
    return decls + `<s0 t:string="c">\n</> renders <div>${inert ? "<template><slot/></template>" : "<slot/>"}</div>\n`;
  };
  test("a 40-deep pass-on chain declared reader-first: refused when the last slot is inert, kept when it is live", () => {
    expect(codes(KQ + "\n" + revChain(40, true), `<s39><kq as=h/></s39>`)).toEqual([CODE]);
    expect(codes(KQ + "\n" + revChain(40, false), `<s39><kq as=h/></s39>`)).toEqual([]);
  });
});

// s486-analyze-voidarm r1 (#2229 review LOW-3) — the FINAL table's live default (IhTab.done, ihSlotAt):
// a guarded pass-on ring d0 ↔ d1 has no `<slot/>` site the walk reaches as a real insertion point, so its
// entries stay empty through the fixed point; only the final table's default (`[ns]`, print.scrml
// slotNsSet: a holder whose walk finds no site prints the content in `ns`) places the slot content — here
// inside a `<template>`, so the `as=` use is inert. Without the default (`done` never set) the content is
// walked in no position and the use is wrongly kept.
describe("s486 r1 — the final table's live default places a ring's slot content", () => {
  const RING = `<program>
<kq t:string="c">
  let <q:int=7/>
</> renders <i>\${q}</i>
<d0 t:string="c" depth:int=0>
</> renders <div><d1 depth=(depth - 1) if=(depth > 0)><slot/></d1></div>
<d1 t:string="c" depth:int=0>
</> renders <div><d0 depth=(depth - 1) if=(depth > 0)><slot/></d0></div>
<top t:string="c">
</> renders <div><template><d0 depth=3><kq as=h/></d0></template></div>
<main><top/></main>
</program>
`;
  test("a guarded d0 ↔ d1 ring used inside a <template>: refused", () => {
    const r = frontEnd(mods, [{ path: "ring.scrml", src: RING }]);
    expect(r.diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([CODE]);
  });
  test("the same ring used outside a <template>: kept", () => {
    const r = frontEnd(mods, [{ path: "ring.scrml", src: RING.replace("<template><d0 depth=3><kq as=h/></d0></template>", "<d0 depth=3><kq as=h/></d0>") }]);
    expect(r.diags.filter((d) => d.severity === "Error").map((d) => d.code)).toEqual([]);
  });
});
