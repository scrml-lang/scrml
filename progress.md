# fix-2123-r6 progress (drop before final push)
- merged origin/main 427286b13 into origin/s483-host-render-request 3cd122c3c (local branch s483-2123-r6)
- item1: px5 applied to runtime.js (retryWatch) + header comment — COMMITTED
- item1 tests: alt_gate happy-dom + Chromium N4/N4b; on r5 runtime: 3/3 FAIL (maxGap 72 ms; lat 994 ms x2); on head: file 49/0 with Chromium
- item3: extra macrotask in uncaused write stream test
- TODO: item2 text (SPEC §6.15, gap), item4 equality set, gates
