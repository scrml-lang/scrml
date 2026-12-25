# Fix round r1: PR #2430 (engine writes in function values and loops), branch `fix/s491-engine-write-in-function`, reviewed head 750c6b32e806c41d9f8a6803484dcb55ec725fc8
Verdict FIX-ROUND. Every listed shape does enforce `rule=`, but routing the WHOLE function value through the tree lowering changes unrelated statements. PA reproduced H1 and M1 (`C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/triage/eng2/{comp,iife}.scrml`; copy them). Reviewer scratch: `.../scratchpad/r2430` (read-only).
- **H1 HIGH, new, silent:** `() => { @f.a = 5; @phase = Phase.Busy }` loses the compound-field write (`@f.a` stays 1; BASE 5). Also in a callback inside a named function.
- **M1 MED, new:** a valid IIFE is refused, in named functions too: `const r = (() => { @phase = Phase.Busy; return 4 })()`.
- **M2 MED, new, silent:** `const é = 3; @phase = Phase.Busy; @n = é` gives null.
- **M3 MED, new:** `() => { @phase = .Nope }` compiles; with `rule=*` it commits an undeclared state. A named function gives E-TYPE-063.
- **M5 MED, new:** code that worked is refused once the function also writes an engine cell: `debugger`, comma declarations, some comments, non-ASCII names, try/catch and others; a mere mention of `@phase =` in a string or comment triggers it.

## Required property
A function value that BASE compiled keeps BASE's emitted code byte for byte, EXCEPT that each engine-cell write in it becomes the checked write. No code BASE accepted may be newly refused, other than an engine write the SPEC forbids.

## Design direction (PA recommendation; use a better one only with the same guarantee)
Do not re-lower the body. Keep BASE's text lowering, then replace only the write: BASE emits `_scrml_cs_reactive_set("phase", <expr>)`; find those calls by PARSING the emitted function (acorn), not by regex, so strings, comments and shadowed names cannot match, and replace each with the same checked write a named function emits (transition table, hooks, onTimeout, idle watchdog, history, internal rules; reuse the existing emitter). Mind value position (`x = (@phase = ...)`), nested functions, `await` in the value, and a machine-bound legacy cell. If an emitted function cannot be parsed, keep BASE's text and file the shape; do not refuse.
- Bare variants (`.X`) and `.advance(.X)` in a block arrow did not compile on BASE. Accept them only if an unknown variant is also refused (E-TYPE-063); otherwise leave them refused as on BASE and file it.
- The other parts of the PR (loop bodies in named functions, match-expression arms, lift, component and later-mounted handlers, timers) stay ONLY where they pass the same property. Drop any part that does not; a smaller PR is the better result.

## Also
- Test H1, M1, M2, M5 shapes, and each "other statement" kind beside an engine write, against BASE's behaviour.
- **Ledger text** (progress.md and PR body): complete the open list with the reviewer's M4: derived engines written from a function value, C-style `for` header callbacks, `(@phase) = ...`, callbacks in `if=(...)`, and callbacks or loops in `on mount` / `when`. PR #2427 is on main now, so merge origin/main (no rebase) and edit docs/known-gaps.md yourself: mark `g-engine-write-in-function-handler-bypasses-rule-s491` `narrowed`, naming what is left. `<each>` rows stay open; emit-each.ts is still not yours.
- Your report said writes in a file that IMPORTS the engine are never checked. The reviewer could not verify it. Build a minimal two-file repro, run it on BASE, and file it as its own HIGH gap if true.
- Correct the refusal list and every claim in the PR body.

Proof: compile-and-run differential, BASE against HEAD, on seeded random function bodies mixing engine writes with every other statement kind: same result except where BASE applied an illegal transition or skipped a hook. Plus the 207 engine files and the existing test files.
Stop rule: if the property cannot be met for function values, revert that part, push nothing new, and report.
At most 1 bun process at a time. Scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/f2430
