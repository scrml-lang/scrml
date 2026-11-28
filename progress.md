# s483-invariant-3 — Q21 lane 3 progress (crash anchor; dropped from the PR at the end)

Branch s483-invariant-3 from origin/main d2b415599 (contains #2128).

## Item 1 — P1 perf (DONE, own commit)
- analyze invDeepAt: stops at the first named live type below the root -> one `deep` InvCheck (InvCheck.deep = type sym id).
- analyze invTypeChecks: per-type checks (members' deep checks + own clauses).
- lower invTypeFns: one Fn per live type `invariantsOf<T>(v, loc)` (syms: -1000000 - 4*typeId - k).
- runtime invDeep: check `[at, fn, [], owner, "deep"]`; visited set per top-level check (DAG values judged once).
- perf (head): n12w2 0.34s/3.6KB, n14w2 0.34s/4.0KB, n16w2 0.33s/4.3KB, n16w3 0.34s/5.1KB.
- tests: slice-m4/invariant-lane3-s483.test.js (P1 block); invariant-r2 H4/H5 text pins updated.
- gap text "capped at depth 16" corrected (known-gaps g-boot-invariant-boundaries-lints-s483 r3 para).

## Next
2 boundaries (server param entry, SQL row — unrepresentable today (§14.8.8 not built), channel receiver (3), server return in client continuation)
3 bind refusal-with-keep + W-BIND-INVARIANT-FIELD
4 W-INVARIANT-SPLIT-WRITE
5 each row check-at-source
6 engine mapping decision
7 SPEC nit
8 §34/§66.20 rows, SPEC status, gaps
