# scrml — Session 483 (bryan · theRog) — WRAPPED

> S483 ran 2026-11-26 → 11-30. Profile A. Rotate this file to `handOffs/hand-off-483.md` at the next wrap. The S482 hand-off is `handOffs/hand-off-482.md`.
>
> - Board: `scrml-support/handOffs/active-sessions/S483-bryan.md`.
> - Rulings, verbatim: `scrml-support/user-voice-scrml.md` §S483 (13 entries, three of them batches). Brief rulings from there, never from this file.
> - PA working ledger for the session (fuller per-PR history, review paths): `~/.claude/pa-ledger/scrml.md` (from the first "S483" line).
> - Briefs: `~/.cache/scrml/review/s483-briefs/`. Reviews: `~/.cache/scrml/review/s483-<PR>*/review.md`.
> - Delta-log: [4081]–[4103].

## 0. Where things stand
- **Policy holds:** bootstrap only (`compiler/self-host-v2/`); impl#1 frozen except the ruled carve-outs (endpoint, URL/CSS attributes, gate health, `scrml fix`). New impl#1 divergences are filed, not fixed (g-impl1-decl-invariant-unimplemented-s483, g-impl1-render-cycle-unimplemented-s483).
- **Main at wrap:** 5386144dc (after #2167 and bot regen #2171). **#2168 and #2170 queued** (final rounds LAND; see §1) — the PA fills in the final SHA after both merge.
- **Bootstrap conformance:** PASS 917 / FAIL 3 / CRASH 0 as measured by the #2166 / #2167 lanes on their heads (S482 wrap: 851 / 3 / 0). Not re-run at wrap.
- **Q21 declaration invariants are built end to end** (lanes 1–3: #2120 #2128 #2143): parse + static checks, every-write checks, boundaries (server params, SQL rows, channel frames, client continuations), bind refusal + W-BIND-INVARIANT-FIELD, W-INVARIANT-SPLIT-WRITE. Owed: flow discharge and the INTERIM residues in §4.
- **Render path is bounded** (#2123, Q15a + Q14, 8 rounds): a time bound without yielding (~1000 ms) covers render effects, markup `^{}` and request settles. Q15b (#2150): unproven host calls refused in value positions; a `fn` `<host>` binding is proven.
- **§7.6 rule (b) secret classification now covers** program-body cells (#2121), component cells (#2125), unread component attributes (#2130); a dropped secret-free value still runs for its trap (#2134).
- **Self-render named** (#2139, 6 rounds): E-DECL-RENDER-CYCLE-STAR (always) / -USE (unconditional on every path).
- **Front-end hangs closed:** printer multi-self-use (#2160), analyze markup fan-out (#2162), fault repeats (#2166), slot content per namespace context (#2167, printer) and per context in the analyzer (#2170, queued), lower gate reach (#2168, queued).
- **Lane cap 3** held, with a 4th light lane only at ≥20 GB free. Two Claude Code restarts and two `EAI_AGAIN` network drops killed agents; all resumed via SendMessage with no loss.

## 1. In flight at wrap
1. **#2168 lower gate memo** (branch `s483-lower-gate-memo`, head **e7ce03346**) — auto-merge queued (CI pending at wrap). r0 review FIX docs-only (memo exact: 3000-seed fuzz 0 diffs, shadow differential 0 mismatches; known-gaps conflict + slot-drop mutant unpinned) → r1 merged main, 5 pins; PA verified `lower.scrml` identical to the reviewed 12c36a513 → no re-review owed. Resolves g-boot-lower-gate-reach-use-fanout-exponential-s483. Dense mutual recursion NOT closed (§4 item 2).
2. **#2170 analyze slot context** (branch `s483-analyze-slot-ctx`, head **7d06b8032**) — r1 re-review **LAND** (`~/.cache/scrml/review/s483-2170-r1rev/review.md`). Auto-merge showed **not set** when this draft was written — PA: re-queue (`gh pr merge 2170 --auto -R scrml-lang/scrml`). Resolves g-boot-analyze-slot-content-one-context-s483; files g-boot-analyze-slot-place-first-site-s483 (MED) and g-boot-analyze-unfold-depth-cut-s483 (HIGH). F/U (cosmetic): matchFO Chromium claim; 2 duplicate `###` headings in known-gaps.
3. Old open PRs untouched this session: #1448 (s468-rulings-spec), #580 (channel nested-program precedence).

## 2. Rulings this session (verbatim in user-voice §S483)
- Q21 invariant syntax + write semantics (3 sub-decisions + flow-discharge follow-up) · Q15 + Q14 host calls on the render path / in `<request>` · Q15(b) lands with a purity marker → the marker is `fn`; `<effect>` / `<request>` keep refusing `fn` bindings.
- Component-body cell classified like a program-body cell · unread component attribute classified like a cell · dropped attribute values that trap: run secret-free ones.
- Invariant may read a compile-time-constant const · invariant over a derived field = check at the source · cross-update render bound = time without yielding.
- Batch (#2128 / #2129): drop `/` on number in Q8; const fold admitted; derived split (sibling = check at source, cell-tracking = PERMANENT E-CONTRACT-003); unread trapping init runs.
- `<each>` row construction checked at the source · invariant trap in a request continuation stays a trap.
- Self-rendering `<*f/>`: named error, always · self-mounting component: refuse unconditional · string growth past the engine limit: documented.

## 3. OWNER VETO LIST (PA-ruled this session — owner may veto)
Each was ruled by the PA under a governing owner ruling or SPEC sentence, labelled `prov=pa-ruled` where it touches SPEC.
- **S483-fault-once-per-use** — a recursive template's markup fault is reported ONCE per outer use with the shallowest "is used inside" chain (§24.5 item 1 "That fault is reported at the use"). Reading (#2170): **per foreign context** — a `<b>` that breaks out of svg AND of MathML is two faults, two reports. Recorded: SPEC §24.5 implementation note; known-gaps g-boot-analyze-recursive-fault-repeats-s483 (resolved) and g-boot-analyze-slot-content-one-context-s483 (resolved on #2170).
- **S483-attr-always-cell** — the bootstrap decides a field's mode once per declaration and counts every attribute as a cell, so a locked field reading an attribute is derived at every instance (INTERIM; over-refuses a06). Recorded: SPEC §66.9 rule 8 INTERIM note; gap g-boot-attr-always-cell-over-refusal-s483.
- **S483-derived-cycle-declared-graph** — a derived cycle through an attribute DEFAULT is refused at the declaration even where every use sets the attribute (cy01): §6.6.10 is a static rule on the declared graph, and the shared instance takes the defaults. Recorded: known-gaps g-boot-derived-cycle-component-fields-s483 resolved record (id label not in SPEC); review s483-2155 endorsed it.
- **S483-star-attr-useset-guard-refused (a13)** — a `<*f/>` cycle guarded by an attribute the use SETS (`<card sh=(false)/>`) is refused even where the guard is false at every level (§66.6.2 rule 1: every guard on an attribute is walked through). Recorded: SPEC §66.6.2 "Amendment S483 r4" note (id label not in SPEC); upheld by s483-2139-r4rev.
- **fn-chain purity (S483-fn-chain-purity)** — an invariant calling a `fn` that, directly or through the `fn`s it calls, reads a cell or an outer binding is refused at the call, naming the chain; an unseen callee is refused. Recorded: SPEC §66.13.5 (r1 of #2120 note).
- **Q8 extensions** — beyond the ruling's four kinds, an unproven tape length, a host-backed call and a run-time refinement check inside a construct are refused too (fail-closed reading). Recorded: SPEC §7.6 provenance "a trapping initializer inside a conditional construct" (prov=pa-ruled, lane s483-trapping-construct-init).
- **reset-is-write (S483-reset-is-write)** — a `reset(@c)` or `reset-on=` of a server-only cell is a whole-value write of the client shell, not a read. Recorded: SPEC §7.6 provenance "a reset is a write"; known-gaps g-boot-body-unread-cell-server-only-s482 record.
- **S483-mixed-mod-no-trap** — a `%` with a `number` operand on either side is not a trap site (result NaN, no trap); only an `int` result can trap. Recorded: SPEC §7.6 q8-fu2 provenance.
- **S483-render-bound-covers-markup-meta** — a runtime `^{}` block in markup or at body top is inside the render time bound. Recorded: SPEC §6.7.4 and §6.15.
- **S483-invariant-attr-server-only** — an invariant on a field whose value is a server-only attribute is refused, under S483-invariant-const-read ("a server-only const stays refused"). Recorded: SPEC §66.13.5 (r2 of #2128 note).
- **S483-every-path-mounts** — a use counts as unconditional when every branch of its construct mounts the declaration (directly or through renders that mount it on every path). Recorded: SPEC §66.6.2 rule 2.
- **S483-star-cycle-same-instance** — once a `<*f/>` cycle crosses a use, a guard on the NEW instance's own writable state ends it unless every branch leads back. Recorded: SPEC §66.6.2 rule 1 + amendments r2–r5.
- **#2134 si ∪ (sread \ cread)** — a dropped value is kept (and run for its trap) iff it reaches no binding in the server-only set or the server-read-not-client-read set; the cut is at dropped bindings, not server roots (deviation from the brief's drop-all, PA accepted). Recorded: PA ledger 2026-11-27 + print.scrml `clientNoInit`; reviewed s483-2134-r1rev (830 programs, 0 leaks). **No SPEC / gap label — PA to confirm where it should be recorded.**
- **#2139 two reports per `<*ph/>`** — when every own-state branch holds a `<*ph/>`, each site gets its own error (rule-2 per-site precedent). Recorded: PA ledger 2026-11-28; brief rev-2139-r2 item 3; s483-2139-r2rev found no duplicates. **No SPEC / gap label — PA to confirm.**
- **initB accepted as base** — shapes whose new instance's INITIAL state takes the branch leading back (initB, u01/u02/u03/u05/u09) compile and overflow at load as on base, under S483-star-cycle-same-instance; folded into the constant-guard owner question. Recorded: SPEC §66.6.2 "Amendment S483 r2" direction note; gap g-boot-constant-guard-recursion-s483.

## 4. OWNER QUESTIONS (batched, with PA recommendation)
1. **Constant-guard recursion** (g-boot-constant-guard-recursion-s483, LOW): a self-mounting render under a guard the compiler can decide at construction (`if=(true)`, an own `let` whose initial value takes the branch back — incl. initB) compiles and overflows at load. Rec: refuse when the initial/constant value provably leads back (same error family), corpus measured first.
2. **q22** (g-boot-star-own-arm-new-instance-guard-s483, LOW): `<*ph/>` in `ph`'s own arm as slot content of a new `<wrap>` that shows its slot only under its own state is refused though the render can end. Rec: accept (a new instance's own-state guard ends the cycle, as S483-star-cycle-same-instance already rules for direct uses).
3. **Valueless attribute** (g-boot-use-valueless-attribute-s483, LOW): `<card sh/>`. Rec **(a)**: a valueless attribute is `true` for a `boolean` attribute, an error otherwise.
4. **Dynamic `encoding=` on `annotation-xml`** (g-boot-printer-annotation-xml-dynamic-encoding-ns-s483, LOW): content is built as MathML even when the value is `text/html`. Needs a ruling (refuse a dynamic `encoding=`, or build both contexts).
5. **Retired-forms gate cross-check cost** (optional): commonmark.js is the primary reader, marked 18 the cross-check (#2140); the cross-check was KEPT (0 real-world cost). Rec: keep.

## 5. Landed this session
29 PRs (+ the S482 wrap #2118) + 24 bot regens (#2117 #2119 #2122 #2124 #2127 #2131 #2132 #2135 #2137 #2138 #2141 #2142 #2145 #2147 #2151 #2152 #2154 #2156 #2157 #2159 #2163 #2165 #2169 #2171). Every code PR S239-reviewed on a frozen tree; markers in `docs/pr-reviews.md`.

**Declaration invariants (Q21)**
- #2120 — lane 1: parse, scope, static checks (2 rounds; fn-chain purity).
- #2128 — lane 2: checked on every write; consts; derived split (4 rounds, security).
- #2143 — lane 3: per-type checks, server params, SQL rows, channel frames, client continuations, bind refusal, lints (3 rounds, security).

**Render path / host calls (Q14/Q15)**
- ⭐ #2123 — render time bound (Q15a) + Q14 request host-chain refusal (8 rounds).
- #2150 — Q15b: unproven host calls refused in value positions; `fn` `<host>` binding proven (4 rounds).
- #2144 — retired-forms-lint tree-wide tests get an explicit 60 s bound (unblocked the merge queue).

**Secret classification (§7.6 rule (b))**
- #2116 — S482 lane: shared instance constructed at its first body reference (R4); self-rendering `<*f/>` named.
- #2121 — program-body cell judged like a file-scope binding (Q20).
- #2125 — component-body cell. #2130 — unread component attribute.
- #2134 — a dropped secret-free attribute / cell value still runs for its trap (2 rounds, security).

**Q8 trapping init**
- #2129 — an initializer inside a construct that can trap is refused (INTERIM; 2 rounds).
- #2133 — literal repeat / pad counts can trap; `%` by a number does not. #2136 — `replaceAll` can trap; `number % int` accepted.

**Self-render and derived cycles (§66.6.2, §6.6.10)**
- ⭐ #2139 — E-DECL-RENDER-CYCLE-STAR / -USE (6 rounds).
- #2146 — §66.6.2 own-or-program/shared guard wording + gaps. #2148 — §7.6(b) / §63 / §66.6.2 text follow-ups (3 rounds).
- #2149 — a bare read of a sibling cell makes a locked field derived (§66.9 rule 3). #2153 — follow-up gaps + build record.
- #2155 — E-DERIVED-CIRCULAR-DEP among a component's fields (2 rounds). #2158 — #2150 r3 / #2155 r1 wording.
- #2161 — block-lambda params bind their names (#2155 regression). #2164 — E-CONTRACT-003 use-site wording; own-source type gap.

**Front-end hangs and namespace contexts**
- #2160 — printer multi-self-use recursion no longer hangs (2 rounds).
- #2162 — analyze markup walk memoized per use (2 rounds; r0 memo key collapsed decls → 6 fail-opens, caught).
- #2166 — a recursive template's fault reported once per use (2 rounds; r0 cut made dense recursion exponential, removed).
- #2167 — slot content built per reachable namespace context (3 rounds).

**Tooling / docs**
- #2140 — marked 18 + commonmark.js as the primary fence reader (2 rounds; r0 decoy-marker fail-open caught).
- #2126 — `.claude/maps` refresh to fa24c93bb.

## 6. Gaps filed / resolved this session (`docs/known-gaps.md`)
**Resolved:** g-boot-body-unread-cell-server-only-s482 (#2121) · g-boot-component-cell-server-only-s483 (#2125) · g-boot-component-attr-server-only-s483 (#2130) · g-boot-attr-forward-compile-exponential-s483 (#2134) · g-boot-invariant-write-checks-s483 (#2128) · g-boot-invariant-const-client-read-s483 (#2128 r2) · g-boot-invariant-boundaries-lints-s483 (#2143) · g-boot-request-host-call-s482 (#2123) · g-boot-render-host-call-hang-s482 (ruled; narrowed by #2123) · g-tool-retired-lint-marked-bump-s482 (#2140) · g-boot-star-self-render-s482 + g-boot-component-mounts-self-s483 (#2139) · g-boot-bare-sibling-read-not-derived-s483 (#2149) · g-boot-derived-cycle-component-fields-s483 (#2155) · g-boot-printer-multi-self-use-hang-s483 (#2160) · g-boot-analyze-markup-use-fanout-hang-s483 (#2162) · g-boot-analyze-recursive-fault-repeats-s483 (#2166) · g-boot-printer-slot-ns-depth-cut-s483 (#2167). On queued PRs: g-boot-lower-gate-reach-use-fanout-exponential-s483 (#2168) · g-boot-analyze-slot-content-one-context-s483 (#2170).

**Open (filed S483):** HIGH g-boot-analyze-unfold-depth-cut-s483 (on #2170). MED: g-boot-lower-dense-mutual-recursion-slow-s483 · g-boot-analyze-slot-place-first-site-s483 (on #2170) · g-boot-component-handle-value-reads-all-s483 (INTERIM) · g-boot-request-ring-if-arm-s483 · g-boot-request-ring-meta-set-s483 · g-impl1-decl-invariant-unimplemented-s483 (carried). LOW: g-boot-constant-guard-recursion-s483 (owner Q) · g-boot-star-own-arm-new-instance-guard-s483 (owner Q) · g-boot-use-valueless-attribute-s483 (owner Q) · g-boot-printer-annotation-xml-dynamic-encoding-ns-s483 (owner Q) · g-boot-attr-always-cell-over-refusal-s483 (INTERIM) · g-boot-derived-cycle-cross-instance-s483 · g-boot-star-arm-write-in-render-ill-formed-s483 · g-boot-star-arm-read-in-render-ill-formed-s483 · g-boot-use-site-value-cycle-stack-overflow-s483 · g-boot-dropped-value-trap-s483 (PERMANENT, ruled) · g-boot-print-refusal-no-span-s483 · g-boot-own-source-types-unchecked-s483 · g-tool-retired-lint-marked18-residual-s483 · g-impl1-render-cycle-unimplemented-s483 (carried) · invariant INTERIMs: flow-discharge, deep-stack-bound, position-writes, derived-field, each-row-construct, draft-form, nested-field, block-lambda, malformed-tail-cascade (all `g-boot-invariant-*-s483`). Also g-boot-trapping-construct-init-s482 (INTERIM refusal built; PERMANENT = branch-scoped declarations).

## 7. NEXT QUEUE (priority order)
1. **g-boot-analyze-unfold-depth-cut-s483** (HIGH) — a declaration reached in a foreign / `<select>` context only through >15 nested uses is not judged there (depth-16 `mkAtUse` / `mkStar` cut). Fix the same way as #2167 / #2170: least fixed point, no cut.
2. **g-boot-lower-dense-mutual-recursion-slow-s483** (MED) — review sketch: a global visited set for not-live entries only; live Star / kid entries keep the path check; prove by shadow differential (`~/.cache/scrml/review/s483-2168rev/review.md` §5).
3. **g-boot-analyze-slot-place-first-site-s483** (MED) — `<select>` placement judged only at the first `<slot/>` site.
4. **g-boot-attr-always-cell-over-refusal-s483** capable fix — decide attribute liveness from the uses.
5. **g-boot-derived-cycle-cross-instance-s483** — cycles through a use-site value and a handle.
6. **g-boot-star-arm-read/write-in-render-ill-formed-s483** — E-BOOTSTRAP-CORE-ILL-FORMED on a program `<*ph/>` in a component render.
7. **#2143 each-row INTERIM residue** (g-boot-invariant-each-row-construct-s483: call / derived source / render-time label).
8. **Flow discharge** (g-boot-invariant-flow-discharge-s483) — ruled, owed follow-up lane.
9. **shared-instance-reach-hoist function half** (g-boot-shared-instance-reach-hoist-s482).
10. **R1 SPEC examples → current language / P1 hard-form debt** (907 occurrences, from S482).
11. **analyze gatesIn / expansionBound** — residue-s480 item 5 (same shape as the #2168 memo).
12. **Printer time on an unguarded fan** (#2168 note).
13. **kaf dense all-fault ~N³** (6.4 s at N=24; #2166 r1 note).
14. **kn8 1.15–1.6× after #2168** (table scan; per-decl table tried, no gain).
15. **Text nits:** #2162 INFO "dense per file" comment · #2148 INFO-1 (`fnCalleesIn` follows only plain calls — cover "calls or names as a value" when fn values lift) · #2150 residue A1 (Locked message) · MkMemo quadratic list · MInline not memoized · 2 duplicate `###` headings in known-gaps · `scripts/state.ts` headingMarkerDrift off-by-one.

## 8. Lessons / process notes for the next PA
- **host-render-request-s483 45 ms stall check is a load flake** — retry the hook once before investigating.
- **`EAI_AGAIN` network drops kill every running agent at once** — resume each via SendMessage; nothing is lost.
- **Worktree branch-name collisions** — push with `git push origin HEAD:<branch>`.
- **A recursion cut plus a dep-check memo made dense recursion exponential** (#2166 r0: ke11 0.36 s → 84.5 s). Prefer dedupe over cuts.
- **Two PRs touching the same gap: whichever lands second must grep for silent duplicate records outside the conflict hunk** (#2167 / #2170 left an OPEN and a RESOLVED record with one id).
- **PA agreement is not a review.** #2150 r2: the PA agreed that constant seeds go unjudged; the r2 re-review found it wrong for a constant field given a LIVE use-site value. #2123 r7: auto-mode denied a merge of an unreviewed text round, correctly.
- **Stop rule for long fix chains** (#2123): if a re-review finds only shapes no worse than base, land with honest text + gaps rather than loop.
