# BRIEF — g-impl1-map-bracket-read-raw-outside-functions-s491 (S494, item 4)

## The defect (REPRODUCED on main `e39ca6432` by the PA — not inherited)

SPEC.md:3638, §59.6, verbatim: **"Map reads ARE bracket-native (`@m[k]` → `V | not`, §59.6)."**

On a typed map, some emit paths lower `@m[k]` to a RAW property read on the map's internal
representation — `_scrml_cs_reactive_get("bans")["u1"]` — which is ALWAYS `undefined`. So a PRESENT
key reads as absent: `is not` → true. Exit 0, no diagnostic. **Fail-open**: the gap's own example
turns a DENY into an ALLOW.

Correct lowering already exists and is what the good paths emit:
`_scrml_map_get(_scrml_cs_reactive_get("bans"), "u1")` (emit-expr.ts `emitIndex`, ~:3703).

## Measured population (PA probe, `write: true`, emitted `app.client.js` inspected)

Program preamble: `<bans>: [string: string] = ["u1": "spam"]`, read written as `@bans["u1"] is not`.

| position | verdict |
|---|---|
| `if=` attribute | **RAW** |
| `show=` attribute | **RAW** |
| `class:` attribute | **RAW** |
| arrow handler `onclick=${() => …}` | **RAW** |
| block handler `onclick={ … }` | **RAW** |
| `<each>` row `if=` | **RAW** |
| `<each>` row text interpolation | **RAW** |
| `<onTransition>` body | **RAW** |
| markup text interpolation (top level) | ok (wrapped) |
| top-level `${ }` run | ok (wrapped) |
| named function body | ok (wrapped) |
| `when @x changes { }` body, ONE read | ok (wrapped) |

**⚑ The discriminator is NOT the position — it is HOW MANY reads, and NESTING.** Measured in a `when`
body:

| shape | verdict |
|---|---|
| `{ @hit = @bans["u1"] is not }` | ok |
| `{ const m = 1; @hit = @bans["u1"] is not }` | ok |
| `{ const m = @bans["u1"] is not; @hit = m && @bans["u1"] != "spam" }` | **RAW (1 of 2 reads)** |
| `{ if (@bans["u1"] is not) { @hit = true } }` | **RAW** |

The same two shapes in a NAMED FUNCTION and in a TOP-LEVEL RUN are both correct. So: **the text
path wraps the FIRST read of a lowered text and misses later and nested ones; real statement codegen
wraps all of them.** This is the single fact the fix must answer. The gap entry overstates the
population (it claims the `when` body is broken outright) and understates it (it does not name
`<each>` row text or the two-read shape) — treat THIS table as the measurement, not the entry.

## Locus — PA-LOCATED, VERIFY FIRST (this is a hypothesis, not a trace)

`emit-logic.ts:299-304` documents the mechanism: `mapVarNames` is an `EmitExprContext` field, and
*"NULL or empty → no map interception."* So the suspected cause is **EmitExprContext construction
sites that omit `mapVarNames`**, plus a text-rewrite seam that substitutes `@m` → accessor without
routing the bracket through `emitIndex`.

- `compiler/src/codegen/rewrite.ts` is the likely text seam (PR #2437, a draft on this same gap,
  touches exactly this file and nothing else in `src/`).
- `emit-event-wiring.ts:767-780` claims it threads `mapVarNames` *"UNCONDITIONALLY"* — yet handlers
  measure RAW. Either that ctx is not the one the handler BODY uses, or the spread at :780 is gated
  (`mapVarNames.size > 0 ? … : {}`). **Resolve this contradiction by reading, and say which it was.**
- `emit-each.ts:4984-5013` has its own map-aware path; row templates still measure RAW.
- `emit-control-flow.ts` threads it at many ctx sites (451/779/841/939/1062/1152/1273/1598/1695/1717).

**Report whether the hypothesis held, was refined, or was wrong.** If the real cause is one shared
substrate rather than N sites, say so and fix the substrate — three prior arcs on this project
(#165, the for-lift fix, the cross-file-const seed) each became a treadmill by patching per-position.

## Direction of change + the gate

**Conformance restoration (pa-base §8, the toward-the-contract limb)** — the normative sentence above
already says a present key yields its value; impl#1 was holding the door shut. Quote §59.6 in the PR
body. Not a ruling, not a widening.

**⚑ HAZARD — do NOT wrap WRITE targets.** PR #2437's review found that wrapping index reads
indiscriminately newly-REFUSES these, which must keep working exactly as they do on main:
`[xs[0], xs[1]] = [xs[1], xs[0]]` · `(o["a"]) = 3` · `for (o["a"] of xs)`.
And `@m[k] = v` on a map cell MUST stay `E-MAP-BRACKET-WRITE` (§59.7, SPEC.md:3638).
A binding/assignment target is not a read. Pin all four.

**Success = the CLASS is closed, not the reported instance.** Required before hand-back:
1. Every row of the population table above emits `_scrml_map_get`, including the two-read and
   nested-in-`if` shapes, in every listed position.
2. A pin test asserting per-position + per-shape (table-driven), which BITES — perturb one expected
   value and confirm it fails. A vacuous pin is worse than none.
3. The four write-target shapes + `E-MAP-BRACKET-WRITE` unchanged vs base, measured base-vs-head.
4. Base-vs-head on the real corpus: compile the tracked `.scrml` corpus both sides and report newly
   refused / newly accepted counts with file names. Assumed-zero is not measured-zero.
5. Full `bun run test` is NOT required (this box cannot run it); run the unit + integration +
   conformance scope for the files you touch and report the NAME SET, not counts.

## Workspace rules (non-negotiable)

- First action: confirm `pwd` is your assigned worktree under `.claude/worktrees/`, `git rev-parse
  --show-toplevel` equals it, tree clean. If not, STOP and report.
- `bun install` (worktrees do not inherit `node_modules`), then `bun run pretest` from the worktree
  CWD — NOT `bun --cwd <path> run pretest`, which silently no-ops and exits 0.
- NEVER `cd` into the main checkout; worktree-absolute paths only. NEVER `git stash` (the stash is
  shared across every worktree). NEVER a bare `pkill -f` (it matches suites in other checkouts).
- Commit after each meaningful change; keep an append-only `progress.md` beside this brief.
- `rm -rf compiler/tests/integration/_tmp_*` before any base-vs-head comparison: eight integration
  files use a bare `TMP_ROOT`, so sqlite rows accumulate and a CORRECT fix reads as a regression.
  Row values right + row count wrong = residue, not regression.
- No background command running at turn end. Your final message is the only report.

## Not yours

PR #2437 (`fix/s491-when-body-is-not`) is the PA's own draft on this gap and will be REBUILT on top
of your fix — its run-time map wrapper is expected to disappear. Do not try to preserve or
reconcile it. Do not touch `compiler/src/commands/fix-s66.js`, `compiler/self-host-v2/**`,
`conformance/cases/**`, `scripts/ci-slices.ts` or `SPEC.md` — a concurrent session owns those.
