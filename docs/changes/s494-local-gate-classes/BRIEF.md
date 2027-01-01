# BRIEF — close the two mechanical classes that red the local pre-push suite on Windows (S494)

**Test-only. No `compiler/src` change. Direction of change: INERT** (no artifact or diagnostic delta —
these files only *run* where they previously errored or skipped).

## Why

On a Windows clone the pre-push subset (`unit` + `integration` + `conformance`, the hook's real scope
per `scripts/git-hooks/pre-push:91/94`) is **31 unique failing test names on clean `main`**, measured
S493. That makes every UPDATE push impossible on this box, so every follow-up has to go out as a new
branch. 39 of those failures are **two mechanical classes with one cause each**, and the remedy for
both is already in-tree. Closing them is the whole task.

⚑ **Judge by NAME SET, never by count.** This runner double-counts per shard (it reports ~46k tests
for a 243-file scope). Report the sorted set of failing test names before and after, and the
difference. A count delta is not evidence.

⚑ **Delete `compiler/tests/integration/_tmp_*` before any before/after run.** Eight integration files
use a bare `TMP_ROOT` with no `perRunTmp`, so sqlite rows accumulate across runs and a CORRECT change
reads as a regression. Row values right + row count wrong = residue, not regression.

## Class 1 — EPERM, 18 failures, one cause, 8 files

`symlinkSync(target, path)` on a **directory** with no type argument. On win32 that defaults to
file-type and is refused without `SeCreateSymbolicLinkPrivilege`.

**The remedy is in-tree — copy it, do not invent one.** `compiler/tests/integration/import-host.test.js:53`:

```js
const dirLink = (target, path) => symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
```

and for a **file** link, which has no junction equivalent, the capability probe at
`import-host.test.js:55-67` (`CAN_FILE_SYMLINK`) + `test.skipIf(!CAN_FILE_SYMLINK)` at `:661`.
`corpus-emit-differential-exit-codes.test.js:114` carries the same reasoning in a comment.

**Files (33 `symlinkSync` sites, zero `junction` today):**

```
compiler/tests/commands/build-sqlite-data-root.test.js      (11)
compiler/tests/unit/api.test.js                             (2)
compiler/tests/unit/bot-owned-untouched-s474.test.js        (2)
compiler/tests/unit/facts-check-exit-codes-s472.test.js     (5)
compiler/tests/unit/generated-stale-exit-codes-s474.test.js (6)
compiler/tests/unit/git-merge-generated-s468.test.js        (2)
compiler/tests/unit/reserved-prefix-e-name-collides.test.js (3)
compiler/tests/unit/tenant-schema-hazards.test.js           (2)
```

**⛔ The one way this goes wrong: a blanket `process.platform === "win32"` skip.** That silently drops
the assertion on every Windows box, including ones with Developer Mode on, and it is the
coverage-removal blind spot (`pa-base` §8) — the differential stays clean *because* nobody has written
the input that would trip it. Per site, decide: **directory link → junction (keeps running everywhere);
file link → capability probe + `skipIf` (gives the assertion up only where the OS actually refuses).**
Never a platform skip. `import-host.test.js:49-52` states this rule in its own comment; honour it.

**Count what you narrow.** For every case that ends up skipped, state which assertion stops running and
why a junction could not keep it. A skip you cannot justify that way is the wrong fix.

## Class 2 — EBUSY, 21 failures, one cause, teardown

`rmSync` of a temp dir while an imported `.server.js` is still held open by the process. Every
`(unnamed)` failure in the S493 log is this class. ~17 distinct prefixes under
`~/.cache/scrml-test-tmp/` (`sr2-cforStmt-`, `sq20-trap-`, `swait-imported-`, …) plus four
`compiler/tests/integration/_tmp_*`.

**Remedy, also in-tree** — what #2462 did to `s465-await-arm-bodies.test.js`: best-effort teardown
(`try { rmSync(...) } catch { /* best effort */ }`), leaving `pruneStale` in
`compiler/tests/helpers/tmp-root-preload.js` as the real reaper. Find the sites by running the suite
and reading the failures; do not guess from the prefix list, which is S493's and may be stale.

## Out of scope — do NOT touch

The residue S493 left explicitly untraced: `self-host smoke: buildImportGraph parity`, `resolveModules
full pipeline parity` (×2), `pre-push suite-verdict block` (×4), `§3 admitted controls > executed`,
`S465 r4 — the server rewriters have exactly one caller`, `W5b`, `F7/F9 (S456)`, `resolution on the
REAL tree`. **Do not assume these are mechanical too** and do not "fix" them. Report whether your two
classes moved them; that is all.

Also do not touch: `compiler/src/**`, `compiler/self-host-v2/**`, `conformance/cases/**`,
`scripts/ci-slices.ts`, `scripts/prewarm-bundles.js`, `scripts/git-hooks/*`, `SPEC.md`,
`docs/known-gaps.md`. Concurrent sessions own those, and one concurrent lane of mine is editing
`compiler/src/codegen/**` right now.

## Success bar

1. The failing NAME SET on clean `main` vs your head, sorted, with the difference stated. Expect ~39
   names to disappear and **zero new ones**.
2. **Bite-test the junction change**: perturb one converted case's expectation and confirm it FAILS.
   A case that now runs but asserts nothing is worse than a case that errored.
3. For every `skipIf`, the justification above.
4. Run on Linux too if you can reach one — these files all pass on CI today, so your change must not
   break the green side. If you cannot, say so plainly; CI will be the check.

## Workspace rules

First action: confirm `pwd` is your worktree under `.claude/worktrees/`, `git rev-parse --show-toplevel`
equals it, tree clean — else STOP and report. Then `bun install`, then `bun run pretest` from the
worktree CWD (NOT `bun --cwd <path> run pretest`; it silently no-ops and exits 0 — verify the fixtures
appeared). Commit after each meaningful change; append-only `progress.md` beside this brief. Never
`git stash` (shared across worktrees), never `cd` into the main checkout, never a bare `pkill -f` (it
matches suites in other checkouts). No background command running at turn end; your final message is
the only report.
