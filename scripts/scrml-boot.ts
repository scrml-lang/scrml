#!/usr/bin/env bun
/**
 * scripts/scrml-boot.ts — `scrml-boot`: compile a user `.scrml` file with the BOOTSTRAP compiler.
 * change-id: s469-bootstrap-cli.
 *
 * The bootstrap (compiler/self-host-v2/, the scrml-native compiler) speaks the RULED language:
 * the §66 declaration forms, tapes with explicit grants (`<audit:Entry[free, append]=[]/>`),
 * `single` engines, `renders` components, the S440 operator/condition rules. impl#1
 * (`scrml compile`) does not parse §66 at all. Before this file the bootstrap was reachable only
 * through the internal JS API that scripts/bootstrap-conformance.ts drives; this is that same path
 * (front end → checkCore → printProgram / printServer → the bootstrap runtime), as a command.
 *
 * USAGE
 *   bun scripts/scrml-boot.ts compile <file.scrml> [--output-dir <dir>] [--format pretty|line] [--rebuild]
 *   bun scripts/scrml-boot.ts dev <file.scrml> [--output-dir <dir>] [--port <n>] [--allow-host <name>]… [--format pretty|line]
 *   bun run boot:compile <file.scrml>          (package script → `compile`)
 *   bun run boot:dev <file.scrml>              (package script → `dev`)
 *
 * OUTPUT (default `<dir of file>/dist/<name>/` — a DEVELOPMENT build (`dev`, `compile --dev`) `dist/<name>.dev/`;
 *   `--output-dir` writes into that dir directly):
 *   index.html               the page: the program's <template>s + <script type="module" src="program.client.js">
 *   program.client.js        the client artifact (print.scrml printProgram)
 *   scrml-runtime.js         the bootstrap runtime (slice-m1/runtime/runtime.js)
 *   — and, only when the program has server functions the client calls:
 *   program.server.js        the server artifact (print-server.scrml printServer): `createServer(host)`
 *   scrml-server-runtime.js  its runtime, which imports ./runtime.js (a second copy of the runtime)
 *   — and, only when an imported stdlib module reaches the host through `import:host` (SPEC §21.3.1):
 *   _scrml/<module>/<file>   that module's host file, copied from the stdlib (both artifacts import it)
 * The page loads ES modules, so open it over http (`scrml-boot dev`, or any static server), not file://.
 *
 * A `<program kind="tool">` (SPEC §64, s477) is NOT a page: it compiles to a plain runnable module —
 *   <name>.js                the tool (print-server.scrml printTool): its functions and the main() harness
 *   scrml-server-runtime.js  its runtime, which imports ./runtime.js
 *   runtime.js               (a copy of the bootstrap runtime)
 *   _scrml/<module>/<file>   stdlib host files, as above
 * Run it with `bun <dir>/<name>.js <args…>`; `scrml-boot dev` refuses a tool (it has no page).
 *
 * DIAGNOSTICS print as impl#1's CLI prints them — `error [CODE]: message` then `  --> file:line:col`
 * and the source lines. `--format line` prints one line each, `file:line:col: error [CODE]: message`
 * (for an editor's quickfix / errorformat). Columns count UTF-16 code units (as JS strings and LSP do);
 * `--columns bytes` counts UTF-8 bytes instead (vim's errorformat `%c`). Exit status: 0 clean
 * (warnings allowed), 1 any Error-severity diagnostic or printer refusal, 2 usage error (including a
 * refused output directory) or an internal crash.
 *
 * THE OUTPUT DIRECTORY is the compiler's only as far as its own files go. Each build records what it
 * wrote in `<dir>/.scrml-boot-manifest.json`. The next build overwrites and deletes only the files
 * listed there, and refuses (writing nothing) when the directory already holds an unrecorded file it
 * would write. A user's other files in that directory, `_scrml/` included, are never touched.
 *
 * SPEED. The bootstrap is scrml that impl#1 compiles to JS (~55 s, S484). That build is CACHED on disk
 * (`$SCRML_BOOT_CACHE_DIR`, else `$XDG_CACHE_HOME/scrml/boot-bundle`, else `~/.cache/scrml/boot-bundle`),
 * shared with the bootstrap test harness (compiler/self-host-v2/slice-m1/bundle-cache.js, s484), keyed on
 * a sha256 of: the bundle path + module list, every input of the bundle, every compiler/self-host-v2/*.scrml,
 * every file under compiler/src/, compiler/native-parser/ and compiler/runtime/ (impl#1 itself — its
 * package version alone does not move per commit), package.json + bun.lock, the bun version, and the
 * build/load code (slice-m1/harness.js, bundle-cache.js, scripts/lint-duplicate-fn.js). Any change
 * rebuilds; nothing else does. `--rebuild` forces it. Concurrent builders of one key wait on one lock.
 * The cached bundle is EXECUTED (it is the compiler). Whoever can write to the cache directory runs
 * code in every scrml-boot and lsp-boot process, so keep it per-user: do not point
 * `$SCRML_BOOT_CACHE_DIR` at a shared or world-writable directory (S474 backfill C4,
 * g-boot-bundle-cache-executes-as-code-s474). A cache directory or entry that is not the current user's,
 * or is group/world-writable, is refused (the build runs uncached), and an entry whose payload digest
 * does not match is rebuilt. SCRML_BUNDLE_CACHE=0 switches the cache off: every run builds, nothing is
 * read or written (SCRML_TEST_BUNDLE_CACHE=0 is the test harness's own switch and does not reach here).
 *
 * THE STACK (s484-boot-stack). Run as a command, scrml-boot relaunches itself once in a child with a 1 GiB
 * stack (RLIMIT_STACK + BUN_JSC_maxPerThreadStackUsage; SCRML_BOOT_STACK_MB sets it, 0 turns it off), so a
 * deeply nested program compiles instead of ending in "Maximum call stack size exceeded". Not on Windows,
 * nor under `bun --inspect*` / BUN_INSPECT (SCRML_BOOT_STACK_MB=0 is the way to debug: one process, the default stack);
 * under a finite `ulimit -v` the stack is raised only when that limit is at least max(16 GiB, 8 × the size + 8 GiB).
 * The leading argument `--scrml-boot-stack-child=<pid>` is reserved for the relaunch (not in --help): a leading one
 * is always stripped, and one whose value is not a pid is ignored. See "The stack" above `import.meta.main` for
 * why and what was measured.
 */

import { Database, constants } from "bun:sqlite";
import {
  closeSync, constants as fsc, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, watch, writeFileSync, writeSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { constants as osConstants } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
// s473 (p5 hole 3, g-boot-dev-static-serve-not-allowlisted-s473) — SPEC §47.13: the ONE static-serving
// policy both impl#1 servers use (`scrml dev` imports it, `_server.js` embeds its text). Imported,
// never copied, so the bootstrap's dev server cannot drift from it.
import { _scrml_static_denied, _scrml_static_request_path, _scrml_static_servable, collectClientAssets } from "../compiler/src/static-serve-policy.js";
import * as bc from "../compiler/self-host-v2/slice-m1/bundle-cache.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHV2 = join(ROOT, "compiler", "self-host-v2");
const RUNTIME = join(SHV2, "slice-m1", "runtime", "runtime.js");
const SERVER_RUNTIME = join(SHV2, "slice-m1", "runtime", "server-runtime.js");

// ─────────────────────────────────────────────────────────────────────────────
// The bootstrap bundle, cached.
// ─────────────────────────────────────────────────────────────────────────────

// s484-test-bundle-cache: the key, the directory, the lock and the store are SHARED with the test harness
// (compiler/self-host-v2/slice-m1/bundle-cache.js), so `scrml-boot`, `lsp-boot` and every bootstrap test
// read and write one per-user cache of one format, and a build any of them made serves the others.

export function cacheDir(): string {
  return bc.cacheDir();
}

/** The slice-m2 bundle scrml-boot loads: its entry, its modules and its key inputs. */
async function bootBundle() {
  const h1 = await import("../compiler/self-host-v2/slice-m1/harness.js");
  const h2 = await import("../compiler/self-host-v2/slice-m2/harness.js");
  const bundle = join(SHV2, "slice-m2", "bundle.scrml");
  return { h1, bundle, modules: h2.M2_MODULES as string[], inputFiles: h1.bundleInputFiles(bundle, h2.M2_MODULES) as string[] };
}

/**
 * The cache key loadBoot uses for the bootstrap bundle, from the current inputs (= `loadBoot().key` and the
 * `<key>.json` it stores; bundle-cache.js bundleKey over keyFiles + the bundle identity).
 */
export async function bootKey(): Promise<string> {
  const b = await bootBundle();
  return bc.bundleKey(b.inputFiles, bc.bundleIdentity(b.bundle, b.modules));
}

type Chunk = { name: string | null; deps: string[]; src: string };
export type Boot = { mods: Record<string, any>; cached: boolean; key: string; ms: number };

let loadedBoot: Boot | null = null;

/** Load the bootstrap modules: from the disk cache when the key matches, else build (impl#1) and store. */
export async function loadBoot(opts: { rebuild?: boolean; log?: (s: string) => void } = {}): Promise<Boot> {
  if (loadedBoot && !opts.rebuild) return loadedBoot;
  const t0 = performance.now();
  const { h1, bundle, modules, inputFiles } = await bootBundle();
  const log = opts.log ? (s: string) => opts.log!(s.replace(/^bundle cache: /, "scrml-boot: ")) : undefined;
  const r = bc.cachedBundleChunks({
    bundle,
    modules,
    inputFiles,
    // s484 r2 (R1-HIGH-1): a stored build runs in a fresh process that loads impl#1 from disk after
    // hashing the key (bundle-cache.js THE CHILD BUILD) — loadBoot runs inside long-lived test processes
    // that may have loaded an older impl#1; `build` is used only where nothing is stored
    child: { module: join(SHV2, "slice-m1", "harness.js"), fn: "buildBundleChunks", args: [bundle, modules] },
    build: () => h1.buildBundleChunks(bundle, modules),
    rebuild: opts.rebuild,
    log,
  });
  const mods = h1.evaluateChunks(r.chunks as Chunk[]);
  for (const m of ["parse", "link", "analyze", "lower", "check", "print", "print-server"]) {
    if (!mods[m]) throw new Error(`bootstrap module '${m}' missing from the slice-m2 bundle`);
  }
  loadedBoot = { mods, cached: r.cached, key: r.key, ms: performance.now() - t0 };
  return loadedBoot;
}

// ─────────────────────────────────────────────────────────────────────────────
// The source set: the entry + the `.scrml` files it imports (relative imports, transitively).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A source file's text: the overlay's, else the disk's. A leading UTF-8 byte-order mark (U+FEFF, which
 * Windows editors commonly write) is dropped. S474 backfill C3: kept, it made the whole file one
 * E-PARSE-ITEM at 1:1 and a cascade. Editors do not show the mark, so dropping it also keeps line 1's
 * columns where the user sees them.
 */
export function readSource(f: string, overlay?: ReadonlyMap<string, string>): string {
  const o = overlay?.get(f);
  const text = o !== undefined ? o : readFileSync(f, "utf8");
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** A file's import specifiers, in source order: `(path, src) => from[]` (lowered.js `importFroms`). */
export type ImportReader = (path: string, src: string) => string[];

/**
 * The entry and the `.scrml` files it imports (relative imports, transitively). Each file's imports
 * are read by `readFroms` — lowered.js `importFroms(mods)`, the BOOTSTRAP PARSER's reading
 * (parse.scrml `parseFile` + link.scrml `importsOfItems`), never a text scan. S473 (flogence S60):
 * the regex that stood here accepted only double-quoted specifiers, so `from '../graph-read.scrml'`
 * left its file out of the build — a false E-IMPORT-006 — and it followed an import written inside a
 * comment or a string. #1658 review F2: `compileSource` hands the SAME memoised reader to the front
 * end's stdlib search, which reads every project file's imports too, so each file is parsed for its
 * imports once per compile, not twice.
 * `overlay` (absolute path → text) stands in for the disk: an editor's unsaved buffers. A path in
 * the overlay is read from it (and need not exist on disk); every other path is read from disk.
 */
export type ClosureAlias = { importer: string; spelling: string; first: string };

/**
 * s474 r1 (review F2): one file on disk is ONE module. A file reached under a second spelling — a
 * symlinked directory, or another letter case on a case-insensitive file system — is the file
 * already in the closure: `realpathSync.native` (which also gives macOS / Windows their on-disk case)
 * names it, and only its FIRST spelling joins the closure. (S474 door 3 keys a component's output by
 * its file, so two spellings would otherwise be two components with two keys, silently.) The front
 * end resolves an import by its path text, so the second spelling cannot be bound to the first
 * module there; each one is reported in `aliases` (when given), and compileSource refuses the
 * build with it — import the file by one spelling.
 */
export function sourceClosure(readFroms: ImportReader, entryAbs: string, overlay?: ReadonlyMap<string, string>, aliases?: ClosureAlias[]): string[] {
  const seen = new Set<string>();
  const byReal = new Map<string, string>(); // realpath -> the spelling in the closure
  const order: string[] = [];
  const todo: Array<{ f: string; importer: string }> = [{ f: entryAbs, importer: "" }];
  while (todo.length > 0) {
    const { f, importer } = todo.pop() as { f: string; importer: string };
    if (seen.has(f) || !(overlay?.has(f) || existsSync(f))) continue;
    seen.add(f);
    const real = canonicalPath(f, overlay);
    const first = byReal.get(real);
    if (first !== undefined) {
      aliases?.push({ importer, spelling: f, first });
      continue;
    }
    byReal.set(real, f);
    order.push(f);
    for (const from of readFroms(f, readSource(f, overlay))) {
      if ((from.startsWith("./") || from.startsWith("../")) && from.endsWith(".scrml")) todo.push({ f: resolve(dirname(f), from), importer: f });
    }
  }
  return order;
}

/** The on-disk identity of `f` (symlinks followed, the stored case); an overlay-only path is itself. */
function canonicalPath(f: string, overlay?: ReadonlyMap<string, string>): string {
  if (!existsSync(f)) return f;
  try {
    return realpathSync.native(f);
  } catch {
    return f;
  }
}

/**
 * s474 r1 (review F1) — the PROJECT root (§21.3): the nearest ancestor of the build's source root
 * holding `scrml.toml` or `.git`, else the source root itself. The per-file output keys (S474 door 3)
 * hash each file's path relative to it, so one file keeps one key in every page of the project and as
 * the import closure grows. If no marker exists, the source root — the closure's common directory —
 * is the project root (the SPEC's own fallback): keys are then stable across machines, but move when
 * the closure's common directory moves.
 */
export function projectRootOf(sourceRoot: string): string {
  let d = sourceRoot;
  for (;;) {
    if (existsSync(join(d, "scrml.toml")) || existsSync(join(d, ".git"))) return d;
    const up = dirname(d);
    if (up === d) return sourceRoot;
    d = up;
  }
}

/** `keyBase` for the front end: the source root's path under the project root, "/"-separated ("" when one). */
export function keyBaseOf(sourceRoot: string): string {
  const r = relative(projectRootOf(sourceRoot), sourceRoot);
  if (r === "" || r.startsWith("..") || isAbsolute(r)) return "";
  return r.split(sep).join("/");
}

/**
 * s477 fix round 1 (F3) — `routeBase` for the front end: the source root's ABSOLUTE path, "/"-separated.
 * With no `<program>` in the build no build root is inferred, and SPEC §40.8 reads route files off the
 * whole path: "Zero or several candidates infer no build root: route files are then the files with a
 * `pages/` or `routes/` component anywhere in their path". (keyBaseOf is the root under the PROJECT
 * root — "" with no `scrml.toml` / `.git` marker, which hid a lone `pages/about.scrml`'s `pages/`.)
 */
export function routeBaseOf(sourceRoot: string): string {
  return sourceRoot.split(sep).join("/").replace(/\/+$/, "");
}

function commonDir(files: string[]): string {
  let d = dirname(files[0]);
  while (!files.every((f) => f === d || f.startsWith(d.endsWith(sep) ? d : d + sep))) d = dirname(d);
  return d;
}

// ─────────────────────────────────────────────────────────────────────────────
// Diagnostics.
// ─────────────────────────────────────────────────────────────────────────────

export type Diagnostic = {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  file?: string; // absolute
  line?: number; // 1-based
  col?: number; // 1-based (UTF-16 code units, as JS strings index)
  endLine?: number; // the span's (exclusive) end, when the bootstrap reports one
  endCol?: number;
};

/** A path as the user reads it: relative to the cwd when it is under it, else absolute. */
export function shown(p: string, cwd = process.cwd()): string {
  const r = relative(cwd, p);
  return r === "" ? "." : r.startsWith("..") || isAbsolute(r) ? p : r;
}

const useColor = () => process.stdout.isTTY === true && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (useColor() ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = paint("31"), yellow = paint("33"), cyan = paint("36"), dim = paint("2"), bold = paint("1");

// S480 (s480-boot-fn-count-perf): the offsets where each line starts, computed once per source text
// (a few texts are live at a time; the cache is dropped when it grows). lineCol rescanned the text
// from offset 0 for every diagnostic, and sourceContext / byteColumn split the whole text per
// diagnostic: O(diagnostics × file) — ~8 s of an error-heavy self-host compile.
const lineStartsCache = new Map<string, number[]>();
function lineStarts(src: string): number[] {
  let ls = lineStartsCache.get(src);
  if (ls === undefined) {
    ls = [0];
    for (let i = src.indexOf("\n"); i >= 0; i = src.indexOf("\n", i + 1)) ls.push(i + 1);
    if (lineStartsCache.size >= 64) lineStartsCache.clear();
    lineStartsCache.set(src, ls);
  }
  return ls;
}

/** Line `line` (1-based) of `src` as `src.split("\n")[line - 1]` reads it; undefined past the last. */
function lineText(src: string, line: number): string | undefined {
  const ls = lineStarts(src);
  if (!(line >= 1 && line <= ls.length)) return undefined;
  return src.substring(ls[line - 1], line < ls.length ? ls[line] - 1 : src.length);
}

export function lineCol(src: string, offset: number): { line: number; col: number } {
  const end = Math.max(0, Math.min(offset, src.length));
  // the last line start at or before `end` (a line feed at `end` itself starts the next line after it)
  const ls = lineStarts(src);
  let lo = 0, hi = ls.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ls[mid] <= end) lo = mid; else hi = mid - 1;
  }
  return { line: lo + 1, col: end - (ls[lo] - 1) };
}

function severityOf(d: any): Diagnostic["severity"] {
  const s = String(d.severity ?? "").toLowerCase();
  if (s === "warning") return "warning";
  if (s === "info") return "info";
  if (s === "error") return "error";
  return String(d.code ?? "").startsWith("W-") ? "warning" : String(d.code ?? "").startsWith("I-") ? "info" : "error";
}

/** A printer refusal / checkCore finding is a string, usually `E-CODE: message`. */
function refusalDiag(s: string): Diagnostic {
  const m = /^([EWI]-[A-Z0-9]+(?:-[A-Z0-9]+)*):\s*([\s\S]*)$/.exec(s);
  return m ? { severity: "error", code: m[1], message: m[2] } : { severity: "error", code: "E-BOOTSTRAP-UNSUPPORTED", message: s };
}

function sourceContext(src: string, line: number): string {
  const count = lineStarts(src).length;
  const out: string[] = [];
  for (let i = Math.max(0, line - 3); i < Math.min(count, line + 2); i++) {
    const n = String(i + 1).padStart(4);
    const here = i + 1 === line;
    out.push(`${here ? red(" > ") : "   "}${here ? red(n) : dim(n)} ${dim("|")} ${lineText(src, i + 1)}`);
  }
  return out.join("\n");
}

/** The column unit a printed `file:line:col` uses: UTF-16 code units (JS, LSP, VS Code) or UTF-8 bytes (vim's `%c`). */
export type ColumnUnit = "utf16" | "bytes";

/**
 * `d.col` (UTF-16 code units) as a 1-based UTF-8 BYTE column, from the line's text. S474 backfill C2:
 * vim's quickfix `%c` counts bytes, so a UTF-16 column after non-ASCII text put the cursor short.
 * Without the source text it cannot be converted, and the UTF-16 column is returned as it is.
 */
export function byteColumn(d: Diagnostic, sources?: Map<string, string>): number | undefined {
  const src = d.file ? sources?.get(d.file) : undefined;
  if (d.col === undefined || d.line === undefined || src === undefined) return d.col;
  const text = (lineText(src, d.line) ?? "").replace(/\r$/, "");
  return Buffer.byteLength(text.slice(0, d.col - 1), "utf8") + 1;
}

export function formatDiagnostic(d: Diagnostic, format: "pretty" | "line", cwd = process.cwd(), sources?: Map<string, string>, columns: ColumnUnit = "utf16"): string {
  const rel = d.file ? shown(d.file, cwd) : undefined;
  const col = columns === "bytes" ? byteColumn(d, sources) : d.col;
  const loc = rel ? `${rel}${d.line ? `:${d.line}${col ? ":" + col : ""}` : ""}` : "";
  if (format === "line") return `${loc ? loc + ": " : ""}${d.severity} [${d.code}]: ${d.message}`;
  const label = d.severity === "error" ? bold(red("error")) : d.severity === "warning" ? bold(yellow("warning")) : bold(cyan("info"));
  const parts = [`${label} ${dim(`[${d.code}]`)}: ${d.message}`];
  if (loc) {
    parts.push(`  ${cyan("-->")} ${loc}`);
    const src = d.file ? sources?.get(d.file) : undefined;
    if (src !== undefined && d.line) parts.push(sourceContext(src, d.line));
  }
  return parts.join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// compile
// ─────────────────────────────────────────────────────────────────────────────

export type CompileResult = {
  ok: boolean;
  diagnostics: Diagnostic[];
  sources: Map<string, string>; // absolute path → source
  files: string[]; // absolute source paths compiled
  outDir: string;
  written: string[]; // output file names
  server: boolean;
  tool?: string; // s477: the tool module's file name, for a `kind="tool"` program
  ms: { boot: number; compile: number };
};

// s480 r1 (review #2011 F1): a DEVELOPMENT build (`scrml-boot dev`, `compile --dev`) defaults to its
// OWN folder, `dist/<name>.dev/`, never the production `dist/<name>/` — so deploying `dist/<name>/`
// after a dev session ships the production build `compile` wrote, not a dev build's driver text
// (S480 ruling item 10: "the deployed artifact fails safe").
export function defaultOutDir(entryAbs: string, dev = false): string {
  return join(dirname(entryAbs), "dist", basename(entryAbs, extname(entryAbs)) + (dev ? ".dev" : ""));
}

/** A compile with nothing written: the diagnostics, and the printed artifacts when it got that far. */
export type CheckResult = {
  ok: boolean;
  diagnostics: Diagnostic[];
  sources: Map<string, string>; // absolute path → source (the overlay's text where it had one)
  files: string[]; // absolute source paths compiled
  client?: { html: string; js: string }; // present when ok
  serverJs?: string; // present when ok and the program has a server half the client calls
  // s472 (boot-math-port): the stdlib host modules the artifacts import (SPEC §21.3.1) — `src` the
  // file in the stdlib, `out` its path under the output directory (`_scrml/<module>/<file>`)
  hostFiles?: Array<{ src: string; out: string }>; // present when ok
  // s473 (allowlist lane A): the `<host src=>` files (DRAFT SPEC §21.3.3 rule 3) — `copies` each file and
  // the relative imports it reaches, copied to `_scrml_local/<path relative to the project root>`, and
  // `shims` the `_scrml/host-src/<K>.js` modules the client artifact imports (slice-m1/host-src.js)
  hostSrc?: { copies: Array<{ src: string; out: string }>; shims: Array<{ out: string; text: string }> }; // present when ok
  // s477 — a `kind="tool"` program (SPEC §64): the runnable module, `file` its name in the output
  // directory; present (instead of `client`) when ok
  tool?: { file: string; js: string };
  ms: { boot: number; compile: number };
};

/**
 * s472 (boot-math-port) — the host modules a checked Core's host-backed functions call (core.scrml
 * Fn.host; SPEC §21.3.1, ruling:user-voice-scrml.md S472 "stdlib host `.js` output location": copied to
 * `<outputDir>/_scrml/<module>/<file>`, imported from there by both artifacts). Each must be a file
 * INSIDE its stdlib module's directory — symlinks followed (the compiler refused a path that climbs out,
 * E-IMPORT-012; this keeps a link from doing it) — and export every name a wrapper calls as a function:
 * §21.3.1 "The host module is loaded and named exports are extracted at compile time only". A missing
 * file is E-IMPORT-006, a missing export E-IMPORT-004 (the §21.3 codes for a module / a name that is
 * not there), each a diagnostic at the import — never a page that fails when it loads.
 */
async function hostFilesOf(core: any, stdlibRoot: string, diagnostics: Diagnostic[]): Promise<Array<{ src: string; out: string }>> {
  const byOut = new Map<string, { src: string; out: string; module: string; file: string; names: Set<string> }>();
  for (const f of core.fns ?? []) {
    const h = f.host;
    if (h === null || h === undefined) continue;
    // s473: a `<host>` binding (h.bind, DRAFT SPEC §21.3.3) names no host module — its target is printed in
    // place, and nothing is loaded at build time (rule 3: "The compiler SHALL NOT load, import, or evaluate")
    if (h.bind !== null && h.bind !== undefined) continue;
    const out = `_scrml/${h.module}/${h.file}`;
    let e = byOut.get(out);
    if (e === undefined) {
      e = { src: join(stdlibRoot, h.module, ...String(h.file).split("/")), out, module: String(h.module), file: String(h.file), names: new Set() };
      byOut.set(out, e);
    }
    e.names.add(String(h.name));
  }
  const found: Array<{ src: string; out: string }> = [];
  for (const e of [...byOut.values()].sort((a, b) => (a.out < b.out ? -1 : a.out > b.out ? 1 : 0))) {
    const shownAt = `scrml:${e.module}/${e.file}`;
    let real = "";
    try {
      real = realpathSync(e.src);
    } catch {
      diagnostics.push({ severity: "error", code: "E-IMPORT-006", message: `the host module \`${shownAt}\` (an \`import:host\` of \`scrml:${e.module}\`) does not exist in the stdlib (§21.3.1)`, file: e.src });
      continue;
    }
    const moduleDir = realpathSync(join(stdlibRoot, e.module));
    if (!real.startsWith(moduleDir + sep) || !statSync(real).isFile()) {
      diagnostics.push({ severity: "error", code: "E-IMPORT-012", message: `the host module \`${shownAt}\` resolves outside the module's directory (a link) — a stdlib module's host file SHALL lie in its own directory (§21.3.1)`, file: e.src });
      continue;
    }
    let ns: Record<string, unknown>;
    try {
      ns = await import(pathToFileURL(real).href);
    } catch (err) {
      diagnostics.push({ severity: "error", code: "E-IMPORT-006", message: `the host module \`${shownAt}\` does not load as a JavaScript module: ${String((err as Error)?.message ?? err)}`, file: e.src });
      continue;
    }
    let ok = true;
    for (const name of [...e.names].sort()) {
      if (typeof ns[name] !== "function") {
        ok = false;
        diagnostics.push({ severity: "error", code: "E-IMPORT-004", message: `\`${name}\` is not a function exported by the host module \`${shownAt}\` (§21.3.1: an \`import:host\` binding names a named export of the host module)`, file: e.src });
      }
    }
    if (ok) found.push({ src: real, out: e.out });
  }
  return found;
}

/**
 * Compile `entry` and the `.scrml` files it imports IN MEMORY — nothing is written. `overlay`
 * (absolute path → text) replaces the disk for the paths it names: an editor's unsaved buffers
 * (the entry itself need not exist on disk). Findings are diagnostics; a bootstrap crash throws.
 */
/**
 * s473 (boot-failclosed-sql-protect) — SPEC §14.8.10, "An undeclared `tenant_id` table is refused
 * (S456)", item (2): "A SQLite database file the compiler opens at compile time … is scanned whole —
 * every table and view …: each relation carrying a `tenant_id` column (case-insensitive; read with
 * `table_xinfo`, so a generated column and a hidden one … count) that is not in the tenant set is
 * `E-TENANT-UNDECLARED`, as is a relation whose columns cannot be read (unknown is not clean)."
 *
 * The bootstrap's tenant set is ALWAYS EMPTY — both declaring surfaces (`<schema>`, `<db tables=>`)
 * are refused — so every `tenant_id` relation is undeclared. Before s473 the compile never opened
 * the file, and the built server served every tenant's rows to every request (audit S473 probe
 * s148/t1: an anonymous request got both tenants' orders with 200).
 *
 * BOOTSTRAP INTERIM, wider than the SPEC: §14.8.10 opens only a `<db src=…>` file and leaves a
 * `<program db=…>` file to the startup check (item 3). Here EVERY SQLite file that exists at compile
 * time is scanned, whichever form names it. A database that does not exist yet, or is not SQLite,
 * is item (3)'s — the startup check in slice-m1/runtime/server-runtime.js (`tenantGate`).
 * The scan is the host's, like the stdlib host files: the bootstrap front end does no I/O.
 */
function tenantScan(core: any, root: string, sources: Map<string, string>): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  for (const d of core.dbs ?? []) {
    if (d.driver !== "Sqlite") continue;
    let t = String(d.target);
    if (t === ":memory:" || t === "") continue;
    if (t.startsWith("file:")) t = t.slice(5).split("?")[0];
    const declaring = join(root, ...String(d.file).split("/"));
    const path = isAbsolute(t) ? t : resolve(dirname(declaring), t);
    if (seen.has(path) || !existsSync(path)) continue;
    seen.add(path);
    // s473 r1 (F3): only a regular file is opened — a FIFO would block the compile forever, a directory
    // or device is no database; each is unknown, and unknown is not clean
    let regular = false;
    try { regular = statSync(path).isFile(); } catch { regular = false; }
    const src = sources.get(declaring);
    const at = src !== undefined && src.indexOf(String(d.target)) >= 0 ? lineCol(src, src.indexOf(String(d.target))) : undefined;
    const diag = (message: string): Diagnostic => ({ severity: "error", code: "E-TENANT-UNDECLARED", message, file: declaring, line: at?.line, col: at?.col });
    const fix = "Declare it in `<schema>` so the tenant floor scopes it (`<schema>` / `<db tables=>` are not in the bootstrap yet, so on the bootstrap the tenant set is empty), or — when its rows are not tenant data — rename the column; a view is not a declaration: drop it or rename the column (§14.8.10, S456)";
    if (!regular) {
      out.push(diag(`\`${shown(path)}\` (a SQLite database path) is not a regular file, so the compiler could not check it for a \`tenant_id\` relation outside the compilation's tenant set — unknown is not clean (§14.8.10 item (2))`));
      continue;
    }
    // s487-db-latent (#2256 review-r2 residual): this is the program's OWN database, so the scan writes
    // nothing beside it — `{ readonly: true }` creates `-wal` / `-shm` beside a WAL-mode file (measured,
    // Bun 1.4.3). The read follows the no-write rules of the W-DB-PATH scan and the runtime's
    // `inspectSeed` (`sqliteNoWriteUri`); a file that changed while it was read (a writer meanwhile:
    // `sqliteFilePrint`) is read again, and one that keeps changing, or that cannot be read without
    // writing beside it (a `-wal` with no `-shm`), is unknown — and unknown is not clean.
    let scanned: { found: string[]; unreadable: Diagnostic[] } | null = null;
    let failure = "";
    for (let attempt = 0; attempt < 3 && scanned === null; attempt++) {
      const before = sqliteFilePrint(path);
      let got: { found: string[]; unreadable: Diagnostic[] };
      try {
        got = scanTenantRelations(path, (rel, why) => diag(`the ${rel} in the SQLite database \`${shown(path)}\` has columns the compiler cannot read (${why}) — unknown is not clean: it may carry a \`tenant_id\` column outside the compilation's tenant set. ${fix}`));
      } catch (e: any) {
        failure = String(e?.message ?? e);
        if (sqliteFilePrint(path) === before) break;
        continue;
      }
      if (sqliteFilePrint(path) === before) scanned = got;
      else failure = "it changed while it was read: a writer is active";
    }
    if (scanned === null) {
      out.push(diag(`the SQLite database \`${shown(path)}\` exists but the compiler cannot read its tables (${failure}) — unknown is not clean: it may hold a \`tenant_id\` relation outside the compilation's tenant set (§14.8.10 item (2))`));
      continue;
    }
    out.push(...scanned.unreadable);
    const found = scanned.found;
    for (const f of found) {
      out.push(diag(`the ${f} in the SQLite database \`${shown(path)}\` carries a \`tenant_id\` column and is not in the compilation's tenant set (§14.8.10 item (2), S456): the tenant floor would not scope it, so the built server would serve every tenant's rows to every request. ${fix}`));
    }
  }
  return out;
}

/**
 * s487-db-followups — SPEC §8.1.1 "A path written for another base": "When a relative SQLite path
 * resolves to a file that is missing or holds no tables, but the same path resolved from the working
 * directory, the build root (the deepest directory containing every compiled file) or the project
 * root (the nearest enclosing directory holding `scrml.toml`, else the enclosing `.git` checkout) names
 * a database that has tables, the compiler SHALL warn (W-DB-PATH-RESOLVES-ELSEWHERE). The warning
 * names both files and states which one the program uses." §34: "Warning only: an unrelated database
 * of the same name elsewhere is legitimate." It never changes acceptance.
 *
 * A compile-time fact, so it is the driver's (like tenantScan; the bootstrap front end does no I/O),
 * read from analyze's `core.dbs` (`Db.target` — the path, any `sqlite:` / `sqlite://` already dropped
 * — and `Db.file`, the declaring file relative to the source root). Mirrors impl#1
 * (`compiler/src/protect-analyzer.ts` `checkDbPathsResolvingElsewhere`): the bases in that order,
 * the first one that names a database with tables is reported, and the message suggests the path
 * relative to the declaring file. Only a regular file is opened (read-only): a FIFO would block the
 * compile, so anything else counts as not a database here.
 *
 * r1 (#2256 review N1): the sentence counts TABLES ("holds no tables" / "has tables"), not views —
 * unlike the owned-empty sentence's "holds no tables or views" (the runtime's `inspectSeed`).
 * r1 (#2256 review LOW-3, PA D3): the files read here are mostly NOT the program's database, so the
 * read writes nothing beside them. `{ readonly: true }` does not ensure that: opening a WAL-mode
 * database creates its `-wal` / `-shm` (measured, Bun 1.4.3). The read is by URI, read-only:
 * `immutable=1` when no `-wal` and no `-journal` is beside the file (the main file is then the whole
 * database; no lock, no `-shm`), `mode=ro` through a `-wal` that has its `-shm` (a live writer:
 * an immutable read would miss what is still in the WAL), and not at all for a `-wal` without its
 * `-shm` (reading it would create one) — that counts as unreadable here.
 */
function sqliteUri(path: string, query: string): string {
  const p = path.split("\\").join("/");
  const encoded = p.split("/").map((seg) => encodeURIComponent(seg).replace(/%3A/gi, ":")).join("/");
  return "file:" + (/^[A-Za-z]:/.test(p) ? "/" : "") + encoded + query;
}
// The read-only URI that reads `path` without creating or writing anything beside it (above); null
// for a `-wal` with no `-shm` (reading it would create the index). s487-db-latent: shared by the
// W-DB-PATH scan and `tenantScan`.
function sqliteNoWriteUri(path: string): string | null {
  const hasWal = existsSync(path + "-wal");
  if (hasWal && !existsSync(path + "-shm")) return null;
  return sqliteUri(path, !hasWal && !existsSync(path + "-journal") ? "?immutable=1" : "?mode=ro");
}
function sqliteStatPrint(p: string): string {
  try {
    const s = statSync(p);
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}`;
  } catch {
    return "-";
  }
}
// The identity, size and mtime of the file, its `-wal` and its `-journal` (as the runtime's
// `fileFingerprint`): a change across a read means a writer ran meanwhile — an `immutable=1` read
// may then have seen a torn state, so it is discarded.
function sqliteFilePrint(path: string): string {
  return `${sqliteStatPrint(path)}|${sqliteStatPrint(path + "-wal")}|${sqliteStatPrint(path + "-journal")}`;
}
// s487-db-latent — the relations of the SQLite file `path` that carry a `tenant_id` column (as
// "table `t`" / "view `v`"), read without writing beside the file, and a diagnostic for each relation
// whose columns cannot be read. Throws when the file cannot be read (or only by writing beside it).
function scanTenantRelations(path: string, unreadableRel: (rel: string, why: string) => Diagnostic): { found: string[]; unreadable: Diagnostic[] } {
  const found: string[] = [];
  const unreadable: Diagnostic[] = [];
  if (statSync(path).size === 0) return { found, unreadable };   // an empty database; nothing to open
  const uri = sqliteNoWriteUri(path);
  if (uri === null) throw new Error("it has a write-ahead log (-wal) but no shared-memory index (-shm) beside it, and reading it would create one; to recover, open the database once with sqlite3 (e.g. `sqlite3 <file> \"PRAGMA quick_check\"`, which rebuilds the index and checkpoints the log) or restore the -shm that was copied without it, then compile again");
  const db = new Database(uri, constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI);
  try {
    const rels = db.query("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name").all() as Array<{ name: string; type: string }>;
    for (const r of rels) {
      let cols: Array<{ name: string }>;
      try {
        cols = db.query("SELECT name FROM pragma_table_xinfo(?)").all(r.name) as Array<{ name: string }>;
      } catch (e: any) {
        unreadable.push(unreadableRel(`${r.type} \`${r.name}\``, String(e?.message ?? e)));
        continue;
      }
      if (cols.some((c) => String(c.name).toLowerCase() === "tenant_id")) found.push(`${r.type} \`${r.name}\``);
    }
  } finally {
    db.close();
  }
  return { found, unreadable };
}
function sqliteTableCount(path: string): number {
  // -1: missing, not a regular file, or unreadable without writing beside it; 0: no table; n ≥ 1
  let size: number;
  try {
    const st = statSync(path);
    if (!st.isFile()) return -1;
    size = st.size;
  } catch {
    return -1;
  }
  if (size === 0) return 0;   // an empty file is an empty database; nothing to open
  const uri = sqliteNoWriteUri(path);
  if (uri === null) return -1;
  try {
    const db = new Database(uri, constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI);
    try {
      const r = db.query("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number } | null;
      return r ? Number(r.n) : -1;
    } finally {
      db.close();
    }
  } catch {
    return -1;
  }
}

// §8.1.1's project root of the declaring file: "the nearest enclosing directory holding `scrml.toml`,
// else the enclosing `.git` checkout" (null when neither). Two walks, so a `.git` nearer than a
// `scrml.toml` does not win (projectRootOf, which keys the output, takes whichever marker is nearer).
function declaredProjectRoot(dir: string): string | null {
  for (const marker of ["scrml.toml", ".git"]) {
    let d = dir;
    for (;;) {
      if (existsSync(join(d, marker))) return d;
      const up = dirname(d);
      if (up === d) break;
      d = up;
    }
  }
  return null;
}

function dbPathElsewhereScan(core: any, root: string, sources: Map<string, string>): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  const cwd = process.cwd();
  for (const d of core.dbs ?? []) {
    if (d.driver !== "Sqlite") continue;
    const t = String(d.target);
    if (t === "" || t === ":memory:" || isAbsolute(t)) continue;
    const declaring = join(root, ...String(d.file).split("/"));
    const used = resolve(dirname(declaring), t);
    const key = `${declaring}\0${used}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const usedCount = sqliteTableCount(used);
    if (usedCount > 0) continue;
    const bases: Array<[string, string | null]> = [
      ["the working directory", cwd],
      ["the build root", root],
      ["the project root", declaredProjectRoot(dirname(declaring))],
    ];
    for (const [label, base] of bases) {
      if (base === null) continue;
      const alt = resolve(base, t);
      if (alt === used) continue;
      const altCount = sqliteTableCount(alt);
      if (altCount <= 0) continue;
      let suggestion = relative(dirname(declaring), alt).split(sep).join("/");
      if (!suggestion.startsWith(".")) suggestion = "./" + suggestion;
      const src = sources.get(declaring);
      const at = src !== undefined && src.indexOf(t) >= 0 ? lineCol(src, src.indexOf(t)) : undefined;
      out.push({
        severity: "warning", code: "W-DB-PATH-RESOLVES-ELSEWHERE",
        message: `\`${t}\` in ${shown(declaring)} resolves against the directory of that file (§8.1.1) to \`${used}\`, which ${usedCount < 0 ? "does not exist" : "has no tables"} — that is the database this program uses. Resolved from ${label} (\`${base}\`) the same path names \`${alt}\`, which has ${altCount} table${altCount === 1 ? "" : "s"}. If that is your database, write the path relative to this file: \`"${suggestion}"\`.`,
        file: declaring, line: at?.line, col: at?.col,
      });
      break;
    }
  }
  return out;
}

export async function compileSource(
  entry: string,
  opts: { overlay?: ReadonlyMap<string, string>; rebuild?: boolean; log?: (s: string) => void; stdlibRoot?: string; dev?: boolean } = {},
): Promise<CheckResult> {
  const entryAbs = resolve(entry);
  const overlay = opts.overlay;
  const boot = await loadBoot({ rebuild: opts.rebuild, log: opts.log });
  const t0 = performance.now();
  const { frontEndStdlib, STDLIB_ROOT, importFroms } = await import("../compiler/self-host-v2/slice-m2/lowered.js");
  // one memoised import reader for the closure AND the front end's stdlib search (#1658 review F2)
  const readFroms: ImportReader = importFroms(boot.mods);
  const aliases: ClosureAlias[] = [];
  const abs = sourceClosure(readFroms, entryAbs, overlay, aliases);
  if (abs.length === 0) throw new Error(`no such file: ${entryAbs}`);
  const root = commonDir(abs);
  const toRel = (f: string) => relative(root, f).split(sep).join("/");
  const sources = new Map<string, string>();
  const files = abs.map((f) => {
    const src = readSource(f, overlay);
    sources.set(f, src);
    return { path: toRel(f), src };
  });
  const relToAbs = new Map(abs.map((f) => [toRel(f), f]));
  const diagnostics: Diagnostic[] = [];
  const result = (ok: boolean, extra: Partial<CheckResult> = {}): CheckResult =>
    ({ ok, diagnostics, sources, files: abs, ...extra, ms: { boot: boot.ms, compile: performance.now() - t0 } });

  // s471: the `scrml:` stdlib modules the program imports join the compile as source (lowered.js
  // frontEndStdlib); one that does not compile on the bootstrap is withdrawn, and its import refused
  // by name (E-BOOTSTRAP-UNSUPPORTED at the import) — with WHY reported here, at its first error.
  // s474 r1 (review F2): a file imported under two spellings is refused (one module per file on disk)
  if (aliases.length > 0) {
    for (const a of aliases) {
      diagnostics.push({
        severity: "error", code: "E-BOOTSTRAP-UNSUPPORTED",
        message: `\`${shown(a.spelling)}\` is the file \`${shown(a.first)}\` (one file on disk — a symlink, or another letter case), imported under a second spelling — a file is one module, and the bootstrap resolves an import by its path text, so it cannot bind the second spelling to it; import the file by one spelling`,
        file: a.importer || undefined,
      });
    }
    return result(false);
  }
  // s474 r1 (review F1): the per-file output keys hash from the PROJECT root (keyBaseOf); the file
  // names the front end reports (and diagnostics show) stay relative to the source root
  const fe = frontEndStdlib(boot.mods, files, toRel(entryAbs), { stdlibRoot: opts.stdlibRoot, importFroms: readFroms, keyBase: keyBaseOf(root), routeBase: routeBaseOf(root) });
  const withdrawn: Diagnostic[] = [];
  for (const r of fe.stdlib.refused as Array<{ module: string; direct: boolean; diags: any[]; sources: Array<{ path: string; src: string; abs: string }> }>) {
    // a module only another stdlib module imports is reported through that one (its import there is the first error)
    if (!r.direct) continue;
    const first = r.diags[0];
    const src = r.sources.find((s) => s.path === first?.file);
    if (src !== undefined) sources.set(src.abs, src.src);
    const lc = src !== undefined && first?.span ? lineCol(src.src, first.span.start) : undefined;
    const n = r.diags.length;
    withdrawn.push({
      severity: "error", code: "E-BOOTSTRAP-UNSUPPORTED",
      message: `\`scrml:${r.module}\` does not compile on the bootstrap yet, so it cannot be imported — its source has ${n} error${n === 1 ? "" : "s"} on the bootstrap; the first: [${first?.code}] ${first?.message}`,
      file: src?.abs, line: lc?.line, col: lc?.col,
    });
  }
  for (const d of [...fe.diags, ...(fe.infos ?? [])]) {
    const f = relToAbs.get(d.file);
    const src = f !== undefined ? sources.get(f) : undefined;
    const lc = src !== undefined && d.span ? lineCol(src, d.span.start) : undefined;
    const ec = src !== undefined && d.span && typeof d.span.end === "number" && d.span.end > d.span.start
      ? lineCol(src, d.span.end) : undefined;
    diagnostics.push({
      severity: severityOf(d), code: String(d.code), message: String(d.message), file: f,
      line: lc?.line, col: lc?.col, endLine: ec?.line, endCol: ec?.col,
    });
  }
  diagnostics.push(...withdrawn);
  if (diagnostics.some((d) => d.severity === "error") || fe.core == null) {
    if (!diagnostics.some((d) => d.severity === "error")) {
      diagnostics.push({ severity: "error", code: "E-BOOTSTRAP-NO-CORE", message: "the front end produced no program (no diagnostic said why — a bootstrap defect)" });
    }
    return result(false);
  }
  // s473: §14.8.10 item (2) — a SQLite file the compile can open is scanned for undeclared tenant tables
  diagnostics.push(...tenantScan(fe.core, root, sources));
  // s487-db-followups: §8.1.1 "A path written for another base" — a warning, never a refusal
  diagnostics.push(...dbPathElsewhereScan(fe.core, root, sources));
  if (diagnostics.some((d) => d.severity === "error")) return result(false);
  // s477 — a `kind="tool"` program (SPEC §64) is one runnable module, not a page.
  if (fe.core.tool != null) return compileTool(boot, fe.core, entryAbs, root, relToAbs, sources, diagnostics, result, opts.stdlibRoot ?? STDLIB_ROOT);
  // printProgram / printServer run checkCore themselves (the gate at emission); a finding is a refusal.
  const out = boot.mods.print.printProgram(fe.core, "program.client.js", "scrml-runtime.js");
  for (const r of out.refused ?? []) diagnostics.push(refusalDiag(String(r)));
  // S480 (ruling:user-voice-scrml.md-S479-3B-rest-item-10, PERMANENT): the build mode is the artifact's —
  // production unless the caller asks for a development build (`scrml-boot dev`, `compile --dev`)
  const so = boot.mods["print-server"].printServerBuild(fe.core, "program.server.js", "scrml-server-runtime.js", opts.dev === true);
  for (const r of so.refused ?? []) if (!(out.refused ?? []).includes(r)) diagnostics.push(refusalDiag(String(r)));
  if (diagnostics.some((d) => d.severity === "error")) return result(false);
  const serverJs = typeof so.js === "string" && so.js !== "" ? (so.js as string) : undefined;
  const hostFiles = await hostFilesOf(fe.core, opts.stdlibRoot ?? STDLIB_ROOT, diagnostics);
  // s473 (allowlist lane A): `<host src=>` (DRAFT §21.3.3 rule 3) — the files' existence, project-root and
  // copy-class checks and their STATIC export read (acorn's parse; nothing is loaded or evaluated)
  const { planHostSrcs } = await import("../compiler/self-host-v2/slice-m1/host-src.js");
  const hs = planHostSrcs(fe.core, root);
  for (const d of hs.diags as Array<{ code: string; message: string; file?: string; at?: number }>) {
    const f = d.file !== undefined ? relToAbs.get(d.file) : undefined;
    const src = f !== undefined ? sources.get(f) : undefined;
    const lc = src !== undefined && typeof d.at === "number" ? lineCol(src, d.at) : undefined;
    diagnostics.push({ severity: "error", code: d.code, message: d.message, file: f, line: lc?.line, col: lc?.col });
  }
  if (diagnostics.some((d) => d.severity === "error")) return result(false);
  return result(true, { client: { html: out.html, js: out.js }, serverJs, hostFiles, hostSrc: { copies: hs.copies, shims: hs.shims } });
}

/** s477 — the tool module's file name: the entry's base name, `.js` (`fleet.scrml` → `fleet.js`);
 *  `<base>.tool.js` when that would be the name of a runtime file written beside it. */
export function toolFileName(entryAbs: string): string {
  const base = basename(entryAbs, extname(entryAbs));
  if (base === "runtime" || base === "scrml-server-runtime") return base + ".tool.js";
  return base + ".js";
}

/**
 * s477 — SPEC §64.1: "A `kind="tool"` top-level program emits a plain ES module: NO html, NO client.js
 * bundle, NO CSRF scaffold." The foreign slices are prepared first (their shape, E-FOREIGN-006 /
 * E-FOREIGN-007 — slice-m1/tool-slices.js), then print-server.scrml printTool prints the module.
 */
async function compileTool(
  boot: Boot, core: any, entryAbs: string, root: string, relToAbs: Map<string, string>, sources: Map<string, string>,
  diagnostics: Diagnostic[], result: (ok: boolean, extra?: Partial<CheckResult>) => CheckResult, stdlibRoot: string,
): Promise<CheckResult> {
  const ps = boot.mods["print-server"];
  const { prepareToolSlices } = await import("../compiler/self-host-v2/slice-m1/tool-slices.js");
  const sourceOf = (rel: string) => { const f = relToAbs.get(rel); return f !== undefined ? sources.get(f) : undefined; };
  const prep = prepareToolSlices(ps.toolSlices(core), sourceOf);
  for (const d of prep.diags as Array<{ code: string; message: string; file: string; at: number }>) {
    const f = relToAbs.get(d.file);
    const src = f !== undefined ? sources.get(f) : undefined;
    const lc = src !== undefined ? lineCol(src, d.at) : undefined;
    diagnostics.push({ severity: "error", code: d.code, message: d.message, file: f, line: lc?.line, col: lc?.col });
  }
  if (diagnostics.some((d) => d.severity === "error")) return result(false);
  const file = toolFileName(entryAbs);
  const to = ps.printTool(core, file, "scrml-server-runtime.js", root, prep.sealed);
  for (const r of to.refused ?? []) diagnostics.push(refusalDiag(String(r)));
  if (diagnostics.some((d) => d.severity === "error")) return result(false);
  const hostFiles = await hostFilesOf(core, stdlibRoot, diagnostics);
  const { planHostSrcs } = await import("../compiler/self-host-v2/slice-m1/host-src.js");
  const hs = planHostSrcs(core, root);
  for (const d of hs.diags as Array<{ code: string; message: string; file?: string; at?: number }>) {
    const f = d.file !== undefined ? relToAbs.get(d.file) : undefined;
    const src = f !== undefined ? sources.get(f) : undefined;
    const lc = src !== undefined && typeof d.at === "number" ? lineCol(src, d.at) : undefined;
    diagnostics.push({ severity: "error", code: d.code, message: d.message, file: f, line: lc?.line, col: lc?.col });
  }
  if (diagnostics.some((d) => d.severity === "error")) return result(false);
  return result(true, { tool: { file, js: String(to.js) }, hostFiles, hostSrc: { copies: hs.copies, shims: hs.shims } });
}

export async function compileFile(file: string, opts: { outDir?: string; rebuild?: boolean; log?: (s: string) => void; stdlibRoot?: string; dev?: boolean } = {}): Promise<CompileResult> {
  const entryAbs = resolve(file);
  const outDir = opts.outDir ? resolve(opts.outDir) : defaultOutDir(entryAbs, opts.dev === true);
  const c = await compileSource(entryAbs, { rebuild: opts.rebuild, log: opts.log, stdlibRoot: opts.stdlibRoot, dev: opts.dev === true });
  const result = (ok: boolean, written: string[] = [], server = false): CompileResult =>
    ({ ok, diagnostics: c.diagnostics, sources: c.sources, files: c.files, outDir, written, server, tool: c.tool?.file, ms: c.ms });
  // s477 — a `kind="tool"` program: the module, its runtime, and the host files it imports
  if (c.ok && c.tool !== undefined) {
    const touts: OutputFile[] = [
      { rel: c.tool.file, text: c.tool.js },
      { rel: "scrml-server-runtime.js", src: SERVER_RUNTIME },
      { rel: "runtime.js", src: RUNTIME },
    ];
    for (const h of c.hostSrc?.copies ?? []) touts.push({ rel: h.out, src: h.src });
    for (const h of c.hostSrc?.shims ?? []) touts.push({ rel: h.out, text: h.text });
    for (const h of c.hostFiles ?? []) touts.push({ rel: h.out, src: h.src });
    writeOutputs(outDir, touts);
    return result(true, touts.map((o) => o.rel));
  }
  if (!c.ok || c.client === undefined) return result(false);

  // The files this build writes, relative to `outDir` (`/`-separated). Nothing is written until the
  // whole list is known and checked against what a previous scrml-boot build recorded there.
  const outs: OutputFile[] = [
    { rel: "index.html", text: c.client.html },
    { rel: "program.client.js", text: c.client.js },
    { rel: "scrml-runtime.js", src: RUNTIME },
  ];
  const server = c.serverJs !== undefined;
  if (c.serverJs !== undefined) {
    outs.push(
      { rel: "program.server.js", text: c.serverJs },
      { rel: "scrml-server-runtime.js", src: SERVER_RUNTIME },
      { rel: "runtime.js", src: RUNTIME },
    );
  }
  // s473 (allowlist lane A): the `<host src=>` files and their shims (§21.3.3 rule 3), at
  // `_scrml_local/…` and `_scrml/host-src/…`. s472 (boot-math-port): the stdlib host modules, at
  // `_scrml/<module>/<file>` (SPEC §21.3.1).
  for (const h of c.hostSrc?.copies ?? []) outs.push({ rel: h.out, src: h.src });
  for (const h of c.hostSrc?.shims ?? []) outs.push({ rel: h.out, text: h.text });
  for (const h of c.hostFiles ?? []) outs.push({ rel: h.out, src: h.src });
  writeOutputs(outDir, outs);
  return result(true, outs.map((o) => o.rel), server);
}

// ─────────────────────────────────────────────────────────────────────────────
// The output directory: scrml-boot overwrites or deletes ONLY what a previous scrml-boot build wrote.
// S474 backfill C1: `-o <dir>` used to `rm -r <dir>/_scrml/` and `<dir>/_scrml_local/` (and three
// server files) on every compile, with no check that the directory was the compiler's. Pointed at a
// project directory, it lost the user's files there. Each build now records what it wrote in
// `<dir>/.scrml-boot-manifest.json`. The next build removes only the recorded files it no longer
// writes, and refuses (before writing anything) to overwrite a file the manifest does not list.
// ─────────────────────────────────────────────────────────────────────────────

export const OUTPUT_MANIFEST = ".scrml-boot-manifest.json";
const MANIFEST_FORMAT = "scrml-boot-output/1";

type OutputFile = { rel: string; text?: string; src?: string };

/** A refused output directory: a usage error (exit 2), reported without a stack. */
export class OutDirError extends Error {}

/** A manifest entry must be a plain relative `/`-path inside the directory. Anything else is ignored. */
function safeRel(rel: unknown): rel is string {
  if (typeof rel !== "string" || rel === "" || rel.includes("\\") || rel.includes("\0")) return false;
  if (rel.startsWith("/") || isAbsolute(rel)) return false;
  return rel.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

/** The files a previous scrml-boot build recorded in `outDir`, or null (no manifest, or not ours). */
export function readOutputManifest(outDir: string): string[] | null {
  let data: any;
  try {
    data = JSON.parse(readFileSync(join(outDir, OUTPUT_MANIFEST), "utf8"));
  } catch {
    return null;
  }
  if (data === null || typeof data !== "object" || data.format !== MANIFEST_FORMAT || !Array.isArray(data.files)) return null;
  return data.files.filter(safeRel);
}

function writeOutputManifest(root: OutDirHandle, files: string[]) {
  replaceFile(root, OUTPUT_MANIFEST, JSON.stringify({ format: MANIFEST_FORMAT, files: [...new Set(files)].sort() }, null, 1) + "\n");
}

/**
 * Create `path` as a NEW file and write `data` to it. The `wx` flag (O_CREAT|O_EXCL) is load-bearing:
 * it refuses a name that already exists, so a planted symbolic link or hard link at a temp-file name is
 * never written through (#1723 review C1-c; pinned by g-boot-tooling-manifest-wx-unpinned-and-lsp-statsync-s474).
 */
export function writeNewFile(path: string, data: string | Uint8Array, mode = 0o666, verify?: (fd: number) => void) {
  const fd = openSync(path, "wx", mode);
  try {
    // `verify` runs on the new, still EMPTY file: a refusal there writes none of `data` anywhere
    verify?.(fd);
    writeSync(fd, typeof data === "string" ? Buffer.from(data) : data);
  } finally {
    closeSync(fd);
  }
}

/**
 * One directory of the output tree, held so that a path component moved, removed or swapped for a symbolic
 * link AFTER the checks cannot redirect a write, a delete or a prune out of `-o` without the build failing
 * (g-boot-output-check-then-write-race-s474).
 *
 * Held mode (Linux): each directory is held OPEN and every operation names its entry through
 * `/proc/self/fd/<fd>/<name>`, which the kernel resolves against the directory the fd holds (an `openat` in
 * all but name), and each sub-directory is opened `O_NOFOLLOW`, so a symbolic link swapped in is refused,
 * never followed. A held fd FOLLOWS its directory when that directory is renamed, so `check()` compares the
 * fd's dev/ino with the entry it was opened from, ancestor by ancestor up to `-o` itself. It runs when a
 * directory is opened, before and after every write, and on every held directory before and after the
 * final manifest. A move that lands between a check and the next operation can carry THAT operation (one
 * file or one delete per directory) to where the mover put the directory; the check after it then fails
 * the build. A build never reports success with a directory moved out from under it.
 *
 * Paths mode (no `/proc`: macOS, Windows; `writeOutputs(…, "paths")` forces it): the directory is its real
 * path, and `check()` re-reads `realpath` of `-o` and the dev/ino of every directory up to it right before
 * each operation. INTERIM (g-boot-output-race-non-linux-fallback-s475): that narrows the window but does not
 * close it; the capable form is a real `openat`/`O_NOFOLLOW` walk (a native call through `bun:ffi`), which
 * Node's fs does not offer.
 *
 * `-o` itself is pinned to the directory `writeOutputs` first looked at. When `-o` is a symbolic link (the
 * user may name one), that is the directory it pointed at then; a later re-pointing of the link fails the
 * build. A link swapped in for `-o` BEFORE that first look is indistinguishable from one the user named, and
 * is followed: doing it needs write access to the directory that holds `-o`.
 */
type Ident = { dev: number; ino: number };
type OutDirHandle = {
  rel: string;
  seg: string;
  parent: OutDirHandle | null;
  fd: number | null;
  real: string;
  id: Ident;
  at: (name: string) => string;
  check: () => void;
};

const sameId = (a: Ident, b: Ident | null) => b !== null && a.dev === b.dev && a.ino === b.ino;
/** Two `realpath` answers for one directory (Windows: case-insensitive names). */
const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

function statOrNull(p: string): ReturnType<typeof statSync> | null {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}

class OutTree {
  readonly root: OutDirHandle;
  private readonly dirs = new Map<string, OutDirHandle>();
  private readonly fds: number[] = [];
  constructor(readonly outDir: string, pinned: Ident, held: boolean) {
    let real: string;
    try {
      real = realpathSync(outDir);
    } catch {
      throw changedUnder(outDir, ".");
    }
    let fd: number | null = null;
    if (held && process.platform === "linux" && fsc.O_DIRECTORY !== undefined && fsc.O_NOFOLLOW !== undefined) {
      try {
        fd = openSync(real, fsc.O_RDONLY | fsc.O_DIRECTORY);
      } catch {
        throw changedUnder(outDir, ".");
      }
      try {
        const a = statSync(`/proc/self/fd/${fd}`), b = fstatSync(fd);
        if (!sameId(b, a)) throw new Error("no /proc/self/fd");
      } catch {
        // no usable /proc (a container without it mounted): paths mode
        closeSync(fd);
        fd = null;
      }
    }
    const id = fd !== null ? fstatSync(fd) : statOrNull(real);
    if (id === null || !sameId(pinned, id)) {
      if (fd !== null) closeSync(fd);
      throw changedUnder(outDir, ".");
    }
    this.root = this.handle("", "", null, fd, real, id);
    this.dirs.set("", this.root);
    this.root.check();
  }
  private handle(rel: string, seg: string, parent: OutDirHandle | null, fd: number | null, real: string, id: Ident): OutDirHandle {
    if (fd !== null) this.fds.push(fd);
    const at = fd !== null ? (name: string) => `/proc/self/fd/${fd}/${name}` : (name: string) => join(real, name);
    const h: OutDirHandle = { rel, seg, parent, fd, real, id: { dev: id.dev, ino: id.ino }, at, check: () => this.check(h) };
    return h;
  }
  /**
   * `h` is still the directory it was when opened, at the same place under `-o`: each directory up the chain
   * is still the entry it was opened from (dev/ino), and `-o` still names the pinned directory. Throws OutDirError.
   */
  private check(h: OutDirHandle) {
    for (let c: OutDirHandle | null = h; c !== null; c = c.parent) {
      const now = c.parent === null ? statOrNull(this.outDir) : lstatOrNull(c.parent.fd !== null ? c.parent.at(c.seg) : c.real);
      if (now === null || !now.isDirectory() || !sameId(c.id, now)) throw changedUnder(this.outDir, c.rel || ".");
    }
    // paths mode: no component of the path is a link now. Last, so it sits closest to the operation it guards.
    if (h.fd === null) {
      let r: string | null = null;
      try {
        r = realpathSync(h.real);
      } catch {}
      if (r === null || !samePath(r, h.real)) throw changedUnder(this.outDir, h.rel || ".");
    }
  }
  /** Every directory the build still holds passes `check()`. */
  checkAll() {
    for (const h of this.dirs.values()) h.check();
  }
  /** The directory `relDir` (a `/`-path, "" for the root), created when `create`; null when absent and not created. */
  dir(relDir: string, create: boolean): OutDirHandle | null {
    const known = this.dirs.get(relDir);
    if (known !== undefined) return known;
    const cut = relDir.lastIndexOf("/");
    const parent = this.dir(cut < 0 ? "" : relDir.slice(0, cut), create);
    if (parent === null) return null;
    const seg = relDir.slice(cut + 1);
    if (create) {
      parent.check();
      try {
        mkdirSync(parent.at(seg));
      } catch (e: any) {
        if (e?.code === "ENOENT" || e?.code === "ENOTDIR") throw changedUnder(this.outDir, parent.rel || ".");
        if (e?.code !== "EEXIST") throw e;
      }
    }
    let h: OutDirHandle;
    if (this.root.fd !== null) {
      let fd: number;
      try {
        fd = openSync(parent.at(seg), fsc.O_RDONLY | fsc.O_DIRECTORY | fsc.O_NOFOLLOW);
      } catch (e: any) {
        if (e?.code === "ENOENT" && !create) return null;
        if (e?.code === "ENOENT" || e?.code === "ENOTDIR" || e?.code === "ELOOP") throw changedUnder(this.outDir, relDir);
        throw e;
      }
      h = this.handle(relDir, seg, parent, fd, join(parent.real, seg), fstatSync(fd));
    } else {
      parent.check();
      const st = lstatOrNull(join(parent.real, seg));
      if (st === null && !create) return null;
      if (st === null || st.isSymbolicLink() || !st.isDirectory()) throw changedUnder(this.outDir, relDir);
      h = this.handle(relDir, seg, parent, null, join(parent.real, seg), st);
    }
    // before its first write: the directory opened is the entry it was opened from, all the way up to `-o`
    h.check();
    this.dirs.set(relDir, h);
    return h;
  }
  /** Forget `relDir` and everything under it (it was removed). */
  forget(relDir: string) {
    for (const k of [...this.dirs.keys()]) if (k === relDir || k.startsWith(relDir + "/")) this.dirs.delete(k);
  }
  close() {
    for (const fd of this.fds.splice(0)) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

function changedUnder(outDir: string, rel: string): OutDirError {
  return new OutDirError(
    `refusing to go on writing into ${shown(outDir)}: ${rel === "." ? "the directory itself" : rel} stopped being the directory ` +
      `the build opened (something moved, removed or replaced it, perhaps with a symbolic link). The build stopped and its ` +
      `output is incomplete; nothing was written through a symbolic link. Build again.`,
  );
}

const RENAME_RETRY_MS = [10, 20, 40, 80, 160, 250, 250];

/**
 * `rename(from, to)` that replaces `to`. A refusal for a file in use (EPERM / EBUSY / EACCES — on Windows,
 * another program holding `to` open without delete sharing: a running server, an editor, a virus scanner)
 * is retried briefly on Windows, then reported as an OutDirError; it is never ignored. Exported for the tests.
 */
export function renameOver(from: string, to: string, what: string, rename: (a: string, b: string) => void = renameSync, platform: string = process.platform) {
  for (let attempt = 0; ; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (e: any) {
      const code = e?.code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw e;
      if (platform === "win32" && attempt < RENAME_RETRY_MS.length) {
        Bun.sleepSync(RENAME_RETRY_MS[attempt]);
        continue;
      }
      throw new OutDirError(
        `cannot replace ${what} (${code})` +
          (platform === "win32" ? ": another program has it open (a running server, an editor, a virus scanner?). Close it and build again." : ": permission denied."),
      );
    }
  }
}

/**
 * Put `data` at `name` in `d` by writing a new sibling temp file and renaming it over the name. A rename
 * replaces the directory ENTRY: a hard link at `name` keeps its old content for its other names
 * (g-boot-output-hardlink-overwrite-s474), and a symbolic link at `name` is replaced, never followed.
 */
function replaceFile(d: OutDirHandle, name: string, data: string | Uint8Array, mode = 0o666, outDir = d.real) {
  // a name near the 255-byte limit gets a short temp name (files are written one at a time, so it is unique)
  const tmp = Buffer.byteLength(name) > 200 ? `.scrml-boot.${process.pid}.tmp` : `.${name}.${process.pid}.tmp`;
  const rel = d.rel ? `${d.rel}/${name}` : name;
  d.check();
  try {
    writeNewFile(d.at(tmp), data, mode, (fd) => {
      // the temp file was created where it was meant to be (paths mode: not through a link swapped in)
      d.check();
      const there = lstatOrNull(d.at(tmp));
      if (there === null || !sameId(fstatSync(fd), there)) throw changedUnder(outDir, d.rel || ".");
    });
  } catch (e: any) {
    if (e?.code === "EEXIST")
      throw new OutDirError(`refusing to write into ${shown(outDir)}: ${d.rel ? d.rel + "/" : ""}${tmp} already exists (a temp file scrml-boot did not create now). Remove it and build again.`);
    if (e?.code === "ENOENT" || e?.code === "ENOTDIR") throw changedUnder(outDir, d.rel || ".");
    throw e;
  }
  try {
    d.check();
    try {
      renameOver(d.at(tmp), d.at(name), `${rel} in ${shown(outDir)}`);
    } catch (e: any) {
      if (e?.code === "ENOENT" || e?.code === "ENOTDIR") throw changedUnder(outDir, d.rel || ".");
      throw e;
    }
  } catch (e) {
    try {
      unlinkSync(d.at(tmp));
    } catch {}
    throw e;
  }
  // after: a move between the check above and the rename carried this one file with it; fail the build
  d.check();
}

function lstatOrNull(p: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

/**
 * Why `rel` cannot be written or removed safely inside `outDir`, or null. #1723 review C1-S: every
 * ancestor of the path under `outDir` that exists must be a REAL directory — a symlinked `_scrml/`
 * would otherwise carry a stale-file delete, the empty-directory prune, or a write out of the
 * directory (`_scrml -> ~` and a manifest entry `_scrml/.ssh/id_ed25519`). C1-a: an ancestor that
 * is a user's regular file is refused here too, before anything is written, not an ENOTDIR half-way.
 * `outDir` itself may be a symlink: that is the directory the user named.
 */
function unsafeAncestor(outDir: string, rel: string): string | null {
  const segs = rel.split("/");
  let p = outDir;
  for (let i = 0; i < segs.length - 1; i++) {
    p = join(p, segs[i]);
    const st = lstatOrNull(p);
    if (st === null) return null; // nothing deeper exists either: mkdir creates real directories
    if (st.isSymbolicLink()) return `${segs.slice(0, i + 1).join("/")} is a symbolic link`;
    if (!st.isDirectory()) return `${segs.slice(0, i + 1).join("/")} is not a directory`;
  }
  return null;
}

/**
 * Write (or check) the build's files. Exported for the tests. `mode` "paths" forces the paths mode of
 * `OutTree` (the one macOS and Windows run), so the tests exercise it on Linux too.
 */
export function writeOutputs(outDir: string, outs: OutputFile[], mode: "auto" | "paths" = "auto") {
  const top = lstatOrNull(outDir);
  // the directory `-o` names now (through a link the user named): the build is pinned to it (see OutTree)
  const topDir = top !== null ? statOrNull(outDir) : null;
  if (top !== null && (topDir === null || !topDir.isDirectory())) throw new OutDirError(`refusing to write into ${shown(outDir)}: it is not a directory`);
  const prev = readOutputManifest(outDir);
  const owned = new Set(prev ?? []);
  const next = new Set(outs.map((o) => o.rel));
  // 1. Refuse before writing anything.
  // (a) a path the build would write, or a recorded path it would remove, under a symlink or a file
  const bad: string[] = [];
  for (const rel of new Set([...next, ...owned])) {
    const why = unsafeAncestor(outDir, rel);
    if (why !== null) bad.push(`${rel} (${why})`);
  }
  // (b) a recorded output that is now a symbolic link or not a regular file: never written through (C1-S2)
  for (const rel of next) {
    if (!owned.has(rel)) continue;
    const st = lstatOrNull(join(outDir, ...rel.split("/")));
    if (st !== null && !st.isFile()) bad.push(`${rel} (${st.isSymbolicLink() ? "a symbolic link" : "not a regular file"})`);
  }
  if (bad.length > 0) {
    const listed = bad.slice(0, 5).join(", ") + (bad.length > 5 ? `, … (${bad.length} in all)` : "");
    throw new OutDirError(
      `refusing to write into ${shown(outDir)}: ${listed}. scrml-boot writes and deletes only regular files inside ` +
        `real directories of the output directory, so a symbolic link there cannot carry a write or a delete elsewhere. ` +
        `Remove the link or file, or use an empty or new --output-dir.`,
    );
  }
  // (c) an output path that already exists and that no build recorded
  const clash = [...next].filter((rel) => !owned.has(rel) && lstatOrNull(join(outDir, ...rel.split("/"))) !== null);
  if (clash.length > 0) {
    const listed = clash.slice(0, 5).join(", ") + (clash.length > 5 ? `, … (${clash.length} in all)` : "");
    const why = prev === null ? `there is no ${OUTPUT_MANIFEST}` : `${OUTPUT_MANIFEST} does not list ${clash.length === 1 ? "it" : "them"}`;
    throw new OutDirError(
      `refusing to write into ${shown(outDir)}: it already holds ${listed}, which no scrml-boot build recorded there (${why}). ` +
        `scrml-boot overwrites and deletes only the files its own previous build wrote. Use an empty or new --output-dir, ` +
        `or move those files away. A directory written by an older scrml-boot, which kept no manifest, must be deleted once.`,
    );
  }
  mkdirSync(outDir, { recursive: true });
  let pinned: Ident;
  if (topDir !== null) pinned = topDir;
  else {
    // created just now: it must be a real directory, not a link someone put there since
    const now = lstatOrNull(outDir);
    if (now === null || !now.isDirectory()) throw changedUnder(outDir, ".");
    pinned = now;
  }
  // From here every operation goes through OutTree: the checks above are the user-facing refusals. On
  // Linux a symbolic link swapped in after them is never followed; a directory moved or removed after
  // them fails the build (OutDirError) instead of letting it report success. Off Linux the same is
  // narrowed, not closed (g-boot-output-race-non-linux-fallback-s475). See OutTree for the exact claim.
  const tree = new OutTree(outDir, pinned, mode !== "paths");
  const split = (rel: string) => {
    const cut = rel.lastIndexOf("/");
    return { dir: cut < 0 ? "" : rel.slice(0, cut), name: rel.slice(cut + 1) };
  };
  try {
    // 2. Record the union first, so a build that dies half-way still owns everything it may have written.
    writeOutputManifest(tree.root, [...owned, ...next]);
    for (const o of outs) {
      const { dir, name } = split(o.rel);
      const d = tree.dir(dir, true)!;
      if (o.src !== undefined) replaceFile(d, name, readFileSync(o.src), statSync(o.src).mode & 0o777, outDir);
      else replaceFile(d, name, o.text ?? "", 0o666, outDir);
    }
    // 3. Remove what the previous build wrote and this one does not (a server half, a host module that
    // went away), then any directory that leaves empty. Only a regular file or a link itself is removed
    // (never a directory, never what a link points at). Nothing unrecorded is touched.
    for (const rel of owned) {
      if (next.has(rel)) continue;
      const { dir, name } = split(rel);
      const d = tree.dir(dir, false);
      if (d === null) continue;
      const st = lstatOrNull(d.at(name));
      if (st === null || (!st.isFile() && !st.isSymbolicLink())) continue;
      d.check(); // right before the unlink: in paths mode the window between check and operation is the residue
      try {
        unlinkSync(d.at(name));
      } catch (e: any) {
        if (e?.code !== "ENOENT") throw e; // already gone: what this step wanted
      }
      d.check();
      // prune: rmdir refuses a non-empty directory and never follows a link
      for (let sub = dir; sub !== ""; ) {
        const up = split(sub);
        const parent = tree.dir(up.dir, false);
        if (parent === null) break;
        parent.check();
        try {
          rmdirSync(parent.at(up.name));
        } catch {
          break;
        }
        tree.forget(sub);
        sub = up.dir;
      }
    }
    // 4. Before the build may report success, every directory it holds is still where it was.
    tree.checkAll();
    writeOutputManifest(tree.root, [...next]);
    tree.checkAll();
  } finally {
    tree.close();
  }
}

function report(r: CompileResult, format: "pretty" | "line", columns: ColumnUnit = "utf16") {
  for (const d of r.diagnostics) {
    console.error(formatDiagnostic(d, format, process.cwd(), r.sources, columns));
    if (format === "pretty") console.error("");
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// dev: compile, serve on localhost, recompile on save (the page reloads itself).
// ─────────────────────────────────────────────────────────────────────────────

const RELOAD_PATH = "/__scrml-boot/events";
// The page's dev hook: reload on a good build; on a failed one, show the diagnostics over the page.
const RELOAD_SNIPPET = `<script>(()=>{const es=new EventSource(${JSON.stringify(RELOAD_PATH)});es.onmessage=(e)=>{if(e.data==="reload")return location.reload();let o=document.getElementById("__scrml_boot_errors");if(!o){o=document.createElement("pre");o.id="__scrml_boot_errors";o.style.cssText="position:fixed;inset:auto 0 0 0;max-height:60vh;overflow:auto;margin:0;padding:12px 16px;background:#2b0d0d;color:#ffd7d7;font:13px/1.4 ui-monospace,monospace;white-space:pre-wrap;z-index:2147483647";document.body.appendChild(o);}o.textContent=JSON.parse(e.data);};})();</script>`;
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json" };

/**
 * SPEC §47.13 — the file a dev-server request for `pathname` may be answered with, or null (a 404).
 * The request path is decoded and normalized by `_scrml_static_request_path` (traversal, dot-paths,
 * encoded separators, NUL, backslash and `:` refused), then judged by `_scrml_static_servable`
 * against the build's client-asset manifest (`assets`, collectClientAssets over what the build wrote
 * for the browser): a database, a `.scrml` source, a server module, a source map or a dotfile is
 * never served, whatever is in the output directory. Beyond the shared policy, the resolved file's
 * REAL path must lie inside the real output directory — a symlink placed there cannot hand out a file
 * from elsewhere. Exported for the tests.
 */
export function devStaticTarget(outDir: string, assets: Set<string>, pathname: string): string | null {
  const safe = _scrml_static_request_path(pathname);
  if (safe === false) return null;
  const rel = safe === "/" ? "index.html" : safe.slice(1);
  if (!_scrml_static_servable(rel, assets)) return null;
  const p = resolve(outDir, ...rel.split("/"));
  if (!p.startsWith(outDir + sep)) return null;
  let real: string;
  let realRoot: string;
  try {
    real = realpathSync(p);
    realRoot = realpathSync(outDir);
  } catch {
    return null;
  }
  if (!real.startsWith(realRoot + sep)) return null;
  // #1676 review F1: a symlink INSIDE the output dir naming a denied file there (`inner.png -> app.db`)
  // — the RESOLVED path's class is judged too, not only the requested name's. (A hardlink cannot be
  // told apart from its target's name and is not caught: g-boot-dev-static-serve-not-allowlisted-s473.)
  if (_scrml_static_denied(relative(realRoot, real).split(sep).join("/"))) return null;
  try {
    if (!statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  return real;
}

/** The build's client-asset manifest (§47.13): what it wrote for the browser, closed over their imports. */
export function devClientAssets(r: CompileResult): Set<string> {
  return new Set(collectClientAssets(r.outDir, ["index.html", "program.client.js", "scrml-runtime.js"]));
}

/**
 * SPEC §40.2 (S478 open-Qs ruling item 48, g-boot-dev-dns-rebinding-host-allowlist-s478): "The
 * development server SHALL check `Host`. … It SHALL answer `403` to every request — on every route,
 * the WebSocket upgrade included, and before any other check — whose `Host` does not name the
 * server itself: `127.0.0.1`, `localhost` or `[::1]` (compared without regard to case) with the port
 * the development server listens on (an omitted port is 80), or a host name the developer configured
 * for the development server, with any port. A request with no `Host`, or a `Host` that is not a
 * host with an optional port, SHALL be refused." The Origin check (§40.2) cannot tell a rebound name
 * from the real one — a page on `evil.example` rebound to 127.0.0.1 is same-origin with itself.
 * `allowed` holds the configured names, lowercase (`--allow-host`). Exported for the tests.
 */
export function devHostAllowed(host: string | null, port: number, allowed: ReadonlySet<string> = new Set()): boolean {
  if (host === null) return false;
  const h = host.toLowerCase();
  let name: string;
  let p: string;
  if (h.startsWith("[")) {
    const close = h.indexOf("]");
    if (close < 0) return false;
    name = h.slice(0, close + 1);
    const rest = h.slice(close + 1);
    if (rest === "") p = "";
    else if (rest.startsWith(":")) p = rest.slice(1);
    else return false;
  } else {
    const c = h.indexOf(":");
    if (c !== h.lastIndexOf(":")) return false;
    name = c < 0 ? h : h.slice(0, c);
    p = c < 0 ? "" : h.slice(c + 1);
  }
  if (name === "" || !/^[a-z0-9.\-\[\]:_]+$/.test(name)) return false;
  if (p !== "" && !/^[0-9]{1,5}$/.test(p)) return false;
  const pn = p === "" ? 80 : Number(p);
  if (name === "127.0.0.1" || name === "localhost" || name === "[::1]") return pn === port;
  return allowed.has(name);
}

/** A name `--allow-host` may configure: a host name or address, no port, scheme, path or wildcard. */
export function devAllowHostName(v: string): string | null {
  const n = v.toLowerCase();
  if (n === "" || !/^([a-z0-9_]([a-z0-9_\-]*[a-z0-9_])?)(\.[a-z0-9_]([a-z0-9_\-]*[a-z0-9_])?)*$|^\[[0-9a-f:.]+\]$/.test(n)) return null;
  return n;
}

async function dev(file: string, opts: { outDir?: string; port: number; format: "pretty" | "line"; columns: ColumnUnit; allowHosts?: ReadonlySet<string> }) {
  const entryAbs = resolve(file);
  const log = (s: string) => console.error(s);
  // s487 (SPEC §47.14): "`scrml dev` SHALL open each database at the file §8.1.1 names, beside the
  // `.scrml` file that declares it. When `SCRML_DATA_DIR` is set in its environment, `scrml dev`
  // SHALL say it is ignoring it and SHALL remove it before any server module loads." The server
  // runtime reads SCRML_DATA_DIR (server-runtime.js sqliteDataDir), so dev removes it here.
  if (process.env.SCRML_DATA_DIR !== undefined) {
    log(`scrml-boot dev: ignoring SCRML_DATA_DIR=${process.env.SCRML_DATA_DIR} — dev opens each database beside the .scrml file that declares it (§47.14)`);
    delete process.env.SCRML_DATA_DIR;
  }
  const allowHosts: ReadonlySet<string> = opts.allowHosts ?? new Set();
  let current: CompileResult | null = null;
  let assets: Set<string> = new Set();
  let server: { fetch(req: Request, upgrader?: unknown): Promise<Response | undefined> } | null = null;
  // the §61 endpoint paths of the current build (its server manifest's `endpoints`)
  let endpointPaths: Set<string> = new Set();
  let generation = 0;
  // the runtime server with no routes and no database (the health route of a program with no server
  // module), made on first use
  let bare: { fetch(req: Request): Promise<Response | undefined> } | null = null;
  async function bareServer() {
    if (bare === null) bare = (await import(pathToFileURL(SERVER_RUNTIME).href)).server({}, []);
    return bare!;
  }
  // s488-rulings-a-fu (#2319 r1 review LOW-A): the health route before any successful compile —
  // there is no program yet, with or without a server module — is the runtime's 503
  async function healthUnavailable(req: Request): Promise<Response> {
    return (await import(pathToFileURL(SERVER_RUNTIME).href)).healthUnavailable({}, req);
  }
  const clients = new Set<ReadableStreamDefaultController>();
  const watchers = new Map<string, ReturnType<typeof watch>>();

  async function build(reason: string) {
    const t = performance.now();
    let r: CompileResult;
    try {
      // S480 (ruling item 10): `scrml-boot dev` builds DEVELOPMENT
      r = await compileFile(entryAbs, { outDir: opts.outDir, log, dev: true });
    } catch (e) {
      if (e instanceof OutDirError) log(red("scrml-boot: " + e.message));
      else log(red("scrml-boot: internal error: ") + String((e as Error)?.stack ?? e));
      return;
    }
    report(r, opts.format, opts.columns);
    rewatch(r.files);
    if (!r.ok) {
      log(red(`✗ ${reason}: compile failed — the last good build is still served`));
      const text = "scrml-boot: compile failed\n\n" + r.diagnostics.map((d) => formatDiagnostic(d, "line", process.cwd(), r.sources, opts.columns)).join("\n");
      for (const c of clients) { try { c.enqueue("data: " + JSON.stringify(text) + "\n\n"); } catch { clients.delete(c); } }
      return;
    }
    if (r.tool !== undefined) {
      log(red(`✗ ${reason}: ${shown(entryAbs)} is a \`kind="tool"\` program (SPEC §64) — it has no page to serve; run it with \`bun ${shown(join(r.outDir, r.tool))} <args…>\``));
      return;
    }
    current = r;
    assets = devClientAssets(r);
    generation++;
    server = null;
    endpointPaths = new Set();
    if (r.server) {
      const mod = await import(pathToFileURL(join(r.outDir, "program.server.js")).href + "?v=" + generation);
      // s478 review #1916 M2: an `<endpoint>` is mounted at its author-declared `path=` (§61.7),
      // outside `/_scrml/` — the dev server hands those exact paths to the program's server
      for (const e of mod.manifest?.endpoints ?? []) if (typeof e?.path === "string") endpointPaths.add(e.path);
      // a DEVELOPMENT build (compiled `dev: true` above — S474 ruling 2 as amended, "capability over
      // limitation" item 3): a failed query's driver text stays in the value the client receives. The
      // ARTIFACT carries its mode (S480 ruling item 10); a host flag decides nothing, so a deployed
      // `compile` output is production (driver text withheld) whatever serves it.
      server = mod.createServer({ root: dirname(entryAbs) });
    }
    log(`✓ ${reason}: compiled ${shown(entryAbs)} in ${Math.round(performance.now() - t)} ms → ${shown(r.outDir)}`);
    for (const c of clients) { try { c.enqueue("data: reload\n\n"); } catch { clients.delete(c); } }
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  function rewatch(files: string[]) {
    const dirs = new Set(files.map((f) => dirname(f)));
    const names = new Set(files);
    for (const [d, w] of watchers) if (!dirs.has(d)) { w.close(); watchers.delete(d); }
    for (const d of dirs) {
      if (watchers.has(d)) continue;
      // watch the DIRECTORY: editors save by rename, which a file watch loses
      watchers.set(d, watch(d, (_ev, name) => {
        if (name == null) return;
        const f = join(d, String(name));
        if (!names.has(f) && !(current?.files ?? []).includes(f)) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { timer = null; void build("changed " + shown(f)); }, 60);
      }));
    }
  }

  await build("start");

  const srv = Bun.serve({
    port: opts.port,
    hostname: "127.0.0.1",
    // s478 (s478-boot-channel): the channels' sockets — each socket carries the handlers of the
    // server that upgraded it (server-runtime.js `channelSockets`), so a rebuild does not re-route
    // a socket already open
    websocket: {
      // above every channel's §38.4.3 frame bound (the relay closes an over-bound frame with 1009);
      // a later build that raises `channel-max-frame=` past it needs a restart of `dev`
      maxPayloadLength: Math.max(262144, (server as any)?.websocket?.maxPayloadLength ?? 0),
      open(ws: any) { ws.data?.scrmlSockets?.open(ws); },
      message(ws: any, m: any) { ws.data?.scrmlSockets?.message(ws, m); },
      close(ws: any) { ws.data?.scrmlSockets?.close(ws); },
    },
    async fetch(req, bunServer) {
      // §40.2 (S478): the Host allowlist, before any other check on any route (DNS rebinding)
      if (!devHostAllowed(req.headers.get("host"), bunServer.port, allowHosts)) {
        return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "Content-Type": "application/json" } });
      }
      const url = new URL(req.url);
      if (url.pathname === RELOAD_PATH) {
        let ctl: ReadableStreamDefaultController;
        const stream = new ReadableStream({
          start(c) { ctl = c; clients.add(c); c.enqueue(": connected\n\n"); },
          cancel() { clients.delete(ctl); },
        });
        return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
      }
      if (server !== null && endpointPaths.has(url.pathname)) return server.fetch(req);
      // s478 (s478-boot-channel): a §38 channel's WebSocket upgrade route — the program's own server
      // answers it (its Origin check, SPEC §40.2: "The development server SHALL apply the same rule to
      // the upgrade it proxies, before accepting the browser's socket"), upgrading through this server
      if (url.pathname.startsWith("/_scrml_ws/")) {
        if (server === null) return new Response("this program has no channels", { status: 404 });
        return server.fetch(req, bunServer);
      }
      if (url.pathname.startsWith("/_scrml/")) {
        // s472 (boot-math-port): a stdlib host module the CLIENT imports is a static file (SPEC §21.3.1)
        // — admitted by the §47.13 policy as a client asset (a host file only the server imports is
        // not); everything else under `/_scrml/` is a server-function route
        const host = current === null ? null : devStaticTarget(current.outDir, assets, url.pathname);
        if (host !== null) {
          return new Response(readFileSync(host), { headers: { "Content-Type": MIME[".js"] ?? "text/javascript", "Cache-Control": "no-store" } });
        }
        if (server === null) {
          // s488-rulings-a r1 (PA ruling on the #2319 review LOW-3): SPEC §47.14 "Health route." —
          // "Every emitted server SHALL answer `GET /_scrml/health`" — and the dev server stands in
          // for the program's server when the program has none: it answers the route as a server
          // with no routes and no database does (the runtime's own `server`, one implementation)
          // s488-rulings-a-fu (#2319 r1 review LOW-A): only once a compile has succeeded and built
          // no server module (`current !== null`, and `server === null` because `!current.server`).
          // Before any successful compile — the first build failed, or built a `kind="tool"`
          // program, whatever server module the program would have — it answers 503 (§47.14).
          // Before: 200 `{ status: "ok" }` with nothing served.
          if (url.pathname === "/_scrml/health") {
            if (current === null || current.server) return healthUnavailable(req);
            return (await bareServer()).fetch(req);
          }
          return new Response("this program has no server functions", { status: 404 });
        }
        return server.fetch(req);
      }
      if (current === null) return new Response("scrml-boot: no successful compile yet — see the terminal", { status: 503 });
      const p = devStaticTarget(current.outDir, assets, url.pathname);
      if (p === null) return new Response("not found", { status: 404 });
      let body: string | Uint8Array = readFileSync(p);
      if (p === realpathSync(join(current.outDir, "index.html"))) body = String(readFileSync(p, "utf8")).replace("</head>", RELOAD_SNIPPET + "</head>");
      return new Response(body, { headers: { "Content-Type": MIME[extname(p)] ?? "application/octet-stream", "Cache-Control": "no-store" } });
    },
  });
  log(`scrml-boot dev: http://127.0.0.1:${srv.port}/  (watching ${shown(entryAbs)}; Ctrl-C to stop)`);
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI
// ─────────────────────────────────────────────────────────────────────────────

const USAGE = `scrml-boot — compile scrml with the BOOTSTRAP compiler (compiler/self-host-v2/, the ruled language)

Usage:
  scrml-boot compile <file.scrml> [options]   Compile a PRODUCTION build; write index.html + program.client.js + runtime
  scrml-boot dev <file.scrml> [options]       Compile a DEVELOPMENT build, serve on 127.0.0.1, recompile + reload on save

Options:
  --output-dir, -o <dir>   Output directory (default: dist/<name>/ next to the file; a DEVELOPMENT build —
                           \`dev\`, \`compile --dev\` — dist/<name>.dev/, never the production folder). scrml-boot records
                           what it writes there (.scrml-boot-manifest.json), later overwrites or deletes
                           only those files, and refuses a directory holding an unrecorded file it would write
  --format <pretty|line>   Diagnostic format (default pretty; line = file:line:col: error [CODE]: msg)
  --columns <utf16|bytes>  The col unit (default utf16, as JS/LSP count; bytes = UTF-8, for vim's %c)
  --dev                    compile: a DEVELOPMENT build (what \`dev\` serves) — database driver text then
                           reaches the client; never deploy one. Without it \`compile\` builds production
  --rebuild                Rebuild the cached bootstrap bundle even if its inputs did not change
  --port <n>               dev: HTTP port (default 3000)
  --allow-host <name>      dev: also answer requests whose Host is <name> (repeatable). Otherwise only
                           127.0.0.1 / localhost / [::1] on the dev port are served; any other Host
                           gets 403 (SPEC §40.2 — DNS-rebinding protection)
  --verbose, -v            Timings (bundle load, compile)

Environment:
  SCRML_BOOT_CACHE_DIR     The bootstrap bundle cache directory (default \$XDG_CACHE_HOME/scrml/boot-bundle,
                           else ~/.cache/scrml/boot-bundle). Its entries are EXECUTED: keep it per-user;
                           one not owned by you, or group/world-writable, is not used
  SCRML_BUNDLE_CACHE=0     Do not use the bundle cache at all: build the bootstrap every run (~55 s),
                           read and write nothing
  SCRML_BOOT_STACK_MB=<n>  The stack the compile runs with, MiB (default 1024, at most 2048; capped by
                           \`ulimit -H -s\`). scrml-boot relaunches itself once with it, so deep programs
                           do not overflow the default stack. 0 = do not relaunch (the default stack;
                           use it to debug). Not on Windows, nor under bun --inspect /
                           BUN_INSPECT; under a finite \`ulimit -v\` only when that is at least
                           max(16 GiB, 8 × the size + 8 GiB)

Exit status: 0 compiled · 1 compile errors · 2 usage or internal error.`;

async function main(argv: string[]): Promise<number> {
  const cmd = argv[0];
  if (cmd === undefined || cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(USAGE);
    return cmd === undefined ? 2 : 0;
  }
  if (cmd !== "compile" && cmd !== "dev") {
    console.error(`scrml-boot: unknown command '${cmd}'\n\n${USAGE}`);
    return 2;
  }
  let file: string | undefined;
  let outDir: string | undefined;
  let format: "pretty" | "line" = "pretty";
  let columns: ColumnUnit = "utf16";
  let port = 3000;
  let rebuild = false;
  let verbose = false;
  let devBuild = false;
  const allowHosts = new Set<string>();
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    try {
      if (a === "--output-dir" || a === "-o") outDir = val();
      else if (a.startsWith("--output-dir=")) outDir = a.slice("--output-dir=".length);
      else if (a === "--format") format = val() as any;
      else if (a.startsWith("--format=")) format = a.slice("--format=".length) as any;
      else if (a === "--columns") columns = val() as any;
      else if (a.startsWith("--columns=")) columns = a.slice("--columns=".length) as any;
      else if (a === "--port") port = Number(val());
      else if (a.startsWith("--port=")) port = Number(a.slice("--port=".length));
      else if (a === "--allow-host" || a.startsWith("--allow-host=")) {
        const raw = a === "--allow-host" ? val() : a.slice("--allow-host=".length);
        const n = devAllowHostName(raw);
        if (n === null) throw new Error(`--allow-host takes a host name (no port, scheme, path or wildcard): '${raw}'`);
        allowHosts.add(n);
      }
      else if (a === "--rebuild") rebuild = true;
      else if (a === "--dev") devBuild = true;
      else if (a === "--verbose" || a === "-v") verbose = true;
      else if (a.startsWith("-")) throw new Error(`unknown option ${a}`);
      else if (file === undefined) file = a;
      else throw new Error(`one input file only (got '${file}' and '${a}')`);
    } catch (e) {
      console.error(`scrml-boot: ${(e as Error).message}`);
      return 2;
    }
  }
  if (format !== "pretty" && format !== "line") { console.error(`scrml-boot: --format is pretty or line`); return 2; }
  if (columns !== "utf16" && columns !== "bytes") { console.error(`scrml-boot: --columns is utf16 or bytes`); return 2; }
  if (file === undefined) { console.error(`scrml-boot ${cmd}: no input file\n\n${USAGE}`); return 2; }
  if (!existsSync(file) || !statSync(file).isFile()) { console.error(`scrml-boot: no such file: ${file}`); return 2; }
  if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error(`scrml-boot: bad --port`); return 2; }

  if (cmd === "dev") {
    await dev(file, { outDir, port, format, columns, allowHosts });
    return -1; // keep running
  }
  const t0 = performance.now();
  let r: CompileResult;
  try {
    r = await compileFile(file, { outDir, rebuild, log: (s) => console.error(s), dev: devBuild });
  } catch (e) {
    if (!(e instanceof OutDirError)) throw e;
    console.error(red("scrml-boot: " + e.message));
    return 2;
  }
  report(r, format, columns);
  const errors = r.diagnostics.filter((d) => d.severity === "error").length;
  const warnings = r.diagnostics.length - errors;
  if (verbose) {
    console.error(dim(`bundle ${loadedBoot?.cached ? "cached" : "built"} ${Math.round(r.ms.boot)} ms (key ${loadedBoot?.key.slice(0, 12)}) · compile ${Math.round(r.ms.compile)} ms · total ${Math.round(performance.now() - t0)} ms`));
  }
  if (!r.ok) {
    console.error(red(`✗ ${errors} error${errors === 1 ? "" : "s"}${warnings ? `, ${warnings} warning${warnings === 1 ? "" : "s"}` : ""} — nothing written`));
    return 1;
  }
  const outRel = shown(r.outDir);
  console.log(`✓ compiled ${shown(resolve(file))} → ${outRel}/ (${r.written.join(", ")})${warnings ? ` · ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}${devBuild ? " · DEVELOPMENT build" : ""}`);
  if (devBuild && r.server) console.error(red("scrml-boot: --dev — a DEVELOPMENT build: database driver text reaches the client (§19.8.4); do not deploy it"));
  return 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// The stack (s484-boot-stack).
// ─────────────────────────────────────────────────────────────────────────────
//
// The bootstrap's passes recurse — once per nesting level of an expression, once per declaration on a
// chain of nested uses, once per member of a marked render ring — and JavaScriptCore stops a recursion at
// its per-thread stack budget with "RangeError: Maximum call stack size exceeded" (an internal error,
// exit 2). On the default budget that is ~600 declarations on a marked ring and ~2,000 on a chain of
// nested uses (the analyze-unfold LOW-2 limit, docs/known-gaps.md), and < 20,000 nested parentheses.
// The limit is the budget, not the algorithm, so scrml-boot runs the compile with a bigger one.
//
// JSC's budget on the main thread is the smaller of two things, and both must move: the thread's real
// stack, which the kernel sizes from RLIMIT_STACK when the process is EXECUTED (raising the limit inside
// a running process does not grow its main stack), and JSC's `maxPerThreadStackUsage` option, which it
// reads from BUN_JSC_maxPerThreadStackUsage at startup. Measured on bun 1.4.3 (frames of a one-argument
// recursion): default 54,694; the env alone 90,019 (the 8 MB stack caps it); `ulimit -s` alone 54,927
// (the option caps it); both at 64 MiB 677,258. JSC clamps the option to the real stack, so an option
// bigger than the stack still ends in a RangeError, never a segfault. A Worker cannot help: bun gives
// workers a fixed stack (43,326 frames) and ignores `resourceLimits.stackSizeMb`. And `ulimit -s
// unlimited` does not help either — JSC then falls back to a small budget (89,847) — so the size is finite.
//
// So, when run as a command, scrml-boot RELAUNCHES ITSELF once: `/bin/sh -c 'ulimit -S -s <KiB>; exec bun
// scrml-boot.ts <args>'` with BUN_JSC_maxPerThreadStackUsage set, the shell lowering the size to the
// hard limit where that is smaller (e.g. a macOS default; not measured there). Only the SOFT limit moves, so
// the child's hard limit stays what it was (s484 r1 F5). The child does the work, with the same stdio, cwd
// and arguments; the parent forwards SIGINT / SIGTERM / SIGHUP / SIGQUIT / SIGUSR1 / SIGUSR2 to it and
// exits with its status. A child killed by a terminating signal is re-raised on the parent; one killed by a
// core-dumping signal (QUIT, ILL, TRAP, ABRT, BUS, FPE, SEGV, SYS, XCPU, XFSZ) is not — the parent exits
// 128+n, so a crash leaves one core dump, the child's, and no crash report blames the launcher (s484 r2 R5).
// The child knows its role from a hidden first argument, `--scrml-boot-stack-child=<the parent's pid>`,
// which it strips; it does not relaunch again. The marker is reserved: a leading one is always stripped, and
// one whose value is not a positive decimal integer is ignored (the process is a launcher; s484 r3 N4). `=1` IS
// accepted: PID 1 is a real launcher in a container (scrml-boot run as the container's init), so the child takes
// its role, and the parent-death watchdog is not started for it (adoptChildRole: a PID-1 launcher is never gone
// while the child runs; #2190 r3 review NIT-1). A hand-written `--scrml-boot-stack-child=1` therefore makes a
// process a child with no watchdog: it does not relaunch, and it drops the relaunch's variables (dropRelaunchEnv). Cost:
// one more bun start per command (the r2 review: a one-line program 281 ms against 252 ms with
// SCRML_BOOT_STACK_MB=0, medians of 9, so ~29 ms), and under `dev` a second bun process (~32 MB RSS) for the
// session's life.
//
// THE PARENT'S DEATH (s484 r1 F2, r2 R1). A parent killed by a signal it cannot forward (SIGKILL, an OOM
// kill, a signal with no handler) would leave the child running under another parent — `dev` still holding
// the port, a deep compile still burning minutes and GBs. So the child exits at once (129) if its parent is
// already not the launcher when it starts, and otherwise runs a WATCHDOG in a Worker: every 250 ms it
// compares `process.ppid` with the launcher's pid and, once they differ, SIGKILLs its own process. A Worker,
// because a compile is synchronous JS — a main-thread timer would not run until the compile returned (r1's
// did not). Measured: the parent SIGKILLed 4 s into a ~15 s compile (a 1400-member ring), the child gone
// 104 ms later; the worker costs ~10 ms of start (its RSS is within the noise of a child's 150–175 MB: the
// r2 review, n=3), is unref'd (it never keeps the process alive), and is started only in a relaunched child. Not a pipe: stdin is the user's, and bun's spawn has no
// extra-fd pipe to watch for EOF. Residual: a signal sent to the CHILD alone is the child's business (the
// parent reports it, as above).
//
// THE CHILD'S ENVIRONMENT (s484 r1 F6, r2 R2). The role is on argv, not in the environment, because bun's
// `Bun.spawn` / `Bun.spawnSync` called WITHOUT an explicit `env` pass the environment the process STARTED
// with: deleting a variable from `process.env` does not stop it reaching such a spawn (bun 1.4.3;
// `node:child_process`, and `env: process.env`, do see the deletes). An env marker therefore leaked into
// every process the dev child's user code spawned — and r1's made a nested scrml-boot exit 129 at once.
// argv is not inherited, and a child-role argument whose pid is not the process's parent means that parent
// has died (exit 129, above). What still leaks to a default-env `Bun.spawn` from the child: the JSC option
// BUN_JSC_maxPerThreadStackUsage (with SCRML_BOOT_STACK_OWNS_JSC=1) — the child deletes both from
// `process.env` (a user's own JSC setting, with no OWNS flag, is kept), which covers `node:child_process`
// and explicit-env spawns, the bundle-cache build among them, but not a default-env Bun.spawn. A nested
// scrml-boot that inherits them treats the option as a scrml-boot's (OWNS=1) and sets its own; any other
// bun program gets a JSC budget of up to the relaunch size, which its stack (below) can honour. The raised
// soft RLIMIT_STACK is NOT reset either (bun cannot set a limit): every process the child spawns, by any
// API, inherits it, and a native multithreaded program gets glibc's default thread stack of that size
// (virtual, committed as touched). Under `dev` the user's server code runs IN the child, on the big stack.
//
// UNDER AN ADDRESS-SPACE LIMIT (s484 r2 R3, r3 N2). With a finite RLIMIT_AS (`ulimit -v`: HPC, shared hosts,
// sandboxed CI) too small for the raised stack, the stack's growth hits that limit before JSC's budget, and a
// runaway recursion is a SIGSEGV (exit 139 and a core dump) instead of the RangeError (exit 2). Measured, a
// runaway one-line recursion on the raised stack with the JSC option (bun 1.4.3): a 1 GiB stack segfaults
// under 4 GiB of AS and throws the RangeError under 6, 8, 12 and 16; a 2 GiB stack segfaults under 8 and
// throws under 12, 16 and 24 (the r2 review: RangeError at 12–64 GiB with both sizes). So under a finite
// `ulimit -v` the shell raises the stack only when the limit is at least max(16 GiB, 8 × the size + 8 GiB) —
// 16 GiB for the default 1 GiB, 24 GiB for 2 GiB: ~2–3× the smallest limit measured safe, with 8 GiB left
// over for the compile's heap (deep4000 peaks at 4.2 GB). Below that it does not raise the stack and drops
// the JSC option it set: the compile runs on the default budget, as without the relaunch (a deep program then
// ends in the exit-2 RangeError) — unless the inherited soft stack is already large (`ulimit -s` raised from
// outside, or a scrml-boot spawned from a relaunched child, which inherits the raised soft limit): then a
// runaway is a SIGSEGV, as it would be without scrml-boot. The stack is never lowered: that would override a
// deliberate setting. INTERIM: the threshold is a measured margin, not a derivation of what bun reserves; the
// capable form sizes the stack to fit the limit. `vm.overcommit_memory=2` (strict accounting) should fail the
// same way, as stack pages are charged when committed; it is not detected (not measured: it needs root).
// SCRML_BOOT_STACK_MB=0 is the way out there.
//
// SIGINT TWICE (s484 r1 F8). A Ctrl-C reaches the child twice: once from the terminal (the child is in the
// foreground process group) and once forwarded. The child has no SIGINT handler, so the first one ends it;
// a handler added there later must expect the second.
//
// Not relaunched (the default budget applies, as before): on Windows (no RLIMIT_STACK; the main thread's
// stack is fixed by the executable) or where /bin/sh is missing; with SCRML_BOOT_STACK_MB=0; when
// scrml-boot is imported (compileFile / loadBoot from a test or another script); under a debugger — bun
// run with `--inspect*`, or with BUN_INSPECT set (bun's editor integration; the child could not bind the
// parent's inspector port, and breakpoints in the parent would never hit; s484 r1 F3, r2 R4). To debug a
// deep compile, set SCRML_BOOT_STACK_MB=0 and raise the stack from outside (below).
// SCRML_BOOT_STACK_MB=<n> sets the size (default 1024 MiB, clamped to
// [8, 2048]: at 4096 MiB the option is 2^32 and bun 1.4.3 fails at startup with "Maximum call stack size
// exceeded"; 2048 is the largest power of two that starts, and is pinned by a test). A runaway recursion
// now runs up to that size before it throws; the stack's pages are only committed as they are touched,
// so a normal compile pays nothing for it.
//
// THE TEST HARNESS is not covered: `bun test` evaluates the bundle in its own process
// (compiler/self-host-v2/slice-m1/harness.js evaluateChunks, slice-m*/compile.js) on the default budget,
// and no test file needs more. A test that does should spawn scrml-boot (as scrml-boot-stack-s484.test.js
// does), or the whole run can be given the stack from outside:
//   sh -c 'ulimit -S -s 1048576; BUN_JSC_maxPerThreadStackUsage=1073741824 exec bun test <files>'
// Relaunching inside the harness would change every in-process test's process model; it is not done.
// lsp-boot (lsp-boot/server.ts) is not covered either: a long-lived stdio server, it runs on the default budget.

/** The default stack, MiB, scrml-boot relaunches with (SCRML_BOOT_STACK_MB overrides; 0 = do not relaunch). */
export const BOOT_STACK_MB = 1024;

/** The largest SCRML_BOOT_STACK_MB honoured (4096 MiB = a 2^32 JSC option, which bun 1.4.3 cannot start with). */
export const BOOT_STACK_MAX_MB = 2048;

/** The hidden first argument that makes a scrml-boot the relaunched child: `--scrml-boot-stack-child=<parent pid>`. */
export const STACK_CHILD_ARG = "--scrml-boot-stack-child=";

/** The signals the parent forwards to the relaunched child. */
const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT", "SIGUSR1", "SIGUSR2"] as NodeJS.Signals[];

/** Signals whose default action dumps core: a child killed by one is reported as 128+n, not re-raised (s484 r2 R5). */
const CORE_SIGNALS = new Set(["SIGQUIT", "SIGILL", "SIGTRAP", "SIGABRT", "SIGBUS", "SIGFPE", "SIGSEGV", "SIGSYS", "SIGXCPU", "SIGXFSZ"]);

/** The stack size (MiB) a relaunch would use, or null when this process should not relaunch. */
export function bootStackMb(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
  execArgv: readonly string[] = process.execArgv,
): number | null {
  if (platform === "win32") return null;
  // under a debugger: bun --inspect*, or BUN_INSPECT (bun's editor integration; s484 r2 R4)
  if (execArgv.some((a) => a.startsWith("--inspect")) || env.BUN_INSPECT) return null;
  const raw = env.SCRML_BOOT_STACK_MB;
  let mb = BOOT_STACK_MB;
  if (raw !== undefined && raw.trim() !== "") {
    const n = Number(raw);
    if (!Number.isFinite(n)) return BOOT_STACK_MB;
    if (n <= 0) return null;
    mb = Math.min(BOOT_STACK_MAX_MB, Math.max(8, Math.floor(n)));
  }
  return mb;
}

/**
 * The launcher's pid when `args` (the command line after the script) is a relaunched child's, else null.
 * The marker's value must be a positive decimal integer (a pid): anything else (`=junk`, `=`, `=-5`, `=1e3`,
 * `=0x10`, `=007`) is not a child's (s484 r3 N4) — the caller strips the leading marker either way. `=1` is a
 * pid like any other (a container's PID 1 launcher; adoptChildRole then starts no watchdog — #2190 r3 NIT-1).
 */
export function stackChildParent(args: readonly string[]): number | null {
  const a = args[0];
  if (a === undefined || !a.startsWith(STACK_CHILD_ARG)) return null;
  const v = a.slice(STACK_CHILD_ARG.length);
  if (!/^[1-9][0-9]*$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

// $1 = the size in KiB; the rest is the command. The hard limit caps the size, and only the soft limit is
// set, so the hard one is inherited unchanged. Under a finite address-space limit (`ulimit -v`, KiB) the
// stack is raised only when that limit is at least max(16 GiB, 8 × the size + 8 GiB); below it the stack is
// not raised and the JSC option the parent set is dropped (s484 r2 R3, r3 N2): the stack's growth would hit
// RLIMIT_AS before JSC's budget, a SIGSEGV instead of a RangeError (see "UNDER AN ADDRESS-SPACE LIMIT"). A
// limit that is not a number counts as below. A failed `ulimit -S -s` leaves the inherited stack (the child
// then runs as an unlaunched scrml-boot would).
const STACK_SH =
  'w=$1; shift; h=$(ulimit -H -s 2>/dev/null); case $h in ""|unlimited) ;; *) [ "$h" -lt "$w" ] 2>/dev/null && w=$h ;; esac; ' +
  'v=$(ulimit -v 2>/dev/null); t=$((8 * w + 8388608)); [ "$t" -lt 16777216 ] && t=16777216; ' +
  'case $v in ""|unlimited) r=1 ;; *) r=0; [ "$v" -ge "$t" ] 2>/dev/null && r=1 ;; esac; ' +
  'if [ "$r" = 1 ]; then ulimit -S -s "$w" 2>/dev/null; elif [ "$SCRML_BOOT_STACK_OWNS_JSC" = 1 ]; then unset BUN_JSC_maxPerThreadStackUsage; fi; exec "$@"';

/** Run this command again in a child with a bigger stack; resolves to its exit status, or null (not relaunched). */
async function relaunchWithStack(argv: string[]): Promise<number | null> {
  const mb = bootStackMb();
  if (mb === null || !existsSync("/bin/sh")) return null;
  const env: Record<string, string | undefined> = { ...process.env };
  // a user's own JSC setting wins (and the child keeps it); one a scrml-boot set — ours, or one leaked to us
  // from a relaunched child through Bun.spawn's start-time environment — is replaced, and the child deletes it
  if (!env.BUN_JSC_maxPerThreadStackUsage || env.SCRML_BOOT_STACK_OWNS_JSC === "1") {
    env.BUN_JSC_maxPerThreadStackUsage = String(mb * 1024 * 1024);
    env.SCRML_BOOT_STACK_OWNS_JSC = "1";
  }
  const child = Bun.spawn(
    ["/bin/sh", "-c", STACK_SH, "scrml-boot", String(mb * 1024), process.execPath, ...process.execArgv, fileURLToPath(import.meta.url), STACK_CHILD_ARG + process.pid, ...argv],
    { stdio: ["inherit", "inherit", "inherit"], env },
  );
  const forward = (sig: NodeJS.Signals) => () => { try { child.kill(sig); } catch { /* already gone */ } };
  const handlers = FORWARDED_SIGNALS.map((sig) => [sig, forward(sig)] as const);
  for (const [sig, h] of handlers) process.on(sig, h);
  const code = await child.exited;
  for (const [sig, h] of handlers) process.off(sig, h);
  if (child.signalCode) {
    // a terminating signal is re-raised, so whoever waits on us sees the same death; a core-dumping one is
    // not (the child's crash already dumped; a second dump would blame the launcher, s484 r2 R5)
    if (!CORE_SIGNALS.has(child.signalCode)) {
      try { process.kill(process.pid, child.signalCode as NodeJS.Signals); } catch { /* fall through */ }
    }
    return 128 + ((osConstants.signals as Record<string, number>)[child.signalCode] ?? 1);
  }
  return code;
}

/** Drop the relaunch's own variables from `env`: the marker of an owned JSC option, and that option. */
export function dropRelaunchEnv(env: Record<string, string | undefined> = process.env): void {
  if (env.SCRML_BOOT_STACK_OWNS_JSC === "1") delete env.BUN_JSC_maxPerThreadStackUsage;
  delete env.SCRML_BOOT_STACK_OWNS_JSC;
}

// The watchdog (see "THE PARENT'S DEATH"): a Worker, so it runs while the main thread is busy in a compile.
const WATCHDOG_SRC = (parent: number) => `const parent = ${parent};
setInterval(() => {
  if (process.ppid === parent) return;
  try { console.error("scrml-boot: the launching process is gone; exiting"); } catch {}
  process.kill(process.pid, "SIGKILL");
}, 250);`;

/**
 * In the relaunched child: drop the relaunch's environment, and end this process once the launcher (pid
 * `parent`) is gone — at once if it already is, else from a watchdog Worker (see "THE PARENT'S DEATH").
 */
function adoptChildRole(parent: number): void {
  dropRelaunchEnv();
  if (parent <= 1) return; // a launcher that is PID 1 (a container) is never gone while we run
  if (process.ppid !== parent) {
    try { process.stderr.write("scrml-boot: the launching process is gone; exiting\n"); } catch { /* no stderr */ }
    process.exit(129);
  }
  try {
    const w = new Worker(URL.createObjectURL(new Blob([WATCHDOG_SRC(parent)], { type: "application/javascript" })));
    w.unref();
  } catch { /* no Worker: the child runs unwatched, as before r1 */ }
}

if (import.meta.main) {
  // `bun run boot:compile <file>` runs from the repo root; a relative <file> (and every path we
  // print) means the directory the user typed it in: npm passes it as INIT_CWD, bun (1.4) as
  // npm_config_local_prefix.
  const lifecycle = process.env.npm_lifecycle_event ?? "";
  const typedIn = process.env.INIT_CWD || process.env.npm_config_local_prefix;
  if (lifecycle.startsWith("boot") && typedIn && existsSync(typedIn)) process.chdir(typedIn);
  // s484-boot-stack: the compile runs in a child with a bigger stack (see "The stack" above)
  const args = process.argv.slice(2);
  const parent = stackChildParent(args);
  // the hidden marker is reserved: a leading one is always stripped; a malformed one is ignored (s484 r3 N4)
  if (args[0]?.startsWith(STACK_CHILD_ARG)) args.shift();
  if (parent === null) {
    const relaunched = await relaunchWithStack(args);
    if (relaunched !== null) process.exit(relaunched);
  } else {
    adoptChildRole(parent);
  }
  try {
    const code = await main(args);
    if (code >= 0) process.exit(code);
  } catch (e) {
    console.error("scrml-boot: internal error: " + String((e as Error)?.stack ?? e));
    process.exit(2);
  }
}
