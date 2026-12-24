# Task: g-impl1-regex-after-binary-operator-lexed-as-division-s469 (HIGH, docs/known-gaps.md ~:4392)
Branch `fix/s491-regex-after-operator`. Scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/gregex
PA reproduced on bcb63dc95: `@s = "x" + /a,b/.source` emits `"x" + / a , b /.source`, and `n - /a.b/.source.length` emits `/ a . b /`: exit 0, regex silently changed. Repro source: `../triage/regex.scrml` beside your scratch dir (copy it).
Locus: compiler/src/tokenizer.ts `isRegexContext` (~:1017; REGEX_PUNCT ~:1033 omits + - * %). After a binary operator `/` cannot be division, but postfix `++`/`--` ends a value (`i++ / 2`, `i-- / 2` must stay division), and prefix `++/--` cannot precede a regex. Check how the lexer tokenises `++`, `--`, `**`, `<`, `>`, `<=`, `>=`, `=>`, `->`, `:>`, `&&`, `||`, `??`, `==`, compound assignments, and `<`/`>` beside markup; every operator that needs a right operand belongs in regex context unless a measured reason says otherwise. Note the lexer merges runs such as `>>` into one token.
Check other copies of this decision (other tokenizer entry points, block-splitter, expression-parser, emit-time scanners) and list any that disagree. Do NOT edit ast-builder.js or block-splitter.js (other PRs own them); report instead.
A match-arm guard refuses the shape when the regex holds `,` and names this gap: see whether it is still needed, and keep it unless its removal is proven safe.
Danger: `/` that WAS division becoming a regex swallows code. Required: a before/after comparison over all tracked .scrml (token streams, all files; then compile output for files that differ), and a seeded fuzz of arithmetic with division, postfix operators, comments, line breaks and generics. Any correct program that gets worse = stop and report. Verify values by running the emitted code.

---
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

---
## Extra rules for this group (add to common.md)
- Fresh isolated worktree, branch from origin/main, one PR. Policy basis for touching impl#1: S471 limb (c), Peter's lane; Peter asked this session for another group of fixes. Cite that in the PR body.
- Repro first on unmodified code; paste before/after in the PR body. Every claim in the PR body must be something you ran.
- At most 2 bun processes, every wait bounded. Do not merge or arm auto-merge. Never edit generated blocks or counts.
- Update only this gap's entry in docs/known-gaps.md: `resolved` only if the whole class is closed, otherwise `narrowed` naming what is left. File newly found bugs as entries only if you reproduced them.
- Stop rule: if your change makes any correct program worse and you cannot close it by narrowing, revert that part and report.
