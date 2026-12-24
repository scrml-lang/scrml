# progress — s491-each-brace-in-handler-string
- started from origin/main 4fc1e213f in /c/Users/pjoli/Documents/GitHub/scrml/.claude/worktrees/agent-a3a6647ed6eb3eec0
- reproduced on unmodified code: `<ul><each …><li><button onclick=${ @s = "{" }>…` exits 0 with no row code
- cause: the each body is split again and `_subBs.errors` was dropped (ast-builder.js, each-block limb); the attribute scanner counts braces inside strings, so the button and li never close
- goal 2 (make the string case compile) not done: three readers count the braces (splitter scanAttributes, tokenizer.ts, native parser); tokenizer.ts is off limits and a one-reader change is what PR #2425 showed to be unsafe
- fix: unreadBodyErrors, reported only when content was lost. Two narrowings found by probes: a stray `}` in row text and a lone `{` in a native-read match arm render correctly on main, so they stay accepted
- existing ledger entry found (g-button-vanishes-when-row-handler-contains-json-parse-brace, S446); narrowed instead of filing a duplicate; one silent sibling filed
