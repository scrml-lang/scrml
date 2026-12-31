# s491-brace-in-string — progress (append-only)

- Base bcb63dc95 (== origin/main). Reproduced on unmodified code: `"a { b"` E-CTX-003, `"a } b"` E-CTX-001, `'a { b'` E-CTX-003.
- Loci held: `orphanBraceDepth` declared :1128, `--` :3403, `++` :3541; the `"`-literal skip is gated on depth 0.
- Same failure found for comments, regex literals, SQL strings, attribute values and nested functions in a lifted body, and for a one-line string BETWEEN bodies (`const s = "a { b"`, `function f(x = "{")`, `f("{")`) — same counter, same gate.
- Fix: `scanLiftedBodyLiterals` lexes a lifted body once at its `{` and gives the main loop the brace-bearing extents to take as text. Gate: `openRunIsLifted` (what `liftBareDeclarations` lifts), not the counter. A body the lexer cannot balance falls back to the old count.
- Block trees over all 5,633 tracked `.scrml`: 3 differ, all error -> none (the two conformance cases + the bootstrap acceptance case templates/nested).
- Compile differential, base vs fix, over `examples/` + `samples/compilation-tests/` + `conformance/cases/`: 3058 of 3058 compared (codes, messages, emitted output). 3 differ: the two #2334 cases (error -> clean), and components/missing-required-slot-reject, whose build id changes on every compile on the base too (not from this change). Nothing newly rejected.
- Not fixed (reported in the PR): unbalanced brace in a regex or `/* */` comment BETWEEN bodies; template text / regex braces inside an explicit `${ }`; `"<!-- x -->"` in a lifted body cut as an HTML comment; `<db>` bodies.
- Cloud gate caught the P3-FOLLOW `isComponent` ratchet (31 of 30): the arm-opener test is now `/^[A-Z_]/` (it asks "variant or wildcard arm", not "component"; `<_> :` is covered too). Block-tree differential re-run: same 3 of 5,633.

## Fix round r1 (worktree agent-ac778e8a4b7c4f91d, from b878d7271)
- Reproduced the PA's table on both trees (seven rows). `block-splitter.js` reset to the base and redone.
- New shape: `splitBlocks` = plain count; on E-CTX-001/003 only, one second reading that takes each lifted body whole by its lexed extent (`mdSlotExtent` with a probe; regex decision from `tokenizeLogic`). Any uncertainty, or any error, returns the first result.
- Compile-and-run fuzz found two silent downstream bugs, reproduced on the base and filed: a regex holding a quote in a template interpolation drops the code after it; `\\` in a template loses a backslash. Bodies with either are refused.
- Tree fuzz found three more ways to accept a wrong tree, closed: miscounts that cancel out in explicit `${ }` blocks (`miscountsLogic`), a `${` in a comment of a lifted run, an orphan brace left open at file root.
- Narrower than b878d7271: unpaired braces in templates, regexes, comments and strings outside a body are refused again. Gap entry: narrowed, not resolved.
