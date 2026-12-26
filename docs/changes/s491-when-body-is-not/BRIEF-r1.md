# Fix-round brief (review of PR #2437 at fef2a59b8)

Verdict: FIX-ROUND. The core fix is accepted for plain objects.

**Required property:** no reading that is right on BASE changes; nothing refused on BASE becomes silently wrong or throws; no new refusal of a program BASE runs right. Where the right answer cannot be given, leave that operand exactly as BASE has it.

1. **HIGH, new, passes a ban check:** a TYPED map. `<bans>: [string: string] = ["u1": "spam"]`, then `if (@bans["u1"] is not)` in a `when` / `on mount` body or a handler ternary: DENIED on BASE, ALLOWED here (raw read instead of `_scrml_map_get`); `is given` went from refused to always false. Lower the map read if the map names reach this path simply; otherwise leave map operands as BASE has them. Cover computed keys, `.insert`, a map in a struct field, a parameter or local, sets. File the wider raw-read root as one HIGH gap with the hosts run.
2. **HIGH, new:** an operand based on a template with `${}` still becomes `=== null` while a neighbouring `is given` is lowered, so a refused `<each>` row `if=` compiles. Read the whole template, or keep the expression refused.
3. **MED, new:** an object-literal base, `{ a: 1 }["b"] is not`, throws. Read `{...}` as the base when it is an expression; otherwise leave it.
4. **MED, new:** `if (@m["p"] is not) @r = "T"; else @r = "F"` in a `when` body is refused (`;; else`). Keep it compiling and right.
5. **MED, pre-existing:** arithmetic and `typeof` differ between a function and a `when` body. Match only without a new operand scanner; otherwise ledger it.
6. **LOW, new:** quadratic time from two unanchored regexes. Look back over a bounded window.

Text: correct the "nothing right changed" evidence and the "Left as it was" list. Tests for each finding, run and clicked, with typed maps in every host the PR reaches; extend the fuzz. Merge origin/main in first. Push, wait for the gate, do not merge.

Stop rule: if item 1 cannot be made right or restored to BASE with a small change, narrow the PR to operands whose base is provably not a map, and say so.
