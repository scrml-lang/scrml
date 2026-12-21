/**
 * `scrml fix --s66 --boot-reads` — the OPT-IN bootstrap reading of §66 declarations
 * (ruling:user-voice-scrml.md-S489-fix-s66-spike: "adopt the spike as opt-in"; ported from the S488 spike
 * s488-fix-s66-reads-spike @ 269b1fa90). compiler/src/commands/fix-s66.js s66DeclReads / s66DeclUseEvents,
 * compiler/src/commands/fix-s66-boot.js, compiler/src/commands/fix.js `--boot-reads`.
 *
 *   §B1 the flag gate: off = the default reading (the HALF_MIGRATED refusal, the bootstrap never consulted);
 *       on = the bootstrap reads what the default refuses, and nothing the default already decides moves
 *   §B2 flag on: the spike's decisions (each checked against the bootstrap's own front end in S488)
 *   §B3 flag on: §66.6.1 instances — s66ReadsNothing's instance names (aliases, `use` lists, bare `use`,
 *       whitespace / star / namespace tags)
 *   §B4 flag on: the #2325 HIGH shapes (a binder hidden in text impl#1 misreads) still refuse `v`
 *   §B5 the CLI: `--boot-reads` parsed, needs `--s66`, reaches fixS66; help names it
 *   §B6 the load cache: the key fix-s66-boot.js reports is the one the bundle cache used; it is a function
 *       of every bootstrap source (and impl#1), and of nothing else
 *   §B7 flag on: every fail-closed guard, each by its OWN refusal reason (S239 r1 MED-1 — a bare "refused"
 *       let impl#1's own backstops mask the loss of a guard: 10 of 16 reviewer mutants survived)
 *   §B8 a malformed bootstrap result (a stub parser): s66DeclReads refuses with a reason, never throws
 *       (S239 r1 LOW-1)
 */

import { describe, test, expect, beforeAll } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fixS66, S66_RULES } from "../../src/commands/fix-s66.js";
import * as FIX_S66 from "../../src/commands/fix-s66.js";
import { runFixCommand, parseFixArgs, applyFixRules } from "../../src/commands/fix.js";
import { bootParseFile, bootWhy, bootLoadStatus, bootCacheEntry, bootInputFiles, M2_BUNDLE_REL } from "../../src/commands/fix-s66-boot.js";
import { M2_MODULES } from "../../self-host-v2/slice-m2/harness.js";
import { MODULES, bundleInputFiles, SELF_HOST_V2 } from "../../self-host-v2/slice-m1/harness.js";

// The bootstrap parser is loaded once per process from the content-keyed bundle cache. A cache MISS (any
// compiler/src or self-host-v2 change) builds the bundle in a child process (~50 s, ~2.4 GB) — the load is
// done here, untimed by any one test.
beforeAll(() => {
  if (!bootParseFile()) throw new Error(`the bootstrap parser did not load: ${bootWhy()}`);
}, 600000);

const NO_TERMINATORS = S66_RULES.filter((r) => r !== "stmt-semi" && r !== "arm-comma");
const off = (src, opts = {}) => fixS66(src, { filePath: "t.scrml", rules: NO_TERMINATORS, ...opts });
const fix = (src, opts = {}) => fixS66(src, { filePath: "t.scrml", rules: NO_TERMINATORS, bootReads: true, ...opts });
const reasons = (r) => r.blockers.map((b) => b.reason).join("\n");
const wrapP = (body) => `<program>\n${body}\n</program>\n`;
const HALF = "may already hold a §66 declaration";

/** Flag on: run, assert no blockers, assert idempotent; return the output. */
function clean(src, opts) {
  const r = fix(src, opts);
  expect(r.blockers).toEqual([]);
  const r2 = fix(r.output, opts);
  expect(r2.output).toBe(r.output);
  expect(r2.blockers).toEqual([]);
  expect(r2.applied.filter((a) => a.rule !== "pre-migrate")).toEqual([]);
  return r.output;
}
/** Flag on: run, assert a blocker names `needle`. */
function blocked(src, needle, opts) {
  const r = fix(src, opts);
  expect(reasons(r)).toContain(needle);
  return r;
}
const twice = (src, opts) => { const r = fix(src, opts); const r2 = fix(r.output, opts); expect(r2.output).toBe(r.output); return r; };

describe("§B1 the flag gate", () => {
  const HALF_SRC = wrapP(`<b> = 5 + 3\nlet <c:int=@b/>\n<p id="c">\${@c}</p>`);

  test("off (the default): a half-migrated project's undecided `int` cell is refused — the bootstrap's reading is not used", () => {
    for (const opts of [{}, { bootReads: false }, { bootReads: "yes" }, { bootReads: 1 }]) {
      const r = off(HALF_SRC, opts);
      expect([opts, reasons(r)]).toEqual([opts, expect.stringContaining(HALF)]);
      expect(r.output).toBe(HALF_SRC);
    }
  });

  test("on: the bootstrap reads the opener — an `int` use — and the cell is `:int`", () => {
    expect(clean(HALF_SRC)).toContain("let <b:int=(5 + 3)/>");
  });

  test("on, where the default already clears (every §66 declaration reads nothing): the output is the default's, even where the bootstrap would not read a declaration clean", () => {
    // the default clears each (s66ReadsNothing: they read nothing); the bootstrap does NOT parse the first
    // three clean (`int|number` E-BOOTSTRAP-UNSUPPORTED, `Foo?` E-PARSE-TAG, a text body E-PARSE-DECL-BODY,
    // measured S489) — it is not consulted, so the flag cannot turn a decision into a refusal
    const srcs = [
      wrapP(`<n> = 5\nlet <c:int|number=1/>\n<p>\${@n}</p>`),
      wrapP(`<n> = 5\nlet <c:Foo?=not/>\n<p>\${@n}</p>`),
      wrapP(`<n> = 5\n<c:int=1>text</c>\n<p>\${@n}</p>`),
      wrapP(`type Cfg:enum = { min, max }\n<n> = 5\nlet <k:Cfg=Cfg.max/>\n<p>\${@n}</p>`),
      wrapP(`<n> = 5\nlet <s:string="x"/>\nlet <t:int=1/>\n<p>\${@n}</p>`),
      wrapP(`type Order:enum = { Draft, Placed }\n<customer> = 0\n<order:Order=.Draft single reset-on=[@customer]>\n  <Draft rule=.Placed/>\n  <Placed rule=.Draft/>\n</>\n<p>\${@customer}</p>`),
    ];
    for (const src of srcs) {
      const a = off(src);
      const b = fix(src);
      expect([src, b.output, reasons(b)]).toEqual([src, a.output, reasons(a)]);
      expect(reasons(a)).not.toContain(HALF);
    }
  });

  test("the bootstrap is loaded only when its reading is used — never with the flag off, nor with it on where the default clears or no §66 declaration stands (a fresh process)", () => {
    const run = (src, bootReads) => {
      const code = `const { fixS66, S66_RULES } = await import(${JSON.stringify(join(import.meta.dir, "../../src/commands/fix-s66.js"))});
const { bootLoadStatus } = await import(${JSON.stringify(join(import.meta.dir, "../../src/commands/fix-s66-boot.js"))});
fixS66(${JSON.stringify(src)}, { filePath: "/x/t.scrml", rules: S66_RULES.filter((r) => r !== "stmt-semi" && r !== "arm-comma"), bootReads: ${bootReads} });
process.stdout.write(JSON.stringify(bootLoadStatus() === null));`;
      const p = Bun.spawnSync([process.execPath, "-e", code], { stdout: "pipe", stderr: "pipe" });
      return p.stdout.toString().trim().split("\n").pop();
    };
    expect(run(HALF_SRC, false)).toBe("true");
    expect(run(wrapP(`<n> = 5\nlet <c:int|number=1/>\n<p>\${@n}</p>`), true)).toBe("true");
    expect(run(wrapP(`<b> = 5 + 3\n<p>\${@b}</p>`), true)).toBe("true");
    expect(run(HALF_SRC, true)).toBe("false"); // control: the reading is used — loaded
  }, 120000);

  test("on, a project with no §66 declaration: identical to off", () => {
    for (const src of [wrapP(`<b> = 5 + 3\n<p>\${@b}</p>`), wrapP(`<v> = 1\n<p>\${@v}</p>\n\${ function h(s) { const v = 2; return v } }`)]) {
      const a = off(src);
      const b = fix(src);
      expect([b.output, reasons(b)]).toEqual([a.output, reasons(a)]);
    }
  });

  test("on, a declaration the bootstrap does not parse clean: the default's refusal stands, the reason appended", () => {
    const r = blocked(wrapP(`<b> = 5 + 3\nlet <c:int(>0)=@b/>\n<p>\${@c}</p>`), HALF);
    expect(reasons(r)).toContain("the bootstrap does not parse the §66 declaration at offset");
    expect(r.output).toContain("<b> = 5 + 3");
  });

  test("s66DeclReads fails closed without a parser", () => {
    expect(FIX_S66.s66DeclReads([{ path: "/x/t.scrml", source: "let <c:int=@b/>\n" }], null).ok).toBe(false);
  });
});

describe("§B2 flag on — the spike's decisions", () => {
  test("(was NEGATIVE r2 MED-A cases7) an `int` reader the bootstrap reads decides the cell `:int`; one it does not parse clean keeps the refusal", () => {
    for (const t of ["int", "int|not", "integer"]) {
      for (const reader of [`let <c:${t}=@b/>`, `<c:${t}=(@b + 1)/>`, `let <c:${t}=(\n  @b * 2\n)/>`]) {
        const src = wrapP(`<b> = 5 + 3\n${reader}\n<p id="c">\${@c}</p>`);
        expect([reader, clean(src)]).toEqual([reader, expect.stringContaining("let <b:int=(5 + 3)/>")]);
      }
    }
    for (const t of ["int(>0)", "(int|not)"]) {
      const src = wrapP(`<b> = 5 + 3\nlet <c:${t}=@b/>\n<p id="c">\${@c}</p>`);
      expect(blocked(src, HALF).output).toBe(src);
    }
    // an `int` use read from the opener and a float write — refused, named
    const src = wrapP(`<a> = 5\nlet <c:int=@a/>\n<button onclick=\${@a = 2.5}>x</button>\n<p>\${@c}</p>`);
    expect(blocked(src, "a write whose value is not provably an integer").output).toBe(src);
  });

  test("a `number` opener is a neutral use (`:number`); `int | number` is not read (refused); an opener in a comment is read (raw text — `:int`, type-safe)", () => {
    expect(clean(wrapP(`<b> = 5 + 3\nlet <c:number=@b/>\n<p>x</p>`))).toContain("let <b:number=(5 + 3)/>");
    expect(blocked(wrapP(`<b> = 5 + 3\nlet <c:int|number=@b/>\n<p>x</p>`), HALF).output).toContain("<b> = 5 + 3");
    for (const reader of ["// let <c:int=@b/>", "/* <c:int=@b/> */"]) {
      expect(fix(wrapP(`<b> = 5 + 3\n${reader}\n<p>x</p>`)).output).toContain("let <b:int=(5 + 3)/>");
    }
  });

  test("(was r3 HIGH-A / HIGH-B) a newline after the reader's `=`, a prose `/*` before it — read: `:int`, run 1 and run 2", () => {
    let r = twice(wrapP(`<a> = 5\n<b> = @a + 1\n<b2> = 5 + 3\nlet <c:int=\n  (@b)/>\nlet <d:int=\n  @b2/>\n<p id="c">\${@c}\${@d}</p>`));
    expect(r.output).toContain("<a:int=5/>\nlet <b:int=(@a + 1)/>\nlet <b2:int=(5 + 3)/>");
    r = twice(wrapP(`<a> = 5\n<b> = @a + 1\n<p>glob /* all</p>\nlet <c:int=@b/>\n<p id="c">\${@c}</p>`));
    expect(r.output).toContain("<a:int=5/>\nlet <b:int=(@a + 1)/>");
  });

  test("classified positions: an `int` sink through `??` / a ternary branch; `/` number-only; a comparison neutral; a non-integer product neutral; an edge through a legacy cell", () => {
    expect(clean(wrapP(`<b> = 5\nlet <c:int=(@b ?? 0)/>\n<p>\${@c}</p>`))).toContain("<b:int=5/>");
    expect(clean(wrapP(`<b> = 5\n<f> = true\nlet <c:int=(@f ? @b : 0)/>\n<p>\${@c}</p>`))).toContain("<b:int=5/>");
    expect(clean(wrapP(`<b> = 5\nlet <c:number=(10 / @b)/>\n<p>\${@c}</p>`))).toContain("<b:number=5/>");
    expect(clean(wrapP(`<b> = 5\nlet <c:bool=(@b > 2)/>\n<p>\${@c}</p>`))).toContain("<b:number=5/>");
    expect(clean(wrapP(`<b> = 5\nlet <c:number=(@b * 1.5)/>\n<p>\${@c}</p>`))).toContain("<b:number=5/>");
    expect(clean(wrapP(`<b> = 5\n<d> = @b + 1\nlet <c:int=@d/>\n<p>\${@c}</p>`))).toContain("<b:int=5/>\nlet <d:int=(@b + 1)/>");
  });

  test("an `int` use and a number-only use, both in §66 text — refused, both named", () => {
    const r = fix(wrapP(`<b> = 5\nlet <c:int=@b/>\nlet <h:number=(@b / 2)/>\n<p>\${@c}\${@h}</p>`));
    expect(reasons(r)).toContain("an operand of `/`");
    expect(reasons(r)).toContain("a position typed `int`");
    expect(r.output).toContain("<b> = 5");
  });

  test("an UNTYPED §66 declaration reading the cell — its type is inferred from the value: refused", () => {
    const r = blocked(wrapP(`<b> = 5 + 3\nlet <c=@b/>\n<p>\${@c}</p>`), "flows into the untyped §66 declaration `c`");
    expect(r.output).toContain("<b> = 5 + 3");
  });

  test("unclassified positions refuse the cell: a non-`reset-on` modifier, an engine state-child", () => {
    const engine = (extra) => wrapP(`type Order:enum = { Draft, Placed }\n<customer> = 0\n<order:Order=.Draft single reset-on=[@customer]${extra}>\n  <Draft rule=.Placed/>\n  <Placed rule=.Draft/>\n</>\n<p>\${@customer}</p>`);
    let r = blocked(engine(" label=@customer"), "the `label=` modifier of a §66 declaration");
    expect(r.output).toContain("<customer> = 0");
    r = blocked(wrapP(`type Order:enum = { Draft, Placed }\n<customer> = 0\n<order:Order=.Draft single reset-on=[@customer]>\n  <Draft rule=.Placed>\${@customer}</Draft>\n  <Placed rule=.Draft/>\n</>\n<p>\${@customer}</p>`), "an engine state-child / watchdog of a §66 declaration");
    expect(r.output).toContain("<customer> = 0");
    // a §66 value the bootstrap reads is classified — an operand of `/` is number-only
    expect(fix(engine("") .replace("</>\n", `</>\n<half:number=(@customer / 2)/>\n`)).output).toContain("let <customer:number=0/>");
  });

  test("a §66 declaration of the cell's own name — which one `@x` names is not resolved: refused", () => {
    const r = fix(wrapP(`<b> = 5\n<page>\n<b:int=1/>\n</page>\n<p>\${@b}</p>`));
    expect(r.output).not.toContain("<b:number=");
    expect(r.output).not.toContain("let <b:int=5/>");
  });

  test("another file's §66 reader: read too — one that IMPORTS the cell is a use of it; one the bootstrap does not parse clean keeps the project-wide refusal", () => {
    const legacySrc = wrapP(`<a> = 5\n<p>\${@a}</p>`);
    for (const lib of ["let <c:int=\n  (@a)/>\n", "<p>glob /* all</p>\nlet <c:int=@a/>\n"]) {
      expect(fix(legacySrc, { auxSources: { "lib.scrml": lib } }).output).toContain("<a:number=5/>");
    }
    const r = fix(legacySrc, { auxSources: { "lib.scrml": "let <c:int(>0)=(@a)/>\n" } });
    expect(r.output).toBe(legacySrc);
    expect(reasons(r)).toContain(HALF);
    const exp = `<program>\n\${ export <a> = 5 }\n<p>\${@a}</p>\n</program>\n`;
    expect(fix(exp, { auxSources: { "lib.scrml": `\${ import { a } from "./t.scrml" }\nlet <c:int=@a/>\n` } }).output).not.toMatch(/<a:number=/);
  });
});

describe("§B3 flag on — §66.6.1 instances (s66ReadsNothing's instance names)", () => {
  const STRUCT = `<card:struct>\n<a:int=0/>\n</card>`;
  const notNumber = (label, r) => {
    expect([label, r.output]).toEqual([label, expect.not.stringContaining("<b:number=")]);
    expect([label, r.output]).toEqual([label, expect.stringContaining("<b> = 5")]);
  };

  test("an instance's attribute is that field's initializer — `<card a=@b/>` (every tag form) refuses `b`, both modes", () => {
    for (const inst of [`<card a=@b/>`, `<*card a=@b/>`, `<card a=@b></card>`, `<card a=(@b + 1)/>`, `<card a={@b}/>`, `<card a=1>\${@b}</card>`, `< card a=@b/>`, `<\ncard a=@b/>`, `<* card a=@b/>`]) {
      for (const allowNonCompiling of [false, true]) notNumber(inst, fix(wrapP(`<b> = 5\n${STRUCT}\n${inst}\n<p>\${@b}</p>`), { allowNonCompiling }));
    }
    // the declaration itself reads `@c`: `c` decided from it, `b` still refused
    const r = fix(wrapP(`<b> = 5\n<c> = 1\n<card:struct>\n<a:int=@c/>\n</card>\n<card a=@b/>\n<p>\${@b}</p>`));
    notNumber("reads c", r);
    expect(r.output).toContain("<c:int=1/>");
  });

  test("an instance under another name — a local `export { card as tile }`, a `use … { card as tile }` list, a bare `use` — refuses `b`", () => {
    const cases = [
      ["export alias", `${STRUCT}\n\${ export { card as tile } }\n<b> = 5\n<tile a=@b/>\n<p>\${@b}</p>`],
      ["use list alias", `use scrml:ui {\n  Button,\n  card as tile\n}\n<b> = 5\n<c> = 1\nlet <k:int=@c/>\n<tile a=@b/>\n<p>\${@b}</p>`],
      // the list read from the raw text only (impl#1 holds no `use` here, so nothing marks `bare`): the
      // names alone make `tile` an instance (useBindings reads comments too — over-reading refuses more)
      ["use list, text only", `// use scrml:ui { card as tile }\n<b> = 5\n<c> = 1\nlet <k:int=@c/>\n<tile a=@b/>\n<p>\${@b}</p>`],
      ["bare use", `use scrml:ui\n<b> = 5\n<c> = 1\nlet <k:int=@c/>\n<Widget a=@b/>\n<p>\${@b}</p>`],
      ["bare use body", `use scrml:ui\n<b> = 5\n<c> = 1\nlet <k:int=@c/>\n<Widget>\${@b}</Widget>\n<p>\${@b}</p>`],
    ];
    for (const [label, body] of cases) {
      for (const allowNonCompiling of [false, true]) notNumber(label, fix(wrapP(body), { allowNonCompiling }));
    }
  });

  test("controls: an instance whose values read nothing, an HTML tag after a bare `use` — `b` decided", () => {
    expect(fix(wrapP(`<b> = 5\n<c> = 1\nlet <k:int=@c/>\n${STRUCT}\n<card a=1/>\n<p>\${@b}</p>`)).output).toContain("<b:number=5/>");
    expect(fix(wrapP(`use scrml:ui\n<b> = 5\n<c> = 1\nlet <k:int=@c/>\n<Widget a=1/>\n<p>\${@b}</p>`)).output).toContain("<b:number=5/>");
  });
});

describe("§B4 flag on — the #2325 HIGH shapes (a binder hidden in text impl#1 misreads) still refuse `v`", () => {
  // the same shapes as fix-s66.test.js §38j, in a project the bootstrap reads: `w` decided `:int` from the
  // §66 reader (the flag's path ran), `v` refused by the superset reading (hiddenDecls — both modes)
  const P = (b) => `<program>\n<v> = 1\n<w> = 3\nlet <k:int=@w/>\n<p>\${@v}</p>\n${b}\n</program>\n`;
  const F = (s) => P(`\${ function h(s) { ${s} } }`);
  const HIDDEN = "a declaration of `v` may be hidden inside the text of the statement";
  const cases = [
    ["esc-slash-x-paren-c", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const v = 2; return v`)],
    ["esc-slash-x-brack-c", F(String.raw`if (s) { s.trim() } /\/x\[/.test(s) ; const v = 2; return v`)],
    ["nl-esc-slash-quote-c", F("if (s) { s.trim() } /\\/'/.test(s)\n const v = 2\n return v")],
    ["r10-close-then-esc", F(String.raw`if (s) { if (s) { s.trim() } /\/x\(/.test(s) ; s.trim() } const v = 2; return v`)],
    ["esc_x_paren_let", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; let v = 2; return v`)],
    ["esc_x_paren_fn", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; fn v() { return 1 }`)],
    ["nl_esc_dq", F("if (s) { s.trim() } /\\/\"/.test(s)\n let v = 2\n return v")],
    ["file_esc_x_paren", P("${" + String.raw` if (@v) { @v } /\/x\(/.test("a") ; const v = 2 }`)],
    ["declarator list", F(String.raw`if (s) { s.trim() } /\/x\(/.test(s) ; const a = 1, v = 2; return v`)],
  ];

  test("each shape: `v` refused (never written), both modes; `w` decided from the §66 reader", () => {
    for (const [label, src] of cases) {
      for (const twin of [false, true]) {
        const r = fixS66(src, { rules: NO_TERMINATORS, filePath: "/x/app.scrml", allowNonCompiling: twin, auxSources: {}, bootReads: true });
        expect([label, twin, /<v[:=]/.test(r.output)]).toEqual([label, twin, false]);
        expect([label, twin, r.output.includes("<v> = 1")]).toEqual([label, twin, true]);
        expect([label, twin, reasons(r)]).toEqual([label, twin, expect.stringContaining(HIDDEN)]);
        expect([label, twin, r.output]).toEqual([label, twin, expect.stringContaining("<w:int=3/>")]);
      }
    }
  });
});

describe("§B5 the CLI", () => {
  test("parseFixArgs: `--boot-reads` sets bootReads; it needs `--s66`; off by default", () => {
    expect(parseFixArgs(["x", "--s66"]).bootReads).toBe(false);
    expect(parseFixArgs(["x", "--s66", "--boot-reads"]).bootReads).toBe(true);
    expect(parseFixArgs(["x", "--boot-reads", "--s66", "--write"]).bootReads).toBe(true);
    expect(() => parseFixArgs(["x", "--boot-reads"])).toThrow("--boot-reads is only for --s66");
  });

  test("`scrml fix --s66 --dry-run` on a half-migrated project: refused without the flag, decided with it (and the flag reaches fixS66 through applyFixRules)", () => {
    const dir = mkdtempSync(join(tmpdir(), "scrml-fix-boot-"));
    try {
      const file = join(dir, "app.scrml");
      const src = `<program>\n<b> = 5 + 3\nlet <c:int=@b/>\n<p id="c">\${@c}</p>\n</program>\n`;
      writeFileSync(file, src);
      // the rule run itself (the CLI refuses this file at its does-it-compile gate: §66 text)
      expect(applyFixRules(file, src, file, parseFixArgs([file, "--s66"])).r.output).toBe(src);
      expect(applyFixRules(file, src, file, parseFixArgs([file, "--s66", "--boot-reads"])).r.output).toContain("let <b:int=(5 + 3)/>");
      for (const flags of [[], ["--boot-reads"]]) {
        const o = { out: [], err: [] };
        runFixCommand([dir, "--s66", "--dry-run", ...flags], { out: (x) => o.out.push(x), err: (x) => o.err.push(x) });
        expect(readFileSync(file, "utf8")).toBe(src);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the help text names `--boot-reads` and the real cache location (bundle-cache.js cacheDir: the override, then $XDG_CACHE_HOME, then ~/.cache)", () => {
    const o = [];
    runFixCommand(["--help"], { out: (x) => o.push(x), err: () => {} });
    const help = o.join("\n").replace(/\s+/g, " ");
    expect(help).toContain("--boot-reads");
    expect(help).toContain("in $SCRML_BOOT_CACHE_DIR if set, else $XDG_CACHE_HOME/scrml/boot-bundle, else ~/.cache/scrml/boot-bundle");
  });
});

describe("§B6 the load cache", () => {
  test("the key fix-s66-boot.js reports is the key the bundle cache used for this load", () => {
    const st = bootLoadStatus();
    expect(st).not.toBeNull();
    if (process.env.SCRML_TEST_BUNDLE_CACHE === "0" || process.env.SCRML_BUNDLE_CACHE === "0") return; // cache off: no key
    const e = bootCacheEntry();
    expect(e.key).toBe(st.key);
    expect(e.file).toBe(join(e.dir, e.key + ".json"));
  });

  test("the input files are the slice-m2 bundle and every M2 module (what the bundle cache keys)", () => {
    const root = join(SELF_HOST_V2, "..", "..");
    const mine = bootInputFiles(root);
    expect(mine).toEqual(bundleInputFiles(join(SELF_HOST_V2, "slice-m2", "bundle.scrml"), M2_MODULES));
    expect(mine.length).toBeGreaterThan(MODULES.length + 1);
  });

  // a fake repo tree: the key changes when any bootstrap source the bundle reads (or impl#1) changes, and
  // does not change for a file outside the key
  test("invalidation: an edit to the bundle, an M2 module, a top-level self-host-v2 source or impl#1 is a new key; a doc edit is not", () => {
    const root = mkdtempSync(join(tmpdir(), "scrml-fix-boot-key-"));
    try {
      const put = (rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
      put(M2_BUNDLE_REL, "<program/>\n");
      for (const m of M2_MODULES) put(join("compiler", "self-host-v2", m), `// ${m}\n`);
      put(join("compiler", "self-host-v2", "loose.scrml"), "// a top-level source\n");
      put(join("compiler", "src", "api.js"), "// impl#1\n");
      put(join("docs", "x.md"), "doc\n");
      const key = () => bootCacheEntry(root).key;
      let k = key();
      expect(key()).toBe(k); // stable
      const edits = [
        [M2_BUNDLE_REL, true],
        [join("compiler", "self-host-v2", "parse.scrml"), true],
        [join("compiler", "self-host-v2", M2_MODULES[M2_MODULES.length - 1]), true],
        [join("compiler", "self-host-v2", MODULES[0]), true],
        [join("compiler", "self-host-v2", "loose.scrml"), true],
        [join("compiler", "src", "api.js"), true],
        [join("docs", "x.md"), false],
      ];
      for (const [rel, changes] of edits) {
        writeFileSync(join(root, rel), readFileSync(join(root, rel), "utf8") + "// edit\n");
        const k2 = key();
        expect([rel, k2 !== k]).toEqual([rel, changes]);
        k = k2;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("§B7 flag on — every fail-closed guard, by its own reason", () => {
  // `@b` is the undecided `int`-valued cell; each case asserts the reason THIS guard gives (a cell's
  // refusal names its first unclear use; a project-wide refusal appends s66DeclReads' `why`)
  const P = (body) => wrapP(`<b> = 5\n${body}\n<p>\${@b}</p>`);
  const refusedFor = (src, needle, opts) => {
    const r = fix(src, opts);
    expect(r.output).toContain("<b> = 5");
    expect(r.output).not.toMatch(/<b:(int|number)=5\/>/); // the cell (a child field `b` is not it)
    expect(reasons(r)).toContain(needle);
    return r;
  };

  test("a typed attribute outside a `<`-led opener — the attribute alone, before or after its instance (reviewer cases9 T-typed-attr-inst)", () => {
    const WHY = "a typed attribute outside a `<`-led §66 opener (its instances' values are not read here)";
    for (const body of [
      "<swatch n:int=0/>\n<swatch n=@b/>\nlet <k:number=@b/>",
      "let <k:number=@b/>\n<swatch n:int=0/>\n<swatch n=@b/>",
      "<swatch n:int=0/>\nlet <k:number=@b/>",
    ]) refusedFor(P(body), WHY);
  });

  test("a §66 declaration with typed attributes — its own, or a child field's (reviewer cases9 T-decl-attrs-inst)", () => {
    const WHY = "a §66 declaration with typed attributes (its instances' values are not read here)";
    refusedFor(P("let <card:int=1 n:int=0/>\n<card n=@b/>\nlet <k:number=@b/>"), WHY);
    refusedFor(P("let <card:int=1 n:int=0/>\nlet <k:number=@b/>"), WHY);
    refusedFor(P("<card:struct>\n<a:int=0 n:int=1/>\n</card>\nlet <k:number=@b/>"), WHY);
  });

  test("an opener / a declaration / an instance the scanner does not close (raw text — a comment in another file is read too)", () => {
    const lib = (text) => ({ auxSources: { "/x/lib.scrml": text } });
    refusedFor(P("let <k:number=@b/>"), "/x/lib.scrml: a §66 opener the scanner does not close", lib("// let <q:int=(1/>\n"));
    refusedFor(P("let <k:number=@b/>"), "/x/lib.scrml: a §66 declaration the scanner does not close", lib("// <card:struct>\n"));
    // an instance's opener; an instance's body
    refusedFor(P("<card:int=0/>\nlet <k:number=@b/>"), "/x/lib.scrml: an instance of a §66 declaration the scanner does not close", lib("// <card a=(1\n"));
    refusedFor(P("<card:int=0/>\nlet <k:number=@b/>"), "/x/lib.scrml: an instance of a §66 declaration the scanner does not close", lib("// <card a=1>\n"));
  });

  test("a parse with an error: the codes named", () => {
    refusedFor(P("<card:struct>\n<let:int=0/>\n</card>\nlet <k:number=@b/>"), "does not parse the §66 declaration at offset 18 clean (E-DECL-LET-IN-OPENER)");
  });

  test("a §66 declaration in a file impl#1 does not read — named, ahead of the generic unreadable-file refusal", () => {
    // impl#1's front end overflows its stack on this file (no tree); the bootstrap reads its declaration
    const DEEP = "let <q:int=1/>\n" + "<div>".repeat(20000) + "</div>".repeat(20000) + "\n";
    const r = refusedFor(P("let <k:int=@b/>"), "a §66 declaration in a file impl#1 does not read (/x/other.scrml)", { scanSources: { "/x/other.scrml": DEEP } });
    expect(reasons(r)).not.toContain("a file impl#1 cannot read or resolve may use it");
  });

  // s489-fix-s66-fu2 (#2346 r1 LOW-2): one file given twice — two keys naming it (`/x/o.scrml` + `o.scrml`, a
  // `..` path), or a scanned file a project file shadows — with different texts: refused (the declaration's
  // offsets came from one text and the caller's slices from the other; flag on wrote `<b:number=5/>`)
  test("one file given two texts (aux / scan keys naming one absolute path) — refused; the same text twice reads once", () => {
    const APP = wrapP("<b> = 5\n<p>${@b}</p>");
    const A = "<program>\nlet <k:number=@b/>\n</program>\n";
    const B = "<program>\nlet <k:int=@b   />\n</program>\n";
    const WHY = "/x/o.scrml: two project entries name this file with different texts";
    for (const [label, o] of Object.entries({
      "aux rel + abs": { auxSources: { "/x/o.scrml": A, "o.scrml": B } },
      "aux rel + abs, reversed": { auxSources: { "o.scrml": B, "/x/o.scrml": A } },
      "aux + scan": { auxSources: { "/x/o.scrml": A }, scanSources: { "/x/o.scrml": B } },
      "scan rel + abs": { scanSources: { "/x/o.scrml": A, "o.scrml": B } },
      "a `..` path": { auxSources: { "/x/o.scrml": A, "/x/y/../o.scrml": B } },
    })) {
      const r = fix(APP, { filePath: "/x/app.scrml", ...o });
      expect([label, r.output.includes("<b> = 5"), reasons(r)]).toEqual([label, true, expect.stringContaining(WHY)]);
    }
    // the same text under several keys: one file, read once — decided as from one key
    const one = fix(APP, { filePath: "/x/app.scrml", auxSources: { "/x/o.scrml": A } });
    const two = fix(APP, { filePath: "/x/app.scrml", auxSources: { "/x/o.scrml": A, "o.scrml": A }, scanSources: { "/x/y/../o.scrml": A } });
    expect(one.output).toContain("<b:number=5/>");
    expect(two.output).toBe(one.output);
    expect(reasons(two)).toBe(reasons(one));
  });

  // s489-fix-s66-fu2 (#2346 r1): ~7,000–8,500-deep markup in a scanned file — impl#1's front end builds a tree, a
  // walker over it then overflowed the stack and fixS66 THREW (RangeError). Every depth now refuses, both modes.
  test("deep markup in a scanned file: never a throw — the cell is refused at every depth, flag off and on", () => {
    const APP = P("let <k:int=@b/>");
    for (const n of [5000, 6500, 7000, 7500, 8000, 8500, 9000, 10000, 12000, 20000, 40000, 80000]) {
      const DEEP = "let <q:int=1/>\n" + "<div>".repeat(n) + "</div>".repeat(n) + "\n";
      for (const bootReads of [false, true]) {
        let r;
        expect(() => { r = fixS66(APP, { filePath: "/x/app.scrml", rules: NO_TERMINATORS, auxSources: {}, scanSources: { "/x/other.scrml": DEEP }, bootReads }); }).not.toThrow();
        // refused, or — only with the flag, when the bootstrap reads the deep file clean — decided right: nothing
        // there reads `@b`, and `let <k:int=@b/>` makes it `:int` (S489: a CI-dependent depth reached each branch)
        const refused = r.output.includes("<b> = 5") && !/<b:(int|number)=5\/>/.test(r.output);
        const decided = bootReads && r.output.includes("<b:int=5/>") && !r.output.includes("<b> = 5");
        expect([n, bootReads, refused || decided]).toEqual([n, bootReads, true]);
      }
    }
    // s489-fix-s66-fu3-r3: no assertion on WHICH refusal reason a depth gives — whether impl#1's walk overflows
    // depends on the process's stack / JIT state (the S489 overflow-reason assertion failed alone under -t at
    // c7b928421 too). The pin that matters — a real read hidden in the deep file still refuses — is the next test.
  }, 120000);

  // s489-fix-s66-fu3-r3 (#2368 r2 item 7): the deep scanned file holds a REAL read of the cell —
  // `let <q:number=(@b / 2)/>` (`@b` read as a number; `let <k:int=@b/>` reads it as an int) — at its top and in the
  // innermost element: refused at every depth, flag off and on, whichever reader (impl#1's tree, its overflow
  // guard, the bootstrap) answers
  test("deep markup in a scanned file that READS the cell: refused at every depth, flag off and on", () => {
    const APP = P("let <k:int=@b/>");
    for (const n of [5000, 6500, 7000, 7500, 8000, 8500, 9000, 10000, 12000, 20000, 40000, 80000]) {
      for (const [where, DEEP] of [
        ["top", "let <q:number=(@b / 2)/>\n" + "<div>".repeat(n) + "</div>".repeat(n) + "\n"],
        ["inside", "<div>".repeat(n) + "let <q:number=(@b / 2)/>" + "</div>".repeat(n) + "\n"],
      ]) for (const bootReads of [false, true]) {
        let r;
        expect(() => { r = fixS66(APP, { filePath: "/x/app.scrml", rules: NO_TERMINATORS, auxSources: {}, scanSources: { "/x/other.scrml": DEEP }, bootReads }); }).not.toThrow();
        expect([n, where, bootReads, r.output.includes("<b> = 5"), /<b:(int|number)=5\/>/.test(r.output)]).toEqual([n, where, bootReads, true, false]);
      }
    }
  }, 240000);

  test("a §66 declaration also declares the cell's name (a child field `b`)", () => {
    refusedFor(P("<card:struct>\n<b:int=0/>\n</card>\nlet <k:int=@b/>"), "a §66 declaration also declares `b` (which declaration `@b` names is not resolved here)");
  });

  test("coverage: a mention the parse does not read — a quoted value", () => {
    refusedFor(P(`let <k:string="@b"/>`), "a mention inside a §66 declaration the bootstrap's parse does not account for (line 3)");
  });

  test("a read in a child field's `renders` markup", () => {
    refusedFor(P(`<card:struct>\n<a:int=0/> renders <p>\${@b}</p>\n</card>\nlet <k:number=@b/>`), "the `renders` markup of a §66 declaration (line 3)");
  });

  test("an instance after a bare `use`: its extent's read is unclear (coverage), not impl#1's plain attribute", () => {
    refusedFor(P(`use scrml:ui\n<c> = 1\nlet <k:int=@c/>\n<Widget a=@b/>`), "a mention inside a §66 declaration the bootstrap's parse does not account for (line 6)");
    // every §66 declaration reads nothing, but the `Widget` instance after the bare `use` may pass `@b` into
    // a typed field: the default (s66ReadsNothing) does not clear the project — off: the HALF_MIGRATED
    // refusal; on: the bootstrap reads it, the instance's read unclear
    const nothing = P(`use scrml:ui\nlet <k:int=1/>\n<Widget a=@b/>`);
    const r = off(nothing);
    expect(r.output).toContain("<b> = 5");
    expect(reasons(r)).toContain(HALF);
    refusedFor(nothing, "a mention inside a §66 declaration the bootstrap's parse does not account for (line 5)");
  });

  test("a unary operator other than `-` is neutral: `!@b` in a `bool` / an `int` position decides nothing — `b` is `:number`", () => {
    for (const reader of ["let <f:bool=(!@b)/>", "let <f:int=(!@b)/>"]) {
      expect([reader, clean(P(reader))]).toEqual([reader, expect.stringContaining("<b:number=5/>")]);
    }
    // control: `-` carries the position's type
    expect(clean(P("let <f:int=(-@b)/>"))).toContain("<b:int=5/>");
  });

  // s489-fix-s66-fu3 (#2356 item 7, #2346 r0 LOW-2 — the narrow rule): the bootstrap parses `(b)` clean in
  // isolation (a `Name`), its analyzer would reject it (E-SCOPE-001 / E-NAME-COLLIDES-STATE); which binding a bare
  // name equal to a cell's name reads is not resolved here, so that cell is refused (it was decided `:number`)
  test("a bare name equal to a cell's name in a §66 declaration (`let <k:int=(b)/>`) refuses that cell — any position", () => {
    const WHY = "a bare `b` read in a §66 declaration (a cell's name — which binding it reads is not resolved here) (line 3)";
    for (const body of [
      "let <k:int=(b)/>",
      "let <k:int=(b + 1)/>",
      "let <k:number=(b / 2)/>",
      "let <k:int=(@b + b)/>",
      "let <k:int=(f(b))/>",
      "let <k:int=(o.x ? b : 1)/>",
      "<card:struct>\n<a:int=(b)/>\n</card>",
    ]) refusedFor(P(body), WHY);
    // flag off: the HALF_MIGRATED refusal, as before
    expect(reasons(off(P("let <k:int=(b)/>")))).toContain(HALF);
  });

  test("controls: a bare name that is no cell's name, a member named like the cell, `@b` itself — no bare-name refusal", () => {
    // `(c)`: no cell `c` — `b` is decided from its own (neutral) uses
    expect(clean(P("let <k:int=(c)/>"))).toContain("<b:number=5/>");
    // `.b` after a name is a member, not a Name; `@b` reads the cell as before
    expect(reasons(fix(P("let <k:int=(o.b)/>")))).not.toContain("a bare `b`");
    expect(clean(P("let <k:int=(@b + 1)/>"))).toContain("<b:int=5/>");
  });
});

describe("§B8 s66DeclReads over a malformed bootstrap result: refused with a reason, never a throw", () => {
  const SRC = "<program>\n<b> = 5\nlet <c:int=@b/>\n</program>\n";
  const ENTRIES = [{ path: "/x/t.scrml", source: SRC }];
  const AT = "at offset 22"; // the `<` of `let <c…`
  const MAL = `the bootstrap's parse of the §66 declaration ${AT} is malformed`;
  const read = (pf) => FIX_S66.s66DeclReads(ENTRIES, pf);
  const clone = (r) => JSON.parse(JSON.stringify(r));
  /** The real parser's result for the declaration, cloned, then changed by `mut`. */
  const via = (mut) => (f, s, n) => { const r = clone(bootParseFile()(f, s, n)); mut(r); return r; };
  const declOf = (r) => r.ast.items[0].k.data.p.items[0].k.data.d;
  const refusesWith = (pf, needle) => {
    let out;
    expect(() => { out = read(pf); }).not.toThrow();
    expect(out.ok).toBe(false);
    expect(out.why).toContain(needle);
  };

  test("control: the real result, cloned, reads", () => {
    const out = read(via(() => {}));
    expect(out.ok).toBe(true);
    expect(out.files.get("/x/t.scrml").map((d) => d.decl.name)).toEqual(["c"]);
  });

  test("the result's top: missing / not a list", () => {
    refusesWith(() => undefined, `${MAL} (no result)`);
    refusesWith(() => ({}), `${MAL} (no \`ast\`)`);
    refusesWith(() => ({ ast: { items: [] }, diags: [] }), `${MAL} (no \`ast.errs\` list)`);
    refusesWith(() => ({ ast: { errs: [] }, diags: [] }), `${MAL} (no \`ast.items\` list)`);
    refusesWith(() => ({ ast: { errs: [], items: [] } }), `${MAL} (no \`diags\` list)`);
    refusesWith(via((r) => r.diags.push({})), `${MAL} (a diagnostic without a code)`);
    refusesWith(via((r) => r.diags.push(null)), `${MAL} (a diagnostic without a code)`);
  });

  test("the declaration: a field absent or of the wrong shape", () => {
    refusesWith(via((r) => { delete declOf(r).body; }), `${MAL} (\`c\` without a \`body\` list)`);
    refusesWith(via((r) => { delete declOf(r).attrs; }), `${MAL} (\`c\` without an \`attrs\` list)`);
    refusesWith(via((r) => { delete declOf(r).mods; }), `${MAL} (\`c\` without a \`mods\` list)`);
    refusesWith(via((r) => { declOf(r).mods = [{}]; }), `${MAL} (a modifier of \`c\` without a name)`);
    refusesWith(via((r) => { delete declOf(r).span; }), `${MAL} (\`c\` without a span)`);
    refusesWith(via((r) => { declOf(r).ty = {}; }), `${MAL} (\`c\`'s type without a span)`);
    refusesWith(via((r) => { declOf(r).name = 7; }), `${MAL} (a declaration without a name)`);
    refusesWith(via((r) => { declOf(r).body = [{ variant: "ChildField", data: {} }]; }), `${MAL} (a declaration that is not an object)`);
  });

  test("the declaration's value: a shape s66DeclUseEvents cannot walk — refused before the caller walks it", () => {
    // a `Bare` value without its expression
    refusesWith(via((r) => { declOf(r).own = { variant: "Bare" }; }), `${MAL} (reading it threw:`);
    // a cell read without a name
    refusesWith(via((r) => { declOf(r).own.data.e.k.data.name = 5; }), `${MAL} (a cell read without a name)`);
    // a getter that throws
    refusesWith(() => ({ get ast() { throw new Error("boom"); } }), `${MAL} (reading it threw: boom)`);
  });

  test("an `E-` diagnostic with no parser error (`errs` empty) is still not clean — the code named; a `W-` one is clean", () => {
    refusesWith(via((r) => r.diags.push({ code: "E-SOME-CHECK" })), `the bootstrap does not parse the §66 declaration ${AT} clean (E-SOME-CHECK)`);
    expect(read(via((r) => r.diags.push({ code: "W-SOME-LINT" }))).ok).toBe(true);
  });

  // s489-fix-s66-fu2 (#2346 r1 LOW-1, mutant N11): the dry run walks the declaration with `nonIntCell` answering
  // FALSE — the answer the caller's real walk gives an undecided cell — so a malformed value on the right of
  // `@b + …` is reached (bootNonInt(l) false → bootNonInt(r) → throws → refused). A dry run answering `true`
  // short-circuits at `@b`, s66DeclReads says ok, and the caller's walk then throws out of fixS66.
  test("the dry run's `nonIntCell` answers false: a malformed value right of `@b + …` is reached and refused (N11)", () => {
    const SRC2 = "<program>\n<b> = 5\nlet <c:int=(@b + 1)/>\n</program>\n";
    const stubRight = (r) => { let e = declOf(r).own.data.e; while (e.k.variant === "Paren") e = e.k.data.e; e.k.data.r.k = { variant: "Num" }; };
    let out;
    expect(() => { out = FIX_S66.s66DeclReads([{ path: "/x/t.scrml", source: SRC2 }], via(stubRight)); }).not.toThrow();
    expect(out.ok).toBe(false);
    expect(out.why).toContain("the bootstrap's parse of the §66 declaration at offset 22 is malformed (reading it threw:");
    // what the dry run guards: the caller's walk of the same shape (an undecided cell — false) throws; `true` does not reach it
    const r = via(stubRight)("x", "<program>\nlet <c:int=(@b + 1)/>\n</program>\n", 0);
    const walk = (v) => () => FIX_S66.s66DeclUseEvents({ start: 0, end: 99, decl: declOf(r), base: 0 }, "x".repeat(200), () => v);
    expect(walk(false)).toThrow();
    expect(walk(true)).not.toThrow();
  });

  test("not exactly one declaration spanning the text: two items, none, not a declaration, a span off the text", () => {
    const ONE = `the bootstrap does not read the text ${AT} as exactly one §66 declaration`;
    refusesWith(via((r) => { const p = r.ast.items[0].k.data.p; p.items.push(clone(p.items[0])); }), ONE);
    refusesWith(via((r) => { r.ast.items[0].k.data.p.items = []; }), ONE);
    refusesWith(via((r) => { r.ast.items.push(clone(r.ast.items[0])); }), ONE);
    refusesWith(via((r) => { r.ast.items[0].k.data.p.items[0].k.variant = "StmtItem"; }), ONE);
    refusesWith(via((r) => { declOf(r).span.end -= 1; }), `${ONE} (its span is not the text's)`);
    refusesWith(via((r) => { declOf(r).span.start += 1; }), `${ONE} (its span is not the text's)`);
  });
});
