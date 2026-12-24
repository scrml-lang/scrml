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
