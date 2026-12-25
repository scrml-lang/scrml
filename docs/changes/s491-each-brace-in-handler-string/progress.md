# progress — s491-each-brace-in-handler-string
- started from origin/main 4fc1e213f in /c/Users/pjoli/Documents/GitHub/scrml/.claude/worktrees/agent-a3a6647ed6eb3eec0
- reproduced on unmodified code: `<ul><each …><li><button onclick=${ @s = "{" }>…` exits 0 with no row code
- cause: the each body is split again and `_subBs.errors` was dropped (ast-builder.js, each-block limb); the attribute scanner counts braces inside strings, so the button and li never close
- goal 2 (make the string case compile) not done: three readers count the braces (splitter scanAttributes, tokenizer.ts, native parser); tokenizer.ts is off limits and a one-reader change is what PR #2425 showed to be unsafe
- fix: unreadBodyErrors, reported only when content was lost. Two narrowings found by probes: a stray `}` in row text and a lone `{` in a native-read match arm render correctly on main, so they stay accepted
- existing ledger entry found (g-button-vanishes-when-row-handler-contains-json-parse-brace, S446); narrowed instead of filing a duplicate; one silent sibling filed
- corpus differential, old main 4fc1e213f vs this change, 5,236 tracked .scrml outside self-host-v2 (one file, nested-comments.scrml, hangs on both): no new error, no lost error, no output change. Two files differ in the build id only, and that id also differs between two runs of main
- seeded fuzz of row / arm / component / snippet bodies: every newly refused program had lost an element or text on main; no output change among accepted ones; one silent sibling class left (filed)
- match-arm-comment-angle-bracket-opacity.test.js pinned a silent loss as "clean" (a `/* <form> */` in arm markup dropped the whole arm); it now pins the report
- CI: whole-error-binder-escapes-s470.test.js pinned a second silent loss (`${"!{"}` in an each-bearing arm: main emits the arm empty); it now pins the report, with the escaped twin clean

## r1 (fix round after review of c8249b08f)
- worked detached in agent-a2a5cbe72b0fc5fd6; every finding reproduced against 34201ed8d first
- findings 1 and 2: `bareArmBodyRoute` (arm-body-reader.ts) is now the one rule for which parse an arm is lowered from; emit-match.ts, `readBareArmBody` and the ast-builder all ask it. No consumer decision changed
- finding 3: the brace-count precheck is gone. "Tail reached" alone was not sound without it: a closed element with no text at the tail (`<p>a { b</p> } <b></b>`, `/* <form> */<p>x</p>`) was refused, so a closed element now counts with its whole extent
- found by my own fuzz and closed: an unclosed `${` / `#{` outside every element (`<A>${"a { b"}keep</>` emitted an empty arm, the native parser reports nothing); a component or interpolation left raw on the native route; a false refusal of plain HTML read as text after a lone `{` (an arm's text goes to innerHTML, so it still shows)
- finding 4: neutral advice. `${"{"}` for text is refused in `fallback=`, `renders`, `:let` and snippet bodies, so the message names `${"\x7b"}`, which compiles in all nine body kinds
- finding 5: ledger corrected and two gaps filed. finding 6: PR body
- still silent in an arm, all pre-existing and filed: a lone brace in a string in an attribute value; a `{` in text with a later partner; `a < b`; control-flow text in `<pre>`

## r2 (stop rule, on top of 89c11157f)
- the `<match>` arm reporting is out: `_isPlainHtml` refused arms that main emits complete (`<p>a { x</p><b class = "x">T</b>`). `arm-body-reader.ts`, `emit-match.ts` and the arm limb of `ast-builder.js` equal 34201ed8d again. An `<each>` inside an arm still reports
- proof, new head against 34201ed8d and 89c11157f, diagnostics and output compared exactly: arm fuzz 5,600 all equal to main; the reviewer's 6,022 programs: each equals main (arm bodies) or 89c11157f (everything else), none differs from both; 106 match files equal to main apart from differences caused by the tree path
- the arm loss is filed as g-match-arm-content-silently-lost-s491 with the false-refusal shapes
- g-impl1-attr-brace-string-…: the trigger was wrong (any later `}`, not only one before a `/>`); corrected after reproducing
- two gaps filed (`}` in an interpolated string in an arm; `//` after a lone `{`), one shape added to g-sym-match-walk-skips-rows-and-chain-branches-s469
- not reproduced as briefed: `<p>${"a } b"}K</p>` is wrong only in a native-read arm. The top level and rows show it correctly; a row has the defect with a backtick template

## r3 (on top of 9bd9076ba)
- false refusal fixed: in a row a `${…}` after a lone `{` is still interpolated (`Set { ${r.name} end` is complete on main), so `unreadBodyErrors` looks for tags only
- left as is: `T { ${"<b>"} x` is refused (LOW, in the ledger)
- ledger: when a row with a never-closing `{` and a `//` comment is refused; the backtick form of the `}` gap in an arm with a component
- proof: 54 tests pass (25 fail on 34201ed8d, 9 on 9bd9076ba); of the 6,022 reviewer programs only the two `{ ${…}` row shapes change, both back to main; fresh fuzz of 2,800 row / empty / slot / component / snippet / template bodies: no output change, no false refusal
