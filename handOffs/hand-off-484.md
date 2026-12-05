# scrml — Session 484 (bryan · theRog) — WRAPPED

> S484 ran 2026-11-30 → 12-03. Profile A. At the next wrap, rotate this file to `handOffs/hand-off-484.md`. The S483 hand-off is `handOffs/hand-off-483.md`.
>
> - Board: `scrml-support/handOffs/active-sessions/S484-bryan.md`.
> - Rulings, verbatim: `scrml-support/user-voice-scrml.md` §S484 (5 entries; one is the Q1–Q5 batch; the template-hole ruling was revised). Take rulings into briefs from there, never from this file.
> - PA working ledger, with the fuller per-PR round history: `~/.claude/pa-ledger/scrml.md`.
> - Briefs: `~/.cache/scrml/review/s484-briefs/`. Reviews: `~/.cache/scrml/review/s484-<PR>*/review.md`. Lane notes: `~/.cache/scrml/review/s484-<lane>/`.
> - Delta-log: [4104]–[4118].

## 0. Where things stand
- **Policy holds.** Bootstrap only (`compiler/self-host-v2/`). impl#1 is frozen except the ruled carve-outs.
- **Main at wrap:** 72428b05d. Every S484 PR has landed; the last was #2176 (fede5ae94). One lane is still running (§1).
- **Bootstrap conformance:** PASS 917 / FAIL 3 / CRASH 0. Measured on the review heads for #2175 and #2192, identical to main. Not re-run at wrap.
- **The analyzer judges a render through any number of nested uses** (#2175). It uses a well-founded alternating fixed point with no depth cut, so the S483 HIGH gap is closed.
- **A bound `annotation-xml` `encoding=` works** (#2176). Its children are built in both contexts and the choice is made at run time. Content that would need a parser repair is refused at compile time.
- **lower is polynomial** on dense mutual recursion (#2178) and on live Star → kid fans (#2185, #2192). The lower half of residue-s480 item 5 is closed.
- **`scrml-boot` compiles on a 1 GiB stack** (#2190), which moves the deep-nesting limit past what fits in time and memory.
- **Test bundle cache** (#2179, #2180): a warm pre-commit hook takes 358 s at 10.3 GB, down from 480 s at 18.6 GB. Hook settings: `SCRML_HOOK_SHARDS=8 SCRML_HOOK_SHARD_MEM_MB=6144`, with at least 18 GB free. Lane cap 3.
- **Gaps file:** known-gaps heading drift is 0 (#2187). The windows-ratchet and `state.ts` share one marker parser.

## 1. In flight at wrap
1. **Lane s484-lower-usekey** (lower.scrml).
   - Brief: `~/.cache/scrml/review/s484-briefs/lane-lower-usekey.md`, plus #2192 nits D1–D3.
   - Branch `s484-lower-usekey`, worktree `.claude/worktrees/agent-a341b0b66558c8863`.
   - Commits so far: 111a39936 (declReach closure → Tarjan SCC; id-sorted DeclReach lookup), 016aa09d2 (useKey over the component-member loop; tests `lower-usekey-s484`).
   - Notes: `~/.cache/scrml/review/s484-lower-usekey/progress.md`. It was running mutant tests at wrap.
   - **Next PA:** if the agent died with the session, start a fresh agent from `progress.md` and the branch to finish, push and open the PR. Then run an S239 review on a frozen tree and merge.
2. Old open PRs left untouched: #1448 (s468-rulings-spec) and #580 (channel nested-program precedence).

## 2. Rulings this session (verbatim in user-voice §S484)
- **Q1–Q5 batch:** "your recs on all five, go".
  - Q1: constant-guard recursion is refused (measure the corpus first).
  - Q2: q22 is accepted.
  - Q3: a valueless attribute is `true` for a `boolean` attribute and an error otherwise.
  - Q4: a bound `annotation-xml` encoding is built in both contexts.
  - Q5: keep the marked-18 cross-check.
- **Q4 confirmed, and the §24.5 bound-encoding sentence approved:** "approve the §24.5 sentence, keep both contexts".
- **Tooling:** the test-harness bundle cache was queued ("yes, queue it") and is built (#2179, #2180).
- **Template hole:**
  - First ruling: "Refuse at compile time", for a dynamic value inside an HTML `<template>`.
  - The PA had not mentioned the conflict with §52.8 and conformance case `ssr/i-ssr-each-client-rendered-author-template-pos` (`<template><ul><each …>` must compile).
  - Once told, the owner re-ruled **"Fix bootstrap at run time"**. This supersedes the refuse ruling. Cite `ruling:user-voice-scrml.md-S484-template-hole-runtime-fix`.

## 3. OWNER VETO LIST (PA-ruled this session; the owner may veto any item)
- **S484-unfold-union (#2175):**
  - The rule: where the alternating fixed point has two consistent answers, report their union. Rescue whole origins that main's depth cut dropped, and report a report tied between sites at every tied site.
  - Acceptance and rejection are unchanged from main. Extra reports appear only in programs main already rejects. The "every depth agrees" acceptance is retired.
  - Recorded in: the PR #2175 body, the resolved record of g-boot-analyze-unfold-depth-cut-s483, and the PA ledger.
- **S484-annot-template-narrow-refuse (#2176):**
  - The rule: a dynamic value inside an HTML `<template>` in the bound-encoding HTML position is refused at compile time.
  - Why: without the refusal, that page dies in Chromium where main renders it.
  - Status: INTERIM, until the run-time lane (§7 item 1) lifts it under the owner's run-time ruling.
  - Recorded in: gap g-boot-html-template-element-hole-crash-s484.
- **S484-bundle-cache-split-switch (#2179):**
  - The rule: `SCRML_TEST_BUNDLE_CACHE=0` turns off the harness cache only. `SCRML_BUNDLE_CACHE=0` turns off everything but is not suite-sized (4 of 8 shards time out).
  - The reviewer endorsed this. Gap g-boot-bundle-cache-executes-as-code-s474 is kept OPEN at LOW.
- **Carried from S483 §3:** #2134 si ∪ (sread \ cread) and #2139's two reports per `<*ph/>` still have no SPEC or gap label. The PA has yet to say where they should be recorded.

## 4. OWNER QUESTIONS
None new. The S483 batch was ruled (§2).

## 5. Landed this session
15 PRs plus 6 bot regens (#2174 #2184 #2189 #2191 #2193 #2194). Every code PR was S239-reviewed on a frozen tree, and the markers are in `docs/pr-reviews.md`. The changelog §S484 has the one-line summaries.

**Analyzer**
- ⭐ #2175: unfold without a depth cut (6 rounds). Six rounds took two HIGH regressions, a fail-open and an order-dependent report site out of the design before it landed.
- #2176: `annotation-xml` with a bound encoding, printer and analyzer (r0 plus 4 rounds).

**Lower**
- #2178: dense mutual recursion (r0–r3).
- #2185: Star fans (docs round).
- #2192: live-kid memo keyed by declaration, holding linked fields only.

**Tooling and docs**
- #2190: boot stack relaunch (4 rounds).
- #2179 and #2180: bundle cache.
- #2181, #2182 and #2187: gap-heading drift goes to 0.
- #2183 and #2186: the windows-ratchet uses the shared marker parser.
- #2188: coarse clock and gap currency.
- #2177: ruling cites.

## 6. Gaps filed / resolved this session (`docs/known-gaps.md`)
**Resolved:**
- g-boot-analyze-unfold-depth-cut-s483 (#2175)
- g-boot-printer-annotation-xml-dynamic-encoding-ns-s483 (#2176)
- g-boot-analyze-annotation-xml-dynamic-encoding-s484 (#2176 r2)
- g-boot-lower-dense-mutual-recursion-slow-s483 (#2178)
- the lower half of residue-s480 item 5 (#2185, #2192)

**Open, filed S484:**
- MED: g-boot-html-template-element-hole-crash-s484. Run-time fix ruled; also present on main.
- LOW:
  - g-boot-compile-stack-budget-s484 (INTERIM)
  - g-boot-printer-template-id-depth-quadratic-s484 (main is the same)
  - g-boot-lower-starfree-untested-s484
  - g-heading-marker-drift-blind-to-body-tail-status-s484 (6 body tails disagree)
  - g-boot-analyze-dense-mount-dag-slow-s484 (filed at wrap: ukd200 takes 207 s in analyze, the same on main)

**Still open from before:**
- g-boot-shared-graph-walk-residue-s480: the analyze half of item 5, a Star in `<form>`, and gkn12 with a form hangs.
- g-boot-analyze-slot-place-first-site-s483 (MED).

## 7. NEXT QUEUE (priority order)
1. **Run-time template-hole lane** (print.scrml / runtime.js, now unlocked). Owner ruling: run-time fix. The lane should:
   - make holes inside HTML `<template>` content work, as §52.8 and impl#1 do;
   - cover the conformance case `ssr/i-ssr-each-client-rendered-author-template-pos`;
   - cover the residual declaration-renders and slot-content paths, and probe c1 from the #2176 r4 review: a component `<slot/>` with a hole-bearing template written inside annotation-xml;
   - then lift #2176's INTERIM narrow refusal (`mkEncTplHoles` / `mkTplHoles` / `mkTplHole`);
   - fix the LOW-1 typo "It and refuses".
2. **Finish s484-lower-usekey** (§1), then review and merge it.
3. **Q1 constant-guard refuse** (analyze; measure the corpus first). Then **Q2 accept q22**, then **Q3 valueless attribute**.
4. **Analyze half of residue-s480 item 5:** a Star in `<form>` is exponential in `validatorPass` `gatesIn` / `formsIn` (sfan20x2 takes 913 ms), and gkn12 with a `<form>` hangs for more than 120 s on main.
5. **g-boot-analyze-dense-mount-dag-slow-s484:** profile ukd100 / ukd200 first.
6. **g-boot-analyze-slot-place-first-site-s483** (MED).
7. **#2139 two-reports label** and **#2134 label**: record each in SPEC or in a gap (§3).
8. S483 §7 items 4–14 carried: attr-always-cell capable fix, derived-cycle cross-instance, star-arm read/write in render, each-row INTERIM residue, flow discharge, shared-instance reach-hoist fn half, R1 SPEC examples / hard-form debt, printer time on an unguarded fan, kaf ~N³, kn8.
9. **Text nits:**
   - #2190 NIT-1: document that a marker `=1` is accepted as a pid (container PID 1).
   - #2188 F1: bundle-cache.js:228 "stamp file" → stat-snapshot equality. F2: the new gap names heading slugs, not `@gap` ids.
   - #2185 N1 "linear" → "polynomial n^2.3"; N2: the rdia range.
   - #2192 D1–D3, if the usekey lane doesn't fold them in.
   - Known-gaps body notes: G-EMITTED-JS-NEVER-MINIFIED (resolved S459) and the G-SPA-RUNTIME-GZIP "--minify no-op" paragraph.
   - analyze "item 3" nits.
   - deep2000 notes.
10. **Maps refresh** (`.claude/maps`, last refreshed at fa24c93bb, S483).

## 8. Lessons / process notes for the next PA
- **Auto-merge can drop silently.** #2192 sat for 2 days with `autoMergeRequest: null` and no `mergeQueueEntry`. After `gh pr merge --auto`, check that one of the two is set, and check again later.
- **Put every conflicting SPEC sentence and conformance case in the owner question.** The template-hole question first went out without §52.8, and the owner had to rule twice. Before asking, grep SPEC and `conformance/cases` for the shape.
- **A fixed point with subtraction is not monotone.** #2175 r0–r2 hung, failed open or depended on order. The design that landed computes definite faults (t) and possible faults (d) by alternation, with no subtraction during iteration. Tie-breaks must not depend on order: report at every tied site.
- **Measure cost against main, on the same shapes, in every review.** Reviews caught three cost regressions in passing chains: #2175 ringm, #2178 pfan, #2185 rdia.
- **The bundle cache is what made lane cap 3 workable.** If a hook OOMs, check the cache first (`SCRML_TEST_BUNDLE_CACHE`).
- **Clean up worktrees at wrap.** 36 finished worktrees had piled up. Remove each one only after checking that its head is in main and its tree is clean.
