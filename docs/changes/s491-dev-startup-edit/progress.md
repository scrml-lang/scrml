# progress — s491-dev-startup-edit
- started from origin/main bcb63dc95 in /c/Users/pjoli/Documents/GitHub/scrml/.claude/worktrees/agent-a86e5bef65b1dfbfb
- reproduced on unmodified dev.js: all edit cases of dev-edit-during-compile.test.js fail; the unchanged-start control passes
- fix: pre-compile snapshots (snapshotCompileInputs) + one sweep after registration; no timestamp comparison
- real `scrml dev` run, external edit between the startup compile and "Serving": base stays stale (0 recompiles), fixed recompiles once
- commands/dev-*.test.js: 28 pass, 1 skip, 0 fail
- gap g-dev-startup-edit-missed-s490 narrowed to the scripts/scrml-boot.ts half
- r1 (review fix round, /c/Users/pjoli/Documents/GitHub/scrml/.claude/worktrees/agent-adc7c2b86cd43f72d): F1 reproduced on 8c078cc74 (extension-less missing import: 0 recompiles, GET 500; 3 new tests fail); fixed by recording an absent baseline for each fallback name; F3 test added; F4 specifier memo added
- r1: ledger: filed g-compile-watch-startup-edit-missed-s491 (verified), extended g-dev-missing-helper-dep-not-watched to .scrml imports (verified). Base CLI with the export stubbed: all 10 edit cases fail, both no-edit controls pass
