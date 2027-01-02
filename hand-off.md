# scrml — Session 490 (bryan · theRog) — WRAPPED 2026-12-29

> S490 ran 2026-12-20 → 12-29 as one long PA session (machine suspended twice, ~36 h and ~40 h). Profile A. The previous hand-off (S489) is `handOffs/hand-off-489.md`; Peter's S491 (ran beside S490) is `handOffs/hand-off-491.md`. At the next wrap, rotate this file to `handOffs/hand-off-490.md`.
>
> - Rulings + PA-ruled veto list, verbatim: `scrml-support/user-voice-scrml.md` §S490 (and the S491 entries ruled by bryan).
> - Session board (event log): `scrml-support/handOffs/active-sessions/S490-bryan.md`.
> - Carried review residue (LOW/NIT per PR, r6 direction for #2423): **`handOffs/s490-carry.md`** (in-repo copy of `~/.cache/scrml/review/s490-briefs/nits-carry.md`). Older backlog: `handOffs/s487-folded-next.md`.
> - Briefs: `~/.cache/scrml/review/s490-briefs/` (lane `*-full.md`, review `items-s490-*rev*.md`, `startup.tpl`, `common-rules.md`). Lane/review artifacts: `~/.cache/scrml/review/s490-*/`.
> - Delta-log through [4406]: `handOffs/delta-log.md`.

## ⏭ NEXT-SESSION PICKUP
- **bryan:** (1) S239 review of **#2447 r5** (head 3c8136c36) — needs the owner's answer to §3 Q1 first or in parallel; (2) **#2423 r6** per the class direction in `handOffs/s490-carry.md` (or narrow the PR); (3) §5 queue.
- **peter:** S494 WRAPPED 2026-12-31, **RE-WRAPPED 2027-01-01** (AdiPDesk) — pickup is **`handOffs/hand-off-494.md`**, and **§7 of that file is the latest state; §§0–5 are older than it and its PICKUP block was rewritten, not appended to.** Landed since the original wrap: #2484 `d2129c039`, #2487 `017c8d333`, #2489 `51fdc3e3e`, #2491 `47907688e` (#2437 rebuilt as the `is not` OPERAND-EXTENT fix, then closed as superseded), **#2493 `f8e72ad22`** (the map/set SURFACE now lowers in the text path through ONE generator shared with the structured emitter — `.size` had been completing with a plausible WRONG answer, not throwing). #2483 closed (it carried a bot-owned `docs/generated/` regen, which the pre-push gate reads green and CI's `checks` tier refuses). **Top item:** `g-impl1-map-method-on-non-ident-receiver-raw-both-paths-s495` (HIGH) — a map/set method on a NON-IDENT receiver is raw on **both** paths, so it is not a text-path bug and needs no ruling; it is **what now blocks §42.2.4**, whose unblock by #2493 is only PARTIAL. Waiting on bryan: the §47.13 static-asset floor, §42.2.4 on a bracket operand, `is` precedence vs `typeof`/arithmetic, and the #2436 MED (`compiler/src/imported-engines.ts:134` deletes the engine entry by NAME over the post-expansion tree — reproduced with a control and a negative control; all three fix directions move the language surface, so it is a ruling not a build). Review debt re-measured **9**: 8 his, #2493 ours. ⚠ The lane named itself **S495** (branch + six gap ids) while the session is S494 — both numbers are in landed artifacts, deliberately not renamed; grep either.

## 0. Where things stand
- **Policy holds.** Bootstrap only (`compiler/self-host-v2/`). impl#1 frozen except ruled carve-outs; `scrml fix --s66` (`compiler/src/commands/fix-s66.js`) under S480 Track M. No `--no-verify`. S239 adversarial review on every compiler-source round; SPEC/docs-only PRs merge on green CI.
- **Bootstrap conformance (main after #2453):** about PASS 1078 · FAIL 50 · UNSUPPORTED 488 · CRASH 0 (lane-measured after merging main; #2453 added 40 cases). Exact: bot-regenerated `docs/bootstrap-conformance.md`.
- **Merged S490 (21 PRs):**
  - Reviews carried in from S489: #2393 (parse-i, `new` in `^{}`), #2368 (fix-s66 fu3 r6, impl#1 AST arm binders), #2399 (analyze-m, #2394 LOWs).
  - SPEC/docs: #2398 (S489 Q rulings 1–5), #2402 (§18 strike `~`), #2404 (scrml:reply design), #2407 (response-form findings → known-gaps), #2409 (adopter issues #2333–#2336 triage), #2414 (UNSUPPORTED-by-feature measure + ranked lanes), #2416 (SPEC scrml:reply, sliding sessions, logic-string escapes), #2419 (session expiry, malformed escapes), #2444 (addHeaders, redirect origin, reply replay, handle() respell, §6.7.4 known set), #2453 (nine rulings: handle() params, self-pass, §66.15 siblings ×29, line terminators, fix-s66 `^{}` closure, slice shapes, self-write payload, type-only engine import, Bun ≥1.4.3).
  - Bootstrap: #2401 / #2406 (parse-j/k, `new` follow-ups), #2413 (analyze-n objCut / inertEscape), #2418 (corpus param types, §7.5), #2422 (Promise reserved, `arguments`, `log()`), #2446 (§6.7.4 rule 4 known set of a function-typed parameter), #2450 (`asIs` as a written local type — allow-list of six uses).
  - fix-s66: #2411 (fu4 — split arrows, product arms, front-end-error backstop).

## 1. In flight at wrap (none armed)
- **#2447** (s490-fix-s66-grants — `scrml fix --s66` gives a written legacy sequence cell its least §66.12 grants) — r5 pushed @ **3c8136c36**, CI to confirm. r0–r4 S239 each FIX-ROUND, every one a new door of one class (trusting that a name means its host binding). r5 closes the class by allow-list over the JS impl#1 emits (`hostRebindSiteJs`: every write rooted at a declared binding; no non-literal computed key on an undeclared root; a host name's value never enters program values; no code-from-text), any call = possible in-place write, scalar trust only for primitives by construction, zero-error compile required. Measured: 0 new writes vs r4 and base on every sweep; conformance PASS 1045→1038 vs base (all → NOT-TWINNED); corpus 54 newly refused (33 already refused by the CLI gate). **Owed: owner Q1 (§3), then a fresh S239 r5 review** (brief pattern `items-s490-2447rev-r4.md`; lane artifacts `~/.cache/scrml/review/s490-fix-s66-grants-r5/`).
- **#2423** (s490-parse-hygiene — refused construct consumed whole; `function*` refused once; `<md>` body; keptStmt) — r5 @ 0a5bdec59, CI green, S239 r5 **FIX-ROUND**: three whole-PR MEDs on well-formed input, all pre-existing in r4 (multi-line head cut at line 1; same-line code after the refused body swallowed; param-default lambda brace cut). Six rounds of the same class. **Direction in `handOffs/s490-carry.md`:** the refused generator's extent = the ordinary function-declaration parser's extent, else narrow the PR to the parts that hold.
- Peter's drafts #2425 #2436 #2437 #2441 — his lane. Old: #1448, #580.

## 2. Rulings this session (verbatim in user-voice §S490)
- S489 §3 Qs "all per your rec"; scrml:reply A1–A8, sliding sessions B1–B3, logic-string escapes C1 ("all your recs"); #2416 items ("your recs. go"); #2419 OQ-A–D + session residue ("your recs"); §6.7.4 known set ("your rec").
- **"allow handle() params with type annotations"** → `-S490-handle-params-annotated`.
- **"your recs on the rest"** → `-S490-fn-param-recursive-self-pass`, `-component-migration-siblings`, `-line-terminators`, `-fix-s66-meta-closure`, `-slice-shapes`.
- **"your recs on peter's too"** → `-S491-self-write-new-payload`, `-S491-engine-type-only-import`, `-S491-bun-floor`.
- **PA-RULED (veto list):** `-S490-asis-typed-sink-refused` (INTERIM) amended to `-S490-asis-allowed-uses-only` (allow-list of six uses); `-S490-gen-refusal-extent-own-braces`; log-arg-server-call-refused; arguments-reexport.
- "we should wrap this session once appropriate" → this wrap.

## 3. OWNER QUESTIONS (open, each with a PA rec)
1. **#2447 r5 decision 1 — the PR's headline shape is now refused.** `@items = load()` into a struct tape is refused wherever the program makes any call (F1: any call may write in place), and `load()` is itself a call. Cost: 17 conformance moves (4 PASS twins), 19 corpus files. **Rec:** a call of a *server-placed* function returns a fresh value (decoded off the wire, no other holder) — exempt it from F1. Sound because r5's class rule already guarantees the name is the program's own function. PERMANENT answer later: value-flow over the compiled JS.
2. **#2447 r5 decision 2 — F4 (zero-error compile) costs the twin generator** 13 PASS twins vs r4 (7 vs base) on error-expecting conformance cases that hold a tape. **Rec:** keep F4 (as directed); no carve-out.
3. **#2453 ruling-7 reading:** an unequal-payload self-write (`Busy(3)` → `Busy(4)`) is judged by `rule=` (commits only where the state lists its own variant; else E-ENGINE-INVALID-TRANSITION), vs always permitted. **Rec:** keep the lane's reading (same as any transition; author keeps control). Pin a case either way.
4. **§51.0.F.1 ⚑ OPEN (from #2453):** once `.X → .X` is a real transition, what do history capture, timer re-arm, the idle-watchdog reset, and a self-target `<onTransition>` do? **Rec:** treat it exactly as a transition between distinct variants (capture, re-arm, reset, fire) — no special case.
5. **#2453 deferral:** `raw-content/component-prop-displays-as-text` — in §66 the prop sits in a raw `<pre>` where §4.17 makes `${t}` literal, but impl#1's legacy expansion substitutes it. **Rec:** §4.17 wins (literal); the legacy case documents legacy behaviour only.

## 4. PA misses (lessons)
- **CI not checked per round:** #2423's required `gate` was red r0–r4 (a claim-gate pin) until the r4 reviewer read it. Now in memory: `gh pr checks N` at every hand-back; briefs require green CI before hand-back.
- **Took a lane's trade as a default** (#2423 r3 D1 head-line cut) that hid every later error on ordinary code → ruled `-gen-refusal-extent-own-braces` after r4.
- **Whack-a-mole again** on #2447 (5 rounds) and #2423 (6 rounds), despite the S489 lesson. Redirect to the class (allow-list / proven path) after the *second* sibling finding, not the fourth. #2450 did this at r3 and went CLEAN.
- Recommended an impl#1 security carve-out without checking S471; a rec not checked against §21.3.3 rule 10 (#2398 item 6).
- `git add -A` in a PA sync worktree committed the `node_modules` symlink (CI all-red) — stage named paths (memory updated).
- A merge-queue watcher treated "auto-merge cleared on enqueue" as a drop — watch `mergeQueueEntry` instead.

## 5. NEXT QUEUE (one lane per compiler file; cap 3)
- **Finish in flight first:** #2447 r5 → owner Q1 → S239; #2423 r6 (class direction) → S239.
- **CI:** `slices (2/3)` runs 14–20 min against a 25-min job limit; it timed out twice this session (#2450, #2453). Split slices into 4 legs.
- **Bootstrap analyze** (after nothing — #2450 is in): Request/Response in `handle()`; self-pass in knownSets; slice-shape classifier (§66.12.6 r4); foreign-value asIs gap (g-boot-foreign-value-asis-default-s490); #2423 D2 lift double report; #2450 r3 LOWs; #2422/#2446 carried pins (`handOffs/s490-carry.md`).
- **parse/lex** (after #2423): U+2028/2029 line terminators (g-boot-line-terminators-u2028-s490).
- **fix-s66 translator** (after #2447): O35 classifyInit literal; S485 struct synthesis; `;` insertion for the s437 cases; `<theme>` bodies (3 parked §66.15 siblings in `~/.cache/scrml/review/s490-spec-rulings2/park/`); #2411 r2 LOWs.
- **Conformance:** §66.15 sibling checks unbuilt on the bootstrap (g-boot-s66-sibling-checks-unbuilt-s490).
- Later: asIs Core-type lane (param/field/cell); element:md; refinement checks; element:api; cost lane (cubic call-chain cost, #2446 INFO).
