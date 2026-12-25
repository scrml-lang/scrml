# progress: s491-equality-operand-parens
- Reproduced on unmodified main: `n + 1 == (n > 9 ? 1 : 2)` emits `(n + 1 === n > 9 ? 1 : 2)`. Locus held (`emitBinary`, `==` / `!=` primitive path).
- `is null` / `is undefined` is refused (E-SYNTAX-042 / E-EQ-005), so the raw `===` in `case "is"` is not reachable from accepted source; fixed with the same call.
- Text lowering (`string-equality-lowering.ts`, called by rewrite.ts) copies the source text, parens included: not affected.
