# progress — s491-identity-escape (#2335)

- Reproduced on unmodified bcb63dc95: `return "<\\/script>"`, `"a\\/b"`, `"a\\qb"`; a line continuation emitted `"li\\\nne"`.
- Locus held: `reemitJsStringLiteral` default arm. Fixed there; `\1`-`\9` and malformed `\x` / `\u` keep their old behaviour.
- Sibling fixed in the same file: `reemitHandlerStringToken` (`!{}` arm handlers) re-escaped every backslash; it now shares `reemitJsStringLiteral`.
- Inline `<script>`: only the SSR state seed holds data, and it already encodes `<`; bundles are external in classic / esm / embedRuntime. Pinned by execution.
- Emit differential, 3112 of 3112 sources (examples, samples/compilation-tests, stdlib, conformance/cases): 2 differ, both the intended change (`logic-string-identity-escape-rt`; the `\q` control of `logic-string-malformed-escape-neg`).
- Pre-existing locally, same on the unmodified base: 17 `markup-handler` conformance cases, 4 `failable-alias-and-match-s468`, 1 `s441-async-escape-f4-f5`, 1 `s462-handler-runtime-helpers-shipped`.
