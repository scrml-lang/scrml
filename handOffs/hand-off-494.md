# scrml — Session 494 (peter · AdiPDesk) — WRAPPED 2026-12-31

> Ran beside S492 (bryan, theRog, **LIVE at this wrap**), so this is its own file, as S491 was beside
> S490. `hand-off.md` keeps bryan's S490 text; only the `peter:` PICKUP line was repointed here.
> **S493 (peter, AdiPDesk) never wrapped** — it landed #2436 (`3c6...`) and #2462 (`aa0...`) and stopped;
> its residue is folded in below rather than left for a third session to rediscover.
> Scope: impl#1 (`compiler/src`) adopter-issue and silent-bug fixes, test-infrastructure, gap filings.
> Nothing touched in `compiler/self-host-v2/`, SPEC, `fix-s66.js`, #2411, #2422, #2423, #2447.

## ⏭ NEXT-SESSION PICKUP (peter)

1. **#2437 (draft, head 9502b6f5b) — now UNBLOCKED; rebuild it.** `@m["k"] is not` with a string key in
   a `when` body tests `=== null`, so a missing key counts as present. It was held all of S491–S493
   because main's wrong "never missing" was masking raw map reads beside it. **#2473 removed that mask.**
   Rebuild on current main and the PR's own run-time map wrapper should disappear; re-measure the two
   carried findings (the HIGH `const missing = @m["zz"] is not` → `if (missing && !@bans["u1"])`
   DENY→ALLOW, and the MED newly-refused `[xs[0], xs[1]] = [xs[1], xs[0]]` / `(o["a"]) = 3` /
   `for (o["a"] of xs)`) against the new base before touching code.
   **⚡ RE-MEASURED 2027-01-01 on main `d2129c039` — the "it may already be gone" hypothesis is
   FALSIFIED. #2437 is a REAL REBUILD, still needed.** Bite-test: #2437's own test file
   (`compiler/tests/unit/is-not-literal-key-in-text-s491.test.js`) run against UNMODIFIED main, with
   `rewrite.ts` untouched → **26 fail / 15 pass of 41**. The headline failure is the silent-wrong
   itself: `if (@m["zz"] is not) @r = "T"; else @r = "F"` yields **"F"** where JS says "T" — a missing
   key still read as PRESENT. #2473 fixed the bracket-native READ; #2437 is a different locus
   (`codegen/rewrite.ts`, the `is not` segment lowering over literal-masked text), so the mask removal
   did not reach it. The 15 that pass are what #2473 covered. Failing classes, for the rebuild brief:
   `@m["gone"]`, `@m['gone']`, `@m[\`gone\`]`, `@m["p" + "q"]`, `@m["x is not"]` (a key CONTAINING the
   operator), nested `o[o[o[o["gone"]]]]`, computed `o[o["n"] is not ? "gone" : "p"]`, call operands
   `f("gone") is not` / `f("p") is given`, `g("z")["gone"]`, regex `/zz/.exec("a") is not`, whitespace
   or a comment before `is`, the server pipeline, read-once (§42.2.4), and **300 seeded conditions
   disagreeing with JavaScript**. Do not re-derive this: the profile is the brief.
   **✅ BUILT 2027-01-01 — `s494-is-not-operand-extent`.** Dispatched to the codegen engineer in a
   worktree and landed: the fix reads the operand's real EXTENT
   (`compiler/src/codegen/is-operand-extent.ts`) instead of enumerating shapes, so quoting variant,
   nesting depth, call-vs-index-vs-member, regex base and comment-before-`is` became one question
   answered once. #2437's suite **41 / 0**; conformance identical on both trees; the ledger entry is
   marked resolved. **#2437 itself can be CLOSED as superseded** once this lands. Four findings came
   out of the rebuild and are filed — one **HIGH** the PA re-verified independently (a map METHOD in
   the text path emits a raw call and the statement silently dies) plus two MED and a LOW — and
   **§42.2.4 needs bryan’s ruling** on whether `is given` on a bracket operand stays refused.

2. **bryan's MED on #2436 — ROUTED, waiting on him. Do not build it.** Traced locus
   `compiler/src/imported-engines.ts:134`:
   ```ts
   if (out.size > 0) for (const name of cellNamesDeclared(expandedNodes)) out.delete(name);
   ```
   It deletes the engine entry **by NAME over the POST-EXPANSION tree**, so a cell an inlined component
   body contributes deletes the *importing page's own* engine entry, and the page's `rule=`-forbidden
   writes go unguarded. Reproduced with a control and a negative control (§below). All three fix
   directions move the language surface (newly-rejecting / newly-rejecting / semantics-changed), which is
   why this is his call and not ours — the HARD BOUNDARY, not a capacity dodge.

3. **Review debt: 9 OWED, every one of them bryan's by measured partition — do NOT clear them.**
   #2453 #2444 #2414 #2398 #2409 #2416 #2419 are ALREADY marked by his **OPEN #2463**; #2459 touches
   `compiler/self-host-v2/` (his live `s492-ci-flakes` lane works the same file) and #2423 is bootstrap
   parse hygiene at r7. Marking any of them duplicates his review and conflicts his PR. **Check for an
   open PR already adding markers before writing one.** ⚡ And the floor is **1, and self-referential**:
   a markers-only PR owes its own marker, so clearing it with another markers-only PR owes another,
   forever. Break it by BATCHING the marker into a PR that carries other content — which is what the
   re-wrap PR did for #2478. See §6. (Scan-depth caveat: see the `review-debt.ts` note in §Friction.)

4. **Two leftover inline junction copies** at `compiler/tests/integration/corpus-emit-differential-exit-codes.test.js:128` and `:604` — #2470 centralised the rest into `compiler/tests/helpers/fs-links.js`; these two were out of its blast radius.

5. **`pre-commit — the trigger list…` wants a declared `{ timeout }`** (load-flake, not a class member).

## 0. Where things stand

- **Policy holds.** impl#1 frozen except ruled carve-outs; no `--no-verify`. Merge authorisation was
  given for THIS session only ("i will be on/off afk, so approving merging on green") — **ask again.**
- **Merged S494 (9 PRs):**
  - **#2466** `7e49b6846` — text that shows an imported engine follows it (supersedes #2441).
  - **#2467** `9deec89f9` — file the #2436 review MED, retire a stale entry, narrow a carried one.
  - **#2470** `a4f10a4f5` — close the EPERM-junction + EBUSY-teardown classes reddening the local gate.
  - **#2471** `cf861a7cf` — a brace inside a string in a lifted function body is content (supersedes #2468; adopter issue #2334).
  - **#2473** `4d0f06ca3` — a typed map's `@m[k]` is a map read in every position (§59.6). *(See §1.)*
  - **#2474** `6c38ecfa8` — two gap filings, verification status kept distinct per entry.
  - **#2475** `73ec14572` — the S494 wrap docs (this file, the delta-log, the repointed PICKUP bullet).
  - **#2477** `de66c38fb` — S494 review markers, debt 21 → 14. *(See §6.)*
  - **#2478** `f3f53ebdd` — review-debt sweep 17 → 9, the remainder bryan's by partition. *(See §6.)*
- **Closed as superseded, not merged:** #2441 → #2466 · #2425 → #2468 → #2471 · #2468 itself.
- **Adopter issue #2334 COMMENTED, deliberately not closed** with landing SHA `cf861a7cf`: their exact
  trigger compiles now, but braces in template literals, regexes, comments and strings *outside* a
  function body still refuse, and the fuzz found two HIGH silent-wrong template defects. Closing it
  would have overstated the fix.

## 1. #2473 — the typed-map read fix (the session's main build)

**Governing sentence, quoted:** `compiler/SPEC.md:3638` — *"Map reads ARE bracket-native (`@m[k]` →
`V | not`, §59.6)."* Conformance restoration, toward the contract; no ruling needed.

**My briefed root cause was WRONG, twice, and that is the reusable part.**
- I measured and briefed *"the text path wraps the FIRST read and misses later/nested ones."* The lane
  falsified it: the split is per **statement kind** — a bare `@cell = expr` takes the structured path and
  lowers correctly, while a `const` or `if` in the same body falls to the text path. Statement ordering
  made it look positional.
- Round 2 then falsified the *substrate*: **three hand-copied assemblies of the engine emit-opts object**
  in `compiler/src/codegen/emit-engine.ts` (`fileEngineEmitOpts` :2264, one in
  `emitEngineOpenerEffectsForFile` :2298, one in `emitEngineMessageArmTable` :1294), each labelled
  *"mirrors the … opts assembly"*, **all three lacking the map/set names**. So all **four** §51 engine
  statement bodies were raw, not the one row the ledger recorded. The fix makes the two inline copies
  call the single builder (−41/+42): three definitions became one.
- `compiler/src/codegen/map-bracket-read-lowering.ts` is now the ONE definition of the §59.6 read rule
  for text paths. `mapVarNames` is an `EmitExprContext` field and *"NULL or empty → no map interception"*
  (`emit-logic.ts:299-304`) — that null-means-silently-off shape is what let four copies drift.

**The ledger entry was wrong in both directions.** Eight positions raw (`if=`, `show=`, `class:`, arrow
handler, block handler, `<each>` row `if=`, `<each>` row text, `<onTransition>`); four already correct —
**including the `when` body, which the entry claimed broken.**

**Verified on my own instruments, not the lane's numbers:** 12/12 positions and 8/8 multi-read/nested
shapes with zero raw reads · the exact previously-raw line now emitting `_scrml_map_get` · the lane's
34-test pin 34/0 · three executing engine browser suites 219/0 · 77 unit engine+map files 1420/0 · full
local conformance 1735/2178 pass, 443 xfail. Corpus: 5,285 files identical base-to-head; the one
write-target delta is the deliberate `o[@idx["k"]] = 7` case where the map read is the write's *key* —
a read, which §59.6 says must lower.

## 2. bryan's MED — the reproduction (turnkey for him)

| case | page's forbidden `@phase = .Done` from `Idle` |
|---|---|
| no component | GUARDED (1 guard site, 0 plain sets) |
| component declares `<phase>` | **UNGUARDED** — 0 guards, 2 plain sets, exit 0 |
| component declares an unrelated cell | GUARDED |

The negative control is what makes it a name-collision finding rather than "components break engines".

## 3. Gaps filed

- `g-test-guards-crlf-blind-comment-strip-s494` (LOW) — **PA-verified by execution.** Two test guards'
  comment strip is a no-op on every line of a Windows checkout:
  `compiler/tests/integration/s465-server-text-guard.test.js:106,108` splits on `"\n"` and then runs
  `line.replace(/\/\/.*$/, "")`, and JS `.` does not match `\r`. Verified in JS:
  `"...\r".replace(/\/\/.*$/, "")` returns the string **UNCHANGED**. ⚑ Carries an explicit warning that
  a Python transcription of this probe falsely clears it.
- `g-impl1-self-junction-under-project-root-not-refused-s494` (MED) — **explicitly labelled
  lane-measured, NOT PA-verified.** Kept distinct on purpose.
- **NOT filed, on purpose:** the lane reported `<onTransition>` at engine ROOT emits nothing, which would
  have been a HIGH. **It does not reproduce** — the hook body IS emitted in both placements. There is a
  real asymmetry (`E-DG-002` fires only at root), but proving the hook does not *fire* needs execution,
  not emission inspection, so filing it as described would have been a ghost. Recorded as
  not-reproduced with what was actually measured.

## 4. Friction / instrument defects found this session

- **`conformance/run.ts:1184` parses ONLY `--xfail-signature`.** `--filter block-grammar/brace-in-string`
  silently ran the whole 2,178-case suite. Third instance of the §8 silently-ignored-argument shape on
  this project.
- **`review-debt.ts --limit 1200` — its own prescribed remedy — returns HTTP 502.** `--limit 600` also
  502; `--limit 300` "unexpected end of JSON input". GitHub itself was healthy (REST, GraphQL,
  `gh pr list` all fine). Measured at `--limit 200`: 200 in scope / 187 recorded / **13 OWED — the same
  13 as the default 150 scan**, so the truncation is benign in the direction that matters.
- **Pre-push currency gate vs `facts.ts --check`.** The gate BLOCKS on a stale `docs/FACTS.md` while
  `--check`'s own message says a PR "should not commit a FACTS.md regen". The merge-blocking artifact
  wins: regen with `bun scripts/facts.ts --write` and commit it on any PR moving `compiler/src` LOC.
  (Third recording; it is in memory now.)
- **`origin` pointed at the pre-rename `bryanmaclee/scrml`.** Git followed the redirect so pushes worked,
  but `gh pr create` failed with "No commits between…". Fixed with
  `git remote set-url origin https://github.com/scrml-lang/scrml.git`.
- **My own `<onTransition>` probe was wrong, not the compiler** — it wrote `@phase` where `type Ph`
  auto-declares `@ph`. Both placements reported `E-STATE-UNDECLARED` until fixed. Recorded because that
  is exactly how a false "it reproduces" gets manufactured.
- **An undelivered cross-clone message.** bryan's S492 log says the post-merge S239 review of #2436 was
  *"Routed to Peter: `handOffs/incoming/2026-12-30-bryan-to-peter-2436-review.md`"*. That file is **in no
  commit on any ref**, not on `origin/inbox`, and not in the working tree — written to his clone, never
  committed. `inbox-debt` correctly reported 0 unhandled, so the debt tool was not at fault. Content
  recovered verbatim from `scrml-support/handOffs/active-sessions/S492-bryan.md:38`. ⚑ A routed-to-Peter
  line in a session log is not evidence the file exists.

## 5. Deliberately NOT done

- **`hand-off.md` not rotated.** S490's text stands; bryan's live S492 wrap owns that rotation. Only the
  `peter:` PICKUP bullet was repointed at this file.
- **Delta-log** — appended at this wrap via the wrap PR, so the merge queue serialises it behind bryan's.
- **S493 not wrapped as its own session.** S492 was live when S494 booted, so the deferral still bound;
  its residue is folded into this file instead.

## 6. POST-WRAP — the review-debt sweep (owner-requested AFTER the wrap above)

§§0–5 were already written when the owner said *"clean up the rest of the review debt."* Everything here
happened after them, so **where §6 and an earlier section disagree, §6 is the later state.**

- **Debt arc this session: 13 (boot) → 21 → 14 (#2477) → 17 → 9 (#2478) → 10 → 9 (the re-wrap PR).**
  Every merge creates its OWN marker debt, so the boot number is stale by wrap. Re-measure at wrap;
  never quote the boot figure at the end — this session quoted a stale one four times.
- **Cleared in #2478 after READING each diff:** #2475 #2477 (own wrap artifacts) · #2461 (bryan's S492
  markers PR, `docs/pr-reviews.md` +60 only, no code) · #2476 #2472 #2469 #2460 (the four bot regens —
  counter/percentage updates inside generated tables, no hand edit). **#2460's `FAIL 50→34` /
  `UNSUPPORTED 488→504` shift is regenerated output reflecting merged cases, NOT an edit** — do not
  reopen it as a regression.
- **#2462 got a real S239 pass, not a stamp.** It had never had an independent review (S493 landed it
  and stopped). `_userAsyncModuleOf`'s `mod.startsWith("/")` → `_pathIsAbsolute` is platform-correct,
  and the cross-drive guard is the part such fixes usually miss: win32 `path.relative` returns an
  **ABSOLUTE** path when the two sit on different drives, so a `./`-prefix would print
  `./C:/lib/lib.scrml`. **Executed:** the four touched integration files — 185 pass / 2 skip / 0 fail,
  611 expects. **Bite-tested:** reverting the fix in place fails exactly the gate it names (69 pass /
  1 fail, `E-ASYNC-STDLIB-IN-SYNC-CALLBACK names a user-module callee's module`), restoring returns
  70 / 0 with a clean tree. The PR's proof-claim holds **by execution, not by assertion.**
- **#2478's own marker is batched into the re-wrap PR** (`verdict=carve-out`) — the regress-breaking
  move, not a tenth markers-only PR.
- **⛑ A collision this session CREATED for bryan, already routed.** #2463 appends at EOF of
  `docs/pr-reviews.md`, where #2477, #2478 and the re-wrap PR have since appended, so it **WILL
  conflict**; and it now carries a **duplicate `pr=2436` marker**, because #2477 transcribed his review
  of it. His is authoritative, and `review-debt.ts` only checks presence — so the duplicate is
  redundant provenance, not a wrong record, and the count is not broken. He resolves it; we do not
  touch his PR. Note:
  `scrml-support/handOffs/active-sessions/2026-12-31-from-S494-peter-to-bryan-2463-conflict-and-2436-marker.md`.
- **Instrument note.** `review-debt.ts` intermittently 502s at `--limit 200`+ (GitHub-side — the graphql
  budget read 4930/5000, so it is not rate limiting) and **fails CLOSED**, printing *"review debt NOT
  verified this session"*. That is correct instrument behaviour: retry it, never trust a partial scan.
