# s491-user-fn-id-click-dispatch — progress (append-only)

- Reproduced on unmodified b3cf8b787, Bun 1.3.14: s457-user-fn-name-hygiene 8 of 70 fail.
- Root cause: Bun 1.3.14's TypeScript transpiler erases an expression statement whose first token is the
  identifier `declare`. `declare("id")` in a 4-line .ts file never runs on 1.3.14 and runs on 1.4.3. Not the JIT
  (same 8 failures with BUN_JSC_useJIT=0), not a parse fallback (the scoped pass returned a result, a wrong one).
- Whole-tree check: 370 .ts files transpiled under both versions, identifier counts compared. Three files differ:
  codegen/fn-name-rename.ts, type-system.ts, value-function-stored.ts.
- Fix: the helpers are `declareName`. On 1.4.3 the transpiled output of the three files is base's, modulo the rename.
  On 1.3.14 it is byte-identical to 1.4.3's.
- Guard: s491-no-declare-statement.test.js reads the sources. Behaviour: s457 hygiene test §4.
- 119 related test files on Bun 1.3.14: base 36 fail, head 0 fail (4622 pass).
- Corpus sample (every 8th tracked .scrml, 399 files), text hashes + codes: head on 1.3.14 = head on 1.4.3; base vs
  head on 1.3.14 differ in 2 files, both with a user `function t`. nested-comments.scrml times out (already ledgered).
