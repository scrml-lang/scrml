# progress (append-only)
- Startup gate passed; branch from origin/main 2c54fa38a. Reproduced: `if (@m["k"] is not)` in a `when` body emits `=== null`.
- Root cause: rewrite.ts `_rewriteNotSegment` reads one code segment at a time; a string/template/regex/comment inside the operand ends the segment. Prepass added (`lowerIsOpsSegmentReaderMisses`), reusing `scanVariantOperandStart` (the `is .V` reader).
- expression-parser.ts `scanLhsLeft`: brackets inside literals hidden from the scan (the placeholder was written into the key); `?.` read as a member link.
- Fuzz (when body and function, executed, against a JavaScript oracle): no wrong answer on the branch; nothing right on main changed.
- Corpus: 411 tracked files compiled on base and branch; no difference in codes or output apart from one embedded checkout path.
- A `<#id>` base is read in text only for `is not` with a literal key: the broad form made a mistyped request id a throwing read (caught by request-ref-is-some-value-bool-class-attr-misroute).
- Test expectation changed: is-predicate-regex-comment-literal-blind (`/a/.test(x) is not` was refused, now compiles and is right).
- #2433 merged first: its entry (g-impl1-when-body-is-not-literal-key-null-only-s491) is kept and resolved here; the duplicate this branch had filed was removed.
