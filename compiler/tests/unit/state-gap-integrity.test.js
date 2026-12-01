/**
 * state-gap-integrity.test.js — the scripts/state.ts ledger-integrity trio (S334).
 *
 * Covers three silent-omission/silent-drift classes in the gap-ledger tooling:
 *   1. g-gap-markers-duplicate-id-conflicting-status-double-counted — counts were
 *      per-MARKER, so an entry carrying two `@gap` markers with one id double-counted;
 *      now deduped to per-ENTRY, and a same-id pair with CONFLICTING status throws.
 *   2. g-known-gaps-heading-and-marker-status-can-disagree-silently — headingMarkerDrift
 *      surfaces a `### ` heading whose structured status tail disagrees with its marker.
 *   3. (parser robustness) a marker whose prov=/locus= value contains a literal `>`
 *      (e.g. a code-literal `<msg> = ""`) was TRUNCATED and silently dropped from the
 *      count; the attribute bag now matches with `[\s\S]*?` up to `-->`.
 * (The maps-staleness ancestry guard, g-maps-staleness-probe-has-no-ancestry-check, is
 *  git/fs-dependent and exercised by `bun scripts/state.ts --check`, not unit-tested here.)
 */

import { describe, test, expect } from "bun:test";
import {
  parseGapMarkers,
  gapCountsFromTokens,
  headingMarkerDrift,
  classifyGapStatus,
  GAP_STATUS_CARRIED,
  strayAnchors,
  retiredAnchorLines,
} from "../../../scripts/state.ts";
import { readFileSync } from "fs";
import { join } from "path";

describe("state.ts §1 — duplicate-id gap markers do not double-count", () => {
  // S469 hygiene: an agreeing pair used to collapse silently (never double-counted, never surfaced);
  // it now throws, so a duplicated id cannot sit in the ledger unnoticed. Still never double-counted.
  test("a same-id pair with AGREEING status throws too, naming the id (one entry, one marker)", () => {
    const toks = [
      { id: "g-a", sev: "MED", status: "open" },
      { id: "g-a", sev: "MED", status: "open" }, // duplicate marker, same entry
      { id: "g-b", sev: "MED", status: "open" },
    ];
    expect(() => gapCountsFromTokens(toks)).toThrow(/DUPLICATE @gap markers[\s\S]*g-a: sev=MED status=open/);
  });

  test("the live ledger has no duplicated gap id (the counter runs over it without throwing)", () => {
    const ledger = readFileSync(join(import.meta.dir, "../../../docs/known-gaps.md"), "utf8");
    const toks = parseGapMarkers(ledger);
    expect(new Set(toks.map((t) => t.id)).size).toBe(toks.length);
    expect(() => gapCountsFromTokens(toks)).not.toThrow();
  });

  test("a `key=` token inside a marker's prov/locus prose does not override the real attribute", () => {
    // g-component-raw-body-angle-spacing-dropped-s462's prov quotes `<pre id="c">a`; last-wins read
    // the entry's id as `"c">a`, which hid it from every per-id check.
    const text =
      '<!-- @gap id=g-real sev=LOW status=open locus=x prov=empirical:y(head html `<pre id="c">a &lt;b</pre>` status=resolved) -->';
    expect(parseGapMarkers(text)).toEqual([{ id: "g-real", sev: "LOW", status: "open" }]);
  });

  test("a same-id pair with CONFLICTING status throws (the count cannot resolve the entry state)", () => {
    const toks = [
      { id: "g-x", sev: "HIGH", status: "open" },
      { id: "g-x", sev: "HIGH", status: "resolved" },
    ];
    expect(() => gapCountsFromTokens(toks)).toThrow(/CONFLICTING/);
  });

  test("distinct ids are unaffected", () => {
    const g = gapCountsFromTokens([
      { id: "g-1", sev: "HIGH", status: "open" },
      { id: "g-2", sev: "LOW", status: "open" },
    ]);
    expect(g.high).toBe(1);
    expect(g.low).toBe(1);
  });
});

describe("state.ts §2 — a `>` inside a marker's attribute value is not silently dropped", () => {
  test("a marker whose locus= carries a code-literal `<msg>` still parses (not truncated at the `>`)", () => {
    const text =
      "<!-- @gap id=g-with-angle sev=MED status=open " +
      "locus=parse-stage (a codegen pass cannot emit `<msg> = \"\"`) prov=rationale:x -->\n" +
      "<!-- @gap id=g-plain sev=LOW status=open -->\n";
    const toks = parseGapMarkers(text);
    const ids = toks.map((t) => t.id);
    expect(ids).toContain("g-with-angle"); // pre-fix: dropped (truncated at the `>` in <msg>)
    expect(ids).toContain("g-plain");
    expect(toks.find((t) => t.id === "g-with-angle").status).toBe("open");
  });
});

describe("state.ts §3 — heading/marker status drift is detected (not silent)", () => {
  test("a heading whose status tail disagrees with its marker is reported", () => {
    const text = [
      "### g-drifted — some defect — `NEW S1; MED; resolved`",
      "<!-- @gap id=g-drifted sev=MED status=open -->",
      "",
      "### g-agree — another — `NEW S1; LOW; open`",
      "<!-- @gap id=g-agree sev=LOW status=open -->",
      "",
      "### g-no-tail — a free-text heading with no structured status",
      "<!-- @gap id=g-no-tail sev=MED status=resolved -->",
    ].join("\n");
    const { drift } = headingMarkerDrift(text);
    const ids = drift.map((d) => d.id);
    expect(ids).toContain("g-drifted");     // heading=resolved vs marker=open
    expect(ids).not.toContain("g-agree");   // both open — agree
    expect(ids).not.toContain("g-no-tail"); // no structured tail → never false-fires
    expect(drift.length).toBe(1);
  });

  // ⛑ S420 — THIS TEST IS INVERTED ON PURPOSE. It previously pinned
  // "open/deferred/nominal all collapse to open-ish vs resolved" and asserted NO drift here.
  // That collapse was a BLIND SPOT, not a feature: a heading reading `deferred` tells a human the
  // entry is not being worked, while `status=deferred` is classified CLOSED and `status=open` is
  // counted as OPEN — so heading=deferred over marker=open is a real disagreement that the old
  // normaliser could not express. The scan now classifies BOTH sides through the same
  // GAP_STATUS_* sets the counts use, so the two can never disagree about what "still open" means.
  // `g-heading-marker-drift-detector-inspects-a-quarter-of-the-headings`.
  test("a deferred heading over an open marker IS drift (supersedes the open-ish collapse)", () => {
    const text = [
      "### g-def — x — `S1; MED; deferred`",
      "<!-- @gap id=g-def sev=MED status=open -->",
    ].join("\n");
    expect(headingMarkerDrift(text).drift).toHaveLength(1);
  });

  // S484 — the forward-only scan was one entry off for every marker-ABOVE heading: it skipped the
  // heading's own marker and took the next entry's (#2167 r1 review N2, g-boot-printer-slot-ns-depth-cut-s483).
  test("a marker directly ABOVE its heading is that heading's — never the previous heading's", () => {
    const text = [
      "<!-- @gap id=g-first sev=HIGH status=resolved -->",
      "### g-first — a resolved entry — `NEW S1; HIGH; resolved`",
      "",
      "> RESOLVED — body paragraphs between this heading and the next entry's marker.",
      "",
      "<!-- @gap id=g-second sev=MED status=open -->",
      "### g-second — an open entry — `NEW S1; MED; open`",
    ].join("\n");
    const r = headingMarkerDrift(text);
    expect(r.drift).toEqual([]); // pre-fix: g-first reported heading=resolved marker=open (g-second's)
    expect(r.inspected).toBe(2);
    expect(r.noMarker).toBe(0);
  });

  // S484 r1 (review S1): each test in this group FAILS on origin/main's forward-only scan — a fixture
  // the old scan also gets right does not pin the fix.
  test("two markers sandwiched between two headings: each goes to the heading whose id it carries", () => {
    const text = [
      "### g-after — marker below the heading — `NEW S1; LOW; open`",
      "",
      "<!-- @gap id=g-after sev=LOW status=open -->",
      "<!-- @gap id=g-next sev=LOW status=resolved -->",
      "### g-next — marker above the heading — `NEW S1; LOW; resolved`",
    ].join("\n");
    const r = headingMarkerDrift(text);
    expect(r.drift).toEqual([]);
    expect(r.inspected).toBe(2); // pre-fix: g-next scanned forward, found nothing → noMarker 1
    expect(r.noMarker).toBe(0);
  });

  test("an upper-cased heading meets its lower-case marker across another entry (G-FAR)", () => {
    const text = [
      "### G-FAR — heading split from its marker by a merge — `NEW S1; MED; open`",
      "",
      "<!-- @gap id=g-between sev=MED status=open -->",
      "### g-between — x — `NEW S1; MED; open`",
      "",
      "<!-- @gap id=g-far sev=MED status=resolved -->",
    ].join("\n");
    const { drift } = headingMarkerDrift(text);
    // pre-fix: G-FAR took g-between's (agreeing) `open` and its real drift went unreported
    expect(drift.map((d) => [d.id, d.heading, d.marker])).toEqual([["G-FAR", "open", "resolved"]]);
  });
});

// S484 r1 (review M1) — the pairing reads a marker's id through the SAME first-wins attribute parse
// the counts use. A prov= quoting markup with its own ` id=` must not rename the marker.
describe("state.ts §3c — a ` id=` inside a marker's prov does not rename the marker", () => {
  test("the FIRST id= wins (S469): a prov quoting `<pre id=...>` does not hand the marker to that heading", () => {
    const text = [
      "### g-decoy — an entry whose id the prov happens to quote — `NEW S1; LOW; open`",
      "<!-- @gap id=g-decoy sev=LOW status=open -->",
      "",
      "<!-- @gap id=g-real sev=LOW status=resolved prov=empirical:repro(head html `<pre id=g-decoy>a</pre>`) -->",
      "### g-real — the marker above is this entry's — `NEW S1; LOW; open`",
    ].join("\n");
    const r = headingMarkerDrift(text);
    // greedy `(?:[^>]*\s)?id=` read the marker as id `g-decoy`: g-decoy drifted against g-real's
    // status and g-real owned nothing.
    expect(r.drift.map((d) => [d.id, d.heading, d.marker])).toEqual([["g-real", "open", "resolved"]]);
    expect(r.inspected).toBe(2);
    expect(r.noMarker).toBe(0);
  });
});

// S484 r1 (review M2) — "directly above heading B" is B's marker only when B has none of its own.
// These pin regressions of 349314ceb (the first id-first cut), modeled on the two live witnesses.
// origin/main's forward scan paired these correctly; the id-first cut must not do worse.
describe("state.ts §3d — a marker at the end of the previous entry's body is not the next heading's", () => {
  test("renamed-id markers at each entry's END stay with their own entries (G-EXPORT-LET / G-FORMFOR)", () => {
    const text = [
      "### G-EXPORT-LET-POSITION — the heading token is not the marker id — `NEW S1; MED; open`",
      "",
      "Body prose.",
      "<!-- @gap id=g-export-let-position-renamed sev=MED status=open -->",
      "",
      "### G-FORMFOR-PE-FALLBACK — likewise renamed — `NEW S1; HIGH; open`",
      "",
      "Body prose.",
      "<!-- @gap id=g-formfor-pe-fallback-renamed sev=HIGH status=resolved -->",
    ].join("\n");
    const r = headingMarkerDrift(text);
    // 349314ceb: the export-let marker (directly above G-FORMFOR) went to G-FORMFOR, G-FORMFOR's own
    // marker was skipped as taken — its real drift was HIDDEN behind the neighbour's `open`, and
    // G-EXPORT-LET was counted as owning no marker.
    expect(r.drift.map((d) => [d.id, d.heading, d.marker])).toEqual([["G-FORMFOR-PE-FALLBACK", "open", "resolved"]]);
    expect(r.inspected).toBe(2);
    expect(r.noMarker).toBe(0);
  });

  test("a marker directly above an id-paired heading belongs to the entry it sits in", () => {
    const text = [
      "### G-DESTRUCTURED-PARAM — renamed id — `NEW S1; MED; open`",
      "",
      "Body prose.",
      "<!-- @gap id=g-destructured-param-renamed sev=MED status=resolved -->",
      "### g-soft-nav — owns its marker by id, below it — `NEW S1; LOW; open`",
      "<!-- @gap id=g-soft-nav sev=LOW status=open -->",
    ].join("\n");
    const r = headingMarkerDrift(text);
    // 349314ceb skipped the marker (its "owner" g-soft-nav was id-paired) and G-DESTRUCTURED-PARAM
    // owned nothing.
    expect(r.drift.map((d) => d.id)).toEqual(["G-DESTRUCTURED-PARAM"]);
    expect(r.noMarker).toBe(0);
  });

  test("a headless §0-only marker block never pairs by position (s169 §0 → Bug 74)", () => {
    const fixture = (bugMarker) => [
      "### g-prev — x — `NEW S1; LOW; open`",
      "<!-- @gap id=g-prev sev=LOW status=open -->",
      "",
      "<!-- §0-only LOW entries (no `### ` header; tracked in the §0 LOW Closed-this-arc cell) -->",
      "<!-- @gap id=s0-map-inline-insert sev=LOW status=open -->",
      "<!-- @gap id=s0-ordered-build sev=LOW status=open -->",
      "",
      "",
      "### Bug 9 — a prose-token heading — `S1; LOW; resolved`",
      ...(bugMarker ? ["<!-- @gap id=bug-9 sev=LOW status=resolved -->"] : []),
    ].join("\n");
    // With its own marker: 349314ceb gave Bug 9 the §0 block's last marker (`open`) and skipped
    // bug-9 as taken — a phantom drift, and Bug 9's real status never read.
    const own = headingMarkerDrift(fixture(true));
    expect(own.drift).toEqual([]);
    expect(own.inspected).toBe(2);
    // Without one: the §0 markers are nobody's, so Bug 9 owns nothing (not a neighbour's status).
    const none = headingMarkerDrift(fixture(false));
    expect(none.drift).toEqual([]);
    expect(none.noMarker).toBe(1);
  });
});

// S484 follow-up (SF1 of the #2181 r1 review). Under the marker-ABOVE convention, entry B's marker
// sits at the end of entry A's body. The "A owns a body marker" test was computed flat, so B's marker
// counted as A's — and A's own marker (directly above A) was then pushed UP to the heading above A.
// The test is now computed bottom-up: a body marker that the directly-above rule hands to the NEXT
// heading is not owned by the current one. All three fail on 6f46a42bb's state.ts.
describe("state.ts §3e — consecutive marker-ABOVE entries keep their own markers (bottom-up ownership)", () => {
  const twoAbove = (aStatus, bStatus) => [
    "### g-p — id-paired, marker below — `NEW S1; LOW; open`",
    "<!-- @gap id=g-p sev=LOW status=open -->",
    "",
    `<!-- @gap id=a-renamed sev=LOW status=${aStatus} -->`,
    "### A-HEAD — renamed, marker above — `NEW S1; LOW; open`",
    "body",
    `<!-- @gap id=b-renamed sev=LOW status=${bStatus} -->`,
    "### B-HEAD — renamed, marker above — `NEW S1; LOW; open`",
    "body",
  ].join("\n");

  test("two consecutive renamed marker-above entries: B's drift is B's, A still owns its marker", () => {
    const r = headingMarkerDrift(twoAbove("open", "resolved"));
    // 6f46a42bb: A "owned" B's marker, so A's own marker went up to id-paired g-p (dropped) and A
    // read as noMarker — inspected 2, noMarker 1.
    expect(r.drift.map((d) => [d.id, d.heading, d.marker])).toEqual([["B-HEAD", "open", "resolved"]]);
    expect(r.inspected).toBe(3);
    expect(r.noMarker).toBe(0);
  });

  test("two consecutive renamed marker-above entries: A's own drift is not hidden", () => {
    const r = headingMarkerDrift(twoAbove("resolved", "open"));
    // 6f46a42bb: A had no marker, so its real drift was HIDDEN (drift []).
    expect(r.drift.map((d) => [d.id, d.heading, d.marker])).toEqual([["A-HEAD", "open", "resolved"]]);
    expect(r.inspected).toBe(3);
    expect(r.noMarker).toBe(0);
  });

  test("three renamed marker-above entries in a chain: no shift-by-one", () => {
    const text = [
      "<!-- @gap id=p-renamed sev=LOW status=open -->",
      "### P-HEAD — x — `NEW S1; LOW; open`",
      "body",
      "<!-- @gap id=a-renamed sev=LOW status=resolved -->",
      "### A-HEAD — x — `NEW S1; LOW; resolved`",
      "body",
      "<!-- @gap id=b-renamed sev=LOW status=open -->",
      "### B-HEAD — x — `NEW S1; LOW; open`",
      "body",
    ].join("\n");
    const r = headingMarkerDrift(text);
    // 6f46a42bb: P and A both "owned" the next entry's marker, so P was paired with A's marker
    // (a false drift on P) and A with nothing.
    expect(r.drift).toEqual([]);
    expect(r.inspected).toBe(3);
    expect(r.noMarker).toBe(0);
  });
});

describe("state.ts §4 — the malformed cross-check is attribute-ORDER-independent (g-state-malformed-crosscheck-assumes-id-first)", () => {
  test("a well-formed marker with sev=/status= BEFORE id= parses (does not trip a false 'dropped marker' throw)", () => {
    const text = [
      "<!-- @gap id=g-normal sev=MED status=open -->",
      "<!-- @gap sev=HIGH status=open id=g-idlater -->", // id NOT first — the exact shape the id-first count regex missed
    ].join("\n");
    // Pre-fix: markerRe caught g-idlater (→ token) but the `id=`-first count regex
    // did not, so tokens.length !== markerCount and parseGapMarkers threw. Post-fix
    // the count is order-independent, so both parse cleanly.
    const ids = parseGapMarkers(text).map((t) => t.id).sort();
    expect(ids).toEqual(["g-idlater", "g-normal"]);
  });

  test("the doc's own `id=<placeholder>` format example is still excluded from the count", () => {
    const text = [
      "<!-- @gap id=<stable-id> sev=MED status=open -->", // format example, not an entry
      "<!-- @gap sev=MED status=open id=g-real -->",       // real, id-later
    ].join("\n");
    expect(parseGapMarkers(text).map((t) => t.id)).toEqual(["g-real"]);
  });
});

// S430 P7 — `status=carried`: a live impl#1 defect the TS compiler is NOT being fixed for, pinned by an
// xfail conformance case and owed by the bootstrap. It must be RECOGNISED (not the unknown-status throw),
// counted in its OWN column (never folded into open, never dropped as closed), and visible to the drift probe.
describe("state.ts §5 — status=carried is a recognised, separately-counted partition (S430 P7)", () => {
  test("carried classifies as its own partition, distinct from open and closed", () => {
    expect(classifyGapStatus("carried")).toBe("carried");
    expect(GAP_STATUS_CARRIED.has("carried")).toBe(true);
    expect(classifyGapStatus("open")).toBe("open");
    expect(classifyGapStatus("resolved")).toBe("closed");
    expect(classifyGapStatus("nominal")).toBe("nominal");
    expect(classifyGapStatus("totally-made-up")).toBeNull();
  });

  test("carried gaps are counted per severity and NOT added into the open headline", () => {
    const g = gapCountsFromTokens([
      { id: "g-o1", sev: "HIGH", status: "open" },
      { id: "g-c1", sev: "HIGH", status: "carried" },
      { id: "g-c2", sev: "HIGH", status: "carried" },
      { id: "g-c3", sev: "MED", status: "carried" },
      { id: "g-c4", sev: "NOMINAL", status: "carried" },
      { id: "g-r1", sev: "LOW", status: "resolved" },
    ]);
    expect(g.high).toBe(1); // only the open one — carried is owed by the bootstrap, not impl#1
    expect(g.med).toBe(0);
    expect(g.low).toBe(0);
    expect(g.carried).toEqual({ high: 2, med: 1, low: 0, nominal: 1 });
  });

  test("an unclassified status still THROWS from the token counter (the S299/S307 fail-loud guard)", () => {
    expect(() => gapCountsFromTokens([{ id: "g-u", sev: "MED", status: "carryed" }])).toThrow(
      /does not classify[\s\S]*g-u/,
    );
  });

  test("a heading saying open over a marker saying carried IS drift (half a triage is visible)", () => {
    const text = [
      "### g-half — x — `S1; MED; open`",
      "<!-- @gap id=g-half sev=MED status=carried -->",
      "",
      "### g-whole — y — `S1; MED; carried`",
      "<!-- @gap id=g-whole sev=MED status=carried -->",
    ].join("\n");
    const { drift } = headingMarkerDrift(text);
    expect(drift.map((d) => d.id)).toEqual(["g-half"]);
  });

  test("the live counts table header names the Carried column the generator writes", () => {
    // S474: the table lives in docs/generated/gap-counts.md (bot-owned), not in the ledger.
    const ledger = readFileSync(join(import.meta.dir, "../../../docs/generated/gap-counts.md"), "utf8");
    // The generated rows carry THREE cells; a two-column static header would render them as garbage.
    // `\r?\n`: a Windows checkout (core.autocrlf) reads this ledger with CRLF line ends (CI `windows`, #1050).
    expect(ledger).toMatch(/\| Severity \| Open[^|\r\n]*\| Carried[^|\r\n]*\|\r?\n\|---\|---\|---\|/);
    expect(ledger).toMatch(/\| HIGH \| \d+ \| \d+ \|/);
  });
});

describe("state.ts — a second @generated START/END marker is refused (S469 hygiene)", () => {
  const S = "<!-- @generated:gap-counts START (do not edit) -->";
  const E = "<!-- @generated:gap-counts END -->";

  test("one START and one END: no violation", () => {
    expect(strayAnchors(["head", S, "| HIGH | 1 | 0 |", E, "tail"].join("\n"), "gap-counts")).toEqual([]);
  });

  test("a stray half table closed by its own END (the pre-22090f367 known-gaps shape) is named", () => {
    const text = ["head", S, "| HIGH | 1 | 0 |", E, "prose", "| MED | 598 | 6 |", E].join("\n");
    expect(strayAnchors(text, "gap-counts")).toEqual(["2 END markers (lines 4, 7)"]);
  });

  test("a duplicated START is named too; other sections' markers are not counted", () => {
    const other = "<!-- @generated:recent-sessions END -->";
    const text = [S, S, "x", E, other].join("\n");
    expect(strayAnchors(text, "gap-counts")).toEqual(["2 START markers (lines 1, 2)"]);
  });

  test("the live generated file carries exactly one gap-counts START and END (S474: docs/generated/)", () => {
    const counts = readFileSync(join(import.meta.dir, "../../../docs/generated/gap-counts.md"), "utf8");
    expect(strayAnchors(counts, "gap-counts")).toEqual([]);
    expect(retiredAnchorLines(counts, "gap-counts").length).toBe(2);
  });

  test("S474: the hand-edited files carry NO generated anchors (a PR edits them; the bot must not)", () => {
    const ledger = readFileSync(join(import.meta.dir, "../../../docs/known-gaps.md"), "utf8");
    const master = readFileSync(join(import.meta.dir, "../../../master-list.md"), "utf8");
    expect(retiredAnchorLines(ledger, "gap-counts")).toEqual([]);
    expect(retiredAnchorLines(master, "recent-sessions")).toEqual([]);
  });
});
