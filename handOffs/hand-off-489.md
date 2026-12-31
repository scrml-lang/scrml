# scrml — Session 489 (bryan · theRog) — WRAPPED 2026-12-20

> S488 + S489 ran 2026-12-10 → 12-20 as one long PA session. Profile A. The previous hand-off (S487 continuation) is `handOffs/hand-off-487-cont.md`. At the next wrap, rotate this file to `handOffs/hand-off-489.md`.
>
> - Rulings + PA-ruled veto list, verbatim: `scrml-support/user-voice-scrml.md` §S488 and §S489 ("PA-RULED (veto list) — S489").
> - Backlog: **`handOffs/s487-folded-next.md`** (in-repo; every S489 review's LOW/NIT residue is a dated OPEN section near the end).
> - Briefs: `~/.cache/scrml/review/s489-briefs/` (lane `*-full.md`, review `rev-*.md`, `common-rules.md`). Lane/review artifacts: `~/.cache/scrml/review/s489-*/`.
> - Delta-log through [4380]-ish: `handOffs/delta-log.md` (`bun scripts/delta-lint.ts`).

## ⏭ NEXT-SESSION PICKUP

- **peter:** S491 wrapped 2026-12-25 beside a live S490. Start from `handOffs/hand-off-491.md` (its own PICKUP block): finish #2436, then the raw typed-map reads, then #2437; #2441 follows #2436.
- **bryan:** S490 was live at this edit and writes its own hand-off. Until then this file is the S489 text below; the S490 board entry in scrml-support is newer.

## 0. Where things stand
- **Policy holds.** Bootstrap only (`compiler/self-host-v2/`). impl#1 frozen except ruled carve-outs; `scrml fix` (`compiler/src/commands/fix-s66.js`) under S480 Track M. No `--no-verify` (S485 grant expired 12-10). S239 adversarial review on every compiler-source round.
- **Bootstrap conformance:** PASS 1032 · FAIL 44 · NOT-TWINNED 557 · UNSUPPORTED 469 · CRASH 0 (post-#2391). Exact number: bot-regenerated `docs/bootstrap-conformance.md`.
- **Merged S488–S489 (~45 lane PRs + bot regens), #2319 → #2394.** Highlights:
  - S488 rulings: health route GET/HEAD, E-BIGINT-NOT-IN-SCRML, engine-scope text, §63.4 (#2319, #2323); analyzer name-collision family / own-type graph / O19 (#2321).
  - fix-s66: S488 rulings (#2320), component bodies fail-closed (#2325), follow-ups (#2356), opt-in `--boot-reads` bootstrap reading of §66 declarations (#2346, ruled "adopt the spike as opt-in").
  - Reserved type words `struct int number string bool` incl. re-exports and local export aliases (#2342, #2358); single-in-single → E-DECL-SINGLE-REDUNDANT (#2337).
  - **S489 "not scrml" rulings:** `new`, `Promise` as a type, run-time-keyed objects — SPEC (#2369, #2378), retired-forms ledger + SPEC examples (#2388), bootstrap parse E-NEW / E-PROMISE / §7.2.1 codes (#2375, #2386), analyzer E-DYNAMIC-KEY-NOT-IN-SCRML (#2380, #2385, #2391, #2394).
  - Conformance migrations: 116 `<db>`-body cases, stale cases (#2347, #2350, #2362, #2371, #2382); grader order (#2343).
  - Parse: multiplicity through markup, unary/delete/void/new/regex/spreads read (#2351, #2353, #2359, #2366).

## 1. In flight at wrap
- **#2393** (s489-parse-i, #2386 follow-ups) — S239 **FIX-ROUND**, HIGH-1: `new` in a template slot inside `^{}` loses its only report (3 programs compile CLEAN). r1 DONE, pushed @ d7a70b5e3 (S239 r1 re-review OWED — see §1a). Direction: the parser's E-NEW is never dropped on token evidence; meta's fNew replaces it only when it actually visits the `^new` node. Brief: `s489-briefs/parse-i-r1-full.md`. **Do not arm until an r1 S239 re-review is CLEAN.**
- **#2368** (s489-fix-s66-fu3) — r5 S239 **FIX-ROUND**: two HIGH, both pre-existing on every base (not new writes): regex after a control `)` (`if (s) /"/…`) misread by every text reading; `~{ test }` bodies are code outside every region. Five rounds of text readings each lost to one more misread. r6 direction: add impl#1's own AST as the authoritative binder reading (union, fail-closed; parse failure/timeout refuses), plus a regex-anywhere reading and test bodies as regions. Brief: `s489-briefs/fu3-r6-full.md`. r6 status: SEE §1a. **Do not arm until an r6 S239 re-review is CLEAN.**
- **s489-analyze-m** (#2394 LOWs L1–L6/N1/N2, message-level) — stopped at wrap before any item began; no branch kept. Re-dispatch from `s489-briefs/analyze-m-full.md` (base origin/main once #2394 merged); items in folded-next "#2394 review LOWs". Lane note: a bailed hook leaves untracked `compiler/tests/**/_tmp_*` dirs that break the next run (s466-server-param-defaults "table t already exists") — delete them.
- Old open PRs left untouched: #1448, #580.

### 1a. Lane checkpoints at wrap
- **#2368 r6 — PARTIAL, pushed** (origin/s489-fix-s66-fu3 @ 844dd19e9, hook PASS 61353/0). Built: `astArmBinders(ast)` (impl#1's own tree — every identifier in any arm pattern/binding, misparsed match bodies, rawArms via impl#1's own splitters, masked `__scrml_match_*` strings, markup `<match>`, `given` rebinds, raw-held text from the first `match`/`!{`), `~{ }` test groups as code regions, `regexAnywhereStarts` in maybeLit. No new parse. On the reviewer's 81 files: 0 new writes vs all 5 bases; all 25 h1-* + n-TZ / nb-TB / nb-TT refused; controls still write. **Owed before S239 r6:** (1) tests pinning h1-* (N,B,T,L,S × twin), p-ml-cont-crlf, p-linelit-tick, n-TZ/nb-TB/nb-TT + controls, and an AST-only shape; (2) full 429×14 sweep boot 0/1 on an exact-commit tree; (3) corpus dry-runs vs 5 bases — the AST reading may over-refuse (words in pattern strings, guard names, `<Some(v)>`); (4) linearity; (5) ≥8 mutants incl. item-1-alone; (6) `}` regex-start in blankCodeText; (7) PR body "r6" section. Lane notes: `~/.cache/scrml/review/s489-fix-s66-fu3-r6/progress.md`. Resume with a fresh lane from that branch; brief `s489-briefs/fu3-r6-full.md` + this list.
- **#2393 r1 — DONE, pushed** (origin/s489-parse-i @ d7a70b5e3, main merged in; hook PASS 61949/0). Design (a): the parser's E-NEW is made for every `new` and never removed by the parser; meta fNew, only on visiting a `^new` mark, reports E-META-001 at the callee; the driver (`slice-m2/lowered.js` → `parse.withoutMetaJudgedNew`) drops an E-NEW only when an E-META-001 stands at that construction's callee — so a mark meta never visits keeps its E-NEW. Closes HIGH-1, LOW-1, LOW-2. Lane: 0 newly accepted vs main on 315 probes + corpus 5603; conformance identical; mutants: R10/R13/R16/R4/R8/R9/R12/R14 + 16/17 new killed, R15/R11/N9 argued equivalent. **Watch in the S239 r1 re-review:** the driver drop is a TEXT match between two reports (callee right after `new`, only whitespace/`(` between) — the clean channel (meta hands back replaced offsets) needs analyze.scrml's TypedProgram; attack that match (a different construction whose callee starts at the same text offset? multi-file?). Residual: E-COMPONENT-035 not reported when a child's `new` is replaced (same as main). Freeze d7a70b5e3, brief from `s489-briefs/rev-2393.md` pattern.

## 2. Rulings this session (verbatim in user-voice §S488 / §S489)
- S489 owner: "adopt the spike as opt-in; single-in-single per your rec"; "reserve struct, per your rec"; "int too, same rule"; "number, string and bool too, same rule"; "refuse re-exports"; "close it, and local aliases too, per your rec"; "I gotta say, I don't like any of these questions. new, promise, these are javascript messes" → `new` / `Promise` types / dynamic keys OUT; "yes, and rewrite the rest as scrml examples"; "all per your rec" (A–F).
- **PA-RULED (veto list, S489):** fix-s66-superset; engine-owner-revert; single-redundant-any-depth; fix-s66-at-exempt; fix-s66-boot-reads-keeps-superset; reserve-type-case-as-written; notin-eval; new-host-target; dynamic-key-code; meta-locals-runtime; **engine-under-program-cell-state-child** (new at wrap: #2380 LOW-4 derivation). (RETRACTED: not-signed-operand.)

## 3. OWNER QUESTIONS (open, each with a PA rec)
1. **`arguments` as a binding name.** Rec: ban it.
2. **`~` operator** — §32 owns it. Rec: strike it from §14.8.9.
3. **Typed arrays with `new` out** (no constructor). Rec: INTERIM `from`/`of` statics; PERMANENT a fixed-width numeric tape.
4. **A user type named `Promise`.** Rec: refuse it (the parser already reports E-PROMISE on it in union / `waiting` positions — #2393 residual).
5. **`arguments` directly in an inline-handler block** (E-SCOPE-001 today; an arrow in the same handler gets E-ARGUMENTS-NOT-IN-SCRML). Rec: E-ARGUMENTS-NOT-IN-SCRML.
6. **HTTP response with status/headers once `new Response` is out** (§34 E-PROTECT-005 / §40.3.5 / 11 protect conformance cases) **+ a regex form** (§50.10.1 `new RegExp`). Rec: a scrml response form; INTERIM a `<host>` binding.
- Older: S487 §3 Qs — see `handOffs/hand-off-487-cont.md` §3 and user-voice §S488 for which were ruled (Q2/Q5/Q8/Q10 S488).

## 4. PA misses (lessons)
- **Lane measurements were false three times** (#2368 r3 sweep imported HEAD from its own worktree; r4 "0 NEW-WRITE" false; #2386 "24/24 mutants" and #2393 "41/41" did not reproduce — reviewer killed 6/16). Fix: every review brief says "re-measure on exact commits; verify each harness import path is that tree's own".
- **Whack-a-mole on #2368** (fix-s66 arm binders): r1–r5 each closed one instance of "a misread hides a binder". The PA should have redirected to impl#1's own AST after the second sibling, not the fifth.
- **Removed a frozen review tree too early** (s489-2393rev) — harmless (the r1 review re-freezes), but remove review trees only after the PR merges.
- Auto-merge sometimes did not register on the first `--auto` call — always confirm with `gh pr view N --json autoMergeRequest`.

## 5. NEXT QUEUE (one lane per compiler file; cap 3)
- **Finish in flight first:** #2393 r1 → S239; #2368 r6 → S239; s489-analyze-m → resume from its branch/progress.md.
- impl#1 buildAST hang (`return match s { .Pair(")", fn("x", v) :> 1 else :> 0 }`; also after a `\r` in a `//` comment) — check the impl#1 carve-out policy first.
- Retired-forms detectors for new-expr / promise-value / this-expr / with-stmt (#2388 follow-ups); `bigint` ledger row.
- fix-s66 timing pins → op counts; impl#1 / fix-s66 meta-local gaps; pre-existing `blankCodeText` quadratic on one line of unclosed quotes.
- Remaining folded-next OPEN sections (#2380, #2382, #2385, #2386 residue, #2394 LOWs).
- Apply owner answers to §3 when they come.
