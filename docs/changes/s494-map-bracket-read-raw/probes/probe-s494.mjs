// Run from the REPO ROOT: `bun docs/changes/s494-map-bracket-read-raw/probes/probe-s494.mjs [filter]`
// S494 probe — map bracket-read lowering, per position / per shape.
// Usage: bun probe-s494.mjs [filterSubstring]
import { compileScrml } from "../../../../compiler/src/api.js";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const TMP = mkdtempSync(join(tmpdir(), "s494-probe-"));

const PREAMBLE = `
        <bans>: [string: string] = ["u1": "spam"]
        <hit>: bool = false
        <n>: int = 0
`;

// Each case: { name, src } where src is a full .scrml file text.
function prog(logic, markup) {
  return `<div>\n\${\n${PREAMBLE}${logic}\n}\n${markup}\n</div>\n`;
}

const cases = [];
function C(name, logic, markup) { cases.push({ name, src: prog(logic, markup) }); }

// NOTE: a map key literal inside a double-quoted attribute needs single quotes
// for the ATTRIBUTE, so attribute cases use `if='@bans["u1"] is not'`.
// ---- positions, single read -------------------------------------------
C("attr-if", `        <k>: string = "u1"`, `<p if="@bans[@k] is not">no</p>`);
C("attr-show", `        <k>: string = "u1"`, `<p show=(@bans[@k] is not)>no</p>`);
C("attr-show-q", `        <k>: string = "u1"`, `<p show="@bans[@k] is not">no</p>`);
C("attr-if-has", "", `<p if=(@bans.has("u1"))>no</p>`);
C("each-row-text-nested", `        <rows>: string[] = ["u1"]\n        <deep>: [string: [string: string]] = ["a": ["b": "c"]]`,
  `<each in=@rows as item>\n    <p>\${@deep["a"]["b"] is not}</p>\n  </each>`);
C("attr-class", `        <k>: string = "u1"`, `<p class:flag=(@bans[@k] is not)>no</p>`);
C("attr-if-two", `        <k>: string = "u1"`, `<p if=(@bans[@k] is not || @bans[@k] == "x")>no</p>`);
C("handler-arrow", "", `<button onclick=\${() => { @hit = @bans["u1"] is not }}>x</button>`);
C("handler-block", "", `<button onclick={ @hit = @bans["u1"] is not }>x</button>`);
C("markup-text", "", `<p>\${@bans["u1"] is not}</p>`);
C("toplevel-run", `@hit = @bans["u1"] is not`, `<p>x</p>`);
C("named-fn", `function f() -> bool { return @bans["u1"] is not }`, `<p>\${f()}</p>`);
C("when-one", `when @n changes { @hit = @bans["u1"] is not }`, `<p>x</p>`);

// ---- the discriminator: two reads / nested ----------------------------
C("when-two-reads", `when @n changes { const m = @bans["u1"] is not\n            @hit = m && @bans["u1"] != "spam" }`, `<p>x</p>`);
C("when-nested-if", `when @n changes { if (@bans["u1"] is not) { @hit = true } }`, `<p>x</p>`);
C("fn-two-reads", `function f() -> bool { const m = @bans["u1"] is not\n            return m && @bans["u1"] != "spam" }`, `<p>\${f()}</p>`);
C("fn-nested-if", `function f() -> bool { if (@bans["u1"] is not) { return true }\n            return false }`, `<p>\${f()}</p>`);
C("run-two-reads", `const m0 = @bans["u1"] is not\n        @hit = m0 && @bans["u1"] != "spam"`, `<p>x</p>`);
C("handler-arrow-two", "", `<button onclick=\${() => { const m = @bans["u1"] is not\n            @hit = m && @bans["u1"] != "spam" }}>x</button>`);
C("handler-block-nested-if", "", `<button onclick={ if (@bans["u1"] is not) { @hit = true } }>x</button>`);
C("markup-text-two", "", `<p>\${@bans["u1"] is not}</p><p>\${@bans["u1"] != "spam"}</p>`);
C("markup-text-nested-map", `        <deep>: [string: [string: string]] = ["a": ["b": "c"]]`, `<p>\${@deep["a"]["b"] is not}</p>`);

// ---- each rows ---------------------------------------------------------
C("each-row-if", `        <rows>: string[] = ["u1"]\n        <k>: string = "u1"`,
  `<each in=@rows as item>\n    <p if="@bans[@k] is not">\${item}</p>\n  </each>`);
C("each-row-text", `        <rows>: string[] = ["u1"]`,
  `<each in=@rows as item>\n    <p>\${@bans["u1"] is not}</p>\n  </each>`);

// ---- onTransition ------------------------------------------------------
C("onTransition", `        <machine>: machine = machine { state idle { on go -> busy } state busy { } }`,
  `<onTransition machine=@machine>\n    \${ @hit = @bans["u1"] is not }\n  </onTransition>`);

const filter = process.argv[2] || "";
const results = [];
let i = 0;
for (const c of cases) {
  if (filter && !c.name.includes(filter)) continue;
  i++;
  const dir = join(TMP, "c" + i);
  mkdirSync(dir, { recursive: true });
  const f = join(dir, "app.scrml");
  writeFileSync(f, c.src, "utf8");
  const out = join(dir, "out");
  let r, err = null;
  try {
    r = compileScrml({ inputFiles: [f], outputDir: out, write: true, log: () => {} });
  } catch (e) { err = String(e && e.message || e); }
  let js = "";
  if (!err) {
    try {
      for (const fn of readdirSync(out)) {
        if (fn.endsWith(".js") && !fn.startsWith("scrml-runtime")) js += readFileSync(join(out, fn), "utf8") + "\n";
      }
    } catch (e) { err = "no out: " + String(e.message); }
  }
  if (process.env.DUMP) { console.log("=== " + c.name + " ===\n" + c.src); console.log("--- diags:", JSON.stringify((r && r.errors || []).map((e)=>({c:e.code,m:e.message,s:e.severity})), null, 1)); }
  const diagErrs = r && r.errors ? (r.errors.filter((e) => e.severity == null || e.severity === "error").map((e) => e.code || e.message).join(",")) : "";
  // Count raw map-cell bracket reads vs lowered ones.
  const raw = [...js.matchAll(/_scrml_(?:cs_)?reactive_get\(\s*["'](?:bans|deep)["']\s*\)\s*\[/g)].length;
  const lowered = [...js.matchAll(/_scrml_map_get\(/g)].length;
  const expectedReads = (c.src.match(/@(?:bans|deep)\[/g) || []).length;
  results.push({
    name: c.name, err, diagErrs,
    expectedReads, raw, lowered,
    verdict: err ? "COMPILE-FAIL" : diagErrs ? "DIAG:" + diagErrs : raw > 0 ? "RAW" : lowered > 0 ? "ok" : "NO-READ-EMITTED",
    dir,
  });
}

console.log("name".padEnd(26), "exp", "raw", "get", "verdict");
for (const r of results) {
  console.log(r.name.padEnd(26), String(r.expectedReads).padStart(3), String(r.raw).padStart(3), String(r.lowered).padStart(3), r.verdict, r.err ? ("| " + r.err.slice(0, 120)) : "");
}
console.log("\nTMP:", TMP);
for (const r of results) if (r.verdict !== "ok") console.log("  !", r.name, "->", r.dir);
