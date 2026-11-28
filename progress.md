# s483-self-render r3 progress (crash anchor; drop from PR at end; copy at ~/.cache/scrml/review/s483-2139-r3/)
- merged origin/main 427286b13 (conflict: analyze.scrml sinkDiags/typed line — kept both: selfMount/starThrough passes + withLive/invLiveFns)
- item1: ownField reads a Child field's init whatever its mode (WIP)
- harness: ~/.cache/scrml/review/s483-2139-r3/{probe.ts,click.ts,r2tree (git archive 204e7043f)}
- item1 DONE (ownField child init any mode); u07/u23/u27 accept+expand as base (click.ts); u08 refused
- hunt probes ~/.cache/scrml/review/s483-2139-r3/h,h2 (h01..h17) — results res/h*-{head,base,r2}.txt
- item3 message reworded (It is refused (§66.6.2) … locked field …); NIT-2 selfMountDiag use tag; NIT-1 = harness artifact (probe.ts MSG slice(0,3000)); all 4 reported on r2 + head
- item2/5 known-gaps + SPEC edits done; r3 amendment para added
- tests: slice render-cycle-s483 r3 describes; chromium r3 describe
- full probe set running: all3.sh (head, r2, base) -> res/
