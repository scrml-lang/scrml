// q15b-pure-marker-s483.test.js — s483 (s483-q15b-pure-marker): Q15 (b) as ruled, with the `fn` purity marker
// for user `<host>` bindings.
//
// Rulings:
//   ruling:user-voice-scrml.md-S483-host-calls-render-request — Q15 (b): "a markup interpolation or derived
//     formula that reaches unproven host code (hostChain, with the `pureHostFile` stdlib allow-list) is
//     refused, as `<effect>` bodies already are."
//   ruling:user-voice-scrml.md-S483-q15b-pure-marker — "Ruled + pure marker (Recommended)": "keep the refusal
//     as ruled; add a `pure` marker on user `<host>` bindings so a reactive display like `${fmt(@d)}` stays
//     expressible; migrate the 34 tests to the marker."
//   The marker is SPEC §21.3.3's existing `fn` prefix (grammar `host-binding ::= 'fn'? identifier …`; rule 11:
//   "A binding declared `fn` is a claim that the call is deterministic and has no effect, so a `fn` (§48) MAY
//   call it"; `pure` is deprecated, §33). prov=pa-ruled:S483-fn-host-binding-proven: in a §6.15 value position
//   a call reaching only `fn`-declared `<host>` bindings (and pureHostFile stdlib) is proven. The claim is
//   unchecked (foreign JS — "A binding is a claim about foreign code, not a proof of it", §21.3.3); the Q15 (a)
//   render bound stays the run-time backstop.
//
// Pinned here (analyze.scrml valueHostDiags → hostReachOf(…, fnProven = true) → unprovenHostWhat):
//   1. refusals of a NON-`fn` binding in every judged position: an interpolation, an attribute value, `if=`,
//      `<each in=>`, a derived formula, through a scrml wrapper chain, through a function imported from another
//      `.scrml` file, and a mix of a `fn` and a non-`fn` binding (named by the non-`fn` one);
//   2. acceptances: a `fn` binding directly, reading a cell (`${fmt(@d)}`), through a `fn` and a `function`
//      wrapper, in an attribute / `if=` / `<each in=>` / a derived formula; `scrml:math`; a `let` seed; a locked
//      value reading no cell;
//   3. rule 11 unchanged: a `fn` binding rooted at `window` / `document` / `navigator` is still
//      E-HOST-TARGET-SHAPE, and a `fn` calling a non-`fn` binding is still E-FN-003;
//   4. the marker is a VALUE-POSITION proof only: a `fn` binding in an `<effect>` body stays
//      E-EFFECT-WRITE-UNPROVEN, and in a `<request>` body E-REQUEST-WRITE-UNPROVEN (not ruled — an owner question),
//      and a runtime `^{}` block calling one stays refused (E-BOOTSTRAP-UNSUPPORTED, INTERIM).
//   Red on base dd8a7e59a: every refusal in 1 compiled clean there (6 tests). With the patch but the marker
//   disabled (unprovenHostWhat ignoring `fn`), every `fn` acceptance in 2 and 3 is refused (4 tests), and the mixed
//   case in 1 names `fmt` instead (1 test).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { frontEndStdlib } from "../slice-m2/lowered.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 300000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (r) => r.diags.filter((d) => d.severity === "Error").map((d) => d.code);
const errMsgs = (r) => r.diags.filter((d) => d.severity === "Error").map((d) => `${d.code}: ${d.message}`);

// glue: `clickB` is not declared `fn` (it may do anything — e.g. click the button whose handler writes `@n`);
// `fmt` is declared `fn` (deterministic, no effect — the author's claim, §21.3.3 rule 11)
const HOST = `<host src="./glue.js">\n  clickB() -> int\n  fn fmt(x: int) -> string\n  fn twice(x: int) -> int\n</host>\n`;
const P = (body, pre = "") => `${HOST}<program>\n${pre}\nlet <n:int=0/>\n${body}\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
const refused = (src, ...needles) => {
  const r = run(src);
  expect(errs(r)).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
  for (const n of needles) expect(errMsgs(r)[0]).toContain(n);
};
const clean = (r) => {
  expect(errMsgs(r)).toEqual([]);
  return r;
};

describe("Q15 (b) — a binding NOT declared `fn` is refused in every judged value position", () => {
  test("an interpolation, directly", () => {
    refused(P(`<p id="o">\${clickB() + @n}</p>`), "the interpolation: it calls `clickB()`, a `<host>`-backed function (§21.3.1)");
  });

  test("an attribute value, `if=`, and `<each in=>`", () => {
    refused(P(`<p id="o" title=\${clickB() + @n}>t</p>`), "the `title=` value on `<p>`: it calls `clickB()`");
    refused(P(`<p id="o" if=(clickB() == @n)>t</p>`), "the `if=` condition on `<p>`: it calls `clickB()`");
    refused(P(`<ul><each in=([0, clickB(), @n]) as r><li>\${r}</li></each></ul>`), "it calls `clickB()`");
  });

  test("a derived formula, at its declaration", () => {
    refused(P(`<d:int=(clickB() + @n)/>\n<p id="o">\${@d}</p>`), "the formula of derived `@d`: it calls `clickB()`");
  });

  test("through a scrml wrapper chain (a `function` calling a `function` calling the binding)", () => {
    refused(P(`<p id="o">\${w2() + @n}</p>`, "function w1() -> int { return clickB(); }\nfunction w2() -> int { return w1(); }"),
      "through `w2() → w1() → clickB()`");
  });

  test("through a function imported from another `.scrml` file", () => {
    const lib = `${HOST}\${\n    export function viaLib() -> int {\n        return clickB();\n    }\n}\n`;
    const r = frontEnd(mods, [
      { path: "lib.scrml", src: lib },
      { path: "app.scrml", src: `<program>\n    import { viaLib } from "./lib.scrml";\nlet <n:int=0/>\n<p id="o">\${viaLib() + @n}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n` },
    ]);
    expect(errs(r)).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    expect(errMsgs(r)[0]).toContain("through `viaLib() → clickB()`");
  });

  test("a position reaching a `fn` binding AND a non-`fn` one is refused, naming the non-`fn` one", () => {
    refused(P(`<p id="o">\${fmt(@n) + mix()}</p>`, "function mix() -> string { return fmt(twice(clickB())); }"),
      "through `mix() → clickB()`");
  });
});

describe("Q15 (b) — a `fn`-declared `<host>` binding is proven in a value position (the marker, S483)", () => {
  test("a reactive display through a `fn` binding: `${fmt(@n)}` compiles (the ruling's own example)", () => {
    clean(run(P(`<p id="o">\${fmt(@n)}</p>`)));
  });

  test("in an attribute value, `if=`, `<each in=>` and a derived formula", () => {
    clean(run(P(`<p id="o" title=\${fmt(twice(@n))} if=(twice(@n) > -1)>t</p>`)));
    clean(run(P(`<ul><each in=([0, twice(@n), 1]) as r><li>\${fmt(r)}</li></each></ul>`)));
    clean(run(P(`<d:string=(fmt(twice(@n)))/>\n<p id="o">\${@d}</p>`)));
  });

  test("through a scrml `fn` wrapper and a `function` wrapper", () => {
    clean(run(P(`<p id="o">\${label(@n)} \${shout(@n)}</p>`,
      "fn label(x: int) -> string { return fmt(twice(x)); }\nfunction shout(x: int) -> string { return label(x) + \"!\"; }")));
  });

  test("still proven: `scrml:math` (pureHostFile), a `let` seed of a non-`fn` binding, a locked value reading no cell", () => {
    const src = `import { floor } from "scrml:math";\n<program>\nlet <n:int=0/>\n<p id="o">\${floor(2.5) + @n}</p>\n</program>\n`;
    expect(errMsgs(frontEndStdlib(mods, [{ path: "app.scrml", src }], "app.scrml"))).toEqual([]);
    clean(run(P(`let <s:int=(clickB())/>\n<p id="o">\${@s + @n}</p>`)));
    clean(run(P(`<k:int=(clickB())/>\n<p id="o">\${@k + @n}</p>`)));
  });
});

// s483 q15b r1 (#2150 review HIGH-1): every derived formula the ruling covers is judged — a use-site VALUE that
// reads a cell, a row binding or a forwarded field (§66.9 rule 1: "one that reads a cell is derived"; ValuePos
// `reruns` in analyze.scrml attrPos), and a prop default / locked field reading a prop by its bare name
// (r1's hostLiveReads; lockedDerived counts only `@` reads, so these were `plainLocked` and unjudged — since
// s483-bare-sibling-derived the field classification makes them derived itself, and r2 judges that). A constant
// seed (reads nothing that changes) stays the initializer rule's, as the ruling says. Red on e6f5ee26e: every
// refusal below compiled clean there (the Chromium controls showed each re-running on every `@n` change).
const CARD = `<card t:int=0>\n</> renders <b id="o">\${t}</b>\n`;
const C = (body, pre = "", decl = CARD) => `${HOST}${decl}<program>\n${pre}\nlet <n:int=0/>\n${body}\n<p id="c">\${@n}</p>\n<button id="b" onclick=\${() => { @n = @n + 1; }}>b</button>\n</program>\n`;
const PROP_DFLT = (f) => `<card t:int=0 u:int=(${f})>\n</> renders <b id="o">\${u}</b>\n`;
const LOCKED_FIELD = (f) => `<card t:int=0>\n    <v:int=(${f})/>\n</> renders <b id="o">\${v}\${t}</b>\n`;
const OUTER = (v) => CARD + `<outer s:int=0>\n</> renders <card t=(${v})/>\n`;

describe("Q15 (b) r1 — a live use-site value is judged (§66.9 rule 1), a constant seed is not", () => {
  test("a use-site value reading a cell: refused, naming the use site", () => {
    refused(C(`<card t=(clickB() + @n)/>`), "the use-site value `t=` of `<card>`: it calls `clickB()`", "is recomputed without end");
  });

  test("the `<each>` row form: a use-site value reading the row binding (and a cell), or the row binding alone", () => {
    refused(C(`<ul><each in=([1, 2]) as r><card t=(clickB() + r + @n)/></each></ul>`), "the use-site value `t=` of `<card>`: it calls `clickB()`");
    refused(C(`<ul><each in=([1, 2]) as r><card t=(clickB() + r)/></each></ul>`), "the use-site value `t=` of `<card>`: it calls `clickB()`");
  });

  test("a forwarded field (a use site inside a render reading the outer prop), and a cell read through a call", () => {
    refused(C(`<outer s=(@n)/>`, "", OUTER("clickB() + s")), "the use-site value `t=` of `<card>`: it calls `clickB()`");
    refused(C(`<card t=(ck())/>`, "function ck() -> int { return clickB() + @n; }"), "through `ck() → clickB()`");
  });

  test("accepted: a constant seed (reads nothing that changes, a lambda's own parameter included), and `fn` bindings in the same positions", () => {
    clean(run(C(`<card t=(clickB())/>`)));
    clean(run(C(`<card t=([1, 2].map(x => x + clickB()).length)/>`)));
    clean(run(C(`<card t=(twice(@n))/>`)));
    clean(run(C(`<ul><each in=([1, 2]) as r><card t=(twice(r) + @n)/></each></ul>`)));
    clean(run(C(`<outer s=(@n)/>`, "", OUTER("twice(s)"))));
  });
});

describe("Q15 (b) r1 — a prop default and a locked field reading a prop by its bare name are judged", () => {
  test("a prop default reading a sibling prop: refused", () => {
    refused(C(`<card t=(@n)/>`, "", PROP_DFLT("clickB() + t")), "the formula of derived `@card.u`: it calls `clickB()`", "is recomputed without end");  // derived by its bare read of the attribute `t` (s483-bare-sibling-derived)
  });

  test("a locked field reading the prop: refused", () => {
    refused(C(`<card t=(@n)/>`, "", LOCKED_FIELD("clickB() + t")), "the formula of derived `@card.v`: it calls `clickB()`");  // derived by its bare read of `t` (s483-bare-sibling-derived)
  });

  test("accepted: the same positions over a `fn` binding, and a locked value / prop default that reads no prop", () => {
    clean(run(C(`<card t=(@n)/>`, "", PROP_DFLT("twice(t)"))));
    clean(run(C(`<card t=(@n)/>`, "", LOCKED_FIELD("twice(t)"))));
    clean(run(C(`<card t=(@n)/>`, "", LOCKED_FIELD("clickB()"))));
    clean(run(C(`<card t=(@n)/>`, "", `<card t:int=0 u:int=(clickB() + 1)>\n</> renders <b id="o">\${u}\${t}</b>\n`)));
  });
});

// r2 (#2150 merged with #2149 s483-bare-sibling-derived): one source of truth. A declaration's initializer
// re-runs exactly when the merged field classification makes it derived (initPos `sib` / `plainLocked`);
// a use-site value's free names are resolved with the same walk (bareSibReads) and a field it reads is
// live only when it is a cell (fieldIsCell). r1's own classifier judged a constant sibling read and a
// match-arm binder as live (constant seeds, over-refused); these pin the corrected split.
const KIDS = (kids, f) => `<card t:int=0>\n${kids}    <v:int=(${f})/>\n</> renders <b id="o">\${v}\${t}</b>\n`;
const OPT = `type O:enum = { Some(v: int), None }\nfunction pick() -> O { return O.None; }`;
const OUTER_KIDS = (kids, v) => CARD + `<outer:struct>\n${kids}</> renders <card t=(${v})/>\n`;

describe("Q15 (b) r2 — an initializer re-runs exactly when the merged field classification makes it derived", () => {
  test("a locked field reading a sibling CELL by its bare name — a `let`, a derived field, a call-derived field, a chain — is judged", () => {
    refused(C(`<card t=(@n)/>`, "", KIDS("    let <k:int=3/>\n", "clickB() + k")), "the formula of derived `@card.v`: it calls `clickB()`");
    refused(C(`<card t=(@n)/>`, "", KIDS("    <k:int=(t + 1)/>\n", "clickB() + k")), "the formula of derived `@card.v`: it calls `clickB()`");
    refused(C(`<card t=(@n)/>`, "", KIDS("    <k:int=(twice(1))/>\n", "clickB() + k")), "the formula of derived `@card.v`: it calls `clickB()`");
    refused(C(`<card t=(@n)/>`, "", KIDS("    <k:int=(j + 1)/>\n    <j:int=(t)/>\n", "clickB() + k")), "the formula of derived `@card.v`: it calls `clickB()`");
  });

  test("accepted (constant seeds): a locked field reading a constant sibling, or only a match arm's own binder", () => {
    clean(run(C(`<card t=(@n)/>`, "", KIDS("    <k:int=3/>\n", "clickB() + k"))));
    clean(run(C(`<card t=(@n)/>`, OPT, KIDS("", "clickB() + match (pick()) { .Some(w) => w, .None => 0 }"))));
  });

  test("a use-site value reading a `let` field of the enclosing declaration is judged; a constant field or an arm binder is a constant seed", () => {
    refused(C(`<outer/>`, "", OUTER_KIDS("    let <k:int=3/>\n", "clickB() + k")), "the use-site value `t=` of `<card>`: it calls `clickB()`");
    clean(run(C(`<outer/>`, "", OUTER_KIDS("    <k:int=3/>\n", "clickB() + k"))));
    clean(run(C(`<card t=(clickB() + match (pick()) { .Some(v) => v, .None => 0 })/>`, OPT)));
  });
});

// r3 (#2150 r2 review HIGH-1 / HIGH-2 / LOW-1; PA correction S483: "A field declared with a constant default can
// be given a LIVE value at a use site (`<card k=(@n)/>`), and a locked field reading it then re-runs. Only
// match-arm / lambda binders are true constant seeds."). analyze.scrml liveFields: a field is live when it is a
// cell, when some use gives it a value that re-runs (the use-site test, to a fixed point), or when its initializer
// reads a live field; a bare name is the field the binder RESOLVED it to (nameFact), and the scope walk binds a
// block's `let` / `const` only from its declaration on (a read before it reads the outer field — what the emitted
// code reads) and a `for` binder over its body, not its iterable. Red on r2 76fefbbad: every refusal below
// compiled clean there (Chromium X2: a1_host looped 397707 times, b1 407679, c12 395842, l1 396677, s7c 387565,
// s7i 430317, each stopped only by the run-time stall bound); S4 was masked by the INTERIM loop refusal alone.
const KCARD = (kids, f) => `<card t:int=0>\n${kids}    <v:int=(${f})/>\n</> renders <b id="o">\${v}\${t}</b>\n`;
const K3 = "    <k:int=3/>\n";
const OUTK = (inner) => CARD + `<outer:struct>\n${K3}</> renders ${inner}\n`;
const OPTK = `type O:enum = { Some(v: int), None }`;
const C12 = (f) => `<card t:int=0>\n    <k:O=(O.None)/>\n    <v:int=(${f} + match (k) { .Some(w) => w, .None => 0 })/>\n</> renders <b id="o">\${v}</b>\n`;
const L6 = (f) => CARD + `<mid:struct>\n    <m:int=1/>\n</> renders <card t=(${f}(m))/>\n<outer:struct>\n${K3}</> renders <mid m=(k)/>\n`;
const S7C = (f) => CARD + `<outer s:int=0>\n</> renders <card t=([5].map(x => { const y = s; const s = 2; return y + ${f}; })[0])/>\n`;
const S7I = (f) => `<card t:int=0>\n    <v:int=([5].map(x => { const y = t; const t = 2; return y + ${f}; })[0])/>\n</> renders <b id="o">\${v}</b>\n`;
// `clickB` takes no argument: a one-argument non-`fn` stand-in, and its `fn` twin `twice`
const HOST2 = `<host src="./glue.js">\n  clickB() -> int\n  bump(x: int) -> int\n  fn twice(x: int) -> int\n</host>\n`;
const C2 = (body, pre = "", decl = CARD) => C(body, pre, decl).replace(HOST, HOST2);

describe("Q15 (b) r3 — a locked field some use gives a live value is live (HIGH-1)", () => {
  test("a locked field reading a constant-default sibling that a use gives a live value: refused (A1)", () => {
    refused(C(`<card k=(@n)/>`, "", KCARD(K3, "clickB() + k")), "the initializer of locked field `@card.v`", "a use gives it a live value", "it calls `clickB()`");
  });

  test("a use-site value reading an enclosing field a use gives a live value: refused (B1); a row-given one too", () => {
    refused(C(`<outer k=(@n)/>`, "", OUTK(`<card t=(clickB() + k)/>`)), "the use-site value `t=` of `<card>`: it calls `clickB()`");
    refused(C(`<ul><each in=([1, 2]) as r><card k=(r)/></each></ul>`, "", KCARD(K3, "clickB() + k")), "it calls `clickB()`");
  });

  test("a match over a sibling a use gives a live value (C12), a prop default (L1), through a computed field (L2), forwarded twice (L6): refused", () => {
    refused(C(`<card k=(@n > 0 ? O.Some(@n) : O.None)/>`, OPTK, C12("clickB()")), "it calls `clickB()`");
    refused(C(`<card k=(@n)/>`, "", `<card t:int=0 u:int=(clickB() + k)>\n${K3}</> renders <b id="o">\${u}</b>\n`), "the default of prop `@card.u`", "it calls `clickB()`");
    refused(C(`<card k=(@n)/>`, "", KCARD(K3 + "    <j:int=(k * 2)/>\n", "clickB() + j")), "the initializer of locked field `@card.v`", "it calls `clickB()`");
    refused(C2(`<outer k=(@n)/>`, "", L6("bump")), "the use-site value `t=` of `<card>`: it calls `bump()`");
  });

  test("accepted: every use gives a constant or nothing (L4), an arm or lambda binder, and the `fn` twins of every refusal", () => {
    clean(run(C(`<card k=(5)/>\n<card/>`, "", KCARD(K3, "clickB() + k"))));
    clean(run(C(`<outer k=(7)/>\n<outer/>`, "", OUTK(`<card t=(clickB() + k)/>`))));
    clean(run(C(`<card/>`, OPTK, C12("clickB()"))));
    clean(run(C(`<card t=(clickB() + match (pick()) { .Some(v) => v, .None => 0 })/>`, OPT)));
    clean(run(C(`<outer s=(@n)/>`, "", OUTER("[1].map(s => s + clickB())[0]"))));
    clean(run(C(`<card k=(@n)/>`, "", KCARD(K3, "twice(k)"))));
    clean(run(C(`<outer k=(@n)/>`, "", OUTK(`<card t=(twice(k))/>`))));
    clean(run(C(`<card k=(@n > 0 ? O.Some(@n) : O.None)/>`, OPTK, C12("twice(1)"))));
    clean(run(C(`<card k=(@n)/>`, "", `<card t:int=0 u:int=(twice(k))>\n${K3}</> renders <b id="o">\${u}</b>\n`)));
    clean(run(C(`<card k=(@n)/>`, "", KCARD(K3 + "    <j:int=(k * 2)/>\n", "twice(j)"))));
    clean(run(C2(`<outer k=(@n)/>`, "", L6("twice"))));
  });
});

describe("Q15 (b) r3 — a bare name is the field the binder resolved it to (HIGH-2), a `for` iterable is outside its binder (LOW-1)", () => {
  test("a read before a block-local of the same name reads the field: use-site (S7c) and initializer (S7i) refused", () => {
    refused(C2(`<outer s=(@n)/>`, "", S7C("clickB()")), "the use-site value `t=` of `<card>`: it calls `clickB()`");
    refused(C2(`<card t=(@n)/>`, "", S7I("clickB()")), "the formula of derived `@card.v`: it calls `clickB()`");
  });

  test("accepted: the local declared before the read, and the `fn` twins", () => {
    clean(run(C2(`<outer s=(@n)/>`, "", CARD + `<outer s:int=0>\n</> renders <card t=([5].map(x => { const s = 2; const y = s; return y + clickB(); })[0])/>\n`)));
    clean(run(C2(`<outer s=(@n)/>`, "", S7C("twice(1)"))));
    clean(run(C2(`<card t=(@n)/>`, "", S7I("twice(1)"))));
  });

  test("a `for` head reading the outer name (S4) is judged by the host rule, independent of the INTERIM loop refusal", () => {
    const loop = (f) => CARD + `<outer s:int=0>\n</> renders <card t=([5].map(x => { let q = 0; for (const s of [s]) { q = q + s; } return q + ${f}; })[0])/>\n`;
    const host = errs(run(C2(`<outer s=(@n)/>`, "", loop("clickB()"))));
    expect(host).toContain("E-VALUE-WRITE-UNPROVEN");
    expect(host).toContain("E-BOOTSTRAP-UNSUPPORTED");
    const fnTwin = errs(run(C2(`<outer s=(@n)/>`, "", loop("twice(1)"))));
    expect(fnTwin).toContain("E-BOOTSTRAP-UNSUPPORTED");
    expect(fnTwin).not.toContain("E-VALUE-WRITE-UNPROVEN");
  });
});

describe("rule 11 unchanged — the marker is checked where the SPEC checks it", () => {
  test("a `fn` binding rooted at `window` / `document` / `navigator`: E-HOST-TARGET-SHAPE", () => {
    for (const [line, root] of [["fn w(q: string) -> bool = window.confirm(q)", "window"], ["fn t() -> string = document.title", "document"], ["fn l() -> string = navigator.language", "navigator"]]) {
      const r = run(`<host>\n  ${line}\n</host>\n<program>\n<p>x</p>\n</program>\n`);
      expect([root, errs(r)]).toEqual([root, ["E-HOST-TARGET-SHAPE"]]);
      expect(errMsgs(r)[0]).toContain("is declared `fn` (deterministic, no effect — §21.3.3 rule 11) but its target is rooted at `" + root + "`");
    }
  });

  test("a `fn` calling a binding not declared `fn`: E-FN-003; calling a `fn` binding: clean", () => {
    expect(errs(run(P(`<p>x</p>`, "fn g() -> int { return clickB(); }")))).toContain("E-FN-003");
    clean(run(P(`<p id="o">\${g(@n)}</p>`, "fn g(x: int) -> int { return twice(x); }")));
  });
});

describe("the marker is a value-position proof only — `<effect>`, `<request>` and a runtime `^{}` block are unchanged", () => {
  test("a `fn` binding in an `<effect>` body: still E-EFFECT-WRITE-UNPROVEN", () => {
    const r = run(P(`<effect deps=[@n]>\${ const k = @n; const z = fmt(k); }</effect>\n<p id="o">\${@n}</p>`));
    expect(errs(r)).toEqual(["E-EFFECT-WRITE-UNPROVEN"]);
    expect(errMsgs(r)[0]).toContain("this `<effect>` calls `fmt()`, a `<host>`-backed function (§21.3.1)");
  });

  test("a `fn` binding in a `<request>` body: still E-REQUEST-WRITE-UNPROVEN", () => {
    const r = run(P(`let <r:string=""/>\n<request id="rq" deps=[@n]>\${ @r = fmt(@n); }</><b>\${@r}</b>`));
    expect(errs(r)).toEqual(["E-REQUEST-WRITE-UNPROVEN"]);
    expect(errMsgs(r)[0]).toContain("calls `fmt()`");
  });

  test("a `fn` binding in a runtime `^{}` block: still refused (INTERIM, g-boot-meta-runtime-residue-s482)", () => {
    const r = run(P(`<div if=(@n > -1)>^{ const q = meta.get("n"); const z = fmt(q); meta.emit(\`<p>\${z}</p>\`); }</div>`));
    expect(errs(r)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(errMsgs(r)[0]).toContain("this runtime `^{}` block calls `fmt()`");
  });
});
