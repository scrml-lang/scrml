# scrml — Session 486 (bryan · theRog) — WRAPPED

> S486 ran 2026-12-05 → 12-06. Profile A. At the next wrap, rotate this file to `handOffs/hand-off-486.md`. The S485 hand-off is `handOffs/hand-off-485.md`.
>
> - **⚠ ACCESS ENDS ~2026-12-10.** The repo must be pick-up-able from this file + the delta-log alone after that date.
> - **⚠ WRAP TODO / after 2026-12-10:** remove the TEMPORARY `--no-verify` grants — two allow rules in `~/.claude/settings.json` (`Bash(git commit --no-verify:*)`, `Bash(git -C …/worktrees/* commit --no-verify:*)`) and the dated line in `~/.claude/CLAUDE.md` (a symlink → `scrmlMaster/claude-workflow/claude/CLAUDE.md`, edit UNCOMMITTED there — that repo had other dirty files).
> - review-debt probe UNAVAILABLE all session (GitHub GraphQL 502); markers for every S486 PR written to docs/pr-reviews.md at wrap.
> - Board: `scrml-support/handOffs/active-sessions/S486-bryan.md`.
> - Rulings, verbatim: `scrml-support/user-voice-scrml.md` §S486. Take rulings into briefs from there, never from this file.
> - Briefs: `~/.cache/scrml/review/s486-briefs/` (lane-*.full.md, fix-*-rN.md, rev-*.md). Reviews: `~/.cache/scrml/review/s486-<PR>rev/review*.md`. Lane notes: `~/.cache/scrml/review/s486-<lane>/progress.md`. PA ledger for this session: `~/.cache/scrml/review/s486-notes/wrap-notes.md`.

## 0. Where things stand
- **Policy holds.** Bootstrap only (`compiler/self-host-v2/`). impl#1 frozen except ruled carve-outs; `scrml fix` (`compiler/src/commands/fix-s66.js`, `fix-terminators.js`) under the S480 Track M carve-out.
- **Bootstrap conformance: PASS 917 → 942** over the session (main at wrap; #2229 merged) (FAIL 12 — the twin-extra-error group + 3 old; read the bot-regenerated `docs/bootstrap-conformance.md` for the exact current number).
- **S485 speed-ups in force until ~12-10:** `--no-verify` for lane commits (now actually works — §4 below), PA diff-check for text/test-only rounds, merge on LOW-only findings.

## 1. In flight at wrap
1. **PR #2243** (s486-analyze-next part A — the last inert-template fail-open: state-child renders via `<*x/>`; reviewed CLEAN-code, text fixes PA diff-checked; merged main 2026-12-06, auto-merge armed). If not merged when you read this: check `gh pr view 2243` CI; it is the last piece of the S486 fail-open arc.
2. Nothing else in flight. Every other S486 PR is merged (#2214 #2218 #2219 #2221–#2227 #2229 #2230 #2232 #2233 #2235 #2237 #2239 #2240 #2242). #2216 (S485 wrap addendum) closed as superseded.
3. Old open PRs left untouched: #1448, #580.

## 2. Rulings this session (verbatim in user-voice §S486)
- **S486-o38-item-position** (owner-delegated, PA rec): a declaration directly in a `<program>`/`<page>`/`<channel>`/`<db>`/`<theme>` body or a file top level renders nothing at its site; markup positions render the shared instance. SPEC §66.5.4 (#2219).
- **S486-on-mount-case-migrate** ("migrate the case") — #2223.
- **S486-given-after-pattern-refused** (INTERIM) — a `given` arm after a pattern arm stays refused.
- **S486-apply-semicolon-optional**, **S486-arbitrary-quote-backslash-reject**, **S486-apply-dedup-own-only**, **S486-apply-case-insensitive** — `@apply` (#2224).
- **S486-value-match-void-arm-error** — a void block arm BESIDE a value arm in a value `match` is E-TYPE-001 (#2229).
- **S486-fix-literal-int-from-uses** — `scrml fix` types untyped int cells from their uses (#2233).
- **S486-inert-template-not-gated** ("your recs" after asking for the reasoning) — controls inside inert `<template>` content are not part of any form's gate; `form="id"` inside inert content is the exception to S472 (#2237, #2239, #2243).
- Standing grant from the owner: **`--no-verify` for lane commits until 2026-12-10** applied to settings + CLAUDE.md ("apply it").

## 3. OWNER VETO LIST (PA calls this session)
- **pa-ruled: given guard arm covers no subject value** (#2221) — implied by §18.8.1, impl#1 identical.
- **Landed with a pre-existing MED, followed up next lane:** #2226 (MED-1 order-dependent inert-handle table, fixed in #2229), #2239 (MED-1 state-child template fail-open remainder, fixed in #2243). Departure from "any MED blocks" — reason: pre-existing, not introduced; holding would have blocked every analyze lane / kept a fail-open live.
- **#2222 landed with MED-R5** (readers of a refused cell typed :number) — fixed in #2233.
- **Accepted PASS→NOT-TWINNED drops:** #2222 r4 (2 cases), r5 (7 cases, recovered by #2233), #2233 (9 cases where impl#1's tree lacks the use).
- **#2229 conformance case SPLIT** instead of turning negative (keeps runtime anchors).
- **§55.17.2 coverage row BUILT→PARTIAL** (#2237 merge) while a fail-open shape remained.
- Pins confirmed in `scripts/host-global-scan.known-throws.txt`: 2 non-§66 impl#1 throws (`block-arm-tail-after-block-statement`, `member-assign-tail-voids-all-paths`, gap g-impl1-value-iife-arm-lift-unlowered-s486).

## 4. OWNER QUESTIONS (open)
1. **§51.3 named machine → §66 mapping** (`< engine name=X for=T>` with arrow-rule bodies, machine-typed cells; 18 NOT-TWINNED cases). The S485 breakdown mislabelled these as `<E/>` mounts. Needs a ruling before any translator rule.
2. **Admit an untyped value `match` into §66.3 rule 5's inferable set** (17 NOT-TWINNED cases), or accept a translator-written `:T` under rule 10.
3. **Bare markup as a statement in a logic body: `;` or not?** (`${ if (@c) { <p>…</p>; } }`). PA rec: no `;` (§7.2.2 rule 2). Left as written everywhere.
4. **BigInt literal `10n`** — SPEC silent on the literal (Appendix D excludes the `BigInt` global). Refused with its own message.
5. **O-1: `novalidate` on a form whose only gated control sits in a closed `if=` region** (`g-boot-novalidate-closed-region-use-s486`, 33 fuzz cases). Lane analysis: SPEC-consistent, no new hole (§55.17.2 rule 3) — rec: close as a non-gap.
6. Carried: **O5** engine surface (26 NT), **O17** `<theme>` body (2), **O35(b)** context-less bare variant, **O2/O39** module export of a `single` (cross-file `<E/>`).

## 5. Landed this session
(see `gh pr list --state merged`; S239-reviewed on frozen trees unless noted)
- **Bootstrap analyze:** #2218 `as=` on inert use = E-DECL-HANDLE-INERT · #2226 block/leaving arms in value match + worklists (9.6 s → 3.7 s) · #2229 void-arm E-TYPE-001 + order-independent inert slot table · #2239 inert controls add no novalidate (fail-open fix) · (#2243 pending)
- **Bootstrap parse/lex:** #2221 `given` guards · #2227 bare break/continue arm + binary/octal/separator literals · #2235 malformed/legacy-octal literals refused by name · #2240 literal-report cascade guard + Unicode tail
- **Bootstrap lower/core/print:** #2214 addFields not quadratic · #2232 gates skip inert template content (one inert rule shared print↔lower) · (#2237 pending: §55.17.3 + form="id")
- **Bootstrap CSS:** #2224 `@apply` (ported utility table, 3,826 keys = impl#1)
- **`scrml fix` (Track M):** #2222 Shape 4 + O35(d) + item-position bodies (5 review rounds) · #2225 stmt-semi rule fixes · #2233 int/number from uses (3 rounds) · (#2242 pending)
- **Conformance / docs:** #2219 SPEC O38 · #2223 mount case + stmt-semi over 441 case files · #2230 cleanup

## 6. Gaps filed / resolved — read `docs/known-gaps.md` (bot counts). Notable open: g-boot-gate-reach-inert-every-context-s486 (LOW), g-boot-form-owner-in-template-s486 (LOW), g-boot-novalidate-closed-region-use-s486 (owner Q), g-boot-arm-lift-per-path-s486 (INTERIM), g-boot-return-void-match-s486, g-impl1-value-iife-arm-lift-unlowered-s486 (MED — silent miscompiles), g-boot-refinement-runtime-checks-s478 (needs a LOWER lane: §53.4.3/§53.4.5/§53.11).

## 7. NEXT QUEUE (coverage first; lanes are disjoint by file)
**Analyze lane** (analyze.scrml) — the held s486-analyze-folds items 1, 2, 3, 4, 7: built and tested on a dev base; re-apply with the edit scripts in `~/.cache/scrml/review/s486-analyze-folds/backup/` (SKIP ed_item6.py / ed_item5.py — landed in #2239); dev reference branch `s486-analyze-folds-devwip` @ 834057274 (local, worktree agent-a1be2843d14ac2143 — keep until re-applied). Plus the #2229 r2 review LOWs (pin the `!{}` half of braceValueUnbuilt; guard-match second-lift code) and #2243 residuals (gaps g-boot-field-renders-handle-inert-unchecked-s486, g-boot-field-renders-handle-unallocated-s486, `<db>` children not walked by ihElem). Brief template: `~/.cache/scrml/review/s486-briefs/lane-A6.full.md` part (B)/(C).
**Parse lane** (lex/parse/refusals) — #2240 review: `readerLost` window should end at a `;` at the same brace depth; lexer `isWhitespace` lacks BOM/U+3000/U+2000–200A (valid JS refused — gap vs §7.2); name invisible code points in the literal message.
**Translator lane** (fix-s66.js) — #2242 LOWs (whitespace-run collapse in deepEqualExprNode inside strings; backtick squash mutant; annotated `?{}` reason; multi-root component test). Bigger NOT-TWINNED unlocks are now OWNER-GATED (§4 Q1, Q2) or need case migrations (11 `reset-on=[...]` cases impl#1 misreads).
**Lower lane** (lower.scrml) — refinement runtime checks (SPEC §53.4.3/§53.4.5/§53.11; positions: let local, cell write, return type, struct/variant field, tape element, union member, file-scope const; gap g-boot-refinement-runtime-checks-s478; needs analyze for assignment sites). Also g-boot-gate-reach-inert-every-context-s486 (LOW, fails closed).
**Coverage plan reference:** `~/.cache/scrml/review/s485-unsupported-breakdown/breakdown.md` — ⚠ its NOT-TWINNED rows "engine-self" (these are §51.3 named machines, not `<E/>` mounts) and "ast-mismatch" (mostly not locator bugs) are mislabelled; S486 measured them.

## 8. Lessons / process notes
- **A merge-queued PR can be CI-red and sit forever.** #2229 failed CI after merging main and I assumed it was queued; a lane found it after polling >1 h. Check `statusCheckRollup` of queued PRs, not just the queue.
- **Semantic collisions between two reviewed PRs** (no textual conflict): #2229 × #2227 (brace-less `for` the bootstrap's own parser rejects; a test's expected code changed). Run the full slice suite after every merge-main.
- **Auto-merge drops silently** (again, #2233). Re-check after every push.
- **PA miss: accepted a lane's premise without verifying** (#2233 r1 "bind:value writes Number()" — false for text inputs). Verify a premise against impl#1's emitter before accepting a rule built on it.
- **PA miss: merged #2232 on LOW-only while it made a fail-open reachable** (inert control still adding novalidate while lower dropped its gate). LOW-only reviews of one half of a two-stage (analyze↔lower) change need the combined check.
- **A text-scan fix gets patched shape by shape** (#2222 r3 → r4 HIGH-A/B). Replace the scan with a fail-closed construction instead (r4/r5).
- **Lanes blocked on a base gate should build on the blocking PR's head and keep a patch** (s486-parse-literals, s486-analyze-folds did; it saved a re-dispatch).
- Lane cap 3 held all session; reviews (read-only) ran alongside.
