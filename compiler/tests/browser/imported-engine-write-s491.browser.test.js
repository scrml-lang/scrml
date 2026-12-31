/**
 * S491 g-engine-write-in-importing-file-bypasses-rule-s491 — a file that imports an `<engine>` wrote its
 * cell with a plain cell write: `rule=` was never judged, no hook ran, no timer was armed; `.advance` was
 * a TypeError. SPEC §51.0.F: "assignment to the engine's auto-declared variable is intercepted and
 * validated against the FROM-state's `rule=`"; an imported engine is the same singleton (§51.0.D, §21.8).
 *
 * EXECUTES the emitted chunks. The property is parity: the same body gives the same trace of states, hook
 * runs and refusals in an importing file as in the declaring one. The declaring-file trace is asserted
 * against a literal too, so parity cannot hold by both sides being broken.
 */
import { describe, test, expect, afterAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { resolve } from "path";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { compileScrml } from "../../src/api.js";
import { createMountIsolation } from "../helpers/mount-isolation.js";

if (!globalThis.document) GlobalRegistrator.register();

const root = mkdtempSync(resolve(tmpdir(), "s491-imp-"));
const iso = createMountIsolation();
afterAll(async () => {
  iso.teardown();
  rmSync(root, { recursive: true, force: true });
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

const flush = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** Compile `files` with `app.scrml` as the entry and run the page's scripts in the order its HTML loads them. */
function mount(files) {
  const dir = mkdtempSync(resolve(root, "c-"));
  const out = resolve(dir, "out");
  for (const [name, src] of Object.entries(files)) writeFileSync(resolve(dir, name), src);
  const r = compileScrml({ inputFiles: [resolve(dir, "app.scrml")], write: true, outputDir: out, log: () => {} });
  const errors = (r.errors ?? []).filter((e) => (e.severity ?? "error") === "error").map((e) => e.code);
  if (errors.length) return { errors };
  const html = readFileSync(resolve(out, "app.html"), "utf8");
  const scripts = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => readFileSync(resolve(out, m[1]), "utf8"));
  iso.teardown();
  document.body.innerHTML = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html).replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
  let state;
  iso.track(() => {
    state = new Function("window", "document", `${scripts.join("\n")}\nreturn _scrml_state;`)(window, document);
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  });
  const slots = (k) => Object.keys(state).filter((x) => x.endsWith(`$${k}`));
  const read = (k) => state[slots(k)[0]];
  return { errors, read, slots, app: readFileSync(resolve(out, "app.client.js"), "utf8") };
}

async function click(sel) {
  const seen = [];
  const onError = (e) => { seen.push(String(e?.error?.message ?? e?.message ?? e)); e.preventDefault?.(); };
  const ce = console.error;
  console.error = (...a) => { seen.push(a.map(String).join(" ")); };
  window.addEventListener("error", onError);
  try {
    try { document.querySelector(sel).click(); } catch (e) { seen.push(e.message); }
    await flush();
  } finally { window.removeEventListener("error", onError); console.error = ce; }
  return seen.join("\n");
}

const PHASE = "type Phase:enum = { Idle, Busy, Done }";
const ENGINE = `<engine for=Phase initial=.Idle>
  <Idle rule=.Busy>idle<onTransition to=.Busy>\${ @hits = @hits + 1 }</></>
  <Busy rule=.Done>busy</>
  <Done>done</>
</>`;
const exportTypes = (t) => t.replace(/^type /gm, "export type ");

const inOneFile = ({ types = PHASE, engine = ENGINE, decls = "", body }) => ({
  "app.scrml": `<program>\n${types}\n<hits> = 0\n<n> = 0\n${decls}\n${engine}\n${body}\n</program>\n`,
});
const imported = ({ types = PHASE, engine = ENGINE, names = "phase, Phase", decls = "", body }) => ({
  "eng.scrml": `\${ ${exportTypes(types)}\n<hits> = 0\n<n> = 0 }\nexport ${engine}\n`,
  "app.scrml": `<program>\n\${ import { ${names} } from './eng.scrml' }\n${decls}\n${body}\n</program>\n`,
});

/** One entry per state: `value/hits`, `!CODE` when the click was refused. */
async function trace(files, { cell = "phase", clicks = 4, wait = 0 } = {}) {
  const m = mount(files);
  if (m.errors.length) return m.errors;
  const snap = () => `${JSON.stringify(m.read(cell)).replace(/^"(.*)"$/, "$1")}/${m.read("hits")}`;
  const out = [snap()];
  for (let i = 0; i < clicks; i++) {
    const e = await click(`#b${i}`);
    if (wait) await flush(wait);
    out.push(snap() + (e ? `!${/E-ENGINE[A-Z-]*/.exec(e)?.[0] ?? e}` : ""));
  }
  return out;
}

const button = (i, handler) => `<button id="b${i}" onclick=${handler}>x</button>`;
const TARGETS = ["Done", "Busy", "Done", "Idle"]; // illegal, legal, legal, illegal
const REFUSED = "!E-ENGINE-INVALID-TRANSITION";
const EXPECTED = ["Idle/0", `Idle/0${REFUSED}`, "Busy/1", "Done/1", `Done/1${REFUSED}`];
const inFunction = (stmt, decls = "") => ({
  decls: `${decls}\n${TARGETS.map((t, i) => `function go${i}(){ ${stmt(t)} }`).join("\n")}`,
  body: TARGETS.map((_, i) => button(i, `go${i}()`)).join(""),
});
const handlers = (h) => TARGETS.map((t, i) => button(i, h(t))).join("");

const SHAPES = {
  "named function, qualified": inFunction((t) => `@phase = Phase.${t}`),
  "named function, bare variant": inFunction((t) => `@phase = .${t}`),
  "named function, .advance": inFunction((t) => `@phase.advance(Phase.${t})`),
  "named function, .advance of a bare variant": inFunction((t) => `@phase.advance(.${t})`),
  "a value held in a variable": inFunction((t) => `const next = Phase.${t}; @phase = next`),
  "a for loop": inFunction((t) => `for (const x of [1]) { @phase = Phase.${t} }`),
  "a while loop, .advance": inFunction((t) => `let k = 0; while (k < 1) { k = k + 1; @phase.advance(Phase.${t}) }`),
  "a callback": inFunction((t) => `[1].forEach(x => { @phase = Phase.${t} })`),
  "an expression arrow": { body: handlers((t) => `\${() => @phase = Phase.${t}}`) },
  "an expression arrow, .advance": { body: handlers((t) => `\${() => @phase.advance(.${t})}`) },
  "a block arrow": { body: handlers((t) => `\${() => { @phase = Phase.${t} }}`) },
  "a block arrow, .advance": { body: handlers((t) => `\${() => { @phase.advance(Phase.${t}) }}`) },
  "a bare handler": { body: handlers((t) => `\${@phase = .${t}}`) },
  "a bare handler, .advance": { body: handlers((t) => `\${@phase.advance(Phase.${t})}`) },
  "a lifted row": { decls: "<xs> = [1]", body: `<ul>\${ for (const x of @xs) { lift <li>${handlers((t) => `\${() => { @phase = Phase.${t} }}`)}</li> } }</ul>` },
  "an <each> row": { decls: "<ys> = [{ id: 1 }]", body: `<ul><each in=@ys key=@.id><li>${handlers((t) => `\${@phase = Phase.${t}}`)}</li></each></ul>` },
};

describe("an importing file writes an engine as the declaring file does", () => {
  for (const [name, shape] of Object.entries(SHAPES)) {
    test(name, async () => {
      expect(await trace(inOneFile(shape))).toEqual(EXPECTED);
      expect(await trace(imported(shape))).toEqual(EXPECTED);
    }, 30000);
  }
});

describe("the engine's other facts hold for an importer", () => {
  const both = async (shape, opts, expected) => {
    expect(await trace(inOneFile(shape), opts)).toEqual(expected);
    expect(await trace(imported(shape), opts)).toEqual(expected);
  };

  test("rule=* accepts every move; a terminal state refuses", () => both(
    { ...inFunction((t) => `@phase = Phase.${t}`), engine: ENGINE.replace("rule=.Busy", "rule=*") }, {},
    ["Idle/0", "Done/0", `Done/0${REFUSED}`, "Done/0", `Done/0${REFUSED}`]), 30000);

  test("<onTimeout> is armed", () => both(
    { ...inFunction((t) => `@phase = Phase.${t}`), engine: ENGINE.replace("busy</>", "busy<onTimeout after=20ms to=.Done/></>") }, { clicks: 2, wait: 60 },
    ["Idle/0", `Idle/0${REFUSED}`, "Done/1"]), 30000);

  test("payload variants", () => both({
    types: "type Phase:enum = { Idle, Busy(id: number), Done }",
    engine: "<engine for=Phase initial=.Idle>\n<Idle rule=.Busy>i</>\n<Busy id rule=.Done>b</>\n<Done>d</>\n</>",
    decls: "function go0(){ @phase = Phase.Done }\nfunction go1(){ @phase = .Busy(3) }\nfunction go2(){ @phase.advance(.Done) }",
    body: [0, 1, 2].map((i) => button(i, `go${i}()`)).join(""),
  }, { clicks: 3 }, ["Idle/0", `Idle/0${REFUSED}`, '{"variant":"Busy","data":{"id":3}}/0', "Done/0"]), 30000);

  test("a message reaches the state's arm; .advance of a state still advances", () => both({
    types: `${PHASE}\ntype Msg:enum = { Go, Stop }`,
    names: "phase, Phase, Msg",
    engine: "<engine for=Phase initial=.Idle accepts=Msg>\n<Idle rule=.Busy>\n| .Go :> .Busy\n| .Stop :> .Idle\n<onTransition to=.Busy>${ @hits = @hits + 1 }</>\n</>\n<Busy rule=.Done>\n| _ :> .Busy\n</>\n<Done>\n| _ :> .Done\n</>\n</>",
    decls: "function go0(){ @phase.advance(.Stop) }\nfunction go1(){ @phase.advance(.Go) }\nfunction go2(){ @phase.advance(Phase.Done) }",
    body: [0, 1, 2].map((i) => button(i, `go${i}()`)).join(""),
  }, { clicks: 3 }, ["Idle/0", "Idle/0", "Busy/1", "Done/1"]), 30000);

  test(".history restores through the declaring file", () => both({
    types: "type App:enum = { Title, Playing, Over }\ntype Play:enum = { Run, Pause }",
    names: "app, App",
    engine: "<engine for=App initial=.Title>\n<Title rule=.Playing>t</>\n<Playing rule=.Title history>\n<engine for=Play initial=.Run>\n<Run rule=.Pause>r</>\n<Pause rule=.Run>p</>\n</>\n</>\n<Over rule=.Playing>o</>\n</>",
    decls: "function go0(){ @app = .Playing.history }\nfunction go1(){ @app = .Title }\nfunction go2(){ @app.advance(.Playing.history) }\nfunction go3(){ @app.advance(.Over) }",
    body: [0, 1, 2, 3].map((i) => button(i, `go${i}()`)).join(""),
  }, { cell: "app" }, ["Title/0", "Playing/0", "Title/0", "Playing/0", `Playing/0${REFUSED}`]), 30000);
});

describe("how the engine is imported", () => {
  const ENG = `\${ export ${PHASE}\n<hits> = 0 }\nexport ${ENGINE}\n`;
  const app = (imports, name = "phase") => {
    const s = inFunction((t) => `@${name} = Phase.${t}`);
    return `<program>\n\${ ${imports} }\n${s.decls}\n${s.body}\n</program>\n`;
  };
  const cases = {
    "renamed": { "app.scrml": app("import { phase as p, Phase } from './eng.scrml'", "p") },
    "re-exported by a third file": {
      "mid.scrml": "${ export { phase, Phase } from './eng.scrml' }\n",
      "app.scrml": app("import { phase, Phase } from './mid.scrml'"),
    },
    "re-exported under another name": {
      "mid.scrml": "${ export { phase as step, Phase } from './eng.scrml' }\n",
      "app.scrml": app("import { step, Phase } from './mid.scrml'", "step"),
    },
    "exported by list": { "eng.scrml": `\${ export ${PHASE}\n<hits> = 0 }\n${ENGINE}\n\${ export { phase } }\n`, "app.scrml": app("import { phase, Phase } from './eng.scrml'") },
    "imported, then exported by a middle file": {
      "mid.scrml": "${ import { phase } from './eng.scrml'\nexport { phase } }\n",
      "app.scrml": app("import { phase } from './mid.scrml'\nimport { Phase } from './eng.scrml'"),
    },
    "its enum from another file": {
      "types.scrml": `\${ export ${PHASE} }\n`,
      "eng.scrml": `\${ import { Phase } from './types.scrml'\n<hits> = 0 }\nexport ${ENGINE}\n`,
      "app.scrml": app("import { phase } from './eng.scrml'\nimport { Phase } from './types.scrml'"),
    },
  };
  for (const [name, files] of Object.entries(cases)) {
    test(name, async () => { expect(await trace({ "eng.scrml": ENG, ...files })).toEqual(EXPECTED); }, 30000);
  }

  test("two importers move one engine", async () => {
    const files = {
      "eng.scrml": ENG,
      "steps.scrml": "${ import { phase, Phase } from './eng.scrml'\nexport function step(){ @phase = Phase.Busy }\nexport function jump(){ @phase = Phase.Done } }\n",
      "app.scrml": `<program>\n\${ import { phase, Phase } from './eng.scrml'\nimport { step, jump } from './steps.scrml' }\nfunction finish(){ @phase = Phase.Done }\n${button(0, "jump()")}${button(1, "step()")}${button(2, "finish()")}\n</program>\n`,
    };
    expect(await trace(files, { clicks: 3 })).toEqual(EXPECTED.slice(0, 4));
  }, 30000);

  test("a component's file imports the engine; the page does not", async () => {
    const files = {
      "eng.scrml": ENG,
      "pad.scrml": `\${ import { phase, Phase } from './eng.scrml'\nexport const Pad = <div>${handlers((t) => `\${() => { @phase = Phase.${t} }}`)}</div> }\n`,
      "app.scrml": "<program>\n${ import { Pad } from './pad.scrml' }\n<Pad/>\n</program>\n",
    };
    expect(await trace(files)).toEqual(EXPECTED);
  }, 30000);

  test("an importer's own engine of the same name keeps its own rules", async () => {
    const own = ENGINE.replace("rule=.Busy", "rule=.Done").replace(/<onTransition[\s\S]*?<\/>/, "");
    const m = mount({
      "eng.scrml": ENG,
      "app.scrml": `<program>\n\${ import { phase as far, Phase } from './eng.scrml' }\n${own}\nfunction a(){ @phase = Phase.Done }\nfunction b(){ @far = Phase.Done }\n${button(0, "a()")}${button(1, "b()")}\n</program>\n`,
    });
    expect(m.errors).toEqual([]);
    expect(m.slots("phase").length).toBe(2);
    expect(await click("#b0")).toBe("");
    expect(await click("#b1")).toContain("E-ENGINE-INVALID-TRANSITION");
  }, 30000);
});

describe("what the declaring file refuses at compile time, an importer is refused too", () => {
  test("a bare variant the enum lacks", () => {
    expect(mount(imported(inFunction(() => "@phase = .Nope"))).errors).toContain("E-TYPE-063");
    expect(mount(imported(inFunction(() => "@phase.advance(.Nope)"))).errors).toContain("E-TYPE-063");
  }, 30000);

  test("a write to a derived engine", () => {
    const shape = {
      names: "dp, Phase",
      engine: "<engine for=Phase var=dp derived=match @n { 0 :> .Idle _ :> .Busy }>\n<Idle>i</>\n<Busy>b</>\n<Done>d</>\n</>",
      decls: "function go(){ @dp = .Done }",
      body: button(0, "go()"),
    };
    expect(mount(imported(shape)).errors).toEqual(["E-DERIVED-ENGINE-NO-WRITE"]);
    expect(mount(imported({ ...shape, decls: "function go(){ @seen = @dp }", body: `<seen> = 0\n${button(0, "go()")}` })).errors).toEqual([]);
  }, 30000);
});

// A component's body is inlined into the page, whose own imports need not name the engine. What it writes
// and what it reads must be one cell; `shown` is what its own `if=` renders.
describe("a component reads and writes the engine its own file imports", () => {
  const ENG = `\${ export ${PHASE}\n<hits> = 0 }\nexport ${ENGINE}\n`;
  const pad = ({ name = "Pad", cell = "phase", from = "./eng.scrml", at = 0 } = {}) =>
    `\${ import { ${cell === "phase" ? "phase" : `phase as ${cell}`}, Phase } from '${from}'\nexport const ${name} = <div>${handlers((t) => `\${() => { @${cell} = Phase.${t} }}`).replace(/id="b(\d)"/g, (_, i) => `id="b${+i + at}"`)}<i if=(@${cell} == Phase.Busy)>[BUSY]</i><i if=(@${cell} == Phase.Done)>[DONE]</i></div> }\n`;
  const page = (imports, body) => `<program>\n\${ ${imports} }\n${body}\n</program>\n`;
  const PAD = "import { Pad } from './pad.scrml'";
  const shown = () => document.body.textContent.match(/\[\w+\]/g) ?? [];

  const checked = {
    "on a page that does not import it": { "pad.scrml": pad(), "app.scrml": page(PAD, "<Pad/>") },
    "under an alias": { "pad.scrml": pad({ cell: "p" }), "app.scrml": page(PAD, "<Pad/>") },
    "under an alias, beside the page's own import": { "pad.scrml": pad({ cell: "p" }), "app.scrml": page(`${PAD}\nimport { phase, Phase } from './eng.scrml'`, "<Pad/>") },
    "through a second component": {
      "pad.scrml": pad(),
      "box.scrml": "${ import { Pad } from './pad.scrml'\nexport const Box = <section><Pad/></section> }\n",
      "app.scrml": page("import { Box } from './box.scrml'", "<Box/>"),
    },
    "in a lifted row": { "pad.scrml": pad(), "app.scrml": page(PAD, "<xs> = [1]\n<ul>${ for (const x of @xs) { lift <li><Pad/></li> } }</ul>") },
    "when its own file declares the engine": {
      "pad.scrml": `${ENG}\${ export const Pad = <div>${handlers((t) => `\${() => { @phase = Phase.${t} }}`)}<i if=(@phase == Phase.Busy)>[BUSY]</i><i if=(@phase == Phase.Done)>[DONE]</i></div> }\n`,
      "app.scrml": page(PAD, "<Pad/>"),
    },
  };
  for (const [name, files] of Object.entries(checked)) {
    test(name, async () => {
      const m = mount({ "eng.scrml": ENG, ...files });
      expect(m.errors).toEqual([]);
      expect(m.slots("phase").length).toBe(1);
      expect(shown()).toEqual([]);
      expect(await click("#b0")).toContain("E-ENGINE-INVALID-TRANSITION");
      expect(shown()).toEqual([]);
      expect(await click("#b1")).toBe("");
      expect([m.read("phase"), m.read("hits"), ...shown()]).toEqual(["Busy", 1, "[BUSY]"]);
      expect(await click("#b2")).toBe("");
      expect(shown()).toEqual(["[DONE]"]);
    }, 30000);
  }

  // One page has one cell of a name. Where two bodies mean different cells by it, neither is checked and
  // both keep sharing that cell (g-component-cell-name-clash-unchecked-s491): what is shown is what was written.
  const clashing = {
    "two components import different engines of one name": {
      "eng2.scrml": ENG,
      "pad.scrml": pad(),
      "pud.scrml": pad({ name: "Pud", from: "./eng2.scrml", at: 4 }),
      "app.scrml": page(`${PAD}\nimport { Pud } from './pud.scrml'`, "<Pad/><Pud/>"),
    },
    "the page has a cell of its own of that name": { "pad.scrml": pad(), "app.scrml": page(PAD, "<phase> = 1\n<Pad/>") },
  };
  for (const [name, files] of Object.entries(clashing)) {
    test(name, async () => {
      expect(mount({ "eng.scrml": ENG, ...files }).errors).toEqual([]);
      expect(await click("#b0")).toBe("");
      expect(new Set(shown())).toEqual(new Set(["[DONE]"]));
      expect(await click("#b1")).toBe("");
      expect(new Set(shown())).toEqual(new Set(["[BUSY]"]));
    }, 30000);
  }

  // S493 — PARITY PIN, not a pin of correct behaviour. In an `<each>` row the row-handler builder is
  // handed no engine context (`emit-each.ts finishEachExprHandler`), so a write nested in a block arrow
  // reaches the cell UNCHECKED. That hole is `g-engine-write-in-function-handler-bypasses-rule-s491`
  // ("<each> row handlers … emit-each.ts passes no engine context"), it is live on main for a file's OWN
  // engine, and this PR neither opens nor closes it. What this PR owes is PARITY, and that is what is
  // asserted: an importer in an `<each>` row behaves exactly as the declaring file does there. When the
  // each-row hole is closed, BOTH sides become refusals and this test must be updated in step.
  test("in an <each> row the importer matches the declaring file — both unchecked (known gap)", async () => {
    const row = (body) => `<rows> = [{ id: 1 }]\n<ul><each in=@rows key=@.id><li>${body}</li></each></ul>`;

    const imported = mount({ "eng.scrml": ENG, "pad.scrml": pad(), "app.scrml": page(PAD, row("<Pad/>")) });
    expect(imported.errors).toEqual([]);
    expect(imported.slots("phase").length).toBe(1);
    // b0 is the ILLEGAL Idle -> Done move.
    expect(await click("#b0")).toBe("");
    const importerPhase = imported.read("phase");

    const declaring = mount(inOneFile({
      decls: "<rows> = [{ id: 1 }]",
      body: row(handlers((t) => `\${() => { @phase = Phase.${t} }}`)),
    }));
    expect(declaring.errors).toEqual([]);
    expect(await click("#b0")).toBe("");

    expect(importerPhase).toBe(declaring.read("phase"));
    expect(importerPhase).toBe("Done"); // unchecked on BOTH sides — the gap above
  }, 30000);
});

describe("a cell that only shares the engine's name is not the engine", () => {
  const field = (decl, read) => ({ decls: decl, body: `<b>\${${read}}</b>${button(0, "${@phase = Phase.Busy}")}` });
  const shapes = {
    "a field": field("<f><phase> = 7</>", "@f.phase"),
    "a nested field": field("<g><f><phase> = 7</></>", "@g.f.phase"),
    "a field among others": field("<f>\n<name> = \"a\"\n<phase> = 7\n</>", "@f.phase"),
  };
  for (const [name, shape] of Object.entries(shapes)) {
    for (const [where, build] of [["declaring file", inOneFile], ["importer", imported]]) {
      for (const [rule, engine] of [["rule=.Busy", ENGINE], ["rule=*", ENGINE.replace("rule=.Busy", "rule=*")]]) {
        test(`${name}, ${where}, ${rule}`, async () => {
          const m = mount(build({ ...shape, engine }));
          expect(m.errors).toEqual([]);
          expect(m.read("phase")).toBe("Idle");
          expect(document.querySelector("b").textContent).toBe("7");
          expect(await click("#b0")).toBe("");
          expect(m.read("phase")).toBe("Busy");
          expect(document.querySelector("b").textContent).toBe("7");
        }, 30000);
      }
    }
  }

  test("a field named like an imported derived engine", () => {
    const m = mount(imported({
      names: "dp, Phase",
      engine: "<engine for=Phase var=dp derived=match @n { 0 :> .Idle _ :> .Busy }>\n<Idle>i</>\n<Busy>b</>\n<Done>d</>\n</>",
      decls: "<f><dp> = 7</>",
      body: "<b>${@f.dp}</b>",
    }));
    expect(m.errors).toEqual([]);
    expect(document.querySelector("b").textContent).toBe("7");
  }, 30000);

  test("a cell a component declares", async () => {
    const m = mount({
      "eng.scrml": `\${ export ${PHASE}\n<hits> = 0 }\nexport ${ENGINE}\n`,
      "pad.scrml": "${ export const Pad = <div>${ <phase> = 0 }<button id=\"b0\" onclick=${() => { @phase = 5 }}>x</button><b>${@phase}</b></div> }\n",
      "app.scrml": "<program>\n${ import { phase, Phase } from './eng.scrml'\nimport { Pad } from './pad.scrml' }\n<Pad/>\n</program>\n",
    });
    expect(m.errors).toEqual([]);
    expect(await click("#b0")).toBe("");
    expect(document.querySelector("b").textContent).toBe("5");
  }, 30000);
});

describe("a bare payload variant finds its fields in the engine's enum", () => {
  const types = "type Phase:enum = { Idle, Busy(id: number), Done }";
  const engine = "<engine for=Phase initial=.Idle>\n<Idle rule=.Busy>i</>\n<Busy id rule=.Done>b</>\n<Done>d</>\n</>";
  for (const h of ["@phase = .Busy(4)", "() => @phase = .Busy(4)", "@phase.advance(.Busy(4))", "() => @phase.advance(.Busy(4))"]) {
    test(h, async () => {
      const m = mount(imported({ types, engine, body: button(0, `\${${h}}`) }));
      expect(m.errors).toEqual([]);
      expect(await click("#b0")).toBe("");
      expect(m.read("phase")).toEqual({ variant: "Busy", data: { id: 4 } });
    }, 30000);
  }

  test("a message with a payload", async () => {
    const shape = {
      types: `${PHASE}\ntype Msg:enum = { Go(by: number), Stop }`,
      names: "phase, Phase, Msg",
      engine: "<engine for=Phase initial=.Idle accepts=Msg>\n<Idle rule=.Busy>\n| .Go(by) :> { @hits = @hits + by; .Busy }\n| .Stop :> .Idle\n</>\n<Busy rule=.Done>\n| _ :> .Busy\n</>\n<Done>\n| _ :> .Done\n</>\n</>",
      decls: "function go(){ @phase.advance(.Go(3)) }",
      body: button(0, "go()"),
    };
    expect(await trace(imported(shape), { clicks: 1 })).toEqual(await trace(inOneFile(shape), { clicks: 1 }));
    expect(await trace(imported({ ...shape, body: button(0, "${() => @phase.advance(.Go(3))}") }), { clicks: 1 })).toEqual(["Idle/0", "Busy/3"]);
  }, 30000);
});

describe("nothing is emitted that nobody needs", () => {
  test("no port without an importer; no alias in an importer that only reads", () => {
    const own = mount(inOneFile(inFunction((t) => `@phase = Phase.${t}`)));
    expect(own.app).not.toContain("_port");
    const reader = mount(imported({ body: "<p>${@phase}</p>" }));
    expect(reader.errors).toEqual([]);
    expect(reader.app).not.toContain("_port");
  }, 30000);

  test("the engine's name is no value, as before", () => {
    const m = mount(imported({ body: `<b>\${phase}</b>` }));
    expect(m.errors).toEqual([]);
    expect(document.querySelector("b").textContent).not.toContain("object");
  }, 30000);
});
