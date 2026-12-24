# s491-brace-in-string — progress (append-only)

- Base bcb63dc95 (== origin/main). Reproduced on unmodified code: `"a { b"` E-CTX-003, `"a } b"` E-CTX-001, `'a { b'` E-CTX-003.
- Loci held: `orphanBraceDepth` declared :1128, `--` :3403, `++` :3541; the `"`-literal skip is gated on depth 0.
- Same failure found for comments, regex literals, SQL strings, attribute values and nested functions in a lifted body, and for a one-line string BETWEEN bodies (`const s = "a { b"`, `function f(x = "{")`, `f("{")`) — same counter, same gate.
- Fix: `scanLiftedBodyLiterals` lexes a lifted body once at its `{` and gives the main loop the brace-bearing extents to take as text. Gate: `openRunIsLifted` (what `liftBareDeclarations` lifts), not the counter. A body the lexer cannot balance falls back to the old count.
- Block trees over all 5,633 tracked `.scrml`: 3 differ, all error -> none (the two conformance cases + the bootstrap acceptance case templates/nested).
