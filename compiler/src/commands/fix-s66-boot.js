// fix-s66-boot.js — the bootstrap's PARSER, loaded in-process for `scrml fix --s66 --boot-reads`
// (opt-in, ruling:user-voice-scrml.md-S489-fix-s66-spike), so a §66 declaration's text can be read
// (s66DeclReads in fix-s66.js). Without `--boot-reads` nothing here is loaded.
//
// impl#1 holds a §66 declaration as a markup element and cannot show what it reads; the bootstrap
// (compiler/self-host-v2, scrml compiled by impl#1) parses §66 text natively. The bundle is the slice-m2
// one (lex → parse → analyze → lower), built by impl#1.
//
// THE LOAD CACHE — the build goes through the bootstrap's content-keyed DISK cache (slice-m1/bundle-cache.js,
// the one the test harness, scrml-boot and lsp-boot use): `$SCRML_BOOT_CACHE_DIR`, else
// `$XDG_CACHE_HOME/scrml/boot-bundle`, else `~/.cache/scrml/boot-bundle`. Its key is a sha256 over the
// bundle's input files (the slice-m2 `bundle.scrml` and every M2 module), every top-level
// compiler/self-host-v2/*.scrml, and the code that builds them (impl#1's compiler/src, native-parser,
// runtime, the build/load scripts, package.json, bun.lock, scrml.toml) — so an edit to any bootstrap
// source, or to impl#1, is a new key and a rebuild; nothing else is. A MISS builds in a child process
// (measured S489: ~50 s, ~2.4 GB peak RSS) and stores the chunks; a HIT evaluates the stored chunks
// (~0.1 s). The cache's own guards (owner / mode checks, a lock per key, a digest per entry) apply.
// `SCRML_BUNDLE_CACHE=0` switches the cache off (every run builds).
//
// Fail closed: any failure to load (the bootstrap sources absent — the published `files` list does not
// carry compiler/self-host-v2 — a build refused, a throw) answers `null`, and the caller keeps the default
// reading (S486's half-migrated refusal), with the reason appended.

import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const SELF_HOST_V2 = join(REPO_ROOT, "compiler", "self-host-v2");
const HARNESS_M1 = join(SELF_HOST_V2, "slice-m1", "harness.js");
const HARNESS_M2 = join(SELF_HOST_V2, "slice-m2", "harness.js");
const BUNDLE_CACHE = join(SELF_HOST_V2, "slice-m1", "bundle-cache.js");
const M2_BUNDLE = join(SELF_HOST_V2, "slice-m2", "bundle.scrml");

let cached; // undefined: not tried; null: unavailable; else the parser
let failure = "";
let status = null; // { key, cached, ms } of the load, once tried

const req = createRequire(import.meta.url);

/** The bootstrap modules this needs, or null when the sources are not present. */
function bootModules() {
  if (!existsSync(HARNESS_M1) || !existsSync(HARNESS_M2) || !existsSync(BUNDLE_CACHE) || !existsSync(M2_BUNDLE)) return null;
  const m1 = req(HARNESS_M1);
  const m2 = req(HARNESS_M2);
  const bc = req(BUNDLE_CACHE);
  return { m1, m2, bc };
}

/** The slice-m2 bundle entry, relative to the repo root. */
export const M2_BUNDLE_REL = join("compiler", "self-host-v2", "slice-m2", "bundle.scrml");

/**
 * The input files of the bundle this loads, under the repo `root`: the slice-m2 `bundle.scrml` and every
 * M2 module that exists (as slice-m1/harness.js bundleInputFiles — what the bundle cache keys). Null when
 * the bootstrap sources are not present.
 */
export function bootInputFiles(root = REPO_ROOT) {
  const b = bootModules();
  if (!b) return null;
  const shv2 = join(root, "compiler", "self-host-v2");
  return [join(root, M2_BUNDLE_REL), ...b.m2.M2_MODULES.map((m) => join(shv2, m))].filter((f) => existsSync(f));
}

/**
 * The load cache's location for the bundle this loads: `{ key, dir, file }` — `key` the content key
 * (bundle-cache.js bundleKey over the slice-m2 bundle's inputs and identity, under the repo `root`), `file`
 * the entry a hit reads. Null when the bootstrap sources are not present. (`root` other than the repo's:
 * the invalidation test's fake tree.)
 */
export function bootCacheEntry(root = REPO_ROOT) {
  const b = bootModules();
  if (!b) return null;
  const { m2, bc } = b;
  const key = bc.bundleKey(bootInputFiles(root), bc.bundleIdentity(join(root, M2_BUNDLE_REL), m2.M2_MODULES, root), root);
  const dir = bc.cacheDir();
  return { key, dir, file: join(dir, key + ".json") };
}

/**
 * The bootstrap's `parse.parseFile(path, src, firstId)` — or null when it cannot be loaded (`bootWhy()`
 * says why). Loaded once per process, synchronously (fixS66 is synchronous). `notify(text)`, when given,
 * is told before a build that is not a cache hit (the CLI prints it: a first run waits ~50 s).
 */
export function bootParseFile(notify) {
  if (cached !== undefined) return cached;
  cached = null;
  const t0 = performance.now();
  try {
    const b = bootModules();
    if (!b) { failure = "the bootstrap sources (compiler/self-host-v2) are not present"; return null; }
    const { m1, m2 } = b;
    if (typeof notify === "function") {
      const e = bootCacheEntry();
      if (e && !existsSync(e.file)) notify(`loading the bootstrap's parser: no cached build for these sources (key ${e.key}) — building it once (~1 min, ~2.5 GB) into ${e.dir}; later runs load it in ~0.1 s`);
    }
    const built = m1.bundleChunks(M2_BUNDLE, m2.M2_MODULES);
    const mods = m1.evaluateChunks(built.chunks);
    status = { key: built.key ?? null, cached: built.cached === true, ms: Math.round(performance.now() - t0) };
    if (!mods || !mods.parse || typeof mods.parse.parseFile !== "function") { failure = "the bootstrap bundle has no parser"; return null; }
    cached = mods.parse.parseFile;
  } catch (e) {
    failure = `the bootstrap could not be loaded (${String(e && e.message ? e.message : e).split("\n")[0]})`;
    cached = null;
  }
  return cached;
}

/** Why `bootParseFile()` answered null ("" when it did not). */
export function bootWhy() {
  return failure;
}

/** The last load's `{ key, cached, ms }` (null before one ran, or when the sources are absent). */
export function bootLoadStatus() {
  return status;
}
