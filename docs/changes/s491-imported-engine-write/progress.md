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

## S493 — landing bar, written BEFORE this round's evidence
The PR's own required property is PARITY: "an importer behaves exactly like the declaring file; a legal
write that works today still works; nothing else changes."
Bar: **#2436 merges when no shape exists where a write to an IMPORTED engine behaves differently from the
same shape in the declaring file.** A hole that affects the declaring file equally is NOT this PR's to
close: it is filed and fixed on its own. Absolute-consequence worsenings that parity alone does not cover
are weighed separately, on measured adopter exposure, and recorded either way.

## S493 — r2 MED: reproduced, and it is PRE-EXISTING, not this PR's
Probe `zz-probe-s493.browser.test.js` (deleted before commit; cases folded into the real test file).
Engine: `Idle -rule-> Busy -rule-> Done`. The move attempted is the ILLEGAL `Idle -> Done`.

| shape | main 4cbc2eadc | this branch 83109a1f9 |
|---|---|---|
| component (its file imports the engine) in a PLAIN slot | write LOST to a phantom cell, silent | **refused, E-ENGINE-INVALID-TRANSITION** ✓ |
| same component in an `<each>` row | write LOST to a phantom cell, silent | commits UNCHECKED, Idle→Done |
| same, callback in an interpolated attribute | write LOST, silent | commits UNCHECKED |
| same, with `show=(…)` present | write LOST, silent | commits UNCHECKED |
| **same-file engine, block arrow in an `<each>` row** | **commits UNCHECKED** | commits UNCHECKED (unchanged) |
| same-file engine, bare assign in an `<each>` row | refused ✓ | refused ✓ |
| same-file engine, block arrow in a PLAIN slot | refused ✓ | refused ✓ |

So PARITY HOLDS on the branch: in an `<each>` row the importer and the declaring file both commit
unchecked. The hole is NOT introduced here — it is live on main today for a file's OWN engine.

## S493 — root, traced (the brief's locus did NOT cover this)
`emitEngineHandlerBody` (codegen/emit-each.ts:4588) intercepts exactly two TOP-LEVEL shapes:
`node.kind === "assign"` with an engine-var target, and `node.kind === "call"` of `@engine.advance`.
A handler whose write is NESTED — a block arrow `${() => { @phase = Phase.Done }}`, an expression arrow,
a callback, an interpolated attribute, `show=(…)` — parses as `arrow`/`call`/etc., falls through both
branches, returns `null`, and the fallback emits a bare `_scrml_cs_reactive_set("phase", v)`.
Emitted proof, same page, same chunk: plain slot gets
`const { __scrml_engine_port_phase: … } = _scrml_modules[…]` + `…_port.set(v)`; the `<each>` row gets
`_scrml_cs_reactive_set("phase", Phase.Done)` and no port alias at all (the alias is then pruned by the
post-emit unused-port sweep in emit-client.ts, because nothing references it).
The resolver is NOT at fault: with S493_DEBUG the engines map is identical for both pages
(`app.scrml … resolved=["phase"]`), so `buildEngineBindingsMap` carries the port in both.
`<each>` and `${for…lift}` share this interceptor (Bug 65, S157), so both row forms have the hole.
