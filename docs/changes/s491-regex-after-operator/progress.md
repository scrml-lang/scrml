# progress
- startup gate ok; base bcb63dc95; branch fix/s491-regex-after-operator
- reproduced on base; locus held (isRegexContext), refined: `++`/`--` were regex context (wrong), `->`, `<`, `>`, `/` also missed
- fix 1: whitelist + markup guards. Probe found a bare regex at an unterminated line end would delete the next statement (open ast-builder gap) -> narrowed there
- probe found arms ending in a bare regex went from refused to padded -> arm bodies always read as regex
- corpus (block split + AST, 5633 files): 1 hit, `< / >` re-joined closers in examples/12 -> guarded; 0 hits after
- fuzz: 800 expressions (seed 31) 800/800 correct vs 404 on base; no-`;` variant 200: 0 worse
- CI integration (1/3) on da472fb1d: 17 fix-s66 tests failed (regex after a block `}` is misread as division; its `\/` was then taken as an operator + regex) -> an escaped `\/` never opens a regex; tests unchanged
