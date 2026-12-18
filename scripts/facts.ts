// scripts/facts.ts — U2 of the marketing claim-gate. change-id: marketing-claim-gate
//
// THREE MODES (mirrors scripts/state.ts exactly — same anchor contract, same exit semantics):
//   `bun scripts/facts.ts`         PRINT  — read-only report of every derived fact.
//   `bun scripts/facts.ts --write` WRITE  — in-place-regenerate the `@generated:*` sections of
//                                           docs/FACTS.md from the derive functions. Idempotent.
//   `bun scripts/facts.ts --check` CHECK  — regenerate in memory + compare to on-disk.
//
// EXIT CODES (S472 — see EXIT_STALE below for why stale is NOT 1):
//   0  current (or PRINT / --write succeeded)
//   2  degenerate zero measurement — the instrument is not measuring the repo   (always fatal)
//   3  missing `@generated` anchor — a broken FILE `--write` cannot repair      (always fatal)
//   4  STALE — `--check` only: the figures moved. Since S469 CI + pre-push treat exactly this
//      code as a WARNING: main is regenerated post-merge (.github/workflows/generated-regen.yml).
//   5  broken tree — a dangling symlink under a measured directory               (always fatal)
//   anything else (bun exits 1 on an uncaught exception) — the script CRASHED   (always fatal)
//
// WHY (S280): public content makes CLAIMS, and a number that was true when written rots silently.
// The C2 (derived-number) half of the claim taxonomy: "745 conformance cases", "21-module standard
// library", "~36,000 lines of specification" are all mechanically derivable from the repo — so a
// marketing doc SHALL cite this file rather than hardcode a figure that decays.
//
// DETERMINISM IS THE HARD CONSTRAINT. Every fact below is derived from repo content at a given
// commit and nothing else. Deliberately EXCLUDED, because they change without a commit and would
// make `--check` flap red for reasons no PR caused:
//   - GitHub stars / forks / clone traffic
//   - open/closed adopter issue counts (`gh issue list`)
//   - test pass counts (require a run; the suite is the gate's job, not a published figure)
// Also excluded: the §34 diagnostic-code total. It is genuinely load-bearing but not reliably
// extractable — a naive scan from the §34 heading to EOF over-counts by catching later tables, and
// a wrong number in a file whose entire purpose is accuracy is worse than an absent one.
//
// House style mirrors scripts/state.ts (plain bun-run TS, readFileSync, anchor find/replace).

import { readFileSync, writeFileSync, readdirSync, existsSync, statSync, lstatSync } from "fs";
import { join, dirname, relative, extname, sep } from "path";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Repo-relative paths are DISPLAYED with `/` on every OS (S473 windows-red: on Windows `relative`
// gave `stdlib\dangling`, so the named refusal read differently per host). Display only; every
// filesystem call still takes the native path.
const rel = (p: string) => (relative(ROOT, p) || p).split(sep).join("/");
const read = (p: string) => readFileSync(p, "utf8");

/**
 * S472 — EXIT_STALE IS A DEDICATED CODE, NOT 1. bun exits 1 for ANY uncaught exception, so when
 * "stale" was also 1 the warn-only callers (ci.yml "Facts currency", pre-push) warned a CRASH through
 * as "the figures moved": a PR that broke this script went green, and facts-regen.yml then failed on
 * every push to main (a non-required workflow) while docs/FACTS.md silently stopped updating.
 * Callers map EXACTLY this code to a warning; every other non-zero is a hard failure.
 * (g-facts-check-crash-exit-1-warned-as-stale-s472.)
 */
const EXIT_STALE = 4;
const EXIT_BROKEN_TREE = 5;

process.on("uncaughtException", (err) => {
  console.error(
    `facts: CRASHED — ${err && (err as Error).stack ? (err as Error).stack : String(err)}\n\n` +
      `  This is a broken instrument, not stale figures: it fails every gate (only exit ${EXIT_STALE} is a warning).`,
  );
  process.exit(1);
});

/**
 * What a measured path is: "absent", "dir" or "file". A DANGLING SYMLINK refuses the whole run
 * (exit 5) — FAIL-CLOSED by choice (S472). Skipping it would publish a figure for a different tree
 * than the one checked out (a module/file the tree names but does not have), which is the same
 * hollow-measurement shape the exit-2 refusal exists for; and a crash here used to be warned through
 * as "stale". A named refusal on the PR (and in pre-push) is caught before merge, where facts-regen.yml
 * on main would otherwise be the first thing to trip on it.
 */
function kind(p: string): "absent" | "dir" | "file" {
  let l;
  try {
    l = lstatSync(p);
  } catch {
    return "absent";
  }
  if (!l.isSymbolicLink()) return l.isDirectory() ? "dir" : "file";
  if (!existsSync(p)) {
    console.error(
      `facts: BROKEN TREE — dangling symlink ${rel(p)} (target missing).\n\n` +
        `  A measured directory names an entry that is not there; any figure computed over it would\n` +
        `  describe a different tree. Remove or repair the link, then re-run.`,
    );
    process.exit(EXIT_BROKEN_TREE);
  }
  return statSync(p).isDirectory() ? "dir" : "file";
}

// ---------------------------------------------------------------- derive fns

function compilerVersion(): string {
  return JSON.parse(read(join(ROOT, "package.json"))).version;
}

function specLines(): number {
  return read(join(ROOT, "compiler/SPEC.md")).split("\n").length - 1;
}

/** Conformance cases = every `expected.json` under conformance/cases (the case IS the assertion). */
function conformanceCases(): number {
  let n = 0;
  const walk = (p: string) => {
    const k = kind(p);
    if (k === "absent") return;
    if (k === "dir") {
      for (const e of readdirSync(p)) walk(join(p, e));
      return;
    }
    if (p.endsWith("expected.json")) n++;
  };
  walk(join(ROOT, "conformance/cases"));
  return n;
}

/** Directories under stdlib/ — each is an importable `scrml:<name>` module. */
function stdlibModules(): string[] {
  const d = join(ROOT, "stdlib");
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((e) => kind(join(d, e)) === "dir")
    .sort();
}

/**
 * CLI verbs = compiler/src/commands/*.js, minus non-verb helper modules.
 *
 * The allowlist is the weak point: a helper module dropped into `commands/`
 * silently becomes a published "CLI verb" until someone notices. The verbs the
 * CLI actually dispatches are the `subcommand === "..."` chain in
 * `compiler/src/cli.js`; every name below is absent from it.
 *   - `module-format-notice` — a notice-string helper.
 *   - `diagnostic-format`    — `stripRedundantCode`, imported by build/compile/dev.
 *   - `select-request-onion` — §40.3/§40.8 onion selection, imported by build/dev.
 *   - `refusal-gate`         — the pre-write application-scope refusal, imported by build/compile.
 *   - `listen`               — the one CLI `Bun.serve` wrapper (bind host), imported by dev/serve.
 *   - `fix-s66`              — the §66.21 rule set behind `scrml fix`, imported by fix.js and the
 *                              bootstrap conformance counter.
 *   - `fix-arm-pipe`         — the §19.4.5 `arm-pipe` rule behind `scrml fix`, imported by
 *                              fix-s66.js (S452).
 *   - `fix-client-server-call` — the client-server-call rule behind `scrml fix`, imported by
 *                              fix-s66.js (S455).
 *   - `fix-sql-failable`     — the sql-failable rule behind `scrml fix`, imported by fix-s66.js (S455).
 *   - `fix-is-some`          — the §42.2.2a `is-some` rule behind `scrml fix`, imported by fix-s66.js (S462).
 */
function cliVerbs(): string[] {
  const d = join(ROOT, "compiler/src/commands");
  if (!existsSync(d)) return [];
  const NOT_A_VERB = new Set(["module-format-notice", "diagnostic-format", "select-request-onion", "refusal-gate", "listen", "fix-s66", "fix-s66-boot", "fix-arm-pipe", "fix-client-server-call", "fix-sql-failable", "fix-is-some"]);
  return readdirSync(d)
    .filter((e) => extname(e) === ".js")
    .map((e) => e.replace(/\.js$/, ""))
    .filter((v) => !NOT_A_VERB.has(v))
    .sort();
}

/** LSP capabilities actually registered in the server. */
function lspProviders(): string[] {
  const p = join(ROOT, "lsp/server.js");
  if (!existsSync(p)) return [];
  const hits = read(p).match(/([a-zA-Z]+)Provider\s*:/g) ?? [];
  // `resolveProvider: true` is a sub-option of completionProvider, not a capability.
  const NOT_A_CAPABILITY = new Set(["resolve"]);
  return [...new Set(hits.map((h) => h.replace(/Provider\s*:/, "")))]
    .filter((c) => !NOT_A_CAPABILITY.has(c))
    .sort();
}

/** Editor integrations = directories under editors/. */
function editorIntegrations(): string[] {
  const d = join(ROOT, "editors");
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((e) => kind(join(d, e)) === "dir")
    .sort();
}

/** `scrml build --target` values recognised by the build command. */
function deployTargets(): string[] {
  const p = join(ROOT, "compiler/src/commands/build.js");
  if (!existsSync(p)) return [];
  const src = read(p);
  const known = ["docker", "fly", "railway", "render"];
  return known.filter((t) => new RegExp(`["'\`]${t}["'\`]`).test(src)).sort();
}

/** Recursively count files under `root` matching any of `exts`. */
function countFiles(root: string, exts: string[], suffix?: string): { files: number; lines: number } {
  let files = 0;
  let lines = 0;
  const walk = (p: string) => {
    const k = kind(p);
    if (k === "absent") return;
    if (k === "dir") {
      for (const e of readdirSync(p)) walk(join(p, e));
      return;
    }
    if (!exts.includes(extname(p))) return;
    if (suffix && !p.endsWith(suffix)) return;
    files++;
    lines += read(p).split("\n").length - 1;
  };
  walk(join(ROOT, root));
  return { files, lines };
}

/**
 * The LIVE compiler — `compiler/src`, the DEFAULT pipeline. Deliberately excludes
 * `compiler/native-parser` (~30k lines of JS; a frozen component of impl#1 that
 * `compiler/src` calls at fixed sites — component / `^{}` / `<match>` re-parse,
 * the defer lint, the E-CLASS / E-DYNAMIC-IMPORT pass — not counted here;
 * its full-pipeline `--parser=scrml-native` flag was retired S449) and
 * `compiler/self-host-v2` (impl #2). Verified hand-written: no file in the tree
 * averages >200 chars/line, and there is no bundled, vendored or generated
 * directory under `src`.
 */
function compilerSource(): { files: number; lines: number } {
  return countFiles("compiler/src", [".ts", ".js"]);
}

/** Test FILES, not test cases — a case count needs a run, which is non-deterministic here. */
function testFiles(): number {
  return countFiles("compiler/tests", [".js"], ".test.js").files;
}

/** Public code samples under the snippet gate (scripts/snippet-gate.js corpus). */
function gatedSnippets(): number {
  let n = 0;
  const walk = (p: string) => {
    const k = kind(p);
    if (k === "absent") return;
    if (k === "dir") {
      for (const e of readdirSync(p)) walk(join(p, e));
      return;
    }
    if (extname(p) === ".scrml") n++;
  };
  for (const r of ["docs/tutorial-snippets", "docs/readme-snippets"]) walk(join(ROOT, r));
  return n;
}

// ------------------------------------------------------------ generated docs

type GenSection = { name: string; file: string; produce: () => string };

const FACTS_MD = join(ROOT, "docs/FACTS.md");

const GEN_SECTIONS: GenSection[] = [
  {
    name: "facts-table",
    file: FACTS_MD,
    produce: () => {
      const stdlib = stdlibModules();
      const verbs = cliVerbs();
      const lsp = lspProviders();
      const editors = editorIntegrations();
      const targets = deployTargets();
      return [
        `| fact | value |`,
        `|---|---|`,
        `| compiler version | \`${compilerVersion()}\` |`,
        `| live compiler source (\`compiler/src\`) | ${compilerSource().lines.toLocaleString("en-US")} lines across ${compilerSource().files} files |`,
        `| test files | ${testFiles().toLocaleString("en-US")} |`,
        `| specification lines (\`compiler/SPEC.md\`) | ${specLines().toLocaleString("en-US")} |`,
        `| conformance cases | ${conformanceCases()} |`,
        `| standard-library modules | ${stdlib.length} |`,
        `| CLI verbs | ${verbs.length} |`,
        `| LSP capabilities | ${lsp.length} |`,
        `| editor integrations | ${editors.length} |`,
        `| deploy targets | ${targets.length} |`,
        `| public code samples under the compile gate | ${gatedSnippets()} |`,
      ].join("\n");
    },
  },
  {
    name: "facts-lists",
    file: FACTS_MD,
    produce: () => {
      const fmt = (xs: string[]) => xs.map((x) => `\`${x}\``).join(" · ");
      return [
        `**Standard-library modules** (${stdlibModules().length}) — ${fmt(stdlibModules())}`,
        ``,
        `**CLI verbs** (${cliVerbs().length}) — ${fmt(cliVerbs())}`,
        ``,
        `**LSP capabilities** (${lspProviders().length}) — ${fmt(lspProviders())}`,
        ``,
        `**Editor integrations** (${editorIntegrations().length}) — ${fmt(editorIntegrations())}`,
        ``,
        `**Deploy targets** (${deployTargets().length}) — ${fmt(deployTargets())}`,
      ].join("\n");
    },
  },
];

// --------------------------------------------------------------- anchor logic

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function findSpan(text: string, name: string) {
  const startRe = new RegExp(`<!--\\s*@generated:${escapeRe(name)}\\s+START\\b[^>]*-->`);
  const endRe = new RegExp(`<!--\\s*@generated:${escapeRe(name)}\\s+END\\b[^>]*-->`);
  const s = startRe.exec(text);
  const e = endRe.exec(text);
  if (!s || !e) return null;
  const startMarkerEnd = s.index + s[0].length;
  if (e.index < startMarkerEnd) return null;
  const from = text.indexOf("\n", startMarkerEnd) + 1;
  const to = text.lastIndexOf("\n", e.index);
  // `to === from - 1` is the EMPTY region (markers on adjacent lines) — legal, and the
  // shape a freshly-authored anchor pair has before its first --write.
  if (from <= 0 || to < from - 1) return null;
  return { from, to, current: to < from ? "" : text.slice(from, to) };
}

const eolNorm = (s: string) => s.replace(/\r\n/g, "\n").replace(/\s+$/, "");

// ---------------------------------------------------------------------- main

const args = process.argv.slice(2);
const write = args.includes("--write");
const check = args.includes("--check");

/**
 * REFUSE A DEGENERATE MEASUREMENT (S364).
 *
 * Every counter here walks a directory and every walk begins `if (!existsSync(p)) return;`, so a
 * missing tree yields 0 in silence rather than an error. The consequence was measured, not
 * theorised: pointed at a tree with no source in it, this script reported `0 lines across 0 files`,
 * `0 conformance cases`, `0 CLI verbs`, `--write` recorded all of that into docs/FACTS.md without
 * complaint, and `--check` then said "PASS — all derived facts current." Exit 0 at all three steps.
 *
 * That is precisely the rot this script exists to prevent, committed by the script itself: FACTS.md
 * is the anti-rot instrument for figures public documents cite, and it would publish "0 CLI verbs"
 * as a current fact. It is also a BLOCKING CI gate, so the hollow record would then pass forever.
 *
 * A zero is never a legitimate value for any of these in a working checkout. Exit 2 — distinct from
 * 1 — because this is not "the facts are stale", it is "the instrument is not measuring the repo".
 * Mirrors scripts/browser-baseline.ts's refusal to record an empty set.
 */
function refuseDegenerateMeasurement(): void {
  const src = compilerSource();
  const counted: [string, number][] = [
    ["live compiler source — files", src.files],
    ["live compiler source — lines", src.lines],
    ["test files", testFiles()],
    ["specification lines", specLines()],
    ["conformance cases", conformanceCases()],
    ["standard-library modules", stdlibModules().length],
    ["CLI verbs", cliVerbs().length],
    ["LSP capabilities", lspProviders().length],
    ["editor integrations", editorIntegrations().length],
    ["deploy targets", deployTargets().length],
    ["public code samples under the compile gate", gatedSnippets()],
  ];
  const zero = counted.filter(([, n]) => n === 0);
  if (zero.length === 0) return;
  console.error("facts: MEASURED ZERO — refusing to print, record or compare.\n");
  for (const [label, n] of zero) console.error(`  ${label}: ${n}`);
  console.error(
    `\n  A count of zero is not a fact about this repo, it is a broken measurement — every counter\n` +
      `  here treats a missing directory as an empty one. Recording it would publish a false figure\n` +
      `  and then make --check agree with it forever (the hollow-gate shape).\n` +
      `  Most likely cause: running outside the repo root, or a source tree renamed/absent.`,
  );
  process.exit(2);
}
refuseDegenerateMeasurement();

if (!write && !check) {
  console.log("scrml — derived public facts (PRINT mode)\n");
  for (const sec of GEN_SECTIONS) console.log(sec.produce() + "\n");
  console.log(`(write them into ${rel(FACTS_MD)} with --write; gate with --check)`);
  process.exit(0);
}

const stale: string[] = [];
const missing: string[] = [];
const ok: string[] = [];
const byFile = new Map<string, string>();

for (const sec of GEN_SECTIONS) {
  const text = byFile.get(sec.file) ?? (existsSync(sec.file) ? read(sec.file) : null);
  if (text === null) {
    missing.push(`${rel(sec.file)} (file absent)`);
    continue;
  }
  const span = findSpan(text, sec.name);
  if (!span) {
    missing.push(`@generated:${sec.name} (in ${rel(sec.file)})`);
    byFile.set(sec.file, text);
    continue;
  }
  const fresh = sec.produce();
  if (eolNorm(span.current) === eolNorm(fresh)) {
    ok.push(`@generated:${sec.name} (${rel(sec.file)})`);
    byFile.set(sec.file, text);
    continue;
  }
  stale.push(`@generated:${sec.name} (${rel(sec.file)})`);
  byFile.set(sec.file, text.slice(0, span.from) + fresh + "\n" + text.slice(span.to + 1));
}

if (write) {
  for (const [file, text] of byFile) writeFileSync(file, text);
  for (const s of ok) console.log(`  already current — ${s}`);
  for (const s of stale) console.log(`  regenerated — ${s}`);
  for (const m of missing) console.log(`  ⚠ MISSING anchor — ${m}`);
  console.log("\n--write: done.");
  process.exit(missing.length > 0 ? 3 : 0);
}

// --check
for (const s of ok) console.log(`  PASS  ${s}`);
for (const s of stale) console.error(`  STALE ${s}`);
for (const m of missing) console.error(`  MISSING ${m}`);
// S469 — EXIT CODES SPLIT. A MISSING anchor is a broken FILE (a `@generated` marker deleted or
// mangled): `--write` cannot repair it and the post-merge regen job would fail on it, so it stays a
// hard error (exit 3) everywhere — `--write` exits 3 on it too. A STALE section only means "the
// numbers moved": since S469 the PR-side CI step and the pre-push hook treat it as a WARNING —
// exit EXIT_STALE (4), never 1, which is bun's uncaught-exception code (S472) — because
// .github/workflows/generated-regen.yml (S474; was facts-regen.yml) regenerates docs/FACTS.md on main after every merge (owner
// ruling S469: "Regenerate on main after merge"). Exit 2 (degenerate zero, above) is always fatal.
if (missing.length > 0) {
  console.error(
    `\nFAIL — docs/FACTS.md is missing a @generated anchor; \`--write\` cannot repair that. Restore the\n` +
      `START/END marker pair by hand, then run \`bun scripts/facts.ts --write\`.`,
  );
  process.exit(3);
}
if (stale.length > 0) {
  console.error(
    `\nSTALE — docs/FACTS.md is out of date with this tree. main is regenerated automatically after\n` +
      `every merge (.github/workflows/generated-regen.yml), so a pull request need not — and should not —\n` +
      `commit a FACTS.md regen (it only conflicts with the bot's). By hand: \`bun scripts/facts.ts --write\`.`,
  );
  process.exit(EXIT_STALE);
}
console.log("\nPASS — all derived facts current.");
process.exit(0);
