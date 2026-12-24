# progress — s491-identity-escape (#2335)

- Reproduced on unmodified bcb63dc95: `return "<\\/script>"`, `"a\\/b"`, `"a\\qb"`; a line continuation emitted `"li\\\nne"`.
- Locus held: `reemitJsStringLiteral` default arm. Fixed there; `\1`-`\9` and malformed `\x` / `\u` keep their old behaviour.
