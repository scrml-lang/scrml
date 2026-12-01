/* SPDX-License-Identifier: MIT
 *
 * marker-parser-pins — the IMPORT-AND-PIN harness for the five `<!-- @marker … -->`
 * attribute-bag parsers.
 *
 * WHY THIS FILE IS THE DELIVERABLE AND A REGEX WIDENING IS NOT
 * ===========================================================
 * `g-marker-parsers-share-an-untested-regex-class` names the blocker precisely, and it is
 * structural rather than effort: *"these scripts have no import-and-pin harness, so a test
 * written for them tests a reimplementation and passes with the fix reverted."* A test that
 * re-declares one of these regexes is worthless — the mutant survives. So every assertion
 * below imports the REAL exported symbol. Revert any of the fixes and the matching case
 * goes red; that is the whole point.
 *
 * The class has produced defects in five sessions (S299, S307, S334, S358, S378), and S378's
 * attempt to CONVERGE the five produced a new defect in every one of five adversarial rounds
 * (a greedy form taking the LAST `status=`, a lazy form taking the FIRST, an over-broad
 * placeholder guard that ERASED a self-reported violation, a prefix-only guard, a `\bstatus=`
 * scan reading a hyphen-adjacent narrative value). Those changes were REVERTED out of #721
 * rather than landed unverified. This file is the net that attempt did not have.
 *
 * ⚑ S416 MEASUREMENT — THE SURVIVING SIBLINGS ARE LATENT, NOT LIVE, AND THAT IS WHY NOTHING
 * IS WIDENED HERE. Two of the five were fixed (`review-debt` S378, `state.parseGapMarkers`
 * S334). Four `[^>]` sites survive: `state.ts:248`, `boot.ts:173`, `corpus-zero-debt.ts:145`,
 * `flograph.ts` NODE_RE. Scanned against the files each parser actually reads:
 *
 *     docs/known-gaps.md        1000 @gap markers,  24 bodies contain `>`
 *       …of which INVISIBLE to the state.ts:248 status scan:  2
 *       …and both of those two are PROSE lines documenting the marker format, not markers:
 *         L3845  "…derived from the `<!-- @gap … -->` tokens…"
 *         L3848  "`<!-- @gap id=<stable-id> sev=<HIGH|MED|LOW|NOMINAL> status=<open|…> -->`"
 *     pa-profile-{bryan,pjoliver11,ryan}.md   3 @ledger markers,  0 contain `>`
 *     docs/deep-dives + docs/debates          0 @corpus-zero markers with `>`
 *
 * So the LIVE miss count is ZERO. The class is real and the sixth instance will not be, but
 * there is no live defect to chase today.
 *
 * ⛑ S484 — the `state.ts` status scan is no longer one of the four: it now reads through the
 * same first-wins gapMarkerAttrs parse as parseGapMarkers and the drift probe's id (a latent
 * `status=open prov=…status=resolved` false drift justified it; 0 of 3278 live lines changed).
 * Its pin below was flipped deliberately. `boot.ts`, `corpus-zero-debt.ts` and `flograph.ts`
 * keep their `[^>]` and the reasoning that follows.
 *
 * ⛑ S484 — a parser the "five" count above never listed: `windows-ratchet.ts` gapStatuses, a
 * private `[^>]` `@gap` id/status read (it missed 262 of 3274 live markers). It now calls
 * parseGapMarkers and is pinned below through its own export.
 *
 * ⛔ AND WIDENING WOULD REGRESS `flograph`, WHICH IS THE CONCRETE REASON NOT TO DO IT BLIND.
 * `flograph --with-support` reads `scrml-support/docs/deep-dives/*.md`, which contain marker
 * TEMPLATES — `<!-- @node id=<kebab-id> kind=<kind> status=<status> -->`. Today `[^>]` excludes
 * them by accident. Widen to `[^\n]` and those documentation templates are admitted as real
 * graph nodes. The accidental exclusion is load-bearing, and a widening has to answer for it
 * deliberately rather than inherit it.
 */
import { describe, test, expect } from "bun:test";
import { parseLedger } from "../../../scripts/review-debt.ts";
import { parseGapMarkers, headingMarkerDrift } from "../../../scripts/state.ts";
import { parseMarkers } from "../../../scripts/corpus-zero-debt.ts";
import { NODE_RE } from "../../../scripts/flograph.ts";
import { gapStatuses, validateBaseline } from "../../../scripts/windows-ratchet.ts";

// A probe value of the shape this repo actually writes: it quotes scrml tags and position
// arrows, which is exactly what made the miss rate rise WITH the thoroughness of a review.
const GT_PROBE = "CODE-BEARING-walks-a-<db>-and-an-<each>-and-pins-5:1-->-5:42";

describe("@review (review-debt.parseLedger) — FIXED S378, and this is its regression sentinel", () => {
  test("a marker whose probe= contains `>` IS parsed", () => {
    const line = `<!-- @review pr=718 verdict=clean by=S378-bryan date=2026-09-01 probe=${GT_PROBE} -->`;
    const got = parseLedger(line);
    expect(got.has(718)).toBe(true);
    expect(got.get(718).verdict).toBe("clean");
  });

  test("the plain case still parses (the control — proves the assertion above is not vacuous)", () => {
    const line = `<!-- @review pr=719 verdict=carve-out by=S378-bryan date=2026-09-01 probe=docs-only -->`;
    const got = parseLedger(line);
    expect(got.has(719)).toBe(true);
    expect(got.get(719).verdict).toBe("carve-out");
  });

  test("ONE MARKER PER LINE — an unclosed marker matches nothing and does not swallow its successor", () => {
    // The S378 fix chose `[^\n]*?` over `[\s\S]*?` precisely to keep this contract: the
    // failure direction stays toward DEBT (a missed record reads as OWED) rather than toward
    // a marker eating the records after it, which would read as falsely RECORDED.
    const text =
      `<!-- @review pr=900 verdict=clean by=S1 date=2026-01-01 probe=unclosed\n` +
      `<!-- @review pr=901 verdict=clean by=S1 date=2026-01-01 probe=ok -->\n`;
    const got = parseLedger(text);
    expect(got.has(901)).toBe(true);
    expect(got.has(900)).toBe(false);
  });
});

describe("@gap (state.parseGapMarkers) — FIXED S334", () => {
  test("a marker whose locus= contains `>` IS parsed", () => {
    const line = `<!-- @gap id=g-x sev=MED status=open locus=compiler/src/a.ts(walks-<db>-then-emits-5:1-->-5:9) -->`;
    const got = parseGapMarkers(line);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ id: "g-x", sev: "MED", status: "open" });
  });

  test("the plain case still parses (control)", () => {
    const line = `<!-- @gap id=g-y sev=HIGH status=resolved locus=compiler/src/b.ts -->`;
    const got = parseGapMarkers(line);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ id: "g-y", sev: "HIGH", status: "resolved" });
  });
});

describe("@gap status scan (state.headingMarkerDrift) — converged onto the shared first-wins parse (S484)", () => {
  test("drift is detected when the marker body has no `>` before status= (the reaching control)", () => {
    const src =
      "### g-z — a heading that says open — `NEW S1; MED; open`\n" +
      "<!-- @gap id=g-z sev=MED status=resolved locus=compiler/src/c.ts -->\n";
    expect(headingMarkerDrift(src).drift).toHaveLength(1);
  });

  test("a `>` BEFORE status= no longer hides the marker — DELIBERATELY FLIPPED at S484", () => {
    // Until S484 this pinned the opposite: `[^>]*status=` cannot cross a `>`, so the marker was
    // invisible (drift 0) — "CURRENT behaviour, not endorsed", pinned so a widening would show up
    // here as a deliberate change. This is that change. The status is now read through
    // gapMarkerAttrs, the first-wins bag parse the counts (parseGapMarkers, pinned above) and the
    // id already use — not a `[^>]`→`[^\n]` widening, so the S416 template-admission risk does not
    // apply: the format template's `status=<status>` still reads no status. Measured on the live
    // ledger before the switch: 0 of 3278 `@gap` lines read a different status.
    const src =
      "### g-z — a heading that says open — `NEW S1; MED; open`\n" +
      "<!-- @gap id=g-z sev=<MED> status=resolved locus=compiler/src/c.ts -->\n";
    expect(headingMarkerDrift(src).drift).toHaveLength(1);
  });

  test("the FIRST status= wins: a later status= inside prov does not override it (S484 N1)", () => {
    // The greedy S420 read took the LAST `status=` before the first `>` and reported this as drift
    // (heading open, marker `resolved`) — a false positive off narrative text.
    const src =
      "### g-z — a heading that says open — `NEW S1; MED; open`\n" +
      "<!-- @gap id=g-z sev=MED status=open locus=compiler/src/c.ts prov=quote(status=resolved) -->\n";
    const r = headingMarkerDrift(src);
    expect(r.drift).toHaveLength(0);
    expect(r.inspected).toBe(1);
  });

  test("the doc's format template still reads no status (no template admission) — a CONTROL, passes before and after", () => {
    const src =
      "### g-z — a heading that says open — `NEW S1; MED; open`\n" +
      "<!-- @gap id=<stable-id> sev=<HIGH|MED|LOW|NOMINAL> status=<status> -->\n";
    const r = headingMarkerDrift(src);
    expect(r.inspected).toBe(0);
    expect(r.noMarker).toBe(1);
  });

  // ⛑ S420 — `g-heading-marker-drift-detector-inspects-a-quarter-of-the-headings`.
  // The scan used to require the status word to be the LAST thing before a closing backtick, which
  // almost no real heading in the ledger satisfies: measured 279 of 998 headings parsed and 22 of 25
  // real drifts invisible. These pin the three shapes that were escaping, the collapsed-bucket blind
  // spot and the `non-gap` truncation.
  //
  // ⛑ FIVE of these seven DISCRIMINATE (they fail against the pre-S420 scan); the last two are
  // CONTROLS and pass against both. An earlier revision of this comment said "each fails against the
  // pre-S420 scan", which was false for exactly those two — the same overclaiming shape this file is
  // pinning against, caught by the adversarial pass on the PR that added it.
  test("the shapes that used to escape the scan are now caught, and prose still does not false-fire", () => {
    const H = (tail) => `### g-x — sym — ${tail}\n`;
    const M = (status) => `<!-- @gap id=g-x sev=MED status=${status} -->\n`;
    const cases = [
      // [name, source, expected drift count]
      ["bolded severity, NO trailing backtick", H("`NEW S1`; **HIGH**; open") + M("resolved"), 1],
      ["status followed by a parenthetical", H("`NEW S1; MED; open (pre-existing, latent)`") + M("resolved"), 1],
      ["status followed by a resolving-session note", H("`NEW S1; LOW; RESOLVED S347-peter`") + M("open"), 1],
      // norm() used to collapse open/deferred/nominal, so this disagreement was invisible BY CONSTRUCTION.
      ["deferred heading over an open marker", H("`NEW S1; MED; deferred`") + M("open"), 1],
      // status=(\w+) used to truncate `non-gap` to `non`, which matched nothing and silently skipped.
      ["non-gap marker is not truncated", H("`NEW S1; MED; resolved`") + M("non-gap"), 0],
      ["agreement does not fire", H("`NEW S1; MED; open`") + M("open"), 0],
      ["a heading with no status tail does not fire", "### g-v — no status tail at all\n" + M("open"), 0],
    ];
    for (const [name, src, want] of cases) {
      expect({ name, drift: headingMarkerDrift(src).drift.length }).toEqual({ name, drift: want });
    }
  });

  // The probe must state the population it measured — a bare count cannot be told apart from one taken
  // over a quarter of the subject, which is how the 28% reach went unnoticed (pa-base §8, truncated probe).
  test("the scan reports the population it inspected, not just a count", () => {
    const src =
      "### g-a — s — `NEW S1; MED; open`\n<!-- @gap id=g-a sev=MED status=resolved -->\n" +
      "### g-b — s — `NEW S1; MED; open`\n<!-- @gap id=g-b sev=MED status=open -->\n" +
      "### g-c — a prose heading with no status and no marker\n";
    const got = headingMarkerDrift(src);
    expect(got.headings).toBe(3);   // every `### ` line counted
    expect(got.inspected).toBe(2);  // only those with a comparable status pair
    expect(got.drift).toHaveLength(1);
    // The remainders must ACCOUNT for every heading. A conflated denominator is the defect this
    // probe reports; an unbalanced one silently hides a skip path. (This caught a real silent patch
    // failure during S420 round 2, where `noTail` stayed 0 and the parts summed to 573 of 1010.)
    expect(got.inspected + got.noTail + got.noMarker).toBe(got.headings);
  });

  // ⛑ S420 ROUND 2 — THE FALSE-POSITIVE CLASS THE WIDENING CREATES, which had ZERO coverage.
  // The old scan anchored on a trailing backtick; the new one splits the WHOLE line on `;` and reads
  // the last segment's leading word. The surviving "no status tail" control does not exercise that at
  // all — it has no semicolon, so it exits at the older `segs.length < 2` guard and never reaches the
  // new parse. These do reach it: a genuine status tail FOLLOWED by more prose that happens to lead
  // with a status word. All must report ZERO drift against an `open` marker.
  test("a status tail followed by trailing prose does not report a phantom drift", () => {
    const M = "<!-- @gap id=g-x sev=MED status=open -->\n";
    const cases = [
      ["prose leading with 'fixed'", "### g-x — s — `NEW S1; MED; open`; fixed upstream in a sibling, see #900\n"],
      ["prose leading with 'resolved'", "### g-x — s — `NEW S1; MED; open`; resolved questions remain about the mint\n"],
      ["prose leading with 'forensic'", "### g-x — s — `NEW S1; MED; open`; forensic trace kept at docs/forensics/x.md\n"],
    ];
    for (const [name, head] of cases) {
      expect({ name, drift: headingMarkerDrift(head + M).drift.length }).toEqual({ name, drift: 0 });
    }
  });
});

// ⛑ S484 — the SEVENTH `@gap` status parser (#2182 review N1). windows-ratchet's gapStatuses had a
// private `<!--\s*@gap\b([^>]*?)-->` + first `\bid=` / first `\bstatus=` read, outside this harness.
// Measured on the live ledger: it could not see 262 of 3274 markers; none of the rest read a different
// status. It now reads through state.ts's parseGapMarkers (pinned above), so these assert the SHARED
// parse as seen through windows-ratchet's own exported API.
describe("@gap (windows-ratchet.gapStatuses) — converged onto parseGapMarkers (S484)", () => {
  test("a `>` in an attribute before `-->` no longer hides the marker", () => {
    // DISCRIMINATES: the old `[^>]*?` bag stopped at the `>` of `<db>`, so the gap was absent and a
    // baseline entry citing it failed with a false "not in docs/known-gaps.md".
    const md = `<!-- @gap id=g-gt sev=MED status=open locus=compiler/src/a.ts(walks-<db>-5:1-->-5:9) -->`;
    const got = gapStatuses(md);
    expect(got.get("g-gt")).toBe("open");
    const entry = { file: "a.test.js", test: "t", gap: "g-gt", reason: "why" };
    expect(validateBaseline({ entries: [entry] }, got, () => true)).toEqual([]);
  });

  test("`status=open prov=…status=resolved` reads open (the first status= wins)", () => {
    // A CONTROL for the first-wins rule: the old first-`\bstatus=` scan also read this one as open.
    const md = `<!-- @gap id=g-p sev=MED status=open prov=quote-said-status=resolved -->`;
    expect(gapStatuses(md).get("g-p")).toBe("open");
  });

  test("a narrative status= BEFORE the real attribute does not let a resolved gap excuse a failing test", () => {
    // DISCRIMINATES: the old raw-text `\bstatus=` scan took the hyphen-adjacent narrative `open` out of
    // prov's value and accepted the entry. The bag parse reads prov= and status= as separate keys.
    const md = `<!-- @gap id=g-r sev=MED prov=was-status=open status=resolved -->`;
    const got = gapStatuses(md);
    expect(got.get("g-r")).toBe("resolved");
    const entry = { file: "a.test.js", test: "t", gap: "g-r", reason: "why" };
    expect(validateBaseline({ entries: [entry] }, got, () => true).join("\n")).toContain("g-r is RESOLVED");
  });

  test("a marker that claims a real id but does not parse THROWS instead of defaulting to open", () => {
    // DISCRIMINATES: the old read defaulted a missing status to "open".
    expect(() => gapStatuses(`<!-- @gap id=g-m sev=MED locus=a -->`)).toThrow(/did not parse/);
  });

  // ⛑ S484 (PA ruling on #2183) — "open" is decided by state.ts's classifyGapStatus, not by the one
  // word `resolved`. Every status it classifies CLOSED is refused, `carried` (impl#1 will not be fixed
  // for it; the defect is live) is accepted, and so are `nominal` and every OPEN-class status.
  test("a closed-class gap (fixed, deferred) cannot excuse a failing test; carried, nominal and open-class can", () => {
    const md = [
      ["g-fixed", "fixed"], ["g-deferred", "deferred"], ["g-carried", "carried"], ["g-narrowed", "narrowed"],
      ["g-nom", "nominal"],
    ].map(([id, st]) => `<!-- @gap id=${id} sev=MED status=${st} -->`).join("\n");
    const gaps = gapStatuses(md);
    const check = (gap) => validateBaseline({ entries: [{ file: "a.test.js", test: "t", gap, reason: "why" }] }, gaps, () => true);
    // DISCRIMINATE: the `=== "resolved"` check accepted both.
    expect(check("g-fixed").join("\n")).toContain("g-fixed is FIXED");
    expect(check("g-deferred").join("\n")).toContain("g-deferred is DEFERRED");
    // Controls: accepted before and after.
    expect(check("g-carried")).toEqual([]);
    expect(check("g-narrowed")).toEqual([]);
    expect(check("g-nom")).toEqual([]); // nominal: spec'd but unbuilt, the work is live
  });

  test("a status classifyGapStatus does not know is refused, not read as open", () => {
    // DISCRIMINATES: anything but `resolved` used to pass.
    const gaps = gapStatuses(`<!-- @gap id=g-odd sev=MED status=mystery -->`);
    const errs = validateBaseline({ entries: [{ file: "a.test.js", test: "t", gap: "g-odd", reason: "why" }] }, gaps, () => true);
    expect(errs.join("\n")).toContain("unclassified status");
  });

  test("the doc's format template is not an entry (control)", () => {
    expect(gapStatuses(`<!-- @gap id=<stable-id> sev=<HIGH|MED|LOW|NOMINAL> status=<status> -->`).size).toBe(0);
  });
});

describe("@corpus-zero (corpus-zero-debt.parseMarkers) — UNWIDENED sibling, pinned as characterization", () => {
  test("the plain case parses (the reaching control)", () => {
    const line = `<!-- @corpus-zero role=blast-radius disposition=overruled by=S1 date=2026-01-01 note=ok -->`;
    const got = parseMarkers(line);
    expect(got).toHaveLength(1);
    expect(got[0].role).toBe("blast-radius");
  });

  test("a body containing `>` does NOT match — CURRENT behaviour, not endorsed", () => {
    const line = `<!-- @corpus-zero role=blast-radius disposition=overruled by=S1 note=quotes-a-<db>-tag -->`;
    expect(parseMarkers(line)).toHaveLength(0);
  });
});

describe("@node (flograph.NODE_RE) — UNWIDENED, and the exclusion is LOAD-BEARING here", () => {
  test("the plain case matches (the reaching control)", () => {
    const line = `<!-- @node id=some-doc kind=deep-dive status=current -->`;
    expect(NODE_RE.test(line)).toBe(true);
  });

  test("a documentation TEMPLATE does not match, and that is why this one must not be widened blind", () => {
    // Real text from scrml-support/docs/deep-dives/*.md, which `flograph --with-support`
    // reads. Widening to `[^\n]` would admit these as real graph nodes.
    const tmpl = `<!-- @node id=<kebab-id> kind=<kind> status=<status> [sev=<sev>] -->`;
    expect(NODE_RE.test(tmpl)).toBe(false);
  });
});
