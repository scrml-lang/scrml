# s491-imported-engine-live-text — progress (append-only)

Stacked on `fix/s491-imported-engine-write` (#2436) at 32a8ae80f.

## Reproduced on 32a8ae80f (unmodified)
About 60 shapes, each run with the engine in the same file and imported; read at load, after a write from the importer, after one from the
declaring file. Text frozen in every host, directly or through a same-file function. Attributes, `<each>` and lifted rows, `when`, `<match on=>`,
derived cells and `<textarea>` already followed.

## Locus
HELD: `collectReactiveVarNames` holds the file's own cells and `emit-html.ts` filters a text's reads by it. REFINED:
- the collector itself is left alone: its other callers ask "does this file declare `session` / `currentUser`?", an auth question;
- `emit-css.ts` filters by the same set, so `#{ color: @phase; }` was refused (E-THEME-TOKEN-UNKNOWN);
- a component inlined from a file that imports the engine: its import joins the page's import list after SYM bound names, so
  `buildCellOwnerMap` missed it and the text was empty.

## Built
`installImportedEngines` records what it resolves (derived engines included) in `imported-engines.ts`; `collectReadableCellNames`
(display wiring, styles) and `buildCellOwnerMap` read that. No second resolver.

## Checked
- New test file: 37 tests; 28 fail on 32a8ae80f.
- One drawing per write; none from a branch taken away or a region replaced by a soft navigation.
- 350 tracked files with an engine or a `.scrml` import, outside self-host-v2: output, errors and warnings equal to the base's.
  So no tracked file outside the tests shows an imported engine as text.
- Text on an imported channel's cell updates, before and after.

## Filed, not fixed
g-text-calling-imported-function-not-live-s491, g-derived-engine-when-and-match-never-update-s491, g-imported-engine-read-refused-shapes-s491.
