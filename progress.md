# fix-2123-r6 progress (drop before final push)
- merged origin/main 427286b13 into origin/s483-host-render-request 3cd122c3c (local branch s483-2123-r6)
- item1: px5 applied to runtime.js (retryWatch) + header comment — COMMITTED
- item1 tests: alt_gate happy-dom + Chromium N4/N4b; on r5 runtime: 3/3 FAIL (maxGap 72 ms; lat 994 ms x2); on head: file 49/0 with Chromium — COMMITTED
- item3: extra macrotask in uncaused write stream test — COMMITTED
- item4: eq set in ~/.cache/scrml/review/s483-2123-r6/eq.out — all equal r5 vs r6 except N4/N4b/alt_gate (fixed); batch.out running
- item2: SPEC §6.15 body/normative/r5 prov/r6 prov + gap header/(x)/What is left/Grade — edited, to commit
- TODO: gates (gates.sh: slice browser conf-head conf-main hgs1 hgs2), runtime size, drop progress.md, push
