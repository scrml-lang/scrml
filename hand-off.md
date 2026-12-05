# scrml — Session 485 (bryan · theRog) — WRAPPED

> S485 ran 2026-12-03 → 12-05. Profile A. At the next wrap, rotate this file to `handOffs/hand-off-485.md`. The S484 hand-off is `handOffs/hand-off-484.md`.
>
> - **⚠ ACCESS ENDS ~2026-12-10.** bryan: *"I only have 5 days left of my claude sub … get as far as we can … speed things up wherever we can."* Maximise landed bootstrap work per day. The repo must be pick-up-able from this file + delta-log alone after that date.
> - Board: `scrml-support/handOffs/active-sessions/S485-bryan.md`.
> - Rulings, verbatim: `scrml-support/user-voice-scrml.md` §S485 (6 entries). Take rulings into briefs from there, never from this file.
> - PA working ledger: `~/.claude/pa-ledger/scrml.md`. Briefs: `~/.cache/scrml/review/s485-briefs/` (`_common.md` = the startup/path block every lane brief embeds). Reviews: `~/.cache/scrml/review/s485-<PR>rev*/review.md`. Lane notes: `~/.cache/scrml/review/s485-<lane>/`.
> - Delta-log: [4119]–[4133].

## 0. Where things stand
- **Policy holds.** Bootstrap only (`compiler/self-host-v2/`). impl#1 frozen except ruled carve-outs; **`scrml fix` / `compiler/src/commands/fix-s66.js` is allowed under the S480 Track M carve-out** (name it in the brief).
- **Main at wrap:** d6edb1c32 (+ this wrap PR). Every S485 code PR reviewed (S239) and merged except #2214 (review running) and the in-flight `as=` lane (§1).
- **Bootstrap conformance:** PASS 917 / FAIL 3 / CRASH 0; NOT-TWINNED 628; UNSUPPORTED 491 (of 2039). Measured fresh on cc8e7a94d by the breakdown lane; every S485 PR re-measured it unchanged.
- **Bootstrap SPEC coverage** (`docs/bootstrap-spec-coverage.md`, 895 compiler rows): BUILT 329 · PARTIAL 164 · REFUSED-LOUD 288 · DEFERRED-RULED 59 · SILENT 46 (all gapped). **The remaining distance is the refused/partial half — S485 was robustness, not coverage. Next sessions must shift to coverage (§7).**

## 1. In flight at wrap
1. **Lane s485-inert-handle-refuse** (analyze.scrml; may also touch print.scrml, SPEC §24.6, known-gaps). Brief `~/.cache/scrml/review/s485-briefs/lane-inert-handle-refuse.md`. Owner ruling: `as=` on a use inside HTML `<template>` content = compile error (measure corpus). Also folded in: the #2212 review items (F1 html-first context-order test killing mutant m7; F2 gate-reach gap → MED with the gateinert2 shape; F3 SPEC §24.6 provenance (v) update; nit on hold/seedAll lines; Chromium-file header note) and two #2211 r1 wording nits ("in any letter case"; "is a declarative shadow root"). Progress: `~/.cache/scrml/review/s485-inert-handle-refuse/progress.md`. **Next PA:** if it died, start a fresh agent from that progress + its branch; when its PR is up, S239 review on a frozen tree (compiler logic) and merge.
2. **PR #2214** (s485-lower-rdia-binds, lower `addFields` sorted-key dedup; rdia14 1661 → 43 ms, rdia16 29.5 s → 236 ms; exact on 2400 fuzz + corpus). S239 review running → `~/.cache/scrml/review/s485-2214rev/review.md`. Merge if CLEAN or LOW-only (S485 speed-up ruling).
3. Old open PRs left untouched: #1448, #580.

## 2. Rulings this session (verbatim in user-voice §S485)
- **S485-template-content-inert:** a hole inside HTML `<template>` content is inert; SPEC sentence added (now §24.6, #2204).
- **S485-shadowrootmode-refuse:** "your rec on shadowmode" → `<template shadowrootmode>` refused at compile time, INTERIM (#2211).
- **S485-inert-use-handle-refuse:** "as= compiler error" (lane §1.1).
- **S485-speedups** (until access ends): (1) lanes may commit `--no-verify` (cloud `gate` must still be green before merge); (2) text/test/doc-only fix rounds get a PA diff-check, no re-review agent; (3) review with only LOW/NIT findings → merge, fold items into the next lane. NOT approved: lane cap 4 (stays 3).
- **S485-fix-struct-synthesis:** `scrml fix` may synthesize a named `type` for record/array-of-record initializers (unblocks ~67 + 8 NOT-TWINNED cases).

## 3. OWNER VETO LIST (PA-ruled this session)
- **pa-ruled:S485-shadowroot-refuse-broad (#2211):** the refusal covers every HTML `<template>` with a `shadowrootmode` attribute — any value, static or bound, any parent — although Chromium attaches a shadow root only for a static `open`/`closed` (ASCII case-fold, no trim) on a shadow-host-capable parent. Over-refused classes are listed with probes in SPEC §24.6 provenance and the gap. Reason: narrowing adds three rules for a form with 0 corpus uses; the INTERIM refusal lifts when declarative shadow DOM is specified.
- **pa-ruled:S483-server-drop-kept-unless-server-reach (#2200, SPEC §7.6)** and **pa-ruled:S483-star-two-reports-per-site (#2200, SPEC §66.6.2):** the two S483 labels the S484 hand-off said were unrecorded — now recorded as non-normative provenance notes.
- **#2204 §24.6 drafting choices:** logic inside an inert arm/row/use is *unspecified* (the two impls disagree); what template content holds at a dynamic position is *unspecified* (placeholder vs static markup); item 4 (permission to construct records) was dropped as widening the ruling.
- Carried from S484 §3: S484-unfold-union (#2175), S484-annot-template-narrow-refuse (now lifted by #2199), S484-bundle-cache-split-switch (#2179).

## 4. OWNER QUESTIONS (open; each unblocks NOT-TWINNED cases)
1. **O38 — DELEGATED TO THE PA (`ruling:user-voice-scrml.md-S485-o38-delegated`, owner: "your rec on O38, prep the brief next session").** Question: is a declaration written directly in a `<program>`/`<page>` body a markup position (§66.5.4), so it renders at its site? Unblocks 43 NOT-TWINNED cases (36 in `channel/`) and decides the 16 "unshown cell renders" dead templates (#2208 review). **First task next session (cheap, do it on day 1):** write a decision brief with both readings — (a) item position, does not render at its site (breakdown rec; §66.5.4's S447 note that program bodies are item positions for `let`/`export`); (b) markup position, renders at its site (engine parity "declaration IS mount", §51.0.D; the DD's F20 shared-instance reading) — and their consequences for engines, library files, the 43 cases, the dead templates and conformance. Then APPLY the PA recommendation as the ruling (no owner round-trip), record it in user-voice under that cite, put the chosen reading on the owner veto list, and land the SPEC change (remove the ⚑ OPEN note in §66.5.4 and the O38 row in the open-questions table).
2. **O5 — engine surface** (`accepts=`, `derived=`, `effect=` in the new engine form): 26 NOT-TWINNED cases.
3. **O17 — `<theme>` body:** 2 cases only.

## 5. Landed this session (S239-reviewed on frozen trees; markers in `docs/pr-reviews.md`)
- **Lower:** #2196 declReach → Tarjan SCC (fan n^2.6 → near-linear) · #2203 a program field's `<*ph/>` inside a component's render can read/write program state (closed C4/C5 ill-formed gaps) · (#2214 pending).
- **Analyze:** #2206 selfMountPass + validatorPass walk once per declaration (ukd200 148 s → 0.67 s; gkn12 with a form: hang → 6 ms; exact) · #2211 `<template shadowrootmode>` refused (E-HTML-DECLARATIVE-SHADOW-ROOT, INTERIM).
- **Print:** #2199 holes inside HTML `<template>` content are inert (page no longer dies; #2176's refusal lifted) · #2208 a program cell's `renders` shown by `<*v/>` boots (templates carried) · #2212 inert uses' records not constructed.
- **SPEC / docs:** #2204 §24.6 (inert template content + impl#1 divergences) · #2200 text nits + two S483 labels + Tarjan pin · #2201 maps refresh (stamped b3b9b79d2; already stale for #2199+).
- Bot regens: #2197 #2198 #2202 #2205 #2207 #2209 #2210 (+ later).

## 6. Gaps filed / resolved this session
**Resolved:** g-boot-html-template-element-hole-crash-s484 (#2199) · g-boot-analyze-dense-mount-dag-slow-s484 + residue-s480 item 5 analyze half (#2206) · g-boot-star-arm-write/read-in-render-ill-formed-s483 (#2203) · g-boot-program-cell-renders-star-template-missing-s485 (#2208) · g-boot-template-inert-use-records-built-s485 (#2212) · g-boot-lower-diamond-ladder-binds-exponential-s485 (#2214, on merge).
**Open, filed S485 (all LOW unless noted):** g-boot-template-shadowrootmode-page-dead-s485 (INTERIM refusal built; open for the PERMANENT form) · g-boot-template-inert-use-gate-reach-s485 (**→ MED in lane §1.1**: a form gate via `<*w/>` counts an inert use's required field — submit silently blocked, `isValid` true) · g-boot-template-inert-use-handle-s485 (closing in lane §1.1) · g-boot-analyze-template-arm-walk-exponential-s485 (nested `<template>` + `if=` 2^depth in markupParseDiags; capable fix = keyed MkTab template entry; design in the gap) · g-boot-analyze-form-names-addnames-quadratic-s485 · g-boot-lower-write-invariant-types-superquadratic-s485 (analyze `invInvTypes` per write) · four impl#1 divergence gaps (g-impl1-template-runtime-meta-live / -template-in-row-children-live / -template-own-interp-attr-dropped / -svg-text-interp-moved-out, all -s485).
**Still open from before:** residue-s480 slot chains (slotBound/slotCarries, item 2 mkUse/mkSlotNs) · g-boot-analyze-slot-place-first-site-s483 (MED) · g-boot-constant-guard-recursion-s483 (Q1, ruled refuse) · q22 · valueless attribute.

## 7. NEXT QUEUE — coverage, not robustness
**Read first:** `~/.cache/scrml/review/s485-unsupported-breakdown/breakdown.md` (49-cluster UNSUPPORTED table with refusal file:line, NOT-TWINNED blocker table, dependency chains, 5-day plan; per-case data `unsupported-enriched.json`, `nt-classified.json`). Key facts: UNSUPPORTED is a long flat tail (no cluster cleanly unlocks > ~14 cases; 263/491 also emit another error); **the translator (`fix-s66`) is the best yield per lane-day** (426 NOT-TWINNED cases blocked only by translator gaps; ~60% of twins pass).

Lane split that avoids collisions (almost every refusal is in analyze.scrml, and lifting one touches analyze+lower+core+print together):
- **Lane A — analyze/lower/core/print** (one at a time): match block/leaving arms in a value match (~5) → arrow fn as handler value (~8) → `<onTimeout>`/`<onTransition>` (~8) → state-child attrs + `log()` (~8) → `asIs` + `<render of=>`/`<keyboard>` (~10). Interleave the ruled S484 queue (Q1 constant-guard refuse — measure corpus; Q2 q22 accept; Q3 valueless attribute) when analyze is free.
- **Lane B — parse.scrml / refusals.scrml / CSS:** presence-guard desugar + `given` arm + `on mount` (8) → multi-scrutinee + partial match (6) → `@apply` (6) → refinement runtime checks, parse side (7) → `for…else`, `++`/`--`, quoted-attr templates.
- **Lane C — `fix-s66.js` + corpus (Track M carve-out):** Shape 4 + non-literal initializers + bare variant (27 twinned) → engine `<E/>` → `<*v/>` + AST-locator fixes (37) → Track M corpus migration of `;` and failables (100 cases) + db-body `${}` unwrap (36 protect cases) → **struct synthesis (ruled yes; ~67)** → written-sequence grants (48). If a slot frees: component-const translator rewrite (87, large).
- **Deliberately not scheduled:** `<md>` (deferred by ruling); auth / tenant / DB `protect` / `<api>` (security-bearing — each needs a design brief reusing the proven path); scrml:data (needs validators + stdlib param typing first); untyped receivers (65) and DB (60) are gated on SQL row typing (multi-day, security floor).
- **Coverage-doc drift to fix in passing:** §42.2.3 marked BUILT but markup `given @x :>` refused (4 cases); §57 wire typing BUILT/PARTIAL but 20 cases refused; `asIs` message cites §14.1.2 but its row is §14.7; 4 PARTIAL rows cite resolved gaps (lines 234/260/277/1398).

## 8. Lessons / process notes
- **Lane agents refuse `--no-verify` relayed by the PA.** The user CLAUDE.md requires *explicit user authorization* to skip the hook; #2214's agent declined the PA's relay of the S485-speedups ruling and ran the full hook. To get the speed-up, either quote the ruling verbatim with its user-voice cite in the brief (may still be refused), or bryan adds a dated line to `~/.claude/CLAUDE.md` authorising `--no-verify` for scrml lane commits until access ends.
- **Auto-merge vs merge queue:** `gh pr view` shows `autoMergeRequest: null` once a PR is IN the merge queue; `gh pr merge --auto` then says "already queued". That is not a drop. Check `state` later.
- **Base ordering:** brief lanes that edit a file another open PR edits to "start from origin/main after #N merges (poll, bounded)". Two lanes started on stale bases anyway and rebased; check `merge-base --is-ancestor` at review.
- **Reviews keep finding fail-open mutants** the lane's own tests miss (#2203 owner=v.inst, #2206 Md/M3', #2212 m7). Keep "try two mutants of your own" in every review brief.
- **A review FIX-ROUND on SPEC text** caught two false normative sentences (#2204: `^{}` listed inert though refused; "nothing changes for impl#1"). Every SPEC clause must be checked against both impls before merge.
- **Host stall:** lanes went idle ~36 h (Dec 3 16:00 → Dec 5 03:50); cause unrecorded. Waiting lanes' poll loops died; nudge with SendMessage.
- Clean worktrees at wrap — done (only in-flight ones remain).
