# progress — s491-dev-startup-edit
- started from origin/main bcb63dc95 in /c/Users/pjoli/Documents/GitHub/scrml/.claude/worktrees/agent-a86e5bef65b1dfbfb
- reproduced on unmodified dev.js: all edit cases of dev-edit-during-compile.test.js fail; the unchanged-start control passes
- fix: pre-compile snapshots (snapshotCompileInputs) + one sweep after registration; no timestamp comparison
- real `scrml dev` run, external edit between the startup compile and "Serving": base stays stale (0 recompiles), fixed recompiles once
- commands/dev-*.test.js: 28 pass, 1 skip, 0 fail
- gap g-dev-startup-edit-missed-s490 narrowed to the scripts/scrml-boot.ts half
