# Task: #2335 — an identity escape in a logic string keeps its backslash
change-id `s491-identity-escape` · branch `fix/s491-identity-escape` · gap `g-impl1-logic-string-identity-escape-keeps-backslash-s490` · source `compiler/src/ast-builder.js`
Read `gh issue view 2335 --repo scrml-lang/scrml`, the gap entry, SPEC §7.2 "String escapes in logic are JavaScript's (S490)", §4.18.3, §5.2.
Ruling (bryan, S490-logic-string-escapes-js): logic-string escapes are JavaScript's; `\/` -> `/`, unknown `\q` -> `q`.
Symptom: `reemitJsStringLiteral` (:198) `default:` arm keeps the backslash, then JSON.stringify doubles it, so `"<\/script>"` has the wrong value.
Requirements:
- Identity escapes drop the backslash; backslash + line terminator (LF, CRLF, CR, U+2028, U+2029) appends nothing.
- Malformed escapes (bad `\x`/`\u`) and `\1`-`\9` / `\0`+digit are NOT identity escapes (strict JS rejects them; SPEC reports them as E-PARSE-001). Keep today's impl#1 behaviour for those and say so; do not invent a diagnostic.
- **Safety check, required:** after this fix the emitted JS can contain a literal `</script>` (or `<!--`) where the author's escape used to survive. Find every path that places emitted JS or string values INSIDE an HTML `<script>` element (inline scripts, SSR/hydration state, prefetch/bootstrap, any standalone/inline build mode) and prove by execution that the tag can't be closed early. If an inline path is exposed, make the string emit safe there (e.g. re-escape `<` in a way that keeps the value) and test it.
- Trace all callers (~:255, 6046, 8720, 8836, 8843, 9025, 9433, 9698). Look for double decoding (text re-emitted then re-tokenized), callers whose text is NOT a JS string (SQL, CSS, regex/`pattern(...)` args, attribute values, refinement predicates), and the `tk.delim` path at :9433 that bypasses the function. A regex source passed as a string, e.g. `new RegExp("\d+")`, changes value too: correct per JavaScript, but report corpus hits.
- Compare emitted output before/after over `examples/`, `samples/compilation-tests/`, `stdlib/` and `conformance/cases/`, split into 2 concurrent halves. Report N of M compared and explain every difference.
- Unflag the xfail on `conformance/cases/parse-syntax/logic-string-identity-escape-rt`.
Private scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/a2335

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
