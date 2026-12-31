#!/usr/bin/env bun
/**
 * bootstrap-conformance.ts — how many conformance cases does the BOOTSTRAP pass?
 * change-id: s449-bootstrap-conformance-counter.
 *
 * ═══ WHAT THIS MEASURES ═══
 *
 * Every case under conformance/cases/** (the language-1.0 contract, §62.2: the corpus IS the
 * versioned contract — the same corpus impl#1 is graded on by conformance/run.ts) is run through
 * the PURE bootstrap: the self-host-v2 front end (lex → parse → analyze → lower, the scrml
 * modules compiled by impl#1 via the slice-m2 bundle) for the CODES half, and — where the case
 * has a client-side runtime half — the bootstrap printer (print.scrml) + the bootstrap runtime
 * (slice-m1/runtime/runtime.js) executed in happy-dom for the RUNTIME half, driven by the same
 * 8-verb input driver, virtual clock, DOM normalizer and anchored runner impl#1 is graded with.
 *
 * No impl#1 stage touches a case. (impl#1 compiles the bootstrap's own scrml sources into JS —
 * that is the bootstrap's build, not part of the measured pipeline.) This is NOT the hybrid
 * (scripts/hybrid.ts swaps one stage into impl#1); it is the whole bootstrap, end to end.
 *
 * ═══ THE BUCKETS (each case lands in exactly one) ═══
 *
 *   PASS         codes half holds AND the runtime half (if the case has one) executed and held.
 *   CODES-ONLY   codes half holds; the case HAS a runtime half the bootstrap cannot execute — an
 *                SSR (firstPaint / ssr) run. The bootstrap emits no SSR artifact, so that half is
 *                not attempted. (s477: a tool (`stdout`) run IS executed — the bootstrap's own
 *                `kind="tool"` module, run with `bun`; see `runBootstrapTool`.) (s454 U1b: a `serverStub` case IS
 *                executed — the stub answers the bootstrap's own client calls over its route
 *                manifest; see `stubFetch`. s468 U1c: a `serverDb` case IS executed — the
 *                bootstrap's OWN server artifact answers them; see `serverFetch`.)
 *   FAIL         the bootstrap handled the case and got it WRONG: a required code missing (a
 *                DIFFERENT code from any phase — parse, scope, type — is a FAIL, §62.2 D30), a
 *                forbidden code fired, an unexpected Error-severity PARSE-phase diagnostic
 *                (`parse-reject`), a severity / count mismatch, or a runtime-half mismatch —
 *                or (a §66 twin only) it emitted an E- code the case does not assert
 *                (`twin-extra-error`: twins are generated, so a stray error is a defect signal).
 *                A FAIL is a bug or a divergence — the most useful output of this probe.
 *   LEGACY       (--no-twins only) the case is written in the legacy dialect (§66.21 retired
 *                forms — see LEGACY_MARKERS) AND the bootstrap emitted a code the case does not
 *                expect. The bootstrap front end parses only the §66 dialect; this bucket is NEVER a
 *                FAIL. (Honest note: §66.21 Stage 1 says a retired form "parses identically" with a
 *                W-lint, so this bucket is bootstrap debt, not a free pass.)
 *   NOT-TWINNED  (default) a legacy-dialect case whose §66 twin could not be generated: some
 *                construct in it (entry or aux file) is not mechanically rewritable by the
 *                `scrml fix` §66 rules, or a `dialect.s66` override excludes it. The reason is
 *                printed. All-or-nothing: a half-migrated file is never graded.
 *   UNSUPPORTED  a §66-dialect case the bootstrap refuses BY NAME: an unexpected
 *                E-BOOTSTRAP-UNSUPPORTED (sub-reason `bootstrap-unsupported`) — from the front end
 *                (the named-refusal table, compiler/self-host-v2/refusals.scrml, among others) or
 *                a printer refusal — and NOTHING else (SPEC §62.2, S473 D30: "UNSUPPORTED is only
 *                for E-BOOTSTRAP-UNSUPPORTED"). An unexpected Error-severity PARSE-phase
 *                diagnostic is a FAIL (sub-reason `parse-reject`): before D30 it was bucketed
 *                UNSUPPORTED, which hid code drift on error cases and the import-cycle hole. It
 *                is a FAIL even when the case ALSO carries a refusal (s489: the parse-reject check
 *                runs first; the parser's own E-BOOTSTRAP-UNSUPPORTED is not a reject). A
 *                parse-phase Warning / Info lint is an ACCEPTED form, not a reject.
 *                s490-boot-measure: the report breaks UNSUPPORTED down BY FEATURE (each refusal message →
 *                a key, UNSUPPORTED_FEATURE_RULES), with each feature's sole-blocker count (cases it is the
 *                only refused feature of) and the unexpected Error codes emitted beside a refusal — the
 *                blockers a refusal does not name. NOT-TWINNED reasons carry the same sole count.
 *   CRASH        the bootstrap THREW (front end, printer, or the runtime half) — not a verdict.
 *   INVALID      the case's own `expect` block is malformed (S365 container policy) — the
 *                contract cannot be evaluated by ANY implementation.
 *
 * ═══ §66 TWINS (S449 corpus-dialect ruling 1 — model M1) ═══
 *
 * A LEGACY-dialect case (a LEGACY_MARKERS hit, or any source the §66 fix rules change or cannot
 * rewrite) is graded on its §66 TWIN, generated AT TEST TIME by the `scrml fix` §66 rules
 * (compiler/src/commands/fix-s66.js — the single source of truth; nothing generated is
 * committed). Each twin verdict carries `twin: true`. Two per-case knobs:
 *   - `dialect.s66` (JSON, next to expected.json): `{ "exclude": "<reason>" }` keeps the case out
 *     of twinning (NOT-TWINNED), or `{ "expect": { … }, "reason": "<why>" }` replaces the twin's
 *     expectations (the legacy expected.json stays the contract for the legacy source).
 *   - SUPERSEDED_CODE_MAP (below; ruling 5): a code a twin's expectations name that §66 superseded
 *     is mapped to its §66 code — each row cites the SPEC section that superseded it. Applied
 *     only when the case has no `dialect.s66` expect.
 * `--no-twins` reproduces the pre-twin measurement (legacy cases graded as written, LEGACY bucket).
 *
 * Severity (s451-boot-diag-severity): every bootstrap `Diag` (ast.scrml) carries its §34 severity
 * ("Error" | "Warning" | "Info"), derived from its code by the generated table
 * compiler/self-host-v2/severity.scrml. A case asserting `severity` is graded against it, per
 * occurrence, in both streams. "Error" is also what the twin-extra-error rule and the no-artifact
 * message key on — never the code's prefix (§34 makes E-DG-002 a Warning, many W- codes Info). A
 * diagnostic with no severity field is reported "severity unobservable" (a bootstrap defect).
 *
 * ═══ USAGE ═══
 *
 *   bun scripts/bootstrap-conformance.ts                 print the report (totals, per-area, FAILs)
 *   bun scripts/bootstrap-conformance.ts --filter <s>    only cases whose relDir contains <s>
 *   bun scripts/bootstrap-conformance.ts --cases <dir>   a different case root (the tests' fixtures)
 *   bun scripts/bootstrap-conformance.ts --json <path>   also write the per-case JSON
 *   bun scripts/bootstrap-conformance.ts --write         also regenerate docs/bootstrap-conformance.md
 *   bun scripts/bootstrap-conformance.ts --check         exit 4 when docs/bootstrap-conformance.md is stale (S474; was 1)
 *   bun scripts/bootstrap-conformance.ts --write --ratchet   refuse the write (exit 1) when CRASH or INVALID
 *                                                        rose over the committed report (S474 r2; the bot)
 *   bun scripts/bootstrap-conformance.ts --fail-on-fail  exit 1 when FAIL or CRASH > 0
 *   bun scripts/bootstrap-conformance.ts --no-twins      grade legacy cases as written (pre-twin)
 *
 * ═══ EXIT STATUS (separate from the output — pa-base §8) ═══
 *
 *   0  a VALID measurement was taken (whatever the numbers say). This is a TRACKING probe, not a
 *      gate: a red exit over a known backlog would be the §8 cry-wolf shape.
 *   1  with --fail-on-fail (a FAIL or a CRASH was found); with --check when the report is stale AND
 *      CRASH or INVALID rose against the committed report (S474 r1 ratchet — staleness must not hide
 *      a regression; the FAIL count stays free), or the committed report has no parseable table;
 *      or bun's uncaught-exception code.
 *   2  NOT A VALID RUN — the bootstrap bundle failed to build/load, or zero cases were attempted.
 *   4  --check: the report file is STALE (S474; was 1). CI runs `--check` in the NON-BLOCKING
 *      `tracking` job, and (S457) as a `checks` step on a pull request whose diff touches
 *      `conformance/cases/**` or `compiler/self-host-v2/**`. Since S474 (owner ruling: generated
 *      blocks regenerate post-merge) that step WARNS on 4 and FAILS on anything else — so a PR that
 *      breaks the bootstrap build (2) still blocks; staleness never does, and the FAIL count never
 *      did. main is regenerated after merge by .github/workflows/generated-regen.yml.
 *
 * The report always states its own scope: "N of M cases attempted" (attempted = reached the
 * bootstrap at all; every case is attempted unless --filter narrows the set, which is printed).
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { hasRuntimeHalf, loadCases, validateExpectContainers, type LoadedCase } from "../conformance/run.ts";
import { driveInputs, type ConformanceHook, type InputStep } from "../conformance/driver.ts";
import { FakeClock } from "../conformance/fake-clock.ts";
import { normalizeDom, runAnchored } from "../conformance/normalize.ts";
import { fixS66, S66_RULES } from "../compiler/src/commands/fix-s66.js";
import { frontEndStdlib as sharedFrontEnd } from "../compiler/self-host-v2/slice-m2/lowered.js";

/**
 * The rules a twin is generated with: the §66 dialect class — every `scrml fix` rule EXCEPT
 * `arm-pipe` (§19.4.5, S452). The `|`-led arm is a §63 spelling deprecation whose legacy form is
 * itself in the conformance contract during the window (§63.5: W-ARM-PIPE-LEGACY is
 * conformance-required), so a case written in it must be graded AS WRITTEN, not on a pipe-less twin.
 * `client-server-call` (§19.9.10, S454 F8) is excluded too: it changes what a case MEANS to the
 * bootstrap (it adds a handler), so it is applied to the corpus source (reviewed, committed), never
 * silently at grading time. `sql-failable` (§19.8.3, S451 R11) likewise: it adds a handler to an
 * unhandled `?{}`. `is-some` (§42.2.2a / §55.1, S462) is excluded for `arm-pipe`'s reason: `is some`
 * is a §63 spelling deprecation in the contract during the window (W-IS-SOME-DEPRECATED is
 * conformance-required), so a case written in it is graded AS WRITTEN. `given-presence` (§42.2.3,
 * S462) likewise: the in-place `given` guard is a §63 deprecation (W-GIVEN-PRESENCE-DEPRECATED is
 * conformance-required). `stmt-semi` / `arm-comma` (S469 dpa-073 F1/F2, S480 Track M step 1) are
 * excluded too: the S469 terminator and arm separator are checks the bootstrap ENFORCES
 * (E-STMT-MISSING-SEMICOLON, E-MATCH-ARM-SEPARATOR are graded by error cases), so a case is graded
 * on its `;` / `,` as written; the corpus is migrated by committing the rewrite (Track M step 2),
 * never silently at grading time. `loop-while` / `loop-do-while` (S469 loops, S481 Track M step 2) are
 * excluded for the same reason: E-LOOP-WHILE-RETIRED / E-LOOP-DO-WHILE-RETIRED are graded on the loop
 * as written. `variant-colons` (§14.5, S482) likewise: `::` variant access is a §63 spelling deprecation
 * (W-VARIANT-COLONS-LEGACY is conformance-required), so a case is graded on its `::` as written.
 */
const TWIN_RULES = S66_RULES.filter((r) => r !== "arm-pipe" && r !== "is-some" && r !== "given-presence" && r !== "variant-colons" && r !== "client-server-call" && r !== "sql-failable" && r !== "stmt-semi" && r !== "arm-comma" && r !== "loop-while" && r !== "loop-do-while");

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SELF_HOST_V2 = join(REPO_ROOT, "compiler", "self-host-v2");
const BOOT_RUNTIME = join(SELF_HOST_V2, "slice-m1", "runtime", "runtime.js");
const BOOT_SERVER_RUNTIME = join(SELF_HOST_V2, "slice-m1", "runtime", "server-runtime.js");
export const DEFAULT_CASES_DIR = join(REPO_ROOT, "conformance", "cases");
export const REPORT_PATH = join(REPO_ROOT, "docs", "bootstrap-conformance.md");

export type Bucket = "PASS" | "CODES-ONLY" | "FAIL" | "LEGACY" | "NOT-TWINNED" | "UNSUPPORTED" | "CRASH" | "INVALID";
export const BUCKETS: readonly Bucket[] = ["PASS", "CODES-ONLY", "FAIL", "LEGACY", "NOT-TWINNED", "UNSUPPORTED", "CRASH", "INVALID"];

export interface CaseVerdict {
  relDir: string;
  area: string;
  bucket: Bucket;
  /** Sub-reason: the legacy markers hit, the unsupported kind, the crash phase. */
  reason: string;
  /** Every distinct code the bootstrap emitted (sorted). */
  emitted: string[];
  /** Codes the bootstrap emitted that the case does not list in `codes` (sorted). */
  unexpected: string[];
  /** The subset of `unexpected` the bootstrap emitted at §34 severity Error (sorted). */
  unexpectedErrors: string[];
  /** Failure lines (FAIL / CRASH / INVALID). */
  failures: string[];
  /** Did the runtime half execute on the bootstrap? */
  runtimeExecuted: boolean;
  /** PASS / CODES-ONLY only: every assertion that held is an ABSENCE of a code the bootstrap's
   *  sources never mention (so it holds for any input), and no runtime half executed. */
  vacuous: boolean;
  /** Codes the case requires (codes / severity / positive codeCounts) that appear nowhere in the
   *  bootstrap's sources — the check is not implemented at all (vs. implemented and missed). */
  unimplementedCodes: string[];
  /** The legacy-dialect markers the source carries (see LEGACY_MARKERS), whatever the bucket. */
  legacyMarkers: string[];
  /** Graded on the generated §66 twin (not the source as written). */
  twin: boolean;
  /** Twin: the fix rules that rewrote it (sorted, distinct). */
  twinRules: string[];
  /** Twin: the SUPERSEDED_CODE_MAP rows applied to its expectations (`FROM→TO`). */
  mapped: string[];
  /** Twin: a `dialect.s66` override was used ("expect" | "exclude"), else null. */
  override: "expect" | "exclude" | null;
}

/** Is a passing verdict vacuous over the bootstrap's known-code set? (see CaseVerdict.vacuous) */
export function isVacuousPass(ex: Record<string, any>, knownCodes: Set<string>, runtimeExecuted: boolean): boolean {
  if (runtimeExecuted) return false;
  if ((ex.codes ?? []).length > 0) return false;
  if (Object.keys(ex.severity ?? {}).length > 0) return false;
  for (const [c, n] of Object.entries(ex.codeCounts ?? {})) if (n !== 0 || knownCodes.has(c)) return false;
  for (const c of ex.notCodes ?? []) if (knownCodes.has(c)) return false;
  for (const p of ex.notCodePrefixes ?? []) for (const k of knownCodes) if (k.startsWith(p)) return false;
  return true;
}

/** The required codes of a case that the bootstrap's sources never mention. */
export function unimplementedRequired(ex: Record<string, any>, knownCodes: Set<string>): string[] {
  const req = new Set<string>([...(ex.codes ?? []), ...Object.keys(ex.severity ?? {})]);
  for (const [c, n] of Object.entries(ex.codeCounts ?? {})) if (typeof n === "number" && n > 0) req.add(c);
  return [...req].filter((c) => !knownCodes.has(c)).sort();
}

// ---------------------------------------------------------------------------
// The legacy-dialect detector
// ---------------------------------------------------------------------------

/**
 * Source markers of the LEGACY dialect: the §66.21 retired forms, plus a file with no `<program>`
 * root (every §66 program — the §66.19 worked programs — has one; the bootstrap requires it and
 * reports E-PROGRAM-MISSING). A heuristic over source text; the report prints the per-marker
 * counts so it is auditable, and a legacy case the bootstrap accepts cleanly is graded normally.
 */
export const LEGACY_MARKERS: ReadonlyArray<[string, RegExp]> = legacyMarkersFromLedger();
// S482 (s482-retired-lint) — the markers are rows of the retired-forms ledger, compiler/retired-forms.json
// (`legacyMarker`, in `order`), no longer a list here. Ruling: user-voice-scrml.md S482 "⭐ RULED — every
// retirement / deprecation PR adds a retired-forms ledger row and migrates" — "the ledger also feeds
// bootstrap-conformance". The seven markers and their patterns are the ones this file held:
//   rhs-decl (§66.21 row 1: `<x> = v`, `<x>: T = v`, also inside `${ … }`, with or without attributes),
//   const-cell (§66.21 row 2), component-const (§66.21 row 3), engine-element (§66.21 row 4),
//   no-program-root (no `<program>` root in the entry file — every §66 program has one; the bootstrap
//   requires it and reports E-PROGRAM-MISSING), spaced-state-opener and inline-typed-state-opener
//   (§4.2 / §4.3 legacy state-object openers, S478 triage C7, fork F2; line-anchored, so a `<`
//   comparison inside an expression does not count; no `scrml fix` §66 rule rewrites either form —
//   `noFixRule`, NO_FIX_RULE_MARKERS — so a case carrying one is NOT-TWINNED. INTERIM: the capable form
//   is the bootstrap parsing the §4.2 spaced opener, g-boot-spaced-state-opener-s478).

/**
 * Markers of legacy forms that no `scrml fix` §66 rule rewrites. A twin whose output still
 * carries one is half-migrated, so twinOf reports it as a blocker (NOT-TWINNED) instead of grading
 * the unchanged legacy text as if it were §66. INTERIM (S478 F2) — g-boot-spaced-state-opener-s478.
 */
export const NO_FIX_RULE_MARKERS: ReadonlySet<string> = new Set(ledgerMarkers().filter((m) => m.noFixRule).map((m) => m.name));

type LedgerMarker = { name: string; order: number; pattern: string; flags: string; noFixRule?: boolean };

/** The `legacyMarker` entries of compiler/retired-forms.json, in `order`. */
function ledgerMarkers(): LedgerMarker[] {
  const ledger = JSON.parse(readFileSync(join(REPO_ROOT, "compiler", "retired-forms.json"), "utf8")) as { rows: { legacyMarker?: LedgerMarker }[] };
  return ledger.rows.map((r) => r.legacyMarker).filter((m): m is LedgerMarker => !!m).sort((a, b) => a.order - b.order);
}

function legacyMarkersFromLedger(): ReadonlyArray<[string, RegExp]> {
  return ledgerMarkers().map((m) => [m.name, new RegExp(m.pattern, m.flags)] as [string, RegExp]);
}

/** `file:line marker: reason` blockers for the NO_FIX_RULE_MARKERS a (twinned) file still carries. */
function unrewrittenMarkerBlockers(file: string, output: string): string[] {
  const s = stripComments(output);
  const out: string[] = [];
  for (const [name, re] of LEGACY_MARKERS) {
    if (!NO_FIX_RULE_MARKERS.has(name)) continue;
    const m = re.exec(s);
    if (!m) continue;
    const line = s.slice(0, m.index + m[0].length).split("\n").length;
    out.push(`${file}:${line} ${name}: legacy state-object opener — no §66 fix rule rewrites it (§4.2/§4.3; INTERIM, g-boot-spaced-state-opener-s478)`);
  }
  return out;
}

export function legacyMarkers(source: string): string[] {
  const s = stripComments(source);
  return LEGACY_MARKERS.filter(([, re]) => re.test(s)).map(([n]) => n);
}

/** Drop `//` line comments and `<!-- -->` blocks so a marker named in a comment does not count. */
function stripComments(src: string): string {
  return src.replace(/<!--[\s\S]*?-->/g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

// ---------------------------------------------------------------------------
// §66 twins (S449 corpus-dialect rulings 1 + 5)
// ---------------------------------------------------------------------------

export const DIALECT_OVERRIDE_FILE = "dialect.s66";

export interface DialectOverride {
  exclude?: string;
  expect?: Record<string, unknown>;
  reason?: string;
}

/** Read a case's `dialect.s66` override, or null. A malformed file is an error, never ignored. */
export function readDialectOverride(caseDir: string): DialectOverride | null {
  const p = join(caseDir, DIALECT_OVERRIDE_FILE);
  if (!existsSync(p)) return null;
  const o = JSON.parse(readFileSync(p, "utf8")) as DialectOverride;
  const hasEx = typeof o.exclude === "string" && o.exclude.trim() !== "";
  const hasExpect = o.expect !== undefined;
  if (hasEx === hasExpect) throw new Error(`${p}: exactly one of "exclude" (a reason) or "expect" (+ "reason") is required`);
  if (hasExpect && (typeof o.expect !== "object" || o.expect === null || Array.isArray(o.expect))) throw new Error(`${p}: "expect" must be an object`);
  if (hasExpect && !(typeof o.reason === "string" && o.reason.trim() !== "")) throw new Error(`${p}: an "expect" override needs a "reason"`);
  return o;
}

/**
 * SUPERSEDED_CODE_MAP (ruling 5) — a code a legacy case asserts whose rule §66 superseded, and the
 * code the §66 twin answers instead. Each APPLIED row cites the SPEC text that supersedes the old
 * rule AND names the new code. A row whose new code no SPEC section names is NOT applied (status
 * "owed"): grading a twin against an unnamed code would make the counter, not the SPEC, the
 * contract. Engines first; the rest of the superseded families are listed as owed.
 *
 * OWED FAMILIES (no rows yet — none of their cases is twinned today, so none is graded): §65 theme
 * codes (E-THEME-*, §66.17 — the theme body is not mechanically twinned, O17); §15/§16 component +
 * slot codes (E-COMPONENT-*, §66.15 — components are hand-migrated); §6.6 derived-cell codes whose
 * subject is the `const <x>` spelling (E-DERIVED-*, §66.9 rule 7); §6.3 compound codes (Tier 2 is
 * not twinned yet). Each gets rows when the fix rules start twinning its cases.
 */
export interface CodeMapRow {
  from: string;
  to: string | null;
  status: "applied" | "owed";
  spec: string;
}
export const SUPERSEDED_CODE_MAP: readonly CodeMapRow[] = [
  {
    from: "E-ENGINE-VAR-DUPLICATE",
    to: "E-SCOPE-010",
    status: "applied",
    spec: "§66.20 retires E-ENGINE-VAR-DUPLICATE with the <engine> element and §51.0.C auto-naming; §66.13.3 — the declaration's name IS its variable, so a second declaration of that name is a duplicate file-scope binding, E-SCOPE-010 (§7.6).",
  },
  {
    from: "E-ENGINE-STATE-CHILD-INVALID-VARIANT",
    to: "E-DECL-STATE-CHILD",
    status: "applied",
    spec: "§66.20 (S451 table \"Bootstrap codes named, with the legacy codes they supersede\"): E-DECL-STATE-CHILD supersedes E-ENGINE-STATE-CHILD-INVALID-VARIANT for a state-child tag that names no variant of the field's enum (§66.2.2 O52, §66.13.2). Ruling: user-voice-scrml.md S451 \"your recs\" (c) — \"§66.20 names E-DECL-STATE-CHILD / E-TYPE-VARIANT with the legacy codes each supersedes, so the counter's per-code mapping is SPEC-backed.\"",
  },
  {
    from: "E-ENGINE-RULE-INVALID-VARIANT",
    to: "E-DECL-STATE-CHILD",
    status: "applied",
    spec: "§66.20 (S451 table): E-DECL-STATE-CHILD supersedes E-ENGINE-RULE-INVALID-VARIANT for a `rule=` target that is no variant of the field's enum (§66.13.2, §51.0.F). Ruling: user-voice-scrml.md S451 \"your recs\" (c).",
  },
  {
    from: "E-ENGINE-INITIAL-INVALID-VARIANT",
    to: "E-TYPE-VARIANT",
    status: "applied",
    spec: "§66.20 (S451 table): E-TYPE-VARIANT supersedes E-ENGINE-INITIAL-INVALID-VARIANT — `initial=.X` becomes the declaration's own value `=.X` (§66.13.3), and a bare variant its position's enum lacks is E-TYPE-VARIANT. Ruling: user-voice-scrml.md S451 \"your recs\" (c).",
  },
  {
    from: "E-CELL-NO-RENDER-SPEC",
    to: null,
    status: "owed",
    spec: "§66.20: its fire condition under §66 is OPEN (O51, §66.6.8); it polices the legacy Shape-1 `<x/>` during the window.",
  },
  {
    from: "E-CELL-RENDER-SPEC-NOT-BINDABLE",
    to: null,
    status: "owed",
    spec: "§66.20: retires with the right-hand-side form (no §66 successor named).",
  },
  {
    from: "E-DECL-RHS-INTERP-WRAPPED",
    to: null,
    status: "owed",
    spec: "§66.20: retires with the right-hand-side form (no §66 successor named).",
  },
  {
    from: "E-COMPONENT-010",
    to: null,
    status: "owed",
    spec: "§66.20: E-COMPONENT-010..-014 retire with the `props={…}` block (components are not mechanically twinned).",
  },
];

/** Apply the APPLIED rows of SUPERSEDED_CODE_MAP to an expect block (codes / notCodes / severity / codeCounts keys). */
export function mapSupersededCodes(ex: Record<string, any>): { expect: Record<string, any>; mapped: string[] } {
  const rows = new Map(SUPERSEDED_CODE_MAP.filter((r) => r.status === "applied" && r.to).map((r) => [r.from, r.to as string]));
  const mapped = new Set<string>();
  const m = (c: string) => {
    const to = rows.get(c);
    if (to) mapped.add(`${c}→${to}`);
    return to ?? c;
  };
  const out: Record<string, any> = { ...ex };
  if (Array.isArray(ex.codes)) out.codes = ex.codes.map(m);
  if (Array.isArray(ex.notCodes)) out.notCodes = ex.notCodes.map(m);
  if (ex.severity && typeof ex.severity === "object") out.severity = Object.fromEntries(Object.entries(ex.severity).map(([k, v]) => [m(k), v]));
  if (ex.codeCounts && typeof ex.codeCounts === "object") out.codeCounts = Object.fromEntries(Object.entries(ex.codeCounts).map(([k, v]) => [m(k), v]));
  return { expect: out, mapped: [...mapped].sort() };
}

export interface Twin {
  /** The case is legacy-dialect (a marker, or the fix rules change / refuse something). */
  candidate: boolean;
  /** Every file rewrote with no blocker. */
  twinned: boolean;
  source: string;
  auxFiles: Record<string, string>;
  rules: string[];
  /** `file:line rule: reason` for every blocker (empty when twinned). */
  blockers: string[];
}

/**
 * Generate a case's §66 twin with the `scrml fix` §66 rules (entry + every aux file).
 * `allowNonCompiling`: a conformance error case fails to compile BY DESIGN, so the S464 refusal
 * (`scrml fix` does not rewrite a file that does not compile — a CLI contract) is off here; the
 * twin of an error case is checked against the bootstrap's expected codes, not verified by impl#1.
 * `wrapPageRoot`: a case whose root is `<page>` is program-wrapped (S475 ruling) — a case is a
 * whole program, not a route file of some shell. The CLI keeps a `<page>` root unwrapped.
 */
export function twinOf(c: { source: string; auxFiles: Record<string, string> }): Twin {
  const rules = new Set<string>();
  const blockers: string[] = [];
  let changed = false;
  const entry = fixS66(c.source, { filePath: "case.scrml", entry: true, auxSources: c.auxFiles, rules: TWIN_RULES, allowNonCompiling: true, wrapPageRoot: true });
  for (const a of entry.applied) rules.add(a.rule);
  for (const b of entry.blockers) blockers.push(`case.scrml:${b.line} ${b.rule}: ${b.reason}`);
  blockers.push(...unrewrittenMarkerBlockers("case.scrml", entry.output));
  changed ||= entry.changed;
  const auxFiles: Record<string, string> = {};
  for (const p of Object.keys(c.auxFiles).sort()) {
    const others = { ...c.auxFiles, "case.scrml": c.source };
    delete others[p];
    const r = fixS66(c.auxFiles[p], { filePath: p, entry: false, auxSources: others, rules: TWIN_RULES, allowNonCompiling: true });
    for (const a of r.applied) rules.add(a.rule);
    for (const b of r.blockers) blockers.push(`${p}:${b.line} ${b.rule}: ${b.reason}`);
    blockers.push(...unrewrittenMarkerBlockers(p, r.output));
    changed ||= r.changed;
    auxFiles[p] = r.output;
  }
  const candidate = legacyMarkers(c.source).length > 0 || changed || blockers.length > 0;
  return { candidate, twinned: candidate && blockers.length === 0, source: entry.output, auxFiles, rules: [...rules].sort(), blockers };
}

// ---------------------------------------------------------------------------
// The bootstrap
// ---------------------------------------------------------------------------

interface Diag {
  code: string;
  /** The code's §34 severity — "Error" | "Warning" | "Info" (compiler/self-host-v2/severity.scrml). */
  severity?: string;
  message: string;
  file: string;
}

/** A diagnostic's §34 severity as a conformance `severity` value ("error" | "warning" | "info"), or null. */
export function severityOfDiag(d: Diag): string | null {
  return typeof d.severity === "string" ? d.severity.toLowerCase() : null;
}

export interface Bootstrap {
  mods: Record<string, any>;
  /** Every diagnostic-code string LITERAL in the bundle's scrml sources — the codes the bootstrap
   *  can emit at all. Used only to ANNOTATE (vacuous passes; unimplemented-check FAILs), never to
   *  change a verdict. */
  knownCodes: Set<string>;
}

/** The quoted `"E-…"` / `"W-…"` / `"I-…"` literals in the given scrml sources. */
export function codeLiterals(sources: string[]): Set<string> {
  const out = new Set<string>();
  for (const s of sources) for (const m of s.matchAll(/"([EWI]-[A-Z0-9]+(?:-[A-Z0-9]+)*)"/g)) out.add(m[1]);
  return out;
}

/** Build + load the bootstrap (the slice-m2 bundle: core..measure + lex/ast/parse/analyze/lower). */
export async function loadBootstrapModules(): Promise<Bootstrap> {
  const { loadM2, M2_MODULES } = await import("../compiler/self-host-v2/slice-m2/harness.js");
  const { mods } = loadM2();
  for (const m of ["parse", "link", "analyze", "lower", "check", "print"]) {
    if (!mods[m]) throw new Error(`bootstrap module '${m}' missing from the slice-m2 bundle`);
  }
  const knownCodes = codeLiterals((M2_MODULES as string[]).map((m) => readFileSync(join(SELF_HOST_V2, m), "utf8")));
  return { mods, knownCodes };
}

/**
 * The front end, phase-separated: the ONE driver, compiler/self-host-v2/slice-m2/lowered.js
 * `frontEnd` (s452-boot-determinism — this used to be a copy of it that read the entry off the
 * list's last position). The file SET goes in in any order; link.scrml canonicalizes it (path
 * order, then link order), so a verdict is a function of the case's files alone. The entry is
 * named. The PARSE-phase diagnostics are kept apart — they decide the `parse-reject` bucket.
 * s471: `frontEndStdlib` — the same front end, with the `scrml:` stdlib modules a case imports
 * supplied as source exactly as `scrml-boot` supplies them (a module the bootstrap does not
 * compile is withdrawn, and its import refused by name at the import).
 */
function frontEnd(mods: Record<string, any>, files: Array<{ path: string; src: string }>, entry: string) {
  const r = sharedFrontEnd(mods, files, entry);
  // `infos`: the bootstrap's non-fatal I- notes (s449 — SPEC §55.17.6 I-FORM-SUBMIT-GATED "reports in
  // the warnings stream"), kept apart from `diags` by the bootstrap.
  return { core: r.core, parseDiags: r.parseDiags as Diag[], diags: r.diags as Diag[], infos: ((r.infos ?? []) as Diag[]) };
}

/** Code-unit order (no locale): the report's order cannot depend on the build host's locale. */
export function codeUnitCmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * s477 — the tool run half (SPEC §64, §20.7): print the bootstrap's own `kind="tool"` module
 * (print-server.scrml printTool, its foreign slices sealed by slice-m1/tool-slices.js), write it beside
 * its runtime into a fresh directory (a relative SQLite path resolves there), RUN it with `bun`, and
 * return what it wrote to stdout — compared byte-for-byte with `expect.stdout`, as impl#1's adapter does.
 */
async function runBootstrapTool(boot: Bootstrap, core: any, sealed: unknown[]): Promise<{ refused: string[]; stdout: string; stderr: string; exitCode: number }> {
  const dir = mkdtempSync(join(tmpdir(), "scrml-conf-tool-"));
  try {
    const to = boot.mods["print-server"].printTool(core, "case.tool.js", "scrml-server-runtime.js", dir, sealed);
    if (to.refused && to.refused.length > 0) return { refused: to.refused as string[], stdout: "", stderr: "", exitCode: 1 };
    writeFileSync(join(dir, "case.tool.js"), String(to.js));
    copyFileSync(BOOT_RUNTIME, join(dir, "runtime.js"));
    copyFileSync(BOOT_SERVER_RUNTIME, join(dir, "scrml-server-runtime.js"));
    const proc = Bun.spawnSync(["bun", join(dir, "case.tool.js")], { cwd: dir, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
    return { refused: [], stdout: new TextDecoder().decode(proc.stdout), stderr: new TextDecoder().decode(proc.stderr), exitCode: proc.exitCode ?? 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The runtime half's SSR / tool selectors — halves the bootstrap emits no client artifact for.
 *  (s454 U1b: `serverStub` is not one — its stub answers the client artifact's calls. s468 U1c:
 *  `serverDb` is not one — the bootstrap's own server artifact answers them, `serverFetch`.) */
export function nonClientRuntimeKeys(c: LoadedCase): string[] {
  const e = c.expected.expect as Record<string, unknown>;
  return ["firstPaint", "stdout", "ssr"].filter((k) => e[k] !== undefined && e[k] !== false);
}

/** A route of the bootstrap's client artifact (print.scrml `Output.routes` — the manifest). */
export type BootRoute = { fn: string; path: string; value: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (v: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(v, k);

/**
 * s454 (U1b, design Item 3.4) — the bootstrap's `serverStub` adapter: a `fetch` that answers the
 * client artifact's calls (`rt.call` POSTs to a route of the manifest) with HTTP-shaped responses,
 * keyed — like impl#1's adapter — by the IMPL-NEUTRAL scrml-source function name. The bootstrap's
 * client decodes STRICTLY (§57.4 R10), so the stub's values are read under impl#2's wire rules:
 *   - a plain value → 200 + its JSON (a raw `null` is not absence: the §57.2 envelope is);
 *   - `null` / no stub, for a function that yields no value → 204 (the no-value contract); no stub
 *     for a value function → 200 `null` (impl#1's "deterministic empty 200" — which a strict
 *     client reads as Malformed);
 *   - `{ "__serverError": { type, variant, data?, status? } }` → `status` (default 500, §19.9.2) + the
 *     §57.8 `fail` envelope `{ __scrml_error: true, type, variant, data }` (`data` absent → `{}`, the
 *     §57.8 shape of a variant with no fields);
 *   - `{ "__httpError": { status, body? } }` → that status + the raw body (no envelope);
 *   - `{ "__batches": [r0, …] }` → batch 0 (the bootstrap has no body split — U1d — so a route is
 *     one batch).
 * An impl#1-shaped error stub (`type: "CpsError"`) answering a function with another declared enum
 * is therefore `Transport(Malformed)` on the bootstrap — the case's `_` arm still catches it.
 */
/**
 * s473 — the client runtime sends a call to an ABSOLUTE same-origin URL (runtime.js `ownOriginUrl`:
 * resolved against `location.href`, never the `<base>`, SPEC §5.2 "Data never moves the document
 * base"). The stub and the server seam are reached by path; a request for another origin is not
 * the page's server, and is refused as a network failure would be.
 */
function requestPath(input: unknown): string {
  const raw = typeof input === "string" ? input : String((input as { url?: string })?.url ?? input);
  const here = String((globalThis as any).location?.href ?? "http://localhost/");
  const u = new URL(raw, here);
  if (u.origin !== new URL(here).origin) throw new TypeError("a request for another origin (" + u.origin + ")");
  return u.pathname + u.search;
}

export function stubFetch(stub: Record<string, unknown>, routes: BootRoute[]) {
  const response = (status: number, text: string) => ({ status, text: () => Promise.resolve(text) });
  return async (input: unknown): Promise<unknown> => {
    const url = requestPath(input);
    const r = routes.find((x) => x.path === url);
    let body: unknown = r && own(stub, r.fn) ? stub[r.fn] : undefined;
    if (isObj(body) && Array.isArray(body.__batches)) body = (body.__batches as unknown[])[0];
    if (isObj(body) && own(body, "__serverError")) {
      const e = body.__serverError as { type?: unknown; variant?: unknown; data?: unknown; status?: unknown };
      const status = typeof e.status === "number" ? e.status : 500;
      return response(status, JSON.stringify({ __scrml_error: true, type: e.type, variant: e.variant, data: e.data === undefined ? {} : e.data }));
    }
    if (isObj(body) && own(body, "__httpError")) {
      const h = body.__httpError as { status?: unknown; body?: unknown };
      const status = typeof h.status === "number" ? h.status : 500;
      return response(status, JSON.stringify(h.body === undefined ? { error: "Internal server error", detail: "" } : h.body));
    }
    if (body === undefined || body === null) {
      if (r && !r.value) return response(204, "");
      return response(200, "null");
    }
    return response(200, JSON.stringify(body));
  };
}

// ---------------------------------------------------------------------------
// s468 (U1c) — THE SERVER-EXECUTOR SEAM (U1 design §4, "a new server executor seam calls
// `createServer({ sql: <case stub | real> })` for `serverDb` / `sqlEngine:"real"` cases"). The
// bootstrap's OWN server artifact (print-server.scrml) answers the client artifact's calls — no
// stub, no impl#1. The case's `serverDb` (impl-neutral, keyed by TABLE name) is the database:
//   - `sqlEngine: "real"`: a fresh in-memory SQLite (Bun.SQL, the engine a deployed server runs),
//     each seeded table created from its rows' keys and JS types (the adapter's loose-infer; a case
//     with `<schema>` never gets here — the bootstrap refuses `<schema>`);
//   - otherwise impl#1's adapter stub semantics (conformance/adapters/impl1-ts.ts makeSqlStub): every
//     query answers its FROM table's rows (a fresh copy each time; WHERE / bound values ignored), a
//     statement with no FROM answers [].
// The host injects the driver (`connect`) and builds responses as plain records (`respond`) — the
// GLOBAL Request / Response here are happy-dom's, which drop `Cookie` / `Set-Cookie`. The client's
// requests carry `document.cookie` and a `Set-Cookie` answer is applied to it (the browser's jar), so
// the §39.2.3 double-submit pair runs for real.
// ---------------------------------------------------------------------------
type ServerDb = Record<string, unknown[]>;
type BootServer = { js: string; serverDb: ServerDb; sqlEngine: string };

function headerBag(h: Record<string, unknown> | undefined) {
  const m = new Map<string, string>();
  for (const [k, v] of Object.entries(h ?? {})) m.set(k.toLowerCase(), String(v));
  return { get: (n: string) => (m.has(String(n).toLowerCase()) ? (m.get(String(n).toLowerCase()) as string) : null) };
}

function stubSql(db: ServerDb) {
  return (strings: TemplateStringsArray) => {
    const q = strings.join(" ");
    const m = /\bFROM\s+["'`]?(\w+)/i.exec(q);
    const table = m ? m[1] : null;
    const rows = table && Array.isArray(db[table]) ? db[table] : [];
    return Promise.resolve(rows.map((r) => (r && typeof r === "object" ? { ...(r as object) } : r)));
  };
}

async function realSql(db: ServerDb) {
  const { SQL } = await import("bun");
  const sql = new SQL(":memory:");
  const qid = (id: string) => '"' + String(id).replace(/"/g, '""') + '"';
  const colType = (v: unknown) => (typeof v === "number" ? (Number.isInteger(v) ? "INTEGER" : "REAL") : typeof v === "boolean" ? "INTEGER" : "TEXT");
  for (const table of Object.keys(db)) {
    const rows = Array.isArray(db[table]) ? db[table] : [];
    const cols = new Map<string, string>();
    for (const r of rows) {
      if (r && typeof r === "object") for (const [k, v] of Object.entries(r as object)) if (!cols.has(k)) cols.set(k, colType(v));
    }
    if (cols.size === 0) throw new Error(`serverDb table "${table}" has no seed row to infer its columns from`);
    await sql.unsafe(`CREATE TABLE ${qid(table)} (${[...cols].map(([c, t]) => `${qid(c)} ${t}`).join(", ")})`);
    for (const r of rows) {
      const keys = Object.keys(r as object);
      const vals = keys.map((k) => { const v = (r as Record<string, unknown>)[k]; return typeof v === "boolean" ? (v ? 1 : 0) : v; });
      await sql.unsafe(`INSERT INTO ${qid(table)} (${keys.map(qid).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`, vals);
    }
  }
  return sql;
}

/** A `fetch` over the bootstrap's server artifact; `inflight` counts requests not yet answered. */
async function serverFetch(dir: string, server: BootServer) {
  copyFileSync(BOOT_RUNTIME, join(dir, "runtime.js"));
  copyFileSync(BOOT_SERVER_RUNTIME, join(dir, "scrml-server-runtime.js"));
  writeFileSync(join(dir, "program.server.js"), server.js);
  const mod = await import(join(dir, "program.server.js"));
  const driver = server.sqlEngine === "real" ? await realSql(server.serverDb) : stubSql(server.serverDb);
  const srv = mod.createServer({
    connect: () => driver,
    log: () => {},
    respond: (status: number, headers: Record<string, unknown>, body: string | null) =>
      ({ status, headers: headerBag(headers), text: () => Promise.resolve(body ?? "") }),
  });
  const state = { inflight: 0 };
  const fetchFn = async (path: unknown, init: { method?: string; headers?: Record<string, unknown>; body?: string }) => {
    state.inflight++;
    try {
      const doc = (globalThis as any).document;
      const headers: Record<string, unknown> = { ...(init?.headers ?? {}) };
      if (doc && doc.cookie) headers.Cookie = doc.cookie;
      const body = init?.body ?? "";
      const req = { url: "http://localhost" + requestPath(path), method: init?.method ?? "GET", headers: headerBag(headers), text: () => Promise.resolve(body) };
      const res = await srv.fetch(req);
      const set = res.headers.get("Set-Cookie");
      if (set && doc) doc.cookie = String(set).split(";")[0] + "; Path=/";
      return res;
    } finally {
      state.inflight--;
    }
  };
  return { fetchFn, state };
}

function between(html: string, open: string, close: string): string {
  const i = html.indexOf(open);
  const j = html.lastIndexOf(close);
  return i === -1 || j === -1 ? "" : html.slice(i + open.length, j);
}

/**
 * Execute the bootstrap's artifact for one case and return `{ dom, state, body }` — the same
 * observation impl#1's adapter returns. The OQ3 hook is published over the bootstrap runtime's own
 * model (the program instance's fields by source name), exactly as the M3 substitute's executor
 * (compiler/self-host-v2/slice-m3/substitute.js `executeClient`) does — duplicated here rather than
 * imported because importing that module builds the M3 ingest bundle as a side effect.
 */
export async function runBootstrapArtifact(html: string, js: string, input: InputStep[], serverStub: Record<string, unknown> | undefined, routes: BootRoute[], server?: BootServer) {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
  // s468 (U1c): a page served from an origin, so `document.cookie` holds the CSRF cookie;
  // s473: every case — the runtime makes no request from a document whose URL cannot be a base
  // (about:blank), as a browser's relative fetch there fails too
  GlobalRegistrator.register({ url: "http://localhost/" });
  // s454 (U1b): the client artifact's server calls are answered by the case's stub (none: every call 501-free empty)
  // s468 (U1c): or, for a `serverDb` case, by the bootstrap's own server artifact
  const realFetch = (globalThis as any).fetch;
  const clock = new FakeClock();
  const dir = mkdtempSync(join(tmpdir(), "scrml-bootconf-"));
  let inflight = { inflight: 0 };
  if (server) {
    const sf = await serverFetch(dir, server);
    (globalThis as any).fetch = sf.fetchFn;
    inflight = sf.state;
  } else {
    (globalThis as any).fetch = stubFetch(serverStub ?? {}, routes);
  }
  try {
    const doc = (globalThis as any).document;
    const strip = (s: string) => s.replace(/<script[^>]*><\/script>/g, "");
    doc.head.innerHTML = strip(between(html, "<head>", "</head>"));
    doc.body.innerHTML = strip(between(html, "<body>", "</body>")).trim();
    copyFileSync(BOOT_RUNTIME, join(dir, "scrml-runtime.js"));
    writeFileSync(join(dir, "program.client.js"), js);
    clock.install();
    const rt = await import(join(dir, "scrml-runtime.js"));
    await import(join(dir, "program.client.js"));
    const UNDEFINED_CELL = "<undefined — no scrml value is undefined (§42.5)>";
    const program = () => [...rt.devtools.instances.values()].find((i: any) => i.id === 0 && i.decl.name === "program");
    const hook: ConformanceHook = {
      snapshot() {
        const inst = program();
        const cells: Record<string, unknown> = {};
        if (inst) {
          const snap = rt.snapshot(inst);
          // s469 (#1471 delta review LOW): `undefined` is NOT `not` here — no scrml value is
          // `undefined` (§42.5), so a cell holding it is a defect a case must fail on, never a
          // `null` an assertion could accept. It is kept as a distinct sentinel.
          for (const k of Object.keys(snap)) cells[k] = snap[k] === undefined ? UNDEFINED_CELL : snap[k];
        }
        return { cells, derived: {} };
      },
      // s468 (U1c): a server round trip is real I/O (and a CSRF retry is two of them) — settle
      // only once no request is in flight, plus one hop for the continuations that follow.
      async settled() {
        const hop = () => new Promise<void>((r) => { Promise.resolve().then(() => setTimeout(r, 0)); });
        await hop();
        for (let i = 0; i < 1000 && inflight.inflight > 0; i++) await hop();
        await hop();
      },
    };
    (globalThis as any).__scrml_conformance = hook;
    doc.dispatchEvent(new (globalThis as any).Event("DOMContentLoaded", { bubbles: true }));
    await hook.settled();
    await driveInputs(doc, input, hook, clock);
    await hook.settled();
    return { dom: normalizeDom(doc.body), state: hook.snapshot(), body: doc.body };
  } finally {
    clock.restore();
    (globalThis as any).fetch = realFetch;
    delete (globalThis as any).__scrml_conformance;
    rmSync(dir, { recursive: true, force: true });
  }
}

const stableKey = (v: unknown): string => {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(stableKey).join(",") + "]";
  const o = v as Record<string, unknown>;
  return "{" + Object.keys(o).sort().map((k) => JSON.stringify(k) + ":" + stableKey(o[k])).join(",") + "}";
};

/**
 * The codes-half assertions, judged exactly as conformance/run.ts `runCase` judges impl#1: the codes
 * are the union of BOTH streams (`diags` and the non-fatal `infos`). Severity is each diagnostic's
 * own §34 severity (the `severity` field the bootstrap derives from the code); every occurrence of
 * an asserted code must carry the asserted severity.
 */
export function codesHalfFailures(ex: Record<string, any>, diags: Diag[], infos: Diag[] = []): string[] {
  const all = diags.concat(infos);
  const emitted = new Set(all.map((d) => d.code));
  const counts: Record<string, number> = {};
  for (const d of all) counts[d.code] = (counts[d.code] ?? 0) + 1;
  const out: string[] = [];
  for (const c of ex.codes ?? []) if (!emitted.has(c)) out.push(`missing ${c}`);
  for (const c of ex.notCodes ?? []) if (emitted.has(c)) out.push(`forbidden ${c} fired`);
  for (const p of ex.notCodePrefixes ?? []) for (const c of emitted) if (c.startsWith(p)) out.push(`forbidden family ${p}* fired: ${c}`);
  for (const [c, want] of Object.entries(ex.severity ?? {})) {
    if (!emitted.has(c)) { out.push(`severity: ${c} did not fire (expected ${want})`); continue; }
    const got = [...new Set(all.filter((d) => d.code === c).map(severityOfDiag))];
    if (got.includes(null)) out.push(`severity unobservable: ${c} fired with no severity on its Diag (expected ${want})`);
    else if (got.some((g) => g !== want)) out.push(`severity: ${c} fired as ${got.sort().join("+")} (expected ${want})`);
  }
  for (const [c, want] of Object.entries(ex.codeCounts ?? {})) {
    if (typeof want !== "number" || !Number.isInteger(want) || want < 0) out.push(`codeCounts['${c}'] malformed`);
    else if ((counts[c] ?? 0) !== want) out.push(`count: ${c} fired ${counts[c] ?? 0} time(s), expected exactly ${want}`);
  }
  return out;
}

/**
 * s472 (s472-boot-payload-variant) — a cell's value as the CONFORMANCE CONTRACT states it.
 * The bootstrap holds a payload-variant value as `{ variant, data: [v0, v1, …] }` — the payload
 * POSITIONAL, in declared field order (print.scrml "THE ENUM VALUE SHAPE": no field name is ever
 * a key, by construction). That in-memory shape is an implementation freedom (D3: codes +
 * runtime effect). A case states an enum value in the one SPEC shape, §57.8: `{ "variant": "V",
 * "data": { <declared field>: … } }`. So a `state` assertion is judged on the snapshot re-keyed
 * by the cell's DECLARED type from the lowered Core — type-directed, never by guessing from the
 * value: a payload variant's `data` takes its fields' names, recursively through structs,
 * tapes, `T | not` and nested enums; every other value is unchanged.
 */
type CoreTy = { variant: string; data?: any } | string;
function tyTag(t: CoreTy): string { return typeof t === "string" ? t : t.variant; }
function canonValue(core: any, ty: CoreTy, v: unknown, depth = 0): unknown {
  if (v === null || v === undefined || depth > 64) return v;
  const tag = tyTag(ty);
  if (tag === "Maybe") return canonValue(core, (ty as any).data.inner, v, depth + 1);
  if (tag === "Seq") return Array.isArray(v) ? v.map((x) => canonValue(core, (ty as any).data.elem, x, depth + 1)) : v;
  if (tag !== "Named") return v;
  const symId = (ty as any).data.sym.id;
  const def = (core.types ?? []).find((t: any) => t.data.sym.id === symId);
  if (!def || typeof v !== "object") return v;
  if (def.variant === "StructDef") {
    const out: Record<string, unknown> = { ...(v as Record<string, unknown>) };
    for (const f of def.data.fields) if (f.sym.hint in out) out[f.sym.hint] = canonValue(core, f.ty, out[f.sym.hint], depth + 1);
    return out;
  }
  const o = v as { variant?: unknown; data?: unknown };
  if (def.variant !== "EnumDef" || typeof o.variant !== "string" || !Array.isArray(o.data)) return v;
  const vd = def.data.variants.find((x: any) => x.sym.hint === o.variant);
  if (!vd || vd.fields.length !== o.data.length) return v;
  const data: Record<string, unknown> = {};
  vd.fields.forEach((f: any, i: number) => { data[f.sym.hint] = canonValue(core, f.ty, (o.data as unknown[])[i], depth + 1); });
  return { variant: o.variant, data };
}
function canonState(core: any, r: { dom: string; state: { cells: any; derived: any }; body: any }) {
  const prog = (core?.decls ?? []).find((d: any) => d.sym.id === core.program.id);
  if (!prog) return r;
  const cells: Record<string, unknown> = { ...r.state.cells };
  for (const f of prog.fields) if (f.sym.hint in cells) cells[f.sym.hint] = canonValue(core, f.ty, cells[f.sym.hint]);
  return { ...r, state: { ...r.state, cells } };
}

/** The runtime-half assertions over one observation, judged as conformance/run.ts `runtimeBody`. */
function runtimeHalfFailures(ex: Record<string, any>, r: { dom: string; state: { cells: any; derived: any }; body: any }): string[] {
  const out: string[] = [];
  if (ex.state) {
    const merged = { ...r.state.cells, ...r.state.derived };
    for (const k of Object.keys(ex.state)) {
      if (!(k in merged)) out.push(`state: cell '${k}' absent from snapshot`);
      else if (stableKey(merged[k]) !== stableKey(ex.state[k])) out.push(`state: cell '${k}' expected ${JSON.stringify(ex.state[k])}, got ${JSON.stringify(merged[k])}`);
    }
  }
  if (ex.dom !== undefined && r.dom !== ex.dom) out.push(`dom (whole-tree) mismatch: expected ${JSON.stringify(ex.dom)} got ${JSON.stringify(r.dom)}`);
  if (ex.domAnchored) for (const f of runAnchored(r.body, ex.domAnchored).failures) out.push("domAnchored: " + f);
  return out;
}

const PARSE_PHASE_HINT = /^E-(PARSE|SYNTAX|CLOSER|UNQUOTED)-/;

/**
 * S473 D29 / D30 — the §34.2 PARSER SPELLINGS: a bootstrap parser code that is the same rule as a
 * SPEC code ("one code per rule"; §34.2 rows E-PARSE-NO-NULL / E-PARSE-STRICT-EQ). A case is graded
 * as if the SPEC code had fired (SPEC §62.2: "A §34.2 parser spelling of a rule … counts as the
 * expected code" — the PA reading of D29). The rewrite is applied to the bootstrap's diagnostics
 * before ANY grading, so a required code is met, a forbidden one is caught, and the parse-reject
 * rule sees the SPEC code (E-SYNTAX-042 is parse-phase by its prefix; E-EQ-004 is not). A new row
 * needs a §34.2 row naming the bootstrap spelling as an alias — never a counter-only mapping.
 */
export const PARSER_SPELLINGS: Readonly<Record<string, string>> = {
  "E-PARSE-NO-NULL": "E-SYNTAX-042",
  "E-PARSE-STRICT-EQ": "E-EQ-004",
};
export function specSpelling<T extends { code: string }>(ds: T[]): T[] {
  return ds.map((d) => (PARSER_SPELLINGS[d.code] ? { ...d, code: PARSER_SPELLINGS[d.code] } : d));
}

export interface ClassifyOptions {
  /** Grade legacy-dialect cases on their generated §66 twin (default true). */
  twins?: boolean;
}

/** Classify ONE case on the bootstrap. Never throws (a throw is the CRASH bucket). */
export async function classifyCase(boot: Bootstrap, c: LoadedCase, opts: ClassifyOptions = {}): Promise<CaseVerdict> {
  const ex0 = c.expected.expect as Record<string, any>;
  const legacy = legacyMarkers(c.source);
  if (opts.twins === false) return gradeCase(boot, c, { source: c.source, auxFiles: c.auxFiles, ex: ex0, legacy });
  const area = c.relDir.split("/")[0];
  const notTwinned = (reason: string, failures: string[], override: CaseVerdict["override"] = null): CaseVerdict => ({
    relDir: c.relDir, area, bucket: "NOT-TWINNED", reason, emitted: [], unexpected: [], unexpectedErrors: [], failures, runtimeExecuted: false,
    vacuous: false, unimplementedCodes: [], legacyMarkers: legacy, twin: false, twinRules: [], mapped: [], override,
  });
  let tw: Twin;
  try {
    tw = twinOf(c);
  } catch (e) {
    return notTwinned("fix threw", [String((e as Error)?.message ?? e).split("\n")[0]]);
  }
  if (!tw.candidate) return gradeCase(boot, c, { source: c.source, auxFiles: c.auxFiles, ex: ex0, legacy: [] });
  let ov: DialectOverride | null;
  try {
    ov = readDialectOverride(c.dir);
  } catch (e) {
    return { ...notTwinned("malformed dialect.s66", [String((e as Error).message)]), bucket: "INVALID" };
  }
  if (ov?.exclude) return notTwinned(`excluded (dialect.s66): ${ov.exclude}`, [], "exclude");
  if (!tw.twinned) return notTwinned(`not mechanical: ${summarizeBlockers(tw.blockers)}`, tw.blockers);
  const { expect: mappedEx, mapped } = ov?.expect ? { expect: ov.expect as Record<string, any>, mapped: [] } : mapSupersededCodes(ex0);
  const ex = { codes: [], notCodes: [], ...mappedEx };
  const verdict = await gradeCase(boot, c, { source: tw.source, auxFiles: tw.auxFiles, ex, legacy: [] });
  const out: CaseVerdict = { ...verdict, legacyMarkers: legacy, twin: true, twinRules: tw.rules, mapped, override: ov?.expect ? "expect" : null };
  // A twin is GENERATED: an error the case does not assert is a codemod-defect signal (or a
  // bootstrap one), never a free pass. A passing twin that emitted one is graded FAIL.
  const extraErrors = out.unexpectedErrors;
  if ((out.bucket === "PASS" || out.bucket === "CODES-ONLY") && extraErrors.length > 0) {
    return {
      ...out,
      bucket: "FAIL",
      reason: "twin-extra-error",
      vacuous: false,
      failures: [`twin emitted unasserted error(s): ${extraErrors.join(", ")}`],
      unimplementedCodes: unimplementedRequired(ex, boot.knownCodes),
    };
  }
  return out;
}

/** A blocker list as one short, stable reason (the distinct `rule: reason` texts, first 3). */
export function summarizeBlockers(blockers: string[]): string {
  const distinct = [...new Set(blockers.map((b) => b.replace(/^[^ ]+ /, "")))];
  return distinct.slice(0, 3).join(" · ") + (distinct.length > 3 ? ` · (+${distinct.length - 3} more)` : "");
}

interface GradeInput {
  source: string;
  auxFiles: Record<string, string>;
  ex: Record<string, any>;
  legacy: string[];
}

/** Grade one (source, expectations) pair on the bootstrap. Never throws. */
async function gradeCase(boot: Bootstrap, c: LoadedCase, g: GradeInput): Promise<CaseVerdict> {
  const area = c.relDir.split("/")[0];
  const ex = g.ex;
  const legacy = g.legacy;
  const v = (bucket0: Bucket, reason0: string, rest: Partial<CaseVerdict> = {}): CaseVerdict => {
    // A legacy-dialect case is never a FAIL (brief: dialect artefacts are their own bucket) — even
    // when the bootstrap ACCEPTED the legacy form with no unexpected code and then answered wrong.
    // That silent acceptance is reported (reason `accepted-silently`), not hidden.
    const silent = bucket0 === "FAIL" && legacy.length > 0;
    const bucket: Bucket = silent ? "LEGACY" : bucket0;
    const reason = silent ? `${legacy.join("+")} · accepted-silently, then ${reason0} wrong` : reason0;
    const out: CaseVerdict = {
      relDir: c.relDir,
      area,
      bucket,
      reason,
      emitted: [],
      unexpected: [],
      unexpectedErrors: [],
      failures: [],
      runtimeExecuted: false,
      vacuous: false,
      unimplementedCodes: [],
      legacyMarkers: legacy,
      twin: false,
      twinRules: [],
      mapped: [],
      override: null,
      ...rest,
    };
    if (bucket === "PASS" || bucket === "CODES-ONLY") out.vacuous = isVacuousPass(ex, boot.knownCodes, out.runtimeExecuted);
    if (bucket === "FAIL") out.unimplementedCodes = unimplementedRequired(ex, boot.knownCodes);
    return out;
  };
  const shape = validateExpectContainers(ex);
  if (shape.length > 0) return v("INVALID", "malformed expect", { failures: shape });

  // the case's file SET (its aux imports + the entry); the front end orders it
  const files = [
    ...Object.keys(g.auxFiles).map((p) => ({ path: p, src: g.auxFiles[p] })),
    { path: "case.scrml", src: g.source },
  ];
  let fe: ReturnType<typeof frontEnd>;
  try {
    fe = frontEnd(boot.mods, files, "case.scrml");
  } catch (e) {
    return v("CRASH", "front end threw", { failures: [String((e as Error)?.message ?? e).split("\n")[0]] });
  }
  fe = { ...fe, parseDiags: specSpelling(fe.parseDiags), diags: specSpelling(fe.diags), infos: specSpelling(fe.infos) };
  // s477 — a `kind="tool"` program's foreign slices are judged as `scrml-boot compile` judges them
  // (slice-m1/tool-slices.js: their shape, E-FOREIGN-006, E-FOREIGN-007); a refused slice leaves no module.
  let toolSealed: unknown[] = [];
  if (fe.core != null && fe.core.tool != null) {
    const { prepareToolSlices } = await import("../compiler/self-host-v2/slice-m1/tool-slices.js");
    const prep = prepareToolSlices(boot.mods["print-server"].toolSlices(fe.core), (p: string) => files.find((f) => f.path === p)?.src);
    toolSealed = prep.sealed;
    if (prep.diags.length > 0) {
      const extra: Diag[] = prep.diags.map((d: { code: string; message: string; file: string }) => ({ code: d.code, severity: "Error", message: d.message, file: d.file }));
      fe = { ...fe, diags: [...fe.diags, ...extra], core: null };
    }
  }
  // s483 r2 (#2128 r1 re-review H2): a LANGUAGE error the printer reports — today only §66.13.5 rule 7a's
  // client-reach rule, E-DECL-INVARIANT-IMPURE (print.scrml invLeakRefusal: the §7.6 (b) classification exists
  // only over the Core program) — is part of the compile's code half, as `scrml-boot compile` reports it
  // (refusalDiag). A printer refusal coded E-BOOTSTRAP-* stays what it was: an unsupported construct, judged
  // where the runtime half prints (below). Read only when the front end reported no error; a printer throw here
  // is left to the runtime half, which reports it as before.
  if (fe.core != null && fe.core.tool == null && !fe.diags.some((d) => severityOfDiag(d) === "error")) {
    try {
      const pre = boot.mods.print.printProgram(fe.core, "program.client.js", "scrml-runtime.js");
      for (const r of (pre.refused ?? []) as string[]) {
        const m = /^([EWI]-[A-Z0-9]+(?:-[A-Z0-9]+)*):\s*([\s\S]*)$/.exec(String(r));
        if (m && !m[1].startsWith("E-BOOTSTRAP-")) fe = { ...fe, diags: [...fe.diags, { code: m[1], severity: "Error", message: m[2], file: "case.scrml" } as Diag], core: null };
      }
    } catch {
      // (the runtime half prints again and reports a throw as it always has)
    }
  }
  const expectedCodes = new Set<string>(ex.codes ?? []);
  const emitted = [...new Set(fe.diags.map((d) => d.code))].sort();
  const unexpected = emitted.filter((code) => !expectedCodes.has(code));
  const errorCodes = new Set(fe.diags.concat(fe.infos).filter((d) => severityOfDiag(d) !== "warning" && severityOfDiag(d) !== "info").map((d) => d.code));
  const unexpectedErrors = unexpected.filter((code) => errorCodes.has(code));
  const base = { emitted, unexpected, unexpectedErrors };

  if (legacy.length > 0 && unexpected.length > 0) return v("LEGACY", legacy.join("+"), base);
  // s452-boot-arm-pipe: only an ERROR-severity parse diagnostic is a parse rejection. A parse-phase
  // Warning / Info (W-ARM-PIPE-LEGACY, §19.4.5 — the first one) means the parser KNEW the form and
  // accepted it (§34: Warning and Info "do not fail the compile"); it is graded like any other
  // unasserted non-error code (allowed), never bucketed UNSUPPORTED.
  // S473 D30 (SPEC §62.2 "Grading an implementation against a case"): an unexpected Error-severity
  // parse-phase diagnostic is a FAIL — the parser rejected or misread the program as written. It is
  // NOT UNSUPPORTED (only E-BOOTSTRAP-UNSUPPORTED is, below): bucketing it there hid code drift on
  // error cases (a case expecting E-CTX-001 answered E-PARSE-UNCLOSED) and the import-cycle hole.
  // s489-grader-reorder (#2330 review LOW-3, #2332 item 3): so this check runs BEFORE the UNSUPPORTED one —
  // D30: UNSUPPORTED is "for nothing else; an unexpected parse-phase error is not UNSUPPORTED". Checked after
  // it, a parse error on a case that also carried a named refusal was hidden in UNSUPPORTED (a worker's
  // `when message(data) { … }` misread as two missing `;`, beside the nested-`<program>` refusal — 82 cases
  // at 36b094c81). The parser's own named refusal (E-BOOTSTRAP-UNSUPPORTED raised in parse.scrml) is that
  // refusal, not a parse reject. No parse error is excused as a "follow-on" of a refusal: D30 names no such
  // rule, and a span rule would hide exactly the drift D30 exposes (an error case refused around its whole
  // text answering E-PARSE-* for its asserted code). A cascade a refusal leaves behind is a recovery defect
  // in the bootstrap (the refusal does not cover the construct it names) — a FAIL, filed as a gap.
  const parseRejects = fe.parseDiags.filter((d) => d.code !== "E-BOOTSTRAP-UNSUPPORTED" && !expectedCodes.has(d.code) && errorCodes.has(d.code));
  if (parseRejects.length > 0 || unexpected.some((code) => PARSE_PHASE_HINT.test(code) && errorCodes.has(code))) {
    const shown = parseRejects.length > 0 ? parseRejects : fe.diags.filter((d) => !expectedCodes.has(d.code) && PARSE_PHASE_HINT.test(d.code) && errorCodes.has(d.code));
    const msgs = [...codesHalfFailures(ex, fe.diags, fe.infos), ...shown.slice(0, 3).map((d) => `${d.code}: ${d.message}`)];
    return v("FAIL", "parse-reject", { ...base, failures: msgs });
  }
  if (unexpected.includes("E-BOOTSTRAP-UNSUPPORTED")) {
    const msgs = [...new Set(fe.diags.filter((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED").map((d) => d.message))];
    return v("UNSUPPORTED", "bootstrap-unsupported", { ...base, failures: msgs });
  }

  const codeFailures = codesHalfFailures(ex, fe.diags, fe.infos);
  // The runtime-half selectors are read off the EFFECTIVE expectations (a twin's override may differ).
  const cx = { ...c, expected: { ...c.expected, expect: ex } } as LoadedCase;
  if (!hasRuntimeHalf(cx)) {
    return codeFailures.length === 0 ? v("PASS", "codes", base) : v("FAIL", "codes", { ...base, failures: codeFailures });
  }
  const nonClient = nonClientRuntimeKeys(cx);
  // s477 — a tool's stdout: executed on the bootstrap's own tool module
  if (nonClient.length === 1 && nonClient[0] === "stdout" && fe.core != null && fe.core.tool != null) {
    let tr: Awaited<ReturnType<typeof runBootstrapTool>>;
    try {
      tr = await runBootstrapTool(boot, fe.core, toolSealed);
    } catch (e) {
      return v("CRASH", "tool run threw", { ...base, runtimeExecuted: true, failures: [...codeFailures, String((e as Error)?.message ?? e).split("\n")[0]] });
    }
    if (tr.refused.length > 0) return v("UNSUPPORTED", "bootstrap-unsupported", { ...base, failures: tr.refused });
    const rt = tr.stdout === ex.stdout ? [] : [`stdout: expected ${JSON.stringify(ex.stdout)}, got ${JSON.stringify(tr.stdout)} (exit ${tr.exitCode}${tr.stderr ? `; stderr: ${tr.stderr.split("\n")[0]}` : ""})`];
    const all = [...codeFailures, ...rt];
    if (all.length === 0) return v("PASS", "codes+tool", { ...base, runtimeExecuted: true });
    return v("FAIL", codeFailures.length && rt.length ? "codes+runtime" : codeFailures.length ? "codes" : "runtime", { ...base, failures: all, runtimeExecuted: true });
  }
  if (nonClient.length > 0) {
    return codeFailures.length === 0
      ? v("CODES-ONLY", `runtime half not executable: ${nonClient.join("+")}`, base)
      : v("FAIL", "codes", { ...base, failures: codeFailures });
  }

  // The client runtime half — execute the bootstrap's own artifact.
  // s451: a compile with an error has no Core (lower.scrml's diagnostics gate), so no artifact
  // exists to execute — the runtime half cannot hold.
  if (fe.core == null) {
    return v("FAIL", codeFailures.length ? "codes+runtime" : "runtime", {
      ...base,
      failures: [...codeFailures, `runtime: no artifact — the compile reported an error (${emitted.filter((c) => errorCodes.has(c)).join(", ")})`],
    });
  }
  const ill = boot.mods.check.checkCore(fe.core) as string[];
  if (ill.length > 0) {
    return v("FAIL", codeFailures.length ? "codes+runtime" : "runtime", {
      ...base,
      failures: [...codeFailures, `runtime: the lowered Core is ill-formed (check): ${ill.slice(0, 3).join("; ")}`],
    });
  }
  let rtFailures: string[];
  try {
    const out = boot.mods.print.printProgram(fe.core, "program.client.js", "scrml-runtime.js");
    // s451 (U1a): a printer refusal is an unsupported construct, not a verdict on the case.
    // (s454 U1b: a program with server functions prints its client artifact.)
    if (out.refused && out.refused.length > 0) {
      return v("UNSUPPORTED", "bootstrap-unsupported", { ...base, failures: out.refused });
    }
    // s468 (U1c): a `serverDb` case runs against the bootstrap's own server artifact
    let server: BootServer | undefined;
    if (ex.serverDb !== undefined) {
      const so = boot.mods["print-server"].printServer(fe.core, "program.server.js", "scrml-server-runtime.js");
      if (so.refused && so.refused.length > 0) {
        return v("UNSUPPORTED", "bootstrap-unsupported", { ...base, failures: so.refused });
      }
      if (so.js !== "") server = { js: so.js, serverDb: ex.serverDb as ServerDb, sqlEngine: String(ex.sqlEngine ?? "stub") };
    }
    const r = await runBootstrapArtifact(out.html, out.js, (ex.input ?? []) as InputStep[], ex.serverStub as Record<string, unknown> | undefined, (out.routes ?? []) as BootRoute[], server);
    rtFailures = runtimeHalfFailures(ex, canonState(fe.core, r));   // s472: enum values in the §57.8 shape
  } catch (e) {
    return v("CRASH", "runtime half threw", {
      ...base,
      runtimeExecuted: true,
      failures: [...codeFailures, String((e as Error)?.message ?? e).split("\n")[0]],
    });
  }
  const all = [...codeFailures, ...rtFailures];
  if (all.length === 0) return v("PASS", "codes+runtime", { ...base, runtimeExecuted: true });
  const why = codeFailures.length && rtFailures.length ? "codes+runtime" : codeFailures.length ? "codes" : "runtime";
  return v("FAIL", why, { ...base, failures: all, runtimeExecuted: true });
}

// ---------------------------------------------------------------------------
// The run + report
// ---------------------------------------------------------------------------

export interface Report {
  total: number;
  attempted: number;
  filter: string | null;
  counts: Record<Bucket, number>;
  byArea: Map<string, Record<Bucket, number>>;
  legacyMarkerCounts: Record<string, number>;
  unsupportedReasons: Record<string, number>;
  runtimeExecuted: number;
  verdicts: CaseVerdict[];
  ms: number;
  /** Legacy cases graded on their §66 twin (false = --no-twins). */
  twins: boolean;
  /** NOT-TWINNED: cases per distinct blocker reason (a case counts once per reason). */
  notTwinnedReasons: Record<string, number>;
  /** NOT-TWINNED: per reason, the cases whose ONLY blocker it is (s490-boot-measure). */
  notTwinnedSole: Record<string, number>;
  /** UNSUPPORTED by feature (s490-boot-measure; see UNSUPPORTED_FEATURE_RULES). */
  unsupportedFeatures: Record<string, FeatureTally>;
  /** UNSUPPORTED: the unexpected Error codes emitted beside a refusal, per code (cases). */
  unsupportedCoErrors: Record<string, number>;
}

const zero = (): Record<Bucket, number> => Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<Bucket, number>;

export async function runBootstrapConformance(
  boot: Bootstrap,
  cases: LoadedCase[],
  totalInCorpus: number,
  filter: string | null,
  opts: ClassifyOptions = {},
): Promise<Report> {
  const t0 = performance.now();
  const verdicts: CaseVerdict[] = [];
  for (const c of cases) verdicts.push(await classifyCase(boot, c, opts));
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
  const counts = zero();
  const byArea = new Map<string, Record<Bucket, number>>();
  const legacyMarkerCounts: Record<string, number> = {};
  const unsupportedReasons: Record<string, number> = {};
  const notTwinnedReasons: Record<string, number> = {};
  let runtimeExecuted = 0;
  for (const v of verdicts) {
    if (v.bucket === "NOT-TWINNED") {
      for (const k of notTwinnedKeys(v)) notTwinnedReasons[k] = (notTwinnedReasons[k] ?? 0) + 1;
    }
    counts[v.bucket]++;
    if (!byArea.has(v.area)) byArea.set(v.area, zero());
    byArea.get(v.area)![v.bucket]++;
    if (v.bucket === "LEGACY") for (const m of v.legacyMarkers) legacyMarkerCounts[m] = (legacyMarkerCounts[m] ?? 0) + 1;
    if (v.bucket === "UNSUPPORTED") unsupportedReasons[v.reason] = (unsupportedReasons[v.reason] ?? 0) + 1;
    if (v.runtimeExecuted) runtimeExecuted++;
  }
  const ub = unsupportedBreakdown(verdicts);
  return {
    total: totalInCorpus,
    attempted: cases.length,
    filter,
    counts,
    byArea,
    legacyMarkerCounts,
    unsupportedReasons,
    runtimeExecuted,
    verdicts,
    ms: performance.now() - t0,
    twins: opts.twins !== false,
    notTwinnedReasons,
    notTwinnedSole: notTwinnedSole(verdicts),
    unsupportedFeatures: ub.features,
    unsupportedCoErrors: ub.coErrors,
  };
}

// ---------------------------------------------------------------------------
// s490-boot-measure — WHERE the bootstrap is stuck: UNSUPPORTED by feature, sole blockers
// ---------------------------------------------------------------------------

/**
 * Every E-BOOTSTRAP-UNSUPPORTED message (front-end refusal or printer refusal) as a stable FEATURE key:
 * the construct the bootstrap would have to build, with names / positions / values stripped. Ordered:
 * the first matching row wins, so a specific row precedes a general one. A message no row matches is
 * keyed `other: <its text with every backticked span as \`…\`>` — visible, never dropped; add a row
 * when one shows up in the report (the integration test fails while the real corpus yields one). A
 * function of the message text alone (deterministic). Two spellings of one feature are folded by
 * UNSUPPORTED_FEATURE_ALIASES (below).
 */
export const UNSUPPORTED_FEATURE_RULES: ReadonlyArray<[RegExp, string | ((m: RegExpExecArray) => string)]> = [
  // §57 wire codec of a client → server call
  // (two causes: a function with no `return` at all, and one whose returned value's type is not proven)
  [/^a client call of `[^`]*`: the client decodes the server's answer strictly.*its returns do not prove one \(it has no `return`\)/, "wire:server-fn-no-return"],
  [/^a client call of `[^`]*`: the client decodes the server's answer strictly/, "wire:server-fn-return-unproven"],
  [/^a client call of `[^`]*`, whose parameters are not all typed/, "wire:server-fn-param-untyped"],
  [/^a client call of the server function `[^`]*` \(§19\.9\.10\) stands in a `defer` body/, "defer:server-call"],
  [/^a call of `[^`]*`, which waits for the server .* stands in a lambda/, "await:combinator"],
  [/both uses a `\?\{\}` query and writes|^this body-top statement runs a `\?\{\}` query/, "fn:client-server-split"],
  // §14.8 <db> / <schema>
  [/^`<db tables=…>`/, "db:tables"],
  [/^`<db protect=…>`/, "db:protect"],
  [/tenant-scoped table|body names `tenant_id`|`\.acrossTenants\(\)`/, "db:tenant-scope"],
  [/^a `<db>` without `src=`/, "db:no-src"],
  [/makes it a module-with-db-context/, "db:module-db-context"],
  [/^a `\$\{ … \}` body in `<schema>`/, "schema:interp-body"],
  [/^the (?:SQL )?statement `[^`]*` in `<schema>` is not a `CREATE TABLE`/, "schema:non-create-table"],
  [/^raw SQL DDL in `<schema>`/, "schema:ddl-comment"],
  [/^this `<schema>` body holds `CREATE … TABLE` text outside/, "schema:dead-ddl-text"],
  [/^Manual transaction control/, "sql:manual-transaction"],
  // §40 / §52 auth, session, program attributes
  [/^`<(program|page) auth="[^"]*">` is not in the bootstrap/, (m) => `auth:${m[1]}-auth`],
  [/^`auth=` on `<channel>`/, "channel:auth"],
  [/^`<page keep-alive>`/, "page:keep-alive"],
  [/^`<program ([A-Za-z][\w-]*)/, (m) => `program-attr:${m[1].toLowerCase()}`],
  [/^`session\.[\w$]+` — the §20\.5 session context/, "session:context"],
  // §38 channels
  [/^`onclient:[\w-]+=[^`]*` passes the WebSocket event object/, "channel:event-arg"],
  [/the `onclient:[\w-]+` handler, is not a function declared in this file/, "channel:imported-handler"],
  [/^`onserver:[\w-]+=`/, "channel:server-handler"],
  [/^`broadcast\(\)`/, "channel:broadcast"],
  // calls, methods, function values
  [/^`\.[\w$]+\(…\)` is not in the bootstrap — only calls of a named function|^only calls of a named function/, "call:method"],
  [/^`\.[\w$]+\(…\)` on a value whose type the compiler cannot resolve|^the predicate of `\.[\w$]+\(…\)` returns a value whose type/, "type:method-receiver-untyped"],
  [/^the argument of `\.[\w$]+\(…\)` must be an arrow function/, "callback:shape"],
  [/^only a declared scrml function is callable/, "call:function-value"],
  [/^a spread argument/, "call:spread-arg"],
  [/^an arrow function stands where the bootstrap does not build a function value|\(a function named without a call\) stands where/, "fn-value:position"],
  [/names a function without calling it — a NESTED function/, "fn-value:nested"],
  [/names a function without calling it — the bootstrap types a function VALUE|^the bootstrap cannot prove the type of the value an arrow function returns/, "fn-value:untyped-signature"],
  [/^this callback's body can reach its end without a `return`/, "callback:missing-return"],
  // the captured / undeclared write is its own class (a cell, a captured local or a part of a value) —
  // a different build from the statement-shape refusals below (#2414 review)
  [/^a write to something the callback body did not declare/, "callback:undeclared-write"],
  [/in the body of a block-bodied callback/, "callback:body-shape"],
  [/^this call through the function value `[^`]*` stands in a function that runs on the server/, "fn-value:server-call"],
  [/^`([\w$]+)\(…\)` is a language built-in/, (m) => `builtin:${m[1]}`],
  [/^a parameter the bootstrap cannot read/, "param:default-or-rest"],
  [/^a nested `function [\w$]+` inside a block/, "nested-fn:in-block"],
  [/^a nested `function [\w$]+` outside a function body/, "nested-fn:outside-fn"],
  [/^a failable nested function/, "nested-fn:failable"],
  [/^the nested function `[^`]*` waits/, "nested-fn:waiting"],
  // the type system
  [/^member access `[^`]*` on a value that is not a struct or an instance/, "type:member-access-untyped"],
  [/^the built-in type `asIs`/, "type:asIs"],
  [/^the union type/, "type:union"],
  [/^the type of this `for \(x of …\)` iterable is not known/, "type:for-iterable-untyped"],
  [/^an index read `[^`]*` is in the bootstrap on a value of tape type/, "type:index-untyped"],
  [/^a field of an index read/, "expr:index-field"],
  [/writes a part of `[^`]*`, whose type is not known/, "write:part-untyped"],
  [/writes through `[^`]*`, which is `[^`]*` — it may be `not`/, "write:part-through-optional"],
  [/^the type of the file-scope/, "file-scope:untyped"],
  [/^the initializer of the file-scope (?:constant|`let`) `[^`]*` holds a function value/, "file-scope:fn-value-init"],
  [/^the initializer of the file-scope (?:constant|`let`) `[^`]*` holds a cell read/, "file-scope:cell-read-init"],
  // §53 refinements
  [/^`[^`]*` on the field `[^`]*` \(of type|^the validator `[^`]*` on the field/, "refinement:field-validator"],
  [/^the refinement `[^`]*` uses the call form/, "refinement:call-form"],
  [/^the refinement `[^`]*` on `[^`]*` — whether the literal/, "refinement:url-predicate"],
  [/^the refinement /, "refinement:runtime-check"],
  // §12.2 / §41 stdlib
  [/is a server-only stdlib module/, "stdlib:server-only-module"],
  [/^`[^`]*` cannot be imported from `[^`]*` on the bootstrap: its source `([^`]*)`/, (m) => `stdlib:uncompiled:${m[1]}`],
  [/^`([^`]+)` — the bootstrap cannot import this stdlib module: the build supplied no source/, (m) => `stdlib:no-source:${m[1]}`],
  [/^`pinned` on an import/, "import:pinned"],
  // markup
  [/^`<([\w-]+)>` is a scrml structural element/, (m) => `element:${m[1]}`],
  [/^markup as an attribute value/, "markup:attr-value"],
  [/^markup as a value in logic/, "markup:value-in-logic"],
  [/^lifting MARKUP is in the bootstrap only/, "markup:lift-target"],
  [/^statements in a `\$\{ … \}` logic block inside markup/, "markup:logic-statements"],
  [/at a file's top level, outside any `<program>`/, "markup:outside-program"],
  [/holds a `\$\{…\}` interpolation/, "attr:interp-template"],
  [/— a `\{…\}` value on an attribute that is not an event handler/, "attr:brace-value"],
  [/is a case variant of the scrml attribute/, "attr:case-variant"],
  [/the listener's event `[^`]*` is typed/, "event:value-use"],
  [/^untyped access through the browser root/, "dom:browser-root"],
  [/^a nested `<program>`/, "program:nested"],
  [/^a `<program>` outside the entry file/, "program:non-entry"],
  [/^`api=` on a `<request>`/, "request:api-attr"],
  [/^a `<request>` assigns a cell of this program/, "request:foreign-cell"],
  [/^`cors=` on `<endpoint>`/, "endpoint:cors"],
  [/^this `<endpoint>` arm's value has no proven type/, "endpoint:arm-type"],
  // engines, declarations, lifecycles (§51, §66, §14.12)
  [/on the state-child `<[^`]*>` is not in the bootstrap/, "engine:state-child-attr"],
  [/^engine message arms/, "engine:message-arms"],
  [/^`<\*[\w$]+\/>` — rendering a field/, "engine:field-render"],
  [/in a declaration opener is not in the bootstrap/, "decl:opener-word"],
  [/is declared in `<program>` with no value, and no use site/, "decl:no-value"],
  [/is derived \(a locked declaration/, "decl:derived-lifecycle"],
  [/^the lifecycle `[^`]*` is not in the bootstrap yet/, "lifecycle:variant-progression"],
  [/^a component written as a constant/, "component:const-form"],
  // statements / expressions
  [/^`[^`]*` \(§59\) is not in the bootstrap yet/, "map"],
  [/^`for … else/, "loop:for-else"],
  [/^a counted head's `step` rebinds/, "loop:step-write"],
  [/^`lift` appends to a loop BOUND AS A VALUE/, "loop:lift-target"],
  [/^a branch of an `if` used as a value/, "if-value:branch-shape"],
  [/^a handled failable|^a `\?\{\}` query that a `!` function propagates implicitly/, "failable:in-expression"],
  [/^a `\{ … \}` arm with statements, or a leaving arm/, "match:value-arm-shape"],
  [/^a `given n :>` arm is in the bootstrap as/, "match:given-arm-position"],
  [/^`given` over a value that is not an instance handle/, "given:non-instance"],
  [/^a tape destructuring pattern/, "pattern:tape"],
  [/^a computed, string or number key in a destructuring/, "pattern:computed-key"],
  [/^a rest element `[^`]*` in a destructuring/, "pattern:rest"],
  [/^a type annotation on a destructuring pattern/, "pattern:annotation"],
  [/^a regular-expression literal/, "lit:regex"],
  [/^`(?:\+\+|--)` is not in bootstrap slice M2/, "op:inc-dec"],
  [/^unary `\+`/, "op:unary-plus"],
  [/reads the clock/, "clock:in-init"],
  [/^a foreign code block in a web application's server function/, "foreign:server-fn"],
  // the named-refusal table (refusals.scrml): "`<name>` (§N) is not in the bootstrap yet; it is refused here by name"
  [/^`([^`]+)` \(§[\w.]+\) is not in the bootstrap yet; it is refused here by name/, (m) => `named:${m[1].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`],
];

/**
 * s492-rulings-followup (#2414 review, F-2414-1) — keys that name ONE feature under two spellings. A feature
 * the bootstrap refuses twice in one case (the `<formFor>` element AND the `scrml:data` module that
 * defines it) counted as two features, so neither was ever the case's "sole" blocker. Each row maps an
 * alias key to its canonical key; `unsupportedFeature` returns the canonical one. A canonical key is never
 * itself an alias (asserted in the integration test).
 */
export const UNSUPPORTED_FEATURE_ALIASES: Readonly<Record<string, string>> = {
  // `<formFor>` / `<tableFor>` (§41.14) are built by the `scrml:data` stdlib module of the same name: a case
  // that uses one is refused for the element AND for the module's import; building the feature is one job.
  "stdlib:uncompiled:scrml:data/form-for.scrml": "element:formFor",
  "stdlib:uncompiled:scrml:data/table-for.scrml": "element:tableFor",
  // `on mount { }` (the retired spelling, refused by name) and `<onMount>` (§6.7.1a) are one lifecycle.
  "named:on-mount": "element:onMount",
};

/** The key an UNSUPPORTED verdict with NO refusal message counts under (never dropped from the tally). */
export const UNSUPPORTED_NO_MESSAGE_KEY = "unsupported:no-message";

/** One E-BOOTSTRAP-UNSUPPORTED message → its feature key (see UNSUPPORTED_FEATURE_RULES). */
export function unsupportedFeature(message: string): string {
  const msg = message.replace(/^E-BOOTSTRAP-[A-Z-]+:\s*/, "").trim();
  for (const [re, key] of UNSUPPORTED_FEATURE_RULES) {
    const m = re.exec(msg);
    if (m) {
      const k = typeof key === "string" ? key : key(m);
      return UNSUPPORTED_FEATURE_ALIASES[k] ?? k;
    }
  }
  // The fallback strips names so one construct keeps one key — but a head that is NOTHING but a name
  // (`` `scrml:reply` — the bootstrap cannot … ``) would strip to a bare `` `…` `` and lump unrelated
  // refusals together, so such a head keeps its names (#2414 review, F-2414-2).
  const head = msg.split(" — ")[0];
  const stripped = head.replace(/`[^`]*`/g, "`…`");
  const nameOnly = !/[\p{L}\p{N}]/u.test(stripped.replace(/`…`/g, ""));
  return `other: ${(nameOnly ? head : stripped).slice(0, 100)}`;
}

/** An UNSUPPORTED verdict's distinct feature keys (sorted); one with no message is `UNSUPPORTED_NO_MESSAGE_KEY`. */
export function unsupportedFeatures(v: CaseVerdict): string[] {
  if (v.failures.length === 0) return [UNSUPPORTED_NO_MESSAGE_KEY];
  return [...new Set(v.failures.map(unsupportedFeature))].sort(codeUnitCmp);
}

/** The unexpected Error-severity codes an UNSUPPORTED case ALSO emitted (beside its refusals; sorted). */
export function coBlockingErrors(v: CaseVerdict): string[] {
  return v.unexpectedErrors.filter((c) => c !== "E-BOOTSTRAP-UNSUPPORTED").sort(codeUnitCmp);
}

export interface FeatureTally {
  /** UNSUPPORTED cases refused (at least once) for the feature. */
  cases: number;
  /** ...whose ONLY refused feature it is (building it alone removes every refusal the case shows). */
  sole: number;
  /** ...sole AND no other unexpected Error code beside the refusal (no other KNOWN blocker). */
  clean: number;
}

/** UNSUPPORTED by feature + the co-blocking errors beside a refusal (s490-boot-measure). */
export function unsupportedBreakdown(verdicts: CaseVerdict[]): { features: Record<string, FeatureTally>; coErrors: Record<string, number> } {
  const features: Record<string, FeatureTally> = {};
  const coErrors: Record<string, number> = {};
  for (const v of verdicts) {
    if (v.bucket !== "UNSUPPORTED") continue;
    const fs = unsupportedFeatures(v);
    const co = coBlockingErrors(v);
    for (const f of fs) {
      const t = (features[f] ??= { cases: 0, sole: 0, clean: 0 });
      t.cases++;
      if (fs.length === 1) {
        t.sole++;
        if (co.length === 0) t.clean++;
      }
    }
    for (const c of co) coErrors[c] = (coErrors[c] ?? 0) + 1;
  }
  return { features, coErrors };
}

/** A NOT-TWINNED verdict's distinct blocker reasons (the notTwinnedReasons keys). */
export function notTwinnedKeys(v: CaseVerdict): string[] {
  return v.override === "exclude" ? ["excluded by dialect.s66"] : [...new Set(v.failures.map(normalizeBlocker))];
}

/** A NOT-TWINNED blocker reason's sole-blocker count: cases that would twin if only that rule existed. */
export function notTwinnedSole(verdicts: CaseVerdict[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of verdicts) {
    if (v.bucket !== "NOT-TWINNED") continue;
    const ks = notTwinnedKeys(v);
    if (ks.length === 1) out[ks[0]] = (out[ks[0]] ?? 0) + 1;
  }
  return out;
}

/** A blocker line without its file:line, its quoted specifics and (s490) its `line N` positions — the reason FAMILY. */
export function normalizeBlocker(b: string): string {
  return b.replace(/^[^ ]+ /, "").replace(/`[^`]*`/g, "`…`").replace(/\.[A-Z][\w]*/g, ".X").replace(/\d+ enums/, "N enums").replace(/\bline \d+/g, "line N");
}

const pct = (n: number, d: number) => (d === 0 ? "—" : `${((100 * n) / d).toFixed(1)}%`);

/** The report as markdown (also the stdout form). Deterministic: no timing, no paths outside the repo. */
export function renderReport(r: Report): string {
  const L: string[] = [];
  const graded = r.counts.PASS + r.counts["CODES-ONLY"] + r.counts.FAIL;
  L.push(`Scope: **${r.attempted} of ${r.total} cases attempted**${r.filter ? ` (filter: \`${r.filter}\`)` : ""} — every attempted case reached the pure bootstrap (no impl#1 stage).`);
  L.push("");
  L.push("| bucket | cases | share of attempted |");
  L.push("|---|---:|---:|");
  for (const b of BUCKETS) L.push(`| ${b} | ${r.counts[b]} | ${pct(r.counts[b], r.attempted)} |`);
  L.push("");
  const held = r.counts.PASS + r.counts["CODES-ONLY"];
  const vac = r.verdicts.filter((v) => v.vacuous).length;
  const unimpl = r.verdicts.filter((v) => v.bucket === "FAIL" && v.unimplementedCodes.length > 0).length;
  L.push(`**Graded** (the bootstrap handled the case: PASS + CODES-ONLY + FAIL) = ${graded}; of those, `
    + `${held} hold (${pct(held, graded)}). `
    + `Runtime half executed on the bootstrap for ${r.runtimeExecuted} case(s).`);
  L.push("");
  L.push(`- **Vacuous** passes: ${vac} of ${held} — every assertion is the absence of a code the bootstrap's sources never mention, `
    + `so it would hold for any program. Non-vacuous holds: **${held - vac}**.`);
  L.push(`- FAILs whose required code appears nowhere in the bootstrap's sources (check not implemented): ${unimpl} of ${r.counts.FAIL}; `
    + `the other ${r.counts.FAIL - unimpl} are implemented checks that answered wrong.`);
  L.push("");
  L.push(`LEGACY by marker (a case may carry several): ${Object.entries(r.legacyMarkerCounts).sort().map(([k, n]) => `${k} ${n}`).join(" · ") || "none"}.`);
  L.push(`UNSUPPORTED by reason: ${Object.entries(r.unsupportedReasons).sort().map(([k, n]) => `${k} ${n}`).join(" · ") || "none"}.`);
  L.push("");
  // s490-boot-measure — where the bootstrap is stuck: each refusal message keyed by the feature it names.
  const uf = Object.entries(r.unsupportedFeatures).sort((a, b) => b[1].sole - a[1].sole || b[1].cases - a[1].cases || codeUnitCmp(a[0], b[0]));
  L.push(`UNSUPPORTED by feature (${r.counts.UNSUPPORTED} cases; a case counts once per distinct feature it is refused for — `
    + `**sole** = the case's only refused feature, **clean** = sole and no other unexpected Error code beside the refusal; `
    + `ordered by sole, then cases):`);
  L.push("");
  if (uf.length === 0) L.push("none");
  for (const [k, t] of uf) L.push(`- ${t.cases} · sole ${t.sole} · clean ${t.clean} — ${k}`);
  L.push("");
  const co = Object.entries(r.unsupportedCoErrors).sort((a, b) => b[1] - a[1] || codeUnitCmp(a[0], b[0]));
  L.push(`UNSUPPORTED cases that ALSO emit an unexpected Error code (a blocker the refusal does not name), by code: `
    + `${co.map(([k, n]) => `${k} ${n}`).join(" · ") || "none"}.`);
  L.push("");
  if (r.twins) {
    const tw = r.verdicts.filter((v) => v.twin);
    const twBy = (b: Bucket) => tw.filter((v) => v.bucket === b).length;
    const twHeld = twBy("PASS") + twBy("CODES-ONLY");
    const twVac = tw.filter((v) => v.vacuous).length;
    L.push("### §66 twins (S449 dialect ruling 1 — generated at test time by the `scrml fix` §66 rules)");
    L.push("");
    L.push(`Legacy-dialect cases graded on their generated §66 twin: **${tw.length}** — `
      + BUCKETS.filter((b) => twBy(b) > 0).map((b) => `${b} ${twBy(b)}`).join(" · ")
      + `. Twin holds ${twHeld} (non-vacuous ${twHeld - twVac}). Every twin verdict above is included in the bucket table.`);
    const ovE = r.verdicts.filter((v) => v.override === "expect").length;
    const ovX = r.verdicts.filter((v) => v.override === "exclude").length;
    const mapped = r.verdicts.filter((v) => v.mapped.length > 0);
    L.push(`- \`dialect.s66\` overrides: ${ovE} replace a twin's expectations · ${ovX} exclude a case.`);
    L.push(`- Superseded-code mappings applied: ${mapped.length} case(s)${mapped.length ? ` (${[...new Set(mapped.flatMap((v) => v.mapped))].sort().join(", ")})` : ""}. `
      + `Rows: ${SUPERSEDED_CODE_MAP.map((m) => `${m.from}→${m.to ?? "∅"} [${m.status}]`).join(" · ")}.`);
    L.push("");
    L.push(`NOT-TWINNED by reason (${r.counts["NOT-TWINNED"]} cases; a case counts once per distinct reason; `
      + `**sole** = cases whose only blocker it is — they would twin if only that rule existed):`);
    L.push("");
    const nt = Object.entries(r.notTwinnedReasons).sort((a, b) => b[1] - a[1] || codeUnitCmp(a[0], b[0]));
    if (nt.length === 0) L.push("none");
    for (const [k, n] of nt) L.push(`- ${n} · sole ${r.notTwinnedSole[k] ?? 0} — ${k}`);
    L.push("");
  }
  L.push("### Per area (case directory)");
  L.push("");
  L.push(`| area | cases | ${BUCKETS.join(" | ")} |`);
  L.push(`|---|---:|${BUCKETS.map(() => "---:").join("|")}|`);
  for (const area of [...r.byArea.keys()].sort()) {
    const a = r.byArea.get(area)!;
    const n = BUCKETS.reduce((s, b) => s + a[b], 0);
    L.push(`| ${area} | ${n} | ${BUCKETS.map((b) => (a[b] ? String(a[b]) : "·")).join(" | ")} |`);
  }
  L.push("");
  for (const b of ["FAIL", "CRASH", "INVALID"] as const) {
    const vs = r.verdicts.filter((v) => v.bucket === b);
    L.push(`### ${b} (${vs.length})`);
    L.push("");
    if (vs.length === 0) L.push("none");
    for (const v of vs) {
      const un = v.unimplementedCodes.length ? `; not in the bootstrap: ${v.unimplementedCodes.join(", ")}` : "";
      L.push(`- \`${v.relDir}\` (${v.twin ? "twin · " : ""}${v.reason}${un}${v.mapped.length ? `; mapped ${v.mapped.join(", ")}` : ""})`);
      for (const f of v.failures) L.push(`  - ${f.length > 300 ? f.slice(0, 300) + "…" : f}`);
    }
    L.push("");
  }
  const silent = r.verdicts.filter((v) => v.bucket === "LEGACY" && v.reason.includes("accepted-silently"));
  if (!r.twins) {
    // (twin mode has no LEGACY bucket: a legacy case is twinned or NOT-TWINNED)
    L.push(`### LEGACY, accepted silently (${silent.length})`);
    L.push("");
    L.push("Legacy-dialect cases the bootstrap compiled with NO unexpected diagnostic and then answered wrong — not a");
    L.push("dialect parse failure: the bootstrap took a retired / unknown form as something else, with no W-lint (§66.21) and no refusal.");
    L.push("");
    if (silent.length === 0) L.push("none");
    for (const v of silent) L.push(`- \`${v.relDir}\` (${v.reason}): ${v.failures.slice(0, 2).join(" · ")}`);
    L.push("");
  }
  const ps = r.verdicts.filter((v) => v.bucket === "PASS" || v.bucket === "CODES-ONLY");
  L.push(`### PASS / CODES-ONLY (${ps.length})`);
  L.push("");
  for (const v of ps) {
    L.push(`- \`${v.relDir}\` — ${v.bucket}${v.twin ? " · TWIN" : ""}${v.vacuous ? " · VACUOUS" : ""}${v.unexpected.length ? ` (also emitted, unasserted: ${v.unexpected.join(", ")})` : ""}`);
  }
  L.push("");
  const pr = r.verdicts.filter((v) => v.bucket === "UNSUPPORTED");
  L.push(`### UNSUPPORTED (${pr.length})`);
  L.push("");
  for (const v of pr) L.push(`- \`${v.relDir}\` — ${v.twin ? "twin · " : ""}${v.reason}: ${(v.failures[0] ?? "").slice(0, 200)}`);
  L.push("");
  if (r.twins) {
    const nt = r.verdicts.filter((v) => v.bucket === "NOT-TWINNED");
    L.push(`### NOT-TWINNED (${nt.length})`);
    L.push("");
    for (const v of nt) L.push(`- \`${v.relDir}\` — ${v.reason.slice(0, 240)}`);
    L.push("");
  }
  return L.join("\n");
}

const REPORT_HEADER = `# Bootstrap conformance — generated

<!-- @generated by \`bun scripts/bootstrap-conformance.ts --write\` (change-id s449-bootstrap-conformance-counter). Do not hand-edit. -->

How many language-1.0 conformance cases (\`conformance/cases/**\`, the corpus impl#1 is graded on) the
PURE bootstrap (\`compiler/self-host-v2/\` front end + printer + runtime, no impl#1 stage) passes.
Bucket definitions: the header of \`scripts/bootstrap-conformance.ts\`. A TRACKING number, not a gate.
It is a run, not a static count, so it is NOT a \`docs/FACTS.md\` row (FACTS excludes run-derived figures).

`;

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/** The bucket counts in a rendered report's `| bucket | cases | … |` table, or null if none parse. */
export function reportCounts(text: string): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const m of text.replace(/\r\n/g, "\n").matchAll(/^\| ([A-Z][A-Z-]*) \| (\d+) \| [^|\n]* \|$/gm)) out[m[1]] = Number(m[2]);
  return BUCKETS.every((b) => b in out) ? out : null;
}

/** S474 r1: the buckets that may not RISE between the committed report and a run (the ratchet). */
export const RATCHET_BUCKETS = ["CRASH", "INVALID"] as const;

/** What to do when the ratchet blocks (S474 r2: the error names the remedy). */
export const RATCHET_REMEDY =
  "Remedy: fix the bootstrap so the case no longer crashes — or, if the bootstrap genuinely cannot handle it yet, " +
  "file a bootstrap gap in docs/known-gaps.md and make the case refuse BY NAME (E-BOOTSTRAP-UNSUPPORTED → UNSUPPORTED), " +
  "then regenerate the report in this PR (`bun scripts/bootstrap-conformance.ts --write`) so the new baseline is reviewed.";

export function ratchetDelta(was: Record<string, number>, now: Record<string, number>): { summary: string; title: string; regressed: string[] } {
  const show = ["PASS", "FAIL", "CRASH", "UNSUPPORTED", "INVALID"];
  const fmt = (b: string) => {
    const d = (now[b] ?? 0) - (was[b] ?? 0);
    return `${b} ${was[b] ?? 0}→${now[b] ?? 0}${d ? ` (${d > 0 ? "+" : ""}${d})` : ""}`;
  };
  const regressed = RATCHET_BUCKETS.filter((b) => (now[b] ?? 0) > (was[b] ?? 0)).map((b) => `${b} ${was[b] ?? 0}→${now[b] ?? 0}`);
  // The annotation TITLE (what the Checks summary shows): always PASS, plus CRASH when it moved.
  const title = `bootstrap-conformance ${fmt("PASS")}${(now.CRASH ?? 0) !== (was.CRASH ?? 0) ? ` · ${fmt("CRASH")}` : ""}`;
  return { summary: show.map(fmt).join(" · "), title, regressed };
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i === -1 ? null : args[i + 1] ?? null;
  };
  const filter = opt("--filter");
  const casesDir = opt("--cases") ? resolve(opt("--cases")!) : DEFAULT_CASES_DIR;
  const jsonPath = opt("--json");
  const write = args.includes("--write");
  const failOnFail = args.includes("--fail-on-fail");
  const check = args.includes("--check");
  const twins = !args.includes("--no-twins");
  const ratchet = args.includes("--ratchet");

  if (!existsSync(casesDir)) {
    console.error(`bootstrap-conformance: no case root ${casesDir}`);
    return 2;
  }
  // loadCases orders by `localeCompare` (host-locale dependent); this report orders by code unit
  const all = loadCases(casesDir).sort((a, b) => codeUnitCmp(a.relDir, b.relDir));
  const cases = filter ? all.filter((c) => c.relDir.includes(filter)) : all;
  if (cases.length === 0) {
    console.error(`bootstrap-conformance: zero cases attempted (of ${all.length}) — not a valid run`);
    return 2;
  }
  let boot: Bootstrap;
  const tLoad = performance.now();
  try {
    boot = await loadBootstrapModules();
  } catch (e) {
    console.error(`bootstrap-conformance: the bootstrap failed to build/load — not a valid run:\n${(e as Error).message}`);
    return 2;
  }
  const loadMs = performance.now() - tLoad;
  const r = await runBootstrapConformance(boot, cases, all.length, filter, { twins });
  const body = renderReport(r);
  console.log(`bootstrap conformance (pure bootstrap, ${relative(REPO_ROOT, casesDir) || casesDir})\n`);
  console.log(body);
  console.log(`(bundle build ${(loadMs / 1000).toFixed(1)} s · cases ${(r.ms / 1000).toFixed(1)} s)`);
  if (jsonPath) writeFileSync(jsonPath, JSON.stringify({ ...r, byArea: Object.fromEntries(r.byArea) }, null, 2) + "\n");
  if ((write || check) && (filter || casesDir !== DEFAULT_CASES_DIR || !twins)) {
    console.error("bootstrap-conformance: --write / --check need the full default corpus with twins (no --filter / --cases / --no-twins)");
    return 2;
  }
  // S474 r2 (review R1) — the bot runs `--write --ratchet`. The bootstrap is COMPILED by impl#1
  // (slice-m1/harness.js imports compiler/src/api.js), so a compiler/src-only PR skips the path-scoped
  // PR-side ratchet, and two individually-passing PRs can merge into a rise. Without this the bot would
  // rewrite the report with the higher CRASH and the baseline would silently ratchet UP. A rise refuses
  // the write (exit 1, before anything is written); the bot restores the file, ends red, names the delta.
  if (write && ratchet) {
    const was = reportCounts(existsSync(REPORT_PATH) ? readFileSync(REPORT_PATH, "utf8") : "");
    if (!was) {
      console.error(`bootstrap-conformance: --ratchet — the committed report has no parseable bucket table; refusing to write (exit 1)`);
      return 1;
    }
    const delta = ratchetDelta(was, r.counts);
    if (delta.regressed.length) {
      // (" · ", never ", ": a comma inside a workflow-command title is read as a property separator.)
      console.log(`::error title=bootstrap-conformance REGRESSION on main: ${delta.regressed.join(" · ")}::${delta.summary} — the report was NOT rewritten (the baseline does not ratchet up). ${RATCHET_REMEDY}`);
      console.error(`bootstrap-conformance: --ratchet REFUSED the write — ${delta.regressed.join(", ")} rose (${delta.summary}).\n${RATCHET_REMEDY}`);
      return 1;
    }
  }
  if (write) {
    writeFileSync(REPORT_PATH, REPORT_HEADER + body);
    console.error(`wrote ${relative(REPO_ROOT, REPORT_PATH)}`);
  }
  let stale = false;
  if (check) {
    const onDisk = existsSync(REPORT_PATH) ? readFileSync(REPORT_PATH, "utf8") : "";
    stale = onDisk !== REPORT_HEADER + body;
    console.error(stale
      ? `bootstrap-conformance: ${relative(REPO_ROOT, REPORT_PATH)} is STALE — regenerate with --write`
      : `bootstrap-conformance: ${relative(REPO_ROOT, REPORT_PATH)} is current`);
    if (stale) {
      // S474 r1 (review F2) — staleness must not HIDE a regression. Since S474 a stale report only
      // warns, so a PR that crashes the bootstrap on hundreds of cases (measured: a broken
      // severity.scrml took CRASH 0 → 707, PASS 283 → 247) went green with a warning. Ratchet against
      // the COMMITTED report: CRASH or INVALID rising fails (1); the FAIL count stays free (it is the
      // probe's product, not a defect of the PR's making — §8 cry-wolf). The delta is always printed.
      const was = reportCounts(onDisk);
      if (!was) {
        console.error(`bootstrap-conformance: the committed report has no parseable bucket table — cannot ratchet (exit 1)`);
        return 1;
      }
      const delta = ratchetDelta(was, r.counts);
      // S474 r2: the PASS (and CRASH) delta goes in the TITLE — the Checks summary shows titles only, and
      // a PASS collapse (283 → 0, UNSUPPORTED +283) is warn-only by design but must not be invisible.
      console.log(`::warning title=${delta.title}::${delta.summary}`);
      console.error(`bootstrap-conformance: delta vs committed report — ${delta.summary}`);
      if (delta.regressed.length) {
        console.error(`bootstrap-conformance: REGRESSION — ${delta.regressed.join(", ")} rose (exit 1; staleness alone would be 4).\n${RATCHET_REMEDY}`);
        return 1;
      }
    }
  }
  if (failOnFail && r.counts.FAIL + r.counts.CRASH > 0) return 1;
  // S474 — stale is its OWN code (4), so a PR-side caller can warn on staleness alone (main is
  // regenerated after merge by generated-regen.yml) while a crash (1 — bun's uncaught-exception code)
  // or an invalid run (2) still fails it.
  if (stale) return 4;
  return 0;
}

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(`bootstrap-conformance: ${(e as Error)?.stack ?? e}`);
      process.exit(2);
    },
  );
}
