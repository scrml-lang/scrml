# scrml — Session 487 (bryan · theRog) — WRAPPED

> S487 ran 2026-12-06 → 12-07. Profile A. At the next wrap, rotate this file to `handOffs/hand-off-487.md`. The S486 hand-off is `handOffs/hand-off-486.md`.
>
> - **⚠ ACCESS ENDS ~2026-12-10.** The repo must be pick-up-able from this file + the delta-log alone after that date.
> - **⚠ WRAP TODO / after 2026-12-10:** remove the TEMPORARY `--no-verify` grants — two allow rules in `~/.claude/settings.json` and the dated line in `~/.claude/CLAUDE.md` (symlink → `scrmlMaster/claude-workflow/claude/CLAUDE.md`).
> - **The weekly API limit cut three lanes mid-work once (S487 night).** They were resumed by SendMessage from their own commits; nothing was lost. Expect it again before 12-10.
> - review-debt probe UNAVAILABLE at wrap (GitHub GraphQL 502); @review markers for every S487 PR written to docs/pr-reviews.md.
> - Rulings, verbatim: `scrml-support/user-voice-scrml.md` §S487. Briefs: `~/.cache/scrml/review/s487-briefs/` (lane, fix, rev briefs + `folded-next.md` = the banked LOW/NIT backlog by lane — READ IT FIRST when cutting a lane). Reviews: `~/.cache/scrml/review/s487-<PR>rev/`. Lane notes: `~/.cache/scrml/review/s487-<lane>/progress.md`. Q verification: `~/.cache/scrml/review/s487-qverify/`. Coverage scope: `~/.cache/scrml/review/s487-coverage-scope/scope.md`.

## 0. Where things stand
- **Policy holds.** Bootstrap only (`compiler/self-host-v2/`). impl#1 frozen except ruled carve-outs; `scrml fix` (`compiler/src/commands/fix-s66.js`) under S480 Track M.
- **Bootstrap conformance: PASS 942 → 957 on main** (#2267 landed: +3 → ~960; #2269 pending: +8). Read the bot-regenerated `docs/bootstrap-conformance.md` for the exact number.
- **S485 speed-ups in force until ~12-10:** `--no-verify` for lane commits; PA diff-check for text-only / revert-to-reviewed rounds; merge on LOW-only findings.
- **Merged S487 (16 + bot regens):** #2243 #2248 #2249 #2250 #2251 #2253 #2254 #2256 #2257 #2259 #2260 #2262 #2263 #2265 #2267 #2268. NB #2256's TITLE still says "envelope open failure → SqlError" — that item was REVERTED in its r1 (500 stands; ruled Q7).

## 1. In flight at wrap
1. **PR #2269 (s487-engine-stack: engine `<onTimeout>` / `<onTransition>` / `effect=` end-to-end, +8 PASS → 965)** — r0 HIGH-1/MED-1 fixed in r1 4303a9754 (incl. a real held-seed runtime bug, `seedWatches`); r1 re-review LOW-only → auto-merge armed at wrap. **If it is not MERGED when you read this, check `gh pr view 2269` CI and re-arm.** Its LOW for the next runtime lane: `Cell.land` (runtime.js ~604) drops a pending, not-held seed (`pending = null`) without `settle()`, so that cell's `seedWatches` entry never starts → engine timers never arm / hooks never fire (repro `~/.cache/scrml/review/s487-2269rev/r1t/rtunit.test.js`; no compiled program reaches it today — 0 hits over 330 runtime cases). INFO: the reset-edge refusal also refuses a hook resetting a different engine with no hooks (over-refusal, INTERIM, note for E-TRANSITION-WRITE-CYCLE).
2. Nothing else in flight. Old open PRs left untouched: #1448, #580.

## 2. Rulings this session (verbatim in user-voice §S487)
- **Q1 named machines** — translator does not learn §51.3 arrow grammar; 6 replay cases migrated, 6 derived-machine get dialect.s66 code-map (no effect until a twin exists), 6 grammar/guard excluded (#2268).
- **Q2 untyped value match** — translator writes `:T` only when every arm is one determined base type; else refuse (#2267).
- **Q3** — house style no `;` after a single-markup branch; both legal (#2268).
- **Q5** — closed-region novalidate: not a gap (#2268); opposite failure filed (shared/top-level cell in a closed region blocks submit forever).
- **Q6** — refinement trap: earlier cell writes stand + are notified; §53.11 (#2268).
- **Q7** — unopenable db in a `!` envelope = 500; §8.9.2 item 1 + §8.7 (#2268).
- **Q8** — `.5 :>` is SPEC-admitted; PA's "keep refusing" withdrawn; BUILD owed (gap g-boot-dot-number-arm-pattern-refused-s487).
- **PA decisions (veto list):** bidi controls escaped in every diagnostic, ZWNJ/ZWJ/combining kept as written (#2263 review); #2260 loop-007-separate reverted to `while` as an impl#1 parser pin (M1).

## 3. OWNER QUESTION (open)
- **Q1(d) RESOLVED (post-wrap):** owner "retire it if unneccessary" → PA checked: it IS necessary — §66 `rule=` has no guarded edge (`.Done => .Todo given @currentUser.isAdmin`, §51.3.5; the §66.13.5 invariant cannot read `@cells`) and no payload binding groups. **KEPT LIVE (INTERIM)**; cite `ruling:user-voice-scrml.md-S487-q1d-named-machine-keep-until-guarded-edge`.
1. **NEW (design): the §66 spelling of a guarded transition edge** (+ payload bindings). Once it exists, the §51.3 arrow body maps mechanically under `scrml fix` and can be retired through §63. PA rec: a `given (…)` guard on the state-child edge, e.g. `<Done rule=(.Todo given (@currentUser.isAdmin))/>`.

## 4. PA misses (lessons)
- **Accepted a lane's "safe shortcut" on an argument that covered only one database** (#2262 admit fast path: answer from last verdict while a check runs). `check()` re-asks every connection, so it served an admitted db the running check had just found a tenant table in → HIGH. Judge a "serve from last verdict" shortcut against EVERY resource the check touches.
- **Brief premises wrong twice** (#2250 "restore the 3 silent files" — they were #2240's intended targets; #2263 "implement ECMAScript `?.` lookahead" — §7.2.2 rule 4 decides `?` by adjacency). Lanes pushed back correctly. Quote the SPEC rule before writing an item.
- **Q rec premises wrong** (Q1 arrow form "retired", Q8 "keep refusing"). Bryan asked for full re-verification before applying — it caught both. Verify an owner Q's premise by execution before surfacing it.
- **Auto-merge drops / DIRTY after a sibling merge** happened 4×; and a retired-forms ratchet failed #2260's gate (counts fell → `--update` lowers). Re-check every queued PR after each merge.

## 5. NEXT QUEUE (coverage first; one lane per compiler file; cap 3)
- **Q8 build** (parse.scrml): read `.5`/`-.5` as number arm patterns.
- **Parse lane** — `folded-next.md` "parse lane" sections: bidi escape everywhere, 3 raw-char messages (#2263 LOW-1), forInitIn ternary NIT, giti-016 (`match` as identifier + regex literal — file gap first).
- **Analyze lane** — `folded-next.md` "analyze lane": acrossTenants E-ERROR-013, nested `<db>` pin, nested-fn settledFns, cache settledFns, E-TYPE-001 garbage cascade after `0x :>`.
- **Translator lane** — #2267 review findings (`folded-next.md`: giti-016 is ALSO E-STRING-METHOD-UNKNOWN from its own `.match` call — needs a dialect.s66 override, not only a bootstrap fix); default/namespace import duplicates; cell vs fn/type/engine name §7.6; bare-tail block arm → `lift` rewrite rule.
- **Refinement runtime checks** (unblocked by Q6): ~11 cases; needs parse+analyze+lower+print (scope lane 2).
- **Gate-reach 3-file fix** (analyze per-form-position + Reach per printed context + lower) — draft in `~/.cache/scrml/review/s487-lower-gates/`.
- **Iterative analyze markup-fault walk** (3000-deep ring) — design in g-boot-compile-stack-budget-s484.
- **typeof/in/instanceof** back half (ast/analyze/core/lower/print) — gap g-boot-expr-typeof-in-operators-s487.
- **Case lane** — `folded-next.md` "case lane" (#2265 LOWs).
