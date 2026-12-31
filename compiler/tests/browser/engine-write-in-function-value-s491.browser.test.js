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

/** `files` — { name: source } of the files `source` imports. */
function mount(source, files = {}) {
  const dir = resolve(root, `c${n++}`);
  const input = `${dir}.scrml`;
  writeFileSync(input, source);
  const imported = Object.entries(files).map(([name, src]) => {
    writeFileSync(resolve(root, name), src);
    return resolve(root, name);
  });
  const r = compileScrml({ inputFiles: [input, ...imported], write: true, outputDir: dir });
  const errors = (r.errors ?? []).filter((e) => (e.severity ?? "error") === "error").map((e) => e.code);
  if (errors.length) return { errors };
  const base = `c${n - 1}`;
  const html = readFileSync(resolve(dir, `${base}.html`), "utf8");
  const js = (name) => readFileSync(resolve(dir, `${name}.client.js`), "utf8");
  const client = js(base);
  const importedJs = Object.keys(files).map((name) => js(name.replace(/\.scrml$/, ""))).join("\n");
  const runtime = readFileSync(resolve(dir, r.runtimeFilename ?? "scrml-runtime.js"), "utf8");
  iso.teardown();
  document.body.innerHTML = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html).replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
  let state;
  iso.track(() => {
    state = new Function("window", "document", `${runtime}\n${importedJs}\n${client}\nreturn _scrml_state;`)(window, document);
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  });
  const read = (k) => state[Object.keys(state).find((x) => x === k || x.endsWith(`$${k}`))];
  return { errors, read, client };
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
  ["block arrow, two statements", pair(arrow((v) => `@c = false; ${W(v)}`))],
  ["block arrow, a variable", pair(arrow((v) => `const t = Phase.${v}; @phase = t`))],
  ["block arrow, a conditional value", pair(arrow((v) => `@phase = @c ? Phase.${v} : Phase.Idle`))],
  ["block arrow, .advance", pair(arrow((v) => `@phase.advance(Phase.${v})`))],
  ["block arrow, if / else", pair(arrow((v) => `if (!@c) { @log = "z" } else { ${W(v)} }`))],
  ["block arrow, for-of", pair(arrow((v) => `for (const x of @xs) { ${W(v)} }`))],
  ["block arrow, while", pair(arrow((v) => `let k = 0; while (k < 1) { k = k + 1; ${W(v)} }`))],
  ["block arrow, the previous statement has no semicolon", pair(arrow((v) => `const f = Phase\n ${W(v)}\n`))],
  ["block arrow, parenthesised target", pair(arrow((v) => `(@phase) = Phase.${v}`))],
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
  ["lift row, .advance", row(arrow((v) => `@phase.advance(Phase.${v})`))],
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

  test("a component's callback prop, called by the component", async () => {
    const use = (id, v) => `<div id="${id}"><Btn go=\${() => { @phase = Phase.${v} }}/></div>`;
    const m = mount(program(use("a", "Done") + use("b", "Busy"), "const Btn = <span props={ go: any }><button onclick=\${go()}>x</button></span>"));
    expect(m.errors).toEqual([]);
    expect(await click("#a button")).toContain("E-ENGINE-INVALID-TRANSITION");
    expect(m.read("phase")).toBe("Idle");
    expect(await click("#b button")).toBe("");
    expect([m.read("phase"), m.read("log")]).toEqual(["Busy", "B"]);
  });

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

  // Everything in the body that is not an engine write keeps the lowering it has without one.
  const F = "<f>\n<a> = 1\n</>\n<n> = 0";
  const KEPT = [
    ["a compound field", "@f.a = 5; @phase = Phase.Busy; @n = @f.a", 5],
    ["an IIFE's value", "const r = (() => { @phase = Phase.Busy; return 4 })(); @n = r", 4],
    ["a non-ASCII name", "const é = 3; @phase = Phase.Busy; @n = é", 3],
    ["debugger", "debugger; @phase = Phase.Busy; @n = 2", 2],
    ["a declaration list", "let a = 1, b = 2; @phase = Phase.Busy; @n = a + b", 3],
    ["var", "var a = 6; @phase = Phase.Busy; @n = a", 6],
    ["try / catch", 'try { @phase = Phase.Busy; throw new Error("x") } catch (e) { @n = 7 }', 7],
    ["for in", "for (const k in { a: 1, b: 2 }) { @n = @n + 1 }; @phase = Phase.Busy", 2],
    ["comments and quotes", "/* } ' */ @phase = Phase.Busy // \" {\n @n = 9\n", 9],
    ["the write's value", "const r = (@phase = Phase.Busy); @n = r.length", 4],
    ["an unbraced if", "if (@c) @phase = Phase.Busy; else @phase = Phase.Done; @n = 2", 2],
  ];
  for (const [label, body, want] of KEPT) {
    for (const [where, src] of [
      ["handler", one(`\${() => { ${body} }}`, F)],
      ["callback in a named function", program(btn("i", "go()"), `${F}\nfunction go(){ @xs.forEach(x => { ${body} }) }`)],
    ]) {
      test(`${label} — ${where}`, async () => {
        const m = mount(src);
        expect(m.errors).toEqual([]);
        expect(await click("#i")).toBe("");
        expect([m.read("phase"), m.read("log"), m.read("n")]).toEqual(["Busy", "B", want]);
      });
    }
  }

  test("a bare variant in a block arrow stays refused: nothing types it, so `.Nope` could not be", () => {
    for (const w of ["@phase = .Busy", "@phase = .Nope", "@phase.advance(.Busy)", "@phase.advance(.Nope)"]) {
      expect(mount(one(`\${() => { ${w} }}`)).errors).not.toEqual([]);
    }
  });

  test("a handler in a run-once lifted block does not make the block re-render", () => {
    const { client } = mount(row(arrow(W)));
    expect(client).not.toContain("_scrml_lift_tgt");
  });
});

describe("§51.5 — a machine-bound cell written in a callback or a loop", () => {
  const M = (b) => `<program>
type S:enum = { Draft, Sent, Done }
<engine name=Flow for=S>
.Draft => .Sent
.Sent => .Done
</engine>
\${ @st: Flow = S.Draft
function go(){ ${b} } }
<button id="i" onclick=go()>x</button>
</program>`;
  for (const [label, w] of [["callback", (v) => `[1].forEach(x => { @st = S.${v} })`], ["loop", (v) => `for (const x of [1]) { @st = S.${v} }`]]) {
    test(label, async () => {
      const bad = mount(M(w("Done")));
      expect(bad.errors).toEqual([]);
      expect(await click("#i")).toContain("E-ENGINE-001-RT");
      expect(bad.read("st")).toBe("Draft");
      const good = mount(M(w("Sent")));
      expect(await click("#i")).toBe("");
      expect(good.read("st")).toBe("Sent");
    });
  }
});

describe("r2 — a value holding a server call, a sequence, or no variant at all", () => {
  // The server answers `save(n)` with n + 6, so `[Phase.Busy][save(1) - 7]` is Phase.Busy.
  const served = async (src) => {
    const real = globalThis.fetch;
    globalThis.fetch = window.fetch = async () => new Response("7", { status: 200, headers: { "content-type": "application/json" } });
    try {
      const m = mount(src);
      expect(m.errors).toEqual([]);
      const seen = await collecting(async () => { document.querySelector("#i").click(); await flush(25); });
      return { m, seen };
    } finally { globalThis.fetch = window.fetch = real; }
  };
  const SAVE = "<n> = 0\nserver function save(x) { return x + 6 }\nfunction same(q){ return q }";
  const machine = (b) => `<program>
type Phase:enum = { Idle, Busy, Done }
<xs> = [1]
${SAVE}
<engine name=Flow for=Phase>
.Idle => .Busy
.Busy => .Done
</>
@st: Flow = Phase.Idle
function go(){ ${b} }
${btn("i", "go()")}
</program>`;
  const VALUE = (v) => `[Phase.${v}][save(1) - 7]`;
  const loop = (b) => `for (const x of @xs) { ${b} }`;
  const PLACES = [
    ["statement in a loop", (w) => loop(w)],
    ["statement outside a loop", (w) => w],
    ["if head", (w) => `if (${w}) { @n = 1 }`],
    ["if head in a loop", (w) => loop(`if (${w}) { @n = 1 }`)],
    ["while head", (w) => `let k = 0; while (k < 1 && (${w})) { k = k + 1 }`],
    ["const in a loop", (w) => loop(`const q = (${w})`)],
    ["argument in a loop", (w) => loop(`same(${w})`)],
  ];
  for (const [place, at] of PLACES) {
    for (const [what, cell, src] of [
      ["engine write", "phase", (v) => program(btn("i", "go()"), `${SAVE}\nfunction go(){ ${at(`@phase = ${VALUE(v)}`)} }`)],
      [".advance", "phase", (v) => program(btn("i", "go()"), `${SAVE}\nfunction go(){ ${at(`@phase.advance(${VALUE(v)})`)} }`)],
      ["machine-bound write", "st", (v) => machine(at(`@st = ${VALUE(v)}`))],
    ]) {
      if (what === "machine-bound write" && !/statement/.test(place)) continue; // as a value it is not checked (filed)
      test(`${what}, ${place}`, async () => {
        const good = await served(src("Busy"));
        expect([good.seen, good.m.read(cell)]).toEqual(["", "Busy"]);
        if (cell === "phase") expect(good.m.read("log")).toBe("B");
        const bad = await served(src("Done"));
        expect(bad.seen).toContain(cell === "st" ? "E-ENGINE-001-RT" : "E-ENGINE-INVALID-TRANSITION");
        expect(bad.m.read(cell)).toBe("Idle");
      });
    }
  }

  test("a parenthesised sequence as the target of .advance", async () => {
    const m = mount(pair(arrow((v) => `let k = 0; @phase.advance((k = 1, Phase.${v})); @log = @log + k`)));
    expect(m.errors).toEqual([]);
    expect(await click("#i")).toContain("E-ENGINE-INVALID-TRANSITION");
    expect(await click("#l")).toBe("");
    expect([m.read("phase"), m.read("log")]).toEqual(["Busy", "B1"]);
  });

  describe("under rule=*, .advance to a literal variant the enum lacks throws", () => {
    const star = (src) => src.replace(/ rule=\.\w+/g, " rule=*");
    const comp = (h) => program("<Btn/>", `const Btn = <div>${btn("i", h)}</div>`);
    const lift = (h) => program(`<ul>\${ for (const x of @xs) { lift <li>${btn("i", h)}</li> } }</ul>`);
    const top = (h) => program(btn("i", h));
    for (const [label, src] of [
      ["lift row, () => .advance(.Nope)", lift("${() => @phase.advance(.Nope)}")],
      ["lift row, () => .advance(Phase.Nope)", lift("${() => @phase.advance(Phase.Nope)}")],
      ["component, () => .advance(.Nope)", comp("${() => @phase.advance(.Nope)}")],
      ["component, () => { .advance(.Nope) }", comp("${() => { @phase.advance(.Nope) }}")],
      ["lift in an if, bare .advance(Phase.Nope)", program(`<div>\${ if (@c) { lift ${btn("i", "@phase.advance(Phase.Nope)")} } }</div>`)],
      ["lift row in a lift row, bare .advance(Phase.Nope)", program(`<div>\${ for (const x of @xs) { lift <p>\${ for (const y of @xs) { lift ${btn("i", "@phase.advance(Phase.Nope)")} } }</p> } }</div>`)],
      ["handler, a conditional target", top("${() => { @phase.advance(@c ? Phase.Nope : Phase.Busy) }}")],
      ["lift row, a conditional target", lift("${() => @phase.advance(@c ? Phase.Nope : Phase.Busy)}")],
    ]) {
      test(label, async () => {
        const m = mount(star(src));
        expect(m.errors).toEqual([]);
        expect(await click("#i")).toContain("advance is not a function");
        expect(m.read("phase")).toBe("Idle");
      });
    }
    for (const [label, src] of [["lift row", lift("${() => @phase.advance(.Busy)}")], ["component", comp("${() => { @phase.advance(.Busy) }}")]]) {
      test(`a variant it has still commits — ${label}`, async () => {
        const m = mount(star(src));
        expect(m.errors).toEqual([]);
        expect(await click("#i")).toBe("");
        expect(m.read("phase")).toBe("Busy");
      });
    }
  });
});

describe("r3 — .advance keeps the lowering it had where it was already checked", () => {
  const DEAD = "@phase.advance(@c ? Phase.Busy : Phase.Nope)";
  const LIVE = "@phase.advance(@c ? Phase.Nope : Phase.Busy)";
  const PLACES = [
    ["named function", (b) => program(btn("i", "go()"), `function go(){ ${b} }`)],
    ["named function, in an if", (b) => program(btn("i", "go()"), `function go(){ if (@c) { ${b} } }`)],
    ["named function, expression callback", (b) => program(btn("i", "go()"), `function go(){ @xs.forEach(x => ${b}) }`)],
    ["expression arrow", (b) => program(btn("i", `\${() => ${b}}`))],
  ];
  for (const [place, at] of PLACES) {
    test(`an untaken unknown branch does not stop the write — ${place}`, async () => {
      for (const src of [at(DEAD), at(DEAD).replace(/ rule=\.\w+/g, " rule=*")]) {
        const m = mount(src);
        expect(m.errors).toEqual([]);
        expect(await click("#i")).toBe("");
        expect([m.read("phase"), m.read("log")]).toEqual(["Busy", "B"]);
      }
    });
    test(`a taken one is E-ENGINE-INVALID-TRANSITION — ${place}`, async () => {
      const m = mount(at(LIVE));
      expect(m.errors).toEqual([]);
      expect(await click("#i")).toContain("E-ENGINE-INVALID-TRANSITION");
      expect(m.read("phase")).toBe("Idle");
    });
  }

  test("in a loop, where it always threw, an unknown literal target still throws under rule=*", async () => {
    const m = mount(program(btn("i", "go()"), "function go(){ for (const x of @xs) { @phase.advance(Phase.Nope) } }").replace(/ rule=\.\w+/g, " rule=*"));
    expect(m.errors).toEqual([]);
    expect(await click("#i")).toContain("advance is not a function");
    expect(m.read("phase")).toBe("Idle");
  });
});

describe("r3 — an engine over an imported enum", () => {
  const TY = { "ty.scrml": "${ export type Phase:enum = { Idle, Busy, Done } }\n" };
  const importing = (src, clause = "Phase", name = "Phase") =>
    `\${ import { ${clause} } from './ty.scrml' }\n` + src.replace(/type Phase:enum = .*\n/, "").replace(/\bPhase\b/g, name).replace(/@phase\b/g, `@${name.toLowerCase()}`);
  const A = (v) => `@phase.advance(Phase.${v})`;
  for (const [label, src] of [
    ["block arrow", pair(arrow(A))],
    ["forEach callback in a named function", inFn((v) => `[1].forEach(x => { ${A(v)} })`)],
    ["component, block arrow", program("<Btn/>", `const Btn = <div>${btn("i", arrow(A)("Done"))}${btn("l", arrow(A)("Busy"))}</div>`)],
    ["component, expression arrow", program("<Btn/>", `const Btn = <div>${btn("i", `\${() => ${A("Done")}}`)}${btn("l", `\${() => ${A("Busy")}}`)}</div>`)],
    ["lift row, block arrow", row(arrow(A))],
    ["loop in a named function", inFn((v) => `for (const x of @xs) { ${A(v)} }`)],
    ["block arrow, assignment", pair(arrow(W))],
  ]) {
    for (const [how, cell, text] of [["import { Phase }", "phase", importing(src)], ["import { Phase as Stage }", "stage", importing(src, "Phase as Stage", "Stage")]]) {
      test(`${label} — ${how}`, async () => {
        const m = mount(text, TY);
        expect(m.errors).toEqual([]);
        expect(await click("#i")).toContain("E-ENGINE-INVALID-TRANSITION");
        expect(m.read(cell)).toBe("Idle");
        expect(await click("#l")).toBe("");
        expect(m.read(cell)).toBe("Busy");
        expect(m.read("log")).toBe("B");
      });
    }
  }
});

describe("r3 — §51.5.2: a machine-bound write is judged from the state the write lands on", () => {
  const M = (rules, body) => `<program>
type S:enum = { A, B, C, P(n: number) }
<log> = ""
<engine name=Flow for=S>
${rules}
</engine>
@st: Flow = S.A
function moved(to){ @st = S.B; return to }
function num(){ @st = S.B; return 5 }
function go(){ ${body} }
${btn("i", "go()")}
</program>`;
  test("a value that moves the cell, then a move the new state allows: commits", async () => {
    const m = mount(M(".A => .B\n.B => .C", "@st = moved(S.C)"));
    expect(m.errors).toEqual([]);
    expect(await click("#i")).toBe("");
    expect(m.read("st")).toBe("C");
  });
  test("a value that moves the cell, then a move only the OLD state allows: throws", async () => {
    for (const [rules, to] of [[".A => .B", "S.B"], [".A => .B\n.A => .C", "S.C"]]) {
      const m = mount(M(rules, `@st = moved(${to})`));
      expect(m.errors).toEqual([]);
      expect(await click("#i")).toContain("E-ENGINE-001-RT");
      expect(m.read("st")).toBe("B");
    }
  });
  test("a write proven legal at compile time gives its effect block the same `from`", async () => {
    const m = mount(M("* => .P { @log = @log + event.from }\n* => .B", "@st = S.P(num())"));
    expect(m.errors).toEqual([]);
    expect(m.client).toContain("elided transition: st (Flow) — matched *:P");
    expect(await click("#i")).toBe("");
    expect([m.read("st"), m.read("log")]).toEqual([{ variant: "P", data: { n: 5 } }, "B"]);
  });
});
