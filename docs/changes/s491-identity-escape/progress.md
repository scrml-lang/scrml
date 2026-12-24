# progress — s491-identity-escape (#2335)

- Reproduced on unmodified bcb63dc95: `return "<\\/script>"`, `"a\\/b"`, `"a\\qb"`; a line continuation emitted `"li\\\nne"`.
- Locus held: `reemitJsStringLiteral` default arm. Fixed there; `\1`-`\9` and malformed `\x` / `\u` keep their old behaviour.
- Sibling fixed in the same file: `reemitHandlerStringToken` (`!{}` arm handlers) re-escaped every backslash; it now shares `reemitJsStringLiteral`.
- Inline `<script>`: only the SSR state seed holds data, and it already encodes `<`; bundles are external in classic / esm / embedRuntime. Pinned by execution.
- Emit differential, 3112 of 3112 sources (examples, samples/compilation-tests, stdlib, conformance/cases): 2 differ, both the intended change (`logic-string-identity-escape-rt`; the `\q` control of `logic-string-malformed-escape-neg`).
- Pre-existing locally, same on the unmodified base: 17 `markup-handler` conformance cases, 4 `failable-alias-and-match-s468`, 1 `s441-async-escape-f4-f5`, 1 `s462-handler-runtime-helpers-shipped`.

## Fix round r1 (review of #2426; brief: BRIEF-r1.md)
- Reproduced on b86e17fbe vs bcb63dc95: index-write misses, `eq` / `oneOf` / `default=` disagree, `\u{110000}` crash, `;` in a `!{}` arm refused. All held.
- `decodeJsStringInner` split out of `reemitJsStringLiteral`; used at the index-write segment, its read fallback, validator arguments, `default=`, `debounced=` / `throttled=`, the recovered colon message. `pattern("…")` argument 0 stays raw.
- `!{}` arms: the stage that split on a raw `;` is `splitTopLevelStmts` in `codegen/emit-logic.ts`; it also counted brackets inside strings. It now reads the code-only view. The reviewer's `;` -> `\x3b` idea works for plain strings, but a template `` `a;b` `` would still split and every such arm's bytes would change, so the splitter was fixed instead.

### Class check: every site in ast-builder.js that turns a STRING token into source or a value
| site | text is | form | agrees with a logic read? |
|---|---|---|---|
| `reemitJsStringLiteral` callers: `typeTokenText` (types, refinements, parameter defaults, array-mutation args), block-body rebuild, `collectExpr`, lifecycle body, lift expr, `_pushAttrToken`, `fail` args, the second expr collector, callback / URL args | source | decoded | yes |
| `collectAtPathSegments` key and its reconstruct | value / source | raw -> decoded (r1) | yes |
| `collectValidatorCallArgs` | source | raw -> decoded (r1); `pattern` arg 0 raw | yes, except `pattern` (filed) |
| `tryRecoverColonInlineMessage`; `default=`; `debounced=` / `throttled=` | source | raw -> decoded (r1) | yes |
| `reemitHandlerStringToken` | source | decoded (#2426) | yes |
| match arm patterns: `readArmHead`, `joinPatternTokens`, inline Form 5 | JS source, delimiter restored | raw source, read later as JS | yes (tested) |
| `constInitAcceptance`; `bodyTopAcceptance` | probe text | raw, never emitted | n/a |
| markup text run; lifted raw-text body; lifted attribute `string-literal` | markup text | raw | n/a (markup is not logic) |
| declaration `auth="…"`, function `route=` / `method=`, authority-decl opener attributes | attribute value | raw | n/a (not logic values; unchanged) |
| test group / test names | label | raw | n/a |
| `tokenToSourceText` (`~{}` test body) | source | raw | no: `g-test-body-string-token-double-escape-s458` |
| the lifted-opener window (`:9711`) | scan text | decoded; a length mismatch ends the window | n/a |
