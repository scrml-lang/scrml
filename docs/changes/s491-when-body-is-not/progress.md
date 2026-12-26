# progress (append-only)
- Startup gate passed; branch from origin/main 2c54fa38a. Reproduced: `if (@m["k"] is not)` in a `when` body emits `=== null`.
- Root cause: rewrite.ts `_rewriteNotSegment` reads one code segment at a time; a string/template/regex/comment inside the operand ends the segment. Prepass added (`lowerIsOpsSegmentReaderMisses`), reusing `scanVariantOperandStart` (the `is .V` reader).
- expression-parser.ts `scanLhsLeft`: brackets inside literals hidden from the scan (the placeholder was written into the key); `?.` read as a member link.
- Fuzz (when body and function, executed, against a JavaScript oracle): no wrong answer on the branch; nothing right on main changed.
- Corpus: 411 tracked files compiled on base and branch; no difference in codes or output apart from one embedded checkout path.
- A `<#id>` base is read in text only for `is not` with a literal key: the broad form made a mistyped request id a throwing read (caught by request-ref-is-some-value-bool-class-attr-misroute).
- Test expectation changed: is-predicate-regex-comment-literal-blind (`/a/.test(x) is not` was refused, now compiles and is right).
- #2433 merged first: its entry (g-impl1-when-body-is-not-literal-key-null-only-s491) is kept and resolved here; the duplicate this branch had filed was removed.

## Fix round 1 (review of fef2a59b8)
- origin/main merged in (4c9a442ba).
- Correction: "nothing right on main changed" above was wrong. The fuzz had no typed maps, template or object bases. A typed-map ban check went from DENIED to ALLOWED in `when`, `on mount` and a handler ternary.
- Only `is not` is lowered now; `is given` / `is some` with a string key are refused again, as on the base.
- Every index read in a text whose test is lowered asks `__scrml_map` at run time. Editing only the operand was not enough: `@m["zz"] is not && !@bans["u1"]` had been false only because the old test was.
- A text with a map method, `.size` or `?.[` is left as on the base.
- Template bases (nested too) and object-literal bases are read whole; the look-back is bounded; `; else` compiles.
- expression-parser.ts is back to main's version (bracket-in-key fix removed, filed), and so is the is-predicate-regex test expectation.
- Four gaps filed: raw map reads (HIGH), arithmetic / typeof, bracket in key, `;; else`.
