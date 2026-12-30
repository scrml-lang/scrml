# NITs to fold into the next analyze.scrml / parse.scrml lane (from S239 reviews, all message-level)
- #2413 r1 (~/.cache/scrml/review/s490-2413rev-r1/): NIT-1 drop/annotate redundant `c != "E-META-001"` in namedConstructionReport (G1); NIT-2 pin probe a09 (`X.call.call(f, o)` balances no root; G8); NIT-3 G4/G6/G7 over-cut mutants unpinned (`Object.keys["call"](o, o)`); NIT-4 markup in a ^{} body drops every later fault in that body (same on main) — check known-gaps before filing.

## From #2422 r1 S239 (CLEAN) — carry to the next analyze.scrml / meta.scrml lane
- LOW-A: bare block-arrow param `xs.map((arguments) => {…})` / `ap((arguments) => {…})` reports E-ARGUMENTS on a ZERO-WIDTH span at `(` (r1 NIT-1 regression; parser span empty). analyze.scrml ~18446 resolveBlockLambda + ~18578 pspan: fall back to lam.span when empty (as eachNameSpan). Probes ~/.cache/scrml/review/s490-2422rev-r1/probes/n10-fnexpr-param.scrml, n11-fnvalue-bare-block.scrml; pin N10.
- LOW-B: meta.scrml fxBindName on `.PName` is the ONLY refusal for `^{ … match t { .A(arguments) :> 1 … } … }` — unpinned (mutant X7). Probe probes/m15-variant-binder.scrml. Add the arm binder to the "each meta binding site" test.
- NIT X6 (meta `given arguments` unpinned, m12b), X1 (param `log` gets built-in message if builtinFree dropped, e14), meta binding spans at statement, m05 double report, m06 spurious E-DG-002 on refused meta blocks.

## From #2411 r2 S239 (CLEAN) — carry to the next fix-s66 lane (written-sequence grants)
- LOW-1: pin (16) fix defeated by an earlier `"/*"` string in Y context (`const q = "/*"; return match s { .A :> w // - >\n v - > 2 else :> 0 }`) — written on main/r1/head; belongs to g-fix-s66-lift-trailing-code-unread-s490 class. Repro ~/.cache/scrml/review/s490-2411rev-r2/repro/rawq.mjs.
- LOW-2: mutants O1 (wsRunEnd over raw comment starts only) and O3 (`/*/` closes at once) unpinned except via flaky timing pin (9). Repro repro/o3o1.mjs, o1full.mjs — add direct pins on F and the blanked walk.
- NIT-1: buildAST tokenizer-override restore not in `finally` (recording wrapper stays installed after a throwing build; harmless now). NIT-2: §38w(9) timing pin flaky under load — widen headroom.

## From #2446 S239 (CLEAN) — carry to the next analyze.scrml lane
- After #2444 AND #2446 both merge: docs/bootstrap-spec-coverage.md §6.7.4 rule 4 row DEFERRED-RULED → BUILT, gap `—`; confirm g-boot-value-write-fn-param-known-set-s490 single record, status resolved.
- LOW-1: pin knownSetOf's "not in table → unknown" (three appliers visible / lambda-fed / visible → UNPROVEN on the middle; mutant O3). Repro ~/.cache/scrml/review/s490-2446rev/probe/p6.json o3-pure-lambda.
- LOW-2: pin a clock read through a known set (mutant O4 asValue); probe/p3.json clock-value/-init/-effect.
- NIT: pin empty-set for a fn with no call sites (O10); investigate O8 (typedT.kset never read?).
- INFO: cubic cost on long call chains (chain N=4000 530 s; base worse; not from kset) → later cost lane. perf/out.head.txt.

## From #2447 lane (fix-s66 grants) — follow-ups
- BOOTSTRAP vs SPEC: `xs = xs.slice(1)` — SPEC §66.12.6 rule 4 = front shrink (`shift`); bootstrap analyze classifies `replace`. SPEC is normative → bootstrap analyze lane fixes its classifier; then fix-s66 can stop refusing it.
- fix-s66 follow-ups: push→append / unshift→prepend rename rule; read impl#1's tableFor expansion (9 cases); engine `audit @x` (6); gap g-fix-s66-locked-tape-element-write-through-binder-s490.
- CLI: one `^{}` anywhere in a scanned tree refuses every tape → narrow to the import closure (as the int/number decision does) — owner/PA call.
- NIT-1 proper fix in ast-builder.js (restore in finally) — impl#1, Peter's lane.

## From #2447 r1 S239 (folded into s490-fix-s66-grants-r2): HIGH when-body same-kind collapse; MED non-cell receiver TC_CONSUMED; LOW arrow nested; LOW order tie; NIT newline inExpr; NIT P05–P08 pins. Not done by reviewer: lane sweeps re-run.

## From #2423 r3 lane: D2 analyze follow-up (after #2450 lands): resolveLift skips the report when the operand is the parser's Recovered refused markup (arm blocks / lambda bodies double-report); also the lambda-with-refused-lift double walk in analyze. D3 owner-low: SPEC "line terminator" — do U+2028/U+2029 end a line (PA rec: yes, as ECMAScript) → unblocks NIT-3. (e) diagnostics-concat growth on thousands of cut generators.

## From #2450 r2 lane: D1 foreign block value typed Unknown though §23.2.4a says asIs by default — file a gap (g-boot-foreign-value-asis-default-s490) in the next analyze lane; carrying it would refuse foreign values at every typed sink.

## From #2450 r3 S239 (CLEAN) — for the next bootstrap analyze lane
- LOW-1: "refused by name" — member reads / methods / index of a `: asIs` local, a call result, or a rebound `let` get the binder's generic text, not §14.7/E-TYPE-030 (p/d6e, d6f, d6h, d6j, d6k, pm/e01 under ~/.cache/scrml/review/s490-2450rev-r3/). Name asIs in the binder's member-read refusal when the receiver is asIs-signed; widen the gap text.
- LOW-2: `let <c:int=(g())/>` E-DECL-TYPE-UNPROVEN describes the asIs local as "neither written nor determined" (p/m04-cell-typed-init.scrml).
- LOW-3: pin suppression precision + lift reset: p/u01-right-sibling-err.scrml, p/t01-bound-in-gather.scrml; kill mutants O14, O15, O06, O07, O11 (own/mutants.py).
- Theoretical: fixed-point bound 3N+2 with a long asIs chain → unknownWhereChanged keeps a stale type (unreproduced, pre-existing).

## #2423 r5 S239 FIX-ROUND (head 0a5bdec59) — NEXT SESSION, r6 direction
Review: ~/.cache/scrml/review/s490-2423rev-r5/ (own/, own2/, out/, mut-summary.txt). All three MEDs predate r5 (identical on r4) — whole-PR losses on WELL-FORMED input:
- MED-1 head continuing on the next line with no bracket open (`function* g()`⏎`-> Iterator<int> {`; multi-line generic; Allman `{`) cut at line 1 → okE lost (own2/s06, s12, own/r03).
- MED-2 code on the same line after the refused body's `}` swallowed (own/r01, own2/s01 s03 s10 s11).
- MED-3 paramListClose still cuts inside an author `{` in a param default lambda (own/r05).
- LOW mutants O3 O6 O8 O10 unpinned.
PA direction (6 rounds, each a new door of the same class — a hand-rolled token scanner guessing a generator's extent): close the CLASS. The refused generator's extent SHALL be exactly the extent the ordinary function-declaration parser gives the same text with `*` removed (head reader + body brace match on the proven path), then refused whole. Delete the bespoke line/cut heuristics (headLineEnd, declLineStart cuts, paramListClose stops) where the proven parse subsumes them; keep a bounded fallback only for heads the proven parser cannot read (malformed), and measure losses on that path alone. If that is not achievable in one round: narrow the PR to the parts that hold (function* refused once, <md> body, keptStmt) and drop the extent changes vs base.
