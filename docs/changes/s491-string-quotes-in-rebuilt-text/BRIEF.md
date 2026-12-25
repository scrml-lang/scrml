# Task: a string loses its quotes when an expression is rebuilt from token text (two HIGH gaps, one cause)
Gaps: `g-destructure-string-default-loses-quotes-s465` and `g-impl1-index-write-computed-key-loses-quotes-s491` (docs/known-gaps.md).
Branch `fix/s491-string-quotes-in-rebuilt-text`, created from commit 579390bf3b3467c110d9fcbcd68e61b08ebac82c (PR #2426, clean and in the merge queue), NOT from origin/main unless main already contains it. This overrides the merge-base check in common.md. Before opening the PR, merge origin/main once #2426 has landed, so the PR shows only your change. Scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/gquote
PA reproduced on bcb63dc95 (`../triage/destr.scrml`, `../triage/idx/a.scrml`; copy them):
- `const { role = "user" } = {}` emits `{ role = user }`; `const [v = "a b"] = []` emits `[v = a]`. With a variable `user` in scope the wrong value is used silently: a security risk when the default is a role.
- `@m["i" + i] = 5` emits `_scrml_deep_set(..., [i + i], 5)`, so it writes key "2"; `` @m[`p${k}`] = 6 `` writes the literal key `p${k}`; `@m[on ? "on" : "off"]` and `@m["b" + k]` are wrong too.
Locus (ast-builder.js): `parseDestructurePattern` / `collectDefaultText` (~:15813) and `collectAtPathSegments` (~:7230, `innerText`) join `t.text`, and a STRING token's text has no quotes (nor a template its back-ticks). Helpers already exist: `reemitJsStringLiteral`, `logicTokenText`, `typeTokenText` (read their comments). Prefer the parsed node or an existing helper over new code.
Close the CLASS: list every place in ast-builder.js that joins token `.text` into an expression, in a table (site, handles strings / templates / regexes / word spacing / comments?, reproduced?). Fix the broken ones that share this cause; file the rest. Test destructuring in const/let, parameters, `for ... of` heads, lambdas, nested patterns, renames, defaults holding calls, objects, templates, ternaries, `@cell` reads and commas in strings, on client AND server; index writes with `=`, `+=`, `++`, `.push`, nested paths, keys holding `]`, quotes or escapes. A key written and then read with the same expression must hit, and the expression must be evaluated once.
Prove no correct program changes: output comparison over tracked .scrml with destructuring defaults or computed index writes, plus a seeded compile-and-run fuzz against plain JavaScript. Reviewers of the last PRs found regressions in: struct types, `formFor`, `!{}` arms, engine cells, markup text and class attributes; test your change beside those.
A program that used the wrong value on purpose cannot exist, but one that compiled and now fails can: list each.
Do not touch block-splitter.js, tokenizer.ts, or files in PR #2430 (emit-control-flow, emit-event-wiring, emit-expr, emit-lift, emit-logic, emit-reactive-wiring, emit-variant-guard).
At most 1 bun process at a time (memory is tight).


## Extra rules for this group (add to common.md)
- Fresh isolated worktree, branch from origin/main, one PR. Policy basis for touching impl#1: S471 limb (c), Peter's lane; Peter asked this session for another group of fixes. Cite that in the PR body.
- Repro first on unmodified code; paste before/after in the PR body. Every claim in the PR body must be something you ran.
- At most 2 bun processes, every wait bounded. Do not merge or arm auto-merge. Never edit generated blocks or counts.
- Update only this gap's entry in docs/known-gaps.md: `resolved` only if the whole class is closed, otherwise `narrowed` naming what is left. File newly found bugs as entries only if you reproduced them.
- Stop rule: if your change makes any correct program worse and you cannot close it by narrowing, revert that part and report.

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
