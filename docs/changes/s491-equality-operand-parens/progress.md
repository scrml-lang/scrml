# progress: s491-equality-operand-parens
- Reproduced on unmodified main: `n + 1 == (n > 9 ? 1 : 2)` emits `(n + 1 === n > 9 ? 1 : 2)`. Locus held (`emitBinary`, `==` / `!=` primitive path).
- `is null` / `is undefined` is refused (E-SYNTAX-042 / E-EQ-005), so the raw `===` in `case "is"` is not reachable from accepted source; fixed with the same call.
- Text lowering (`string-equality-lowering.ts`, called by rewrite.ts) copies the source text, parens included: not affected.
- Fix: `emitStrictEquality` asks `binaryOperandNeedsParens` at `==`'s tier. Bitwise operands (`(n & 1) == 1`) were hit too, not only conditionals.
- Test fails on the base (6 of 7) and passes here. Extra fuzz seeds: 5,800 expressions over client and server, no difference.
- Corpus: 422 tracked `.scrml` with `==` / `!=` outside self-host-v2, output identical before and after.
- Filed: g-impl1-client-template-slot-equality-is-js-loose-s491, g-impl1-new-callee-call-loses-parens-s491, g-impl1-optional-chain-grouping-lost-s491, g-impl1-exponent-left-operand-unary-form-refused-s491.
