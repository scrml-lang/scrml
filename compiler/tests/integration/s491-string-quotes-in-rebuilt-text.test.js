/**
 * g-destructure-string-default-loses-quotes-s465 +
 * g-impl1-index-write-computed-key-loses-quotes-s491 — an expression the builder
 * rebuilds from token text keeps its string / template delimiters. Every expectation
 * is the value the RUNNING program computes; the oracle is what JavaScript computes.
 */
import { describe, test, expect, afterAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

import { compile, run, runServer } from "../../../conformance/adapters/impl1-ts.ts";

afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

const errorsOf = (src) => {
  const r = compile(src);
  return r.codes.filter((c) => r.byCode[c] === "error");
};

/** Run `body` as a client function's body (`user` / `k` / `i` are in scope); its text. */
const clientSource = (body) => `<program>
  <m> = {}
  <on> = true
  function f() {
    const user = "admin"
    const k = 7
    let i = 1
    ${body}
  }
<p id="o">\${f()}</p>
</program>
`;

async function client(body) {
  const src = clientSource(body);
  expect(errorsOf(src)).toEqual([]);
  return (await run(src, [])).body.querySelector("#o").textContent;
}

/** The same body in a server function. */
const serverSource = (body) => `<program db="sqlite:./app.db">
<schema>
  ?{\`CREATE TABLE n (id INTEGER PRIMARY KEY, v TEXT)\`}
</schema>
<db src="app.db" tables="n"></db>
\${
  server function f() {
    let rows = ?{\`SELECT * FROM n\`}.all().length
    const user = "admin"
    const k = 7
    let i = 1
    ${body}
  }
  <r server> = f()
}
<main><p id="o">\${@r}</p></main>
</program>
`;

async function server(body) {
  const src = serverSource(body);
  expect(errorsOf(src)).toEqual([]);
  const r = await runServer(src, { serverDb: { n: [{ id: 1, v: "row" }] } });
  return r.body.querySelector("#o").textContent;
}

// [name, body, value]
const DEFAULTS = [
  ["object", `const { role = "user" } = {}\nreturn role`, "user"],
  ["let", `let { role = "user" } = {}\nreturn role`, "user"],
  ["array, a comma and a bracket in strings", `const [a = "x, y]", b = "]"] = []\nreturn a + b`, "x, y]]"],
  ["rename", `const { a: b = "user" } = {}\nreturn b`, "user"],
  ["nested", `const { a: { b = "user" } = {} } = {}\nreturn b`, "user"],
  ["a nested pattern's own default", `const { a: { b } = { b: "user" } } = {}\nreturn b`, "user"],
  ["nested array", `const [[a = "user"] = []] = []\nreturn a`, "user"],
  ["template", "const { a = `p${k}` } = {}\nreturn a", "p7"],
  ["a template's escapes", "const { a = `\\${k}C:\\\\x\\`q` } = {}\nreturn a", "${k}C:\\x`q"],
  ["a template's escapes beside a live slot", "const { a = `\\${k}\\\\${k}` } = {}\nreturn a", "${k}\\7"],
  ["a tagged template keeps its raw text", "const { a = String.raw`\\d` } = {}\nreturn a", "\\d"],
  ["ternary", `const { a = k > 1 ? "yes" : "no" } = {}\nreturn a`, "yes"],
  ["call", `const { a = String("x y") } = {}\nreturn a`, "x y"],
  ["object and array values", `const { a = { z: "user", y: ["q"] } } = {}\nreturn a.z + a.y[0]`, "userq"],
  ["regex beside strings", `const { a = "a b".replace(/a b$/, "T") } = {}\nreturn a`, "T"],
  ["escapes", String.raw`const { a = "l\/n\t\"q\"\\" } = {}` + `\nreturn a`, 'l/n\t"q"\\'],
  ["empty string", `const { a = "" } = {}\nreturn "[" + a + "]"`, "[]"],
  ["lambda with a block body", `const { g = (x) => {\n let y = x\n let z = y + "s"\n return z\n } } = {}\nreturn g("t")`, "ts"],
  ["a line comment", `const { a = "p" // note\n , b = "q" } = {}\nreturn a + b`, "pq"],
  ["for … of head", `let o = ""\nfor (const { a = "user" } of [{}, { a: "z" }]) { o = o + a }\nreturn o`, "userz"],
  ["for … of array head", `let o = ""\nfor (const [a = "p, q"] of [[], ["z"]]) { o = o + a }\nreturn o`, "p, qz"],
  ["parameter", `function h({ a = "user", b: [q = "z, w"] = [] }) { return a + q }\nreturn h({})`, "userz, w"],
  ["lambda parameter", `return [{}].map(({ a = "user" }) => a).join("")`, "user"],
  ["a present value wins", `const { a = "user" } = { a: "given" }\nreturn a`, "given"],
  ["a variable default is still the variable", `const { a = user, b = k + 1 } = {}\nreturn a + b`, "admin8"],
];

const C_FOR = [
  ["strings", `let o = ""\nfor (let j = "a"; j != "aaa"; j = j + "a") { o = o + j }\nreturn o`, "aaa"],
  ["a `;` in a string", `let o = ""\nfor (let j = "a;b"; o != "a;ba;b"; o = o + j) { }\nreturn o`, "a;ba;b"],
  ["a `;` in a regex, third clause", `let o = ""\nfor (let j = 0; j < 1; j++, o = "a;b".replace(/;/, "Q")) { }\nreturn o`, "aQb"],
  ["`- -` in a regex, second clause", `let o = ""\nfor (let j = 0; j < 1 && /a- -b/.test("a- -b"); j++) { o = "in" }\nreturn o`, "in"],
  ["`+ +` in a string", `let o = ""\nfor (let j = 0; j < 1; j = j + 1, o = o + "+ + - -") { }\nreturn o`, "+ + - -"],
  ["a template", "let o = \"\"\nfor (let j = `p${k}`; o.length < 3; o = o + j) { }\nreturn o", "p7p7"],
  ["`;` and signs in a template with no slot", "let o = \"\"\nfor (let j = `\\${k};+ +`; o == \"\"; o = j) { }\nreturn o", "${k};+ +"],
];

describe("a destructuring default keeps its string (client)", () => {
  for (const [name, body, value] of DEFAULTS) {
    test(name, async () => expect(await client(body)).toBe(value));
  }
  test("a default reading a cell", async () => {
    expect(await client(`const { a = @on ? "on" : "off" } = {}\nreturn a`)).toBe("on");
  });
  test("a `for … lift` head", async () => {
    const r = await run(
      `<program>\n<ul id="o">\${ for (const { a = "user" } of [{}, { a: "z" }]) { lift <li>\${a}</li> } }</ul>\n</program>\n`,
      [],
    );
    expect(r.body.querySelector("#o").textContent).toBe("userz");
  });
});

describe("a destructuring default keeps its string (server)", () => {
  for (const [name, body, value] of DEFAULTS) {
    test(name, async () => expect(await server(body)).toBe(value));
  }
});

describe("a C-style `for` header keeps its strings", () => {
  for (const [name, body, value] of C_FOR) {
    test(`${name} (client)`, async () => expect(await client(body)).toBe(value));
    test(`${name} (server)`, async () => expect(await server(body)).toBe(value));
  }
});

describe("a literal a C-style `for` header cannot carry is refused, client and server", () => {
  const head = (init, cond, update) => `let o = ""\nfor (${init}; ${cond}; ${update}) { }\nreturn o`;
  const REFUSED = {
    "a `;` in a template with a slot, first clause": head("let j = `p${k};`", 'o == ""', "o = j"),
    "a `;` in a template with a slot, second clause": head("let j = 0", "j < 1 && `${k};` != o", "j++"),
    "`+ +` in a template's text": head("let j = 0", "j < 1", "j++, o = `+ +${k}`"),
    "`+ +` in a template's slot": head("let j = 0", "j < 1", "j++, o = `${k + +1}`"),
    "`- -` in a slot, first clause": head("let j = `${k - -1}`", 'o == ""', "o = j"),
    "`- -` in a regex": head("let j = 0", "j < 1", 'j++, o = "a- -b".replace(/a- -b/, "Q")'),
    "`- -]` in a regex": head("let j = 0", "j < 1", 'j++, o = "a b".replace(/[- -]/, "Q")'),
    "a `;` in a regex, second clause": head("let j = 0", 'j < 1 && /;/.test(";")', "j++"),
    "a `;` in a tagged template": head("let j = String.raw`a;b`", 'o == ""', "o = j"),
    "`+ +` in a tagged template": head("let j = 0", "j < 1", "j++, o = String.raw`a+ +b`"),
  };
  for (const [name, body] of Object.entries(REFUSED)) {
    test(name, () => {
      expect(errorsOf(clientSource(body))).toContain("E-CODEGEN-INVALID-LOGIC");
      expect(errorsOf(serverSource(body))).toContain("E-CODEGEN-INVALID-LOGIC");
    });
  }
  test("a nested template holding an escaped `${` (any rebuilt expression)", () => {
    const body = "const { a = `${`\\${k}`}` } = {}\nreturn a";
    expect(errorsOf(clientSource(body))).toContain("E-CODEGEN-INVALID-LOGIC");
    expect(errorsOf(serverSource(body))).toContain("E-CODEGEN-INVALID-LOGIC");
  });
  test("what that refusal advises is right, client and server", async () => {
    const body = "const { a = `${\"$\" + \"{k}\"}` } = {}\nreturn a";
    expect(await client(body)).toBe("${k}");
    expect(await server(body)).toBe("${k}");
  });
});

describe("a server call in a template of a C-style `for` head, in a `when` body, is awaited", () => {
  // Refused before S491 (E-IMPL1-ACTION-NOT-AWAITED): the head's parts were unreadable.
  for (const [pw, out] of [["wrong", "OUT"], ["secret", "IN"]]) {
    test(`${pw} password`, async () => {
      const src = `<program db="sqlite:./app.db">
<schema>
  ?{\`CREATE TABLE n (id INTEGER PRIMARY KEY, v TEXT)\`}
</schema>
<db src="app.db" tables="n"></db>
\${
  server function isOk(p) {
    let rows = ?{\`SELECT * FROM n\`}.all().length
    return p == "secret"
  }
  function login() { @pw = "${pw}" }
}
<pw> = ""
<msg> = "OUT"
<button onclick=login()>go</button>
\${ when @pw changes { for (let i = 0; \`\${isOk(@pw)}\` == "true" && i < 1; i++) { @msg = "IN" } } }
<p id="o">\${@msg}</p>
</program>
`;
      expect(errorsOf(src)).toEqual([]);
      const r = await runServer(src, { serverDb: { n: [{ id: 1, v: "a" }] }, input: [{ click: "button" }, { wait: "settle" }] });
      expect(r.body.querySelector("#o").textContent).toBe(out);
    });
  }
});

describe("a computed index-write key is the key the same expression reads", () => {
  // [expression, the key it names]
  const KEYS = [
    [`"i" + i`, "i1"],
    ["`p${k}`", "p7"],
    ["`p q`", "p q"],
    [`"b" + k`, "b7"],
    [`@on ? "on" : "off"`, "on"],
    [`String("x")`, "x"],
    [`"]" + i`, "]1"],
    [`"[" + i`, "[1"],
    [String.raw`"q\"" + i`, 'q"1'],
    [String.raw`"a\/b\n" + i`, "a/b\n1"],
    [`(i + "k")`, "1k"],
    [`["u", "v"][i]`, "v"],
    [`"lit"`, "lit"],
    ["i", "1"],
    ["0x10", "16"],
    ["1_000", "1000"],
  ];
  for (const [e, key] of KEYS) {
    test(e, async () => {
      const out = await client(`@m = {}
    @m[${e}] = 5
    let set = JSON.stringify(@m)
    let read = @m[${e}]
    @m[${e}] += 2
    @m[${e}]++
    let bumped = JSON.stringify(@m)
    @m = { q: {} }
    @m.q[${e}] = [1]
    @m.q[${e}].push(2)
    return JSON.stringify([set, read, bumped, JSON.stringify(@m)])`);
      expect(JSON.parse(out)).toEqual([
        JSON.stringify({ [key]: 5 }), 5, JSON.stringify({ [key]: 8 }), JSON.stringify({ q: { [key]: [1, 2] } }),
      ]);
    });
  }
  test("an escaped `\${` in a lone template key is text", async () => {
    expect(await client("@m = {}\n@m[`\\${n}`] = 1\nreturn JSON.stringify(@m)")).toBe('{"${n}":1}');
    expect(await client("@m = {}\n@m[`\\\\${k}`] = 1\nreturn Object.keys(@m)[0]")).toBe("\\7");
  });
  test("the key expression runs once", async () => {
    expect(await client(`let n = 0
    function key() { n = n + 1
      return "k" }
    @m[key() + "x"] = 5
    return Object.keys(@m).join() + n`)).toBe("kx1");
  });
});

describe("a template in `default=` and in a validator argument is as before S491", () => {
  test("a `default=` template's escapes are its value", async () => {
    for (const [lit, value] of [["C:\\\\temp", "C:\\temp"], ["\\\\d+", "\\d+"], ["a\\`b", "a`b"]]) {
      const src = `<program>
  <q default=\`${lit}\`> = "a"
  function r() { reset(@q) }
<button onclick=r()>x</button>
<p id="q">\${@q}</p>
</program>
`;
      expect(errorsOf(src)).toEqual([]);
      expect((await run(src, [{ click: "button" }])).body.querySelector("#q").textContent).toBe(value);
    }
  });
  // It is read as text and never validates: closed. Evaluated without its cells being
  // tracked, the field would stay valid after the cell changed (SPEC §31.4).
  test("a validator argument over a cell does not stay valid when the cell changes", async () => {
    const r = await run(
      `<program>
  <pw> = "x"
  <f>
    <a req eq(\`\${@pw}\`)> = ""
  </f>
  function same() { @f.a = "x" }
  function change() { @pw = "y" }
<button id="s" onclick=same()>s</button><button id="c" onclick=change()>c</button>
<p id="v">\${@f.isValid ? "valid" : "invalid"}</p>
</program>
`,
      [{ click: "#s" }, { click: "#c" }],
    );
    expect(r.body.querySelector("#v").textContent).toBe("invalid");
  });
});
