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
