/**
 * #2335 (SPEC §7.2 "String escapes in logic are JavaScript's (S490)"): a backslash
 * before a character with no escape meaning is that character alone, wherever a
 * logic string stands. Also pins that decoded text (`</script>`, `<!--`) cannot
 * reach an inline `<script>` element of the emitted page unescaped.
 */
import { describe, test, expect, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

import { compileScrml } from "../../src/api.js";
import { run, runServer } from "../../../conformance/adapters/impl1-ts.ts";

afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

function compileFull(source, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "s491-escape-"));
  const file = join(dir, "app.scrml");
  writeFileSync(file, source);
  try {
    const result = compileScrml({ inputFiles: [file], write: false, log: () => {}, ...opts });
    const out = result.outputs?.get(file);
    return {
      html: out?.html ?? "",
      clientJs: out?.clientJs ?? "",
      serverJs: out?.serverJs ?? "",
      errors: (result.errors ?? []).filter((e) => e.severity === "error" || e.severity === undefined),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("#2335 identity escape in a logic string, by position", () => {
  test("the value is JavaScript's in a cell, object, arm, default, ternary, literal, attribute and lift", async () => {
    const r = await run(
      `<program>
  type Err:enum = { Bad, Worse }
  <cell> = "<\\/b>"
  <list> = ["l\\/i"]
  <obj> = { k: "o\\/k" }

  function risky(x)! Err { if (x == "a/b") { fail Err.Bad } return "none" }
  function arm() {
    let r = risky("a\\/b") !{
      | .Bad :> "arm\\/1\\t\\"q\\""
      | .Worse :> "w"
    }
    return r
  }
  function dflt(a = "d\\/e") { return a }
  function tern(c) { return c ? "t\\/1" : "t\\/2" }

<div>
  <p id="cell">\${@cell}</p>
  <p id="obj">\${@obj.k}</p>
  <p id="arm">\${arm()}</p>
  <p id="dflt">\${dflt()}</p>
  <p id="tern">\${tern(true)}\${tern(false)}</p>
  <p id="lit">\${"s\\/t"}</p>
  <p id="same" title=("s\\/t")>\${"s\\/t" == "s/t" ? "eq" : "ne"}</p>
  <ul>\${ for (let i of @list) { lift <li>\${i}\${"x\\/y"}</li> } }</ul>
</div>
</program>
`,
      [],
    );
    const text = (sel) => r.body.querySelector(sel)?.textContent;
    expect(text("#cell")).toBe("</b>");
    expect(text("#obj")).toBe("o/k");
    expect(text("#arm")).toBe('arm/1\t"q"');
    expect(text("#dflt")).toBe("d/e");
    expect(text("#tern")).toBe("t/1t/2");
    expect(text("#lit")).toBe("s/t");
    expect(text("#same")).toBe("eq");
    expect(r.body.querySelector("#same").getAttribute("title")).toBe("s/t");
    expect(text("li")).toBe("l/ix/y");
  });
});

describe("#2335 decoded text cannot close an inline <script>", () => {
  const PAYLOAD = "<\\/script><\\!--";
  const VALUE = "</script><!--";

  const CLIENT = `<program>
  <msg> = "${PAYLOAD}"
  function f() { return "${PAYLOAD}" }
  <p id="a">\${f()}</p>
  <p id="b">\${@msg}</p>
  <p id="c">\${"<\\/script>"}</p>
</program>
`;

  for (const [name, opts] of [["default", {}], ["embedRuntime", { embedRuntime: true }], ["esm", { moduleFormat: "esm" }]]) {
    test(`${name}: every emitted <script> is external and empty`, () => {
      const { html, clientJs, errors } = compileFull(CLIENT, opts);
      expect(errors).toEqual([]);
      expect(clientJs).toContain(JSON.stringify(VALUE));
      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
      expect(scripts.length).toBeGreaterThan(0);
      for (const [, attrs, body] of scripts) {
        expect(attrs).toMatch(/\ssrc="/);
        expect(body).toBe("");
      }
      // The statically folded literal is markup text, so it is entity-encoded.
      expect(html).toContain("&lt;/script&gt;");
      expect(html.match(/<\/script>/g).length).toBe(scripts.length);
    });
  }

  // Two callable-init server cells: the shape whose loads are seeded into the page.
  test("the SSR state seed keeps the value and holds no raw `<`", async () => {
    const r = await runServer(
      `<program db="sqlite:./app.db">
<schema>
  ?{\`CREATE TABLE notes (id INTEGER PRIMARY KEY, v TEXT)\`}
</schema>
<db src="app.db" tables="notes"></db>
\${
  server function load() {
    let rows = ?{\`SELECT * FROM notes\`}.all()
    return rows.map(r => ({ id: r.id, v: "${PAYLOAD}" }))
  }
  server function count() { return ?{\`SELECT * FROM notes\`}.all().length }
  <notes server> = load()
  <total server> = count()
}
<main><b>\${@total}</b><ul><each in=@notes key=@.id as n><li>\${n.v}</li></each></ul></main>
</program>
`,
      { serverDb: { notes: [{ id: 1, v: "row" }] }, ssr: true },
    );
    const seed = r.firstPaint.match(/<script type="application\/json" id="__scrml_ssr_state">([\s\S]*?)<\/script>/);
    expect(seed).not.toBeNull();
    expect(seed[1]).not.toContain("<");
    // The first `</script>` really is the end of the block: the text before it is whole JSON.
    expect(JSON.parse(seed[1]).notes[0].v).toBe(VALUE);
    expect(r.body.querySelector("li").textContent).toBe(VALUE);
  });
});

// Fix round r1: a literal decoded at one site and kept raw at another is two different
// values, so each test writes the SAME literal at two sites and compares them.
const fnProgram = (decls, body) =>
  `<program>\n ${decls}\n function v() { ${body} }\n<p id="o">\${v()}</p>\n</program>\n`;
const formProgram = (validator, value) =>
  `<program>\n <f>\n  <a ${validator}> = ${value}\n </f>\n<p id="o">\${@f.a.isValid}</p>\n</program>\n`;
const shown = async (source, input = []) => (await run(source, input)).body.querySelector("#o")?.textContent;

describe("#2335 r1: the same literal is the same value at two sites", () => {
  const LITERALS = [
    `"ab"`, String.raw`"a\/b"`, String.raw`'a\/b'`, String.raw`"a\qb"`, String.raw`"a\nb"`,
    String.raw`"a\"b"`, String.raw`"\x41b"`, String.raw`"a\\b"`,
  ];
  const SITES = {
    "index write / index read": (l) => fnProgram("<m> = {}", `@m[${l}] = 1\n return @m[${l}] == 1`),
    "index write / key in a variable": (l) => fnProgram("<m> = {}", `let k = ${l}\n @m[${l}] = 1\n return @m[k] == 1`),
    "key in a variable / index read": (l) => fnProgram("<m> = {}", `let k = ${l}\n @m[k] = 1\n return @m[${l}] == 1`),
    "object-literal key / index write": (l) =>
      fnProgram(`<m> = { ${l}: 1 }`, `@m[${l}] = 2\n return Object.keys(@m).length == 1`),
    "nested path": (l) => fnProgram("<m> = { x: {} }", `@m.x[${l}] = 1\n return @m.x[${l}] == 1`),
    "path through the key": (l) =>
      fnProgram("<m> = {}", `@m[${l}] = { y: 1 }\n @m[${l}].y = 2\n return @m[${l}].y == 2`),
    "compound write": (l) => fnProgram("<m> = {}", `@m[${l}] = 1\n @m[${l}] += 1\n return @m[${l}] == 2`),
    "increment": (l) => fnProgram("<m> = {}", `@m[${l}] = 1\n @m[${l}]++\n return @m[${l}] == 2`),
    "delete": (l) => fnProgram("<m> = {}", `@m[${l}] = 1\n delete @m[${l}]\n return @m[${l}] is not`),
    "array mutation under the key": (l) =>
      fnProgram("<m> = {}", `@m[${l}] = [1]\n @m[${l}].push(2)\n return @m[${l}].length == 2`),
    "default= / logic": (l) => fnProgram(`<c default=${l}> = "x"`, `reset(@c)\n return @c == ${l}`),
    "match arm / scrutinee": (l) => fnProgram("", `let s = ${l}\n return match s { ${l} :> true, _ :> false }`),
    "literal type / value": (l) => fnProgram(`<c>: ${l} | "c" = ${l}`, `return @c == ${l}`),
    "refinement oneOf / value": (l) => fnProgram(`<c>: string.oneOf([${l}, "c"]) = ${l}`, `return @c == ${l}`),
    "eq() / value": (l) => formProgram(`eq(${l})`, l),
    "oneOf() / value": (l) => formProgram(`oneOf([${l}, "c"])`, l),
  };
  for (const [name, program] of Object.entries(SITES)) {
    test(name, async () => {
      const got = {};
      for (const l of LITERALS) got[l] = await shown(program(l));
      expect(got).toEqual(Object.fromEntries(LITERALS.map((l) => [l, "true"])));
    }, 30000);
  }

  test("an inline message override is decoded", () => {
    const { clientJs } = compileFull(formProgram(String.raw`req("no\/pe")`, `""`));
    expect(clientJs).toContain('"no/pe"');
  });
});

// §55.1 takes a regex literal; a STRING argument keeps its backslashes, because the forms
// below work only that way (g-impl1-pattern-string-argument-keeps-raw-escapes-s491).
describe('#2335 r1: pattern("…") keeps its raw regex text', () => {
  test("the rendered input's pattern attribute; the message beside it is decoded", () => {
    const { html, clientJs, errors } = compileFull(String.raw`<program>
<b pattern("^\d+\/$", "no\/pe")> = <input type="text"/>
<div><b/></div>
</program>
`);
    expect(errors).toEqual([]);
    expect(html).toContain(String.raw`pattern="^\d+\/$"`);
    expect(clientJs).toContain('"no/pe"');
  });

  test('the "/re/" form validates', async () => {
    expect(await shown(formProgram(String.raw`pattern("/^\d+$/")`, `"123"`))).toBe("true");
    expect(await shown(formProgram(String.raw`pattern("/^\d+$/")`, `"ddd"`))).toBe("false");
  });
});

// The same rule wherever a declaration's text is collected (r2): each program is run with a
// value the regex accepts and one that only the decoded text `^d+$` would accept.
describe('#2335 r2: pattern("/re/") in a declaration keeps its raw regex text', () => {
  const PATTERN = String.raw`pattern("/^\d+$/")`;
  const IMPORT = "import { formFor } from 'scrml:data'";
  const formFor = (decls, value) => `<program>
${decls}
\${ function go() { @si.a = "${value}" } }
<formFor for=Si/>
<button id="b" onclick=go()>x</button><p id="o">\${@si.isValid}</p>
</program>
`;
  const DECLS = {
    "struct field": `\${ ${IMPORT}\n type Si:struct = { a: string ${PATTERN} } }`,
    "struct field, single quotes, after other validators":
      `\${ ${IMPORT}\n type Si:struct = { a: string req length(>=2) pattern('/^\\d+$/', "digits") } }`,
    "struct field, spaced call, multi-line body":
      `\${ ${IMPORT}\n type Si:struct = {\n  a: string pattern ( "/^\\d+$/" )\n } }`,
    "type:struct form": `\${ ${IMPORT}\n type:struct Si { a: string ${PATTERN} } }`,
    "exported type": `\${ ${IMPORT}\n export type Si:struct = { a: string ${PATTERN} } }`,
    "type outside ${ }": `type Si:struct = { a: string ${PATTERN} }\n\${ ${IMPORT} }`,
    "type after raw-text markup": `\${ const X = <pre>a b</pre>\n ${IMPORT}\n type Si:struct = { a: string ${PATTERN} } }`,
  };
  for (const [name, decls] of Object.entries(DECLS)) {
    test(name, async () => {
      const steps = [{ click: "#b" }, { wait: "settle" }];
      expect(await shown(formFor(decls, "123"), steps)).toBe("true");
      expect(await shown(formFor(decls, "ddd"), steps)).toBe("false");
    }, 30000);
  }

  // A refinement takes only a regex literal, so these are refused; the text is still the author's.
  const ANNOTATIONS = {
    "cell": `<a>: string(${PATTERN}) = "1"`,
    "parameter": `\${ function f(a: string(${PATTERN})) { return a } }`,
    "return type": `\${ function f() -> string(${PATTERN}) { return "1" } }`,
    "server function parameter": `\${ server function f(a: string(${PATTERN})) { return a } }`,
    "channel cell": `<channel name="c" topic="t">\n<m>: string(${PATTERN}) = "1"\n</channel>`,
  };
  for (const [name, decl] of Object.entries(ANNOTATIONS)) {
    test(`refinement, ${name}`, () => {
      const { errors } = compileFull(`<program>\n${decl}\n</program>\n`);
      const refusal = errors.find((e) => e.code === "E-CONTRACT-002");
      expect(refusal?.message).toContain(String.raw`^\\d+$`);
    });
  }

  test("a user's own function named pattern takes an ordinary logic string", async () => {
    const OWN = "${ function pattern(x) { return x }\n function g(a = pattern(\"a\\db\")) { return a } }";
    const BODIES = [
      `return pattern("a\\db") == "adb"`,
      `return g() == "adb"`,
      `@xs.push(pattern("a\\db"))\n return @xs[0] == "adb"`,
    ];
    for (const body of BODIES) {
      expect([body, await shown(fnProgram(`${OWN}\n <xs> = []`, body))]).toEqual([body, "true"]);
    }
  });

  test("other validators in a struct field are decoded", async () => {
    const decls = `\${ ${IMPORT}\n type Si:struct = { a: string eq("a\\/b") } }`;
    expect(await shown(formFor(decls, "a/b"), [{ click: "#b" }, { wait: "settle" }])).toBe("true");
  });
});

// The block-body pass before the splitter breaks a regex at its `;` (`/^\d+; $/`). Such an arm
// is refused, as before #2335; accepting it would run the broken regex.
describe("#2335 r2: a !{} arm whose regex holds a `;` is refused, not miscompiled", () => {
  const arm = (text) => `<program>
 type E:enum = { Bad }
 function f()! E { if (true) { fail E.Bad }
 return true }
 function v(q) {
  let n = 1
  ${text}
  return "no"
 }
<p id="o">\${v("12;")}</p>
</program>
`;
  const REFUSED = {
    "block, let": String.raw`f() !{ .Bad :> { let w = /^\d+;$/.test(q); return w } }`,
    "block, return": String.raw`f() !{ .Bad :> { return /^\d+;$/.test(q) } }`,
    "beside a string holding a bracket": String.raw`f() !{ .Bad :> { let s = "("; let w = /^\d+;$/.test(q); return w } }`,
    "beside a string holding a `;`": String.raw`f() !{ .Bad :> { let s = "a;b"; let w = /^\d+;$/.test(q); return w } }`,
  };
  for (const [name, text] of Object.entries(REFUSED)) {
    test(name, () => {
      expect(compileFull(arm(text)).errors.map((e) => e.code)).toContain("E-CODEGEN-INVALID-LOGIC");
    });
  }

  test("a regex without a `;` runs", async () => {
    expect(await shown(arm(String.raw`f() !{ .Bad :> { let w = /^\d+\D$/.test(q); return w } }`))).toBe("true");
  });
});

describe("#2335 r1: a string in a !{} arm", () => {
  // Characters a later stage could read as arm structure, spelled raw and escaped.
  const VALUES = [
    [`"a;b"`, "a;b"], [String.raw`"a\x3bb"`, "a;b"], [String.raw`"a\u003bb"`, "a;b"],
    [String.raw`"a\x7bb"`, "a{b"], [String.raw`"a\x7db"`, "a}b"], [String.raw`"a)b(\x5b"`, "a)b(["],
    [`"a|b"`, "a|b"], [`"a :> b"`, "a :> b"], [String.raw`"a\nb"`, "a\nb"],
    [String.raw`"a\"b;"`, 'a"b;'], [String.raw`"return\/; x"`, "return/; x"], [String.raw`"a \x2f\x2f b"`, "a // b"],
    ["`a;b`", "a;b"],
  ];
  const ARMS = {
    "| .V": (s) => `let r = f(1) !{\n | .Bad :> ${s}\n | .Oth :> "w" }\n return r`,
    "pipe-less .V": (s) => `let r = f(1) !{ .Bad :> ${s}, .Oth :> "w" }\n return r`,
    "::V": (s) => `let r = f(1) !{ ::Bad :> ${s}\n ::Oth :> "w" }\n return r`,
    "short form": (s) => `let r = f(1) !{ Bad => ${s}\n Oth => "w" }\n return r`,
    "wildcard": (s) => `let r = f(1) !{ _ :> ${s} }\n return r`,
    "leave": (s) => `f(1) !{ _ :> return ${s} }\n return "no"`,
    "block": (s) => `let q = ""\n f(1) !{ _ :> { q = ${s}; return q } }\n return "no"`,
    "nested handler": (s) => `let r = f(1) !{ _ :> { let k = f(1) !{ _ :> ${s} }\n k } }\n return r`,
  };
  const F = ` type E:enum = { Bad, Oth }\n function f(x)! E { if (x == 1) { fail E.Bad }\n return "ok" }\n`;
  for (const [name, arm] of Object.entries(ARMS)) {
    test(`${name}: the value is the literal's`, async () => {
      for (const [src, value] of VALUES) {
        const got = await shown(
          `<program>\n${F} function v() { ${arm(src)} }\n<p id="o">\${JSON.stringify(v())}</p>\n</program>\n`,
        );
        expect([src, got]).toEqual([src, JSON.stringify(value)]);
      }
    }, 30000);
  }

  test("a cell write followed by a leave, in a block arm", async () => {
    const source = `<program>\n${F} <m> = "init"\n` +
      ` function v() { f(1) !{ _ :> { @m = "a;b\\x7b"; return } }\n @m = "no" }\n` +
      `<button id="b" onclick=v()>g</button><p id="o">\${@m}</p>\n</program>\n`;
    expect(await shown(source, [{ click: "#b" }, { wait: "settle" }])).toBe("a;b{");
  });
});
