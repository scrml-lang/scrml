// scripts/state.ts — DD3 Fork 3A/3B/4. change-id: dd3-state-self-evidence-2026-06-07
// #dock[ implements=project-state-self-evidence-2026-06-07 · verified ]
//
// THREE MODES (single source of truth = the @gap tokens + git/fs; derive-don't-declare):
//   `bun scripts/state.ts`         PRINT  — read-only "state at HEAD" report to stdout (Fork 3A).
//   `bun scripts/state.ts --write` WRITE  — in-place-regenerate every `@generated:*` section in the
//                                           docs from the same derive functions (Fork 3B). Idempotent.
//   `bun scripts/state.ts --check` CHECK  — regenerate every `@generated:*` section in memory + compare
//                                           to on-disk; exit 4 on a stale section, 3 on a missing anchor
//                                           pair (S474 — both were 1; see runCheck). Maps-behind
//                                           is WARN-only (maps are refreshed by project-mapper, a
//                                           different seam — see GEN policy note below; a future pa.md
//                                           wrap-gate calls this).
// Run with Bun. Dependency-free (Bun built-ins only).
//
// House style mirrors scripts/regen-spec-index.ts (plain bun-run TS, readFileSync, anchor find/replace).
//
// COUNT BASIS (the whole point of DD3 Fork 2 — see docs/known-gaps.md §0 "Count basis" legend):
//   Every gap in docs/known-gaps.md carries a grep token
//     <!-- @gap id=<id> sev=<HIGH|MED|LOW|NOMINAL> status=<status> -->
//   Headline counts derive ONLY from these tokens:
//     HIGH/MED/LOW open    = `sev=<SEV>` AND status ∈ GAP_STATUS_OPEN     (owed by impl#1, the TS compiler)
//     HIGH/MED/LOW carried = `sev=<SEV>` AND status ∈ GAP_STATUS_CARRIED  (owed by impl#2, the bootstrap)
//     Nominal line         = `sev=NOMINAL` AND status ∈ GAP_STATUS_NOMINAL
//   Everything in GAP_STATUS_CLOSED is excluded. CARRIED is its OWN column, never folded into open
//   (S430 P7 — see the GAP_STATUS_CARRIED comment below).
//
//   ⚑ THE STATUS VOCABULARY IS NOT A FIXED SIX AND `open` IS NOT THE ONLY OPEN VALUE. The authority is
//   the GAP_STATUS_OPEN / GAP_STATUS_CARRIED / GAP_STATUS_CLOSED / GAP_STATUS_NOMINAL sets below (one
//   classifier, classifyGapStatus) — read THEM, not this comment. `in-progress`, `narrowed`, `ruling-gated`
//   and `partial-impl` all count as OPEN (S299 direction (b), extended S313); `carried` is its own partition
//   (S430 P7); `fixed`, `deferred`, `non-gap`, `forensic` and `root-caused-elsewhere` count as CLOSED. A
//   status in NO set THROWS (the S307 fail-loud guard) rather than vanishing from a count.
//
//   ⛑ S420 — this comment previously said the vocabulary was exactly those six values and that open was
//   `status=open`. Both were false, and the cost was measured: a PA read this block, counted the 21
//   markers carrying statuses outside the stale list, and concluded 7 HIGH + 5 MED of live work were
//   silently excluded from the board — a finding that was wholly false and was caught only by reading
//   GAP_STATUS_OPEN before writing it down. S299 and S313 changed the classifier and left this comment.
//   `g-state-ts-header-comment-misstates-the-open-count-basis`.
//   The §R28/§R27 cluster-table OPEN rows DO count (their tokens live inline in each row's final cell).
//   This reproduces the canonical S170 hand-count HIGH 0 · MED 9 · LOW 18 · Nominal 9.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname } from "path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "child_process";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

function sh(cmd: string, args: string[]): { stdout: string; stderr: string; ok: boolean } {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", ok: r.status === 0 };
}

// ── Gap counts (from @gap tokens) ──────────────────────────────────────────
// Status vocabulary, partitioned by what it means for the COUNT.
//
// S299 — this used to be a closed alternation inside the token regex
// (`status=(open|resolved|…)`), which meant a marker carrying any OTHER status did
// not match the regex AT ALL: not miscounted, INVISIBLE. Fourteen such markers had
// accumulated across six statuses the parser did not know, and TWO of them were
// open HIGHs — so the §0 headline under-reported and nothing anywhere went red.
// Found by arithmetic: a landing resolved two HIGH entries and the count moved
// 12 → 11, because one of them had been `ruling-gated` and uncounted its whole life.
//
// The fix is deliberately NOT "widen the alternation". A closed list that silently
// drops what it does not recognise fails the `pa-base` §8 gate test — a gate whose
// blind spot is invisible is not a gate. So: match ANY status, classify it here,
// and FAIL LOUDLY on one this table does not name. The ledger cannot grow a
// seventh vocabulary word without someone deciding how it counts.
//
// Author intent is preserved rather than normalized — these statuses carry real
// distinctions (`ruling-gated` ≠ `open` to the human reading the entry) and they
// belong to whoever wrote them. Only the COUNTING semantics are decided here.
const GAP_STATUS_OPEN = new Set([
  "open",
  "in-progress",   // being worked; still an open defect
  "narrowed",      // scope reduced, remainder still open
  "ruling-gated",  // blocked on a ruling; the defect is live
  // S313: the ledger's own status legend (docs/known-gaps.md, header) defines `partial-impl` —
  // "some sub-units shipped, others pending" — but the classifier did not know it, so the first
  // marker to use the machine field with that value threw here. Counts as OPEN: a half-built
  // guarantee is a live gap. The throw was CORRECT (the S307 fail-loud guard doing its job, refusing
  // to emit a count that silently omits an entry); the fix is to teach the script a value the ledger
  // already sanctions, not to downgrade the marker to fit the script.
  "partial-impl",
]);
const GAP_STATUS_CLOSED = new Set([
  "resolved",
  "fixed",                  // synonym of resolved in practice
  "deferred",
  "non-gap",
  "forensic",
  "root-caused-elsewhere",  // real, but tracked under another entry
]);
const GAP_STATUS_NOMINAL = new Set(["nominal"]);
// S430 P7 (bryan): the TS gap ledger is fixed only for cause (bootstrap-blocking / adopter-reported /
// security). Every other gap is CARRIED — a live defect in impl#1 that impl#1 will NOT be fixed for,
// pinned instead by a conformance case asserting the CORRECT behaviour, expected-to-fail on impl#1
// (`"xfail": { "impl1-ts": { "gap": "<gap-id>", "fails": <signature> } }` in the case's expected.json) and REQUIRED of the bootstrap.
//
// It is neither OPEN nor CLOSED, and it is deliberately a THIRD partition rather than a member of
// either: folded into OPEN, the board could not tell work the TS compiler owes from work the bootstrap
// owes; folded into CLOSED, a live defect would drop off every count the moment it was triaged — the
// absorbed-escape-hatch shape (pa-base §8). So every rollup reports it in its own column.
//
// The conformance runner (conformance/run.ts) enforces the pairing in BOTH directions: an xfail case
// must name a gap whose marker says `status=carried`, and a `status=carried` gap must be pinned by at
// least one xfail case. A carried gap with no case is an untested claim, not a triaged defect.
export const GAP_STATUS_CARRIED = new Set(["carried"]);

/** Which partition a status counts in. `null` = unclassified (the callers fail loud on it). */
export function classifyGapStatus(status: string): "open" | "carried" | "closed" | "nominal" | null {
  if (GAP_STATUS_OPEN.has(status)) return "open";
  if (GAP_STATUS_CARRIED.has(status)) return "carried";
  if (GAP_STATUS_CLOSED.has(status)) return "closed";
  if (GAP_STATUS_NOMINAL.has(status)) return "nominal";
  return null;
}

/**
 * Parse every `@gap` marker out of a known-gaps document.
 *
 * EXPORTED so the silent-drop guard below is TESTABLE. A gate that cannot be
 * exercised is the `pa-base` §8 "unproven gate" — indistinguishable from one
 * that cannot fail — and this one guards a count the freeze campaign reads.
 *
 * Throws on a marker that claims a real `id=` but does not parse, rather than
 * returning a total that silently omits it.
 */
export function parseGapMarkers(text: string): { id: string; sev: string; status: string }[] {
  return gapMarkersFrom(text);
}

function gapCounts() {
  const text = readFileSync(`${ROOT}/docs/known-gaps.md`, "utf8");
  return gapCountsFromTokens(gapMarkersFrom(text));
}

/**
 * The body of the `@generated:gap-counts` section, derived from a known-gaps TEXT (not the file).
 *
 * EXPORTED (S468, s468-generated-merge-driver) so the merge driver
 * (`scripts/git-merge-generated.ts`) regenerates this section from the MERGED text it holds in
 * memory. It cannot read `docs/known-gaps.md` from disk mid-merge: git runs a merge driver on
 * temp files while the working tree still holds the pre-merge (ours) version — measured, not
 * assumed (see that script's header). This is the ONE producer; `--write`/`--check` call it too,
 * so the driver can never emit a table this script would call stale.
 */
export function gapCountsSection(knownGapsText: string): string {
  const g = gapCountsFromTokens(gapMarkersFrom(knownGapsText));
  return [
    `| HIGH | ${g.high} | ${g.carried.high} |`,
    `| MED | ${g.med} | ${g.carried.med} |`,
    `| LOW | ${g.low} | ${g.carried.low} |`,
    `| Nominal (spec-ahead-of-impl) | ${g.nominal} | ${g.carried.nominal} |`,
  ].join("\n");
}

// The ONE parse of a `@gap` marker's attribute bag (the text between `@gap` and `-->`). Shared by
// gapMarkersFrom (the counts) and headingMarkerDrift (heading/marker pairing), so the two can never
// read a different id off the same marker.
function gapMarkerAttrs(bag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const pair of bag.trim().split(/\s+/)) {
    const eq = pair.indexOf("=");
    // FIRST occurrence wins (S469 hygiene). The bag is split on whitespace, so prose inside a
    // prov=/locus= value can carry its own `key=` token: g-component-raw-body-angle-spacing-
    // dropped-s462's prov quotes `<pre id="c">a`, and last-wins read that entry's id as `"c">a`.
    // The real attributes always come first; the merge driver's gapIdCounts already reads the first.
    if (eq > 0 && !attrs.has(pair.slice(0, eq))) attrs.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return attrs;
}

function gapMarkersFrom(text: string) {
  // S307 — parse the marker as an ATTRIBUTE BAG, not a fixed field order.
  //
  // The prior regex required `status=` to be followed immediately by `-->`, so
  // ANY marker carrying an extra attribute was silently dropped from the count.
  // `pa-base v2.9` then made `locus=` a REQUIRED field on this very marker, so
  // every entry filed under the new rule became invisible to the rollup — and
  // invisible in the direction that under-reports open defects. Measured at the
  // moment of the fix: 3 markers dropped, 2 of them OPEN.
  //
  // That is the same silent-drop class the unknown-status guard below was added
  // for (S299, 14 markers incl. two open HIGHs); it was hardened against an
  // unrecognised STATUS but not against an unparsed MARKER. Both guards now exist.
  //
  // S334 — the attribute bag is matched with `[\s\S]*?` (not `[^>]*?`) so a marker whose
  // prov=/locus= value contains a literal `>` (e.g. a code-literal `<msg> = ""` or a
  // `->` arrow) is not TRUNCATED at the internal `>` and silently dropped from the count.
  // Witnessed: a real marker with `<msg> = ""` in its locus prose broke the count on main.
  // Non-greedy still stops at the first `-->`, so a well-formed marker is unaffected.
  const markerRe = /<!--\s*@gap\s+([\s\S]*?)\s*-->/g;
  const tokens: { id: string; sev: string; status: string }[] = [];
  const malformed: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = markerRe.exec(text)) !== null) {
    const attrs = gapMarkerAttrs(m[1]);
    const id = attrs.get("id");
    const sev = attrs.get("sev");
    const status = attrs.get("status");
    // A marker with no `id=`, or whose id is an angle-bracket PLACEHOLDER
    // (`id=<stable-id>`), is the doc's own FORMAT EXAMPLE — not an entry. Only a
    // marker claiming a real id is held to the full shape; otherwise the guard
    // would fire on this file's own documentation of the marker syntax.
    if (!id || id.startsWith("<")) continue;
    if (!sev || !status || !/^(HIGH|MED|LOW|NOMINAL)$/.test(sev)) {
      malformed.push(m[0]);
      continue;
    }
    tokens.push({ id, sev, status });
  }

  // Fail loudly on a marker that exists but does not parse. A dropped marker is
  // strictly worse than an unknown status: the entry vanishes from the count
  // with nothing to indicate it was ever there.
  // g-state-malformed-crosscheck-assumes-id-first — count every @gap marker
  // carrying a REAL id (not the doc's own `id=<...>` format example), regardless
  // of attribute ORDER, so it stays consistent with the order-independent
  // `markerRe`/attr-bag parse above. The previous `id=`-first regex missed a
  // marker whose `sev=`/`status=` preceded `id=`, making tokens.length exceed
  // this count and tripping a FALSE malformed error on a well-formed file.
  const markerCount = (text.match(/<!--\s*@gap\s+[\s\S]*?-->/g) || []).filter((mk) => {
    const bag = mk.replace(/^<!--\s*@gap\s+/, "").replace(/\s*-->$/, "").trim();
    for (const pair of bag.split(/\s+/)) {
      const eq = pair.indexOf("=");
      if (eq > 0 && pair.slice(0, eq) === "id") return !pair.slice(eq + 1).startsWith("<");
    }
    return false; // no id attr → skipped by the parse loop too (not counted)
  }).length;
  if (malformed.length > 0 || tokens.length !== markerCount) {
    const lines = malformed.map((t) => `    ${t}`).join("\n");
    throw new Error(
      `state.ts: ${markerCount - tokens.length} @gap marker(s) did not parse and would be ` +
      `SILENTLY OMITTED from the counts:\n${lines}\n` +
      `  Every marker needs id=, sev=(HIGH|MED|LOW|NOMINAL) and status=; other attributes\n` +
      `  (e.g. the pa-base v2.9 locus=) are allowed in any order. Refusing to emit a count\n` +
      `  that omits them.`,
    );
  }

  return tokens;
}

export function gapCountsFromTokens(tokens: { id: string; sev: string; status: string }[]) {
  // Fail loudly on a status no partition claims. Silence here is what produced the
  // under-count this replaced. (S430: moved here from gapCounts() so the guard is reachable from a
  // test and from every caller of this function — the conformance runner builds its carried-gap
  // index through it — rather than only from the file-reading wrapper.)
  const unknown = tokens.filter((t) => classifyGapStatus(t.status) === null);
  if (unknown.length > 0) {
    const lines = unknown.map((t) => `    ${t.id}  status=${t.status}`).join("\n");
    throw new Error(
      `state.ts: ${unknown.length} @gap marker(s) carry a status this script does not classify:\n${lines}\n` +
      `  Add it to GAP_STATUS_OPEN, GAP_STATUS_CARRIED or GAP_STATUS_CLOSED in scripts/state.ts (deciding\n` +
      `  how it COUNTS), or correct the marker. Refusing to emit a count that silently omits them.`,
    );
  }

  // g-gap-markers-duplicate-id-conflicting-status-double-counted — the counts are
  // per-ENTRY, but an entry may (malformedly) carry TWO `@gap` markers sharing one id,
  // which marker-granular counting DOUBLE-COUNTS. Dedup to one token per id before
  // counting. A same-id pair with DIFFERING sev/status is a genuine integrity error
  // (which is the entry's real state?) — throw loud, mirroring this file's other
  // silent-omission guards.
  // S469 hygiene: an AGREEING pair now throws too. It used to collapse silently, and the
  // ledger quietly grew five duplicated ids, three of them one section copied in twice by a
  // merge (#1256), which a silent collapse can never surface. One entry, one marker.
  const byId = new Map<string, { id: string; sev: string; status: string }>();
  const conflicts: string[] = [];
  const dupes: string[] = [];
  for (const t of tokens) {
    const prev = byId.get(t.id);
    if (prev) {
      if (prev.status !== t.status || prev.sev !== t.sev) {
        conflicts.push(`    ${t.id}: sev=${prev.sev}/${t.sev} status=${prev.status}/${t.status}`);
      } else {
        dupes.push(`    ${t.id}: sev=${t.sev} status=${t.status} (the markers agree)`);
      }
      continue;
    }
    byId.set(t.id, t);
  }
  if (dupes.length > 0 && conflicts.length === 0) {
    throw new Error(
      `state.ts: ${dupes.length} gap id(s) carry DUPLICATE @gap markers —\n${dupes.join("\n")}\n` +
      `  One entry, one marker. If it is one entry, delete the extra marker; if two entries share an\n` +
      `  id, rename one; if a section was copied in twice (a merge leftover), delete the copy.`,
    );
  }
  if (conflicts.length > 0) {
    throw new Error(
      `state.ts: ${conflicts.length} gap id(s) carry DUPLICATE @gap markers with CONFLICTING sev/status —\n` +
      `${conflicts.join("\n")}\n` +
      `  One entry, one marker: the count cannot resolve which is the entry's real state. Reconcile the duplicates.`,
    );
  }
  const uniq = [...byId.values()];
  const openBy = (sev: string) => uniq.filter((t) => t.sev === sev && GAP_STATUS_OPEN.has(t.status)).length;
  const high = openBy("HIGH");
  const med = openBy("MED");
  const low = openBy("LOW");
  const nominal = uniq.filter((t) => t.sev === "NOMINAL" && t.status === "nominal").length;
  // CARRIED — counted per severity, NOMINAL included (a spec-ahead entry can be carried too), and
  // NEVER added into high/med/low above: those are what impl#1 owes, these are what the bootstrap owes.
  const carriedBy = (sev: string) => uniq.filter((t) => t.sev === sev && GAP_STATUS_CARRIED.has(t.status)).length;
  const carried = {
    high: carriedBy("HIGH"),
    med: carriedBy("MED"),
    low: carriedBy("LOW"),
    nominal: carriedBy("NOMINAL"),
  };
  return { tokens: uniq, high, med, low, nominal, carried };
}

// g-known-gaps-heading-and-marker-status-can-disagree-silently — `state.ts` derives
// counts from the `@gap` MARKER, but each entry ALSO carries a human `### ` heading whose
// trailing `…; <SEV>; <status>` backtick span can drift from the marker (a fix flips the
// marker to resolved but leaves the heading reading "open", or vice versa) with nothing to
// surface it. This DETECTS the drift (heading structured-tail status vs the following
// marker's status); it is reported WARN-only (never gates — pre-existing drift exists and a
// hard gate would block CI + this is doc hygiene, not a currency guarantee). Only headings
// with a parseable structured status tail are checked, so free-text/prose headings never
// false-fire.
//
// ⛑ S420 — THIS PROBE USED TO MEASURE A QUARTER OF ITS SUBJECT AND REPORT A BARE COUNT
// (`g-heading-marker-drift-detector-inspects-a-quarter-of-the-headings`). Three defects, all fixed here:
//
//   1. The tail regex required the status word to be the LAST thing before a closing backtick
//      (`/;\s*(open|…)\s*`\s*$/`). Almost no real heading in this ledger looks like that — they end
//      `; **HIGH**; open` (no backtick at all), `; MED; open (pre-existing, latent)`, or
//      `; LOW; RESOLVED S347-peter`. Measured: 279 of 998 headings parsed, and 22 of 25 real drifts
//      invisible. The status word is now taken from the LAST `;`-separated segment, with bold markers
//      and a trailing qualifier allowed.
//   2. `norm()` collapsed open/deferred/nominal into one bucket, so a heading saying "deferred" over a
//      marker saying `open` was invisible BY CONSTRUCTION. Heading words now classify through the SAME
//      GAP_STATUS_* sets the counts use, so open-vs-closed disagreement is visible whichever side it is on.
//   3. `status=(\w+)` truncated `status=non-gap` to `non`. Now `[a-z-]+`.
//
// ⛔ The `[^>]` in the marker match was DELIBERATELY NOT WIDENED — it was one of the four marker regexes
// S416 measured (live miss count ZERO) and froze. ⛑ S484 follow-up: it was not widened but REPLACED —
// the status is now read through gapMarkerAttrs, the shared first-wins parse the counts and the id
// already use (the one-parser shape g-marker-parsers-share-an-untested-regex-class asks for). A latent
// defect justified it (`status=open prov=…status=resolved` read `resolved`); measured 0 of 3278 live
// markers changed. The flipped pin in marker-parser-pins.test.js records the deliberate change.
//
// Returns the drift rows AND the population it actually inspected, because a probe that reports a bare
// count cannot be distinguished from one that measured everything (pa-base §8, the truncated probe).
export function headingMarkerDrift(srcText?: string): {
  drift: { line: number; id: string; heading: string; marker: string }[];
  headings: number;
  inspected: number;
  noTail: number;
  noMarker: number;
} {
  const text = srcText ?? readFileSync(`${ROOT}/docs/known-gaps.md`, "utf8");
  const lines = text.split("\n");
  const drift: { line: number; id: string; heading: string; marker: string }[] = [];
  // Classify a status word the same way the COUNTS do, so the two can never disagree about what
  // "still open" means. A word in no set is unknown → skipped (prose), never guessed at.
  // S430: `carried` is its own class, so a heading reading `open` over a marker reading `carried` (a
  // triage that flipped one side and not the other) is reported as drift like any other disagreement.
  const cls = classifyGapStatus;
  let headings = 0;
  let inspected = 0;
  let noTail = 0;    // heading carries no classifiable status word
  let noMarker = 0;  // heading HAS a status, but owns no @gap marker (by id, or by position — see markerOf)
  // ⛑ S484 — THE SCAN WAS ONE ENTRY OFF WHEREVER THE MARKER PRECEDES ITS HEADING.
  // The ledger carries both layouts: the marker on the line(s) after its `### ` heading (older
  // entries) and the marker directly ABOVE its heading (newer entries — ~1170 of them). The old scan
  // went forward only, from the heading to the next `### `: from a marker-above heading it skipped its
  // own marker and took the NEXT entry's (which sits just above the next heading, inside the window).
  // Every such heading was compared against its neighbour's status — e.g. the resolved
  // `g-boot-printer-slot-ns-depth-cut-s483` reported as drift against the open entry after it (#2167 r1
  // review N2) — and the drift count was mostly neighbour noise. Ownership is now decided ONCE per marker:
  //   1. BY ID — a heading whose leading token equals a marker's `id=` (case-insensitively: older
  //      headings are upper-cased) owns that marker, wherever it sits. A marker between two headings
  //      (after one, directly above the other) is ambiguous by position alone; the id settles it, and a
  //      heading separated from its marker by a merge still meets it.
  //   2. BY POSITION, for a marker no heading claims by id (a renamed id, a prose heading): directly
  //      above a heading (blank lines aside) → that heading, UNLESS that heading has its own marker
  //      (an id match, or an unclaimed body marker it keeps) — then, like every other marker → the
  //      nearest heading above it. A heading takes at most one positional marker (the first), and
  //      none if it has an id match. Markers in a headless `<!-- §0-only` block never pair by position.
  // Both id and status are read through gapMarkerAttrs (markerAttrs below) — see the S484 notes there.
  const markerOf = new Map<number, string>(); // heading line → its marker's status
  {
    // ⛑ S484 r1 — the id is read through gapMarkerAttrs, the SAME first-wins parse the counts use.
    // A local regex (`(?:[^>]*\s)?id=`) was greedy: it returned the LAST ` id=` before the first `>`,
    // so g-component-raw-body-angle-spacing-dropped-s462 (prov quotes `<pre id="c">`) read as id `"c"`
    // — the S469 misparse gapMarkersFrom already fixed, brought back by a second parser.
    // ⛑ S484 follow-up (N1, #2181 r1) — the STATUS is read through it too, so id and status come off
    // one parse. The S420 status regex (`[^>]*status=([a-z-]+)`) was the other half of that second
    // parser: greedy, it took the LAST `status=` before the first `>`, so `status=open
    // prov=quote(status=resolved)` read `resolved` (a false drift), and a `>` anywhere before status=
    // hid the marker. Measured before the switch: 0 of 3278 live `@gap` lines read a different status,
    // and the doc's format template (`status=<status>`) still reads no status (the value must start
    // with a letter). The value keeps the old `[a-z-]+` prefix, so `non-gap` is still not truncated.
    const markerAttrs = (s: string) => {
      const at = s.search(/<!--\s*@gap\s/i);
      if (at < 0) return null;
      const rest = s.slice(at).replace(/^<!--\s*@gap\s+/i, "");
      const close = rest.indexOf("-->");
      return gapMarkerAttrs(close < 0 ? rest : rest.slice(0, close));
    };
    const markerId = (s: string) => {
      const id = markerAttrs(s)?.get("id");
      return id ? id.toLowerCase() : null;
    };
    const markerStatus = (s: string) => {
      const mm = (markerAttrs(s)?.get("status") ?? "").match(/^([a-z-]+)/i);
      return mm ? mm[1].toLowerCase() : null;
    };
    const headingLines: number[] = [];
    const markerLines: number[] = [];
    // The `<!-- §0-only … -->` blocks list entries that have NO `### ` heading (tracked in a §0 cell).
    // Their markers belong to no heading, so they never take part in POSITIONAL pairing — otherwise the
    // run's last marker sits "directly above" the next real heading and is handed to it (s169 §0 marker
    // → `### Bug 74`, whose own `bug-74` marker was then skipped as taken).
    // ⚠ The BLANK LINE (or a `### ` heading) ending a §0-only block is LOAD-BEARING: it is the only
    // thing that closes the run. A real marker written on the line right after the block's last
    // marker, with no blank line between, is read as headless too and never pairs by position — a
    // renamed marker directly above the next heading would then leave that heading with no marker
    // (its drift hidden). Both live blocks end in a blank line (#2181 r1 review N2); keep it so.
    const headless = new Set<number>();
    let inHeadless = false;
    for (let j = 0; j < lines.length; j++) {
      if (/^### /.test(lines[j])) { headingLines.push(j); inHeadless = false; continue; }
      if (/^<!--\s*§0-only\b/.test(lines[j])) { inHeadless = true; continue; }
      if (lines[j].trim() === "") inHeadless = false;
      if (/<!--\s*@gap\s/.test(lines[j])) {
        markerLines.push(j);
        if (inHeadless) headless.add(j);
      }
    }
    const headingByIdLc = new Map<string, number[]>();
    for (const h of headingLines) {
      const id = ((lines[h].match(/^###\s+(\S+)/) ?? [])[1] ?? "").toLowerCase();
      if (!id) continue;
      const at = headingByIdLc.get(id);
      if (at) at.push(h); else headingByIdLc.set(id, [h]);
    }
    const claimed = new Set<number>(); // marker lines paired by id
    for (const m of markerLines) {
      const id = markerId(lines[m]);
      const owners = id === null ? undefined : headingByIdLc.get(id);
      if (!owners) continue;
      claimed.add(m);
      const st = markerStatus(lines[m]);
      if (st) for (const h of owners) markerOf.set(h, st);
    }
    const idPaired = new Set(markerOf.keys());
    // The `### ` heading directly below marker line m (blank lines aside), or -1.
    const headingBelow = (m: number) => {
      let n = m + 1;
      while (n < lines.length && lines[n].trim() === "") n++;
      return n < lines.length && /^### /.test(lines[n]) ? n : -1;
    };
    // Headings whose OWN body (heading line → next `### `) holds a marker no heading claimed by id
    // and that the directly-above rule below does NOT hand to the next heading.
    // ⛑ S484 follow-up (SF1, #2181 r1) — computed BOTTOM-UP. Under the marker-above convention entry
    // B's marker sits at the END of entry A's body. Counted flat, it made A "own" a body marker, so A's
    // own marker (directly above A) was pushed up to the heading above A: two consecutive renamed
    // marker-above entries left A with no marker (its drift hidden), and three in a chain paired P
    // with A's marker (a shift-by-one false drift). Whether B takes the marker depends on whether B
    // itself owns a body marker — hence the walk from the last heading up.
    const ownsBodyMarker = new Set<number>();
    {
      const bodyMarkers = new Map<number, number[]>(); // heading line → its unclaimed body markers
      let k = -1;
      for (const m of markerLines) {
        while (k + 1 < headingLines.length && headingLines[k + 1] < m) k++;
        if (k < 0 || claimed.has(m) || headless.has(m)) continue;
        const h = headingLines[k];
        const at = bodyMarkers.get(h);
        if (at) at.push(m); else bodyMarkers.set(h, [m]);
      }
      for (let i = headingLines.length - 1; i >= 0; i--) {
        const h = headingLines[i];
        for (const m of bodyMarkers.get(h) ?? []) {
          const b = headingBelow(m);
          const handedDown = b >= 0 && !idPaired.has(b) && !ownsBodyMarker.has(b);
          if (!handedDown) { ownsBodyMarker.add(h); break; }
        }
      }
    }
    let hi = -1; // index into headingLines of the nearest heading above the current marker
    for (const m of markerLines) {
      while (hi + 1 < headingLines.length && headingLines[hi + 1] < m) hi++;
      if (claimed.has(m) || headless.has(m)) continue;
      const above = hi >= 0 ? headingLines[hi] : -1;
      // ⛑ S484 r1 — "directly above heading B" is only B's marker when B has none of its own. A marker
      // sitting at the END of the previous entry's body (its id renamed since the heading was written)
      // is also directly above the next heading; handing it to B stole B's slot, B's real marker was
      // then skipped as taken, and B was compared against its NEIGHBOUR's status (live: the
      // g-export-let… marker went to G-FORMFOR-PE-FALLBACK…, whose own HIGH marker was skipped).
      // So: B takes it only if B is not id-paired and keeps no unclaimed body marker of its own (one
      // the directly-above rule does not hand on to the heading below it — ownsBodyMarker, above);
      // otherwise it belongs to the entry it sits in — the nearest heading above.
      // ⚑ S484 (#2182 review N3) — ONE SHAPE POSITION CANNOT SETTLE: a renamed marker-BELOW entry
      // with no body, followed by a markerless status heading. `### A / a-ren / ### B / b-ren / ### C`
      // is read marker-above — B↔a-ren, C↔b-ren, A with no marker — where the writer meant
      // marker-below: A↔a-ren, B↔b-ren, C with no marker. Both readings fit the same lines, so no
      // positional rule tells them apart (bottom-up and flat ownership each mis-assign it, differently);
      // only an id match settles it. 0 live instances at S484.
      const below = headingBelow(m);
      const owner = below >= 0 && !idPaired.has(below) && !ownsBodyMarker.has(below) ? below : above;
      if (owner < 0 || idPaired.has(owner) || markerOf.has(owner)) continue;
      const st = markerStatus(lines[m]);
      if (st) markerOf.set(owner, st);
    }
  }
  for (let i = 0; i < lines.length; i++) {
    if (!/^### /.test(lines[i])) continue;
    headings++;
    // The status is the last `;`-separated segment's leading word, ignoring bold/backtick decoration
    // and any trailing parenthetical or resolving-session note.
    // ⛑ S420 ROUND 2 — THE TAIL IS STRUCTURAL (`; <SEV>; <status>`), NOT POSITIONAL.
    // Taking the last `;`-segment unconditionally made any trailing prose that happens to LEAD with a
    // status word a phantom drift — `…; MED; open`; fixed upstream in a sibling` reported
    // `heading=fixed`. The discriminator is the SEVERITY segment that precedes the status in every real
    // tail; requiring it keeps all four shapes the widening was for (bold-no-backtick, parenthetical,
    // resolving-session note, plain) and rejects trailing prose by construction.
    const segs = lines[i].split(";");
    if (segs.length < 3) { noTail++; continue; }
    const clean = (s: string) => s.replace(/[`*]/g, "").trim();
    const prevSeg = clean(segs[segs.length - 2]);
    if (!/^(HIGH|MED|LOW|NOMINAL)\b/i.test(prevSeg)) { noTail++; continue; }
    const tailSeg = clean(segs[segs.length - 1]);
    const hm = tailSeg.match(/^([a-z][a-z-]*)\b/i);
    if (!hm) { noTail++; continue; }
    const hStatus = hm[1].toLowerCase();
    const hCls = cls(hStatus);
    if (!hCls) { noTail++; continue; }
    let mStatus: string | null = null;
    // ⛑ S420 ROUND 2 — THE `i + 8` CAP WAS A SECOND, UNDISCLOSED TRUNCATION AND IS GONE. (The forward
    // scan this note describes was itself replaced at S484 — `markerOf` above; the lesson stands.)
    // The loop already breaks at the next `### `, so the cap bought nothing except a silent miss:
    // measured on the live ledger it discarded 68 heading/marker pairs that DO exist, 19 of them real
    // drift (27 reported against a true 46). Worse, `inspected` is only incremented once BOTH sides
    // classify, so those 68 fell into the "no comparable status pair" remainder — the scope line blamed
    // the CORPUS for the instrument's own cap. Nearest witness was off by ONE line:
    // `g-slot-fill-unknown-slot-name-unchecked`, marker at +8, body reads "RESOLVED S313-bryan".
    // The heading break is the real bound; a numeric window over a variable-length entry never was.
    // ⛑ S484 — the marker is no longer scanned for here; it is looked up from `markerOf` (built above
    // the loop), which pairs by id first. See the note there.
    const owned = markerOf.get(i);
    if (owned !== undefined) mStatus = owned;
    if (!mStatus) { noMarker++; continue; }
    const mCls = cls(mStatus);
    if (!mCls) { noMarker++; continue; }
    inspected++;
    if (hCls !== mCls) {
      const idm = lines[i].match(/^###\s+(\S+)/);
      drift.push({ line: i + 1, id: idm ? idm[1] : "?", heading: hStatus, marker: mStatus });
    }
  }
  return { drift, headings, inspected, noTail, noMarker };
}

// ── Generated-section registry (Fork 3B/4) ──────────────────────────────────
// Each entry names a doc file + an anchor NAME and a `produce()` that returns the BETWEEN-content
// (the text the rewriter places between the START/END markers). The same derive functions feed
// both PRINT and WRITE/CHECK, so the doc artifact can never silently diverge from the report.
//
// Anchor convention (mirrors regen-spec-index.ts determinism):
//   <!-- @generated:<NAME> START (do not edit — `bun scripts/state.ts --write`) -->
//   ...generated content...
//   <!-- @generated:<NAME> END -->
//
// S474 r1 (#1707 review F5) — `whole`: the section's file is produced WHOLE (header + legend + anchored
// block) from `whole(produce())`. A PR may not modify docs/generated/**, so text the producer did not
// write would be frozen forever (a column change, as at S430, would have no legitimate path). Owning
// the whole file, the producer is that path: change the template here, and the bot rewrites the file
// after merge. It also makes a DELETED file self-repairing on the bot's `--write` (`--check` still says 3).
type GenSection = { name: string; file: string; produce: () => string; whole: (block: string) => string };

const START_MARK = (name: string) => `<!-- @generated:${name} START (do not edit — \`bun scripts/state.ts --write\`) -->`;
const END_MARK = (name: string) => `<!-- @generated:${name} END -->`;
const BOT_OWNED_NOTE = (from: string) =>
  `<!-- BOT-OWNED (S474): regenerated WHOLE on main after merge by .github/workflows/generated-regen.yml\n` +
  `     (\`bun scripts/state.ts --write\`), from ${from}. A PR must not modify\n` +
  `     this file (ci.yml \`checks\`: "Bot-owned generated files untouched"); change its template in\n` +
  `     scripts/state.ts (GEN_SECTIONS) instead. -->`;

/** The whole text of docs/generated/gap-counts.md for a given anchored block. EXPORTED for the test. */
export function gapCountsFile(block: string): string {
  return [
    "# Open-gap inventory (counts) — GENERATED",
    "",
    BOT_OWNED_NOTE("the `@gap` markers in docs/known-gaps.md"),
    "",
    'Derived from the `@gap` markers in [`docs/known-gaps.md`](../known-gaps.md); its §0 "Count basis"',
    "legend defines each column. This table is as of main's last regeneration, so it may trail an open",
    "PR's own ledger edits.",
    "",
    // S430: a THIRD column, Carried — owed by the bootstrap, not by impl#1 (see GAP_STATUS_CARRIED).
    "| Severity | Open (owed by impl#1, the TS compiler) | Carried (owed by the bootstrap; xfail on impl#1) |",
    "|---|---|---|",
    START_MARK("gap-counts"),
    block,
    END_MARK("gap-counts"),
    "",
  ].join("\n");
}

/** The whole text of docs/generated/recent-sessions.md for a given anchored block. EXPORTED for the test. */
export function recentSessionsFile(block: string): string {
  return [
    "# Recent sessions (generated index) — GENERATED",
    "",
    BOT_OWNED_NOTE("the `wrap(s…)` commits in `git log`"),
    "",
    "The last-8 session-wrap anchors: SHA, push state, tag cut. Per-session narrative is in",
    "[`docs/changelog.md`](../changelog.md). Context: [`master-list.md`](../../master-list.md) §0.6.",
    "",
    START_MARK("recent-sessions"),
    block,
    END_MARK("recent-sessions"),
    "",
  ].join("\n");
}

// S474 — BOTH SECTIONS LIVE IN THEIR OWN BOT-OWNED FILES under docs/generated/. They used to sit inside
// hand-edited files (docs/known-gaps.md §0, master-list.md §0.6). generated-regen.yml rewrites them on
// main after every merge, so every open PR whose branch carried its own value of those lines (a habitual
// `--write`, or the local merge driver regenerating gap-counts in each `git merge origin/main`) went
// DIRTY on GitHub the moment the bot's regen landed: GitHub's merge runs no custom driver, sees both
// sides change the same lines, and refuses. Witnessed: #1702 landed → #1699 and #1701 dirty, each on
// the gap-counts rows only. A file a PR never touches cannot conflict, and ci.yml `checks` refuses a PR
// that modifies docs/generated/**. The SOURCES (the @gap markers, git log) stay where they were.
const GEN_SECTIONS: GenSection[] = [
  {
    name: "gap-counts",
    file: `${ROOT}/docs/generated/gap-counts.md`,
    // The at-a-glance table's four data rows — derived from docs/known-gaps.md's @gap tokens, so they
    // always equal what PRINT reports. The header + separator are in gapCountsFile (three columns, to match).
    produce: () => gapCountsSection(readFileSync(`${ROOT}/docs/known-gaps.md`, "utf8")),
    whole: gapCountsFile,
  },
  {
    name: "recent-sessions",
    file: `${ROOT}/docs/generated/recent-sessions.md`,
    // The generated session index (master-list.md §0.6 points at it) — last-N wrap anchors + push-state
    // + tag-cut (DD3 Fork 1, S173). Per-session narrative lives in docs/changelog.md (the ONE narrative
    // SoT); this is the startup-load-bearing forensic index only.
    produce: () => recentSessions(8),
    whole: recentSessionsFile,
  },
];

/**
 * Where each section lived before S474. A START/END anchor left there (a pre-S474 branch merged
 * forward, or a hand re-add) is refused by refuseStrayAnchors (exit 1): no producer updates it any more,
 * and that in-file position is exactly the shape that made PRs go DIRTY. EXPORTED for the unit test.
 */
export const RETIRED_HOMES: { name: string; file: string }[] = [
  { name: "gap-counts", file: `${ROOT}/docs/known-gaps.md` },
  { name: "recent-sessions", file: `${ROOT}/master-list.md` },
];

/** A generated file's text; "" when the file is absent, so a deleted file reads as MISSING anchors (exit 3), never a crash. */
function readGenFile(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

/** The anchors of NAME still present in a retired home's TEXT (line numbers), or []. EXPORTED for the test. */
export function retiredAnchorLines(text: string, name: string): number[] {
  const re = new RegExp(`<!--\\s*@generated:${escapeRe(name)}\\s+(?:START|END)\\b[^>]*-->`, "g");
  return [...text.matchAll(re)].map((m) => text.slice(0, m.index).split("\n").length);
}

// Find the START/END anchor pair for NAME in `text`. Returns the byte offsets of the content
// region (between the START line's trailing newline and the END line's leading newline) plus the
// current between-content, or null if either marker is missing.
type AnchorSpan = { betweenStart: number; betweenEnd: number; current: string };
function findAnchorSpan(text: string, name: string): AnchorSpan | null {
  // START marker may carry the parenthetical "(do not edit …)" tail; match the prefix only.
  const startRe = new RegExp(`<!--\\s*@generated:${escapeRe(name)}\\s+START\\b[^>]*-->`);
  const endRe = new RegExp(`<!--\\s*@generated:${escapeRe(name)}\\s+END\\b[^>]*-->`);
  const sm = startRe.exec(text);
  if (!sm) return null;
  const em = endRe.exec(text);
  if (!em) return null;
  const startMarkerEnd = sm.index + sm[0].length;
  const endMarkerStart = em.index;
  if (endMarkerStart < startMarkerEnd) return null; // END before START → malformed
  // Content lives between the newline after START and the newline before END.
  // Handle BOTH LF and CRLF (Windows): skip a leading "\r\n" as one unit, else a
  // lone "\r" after START leaves the generated block spliced onto the marker line.
  let betweenStart = startMarkerEnd;
  if (text[betweenStart] === "\r") betweenStart += 1;
  if (text[betweenStart] === "\n") betweenStart += 1;
  let betweenEnd = endMarkerStart;
  if (text[betweenEnd - 1] === "\n") betweenEnd -= 1;
  if (text[betweenEnd - 1] === "\r") betweenEnd -= 1;
  return { betweenStart, betweenEnd, current: text.slice(betweenStart, betweenEnd) };
}

/**
 * STRAY ANCHOR GUARD (S469 hygiene). `findAnchorSpan` reads the FIRST START and the FIRST END, so a
 * second START or END marker anywhere else in the file is invisible to --write and --check. That is
 * how a stray half gap-counts table (eleven interleaved HIGH/MED/LOW rows from three different
 * regenerations, closed by its own `@generated:gap-counts END`) sat at known-gaps.md ~L663 from the
 * S462-era merges until a PA ruling deleted it in 22090f367: every gate passed over it. A START/END
 * marker must occur exactly once per section; this returns a description of each violation.
 * EXPORTED for the unit test.
 */
export function strayAnchors(text: string, name: string): string[] {
  const out: string[] = [];
  for (const kind of ["START", "END"]) {
    const re = new RegExp(`<!--\\s*@generated:${escapeRe(name)}\\s+${kind}\\b[^>]*-->`, "g");
    const lines = [...text.matchAll(re)].map((m) => text.slice(0, m.index).split("\n").length);
    if (lines.length > 1) out.push(`${lines.length} ${kind} markers (lines ${lines.join(", ")})`);
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Normalize CRLF→LF so cross-platform (Windows CRLF vs LF) content compares equal.
function eolNorm(s: string): string {
  return s.replace(/\r\n/g, "\n");
}

// The section's whole fresh file, in the current file's own EOL so a CRLF (Windows) checkout stays CRLF;
// callers compare EOL-normalized so a CRLF file is not perpetually reported stale.
function wholeFresh(sec: GenSection, currentText: string): string {
  const eol = currentText.includes("\r\n") ? "\r\n" : "\n";
  return sec.whole(eolNorm(sec.produce())).replace(/\n/g, eol);
}

// Refuse to regenerate or compare while any section has a second START or END marker (see
// strayAnchors). Exit 1 — BLOCKING, never the stale code 4 (S474): the doc is out of shape, fix the doc.
function refuseStrayAnchors(): void {
  const problems: string[] = [];
  for (const sec of GEN_SECTIONS) {
    for (const p of strayAnchors(readGenFile(sec.file), sec.name)) {
      problems.push(`@generated:${sec.name} in ${rel(sec.file)}: ${p}`);
    }
  }
  // Every retired home is checked for EVERY section name (#1707 review F9: a gap-counts block pasted into
  // master-list.md is as wrong as one left in known-gaps.md).
  for (const file of new Set(RETIRED_HOMES.map((h) => h.file))) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const sec of GEN_SECTIONS) {
      const lines = retiredAnchorLines(text, sec.name);
      if (lines.length) {
        problems.push(
          `@generated:${sec.name} in ${rel(file)} (lines ${lines.join(", ")}): this section lives in ` +
            `${rel(sec.file)} since S474 (moved to docs/generated/) — delete the old block (with its table header) from ${rel(file)}`,
        );
      }
    }
  }
  if (problems.length === 0) return;
  console.error("state: STRAY @generated anchor(s) — refusing to record or compare.\n");
  for (const p of problems) console.error(`  ${p}`);
  console.error(
    `\n  Each section needs exactly one START and one END marker. A second one is almost always a\n` +
      `  merge leftover (a stray copy of the generated block); delete the stray copy by hand.`,
  );
  process.exit(1);
}

// ── WRITE mode (Fork 3B) ─────────────────────────────────────────────────────
function runWrite(): number {
  // The write path is where a hollow value becomes PERMANENT — guard it first.
  refuseDegenerateProjection();
  refuseUnparsedDeltaEntries();
  refuseStrayAnchors();
  // S474 r1: each generated file is written WHOLE (sec.whole) — header and block — so a missing or
  // hand-damaged file is repaired, not reported. One section per file.
  let anyChanged = false;
  for (const sec of GEN_SECTIONS) {
    const current = readGenFile(sec.file);
    const fresh = wholeFresh(sec, current);
    if (eolNorm(current) === eolNorm(fresh)) {
      console.log(`  @generated:${sec.name} already current in ${rel(sec.file)}`);
      continue;
    }
    mkdirSync(dirname(sec.file), { recursive: true });
    writeFileSync(sec.file, fresh);
    anyChanged = true;
    console.log(`  ${current === "" ? "created" : "regenerated"} ${rel(sec.file)} (@generated:${sec.name})`);
  }
  console.log("");
  console.log(anyChanged ? "--write: sections regenerated." : "--write: no changes (already current).");
  // Missing anchors are a report, not a crash (per brief); WRITE still exits 0.
  return 0;
}

// ── CHECK mode (Fork 4) ──────────────────────────────────────────────────────
// Regenerate every @generated section in memory + compare to on-disk. Exit 4 on a stale section
// (S474: non-blocking for PRs — the bot regenerates main), 3 on a missing anchor pair. Maps-behind is WARN-ONLY: maps are refreshed by project-mapper
// (a different seam), so the future pa.md wrap-gate should NOT block doc-currency on map staleness —
// it prints the maps line for visibility but does not gate on it yet. (TODO future pa.md wrap-gate:
// decide whether to promote maps-behind to a hard fail once map-refresh joins the wrap flow.)
/**
 * REFUSE A DEGENERATE PROJECTION (S364).
 *
 * `gapCounts()` already fails loudly on an UNCLASSIFIABLE marker status — but not on NO MARKERS AT
 * ALL, which is the shape a truncation or a marker-syntax drift produces. Measured: a
 * known-gaps.md holding its anchors and zero `@gap` tokens made `--write` record
 * `HIGH 0 / MED 0 / LOW 0 / Nominal 0` at exit 0, after which `--check` reported
 * "PASS — all @generated sections current" at exit 0. The projection agreed with itself about
 * nothing, forever.
 *
 * `high === 0` is a legitimate state (a repo can genuinely have no open HIGHs). ZERO TOKENS
 * PARSED from a non-empty ledger is not — it means the parser stopped seeing the population, not
 * that the population emptied. Same for the session index. Exit 2, distinct from the staleness
 * exit 1: this is "the instrument is not reading the ledger", not "the ledger moved on".
 *
 * Sibling of the guard in scripts/facts.ts; both mirror scripts/browser-baseline.ts's refusal.
 */
function refuseDegenerateProjection(): void {
  const problems: string[] = [];

  const gapsText = readFileSync(`${ROOT}/docs/known-gaps.md`, "utf8");
  const g = gapCounts();
  if (g.tokens.length === 0 && gapsText.trim().length > 0) {
    problems.push(
      `docs/known-gaps.md is ${gapsText.length} bytes but yielded ZERO @gap markers — ` +
        `the marker parser sees no population at all`,
    );
  }

  // NOT `.length === 0`: recentSessions() never returns an empty string. Its zero-population path
  // returns NO_SESSIONS_SENTINEL, so the empty-string test was unreachable and this half of the
  // guard was dead from the day it was written. The degenerate value has a name; test for the name.
  const sessions = recentSessions(8).trim();
  if (sessions.length === 0 || sessions === NO_SESSIONS_SENTINEL) {
    problems.push(
      `master-list.md's recent-session index yielded ZERO session-wrap anchors ` +
        `(the parser scanned 600 commits and matched none) — the session parser sees no population at all`,
    );
  }

  if (problems.length === 0) return;
  console.error("state: MEASURED ZERO — refusing to record or compare.\n");
  for (const p of problems) console.error(`  ${p}`);
  console.error(
    `\n  A count of zero over a NON-EMPTY ledger is a broken projection, not a fact. Recording it\n` +
      `  would make --check agree with the hollow value forever (the hollow-gate shape).\n` +
      `  Most likely cause: a marker-syntax drift, a truncated ledger, or running outside the repo.`,
  );
  process.exit(2);
}

function runCheck(): number {
  refuseDegenerateProjection();
  refuseUnparsedDeltaEntries();
  refuseStrayAnchors();
  const stale: string[] = [];
  const missing: string[] = [];
  const ok: string[] = [];
  // Read each file once.
  const fileText = new Map<string, string>();
  for (const sec of GEN_SECTIONS) {
    if (!fileText.has(sec.file)) fileText.set(sec.file, readGenFile(sec.file));
    const text = fileText.get(sec.file)!;
    const span = findAnchorSpan(text, sec.name);
    if (!span) {
      missing.push(`@generated:${sec.name} (in ${rel(sec.file)})`);
      continue;
    }
    // S474 r1: the WHOLE file is compared (header + legend + block — the producer owns all of it), so a
    // template change in this script reads as stale (4) until the bot rewrites main.
    if (eolNorm(text) === eolNorm(wholeFresh(sec, text))) ok.push(`@generated:${sec.name} (${rel(sec.file)})`);
    else stale.push(`@generated:${sec.name} (${rel(sec.file)})`);
  }

  const maps = mapsStaleness();
  const failed = stale.length > 0 || missing.length > 0;

  console.log("══════════════════════════════════════════════════════════════════");
  console.log("  bun scripts/state.ts --check  —  @generated currency gate");
  console.log("══════════════════════════════════════════════════════════════════");
  for (const s of ok) console.log(`  PASS  ${s}`);
  for (const s of stale) console.log(`  STALE ${s}  ← run \`bun scripts/state.ts --write\``);
  for (const m of missing) console.log(`  MISSING ${m}`);
  console.log("");
  // Maps-staleness: WARN-only this unit (do NOT gate). See policy note above.
  console.log(`  ${maps.note}  [WARN-only — not gated; project-mapper seam]`);
  console.log(`  ${digestStaleness().note}  [WARN-only — not gated; PA-start freshness guard]`);
  // Heading/marker drift: WARN-only (pre-existing drift + doc hygiene, not currency). See headingMarkerDrift.
  // ⛑ S420 — the probe STATES ITS OWN SCOPE (`N of M`). A bare count reads identically whether it
  // measured the whole population or a quarter of it, which is exactly how this probe's 28% reach went
  // unnoticed. Never print the drift count without the denominator it was taken over.
  const { drift, headings, inspected, noTail, noMarker } = headingMarkerDrift();
  // ⛑ S420 ROUND 2 — the denominator is SPLIT, because one conflated number is the same defect this
  // probe exists to report. `487 of 1010` read as "the corpus only offers 487 comparable pairs" when a
  // third of the shortfall had been the probe's own marker-window cap. Each remainder now names WHY.
  const scope = `${inspected} comparable · ${noTail} no status tail · ${noMarker} tail but no marker · ${headings} headings`;
  if (drift.length === 0) {
    console.log(`  known-gaps heading/marker status: 0 drift — ${scope}  [WARN-only — not gated]`);
  } else {
    console.log(`  known-gaps heading/marker status: ${drift.length} DRIFT (heading ≠ marker) — ${scope}  [WARN-only — not gated]`);
    const SHOWN = 10;
    for (const d of drift.slice(0, SHOWN)) console.log(`      L${d.line} ${d.id}: heading=${d.heading} marker=${d.marker}`);
    if (drift.length > SHOWN) console.log(`      … and ${drift.length - SHOWN} more (this list is truncated; the count above is not)`);
  }
  console.log("");
  // S474 (owner ruling: generated blocks regenerate post-merge — .github/workflows/generated-regen.yml).
  // EXIT CODES, mirroring scripts/facts.ts so every caller can tell STALE from BROKEN:
  //   4 = only stale (the bot regenerates main after merge; PR-side callers WARN on exactly this),
  //   3 = a START/END anchor pair is MISSING (the doc is out of shape — no regen can fix it; FAILS),
  //   2 = degenerate projection (refuseDegenerateProjection), 1 = stray anchor / unparsed delta entry /
  //   an unclassifiable @gap status (throws → bun's uncaught-exception code). Only 4 is non-blocking.
  if (failed) {
    if (missing.length > 0) {
      console.log(`  FAIL — MISSING @generated anchor pair(s): ${missing.join(", ")}  (restore the START/END markers by hand)`);
      if (stale.length) console.log(`  (also stale: ${stale.join(", ")})`);
      console.log("══════════════════════════════════════════════════════════════════");
      return 3;
    }
    console.log(`  STALE — @generated section(s) differ from this tree: ${stale.join(", ")}`);
    console.log("  (exit 4 — main is regenerated after merge by generated-regen.yml; a PR need not commit a regen)");
    console.log("══════════════════════════════════════════════════════════════════");
    return 4;
  }
  console.log("  PASS — all @generated sections current.");
  console.log("══════════════════════════════════════════════════════════════════");
  return 0;
}

function rel(abs: string): string {
  return abs.startsWith(ROOT + "/") ? abs.slice(ROOT.length + 1) : abs;
}

// ── bun test (pre-commit subset) ────────────────────────────────────────────
function testSummary() {
  const dirs = ["compiler/tests/unit", "compiler/tests/integration", "compiler/tests/conformance"];
  const r = sh("bun", ["test", ...dirs]);
  const out = r.stdout + "\n" + r.stderr; // bun prints the summary to stderr
  const grab = (label: string) => {
    const mm = out.match(new RegExp(`^\\s*(\\d+)\\s+${label}\\b`, "m"));
    return mm ? parseInt(mm[1], 10) : null;
  };
  return { pass: grab("pass"), skip: grab("skip"), fail: grab("fail"), exitOk: r.ok };
}

// ── version ─────────────────────────────────────────────────────────────────
function version() {
  return JSON.parse(readFileSync(`${ROOT}/package.json`, "utf8")).version as string;
}

// ── last-N session anchors (session-close commits) ───────────────────────────
function sessionAnchors(n: number) {
  const r = sh("git", ["log", "--abbrev=9", "--pretty=%h %s", "-n", "600"]);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of r.stdout.split("\n")) {
    const subj = l.slice(l.indexOf(" ") + 1);
    if (!isSessionClose(subj)) continue;
    const s = sessionNumOf(subj);
    if (s && seen.has(s)) continue;
    if (s) seen.add(s);
    out.push(l);
    if (out.length >= n) break;
  }
  return out;
}

// ── recent-session index (the generated master-list §0.6 stub — DD3 Fork 1, S173) ──────
// Per-session NARRATIVE is the changelog dated blocks (`docs/changelog.md`) — the ONE narrative
// source of truth (DD3 Fork 1). §0.6's old append-only per-session prose was deleted; this derives
// ONLY the startup-load-bearing forensic index: which wraps are recent, are they pushed (vs
// origin/main), and was a release tag cut. Regenerated by --write; gated by --check.
// A session-close commit uses one of two historical subject forms:
//   `wrap(sNN): …`   (current) OR   `docs(sNN): WRAP — …`   (S150–S167 era).
//
// ⚑ AND EITHER MAY CARRY A CONTRIBUTOR SUFFIX: `wrap(s401-peter):`, `wrap(S372-bryan):`.
// Both patterns below used to demand `)` IMMEDIATELY after the digits, so every
// suffixed wrap was invisible to this index. Measured over the last 600 commits at
// S410: **100 wrap subjects, 21 matched, 79 DROPPED** — 51 peter-suffixed and 28
// bryan-suffixed, i.e. it was never lane-specific, it hit whoever used the suffix.
// `sessionNumOf` had the identical defect and returned `null` for those subjects, so
// the per-session dedup below was dead for them too — the two halves failed together
// and neither could reveal the other.
//
// ⚑ MEASURE THIS WITH CARE IF YOU RE-DERIVE IT. The obvious probe for the dropped
// set, `wrap\(s[0-9]+[^)]`, is WRONG: `[0-9]+` backtracks, so it matches `wrap(s408)`
// by taking `40` and letting `[^)]` eat the `8`. It reports every wrap as dropped.
// The character after the digit run must be excluded as BOTH `)` and a digit.
// FOUR live subject shapes, measured over the last 600 commits on origin/main at S410 —
// not read off the regex, executed against real merge subjects:
//
//   wrap(sNNN): …            paren, plain            21
//   wrap(sNNN<sep>who): …    CONTRIBUTOR-suffixed    79   ← was dropped entirely
//   wrap/sNNN (#PR)          PR-FLOW branch title     3   ← was dropped entirely
//   docs(sNN): WRAP — …      S150–S167 era
//
// ⚑ The suffix SEPARATOR is not just `-`. Real subjects use `-`, `.`, a space and `·`
// (`wrap(S313.bryan)`, `wrap(S312 peter)`, `wrap(S310·peter)`), which is why this
// accepts any non-`)` run rather than an enumerated separator set. An earlier S410
// attempt allowed only `-` and still dropped 19 of the 79.
//
// ⚑ The SLASH form is not a collaborator convention that could be deprecated — it is
// what the project's own wrap procedure GENERATES: the overlay commits onto a
// `wrap/sNNN` branch and `gh pr create --fill` titles the PR from the branch, so the
// squash subject carries no parenthesis at all. A widening that handles only the paren
// family still drops every PR-flow wrap (S404 amendment says exactly this).
const WRAP_PAREN = /\bwrap\(s(\d+)[^)]*\)/i;
const WRAP_SLASH = /\bwrap\/s(\d+)\b/i;
// ⚑ The era form's `wrap` must not be a PREFIX of a longer token. `maps(S391): wrap-6c
// refresh …` satisfied the old `/\(s\d+\):\s*wrap\b/` — `\b` matches before the `-` —
// so a routine maps commit was admitted as a session anchor and EVICTED a real wrap
// from the index (S391, observed in the generated diff). The false-POSITIVE half is
// the reason this index reported a set that was neither a subset nor a superset of
// the real one.
// ⚑ S411 — `(?![-\w])` WAS NOT ENOUGH, and the survivor is a SPACE. It blocks the
// `maps(S391): wrap-6c refresh` shape that motivated it, but `maps(S372): wrap 6c
// refresh at 8b2e4053 (#707)` puts a SPACE between `wrap` and `6c`, which the negative
// lookahead permits — so that routine maps commit was admitted as session s372's anchor,
// and since the dedup below is first-seen-wins over a newest-first log it EVICTED the
// real `wrap(S372-bryan) … (#706)` sitting one commit older. Latent only because the
// window is 8 entries deep and s372 is out of range.
//
// MEASURED over the last 800 origin/main subjects before changing anything: EVERY
// genuine era-form close is `…): wrap — …` (em dash, 15 of them, all `continuity(SNNN-
// who):`). The only non-wrap hits are `wrap-6c` ×2 and `wrap 6c` ×1. So the
// discriminator is not "what character touches `wrap`" but "is `wrap` the whole verb" —
// require a dash-after-space, a colon, or end-of-subject. `wrap-6c` fails it (no space
// before the dash) and `wrap 6c` fails it (`6` is not a dash), while every real close
// passes.
// ⚑ The dash class is [—–-] and the WHITESPACE before it is what carries the rule, not
// the dash character. Keying on the em dash alone (all 15 real era closes use one) was
// over-narrow and `state-session-close-suffix.test.js` caught it on `docs(s160): WRAP -
// the era form`. Requiring `\s+` first is what still rejects `wrap-6c`, and requiring a
// DASH is what rejects `wrap 6c` — the two halves reject the two false positives.
const WRAP_ERA = /\(s(\d+)[^)]*\):\s*wrap(?=\s+[—–-]|\s*:|\s*$)/i;

export function isSessionClose(subj: string): boolean {
  return WRAP_PAREN.test(subj) || WRAP_SLASH.test(subj) || WRAP_ERA.test(subj);
}
export function sessionNumOf(subj: string): string | null {
  const m = WRAP_PAREN.exec(subj) ?? WRAP_SLASH.exec(subj) ?? WRAP_ERA.exec(subj);
  return m ? m[1] : null;
}
/**
 * What `recentSessions()` yields when the git log surfaces NO session-wrap commits at all.
 *
 * Named rather than inlined because `refuseDegenerateProjection()` compares against it, and a
 * literal duplicated across a producer and its guard is exactly how that guard went dead the first
 * time: the guard was written as `sessions.trim().length === 0`, but this function has only two
 * returns and BOTH are non-empty — so the condition could never be true. Zero sessions took the
 * sentinel path, `--write` recorded the sentinel over the forensic index, and `--check` then
 * agreed with it at exit 0 forever. One constant, two references, no drift.
 */
const NO_SESSIONS_SENTINEL = "_(no session-wrap commits found)_";

// S469 (s469-spec-small round 3): the walk pages through the WHOLE log until `n` anchors are found.
// It used to read a fixed `git log -n 600` window, so the section's population depended on how many
// commits sat above the last wraps on the current branch: main itself yielded 6 entries, not 8, and
// `--check` failed there while a branch with a different commit count wrote a different section.
const RECENT_SESSIONS_PAGE = 2000;
function recentSessions(n: number): string {
  const seen = new Set<string>();
  const picked: { sha: string; subj: string }[] = [];
  for (let skip = 0; picked.length < n; skip += RECENT_SESSIONS_PAGE) {
    const r = sh("git", ["log", "--abbrev=9", "--pretty=%h %s", "-n", String(RECENT_SESSIONS_PAGE), "--skip", String(skip)]);
    const page = r.stdout.split("\n").filter((l) => l.length > 0);
    for (const line of page) {
      const sp = line.indexOf(" ");
      const sha = sp >= 0 ? line.slice(0, sp) : line;
      const subj = sp >= 0 ? line.slice(sp + 1) : "";
      if (!isSessionClose(subj)) continue;
      const sess = sessionNumOf(subj);
      if (sess && seen.has(sess)) continue; // one anchor per session (newest close commit)
      if (sess) seen.add(sess);
      picked.push({ sha, subj });
      if (picked.length >= n) break;
    }
    if (page.length < RECENT_SESSIONS_PAGE) break; // the log is exhausted
  }
  if (picked.length === 0) return NO_SESSIONS_SENTINEL;
  const lines: string[] = [];
  for (const { sha, subj } of picked) {
    const pushed = sh("git", ["merge-base", "--is-ancestor", sha, "origin/main"]).ok
      ? "pushed"
      : "LOCAL-ONLY";
    const tags = sh("git", ["tag", "--points-at", sha]).stdout
      .split("\n").map((t) => t.trim()).filter(Boolean);
    const tagNote = tags.length ? ` · tag \`${tags.join(", ")}\`` : "";
    lines.push(`- \`${sha}\` — ${subj} — **${pushed}**${tagNote}`);
  }
  return lines.join("\n");
}

// ── inventory ─────────────────────────────────────────────────────────────────
function findCount(dir: string, pattern: string): number {
  const r = sh("find", [dir, "-name", pattern]);
  return r.stdout.split("\n").filter((l) => l.trim().length > 0).length;
}
function inventory() {
  const testFiles = findCount("compiler/tests", "*.test.*");
  const samples = findCount("samples", "*.scrml");
  const examples = findCount("examples", "*.scrml");
  const specLines = readFileSync(`${ROOT}/compiler/SPEC.md`, "utf8").split("\n").length;
  return { testFiles, samples, examples, specLines };
}

// ── maps staleness ────────────────────────────────────────────────────────────
function mapsStaleness() {
  const mapText = readFileSync(`${ROOT}/.claude/maps/primary.map.md`, "utf8");
  const line3 = mapText.split("\n")[2] ?? "";
  const wm = line3.match(/commit:\s*([0-9a-f]+)/i);
  const watermark = wm ? wm[1] : null;
  const head = sh("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  if (!watermark) return { watermark: null, head, note: "maps: watermark not parseable" };
  if (watermark === head) return { watermark, head, note: "maps: current" };
  // g-maps-staleness-probe-has-no-ancestry-check — `rev-list --count A..HEAD` counts
  // commits reachable from HEAD but NOT from A; if the watermark A is not an ancestor of
  // HEAD (maps watermarked on a since-rebased/diverged commit), that number is meaningless
  // (typically inflated). Guard with `merge-base --is-ancestor` and report divergence
  // instead of a bogus "behind" count.
  const isAnc = sh("git", ["merge-base", "--is-ancestor", watermark, "HEAD"]);
  if (!isAnc.ok) {
    return { watermark, head, note: `maps: watermark ${watermark} is NOT an ancestor of HEAD ${head} (diverged/rebased) — behind-count unavailable` };
  }
  // count commits between watermark and HEAD (how far behind the maps are)
  const rng = sh("git", ["rev-list", "--count", `${watermark}..HEAD`]);
  const behind = rng.ok ? rng.stdout.trim() : "?";
  return { watermark, head, note: `maps: ${behind} commits behind HEAD (watermark ${watermark}, HEAD ${head})` };
}

// ── delta-log projection (the volatile PA-state stream) ─────────────────────────
// Parse handOffs/delta-log.md: the LATEST `## Session` section's `[N] kind · body` entries.
// Returns recent rulings + recent activity + the last seq. Pure file-read projection (no test run).
//
// KEEP IN LOCKSTEP WITH scripts/delta-lint.ts (S365). The gate and this projection MUST measure the
// same population: the gate is what certifies that no entry is silently dropped from what this
// function feeds. When they diverged — the convention drifted to `[NNNN] <emoji> <kind> · body` and
// neither regex accepted it — FOUR live entries ([561] [562] [565] [727]) vanished from BOTH the
// duplicate check and the digest, while the gate printed PASS at exit 0.
//
// The optional marker is captured and DISCARDED here on purpose: `kind` drives the rulings and
// activity filters below (`kind.includes("rule")`, `/disp|land|find|state/`), so folding an emoji
// into it would leave those four entries parsed-but-mis-bucketed — a quieter version of the same
// drop. See scripts/delta-lint.ts for why the widen is deliberately narrow.
const DELTA_ENTRY = /^\[(?<seq>\d+)\]\s+(?:(?<marker>[^\w\s]\S*)\s+)?(?<kind>\S+)\s+·\s+(?<body>.*)$/;
const DELTA_BRACKETED = /^\[\d+\]/;

/**
 * The delta-log parser, PURE and EXPORTED (S365) — same reason parseGapMarkers is: "a gate that
 * cannot be exercised from a test is the pa-base §8 unproven gate; making the parser importable is
 * what lets its silent-drop guard be pinned" (S307, twelve lines up the file). This parser had the
 * silent drop, so it gets the same treatment.
 */
export function parseDeltaLog(text: string) {
  // Line-indexed scoping (was: split on /^## Session /m). Same scope — the LAST session section —
  // but it yields real FILE line numbers, which the unparsed-line diagnostic below needs in order to
  // name an offending line the operator can go and look at.
  // ⚑ Split on /\r?\n/, not "\n": on a CRLF checkout (every Windows clone) a plain "\n" split leaves a
  // trailing \r on each line, and DELTA_ENTRY's `$` anchor then fails against it — 0 of N entries match,
  // --check refuses with PARTIAL PARSE at EVERY session close for a bogus reason (S378). LF-identical.
  const all = text.split(/\r?\n/);
  const lastHeader = all.reduce((acc, ln, i) => (/^## Session /.test(ln) ? i : acc), -1);
  const sessHeader =
    "S" + (lastHeader >= 0 ? all[lastHeader].replace(/^## Session /, "") : (all[0] ?? "")).trim();
  const scopeStart = lastHeader + 1;

  const entries: { seq: number; kind: string; body: string }[] = [];
  const unparsed: number[] = [];                   // bracketed but unmatched — FILE line numbers (1-based)
  let bracketed = 0;
  for (let i = scopeStart; i < all.length; i++) {
    if (!DELTA_BRACKETED.test(all[i])) continue;
    bracketed++;
    const m = all[i].match(DELTA_ENTRY);
    if (!m) { unparsed.push(i + 1); continue; }
    entries.push({ seq: parseInt(m.groups!.seq, 10), kind: m.groups!.kind, body: m.groups!.body });
  }
  const lastSeq = entries.length ? entries[entries.length - 1].seq : null;
  const rulings = entries.filter((e) => e.kind.includes("rule")).slice(-5);
  const activity = entries.filter((e) => /disp|land|find|state/.test(e.kind)).slice(-6);
  // `entries` is returned alongside the two filtered slices so the parse itself is assertable —
  // rulings/activity are `.slice(-5)`/`.slice(-6)` views, and pinning a parser only through
  // truncated views is how a capture regression hides. No caller is obliged to read it.
  return { sessHeader, lastSeq, entries, rulings, activity, total: entries.length, bracketed, unparsed, scopeStart };
}

function deltaLog() {
  let text = "";
  try { text = readFileSync(`${ROOT}/handOffs/delta-log.md`, "utf8"); } catch { return null; }
  return parseDeltaLog(text);
}

/**
 * REFUSE A PARTIALLY-PARSED DELTA-LOG (S365) — sibling of refuseDegenerateProjection().
 *
 * refuseDegenerateProjection() catches a population that reads ZERO. This catches one that reads
 * SOME, which is both likelier and quieter: partial blindness READS HEALTHIER the more entries
 * still parse, so the digest simply shows fewer rulings and nobody notices. That is not a
 * hypothetical — it was the live state of `handOffs/delta-log.md` while `scripts/delta-lint.ts`,
 * the gate built to prevent exactly this, reported clean.
 *
 * The invariant is the gate's: every line in the live scope opening with `[NNNN]` is either PARSED
 * or REPORTED. Exit 2 — "the instrument is not reading the ledger", not "the ledger moved on".
 */
function refuseUnparsedDeltaEntries(): void {
  const dl = deltaLog();
  if (!dl || dl.unparsed.length === 0) return;

  console.error("state: PARTIAL PARSE — refusing to project a delta-log it can only half see.\n");
  console.error(
    `  handOffs/delta-log.md: ${dl.bracketed} line(s) in the live scope (from line ${dl.scopeStart + 1}) ` +
      `start with [NNNN],\n  but only ${dl.total} matched the entry shape. ` +
      `${dl.unparsed.length} line(s) are being dropped from the digest:`,
  );
  for (const ln of dl.unparsed) console.error(`    line ${ln}`);
  console.error(
    `\n  Those entries are absent from the rulings/activity projection and from \`delta-seq\`.\n` +
      `  scripts/delta-lint.ts parses the SAME shape and refuses on the same condition — repair the\n` +
      `  offending lines, or widen DELTA_ENTRY here AND the gate's ENTRY together. They must stay in\n` +
      `  lockstep or the gate certifies a population the digest never sees.`,
  );
  process.exit(2);
}

function fmtEntry(e: { seq: number; kind: string; body: string }): string {
  // The pointer is the LAST `→` ("what · → pointer"); bodies may contain mid-text arrows
  // (e.g. "baton → deputy") so split on lastIndexOf, then truncate the narrative.
  const arrow = e.body.lastIndexOf("→");
  let what = (arrow >= 0 ? e.body.slice(0, arrow) : e.body).trim().replace(/[·\s]+$/, "");
  const ptr = arrow >= 0 ? e.body.slice(arrow + 1).trim() : "";
  if (what.length > 160) what = what.slice(0, 160).trim() + "…";
  return `\`[${e.seq}]\` ${e.kind} · ${what}${ptr ? ` → ${ptr}` : ""}`;
}

// ── digest (Function 1 — the verified session-start projection) ─────────────────
// The deputy regenerates handOffs/digest.md per maintenance tick. The PA reads it FIRST at
// session-start: if `head=` == actual HEAD, TRUST the volatile board/rulings/activity and skip
// re-deriving them; if behind, DISTRUST + fall back to the authoritative reads. The expert reads
// (PRIMER/SPEC-INDEX/Rules) are NEVER digested (that would be the corpus-ouroboros). Pure projection
// — no test run (keeps the per-tick regen cheap); no wall-clock (git-SHA anchored, deterministic).
function digest(): string {
  const head = sh("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  const g = gapCounts();
  const highIds = g.tokens.filter((t) => t.sev === "HIGH" && t.status === "open").map((t) => t.id);
  const carriedHighIds = g.tokens.filter((t) => t.sev === "HIGH" && GAP_STATUS_CARRIED.has(t.status)).map((t) => t.id);
  const maps = mapsStaleness();
  const dl = deltaLog();
  const anchors = sessionAnchors(3);
  const seq = dl?.lastSeq ?? "?";

  const L: string[] = [];
  L.push(`<!-- @digest head=${head} delta-seq=${seq} -->`);
  L.push(`# scrml — session-start digest (@generated — do NOT hand-edit)`);
  L.push("");
  L.push(`> ⚠ **FRESHNESS GUARD (PA — read this first).** This digest is a mechanical projection reflecting`);
  L.push(`> **HEAD \`${head}\`** + delta-log **[${seq}]**. To check freshness, run \`bun scripts/state.ts\` and read`);
  L.push(`> its \`digest:\` line — it is SOURCE-based (the digest is current unless a commit since stamp \`${head}\``);
  L.push(`> touched a source it projects from — known-gaps · delta-log · maps · version; the digest's own`);
  L.push(`> commit does NOT stale it). **If it reports STALE, DISTRUST this digest** and fall back to the`);
  L.push(`> authoritative reads (master-list §0 + hand-off.md + delta-log tail). Every line below is`);
  L.push(`> \`asserted\` (a projection), never \`verified\`. **A drifted digest is worse than reading cold.**`);
  L.push(`>`);
  L.push(`> Generated by \`bun scripts/state.ts --digest\` (the deputy regenerates it per maintenance tick).`);
  L.push(`> It thins the VOLATILE re-derivation only (board · rulings · activity); the expert reads`);
  L.push(`> (PRIMER · SPEC-INDEX · pa.md Rules) are UNAFFECTED — always cold.`);
  L.push("");
  L.push(`## Board — from \`@gap\` tokens @ \`${head}\``);
  L.push(`- **HIGH ${g.high}** · MED ${g.med} · LOW ${g.low} · Nominal ${g.nominal}`);
  L.push(`- Named open HIGHs: ${highIds.length ? highIds.map((i) => `\`${i}\``).join(", ") : "_none_"}`);
  L.push(
    `- **Carried** (owed by the bootstrap; xfail on impl#1 in conformance): HIGH ${g.carried.high} · ` +
      `MED ${g.carried.med} · LOW ${g.carried.low} · Nominal ${g.carried.nominal}`,
  );
  L.push(`- Named carried HIGHs: ${carriedHighIds.length ? carriedHighIds.map((i) => `\`${i}\``).join(", ") : "_none_"}`);
  L.push("");
  if (dl) {
    L.push(`## Recent rulings — last ${dl.rulings.length} \`rule\` (delta-log ${dl.sessHeader})`);
    if (dl.rulings.length === 0) L.push("- _(none in the latest session)_");
    for (const e of dl.rulings) L.push(`- ${fmtEntry(e)}`);
    L.push("");
    L.push(`## Recent activity — last ${dl.activity.length} \`disp\`/\`land\`/\`find\`/\`state\``);
    for (const e of dl.activity) L.push(`- ${fmtEntry(e)}`);
    L.push("");
  } else {
    L.push(`## Delta-log`);
    L.push(`- _(delta-log not found — read hand-off.md for session state)_`);
    L.push("");
  }
  L.push(`## State`);
  L.push(`- Version: ${version()} · ${maps.note}`);
  L.push(`- Recent wraps:${anchors.length ? "" : " _none_"}`);
  for (const a of anchors) L.push(`  - ${a}`);
  L.push("");
  L.push(`## NOT in the digest (read source for these)`);
  L.push(`- Open questions awaiting you → \`hand-off.md\` §"OPEN THREADS / Open questions"`);
  L.push(`- Full in-flight + reasoning detail → the delta-log tail + \`hand-off.md\``);
  L.push(`- Language/spec expertise → PRIMER · SPEC-INDEX · pa.md (always cold; never digested)`);
  return L.join("\n");
}

function runDigest(): number {
  // S365: the digest IS the delta-log's consumer of record — the PA reads it at session-start and
  // trusts it when the head stamp matches. Writing a digest whose rulings/activity silently omit
  // entries is the hollow-projection shape, so the same refusal that guards --write and --check
  // guards the digest write too. (Only the delta-log guard: whether the digest should also carry
  // refuseDegenerateProjection()'s known-gaps/session-anchor checks is a separate, pre-existing
  // question and is NOT settled here.)
  refuseUnparsedDeltaEntries();
  const out = digest();
  const path = `${ROOT}/handOffs/digest.md`;
  writeFileSync(path, out + "\n");
  const head = sh("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  console.log(`--digest: wrote ${rel(path)} (head ${head}, delta-seq ${deltaLog()?.lastSeq ?? "?"}).`);
  return 0;
}

// Digest freshness (WARN-only in --check + the no-arg report; NOT gated — the PA-start guard consumes it).
// SOURCE-based, not strict head==HEAD: the digest's OWN commit always advances HEAD past its `head=`
// stamp, so strict equality would mark it always-stale-by-one (Function 1 would never fire). The digest
// is FRESH iff no commit since the stamp touched a source it PROJECTS FROM; commits that only touch
// digest.md (or other deputy-derived files) don't stale it.
const DIGEST_SOURCES = ["docs/known-gaps.md", "handOffs/delta-log.md", ".claude/maps/primary.map.md", "package.json"];
function digestStaleness() {
  let text = "";
  try { text = readFileSync(`${ROOT}/handOffs/digest.md`, "utf8"); } catch { return { fresh: false, note: "digest: not generated yet → PA falls back to authoritative reads" }; }
  const m = text.match(/<!--\s*@digest\s+head=([0-9a-f]+)\s+delta-seq=(\S+?)\s*-->/i);
  const head = sh("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  if (!m) return { fresh: false, note: "digest: header not parseable → PA falls back" };
  const stamp = m[1];
  if (stamp === head) return { fresh: true, note: `digest: current (head ${stamp}, delta-seq ${m[2]})` };
  const diff = sh("git", ["diff", "--name-only", `${stamp}..HEAD`, "--", ...DIGEST_SOURCES]);
  const changed = diff.stdout.split("\n").map((s) => s.trim()).filter(Boolean);
  if (diff.ok && changed.length === 0) {
    return { fresh: true, note: `digest: current (stamp ${stamp}; only derived commits since → sources unchanged @ HEAD ${head})` };
  }
  const why = changed.length ? changed.map((c) => c.replace(/^.*\//, "")).join(", ") : "history diverged from stamp";
  return { fresh: false, note: `digest: STALE — sources changed since stamp ${stamp} (${why}) → PA distrusts + falls back` };
}

// ── render ──────────────────────────────────────────────────────────────────
function main() {
  const head = sh("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  const g = gapCounts();
  const inv = inventory();
  const maps = mapsStaleness();
  const anchors = sessionAnchors(8);

  const L: string[] = [];
  L.push("══════════════════════════════════════════════════════════════════");
  L.push(`  scrml — state at HEAD ${head}   (bun scripts/state.ts)`);
  L.push("══════════════════════════════════════════════════════════════════");
  L.push("");
  L.push(`Version: ${version()}`);
  L.push("");
  L.push("Open-gap inventory (derived from docs/known-gaps.md @gap tokens):");
  L.push(`  HIGH    open : ${g.high}`);
  L.push(`  MED     open : ${g.med}`);
  L.push(`  LOW     open : ${g.low}`);
  L.push(`  Nominal      : ${g.nominal}   (spec-ahead-of-impl)`);
  L.push("");
  L.push("Carried-gap inventory (status=carried — owed by the bootstrap, xfail on impl#1 in conformance):");
  L.push(`  HIGH carried : ${g.carried.high}`);
  L.push(`  MED  carried : ${g.carried.med}`);
  L.push(`  LOW  carried : ${g.carried.low}`);
  L.push(`  Nominal carr.: ${g.carried.nominal}`);
  L.push(`  (${g.tokens.length} @gap tokens total; closed excluded; carried is NOT in the open headline count)`);
  L.push("");

  L.push("Tests — pre-commit subset (unit + integration + conformance; NOT the browser suite):");
  const t = testSummary();
  if (t.pass === null && t.fail === null) {
    L.push("  (could not parse bun test summary — run `bun test` manually)");
  } else {
    L.push(`  pass : ${t.pass ?? "?"}    skip : ${t.skip ?? "?"}    fail : ${t.fail ?? "?"}`);
    if (t.fail && t.fail > 0) L.push("  ⚠ FAILURES present");
  }
  L.push("");

  L.push("Inventory (ground-truth scans):");
  L.push(`  test files (compiler/tests/*.test.*) : ${inv.testFiles}`);
  L.push(`  samples (samples/**/*.scrml)         : ${inv.samples}`);
  L.push(`  examples (examples/**/*.scrml)       : ${inv.examples}`);
  L.push(`  SPEC.md lines                        : ${inv.specLines}`);
  L.push("");

  L.push(`Maps: ${maps.note}`);
  L.push(`Digest: ${digestStaleness().note}`);
  L.push("");

  L.push(`Last ${anchors.length} session anchors (wrap(s…) commits):`);
  for (const a of anchors) L.push(`  ${a}`);
  L.push("");
  L.push("══════════════════════════════════════════════════════════════════");

  console.log(L.join("\n"));
}

// ── dispatch ──────────────────────────────────────────────────────────────────
// S307 — gated on `import.meta.main` so this module can be IMPORTED without
// running the CLI. Before the guard, importing it (to test `parseGapMarkers`)
// executed `main()` and its git subprocesses at import time. A gate that cannot
// be exercised from a test is the pa-base §8 "unproven gate"; making the parser
// importable is what lets its silent-drop guard be pinned.
if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (argv.includes("--write")) {
    process.exit(runWrite());
  } else if (argv.includes("--check")) {
    process.exit(runCheck());
  } else if (argv.includes("--digest")) {
    process.exit(runDigest());
  } else {
    main();
  }
}
