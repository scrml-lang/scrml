# Round r2: PR #2432, on top of 89c11157feeae0fc769003a892a0c2116e50f5ce — stop rule
Take the `<match>` arm reporting out and keep the rest. No new logic of any kind.
Why: `_isPlainHtml` refuses arms that BASE (34201ed8d) emits complete, e.g. `<p>a { x</p><b class = "x">T</b>` and `<p>a { x</p><my-el some_attr="x">T</my-el>`.
1. Remove both arm calls of `unreadBodyErrors`, `_unreadNativeArmErrors`, `_isPlainHtml`, `textIsHtml`, `bareArmBodyRoute`; arm-body-reader.ts and emit-match.ts go back to BASE exactly. An `<each>` inside an arm keeps its report. The neutral hint stays.
2. Drop the arm tests; the two older test files go back to main's expectations with a comment naming the new gap.
3. File the arm loss as one HIGH gap, with the false-refusal shapes as the trap for the next attempt.
4. Correct the trigger in `g-impl1-attr-brace-string-swallows-text-to-inferred-closer-s491`: any later `}`.
5. File, after a search: `<p>${"a } b"}K</p>`; `//` after a lone `{`; `${"<b>"}` in a `<match>` inside a row.
6. Rewrite the PR title and body.
Proof: arms equal to BASE over the arm fuzz and match corpus; everything else equal to 89c11157f.
