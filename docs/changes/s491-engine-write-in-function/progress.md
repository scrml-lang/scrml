# Progress — s491-engine-write-in-function (append-only)

Gap: `g-engine-write-in-function-handler-bypasses-rule-s491` (entry lives in PR #2427). Policy: S471 limb (c), Peter's lane.
Base: origin/main 00cb4f27a.

## Governing text (SPEC §51.0.F)
> **Direct write enforcement (Move 12):** assignment to the engine's auto-declared variable is intercepted and
> validated against the FROM-state's `rule=`

> When the from-state is dynamic […], the rule= is enforced at runtime — invalid transitions throw with
> `E-ENGINE-INVALID-TRANSITION`

## Locus verdict — HELD, and wider than `emitEscapeHatch`
- `emitEscapeHatch` lowered a block-bodied function as TEXT with no engine facts: the main locus, confirmed.
- The same loss, one level away: loop bodies (for / while / do-while, in NAMED functions too), the match-expression
  bridge, lifted-markup handlers, component handlers held as text, call-ref arguments, timer / poll / timeout
  bodies, and re-mounted match / engine arms.

## Fix
- A function value that writes an engine cell (`@name =` / `@name.advance`) lowers through the statement tree
  (`emitServerFnValue` → `emitLogicBody`), as a named function's body does. Other function values are untouched.
- `hostEngineFacts` carries the engine facts through the emitters above.
- A function value that writes an engine cell but cannot be read is refused (E-CODEGEN-INVALID-LOGIC).

## Remaining (executed on this branch; each still commits an illegal write)
- `<each>` rows: expression arrows, and block arrows once #2427 makes them run (emit-each.ts, owned by #2427).
- A component callback prop invoked by the component: `<Btn go=${() => { @phase = Phase.Done }}/>` + `onclick=${go()}`.
- A callback inside an interpolated attribute value: `title=${@xs.map(x => { @phase = Phase.Done })}`.
- An imported engine (`import { Phase, phase }`): no write in the importer is judged, a named function's included.

## Neighbours, not function values (executed, unchanged by this branch)
- `!{}` error arm: existing gap g-engine-write-in-error-arm-bypasses-engine-setter.
- `when @c changes { @phase = … }` and `on mount { if (@c) { @phase = … } }`: rule= not judged.
- A write to a file-level `let` in a named function throws "Cannot access 'cnt' before initialization".

## Intended ledger text (the PA applies it after #2427 lands)
`status=narrowed`, then:
> **NARROWED S491 (s491-engine-write-in-function).** A write (or `.advance`) in a block-bodied function value, a loop
> body, a `for … lift` row handler, a match-expression arm, a call-ref argument callback or a `<timer>` / `<poll>` /
> `<timeout>` body is now judged by `rule=` and runs `<onTransition>` once, as in a named function. A function value
> that writes an engine cell and cannot be read is refused. REMAINING: `<each>` row arrows (emit-each.ts); a component
> callback prop called by the component; a callback in an interpolated attribute value; every write in a file that
> IMPORTS the engine. Executed: `compiler/tests/browser/engine-write-in-function-value-s491.browser.test.js`.

## Verification
- New test: 41 pass here; 2 pass / 39 fail on the base.
- 207 tracked `.scrml` with `<engine` (self-host-v2 excluded): emitted output identical to the base after generated
  ids are normalised. No tracked file uses an affected shape, so this shows no collateral change, not coverage.
- `tsc` with the types gate's flags: same diagnostics as the base (225 lines).
- Trial merge with #2427 and #2426: no conflicts.
- 509 targeted test files (engine, lift, handler, arrow, timer, match, loop, component, codegen, s46x): every file with a
  failure also fails on the unmodified base with the same tests, each file run alone. The full suite was not run locally.
- Local only: `s462-handler-runtime-helpers-shipped` followed by `s462-narrowing-ends-on-write` in one bun process
  stalls on the unmodified base too; each passes its own run (bar one failure the base shares).
