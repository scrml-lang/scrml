# scrml — Session 494 (peter · AdiPDesk) — WRAPPED 2026-12-31, RE-WRAPPED 2027-01-01 (§§6, 7)

> ⚠ **§7 is the LATEST state.** Two stretches of work landed after the original wrap; where §§0–5
> and §7 disagree, §7 wins. The PICKUP block below has been REWRITTEN, not appended to.

> Ran beside S492 (bryan, theRog, **LIVE at this wrap**), so this is its own file, as S491 was beside
> S490. `hand-off.md` keeps bryan's S490 text; only the `peter:` PICKUP line was repointed here.
> **S493 (peter, AdiPDesk) never wrapped** — it landed #2436 (`3c6...`) and #2462 (`aa0...`) and stopped;
> its residue is folded in below rather than left for a third session to rediscover.
> Scope: impl#1 (`compiler/src`) adopter-issue and silent-bug fixes, test-infrastructure, gap filings.
> Nothing touched in `compiler/self-host-v2/`, SPEC, `fix-s66.js`, #2411, #2422, #2423, #2447.

## ⏭ NEXT-SESSION PICKUP (peter)

1. **✅ DONE — #2437 rebuilt (#2491, `47907688e`) and the map-surface HIGH it surfaced closed (#2493,
   `f8e72ad22`). #2437 CLOSED as superseded.** Kept only as the trail: the `is not` fix reads the
   operand's real EXTENT (`compiler/src/codegen/is-operand-extent.ts`) rather than enumerating shapes,
   and the map/set surface now lowers in the text path through ONE generator shared with the
   structured emitter (`compiler/src/codegen/map-surface-lowering.ts`). Suites **190 / 0** on merged
   main. Do not re-open either; see §7.

   ➡ **THE LIVE NEXT ACTION, and it is NOT a text-path bug.**
   `g-impl1-map-method-on-non-ident-receiver-raw-both-paths-s495` (**HIGH**, open): a map/set method
   or `.size` whose RECEIVER is not a bare cell ident stays a RAW operation — **identically in a
   `function` body and in a `when` body, byte for byte**. `@nest["a"].has("b")` emits
   `_scrml_map_get(_scrml_cs_reactive_get("nest"), "a").has("b")` and `@r` is never written;
   `@s.intersect(@t).size` answers `undefined` on both paths, silently. Locus:
   `emit-expr.ts mapCellBareName` requires `objNode.kind === "ident"`, so a nested or call-result
   receiver is never classified as a map cell; the text pass mirrors that gate ON PURPOSE
   (`directCellGetterName`) because diverging would re-open the cross-path divergence #2493 just
   closed. Pinned both ways by §7 of `compiler/tests/unit/map-method-in-text-path-s494.test.js`.
   **This is now what blocks §42.2.4** — the #2493 unblock is PARTIAL: presence lowering is safe
   beside a direct-receiver method and still unsafe beside a nested one. bryan's routing note was
   amended to say exactly that (`scrml-support` `e87a3af`). Our lane to build once he rules — or
   buildable now on its own merits, since it is path-independent and needs no ruling.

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

3. **Review debt: RE-MEASURE IT; do not trust this line.** At the 2027-01-01 re-wrap it read **9**:
   **8 bryan's** (#2488 #2482 #2480 #2465 #2464 #2463 #2459 #2423) plus **#2493, ours**, which owes
   its own marker — fold that into the next PR carrying real content. Six were cleared inside #2493
   itself (§7). The original partition note follows and still explains WHY bryan's are his:
   #2453 #2444 #2414 #2398 #2409 #2416 #2419 are ALREADY marked by his **OPEN #2463**; #2459 touches
   `compiler/self-host-v2/` (his live `s492-ci-flakes` lane works the same file) and #2423 is bootstrap
   parse hygiene at r7. Marking any of them duplicates his review and conflicts his PR. **Check for an
   open PR already adding markers before writing one.** ⚡ And the floor is **1, and self-referential**:
   a markers-only PR owes its own marker, so clearing it with another markers-only PR owes another,
   forever. Break it by BATCHING the marker into a PR that carries other content — which is what the
   re-wrap PR did for #2478. See §6. (Scan-depth caveat: see the `review-debt.ts` note in §Friction.)

4. **✅ DONE (#2489, `51fdc3e3e`) — two leftover inline junction copies** at `compiler/tests/integration/corpus-emit-differential-exit-codes.test.js:128` and `:604` — #2470 centralised the rest into `compiler/tests/helpers/fs-links.js`; these two were out of its blast radius.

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

## 7. POST-WRAP — the map-surface arc (owner-requested after §6, LATER THAN EVERYTHING ABOVE)

§§0–6 were written before this stretch. **Where §7 and any earlier section disagree, §7 is the later
state.** Merged here: **#2493 `f8e72ad22`** (and, from the stretch before it, #2484 `d2129c039`,
#2487 `017c8d333`, #2489 `51fdc3e3e`, #2491 `47907688e`; #2483 closed, #2437 closed).

### What landed

`g-impl1-map-method-raw-call-in-text-path-s494` (HIGH) is **RESOLVED**. A map/set CELL's method or
`.size` in a string text path emitted a raw call on the runtime map's internal representation while
the FUNCTION path was already correct — the same source answering differently by position.

**Two failure shapes. The second was found by probing the class BEFORE dispatch and was not in the
gap entry:**

- a method CALL throws `.has is not a function`; the runtime subscriber **catches and logs it**, so
  the statement dies mid-way, the cell is never written, exit 0;
- **`.size` is a MEMBER, not a call** — nothing to trip over, so `undefined > 0` is `false` and the
  body **completes with a plausible wrong answer and no console error at all** (`NONE` where the truth
  is `SOME`). That is the case an author cannot notice, and it is now in the gap body.

### How it was built, and why it is not a mirror

The brief said *mirror the structured emitter*; the lane **declined**, on the grounds that a mirror is
the next drift, and rebuilt the seam so **both paths render through one generator**
(`compiler/src/codegen/map-surface-lowering.ts` owns the §59 tables; `emit-expr.ts`'s own table was
deleted and it now calls through). Wider blast radius than briefed, **reported rather than hidden**,
and backed by a zero-byte corpus differential. Two text positions the brief did not enumerate were
also raw — a quoted attribute template, and the UNPARENTHESIZED `class:flag=@m.has(k)` (Form-4
call-ref) while the parenthesized spelling lowered correctly. Two spellings of one directive
disagreeing; both fixed.

### Evidence, and one caveat that matters

- PA-verified independently on the branch **and again on merged main**: all six measured rows reach
  `fn`/`when` parity **with the right answer**, and a sweep of the whole emitted bundle for a
  surviving raw cell-getter method returns `[]`. Suites **190 pass / 0 fail / 680 expects**.
- Conformance **identical** to base (3,063 / 30 / 0, 450 xfail of 2,183). CI **18/18**.
- Corpus differential: 3,247 sources / 9,071 artifacts, **NO DIFFERENCES**. ⚠ **Read that honestly —
  the tracked corpus does not exercise a map-cell method in a text position at all, so it proves NO
  COLLATERAL DAMAGE, not that the fix works.** The suite's per-entry emission assertions are the
  witness. A differential over a corpus that cannot reach the changed path is an unproven gate.

### A lane claim checked and partly corrected

`g-impl1-when-body-same-line-statement-after-cell-write-dropped-s495` was filed as *"0 diagnostics"*.
Reading **all three** diagnostic fields shows `W-PROGRAM-SPA-INFERRED` and `E-DG-002` DO fire — the
claim survives only because they fire **identically on the WORKING two-line form**, so nothing
distinguishes the drop. More useful than the correction: **the detection already exists.**
`expression-parser.ts:3567` documents a *"statement boundary not detected"* guard, and
`captureTrailingContentWarnings` deliberately HOLDS it so `ast-builder` prints it only when nothing
handled the trailing statements — exactly this case. It reaches the **console**, never a diagnostic
field, and is wired for a §5.2.3 handler value but **not for a `when … changes` body at all**. So the
fix is smaller than *build a statement splitter*. Raising it to a diagnostic is **newly-rejecting** and
owes a migration measurement → bryan's.

### Six gaps filed, and the one that is the next action

4 HIGH + 1 MED + 1 HIGH map-free. The lead one is PICKUP item 1:
`g-impl1-map-method-on-non-ident-receiver-raw-both-paths-s495` — **path-independent**, so the
§42.2.4 unblock is **PARTIAL**. Three of the six are **map-free** defects found while narrowing this
one (the same-line drop; `set[K] = ["a"]` building a plain ARRAY so every membership test answers
false; `class:hit=@o.f` reading a cell literally named `"o.f"`).

### Naming divergence — recorded, deliberately NOT fixed

The lane named itself **S495** (branch `fix/s495-…`, six gap ids tagged `NEW S495 (lane)`) while the
session is registered **S494** (`hand-off-494.md`, `S494-peter-adipdesk.md`) — and its own test file
is `map-method-in-text-path-s494.test.js`. Both numbers are in landed artifacts. **Not renamed:** the
ids are merged, and post-hoc renaming costs more than it buys. Recorded here so a future boot grepping
EITHER number finds the whole arc. **The S495 gaps and the S494 session are one lane.**

### Still bryan's at this wrap

The §47.13 static-asset floor; §42.2.4 on a bracket operand (**now blocked on the non-ident-receiver
HIGH, not on the one #2493 closed** — his note was amended, `scrml-support` `e87a3af`); `is`
precedence vs `typeof`/arithmetic; the #2436 MED; and 8 of the 9 OWED markers.
