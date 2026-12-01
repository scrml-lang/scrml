// harness.js — compile the slice-M1 bootstrap modules with impl#1 and load them.
//
// The bootstrap is written in scrml that impl#1 compiles today. Every module is
// a `${ export … }` library; `bundle.scrml` is the `<program>` entry that makes
// impl#1 lower them through its real emitter (progress.md F1/F11). Each emitted
// chunk registers its exports into `_scrml_modules["<name>.client.js"]` and
// destructures its imports from the same registry, so the chunks are evaluated
// in dependency order against one shared registry object.
//
// The pure bootstrap code references exactly one impl#1 runtime helper,
// `_scrml_structural_eq` (emitted for `==`), supplied here.

// s484-test-bundle-cache-r1: bundle-cache.js FIRST — it snapshots a hash of the compiler / build code when
// it is evaluated (the in-process store guard, bundle-cache.js THE STORE GUARDS). r2: the builds this file
// stores run in a child process instead (THE CHILD BUILD), since bun test may have loaded impl#1 from an
// earlier test file long before this module — the snapshot cannot predate that.
import { cachedBundleChunks } from "./bundle-cache.js";
import { compileScrml } from "../../src/api.js";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { lintFiles } from "../../../scripts/lint-duplicate-fn.js";

export const SELF_HOST_V2 = join(import.meta.dir, "..");

export const MODULES = [
  "core.scrml",
  "walk.scrml",
  "js.scrml",
  "codec.scrml",
  "html.scrml",
  "css.scrml",
  "names.scrml",
  "print.scrml",
  "print-server.scrml",
  "url.scrml",
  "check.scrml",
  "measure.scrml",
  "slice-m1/counter.core.scrml",
  "slice-m1/dropdown.core.scrml",
  "slice-m1/valuesem.core.scrml",
];

function _scrml_structural_eq(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== "object") return a === b;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!_scrml_structural_eq(a[i], b[i])) return false;
    return true;
  }
  const ak = Object.keys(a), bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => _scrml_structural_eq(a[k], b[k]));
}

function listClientJs(dir, out = []) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) listClientJs(p, out);
    else if (name.name.endsWith(".client.js")) out.push(p);
  }
  return out;
}

const cache = new Map();

/**
 * s452-effect-summary — the DIAGNOSTIC DIFFERENTIAL hook. With
 * SCRML_BOOT_DIAG_LOG=<file> set, every `analyze` call (every slice test and
 * every conformance-counter case — they all load through here) appends one
 * JSON line: a hash of its input ASTs, and every diagnostic / info it reported
 * (code, file, span, message, in order). Two runs (before / after a refactor)
 * are compared by `slice-m4/diag-diff.js`. Off unless the variable is set.
 */
function logAnalyze(analyzeMod, file) {
  const inner = analyzeMod.analyze;
  const line = (d) => ({ code: d.code, file: d.file, start: d.span.start, end: d.span.end, message: d.message });
  return {
    ...analyzeMod,
    analyze(files, entry) {
      const tp = inner(files, entry);
      const key = Bun.hash(JSON.stringify(files)).toString(16) + ":" + entry;
      // while a dpa-066 migration step keeps a walker beside the summary, its disagreements too
      const shadow = analyzeMod.effectsShadow ? analyzeMod.effectsShadow(files, entry) : [];
      appendFileSync(file, JSON.stringify({ key, diags: tp.diags.map(line), infos: (tp.infos ?? []).map(line), shadow }) + "\n");
      return tp;
    },
  };
}

/**
 * s469-boot-termination-rulings — the OLD-vs-NEW SOURCE RECORDER. With
 * SCRML_BOOT_SRC_LOG=<file> set, every source set a test hands the front end
 * (`link.parseProgram`) or the parser (`parse.parseFile`) is appended as one
 * JSON line `{ via, files, entry }` / `{ via, path, src, firstId }`, so a parser
 * change can be replayed over exactly what the slice suite compiles, on the old
 * and the new bootstrap (docs/changes/s469-boot-termination-rulings/progress.md).
 * (Calls made INSIDE the bootstrap — link calling parse — are not recorded: the
 * chunks bind their imports at load time.) Off unless the variable is set.
 */
function logSources(mods, file) {
  if (mods.link && mods.link.parseProgram) {
    const inner = mods.link.parseProgram;
    mods.link = { ...mods.link, parseProgram(xs, entry) {
      appendFileSync(file, JSON.stringify({ via: "program", files: xs.map((x) => ({ path: x.path, src: x.src })), entry }) + "\n");
      return inner(xs, entry);
    } };
  }
  if (mods.parse && mods.parse.parseFile) {
    const inner = mods.parse.parseFile;
    mods.parse = { ...mods.parse, parseFile(path, src, firstId) {
      appendFileSync(file, JSON.stringify({ via: "file", path, src, firstId }) + "\n");
      return inner(path, src, firstId);
    } };
  }
}

/**
 * Compile + load every module. Returns { mods, warnings } where `mods` maps a
 * module base name (e.g. "print") to its export object.
 */
export function loadBootstrap() {
  return loadBundle(join(SELF_HOST_V2, "slice-m1", "bundle.scrml"), MODULES);
}

/**
 * Compile a `<program>` bundle entry + `modules` (paths relative to
 * compiler/self-host-v2/) with impl#1 and load every emitted chunk (used by
 * slice-m1 and slice-m2). Cached per bundle in the process, and the build is
 * cached on disk across processes (bundleChunks).
 */
export function loadBundle(bundle, modules) {
  if (cache.has(bundle)) return cache.get(bundle);
  const built = bundleChunks(bundle, modules);
  const loaded = { mods: evaluateChunks(built.chunks), warnings: built.warnings };
  cache.set(bundle, loaded);
  return loaded;
}

/**
 * s484-test-bundle-cache — `buildBundleChunks` through the content-keyed disk
 * cache (bundle-cache.js: the key, the store guards, the lock, the trust
 * check). A process whose inputs match a stored build evaluates it instead of
 * rebuilding with impl#1. SCRML_TEST_BUNDLE_CACHE=0 builds these bundles in every
 * process (the pre-cache behavior; scrml-boot keeps its cache); SCRML_BUNDLE_CACHE=0
 * switches the cache off for every caller (bundle-cache.js THE OFF SWITCHES);
 * SCRML_TEST_BUNDLE_CACHE_VERBOSE=1 reports builds and waits on stderr (cache
 * problems are always reported).
 */
export function bundleChunks(bundle, modules) {
  if (process.env.SCRML_TEST_BUNDLE_CACHE === "0") return { ...buildBundleChunks(bundle, modules), cached: false };
  const say = (s) => process.stderr.write(s + "\n");
  return cachedBundleChunks({
    bundle,
    modules,
    inputFiles: bundleInputFiles(bundle, modules),
    // s484-test-bundle-cache-r2 (R1-HIGH-1): a build to be STORED runs in a fresh process, which loads
    // impl#1 from disk after hashing the key — never this process's (possibly older) impl#1 out of the
    // test runner's shared module registry (bundle-cache.js THE CHILD BUILD). `build` is used only where
    // nothing is stored.
    child: { module: import.meta.path, fn: "buildBundleChunks", args: [bundle, modules] },
    build: () => buildBundleChunks(bundle, modules),
    log: process.env.SCRML_TEST_BUNDLE_CACHE_VERBOSE === "1" ? say : undefined,
    warn: say,
  });
}

/** The impl#1 input files of a bundle: the `<program>` entry + every module that exists. */
export function bundleInputFiles(bundle, modules) {
  return [bundle, ...modules.map((m) => join(SELF_HOST_V2, m))].filter((f) => existsSync(f));
}

/**
 * The BUILD half of `loadBundle` (s469-bootstrap-cli): impl#1 compiles the
 * bundle, and the emitted chunks come back as plain data `{ name, deps, src }`
 * in file order, so a caller can cache them (scripts/scrml-boot.ts keys a disk
 * cache on the inputs' content) and load them later with `evaluateChunks`.
 */
export function buildBundleChunks(bundle, modules) {
  // s471-slice-tmp-leak: the out dir is read back into memory and removed. Callers outside
  // `bun test` (scripts/scrml-boot.ts, bootstrap-conformance) never get the S448 tmp root.
  // s479-import-shadow: impl#1 builds a bootstrap source with a file-scope name collision (an
  // import and a local of one name, two top-level `fn`s of one name, …) with NO error and resolves
  // it silently — the bundle builds and miscompiles. SPEC §7.6 makes every such collision
  // E-SCOPE-010 and impl#1 is frozen, so the build runs the check itself and refuses first.
  const inputFiles = bundleInputFiles(bundle, modules);
  const collisions = lintFiles(inputFiles).violations;
  if (collisions.length > 0) {
    throw new Error("bootstrap bundle refused — a file-scope name collision in its sources, which impl#1 would build silently (SPEC §7.6, E-SCOPE-010):\n"
      + collisions.map((v) => `${relative(SELF_HOST_V2, v.file)}:${v.line}:${v.col}: ${v.message}`).join("\n"));
  }
  const outDir = mkdtempSync(join(tmpdir(), "self-host-v2-bundle-"));
  try {
    const result = compileScrml({ inputFiles, outputDir: outDir, write: true, validateEmit: true, log: () => {} });
    const errs = (result.errors ?? []).filter((e) => e && e.code !== undefined);
    if (errs.length > 0) {
      throw new Error("bootstrap bundle failed to compile under impl#1:\n" + errs.map((e) => `${e.code} ${e.message ?? ""}`).join("\n"));
    }
    // sorted: readdir order is the filesystem's; the chunks load in one order everywhere
    const chunks = listClientJs(outDir).sort().map((file) => {
      const src = readFileSync(file, "utf8");
      const reg = /_scrml_modules\["([^"]+)"\]\s*=/.exec(src);
      const deps = [...src.matchAll(/=\s*_scrml_modules\["([^"]+)"\];/g)].map((m) => m[1]);
      return { name: reg ? reg[1] : null, deps, src };
    });
    return { chunks, warnings: result.warnings ?? [] };
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

/**
 * The LOAD half of `loadBundle`: evaluate the chunks in dependency order
 * against one shared registry. Returns `mods` (module base name → exports).
 */
export function evaluateChunks(chunks) {
  const registry = {};
  const pending = chunks.filter((c) => c.name !== null);
  while (pending.length > 0) {
    const i = pending.findIndex((c) => c.deps.every((d) => d in registry));
    if (i === -1) throw new Error("cyclic or missing chunk dependency: " + pending.map((c) => c.name).join(", "));
    const [c] = pending.splice(i, 1);
    // `_scrml_g`: impl#1's host-global alias (S457 2a), which the runtime declares.
    // `_scrml_build_admit` is shadowed as absent: this loader IS the runtime here (no
    // document, no build to admit into — SPEC §20.8.2 step 0), and a runtime some
    // other code left on globalThis must not refuse these chunks.
    new Function("_scrml_modules", "_scrml_structural_eq", "_scrml_g", "_scrml_build_admit", c.src)(registry, _scrml_structural_eq, globalThis, undefined);
  }
  const mods = {};
  for (const [k, v] of Object.entries(registry)) mods[k.replace(/\.client\.js$/, "").replace(/^.*\//, "")] = v;
  if (process.env.SCRML_BOOT_DIAG_LOG && mods.analyze) mods.analyze = logAnalyze(mods.analyze, process.env.SCRML_BOOT_DIAG_LOG);
  if (process.env.SCRML_BOOT_SRC_LOG) logSources(mods, process.env.SCRML_BOOT_SRC_LOG);
  return mods;
}
