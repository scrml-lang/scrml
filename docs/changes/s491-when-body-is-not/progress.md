# progress (append-only)
- Startup gate passed; branch from origin/main 2c54fa38a. Reproduced: `if (@m["k"] is not)` in a `when` body emits `=== null`.
- Root cause: rewrite.ts `_rewriteNotSegment` reads one code segment at a time; a string/template/regex/comment inside the operand ends the segment. Prepass added (`lowerIsOpsSegmentReaderMisses`), reusing `scanVariantOperandStart` (the `is .V` reader).
