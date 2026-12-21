#!/usr/bin/env bun
/**
 * s490-boot-measure — which blockers, built in which order, move the most UNSUPPORTED cases?
 *
 * Input: the per-case JSON of `bun scripts/bootstrap-conformance.ts --json <path>`.
 * A case's BLOCKER SET is its refused features (scripts/bootstrap-conformance.ts `unsupportedFeatures`)
 * plus `code:<C>` for every unexpected Error code it also emitted (`coBlockingErrors`). A case is
 * UNBLOCKED once every blocker in its set is removed. (It may still FAIL after that: a refusal hides
 * what the front end would have said past it, and a printer refusal is only reached once the front end
 * is clean — an upper bound, not a promise.)
 *
 * Prints, deterministically:
 *   1. a greedy order — at each step the blocker whose removal unblocks the most cases now (ties: the
 *      one in the most remaining cases, then by name), with the running total;
 *   2. the clusters — the most common whole blocker sets.
 *
 * usage: bun docs/changes/s490-boot-measure/unblock.ts <conformance.json> [steps=25] [--not-twinned]
 */
import { readFileSync } from "node:fs";
import { coBlockingErrors, codeUnitCmp, notTwinnedKeys, unsupportedFeatures, type CaseVerdict } from "../../../scripts/bootstrap-conformance.ts";

const path = process.argv[2];
if (!path) {
  console.error("usage: bun docs/changes/s490-boot-measure/unblock.ts <conformance.json> [steps]");
  process.exit(2);
}
const steps = Number(process.argv.slice(3).find((a) => /^\d+$/.test(a)) ?? 25);
// `--not-twinned`: the same over NOT-TWINNED, a case's set being its blocker reasons (notTwinnedKeys)
const nt = process.argv.includes("--not-twinned");
const r = JSON.parse(readFileSync(path, "utf8")) as { verdicts: CaseVerdict[] };
const cases = nt
  ? r.verdicts.filter((v) => v.bucket === "NOT-TWINNED").map((v) => ({ relDir: v.relDir, set: new Set(notTwinnedKeys(v)) }))
  : r.verdicts
    .filter((v) => v.bucket === "UNSUPPORTED")
    .map((v) => ({ relDir: v.relDir, set: new Set([...unsupportedFeatures(v), ...coBlockingErrors(v).map((c) => `code:${c}`)]) }));

console.log(`${nt ? "NOT-TWINNED" : "UNSUPPORTED"} cases: ${cases.length}`);
console.log("");
console.log("## Greedy unblock order (blocker · unblocked by this step · running total · cases it appears in)");
const removed = new Set<string>();
let total = 0;
for (let i = 0; i < steps; i++) {
  const left = cases.filter((c) => [...c.set].some((b) => !removed.has(b)));
  if (left.length === 0) break;
  const gain = new Map<string, number>();
  const occ = new Map<string, number>();
  for (const c of left) {
    const rest = [...c.set].filter((b) => !removed.has(b));
    for (const b of rest) occ.set(b, (occ.get(b) ?? 0) + 1);
    if (rest.length === 1) gain.set(rest[0], (gain.get(rest[0]) ?? 0) + 1);
  }
  const best = [...occ.keys()].sort((a, b) => (gain.get(b) ?? 0) - (gain.get(a) ?? 0) || occ.get(b)! - occ.get(a)! || codeUnitCmp(a, b))[0];
  removed.add(best);
  total += gain.get(best) ?? 0;
  console.log(`${String(i + 1).padStart(2)}. ${best} · +${gain.get(best) ?? 0} · ${total} · in ${occ.get(best)}`);
}
console.log("");
console.log("## Most common whole blocker sets (cases · set)");
const sets = new Map<string, number>();
for (const c of cases) {
  const k = [...c.set].sort(codeUnitCmp).join(" + ");
  sets.set(k, (sets.get(k) ?? 0) + 1);
}
for (const [k, n] of [...sets].sort((a, b) => b[1] - a[1] || codeUnitCmp(a[0], b[0])).slice(0, 25)) console.log(`- ${n} · ${k}`);
