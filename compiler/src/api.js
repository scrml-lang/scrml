/**
 * @module api
 * scrml compiler — programmatic API.
 *
 * Exports the full BS→TAB→CE→BPP→PA→RI→TS→MC→DG→CG pipeline as a reusable
 * function so that CLI commands, test suites, watch loops, and language
 * servers can all drive compilation without spawning a subprocess.
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, lstatSync, existsSync, copyFileSync, realpathSync } from "fs";
import { resolve, extname, dirname, basename, join, relative, isAbsolute, posix as pathPosix } from "path";
import { fileURLToPath } from "url";
import { splitBlocks } from "./block-splitter.js";
import { buildAST } from "./ast-builder.js";
import { isSomeDeprecationDiagnostics } from "./is-some-deprecation.ts";
import { runPRECG } from "./precg.ts";
import { createStageSeams, StageSeamError } from "./pipeline-seam.ts";
import { runCE } from "./component-expander.ts";
import { assignMdHeadingIds } from "./md-lower.ts";
import { runPostCEInvariant } from "./validators/post-ce-invariant.ts";
import { runAttributeInterpolation, runExecutableSinkCheck } from "./validators/attribute-interpolation.ts";
import { ATTR_BASE_HREF_CODE, ATTR_INTERP_EXECUTABLE_CODE, ATTR_QUOTED_HANDLER_CODE, ATTR_STATIC_EXECUTABLE_CODE, ATTR_STYLESHEET_HREF_CODE } from "./attr-injection-sink.ts";
import { runAttributeAllowlist } from "./validators/attribute-allowlist.ts";

import { runPA } from "./protect-analyzer.ts";
import { SecretRedactor } from "./diagnostic-secrets.ts";
import { runRI, buildFunctionIndex, isServerOnlyScrmlModuleSource, programRoleBuildFacts } from "./route-inference.ts";
import { analyzeMonotonicity } from "./monotonicity-analyzer.ts";
import { resolveIdempotencyStore, extractDbDriverFromValue } from "./idempotency-store-resolver.ts";
import { runTS, buildTypeRegistry, BUILTIN_TYPES } from "./type-system.ts";
import { runMetaChecker } from "./meta-checker.ts";
import { runDG } from "./dependency-graph.ts";
import { isLibraryShape, classifyFileShape } from "./library-shape.js";
import { findTopLevelProgram, programRoleOptionsOf, stampImpliedProgramAncestors } from "./program-role.ts";
import { runBatchPlanner, serializeBatchPlan } from "./batch-planner.ts";
import { runReachabilitySolver, serializeReachabilityRecord } from "./reachability-solver.ts";
import { buildEngineGraphJson } from "./engine-graph.ts";
import { buildBlockAnalysis } from "./block-analysis.ts";
import { buildTokenSet, serializeTokenSet } from "./token-set.ts";
import { runAuthGraph } from "./auth-graph.ts";
import { serializeChunksManifest } from "./codegen/route-splitter.ts";
import { buildMcpDescriptors } from "./codegen/mcp-descriptors.ts";
import { runCG } from "./code-generator.js";
import { generateValueOnlyServerJs, distRelativeLocalSpecifier } from "./codegen/emit-server.ts";
import { workerBundleFilename, workerBundleSuffix } from "./codegen/emit-worker.ts";
import { relocateHostGlobalImport, HOST_GLOBAL_MODULE_PATH, HOST_GLOBAL_MODULE_TEXT } from "./codegen/host-global-alias.ts";
import { validateEmittedArtifacts } from "./codegen/validate-emit.ts";
import { withCompilationPlaceholderToken, scrubPlaceholderToken, currentPlaceholderToken } from "./placeholder-nonce.ts";
// §14.8.10 (S455) — the one authoritative E-TENANT-SCHEMA-HAZARD stage (post-expansion),
// and the compilation's ONE tenant set it shares with the floor in CG.
import { fileTenantSchemaHazards } from "./tenant-schema-hazards.ts";
import { programBodyUndeclaredTenantTables, liveUndeclaredTenantTables, compilationHasDatabase } from "./tenant-undeclared.ts";
import { programBodyMultipleStatements } from "./sql-one-statement.ts";
import { compilationTenantSet, buildTenantContext } from "./codegen/tenant-egress.ts";
import { fileTenantSubstrateReads } from "./tenant-substrate-read.ts";
import { appDeclaresDbAuthoritative } from "./codegen/db-authoritative.ts";
import { buildProtectContext } from "./codegen/protect-egress.ts";
import { detectSqlInConciseArrowBody } from "./codegen/detect-sql-in-arrow.ts";
import { fnv1aHash } from "./codegen/fnv1a-hash.ts";
import { checkCssConflicts } from "./codegen/css-conflict-check.ts";
import { generateCss } from "./codegen/emit-css.ts";
import { stripPagesPrefix } from "./codegen/utils.ts";
import { collectClientAssets, relFromRoot, CLIENT_ASSET_MANIFEST, _scrml_static_denied } from "./static-serve-policy.js";
import { runMetaEval } from "./meta-eval.ts";
import { resolveModules, resolveModulePath, resolveModulePathNative, validateStdlibImports, listStdlibModules, isStdlibFilePath, eraseStdlibTypeOnlyImports, inheritStdlibReExports, resolveExportedBinding } from "./module-resolver.js";
import { PathKeyedMap, PathKeyedSet } from "./path-canonical.js";
import { runNRBatch } from "./name-resolver.ts";
import { runTCBatch } from "./tag-canonicalizer.ts";
import { runSYMBatch, rejectImportedDerivedEngineWrites } from "./symbol-table.ts";
import { resolveImportedEngines, enginesAfterExpansion } from "./imported-engines.ts";
import { setRawBodyWalkFloor } from "./engine-body-reader.ts";
import { setBPPOverrides, getBPPOverrides } from "./codegen/compat/parser-workarounds.js";
import { clearProjectRootCache, resolveProjectRoot } from "./codegen/chunk-namespace.ts";
import { resetMarkupValueExprIdCounter } from "../native-parser/translate-expr.js";
import { lintGhostPatterns } from "./lint-ghost-patterns.js";
import { runIMatchPromotable } from "./lint-i-match-promotable.js";
import { runIFnPromotable } from "./lint-i-fn-promotable.js";
import { runWEachPromotable } from "./lint-w-each-promotable.js";
import { runWEachKey } from "./lint-w-each-key.js";
import { runWMapIterationOrder } from "./lint-w-map-iteration-order.js";
import { runWInterpInRawContent } from "./lint-w-interp-in-raw-content.js";
import { runEStateBlockStatementForm } from "./lint-e-state-block-statement-form.js";
import { runWInputStateMarkupNonreactive } from "./lint-w-input-state-markup-nonreactive.js";
import { findUnsupportedTailwindShapes, findUnrecognizedClasses } from "./tailwind-classes.js";
import { runGauntletPhase1Checks } from "./gauntlet-phase1-checks.js";
import { readHostImportCapabilities, validateHostImports } from "./host-import.js";
import { parse as acornParse } from "acorn";
import { runGauntletPhase3EqChecks } from "./gauntlet-phase3-eq-checks.js";
import { runTryCatchLint } from "./validators/lint-try-catch.ts";
import { runAsyncAwaitReject } from "./validators/lint-async-user-source.ts";
import { runDeferChecks } from "./validators/lint-defer.ts";
import { runTransactionChecks } from "./validators/lint-transaction.ts";
import { runRedeclareChecks } from "./validators/lint-redeclare.ts";
import { runReservedPrefixCheck } from "./validators/reserved-prefix.ts";
import { checkEndpointProgramRules, endpointEntryFiles, importedFilePaths } from "./endpoint-program-rules.ts";
import { takeProtectRegistry, analyzeCompileProtectFlow } from "./codegen/protect-flow.ts";
import { forbiddenJsDiagnosticsForDefault } from "./native-walker/forbidden-js-native.ts";
import { shipText, shipStripFallbackWarning } from "./codegen/ship-strip.ts";

// ---------------------------------------------------------------------------
// Stdlib runtime directory
// ---------------------------------------------------------------------------
//
// Hand-written ES module shims for stdlib modules live at
// compiler/runtime/stdlib/<name>.js. They are copied verbatim into
// <outputDir>/_scrml/<name>.js by bundleStdlibForRun() so emitted JS can
// `import { ... } from "./_scrml/<name>.js"` (rewritten from "scrml:<name>").
//
// This is the runtime-resolution bridge the compiler had been missing —
// see scrml-support/archive/changes/oq-2-dev-server-bootstrap/diagnosis.md.
//
// Why hand-written shims (vs. compiling stdlib/<name>/*.scrml on the fly):
// stdlib/.scrml sources contain `server {}` blocks the standard pipeline does
// not lower at TS time today (tracked separately under M16 as the deeper
// stdlib bring-up). The shims are the smallest viable runtime artefact and
// can be replaced by truly-compiled output once that gap is closed.
const __apiFile = fileURLToPath(import.meta.url);
const STDLIB_RUNTIME_DIR = resolve(dirname(__apiFile), "..", "runtime", "stdlib");

// ---------------------------------------------------------------------------
// Import-specifier separator normalization (GitHub #18)
// ---------------------------------------------------------------------------

/**
 * Normalize an OS filesystem path fragment into an ES-module import SPECIFIER.
 *
 * A `path.relative()` result uses the HOST separator — `\` on Windows, `/` on
 * POSIX. But an import specifier is a URL, not a filesystem path: it is ALWAYS
 * `/`-separated on every OS. Embedding a `\` produces an invalid string escape
 * in the emitted `import ... from "<specifier>"` — e.g. `"./_scrml\process.js"`
 * collapses `\p` and resolves to `"./_scrmlprocess.js"` ("module not found"),
 * and `"..\sheets.js"` collapses to `"..sheets.js"`. So every relative()
 * result that lands in an emitted import specifier MUST pass through here first.
 *
 * OS-independent by construction: `\` is never a legal specifier separator, so
 * rewriting it to `/` is a no-op on POSIX (where relative() already yields `/`)
 * and the fix on Windows. Filesystem paths handed to fs/mkdir/writeFile are
 * deliberately NOT routed through here — those correctly use the OS separator.
 *
 * @param {string} p — a relative filesystem path fragment
 * @returns {string} — the same path with `\` separators rewritten to `/`
 */
export function toPosixSpecifier(p) {
  return typeof p === "string" ? p.replaceAll("\\", "/") : p;
}

/**
 * Order-canonical comparator for the resolved input-file SET.
 *
 * The compare KEY must be separator-canonical, NOT the native path. `resolve(f)`
 * yields `\` on Windows and `/` on POSIX; `\`=0x5C sorts AFTER digits while
 * `/`=0x2F sorts BEFORE them, so a nested-subdir entry and a prefix-colliding
 * sibling (`sub/a.scrml` vs `sub2.scrml`) flip relative order across OS. Because
 * route/logic/fetch-stub ids mint in `inputFiles` traversal order, that flip
 * makes a Windows-built client and a Linux-built server disagree about a fetch
 * URL — the very §58 "two machines" divergence the input-order canonicalisation
 * exists to remove (`g-api-cross-os-sort-key-native-separator`, S349-peter).
 * Fold `\`↔`/` for the COMPARISON only (the same fold `PathKeyedSet` uses for
 * dedup); callers keep the NATIVE values for the `filePath` contract.
 *
 * @param {string} a — a resolved (native-separator) absolute path
 * @param {string} b — a resolved (native-separator) absolute path
 * @returns {-1|0|1}
 */
export function compareInputPathsCanonical(a, b) {
  const ka = toPosixSpecifier(a), kb = toPosixSpecifier(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Directory scanner
// ---------------------------------------------------------------------------

/**
 * Recursively scan a directory for .scrml files.
 * Used when the compiler is given a directory instead of individual files.
 * Directory structure maps to URL paths per the file-based routing convention.
 *
 * @param {string} dirPath — directory to scan
 * @returns {string[]} — array of absolute .scrml file paths, sorted
 */
// Directory names that never hold routable `.scrml` source — package deps and
// build output. Descending into them on a `scrml dev <dir>` causes a
// compile-storm; when a dependency is `bun link`ed, an unbounded walk through a
// symlinked sibling repo. Dot-dirs (`.git`, `.claude`, …) are skipped wholesale
// (see the dot-prefix guard in walk()).
const SCAN_SKIP_DIRS = new Set(["node_modules", "dist"]);

export function scanDirectory(dirPath) {
  const results = [];
  const absDir = resolve(dirPath);

  function walk(dir) {
    let entries;
    try {
      // SORTED (S345): readdirSync returns FILESYSTEM order, a property of the machine
      // (and, in CI, of the runner image) rather than of the project. Sort it so this
      // walk contributes a stable per-directory order. NOTE (S347-peter correction): this
      // sort is defense-in-depth, NOT the determinism guarantee the original comment
      // claimed — `scanDirectory` already ends in a terminal `results.sort()`, so
      // `scrml compile <dir>` was order-stable before this. The environment-dependence
      // that actually reached emitted route URLs was `compileScrml`'s dependence on the
      // ORDER of `inputFiles` (explicit-file / API / dev.js modes bypass this walk
      // entirely); that is canonicalised at the compile entry (`resolvedInputFiles.sort()`).
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      // Skip dot-entries (.git, .claude, dotfiles) and known non-source dirs.
      if (entry.startsWith(".") || SCAN_SKIP_DIRS.has(entry)) continue;
      const fullPath = join(dir, entry);
      let stat;
      try {
        // lstatSync (NOT statSync): a symlinked directory is seen as a symlink,
        // not a directory, so we never follow it into a `bun link`ed dependency
        // tree (the scandir-storm bug, reported by scrml-site S154).
        stat = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile() && entry.endsWith(".scrml")) {
        results.push(fullPath);
      }
    }
  }

  walk(absDir);
  return results.sort();
}

// ---------------------------------------------------------------------------
// Output path resolution (F-COMPILE-001 — Option A: preserve source tree)
// ---------------------------------------------------------------------------

/**
 * Compute the longest common directory prefix of a set of input file paths.
 * Used by the output write loop to preserve source-tree structure in dist/.
 *
 * Behavior:
 *   0 files  → returns null
 *   1 file   → returns dirname(file)
 *   N files  → returns the longest directory path that is a prefix of every
 *              file's absolute path, segment-aligned (not character-aligned)
 *
 * Examples:
 *   ["/a/b/c.scrml"]                                → "/a/b"
 *   ["/a/b/c.scrml", "/a/b/d.scrml"]                → "/a/b"
 *   ["/a/b/c.scrml", "/a/b/sub/d.scrml"]            → "/a/b"
 *   ["/a/b/x/c.scrml", "/a/b/y/d.scrml"]            → "/a/b"
 *   ["/p/x.scrml", "/q/y.scrml"]                    → "/"
 *
 * Segment-aligned matching: "/a/b" is the prefix of "/a/b/c" but NOT of "/a/bc"
 * (a character-wise prefix would falsely match "/a/bc").
 *
 * @param {string[]} inputFiles
 * @returns {string|null}
 */
export function computeOutputBaseDir(inputFiles) {
  if (!Array.isArray(inputFiles) || inputFiles.length === 0) return null;
  if (inputFiles.length === 1) return dirname(resolve(inputFiles[0]));

  const dirSegments = inputFiles.map(f => dirname(resolve(f)).split(/[\\/]/));
  const minLen = Math.min(...dirSegments.map(s => s.length));
  let common = 0;
  for (; common < minLen; common++) {
    const seg = dirSegments[0][common];
    if (!dirSegments.every(s => s[common] === seg)) break;
  }

  // Re-join. If the first segment is empty (POSIX absolute "/a/b" splits to
  // ["", "a", "b"]) and we kept index 0, the join yields "/a/b" naturally.
  return dirSegments[0].slice(0, common).join("/") || "/";
}

/**
 * Recursively find files under a directory whose names end with the given suffix.
 * Used by build.js / dev.js to discover *.server.js files in the output tree
 * after Option A preserved-source-tree output. (Pre-fix dist/ was always flat,
 * but a nested input tree now produces a nested dist/ tree.)
 *
 * Returns absolute paths AND relative paths so callers can construct correct
 * import specifiers (which are relative to the dist root).
 *
 * @param {string} dirPath — absolute directory path
 * @param {string} suffix — filename suffix to match (e.g. ".server.js")
 * @returns {Array<{ absPath: string, relPath: string }>} — entries sorted by relPath
 */
export function findOutputFiles(dirPath, suffix) {
  const results = [];
  const absRoot = resolve(dirPath);

  function walk(dir) {
    let entries;
    try {
      // SORTED (S345): readdirSync returns FILESYSTEM order, a property of the machine
      // (and, in CI, of the runner image) rather than of the project. Feeding that order
      // into the compile made emitted output environment-dependent — witnessed when a
      // runner-image rebuild changed the emitted HTML of a multi-file app. Sorting makes
      // `scrml compile <dir>` deterministic across machines.
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      let stat;
      try {
        stat = statSync(fullPath);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (entry.endsWith(suffix)) {
        results.push({
          absPath: fullPath,
          // relPath is consumed by build.js/dev.js as an import SPECIFIER
          // (generateServerEntry: `import ... from "./${filename}"`), so it
          // must be `/`-separated on every OS (GitHub #18). absPath stays raw
          // for fs use.
          relPath: toPosixSpecifier(relative(absRoot, fullPath)),
        });
      }
    }
  }

  walk(absRoot);
  return results.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

// ---------------------------------------------------------------------------
// Legacy CSS conversion
// ---------------------------------------------------------------------------

/**
 * Pre-process source to convert `<style>...</style>` blocks to `#{...}`.
 * Used when convertLegacyCss option is set.
 *
 * @param {string} source
 * @returns {string}
 */
function convertLegacyCssSource(source) {
  return source.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, content) => {
    return `#{${content}}`;
  });
}

// ---------------------------------------------------------------------------
// Stdlib bundling (OQ-2 — runtime resolution of `scrml:*` imports)
// ---------------------------------------------------------------------------

/**
 * Walk a TAB result's import declarations and gather the unique set of
 * `scrml:NAME` specifiers it references (anywhere — top-level or scoped).
 *
 * The set is the input to bundleStdlibForRun() and to rewriteStdlibImports().
 *
 * @param {object[]} tabResults — TAB stage outputs
 * @returns {Set<string>} — bare module names (e.g., "auth", "crypto", "store")
 */
export function collectStdlibSpecifiers(tabResults) {
  const names = new Set();
  for (const tab of tabResults || []) {
    const imports = tab?.ast?.imports || tab?.imports || [];
    for (const imp of imports) {
      const src = imp?.source;
      if (typeof src === "string" && src.startsWith("scrml:")) {
        const name = src.slice("scrml:".length);
        if (name) names.add(name);
      }
    }
  }
  return names;
}

// `scrml:compiler` family — KNOWN-DEFERRED per S121 Wave 7 Unit E survey
// (docs/changes/bug-8-followup/scrml-compiler-shim-survey-s121-2026-05-22.md
// Option (d)). The umbrella shim + its 13 per-stage siblings ship a deferred
// thunk that throws at call time with W-STDLIB-COMPILER-DEFERRED attribution.
// ANY `scrml:compiler` or `scrml:compiler/*` import fires this warning at
// compile time, regardless of whether the thunk shim is on disk, so adopters
// see the deferral BEFORE deploy instead of at runtime via a thrown Error.
function isCompilerFamily(name) {
  return name === "compiler" || name.startsWith("compiler/");
}

function stdlibCompilerDeferredWarning(name) {
  return {
    code: "W-STDLIB-COMPILER-DEFERRED",
    message:
      `W-STDLIB-COMPILER-DEFERRED: scrml:${name} is currently deferred — `
      + `the bundled shim is a thunk that throws at call time with attribution. `
      + `The scrml:compiler family requires either an installable compiler package `
      + `or a compile-time path-rewriter for the bundled shim; neither is in scope yet. `
      + `For now, invoke the compiler via the CLI (\`scrml compile\`) or import directly `
      + `from compiler/src/api.js. See `
      + `docs/changes/bug-8-followup/scrml-compiler-shim-survey-s121-2026-05-22.md `
      + `+ SPEC §34 (W-STDLIB-COMPILER-DEFERRED) + §41.17.`,
    severity: "warning",
    stage: "STDLIB-BUNDLE",
    filePath: "",
    line: 1,
    column: 1,
  };
}

function stdlibShimMissingWarning(name) {
  return {
    code: "W-STDLIB-SHIM-MISSING",
    message:
      `W-STDLIB-SHIM-MISSING: scrml:${name} has no runtime shim — imports will fail at runtime. `
      + `Add compiler/runtime/stdlib/${name}.js.`,
    severity: "warning",
    stage: "STDLIB-BUNDLE",
    filePath: "",
    line: 1,
    column: 1,
  };
}

/**
 * Copy the runtime shim for each referenced `scrml:NAME` specifier into
 * `<outputDir>/_scrml/<name>.js` so emitted JS can `import` it via a relative
 * path.
 *
 * For each name, also bundle any sub-module files that live in a directory
 * matching `name` (e.g., `scrml:oauth` umbrella file is bundled alongside
 * `_scrml/oauth/pkce.js`, `_scrml/oauth/google.js`, etc.) so the umbrella's
 * `import "./oauth/pkce.js"` lines resolve at runtime.
 *
 * If a referenced name has no shim file at all, the bundler emits a
 * `W-STDLIB-SHIM-MISSING` warning via the `diagnostics` array (when
 * supplied) and continues — the emitted JS retains the literal `scrml:NAME`
 * which will fail loudly at runtime. The warning lets adopters see the gap
 * at compile time and lets stdlib maintainers catch missing shims after a
 * new stdlib module lands.
 *
 * The `scrml:compiler` family (umbrella + `compiler/<stage>` siblings) is
 * special-cased per S121 Wave 7 Unit E (survey memo Option (d), formalized as
 * KNOWN-DEFERRED). For any `scrml:compiler` or `scrml:compiler/*` name, the
 * bundler emits `W-STDLIB-COMPILER-DEFERRED` (NOT `W-STDLIB-SHIM-MISSING`),
 * whether the thunk shim is on disk or not — the deferral is a property of
 * the surface, not a stdlib-author gap.
 *
 * @param {Set<string>} names — bare stdlib names (from collectStdlibSpecifiers)
 * @param {string} outputDir — absolute path of the user's output directory
 * @param {(msg: string) => void} [log]
 * @param {object[]} [diagnostics] — optional diagnostics sink; pushed
 *   `W-STDLIB-SHIM-MISSING` entries for each non-compiler name without a shim
 *   AND `W-STDLIB-COMPILER-DEFERRED` entries for each `scrml:compiler*` name
 *   referenced. Each entry matches the `allErrors`-array shape elsewhere in
 *   api.js.
 * @returns {Set<string>} — the subset of names that were actually bundled
 */
export function bundleStdlibForRun(names, outputDir, log, diagnostics) {
  const bundled = new Set();
  if (!names || names.size === 0 || !outputDir) return bundled;
  const stdlibOut = join(outputDir, "_scrml");
  let made = false;
  function ensureOut() {
    if (!made) {
      mkdirSync(stdlibOut, { recursive: true });
      made = true;
    }
  }
  function copyTree(srcDir, dstDir) {
    mkdirSync(dstDir, { recursive: true });
    for (const entry of readdirSync(srcDir).sort()) {
      const s = join(srcDir, entry);
      const d = join(dstDir, entry);
      const stat = statSync(s);
      if (stat.isDirectory()) {
        copyTree(s, d);
      } else if (stat.isFile()) {
        copyFileSync(s, d);
      }
    }
  }

  // Crawl a just-copied shim's top-level relative-FILE imports and copy each
  // sibling shim file into `_scrml/` (recursively). Only same-directory and
  // subdir relative `.js` imports are followed; bare/absolute specifiers and
  // bun:/node: are left to the runtime resolver. Idempotent via `copiedFiles`.
  const copiedFiles = new Set();
  function copyTransitiveShimSiblings(shimSrcPath, shimName) {
    if (copiedFiles.has(shimSrcPath)) return;
    copiedFiles.add(shimSrcPath);
    let shimText;
    try {
      shimText = readFileSync(shimSrcPath, "utf8");
    } catch {
      return;
    }
    const srcDir = dirname(shimSrcPath);
    // Match top-level `import ... from "./x.js"` / `export ... from "../y.js"`.
    const RELATIVE_IMPORT_RE = /(?:^|\n)\s*(?:import|export)[\s\S]*?from\s+["'](\.[^"']+\.js)["']/g;
    let m;
    while ((m = RELATIVE_IMPORT_RE.exec(shimText)) !== null) {
      const rel = m[1];
      const depSrc = join(srcDir, rel);
      if (!existsSync(depSrc) || copiedFiles.has(depSrc)) continue;
      // Destination mirrors the dependency's path relative to STDLIB_RUNTIME_DIR
      // so a `./math.js` next to `time.js` lands at `_scrml/math.js`, and a
      // nested `./oauth/pkce.js` lands at `_scrml/oauth/pkce.js`.
      const relToRoot = relative(STDLIB_RUNTIME_DIR, depSrc);
      const depDst = join(stdlibOut, relToRoot);
      mkdirSync(dirname(depDst), { recursive: true });
      copyFileSync(depSrc, depDst);
      if (log) log(`  [STDLIB] Bundled transitive ${shimName} dep -> _scrml/${relToRoot}`);
      // Recurse so a dep's own deps are copied too.
      copyTransitiveShimSiblings(depSrc, shimName);
    }
  }

  // `scrml:compiler` family — see `isCompilerFamily` above.
  function emitCompilerDeferred(name) {
    if (Array.isArray(diagnostics)) diagnostics.push(stdlibCompilerDeferredWarning(name));
  }

  for (const name of names) {
    const isCompiler = isCompilerFamily(name);
    const src = join(STDLIB_RUNTIME_DIR, `${name}.js`);
    if (!existsSync(src)) {
      // No shim available. For the `scrml:compiler*` family, emit the
      // DEFERRED-flavored warning (not SHIM-MISSING) — the absence is by
      // design, not a stdlib-author gap. For every other name, emit the
      // canonical W-STDLIB-SHIM-MISSING so the gap is visible at compile time
      // (the emitted JS still carries the literal `scrml:NAME` import, which
      // fails loudly at runtime per `rewriteStdlibImports`'s
      // loud-failure-preserved contract).
      if (isCompiler) {
        emitCompilerDeferred(name);
      } else if (Array.isArray(diagnostics)) {
        diagnostics.push(stdlibShimMissingWarning(name));
      }
      continue;
    }
    ensureOut();
    // If `name` has a `/` (sub-path like `oauth/google`), make sure the
    // intermediate dirs exist under `_scrml/` so copyFileSync doesn't ENOENT.
    if (name.includes("/")) {
      mkdirSync(join(stdlibOut, dirname(name)), { recursive: true });
    }
    const dst = join(stdlibOut, `${name}.js`);
    copyFileSync(src, dst);
    bundled.add(name);
    if (log) log(`  [STDLIB] Bundled scrml:${name} -> _scrml/${name}.js`);

    // If a sibling directory matching `name` exists (e.g. `oauth/` next to
    // `oauth.js`), copy its tree alongside so the umbrella shim's internal
    // imports (`import "./oauth/pkce.js"`) resolve at runtime.
    const subDir = join(STDLIB_RUNTIME_DIR, name);
    if (existsSync(subDir) && statSync(subDir).isDirectory()) {
      const dstSub = join(stdlibOut, name);
      copyTree(subDir, dstSub);
      if (log) log(`  [STDLIB] Bundled scrml:${name}/* -> _scrml/${name}/`);
    }

    // Transitive sibling-FILE imports (S176 — stdlib-ouroboros de-leak).
    // A shim may `import { x } from "./other.js"` a SIBLING shim file (not a
    // subdir): scrml:time -> ./math.js, scrml:oauth -> ./http.js + ./crypto.js.
    // Without copying those siblings, an adopter importing only the umbrella
    // shim (e.g. just `scrml:time`) gets a runtime "Cannot find module" because
    // the dependency was never copied into `_scrml/`. Crawl the just-copied
    // shim's top-level relative-file imports and copy each one (recursively),
    // so cross-shim runtime composition resolves regardless of co-import.
    // This also closes the pre-existing scrml:oauth latent gap (oauth.js
    // imports ./http.js + ./crypto.js, never copied when oauth is imported
    // alone). Subdir imports (`./oauth/pkce.js`) are already covered above.
    copyTransitiveShimSiblings(src, name);

    // For the `scrml:compiler*` family, also fire the DEFERRED warning even
    // when the thunk shim IS on disk — the deferral is a property of the
    // surface, not the shim's presence. Per the survey memo §4-5, every
    // `scrml:compiler*` import is a compile-time signal that the adopter is
    // reaching for a surface whose runtime is deliberately stubbed.
    if (isCompiler) {
      emitCompilerDeferred(name);
    }
  }
  return bundled;
}

/**
 * The names `bundleStdlibForRun` WOULD bundle — every referenced name whose
 * shim file exists — computed without touching the filesystem beyond an
 * existence check. compileScrml decides the stdlib-import rewrites (and runs the
 * emitted-JS parse gate over them) from this set BEFORE anything is written, so
 * a compile that fails the gate leaves no `_scrml/` shims behind (SPEC §2.2.1).
 * `bundleStdlibForRun` returns the same set once it has copied the shims.
 * When `diagnostics` is supplied, pushes the same W-STDLIB-SHIM-MISSING /
 * W-STDLIB-COMPILER-DEFERRED warnings `bundleStdlibForRun` would.
 *
 * @param {Set<string>} names
 * @param {object[]} [diagnostics]
 * @returns {Set<string>}
 */
export function planStdlibBundle(names, diagnostics, refusedModules = null) {
  const planned = new Set();
  if (!names) return planned;
  for (const name of names) {
    const shimExists = existsSync(join(STDLIB_RUNTIME_DIR, `${name}.js`));
    if (shimExists) planned.add(name);
    if (!Array.isArray(diagnostics)) continue;
    // The same warnings, in the same order, `bundleStdlibForRun` pushes.
    if (isCompilerFamily(name)) diagnostics.push(stdlibCompilerDeferredWarning(name));
    else if (!shimExists && !(refusedModules && refusedModules.has(name))) diagnostics.push(stdlibShimMissingWarning(name));
  }
  return planned;
}

/**
 * The diagnostic-stream partition (S93): W-/I- prefixes and warning/info
 * severities are non-fatal (`result.warnings`); everything else is an Error
 * (`result.errors`) and fails the compile. ONE predicate, read by the final
 * result split AND the §2.2.1 pre-write commit decision, so "this compile
 * reported an error" and "this compile wrote nothing" cannot disagree.
 * Exported for `scrml fix` (commands/fix-verify-shared.js), whose does-it-compile check must use
 * this predicate, not a second classification.
 */
export function isNonFatalDiagnostic(e) {
  return e.code?.startsWith("W-") ||
    e.code?.startsWith("I-") ||
    e.severity === "warning" ||
    e.severity === "info";
}

// ---------------------------------------------------------------------------
// Import path rewriting (GITI-009 + OQ-2)
// ---------------------------------------------------------------------------

/**
 * Rewrite relative .js import paths in generated JS output so they resolve
 * from the output directory instead of the source file directory.
 *
 * When a .scrml file at `ui/repros/foo.scrml` imports `./helper.js`, the
 * import resolves to `ui/repros/helper.js` in source. But the compiled
 * output at `dist/ui/foo.server.js` needs the import to resolve from
 * `dist/ui/` — so the path must be rewritten to `../../ui/repros/helper.js`.
 *
 * Only rewrites relative imports (starting with ./ or ../) that end with .js,
 * EXCLUDING .server.js and .client.js (those are scrml-emitted output-tree
 * artefacts — siblings of the importing file in the dist tree, NOT source-tree
 * files; their relative paths in the output tree mirror the source tree per
 * F-COMPILE-001 Option A, so no relocation is needed).
 *
 * Non-relative imports (scrml:, vendor:, bare names) are left untouched —
 * those are handled by rewriteStdlibImports().
 *
 * @param {string} jsCode — generated JS source code
 * @param {string} sourceFilePath — absolute path of the source .scrml file
 * @param {string} outputDir — absolute path of the output directory
 * @param {Set<string>|null} [emittedScrmlSources] — the `.scrml` sources this build compiled
 * @param {string|null} [outputBaseDir] — the dist write root, for dist-space re-basing
 * @param {Set<string>|null} [distSpaceTargets] — absolute paths of artifacts the
 *   COMPILER itself writes into dist (e.g. the shared runtime). A specifier that
 *   already resolves to one of them from `outputDir` is dist-space by construction
 *   and is left alone. Client output needs this: under `--module-format=esm` its
 *   header imports `./scrml-runtime.<hash>.js`, a `.js` relative specifier the
 *   emitter computed in DIST space, which re-basing as if it were source-relative
 *   would break.
 * @param {((absImportPath: string, importerFile: string) => string|null)|null} [relocate]
 *   — CLIENT JS only (S440 item 16): maps a source-space helper target to the
 *   absolute path of its COPY inside dist (`createClientHelperRelocator`), so the
 *   specifier is re-based to a file the browser can fetch. Called with the target
 *   THIS function resolved — there is one resolver, not two. Null (or a null
 *   return) keeps the on-disk re-base to the source file.
 * @returns {string} — JS code with rewritten import paths
 */
export function rewriteRelativeImportPaths(jsCode, sourceFilePath, outputDir, emittedScrmlSources = null, outputBaseDir = null, distSpaceTargets = null, relocate = null) {
  if (!jsCode || !sourceFilePath || !outputDir) return jsCode;
  const sourceDir = dirname(resolve(sourceFilePath));
  const outDir = resolve(outputDir);
  // If source dir and output dir are the same, no rewriting needed
  if (sourceDir === outDir) return jsCode;

  // `.ts` / `.mts` / `.mjs` as well as `.js`: a §21.3.1 `import:host` names a
  // TypeScript or JavaScript host module and is emitted as this same static
  // import, so its specifier needs the same source->output re-base.
  const REBASED_EXT_RE = /\.(?:js|mjs|ts|mts)$/;

  /**
   * The re-based specifier for one relative import, or null to leave it.
   * @param {string} relPath — the specifier as emitted (source-relative)
   */
  const rebase = (relPath) => {
    if (!(relPath.startsWith("./") || relPath.startsWith("../"))) return null;
    if (!REBASED_EXT_RE.test(relPath)) return null;
    // F-COMPILE-002: skip .server.js / .client.js — these are scrml output
    // artefacts whose specifier is ALREADY expressed in dist coordinates by
    // the emitter, so relocating it here would double-apply the transform.
    // (D-4, S296: the older justification here — "they live in the dist tree
    // at the same relative position as their .scrml source" — is FALSE. The
    // dist tree strips a leading `pages/` segment per SPEC §47.9.5, so a
    // `pages/` file does NOT sit at its source-relative position. The skip is
    // still correct, but only because `emit-server.ts`
    // `distRelativeServerSpecifier` now emits a dist-space specifier and the
    // client half computes its URLs in dist space too.)
    if (relPath.endsWith(".server.js") || relPath.endsWith(".client.js")) {
      return null;
    }
    // A compiler-written dist artifact (the shared runtime) — already dist-space.
    if (distSpaceTargets && distSpaceTargets.has(resolve(outDir, relPath))) {
      return null;
    }
    // Resolve the import path from the source file's directory
    const absImportPath = resolve(sourceDir, relPath);
    // A scrml-emitted library module (`<base>.js`) — the §64 standalone-tool /
    // library-to-library import case (`import { fn } from "./lib.js"`). Detect
    // it in SOURCE space: the `.js` corresponds to a `.scrml` source THIS build
    // actually compiled (`emittedScrmlSources`) — NOT a filesystem basename
    // coincidence (a genuinely vendored `./util.js` next to an unrelated,
    // uncompiled `./util.scrml` still relocates via the generic branch below).
    //
    // g-tool-artifact-import-specifier-dangles (S317): the OLD code returned
    // the source-space specifier VERBATIM here on the false premise that a
    // `<base>.js` sits at its source-relative position in dist. That is the
    // SAME assumption S296 already debunked for `.server.js`: the dist tree
    // strips a leading `pages/` segment (SPEC §47.9.5), so a `pages/mytool.scrml`
    // tool lands at `dist/mytool.js` and its source-space `../models/lib.js`
    // overshoots dist by one segment → green compile, `Cannot find module` at
    // runtime. Fix: re-base to DIST space via the SAME `distRelativeLocalSpecifier`
    // S296 gave the server half (here with the `.js` extension). On a project
    // with no `pages/` segment the two spaces coincide → byte-identical emit.
    // Falls back to the verbatim skip when no `outputBaseDir` is threaded
    // (legacy single-file callers with no dist tree to re-base against).
    if (
      relPath.endsWith(".js") &&
      emittedScrmlSources &&
      emittedScrmlSources.has(absImportPath.replace(/\.js$/, ".scrml"))
    ) {
      if (outputBaseDir) {
        return distRelativeLocalSpecifier(
          relPath.replace(/\.js$/, ".scrml"), sourceFilePath, outputBaseDir, ".js",
        );
      }
      return null;
    }
    // Compute the relative path from the directory the file is WRITTEN to.
    // Callers pass the emitted file's OWN dist directory (not the output
    // root): a nested `<out>/sub/x.js` previously got a specifier computed
    // from `<out>/`, one level short, and failed at runtime. This becomes an
    // emitted import specifier, so posix-normalize it (GitHub #18) — a raw
    // Windows `relative()` result would embed `\` and break the import.
    // Client JS: point at the dist COPY when the relocator takes the target.
    const relocated = relocate ? relocate(absImportPath, sourceFilePath) : null;
    let newRelPath = toPosixSpecifier(relative(outDir, relocated ?? absImportPath));
    // Ensure it starts with ./ or ../
    if (!newRelPath.startsWith('.')) newRelPath = './' + newRelPath;
    return newRelPath;
  };

  // Structural path: parse the emitted module and rewrite exactly the
  // `source` string of each top-level `import` declaration — any number per
  // line, any clause shape (named / default / namespace / side-effect), and
  // never a look-alike inside a string, template or comment.
  const sources = staticImportSources(jsCode);
  if (sources !== null) {
    let out = jsCode;
    for (let k = sources.length - 1; k >= 0; k--) {
      const src = sources[k];
      const next = rebase(src.value);
      if (next === null || next === src.value) continue;
      const quote = out[src.start];
      out = out.slice(0, src.start) + quote + next + quote + out.slice(src.end);
    }
    return out;
  }

  // Fallback (the text is not a parseable module — e.g. a fragment): the
  // line-anchored form. Trailing blanks are tolerated (the library emitter
  // pads a rewritten `import:host` line).
  return jsCode.replace(
    /^(import\s+(?:\{[^}]*\}|[^\s]+)\s+from\s+)(["'])(\.\.?\/[^"']+\.(?:js|mjs|ts|mts))\2(;?)[ \t]*$/gm,
    (match, prefix, quote, relPath, semi) => {
      const next = rebase(relPath);
      return next === null ? match : `${prefix}${quote}${next}${quote}${semi}`;
    }
  );
}

/**
 * The `source` literal of every top-level static `import` declaration in an
 * emitted ES module, as `{ value, start, end }` (start/end include the
 * quotes), in source order. Null when the text does not parse as a module.
 * @param {string} jsCode
 */
function staticImportSources(jsCode) {
  let program;
  try {
    program = acornParse(jsCode, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true });
  } catch {
    return null;
  }
  const out = [];
  // ⚠ ImportDeclaration ONLY: an `export … from` (ExportNamedDeclaration /
  // ExportAllDeclaration with a `source`) and a dynamic `import()` are never
  // collected, so their specifiers pass through un-rebased — and a re-export
  // of a `.scrml` module keeps its `.scrml` specifier in emitted JS. Open as
  // g-export-from-and-dynamic-import-keep-scrml-specifiers-in-emitted-js
  // (docs/known-gaps.md); collecting the node here is only half of that fix.
  for (const node of program.body) {
    if (node && node.type === "ImportDeclaration" && node.source && typeof node.source.value === "string") {
      out.push({ value: node.source.value, start: node.source.start, end: node.source.end });
    }
  }
  return out;
}

/**
 * The dist subdirectory that holds copies of the author's plain-JS helper
 * modules that client JS imports (SPEC §21.3). Separate from `_scrml/` (the
 * stdlib shims), so a project-root-level `math.js` can never land on a shim.
 */
export const CLIENT_HELPER_DIR = "_scrml_local";

/** Helper extensions a browser can load as an ES module, so are copied. */
const CLIENT_HELPER_EXT_RE = /\.(?:js|mjs)$/;

/**
 * Relative-module specifiers of a helper module (static import, `export … from`,
 * and literal dynamic `import()`), or null when it does not parse as a module.
 * @param {string} code
 */
function helperModuleSpecifiers(code) {
  let program;
  try {
    program = acornParse(code, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true });
  } catch {
    return null;
  }
  const out = [];
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    if ((node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration")
      && node.source && typeof node.source.value === "string") {
      out.push(node.source.value);
    } else if (node.type === "ImportExpression" && node.source && node.source.type === "Literal"
      && typeof node.source.value === "string") {
      out.push(node.source.value);
    }
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === "string") visit(c); }
      else if (v && typeof v.type === "string") visit(v);
    }
  };
  visit(program);
  return out;
}

/**
 * S440 item 16 (bryan) — the browser half of the client-JS relative-import
 * re-base: a plain `.js` helper that a page imports client-side is LEGAL
 * (SPEC §21.3), so the build copies it into dist and re-bases the specifier to
 * the copy. Re-basing alone (#1113) pointed the specifier back into the SOURCE
 * tree, which a browser served from the output dir cannot reach.
 *
 * Layout: `<outputDir>/_scrml_local/<path relative to the project root>`. The
 * mirror keeps every helper-to-helper relative specifier valid, so copies are
 * byte-for-byte; a helper imported by N pages is one file.
 *
 * Fail-closed: a target outside the project root (symlinks resolved), a target
 * whose dist path falls in a §47.13 denied class (it could never be served, and
 * may be confidential — `*.server.*`, a database, a dot-path), and a missing
 * target are compile errors; nothing is copied for them. Only `.js` / `.mjs`
 * are copied — a `.ts` `import:host` target keeps the on-disk re-base.
 *
 * The relocator is called by `rewriteRelativeImportPaths` with the target THAT
 * function resolved, so there is one resolution algorithm, and is memoized, so
 * the gate phase and the write phase see identical answers.
 *
 * @param {string} outputDir — absolute dist root
 * @param {string} projectRoot — absolute project root (the copy boundary)
 */
export function createClientHelperRelocator(outputDir, projectRoot) {
  const copies = new Map(); // abs dest -> real abs source
  const errors = [];
  const memo = new Map(); // abs target -> abs dest | null
  let realRoot;
  // `.native` on BOTH sides: Bun's JS `realpathSync` does not expand Windows 8.3
  // short names, so `secret~1.js` (short name of `secret.server.js`) would be
  // judged — and copied — under its short name, slipping the §47.13 denied class.
  try { realRoot = realpathSync.native(projectRoot); } catch { realRoot = resolve(projectRoot); }
  const fail = (code, file, message) => {
    errors.push({ stage: "CG", code, message, file, severity: "error" });
  };

  /** Validate + plan one target; returns the abs dest or null (error recorded). */
  const plan = (absTarget, importerFile, viaHelper) => {
    if (memo.has(absTarget)) return memo.get(absTarget);
    memo.set(absTarget, null);
    const shown = toPosixSpecifier(absTarget);
    const via = viaHelper ? ` (imported by the client helper \`${toPosixSpecifier(viaHelper)}\`)` : "";
    let real;
    try {
      real = realpathSync.native(absTarget);
      if (!statSync(real).isFile()) throw new Error("not a file");
    } catch {
      fail("E-IMPORT-006", importerFile,
        `E-IMPORT-006: \`${shown}\`${via} is imported by client code but does not exist on disk, ` +
        `so it cannot be copied into the build output for the browser to load.`);
      return null;
    }
    const rel = relative(realRoot, real);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
      fail("E-IMPORT-011", importerFile,
        `E-IMPORT-011: \`${shown}\`${via} is imported by client code but resolves outside the project root ` +
        `\`${toPosixSpecifier(realRoot)}\`. The compiler copies client-reachable helper modules into the build ` +
        `output so the browser can load them, and will not copy files from outside the project. ` +
        `Move the helper inside the project (or add a scrml.toml at the directory that should be the project root).`);
      return null;
    }
    const distRel = `${CLIENT_HELPER_DIR}/${toPosixSpecifier(rel)}`;
    if (_scrml_static_denied(distRel)) {
      fail("E-IMPORT-011", importerFile,
        `E-IMPORT-011: \`${shown}\`${via} is imported by client code, but its path is in a class the server never ` +
        `serves (SPEC §47.13: \`*.server.*\`, databases, dot-paths, \`.scrml\`, \`.map\`). It is not copied into the ` +
        `build output: a browser could never load it, and such files may be server-only. Rename or move the helper.`);
      return null;
    }
    const dest = join(resolve(outputDir), CLIENT_HELPER_DIR, rel);
    memo.set(absTarget, dest);
    copies.set(dest, real);
    // Transitive: the copy's own relative imports must exist beside it too.
    let code = null;
    try { code = readFileSync(real, "utf8"); } catch { /* unreadable — the stat above passed; leave */ }
    const specs = code === null ? null : helperModuleSpecifiers(code);
    if (specs) {
      for (const spec of specs) {
        if (!(spec.startsWith("./") || spec.startsWith("../"))) continue;
        if (!CLIENT_HELPER_EXT_RE.test(spec)) continue;
        plan(resolve(dirname(real), spec), importerFile, real);
      }
    }
    return dest;
  };

  return {
    copies,
    errors,
    /** The `relocate` hook for `rewriteRelativeImportPaths`. */
    relocate(absImportPath, importerFile) {
      if (!CLIENT_HELPER_EXT_RE.test(absImportPath)) return null;
      return plan(absImportPath, importerFile, null);
    },
    /** Copy every planned helper into dist. Returns the number copied. */
    writeCopies() {
      for (const [dest, src] of copies) {
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(src, dest);
      }
      return copies.size;
    },
  };
}

/**
 * The import specifier, from an artifact written into `writeDir`, of the compiler's
 * same-origin host-global alias module `<outputDir>/_scrml/_global.js`
 * (codegen/host-global-alias.ts `HOST_GLOBAL_MODULE_PATH`).
 *
 * @param {string} writeDir
 * @param {string} outputDir
 * @returns {string}
 */
function hostGlobalModuleSpecifier(writeDir, outputDir) {
  let rel = toPosixSpecifier(relative(resolve(writeDir), join(resolve(outputDir), HOST_GLOBAL_MODULE_PATH)));
  if (!rel.startsWith(".")) rel = "./" + rel;
  return rel;
}

/**
 * Rewrite `import { ... } from "scrml:NAME"` to a relative path under
 * `<outputDir>/_scrml/NAME.js` for every NAME in the bundled-stdlib set.
 *
 * This pairs with bundleStdlibForRun() so the rewritten path always
 * points at a real on-disk artefact. NAMES not in the bundled set are
 * left as-is (they will fail loudly at runtime — see bundleStdlibForRun
 * comment for rationale).
 *
 * @param {string} jsCode — generated JS source code
 * @param {string} bundleDir — absolute path of the directory the file will
 *   be written into (e.g., outputDir for top-level files)
 * @param {string} outputDir — absolute path of the user's output directory
 *   (where the _scrml/ subdir lives)
 * @param {Set<string>} bundled — names actually bundled into _scrml/
 * @returns {string}
 */
export function rewriteStdlibImports(jsCode, bundleDir, outputDir, bundled) {
  if (!jsCode || !bundleDir || !outputDir || !bundled || bundled.size === 0) return jsCode;
  const writeDir = resolve(bundleDir);
  const outDir = resolve(outputDir);
  const stdlibAbs = join(outDir, "_scrml");
  return jsCode.replace(
    // GITI-018: tolerate leading indentation (only the FIRST library-mode
    // import is de-indented to column 0; subsequent imports retain source
    // indentation) and optional trailing whitespace. Capture group 1 is the
    // leading indent so it round-trips; the backreference for the closing
    // quote is now \3 because the indent group shifted the numbering.
    /^([ \t]*)(import\s+(?:\{[^}]*\}|[^\s]+)\s+from\s+)(["'])scrml:([A-Za-z0-9_-][A-Za-z0-9_/-]*)\3([ \t]*;?[ \t]*)$/gm,
    (match, indent, prefix, quote, name, semi) => {
      if (!bundled.has(name)) return match;
      const target = join(stdlibAbs, `${name}.js`);
      // This relative path becomes the emitted `scrml:NAME` -> `./_scrml/NAME.js`
      // import specifier, so posix-normalize it (GitHub #18).
      let rel = toPosixSpecifier(relative(writeDir, target));
      if (!rel.startsWith(".")) rel = "./" + rel;
      return `${indent}${prefix}${quote}${rel}${quote}${semi}`;
    }
  );
}

// ---------------------------------------------------------------------------
// compileScrml
// ---------------------------------------------------------------------------

/**
 * Run the full scrml compiler pipeline on a set of input files.
 *
 * @param {object} options
 * @param {string[]} options.inputFiles        — resolved .scrml file paths to compile
 * @param {string}  [options.outputDir]        — directory to write output files; defaults to dist/ next to first input
 * @param {string}  [options.buildRoot]        — S445: the build root (§40.8). Route files are the files under ITS
 *   `pages/` / `routes/` (§40.2); directories above it are never consulted. Default: inferred from the
 *   application's entry file (route-inference.ts `resolveBuildRoot`; SPEC §40.8 "The build root").
 * @param {boolean} [options.verbose]          — emit per-stage timing and counts to options.log
 * @param {boolean} [options.convertLegacyCss] — pre-process <style> blocks to #{…}
 * @param {boolean} [options.embedRuntime]     — embed runtime inline instead of writing separate file (browser mode only)
 * @param {boolean} [options.write]            — write output files to disk (default true)
 * @param {boolean} [options.sourceMap]        — generate Source Map v3 .map files alongside JS output (default false)
 * @param {boolean} [options.testMode]         — Phase A8 / A6-5 (S76). Emit `<base>.test.js` from `~{}` test blocks with `test-bind` dispatch hooks (SPEC §19.12.7). Default false; production builds bit-identical to A6-5-disabled (0-byte cost guarantee).
 * @param {function} [options.log]             — logging function; defaults to console.log
 * @param {'browser'|'library'} [options.mode] — output mode (default 'browser')
 *   'browser': emits HTML + client IIFE JS + server JS (standard browser app)
 *   'library': emits ES module exports JS + server JS (importable module, no HTML, no runtime)
 * @param {string} [options.hostImportStdlibRoot] — S472: the stdlib directory `import:host` is admitted in
 *   (§21.3.1 / §22.13), replacing the compiler's own `stdlib/` (host-import.js COMPILER_STDLIB_DIR). An
 *   embedding seam for tests; the CLI never sets it.
 * @param {object|null} [options.selfHostModules] — optional self-hosted module overrides.
 *   When provided, uses compiled scrml modules instead of the JS originals for:
 *   - selfHostModules.splitBlocks — replaces block-splitter.js:splitBlocks
 *   - selfHostModules.tokenizer — replaces tokenizer.js token functions (passed to buildAST)
 *   - selfHostModules.buildAST — replaces ast-builder.js:buildAST
 *   - selfHostModules.bpp — replaces parser-workarounds.js BPP functions
 *   - selfHostModules.runPA — replaces protect-analyzer.ts:runPA
 *   - selfHostModules.runRI — replaces route-inference.ts:runRI
 *   - selfHostModules.resolveModules — replaces module-resolver.js:resolveModules
 *   - selfHostModules.runTS — replaces type-system.ts:runTS
 *   - selfHostModules.runMetaChecker — replaces meta-checker.js:runMetaChecker
 *   - selfHostModules.runDG — replaces dependency-graph.ts:runDG
 *   - selfHostModules.runCG — replaces codegen/index.ts:runCG
 *   - selfHostModules.runAuthGraph — replaces auth-graph.ts:runAuthGraph
 *   All other pipeline stages always use the JS originals.
 *   Caller is responsible for pre-loading modules (async import before calling compileScrml).
 *   Every stage key above is routed through the same VALIDATED seam as `stageOverrides`
 *   (s430-stage-swap); `tokenizer` and `bpp` keep their pre-seam handling.
 * @param {object|null} [options.stageOverrides] — STAGE-SUBSTITUTION SEAM (s430-stage-swap,
 *   bryan S430 P5 — the hybrid-compiler harness). `{ [STAGE]: module | function }`, where STAGE is
 *   a name from `STAGE_SEAMS` in `pipeline-seam.ts` (BS, TAB, MOD, NR, TC, SYM, CE, PA, RI, MC,
 *   TS, META-CHECK, META-EVAL, DG, BP, AG, RS, CG, and the lint / validator passes) and a module
 *   supplies the stage's entry export (e.g. `buildAST` for TAB). A substituted stage's output is
 *   checked against its stage contract at the boundary; a violation throws `StageSeamError`
 *   naming the stage and the first divergent path. With no substitution the TS default is called
 *   directly — the pipeline is unchanged. Driver: `bun scripts/hybrid.ts`.
 *
 * @returns {{
 *   errors: object[],
 *   warnings: object[],
 *   lintDiagnostics: object[],
 *   fileCount: number,
 *   outputDir: string,
 *   durationMs: number,
 *   outputs: Map<string,{serverJs?:string,clientJs?:string,libraryJs?:string,html?:string,css?:string,clientJsMap?:string,serverJsMap?:string,testJs?:string,machineTestJs?:string}>
 * }}
 */
export function compileScrml(options = {}) {
  // S457 — every compilation gets its OWN unforgeable placeholder token, held in
  // an AsyncLocalStorage context for exactly this call (placeholder-nonce.ts):
  // a token seen in an earlier compile's output is just a name to this one, and
  // two compilations interleaved in one process never read each other's token.
  return withCompilationPlaceholderToken(() => _compileScrmlChokepoint(options));
}

/**
 * Deep-scrub the current compilation's placeholder token from every string in
 * `value` (in place; Maps, arrays and plain objects). The token never leaves
 * the compiler — not in an artifact, a diagnostic, the in-memory `outputs` a
 * failed compile still returns (it writes none — SPEC §2.2.1), or a serve/LSP reply.
 */
function scrubPlaceholderTokenDeep(value, seen = new WeakSet()) {
  const token = currentPlaceholderToken();
  const visit = (v) => {
    if (typeof v === "string") return v.indexOf(token) === -1 ? v : scrubPlaceholderToken(v, token);
    if (!v || typeof v !== "object" || seen.has(v) || Object.isFrozen(v)) return v;
    seen.add(v);
    if (v instanceof Map) {
      for (const [k, x] of v) { const y = visit(x); if (y !== x) v.set(k, y); }
    } else if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) { const y = visit(v[i]); if (y !== v[i]) v[i] = y; }
    } else {
      for (const k of Object.keys(v)) {
        const x = v[k];
        const y = visit(x);
        if (y !== x) { try { v[k] = y; } catch { /* read-only — leave */ } }
      }
    }
    return v;
  };
  return visit(value);
}

function _compileScrmlChokepoint(options = {}) {
  // s430-dev-db-stub F4 — THE OUTPUT CHOKEPOINT for a compile.
  //
  // The compile unit's connection values (`<program db>`, `<page db>`,
  // `<db src>`, `idempotency-store=`) are collected by VALUE — from the inputs
  // up front, again after BS and after TAB inside the compile — and every piece
  // of text the compile emits passes the redactor, which replaces each WHOLE
  // value by its display form (userinfo + password parameters -> <redacted>):
  //   - returned diagnostics (every string field of errors / warnings / lints);
  //   - a thrown compiler error — re-thrown as a NEW redacted object (message,
  //     stack, cause, filePath, …), since the original may be frozen;
  //   - EVERYTHING written to the terminal during the compile: the `log`
  //     callback (`--verbose` stage lines echo diagnostic messages), and any
  //     console / process.std{out,err} write a stage makes directly (Note(PA),
  //     expression-parser warnings, perf lines) — intercepted for the duration
  //     of this synchronous call and restored in `finally`.
  // Consumers that print text the compiler did not produce get
  // `result.redact(text)` for messages and `result.redactSource(text)` for the
  // source excerpt under a diagnostic (redacted by attribute SPAN, never by
  // substring search over code).
  const redactor = options._secretRedactor ?? new SecretRedactor();
  for (const f of options.inputFiles ?? []) {
    try { redactor.addSource(readFileSync(resolve(f), "utf8")); } catch { /* a directory / unreadable — BS reports it */ }
  }
  const userLog = typeof options.log === "function" ? options.log : console.log;
  const log = (...args) => userLog(...args.map((a) => (typeof a === "string" ? scrubPlaceholderToken(redactor.redact(a)) : a)));
  const restoreOutput = interceptCompileOutput(redactor);
  let result;
  try {
    result = compileScrmlUnredacted({ ...options, log, _secretRedactor: redactor });
  } catch (err) {
    throw redactor.redactThrown(err);
  } finally {
    restoreOutput();
  }
  for (const list of [result.errors, result.warnings, result.lintDiagnostics]) {
    if (Array.isArray(list)) for (const d of list) redactor.redactDiagnostic(d);
  }
  // S457 — no placeholder token in anything returned (diagnostics, outputs).
  for (const list of [result.errors, result.warnings, result.lintDiagnostics]) {
    if (Array.isArray(list)) scrubPlaceholderTokenDeep(list);
  }
  if (result.outputs) scrubPlaceholderTokenDeep(result.outputs);
  result.redact = (text) => redactor.redact(text);
  result.redactSource = (text) => redactor.redactSource(text);
  return result;
}

/**
 * Route every console / process.std{out,err} write made during a compile
 * through the redactor. Returns the restore function. The compile is
 * synchronous, so nothing else writes while the patch is in place.
 */
function interceptCompileOutput(redactor) {
  const red = (a) => (typeof a === "string" ? scrubPlaceholderToken(redactor.redact(a)) : a);
  const saved = {
    log: console.log, error: console.error, warn: console.warn, info: console.info,
    out: process.stdout.write, err: process.stderr.write,
  };
  console.log = (...a) => saved.log.apply(console, a.map(red));
  console.error = (...a) => saved.error.apply(console, a.map(red));
  console.warn = (...a) => saved.warn.apply(console, a.map(red));
  console.info = (...a) => saved.info.apply(console, a.map(red));
  process.stdout.write = function (chunk, ...rest) { return saved.out.call(process.stdout, red(chunk), ...rest); };
  process.stderr.write = function (chunk, ...rest) { return saved.err.call(process.stderr, red(chunk), ...rest); };
  return () => {
    console.log = saved.log; console.error = saved.error; console.warn = saved.warn; console.info = saved.info;
    process.stdout.write = saved.out; process.stderr.write = saved.err;
  };
}

function compileScrmlUnredacted(options = {}) {
  // s430-emit-state-leak — a compile's output MUST be a pure function of its
  // input, never of what this process compiled before (the P5 hybrid
  // differential compiles a corpus in one process). Compile-scoped module state
  // owned by stages that are not per-compile entry points of their own is reset
  // HERE; per-stage state is reset at its stage head (runCG:
  // resetCodegenModuleState, runTS: id allocators, runDG / runRI: counters).
  resetMarkupValueExprIdCounter();
  // The project-root memo is a pure function of the filesystem, but the
  // filesystem can change between compiles in a long-lived process (dev/serve:
  // a `scrml.toml` created mid-session); re-derive it per compile.
  clearProjectRootCache();
  // `selfHostModules.bpp` installs parser-workaround overrides for THIS compile
  // only; restore the prior value so they cannot leak into the next compile.
  const _priorBPPOverrides = getBPPOverrides();
  try {
    return _compileScrmlImpl(options);
  } finally {
    setBPPOverrides(_priorBPPOverrides);
  }
}

function _compileScrmlImpl(options = {}) {
  const _secretRedactor = options._secretRedactor;
  let {
    inputFiles = [],
  } = options;
  // W5a (g-library-mode-sql-no-db-context, ss23) — `mode` is `let` so the
  // auto-detect-library pass below MAY flip the default 'browser' to 'library'
  // for a no-<program>, exports-bearing pure-fn module (SPEC §21.5). The flip
  // fires ONLY when the caller did NOT pass `mode` explicitly — an explicit
  // `mode:` (either 'browser' or 'library') is authoritative and never
  // overridden. `_modeWasExplicit` records that distinction.
  const _modeWasExplicit = options.mode !== undefined;
  let mode = options.mode ?? 'browser';
  const {
    verbose = false,
    convertLegacyCss = false,
    embedRuntime = false,
    /**
     * adopter-#82 — content-address page bundles (`<base>.client.<hash>.js`) and
     * per-page CSS (`<base>.<hash>.css`) the same way the shared runtime already
     * is (`scrml-runtime.<hash>.js`), and rewrite the emitted HTML `<script>` /
     * `<link>` refs to the hashed names. OFF by default so the dev/inspection
     * compile path (and every existing test that reads `<base>.client.js` from
     * disk) is byte-for-byte unchanged; `scrml build` (the deploy path #82 is
     * about) turns it ON so shipped bundles are immutable-cacheable and a
     * redeploy that changes bundle bytes changes the URL — no silent stale JS.
     * Cache headers are emitted into BOTH serve paths regardless of this flag.
     */
    contentHashAssets = false,
    write = true,
    sourceMap = false,
    emitMachineTests = false,
    /**
     * Phase A8 / A6-5 (S76): emit `<base>.test.js` from `~{}` test blocks
     * declared in source. Off by default (production builds bit-identical to
     * pre-A6-5 emission per SPEC §19.12.7 0-byte production cost guarantee).
     * Enable for `bun scrml compile --test app.scrml` flow that produces a
     * runnable bun:test file with `test-bind` dispatch hooks already wired.
     */
    testMode = false,
    /**
     * §20.6 (F4=A) — production build flag. When true, the location-
     * transparent `log()` builtin (§20.6) strips to ZERO bytes (the dev-only
     * convenience is removed from release artefacts; mirrors `test-bind`'s
     * 0-byte production guarantee, §19.12.7). Threaded to runCG. Default
     * false (development — `log()` is active).
     */
    production = false,
    /**
     * S474 (ruling 2 as amended, "capability over limitation" item 3) — a DEV build. When
     * true, a failed query's driver text stays in the SqlError / CpsError value a server
     * route sends the client (`scrml dev` sets it); otherwise (`scrml build`, `scrml compile`,
     * every other caller) the message is blanked on the wire. The server logs the full text
     * either way. Default false: fail closed — only the dev server opts in.
     */
    devBuild = false,
    /**
     * S91 A-4.1 — Opt-in flag for the per-route artifact splitter
     * (SPEC §40.9.7). When TRUE, runCG produces per-(EP, role, tier)
     * chunk descriptors AND a chunks.json manifest; the api.js write
     * loop writes one file per chunk under `<outputDir>/<route-path>/`
     * plus `<outputDir>/chunks.json`.
     *
     * Default `false` per OQ-A4-F (S91 ratification). Default-on at
     * the v0.3.0 cut release once A-4.1..A-4.7 have all landed.
     */
    emitPerRoute: _emitPerRouteOpt = false,
    /**
     * Q-OPEN-5 — Soft size budget (bytes) for `W-CG-CHUNK-LARGE`.
     * When unset (or non-positive), the route-splitter uses the
     * default `CHUNK_LARGE_SOFT_BUDGET_BYTES` (100 000). Surfaced via
     * the `--chunk-size-budget=<bytes>` CLI flag.
     */
    chunkSizeBudgetBytes,
    /**
     * PGO P1.5 (S102) — opt-in sub-stage instrumentation for profile-guided
     * optimization. When TRUE, CG/RS/DG emit sub-stage `[CG-EMIT name] Nms`,
     * `[RS-COMPONENT N] Nms`, `[DG-PER-FILE] / [DG-CROSS-FILE]` lines via the
     * existing `log` channel. Consumers wire in P1.1/P1.2/P1.3; this option
     * is the plumbing precondition. Default FALSE; zero overhead when unset.
     */
    debugPerf = false,
    log = console.log,
    selfHostModules = null,
    stageOverrides = null,
    /**
     * S108 dogfood Bug 1 FLOOR fix — compiler-level lint suppression knobs.
     * Mirrors the spec-only `lint.*` config family declared at SPEC §28.
     * Recognized keys (values: "warn" / "off" — default per-knob below):
     *   lintTailwindUnrecognizedClass — W-TAILWIND-UNRECOGNIZED-CLASS
     *     (default "warn"; set "off" for adopters whose codebase relies on
     *      custom CSS class names — the lint produces acknowledged
     *      false positives there per SPEC §34 / §26.5).
     *   lintForeignUndeclaredCapability — W-FOREIGN-UNDECLARED-CAPABILITY
     *     (default fires; set "off" for the SPEC §28 knob
     *      `lint.foreign-undeclared-capability = off` — an author who genuinely
     *      wants an undeclared foreign scope suppresses the §23.5.5 presence-nudge).
     * Unknown keys are silently ignored. Adopters can pass
     * `{ compilerSettings: { lintTailwindUnrecognizedClass: "off" } }`
     * from a project-level config loader.
     */
    compilerSettings = {},
    /**
     * RETIRED (S449, user-voice item 6). This was the `--parser=scrml-native`
     * routing flag: it sent the whole per-file parse through the native
     * parser's `nativeParseFile` instead of `splitBlocks` + `buildAST`. The M6
     * migration it served was stopped (S249) and the native parser is now a
     * frozen component of impl#1, called only at its fixed internal sites
     * (component / `^{}` / `<match>` re-parse, the defer lint, the
     * E-CLASS / E-DYNAMIC-IMPORT pass). Any non-null value throws, so a caller
     * that still passes it learns the routing is gone instead of silently
     * compiling with a different parser than it asked for.
     */
    parser = null,
    /**
     * Emitted-JS parse gate (Approach A — ratified S141; gate-emitted-js-parse-
     * invariant-2026-05-29). When TRUE, every final JS artifact (.client.js /
     * .server.js / library .js / per-route chunk / runtime chunk) is parsed by
     * the in-process Acorn after the post-codegen import rewrites; any artifact
     * that does not parse aborts the compile with E-CODEGEN-INVALID-LOGIC and NO
     * files are written (SPEC §2.2.1). Mirrors meta-eval.ts:reparseEmitted /
     * E-META-EVAL-002 for the final artifacts.
     *
     * DEFAULT ON (S142 gate-flip-and-residuals-2026-05-29). The gate is now a
     * compile-time invariant by default: a syntactically-invalid emit is a hard
     * error (exit 1, no files written), never a green build shipping broken JS.
     *   PERF admits always-on. Measured ~24 ms median to parse all 64 artifacts
     *   of the 8433-line trucking-dispatch reference app (>2x the SPEC §2.4
     *   4000-line target) in-process — far inside the §2.4 "< 1s" budget.
     *   The S141 ship was FLAG-GATED (default OFF) because the reference app +
     *   examples emitted genuinely-invalid-JS artifacts the gate correctly
     *   caught (the C10 compound-`if=(X is some && X != "")` lowering class +
     *   the C11 leaked `server {` block). The S142 tail fix-wave CLOSED the
     *   adopter-corpus surface (C10a/C10b/C11), and this S142 flip-wave CLOSED
     *   the 3 internal-self-host residuals that blocked the flip:
     *     (1) meta-checker multi-line ternary const-init — collectExpr
     *         STMT_KEYWORD boundary no longer breaks on a keyword used as an
     *         identifier operand in RHS context (ast-builder.js);
     *     (2) module-resolver escaped-backtick template — tokenizer
     *         readBacktickString now honors backslash escapes (tokenizer.ts);
     *     (3) nested `!{}` (R25-Bug-49 §5) — emitArmBody re-parses a nested
     *         guarded-expr through BS→TAB (emit-logic.ts);
     *   plus two cascade residuals the closed surface exposed (the
     *   `await await import()` double-await — expression-parser ImportExpression
     *   case — and the non-async `^{}` meta-effect wrapper — emit-logic.ts). The
     *   FULL test suite is GREEN with the gate ON (0 E-CODEGEN-INVALID-LOGIC).
     *   `--no-validate-emit` (compile/build/dev) is the OPERATIONAL escape that
     *   suppresses the gate's ENFORCEMENT for a build — it is NOT a relaxation
     *   of the §2.2.1 "SHALL NOT emit JS that fails to parse" invariant.
     */
    validateEmit = true,
    /**
     * ESM chunks arc (Unit 1) — client runtime module format
     * (`"classic"` | `"esm"`). Default `"classic"` emits the shared runtime as a
     * classic `<script src>` body, byte-identical to pre-arc output. `"esm"`
     * emits it as a valid ES module (`export` surface + R1 meta-block rework) so
     * client chunks can `import` from it (chunk-side import emit lands in a later
     * arc unit). Emitted-JS shape only (D3 implementation freedom), NOT a
     * language-spec change; adopter-source-neutral; fully reversible. Threaded
     * to runCG; surfaced via the `--module-format=classic|esm` CLI flag.
     */
    moduleFormat = "classic",
    /**
     * S459 (SPEC §47.9.9) — strip comments + non-required whitespace from every
     * JavaScript artifact a browser loads: the shared runtime, each `.client.js`,
     * each per-route chunk, the chunk-activation script and each worker bundle.
     * Behaviour-neutral by construction (`codegen/ship-strip.ts`: the token stream
     * is re-joined verbatim, line structure kept, and the result is PROVEN
     * token-identical before it ships — fail closed). Every strip happens at the
     * artifact's final-bytes point, BEFORE its content hash, so hashes name the
     * shipped bytes and the §2.2.1 emit gate judges them. `.server.js`, library /
     * tool `.js` and source maps are untouched; a page bundle with a source map
     * is left unstripped (the map would no longer line up). OFF by default (the
     * dev / inspection compile stays readable); `scrml build` turns it on,
     * `scrml compile --minify` opts in.
     */
    stripShippedJs = false,
    /**
     * Pre-write commit decision (g-session-config-refusal-still-writes-dist).
     * Called ONCE, after every compile diagnostic is known and before the first
     * byte reaches `outputDir`, with `{ errors, outputDir, plannedServerUnits }`
     * (`plannedServerUnits`: `{ relPath, source }` per `.server.js` this run will
     * write, `relPath` from the same dist-space index the write phase uses).
     * Returning `false` skips EVERY write (stdlib bundle included) and leaves
     * `outputDir` exactly as it was. Only consulted when `write` is true.
     */
    beforeWrite = null,
  } = options;

  // S449 — the full-pipeline `parser` routing option is retired (see its doc above).
  if (parser !== null && parser !== undefined) {
    throw new Error(
      `compileScrml: the \`parser\` option is retired (S449) — got ${JSON.stringify(parser)}. ` +
      "The native parser is a frozen part of impl#1 and no longer selectable for the whole pipeline; " +
      "remove the option to compile with the default front end.");
  }

  let { outputDir } = options;

  // Stage-substitution seam (s430-stage-swap). Resolved up front so a bad substitution (unknown
  // stage, module missing its entry export) fails before any work is done. `seams.pick(name, f)`
  // returns `f` itself when `name` is not substituted — the default pipeline is untouched.
  const seams = createStageSeams(stageOverrides, selfHostModules);

  if (!outputDir && inputFiles.length > 0) {
    outputDir = join(dirname(inputFiles[0]), "dist");
  }

  // MCP V0 Sub-unit D (2026-05-25) — `<program mcp>` opt-in can auto-flip
  // emitPerRoute below (after PRECG identifies the attribute). Start from the
  // adopter-provided value (default false); override to true ONLY if a
  // <program mcp> attribute is detected during PRECG. Auto-activation is
  // surfaced in the compileScrml result + verbose log so adopters see what was
  // wired without being surprised by per-route splitting they didn't request.
  let emitPerRoute = _emitPerRouteOpt;
  let mcpAutoActivated = false;
  let mcpMode = null; // "dev-only" | "always" — set when auto-activated.

  const allErrors = [];

  // ---------------------------------------------------------------------------
  // Auto-gather pre-pass (SPEC §21.7 — F-COMPONENT-001 W2)
  //
  // When `gather` is enabled (default), expand `inputFiles` to the transitive
  // .scrml import closure. This implements the canonical-key cross-file
  // resolution promised by SPEC §21 — without auto-gather, single-file
  // CLI invocations like `scrml compile foo.scrml` only TAB the entry file
  // and any imported .scrml files are silently absent from `fileASTMap` /
  // `exportRegistry`. CE then misses cross-file lookups and either expands
  // nothing (silent phantom DOM, pre-W1) or fires E-COMPONENT-035 (post-W1).
  //
  // Algorithm:
  //   1. Initial set = explicit .scrml inputFiles (resolved to absolute paths).
  //   2. For each not-yet-processed file, regex-extract relative imports of
  //      `.scrml` files, resolve to absolute paths via `resolveModulePath`,
  //      and queue any `.scrml` files not yet in the set.
  //   3. Repeat until no new files are added.
  //   4. Cap at GATHER_LIMIT files; emit E-IMPORT-007 if exceeded.
  //
  // Notes:
  //   - `.js` imports are NOT traversed (per OQ-1 default — they follow ES
  //     module semantics and are resolved by the bundler/runtime).
  //   - When the user passes a directory, `commands/compile.js` already calls
  //     `scanDirectory()` to enumerate the tree; gather adds any imports that
  //     reach OUTSIDE that directory (e.g. ../components/foo.scrml).
  //   - `--no-gather` (CLI flag) sets `gather: false` and disables this pass;
  //     the user accepts the broken-artifact / E-IMPORT-006 risk.
  // ---------------------------------------------------------------------------
  const gatherEnabled = options.gather !== false;
  // S78 audit fix: GATHER_LIMIT injectable via options.gatherLimit.
  // Default 5000 preserves prior behavior. Test fixtures pass small values
  // (e.g. gatherLimit: 5) to trigger E-IMPORT-007 cleanly without
  // synthesizing 5000+ .scrml files on disk. Adopter override path: a
  // future scrmlconfig setting can plumb through the same option.
  const GATHER_LIMIT = options.gatherLimit ?? 5000;
  // §47/§58 determinism (S347-peter, g-compilescrml-input-order-dependent-emission):
  // the route/logic/fetch-stub id counters mint in `inputFiles` TRAVERSAL order, so
  // the SAME file SET passed in two argv/glob orders emitted different artifacts —
  // including generated server route URLs (`__ri_route__…_1` vs `…_63`), so two
  // machines could build a client and server that disagree about where to fetch.
  // The argv order is caller/shell-collation-dependent (LC_ALL=C vs en_US.UTF-8 sort
  // globs differently). Canonicalise the seed here — code-unit order (plain `.sort()`,
  // matching the `scanDirectory` walk; NOT locale `localeCompare`, which is the very
  // non-determinism this removes) — so the gathered set, and thus every minted id, is
  // a pure function of the file SET, not the order it was passed.
  // Canonicalise the seed by a SEPARATOR-CANONICAL key (not the native path, whose
  // `\`/`/` ordering flips cross-OS and would reopen the §58 "two machines"
  // divergence this exists to close — see compareInputPathsCanonical). Values stay
  // native for the `filePath` contract; comparison is POSIX-folded, code-unit.
  let resolvedInputFiles = inputFiles.map(f => resolve(f)).sort(compareInputPathsCanonical);
  if (gatherEnabled && resolvedInputFiles.length > 0) {
    // Dedup KEY is separator-canonical (PathKeyedSet folds `\`↔`/`); the
    // compiled VALUE stays uniformly NATIVE — both the explicit entry seed
    // (`resolve(f)`) and each gathered file (`resolveModulePathNative`, NOT the
    // posix-keyed `resolveModulePath`). `filePath` must stay native everywhere
    // (public `outputs`-key contract; posix-folding it caused 474 fails), so
    // gather must not inject posix filePaths. Before this fix `seen` was a plain
    // native `Set` compared against the posix `resolveModulePath` result, so a
    // Windows entry file a SIBLING also imports missed the dedup and compiled
    // TWICE. Canonical membership + native values (via `queue`, not `[...seen]`)
    // fixes it while keeping the graph the sole posix-keyed layer.
    const seen = new PathKeyedSet();
    const queue = [];
    for (const f of resolvedInputFiles) {
      if (seen.has(f)) continue;
      seen.add(f);
      queue.push(f);
    }
    let i = 0;
    let limitExceeded = false;
    while (i < queue.length && !limitExceeded) {
      const filePath = queue[i++];
      if (!filePath.endsWith(".scrml")) continue;
      let fileSrc = "";
      try {
        fileSrc = readFileSync(filePath, "utf8");
      } catch {
        // unreadable — BS will report; skip gather for this file
        continue;
      }
      // Lightweight regex scan for `import ... from '<path>'` AND
      // `export { ... } from '<path>'`. The real graph is built by
      // buildImportGraph after the canonical TAB pass; this pass only needs
      // the file SET. Re-export sources MUST be gathered too — otherwise the
      // type-registry seeder in api.js can't chase a re-exported name back to
      // its origin file (the chain hits a file that isn't in the compile set).
      const importRe = /(?:import|export)\s+[\s\S]*?from\s+(["'])([^"']+)\1/g;
      let m;
      while ((m = importRe.exec(fileSrc)) !== null) {
        const spec = m[2];
        if (typeof spec !== "string") continue;
        // Only follow relative imports — stdlib (scrml:) / vendor (vendor:)
        // get pulled in by their own consumers; .js imports are not gathered.
        if (!spec.startsWith("./") && !spec.startsWith("../")) continue;
        if (spec.endsWith(".js")) continue;
        const abs = resolveModulePathNative(spec, filePath);
        if (!abs.endsWith(".scrml")) continue;
        if (seen.has(abs)) continue;
        // Skip non-existent imports — MOD's existing E-IMPORT-006 check
        // handles them with precise span data; the gather pass's job is
        // to expand the working file set, not to validate.
        if (!existsSync(abs)) continue;
        seen.add(abs);
        queue.push(abs);
        if (seen.size > GATHER_LIMIT) {
          allErrors.push({
            stage: "GATHER",
            code: "E-IMPORT-007",
            severity: "error",
            message: `E-IMPORT-007: Auto-gather exceeded sane limit (${GATHER_LIMIT} files). ` +
              `Either use \`--no-gather\` and pass an explicit file list, or pass a directory ` +
              `root and let \`scanDirectory\` enumerate without graph traversal.`,
          });
          limitExceeded = true;
          break;
        }
      }
    }
    resolvedInputFiles = queue;
  }
  // Reassign inputFiles so the existing pipeline iterates the gathered set.
  inputFiles = resolvedInputFiles;


  function stage(name, fn) {
    const start = performance.now();
    const result = fn();
    const ms = (performance.now() - start).toFixed(1);
    // PGO P1.2 — `--debug-perf` also surfaces the per-stage aggregate
    // (so [CG-EMIT] / [RS-COMPONENT] / [DG-PER-FILE] breakdowns have
    // their parent-stage [STAGE] comparison line in context).
    if (verbose || debugPerf) log(`  [${name}] ${ms}ms`);
    return result;
  }

  const _attrInterpExecutableSeen = new Set();
  /** S457 — `sqlBodyKey`s of program-body `?{}` refusals already reported (see collectErrors). */
  const _sqlProgramStatementSeen = new Set();
  // §4.17 (S462) — `${file}|${code}` of every pre-codegen `<script>`/`<style>` refusal.
  const _refusedElementFilesSeen = new Set();
  const _shorthandCellSeen = new Set(); // S469 — E-OBJECT-SHORTHAND-CELL front-end refusals, `file|@x`
  function collectErrors(stageName, errors, filePath = null) {
    if (errors && errors.length > 0) {
      for (const e of errors) {
        // Bug 3 fix (S107, 2026-05-19) — stamp filePath onto per-file stage
        // diagnostics so the CLI formatters (dev / build / compile) can
        // surface `path:line:col` per W-LINT-* convention. Pre-S107, [BS]
        // and [TAB] errors arrived at dev.js / build.js with no file-origin
        // info — adopters with 80+ files had to bisect by which dist HTML
        // was missing to localize the failing source. CGError-shape diagnostics
        // already carry `span.line` / `span.col`; this stamp closes the
        // file-attribution gap.
        const enriched = { stage: stageName, code: e.code, message: e.message, severity: e.severity, ...e };
        // Normalize: BSError (compiler/src/block-splitter.js) extends native
        // Error and stores its source-span as `bsSpan` rather than `span`
        // (because the parent class consumes `span` for stack-trace purposes
        // on some engines). Lift `bsSpan` → `span` here so downstream
        // formatters can read a single field uniformly across BS / TAB / NR /
        // SYM / CG / etc. CGError-shape diagnostics (used by most stages)
        // already store as `span` and pass through unchanged.
        if (!enriched.span && enriched.bsSpan) {
          enriched.span = enriched.bsSpan;
        }
        // g-estmt-missing-semicolon-no-source-span (S294) — TABError
        // (compiler/src/ast-builder.js) stores its source-span as `tabSpan`
        // (the constructor bakes `(line X, col Y)` into `.message` for the
        // compile-path formatter, but sets no `.span`). Without this lift a
        // [TAB]-stage diagnostic reached dev.js / build.js with `filePath`
        // stamped (below) but no `.span`, so those formatters printed the
        // file with NO `:line:col` — every TABError, not just E-STMT — while
        // sibling CGError/protect diagnostics (which carry `span`) showed it.
        // Mirror the `bsSpan → span` lift above so line:col surfaces uniformly.
        if (!enriched.span && enriched.tabSpan) {
          enriched.span = enriched.tabSpan;
        }
        if (filePath) {
          if (!enriched.filePath) enriched.filePath = filePath;
          if (enriched.span && typeof enriched.span === "object" && !enriched.span.file) {
            enriched.span = { ...enriched.span, file: filePath };
          }
        }
        // §5.2 executable-sink rule (S456) — one E-ATTR-INTERP-EXECUTABLE per emitted attribute.
        // VP-3 / the post-ME check refuse it before codegen, keyed by the attribute's identity
        // (`attrSinkKey`) + where it is reported (two instances of one component are two
        // reports). The `<each>` row lowering asks the same question as a backstop (CG stage);
        // its report is dropped when that attribute was already refused anywhere.
        // S464 — the quoted static event-handler refusal (E-ATTR-QUOTED-HANDLER) and the static
        // executable-value refusal (E-ATTR-STATIC-EXECUTABLE, S464 "(a) Refuse both") are decided by the
        // same walk (VP-3, post-ME, CE definitions) and deduped the same way; keys carry the code
        // so the two refusals never shadow each other.
        if (enriched.code === ATTR_INTERP_EXECUTABLE_CODE || enriched.code === ATTR_QUOTED_HANDLER_CODE || enriched.code === ATTR_STATIC_EXECUTABLE_CODE || enriched.code === ATTR_STYLESHEET_HREF_CODE || enriched.code === ATTR_BASE_HREF_CODE || e.unreadTemplate === true) {
          const sp = enriched.span && typeof enriched.span === "object" ? enriched.span : {};
          const codeTag = enriched.code === ATTR_QUOTED_HANDLER_CODE ? "QH|" : enriched.code === ATTR_STATIC_EXECUTABLE_CODE ? "SE|" : enriched.code === ATTR_STYLESHEET_HREF_CODE ? "SH|" : enriched.code === ATTR_BASE_HREF_CODE ? "BH|" : "";
          const attrKey = codeTag + (e.attrSinkKey ?? `${sp.file ?? enriched.filePath ?? ""}:${sp.start}:${sp.end}`);
          const fullKey = `${attrKey}|${sp.file ?? enriched.filePath ?? ""}:${sp.start}:${sp.end}`;
          if (stageName === "CG" ? _attrInterpExecutableSeen.has(attrKey) : _attrInterpExecutableSeen.has(fullKey)) continue;
          // S457 — a codegen backstop that re-lowers markup from a COPY (a `<match>` arm body is
          // re-parsed in codegen, with its own span file) cannot share the attribute's identity.
          // Its refusal is dropped when an EARLIER stage (VP-3 / CE) already refused the same-named
          // attribute in the same file: the compile fails either way. Only those stages record the
          // name — codegen refusals never shadow each other, so two distinct `<button ONCLICK=${…}>`
          // the backstop alone refuses are two reports (identity = their own spans, `attrKey`).
          const nameKey = e.attrSinkName ? `${codeTag}${enriched.filePath ?? ""}|${e.attrSinkName}` : null;
          if (stageName === "CG" && nameKey !== null && _attrInterpExecutableSeen.has(nameKey)) continue;
          if (stageName !== "CG" && nameKey !== null) _attrInterpExecutableSeen.add(nameKey);
          _attrInterpExecutableSeen.add(attrKey);
          _attrInterpExecutableSeen.add(fullKey);
        }
        // §14.8.10 item (1) (S457) — a program-body `?{}` refused at the TENANT-SCHEMA stage is
        // refused AGAIN at its codegen lowering (the authority — sql-one-statement-guard.ts): one
        // report per body, the stage's (it carries the exact `?{` span). A body only the lowering
        // reads (the stage's raw-text reader missed it) is reported by the lowering.
        // §4.17 (S462) — `<script>` / `<style>` are refused before codegen (BS / TAB / CE);
        // codegen's backstop (refuseElementLowering) refuses again any copy it is asked to
        // build. Its report is dropped when an earlier stage already refused the same code
        // in the same file — the compile fails either way, and a copy (a component body
        // re-parsed from text) cannot share the original's span. A backstop report with
        // no earlier refusal in its file is kept: that element reached codegen unrefused.
        // A copy's span names a synthetic file (`app.scrml#Card` — a component body;
        // `<match:7:A>` — a match arm re-parsed in codegen): the `#…` suffix is dropped,
        // and a name that is no input file at all is matched against any file.
        if (enriched.code === "E-SCRIPT-001" || enriched.code === "E-STYLE-001") {
          const rawFile = String(enriched.filePath ?? (enriched.span && enriched.span.file) ?? "").replace(/#.*$/, "");
          const refusalKey = `${sourceByFile.has(rawFile) ? rawFile : "*"}|${enriched.code}`;
          if (stageName === "CG" && _refusedElementFilesSeen.has(refusalKey)) continue;
          // Component expansion and the type system re-parse attribute-held markup (a
          // snippet lambda, a `:let` slot) that the builder's escape-hatch check may have
          // refused already, at the same source line: one report per line and code.
          const lineKey = `${rawFile}|${enriched.code}|L${enriched.span && enriched.span.line}`;
          if ((stageName === "CE" || stageName === "TS") && _refusedElementFilesSeen.has(lineKey)) continue;
          if (stageName === "BS" || stageName === "TAB") _refusedElementFilesSeen.add(lineKey);
          if (stageName !== "CG") {
            _refusedElementFilesSeen.add(`${rawFile}|${enriched.code}`);
            _refusedElementFilesSeen.add(`*|${enriched.code}`);
          }
        }
        // S470 — E-VALUE-SERVER-CALL: the type system refuses a server `!` call rendered inside an
        // `<errorBoundary>` (S468); codegen's render-position check (render-waiting-calls.ts)
        // refuses every render position, that one included. One report per site: a CG report is
        // dropped when an earlier stage already reported the code at the same file, line and column.
        if (enriched.code === "E-VALUE-SERVER-CALL") {
          const rawFile = String(enriched.filePath ?? (enriched.span && enriched.span.file) ?? "");
          const vscKey = `VSC|${rawFile}|L${enriched.span && enriched.span.line}|C${enriched.span && enriched.span.col}`;
          if (stageName === "CG" && _attrInterpExecutableSeen.has(vscKey)) continue;
          if (stageName !== "CG") _attrInterpExecutableSeen.add(vscKey);
        }
        // S469 — E-OBJECT-SHORTHAND-CELL: the front end (GCP1) refuses `{ @x }`; codegen's
        // emitProp backstop refuses any copy it is asked to lower. One report per site: a
        // backstop report is dropped when the front end already refused the same `{ @x }` in
        // the same file (a re-parsed copy cannot share the original's span). A backstop
        // report with no front-end refusal of that name in its file is kept.
        if (enriched.code === "E-OBJECT-SHORTHAND-CELL" && typeof e.cellName === "string") {
          const rawFile = String(enriched.filePath ?? (enriched.span && enriched.span.file) ?? "").replace(/#.*$/, "");
          // a copy's span may name a synthetic file (`app.scrml#Card`, `<match:7:A>`): such a
          // name matches the same `{ @x }` refused in any file
          const known = sourceByFile.has(rawFile);
          if (stageName === "CG" && _shorthandCellSeen.has(`${known ? rawFile : "*"}|${e.cellName}`)) continue;
          if (stageName !== "CG") { _shorthandCellSeen.add(`${rawFile}|${e.cellName}`); _shorthandCellSeen.add(`*|${e.cellName}`); }
        }
        if (typeof e.sqlBodyKey === "string") {
          if (stageName === "CG" && _sqlProgramStatementSeen.has(e.sqlBodyKey)) continue;
          _sqlProgramStatementSeen.add(e.sqlBodyKey);
          delete enriched.sqlBodyKey;
        }
        allErrors.push(enriched);
        // s432 F3 — positioned redaction (a fragment attribute's echoed name).
        if (verbose) log(`  [${stageName}] ${e.code}: ${_secretRedactor ? _secretRedactor.redactAt(e.message, enriched.span) : e.message}`);
      }
    }
  }

  const pipelineStart = performance.now();

  // ---------------------------------------------------------------------------
  // Ghost-error lint pre-pass (runs before Stage 2 / BS)
  // Non-fatal: diagnostics are returned in lintDiagnostics[], never in errors[].
  // The real compiler always runs regardless of lint findings.
  //
  // Also runs:
  //   - W-TAILWIND-001 detector (SPEC §26.3, SPEC-ISSUE-012) — class names
  //     in source whose shape suggests Tailwind variant or arbitrary-value
  //     syntax but does not match the registered utility set.
  //   - W-TAILWIND-UNRECOGNIZED-CLASS detector (S108 dogfood Bug 1 FLOOR fix,
  //     SPEC §26.5 / §34) — any class name in `class="..."` that does not
  //     resolve via the registered utility set. Covers typos, unsupported
  //     arbitrary values, and custom CSS classes (acknowledged false
  //     positives at floor level). Suppressible per-project via
  //     `compilerSettings.lintTailwindUnrecognizedClass = "off"`.
  // ---------------------------------------------------------------------------
  const lintTailwindUnrecognizedClass =
    compilerSettings.lintTailwindUnrecognizedClass ?? "warn";
  const allLintDiagnostics = [];
  const _lintGhostPatterns = seams.pick("LINT-GHOST", lintGhostPatterns);
  for (const inputFile of inputFiles) {
    try {
      const filePath = resolve(inputFile);
      const source = readFileSync(filePath, "utf8");
      const diags = _lintGhostPatterns(source, filePath);
      for (const d of diags) {
        allLintDiagnostics.push({ ...d, filePath });
        if (verbose) log(`  [LINT] ${filePath}:${d.line}:${d.column} ${d.code}: ${d.message}`);
      }
      const tailwindDiags = findUnsupportedTailwindShapes(source);
      for (const d of tailwindDiags) {
        allLintDiagnostics.push({ ...d, filePath });
        if (verbose) log(`  [LINT] ${filePath}:${d.line}:${d.column} ${d.code}: ${d.message}`);
      }
      if (lintTailwindUnrecognizedClass !== "off") {
        const unrecognizedDiags = findUnrecognizedClasses(source);
        for (const d of unrecognizedDiags) {
          allLintDiagnostics.push({ ...d, filePath });
          if (verbose) log(`  [LINT] ${filePath}:${d.line}:${d.column} ${d.code}: ${d.message}`);
        }
      }
    } catch (e) {
      // A seam violation is never swallowed — it is the substitute's contract failure, not a lint.
      if (e instanceof StageSeamError) throw e;
      // Lint errors must not block compilation — silently skip unreadable files here
      // (BS will report the real read error below)
    }
  }

  // Stage 1.5: project manifest — `[capabilities] host-import` (SPEC §22.13).
  // "The manifest entry is read at compile-time before any parse begins." Read
  // once per compile (not memoized across compiles, so a manifest edit takes
  // effect on the next build) for every input file; the per-file capability
  // gates `import:host` (§21.3.1) in `validateHostImports` right after TAB.
  // An unrecognised `host-import` value is E-MANIFEST-001, reported once per
  // manifest.
  // S472 (review F1): `import:host` is admitted only in the COMPILER's own
  // stdlib (host-import.js COMPILER_STDLIB_DIR); `hostImportStdlibRoot` replaces
  // that directory for an embedding caller (tests) — an API seam at the trust
  // level of `stageOverrides`; no CLI flag, manifest key or source form sets it.
  const hostImportCaps = stage("MANIFEST", () =>
    readHostImportCapabilities(inputFiles.map((f) => resolve(f)), { stdlibRoot: options.hostImportStdlibRoot || null }));
  for (const e of hostImportCaps.errors) {
    collectErrors("MANIFEST", [e], e.filePath || null);
  }

  // Stage 2: Block Splitter (per-file)
  // When selfHostModules.splitBlocks is provided (or stageOverrides names the stage), the validated stage seam (pipeline-seam.ts) substitutes it.
  const _splitBlocks = seams.pick("BS", splitBlocks);
  const bsResults = [];
  const sourceByFile = new Map();
  for (const inputFile of inputFiles) {
    const filePath = resolve(inputFile);
    let source = readFileSync(filePath, "utf8");
    if (convertLegacyCss) {
      source = convertLegacyCssSource(source);
    }
    sourceByFile.set(filePath, source);
    // s430-dev-db-stub F4 — register this file's connection values BEFORE any
    // stage can echo them (a gathered import was not in the up-front harvest).
    if (_secretRedactor) _secretRedactor.addSource(source);
    try {
      const result = stage("BS", () => _splitBlocks(filePath, source));
      bsResults.push(result);
      collectErrors("BS", result.errors, filePath);
      if (verbose) log(`  [BS] ${filePath}: ${result.blocks.length} blocks`);
    } catch (e) {
      if (e instanceof StageSeamError) throw e;
      allErrors.push({ stage: "BS", code: e.code || "E-BS-000", message: e.message });
    }
  }

  if (bsResults.length === 0) {
    const errors = allErrors;
    const warnings = [];
    return { errors, warnings, lintDiagnostics: allLintDiagnostics, fileCount: 0, artifactsWritten: false, outputDir: outputDir || "", durationMs: 0, outputs: new Map() };
  }

  // Stage 2.5: W-INTERP-IN-RAW-CONTENT info-level lint (SPEC §4.17).
  // A scrml-significant token (`${...}` / `<TagName>` / brace sigil) inside a
  // raw-content `<pre>` / `<code>` body passes through LITERALLY per §4.17 — the
  // body is a single raw text run by design. The §4.17 rule is correct; the
  // defect this lint closes is the SILENCE (an author writing `<pre>${board}</pre>`
  // ships broken output with zero signal — Flux dog-food S193). Runs over the
  // block-split AST (`bsResults`) since the raw body is a BS-captured text child.
  // Pushed through `collectErrors` so the `W-` prefix + `severity:"info"`
  // partition the diagnostic into `result.warnings` (non-fatal; CLI exit 0) —
  // never `result.errors`. The message steers to a non-raw wrapper
  // (`<div class='whitespace-pre'>`) or explicit escaping.
  try {
    const rawInterpDiags = seams.pick("BS-LINT-RAW-INTERP", runWInterpInRawContent)(bsResults);
    for (const d of rawInterpDiags) {
      collectErrors("BS-LINT", [d], d.filePath || null);
    }
  } catch (e) {
    if (e instanceof StageSeamError) throw e;
    if (verbose) log(`  [LINT] W-INTERP-IN-RAW-CONTENT pass threw: ${e?.message ?? String(e)}`);
  }

  // Stage 2.5b: W-INPUT-STATE-MARKUP-NONREACTIVE info-level lint (SPEC §36.6).
  // An input-state `<#id>.field` read (`<keyboard>`/`<mouse>`/`<gamepad>`, §36)
  // placed inside a markup interpolation renders ONCE at mount with no reactive
  // subscription — §36.6 normative, ruled + ratified by-design (S210 + S219).
  // The render-once behavior is CORRECT and is NOT changed; the defect this lint
  // closes is the SILENCE (an author reaching for `${<#cursor>.x}` expecting live
  // coordinates gets a one-shot value with zero diagnostic). Runs over the
  // block-split AST (`bsResults`) alongside the sibling raw-content lint — a
  // markup `${...}` interp is a BS-captured `{ type: "logic" }` node. Conservative:
  // fires ONLY when the ref id matches a DECLARED input-state element (never the
  // reactive §6.7.7 `<request>` bridge) and NOT inside an `animationFrame` loop
  // (the §36.6 `@cell` bridge). Pushed through `collectErrors` so the `W-` prefix
  // + `severity:"info"` partition it into `result.warnings` (non-fatal; CLI exit
  // 0) — never `result.errors`. The message steers to the `@cell` bridge.
  try {
    const inputStateMarkupDiags = seams.pick("BS-LINT-INPUT-STATE", runWInputStateMarkupNonreactive)(bsResults);
    for (const d of inputStateMarkupDiags) {
      collectErrors("BS-LINT", [d], d.filePath || null);
    }
  } catch (e) {
    if (e instanceof StageSeamError) throw e;
    if (verbose) log(`  [LINT] W-INPUT-STATE-MARKUP-NONREACTIVE pass threw: ${e?.message ?? String(e)}`);
  }

  // Stage 2.5c: E-STATE-BLOCK-STATEMENT-FORM — a lifecycle STATEMENT in a
  // `<db>` / `<state>` STATE-block body is REFUSED (ruling 1, S375;
  // change-id db-state-block-locus-2026-08-25).
  //
  // `on mount { loadDashboard() }` in a `<db>` body compiled at exit 0 with zero
  // diagnostics, shipped into `<body>` as LITERAL PAGE TEXT, and never ran — the
  // author's initialization silently never happened. A state-block body is
  // MARKUP context, not a logic locus (§34 E-WRITE-NOT-IN-LOGIC-CONTEXT:
  // "`<db>` / `<state>` STATE-block bodies are NOT default-logic-mode loci";
  // §4.18.1), so the §40.8 `on mount` auto-lift that applies in a `<program>` /
  // `<page>` / `<channel>` body does NOT apply here.
  //
  // Runs over the block-split AST (`bsResults`) alongside the two sibling
  // markup-text lints above — the state-block body's direct text children are
  // BS-captured text nodes, the identical shape those passes consume. Unlike
  // them the `E-` prefix + severity:"error" partition this into `result.errors`
  // (fatal; CLI exit 1), which is the ruling.
  //
  // Scope is ONE named form (`on mount {` / `on dismount {`) and the complement
  // is deliberately refused — bare calls (S368 ruling + a MEASURED typestate
  // false-positive class), control flow (already `E-CONTROL-FLOW-IN-MARKUP` at
  // this locus), bare writes (the sibling Info lint's own deprecation cycle),
  // and prose (must keep compiling). See the module header for the evidence.
  // ⚠ NO `try`/`catch` HERE, AND THE ASYMMETRY WITH 2.5 / 2.5b IS THE POINT.
  // Both siblings above swallow a throw and log it only under `--verbose`. That
  // is CORRECT for a WARNING: a crashing advisory should not take down a compile
  // that would otherwise succeed, and the worst case is a lost hint. Invert the
  // severity and the direction inverts with it. This is an ERROR GATE, so a
  // swallowed throw means a file that SHOULD be refused compiles at EXIT 0 with
  // nothing anywhere in the output saying the gate never ran — fail-OPEN, and
  // the exact silent-success mode this diagnostic exists to close, reintroduced
  // one layer up. A `--verbose`-only log is not a report; the default invocation
  // is silent and green.
  //
  // The codebase's own convention already splits on severity and this follows
  // it: the two ERROR-severity lint stages downstream — `LINT-TRY-CATCH` (3.007)
  // and `REJECT-ASYNC-AWAIT` (3.008, which fires `E-ASYNC-NOT-IN-SCRML` at
  // severity error) — both run bare through `stage()`, and `stage()` itself does
  // not catch. 2.5c was following the wrong sibling.
  //
  // Catching and re-emitting the throw under this pass's OWN code was rejected:
  // the code would then mean two unrelated things ("you wrote a lifecycle
  // statement" / "the scanner broke"), the same catalog incoherence the module
  // header argues against for reusing `E-STATE-BLOCK-BARE-WRITE-DECL`, and the
  // corpus differential would report it as newly firing on a file that contains
  // no such statement.
  //
  // `collectErrors("BS-LINT", …)` is unchanged, so the `stage:` line on an
  // emitted diagnostic is byte-identical; `BS-LINT-STMT-FORM` is a
  // `--verbose` / `--debug-perf` timing label only.
  const _runEStateBlockStatementForm = seams.pick("BS-LINT-STMT-FORM", runEStateBlockStatementForm);
  const stateBlockStmtDiags = stage("BS-LINT-STMT-FORM", () =>
    _runEStateBlockStatementForm(bsResults));
  for (const d of stateBlockStmtDiags) {
    collectErrors("BS-LINT", [d], d.filePath || null);
  }

  // Stage 3: TAB (per-file)
  // When selfHostModules.buildAST is provided (or stageOverrides names the stage), the validated stage seam (pipeline-seam.ts) substitutes it.
  // The self-hosted buildAST bundles its own tokenizer, so no tokenizer override is needed.
  //
  // (S449: the `--parser=scrml-native` full-pipeline routing that branched here
  // is retired — the native parser is a frozen component of impl#1, reached only
  // at its fixed internal call sites.)
  const _tabEntry = seams.pick("TAB", buildAST);
  const _buildAST = selfHostModules?.buildAST
    ? (bsResult) => _tabEntry(bsResult)
    : (bsResult) => _tabEntry(bsResult, selfHostModules?.tokenizer ?? null);
  const tabResults = [];
  // Keep bsResult alongside tabResult for the Gauntlet Phase 1 check pass
  // (some diagnostics need to inspect the raw block tree before TAB drops
  // stray top-level text blocks — e.g. `use` / `export` at file preamble).
  const bsByTab = new Map();
  for (let i = 0; i < bsResults.length; i++) {
    const bsResult = bsResults[i];
    const result = stage("TAB", () => _buildAST(bsResult));
    // s432 F3 — register the tree (connection values + unquoted-value fragment
    // attributes) BEFORE its errors are collected: `--verbose` echoes each
    // collected message immediately.
    if (_secretRedactor && result && result.ast) _secretRedactor.addAst(result.ast);
    collectErrors("TAB", result.errors, result.filePath || bsResult.filePath);
    // §42.2.2a / §55.1 / §63 (S462) — W-IS-SOME-DEPRECATED, one per `is some` spelling the
    // builder's token streams saw, each confirmed against this file's source text.
    {
      const _fp = result.filePath || bsResult.filePath;
      if (Array.isArray(result.legacyIsSomeSites) && result.legacyIsSomeSites.length > 0) {
        collectErrors("TAB", isSomeDeprecationDiagnostics(_fp, sourceByFile.get(_fp), result.legacyIsSomeSites), _fp);
      }
    }
    // §21.3.1 `import:host` gate — placement (E-IMPORT-003), host-tag
    // (E-IMPORT-009) and the §22.13 manifest allow-list (E-IMPORT-008). Shared
    // by both front-ends, run before any later stage consumes the AST.
    {
      const _fp = result.filePath || bsResult.filePath;
      // Fast path: the gate walks the whole AST, so skip a file whose source
      // does not contain the substring `import` at all. That test is a strict
      // SUPERSET of every form either parser accepts — each one needs the
      // `import` keyword spelled out, with anything (comments, newlines) after
      // it — so it can only cost a walk, never skip a real `import:host`. (A
      // narrower `import\s*:` test was a bypass: `import /* c */ :host`.)
      const _src = sourceByFile.get(_fp);
      if (typeof _src !== "string" || _src.includes("import")) {
        collectErrors("TAB", validateHostImports(result.ast, _fp, hostImportCaps.byFile.get(_fp) || null), _fp);
      }
    }
    // issue #12 blast radius — a `?{}` SQL block inside a CONCISE / curried arrow
    // body (`(x) => ?{...}`, `(a)=>(b)=>{?{...}}`, `.map(x => ?{...})`) leaks as the
    // generic E-CODEGEN-INVALID-LOGIC (and, when the fn does not escalate to server,
    // into the CLIENT bundle — emit-server.ts never runs). Diagnose precisely here,
    // parser-agnostic + escalation-independent. BRACED-body arrows stay with the
    // emit-server.ts E-SQL-009 site (the concise gate keeps the two disjoint).
    collectErrors("CG", detectSqlInConciseArrowBody(result.ast, result.filePath || bsResult.filePath), result.filePath || bsResult.filePath);
    // §7.2.1 / §21.3.2 (S430 P1 + P4) — E-CLASS-NOT-IN-SCRML /
    // E-DYNAMIC-IMPORT-NOT-IN-SCRML are decided on the NATIVE parser's tree
    // (native-walker/forbidden-js-native.ts): the native parser runs over the
    // file for THIS family only (every other native code is discarded), and
    // attribute expressions are scanned the same way.
    {
      const _fp = result.filePath || bsResult.filePath;
      const _src = sourceByFile.get(_fp) ?? "";
      const _fj = stage("REJECT-CLASS-DYNAMIC-IMPORT", () => forbiddenJsDiagnosticsForDefault(_fp, _src, result.ast));
      collectErrors("TAB", _fj.diagnostics, _fp);
      if (verbose && (_fj.fallbackUsed > 0 || _fj.nativeFailed)) {
        log(`  [TAB] ${_fp}: E-CLASS/E-DYNAMIC-IMPORT native fallback — ${_fj.nativeFailed ? "native parse threw" : `${_fj.fallbackUsed} statement(s)`}`);
      }
    }
    // Attach source text for library-mode codegen (export-decl span extraction)
    if (result.filePath && sourceByFile.has(result.filePath)) {
      result._sourceText = sourceByFile.get(result.filePath);
    }
    tabResults.push(result);
    bsByTab.set(result, bsResult);
    // s430-dev-db-stub F4 — connection values straight from the tree.
    if (_secretRedactor) _secretRedactor.addAst(result.ast);
    if (verbose) log(`  [TAB] ${result.filePath}: ${result.ast?.nodes?.length ?? 0} nodes`);
  }

  // Stage 3.004 (PRECG): pipeline-agnostic post-AST pre-codegen derivations.
  // Relocated S115 (DD #27 / F5 + F6 / Pivot 2) out of `ast-builder.js`'s
  // TAB-time FileAST assembly. Two pure passes run here so the M5 native
  // parser does not have to learn codegen-optimizer caches or program-config
  // extraction — whatever pipeline produced the AST, these passes run against
  // its top-level node stream:
  //   - `computePGOFlags` → the 4 PGO has* flags (hasResetExpr /
  //     hasEqualityExpr / hasChunkedMarkupTag / hasForStmt) consumed by
  //     `codegen/emit-client.ts:detectRuntimeChunks`.
  //   - `computeProgramConfig` → `authConfig` / `middlewareConfig` consumed by
  //     route-inference.ts (RI), auth-graph.ts (AG) and codegen.
  //   - `computeFileShape` → `fileShape`, the §21.5 / §38.12.6 / §40.8 file-shape
  //     classification consumed by W5a below, tool-program.ts and codegen. Lands
  //     here rather than in the TAB for the same reason as the other two: the
  //     within-node parity canary compares live-vs-native FileASTs field by
  //     field, so a TAB-only field is 1,012 new MISSING-FIELD divergences (one
  //     per corpus file — measured, not estimated). Stamped at this seam, both
  //     pipelines carry it and no native mirror can drift.
  // Both passes MUTATE the FileAST (`tabResult.ast`) with the same field
  // names the original TAB-time computation used — every downstream consumer
  // reads the identical `fileAST.has*` / `fileAST.authConfig` /
  // `fileAST.middlewareConfig` slots, so no consumer changes. Runs after the
  // whole TAB loop and before GCP1 / RI / AG / CG — earliest post-AST seam.
  //
  // The pass body lives in `precg.ts` (`runPRECG`) so the stage has a named, substitutable entry
  // (s430-stage-swap); it was moved there verbatim.
  // S445 item 1 (§4.12) — the implied application ancestor is a BUILD fact:
  // when an application program exists, every `<program>` in a route file is
  // nested. Decided ONCE here, over the whole parsed set, before PRECG reads any
  // program role (program-role.ts). The route-file classifier is route
  // inference's own build-root rule (`programRoleBuildFacts`) — swap it there, not here.
  // §40.8 — the application's entry file paths (S480; the endpoint preflight's
  // Access-Control-Max-Age comes from the entry `<program>`), handed to codegen.
  let _appEntryFilePaths = null;
  const _endpointGivenRoot = typeof options.buildRoot === "string" && options.buildRoot !== ""
    ? resolve(options.buildRoot)
    : undefined;
  {
    const _asts = tabResults.map((r) => r?.ast).filter(Boolean);
    stampImpliedProgramAncestors(_asts, programRoleBuildFacts(_asts, _endpointGivenRoot));
  }
  const _runPRECG = seams.pick("PRECG", runPRECG);
  for (const tabResult of tabResults) {
    const fileAST = tabResult?.ast;
    if (!fileAST) continue;
    stage("PRECG", () => _runPRECG(fileAST));
  }

  // ---------------------------------------------------------------------------
  // W5a (g-library-mode-sql-no-db-context, ss23) — auto-detect-library.
  //
  // SPEC §21.5: a `.scrml` file with NO `<program>` root whose top-level
  // content is exclusively declarations (it `export`s functions/types/consts)
  // is a pure-fn / library module — "library files, not pages". Such a file
  // SHALL compile in library mode (emit an importable ES module `<base>.js`,
  // no HTML, no browser client bundle, no runtime chunk) WITHOUT requiring the
  // explicit `--mode library` flag.
  //
  // The library shaping itself already exists (S145
  // library-mode-suppress-body-escalated-server-js / SPEC §12.6); W5a just
  // SETS the build-wide `mode` the existing codegen + write path already
  // honors. `mode` is build-wide (it drives both codegen/index.ts:runCG and
  // the api.js write loop), so we flip it iff EVERY input file is a pure-fn
  // module: a mixed build (any page / any `<program>`) stays browser. A bare
  // markup fragment with no exports is NOT a library (it has nothing to import)
  // — auto-detect keys on the §21.5 shape (no <program> + has exports).
  //
  // Guards:
  //   - fires only when `mode` was NOT passed explicitly (`_modeWasExplicit`);
  //     an explicit `mode:` (browser or library) is authoritative.
  //   - requires at least one input file (an empty build is left as 'browser').
  if (!_modeWasExplicit && mode === 'browser' && tabResults.length > 0) {
    const allPureFnModules = tabResults.every((tabResult) => {
      const fileAST = tabResult?.ast;
      if (!fileAST) return false;
      // §21.5 pure-fn-module shape: `"pure-module"` file shape AND at least one
      // export (the export is what separates an importable library from a bare
      // declaration fragment with nothing to import).
      //
      // ⛑ This block used to HAND-COPY the `isPureModuleFile` predicate out of
      // ast-builder.js — its own comment said so ("Mirrors the
      // `isPureModuleFile` predicate in ast-builder.js"), which is what a copy
      // says right up until the original changes. It did not know about
      // `"pure-channel"` and would have gone on not knowing. It now READS the
      // classification `computeFileShape` stamped at the PRECG seam a few lines
      // above, so there is nothing left to keep in sync.
      //
      // The `?? classifyFileShape(...)` fallback closes an asymmetry rather than
      // fixing a live bug: this was the one migrated site reading the field bare
      // while `tool-program.ts` and `codegen/index.ts` both fall back. Because
      // `isLibraryShape(undefined, exports)` returns false, an unstamped AST
      // would silently degrade library auto-detect to `mode: 'browser'` — an
      // EMIT-SHAPE change carrying no diagnostic. The PRECG loop above runs
      // unconditionally over every `tabResult` today, so this cannot fire; it is
      // insurance against that loop being reordered or made conditional, which
      // is exactly the change nobody would think to re-verify here.
      const shape =
        fileAST.fileShape ??
        classifyFileShape(fileAST.nodes ?? [], fileAST.hasProgramRoot === true, programRoleOptionsOf(fileAST));
      return isLibraryShape(shape, fileAST.exports ?? []);
    });
    if (allPureFnModules) {
      mode = 'library';
      if (verbose) {
        log(`  [MODE] auto-detected library mode (no <program>, exports-bearing pure-fn module — SPEC §21.5)`);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // MCP V0 Sub-unit D — `<program mcp>` auto-activation pass.
  //
  // After PRECG has stamped each fileAST with mcpConfig (null when the file's
  // <program> markup lacks `mcp=`, an McpConfig {mode} when present), scan
  // every fileAST and decide whether the build is in MCP-enabled mode.
  //
  // Activation rule: if ANY fileAST has a non-null mcpConfig, the entire
  // build is MCP-enabled and emitPerRoute is auto-flipped on (so the four
  // descriptor sidecars + chunks.json reach disk; see SCOPING §3 Sub-unit A
  // gating). The "mode" wins is "always" > "dev-only" (if any fileAST asks
  // for "always", the boot in _server.js is unconditional; otherwise it
  // runtime-gates on NODE_ENV).
  //
  // The decision is single-program in practice today (typical scrml apps
  // have one top-level <program>); the fold-across-files shape future-proofs
  // for the multi-<program> / nested-<program> §43 case.
  //
  // When mcpAutoActivated && !_emitPerRouteOpt, surface an info log line so
  // adopters running with --verbose can see emitPerRoute was wired
  // implicitly — fewer footguns than a silent auto-flip per SCOPING risk 1.
  // ---------------------------------------------------------------------------
  let anyMcpMode = null;
  for (const tabResult of tabResults) {
    const fileAST = tabResult?.ast;
    if (!fileAST?.mcpConfig) continue;
    const m = fileAST.mcpConfig.mode;
    if (m === "always") {
      anyMcpMode = "always";
      break; // "always" wins; no need to keep folding.
    }
    if (anyMcpMode === null) anyMcpMode = m;
  }
  if (anyMcpMode !== null) {
    mcpAutoActivated = true;
    mcpMode = anyMcpMode;
    if (!emitPerRoute) {
      emitPerRoute = true;
      if (verbose) {
        log(`  [MCP] <program mcp> detected — auto-flipping --emit-per-route ON (mode: ${mcpMode})`);
      }
    } else if (verbose) {
      log(`  [MCP] <program mcp> detected (mode: ${mcpMode}); --emit-per-route already set`);
    }
  }

  // Stage 3.005 (GCP1): Gauntlet Phase 1 checks (§21, §41, §7.6) — runs before NR.
  // Post-TAB checks that catch spec-violating declarations silently accepted
  // by the main pipeline. Emits E-IMPORT-001, E-IMPORT-003, E-SCOPE-010,
  // E-USE-001, E-USE-002, E-USE-005. Cross-file / npm-style E-IMPORT-005 is
  // enforced in module-resolver.js instead (it needs the resolved graph).
  const _runGauntletPhase1Checks = seams.pick("GCP1", runGauntletPhase1Checks);
  for (const tabResult of tabResults) {
    const bsResult = bsByTab.get(tabResult);
    const checkErrors = stage("GCP1", () => _runGauntletPhase1Checks(bsResult, tabResult));
    collectErrors("GCP1", checkErrors);
  }

  // Stage 3.006 (GCP3): Gauntlet Phase 3 equality checks (§45) — runs before NR.
  // Post-TAB checks that catch equality-operator misuses silently accepted by
  // the main pipeline. Emits E-EQ-001, E-EQ-002, E-EQ-003, E-EQ-004,
  // E-SYNTAX-042, W-EQ-001. Repros live under
  //   samples/compilation-tests/gauntlet-s19-phase3-operators/
  // (triage: docs/changes/gauntlet-s19/phase3-bugs.md Cat A1–A8).
  const _runGauntletPhase3EqChecks = seams.pick("GCP3", runGauntletPhase3EqChecks);
  for (const tabResult of tabResults) {
    const checkErrors = stage("GCP3", () => _runGauntletPhase3EqChecks(tabResult));
    collectErrors("GCP3", checkErrors);
  }

  // Stage 3.007 (LINT-TRY-CATCH): W-TRY-CATCH-IN-SCRML-SOURCE — Phase 3a
  // regression guard. scrml's error model (§19.1) is values-not-exceptions:
  // there is NO try/catch and there are NO exceptions. Fires a warning on
  // every `try-stmt` AST node in scrml source so the safeCall / safeCallAsync
  // migration cannot silently regress. Runs post-TAB / post-Gauntlet so no
  // type-system or scope dependency is needed.
  const _runTryCatchLint = seams.pick("LINT-TRY-CATCH", runTryCatchLint);
  for (const tabResult of tabResults) {
    const tryCatchDiags = stage("LINT-TRY-CATCH", () => _runTryCatchLint(tabResult.ast));
    collectErrors("LINT-TRY-CATCH", tryCatchDiags);
  }

  // Stage 3.008 (REJECT-ASYNC-AWAIT): §19.9.8 language-wide standing rule —
  // scrml has NO `async`/`await`. Fires the three HARD codes on user source,
  // matching the native parser: E-ASYNC-NOT-IN-SCRML (`async function`/`fn`/
  // `() =>`), E-AWAIT-NOT-IN-SCRML (an `await` expr), E-FOR-AWAIT-NOT-IN-SCRML
  // (`for await ... of`). Two carve-outs are LOAD-BEARING: (1) §13.1 stdlib —
  // a `scrml:*` file's `async function` still compiles (Promise<T> signal to
  // the §13.2.1 auto-await classifier) and its boundary `await` is exempt;
  // (2) §19.9.8 JS-host boundary — `^{}` meta + `_{}` foreign subtrees are not
  // entered (`await import(...)` there is host JS). Runs post-LINT-TRY-CATCH,
  // before MOD/SYM, so `await p` surfaces the named code rather than a generic
  // E-SCOPE-001/E-CODEGEN-INVALID-LOGIC. (Migration 2026-07 — reverses the S89
  // Q5 `I-ASYNC-USER-SOURCE` info nudge; bryan-ratified §19.9.8 + user-voice
  // "no colored functions" are normative stated intent.)
  const _runAsyncAwaitReject = seams.pick("REJECT-ASYNC-AWAIT", runAsyncAwaitReject);
  for (const tabResult of tabResults) {
    const asyncDiags = stage("REJECT-ASYNC-AWAIT", () => _runAsyncAwaitReject(tabResult.ast));
    collectErrors("REJECT-ASYNC-AWAIT", asyncDiags);
  }

  // §19.16.3 (S430 P3 stage 1) — structural `defer` restrictions:
  // E-DEFER-OUTSIDE-FUNCTION / E-DEFER-NESTED / E-DEFER-CONTROL-FLOW. Runs on the
  // live-shaped AST so the live and native front-ends share one checker.
  for (const tabResult of tabResults) {
    const deferDiags = stage("DEFER-CHECKS", () => runDeferChecks(tabResult.ast));
    collectErrors("DEFER-CHECKS", deferDiags);
  }

  // §19.10.4 (S450) — `transaction { }` placement + exits: E-ERROR-001 (in a
  // non-`!` function), E-ERROR-007 (nested), E-TRANSACTION-CONTROL-FLOW (a
  // `return` / `break` / `continue` / `yield` leaving the block in a function).
  for (const tabResult of tabResults) {
    const txnDiags = stage("TRANSACTION-CHECKS", () => runTransactionChecks(tabResult.ast));
    collectErrors("TRANSACTION-CHECKS", txnDiags);
  }

  // §7.3.3 (S430 round 5) — a block binds each name once: a `let`/`const`/`lin`/
  // `function` redeclaring a same-block binding or a parameter is
  // E-SCOPE-REDECLARE (before this it failed at codegen as an unexplained
  // E-CODEGEN-INVALID-LOGIC — and a `defer` made it silently legal).
  for (const tabResult of tabResults) {
    const redeclDiags = stage("SCOPE-REDECLARE", () => runRedeclareChecks(tabResult.ast));
    collectErrors("SCOPE-REDECLARE", redeclDiags);
  }

  // §47.1.1 (S439 #7 + S440 #9, security) — the `_scrml_` identifier prefix is
  // RESERVED for compiler/runtime names: a user-authored program may neither
  // declare nor reference one (E-NAME-COLLIDES-RESERVED-PREFIX). Without it an
  // author's `_scrml_sql.unsafe(...)` reached the raw driver handle around every
  // `?{}`-lowering floor. Runs HERE, on each file's author tree exactly once,
  // because the compiler later re-runs buildAST on text it synthesizes (which
  // legitimately carries `_scrml_` names). stdlib/ source is exempt by path.
  for (const tabResult of tabResults) {
    const prefixDiags = stage("RESERVED-PREFIX", () => runReservedPrefixCheck(tabResult.ast));
    collectErrors("RESERVED-PREFIX", prefixDiags);
  }

  // Stage 3.1: Module Resolution
  // When selfHostModules.resolveModules is provided (or stageOverrides names the stage), the validated stage seam (pipeline-seam.ts) substitutes it.
  const _resolveModules = seams.pick("MOD", resolveModules);
  const moduleResult = stage("MOD", () => _resolveModules(tabResults));
  collectErrors("MOD", moduleResult.errors);

  // §61.2 / §61.7 (ruling:user-voice-scrml.md-S480-four-recs item 1) — the two
  // `<endpoint>` rules that need the whole build: an endpoint in a file that is not
  // the application's entry (E-STRUCTURAL-ELEMENT-MISPLACED), and two endpoints at
  // one path and method in any files of the app (E-ENDPOINT-ROUTE-DUPLICATE). The
  // entry is route inference's build-root rule (the implied ancestor's, above) less
  // every file another file of the build imports — read from the import graph just
  // built (#1998 review r1 F3: §61.2 "a route belongs to the served program, not to an
  // imported module").
  {
    const _asts = tabResults.map((r) => r?.ast).filter(Boolean);
    const _imported = importedFilePaths(moduleResult.importGraph);
    collectErrors("ENDPOINT-RULES", stage("ENDPOINT-RULES", () => checkEndpointProgramRules(_asts, _endpointGivenRoot, _imported)));
    _appEntryFilePaths = [...endpointEntryFiles(_asts, _endpointGivenRoot, _imported)].map((f) => f.filePath);
  }
  if (verbose) {
    const importCount = [...moduleResult.importGraph.values()].reduce((n, e) => n + e.imports.length, 0);
    const exportCount = [...moduleResult.exportRegistry.values()].reduce((n, e) => n + e.size, 0);
    log(`  [MOD] ${importCount} import(s), ${exportCount} export(s), order: ${moduleResult.compilationOrder.map(p => basename(p)).join(" -> ")}`);
  }

  // ---------------------------------------------------------------------------
  // Stage 3.105 (STDLIB-EXPORT-SEED): augment exportRegistry with stdlib metadata
  //
  // S89 §13.2 Sub-Phase B Step 3 (2026-05-13). The auto-await classifier
  // (§13.2.1) needs to know whether `safeCallAsync` (and other stdlib exports)
  // declare `async function` to decide whether to emit `await` at call sites.
  // The stdlib `.scrml` source files declare the API surface canonically; the
  // runtime is the hand-written JS shim at `compiler/runtime/stdlib/<name>.js`
  // (bundled separately, not compiled). Auto-gathering stdlib `.scrml` files
  // through the FULL pipeline triggers SYM/TS host-global errors (TextEncoder,
  // Bun, etc.) because the stubs reference Bun built-ins.
  //
  // This pass parses each stdlib module's `.scrml` source TAB-only, extracts
  // the export-decl shape, and seeds `moduleResult.exportRegistry` for the
  // absolute stdlib file path. Downstream codegen (scheduling.ts /
  // emit-functions.ts) consults the registry via `isPromiseReturningStdlibFn`
  // to drive the auto-await classifier. SYM / TS / CG see no stdlib AST.
  //
  // Cost: O(N stdlib modules referenced) TAB passes per compile; only runs
  // for modules that the user actually imports (no eager full-stdlib scan).
  // Cached: each stdlib module is parsed at most once per `compileScrml` call.
  // ---------------------------------------------------------------------------
  // S462 — the ONE reader of a stdlib module's `.scrml` source: a TAB-only parse,
  // cached per compile. The STDLIB-EXPORT-SEED stage reads its export list
  // (names + kinds, E-IMPORT-004); the importedTypes seeder below reads its
  // type declarations (§53.14.6). Returns the TAB AST, or null when the file
  // is missing or does not parse (errors swallowed — a registry-seed reader,
  // not a diagnostic surface).
  const _stdlibAstCache = new Map();
  function stdlibModuleAst(absPath) {
    const key = absPath;
    if (_stdlibAstCache.has(key)) return _stdlibAstCache.get(key);
    let out = null;
    if (existsSync(absPath)) {
      try {
        const src = readFileSync(absPath, "utf8");
        const tabResult = buildAST(splitBlocks(absPath, src));
        if (tabResult && tabResult.ast) out = tabResult.ast;
      } catch {
        out = null;
      }
    }
    _stdlibAstCache.set(key, out);
    return out;
  }

  stage("STDLIB-EXPORT-SEED", () => {
    // Collect unique stdlib import absolute paths from the import graph.
    const stdlibPaths = new Set();
    // jwt-auth-bypass (2026-07-11, HIGH) — the subset of stdlibPaths reached via
    // a SERVER-ONLY `scrml:*` import (`scrml:auth` / `scrml:crypto` / … and their
    // submodules). A re-export in one of these modules that cannot be resolved to
    // a terminal {kind, isAsync} MUST fail CLOSED (default async), never fail open
    // to sync — see the `_resolveStdlibExport` backstop below.
    const serverOnlyStdlibPaths = new Set();
    for (const [, entry] of moduleResult.importGraph) {
      for (const imp of entry.imports) {
        if (imp.source && imp.source.startsWith("scrml:") && imp.absSource && imp.absSource.endsWith(".scrml")) {
          stdlibPaths.add(imp.absSource);
          if (isServerOnlyScrmlModuleSource(imp.source)) {
            serverOnlyStdlibPaths.add(imp.absSource);
          }
        }
      }
      // S462 Q19 — a named `export { … } from "scrml:…"` is judged against the same
      // export table (validateStdlibImports), so its module is read here too.
      for (const exp of entry.exports ?? []) {
        if (exp && !exp.isReExportAll && typeof exp.reExportSpecifier === "string" &&
            exp.reExportSpecifier.startsWith("scrml:") && exp.reExportSource && exp.reExportSource.endsWith(".scrml")) {
          stdlibPaths.add(exp.reExportSource);
          if (isServerOnlyScrmlModuleSource(exp.reExportSpecifier)) serverOnlyStdlibPaths.add(exp.reExportSource);
        }
      }
    }
    if (stdlibPaths.size === 0) return null;

    // TAB-only parse cache — a stdlib file (and any re-export source it points
    // at) is parsed at most once per compile. Returns the file's export-decl
    // array, or null on missing-file / parse-failure (errors swallowed — this
    // is a best-effort registry-seed pass, not a diagnostic surface).
    function _parseStdlibExports(absPath) {
      const ast = stdlibModuleAst(absPath);
      return ast ? (ast.exports || []) : null;
    }

    // Issue #26 (P0 auth-bypass) — resolve a re-export chain to its TERMINAL
    // {kind, isAsync}. `scrml:auth` (index.scrml) re-exports the password/JWT
    // surfaces via `export { verifyPassword, hashPassword } from './password.scrml'`.
    // Pre-fix, the seed recorded such a name as an opaque `kind: "re-export"`
    // entry with NO `isAsync`, so `isPromiseReturningStdlibFn` (which demands
    // `kind` ∈ {function, fn} AND `isAsync === true`) mis-classified it as sync.
    // The compiler then left the `async` call UNAWAITED in server-fn bodies —
    // a truthy `Promise` accepted every password (auth bypass) and a
    // `${hashPassword(...)}` INSERT stored a stringified Promise. Chasing the
    // `reExportSource` (honoring `renames` for `export { x as y }`) recovers the
    // real function kind + async modifier declared at the source. Depth-capped
    // so a pathological / cyclic re-export chain cannot loop.
    function _resolveStdlibExport(absPath, localName, depth) {
      if (depth > 8) return null;
      const exports = _parseStdlibExports(absPath);
      if (!exports) return null;
      for (const exp of exports) {
        if (!exp.exportedName) continue;
        if (exp.exportKind === "re-export" && exp.reExportSource) {
          // Match the requested name against this re-export's exported names,
          // resolving `as`-renames to the SOURCE local name.
          let sourceLocal = null;
          if (Array.isArray(exp.renames)) {
            const hit = exp.renames.find(r => r && r.exported === localName);
            if (hit) sourceLocal = hit.local ?? hit.exported;
          } else {
            const namesList = exp.exportedName.split(",").map(s => s.trim()).filter(Boolean);
            if (namesList.includes(localName)) sourceLocal = localName;
          }
          if (sourceLocal == null) continue;
          const srcAbs = resolve(dirname(absPath), exp.reExportSource);
          return _resolveStdlibExport(srcAbs, sourceLocal, depth + 1);
        }
        const namesList = exp.exportedName.split(",").map(s => s.trim()).filter(Boolean);
        if (namesList.includes(localName)) {
          return {
            kind: exp.exportKind || "unknown",
            isAsync: !!exp.isAsync,
            typeKind: exp.exportKind === "type" ? _stdlibTypeKind(absPath, localName) : null,
          };
        }
      }
      return null;
    }

    // S462 — the declared kind (`enum` / `struct` / …) of a type a stdlib module
    // declares itself, or null. Codegen erases a non-enum stdlib type from an
    // emitted ES import: it has no run-time value, so the shim exports nothing.
    function _stdlibTypeKind(absPath, typeName) {
      const decl = (stdlibModuleAst(absPath)?.typeDecls ?? []).find(t => t && t.name === typeName);
      return decl && typeof decl.typeKind === "string" ? decl.typeKind : null;
    }

    // S462 — the exported-name set of each stdlib module read here, for the
    // E-IMPORT-004 check below (null = the source could not be read).
    const stdlibNameSets = new Map();
    const _exportedNamesOf = (astExports) => {
      const set = new Set();
      for (const exp of astExports) {
        if (!exp.exportedName) continue;
        for (const n of exp.exportedName.split(",").map(s => s.trim()).filter(Boolean)) set.add(n);
      }
      return set;
    };

    for (const absPath of stdlibPaths) {
      if (moduleResult.exportRegistry.has(absPath)) continue; // already seeded (re-export inheritance)
      const astExports = _parseStdlibExports(absPath);
      stdlibNameSets.set(absPath, astExports ? _exportedNamesOf(astExports) : null);
      if (!astExports) continue;
      // Build the per-name value map from the stdlib file's exports.
      const names = new Map();
      for (const exp of astExports) {
        if (!exp.exportedName) continue;
        // Handle comma-separated names per the buildImportGraph convention.
        const namesList = exp.exportedName.split(",").map(s => s.trim()).filter(Boolean);
        for (const name of namesList) {
          let kind = exp.exportKind || "unknown";
          let isAsync = !!exp.isAsync;
          let typeKind = kind === "type" ? _stdlibTypeKind(absPath, name) : null;
          // Re-export: chase the source module for the terminal kind + async
          // modifier so the auto-await classifier sees through it (Issue #26).
          if (exp.exportKind === "re-export" && exp.reExportSource) {
            let sourceLocal = name;
            if (Array.isArray(exp.renames)) {
              const hit = exp.renames.find(r => r && r.exported === name);
              if (hit) sourceLocal = hit.local ?? hit.exported;
            }
            const srcAbs = resolve(dirname(absPath), exp.reExportSource);
            const resolved = _resolveStdlibExport(srcAbs, sourceLocal, 1);
            if (resolved) {
              kind = resolved.kind;
              isAsync = resolved.isAsync;
              typeKind = resolved.typeKind ?? null;
            } else if (serverOnlyStdlibPaths.has(absPath)) {
              // jwt-auth-bypass (2026-07-11, HIGH) — FAIL CLOSED. The re-export
              // could NOT be resolved to a terminal {kind, isAsync} (missing /
              // unparseable source, a name-not-found, or a splitter regression
              // that dropped the source export). This re-export lives in a
              // SERVER-ONLY `scrml:*` module, so silently defaulting to sync
              // (isAsync:false) is the FAIL-OPEN that leaks an un-awaited Promise
              // from a server-only auth/crypto call → the accept-all auth bypass
              // (issue #26 class). Default to async (`function` + isAsync:true) so
              // emit-server AWAITS the call. Awaiting a non-Promise is a harmless
              // no-op (`await x` ⟶ x); NOT awaiting a Promise is the vulnerability.
              // A hard E-STDLIB-SEED diagnostic would also close it, but a robust
              // silent fail-closed keeps a transient stdlib parse hiccup from
              // breaking the build while never leaking the Promise.
              kind = "function";
              isAsync = true;
              allErrors.push({
                stage: "STDLIB-EXPORT-SEED",
                code: "W-STDLIB-SEED-FAILCLOSED",
                severity: "warning",
                message:
                  `W-STDLIB-SEED-FAILCLOSED: server-only re-export \`${name}\` ` +
                  `(re-exported from \`${exp.reExportSource}\` in ${absPath}) could not ` +
                  `be resolved to a terminal {kind, isAsync}. Defaulting to async ` +
                  `(fail-closed) so the server auto-await classifier awaits it — an ` +
                  `un-awaited Promise from a server-only call is the issue #26 auth-` +
                  `bypass class. Check the re-export source module compiles cleanly.`,
              });
            }
          }
          let category;
          if (kind === "channel") category = "channel";
          else if (kind === "type") category = "type";
          else if (kind === "function" || kind === "fn") category = "function";
          else if (kind === "const") category = "const";
          else category = "other";
          const isComponent = kind === "const" && name.length > 0 &&
            name[0] >= "A" && name[0] <= "Z";
          names.set(name, {
            kind,
            category,
            isComponent,
            ...(isAsync ? { isAsync: true } : {}),
            ...(typeKind ? { typeKind } : {}),
          });
        }
      }
      if (names.size > 0) {
        moduleResult.exportRegistry.set(absPath, names);
      }
    }

    // S462 P0 — a user module's re-export of a stdlib name inherits the stdlib
    // entry (isAsync, kind, …) now that the stdlib modules are seeded; MOD's
    // buildExportRegistry ran before they were, so it could not resolve it.
    inheritStdlibReExports(moduleResult.importGraph, moduleResult.exportRegistry);

    // S462 — §21.3 / §41.3.1: a `scrml:` import of a name the stdlib module does
    // not export is E-IMPORT-004, judged against the names this seed just read
    // (one reader). The hint scan of the other stdlib modules runs only when a
    // name is missing.
    let _exporters = null;
    const exportersOf = (name) => {
      if (_exporters === null) {
        _exporters = new Map();
        for (const { specifier, absPath } of listStdlibModules()) {
          const exps = _parseStdlibExports(absPath);
          if (!exps) continue;
          for (const n of _exportedNamesOf(exps)) {
            if (!_exporters.has(n)) _exporters.set(n, []);
            _exporters.get(n).push(specifier);
          }
        }
      }
      return _exporters.get(name) ?? [];
    };
    collectErrors(
      "MOD",
      validateStdlibImports(moduleResult.importGraph, (p) => stdlibNameSets.get(p), exportersOf),
    );
    return null;
  });

  // Stage 3.05 (NR): Name Resolution — SHADOW MODE in P1 per SPEC §15.15.6.
  // Walks every tag-bearing AST node and stamps resolvedKind/resolvedCategory.
  // Emits W-CASE-001 (lowercase user state-type shadowing HTML element) and
  // W-WHITESPACE-001 (whitespace after `<` in opener). Downstream stages still
  // route on the legacy `isComponent` discriminator in P1; the routing flip
  // moves to P2/P3.
  //
  // Why post-MOD instead of post-TAB: cross-file imported names need MOD's
  // exportRegistry to resolve. Same-file lookups would work pre-MOD too, but
  // a single post-MOD pass is simpler and well within the <5ms/file budget.
  const tabResultsForNR = tabResults
    .filter(r => r && r.ast)
    .map(r => ({ filePath: r.filePath, ast: r.ast }));
  const _runNRBatch = seams.pick("NR", runNRBatch);
  const nrResults = stage("NR", () => _runNRBatch(
    tabResultsForNR,
    moduleResult.exportRegistry,
    moduleResult.importGraph,
  ));
  for (const nr of nrResults) {
    // NR emits both warnings (W-CASE-001, W-WHITESPACE-001 — non-fatal, surface
    // in the warnings channel) and the fatal E-MARKUP-001 (SPEC §4.1 — unknown
    // HTML element name). Each diagnostic carries its own `severity`, which
    // collectErrors preserves; the final result partition routes E-MARKUP-001
    // (E- prefix / severity:"error") into result.errors and the W-* into
    // result.warnings.
    collectErrors("NR", nr.errors);
  }
  if (verbose) {
    let totalDiag = 0;
    for (const nr of nrResults) totalDiag += nr.errors.length;
    log(`  [NR] ${nrResults.length} file(s), ${totalDiag} diagnostic(s) (shadow mode)`);
  }

  // Stage 3.055 (TC): Tag Canonicalization — makes each markup node's SPELLING
  // agree with the classification NR just made. SPEC §4.3: "Casing is
  // irrelevant to resolution." A tag NR resolved to an HTML element by the
  // registry (`<Button>` -> html-builtin, case-insensitively per §15.15.2 step
  // 4) is rewritten to the canonical element name, so every downstream element
  // consumer — attribute allowlist, content model, SSR, emit — sees a real
  // element instead of a verbatim PascalCase tag it silently passes through.
  //
  // Tags NR resolved to a same-file declaration, an import, or a lifecycle type
  // are untouched (a registered `Button` component still beats `<button>`), and
  // so are unresolved tags (`<Widget/>` keeps firing E-COMPONENT-035 at VP-2).
  //
  // Why not inside NR: SPEC §15.15.6 — "NR SHALL NOT mutate any existing AST
  // field; it adds only the two advisory fields." TC owns the mutation instead,
  // and runs before SYM/CE/TS/CG so no consumer sees a half-normalized AST.
  // Emits no diagnostics.
  const _runTCBatch = seams.pick("TC", runTCBatch);
  const tcResults = stage("TC", () => _runTCBatch(tabResultsForNR));
  if (verbose) {
    let totalRewrites = 0;
    for (const tc of tcResults) totalRewrites += tc.rewrites.length;
    log(`  [TC] ${tcResults.length} file(s), ${totalRewrites} tag(s) canonicalized`);
  }

  // Stage 3.06 (SYM): Symbol Table — Phase A1b Step B1 foundational pass.
  // Walks every state-decl AST node and registers it into a per-scope state-cell
  // table. Constructs the scope tree (file / function / compound at B1; engine
  // and component scopes RESERVED for B14+/B17+). Mutates ASTs in place by
  // attaching `_record` to each state-decl and `_scope` to each scope-introducing
  // node + the FileAST root.
  //
  // B1 fires NO diagnostics — this is foundational infrastructure consumed by
  // B2-B22 (E-NAME-COLLIDES-STATE, @name resolution, validity-surface synthesis,
  // L21 walker, etc.). B2 onward populates SYMResult.errors[].
  //
  // Why post-NR rather than NR-extension: NR's responsibility is tag-bearing-
  // node classification (resolvedKind / resolvedCategory). State-cell scope
  // registration is a separate concern; folding into NR would muddle
  // separation. SYM consumes the same per-file AST NR produced; no MOD output
  // dependency at B1 (cross-file state-cell resolution lands in B4).
  // B4: passes moduleResult.exportRegistry so SYM can fire
  // E-IMPORT-PINNED-INVALID best-effort (Option A) on pinned imports of
  // function/fn/type/channel exports. const/let imports are accepted with
  // a documented B14 deferral (engine vs. arbitrary-const distinction is
  // not knowable today).
  const _runSYMBatch = seams.pick("SYM", runSYMBatch);
  const symResults = stage("SYM", () => _runSYMBatch(tabResultsForNR, moduleResult.exportRegistry));
  for (const sym of symResults) {
    collectErrors("SYM", sym.errors);
  }
  // §21.8 — the engines each file imports, by local name. The declaring file's records exist from here on.
  const importedEnginesByFile = new PathKeyedMap();
  const symFiles = new PathKeyedMap();
  for (const r of tabResultsForNR) if (r?.filePath) symFiles.set(r.filePath, r);
  const symFileOf = (p) => symFiles.get(p);
  for (const r of tabResultsForNR) {
    if (!r?.filePath || !r.ast) continue;
    const engines = resolveImportedEngines(r.filePath, moduleResult.importGraph, symFileOf);
    if (engines.size === 0) continue;
    importedEnginesByFile.set(r.filePath, engines);
    collectErrors("SYM", rejectImportedDerivedEngineWrites(
      r.ast, new Map([...engines].map(([local, e]) => [local, e.decl._record])), r.filePath));
  }
  if (verbose) {
    let totalRecords = 0;
    let totalScopes = 0;
    for (const sym of symResults) {
      totalRecords += sym.stats.totalRecords;
      totalScopes += sym.stats.totalScopes;
    }
    log(`  [SYM] ${symResults.length} file(s), ${totalRecords} state-cell record(s) across ${totalScopes} scope(s)`);
  }

  // Stage 3.2: CE — Component Expander (per-file)
  // Runs after TAB and Module Resolution, before BPP.
  // Builds a same-file component registry and replaces all isComponent: true
  // markup nodes with their expanded markup subtrees.
  // Phase 2: also resolves imported components via exportRegistry + fileASTMap.
  //
  // Build fileASTMap from tabResults BEFORE the CE loop — CE consumes ast.components
  // so the cross-file lookup must use the pre-CE AST.
  // PathKeyedMap: SET with the native `tabResult.filePath`, GET inside CE
  // (component-expander) with the posix `absSource` lookupKey — the boundary
  // bridges the two so cross-file COMPONENT expansion resolves on Windows (else
  // E-COMPONENT-035: the imported component's AST isn't found → survives CE).
  const fileASTMap = new PathKeyedMap();
  for (const tabResult of tabResults) {
    if (tabResult.filePath) {
      fileASTMap.set(tabResult.filePath, tabResult);
    }
  }

  const ceResults = [];
  const _runCE = seams.pick("CE", runCE);
  for (const tabResult of tabResults) {
    const result = stage("CE", () => _runCE({
      files: [tabResult],
      exportRegistry: moduleResult.exportRegistry,
      fileASTMap,
      importGraph: moduleResult.importGraph,
    }));
    collectErrors("CE", result.errors);
    // Re-attach source text for library-mode codegen (CE creates new file objects)
    for (const ceFile of result.files) {
      if (ceFile.filePath && sourceByFile.has(ceFile.filePath)) {
        ceFile._sourceText = sourceByFile.get(ceFile.filePath);
      }
    }
    ceResults.push(...result.files);
  }
  // §21.8 — an inlined component's `@phase` is the engine ITS file imports, on a page that imports none.
  {
    const engines = ceResults.filter((f) => f?.ast).map((f) => [f, enginesAfterExpansion(
      f.filePath, f.ast.nodes, f.componentOrigins ?? [], importedEnginesByFile, symFileOf)]);
    for (const [f, found] of engines) importedEnginesByFile.set(f.filePath, found);
  }

  // §67.6 (S462 md phase 2) — static `<md>` heading ids, page-wide, AFTER component expansion:
  // a component's `<md>` headings are lowered once per instance, so the file-wide dedupe
  // against author `id=`s and earlier headings runs again on the expanded tree.
  for (const ceFile of ceResults) {
    try { assignMdHeadingIds(ceFile?.ast?.nodes ?? ceFile?.nodes ?? []); } catch { /* ids stay as lowered */ }
  }

  // Stage 3.3 — Post-CE Validators (Unified Validation Bundle / W1)
  // VP-2 — post-CE invariant: residual `isComponent: true` becomes a hard
  //        E-COMPONENT-035 instead of a silent phantom DOM emission.
  // VP-3 — attribute interpolation: `${...}` in non-interpolating attribute
  //        values (e.g. `<channel name=>`) becomes E-CHANNEL-007.
  // VP-1 — attribute allowlist: unknown attributes on scrml-special elements
  //        (or an unrecognized value) emit W-ATTR-001 / W-ATTR-002 (warnings); an
  //        `auth=` on <program>/<page> outside the three literals is the ERROR
  //        E-AUTH-ATTR-INVALID (§52.13.2, S449).
  // Run all three on the post-CE AST set so downstream stages see consistent
  // diagnostics. Errors fail the run; warnings continue.
  const postCEResult = stage("VP-2", () => seams.pick("VP-2", runPostCEInvariant)({ files: ceResults }));
  collectErrors("VP-2", postCEResult.errors);

  const attrInterpResult = stage("VP-3", () => seams.pick("VP-3", runAttributeInterpolation)({ files: ceResults }));
  collectErrors("VP-3", attrInterpResult.errors);

  const attrAllowlistResult = stage("VP-1", () => seams.pick("VP-1", runAttributeAllowlist)({ files: ceResults }));
  collectErrors("VP-1", attrAllowlistResult.errors);

  // Stage 3.4: CSS-CONFLICT — the §65.2 flat-specificity conflict checker.
  // The styling analog of an exhaustive `match`: an UNCONDITIONAL same-property
  // overlap on a provably-shared element, between two component-scope `#{}`
  // selector rules at the same precedence level, is `E-STYLE-CONFLICT` (hard) —
  // scrml deletes specificity (§65.2), so the compiler refuses to silently pick
  // a winner. The fail-closed residue (unprovable pairs, dynamic markup, and the
  // program-level escape hatch) is the soft, non-blocking `W-STYLE-CONFLICT-POSSIBLE`.
  //
  // Runs on the POST-CE AST so `collectCssBlocks` tags component-scoped blocks
  // (`_componentScope`) reliably (E-COMPONENT-021 fixed). Implements the three
  // ratified Wave-1 calibration carve-outs (§65.2.4 R1–R3): R1 universal-`*` /
  // bare-root rules layer (no fire); R2 class×class base+modifier is soft in
  // Wave 1 (hard deferred to Wave-2 `style=[a,b]`); R3 program-scope soft is
  // FILE-BOUNDED (fire only on a provable local overlap — never the 2941-warning
  // unbounded firehose). Pushed through `collectErrors` so the `E-`/`W-` prefix +
  // severity partition `E-STYLE-CONFLICT` into `result.errors` (fatal) and
  // `W-STYLE-CONFLICT-POSSIBLE` into `result.warnings` (non-fatal). Wrapped in
  // try/catch — a styling-analysis defect must never crash a valid compile.
  const _checkCssConflicts = seams.pick("CSS-CONFLICT", checkCssConflicts);
  for (const ceFile of ceResults) {
    try {
      const cssConflictDiags = _checkCssConflicts(ceFile);
      for (const d of cssConflictDiags) {
        collectErrors("CSS-CONFLICT", [d], d.filePath || ceFile.filePath || null);
        if (verbose) log(`  [CSS-CONFLICT] ${d.filePath}:${d.line} ${d.code}: ${d.message}`);
      }
    } catch (e) {
      if (e instanceof StageSeamError) throw e;
      if (verbose) log(`  [CSS-CONFLICT] pass threw: ${e?.message ?? String(e)}`);
    }
  }

  // Stage 4: PA (all files)
  const _runPA = seams.pick("PA", runPA);
  const paResult = stage("PA", () => _runPA({
    files: ceResults,
    // s430-dev-db-stub F4 — `Note(PA):` lines pass the output chokepoint.
    onNote: _secretRedactor
      ? (line) => { process.stderr.write(_secretRedactor.redact(line)); }
      : undefined,
  }));
  collectErrors("PA", paResult.errors);
  if (verbose) {
    const viewCount = paResult.protectAnalysis?.views?.size ?? 0;
    log(`  [PA] ${viewCount} db block(s) analyzed`);
  }

  // Stage 5: RI (all files)
  const _runRI = seams.pick("RI", runRI);
  // S445 — a caller-given build root (§40.8); absent, RI infers it from the entry file.
  const riBuildRoot = typeof options.buildRoot === "string" && options.buildRoot !== ""
    ? resolve(options.buildRoot)
    : undefined;
  const riResult = stage("RI", () => _runRI({ files: ceResults, protectAnalysis: paResult.protectAnalysis, buildRoot: riBuildRoot, resolveImport: resolveModulePath }));
  collectErrors("RI", riResult.errors);
  if (verbose) {
    const routeCount = riResult.routeMap?.functions?.size ?? 0;
    const authCount = riResult.routeMap?.authMiddleware?.size ?? 0;
    log(`  [RI] ${routeCount} function(s) routed, ${authCount} auth guard(s)`);
  }

  // Stage 5.5: MC — Monotonicity Classifier (A9 Ext 5; SPEC §19.9.6).
  // Per S76 dispatch overlay: classify every CPS-eligible server batch as
  // monotone | non-monotone | machine-intrinsic. Verdict attaches to
  // route.cpsSplit.monotonicity (in-place mutation, the only side effect).
  // Channel-server-fns are SKIPPED per §19.9.6 channel-skip note — built into
  // fnNodes filter below by excluding any function-decl reachable inside a
  // <channel> markup body.
  stage("MC", () => {
    // Build fnNodes map: functionNodeId → function-decl AST node.
    // FunctionNodeId shape per route-inference.ts:521 — `${filePath}::${span.start}`.
    const fnNodes = new Map();
    // Track function names declared inside <channel> bodies so we can skip them.
    const channelFnNames = new Set();
    const collectFnsAndChannels = (nodeList, filePath, insideChannel) => {
      if (!Array.isArray(nodeList)) return;
      for (const n of nodeList) {
        if (!n || typeof n !== "object") continue;
        if (n.kind === "function-decl" && n.span && typeof n.span.start === "number") {
          const id = `${filePath}::${n.span.start}`;
          if (insideChannel) {
            if (typeof n.name === "string" && n.name.length > 0) channelFnNames.add(n.name);
          } else {
            fnNodes.set(id, n);
          }
        }
        const enteringChannel = insideChannel || (n.kind === "markup" && (n.tag ?? "") === "channel" && n._p3aIsExport !== true);
        if (Array.isArray(n.children)) collectFnsAndChannels(n.children, filePath, enteringChannel);
        if (n.kind === "logic" && Array.isArray(n.body)) collectFnsAndChannels(n.body, filePath, insideChannel);
      }
    };
    for (const f of ceResults) {
      const filePath = f.filePath ?? "<anon>";
      const fileNodes = f.nodes ?? f.ast?.nodes ?? [];
      collectFnsAndChannels(fileNodes, filePath, false);
    }
    // Second pass: drop any fnNode whose name was found inside a channel body
    // (handles edge cases where the same function name appears at file-scope
    // AND inside a channel; the channel-scope copy is collected during
    // emit-channel.ts handling and shouldn't be classified here).
    if (channelFnNames.size > 0) {
      for (const [id, fnNode] of fnNodes) {
        if (typeof fnNode.name === "string" && channelFnNames.has(fnNode.name)) {
          fnNodes.delete(id);
        }
      }
    }

    // S81 D3 (2026-05-11): build a global function index so the classifier
    // can recognize bare-expr calls to `fn`-kind callees as monotone per
    // §19.9.6 rule (e). Pre-D3 the classifier returned conservative
    // non-monotone for any bare-expr call → over-emitted idempotency-key
    // envelopes (HTTP-header bandwidth + server-side storage). The index
    // is keyed by function name → array of FunctionIndexEntry (multi-file
    // resolution). Channel-tagged fnNodes have already been filtered out
    // of `fnNodes` above; channel callees in the index are still allowed
    // (the classifier checks fnKind on the CALLEE, not the caller).
    const functionIndex = buildFunctionIndex(ceResults);
    const mcResult = seams.pick("MC", analyzeMonotonicity)(riResult.routeMap, fnNodes, functionIndex);

    if (verbose) {
      let mono = 0, nonMono = 0, machineIntrinsic = 0;
      for (const v of mcResult.verdicts.values()) {
        if (v === "monotone") mono++;
        else if (v === "non-monotone") nonMono++;
        else if (v === "machine-intrinsic") machineIntrinsic++;
      }
      log(`  [MC] ${mcResult.verdicts.size} CPS function(s) classified — ${mono} monotone, ${nonMono} non-monotone, ${machineIntrinsic} machine-intrinsic`);
      // D-CPS-MONOTONE is verbose-only per OQ-Ext5-4 resolution.
      for (const d of mcResult.diagnostics) {
        if (d.code === "D-CPS-MONOTONE" || d.code === "D-CPS-MACHINE-INTRINSIC-MONOTONE" || d.code === "D-CPS-IDEMPOTENT-OVERRIDE") {
          log(`  [MC] ${d.code}: ${d.message} (fn: ${d.functionNodeId})`);
        }
      }
    }

    // A9 Ext 5 D6: static-rejection diagnostics for non-monotone batches.
    // Per SPEC §19.9.6 + §39.2.6:
    //   - E-CPS-NONIDEM-NO-STORAGE — non-monotone CPS batch in scope of
    //     <program idempotency-store="none"> OR no resolvable backend.
    //   - E-CPS-IDEMPOTENCY-STORE-DRIVER-MISMATCH —
    //     idempotency-store="postgres"/"sqlite"/"mysql" doesn't match db= driver.
    //   - E-CPS-IDEMPOTENCY-STORE-MISSING-IMPORT — idempotency-store="redis"
    //     set but `scrml:redis` not in module graph.
    // These are GLOBAL diagnostics (per-app, not per-file) — the resolution
    // depends on the closest-ancestor <program db=> driver + module-graph
    // scrml:redis import detection. We fire them here at Stage 5.5 close
    // because the resolution is inherently cross-file. Per SCOPE §C the
    // landing site says "type-system.ts"; surfacing here instead so the
    // resolution reads the unified module graph + middlewareConfig before
    // TS runs per-file. Documented as SCOPE deviation; spec semantics
    // unchanged.
    const _ext5Errors = [];
    // Find the developer-declared idempotency-store= attribute and the db=
    // driver. We use file-level scoping: each file's middlewareConfig +
    // its own <program db=> attribute. For nested <program> override (§43),
    // we'd need ancestor-walk per-function — for v0.2.0 baseline, we do
    // file-grain (single <program> per file is the dominant pattern).
    for (const f of ceResults) {
      const filePath = f.filePath ?? "<anon>";
      const middleware = f.middlewareConfig ?? f.ast?.middlewareConfig ?? null;
      const idemAttr = middleware?.idempotencyStore;
      // db= driver from the file's <program db=> attribute.
      let dbDriver = null;
      const dbConfig = f.dbConfig ?? f.ast?.dbConfig ?? null;
      if (dbConfig && typeof dbConfig.driver === "string" && dbConfig.driver.length > 0) {
        // Existing dbConfig already has a driver token — trust it.
        dbDriver = dbConfig.driver === "sqlite" || dbConfig.driver === "postgres" || dbConfig.driver === "mysql"
          ? dbConfig.driver
          : null;
      } else {
        // Fallback: parse from raw db= attribute value via the helper.
        // The file's top-level <program> (program-role.ts; §4.12, S445 — whatever
        // markup wraps it), the same node its middlewareConfig was read from.
        const programNode = findTopLevelProgram(f.nodes ?? f.ast?.nodes ?? [], programRoleOptionsOf(f));
        const dbAttr = programNode?.attrs?.find(a => a.name === "db");
        const dbVal = dbAttr?.value?.kind === "string-literal" ? dbAttr.value.value : null;
        dbDriver = extractDbDriverFromValue(dbVal);
      }
      // Detect scrml:redis import in module graph (file-grain scan).
      let hasScrmlRedisImport = false;
      const fileImports = f.imports ?? f.ast?.imports ?? [];
      for (const imp of fileImports) {
        if (imp && typeof imp === "object") {
          const src = imp.source ?? imp.from;
          if (typeof src === "string" && src === "scrml:redis") {
            hasScrmlRedisImport = true;
            break;
          }
        }
      }
      // Resolve the backend for THIS file's scope.
      const resolution = resolveIdempotencyStore(idemAttr, dbDriver, hasScrmlRedisImport);

      // Find non-monotone CPS verdicts for functions declared in THIS file.
      // FunctionNodeId shape: `${filePath}::${span.start}` — so we filter
      // by prefix.
      const filePathPrefix = `${filePath}::`;
      for (const [fnId, verdict] of mcResult.verdicts) {
        if (!fnId.startsWith(filePathPrefix)) continue;
        if (verdict !== "non-monotone") continue;

        const fnNode = fnNodes.get(fnId);
        const fnSpan = fnNode?.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
        const fnName = (typeof fnNode?.name === "string" && fnNode.name.length > 0) ? fnNode.name : "<anonymous>";

        // E-CPS-IDEMPOTENCY-STORE-DRIVER-MISMATCH (highest priority — explicit-attr error).
        if (resolution.mismatch) {
          _ext5Errors.push({
            code: "E-CPS-IDEMPOTENCY-STORE-DRIVER-MISMATCH",
            severity: "error",
            message: `E-CPS-IDEMPOTENCY-STORE-DRIVER-MISMATCH: \`<program idempotency-store="${idemAttr}">\` does not match the closest-ancestor \`<program db=>\` driver (${dbDriver ?? "unset"}) in scope of CPS-eligible function \`${fnName}\`. Either change \`idempotency-store=\` to match \`db=\`, or use \`"auto"\` for compiler-default resolution.`,
            span: fnSpan,
          });
          continue;
        }
        // E-CPS-IDEMPOTENCY-STORE-MISSING-IMPORT.
        if (resolution.missingRedisImport) {
          _ext5Errors.push({
            code: "E-CPS-IDEMPOTENCY-STORE-MISSING-IMPORT",
            severity: "error",
            message: `E-CPS-IDEMPOTENCY-STORE-MISSING-IMPORT: \`<program idempotency-store="redis">\` requires \`scrml:redis\` to be imported in the module graph, but no such import was found, in scope of CPS-eligible function \`${fnName}\`. Add \`import { ... } from 'scrml:redis'\` somewhere in the module graph, or change \`idempotency-store=\` to a SQL backend matching \`db=\`.`,
            span: fnSpan,
          });
          continue;
        }
        // E-CPS-NONIDEM-NO-STORAGE — backend resolved to "none" AND batch is non-monotone.
        if (resolution.backend === "none") {
          _ext5Errors.push({
            code: "E-CPS-NONIDEM-NO-STORAGE",
            severity: "error",
            message: `E-CPS-NONIDEM-NO-STORAGE: CPS-eligible function \`${fnName}\` has a non-monotone server batch (per SPEC §19.9.6 classifier), but no idempotency-key storage backend is configured. Resolution: declare \`<program idempotency-store=>\` matching the \`db=\` driver, import \`scrml:redis\`, or annotate the function with \`.idempotent()\` (§19.9.7) if the batch is monotone-by-construction.`,
            span: fnSpan,
          });
          continue;
        }
        // Otherwise: backend is sqlite/postgres/mysql/redis (resolved successfully).
        // Set the FeatureUsage flag so codegen knows the runtime chunk is needed.
        // (file-level FeatureUsage isn't easily accessible here; emission-time
        // string-presence-detect handles this — see emit-server.ts inliner.)
      }
    }

    // Push diagnostics into the standard error/warning collectors for the
    // pipeline's normal surfacing path.
    if (_ext5Errors.length > 0) {
      collectErrors("MC", _ext5Errors);
    }

    return mcResult;
  });

  // Stage 6: TS (all files)
  // When selfHostModules.runTS is provided (or stageOverrides names the stage), the validated stage seam (pipeline-seam.ts) substitutes it.
  const _runTS = seams.pick("TS", runTS);

  // Build cross-file type map for TS — enables imported types in match exhaustiveness,
  // type annotations, and struct field access across .scrml file boundaries (§21.3).
  // Algorithm:
  //   1. Build a file-path → (CE-processed AST) lookup from ceResults
  //   2. For each importing file, gather its import declarations from the importGraph
  //   3. For each dependency, call buildTypeRegistry on its typeDecls to get resolved types
  //   4. Filter to only exported type names (from exportRegistry)
  //   5. Merge into the importing file's importedTypes map
  // This runs after CE so typeDecls are final (component-expander may hoist them).
  // PathKeyedMap: `ceFileMap` is SET with the native AST `f.filePath` but GET
  // with the posix `imp.absSource` (getDepRegistry) — the boundary canonicalizes
  // both so the cross-file type lookup can't desync (else E-ENGINE-004 /
  // missing-E-TYPE-020 on Windows: the exact regression the graph-posix change
  // otherwise reintroduces).
  const ceFileMap = new PathKeyedMap();
  for (const f of ceResults) {
    if (f.filePath) ceFileMap.set(f.filePath, f);
  }

  // SET with the posix key from iterating the (PathKeyedMap) importGraph, GET
  // with the native `fileAST.filePath` in type-system.ts — PathKeyedMap bridges.
  const importedTypesByFile = new PathKeyedMap();

  // Memoize per-file typeRegistry builds — buildTypeRegistry is pure given
  // typeDecls, so caching by file path is safe and avoids repeated work when
  // many importers reach the same dep.
  const depRegistryCache = new PathKeyedMap(); // absSource → Map<name, ResolvedType>
  function getDepRegistry(absSource) {
    if (depRegistryCache.has(absSource)) return depRegistryCache.get(absSource);
    const depFile = ceFileMap.get(absSource);
    // S462 — §53.14.6: "The importing file's `typeRegistry` SHALL include any
    // imported stdlib types after MOD resolution." A stdlib module is not in the
    // compile set (its runtime is the JS shim), so its type declarations come
    // from the same TAB-only reader the STDLIB-EXPORT-SEED stage uses; from here
    // on it is the local-file path, unchanged.
    const stdlibAst = !depFile && isStdlibFilePath(absSource) ? stdlibModuleAst(absSource) : null;
    if (!depFile && !stdlibAst) {
      depRegistryCache.set(absSource, null);
      return null;
    }
    const depTypeDecls = depFile
      ? (depFile.typeDecls ?? depFile.ast?.typeDecls ?? [])
      : (stdlibAst.typeDecls ?? []);
    if (depTypeDecls.length === 0) {
      depRegistryCache.set(absSource, new Map());
      return depRegistryCache.get(absSource);
    }
    const reg = buildTypeRegistry(depTypeDecls, [], { file: absSource, start: 0, end: 0, line: 1, col: 1 });
    // S443 — keep ONLY the dep's own declarations. buildTypeRegistry seeds the
    // BUILTIN_TYPES (a local `type X` overwrites its entry), so an entry still
    // identical to the built-in object is not declared by this dep. Left in, a
    // re-exporting file that also declares a type of its own would "resolve"
    // `export { AuthError } from './errs.scrml'` to the BUILT-IN AuthError and
    // shadow the user enum it forwards (resolveTypeThroughReExport stops at the
    // first registry hit).
    for (const [name, t] of reg) {
      if (t === BUILTIN_TYPES.get(name)) reg.delete(name);
    }
    depRegistryCache.set(absSource, reg);
    return reg;
  }

  /**
   * Resolve a type name through a dep's re-export chain.
   *
   * If `absSource` directly declares `typeName` (it appears in that file's
   * typeRegistry), return the resolved type.
   *
   * Otherwise, look at `absSource`'s graph-entry exports[] for a re-export
   * entry matching `typeName` and recurse into its `reExportSource`. Cycle-
   * break via `visited` (set of `${absSource}::${typeName}` keys).
   *
   * Returns null if no resolution found.
   */
  function resolveTypeThroughReExport(absSource, typeName, visited) {
    const key = `${absSource}::${typeName}`;
    if (visited.has(key)) return null;
    visited.add(key);

    // First, check this file's own type registry.
    const reg = getDepRegistry(absSource);
    if (reg && reg.has(typeName)) {
      const t = reg.get(typeName);
      if (t && t.kind !== 'unknown') return t;
    }

    // Otherwise, check this file's exports[] for a matching re-export entry.
    const depGraphEntry = moduleResult.importGraph.get(absSource);
    if (!depGraphEntry && isStdlibFilePath(absSource)) {
      // S462 — a stdlib module (not a graph node): chase its `export { … } from`
      // re-exports from the same TAB-only reader (`scrml:auth` → ./jwt.scrml).
      const ast = stdlibModuleAst(absSource);
      for (const exp of ast?.exports ?? []) {
        if (exp.exportKind !== "re-export" || !exp.reExportSource || !exp.exportedName) continue;
        let sourceLocal = null;
        if (Array.isArray(exp.renames)) {
          const hit = exp.renames.find(r => r && r.exported === typeName);
          if (hit) sourceLocal = hit.local ?? hit.exported;
        } else if (exp.exportedName.split(",").map(x => x.trim()).includes(typeName)) {
          sourceLocal = typeName;
        }
        if (sourceLocal == null) continue;
        const found = resolveTypeThroughReExport(resolve(dirname(absSource), exp.reExportSource), sourceLocal, visited);
        if (found) return found;
      }
      return null;
    }
    if (!depGraphEntry || !depGraphEntry.exports) return null;

    for (const exp of depGraphEntry.exports) {
      if (exp.name !== typeName) continue;
      if (!exp.reExportSource) continue;
      // Recurse: chase the chain by the SOURCE-side name — `export { AuthError
      // as AE } from "…"` exports `AE` here but `AuthError` there (S462 P0
      // audit: the exported name found nothing, or an unrelated `AE`).
      const found = resolveTypeThroughReExport(exp.reExportSource, exp.localName ?? typeName, visited);
      if (found) return found;
    }

    return null;
  }

  for (const [filePath, graphEntry] of moduleResult.importGraph) {
    if (!graphEntry.imports || graphEntry.imports.length === 0) continue;

    const importedTypes = new Map();
    for (const imp of graphEntry.imports) {
      const depExports = moduleResult.exportRegistry.get(imp.absSource);
      if (!depExports) continue; // dep not in compile set

      // S122 Wave 12 Unit W: alias-aware iteration. importGraph carries both
      // `names[]` (source-side imported names, populated by ast-builder.js:
      // 7039-7044) and `specifiers[]` ({imported, local, pinned}, populated
      // by ast-builder.js:7049-7057 for the braced form). Prefer specifiers
      // when present so aliased type imports (`import { Foo as Bar } from
      // '...'`) seed importedTypes under the LOCAL name `Bar` — that's what
      // TS use-sites (match-arm patterns, type annotations) look up. The
      // imported side is still used for exportRegistry lookup (correct —
      // exportRegistry is source-side keyed). Fall back to names[] for
      // default imports (specifiers empty; default-import locals are
      // unaliasable per ES syntax, so imported === local).
      const pairs = Array.isArray(imp.specifiers) && imp.specifiers.length > 0
        ? imp.specifiers.map(s => ({ imported: s.imported, local: s.local }))
        : (imp.names ?? []).map(n => ({ imported: n, local: n }));
      const importedNames = imp.names ?? [];

      // Direct path: dep declares the type itself in its typeDecls.
      const depRegistry = getDepRegistry(imp.absSource);
      if (depRegistry) {
        for (const [typeName, resolvedType] of depRegistry) {
          if (resolvedType.kind === 'unknown') continue;
          const isExported = depExports.has(typeName);
          // Look up by IMPORTED name (source-side); seed under LOCAL name.
          const pair = pairs.find(p => p.imported === typeName);
          const isImported = importedNames.length === 0 || pair !== undefined;
          if (isExported && isImported) {
            const localKey = pair ? pair.local : typeName;
            importedTypes.set(localKey, resolvedType);
          }
        }
      }

      // Re-export chase: for each requested name not yet seeded, walk the dep's
      // exports[] re-export chain. This makes `import { X } from 'scrml:pkg'`
      // resolve when pkg/index.scrml does `export { X } from './nested.scrml'`.
      // Handles multi-hop chains (a → b → c) via recursion. Renamed re-exports
      // (`export { X as Y }`) and `export *` are out of scope — the TAB regex
      // does not currently parse them; add when grammar grows.
      //
      // Wave 12 Unit W: iterate pairs (alias-aware) — resolve via the IMPORTED
      // name (matches dep's export list), seed under the LOCAL name (matches
      // TS use-site lookup).
      for (const { imported: importedName, local: localName } of pairs) {
        if (importedTypes.has(localName)) continue;
        if (!depExports.has(importedName)) continue;
        const visited = new Set();
        const resolved = resolveTypeThroughReExport(imp.absSource, importedName, visited);
        if (resolved) {
          importedTypes.set(localName, resolved);
        }
      }
    }

    if (importedTypes.size > 0) {
      importedTypesByFile.set(filePath, importedTypes);
    }
  }

  // §14.10 — imported functions' DECLARATIONS, so TS can type a bare variant
  // passed to one (`yOf(.Neg(n))` with `yOf(o: Other)` in another file) from
  // the callee's declared parameter type. Same import-graph walk as the type
  // seed above (alias-aware pairs, re-export chase); nothing is inferred — TS
  // resolves each parameter's ANNOTATION in the exporting file's scope
  // (type-system.ts resolveImportedFnSignatures).
  const depFnDeclCache = new PathKeyedMap(); // absSource → Map<name, function-decl>
  function getDepFnDecls(absSource) {
    if (depFnDeclCache.has(absSource)) return depFnDeclCache.get(absSource);
    const out = new Map();
    const depFile = ceFileMap.get(absSource);
    const top = depFile ? (depFile.nodes ?? depFile.ast?.nodes ?? []) : [];
    // File-level declarations only: descend through markup / logic containers,
    // never into a function body (a nested helper is not the exported name).
    const visit = (nodes) => {
      for (const n of nodes) {
        if (!n || typeof n !== 'object') continue;
        if (n.kind === 'function-decl') {
          if (typeof n.name === 'string' && !out.has(n.name)) out.set(n.name, n);
          continue;
        }
        if (Array.isArray(n.body)) visit(n.body);
        if (Array.isArray(n.children)) visit(n.children);
      }
    };
    visit(top);
    depFnDeclCache.set(absSource, out);
    return out;
  }
  function fnDeclRecord(filePath, fnNode) {
    const depFile = ceFileMap.get(filePath);
    return { fnNode, depFilePath: filePath, depTypeDecls: depFile?.typeDecls ?? depFile?.ast?.typeDecls ?? [] };
  }
  // S469 fix round 2 (H3) — the binding an imported name resolves to is read by the module
  // resolver's ONE re-export reader (`resolveExportedBinding`: named and RENAMED re-exports,
  // `export *` by ES rules — an ambiguous star binds nothing — and cycles). The previous
  // name-only chase here never followed `export *`, so a `!` function re-exported through
  // `export * from "./lib.scrml"` was not failable in the importer: `const ok = check(p)`
  // compiled and a wrong password logged in.
  function resolveFnThroughReExport(absSource, fnName) {
    const b = resolveExportedBinding(moduleResult.importGraph, absSource, fnName);
    if (b) {
      const decl = getDepFnDecls(b.filePath).get(b.localName ?? b.name);
      return decl ? fnDeclRecord(b.filePath, decl) : null;
    }
    const own = getDepFnDecls(absSource).get(fnName);
    return own ? fnDeclRecord(absSource, own) : null;
  }
  const importedFnDeclsByFile = new PathKeyedMap();
  for (const [filePath, graphEntry] of moduleResult.importGraph) {
    if (!graphEntry.imports || graphEntry.imports.length === 0) continue;
    const decls = new Map();
    for (const imp of graphEntry.imports) {
      const depExports = moduleResult.exportRegistry.get(imp.absSource);
      if (!depExports) continue;
      const pairs = Array.isArray(imp.specifiers) && imp.specifiers.length > 0
        ? imp.specifiers.map(s => ({ imported: s.imported, local: s.local }))
        : (imp.names ?? []).map(n => ({ imported: n, local: n }));
      for (const { imported: importedName, local: localName } of pairs) {
        if (!importedName || !localName || decls.has(localName)) continue;
        if (!depExports.has(importedName)) continue;
        const found = resolveFnThroughReExport(imp.absSource, importedName);
        if (found) decls.set(localName, found);
      }
    }
    if (decls.size > 0) importedFnDeclsByFile.set(filePath, decls);
  }

  // §14.10 — what a bare variant written to an imported engine cell means: the engine's `for=` enum, and its
  // `accepts=` enum in `.advance`. Both names are read in the DECLARING file's scope (its own or imported types).
  const importedEngineTypesByFile = new PathKeyedMap();
  for (const [filePath, engines] of importedEnginesByFile) {
    const types = new Map();
    for (const [local, { declFile, decl }] of engines) {
      const enumNamed = (n) => {
        const t = n ? getDepRegistry(declFile)?.get(n) ?? importedTypesByFile.get(declFile)?.get(n) : null;
        return t?.kind === "enum" ? t : null;
      };
      const state = enumNamed(decl._record.engineMeta.forType);
      if (state) types.set(local, { state, message: enumNamed(decl.acceptsType) });
    }
    if (types.size > 0) importedEngineTypesByFile.set(filePath, types);
  }

  const tsResult = stage("TS", () => _runTS({
    files: ceResults,
    protectAnalysis: paResult.protectAnalysis,
    routeMap: riResult.routeMap,
    importedTypesByFile,
    importedFnDeclsByFile,
    importedEngineTypesByFile,
  }));
  // §23.5.5 / §28 — `lint.foreign-undeclared-capability = off` suppression. The
  // W-FOREIGN-UNDECLARED-CAPABILITY presence-nudge always computes in TS; drop it
  // here when the adopter has turned the knob off (mirrors the Tailwind lint
  // suppression pattern — `compilerSettings.lintForeignUndeclaredCapability`).
  if (compilerSettings.lintForeignUndeclaredCapability === "off" && Array.isArray(tsResult.errors)) {
    tsResult.errors = tsResult.errors.filter((e) => e.code !== "W-FOREIGN-UNDECLARED-CAPABILITY");
  }
  collectErrors("TS", tsResult.errors);

  // S66 promote-bridge: if an external caller has set the typed-AST capture
  // hook on globalThis (Symbol.for('__SCRML_PROMOTE_TS_CAPTURE__')), stash
  // tsResult.files there. Used by `bun scrml promote --match` to walk the
  // typed-AST without re-architecting the api. Non-invasive: no caller sees
  // any change unless they explicitly opt in by setting the capture symbol.
  try {
    const captureKey = Symbol.for("__SCRML_PROMOTE_TS_CAPTURE__");
    if (globalThis[captureKey] && typeof globalThis[captureKey] === "object") {
      globalThis[captureKey].files = tsResult.files ?? null;
    }
  } catch { /* no-op */ }

  // Stage 6.4: I-MATCH-PROMOTABLE info-level lint (SPEC §56)
  // Walks the typed-AST and emits info diagnostics for if-else chains over
  // enum-typed state cells that are mechanically promotable to <match>.
  // Non-fatal — diagnostics flow into allLintDiagnostics, never errors.
  // Pairs with `bun scrml promote --match`.
  if (tsResult.stateTypeRegistry && Array.isArray(tsResult.files) && tsResult.files.length > 0) {
    try {
      const matchPromotableDiags = seams.pick("LINT-MATCH-PROMOTABLE", runIMatchPromotable)(tsResult.files, tsResult.stateTypeRegistry);
      for (const d of matchPromotableDiags) {
        allLintDiagnostics.push(d);
        if (verbose) log(`  [LINT] ${d.filePath}:${d.line}:${d.column} ${d.code}: ${d.message}`);
      }
    } catch (e) {
      if (e instanceof StageSeamError) throw e;
      // Lint must not block compilation under any circumstance.
      if (verbose) log(`  [LINT] I-MATCH-PROMOTABLE pass threw: ${e?.message ?? String(e)}`);
    }
  }

  // Stage 6.4b: I-FN-PROMOTABLE info-level lint (SPEC §56.9)
  // Sibling to I-MATCH-PROMOTABLE — probes `function`-keyword declarations
  // whose bodies would pass §48.3 fn-body constraints and surfaces the
  // opportunity to rename to `fn` for the pure / state-factory contract.
  // Non-fatal — diagnostics flow into allLintDiagnostics, never errors.
  // CLI `bun scrml promote --fn` is a deferred follow-up (S122+).
  if (Array.isArray(tsResult.files) && tsResult.files.length > 0) {
    try {
      // Build the inferred-server skip set (e-fn-001-sql-enforce-2026-06-10
      // Fix B): every function route-inference escalated to the SERVER boundary
      // (§12.2) — by body content (`?{}` SQL / server-only import / file-IO /
      // protected-field / server callee) OR the explicit `server` keyword. Key
      // shape mirrors route-inference `makeFunctionNodeId`
      // (`${filePath}::${fnNode.span.start}`). I-FN-PROMOTABLE must NOT suggest
      // promoting a server function to a pure `fn`; the lint's keyword-only
      // `node.isServer` flag misses the body-content-escalated case.
      const inferredServerKeys = new Set();
      const riFns = riResult.routeMap?.functions;
      if (riFns) {
        for (const [key, fnRoute] of riFns) {
          if (fnRoute && fnRoute.boundary === "server") inferredServerKeys.add(key);
        }
      }
      const fnPromotableDiags = seams.pick("LINT-FN-PROMOTABLE", runIFnPromotable)(
        tsResult.files,
        tsResult.stateTypeRegistry,
        inferredServerKeys,
      );
      for (const d of fnPromotableDiags) {
        allLintDiagnostics.push(d);
        if (verbose) log(`  [LINT] ${d.filePath}:${d.line}:${d.column} ${d.code}: ${d.message}`);
      }
    } catch (e) {
      if (e instanceof StageSeamError) throw e;
      if (verbose) log(`  [LINT] I-FN-PROMOTABLE pass threw: ${e?.message ?? String(e)}`);
    }
  }

  // Stage 6.4c: W-EACH-PROMOTABLE info-level lint (SPEC §17.X NEW per S130 HU-1)
  // Sibling to I-MATCH-PROMOTABLE — surfaces `${ for (...) { lift ... } }`
  // Tier-0 iteration sites that are mechanically promotable to the Tier-1
  // `<each in=@cell>...</each>` structural form. Non-fatal — diagnostics flow
  // into allLintDiagnostics. CLI `bun scrml promote --each` is Landing 3.
  if (Array.isArray(tsResult.files) && tsResult.files.length > 0) {
    try {
      const eachPromotableDiags = seams.pick("LINT-EACH-PROMOTABLE", runWEachPromotable)(tsResult.files);
      for (const d of eachPromotableDiags) {
        allLintDiagnostics.push(d);
        if (verbose) log(`  [LINT] ${d.filePath}:${d.line}:${d.column} ${d.code}: ${d.message}`);
      }
    } catch (e) {
      if (e instanceof StageSeamError) throw e;
      if (verbose) log(`  [LINT] W-EACH-PROMOTABLE pass threw: ${e?.message ?? String(e)}`);
    }
  }

  // Stage 6.4d: W-EACH-KEY-001 info-level lint (SPEC §17.X NEW per S130 HU-1)
  // Surfaces `<each in=@cell>` sites where the per-item identity isn't
  // inferable (items lack a `.id` field) AND no explicit `key=expr` is given.
  // The lint message names three legitimate causes + the explicit override
  // and `key=__index__` suppress sentinel per HU-1 Q5 ratification.
  if (Array.isArray(tsResult.files) && tsResult.files.length > 0) {
    try {
      const eachKeyDiags = seams.pick("LINT-EACH-KEY", runWEachKey)(tsResult.files, tsResult.stateTypeRegistry);
      for (const d of eachKeyDiags) {
        allLintDiagnostics.push(d);
        if (verbose) log(`  [LINT] ${d.filePath}:${d.line}:${d.column} ${d.code}: ${d.message}`);
      }
    } catch (e) {
      if (e instanceof StageSeamError) throw e;
      if (verbose) log(`  [LINT] W-EACH-KEY-001 pass threw: ${e?.message ?? String(e)}`);
    }
  }

  // Stage 6.4e: W-MAP-ITERATION-ORDER info-level lint (SPEC §59.8 / §59.11).
  // Nudges `<each in=@m.entries()|.keys()|.values()>` on a NON-`@ordered` map
  // with no `.sorted()` stabilizer — iteration order is unspecified. Info-level:
  // partitions into result.warnings (W- prefix), never result.errors.
  if (Array.isArray(tsResult.files) && tsResult.files.length > 0) {
    try {
      const mapOrderDiags = seams.pick("LINT-MAP-ITERATION-ORDER", runWMapIterationOrder)(tsResult.files);
      for (const d of mapOrderDiags) {
        allLintDiagnostics.push(d);
        if (verbose) log(`  [LINT] ${d.filePath}:${d.line}:${d.column} ${d.code}: ${d.message}`);
      }
    } catch (e) {
      if (e instanceof StageSeamError) throw e;
      if (verbose) log(`  [LINT] W-MAP-ITERATION-ORDER pass threw: ${e?.message ?? String(e)}`);
    }
  }

  // Stage 6.4f RETIRED (Approach A-unified, g-each-mount-div-foster-parented-in-table):
  // W-EACH-TABLE-FOSTER warned that a top-level `<each>`'s static `<div>` mount was
  // foster-parented out of `<table>`/dropped under `<select>`. The mount is now a
  // parse-safe comment FENCE (`<!--scrml-each:N-->`, emit-each.ts `emitEachMountHtml`)
  // inserted normally in every insertion mode, with rows placed as siblings — so the
  // foster/drop failure the lint flagged CANNOT occur. Warning it now would be a false
  // positive. Lint module + its test removed with the fix.

  // Stage 6.5: META — Meta Check + Eval (merged MC+ME, runs before DG)
  // MC validates phase separation (E-META-001) and reflect() calls (E-META-003).
  // ME evaluates compile-time ^{} blocks with emit() and splices results into AST.
  // Combined so DG sees the post-meta-expansion AST.
  // When selfHostModules.runMetaChecker is provided (or stageOverrides names the stage), the validated stage seam (pipeline-seam.ts) substitutes it.
  const metaFiles = tsResult.files || ceResults;
  const _runMetaChecker = seams.pick("META-CHECK", runMetaChecker);
  const mcResult = stage("MC", () => _runMetaChecker({ files: metaFiles }));
  collectErrors("MC", mcResult.errors);
  const metaEvalResult = stage("ME", () => seams.pick("META-EVAL", runMetaEval)({ files: metaFiles }));
  collectErrors("ME", metaEvalResult.errors);

  // Stage 6.55: the §5.2 executable-sink rule over the POST-META AST (S456 review F2).
  // VP-3 (Stage 3.3) runs before ME, so markup a `^{ emit(…) }` splices in — e.g. an
  // `onclick="go('${@x}')"` or a `href="javascript:…${@x}"` — reached codegen unchecked. Placed
  // immediately after ME because ME is the LAST stage that adds markup to the AST (DG, the
  // tenant checks and CG only read it), and before CG so a refusal stops emission like any
  // other error. Same reader, same walker as VP-3; an attribute VP-3 already refused is not
  // reported twice (collectErrors dedupe).
  collectErrors("VP-3", runExecutableSinkCheck({ files: metaFiles }).errors);

  // Stage 6.6: TENANT-SCHEMA — §14.8.10 E-TENANT-SCHEMA-HAZARD (S455, ruling
  // user-voice-scrml.md S455 "go, comp-time schema"). The ONE evaluation of the
  // schema-declaration rule, placed after every compile-time expansion of `<schema>`
  // (TS: `${ schemaFor(T) }`; ME: meta splices) and before CG, over the same AST CG
  // consumes. Its tenant set IS the floor's — `compilationTenantSet` over the
  // `<db tables=>` registry and every expanded `<schema>` — the one object CG's
  // `buildTenantContext` also receives, so a table the floor scopes can never escape
  // the declaration rule, and the two cannot drift.
  //
  // COMPILATION-SCOPED (S455 review rounds 3–4, PA decision): ONE tenant set — the
  // union of every compiled file's tenant tables, whatever database each names — and
  // every file's hazards are charged against it. A trigger in one file's `<schema>`
  // over a tenant table another file declares writes the same database whenever the
  // two names reach one file, and "these databases are different" cannot be proven
  // from a `db=` string (symlinks, `?mode=` URIs, SCRML_DATA_DIR roots, hardlinks,
  // case-insensitive filesystems — each executed by the reviewer). Accepted cost: two
  // genuinely different databases compiled together share the set.
  //
  // THE SAME SET IS THE FLOOR'S (S455, g-tenant-floor-per-file-tenant-set-s455): it is
  // computed ONCE here and handed to CG (`compilationTenant`), so a file whose reads
  // touch a table tenant-scoped anywhere in the compilation is filtered at the source
  // exactly as if it declared the table itself. Before, the floor read only its own
  // file's `<schema>`: admin.scrml's `SELECT name FROM assets` (assets declared in
  // app.scrml) was emitted unfiltered and served every tenant's rows (executed).
  const compilationTenant = compilationTenantSet(metaFiles, buildProtectContext(paResult.protectAnalysis));
  // S455 "yes, both" — the columns EVERY compiled file's `<schema>` declares: a body's
  // qualified `rel.col` must name one (Postgres reads `rel.f` as the call `f(rel)` otherwise).
  // (Computed only when the floor is on — with no tenant table the rule charges nothing.)
  const compilationColumns = compilationTenant.columns ?? new Map();   // the SAME declared columns the query floor reads
  // §14.8.10 corollary (S456, g-tenant-identity-substrate-scoped-breaks-login-s455) —
  // W-TENANT-SUBSTRATE-SCOPED: a function that pins the tenant on the result of a read
  // of a tenant-scoped table. Same set, same floor classification (`resolveTenantScoping`
  // over the compilation's context), over the same expanded AST.
  const substrateCtx = compilationTenant.tables.size > 0
    ? buildTenantContext(buildProtectContext(paResult.protectAnalysis), [], "", undefined, compilationTenant)
    : null;
  // S456 "a, fix F7/F9 too": the program-body allow-list governs a compilation with a database.
  const compilationHasDb = compilationHasDatabase(metaFiles);
  for (const fileAST of metaFiles) {
    const fp = fileAST?.filePath ?? fileAST?.ast?.filePath ?? null;
    const diags = stage("TENANT-SCHEMA", () => fileTenantSchemaHazards(fileAST, compilationTenant.tables, compilationColumns, compilationTenant.dialect ?? "unknown"));
    collectErrors("TENANT-SCHEMA", diags, fp);
    if (substrateCtx) collectErrors("TENANT-SCHEMA", stage("TENANT-SCHEMA", () => fileTenantSubstrateReads(fileAST, substrateCtx)), fp);
    // §14.8.10 (S456, rulings "b, startup check lands with it" item 1 + "a, fix F7/F9 too" +
    // "your recs, go") — every program-body `?{}` statement is held to a CLOSED allow-list:
    // an admitted form giving a relation outside the SAME tenant set a `tenant_id` column is
    // E-TENANT-UNDECLARED; anything else is E-SQL-PROGRAM-STATEMENT-NOT-ADMITTED
    // (tenant-undeclared.ts over schema-differ.js `programStatementVerdicts`).
    if (compilationHasDb) collectErrors("TENANT-SCHEMA", stage("TENANT-SCHEMA", () => programBodyUndeclaredTenantTables(fileAST, compilationTenant.tables, compilationTenant.dialect ?? "unknown")), fp);
    // §8.1.2 (S456, ruling "one statement per seams reasonable. push") — a program-body `?{}`
    // holds exactly ONE SQL statement (sql-one-statement.ts over the same token walk).
    if (compilationHasDb) collectErrors("TENANT-SCHEMA", stage("TENANT-SCHEMA", () => programBodyMultipleStatements(fileAST)), fp);
  }
  // …item 2 — a live SQLite file a `<db src=>` block opened holds a `tenant_id` relation
  // outside the set (protect-analyzer.ts collected them; reported at the `<db>` block).
  for (const d of liveUndeclaredTenantTables(paResult.protectAnalysis?.liveTenantTables, compilationTenant.tables)) {
    const fp = paResult.protectAnalysis?.liveTenantTables?.find((r) => r.span === d.span)?.filePath ?? null;
    collectErrors("TENANT-SCHEMA", [d], fp);
  }

  // Stage 7: DG (all files — sees post-meta-expansion AST)
  // When selfHostModules.runDG is provided (or stageOverrides names the stage), the validated stage seam (pipeline-seam.ts) substitutes it.
  const _runDG = seams.pick("DG", runDG);
  const dgResult = stage("DG", () => _runDG({
    files: metaFiles,
    routeMap: riResult.routeMap,
    // PGO P1.3 — when --debug-perf is set, DG emits per-file Q1-Q4
    // growth breakdown + cross-file resolution time via `log`.
    debugPerf,
    log,
  }));
  collectErrors("DG", dgResult.errors);

  // Stage 7.5: Batch Planner (§8.9 / §8.10 / §8.11) — consumes the
  // finalized, lift-checked DG and produces a BatchPlan for CG.
  const bpResult = stage("BP", () => seams.pick("BP", runBatchPlanner)({
    files: metaFiles,
    depGraph: dgResult.depGraph,
    routeMap: riResult.routeMap,
    protectAnalysis: paResult.protectAnalysis,
  }));
  collectErrors("BP", bpResult.errors);

  // When selfHostModules.bpp is provided, override BPP functions in parser-workarounds.
  if (selfHostModules?.bpp) setBPPOverrides(selfHostModules.bpp);

  // Stage 7.55: AG — AuthGraph derivation (SPEC §40 / SCOPING §A-3).
  //
  // A-3.5 wave-close (S91) wires the A-3 auth-graph pass into the
  // orchestrator. Position: post-RI / post-TS / post-META / post-BP /
  // pre-RS, per `compiler/src/auth-graph.ts:36` header note ("post-RI,
  // post-TS, post-META, pre-RS"). Consumes the post-CE / post-meta file
  // set + the RI-derived RouteMap (for the gateToEntryPoint cross-ref
  // and the A-3.4 redirect-target lookup against `RouteMap.pages`).
  //
  // The AuthGraph output is threaded into RS at Stage 7.6 below so
  // Component 4 (`auth_gated_boundaries_visible_to(role)`) can classify
  // gates closed-form vs. runtime-fallback and emit per-role
  // ChunkPlans. Without this wire RS Component 4 degrades to the
  // single-anonymous-role floor; with the wire active, per-role
  // filtering applies to `componentNodeIds` only (cells + server-fns
  // pending A-2.7 outer fixpoint + A-4 artifact splitter).
  //
  // Substitution: the "AG" stage seam (pipeline-seam.ts), reachable as
  // `stageOverrides.AG` or the legacy `selfHostModules.runAuthGraph`. (This
  // comment used to say no runAuthGraph slot was wired while the line below
  // already read `selfHostModules?.runAuthGraph ?? runAuthGraph`.)
  const _runAuthGraph = seams.pick("AG", runAuthGraph);
  const agResult = stage("AG", () => _runAuthGraph(metaFiles, riResult.routeMap));
  collectErrors("AG", agResult.errors);
  if (verbose) {
    const gateCount = agResult.graph?.gates?.size ?? 0;
    let closedForm = 0, runtimeFallback = 0, unclassified = 0;
    if (agResult.graph?.gates) {
      for (const gate of agResult.graph.gates.values()) {
        const c = gate.classification;
        if (c === null || c === undefined) { unclassified++; continue; }
        // Per types/auth-graph.ts `RoleClassification`: closed_form boolean
        // gates one branch; the runtime-fallback case sits on the
        // gated_for_role: "runtime-fallback" sentinel.
        if (c.closed_form === true) closedForm++;
        else runtimeFallback++;
      }
    }
    const roleEnum = agResult.graph?.roleEnum;
    const roleEnumLabel = roleEnum
      ? `${roleEnum.name ?? "<unnamed>"} (${roleEnum.variants?.length ?? 0} variants${roleEnum.isImplicitAnonymous ? ", implicit-anonymous" : ""})`
      : "<unresolved>";
    log(`  [AG] ${gateCount} auth-gate(s) classified — ${closedForm} closed-form / ${runtimeFallback} runtime-fallback${unclassified > 0 ? ` / ${unclassified} unclassified` : ""}; roleEnum: ${roleEnumLabel}`);
  }

  // Stage 7.6: Reachability Solver (SPEC §40.9 / PIPELINE Stage 7.6) — A-2.1
  // scaffold + A-2.2..A-2.6 Components 1-5. Consumes finalized DG + RouteMap
  // + A-3 AuthGraph (wired at Stage 7.55 above, S91 A-3.5). Produces a
  // per-entry-point per-role ChunkPlan tree for A-4 codegen consumption.
  // Per-role filtering at A-2.5 applies to componentNodeIds only; cells +
  // server-fns + vendor-units pending A-2.7 outer fixpoint + A-4 splitter.
  const rsResult = stage("RS", () => seams.pick("RS", runReachabilitySolver)({
    depGraph: dgResult.depGraph,
    routeMap: riResult.routeMap,
    batchPlan: bpResult.batchPlan,
    files: metaFiles,
    authGraph: agResult.graph,
    // PGO P1.2 — when --debug-perf is set, RS emits per-component
    // `[RS-COMPONENT N]` + `[RS-OUTER-FIXPOINT]` breakdown via `log`.
    debugPerf,
    log,
  }));
  collectErrors("RS", rsResult.errors);

  // Stage 8: CG (all files)
  // known-gaps-#6 (S152) — compute the dist output base dir from the
  // compile-unit source set BEFORE runCG so codegen can derive a stable,
  // identical dist-relative `_scrml_modules` registry key on both the
  // importer + exporter sides of the cross-file client module-loading
  // lowering (Approach B, §21.3). Mirrors the write-phase computation at
  // `computeOutputBaseDir([...cgResult.outputs.keys()])` — same source paths
  // (one output per input file), so the key matches the on-disk dist layout.
  const cgSourcePaths = metaFiles
    .map((f) => f.filePath || f.ast?.filePath)
    .filter(Boolean);
  const cgOutputBaseDir = computeOutputBaseDir(cgSourcePaths);

  // When selfHostModules.runCG is provided (or stageOverrides names the stage), the validated stage seam (pipeline-seam.ts) substitutes it.
  const _runCG = seams.pick("CG", runCG);
  // §14.8.9 — start this compile with an empty protect-flow registry (a prior
  // compile that threw mid-CG must not leak its per-file records into this one).
  takeProtectRegistry();
  // S469 (SECURITY, hardening) — during codegen, an engine / `<match>` body parse the type
  // system's failable walk never read is refused, never lowered (engine-body-reader.ts).
  setRawBodyWalkFloor(true);
  let cgResult;
  try {
  cgResult = stage("CG", () => _runCG({
    files: metaFiles,
    // s440-bootstrap-css-theme-t3 — the CSS sub-seam of CG (pipeline-seam.ts `CSS`): `generateCss`
    // itself unless a bootstrap stylesheet emitter is swapped in (identity pick → byte-identical).
    generateCss: seams.pick("CSS", generateCss),
    routeMap: riResult.routeMap,
    depGraph: dgResult.depGraph,
    protectAnalysis: paResult.protectAnalysis,
    // §14.8.10 (S455) — the compilation's ONE tenant set (stage TENANT-SCHEMA above).
    compilationTenant,
    // §14.8.10 item (1) (S457) — the SAME database scope the stage above used: codegen holds
    // every `?{}` it lowers to the program-body statement allow-list.
    compilationHasDatabase: compilationHasDb,
    // §40.8 / §39.2.1 (S480) — the entry `<program>` the endpoint Max-Age is read from.
    appEntryFilePaths: _appEntryFilePaths,
    batchPlan: bpResult.batchPlan,
    batchPlannerErrors: bpResult.errors,
    embedRuntime,
    sourceMap,
    mode,
    emitMachineTests,
    // Phase A8 / A6-5 (S76): when testMode is on, runCG emits `output.testJs`
    // for each file containing `~{}` test blocks; written to `<base>.test.js`
    // in the write-output section below.
    testMode,
    // §20.6 (F4=A) — production strip flag for the log() builtin.
    production,
    // S474 — a dev build keeps a failed query's driver text on the wire (sql-attempt.ts).
    devBuild,
    // ESM chunks arc (Unit 1) — client runtime module format. `"classic"`
    // (default) keeps the shared runtime byte-identical to pre-arc output;
    // `"esm"` emits it as an ES module. Surfaced via `--module-format`.
    moduleFormat,
    // S459 (§47.9.9) — runCG strips the artifacts it hashes itself (runtime, per-route
    // chunks, chunk boot script); page + worker bundles are stripped below, after the
    // import rewrites, by `shipClient`.
    stripShippedJs,
    // C15 — pass MOD's exportRegistry so codegen can identify cross-file
    // engine mount sites (`<engineVarName/>` resolving to `category: "engine"`)
    // and emit the §21.8 mount-position marker per SPEC §51.0.D.
    exportRegistry: moduleResult.exportRegistry,
    importedEngines: importedEnginesByFile,
    // g-impl1-match-miscompiles-hit-by-the-bootstrap (F11/F16) — the SAME
    // cross-file type map TS seeded from, so codegen's variant-payload registry
    // sees imported enums (positional binding, tag compare, constructors).
    importedTypesByFile,
    // known-gaps-#6 (S152) — pass MOD importGraph + dist outputBaseDir so the
    // cross-file _scrml_modules lowering (Approach B, §21.3) can identify
    // exporter files, derive identical registry keys, and emit topo-ordered
    // dependency <script> tags.
    importGraph: moduleResult.importGraph,
    outputBaseDir: cgOutputBaseDir,
    // A-2.1 — pass Stage 7.6 ReachabilityRecord. Empty at A-2.1; consumed
    // by A-4 codegen wave once A-2.2..A-2.7 land the closure analysis.
    reachabilityRecord: rsResult.record,
    // A-4.1 (S91) — Opt-in per-route artifact splitter (§40.9.7).
    // Off by default per OQ-A4-F; enables per-(EP, role, tier) chunk
    // descriptor production + chunks.json manifest emission.
    emitPerRoute,
    // Q-OPEN-5 — `--chunk-size-budget=<bytes>` CLI flag value. When
    // undefined, the route-splitter falls back to its default
    // `CHUNK_LARGE_SOFT_BUDGET_BYTES` (100 000).
    chunkSizeBudgetBytes,
    // PGO P1.1 (S102) — when `--debug-perf` is set, runCG aggregates
    // per-emit-* timings and emits a `[CG-EMIT] ...` breakdown via
    // `log` after the per-file loop. Hard-gated; when unset the
    // per-emit instrumentation is a single boolean check per site.
    debugPerf,
    log,
  }));
  } finally {
    setRawBodyWalkFloor(false);
  }
  // S462 — one seam for every ES-module emitter (server, `kind="tool"`, library):
  // a stdlib type with no run-time value (`:struct`) is erased from its `scrml:`
  // import by declared kind, so the module links (see eraseStdlibTypeOnlyImports).
  // The client bundle reads `_scrml_stdlib.NAME` by destructuring, where an absent
  // name is `undefined`, not a link error — it is not an ES import and is left alone.
  for (const [_eraseFile, _eraseOut] of cgResult?.outputs ?? []) {
    if (!_eraseOut) continue;
    for (const field of ["serverJs", "toolJs", "libraryJs"]) {
      if (typeof _eraseOut[field] === "string") {
        _eraseOut[field] = eraseStdlibTypeOnlyImports(_eraseOut[field], _eraseFile, moduleResult.exportRegistry);
      }
    }
  }
  // S457 — every placeholder is lowered by now; any that survived (a refused
  // construct) loses its compilation token here, before the emit gate reads,
  // reports or any write lands, and before the in-memory outputs a failed compile
  // still returns (it writes none — SPEC §2.2.1). The gate's shape test still sees
  // `__scrml_<name>__`.
  scrubPlaceholderTokenDeep(cgResult);
  // §6.6.9 / §20.5 (S449) — the codegen backstop E-INTERNAL-SESSION-AMBIENT-SERVER
  // reports a server `@session` lowering the front end MISSED. When route
  // inference already reported E-SESSION-AMBIENT-SERVER the backstop's hits are
  // the same reads, refused twice: report the author-facing code only (the
  // E-INTERNAL-BODY-TOP-DROPPED precedent — an internal floor does not fire when
  // the run already carries the real error).
  const _riRefusedSession = (riResult.errors ?? []).some((e) => e && e.code === "E-SESSION-AMBIENT-SERVER");
  // S465 r6 — a codegen BACKSTOP refusal (`cascadeOnly`: the server text guard, the
  // client comma-sequence refusal) is dropped when an earlier stage already failed the
  // compile — the precise diagnostic names the construct (runCG drops it against its
  // own errors; this is the same rule across stages).
  const _earlierFailed = allErrors.some((e) => e && (e.severity ?? "error") === "error" && !/^[WI]-/.test(String(e.code ?? "")));
  collectErrors("CG", (cgResult.errors ?? []).filter((e) =>
    !(_riRefusedSession && e && e.code === "E-INTERNAL-SESSION-AMBIENT-SERVER") &&
    !(_earlierFailed && e && e.cascadeOnly === true)));

  const durationMs = parseFloat((performance.now() - pipelineStart).toFixed(1));

  // ---------------------------------------------------------------------------
  // Stdlib bundling (OQ-2 — runtime resolution of `scrml:*` imports)
  //
  // Identify referenced stdlib specifiers from the TAB pass and copy a hand-
  // written shim per name into <outputDir>/_scrml/<name>.js. Emitted JS is
  // post-rewritten further down so each `import { ... } from "scrml:NAME"`
  // becomes `import { ... } from "./_scrml/NAME.js"` (relative to the
  // emitting file's location in the output tree).
  // ---------------------------------------------------------------------------
  const stdlibSpecifiers = collectStdlibSpecifiers(tabResults);
  // MCP V0 Sub-unit D — auto-include `scrml:mcp` in the stdlib bundle when
  // `<program mcp>` is set, even if no source file imports it directly. The
  // attribute IS the opt-in; the boot import lives in the build-time-
  // generated `_server.js` (commands/build.js), not in any TAB-parsed file,
  // so it would never reach collectStdlibSpecifiers naturally. Without this
  // splice, the `_server.js` boot would `import "./_scrml/mcp.js"` against a
  // missing file. Q4 (a) in SCOPING — compiler-internal stdlib; adopters do
  // not directly import it.
  if (mcpAutoActivated) {
    stdlibSpecifiers.add("mcp");
  }
  // (`bundledStdlib` — the first disk write — is computed below, after the
  // `beforeWrite` commit decision, so a refused build writes nothing at all.)

  // ---------------------------------------------------------------------------
  // D-4 (S296) — DIST-space reversal of an emitted server import specifier.
  //
  // `emit-server.ts` emits a local `.scrml` server import in DIST coordinate
  // space (`distRelativeServerSpecifier`). The dist tree strips a leading
  // `pages/` segment (SPEC §47.9.5), so `pages/login.scrml` lands at
  // `dist/login.server.js` and its source-space `../models/auth.scrml` import
  // must be emitted as `./models/auth.server.js`.
  //
  // The two consumers below reverse that specifier back to a SOURCE path so the
  // target can be found in `cgResult.outputs` (keyed by source path). Doing that
  // with `resolve(dirname(sourceFilePath), spec)` — SOURCE space — is off by
  // exactly one `pages/` segment for every importer under `pages/`. That blind
  // spot is WHY `W-SERVER-IMPORT-UNEMITTED` stayed silent on the D-4 reproducer
  // despite existing to catch precisely that runtime `Cannot find module`: it
  // validated in the ONE space where the path is always self-consistent, so the
  // guard shared the emitter's blind spot (the S276 shape — the oracle inherits
  // the implementation's coordinate assumption).
  //
  // Correct reversal is a FORWARD index, not an inverse transform: the inverse is
  // AMBIGUOUS (a dist `models/auth.server.js` could come from `models/auth.scrml`
  // OR from `pages/models/auth.scrml`). So map every compiled source to the
  // dist-relative `.server.js` path it writes — through the same `pathFor`
  // transform — and look the specifier up in that map.
  // ---------------------------------------------------------------------------

  // dist-relative `.server.js` path (POSIX, e.g. "customer/home.server.js")
  //   -> absolute SOURCE path of the `.scrml` that emits it.
  const distServerKeyToSource = new Map();
  // absolute SOURCE path -> its dist-relative directory ("." at the dist root).
  const distDirOfSource = new Map();
  if (cgOutputBaseDir && cgResult.outputs) {
    for (const fp of cgResult.outputs.keys()) {
      const abs = resolve(fp);
      // Mirrors `pathFor` below: the `pages/` strip applies to the DIRNAME only;
      // the basename is untouched.
      const relDir = stripPagesPrefix(dirname(relative(cgOutputBaseDir, abs)));
      const dir = (relDir === "." || relDir === "") ? "." : relDir;
      distDirOfSource.set(abs, dir);
      const key = (dir === "." ? "" : dir + "/") + basename(abs, ".scrml") + ".server.js";
      distServerKeyToSource.set(key, abs);
    }
  }

  /**
   * Reverse an emitted `./X.server.js` / `../X.server.js` import specifier back
   * to the absolute SOURCE path of the module it names.
   *
   * Tier 1 — DIST space: join the specifier onto the importer's dist directory
   *   and look the normalized key up in the forward index. This is what
   *   `emit-server.ts` emits whenever `outputBaseDir` is known.
   * Tier 2 — SOURCE space: the pre-D-4 reversal, retained because it is still
   *   EXACT for the legacy single-file callers where `emit-server.ts` falls back
   *   to a verbatim source-space specifier (no `outputBaseDir`), and because a
   *   specifier naming a module outside this compile unit must keep resolving to
   *   a non-output path so the callers treat it as external, exactly as before.
   *
   * The two tiers mirror emit-server's two emission modes one-for-one, so the
   * guard and the emitter cannot drift into disagreement.
   */
  function serverImportTargetSource(importerSourcePath, relServer) {
    const fromDir = distDirOfSource.get(resolve(importerSourcePath));
    if (fromDir !== undefined) {
      const specPosix = relServer.split(/[\\/]/).join("/");
      const hit = distServerKeyToSource.get(pathPosix.normalize(pathPosix.join(fromDir, specPosix)));
      if (hit) return hit;
    }
    return resolve(dirname(importerSourcePath), relServer.replace(/\.server\.js$/, ".scrml"));
  }

  // ---------------------------------------------------------------------------
  // W-SERVER-IMPORT-UNEMITTED (S208, Fix B) — cross-file server-import invariant.
  //
  // A server bundle that imports `from "./X.server.js"` produces a GREEN compile
  // but throws at RUNTIME when (a) X.server.js is never emitted (the imported
  // module is a pure-helper with no server content → `Cannot find module`), or
  // (b) X.server.js IS emitted but does not export an imported name (a
  // server-CALLED pure helper that route-infers into a handler — `auth.server.js`
  // emits the ROUTE `export const __ri_route_rolePath`, not `export const rolePath`
  // → missing export). Both are the "compiled-green != works" class
  // (g-pure-module-server-emit-missing). Fix A (emit-server tree-shaking) prunes
  // the CLIENT-only-used import, so a SURVIVING server-import is genuinely
  // referenced server-side; this warning is the cross-file defense-in-depth that
  // catches the residual broken shapes emit-server cannot see (no sibling-emission
  // knowledge). Runs on the COMPILE (before the write gate) so it fires in any
  // write mode; non-fatal — surfaces in result.warnings. Reverses the emitted
  // specifier through `serverImportTargetSource` above (DIST space first, SOURCE
  // space as the legacy fallback) and looks the result up in cgResult.outputs
  // (keyed by source path). It must NOT reverse in source space alone — see the
  // D-4 note above for why that made this very guard blind to the class it
  // exists to catch.
  // ---------------------------------------------------------------------------
  // Exported names declared in an emitted .server.js (ESM forms; errs toward
  // "exported" — an unmodeled form just means no false warning). Shared by the
  // invariant check and (s457) the re-export reconciliation.
  function serverExportedNamesOf(js) {
    const names = new Set();
    let m;
    const declRe = /\bexport\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/g;
    while ((m = declRe.exec(js))) names.add(m[1]);
    const braceRe = /\bexport\s*\{([^}]*)\}/g;
    while ((m = braceRe.exec(js))) {
      for (const part of m[1].split(",")) {
        const t = part.trim();
        if (!t) continue;
        const as = t.split(/\s+as\s+/); // `X as Y` exports Y; bare `X` exports X
        names.add((as[1] ?? as[0]).trim());
      }
    }
    if (/\bexport\s+default\b/.test(js)) names.add("default");
    return names;
  }

  function checkServerImportInvariant() {
    if (!cgResult.outputs) return;
    const outputByAbsSource = new Map();
    for (const [fp, out] of cgResult.outputs) outputByAbsSource.set(resolve(fp), out);

    const exportedNamesOf = serverExportedNamesOf;

    // `import D, { a, b as c } from "./X.server.js"` — default + named clause +
    // the relative .server.js path. Namespace `import * as X` is not matched.
    const importRe =
      /\bimport\s+(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["'](\.\.?\/[^"']+\.server\.js)["']/g;

    // Compile-wide dedup: one warning per DISTINCT broken-import shape (target +
    // kind + missing-name set), so a route-mis-inferred helper imported by many
    // per-route server bundles fires once, not once per bundle.
    const seen = new Set();
    // S458 (review F4) — an import of a name two `export *` bind differently is already
    // E-IMPORT-004 ("ambiguous", module-resolver.js). Its importer/target pair emits no
    // server link for that name; a "has no server content" / "missing export" warning on
    // the same pair would only misdirect, so that pair stays silent here.
    // S458 (re-review N2b) — the same for a MISSING name: an import of a name its
    // target does not export (pair `importer -> target`, name), and a re-export of a
    // missing name (the re-exporter emits no binding for it, so any importer reading
    // it through the re-exporter is covered). The E-IMPORT-004 is the report.
    const ambiguousPairs = new Set();
    const missingByPair = new Map(); // "importer\ntarget" -> Set<name>
    const missingReExported = new Map(); // re-exporter abs path -> Set<exported name>
    for (const e of allErrors) {
      if (!e || e.code !== "E-IMPORT-004" || !e.importerFile || !e.targetFile) continue;
      if (e.ambiguousStarName) {
        ambiguousPairs.add(resolve(e.importerFile) + "\n" + resolve(e.targetFile));
      } else if (e.missingName) {
        const k = resolve(e.importerFile) + "\n" + resolve(e.targetFile);
        if (!missingByPair.has(k)) missingByPair.set(k, new Set());
        missingByPair.get(k).add(e.missingName);
      } else if (e.reExportedMissingName) {
        const k = resolve(e.importerFile);
        if (!missingReExported.has(k)) missingReExported.set(k, new Set());
        missingReExported.get(k).add(e.reExportedMissingName);
      }
    }
    const reportedMissing = (importer, target, name) =>
      (missingByPair.get(resolve(importer) + "\n" + resolve(target))?.has(name) ?? false) ||
      (missingReExported.get(resolve(target))?.has(name) ?? false);
    for (const [filePath, output] of cgResult.outputs) {
      if (!output.serverJs) continue;
      const importerBase = basename(filePath, ".scrml");
      let m;
      importRe.lastIndex = 0;
      while ((m = importRe.exec(output.serverJs))) {
        const [, defaultName, namedClause, relServer] = m;
        // D-4: the emitted specifier is DIST-space — reverse it through the
        // forward index, not `resolve(dirname(source), spec)`.
        const targetAbs = serverImportTargetSource(filePath, relServer);
        const target = outputByAbsSource.get(targetAbs);
        if (!target) continue; // external / cross-unit / vendor — not our invariant
        if (ambiguousPairs.has(resolve(filePath) + "\n" + resolve(targetAbs))) continue; // S458 F4
        const targetBase = basename(targetAbs, ".scrml");
        const wanted = [];
        if (defaultName) wanted.push("default");
        if (namedClause) {
          for (const part of namedClause.split(",")) {
            const t = part.trim();
            if (t) wanted.push(t.split(/\s+as\s+/)[0].trim());
          }
        }
        // S458 N2b — every name this import reads is already an E-IMPORT-004.
        if (wanted.length > 0 && wanted.every((n) => reportedMissing(filePath, targetAbs, n))) continue;

        if (!target.serverJs) {
          // (a) MISSING-FILE — target emits no .server.js at all.
          const dk = "F|" + targetAbs;
          if (seen.has(dk)) continue;
          seen.add(dk);
          allErrors.push({
            stage: "CG",
            code: "W-SERVER-IMPORT-UNEMITTED",
            message: `Server bundle '${importerBase}.server.js' imports from '${relServer}', but '${targetBase}.scrml' has no server content and emits no .server.js — the import dangles at runtime ("Cannot find module"). Either use '${targetBase}' server-side so its .server.js is emitted, or keep its imports out of server code.`,
            file: filePath,
            line: 1,
            column: 1,
            severity: "warning",
          });
          continue;
        }
        // (b) MISSING-EXPORT — target emits .server.js but not all imported names.
        const exported = exportedNamesOf(target.serverJs);
        const missing = wanted.filter((n) => n && !exported.has(n) && !reportedMissing(filePath, targetAbs, n));
        if (missing.length > 0) {
          const dk = "E|" + targetAbs + "|" + missing.slice().sort().join(",");
          if (seen.has(dk)) continue;
          seen.add(dk);
          allErrors.push({
            stage: "CG",
            code: "W-SERVER-IMPORT-UNEMITTED",
            message: `Server bundle '${importerBase}.server.js' imports { ${missing.join(", ")} } from '${relServer}', but that .server.js exports no such name — the import fails at runtime (missing export). A server-CALLED pure helper that route-infers into a handler emits the route, not a value export.`,
            file: filePath,
            line: 1,
            column: 1,
            severity: "warning",
          });
        }
      }
    }
  }
  // ---------------------------------------------------------------------------
  // g-const-only-module-no-server-emit (sPA ss1 item 2) — on-import value-only
  // .server.js emission. Sibling fix to the S208 route-handler value-export
  // path: that closed the MISSING-EXPORT branch (a server-CALLED route-inferred
  // helper that emits a route, not a value); THIS closes the MISSING-FILE branch
  // (a const-only module that emits NO .server.js at all).
  //
  // A module whose exports are CONSTANTS / pure types only (no server fns / no
  // `?{}` / no channels) short-circuits to "" in generateServerJs (emit-server)
  // → no .server.js. But a server-side consumer that imports a VALUE const
  // by-name emits `import { CONST } from './mod.server.js'` → the file does not
  // exist → `Cannot find module` at runtime (warned MISSING-FILE below).
  //
  // RIGHT SCOPE (R3): emit the minimal value-only .server.js ONLY for a
  // const-only module that is ACTUALLY server-imported by-name — NOT for every
  // const-only module (that would emit dead .server.js files for client-only
  // modules + churn every baseline). The cross-file "who imports ./X.server.js"
  // knowledge lives HERE (same regex + source-path resolution
  // checkServerImportInvariant uses), so this runs BEFORE it: resolve the
  // dangling targets, emit their value-only .server.js, attach to the output;
  // the invariant check then sees `target.serverJs` exists and the MISSING-FILE
  // warning drops to 0. A module with NO server-importable value export emits
  // nothing (generateValueOnlyServerJs returns "") — the warning correctly
  // still fires (there is genuinely nothing to import).
  // ---------------------------------------------------------------------------
  // The outputs whose `.server.js` the value-only emitter wrote (S467 r9 — reconciled below).
  const valueOnlyOutputs = new Set();
  function emitValueOnlyServerJsForDanglingImports() {
    if (!cgResult.outputs) return;
    // Index file ASTs + output objects by absolute source path so a resolved
    // `./X.scrml` target can be located + run through generateValueOnlyServerJs.
    const astByAbsSource = new Map();
    for (const f of metaFiles) {
      if (f && f.filePath) astByAbsSource.set(resolve(f.filePath), f);
    }
    const outputByAbsSource = new Map();
    for (const [fp, out] of cgResult.outputs) outputByAbsSource.set(resolve(fp), out);
    // `import D, { a, b as c } from "./X.server.js"` — same shape the invariant
    // check matches — and (s457, §21.4) a re-export `export { a as b } from
    // "./X.server.js"`, which links X exactly like an import does. We only need the
    // relative `.server.js` path here.
    const importRe =
      /\b(?:import\s+(?:[A-Za-z_$][\w$]*\s*,?\s*)?(?:\{[^}]*\})?|export\s*\{[^}]*\})\s*from\s*["'](\.\.?\/[^"']+\.server\.js)["']/g;
    // Dedup so a target imported by many bundles is emitted once.
    const emittedFor = new Set();
    // s457 — to a FIXPOINT: a value-only `.server.js` materialized below may itself
    // re-export from a module with no server content (b re-exports c's const), and
    // that module's file is only needed once b's exists.
    let grew = true;
    while (grew) {
      grew = false;
      for (const [filePath, output] of cgResult.outputs) {
        if (!output.serverJs) continue;
        importRe.lastIndex = 0;
        let m;
        while ((m = importRe.exec(output.serverJs))) {
          const relServer = m[1];
          // D-4: same DIST-space reversal the invariant check uses — a source-space
          // reversal here silently fails to materialize the value-only
          // `.server.js` for any importer under `pages/`, and the guard then never
          // sees the dangling target either.
          const targetAbs = serverImportTargetSource(filePath, relServer);
          if (emittedFor.has(targetAbs)) continue;
          const target = outputByAbsSource.get(targetAbs);
          if (!target) continue; // external / cross-unit / vendor — not ours.
          if (target.serverJs) continue; // already has server content — fine.
          const targetAst = astByAbsSource.get(targetAbs);
          if (!targetAst) continue; // no AST for the target (shouldn't happen).
          // E-SQL-006 (§44.3, g-esql006) — the value-only emit can surface a compile
          // diagnostic (a `.prepare()` on a `?{}` in an EXPORTED async fn body that the
          // module-value-export path emits). Thread a local sink through and fold it
          // into the compile's error stream via collectErrors (same conversion the main
          // CG errors take), so the diagnostic is not silently discarded on this pass.
          const valueOnlyErrors = [];
          const valueOnly = generateValueOnlyServerJs(targetAst, valueOnlyErrors);
          if (valueOnlyErrors.length > 0) collectErrors("CG", valueOnlyErrors, targetAbs);
          emittedFor.add(targetAbs);
          if (!valueOnly) continue; // no server-importable value export → leave dangling (warning fires).
          // Attach the minimal value-only .server.js to the target output so the
          // parse-gate + write phase pick it up and the invariant check resolves.
          target.serverJs = valueOnly;
          valueOnlyOutputs.add(target);
          grew = true;
        }
      }
    }
    reconcileValueOnlyImports(outputByAbsSource);
  }

  // ---------------------------------------------------------------------------
  // S467 r9 (MED-1) — a value-only `.server.js` imports, from another local module,
  // only the names that module's emitted `.server.js` really exports. The value-only
  // emitter (emit-server `_generateValueOnlyServerJs`) writes an import for every name
  // its values reference — but an imported TYPE (an enum), a markup component, or any
  // name its module emits no server value for has no server export, and a module with
  // no server content has no `.server.js` at all. ESM does not degrade per name: one
  // such import made the WHOLE value-only module — and every server bundle importing
  // it — fail to load. Decided here, off the emitted output, once every value-only file
  // exists (the same rule `reconcileServerReExports` applies to re-exports). A name left
  // out is then simply not defined in that module: a value that reads it fails when it
  // runs, not the bundle.
  // ---------------------------------------------------------------------------
  function reconcileValueOnlyImports(outputByAbsSource) {
    const importLineRe = /^import\s*\{([^}]*)\}\s*from\s*(["'])(\.\.?\/[^"']+\.server\.js)\2;?[ \t]*$/gm;
    for (const [filePath, output] of cgResult.outputs) {
      if (!valueOnlyOutputs.has(output) || !output.serverJs) continue;
      output.serverJs = output.serverJs.replace(importLineRe, (line, clause, _q, relServer) => {
        const target = outputByAbsSource.get(serverImportTargetSource(filePath, relServer));
        if (!target) return line; // outside this compile — not ours to judge
        const exported = target.serverJs ? serverExportedNamesOf(target.serverJs) : new Set();
        const kept = clause.split(",").map((p) => p.trim()).filter(Boolean)
          .filter((p) => exported.has(p.split(/\s+as\s+/)[0].trim()));
        if (kept.length === 0) return "";
        return `import { ${kept.join(", ")} } from ${JSON.stringify(relServer)};`;
      });
    }
  }

  // ---------------------------------------------------------------------------
  // s457 (§21.4) — RE-EXPORTS ARE DECIDED OFF THE EMITTED OUTPUT. emit-server writes
  // `export { w as helper } from "./c.server.js"` for each local `.scrml` re-export
  // of a runtime value, but only c's own emission knows whether c.server.js really
  // exports `w` (an exported server OPERATION that is not async, a component const,
  // a local `export { a as b }`, or a module with no server file at all, emit none).
  // ESM does not degrade per name: one missing re-exported name makes the WHOLE
  // re-exporting module fail to link — every route in it, for every importer. So,
  // after every `.server.js` exists, each re-export line keeps only the names its
  // target exports (a line left empty is removed), to a fixpoint so a chain
  // (b re-exports c re-exports d) settles from the far end. A name dropped here
  // that a server bundle does import is then reported by
  // `checkServerImportInvariant` as W-SERVER-IMPORT-UNEMITTED (missing export),
  // exactly as for a direct import of a name the module does not export.
  // ---------------------------------------------------------------------------
  function reconcileServerReExports() {
    if (!cgResult.outputs) return;
    const outputByAbsSource = new Map();
    for (const [fp, out] of cgResult.outputs) outputByAbsSource.set(resolve(fp), out);
    const reExportRe = /^export\s*\{([^}]*)\}\s*from\s*(["'])(\.\.?\/[^"']+\.server\.js)\2;?[ \t]*$/gm;
    let changed = true;
    for (let pass = 0; changed && pass < outputByAbsSource.size + 2; pass++) {
      changed = false;
      for (const [filePath, output] of cgResult.outputs) {
        if (!output.serverJs || !output.serverJs.includes("export {")) continue;
        const next = output.serverJs.replace(reExportRe, (line, clause, _q, relServer) => {
          const target = outputByAbsSource.get(serverImportTargetSource(filePath, relServer));
          if (!target) return line; // outside this compile — not ours to judge
          const exported = target.serverJs ? serverExportedNamesOf(target.serverJs) : new Set();
          const kept = clause.split(",").map((p) => p.trim()).filter(Boolean)
            .filter((p) => exported.has(p.split(/\s+as\s+/)[0].trim()));
          if (kept.length === 0) return "";
          return `export { ${kept.join(", ")} } from ${JSON.stringify(relServer)};`;
        });
        if (next !== output.serverJs) {
          output.serverJs = next;
          changed = true;
        }
      }
    }
  }

  emitValueOnlyServerJsForDanglingImports();
  reconcileServerReExports();
  checkServerImportInvariant();
  runProtectFlow();

  // ---------------------------------------------------------------------------
  // §14.8.9 protected-column PROVENANCE FLOW (S441) — compile-wide. Each
  // protect-active file registered its strip records during CG; the flow runs
  // here over EVERY emitted server module of the compile, with `./X.server.js`
  // imports resolved to the module that emits it (the same reversal
  // `checkServerImportInvariant` uses), so a helper in another file is analysed
  // rather than guessed. Anything it cannot resolve is a host import and fails
  // closed. Raises E-PROTECT-006 + the (now truthful) I-PROTECT-STRIP-001.
  // ---------------------------------------------------------------------------
  function runProtectFlow() {
    const reg = takeProtectRegistry();
    if (reg.size === 0 || !cgResult.outputs) return;
    const regAbs = new Map();
    for (const [fp, v] of reg) regAbs.set(resolve(fp), v);
    const modules = [];
    const pathOfAbs = new Map();
    for (const [fp, out] of cgResult.outputs) {
      if (!out.serverJs) continue;
      const r = regAbs.get(resolve(fp));
      modules.push({ filePath: fp, js: out.serverJs, infos: r?.infos, spanOf: r?.spanOf });
      pathOfAbs.set(resolve(fp), fp);
    }
    const byFile = analyzeCompileProtectFlow(modules, (from, spec) => {
      if (!/^\.\.?\//.test(spec) || !spec.endsWith(".server.js")) return null;
      return pathOfAbs.get(resolve(serverImportTargetSource(from, spec))) ?? null;
    });
    for (const [fp, errs] of byFile) collectErrors("CG", errs, fp);
  }

  // S440 item 16 — plain-JS helpers that client JS imports are copied into
  // `<outputDir>/_scrml_local/` and the client specifier re-based to the copy
  // (see createClientHelperRelocator). Planned HERE, before the commit decision
  // and the emit gate, so its diagnostics reach both and the gate phase and the
  // write phase consult one memoized answer. The plan walks every client output
  // from its own dist dir (the `pathFor` computation), exactly as the gate and
  // write limbs do — an output whose dist dir IS its source dir needs no re-base
  // and so no copy (the helper already sits beside it in the served tree).
  // #1045 F1 — the dist artifacts the compiler itself writes that client JS
  // may name by a relative specifier already in DIST space (the esm-format
  // runtime import); `rewriteRelativeImportPaths` must leave those alone.
  // Shared by the plan, the gate phase and the write phase so all rewrite identically.
  const clientDistSpaceTargets = (outputDir && mode !== "library" && cgResult?.runtimeFilename)
    ? new Set([resolve(outputDir, cgResult.runtimeFilename)])
    : null;
  const clientHelperRelocator = (outputDir && cgOutputBaseDir && cgResult?.outputs)
    ? createClientHelperRelocator(outputDir, resolveProjectRoot(cgOutputBaseDir) ?? cgOutputBaseDir)
    : null;
  const clientRelocate = clientHelperRelocator ? clientHelperRelocator.relocate : null;
  if (clientHelperRelocator) {
    const planScrmlSources = new Set(cgResult.outputs.keys());
    for (const [filePath, output] of cgResult.outputs) {
      if (!output.clientJs) continue;
      const relDir = stripPagesPrefix(dirname(relative(cgOutputBaseDir, filePath)));
      const distDir = (relDir === "." || relDir === "") ? outputDir : join(outputDir, relDir);
      rewriteRelativeImportPaths(output.clientJs, filePath, distDir, planScrmlSources, cgOutputBaseDir, clientDistSpaceTargets, clientRelocate);
    }
    for (const e of clientHelperRelocator.errors) allErrors.push(e);
  }

  // Pre-write commit decision — see the `beforeWrite` option. The planned
  // `.server.js` set is read off `distServerKeyToSource` (the forward index built
  // through the write phase's `pathFor` transform), never re-derived here.
  //
  // SPEC §2.2.1 (S451 5(b); impl#1 exception granted S457 "1a"): "A compile that
  // reports one or more diagnostics of Error severity (§34) SHALL NOT produce a
  // runnable artifact. After such a compile, either no output file of that
  // compile exists, or the compile wrote no file — an output directory left by an
  // earlier compile is left exactly as it was, neither overwritten in part nor
  // deleted." So ANY fatal diagnostic known here refuses the write — not only the
  // application-scope codes `commands/refusal-gate.js` names. The later fatal
  // diagnostics are decided before the first byte too: the emitted-JS parse gate
  // (E-CODEGEN-INVALID-LOGIC) and the dist-path collision check (E-CG-015) both
  // run below before anything reaches `outputDir`. The callback is still asked
  // when the compile already failed, so a command can add its own refusal
  // diagnostics (build's E-MW-007 onion check) to the failure it reports.
  //
  // Two decisions, kept apart so a failed compile reports EXACTLY the
  // diagnostics it reported before S457 (only what lands on disk changes):
  //   `writeEligible` — the pre-S457 commit (write requested and the callback
  //     did not refuse). It still gates the pre-write checks that produce
  //     diagnostics: the stdlib bundle warnings, the emit gate, E-CG-015.
  //   `writeAborted` (below) — whether a byte is written: eligible, AND no
  //     fatal diagnostic before the decision, AND every pre-write check passed.
  const hasFatalBeforeWrite = allErrors.some((e) => !isNonFatalDiagnostic(e));
  let writeEligible = write;
  if (write && outputDir && typeof beforeWrite === "function") {
    const outputByAbsSource = new Map();
    for (const [fp, output] of cgResult.outputs ?? []) outputByAbsSource.set(resolve(fp), output);
    const plannedServerUnits = [];
    for (const [relPath, absSource] of distServerKeyToSource) {
      const output = outputByAbsSource.get(absSource);
      if (output && output.serverJs) plannedServerUnits.push({ relPath, source: output.serverJs });
    }
    writeEligible = beforeWrite({ errors: allErrors, outputDir, plannedServerUnits }) !== false;
  }

  // The stdlib names this run bundles — decided WITHOUT writing, so the emit
  // gate below checks the exact bytes the write phase would produce and the
  // shims are copied only once the gate has passed (a gate failure used to leave
  // `_scrml/*.js` behind in an otherwise-unwritten output directory).
  // S462 F4 — a module whose import is already refused (E-IMPORT-004 against its
  // export list) gets no second "has no runtime shim" warning: one report per cause.
  const _refusedStdlibModules = new Set(
    allErrors.filter(e => e && e.code === "E-IMPORT-004" && typeof e.stdlibModule === "string").map(e => e.stdlibModule),
  );
  const bundledStdlib = (writeEligible && outputDir)
    ? planStdlibBundle(stdlibSpecifiers, allErrors, _refusedStdlibModules)
    : new Set();
  // Set true once the first byte of this compile reaches `outputDir`.
  let artifactsWritten = false;

  // ---------------------------------------------------------------------------
  // Write output files
  // ---------------------------------------------------------------------------

  let fileCount = 0;
  // adopter-#82 FIX 1 — exact content-addressed (immutable-safe) artifact set,
  // dist-relative POSIX paths. Function-scoped so it reaches the return value;
  // populated in the write phase below. Empty for `write:false` / library mode.
  const hashedAssets = new Set();
  // S445 review F3 — dist-relative POSIX paths of every `.server.js` written this run.
  const writtenServerModules = new Set();
  // SPEC §47.13 — the client-asset manifest (g-static-server-serves-db-and-server-
  // source). `clientSeeds` records every artifact written FOR THE BROWSER
  // (documents, CSS, client bundles, the shared runtime, per-route chunks);
  // `collectClientAssets` closes it over their relative imports after the write
  // phase. Both static servers serve ONLY this set (plus passive media).
  const clientSeeds = new Set();
  let clientAssets = [];

  // §2.2.1 (S464 Q24 fix round 3) — the emitted-JS parse floor holds for EVERY compile,
  // not only one that writes. The gate below runs inside the write phase (it judges the
  // exact bytes written, after import re-basing); a `write: false` compile — the LSP,
  // `scrml check`-style callers, every in-process API use — skipped it and reported
  // exit 0 for artifacts that do not parse (S464 review R2-1/R2-3/R2-5: handler bodies
  // in `<each>` rows / `<match>` arms / component bodies, `when` bodies, function-
  // expression returns). Without a write, the artifacts are judged as emitted: import
  // re-basing and production stripping change specifiers / comments, never whether the
  // JS parses. Same artifacts, same validator, same prior-fatal suppression (Bug 70).
  if (!(writeEligible && outputDir) && validateEmit && cgResult?.outputs) {
    const priorFatal = allErrors.some((e) =>
      !(e.code?.startsWith("W-") || e.code?.startsWith("I-") || e.severity === "warning"
        || e.severity === "info" || e.code === "E-STYLE-CONFLICT"));
    if (!priorFatal) {
      const arts = [];
      const push = (sourceFile, artifact, contents) => {
        if (typeof contents === "string" && contents.length > 0) arts.push({ sourceFile, artifact, contents });
      };
      for (const [filePath, output] of cgResult.outputs) {
        const base = basename(filePath, ".scrml");
        push(filePath, `${base}.js`, output.toolJs);
        push(filePath, `${base}.server.js`, output.serverJs);
        push(filePath, `${base}.js`, output.libraryJs);
        push(filePath, `${base}.client.js`, output.clientJs);
        if (output.workerBundles) {
          for (const [name, workerJs] of output.workerBundles) push(filePath, workerBundleFilename(filePath, name), workerJs);
        }
      }
      if (mode !== "library" && cgResult.runtimeJs && cgResult.runtimeFilename) {
        push(cgResult.runtimeFilename, cgResult.runtimeFilename, cgResult.runtimeJs);
      }
      if (cgResult.chunks) for (const chunk of cgResult.chunks.values()) push(chunk.filename, chunk.filename, chunk.payloadJs);
      if (cgResult.chunksBootJs && cgResult.chunksBootFilename) push(cgResult.chunksBootFilename, cgResult.chunksBootFilename, cgResult.chunksBootJs);
      const gateErrors = validateEmittedArtifacts(arts,
        (name) => [...sourceByFile.values()].some((src) => typeof src === "string" && src.includes(name)));
      for (const ge of gateErrors) {
        allErrors.push({
          stage: "CG", code: ge.code, message: ge.message, file: ge.span?.file ?? "",
          line: ge.span?.line, column: ge.span?.col, severity: "error",
        });
      }
    }
  }

  if (writeEligible && outputDir) {
    // `writeAborted` short-circuits ALL writes below (stdlib shims, runtime chunk,
    // per-file client/server/library, per-route chunks + manifest) when the
    // compile has failed: a fatal diagnostic before the commit decision, the
    // emitted-JS parse gate (E-CODEGEN-INVALID-LOGIC), or the dist-path collision
    // check (E-CG-015). Nothing — not even `outputDir` itself — is created before
    // all of them have passed (SPEC §2.2.1: a compile that reports an error
    // writes no file). Declared here so every sibling write block in this scope
    // can guard on it.
    let writeAborted = hasFatalBeforeWrite;
    // `emitGateFailed` — the gate rejected an artifact; the per-file staging loop
    // (which raises E-CG-015) does not run over a gate-rejected output set.
    let emitGateFailed = false;

    // S459 (§47.9.9) — the production strip for page bundles + worker bundles, applied as the
    // LAST transform of their bytes (after the relative / stdlib import rewrites, which are the
    // final edits to the text) and BEFORE everything that reads or names those bytes: the emit
    // gate below, the #82 content-hash pre-pass, the write. The gate and the write each derive
    // the final bytes (the same calls, the same directory), so the strip is memoised on its input
    // text: both see one result and a fallback warns once. A bundle carrying a source map is
    // left as emitted — stripping would desynchronise the map from the file it describes.
    const shipMemo = new Map();
    const shipClient = (artifact, text, hasSourceMap = false) => {
      if (!stripShippedJs || hasSourceMap || typeof text !== "string" || text.length === 0) return text;
      const memo = shipMemo.get(text);
      if (memo !== undefined) return memo;
      const out = shipText(text, true, artifact, (a, m, reason) => {
        const w = shipStripFallbackWarning(a, m, reason);
        allErrors.push({ stage: "CG", code: w.code, message: w.message, file: a, severity: "warning" });
      });
      shipMemo.set(text, out);
      return out;
    };

    // -------------------------------------------------------------------------
    // Emitted-JS parse gate (Approach A -- ratified S141, A+D;
    // gate-emitted-js-parse-invariant-2026-05-29). Runs BEFORE any file write
    // so a failure leaves the output dir untouched ("no files were written").
    //
    // Parses every FINAL JS artifact (runtime chunk + each .client.js /
    // .server.js / library .js, after the stdlib-import rewrites that produce
    // the exact bytes that would land on disk + per-route chunk payloads) with
    // the in-process Acorn. Any artifact that does not parse pushes a hard
    // E-CODEGEN-INVALID-LOGIC error and ABORTS the write phase entirely (return
    // before mkdir/writeFileSync). This makes SPEC SS 2.2.1 a compile-time
    // invariant: a syntactically-invalid emit is a hard error, never a green
    // build shipping broken JS. In-tree precedent: meta-eval reparseEmitted /
    // E-META-EVAL-002 for ^{} meta output.
    //
    // Path note: every JS limb is rewritten from its OWN dist directory
    // (`gateDir`, the same computation as the write phase's `pathFor`), for the
    // relative re-base AND the stdlib-import rewrite, so the gated bytes are the
    // written bytes. (#1045 F1: the stdlib rewrite used to be outputDir-rooted
    // here, on the argument that the specifier never changes syntax validity —
    // true, but it left the gate checking bytes that are never written.)
    //
    // FLAG-GATED, default OFF. Perf admits always-on (~24 ms over the 8433-line
    // reference app, well inside SS 2.4), but the reference corpus ships
    // pre-existing invalid-JS artifacts whose fix is a separate codegen
    // fix-wave; always-on waits for that surface to close. See the
    // `validateEmit` option doc + progress.md for the surfaced backlog.
    // -------------------------------------------------------------------------
    // Bug 70 (§2.2.1 / §17.7.3) — suppress the emitted-JS parse gate when the
    // compile already has a FATAL error from an earlier stage. The gate's
    // contract is "the compiler emits VALID JS for VALID source" — its
    // diagnostic literally says "This is a compiler defect ... please report
    // it." When the source is already invalid (e.g. `@.` used outside an
    // `<each>` body → E-SYNTAX-064 at TS), codegen-of-invalid-source producing
    // a non-parsing artifact is EXPECTED, not a compiler defect; firing
    // E-CODEGEN-INVALID-LOGIC on top of the real (already-surfaced) error is
    // actively misleading. The build still fails (the prior fatal error fails
    // it) and no artifacts are written. We use the same fatal/non-fatal
    // partition as the final result split below (`isNonFatalDiagnostic`): only W-/I-
    // prefixes and warning/info severities are non-fatal.
    // (`clientDistSpaceTargets` / `clientRelocate` are computed above the
    // commit decision — shared by the plan, the gate phase and the write phase.)
    const hasPriorFatalError = allErrors.some((e) =>
      !(e.code?.startsWith("W-")
        || e.code?.startsWith("I-")
        || e.severity === "warning"
        || e.severity === "info"
        // E-STYLE-CONFLICT (§65.2) is a CSS same-property ambiguity — ORTHOGONAL
        // to JS emission. It is still fatal in the final result partition (fails
        // the build), but it must NOT gate the emitted-JS validity check: a
        // co-occurring E-CODEGEN-INVALID-LOGIC in the SAME run would otherwise be
        // masked (the style conflict does not make codegen emit invalid JS).
        || e.code === "E-STYLE-CONFLICT"));
    if (validateEmit && !hasPriorFatalError && cgResult.outputs) {
      const gateArtifacts = [];
      const pushArtifact = (sourceFile, artifact, contents) => {
        if (typeof contents === "string" && contents.length > 0) {
          gateArtifacts.push({ sourceFile, artifact, contents });
        }
      };
      // §64 A2 — the set of `.scrml` sources THIS build compiled (their
      // `<base>.js` outputs mirror the tree; see rewriteRelativeImportPaths).
      const emittedScrmlSources = new Set(cgResult.outputs.keys());
      for (const [filePath, output] of cgResult.outputs) {
        const base = basename(filePath, ".scrml");
        // The directory this file's artifacts are written to — the same
        // computation as the write phase's `pathFor` — so the gated bytes are
        // the bytes that get written (import specifiers are re-based from it).
        const _gateRelDir = cgOutputBaseDir
          ? stripPagesPrefix(dirname(relative(cgOutputBaseDir, filePath)))
          : ".";
        const gateDir = (_gateRelDir === "." || _gateRelDir === "") ? outputDir : join(outputDir, _gateRelDir);
        // §64 — standalone-tool module (kind="tool"): a single runnable `<base>.js`.
        if (output.toolJs) {
          let s = rewriteRelativeImportPaths(output.toolJs, filePath, gateDir, emittedScrmlSources, cgOutputBaseDir);
          s = rewriteStdlibImports(s, gateDir, outputDir, bundledStdlib);
          pushArtifact(filePath, `${base}.js`, s);
        }
        if (output.serverJs) {
          let s = rewriteRelativeImportPaths(output.serverJs, filePath, gateDir, emittedScrmlSources, cgOutputBaseDir);
          s = rewriteStdlibImports(s, gateDir, outputDir, bundledStdlib);
          pushArtifact(filePath, `${base}.server.js`, s);
        }
        // §64 A2 — INDEPENDENT (not else): a library-shaped output writes
        // `<base>.js` (build-wide library mode OR a tool build's library dep),
        // AND a browser output writes `<base>.client.js`. In a tool build an
        // ADDITIVE library dep carries BOTH (it stays a browser page consumer's
        // dep and becomes the tool's ES import). Pure browser-app outputs never
        // carry `libraryJs`; pure library-mode outputs never carry `clientJs` —
        // so this is byte-identical for both.
        if (output.libraryJs) {
          let s = rewriteRelativeImportPaths(output.libraryJs, filePath, gateDir, emittedScrmlSources, cgOutputBaseDir);
          s = rewriteStdlibImports(s, gateDir, outputDir, bundledStdlib);
          s = relocateHostGlobalImport(s, hostGlobalModuleSpecifier(gateDir, outputDir));
          pushArtifact(filePath, `${base}.js`, s);
        }
        // #1045 F1 — the SAME two rewrites the write phase applies to client JS,
        // so the gated bytes are the written bytes (an `import:host` binding or a
        // plain `.js` helper used client-side lands a source-space specifier here).
        if (output.clientJs) {
          let c = rewriteRelativeImportPaths(output.clientJs, filePath, gateDir, emittedScrmlSources, cgOutputBaseDir, clientDistSpaceTargets, clientRelocate);
          c = rewriteStdlibImports(c, gateDir, outputDir, bundledStdlib);
          // S459 — the gate judges the SHIPPED bytes (stripped under a production build).
          c = shipClient(`${base}.client.js`, c, Boolean(output.clientJsMap));
          pushArtifact(filePath, `${base}.client.js`, c);
          // §4.12.4 — the page's nested-program worker bundles are browser JS too.
          if (output.workerBundles) {
            for (const [name, workerJs] of output.workerBundles) {
              const wName = workerBundleFilename(filePath, name);
              pushArtifact(filePath, wName, shipClient(wName, workerJs));
            }
          }
        }
      }
      if (mode !== "library" && cgResult.runtimeJs && cgResult.runtimeFilename) {
        pushArtifact(cgResult.runtimeFilename, cgResult.runtimeFilename, cgResult.runtimeJs);
      }
      if (emitPerRoute && cgResult.chunks) {
        for (const chunk of cgResult.chunks.values()) {
          pushArtifact(chunk.filename, chunk.filename, chunk.payloadJs);
        }
      }
      if (emitPerRoute && cgResult.chunksBootJs && cgResult.chunksBootFilename) {
        pushArtifact(cgResult.chunksBootFilename, cgResult.chunksBootFilename, cgResult.chunksBootJs);
      }
      // Wording only (never an exemption): did the author's source text mention
      // a placeholder-shaped name the gate found? See validate-emit.ts.
      const gateErrors = validateEmittedArtifacts(gateArtifacts,
        (name) => [...sourceByFile.values()].some((src) => typeof src === "string" && src.includes(name)));
      if (gateErrors.length > 0) {
        for (const ge of gateErrors) {
          allErrors.push({
            stage: "CG",
            code: ge.code,
            message: ge.message,
            file: ge.span?.file ?? "",
            // The emit gate has NO `.scrml` source line/col — it fails at an
            // EMITTED-JS position it cannot map back to source (#519). Forward
            // them as undefined (NOT the old `?? 1` default) so the CLI
            // formatters omit the misleading `:<emittedLine>:<emittedCol>`
            // suffix; the emitted position + snippet stay in the message body.
            line: ge.span?.line,
            column: ge.span?.col,
            severity: "error",
          });
        }
        emitGateFailed = true;
        writeAborted = true;
        if (verbose) {
          log(`  [CG] Emit gate FAILED -- ${gateErrors.length} invalid artifact(s); no files written.`);
        }
      }
    }

    // (W-SERVER-IMPORT-UNEMITTED — the cross-file server-import invariant — runs
    // BEFORE this write gate, so it fires in any write mode; see checkServerImportInvariant.)

    // adopter-#82 FIX 1 — the EXACT set of content-addressed (immutable-safe)
    // artifacts this build produced, as dist-relative POSIX paths. Returned to
    // the caller so the generated production server serves `immutable` by SET
    // MEMBERSHIP — never by a filename SHAPE guess (which would wrongly mark a
    // dotted-but-unhashed `app.settings.js` immutable). The runtime + per-route
    // chunks are content-addressed independent of `contentHashAssets`; the page
    // bundles + CSS are added below only when the flag is on.
    if (mode !== 'library' && cgResult.runtimeJs && cgResult.runtimeFilename) {
      hashedAssets.add(cgResult.runtimeFilename);
    }
    if (cgResult.chunks) {
      for (const chunk of cgResult.chunks.values()) {
        if (chunk && chunk.filename) hashedAssets.add(chunk.filename);
      }
    }
    if (emitPerRoute && cgResult.chunksBootFilename) {
      hashedAssets.add(cgResult.chunksBootFilename);
    }

    // Per-file artifacts are STAGED by `writeOutput` below and flushed only after
    // every one has a collision-free dist path (E-CG-015), together with the
    // stdlib shims and the shared runtime — see "Commit the staged writes".
    const stagedWrites = []; // { targetDir, fullPath, contents }
    let hostGlobalModuleNeeded = false; // a written library `<base>.js` imports `_scrml/_global.js`

    if (!emitGateFailed && cgResult.outputs) {
      // F-COMPILE-001 Option A: preserve source-tree structure in dist/.
      // Compute the longest common directory prefix across all input files;
      // each output is written at outputDir + (filePath relative to that base).
      // Single-file invocation reduces to dirname(file) → flat output (unchanged).
      const sourcePaths = [...cgResult.outputs.keys()];
      const outputBaseDir = computeOutputBaseDir(sourcePaths);

      // F-COMPILE-001 Option B: pre-write collision detection.
      // After Option A this is a backstop — collisions are nearly impossible
      // unless two source files have literally identical absolute paths AND
      // the same basename, but we still guard against it for defense-in-depth
      // (and to catch any future flag/refactor that re-introduces flattening).
      // E-CG-015 is the spec-reserved code (§47.9, added by F-COMPILE-001).
      const writtenPaths = new Map(); // absDistPath → sourceFilePath that wrote it

      function pathFor(filePath, suffix) {
        // Compute the dist-relative directory + basename for this source file.
        // outputBaseDir is guaranteed non-null here because cgResult.outputs is non-empty.
        const base = basename(filePath, ".scrml");
        const relDirRaw = dirname(relative(outputBaseDir, filePath));
        // mpa-shell-clean-urls: strip the leading `pages/` segment from the
        // dist directory so route URLs (filesystem-inferred per §47.9.2 —
        // `pages/customer/loads.scrml` → `/customer/loads`) align with dist
        // paths (now `dist/customer/loads.html`). Without this strip, the
        // dist tree preserved `pages/` (matching §47.9.5 worked example) but
        // every URL needed an inverse-rewrite by the dev server. Stripping
        // unifies URL = dist path; static-file servers (S3, Netlify, Bun.serve)
        // resolve `/customer/loads` → `dist/customer/loads.html` trivially.
        //
        // Only `pages/` (the v0.3 canonical convention per §40.8.1 +
        // §47.9.2) is stripped. The legacy `routes/` prefix is preserved
        // as-is to avoid surprise URL shifts for existing apps that opted
        // into the legacy convention.
        //
        // The strip is segment-aligned: only an exact leading `pages` segment
        // (or `pages/...`) is removed. A file at outputBase named
        // `pages.scrml` keeps its dist name. A file at
        // outputBase/sub/pages/X.scrml is NOT stripped because the leading
        // segment is `sub`, not `pages` — this preserves outputBase semantics
        // when the user invokes the compiler with a non-`./` outputBase.
        // Issue #25: relDirRaw is a `dirname(relative())` → HOST separator, but
        // the `pages/` strip is `/`-oriented; a Windows `pages\auth` misses both
        // the `=== "pages"` and `startsWith("pages/")` branches → nested pages
        // keep the prefix → dist lands under `dist/pages/...` → the route 404s.
        // stripPagesPrefix normalizes `\`→`/` first (no-op on POSIX), then strips;
        // the `/`-separated result is re-nativized by `join()` for the FS write.
        const relDir = stripPagesPrefix(relDirRaw);
        // relative() may yield "." for files at outputBaseDir itself.
        const targetDir = (relDir === "." || relDir === "") ? outputDir : join(outputDir, relDir);
        return { targetDir, base, fullPath: join(targetDir, `${base}${suffix}`) };
      }

      function writeOutput(filePath, suffix, contents) {
        const { targetDir, fullPath } = pathFor(filePath, suffix);
        const prior = writtenPaths.get(fullPath);
        if (prior !== undefined && prior !== filePath) {
          // Distinct source files compute to the same dist path.
          // Hard error per §47.9 / §10.10 default. Refuse to overwrite.
          writeAborted = true;
          allErrors.push({
            stage: "CG",
            code: "E-CG-015",
            message:
              `E-CG-015: conflicting output paths — ` +
              `\`${prior}\` and \`${filePath}\` both compile to \`${fullPath}\`. ` +
              `Rename one of the source files or invoke the compiler on a smaller input set.`,
            file: filePath,
            severity: "error",
          });
          return false;
        }
        // Staged, not yet written: flushed after the loop once no E-CG-015 fired.
        stagedWrites.push({ targetDir, fullPath, contents });
        writtenPaths.set(fullPath, filePath);
        // §47.13 — a browser artifact (document, stylesheet, client bundle, hashed
        // or not, and a §4.12.4 worker bundle) seeds the client-asset manifest.
        // `.server.js`, library/tool `.js`, source maps and test files do not: a
        // library `.js` a client bundle imports is admitted by the import closure,
        // never by its suffix.
        if (suffix === ".html" || suffix.endsWith(".css") || /^\.client(\.[a-z0-9]+)?\.js$/.test(suffix)
          || suffix.endsWith(".worker.js")) {
          clientSeeds.add(relFromRoot(outputDir, fullPath));
        }
        // S445 review F3 — the server modules THIS compile wrote, so `scrml dev`
        // loads only those and never a stale `.server.js` an earlier compile left.
        if (suffix === ".server.js") writtenServerModules.add(relFromRoot(outputDir, fullPath));
        return true;
      }

      // §64 A2 — the set of `.scrml` sources THIS build compiled (their
      // `<base>.js` outputs mirror the tree; see rewriteRelativeImportPaths).
      const emittedScrmlSources = new Set(cgResult.outputs.keys());

      // -------------------------------------------------------------------
      // adopter-#82 — content-address page bundles + per-page CSS.
      //
      // Gated on `contentHashAssets` (build path only). The hash covers the
      // EXACT bytes written to disk (CRITICAL #3): for client.js that is the
      // post-rewrite string (relative re-base + stdlib), so the pre-pass runs the rewrites
      // ONCE and caches it for the write loop. Keys are dist-RELATIVE POSIX
      // paths (the artifact's true on-disk location per `pathFor`, incl. the
      // `pages/` strip), so a dependency shared across N page HTMLs resolves
      // to the SAME hashed name in every referrer (CRITICAL #2) — the hash is
      // a property of the target's content/location, never of the referrer.
      //
      // The `_scrml_modules` registry key is UNAFFECTED (CRITICAL #1): it is
      // the logical dist-relative `.scrml`→`.client.js` id derived in
      // emit-client.ts from absolute source paths, independent of the emitted
      // filename. Only the `<script src>` URL carries the hash.
      const hashAssets = contentHashAssets === true;
      const assetHashMap = new Map();       // distRelPosix(unhashed) -> distRelPosix(hashed)
      const finalClientByFile = new Map();  // filePath -> { contents, hash }
      const cssHashByFile = new Map();       // filePath -> hash
      const toPosixRel = (abs) => relative(outputDir, abs).split(/[\\/]/).join("/");
      const insertHashBeforeExt = (nameWithExt, hash) => {
        const i = nameWithExt.lastIndexOf(".");
        return i === -1
          ? `${nameWithExt}.${hash}`
          : `${nameWithExt.slice(0, i)}.${hash}${nameWithExt.slice(i)}`;
      };
      const posixNormalize = (p) => {
        const out = [];
        for (const s of p.split("/")) {
          if (s === "" || s === ".") continue;
          if (s === "..") {
            if (out.length && out[out.length - 1] !== "..") out.pop();
            else out.push("..");
          } else out.push(s);
        }
        return out.join("/");
      };
      const posixRelFrom = (fromDir, toPath) => {
        const from = fromDir ? fromDir.split("/").filter(Boolean) : [];
        const to = toPath.split("/").filter(Boolean);
        let i = 0;
        while (i < from.length && i < to.length && from[i] === to[i]) i++;
        return [...from.slice(i).map(() => ".."), ...to.slice(i)].join("/");
      };
      if (hashAssets) {
        for (const [filePath, output] of cgResult.outputs) {
          if (output.clientJs) {
            const { targetDir, fullPath } = pathFor(filePath, ".client.js");
            let c = rewriteRelativeImportPaths(output.clientJs, filePath, targetDir, emittedScrmlSources, cgOutputBaseDir, clientDistSpaceTargets, clientRelocate);
            c = rewriteStdlibImports(c, targetDir, outputDir, bundledStdlib);
            // S459 — strip BEFORE the hash: the content address names the shipped bytes.
            c = shipClient(`${basename(filePath, ".scrml")}.client.js`, c, Boolean(output.clientJsMap));
            const hash = fnv1aHash(c);
            finalClientByFile.set(filePath, { contents: c, hash });
            const relUn = toPosixRel(fullPath);
            const relHashed = insertHashBeforeExt(relUn, hash);
            assetHashMap.set(relUn, relHashed);
            hashedAssets.add(relHashed); // FIX 1 — exact immutable-set membership
          }
          if (output.css) {
            const { fullPath } = pathFor(filePath, ".css");
            const hash = fnv1aHash(output.css);
            cssHashByFile.set(filePath, hash);
            const relUn = toPosixRel(fullPath);
            const relHashed = insertHashBeforeExt(relUn, hash);
            assetHashMap.set(relUn, relHashed);
            hashedAssets.add(relHashed); // FIX 1 — exact immutable-set membership
          }
        }
      }
      // Rewrite `<script src>` / `<link href>` refs to `.client.js` / `.css`
      // in an HTML body to their hashed names. Resolves each ref against the
      // referring HTML's own dist dir, so nesting-relative forms (`../app.css`,
      // `sub/dep.client.js`) map to the right target regardless of depth. Refs
      // that resolve to no emitted artifact (external URLs, root-absolute, or
      // an unresolved path) are left untouched. Runtime (`scrml-runtime.<h>.js`)
      // and per-route chunk (`/<route>/<Role>.<tier>.<h>.js`, root-absolute)
      // refs never match the `.client.js`/`.css` tail, so no double-hashing.
      const rewriteHtmlAssetRefs = (html, htmlFilePath) => {
        if (!hashAssets || !html) return html;
        const { targetDir } = pathFor(htmlFilePath, ".html");
        const htmlDir = toPosixRel(targetDir); // "" at dist root, "customer" nested
        return html.replace(
          /((?:src|href)=")([^"]+?\.(?:client\.js|css))(")/g,
          (m, pre, ref, post) => {
            if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith("//") || ref.startsWith("/")) {
              return m; // scheme-qualified, protocol-relative, or root-absolute
            }
            const resolved = posixNormalize(htmlDir ? `${htmlDir}/${ref}` : ref);
            const hashed = assetHashMap.get(resolved);
            if (!hashed) return m;
            return `${pre}${posixRelFrom(htmlDir, hashed)}${post}`;
          },
        );
      };

      // S440 item 16 — classic format: a client bundle that carries a top-level
      // ES `import` (a plain-JS helper used client-side, now copied into dist)
      // is a SyntaxError as a classic `<script>`, so the page was dead on
      // arrival whatever the specifier. Such a page's client-bundle tags load as
      // `type="module"` instead. ALL of the page's bundle tags flip, not just
      // the importing one: module scripts run deferred, in document order, so
      // flipping one would make it run AFTER a classic bundle that reads its
      // `_scrml_modules[...]` registration. The shared runtime (and the
      // per-route chunk activation script) stay classic and still run first.
      // Pages with no importing bundle — every page before this fix that
      // worked — are byte-identical. esm already tags every script as a module.
      const importingClientBundles = new Set(); // dist-relative POSIX, unhashed AND hashed
      if (moduleFormat !== "esm") {
        for (const [filePath, output] of cgResult.outputs) {
          if (!output.clientJs) continue;
          const srcs = staticImportSources(output.clientJs);
          if (!srcs || srcs.length === 0) continue;
          const relUn = toPosixRel(pathFor(filePath, ".client.js").fullPath);
          importingClientBundles.add(relUn);
          if (assetHashMap.has(relUn)) importingClientBundles.add(assetHashMap.get(relUn));
        }
      }
      const CLIENT_BUNDLE_TAG_RE = /<script src="([^"]+?\.client(?:\.[0-9a-z]+)?\.js)"><\/script>/g;
      const promoteClassicModuleBundles = (html, htmlFilePath) => {
        if (importingClientBundles.size === 0 || !html) return html;
        const { targetDir } = pathFor(htmlFilePath, ".html");
        const htmlDir = toPosixRel(targetDir);
        let needsModule = false;
        for (const m of html.matchAll(CLIENT_BUNDLE_TAG_RE)) {
          const ref = m[1];
          if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith("//") || ref.startsWith("/")) continue;
          if (importingClientBundles.has(posixNormalize(htmlDir ? `${htmlDir}/${ref}` : ref))) {
            needsModule = true;
            break;
          }
        }
        if (!needsModule) return html;
        return html.replace(CLIENT_BUNDLE_TAG_RE, (m, ref) => `<script type="module" src="${ref}"></script>`);
      };

      // ESM chunks arc (Unit 3) — content-hash the in-chunk ES `import` URLs.
      //
      // Under `--module-format=esm` each client chunk emits cross-chunk imports
      // (`import * as __scrml_dep_0 from "./types.client.js"`). Content-hashing
      // renames the chunk FILES + the HTML `<script src>` refs (above), but the
      // in-chunk specifier still names the PRE-hash file → 404 → the module
      // graph fails to link (`g-esm-build-content-hash-import-urls`). Rewrite
      // every `.client.js` import specifier to its hashed name, resolved against
      // the importing chunk's own dist dir (same coordinate space + assetHashMap
      // the HTML rewrite uses, so a shared dep resolves to ONE hashed name in
      // every importer).
      //
      // The runtime import (`… from "./scrml-runtime.<hash>.js"`) already carries
      // the codegen-baked hash and does NOT end in `.client.js`, so the regex
      // leaves it untouched (no double-hash). ES module specifiers MUST be
      // `./`/`../`-relative — `posixRelFrom` drops a same-dir `./`, so it is
      // re-added (a bare `types.client.<hash>.js` would be an unresolvable BARE
      // specifier in a browser).
      //
      // esm-gated: classic chunk bodies link via the `_scrml_modules` registry
      // (no `import … from "*.client.js"` at all), so classic bytes are
      // untouched — but the format guard makes that explicit + belt-and-suspenders.
      const rewriteChunkImportRefs = (js, chunkFilePath) => {
        if (!hashAssets || moduleFormat !== "esm" || !js) return js;
        const { targetDir } = pathFor(chunkFilePath, ".client.js");
        const chunkDir = toPosixRel(targetDir); // "" at dist root, "dispatch" nested
        // `\s*`, not `\s+`: a production build strips the bytes first (S459, §47.9.9), and
        // the stripped text reads `from"./types.client.js"` — still an ES import clause.
        return js.replace(
          /(\bfrom\s*")([^"]+?\.client\.js)(")/g,
          (m, pre, ref, post) => {
            if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith("//") || ref.startsWith("/")) {
              return m; // scheme-qualified, protocol-relative, or root-absolute
            }
            const resolved = posixNormalize(chunkDir ? `${chunkDir}/${ref}` : ref);
            const hashed = assetHashMap.get(resolved);
            if (!hashed) return m;
            const rel = posixRelFrom(chunkDir, hashed);
            const spec = rel.startsWith(".") ? rel : `./${rel}`;
            return `${pre}${spec}${post}`;
          },
        );
      };

      for (const [filePath, output] of cgResult.outputs) {
        // GITI-009 + OQ-2: post-codegen rewrites for emitted JS.
        //   - rewriteRelativeImportPaths: ./*.js relative imports point at
        //     the source-tree path (so output JS resolves correctly when
        //     output dir != source dir).
        //   - rewriteStdlibImports: scrml:NAME specifiers point at the
        //     bundled <outputDir>/_scrml/NAME.js shim, with the relative
        //     path computed from the file's actual targetDir (which may be
        //     nested under outputDir per F-COMPILE-001 Option A).
        // §64 — a kind="tool" program emits a single runnable module `<base>.js`
        // (NO html / client / CSRF / server-route split). Written and returned.
        if (output.toolJs) {
          const { targetDir } = pathFor(filePath, ".js");
          let s = rewriteRelativeImportPaths(output.toolJs, filePath, targetDir, emittedScrmlSources, cgOutputBaseDir);
          s = rewriteStdlibImports(s, targetDir, outputDir, bundledStdlib);
          if (writeOutput(filePath, ".js", s)) fileCount++;
        }
        if (output.serverJs) {
          const { targetDir } = pathFor(filePath, ".server.js");
          let s = rewriteRelativeImportPaths(output.serverJs, filePath, targetDir, emittedScrmlSources, cgOutputBaseDir);
          s = rewriteStdlibImports(s, targetDir, outputDir, bundledStdlib);
          if (writeOutput(filePath, ".server.js", s)) fileCount++;
        }
        // §64 A2 — INDEPENDENT writes (not else): a library-shaped output writes
        // `<base>.js`; a browser output writes `<base>.client.js` + html. A tool
        // build's ADDITIVE library dep carries BOTH `libraryJs` (the tool's ES
        // import) AND `clientJs` (a co-resident browser page's `_scrml_modules`
        // dep). Filenames never collide. Pure browser-app / pure library-mode
        // outputs carry only one, so both are byte-identical.
        if (output.libraryJs) {
          const { targetDir } = pathFor(filePath, ".js");
          let s = rewriteRelativeImportPaths(output.libraryJs, filePath, targetDir, emittedScrmlSources, cgOutputBaseDir);
          s = rewriteStdlibImports(s, targetDir, outputDir, bundledStdlib);
          // S458 — a browser may load the library module, and refuses a `data:` import
          // under a `script-src 'self'` CSP: the alias comes from a written
          // same-origin `_scrml/_global.js` instead (staged after this loop).
          const relocated = relocateHostGlobalImport(s, hostGlobalModuleSpecifier(targetDir, outputDir));
          if (relocated !== s) hostGlobalModuleNeeded = true;
          s = relocated;
          if (writeOutput(filePath, ".js", s)) fileCount++;
        }
        if (output.clientJs) {
          // Client JS gets BOTH rewrites, exactly like the limbs above (#1045 F1):
          // GITI-009 relative-path re-basing — a plain `.js` helper or an
          // `import:host` binding used client-side is emitted with its
          // source-space specifier — and scrml:NAME rewrites. The runtime
          // import (dist-space already) is exempt via `clientDistSpaceTargets`.
          // The gate phase applies the same two calls from the same directory.
          const { targetDir } = pathFor(filePath, ".client.js");
          if (hashAssets) {
            // #82 — write the content-addressed name; `finalClientByFile`
            // already carries the post-rewrite (relative + stdlib) bytes + hash.
            const cached = finalClientByFile.get(filePath);
            let c = cached.contents;
            // ESM chunks arc (Unit 3) — rewrite the in-chunk ES `import` URLs to
            // the hashed dep names (no-op for classic; the chunk's own filename
            // hash stays `cached.hash`, computed on the pre-rewrite bytes).
            c = rewriteChunkImportRefs(c, filePath);
            // CRITICAL #4 — keep the `.map` sibling name and the embedded
            // `//# sourceMappingURL` in lockstep with the hashed js name.
            if (output.clientJsMap) {
              const b = basename(filePath, ".scrml");
              c = c.replace(
                `sourceMappingURL=${b}.client.js.map`,
                `sourceMappingURL=${b}.client.${cached.hash}.js.map`,
              );
            }
            if (writeOutput(filePath, `.client.${cached.hash}.js`, c)) fileCount++;
          } else {
            let c = rewriteRelativeImportPaths(output.clientJs, filePath, targetDir, emittedScrmlSources, cgOutputBaseDir, clientDistSpaceTargets, clientRelocate);
            c = rewriteStdlibImports(c, targetDir, outputDir, bundledStdlib);
            c = shipClient(`${basename(filePath, ".scrml")}.client.js`, c, Boolean(output.clientJsMap));
            if (writeOutput(filePath, ".client.js", c)) fileCount++;
          }
          // §4.12.4 — each nested `<program name=…>` worker is a separate bundle,
          // written beside the page so the page's `new Worker("<page>-<name>.worker.js")`
          // resolves (dpa-056 D1: the bundles were built in memory and never
          // written, so every worker 404'd). Only a browser page instantiates
          // workers, so only an output carrying client JS writes them. Never
          // content-hashed: the URL is baked into the client bundle's bytes.
          if (output.workerBundles) {
            for (const [name, workerJs] of output.workerBundles) {
              const shipped = shipClient(workerBundleFilename(filePath, name), workerJs);
              if (writeOutput(filePath, workerBundleSuffix(name), shipped)) fileCount++;
            }
          }
        }
        if (output.html) {
          // #82 — rewrite `.client.js`/`.css` refs to their hashed names
          // (no-op when hashAssets is off).
          const htmlOut = promoteClassicModuleBundles(rewriteHtmlAssetRefs(output.html, filePath), filePath);
          if (writeOutput(filePath, ".html", htmlOut)) fileCount++;
        }
        if (output.css) {
          const cssSuffix = hashAssets ? `.${cssHashByFile.get(filePath)}.css` : ".css";
          if (writeOutput(filePath, cssSuffix, output.css)) fileCount++;
        }
        // Source map files (only written when sourceMap:true was passed to compileScrml)
        if (output.clientJsMap) {
          // #82 — the `.map` sibling name tracks the hashed js name.
          const mapSuffix = hashAssets && finalClientByFile.has(filePath)
            ? `.client.${finalClientByFile.get(filePath).hash}.js.map`
            : ".client.js.map";
          if (writeOutput(filePath, mapSuffix, output.clientJsMap)) {
            const { base } = pathFor(filePath, mapSuffix);
            if (verbose) log(`  [CG] Wrote source map: ${base}${mapSuffix}`);
          }
        }
        if (output.serverJsMap) {
          if (writeOutput(filePath, ".server.js.map", output.serverJsMap)) {
            const { base } = pathFor(filePath, ".server.js.map");
            if (verbose) log(`  [CG] Wrote source map: ${base}.server.js.map`);
          }
        }
        // §51.13 — auto-generated machine property tests
        if (output.machineTestJs) {
          if (writeOutput(filePath, ".machine.test.js", output.machineTestJs)) {
            fileCount++;
            const { base } = pathFor(filePath, ".machine.test.js");
            if (verbose) log(`  [CG] Wrote machine property tests: ${base}.machine.test.js`);
          }
        }
        // Phase A8 / A6-5 (S76): user-authored ~{} test blocks compiled to
        // bun:test JS with `test-bind` dispatch hooks already wired. Only
        // emitted when `testMode` is true; production builds (testMode:false)
        // produce no testJs per SPEC §19.12.7 0-byte production cost guarantee.
        if (output.testJs) {
          if (writeOutput(filePath, ".test.js", output.testJs)) {
            fileCount++;
            const { base } = pathFor(filePath, ".test.js");
            if (verbose) log(`  [CG] Wrote user tests: ${base}.test.js`);
          }
        }
      }

      // S458 — the same-origin alias module a written library `<base>.js` imports
      // (see relocateHostGlobalImport). A user source that would compile onto the
      // same path is an E-CG-015 collision, as for any two artifacts.
      if (hostGlobalModuleNeeded) {
        const fullPath = join(outputDir, HOST_GLOBAL_MODULE_PATH);
        const prior = writtenPaths.get(fullPath);
        if (prior !== undefined) {
          writeAborted = true;
          allErrors.push({
            stage: "CG",
            code: "E-CG-015",
            message:
              `E-CG-015: conflicting output paths — \`${prior}\` compiles to \`${fullPath}\`, ` +
              `where the compiler writes its host-global alias module. Rename the source file.`,
            file: prior,
            severity: "error",
          });
        } else {
          stagedWrites.push({ targetDir: dirname(fullPath), fullPath, contents: HOST_GLOBAL_MODULE_TEXT });
          writtenPaths.set(fullPath, "<scrml host-global alias module>");
        }
      }
    }

    // -------------------------------------------------------------------------
    // Commit the staged writes (SPEC §2.2.1). Reached only when every pre-write
    // check passed: no fatal diagnostic before the commit decision, the emit
    // gate, and the E-CG-015 path-collision check over the whole output set. A
    // collision found mid-loop used to leave the runtime and every artifact
    // staged before it on disk; now the compile writes nothing at all.
    // -------------------------------------------------------------------------
    if (!writeAborted) {
      mkdirSync(outputDir, { recursive: true });
      artifactsWritten = true;
      // No diagnostics sink: `planStdlibBundle` already pushed the bundle warnings.
      const shimsBundled = bundleStdlibForRun(stdlibSpecifiers, outputDir, verbose ? log : null, null);
      // The stdlib-import rewrites were computed from `planStdlibBundle`; the
      // copy must have bundled exactly that set or the rewritten specifiers
      // point at files that are not there.
      if (shimsBundled.size !== bundledStdlib.size || [...shimsBundled].some((n) => !bundledStdlib.has(n))) {
        throw new Error(
          `compileScrml: stdlib bundle plan diverged from the copy — planned ` +
          `[${[...bundledStdlib].sort().join(", ")}], bundled [${[...shimsBundled].sort().join(", ")}]. ` +
          "This is a compiler bug. Please report it.");
      }
      // In browser mode, write the shared runtime file (not needed in library mode)
      if (mode !== 'library' && cgResult.runtimeJs && cgResult.runtimeFilename) {
        writeFileSync(join(outputDir, cgResult.runtimeFilename), cgResult.runtimeJs);
        clientSeeds.add(cgResult.runtimeFilename);
        if (verbose) log(`  [CG] Wrote shared runtime: ${cgResult.runtimeFilename}`);
      }
      for (const w of stagedWrites) {
        mkdirSync(w.targetDir, { recursive: true });
        writeFileSync(w.fullPath, w.contents);
      }
    } else {
      // Nothing was written; nothing this compile planned is reported as written.
      fileCount = 0;
      clientSeeds.clear();
      writtenServerModules.clear();
      hashedAssets.clear();
      if (verbose) log(`  [CG] Write refused -- no files written to ${outputDir}.`);
    }

    // -------------------------------------------------------------------------
    // S91 A-4.1 — Per-route chunk file writes.
    //
    // When `--emit-per-route` is set AND runCG produced chunk descriptors,
    // write one file per chunk at `<outputDir>/<route-path>/<RoleVariant>.
    // <tier>.<8-char-hash>.js` (OQ-A4-C filename convention). Also write
    // `<outputDir>/chunks.json` per OQ-A4-A always-emit ratification.
    //
    // Post-A-4.6: every chunk's filename carries the real FNV-1a base36
    // content-addressed hash (§47.5 / §40.9.8 / §47.1.3). The A-4.1
    // placeholder `"00000000"` is replaced by `finalizeChunkHash` in
    // route-splitter.ts before any descriptor surfaces here. Empty
    // tier-N chunks still carry a deterministic real-hash filename;
    // the file write is elided when payloadJs is empty (per A-4.3
    // empty-payload skip below) but the chunks.json manifest still
    // references the chunk by hash so adopter tooling can replay the
    // deterministic-from-source contract end-to-end.
    // -------------------------------------------------------------------------
    if (!writeAborted && emitPerRoute && cgResult.chunks && cgResult.chunksManifest) {
      // S91 A-4.3 — surface per-tier byte totals in the verbose log so
      // adopters can sanity-check the tier-1 idle-prefetch payload
      // budget at a glance. S91 A-4.4 extends this to tier-2 chunks;
      // in v0.3 RS A-2.5 floor admits NO intra-route tier-2 content
      // (the dominant tier-2 surface is cross-route hover-prefetch,
      // which fetches OTHER routes' INITIAL chunks — not these
      // tier-2 files), so the tier-2 count is typically zero.
      let tier1Count = 0;
      let tier1Bytes = 0;
      let tier2Count = 0;
      let tier2Bytes = 0;
      for (const chunk of cgResult.chunks.values()) {
        // S91 A-4.3 — Skip the file write when the chunk has an empty
        // payload AND is a non-initial tier. The initial chunk always
        // ships even with an all-empty admission set (it carries the
        // IIFE shell + chunk header comment); the tier-1 / tier-2 /
        // tier-N chunks emit a file ONLY when there is admitted content
        // to serve.
        //
        // Empty-tier elision is normative per SPEC §40.9.9 worked
        // example (viewer=Driver `prefetch_tier_1(/) = {}`): no tier-1
        // file is written, and the per-file `.client.js` runtime
        // tree-shakes `_scrml_prefetch_tier1` (no chunk references it).
        if (chunk.tier !== "initial" && chunk.payloadJs === "") {
          continue;
        }

        // The chunk filename is dist-relative; join with outputDir.
        const chunkPath = join(outputDir, chunk.filename);
        mkdirSync(dirname(chunkPath), { recursive: true });
        writeFileSync(chunkPath, chunk.payloadJs);
        clientSeeds.add(relFromRoot(outputDir, chunkPath));
        fileCount++;
        const byteLen = Buffer.byteLength(chunk.payloadJs, "utf8");
        if (chunk.tier === "tier1") {
          tier1Count++;
          tier1Bytes += byteLen;
        } else if (chunk.tier === "tier2") {
          tier2Count++;
          tier2Bytes += byteLen;
        }
        if (verbose) {
          // S91 A-4.2 — surface chunk byte count in the verbose log so
          // adopters can sanity-check the per-tier payload size budget.
          log(`  [CG] Wrote chunk: ${chunk.filename} (${byteLen} B)`);
        }
      }
      // s444-csp-inline-chunks — the build's chunk-activation script
      // (`_SCRML_CHUNKS` manifest + role bootstrap), referenced by every
      // augmented page as a same-origin `<script src>` (never inline, so it
      // runs under `headers="strict"`'s `default-src 'self'`).
      if (cgResult.chunksBootJs && cgResult.chunksBootFilename) {
        writeFileSync(join(outputDir, cgResult.chunksBootFilename), cgResult.chunksBootJs);
        clientSeeds.add(cgResult.chunksBootFilename);
        fileCount++;
        if (verbose) log(`  [CG] Wrote chunk activation script: ${cgResult.chunksBootFilename}`);
      }

      const manifestPath = join(outputDir, "chunks.json");
      // A-4.6 — pass `cgResult.chunks` so the on-disk JSON resolves
      // ChunkKey → URL-style content-addressed filename per the
      // adopter-facing shape (`"/<route>/<role>.<tier>.<hash>.js"`).
      // See `serializeChunksManifest` dual-shape rationale.
      const manifestBody = serializeChunksManifest(cgResult.chunksManifest, cgResult.chunks);
      writeFileSync(manifestPath, manifestBody);
      fileCount++;
      if (verbose) {
        const manifestBytes = Buffer.byteLength(manifestBody, "utf8");
        log(`  [CG] Wrote chunks manifest: chunks.json (${manifestBytes} B)`);
      }

      // ---------------------------------------------------------------------
      // MCP V0 Sub-unit A — compile-time descriptor sidecars.
      //
      // Four read-only descriptor surfaces consumed by `scrml:mcp` v0
      // (Sub-unit C, sequenced later). Emitted next to `chunks.json` in
      // `<outputDir>/`, gated by the same `--emit-per-route` flag (Sub-unit
      // D auto-flips this flag when `<program mcp>` is present — out of
      // scope here). Authority: docs/changes/mcp-v0-devtools-scoping/SCOPING.md
      // §3 Sub-unit A.
      //
      // Degenerate-app case (SCOPING §5 Risk 6): zero-engine / zero-form /
      // zero-channel / zero-server-fn apps emit `[]` for the respective
      // sidecar — every adopter app gets the four files unconditionally so
      // the MCP server has predictable contracts to read.
      // ---------------------------------------------------------------------
      // server-keyword-eliminate-2026-06-10 (D1): thread the RI routeMap so the
      // server-fn descriptor extractor surfaces INFERRED-server fns (escalating
      // body, no `server` keyword) — not just keyword-marked `server function`s.
      const mcpDescriptors = buildMcpDescriptors(tabResults, riResult.routeMap);
      const sidecarSpecs = [
        { name: "engines.json", body: mcpDescriptors.engines },
        { name: "forms.json", body: mcpDescriptors.forms },
        { name: "channels.json", body: mcpDescriptors.channels },
        { name: "serverfns.json", body: mcpDescriptors.serverFns },
      ];
      for (const spec of sidecarSpecs) {
        const sidecarPath = join(outputDir, spec.name);
        const sidecarBody = JSON.stringify(spec.body, null, 2);
        writeFileSync(sidecarPath, sidecarBody);
        fileCount++;
        if (verbose) {
          const sidecarBytes = Buffer.byteLength(sidecarBody, "utf8");
          log(`  [CG] Wrote MCP descriptor: ${spec.name} (${spec.body.length} entries, ${sidecarBytes} B)`);
        }
      }

      if (verbose) {
        // A-4.3 tier-1 summary — single-line aggregate over all (EP,
        // role) chunks. Useful at the CLI level to confirm the idle-
        // prefetch budget at a glance ("0 tier-1 files at 0 B" means
        // the build's playable surfaces all admit their content at
        // initial render — typical for small fixtures + the §40.9.9
        // worked example).
        log(`  [CG] Tier-1 idle-prefetch chunks: ${tier1Count} file(s), ${tier1Bytes} B total`);
        // A-4.4 tier-2 summary — typically "0 file(s), 0 B" in v0.3 per
        // the RS A-2.5 intra-route tier-2 admission floor. The dominant
        // tier-2 surface is the cross-route hover-prefetch path, which
        // fetches OTHER routes' INITIAL chunks — not files counted here.
        log(`  [CG] Tier-2 intra-route prefetch chunks: ${tier2Count} file(s), ${tier2Bytes} B total`);
      }
    }

    // S440 item 16 — copy the client-reachable plain-JS helpers into dist
    // (`_scrml_local/`). Every copy is SEEDED into the §47.13 manifest: the
    // relocator's validated copy set is the one source of truth for what client
    // JS reaches (it was planned from client imports by acorn). The closure's
    // text scan cannot be trusted to re-find a minified helper's imports
    // (`import{t}from"./dep.js"`), which used to leave a copied dep unservable.
    // `collectClientAssets` still applies the denied-class check to every seed.
    // Fail-closed: a build with any relocation error copies NOTHING.
    if (!writeAborted && clientHelperRelocator && clientHelperRelocator.errors.length === 0
      && clientHelperRelocator.copies.size > 0) {
      for (const dest of clientHelperRelocator.copies.keys()) clientSeeds.add(relFromRoot(outputDir, dest));
      const n = clientHelperRelocator.writeCopies();
      fileCount += n;
      if (verbose) log(`  [CG] Copied ${n} client helper module(s) -> ${CLIENT_HELPER_DIR}/`);
    }

    // SPEC §47.13 — close the browser artifacts over their relative imports and
    // record the result beside the build output. The manifest is a DOTFILE, so the
    // policy that reads it can never serve it. Not counted in `fileCount`: it is
    // compiler bookkeeping, not a compiled artifact.
    if (!writeAborted) {
      clientAssets = collectClientAssets(outputDir, clientSeeds);
      writeFileSync(
        join(outputDir, CLIENT_ASSET_MANIFEST),
        JSON.stringify({ clientAssets }, null, 2) + "\n",
      );
    }
  } else if (!write && cgResult.outputs) {
    // Still count outputs even when not writing
    for (const [, output] of cgResult.outputs) {
      if (output.serverJs) fileCount++;
      if (output.clientJs) fileCount++;
      if (output.libraryJs) fileCount++;
      if (output.html) fileCount++;
      if (output.css) fileCount++;
      if (output.testJs) fileCount++;
    }
  }


  // Diagnostic-stream partition (S93 fix — info-level no longer fatal).
  //
  // result.errors: fatal diagnostics that should fail the build. Includes
  //   E-* prefix codes + any diagnostic with severity:"error" + any
  //   diagnostic with no prefix/severity (defensive default).
  //
  // result.warnings: non-fatal diagnostics surfaced to the developer. Includes
  //   W-* prefix codes + severity:"warning" + I-* prefix codes +
  //   severity:"info". The non-fatal bucket carries info-level entries so
  //   the CLI exits 0 when the only "errors" are informational lints
  //   (e.g. I-AUTH-REDIRECT-UNRESOLVED on entry files whose /login page
  //   lives in a separate compile unit, I-MATCH-PROMOTABLE on if-chains
  //   over enums, etc.).
  //
  // Pre-S93 behavior treated info-level as fatal (CLI exit 1 on info-only
  // files including 07-admin-dashboard and 23-trucking-dispatch). The
  // partition rule was {W- prefix OR severity:warning} → warnings; everything
  // else → errors. Info-level fell through to errors. Now: {W-/I- prefix OR
  // severity:warning/info} → warnings.
  const errors = allErrors.filter(e => !isNonFatalDiagnostic(e));
  const warnings = allErrors.filter(isNonFatalDiagnostic);

  return {
    errors,
    warnings,
    lintDiagnostics: allLintDiagnostics,
    fileCount,
    // SPEC §2.2.1 — true when this compile wrote its artifacts to `outputDir`.
    // Always false when `errors` is non-empty: a compile that reports an Error
    // writes no file and leaves an earlier build's output directory as it was.
    artifactsWritten,
    outputDir: outputDir || "",
    durationMs,
    outputs: cgResult.outputs || new Map(),
    // v0.3.x SPA tree-shake Phase B 3.3 — runtime filename written to
    // `outputDir` (when `!embedRuntime`). Carries the content hash
    // (e.g. "scrml-runtime.a1b2c3d4.js"). Undefined when CG was not
    // exercised (e.g. fatal upstream errors); callers fall back to the
    // legacy literal `RUNTIME_FILENAME` when needed.
    runtimeFilename: cgResult.runtimeFilename,
    // The shared runtime's text, in memory (the bytes written to `runtimeFilename`
    // on a successful compile). With `outputs`, it lets tooling and tests inspect a
    // compile that reported an Error — which writes no file (SPEC §2.2.1). The
    // function form mirrors `batchPlanJson` / `tokenSetJson`.
    runtimeSource: () => cgResult.runtimeJs ?? "",
    // s444-csp-inline-chunks — under `emitPerRoute`, the build's same-origin
    // chunk-activation script (manifest + role bootstrap) and its dist-root
    // filename. Undefined when no chunks were emitted.
    chunksBootJs: cgResult.chunksBootJs,
    chunksBootFilename: cgResult.chunksBootFilename,
    // adopter-#82 FIX 1 — dist-relative POSIX paths of every content-addressed
    // (immutable-safe) artifact written this build (runtime + per-route chunks +,
    // on the build path, page bundles + CSS). The generated `_server.js` serves
    // `immutable` by membership in this set — never by a filename shape guess.
    hashedAssets: [...hashedAssets],
    // S445 review F3 — dist-relative POSIX paths of every `.server.js` this compile
    // wrote. `scrml dev` mounts exactly these; any other `.server.js` under the
    // output dir is a leftover of an earlier compile and is not imported.
    serverModules: [...writtenServerModules],
    // s447-dev-db-r5 (§47.14) — every SQLite file handle codegen emitted, as noted by
    // emit-server / emit-tool (`codegen/sqlite-file-target.ts noteSqliteHandle`):
    // recorded path, ownership, declaring file, project-root provenance, and kind
    // ("server" | "tool"). `scrml build` reports them, warns on paths the data root
    // cannot move, and bakes the referencing ones into the server's startup check.
    sqliteDatabases: (metaFiles ?? []).flatMap((f) => (f && Array.isArray(f._sqliteFileHandles) ? f._sqliteFileHandles : [])),
    // §14.8.11 (S455 "a") — true when ANY compiled file declares a `db-authoritative`
    // `<schema>` table: the SAME recognizer emit-server's principal-wrapper engagement gate
    // uses (`appDeclaresDbAuthoritative`), so the report and the wrapper cannot disagree.
    // A build that reaches `scrml build`'s report with this true is on Postgres: codegen's
    // E-DBAUTH-SQLITE gate hard-fails any other resolved driver. `scrml build` uses it to
    // state the deploy requirement `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.
    dbAuthoritative: (metaFiles ?? []).some((f) => f != null && appDeclaresDbAuthoritative(f)),
    // SPEC §47.13 — dist-relative POSIX paths the static servers may serve (the
    // browser artifacts + their import closure). `generateServerEntry` bakes it
    // into `_server.js`; `scrml dev` reads the `.scrml-client-assets.json` copy.
    clientAssets,
    // W2 §21.7: the full gathered .scrml file set (after auto-gather pre-pass).
    // Equal to options.inputFiles when gather is disabled. Includes all
    // transitively-reachable .scrml files when gather is enabled.
    gatheredFiles: inputFiles,
    // S440 item 16 — absolute SOURCE paths of the plain-JS helpers this build
    // planned to copy into `_scrml_local/` (client-reachable only). `scrml dev`
    // adds them to its watched source set so an edited helper is re-copied.
    clientHelperSources: clientHelperRelocator ? [...clientHelperRelocator.copies.values()] : [],
    batchPlan: bpResult.batchPlan,
    batchPlanJson: () => serializeBatchPlan(bpResult.batchPlan),
    // Stage 7.6 — A-2.1 scaffold. The record is empty until A-2.2+.
    reachabilityRecord: rsResult.record,
    reachabilityRecordJson: () => serializeReachabilityRecord(rsResult.record),
    // Engine "what-comes-next" static sidecar (engine-graph-sidecar-2026-05-31).
    // Lazy projection of the engine state-machine metadata codegen already
    // resolves (`_record.engineMeta` on each engine-decl in `metaFiles`) into a
    // deterministic graph JSON. Written to `<base>.engine-graph.json` by
    // commands/compile.js under `--emit-engine-graph`. Honest-empty
    // (`{ "engines": [] }`) when the file declares no engines. The function form
    // mirrors `reachabilityRecordJson` / `batchPlanJson` — no cost unless called.
    engineGraphJson: () => buildEngineGraphJson(metaFiles),
    // Block-analysis PER-FILE static sidecar (block-analysis-emit-2026-06-18).
    // Lazy projection of every named block (function / component / engine / type
    // / channel) in each compiled file into its OWN deterministic JSON artifact
    // — `<base>.block-analysis.json`, written by commands/compile.js under
    // `--emit-block-analysis`. UNLIKE `engineGraphJson` (which merges all engines
    // across all files into ONE graph), this returns ONE `BlockAnalysis` PER
    // file (each carrying its own `.file` relpath + only that file's blocks), so
    // the write loop matches each input file to its own analysis and never
    // writes a merged blob. Honest-empty (`blocks: []`) for a file with no
    // leasable blocks. The function form mirrors `engineGraphJson` — no cost
    // unless called.
    blockAnalyses: () => buildBlockAnalysis(metaFiles),
    // ss54 (S229) — the `--emit-token-set` projection. ONE deterministic
    // `token-set.json` per compile: declared symbols (with kind), the §34
    // error-code set, the keyword vocab, + an fnv1a content fingerprint.
    // A READ-ONLY currency oracle for flogence's docs-drift pass — wired into
    // nothing pass/fail (constraint i), written nowhere the compiler reads back
    // (constraint ii). The function form mirrors `engineGraphJson` /
    // `reachabilityRecordJson` — no cost unless called under the CLI flag.
    tokenSetJson: () => serializeTokenSet(buildTokenSet(metaFiles)),
    // Stage 7.55 — A-3.5 wire (S91). The AuthGraph is the per-gate
    // classification surface consumed by RS Component 4 and (future)
    // A-4 per-role chunk emission. Surfaced on the return so integration
    // tests and adopter debug tools can inspect classifier output without
    // re-running the auth-graph pass.
    authGraph: agResult.graph,
    // S91 A-4.1 — per-(EP, role, tier) chunk descriptors. Present only
    // when `emitPerRoute: true` was passed AND runCG produced chunks.
    // Surface the splitter output on the public return so adopter tools
    // (and tests at A-4.1) can introspect without re-running the
    // splitter. The function form mirrors `batchPlanJson` /
    // `reachabilityRecordJson`.
    chunks: cgResult.chunks,
    chunksManifest: cgResult.chunksManifest,
    // A-4.6 — pass `cgResult.chunks` so the JSON output uses the
    // adopter-facing URL-style filename shape (matches what api.js
    // writes to chunks.json on disk).
    chunksManifestJson: () =>
      cgResult.chunksManifest
        ? serializeChunksManifest(cgResult.chunksManifest, cgResult.chunks)
        : null,
    // MCP V0 Sub-unit D — `<program mcp>` opt-in auto-activation surface.
    // Consumed by commands/compile.js (--verbose log) and commands/build.js
    // (boot-import injection into the generated _server.js).
    //   mcpAutoActivated — true when ANY fileAST in this build carries the
    //     <program mcp> attribute (and we therefore auto-flipped emitPerRoute
    //     + intend to inject the boot import); false when no mcp attribute
    //     was present.
    //   mcpMode — "dev-only" | "always" when activated; null otherwise.
    //   mcpEmitPerRouteAutoFlipped — true when adopter did NOT pass
    //     --emit-per-route but we flipped it anyway because of <program mcp>;
    //     surfaced for the --verbose log line.
    mcpAutoActivated,
    mcpMode,
    mcpEmitPerRouteAutoFlipped: mcpAutoActivated && !_emitPerRouteOpt,
  };
}
