/**
 * S491 g-imported-engine-text-not-live-s491 — in a file that imports an `<engine>`, page text reading its cell
 * (`<p>${@phase}</p>`) was drawn once and never again. SPEC §7.4.2: "When `expr` references one or more reactive
 * cells (`@x` access), the interpolation site SHALL re-render whenever any referenced cell changes"; an imported
 * engine is the declaring file's singleton (§21.8), so its cell is one.
 *
 * EXECUTES the emitted chunks: a click writes from the importing file, a second one from the declaring file,
 * and the page is read after each. Each shape is also run with the engine declared in the same file.
 */
import { describe, test, expect, afterAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { resolve } from "path";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { compileScrml } from "../../src/api.js";
import { createMountIsolation } from "../helpers/mount-isolation.js";

if (!globalThis.document) GlobalRegistrator.register();

const root = mkdtempSync(resolve(tmpdir(), "s491-live-"));
const iso = createMountIsolation();
afterAll(async () => {
  iso.teardown();
  rmSync(root, { recursive: true, force: true });
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

const flush = (ms = 8) => new Promise((r) => setTimeout(r, ms));
const bodyOf = (html) => (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html).replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");

/** Compile with `app.scrml` as the entry and run the page's scripts. `renders()` counts text renders since the last call. */
async function mount(files) {
  const dir = mkdtempSync(resolve(root, "c-"));
  const out = resolve(dir, "out");
  for (const [name, src] of Object.entries(files)) writeFileSync(resolve(dir, name), src);
  const r = compileScrml({ inputFiles: [resolve(dir, "app.scrml")], write: true, outputDir: out, log: () => {} });
  const errors = (r.errors ?? []).filter((e) => (e.severity ?? "error") === "error").map((e) => e.code);
  expect(errors).toEqual([]);
  const html = readFileSync(resolve(out, "app.html"), "utf8");
  const scripts = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => readFileSync(resolve(out, m[1]), "utf8"));
  iso.teardown();
  document.body.innerHTML = bodyOf(html);
  let api;
  iso.track(() => {
    api = new Function("window", "document", `${scripts.join("\n")}
      let n = 0; const draw = _scrml_render_value;
      _scrml_render_value = function () { n++; return draw.apply(this, arguments); };
      return { renders: () => { const k = n; n = 0; return k; },
               navigate: typeof _scrml_navigate_soft === "function" ? _scrml_navigate_soft : null };`)(window, document);
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  });
  await flush();
  return { ...api, html, css: readFileSync(resolve(out, "app.css"), "utf8"), app: readFileSync(resolve(out, "app.client.js"), "utf8") };
}

const click = async (sel) => { document.querySelector(sel).click(); await flush(); };
const text = () => [...document.querySelectorAll(".t")].map((e) => (e.value ?? e.textContent).replace(/\s+/g, " ").trim()).join(";");

const PHASE = "type Phase:enum = { Idle, Busy, Done }";
const ENGINE = "<engine for=Phase initial=.Idle>\n<Idle rule=.Busy>i</>\n<Busy rule=.Done>b</>\n<Done>d</>\n</>";
const ENG = `\${ export ${PHASE}\nexport function far(){ @phase = Phase.Done } }\nexport ${ENGINE}\n`;
const BUTTONS = '<button id="near" onclick=near()>x</button><button id="far" onclick=far()>y</button>';
const page = ({ head, decls = "", body, cell = "phase" }) =>
  `<program>\n${head}\n${decls}\nfunction near(){ @${cell} = Phase.Busy }\n${BUTTONS}\n${body}\n</program>\n`;

const inOneFile = (shape) => ({ "app.scrml": page({ ...shape, head: `${PHASE}\nfunction far(){ @phase = Phase.Done }\n${ENGINE}` }) });
const imported = (shape) => ({ "eng.scrml": ENG, "app.scrml": page({ ...shape, head: "${ import { phase, Phase, far } from './eng.scrml' }" }) });

/** The page's text at load, after the importer's write, after the declaring file's write. */
async function trace(files) {
  await mount(files);
  const seen = [text()];
  await click("#near"); seen.push(text());
  await click("#far"); seen.push(text());
  return seen;
}

const p = (inner) => `<p class="t">${inner}</p>`;
const div = (inner) => `<div class="t">${inner}</div>`;
const K = "type K:enum = { A, B }\n<k>: K = K.A";
const MODE = "type Mode:enum = { On, Off }";
const all = (f) => ["Idle", "Busy", "Done"].map(f);

const SHAPES = {
  "a paragraph": [{ body: p("${@phase}") }, all((s) => s)],
  "text around it, twice": [{ body: p("a ${@phase} b ${@phase}") }, all((s) => `a ${s} b ${s}`)],
  "an expression": [{ body: p("${@phase == Phase.Busy ? 'yes' : 'no'}") }, ["no", "yes", "no"]],
  "a template literal": [{ body: p("${`t ${@phase}`}") }, all((s) => `t ${s}`)],
  "a function that reads it": [{ decls: "function lab(){ return 'L' + @phase }", body: p("${lab()}") }, all((s) => `L${s}`)],
  "a function that calls one": [{ decls: "function lab(){ return 'L' + @phase }\nfunction out(){ return lab() }", body: p("${out()}") }, all((s) => `L${s}`)],
  "the : shorthand": [{ body: div("<h2 : @phase>") }, all((s) => s)],
  "an arm of a match on another cell": [{ decls: K, body: div("<match for=K on=@k>\n<A>a ${@phase}</>\n<B>b</>\n</match>") }, all((s) => `a ${s}`)],
  "a shorthand arm": [{ decls: K, body: div('<match for=K on=@k>\n<A : @phase>\n<B : "b">\n</match>') }, all((s) => s)],
  "an if= branch that stays": [{ body: div("<p if=(@phase != Phase.Idle)>in ${@phase}</p>") }, ["", "in Busy", "in Done"]],
  "an if= on another cell": [{ decls: "<on> = true", body: div("<p if=@on>in ${@phase}</p>") }, all((s) => `in ${s}`)],
  "a component": [{ decls: "${ const Badge = <b>c ${@phase}</b> }", body: div("<Badge/>") }, all((s) => `c ${s}`)],
  "a component's slot": [{ decls: "${ const Box = <b>${children}</b> }", body: div("<Box>s ${@phase}</Box>") }, all((s) => `s ${s}`)],
  "the body of the file's own engine": [{ body: div("<engine for=Mode initial=.On>\n<On rule=.Off>on ${@phase}</>\n<Off>off</>\n</>"), decls: MODE }, all((s) => `on ${s}`)],
  "an <option>": [{ body: '<select><option class="t">o ${@phase}</option></select>' }, all((s) => `o ${s}`)],
  "a <title>": [{ body: '<title class="t">T ${@phase}</title>' }, all((s) => `T ${s}`)],
  "an <errorBoundary>": [{ body: div("<errorBoundary fallback={<b>f</b>}><p>${@phase}</p></errorBoundary>") }, all((s) => s)],
  "a flat #{} style beside it": [{ body: div("#{ color: @phase; } ${@phase}") }, all((s) => s)],
  // Updated before the change; held here so that they keep to one drawing per write.
  "rows of an <each>": [{ decls: "<xs> = [{ id: 1 }]", body: div("<each in=@xs key=@.id><i>${@.id}${@phase}</i></each>") }, all((s) => `1${s}`)],
  "lifted rows": [{ decls: "<xs> = [1]", body: div("${ for (const x of @xs) { lift <i>${x}${@phase}</i> } }") }, all((s) => `1${s}`)],
  "a match on it": [{ body: div("<match for=Phase on=@phase>\n<Idle>I</>\n<Busy>B ${@phase}</>\n<Done>D</>\n</match>") }, ["I", "B Busy", "D"]],
  "a derived cell": [{ decls: "const <d> = 'D' + @phase", body: p("${@d}") }, all((s) => `D${s}`)],
  "when … changes": [{ decls: "<n> = 0\nwhen @phase changes { @n = @n + 1 }", body: p("${@n}") }, ["0", "1", "2"]],
  "a <textarea>": [{ body: '<textarea class="t">${@phase}</textarea>' }, all((s) => s)],
};

describe("text that shows an imported engine follows it", () => {
  for (const [name, [shape, expected]] of Object.entries(SHAPES)) {
    test(name, async () => {
      expect(await trace(inOneFile(shape))).toEqual(expected);
      expect(await trace(imported(shape))).toEqual(expected);
    }, 30000);
  }

  test("a flat #{} style value follows it", async () => {
    await mount(imported({ body: div("#{ color: @phase; } x") }));
    const v = () => document.documentElement.style.getPropertyValue("--scrml-phase");
    expect(v()).toBe("Idle");
    await click("#near");
    expect(v()).toBe("Busy");
  }, 30000);
});

describe("how the engine reaches the file", () => {
  const app = (imports, name = "phase") => page({ head: `\${ ${imports} }`, body: p(`\${@${name}}`), cell: name });
  const cases = {
    "renamed": { "app.scrml": app("import { phase as q, Phase, far } from './eng.scrml'", "q") },
    "re-exported": {
      "mid.scrml": "${ export { phase, Phase, far } from './eng.scrml' }\n",
      "app.scrml": app("import { phase, Phase, far } from './mid.scrml'"),
    },
    "re-exported under another name": {
      "mid.scrml": "${ export { phase as step, Phase, far } from './eng.scrml' }\n",
      "app.scrml": app("import { step, Phase, far } from './mid.scrml'", "step"),
    },
  };
  for (const [name, files] of Object.entries(cases)) {
    test(name, async () => { expect(await trace({ "eng.scrml": ENG, ...files })).toEqual(["Idle", "Busy", "Done"]); }, 30000);
  }

  const PAD = "${ import { phase, Phase } from './eng.scrml'\nexport const Pad = <b title=\"t${@phase}\">pad ${@phase}</b> }\n";
  const STEP = "${ import { phase, Phase } from './eng.scrml'\nexport function near(){ @phase = Phase.Busy } }\n";

  test("two files that both show it", async () => {
    expect(await trace({ "eng.scrml": ENG, "pad.scrml": PAD, "app.scrml": page({
      head: "${ import { Pad } from './pad.scrml'\nimport { phase, Phase, far } from './eng.scrml' }", body: div("<Pad/> ${@phase}"),
    }) })).toEqual(["pad Idle Idle", "pad Busy Busy", "pad Done Done"]);
  }, 30000);

  // The page read a cell of its own that nothing writes: the text was empty.
  test("a component whose file imports it, on a page that does not", async () => {
    expect(await trace({ "eng.scrml": ENG, "pad.scrml": PAD, "step.scrml": STEP,
      "app.scrml": `<program>\n\${ import { Pad } from './pad.scrml'\nimport { far } from './eng.scrml'\nimport { near } from './step.scrml' }\n${BUTTONS}\n${div("<Pad/>")}\n</program>\n`,
    })).toEqual(["pad Idle", "pad Busy", "pad Done"]);
    expect(document.querySelector("b[title]").title).toBe("tDone");
  }, 30000);

  test("a derived engine", async () => {
    const eng = `\${ export ${PHASE}\n<n> = 0\nexport function near(){ @n = 1 }\nexport function far(){ @n = 2 } }\n` +
      "export <engine for=Phase var=dp derived=match @n { 0 :> .Idle 1 :> .Busy _ :> .Done }>\n<Idle>i</>\n<Busy>b</>\n<Done>d</>\n</>\n";
    expect(await trace({ "eng.scrml": eng,
      "app.scrml": `<program>\n\${ import { dp, Phase, near, far } from './eng.scrml' }\n${BUTTONS}\n${p("${@dp}")}\n</program>\n`,
    })).toEqual(["Idle", "Busy", "Done"]);
  }, 30000);
});

describe("one drawing per write, none after unmount", () => {
  test("a write draws the text once", async () => {
    for (const files of [inOneFile, imported]) {
      const m = await mount(files({ body: p("${@phase}") }));
      m.renders();
      await click("#near");
      expect(m.renders()).toBe(1);
    }
  }, 30000);

  test("an if= branch taken away draws nothing; put back three times it draws once", async () => {
    const shape = { decls: "<on> = true\nfunction flip(){ @on = !@on }", body: `<button id="flip" onclick=flip()>f</button>${div("<p if=@on>${@phase}</p>")}` };
    for (const files of [inOneFile, imported]) {
      const m = await mount(files(shape));
      for (let i = 0; i < 5; i++) await click("#flip");
      expect(text()).toBe("");
      m.renders();
      await click("#near");
      expect(m.renders()).toBe(0);
      await click("#flip");
      expect(text()).toBe("Busy");
      m.renders();
      await click("#far");
      expect([text(), m.renders()]).toEqual(["Done", 1]);
    }
  }, 30000);

  test("after a soft navigation the new region follows the engine and the old one is let go", async () => {
    for (const files of [inOneFile, imported]) {
      const m = await mount(files({ decls: 'function go(){ navigate("/two") }', body: '<button onclick=go()>g</button><outlet><p class="t">${@phase}</p></outlet>' }));
      const old = document.querySelector(".t");
      const real = globalThis.fetch;
      globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => m.html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "") });
      try { m.navigate("/two"); await flush(40); } finally { globalThis.fetch = real; }
      expect(document.querySelector(".t")).not.toBe(old);
      m.renders();
      await click("#near");
      expect([text(), m.renders(), old.textContent]).toEqual(["Busy", 1, "Idle"]);
    }
  }, 30000);
});

describe("what keeps its meaning", () => {
  test("a parameter named like the engine", async () => {
    expect(await trace(imported({ decls: "function show(phase){ return phase + 'q' }", body: p("${show('z')}") }))).toEqual(["zq", "zq", "zq"]);
  }, 30000);

  test("a theme token named like the engine", async () => {
    const m = await mount(imported({ decls: '<theme>phase = "red"</theme>', body: div("#{ color: @phase; } x") }));
    expect(m.css).toContain("var(--phase)");
    expect(m.app).not.toContain("--scrml-phase");
  }, 30000);

  test("text that names no engine stays a one-shot", async () => {
    const m = await mount(imported({ decls: "function lab(){ return 'k' }", body: p("${lab()}") }));
    expect(text()).toBe("k");
    m.renders();
    await click("#near");
    expect(m.renders()).toBe(0);
  }, 30000);
});
