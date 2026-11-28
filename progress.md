# s483-self-render r4 (crash anchor — dropped from the PR at the end; copy at ~/.cache/scrml/review/s483-2139-r4/)

- [x] item 1 code: ownField takes the use's attrs (StarHop.oset); attribute default read whatever mode unless the use sets it; sd keyed by decl + attr names (422cb489f)
- [x] slice + Chromium tests (a06/a07/c03 accept; a12/a13 refused; two-use; derived-from-attr)
- [ ] SPEC r4 amendment + r3 direction LOW-2 + gaps (constant-guard list, bare-sibling attr note)
- [ ] probe re-runs p, q2, r, r2, r3, rb, h, h2 head vs r3 (8ee0b3e1f)
- [ ] gates
NOTE: a13 (`sh=(false)`) is REFUSED by the rule (attribute guard walked through) — brief said "stays accepted"; surfaced.
NOTE: free mem pinned at 13 GB by long-lived chromium renderers (days old); ran at 13 with MemoryMax=6G.
