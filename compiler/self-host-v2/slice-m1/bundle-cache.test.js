// s484-test-bundle-cache — the content-keyed disk cache of built bootstrap bundles (bundle-cache.js).
//
// A stale hit means every bootstrap test silently tests the wrong compiler, so the key is proved here
// input class by input class; then the cache's concurrency (one build for N racing processes, identical
// chunks for all), its integrity (a corrupt / foreign / tampered entry is rebuilt, never executed), its
// trust posture (g-boot-bundle-cache-executes-as-code-s474), its lock recovery (never a hang), and the
// SCRML_BUNDLE_CACHE=0 / SCRML_TEST_BUNDLE_CACHE=0 off switch. s484-test-bundle-cache-r1 (the #2179 review):
// the store guards (HIGH-1: a build by code loaded before an edit, or of sources edited mid-build, is used
// but not stored), the failure marker (LOW-1), the one off switch (LOW-2), the default directory's mode
// (LOW-3), the key's env / scrml.toml / symlinks (NIT-1) and the lock takeover (NIT-2). s484 r2 (the r1
// review): the child build (R1-HIGH-1: impl#1 loaded into the shared bun-test registry before this module),
// the guarded failure marker (MED-A), no busy spin on a dead breaker (NIT-C), the uncacheable marker (NIT-D).
// s484-bundle-cache-followup (the r2 review): a child's stack and output reach the parent (LOW-A); the
// child's stat snapshot — ctime: an mtime-preserving edit + revert, a future mtime (NIT-F); waiters re-key
// when the inputs move (NIT-G).
//
// This file tests the cache ITSELF, so the cache variables a run may export (an off switch, a verbose
// flag, a directory) are removed for its duration and from every child it spawns (MED-1).
//
// Most cases run against a FAKE repo tree (`root`) and a fake `build` — hermetic and fast; the real
// key set and the real chunk-coverage guard are checked against the repo itself.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostname, tmpdir } from "node:os";
import * as bc from "./bundle-cache.js";
import { bundleIdentity, bundleKey, cachedBundleChunks, keyFiles, prune, uncoveredChunks, REPO_ROOT } from "./bundle-cache.js";
const __lock = bc.__lock; // lock internals (NIT-2)
import { bundleChunks, bundleInputFiles, MODULES, SELF_HOST_V2 } from "./harness.js";

const CACHE_JS = join(import.meta.dir, "bundle-cache.js");
const isPosix = typeof process.getuid === "function";
const HARNESS_JS = join(import.meta.dir, "harness.js");

// MED-1: every variable that steers the cache; a run that exports one must not change what these tests see
const CACHE_ENV = ["SCRML_BUNDLE_CACHE", "SCRML_TEST_BUNDLE_CACHE", "SCRML_TEST_BUNDLE_CACHE_VERBOSE", "SCRML_BUNDLE_CACHE_KEEP", "SCRML_BUNDLE_LOCK_WAIT_S", "SCRML_BUNDLE_FAIL_TTL_S", "SCRML_BOOT_CACHE_DIR", "SCRML_STRICT_BOUNDARY"];
/** process.env without the cache variables (what a child of these tests starts from). */
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !CACHE_ENV.includes(k)));

let tmp;
const savedEnv = {};
/** Run `f` under the run's own cache variables (the ones this file removed for its duration). */
function withRunEnv(f) {
  for (const [k, v] of Object.entries(savedEnv)) process.env[k] = v;
  try { return f(); } finally { for (const k of Object.keys(savedEnv)) delete process.env[k]; }
}
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "bundle-cache-test-"));
  // (SCRML_BOOT_CACHE_DIR stays: the real-build cases below use the run's cache, private or the user's)
  for (const k of CACHE_ENV) if (k !== "SCRML_BOOT_CACHE_DIR" && k in process.env) { savedEnv[k] = process.env[k]; delete process.env[k]; }
});
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedEnv)) process.env[k] = v;
});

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
      "compiler/self-host-v2/slice-m1/bundle-build-child.js",
      "compiler/self-host-v2/parse.scrml",
      "compiler/self-host-v2/elements.scrml",
      "scripts/lint-duplicate-fn.js",
      "package.json",
      "bun.lock",
      "scrml.toml",
    ]) expect([rel, ks.has(join(REPO_ROOT, rel))]).toEqual([rel, true]);
  });

  test("the REAL slice-m1 build emits no chunk for a source outside the key (the store guard passes)", () => {
    const bundle = join(SELF_HOST_V2, "slice-m1", "bundle.scrml");
    // the run's own cache setting (an exported off switch is honoured here: this case is not about the cache)
    const { chunks } = withRunEnv(() => bundleChunks(bundle, MODULES));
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
    // LOW-3: an explicit directory is never chmod-ed; the warning names the exact fix
    expect(warns[0]).toContain(`chmod go-w ${dir}`);
    expect(statSync(dir).mode & 0o777).toBe(0o777);
  });

  test("LOW-3: the DEFAULT directory, the user's own but group-writable (an older scrml-boot under umask 002): tightened to 0700 and used", () => {
    if (!isPosix) return;
    const xdg = scratch("xdg");
    const dir = join(xdg, "scrml", "boot-bundle");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o775);
    const saved = process.env.XDG_CACHE_HOME;
    const savedDir = process.env.SCRML_BOOT_CACHE_DIR;
    process.env.XDG_CACHE_HOME = xdg;
    delete process.env.SCRML_BOOT_CACHE_DIR;
    try {
      const r = fakeRepo();
      const c = counter();
      const warns = [];
      const get = () => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: c.build, root: r.root, warn: (s) => warns.push(s) });
      expect(get().cached).toBe(false);
      expect(get().cached).toBe(true);
      expect(c.count()).toBe(1);
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(warns.join("\n")).toContain(`tightened ${dir} to 0700`);
    } finally {
      if (saved === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = saved;
      if (savedDir !== undefined) process.env.SCRML_BOOT_CACHE_DIR = savedDir;
    }
  });

  test("LOW-3: the default directory as a SYMLINK is not chmod-ed (refused, with the chmod named)", () => {
    if (!isPosix) return;
    const xdg = scratch("xdg");
    const real = scratch("real-dir");
    chmodSync(real, 0o775);
    mkdirSync(join(xdg, "scrml"), { recursive: true });
    const dir = join(xdg, "scrml", "boot-bundle");
    symlinkSync(real, dir);
    const saved = process.env.XDG_CACHE_HOME;
    const savedDir = process.env.SCRML_BOOT_CACHE_DIR;
    process.env.XDG_CACHE_HOME = xdg;
    delete process.env.SCRML_BOOT_CACHE_DIR;
    try {
      const r = fakeRepo();
      const warns = [];
      expect(cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, build: counter().build, root: r.root, warn: (s) => warns.push(s) }).cached).toBe(false);
      expect(statSync(real).mode & 0o777).toBe(0o775);
      expect(warns.join("\n")).toContain("chmod go-w");
    } finally {
      if (saved === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = saved;
      if (savedDir !== undefined) process.env.SCRML_BOOT_CACHE_DIR = savedDir;
    }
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
    const procs = Array.from({ length: N }, () => Bun.spawn(["bun", script, r.root, dir, log, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" }));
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

  test("a build that throws (e.g. the collision refusal) releases the lock, stores no entry, and leaves a failure marker that is re-thrown (not rebuilt) until it expires", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    let builds = 0;
    let broken = true;
    const build = () => { builds++; if (broken) throw new Error("bootstrap bundle refused — E-SCOPE-010"); return counter().build(); };
    const get = (o = {}) => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, build, ...o });
    expect(() => get()).toThrow("bootstrap bundle refused — E-SCOPE-010");
    expect(builds).toBe(1);
    const key = keyOf(r);
    expect(readdirSync(dir)).toEqual([`${key}.fail`]); // no entry, no lock
    // LOW-1: the next caller re-throws the recorded failure (the original text) without building again
    expect(() => get()).toThrow("bootstrap bundle refused — E-SCOPE-010");
    expect(() => get()).toThrow("the failure is reused");
    expect(builds).toBe(1);
    // rebuild (scrml-boot --rebuild) ignores it
    expect(() => get({ rebuild: true })).toThrow("bootstrap bundle refused");
    expect(builds).toBe(2);
    // expired: built again — and a success clears the marker and stores
    broken = false;
    const old = new Date(Date.now() - 10 * 60 * 1000);
    utimesSync(join(dir, `${key}.fail`), old, old);
    expect(get().cached).toBe(false);
    expect(builds).toBe(3);
    expect(readdirSync(dir)).toEqual([`${key}.json`]);
    expect(get().cached).toBe(true);
  });

  test("a FIXED source is a new key: the old key's failure marker does not stop its build", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const get = (build) => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, build });
    expect(() => get(() => { throw new Error("broken source"); })).toThrow("broken source");
    writeFileSync(join(r.root, r.files.module), "// fixed\n");
    const c = counter();
    expect(get(c.build).cached).toBe(false);
    expect(c.count()).toBe(1);
  });

  test("LOW-1: N processes on a FAILING build fail together — one build, not N one after the other", async () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const log = join(tmp, `fail-builds-${n++}.log`);
    const script = join(tmp, `fail-racer-${n++}.mjs`);
    writeFileSync(script, `
      import { appendFileSync } from "node:fs";
      import { cachedBundleChunks } from ${JSON.stringify(CACHE_JS)};
      const [root, dir, log, bundle, ...rest] = process.argv.slice(2);
      try {
        cachedBundleChunks({ bundle, modules: JSON.parse(rest[1]), inputFiles: JSON.parse(rest[0]), dir, root, build: () => {
          appendFileSync(log, process.pid + "\\n");
          Bun.sleepSync(1500);
          throw new Error("bootstrap bundle failed to compile under impl#1: E-TEST");
        } });
        console.log("OK");
      } catch (e) { console.log(JSON.stringify(e.message.split("\\n")[0])); }
    `);
    const N = 5;
    const t0 = Date.now();
    const procs = Array.from({ length: N }, () => Bun.spawn(["bun", script, r.root, dir, log, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" }));
    const outs = await Promise.all(procs.map(async (p) => { await p.exited; return (await new Response(p.stdout).text()).trim(); }));
    const wall = Date.now() - t0;
    for (const o of outs) expect(o).toBe(JSON.stringify("bootstrap bundle failed to compile under impl#1: E-TEST"));
    expect(readFileSync(log, "utf8").trim().split("\n").length).toBe(1); // before r1: N builds, serially
    expect(wall).toBeLessThan(N * 1500);
  }, { timeout: 60000 });
});

describe("NIT-2: the lock is taken over in one step, and released only by its holder", () => {
  test("a stale lock judged by two breakers: one takes it over, the other gets nothing — and a live lock that replaced the judged one is never broken", () => {
    const dir = scratch("cache");
    const lock = join(dir, "k.lock");
    const dead = Bun.spawnSync(["true"]).pid;
    writeFileSync(lock, JSON.stringify({ pid: dead, host: hostname(), t: Date.now(), token: "dead" }));
    const judgedA = __lock.staleLock(lock);
    const judgedB = __lock.staleLock(lock);
    expect(judgedA).not.toBe(null);
    const a = __lock.takeOverLock(lock, judgedA);
    expect(a).not.toBe(null);
    expect(readFileSync(lock, "utf8")).toBe(a);
    // B judged the SAME dead lock; by now it is A's live lock: B must not break it
    expect(__lock.takeOverLock(lock, judgedB)).toBe(null);
    expect(readFileSync(lock, "utf8")).toBe(a);
    expect(__lock.staleLock(lock)).toBe(null); // A is alive (this process)
    expect(readdirSync(dir)).toEqual(["k.lock"]); // no break / temp leftovers
  });

  test("a holder whose lock was taken over does not delete the new holder's lock", () => {
    const dir = scratch("cache");
    const lock = join(dir, "k.lock");
    const mine = __lock.tryLock(lock);
    expect(mine).not.toBe(null);
    expect(__lock.tryLock(lock)).toBe(null);
    writeFileSync(lock, JSON.stringify({ pid: process.pid, host: hostname(), t: Date.now(), token: "theirs" }));
    __lock.releaseLock(lock, mine);
    expect(existsSync(lock)).toBe(true);
    __lock.releaseLock(lock, readFileSync(lock, "utf8"));
    expect(existsSync(lock)).toBe(false);
  });

  test("many processes on a lock left by a dead builder: exactly one build per round", async () => {
    for (let round = 0; round < 3; round++) {
      const r = fakeRepo();
      const dir = scratch("cache");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const dead = Bun.spawnSync(["true"]).pid;
      writeFileSync(join(dir, keyOf(r) + ".lock"), JSON.stringify({ pid: dead, host: hostname(), t: Date.now() }));
      const log = join(tmp, `break-builds-${n++}.log`);
      const script = join(tmp, `break-racer-${n++}.mjs`);
      writeFileSync(script, `
        import { appendFileSync } from "node:fs";
        import { cachedBundleChunks } from ${JSON.stringify(CACHE_JS)};
        const [root, dir, log, bundle, ...rest] = process.argv.slice(2);
        const got = cachedBundleChunks({ bundle, modules: JSON.parse(rest[1]), inputFiles: JSON.parse(rest[0]), dir, root, build: () => {
          appendFileSync(log, process.pid + "\\n");
          Bun.sleepSync(800);
          return { chunks: [{ name: "core.client.js", deps: [], src: "/* built by " + process.pid + " */" }], warnings: [] };
        } });
        console.log(JSON.stringify(got.chunks));
      `);
      const procs = Array.from({ length: 10 }, () => Bun.spawn(["bun", script, r.root, dir, log, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" }));
      const outs = await Promise.all(procs.map(async (p) => { await p.exited; return (await new Response(p.stdout).text()).trim(); }));
      expect([round, readFileSync(log, "utf8").trim().split("\n").length]).toEqual([round, 1]);
      for (const o of outs) expect(o).toBe(outs[0]);
      expect(readdirSync(dir).filter((f) => !f.endsWith(".json"))).toEqual([]);
    }
  }, { timeout: 90000 });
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

describe("through the harness: the off switch and the store guard (a real impl#1 build of a tiny bundle)", () => {
  // `bundleChunks` in a child process with its own cache directory; the child starts from cleanEnv() (no
  // inherited cache variable — MED-1), then the case's own env
  function child(d, env) {
    const script = join(d, "load.mjs");
    writeFileSync(script, `
      import { bundleChunks } from ${JSON.stringify(HARNESS_JS)};
      const got = bundleChunks(${JSON.stringify(join(d, "bundle.scrml"))}, []);
      console.log(JSON.stringify({ cached: got.cached ?? null, n: got.chunks.length }));
    `);
    const p = Bun.spawnSync(["bun", script], { env: { ...cleanEnv(), SCRML_BOOT_CACHE_DIR: join(d, "cache"), ...env }, stdout: "pipe", stderr: "pipe" });
    return { code: p.exitCode, out: JSON.parse(p.stdout.toString().trim() || "null"), err: p.stderr.toString() };
  }

  test("default: the second process hits; SCRML_TEST_BUNDLE_CACHE=0: every process builds and nothing is stored or created", () => {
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
    expect(b.out.cached).toBe(false); // built, never read
    expect(b.out.n).toBe(a.out.n);
    expect(existsSync(join(off, "cache"))).toBe(false);
    // SCRML_BUNDLE_CACHE=0 (the full switch) through the harness: the same
    const off2 = scratch("tiny-off2");
    writeFileSync(join(off2, "bundle.scrml"), readFileSync(join(on, "bundle.scrml")));
    const c2 = child(off2, { SCRML_BUNDLE_CACHE: "0" });
    expect([c2.code, c2.out.cached, c2.out.n]).toEqual([0, false, a.out.n]);
    expect(existsSync(join(off2, "cache"))).toBe(false);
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

describe("HIGH-1 (the #2179 review): a build that may not match its key is USED but never STORED", () => {
  test("(a) the compiler on disk changed after the process loaded it (probe srcskew): the build by the loaded code is not stored under the new key; a fresh process builds", () => {
    // bundle-cache.js evaluated FROM a fake tree: its REPO_ROOT and its load-time code snapshot are that tree's
    const r = fakeRepo();
    copyFileSync(CACHE_JS, join(r.root, r.files.cacheCode));
    const dir = scratch("cache");
    const impl1 = join(r.root, r.files.impl1Deep);
    const script = join(tmp, `srcskew-${n++}.mjs`);
    writeFileSync(script, `
      import { writeFileSync } from "node:fs";
      const [root, dir, bundle, inputFiles, modules, impl1, edit] = process.argv.slice(2);
      const bc = await import(root + "/compiler/self-host-v2/slice-m1/bundle-cache.js"); // impl#1 "loaded" here
      // an edit after load (a long-lived test shard loads impl#1 with its first file and builds minutes later)
      if (edit === "1") writeFileSync(impl1, "// impl#1 EDITED after this process loaded it\\n");
      const warns = [];
      const label = edit === "1" ? "OLD" : "NEW"; // what the code this process LOADED emits
      const got = bc.cachedBundleChunks({ bundle, modules: JSON.parse(modules), inputFiles: JSON.parse(inputFiles), dir, warn: (s) => warns.push(s),
        build: () => ({ chunks: [{ name: "core.client.js", deps: [], src: "/* impl#1 " + label + " */" }], warnings: [] }) });
      console.log(JSON.stringify({ cached: got.cached, src: got.chunks[0].src, warns }));
    `);
    const run = (edit) => {
      const p = Bun.spawnSync(["bun", script, r.root, dir, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules), impl1, edit], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
      expect([p.exitCode, p.stderr.toString()]).toEqual([0, ""]);
      return JSON.parse(p.stdout.toString().trim());
    };
    const p1 = run("1");
    expect(p1.cached).toBe(false);
    expect(p1.src).toBe("/* impl#1 OLD */"); // the process still uses its build
    // a fresh process on the edited compiler: before r1 it HIT the OLD output under the new key. (Started
    // over a file-clock tick after the edit: a write within COARSE_TICK_MS before a process's start counts
    // as written after it, and the process would — rightly — not store.)
    Bun.sleepSync(30);
    const p2 = run("0");
    expect([p2.cached, p2.src]).toEqual([false, "/* impl#1 NEW */"]);
    expect(p1.warns.join("\n")).toContain("changed after this process loaded it");
    expect(run("0")).toEqual({ cached: true, src: "/* impl#1 NEW */", warns: [] });
  }, { timeout: 60000 });

  test("(b) a source edited WHILE the build read it (probe toctou): not stored under the pre-build key", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const mod = join(r.root, r.files.module);
    const original = readFileSync(mod, "utf8");
    const warns = [];
    const got = cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, warn: (s) => warns.push(s), build: () => {
      writeFileSync(mod, "// EDITED mid-build\n"); // the build read the edited text
      return { chunks: [{ name: "core.client.js", deps: [], src: "/* from the EDITED source */" }], warnings: [] };
    } });
    expect([got.cached, got.chunks[0].src]).toEqual([false, "/* from the EDITED source */"]);
    // back on the original source: before r1 this HIT the edited build under K(original)
    writeFileSync(mod, original);
    const c = counter();
    const again = cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, build: c.build });
    expect([again.cached, again.chunks[0].src]).toEqual([false, "/* build 1 */"]);
    expect(warns.join("\n")).toContain("an input changed while the build ran");
  });

  test("an unchanged tree stores as before (the guards do not refuse a good build)", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const c = counter();
    const warns = [];
    const get = () => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, build: c.build, warn: (s) => warns.push(s) });
    expect(get().cached).toBe(false);
    expect(get().cached).toBe(true);
    expect(warns).toEqual([]);
  });
});

describe("LOW-2: one full off switch, inside cachedBundleChunks (the harness, scrml-boot, lsp-boot and every loadBoot caller)", () => {
  for (const name of ["SCRML_BUNDLE_CACHE"]) {
    test(`${name}=0: every call builds; nothing is read, written or created`, () => {
      const r = fakeRepo();
      const dir = scratch("cache");
      const c = counter();
      const get = (d = dir) => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir: d, root: r.root, build: c.build });
      expect(get().cached).toBe(false); // stored (switch on)
      process.env[name] = "0";
      try {
        expect(get().cached).toBe(false); // the stored entry is NOT read
        expect(get().cached).toBe(false);
        expect(c.count()).toBe(3);
        const fresh = join(scratch("cache"), "never-created");
        expect(get(fresh).cached).toBe(false);
        expect(existsSync(fresh)).toBe(false);
      } finally {
        delete process.env[name];
      }
      expect(get().cached).toBe(true);
    });
  }

  test("SCRML_TEST_BUNDLE_CACHE=0 is the harness's own switch: cachedBundleChunks itself (scrml-boot's path) still caches", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const c = counter();
    const get = () => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, build: c.build });
    process.env.SCRML_TEST_BUNDLE_CACHE = "0";
    try {
      expect(get().cached).toBe(false);
      expect(get().cached).toBe(true);
    } finally {
      delete process.env.SCRML_TEST_BUNDLE_CACHE;
    }
  });
});

describe("NIT-1: the key's environment, the repo-root scrml.toml, and symlinked files", () => {
  test("SCRML_STRICT_BOUNDARY (impl#1 throws on a missing emit boundary under it) is in the key", () => {
    const r = fakeRepo();
    const base = keyOf(r);
    process.env.SCRML_STRICT_BOUNDARY = "1";
    try { expect(keyOf(r)).not.toBe(base); } finally { delete process.env.SCRML_STRICT_BOUNDARY; }
    expect(keyOf(r)).toBe(base);
  });

  test("the repo-root scrml.toml (impl#1's host-import manifest / project-root marker) is in the key", () => {
    const r = fakeRepo();
    const base = keyOf(r);
    writeFileSync(join(r.root, "scrml.toml"), "[project]\n");
    const k1 = keyOf(r);
    expect(k1).not.toBe(base);
    writeFileSync(join(r.root, "scrml.toml"), "[project]\nname = 'x'\n");
    expect(keyOf(r)).not.toBe(k1);
  });

  test("a symlinked file or directory under compiler/src is followed (its content is in the key); a symlink cycle does not hang", () => {
    const r = fakeRepo();
    const outside = scratch("outside");
    writeFileSync(join(outside, "real.js"), "a");
    mkdirSync(join(outside, "d"));
    writeFileSync(join(outside, "d", "x.js"), "x");
    symlinkSync(join(outside, "real.js"), join(r.root, "compiler/src/linked.js"));
    symlinkSync(join(outside, "d"), join(r.root, "compiler/src/linked-dir"));
    symlinkSync(join(r.root, "compiler/src"), join(r.root, "compiler/src/codegen/loop"));
    symlinkSync(join(outside, "missing.js"), join(r.root, "compiler/src/dangling.js"));
    const base = keyOf(r);
    writeFileSync(join(outside, "real.js"), "b");
    const k1 = keyOf(r);
    expect(k1).not.toBe(base);
    writeFileSync(join(outside, "d", "x.js"), "y");
    expect(keyOf(r)).not.toBe(k1);
  });
});

// ── s484-test-bundle-cache-r2 (the #2179 r1 review) ───────────────────────────────────────────────────

const CHILD_BUILD_JS = join(import.meta.dir, "bundle-build-child.js");

/**
 * A fake repo whose impl#1 (compiler/src/api.js) exports `label`, whose harness.js builds a one-chunk bundle
 * from it ("/* impl#1 <label> *\/") and stores it through ITS OWN copy of bundle-cache.js (so REPO_ROOT and
 * the load-time snapshot are the fake tree's) — the real harness's shape: bundle-cache.js first, then impl#1.
 */
function fakeImpl1Repo(label = "OLD") {
  const r = fakeRepo();
  const sm1 = join(r.root, "compiler/self-host-v2/slice-m1");
  copyFileSync(CACHE_JS, join(sm1, "bundle-cache.js"));
  // (absent before r2: the r1 code then builds in-process, which is what the "fails on 8f3a09cb1" check runs)
  if (existsSync(CHILD_BUILD_JS)) copyFileSync(CHILD_BUILD_JS, join(sm1, "bundle-build-child.js"));
  writeFileSync(join(r.root, r.files.impl1), `export const label = ${JSON.stringify(label)};\n`);
  // a package.json bun can parse: the build process runs in this tree, and its stderr now reaches ours (LOW-A)
  writeFileSync(join(r.root, r.files.pkg), `{ "name": "fake-repo" }\n`);
  writeFileSync(join(sm1, "harness.js"), `
    import { cachedBundleChunks } from "./bundle-cache.js";
    import { label } from "../../src/api.js";
    export function buildBundleChunks(bundle, modules) {
      if (label === "BUGGY") throw new Error("E-IMPL1-BUG (the old compiler)");
      return { chunks: [{ name: "core.client.js", deps: [], src: "/* impl#1 " + label + " */" }], warnings: [] };
    }
    export function bundleChunks(bundle, modules, inputFiles, dir, warn) {
      return cachedBundleChunks({ bundle, modules, inputFiles, dir, warn,
        build: () => buildBundleChunks(bundle, modules),
        child: { module: import.meta.path, fn: "buildBundleChunks", args: [bundle, modules] } });
    }
  `);
  return { ...r, impl1: join(r.root, r.files.impl1), harness: join(sm1, "harness.js") };
}

/** A fresh process on the fake tree: { threw, cached, src } of one bundleChunks call. */
function freshLoad(r, dir) {
  const script = join(tmp, `fresh-${n++}.mjs`);
  writeFileSync(script, `
    const [harness, dir, bundle, inputFiles, modules] = process.argv.slice(2);
    const h = await import(harness);
    try {
      const got = h.bundleChunks(bundle, JSON.parse(modules), JSON.parse(inputFiles), dir, () => {});
      console.log(JSON.stringify({ cached: got.cached, src: got.chunks[0].src }));
    } catch (e) { console.log(JSON.stringify({ threw: e.message })); }
  `);
  const p = Bun.spawnSync(["bun", script, r.harness, dir, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
  expect([p.exitCode, p.stderr.toString()]).toEqual([0, ""]);
  return JSON.parse(p.stdout.toString().trim());
}

describe("R1-HIGH-1 (the #2179 r1 review): impl#1 loaded BEFORE bundle-cache.js — the stored build is the code the key names", () => {
  test("one process: impl#1 loaded, edited on disk, THEN bundle-cache.js + the harness load and build: what is stored is the edited compiler's output", () => {
    const r = fakeImpl1Repo("OLD");
    const dir = scratch("cache");
    const script = join(tmp, `crossload-${n++}.mjs`);
    writeFileSync(script, `
      import { writeFileSync } from "node:fs";
      const [harness, impl1, dir, bundle, inputFiles, modules] = process.argv.slice(2);
      await import(impl1);                                             // an earlier test file loads impl#1
      writeFileSync(impl1, 'export const label = "NEW";\\n');          // the compiler is edited on disk
      const h = await import(harness);                                 // a later file: bundle-cache.js evaluates now
      const warns = [];
      const got = h.bundleChunks(bundle, JSON.parse(modules), JSON.parse(inputFiles), dir, (s) => warns.push(s));
      console.log(JSON.stringify({ cached: got.cached, src: got.chunks[0].src, warns }));
    `);
    const p = Bun.spawnSync(["bun", script, r.harness, r.impl1, dir, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
    expect([p.exitCode, p.stderr.toString()]).toEqual([0, ""]);
    const p1 = JSON.parse(p.stdout.toString().trim());
    expect(p1.cached).toBe(false);
    // a fresh process on the edited tree: on 8f3a09cb1 it HIT "/* impl#1 OLD */" under the edited compiler's key
    expect(freshLoad(r, dir)).toEqual({ cached: true, src: "/* impl#1 NEW */" });
    // and the builder itself got the code on disk (the child build), not its registry's stale module
    expect(p1.src).toBe("/* impl#1 NEW */");
    expect(p1.warns).toEqual([]);
  }, { timeout: 60000 });

  test("a real `bun test` process (the reviewer's registry repro): an earlier FILE loads impl#1, a later file loads the harness and builds", () => {
    const r = fakeImpl1Repo("OLD");
    const dir = scratch("cache");
    const order = join(tmp, `order-${n++}.log`);
    const tdir = scratch("bun-test-registry");
    // one module registry across both files (probe/reg in the review): b.test.js's harness gets a.test.js's impl#1
    writeFileSync(join(tdir, "a.test.js"), `
      import { test } from "bun:test";
      import { appendFileSync, writeFileSync } from "node:fs";
      import { label } from ${JSON.stringify(r.impl1)};
      test("a: loads impl#1, then it is edited", () => {
        appendFileSync(${JSON.stringify(order)}, "a:" + label + "\\n");
        writeFileSync(${JSON.stringify(r.impl1)}, 'export const label = "NEW";\\n');
      });
    `);
    writeFileSync(join(tdir, "b.test.js"), `
      import { test, expect } from "bun:test";
      import { appendFileSync } from "node:fs";
      test("b: loads the harness and builds", async () => {
        const h = await import(${JSON.stringify(r.harness)});
        const got = h.bundleChunks(${JSON.stringify(r.bundle)}, ${JSON.stringify(r.modules)}, ${JSON.stringify(r.inputFiles)}, ${JSON.stringify(dir)}, () => {});
        appendFileSync(${JSON.stringify(order)}, "b:" + got.chunks[0].src + "\\n");
      });
    `);
    const p = Bun.spawnSync(["bun", "test", "./a.test.js", "./b.test.js"], { cwd: tdir, env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
    expect([p.exitCode, p.stderr.toString()]).toEqual([0, expect.stringContaining("2 pass")]);
    // the shape held: a ran first, saw the OLD compiler; b built after the edit
    expect(readFileSync(order, "utf8").trim().split("\n")[0]).toBe("a:OLD");
    expect(freshLoad(r, dir)).toEqual({ cached: true, src: "/* impl#1 NEW */" });
  }, { timeout: 60000 });

  test("the child build: a key file edited while the build runs (even if reverted before it ends) is not stored; the failure of a dying child is not recorded", () => {
    const r = fakeImpl1Repo("NEW");
    const dir = scratch("cache");
    const mod = join(r.root, r.files.module);
    const original = readFileSync(mod, "utf8");
    // a builder module that edits (and reverts) a source mid-build, or dies
    const builder = join(r.root, "compiler/self-host-v2/slice-m1/builder.js");
    writeFileSync(builder, `
      import { readFileSync, writeFileSync } from "node:fs";
      export function revert(mod) {
        const t = readFileSync(mod, "utf8");
        writeFileSync(mod, "// half-saved\\n");
        writeFileSync(mod, t);
        return { chunks: [{ name: "core.client.js", deps: [], src: "/* read mid-edit */" }], warnings: [] };
      }
      export function edit(mod) {
        writeFileSync(mod, "// EDITED mid-build\\n");
        throw new Error("E-HALF-SAVED (a parse error in the half-saved source)");
      }
      export function die() { process.kill(process.pid, "SIGKILL"); }
    `);
    const warns = [];
    const get = (fn) => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, warn: (s) => warns.push(s),
      child: { module: builder, fn, args: [mod] } });
    const a = get("revert");
    expect([a.cached, a.chunks[0].src]).toEqual([false, "/* read mid-edit */"]);
    expect(warns.join("\n")).toContain("was modified while the build ran");
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toEqual([]);
    // MED-A (child form): a failure of a source edited mid-build is not recorded under the key
    expect(() => get("edit")).toThrow("E-HALF-SAVED");
    expect(warns.join("\n")).toContain("not recording the failure");
    writeFileSync(mod, original);
    expect(readdirSync(dir).filter((f) => f.endsWith(".fail"))).toEqual([]);
    // a killed build process: an error, no marker, no lock left
    expect(() => get("die")).toThrow("was killed");
    expect(readdirSync(dir)).toEqual([]);
  }, { timeout: 60000 });

  test("the child build: a good build is stored and hit; its compile failure is recorded and re-thrown", () => {
    const r = fakeImpl1Repo("NEW");
    const dir = scratch("cache");
    expect(freshLoad(r, dir)).toEqual({ cached: false, src: "/* impl#1 NEW */" });
    expect(freshLoad(r, dir)).toEqual({ cached: true, src: "/* impl#1 NEW */" });
    const b = fakeImpl1Repo("BUGGY");
    const bdir = scratch("cache");
    // LOW-A: the message leads with the error's own text, then the build process's stack
    expect(freshLoad(b, bdir).threw.split("\n")[0]).toBe("E-IMPL1-BUG (the old compiler)");
    expect(freshLoad(b, bdir).threw).toContain("the failure is reused");
  }, { timeout: 60000 });
});

describe("MED-A (the #2179 r1 review): the failure marker passes the store guards", () => {
  test("the failfix probe: a process with the BUGGY impl#1 loaded builds after the fix landed — no marker under the fixed key; a fresh process builds the fix", () => {
    const r = fakeImpl1Repo("BUGGY");
    const dir = scratch("cache");
    const script = join(tmp, `failfix-${n++}.mjs`);
    // the probe's order (bundle-cache.js, then impl#1, then the fix lands) and its in-process build
    writeFileSync(script, `
      import { writeFileSync } from "node:fs";
      const [root, impl1, dir, bundle, inputFiles, modules] = process.argv.slice(2);
      const bc = await import(root + "/compiler/self-host-v2/slice-m1/bundle-cache.js");
      const impl = await import(impl1);
      writeFileSync(impl1, 'export const label = "FIXED";\\n');       // the fix lands
      try {
        bc.cachedBundleChunks({ bundle, modules: JSON.parse(modules), inputFiles: JSON.parse(inputFiles), dir, warn: () => {},
          build: () => { if (impl.label === "BUGGY") throw new Error("E-IMPL1-BUG (the old compiler)"); return { chunks: [], warnings: [] }; } });
        console.log("OK");
      } catch (e) { console.log(JSON.stringify(e.message)); }
    `);
    const p = Bun.spawnSync(["bun", script, r.root, r.impl1, dir, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
    expect([p.exitCode, p.stdout.toString().trim()]).toEqual([0, JSON.stringify("E-IMPL1-BUG (the old compiler)")]);
    expect(readdirSync(dir).filter((f) => f.endsWith(".fail"))).toEqual([]); // on 8f3a09cb1: <fixed key>.fail
    expect(freshLoad(r, dir)).toEqual({ cached: false, src: "/* impl#1 FIXED */" });
  }, { timeout: 60000 });

  test("in-process: a source edited while the build read it, and the build throws — no marker under the pre-build key", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const mod = join(r.root, r.files.module);
    const original = readFileSync(mod, "utf8");
    const warns = [];
    expect(() => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, warn: (s) => warns.push(s), build: () => {
      writeFileSync(mod, "// half-saved\n");
      throw new Error("E-HALF-SAVED");
    } })).toThrow("E-HALF-SAVED");
    expect(warns.join("\n")).toContain("not recording the failure");
    writeFileSync(mod, original);
    expect(readdirSync(dir)).toEqual([]);
    const c = counter();
    expect(cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, build: c.build }).cached).toBe(false);
    expect(c.count()).toBe(1);
  });
});

describe("NIT-C / NIT-D (the #2179 r1 review)", () => {
  test("NIT-C: a waiter facing a dead breaker's `.lock.break` polls — it does not burn a CPU until the .break expires", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const key = keyOf(r);
    const dead = Bun.spawnSync(["true"]).pid;
    writeFileSync(join(dir, `${key}.lock`), JSON.stringify({ pid: dead, host: hostname(), t: Date.now(), token: "dead" }), { mode: 0o600 });
    writeFileSync(join(dir, `${key}.lock.break`), "", { mode: 0o600 });
    const aged = new Date(Date.now() - 7 * 1000); // left 7 s ago: expires (10 s) about 3 s from now
    utimesSync(join(dir, `${key}.lock.break`), aged, aged);
    const script = join(tmp, `spin-${n++}.mjs`);
    writeFileSync(script, `
      import { cachedBundleChunks } from ${JSON.stringify(CACHE_JS)};
      const [root, dir, bundle, inputFiles, modules] = process.argv.slice(2);
      const t0 = performance.now(), c0 = process.cpuUsage();
      const got = cachedBundleChunks({ bundle, modules: JSON.parse(modules), inputFiles: JSON.parse(inputFiles), dir, root, build: () => ({ chunks: [], warnings: [] }) });
      const c = process.cpuUsage(c0);
      console.log(JSON.stringify({ cached: got.cached, wall: performance.now() - t0, cpu: (c.user + c.system) / 1000 }));
    `);
    const p = Bun.spawnSync(["bun", script, r.root, dir, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
    expect([p.exitCode, p.stderr.toString()]).toEqual([0, ""]);
    const m = JSON.parse(p.stdout.toString().trim());
    expect(m.cached).toBe(false);
    expect(m.wall).toBeGreaterThan(1500); // it did wait for the .break to expire
    expect(m.cpu).toBeLessThan(m.wall * 0.25); // on 8f3a09cb1: cpu ≈ wall (a busy spin)
  }, { timeout: 60000 });

  test("NIT-D: a deterministic store refusal (a chunk outside the key) is recorded — a later caller builds uncached at once, without waiting on the lock", () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    let builds = 0;
    const build = () => { builds++; return { chunks: [{ name: "elsewhere/extra.client.js", deps: [], src: "/* x */" }], warnings: [] }; };
    const warns = [];
    const get = (o = {}) => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, build, warn: (s) => warns.push(s), ...o });
    expect(get().cached).toBe(false);
    const key = keyOf(r);
    expect(readdirSync(dir).sort()).toEqual([`${key}.nocache`]);
    // a LIVE holder of the lock (this process): before r2 a second caller waited on it (here: the whole bound)
    writeFileSync(join(dir, `${key}.lock`), JSON.stringify({ pid: process.pid, host: hostname(), t: Date.now(), token: "live" }), { mode: 0o600 });
    const t0 = Date.now();
    expect(get({ waitMs: 5000 }).cached).toBe(false);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(builds).toBe(2);
    expect(warns.join("\n")).toContain("not caching this bundle");
    rmSync(join(dir, `${key}.lock`));
    // rebuild ignores the marker (it builds under the lock, is refused again, and re-records it)
    expect(get({ rebuild: true }).cached).toBe(false);
    expect(builds).toBe(3);
  });
});

// ── s484-bundle-cache-followup (the #2179 r2 review) ──────────────────────────────────────────────────

describe("LOW-A (the #2179 r2 review): an impl#1 crash in the child keeps its stack and output", () => {
  test("probe boom: a throw inside the fake impl#1 reaches the parent with the compiler's frame (message, `cause`, the .fail marker) and the child's output", () => {
    const r = fakeImpl1Repo("NEW");
    const dir = scratch("cache");
    // the probe's injected crash: a TypeError at the top of compileScrml, after some debug logging
    writeFileSync(r.impl1, `
      export const label = "NEW";
      export function compileScrml() {
        console.error("IMPL1-DEBUG: compiling (stderr)");
        console.log("IMPL1-DEBUG: compiling (stdout)");
        null.boomField;
        return { chunks: [], warnings: [] };
      }
    `);
    const script = join(tmp, `boom-${n++}.mjs`);
    writeFileSync(script, `
      import { cachedBundleChunks } from ${JSON.stringify(CACHE_JS)};
      const [root, impl1, dir, bundle, inputFiles, modules] = process.argv.slice(2);
      try {
        cachedBundleChunks({ bundle, modules: JSON.parse(modules), inputFiles: JSON.parse(inputFiles), dir, root, warn: () => {},
          child: { module: impl1, fn: "compileScrml", args: [] } });
        console.log(JSON.stringify({ ok: true }));
      } catch (e) {
        console.log(JSON.stringify({ name: e.name, message: e.message, cause: e.cause ? { name: e.cause.name, stack: e.cause.stack } : null }));
      }
    `);
    const run = () => {
      const p = Bun.spawnSync(["bun", script, r.root, r.impl1, dir, r.bundle, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
      expect(p.exitCode).toBe(0);
      return { out: JSON.parse(p.stdout.toString().trim()), stderr: p.stderr.toString() };
    };
    const a = run();
    // the class, the text, and the frame inside the compiler (on 0de49118c: Error, frames of childBuild only)
    expect(a.out.name).toBe("TypeError");
    expect(a.out.message.split("\n")[0]).toContain("boomField");
    expect(a.out.message).toContain("in the build process:");
    expect(a.out.message).toMatch(/compileScrml .*compiler\/src\/api\.js:\d+/);
    expect(a.out.cause.name).toBe("TypeError");
    expect(a.out.cause.stack).toMatch(/compileScrml .*compiler\/src\/api\.js:\d+/);
    // the child's output reached the parent's stderr (both of its streams; never the parent's stdout)
    expect(a.stderr).toContain("bundle cache: output of the build process:");
    expect(a.stderr).toContain("IMPL1-DEBUG: compiling (stderr)");
    expect(a.stderr).toContain("IMPL1-DEBUG: compiling (stdout)");
    // the .fail marker keeps the full text: a later process's re-throw still names the frame
    const marker = readdirSync(dir).filter((f) => f.endsWith(".fail"));
    expect(marker.length).toBe(1);
    expect(JSON.parse(readFileSync(join(dir, marker[0]), "utf8")).message).toMatch(/compiler\/src\/api\.js:\d+/);
    const b = run();
    expect(b.out.message).toContain("the failure is reused");
    expect(b.out.message).toMatch(/compileScrml .*compiler\/src\/api\.js:\d+/);
    expect(b.stderr).toBe(""); // no build ran
  }, { timeout: 60000 });
});

describe("NIT-F (the #2179 r2 review): the child compares a per-file stat snapshot (ctime too), not mtime >= start", () => {
  test("probe cache-revert-p: an edit + revert during the build with the old mtime put back (cp -p, touch -r) is NOT stored", () => {
    const r = fakeImpl1Repo("NEW");
    const dir = scratch("cache");
    const mod = join(r.root, r.files.module);
    const ref = join(tmp, `revert-p-ref-${n++}`);
    const before = statSync(mod);
    const builder = join(r.root, "compiler/self-host-v2/slice-m1/builder-p.js");
    writeFileSync(builder, `
      import { readFileSync, writeFileSync } from "node:fs";
      export function revertP(mod, ref) {
        const ok = (p) => { if (p.exitCode !== 0) throw new Error(p.stderr.toString()); };
        ok(Bun.spawnSync(["cp", "-p", mod, ref]));             // the original, mtime kept
        const t = readFileSync(mod, "utf8");
        writeFileSync(mod, "// half-saved\\n");                // an edit impl#1 may read…
        writeFileSync(mod, t);                                  // …reverted
        ok(Bun.spawnSync(["touch", "-r", ref, mod]));          // with its old mtime put back
        return { chunks: [{ name: "core.client.js", deps: [], src: "/* read mid-edit */" }], warnings: [] };
      }
    `);
    const warns = [];
    const got = cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, warn: (s) => warns.push(s),
      child: { module: builder, fn: "revertP", args: [mod, ref] } });
    expect([got.cached, got.chunks[0].src]).toEqual([false, "/* read mid-edit */"]);
    // the probe's shape held: content, size and mtime are back as they were (on 0de49118c this was stored)
    const after = statSync(mod);
    expect([after.mtimeMs, after.size]).toEqual([before.mtimeMs, before.size]);
    expect(warns.join("\n")).toContain("compiler/self-host-v2/core.scrml was modified while the build ran");
    expect(warns.join("\n")).toContain("ctime");
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toEqual([]);
  }, { timeout: 60000 });

  test("a key file with a FUTURE mtime (a skewed clock, touch -d) does not refuse every build: stored, then hit", () => {
    const r = fakeImpl1Repo("NEW");
    const dir = scratch("cache");
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    utimesSync(r.impl1, future, future);
    const warns = [];
    const get = () => cachedBundleChunks({ bundle: r.bundle, modules: r.modules, inputFiles: r.inputFiles, dir, root: r.root, warn: (s) => warns.push(s),
      child: { module: r.harness, fn: "buildBundleChunks", args: [r.bundle, r.modules] } });
    expect(get().cached).toBe(false);
    expect(warns).toEqual([]); // on 0de49118c: "compiler/src/api.js was modified while the build ran", every time
    expect(get().cached).toBe(true);
  }, { timeout: 60000 });

  test("in-process guard (codeModifiedSinceStart): judged by ctime — a future mtime is not a write, an mtime put back is; it names the file and why", () => {
    const r = fakeRepo();
    const impl1 = join(r.root, r.files.impl1);
    const guard = bc.__guards.codeModifiedSinceStart;
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    utimesSync(impl1, future, future); // (this sets the ctime to now: judge from just after it)
    Bun.sleepSync(20);
    expect(guard(r.root, Date.now())).toBeNull();
    const start = Date.now();
    Bun.sleepSync(20);
    const old = statSync(impl1);
    writeFileSync(impl1, "// edited\n");
    utimesSync(impl1, old.atime, old.mtime); // an mtime-preserving write
    const m = guard(r.root, start);
    expect(m.file).toBe(impl1);
    expect(m.why).toContain("after this process started");
  });

  test("in-process guard: a write whose (coarse-clock) ctime lands just BELOW the start is still judged modified", () => {
    const r = fakeRepo();
    const impl1 = join(r.root, r.files.impl1);
    const guard = bc.__guards.codeModifiedSinceStart;
    Bun.sleepSync(40); // the other fake-repo files are well before the start
    writeFileSync(impl1, "// edited\n");
    const c = statSync(impl1).ctimeMs;
    // the kernel stamps the ctime from its coarse clock, up to a tick behind the fine clock the start is
    // read from: a write just after the start can carry a ctime a few ms below it (unseen before s484)
    const m = guard(r.root, c + 5);
    expect(m?.file).toBe(impl1);
    expect(guard(r.root, c + 40)).toBeNull(); // a write well before the start is not
  });
});

describe("NIT-G (the #2179 r2 review): waiters on a key whose inputs moved re-key instead of each repeating a refused build", () => {
  test("N waiters, a source edited during the first build: at most one refused build, then the new key is built ONCE and the rest hit", async () => {
    const r = fakeRepo();
    const dir = scratch("cache");
    const log = join(tmp, `rekey-builds-${n++}.log`);
    const script = join(tmp, `rekey-racer-${n++}.mjs`);
    writeFileSync(script, `
      import { appendFileSync, readFileSync } from "node:fs";
      import { cachedBundleChunks } from ${JSON.stringify(CACHE_JS)};
      const [root, dir, log, bundle, mod, ...rest] = process.argv.slice(2);
      const warns = [];
      const got = cachedBundleChunks({ bundle, modules: JSON.parse(rest[1]), inputFiles: JSON.parse(rest[0]), dir, root, warn: (s) => warns.push(s), build: () => {
        appendFileSync(log, process.pid + "\\n");
        const src = readFileSync(mod, "utf8");
        Bun.sleepSync(2500); // a slow build: the source is edited while the first one runs
        return { chunks: [{ name: "core.client.js", deps: [], src: "/* " + src.trim() + " */" }], warnings: [] };
      } });
      console.log(JSON.stringify({ cached: got.cached, key: got.key, src: got.chunks[0].src, refused: warns.filter((w) => w.includes("not storing")).length }));
    `);
    const mod = join(r.root, r.files.module);
    const oldKey = keyOf(r);
    const N = 5;
    const procs = Array.from({ length: N }, () => Bun.spawn(["bun", script, r.root, dir, log, r.bundle, mod, JSON.stringify(r.inputFiles), JSON.stringify(r.modules)], { env: cleanEnv(), stdout: "pipe", stderr: "pipe" }));
    // the first build has started (the other racers are waiting on the old key's lock by now): edit the source
    for (let i = 0; i < 400 && !(existsSync(log) && readFileSync(log, "utf8").trim() !== ""); i++) await Bun.sleep(25);
    await Bun.sleep(500);
    writeFileSync(mod, "// EDITED during the build\n");
    const newKey = keyOf(r);
    const outs = await Promise.all(procs.map(async (p) => { await p.exited; return JSON.parse((await new Response(p.stdout).text()).trim()); }));
    const builds = readFileSync(log, "utf8").trim().split("\n").length;
    expect(oldKey).not.toBe(newKey);
    // on 0de49118c: N builds, one after the other, every one refused, nothing stored
    expect(builds).toBe(2);
    expect(outs.reduce((a, o) => a + o.refused, 0)).toBeLessThanOrEqual(1);
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toEqual([`${newKey}.json`]);
    // every racer but the first got the new key's build: one built it, the rest hit
    const moved = outs.filter((o) => o.key === newKey);
    expect(moved.length).toBe(N - 1);
    for (const o of moved) expect(o.src).toBe("/* // EDITED during the build */");
    expect(moved.filter((o) => !o.cached).length).toBe(1);
  }, { timeout: 90000 });
});
