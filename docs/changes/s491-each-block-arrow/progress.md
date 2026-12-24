# Progress — s491-each-block-arrow (append-only)

- Reproduced on bcb63dc95 (happy-dom, one click): block-bodied function handlers in an `<each>` row, a nested row, a row in a match arm and an `<empty>` body never run. Expression arrows, plain statements and calls run once. Top level, `for … lift` rows, and a match arm inside a row were already correct.
- Cause: the expression parser keeps a block-bodied function as an `escape-hatch` (nativeKind ArrowFunctionExpression / FunctionExpression). `finishEachExprHandler` (emit-each.ts) invoked only `lambda`, so the hatch fell to the plain-statement branch.
- Fix: `finishEachExprHandler` invokes it with the event. The function value is coloured (§13.2) on its own, as the top level and lift rows do, so a rejection is logged once and `e.preventDefault()` after a server call is E-EVENT-CONTROL-AFTER-AWAIT.
- Expression-arrow, statement and call emission is unchanged.
- r1 (BRIEF-r1.md), 1: reproduced. Only `ArrowFunctionExpression` takes the new path; a `function` expression in a row is as on the base (anonymous and generator E-CODEGEN-INVALID-LOGIC, named dead and filed).
- r1, 2: reproduced for `<each>`, nested rows, `as (k, v)`, `for … lift` rows, and nested-row text reading the outer row. `blankStringAndRegexLiterals` keeps `${…}` slots. `codeOnlyView` not reused: it miscounts a brace in a string in a nested template's slot, and also blanks comments and delimiters, which would change results on template-free text. emit-match and emit-variant-guard pass only back-tick-free text, which scans as before.
- r1, 3: `switch` in a row filed; `"@.name"` as text and the control call in a suspending loop were already filed, evidence added. The loop case is narrower than reviewed: a control call written after the server call IS refused; one written before it in the loop body is not.
- r1, 4: top-level dead-handler gap widened, HIGH; the s459 duplicate marked resolved.
- r1: emitted output of 235 tracked .scrml with `<each` and 58 with `lift` and a template or handler: identical to the base (75 and 35 of them do not compile standalone, same diagnostics).
