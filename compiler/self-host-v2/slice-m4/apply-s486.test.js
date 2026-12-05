// apply-s486.test.js — s486-css-apply: `@apply` (SPEC §26.8) through the bootstrap — the
// utility table (tailwind.scrml), the reader's expansion (css-syntax.scrml parseRule) and the
// printed `<style>`.
//
// Governing text:
//  - §26.8.1: "The compiler SHALL recognize `@apply <utility-token>…;` as a declaration inside a
//    rule body in a `#{}` / `<style>` author CSS block. Each whitespace-separated token is a
//    Tailwind utility class name"; "The compiler SHALL **expand** each token to the CSS
//    declarations the embedded registry produces for that utility, and **inline those
//    declarations into the enclosing rule** in source order. The `@apply` declaration itself
//    produces no output; only its expansion does."
//  - §26.8 (banner): "a property-level last-wins dedup collapses the duplicate composing-family
//    shorthands (the §26.7 `box-shadow` both `ring-2` and `shadow-lg` emit) into one while the
//    distinct `--tw-*` setters survive." — over the `@apply` expansions only; the author's own
//    declarations are kept (ruling:user-voice-scrml.md-S486-apply-dedup-own-only, §26.8.1).
//  - §26.4.1: a `\` or an unbalanced quote in a bracket value → E-TAILWIND-001
//    (ruling:user-voice-scrml.md-S486-arbitrary-quote-backslash-reject).
//  - §26.8.2: bare named, arbitrary-value (§26.4) and composing-family (§26.7) utilities expand;
//    "Variant-prefixed tokens … → E-APPLY-VARIANT-UNSUPPORTED"; "Multi-rule / pseudo-element
//    utilities … → E-APPLY-NON-INLINABLE-UTILITY"; "Unknown token … → E-APPLY-UNKNOWN-UTILITY
//    (Error)".
//  - §26.8.3: "each is an Error, anchored at the `@apply` directive's span". §34
//    E-APPLY-UNKNOWN-UTILITY: "Fires once per offending token … the message names the token and
//    includes the underlying arbitrary-value validation reason when one was produced."
//
// "The embedded registry" is impl#1's (compiler/src/tailwind-classes.js); tailwind.scrml ports
// it. The first block runs EVERY key of impl#1's registry, and arbitrary values / near-misses,
// through both and requires the same answer (impl#1's `resolveApplyToken` + the declaration
// split of emit-css.ts `splitCssDeclarations`, copied below verbatim — it is not exported).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadM2, frontEnd } from "./harness.js";
import { compileScrml } from "../../src/api.js";
import { resolveApplyToken } from "../../src/tailwind-classes.js";

let mods;
let TMP;
let registryKeys;
beforeAll(async () => {
  ({ mods } = loadM2());
  TMP = mkdtempSync(join(tmpdir(), "apply-s486-"));
  // impl#1's registry Map is module-private: load a copy of the module that also exports it
  // (the module has no imports, so the copy is self-contained).
  const src = readFileSync(join(import.meta.dir, "../../src/tailwind-classes.js"), "utf8");
  const copy = join(TMP, "tailwind-classes-registry.mjs");
  writeFileSync(copy, src + "\nexport { registry as __registry };\n");
  registryKeys = [...(await import(copy)).__registry.keys()];
}, { timeout: 120000 });
afterAll(() => { if (TMP) rmSync(TMP, { recursive: true, force: true }); });

// emit-css.ts splitCssDeclarations, verbatim (module-private there).
function splitCssDeclarations(declStr) {
  const pieces = [];
  let paren = 0, bracket = 0, buf = "";
  for (const c of declStr) {
    if (c === "(") paren++;
    else if (c === ")") paren = paren > 0 ? paren - 1 : 0;
    else if (c === "[") bracket++;
    else if (c === "]") bracket = bracket > 0 ? bracket - 1 : 0;
    if (c === ";" && paren === 0 && bracket === 0) {
      if (buf.trim()) pieces.push(buf.trim());
      buf = "";
    } else {
      buf += c;
    }
  }
  if (buf.trim()) pieces.push(buf.trim());
  const out = [];
  for (const piece of pieces) {
    const idx = piece.indexOf(":");
    if (idx < 0) continue;
    const prop = piece.slice(0, idx).trim();
    if (prop) out.push({ prop, value: piece.slice(idx + 1).trim() });
  }
  return out;
}

const KIND = { Ok: "ok", Variant: "variant", NonInlinable: "non-inlinable", Unknown: "unknown" };
const impl1 = (tok) => {
  const r = resolveApplyToken(tok);
  if (r.kind === "ok") return { kind: "ok", decls: splitCssDeclarations(r.decls), why: "" };
  if (r.kind === "unknown") return { kind: "unknown", decls: [], why: r.diagnostic ? r.diagnostic.message : "" };
  return { kind: r.kind, decls: [], why: "" };
};
const boot = (tok) => {
  const r = mods.tailwind.resolveApply(tok);
  return { kind: KIND[r.kind] ?? String(r.kind), decls: r.decls.map((d) => ({ prop: d.prop, value: d.value })), why: r.why };
};
const disagreements = (toks) => toks.filter((t) => JSON.stringify(impl1(t)) !== JSON.stringify(boot(t)))
  .map((t) => ({ token: t, impl1: impl1(t), boot: boot(t) }));

// Arbitrary values (§26.4) and near-misses of every family: each must get impl#1's answer.
const SAMPLES = [
  // misses next to registered keys
  "flexx", "p-13", "p-auto", "grid-cols-13", "grid-cols-0", "grid-rows-7", "col-span-13", "row-span-7",
  "-translate-x-0", "-translate-x-px", "-translate-y-1/2", "-rotate-0", "-skew-x-0", "-scale-50",
  "rounded-tl", "rounded-t-", "rounded-", "text-red-501", "border-t-8", "border-t-1", "ring-3",
  "ring-offset-3", "blur-", "shadow-", "hue-rotate-45", "-hue-rotate-0", "backdrop-hue-rotate-0",
  "opacity-15", "opacity-35", "contrast-105", "bg-gradient-to-x", "space-x-13", "prose-red", "group",
  "x", "-", "--", "constructorr",
  // variants (any `:` outside `[…]`), and a `:` inside one that is not a variant
  "hover:bg-blue-500", "md:flex", "group-hover:p-4", "weird:p-4", "dark:hover:p-4", "bg-[url(http://x:y)]",
  // arbitrary values: every value kind, every overloaded / transform prefix, every refusal reason
  "bg-[#1da1f2]", "p-[3px]", "p-[]", "p-[1_2]", "p-[1__2]", "p-[_1]", "p-[a_]", "p-[_]", "p-[-1rem]",
  "p-[-.5rem]", "p-[.5]", "p-[1.]", "p-[1.5.3]", "p-[1.5e3]", "p-[1qq]", "p-[16/9]", "aspect-[16/9]",
  "aspect-[1./2]", "w-[calc(100%-2rem)]", "w-[calc(100%_-_2rem)]", "w-[CALC(1px)]", "w-[foo(1px)]",
  "w-[(1px)]", "w-[rgb(1,2,3]", "w-[rgb(1,2,3))]", "w-[var(--x)]", "w-[var(--x,1px)]", "w-[var(x)]",
  "w-[var(--1x)]", "w-[var(--_x)]", "w-[url()]", "w-[min(1px,2px)]", "w-[1px)(]", "w-[a(b]",
  "bg-[url('a.png')]", "bg-[url(\"a.png)]", "bg-[url(a(b).png)]", "bg-[red]", "bg-[currentColor]",
  "bg-[1px]", "bg-[16/9]", "text-[1px]", "text-[#fff]", "text-[var(--c)]", "text-[16/9]", "text-[url(a)]",
  "border-[2px]", "border-[red]", "border-[16/9]", "font-[550]", "font-[Inter]", "font-['Helvetica_Neue']",
  "content-['hello_world']", "content-['a'b']", "content-[\"a\"b\"]", "content-['(']", "content-[attr(x)]",
  "from-['(']", "from-[#fff]", "from-[#ff0000]", "via-[red]", "to-[var(--c)]", "ring-[3px]", "ring-[2]",
  "ring-[red]", "ring-[var(--c)]", "ring-[16/9]", "ring-[a_b]", "ring-offset-[2px]", "ring-offset-[red]",
  "ring-offset-[16/9]", "col-span-[2]", "col-span-[a_b]", "row-span-[3]", "translate-x-[10px]",
  "scale-y-[1.5]", "skew-x-[3deg]", "rotate-x-[45deg]", "rotate-[45deg]", "scale-[1.5]",
  "translate-[10px_20px]", "blur-[2px]", "drop-shadow-[0_0_2px_red]", "backdrop-blur-[2px]",
  "backdrop-opacity-[0.5]", "backdrop-drop-shadow-[1px]", "grid-cols-[auto_1fr_auto]",
  "grid-cols-[repeat(3,minmax(0,1fr))]", "transition-[opacity_0.5s_ease-in-out]",
  "ease-[cubic-bezier(0.4,0,0.2,1)]", "ease-[steps(5,end)]", "outline-[2px_solid_red]",
  "transform-[rotate(45deg)_scale(1.5)]", "z-[100]", "z-[-1]", "x-[1px]", "-[1px]", "p-[a;b]", "p-[a{b]",
  "p-[a<b]", "p-[a`b]", "p-[#ggg]", "p-[#]", "p-[#12345]", "p-[auto]", "p-[revert-layer]", "p-[1px]x",
  "p-1px]", "p-[[1px]]", "p-[a]b]", "p-[1px]]", "gap-x-[1px]", "shadow-[0_0_1px_red]", "leading-[1.5]",
  "tracking-[0.1em]", "p-[éé]", "p-[a b]",
  // r1 (review LOW-2): the `}` and `>` injection gates — `content-['}']` would print `content: '}'`
  "content-['}']", "p-[a}b]", "p-[a>b]", "content-['>']",
  // quotes impl#1 and the bootstrap both accept: balanced, or one kind inside the other
  "content-['a\"b']", "content-[\"it's\"]", "bg-[url('a.png')_url(\"b.png\")]", "content-['(']",
];

// §26.4.1 (ruling:user-voice-scrml.md-S486-arbitrary-quote-backslash-reject): a `\` or an unbalanced
// quote → reject (E-TAILWIND-001). impl#1 accepts each of these (a filed divergence) and emits an
// unterminated CSS string / an escaped delimiter that swallows the rules after it.
const QUOTE_REFUSALS = [
  ["w-[calc(')]", "a CSS string is never closed"], ["w-[calc(1px\")]", "a CSS string is never closed"],
  ["w-[calc(1px)_calc(')]", "a CSS string is never closed"], ["w-[min(1px,\"2px)]", "a CSS string is never closed"],
  ["grid-cols-[repeat(2,')]", "a CSS string is never closed"], ["blur-[calc(')]", "a CSS string is never closed"],
  ["w-[calc(1px\\)]", "backslash"], ["bg-[url(\\)]", "backslash"], ["bg-[url('a\\')]", "backslash"],
  ["content-[\"a\\\"]", "backslash"], ["w-[calc(\\'1px)]", "backslash"],
];

describe("tailwind.scrml is impl#1's utility table (one registry)", () => {
  test("every key of impl#1's registry gets impl#1's answer", () => {
    expect(registryKeys.length).toBeGreaterThan(3800);
    expect(disagreements(registryKeys)).toEqual([]);
  });

  test("arbitrary values, variants and near-misses get impl#1's answer", () => {
    expect(disagreements(SAMPLES)).toEqual([]);
    // the sample reaches every outcome but non-inlinable (only registered keys are; the block above)
    expect(new Set(SAMPLES.map((t) => boot(t).kind))).toEqual(new Set(["ok", "unknown", "variant"]));
    expect(SAMPLES.filter((t) => boot(t).why.startsWith("E-TAILWIND-001: ")).length).toBeGreaterThan(25);
  });

  test("a `\\` or an unbalanced quote is refused, E-TAILWIND-001 (§26.4.1; impl#1 accepts it)", () => {
    for (const [t, reason] of QUOTE_REFUSALS) {
      const b = boot(t);
      expect({ t, kind: b.kind }).toEqual({ t, kind: "unknown" });
      expect(b.why.startsWith("E-TAILWIND-001: ")).toBe(true);
      expect(b.why).toContain(reason);
      // the divergence: impl#1 emits these (g-impl1-arbitrary-quote-backslash-s486)
      expect({ t, kind: impl1(t).kind }).toEqual({ t, kind: "ok" });
    }
  });

  // r2 (review MED-1r): §26.4.1 "Function arguments must have balanced parens", read as CSS reads
  // them — a paren inside a quoted string is text. impl#1 counts it as a paren (a filed divergence,
  // g-impl1-arbitrary-paren-in-string-s486), so `calc((')')` passes there with `calc(` left open.
  test("a paren inside a quoted string does not balance the parens, E-TAILWIND-001 (§26.4.1; impl#1 accepts it)", () => {
    for (const t of ["w-[calc((')')]", "w-[calc((\")\")]", "grid-cols-[repeat(2,(')')]", "h-[calc(1px_+_(\")\")]"]) {
      const b = boot(t);
      expect({ t, kind: b.kind }).toEqual({ t, kind: "unknown" });
      expect(b.why).toContain("E-TAILWIND-001: unbalanced parens in `");
      expect(b.why).toContain("a paren inside a CSS string is text");
    }
    for (const t of ["w-[calc((')')]", "w-[calc((\")\")]"]) expect({ t, kind: impl1(t).kind }).toEqual({ t, kind: "ok" });
    // a paren in a string inside BALANCED parens is accepted by both (`'('` is text either way)
    for (const t of ["w-[min('(',')')]", "content-['(']", "content-[')']"]) expect(boot(t).kind).toBe(impl1(t).kind);
    expect(boot("w-[min('(',')')]").kind).toBe("ok");
  });

  test("the non-inlinable keys are the space-* combinators and the prose family", () => {
    const nonInl = registryKeys.filter((k) => boot(k).kind === "non-inlinable");
    expect(nonInl.length).toBe(83);
    expect(nonInl.every((k) => /^space-[xy]-/.test(k) || /^prose(-|$)/.test(k))).toBe(true);
  });

  // DISAGREEMENT (reported): impl#1 looks a bracket prefix up in plain JS objects, so a prefix
  // named like an Object.prototype member resolves — `constructor-[1px]` / `toString-[1px]` are
  // "ok" with NO declarations there (`__proto__-[1px]` throws). §26.8.2: a token that "does not
  // resolve to a utility" is E-APPLY-UNKNOWN-UTILITY — the bootstrap answers that.
  test("a prototype-named prefix is not a utility (§26.8.2; impl#1 accepts it)", () => {
    for (const t of ["constructor-[1px]", "toString-[1px]", "__proto__-[1px]", "valueOf-[red]", "hasOwnProperty-[1px]"]) {
      expect(boot(t).kind).toBe("unknown");
    }
  });
});

// ---------------------------------------------------------------------------
// The reader and the printed sheet.
// ---------------------------------------------------------------------------
const run = (src) => frontEnd(mods, [{ path: "c.scrml", src }]);
const clean = (src) => {
  const r = run(src);
  expect(r.diags.map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return r.core;
};
const sheetOf = (core) => {
  const m = /<style>([\s\S]*?)<\/style>/.exec(mods.print.printProgram(core, "c.client.js", "scrml-runtime.js").html);
  return m ? m[1] : "";
};
/** `selector { body }` → body, from a sheet. */
const ruleBody = (css, sel) => {
  const i = css.indexOf(sel + " {");
  if (i < 0) return null;
  const open = css.indexOf("{", i);
  return css.slice(open + 1, css.indexOf("}", open)).trim();
};
const P = (css, body = "<p>x</p>") => `<program>\n    #{\n${css}\n    }\n    <main>${body}</main>\n</program>\n`;

function impl1Css(name, src) {
  const file = join(TMP, `${name}.scrml`);
  writeFileSync(file, src);
  const out = join(TMP, `${name}.dist`);
  const r = compileScrml({ inputFiles: [file], outputDir: out, write: true, log: () => {} });
  expect((r.errors ?? []).map((e) => e.message)).toEqual([]);
  return readFileSync(join(out, `${name}.css`), "utf8");
}

describe("§26.8.1 — `@apply` expands in place (css-syntax → print)", () => {
  // A rule per family; the bootstrap's printed rule must be impl#1's emitted rule, byte for byte.
  const RULES = [
    [".btn", "@apply px-4 py-2 rounded-md bg-blue-500 text-white;"],
    [".card", "@apply ring-2 shadow-lg;"],
    [".tw", "color: red; @apply bg-[#1da1f2] p-[3px] text-[var(--c)];"],
    [".mix", "@apply translate-x-4 rotate-45 blur-sm brightness-50 from-red-500 to-[var(--c)] bg-gradient-to-r;"],
    [".grid", "@apply grid grid-cols-3 gap-x-2 col-span-2 items-center justify-between;"],
    [".txt", "@apply font-sans text-2xl font-bold leading-tight tracking-wide uppercase truncate;"],
    [".box", "@apply w-1/2 max-w-7xl h-screen -mx-auto mx-auto border-t-2 border-red-500 rounded-t-lg opacity-75 z-10;"],
    [".anim", "@apply transition-colors duration-300 ease-in-out delay-150 ring-offset-2 ring-blue-500 outline-none;"],
    [".fx", "@apply backdrop-blur-md backdrop-opacity-50 drop-shadow-lg grayscale filter -hue-rotate-15 scale-110;"],
    [".arb", "@apply grid-cols-[auto_1fr_auto] content-['hi_there'] font-[550] ring-[red] col-span-[2] ease-[cubic-bezier(0.4,0,0.2,1)];"],
    [".last", "@apply p-4 p-2;"],
    [".empty", "@apply group not-prose; color: blue;"],
  ];

  test("each rule is impl#1's rule, byte for byte", () => {
    const css = RULES.map(([sel, body]) => `        ${sel} { ${body} }`).join("\n");
    // `-mx-auto` is not a utility: drop it for the clean compile (it is the unknown-token test below)
    const src = P(css.replace(" -mx-auto", ""));
    const mine = sheetOf(clean(src));
    const theirs = impl1Css("rules", src);
    for (const [sel] of RULES) {
      const a = ruleBody(mine, sel), b = ruleBody(theirs, sel);
      expect({ sel, body: a }).toEqual({ sel, body: b });
      expect(a).not.toBeNull();
      expect(a.includes("@apply")).toBe(false);
    }
  });

  test("declarations inline in source order, around the author's own (§26.8.1)", () => {
    const sheet = sheetOf(clean(P("        .a { color: red; @apply p-4 font-bold; margin: 0; }")));
    expect(ruleBody(sheet, ".a")).toBe("color: red; padding: 1rem; font-weight: 700; margin: 0;");
  });

  test("property-level last-wins: composing shorthands collapse, distinct setters survive (§26.8)", () => {
    const sheet = sheetOf(clean(P("        .c { @apply ring-2 shadow-lg; }\n        .f { @apply p-4; @apply p-2; }\n        .g { @apply p-4 p-4 p-4; }")));
    const c = ruleBody(sheet, ".c");
    expect(c.match(/box-shadow:/g).length).toBe(1);
    expect(c).toContain("--tw-ring-shadow:");
    expect(c).toContain("--tw-shadow:");
    // @apply vs @apply: the later expansion wins, across directives too
    expect(ruleBody(sheet, ".f")).toBe("padding: 0.5rem;");
    expect(ruleBody(sheet, ".g")).toBe("padding: 1rem;");
  });

  // §26.8 (ruling:user-voice-scrml.md-S486-apply-dedup-own-only): last-wins removes only declarations
  // that came from `@apply`; the author's own are kept, in source order, next to an `@apply` one for
  // the same property (the CSS cascade picks the later). impl#1 drops them (a filed divergence).
  test("the author's declarations are never deduplicated away (§26.8)", () => {
    const sheet = sheetOf(clean(P([
      "        .v { display: -webkit-box; display: flex; @apply p-4; }",
      "        .d { color: red; @apply text-white; }",
      "        .e { @apply text-white; color: red; }",
      "        .s { padding: 0; @apply p-4; padding-top: 3px; }",
      "        .m { @apply p-4; padding: 0; @apply p-2; }",
      "        .r { @apply ring-2; box-shadow: none; }",
    ].join("\n"))));
    expect(ruleBody(sheet, ".v")).toBe("display: -webkit-box; display: flex; padding: 1rem;");
    expect(ruleBody(sheet, ".d")).toBe("color: red; color: #ffffff;");
    expect(ruleBody(sheet, ".e")).toBe("color: #ffffff; color: red;");
    expect(ruleBody(sheet, ".s")).toBe("padding: 0; padding: 1rem; padding-top: 3px;");
    expect(ruleBody(sheet, ".m")).toBe("padding: 0; padding: 0.5rem;");
    const r = ruleBody(sheet, ".r");
    expect(r.endsWith("box-shadow: none;")).toBe(true);
    expect(r.match(/box-shadow:/g).length).toBe(2);
  });

  test("a rule with no `@apply` is not deduplicated (the reader's old reading)", () => {
    expect(ruleBody(sheetOf(clean(P("        .a { color: red; color: blue; }"))), ".a")).toBe("color: red; color: blue;");
  });

  // §26.8.1: `@apply` is "a declaration inside a rule body"; a rule's last declaration may end at
  // its `}` (the reader's declaration grammar, CSS Syntax §5.4.5). DISAGREEMENT (reported): impl#1's
  // CSS tokenizer reads a `;`-less last `@apply` on to the next `;`, swallowing the `}` and the rules
  // after it as tokens (E-APPLY-UNKNOWN-UTILITY on `}`, `.next`, …).
  test("comments between tokens, and a last `@apply` with no `;`", () => {
    const sheet = sheetOf(clean(P("        .a { @apply p-4 /* the pad */ m-2 }")));
    expect(ruleBody(sheet, ".a")).toBe("padding: 1rem; margin: 0.5rem;");
  });

  // r1 (review LOW-3): §26.8.1 "Each whitespace-separated token" — a newline or a tab separates too
  test("tokens split on any whitespace: newlines and tabs", () => {
    const sheet = sheetOf(clean(P("        .a { @apply p-4\n            m-2\tfont-bold\r\n  text-white; }")));
    expect(ruleBody(sheet, ".a")).toBe("padding: 1rem; margin: 0.5rem; font-weight: 700; color: #ffffff;");
  });

  test("the `@apply` class is an author class: the page compiles clean with it applied", () => {
    clean(P("        .btn { @apply px-4 py-2; }", `<button class="btn">Save</button>`));
  });
});

// ---------------------------------------------------------------------------
// The diagnostics.
// ---------------------------------------------------------------------------
const diagsOf = (css) => {
  const src = P(css);
  return run(src).diags.map((d) => ({ code: d.code, at: src.slice(d.span.start, d.span.end), message: d.message }));
};

describe("§26.8.2 / §26.8.3 — the E-APPLY-* codes", () => {
  test("E-APPLY-UNKNOWN-UTILITY: a token that resolves to no utility, at the `@apply` span", () => {
    const ds = diagsOf("        .x { @apply flexx; }");
    expect(ds.map((d) => [d.code, d.at])).toEqual([["E-APPLY-UNKNOWN-UTILITY", "@apply flexx"]]);
    expect(ds[0].message).toContain("`flexx` does not resolve to a known Tailwind utility");
  });

  test("E-APPLY-UNKNOWN-UTILITY carries the arbitrary-value reason (§34)", () => {
    const ds = diagsOf("        .x { @apply p-[1qq]; }");
    expect(ds.map((d) => d.code)).toEqual(["E-APPLY-UNKNOWN-UTILITY"]);
    expect(ds[0].message).toContain("(E-TAILWIND-001: invalid CSS unit `qq` in `1qq`)");
  });

  test("E-APPLY-VARIANT-UNSUPPORTED: a `:` outside `[…]`, before resolution", () => {
    const ds = diagsOf("        .y { @apply hover:bg-blue-500; }");
    expect(ds.map((d) => [d.code, d.at])).toEqual([["E-APPLY-VARIANT-UNSUPPORTED", "@apply hover:bg-blue-500"]]);
    expect(diagsOf("        .y { @apply bg-[url(http://x:y)]; }")).toEqual([]);
  });

  test("E-APPLY-NON-INLINABLE-UTILITY: prose (multi-rule) and space-* (combinator)", () => {
    expect(diagsOf("        .z { @apply prose; }").map((d) => [d.code, d.at])).toEqual([["E-APPLY-NON-INLINABLE-UTILITY", "@apply prose"]]);
    expect(diagsOf("        .z { @apply space-x-4; }").map((d) => d.code)).toEqual(["E-APPLY-NON-INLINABLE-UTILITY"]);
  });

  test("once per offending token; the good tokens of the directive do not fire", () => {
    const ds = diagsOf("        .w { @apply p-4 flexx hover:p-2 prose -mx-auto m-2; }");
    expect(ds.map((d) => d.code)).toEqual(["E-APPLY-UNKNOWN-UTILITY", "E-APPLY-VARIANT-UNSUPPORTED",
                                           "E-APPLY-NON-INLINABLE-UTILITY", "E-APPLY-UNKNOWN-UTILITY"]);
    expect(new Set(ds.map((d) => d.at))).toEqual(new Set(["@apply p-4 flexx hover:p-2 prose -mx-auto m-2"]));
  });

  test("each is an Error (§26.8.3 / §34)", () => {
    for (const c of ["E-APPLY-UNKNOWN-UTILITY", "E-APPLY-VARIANT-UNSUPPORTED", "E-APPLY-NON-INLINABLE-UTILITY"]) {
      expect(String(mods.severity.severityOf(c))).toBe("Error");
    }
  });

  test("malformed `@apply` is E-CSS-SYNTAX: no utility, a block, a `${}`", () => {
    expect(diagsOf("        .a { @apply; }").map((d) => d.code)).toEqual(["E-CSS-SYNTAX"]);
    expect(diagsOf("        .a { @apply /* none */ ; color: red; }").map((d) => d.code)).toEqual(["E-CSS-SYNTAX"]);
    expect(diagsOf("        .a { @apply p-4 { color: red; } }").map((d) => d.code)).toEqual(["E-CSS-SYNTAX"]);
    expect(diagsOf("        .a { @apply p-${x}; }").map((d) => d.code)).toEqual(["E-CSS-SYNTAX"]);
  });

  // r1 (review MED-1): two tokens whose quotes pair up across the space get past the reader's string
  // scan, then each token's value is an unterminated CSS string — refused per token (§26.4.1), never
  // printed as `width: calc(');` (which would swallow `.b`).
  test("an arbitrary value with an unbalanced quote or a `\\` is refused, E-TAILWIND-001 (§26.4.1)", () => {
    const ds = diagsOf("        .a { @apply w-[calc(')] h-[calc(')]; }\n        .b { color: red; }");
    expect(ds.map((d) => [d.code, d.at])).toEqual([
      ["E-APPLY-UNKNOWN-UTILITY", "@apply w-[calc(')] h-[calc(')]"],
      ["E-APPLY-UNKNOWN-UTILITY", "@apply w-[calc(')] h-[calc(')]"],
    ]);
    expect(ds[0].message).toContain("E-TAILWIND-001: a CSS string is never closed in `calc(')`");
    const bs = diagsOf("        .a { @apply w-[calc(1px\\)]; }");
    expect(bs.map((d) => d.code)).toEqual(["E-APPLY-UNKNOWN-UTILITY"]);
    expect(bs[0].message).toContain("E-TAILWIND-001: invalid character (backslash)");
  });

  // r2 (review MED-1r): a quoted `)` inside nested parens leaves `calc(` open read as CSS (§26.4.1
  // "Function arguments must have balanced parens"). With no `;` (§26.8.1's `;`-less last `@apply`)
  // the token used to pass and print `width: calc((')');`, swallowing `.b`; with `;` it was refused
  // only because the reader's paren-aware stop ran on past the `;`, naming the garbled token
  // `w-[calc((')')];`. Both forms are now one E-APPLY-UNKNOWN-UTILITY naming the token itself.
  test("a quoted paren inside nested parens is refused, with or without the `;` (§26.4.1)", () => {
    for (const tok of ["w-[calc((')')]", "w-[calc((\")\")]"]) {
      for (const semi of ["", ";"]) {
        const ds = diagsOf(`        .a { @apply ${tok}${semi} }\n        .b { color: red; }`);
        expect({ tok, semi, d: ds.map((d) => [d.code, d.at]) })
          .toEqual({ tok, semi, d: [["E-APPLY-UNKNOWN-UTILITY", `@apply ${tok}`]] });
        expect(ds[0].message).toContain("`@apply " + tok + "` — `" + tok + "` does not resolve");
        expect(ds[0].message).toContain("E-TAILWIND-001: unbalanced parens in `" + tok.slice(tok.indexOf("[") + 1, -1) + "`");
      }
    }
    // with the `;`, the rule's next declaration is read on as the rule's own
    const ds = diagsOf("        .a { @apply w-[calc((')')]; color: red; }\n        .b { color: red; }");
    expect(ds.map((d) => [d.code, d.at])).toEqual([["E-APPLY-UNKNOWN-UTILITY", "@apply w-[calc((')')]"]]);
  });

  // r1 (review LOW-1): an unterminated string in the directive is one report at its quote — the same
  // the reader gives a hand-written declaration value — not 7 E-APPLY-* on a token list read on
  // through the rest of the block.
  test("an unterminated string in an `@apply` is reported at its quote, as a declaration value's is", () => {
    // the block-level scan also misses the string's end, so the block's `#{` is reported as unclosed
    // too — for the hand-written declaration exactly the same (that scan is not `@apply`'s)
    const unclosed = [["E-CSS-SYNTAX", "#{"]];
    for (const [apply, q] of [["@apply w-[calc(1px\")];", "\""], ["@apply bg-[url('a\\')];", "'"]]) {
      const mine = diagsOf(`        .a { ${apply} }\n        .b { color: red; }`);
      expect(mine.map((d) => [d.code, d.at])).toEqual(unclosed.concat([["E-CSS-SYNTAX", q]]));
      expect(mine[1].message).toBe("this CSS string is never closed — close it with `" + q + "` on the same line");
    }
    const mine = diagsOf("        .a { @apply w-[calc(1px\")]; }\n        .b { color: red; }");
    const theirs = diagsOf("        .a { width: calc(1px\"); }\n        .b { color: red; }");
    expect(mine.map((d) => [d.code, d.at, d.message])).toEqual(theirs.map((d) => [d.code, d.at, d.message]));
  });

  test("an `@apply` outside a selector rule stays refused by name (§26.8.1 places it in a rule body)", () => {
    const ds = diagsOf("        @apply p-4;\n        .a { color: red; }");
    expect(ds.map((d) => [d.code, d.at])).toEqual([["E-BOOTSTRAP-UNSUPPORTED", "@apply"]]);
  });

  test("`@applyx` is another at-rule, not `@apply`", () => {
    expect(diagsOf("        .a { @applyx p-4; }").map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(diagsOf("        .a { @APPLYX p-4; }").map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });

  // r2: §26.8.1 — `@apply` is recognized in any letter case
  // (ruling:user-voice-scrml.md-S486-apply-case-insensitive). DISAGREEMENT (filed,
  // g-impl1-apply-uppercase-dropped-s486): impl#1 drops `@APPLY p-4;` silently.
  test("`@apply` in any letter case is `@apply` (§26.8.1)", () => {
    const sheet = sheetOf(clean(P([
      "        .a { @APPLY p-4; color: red; }",
      "        .b { @Apply px-2 text-white }",
      "        .c { @aPpLy p-4; @apply p-2; }",
    ].join("\n"))));
    expect(ruleBody(sheet, ".a")).toBe("padding: 1rem; color: red;");
    expect(ruleBody(sheet, ".b")).toBe("padding-left: 0.5rem; padding-right: 0.5rem; color: #ffffff;");
    // the dedup reads every letter case as `@apply`
    expect(ruleBody(sheet, ".c")).toBe("padding: 0.5rem;");
    // and every code the lowercase directive gets, it gets in any case
    expect(diagsOf("        .x { @APPLY flexx; }").map((d) => [d.code, d.at])).toEqual([["E-APPLY-UNKNOWN-UTILITY", "@APPLY flexx"]]);
    expect(diagsOf("        .x { @Apply hover:p-2; }").map((d) => d.code)).toEqual(["E-APPLY-VARIANT-UNSUPPORTED"]);
    expect(diagsOf("        .a { @APPLY p-4 { color: red; } }").map((d) => d.code)).toEqual(["E-CSS-SYNTAX"]);
    expect(diagsOf("        @APPLY p-4;\n        .a { color: red; }").map((d) => [d.code, d.at])).toEqual([["E-BOOTSTRAP-UNSUPPORTED", "@APPLY"]]);
  });
});
