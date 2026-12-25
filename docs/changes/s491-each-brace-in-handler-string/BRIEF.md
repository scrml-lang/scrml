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
## Extra rules for this group (add to common.md)
- Fresh isolated worktree, branch from origin/main, one PR. Policy basis for touching impl#1: S471 limb (c), Peter's lane; Peter asked this session for another group of fixes. Cite that in the PR body.
- Repro first on unmodified code; paste before/after in the PR body. Every claim in the PR body must be something you ran.
- At most 2 bun processes, every wait bounded. Do not merge or arm auto-merge. Never edit generated blocks or counts.
- Update only this gap's entry in docs/known-gaps.md: `resolved` only if the whole class is closed, otherwise `narrowed` naming what is left. File newly found bugs as entries only if you reproduced them.
- Stop rule: if your change makes any correct program worse and you cannot close it by narrowing, revert that part and report.
# Task: an unbalanced brace in a row handler's string silently removes the whole `<each>` list (HIGH, unfiled)
Branch `fix/s491-each-brace-in-handler-string` from origin/main (after PR #2427 has landed if it has; check `git log origin/main`). Scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/glist
PA reproduced on bcb63dc95 (`../triage/brow/a.scrml` beside your scratch; copy it):
`<ul><each in=@rows as r><li><button onclick=${ @s = "{" }>b</button></li></each></ul>` compiles at exit 0 with no error, and the output holds no list code at all. With `"x"` it is right. Reviewer: `"}"`, `'{'`, expression and block arrows, and `` `${"{" + r.name}` `` do the same; `"{}"` works; `for ... lift` rows work; the same handler at top level is a loud E-CTX-003.
First find where the list is LOST and why no error reaches the user (likely a re-split or re-parse of the each body whose errors are dropped). Known-gaps item F14 says braces in strings were fixed in S438: check it and correct it if untrue here.
**Required order of goals**
 1. No silent loss: when any stage cannot read an each/match/empty/component body, the user gets an error at the right place. This is the minimum worth shipping. Look for every place that drops such errors, not just this one.
 2. Make the plain-string case work ONLY if one small local change does it. Do not write a new lexer. Do not try to make brace counting string-aware across stages: PR #2425 tried that twice, and later stages that recount the same text produced silent wrong output (read its two reviews' lessons: `../r2425b/d2.txt`, `c2.mjs`).
Anything that compiles correctly today must produce identical output: compare over all tracked .scrml with `<each`, `<match` or components, plus a seeded fuzz of row bodies with strings, templates, regexes and comments. A file that becomes refused must be one that lost content before; prove it for each.
If you touch compiler/src/block-splitter.js or ast-builder.js: PR #2426 (ast-builder.js) is close to merging, so keep your change small and expect a rebase-free merge from main. Do not touch tokenizer.ts, or the files in PR #2430 (emit-control-flow, emit-event-wiring, emit-expr, emit-lift, emit-logic, emit-reactive-wiring, emit-variant-guard).
Known workaround: write the brace as `\x7b` / `\x7d`. If you add or improve an error message, name it.
File the gap in docs/known-gaps.md with your PR. At most 1 bun process at a time (memory is tight).
