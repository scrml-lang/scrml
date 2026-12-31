# s491-hooks-payload-variants — progress

- Base b3cf8b787. Reproduced on unmodified code: no hook with a payload variant on either side of its edge ran.
- Locus HELD, refined: `emitHookArm` (emit-engine.ts) compares the cell value with a name; two emit lines (`effect=`, `<onTransition>`).
- Second half found: the state-child's payload bindings (§51.0.B.1) were never bound in a hook body or guard. With only the tag
  comparison fixed, `<Busy(id)>`'s hook reading `id` would have thrown ReferenceError. Bound from the edge's own value.
- Third: an engine-direct `<onTransition from= to= once>` used an undeclared flag (ReferenceError, unit variants too). One condition; fixed.
- An enum declared in the file with no payload variant keeps its emitted text. An imported enum gets the tag form.
- Corpus: 207 tracked .scrml with an `<engine` (outside self-host-v2) compiled before / after: 0 differences.
- Filed, not fixed: see the five entries after `g-engine-hooks-skip-payload-variants-s491` in docs/known-gaps.md.

## Fix round r1 (review of 1c99b3e93; main merged in at 4c9a442ba)

- M1: `emitHookArm` binds the payload names of every state the engine is nested in, read from the outer cell at firing time, nearest name
  first, null once the outer engine has left. All in the hook emitters. 15 new cases; 14 fail at 1c99b3e93.
- M2: not a hook defect. Bun 1.3.14 drops `declare(…);` statements, so `fn-name-rename.ts` sees no scopes; right on 1.4.3 (CI's pin). Filed
  (`g-user-fn-rename-ignores-shadowing-on-bun-1-3-s491`); that file is outside this lane.
- Still open for nested engines: outer names outside hooks (`g-nested-engine-outer-payload-binding-outside-hooks-s491`).
- Fuzz against a model: 300 single-engine and 400 nested programs (two and three levels), 0 mismatches. Corpus: 209 files, 0 differences.
