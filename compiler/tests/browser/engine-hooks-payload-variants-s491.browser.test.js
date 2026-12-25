/**
 * S491 g-engine-hooks-skip-payload-variants-s491 — an `<onTransition>` / `effect=` hook on an edge whose
 * from- or to-state carries a payload never ran: the generated firing function compared the cell VALUE
 * (`{ variant, data }`) with the variant's name. SPEC §51.0.H: `to=.Variant` "fires when leaving this
 * from-state TOWARD `.Variant`". §51.0.B.1: the state-child's payload bindings are in scope in its
 * `<onTransition>` children.
 *
 * EXECUTES the emitted client JS: each case clicks buttons in order and reads `@log` after each click.
 */
import { describe, test, expect, afterAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { resolve } from "path";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { compileScrml } from "../../src/api.js";
import { createMountIsolation } from "../helpers/mount-isolation.js";

if (!globalThis.document) GlobalRegistrator.register();

const root = mkdtempSync(resolve(tmpdir(), "s491-hooks-"));
const iso = createMountIsolation();
afterAll(async () => {
  iso.teardown();
  rmSync(root, { recursive: true, force: true });
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

const flush = (ms = 5) => new Promise((r) => setTimeout(r, ms));
let n = 0;

function mount(source) {
  const base = `c${n++}`;
  const dir = resolve(root, base);
  writeFileSync(`${dir}.scrml`, source);
  const r = compileScrml({ inputFiles: [`${dir}.scrml`], write: true, outputDir: dir });
  expect((r.errors ?? []).filter((e) => (e.severity ?? "error") === "error").map((e) => e.code)).toEqual([]);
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
  return { client, runtime, read: (k) => state[Object.keys(state).find((x) => x === k || x.endsWith(`$${k}`))] };
}

/** Click #b0, #b1, … and return `@log` after each; an error raised by any click fails the test. */
async function run(source, count) {
  const m = mount(source);
  const seen = [];
  const onError = (e) => { seen.push(String(e?.error?.message ?? e?.message)); e.preventDefault?.(); };
  const ce = console.error;
  console.error = (...a) => { seen.push(a.map(String).join(" ")); };
  window.addEventListener("error", onError);
  const logs = [];
  try {
    for (let i = 0; i < count; i++) {
      try { document.querySelector(`#b${i}`).click(); } catch (e) { seen.push(e.message); }
      await flush();
      logs.push(m.read("log"));
    }
  } finally { window.removeEventListener("error", onError); console.error = ce; }
  expect(seen).toEqual([]);
  return logs;
}

const ENUM = "type Phase:enum = { Idle, Busy(id: number), Wait(id: number, tag: string), Done }";
const log = (e) => `\${ @log = @log + ${e} }`;
const button = (i, h) => `<button id="b${i}" onclick=${h}>x</button>`;
/** One named function and one button per statement. */
const steps = (...ws) => ws.map((w, i) => `function g${i}(){ ${w} }\n${button(i, `g${i}()`)}`).join("\n");
const program = (engine, body, decls = "") => `<program>\n${ENUM}\n<log> = ""\n${decls}\n${engine}\n${body}\n</program>\n`;
/** Every state may go anywhere; `idle` / `busy` are extra children, `direct` engine-direct ones. */
const engine = ({ idle = "", busy = "", direct = "", open = "Busy(id)" }) => `<engine for=Phase initial=.Idle>
<Idle rule=*>idle${idle}</>
<${open} rule=*>busy${busy}</>
<Wait(id, tag) rule=*>wait</>
<Done rule=*>done</>
${direct}</>`;
const on = (edge, body) => `<onTransition ${edge}>${body}</>`;

describe("§51.0.H — hooks run when a side of the edge carries a payload (executed)", () => {
  const FULL = engine({
    idle: on("to=.Busy", log('"a"')) + on("to=.Busy", log('"b"')),
    busy: on("to=.Done", log('"c"')) + on("to=.Wait", log('"d"')) + on("from=.Wait", log('"e"')) + on("to=.Idle", log('"f"')),
  });
  const effect = `<engine for=Phase initial=.Idle>
<Idle rule=.Busy effect=${log('"x"')}>idle</>
<Busy(id) rule=.Done effect=${log("id")}>busy</>
<Wait(id, tag) rule=*>wait</>
<Done rule=*>done</>
</>`;
  const CASES = [
    ["direct writes: enter, self-write, payload to payload and back, leave", program(FULL,
      steps("@phase = .Busy(3)", "@phase = .Busy(4)", '@phase = .Wait(1, "t")', "@phase = .Busy(5)", "@phase = .Done", "@phase = .Busy(1)", "@phase = .Idle")),
      ["ab", "ab", "abd", "abde", "abdec", "abdec", "abdecf"]],
    [".advance", program(FULL,
      steps("@phase.advance(.Busy(3))", '@phase.advance(.Wait(1, "t"))', "@phase.advance(.Busy(5))", "@phase.advance(.Done)")),
      ["ab", "abd", "abde", "abdec"]],
    ["a function value and a loop", program(FULL,
      button(0, "${() => { @phase = Phase.Busy(3) }}") + button(1, "${() => { for (const x of [1]) { @phase = Phase.Done } }}")),
      ["ab", "abc"]],
    ["effect= on both states", program(effect, steps("@phase = .Busy(3)", "@phase = .Done")), ["x", "x3"]],
    ["an engine-direct hook", program(engine({ direct: on("from=.Idle to=.Busy", log('"z"')) }), steps("@phase = .Busy(3)")), ["z"]],
    ["an engine-direct hook with once", program(engine({ direct: on("from=.Idle to=.Busy once", log('"z"')) }),
      steps("@phase = .Busy(3)", "@phase = .Idle", "@phase = .Busy(4)")), ["z", "z", "z"]],
    ["once", program(engine({ idle: on("to=.Busy once", log('"o"')) }),
      steps("@phase = .Busy(3)", "@phase = .Idle", "@phase = .Busy(4)")), ["o", "o", "o"]],
    ["if= on a cell", program(engine({ idle: on("to=.Busy if=(@n == 1)", log('"i"')) }),
      steps("@phase = .Busy(3)", "@phase = .Idle; @n = 1", "@phase = .Busy(4)"), "<n> = 0"), ["", "", "i"]],
    ["the body reads the committed value", program(engine({ idle: on("to=.Busy", log('(match @phase { .Busy(q) :> "q" + q, _ :> "no" })')) }),
      steps("@phase = .Busy(3)")), ["q3"]],
  ];
  for (const [label, src, want] of CASES) {
    test(label, async () => { expect(await run(src, want.length)).toEqual(want); });
  }

  test("a message arm: a cross-state arm fires, a same-state arm does not", async () => {
    const src = `<program>
${ENUM}
type Msg:enum = { Pick(id: number), Drop }
<log> = ""
<engine for=Phase initial=.Idle accepts=Msg>
<Idle rule=.Busy>
| .Pick(id) :> .Busy(id)
| .Drop :> .Idle
idle${on("to=.Busy", log('"m"'))}</>
<Busy(id) rule=.Done>
| .Pick(q) :> .Busy(q)
| .Drop :> .Done
busy${on("to=.Done", log('"n" + id'))}</>
<Wait(id, tag) rule=*>wait</>
<Done rule=*>done</>
</>
${steps("@phase.advance(.Pick(3))", "@phase.advance(.Pick(4))", "@phase.advance(.Drop)")}
</program>
`;
    // `.Pick(4)` in Busy is a §51.0.F.1 self-target: no hook, and the payload stays 3.
    expect(await run(src, 3)).toEqual(["m", "m", "mn3"]);
  });

  test("a composite state with history, and the engine nested in it", async () => {
    const src = `<program>
type Mode:enum = { Title, Playing(id: number), Paused }
type Play:enum = { Exp, Bat(k: number) }
<log> = ""
<engine for=Mode initial=.Title>
<Title rule=.Playing>t${on("to=.Playing", log('"a"'))}</>
<Playing(id) history rule=(.Title | .Paused)>
${on("to=.Paused", log('"b"'))}
${on("from=.Paused", log('"r"'))}
<engine for=Play initial=.Exp>
<Exp rule=.Bat>e${on("to=.Bat", log('"i"'))}</>
<Bat(k) rule=.Exp>b</>
</>
</>
<Paused rule=.Playing.history>p</>
</>
${steps("@mode = .Playing(1)", "@play = .Bat(2)", "@mode = .Paused", "@mode = .Playing.history")}
</program>
`;
    expect(await run(src, 4)).toEqual(["a", "ai", "aib", "aibr"]);
  });

  test("an internal transition still fires nothing (§51.0.O)", async () => {
    const src = `<program>
type Mode:enum = { Title, Playing(id: number), Other(k: number) }
type Play:enum = { Exp, Bat }
<log> = ""
<engine for=Mode initial=.Title>
<Title rule=.Playing>t${on("to=.Playing", log('"a"'))}</>
<Playing(id) internal:rule=.Other rule=.Title>
<engine for=Play initial=.Exp>
<Exp rule=.Bat>e</>
<Bat rule=.Exp>b</>
</>
</>
<Other(k) rule=.Title>o${on("from=.Playing", log('"BAD"'))}</>
</>
${steps("@mode = .Playing(1)", "@mode = .Other(2)")}
</program>
`;
    expect(await run(src, 2)).toEqual(["a", "a"]);
  });
});

describe("§51.0.B.1 — the state-child's payload bindings are in scope in its hooks", () => {
  const leave = (open, body, attrs = "") => program(engine({ open, busy: on(`to=.Done${attrs}`, body) }), steps("@phase = .Busy(3)", "@phase = .Done"));
  const CASES = [
    ["to=: the payload being left", leave("Busy(id)", log("id")), ["", "3"]],
    ["from=: the payload being entered", program(engine({ busy: on("from=.Wait", log("id")) }), steps('@phase = .Wait(8, "q")', "@phase = .Busy(3)")), ["", "3"]],
    ["to= a payload state: the payload of the state it sits in", program(engine({ busy: on("to=.Wait", log("id")) }), steps("@phase = .Busy(3)", '@phase = .Wait(8, "q")')), ["", "3"]],
    ["a renamed positional binding", leave("Busy(k)", log("k")), ["", "3"]],
    ["a bare binding", leave("Busy k", log("k")), ["", "3"]],
    ["a named binding", leave("Busy id=k", log("k")), ["", "3"]],
    ["an if= guard that passes", leave("Busy(id)", log('"y"'), " if=(id == 3)"), ["", "y"]],
    ["an if= guard that fails", leave("Busy(id)", log('"y"'), " if=(id == 4)"), ["", ""]],
    ["the body assigns the binding", leave("Busy(id)", "${ id = id + 1; @log = @log + id }"), ["", "4"]],
    ["the body declares the same name", leave("Busy(id)", "${ const id = 9; @log = @log + id }"), ["", "9"]],
    ["a parameter shadows it", leave("Busy(id)", "${ const f = (id) => id + 1; @log = @log + f(1) + id }"), ["", "23"]],
  ];
  for (const [label, src, want] of CASES) {
    test(label, async () => { expect(await run(src, want.length)).toEqual(want); });
  }
});

describe("§51.0.B.1 — the bindings of a composite state reach the hooks of an engine nested in it", () => {
  // `exp` / `bat` are extra children of the inner states; the handler goes on after the write ("|").
  const nest = ({ exp = "", bat = "", play = "Exp, Bat(k: number)", open = "Playing(id)", batOpen = "Bat(k)", attrs = "rule=*", direct = "" }, ...ws) => `<program>
type Mode:enum = { Title, Playing(id: number) }
type Play:enum = { ${play} }
<log> = ""
<engine for=Mode initial=.Title>
<Title rule=*>t</>
<${open} rule=*>
<div><engine for=Play initial=.Exp>
<Exp ${attrs}>e${exp}</>
<${batOpen} rule=*>b${bat}</>
${direct}</></div>
</>
</>
${steps(...["@mode = .Playing(1)", ...ws].map((w) => `${w}; @log = @log + "|"`))}
</program>
`;
  const B2 = "@play = .Bat(2)";
  const UNIT = { play: "Exp, Bat", batOpen: "Bat" };
  const CASES = [
    ["to=", nest({ exp: on("to=.Bat", log("id")) }, B2), ["|", "|1|"]],
    ["from=, both payloads", nest({ bat: on("from=.Exp", log('id + "/" + k')) }, B2), ["|", "|1/2|"]],
    ["leaving a payload state", nest({ bat: on("to=.Exp", log('id + "/" + k')) }, B2, "@play = .Exp"), ["|", "||", "||1/2|"]],
    ["effect=", nest({ attrs: `rule=.Bat effect=${log("id")}` }, B2), ["|", "|1|"]],
    ["an engine-direct hook", nest({ direct: on("from=.Exp to=.Bat", log("id")) }, B2), ["|", "|1|"]],
    ["if= that passes, and a later hook", nest({ exp: on("to=.Bat if=(id == 1)", log('"g"')) + on("to=.Bat", log('"h"')) }, B2), ["|", "|gh|"]],
    ["if= that fails, and a later hook", nest({ exp: on("to=.Bat if=(id == 9)", log('"g"')) + on("to=.Bat", log('"h"')) }, B2), ["|", "|h|"]],
    ["the outer field renamed", nest({ open: "Playing(z)", exp: on("to=.Bat", log("z")) }, B2), ["|", "|1|"]],
    ["the outer field renamed, named form", nest({ open: "Playing(id: z)", exp: on("to=.Bat", log("z")) }, B2), ["|", "|1|"]],
    ["the inner name wins", nest({ batOpen: "Bat(id)", bat: on("to=.Exp", log("id")) }, B2, "@play = .Exp"), ["|", "||", "||2|"]],
    ["unit inner states", nest({ ...UNIT, exp: on("to=.Bat", log("id")) }, "@play = .Bat"), ["|", "|1|"]],
    ["the same handler moved the outer engine: null, no throw", nest({ exp: on("to=.Bat", log("id")) }, `@mode = .Title; ${B2}`), ["|", "|null|"]],
    ["an earlier hook moved the outer engine", nest({ exp: on("to=.Bat", "${ @mode = .Title }") + on("to=.Bat", log("id")) }, B2), ["|", "|null|"]],
    ["the outer payload is the one at firing time", nest({ exp: on("to=.Bat", log("id")) }, "@mode = .Title", `@mode = .Playing(7); ${B2}`), ["|", "||", "||7|"]],
  ];
  for (const [label, src, want] of CASES) {
    test(label, async () => { expect(await run(src, want.length)).toEqual(want); });
  }

  test("two levels, a name bound at each: the nearest wins", async () => {
    const src = `<program>
type A:enum = { Aoff, Aon(id: number, far: number) }
type C:enum = { Coff, Con(id: number) }
type D:enum = { Doff, Don(k: number) }
<log> = ""
<engine for=A var=aa initial=.Aoff>
<Aoff rule=*>a</>
<Aon(id, far) rule=*>
<engine for=C var=cc initial=.Coff>
<Coff rule=*>c${on("to=.Con", log('id + ";"'))}</>
<Con(id) rule=*>
<engine for=D var=dd initial=.Doff>
<Doff rule=*>d${on("to=.Don", log('id + "," + far + ";"'))}</>
<Don(k) rule=*>x</>
</>
</>
</>
</>
</>
${steps("@aa = .Aon(1, 5)", "@cc = .Con(2)", "@dd = .Don(3)")}
</program>
`;
    expect(await run(src, 3)).toEqual(["", "1;", "1;2,5;"]);
  });
});

describe("the generated firing function", () => {
  test("an enum with no payload variant keeps comparing the values", () => {
    const { client } = mount(`<program>
type P:enum = { Idle, Busy }
<log> = ""
<engine for=P initial=.Idle>
<Idle rule=.Busy>i${on("to=.Busy", log('"a"'))}</>
<Busy>b</>
</>
</program>
`);
    expect(client).toContain('if (_scrml_from === "Idle" && _scrml_to === "Busy")');
    expect(client).not.toContain("_scrml_engine_variant_tag");
  });

  test("the same variant with another payload is not a transition, and the helper ships", () => {
    const { client, runtime } = mount(program(engine({ busy: on("from=.Idle", log('"a"')) }), ""));
    const fn = client.match(/function \w+_fire_hooks\([\s\S]*?\n}/)[0];
    expect(fn).toContain("if (_scrml_from_tag === _scrml_to_tag) return;");
    expect(runtime).toContain("function _scrml_engine_variant_tag(");
  });
});
