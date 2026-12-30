#!/usr/bin/env bun
// ci-slices — what one leg of the sharded `slices` CI job runs (S480, change-id s480-ci-slices-timeout).
//
// WHY THIS EXISTS. `slices` was one job running every native-bootstrap slice suite + the e2e-render-map
// tier in series. By S480 it took 908–1180 s on a GitHub runner against a 20-min (1200 s) timeout, and
// 11 of the last 39 completed CI runs had it CANCELLED at the timeout (merge-queue runs for PRs 2006/2007/2008/
// 2010/2011 among them — `gate` then fails and the PR leaves the queue). One suite is ~70% of it:
// slice-m4 (241 files, ~756 s on run 44658840576); everything else is ~340 s.
//
// HOW IT SPLITS (every test runs in exactly one leg, by construction):
//   - slice-m4 is split with bun's own `--shard=i/N`, balanced by scripts/ci-test-timings.json (the same
//     mechanism and table as the unit / integration jobs). It writes a junit report, and `gate` runs
//     `scripts/ci-shards.ts reconcile … slice-m4=compiler/self-host-v2/slice-m4`, which fails unless the
//     legs' slice-m4 files are an exact partition of the directory (none missing, none run twice).
//   - every OTHER step (the two lints, slice-m1, slice-m2, slice-m1 on the LOWERED core, slice-m3,
//     slice-codec, e2e-render-map) runs WHOLE in exactly one leg: `GROUPS` below is dealt across the N
//     legs (longest first onto the least-loaded leg; ties by list order, then by lowest leg). The deal
//     is a pure function of (GROUPS, N), so each group lands in one leg and only one.
//   `weight` is the step's MEDIAN seconds on a GitHub runner over the 40 CI runs before S492 (runs
//   51908414859–52566641134). A stale weight changes WHICH leg runs a group, never WHETHER it runs.
//
// HOW bun BALANCES `--shard` (measured S492 on bun 1.4.3; a model of it reproduced CI's actual slice-m4
// partition for 385 of 390 files): it sorts the files by path and cuts the list into N CONTIGUOUS runs
// of equal summed weight, and a file MISSING from every --timings table weighs the table's MEDIAN entry
// — for our shared table a unit-test file, ~87 ms. So unmeasured files weigh ~nothing. S492 incident:
// 149 of 390 slice-m4 files (everything added S481–S491, incl. the heaviest, lower-usekey-s484 at ~180 s)
// were missing from the table, ~60% of slice-m4's time; they all landed in leg 2, which ran slice-m4 for
// 620–965 s against 230–320 s / 280–470 s for legs 1 and 3, and hit the 25-min timeout (#2447, #2450,
// #2453). Two fixes: (1) the table was refreshed (`ci-shards.ts merge-timings`, run 52552198512);
// (2) so a NEW file can never weigh ~0 again, `run` writes a second --timings table, `estimates.json`,
// giving every slice-m4 file the committed table lacks the MEAN of the slice-m4 files it has (a pure
// function of the checkout, so every leg computes the same estimates and the same partition), and warns
// (`::warning::`) once more than STALE_SHARE of slice-m4's files are unmeasured — that is the signal
// to refresh the table. `plan` prints the same coverage numbers. The estimate is a MITIGATION, not a
// substitute: replayed on the S492 table, it cuts leg 2's slice-m4 from 695 s to 627 s (new files
// cluster by name and run heavier than the mean); the refresh cuts it to 350 s. Refresh on the warning.
// The groups' side of the partition (which `gate` cannot see) is checked by `dealViolations`, before
// every `run` and in `plan`: each group in exactly one leg, else exit 1.
//
// LEG COUNT: 4 (S492; S487 went 2 → 3). The whole slices workload is ~1,870 s of steps (slice-m4
// ~1,335 s + the groups ~525 s). The SAME shard of the same suite varies up to 1.7× between runners
// (slice-m4 3/3: 279–472 s over 40 runs), so 3 balanced legs (~620 s each) can reach ~17 min on a slow
// runner; 4 legs (~470 s each) keep a slow runner near 13 min under the 25-min timeout.
//
// Every step of a leg runs even when an earlier one failed (each reports; the old job ran e2e-render-map
// under `if: !cancelled()` for the same reason); the leg exits 1 if any step failed.
//
// THE BUNDLE PREWARM (S492, s492-m1-build-budget). A slice test loads its bootstrap bundle inside a hook with
// a budget (`beforeAll(loadSuite, { timeout: 120000 })`). On a fresh runner the cache is cold, so that hook IS
// the impl#1 build (slice-m2's bundle: ~55–95 s locally, past 120 s on a slow runner). Out of budget, bun test
// kills the build process; a killed build stores nothing, so the next file starts it again from zero and is
// killed too — every such file of the step fails (run 52761233562: 5 kills, `slice-m1 (SLICE_CORE=lowered)`
// FAIL at 643 s; `slice-m2` the same in runs 52535552933 / 52533145535 / 51989716287). So, before its steps,
// each leg builds every bundle they load (STEP_BUNDLES) into the cache, one process per bundle, with no
// test budget (compiler/self-host-v2/slice-m1/prewarm-bundles.js). The build happens once per leg and every
// test file evaluates the stored chunks. A bundle that fails to build — or builds but is not stored — fails
// the leg loudly, and the steps that need it are reported FAIL without running (each would only repeat the
// build under its own budget).
//
// USAGE
//   bun scripts/ci-slices.ts plan <N>                         print what each of N legs runs
//   bun scripts/ci-slices.ts run <i>/<N> [--reports <dir>]    run leg i of N (junit + timings into <dir>)
// Exit 0 = every step passed · 1 = a step failed · 2 = bad invocation.

import { spawnSync } from "bun";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, relative, resolve } from "path";

const REPO = resolve(import.meta.dir, "..");

interface Group { name: string; cmd: string[]; env?: Record<string, string>; weight: number }

/** Run WHOLE, in exactly one leg. Order is the tie-break of the deal; keep new groups at the end. */
const GROUPS: Group[] = [
  // dpa-051 §3.4 — total matches over IR enums.
  { name: "lint-no-default-arm", cmd: ["bun", "scripts/lint-no-default-arm.js"], weight: 1 },
  // S473 — two top-level functions of one name in a bootstrap file (g-impl1-bootstrap-duplicate-fn-last-wins-s473).
  { name: "lint-duplicate-fn", cmd: ["bun", "scripts/lint-duplicate-fn.js"], weight: 1 },
  { name: "slice-m1", cmd: ["bun", "test", "./compiler/self-host-v2/slice-m1/"], weight: 38 },
  { name: "slice-m2", cmd: ["bun", "test", "./compiler/self-host-v2/slice-m2/"], weight: 192 },
  // M1's suite re-run on the LOWERED programs — M1 is M2's `lower` oracle.
  { name: "slice-m1 (SLICE_CORE=lowered)", cmd: ["bun", "test", "./compiler/self-host-v2/slice-m1/"], env: { SLICE_CORE: "lowered" }, weight: 123 },
  { name: "slice-m3", cmd: ["bun", "test", "./compiler/self-host-v2/slice-m3/"], weight: 17 },
  { name: "slice-codec", cmd: ["bun", "test", "./compiler/self-host-v2/slice-codec/"], weight: 105 },
  // S427 — the e2e-render-map tier's ASSERTIONS (happy-dom only; g-e2e-render-map-tier-runs-in-no-ci-job-at-all).
  { name: "e2e-render-map", cmd: ["bun", "test", "compiler/tests/e2e-render-map/"], weight: 48 },
];

/** The sharded suite: every leg runs its `--shard=i/N` part. */
const SHARDED_DIR = "./compiler/self-host-v2/slice-m4/";
const SHARDED_SUITE = "slice-m4";   // the junit name `gate`'s reconcile reads: junit-slice-m4-<i>-of-<N>.xml
const TIMINGS = "scripts/ci-test-timings.json";
/** Warn when more than this share of the sharded suite's files has no measured timing. */
const STALE_SHARE = 0.1;

/** bun test's discovery rule — the same regex scripts/ci-shards.ts reconciles with. */
const TEST_FILE = /(\.test|_test|\.spec|_spec)\.(js|jsx|ts|tsx|mjs|cjs|mts|cts)$/;

function shardedFiles(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      if (e === "node_modules") continue;
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (TEST_FILE.test(e)) out.push(relative(REPO, p).split("\\").join("/"));
    }
  };
  walk(join(REPO, SHARDED_DIR));
  return out.sort();
}

/** The sharded suite's files the committed table lacks, each estimated at the mean of those it has (ms). */
function estimates(): { files: number; missing: string[]; meanMs: number } {
  const table: Record<string, number> = JSON.parse(readFileSync(join(REPO, TIMINGS), "utf8")).files ?? {};
  const files = shardedFiles();
  const known = files.filter((f) => typeof table[f] === "number");
  const missing = files.filter((f) => typeof table[f] !== "number");
  const meanMs = known.length ? Math.round(known.reduce((a, f) => a + table[f], 0) / known.length) : 1000;
  return { files: files.length, missing, meanMs };
}

function coverageLine(e: ReturnType<typeof estimates>): string {
  return `${SHARDED_SUITE}: ${e.files} files, ${e.missing.length} not in ${TIMINGS} (each estimated at the measured mean, ~${(e.meanMs / 1000).toFixed(1)} s)`;
}

function deal(n: number): Group[][] {
  const legs: Group[][] = Array.from({ length: n }, () => []);
  const load = new Array(n).fill(0);
  const order = GROUPS.map((g, idx) => ({ g, idx })).sort((a, b) => b.g.weight - a.g.weight || a.idx - b.idx);
  for (const { g } of order) {
    let best = 0;
    for (let i = 1; i < n; i++) if (load[i] < load[best]) best = i;
    legs[best].push(g);
    load[best] += g.weight;
  }
  // Within a leg, keep the original list order (lints first).
  return legs.map((l) => l.sort((a, b) => GROUPS.indexOf(a) - GROUPS.indexOf(b)));
}

/** The groups' half of the partition `gate` cannot see (it reconciles slice-m4 only): every group in
 *  exactly one of the N legs. Checked by `plan` and before every `run`; names each violation. */
function dealViolations(n: number): string[] {
  const legs = deal(n);
  return GROUPS.flatMap((g) => {
    const k = legs.filter((l) => l.includes(g)).length;
    return k === 1 ? [] : [`group "${g.name}" is in ${k} of the ${n} legs (want exactly 1)`];
  });
}

/** `estimatesPath` holds estimates for the unmeasured files; it is the LAST --timings (only adds keys). */
function shardedCmd(i: number, n: number, reports: string | null, estimatesPath: string): string[] {
  const cmd = ["bun", "test", SHARDED_DIR, `--shard=${i}/${n}`];
  if (reports) {
    // --update-timings writes to the FIRST --timings file: this leg's measurements, uploaded for merge-timings.
    cmd.push(
      `--timings=${join(reports, "timings.json")}`, `--timings=${TIMINGS}`, `--timings=${estimatesPath}`, "--update-timings",
      "--reporter=junit", `--reporter-outfile=${join(reports, `junit-${SHARDED_SUITE}-${i}-of-${n}.xml`)}`,
    );
  } else {
    cmd.push(`--timings=${TIMINGS}`, `--timings=${estimatesPath}`);
  }
  return cmd;
}

function writeEstimates(e: ReturnType<typeof estimates>, reports: string | null): string {
  const dir = reports ?? mkdtempSync(join(tmpdir(), "ci-slices-"));
  const path = join(dir, "estimates.json");
  writeFileSync(path, JSON.stringify({ version: 1, files: Object.fromEntries(e.missing.map((f) => [f, e.meanMs])) }, null, 2) + "\n");
  return path;
}

function parseLeg(s: string | undefined): [number, number] | null {
  const m = /^(\d+)\/(\d+)$/.exec(s ?? "");
  if (!m) return null;
  const i = Number(m[1]), n = Number(m[2]);
  return n >= 1 && i >= 1 && i <= n ? [i, n] : null;
}

function plan(n: number): number {
  const bad = dealViolations(n);
  for (const v of bad) console.error(`ci-slices: ${v}`);
  const legs = deal(n);
  for (let i = 1; i <= n; i++) {
    const w = legs[i - 1].reduce((a, g) => a + g.weight, 0);
    console.log(`leg ${i}/${n}: ${SHARDED_SUITE} --shard=${i}/${n}  +  ${legs[i - 1].map((g) => g.name).join(", ") || "(nothing else)"}  (~${w} s besides ${SHARDED_SUITE})`);
    console.log(`         prewarm: ${[...new Set([...legs[i - 1].map((g) => g.name), SHARDED_SUITE].flatMap(bundlesOf))].join(", ") || "(none)"}`);
  }
  console.log(coverageLine(estimates()));
  const undeclared = undeclaredBundles();
  for (const v of undeclared) console.error(`ci-slices: ${v}`);
  // both halves: the deal's partition (dealViolations) and the prewarm's coverage (undeclaredBundles)
  return bad.length || undeclared.length ? 1 : 0;
}

function run(i: number, n: number, reports: string | null): number {
  const bad = dealViolations(n);
  if (bad.length) {
    for (const v of bad) console.log(`::error::ci-slices: ${v}`);
    return 1;
  }
  const est = estimates();
  console.log(coverageLine(est));
  if (est.missing.length > est.files * STALE_SHARE) {
    console.log(`::warning::slices: ${est.missing.length} of ${est.files} ${SHARDED_SUITE} files have no measured timing in ${TIMINGS} — the legs balance on estimates. Refresh it: download a CI run's test-report-slices-* artifacts and run \`bun scripts/ci-shards.ts merge-timings ${TIMINGS} ${TIMINGS} <each timings.json>\`.`);
  }
  const steps: { name: string; cmd: string[]; env?: Record<string, string> }[] = [
    ...deal(n)[i - 1],
    { name: `${SHARDED_SUITE} --shard=${i}/${n}`, cmd: shardedCmd(i, n, reports, writeEstimates(est, reports)) },
  ];
  const results: { name: string; ok: boolean; secs: number }[] = [];
  const broken = prewarmBundles(steps.map((s) => s.name), results);
  for (const s of steps) {
    const missing = bundlesOf(s.name).filter((b) => broken.has(b));
    if (missing.length > 0) {
      console.log(`::error::slices leg ${i}/${n}: ${s.name} NOT RUN — its bundle ${missing.join(", ")} did not prewarm (see "prewarm ${missing[0]}" above)`);
      results.push({ name: `${s.name} (not run: bundle ${missing.join(", ")})`, ok: false, secs: 0 });
      continue;
    }
    const env = { ...process.env, ...(s.env ?? {}) };
    const shown = [...Object.entries(s.env ?? {}).map(([k, v]) => `${k}=${v}`), ...s.cmd].join(" ");
    console.log(`::group::${s.name} — ${shown}`);
    const t0 = performance.now();
    const r = spawnSync(s.cmd, { cwd: REPO, env, stdout: "inherit", stderr: "inherit" });
    const secs = Math.round((performance.now() - t0) / 1000);
    console.log("::endgroup::");
    const ok = r.exitCode === 0;
    if (!ok) console.log(`::error::slices leg ${i}/${n}: ${s.name} failed (exit ${r.exitCode ?? r.signalCode})`);
    results.push({ name: s.name, ok, secs });
  }
  console.log(`\nslices leg ${i}/${n}:`);
  for (const r of results) console.log(`  ${r.ok ? "pass" : "FAIL"}  ${String(r.secs).padStart(4)} s  ${r.name}`);
  return results.every((r) => r.ok) ? 0 : 1;
}

// ── the bundle prewarm (header: THE BUNDLE PREWARM) ────────────────────────────────────────────────────

/**
 * The bootstrap bundles each step loads (names: slice-m1/prewarm-bundles.js BUNDLES), measured S492 by
 * running each step on an EMPTY cache and listing the entries it created. slice-m1 and slice-m2 load `m1` too:
 * slice-m1/load-program.js builds the printer from it (in a 60 s `beforeAll`). Every group that runs a
 * compiler/self-host-v2 suite must have an entry (`undeclaredBundles`: `plan` and `run` refuse otherwise).
 */
const STEP_BUNDLES: Record<string, string[]> = {
  "lint-no-default-arm": [],
  "lint-duplicate-fn": [],
  "slice-m1": ["m1"],
  "slice-m2": ["m2", "m1"],
  "slice-m1 (SLICE_CORE=lowered)": ["m2", "m1"],
  "slice-m3": ["m3", "m3-css"],
  "slice-codec": ["codec"],
  "e2e-render-map": [],
  [SHARDED_SUITE]: ["m2", "m1"],
};

/** A step's bundles; the sharded suite's step is named `<suite> --shard=i/N`. */
function bundlesOf(step: string): string[] {
  return STEP_BUNDLES[step] ?? STEP_BUNDLES[step.split(" --shard=")[0]] ?? [];
}

/** Groups with no STEP_BUNDLES entry — a new step would otherwise silently go un-prewarmed. */
function undeclaredBundles(): string[] {
  return GROUPS.filter((g) => !Object.hasOwn(STEP_BUNDLES, g.name)).map((g) => `group "${g.name}" has no STEP_BUNDLES entry in scripts/ci-slices.ts (list the bootstrap bundles it loads; [] for none)`);
}

/**
 * Build every bundle the leg's steps load, each in its own process with no test budget. Each is recorded as
 * a step of its own in `results`; returns the names that failed.
 */
function prewarmBundles(steps: string[], results: { name: string; ok: boolean; secs: number }[]): Set<string> {
  const broken = new Set<string>();
  const bad = undeclaredBundles();
  for (const v of bad) console.log(`::error::ci-slices: ${v}`);
  if (bad.length) results.push({ name: "STEP_BUNDLES (undeclared groups)", ok: false, secs: 0 });
  const names = [...new Set(steps.flatMap(bundlesOf))];
  for (const b of names) {
    const cmd = ["bun", "compiler/self-host-v2/slice-m1/prewarm-bundles.js", b];
    console.log(`::group::prewarm ${b} — ${cmd.join(" ")}`);
    const t0 = performance.now();
    const r = spawnSync(cmd, { cwd: REPO, env: process.env, stdout: "inherit", stderr: "inherit" });
    const secs = Math.round((performance.now() - t0) / 1000);
    console.log("::endgroup::");
    const ok = r.exitCode === 0;
    if (!ok) {
      broken.add(b);
      console.log(`::error::slices: the bootstrap bundle "${b}" did not build into the cache (exit ${r.exitCode ?? r.signalCode}) — see "prewarm ${b}" above`);
    }
    results.push({ name: `prewarm ${b}`, ok, secs });
  }
  return broken;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "plan" && rest.length === 1 && /^[1-9]\d*$/.test(rest[0])) process.exit(plan(Number(rest[0])));
if (cmd === "run") {
  const leg = parseLeg(rest[0]);
  const r = rest.indexOf("--reports");
  const reports = r >= 0 ? rest[r + 1] ?? null : null;
  const ok = leg && (r < 0 ? rest.length === 1 : rest.length === 3 && reports);
  if (ok) process.exit(run(leg[0], leg[1], reports));
}
console.error("usage: bun scripts/ci-slices.ts plan <N>\n       bun scripts/ci-slices.ts run <i>/<N> [--reports <dir>]");
process.exit(2);
