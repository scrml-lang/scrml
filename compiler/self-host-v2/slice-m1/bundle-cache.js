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
//     collision lint), compiler/runtime/ (stdlib shims impl#1 copies); symlinks are followed;
//   - the build/load code: slice-m1/harness.js, this file, scripts/lint-duplicate-fn.js;
//   - the repo-root scrml.toml (impl#1's host-import manifest / project-root marker);
//   - the environment impl#1 reads that can change what it emits (KEY_ENV: SCRML_STRICT_BOUNDARY turns a
//     missing emit boundary into a throw). The other variables impl#1 reads are logging only.
// NOT in the key: the CONTENTS of node_modules (bun.lock names them; a stale install shares a key with a
// correct one — run `bun install`).
//
// THE CHILD BUILD (s484 r2, #2179 r1 review R1-HIGH-1) — the key is hashed from DISK, but a build made in
// this process is a function of the code LOADED into it, and a long-lived process may have loaded impl#1
// long before: `bun test` shares ONE module registry across every file of a shard, so an earlier file that
// imported compiler/src/api.js hands its impl#1 — edited on disk since — to a later file's build, and no
// snapshot this module takes can predate that load. So a build that is to be STORED runs in a fresh
// process (`child`: bundle-build-child.js): it hashes the key from disk FIRST, then loads impl#1 and builds,
// then hashes again. What is stored is the output of the code that was hashed, by construction. The
// harness and scrml-boot pass `child`; a caller that passes only `build` (the fake-tree tests) builds
// in-process under the weaker guards below.
//
// THE STORE GUARDS — a build is still USED, but is not STORED, and its failure is not RECORDED (it runs
// uncached, with a warning), when:
//   - (child) the key the child hashed before loading impl#1 is not the key this process locked, or the
//     child's key after the build differs from it, or a key file's stat (mtime, ctime, size) after the build
//     differs from the child's snapshot taken before its first hash — an edit during the build, even one
//     reverted before it ended with its old mtime put back (`touch -r`, `cp -p`, `rsync -t`: the kernel-set
//     ctime still moved; NIT-F of the #2179 r2 review). Equality with the snapshot, not "newer than the
//     start": a key file with a future mtime does not refuse every build. Residual: an edit + revert whose
//     final ctime lands in the same kernel timestamp tick as the snapshot's (see bundle-build-child.js);
//   - (in-process) the code part of the key (codeHash: impl#1, native-parser, runtime, the build/load/lint
//     code, package.json, bun.lock, KEY_ENV) on disk differs from the snapshot taken when this module was
//     first evaluated, or — for the real repo — a code file's CTIME is at or after this process's start
//     (performance.timeOrigin: whatever it loaded, it loaded after it started; the ctime, because a
//     mtime-preserving copy — cp -p, rsync -t, touch -r/-d — cannot put it back, and a future mtime cannot
//     refuse every build), or the key recomputed after the build differs from the key computed before it.
//     A write within the kernel timestamp tick after the process start (a ctime below it) is covered, for
//     ONE Linux tick, by moving the start back that tick (COARSE_TICK_MS); a longer coarse-clock lag (a VM
//     whose timer tick stalls several ticks, Windows ~15.6 ms, HFS+ 1 s) is a residual. This guard gates no
//     production store: the real bundles store through the child (THE CHILD BUILD), which does not use it;
//   - it emitted a chunk for a source file the key does not cover (a new import outside the keyed set).
//     This one is DETERMINISTIC (the same inputs refuse the same way), so it is recorded too: a
//     `<key>.nocache` marker (under the guards above) for FAIL_TTL lets waiters and later processes build
//     uncached at once, in parallel, instead of each taking the lock in turn to be refused (NIT-D).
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
//   - at most one build per key: `<key>.lock` (O_EXCL, holding a per-acquisition token). Waiters poll for
//     the entry. A lock whose holder is dead (same host) or older than LOCK_STALE_MS is TAKEN OVER in one
//     step (takeOverLock: breakers exclude each other, re-check it is still the lock judged stale, and
//     rename their own lock over it — never an instant with no lock); a holder removes the lock only
//     while it still holds its own token. A waiter that waits past the wait bound builds itself. Never a
//     deadlock, never an unbounded hang;
//   - a build that THROWS leaves `<key>.fail` (the error text — for a child build, with the child's stack:
//     the error re-thrown here carries it in its message and `cause`, and the child's output is forwarded
//     to stderr; LOW-A of the #2179 r2 review) for FAIL_TTL; a waiter, or a later process,
//     re-throws it instead of repeating the failed build (N processes would otherwise fail one after the
//     other, each behind the lock). The marker passes the store guards first (MED-A of the #2179 r1
//     review): a failure by code or of sources the key does not name — an old compiler, a half-saved
//     source — is not recorded under the key, so a fix is never answered with the failure it fixed. A
//     child build that dies (a kill, OOM) records nothing. A fixed source is a new key; a transient
//     failure retries after the TTL ($SCRML_BUNDLE_FAIL_TTL_S, default 120 s) or with `rebuild`
//     (scrml-boot --rebuild).
//
// LOCATION / SECURITY — the cached chunks are EXECUTED (they are the compiler), so whoever can write the
// directory runs code in every test, scrml-boot and lsp-boot process (g-boot-bundle-cache-executes-as-code-s474).
// The directory is scrml-boot's own: $SCRML_BOOT_CACHE_DIR, else $XDG_CACHE_HOME/scrml/boot-bundle, else
// ~/.cache/scrml/boot-bundle — per-user. It is created 0700 and entries 0600. A directory or entry that is
// not owned by the current user, or is group/world-writable, or (entry) is not a regular file is NOT read
// or written (the build runs uncached) — the capable form the s474 gap record names, as ssh does for ~/.ssh.
// One exception: the DEFAULT directory (not an explicit $SCRML_BOOT_CACHE_DIR), when it is the user's own
// real directory and only its mode is too open (an older scrml-boot created it 0777 & ~umask — 0775 under a
// umask of 002), is tightened to 0700 and used; entries are still owner-checked one by one. An explicit
// directory is never chmod-ed: the warning names the exact `chmod`.
// Disk growth is bounded: the KEEP most recently used entries are kept (a hit refreshes the mtime).
//
// THE OFF SWITCHES — SCRML_BUNDLE_CACHE=0 makes cachedBundleChunks build every time and never read, write
// or create anything on disk, for EVERY caller: the test harness, scrml-boot, lsp-boot and every loadBoot
// caller (no cached entry is executed anywhere). It is for a targeted run (one slice dir, one file, a CLI
// call): over the whole suite every process that compiles through scrml-boot builds the slice-m2 bundle
// itself (~55 s, ~2.2 GB each) — measured S484 r1, 8 shards: four shards hit the 1200 s shard timeout.
// SCRML_TEST_BUNDLE_CACHE=0 (read by harness.js) is the narrower, suite-sized switch: the test harness's
// bundles (loadBundle / bundleChunks) are built in every process as before the cache; scrml-boot keeps its
// cache (as it did before S484). To rule out a stale entry for the whole suite, point
// SCRML_BOOT_CACHE_DIR at an empty directory instead: every key is built once, by the current code.

import { createHash } from "node:crypto";
import {
  chmodSync, closeSync, constants as fsc, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync,
} from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";

export const CACHE_FORMAT = "scrml-bundle-cache/1";
export const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");

/** Environment impl#1 reads at load time that can change what it emits (the rest it reads is logging only). */
export const KEY_ENV = ["SCRML_STRICT_BOUNDARY"];

const LOCK_STALE_MS = 30 * 60 * 1000;
const MAX_REKEYS = 3;
const POLL_MS = 200;

function envInt(name, dflt) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : dflt;
}

/** False when the cache is switched off for every caller (SCRML_BUNDLE_CACHE=0; see THE OFF SWITCHES). */
export function cacheEnabled() {
  return process.env.SCRML_BUNDLE_CACHE !== "0";
}

function defaultCacheDir() {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "scrml", "boot-bundle");
}

/** The per-user cache directory (scrml-boot's). */
export function cacheDir() {
  return process.env.SCRML_BOOT_CACHE_DIR || defaultCacheDir();
}

/** Every regular file under `dir`, following symlinks (a directory reached twice is listed once). */
function listFiles(dir, out = [], seen = new Set()) {
  let real;
  try { real = realpathSync(dir); } catch { return out; }
  if (seen.has(real)) return out;
  seen.add(real);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    let kind = e;
    if (e.isSymbolicLink()) {
      try { kind = statSync(p); } catch { continue; } // dangling: nothing to import or read
    }
    if (kind.isDirectory()) listFiles(p, out, seen);
    else if (kind.isFile()) out.push(p);
  }
  return out;
}

/** The CODE the build runs (as opposed to the sources it compiles): impl#1 and the build/load code. */
export function codeFiles(root = REPO_ROOT) {
  const shv2 = join(root, "compiler", "self-host-v2");
  const files = new Set();
  for (const d of ["src", "native-parser", "runtime"]) for (const f of listFiles(join(root, "compiler", d))) files.add(f);
  for (const f of [
    join(shv2, "slice-m1", "harness.js"),
    join(shv2, "slice-m1", "bundle-cache.js"),
    join(shv2, "slice-m1", "bundle-build-child.js"),
    join(root, "scripts", "lint-duplicate-fn.js"),
    join(root, "package.json"),
    join(root, "bun.lock"),
    join(root, "scrml.toml"),
  ]) if (existsSync(f)) files.add(f);
  return files;
}

/** Every file the build is a function of (see the header). `root` is the repo root (a test passes a fake tree). */
export function keyFiles(inputFiles, root = REPO_ROOT) {
  const shv2 = join(root, "compiler", "self-host-v2");
  const files = new Set(inputFiles.map((f) => resolve(f)));
  if (existsSync(shv2)) for (const f of readdirSync(shv2)) if (f.endsWith(".scrml")) files.add(join(shv2, f));
  for (const f of codeFiles(root)) files.add(f);
  return files;
}

function keyEnv() {
  return KEY_ENV.map((n) => `${n}=${process.env[n] ?? ""}`).join("\0");
}

function hashFiles(h, files, root) {
  for (const f of [...files].sort()) {
    h.update(relative(root, f).split(sep).join("/") + "\0");
    h.update(readFileSync(f));
    h.update("\0");
  }
}

/**
 * The cache key: a sha256 over CACHE_FORMAT, the bun version, KEY_ENV, `extra` (the bundle identity), and
 * the path + content of every key file.
 */
export function bundleKey(inputFiles, extra = "", root = REPO_ROOT) {
  const h = createHash("sha256");
  h.update(CACHE_FORMAT + "\0bun@" + Bun.version + "\0" + keyEnv() + "\0" + extra + "\0");
  hashFiles(h, keyFiles(inputFiles, root), root);
  return h.digest("hex").slice(0, 32);
}

/** A hash of the code part of the key (codeFiles + KEY_ENV) — what the store guard compares. */
export function codeHash(root = REPO_ROOT) {
  const h = createHash("sha256");
  h.update(keyEnv() + "\0");
  hashFiles(h, codeFiles(root), root);
  return h.digest("hex");
}

// The code this process has loaded, as far as an in-process build is concerned: hashed when this module is
// first evaluated (harness.js imports it first). See THE STORE GUARDS (in-process) in the header; a stored
// build of the real bundles runs in a child (THE CHILD BUILD) and does not rely on it.
const LOADED_CODE = codeHash(REPO_ROOT);

/**
 * A code file written at or after `start` (this process's start: it may differ from what the process
 * loaded) as { file, why }, or null. Judged by the CTIME, which the kernel sets on every write and
 * `touch -r` / `cp -p` / `rsync -t` cannot put back — not the mtime, which they can, and which a skewed
 * clock or `touch -d` can put in the future, refusing every build (NIT-F of the #2179 r2 review).
 * The kernel stamps the ctime from its COARSE clock, up to one tick behind `start` (a fine clock), so a
 * write just after the start can carry a ctime below it (measured s484: ~1 in 2000 writes, ~1 ms below).
 * The child build compares a stat snapshot for equality and uses no start time (bundle-build-child.js);
 * here the start is already past when this runs, so it is moved back by COARSE_TICK_MS instead — a write in
 * that window before the start is judged modified too (the build is used uncached: the safe side). That
 * covers one Linux tick only; a longer coarse-clock lag (a VM's stalled timer tick, Windows ~15.6 ms, HFS+
 * 1 s) is a residual. This guard gates no production store (harness.js and scrml-boot store through the child).
 */
const COARSE_TICK_MS = 10; // one jiffy at the lowest Linux HZ (100)
function codeModifiedSinceStart(root, start = performance.timeOrigin) {
  const now = Date.now();
  const since = start - COARSE_TICK_MS;
  for (const f of codeFiles(root)) {
    let st;
    try { st = statSync(f); } catch { return { file: f, why: "it disappeared" }; }
    if (st.ctimeMs > now + 1000) return { file: f, why: `its change time ${new Date(st.ctimeMs).toISOString()} is in the future (now ${new Date(now).toISOString()}: the clock moved back?) — every in-process build is refused until it is rewritten after that time` };
    if (st.ctimeMs >= since) return { file: f, why: `it was written at ${new Date(st.ctimeMs).toISOString()}, at or after this process started at ${new Date(start).toISOString()} (within the file clock's tick)` };
  }
  return null;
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

/**
 * Why `dir` may not hold executed code, or null when it may. Creates it (0700) when missing; tightens the
 * DEFAULT directory to 0700 when it is the user's own real directory and only its mode is too open.
 */
function dirProblem(dir, warn) {
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { return `cannot create ${dir} (${e.message})`; }
  let st, lst;
  try { st = statSync(dir); lst = lstatSync(dir); } catch (e) { return `cannot stat ${dir} (${e.message})`; }
  if (!st.isDirectory()) return `${dir} is not a directory`;
  const own = typeof process.getuid === "function" && st.uid === process.getuid();
  if (own && (st.mode & 0o022) !== 0 && !lst.isSymbolicLink() && resolve(dir) === resolve(defaultCacheDir())) {
    try {
      chmodSync(dir, 0o700);
      st = statSync(dir);
      warn?.(`bundle cache: tightened ${dir} to 0700 (it was group/world-writable; an older scrml-boot created it under the umask)`);
    } catch { /* fall through to the refusal, which names the chmod */ }
  }
  const problem = untrusted(st, `the cache directory ${dir}`);
  if (problem && own && (st.mode & 0o022) !== 0) return `${problem} — to use it: chmod go-w ${dir}`;
  return problem;
}

// ── entries ───────────────────────────────────────────────────────────────────────────────────────────

function digestOf(payload) {
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * `file`'s text and stat when it is a regular file the current user owns and only they can write, else
 * null. Opened first (O_NOFOLLOW) and checked on the open descriptor, so what is checked is what is read
 * (no lstat-then-read-by-path window).
 */
function readTrusted(file, what) {
  let fd;
  try { fd = openSync(file, fsc.O_RDONLY | (fsc.O_NOFOLLOW ?? 0)); } catch { return null; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || untrusted(st, what)) return null;
    return { st, text: readFileSync(fd, "utf8") };
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** The stored { chunks, warnings } for `key`, or null (missing, untrusted, torn, foreign or corrupt). */
function readEntry(file, key, identity) {
  const got = readTrusted(file, "entry");
  if (!got) return null;
  try {
    const data = JSON.parse(got.text);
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

/** Write `text` to `file` atomically (temp + rename), 0600. */
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function publish(dir, file, key, identity, built, keep) {
  const payload = JSON.stringify({ chunks: built.chunks, warnings: plain(built.warnings ?? []) });
  writeAtomic(file, JSON.stringify({ format: CACHE_FORMAT, key, identity, digest: digestOf(payload), payload }));
  prune(dir, keep);
}

/** Warnings as plain data (what a cache hit returns), so a hit and a build return the same shape. */
function plain(warnings) {
  try { return JSON.parse(JSON.stringify(warnings)); } catch { return []; }
}

// ── the failure marker (LOW-1 of the #2179 review) ────────────────────────────────────────────────────

function failTtlMs() {
  return envInt("SCRML_BUNDLE_FAIL_TTL_S", 120) * 1000;
}

/** Write a marker (a failure, or an uncacheable build) for `key` — best-effort. */
function recordMarker(file, key, identity, message) {
  try { writeAtomic(file, JSON.stringify({ format: CACHE_FORMAT, key, identity, pid: process.pid, message })); } catch { /* best-effort */ }
}

/** A live marker for this key: { message, pid, age, ttl }, or null (none, expired, untrusted, foreign). */
function liveMarker(file, key, identity, what) {
  const got = readTrusted(file, what);
  if (!got) return null;
  const age = Date.now() - got.st.mtimeMs;
  const ttl = failTtlMs();
  if (age > ttl) return null;
  try {
    const d = JSON.parse(got.text);
    if (d.format !== CACHE_FORMAT || d.key !== key || d.identity !== identity || typeof d.message !== "string") return null;
    return { message: d.message, pid: d.pid, age, ttl };
  } catch {
    return null;
  }
}

/** The recorded failure of this key's build as an Error to re-throw, or null (none, expired, untrusted, foreign). */
function recordedFailure(fail, key, identity) {
  const m = liveMarker(fail, key, identity, "failure marker");
  if (!m) return null;
  return new Error(`${m.message}\n(bundle cache: this build failed ${Math.round(m.age / 1000)} s ago in process ${m.pid}; the failure is reused for ${Math.round(m.ttl / 1000)} s instead of repeating the build — fix the source (a new key), rebuild, or delete ${fail} to retry now)`);
}

/** Keep the `keep` most recently used entries; drop old temp / broken-lock / expired-failure leftovers. */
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
    else if ((f.endsWith(".tmp") || f.endsWith(".lock.break") || f.includes(".lock.stale.")) && now - st.mtimeMs > 60 * 60 * 1000) rmSync(p, { force: true });
    else if ((f.endsWith(".fail") || f.endsWith(".nocache")) && now - st.mtimeMs > failTtlMs()) rmSync(p, { force: true });
  }
  entries.sort((a, b) => b.t - a.t);
  for (const e of entries.slice(keep)) rmSync(e.p, { force: true });
}

// ── the lock ──────────────────────────────────────────────────────────────────────────────────────────

function lockText() {
  return JSON.stringify({ pid: process.pid, host: hostname(), t: Date.now(), token: Math.random().toString(36).slice(2) + Date.now().toString(36) });
}

/** Take the lock: its token (the lock file's exact text) on success, null when it is held. */
function tryLock(lock) {
  const text = lockText();
  try {
    const fd = openSync(lock, "wx", 0o600);
    try { writeSync(fd, text); } finally { closeSync(fd); }
    return text;
  } catch (e) {
    if (e.code === "EEXIST") return null;
    throw e;
  }
}

function readText(f) {
  try { return readFileSync(f, "utf8"); } catch { return null; }
}

/** Release the lock — only while it is still ours (a lock taken over by another process is theirs). */
function releaseLock(lock, token) {
  if (readText(lock) === token) rmSync(lock, { force: true });
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

/**
 * The lock's text when its holder is gone (dead on this host, or the lock is older than LOCK_STALE_MS),
 * else null.
 */
function staleLock(lock) {
  let st;
  try { st = statSync(lock); } catch { return null; } // gone: not stale, just free
  const text = readText(lock);
  if (text === null) return null;
  if (Date.now() - st.mtimeMs > LOCK_STALE_MS) return text;
  let info;
  try { info = JSON.parse(text); } catch {
    // written between open and write, or garbage: stale only once it has had time to be written
    return Date.now() - st.mtimeMs > 10 * 1000 ? text : null;
  }
  return info.host === hostname() && Number.isInteger(info.pid) && !alive(info.pid) ? text : null;
}

/**
 * Take over a lock judged stale (`judged` = its text when judged): break + acquire in ONE step. Breakers
 * exclude each other with `<lock>.break` (O_EXCL); the one holding it re-reads the lock and, only if it is
 * still exactly the judged one, renames a fresh lock of its own over it (atomic: no instant without a
 * lock, so no third process can take it in between). Returns our token, or null (another breaker is at
 * it, or the lock changed since it was judged — released, or already taken over).
 */
function takeOverLock(lock, judged) {
  const brk = lock + ".break";
  try {
    closeSync(openSync(brk, "wx", 0o600));
  } catch (e) {
    if (e.code !== "EEXIST") return null;
    // a breaker that died holding it: it is held for milliseconds, so one older than 10 s is left over
    try { if (Date.now() - statSync(brk).mtimeMs > 10 * 1000) rmSync(brk, { force: true }); } catch { /* gone */ }
    return null;
  }
  try {
    if (readText(lock) !== judged) return null;
    const text = lockText();
    writeAtomic(lock, text);
    return text;
  } catch {
    return null;
  } finally {
    rmSync(brk, { force: true });
  }
}

const sleep = (ms) => Bun.sleepSync(ms);

/** Internals for the lock tests (bundle-cache.test.js). */
export const __lock = { tryLock, staleLock, takeOverLock, releaseLock };
/** Internals for the store-guard tests (bundle-cache.test.js). */
export const __guards = { codeModifiedSinceStart };

// ── the child build (THE CHILD BUILD in the header) ───────────────────────────────────────────────────

const CHILD_JS = join(import.meta.dir, "bundle-build-child.js");

/**
 * The child's stdout and stderr (impl#1's debug logging, a crash report) on this process's STDERR, when
 * there is any (LOW-A of the #2179 r2 review). Never on stdout: scrml-boot / lsp-boot's stdout is their
 * product (lsp-boot speaks LSP on it).
 */
function forwardChildOutput(p) {
  const out = (p.stdout?.toString() ?? "") + (p.stderr?.toString() ?? "");
  if (out.trim() === "") return;
  try { process.stderr.write(`bundle cache: output of the build process:\n${out.endsWith("\n") ? out : out + "\n"}`); } catch { /* best-effort */ }
}

/**
 * The child's build failure as an Error in this process (LOW-A of the #2179 r2 review): its name, its
 * message, and its STACK — the frame inside impl#1 that threw — both in the message (so it is in the
 * `.fail` marker and every re-throw of it) and as `cause` (an Error whose `stack` is the child's).
 */
function childError(r) {
  const message = typeof r.message === "string" ? r.message : String(r.message);
  const stack = typeof r.stack === "string" && r.stack ? r.stack : message;
  const cause = new Error(message);
  cause.name = typeof r.name === "string" ? r.name : "Error";
  cause.stack = stack;
  // (a stack that does not already lead with the message gets it, so the text reads as one report)
  const report = stack.includes(message) ? stack : `${cause.name}: ${message}\n${stack}`;
  const e = new Error(`${message}\n(in the build process: ${report})`, { cause });
  e.name = cause.name;
  return e;
}

/**
 * Run `child` ({ module, fn, args }: `module`'s export `fn` called with `args` builds the bundle) in a
 * fresh process. Returns { built } or { error }, and `refusal`: why the outcome may not be stored or
 * recorded under `key` (null when it may). `scratch` is a trusted directory for the request / result files.
 */
function childBuild(child, { key, identity, inputFiles, root, scratch }) {
  const base = join(scratch, `${key}.${process.pid}.${Math.random().toString(36).slice(2)}`);
  const reqFile = base + ".req.tmp";
  const outFile = base + ".out.tmp";
  try {
    writeFileSync(reqFile, JSON.stringify({ root, identity, inputFiles, module: child.module, fn: child.fn, args: child.args, out: outFile }), { mode: 0o600, flag: "wx" });
    const p = Bun.spawnSync([process.execPath, CHILD_JS, reqFile], { cwd: root, env: process.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    forwardChildOutput(p);
    const got = readTrusted(outFile, "build result");
    if (!got) {
      const tail = p.stderr.toString().trim().split("\n").slice(-20).join("\n");
      const how = p.signalCode ? `was killed (${p.signalCode})` : `exited ${p.exitCode}`;
      return { error: new Error(`bundle cache: the build process ${how} without a result${tail ? ":\n" + tail : ""}`), refusal: "the build process died (not a failure of the inputs)" };
    }
    const r = JSON.parse(got.text);
    let refusal = null;
    if (r.pre !== key) refusal = "the inputs on disk changed between this process computing the key and the build starting, so the build does not match the key";
    else if (r.post !== r.pre) refusal = "an input changed while the build ran, so the build may not match the key computed before it";
    else if (r.modified) {
      const m = typeof r.modified === "string" ? { file: r.modified, why: "" } : r.modified;
      refusal = `${relative(root, m.file)} was modified while the build ran${m.why ? ` (${m.why})` : ""} — perhaps reverted since, so the build may not match the key`;
    }
    if (!r.ok) return { error: childError(r), refusal };
    return { built: { chunks: r.chunks, warnings: r.warnings }, refusal };
  } finally {
    rmSync(reqFile, { force: true });
    rmSync(outFile, { force: true });
  }
}

// ── the cached build ──────────────────────────────────────────────────────────────────────────────────

/**
 * The bundle's { chunks, warnings }, through the disk cache. Returns { chunks, warnings, cached, key }.
 * The build is `child` ({ module, fn, args }: run in a fresh process — THE CHILD BUILD; what the harness and
 * scrml-boot pass) or `build()` (in this process — the fake-tree tests). With both, `build()` is used where
 * nothing is stored (the cache off or refused, an uncacheable key) and `child` where it may be.
 * opts: dir (default cacheDir()), rebuild (skip the read and any recorded marker, still store), log
 * (progress), warn (a cache problem — the build still runs; default `log`), keep (entries kept, default
 * $SCRML_BUNDLE_CACHE_KEEP or 24), waitMs (how long to wait on another builder, default
 * $SCRML_BUNDLE_LOCK_WAIT_S or 900 s), root (repo root; a test passes a fake tree), codeSnapshot (in-process
 * builds: the codeHash of the code the build runs; default: this module's load-time snapshot for the real
 * repo, the current hash for another root).
 * RE-KEY (NIT-G of the #2179 r2 review): the lock's holder hashes the key again before it builds. When the
 * inputs moved while it waited (an edit during a hook run: the previous holder's build was refused, not
 * stored), a build under the old key would be refused too — and every waiter would repeat it, one after the
 * other. So it releases the old key's lock and starts over under the new key, where the waiters converge on
 * ONE stored build. (The alternative — storing a refused build under the child's `pre` key when
 * pre == post and nothing was modified — stores the new inputs' build, but the waiters poll the OLD key's
 * entry and would still each take its lock and build; re-keying fixes the waiters, and costs one hash.)
 * Bounded (MAX_REKEYS): inputs that change on every hash are built, refused and used, as before.
 */
export function cachedBundleChunks({ bundle, modules, inputFiles, build, child, dir = cacheDir(), rebuild = false, log, warn = log, keep, waitMs, root = REPO_ROOT, codeSnapshot, rekeys = 0 }) {
  keep ??= envInt("SCRML_BUNDLE_CACHE_KEEP", 24);
  waitMs ??= envInt("SCRML_BUNDLE_LOCK_WAIT_S", 900) * 1000;
  codeSnapshot ??= root === REPO_ROOT ? LOADED_CODE : codeHash(root);
  if (!build && !child) throw new Error("cachedBundleChunks: pass `build` or `child`");
  const identity = bundleIdentity(bundle, modules, root);
  const key = bundleKey(inputFiles, identity, root);
  const asResult = (built, cached) => ({ chunks: built.chunks, warnings: plain(built.warnings ?? []), cached, key });
  /**
   * A build that is not stored: in this process when `build` is given (nothing to guard), else in a child
   * whose request / result files go to `scratch` (a trusted directory) or a private temp directory.
   */
  const uncached = (scratch) => {
    if (build) return asResult(build(), false);
    const t = scratch ?? mkdtempSync(join(tmpdir(), "scrml-bundle-build-"));
    try {
      const r = childBuild(child, { key, identity, inputFiles, root, scratch: t });
      if (r.error) throw r.error;
      return asResult(r.built, false);
    } finally {
      if (!scratch) rmSync(t, { recursive: true, force: true });
    }
  };
  if (!cacheEnabled()) return uncached(null);
  const problem = dirProblem(dir, warn);
  if (problem) {
    warn?.(`bundle cache: not using it — ${problem} (the cache is executed code; g-boot-bundle-cache-executes-as-code-s474); building uncached`);
    return uncached(null);
  }
  const file = join(dir, key + ".json");
  const lock = join(dir, key + ".lock");
  const fail = join(dir, key + ".fail");
  const nocache = join(dir, key + ".nocache");
  const hit = () => {
    const e = rebuild ? null : readEntry(file, key, identity);
    return e && asResult(e, true);
  };
  const failed = () => (rebuild ? null : recordedFailure(fail, key, identity));
  /** A recorded "this key's build is not storable" (NIT-D): build uncached at once, no lock. */
  const uncacheable = () => {
    const m = rebuild ? null : liveMarker(nocache, key, identity, "uncacheable marker");
    if (!m) return null;
    warn?.(`bundle cache: not caching this bundle — ${m.message} (recorded ${Math.round(m.age / 1000)} s ago by process ${m.pid}); building uncached`);
    return uncached(dir);
  };
  /** Why an IN-PROCESS outcome may not be stored or recorded under `key` (THE STORE GUARDS), or null. */
  const inProcessRefusal = () => {
    if (codeHash(root) !== codeSnapshot) return "the compiler / build code on disk changed after this process loaded it, so this build (by the loaded code) does not match the key (hashed from disk)";
    if (root === REPO_ROOT) {
      const m = codeModifiedSinceStart(root);
      if (m) return `${relative(root, m.file)} was modified after this process started (${m.why}), so the code it loaded may not be the code the key names`;
    }
    if (bundleKey(inputFiles, identity, root) !== key) return "an input changed while the build ran, so the build may not match the key computed before it";
    return null;
  };
  const buildAndStore = () => {
    let r;
    if (child) r = childBuild(child, { key, identity, inputFiles, root, scratch: dir });
    else {
      r = {};
      try { r.built = build(); } catch (e) { r.error = e; }
      r.refusal = inProcessRefusal();
    }
    if (r.error) {
      // MED-A: recorded only for a failure of exactly the code + sources the key names
      if (r.refusal) warn?.(`bundle cache: not recording the failure — ${r.refusal}`);
      else recordMarker(fail, key, identity, r.error && typeof r.error.message === "string" ? r.error.message : String(r.error));
      throw r.error;
    }
    rmSync(fail, { force: true });
    const built = r.built;
    if (r.refusal) {
      warn?.(`bundle cache: not storing — ${r.refusal}; this process uses the build uncached`);
      return asResult(built, false);
    }
    const uncovered = uncoveredChunks(built.chunks, inputFiles, root);
    if (uncovered.length > 0) {
      const why = `the build emitted chunks for sources outside the key (${uncovered.join(", ")}); add them to keyFiles`;
      warn?.(`bundle cache: not storing — ${why}; this process uses the build uncached`);
      recordMarker(nocache, key, identity, why); // deterministic: waiters build at once (NIT-D)
      return asResult(built, false);
    }
    rmSync(nocache, { force: true });
    try { publish(dir, file, key, identity, built, keep); } catch (e) { warn?.(`bundle cache: could not store (${e.message}); continuing uncached`); }
    return asResult(built, false);
  };

  const first = hit();
  if (first) return first;
  const f0 = failed();
  if (f0) throw f0;
  const u0 = uncacheable();
  if (u0) return u0;
  const deadline = Date.now() + waitMs;
  let waited = false;
  const REKEY = Symbol("rekey");
  const restart = () => cachedBundleChunks({ bundle, modules, inputFiles, build, child, dir, rebuild, log, warn, keep, waitMs, root, codeSnapshot, rekeys: rekeys + 1 });
  const holder = (token) => {
    const r = asHolder(token);
    return r === REKEY ? restart() : r;
  };
  const asHolder = (token) => {
    try {
      const h = hit(); // published while we raced for the lock
      if (h) return h;
      const f = failed(); // or failed while we waited
      if (f) throw f;
      const u = uncacheable(); // or was found uncacheable
      if (u) return u;
      // (only after waiting: a holder that took the lock at once hashed the key a moment ago)
      if (waited && rekeys < MAX_REKEYS && bundleKey(inputFiles, identity, root) !== key) {
        log?.("bundle cache: the inputs changed while waiting for the lock; starting over under the new key…");
        return REKEY; // released by the finally below, before the restart takes the new key's lock
      }
      if (!waited) log?.("bundle cache: building the bootstrap bundle with impl#1 (stored for later processes)…");
      return buildAndStore();
    } finally {
      releaseLock(lock, token);
    }
  };
  for (;;) {
    let token;
    try { token = tryLock(lock); } catch (e) {
      warn?.(`bundle cache: cannot lock (${e.message}); building unlocked`);
      return buildAndStore();
    }
    if (token) return holder(token);
    if (!waited) { waited = true; log?.("bundle cache: another process is building this bundle; waiting for it…"); }
    const judged = staleLock(lock);
    if (judged !== null) {
      const t = takeOverLock(lock, judged);
      if (t) return holder(t);
      // another breaker holds `.break` (or the lock changed): poll, never spin (NIT-C)
      sleep(POLL_MS);
      continue;
    }
    if (Date.now() > deadline) {
      warn?.(`bundle cache: waited ${Math.round(waitMs / 1000)} s on another builder; building here`);
      return buildAndStore();
    }
    sleep(POLL_MS);
    const h = hit();
    if (h) return h;
    const f = failed();
    if (f) throw f;
    const u = uncacheable();
    if (u) return u;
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
