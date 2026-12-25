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

---
## Fix round r1 (reviewed head 750c6b32e; origin/main 5805fcd5a merged in)

The sections above describe r0 where they differ from this one. The ledger text is now in `docs/known-gaps.md`.

**Design change.** r0 re-lowered the WHOLE function value through the statement tree as soon as it wrote an engine cell, which
changed or refused its other statements. r1 keeps the text lowering and swaps only the write: `codegen/checked-cell-text.ts` parses
the emitted text (acorn), finds `_scrml_reactive_set("<engine>", …)` / `_scrml_reactive_get("<engine>").advance(…)`, and wraps each in the
guard a named function emits. The value stays an argument outside the wrapper, so `await` / `this` in it keep their meaning. A leading
write gets a `;`, because the wrapper starts with `(`. Text that does not parse is left as it was.

| finding | verdict | before (750c6b32e) | after |
|---|---|---|---|
| H1 `@f.a = 5` beside a write | real | `@f.a` stays 1 | 5 |
| M1 IIFE | real | refused | runs, returns 4 |
| M2 `const é` | real | null | 3 |
| M3 `.Nope` in a block arrow | real | compiles | refused, as on base; so is `.Busy` (filed) |
| M4 incomplete open list | real | — | each shape run on this head; list in the ledger |
| M5 refused statements | real | refused | as base |

r0 also moved a run-once `for … lift` block into an effect when a handler in it had a hooked engine: the emitter looks for the text
`_scrml_reactive_get(`. Found by the differential; `quietGuardReads` keeps the guard's own read out of that test.

`.advance(Phase.Nope)` in a function value keeps its base TypeError: under `rule=*` the checked call would commit it.

### Remaining, run on this head
`<each>` rows; a callback in an interpolated attribute or `if=(…)`; a callback in a C-style `for` condition; `when` bodies, plain or
looped; `if` / loops in `on mount`; a derived engine's cell from a function value; a machine-bound cell in an event-handler arrow; every
write in a file that IMPORTS the engine (own HIGH entry: reproduced on base with two files).

No longer open: a component callback prop, `(@phase) = …`, a callback in `on mount` or `when`, and a callback in the UPDATE of a C-style header.

### r1 verification
- PR test: 67 pass here; on the base 4 pass / 62 fail (before the last test was added).
- 600 seeded random bodies and the reviewer's 1,142 cases: no new refusals; undoing the swap gives the base's code, except
  `.advance` and `.history` writes that are now lowered correctly. Under `rule=*` with no hooks, the fuzz run results are identical.
- 207 engine files: output identical to the base. Types gate diagnostics match the baseline (import order matters to it).
- 286 related test files: 17 failures, the same 17 on the base compiler source.

---
## Fix round r2 (reviewed head 7112c69c0; BASE = 34201ed8d)

Corrections to r1 above: "no new refusals" and "undoing the swap gives the base's code" did not hold for a value with a server call (items 1, 2);
the kept TypeError covered only `Phase.Nope` in a block body (item 4); the open list missed the shapes in item 5. The r1 fuzz had no server call,
no sequence and few value positions.

| item | verdict | before (7112c69c0) | after |
|---|---|---|---|
| 1 machine cell, server call in a loop | real | E-CODEGEN-INVALID-LOGIC | compiles, judged |
| 2 engine write as a value / `.advance` with hooks, server call | real | E-CODEGEN-INVALID-LOGIC | compiles, judged, hook once |
| 3 `.advance((k = 1, X))` | real | unbalanced JS | judged |
| 4 unknown variant under `rule=*` | real | commits | TypeError, as BASE; also inside a literal `? :` |
| 5 open list | real | — | each shape run on this head, ledger extended |

- Item 1: `emitTransitionGuard` takes a value that calls anything (or holds `await` / `this`) as the wrapper's argument (`(function(__next) {…})(value)`). `__prev` is therefore read after the
  value is evaluated. A value that itself moves the cell is now judged from the state the write lands on, not from a stale one: `@st = bump()`,
  where `bump` goes Idle → Busy and returns Done, threw on BASE and now commits. The same write outside a loop, refused on BASE, compiles too.
- Item 2: `emitAssign` and the hook wrapper of `.advance` (state and message plane) pass the value in only when it holds
  `await` / `yield` / `this` / `arguments` (`bindsToHostFunction`), so every other value keeps the emitted code it had.
- Item 3: the edit ends just after the call's own `(`; `.history` is dropped by its own `.`, so `(App.Play).history` stays balanced.
- Item 4: one check in `emitCall` and one in `checked-cell-text.ts`. In a NAMED function `.advance(Phase.Nope)` under `rule=*` committed
  `undefined` on BASE; it throws now too. Not seen: a target that reaches the unknown variant through a variable or `||` (ledger).

Seen, unchanged from BASE, not fixed: the text lowering reads `(@n = 1, X)` in a block arrow as `set("n", 1, X)`; a user function
named `id` breaks delegated click handlers (already in the ledger).

---
## Fix round r3 (reviewed head a2d4a5d2c; BASE = 34201ed8d)

Corrections to r2 above:
- Item 4: the unknown-variant check also ran where BASE already checked `.advance` (named functions, plain expression arrows). There
  `.advance(@c ? Phase.Busy : Phase.Nope)` threw a TypeError although the taken branch is valid, and an illegal move lost its
  E-ENGINE-INVALID-TRANSITION. In those places the output is BASE's again, so `.advance(Phase.Nope)` under `rule=*` in a named function
  commits `undefined`, as on BASE.
- Item 1 named one direction of the machine-guard change. It has two; see below.

| item | verdict | before (a2d4a5d2c) | after |
|---|---|---|---|
| 1 dead unknown branch in a named function / expression arrow | real | TypeError | commits `Busy`, code identical to BASE |
| 2 imported enum, `.advance(Phase.Busy)` in a block body | real | TypeError | commits; illegal target E-ENGINE-INVALID-TRANSITION |
| 3 machine guard, both directions | real | one stated | both stated, both tested |
| 4 elided path read the old state first | real | effect block sees the stale `from` | same argument rule as the full guard |
| 5 hooks skip payload variants | real on BASE, wider than reported | — | filed: g-engine-hooks-skip-payload-variants-s491 |

- Item 1, telling the two apart: no existing fact does. `lateEngineFacts` (utils.ts) marks the engine bindings at the emitters this PR
  gave them to: loop bodies and heads, `if` heads, match-expression arms, handlers in lifted rows, nested lifts, call-argument callbacks,
  timer bodies. Nested emitters receive the mark with the bindings. An emitter that always had the facts gets no mark.
- Item 2: the variant list of an imported enum is empty. `Phase.Nope` of an imported enum under `rule=*` therefore commits in a block body.
- Item 3 (SPEC §51.5.2: the guard "Reads the current value of the reactive variable before applying the assignment"). A machine-bound value that
  itself moves the cell is judged from the state the write lands on. With `moved` going Idle → Busy and then returning a state:
  - threw on BASE, commits now: rules `Idle => Busy, Busy => Done`, `@st = moved(Done)`;
  - committed on BASE, throws now: `Busy => Busy` with only `Idle => Busy`; `Busy => Done` with `Idle => Busy, Idle => Done`.
  Audit rows and effect blocks now record that state: for the move out of Busy, BASE wrote a second row with `from: Idle`.
- Item 5: a direct write and the leaving side are affected as well.
