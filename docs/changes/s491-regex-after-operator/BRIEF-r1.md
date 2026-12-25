# Fix round r1: PR #2428 (regex after a binary operator), branch `fix/s491-regex-after-operator`, reviewed head 4477e739fdf96f8109fd306d83fbef7dd4f812c2
Verdict FIX-ROUND. PA reproduced both HIGHs (`C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/triage/rx/f1.scrml`, `f2.scrml`; copy them). Reviewer scripts: `.../scratchpad/r2428` (read-only: m1.ts, c3.ts, c5.ts, fuzz.ts, corpus.ts, perf.ts).
1. **HIGH, new, silent:** markup text in logic. `lift <li>A+ / <a href="/x">y</a></li>` now emits `href="/ x "`. Also `docs - /api <a href="a/b">`, `${x}% / <a ...>`, `step -> /next <a ...>`, `rate - / <br/> ...`, and an `if/else` lift whose else arm is lost.
2. **HIGH, new:** a regex already misread as division (after a block `}`, or on a new line with no `;`) whose body ends in an operator: `/\d+/.test(a) && /"/.test(a);` after `if (a) {...}`. Its closing `/` follows `+` and opens a false regex; following statements vanish, or valid code gets E-SCOPE-001. The `\/` guard hides one case only (`/a+/`, `/a*/`, `/\+/`, `/[+/]x+/` still fail). Same cause breaks `fix-terminators` and `fix-s66` on files they fixed before.

## Required property
Every program BASE lexed correctly must lex identically. A `/` after `+ - * % / < >` becomes a regex ONLY when that is certain; in any doubt, BASE's reading stands. Coverage may shrink; correctness may not.
Design direction (improve it if the guarantee is as strong): certainty needs BOTH
 (a) no markup in play: nothing that looks like a tag (`<name`, `</`, `/>`) in the literal being opened, nor open around the operator. Decide by a rule that cannot be fooled by missing `;` or line breaks; "any tag-like text earlier in this logic content means BASE reading" is acceptable;
 (b) no doubtful `/` earlier in the statement: if an earlier division-read `/` follows a block `}`, a line start, or another unproven position, keep BASE's reading for the rest of it. Then the `\/` guard should be unnecessary: remove it if so.
Keep the `++`/`--` postfix part only if it meets the same property.
One forward-carried state is better than backward scans per `/`: the reviewer measured quadratic time on `x + /re/` repeated 8,000 times (56 ms to 1,900 ms). Must be linear.

3. **MED, false claim:** `literalEndsUnterminatedLine` does not save the next statement for `const t = "x" + /a b/` + newline: BASE and HEAD both delete it (only `/a b/g` keeps it). Correct the comment, PR body and ledger; test the flagless form; do not add padding where nothing can be lost (`... + /a b/` + newline + `+ 'y'`) if that is simple.
4. **MED, docs:** the cited §7.2.2 rules 3a and 5 are in the superseded S446 text. Cite the rules in force (current rule 4: a newline is whitespace, so `i++` newline `/ 2 / 3` divides). Fix the test title; keep BASE behaviour for that case and note the divergence in the ledger.
5. **MED:** complete the ledger's "Left" list with what stays misread, including `n < /b>c d/.source` (BASE silently deletes the statement) and every shape your certainty rule leaves on BASE's reading. Narrow the duplicate `g-tokenizer-regex-after-plus-minus-lexed-as-division-body-space-padded` as well (you are authorised to edit it).
6. **LOW:** restore an assertion on the E-PARSE-001 text that names the parenthesised spelling.

Proof: your own fuzz MUST include markup text containing `+ - * % -> < > /`, attributes with slashes, statement-leading regexes after `}` and after unterminated lines, regex bodies ending in every operator, and missing `;`. Zero cases correct on BASE and different on HEAD (token streams and emitted code). Rerun the corpus streams, fix-s66, fix-terminators, arm-list tests and perf ON THE FINAL COMMIT.
Stop rule: if the property cannot be met by a small rule, stop, push nothing and report. Plain `"x" + /a,b/.source` in a function without markup is the minimum worth shipping.
At most 1 bun process at a time (memory is tight). Scratch: C:/Users/pjoli/AppData/Local/Temp/claude/s/676973821182/scratchpad/f2428
