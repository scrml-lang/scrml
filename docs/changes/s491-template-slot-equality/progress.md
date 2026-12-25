# s491-template-slot-equality — progress

- Reproduced on 2c54fa38a: `` `${x == 1}` `` in a client function and `title="t${@s == 1}"` are emitted with JavaScript's `==`.
- Loci: `emit-expr.ts` `emitLit` (a client template with no `@` / `.variant` returned `node.raw`) and `rewrite.ts` `rewriteTemplateAttrValue`
  (no equality pass). Server functions, `<each>` attributes, lift attributes, engine and handler templates with a cell read were already right.
- First cut: emit every client slot from its tree. Dropped. Against main it refused an immediately called block arrow in a slot, and lost
  parentheses in `(n & 1) == 1`, `n + 1 == (n > 9 ? 1 : 2)`, `new (n.k())()` and `(n?.a).b`: printer defects that a slot's kept text does not have.
- Final: `lowerEqualityOps` on the kept text at both sites. Only the `==` / `!=` nodes change.
- Corpus, emitted JS and diagnostics, main b3cf8b787 against this branch: 734 tracked .scrml with a template slot (outside self-host-v2), each compiled
  on its own; 423 emit JS, 346 report an error on both sides. 0 differences. A control file with the defect showed every expected change.
- Tests: 11 in `compiler/tests/integration/s491-template-slot-equality.test.js`, run from the emitted files, with a 120-expression seeded differential.
- Filed: g-impl1-template-slot-other-lowerings-skipped-s491 (map reads, `not`, `log`, bare variants in a slot).
- r1 (review of #2438, F1): two absent operands, one `undefined` and one `null`, were equal in a slot on main and unequal at 4414c5f7e. `lowerEqualityOps` has a new
  option `absentEqual`, off by default, set at the two slot call sites: when both operands can be absent, each is written `x ?? null`. Three tests added; at 4414c5f7e
  the two absent-pair tests fail. The reviewer's c3 programs give main's answers. The reviewer's fuzz, against an independent oracle that counts an absent pair as
  equal: 1,800 slot results and 600 attribute results, 0 differences.
  Side effect: when both operands are `.name` / `.length` / `.size` / `.byteLength` reads they go through the helper, so two equal structs held in a field called
  `name` compare equal in a slot. Outside a slot that is still g-eq-primitive-by-member-name-s468.
