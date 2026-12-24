# Progress — s491-each-block-arrow (append-only)

- Reproduced on bcb63dc95 (happy-dom, one click): block-bodied function handlers in an `<each>` row, a nested row, a row in a match arm and an `<empty>` body never run. Expression arrows, plain statements and calls run once. Top level, `for … lift` rows, and a match arm inside a row were already correct.
- Cause: the expression parser keeps a block-bodied function as an `escape-hatch` (nativeKind ArrowFunctionExpression / FunctionExpression). `finishEachExprHandler` (emit-each.ts) invoked only `lambda`, so the hatch fell to the plain-statement branch.
- Fix: `finishEachExprHandler` invokes it with the event. The function value is coloured (§13.2) on its own, as the top level and lift rows do, so a rejection is logged once and `e.preventDefault()` after a server call is E-EVENT-CONTROL-AFTER-AWAIT.
- Expression-arrow, statement and call emission is unchanged.
