# progress — g-impl1-map-bracket-read-raw-outside-functions-s491 (S494 item 4)

(append-only; newest at the bottom)

## 2026-12-31T12:35Z — startup gate
- `pwd` = `/c/Users/poliv/Documents/GitHub/scrml/.claude/worktrees/agent-a26b8dfc4dd0786d5`,
  `git rev-parse --show-toplevel` equal, tree clean, branch `worktree-agent-a26b8dfc4dd0786d5`.
- `bun install` OK (222 packages). `bun run pretest` OK from worktree CWD —
  `samples/compilation-tests/dist/` repopulated (13 samples + todomvc) — fixtures verified present.
- Brief fetched via `git checkout FETCH_HEAD -- docs/changes/s494-map-bracket-read-raw/`, read in full.

## 2026-12-31T12:50Z — maps
- `.claude/maps/primary.map.md` Task-Shape Routing read. Load-bearing rows:
  - "`is some` / `is not` / `is .Variant` lowering" -> `codegen/is-predicate-lowering.ts`
    (`lowerPresenceCheck` structured, `lowerIsPlaceholders` STRING path at `rewrite.ts` :517/:2989) —
    named the two-path (structured vs text) split that turns out to BE this bug's shape.
  - "a bracket read on a map returning `undefined`" -> "ONE class with ONE cause: a lowering that only
    ever ran on one emit pass" — the right frame, wrong pass (that row is about client-vs-server).
  - "Parse, don't scan" (the `${…}`-slot row) — the project's standing discipline for any reader of
    expression TEXT. Decided the fix shape.

## 2026-12-31T13:10Z — reproduction (probe-s494.mjs, write:true, emitted app.client.js inspected)
RAW (defect) / ok (`_scrml_map_get`) on base `e39ca6432`:

| case | verdict |
|---|---|
| `if=` attr (`<p if="@bans[@k] is not">`) | RAW |
| `show=(…)` attr | RAW |
| `class:flag=(…)` attr | RAW |
| `if=(… || …)` attr, two reads | RAW (both) |
| arrow handler `onclick=${() => { @hit = @bans["u1"] is not }}` | RAW |
| block handler `onclick={ @hit = @bans["u1"] is not }` | RAW |
| arrow handler, two reads | RAW (both) |
| block handler, nested in `if` | RAW |
| `<each>` row `if=` | RAW |
| `<each>` row text interpolation | RAW |
| `<each>` row text, NESTED map chain `@deep["a"]["b"]` | RAW |
| markup text interpolation (top level) | ok |
| markup text, two reads | ok |
| markup text, nested map chain | ok |
| top-level `${ }` run, one and two reads | ok |
| named fn body, one / two reads / nested-in-`if` | ok |
| `when @x changes { }` one read | ok |
| `when` body, two reads | RAW (1 of 2 — the `const` decl) |
| `when` body, nested in `if` | RAW |
| `<onTransition>` body, single `@x = …` | ok (the brief's RAW row needs its multi-statement shape) |

Brief's population table REPRODUCED. The brief's "first read only" framing refines to:
within a text-lowered body, a statement that is a bare `@cell = expr` takes the STRUCTURED path
(correct); a `const` declaration / an `if (...) {…}` statement takes the TEXT path (RAW).

## 2026-12-31T13:30Z — locus traced (hypothesis: PARTIALLY held)
Instrumented `rewriteExpr` / `rewriteExprWithDerived` / `rewriteReactiveRefs` /
`rewriteAtCellAccess` / `emitIndex` with stack traces; ran the probe. THREE mechanical routes, not one:

- **R1 — AST path, ctx omits `mapVarNames`** (brief's hypothesis, CONFIRMED, different sites than
  guessed): `codegen/if-gate-condition.ts` `lowerDisplayToggleCondition` :102 (reached from
  `lowerMountToggleCondition` :336 <- `emit-event-wiring.ts` :1885) builds
  `{ mode:"client", derivedNames, synthCellKeys, requestIds }` — no map/set names, so
  `emit-expr.ts mapIndexRootName` returns null and `emitIndex` falls through to a raw index.
  Same omission in `codegen/emit-bindings.ts` `lowerClassDirectiveCondition` :408.
  Covers `if=` / `show=` / `class:`.
- **R2 — the CLIENT TEXT pipeline has no map awareness at all** (`clientPasses` in
  `codegen/rewrite.ts`): `emitEscapeHatch` (emit-expr.ts :5703, arrow handler bodies) and
  `emitExprField(null, raw, ctx)`'s string fallback (emit-expr.ts :1322, reached from
  `rewriteBlockBody` emit-control-flow.ts :2999/:3016 for block handlers and `when` bodies).
  `@m` -> `_scrml_reactive_get("m")` and the `[k]` is left verbatim.
- **R3 — `emit-each.ts rewriteAtCellAccess` :4952** (a bare `@ident` regex) via
  `rewriteIterValueExpr` :2274 — `<each>` row `if=` and row text interpolation.

Resolution of the brief's `emit-event-wiring.ts:767-780` contradiction: `mapVarNames` IS collected
unconditionally there, but it is merged into `engineExprCtxExtras`, which is used only by the DIRECT
`emitExprField` calls. `rewriteBlockBody` is handed `engineRewriteCtx` — a *different* object whose
`exprCtxExtras` never receives the map names, and which is `null` outright in a map-only file (no
`<engine>`). So: "that ctx is not the one the handler BODY uses". Both limbs of the brief's either/or
are true at once.

`rewrite.ts` is a text seam, as the brief guessed — but it contains NO map-bracket handling to fix;
the pass has to be added.

## 2026-12-31T14:20Z — the fix, in three commits (one rule, three wiring points)
- `a138bf556` NEW `compiler/src/codegen/map-bracket-read-lowering.ts` —
  `lowerMapCellBracketReads(code, mapCellNames)`. PARSES the already-JS-shaped text
  (acorn, through `string-equality-lowering.ts parseWhole`, newly exported so there is ONE
  reader of "is this text a readable JS tree") and wraps only genuine READ positions.
  Target-spine marking (`markTargetSpine`) excludes `AssignmentExpression.left`,
  `UpdateExpression.argument`, `delete`, `for-in`/`for-of` `left` and every destructuring
  pattern — descending the member chain's `object` but NEVER a computed `property`, because a
  key expression inside a target is a genuine read. Unparseable text returns UNCHANGED (never
  a new refusal). Wired as client **Pass 20** in `rewrite.ts`, keyed on a new per-file
  registry (`setMapCellNamesForRewriter` / `rewriterMapCellNames`, published by
  `generateClientJs`, carried by the existing `snapshotRewriterVariantFields` tuple, cleared
  at both `codegen/index.ts` reset points). CLIENT only — the server text path resolves `@m`
  to the request body, per `emit-expr.ts mapSetLoweringBoundaryOk`.
- `464e85223` `emit-each.ts` — the row lowerings (`rewriteAtCellAccess`,
  `lowerEachExpr`'s structured return) call the SAME definition.
  ⚑ Threading `mapVarNames` into the row's `emitExprField` ctx does NOT work:
  `rewriteIterValueExpr` has already replaced `@m` with `_scrml_reactive_get("m")`, so the
  ExprNode's chain root is a CallExpression and the name-set classifier cannot match it.
  Measured, not assumed — the ctx thread was written, measured still-RAW, and reverted.
- `a6100ed87` `if-gate-condition.ts` + `emit-bindings.ts` (+ the `emit-html.ts`
  `<match>`-arm caller, + `emit-event-wiring.ts ifGateEnv`) — `mapVarNames` / `setVarNames` /
  `orderedMapVarNames` now ride `IfGateLoweringEnv` and the class-directive ctx. This is the
  brief's predicted limb. Bonus in-class restoration: `if=(@m.has(k))` now lowers to
  `_scrml_map_has` instead of a `.has is not a function` TypeError.

### Post-fix matrix (same probe, same cases) — EVERY row `ok`
attr-if · attr-if TWO reads · attr-show · class: · arrow handler (1 and 2 reads) ·
block handler (1 read and nested-in-`if`) · when body (1 read, 2 reads, nested-in-`if`) ·
each row `if=` · each row text · each row text NESTED chain · onTransition ·
markup text (1, 2, nested chain) · top-level run (1, 2) · named fn (1, 2, nested-in-`if`).

Two cases stay "NO-READ-EMITTED", both PRE-EXISTING and unrelated to maps (identical on base):
`show="@bans[@k] is not"` in DOUBLE quotes emits no toggle at all (a quoted `show=` value is
read as a string literal); and `if=(@bans.has("u1"))` emits no bracket read because there is
none — it now emits `_scrml_map_has`, verified by reading the artifact.

## 2026-12-31T14:35Z — write-target hazard, MEASURED base-vs-head
`probe-s494-writes.mjs`, 9 shapes, base `e39ca6432` vs head, compiled with `write:true` and
diffed on both diagnostics and emitted text. `rm -rf compiler/tests/integration/_tmp_*` first.
EIGHT of nine byte-identical:
- `[xs[0], xs[1]] = [xs[1], xs[0]]` -> compiles, same emit, no diagnostic
- `(o["a"]) = 3` -> `E-CODEGEN-INVALID-LOGIC` (base and head)
- `for (o["a"] of xs)` -> `E-IMPL1-RULED-FORM-UNSUPPORTED` (base and head)
- `@m[k] = v` -> `E-MAP-BRACKET-WRITE` (base and head)
- the same write in a `when` body -> `E-CODEGEN-INVALID-LOGIC` (base and head)
- `@rows[0] = 9` on an array cell, `o["a"] += 2`, `delete o["a"]` -> same emit
ONE deliberate change: `o[@idx["k"]] = 7` now emits
`o[_scrml_map_get(_scrml_cs_reactive_get("idx"), "k")] = 7` — the map read is the write's KEY,
i.e. a READ, and §59.6 says it must lower. This is the evidence that the spine marking is
precise rather than blanket.

## 2026-12-31T15:30Z — the pin, and its BITE test
`compiler/tests/integration/map-bracket-read-every-position-s494.test.js` — 26 tests, a
position × shape PRODUCT, each asserted BOTH ways (the `_scrml_map_get(` call is present AND
no `_scrml_(cs_)?reactive_get("bans")[` survives) plus an acorn parse of the emitted client JS.
Head: 26 pass / 0 fail.

BITE-TESTED FOUR WAYS — a vacuous pin is worse than none:
1. `gets: 2` -> `gets: 9` on "when body, TWO reads" -> that test FAILS.
2. the swap's expected emit perturbed (`[xs[1], xs[0]]` -> `[xs[1], xs[9]]`) -> FAILS.
3. `E-MAP-BRACKET-WRITE` -> `E-MAP-BRACKET-WRITE-PERTURBED` -> FAILS.
4. the decisive one: `git checkout <base> -- compiler/src`, pin unchanged ->
   **14 of 26 FAIL** (the exact defect population: if=, if= two reads, show=, class:, arrow
   handler ×2, block handler ×2, when two-reads, when nested-if, each row if=, each row text,
   each row nested chain, and the map-read-as-write-key row), 12 pass (the positions that were
   already correct). Restored; 26/26 on the fix.

## 2026-12-31T15:50Z — gates
### Suite (unit + integration + conformance), head, FULL output captured
`46436 pass / 148 skip / 13 todo / 54 fail`, 46651 tests across 1696 files [2363.9s].
(The pre-change run of the same scope: `46409 pass / 148 skip / 13 todo / 55 fail`, 46625
tests across 1695 files — +1 file / +26 tests is this arc's pin, which passed.)
Failure NAME SET, head vs base, on the 8 files carrying every NAMED failure
(`generated-stale-exit-codes-s474`, `hook-prepush-suite-verdict-s478`,
`facts-check-exit-codes-s472`, `self-host-smoke`, `reserved-prefix-e-name-collides`,
`tool-library-in-process-db-w5b`, `tenant-undeclared-startup`, `s465-server-text-guard`):
**34 named failures on BASE, the SAME 34 on HEAD — `comm` reports zero in either direction.**
Zero new failures; zero fixed.
The remaining 20 head failures are ALL `(unnamed)` — every one is
`error: EBUSY: resource busy or locked, rm 'C:\Users\poliv\.cache\scrml-test-tmp\…'` thrown
from an `afterAll` cleanup (Windows file locking), not an assertion. Per the box's standing
note, full-suite COUNTS here are noise; the name set is the measurement.

### Corpus, MEASURED base-vs-head (not assumed)
`probes/probe-s494-corpus.mjs` — every tracked `*.scrml` except `compiler/self-host-v2/**`
(impl#2), compiled with `write: true`, verdict + error-code set recorded per file.
`rm -rf compiler/tests/integration/_tmp_*` before each side.
**5285 files both sides. BASE: accepted 2629 / refused 2655 / crash 1. HEAD: identical.**
Diff: **newly REFUSED 0 · newly ACCEPTED 0 · diagnostic-code CHANGED 0 · newly CRASHED 0.**
The single crash is `samples/gauntlet-s19-phase4/nested-comments.scrml`
("Maximum call stack size exceeded") on BOTH sides — pre-existing, untouched.

## 2026-12-31T16:00Z — two brief corrections, measured
- **`<onTransition>` does NOT reproduce.** The brief's table marks the `<onTransition>` body
  RAW. Measured on BASE in all three shapes I could build — a single `@x = @m[k] is not`
  write, a read nested in `if`, and a two-read `const` + `&&` body — it emits
  `_scrml_map_get` CORRECTLY on base and on head (`probes/probe-s494-extra.mjs`). Either the
  brief's row used a shape I did not find, or it is an over-report. The position is pinned in
  the suite anyway so it cannot regress.
- **A non-reactive LOCAL map read in a TEXT body is not a silent-wrong sibling.** A typed
  local map declaration inside an arrow-handler or `when` body
  (`const m: [string: string] = [:]` then `m["u1"] is not`) is REFUSED
  `E-CODEGEN-INVALID-LOGIC` on BOTH sides — the text path does not admit the declaration at
  all, so it fails CLOSED. Nothing to fix and nothing deferred there; the structured
  (function-body) local path already lowers correctly.

# ── ROUND 2 (coordinator: the `<onTransition>` row is NOT an over-report) ──

## 2026-12-31T17:10Z — falsified, and I was wrong for a nameable reason
The coordinator's repro reproduces VERBATIM on my own round-1 FINAL_SHA `e0ee56d9f`:

```scrml
<engine for=Ph initial=.Idle>
<Idle rule=.Busy>i<onTransition to=.Busy>${ @hit = @bans["u1"] is not }</></>
```
-> `_scrml_cs_reactive_set("hit", ((__scrml_is_v) => … )(_scrml_cs_reactive_get("bans")["u1"]));`

**Why round 1 missed it:** my probe built the DEPRECATED markup form
`<onTransition machine=@machine>` (the §51 legacy machine surface), which was already
correct on base. The brief's row is the §51.0.H HOOK placed inside an `<engine>` — a
different element, a different emitter. I generalised "the position is fine" from a
shape that was never the reported one. The discipline I missed: when a brief's row does
not reproduce, the first hypothesis is MY shape, not the brief's claim.

## 2026-12-31T17:25Z — the real discriminator (traced, not guessed)
It is NOT placement-inside-a-state-child, and it is NOT the statement kind.
`emit-engine.ts emitHookArm` :4765 calls `emitLogicBody` with opts whose `mapVarNames`
is null (instrumented `emitIndex` MISS trace: `mode=client mapVarNames=null`, via
`emitBinary` <- `_emitLogicNode` <- `emitLogicBody` <- `emitHookArm` <-
`emitEngineHookFiringFunction`). The body DOES hold ExprNodes and DOES take the
structured path — round 1's statement-kind rule is intact. What was missing is only the
NAME SET in `EmitLogicOpts` (`emit-logic.ts`:299, "NULL or empty → no map interception").

**The substrate, and it is bigger than the one row.** `emit-engine.ts` carried THREE
hand-copied assemblies of the engine emit-opts object — `fileEngineEmitOpts` (:2264,
read by the hook-firing emitter), one inside `emitEngineOpenerEffectsForFile` (:2298),
one inside `emitEngineMessageArmTable` (:1294) — each labelled "mirrors the … opts
assembly". ALL THREE lacked the map/set names, so ALL FOUR §51 engine statement bodies
were raw. Measured on BASE:

| engine statement body | base | head |
|---|---|---|
| `<onTransition>` in a state-child, bare cell write | RAW | ok |
| `<onTransition>`, read nested in `if` | RAW | ok |
| `<onTransition>`, TWO reads | RAW (2) | ok (2) |
| `<onTransition>`, NESTED map chain | RAW | ok (2) |
| state-child `effect=` | RAW | ok |
| engine OPENER `effect=` | RAW | ok |
| `(state × message)` arm body | RAW | ok |
| `<onTransition to=.X if=(…)>` GUARD | RAW | ok |
| `<onTransition machine=@m>` (round-1 control) | ok | ok |

Fix: the two copies now CALL `fileEngineEmitOpts`, and the names are added there once
(`compiler/src/codegen/emit-engine.ts`, -41/+42 — three definitions become one). No
fourth wiring point; no text pass (these bodies have ExprNodes).

**Attribution of the guard limb, measured by a discriminating experiment.** With
`emit-engine.ts` ALONE reverted to base and the rest of the fix in place, the two
`if=` guard rows PASS and the four body rows FAIL. So the guard is closed by round 1's
string-pipeline Pass 20 (it reaches `rewriteHookExprText` -> `rewriteExpr`), and the
bodies by round 2's opts. Both limbs are pinned separately so a regression in either is
attributable to the right change. This replaces the round-1 report's unevidenced
"already closed by Pass 20" assertion with a measurement.

## 2026-12-31T17:45Z — pin + bite (round 2)
`map-bracket-read-every-position-s494.test.js`: 26 -> **34 tests, 34 pass / 0 fail**.
Eight new rows: the four `<onTransition>` body shapes, the hook `if=` guard, the opener
`effect=`, a state-child `effect=`, and a `(state × message)` arm body.
BITE-TESTED: inflating the expected get-count on the hook body / hook guard / opener
effect / message-arm body fails exactly those four; and against BASE `compiler/src` the
suite now fails **22 of 34** (round 1: 14 of 26 — the delta is exactly the 8 new rows),
passing 34 of 34 on the fix.

## 2026-12-31T18:00Z — gates RE-RUN against the new emission
- **Write targets:** re-ran all 9 shapes. Diff vs the base artifact is ONE hunk — the
  deliberate `o[@idx["k"]] = 7` -> `o[_scrml_map_get(_scrml_cs_reactive_get("idx"), "k")] = 7`.
  The four hazard shapes and `E-MAP-BRACKET-WRITE` are byte-identical. Still the ONLY delta.
- **Corpus, both sides RE-COMPILED (not reused):** 5285 files.
  BASE accepted 2629 / refused 2655 / crash 1. HEAD identical.
  **newly REFUSED 0 · newly ACCEPTED 0 · code CHANGED 0 · newly CRASHED 0.**
- **Engine regression scope:** all 93 `engine|machine|transition|b17` test files —
  **1435 pass / 0 fail**, 3696 expect() calls.

## 2026-12-31T18:05Z — two PRE-EXISTING findings surfaced, not fixed (out of brief)
Both measured identical on base and head, so neither is this arc's:
1. **`<onTransition>` at ENGINE ROOT emits NOTHING.** `<engine for=Ph initial=.Idle>` with
   `<onTransition to=.Busy>${ @hit = … }</>` as a DIRECT child (not inside a state-child)
   compiles exit 0 with no diagnostic and the body never appears in the artifact — the hook
   never fires. `engineDeferredStatementBodies` reads a `meta.engineOnTransitions` array, so
   the form IS recognised somewhere; `collectEngineHooks` apparently does not reach it. A
   silently-dropped hook body, which is the same FAIL-OPEN species as this gap. Worth filing.
2. **A `derived=` engine expression carrying a bracket read is refused**
   `E-CODEGEN-INVALID-LOGIC` (`<engine for=Ph derived=if (@bans["u1"] is not) then .Idle else
   .Busy>`). Identical on base. May be my syntax rather than a defect — unverified.

## 2026-12-31T19:40Z — round-2 suite gate (FULL output captured, name set diffed)
`bun test compiler/tests/{unit,integration,conformance}` on head after the engine fix:
`46444 pass / 148 skip / 13 todo / 54 fail`, 46659 tests across 1696 files [2091.7s].
(Round 1 head: 46436 / 148 / 13 / 54, 46651 tests — +8 tests is exactly the 8 new pin rows.)
NAMED failure set: **34, identical to BASE — `comm` empty in both directions.** Zero new,
zero fixed. The other 20 are `(unnamed)`; all 20 are the Windows `EBUSY … rm` afterAll
cleanup error (verified by counting the EBUSY context line for each of the 20, not assumed).
`bun run pretest` re-run green. Round-1 probe matrix re-run: 23 of 25 `ok`, the two
exceptions being the same pre-existing non-map rows (`show="…"` quoted emits no toggle;
`if=(@m.has(k))` has no bracket read — it emits `_scrml_map_has`).

## 2026-12-31T19:45Z — answer to the coordinator's Rule 7 aside (NOT fixed, test-only)
`compiler/tests/integration/s465-server-text-guard.test.js`:108 is **one character from
working**, and the live cause on this box is NOT comment-awareness — it is CRLF.

    const code = line.replace(/\/\/.*$/, "");     // over src.split("\n")

`core.autocrlf=true` leaves a trailing `\r` on every line, and **in JavaScript `.` does not
match `\r`** (it excludes every line terminator), so with `$` anchored at end-of-string the
pattern can NEVER match a `\r`-terminated line. The comment strip is therefore a NO-OP on
EVERY line of EVERY file on a Windows checkout — the guard scans all comments as code, which
is why `emit-expr.ts:5285` (a comment that merely NAMES `rewriteServerExpr`) is reported.
It is green in CI because CI is LF.
Minimal fixes, either one line: `src.split(/\r?\n/)` at the read (preferred — it also
protects anything else in the file that compares or `$`-anchors), or drop the `$` so `.*`
can stop before the `\r`.
⚑ VERIFY-BY-LANGUAGE WARNING for whoever takes it: I first "disproved" the failure with a
PYTHON transcription of the same regex, which found ZERO offenders — Python's `.` DOES match
`\r`. The transcription was green on a red gate. Reproduce it in JS.
Beyond the one-liner, the Rule 7 limb stands: the guard asks the text what the tree knows.
`string-equality-lowering.ts splitAtOperator` already shows the shape — tokenize with
`acornTokenizer`, which skips comments — and that would make the CRLF question moot.
Sibling scan (cheap, done): `compiler/tests/parser-conformance-lexer.test.js`:602 has the
same `/\/\/.*$/gm` shape and is CRLF-blind for the same reason (the `\r` sits between the
comment and the `\n`, so even `m`-mode `$` cannot match there). `compiler/src/symbol-table.ts`
:8086 looks like a third instance but is SAFE — it splits on `/\r?\n/` first. No product-code
exposure found.
