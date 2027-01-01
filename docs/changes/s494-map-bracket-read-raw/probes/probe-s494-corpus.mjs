// Run from the REPO ROOT (it shells out to `git ls-files` and compiles relative paths).
// S494 probe C — compile the tracked .scrml corpus and record, per file, whether it
// was ACCEPTED (no error-severity diagnostic) or REFUSED (and with which codes).
// Run on base and on head; diff the two JSON files for newly-refused / newly-accepted.
//
//   bun probe-s494-corpus.mjs <out.json>
import { compileScrml } from "../../../../compiler/src/api.js";
import { mkdtempSync, writeFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { tmpdir } from "os";
import { execFileSync } from "child_process";

const outPath = process.argv[2];
if (!outPath) { console.error("usage: bun probe-s494-corpus.mjs <out.json>"); process.exit(2); }

const tracked = execFileSync("git", ["ls-files", "*.scrml"], { encoding: "utf8" })
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean)
  // compiler/self-host-v2 is impl#2 (not compiled by impl#1's codegen in this probe)
  .filter((p) => !p.startsWith("compiler/self-host-v2/"));

const TMP = mkdtempSync(join(tmpdir(), "s494-corpus-"));
const results = {};
let i = 0;
for (const rel of tracked) {
  i++;
  const outDir = join(TMP, "o" + i);
  mkdirSync(outDir, { recursive: true });
  let codes = [];
  let crash = null;
  try {
    const r = compileScrml({ inputFiles: [rel], outputDir: outDir, write: true, log: () => {} });
    codes = (r.errors || [])
      .filter((e) => e.severity == null || e.severity === "error")
      .map((e) => e.code || String(e.message).slice(0, 48))
      .sort();
  } catch (e) {
    crash = String((e && e.message) || e).slice(0, 160);
  }
  results[rel] = { verdict: crash ? "CRASH" : codes.length > 0 ? "REFUSED" : "ACCEPTED", codes: [...new Set(codes)], crash };
  if (i % 100 === 0) process.stderr.write(`  …${i}/${tracked.length}\n`);
}
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(results, null, 1), "utf8");
const n = (v) => Object.values(results).filter((r) => r.verdict === v).length;
console.log(`files=${tracked.length} accepted=${n("ACCEPTED")} refused=${n("REFUSED")} crash=${n("CRASH")}`);
console.log("wrote", outPath);
