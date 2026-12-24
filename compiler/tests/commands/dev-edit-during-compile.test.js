/**
 * Issue #2333 — `scrml dev` must not miss an edit saved while it compiles.
 *
 * The watch baseline of a file used to be taken after the compile that read it,
 * so an edit in between was in the baseline but not in the bundle, and no later
 * sweep saw a change. The edits here are made by a preload at an exact console
 * line (../helpers/dev-edit-at-log-preload.js), not by racing a timer:
 *
 *   "[W-PROGRAM-SPA-INFERRED]"     printed after the compile read its files,
 *                                  before the app child starts
 *   "[dev] Watching for changes"   printed after the child started, before the
 *                                  watchers are registered
 */
import { describe, test, expect, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, utimesSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { snapshotCompileInputs } from "../../src/commands/dev.js";
import { toPosixSpecifier } from "../../src/api.js";
import { resolveModulePathNative } from "../../src/module-resolver.js";

const CLI = resolve(import.meta.dir, "../../bin/scrml.js");
const PRELOAD = resolve(import.meta.dir, "../helpers/dev-edit-at-log-preload.js");
const COMPILED = "[W-PROGRAM-SPA-INFERRED]";
const WATCHING = "[dev] Watching for changes";
const CHANGE = "[dev] Change detected";
// Longer than the watcher's 250 ms max-wait plus a small recompile.
const SETTLE_MS = 1200;

const page = (marker, imports = "") =>
  `${imports}<program>\n<n> = 1\n<button onclick=\${@n = @n + 1}>${marker} \${@n}</button>\n</program>\n`;
const helperPage = (marker) =>
  `import { dbl } from "./lib/util.js"\n<program>\n<n> = 1\n<button onclick=\${@n = dbl(@n)}>${marker} \${@n}</button>\n</program>\n`;
const helper = (marker) => `import { k } from "./deep.js"\nexport function dbl(x){ return x*k } // ${marker}\n`;
const deep = (marker) => `export const k = 2 // ${marker}\n`;
const part = (marker) => `\${\n  export function label() { return "${marker}" }\n}\n`;
const partPage = (marker, spec = "./part.scrml") =>
  `<program>\n\${\n  import { label } from "${spec}"\n}\n<n> = 1\n<button onclick=\${@n = @n + 1}>${marker} \${label()} \${@n}</button>\n</program>\n`;

let live = null;
afterEach(async () => {
  if (!live) return;
  try { live.proc.kill(); await live.proc.exited; } catch { /* gone */ }
  await Bun.sleep(100);
  try { rmSync(live.root, { recursive: true, force: true }); } catch { /* Windows: a handle may linger */ }
  live = null;
});

function project(files) {
  const root = mkdtempSync(join(tmpdir(), "scrml-devedit-"));
  mkdirSync(join(root, "lib"));
  writeFileSync(join(root, "scrml.toml"), "");
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
  return root;
}

/** Start `scrml dev page.scrml` with the scripted edits; `write` keys are project-relative. */
function startDev(root, edits = []) {
  const plan = edits.map((e) => ({ ...e, write: Object.entries(e.write).map(([n, c]) => [join(root, n), c]) }));
  const proc = Bun.spawn(
    [process.execPath, "--preload", PRELOAD, CLI, "dev", "page.scrml", "--port", "0", "--output", "out"],
    { cwd: root, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: { ...process.env, SCRML_TEST_DEV_EDITS: JSON.stringify(plan) } },
  );
  const d = { root, proc, log: "" };
  const pump = async (stream) => {
    const dec = new TextDecoder();
    for await (const chunk of stream) d.log += dec.decode(chunk, { stream: true });
  };
  pump(proc.stdout);
  pump(proc.stderr);
  d.recompiles = () => d.log.split(CHANGE).length - 1;
  d.out = (name) => { try { return readFileSync(join(root, "out", name), "utf8"); } catch { return ""; } };
  d.until = async (probe, ms = 20_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(25)) if (probe()) return true;
    return false;
  };
  live = d;
  return d;
}

/** Wait for the watcher, let it settle, and return the recompile count. */
async function settled(d) {
  expect(await d.until(() => d.log.includes(WATCHING)), d.log).toBe(true);
  await Bun.sleep(SETTLE_MS);
  return d.recompiles();
}

describe("scrml dev — an edit saved during the startup compile is compiled (#2333)", () => {
  test("entry file, edited after the app child started", async () => {
    const root = project({ "page.scrml": page("V1") });
    const d = startDev(root, [{ when: WATCHING, write: { "page.scrml": page("V2") } }]);
    expect(await d.until(() => d.out("page.html").includes("V2")), d.log).toBe(true);
    expect(await settled(d), d.log).toBe(1);
  }, 40_000);

  test("gathered import", async () => {
    const root = project({ "page.scrml": partPage("P"), "part.scrml": part("V1") });
    const d = startDev(root, [{ when: COMPILED, write: { "part.scrml": part("V2") } }]);
    expect(await d.until(() => d.out("part.client.js").includes("V2")), d.log).toBe(true);
    expect(await settled(d), d.log).toBe(1);
  }, 40_000);

  test("copied client helper, and a helper that helper imports", async () => {
    const root = project({ "page.scrml": helperPage("P"), "lib/util.js": helper("V1"), "lib/deep.js": deep("V1") });
    const d = startDev(root, [{ when: COMPILED, write: { "lib/deep.js": deep("V2") } }]);
    expect(await d.until(() => d.out("_scrml_local/lib/deep.js").includes("V2")), d.log).toBe(true);
    expect(await settled(d), d.log).toBe(1);
  }, 40_000);

  test("an import that is missing while the compile runs and restored before the watchers start", async () => {
    const root = project({ "page.scrml": partPage("P"), "part.scrml": part("V1") });
    rmSync(join(root, "part.scrml"));
    const d = startDev(root, [{ when: "[dev] Compilation errors", write: { "part.scrml": part("V2") } }]);
    expect(await d.until(() => d.out("part.client.js").includes("V2")), d.log).toBe(true);
  }, 40_000);

  test("the same, imported without an extension", async () => {
    const root = project({ "page.scrml": partPage("P", "./part") });
    const d = startDev(root, [{ when: "[dev] Compilation errors", write: { "part.scrml": part("V2") } }]);
    expect(await d.until(() => d.out("part.client.js").includes("V2")), d.log).toBe(true);
    expect(await settled(d), d.log).toBe(1);
  }, 40_000);

  test("an extension-less import that stays missing does not cause a recompile", async () => {
    const root = project({ "page.scrml": partPage("P", "./part") });
    const d = startDev(root);
    expect(await settled(d), d.log).toBe(0);
  }, 40_000);

  // The compiler decodes the escape, the pre-compile walk does not: deep.js has no
  // proven baseline, so the catch-up compile must run, exactly once.
  test("a helper the pre-compile walk cannot see costs one extra compile", async () => {
    const root = project({
      "page.scrml": helperPage("P"),
      "lib/util.js": helper("V1").replace("./deep.js", "./de\\u0065p.js"),
      "lib/deep.js": deep("V1"),
    });
    const d = startDev(root, [{ when: COMPILED, write: { "lib/deep.js": deep("V2") } }]);
    expect(await d.until(() => d.out("_scrml_local/lib/deep.js").includes("V2")), d.log).toBe(true);
    expect(await settled(d), d.log).toBe(1);
  }, 40_000);

  test("entry file, edited during the startup compile and again during the catch-up compile", async () => {
    const root = project({ "page.scrml": page("V1") });
    const d = startDev(root, [
      { when: COMPILED, nth: 1, write: { "page.scrml": page("V2") } },
      { when: COMPILED, nth: 2, write: { "page.scrml": page("V3") } },
    ]);
    expect(await d.until(() => d.out("page.html").includes("V3")), d.log).toBe(true);
    expect(await settled(d), d.log).toBe(2);
  }, 40_000);
});

describe("scrml dev — an edit to a file a RECOMPILE newly gathers is compiled (#2333)", () => {
  test("new import, edited before that recompile registers them", async () => {
    const root = project({ "page.scrml": page("V1"), "part.scrml": part("V1") });
    const d = startDev(root, [{ when: COMPILED, nth: 2, write: { "part.scrml": part("V2") } }]);
    expect(await settled(d), d.log).toBe(0);
    writeFileSync(join(root, "page.scrml"), partPage("P"));
    expect(await d.until(() => d.out("part.client.js").includes("V2")), d.log).toBe(true);
    await Bun.sleep(SETTLE_MS);
    expect(d.recompiles(), d.log).toBe(2);
  }, 40_000);

  test("new extension-less import, missing during that recompile and created before it registers", async () => {
    const root = project({ "page.scrml": page("V1") });
    const d = startDev(root, [{ when: "[dev] Compilation errors", write: { "part.scrml": part("V2") } }]);
    expect(await settled(d), d.log).toBe(0);
    writeFileSync(join(root, "page.scrml"), partPage("P", "./part"));
    expect(await d.until(() => d.out("part.client.js").includes("V2")), d.log).toBe(true);
    await Bun.sleep(SETTLE_MS);
    expect(d.recompiles(), d.log).toBe(2);
  }, 40_000);

  test("new helper in a directory not watched before", async () => {
    const root = project({ "page.scrml": page("V1"), "lib/util.js": helper("V1"), "lib/deep.js": deep("V1") });
    const d = startDev(root, [{ when: COMPILED, nth: 2, write: { "lib/util.js": helper("V2") } }]);
    expect(await settled(d), d.log).toBe(0);
    writeFileSync(join(root, "page.scrml"), helperPage("P"));
    expect(await d.until(() => d.out("_scrml_local/lib/util.js").includes("V2")), d.log).toBe(true);
    await Bun.sleep(SETTLE_MS);
    expect(d.recompiles(), d.log).toBe(2);
  }, 40_000);
});

describe("scrml dev — nothing changed, nothing recompiled", () => {
  test("an unchanged start with imports and helpers compiles once", async () => {
    const both = helperPage("P").replace("<program>\n", '<program>\n${\n  import { label } from "./part.scrml"\n}\n<p>${label()}</p>\n');
    const root = project({ "page.scrml": both, "part.scrml": part("V1"), "lib/util.js": helper("V1"), "lib/deep.js": deep("V1") });
    // A future mtime must not read as "changed during the compile".
    const future = Date.now() / 1000 + 3600;
    utimesSync(join(root, "page.scrml"), future, future);
    const d = startDev(root);
    expect(await settled(d), d.log).toBe(0);
    expect(d.out("_scrml_local/lib/deep.js"), d.log).toContain("V1");
    expect(d.out("part.client.js"), d.log).toContain("V1");
  }, 40_000);
});

describe("snapshotCompileInputs", () => {
  test("records a missing extension-less import as absent under every name the resolver tries", () => {
    const root = project({ "page.scrml": 'import { a } from "./part"\n' });
    try {
      const entry = join(root, "page.scrml");
      const stem = toPosixSpecifier(join(root, "part"));
      expect([...snapshotCompileInputs([entry])].slice(1)).toEqual([[`${stem}.scrml`, null], [`${stem}/index.scrml`, null]]);
      // The resolver picks up the first of them once it exists.
      writeFileSync(join(root, "part.scrml"), "");
      expect(toPosixSpecifier(resolveModulePathNative("./part", entry))).toBe(`${stem}.scrml`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("covers extension-less and transitive imports, ignores non-sources, records a missing one as null", () => {
    const root = project({
      "page.scrml": 'import { a } from "./part"\nimport { b } from \'./gone.scrml\'\nimport { c } from "./lib/util.js"\n"./notes.txt"\n',
      "part.scrml": 'import "./page.scrml"\n',
      "lib/util.js": 'export const u = () => import("./deep.js")\n',
      "lib/deep.js": "export const k = 1\n",
      "notes.txt": "",
    });
    try {
      const snaps = snapshotCompileInputs([join(root, "page.scrml")]);
      const byName = Object.fromEntries([...snaps].map(([f, s]) => [f.slice(f.lastIndexOf("/") + 1), s === null ? null : "stat"]));
      expect(byName).toEqual({ "page.scrml": "stat", "part.scrml": "stat", "gone.scrml": null, "util.js": "stat", "deep.js": "stat" });
      expect([...snaps.keys()][0]).toBe(toPosixSpecifier(join(root, "page.scrml")));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
