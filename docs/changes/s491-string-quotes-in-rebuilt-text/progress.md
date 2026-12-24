# progress (append-only)

- Base 579390bf3 (PR #2426). Reproduced both gaps on unmodified code before any change, by running the
  emitted program (client and server): `const { role = "user" } = {}` with `user = "admin"` in scope gives
  `admin`; `@m["i" + i] = 5` writes key `2`; `` @m[`p${k}`] = 5 `` writes the key `p${k}`.
- Locus held: `parseDestructurePattern` / `collectDefaultText` and `collectAtPathSegments` in `ast-builder.js`.
  Refined: a lone template token also took the "literal key" branch, and a number literal kept its spelling.
- Fix: `joinLogicTokens` (on the existing `logicTokenText`), used at every reproduced site below.

## Every site in `ast-builder.js` that joins token `.text` into an expression

| site | before | reproduced | now |
|---|---|---|---|
| `collectDefaultText` (destructuring default) | strings, templates lost; newline lost | yes, silent | fixed |
| `collectAtPathSegments`, computed key | strings, templates lost | yes, silent | fixed |
| same, a lone template with `${…}` | taken as literal text | yes, silent | fixed |
| same, a lone number (`0x10`, `1_000`, `1.0`) | key is the spelling | yes, silent (write and read disagree) | fixed |
| C-style `for` header, three copies | strings, templates lost; `;` in a string split the header | yes (throws at run time, or reads a variable) | fixed |
| `default=` on a cell | strings kept; a template became literal text | yes, silent on `reset` | fixed |
| validator arguments (`eq(…)`) | same | yes, silent | fixed; `pattern("…")` text unchanged |
| statement `upload(file, url)`, `file` | strings lost | yes, in the emitted text | fixed |
| `consumeSqlChainedCalls` (`.all("a b")`) | strings lost | yes | filed: `g-impl1-sql-chain-argument-loses-quotes-s491` |
| `@set(…)`, two copies | strings lost | always refused (a comma sequence), so no value is affected | left |
| a server-authority type's field type | strings lost | no: five types compiled to the same output and diagnostics | left |
| computed `debounced=` / `throttled=` | a template became a string | refused either way (E-SYNTAX-DURATION) | left |
| test-block bodies (`tokenToSourceText`) | backslashes doubled | already `g-test-body-string-token-double-escape-s458` | left |
| payload binders, `!{}` arm patterns, messages | names only, no expression | n/a | left |
| `collectExpr`, `collectBracedBody`, `collectLiftExpr`, `collectIfCondition`, `fail` arguments, parameter defaults, array-mutation arguments, `!{}` handlers, type annotations | re-quoted already | n/a | unchanged |

## Evidence log

- `action-body-await-s470`: a C-style head over a template in a `when` body was refused as unreadable. It is
  readable now; executed, wrong password `OUT`, right password `IN`. Moved to ACCEPTED and pinned by execution.
- New tests: 76 pass. On the base source, 9 pass and 57 fail outside the C-style `for` block, which loops forever there.
- Fuzz against plain JavaScript, seeds 2, 3, 4, 5, 7: 1,322 of 1,323 right; the other is JavaScript's loose
  `"" != 0`, where scrml is strict. Base, seed 2: 75 of 289 right.
- Output comparison: 184 tracked `.scrml` files, no difference but tree paths and the build ids made from them.
- 337 test files run locally; the files with a failure fail the same tests on the base source.
- Not fixed, by choice: `@set(…)`, a type field's text, a computed duration (see the table).
- CI (PR #2433, first run): `security-failable-pack` pinned "22 H1 default literal key" (`{ a = x["variant"] }`) as PASS-DENY / PASS-500 because of this defect. It is PASS on all four sides now: wrong password rejected, right one logs in. Re-pinned.
