# scrml — Session 487 continuation (bryan · theRog) — WRAPPED

> S487 continuation ran 2026-12-07 → 12-09. Profile A. The first S487 wrap (12-06 → 12-07) is `handOffs/hand-off-487.md`; read it for Q1–Q8 and the earlier PRs. At the next wrap, rotate this file to `handOffs/hand-off-487b.md`.
>
> - **⚠ ACCESS ENDS ~2026-12-10.** The repo must be pick-up-able from this file + the delta-log alone after that date.
> - **⚠ AFTER 2026-12-10:** remove the TEMPORARY `--no-verify` grants — two allow rules in `~/.claude/settings.json` and the dated line in `~/.claude/CLAUDE.md` (symlink → `scrmlMaster/claude-workflow/claude/CLAUDE.md`).
> - Rulings + PA-ruled veto list, verbatim: `scrml-support/user-voice-scrml.md` §S487 and "PA-RULED … S487 continuation".
> - Briefs: `~/.cache/scrml/review/s487-briefs/`. **`folded-next.md` = the AUDITED backlog** (every bullet tagged LANDED / IN-FLIGHT / OPEN / OBSOLETE; "OPEN items by compiler file" at the top). Reviews: `~/.cache/scrml/review/s487-<PR>rev/`. Lane notes: `~/.cache/scrml/review/s487-<lane>/progress.md`.

## 0. Where things stand
- **Policy holds.** Bootstrap only (`compiler/self-host-v2/`). impl#1 frozen except ruled carve-outs; `scrml fix` (`compiler/src/commands/fix-s66.js`) under S480 Track M.
- **Bootstrap conformance:** read the bot-regenerated `docs/bootstrap-conformance.md` for the exact number (978 PASS / 10 / 458 at #2299).
- **Merged in the continuation (22):** #2271 #2273 #2275 #2276 #2277 #2278 #2280 #2281 #2283 #2288 #2289 #2290 #2292 #2293 #2294 #2295 #2296 #2299 #2300 #2302 #2304 #2305 (+ bot regens). Highlights:
  - §51.0.F.2 guarded `rule=` edges — SPEC (#2275, #2283), bootstrap end to end (#2281), `scrml fix` maps §51.3 arrow bodies to them (#2280). A waiting guard is §13.7 E-VALUE-SERVER-CALL (#2289, #2292).
  - `match` as a contextual keyword (§18.2) + valueless declaration body refuses non-declaration children (#2290).
  - §6.1.3 / §7.6 local-named-like-a-cell: translator (#2293, #2300) and bootstrap analyze (#2299: loop binders, block locals, exhaustive statement match leaves).
  - #2302: pins the live notStmtIsCode numLike arm.
  - Runtime: `Cell.land` settles an owed seed before a write (#2294; the #2269 LOW).
  - `.5` / `-.5` number arm patterns (Q8 build, #2276). §7.2.1 BigInt row + §6.1.3/§7.6 ⚑ OPEN boxes (#2296).

## 1. In flight at wrap
1. **PR #2300 (s487-fix-translator6) — MERGED** — r0 FIX-ROUND (MED-1 twin let-through) → r1 5e745e7fc fixed it but r1 re-review FIX-ROUND: HIGH-1 regression (`o.new / x` read as a regex hides `const v`; `~/.cache/scrml/review/s487-2300rev/r1/review.md`), MED-1 regex inside template `${}`, 9 unpinned mutants. r2 b9ac1d1de fixed all (two readings + separator side-read + recursive `${}` scan; lane deviated from the PA literal rule, which had its own fail-opens — PA accepted); re-review r2 FIX-ROUND (HIGH-1: `//`/`/*` inside a regex read as division hides a later `const v` — comments bypass the region read; `~/.cache/scrml/review/s487-2300rev/r2/review.md`) → r3 9dcf236d4 (comments through `blank()`, decoy over-refusals listed, SCAN_DEPTH_CAP 16 fail-closed) PA diff-check → auto-merge armed.
2. **PR #2303 (s487-analyze-next5)** — analyze.scrml + check.scrml (C-E3 `branchOk` accepts a failure arm that leaves to a loop on every path): component own-cell handler locals → E-NAME-COLLIDES-STATE; one-expression handlers now walked; arm binder named like a cell → INTERIM E-BOOTSTRAP-UNSUPPORTED (g-boot-arm-binder-named-like-cell-s487); break/continue out of a `!{}` arm built (g-boot-handler-value-arm-break-continue-refused-s487 resolved). Lane: 0 conformance verdict changes, 0 corpus newly rejected. S239 review FIX-ROUND (MED-1: one-expression handler walk skips its `!{}` arm blocks; LOW pins; `~/.cache/scrml/review/s487-2303rev/review.md`) → r1 f2ddb315e (arm blocks + markup interpolations + non-handler attrs walked) PA diff-check; dropped from the queue twice (slices timeout, then a known-gaps conflict with #2304 — PA merged main in, e5a412b2e) → **auto-merge re-armed at wrap: if not MERGED when you read this, check `gh pr view 2303` and re-arm**; item 4 (break/continue) reviewed clean.
3. **PR #2302 (s487-parse-case) — MERGED** — tests only: pins notStmtIsCode numLike arm (live); sweep found no other local-vs-cell case; New OPEN: `not -5` reads as subtraction (folded-next).
4. **PR #2304 (s487-parse-notneg) — MERGED** — docs only: `not -5` reads as binary `not - 5` (§42.1 `not` is a value; §7.2.2 rule 4; impl#1 same) → no build; gap g-not-before-signed-operand-reading-s487 (ruling-gated, PA rec close as non-gap).
5. **PR #2305 (s487-ci-slices-3legs) — MERGED** — CI `slices` job 2 → 3 legs (slices (2/2) had reached 20–24 min vs the 25-min timeout and was CANCELLED twice in #2303's merge-group runs).
6. **#2308 (s487-not-hint, Q13) + #2309 (s487-q11q12, Q11/Q12)** — armed; #2309 is stacked on #2303 and lands after it.
7. **#2310** — MERGED: #2300's nested-regex timing pin 1 s → 5 s (flaked at 1085 ms; failed #2303's queue run + #2307/#2308 PR runs).
8. Old open PRs left untouched: #1448, #580.

## 2. Rulings (verbatim in user-voice §S487)
- Owner, this stretch: "retire it if unneccessary" (Q1(d) → kept, INTERIM, see first hand-off); "your rec on the guarded edge, go" (§51.0.F.2 `given (…)`); "go"; "+keep going".
- **PA-RULED (veto list):** match-unary-subject (INTERIM); twin-error-carry (twin mode only lets through what impl#1 itself rejects with E-NAME-COLLIDES-STATE); loop binders named like a cell = E-NAME-COLLIDES-STATE; counted-for-head `in` stays INTERIM.

## 3. OWNER QUESTIONS (1–10 open, each with a PA rec; 11–13 ruled 12-09 — verbatim in user-voice §S487)
1. **O19 / §66.3 — own value beside fields/attributes.** Rec: allow (INTERIM refusal today: g-boot-decl-own-value-beside-fields-s487).
2. **Health body shape.** Rec: keep `status`, add `refused` / `missing` (g-health-body-shape-unspecified-s487).
3. **§6.1.3 — a function parameter / nested fn named like a cell.** Rec: parameter legal; nested fn = E-NAME-COLLIDES-STATE.
4. **File-scope `const v` beside a cell — §7.6 E-SCOPE-010 vs E-NAME-COLLIDES-STATE.** Rec: E-SCOPE-010; note §7.6.1 contradicts — fix that text with the ruling.
5. **BigInt refusal code name** (`E-*-NOT-IN-SCRML`).
6. **Is a worker `<program>` an isolated name scope?**
7. **`^{}` body-locals — exempt from the cell-collision rule?** Rec: exempt (bootstrap already skips `^{}`).
8. **Single-declaration `<engine>` code** — SPEC:18018 vs the §34 row disagree.
9. **§18.2 unary match subject** — rec in the ⚑ OPEN box (PA-ruled INTERIM meanwhile).
10. **§63.4 — does engine-machine count as verified-landed** while its refusals stand?
11. **RULED "yes" (12-09)** — arm binder named like a cell (`.B(v) :>`, `_ v :>`, `given v = …`, `<B(v)>`) = E-NAME-COLLIDES-STATE; built in **#2309** (S239 CLEAN; stacked on #2303). `<each as=v>` NOT ruled — still open.
12. **RULED "yes" (12-09)** — a local in a component's renders named like a PROGRAM cell = E-NAME-COLLIDES-STATE; built in **#2309** (0 of 5552 corpus files newly refused). Edge for the owner: a prop `v` beside a program cell `v` does not shield a handler local `v` (Q12 read literally; folded-next "OWNER-EDGE").
13. **RULED "C, go" (12-09)** — `not -5` stays binary `not - 5`; the E-UNQUOTED-DISPLAY-TEXT / E-OPERATOR-OPERAND-TYPE reports gain "`not` is the absence value, not negation; to negate, use `!`"; built in **#2308** (message text only).

## 4. PA misses (lessons)
- **Stale briefs, three times** (translator5 items 2–5, all db-lows items, parse-case items 1–2 — the "possibly dead" note did not exist; the rename landed in #2296). Fix: the backlog audit + `git log -S` on every item BEFORE writing a brief; briefs now also tell the lane to re-check.
- **Brief premise wrong again (s487-parse-notneg):** I wrote "`not` is a keyword, so it cannot be a name" — §42.1 makes `not` a VALUE, so `not - 5` is legal binary minus. The lane caught it.
- **Wrong SPEC box cited** in the analyze-next4 brief (loop binders) — the lane's deviation was right. Quote the SPEC line, not the box title.
- **Pre-commit hook memory:** slice-m4 group 1 needs > 6 GB per shard. PA merge commits: `SCRML_HOOK_SHARDS=3 SCRML_HOOK_SHARD_MEM_MB=8192`. A truncated hook run can exit 0 with NO commit made — check `git log -1`.
- **CI leg drift:** slice-m4 grows with every lane's pins; slices (2/2) crept from ~10 to ~24 min before anyone looked. When a queue entry drops, read the merge-group run's job list first (`gh run list … event==merge_group`), not just the PR rollup.
- **Merge queue:** `gh pr view` has no `mergeQueueEntry` field; use GraphQL `pullRequest(number:N){mergeQueueEntry{state} autoMergeRequest{enabledAt}}`. "already queued" = in the queue.

## 5. NEXT QUEUE (one lane per compiler file; cap 3) — see folded-next.md "OPEN items by compiler file"
- analyze: 3000-deep ring overflow in mkElemAt (g-boot-compile-stack-budget-s484); guardMatchIf span → parser marker (parse+ast+analyze).
- Gate-reach 3-file fix (g-boot-gate-reach-inert-every-context-s486; draft `~/.cache/scrml/review/s487-lower-gates/`).
- typeof/in/instanceof typing (ast+analyze+core+lower+print).
- fix-s66.js: wider S486 over-refusal lift (fix-s66.js INTERIM); residue shapes in g-fix-s66-local-clash-residue-s487.
- Apply the owner answers to §3 when they come (each names its SPEC section and code site).
