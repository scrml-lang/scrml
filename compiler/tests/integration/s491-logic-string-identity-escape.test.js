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
  test("the value is JavaScript's in every logic position", async () => {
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
