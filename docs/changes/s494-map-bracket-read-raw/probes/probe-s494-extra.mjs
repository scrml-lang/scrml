// Run from the REPO ROOT: `bun docs/changes/s494-map-bracket-read-raw/probes/probe-s494-extra.mjs`
// S494 probe D — the two shapes still open after the main matrix:
//   (1) `<onTransition>` body in its multi-statement shapes (the brief marked the
//       position RAW; the single-write shape measured ok — check the others);
//   (2) a NON-REACTIVE LOCAL map (`const m = [:]` / an `as (k, v)` binding) read
//       by bracket inside a TEXT body — the ss52 sibling of the reactive class.
import { compileScrml } from "../../../../compiler/src/api.js";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const TMP = mkdtempSync(join(tmpdir(), "s494-extra-"));
const cases = [];
const C = (name, src) => cases.push({ name, src });

const P = '        <bans>: [string: string] = ["u1": "spam"]\n        <hit>: bool = false\n        <n>: int = 0\n';
const M = '        <machine>: machine = machine { state idle { on go -> busy } state busy { } }\n';
const prog = (logic, markup) => `<div>\n\${\n${P}${logic}\n}\n${markup}\n</div>\n`;

C("onTransition single write", prog(M, '<onTransition machine=@machine>\n    ${ @hit = @bans["u1"] is not }\n  </onTransition>'));
C("onTransition nested if", prog(M, '<onTransition machine=@machine>\n    ${ if (@bans["u1"] is not) { @hit = true } }\n  </onTransition>'));
C("onTransition two reads", prog(M, '<onTransition machine=@machine>\n    ${ const m = @bans["u1"] is not\n       @hit = m && @bans["u1"] != "spam" }\n  </onTransition>'));

C("LOCAL map, fn body (structured)", prog('function f() -> bool { const m: [string: string] = ["u1": "spam"]\n            return m["u1"] is not }', "<p>${f()}</p>"));
C("LOCAL map, arrow handler (text)", prog("", '<button onclick=${() => { const m: [string: string] = ["u1": "spam"]\n            @hit = m["u1"] is not }}>x</button>'));
C("LOCAL map, when body nested if (text)", prog('when @n changes { const m: [string: string] = ["u1": "spam"]\n            if (m["u1"] is not) { @hit = true } }', "<p>x</p>"));

let i = 0;
for (const c of cases) {
  const dir = join(TMP, "c" + ++i);
  mkdirSync(dir, { recursive: true });
  const f = join(dir, "app.scrml");
  writeFileSync(f, c.src, "utf8");
  const out = join(dir, "out");
  let r = null, crash = null;
  try { r = compileScrml({ inputFiles: [f], outputDir: out, write: true, log: () => {} }); }
  catch (e) { crash = String((e && e.message) || e).slice(0, 90); }
  const codes = (r && r.errors ? r.errors : []).filter((e) => e.severity == null || e.severity === "error").map((e) => e.code || "?");
  let js = "";
  try { for (const fn of readdirSync(out)) if (fn.endsWith(".js") && !fn.startsWith("scrml-runtime")) js += readFileSync(join(out, fn), "utf8"); } catch { /* none */ }
  const rawCell = (js.match(/_scrml_(?:cs_)?reactive_get\(\s*"bans"\s*\)\s*\[/g) || []).length;
  const rawLocal = (js.match(/(?<![\w$.])m\s*\[\s*"u1"\s*\]/g) || []).length;
  const gets = (js.match(/_scrml_map_get\(/g) || []).length;
  console.log(
    c.name.padEnd(36),
    "codes=" + (codes.join(",") || "-"),
    "rawCell=" + rawCell,
    "rawLocal=" + rawLocal,
    "map_get=" + gets,
    crash ? "CRASH " + crash : "",
  );
}
