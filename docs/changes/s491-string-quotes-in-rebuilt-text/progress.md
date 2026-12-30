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

## Fix round r1 (reviewed head f711b1c14; brief: BRIEF-r1.md)

Every finding was reproduced, and each held.

- **Taken out:** the template change in validator arguments and in `default=`. Both read as on the base again (this
  replaces "fixed" in the two table rows above). Filed: `g-impl1-validator-template-argument-not-evaluated-s491`,
  `g-impl1-default-attr-template-stored-as-text-s491`.
- **Lone template index key:** a live `${` is decided by `rawTemplateHasInterpolation` (existing, escape-aware).
- **C-style `for` heads:** `cForHeaderText`. A regex, a tagged template or a template with a live `${…}` that the header
  readers would cut (`;` in clause 1 or 2) or change (`+ +` / `- -` in clause 1 or 3; the readers' own two regexes
  decide) is refused, `E-CODEGEN-INVALID-LOGIC`. In a clause where the reader does not touch it, it is carried and right.
  A `;` in a regex was rewritten as `\x3b` before; that changed `.source`, so it is refused now, as on the base.
- **Found while probing, same class:** a template with no live `${…}` was put back with back-ticks, and the emitter
  then made its escaped `\${` live (`g-template-literal-escaped-delimiter-mislowered`): `` const { a = `\${k}` } = {} ``
  was refused on the base and gave `7` at f711b1c14. It is a string literal, so it is written as one now; `` \` `` and
  `\\` in it, refused before, are right too. The same escape in a template NESTED in a `${…}` goes live in a server
  function and has no safe spelling here, so it is refused in every rebuilt expression.
- **Evidence:** the reviewer's `c1`-`c14`, `fz2`, `std`, `sec` on the base (2c54fa38a) and on this tree, and a new fuzz
  (backslashes, `\${`, escaped back-ticks, signs and `;` beside and inside `${…}`, tagged templates, regexes) at three
  seeds, 300 cases each. `fz2` + the new fuzz: 1,300 cases, 0 wrong. `sec`: 83 inputs, 0 bad. `std`: 27 shapes, no wrong password in.
- **Compiles now and is still not right** (all the same at f711b1c14):
  - A helper called only in a default or a head is not placed on the server: a blank value
    (`g-impl1-helper-called-in-destructuring-default-not-server-placed-s491`). The base has it without a string or template too.
  - A cell read only in a destructuring default does not re-run the display. The base has it for a bare `{ a = @n }` too.
  - **Known limit of this PR, client display only:** a cell read only in a TEMPLATE in a C-style `for` head does not re-run
    the display. `` for (let i = 0; `v${@role}` == "vadmin" && i < 1; i++) `` threw on the base; it now shows a value that is
    stale after `@role` changes. This is not a defect the base showed: a head reading the cell without a template is tracked there.
    Both: `g-impl1-cell-read-in-pattern-default-not-tracked-s491`.
  - Reviewer case c4 [87] (`when key tmpl neq`): this PR writes the right key (`"true"`). The answer is wrong because of the
    next statement, `if (@m["false"] is not)`: with a string-literal key, in an `if` in a `when` body, a missing key counts as
    present, on the base too (`g-impl1-when-body-is-not-literal-key-null-only-s491`, HIGH). Here it kept the right password
    out; the negated form fails open.
- **Right on the base by accident, refused now:** `` @m[`${isOk(@pw)}`] = 1 `` and `` const { a = `${isOk(@pw)}` } `` in a client
  function (the server call was not seen; it is, and is refused), and `(0, isOk)(@pw)` in a head template.
- Also filed: `g-impl1-for-head-unary-plus-closed-up-s491`, `g-impl1-component-function-destructuring-default-dropped-s491`.
  Resolved here, missed at first: `g-impl1-c-for-head-template-and-string-literals-mangled-s470`.
- Tests: 100 pass; 16 of them fail on f711b1c14's `ast-builder.js`.
