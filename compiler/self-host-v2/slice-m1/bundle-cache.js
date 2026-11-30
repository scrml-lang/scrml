// bundle-cache.js — the content-keyed DISK cache of built bootstrap bundles (s484-test-bundle-cache).
//
// Building a bootstrap bundle is impl#1 compiling the self-host-v2 .scrml sources: the slice-m2 bundle
// takes ~55 s and ~2.2 GB peak RSS (S484 measurement), while evaluating the built chunks takes ~70 ms and
// ~130 MB. Before this cache every `bun test` process that touched the bootstrap built it again. Now the
// built chunks are stored on disk under a key that is a content hash of EVERY input the build is a
// function of, and every process with the same inputs evaluates the stored chunks instead.
//
// THE KEY (keyFiles + bundleKey) — a stale hit means tests silently test the wrong compiler, so the key is
// deliberately conservative (it over-invalidates rather than under-):
//   - CACHE_FORMAT, the bun version, package.json and bun.lock (impl#1's dependencies: acorn, …);
//   - the bundle path and the ordered module list (the entry's identity, not only its files);
//   - the bundle + every listed module, and EVERY compiler/self-host-v2/*.scrml (impl#1 follows imports to
//     files the module list does not name — e.g. elements/host-surface/schema land in the chunks);
//   - all of compiler/src/ (impl#1 itself), compiler/native-parser/ (imported by compiler/src AND by the
//     collision lint), compiler/runtime/ (stdlib shims impl#1 copies);
//   - the build/load code: slice-m1/harness.js, this file, scripts/lint-duplicate-fn.js.
// A post-build guard refuses to STORE a build that emitted a chunk for a source file the key does not
// cover (the build is still used, uncached) — so a new import outside the keyed set cannot go stale.
//
// THE COLLISION LINT (s479-import-shadow, E-SCOPE-010) runs inside the build; a refused build throws and is
// never stored. An entry therefore exists only for inputs that passed the lint, and the lint's code is in
// the key: a hit carries the lint's (passing) verdict for exactly those inputs. Warnings are stored in the
// entry and returned as on a build.
//
// CONCURRENCY — 8+ hook shards and several worktrees race on one directory:
//   - publish is write-temp + rename (atomic on one filesystem): a reader sees a whole entry or none;
//   - each entry carries a sha256 of its payload; a corrupt / partial / foreign entry is rebuilt, never
//     executed;
//   - at most one build per key: `<key>.lock` (O_EXCL). Waiters poll for the entry. A lock whose holder
//     is dead (same host) or older than LOCK_STALE_MS is broken; a waiter that waits past the wait bound
//     builds itself. Never a deadlock, never an unbounded hang.
//
// LOCATION / SECURITY — the cached chunks are EXECUTED (they are the compiler), so whoever can write the
// directory runs code in every test, scrml-boot and lsp-boot process (g-boot-bundle-cache-executes-as-code-s474).
// The directory is scrml-boot's own: $SCRML_BOOT_CACHE_DIR, else $XDG_CACHE_HOME/scrml/boot-bundle, else
// ~/.cache/scrml/boot-bundle — per-user. It is created 0700 and entries 0600. A directory or entry that is
// not owned by the current user, or is group/world-writable, or (entry) is not a regular file is NOT read
// or written (the build runs uncached) — the capable form the s474 gap record names, as ssh does for ~/.ssh.
// Disk growth is bounded: the KEEP most recently used entries are kept (a hit refreshes the mtime).
//
// SCRML_TEST_BUNDLE_CACHE=0 (read by harness.js) bypasses this module for the test harness: every process
// builds, as before the cache.

import { createHash } from "node:crypto";
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync,
} from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";

export const CACHE_FORMAT = "scrml-bundle-cache/1";
export const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");

const LOCK_STALE_MS = 30 * 60 * 1000;
const POLL_MS = 200;

function envInt(name, dflt) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : dflt;
}

/** The per-user cache directory (scrml-boot's). */
export function cacheDir() {
  if (process.env.SCRML_BOOT_CACHE_DIR) return process.env.SCRML_BOOT_CACHE_DIR;
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "scrml", "boot-bundle");
}

function listFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listFiles(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/** Every file the build is a function of (see the header). `root` is the repo root (a test passes a fake tree). */
export function keyFiles(inputFiles, root = REPO_ROOT) {
  const shv2 = join(root, "compiler", "self-host-v2");
  const files = new Set(inputFiles.map((f) => resolve(f)));
  if (existsSync(shv2)) for (const f of readdirSync(shv2)) if (f.endsWith(".scrml")) files.add(join(shv2, f));
  for (const d of ["src", "native-parser", "runtime"]) for (const f of listFiles(join(root, "compiler", d))) files.add(f);
  for (const f of [
    join(shv2, "slice-m1", "harness.js"),
    join(shv2, "slice-m1", "bundle-cache.js"),
    join(root, "scripts", "lint-duplicate-fn.js"),
    join(root, "package.json"),
    join(root, "bun.lock"),
  ]) if (existsSync(f)) files.add(f);
  return files;
}

/**
 * The cache key: a sha256 over CACHE_FORMAT, the bun version, `extra` (the bundle identity), and the
 * path + content of every key file. `inputFiles` alone (no `extra`) is scrml-boot's historical signature.
 */
export function bundleKey(inputFiles, extra = "", root = REPO_ROOT) {
  const h = createHash("sha256");
  h.update(CACHE_FORMAT + "\0bun@" + Bun.version + "\0" + extra + "\0");
  for (const f of [...keyFiles(inputFiles, root)].sort()) {
    h.update(relative(root, f).split(sep).join("/") + "\0");
    h.update(readFileSync(f));
    h.update("\0");
  }
  return h.digest("hex").slice(0, 32);
}

/** The identity of a bundle build: its entry and its ordered module list (paths relative to the repo root). */
export function bundleIdentity(bundle, modules, root = REPO_ROOT) {
  return JSON.stringify({ bundle: relative(root, resolve(bundle)).split(sep).join("/"), modules });
}

// ── trust (g-boot-bundle-cache-executes-as-code-s474) ─────────────────────────────────────────────────

function untrusted(st, what) {
  if (typeof process.getuid !== "function") return null; // no POSIX ownership (Windows): per-user profile dir
  if (st.uid !== process.getuid()) return `${what} is not owned by the current user`;
  if ((st.mode & 0o022) !== 0) return `${what} is group- or world-writable`;
  return null;
}

/** Why `dir` may not hold executed code, or null when it may. Creates it (0700) when missing. */
function dirProblem(dir) {
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { return `cannot create ${dir} (${e.message})`; }
  let st;
  try { st = statSync(dir); } catch (e) { return `cannot stat ${dir} (${e.message})`; }
  if (!st.isDirectory()) return `${dir} is not a directory`;
  return untrusted(st, `the cache directory ${dir}`);
}

// ── entries ───────────────────────────────────────────────────────────────────────────────────────────

function digestOf(payload) {
  return createHash("sha256").update(payload).digest("hex");
}

/** The stored { chunks, warnings } for `key`, or null (missing, untrusted, torn, foreign or corrupt). */
function readEntry(file, key, identity) {
  let st;
  try { st = lstatSync(file); } catch { return null; }
  if (!st.isFile() || untrusted(st, "entry")) return null;
  try {
    const data = JSON.parse(readFileSync(file, "utf8"));
    if (data.format !== CACHE_FORMAT || data.key !== key || data.identity !== identity || typeof data.payload !== "string") return null;
    if (digestOf(data.payload) !== data.digest) return null;
    const p = JSON.parse(data.payload);
    if (!Array.isArray(p.chunks) || !Array.isArray(p.warnings)) return null;
    for (const c of p.chunks) if (!c || typeof c.src !== "string" || !Array.isArray(c.deps) || !(c.name === null || typeof c.name === "string")) return null;
    try { const now = new Date(); utimesSync(file, now, now); } catch { /* LRU refresh is best-effort */ }
    return p;
  } catch {
    return null;
  }
}

function publish(dir, file, key, identity, built, keep) {
  const payload = JSON.stringify({ chunks: built.chunks, warnings: plain(built.warnings ?? []) });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify({ format: CACHE_FORMAT, key, identity, digest: digestOf(payload), payload }), { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  prune(dir, keep);
}

/** Warnings as plain data (what a cache hit returns), so a hit and a build return the same shape. */
function plain(warnings) {
  try { return JSON.parse(JSON.stringify(warnings)); } catch { return []; }
}

/** Keep the `keep` most recently used entries; drop old temp / broken-lock leftovers. */
export function prune(dir, keep) {
  let names;
  try { names = readdirSync(dir); } catch { return; }
  const now = Date.now();
  const entries = [];
  for (const f of names) {
    const p = join(dir, f);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (f.endsWith(".json")) entries.push({ p, t: st.mtimeMs });
    else if ((f.endsWith(".tmp") || f.includes(".lock.stale.")) && now - st.mtimeMs > 60 * 60 * 1000) rmSync(p, { force: true });
  }
  entries.sort((a, b) => b.t - a.t);
  for (const e of entries.slice(keep)) rmSync(e.p, { force: true });
}

// ── the lock ──────────────────────────────────────────────────────────────────────────────────────────

function tryLock(lock) {
  try {
    const fd = openSync(lock, "wx", 0o600);
    try { writeSync(fd, JSON.stringify({ pid: process.pid, host: hostname(), t: Date.now() })); } finally { closeSync(fd); }
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

/** True when the lock's holder is gone: dead on this host, or the lock is older than LOCK_STALE_MS. */
function lockStale(lock) {
  let st, info;
  try { st = statSync(lock); } catch { return false; } // gone: not stale, just free
  if (Date.now() - st.mtimeMs > LOCK_STALE_MS) return true;
  try { info = JSON.parse(readFileSync(lock, "utf8")); } catch {
    // written between open and write, or garbage: stale only once it has had time to be written
    return Date.now() - st.mtimeMs > 10 * 1000;
  }
  return info.host === hostname() && Number.isInteger(info.pid) && !alive(info.pid);
}

function breakLock(lock) {
  // rename first: of several waiters breaking one stale lock, exactly one rename succeeds
  const aside = `${lock}.stale.${process.pid}.${Math.random().toString(36).slice(2)}`;
  try { renameSync(lock, aside); rmSync(aside, { force: true }); } catch { /* someone else broke it */ }
}

const sleep = (ms) => Bun.sleepSync(ms);

// ── the cached build ──────────────────────────────────────────────────────────────────────────────────

/**
 * `build()` → { chunks, warnings }, through the disk cache. Returns { chunks, warnings, cached, key }.
 * opts: dir (default cacheDir()), rebuild (skip the read, still store), log (progress), warn (a cache
 * problem — the build still runs; default `log`), keep (entries kept, default
 * $SCRML_BUNDLE_CACHE_KEEP or 24), waitMs (how long to wait on another builder, default
 * $SCRML_BUNDLE_LOCK_WAIT_S or 900 s), root (repo root; a test passes a fake tree).
 */
export function cachedBundleChunks({ bundle, modules, inputFiles, build, dir = cacheDir(), rebuild = false, log, warn = log, keep, waitMs, root = REPO_ROOT }) {
  keep ??= envInt("SCRML_BUNDLE_CACHE_KEEP", 24);
  waitMs ??= envInt("SCRML_BUNDLE_LOCK_WAIT_S", 900) * 1000;
  const identity = bundleIdentity(bundle, modules, root);
  const key = bundleKey(inputFiles, identity, root);
  const problem = dirProblem(dir);
  if (problem) {
    warn?.(`bundle cache: not using it — ${problem} (the cache is executed code; g-boot-bundle-cache-executes-as-code-s474); building uncached`);
    return { ...build(), cached: false, key };
  }
  const file = join(dir, key + ".json");
  const lock = join(dir, key + ".lock");
  const hit = () => {
    const e = rebuild ? null : readEntry(file, key, identity);
    return e && { chunks: e.chunks, warnings: e.warnings, cached: true, key };
  };
  const buildAndStore = () => {
    const built = build();
    const uncovered = uncoveredChunks(built.chunks, inputFiles, root);
    if (uncovered.length > 0) {
      warn?.(`bundle cache: not storing — the build emitted chunks for sources outside the key (${uncovered.join(", ")}); add them to keyFiles`);
    } else {
      try { publish(dir, file, key, identity, built, keep); } catch (e) { warn?.(`bundle cache: could not store (${e.message}); continuing uncached`); }
    }
    return { chunks: built.chunks, warnings: plain(built.warnings ?? []), cached: false, key };
  };

  const first = hit();
  if (first) return first;
  const deadline = Date.now() + waitMs;
  let waited = false;
  for (;;) {
    let locked;
    try { locked = tryLock(lock); } catch (e) {
      warn?.(`bundle cache: cannot lock (${e.message}); building unlocked`);
      return buildAndStore();
    }
    if (locked) {
      try {
        const h = hit(); // published while we raced for the lock
        if (h) return h;
        if (!waited) log?.("bundle cache: building the bootstrap bundle with impl#1 (stored for later processes)…");
        return buildAndStore();
      } finally {
        rmSync(lock, { force: true });
      }
    }
    if (!waited) { waited = true; log?.("bundle cache: another process is building this bundle; waiting for it…"); }
    if (lockStale(lock)) { breakLock(lock); continue; }
    if (Date.now() > deadline) {
      warn?.(`bundle cache: waited ${Math.round(waitMs / 1000)} s on another builder; building here`);
      return buildAndStore();
    }
    sleep(POLL_MS);
    const h = hit();
    if (h) return h;
  }
}

/** Chunks whose source file is not in the key's file set (a `name` maps to `<common dir>/<name ∖ .client.js>.scrml`). */
export function uncoveredChunks(chunks, inputFiles, root = REPO_ROOT) {
  const keyed = keyFiles(inputFiles, root);
  const base = commonDir(inputFiles.map((f) => resolve(f)));
  const out = [];
  for (const c of chunks) {
    if (c.name === null) continue;
    const src = join(base, c.name.replace(/\.client\.js$/, ".scrml"));
    if (!keyed.has(src)) out.push(c.name);
  }
  return out;
}

function commonDir(files) {
  if (files.length === 0) return REPO_ROOT;
  let parts = dirname(files[0]).split(sep);
  for (const f of files.slice(1)) {
    const q = dirname(f).split(sep);
    let i = 0;
    while (i < parts.length && i < q.length && parts[i] === q[i]) i++;
    parts = parts.slice(0, i);
  }
  return parts.join(sep) || sep;
}
