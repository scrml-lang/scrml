# s491-brace-in-string — progress (append-only)

- Base bcb63dc95 (== origin/main). Reproduced on unmodified code: `"a { b"` E-CTX-003, `"a } b"` E-CTX-001, `'a { b'` E-CTX-003.
- Loci held: `orphanBraceDepth` declared :1128, `--` :3403, `++` :3541; the `"`-literal skip is gated on depth 0.
- Same failure found for comments, regex literals, SQL strings, attribute values and nested functions in a lifted body, and for a one-line string BETWEEN bodies (`const s = "a { b"`, `function f(x = "{")`, `f("{")`) — same counter, same gate.
- Fix: `scanLiftedBodyLiterals` lexes a lifted body once at its `{` and gives the main loop the brace-bearing extents to take as text. Gate: `openRunIsLifted` (what `liftBareDeclarations` lifts), not the counter. A body the lexer cannot balance falls back to the old count.
- Block trees over all 5,633 tracked `.scrml`: 3 differ, all error -> none (the two conformance cases + the bootstrap acceptance case templates/nested).
- Compile differential, base vs fix, over `examples/` + `samples/compilation-tests/` + `conformance/cases/`: 3058 of 3058 compared (codes, messages, emitted output). 3 differ: the two #2334 cases (error -> clean), and components/missing-required-slot-reject, whose build id changes on every compile on the base too (not from this change). Nothing newly rejected.
- Not fixed (reported in the PR): unbalanced brace in a regex or `/* */` comment BETWEEN bodies; template text / regex braces inside an explicit `${ }`; `"<!-- x -->"` in a lifted body cut as an HTML comment; `<db>` bodies.
- Cloud gate caught the P3-FOLLOW `isComponent` ratchet (31 of 30): the arm-opener test is now `/^[A-Z_]/` (it asks "variant or wildcard arm", not "component"; `<_> :` is covered too). Block-tree differential re-run: same 3 of 5,633.
