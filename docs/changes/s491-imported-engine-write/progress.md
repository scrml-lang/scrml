# s491-imported-engine-write — progress (append-only)

Stacked on `fix/s491-engine-write-in-function` (#2430) at 708b3c4ae.

## Reproduced on 708b3c4ae (unmodified)
`app.scrml` imports `phase` from `eng.scrml`: `@phase = Phase.Done` from Idle emits `_scrml_cs_reactive_set("phase", Phase.Done)` and commits;
`@phase.advance(.Busy)` (legal) emits `_scrml_cs_reactive_get("phase").advance("Busy")`, a TypeError.
Also seen there:
- `@phase = .Busy` in an importer is refused, E-VARIANT-AMBIGUOUS (the importer has no type for the cell);
- through a re-export the importer keys the cell under the RE-EXPORTER's token (`buildCellOwnerMap`), so it reads and writes a slot nothing owns.

## Locus
HELD: `buildEngineBindingsMap` collects this file's declarations only. REFINED: it is one of eight collectors; the sets of names / message arms
beside it, the cell owner map and the typer have the same limit.

## Design (option (a), one copy of the truth)
1. The declaring file emits, for each exported engine another file imports, one PORT object next to its tables and hook function:
   `{ set, restore, advance, advanceRestore, send }`. Each method body is what `emitEngineWriteGuard` / `emitEngineAdvanceCall` /
   `emitEngineMessageDispatchCall` emit for a write in that file. No table or hook crosses the module boundary.
2. The port is registered in the existing `_scrml_modules` footer under the engine's own exported name. That name was destructured by
   importers already and was always `undefined`; so `import … as p`, `export … from`, `export *`, load order and the esm transform need nothing new.
3. The importer binds it to a compiler-owned alias (a parameter may shadow `phase`) and calls it. The importer's `EngineBindingInfo` carries `port`,
   so every emitter that checks a same-file write checks an imported one through the same code path.
4. An imported cell's key is resolved to the module that DECLARES it (`resolveExportedBinding`).
5. Typer: a bare variant written to, or advanced on, an imported engine cell is typed by the engine's `for=` / `accepts=` enum. Reads are untouched.
6. A write to an imported `derived=` engine is E-DERIVED-ENGINE-NO-WRITE, by the walker the declaring file uses.
Not a runtime or module-loading change: a program that imports no engine is emitted as before.
A file that declares its own cell or engine under the imported name keeps its present behaviour.

## Built
All six design points, as written. New file `compiler/src/imported-engines.ts` is the one resolver; SYM, the typer and codegen read it.
The re-export key defect is confirmed by running: on the base the re-export tests fail, after the change they pass.

## Checked (base 708b3c4ae)
- Same body in the declaring file and in an importer, trace by trace: about 45 statement and handler shapes, plus payload, message arms,
  history, `internal`, timers, audit, `pinned`, a component's file, two importers. Equal, except
  `.advance` of an unknown variant under `rule=*`, where the importer keeps its TypeError.
- ESM output executed: the illegal write throws, the legal one commits.
- Recompile after an edit to the engine file only, in one process: the table follows, the importer's chunk changes in its build id alone.
- All 352 tracked files with an engine or a `.scrml` import, compiled by the base and by this change: equal output, errors and warnings.
  (Four `stdlib/` files were compared with each compiler's own copy; one then differs in the path-derived build id.)
- Circular import stays E-IMPORT-002.

## Not done, in the ledger
Auto-import of the engine with its type (§21.8 example); an own cell under the imported name. Library mode and the legacy
`@st: Flow` over an imported machine are refused at compile time, before and after.

## #2430 merged into main
Merged origin/main in (no rebase); main is the base from here.

## Fix round r1 (review of 32a8ae80f)
origin/main merged in again (#2433, #2434); base for this round is main 912908f74.
1. A field of a compound cell (`<f><phase> = 0</>`) is the cell `f.phase`, never an engine write: closed in the state-decl emitter (the declaring
   file had the same load crash) and in the derived-engine write walker. A cell a component declares under the engine's name keeps its own cell.
2. The engines a file imports are now resolved once in api.js, from the imports as written, and extended after component expansion with those
   an inlined body means (its own file's import, alias or declaration). The one map feeds the typer, the cell keys and the port bindings, so a
   body's reads and writes agree. Where two bodies, or a body and the page, mean different cells by one name, the name is left out: reads and
   writes stay as on the base (filed, g-component-cell-name-clash-unchecked-s491). So too for a component that writes an imported derived engine.
3. `export { phase }` beside the engine, and import-then-export in a middle file, resolve to the engine.
4. Bare payload variants reach a handler's assignment and `.advance` through TS's `__variantFields` stamp.
5. The port is registered as `__scrml_engine_port_<name>`; `${phase}` in an importer is a value of nothing again.
6. Ledger: main entry NARROWED; the undeclared write and the auto-import question are two entries.

Checked: the reviewer's c1-c13 against their base and old-head results; 26 component/field shapes clicked on base and here; the parity probes;
ESM output executed, a component page included; 352 corpus files equal to main (one stdlib file differs in its path-derived build id).
`@zork = 3` is refused in some positions and accepted in others (table in the ledger), so "any undeclared write" was too wide a claim.
