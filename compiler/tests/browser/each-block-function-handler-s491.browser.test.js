/**
 * g-each-block-arrow-handler-never-runs (S491) — a BLOCK-bodied arrow used as an
 * event handler in an `<each>` row was emitted as a bare expression statement:
 * created on every event, never called, at exit 0 with no diagnostic. The expression
 * parser keeps a block-bodied arrow as an escape hatch, not a `lambda`, and the
 * row emitter invoked only `lambda`.
 *
 * SPEC §5.2.1: "`onclick=${expr}` on an event attribute SHALL use the `${...}`
 * expression directly as the event handler".
 *
 * Every case is executed: compile, mount the shipped runtime + client chunk, dispatch
 * the event, read the cells. `n` counts runs, so a double call fails as well.
 */
import { describe, test, expect, beforeEach, afterEach, afterAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { join } from "path";
import { tmpdir } from "os";
import { writeFileSync, readFileSync, rmSync, existsSync, mkdtempSync } from "fs";
import { compileScrml } from "../../src/api.js";
import { blankStringAndRegexLiterals } from "../../src/codegen/emit-each.ts";
import { captureInsideChunkScope } from "../helpers/chunk-scope.js";

const _origFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
let inflight = 0;

beforeEach(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
  await GlobalRegistrator.register();
  inflight = 0;
  globalThis.fetch = async (path) => {
    inflight++;
    try {
      await new Promise((r) => setTimeout(r, 2));
      if (/netfail/.test(String(path))) throw new TypeError("network down");
      return new Response("10", { status: 200, headers: { "content-type": "application/json" } });
    } finally {
      inflight--;
    }
  };
});
afterEach(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});
afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
  if (_origFetch) Object.defineProperty(globalThis, "fetch", _origFetch);
  else delete globalThis.fetch;
});

const PRE = `
  type Doc:enum = { Empty, Note(note: string) }
  <cur> = Doc.Note("hi")
  <n> = 0
  <x> = 0
  <y> = 0
  <s> = ""
  <rows> = [{ id: 7, name: "seven" }]
  <none> = []
  <grid> = [{ id: 1, name: "old", kids: [{ id: 5, name: "kid" }] }]
  <m>: [string:string] = ["a": "old"]
  function up() { @m = @m.insert("a", "new") }
  function hit() { @n = @n + 1 }
  function hitE(e) { @n = @n + 1; @s = e.type }
  server function save() { return 10 }
  server function netfail() { return 1 }
`;
const page = (markup) => `<program>${PRE}\n  ${markup}\n  <p>\${@x}</p>\n</program>\n`;

function mount(source) {
  const dir = mkdtempSync(join(tmpdir(), "s491-each-"));
  try {
    writeFileSync(join(dir, "app.scrml"), source);
    const r = compileScrml({ inputFiles: [join(dir, "app.scrml")], write: true, outputDir: join(dir, "out"), log: () => {} });
    const errs = (r.errors ?? []).filter((e) => (e.severity ?? "error") === "error").map((e) => e.code);
    if (errs.length > 0) return { errs };
    const rd = (f) => (existsSync(join(dir, "out", f)) ? readFileSync(join(dir, "out", f), "utf8") : "");
    const html = rd("app.html");
    document.body.innerHTML = (html.match(/<body[^>]*>([\s\S]*?)<\/body>/i) || [, html])[1]
      .replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    new Function("window", "document",
      `${rd(r.runtimeFilename ?? "scrml-runtime.js")}\n` +
      captureInsideChunkScope(rd("app.client.js"), "globalThis.__get = _scrml_reactive_get; globalThis.__set = _scrml_reactive_set;\n"),
    )(globalThis.window, globalThis.document);
    document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));
    const logged = [];
    return {
      errs, logged,
      get: (k) => globalThis.__get(k),
      set: (k, v) => globalThis.__set(k, v),
      fire: async (el, type = "click") => {
        const orig = console.error;
        console.error = (...a) => { logged.push(a.map(String).join(" ")); };
        const ev = new window.Event(type, { bubbles: true, cancelable: true });
        try {
          el.dispatchEvent(ev);
          for (let t = 0; t < 50; t++) {
            await new Promise((r2) => setTimeout(r2, 4));
            if (inflight === 0) break;
          }
          await new Promise((r2) => setTimeout(r2, 4));
        } finally {
          console.error = orig;
        }
        return ev;
      },
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const btn = (h) => `<button id="b" onclick=\${${h}}>b</button>`;
const each = (b) => `<ul><each in=@rows key=@.id as r><li>${b}</li></each></ul>`;
const arm = (inner) => `<div><match for=Doc on=@cur><Empty><p>none</p></><Note(note)>${inner}</></match></div>`;
const POSITIONS = {
  "<each> row": each,
  "nested <each> row": (b) => `<div><each in=@rows key=@.id as q><div><each in=@rows key=@.id as r><p>${b}</p></each></div></each></div>`,
  "<each> row in a match arm": (b) => arm(each(b)),
  "match arm in an <each> row": (b) => each(`<match for=Doc on=@cur><Empty><p>none</p></><Note(note)>${b}</></match>`),
  "<each> <empty> body": (b) => `<ul><each in=@none key=@.id as r><li>x</li><empty>${b}</empty></each></ul>`,
};

// [name, handler, cells after ONE click]
const FORMS = [
  ["block arrow", "() => { @n = @n + 1 }", { n: 1 }],
  ["block arrow with an event parameter", "(e) => { @n = @n + 1; @s = e.type }", { n: 1, s: "click" }],
  ["block arrow, bare parameter", "e => { @n = @n + 1; @s = e.type }", { n: 1, s: "click" }],
  ["block arrow, destructured parameter", "({ type }) => { @n = @n + 1; @s = type }", { n: 1, s: "click" }],
  ["block arrow, second parameter defaulted", "(e, k = 3) => { @n = @n + k }", { n: 3 }],
  ["parenthesised block arrow", "(() => { @n = @n + 1 })", { n: 1 }],
  ["multi-line, multi-statement block arrow", "() => {\n  @n = @n + 1\n  @y = 4\n  hit()\n}", { n: 2, y: 4 }],
  ["block arrow holding a nested arrow", "() => { const f = (z) => { @n = @n + z }; f(2); @y = 1 }", { n: 2, y: 1 }],
  ["block arrow with an early return", "() => { @n = @n + 1\n if (@n > 0) { return }\n @n = 99 }", { n: 1 }],
  ["block arrow, server call then a dependent write", "() => { @x = save(); @y = @x + 1 }", { x: 10, y: 11 }],
  // Handlers that already ran, or are not functions: exactly one call still.
  ["expression arrow", "() => @n = @n + 1", { n: 1 }],
  ["expression arrow calling a function", "(e) => hitE(e)", { n: 1, s: "click" }],
  ["plain assignment", "@n = @n + 1", { n: 1 }],
  ["plain call", "hit()", { n: 1 }],
  ["statement list", "@n = @n + 1; @y = 3", { n: 1, y: 3 }],
  ["a call taking a block arrow argument", "[1, 2].forEach((q) => { @n = @n + q })", { n: 3 }],
];

for (const [pos, at] of Object.entries(POSITIONS)) {
  describe(`S491 — a function-valued handler runs once per click — ${pos}`, () => {
    for (const [name, handler, want] of FORMS) {
      test(name, async () => {
        const app = mount(page(at(btn(handler))));
        expect(app.errs).toEqual([]);
        await app.fire(document.getElementById("b"));
        const got = {};
        for (const k of Object.keys(want)) got[k] = app.get(k);
        expect(got).toEqual(want);
        expect(app.logged).toEqual([]);
      });
    }
  });
}

// Only an arrow takes the new path. A `function` expression called by the row listener would
// run a generator to nothing and read `this` as undefined, both silently, so the anonymous
// forms stay refused, as at top level (g-function-expression-handler-dead-at-top-level-s491).
describe("S491 — an anonymous `function` expression in an <each> row is still refused", () => {
  for (const h of [
    "function (e) { @n = @n + 1; @s = e.type }",
    "(function (e) { @n = @n + 1 })",
    "function (e) { @s = this ? this.id : \"undef\" }",
    "function* () { @n = 1 }",
  ]) {
    test(h, () => {
      expect(mount(page(btn(h))).errs).toEqual(["E-CODEGEN-INVALID-LOGIC"]);
      expect(mount(page(each(btn(h)))).errs).toEqual(["E-CODEGEN-INVALID-LOGIC"]);
    });
  }
});

// g-row-read-in-template-slot-stale-s491 — the scan that decides whether a handler reads the
// row blanked a template's `${ … }` slots with its text, so a read only in a slot kept the
// create-time item after a same-key update.
describe("S491 — a row read inside a template slot is the LIVE item after a same-key update", () => {
  const grid = (b) => `<div><each in=@grid key=@.id as g><div><each in=g.kids key=@.id as r><p>${b}</p></each></div></each></div>`;
  const lift = (b) => `<ul>\${ for (r of @rows) { lift <li>${b}</li>; } }</ul>`;
  const update = (app) => {
    app.set("rows", [{ id: 7, name: "new" }]);
    app.set("grid", [{ id: 1, name: "new", kids: [{ id: 5, name: "kid2" }] }]);
  };
  const CASES = [
    ["plain statement", each, "@s = `x${r.name}`", "xnew"],
    ["expression arrow", each, "() => @s = `x${r.name}`", "xnew"],
    ["block arrow", each, "() => { @s = `x${r.name}` }", "xnew"],
    ["`@.`", each, "() => { @s = `x${@.name}` }", "xnew"],
    ["nested template", each, "() => { @s = `x${`y${r.name}`}` }", "xynew"],
    ["string with braces in a slot", each, "() => { @s = `x${\"{}\" + r.name}` }", "x{}new"],
    ["object literal in a slot", each, "() => { @s = `x${({ a: r.name }).a}` }", "xnew"],
    ["escaped slot, then a real one", each, "() => { @s = `\\${a}${r.name}` }", "${a}new"],
    ["after a server call", each, "() => { @x = save(); @s = `x${r.name}` }", "xnew"],
    ["outer row from a nested row", grid, "() => { @s = `${g.name}` }", "new"],
    ["both rows from a nested row", grid, "() => { @s = `${g.name}-${r.name}` }", "new-kid2"],
    ["for … lift, plain statement", lift, "@s = `x${r.name}`", "xnew"],
    ["for … lift, block arrow", lift, "() => { @s = `x${r.name}` }", "xnew"],
    ["for … lift, one brace in a slot's string", lift, "() => { @s = `x${\"}\" + r.name}` }", "x}new"],
  ];
  for (const [name, at, handler, want] of CASES) {
    test(name, async () => {
      const app = mount(page(at(btn(handler))));
      expect(app.errs).toEqual([]);
      update(app);
      await app.fire(document.getElementById("b"));
      expect(app.get("s")).toBe(want);
    });
  }

  test("`as (k, v)` over a map", async () => {
    const app = mount(page(`<button id="u" onclick=up()>u</button>` +
      `<ul><each in=@m.entries() as (k, v)><li>${btn("() => { @s = `${k}=${v}` }")}</li></each></ul>`));
    expect(app.errs).toEqual([]);
    await app.fire(document.getElementById("u"));
    await app.fire(document.getElementById("b"));
    expect(app.get("s")).toBe("a=new");
  });

  test("the text of a nested row that reads the outer row", () => {
    const app = mount(page(grid("<i id=\"w\">${`x${g.name}`}</i>")));
    expect(app.errs).toEqual([]);
    app.set("grid", [{ id: 1, name: "new", kids: [{ id: 5, name: "kid" }] }]);
    expect(document.getElementById("w").textContent).toBe("xnew");
  });
});

describe("S491 — blankStringAndRegexLiterals keeps code in template slots", () => {
  // [input, blanked]; every result has the input's length.
  const T = [
    ["f(`a r ${r.b} c`)", "f(`    ${r.b}  `)"],
    ["`${`r ${q}`}`+r", "`${`  ${q}`}`+r"],
    ["`${`${\"{\"}`}`+r", "`${`${\" \"}`}`+r"],
    ["`${\"}\"+r}`+q", "`${\" \"+r}`+q"],
    ["`${{a:{b:r}}.a}r`+q", "`${{a:{b:r}}.a} `+q"],
    ["`\\${r}`+q", "`     `+q"],
    ["`${/* } */r}`+q", "`${       r}`+q"],
    ["`${x.replace(/}/,r)}`+q", "`${x.replace(/ /,r)}`+q"],
    // No template: unchanged by S491 (emit-match and emit-variant-guard pass only such text).
    ["f(\"r\", 'r', /r/) / r", "f(\" \", ' ', / /) / r"],
    ["/* r */ g", "/     / g"],
  ];
  for (const [src, want] of T) {
    test(src, () => {
      const got = blankStringAndRegexLiterals(src);
      expect(got).toBe(want);
      expect(got.length).toBe(src.length);
    });
  }
});

describe("S491 — the row listener's own rules still hold around a block arrow", () => {
  test("a bare function reference is called once", async () => {
    const app = mount(page(each(btn("hit"))));
    expect(app.errs).toEqual([]);
    await app.fire(document.getElementById("b"));
    expect(app.get("n")).toBe(1);
  });

  test("the row variable and `@.` read the LIVE item after a same-key update", async () => {
    const app = mount(page(each(btn("() => { @s = r.name + @.name }"))));
    expect(app.errs).toEqual([]);
    app.set("rows", [{ id: 7, name: "new" }]);
    await app.fire(document.getElementById("b"));
    expect(app.get("s")).toBe("newnew");
  });

  test("a parameter named like the row variable shadows it", async () => {
    const app = mount(page(each(btn("(r) => { @s = r.type }"))));
    expect(app.errs).toEqual([]);
    await app.fire(document.getElementById("b"));
    expect(app.get("s")).toBe("click");
  });

  test("a removed row's button does nothing", async () => {
    const app = mount(page(each(btn("() => { @n = @n + 1 }"))));
    expect(app.errs).toEqual([]);
    const el = document.getElementById("b");
    app.set("rows", []);
    expect(el.isConnected).toBe(false);
    await app.fire(el);
    expect(app.get("n")).toBe(0);
  });

  test("a row form's submit is still default-prevented, and the arrow runs", async () => {
    const app = mount(page(each(`<form id="f" onsubmit=\${() => { @n = @n + 1 }}><button>go</button></form>`)));
    expect(app.errs).toEqual([]);
    const ev = await app.fire(document.getElementById("f"), "submit");
    expect(ev.defaultPrevented).toBe(true);
    expect(app.get("n")).toBe(1);
  });

  test("a failed server call stops the handler and is logged once", async () => {
    const app = mount(page(each(btn("() => { @x = netfail(); @y = 1 }"))));
    expect(app.errs).toEqual([]);
    await app.fire(document.getElementById("b"));
    expect(app.get("y")).toBe(0);
    expect(app.logged.length).toBe(1);
    expect(app.logged[0]).toContain("onclick <each> row");
    expect(app.logged[0]).toContain("network down");
  });

  const AFTER_AWAIT = "(e) => { @x = save(); e.preventDefault() }";
  test("`e.preventDefault()` after a server call is refused, as at top level", () => {
    expect(mount(page(btn(AFTER_AWAIT))).errs).toEqual(["E-EVENT-CONTROL-AFTER-AWAIT"]);
    expect(mount(page(each(btn(AFTER_AWAIT)))).errs).toEqual(["E-EVENT-CONTROL-AFTER-AWAIT"]);
  });

  test("E-EVENT-UNBOUND fires for the listener the compiler writes, not for a function value (§34)", () => {
    for (const at of [(b) => b, each]) {
      expect(mount(page(at(btn("() => { hitE(event) }")))).errs).toEqual([]);
      expect(mount(page(at(btn("hitE(event)")))).errs).toEqual(["E-EVENT-UNBOUND"]);
    }
  });
});
