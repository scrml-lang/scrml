# s491-hooks-payload-variants — progress

- Base b3cf8b787. Reproduced on unmodified code: no hook with a payload variant on either side of its edge ran.
- Locus HELD, refined: `emitHookArm` (emit-engine.ts) compares the cell value with a name; two emit lines (`effect=`, `<onTransition>`).
- Second half found: the state-child's payload bindings (§51.0.B.1) were never bound in a hook body or guard. With only the tag
  comparison fixed, `<Busy(id)>`'s hook reading `id` would have thrown ReferenceError. Bound from the edge's own value.
- Third: an engine-direct `<onTransition from= to= once>` used an undeclared flag (ReferenceError, unit variants too). One condition; fixed.
- An enum declared in the file with no payload variant keeps its emitted text. An imported enum gets the tag form.
- Corpus: 207 tracked .scrml with an `<engine` (outside self-host-v2) compiled before / after: 0 differences.
- Filed, not fixed: see the five entries after `g-engine-hooks-skip-payload-variants-s491` in docs/known-gaps.md.
