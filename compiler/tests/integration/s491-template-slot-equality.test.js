/**
 * S491 — SPEC §45.1: "`==` is scrml's sole equality operator. It performs structural
 * value comparison. There is no `===`. There is no coercion." §45.4 gives the lowering.
 *
 * g-impl1-client-template-slot-equality-is-js-loose-s491: a client template literal with
 * no `@` / `.variant` in it, and a quoted attribute template, shipped `==` in the slot text
 * unlowered, so `==` inside `${…}` ran as JavaScript's coercing `==`: "1" == 1 was true
 * and two equal structs were unequal.
 *
 * Every program is compiled to disk and the emitted files are RUN (happy-dom, with the
 * tree-shaken runtime the compiler emitted, so a missing helper is a ReferenceError).
 * The property: a slot gives the value the same expression gives outside a template, except
 * for two absent values, one JS `null` and one JS `undefined`: both are `not` (§42.9), a slot
 * finds them equal, and outside a slot they are not (g-impl1-not-variable-vs-js-undefined-logs-in-s471).
 */
import { describe, test, expect, afterAll } from "bun:test";
import { writeFileSync, mkdtempSync, mkdirSync, rmSync, readdirSync, readFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { pathToFileURL } from "url";
import { compileScrml } from "../../src/api.js";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const dirs = [];
afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function build(src, name = "app") {
  const dir = mkdtempSync(join(tmpdir(), "s491-slot-"));
  dirs.push(dir);
  const outDir = join(dir, "dist");
  mkdirSync(outDir, { recursive: true });
  const file = join(dir, `${name}.scrml`);
  writeFileSync(file, src);
  const result = compileScrml({ inputFiles: [file], write: true, outputDir: outDir, log: () => {} });
  const errors = (result.errors ?? []).filter((e) => (e.severity ?? "error") === "error");
  expect(errors.map((e) => `${e.code}: ${e.message}`)).toEqual([]);
  const read = (f) => (existsSync(join(outDir, f)) ? readFileSync(join(outDir, f), "utf8") : "");
  const runtimeFile = readdirSync(outDir).find((f) => /^scrml-runtime\..*\.js$/.test(f));
  return {
    outDir,
    clientJs: read(`${name}.client.js`),
    serverJs: read(`${name}.server.js`),
    runtimeJs: runtimeFile ? read(runtimeFile) : "",
    html: read(`${name}.html`),
  };
}

async function run(src, drive) {
  const { clientJs, runtimeJs, html } = build(src);
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
  GlobalRegistrator.register();
  try {
    const g = globalThis;
    const bodyHtml = (/<body[^>]*>([\s\S]*)<\/body>/i.exec(html) ?? [null, html])[1];
    g.document.body.innerHTML = bodyHtml.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    (0, eval)("(function () {\n" + runtimeJs + "\n" + clientJs + "\n})();");
    g.document.dispatchEvent(new g.Event("DOMContentLoaded", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    const el = (sel) => g.document.querySelector(sel);
    return await drive({
      g,
      text: (sel) => el(sel)?.textContent?.trim() ?? null,
      attr: (sel, a) => el(sel)?.getAttribute(a) ?? null,
      click: async (sel) => { el(sel).click(); await new Promise((r) => setTimeout(r, 10)); },
    });
  } finally {
    if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
  }
}

const S = "${";

describe("S491 — `==` in a client template slot (§45.4)", () => {
  // [label, left, right, equal?]
  const PAIRS = [
    ["number / numeric string", "1", '"1"', false],
    ["same number", "1", "1", true],
    ["same string", '"a"', '"a"', true],
    ["0 / empty string", "0", '""', false],
    ["0 / false", "0", "false", false],
    ["true / 1", "true", "1", false],
    ["booleans", "true", "true", true],
    ["absent / absent", "not", "not", true],
    ["absent / 0", "not", "0", false],
    ["equal structs", "{ a: 1, b: \"x\" }", "{ a: 1, b: \"x\" }", true],
    ["unequal structs", "{ a: 1 }", "{ a: 2 }", false],
    ["equal arrays", "[1, 2]", "[1, 2]", true],
    ["unequal arrays", "[1, 2]", "[1, 3]", false],
    ["array / its string", "[1]", '"1"', false],
    ["unit variants", "C.Red", "C.Red", true],
    ["unequal variants", "C.Red", "C.Blue", false],
    ["payload variants", "C.Pay(1)", "C.Pay(1)", true],
    ["unequal payloads", "C.Pay(1)", "C.Pay(2)", false],
  ];

  test("each operand kind: slot === outside === §45.4", async () => {
    const calls = PAIRS.map(([, l, r], i) =>
      `<p id="s${i}">${S}slot(${l}, ${r})}</p><p id="o${i}">${S}outside(${l}, ${r})}</p>`).join("\n");
    await run(`<program>
type C:enum = { Red, Blue, Pay(n: number) }
<tick> = 0
function slot(x, y) { return \`${S}x == y}/${S}x != y}/${S}x == y ? "E" : "N"}\` }
function outside(x, y) {
  const eq = x == y
  const ne = x != y
  const w = x == y ? "E" : "N"
  return "" + eq + "/" + ne + "/" + w
}
<p>${S}@tick}</p>
${calls}
</program>`, async ({ text }) => {
      for (let i = 0; i < PAIRS.length; i++) {
        const [label, , , eq] = PAIRS[i];
        expect([label, text(`#s${i}`)]).toEqual([label, text(`#o${i}`)]);
        expect([label, text(`#s${i}`)]).toEqual([label, eq ? "true/false/E" : "false/true/N"]);
      }
    });
  });

  test("nested functions, arrows, block arrows, function expressions, nested and tagged templates", async () => {
    await run(`<program>
<s> = "1"
function f(x) {
  function g(y) { return \`${S}y == x}\` }
  const h = (z) => \`${S}z == x}\`
  const k = function(z) { return \`${S}z == x}\` }
  const a = [1].map(i => \`${S}i == x}\`).join()
  const b = [1].map(i => { return \`${S}i == x}\` }).join()
  const c = \`${S}[1, "1"].filter(i => i == x).length}\`
  const d = \`${S}\`${S}x == 1}\`}\`
  const e = String.raw\`${S}x == 1}\`
  if (\`${S}x == 1}\` == "true") { return "LOOSE" }
  return [g(1), h(1), k(1), a, b, c, d, e].join("|")
}
<p id="r">${S}f(@s)}</p>
</program>`, async ({ text }) => {
      expect(text("#r")).toBe("false|false|false|false|false|1|false|false");
    });
  });

  test("content that only looks like `==` is unchanged", async () => {
    await run(`<program>
<s> = "1"
function f(x) { return \`a == b != c \\${S}x == 1} \\\`==\\\` ${S}"p == q" + x} ${S}'r != s'} ${S}/==/.test("==")} ${S}x /* a == b */}\` }
function t(x) { return String.raw\`a == b\\n${S}x}\` }
<p id="f">${S}f(@s)}</p><p id="t">${S}t(@s)}</p>
<p id="q" title="a == b != c ${S}'p == q' + @s} == ${S}/==/.test('==')}">x</p>
</program>`, async ({ text, attr }) => {
      expect(text("#f")).toBe("a == b != c ${x == 1} `==` p == q1 r != s true 1");
      expect(text("#t")).toBe("a == b\\n1");
      expect(attr("#q", "title")).toBe("a == b != c p == q1 == true");
    });
  });

  test("the text round the comparison is kept: grouping parentheses, an immediately called arrow, `is` / `not`", async () => {
    await run(`<program>
type C:enum = { Red, Blue }
<s> = 3
<c>: C = C.Red
function mask(n) { return \`${S}(n & 1) == 1}/${S}(n & 1) == 0 ? "even" : "odd"}\` }
function tern(n) { return \`${S}n - 1 == (n > 9 ? 1 : 2)}\` }
function coal(n) { return \`${S}(n ?? 0) == 3}\` }
function iife(n) { return \`${S}(() => { return n == "3" })()}\` }
function is(c, n) { return \`${S}(c is .Red) == (n == 3)}/${S}n is not}\` }
<p id="r">${S}[mask(@s), tern(@s), coal(@s), iife(@s), is(@c, @s)].join("|")}</p>
</program>`, async ({ text }) => {
      expect(text("#r")).toBe("true/odd|true|true|false|true/false");
    });
  });

  test("a template with no cell read nested in one that has one", async () => {
    await run(`<program>
<s> = "1"
function f(x) { return \`${S}@s}-${S}\`${S}x == 1}\`}\` }
<p id="r">${S}f(@s)}</p>
</program>`, async ({ text }) => { expect(text("#r")).toBe("1-false"); });
  });
});

describe("S491 — `==` in a quoted attribute template (§45.4)", () => {
  test("first write and re-run: title, class, style, value, href; structs; `!=`", async () => {
    await run(`<program>
type P:struct = { a: number }
<s> = "1"
<p>: P = { a: 1 }
<q>: P = { a: 1 }
<p id="t" title="t${S}@s == 1}" class="c${S}@s == 1 ? 'A' : 'B'}" style="width: ${S}@s != 1 ? 2 : 1}px">x</p>
<p id="u" title="${S}@p == @q}/${S}@p != @q}/${S}@p == { a: 1 }}">x</p>
<input id="i" value="${S}@s == 1}"/>
<a id="h" href="/x/${S}@s == 1}">l</a>
<button id="b" onclick=${S}@s = "2"}>b</button>
<button id="c" onclick=${S}@q = { a: 2 }}>c</button>
</program>`, async ({ g, attr, click }) => {
      const read = () => [attr("#t", "title"), attr("#t", "class"), attr("#t", "style"), attr("#u", "title"), g.document.querySelector("#i").value, attr("#h", "href")];
      expect(read()).toEqual(["tfalse", "cB", "width: 2px", "true/false/true", "false", "/x/false"]);
      await click("#b");
      await click("#c");
      expect(read()).toEqual(["tfalse", "cB", "width: 2px", "false/true/true", "false", "/x/false"]);
    });
  });

  test("an attribute template that is the page's only `==` ships the helper", async () => {
    await run(`<program>\n<s> = "1"\n<p id="t" title="t${S}@s == 1}">x</p>\n</program>`,
      async ({ attr }) => { expect(attr("#t", "title")).toBe("tfalse"); });
  });
});

describe("S491 — two absent values in a slot are equal, whichever JS value holds them (§42.9)", () => {
  const PRE = `type U:struct = { name: string, nick: string | not }
type R:struct = { id: number }
<m>: [string: number] = ["a": 1]
<sel>: number | not = not
<u>: { a: number } | not = not
<xs>: R[] = [{ id: 1 }]
<p>: U = { name: "a" }
<q>: U = { name: "b", nick: not }`;

  test("attribute slots", async () => {
    const SIDES = [
      "@m['zz'] == @sel", "@sel == @m['zz']", "@u?.a == @sel", "@p.nick == @q.nick", "@xs[5] == @sel",
      "@xs.find(x => x.id == 9) == @sel", "(@m['zz'] || @sel) == @sel", "(@u && @u.a) == @m['zz']",
      "(@sel ? 1 : @m['zz']) == @sel", "(@m['zz'] ?? @sel) == @u?.a", "@p.name.none == @sel",
    ];
    await run(`<program>
${PRE}
${SIDES.map((x, i) => `<p id="a${i}" title="${S}${x}}/${S}${x.replace(/ == (?=[^=]*$)/, " != ")}}">x</p>`).join("\n")}
</program>`, async ({ attr }) => {
      for (let i = 0; i < SIDES.length; i++) expect([SIDES[i], attr(`#a${i}`, "title")]).toEqual([SIDES[i], "true/false"]);
    });
  });

  test("function slots", async () => {
    await run(`<program>
${PRE}
function same(a, b) { return \`${S}a == b}/${S}a != b}\` }
function key(m: [string: number], k: string, v) { return \`${S}m[k] == v}/${S}m[k] != v}\` }
function field(a: U, b: U) { return \`${S}a.nick == b.nick}/${S}a.nick != b.nick}\` }
function find(xs, v) { return \`${S}xs.find(x => x.id == 9) == v}/${S}xs.find(x => x.id == 9) != v}\` }
function chain(u, v) { return \`${S}u?.a == v}/${S}u?.a != v}\` }
function prim(a, b) { return \`${S}a.name == b.name}/${S}a.length != b.length}\` }
<p id="r">${S}[same(not), same(@sel, @xs[5]), key(@m, "zz", @sel), field(@p, @q), find(@xs, @sel), chain(@u, @sel), prim({}, { name: not, length: not })].join("|")}</p>
</program>`, async ({ text }) => {
      expect(text("#r")).toBe(Array(7).fill("true/false").join("|"));
    });
  });

  test("an absent value against 0, \"\", false, NaN is unequal; operands run once, in order", async () => {
    await run(`<program>
${PRE}
<zero> = 0
<empty> = ""
<no> = false
function f(a, xs) { return xs.map(x => \`${S}a == x}${S}x == a}${S}a != x}\`).join("|") }
function miss(xs) { return xs[9] }
function once() {
  let log = []
  const at = (n) => { log.push(n); return not }
  const t = \`${S}at(1) == at(2)}\`
  return t + log.join("")
}
<p id="n">${S}f(@sel, [0, "", false, 0 / 0])}</p>
<p id="u">${S}f(miss(@xs), [0, "", false, 0 / 0])}</p>
<p id="o">${S}once()}</p>
<p id="a" title="${S}@m['zz'] == @zero}${S}@m['zz'] == @empty}${S}@m['zz'] == @no}${S}@sel == @zero}${S}@m['zz'] == 0 / 0}">x</p>
</program>`, async ({ text, attr }) => {
      const each = Array(4).fill("falsefalsetrue").join("|");
      expect([text("#n"), text("#u")]).toEqual([each, each]);
      expect(text("#o")).toBe("true12");
      expect(attr("#a", "title")).toBe("falsefalsefalsefalsefalse");
    });
  });
});

describe("S491 — hosts", () => {
  test("<each> row, lift row, component, engine body, match arm, when body, handler", async () => {
    await run(`<program>
type M:enum = { Idle, Run }
type C:enum = { Red, Pay(n: number) }
<s> = "1"
<out> = ""
<w> = ""
<rows> = [1]
<c>: C = C.Pay(1)
function row(r) { return \`${S}r == "1"}\` }
const Card = <div id="card" class="k${S}label == '1' ? 'Y' : 'N'}" props={ label: number }>${S}\`${S}label == "1"}\`}</div>
when @s changes { const q = @s; @w = \`w${S}q == 2}\` }
<ul id="e"><each in=@rows as r><li title="t${S}r == '1'}" onclick=${S} @out = \`h${S}r == "1"}\` }>${S}\`${S}r == "1"}\`}-${S}row(r)}</li></each></ul>
<ul id="l">${S} for (let r of @rows) { lift <li title="t${S}r == '1'}">${S}\`${S}r == "1"}\`}-${S}row(r)}</li> } }</ul>
<Card label=${S}1}/>
<engine for=M initial=.Idle>
<Idle rule=.Run><p id="en" title="t${S}@s == 1}">${S}row(1)}</p></>
<Run><p>run</p></>
</>
<match for=C on=@c>
<Red><p>r</p></>
<Pay(n)><p id="ma" title="t${S}n == '1'}">${S}row(n)}</p></>
</match>
<button id="b" onclick=${S}@s = "2"}>b</button><p id="w">${S}@w}</p><p id="out">${S}@out}</p>
</program>`, async ({ text, attr, click }) => {
      expect([text("#e li"), attr("#e li", "title")]).toEqual(["false-false", "tfalse"]);
      expect([text("#l li"), attr("#l li", "title")]).toEqual(["false-false", "tfalse"]);
      expect([text("#card"), attr("#card", "class")]).toEqual(["false", "kN"]);
      expect([text("#en"), attr("#en", "title")]).toEqual(["false", "tfalse"]);
      expect([text("#ma"), attr("#ma", "title")]).toEqual(["false", "tfalse"]);
      await click("#e li");
      expect(text("#out")).toBe("hfalse");
      await click("#b");
      expect(text("#w")).toBe("wfalse");
    });
  });

  test("library module: helper ships with the module", async () => {
    const { outDir } = build(`${S}
  export function f(x, y) { return \`${S}x == y}/${S}x != y}\` }
  export fn g(x, y) { return \`${S}x == y}\` }
  export const h = (x, y) => \`${S}x == y}\`
}
`, "lib");
    const mod = await import(pathToFileURL(join(outDir, "lib.js")).href);
    expect([mod.f("1", 1), mod.f({ a: 1 }, { a: 1 }), mod.g("1", 1), mod.g([1], [1]), mod.h("1", 1)])
      .toEqual(["false/true", "true/false", "false", "true", "false"]);
  });

  test("server function: already strict, unchanged", () => {
    const { serverJs } = build(`<program>
<out> = ""
server function g1(x) { return \`${S}x == 1}/${S}x != 1}\` }
function h() { @out = g1("1") }
<button onclick=h()>a</button><p>${S}@out}</p>
</program>`);
    expect(serverJs).toContain("return `${_scrml_structural_eq(x, 1)}/${!_scrml_structural_eq(x, 1)}`;");
  });
});

describe("S491 — seeded differential: slot against the same expression outside", () => {
  test("120 generated comparisons, function slots and attribute slots", async () => {
    let seed = 491;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const pick = (xs) => xs[rnd(xs.length)];
    const NAMES = ["s", "n", "z", "e", "t", "p", "q", "l", "k"];
    const LITS = ["1", "0", "2", "'1'", "''", "'a'", "true", "false", "{ a: 1 }", "[1, 2]", "[]"];
    const operand = () => {
      switch (rnd(8)) {
        case 0: case 1: case 2: return pick(NAMES);
        case 3: case 4: return pick(LITS);
        case 5: return pick(["p.a", "q.a", "l.length", "l[0]", "p.none"]);
        case 6: return `${pick(["n", "z", "1"])} + ${pick(["n", "'x'", "1"])}`;
        default: return `[${pick(NAMES)}]`;
      }
    };
    const cmp = () => {
      let l = operand();
      // The cells are named apart from the parameters (`cs` / `s`): E-EQ-001 reads a parameter by
      // a same-named cell's type.
      // A literal on the left of a literal is a compile-time E-EQ-001, not a run-time question.
      const r = operand();
      if (!/[a-z]/.test(l.replace(/true|false|'a'|\{ a: 1 \}/g, ""))) l = pick(NAMES);
      return `${l} ${pick(["==", "!="])} ${r}`;
    };
    const expr = () => {
      switch (rnd(5)) {
        case 0: return `(${cmp()}) == (${cmp()})`;
        case 1: return `(${cmp()}) && (${cmp()})`;
        case 2: return `(${cmp()}) ? 'Y' : 'N'`;
        case 3: return `!(${cmp()})`;
        default: return cmp();
      }
    };
    const N = 120;
    const exprs = Array.from({ length: N }, expr);
    const cells = (x) => x.replace(/'[^']*'|(?<![\w.])(?:s|n|z|e|t|p|q|l|k)(?![\w:])/g, (m) => (m[0] === "'" ? m : `@c${m}`));
    const args = NAMES.map((n) => `@c${n}`).join(", ");
    const src = `<program>
<cs> = "1"
<cn> = 1
<cz> = 0
<ce> = ""
<ct> = true
<cp> = { a: 1 }
<cq> = { a: 1 }
<cl> = [1, 2]
<ck> = [1, 2]
${exprs.map((x, i) => `function f${i}(${NAMES.join(", ")}) { return \`${S}${x}}\` }
function o${i}(${NAMES.join(", ")}) {
  const v = ${x}
  return "" + v
}`).join("\n")}
${exprs.map((x, i) => `<p id="f${i}" title="${S}${cells(x)}}">${S}f${i}(${args})}</p><p id="o${i}">${S}o${i}(${args})}</p>`).join("\n")}
</program>`;
    await run(src, async ({ text, attr }) => {
      const bad = [];
      const seen = new Set();
      for (let i = 0; i < N; i++) {
        const want = text(`#o${i}`);
        seen.add(want);
        if (text(`#f${i}`) !== want) bad.push(`function ${exprs[i]}: ${text(`#f${i}`)} want ${want}`);
        if (attr(`#f${i}`, "title") !== want) bad.push(`attribute ${exprs[i]}: ${attr(`#f${i}`, "title")} want ${want}`);
      }
      expect(bad).toEqual([]);
      expect([...seen].sort()).toEqual(["N", "Y", "false", "true"]);
    });
  }, 60000);
});
