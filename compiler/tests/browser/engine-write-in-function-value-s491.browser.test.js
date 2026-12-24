/**
 * S491 g-engine-write-in-function-handler-bypasses-rule-s491 — a write to an `<engine>` cell inside
 * a block-bodied function VALUE (`onclick=${() => { @phase = Phase.Done }}`), a loop body, a lifted
 * row's handler or a timer tick compiled to a plain cell write: `rule=` was never judged and no
 * `<onTransition>` ran. SPEC §51.0.F: "assignment to the engine's auto-declared variable is
 * intercepted and validated against the FROM-state's `rule=`".
 *
 * EXECUTES the emitted client JS. Every shape has an illegal button (#i, Idle → Done) and a legal one
 * (#l, Idle → Busy), and must behave as the named-function reference does: the illegal write throws
 * and leaves the cell; the legal one commits and runs `<onTransition to=.Busy>` exactly once.
 */
import { describe, test, expect, afterAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { resolve } from "path";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { compileScrml } from "../../src/api.js";
import { createMountIsolation } from "../helpers/mount-isolation.js";

if (!globalThis.document) GlobalRegistrator.register();

const root = mkdtempSync(resolve(tmpdir(), "s491-eng-"));
const iso = createMountIsolation();
afterAll(async () => {
  iso.teardown();
  rmSync(root, { recursive: true, force: true });
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

const flush = (ms = 5) => new Promise((r) => setTimeout(r, ms));
let n = 0;

function mount(source) {
  const dir = resolve(root, `c${n++}`);
  const input = `${dir}.scrml`;
  writeFileSync(input, source);
  const r = compileScrml({ inputFiles: [input], write: true, outputDir: dir });
  const errors = (r.errors ?? []).filter((e) => (e.severity ?? "error") === "error").map((e) => e.code);
  if (errors.length) return { errors };
  const base = `c${n - 1}`;
  const html = readFileSync(resolve(dir, `${base}.html`), "utf8");
  const client = readFileSync(resolve(dir, `${base}.client.js`), "utf8");
  const runtime = readFileSync(resolve(dir, r.runtimeFilename ?? "scrml-runtime.js"), "utf8");
  iso.teardown();
  document.body.innerHTML = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html).replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
  let state;
  iso.track(() => {
    state = new Function("window", "document", `${runtime}\n${client}\nreturn _scrml_state;`)(window, document);
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  });
  const read = (k) => state[Object.keys(state).find((x) => x === k || x.endsWith(`$${k}`))];
  return { errors, read };
}

/** Collect every error a run reports, however it surfaces. */
async function collecting(fn) {
  const seen = [];
  const onError = (e) => { seen.push(String(e?.error?.message ?? e?.message ?? e)); e.preventDefault?.(); };
  const ce = console.error;
  console.error = (...a) => { seen.push(a.map(String).join(" ")); };
  window.addEventListener("error", onError);
  try { await fn(); } finally { window.removeEventListener("error", onError); console.error = ce; }
  return seen.join("\n");
}

async function click(sel) {
  return collecting(async () => {
    try { document.querySelector(sel).click(); } catch (e) { console.error(e.message); }
    await flush();
  });
}

const program = (body, decls = "") => `<program>
type Phase:enum = { Idle, Busy, Done }
<log> = ""
<c> = true
<xs> = [1]
${decls}
<engine for=Phase initial=.Idle>
  <Idle rule=.Busy>idle<onTransition to=.Busy>\${ @log = @log + "B" }</></>
  <Busy rule=.Done>busy</>
  <Done>done</>
</>
${body}
</program>
`;
const btn = (id, h) => `<button id="${id}" onclick=${h}>${id}</button>`;
/** The same handler shape writing the illegal and the legal target. */
const pair = (h, decls) => program(btn("i", h("Done")) + btn("l", h("Busy")), decls);
/** The write sits in a named function's body. */
const inFn = (b, extra = "") =>
  pair((v) => `go${v}()`, `${extra}\nfunction goDone(){ ${b("Done")} }\nfunction goBusy(){ ${b("Busy")} }`);
const row = (h) =>
  program(`<ul>\${ for (const x of @xs) { lift <li>${btn("i", h("Done"))}${btn("l", h("Busy"))}</li> } }</ul>`);
const arrow = (b) => (v) => `\${() => { ${b(v)} }}`;
const W = (v) => `@phase = Phase.${v}`;
const HELPER = "function run(f){ f() }";

const SHAPES = [
  ["REFERENCE: named function", inFn(W)],
  // function values
  ["block arrow", pair(arrow(W))],
  ["block arrow, bare variant", pair(arrow((v) => `@phase = .${v}`))],
  ["block arrow, two statements", pair(arrow((v) => `@c = false; ${W(v)}`))],
  ["block arrow, a variable", pair(arrow((v) => `const t = Phase.${v}; @phase = t`))],
  ["block arrow, a conditional value", pair(arrow((v) => `@phase = @c ? Phase.${v} : Phase.Idle`))],
  ["block arrow, .advance", pair(arrow((v) => `@phase.advance(.${v})`))],
  ["block arrow, if / else", pair(arrow((v) => `if (!@c) { @log = "z" } else { ${W(v)} }`))],
  ["block arrow, for-of", pair(arrow((v) => `for (const x of @xs) { ${W(v)} }`))],
  ["block arrow, while", pair(arrow((v) => `let k = 0; while (k < 1) { k = k + 1; ${W(v)} }`))],
  ["block arrow, match on a number", pair(arrow((v) => `match @xs.length { 1 :> { ${W(v)} } _ :> { @log = "z" } }`))],
  ["block arrow, comment and line break", pair(arrow((v) => `\n // note\n @phase\n   = Phase.${v}\n`))],
  ["array callback in a handler", pair((v) => `\${@xs.forEach(x => { ${W(v)} })}`)],
  ["timer callback", pair(arrow((v) => `window.setTimeout(() => { ${W(v)} }, 0)`))],
  ["helper callback in \${}", pair((v) => `\${run(() => { ${W(v)} })}`, HELPER)],
  ["helper callback, bare call", pair((v) => `run(() => { ${W(v)} })`, HELPER)],
  ["nested arrows", pair(arrow((v) => `const f = () => { ${W(v)} }; f()`))],
  ["function expression in a function", inFn((v) => `@xs.forEach(function(x) { ${W(v)} })`)],
  ["arrow in a const in a function", inFn((v) => `const f = () => { ${W(v)} }\n f()`)],
  ["returned arrow", inFn((v) => `const g = mk(Phase.${v})\n g()`, "function mk(t){ return () => { @phase = t } }")],
  ["callback in an if condition", inFn((v) => `if (@xs.every(y => { ${W(v)}; return true })) { @c = false }`)],
  ["component handler", program("<Btn/>", `const Btn = <div>${btn("i", arrow(W)("Done"))}${btn("l", arrow(W)("Busy"))}</div>`)],
  ["if= markup", program(`<div if=@c>${btn("i", arrow(W)("Done"))}${btn("l", arrow(W)("Busy"))}</div>`)],
  // loops (a loop in a function value lowers through the same emitters a named function's does)
  ["for-of in a function", inFn((v) => `for (const x of @xs) { ${W(v)} }`)],
  ["C-style for in a function", inFn((v) => `for (let k = 0; k < 1; k++) { ${W(v)} }`)],
  ["while in a function", inFn((v) => `let k = 0; while (k < 1) { k = k + 1; ${W(v)} }`)],
  ["do-while in a function", inFn((v) => `let k = 0; do { k = k + 1; ${W(v)} } while (k < 1)`)],
  // lifted markup
  ["lift row, block arrow", row(arrow(W))],
  ["lift row, expression arrow", row((v) => `\${() => ${W(v)}}`)],
  ["lift row, .advance", row(arrow((v) => `@phase.advance(.${v})`))],
  ["lift row, array callback", row((v) => `\${@xs.forEach(y => { ${W(v)} })}`)],
  ["lift in an if", program(`\${ if (@c) { lift <div>${btn("i", arrow(W)("Done"))}${btn("l", arrow(W)("Busy"))}</div> } }`)],
];

describe("§51.0.F — an engine write in a function value is judged by `rule=` (executed)", () => {
  for (const [label, src] of SHAPES) {
    test(label, async () => {
      const m = mount(src);
      expect(m.errors).toEqual([]);
      expect(m.read("phase")).toBe("Idle");
      expect(await click("#i")).toContain("E-ENGINE-INVALID-TRANSITION");
      expect(m.read("phase")).toBe("Idle");
      expect(await click("#l")).toBe("");
      expect(m.read("phase")).toBe("Busy");
      expect(m.read("log")).toBe("B"); // the hook ran, once
    });
  }

  test("a <timer> tick's callback", async () => {
    const m = mount(program("", `<timer interval=5 running=@c>\${ @xs.forEach(x => { @c = false; @phase = Phase.Done }) }</timer>`));
    expect(m.errors).toEqual([]);
    expect(await collecting(() => flush(40))).toContain("E-ENGINE-INVALID-TRANSITION");
    expect(m.read("phase")).toBe("Idle");
  });

  test("a handler in an engine arm that mounts later", async () => {
    const m = mount(`<program>
type Phase:enum = { Idle, Busy, Done }
<engine for=Phase initial=.Idle>
<Idle rule=.Busy>${btn("l", arrow(W)("Busy"))}</>
<Busy rule=.Done>${btn("i", arrow((v) => `const t = Phase.${v}; @phase = t`)("Idle"))}</>
<Done>done</>
</>
</program>
`);
    expect(m.errors).toEqual([]);
    expect(await click("#l")).toBe("");
    expect(await click("#i")).toContain("E-ENGINE-INVALID-TRANSITION");
    expect(m.read("phase")).toBe("Busy");
  });
});

describe("the function value's other statements keep their meaning", () => {
  const one = (h, decls) => program(btn("i", h), decls);
  const CASES = [
    ["a file-level `let` is assigned, not re-declared", one("${() => { cnt = cnt + 1; @phase = Phase.Busy; @log = @log + cnt }}", "${ let cnt = 0 }"), "B1"],
    ["an enclosing `let` is assigned", one("${() => { let k = 1; @xs.forEach(x => { k = k + 1; @phase = Phase.Busy }); @log = @log + k }}"), "B2"],
    ["parameters, defaults, destructuring", one("${() => { [{ a: 3 }].forEach(({ a }, i = 5) => { a = a + i; @phase = Phase.Busy; @log = @log + a }) }}"), "B3"],
    ["the callback's return value", one("${() => { const ys = @xs.map(x => { @phase = Phase.Busy; return x + 4 }); @log = @log + ys[0] }}"), "B5"],
    ["the event object", one("${(e) => { const v = e.target.id; @phase = Phase.Busy; @log = @log + v }}"), "Bi"],
    ["a text that only mentions the write", one('${() => { @log = "@phase = 1" }}'), "@phase = 1"],
  ];
  for (const [label, src, want] of CASES) {
    test(label, async () => {
      const m = mount(src);
      expect(m.errors).toEqual([]);
      expect(await click("#i")).toBe("");
      expect(m.read("log")).toBe(want);
    });
  }

  test("a body scrml refuses is refused as in a named function (§7.2.1)", () => {
    const body = "try { @phase = Phase.Busy } catch (e) { @log = \"z\" }";
    expect(mount(one(`\${() => { ${body} }}`)).errors).toContain("E-TRY-NOT-IN-SCRML");
    expect(mount(program(btn("i", "go()"), `function go(){ ${body} }`)).errors).toContain("E-TRY-NOT-IN-SCRML");
  });
});
