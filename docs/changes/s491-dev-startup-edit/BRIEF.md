## Common rules (S491, peter / P-Tech1, Windows)
- **Startup gate, before anything else:** `pwd` and `git rev-parse --show-toplevel` must be a worktree under `.claude/worktrees/`, NOT `C:\Users\pjoli\Documents\GitHub\scrml` itself. If not, stop and report. Tree must be clean and `git merge-base HEAD origin/main` == `git rev-parse origin/main`. Then `bun install`. Create your branch from there.
- Write only inside your worktree (absolute paths under it) and your private scratch dir. Never `cd` into or write to the main checkout. Never use `git stash` (it is shared across worktrees). Never `pkill`/kill by name: only PIDs you started.
- MAPS: read `.claude/maps/primary.map.md` first and follow its routing; verify it against source.
- Copy this brief and your task brief to `docs/changes/<change-id>/BRIEF.md`; keep an append-only `progress.md` beside it. Commit after each meaningful step; echo your worktree path in the first commit message. End commit messages with: `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Policy: impl#1 is frozen except Peter's lane (S471 limb (c)); Peter authorised this fix on 2026-12-24. Keep it narrow. Do NOT touch `compiler/self-host-v2/`, `compiler/SPEC.md`, `scripts/scrml-boot.ts`, `compiler/src/commands/fix-s66.js`, another lane's source file, or generated files (`docs/generated/`, FACTS, SPEC-INDEX, coverage totals, bootstrap-conformance.md, known-gaps count blocks): a bot owns those.
- Every locus in the brief is PA-located, NOT traced. Verify it and report whether it held, was refined, or was wrong. Reproduce the defect on unmodified code FIRST.
- Read the governing SPEC sections yourself and quote the governing sentence in the PR body. Give the direction-of-change class (newly-accepting / semantics-changed, toward the contract).
- Tests: add regression tests that fail before and pass after; show both. Fix the class, not just the reported line: probe the nearest sibling shapes. If you find something outside scope, report it, don't fix it.
- Speed and memory: other agents are running and RAM is tight. Run targeted test files, split into independent groups run concurrently (at most 2 bun processes at once). Do not run the whole suite locally: the PR's cloud `gate` runs it in full. Bound every wait; leave no background process at the end.
- Windows facts: regenerating scripts can fail on CRLF. Known local-only failures: self-host-smoke x3, csrf B5, an expr-node timeout flake. Prove any other failure is pre-existing by running it on the unmodified base by file copy.
- Mark your gap entry in `docs/known-gaps.md` resolved with evidence (marker + heading), only your entry. If your conformance cases carry an `xfail` for `impl1-ts`, remove it once they pass.
- Finish: push the branch, `gh pr create --head <branch>` with "Fixes #<issue>" and body ending `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. DO NOT merge or arm auto-merge. If the GitHub API returns 502, retry a few times, then report the pushed branch.
- Stop rule: if a fix creates a regression you can't close by NARROWING it, stop and report rather than widening.
- Final message (the only report): PR number, head SHA, files touched, locus verdict, before/after evidence, test commands with real results, anything skipped or unsure.
# Task: #2333 — `scrml dev` misses an edit saved during its startup compile
change-id `s491-dev-startup-edit` · branch `fix/s491-dev-startup-edit` · gap `g-dev-startup-edit-missed-s490` · source `compiler/src/commands/dev.js`
Read `gh issue view 2333 --repo scrml-lang/scrml` and the gap entry.
Symptom: startup `runOnce` reads sources (~:1966), then `spawnAppChild` is awaited (~:2066), then `watchFile` records `fileSnapshots.set(file, snapshotOf(file))` (~:2243, :2355). An edit in between is baked into the baseline, so the bundle stays stale until the next save.
Requirements:
- An edit at ANY point from before the compile reads a file until its watcher is live must cause a recompile. Consider the entry files, gathered imports, and the `helpers` lists.
- Same hole for files a RECOMPILE newly gathers (~:2308-2315): close it too.
- Gathered imports aren't known before the compile, so a pre-compile snapshot alone can't cover them. A timestamp comparison has its own traps: mtime granularity, clock skew, tools that preserve an old mtime (git checkout, copy). Choose deliberately and explain.
- No spurious recompile when nothing changed, and no recompile loop. An unchanged start must compile exactly once.
- An edit during the catch-up compile must not be lost either.
- The gap also names `scripts/scrml-boot.ts`: out of scope (bryan's lane). Keep the gap open/narrowed for that half instead of fully resolved.
- Test must be deterministic (inject the edit at a known point, not a sleep race) and quick; also do one real `scrml dev` end-to-end run. Existing dev tests are in `compiler/tests/commands/`; some spawn processes and flake, so check they still pass.
Private scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/a2333
