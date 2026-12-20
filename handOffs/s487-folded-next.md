# folded LOW/NIT items for next lanes (S487)

## OPEN items by compiler file (audited 2026-12-08, origin/main 6977b6fc9)

Audit key: [LANDED ref] done on main; [IN-FLIGHT #N] covered by an open PR (#2290, #2293, #2294, #2295); [OPEN] still to do (an "audit:" sub-line cites the current code); [OBSOLETE ref] superseded. Counts: 69 LANDED, 5 IN-FLIGHT, 18 OPEN, 3 OBSOLETE (95 bullets). Note: #2294 (runtime.js seed) and #2295 (db tests only) cover no folded item directly; #2295 only pins two items that are already LANDED.

- parse.scrml: notStmtIsCode numLike branch "possibly dead" (parse.scrml ~17342) - prove dead or drop the note [bullet: deferred BigInt/numLike]
- analyze.scrml: 3000-deep ring overflows in mkElemAt (analyze.scrml:33730; gap g-boot-compile-stack-budget-s484)
- analyze.scrml: blockDiverges does not see an exhaustive statement match whose arms all return (gap g-boot-blockdiverges-exhaustive-match-return-s487)
- analyze.scrml: block-local / for-binder const beside a cell compiles in the bootstrap, no E-NAME-COLLIDES-STATE (gap g-bootstrap-local-shadows-state-accepted-s469)
- lower / print / runtime.js / server-runtime.js: nothing OPEN (every db/runtime item is LANDED)
- fix-s66.js: wider S486 over-refusal lift for §66 openers that read nothing (fix-s66.js:1681 INTERIM)
- fix-s66.js: s66ReadsNothing still counts a non-imported `type T:enum` (#2293 NIT-2 residue)
- fix-s66.js: shapes rewritten in every mode with no blocker (arrow/handler `const v`, `catch (v)`, switch-case, block `lin [v]`, keyword-less C-for binders); #2293 r3 only documents them
- SPEC.md: BigInt literal row in §7.2.1 (S440 "rejected until designed"; still INTERIM in lex.scrml:542)
- SPEC.md: §34 counted-for-head `in` -> E-PARSE-FOR-HEAD row (reverted at 92672eb4e; SPEC.md:32968 lacks it)
- SPEC.md: owner call, does engine-machine count as "verified-landed" for §63.4 while its refusals stand
- SPEC.md: file-scope `const v` beside a cell: §7.6 E-SCOPE-010 vs bootstrap E-NAME-COLLIDES-STATE, decide which code wins
- SPEC.md: §6.1.3 decision whether a function parameter / nested function named like a cell is E-NAME-COLLIDES-STATE (then fix-s66.js collection site)
- known-gaps.md: nothing OPEN (every gap-filing item is LANDED)
- tests-only: no test probes auxSources same-name cells (fix-s66)
- tests-only: #2289 R6 test pins the value-arm reading of a one-statement arm match; change only if #2277 LOW-2 is revisited
- conformance cases: protect/element-alias-write-e006 renames its fn-local `const items` (expects only E-PROTECT-006; impl#1 also raises E-NAME-COLLIDES-STATE)
- MULTI-FILE (not one compiler file): guard-chain parser marker replacing span-based guardMatchIf (parse+ast+analyze; two bullets); g-boot-gate-reach-inert-every-context-s486 (analyze + lower); typeof/in/instanceof (ast + analyze + core + lower + print; parse already reads and refuses them)

---

## parse lane (from #2250 review s487-2250rev)
- [LANDED 0e106d4be] LOW-1: readerLost depth counted from reported token; a `;` inside a `(`/`[` opened BEFORE the report ends the window (g(1 +; 2px); const v=[1,2; 3px]) → double report same column. Fix: seed depth with open brackets at the report, or end only at bracket-depth-0 `;`.
- [LANDED 681bbe574, d7d97843d] NIT-1: missing test: `;` inside a bracket opened after the report, then a literal, no report between.
- [LANDED fe590a84d] NIT-2: invisible chars named only in literal message; other messages print raw (E-PARSE-EXPR "found `<U+200B>`", tag messages).
- [LANDED fe590a84d] codePointLabel(NaN) loops forever (unreachable today) — guard.
- [OPEN] deferred: BigInt needs SPEC §7.2.1 row + code (S440 ruled rejected until designed); notStmtIsCode numLike branch possibly dead.
  - audit: BigInt SPEC §7.2.1 row still absent (S440 rejection stays INTERIM in lex.scrml:542); notStmtIsCode numLike branch is live code at parse.scrml:17342 area, dead-ness unproven
- [OPEN] guard-chain parser marker (IfForm variant) to replace #2249's span-based guardMatchIf (needs parse+ast+analyze).
  - audit: guardMatchIf still span-based (analyze.scrml:25615); no parser marker; needs parse+ast+analyze
- [LANDED 76ba0c74d, de8947d38 (typeof/in/instanceof read + refused by name; .5 built; typing is the multi-file item below)] bootstrap lacks typeof / in / instanceof (g-boot-expr-typeof-in-operators-s487); `.5`.
## translator lane (from #2248 review s487-2248rev)
- [LANDED 0c4115037] reword "byte for byte" comment (impl#1 collapses newline runs in arm literals)
- [LANDED 0c4115037] pin mutant M1 (%→%25 injectivity: "a%20;b" vs "a b") and M3 (NIT-1 typeAnnotation fallback)
- [LANDED 7a925ab2d] 6 conformance sources not idempotent under fixS66 (conf-idem-*.txt in s487-2248rev; e.g. reactive/decl-rhs-interp-wrapped-pos); add conformance/cases to the idempotence set
- [LANDED 970dca290, d9d6eb1dc] reset-on translator rule (design in s487-fix-translator/reset-on.md); `page`→`pageNo` in 6 cases
## db/runtime lane (from #2251 r1 review s487-2251rev/review-r1.md)
- [LANDED ad8767aaa (pin strengthened in #2295, in flight)] LOW-r1-1: 0-byte / half-seeded referenced file passes the tenant check and latches; later tables never inspected. Fix: keep awaitingSeed while the file holds no tables (mirror §8.1.1 owned-empty = absent). Else gap sentence.
- [LANDED 01763e4d4] LOW-r1-2: moved build with a referencing handle refuses whole server; §47.14 says fail "on first use". Fail-closed; note in gap or fix.
- [LANDED 8f49f3066 (g-health-body-shape-unspecified-s487)] NIT: health body shape differs from impl#1 ({status,reason}) — record divergence.
- [LANDED 88b69dc96] W-DB-PATH-RESOLVES-ELSEWHERE: driver scan in scripts/scrml-boot.ts beside tenantScan (Db.target/Db.file from analyze).
- [OBSOLETE owner ruling Q7 (SPEC §8.9.2); gap g-boot-envelope-setup-failure-not-failable-s487 status=resolved by s487-rulings-apply] g-boot-envelope-setup-failure-not-failable-s487 (LOW): route envelope setup failures to the !{} handler as .ConnectionLost (§8.7).
## analyze lane (from #2249 r1 review s487-2249rev/review-r1.md)
- [LANDED 4ef6a49e9] NIT-A: pin `outer` through nested statement arms — add r1/m/nested_stmt_arms.scrml as a test (mutant armLift→LiftInArm(0) survives).
- [LANDED 80177d95a] NIT-B: "value arm between" message fires when a block lambda sits between lift and loop (r1/o/d_lambda_between) — lambdas don't reset lift context (pre-existing).
- [LANDED 9656bb883] LOW residual: two all-void match returns / recursive return g(…) get E-TYPE-001 where §18.3 is silent.
- [LANDED 4243bfc1a] #2249 NIT-1: guard vs non-guard twins disagree when the statement match LEAVES (bareTail §18.5 reading).
- [OPEN] guardMatchIf by span → parser marker (needs parse+ast+analyze).
  - audit: see parse bullet: guardMatchIf by span still at analyze.scrml:25615
- [OPEN] mkElemAt skips <db> children; analyze mkElemAt overflows at 3000-deep ring.
  - audit: overflow half only: 3000-deep ring still overflows in analyze mkElemAt (analyze.scrml:33730; gap g-boot-compile-stack-budget-s484 open); the <db>-children half LANDED a44039640
- [OPEN] g-boot-gate-reach-inert-every-context-s486 3-file fix (analyze per-form-position + Reach per printed context + lower walk; draft in ~/.cache/scrml/review/s487-lower-gates/).
  - audit: gap g-boot-gate-reach-inert-every-context-s486 status=open in known-gaps.md; 3-file fix not landed
- [OPEN] typeof/in/instanceof typing if parse lane leaves it refused.
  - audit: parse refuses typeof/in/instanceof by name; ast has no node (gap g-boot-expr-typeof-in-operators-s487 status=narrowed); typing not started
- [LANDED 0e1d81ebd] #2253 NIT-2: retitle resolved gap g-boot-lower-gate-walk-stack-depth-s484 heading (3000-deep now overflows in analyze mkElemAt)
## from #2260 (case-migrate)
- [LANDED c3cd7a97e] analyze: `?{…}.acrossTenants().get()` not treated as a `?{}` query → E-ERROR-013 ("handler on expression that cannot fail") on a shape it also refuses as UNSUPPORTED (tenant/substrate-across-read-pos, tenant/program-statement-not-admitted-neg). File gap + fix in analyze lane.
- [LANDED 988b4f131, 50dc69a2a] w-assign-001-severity-pos: §34 struck W-ASSIGN-001 (S473 D10 → E-ASSIGN-POSITION, Error) but §50.8.1 still says Warning — stale SPEC text (newest ruling wins). Fix §50.8.1 + re-pin the case as E-ASSIGN-POSITION with impl#1 xfail + carried gap.
- [LANDED fabc875c3, 28effff7b] loop-007-while-as-expr-neg (pins retired `~` accumulator §49.6.1) and loop-007-while-as-expr-pos (bound while that lifts = now legal value form §49.6): re-pin to current SPEC (not delete).
- [LANDED 4e7afca97, dbd382b6c] client-server-call family: `onclick=${ setup() }` unhandled client→server call (§19.9.10) is the real E-ERROR-002 source in tenant cases; fix rule doesn't rewrite `${…}` handler form. Case lane.
- [LANDED 611fe8f6a (case now twinned: docs/bootstrap-conformance.md:263 'twin · parse-reject')] loop-007-separate-while-after-decl-neg now NOT-TWINNED on untyped int cell `<n> = 0` (S486 int/number from-uses rule).
## parse lane (from #2259 review s487-2259rev/review.md) — FIRST
- [LANDED c3cf4bd52] LOW-1 (regression): shownDiags escapes legitimate text in fix-it suggestions — Persian ZWNJ (U+200C) word in E-UNQUOTED-DISPLAY-TEXT suggestion becomes `\u{200C}` (markup text doesn't read escapes → pasted fix renders literally); decomposed é (U+0301) too. Escape only found-token quotes / lone invisible chars; never a quoted rewrite.
- [LANDED 185c4ec2f, 592e45040] NIT: `a?.5:1` refused (lexer takes `?.`; ECMAScript: `?.` + digit is ternary) — pre-existing; gap.
- [LANDED 164e8698d, 4aaa98b0d] NIT: `for (let i = "a" in {}; i;)` refusal message says "valid JavaScript" but it's a SyntaxError — wording.
- [LANDED 7657414ef] NIT: `- 5 :>` reports "found ``" empty quote; `.5x :>` / `0x :>` add a garbage E-TYPE-001 cascade (analyze side).
## db lane (from #2256 r2 review s487-2256rev/review-r2.md) — FIRST
- [LANDED 5b1f43ec8 (moved-build branch pinned in #2295, in flight)] LOW-r2-1 (latent fail-open, HIGH if a host reuses a host object across server() after a use): `adopt` keeps an already-open cached connection — referencing conn opens a tenant file and caches → file deleted → rt.server() marks awaiting seed → clean seed → health 200, serves ["inv"] from the never-inspected old connection. Fix: close/drop the cached connection when marking missing, or adopt replaces it. Not reachable from emitted createServer (print-server.scrml:17-21) or dev host (scrml-boot.ts:1485 fresh host per load).
- [LANDED 245bded2f] NIT: closing a non-adopted real connection may checkpoint a non-empty -wal (unverified).
- [LANDED 18bc03121] event-loop residual: 5 s busy wait blocks the loop (same as main) — async retry with short busy timeout if wanted.
- [LANDED 7837b5af6] tenantScan opens the program db {readonly:true} → can create -wal/-shm (pre-existing).
## analyze lane (from #2257 review s487-2257rev/review.md)
- [LANDED 0092e2045] LOW-1: pin nested `<db>` at a template root (`<template><db><db><tr><td>x</td></tr></db><td>y</td></db></template>` → E-HTML-PARSER-REPAIR); one-level-flatten mutant survives.
- [LANDED fc2d14c67] LOW-2: a NESTED function's call skips settledFns (inner recursive fn → E-TYPE-001 vs INTERIM at top level).
- [LANDED fc2d14c67] NIT-1: cache settledFns in Globals (≈1.1 s per call site on 1,000-fn chains).
- [LANDED d503f4beb] NIT-2: bootstrap self-compile misreads named binder `.LiftTo(lam: m)` → E-TYPE-001 at liftLam (analyze.scrml's own corpus entry).
- [LANDED 4e48ce187] NIT-3: lambda message wins over value-arm when both intervene.
## translator lane (from #2254 r2 review s487-2254rev/review-r2.md)
- [LANDED 401e61dc7] NIT-R2: duplicated file-scope name (§7.6 SPEC.md:9806, E-SCOPE-010): emit one blocker per duplicated name citing §7.6/E-SCOPE-010 ("rename one") and leave both decls untouched (no half-legacy/half-§66 pair).
- [OPEN] wider S486 over-refusal lift for §66 openers that read nothing (own lane, full conformance run).
  - audit: fix-s66.js:1681 'INTERIM: any OTHER §66 declaration keeps S486's over-refusal' still stands
- [LANDED 365be0d24, 3fb2d5be1; cell now named in the reason by #2293 (in flight)] safety-net hole: `<x server>\n: T = …` and `<x server>/* c */: T = …` surface no decl in impl#1; fixS66 reports nothing — make the safety net report them.
- [OPEN] cross-file (auxSources) same-name cells never probed.
  - audit: no test probes auxSources same-name cells (fix-s66.js:3897 says per-file names, so likely a pin only)
- [LANDED df11e3e9c (fast path reverted)] PA MISS S487: accepted #2262's admit fast path on reasoning that only covered the awaiting-seed db; check() also re-asks admitted dbs → HIGH (tenant row served). Lesson: an 'answer from last verdict while a check runs' shortcut must be judged against EVERY database the check touches, not the one that triggered it.
## parse lane (from #2263 review s487-2263rev/review.md)
- [LANDED c8bf6a037] LOW-1: three messages print the offending char raw (base escaped): E-PARSE-001 malformed display-text escape (parse.scrml:12810,:12850 malformedEscMsg), E-SYNTAX-011 match guard (:1683 cur(adv(t)).text), E-CSS-SYNTAX via parseCssNode (:10788,:14569) → shownFound + ZWSP tests.
- [LANDED 337311453 (narrowed b10d8d56b; residual gaps g-boot-bidi-escape-outside-diag-s487, g-boot-css-bidi-in-property-name-s487)] PA DECISION: escape bidi controls (U+202A–202E, U+2066–2069) in EVERY message incl. author-text quotes (E-ATTR-UNQUOTED-OPERATOR value, default-import path, invariant text, display-text fix-its); keep ZWNJ/ZWJ/combining as written (Trojan-Source message reordering).
- [LANDED 4aaa98b0d] NIT-1: forInitIn rewords `for (let i = @o > 0 ? "a" in {} : false; i;)` (valid JS: ternary middle is [+In]).
- [LANDED f0a66d767] NIT-2: "found nothing (the text ends here)" printed mid-file for an empty arm body (`- 0x :>`) — say "the arm ends here".
- [OPEN] SPEC §34: counted-for-head `in` → E-PARSE-FOR-HEAD (permanent JS syntax error) needs a §34 row edit.
  - audit: §34 has no counted-head `in` row (E-PARSE-FOR-HEAD row at SPEC.md:32968 lacks it); 92672eb4e reverted it, head `in` is INTERIM E-BOOTSTRAP-UNSUPPORTED
## case lane (from #2265 review s487-2265rev/review.md)
- [LANDED f791bdddf] L1: loop-007-while-as-expr-neg + PR text call the back edge a "PA reading" — cite §32.6 directly ("In a sequential `lift` loop, `~` is reinitialized on every iteration" + lin obligation) — DECIDED by SPEC.
- [LANDED 1013aa3ad] L2: nested-helper `:> false` arm makes a failed call indistinguishable from server-false on a §19.9.10 compiler — use an arm value the case can't expect.
- [LANDED 99024f5e4] L3: w-assign bootstrap PASS weak — add a clean companion `if ((x = 5))` case (XFAIL on bootstrap under g-boot-assign-as-expression-unbuilt-s473).
- [LANDED f791bdddf] L4: loop-007-while-as-expr-pos xfail also carries E-SCOPE-001 (impl#1 can't parse `let <n:int=0/>`) — add the sentence in known-gaps.
- [LANDED 988b4f131, f791bdddf] Nit: §50.8.1 heading still "W-ASSIGN-001 — …".
- [LANDED f1fd88031 (gap filed; the build is #2290, in flight)] giti-016: bootstrap rejects  as an identifier (§18.2 contextual keyword) and a regex literal (SPEC-legal) — file gap; now a FAIL after #2267 twins it.
- [LANDED f1fd88031 (duplicate of the line above)] (corrected line) giti-016: bootstrap rejects `match` used as an identifier (§18.2 contextual keyword) and a regex literal — both SPEC-legal; file gap. Now a FAIL after #2267 twins it.
## translator lane (from #2267 review s487-2267rev/review.md)
- [LANDED cc6e84036] LOW-1: giti-016 FAIL is NOT purely a bootstrap gap — its source uses `.match` (string method not in Appendix D.1 table → E-STRING-METHOD-UNKNOWN, SPEC-required). Add dialect.s66 override or rewrite the case's regex path; name both causes. (Correct the hand-off/PR "two SPEC-legal forms" claim.)
- [LANDED 95c8963dd] NIT-1: duplicate-name check counts imports but not same-file const/function/type with a cell's name (§7.6) — cell rewritten with no blocker, bootstrap then E-SCOPE-010.
- [LANDED c59976562] NIT-2: reads-nothing enum-name detection by regex over raw text (comments/strings/non-imported files count) — T.X on a const object passes (not exploitable now; use-walk still refuses).
- [LANDED 95ff972e2] NIT-3: match-arm comment refusal unreachable (impl#1 strips comments from rawArms); PR body wrongly lists them refused.

## analyze lane (from #2277 review s487-2277rev/review.md — CLEAN, LOW-only, merged)
- [LANDED fa3920243] LOW-1: arity fix untested at handler `!{ .Bad(a, b) :> … }` and markup `<match>` sites (mutants M09/M10 survive; p/ar/01,04,14); also M14 — test a trap site / broadcast() inside a nested fn body (pre-existing line).
- [LANDED fa3920243] LOW-2: `!{}` twin of #2249 NIT-1 inconsistent — bareTail treats a trailing no-value `match` in a `!{}` value arm as the arm's value (p/tw/01-h-allleave misstated refusal, p/tw/03-h-void E-TYPE-001 on inner match) vs match twin p/tw/04; route to the same no-value report + add a `!{}` twin test.
- [LANDED fa3920243] NIT-1: `?{…}.acrossTenants().get()?` still E-ERROR-004 beside the by-name refusal (p/nit/01) — apply the sqlChainWords skip at the `?` check.
- [LANDED fa3920243] NIT-2: pin `(?{…}).get() !{…}` keeps the generic refusal (M02; p/nit/03).
- [LANDED fa3920243] NIT-3: noValueMatch comment ("arms that write don't yield") wrong for expression arms (p/tw/09,10).
- [LANDED fa3920243] NIT-4: settledOf comment cost ~1 s → measured ~2.9 s.
- [OBSOLETE INFO only: §8.1.2 chain is all/get/run/acrossTenants/nobatch (analyze.scrml:26814); .prepare is correctly refused] INFO: `.prepare` not in sqlChainWords (still refused).

## follow-ups from #2280 (s487-fix-translator4) — after its review
- [LANDED 78ab12c2b] SPEC §66.21 `<engine>` row: fix rule `engine-machine` now EXISTS (partial; list its refusals) — drop "OWED, not written"; step (3) "unparenthesized guard gains parens" contradicts impl#1 (it silently drops such a guard) → rule refuses; amend step (3) text.
- [IN-FLIGHT #2293] cli.js / fix.js help text: `--s66` rule list still says rhs-decl / const-cell / engine-simple — add engine-machine (fix-s66 carve-out lane).
- [LANDED 424117f90] 8 conformance cases server-db/*hoisted-loop*-rt: cell + function share a file-scope name (§7.6 E-SCOPE-010 in §66) → rename in case sources so they twin again (case lane).
- [OPEN] Owner call (surface): does engine-machine count as "verified-landed" for §63.4 while its refusals stand? Nothing scheduled.
  - audit: owner call, nothing scheduled; no SPEC/PA ruling found

## analyze lane (from #2281 r2) — guard follow-up
- [LANDED 2a265a85e] A guard that WAITS (server call) is still guardWaitPass's E-BOOTSTRAP-UNSUPPORTED INTERIM; consistent permanent code is §13.7 E-VALUE-SERVER-CALL — add guards to `valuePositions`, retire guardWaitPass, check placement (positionRefs). PA rec yes.
- [IN-FLIGHT #2290 (item 2)] g-boot-channel-in-component-body-dropped-s487 (MED, open): `<channel>` in a component body silently dropped.
- [LANDED 3095c968d] (#2281 r2 review INFO D1) a guard reading a derived cell whose formula calls host code (`<hb:bool=(clickB())/>`, `given (@hb)`) compiles; safe only because derived values are eager+cached — add a residue note; if derived becomes lazy this is a guard re-entry path. D4/D5: S483 host check inconsistency (fn reading that derived refused, direct read admitted) — shared with renders, errs to refuse.

## from #2289 (analyze-next3)
- [LANDED d76b5557d] SPEC: §51.0.F.2 status box (~SPEC.md:43011) still lists "a guard that waits (a server call)" among INTERIM refusals — strike; now E-VALUE-SERVER-CALL (§13.7).
- [OPEN] analyze LOW: blockDiverges doesn't treat an exhaustive statement `match` whose arms all `return` as leaving → value arm ending in one falsely refused (E-TYPE-001 / E-ERROR-012). SPEC-legal; fail-closed over-refusal. File gap / fold.
  - audit: gap g-boot-blockdiverges-exhaustive-match-return-s487 filed e37b7c7cd; blockDiverges code unchanged (analyze.scrml ~27609)

## from #2290 (parse-next2)
- [LANDED e37b7c7cd] impl#1 (frozen) bug: when compiling the bootstrap, impl#1 rewrites `match x { … }` INSIDE A STRING LITERAL in parse.scrml to `__scrml_match__(x, …` — file gap g-impl1-match-rewrite-in-string-s487 (bootstrap worked around by rewording messages + a test).
- [IN-FLIGHT #2290] p18-zero (zero-arm `match v { }`) newly refused — SPEC §18.2 arm-list requires ≥1 arm; PA: keep (SPEC-decided).
- [LANDED 103a3a3fa (SPEC §18.2 flag OPEN filed; ruling pending, bootstrap INTERIM)] SPEC question (from #2290 review M1): §18.2 "reserved ONLY where it opens a match-expression … Everywhere else `match` SHALL be a legal identifier" — clarify that a unary operator after `match` (`match -x {…}`, `match !b {…}`) opens a match (impl#1 MATCH_IDENTIFIER_TELL_TOKENS excludes unary - + ! ~). Bootstrap keeps keyword reading INTERIM (pa-ruled:S487-match-unary-subject).
- [OPEN] (#2289 r1) R6 test pins a questionable reading: a one-statement arm `{ match k {…}; }` reads the inner match as the arm's VALUE (§17.6.10), so its arms get the E-BOOTSTRAP-UNSUPPORTED "match whose value is used" wording #2277 LOW-2 called misstated. If revisited, change that test with it.
  - audit: R6 test in analyze-next3 tests still pins the value-arm reading; only if revisited
- [LANDED 3b2730263] (#2289 r1) pre-existing mismatch: interpolation calling a `!` server fn whose enum declares its own Transport gets no E-ERROR-016 (a guard keeps it). Refused either way. In residue item 3.

## from #2293 (fix-translator5)
- [IN-FLIGHT #2293] LOW: block-scoped `${ if (c) { const v = 1 } }` beside cell `v` refused citing §7.6 E-SCOPE-010; right code is §6.1.3 E-NAME-COLLIDES-STATE (S473 D14). Fix the cited code.
- [IN-FLIGHT #2293] §31 test pins function-local `const v` letting cell `v` be rewritten — §6.1.3/D14 make that an error; lane rec: refuse by name (check impl#1 behaviour first).
- [OPEN] NIT-2 residue: `type T:enum` in a non-imported project file still counts (use-walk refuses).
  - audit: #2293 says 'still open (not changed here)'; fix-s66.js s66ReadsNothing still counts non-imported `type T:enum`
- [OBSOLETE process lesson, no code; applied by this audit] PA MISS: translator5 brief items 2–5 were already landed (#2267/#2280) — check `git log -S` on each backlog item before writing a brief.
- [OPEN] (#2293 review LOW-2, bootstrap analyze gap) a block-local `${ if (true) { const v = 1; } }` or `for (const v of …)` beside a cell `v` COMPILES in the bootstrap (only W-UNUSED-BINDING); §6.1.3 / S473 D14 say E-NAME-COLLIDES-STATE. Repro ~/.cache/scrml/review/s487-2293rev/boot/{ifblock-semi,forloop}-out.scrml. File gap + analyze lane.
  - audit: gap g-bootstrap-local-shadows-state-accepted-s469 status=open; bootstrap has no E-NAME-COLLIDES-STATE emitter for block locals
- [OPEN] (#2293 review LOW-2) file-scope `const v = 1;` beside a cell: bootstrap says E-NAME-COLLIDES-STATE, §7.6 says E-SCOPE-010 — SPEC-vs-bootstrap code mismatch (pre-existing). Decide which code wins; SPEC lane or analyze lane.
  - audit: SPEC §7.6 E-SCOPE-010 vs bootstrap E-NAME-COLLIDES-STATE, undecided
- [LANDED 5b1f43ec8 (adopt) and ad8767aaa (awaitingSeed); pins in #2295 (in flight)] (#2294) db LOWs LOW-r2-1 (adopt keeps cached conn) + LOW-r1-1 (awaitingSeed on 0-byte file) live in slice-m1/runtime/server-runtime.js — db lane.
- [OPEN] (#2293 r2) a function parameter `function f(v)` or a function nested in a function named like a cell is rewritten with no blocker in every mode (impl#1 compiles both). Decide per §6.1.3 whether a parameter shadowing a cell is E-NAME-COLLIDES-STATE; if so, add the collection site (fn params; non-file-scope function-decls).
  - audit: function parameter / nested-function name shadowing a cell: §6.1.3 decision needed, then a fix-s66.js collection site; #2293 r2 lists it as unchanged
- [OPEN] (#2293 r2 review LOW-1) fix-s66.js: shapes beside a cell rewritten in every mode with no blocker — arrow/lambda/handler-body `const v`, `catch (v)`, switch-case `const v`, block `lin [v] =`, destructuring and keyword-less C-style for binders. Decide per §6.1.3 and refuse consistently (the plain `for (let v = 0;…)` is refused as undecided).
  - audit: PRE-TAGGED by caller; the planned #2293 r3 only extends the 'still does not see' comment (no new refusals), so the refusal decision stays open
- [OPEN] (#2293 r2 INFO) conformance protect/element-alias-write-e006 expects only E-PROTECT-006 but impl#1 also raises E-NAME-COLLIDES-STATE (fn-local `const items` beside cell) — rename the local in the case (case lane).
  - audit: PRE-TAGGED by caller; case source still names the colliding local
- [OPEN] (#2290 r2 review LOW-A, parse.scrml, tests) pin the §18.2 no-arm refusal for string / variant / literal-keyword subjects: `match "s" { }`, `match .A { }`, `match not { }` (mutants Z4/Z5 survive; repro ~/.cache/scrml/review/s487-2290rev/r2/q/z45.json).
- [OPEN] (#2290 r2 NITs) valueEndIdx TC.TChunk branch unreachable (gap prose "string or template" overstates); `<engine>` in a component's child-field body still E-DECL-STATE-CHILD vs gap prose "any user declaration's body"; double report n14 (named shared instance + nested decl) and slot under O19-refused decl; pre-existing: arm-marker scan counts `=>` inside a brace as an arm (`match - 1 > 0 ? { h: (y: int) => y } : …` refused; repro r2/q/arm.json).
- [OPEN] (#2299 review LOW-2 — RECORD AT WRAP) g-bootstrap-local-shadows-state-accepted-s469 was marked RESOLVED by #2299 but two shapes still compile: (a) a local in a component's renders handler named like that component's OWN cell (`<card> let <n:int=0/> </> renders … onclick=${ const n = 1; }`; ~/.cache/scrml/review/s487-2299rev/probes/p6 comp_cell_vs_handler_local_inside); (b) match-arm binders `.B(v) :>` / `_ v :>` named like a cell, also inside fn bodies (p5 arm_binder_*, whole_binder_*). File residual gap g-boot-local-shadows-state-residue-s487 (analyze lane).
- [OPEN] (#2299 LOW-1/NIT-1, tests) pin M16: program cell `v` beside a component renders handler `onclick=${ const v = 1; }` stays CLEAN (p6 comp_renders_handler); pin given-body locals (N03), expression-bodied lambda arm blocks (N06), bracedHandler `ev != ""` branch (N08).
- [OPEN] (#2299 LOW-3) exhaustive statement `match` now prints its last arm as `else`: a value outside the enum (null / unknown tag) runs the last arm (payload arm → TypeError) where base ran none; the value form still yields null. Unreachable in the bootstrap today (p4). Note in known-gaps; revisit if any path admits an out-of-enum value (K.parse, ^{}, deserialization).
- [OWNER Q — hand-off] (#2300) nested worker `<program name=…>`: is it an isolated scope? impl#1 + fix-s66 raise E-NAME-COLLIDES-STATE for a worker fn-local named like a PARENT cell (examples/13-worker.scrml). SPEC silent.
- [OWNER Q — hand-off] (#2300 vs #2299) a local inside a runtime `^{}` body named like a cell: bootstrap (#2299) skips it citing §22.12 "A body-LOCAL of any name … is admitted" (an E-META-001 sentence); impl#1 + fix-s66 refuse (E-NAME-COLLIDES-STATE). Twins may carry an error the bootstrap no longer raises. Needs a ruling; PA rec: §22.12 exempts ^{} body-locals (they run in the meta scope, not the program's).

## from #2302 (s487-parse-case)
- [OBSOLETE ruling:user-voice-scrml.md-S487-q13 "C, go" — binary reading kept + hint, built s487-not-hint] parse: `not -5;` / `not -.5;` read as `not - 5` (subtraction from a name `not`) → display text, not E-TYPE-045; notOperandAt does not accept a leading `-`. Decide whether a signed number operand is the `not` operator (likely yes, §42.10) — parse.scrml.
- [OBSOLETE] the "possibly dead" numLike note never existed in source; arm is live and pinned (#2302).

## from #2303 (s487-analyze-next5) r0/r1 reviews
- [OPEN] SPEC §19.4.3 E-ERROR-012 message template: add "(or 'break' / 'continue' to an enclosing loop)" now that #2303 builds it; then mirror in analyze + error-rulings.test.js.
- [OPEN] analyze: Tier-0 `${ for (const v of …) }` loop variable + body locals named like a cell compile (care: lifted markup already walked via resolveNode → double report). `<each as=v>` waits on the arm-binder ruling (hand-off Q11).
- [OPEN] analyze: sqlArmsAdmitted / armValueOf still use blockDiverges (LOW, fails closed).
- [OPEN] NIT-3 programCellScope/declCellScope concat per call O(cells²) — not visible at N=800.
- [OPEN] #2303 r1: PA diff-checked (fail-closed only); no S239 re-review of r1 walk (attrsCellClashes / interpCellClashes) — next analyze lane should fuzz for double reports.

## from #2309 (s487-q11q12) review CLEAN
- [OPEN] LOW-1 pin: `given` binder in a component's renders named like the component's own cell (review probes.js D09) — survivor R11.
- [OPEN] LOW-2 pin: handlerCellScope `env.own != ""` branch — program child field's own renders refuse a local/`<B(v)>` named like a program cell (probes1.js FO07/FO08) — survivor R13.
- [OPEN] NIT: `given` binder report spans the whole statement (AST keeps no binder span).
- [OWNER-EDGE] prop `v` + program cell `v`: a handler local `v` in the component is refused naming `@v` (Q12 literal). Surface if the owner wants props to shadow program cells for that check.

## from #2313 (s487-error012-text)
- [OPEN] SPEC.md: E-ERROR-012 rows of the two error-code tables (~L24864, ~L32149) and the §19.7.3 bullet (~L23518) say a leave is "`return` / `fail`" only; §19.4.4 (~L23027, S475) already allows break/continue to an enclosing loop. Text-only alignment.
- [OPEN] fix-s66.js INTERIM (s66ReadsNothing / halfMigrated over-refusal): spike FIRST — call the bootstrap's parser/analyzer from fix-s66.js to get each §66 declaration's cell reads, compare with what the bootstrap's int/number decision uses on the §66 conformance cases. If clean → one lane + review to lift; else keep the INTERIM (cost: a manual annotation).

## from #2315 (s487-clash-pins) — fuzz 4400 programs: 0 double / 0 miss / 0 false refusal
- [OPEN] analyze: handlerCellScope `inProgramCtx && env.own != ""` branch is unreachable (env.own only set for components) — R13 equivalent; remove or assert in a source lane.
- [OPEN] NIT label: program-level field `email` with renders — local `email` reported as "the cell `email` of `<email>`".
- [OPEN] fuzz gap: prop + program cell of the same name (#2309 NIT-1 / OWNER-EDGE shape) not generated.

## from S489 reviews (#2321 r1, #2325 r1 lane audit, #2327)
- [OPEN] (#2321 r1 LOW-1, analyze) B2 half-applied: the s442 depth-1 `single` child check in `userFields` is not guarded by `multi`, so `<cfg … single> <sub:Phase=.Idle single>` gets E-COMPONENT-ENGINE-SCOPE "inside the multi-instance declaration `<cfg>`" (false); depth 2 no longer does; `engineChildDiags` (an `<engine>` directly in a `single` owner body) still says "component declaration body". Guard with `multi`; decide what single-in-single gets; pin. Repro ~/.cache/scrml/review/s489-2321rev/b2/q1,q2,q3.
- [OPEN] (#2321 r1 LOW-2, analyze tests) pin a depth ≥2 nested-program unit: `const a` in `<program w>` beside `const a` in `<program w><program v>` — mutant R4 (drop nestedProgramIn recursion) survives. Repro mutp/r4-deep.scrml.
- [OPEN] (#2321 r1 NIT-1) progCellOutOfUnit guards in runCellClash/binderCellClash/eachAsCellClash look unreachable (nested-program markup/handlers aren't walked) — pin or mark dead (mutant R1).
- [OPEN] (#2321 r1 NIT-2, SPEC §34) E-NAME-COLLIDES-STATE emitter note omits impl#1's destructured `for (… of …)` loop binders (symbol-table.ts:1846-1856).
- [OPEN] (#2321 r1 NIT-3) known-throws pins name-collides-state-each-as-neg / -param-neg cite g-impl1-s66-body-top-fn-cell-s488, which doesn't describe them — reword reason.
- [OPEN] (#2321 r1 aside) child field `<sub:struct>` → E-TYPE-UNKNOWN "unknown type `struct`" (r0 and head) — check for an existing gap, else file.
- [OPEN] (#2321 lane) each-as E-NAME-COLLIDES-STATE message can't echo `as v` vs `as=v` (AST stores both alike; needs a parse flag); nested-program-local-beside-parent-cell-neg conformance case only asserts absences (impl#1 passes while refusing) — strengthen.
- [OPEN] (#2325 r1 lane audit, fix-s66.js; after #2325 lands) S487 Q11 arm binders `.B(v) :>` / `_ v :>` / `given v =` never read (tree or text) — cell beside one rewritten in every mode; `<each … as v>` inside component text unread; `/*` in component markup truncates impl#1 `raw` (F9) so a later `fn v` reaches no reader. All pre-existing (same on main 0968adfbb).
- [OPEN] (#2327 lane, §18.2 SPEC Q) a lambda `=>` at the scanned match block's own depth counts as an arm marker (`match - 1 > 0 ? { a: 1, h: (y: int) => y } : …` refused with a misleading "expected `{`… found `;`"); needs a §18.2 rule telling lambda `=>` from arm `=>` before the message can be fixed.
- [OPEN] (#2330 review LOW-1, analyze) `<sub:struct=5/>` (own value on the `:struct` marker, no fields) gets the INTERIM "struct of its own fields" UNSUPPORTED message; §66.2.2 says the marker has no own value → an author error with its own message. Repro ~/.cache/scrml/review/s489-2330rev/st/s01.
- [OPEN] (#2330 review LOW-2, analyze) `<engine>` in a no-initial-value `single` body gets INTERIM E-BOOTSTRAP-UNSUPPORTED; never legal (§66.4 rule 4) → E-DECL-STATE-CHILD like its valued siblings. Repro en/e02.
- [OPEN] (#2330 review LOW-3, scripts) bootstrap-conformance.ts (~1020) checks E-BOOTSTRAP-UNSUPPORTED before parse-reject, so nested-program-local-beside-parent-cell-neg hides a bootstrap E-STMT-MISSING-SEMICOLON ×2 on valid `when message(data) { send(…) }` (D30 says UNSUPPORTED and nothing else). Fix the order + the parse error (parse lane).
- [OPEN] (#2330 NITs) parse strayStateChild still E-COMPONENT-ENGINE-SCOPE for `<engine>` in a valueless `single` body (gap sentence overstates — analyzer only); refused `:struct` field defaults to Type.Str (E-TYPE-031 "this value is `string`"); pin an empty `:struct` program cell (M3).
- [OPEN] (#2332 lane item 3, scripts + triage) bootstrap-conformance.ts grades E-BOOTSTRAP-UNSUPPORTED before parse-reject, against §62.2 D30 ("an unexpected parse-phase error is not UNSUPPORTED"). The reorder flips 83 cases UNSUPPORTED → FAIL (E-DB-BODY-STATEMENT 41, E-SQL-003 8, E-PARSE-* ~25, …; list + patch ~/.cache/scrml/review/s489-parse-b/item3-flips.txt, item3-reorder.patch). Triage: which are follow-on errors from a refused construct (should be suppressed) vs real bootstrap parse bugs; then land the reorder.
- [OPEN] (#2332 lane) parent-side `when message from <#w> (data) { … }` (§43, SPEC ~38583) bootstrap reading unchecked; bare `<cfg single>` (no `:T`, no typed attr) parses as markup, so the single/multi engine rule doesn't reach it.
- [OPEN] (#2332 r1 lane) analyze.scrml engineChildDiags (~7377–7395) still quotes superseded §34 wording "A component declaration body contains an `<engine>` element"; conformance engine/component-engine-scope-childfield-neg expected.json rationale paraphrases it — update to the S488 row text (~SPEC 32490).
- [OPEN] (#2332 r1 review MED-1 root, parse) multiplicity is not tracked through markup: state-child bodies, `<each>` rows, `renders` restart parseCodeBody/parseMarkupNode with multi=true ("unknown"). So an `<engine>`-element owner can't be treated as single (§34 row ~32490 says it is one) without dropping the required E-COMPONENT-ENGINE-SCOPE in a multi-instance state-child body / `<each>` row; and a `single` decl in a multi-instance component's state-child body already gets E-DECL-STATE-CHILD (pre-existing, p/a11). Thread a known-multi flag through markup, then make `<engine>` owners single; also compare `engine` lowercase (§24.4; `<Engine>` p/a9). Repros ~/.cache/scrml/review/s489-2332rev-r1/p/.
- [OPEN] (#2325 r4 lane, impl#1 perf — owner/PA call, impl#1 frozen) impl#1 front end grows super-linearly on many `{`: at 8000 × `const {a.b.c.d.e.f ` a CPU profile shows block-splitter.js splitBlocks 1.8 s and the ghost-lint regex `/\{[^}]+&&\s*</g` 0.34 s (fix-s66's readings ~80 ms). Out of fix-s66's reach; only pathological inputs.
- [OPEN] (#2325 r4 lane, fix-s66.js) two older quadratic paths in the precise reading: each `const a = …` rescans its initializer to the statement end (many consts in one statement); `catch (` with an unclosed bracket runs to text end per occurrence. Fix: one-pass "next stop" table like bracketMatches.
- [OPEN] (#2332 r2 review LOW-1, parse) the E-COMPONENT-ENGINE-SCOPE message says "within a multi-instance declaration … cannot be one instance" at sites that are in fact single (e01/e14/e16/e32 `<engine>` owners; a2, o6 all-`single` state-child chains) — word neutrally ("within a declaration not marked `single`, read as multi-instance") until markup multiplicity is threaded. Repros ~/.cache/scrml/review/s489-2332rev-r2/p/, own/.
- [OPEN] (#2332 r2 NITs) g-boot-single-in-single-s489 sentence says r1 dropped the code for `<*engine>` (it didn't — r1 kept star multi); E-DECL-STATE-CHILD message "`<s>` is within a declaration marked `single`" when `<s>` IS that declaration → "is, or is within"; `openerSingle` counts `single="false"` as single and the parse refusal hides analyze's "`single=` takes no value" (pre-existing, e17) — pin/decide.
- **from #2337 r1 (S239 s489-2337rev-r1)** — OPEN:
  - LOW-A: `type struct:enum = { A, B }` + `<x:struct=.A/>` at file scope compiled before #2337 and is now refused with the `:struct`-marker own-value message (wrong: the author's `struct` is an enum). Fails closed; corpus 0. Repro ~/.cache/scrml/review/s489-2337rev-r1/repro-enum-named-struct.scrml. Capable fix: refuse built-in/marker names in `type X` (SPEC question — `struct` not reserved; bootstrap also accepts `type int:enum`); interim: skip structMarkerTy when a user type `struct` is declared (where 1 and 3).
  - NIT-B: g-boot-single-in-single-s489 title + old "Owed: a SPEC statement of `single` on a child field" body superseded by the NARROWED note — reword.
  - NIT-C: analyze.scrml comment "where 3 reached only with own value and no fields" — reason is singleSeed in the noInitGraph case; reword.
  - OWNER: g-boot-program-cell-single-field-s489 (program cell holding a `single` field: E-COMPONENT-ENGINE-SCOPE vs E-DECL-SINGLE-REDUNDANT).
- **from #2339 (S239 s489-2339rev)** — OPEN:
  - LOW-1: no negative pin that an out-of-scope `type struct` (lib export not imported / not exported / namespace import) keeps the marker message (mutant R4 survives — gives E-TYPE-UNKNOWN, still refused).
  - LOW-2: `import { Foo as struct }` compiles but is unpinned (mutant R6 survives).
  - NIT-1: g-boot-user-type-named-struct-s489 lacks repros for isNestedUserDecl / fieldValued (reviewer's repros in ~/.cache/scrml/review/s489-2339rev/).
  - NIT-2: owner question should also cover a DECLARATION named `struct` (option (a) = add `struct` to §4.15 reserved list).
  - NIT-3: pin "value outside it is refused" should assert ["E-TYPE-031"].
  - Not this PR: `@x == .A` compiles against any `:struct` container whenever any enum with variant A is in scope (loose `==` variant check) — triage.
- **from #2325 r7 (S239 s489-2325rev-r7) — pre-existing on base, outside the superset keyword set** — OPEN:
  - MED: `for (v of s)` and a bare `v = 2` (no keyword) are WRITTEN in plain mode in a handler arrow body `onclick=${ () => { … } }` and behind the misread prefix, though fix-s66.js's own comment says both bind a local colliding with the cell. Reviewer rec: add `for` to the gate keywords; refuse a bare cell-name run followed by `=` (not `==`/`=>`) not after `.`/`@`; measure corpus cost first. Repros ~/.cache/scrml/review/s489-2325rev-r7/ (gap.json, nokw.json).
  - LOW: match-arm / error-arm binders `.Some(v) :>`, `!{ .Transport(v) :> }` written in every context.
  - NIT: `let v = 2` (escaped `v`) in a clean function body written.
  - NOTE: `class=` in HTML text inside a meta/handler body opens the superset gate (over-refusal the ruling allows; meta-emit-legit-attrs-pos).

### OPEN — from #2346 S239 (S489)
- LOW-2: `--boot-reads` uses a §66 declaration the bootstrap parses clean in isolation but its analyzer rejects (`let <k:int=(b)/>` → writes `b:number`; bootstrap compile gives E-SCOPE-001). No wrong type, but a write on broken input. Fix: run the bootstrap analyzer on the isolated decl, refuse on any E-. Repro ~/.cache/scrml/review/s489-2346rev/cases3.mjs `paren-bare-cell`.
- NIT-2: bundle-cache key joins path+"\0"+content+"\0" without length prefix (pre-existing, bundle-cache.js).

### OPEN — from #2347 conf-stale (S489)
- 67 more `<db>`-body `${…}` cases hidden in NOT-TWINNED (g-conformance-db-body-logic-block-stale-nottwinned-s489): same unwrap + impl#1 xfails.
- Corpus-wide sweep: unannotated params (`getUser(id)`) → E-PARAM-TYPE-REQUIRED (§7.5, S469); 86 cases emit it on the bootstrap.
- E-TYPE-STRUCT-CONTEXT is a bootstrap code with no §34 row.
- No negative case pins E-SYNTAX-002 for `lift` in a bare `function` (impl#1 likely needs an xfail).
- SPEC §17.6.10.1's suggested `if=` migration for markup-as-statement cannot hold the §14.12.6.2 `transition()` fix — SPEC text gap.

### OPEN — from s489-reserve-fu S239 (CLEAN)
- LOW F1: parse `declFence` skips the fence for any `reservedDeclName` name, but a child field named with one of the words (legal per §4.15 item 4) is not refused whole → worse messages (`<card:struct><string a:int=1><zzz/></></card>` gives E-DECL-STATE-CHILD instead of E-PARSE-DECL-BODY; `<p>` → +E-SCOPE-001 cascade). Pre-existing class (theme, db). Fix: skip the fence only for top-level/user-declaration openers. Repro ~/.cache/scrml/review/s489-reservefu-rev/probe3.js.
- LOW F2: local export alias `export { Foo as int };` not covered by §4.15 site 3 (unreachable today: S478 INTERIM local export list). Owner Q asked S489 — does "refuse re-exports" cover local export aliases? PA rec yes.
- NIT N1: list-equality test regexes brittle (fail-loud); misses `"a" | "b" :> true` arms. Constant re-export case unpinned (same gate as function).

### OPEN — from #2350 conf-stale2 (S489)
- Sweep: 48 NOT-TWINNED cases blocked by untyped `not` / `[]` initializers (need hand-written types) — biggest remaining twinning blocker.
- `sql/prepare-ws-onserver-e-sql-006-neg` nests `<channel>` inside `<db>` (§38.1 refuses) — restructure the case.
- 5 cases fail twin generation ("program-wrap"): twin generator reads through impl#1's front end, which misreads `<db>` bodies (g-impl1-db-item-body-s489).

### OPEN — from #2351 parse-c (S489)
- analyze.scrml `singleRedundantDiag` (~7511) comment still cites pa-ruled:S489-engine-owner-revert / "parser does not track the engine owner" — stale after #2351 (analyze lane).
- OWNER (PA rec: close): g-boot-single-in-single-s489 remaining INTERIM — `single` field inside an `<engine>` element gets no E-DECL-SINGLE-REDUNDANT; the file is refused anyway (`<engine>` element refused by name; retired form §66.13.3). Rec: close as refusal of a retired form.
- a12: `<engine>` element directly in a known multi-instance place (`<each>` row) gets only the structural-element refusal; §66.13.4 says SHALL be E-COMPONENT-ENGINE-SCOPE — add (refuses more).
- Untracked multiplicity (fail-closed, neutral wording): logic/function-reached markup, nested `<program>`, `<db>`, `:`-shorthand, `<onTransition>`, `<effect>`, `<request>`, `<endpoint>`, meta fragments.
- #2332 r2 NIT: `openerSingle` counts `single="false"` as single.
- gap-lint: g-boot-engine-scope-child-field-body-s488 heading=open but marker=resolved (state.ts --check).

### OPEN — from #2351 S239 (CLEAN)
- LOW-1 parse: `kc.empty` picked by `openerNameAt(m) == "empty"` → a user decl `<empty:struct single>` in an `<each>` row gets outer (Single) context; message overclaims "one instance". Fix: only for element openers / direct `<each>` child. Repro ~/.cache/scrml/review/s489-2351rev/rp/emptyDeclInRow.scrml.
- LOW-2 parse: `single` decl inside a `single` card's renders shown by `<*card/>` in an `<each>` → message claims "one instance"; §24.5 per-mount vs shared unruled → read such renders as Marked. Repro rp/starRefInEach.scrml.
- LOW-3 analyze: `s.name == "engine"` case-sensitive at analyze.scrml ~7424/7430/7476/7492/7547/7948 (parser now lowercases). Sent to s489-analyze-f.
- LOW-4 tests: pin match-in-each and empty-in-multi-row; `engineName` prefix match (`<engineX>`) unpinned (mutants N01/N08/N11).
- NIT: `o.name == "each"` / `"match"` compared exactly while `engine` lowercased (cosmetic).
- PA note: #2351 re-adopts the engine-owner reading pa-ruled:S489-engine-owner-revert reverted — its exit condition ("until the parser tracks multiplicity through markup") is met by #2351.

### OPEN — from #2346 r1 S239 (CLEAN) — fix-s66 follow-up lane
- LOW-1 tests: pin the dry-run callback `return false` (mutant N11: `true` short-circuits bootNonInt and the real walk can throw). Repro ~/.cache/scrml/review/s489-2346rev-r1/h/n11.mjs.
- LOW-2 API-only: duplicate `auxSources`/`scanSources` keys for one file (`/x/o.scrml` + `o.scrml`, `..` paths) → s66DeclReads keeps last entry's offsets, caller slices first entry's text → flag-on writes where flag-off refuses. Dedupe `s66Entries` by absKey or refuse. Repro h/dup.mjs.
- Pre-existing main bug: fixS66 throws RangeError (not a refusal) on 7,000–7,500-deep nested markup (walkers ~fix-s66.js:1712/3336/3478). Repro h/deep2.mjs. The §B7 unread-file test relies on 20,000-deep stack overflow (fragile).
- NIT: mutants N3/N12 effectively equivalent — simplify or leave.

### OPEN — from #2353 parse-d (S489) — analyze follow-ups
- analyze `hasFlag(d.mods, "single")` counts a valued `single="false"` as single → `<cfg:struct single="false"><sub:struct single><engine/></></>` gets E-DECL-SINGLE-REDUNDANT (calls cfg single) beside parse's E-COMPONENT-ENGINE-SCOPE (cfg not single); analyze also skips its own valued-`single=` report there. Refused either way; messages disagree.
- analyze reports `<Match>` / `<Empty>` as "a scrml structural element" case-insensitively; §4.15 classifies only lowercase openers (LOW-3 family).

### OPEN — from #2355 analyze-f (S489)
- g-boot-text-decl-instance-silent-s489: `markupTextKnown` has the same outdated skip → `${@x}` of a declaration instance compiles (a `type P:struct` value there is E-TEXT-NON-PRIMITIVE). Refuses more; measure corpus first.
- `<Engine>` in a component body with attributes: lowercase handling there comes from #2351 (parser); analyze test covers it only via a valued declaration.
- Item OBSOLETE list (after #2342 struct reservation): #2337 LOW-A, #2339 LOW-1/LOW-2/NIT-1/NIT-3 → close those folded-next entries. #2321 r1 LOW-1 and #2337 NIT-B/C already landed.

- `single={true}` in a declaration opener also gives E-STMT-MISSING-SEMICOLON (attribute-value parse; seen declSingle_br__sDeclEng, ~/.cache/scrml/review/s489-2353rev/).

### OPEN — from #2356 fix-s66-fu2 (S489)
- Item 7 (stopped): `--boot-reads` uses a §66 decl the bootstrap analyzer would reject (`let <k:int=(b)/>`). Isolated-analyzer run lacks project context (E-STATE-UNDECLARED/E-SCOPE-001/E-TYPE-UNKNOWN everywhere). Lane rec: refuse a §66 declaration that reads a bare name equal to a cell name (narrow, sound). Full project-context analyzer = own lane. Draft ~/.cache/scrml/review/s489-fix-s66-fu2/fix-s66.item7-analyzer.js.
- Allowed over-reads: prose `for (` / `name = …` / `name++` in strings/comments of unparsed bodies; `async (v) =>`; `for (i of items)` reading prop `items` (snippet-002-parametric).
- `function f(` chains super-linear (2.92 doubling ratio, pre-existing).

### OPEN — from #2353 r1 S239 (CLEAN)
- LOW-1 parse: multPlace decides own-declaration by `m.owner == tag` (name, not identity) → same-named nested decl (`<card … SINGLE/>` renders holding `<card:struct single>`) gets the outer's place + note ("so `<card>` is not marked single"). Pre-existing; r1 louder. Fix: identity flag (`self`/span) set only by declBodyMult own-body returns; also drops the substring(tag.length+5) coupling. Repros ~/.cache/scrml/review/s489-2353rev-r1/repro-sameName-*.scrml.
- NIT: pin `<cfg:struct single SINGLE>` gets no note (mutant S10 survives → self-contradicting message); note wording wordy (double "not marked", double §66.13.3); empty owner doubles as each-row sentinel (recovery-only).


### OPEN — #2359 r1 review out-of-scope NITs (S489)
- parse.scrml: "within the `renders` of `<card>`" in a `<card>` message is same-name ambiguous — name the owner line like NIT-2 did.
- analyze.scrml: "`<cfg … single>` is a `single` declaration inside the multi-instance declaration `<cfg>`" — same-name ambiguity; name the outer declaration's line.

### OPEN — #2355 r2 review LOW/NIT (S489)
- LOW: pin a tail declared before its ring (`<d:a/> <a:b/> <b:a/>`, `@d == @a` clean) — kills mutant X2 (ids init []). Repro ~/.cache/scrml/review/s489-2355rev-r2/casesT.mjs T1.
- LOW: eqDecl cost chain×(declInstOf scan + indexOf); instOf-by-id map → O(chain). Only on named-instance chains (already E-BOOTSTRAP-UNSUPPORTED).
- NIT: E-EQ-001 text says "`==` compares…" for `!=` too (pre-existing on main).
- NIT: `swatch[] == other[]` gets the generic convert hint; eqDeclOf only reads top-level named types.

### OPEN — #2359 r2 review NITs (S489)
- Pin `<div effect onclick={ f() }>` keeps the handler's `;` report (effectSemis `eq < a.span.end` bound unpinned). Repro ~/.cache/scrml/review/s489-2359rev-r2/repro/nit-pin-gap-bool-effect-then-handler.scrml
- Pin a repeated `effect=` (only first handled; refused anyway). repro/nit-pin-gap-two-effects.scrml

### OPEN — from #2362 conf-stale3 (S489)
- 2 protect cases (`computed-key-e006`, `lookup-keys-e006`) FAIL on the bootstrap's correct §66.18 E-PARSE-OBJECT for a computed key. PA rec: rewrite without the computed key IF E-PROTECT-006 is still demonstrable; else legacy-only grade.
- `server-db/sql-transaction-exit-rollback-rt` stale vs S451 (E-ERROR-010/E-TYPE-080/E-ERROR-002) — migrate the case.
- New bootstrap parse FAILs: unary `+` (protect/arithmetic-e006, untracked — file a gap), `delete` (descriptor-symbol-e006, marker-removal-alias-e006 — file a gap), regex literal (g-boot-regex-literal-parse-reject-s489), spread arg (g-boot-call-spread-s477).
- Remaining twin blockers: written sequence §66.12 grants 91 (fix-s66 refuses every written sequence — the big one), untyped non-scalar array 74, `[]`+other 10, object literal 8, bare variant 5.

### OPEN — #2356 r1 review (S489) — fix-s66 follow-up lane
- **Pre-existing WRITE (priority):** a guarded arm binder `.Some(v) if v > 0 :>` is still converted though `v` shadows the cell (base too). Tool property "never converts a cell a local shadows" — fix first. r0 probe in ~/.cache/scrml/review/s489-2356rev/.
- LOW-B: assignTargetSpans `indexes` fails closed only on `"\n"`; `g(s)\r[a, v] = s` written. Use LINE_END (kills X1). Same one-line fix for spaceCommentSkipper `\r`.
- LOW-A: pin `given v = s :> { return 1 }` with escaped keyword (N21 not equivalent; correct PR claim). Repro ~/.cache/scrml/review/s489-2356rev-r1/repro/r.mjs.
- Still written (not in grammar / deferred): `given v: int = s`, `given (v) = s`, multi-name `given a = s, v = s`; `lin [a, v] = g(s)?`.
- armBinderRuns single-pass paren pairing (no write found).

### OPEN — from #2366 parse-f (S489) — SPEC text lane
- S440 JS-WAT #4 (quoted in §7.2.1 Amendment S487) rules `void`, `delete` (also `var`, `this`, `with`, `eval`/`new Function`, `Promise`/`new Promise`, `arguments`, getters/setters/method shorthand) "reject with `E-*-NOT-IN-SCRML`" — §7.2.1's table has no rows/codes for most of them. Mint the rows (E-VOID-NOT-IN-SCRML, E-DELETE-NOT-IN-SCRML, …); reconcile §14.8.9 (treats `delete` live) and the 2 protect conformance cases (descriptor-symbol-e006, marker-removal-alias-e006); then switch parse `unaryRefusal` to the codes (one line). Not an owner fork — the ruling exists.
- refusals.scrml `new X(…)` row no longer fires after #2366 (parser names `new`) → retire it; reappearing E-SCOPE-001 on `Promise`/`globalThis` (stdlib/auth/index.scrml, samples/admin-panel.scrml).

## from #2366 r1 review CLEAN (s489-2366rev-r1) — OPEN
- LOW-1 F4 operand whitelist drops `{`: `void {k: 1}`, `delete {}`, `new {}` cascade (as 31882d49c) instead of one named refusal. Admit `{` as operand start in expression position. Repro ~/.cache/scrml/review/s489-2366rev-r1/repro/F4-void-object-literal-operand.scrml
- LOW-2 F3: `<v:int=new Map()/>` now also gets E-DECL-OPENER-EXPR-UNPARENTHESIZED (31882d49c did not; doc says "again"); `<w:int=+1/>` gets "must be parenthesized" though `-1` bare is accepted and parenthesizing doesn't help. Fix wording/known-gaps note (d); consider treating `+literal` like `-literal`.
- NIT-1 pin r1 rules: M1 `+@n; @n = 2`, M3 `if (…) { … } +@n`, M5 `<v:int=new X(1 +)/>`, M7 `` `a${void}b` ``, M9 `+"a"`, M10 `new X()` + template next line (t/extra.json).
- NIT-2 code comment: body-top `new Map`/`new features…` re-labelled E-BOOTSTRAP-UNSUPPORTED → E-UNQUOTED-DISPLAY-TEXT.
- F3 INTERIM follow-up (analyze lane): skip call arity for any call holding a `.Spread` arg (typeCall/typeCallV + method arity, §7.3); resolveExpr resolves the spread operand (~analyze.scrml:11505); then parse emits Call(callee,[.Spread(x)]) and one refusal retires. g-boot-call-spread-s477.

## from #2369 s489-spec-notin (S489) — OPEN
- Owner Q: is `new X(…)` scrml in general? (ruling #4 names only new Function / new Promise). PA rec: decide with Appendix D's ⚑ OPEN constructors.
- Owner Q: `Promise` in a type annotation (`-> Promise<T>`) ⚑ OPEN. PA rec: type-name error pointing at `waiting T`.
- Veto list: pa-ruled:S489-notin-eval — eval / globalThis.eval / new Function keep E-LOGIC-EXECUTABLE-SINK (no E-EVAL-NOT-IN-SCRML).
- Bootstrap switch g-boot-notin-codes-s489 (parse `unaryRefusal` one line + this/arguments/var/with/Promise/object-method emitters) — after #2366 lands.
- Retired-forms ledger rows owed (S482: every retiring PR adds compiler/retired-forms.json rows + migrates SPEC examples using this/Promise/delete — mostly §14.8.9 threat text).
- Conformance: protect/arguments-e006 (subject is `arguments`) retire or impl#1-only pin; codegen/reserved-prefix-double-underscore-neg uses Promise.resolve incidentally (runtime half).

## from #2364 r1 lane (S489) — OPEN
- E-EQ-001 message suggests a made-up field ("compare a field (`@x.f == …`)") — reuse instTextFix-style real-field hint.
- Own-value-only declaration as a parameter type (`<cnt:int=0/>`, `fn f(v: cnt)`): template slot refuses as instance of `<cnt>` while `@cnt` reads `int` — should such a param be typed as the own value? (open; pre-existing)

## from #2371 conf-stale4 (S489) — OPEN
- Owner Q (needs ruling): is a run-time-keyed dictionary (`const o = {}; o[k] = 1`) valid scrml? Bootstrap says E-TYPE-STRUCT-CONTEXT on untyped `{}` + E-WRITE-NOT-GRANTED (hidden by named refusals). Affects protect key/lookup family (computed-key, lookup-keys, lookup-field, reduce-index-by -e006). PA rec: no — use a `map` (§59); rewrite the family onto map once confirmed.
- E-PARSE-OBJECT on a computed key is the bootstrap's PERMANENT reading of §66.18; no SPEC sentence names computed keys — add one (SPEC text) or relax.
- g-boot-unary-plus-tilde-s489 text goes stale after #2366 (parse now reads `+` and refuses it by name, INTERIM); `~` still unread. Update the gap.
- server-db/sql-transaction-in-function-rt likely stale vs S451 like exit-rollback (hidden as UNSUPPORTED).
- transaction case keeps soft-deprecated leading `|` (retired-forms ratchet needs a baseline change).

## from #2364 r1 review CLEAN (s489-2364rev-r1) — OPEN (analyze lane)
- LOW-1 instTextFix hint can name a non-text field (`sub` struct, `tags:string[]`) — prefer first field with isTextPrimitive, else "one of its fields". Repros X01 X03 Z04.
- LOW-2 O19 double report in template slots (E-DECL-OWN-VALUE-BESIDE-FIELDS + E-TEXT-NON-PRIMITIVE, Z01) — add declO19 skip to textKnown; change the r1 N7 pin.
- LOW-3 mutant O2: markup text of `T | not` with T not a declaration unpinned (drops `| not` in message).
- NIT O6 generic notText fix text unpinned; NIT conditional handle in text sink gets two errors (defensible).
- With #2364 r1 lane notes: E-EQ-001 made-up field hint; own-value-only decl as param type.

## RULED S489 — `new` / Promise types / dynamic keys out — OWED (next free slot)
- SPEC lane: §7.2.1 + §34 row E-NEW-NOT-IN-SCRML (ruling:user-voice-scrml.md-S489-new-out); Promise type positions refused naming `waiting T` (-S489-promise-type-out); run-time-keyed object → map (-S489-dynamic-keys-map), incl. a SPEC sentence refusing computed keys `{ [k]: v }` (covers the §66.18 E-PARSE-OBJECT basis); Appendix D constructors entry updated; conformance negative cases.
- Then parse: `new` → E-NEW-NOT-IN-SCRML (replace INTERIM E-BOOTSTRAP-UNSUPPORTED); conformance: rewrite protect key/lookup family (computed-key, lookup-keys, lookup-field, reduce-index-by -e006) onto `map`.

## RULED S489 A–F — OWED
- SPEC text lane (one PR, with the new/Promise/dynamic-keys rows above): A own-value param type; B §66 program cell single → redundant; C §18.2 nested `=>`; D §24.5 single mounts shared; E worker scope isolation (§ nested program); F §22.12 meta body-locals.
- analyze: A (param typed by own-value decl), B (userFields multi for program :struct cell; close g-boot-program-cell-single-field-s489), D (parse LOW-2 renders-in-each message), parse: C (arm-marker scan).
- impl#1 / fix-s66: E (worker locals no E-NAME-COLLIDES-STATE), F (^{} body-locals) — impl#1 TS policy: check carve-out before dispatch (fix-s66.js is a carve-out; impl#1 compiler src may need Nominal gap instead).

## from #2374 r1 review CLEAN — OPEN
- NIT E-EQ-001 hint ignores the other operand (`1 == @ot` suggests `@ot.lbl == …`, string vs int), prints RHS first, "its" ambiguous when neither side has a text field.
- arguments outside a named function (arrows, handlers, value lambdas, top level) stays E-SCOPE-001 — SPEC says "any function body" (owed). `this` in `^{}` → E-THIS (meta.scrml, owed).
- Generic E-TEXT notText fix "Interpolate a field (`p.name`)" names a made-up field.

## from #2378 spec-rulings (S489) — OPEN
- Owner Q: typed arrays / ArrayBuffer / DataView have no construction form once `new` is out (S440 R1 put them IN). PA rec: admit their statics (`from`/`of`) INTERIM; design a fixed-width numeric tape (g-typed-array-construction-form-s489).
- Owner Q: a user type DECLARED `Promise` (`type Promise:struct = …`) — ruling speaks of the host's Promise. PA rec: refuse (reserved-name family, like int/string).
- Impl owed (gaps): g-boot-new-not-in-scrml-s489 (parse: `new` → E-NEW), g-boot-promise-type-s489, g-boot-dynamic-key-s489, g-boot-own-value-param-type-s489, g-boot-single-mounts-shared-s489, g-boot-meta-local-cell-name-s489 (runtime ^{}), g-boot-program-cell-single-field-s489 (B), impl#1 / fix-s66 meta-local gaps.
- Measured: impl#1 already conforms on A; F impl#1 refuses only beside a legacy-opener cell.

## OPEN — impl#1 buildAST hang on `fn(` inside an unclosed match-arm pattern (S489, found by #2368 r3 review)
`return match s { .Pair(")", fn("x", v) :> 1 else :> 0 }` (also `function(`, and `.Pair(")", w, fn(v, "a") :>`) hangs impl#1 `buildAST` ≥60 s; fix-s66 hangs on it at every base. A compiler hang on user input — needs its own lane (bounded parse / fail-closed timeout). Repro shapes: ~/.cache/scrml/review/s489-2368rev-r3/ (p1–p3, runmut.py notes).

## OPEN — #2380 (analyze-i) review LOWs (S489, CLEAN; not blocking)
- LOW-1 pin `.Dur` own value → Type.Str (`<t=…ms/>` + `fn f(v: t) -> string`); mutant R8 survives.
- LOW-2 `withLam` at resolveLambda value-lambda path (~analyze.scrml:18456) unreached — drop or pin (mutant R11).
- LOW-3 E-DYNAMIC-KEY-NOT-IN-SCRML misses alias `p = o; p[k]=1`, nested `o.a[k]=1`, `o[k] += 1`, `o[k]++`, `@cfg[k]=3` program cell (keep old codes; refused either way).
- LOW-4 engine in a child field under a program cell → E-DECL-STATE-CHILD (derived from ruling B + S488 Q8) — record as pa-ruled derivation in user-voice.
- LOW-5 OWNER Q: `arguments` directly in an inline-handler block is E-SCOPE-001 while an arrow in the same handler is E-ARGUMENTS-NOT-IN-SCRML. Rec: handler block → E-ARGUMENTS-NOT-IN-SCRML (handlers compile to host functions). One line.
- NIT-1 known-gaps RESOLVED/NARROWED entries keep stale `locus=` text.

## from #2382 conf-stale5 (S489) — OPEN
- OWNER Q: how does a scrml program build an HTTP response now that `new Response(…)` is E-NEW-NOT-IN-SCRML (ruling S489-new-out)? 10 protect cases have `new Response` as subject (e-protect-005-neg/-pos, null-body-response-clean, response-header-e006, handle-{alias,destructure,computed-global,self}-response-e006, handle-globalthis-response-{clean,e006}). PA rec: capability first — a scrml response form (route/handle return value; INTERIM: `<host>` binding per pa-ruled:S489-new-host-target); then migrate cases or impl#1-only exclude.
- protect/nested-container-write-e006: subject (shared-reference host Map) not expressible with §59 value maps → impl#1-only exclude (PA rec; conf lane).
- Leading `|` arms in both sql-transaction cases: needs retired-forms baseline lowering (scripts/ lane).
- g-impl1-protect-map-method-untyped-receiver-s489 (LOW, impl#1): `.insert` on an untyped receiver (reduce accumulator / helper param) drops key protection and emits raw `acc.insert(…)` (runtime map has no insert → throws). Surfaces once g-impl1-db-item-body-s489 closes (reduce-index-by-e006).
- (same hang, new trigger from #2368 r4) a `\r` inside a `//` comment before `fn(` in an unclosed arm pattern (`.Pair(v, ")", X(")", // c\r fn(⏎ w) :>`) — impl#1 ends the comment at `\r`.

## from #2385 analyze-j review CLEAN (S489) — OPEN
- LOW-1 alias/literal tracking ignores reassignment (`let p = o; p = [1,2]; p[k] = 1` → "holds an object literal"; also a3 on base). Wrong code only (rebind refused). Clear `obj` on whole rebind or record.
- LOW-2 add to g-boot-dynamic-key-s489 "Left": `const p = o.a; p[k] = 1` (sink code), body-top-run local aliased in handler (E-WRITE-NOT-GRANTED).
- NIT-1 guards untested (R1 ownFieldIndex, R2 program fieldIndex, R4/R7 isProgram, R5 narrowed) — effectively equivalent.
- NIT-2 ruling D test writes via `@card.open`; add a mount-local-field write variant if renders allow.
- CLOSE stale: folded-next "#2299 review LOW-2" residue (a)(b) — already E-NAME-COLLIDES-STATE (S487 analyze-next5, Q11 pins).

## from #2388 spec-retire (S489) — OPEN
- Set detectors on retired-forms rows new-expr (187 hits/50 files), promise-value (4), this-expr (8, class debt), with-stmt (1) once hits migrate/mark — each row's note has the regex. Many `new` sites (Date, Intl, Response, RegExp) wait on design forms.
- SPEC ⚑ §50.10.1 `new RegExp` (no regex form) and §40.3.5 `return new Response(…)` — owner Q "build an HTTP response" + regex form.
- `bigint` (retired S487/S488) has no ledger row.
- No unit tests for the new detectors.

## from #2386 parse-h review CLEAN (S489) — OPEN (parse lane)
- LOW-1 mutants survive: M11 (`lt.line == endLine(c)` in promiseTypeAhead — pin `fn h(x: Promise⏎<int>)`), M9 (variant-touch check in newRefusalMsg looks dead — remove or pin). Lane's 24/24 didn't reproduce.
- LOW-2 Promise union member (`int | Promise<int>` field/local/param/type) gives no single E-PROMISE (fails closed) — record in g-boot-promise-type-s489 (marked RESOLVED without it).
- LOW-3 `waiting Promise<int>` param → E-TYPE-UNKNOWN cascade, no E-PROMISE — residual.
- LOW-4 amend g-conf-cases-new-s489: 11 protect cases also need typed params (S469) and hit <db tables=> unsupported — rewrite owed is bigger than `new`. Keep FAIL bucket.
- NIT-1 E-NEW message suggests `map` even when user `type Map` shadows — use general forms.
- NIT-2 `new Map<string,int>()` cascade after E-NEW; `Promise<>` extra parse errors.
- g-boot-new-meta-free-callee-s489: `new` in ^{} → E-NEW where SPEC says E-META-001 (INTERIM).

### OPEN — #2394 review LOWs (S489, s489-analyze-l; all message-level, program still refused)
- L5/L6: pin `const O = globalThis.Object; O.assign(o, …)` and `Object.defineProperties(o, …)` (mutants R5, R9 survive).
- L4: an alias of `Object` / `Object.assign` in an enclosing block or file scope (`${ const AS = Object.assign; }`) keeps the "holds an object literal" claim — objCutBlock counts only `o`'s declaring block; narrow the "reachable under any name" comment or count enclosing scopes; record in known-gaps g-boot-dynamic-key-s489.
- L1/L2/L3: a field named `Object` (`o.Object`) or a parameter `Object` counted as a root (over-cut, loses the dynamic-key code); `Object?.keys` not counted as a read step.
- N1/N2: spread / optional call of a writer, `delete o.a`, `Reflect.deleteProperty`, `Object.setPrototypeOf`, `__defineGetter__` keep the claim.
