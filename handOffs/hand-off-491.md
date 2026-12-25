# scrml — Session 491 (peter · P-Tech1) — WRAPPED 2026-12-25

> Ran beside S490 (bryan, theRog, LIVE at this wrap), so this is its own file. `hand-off.md` keeps bryan's S489 text; only a pointer was added there. Scope: impl#1 (`compiler/src`) adopter-issue and silent-bug fixes. Nothing touched in `compiler/self-host-v2/`, SPEC, `fix-s66.js`, #2411, #2422, #2423.

## ⏭ NEXT-SESSION PICKUP (peter)
1. **#2436 (draft, head 83109a1f9), one fix, then merge.** Imported engine writes obey `rule=`. Two review rounds; every earlier finding closed. OPEN, MED, new: a component used in an `<each>` row with `onclick=${() => { @phase = Phase.Done }}` writes the REAL engine unchecked (on main it wrote a separate cell); the page then sits in a forbidden state and a legal button throws. Same for a callback in an interpolated attribute and in `show=(…)`, at page load. Preferred fix: in a chunk that holds a port, send every remaining plain set of that engine's cell through `port.set`. Alternative: leave the name out when an inlined body writes it in an unchecked shape. Repro (three files):
   - `eng.scrml`: `export type Phase:enum = { Idle, Busy, Done }`, `export <engine for=Phase initial=.Idle>` with `<Idle rule=.Busy>`, `<Busy rule=.Done>`, `<Done>`.
   - `pad.scrml`: imports `{ phase, Phase }`; `export const Pad = <div><button onclick=${() => { @phase = Phase.Done }}>x</button></div>`.
   - `app.scrml`: imports `Pad` and `{ phase as far, Phase }`; `<each in=@rows key=@.id><li><Pad/></li></each>` and a page button `onclick=${@far = Phase.Busy}`.
   Also narrow the PR sentence on bare payload variants (true for a page, false in a component's file: E-CODEGEN-INVALID-LOGIC). Peter authorised merging it "once clean and green" in S491: ask again, authorisation is per session.
2. **#2441 (draft, head b1a6d58a6), stacked on #2436.** `${@phase}` text for an imported engine now updates. Gate green, NO independent review yet. Merge the final #2436 in, review, then merge after #2436.
3. **#2437 (draft, head 9502b6f5b): NOT mergeable; do item 4 first.** `@m["k"] is not` with a string key in a `when` body tests `=== null`, so a missing key counts as present. The fix is right on its own, but main's wrong "never missing" was hiding raw map reads beside it. HIGH: `const missing = @m["zz"] is not` then `if (missing && !@bans["u1"])` in a `when` body goes from DENY to ALLOW, because the map read in the second statement is still raw. MED: `[xs[0], xs[1]] = [xs[1], xs[0]]`, `(o["a"]) = 3` and `for (o["a"] of xs)` beside a lowered test are newly refused (`indexReads` wraps a binding target; the existing `inAssignmentPattern` covers the pattern forms). PA recommendation: fix the raw map reads for every statement of these texts (item 4) in one PR, then rebuild #2437 on top; its run-time map wrapper then goes away. Two review rounds so far.
4. **HIGH, fail-open, live on main: `g-impl1-map-bracket-read-raw-outside-functions-s491`.** On a typed map (`<bans>: [string: string]`), `if=(@bans["u1"] is not)`, `show=`, `class:`, `<each>` rows, arrow handlers, `<onTransition>` and timers read `get("bans")["u1"]`, always undefined, so a present key counts as missing. Right in a named function (`_scrml_map_get`). Peter was offered this as the next fix and has not answered yet; PA recommendation: do it straight after #2436, before #2437 (item 3 depends on it). The gap entry is filed on main by this wrap; #2437 files the same id, so keep one.
5. **#2425 (draft, #2334): waits on bryan.** A brace inside a string in a lifted function body. Not recommended for merge; the workaround is posted on the issue. #2336 also waits on bryan.
6. **Next group (all silent, all filed, all HIGH):** timer moves (`<onTimeout>`, `<onIdle>`) run no hooks; an `<onTimeout>` right after a sibling `<onTransition>…</>` is dropped; hooks in `derived=` engines never run; `<p>${lab()}</p>` stays frozen when `lab` is imported and reads a cell of its own file (entry is on #2441's branch).

## Landed (each: independent S239 review CLEAN on the exact head, gate green, reviewed commit checked on main)
| PR | What |
|---|---|
| #2424 | #2333 closed: `scrml dev` fix |
| #2426 | #2335 closed: string escapes in logic |
| #2427 | redeclare fix found on the way |
| #2428 | a regex after a binary operator is a regex |
| #2430 | engine writes in named functions and expressions are checked |
| #2432 | an unclosed element in an `<each>`, component, snippet or fallback body is an error, not a missing list |
| #2433 | string quotes in rebuilt text (`"a" is not` shapes, login checks) |
| #2434 | grouping parentheses round equality operands |
| #2438 | `==` / `!=` strict in client template slots and quoted attributes. **Peter approved the three visible changes in words:** `"1"` ≠ `1`; `0` ≠ `""` / `false`; equal structs and lists compare equal |
| #2439 | `<onTransition>` / `effect=` run for states with data |
| #2440 | a user function named `id` no longer kills clicks (Bun 1.3 fault, below) |

## Facts to carry
- **Bun 1.3.14 (this laptop) erases any `.ts` statement that starts with a call to something named `declare`.** So the scope tables of `fn-name-rename.ts`, `type-system.ts` and `value-function-stored.ts` were empty here; E-VALUE-FUNCTION-STORED, E-TYPE-004 and E-EQ-001 results measured locally BEFORE #2440 are unreliable. CI pins 1.4.3 and was right. #2440 renames the helpers and guards the name. Recommended, not done: upgrade this laptop to 1.4.3 (when no agents run); raise `engines` from `>=1.3.13` or add a CI job on the floor (ask bryan).
- **Method that worked:** reviewer told "anything right on BASE stays right" plus a stop rule; every fix this session needed at least one round, and the finding was nearly always an effect of the fix one step away from the bug.
- **PA misses:** the r2 brief on #2430 asked for unknown variants to be refused "in every form the pass can see", which broke a valid move. #2428's r2 was announced as the last round and then got one more. I told Peter the SPEC settles `Busy(3)` → `Busy(4)` before reading the passage: it does not mention payloads.

## Questions for bryan (none blocking)
1. **`Busy(3)` → `Busy(4)`:** §51.0.F.1 makes a write to the current variant a no-op but never mentions payloads; §51.0.B.1's examples list a payload state as its own target. Today the new data is dropped silently. `g-spec-self-write-with-new-payload-s491`. Rec: same variant with an unequal payload commits.
2. **Does an engine come along when only its type is imported?** The §21.8 example comment says yes, the normative sentence does not (entry on #2436's branch). Rec: no; require the name. The missing E-STATE-UNDECLARED on the write needs no ruling.
3. **Minimum Bun version** (above).

## State
- Agent and review worktrees of merged PRs removed; kept: the ones behind #2436, #2437, #2441 and #2425.
- Review and fix scratch is in the session temp folder and may be cleared; the repros needed are above or in the ledger.
- Suite: not run locally at wrap (docs-only PR; `compiler/src` is unchanged by it). Every merged PR passed the full cloud gate.
- Maps: not refreshed; left to the next wrap with no live sibling.
