/**
 * @module codegen/index
 *
 * Entry point for the Code Generator (CG, Stage 8).
 *
 * Orchestrates the three-phase execution model:
 *   1. Analyze — walk ASTs and collect per-file data (analyze.js)
 *   2. Plan   — populate BindingRegistry during HTML emission
 *   3. Emit   — generate HTML, CSS, server JS, and client JS (browser mode)
 *              OR library JS + server JS (library mode)
 *
 * Exports `runCG()` as the sole public entry point, plus `CGError` for
 * error handling by downstream stages.
 *
 * Mode: 'browser' (default) | 'library'
 *   browser: HTML + client IIFE JS + server JS (original behavior, unchanged)
 *   library: ES module exports JS + server JS (for stdlib / self-hosting)
 */

import { resetVariantDestructureTemps } from "./emit-destructure-pattern.ts";
import { resetVariantDeclSeq } from "./emit-logic.ts";
import { scanClassesFromHtml, getAllUsedCSS } from "../tailwind-classes.js";
import { setFileSqlFallback, fallbackSqlHandle } from "./sql-handle-name.ts";
import { collectClassNamesFromAst } from "./collect-class-names.ts";
import { basename, dirname, relative, resolve } from "path";
import { toPosix } from "../path-canonical.js";
import { RUNTIME_FILENAME } from "../runtime-template.js";
import { assembleRuntime, applyChunkDependencies } from "./runtime-chunks.ts";
import { toEsmRuntime } from "./runtime-esm.ts";
import { toEsmClientChunk } from "./emit-client-esm.ts";
import { fnv1aHash } from "./fnv1a-hash.ts";
import {
  BUILD_ID_PLACEHOLDER,
  CLASSIC_CHUNK_BUILD_GATE,
  ESM_CHUNK_BUILD_ADMIT,
  computeBuildIdentity,
  substituteBuildIdentity,
} from "./build-identity.ts";
import { CGError } from "./errors.ts";
import { shipText, shipStripFallbackWarning } from "./ship-strip.ts";

/**
 * v0.3.x SPA tree-shake Phase B 3.1 + 3.3 — runtime-filename placeholder.
 *
 * The per-file emit phase injects this token wherever the shared-runtime
 * filename would normally appear (the `// Requires: ...` clientJs comment
 * and the `<script src=...></script>` HTML tag). After the per-file loop
 * finishes, `runCG` computes the chunk union, assembles the shared
 * runtime, hashes its content (FNV-1a over canonical bytes), derives the
 * final hashed filename (e.g. `scrml-runtime.a1b2c3d4.js`), and
 * substitutes the placeholder in every per-file output.
 *
 * Substitution is unconditional even when the union assembly happens to
 * match the legacy full-runtime content; the filename always carries
 * the hash so cache-busting is deterministic across compile-unit
 * shapes. (Without this, an adopter pinning a stable `scrml-runtime.js`
 * URL would see the runtime content change silently when one of their
 * .scrml files toggled a chunk-gate predicate — exactly the cache
 * invalidation that SCOPING §5.3 (a) flags.)
 *
 * The token is intentionally distinctive (uppercase, with delimiters) to
 * avoid clashing with any user-authored string literal.
 */
const RUNTIME_FILENAME_PLACEHOLDER = "__SCRML_RUNTIME_FILENAME_PLACEHOLDER__";
import { resetVarCounter } from "./var-counter.ts";
import { enableSrcmapProvenance, disableSrcmapProvenance } from "./srcmap-provenance.ts";
import { escapeHtmlAttr } from "./utils.ts";
import { generateHtml, augmentHtmlForChunks, buildChunksBootJs } from "./emit-html.ts";
import { generateCss } from "./emit-css.ts";
import { collectUsedTransitions, renderTransitionCss } from "./emit-transition-css.ts";
import { generateServerJs, astUsesSessionWrite, appEndpointCors, APP_ENDPOINT_CORS_KEY } from "./emit-server.ts";
import { compilationTenantSet, COMPILATION_TENANT_KEY, type CompilationTenantSet } from "./tenant-egress.ts";
import { buildProtectContext } from "./protect-egress.ts";
import { setBatchLoopHoists, setBatchInListCap, setVariantFieldsForFile, setShadowedVariantNames } from "./emit-control-flow.ts";
import { drainMachineCodegenErrors, clearMachineCodegenErrors } from "./emit-machines.ts";
import { generateClientJs, collectClientReferencedIdentsForAST, setImportedTypesForCodegen, buildVariantFieldsRegistry } from "./emit-client.js";
import { navigateOriginsOfServerBundle } from "./server-navigate.ts";
import { generateLibraryJs } from "./emit-library.ts";
import { resetRefusedLowerings, drainRefusedLowerings, recordRefusedLowering } from "./refused-lowering-errors.ts";
import { dropCascadeOnlyErrors } from "./server-text-guard.ts";
import { refuseUnrenderedStatementMarkup, markupNotRenderedMessage } from "../markup-statement-refusal.ts";
import { setProgramBodySqlPolicy, setProgramBodySqlFile, resetProgramStatementRefusals, drainProgramStatementRefusals } from "./sql-one-statement-guard.ts";
import { compilationHasDatabase } from "../tenant-undeclared.ts";
import { generateToolJs, generateToolLibraryJs } from "./emit-tool.ts";
import { setFileSchedulerBindings } from "./async-combinators.ts";
import { schedulerNamesNotProvablyGlobal } from "./js-async-analysis.ts";
import { computeFileAsyncFnNames, serverFnNamesOfFile, setFileAsyncFnNames, adoptFileAsyncSet, waitingBindingsOfFile, namespaceImportLocalsOf, waitingFnPredicateOfFile, serverPlacedFnNamesAnywhere } from "./file-async-fns.ts";
import { renderWaitingCallsOf } from "./render-waiting-calls.ts";
import { failableMatchFallThroughs } from "./arm-structure.ts";
import { splitMultiArmString, parseMatchArm } from "./emit-control-flow.ts";
import { _blockTailIsValueExpr } from "./emit-logic.ts";
import { unboundHostPromiseGlobalsOf, hostPromiseReachOf, hostShadowedRefsOf, hostPromiseSeedOf } from "./host-promise-globals.ts";
import { markHostGlobalAliases } from "./host-promise-names.ts";
import { collectOwnEngineVarNames, enginesNamedIn, installImportedEngines } from "./emit-engine.ts";
import type { ImportedEngine } from "../imported-engines.ts";
import { isToolProgram, isLibraryShapedFile } from "../tool-program.ts";
import { forEachProgramWithRole, findTopLevelProgram, findTopLevelPrograms, programRoleOptionsOf, NESTED_SESSION_ATTRS, nestedProgramAttrVerdict } from "../program-role.ts";
import { getElementAttrSchema } from "../attribute-registry.js";

import { classifyFileShape } from "../library-shape.js";
import { resolveModulePath, isPromiseReturningStdlibFn, localReExportEdges, resolveExportedBinding, isReExportedByAnother } from "../module-resolver.js";
import { BindingRegistry } from "./binding-registry.ts";
import { computeServerReachedExports } from "./server-reached-exports.ts";
import { analyzeAll } from "./analyze.ts";
import { generateTestJs } from "./emit-test.ts";
import { generateMachineTestJs, projectStateChildRules } from "./emit-machine-property-tests.ts";
import { generateWorkerJs } from "./emit-worker.ts";
import { eventUnboundErrors } from "./listener-event-check.ts";
import { appendSourceMappingUrl } from "./source-map.ts";
import { buildSourceMap } from "./build-source-map.ts";
import { registerFileSource, resetLogLoc, fileDeclaresLog, fileDeclaresRender, filePrintBuiltinsShadowed, fileDeclaresFileScopeBinding, resolveSpanLineCol } from "./log-loc.ts";
import { resetUnattributableSessionUnits, drainUnattributableSessionUnits } from "./session-config-resolve.ts";
import { setServerSessionUserCell, resetServerAmbientSessionRefusals, drainServerAmbientSessionRefusalErrors, fileScopeDeclaresSessionCell, fileNodesOf } from "./server-session-guard.ts";
import { setSqlDriverTextOnWire } from "./sql-attempt.ts";
import { setLogProductionStrip, setLogShadowedInFile, setRenderShadowedInFile, setPrintShadowedNames, setSessionProjectionActive, setSessionShadowedInFile, setCurrentUserAmbientActive, resetTildeUnresolvedErrors, drainTildeUnresolvedErrors, resetExprGuardErrors, drainExprGuardErrors, setCurrentFileRequestIds, setServerAsyncClassifier, refuseUnloweredBoundaryChecks } from "./emit-expr.ts";
import {
  buildChunkNamespaceState,
  setChunkNamespaceState,
  resetChunkNamespaceState,
  resolveProjectRoot,
  assertChunkTokensDistinct,
  buildCellOwnerMap,
  chunkNamespaceToken,
} from "./chunk-namespace.ts";
import { renameCellAccessors, CS_PREFIX } from "./cell-accessor-rename.ts";

import { EncodingContext } from "./type-encoding.ts";
import { collectDerivedVarNames, collectReactiveVarNames, collectStructuralDeclNames, collectSynthCellKeys, stampCompoundDeepSetTargets, findWhenDepsOnReadOnlyCells } from "./reactive-deps.ts";
// s430-emit-state-leak — module-state install / reset seams (resetCodegenModuleState).
import { beginEmitLogicFile, endEmitLogicFile } from "./emit-logic.ts";
import { resetEachModuleState, resetEachLocalIdCounter } from "./emit-each.ts";
import { resetLiftModuleState } from "./emit-lift.js";
import { setMapCellNamesForRewriter, setVariantFieldsForRewriter, setProtectContextForRewriter, setBoolColumnsForRewriter, setTenantContextForRewriter } from "./rewrite.ts";
import { collectTopLevelLogicStatements, containsSql, getNodes, collectFunctions } from "./collect.ts";
import { computeClientAsyncSets } from "./emit-functions.ts";
import { buildCalleeImportMap, _clientServerFnNames } from "./scheduling.ts";
import type { CompileContext } from "./context.ts";
import type { ReachabilityRecord } from "../types/reachability.ts";
import { resolveDbDriver } from "./db-driver.ts";
import { resolveDbScopes } from "../db-ownership.ts";
import { isSharedTypeObject } from "../type-system.ts";
import { parseSchemaBlock } from "../schema-differ.js";
import { lintCompiledForUndefined } from "./lint-undefined-interpolation.ts";
import { lowerDefers } from "./lower-defer.ts";
import {
  emitPerRouteChunks,
  type ChunkKey,
  type ChunkOutput,
  type ChunksManifest,
} from "./route-splitter.ts";

/** Membership in the `<program>` attribute registry (S445 item 5 — the closed set the nested rule ranges over). */
const _programAttrSchema: any = getElementAttrSchema("program");
const _isRegisteredProgramAttr = (n: string): boolean =>
  !!(_programAttrSchema && _programAttrSchema.allowedAttrs && _programAttrSchema.allowedAttrs.has(n));

// ---------------------------------------------------------------------------
// Input / output types
// ---------------------------------------------------------------------------

export interface CgRouteEntry {
  boundary?: string;
}

export interface CgRouteMap {
  functions: Map<string, CgRouteEntry>;
  authMiddleware?: Map<string, CgAuthMiddleware | null>;
  /**
   * §61 `<endpoint>` private-arm reachability — fnNodeIds RI's server-
   * reachability closure says to RETAIN server-side (emit-server emits each as a
   * plain `function`; the endpoint handler runs server-side, §61.6). Empty for a
   * non-endpoint app. Mirrors `RouteMap.endpointServerHelperIds`.
   */
  endpointServerHelperIds?: Set<string>;
  /**
   * §61 — the server-ONLY subset (not client-reachable). emit-functions SKIPS
   * the client body for these so a private endpoint helper never leaks to
   * `.client.js`. Mirrors `RouteMap.endpointClientSkipIds`.
   */
  endpointClientSkipIds?: Set<string>;
  /**
   * s464-pure-fn-placement — plain pure `fn`s a server-placed body reaches;
   * emit-server emits each as a plain synchronous `function` (never a route).
   * Mirrors `RouteMap.pureFnServerHelperIds`.
   */
  pureFnServerHelperIds?: Set<string>;
  /**
   * The subset no client code reaches; emit-functions skips their client body.
   * Mirrors `RouteMap.pureFnClientSkipIds`.
   */
  pureFnClientSkipIds?: Set<string>;
}

export interface CgAuthMiddleware {
  csrf?: "auto" | "off";
}

export interface CgDepGraph {
  nodes: Map<string, object>;
  edges: Array<{ from: string; to: string }>;
}

export interface CgProtectAnalysis {
  views?: Map<string, object>;
  /** §14.8.9 — base tables whose columns the compile knows (see ProtectAnalysis). */
  declaredTables?: Set<string>;
}

export interface CgInput {
  files: object[];
  routeMap?: CgRouteMap;
  depGraph?: CgDepGraph;
  protectAnalysis?: CgProtectAnalysis;
  /**
   * §14.8.10 (S455) — the compilation's ONE tenant set, computed once by the api.js
   * TENANT-SCHEMA stage (`compilationTenantSet`) and shared with the `<schema>`
   * declaration rule. When absent (runCG driven directly), runCG computes it from
   * `files` + `protectAnalysis` with the same function.
   */
  compilationTenant?: CompilationTenantSet;
  /**
   * §14.8.10 item (1) (S457) — whether the compilation has a database (api.js
   * `compilationHasDatabase`, the TENANT-SCHEMA stage's value): the program-body statement
   * allow-list governs only such a compilation, and codegen enforces it at every `?{}` lowering.
   * When absent, runCG computes it from `files` with the same function.
   */
  compilationHasDatabase?: boolean;
  /**
   * §40.8 — the application's entry file paths (endpoint-program-rules.ts
   * `endpointEntryFiles`, computed by api.js over the parsed build with the given
   * build root). The endpoint preflight's `Access-Control-Max-Age` comes from the
   * entry `<program>` (S480). When absent, every file is read.
   */
  appEntryFilePaths?: string[] | null;
  sourceMap?: boolean;
  embedRuntime?: boolean;
  mode?: "browser" | "library";
  /** When true, generate bun:test output from ~{} test blocks. */
  testMode?: boolean;
  /**
   * §20.6 (F4=A) — production build flag. When true, the location-transparent
   * `log()` builtin strips to ZERO bytes (the dev-only convenience is removed
   * from release artefacts; mirrors `test-bind`'s 0-byte production guarantee,
   * §19.12.7). Default false (development — log() is active).
   */
  production?: boolean;
  /**
   * S474 (ruling 2 as amended) — a DEV build (`scrml dev`): a failed query's driver text stays
   * in the error value a server route sends the client. Default false: blanked on the wire.
   */
  devBuild?: boolean;
  /**
   * ESM chunks arc (Unit 1) — client runtime module format. `"classic"` (the
   * default) emits the shared runtime as a classic `<script src>` body,
   * byte-identical to pre-arc output. `"esm"` emits the runtime as a valid ES
   * module (`export { … }` surface + R1 meta-block rework) so client chunks can
   * `import` from it. This is emitted-JS shape only (D3 implementation freedom),
   * NOT a language-spec change; fully reversible; adopter-source-neutral.
   * Surfaced via the `--module-format=classic|esm` CLI flag; threaded from
   * `compileScrml` in api.js.
   */
  moduleFormat?: "classic" | "esm";
  /**
   * S459 (§47.9.9) — strip comments + non-required whitespace from the browser JS this
   * function finalizes and hashes itself: the shared runtime (before its FNV filename hash),
   * every per-route chunk (before `finalizeChunkHash`) and the chunk-activation script (before
   * its FNV). Page bundles and worker bundles are stripped by `compileScrml` at their own
   * final-bytes point (after the import rewrites). Behaviour-neutral by construction and
   * proven token-identical (`codegen/ship-strip.ts`). Default false (dev / plain compile keep
   * the readable text); `scrml build` turns it on.
   */
  stripShippedJs?: boolean;
  /**
   * §51.13 — When true, generate auto-property-tests for every non-derived
   * machine declaration. Independent of testMode. Output lands on
   * `CgFileOutput.machineTestJs`.
   */
  emitMachineTests?: boolean;
  /** Enable output name encoding (§47). Default: false. */
  encoding?: boolean | {
    enabled: boolean;
    debug?: boolean;
    /** S79 audit fix A.2 — see `EncodingContext.seqCap` JSDoc. */
    __testOnly_typeEncodingSeqCap?: number;
  };
  /** Stage 7.5 BatchPlan — consumed by emit-server for Tier 1 envelopes. */
  batchPlan?: any;
  /**
   * Batch-planner errors (E-BATCH-001 / W-BATCH-001). CG uses these to
   * suppress envelope emission for handlers with composition errors.
   */
  batchPlannerErrors?: Array<{ code: string; message: string; span?: any }>;
  /**
   * Phase A1c Step C15 — MOD's `exportRegistry` map, optional. When provided,
   * codegen can identify cross-file engine mount sites (`<engineVarName/>` in
   * importer markup whose source export's category is `"engine"`) and emit
   * the §21.8 mount-position marker per SPEC §51.0.D.
   *
   * Shape: `Map<absolutePath, Map<exportName, {kind, category, isComponent}>>`.
   * Identical to the map B14 PASS 10.B consumes (`symbol-table.ts:3997-4066`).
   * Threaded into per-file `CompileContext.exportRegistry`.
   */
  exportRegistry?: Map<string, Map<string, { kind: string; category: string; isComponent: boolean }>> | null;
  /** §21.8 — per file, the engines of other files its cells name (api.js, `imported-engines.ts`). */
  importedEngines?: { get(filePath: string): Map<string, ImportedEngine> | undefined } | null;
  /**
   * g-impl1-match-miscompiles-hit-by-the-bootstrap (F11/F16) — the cross-file
   * type map the TS stage seeds from (api.js `importedTypesByFile`: importing
   * file → local name → ResolvedType; alias-aware, re-export-chasing). Codegen
   * reads the imported ENUMS out of it so the per-file variant-payload registry
   * (positional match binding, tag-vs-`.variant` comparison, bare-dot
   * constructor lowering) sees the same enums exhaustiveness does.
   */
  importedTypesByFile?: { get(filePath: string): Map<string, any> | undefined } | null;
  /**
   * known-gaps-#6 (S152) — MOD's `importGraph` (per-file imports with resolved
   * `absSource` edges). Threaded into per-file `CompileContext.importGraph` so
   * the cross-file `_scrml_modules` lowering (Approach B, §21.3) can identify
   * exporter files (imported by another .scrml) + derive registry keys from
   * absolute paths on both sides. Also drives the topological dependency
   * `<script>` ordering in the per-entry HTML.
   */
  importGraph?: Map<string, { imports: Array<{ names: string[]; specifiers?: Array<{ imported: string; local: string }>; absSource: string }> }> | null;
  /**
   * known-gaps-#6 (S152) — dist output base directory (api.js
   * `computeOutputBaseDir(sourcePaths)`). Threaded so the cross-file
   * `_scrml_modules` key is derived as a stable dist-relative path on both the
   * importer + exporter sides. Optional; basename-fallback when absent.
   */
  outputBaseDir?: string | null;
  /**
   * S89 A-2.1 — Stage 7.6 Reachability Solver output (SPEC §40.9).
   * Threaded into per-file `CompileContext.reachabilityRecord` so the
   * A-4 codegen wave can consume per-entry-point per-role ChunkPlans.
   * Optional; falls back to an empty record when absent.
   */
  reachabilityRecord?: ReachabilityRecord | null;
  /**
   * S91 A-4.1 — Opt-in flag for the per-route artifact splitter
   * (SPEC §40.9.7). When TRUE, after the per-file Emit phase completes,
   * `runCG` invokes `emitPerRouteChunks` and surfaces the per-(EP, role,
   * tier) chunk descriptors on the output via `chunks` + `chunksManifest`.
   *
   * Default `false` per OQ-A4-F (S91 ratification): opt-in during the
   * A-4 wave development; default-on at the v0.3.0 cut release once
   * A-4.1..A-4.7 have all landed.
   *
   * When false, the splitter is NOT invoked — per-file `.client.js`
   * emission proceeds unchanged. This is the v0.2.x default behaviour.
   */
  emitPerRoute?: boolean;
  /**
   * Q-OPEN-5 — Soft size budget (bytes) for the `W-CG-CHUNK-LARGE`
   * lint. When unset (or non-positive / non-finite), the route-splitter
   * uses the v0.3 default (`CHUNK_LARGE_SOFT_BUDGET_BYTES` = 100 000)
   * so existing behavior is preserved for callers that don't thread a
   * value through.
   *
   * Surfaced via the `--chunk-size-budget=<bytes>` flag on
   * `scrml compile`; `compileScrml` in `api.js` forwards it here, and
   * `runCG` forwards it into `emitPerRouteChunks`'s
   * `EmitPerRouteInput.chunkSizeBudgetBytes`.
   */
  chunkSizeBudgetBytes?: number;
  /**
   * PGO P1.1 (S102) — opt-in sub-stage instrumentation. When TRUE, each
   * emit-* call site inside the per-file CG loop is wrapped with a
   * `performance.now()` timing pair, totals are aggregated per-emit-name
   * across all files, and a sorted `[CG-EMIT] <name>: <total>ms
   * (<percent>% of CG)` breakdown is emitted via the `log` channel after
   * the per-file loop completes.
   *
   * Default FALSE. When unset, the instrumentation branch is short-
   * circuited so the hot per-file loop incurs zero added work beyond
   * a single boolean check per emit call site.
   *
   * Plumbed from `compileScrml({ debugPerf })` in api.js, which is
   * itself wired to the `--debug-perf` CLI flag (P1.5, commit
   * 139bbc5).
   */
  debugPerf?: boolean;
  /**
   * PGO P1.1 (S102) — log channel for `[CG-EMIT]` lines. Defaults to
   * `console.log`. Threaded from `compileScrml({ log })` in api.js so
   * test harnesses + the CLI verbose-buffer share a single sink.
   */
  log?: (msg: string) => void;
  /**
   * s440-bootstrap-css-theme-t3 — the CSS sub-seam (pipeline-seam.ts `CSS`). api.js passes
   * `seams.pick("CSS", generateCss)`: `generateCss` itself unless a bootstrap stylesheet emitter is
   * swapped in. Called once per file for the user stylesheet; Tailwind + §38 keyframes are appended
   * after it as before. Absent → `generateCss`.
   */
  generateCss?: typeof generateCss;
}

export interface CgFileOutput {
  sourceFile: string;
  serverJs?: string | null;
  clientJs?: string | null;
  libraryJs?: string | null;
  /** §64 — generated standalone-tool module JS (kind="tool" programs). */
  toolJs?: string | null;
  html?: string | null;
  css?: string | null;
  /** Generated bun:test JS output from ~{} test blocks (testMode only). */
  testJs?: string | null;
  /** §51.13 generated machine property-test JS (emitMachineTests only). */
  machineTestJs?: string | null;
  /** Worker JS bundles keyed by worker name (§4.12.4). */
  workerBundles?: Map<string, string>;
  clientJsMap?: string;
  serverJsMap?: string;
}

export interface CgOutput {
  outputs: Map<string, CgFileOutput>;
  errors: CGError[];
  runtimeJs?: string | null;
  runtimeFilename?: string;
  /**
   * S91 A-4.1 — Per-(entry-point, role, tier) chunk descriptors.
   *
   * Populated only when `CgInput.emitPerRoute === true` AND the input
   * `reachabilityRecord` carries closure entries. At A-4.1 each chunk
   * has `payloadJs: ""` (empty placeholder body) and a placeholder
   * `chunkHash = "00000000"`; A-4.2 populates the initial-tier payload
   * and A-4.6 lands real content-addressed hashes.
   *
   * Absent (undefined) when the splitter is not invoked.
   */
  chunks?: Map<ChunkKey, ChunkOutput>;
  /**
   * S91 A-4.1 — Per-app chunks.json manifest shape per OQ-A4-A (always-
   * emit when the flag is set).
   *
   * Absent (undefined) when the splitter is not invoked.
   */
  chunksManifest?: ChunksManifest;
  /**
   * s444-csp-inline-chunks — the build's chunk-activation script
   * (`window._SCRML_CHUNKS` manifest + role-detection bootstrap), referenced by
   * every augmented page as `<script src="/<chunksBootFilename>">`. The caller
   * writes it to `<outputDir>/<chunksBootFilename>`.
   *
   * Absent when no page was augmented (splitter not invoked / no chunks).
   */
  chunksBootJs?: string;
  /** Content-addressed dist-root filename: `scrml-chunks.<hash>.js`. */
  chunksBootFilename?: string;
}

/** Basename of the build's chunk-activation script (`<base>.<hash>.js`). */
export const CHUNKS_BOOT_BASENAME = "scrml-chunks";

/**
 * Source path → the POSIX path the artifact ACTUALLY occupies relative to the
 * dist root. Models api.js `pathFor`: relative to the write base, with a leading
 * `pages/` segment stripped (a `pages/X/` source emits at dist `X/`, §47.9.2).
 * POSIX-normalized first so a native `\` cannot defeat the strip on Windows.
 */
function toDistRelPath(outputBaseDir: string, absPath: string): string {
  return relative(outputBaseDir, absPath)
    .replace(/\\/g, "/")
    .replace(/^pages(?:\/|$)/, "");
}

/**
 * A reference from one dist-relative location to another — the relative URL an
 * emitted document in `hostDistDir` writes to reach `targetDistRel`. Both
 * arguments are POSIX, dist-root-relative. A same-dir sibling yields a bare
 * basename; a nested target `sub/x.js`; a shallower one `../x.js`.
 */
function distRelRef(hostDistDir: string, targetDistRel: string): string {
  return relative(hostDistDir, targetDistRel).split(/[\\/]/).join("/");
}

/**
 * known-gaps-#6 (S152, Approach B) — compute the ordered dependency
 * `<script src>` paths for an entry's HTML.
 *
 * scrml loads `.client.js` as CLASSIC <script>s, so a page that imports from
 * another `.scrml` needs the dependency `.client.js` files loaded BEFORE its
 * own (so each dependency's `_scrml_modules[...] = {...}` footer registers
 * before the importer's `const { x } = _scrml_modules[...]` read runs).
 *
 * Returns the dependency `.client.js` paths in TOPOLOGICAL order (deps first),
 * de-duplicated, each relative to the entry HTML's dist directory (so the
 * `<script src>` resolves regardless of how deeply the entry / dep are nested
 * in the output tree). Empty when the file has no transitive `.scrml` deps or
 * the importGraph is unavailable.
 *
 * The DFS post-order over the importGraph yields deps-before-importer ordering;
 * circular imports cannot occur (forbidden at MOD, E-IMPORT-002), so the
 * `visiting` guard is a defensive backstop, not a load-bearing cycle-breaker.
 *
 * `hostFilePath` (GH #235) names the `.scrml` whose emitted HTML will CARRY the
 * returned `<script src>` tags, when that is NOT `entryFilePath` itself. MPA
 * shell composition needs exactly that split: it emits the SHELL's dependency
 * scripts (walk `entryFilePath`'s import graph) into a CHILD page's document
 * (resolve them relative to the child's dist dir). Defaults to `entryFilePath`,
 * the own-document case, which stays byte-identical to pre-#235 behaviour.
 */
/**
 * s457 (§21.4) — the LOCAL `.scrml` re-export edges of `filePath` (module-resolver
 * `localReExportEdges`), minus every name whose declaring module exports it as a
 * type, a channel or an engine — none of which is a runtime value in a `.server.js`.
 */
function serverReExportEdges(
  importGraph: any,
  filePath: string,
): Array<{ specifier: string; names: Array<{ exported: string; imported: string }> }> {
  if (!importGraph || !filePath) return [];
  const out: Array<{ specifier: string; names: Array<{ exported: string; imported: string }> }> = [];
  for (const edge of localReExportEdges(importGraph, filePath)) {
    const names = edge.names.filter((n: { exported: string; imported: string }) => {
      const b = resolveExportedBinding(importGraph, edge.absSource, n.imported);
      return !b || (b.kind !== "type" && b.kind !== "channel" && b.kind !== "engine");
    });
    if (names.length > 0) out.push({ specifier: edge.specifier, names });
  }
  return out;
}

function computeDependencyClientScripts(
  entryFilePath: string,
  importGraph: Map<string, { imports: Array<{ source?: string; absSource: string }> }> | null,
  outputBaseDir: string | null,
  hostFilePath?: string,
): string[] {
  if (!importGraph || !entryFilePath) return [];

  // Source-relative path → the path the artifact ACTUALLY occupies in dist.
  // The dist layout STRIPS a leading `pages/` segment (a `pages/X/` source
  // emits at dist `X/` — same rule the per-page `upToRoot` derivation applies
  // below). Modelling that strip here is load-bearing: without it the entry
  // side carries a `pages/` segment the dist tree does not have while a
  // root-level dep carries none, and the asymmetry inflates every cross-file
  // `<script src>` by one `../` — emitting refs that escape the dist root
  // entirely (S280: `dist/dispatch/board.html` asked for
  // `../../schema.client.js`, i.e. a sibling of dist, and 404'd on every
  // cross-file dependency of every nested route). POSIX-normalized first so a
  // native `\` cannot defeat the match on Windows.
  const toDistRel = (absPath: string): string => toDistRelPath(outputBaseDir!, absPath);

  // Dist dir of the HOST HTML — `<script src>` paths are relative to it. That
  // is the entry's own dist dir in the own-document case, and the composed
  // CHILD page's dist dir when a shell's deps are emitted into a route page
  // (GH #235). Anchoring on the HOST — rather than prefixing the entry's answer
  // with the composition's `upToRoot` — keeps the result correct for a shell
  // that does not sit at the dist root, which `upToRoot` assumes.
  const hostPath = hostFilePath ?? entryFilePath;
  const entryDistDir = outputBaseDir ? dirname(toDistRel(hostPath)) : "";

  const ordered: string[] = []; // absolute .scrml dep paths, deps-first
  const done = new Set<string>();
  const visiting = new Set<string>();

  const visit = (absScrml: string): void => {
    if (done.has(absScrml) || visiting.has(absScrml)) return;
    visiting.add(absScrml);
    const entry = importGraph.get(absScrml);
    if (entry && Array.isArray(entry.imports)) {
      for (const imp of entry.imports) {
        // Only LOCAL relative `.scrml` dependencies participate in the
        // `_scrml_modules` registry + get a dependency <script>. Stdlib
        // (`scrml:NAME`) imports resolve via the `_scrml_stdlib` registry +
        // the bundled `_scrml/<name>.js` shim (NOT a `.client.js`); `vendor:`
        // imports resolve against the vendor dir; `.js` imports via the
        // bundler. Filtering on the SOURCE specifier (not the resolved
        // `absSource`, which ends in `.scrml` for stdlib too) prevents a
        // dangling `<script src=".../stdlib/<name>/index.client.js">` 404.
        const src = imp.source;
        const isLocalScrml =
          typeof src === "string" &&
          (src.startsWith("./") || src.startsWith("../")) &&
          src.endsWith(".scrml") &&
          typeof imp.absSource === "string" &&
          imp.absSource.endsWith(".scrml");
        if (isLocalScrml) {
          visit(imp.absSource);
        }
      }
    }
    // s457 (§21.4) — a local `.scrml` RE-EXPORT is a dependency too: the
    // re-exporter's registry footer reads the source module's registry entry when it
    // loads, so the source's `<script>` must be on the page, and earlier.
    // S458 (re-review N1) — only a module this compile emits: a re-export source
    // outside the graph (a missing file is E-IMPORT-006) has no `.client.js`, and a
    // `<script>` for it would 404 and leave the re-exporter's footer throwing.
    for (const edge of localReExportEdges(importGraph, absScrml)) {
      if (importGraph.has(edge.absSource)) visit(edge.absSource);
    }
    visiting.delete(absScrml);
    if (!done.has(absScrml)) {
      done.add(absScrml);
      // Exclude the entry itself — its own <script> is emitted separately.
      if (absScrml !== entryFilePath) ordered.push(absScrml);
    }
  };
  visit(entryFilePath);

  // Map each dep's absolute .scrml path to a `<script src>` relative to the
  // entry HTML's dist dir. BOTH sides go through `toDistRel`, so both model the
  // same dist layout (incl. the `pages/` strip) and the inter-file relative path
  // is stable regardless of nesting depth. Fallback (no outputBaseDir):
  // basename siblings.
  //
  // The per-page shell COMPOSITION resolves the shell's own stylesheet, bundle
  // and runtime through the same two helpers (`toDistRelPath` + `distRelRef`),
  // so a composed document's every asset ref models one dist layout
  // (g-uptoroot-vs-distrel-anchor-mismatch, S419).
  return ordered.map((depAbs) => {
    const depClient = depAbs.replace(/\.scrml$/, ".client.js");
    if (!outputBaseDir) return basename(depClient);
    // Relative path from the host HTML's dist dir to the dep's dist file. A
    // same-dir sibling yields a bare basename (matching the entry's own
    // `<script src="${base}.client.js">` form); a nested dep yields
    // `sub/dep.client.js` or `../dep.client.js`.
    return distRelRef(entryDistDir, toDistRel(depClient));
  });
}

/**
 * known-gaps-#6 (S152) — does this file participate in cross-file local
 * `.scrml` linking? True when it imports a local relative `.scrml` (an importer
 * that emits `_scrml_modules` registry reads) OR is imported by another `.scrml`
 * (an exporter that emits a registration footer). Used to gate the per-file
 * IIFE wrap that scopes the file's top-level `const`/`function` declarations so
 * they do not collide in the SHARED global lexical environment of classic
 * <script>s (two scripts each declaring top-level `const X` → "Identifier 'X'
 * has already been declared"). Single-file apps are NOT linked → not wrapped
 * (zero behavior change).
 */
function isCrossFileLinked(
  filePath: string,
  importGraph: Map<string, { imports: Array<{ source?: string; absSource: string }> }> | null,
): boolean {
  if (!importGraph || !filePath) return false;
  // (a) this file imports a local relative `.scrml`?
  const own = importGraph.get(filePath);
  if (own && Array.isArray(own.imports)) {
    for (const imp of own.imports) {
      const src = imp.source;
      if (typeof src === "string" && (src.startsWith("./") || src.startsWith("../")) && src.endsWith(".scrml")) {
        return true;
      }
    }
  }
  // (b) this file is imported by another `.scrml`? `imp.absSource` is posix
  // (graph key via resolveModulePath); canonicalize `filePath` once.
  const fpKey = toPosix(filePath);
  for (const [, entry] of importGraph) {
    if (!entry || !Array.isArray(entry.imports)) continue;
    for (const imp of entry.imports) {
      if (imp.absSource === fpKey) return true;
    }
  }
  // (c) s457 (§21.4) — it re-exports a local `.scrml`, or one re-exports from it.
  return localReExportEdges(importGraph, filePath).length > 0 || isReExportedByAnother(importGraph, filePath);
}

/**
 * The accessors `_scrml_cell_scope` binds. Kept in one place because the chunk
 * prologue destructures a SUBSET of these (only what the body references), and
 * the runtime must offer every one of them.
 */
const CELL_SCOPE_ACCESSORS = [
  "_scrml_engine_audit_register",
  "_scrml_reactive_get",
  "_scrml_reactive_set",
  "_scrml_refine_register",
  "_scrml_init_set",
  "_scrml_default_set",
  "_scrml_reset",
  "_scrml_derived_declare",
  "_scrml_derived_get",
  "_scrml_derived_subscribe",
  "_scrml_reactive_subscribe",
  "_scrml_reactive_subscribe_when",
  "_scrml_reactive_derived",
  "_scrml_reactive_debounced",
  "_scrml_reactive_throttled",
  "_scrml_reactivity_register",
  "_scrml_reactivity_cancel",
  "_scrml_ssr_seeded",
  "_scrml_ssr_seed_apply",
  "_scrml_replay",
  "_scrml_messages_register_inline",
  "_scrml_message_for",
  "_scrml_machine_clear_timer",
  "_scrml_machine_arm_timer",
  "_scrml_machine_arm_initial",
  "_scrml_engine_advance",
  "_scrml_engine_direct_set",
  "_scrml_engine_hydrate_init",
  "_scrml_engine_dispatch_message",
  "_scrml_engine_history_capture_on_exit",
  "_scrml_engine_arm_state_timers",
  "_scrml_engine_clear_state_timers",
  "_scrml_engine_clear_named_timer",
  "_scrml_engine_arm_idle_watchdog",
  "_scrml_engine_reset_idle_watchdog",
  // §22.5.1 — meta.get / meta.set / meta.subscribe take an AUTHOR cell name; the wrapper
  // hands the runtime THIS chunk's key fn so they resolve exactly as a compiled read does.
  "_scrml_meta_effect",
] as const;

/**
 * BUG-6 — the key-argument SHAPE of each accessor, driving the `_scrml_cs_`
 * wrapper the prologue emits. The default ("arg0") namespaces the first argument
 * and forwards the rest untouched; only the four exceptions below deviate.
 * Lifted VERBATIM from the core `_scrml_cell_scope` factory
 * (runtime-template.js:850) this replaces — the shapes are the same, they just
 * moved from a core function into each chunk's inlined prologue.
 */
const CELL_SCOPE_ACCESSOR_POSITIONS: Record<
  string,
  "arg0" | "arg01" | "arg2" | "passthrough" | "ssrApply" | "keyFnLast"
> = {
  // BOTH arguments are cell keys — a dirty-propagation edge between two cells.
  _scrml_derived_subscribe: "arg01",
  // §41.12 Level-1 lookup takes the cell LAST (its register-side sibling takes
  // it FIRST — the split-key pair BUG 2/4 were). A non-string sentinel passes
  // through untouched.
  _scrml_message_for: "arg2",
  // The SSR seed's WIRE FORMAT keeps BARE names; the seed side asks about the
  // bare name and the apply side (below) maps through the key fn.
  _scrml_ssr_seeded: "passthrough",
  // Threads THIS chunk's key fn into the shared apply routine, which STAYS in
  // core (`_scrml_ssr_seed_apply_scoped`); the seed keys are mapped at apply time.
  _scrml_ssr_seed_apply: "ssrApply",
  // No key argument: the chunk's key fn is appended as the 5th argument (S458 review F4).
  _scrml_meta_effect: "keyFnLast",
};

/** The RHS arrow expression for one `_scrml_cs_<accessor>` prologue wrapper. */
function cellScopeWrapper(name: string): string {
  switch (CELL_SCOPE_ACCESSOR_POSITIONS[name]) {
    case "arg01":
      return `(d, u) => ${name}(_scrml_cs_key(d), _scrml_cs_key(u))`;
    case "arg2":
      return `(e, f, c) => ${name}(e, f, (typeof c === "string" && c) ? _scrml_cs_key(c) : c)`;
    case "passthrough":
      return `(n) => ${name}(n)`;
    case "ssrApply":
      return `(skipShell) => _scrml_ssr_seed_apply_scoped(_scrml_cs_key, skipShell)`;
    case "keyFnLast":
      return `(s, f, b, t) => ${name}(s, f, b, t, _scrml_cs_key)`;
    default:
      return `(n, ...r) => ${name}(_scrml_cs_key(n), ...r)`;
  }
}

/**
 * The inlined per-chunk key fn — mirrors core `_scrml_cell_key` semantics
 * (runtime-template.js:828) so the mechanism adds ZERO bytes to the always-loaded
 * runtime (the BUG-6 gzip constraint): the key derivation moves OUT of core and
 * into each chunk's prologue. Emits the compact no-owner form when the chunk
 * imports no stateful cells (the common case) and the dotted-root owner form
 * otherwise (imported cells key under the EXPORTER's token, §51.0.A/§51.0.D).
 */
function cellScopeKeyFn(token: string, owners: Record<string, string>): string {
  const prefix = JSON.stringify(token + "$");
  if (Object.keys(owners).length === 0) {
    return (
      `const _scrml_cs_key = (n) => {\n` +
      `  const raw = _scrml_g.String(n == null ? "" : n);\n` +
      `  return raw ? ${prefix} + raw : raw;\n` +
      `};\n`
    );
  }
  return (
    `const _scrml_cs_owners = ${JSON.stringify(owners)};\n` +
    `const _scrml_cs_key = (n) => {\n` +
    `  const raw = _scrml_g.String(n == null ? "" : n);\n` +
    `  if (!raw) return raw;\n` +
    `  const d = raw.indexOf(".");\n` +
    `  const owned = _scrml_cs_owners[d === -1 ? raw : raw.slice(0, d)];\n` +
    `  if (owned) return d === -1 ? owned : owned + raw.slice(d);\n` +
    `  return ${prefix} + raw;\n` +
    `};\n`
  );
}

/**
 * BUG-6 chunk-namespacing — build the per-chunk cell-scope prologue.
 *
 * `used` is the exact set the callee-rename pass renamed (see
 * `renameCellAccessors`), so the wrappers defined here and the `_scrml_cs_*`
 * calls in the body cannot drift. Each wrapper applies THIS chunk's namespace via
 * the inlined `_scrml_cs_key`, then delegates to the REAL runtime accessor of the
 * same name (a global in classic, a read-only import in esm). Because the wrapper
 * name (`_scrml_cs_reactive_get`) differs from the accessor it wraps
 * (`_scrml_reactive_get`) there is no shadow, hence no TDZ and no need to wrap the
 * initializer — the crux that let this replace the reverted core factory.
 *
 * Returns "" when `used` is empty, so a chunk with no reactive state carries no
 * prologue at all.
 */
function buildCellScopePrologue(
  used: Set<string>,
  token: string,
  owners: Record<string, string>,
): string {
  if (!token || used.size === 0) return "";
  const ordered = CELL_SCOPE_ACCESSORS.filter((n) => used.has(n));
  // Every wrapper except the pure-passthrough `_scrml_ssr_seeded` needs the key fn.
  const needsKey = ordered.some((n) => n !== "_scrml_ssr_seeded");

  let out =
    `// --- chunk cell scope (${token}) ---\n` +
    // NOTE: no bare ` and ` / ` or ` in this comment. Several tests assert the
    // emitted JS lowers boolean keywords to `&&` / `||` in operator position, and
    // prose in a compiler comment trips that guard. The guard is right; the
    // comment must not be what fires it.
    `// Cell keys resolve into THIS chunk's slice of the shared store, so two\n` +
    `// routes both declaring <rows> no longer clobber. The store / scheduler /\n` +
    `// subscriber lists stay singletons; only the KEY SPACE is per-chunk. The\n` +
    `// body calls the _scrml_cs_* wrappers below; each applies the namespace\n` +
    `// through _scrml_cs_key, then delegates to the real runtime accessor.\n`;

  if (needsKey) out += cellScopeKeyFn(token, owners);
  for (const name of ordered) {
    out += `const ${CS_PREFIX}${name.slice("_scrml_".length)} = ${cellScopeWrapper(name)};\n`;
  }
  out += `// --- end chunk cell scope ---\n\n`;
  return out;
}

/**
 * Rename cell-accessor calls in the chunk body to their `_scrml_cs_` wrappers,
 * then prepend the prologue that DEFINES those wrappers.
 *
 * The rename runs on the BODY ONLY, before the prologue is prepended — so the
 * prologue's own references to the real accessors are never renamed (§1.2
 * ordering). "Body" = everything after an EMBEDDED runtime (whose accessor
 * DEFINITIONS must stay put) or, in the standalone case, after the last
 * `// Requires:` / `import` header line.
 */
function addCellScopePrologue(
  clientJs: string,
  token: string,
  owners: Record<string, string>,
): string {
  if (!token) return clientJs;

  const runtimeEndMarker = "// --- end scrml reactive runtime ---";
  const runtimeEnd = clientJs.indexOf(runtimeEndMarker);

  let header: string;
  let body: string;
  if (runtimeEnd !== -1) {
    // Embedded runtime — its accessor definitions + internal calls stay in the
    // header, untouched; only the post-marker chunk body is renamed + scoped.
    const cut = runtimeEnd + runtimeEndMarker.length;
    header = clientJs.slice(0, cut) + "\n";
    body = clientJs.slice(cut).replace(/^\n/, "");
  } else {
    // Standalone runtime — the body starts after the last header line.
    const lines = clientJs.split("\n");
    let last = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith("// Requires: ") || /^\s*import\s/.test(lines[i])) last = i;
    }
    header = lines.slice(0, last + 1).join("\n") + "\n";
    body = lines.slice(last + 1).join("\n").replace(/^\n+/, "");
  }

  const { code: renamedBody, used } = renameCellAccessors(body, CELL_SCOPE_ACCESSORS);
  if (used.size === 0) return clientJs; // no cell accessors — carry no scope

  const prologue = buildCellScopePrologue(used, token, owners);
  return header + prologue + renamedBody;
}

/**
 * Wrap a chunk BODY in an IIFE so its top-level `const`/`function` declarations
 * are chunk-local rather than shared across the classic global lexical
 * environment. See the call site for why this is unconditional and what is
 * audited to still escape.
 *
 * The `// Requires: <runtime>` header stays outside (the dev server reads it to
 * wire the runtime `<script>`), and so does an embedded runtime.
 */
function wrapChunkBodyInIife(clientJs: string): string {
  const runtimeEndMarker = "// --- end scrml reactive runtime ---";
  const runtimeEnd = clientJs.indexOf(runtimeEndMarker);
  if (runtimeEnd !== -1) {
    const cut = runtimeEnd + runtimeEndMarker.length;
    const header = clientJs.slice(0, cut) + "\n";
    const body = clientJs.slice(cut).replace(/^\n/, "");
    return header + wrapBodyKeepingModuleStatementsOutside(body);
  }
  const reqPrefix = "// Requires: ";
  const nl = clientJs.indexOf("\n");
  if (clientJs.startsWith(reqPrefix) && nl !== -1) {
    const header = clientJs.slice(0, nl + 1);
    const body = clientJs.slice(nl + 1);
    return header + wrapBodyKeepingModuleStatementsOutside(body);
  }
  return wrapBodyKeepingModuleStatementsOutside(clientJs);
}

/**
 * Wrap `body` in the chunk IIFE, but HOIST any top-level `import`/`export`
 * statements OUT of the wrap (a classic client chunk may still carry an ESM
 * `import` for a `.js` helper module, and `import`/`export` are a SyntaxError
 * inside a function body). The hoisted bindings sit at module scope, so the IIFE
 * body closes over them exactly as before the wrap. `_scrml_modules[...] = {...}`
 * registrations stay INSIDE (they are ASSIGNMENTS to a shared global, not
 * `export` statements) — the documented escape path.
 *
 * The scan is line-based at column 0, which matches the single-line `import ...;`
 * the emitter produces; indented references (`… import(…)` dynamic import, a
 * string containing the word) are untouched.
 */
function wrapBodyKeepingModuleStatementsOutside(body: string): string {
  const lines = body.split("\n");
  const hoisted: string[] = [];
  const rest: string[] = [];
  for (const line of lines) {
    if (/^(import|export)\s/.test(line)) hoisted.push(line);
    else rest.push(line);
  }
  const hoistBlock = hoisted.length > 0 ? hoisted.join("\n") + "\n" : "";
  // §20.8.2 step 0 — the build gate is the scope's FIRST statement, so a chunk of
  // another build (a deploy swapped the unhashed file under a live tab) refuses to
  // run before any cell write, module registration or listener (build-identity.ts).
  return `${hoistBlock}(function() {\n${CLASSIC_CHUNK_BUILD_GATE}\n${rest.join("\n")}\n})();\n`;
}


/**
 * §64 / Flag C — the LOCAL names a tool imports that bind to an ASYNC library fn.
 * A `<foreign lang>` lib's `export fn` compiles to `export async function` (its
 * `_{}` body injects a §23.2.4a boundary await), so a tool importing + calling it
 * must `await` the call. Resolves each local `.scrml` import to its source file
 * (via the build's `files`), maps that file's async export names to the
 * tool-local binding names. `scrml:`/vendor imports have their own await-coloring.
 */
function computeToolAsyncImportedLocals(
  toolFileAST: unknown,
  files: unknown[],
  exportRegistry?: CrossModuleExportRegistry | null,
  importGraph?: unknown,
  memo?: FileAsyncMemo,
): Set<string> {
  return asyncImportedLocalsOf(toolFileAST, files, memo ?? newFileAsyncMemo(null), exportRegistry ?? null, importGraph ?? null);
}

/** MOD per-module by-name export metadata threaded through the cross-module
 *  async fixpoint (the `isAsync` source of truth for the Gap-1/Gap-3 seeds). */
type CrossModuleExportRegistry = Map<
  string,
  Map<string, { kind: string; category: string; isComponent: boolean; isAsync?: boolean }>
>;

/** S466 r7 — the run-wide memo of per-file async sets (one computation per file) + the
 *  route map they read the server functions from. */
type FileAsyncMemo = Map<string, Set<string>> & { routeMap?: { functions?: Map<string, unknown> } | null };
function newFileAsyncMemo(routeMap: { functions?: Map<string, unknown> } | null): FileAsyncMemo {
  const m = new Map<string, Set<string>>() as FileAsyncMemo;
  m.routeMap = routeMap;
  return m;
}

/**
 * S466 r7 — THE file's async name set (file-async-fns.ts `computeFileAsyncFnNames`):
 * every file-scope function (exported or not, server functions, function-valued
 * bindings) that the server emits / calls async, plus its async imported locals.
 * Memoized per file and cross-file TRANSITIVE: the same set answers this file's own
 * emitters (stashed on the FileAST) AND every importer ("is the export I call async?").
 * The import graph is a DAG (cycles are E-IMPORT-002); `memo` registers the (mutable)
 * set BEFORE recursing, so it is cycle-safe + linear.
 */
function fileAsyncFnNamesOf(
  fileAST: unknown,
  files: unknown[],
  memo: FileAsyncMemo,
  exportRegistry?: CrossModuleExportRegistry | null,
  importGraph?: unknown,
): Set<string> {
  const fp = (fileAST as any)?.filePath as string | undefined;
  if (fp && memo.has(fp)) return memo.get(fp)!;
  const result = new Set<string>();
  if (fp) memo.set(fp, result); // cycle guard: register the (mutable) set first
  const seed = asyncImportedLocalsOf(fileAST, files, memo, exportRegistry, importGraph);
  adoptFileAsyncSet(result, computeFileAsyncFnNames(fileAST, {
    // S470 s470-render-residue-host-promises fix round 1 (F5) — the SPEC-named host Promise global
    // (`fetch`, §13.7 item 4 / §13.8 item 3; §13.2: "a Promise-returning standard-library function")
    // seeds the file's async set like an async import, where the file does not bind the name.
    asyncImportedLocals: new Set([...seed, ...hostPromiseSeedOf(fileAST)]),
    serverFnNames: serverFnNamesOfFile(fileAST, memo.routeMap ?? null),
    exportRegistry: exportRegistry ?? null,
  }));
  return result;
}

/**
 * The LOCAL binding names in `fileAST` that bind an ASYNC fn imported from
 * another `.scrml` lib (recursively resolved via `fileAsyncFnNamesOf`) OR — Seam-A
 * Gap 3 — from a `scrml:` vendor module (a Promise-returning stdlib primitive like
 * `safeCallAsync` / a `scrml:auth`/`http` async export). Used both as the tool's
 * call-site await-set (§64 / Flag C) and as the cross-import seed for a library's
 * own async-coloring (W5b #2).
 */
function asyncImportedLocalsOf(
  fileAST: unknown,
  files: unknown[],
  memo: FileAsyncMemo,
  exportRegistry?: CrossModuleExportRegistry | null,
  importGraph?: unknown,
): Set<string> {
  const result = new Set<string>();
  const tf = fileAST as any;
  const imports = (tf?.ast?.imports ?? tf?.imports ?? []) as any[];
  if (!Array.isArray(imports) || imports.length === 0) return result;
  const filePath = tf?.filePath as string | undefined;
  if (!filePath) return result;
  for (const imp of imports) {
    if (!imp || imp.kind !== "import-decl" || typeof imp.source !== "string") continue;
    if (!imp.source.endsWith(".scrml")) {
      // Seam-A Gap 3 — a `scrml:` vendor async PRIMITIVE import. Its async-ness is
      // known via the stdlib registry (isPromiseReturningStdlibFn, keyed on the
      // Q5 `<repo>/stdlib/` carve-out + `isAsync`), so a local binding of such a
      // primitive seeds this file's async-coloring fixpoint cross-module.
      if (exportRegistry && exportRegistry.size > 0) {
        const absVendor = resolveModulePath(imp.source, filePath);
        if (absVendor) {
          for (const spec of (imp.specifiers ?? [])) {
            if (
              spec && typeof spec.imported === "string" && typeof spec.local === "string" &&
              isPromiseReturningStdlibFn(spec.imported, absVendor, exportRegistry)
            ) {
              result.add(spec.local);
            }
          }
        }
      }
      continue;
    }
    // Shape-aware resolve (posix key, no drive-prepend for a drive-less
    // importer) so `absSource` keys identically to the graph/AST `filePath`.
    // A bare `resolve()` drive-prepended on Windows and silently dropped
    // await-coloring for imported async fns — the #26 failure class (Peter/#26).
    const absSource = resolveModulePath(imp.source, filePath);
    const srcFile = (files as any[]).find((fa) => toPosix(fa?.filePath) === absSource);
    if (!srcFile) continue;
    const asyncNames = fileAsyncFnNamesOf(srcFile, files, memo, exportRegistry, importGraph);
    // Default imports of a `.scrml` lib are rejected upstream (MOD E-IMPORT-004 —
    // scrml libs export NAMED bindings only), so only the named arm binds an
    // async imported fn. Await-color each named local whose EXPORTED name is
    // async in the resolved source module — declared there, or (S462 P0) a
    // re-export of a Promise-returning stdlib function (`export { verifyPassword
    // as vp } from "scrml:auth"`; the registry entry carries `stdlibOrigin`).
    for (const spec of (imp.specifiers ?? [])) {
      if (!spec || typeof spec.imported !== "string" || typeof spec.local !== "string") continue;
      if (asyncNames.has(spec.imported) ||
          (exportRegistry && isPromiseReturningStdlibFn(spec.imported, absSource, exportRegistry))) {
        result.add(spec.local);
        continue;
      }
      // S465 — a name the source module RE-EXPORTS from another `.scrml` module
      // (`export { check as reCheck } from "./lib.scrml"`, or `export *`): follow
      // the re-export chain to the DECLARING module (§21.4, `resolveExportedBinding`)
      // and ask that module's own analysis whether the function is async. Without
      // this, `reCheck(p, h)` was classified sync while the declaring module's
      // `.server.js` exports `async function check` — an un-awaited Promise.
      if (importGraph) {
        const b = resolveExportedBinding(importGraph, absSource, spec.imported) as
          | { filePath: string; name: string; localName?: string } | null;
        if (b && b.filePath !== absSource) {
          const declFile = (files as any[]).find((fa) => toPosix(fa?.filePath) === toPosix(b.filePath));
          if (declFile) {
            const declAsync = fileAsyncFnNamesOf(declFile, files, memo, exportRegistry, importGraph);
            if (declAsync.has(b.localName ?? b.name) || declAsync.has(b.name)) result.add(spec.local);
          }
        }
      }
    }
  }
  return result;
}

/**
 * §64.6 E-TOOL-006 — a `kind="tool"` program may import only IMPORTABLE local
 * `.scrml` modules (§21.5 library-shaped: exports-bearing, no `<program>`/page
 * markup) — those are the ones that emit a runnable `<base>.js`. A tool importing
 * a page-shaped / no-export `.scrml` gets NO `<base>.js`, so its emitted
 * `import … from "./x.js"` would fail at runtime (`Cannot find module`). Fail
 * CLOSED at compile time instead of shipping a broken module. `scrml:`/vendor
 * imports are unaffected; a `.scrml` dep not in the build is MOD's E-IMPORT-005.
 */
function checkToolImportsAreImportable(
  toolFileAST: unknown,
  files: unknown[],
  filePath: string,
  errors: CGError[],
): void {
  const tf = toolFileAST as any;
  const imports = (tf?.ast?.imports ?? tf?.imports ?? []) as any[];
  if (!Array.isArray(imports) || imports.length === 0) return;
  for (const imp of imports) {
    if (!imp || imp.kind !== "import-decl" || typeof imp.source !== "string") continue;
    if (!imp.source.endsWith(".scrml")) continue; // scrml:/vendor handled elsewhere
    // Shape-aware resolve so the E-TOOL-006 importability lookup keys identically
    // to the graph; a bare `resolve()` drive-prepended a drive-less importer on
    // Windows, missed `srcFile`, and let the check fail-OPEN (shipping a broken
    // `import … from "./x.js"`) instead of fail-CLOSED at compile time.
    const absSource = resolveModulePath(imp.source, filePath);
    const srcFile = (files as any[]).find((fa) => toPosix(fa?.filePath) === absSource);
    if (!srcFile) continue; // not compiled here → MOD E-IMPORT-005 owns this
    if (isLibraryShapedFile(srcFile)) continue; // importable
    const span = imp.span ?? { start: 0, end: 0, line: 1, col: 1 };
    const jsTarget = imp.source.replace(/\.scrml$/, ".js");
    errors.push(new CGError(
      "E-TOOL-006",
      `E-TOOL-006: the \`kind="tool"\` program imports \`${imp.source}\`, but that ` +
      `module is not an importable library (§21.5): it declares a top-level ` +
      `\`<program>\` / page markup or has no \`export\`s, so the compiler emits no ` +
      `\`<base>.js\` for it — the tool's \`import … from "${jsTarget}"\` would then fail ` +
      `at runtime (Cannot find module). A \`kind="tool"\` program may import only ` +
      `library-shaped \`.scrml\` modules (exports-bearing, no \`<program>\` / page ` +
      `markup) or \`scrml:\`/vendor modules. Refactor \`${imp.source}\` into a library, ` +
      `or remove the import.`,
      { file: filePath, start: span.start ?? 0, end: span.end ?? 0, line: span.line ?? 1, col: span.col ?? 1 },
    ));
  }
}

// ---------------------------------------------------------------------------
// navigate-wave1c — HTML open-tag scanning for §40.8 shell composition.
// ---------------------------------------------------------------------------
//
// Shell composition is textual: it splices a route body into a slot element in
// the already-emitted shell HTML. Finding that slot means finding an open tag
// that carries a particular ATTRIBUTE NAME — which a naive
// `/<(\w+)[^>]*\bdata-scrml-outlet\b[^>]*>/` gets wrong twice:
//
//   1. `\b` treats `-` as a word boundary, so a `data-scrml-outlet-debug`
//      attribute matches; and
//   2. `[^>]*` runs straight through quoted attribute VALUES, so
//      `<div data-testid="data-scrml-outlet">` matches.
//
// Either decoy hands the slot to the wrong element. The runtime resolves the
// slot with `querySelector("[data-scrml-outlet]")` — a genuine attribute-name
// match — so codegen and runtime would then disagree about which element the
// route content lives in, and the soft-nav swap would target the wrong node.
// These helpers implement the same attribute-NAME semantics the runtime uses.

/** An open tag located in an HTML string. */
interface FoundOpenTag {
  /** Lowercase-as-written tag name (`main`, `div`, …). */
  tag: string;
  /** The full open-tag text, e.g. `<main data-scrml-outlet tabindex="-1">`. */
  text: string;
  /** Index of `<` within the source string. */
  index: number;
}

/**
 * Match open tags, keeping quoted attribute values from swallowing the `>`
 * terminator. The attribute region alternates over `"…"` / `'…'` / any char
 * that is neither `>` nor a quote, so a `>` INSIDE a quoted value cannot end
 * the tag and a quoted value cannot leak past its closing quote.
 * Close tags (`</x>`), comments (`<!--`) and doctypes do not match: the tag
 * name must start with an ASCII letter immediately after `<`.
 */
const OPEN_TAG_RE = /<([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;

/**
 * Does this open tag's attribute region declare `attrName` as an attribute
 * NAME (not as part of another name, and not inside some other attribute's
 * value)?
 *
 * Tokenizes the region as a sequence of `name[=value]` pairs. Because the value
 * — quoted or bare — is consumed by the same match that consumed its name, no
 * text inside a value is ever offered as a name. And because names are compared
 * whole, `data-scrml-outlet-debug` is simply a different name.
 */
function openTagHasAttribute(attrRegion: string, attrName: string): boolean {
  const attrRe = /([^\s=/>"']+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrRegion)) !== null) {
    if (m[1] === attrName) return true;
  }
  return false;
}

/**
 * The FIRST element carrying the `data-scrml-outlet` marker attribute — the
 * §20.8.1 route-content slot. Null when the shell declares no outlet.
 */
function findOutletMarkedOpenTag(html: string): FoundOpenTag | null {
  OPEN_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = OPEN_TAG_RE.exec(html)) !== null) {
    if (openTagHasAttribute(m[2] ?? "", "data-scrml-outlet")) {
      return { tag: m[1], text: m[0], index: m.index };
    }
  }
  return null;
}

/**
 * The FIRST `<main>` open tag — the pre-§20.8 static/hard-nav composition slot,
 * used only when the shell declares no `<outlet>` marker.
 */
function findBareMainOpenTag(html: string): FoundOpenTag | null {
  OPEN_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = OPEN_TAG_RE.exec(html)) !== null) {
    if (m[1].toLowerCase() === "main") {
      return { tag: m[1], text: m[0], index: m.index };
    }
  }
  return null;
}

/** Does this emitted HTML fragment contain a `<main>` element? */
function htmlHasMainElement(html: string): boolean {
  return findBareMainOpenTag(html) !== null;
}

/**
 * Rewrite an open tag's element name, preserving every attribute verbatim —
 * `<main data-scrml-outlet tabindex="-1">` -> `<div data-scrml-outlet
 * tabindex="-1">`. Used to demote the marked slot when the composed route body
 * brings its own `<main>` landmark.
 */
function retagOpenTag(openTagText: string, newTag: string): string {
  return openTagText.replace(/^<[a-zA-Z][\w-]*/, `<${newTag}`);
}

/**
 * Index of the close tag MATCHING the slot's open tag — depth-counted, so a
 * same-tag element nested inside the slot cannot terminate it early.
 *
 * A naive `indexOf('</' + tag + '>')` was correct only while two assumptions
 * held: that the slot is always `<main>` (which HTML5 forbids nesting) and that
 * the slot is empty at emit time. BOTH are false now. The slot demotes to
 * `<div>` whenever the document carries an author `<main>` (§20.8.1 case 2/3),
 * and `<div>` nests freely; and an `<outlet>` may carry placeholder/fallback
 * children, so the slot is not necessarily empty. Under the naive scan a
 * `<div>` slot holding a `<div>` terminated on the inner close, which spliced
 * the route body in ABOVE the real close tag — emitting an unbalanced document
 * that reparents following siblings out of their container and silently drops
 * the slot's remaining children. Depth counting is the fix.
 *
 * Skips regions where markup does not nest: comments, and the raw-text elements
 * `<script>` / `<style>` (whose text may contain tag-shaped substrings).
 * Self-closing same-tag opens (`<div … />`) do not open a level.
 *
 * Returns -1 when no matching close exists (caller then no-ops composition).
 */
function findMatchingCloseIdx(html: string, tag: string, fromIdx: number): number {
  const want = tag.toLowerCase();
  // Alternation order matters: comments and close tags are recognised before
  // the general open-tag form. The open-tag branch reuses OPEN_TAG_RE's
  // attribute grammar so a quoted `>` cannot end a tag.
  const scan =
    /<!--|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  scan.lastIndex = fromIdx;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = scan.exec(html)) !== null) {
    if (m[0] === "<!--") {
      const end = html.indexOf("-->", m.index + 4);
      if (end === -1) return -1; // unterminated comment — refuse to guess
      scan.lastIndex = end + 3;
      continue;
    }
    const closeName = m[1];
    if (closeName !== undefined) {
      if (closeName.toLowerCase() === want) {
        if (depth === 0) return m.index; // the matching close
        depth--;
      }
      continue;
    }
    const openName = (m[2] ?? "").toLowerCase();
    const attrRegion = m[3] ?? "";
    if (openName === "script" || openName === "style") {
      // Raw-text element: its content is not markup. Skip past its close so a
      // `</div>` inside a JS string cannot decrement our depth.
      const rawClose = new RegExp(`</${openName}\\s*>`, "i");
      const rest = html.slice(scan.lastIndex);
      const rm = rest.match(rawClose);
      if (rm && rm.index !== undefined) {
        scan.lastIndex = scan.lastIndex + rm.index + rm[0].length;
      }
      continue;
    }
    // `<div … />` is self-closing: it opens no level to close.
    if (openName === want && !/\/\s*$/.test(attrRegion)) depth++;
  }
  return -1;
}

/**
 * s430-emit-state-leak — restore every module-level per-file / per-compile
 * codegen singleton to its initial value. Called once at the head of `runCG`.
 *
 * Invariant: CG output is a pure function of CG input. Each singleton below is
 * installed per file (or per emit entry point) and, on the normal path, cleared
 * after; but (a) a reader that runs BEFORE its file's install sees whatever the
 * previous file / previous compile left, and (b) an exception mid-emit strands a
 * value past the clear. Resetting here closes (b) for every compile; (a) is
 * closed at each install site (see `beginEmitLogicFile`). The audit that produced
 * this list is in docs/changes/s430-emit-state-leak/progress.md — a NEW
 * module-level `let` / container in codegen that holds per-file or per-compile
 * state belongs here too.
 */
export function resetCodegenModuleState(): void {
  // emit-logic — §6.8 structural-decl set + implicit-init emission tracker.
  endEmitLogicFile();
  // emit-each / emit-lift — local-var counter, ctx stacks, per-file bind ctx.
  resetEachModuleState();
  resetLiftModuleState();
  // emit-control-flow — Tier-2 hoist map, IN-list cap, per-file variant schema.
  setBatchLoopHoists(null);
  setBatchInListCap(null);
  setVariantFieldsForFile(null, null);
  setShadowedVariantNames(null);
  // emit-client — per-compile cross-file imported-types map (F11/F16).
  setImportedTypesForCodegen(null);
  // rewrite.ts — per-file variant / protect / bool-column / tenant contexts.
  setVariantFieldsForRewriter(null, null);
  setMapCellNamesForRewriter(null);
  setProtectContextForRewriter(null);
  setBoolColumnsForRewriter(null);
  setTenantContextForRewriter(null);
  // sql-one-statement-guard — the program-body SQL policy + file (S457; null = fail closed).
  setProgramBodySqlPolicy(null);
  setProgramBodySqlFile(null);
  // emit-expr — per-file shadow / ambient flags, request ids, server async
  // classifier. (The log production flag, the `~` sink and the refused-lowering
  // sink are set/reset by runCG itself.)
  setLogShadowedInFile(false);
  setRenderShadowedInFile(false);
  setPrintShadowedNames([]);
  setFileSchedulerBindings(null);
  setSessionShadowedInFile(false);
  setSessionProjectionActive(false);
  setServerSessionUserCell(false);
  resetServerAmbientSessionRefusals();
  setCurrentUserAmbientActive(false); // also resets rewrite.ts + expression-parser mirrors
  setCurrentFileRequestIds(null);
  setServerAsyncClassifier(null);
  // chunk-namespace — per-unit id namespace token.
  resetChunkNamespaceState();
  // S470 (s470-unit-variant-tag-read, review G2) — the `variant`-destructuring temporaries.
  resetVariantDestructureTemps();
  resetVariantDeclSeq();
}

/**
 * Run the Code Generator (CG, Stage 8).
 */
export function runCG(input: CgInput): CgOutput {
  const {
    files,
    routeMap,
    depGraph,
    protectAnalysis,
    compilationTenant: compilationTenantInput,
    compilationHasDatabase: compilationHasDatabaseInput,
    appEntryFilePaths = null,
    embedRuntime = false,
    sourceMap = false,
    mode = "browser",
    testMode = false,
    emitMachineTests = false,
    encoding: encodingInput = false,
    batchPlan = null,
    batchPlannerErrors = [],
    exportRegistry: exportRegistryInput = null,
    importedTypesByFile: importedTypesByFileInput = null,
    importGraph: importGraphInput = null,
    outputBaseDir: cgOutputBaseDir = null,
    reachabilityRecord: reachabilityRecordInput = null,
    emitPerRoute = false,
    chunkSizeBudgetBytes,
    debugPerf = false,
    // §20.6 (F4=A) — production strip toggle for the log() builtin. When
    // true, log() lowers to ZERO bytes (the dev convenience strips out of
    // release artefacts; mirrors the test-bind 0-byte production guarantee,
    // §19.12.7). Threaded into EmitLogicOpts.production -> EmitExprContext.
    production = false,
    // S474 — a dev build keeps a failed query's driver text on the wire (sql-attempt.ts).
    devBuild = false,
    // ESM chunks arc (Unit 1) — runtime module format. Default "classic" keeps
    // the shared runtime byte-identical to pre-arc output; "esm" transforms the
    // assembled runtime into an ES module (see the `!embedRuntime` path below).
    moduleFormat = "classic",
    // S459 (§47.9.9) — production strip of the shipped runtime / chunks / chunk boot script.
    stripShippedJs = false,
    log = console.log,
    // s440 — the CSS sub-seam's pick (identity when nothing is swapped).
    generateCss: userStylesheet = generateCss,
  } = input;

  // §20.6 — fresh per-compile log() file:line source registry.
  resetLogLoc();
  // §20.6 (F4=A) — set the compile-wide log() production-strip flag.
  setLogProductionStrip(production);
  // S474 (ruling 2 as amended) — set the compile-wide "driver text reaches the client" flag.
  setSqlDriverTextOnWire(devBuild === true);

  // ESM chunks arc (Unit 3) — under `--module-format=esm` every emitted client
  // chunk + runtime `<script src>` tag is an ES module, so its tag must carry
  // `type="module"` (a classic `<script src>` throws `SyntaxError: Cannot use
  // import statement outside a module` on an ES-module chunk). Module scripts
  // are deferred + strict; the DOMContentLoaded-gated boot still fires. Classic
  // (the default) emits the empty attr → byte-identical to pre-arc output.
  const scriptModuleTypeAttr = moduleFormat === "esm" ? ` type="module"` : "";

  // Resolve encoding configuration (§47)
  const encodingOpts = typeof encodingInput === "object"
    ? encodingInput
    : { enabled: encodingInput ?? false };

  // ---------------------------------------------------------------------------
  // PGO P1.1 (S102) — sub-stage timing instrumentation.
  //
  // `codegenStage(name, fn)` mirrors api.js:559's `stage()` shape but
  // accumulates per-emit totals into a Map across all files so the
  // post-loop reporter can rank the hot emit paths. Hard-gated on
  // `debugPerf` so the flag-off baseline takes the SAME code path as
  // pre-instrumentation (one boolean check + a direct call). When the
  // flag is set, each emit call site adds two `performance.now()`
  // reads + one Map upsert — small constant overhead, identical
  // structure across all sites.
  //
  // Naming convention: short, stable strings (e.g. "emit-html",
  // "emit-server") so the reporter's left column lines up across runs
  // and PGO P2.1 can cite the names directly when deep-diving the
  // top-3 hottest paths.
  // ---------------------------------------------------------------------------
  const cgEmitTotals: Map<string, number> = debugPerf ? new Map() : (null as any);
  function codegenStage<T>(name: string, fn: () => T): T {
    if (!debugPerf) return fn();
    const start = performance.now();
    const result = fn();
    const elapsed = performance.now() - start;
    cgEmitTotals.set(name, (cgEmitTotals.get(name) ?? 0) + elapsed);
    return result;
  }
  const cgStart = debugPerf ? performance.now() : 0;

  // PGO P2.1 (S102) — second-level decomposition INSIDE emit-client.
  // S94 perf characterization (CLOSURE-ANALYSIS-COST.md) flagged emit-client
  // as ~91% of CG (~38× the next-hottest emit-* path). Phase 2.1 instruments
  // each emit*() call site inside `generateClientJs` so the top-3 hottest
  // sub-emits surface as load-bearing data for Phase 3 chip-aways.
  //
  // The same Map reference is threaded into every per-file `CompileContext`
  // so totals accumulate across the per-file loop. Sub-emit name keys are
  // short ("emit-functions", "emit-bindings", ...) so the reporter columns
  // line up across runs.
  const clientEmitTotals: Map<string, number> | null = debugPerf ? new Map() : null;

  resetVarCounter();

  // B1 use-site source-map provenance (source-map-use-site-spans-b1-2026-05-31).
  // Marker emission is a module-level gate so the ~50 EmitExprContext build sites
  // need no threading. Set ONLY for a sourceMap compile so all non-sourceMap
  // output (the default — entire test corpus) stays byte-identical and pays no
  // scan/strip cost. Set unconditionally each compile so a prior sourceMap run
  // can never leak the enabled flag into a later non-sourceMap run.
  if (sourceMap) enableSrcmapProvenance();
  else disableSrcmapProvenance();

  // §51.5.1 (S28 slice 3) — clear the machine-codegen error buffer before
  // this compile. Entries accumulated during emitTransitionGuard are drained
  // into `errors` after the per-file loop finishes.
  clearMachineCodegenErrors();

  // s430-emit-state-leak — every module-level per-file/per-compile codegen
  // singleton starts this compile from its initial value, so output is a pure
  // function of the input regardless of what this process compiled before (an
  // exception mid-emit in a PREVIOUS compile can otherwise strand a value).
  resetCodegenModuleState();
  // F11/F16 — install the per-compile cross-file imported-types map (cleared by
  // resetCodegenModuleState at the head of the next compile).
  setImportedTypesForCodegen(importedTypesByFileInput ?? null);

  const outputs = new Map<string, CgFileOutput>();
  const errors: CGError[] = [];
  // S459 (§47.9.9) — the one strip entry for the artifacts runCG hashes itself (runtime,
  // per-route chunks, chunk boot script). Identity unless `stripShippedJs`; a strip that could
  // not be proven token-identical ships the less-stripped proven form and warns.
  const shipStripped = (text: string, artifact: string): string =>
    shipText(text, stripShippedJs, artifact, (a, mode, reason) => {
      const w = shipStripFallbackWarning(a, mode, reason);
      errors.push(new CGError(w.code, w.message, { file: a, start: 0, end: 0 }, "warning"));
    });
  // §32 / §47 (S397) — arm the fail-closed `~` floor's sink for THIS run.
  // `emitIdent` cannot reach a live `errors` array (`EmitExprContext.errors` is
  // measured undefined at every site the orphan reaches), so E-CG-TILDE-UNRESOLVED
  // accumulates in a module-level sink in emit-expr.ts and is drained back into
  // `errors` below. Reset here rather than per-file so that no path through the
  // loop can skip the arm; the drains are what make it per-run-clean, and a stale
  // sink from a PREVIOUS `runCG` in the same process (every test file does this)
  // would otherwise attribute one compile's orphan to the next compile.
  resetTildeUnresolvedErrors();
  resetExprGuardErrors();
  // §2.2.1 (S456) — the run-wide refused-lowering sink (refused-lowering-errors.ts):
  // a site that declines to lower records here, whatever opts reached it.
  resetRefusedLowerings();
  // §17.6.10.1 (S464 Q24) — every statement-position element no lowering renders, in
  // every logic body, before any emitter (several re-parse or special-case bodies).
  for (const fileAST of files ?? []) {
    refuseUnrenderedStatementMarkup((fileAST as any).ast ?? fileAST, (lead, context, cause) => {
      recordRefusedLowering(new CGError(
        "E-MARKUP-STATEMENT-NOT-RENDERED",
        markupNotRenderedMessage(lead.tag, context, cause),
        (lead.span as any) ?? { start: 0, end: 0 },
      ), lead);
    });
  }
  // §14.8.10 item (1) (S457) — the program-body statement refusals codegen records at the
  // lowering point (sql-one-statement-guard.ts); same reset / drain discipline.
  resetProgramStatementRefusals();
  // S91 A-4.1 — per-file CompileContext map, populated during the per-
  // file Plan/Emit phase. Passed to the route-splitter when
  // `emitPerRoute` is set so future A-4.2+ sub-phases can read per-file
  // analysis state when composing chunk payloads. Unused at A-4.1.
  const cgContextByFile = new Map<string, CompileContext>();

  // Validate inputs
  if (!files || files.length === 0) {
    return { outputs, errors };
  }

  const safeRouteMap: CgRouteMap = routeMap ?? { functions: new Map() };
  const safeDepGraph: CgDepGraph = depGraph ?? { nodes: new Map(), edges: [] };

  // #358 — precompute the CROSS-FILE client-read export set ONCE for the whole
  // compile unit. For every file, collect the identifiers its CLIENT code reads
  // (the SAME confidentiality-safe prune the per-file #263 gate uses — server-fn
  // bodies + `isServerOnlyNode` statements excluded), then, for each direct
  // `.scrml` import edge, record which of the dependency's export names are read
  // client-side by this importer. The exporter consumes this to make a
  // directly-imported+client-read const client-reachable (emit + `_scrml_modules`
  // registration); the importer consumes it to keep such a const in its
  // destructure even when NR mis-tags an all-caps value const as a component.
  // Keyed by the dependency's POSIX absolute path (`imp.absSource`), matching the
  // `toPosix(filePath)` lookup on the exporter side. Empty when no importGraph is
  // threaded (harnesses) — both sides then take the pre-#358 path unchanged.
  const crossFileClientReads = new Map<string, Set<string>>();
  installImportedEngines(files, input.importedEngines ?? null);
  if (importGraphInput) {
    for (const fileAST of files) {
      const fp = (fileAST as any)?.filePath as string | undefined;
      if (!fp) continue;
      const entry = importGraphInput.get(fp);
      if (!entry || !Array.isArray(entry.imports) || entry.imports.length === 0) continue;
      // `deep:true` — descend lambda bodies + parse raw `on mount` bodies so a
      // directly-imported const the importer reads there is seen (see the helper).
      // `boundOut` captures every client-side binding name (each loop vars, lambda
      // params, locals) so a read that is actually a SHADOW of the imported name —
      // not a read of the import binding — cannot cross-mark it. Without this,
      // `refs` is scope-blind and a server-only export whose NAME collides with a
      // client `<each as X>` / lambda param / local would LEAK to the client. The
      // asymmetry is deliberate: excluding a genuinely-imported name that is ALSO
      // locally re-bound is a tolerable UNDER-emit; a leak is never tolerable.
      const clientBound = new Set<string>();
      const clientRefs = collectClientReferencedIdentsForAST(
        fileAST, fp, safeRouteMap, { deep: true, boundOut: clientBound });
      if (clientRefs.size === 0) continue;
      for (const imp of entry.imports) {
        const absSource = (imp as any).absSource as string | undefined;
        if (!absSource) continue;
        // Prefer specifiers (carry `imported`/`local` so aliases resolve); fall
        // back to `names` (local === imported for the un-aliased form).
        const specs: Array<{ imported: string; local: string }> =
          Array.isArray((imp as any).specifiers) && (imp as any).specifiers.length > 0
            ? (imp as any).specifiers
            : ((imp as any).names ?? []).map((n: string) => ({ imported: n, local: n }));
        for (const s of specs) {
          // The importer reads the LOCAL name in its client code; the dependency
          // registers under the EXPORTED (imported) name. Require the read to be
          // UNSHADOWED by any client-side binding of the local name (else it is a
          // loop-var / param / local of the same name, not a read of the import).
          if (s && typeof s.local === "string" &&
              clientRefs.has(s.local) && !clientBound.has(s.local)) {
            let set = crossFileClientReads.get(absSource);
            if (!set) { set = new Set<string>(); crossFileClientReads.set(absSource, set); }
            set.add(s.imported);
          }
        }
      }
    }
    // s457 (§21.4) — a name read through a RE-EXPORT is a read of the module that
    // DECLARES it: `import { K } from "./b.scrml"` where b re-exports c's `K` must
    // mark c's `K`, or c never emits its client binding and b's footer registers
    // `undefined`. Same confidentiality contract — only names the client really reads.
    for (const [absSource, names] of [...crossFileClientReads]) {
      for (const name of [...names]) {
        const b = resolveExportedBinding(importGraphInput, absSource, name);
        if (!b || b.filePath === toPosix(absSource)) continue;
        let set = crossFileClientReads.get(b.filePath);
        if (!set) { set = new Set<string>(); crossFileClientReads.set(b.filePath, set); }
        set.add(b.name);
      }
    }
  }

  // §8.10 Tier 2 — register LoopHoist map keyed by for-stmt node id so
  // emit-control-flow can rewrite matched loops at emission time.
  if (batchPlan && Array.isArray((batchPlan as any).loopHoists) && (batchPlan as any).loopHoists.length > 0) {
    const map = new Map<string | number, any>();
    for (const h of (batchPlan as any).loopHoists) {
      if (h && h.loopNode != null) map.set(h.loopNode, h);
    }
    setBatchLoopHoists(map);
  } else {
    setBatchLoopHoists(null);
  }

  // §19.16.6 (S430 P3) — lower every `defer` statement to its compiler-emitted
  // host `try { … } finally { … }` form BEFORE analysis/emission, so every
  // statement-list emitter (client, server, library, nested bodies) sees a
  // plain `try-stmt{deferLowered}` it already knows how to walk. The TOP-LEVEL
  // body of a CPS-split function is skipped: route inference addressed it by
  // statement INDEX, so the CPS client wrappers lower it themselves in their
  // sequential walk (emit-functions.ts) — see lower-defer.ts.
  for (const fileAST of files) {
    const fp = (fileAST as any)?.filePath as string | undefined;
    const splitFnNodes = new Set<unknown>();
    const collectSplit = (node: unknown, seen: WeakSet<object>): void => {
      if (!node || typeof node !== "object" || seen.has(node as object)) return;
      seen.add(node as object);
      if (Array.isArray(node)) { for (const c of node) collectSplit(c, seen); return; }
      const n = node as Record<string, unknown>;
      if (n.kind === "function-decl" && fp) {
        const start = (n.span as { start?: number } | undefined)?.start;
        const route = safeRouteMap.functions.get(`${fp}::${start}`) as { cpsSplit?: unknown } | undefined;
        if (route && route.cpsSplit) splitFnNodes.add(n);
      }
      for (const key of Object.keys(n)) {
        if (key === "span" || key === "parent") continue;
        collectSplit(n[key], seen);
      }
    };
    collectSplit(fileAST, new WeakSet());
    lowerDefers(fileAST, splitFnNodes);
  }

  // Analysis pass: collect all data from AST before emission begins.
  const { fileAnalyses, protectedFields } = analyzeAll({
    files,
    routeMap: safeRouteMap,
    depGraph: safeDepGraph,
    protectAnalysis,
  });

  // Validate dependency graph edges reference known node IDs
  if (safeDepGraph.nodes && safeDepGraph.edges) {
    for (const edge of safeDepGraph.edges) {
      if (!safeDepGraph.nodes.has(edge.from)) {
        errors.push(new CGError(
          "E-CG-003",
          `E-CG-003: Internal: dependency graph references unknown source node '${edge.from}'. This is likely a compiler bug — please report it with your .scrml file.`,
          { file: "", start: 0, end: 0, line: 0, col: 0 },
        ));
      }
      if (!safeDepGraph.nodes.has(edge.to)) {
        errors.push(new CGError(
          "E-CG-003",
          `E-CG-003: Internal: dependency graph references unknown target node '${edge.to}'. This is likely a compiler bug — please report it with your .scrml file.`,
          { file: "", start: 0, end: 0, line: 0, col: 0 },
        ));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Worker extraction pre-pass (§4.12.4): find nested <program name="...">
  // nodes, extract them from parent ASTs, and compile as separate bundles.
  // ---------------------------------------------------------------------------
  const workerBundlesPerFile = new Map<string, Map<string, string>>();

  // ---------------------------------------------------------------------------
  // chunk-namespacing — resolve the namespace ANCHOR once for the whole build.
  //
  // The anchor is the PROJECT ROOT (`scrml.toml`, else `.git`), not the input
  // set's common directory. The common directory made the token a function of
  // WHICH FILES were compiled together: adding one file at a shallower path
  // rotated every other file's token (S282 D3), and for a single-file compile it
  // collapsed to the bare basename, so two unrelated `home.scrml` files received
  // the SAME token (S282 D1) — deterministically reinstating the collision the
  // token exists to prevent. The project root is a property of the source tree,
  // so it is stable across input sets and across checkouts.
  //
  // With no project root the token falls back to the absolute path, which is
  // strictly MORE injective (see chunk-namespace.ts for why that is not the
  // degrade the ruling rejects). `assertChunkTokensDistinct` below is the real
  // guarantee either way.
  const chunkNamespaceRoot = resolveProjectRoot(
    cgOutputBaseDir || ((files[0] as any)?.filePath as string | undefined) || "",
  );

  // D2 — the token map must be INJECTIVE over this build. FNV-1a is 32-bit
  // (~1.2e-4 birthday probability at a thousand units), and a token collision
  // fails SILENTLY as exactly the cross-chunk clobber this arc fixes. §47.1.5's
  // E-CG-010 is documented as not covering this call site, so assert it here.
  {
    const nsCollisions = assertChunkTokensDistinct(
      files.map((f) => (f as any)?.filePath as string).filter(Boolean),
      chunkNamespaceRoot,
    );
    for (const c of nsCollisions) {
      errors.push(new CGError(
        "E-CG-018",
        `E-CG-018: chunk-namespace token collision — ${c.paths.length} source files ` +
        `hash to the same namespace token '${c.token}': ${c.paths.join(", ")}. ` +
        `Distinct compilation units must occupy distinct id/cell namespaces; sharing ` +
        `one means their emitted node ids, each-mount fences and reactive cell keys ` +
        `collide at runtime. Rename one of the files.`,
        { file: c.paths[0], start: 0, end: 0, line: 1, col: 1 },
      ));
    }
  }

  for (const fileAST of files) {
    const filePath = (fileAST as any).filePath as string;
    // §20.6 — register this file's source so the log() lowering can resolve
    // an author-visible file:line from the call node's byte offset.
    registerFileSource(filePath, ((fileAST as any)?._sourceText ?? "") as string);
    // §20.6 (shadowing) — a file-level `function log` shadows the builtin
    // across this whole file; the log() lowering then yields + lints.
    setLogShadowedInFile(fileDeclaresLog(fileAST));
    // ss16 C3 — a file-level `function render` shadows the render() client
    // component-render builtin; the render() hijack then yields to the user fn
    // (so the §47 name-encoding + fnNameMap post-pass repairs the call site).
    setRenderShadowedInFile(fileDeclaresRender(fileAST));
    // §20.7 — a file-level `function print` / `println` shadows that builtin;
    // the print/println lowering then yields to the user fn (name-precise).
    setPrintShadowedNames(filePrintBuiltinsShadowed(fileAST));
    // S466 r7 (§13.2) — THIS file's scheduler-name bindings: the one predicate
    // `isGlobalSchedulerCallee` reads them (async-combinators.ts).
    setFileSchedulerBindings(schedulerNamesNotProvablyGlobal(fileAST));
    // chunk-namespacing — install THIS unit's id/cell namespace. Every emitted
    // token that is unit-local at compile time but process-global at run time
    // (each/match ids, the each-fence comment, the renderer-registry key, the
    // reactive-cell store key) reads it. ONE install per file, consumed by BOTH
    // the HTML and the JS emitters, so the SSR and client sides cannot disagree
    // about which fence or which cell slot they mean.
    setChunkNamespaceState(buildChunkNamespaceState(fileAST, chunkNamespaceRoot));
    // g-markup-session-read-undeclared — default the `@session` projection-active
    // flag OFF; worker bundles carry no auth session projection. Re-set per-file
    // in the main emit loop once auth middleware is resolved.
    setSessionProjectionActive(false);
    // §20.5 (B2.5, S266) — per-file `session` file-scope-shadow flag: TRUE when the
    // file declares a file-scope binding named `session` (a `let session` / a
    // `<session>` reactive cell) that shadows the reserved server establishment
    // builtin, so its member / index / call lowerings step aside (honor the user's
    // value). Mirrors the render/log shadow flags — set per-file by runCG.
    setSessionShadowedInFile(fileDeclaresFileScopeBinding(fileAST, "session") || collectReactiveVarNames(fileAST).has("session"));
    // §6.6.9 / §20.5 (S449) — a FILE-SCOPE user `<session>` cell owns `@session` (not a component-local one); otherwise a
    // server `@session` lowering is refused (server-session-guard.ts backstop).
    setServerSessionUserCell(fileScopeDeclaresSessionCell(fileNodesOf(fileAST)));
    // §52 (S233) — default the `@currentUser` ambient OFF in worker bundles
    // (re-set per-file in the main emit loop). A worker carries no session.
    setCurrentUserAmbientActive(false);
    const nodes: any[] = (fileAST as any).ast?.nodes ?? (fileAST as any).nodes ?? [];

    interface WorkerDef {
      name: string;
      children: any[];
      whenMessage: any | null;
    }

    const workerDefs = new Map<string, WorkerDef>();

    function extractWorkerPrograms(parentChildren: any[]): void {
      for (let i = parentChildren.length - 1; i >= 0; i--) {
        const node = parentChildren[i];
        if (!node || typeof node !== "object") continue;

        if (node.kind === "markup" && node.tag === "program") {
          const attrs: any[] = node.attributes ?? node.attrs ?? [];
          const nameAttr = attrs.find((a: any) => a.name === "name");
          if (nameAttr) {
            const nameVal = nameAttr.value;
            let workerName: string | null = null;
            if (nameVal?.kind === "string-literal") {
              workerName = nameVal.value;
            } else if (nameVal?.kind === "variable-ref") {
              workerName = (nameVal.name ?? "").replace(/^@/, "");
            }
            if (workerName) {
              // §23.4 — a nested <program> declaring a `port=` (and not
              // `mode="wasm"`) is a SIDECAR process, NOT a §4.12.4 web worker.
              // The sidecar runtime is Nominal/spec-ahead (the `use foreign:`
              // import already failed closed with E-FOREIGN-SIDECAR-NOMINAL);
              // compiling it as a `new Worker("<name>.worker.js")` referencing a
              // never-emitted bundle is the misleading client stub the fail-closed
              // build must NOT produce. Splice it out WITHOUT registering a worker
              // (no `new Worker`, no main-scope export hoist of `predict`).
              const hasPort = attrs.some((a: any) => a.name === "port");
              const modeAttr = attrs.find((a: any) => a.name === "mode");
              const modeVal = modeAttr?.value?.kind === "string-literal"
                ? modeAttr.value.value
                : (typeof modeAttr?.value === "string" ? modeAttr.value : null);
              if (hasPort && modeVal !== "wasm") {
                parentChildren.splice(i, 1);
                continue;
              }
              const children: any[] = node.children ?? [];
              let whenMessage: any | null = null;
              for (const child of children) {
                if (child?.kind === "logic") {
                  for (const stmt of (child.body ?? [])) {
                    if (stmt?.kind === "when-message") {
                      whenMessage = stmt;
                      break;
                    }
                  }
                }
                if (whenMessage) break;
              }
              workerDefs.set(workerName, { name: workerName, children, whenMessage });
              parentChildren.splice(i, 1);
              continue;
            }
          }
        }

        if (node.kind === "markup" && (node.children?.length > 0)) {
          extractWorkerPrograms(node.children);
        }
      }
    }

    // §40.7 documentary-attrs-on-nested-program detection (Phase A1a, 2026-05-05).
    // The file's top-level <program> is the document root (its documentary attrs
    // emit head metadata in the head-emission pass below). Any NESTED <program>
    // with one of the five documentary attrs (title, description, version,
    // author, license) emits W-PROGRAM-TITLE-NESTED. Top-level vs nested is the
    // ONE shared definition (program-role.ts, §4.12 / S445): nested = has a
    // <program> or <page> ancestor, whatever markup sits between.
    // Runs BEFORE extractWorkerPrograms() so worker-program nodes are still in
    // tree and discoverable.
    // S445 item 1 — a route file of a build with an application program has the
    // application program as an IMPLIED ancestor: all its programs are nested.
    const _roleOpts = programRoleOptionsOf(fileAST);
    const DOC_ATTR_NAMES = ["title", "description", "version", "author", "license"];
    forEachProgramWithRole(nodes, (node: any, role) => {
      if (role !== "nested") return;
      const attrs: any[] = node.attributes ?? node.attrs ?? [];
      const offending = attrs.filter((a: any) =>
        DOC_ATTR_NAMES.includes(a.name) &&
        a.value && a.value.kind === "string-literal" &&
        typeof a.value.value === "string" && a.value.value !== ""
      );
      for (const a of offending) {
        const span = (a.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 0, col: 0 });
        errors.push(new CGError(
          "W-PROGRAM-TITLE-NESTED",
          `W-PROGRAM-TITLE-NESTED: Documentary attribute \`${a.name}=\` on a nested ` +
          `<program> has no effect — workers have no DOM <head>. Move \`${a.name}=\` to ` +
          `the top-level <program> or remove it. (§40.7)`,
          { file: filePath, start: span.start ?? 0, end: span.end ?? 0, line: span.line ?? 0, col: span.col ?? 0 },
          "warning",
        ));
      }
    }, _roleOpts);

    // §4.12.2 (S443, g-nested-program-auth-attr-silently-ignored) — `auth=` is NOT
    // a nested-valid `<program>` attribute: a nested `<program>` is not an auth
    // scope, and its `auth=` was silently dropped (MEASURED S441: an anonymous POST
    // wrote a row; S443: 200 for an anonymous GET under a `<page>`). Fail closed:
    // any `auth=` there, whatever its value, is an error, never a no-op.
    //
    // §40.8 / §20.5.1 (S443 item 3) — a file declares its top-level `<program>`
    // exactly once; two or more is `E-PROGRAM-002`. NARROW: same-file only — the
    // §40.8 cross-file case stays reserved.
    //
    // BOTH detectors read ONE definition of a program's role (program-role.ts;
    // §4.12, ruling S445 option b): a `<program>` is TOP-LEVEL when it has no
    // `<program>` or `<page>` ancestor, whatever markup wraps it, and NESTED when
    // it has one. Before S445 the E-PROGRAM-002 count read only the file's DIRECT
    // top-level nodes while the nested-auth detector tracked ancestors, so a
    // `<div>`-wrapped `<program auth="required">` was neither — no error, its
    // `auth=` dropped, its server functions open to anonymous callers
    // (g-wrapped-program-auth-silently-dropped). Wrapper markup never changes a
    // program's role, and no placement rule is added: a `<program>` may appear
    // anywhere. S445 item 1: in a route file of a build with an application
    // program, every `<program>` is nested (the implied ancestor, `_roleOpts`).
    //
    // §4.12.2 (S445 item 3) — a SESSION attribute (`sessionExpiry=`,
    // `session-secure=`) on a nested `<program>` is `E-PROGRAM-NESTED-SESSION`.
    // The session cookie is application-scope (§20.5.1), and a nested program's
    // declaration used to reach the resolver's last-wins read: a nested
    // `session-secure="false"` silently downgraded the application's `__Host-`
    // cookie to plain `scrml_sid` (g-two-programs-one-file-session-attr-last-wins).
    // Placeholder until dpa-064 designs nested auth / session scopes.
    {
      const topPrograms: any[] = [];
      // Programs that are top-level STRUCTURALLY but nested only by the implied
      // application ancestor (a route file's <program>, S445 item 1) — the
      // diagnostics say which, since nothing in the file itself encloses them.
      const _impliedOnly = new Set<any>(_roleOpts.impliedAncestor ? findTopLevelPrograms(nodes) : []);
      const _whyNested = (node: any): string => _impliedOnly.has(node)
        ? "(this file is a route file under pages/ or routes/ of an application, so its " +
          "<program>s are nested under the application's <program>, §4.12)"
        : "(one inside another <program> or a <page>)";
      forEachProgramWithRole(nodes, (node: any, role) => {
        if (role === "top-level") {
          topPrograms.push(node);
          return;
        }
        const attrs: any[] = node.attributes ?? node.attrs ?? [];
        const authAttr = attrs.find((a: any) => a && a.name === "auth");
        if (authAttr) {
          const span = (authAttr.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 0, col: 0 });
          errors.push(new CGError(
            "E-PROGRAM-NESTED-AUTH",
            "E-PROGRAM-NESTED-AUTH: `auth=` is not valid on a nested <program> " + _whyNested(node) +
            " — a nested <program> is not an auth scope, so its " +
            "server functions would run unauthenticated. Put `auth=` on the top-level <program> " +
            "(the whole application) or on the <page> that needs it, and remove it from the " +
            "nested <program>. (§4.12.2, §52.13)",
            { file: filePath, start: span.start ?? 0, end: span.end ?? 0, line: span.line ?? 0, col: span.col ?? 0 },
            "error",
          ));
        }
        for (const sessAttr of attrs.filter((a: any) => a && NESTED_SESSION_ATTRS.has(a.name))) {
          const span = (sessAttr.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 0, col: 0 });
          errors.push(new CGError(
            "E-PROGRAM-NESTED-SESSION",
            `E-PROGRAM-NESTED-SESSION: \`${sessAttr.name}=\` is not valid on a nested <program> ` +
            _whyNested(node) + " — the session cookie belongs to the whole application, so a nested " +
            "program's session setting would silently change the application's cookie. Put it " +
            "on the top-level <program> and remove it from the nested one. (§4.12.2, §20.5.1)",
            { file: filePath, start: span.start ?? 0, end: span.end ?? 0, line: span.line ?? 0, col: span.col ?? 0 },
            "error",
          ));
        }
        // §4.12.2 (S445 item 5) — every OTHER application-level `<program>` attribute
        // on a nested program fails loudly: the §4.12.2 table (+ §43.4 lifecycle) is
        // the nested-valid list (program-role.ts `nestedProgramAttrVerdict`). Before
        // S445 item 5 these were read from the top-level program only and silently
        // dropped here — MEASURED (review of 5c706940b): a route file's nested
        // `ratelimit="1/min"` stopped limiting (200/429/429 → 200/200/200) and its
        // `headers="strict"` stopped sending CSP / X-Frame-Options.
        for (const a of attrs) {
          if (!a || typeof a.name !== "string") continue;
          if (nestedProgramAttrVerdict(a.name, _isRegisteredProgramAttr) !== "E-PROGRAM-NESTED-ATTR") continue;
          const span = (a.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 0, col: 0 });
          errors.push(new CGError(
            "E-PROGRAM-NESTED-ATTR",
            `E-PROGRAM-NESTED-ATTR: \`${a.name}=\` is an application-level <program> attribute and ` +
            "is not valid on a nested <program> " + _whyNested(node) + " — a nested <program> is " +
            "a worker, sidecar or scoped-db context and carries only name=, lang=, db=, mode=, " +
            "build=, port=, health=, route=, protect=, callchar=, story=, capabilities= and the " +
            "§43.4 lifecycle attributes, so this setting would be silently ignored. Put it on " +
            "the top-level <program> (the whole application) and remove it from the nested " +
            "one. (§4.12.2)",
            { file: filePath, start: span.start ?? 0, end: span.end ?? 0, line: span.line ?? 0, col: span.col ?? 0 },
            "error",
          ));
        }
      }, _roleOpts);
      for (const extra of topPrograms.slice(1)) {
        const span = extra.span ?? { file: filePath, start: 0, end: 0, line: 0, col: 0 };
        errors.push(new CGError(
          "E-PROGRAM-002",
          "E-PROGRAM-002: a file declares its top-level <program> exactly once, but this file " +
          `has ${topPrograms.length}. A <program> is top-level when no other <program> or ` +
          "<page> encloses it, whatever markup (a <div>, <main>, …) wraps it, so this one is a " +
          "second application program, not a nested one. The compiler cannot tell which " +
          "program's auth=, session and middleware settings govern this file's routes, so " +
          "the file does not compile. Merge them into one <program> carrying one set of " +
          "those settings, or build the second as a separate application. If the second is " +
          "meant as a worker, sidecar or scoped-db context, place it inside the first WITHOUT " +
          "auth=, session or other application-level attributes — a nested <program> takes " +
          "none of them (§4.12.2). (§40.8)",
          { file: filePath, start: span.start ?? 0, end: span.end ?? 0, line: span.line ?? 0, col: span.col ?? 0 },
          "error",
        ));
      }

      // F2 (S445 review, fail-open) — the program-config reader runs at PRECG,
      // BEFORE component expansion; these detectors run after it. A `<program>`
      // that only becomes top-level through CE (`const Svc = <div><program
      // auth="required">…</program></div>` + `<Svc/>`) was invisible to PRECG, so
      // its `auth=` / session / middleware attributes were never read and its
      // server functions answered anonymous callers. Do not guess a config for it:
      // the post-CE top-level program MUST be the node PRECG configured (compared by
      // source span); if it is not, refuse the build. Skipped only when PRECG never
      // ran on this FileAST (a direct-codegen unit test — the field is undefined).
      const _precgSpan = (fileAST as any)?.ast?.precgTopLevelProgramSpan !== undefined
        ? (fileAST as any).ast.precgTopLevelProgramSpan
        : (fileAST as any)?.precgTopLevelProgramSpan;
      if (_precgSpan !== undefined) {
        const cgTop: any = topPrograms[0] ?? null;
        const same = cgTop === null
          ? _precgSpan === null
          : _precgSpan !== null && cgTop.span != null &&
            (cgTop.span.start ?? null) === _precgSpan.start && (cgTop.span.end ?? null) === _precgSpan.end;
        if (!same) {
          const offender: any = cgTop ?? null;
          const span = offender?.span ?? { file: filePath, start: 0, end: 0, line: 0, col: 0 };
          errors.push(new CGError(
            "E-PROGRAM-CONFIG-UNREAD",
            "E-PROGRAM-CONFIG-UNREAD: " + (offender
              ? "this file's top-level <program> only exists after component expansion (it comes " +
                "from a component such as `const X = <div><program …>…</program></div>` used as " +
                "`<X/>`), so its auth=, session and middleware attributes were never read — its " +
                "routes would run without them. "
              : "the top-level <program> this file was configured from is gone after component " +
                "expansion, so its auth=, session and middleware settings cannot be applied. ") +
            "Write the application's <program> directly in the file (it may be wrapped in " +
            "markup), not inside a component. (§4.12, §40.8)",
            { file: filePath, start: span.start ?? 0, end: span.end ?? 0, line: span.line ?? 0, col: span.col ?? 0 },
            "error",
          ));
        }
      }
    }

    extractWorkerPrograms(nodes);

    if (workerDefs.size > 0) {
      const bundles = new Map<string, string>();
      for (const [name, def] of workerDefs) {
        const workerJs = codegenStage("emit-worker", () =>
          generateWorkerJs(name, def.children, def.whenMessage, errors, filePath)
        );
        bundles.set(name, workerJs);
        // s457 3a — the worker's `when message` listener is compiler-written
        // around user text too: a free `event` in it is E-EVENT-UNBOUND.
        for (const e of eventUnboundErrors(workerJs, filePath, null, "when message")) {
          const wmSpan = (def.whenMessage as { span?: unknown } | null | undefined)?.span;
          if (wmSpan && typeof wmSpan === "object") e.span = wmSpan as typeof e.span;
          errors.push(e);
        }
      }
      workerBundlesPerFile.set(filePath, bundles);
    }

    // §4.12.6: DB scope annotation — tag children of <program db="..."> with _dbScope.
    // §44.2: classify the db= URI into a driver kind (sqlite | postgres | mysql).
    // Unsupported prefixes (e.g. mongodb://) emit E-SQL-005 at compile time.
    // §8.1.1 (S451) — which handle each node's `?{}` runs on is its NEAREST database
    // scope (`<program db=>` or `<db src=>`), resolved ONCE from the ancestor chain
    // (`db-ownership.ts resolveDbScopes`, also read by `collectDbScopes` to declare the
    // handles). Every node under a scope is tagged `_dbVar = <that scope's handle>`;
    // `emitLogicNode` lowers a `?{}` onto `opts.dbVar ?? node._dbVar`.
    const _dbResolution = resolveDbScopes(nodes, typeof filePath === "string" && filePath ? filePath : null);
    function annotateDbScopes(parentChildren: any[]): void {
      for (const node of parentChildren) {
        if (!node || typeof node !== "object") continue;
        if (node.kind === "markup" && node.tag === "program") {
          const attrs: any[] = node.attributes ?? node.attrs ?? [];
          const dbAttr = attrs.find((a: any) => a.name === "db");
          const nameAttr = attrs.find((a: any) => a.name === "name");
          if (dbAttr && !nameAttr) {
            // Scoped DB context — the handle comes from the §8.1.1 resolution.
            const dbVal = dbAttr.value?.value ?? dbAttr.value?.name ?? "";
            const scopedDbVar = _dbResolution.scopeOf.get(node)?.ident ?? "_scrml_sql";
            // §44.2 driver resolution — emit E-SQL-005 on unsupported prefix.
            // On error we still annotate the scope (with driver=sqlite default)
            // so downstream codegen does not crash; the user sees the diagnostic.
            const driverResult = resolveDbDriver(dbVal);
            let driver: "sqlite" | "postgres" | "mysql" = "sqlite";
            if (driverResult.ok) {
              driver = driverResult.info.driver;
            } else {
              const span = (dbAttr.span ?? (node as any).span ?? { file: filePath, start: 0, end: 0, line: 0, col: 0 });
              errors.push(new CGError(
                driverResult.error.code,
                driverResult.error.message,
                { file: filePath, start: span.start ?? 0, end: span.end ?? 0, line: span.line ?? 0, col: span.col ?? 0 },
              ));
            }
            (node as any)._dbScope = { dbVar: scopedDbVar, connectionString: dbVal, driver };
          }
        }
        if (node.kind === "markup" && node.children?.length > 0) {
          annotateDbScopes(node.children);
        }
      }
    }
    annotateDbScopes(nodes);
    {
      // Tag every node under a database scope with its nearest scope's handle — the
      // whole subtree (statement bodies, nested blocks, expression trees), not one
      // level of it, so no lowering path falls through to the file default.
      // The walk STOPS at a process-lifetime type object (`isSharedTypeObject` — e.g. the
      // built-in `string` type an endpoint arm's `payloadBindingTypes` holds): it is shared
      // by every compile, so tagging it would leak this file's handle into later compiles
      // (g-impl1-dbvar-tag-mutates-shared-type-s479). A type is never a lowering site.
      const seen = new WeakSet<object>();
      const tag = (value: unknown): void => {
        if (value === null || typeof value !== "object" || seen.has(value as object)) return;
        if (isSharedTypeObject(value)) return;
        seen.add(value as object);
        if (Array.isArray(value)) { for (const v of value) tag(v); return; }
        const h = _dbResolution.scopeOf.get(value as object);
        if (h) (value as any)._dbVar = h.ident;
        for (const key of Object.keys(value as object)) {
          if (key === "span" || key.startsWith("_")) continue;
          tag((value as any)[key]);
        }
      };
      tag(nodes);
    }

    // §14.8.11 — E-DBAUTH-SQLITE gate. A `db-authoritative` table relocates the
    // tenant-isolation floor to Postgres RLS (roles/FORCE-RLS/GUC) — primitives
    // SQLite does not have. Fail CLOSED: a security feature that silently
    // degrades to §14.8.10 egress-redaction is the exact "looks enforced and
    // isn't" trap. If any table opts in and the resolved driver is not postgres,
    // hard-fail at compile.
    {
      // Any db-authoritative table declared in a `<schema>` block?
      let anyDbAuthoritative = false;
      let firstDbAuthTable: string | null = null;
      const findSchemas = (children: any[]): void => {
        if (!Array.isArray(children)) return;
        for (const node of children) {
          if (!node || typeof node !== "object") continue;
          if (node.kind === "state" && node.stateType === "schema") {
            let body = "";
            for (const c of node.children ?? []) {
              if (c && c.kind === "text" && typeof c.value === "string") body += c.value;
            }
            if (body.trim().length > 0) {
              let parsed: {
                tables?: Array<{ name?: string; dbAuthoritative?: boolean }>;
                fns?: Array<{ name?: string }>;
              } = {};
              try { parsed = parseSchemaBlock(body); } catch { parsed = {}; }
              for (const t of parsed.tables ?? []) {
                if (t && t.dbAuthoritative) {
                  anyDbAuthoritative = true;
                  if (firstDbAuthTable == null && typeof t.name === "string") firstDbAuthTable = t.name;
                }
              }
              // §14.8.11.2 S4 — a SECURITY-DEFINER `fn` is Postgres-only too (it emits
              // CREATE FUNCTION … SECURITY DEFINER, roles, GRANT/REVOKE). Treat its
              // presence as db-authoritative for the fail-closed non-Postgres gate.
              if ((parsed.fns ?? []).length > 0) {
                anyDbAuthoritative = true;
                if (firstDbAuthTable == null) {
                  const f0 = (parsed.fns ?? [])[0];
                  firstDbAuthTable =
                    f0 && typeof f0.name === "string" ? `fn ${f0.name}` : "a security-definer fn";
                }
              }
            }
          }
          if (Array.isArray(node.children) && node.children.length > 0) findSchemas(node.children);
        }
      };
      findSchemas(nodes);

      if (anyDbAuthoritative) {
        // Resolve the app driver: `<program db=>` (annotated `_dbScope.driver`)
        // or a `<db src=>` block. First resolvable driver wins.
        let resolvedDriver: "sqlite" | "postgres" | "mysql" | null = null;
        const findDriver = (children: any[]): void => {
          if (!Array.isArray(children) || resolvedDriver !== null) return;
          for (const node of children) {
            if (!node || typeof node !== "object") continue;
            if (node.kind === "markup" && node.tag === "program" && (node as any)._dbScope) {
              resolvedDriver = (node as any)._dbScope.driver ?? null;
              if (resolvedDriver !== null) return;
            }
            if (node.kind === "state" && node.stateType === "db") {
              const attrs: any[] = node.attrs ?? node.attributes ?? [];
              const srcAttr = attrs.find((a: any) => a && a.name === "src");
              const srcVal: string =
                srcAttr?.value?.kind === "string-literal"
                  ? srcAttr.value.value
                  : srcAttr?.value?.value ?? srcAttr?.value?.name ?? "";
              if (typeof srcVal === "string" && srcVal.length > 0) {
                const r = resolveDbDriver(srcVal);
                if (r.ok) { resolvedDriver = r.info.driver; return; }
              }
            }
            if (Array.isArray(node.children) && node.children.length > 0) findDriver(node.children);
          }
        };
        findDriver(nodes);

        if (resolvedDriver !== "postgres") {
          const _tbl = firstDbAuthTable ?? "a table";
          const _seen = resolvedDriver ?? "no db= target";
          errors.push(new CGError(
            "E-DBAUTH-SQLITE",
            `E-DBAUTH-SQLITE: table \`${_tbl}\` is marked \`db-authoritative\` but the resolved ` +
            `database driver is \`${_seen}\`, not Postgres. DB-authoritative enforcement (Postgres ` +
            `row-level security, bounded roles, per-request principal) has no SQLite equivalent, so ` +
            `it fails closed rather than silently degrade to egress-redaction. Target Postgres ` +
            `(e.g. \`<program db="postgres://...">\`), or drop the \`db-authoritative\` marker to ` +
            `keep the §14.8.10 egress-redaction floor. See SPEC §14.8.11.`,
            { file: filePath, start: 0, end: 0, line: 1, col: 1 },
          ));
        }
      }
    }
  }

  // §64 A2 — a build containing a `kind="tool"` entry re-shapes how the tool's
  // imported LIBRARY deps emit: a tool is a plain runnable module whose `.scrml`
  // imports must resolve to REAL `.js` library modules (`<base>.js`), not browser
  // client/server artifacts. In a tool-bearing build, a §21.5 library-shaped file
  // is routed to the library emit even when the build-wide `mode` is `browser`.
  //
  // W5b (S239) — the additive `<base>.js` emit + the in-process `?{}` reroute
  // must fire ONLY for the files a tool ACTUALLY (transitively) imports, NOT for
  // every library-shaped file merely because SOME tool exists in the build. The
  // pre-consolidation gate keyed on "any tool present", so a browser-consumed
  // `?{}` library that no tool imports was rerouted through the in-process emit
  // and FAILED THE BUILD (E-CG-006 / E-SQL-009) whenever an unrelated tool was in
  // the same build. `toolDepFiles` = the transitive closure of every tool's
  // `.scrml` imports (a dep that imports another lib pulls it in too — the tool's
  // `import` chain resolves the whole closure at runtime). Empty in a tool-free
  // build, so pure browser-app output stays byte-identical.
  const toolDepFiles = new Set<string>();
  {
    const byPath = new Map<string, any>();
    for (const f of files) {
      const p = (f as any)?.filePath as string | undefined;
      if (p) byPath.set(p, f);
    }
    const visitDeps = (fa: any): void => {
      const fp = fa?.filePath as string | undefined;
      const baseDir = fp ? dirname(fp) : "";
      const followEdge = (src: unknown): void => {
        if (typeof src !== "string" || !src.endsWith(".scrml")) return;
        const abs = resolve(baseDir, src);
        if (toolDepFiles.has(abs)) return; // recorded → dedup + cycle-safe
        const dep = byPath.get(abs);
        if (!dep) return; // not compiled here (MOD E-IMPORT-005 owns it)
        toolDepFiles.add(abs);
        visitDeps(dep); // transitive
      };
      // import-decl edges (`import { x } from "./dep.scrml"`).
      const imports = (fa?.ast?.imports ?? fa?.imports ?? []) as any[];
      if (Array.isArray(imports)) {
        for (const imp of imports) {
          if (imp && imp.kind === "import-decl") followEdge(imp.source);
        }
      }
      // re-export edges (`export { x } from "./dep.scrml"` / `export * from
      // "./dep.scrml"`) — carried on export-decl nodes as `reExportSource`, NOT in
      // the `imports` array. The tool/in-process emit rewrites these to `./dep.js`
      // (emit-tool re-export path), so the re-exported lib's `<base>.js` MUST also
      // be emitted or the tool's `export … from "./dep.js"` fails at runtime
      // (Cannot find module). Without following this edge a re-export FACADE dep
      // strands its target — a regression vs the old "emit for every library-shaped
      // file" gate.
      const nodes = (getNodes(fa as never) as any[]) ?? [];
      if (Array.isArray(nodes)) {
        for (const nd of nodes) {
          if (nd && nd.kind === "export-decl" && typeof nd.reExportSource === "string") {
            followEdge(nd.reExportSource);
          }
        }
      }
    };
    for (const f of files) if (isToolProgram(f)) visitDeps(f);
  }

  // §20.5 (#282) — session establishment (`session.set` / `session.destroy`) is a
  // PROGRAM property, not a per-unit one. The durable path-keyed session store must
  // be emitted for EVERY server unit in a program whenever ANY unit writes the
  // session, so a cookie minted by the login unit resolves in the read-only units'
  // read middleware (SPEC §20.5: the READ middleware and the WRITE path SHALL
  // consult the SAME durable store). Computing it per-unit made the writer emit the
  // durable store while readers emitted a fresh in-memory Map on a differently-named
  // global — the session was never visible to readers. Pre-scan ALL compilation
  // units once here and stash the program-wide verdict on each fileAST; emit-server
  // reads `_programAnySessionWrite` (falling back to its own per-unit scan only for
  // direct single-file callers that never set it). A truly session-less program
  // (no unit writes) keeps false → the read-only middleware's in-memory Map, so no
  // unrequested on-disk store / startup I/O is introduced.
  const _programAnySessionWrite = files.some((f) => astUsesSessionWrite(f));
  for (const f of files) (f as any)._programAnySessionWrite = _programAnySessionWrite;

  // §20.5 / §20.5.1 (S433) — TWO MORE SESSION FACTS THAT ARE PROGRAM-SCOPED AND WERE
  // BEING READ PER-UNIT, the same defect shape as #282 immediately above.
  //
  // `sessionExpiry` (the session cookie Max-Age + durable-store TTL) and
  // `session-secure` (which decides the cookie NAME: `__Host-scrml_sid` vs plain
  // `scrml_sid`) are declared ONCE, on the `<program>` opener. But emit-server read
  // both from PER-UNIT sources — `authMiddlewareEntry` (this unit's route-inference
  // output) and a node walk over THIS file's own nodes — so a unit that declares
  // neither fell to the DEFAULT no matter what the program said. Measured on a
  // two-unit program (`<program auth="required" sessionExpiry="7d"
  // session-secure="false">` + a separate `pages/login.scrml` that mints):
  //   - Max-Age: `604800` on the program unit, `3600` on the MINTING unit
  //     (g-program-sessionexpiry-inert-on-separate-login-unit; operator ruling
  //     S385 B5 = "(a) PROPAGATE the program setting to the minting unit");
  //   - cookie name: `scrml_sid` on the program unit, `__Host-scrml_sid` on the
  //     minting unit — the writer set one name and the reader matched the other.
  // Pre-scan ALL units once here, exactly as #282 does, and stash the program-wide
  // answer on each fileAST; emit-server consults it as the LAST fallback, so a unit
  // that already resolves the value is byte-identical.
  //
  // Read from the RAW `<program>` attributes rather than `authConfig`, because
  // `authConfig` is built ONLY when `auth=` is present (compute-program-config.ts)
  // and a session-only program has none. Note the two attributes are spelled
  // INCONSISTENTLY on purpose-by-accident — `sessionExpiry` is camelCase,
  // `session-secure` is kebab — and `compute-program-config.ts` reads them exactly
  // that way; this scan mirrors it rather than "fixing" the surface.
  //
  // ⛔ SCOPED TO A SINGLE-PROGRAM COMPILE SET (S436) — AND THE COMMENT THIS REPLACES
  // WAS WRONG IN THE SECURITY DIRECTION. The `session-secure` fallback in emit-server
  // used to be annotated "strictly ADDITIVE: it is reached only where the answer today
  // is 'nothing declared → default secure'". That sentence names exactly the case it
  // breaks: the ONLY reachable effect of a `session-secure` fallback is to turn a
  // secure default INTO a weaker one. `session-secure="false"` is the sole value that
  // changes anything, so "additive" here means "additively downgrades".
  //
  // Concretely, MEASURED on `c46ebbf8` in BOTH input orders, zero hard errors and an
  // identical diagnostic set in every run — so nothing told the adopter:
  //   program B (`<program auth="optional" csrf="off">`, declares NEITHER attribute)
  //     compiled ALONE          → `__Host-scrml_sid`, Max-Age 3600   (correct)
  //     compiled beside program A (`session-secure="false" sessionExpiry="7d"`)
  //                             → `scrml_sid`,        Max-Age 604800 (A's settings)
  // `__Host-` is BROWSER-ENFORCED hardening (no Domain attribute, Path must be `/`,
  // always Secure), so an unrelated program in the same compile set silently stripped
  // B's cookie hardening. This loop walked the WHOLE `files` array with no
  // program-membership test, so "program-wide" was in fact BUILD-wide.
  //
  // There is no reliable unit → owning-`<program>` relation to key this on. The
  // compiler says so itself at the shell-composition post-pass below: per SPEC §40.8
  // the entry file is "the file resolved by the build root" — a BUILD fact — this
  // pipeline infers it from file CONTENT and takes the first match, and the
  // CROSS-FILE case of `E-PROGRAM-002` is reserved-not-implemented, so a second
  // program-bearing FILE in a compile unit is silently tolerated. (The same-file
  // case fires since S443, counting markup-wrapped programs since S445 — see the
  // `forEachProgramWithRole` block above.) Inventing a membership notion here (by directory, by
  // import graph) would be guessing at the language.
  //
  // So FAIL CLOSED ON THE COUNT, which needs no membership notion to be sound:
  //   - 0 or 1 `<program>` declaration → inherit exactly as before. This IS the
  //     #282 / S433 case the pre-scan exists for (ONE program spread over several
  //     emitted units, where the minting unit carries no declaration of its own and
  //     MUST pick up the program's, or the writer sets one cookie name while the
  //     reader's compile-time-specialized regex matches another). Byte-identical.
  //   - 2 or more                      → NO cross-unit inheritance at all. A unit
  //     that does not itself declare the attribute falls to the LANGUAGE DEFAULT
  //     (secure / `__Host-`, 1h expiry), exactly as if compiled alone. A unit that
  //     DOES declare it still resolves its own, via emit-server's per-unit raw read.
  //
  // ⚑ THE PRICE, STATED HONESTLY (S436 fix-round, F1). This is a TRADE, not a
  // hardening, and an earlier draft of this comment got that wrong — it claimed a
  // genuine multi-unit program caught by the 2+ branch "gets the HARDENED default".
  // It does not get a USABLE default: it gets a hardened cookie ITS OWN PROGRAM
  // CANNOT READ. MEASURED, both input orders, zero diagnostics:
  //   index.scrml        (program A, `session-secure="false" sessionExpiry="7d"`)
  //                                                → `scrml_sid`        / 604800
  //   pages/minter.scrml (A's OWN member, declares nothing, MINTS)
  //                                                → `__Host-scrml_sid` / 3600
  //   other/zzz.scrml    (unrelated program B)     → `__Host-scrml_sid` / 3600  ✓
  // The emitted readers are compile-time specialized to ONE name
  // (`/(?:^|;\s*)scrml_sid=/` vs `/(?:^|;\s*)__Host-scrml_sid=/`) and are disjoint,
  // so a login at one of A's routes leaves A's other route logged out. That is the
  // #282 writer/reader split reached through a new door: the shape WORKED before
  // this guard and breaks after it. Corpus population 0 of 1137 and 0 in the adopter
  // clone — but a functional regression at population zero is still a regression.
  //
  // ⛔ …AND THAT COST IS NOW REFUSED, NOT PAID — `E-MW-008` below (S436 round 3,
  // operator ruling: option A of `docs/changes/s436-program-session-config-scope/
  // fork-f1.md`). The three options were (A) refuse the configuration, (B) warn at
  // each unit whose answer the suppression changed, (C) revert to build-wide. A was
  // chosen: it is the only one that CLOSES the split rather than narrating it, and
  // it extends a settled rule rather than setting one — SPEC §40 (`:23763`) already
  // makes "two applications in one compiled server" an Error via `E-MW-007`, with
  // the same remedy, and explicitly frames `E-MW-007` as the emitted-server
  // consequence of the reserved (cross-file) `E-PROGRAM-002` shape. Contested session config is
  // the same class of application-scope conflict.
  //
  // ⚑ THE INVARIANT THIS BUYS, and it is why the suppression below is now
  // belt-and-braces rather than the mechanism: after `E-MW-008`, the 2+ branch is
  // only ever REACHED in a compile set where NO `<program>` declares either
  // attribute — and in such a set `_readProgramAttr` would answer `undefined`
  // anyway. So suppression can no longer change any unit's answer, and the F1 split
  // is unreachable by construction rather than merely unpopulated. The suppression
  // stays because errors do not necessarily halt emission on every caller path.
  //
  // ── the scan itself ──────────────────────────────────────────────────────────
  // ONE recursive collection of `<program>` NODES, shared by the count and the read.
  //
  // NODES, not FILES (S436 fix-round, F2). Counting program-bearing FILES let one
  // file holding TWO top-level `<program>` nodes count as ONE, so the 2+ branch never
  // fired and the original cross-program leak survived the guard untouched. MEASURED
  // on the file-counting version: `ddd.scrml` (two top-level programs, the first
  // declaring `session-secure="false"`) plus a plain minting `pages/other.scrml` →
  // `other` emitted `scrml_sid`/604800, identical to the unfixed compiler, while the
  // same page compiled alone emitted `__Host-`/3600. Note the irony recorded above:
  // `E-PROGRAM-002` being reserved-not-implemented was exactly WHY a second top-level
  // `<program>` could sit in one file, so the file-granular count was blind to the very
  // shape its own rationale cited. (Since S443 that same-file shape IS `E-PROGRAM-002`,
  // and since S445 it counts a markup-wrapped program too and the build is refused
  // before any write; nested `<program>`s are still counted here.)
  //
  // RECURSIVE (S436 fix-round, F3). A top-level-only scan cannot see a `<program>`
  // nested inside other markup, but `_readRawProgramAttr` in emit-server — the reader
  // that actually decides each unit's answer — DOES recurse. That divergence is not
  // only a stale comment: it is a live PRE-EXISTING #282-class split, measured on
  // `origin/main` and unchanged by the file-counting guard. A single-program compile
  // set whose `<program session-secure="false">` sits inside a `<div>`, plus a member
  // page, emitted `scrml_sid` on the program unit and `__Host-scrml_sid` on the
  // member — writer and reader disagreeing inside ONE program, which is precisely
  // what the pre-scan exists to prevent. Recursing here closes that.
  // Sites, not bare nodes: `E-MW-008` mirrors `E-MW-007` in NAMING every competing
  // source, so the owning file travels with each declaration.
  //
  // A file EMITTED AS A TOOL contributes no site at all (S438,
  // `g-mw008-counts-headless-tool-programs`). The count exists to find programs that
  // can own cookie-session units, and a tool cannot: it emits no page (E-TOOL-003),
  // `session.*` is E-SESSION-CONTEXT there, and a `serve=` tool refuses cookie auth
  // (E-TOOL-SERVE-AUTH-UNSUPPORTED). Counting it made one web app plus a
  // `tools/seed.scrml` read as two applications: the member units lost the program's
  // declarations (the F1 split) and the build was refused with a false E-MW-008.
  //
  // ⚑ PER FILE, BY THE EMIT DISPATCH'S OWN PREDICATE — not per `<program>` node. The
  // first cut skipped nodes whose `kind` was "tool", but the emitter decides
  // tool-vs-web per FILE (`isToolProgram`, the dispatch below: the file's first
  // top-level `<program>`). So a tool file carrying a second top-level `<program
  // session-secure="false" sessionExpiry="7d">` — emitted nowhere, since the whole
  // file goes to the tool path — became the build's ONE program, and its
  // declaration was stamped onto every web unit: a previously REFUSED set compiled
  // clean with `scrml_sid`/604800 (S438 review F1). Asking the dispatch closes that,
  // and keeps a web file with a misplaced `kind="tool"` node (E-TOOL-002 anyway)
  // counted exactly as `readRawUnitSessionAttr` reads it.
  const _collectProgramSites = (f: any): Array<{ node: any; filePath: string }> => {
    const acc: Array<{ node: any; filePath: string }> = [];
    if (isToolProgram(f)) return acc;
    const filePath = (f?.filePath as string) ?? "";
    const visit = (ns: any[]): void => {
      if (!Array.isArray(ns)) return;
      for (const n of ns) {
        if (!n || n.kind !== "markup") continue;
        if (n.tag === "program") acc.push({ node: n, filePath });
        if (Array.isArray(n.children)) visit(n.children);
      }
    };
    visit((getNodes(f as never) as any[]) ?? []);
    return acc;
  };
  const _programSites = files.flatMap(_collectProgramSites);
  const _programDecls = _programSites.map((s) => s.node);
  const _multiProgramCompileSet = _programDecls.length >= 2;

  // ── E-MW-008 (S436 round 3, option A) ────────────────────────────────────────
  // A compile set holding 2+ `<program>` declarations is refused WHEN, for either
  // session attribute, some `<program>` declares it AND some compilation unit cannot
  // resolve it for itself — i.e. exactly when the compiler would otherwise have to
  // GUESS that unit's owner. Scoped EXACTLY there, and deliberately NOT to the
  // general second-`<program>` shape: that is `E-PROGRAM-002` — its SAME-FILE case
  // fires since S443 (S445: whatever markup wraps either program), its CROSS-FILE case
  // is still reserved, and implementing that would reject a MEASURED 75 of 1137 corpus
  // compile sets — a separate and much larger arc.
  //
  // ⛔ THE DRIVER NO LONGER COMPUTES THIS PREDICATE (S436 round 4). It ASKS.
  //
  // Rounds 1-3 each re-derived "can this unit resolve the attribute for itself?"
  // here, a little better each time — count program-bearing files, then count
  // `<program>` nodes recursively, then add a resolves-for-itself limb — and each
  // one was wrong somewhere new, because each was a MIRROR of a dispatch
  // `emit-server` already performs. #1066's review named the general lesson:
  // *mirroring a predicate is not mirroring a dispatch, and getting it wrong
  // INVERTS the defect.* Round 3's mirror was measured wrong in two ways:
  //   F-A — it ranged `files.some(f => !resolvesForItself(f))` over EVERY file, but
  //         only a `<program>`-bearing file can carry the remedy the message
  //         advertises. So adding any plain `<page>`, library or `<component>` to a
  //         set of otherwise-correctly-declaring programs re-triggered the error and
  //         made the advertised escape unreachable — 17 of 1137 corpus sets.
  //   F-B — it did not know that route-inference registers `sessionExpiry` and
  //         `sessionSecure` defaults for every `auth="required"` program, so such a
  //         unit answers from `authMiddlewareEntry` and NEVER reaches the stash. The
  //         mirror called it unattributable and refused builds that could not bleed.
  //
  // The order now lives once, in `./session-config-resolve.ts`, and `emit-server`
  // RECORDS a unit whose real resolution actually falls through to the stash while
  // session infrastructure is being emitted. That last clause is the half no driver
  // mirror could compute — `_needsSessionInfra` depends on route-inference output,
  // server-load gates, `@currentUser` queries, session builtins and channel auth,
  // all derived deep inside `emit-server` — and it is what makes "a second program
  // that emits no session infrastructure" correctly not a conflict.
  //
  // The sink is drained AFTER the emission loop; see the `E-MW-008` block there.
  // Nothing in this pre-scan decides the diagnostic any more.
  resetUnattributableSessionUnits();
  const _readProgramAttr = (name: string): string | undefined => {
    if (_multiProgramCompileSet) return undefined;
    for (const prog of _programDecls) {
      const a = ((prog.attrs ?? []) as any[]).find((x: any) => x && x.name === name);
      if (a && a.value && a.value.kind === "string-literal") return a.value.value;
    }
    return undefined;
  };
  // ⚑ WHAT "CANNOT DRIFT" DOES AND DOES NOT MEAN HERE (S436 fix-round, F3). The count
  // and the read above share ONE node list, so those two cannot disagree. They are
  // NOT identical to emit-server's `_readRawProgramAttr`, and claiming they were was
  // wrong. Two deliberate differences remain, both stated rather than asserted away:
  //   1. `_readRawProgramAttr` also accepts a `<page>`-level attribute as a lower
  //      priority fallback. This scan counts and reads `<program>` ONLY. Counting
  //      `<page>` would be actively harmful: every ordinary multi-page app has many
  //      `<page>` units, so the 2+ branch would fire on essentially every composed
  //      app and suppress the inheritance #282 needs. And a `<page>` attribute is a
  //      per-page declaration by construction — it is not a program-wide fact and has
  //      no business propagating to a sibling unit.
  //   2. `_readRawProgramAttr` takes the LAST matching `<program>` in its file; this
  //      takes the FIRST in the set. That divergence is UNREACHABLE: the read is
  //      gated on `!_multiProgramCompileSet`, i.e. on there being at most ONE
  //      `<program>` node in the whole compile set, and with one node first and last
  //      are the same node. The orders can only differ in exactly the case where this
  //      function has already returned `undefined`.
  const _programSessionExpiry = _readProgramAttr("sessionExpiry") ?? null;
  const _programSessionSecure = _readProgramAttr("session-secure");
  for (const f of files) {
    (f as any)._programSessionExpiry = _programSessionExpiry;
    (f as any)._programSessionSecure = _programSessionSecure;
  }

  // §38 transition keyframes — the APP-WIDE union + the shell entry that carries it.
  //
  // A §20.8.2 soft navigation swaps the target route's markup into the SHELL's
  // live document and never loads the target page's stylesheet, so a page-scoped
  // `@keyframes scrml-fade-in` is unreachable for every soft-navigated route —
  // and soft nav is the DEFAULT (`_scrml_link_click_handler` intercepts every
  // same-origin `<a href>`). Emitting the union into the entry stylesheet, which
  // every composed per-page document already links, restores the pre-retirement
  // "always present in the live document" guarantee with no runtime change.
  //
  // Entry = the first file with a top-level `<program>` (§40.8: exactly one per
  // application) — the same rule the shell-composition post-pass below applies.
  // No `<program>` in the compile unit → no shell → no outlet → no soft nav, so
  // every file keeps its own scope and the union is never emitted anywhere.
  const _transitionUnion = new Set<string>();
  let _transitionUnionOwner: string | null = null;
  {
    for (const f of files) {
      const fp = (f as any)?.filePath as string | undefined;
      if (!fp) continue;
      const a = fileAnalyses.get(fp);
      for (const t of collectUsedTransitions(a ? (a as any).nodes : [])) _transitionUnion.add(t);
      if (
        _transitionUnionOwner === null &&
        ((f as any)?.ast?.hasProgramRoot === true || (f as any)?.hasProgramRoot === true)
      ) {
        _transitionUnionOwner = fp;
      }
    }
  }

  // §14.8.10 (S455) — the compilation's ONE tenant set reaches every file's floor
  // (web-app, headless and tool emit alike) on the file AST, the same carrier as
  // `_asyncImportedLocals` (the emitters have no `files` handle). A file whose reads
  // touch a table tenant-scoped ANYWHERE in the compilation is filtered at the source
  // exactly as if it declared the table — the per-file set served every tenant's rows
  // through a second `<program>` sharing the database (executed, S455).
  const compilationTenant: CompilationTenantSet =
    compilationTenantInput ?? compilationTenantSet(files, buildProtectContext(protectAnalysis));
  for (const fileAST of files) {
    if (fileAST && typeof fileAST === "object") (fileAST as any)[COMPILATION_TENANT_KEY] = compilationTenant;
  }
  // §39.2.1 / §61.7 (S479 ruling; #1981 review HIGH-1) — the endpoint CORS facts of
  // the whole APP, not of one file: the host mounts ONE request onion (from the file
  // that declares it) in front of every file's routes, so a program-level `cors=`
  // must leave alone an `<endpoint>` declared in any file, and an endpoint path's
  // preflight answers for every file's endpoints at that path. Web-app files only:
  // a §64 `kind="tool"` program serves its own endpoints from its own harness.
  {
    const webFiles = (files ?? []).filter((f) => f && typeof f === "object" && !isToolProgram(f));
    const appEpCors = appEndpointCors(webFiles, appEntryFilePaths);
    // Written on every file (null when the app mounts no endpoint, and on a tool
    // program), so a file AST reused by a later compilation never carries an
    // earlier app's table.
    for (const f of files ?? []) {
      if (f && typeof f === "object") (f as any)[APP_ENDPOINT_CORS_KEY] = isToolProgram(f) ? null : appEpCors;
    }
  }
  // S470 s470-host-fetch-followups (R3) — a binding of the host global object (`const w = window`)
  // is that object for every reader of the host `fetch` spellings (host-promise-names.ts): marked on
  // every file before any file's async facts are computed (an importer asks an imported file's set).
  for (const fileAST of files) {
    if (fileAST && typeof fileAST === "object") markHostGlobalAliases(fileAST);
  }
  // §14.8.10 item (1) (S457, g-sql-checker-and-lowering-read-different-text-s457) — every
  // `?{}` lowering holds the SQL its driver call sends to the program-body statement allow-list,
  // over the SAME tenant set and database scope the TENANT-SCHEMA stage used.
  setProgramBodySqlPolicy({
    hasDatabase: compilationHasDatabaseInput ?? compilationHasDatabase(files),
    tenantTables: compilationTenant.tables ?? [],
    dialect: compilationTenant.dialect ?? "unknown",
  });

  // S466 r7 — one async name set per file for the whole run (fileAsyncFnNamesOf).
  const _fileAsyncMemo = newFileAsyncMemo(safeRouteMap as never);

  // s466 fix round 5 (§7.3.2) — the EXPORTED functions of each imported library
  // that server code in this compilation reaches (server-reached-exports.ts).
  // emit-server reads it so the closed-set check on parameter defaults is scoped
  // to functions server code runs, not to everything the library's server bundle
  // carries. Computed once for the compilation; stashed per file below. A file's
  // async functions (the one per-file set, S466 r7) are server operations: seeds.
  const serverReachedExports = computeServerReachedExports(
    files,
    (fp, fnNode) => {
      const start = (fnNode?.span as { start?: unknown } | undefined)?.start;
      if (typeof start !== "number") return false;
      const route = safeRouteMap.functions.get(`${fp}::${start}`) as { boundary?: string } | undefined;
      return !!route && route.boundary !== "client";
    },
    (fa) => fileAsyncFnNamesOf(fa, files, _fileAsyncMemo, exportRegistryInput, importGraphInput),
    (source, importer) => resolveModulePath(source, importer) ?? null,
  );

  // Process each file
  // D6 — the reset below is EXCEPTION-SAFE by construction. A throw anywhere
  // in emit would otherwise leave the last file's token installed in this
  // module singleton for the rest of the process, which is precisely the
  // contamination the reset exists to prevent (emitters driven directly by a
  // unit test later in the same `bun test` process would inherit it), and the
  // exceptional path is the one most likely to hit it.
  try {
    for (const fileAST of files) {
      const filePath = (fileAST as any).filePath as string;
      // §8.1.1 (S451 review) — this file's fallback database handle: `_scrml_sql` with
      // one database, UNRESOLVED (a compile error) with two or more — a lowering that
      // was told no handle never lands on the file's first database.
      setFileSqlFallback(resolveDbScopes(getNodes(fileAST as never), filePath || null).handles.length);
      setProgramBodySqlFile(filePath || null);
      // §20.6 — register this file's source for log() file:line resolution.
      registerFileSource(filePath, ((fileAST as any)?._sourceText ?? "") as string);
      // §20.6 (shadowing) — a file-level `function log` shadows the builtin
      // across this whole file; the log() lowering then yields + lints.
      setLogShadowedInFile(fileDeclaresLog(fileAST));
      // ss16 C3 — a file-level `function render` shadows the render() builtin.
      setRenderShadowedInFile(fileDeclaresRender(fileAST));
      // §20.7 — a file-level `function print` / `println` shadows that builtin.
      setPrintShadowedNames(filePrintBuiltinsShadowed(fileAST));
      // S466 r7 (§13.2) — THIS file's scheduler-name bindings (isGlobalSchedulerCallee).
      setFileSchedulerBindings(schedulerNamesNotProvablyGlobal(fileAST));
      // chunk-namespacing — install THIS unit's id/cell namespace. Every emitted
      // token that is unit-local at compile time but process-global at run time
      // (each/match ids, the each-fence comment, the renderer-registry key, the
      // reactive-cell store key) reads it. ONE install per file, consumed by BOTH
      // the HTML and the JS emitters, so the SSR and client sides cannot disagree
      // about which fence or which cell slot they mean.
      setChunkNamespaceState(buildChunkNamespaceState(fileAST, chunkNamespaceRoot));
      // g-markup-session-read-undeclared — default OFF; re-set after auth-MW
      // resolution below (needs `authMW`, resolved later in this iteration).
      setSessionProjectionActive(false);
      // §20.5 (B2.5, S266) — per-file `session` file-scope-shadow flag (see the
      // worker-loop note above). A file-scope `let session` / `<session>` cell shadows
      // the reserved server establishment builtin file-wide.
      setSessionShadowedInFile(fileDeclaresFileScopeBinding(fileAST, "session") || collectReactiveVarNames(fileAST).has("session"));
      // §6.6.9 / §20.5 (S449) — a FILE-SCOPE user `<session>` cell owns `@session` (not a component-local one); otherwise a
      // server `@session` lowering is refused (server-session-guard.ts backstop).
      setServerSessionUserCell(fileScopeDeclaresSessionCell(fileNodesOf(fileAST)));
      // §52 (S233) — default the `@currentUser` ambient OFF; re-set per-file below.
      setCurrentUserAmbientActive(false);
      // s430-emit-state-leak — install THIS file's emit-logic state (§6.8
      // structural-decl set + implicit-init tracker) before ANY of its emission.
      // Function bodies, server/library/test emission all run emitLogicNode; the
      // install used to happen only at the top-level reactive-wiring step, so
      // every earlier reader saw the previous file's (or previous compile's) set.
      beginEmitLogicFile(fileAST, collectStructuralDeclNames(fileAST));
      // S469 r3 — THE per-file variant registries (payload field lists by variant and by enum), for
      // EVERY emitter of this file: browser client / server, library, tool, test, worker. A `fail`
      // keys its payload and an arm binds its binders by them (and by the TS stamps, which are
      // mode-independent). Library and tool mode never installed them, so a `fail` there wrote the
      // bare value while a stamped reader read `data.<field>` → undefined → a denied input logged in.
      {
        const _vr = buildVariantFieldsRegistry(fileAST);
        setVariantFieldsForFile(_vr.fields, _vr.collisions, _vr.imported, _vr.byEnum);
        setShadowedVariantNames(_vr.shadowed, _vr.imported);
        setVariantFieldsForRewriter(_vr.fields, new Set([..._vr.collisions, ..._vr.shadowed, ..._vr.imported]));
      }
      // s430-emit-state-leak — emit-each's local-var counter is reset per each
      // block on the main path, but the lift/markup-value path allocates from it
      // without a reset, so its names depended on the previous file's last value.
      resetEachLocalIdCounter();
      const analysis = fileAnalyses.get(filePath);
      const nodes: object[] = analysis ? (analysis as any).nodes : [];

      // Bug B (structural-compound deep-set mistarget): stamp each
      // `reactive-nested-assign` whose target is a Variant C structural
      // compound parent with its TRUE write destination (the backing LEAF
      // cell key + residual path), so emit-logic writes `a.ref` not the
      // derived composite `a` (SPEC §6.3.2). In-place on the shared AST
      // nodes; no-op when the file has no compound parents.
      stampCompoundDeepSetTargets(fileAST as Record<string, unknown>);

      // Check for unknown types in nodeTypes
      //
      // §7.5 (S365, dpa-036 call 1) — this gate is now REASON-AWARE, and the
      // narrowing is the whole reason `UnknownType` carries a `reason`.
      //
      // Before S365 an `unknown` reaching codegen had exactly one meaning: the
      // type system leaked an internal sentinel, which is a compiler defect, and
      // firing E-CG-001 on it is correct. That is ALSO why inference used to give
      // up by returning `tAsIs()` rather than `tUnknown()` — the honest value was
      // already spoken for by this gate, so the give-up path borrowed the
      // developer's escape hatch instead, and the asIs/unknown collapse followed.
      //
      // `reason.source === "inference-gap"` is the ONE new, deliberate producer:
      // expression inference could not type a declaration's initializer, said so
      // out loud (`W-TYPE-031-UNPROVEN`, warning — see type-system.ts), and the
      // program is required to compile and run exactly as it did before. It is
      // not a defect and must not be reported as one.
      //
      // Every OTHER reason still fires E-CG-001 unchanged. This is strictly a
      // narrowing: no `unknown` that fired before this change stops firing.
      if ((fileAST as any).nodeTypes) {
        for (const [nodeId, type] of (fileAST as any).nodeTypes as Map<string, any>) {
          if (type && type.kind === "unknown" && type.reason?.source !== "inference-gap") {
            errors.push(new CGError(
              "E-CG-001",
              `E-CG-001: Internal: node '${nodeId}' has an unrecognized type. ` +
              `This is likely a compiler bug — please report it with your .scrml file.`,
              { file: filePath, start: 0, end: 0, line: 1, col: 1 },
            ));
          }
        }
      }

      // §6.7.4 EC-1 — E-LIFECYCLE-007: a `when` dep naming only read-only
      // (`const <name>`) cells is a dead effect. Resolved over the post-CE tree
      // by the runtime cell key — see findWhenDepsOnReadOnlyCells.
      for (const { node: whenNode, dep } of findWhenDepsOnReadOnlyCells(fileAST as Record<string, unknown>)) {
        const sp = (whenNode.span as Record<string, unknown> | undefined) ?? {};
        errors.push(new CGError(
          "E-LIFECYCLE-007",
          `E-LIFECYCLE-007: \`when\` dep-list entry \`@${dep}\` is a \`const <${dep}>\` cell, ` +
          `not a mutable \`@variable\`. It is never written — a derived cell re-evaluates from ` +
          `the cells it reads — so it cannot trigger a \`when\` effect (SPEC §6.7.4 EC-1). ` +
          `Fix: list the mutable \`@variables\` \`@${dep}\` is computed from, and read ` +
          `\`@${dep}\` inside the body.`,
          { file: filePath, ...sp },
        ));
      }

      // Resolve auth middleware for this file (from RI output)
      const authMW = safeRouteMap.authMiddleware?.get(filePath) ?? null;
      // g-markup-session-read-undeclared (S228 ruling) — the `@session` window-
      // scoped auth projection (emit-client.ts `var session = ...`) is emitted iff
      // auth middleware is configured for this file. When active AND the file does
      // not declare a user reactive cell named `session` (which would otherwise own
      // the `@session` read), a CLIENT-mode `@session` read lowers to the bare
      // projection var `session` instead of `_scrml_reactive_get("session")` (the
      // latter reads an unregistered reactive key → undefined → `.current` crash).
      setSessionProjectionActive(authMW !== null && !collectReactiveVarNames(fileAST).has("session"));
      // §20.5 / §52 (S233) — the `@currentUser` ambient identity cell is active iff
      // the file declares NO user reactive cell named `currentUser` (which would own
      // the `@currentUser` read). When active, a SERVER-mode `@currentUser` read
      // lowers to the handler-scoped `_scrml_currentUser` binding (the session-
      // resolved identity); when a user `<currentUser>` cell shadows the name it
      // keeps the ordinary reactive / request-body form. Mirrors the @session gate.
      setCurrentUserAmbientActive(!collectReactiveVarNames(fileAST).has("currentUser"));
      // Resolve §39 middleware config from AST (compiler-auto tier). PRECG
      // (compute-program-config) sets it on the INNER FileAST; at codegen the file
      // may be the `{ ast: {…} }` wrapper (TAB result), so read the `.ast` fallback
      // too — mirrors api.js's `f.middlewareConfig ?? f.ast?.middlewareConfig` read
      // (without this, `cors=`/`log=`/etc. silently do not reach the emit).
      const middlewareCfg = (fileAST as any).middlewareConfig ?? (fileAST as any).ast?.middlewareConfig ?? null;

      // S79 audit fix C.2 — apply per-file <program batch-in-list-cap=> override
      // to the emit-control-flow module-level cap. Reset to null after the file
      // is emitted (mirrors setBatchLoopHoists lifecycle).
      {
        const rawCap = middlewareCfg?.batchInListCap;
        if (typeof rawCap === "string" && /^\d+$/.test(rawCap.trim())) {
          const n = parseInt(rawCap.trim(), 10);
          if (Number.isFinite(n) && n > 0) {
            setBatchInListCap(n);
          } else {
            setBatchInListCap(null);
          }
        } else {
          setBatchInListCap(null);
        }
      }

      // ---------------------------------------------------------------------------
      // Generate server JS — emitted in both browser and library mode.
      // ---------------------------------------------------------------------------
      // ss19 #9 (g-db-src-compile-vs-runtime-path) — thread the project root
      // (outputBaseDir = the runtime cwd) onto fileAST so emit-server can express
      // the emitted `sqlite:` path relative to a CONSISTENT base. Without this, a
      // <page> in a subdir (`src="../m.db"`) and the root entry (`src="./m.db"`)
      // reference the same physical db at compile time but emit DIFFERENT runtime
      // paths → the subdir page opens a different (empty) file from the project
      // root. null for legacy single-file callers (handled verbatim downstream).
      (fileAST as any)._outputBaseDir = cgOutputBaseDir;

      // W5b (S239) — stash the module's cross-import async seed: the LOCAL names
      // that bind an async fn imported from ANOTHER lib. emit-server's ss1
      // value-export path (emitModuleValueExportLines) reads it so a server-exported
      // fn that (transitively) calls a cross-lib async import is colored async and
      // awaits it — parity with the tool path (which passes the same seed straight
      // into computeAsyncFnNames). Stashed here because emit-server has no `files`
      // handle. `computeToolAsyncImportedLocals` is generic (any fileAST); it
      // early-returns empty for an import-free file, so the cost is ~O(1) there.
      // S470 s470-render-residue-host-promises fix round 1 (F5) — plus the host Promise global the
      // file reaches (`fetch` unbound, and the `globalThis.fetch` spelling): the client colouring
      // seed, the server await map and the CPS await set all read this stash, so a body calling
      // `fetch` is emitted `async` and the call awaited exactly as an async import's call is.
      // (Not added to `computeToolAsyncImportedLocals` itself: its emptiness routes a tool-dep
      // library's emit path.)
      (fileAST as any)._asyncImportedLocals = new Set([
        ...computeToolAsyncImportedLocals(fileAST, files, exportRegistryInput, importGraphInput, _fileAsyncMemo),
        ...hostPromiseSeedOf(fileAST),
      ]);
      // s466 fix round 5 — absent for a file no other file imports (its exported
      // functions serve consumers outside the compilation: all server-placed).
      (fileAST as any)._serverReachedExports = serverReachedExports.get(toPosix(filePath)) ?? undefined;
      // S465 (s465-await-imported-server-fn) — the SAME set is the SERVER call-site
      // await fact (the CPS wrapper's client continuation reads it too). Some emitters
      // hold the TABResult's `.ast` (where the imports are hoisted), so it is mirrored.
      {
        const _inner = (fileAST as any).ast;
        if (_inner && typeof _inner === "object" && _inner !== fileAST) {
          _inner._asyncImportedLocals = (fileAST as any)._asyncImportedLocals;
        }
      }
      // S466 r7 — THE file's async name set (file-async-fns.ts): computed ONCE here, by
      // the same memoized computation every importer of this file asked, and read by
      // every server emitter (ss1 value exports, the D-5 binding closure, route / peer
      // call sites through buildServerCalleeImportMap, the CPS wrapper). No emitter runs
      // its own fixpoint any more.
      setFileAsyncFnNames(fileAST, fileAsyncFnNamesOf(fileAST, files, _fileAsyncMemo, exportRegistryInput, importGraphInput));
      // S467 round 10 — dpa-023 F4 (§13.9.6): an async-colored function is bound ONLY by a
      // `function` declaration. Every binding (any scope) and every later write whose value
      // is or may be one is refused — once per binding, judged on the file's one set
      // (client and server alike).
      for (const wb of waitingBindingsOfFile(fileAST, fileAsyncFnNamesOf(fileAST, files, _fileAsyncMemo, exportRegistryInput, importGraphInput), _fileAsyncMemo.routeMap ?? null)) {
        const plainName = /^[A-Za-z_$][\w$]*$/.test(wb.name);
        const fix = plainName
          ? `declare it as \`function ${wb.name}(…) { return … }\` and call \`${wb.name}(…)\` directly`
          : "declare the function with `function name(…) { return … }` and call it by name";
        const why = wb.textOnly
          ? "holds text the compiler could not read as an expression, and that text names an async function " +
            "(one that calls a server function or a Promise-returning helper), so the compiler cannot show the " +
            "value is not a waiting function"
          : `${wb.how === "written" ? "is assigned" : "holds"} a value that is, or may be, an async function — one ` +
            "that calls a server function or a Promise-returning helper, so the compiler emits it `async`";
        const err = new CGError(
          "E-ASYNC-FN-ESCAPES-AS-VALUE",
          `E-ASYNC-FN-ESCAPES-AS-VALUE: \`${wb.name}\` ${why}. A waiting function may be bound only by a ` +
            "`function` declaration (§13.9.6): through a binding its calls cannot be seen, so they are not " +
            "awaited, and a caller would test an un-awaited Promise, which is always truthy (§13.2). Fix: " + fix +
            ". A synchronous function value is unaffected; a waiting lambda is allowed only as the direct " +
            "argument of an awaited collection method (`.some`, `.every`, `.find`, `.filter`, `.map`, …).",
          (wb.node as { span?: object }).span ?? {},
        );
        // A text-only refusal is a backstop: a precise diagnostic for the same unreadable text
        // (server-text-guard, …) is not displaced by it; the compile fails either way.
        if (wb.textOnly) (err as CGError & { cascadeOnly?: boolean }).cascadeOnly = true;
        recordRefusedLowering(err, wb.node as object);
      }
      // S470 (SECURITY; §13.7 / §13.8, ruling:user-voice-scrml.md S469 item 1 "Refuse in impl#1") —
      // a waiting value in a RENDER position (an interpolation, an attribute value, a derived
      // formula, an `<each>` / `<match>` head, an engine `derived=`) is E-VALUE-SERVER-CALL. The
      // position re-evaluates synchronously, so it would hold a pending Promise (always truthy: a
      // gate opened on a wrong password). Judged on the SAME file set as the check above
      // (render-waiting-calls.ts); impl#1 has no async render path (§13.9 is Nominal).
      const _rwWaits = waitingFnPredicateOfFile(fileAST,
        fileAsyncFnNamesOf(fileAST, files, _fileAsyncMemo, exportRegistryInput, importGraphInput),
        _fileAsyncMemo.routeMap ?? null);
      // A server function declared where the file set does not look (an if=/else chain branch, …).
      const _rwServerAnywhere = serverPlacedFnNamesAnywhere(fileAST, _fileAsyncMemo.routeMap ?? null);
      // S470 fix round (review #1) — the CLIENT emitter's own async set (emit-functions.ts
      // `computeClientAsyncSets` over `collectFunctions`, which reaches if=/else chain branches):
      // a client helper the emitter emits `async` (it calls a server function) is a waiting call
      // here too, wherever it is declared. The same inputs the emitter passes it.
      const _rwFnNodes = ((analysis as { fnNodes?: unknown[] } | undefined)?.fnNodes ?? collectFunctions(fileAST as never)) as unknown[];
      const _rwClientAsync = computeClientAsyncSets(
        { filePath, fileAST, routeMap: safeRouteMap } as unknown as CompileContext,
        _rwFnNodes as never,
        buildCalleeImportMap(fileAST as never),
        exportRegistryInput ?? null,
      ).clientAsyncFnNames;
      const _rwHostServer = safeRouteMap ? _clientServerFnNames(safeRouteMap as never, filePath) : new Set<string>();
      const _rwLocalFnNames = new Set(_rwFnNodes.map((f) => (f as { name?: unknown }).name).filter((x): x is string => typeof x === "string"));
      const _rwServerNames = new Set([...serverFnNamesOfFile(fileAST, _fileAsyncMemo.routeMap ?? null), ..._rwServerAnywhere]);
      // s470-await-residue fix round 1 (F1) — what a derived cell READS, transitively, off the
      // compiler's dependency graph (Stage 7): a derived node's `reads` / `calls` / `awaits` /
      // `engine-derived-reads` edges, through function nodes, to the cells they reach. A mention of
      // a derived cell observes an un-waited write to any cell in its closure. null = this file has
      // no DG node of that name (the caller fails closed for a derived name).
      const _rwDgReach = new Map<string, Set<string> | null>();
      const _rwDerivedReach = (name: string): Set<string> | null => {
        if (_rwDgReach.has(name)) return _rwDgReach.get(name) ?? null;
        const starts: string[] = [];
        for (const [id, n] of safeDepGraph.nodes) {
          const dn = n as { kind?: unknown; varName?: unknown; span?: { file?: unknown } };
          if (dn.kind === "reactive" && dn.varName === name && (dn.span?.file === undefined || dn.span.file === filePath)) starts.push(id);
        }
        if (starts.length === 0) { _rwDgReach.set(name, null); return null; }
        const out = new Set<string>();
        const seen = new Set<string>(starts);
        const queue = [...starts];
        const adj = new Map<string, string[]>();
        for (const e of safeDepGraph.edges as Array<{ from: string; to: string; kind?: string }>) {
          if (e.kind === "renders" || e.kind === "writes") continue;
          const l = adj.get(e.from);
          if (l) l.push(e.to); else adj.set(e.from, [e.to]);
        }
        while (queue.length > 0) {
          const id = queue.shift()!;
          for (const to of adj.get(id) ?? []) {
            if (seen.has(to)) continue;
            seen.add(to);
            const tn = safeDepGraph.nodes.get(to) as { kind?: unknown; varName?: unknown } | undefined;
            if (tn && tn.kind === "reactive" && typeof tn.varName === "string") out.add(tn.varName);
            queue.push(to);
          }
        }
        _rwDgReach.set(name, out);
        return out;
      };
      // S470 (s470-render-residue-host-promises) — the SPEC-named host Promise global (`fetch`,
      // §13.7 item 4 / §13.8 item 3) is a waiting value too, where the file does not bind the name
      // itself; so is a file function that reaches it (§13.7 item 2), by the colouring's own
      // fixpoint seeded with it. A local that shadows it is not it (`_rwHostShadowed`).
      const _rwHostNames = unboundHostPromiseGlobalsOf(fileAST);
      const _rwHostReach = hostPromiseReachOf(_rwFnNodes, _rwHostNames);
      const _rwHostShadowed = hostShadowedRefsOf(getNodes(fileAST as never), _rwHostNames);
      // S470 (ruling "Emit E-ERROR-012") — a value-position `match` on a failable call whose arm falls
      // through (§19.4.3); the `!{ }` half is judged where the guard is lowered (emit-logic).
      failableMatchFallThroughs(getNodes(fileAST as never), _blockTailIsValueExpr, (raw: string) => {
        const out: Array<{ test: string; result: string }> = [];
        for (const piece of splitMultiArmString(raw.trim().replace(/-\s*>/g, "->"))) {
          const parsed = parseMatchArm(piece);
          if (!parsed) return null;
          out.push({ test: String(parsed.test ?? "_"), result: String(parsed.result ?? "") });
        }
        return out;
      });
      for (const site of renderWaitingCallsOf(getNodes(fileAST as never) as unknown[], {
        derivedReach: _rwDerivedReach,
        waits: (n: string) => _rwWaits(n) || _rwServerAnywhere.has(n) || _rwClientAsync.has(n) || _rwHostReach.has(n),
        hostNames: _rwHostNames,
        hostOnlyReach: new Set([..._rwHostReach].filter((n) => !_rwHostNames.has(n) &&
          !(_rwWaits(n) || _rwServerAnywhere.has(n) || _rwClientAsync.has(n)))),
        hostShadowed: _rwHostShadowed,
        serverNames: _rwServerNames,
        namespaceLocals: namespaceImportLocalsOf(fileAST),
        // s470-action-body-await — what emit-client's reactive-set lift awaits in a synchronous
        // host: the file's server-function stubs and its async-coloured client functions.
        // Only a function this file DECLARES has an emitted stub / async client function the lift
        // matches (fnNameMap); an imported async function is emitted as a bare call.
        lifted: (n: string) => _rwLocalFnNames.has(n) && (_rwServerNames.has(n) || _rwClientAsync.has(n)),
        engineVars: collectOwnEngineVarNames(fileAST),
        // fix round 1 (H2) — what an async action host (a `when` body, the engine opener `effect=`)
        // awaits at its own level: the same two sets emit-reactive-wiring / emit-client hand them.
        awaitedInAsyncHost: (n: string) => _rwHostServer.has(n) || _rwClientAsync.has(n),
        filePath,
      })) {
        // fix round 1 (ruling: user-voice-scrml.md S470 "Mint E-IMPL1 code (Recommended)") — an
        // ACTION position (§13.8 (i)) whose impl#1 emitter has no async host is NOT E-VALUE-SERVER-CALL
        // (that row's "Not this code: … every §6.15 action position" stays true): the language allows
        // the waiting call there; impl#1 refuses it, an impl#1 limit, until those bodies get an async
        // host. Render / value positions keep E-VALUE-SERVER-CALL.
        const code = site.kind === "action" ? "E-IMPL1-ACTION-NOT-AWAITED" : "E-VALUE-SERVER-CALL";
        // s470-await-residue — an ORDER refusal: the call is started and not waited for, and a later
        // statement of the same synchronous body observes the state from before it lands.
        const message = site.order === true
          ? `E-IMPL1-ACTION-NOT-AWAITED: ${site.position} calls ${site.what}. The language waits for a ` +
            "waiting call at a suspension point of an action position and runs what follows after it settles " +
            "(§13.8 (i)), but impl#1 runs this body synchronously: it starts the call and goes on, so the later " +
            "code sees the value from BEFORE the call (a previous TRUE still opens a gate) or races its effects. " +
            "This is an impl#1 limit, not a language rule. Fix: move the code into an event handler (or a " +
            "`function` an event handler calls), where impl#1 awaits the call in place, or load the value with a " +
            "`<request>` (§6.7.7) into a cell (`<request id=\"r\">${ @cell = f(…) }</>`) and read the cell from " +
            "markup or a handler; or make the call the last thing this body does."
          : site.kind === "action"
          ? `E-IMPL1-ACTION-NOT-AWAITED: ${site.position} calls ${site.what}. The language allows a waiting ` +
            "call here and awaits it (§13.8 (i)), but impl#1 cannot: it runs this code with no `await` at that " +
            "point, so the code would get a pending Promise — always truthy, so a test of it passes for every " +
            "input. This is an impl#1 limit, not a language rule. Fix: move the code into an event handler (or a " +
            "`function` an event handler calls) or an `on mount { }` block, or load the value with a `<request>` " +
            "(§6.7.7) into a cell (`<request id=\"r\">${ @cell = f(…) }</>`) and read the cell here."
          : `E-VALUE-SERVER-CALL: ${site.position} calls ${site.what}. A value position (a render ` +
            "position, re-evaluated synchronously while the page renders, or a declaration's initializer) " +
            "cannot wait for the call: it would hold a pending Promise, which is always truthy (§13.7, §13.8). The language allows a waiting value in markup only " +
            "through a pending cell (§13.9), and impl#1 has no async render path yet, so it cannot render this. " +
            "Fix: make the call in an event handler, a `function`, or a `<request>` (§6.7.7) that writes a cell, " +
            "and render the cell here.";
        recordRefusedLowering(new CGError(code, message, (site.span as object | undefined) ?? {}), site.anchor);
      }

      // s457 (§21.4) — this module's LOCAL `.scrml` re-exports, for emit-server's
      // value-export block (`export { w as helper } from "./c.server.js"`). A name
      // whose declaring module exports a TYPE, a channel or an engine has no runtime
      // server binding, so it is left out here; whether the source `.server.js`
      // really exports the rest is decided off the emitted output in api.js
      // (`reconcileServerReExports`). Stashed because emit-server has no graph handle.
      (fileAST as any)._serverReExportEdges = serverReExportEdges(importGraphInput, filePath);

      // ---------------------------------------------------------------------------
      // §64 STANDALONE TOOL TARGET — a `kind="tool"` top-level <program> re-targets
      // the emit from a web application (html + client.js + CSRF + server routes) to
      // a PLAIN runnable ES module. Bypass emit-server / emit-html / emit-client /
      // CSRF entirely and emit the tool module + main() harness (§64.1/§64.3).
      // ---------------------------------------------------------------------------
      if (isToolProgram(fileAST)) {
        // §64 / Flag C — cross-import await-coloring: find the LOCAL names the tool
        // imports that bind to an ASYNC library fn (a `<foreign lang>` lib's
        // `export fn` emits `export async function`), so `generateToolJs` awaits
        // their call sites. `computeAsyncFnNames` only sees the tool's OWN fns.
        // §64.6 — fail closed if the tool imports a non-importable `.scrml` dep
        // (page-shaped / no exports → no `<base>.js` → runtime Cannot-find-module).
        checkToolImportsAreImportable(fileAST, files, filePath, errors);
        // S470 s470-host-fetch-followups (R1) — plus the host Promise global the tool reaches (`fetch`,
        // SPEC §13.7 item 4): the tool's OWN colouring awaits it like an async import. Added here, on the
        // tool's seed only — not inside `computeToolAsyncImportedLocals`, whose emptiness routes a
        // tool-dep library's emit (`libAsyncImports.size > 0`).
        const asyncImportedNames = new Set([
          ...computeToolAsyncImportedLocals(fileAST, files, exportRegistryInput, importGraphInput, _fileAsyncMemo),
          ...hostPromiseSeedOf(fileAST),
        ]);
        // §64 (Fork 1A, Unit 2) — a `kind="tool" serve=` program hosts its
        // `<endpoint>`/SSE routes via a compiler-emitted `Bun.serve`. Thread the
        // route-inference routeMap + the auth/middleware/protect stage results
        // (the SAME objects the web-app `generateServerJs` call receives) so the
        // serve-harness path can delegate to `generateHeadlessServerJs`. A NON-serve
        // tool ignores these (getToolServeConfig → null → the plain CLI path).
        const serveEmitDeps = {
          routeMap: safeRouteMap,
          authMiddleware: authMW,
          middlewareConfig: middlewareCfg,
          batchPlan,
          batchPlannerErrors,
          protectAnalysis,
          exportRegistry: exportRegistryInput,
        };
        const toolJs: string = codegenStage("emit-tool", () =>
          generateToolJs(fileAST as unknown as Record<string, unknown>, errors, asyncImportedNames, serveEmitDeps)
        );
        const toolOutput: CgFileOutput = {
          sourceFile: filePath,
          toolJs,
        };
        outputs.set(filePath, toolOutput);
        continue;
      }

      let serverJs: string | null = codegenStage("emit-server", () =>
        // §14.8.9 — thread the PA stage's ProtectAnalysis so emit-server can apply
        // protected-column egress redaction (server-fn response + SSR /__serverLoad).
        generateServerJs(fileAST, safeRouteMap, errors, authMW, middlewareCfg, batchPlan, batchPlannerErrors, mode, protectAnalysis, exportRegistryInput)
      ) || null;

      // ---------------------------------------------------------------------------
      // Generate CSS — emitted in both modes.
      // ---------------------------------------------------------------------------
      const userCss: string = codegenStage("emit-css", () =>
        userStylesheet(nodes, analysis?.cssBlocks, errors, fileAST as Record<string, unknown>, { filePath, mode })
      ) || "";

      // ---------------------------------------------------------------------------
      // LIBRARY MODE — emit ES module exports, skip HTML and browser client JS
      // ---------------------------------------------------------------------------
      if (mode === "library") {
        const libCtx: CompileContext = {
          filePath,
          fileAST,
          routeMap: safeRouteMap,
          depGraph: safeDepGraph,
          protectedFields,
          authMiddleware: authMW,
          middlewareConfig: middlewareCfg,
          csrfEnabled: false,
          encodingCtx: null,
          mode,
          testMode,
          dbVar: fallbackSqlHandle(), // S451: never the first database of a multi-database file
          workerNames: [],
          errors,
          registry: new BindingRegistry(),
          derivedNames: collectDerivedVarNames(fileAST),
          structuralDeclNames: collectStructuralDeclNames(fileAST),
          synthCellKeys: collectSynthCellKeys(fileAST),
          analysis: analysis ?? null,
          reachabilityRecord: reachabilityRecordInput,
          // Seam-A colorless-async (GITI-037) — thread MOD's exportRegistry so
          // generateLibraryJs can seed + auto-await a library fn calling a
          // Promise-returning stdlib primitive (safeCallAsync / scrml:auth …).
          exportRegistry: exportRegistryInput,
        };
        const libraryJs: string | null = codegenStage("emit-library", () =>
          generateLibraryJs(libCtx)
        ) || null;

        const css: string | null = userCss || null;

        let serverJsMap: string | null = null;
        const base = basename(filePath, ".scrml");
        if (sourceMap) {
          const sourceBasename = `${base}.scrml`;
          // source-map-real-provenance-js-2026-05-31 — real per-line provenance
          // (was: addMapping(i, 0, 0) mapping every output line to source 0:0).
          // The per-file source string rides on the TAB result as `_sourceText`
          // (threaded in api.js via sourceByFile); byte-offset->line/col is exact
          // and sourcesContent is embedded. Falls back to "" only for harnesses
          // that bypass the full pipeline (map is then honestly all-synthetic
          // rather than a fake 0:0).
          const fileSource: string = (fileAST as any)?._sourceText ?? "";
          if (serverJs) {
            const serverMapFile = `${base}.server.js.map`;
            const { builder: serverMapBuilder, cleanedJs: serverClean } =
              buildSourceMap(serverJs, sourceBasename, fileSource, nodes);
            serverJs = serverClean; // ship the marker-stripped JS
            serverJsMap = serverMapBuilder.generate(`${base}.server.js`);
            serverJs = appendSourceMappingUrl(serverJs, serverMapFile);
          }
        }

        const fileWorkerBundles = workerBundlesPerFile.get(filePath);
        const libOutput: CgFileOutput = {
          sourceFile: filePath,
          libraryJs,
          serverJs,
          css,
          ...(fileWorkerBundles && { workerBundles: fileWorkerBundles }),
          ...(serverJsMap !== null && { serverJsMap }),
        };
        outputs.set(filePath, libOutput);
        continue;
      }

      // ---------------------------------------------------------------------------
      // BROWSER MODE (default) — HTML + client IIFE JS + server JS
      // ---------------------------------------------------------------------------

      const hasServerFns = [...safeRouteMap.functions.entries()].some(
        ([id, route]) => id.startsWith(filePath + "::") && route.boundary === "server"
      );
      const csrfEnabled = authMW !== null ? authMW.csrf === "auto" : hasServerFns;

      const registry = new BindingRegistry();

      const fileWorkerNames = workerBundlesPerFile.has(filePath)
        ? [...workerBundlesPerFile.get(filePath)!.keys()]
        : [];

      // Construct CompileContext early so all emitters can use it.
      // encodingCtx starts null and is set after HTML gen.
      const compileCtx: CompileContext = {
        filePath,
        fileAST,
        routeMap: safeRouteMap,
        depGraph: safeDepGraph,
        protectedFields,
        authMiddleware: authMW,
        middlewareConfig: middlewareCfg,
        csrfEnabled,
        encodingCtx: null,
        mode,
        testMode,
        dbVar: fallbackSqlHandle(), // S451: never the first database of a multi-database file
        workerNames: fileWorkerNames,
        errors,
        registry,
        derivedNames: collectDerivedVarNames(fileAST),
        structuralDeclNames: collectStructuralDeclNames(fileAST),
        synthCellKeys: collectSynthCellKeys(fileAST),
        analysis: analysis ?? null,
        usedRuntimeChunks: new Set(['core', 'scope']),
        // S461 — the route-splitter-only runtime chunks key on this (emit-client.ts).
        emitPerRoute: emitPerRoute && !!reachabilityRecordInput,
        // C15 — propagate MOD exportRegistry per-file so emit-engine.ts can
        // discriminate cross-file engine mount sites from local components / HTML.
        exportRegistry: exportRegistryInput,
        // known-gaps-#6 (S152) — propagate MOD importGraph + dist outputBaseDir
        // so emit-client's cross-file _scrml_modules footer/read derive a stable,
        // identical dist-relative registry key on both the exporter + importer
        // sides. outputBaseDir is computed below from the compile-unit source set.
        importGraph: importGraphInput,
        // #358 — compile-unit-wide cross-file client-read export set (shared ref
        // across every per-file ctx). Exporter uses it to make a directly-imported
        // const client-reachable; importer uses it to keep it in the destructure.
        crossFileClientReads,
        outputBaseDir: cgOutputBaseDir,
        // A-2.1 — propagate Stage 7.6 ReachabilityRecord per-file; A-4 codegen
        // will consume per-entry-point per-role ChunkPlans. Empty until A-2.2+.
        reachabilityRecord: reachabilityRecordInput,
        // §20.1 (S473) — the client fetch wrappers follow a server-side navigate() only
        // when this file's server bundle has one, and only to its literal origins (server-navigate.ts).
        serverNavigateOrigins: navigateOriginsOfServerBundle(serverJs),
        // PGO P2.1 (S102) — threaded so `emit-client.ts:clientStage` can
        // gate timing on the same `debugPerf` flag, route output through
        // the same `log` sink, and accumulate per-sub-emit totals into a
        // SHARED Map (one instance for the whole runCG invocation, reused
        // across every per-file compileCtx).
        debugPerf,
        log,
        clientEmitTotals,
      };

      const hasMarkup = (analysis as any)?.markupNodes?.length > 0;
      // Bug R18: After meta-eval, emit() may replace meta blocks with text nodes
      // that have no sibling markup. Check for any renderable content, not just
      // markup nodes.
      const hasRenderableContent = hasMarkup || nodes.some((n: any) =>
        n && typeof n === "object" && (
          (n.kind === "text" && typeof n.value === "string" && n.value.trim() !== "") ||
          (n.kind === "text" && typeof n.text === "string" && n.text.trim() !== "") ||
          n.kind === "state" ||
          n.kind === "if-chain" ||
          // Phase A10 (S78, 2026-05-10) — engine-decl emits a mount slot at
          // its source position when its body has any non-empty arm; gate
          // HTML generation on engine-only files too. emit-html.ts:emitNode
          // dispatches engine-decl to emit-engine.ts:emitEngineMountHtml.
          n.kind === "engine-decl" ||
          // S130 HU-1 iteration Landing 1 — each-block emits a mount slot
          // mirror of engine-decl + match-block. Gate HTML generation on
          // each-block presence so iteration-only files (no markup, no
          // engine) still produce the mount placeholder.
          n.kind === "each-block"
        )
      );
      const htmlBody: string | null = hasRenderableContent
        ? codegenStage("emit-html", () => generateHtml(nodes, compileCtx))
        : null;

      // Bug 17 (SPEC §26.1): collect Tailwind utility class names from BOTH the
      // emitted static HTML AND the source AST. The HTML scan covers `class="..."`
      // on top-level markup; the AST walker covers class names reachable ONLY
      // through `${ for ... lift <markup class="..."> }` iteration bodies and
      // sibling control-flow shapes (if-stmt, match-stmt, etc.) — those bodies
      // are emitted as `_scrml_lift(() => { el.setAttribute("class", "...") })`
      // factory JS, NOT as static HTML, so a pure HTML scan misses them.
      let tailwindCss = "";
      codegenStage("emit-tailwind", () => {
        const usedClasses = new Set<string>();
        if (htmlBody) {
          for (const cls of scanClassesFromHtml(htmlBody)) usedClasses.add(cls);
        }
        // Even with no static HTML body, an engine-only file can carry markup
        // inside arm bodies that emit-engine renders at runtime — walk the AST
        // unconditionally.
        for (const cls of collectClassNamesFromAst(nodes)) usedClasses.add(cls);
        if (usedClasses.size > 0) {
          tailwindCss = getAllUsedCSS([...usedClasses]);
        }
      });

      const cssParts: string[] = [];
      if (userCss) cssParts.push(userCss);
      if (tailwindCss) cssParts.push(tailwindCss);
      // §38 transition keyframes. These ship in the file's own stylesheet — a
      // same-origin <link rel="stylesheet"> — rather than the runtime's former
      // inline <style> injection, which `<program headers="strict">`'s pinned
      // `default-src 'self'` CSP (§39.2.5) refuses to apply. Null for a file
      // with no transition directive, so most stylesheets are unchanged.
      // The shell entry carries the APP-WIDE union (soft nav swaps every route
      // into ITS document); every other file carries only its own directives.
      const transitionCss: string | null = renderTransitionCss(
        filePath === _transitionUnionOwner ? _transitionUnion : collectUsedTransitions(nodes),
      );
      if (transitionCss) cssParts.push(transitionCss);
      const css: string | null = cssParts.length > 0 ? cssParts.join("\n") : null;

      // Create per-file EncodingContext (§47) and set it on the compile context
      const encodingCtx = new EncodingContext({
        enabled: encodingOpts.enabled,
        debug: encodingOpts.debug,
        __testOnly_typeEncodingSeqCap:
          (encodingOpts as { __testOnly_typeEncodingSeqCap?: number })
            .__testOnly_typeEncodingSeqCap,
      });
      compileCtx.encodingCtx = encodingCtx;

      // Register reactive variables with the encoding context
      if (encodingCtx.enabled) {
        const topLevelLogic = analysis?.topLevelLogic ?? collectTopLevelLogicStatements(fileAST);
        for (const stmt of topLevelLogic) {
          if ((stmt as any).kind === "state-decl" && (stmt as any).name) {
            const type = (fileAST as any).nodeTypes?.get((stmt as any).name) ?? { kind: "asIs", constraint: null };
            encodingCtx.register((stmt as any).name, type);
          }
        }
      }

      const clientJsRaw: string | null = codegenStage("emit-client", () =>
        generateClientJs(compileCtx)
      ) || null;

      let clientJs: string | null = clientJsRaw;
      if (clientJsRaw && !embedRuntime) {
        // v0.3.x SPA tree-shake Phase B 3.3 — emit a placeholder filename
        // here; runCG substitutes the final hashed filename
        // (`scrml-runtime.<hash>.js`) in a post-pass once the union has
        // been assembled.
        const runtimeEnd = clientJsRaw.indexOf("\n// --- end scrml reactive runtime ---");
        if (runtimeEnd !== -1) {
          const afterRuntime = clientJsRaw.substring(
            runtimeEnd + "\n// --- end scrml reactive runtime ---".length
          );
          clientJs = `// Requires: ${RUNTIME_FILENAME_PLACEHOLDER}\n` + afterRuntime;
        } else {
          const runtimeStart = clientJsRaw.indexOf("// --- scrml reactive runtime ---");
          if (runtimeStart !== -1) {
            const navigateEnd = clientJsRaw.indexOf("function _scrml_navigate(path) {");
            if (navigateEnd !== -1) {
              const closeBrace = clientJsRaw.indexOf("}\n", navigateEnd + 30);
              if (closeBrace !== -1) {
                const before = clientJsRaw.substring(0, runtimeStart);
                const after = clientJsRaw.substring(closeBrace + 2);
                clientJs = before + `// Requires: ${RUNTIME_FILENAME_PLACEHOLDER}\n` + after;
              }
            }
          }
        }
      }

      // chunk-namespacing N2 — install the per-chunk cell scope BEFORE the esm
      // transform. Under esm the transform computes its runtime import set as
      // `(runtime exports ∩ chunk idents) − own decls`; the prologue's `const`
      // bindings ARE own-decls, so the accessors this chunk shadows drop out of
      // the import automatically and `_scrml_cell_scope` is imported instead.
      // Inserting afterwards produced `import { _scrml_reactive_get }` next to
      // `const { _scrml_reactive_get }` — a redeclaration, and 3 hard
      // E-CODEGEN-INVALID-LOGIC errors.
      const cellOwners = clientJs
        ? buildCellOwnerMap(fileAST, chunkNamespaceRoot, exportRegistryInput ?? null, enginesNamedIn(fileAST))
        : {};
      const chunkToken = chunkNamespaceToken(filePath, chunkNamespaceRoot);
      if (clientJs) {
        clientJs = addCellScopePrologue(clientJs, chunkToken, cellOwners);
      }

      // ESM chunks arc (Unit 2) — under `--module-format=esm`, transform the
      // stripped (runtime-factored-out) client chunk body into a valid ES module:
      // the `_scrml_modules` registration footer becomes `export {…}`, each
      // registry read becomes a namespace `import`, and the runtime symbols the
      // chunk references become a runtime `import` (see codegen/emit-client-esm.ts).
      // Gated on `!embedRuntime` (esm is a standalone-runtime feature — an embedded
      // runtime has no separate module to import from, so esm is a no-op there, per
      // the Unit 1 module-format notice). `classic` (the default) is untouched, so
      // its output stays byte-identical. This MUST precede the classic IIFE wrap
      // below (which the esm path skips — an IIFE cannot contain `import`/`export`).
      if (clientJs && !embedRuntime && moduleFormat === "esm") {
        // §20.8.2 step 0 — a module has no body to `return` from, so the esm chunk
        // only REGISTERS its build (the soft-nav same-build check reads it); the
        // per-listener `_scrml_build_owns` checks still scope it to its own markup.
        // Inserted BEFORE the transform so the runtime import picks the name up.
        const reqHeader = "// Requires: ";
        const nl = clientJs.indexOf("\n");
        clientJs = clientJs.startsWith(reqHeader) && nl !== -1
          ? clientJs.slice(0, nl + 1) + ESM_CHUNK_BUILD_ADMIT + "\n" + clientJs.slice(nl + 1)
          : ESM_CHUNK_BUILD_ADMIT + "\n" + clientJs;
        const importerDistDir = cgOutputBaseDir
          ? dirname(relative(cgOutputBaseDir, filePath))
          : ".";
        clientJs = toEsmClientChunk(clientJs, {
          runtimeSlice: assembleRuntime(compileCtx.usedRuntimeChunks),
          runtimePlaceholder: RUNTIME_FILENAME_PLACEHOLDER,
          importerDistDir,
        });
      }

      // known-gaps-#6 (S152) + chunk-namespacing N3/N4 (S282) — give the chunk its
      // own lexical scope.
      //
      // S152 wrapped only cross-file-LINKED chunks, to stop an exporter's
      // `const UserRole` colliding with an importer's destructured one. That gate
      // is exactly why shell+page composition stayed broken: those chunks coexist
      // in one document WITHOUT importing each other, so they were never wrapped,
      // and two routes both declaring `type Phase` still emitted `const Phase`
      // twice — a redeclaration SyntaxError that killed the second chunk outright
      // (it never evaluated, so nothing on that page hydrated). Unconditional now.
      //
      // `_scrml_modules[...] = {...}` and the runtime shared-global writes are
      // ASSIGNMENTS, so they still escape the IIFE. An audit of the runtime for
      // bare references to chunk-declared globals found exactly ONE —
      // `_scrml_shell_cells` — which emit-reactive-wiring now also publishes on
      // `globalThis` for that reason.
      //
      // esm is skipped: a module is already its own scope, and an IIFE there is
      // not merely unnecessary but illegal (it would enclose the top-level
      // `import`/`export`). embedRuntime keeps the inlined runtime OUTSIDE the
      // wrap — wrapping it would make the runtime's own declarations chunk-local.
      if (clientJs && moduleFormat !== "esm") {
        clientJs = wrapChunkBodyInIife(clientJs);
      }

      const base = basename(filePath, ".scrml");

      // §40.7 — extract documentary attributes from the top-level <program>
      // (Phase A1a, 2026-05-05). The five attributes (title, description,
      // version, author, license) emit standard HTML head tags. Empty-string
      // values are treated as absent. Non-string-literal values are silently
      // ignored — head metadata is static, not reactive.
      // The file's top-level <program> by the shared role definition
      // (program-role.ts, §4.12 / S445) — a <div>-wrapped application program
      // is still the document root whose head metadata this reads.
      const topLevelProgram: any = findTopLevelProgram(nodes, programRoleOptionsOf(fileAST));
      function getDocAttr(name: string): string | null {
        if (!topLevelProgram) return null;
        const attrs: any[] = topLevelProgram.attributes ?? topLevelProgram.attrs ?? [];
        const a = attrs.find((x: any) => x.name === name);
        if (!a || !a.value) return null;
        if (a.value.kind !== "string-literal") return null;
        const v = a.value.value;
        if (typeof v !== "string" || v === "") return null;
        return v;
      }
      const docTitle = getDocAttr("title");
      const docDescription = getDocAttr("description");
      const docVersion = getDocAttr("version");
      const docAuthor = getDocAttr("author");
      const docLicense = getDocAttr("license");

      // Detect author-written <title> in the source — any <title> markup node
      // anywhere under the top-level <program>. When present, it suppresses
      // both the documentary title= AND the default basename <title>.
      function hasAuthorTitle(children: any[] | undefined): boolean {
        if (!Array.isArray(children)) return false;
        for (const c of children) {
          if (!c || typeof c !== "object") continue;
          if (c.kind === "markup" && c.tag === "title") return true;
          if (c.kind === "markup" && Array.isArray(c.children) && hasAuthorTitle(c.children)) return true;
          // The top-level <program>'s children are the document body — recurse
          // through state nodes too (state-typed openers that wrap markup).
          if (c.kind === "state" && Array.isArray(c.children) && hasAuthorTitle(c.children)) return true;
        }
        return false;
      }
      const authorTitlePresent = topLevelProgram
        ? hasAuthorTitle(topLevelProgram.children)
        : hasAuthorTitle(nodes as any[]);

      let html: string | null = null;
      if (htmlBody) {
        const docParts: string[] = [];
        docParts.push("<!DOCTYPE html>");
        // §20.8.2 step 0 — the build identity (build-identity.ts); the soft-nav
        // engine swaps in only a page whose stamp equals the running build's.
        docParts.push(`<html lang="en" data-scrml-build="${BUILD_ID_PLACEHOLDER}">`);
        docParts.push("<head>");
        docParts.push("  <meta charset=\"UTF-8\">");
        docParts.push("  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">");
        // §39.2.3 canonical CSRF delivery — the `<meta name="csrf-token">` element.
        // Emitted as an EMPTY placeholder in the static HTML for an auth + `csrf="auto"`
        // app; the server's request-time HTML-composition route (emit-server.ts SSR
        // compose handler) fills `content=""` with the loading viewer's session
        // synchronizer token at serve time (the token is per-session, so it cannot be
        // baked into the static file). The client reads it FIRST in
        // `_scrml_get_csrf_token()` so the initial mutating POST already carries
        // `X-CSRF-Token` — no 403 round-trip. Absent/empty (anon, or a non-composed
        // serve) falls back to the cookie + the single-shot 403-retry. Baseline
        // (no-auth) double-submit apps emit no meta tag (the client mints its own
        // token), so this is auth-path only.
        if (authMW !== null && authMW.csrf === "auto") {
          docParts.push("  <meta name=\"csrf-token\" content=\"\">");
        }
        // <title> emission rule (§40.7):
        //   1. Author-written <title> → no compiler-emitted <title>
        //      (the author <title> renders via htmlBody itself)
        //   2. Documentary title= and no author <title> → emit documentary <title>
        //   3. Neither → fall back to default basename <title>
        if (!authorTitlePresent) {
          if (docTitle !== null) {
            docParts.push(`  <title>${escapeHtmlAttr(docTitle)}</title>`);
          } else {
            docParts.push(`  <title>${escapeHtmlAttr(base)}</title>`);
          }
        }
        // Documentary <meta> tags (§40.7) — fixed emission order.
        if (docDescription !== null) {
          docParts.push(`  <meta name="description" content="${escapeHtmlAttr(docDescription)}">`);
        }
        if (docVersion !== null) {
          docParts.push(`  <meta name="application-version" content="${escapeHtmlAttr(docVersion)}">`);
        }
        if (docAuthor !== null) {
          docParts.push(`  <meta name="author" content="${escapeHtmlAttr(docAuthor)}">`);
        }
        if (docLicense !== null) {
          docParts.push(`  <meta name="license" content="${escapeHtmlAttr(docLicense)}">`);
        }
        if (css) {
          docParts.push(`  <link rel="stylesheet" href="${base}.css">`);
        }
        docParts.push("</head>");
        docParts.push("<body>");
        docParts.push(htmlBody);
        if (clientJs && !embedRuntime) {
          // v0.3.x SPA tree-shake Phase B 3.3 — placeholder; runCG
          // substitutes the final hashed filename in a post-pass.
          //
          // g-runtime-script-tag-not-depth-prefixed (HIGH) — the runtime is
          // written ONCE at the dist root (`dist/scrml-runtime.<hash>.js`,
          // api.js `writeFileSync(join(outputDir, runtimeFilename))`), so a
          // nested own-document page (`dist/a/b/deep.html`) must reach it with a
          // `../`-per-subdir prefix. Pre-fix this pushed the BARE placeholder,
          // and the post-pass substitution (~:3122) is a plain string replace
          // that cannot add a prefix — so every nested shell-less page 404'd the
          // runtime and booted DOA with zero diagnostics. Depth-0 pages keep the
          // bare form (empty prefix). This mirrors the ESM chunk path's runtime
          // URL (emit-client-esm.ts `resolveUrl(runtimePlaceholder)`) and the
          // per-page COMPOSITION `upToRoot` (~:2875) — same relative-to-dist-root
          // derivation, anchored at `cgOutputBaseDir` (the real dist WRITE root
          // per api.js `pathFor`) rather than the entry dir, since the
          // own-document path has no shell entry to anchor on.
          const ownPageRelDir = cgOutputBaseDir
            ? relative(cgOutputBaseDir, dirname(filePath))
                .replace(/\\/g, "/")
                .replace(/^pages(?:\/|$)/, "")
            : "";
          const ownDepth = ownPageRelDir
            ? ownPageRelDir.split("/").filter(Boolean).length
            : 0;
          const ownUpToRoot = ownDepth > 0 ? "../".repeat(ownDepth) : "";
          docParts.push(`<script${scriptModuleTypeAttr} src="${ownUpToRoot}${RUNTIME_FILENAME_PLACEHOLDER}"></script>`);
        }
        if (clientJs) {
          // known-gaps-#6 (S152, Approach B) — emit the transitive `.scrml`
          // dependency `.client.js` <script>s BEFORE the entry's own, in
          // topological (deps-first) order. Each dependency's
          // `_scrml_modules[...] = {...}` footer must register before the entry's
          // `const { x } = _scrml_modules[...]` read runs (classic-script eval is
          // sequential top-to-bottom over the document's <script>s). Empty for
          // single-file / leaf pages with no cross-file `.scrml` deps.
          const depScripts = computeDependencyClientScripts(filePath, importGraphInput, cgOutputBaseDir);
          for (const depSrc of depScripts) {
            docParts.push(`<script${scriptModuleTypeAttr} src="${depSrc}"></script>`);
          }
          docParts.push(`<script${scriptModuleTypeAttr} src="${base}.client.js"></script>`);
        }
        docParts.push("</body>");
        docParts.push("</html>");
        html = docParts.join("\n");
      }

      let clientJsMap: string | null = null;
      let serverJsMap: string | null = null;

      if (sourceMap) {
        const sourceBasename = `${base}.scrml`;
        // source-map-real-provenance-js-2026-05-31 — real per-line provenance
        // (was: addMapping(i, 0, 0) mapping every output line to source 0:0).
        // buildSourceMap correlates each generated line with the .scrml author
        // construct that produced it, recovers author names into the `names`
        // field, embeds sourcesContent, and categorizes synthetic boilerplate
        // lines explicitly (never a fake 0:0). The per-file source rides on the
        // TAB result as `_sourceText` (threaded in api.js via sourceByFile);
        // falls back to "" only for harnesses that bypass the full pipeline.
        const fileSource: string = (fileAST as any)?._sourceText ?? "";

        if (clientJs) {
          const clientMapFile = `${base}.client.js.map`;
          const { builder: clientMapBuilder, cleanedJs: clientClean } =
            buildSourceMap(clientJs, sourceBasename, fileSource, nodes);
          clientJs = clientClean; // ship the marker-stripped JS
          clientJsMap = clientMapBuilder.generate(`${base}.client.js`);
          clientJs = appendSourceMappingUrl(clientJs, clientMapFile);
        }

        if (serverJs) {
          const serverMapFile = `${base}.server.js.map`;
          const { builder: serverMapBuilder, cleanedJs: serverClean } =
            buildSourceMap(serverJs, sourceBasename, fileSource, nodes);
          serverJs = serverClean; // ship the marker-stripped JS
          serverJsMap = serverMapBuilder.generate(`${base}.server.js`);
          serverJs = appendSourceMappingUrl(serverJs, serverMapFile);
        }
      }

      // Generate test JS when testMode is enabled
      //
      // Phase A6-4 (SPEC §19.12.7) — collect same-file server-fn names so
      // emit-test.ts can emit E-TEST-006 thrower stubs for unbound server-fns
      // called inside `~{}` test blocks. Walk the file's fn nodes and pick out
      // those whose route entry has `boundary === "server"`.
      const sameFileServerFnNames: string[] = [];
      if (testMode) {
        const fnNodes: any[] = (analysis as any)?.fnNodes ?? [];
        for (const fnNode of fnNodes) {
          const span = fnNode?.span;
          if (!span || typeof span.start !== "number") continue;
          const fnNodeId = `${filePath}::${span.start}`;
          const route = safeRouteMap.functions.get(fnNodeId);
          if (!route || route.boundary !== "server") continue;
          const fnName = fnNode.name;
          if (typeof fnName === "string" && fnName !== "anon" && fnName !== "") {
            sameFileServerFnNames.push(fnName);
          }
        }
      }
      const testJs: string | null = testMode
        ? codegenStage("emit-test", () =>
            generateTestJs(filePath, (analysis as any)?.testGroups ?? [], [], sameFileServerFnNames)
          ) ?? null
        : null;

      // §51.13 — auto-generated machine property tests.
      let machineTestJs: string | null = null;
      if (emitMachineTests) {
        const machineRegistry = (fileAST as any).machineRegistry as Map<string, any> | undefined;
        const initialVariants = new Map<string, string>();
        function walkForMachineInitials(children: any[]): void {
          if (!Array.isArray(children)) return;
          for (const child of children) {
            if (!child || typeof child !== "object") continue;
            if (child.kind === "state-decl" && child.machineBinding && child.initialValue) {
              const iv = child.initialValue;
              const variant =
                (iv.kind === "variant-literal" && typeof iv.variant === "string") ? iv.variant :
                (iv.kind === "enum-variant" && typeof iv.variant === "string") ? iv.variant :
                null;
              if (variant) initialVariants.set(child.machineBinding, variant);
            }
            if (Array.isArray(child.children)) walkForMachineInitials(child.children);
            if (Array.isArray(child.body)) walkForMachineInitials(child.body);
          }
        }
        walkForMachineInitials(nodes);
        // S307 §51.13 port — a MODERN `<engine>` keeps its transitions in
        // state-children, not in a rules body, so the registry entry has an
        // empty `rules` and the generator emitted a vacuous artifact. Project
        // the state-child graph into the same shape and hand it alongside;
        // the generator substitutes it only where `rules` is empty, so every
        // legacy path is byte-identical.
        const stateChildRules = new Map<string, any[]>();
        // Mirror emit-engine.ts's resolution order — the decls are stamped on
        // `fileAST.machineDecls` by the hoist pass, but fall back to `ast.` for
        // the shapes where only the inner AST carries them.
        const engineDecls = ((fileAST as any).machineDecls
          ?? (fileAST as any).ast?.machineDecls
          ?? []) as any[];
        for (const d of engineDecls) {
          const meta = d?._record?.engineMeta;
          const key = d?.engineName ?? meta?.varName;
          if (!key || !meta?.stateChildren) continue;
          const projected = projectStateChildRules(meta.stateChildren);
          if (projected.length > 0) stateChildRules.set(key, projected);
        }
        machineTestJs = codegenStage("emit-machine-tests", () =>
          generateMachineTestJs(filePath, machineRegistry ?? null, initialVariants, stateChildRules)
        );
      }

      const fileWorkerBundles = workerBundlesPerFile.get(filePath);

      // §64 A2 (ADDITIVE) — in a build that also emits a `kind="tool"`, a §21.5
      // library-shaped file emits its normal browser artifacts (client.js +
      // `_scrml_modules` registration, so co-resident browser `<page>` consumers
      // keep working) AND, ADDITIONALLY, its library module `<base>.js` so the
      // tool's ES import (`import { fn } from "./dep.js"`) resolves. The two never
      // collide on disk (`<base>.js` vs `<base>.client.js`). A tool-free build
      // never enters this branch, so browser-app output is byte-identical.
      //
      // W5b (S239, §44.7.1) — a DB-CONTEXT library (a `?{}` fn resolving against
      // the file's OWN `<db src>`) routes to `generateToolLibraryJs`: the tool is
      // an in-process monolith with NO client boundary, so its imported db fn runs
      // IN-PROCESS (`await _scrml_sql\`…\``, own connection) rather than as the
      // client-facing HTTP-route + null-stub `generateLibraryJs` emits for a
      // browser consumer. A pure-fn / `<foreign lang>`-only tool-dep lib has no
      // `?{}` to lower and stays on `generateLibraryJs` (the A/B-landed path).
      let additiveLibraryJs: string | null = null;
      if (toolDepFiles.has(filePath) && isLibraryShapedFile(fileAST)) {
        // Flag C — the LOCAL names this lib imports that bind an ASYNC fn from
        // ANOTHER lib, so a lib fn calling one awaits it (cross-import await-color).
        const libAsyncImports = computeToolAsyncImportedLocals(fileAST, files, exportRegistryInput, importGraphInput, _fileAsyncMemo);
        // Route to the in-process emit when the lib either RUNS `?{}` SQL itself,
        // OR imports an ASYNC fn it may call (that fn's call site needs awaiting +
        // its `.scrml` import rewritten to `.js`). A `<transaction>`-ONLY lib with
        // no `?{}` and no async imports is STAGED (§44.6) and stays on the A/B
        // `generateLibraryJs` path (routing a sync fn through the server-boundary
        // transaction `await` would be a SyntaxError).
        const libInProcess = containsSql(getNodes(fileAST as never) as never)
          || libAsyncImports.size > 0;
        const toolDepLibCtx: CompileContext = {
          filePath,
          fileAST,
          routeMap: safeRouteMap,
          depGraph: safeDepGraph,
          protectedFields,
          authMiddleware: authMW,
          middlewareConfig: middlewareCfg,
          csrfEnabled: false,
          encodingCtx: null,
          mode: "library",
          testMode,
          dbVar: fallbackSqlHandle(), // S451: never the first database of a multi-database file
          workerNames: [],
          errors,
          registry: new BindingRegistry(),
          derivedNames: collectDerivedVarNames(fileAST),
          structuralDeclNames: collectStructuralDeclNames(fileAST),
          synthCellKeys: collectSynthCellKeys(fileAST),
          analysis: analysis ?? null,
          reachabilityRecord: reachabilityRecordInput,
        };
        additiveLibraryJs = codegenStage("emit-library", () =>
          libInProcess
            ? generateToolLibraryJs(toolDepLibCtx, errors, libAsyncImports)
            : generateLibraryJs(toolDepLibCtx)
        ) || null;
      }

      const browserOutput: CgFileOutput = {
        sourceFile: filePath,
        html,
        css,
        clientJs,
        serverJs,
        ...(additiveLibraryJs !== null && { libraryJs: additiveLibraryJs }),
        ...(testJs !== null && { testJs }),
        ...(machineTestJs !== null && { machineTestJs }),
        ...(fileWorkerBundles && { workerBundles: fileWorkerBundles }),
        ...(clientJsMap !== null && { clientJsMap }),
        ...(serverJsMap !== null && { serverJsMap }),
      };
      outputs.set(filePath, browserOutput);
      // S91 A-4.1 — stash per-file CompileContext for the route-splitter
      // post-pass below. The splitter is reserved (A-4.2+) but the
      // recording is unconditional so the contract is stable across
      // sub-phases.
      cgContextByFile.set(filePath, compileCtx);

      // M-7C-D-12 Track 3 (S90): W-CG-UNDEFINED-INTERPOLATION regression guard.
      // Scans the just-emitted compiled JS for bare `undefined` JS-keyword usage
      // outside the canonical paired-absence-check idiom. Fires per-line. See
      // lint-undefined-interpolation.ts for the legitimate-idiom exception set.
      const undefinedLintErrors = codegenStage("lint-undefined", () =>
        lintCompiledForUndefined(filePath, clientJs, serverJs)
      );
      if (undefinedLintErrors.length > 0) errors.push(...undefinedLintErrors);
      // §6.6.9 / §20.5 (S449) — server `@session` lowerings refused outside this
      // file's server-emit window (server-session-guard.ts backstop).
      for (const e of drainServerAmbientSessionRefusalErrors(filePath, resolveSpanLineCol)) errors.push(e);
    }
  } finally {
    // chunk-namespacing — the per-file loop is done; drop the last file's
    // namespace so nothing emitted AFTER it (shell composition, route
    // splitting) and no emitter invoked later in this process inherits a
    // stale token.
    resetChunkNamespaceState();
    // s430-emit-state-leak — drop the last file's emit-logic state so no later
    // emitter (or the next compile in this process) can read it.
    endEmitLogicFile();
    // S469 r3 — and the last file's variant registries (installed per file above).
    setVariantFieldsForFile(null, null);
    setShadowedVariantNames(null);
    setVariantFieldsForRewriter(null, null);
    setMapCellNamesForRewriter(null);
    // §32 / §47 (S397) — drain the fail-closed `~` floor. DELIBERATELY here in the
    // `finally` and not at the loop tail: the tool (`outputs.set(filePath, toolOutput)`)
    // and library (`libOutput`) paths each leave the iteration by their own `continue`,
    // so a drain at the loop's last statement would collect the browser path only and
    // silently lose the other two. Each CGError carries its own `span.file`, so the
    // drain point decides WHEN diagnostics are collected, not WHICH FILE they blame.
    //
    // ⚑ THE FILE ATTRIBUTION IS SOUND; THE WITHIN-FILE POSITION IS NOT, AND AN EARLIER
    // DRAFT OF THIS COMMENT OVERCLAIMED IT. It read "attributes every diagnostic
    // correctly", which is false at line granularity: `spanFromEstree`
    // (`expression-parser.ts`) hard-codes `line: 1, col: 1`, and some `~` ident nodes
    // additionally carry an ENCLOSING node's byte offset rather than their own.
    // `_tildeDiagSpan` (`emit-expr.ts`) recovers line/col from `span.start` via the
    // §20.6 source registry, which fixes the hard-coded 1:1 — MEASURED on a
    // three-orphan file: 1 of 3 now points at the exact offending statement, the other
    // 2 at a real-but-wrong line, where previously all 3 said 1:1. The remaining 2 are
    // a WRONG OFFSET upstream, which no amount of line/col resolution can repair.
    // Filed; not fixed here. Do not restore the stronger claim.
    // S468 (§19.6.6) — every render-time `!` call an `<errorBoundary>` handles was
    // lowered inside the boundary's catch, or is refused (emit-expr.ts).
    for (const f of files) refuseUnloweredBoundaryChecks(f);
    for (const e of drainTildeUnresolvedErrors()) errors.push(e);
    for (const e of drainExprGuardErrors()) errors.push(e);
    for (const e of drainRefusedLowerings()) errors.push(e);
    for (const e of drainProgramStatementRefusals()) errors.push(e);
  }

  // -------------------------------------------------------------------------
  // E-MW-008 (§20.5.1, S436) — a build that contests application-scope session
  // configuration and cannot say which `<program>` governs a unit.
  //
  // Emitted HERE, after the emission loop, because the facts it needs are produced
  // BY the emission: `session-config-resolve.ts` records a unit whose real
  // three-step resolution fell through to the build-wide stash while session
  // infrastructure was actually being emitted. The driver does not re-derive that
  // (rounds 1-3 did, and each mirror was wrong somewhere new — see the pre-scan).
  //
  // Refuse iff BOTH halves hold:
  //   (a) some `<program>` in the set declares the attribute — otherwise there is
  //       nothing to contest and the language default governs everyone; and
  //   (b) some unit could not be attributed for THAT attribute — otherwise every
  //       unit already answers for itself and nothing is guessed (the shape S433
  //       ruled valid, and the escape this diagnostic's message advertises).
  // Per attribute, because the two are independent: `aaa` declaring only
  // `sessionExpiry` and `zzz` only `session-secure` leaves each inheriting the
  // other's, which is the leak.
  {
    const _unattributable = drainUnattributableSessionUnits();
    if (_multiProgramCompileSet && _unattributable.length > 0) {
      const _declaresAttr = (node: any, name: string): boolean =>
        ((node?.attrs ?? []) as any[]).some((x: any) =>
          x && x.name === name && x.value && x.value.kind === "string-literal");
      const _conflicts = _unattributable.filter((u) =>
        _programSites.some((s) => _declaresAttr(s.node, u.attr)));
      if (_conflicts.length > 0) {
        const _attrs = [...new Set(_conflicts.map((u) => u.attr))].sort();
        // `E-MW-007` prints BASENAMES; match its sibling (review finding F-E).
        const _base = (p: string): string => (p ?? "").replace(/\\/g, "/").split("/").pop() || p;
        // Count NODES but list each distinct source once, and say so — a file may
        // hold more than one `<program>`, which made the old wording claim
        // "2 <program>s (ddd.scrml)" (F-E).
        const _declaringSites = _programSites.filter((s) => _attrs.some((a) => _declaresAttr(s.node, a)));
        const _declaringFiles = [...new Set(_declaringSites.map((s) => _base(s.filePath)).filter(Boolean))];
        const _allFiles = [...new Set(_programSites.map((s) => _base(s.filePath)).filter(Boolean))];
        const _blocked = [...new Set(_conflicts.map((u) => _base(u.filePath)).filter(Boolean))];
        const _nProg = _programDecls.length;
        const _nDecl = _declaringSites.length;
        const _span = (_declaringSites[0]?.node?.span ?? {}) as any;
        const _plural = (n: number, s: string, p: string) => (n === 1 ? s : p);
        errors.push(new CGError(
          "E-MW-008",
          // ⚑ THE FIRST ~110 CHARACTERS MUST CARRY THE REMEDY, AND THAT IS NOT A STYLE
          // CHOICE (S436 round-4 review, F1). `commands/build.js` and `commands/dev.js`
          // both print a CG error as `…slice(0, 120)`, so everything past that is never
          // seen through the real CLI. The first cut of this message opened with the
          // program/file census and was cut mid-word at "…declares session configuration (",
          // destroying every actionable part: the contested attributes, the blocked units,
          // and the remedy. The truncation itself is PRE-EXISTING and applies to every
          // diagnostic — filed separately as `g-cli-truncates-diagnostics-at-120-chars`;
          // this message is written to survive it rather than to wait for it.
          // If you reorder this text, re-measure the first 120 characters.
          `E-MW-008: two applications in one build contest one session cookie; ` +
          `build one application per output directory.\n` +
          `  This build declares ${_nProg} <program>s across ` +
          `${_allFiles.length} ${_plural(_allFiles.length, "file", "files")} ` +
          `(${_allFiles.join(", ")}), and ${_nDecl} of ${_plural(_nDecl, "them declares", "them declare")} ` +
          `session configuration (${_attrs.join(" / ")}) in ${_declaringFiles.join(", ")}.\n` +
          `  The session cookie NAME and lifetime are APPLICATION-scope (§20.5.1): a ` +
          `compiled server mints exactly ONE cookie name, and every unit's session ` +
          `reader is compile-time specialized to that one name, so two applications in ` +
          `one build cannot each carry their own.\n` +
          `  ${_blocked.length} ${_plural(_blocked.length, "unit emits a session cookie", "units emit a session cookie")} ` +
          `but ${_plural(_blocked.length, "does", "do")} not resolve ${_attrs.join(" / ")} ` +
          `${_plural(_blocked.length, "itself", "themselves")}: ${_blocked.join(", ")}. ` +
          `The compiler cannot attribute ${_plural(_blocked.length, "it", "them")} to an owning ` +
          `<program> — §40.8 makes entry identity a BUILD fact, not a file fact, and ` +
          `a second <program> in another file is not yet an error (E-PROGRAM-002's cross-file ` +
          `case is reserved). Applying one program's declaration ` +
          `build-wide silently strips __Host- and Secure from the other's cookie; ` +
          `withholding it splits one program's own units across two disjoint readers, ` +
          `so a login on one route leaves that program's other routes logged out.\n` +
          `  Fix: build one application per output directory, so each unit has exactly ` +
          `one <program>. Declaring ${_attrs.join(" / ")} on every <program> is enough ` +
          `ONLY if no other unit emits a session cookie — the ` +
          `${_plural(_blocked.length, "unit", "units")} named above would still be unattributable.`,
          {
            file: _declaringSites[0]?.filePath ?? "",
            start: _span.start ?? 0, end: _span.end ?? 0,
            line: _span.line ?? 1, col: _span.col ?? 1,
          },
        ));
      }
    }
  }

  // -------------------------------------------------------------------------
  // mpa-shell-clean-urls Sub 2 (2026-05-17) — per-page shell composition.
  //
  // Per SPEC §40.8 v0.3 program shape: the entry file declares the
  // top-level `<program>` (the application shell — header / nav / footer
  // / `<main>` slot), and non-entry-page files (`<page>` openers) declare
  // per-route content. Pre-fix the dev server emitted `app.html` (shell
  // with empty `<main>`) and `pages/X.html` (standalone page body with
  // no chrome) as fully independent files; visiting `/X` showed a page
  // with no header/footer, and `/` showed an empty shell.
  //
  // §40.8.1 normative text is silent on the COMPOSITION mechanism (it
  // resolves the SPA-vs-multi-page-app inference but does not specify
  // whether per-page HTML is per-page-inlined, server-side-templated,
  // or client-side-routed). The user-ratified intent (Machine B PA
  // recommendation 2026-05-17) is per-page-inlined: each per-route HTML
  // contains the shell chrome wrapped around the page body. This shape:
  //   - works with any static file server (S3 / Netlify / Bun.serve)
  //   - requires no client-side router
  //   - composes with the per-route per-role artifact splitter that
  //     landed in v0.3.0 (Approach A)
  //   - keeps each per-route emission self-contained
  //
  // Implementation: post-pass after the per-file emit loop. Find the
  // entry file (the one with `hasProgramRoot: true`), extract its
  // rendered body, find the FIRST `<main ...>...</main>` element to
  // identify the slot, and rewrite each non-entry-page file's html so
  // its body content sits inside the shell's `<main>`.
  //
  // app.scrml disposition (Sub 4 — option (i)): the entry file still
  // emits its own \`dist/app.html\` artifact alongside per-page composed
  // HTMLs. Rationale:
  //   - Adopter-facing inspectable: opening dist/app.html in a browser
  //     shows the shell with the empty <main> placeholder, useful as a
  //     "what does my shell template render to" dev-tool view.
  //   - No conflict with the home route: \`/\` resolves to dist/index.html
  //     (from pages/index.scrml) under the dev server's path-strip
  //     resolution (Sub 1 + Sub 3); app.html only serves at \`/app\`.
  //   - Symmetric with the routes/ legacy convention (entry stays as-is).
  // The alternative (drop app.html standalone emission) was considered
  // and rejected for v0.3.x: it saves one file but removes the
  // dev-tool inspection affordance with no offsetting adopter benefit.
  // Future spec work (§40.8.2?) may formalize the choice.
  //
  // Limitations (acceptable for v0.3.x):
  //   - Reactive bindings inside the shell render with their initial
  //     values on per-page emissions; the shell's app.client.js is
  //     loaded by per-page HTMLs to wire them up.
  //   - Shell composition is purely textual; complex shell structures
  //     (e.g., nested `<main>` slots) are unsupported — the FIRST
  //     `<main>` is the slot.
  //   - When the entry file has no `<main>`, composition is a no-op
  //     (per-page HTMLs remain standalone, matching pre-fix behavior).
  // -------------------------------------------------------------------------
  {
    // Find the entry file. Per §40.8, exactly ONE top-level `<program>`
    // per application; the first file with `hasProgramRoot: true` is
    // the entry. Single-file invocations on a non-entry-page file have
    // no shell — fall through to the no-op branch.
    //
    // ⚑ THIS IS A HEURISTIC, AND `fileShape` DOES NOT FIX IT — do not "migrate"
    // it to `getFileShape(f) === "program"` and call that a correction. The two
    // are the same test; the gap is the QUESTION. Per SPEC §40.8 the entry file
    // is *"the file resolved by the build root"* — a BUILD fact. This site
    // infers it from file CONTENT and takes the first match, and the compiler
    // does not enforce uniqueness ACROSS FILES (`E-PROGRAM-002`'s cross-file case
    // is reserved-not-implemented, §40.8: "TBD — separate diagnostic; not part of
    // Wave 1"; the same-file case fires since S443/S445), so a second
    // program-bearing file in the compile unit is silently ignored here.
    // Closing this needs a build-root entry resolver over the file SET, which
    // is a separate arc.
    // `hasProgramRoot` lives on the FileAST. In the CG pipeline,
    // fileAST can arrive either as `{ filePath, ast: { hasProgramRoot, ... } }`
    // (wrapped — from CE output before unwrapping) or `{ filePath,
    // hasProgramRoot, ... }` (unwrapped — from TS output downstream).
    // Check both shapes for robustness.
    function getHasProgramRoot(f: any): boolean {
      return f?.ast?.hasProgramRoot === true || f?.hasProgramRoot === true;
    }
    // The §21.5 / §38.12.6 / §40.8 file-shape classification, stamped onto the
    // FileAST at the PRECG seam (`compute-pgo-flags.ts:computeFileShape`) and
    // re-stamped by CE. Falls back to the SAME classifier — never to a
    // re-implementation — for an AST that reached codegen without passing those
    // seams (direct-codegen unit tests).
    //
    // ⛑ The wrapped/unwrapped tolerance is now REAL. This read used to collapse
    // to `const inner = f?.ast ?? f` and then look only at `inner`, while its
    // own comment claimed parity with `getHasProgramRoot` — which reads BOTH
    // levels. On the mixed shape the adjacent comment says can occur (`f.ast`
    // present, the field carried on the outer object), the fallback classifier
    // was handed `hasProgramRoot === false` and could answer `non-entry-page`
    // for a `<program>`-bearing file. Reachable only when `fileShape` is
    // unstamped, so it was latent — but the comment was wrong either way.
    // `getHasProgramRoot` is now REUSED rather than re-derived, so the two
    // cannot drift apart again.
    function getFileShape(f: any): string {
      const stamped = f?.ast?.fileShape ?? f?.fileShape;
      if (stamped) return stamped;
      const nodes = f?.ast?.nodes ?? f?.nodes ?? [];
      return classifyFileShape(nodes, getHasProgramRoot(f), programRoleOptionsOf(f));
    }
    let entryFile: any = null;
    for (const f of files) {
      if (getHasProgramRoot(f)) {
        entryFile = f;
        break;
      }
    }

    if (entryFile) {
      const entryFilePath = (entryFile as any).filePath as string;
      const entryOutput = outputs.get(entryFilePath);
      const entryHtml = entryOutput?.html ?? null;
      // basename(...,".scrml") is exactly what NAMES the emitted asset files
      // (the <base>.client.js / <base>.css sites), so referencing it here keeps
      // the shell-composition hrefs matching the actual filenames by
      // construction. It also fixes the Windows asset-path bug for free: win32
      // basename splits on `\`, where the previous `.split("/").pop()` returned
      // the whole native absolute path (baking `C:\...\app` into a browser URL).
      const entryBase = entryFilePath ? basename(entryFilePath, ".scrml") : null;

      // Extract the `<body>...</body>` block from the entry's html. This
      // gives us the rendered shell — header, footer, the `<main>` slot,
      // and everything else inside `<body>`. Defensive: if the entry
      // doesn't have a `<body>` (e.g., library-mode entry), shellBody is
      // null and composition is skipped.
      //
      // Strip the entry's TRAILING `<script>` tags from the shell body —
      // those scripts (runtime + app.client.js) are re-emitted by the
      // per-page composition below so they sit AFTER the composed page
      // body, with correct upToRoot prefixes for nested per-page HTMLs.
      // Without this strip, per-page HTMLs would double-load the runtime
      // and app.client.js (once from the shell body's literal scripts,
      // once from the per-page composition's re-added scripts).
      let shellBody: string | null = null;
      if (entryHtml) {
        // Match the body content greedy-laziest possible. <body[^>]*>
        // tolerates body attrs (the current envelope writes bare <body>
        // but future changes might add classes); the closing </body>
        // anchor is the literal terminator.
        const bodyMatch = entryHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/);
        if (bodyMatch) {
          // Strip a trailing run of <script src="..."></script> tags
          // (including the runtime placeholder + the entry's client.js).
          // The envelope emits these in sequence at the end of <body>;
          // they're identifiable by being the LAST non-whitespace content.
          // The optional `type="module"` group matches the esm-format tags
          // (Unit 3); classic tags carry no type attr, so the group matches
          // empty and the strip is byte-identical to pre-arc behaviour.
          shellBody = bodyMatch[1].replace(
            /(\s*<script(?:\s+type="module")?\s+src="[^"]*"><\/script>)+\s*$/,
            "",
          );
        }
      }

      // navigate-wave1c (SPEC §40.8) — locate the route-content SLOT in the
      // shell body. The slot is MARKER-driven: the FIRST element carrying the
      // `data-scrml-outlet` attribute (the `<outlet>`, §20.8.1). The marker —
      // never the tag — identifies the slot, which is what keeps codegen and
      // the runtime (`querySelector("[data-scrml-outlet]")`) in agreement even
      // though the outlet's tag varies (`<main>` or `<div>`) with the
      // one-landmark invariant.
      //
      // When NO marker is present, fall back to the FIRST bare `<main>` — the
      // static / hard-nav multi-page back-compat path that predates §20.8
      // (`W-OUTLET-ABSENT-SOFT-NAV-DISABLED` already nudges toward an outlet).
      //
      // We slice the shell PRESERVING the slot's wrapper element (prefix up to
      // and including its open tag, suffix from its close tag) and fill its
      // children with the route body. No slot found → composition is a no-op
      // (the per-page HTML emits standalone).
      let slotOpenIdx = -1;
      let slotOpenEndIdx = -1;
      let slotCloseIdx = -1;
      let slotTag: string | null = null;
      let slotOpenTagText = "";
      let slotIsMarked = false;
      if (shellBody) {
        const marked = findOutletMarkedOpenTag(shellBody);
        const openTag = marked ?? findBareMainOpenTag(shellBody);
        slotIsMarked = marked !== null;
        if (openTag) {
          slotTag = openTag.tag;
          slotOpenTagText = openTag.text;
          slotOpenIdx = openTag.index;
          slotOpenEndIdx = slotOpenIdx + openTag.text.length;
          // Find the MATCHING close tag, depth-counted. Do not be tempted back
          // to `indexOf('</' + slotTag + '>')`: that is correct only if the slot
          // is always `<main>` (unnestable per HTML5) AND always empty at emit
          // time. Neither holds — the slot demotes to `<div>` under §20.8.1
          // case 2/3, and an `<outlet>` may carry placeholder children. The
          // naive scan terminated on the first inner `</div>`, producing an
          // unbalanced splice that reparented later siblings and dropped
          // content, with a clean compile and no diagnostic.
          slotCloseIdx = findMatchingCloseIdx(shellBody, slotTag, slotOpenEndIdx);
        }
      }

      // `>=`, not `>` — an EMPTY slot (`<main data-scrml-outlet></main>`, where
      // slotCloseIdx === slotOpenEndIdx) is the NORMAL shape for a soft-nav
      // `<outlet>`: the shell slot holds nothing at emit time and the route
      // content composes in. Under the old `>` an empty shell slot silently
      // no-op'd composition, emitting route pages with no shell chrome at all.
      // `indexOf` returns -1 when there is no close tag, which still fails
      // `>= slotOpenEndIdx`, so a malformed/absent close tag still no-ops.
      const shellAvailable =
        shellBody !== null && slotOpenIdx >= 0 && slotCloseIdx >= slotOpenEndIdx;

      if (shellAvailable && shellBody !== null && slotTag !== null) {
        const shellPrefix = shellBody.slice(0, slotOpenEndIdx);
        const shellSuffix = shellBody.slice(slotCloseIdx);
        // Does the slot currently hold the `<main>` landmark? (With
        // `slotIsMarked` above, this drives the per-page demotion below.)
        const slotHoldsLandmark = slotTag.toLowerCase() === "main";
        // entryClientJs base is needed so per-page HTMLs can <script src=>
        // the shell's app.client.js (so reactive shell elements such as
        // `${VERSION}` in the docs/website shell remain wired).

        for (const [filePath, output] of outputs) {
          if (filePath === entryFilePath) continue;
          if (!output.html) continue;

          // Compose into files whose recorded shape is `"non-entry-page"` — a
          // route file of a multi-page app (§40.8: no `<program>` of its own,
          // declares a top-level `<page>`; the app's single `<program>` is in
          // the entry file).
          //
          // ⛑ This was a HAND COPY of `isNonEntryPageFile`, and it cited
          // "ast-builder.js line 12222" — a line number roughly 7,700 lines
          // stale by the time anyone read it, pointing at an unrelated part of
          // a 20k-line file. That is the failure mode a hand copy has and a
          // recorded fact does not. It now reads the classification stamped at
          // the PRECG seam (`library-shape.js:classifyFileShape`).
          const fileAST = files.find(
            (f) => (f as any)?.filePath === filePath,
          );
          if (!fileAST) continue;
          if (getFileShape(fileAST) !== "non-entry-page") continue;

          // Extract the page's body content from its html envelope —
          // same regex as the entry. The page-tag stripper added to
          // emit-html.ts emits the page's children directly without a
          // wrapping `<page>` tag, so pageBody is the page's content.
          const pageHtml = output.html;
          const pageBodyMatch = pageHtml.match(
            /<body[^>]*>([\s\S]*?)<\/body>/,
          );
          if (!pageBodyMatch) continue;
          const pageBodyRaw = pageBodyMatch[1];

          // Strip the trailing `<script>` tags that the envelope emitted
          // for this page's own runtime / dependencies / client.js — we
          // re-append a composed script set below.
          //
          // GH #235 follow-on: this must strip the WHOLE trailing RUN, which is
          // what the `(...)+\s*$` repeated group does — the same form the
          // shell-side strip above already uses. The previous shape was two
          // single-tag strips, which handled exactly the two-tag envelope
          // `[runtime][page.client.js]`. A page with its OWN cross-file `.scrml`
          // dep emits THREE (`[runtime][dep.client.js][page.client.js]`), so one
          // tag survived — the RUNTIME tag, at the page's own un-prefixed path.
          // The composition then appended its own runtime tag, and the composed
          // document carried two: at dist root, the identical URL twice (the
          // second classic <script> dies on `Identifier '_scrml_state' has
          // already been declared`); from a nested route dir, a leading tag whose
          // relative path 404s. Pre-existing, surfaced by the #235 reproducer.
          const pageBodyStripped = pageBodyRaw.replace(
            /(\s*<script(?:\s+type="module")?\s+src="[^"]*"><\/script>)+\s*$/,
            "",
          );

          // navigate-wave1c — the ONE-LANDMARK invariant across files (SPEC
          // §20.8.1 case 3 / §40.8). The shell's outlet took the `<main>`
          // landmark because the SHELL file had no author `<main>` — but this
          // route body lives in another file, and it may carry its own
          // `<main>`. Composing it into a `<main>` slot would nest two `<main>`
          // elements in the composed document: invalid HTML, and precisely the
          // silent cross-file defect the per-file check cannot see.
          //
          // The route owns the landmark, so the SLOT demotes to a `<div>` — for
          // THIS page only (a sibling route with no `<main>` still composes
          // into the `<main>` slot and keeps the document landmarked). The
          // marker rides along unchanged, so the slot is still the slot.
          //
          // The DEMOTION is scoped to the MARKED slot deliberately. The
          // back-compat bare-`<main>` slot is the author's own `<main>`
          // element, not a synthetic outlet region; rewriting the author's tag
          // there would silently change long-standing static-MPA output.
          //
          // The bare-`<main>` path is NOT otherwise untouched by this PR, and
          // an earlier revision of this comment wrongly claimed it was. Two
          // behaviours changed, both fixes, both now pinned by tests (§8):
          //   - an EMPTY `<main></main>` slot now composes. The slot-bounds
          //     test was `>` and is now `>=`; under `>` an empty slot silently
          //     no-op'd composition and route pages emitted with no shell
          //     chrome at all.
          //   - `<MAIN>` (any casing) now matches. The prior slot regex was
          //     case-sensitive.
          // Byte-parity on the real corpus is unaffected — neither shape occurs
          // in `examples/23-trucking-dispatch` or `docs/website`, both of which
          // are verified byte-identical to base.
          const routeOwnsLandmark =
            slotIsMarked && slotHoldsLandmark && htmlHasMainElement(pageBodyStripped);

          // The MIRROR of routeOwnsLandmark: RE-PROMOTE a demoted slot when the
          // only author `<main>` was the outlet's own PLACEHOLDER — which
          // composition discards.
          //
          // `treeHasAuthorMain` (emit-html) counts every `<main>` in the tree,
          // including one inside an `<outlet>` body. That is the RIGHT call for
          // a document where the placeholder actually renders (a single-file
          // shell with no routes composing in) and the WRONG call here, because
          // composing replaces the slot's children — the placeholder `<main>`
          // never reaches the composed document. Left uncorrected, an
          // `<outlet><main>skeleton</main></outlet>` shell demoted the slot and
          // every composed route emitted with ZERO `<main>` landmarks, where
          // base emitted one.
          //
          // Emit-time cannot distinguish those two futures; composition can, so
          // the correction belongs HERE rather than in `treeHasAuthorMain`.
          // (Simply skipping `<outlet>` bodies there fixes the composed case and
          // breaks the rendered-placeholder case, which then emits two `<main>`.)
          // Promote only when nothing else claims the landmark: no `<main>`
          // survives in the shell outside the slot, and the route brings none.
          const shellOutsideSlot =
            shellPrefix.slice(0, shellPrefix.length - slotOpenTagText.length) + shellSuffix;
          const slotShouldPromote =
            slotIsMarked &&
            !slotHoldsLandmark &&
            !routeOwnsLandmark &&
            !htmlHasMainElement(shellOutsideSlot) &&
            !htmlHasMainElement(pageBodyStripped);

          const pageShellPrefix = routeOwnsLandmark
            ? shellPrefix.slice(0, shellPrefix.length - slotOpenTagText.length) +
              retagOpenTag(slotOpenTagText, "div")
            : slotShouldPromote
              ? shellPrefix.slice(0, shellPrefix.length - slotOpenTagText.length) +
                retagOpenTag(slotOpenTagText, "main")
              : shellPrefix;
          const pageShellSuffix = routeOwnsLandmark
            ? "</div>" + shellSuffix.slice(`</${slotTag}>`.length)
            : slotShouldPromote
              ? "</main>" + shellSuffix.slice(`</${slotTag}>`.length)
              : shellSuffix;

          // Compose: shell prefix (everything up to and including the slot's
          // opening tag) + page body + shell suffix (the slot's closing tag and
          // everything after it).
          const composedBody =
            pageShellPrefix + "\n" + pageBodyStripped + "\n" + pageShellSuffix;

          // Re-emit the script set on the composed body. The shell's
          // app.client.js is added FIRST (so its const declarations are
          // in scope before any per-page wiring runs), then the page's
          // own client.js. Both load against the shared runtime.
          //
          // pathFromPageToEntry: resolve a relative href from this
          // page's dist dir to the entry's dist dir so the <script src>
          // works regardless of nesting depth. mpa-shell-clean-urls
          // Sub 1 strips `pages/` from dist paths, so the entry is at
          // dist root and per-page files may be at dist/X/ —
          // computing the relative path keeps the script ref correct
          // for any depth.
          //
          // Derive the page's dist-subdir depth from its source dir RELATIVE to
          // the entry's dir (node `relative` is platform-correct — win32 splits
          // on `\`), then drop a leading `pages/` segment (mpa-shell Sub 1 strips
          // `pages/` from dist paths, so a `pages/X/` source emits at dist `X/`).
          // Using `relative` instead of raw-path regexes avoids two bugs the old
          // `/pages/`-hardcoded chain had: leaking a native `\` (or absolute)
          // prefix into the depth on Windows, and mis-counting a `<page>` file
          // authored OUTSIDE a `pages/` dir. `pages` alone → depth 0; `pages/X`
          // → depth 1; a non-`pages/` `admin/x.scrml` → its true relative depth.
          // g-uptoroot-vs-distrel-anchor-mismatch — anchor the depth on the DIST
          // layout (`cgOutputBaseDir`, the real write root that `pathFor` /
          // `toDistRel` / the own-document `ownUpToRoot` at ~:2399 all use), NOT
          // on the ENTRY file's dir. The two coincide only when the entry sits at
          // the base or base/pages; a shell entry in some OTHER subdir (e.g.
          // `shell/app.scrml`) makes `relative(dirname(entryFilePath), …)` count
          // the `shell/`→`pages/` hop as depth, so a root-level route emitted the
          // shell's assets as `../../app.css` — escaping the dist root. The
          // dist-relative anchor gives the route's TRUE depth below dist.
          const pageRelDir = (cgOutputBaseDir
            ? relative(cgOutputBaseDir, dirname(filePath))
            : relative(dirname(entryFilePath), dirname(filePath)))
            .replace(/\\/g, "/")
            .replace(/^pages(?:\/|$)/, "");
          const depth = pageRelDir
            ? pageRelDir.split("/").filter(Boolean).length
            : 0;
          const upToRoot = depth > 0 ? "../".repeat(depth) : "";

          // g-uptoroot-vs-distrel-anchor-mismatch, DESTINATION half (S419).
          // `upToRoot` only climbs from this page to the dist ROOT; it says
          // nothing about where a shell asset actually LIVES. The shell entry's
          // `<entryBase>.css` / `<entryBase>.client.js` are written next to the
          // entry's own document (api.js `pathFor`), so a shell at
          // `shell/app.scrml` emits `dist/shell/app.css` — and the bare
          // `${upToRoot}app.css` this used to write resolved to `dist/app.css`,
          // a 404. With the shell bundle 404'd, every piece of shell-chrome
          // reactivity in the composed route was dead (a nav `href="${…}"`
          // shipped as the empty SSR placeholder —
          // g-composed-route-drops-the-attr-tpl-effect; that effect lives in the
          // shell bundle, which this document already lists).
          //
          // ONE computation for every shell asset the composed document
          // references: the dist-relative path from THIS page's dist dir to the
          // asset's real dist location — the model `computeDependencyClientScripts`
          // already uses for the shell's dependencies. For a shell at the dist
          // root (or at `pages/`) this is byte-identical to `${upToRoot}<name>`.
          // With no dist base (no write layout to model) the pre-S419 form stands.
          const pageDistDir = cgOutputBaseDir
            ? dirname(toDistRelPath(cgOutputBaseDir, filePath))
            : null;
          const entryDistDir = cgOutputBaseDir
            ? dirname(toDistRelPath(cgOutputBaseDir, entryFilePath))
            : null;
          const shellAssetRef = (name: string, atDistRoot: boolean): string =>
            pageDistDir !== null && entryDistDir !== null
              ? distRelRef(pageDistDir, atDistRoot ? name : `${entryDistDir}/${name}`)
              : `${upToRoot}${name}`;

          // GH #235 — the composed document rebuilds its ENTIRE script set from
          // scratch (the page's original tags were stripped above), so every
          // `<script>` a route page needs has to be re-derived HERE. Pre-fix
          // this emitted only the two BUNDLES and silently dropped both
          // dependency sets: the shell's `app.client.js` opens with
          // `const { rolePath } = _scrml_modules["models/auth.client.js"]`, the
          // registering `models/auth.client.js` was never loaded on a child
          // page, and every route except the shell's own died at the top of the
          // bundle IIFE with `Cannot destructure property 'rolePath' of
          // '_scrml_modules[...]' as it is undefined` — client boot dead
          // app-wide. `dist/app.html` worked because the shell goes through the
          // OWN-document path (~:2229), where the deps ARE emitted.
          //
          // Ordering is the contract, not mere presence: classic `<script>` eval
          // is sequential, so each dependency's `_scrml_modules[...] = {...}`
          // footer must run BEFORE the bundle whose top-level destructure reads
          // it. Hence deps-before-bundle, twice, in this order:
          //
          //   shell deps -> shell bundle -> page deps -> page bundle
          //
          // The relative order of the two BUNDLES is unchanged from pre-#235 —
          // this is purely additive.
          const scriptParts: string[] = [];
          const seenScriptSrc = new Set<string>();
          const pushScript = (src: string): void => {
            // A dep shared by the shell and the page must load ONCE. Both sets
            // resolve against the SAME host dist dir, so a shared dep yields an
            // identical src string and this compares exactly. The kept
            // occurrence is the earlier one, which still precedes both bundles.
            if (seenScriptSrc.has(src)) return;
            seenScriptSrc.add(src);
            scriptParts.push(`<script${scriptModuleTypeAttr} src="${src}"></script>`);
          };
          // Use the existing closing-script lines from the page's
          // original envelope — the runtime placeholder is per-file but
          // identical across files (substituted in the same post-pass
          // below), so we can either keep the page's runtime tag (which
          // is what we strip-and-readd) or take the entry's. We use the
          // page's existing runtime tag with the relative-up prefix.
          if (entryOutput?.clientJs && entryBase) {
            // The SHELL's transitive deps, resolved against THIS page's dist dir.
            for (const depSrc of computeDependencyClientScripts(
              entryFilePath,
              importGraphInput,
              cgOutputBaseDir,
              filePath,
            )) {
              pushScript(depSrc);
            }
            pushScript(shellAssetRef(`${entryBase}.client.js`, false));
          }
          // Re-add the page's own client.js (was stripped above). basename
          // (win32-aware, matches the asset-naming sites) — not a hand-rolled
          // `.split("/").pop()`, which mis-handles native `\` on Windows and a
          // literal `\` in a POSIX filename.
          const pageBase = basename(filePath, ".scrml");
          if (output.clientJs) {
            // The PAGE's own transitive deps — dropped by the same omission.
            for (const depSrc of computeDependencyClientScripts(
              filePath,
              importGraphInput,
              cgOutputBaseDir,
            )) {
              pushScript(depSrc);
            }
            pushScript(`${pageBase}.client.js`);
          }

          // Find the runtime <script src=...> in the original pageHtml.
          // At post-emit time the src is the placeholder
          // `__SCRML_RUNTIME_FILENAME_PLACEHOLDER__`; the existing
          // Phase B 3.3 post-pass below substitutes it for the final
          // hashed filename. We rewrite the placeholder's href with the
          // upToRoot prefix so the substituted runtime URL resolves
          // from the per-page HTML's nested dist dir.
          // The optional `type="module"` group matches the esm-format runtime
          // tag (Unit 3); classic emits no type attr so the group matches empty.
          const runtimeMatch = pageHtml.match(
            /<script(?:\s+type="module")?\s+src="([^"]*)"><\/script>/,
          );
          let runtimeTagRewritten: string | null = null;
          if (runtimeMatch) {
            const src = runtimeMatch[1];
            // Only rewrite the runtime placeholder, not the page's
            // own client.js (which is at the same nested dir as the
            // page itself and uses just basename).
            if (src.includes("__SCRML_RUNTIME_FILENAME_PLACEHOLDER__")) {
              if (src.startsWith("/") || /^https?:/.test(src)) {
                runtimeTagRewritten = runtimeMatch[0];
              } else {
                // Strip ANY leading relative prefix (`./`, or one-or-more `../`)
                // the own-document path already baked in, then apply THIS page's
                // composition `upToRoot`. Own-document now emits a depth prefix
                // for nested pages (g-runtime-script-tag-not-depth-prefixed), so
                // a bare `src.replace(/^\.\//, "")` would leave that prefix in
                // place and stack a second `upToRoot` on top → `../../../../`
                // (double-prefix, the dominant regression risk). Normalizing to
                // the bare placeholder here makes the composed result invariant
                // to whatever the own-document path emitted — SINGLE prefix,
                // byte-identical to pre-fix composed output.
                const bareSrc = src.replace(/^(?:\.\.?\/)+/, "");
                // The shared runtime is written ONCE at the dist root.
                runtimeTagRewritten = `<script${scriptModuleTypeAttr} src="${shellAssetRef(bareSrc, true)}"></script>`;
              }
            }
          }

          // Build the replacement body. Use the FUNCTION form of
          // `String.prototype.replace` so the replacement string is
          // treated as a literal — the 2-arg string form interprets
          // `$&`, `$'`, `$\``, `$N` etc. as backreferences, which
          // breaks pages whose markup contains literal `$&` (e.g. a
          // `<code>$&#123;expr&#125;</code>` block used to render
          // literal `${expr}` text in docs). With the string form,
          // each `$&` in `composedBody` would be substituted for the
          // matched `<body>...</body>` chunk, recursively re-injecting
          // the shell and producing 3+ stacked body blocks.
          //
          // Defensive: prefer the LAST `</body>` in the document over
          // the first. The non-greedy `[\s\S]*?` regex would mis-match
          // if pageBody itself contained literal `</body>` (e.g. a docs
          // page discussing the `<body>` HTML element without entity
          // escapes). Anchoring on the document's actual final
          // `</body>` keeps the extraction robust even if a future
          // page slips literal body markup into a code example.
          const bodyOpenMatch = pageHtml.match(/<body[^>]*>/);
          const lastBodyClose = pageHtml.lastIndexOf("</body>");
          const replacementBody = `<body>\n${composedBody}\n${runtimeTagRewritten ? runtimeTagRewritten + "\n" : ""}${scriptParts.join("\n")}\n</body>`;
          let composedHtml = pageHtml;
          if (
            bodyOpenMatch &&
            bodyOpenMatch.index !== undefined &&
            lastBodyClose > bodyOpenMatch.index
          ) {
            composedHtml =
              pageHtml.slice(0, bodyOpenMatch.index) +
              replacementBody +
              pageHtml.slice(lastBodyClose + "</body>".length);
          }

          // Add the entry's CSS link so shell styles (Tailwind utility
          // classes used by header/footer/nav) reach per-page HTMLs.
          // The entry CSS lives at `<entryBase>.css` next to the entry's own
          // document (which may itself sit in a subdir); per-page HTMLs may be
          // nested, so resolve page-dir → entry-dir.
          if (entryOutput?.css && entryBase) {
            const entryCssTag = `  <link rel="stylesheet" href="${shellAssetRef(`${entryBase}.css`, false)}">`;
            // Insert right before the </head> so it appears AFTER the
            // page's own CSS (so per-page CSS — which is more specific
            // — wins on conflicts, consistent with the page-content-
            // overrides-shell intent).
            //
            // Use the function form of `.replace()` here too so any
            // future `$&`/`$N` chars in `entryCssTag` are treated
            // literally — defense in depth for the same class of bug
            // fixed above.
            composedHtml = composedHtml.replace(
              /<\/head>/,
              () => `${entryCssTag}\n</head>`,
            );
          }

          outputs.set(filePath, { ...output, html: composedHtml });
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // v0.3.x SPA tree-shake Phase B 3.1 + 3.3 — shared-runtime union + hash.
  //
  // In `embedRuntime: true` mode each per-file client.js carries its own
  // tree-shaken runtime; the shared runtime is not produced. The legacy
  // path (`!embedRuntime`) used to ship the entire `SCRML_RUNTIME`
  // template verbatim regardless of which chunks the compile unit
  // actually used. Phase B 3.1 closes that gap by assembling the
  // runtime from the UNION of `usedRuntimeChunks` across every file's
  // CompileContext.
  //
  // Phase B 3.3 then content-hashes the assembled runtime (FNV-1a over
  // its bytes) and embeds the hash in the runtime filename so adopters
  // serving the runtime from a stable URL get a deterministic
  // cache-busting key: changing which `.scrml` files are in the build
  // (or which chunk-gate predicates fire) flips the hash, but compiling
  // the same source set twice produces a byte-identical filename.
  //
  // Substitution: per-file emission writes a placeholder
  // (`RUNTIME_FILENAME_PLACEHOLDER`) wherever the filename would appear
  // (`// Requires: <filename>` line in client.js + `<script src=...>`
  // tag in HTML). Once the final hashed filename is computed below, we
  // pass over every output's `clientJs` and `html` and substitute.
  // -------------------------------------------------------------------------
  let runtimeJs: string | null = null;
  let runtimeFilename: string = RUNTIME_FILENAME;
  // ESM chunks arc (Unit 3) — the CLASSIC assembled runtime slice, captured
  // before the esm transform, so the per-route chunk esm conversion (below,
  // after route-splitting) can derive the runtime-export universe exactly as the
  // per-file `output.clientJs` path does.
  let classicRuntimeSliceForChunks: string | null = null;
  if (!embedRuntime) {
    // Union usedRuntimeChunks across every compiled file in this run.
    // Always include the always-present set (`core`, `scope`) so files that
    // skipped CG (library mode, empty workers, fixture files with no AST
    // features) still produce a runnable runtime. (S461: `errors` left this set —
    // a file that needs it carries it in its own usedRuntimeChunks; the retired
    // `transitions` name, which no longer names a chunk, is dropped too.)
    const union = new Set<string>();
    for (const ctx of cgContextByFile.values()) {
      for (const name of ctx.usedRuntimeChunks) union.add(name);
    }
    union.add("core");
    union.add("scope");
    applyChunkDependencies(union);
    runtimeJs = assembleRuntime(union);
    // Capture the CLASSIC slice (its top-level decls are the runtime-export
    // universe) before the esm transform, for the per-route chunk conversion.
    classicRuntimeSliceForChunks = runtimeJs;

    // ESM chunks arc (Unit 1) — under `--module-format=esm`, transform the
    // assembled (post-slice) runtime into a valid ES module: the R1 meta-block
    // dep-tracking rework, redeclare-guard simplification, and a derived
    // `export { … }` surface (see codegen/runtime-esm.ts). Applied AFTER slicing
    // so the export set names only the symbols that survived tree-shaking (an
    // export of a shaken-out name would be a link error) and BEFORE the content
    // hash so the esm bytes get their own cache key and `classic` stays hash-
    // identical to pre-arc output. `classic` (the default) is a no-op here.
    if (moduleFormat === "esm") {
      runtimeJs = toEsmRuntime(runtimeJs);
    }

    // S459 (§47.9.9) — the production strip, at the runtime's final-bytes point: AFTER
    // `assembleRuntime` (whose chunk boundaries are marker COMMENTS — stripping earlier would
    // erase them) and the esm transform, BEFORE the content hash, so the hash names the bytes
    // that ship and every later reader (the §2.2.1 emit gate, the write) sees those bytes.
    // `classicRuntimeSliceForChunks` keeps the unstripped slice: it is read only for its
    // top-level declaration names, which the strip cannot change (token-identical).
    runtimeJs = shipStripped(runtimeJs, RUNTIME_FILENAME);

    // Phase B 3.3 — content-hash the assembled runtime. FNV-1a 32-bit
    // (the same primitive used for §47 type-encoding and §47.5 per-chunk
    // content-addressing per A-4.6). 8-char base36 entropy; collision
    // risk for a per-build shared runtime is negligible.
    const hash = fnv1aHash(runtimeJs);
    // Splice the hash into the legacy `scrml-runtime.js` shape →
    // `scrml-runtime.<hash>.js`. Keep the suffix derivation tied to
    // `RUNTIME_FILENAME` (current value: "scrml-runtime.js") so a
    // future template change cascades naturally.
    const dotIdx = RUNTIME_FILENAME.lastIndexOf(".");
    const base = dotIdx === -1 ? RUNTIME_FILENAME : RUNTIME_FILENAME.slice(0, dotIdx);
    const ext = dotIdx === -1 ? "" : RUNTIME_FILENAME.slice(dotIdx);
    runtimeFilename = `${base}.${hash}${ext}`;

    // Substitute the placeholder in every output's clientJs and html.
    // Files that don't ship a `<script src=...>` runtime reference (e.g.
    // library-mode or worker-only outputs) are unaffected — the
    // placeholder is absent and the `replaceAll` is a no-op.
    for (const [path, out] of outputs) {
      let mutated = false;
      let nextClient = out.clientJs ?? null;
      let nextHtml = out.html ?? null;
      if (nextClient && nextClient.includes(RUNTIME_FILENAME_PLACEHOLDER)) {
        nextClient = nextClient.split(RUNTIME_FILENAME_PLACEHOLDER).join(runtimeFilename);
        mutated = true;
      }
      if (nextHtml && nextHtml.includes(RUNTIME_FILENAME_PLACEHOLDER)) {
        nextHtml = nextHtml.split(RUNTIME_FILENAME_PLACEHOLDER).join(runtimeFilename);
        mutated = true;
      }
      if (mutated) {
        outputs.set(path, { ...out, clientJs: nextClient, html: nextHtml });
      }
    }
  }

  // §20.8.2 step 0 — the build identity (build-identity.ts). Hashed over the
  // assembled client code (runtime + every chunk) with the placeholder still in place (so the
  // identity cannot depend on itself), then substituted into every page and chunk.
  // Runs in BOTH runtime modes and BEFORE the per-route splitter below reads
  // `clientJs`. Deterministic: same sources + compiler → same identity.
  {
    const buildId = computeBuildIdentity(outputs.values(), runtimeJs);
    for (const [path, out] of outputs) {
      const nextClient = substituteBuildIdentity(out.clientJs ?? null, buildId);
      const nextHtml = substituteBuildIdentity(out.html ?? null, buildId);
      if (nextClient !== (out.clientJs ?? null) || nextHtml !== (out.html ?? null)) {
        outputs.set(path, { ...out, clientJs: nextClient, html: nextHtml });
      }
    }
  }

  // §51.5.1 (S28 slice 3) — drain E-ENGINE-001 compile errors accumulated
  // by emit-machines during this compile.
  const machineErrors = drainMachineCodegenErrors();
  if (machineErrors.length > 0) errors.push(...machineErrors);

  // Reset the Tier 2 hoist singleton so a subsequent compile in the same
  // process (persistent server, test harness) starts clean.
  setBatchLoopHoists(null);
  // S79 C.2 — same lifecycle for the batch-in-list cap override.
  setBatchInListCap(null);

  // -------------------------------------------------------------------------
  // S91 A-4.1 — Per-route artifact splitter (SPEC §40.9.7).
  //
  // Opt-in via `CgInput.emitPerRoute === true` per OQ-A4-F (S91
  // ratification). When set, iterate the Stage 7.6 ReachabilityRecord's
  // per-(EP, role) ChunkPlan shape and produce per-(EP, role, tier)
  // chunk descriptors. At A-4.1 each chunk carries an empty `payloadJs`
  // and placeholder hash; A-4.2..A-4.7 fill these in incrementally.
  //
  // Splitter diagnostics are surfaced into the standard `errors` array
  // so existing collectErrors machinery in api.js routes them
  // alongside per-file emit errors. No diagnostics are produced at
  // A-4.1 (W-CG-CHUNK-* lints land at A-4.7).
  //
  // When `emitPerRoute` is false (default), the splitter is NOT
  // invoked — per-file emission proceeds unchanged and the chunks /
  // chunksManifest fields are absent from the output.
  // -------------------------------------------------------------------------
  let chunks: Map<ChunkKey, ChunkOutput> | undefined;
  let chunksManifest: ChunksManifest | undefined;
  // s444-csp-inline-chunks — the build's chunk-activation script + its
  // content-addressed dist-root filename (set by the A-4.7 augmentation pass).
  let chunksBootJs: string | undefined;
  let chunksBootFilename: string | undefined;
  if (emitPerRoute && reachabilityRecordInput) {
    // ESM chunks arc (Unit 3) — convert per-route chunk payloads to ES modules.
    //
    // Under `--module-format=esm` the role-bootstrap injects the per-role INITIAL
    // chunk as a `<script type="module">` (emit-html.ts), and U4 will `import()`
    // the tier chunks. But the route-splitter emits each chunk as a CLASSIC IIFE
    // that calls runtime functions (`_scrml_reactive_set` / `_scrml_chunk_mount` /
    // …) as FREE GLOBALS. The esm runtime is a MODULE — it `export`s those, it
    // does not globalize them — so a module-scoped chunk would throw an uncaught
    // `ReferenceError` on load (`--emit-per-route --module-format=esm` was
    // browser-DOA before this). Run each non-empty payload through the SAME
    // `toEsmClientChunk` transform the per-file `output.clientJs` uses: the
    // footer/registry passes are no-ops for these mount-by-id chunks; the
    // runtime-import surface, the shared-mutable-global bridge, and the fail-loud
    // guard are what apply. The runtime import points at the FINALIZED runtime
    // filename via an explicit `../`-depth URL — per-route chunks are written RAW
    // to `<route-segment>/<Role>.<tier>.<hash>.js` (a URL route segment, never a
    // source `pages/` path, NOT `pages/`-stripped) with the runtime at dist root,
    // so the placeholder-substitution + `stripPagesPrefix` logic of the per-file
    // path does not apply. Gated on `!embedRuntime` (esm needs a standalone
    // runtime module to import from), mirroring the per-file path.
    //
    // S461 (§47.9.9 "one reader") — the transform runs INSIDE `finalizeChunkHash`, BEFORE the
    // strip and the content hash (it used to run here, after both: an esm chunk shipped the
    // transform's header comment + import line unstripped, and its filename hash named the
    // pre-transform bytes). The chunk's directory depth is fixed before its hash is known.
    const esmPayload =
      moduleFormat === "esm" && !embedRuntime && classicRuntimeSliceForChunks !== null
        ? (payloadJs: string, filename: string): string => {
            const depth = filename.split("/").length - 1;
            const runtimeUrl = (depth > 0 ? "../".repeat(depth) : "./") + runtimeFilename;
            return toEsmClientChunk(payloadJs, {
              runtimeSlice: classicRuntimeSliceForChunks as string,
              runtimePlaceholder: runtimeFilename, // unused when runtimeUrl is set
              importerDistDir: ".", // unused when runtimeUrl is set
              runtimeUrl,
            });
          }
        : undefined;
    const splitterResult = emitPerRouteChunks({
      reachabilityRecord: reachabilityRecordInput,
      cgContextByFile,
      perFileOutputs: outputs,
      // Q-OPEN-5 — forward the CLI-supplied `--chunk-size-budget`
      // value (or `undefined` for "use default" / "flag absent").
      chunkSizeBudgetBytes,
      // §47.9.9 — inside `finalizeChunkHash`: esm transform, then strip, then hash.
      ...(esmPayload ? { esmPayload } : {}),
      ...(stripShippedJs ? { shipPayload: shipStripped } : {}),
    });
    chunks = splitterResult.chunks;
    chunksManifest = splitterResult.manifest;
    if (splitterResult.diagnostics.length > 0) {
      errors.push(...splitterResult.diagnostics);
    }

    // -------------------------------------------------------------------------
    // A-4.7 — Per-route HTML augmentation pass.
    //
    // For each per-file output that has a non-empty HTML body AND owns at
    // least one entry-point in the ReachabilityRecord, augment the HTML
    // with the chunk-activation scaffolding emitted by
    // `emit-html.ts:augmentHtmlForChunks`:
    //
    //   - `<link rel="modulepreload">` for non-empty tier-1 chunks.
    //   - `<script src="/scrml-chunks.<hash>.js" data-scrml-route="…">` — the
    //     build's same-origin chunk-activation script (`buildChunksBootJs`):
    //     the route-keyed `_SCRML_CHUNKS` manifest (runtime
    //     `_scrml_prefetch_tier2` lookup + bootstrap dispatch) and the
    //     role-detection bootstrap (localStorage > cookie >
    //     <meta name="scrml-role"> > "_anonymous"). NOT inline — see
    //     s444-csp-inline-chunks in `buildChunksBootJs`.
    //
    // Per OQ-A4-E ratification (S91): ONE HTML per route + role-detection
    // bootstrap loads the per-role initial chunk. No per-(route, role)
    // HTML variance.
    //
    // The augmentation is a string-replace pass over each file's
    // pre-composed HTML (preserves all upstream HTML emit invariants —
    // documentary <meta>, transitions, modulepreload for runtime, etc.).
    // -------------------------------------------------------------------------
    if (chunks && chunks.size > 0) {
      // Build the EpId → routePath lookup once. The lookup combines two
      // sources:
      //   1. `<file>#page@<route>` EpIds expose the route trailing the
      //      `@` directly.
      //   2. `<file>#program` and `<file>#page-<N>` EpIds resolve via
      //      `safeRouteMap.pages` (file path → PageRoute with urlPattern).
      const epIdToRoutePath = new Map<string, string>();
      const pagesByFile = safeRouteMap.pages as Map<string, any> | undefined;
      for (const [, chunk] of chunks) {
        const epId = String(chunk.entryPointId);
        if (epIdToRoutePath.has(epId)) continue;
        // Case 1: explicit route after `#page@`.
        const pageAtIdx = epId.indexOf("#page@");
        if (pageAtIdx !== -1) {
          const route = epId.substring(pageAtIdx + "#page@".length);
          if (route !== "") {
            epIdToRoutePath.set(epId, route);
            continue;
          }
        }
        // Case 2: `<file>#program` — derive from RouteMap.pages.
        const programIdx = epId.indexOf("#program");
        if (programIdx !== -1) {
          const filePart = epId.substring(0, programIdx);
          if (pagesByFile && typeof pagesByFile.get === "function") {
            const pageEntry = pagesByFile.get(filePart);
            const urlPattern = (pageEntry as { urlPattern?: unknown })?.urlPattern;
            if (typeof urlPattern === "string" && urlPattern !== "") {
              epIdToRoutePath.set(epId, urlPattern);
              continue;
            }
          }
          // Fallback: SPA root → `/`. This is the dominant case when a
          // single `<program>` file declares the app entry without
          // file-based routing.
          epIdToRoutePath.set(epId, "/");
          continue;
        }
        // Case 3: `<file>#page-<N>` — positional. Best-effort: use the
        // file's first registered PageRoute as a stand-in. Test fixtures
        // that bypass RI land here; production pipelines should use
        // case 1 (the `<route>` form).
        const pageIdxIdx = epId.indexOf("#page-");
        if (pageIdxIdx !== -1) {
          const filePart = epId.substring(0, pageIdxIdx);
          if (pagesByFile && typeof pagesByFile.get === "function") {
            const pageEntry = pagesByFile.get(filePart);
            const urlPattern = (pageEntry as { urlPattern?: unknown })?.urlPattern;
            if (typeof urlPattern === "string" && urlPattern !== "") {
              epIdToRoutePath.set(epId, urlPattern);
              continue;
            }
          }
          // No RouteMap entry — fall through; the bootstrap warns at
          // runtime but the HTML stays well-formed.
        }
      }

      // Build a per-file lookup: filePath → EpIds (preserving the
      // canonical Map iteration order from RS output).
      const epIdsByFile = new Map<string, string[]>();
      for (const [, chunk] of chunks) {
        const epId = String(chunk.entryPointId);
        const hashIdx = epId.indexOf("#");
        if (hashIdx === -1) continue;
        const filePath = epId.substring(0, hashIdx);
        let list = epIdsByFile.get(filePath);
        if (!list) {
          list = [];
          epIdsByFile.set(filePath, list);
        }
        if (!list.includes(epId)) list.push(epId);
      }

      // s444-csp-inline-chunks — the manifest + role-detection bootstrap ship
      // as ONE same-origin, content-addressed file at the dist root (never an
      // inline `<script>`: `headers="strict"` pins `default-src 'self'`, which
      // refuses inline script). Every page references it by root-absolute URL
      // — the manifest's own chunk URLs are root-absolute already.
      // S459 (§47.9.9) — stripped before its content hash, so the name covers the shipped bytes.
      chunksBootJs = shipStripped(
        buildChunksBootJs({ chunks, epIdToRoutePath, moduleFormat }),
        `${CHUNKS_BOOT_BASENAME}.js`,
      );
      chunksBootFilename = `${CHUNKS_BOOT_BASENAME}.${fnv1aHash(chunksBootJs)}.js`;
      const chunksBootSrc = `/${chunksBootFilename}`;

      // Augment each file's HTML in place. Files without HTML
      // (library mode, worker bundles, fixture files with no markup)
      // are skipped — the augmenter would have nothing to inject into.
      for (const [filePath, output] of outputs) {
        if (!output.html) continue;
        const fileEpIds = epIdsByFile.get(filePath);
        if (!fileEpIds || fileEpIds.length === 0) continue;
        const augmented = augmentHtmlForChunks({
          html: output.html,
          chunks,
          fileEntryPointIds: fileEpIds,
          epIdToRoutePath,
          chunksBootSrc,
        });
        // Avoid mutating the existing output object reference; replace
        // the HTML field on a fresh shallow copy. (`output` is the
        // value previously written to `outputs`; reassigning is safe.)
        outputs.set(filePath, { ...output, html: augmented });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // PGO P1.1 (S102) — emit the aggregated `[CG-EMIT]` breakdown.
  //
  // Sorted descending by total ms so the hottest emit paths surface
  // first. Percentage column is computed against the elapsed CG wall
  // time captured at function entry (`cgStart`); this matches the
  // outer `[CG] Nms` line emitted by api.js:stage(), so adopters can
  // cross-reference the breakdown against the existing top-line
  // pipeline log. Sum of percentages is typically < 100 because
  // un-instrumented work (analysis pass, route-splitter, post-pass
  // shell composition, runtime-union assembly) is part of CG wall
  // time but not part of the per-emit-* surface.
  // ---------------------------------------------------------------------------
  if (debugPerf && cgEmitTotals.size > 0) {
    const cgElapsed = performance.now() - cgStart;
    const rows = [...cgEmitTotals.entries()].sort((a, b) => b[1] - a[1]);
    for (const [name, total] of rows) {
      const pct = cgElapsed > 0 ? (total / cgElapsed) * 100 : 0;
      log(`  [CG-EMIT] ${name}: ${total.toFixed(1)}ms (${pct.toFixed(1)}% of CG)`);
    }
  }

  // PGO P2.1 (S102) — second-level breakdown INSIDE emit-client.
  //
  // Percentages are computed against the top-level `emit-client`
  // aggregate captured in `cgEmitTotals` (so the column lines up with
  // the `[CG-EMIT] emit-client: <N>ms` row immediately above). When
  // emit-client wasn't entered (library mode or fully-empty file
  // corpus), the percentage falls back to zero rather than producing
  // a divide-by-zero NaN — the absolute ms is still useful as a check
  // that no sub-emit fired without the parent.
  //
  // Sum of `[CLIENT-EMIT]` rows is expected to be slightly LESS than
  // the parent `emit-client` row: the un-instrumented post-pass work
  // (fnNameMap rewrites, server-fn IIFE wrap, import pruning, SQL-leak
  // scan, protected-field scan, runtime assembly composition) is part
  // of `emit-client` wall time but not part of the per-sub-emit
  // surface. The brief allows ±10ms slack on this sum.
  if (debugPerf && clientEmitTotals && clientEmitTotals.size > 0) {
    const emitClientTotal = cgEmitTotals.get("emit-client") ?? 0;
    const rows = [...clientEmitTotals.entries()].sort((a, b) => b[1] - a[1]);
    for (const [name, total] of rows) {
      const pct = emitClientTotal > 0 ? (total / emitClientTotal) * 100 : 0;
      log(`  [CLIENT-EMIT] ${name}: ${total.toFixed(1)}ms (${pct.toFixed(1)}% of emit-client)`);
    }
  }

  // §32 / §47 (S397) — SECOND drain, and it is not belt-and-braces. Emission
  // continues AFTER the per-file loop closes — per-page shell composition and the
  // §40.9.7 route splitter both re-enter expression emission — so an orphan `~`
  // raised by that later work would still be sitting in the sink when `runCG`
  // returns. Draining is idempotent (it clears), so the first drain having already
  // run costs nothing here.
  for (const e of drainTildeUnresolvedErrors()) errors.push(e);
  for (const e of drainExprGuardErrors()) errors.push(e);
  for (const e of drainRefusedLowerings()) errors.push(e);
  for (const e of drainProgramStatementRefusals()) errors.push(e);
  for (const e of drainServerAmbientSessionRefusalErrors(null, resolveSpanLineCol)) errors.push(e);
  // S457 — this compile's program-body SQL policy ends with it (an emitter driven directly
  // afterwards fails closed instead of inheriting this compilation's database scope).
  setProgramBodySqlPolicy(null);
  setProgramBodySqlFile(null);
  // S465 r4 — the server text guard's refusal is a BACKSTOP: when the compile already
  // failed with another error (the precise diagnostic for the same construct —
  // E-SERVER-FN-IN-SYNC-CALLBACK, E-SQL-009, E-SQL-QUERY-NOT-READABLE, …) nothing
  // ships either way, so the backstop's generic text is dropped (server-text-guard.ts).
  dropCascadeOnlyErrors(errors);

  return {
    outputs,
    errors,
    runtimeJs,
    // Phase B 3.3 — in `!embedRuntime` mode this is the hashed
    // filename (e.g. `scrml-runtime.a1b2c3d4.js`); in embed mode it
    // remains the legacy literal but `runtimeJs` is `null` so the
    // caller writes nothing.
    runtimeFilename,
    ...(chunks !== undefined && { chunks }),
    ...(chunksManifest !== undefined && { chunksManifest }),
    ...(chunksBootJs !== undefined && { chunksBootJs, chunksBootFilename }),
  };
}

export { CGError } from "./errors.ts";
