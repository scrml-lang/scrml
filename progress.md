# s483-invariant-3 fix r1 (#2143) — progress (crash anchor; dropped from the PR at the end)

Local branch s483-inv3-r1 (origin/s483-invariant-3 @ 1c44d9f36 + merge origin/main 427286b13); push to origin s483-invariant-3.

- F1: print-server.scrml — channel invs' functions (channelInvFns → fnClosureOf) printed at MODULE level beside the desc.
- F2: server-runtime channel() carries invs; foldOf judges init/reset; no-fold relay judges stateless (close 1008); runtime channelInvJudge exported + fail-closed on non-trap errors; client baseOf judges __base.
- F3: analyze Typing.takes (InvTake) recorded in boundValue + annotated-local assign (recordTake); lower takeChecked in lowerExpr; localRowCheck removed (subsumed).
- L1: server-runtime ownerOnWire strips (file:line) from 400 bodies.
- TODO: build + probes; tests; SPEC/gap text (F2, F3, L2, INFO, item 7); gates.
