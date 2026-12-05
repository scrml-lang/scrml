// cell-renders-star-s485.test.js — lane s485-cell-renders-star (g-boot-program-cell-renders-star-template-missing-s485).
//
// SPEC §66.5.1: a `renders` clause follows ANY declaration's closer — its own example is a program cell
// (`let <email:string="" …/>` + `renders <input …/>`). §66.6.2: at top level, `<*x/>` is the global shared
// instance of `x` (§66.6.4); two `<*x/>` sites show ONE instance twice.
//
// Before: such a program shape compiled (exit 0, no diagnostic) and the page died at load — `render_v_…` read
// `rt.template("scrml:v~…")`, but no `<template id="scrml:v~…">` was in the page: every own-valued program cell
// is an "outer" cell (lower.scrml outerCells), its declaration is printed by print.scrml constsWithOuter /
// outerCellJs, and both kept only declJs(…).stmts, dropping declJs(…).templates. Now the section returns the
// templates with its statements and printProgram puts them in `<head>` beside every other declaration's.
//
// Every case runs bootstrap-compiled scrml in happy-dom against the bootstrap runtime, and reads the DOM at
// load and after a change. Direction of change: page-dead -> boots; nothing newly accepted or refused.
// (O38 — whether such a declaration ALSO renders at its own site — is open; nothing here depends on it: no case
// asserts a render at the declaration's site, and the printer still prints none there.)

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 120000 });
afterEach(() => { expectNoPageErrors(); });

const ENTRY = "app.scrml";
const GO = `<button class="go" onclick=(@v = "b")>go</button>`;
const V = `let <v:string="a"/>\nrenders <b class="vv">\${@v}${GO}</b>\n`;
const prog = (body) => `<program>\n${body}\n</program>\n`;

const clean = (files) => {
  const r = frontEnd(mods, files, ENTRY);
  expect(r.diags.filter((d) => d.severity === "Error").map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return r;
};

let seq = 0;
async function load(src, extra = []) {
  const r = clean([{ path: ENTRY, src }, ...extra]);
  return loadProgram(r.core, "s485crs-" + seq++);
}

const main = () => {
  const m = document.querySelector("main");
  expect(m).not.toBeNull();
  return m.textContent;
};
const texts = (sel) => [...document.querySelectorAll(sel)].map((e) => e.textContent);
const go = (sel = ".go", i = 0) => click(document.querySelectorAll(sel)[i]);

describe("S485: a program cell with its own `renders`, shown by `<*v/>` — the page boots", () => {
  test("the template is in the page (`<template id=\"scrml:v~…\">`) and `<*v/>` renders the cell's markup", async () => {
    const { out } = await load(prog(`let <v:string="a"/>\nrenders <b class="vv">\${@v}</b>\n<main><*v/></main>`));
    expect(out.html).toMatch(/<template id="scrml:v~[0-9a-f]+"[^>]*><b class="vv"><!----><\/b><\/template>/);
    expect(texts(".vv")).toEqual(["a"]);
    expect(document.querySelector("main > b.vv")).not.toBeNull();
  });

  test("a reactive read of another cell and a write from an event inside the renders (p/inl0)", async () => {
    await load(prog(`let <x:boolean=true/>\nlet <v:string="a"/>\nrenders <b class="vv">\${@v}\${@x}${GO}</b>\n<main><*v/></main>`));
    expect(main()).toBe("atruego");
    go();
    expect(main()).toBe("btruego");
  });

  test("two `<*v/>` sites show ONE instance twice (§66.6.2): a write from one updates both", async () => {
    await load(prog(`${V}<main><*v/><hr/><*v/></main>`));
    expect(texts(".vv")).toEqual(["ago", "ago"]);
    go(".go", 1);
    expect(texts(".vv")).toEqual(["bgo", "bgo"]);
  });

  test("a write from outside the renders updates the `<*v/>` site", async () => {
    await load(prog(`let <v:string="a"/>\nrenders <b class="vv">\${@v}</b>\n<main><*v/><button id="ext" onclick=(@v = "z")>z</button><p id="p">\${@v}</p></main>`));
    expect([texts(".vv"), document.getElementById("p").textContent]).toEqual([["a"], "a"]);
    click(document.getElementById("ext"));
    expect([texts(".vv"), document.getElementById("p").textContent]).toEqual([["z"], "z"]);
  });

  test("inside `if=`: unmounted and re-mounted, the same shared instance", async () => {
    await load(prog(`let <x:boolean=true/>\n${V}<main><div if=@x><*v/></div><button class="t" onclick=(@x = !@x)>t</button></main>`));
    expect(texts(".vv")).toEqual(["ago"]);
    go();
    go(".t");
    expect(texts(".vv")).toEqual([]);
    go(".t");
    expect(texts(".vv")).toEqual(["bgo"]);
  });

  test("inside `<each>`: one shared instance per row, a new row shows it too", async () => {
    await load(prog(`<xs:int[free, append]=([1, 2])/>\n${V}<main><each in=@xs as n><i>\${n}</i><*v/></each><button class="add" onclick={ @xs.append(3); }>add</button></main>`));
    expect(texts(".vv")).toEqual(["ago", "ago"]);
    go();
    expect(texts(".vv")).toEqual(["bgo", "bgo"]);
    go(".add");
    expect(texts(".vv")).toEqual(["bgo", "bgo", "bgo"]);
  });

  test("inside a `<match>` arm", async () => {
    await load(prog(`type Ph:enum = { On, Off }\nlet <ph:Ph=.On/>\n${V}<main><match for=Ph on=@ph><On><*v/></><Off><i>off</i></></match><button class="t" onclick=(@ph = @ph == .On ? .Off : .On)>t</button></main>`));
    expect(main()).toBe("agot");
    go(".t");
    expect(main()).toBe("offt");
    go(".t");
    go();
    expect(main()).toBe("bgot");
  });

  test("a cell renders that uses a component", async () => {
    await load(prog(`<card t:string="c"/>\nrenders <span class="c">[\${t}]</span>\nlet <v:string="a"/>\nrenders <b class="vv">\${@v}<card t=(@v)/>${GO}</b>\n<main><*v/></main>`));
    expect(main()).toBe("a[a]go");
    go();
    expect(main()).toBe("b[b]go");
  });

  test("a cell renders beside a component with its own renders — two templates, no collision", async () => {
    const { out } = await load(prog(`<card t:string="c"/>\nrenders <span class="c">[\${t}]</span>\n${V}<main><card t="1"/><*v/><card t="2"/></main>`));
    expect((out.html.match(/<template id="scrml:(card|v)~/g) ?? []).length).toBe(2);
    expect(main()).toBe("[1]ago[2]");
    go();
    expect(main()).toBe("[1]bgo[2]");
  });

  test("two program cells with renders, a locked one and a derived one", async () => {
    await load(prog(`${V}let <w:int=0/>\nrenders <u class="ww">\${@w}<button class="wgo" onclick=(@w = @w + 1)>w</button></u>\n<k:string="k"/>\nrenders <s class="kk">\${@k}</s>\nlet <n:int=1/>\n<d:int=(@n + 1)/>\nrenders <q class="dd">\${@d}</q>\n<main><*w/><*v/><*k/><*d/><button class="n" onclick=(@n = 5)>n</button></main>`));
    expect(main()).toBe("0wagok2n");
    go();
    go(".wgo");
    go(".n");
    expect(main()).toBe("1wbgok6n");
  });

  test("across files (§9.1 per-file keys): an imported cell `v` with renders and a local `v` — two templates, two instances", async () => {
    const lib = { path: "lib.scrml", src: `export let <v:string="L"/>\nrenders <i class="lv">\${@v}<button class="lgo" onclick=(@v = "M")>lgo</button></i>\n` };
    const { out } = await load(`import * as m from "./lib.scrml";\n` + prog(`${V}<main><*v/><*m.v/><p id="p">\${@m.v}</p></main>`), [lib]);
    const ids = [...out.html.matchAll(/<template id="(scrml:v~[0-9a-f]+)"/g)].map((x) => x[1]);
    expect(ids.length).toBe(2);
    expect(ids[0]).not.toBe(ids[1]);
    expect(main()).toBe("agoLlgoL");
    go();
    go(".lgo");
    expect(main()).toBe("bgoMlgoM");
  });
});
