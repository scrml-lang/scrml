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
