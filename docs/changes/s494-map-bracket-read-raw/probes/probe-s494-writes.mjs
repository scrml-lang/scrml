// Run from the REPO ROOT: `bun docs/changes/s494-map-bracket-read-raw/probes/probe-s494-writes.mjs`
// S494 probe B — the WRITE-TARGET hazard shapes. Must compile exactly as on base.
import { compileScrml } from "../../../../compiler/src/api.js";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const TMP = mkdtempSync(join(tmpdir(), "s494-writes-"));

const cases = [];
function C(name, src) { cases.push({ name, src }); }

// A map cell is declared in every case, so the new lowering's registry is NON-EMPTY
// (an empty registry would make the probe vacuous).
const MAPCELL = `        <bans>: [string: string] = ["u1": "spam"]\n        <hit>: bool = false\n`;
function prog(logic, markup) { return `<div>\n\${\n${MAPCELL}${logic}\n}\n${markup}\n</div>\n`; }

// 1. array-destructuring swap of two bracket TARGETS, in a handler body (text path).
C("swap-array-destructure", prog("", `<button onclick=\${() => { const xs = [1, 2]
            [xs[0], xs[1]] = [xs[1], xs[0]]
            @hit = xs[0] == 2 }}>x</button>`));
// 2. a PARENTHESIZED bracket target.
C("paren-bracket-target", prog("", `<button onclick=\${() => { const o = { a: 1 }
            (o["a"]) = 3
            @hit = o["a"] == 3 }}>x</button>`));
// 3. a bracket target as the for-of binding.
C("for-of-bracket-target", prog("", `<button onclick=\${() => { const o = { a: 0 }
            for (o["a"] of [1, 2, 3]) { @hit = true } }}>x</button>`));
// 4. §59.7 — a map-cell bracket WRITE must stay E-MAP-BRACKET-WRITE.
C("map-bracket-write", prog("", `<button onclick={ @bans["u2"] = "x" }>x</button>`));
// 4b. the same write inside a `when` body (the text path's own statement splitter).
C("map-bracket-write-when", prog(`when @hit changes { @bans["u2"] = "x" }`, `<p>x</p>`));
// 5. a bracket write to a non-map cell on an ARRAY (must keep working).
C("array-index-write", prog(`        <rows>: int[] = [1, 2, 3]`,
  `<button onclick=\${() => { @rows[0] = 9 }}>x</button>`));
// 6. a compound assignment to a bracket target.
C("compound-bracket-target", prog("", `<button onclick=\${() => { const o = { a: 1 }
            o["a"] += 2
            @hit = o["a"] == 3 }}>x</button>`));
// 7. delete of a bracket target.
C("delete-bracket-target", prog("", `<button onclick=\${() => { const o = { a: 1 }
            delete o["a"]
            @hit = true }}>x</button>`));
// 8. a map READ used as the KEY of a write target (the read must still lower).
C("map-read-as-write-key", prog(`        <idx>: [string: string] = ["k": "a"]`,
  `<button onclick=\${() => { const o = { a: 1 }
            o[@idx["k"]] = 7
            @hit = true }}>x</button>`));

let i = 0;
const rows = [];
for (const c of cases) {
  i++;
  const dir = join(TMP, "c" + i);
  mkdirSync(dir, { recursive: true });
  const f = join(dir, "app.scrml");
  writeFileSync(f, c.src, "utf8");
  const out = join(dir, "out");
  let r = null, crash = null;
  try { r = compileScrml({ inputFiles: [f], outputDir: out, write: true, log: () => {} }); }
  catch (e) { crash = String((e && e.message) || e); }
  const errs = (r && r.errors ? r.errors : []).filter((e) => e.severity == null || e.severity === "error");
  const codes = errs.map((e) => e.code || String(e.message).slice(0, 40)).sort().join(",");
  let js = "";
  try { for (const fn of readdirSync(out)) if (fn.endsWith(".js") && !fn.startsWith("scrml-runtime")) js += readFileSync(join(out, fn), "utf8"); } catch { /* no output */ }
  // Only the handler/when bodies matter; strip the boilerplate for a stable digest.
  const interesting = js.split("\n").filter((l) => /xs\[|o\[|\["a"\]|_scrml_map_get|_scrml_map_set|rows|bans|idx/.test(l)).join("\n");
  rows.push({ name: c.name, crash, codes, digest: interesting });
}
console.log(JSON.stringify(rows, null, 1));
