// s484-test-bundle-cache — the content-keyed disk cache of built bootstrap bundles (bundle-cache.js).
//
// A stale hit means every bootstrap test silently tests the wrong compiler, so the key is proved here
// input class by input class; then the cache's concurrency (one build for N racing processes, identical
// chunks for all), its integrity (a corrupt / foreign / tampered entry is rebuilt, never executed), its
// trust posture (g-boot-bundle-cache-executes-as-code-s474), its lock recovery (never a hang), and the
// SCRML_TEST_BUNDLE_CACHE=0 escape hatch.
//
// Most cases run against a FAKE repo tree (`root`) and a fake `build` — hermetic and fast; the real
// key set and the real chunk-coverage guard are checked against the repo itself.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostname, tmpdir } from "node:os";
import { bundleIdentity, bundleKey, cachedBundleChunks, keyFiles, prune, uncoveredChunks, REPO_ROOT } from "./bundle-cache.js";
import { bundleChunks, bundleInputFiles, MODULES, SELF_HOST_V2 } from "./harness.js";

const CACHE_JS = join(import.meta.dir, "bundle-cache.js");
const HARNESS_JS = join(import.meta.dir, "harness.js");

let tmp;
beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), "bundle-cache-test-")); });
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
const scratch = (name) => { const d = join(tmp, `${name}-${n++}`); mkdirSync(d, { recursive: true }); return d; };

/** A fake repo: one file of every key input class. Returns { root, bundle, modules, inputFiles, files }. */
function fakeRepo() {
  const root = scratch("repo");
  const files = {
    module: "compiler/self-host-v2/core.scrml",
    unlisted: "compiler/self-host-v2/elements.scrml",
    bundle: "compiler/self-host-v2/slice-x/bundle.scrml",
    sliceModule: "compiler/self-host-v2/slice-x/a.core.scrml",
    impl1: "compiler/src/api.js",
    impl1Deep: "compiler/src/codegen/emit.ts",
    nativeParser: "compiler/native-parser/lex.js",
    runtime: "compiler/runtime/stdlib/x.js",
    harness: "compiler/self-host-v2/slice-m1/harness.js",
    cacheCode: "compiler/self-host-v2/slice-m1/bundle-cache.js",
    lint: "scripts/lint-duplicate-fn.js",
    pkg: "package.json",
    lock: "bun.lock",
  };
  for (const [k, rel] of Object.entries(files)) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), `// ${k}\n`);
  }
  // a fixture .scrml under a slice dir is NOT a key input (it is test data, not compiled into the bundle)
  writeFileSync(join(root, "compiler/self-host-v2/slice-x/fixture.scrml"), "fixture\n");
  const bundle = join(root, files.bundle);
  const modules = ["core.scrml", "slice-x/a.core.scrml"];
  const inputFiles = [bundle, ...modules.map((m) => join(root, "compiler/self-host-v2", m))];
  return { root, bundle, modules, inputFiles, files };
}

const keyOf = (r, modules = r.modules, bundle = r.bundle) =>
  bundleKey(r.inputFiles, bundleIdentity(bundle, modules, r.root), r.root);

function counter() {
  let builds = 0;
  const build = () => { builds++; return { chunks: [{ name: "core.client.js", deps: [], src: `/* build ${builds} */` }], warnings: [{ code: "W-X", message: "w" }] }; };
  return { build, count: () => builds };
}

describe("the key holds every input (a mutation of each input class changes it)", () => {
  test("each input class: one .scrml module, an unlisted top-level .scrml, impl#1 (compiler/src, deep too), native-parser, runtime, harness.js, bundle-cache.js, the lint, package.json, bun.lock", () => {
    const r = fakeRepo();
    const base = keyOf(r);
    expect(keyOf(r)).toBe(base); // stable
    for (const [cls, rel] of Object.entries(r.files)) {
      const f = join(r.root, rel);
      const was = readFileSync(f, "utf8");
      writeFileSync(f, was + "// mutated\n");
      expect([cls, keyOf(r)]).not.toEqual([cls, base]);
      writeFileSync(f, was);
      expect([cls, keyOf(r)]).toEqual([cls, base]);
    }
  });

  test("a NEW file under compiler/src or a new top-level .scrml changes it", () => {
    const r = fakeRepo();
    const base = keyOf(r);
    writeFileSync(join(r.root, "compiler/src/new.js"), "x");
    const k1 = keyOf(r);
    expect(k1).not.toBe(base);
    writeFileSync(join(r.root, "compiler/self-host-v2/new.scrml"), "y");
    expect(keyOf(r)).not.toBe(k1);
  });

  test("the module list (content, order) and the bundle path are part of the key", () => {
    const r = fakeRepo();
    const base = keyOf(r);
    expect(keyOf(r, ["core.scrml"])).not.toBe(base);
    expect(keyOf(r, [...r.modules].reverse())).not.toBe(base);
    expect(keyOf(r, r.modules, join(r.root, "compiler/self-host-v2/slice-x/other-bundle.scrml"))).not.toBe(base);
  });

  test("a slice fixture .scrml is not an input (no needless rebuild)", () => {
    const r = fakeRepo();
    const base = keyOf(r);
    writeFileSync(join(r.root, "compiler/self-host-v2/slice-x/fixture.scrml"), "changed\n");
    expect(keyOf(r)).toBe(base);
  });

  test("…and through cachedBundleChunks: a hit, then a mutated input rebuilds, for every input class", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const c = counter();
    const get = (modules = r.modules) => cachedBundleChunks({ bundle: r.bundle, modules, inputFiles: r.inputFiles, build: c.build, dir, root: r.root });
    expect(get().cached).toBe(false);
    expect(get().cached).toBe(true);
    expect(c.count()).toBe(1);
    let expected = 1;
    for (const rel of Object.values(r.files)) {
      writeFileSync(join(r.root, rel), `// mutated ${rel}\n`);
      const got = get();
      expected++;
      expect([rel, got.cached, c.count()]).toEqual([rel, false, expected]);
      expect(get().cached).toBe(true);
    }
    // the module list
    expect(get(["core.scrml"]).cached).toBe(false);
    expect(c.count()).toBe(expected + 1);
  });

  test("the REAL key set: impl#1, native-parser, the build/load code, every bundle input and every self-host-v2/*.scrml", () => {
    const bundle = join(SELF_HOST_V2, "slice-m1", "bundle.scrml");
    const inputs = bundleInputFiles(bundle, MODULES);
    const ks = keyFiles(inputs);
    for (const f of inputs) expect(ks.has(f)).toBe(true);
    for (const rel of [
      "compiler/src/api.js",
      "compiler/native-parser/lex.js",
      "compiler/self-host-v2/slice-m1/harness.js",
      "compiler/self-host-v2/slice-m1/bundle-cache.js",
      "compiler/self-host-v2/parse.scrml",
      "compiler/self-host-v2/elements.scrml",
      "scripts/lint-duplicate-fn.js",
      "package.json",
      "bun.lock",
    ]) expect([rel, ks.has(join(REPO_ROOT, rel))]).toEqual([rel, true]);
  });

  test("the REAL slice-m1 build emits no chunk for a source outside the key (the store guard passes)", () => {
    const bundle = join(SELF_HOST_V2, "slice-m1", "bundle.scrml");
    const { chunks } = bundleChunks(bundle, MODULES);
    expect(chunks.length).toBeGreaterThan(10);
    expect(uncoveredChunks(chunks, bundleInputFiles(bundle, MODULES))).toEqual([]);
  }, { timeout: 120000 });
});

describe("integrity: a corrupt, torn, foreign or tampered entry is rebuilt, never executed", () => {
  function setup() {
    const r = fakeRepo();
    const dir = scratch("cache");
    const c = counter();
    const get = () => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: c.build, dir, root: r.root });
    const first = get();
    const file = join(dir, first.key + ".json");
    return { get, c, file, first };
  }

  test("a hit returns what the build returned (chunks + warnings as plain data)", () => {
    const { get, first } = setup();
    const hit = get();
    expect(hit.cached).toBe(true);
    expect(hit.chunks).toEqual(first.chunks);
    expect(hit.warnings).toEqual([{ code: "W-X", message: "w" }]);
    expect(first.warnings).toEqual(hit.warnings);
  });

  for (const [what, corrupt] of [
    ["truncated (torn)", (s) => s.slice(0, s.length >> 1)],
    ["not JSON", () => "garbage"],
    ["a tampered chunk (valid JSON, digest no longer matches)", (s) => s.replace("build 1", "evil 1")],
    ["a foreign format", (s) => s.replace("scrml-bundle-cache/1", "scrml-bundle-cache/0")],
    ["another key's entry under this name", (s) => s.replace(/"key":"[0-9a-f]+"/, `"key":"${"0".repeat(32)}"`)],
    ["empty", () => ""],
  ]) {
    test(what, () => {
      const { get, c, file } = setup();
      writeFileSync(file, corrupt(readFileSync(file, "utf8")));
      const got = get();
      expect(got.cached).toBe(false);
      expect(c.count()).toBe(2);
      expect(got.chunks[0].src).toBe("/* build 2 */");
      expect(get().cached).toBe(true); // republished whole
    });
  }

  test("a tampered entry that recomputes its own digest still has to match the key (inputs, not contents)", () => {
    // the documented residual of s474: a writer of the (per-user, 0700) directory can plant a self-consistent
    // entry; the trust check below is what keeps other users out
    const { get, file } = setup();
    expect(JSON.parse(readFileSync(file, "utf8")).key).toBe(get().key);
  });
});

describe("trust (g-boot-bundle-cache-executes-as-code-s474): only the user's own, non-shared directory and entries", () => {
  const isPosix = typeof process.getuid === "function";

  test("a new cache directory is created 0700 and entries 0600", () => {
    if (!isPosix) return;
    const r = fakeRepo();
    const dir = join(scratch("cache"), "nested", "boot-bundle");
    const got = cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: counter().build, dir, root: r.root });
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, got.key + ".json")).mode & 0o777).toBe(0o600);
  });

  test("a group/world-writable directory is not read or written (builds uncached, says why)", () => {
    if (!isPosix) return;
    const r = fakeRepo();
    const dir = scratch("cache");
    chmodSync(dir, 0o777);
    const c = counter();
    const warns = [];
    const get = () => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: c.build, dir, root: r.root, warn: (s) => warns.push(s) });
    expect(get().cached).toBe(false);
    expect(get().cached).toBe(false);
    expect(c.count()).toBe(2);
    expect(readdirSync(dir)).toEqual([]);
    expect(warns[0]).toContain("group- or world-writable");
  });

  test("a group/world-writable entry is not executed (rebuilt and replaced)", () => {
    if (!isPosix) return;
    const r = fakeRepo();
    const dir = scratch("cache");
    const c = counter();
    const get = () => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: c.build, dir, root: r.root });
    const { key } = get();
    chmodSync(join(dir, key + ".json"), 0o666);
    expect(get().cached).toBe(false);
    expect(c.count()).toBe(2);
    expect(statSync(join(dir, key + ".json")).mode & 0o777).toBe(0o600);
  });
});

describe("the lock: one build per key, and never a hang", () => {
  test("N processes racing on an empty cache: one build, identical chunks for all", async () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const log = join(tmp, `builds-${n++}.log`);
    const script = join(tmp, `racer-${n++}.mjs`);
    writeFileSync(script, `
      import { appendFileSync } from "node:fs";
      import { cachedBundleChunks } from ${JSON.stringify(CACHE_JS)};
      const [root, dir, log, bundle, ...rest] = process.argv.slice(2);
      const inputFiles = JSON.parse(rest[0]);
      const modules = JSON.parse(rest[1]);
      const got = cachedBundleChunks({ bundle, modules, inputFiles, dir, root, build: () => {
        appendFileSync(log, process.pid + "\\n");
        Bun.sleepSync(1500); // a slow build: every racer arrives while it runs
        return { chunks: [{ name: "core.client.js", deps: [], src: "/* built by " + process.pid + " */" }], warnings: [] };
      } });
      console.log(JSON.stringify({ cached: got.cached, chunks: got.chunks }));
    `);
    const N = 6;
    const procs = Array.from({ length: N }, () => Bun.spawn(["bun", script, r.root, dir, log, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { stdout: "pipe", stderr: "pipe" }));
    const outs = await Promise.all(procs.map(async (p) => { await p.exited; return JSON.parse((await new Response(p.stdout).text()).trim()); }));
    const builders = readFileSync(log, "utf8").trim().split("\n");
    expect(builders.length).toBe(1);
    for (const o of outs) expect(o.chunks).toEqual(outs[0].chunks);
    expect(outs[0].chunks[0].src).toBe(`/* built by ${builders[0]} */`);
    expect(outs.filter((o) => !o.cached).length).toBe(1);
    expect(readdirSync(dir).filter((f) => f.endsWith(".json")).length).toBe(1);
    expect(readdirSync(dir).filter((f) => f.endsWith(".lock") || f.endsWith(".tmp"))).toEqual([]);
  }, { timeout: 60000 });

  test("a lock left by a dead builder is broken at once", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const c = counter();
    const key = keyOf(r);
    const dead = Bun.spawnSync(["true"]).pid; // exited: its pid names no live process
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, key + ".lock"), JSON.stringify({ pid: dead, host: hostname(), t: Date.now() }));
    const t0 = Date.now();
    const got = cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: c.build, dir, root: r.root, waitMs: 60000 });
    expect(got.cached).toBe(false);
    expect(c.count()).toBe(1);
    expect(Date.now() - t0).toBeLessThan(10000);
    expect(existsSync(join(dir, key + ".lock"))).toBe(false);
  });

  test("a lock held by a LIVE process past the wait bound: build here (no hang), still correct", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const c = counter();
    const key = keyOf(r);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, key + ".lock"), JSON.stringify({ pid: process.pid, host: hostname(), t: Date.now() }));
    const warns = [];
    const got = cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: c.build, dir, root: r.root, waitMs: 600, warn: (s) => warns.push(s) });
    expect(got.cached).toBe(false);
    expect(c.count()).toBe(1);
    expect(warns.join("\n")).toContain("building here");
    // the other holder's lock is theirs to remove
    expect(existsSync(join(dir, key + ".lock"))).toBe(true);
  });

  test("a build that throws (e.g. the collision refusal) releases the lock and stores nothing", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const get = () => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, build: () => { throw new Error("bootstrap bundle refused"); } });
    expect(get).toThrow("bootstrap bundle refused");
    expect(get).toThrow("bootstrap bundle refused"); // not a hang on our own lock, not a stored verdict
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("bounded growth: the KEEP most recently used entries survive", () => {
  test("prune keeps the newest N .json entries", () => {
    const dir = scratch("cache");
    for (let i = 0; i < 5; i++) {
      const f = join(dir, `k${i}.json`);
      writeFileSync(f, "{}");
      const t = new Date(Date.now() - (5 - i) * 60000);
      utimesSync(f, t, t);
    }
    prune(dir, 2);
    expect(readdirSync(dir).sort()).toEqual(["k3.json", "k4.json"]);
  });

  test("a hit refreshes its entry's mtime (LRU, not first-built)", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const c = counter();
    const got = cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: c.build, dir, root: r.root });
    const f = join(dir, got.key + ".json");
    const old = new Date(Date.now() - 3600000);
    utimesSync(f, old, old);
    cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: c.build, dir, root: r.root });
    expect(Date.now() - statSync(f).mtimeMs).toBeLessThan(60000);
  });
});

describe("through the harness: the escape hatch and the store guard (a real impl#1 build of a tiny bundle)", () => {
  // `bundleChunks` in a child process with its own cache directory
  function child(d, env) {
    const script = join(d, "load.mjs");
    writeFileSync(script, `
      import { bundleChunks } from ${JSON.stringify(HARNESS_JS)};
      const got = bundleChunks(${JSON.stringify(join(d, "bundle.scrml"))}, []);
      console.log(JSON.stringify({ cached: got.cached ?? null, n: got.chunks.length }));
    `);
    const p = Bun.spawnSync(["bun", script], { env: { ...process.env, SCRML_BOOT_CACHE_DIR: join(d, "cache"), ...env }, stdout: "pipe", stderr: "pipe" });
    return { code: p.exitCode, out: JSON.parse(p.stdout.toString().trim() || "null"), err: p.stderr.toString() };
  }

  test("default: the second process hits; SCRML_TEST_BUNDLE_CACHE=0: every process builds and nothing is stored", () => {
    const on = scratch("tiny-on");
    writeFileSync(join(on, "bundle.scrml"), "<program>\n    ${ fn f() -> string { return \"x\" } }\n    <p>${f()}</p>\n</program>\n");
    const a = child(on, {});
    expect([a.code, a.err]).toEqual([0, ""]);
    expect(a.out.cached).toBe(false);
    expect(child(on, {}).out.cached).toBe(true);
    expect(readdirSync(join(on, "cache")).filter((f) => f.endsWith(".json")).length).toBe(1);

    const off = scratch("tiny-off");
    writeFileSync(join(off, "bundle.scrml"), readFileSync(join(on, "bundle.scrml")));
    const b = child(off, { SCRML_TEST_BUNDLE_CACHE: "0" });
    expect(b.code).toBe(0);
    expect(b.out.cached).toBe(null); // the plain build: no cache in the loop
    expect(b.out.n).toBe(a.out.n);
    expect(existsSync(join(off, "cache"))).toBe(false);
  }, { timeout: 120000 });

  test("a build that pulls in a source outside the key (an import the module list does not name) is used but NOT stored", () => {
    const d = scratch("tiny-guard");
    writeFileSync(join(d, "lib.scrml"), "${\n    export fn g() -> string { return \"lib\" }\n}\n");
    writeFileSync(join(d, "bundle.scrml"), "<program>\n    ${ import { g } from \"./lib.scrml\" }\n    <p>${g()}</p>\n</program>\n");
    const a = child(d, {});
    expect(a.code).toBe(0);
    expect(a.out.cached).toBe(false);
    expect(a.err).toContain("not storing");
    expect(a.err).toContain("lib.client.js");
    expect(child(d, {}).out.cached).toBe(false); // still a build: nothing was stored to go stale
  }, { timeout: 120000 });
});
