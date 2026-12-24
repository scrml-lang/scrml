# Fix round r1: PR #2425 (brace in a string), branch `fix/s491-brace-in-string`, reviewed head b878d727121dabc92f2d7e474a43124e7ba12c54
Verdict FIX-ROUND. The PA reproduced these on both trees (`C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/pa2425/r.mjs`, usage `bun r.mjs <label> <worktree name>`; copy it, don't run it in place). Reviewer's cases and generators: `.../scratchpad/r2425` (`k4.mjs`-`k10.mjs`, read-only).

| Case (inside `<program>`) | BASE | PR |
|---|---|---|
| `"Name: ${@a.replace(/"/g, "")}"` as display text | compiles | E-CTX-001 |
| comment between functions: `/* Emits "{" first, ... then the } line. */` | compiles | E-CTX-001 |
| `const R = /"[a-z{]+"[}]/` between functions | compiles | E-CTX-001 |
| match arm `.A :> /"/.test(s) ? { "k": 1 } : { "k": 2 }` | compiles | E-CTX-001 |
| `` let v = `x ${a.replace(/[{]/g, "")} y` `` then `let w`, `return a` | E-CTX-003 | compiles, drops `let w` and `return a` |
| `g(){ return "{" }`, `f(){ if (1) { return "}" }` (missing brace), `h()` | E-CTX-003 | compiles, `h` nested in `f` |
| `function f(x = "{") { return x }` (PR says fixed) | E-CTX-003 | E-PARSE-001 |

## Required property
1. Whatever BASE splits without an error must split EXACTLY as BASE does (same tree, spans, raw text).
2. Whatever BASE rejects may only become accepted when the emitted program is right. Otherwise keep BASE's error, unchanged.

## Design direction (PA recommendation; use a better one only if it gives the same guarantee)
Split as BASE does. Only if that reports E-CTX-001/E-CTX-003 AND the source has a lifted declaration body holding a brace-bearing literal, split again with literal-aware brace counting. Keep the second result only if it has no error and every body lexed with certainty; otherwise return the FIRST result. Consequences:
- The "between bodies" quote probe goes away, or lives only inside the second attempt.
- If any body in the file does not balance, or is ambiguous, the first result stands (closes the missing-brace row).
- A regex holding a brace or a quote inside a template interpolation is not certain: downstream drops code after it (pre-existing, silent with `/"/g`). Keep the error and file the downstream bug as its own gap with a repro.
- Reuse the file's existing scanners (`mdSlotExtent` ~:402, `mdRegexLiteralEnd` ~:471, which take the regex decision from `tokenizeLogic`) instead of the hand-written previous-token table; that table does not know `:>`. Add only what markup needs. Expect the diff to SHRINK a lot; if the scope that remains is only plain strings in function bodies, that is acceptable: it is what #2334 reports. Say plainly what is left and file it.
- Second attempt runs at most once per split call; no recursion, no super-linear time. Check every caller of splitBlocks (ast-builder.js re-splits a run in `${...}` ~:26191; do not edit that file).

## Also
- Reviewer findings 7 and 8 (an SQL or `_={ }=` block in the same run brings the failure back as E-CODEGEN-INVALID-LOGIC on unrelated code; a `{@link ...}` JSDoc comment disables the fix for the file): rule 2 decides them. If they stay unfixed, file them.
- Correct every claim in the PR body, code comments and gap entry (parameter default; "never read worse than it was"; the not-fixed list). `resolved` only if #2334's class, strings in a bare function body, is closed end to end; otherwise `narrowed`.
- Tests must go through compileScrml and run the emitted code, not only splitBlocks. Pin every row above.

## Proof
- Block trees over all tracked .scrml, and a seeded fuzz with the reviewer's generators: ZERO cases where BASE had no error and HEAD differs.
- Compile-and-run fuzz: ZERO programs that BASE rejected and HEAD accepts with a wrong value.
- Compile comparison over the corpus, split into parallel batches (2 processes at most).

Stop rule: if either property cannot be met with a small change, revert block-splitter.js to BASE, push nothing, and report; the gap then stays open.
Scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/f2425
