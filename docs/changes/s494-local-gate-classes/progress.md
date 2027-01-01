# progress.md — S494 local-gate classes (append-only)

## 2026-12-31T13:0x — startup gate
- pwd = C:/Users/poliv/Documents/GitHub/scrml/.claude/worktrees/agent-a9a02970016c12958
- `git rev-parse --show-toplevel` matches; tree clean at e39ca6432.
- branch: worktree-agent-a9a02970016c12958
- `bun install` -> 222 packages.
- `bun run pretest` from worktree CWD -> 13 test samples + todomvc compiled; `samples/compilation-tests/dist/` has 35 files. Fixtures verified present.
- BRIEF.md checked out from FETCH_HEAD of origin/fix/s494-local-gate-classes.

## maps
- `.claude/maps/primary.map.md` -> File Routing: "test patterns / fixtures -> test.map.md". No Task-Shape Routing row for Windows symlink/tmp-teardown test infra.
- `.claude/maps/test.map.md` -> runner config (bunfig `[test].root = compiler/tests/`, preload `compiler/tests/helpers/tmp-root-preload.js`, per-run TMPDIR under `~/.cache/scrml-test-tmp/`), helper inventory incl. `per-run-tmp.js`. Load-bearing for class 2 (confirms pruneStale/preload substrate); silent on class 1.

## 2026-12-31T13:05-13:20 — BASELINE on clean main (e39ca6432)
`rm -rf compiler/tests/integration/_tmp_*` then
`bun scripts/test-sharded.ts --shards=6 compiler/tests/unit compiler/tests/integration compiler/tests/conformance`
-> RESULT: FAIL — 56 test(s) failed, **37 distinct failing NAME**s (name set saved).
- EPERM (class 1): 24 named failures — facts-check-exit-codes-s472 (4), generated-stale-exit-codes-s474
  (state.ts 13 + gen-bootstrap-severity 5 = 18), reserved-prefix-e-name-collides (2). Every one fails on
  the FIRST top-level DIRECTORY entry of its mirror (`.claude`), i.e. one cause.
- EBUSY (class 2): 21 errors in 21 integration files, all collapsing to the single name `(unnamed)` —
  plus `F7/F9 (S456)`, which the brief listed as out-of-scope residue but which is in fact class 2
  (the EBUSY is thrown from that test's own `finally`, after every assertion passed).
- Residue (11 names): S465 r4 one-caller, W5b, pre-commit trigger list (a 5000 ms TIMEOUT), pre-push
  suite-verdict x4, self-host smoke x3, §3 scrml dev run (SQLITE_IOERR_TRUNCATE, not EBUSY).

## win32 junction semantics MEASURED on this box (bun 1.4.2 and node agree)
junction abs->existing dir: OK, lstat.isSymbolicLink()=true, realpath resolves.
junction RELATIVE target: resolved against the LINK's own directory (same rule as a symlink).
junction -> NONEXISTENT: created; existsSync false; realpath ENOENT.  junction -> ITSELF: ELOOP.
junction -> a FILE: created but NOT traversable (existsSync through it false).
unlink/rmdir/rm -r on a junction: removes the link, target untouched.
`symlinkSync(dir, path)` and `symlinkSync(dir, path, "dir")`: both EPERM.
`mkdirSync(recursive)` THROUGH a self-referential junction: SUCCEEDS silently (only realpath/open ELOOP).

## edits (per-file commits; see git log)
helpers/fs-links.js (new) · facts-check (4) · generated-stale (5) · reserved-prefix (2) · api (1)
· tenant-schema-hazards (1->2) · bot-owned (1 skip narrowed) · build-sqlite-data-root (10)
· import-host (de-duplicated) · 21 integration teardowns (25 sites)

## bite-tests (all four FAILED when perturbed, as required)
1. reserved-prefix "a stdlib file reached through a symlink is exempt" -> toBe(false): FAILS.
2. facts-check dangling case -> expect a different name: FAILS, and facts.ts printed
   "BROKEN TREE — dangling symlink stdlib/dangling (target missing)" — the production code sees the
   dangling JUNCTION as a dangling symlink, so the junction reproduces the shape.
3. tenant-undeclared-startup F7/F9 -> toEqual(["NOPE"]): FAILS (the swallow did not no-op the case).
4. build-sqlite dangling-db case -> expect a wrong phrase: FAILS.

## 2026-12-31 — AFTER (run 1, HEAD a259cc50a): 56 -> 10 failures, 37 -> 10 names, ZERO new
One class-1 name did not close: `facts.ts --check > a current mirror passes (exit 0)`. It stopped
EPERMing and then tripped bun's DEFAULT 5000 ms per-test budget under the 6-way sharded run (2.8 s
alone). MEASURED before deciding: building the mirror with copies is 35 ms; ONE `facts.ts --check`
over it is ~1,365 ms, and the case spawns facts.ts TWICE. So the copies are NOT the cause — the fix is
a DECLARED per-site `{ timeout }` (the repo convention per test.map.md), not a cheaper mirror.

## 2026-12-31 — AFTER (run 2, HEAD 1063a6d09): FINAL
`RESULT: FAIL — 9 test(s) failed`, **9 distinct names**, **ZERO new vs baseline**, 28 names gone.
EBUSY occurrences 22 -> 0. EPERM occurrences 20 -> 0. `(fail) (unnamed)` 40 -> 0.
Remaining 9 are ALL on the brief's out-of-scope residue list: S465 r4 one-caller, W5b,
pre-push suite-verdict x4, self-host smoke x3. Untouched, as instructed.

## residue the two classes MOVED (reported, not claimed as fixed)
- `F7/F9 (S456)` — the brief listed it as untraced residue; it is in fact CLASS 2 (the EBUSY is thrown
  from that test's own `finally`, after every assertion passed). Now green. Genuinely closed.
- `§3 scrml dev run from the project root > OWNING program…` — baseline red with SQLITE_IOERR_TRUNCATE,
  green in both after-runs. NOT fixed by me: it is the `_tmp_dev_db_no_side_file` accumulation the
  brief warned about, cleared by `rm -rf compiler/tests/integration/_tmp_*` before each run.
- `pre-commit — the trigger list covers every literal repo-root read in the slices` — baseline red as a
  5000 ms TIMEOUT, green in both after-runs. Load-flaky, NOT fixed by me. A candidate for the same
  declared-timeout treatment in a follow-up.
- `resolution on the REAL tree` and `§3 admitted controls > executed` from the brief's residue list did
  not appear in my baseline at all.
