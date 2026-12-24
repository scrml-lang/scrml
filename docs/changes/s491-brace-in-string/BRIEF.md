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
# Task: #2334 — a brace inside a string literal unbalances the block splitter
change-id `s491-brace-in-string` · branch `fix/s491-brace-in-string` · gap `g-impl1-brace-in-string-bare-fn-body-s490` · source `compiler/src/block-splitter.js`
Read `gh issue view 2334 --repo scrml-lang/scrml` and the gap entry.
Symptom: in a bare top-level `function` in a `<program>` body, `return "a { b";` gives E-CTX-003 and `"a } b"` gives E-CTX-001. `orphanBraceDepth` (:1128, ++ ~:3541, -- ~:3403) counts braces in strings; the string skip only runs when the depth is 0.
Requirements:
- Inside a lift-destined DECLARATION body, braces in "…", '…', `…` (escapes; nested `${…}`) and in `//` and `/* */` comments must not count.
- The gap warns: the same counter covers a bare `{` in free markup text, where `don't` is prose and not a string opener. Gate on the run being a declaration body (BARE_DECL_RE head or equivalent), never on the counter alone. Pin that prose case with a test.
- Consider regex literals (`/["{]/`), division, an apostrophe inside a comment or a regex, `?{}` SQL and `_{}` foreign bodies nested in the function, markup inside the function body (`return <p>don't {x}</p>`), an unterminated string (must still give a sane error, no hang or swallowed file), nested functions, `export`/`fn`/`server function` heads, and declarations inside `<page>`/`<channel>`.
- Skipping must be linear time. Source text and spans must be preserved exactly.
- This runs on every program: compare results (codes and emitted output) before/after over `examples/`, `samples/compilation-tests/` and `conformance/cases/`. Split the corpus into 2 concurrent halves. Report N of M compared and list every difference; anything newly REJECTED or changed for a previously valid file is a stop-and-investigate.
- Unflag the xfail on `conformance/cases/block-grammar/brace-in-string-{open,close}-rt`.
Private scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/a2334
