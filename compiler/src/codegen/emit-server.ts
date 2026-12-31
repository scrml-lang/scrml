import { CGError } from "./errors.ts";
import { SERVER_NAVIGATE_FN, NAV_SETTLE_CATCH, serverNavigateHelperLines, beginNavigateOriginCollection, collectedNavigateOrigins, endNavigateOriginCollection } from "./server-navigate.ts";
import { withHostGlobalAlias } from "./host-global-alias.ts";
import { drainRefusedLowerings } from "./refused-lowering-errors.ts";
import { genVar, getVarCounter, setVarCounter } from "./var-counter.ts";
import { routePath, paramSignature, paramName, stripPagesPrefix, indentBodyLines } from "./utils.ts";
import { collectFunctions, collectServerVarDecls, callableServerVarDecls, collectServerAuthorityTypes, serverVarDeclLoadKind, serverVarDeclLoadQuery, queryInterpolationsAreServerAmbientOnly, isServerOnlyNode, containsSqlOrTransaction, containsSql } from "./collect.ts";
import { emitLogicNode, emitFnShortcutBody, emitParamDefault } from "./emit-logic.ts";
import { computeAsyncFnNames, emitLibraryFnMember, collectNonAwaitableAsyncCalls, collectAliasedAsyncCalls, asyncStdlibSyncCallbackError, aliasedAsyncCallError, serverFnSyncCallbackError, annotateNestedAsyncHelpers, syncCallbackErrorForSite, asyncEscapeErrors, fileBoundNamesOf } from "./emit-library-shared.ts";
import type { SyncCallSite } from "./emit-library-shared.ts";
import { localAsyncDeclRoot, rawAsyncUsesOf } from "./local-async-fns.ts";
import type { AsyncRoot, AsyncEscapeSite } from "./local-async-fns.ts";
import { getNodes } from "./collect.ts";
import { collectReactiveVarNames, collectLocalMapSetNames, buildFnReturnMapKinds } from "./reactive-deps.ts";
import { collectChannelNodes, emitChannelServerJs, emitChannelWsHandlers, emitChannelWatchesServerBoot, collectChannelFunctionMap, collectChannelCellMap, filterChannelImportSpecifiers } from "./emit-channel.ts";
import { serverRewriteEmitted, setVariantFieldsForRewriter, snapshotRewriterVariantFields, restoreRewriterVariantFields, setProtectContextForRewriter, drainProtectInfosFromRewriter, setTenantContextForRewriter, drainTenantStripsFromRewriter, drainTenantAcrossesFromRewriter, drainTenantViolationsFromRewriter, setBoolColumnsForRewriter } from "./rewrite.js";
import { buildBoolColumnsFromFileAST, SERVER_BOOL_COERCE_HELPER } from "./bool-coerce.ts";
import { SQL_ATTEMPT_FN, SERVER_SQL_ATTEMPT_HELPER, handledSqlGuardInner, SQL_PROPAGATE_FN, SQL_BANG_ENVELOPE_FN, SERVER_SQL_BANG_ENVELOPE_HELPER, serverSqlPropagateHelper, sqlDriverTextOnWire, SERVER_SQL_ERROR_HELPER, sqlFailurePropagates, cpsMessageBlankingSqlFailure } from "./sql-attempt.ts";
import { planBatchCellReturn, cpsCellsPrologue, cpsCellsEpilogue, cpsCellWriteStatement, cpsCellLocal, multiBatchReturnCell, cpsCarriedLocals, cpsCarriedFunctionIndices } from "./cps-cell-writes.ts";
import { buildVariantFieldsRegistry, emitEnumVariantObjects, emitEnumLookupTables } from "./emit-client.js";
import { setShadowedVariantNames, setVariantFieldsForFile, snapshotVariantFieldsForFile, restoreVariantFieldsForFile } from "./emit-control-flow.ts";
import { drainServerAmbientSessionRefusalErrors, setServerSessionContextSpan } from "./server-session-guard.ts";
import { emitExpr, emitExprField, setServerAsyncClassifier, setServerPromiseTrap, ASSERT_SETTLED_FN, type EmitExprContext } from "./emit-expr.ts";
import {
  readRawUnitSessionAttr,
  resolveUnitSessionAttr,
  recordUnattributableSessionUnit,
  type SessionAttrName,
} from "./session-config-resolve.ts";
import type { CompileContext } from "./context.ts";
import { emitServerRefinementCheck, refinementOf, needsUrlShapeHelper, SERVER_URL_SHAPE_HELPER, appendJudgeDefinitions } from "./emit-predicates.ts";
import { resolveDbDriver } from "./db-driver.ts";
// §44 (S433) — the sqlite WAL + busy-timeout defaults, shared with emit-tool.ts.
import { SQLITE_CONFIGURE_HELPER_LINES, sqliteWantsDefaults } from "./sqlite-defaults.ts";
import { sqliteFileHandle, ownedDbFilesFor, noteSqliteHandle, SQLITE_FILE_HELPER_IMPORT, sqliteFileHelperLines } from "./sqlite-file-target.ts";
import { SQL_TX_GUARD_HELPER_LINES, guardHandleExpr, requestScopeLines, CONCURRENT_TRANSACTIONS_VALUE } from "./sql-tx-guard.ts";
import { tenantStartupCheckLines, type TenantCheckHandle } from "./tenant-startup-check.ts";

/** §19.10.6 (S449 review F1) — the SSE stream's `finally` backstop call. Emitted with
 *  every SSE route; dropped again when the module declares no `?{}` handle (and so
 *  carries no transaction runtime to call). */
const SSE_STREAM_END_LINE = "        if (await _scrml_db_stream_end()) { try { _scrml_ctrl.enqueue(_scrml_enc.encode('event: error\\ndata: ' + _scrml_g.JSON.stringify({ error: { kind: \"TransactionLeftOpen\", message: \"the stream ended with its database transaction still open; its writes were rolled back (SPEC §19.10.6)\" } }) + '\\n\\n')); } catch (_scrml_enqErr) { /* the client is already gone */ } }";
import { dbAttrValue, resolveDbScopes, dbHandlesWithin, type DbScopeResolution, type DbHandle } from "../db-ownership.ts";
import { appDeclaresDbAuthoritative, extractDesiredSchema, wrapPrincipalTxn } from "./db-authoritative.ts";
import { sqlHandleRegExp, compareSqlHandles, UNRESOLVED_SQL_HANDLE, DEFAULT_SQL_HANDLE, setFileSqlFallback, fallbackSqlHandle } from "./sql-handle-name.ts";
import { isLibraryShapedFile } from "../tool-program.ts";
import { returnTypeAllowsAbsence, SERVER_WIRE_ENCODER_HELPER } from "./wire-format.ts";
import { SERVER_LOG_HELPER, SERVER_PRINT_HELPER, resolveSpanLineCol } from "./log-loc.ts";
import { FOREIGN_SEAL_FN, SERVER_FOREIGN_SEAL_HELPER } from "./foreign-seal.ts";
import { asyncCombinatorHelperBlock, ASYNC_COMBINATOR_METHODS } from "./async-combinators.ts";
import { recordRefusedLowering } from "./refused-lowering-errors.ts";
import { asyncValueUsesIn } from "./fn-valued-bindings.ts";
import { dirname as _pathDirname, resolve as _pathResolve, relative as _pathRelative, basename as _pathBasename, sep as _pathSep, isAbsolute as _pathIsAbsolute } from "node:path";
import { parseExprToNode, forEachIdentInExprNode, blankLiteralTextInSource, emitStringFromTree } from "../expression-parser.ts";
import { isPlainPureFn, forEachAtRef, fnReachesAtName, fnReadsServerRefusedAtName } from "../at-refs.ts";
import { jsTextReadsFreeName } from "../free-name.ts";
import { isDestructurePattern, iterDestructuredNames, FN_NON_DET_CALLS, FN_NONDET_STDLIB } from "../type-system.ts";
import { resolveIndirectCallees, indirectResolvedCallees, aliasNamesResolvingTo, fnParamNameSet, dispatchTableNamesWithPeers, dispatchTablePeerMembers } from "../indirect-callee-resolver.ts";
import { extractCalleeNames, buildCalleeImportMap, buildServerCalleeImportMap, injectHandleRequestAwaits } from "./scheduling.ts";
import { asyncFnNamesOfFile, asyncByBodyOf, moduleLevelDeclaredNames } from "./file-async-fns.ts";
import { asyncFnValueDecl } from "./fn-valued-bindings.ts";
import { bodyTextHasOwnAwait } from "./js-async-analysis.ts";
import type { CalleeImportMap } from "./scheduling.ts";
import { isPromiseReturningImportedCallee, isPromiseReturningStdlibImportedCallee } from "../module-resolver.js";
import { emitParseVariantDecodeIIFE, type ParseVariantEnumLike } from "./emit-parse-variant.ts";
import { isSingleJsExpression } from "./validate-emit.ts";
// §14.8.9 — protected-column egress redaction (server→client confidentiality).
import { buildProtectContext, resolveProtectedOutputColumns, detectProtectedRawEgress, findAuthoredResponseConstruction, SERVER_PROTECT_HELPER, type ProtectContext, type ScanSliceKind } from "./protect-egress.ts";
import { registerProtectModule, HANDLE_RESULT_BINDING } from "./protect-flow.ts";
import { SESSION_STORE_SQLITE_LINES, SESSION_STORE_MEMORY_LINE } from "./session-store-emit.ts";
import {
  buildTenantContext,
  compilationTenantOf,
  detectTenantRawEgress,
  SERVER_TENANT_HELPER,
  tenantRequestScopeLines,
  wrapWithTenantScope,
  type TenantContext,
} from "./tenant-egress.ts";
// §52.8 SSR A-terminus, Dispatch 1 — server-side per-row markup renderer.
import { buildSsrEachRenderers, SSR_RENDER_HELPER, SSR_URL_GUARD_HELPER } from "./emit-ssr-render.ts";
// g-value-native-map-set-server-runtime — the §59 value-native map/set runtime,
// sliced from the SINGLE client-runtime source, inlined into a standalone
// `.server.js` that references `_scrml_map_*` (reachability-gated below). Without
// it a server fn building/returning a map or set throws `ReferenceError:
// _scrml_map_from_entries is not defined` at request time (green compile).
import { SERVER_VALUE_NATIVE_MAP_HELPER, SERVER_STRUCTURAL_EQ_SOURCE } from "../runtime-template.js";

// g-pure-module-server-emit (S207): sentinel line marking where deferred
// local-`.scrml` server imports are re-injected after usage-pruning. Pruned by
// pruneUnusedLocalServerImports() against the assembled body. Distinctive +
// comment-prefixed so it never collides with emitted JS and is a no-op if the
// prune pass is somehow skipped (it is a bare comment line).
const LOCAL_SERVER_IMPORT_SENTINEL = "// __SCRML_LOCAL_SERVER_IMPORTS__";

// GITI-012 / fix-server-eq-helper-import: structural-equality helper source.
// SPEC §45 emits `_scrml_structural_eq(a, b)` for any `==`/`!=` whose operands
// aren't statically primitive (see emit-expr.ts). The helper lives in the
// client runtime; .server.js never imports it. If any callsite survived the
// primitive shortcut, this is inlined at the top of the server module so the
// reference resolves at runtime. Extracted to a module constant so BOTH the
// route-handler path (generateServerJs) and the value-only path
// (generateValueOnlyServerJs, g-const-only-module-no-server-emit) inline the
// IDENTICAL helper — no drift.
//
// s440-date-in-cell-and-eq: the function body is now SLICED from the client
// runtime (SERVER_STRUCTURAL_EQ_SOURCE) instead of hand-copied here. The old
// copy had drifted (no §59 map branch, no cycle guard, and every Date == every
// other Date), so client and server could disagree on the same `==`.
export const SERVER_STRUCTURAL_EQ_HELPER =
  "\n// --- §45 Structural equality helper (inlined for server, no client runtime here) ---\n" +
  SERVER_STRUCTURAL_EQ_SOURCE +
  "\n";

// Re-indenting a server-fn body without corrupting a multi-line template literal is
// now the ONE shared `indentBodyLines` in ./utils.ts (S361 — it also gained regex
// handling, closing the desync this file's old lexer had; and the two blind
// split+prefix siblings in emit-tool / emit-library-shared route through it too).

// Inject `helper` after the file header + imports block (the first blank-line
// boundary) so a hoisted helper sits above every reference. Shared by the
// post-emit helper-inline scans (structural-eq / wire / log). Mirrors the
// in-place `headerEndIdx` logic the route-handler path uses.
/**
 * §13.2 server Promise trap (S462 Q20, ruling "q20 yes.") — the runtime half.
 * The compiler awaits every Promise-returning `scrml:` call; if one ever reaches
 * a boolean test un-awaited (an await-classifier miss), the test would pass for
 * every input, because a Promise is truthy. This turns that into a thrown
 * internal error, which the route's error path answers with its fixed 500 —
 * never a pass, and never a detail on the wire. The error's MESSAGE is the same
 * fixed `Internal Server Error` text the prod entry's `error()` handler answers,
 * because a CPS route's 500 envelope (without `protect=`) carries `err.message`
 * to the client; the reason travels only on `cause`, which no envelope reads
 * (it appears where the server logs the error object). A settled value passes
 * through unchanged. Injected into a server module IFF the module references it.
 */
export const SERVER_ASSERT_SETTLED_HELPER: string = [
  "",
  "// --- §13.2 (S462 Q20): a standard-library result is tested only once it has settled (compiler-generated) ---",
  "// A Promise reaching a boolean test means a call the compiler should have awaited was not.",
  "// A Promise is truthy, so the test would pass for every input: fail the request instead.",
  "function _scrml_assert_settled(value) {",
  "  if (value != null && typeof value.then === \"function\") {",
  "    // The message is the fixed 500 text (a CPS envelope sends err.message); the reason is on `cause`.",
  "    throw new _scrml_g.Error(\"Internal Server Error\", { cause: \"scrml: an asynchronous standard-library result was tested before it settled\" });",
  "  }",
  "  return value;",
  "}",
].join("\n");

function injectAfterHeader(emitted: string, helper: string): string {
  const headerEndIdx = emitted.indexOf("\n\n");
  if (headerEndIdx === -1) return helper + emitted;
  return emitted.slice(0, headerEndIdx) + helper + emitted.slice(headerEndIdx);
}

// §52 (S233, server-load-request-context-authority) — the Fork-4 route gate for a
// `/__serverLoad/<var>` data route. Resolves the per-var auth requirement:
//   - per-var `auth=` on the cell (4c): "required" / "role:X" gate, "none" /
//     "optional" explicitly do NOT gate (override the enclosing scope);
//   - default-inherit (4a-floor): an enclosing `<page>`/`<program auth="required">`
//     auto-gates the route (the page redirect does NOT cover /__serverLoad — the
//     Remix "every loader is its own endpoint" lesson). A non-auth app leaves the
//     route open (the public-data case; W-SERVERLOAD-UNGATED nudges the footgun).
// Returns whether to gate + the required role (null = authenticated-or-not).
type ServerLoadGate = { gate: boolean; role: string | null };
function serverLoadGateMode(decl: unknown, authMiddlewareEntry: { auth?: string } | null): ServerLoadGate {
  const perVar = (decl as { auth?: unknown })?.auth;
  if (perVar === "none" || perVar === "optional") return { gate: false, role: null };
  if (perVar === "required") return { gate: true, role: null };
  if (typeof perVar === "string" && perVar.startsWith("role:")) {
    return { gate: true, role: perVar.slice("role:".length) || null };
  }
  if (authMiddlewareEntry && authMiddlewareEntry.auth === "required") {
    return { gate: true, role: null };
  }
  return { gate: false, role: null };
}

// §52.8 (ssr-b-substrate) — the request path the SSR HTML-composition route
// answers for a page. Mirrors api.js `pathFor` clean-URL derivation: the dist
// dir is `relative(outputBaseDir, source)` with a leading `pages/` stripped,
// and `index` collapses to the directory root. `index.scrml` -> "/";
// `app.scrml` -> "/app"; `pages/customer/loads.scrml` -> "/customer/loads";
// `pages/customer/index.scrml` -> "/customer". With no outputBaseDir (legacy /
// single-file callers) the served path is basename-only (no subdir) — the
// common single-page case, where the route still matches the host`s GET.
function computeServedPath(filePath: string, outputBaseDir: string | null | undefined): string {
  const base = _pathBasename(filePath, ".scrml");
  let segs: string[] = [];
  if (outputBaseDir) {
    // Issue #25: normalize the HOST-separator dirname before the `/`-oriented
    // strip + split — a Windows `pages\customer` else keeps the prefix and the
    // served route becomes `/pages\customer/...` (nested routes 404). Mirrors
    // api.js `pathFor` via the shared `stripPagesPrefix`.
    const relDir = stripPagesPrefix(_pathDirname(_pathRelative(outputBaseDir, filePath)));
    if (relDir !== "." && relDir !== "" && !relDir.startsWith("..")) {
      segs = relDir.split("/").filter((x) => x.length > 0);
    }
  }
  if (base === "index") {
    return "/" + segs.join("/");
  }
  return "/" + [...segs, base].join("/");
}

// D-4 (S296, adopter-blocking): is a `path.relative()` result OUTSIDE the base it
// was taken against? `relative()` is the only producer here, so a leading `..`
// SEGMENT is the sole escape marker. Split on the platform `sep` (NOT a
// hardcoded backslash): on POSIX a literal backslash is a legal filename
// character and must not be mistaken for a separator — the same rationale
// `stripPagesPrefix` documents.
function isOutsideBase(rel: string): boolean {
  const norm = rel.split(_pathSep).join("/");
  return norm === ".." || norm.startsWith("../");
}

// D-4: the DIST-relative path of the artifact a source file emits (extension
// per `targetExt` — `.server.js` for the server half, `.js` for a §64 tool /
// library main module), as a `/`-separated path relative to `outputBaseDir`.
// Mirrors api.js `pathFor` EXACTLY — the `pages/` strip applies to the DIRNAME
// only, the basename is untouched — so `pages/customer/home.scrml` maps to
// `customer/home<targetExt>`, while a root-level `pages.scrml` keeps its name.
function distLocalPathOf(relSource: string, targetExt: string): string {
  const dir = stripPagesPrefix(_pathDirname(relSource));
  const file = _pathBasename(relSource, ".scrml") + targetExt;
  return dir === "." || dir === "" ? file : dir + "/" + file;
}

/**
 * §20.5 (S433, g-session-store-keyed-per-compilation-unit-not-per-program) — the
 * `../` ascent that takes an emitted `.server.js` unit from its OWN directory back
 * to the DIST ROOT, as a `/`-separated chain (`""` for a unit that already lands at
 * the dist root).
 *
 * WHY THIS EXISTS. The durable session store is keyed by its file path, and that
 * path was built from `import.meta.dir` — the EMITTING MODULE's own directory. But
 * §20.5 scopes the store to the PROGRAM: *"The READ middleware and the WRITE path
 * SHALL consult the SAME durable store (a login that mints a cookie the middleware
 * cannot resolve is a defect)."* A nested page emits to `dist/admin/` (api.js
 * `pathFor`: `targetDir = join(outputDir, relDir)`), so it opened a SECOND
 * `.scrml-sessions.db` with its own session namespace — a user logged in on the
 * root unit read `session.isAuth === false` forever, at HTTP 200, with zero
 * diagnostics. Anchoring every unit at the dist root restores ONE store per
 * program while KEEPING the S239 FIX 9 property that made `import.meta.dir` the
 * base in the first place: the store sits beside the build output, never at the
 * launch CWD (which "vanishes"/collides).
 *
 * This is the session-store instance of the SAME defect `_outputBaseDir` was
 * introduced for on the `<db src=>` side (ss19 #9,
 * `g-db-src-compile-vs-runtime-path`: "a <page> in a subdir and the root entry
 * reference the same physical db at compile time but emit DIFFERENT runtime
 * paths"). Both answers are now dist-root-anchored.
 *
 * Mirrors api.js `pathFor` through the SHARED `stripPagesPrefix`, so the ascent
 * counts the unit's TRUE dist depth: `pages/login.scrml` lands at
 * `dist/login.server.js` (the `pages/` segment is stripped) and therefore ascends
 * ZERO levels, while `admin/panel.scrml` lands at `dist/admin/panel.server.js` and
 * ascends one. Counting SOURCE depth instead would overshoot by exactly one segment
 * for every file under `pages/` and hoist the store ABOVE the dist root.
 *
 * Returns `""` (no ascent) for the two cases with no dist coordinate to express:
 * no `outputBaseDir` (legacy single-file callers) and a source OUTSIDE the output
 * base (no artifact is written for it). Both degrade to the pre-fix "beside my own
 * bundle" answer, which for a single-unit build is the same directory anyway.
 */
function distRootAscentOf(filePath: string, outputBaseDir: string | null | undefined): string {
  if (!outputBaseDir || !filePath) return "";
  const relSource = _pathRelative(outputBaseDir, filePath);
  if (isOutsideBase(relSource)) return "";
  const relDir = stripPagesPrefix(_pathDirname(relSource));
  if (relDir === "." || relDir === "") return "";
  const depth = relDir.split("/").filter((s) => s.length > 0 && s !== ".").length;
  if (depth === 0) return "";
  return new Array(depth).fill("..").join("/");
}

/**
 * D-4 (S296) — re-base a LOCAL `.scrml` import specifier from SOURCE coordinate
 * space into the DIST coordinate space the emitted `.server.js` files occupy.
 *
 * The dist tree is NOT a mirror of the source tree. SPEC §47.9.5 strips a
 * leading `pages/` segment from `dirname(relative(outputBaseDir, source))`, so
 * `pages/login.scrml` lands at `dist/login.server.js` — NOT `dist/pages/...`.
 * Swapping only the extension on `stmt.source` therefore overshoots by exactly
 * that one segment for every importer under `pages/`: a source-space
 * `../models/auth.scrml` emits `../models/auth.server.js`, which from
 * `dist/login.server.js` points ABOVE `dist/`. The compile stays green (a
 * missing FILE is not a syntax error) and the bundle dies at runtime with
 * `Cannot find module` — the exact adopter-blocking shape D-4 hit. The overshoot
 * is a CONSTANT one segment at every nesting depth, because the strip removes
 * exactly one.
 *
 * Fix: express BOTH endpoints in the post-strip dist space and take the relative
 * path between them. This is the same computation `emit-client-esm.ts` already
 * performs for the client half (which is why the client half resolves at every
 * depth), over the same `pathFor`-mirroring `stripPagesPrefix` transform
 * `computeServedPath` above uses.
 *
 * Falls back to today's verbatim source-space specifier when:
 *   - `outputBaseDir` is absent (legacy single-file callers — there is no dist
 *     tree to re-base against), or
 *   - either endpoint lies OUTSIDE the output base — no artifact is written for
 *     such a file, so it has no dist coordinate to express, and the pre-existing
 *     behavior is preserved byte-for-byte.
 *
 * On a project with NO `pages/` segment the two spaces coincide, so the result is
 * byte-identical to the pre-fix emit.
 *
 * NOTE for `api.js`: the emitted specifier is now DIST-space, so reversing it
 * with `resolve(dirname(sourcePath), spec)` — SOURCE space — mis-resolves. Both
 * reversal sites there (`checkServerImportInvariant` and
 * `emitValueOnlyServerJsForDanglingImports`) route through a dist-keyed index.
 */
export function distRelativeLocalSpecifier(
  sourceSpecifier: string,
  importerFilePath: string,
  outputBaseDir: string | null | undefined,
  targetExt: string,
): string {
  const verbatim = sourceSpecifier.replace(/\.scrml$/, targetExt);
  if (!outputBaseDir || !importerFilePath) return verbatim;

  const importerRel = _pathRelative(outputBaseDir, importerFilePath);
  const targetAbs = _pathResolve(_pathDirname(importerFilePath), sourceSpecifier);
  const targetRel = _pathRelative(outputBaseDir, targetAbs);
  if (isOutsideBase(importerRel) || isOutsideBase(targetRel)) return verbatim;

  const fromDir = stripPagesPrefix(_pathDirname(importerRel));
  const toPath = distLocalPathOf(targetRel, targetExt);
  const rel = _pathRelative(fromDir, toPath).split(_pathSep).join("/");
  // A relative ES specifier MUST start with `./` or `../`; a bare
  // `models/auth.server.js` would be a BARE specifier (node_modules lookup).
  return rel.startsWith(".") ? rel : "./" + rel;
}

// D-4 (S296) server-half wrapper — the `.server.js` instance of the general
// dist-space re-basing above. Preserved as a named export because api.js's
// reversal logic and emit-server both key on the server extension.
export function distRelativeServerSpecifier(
  sourceSpecifier: string,
  importerFilePath: string,
  outputBaseDir: string | null | undefined,
): string {
  return distRelativeLocalSpecifier(sourceSpecifier, importerFilePath, outputBaseDir, ".server.js");
}

// g-pure-module-server-emit (S207): conservative identifier-reference check.
// Returns true if `name` appears in `body` as a standalone identifier token
// (word-boundary, not a substring of a longer identifier). Used to decide
// whether a deferred local-`.scrml` server-import specifier is actually
// referenced in the emitted server body. Soundness > minimality: a false
// "used" keeps a harmless import; a false "unused" would drop a needed one,
// so the check errs toward keeping (any standalone occurrence counts).
export function localServerImportNameUsed(body: string, name: string): boolean {
  if (!name) return false;
  // \b is unreliable for `$`-prefixed names but scrml import locals are plain
  // identifiers; guard the boundaries manually to avoid matching `name` inside
  // `otherName` / `name2` / `_name`.
  const re = new RegExp("(^|[^A-Za-z0-9_$])" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^A-Za-z0-9_$]|$)");
  return re.test(body);
}

// Bug-51 collision guard (E-CG-016, §47): is `name` ALREADY declared at the
// TOP LEVEL of the assembled server body? Used before injecting a
// compiler-generated `const <Enum> = Object.freeze(...)` enum object to detect
// a clash with an existing top-level binding — most notably the
// compiler-injected `import { SQL } from "bun"` runtime handle, when an author
// names a page-local enum `SQL` (or any name that collides with another
// top-level decl). Without this check the bundle would carry two declarations
// of the same identifier and fail the emit-validation gate with a cryptic
// `Identifier '<X>' has already been declared` SyntaxError on otherwise-valid
// scrml. The scan is line-oriented over top-level decl/import forms:
//   const/let/var <name>      function/function* <name>      class <name>
//   import { ... <name> ... } / import { ... <name> as <x> }  (named specifier)
//   import <name> from ...     (default)
//   import * as <name> from ...(namespace)
// It is intentionally conservative — a top-level decl is one that begins a line
// (modulo leading whitespace); nested/block-scoped decls do not collide with a
// module-scope `const`, so a line-anchored scan is the correct altitude.
function topLevelBindingExists(body: string, name: string): boolean {
  if (!name) return false;
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // const/let/var/(async )function/function*/class <name> at start-of-line.
  // NOTE: the `async ` alternative is REQUIRED — Issue #1's in-process peer
  // callables are emitted as `async function <name>`, and without it this guard
  // is blind to them (an adopter naming a server fn `routes`/`fetch`/an enum
  // name would get a cryptic "compiler defect" SyntaxError instead of E-CG-016).
  const declRe = new RegExp(
    "^\\s*(?:export\\s+)?(?:const|let|var|(?:async\\s+)?function\\*?|class)\\s+" + n + "\\b",
    "m",
  );
  if (declRe.test(body)) return true;
  // import <name> from ...  /  import * as <name> from ...
  const importDefaultRe = new RegExp(
    "^\\s*import\\s+(?:\\*\\s+as\\s+)?" + n + "\\b",
    "m",
  );
  if (importDefaultRe.test(body)) return true;
  // import { ... <name> ... } / import { ... x as <name> ... } — the LOCAL
  // binding is `<name>` either standalone or after `as`. Scan each import line
  // with a `{ ... }` clause for a named-specifier local matching `<name>`.
  const namedImportLineRe = /^\s*import\s*\{([^}]*)\}\s*from\b/gm;
  let m: RegExpExecArray | null;
  while ((m = namedImportLineRe.exec(body)) !== null) {
    const specs = m[1].split(",");
    for (const raw of specs) {
      const spec = raw.trim();
      if (spec.length === 0) continue;
      // local name is the part after `as`, else the whole specifier.
      const asIdx = spec.search(/\bas\b/);
      const local = (asIdx === -1 ? spec : spec.slice(asIdx + 2)).trim();
      if (local === name) return true;
    }
  }
  return false;
}

/**
 * §7.3.2 on the server (s466) — the ONE place a server-placed function's
 * parameter defaults are lowered. Every site that emits such a function's
 * parameters (the route handler's request-body bindings, the SSE handler's
 * query bindings, the in-process peer callable, the §38.6.1 `onserver:*`
 * handler, a pure-`fn` helper copied into the server bundle) takes its
 * defaults from here, so no site can drop one again.
 *
 * Returns one entry per parameter: the default lowered to JavaScript in the
 * boundary `opts` names (`opts` is the function body's own emit options, so a
 * default sees what the body sees), or `null` when the parameter has none.
 */
function serverParamDefaults(
  params: unknown[],
  filePath: string,
  opts: any,
  fnNode: { name?: unknown; span?: unknown },
  coveredCallees: ReadonlySet<string> | null,
  placementOnlyCallees: ReadonlySet<string> | null = null,
): Array<string | null> {
  const site = {
    fnName: typeof fnNode?.name === "string" ? fnNode.name : "<anonymous>",
    fnSpan: fnNode?.span,
    coveredCallees,
    placementOnlyCallees,
    // Every site that calls this is server code (s466 fix round 4).
    serverPlaced: true,
    params,
  };
  return params.map((p) => {
    const d = emitParamDefault(p, filePath, opts, site);
    return d === null ? null : serverRewriteEmitted(d);
  });
}

/**
 * §7.3.2 — a route handler's binding of one parameter from the request body.
 * "When a parameter with a default is omitted at the call site, the default value
 * expression is evaluated at call time." Over HTTP an omitted argument is a
 * MISSING key (the client stub's `JSON.stringify` drops an `undefined` argument);
 * a passed `not` arrives as a present `null` and stays `not`. So the default
 * applies exactly when the key is absent — evaluated per request, after the
 * earlier parameters are bound, so it may read them.
 */
function serverBodyParamLine(name: string, dflt: string | null, indent: string, kw: "const" | "let" = "const"): string {
  const key = JSON.stringify(name);
  if (dflt === null) return `${indent}${kw} ${name} = _scrml_body[${key}];`;
  return `${indent}${kw} ${name} = _scrml_g.Object.hasOwn(_scrml_body, ${key}) ? _scrml_body[${key}] : (${dflt});`;
}

/** §7.3.2 — one parameter of an in-process server function's signature. */
function serverParamSignature(name: string, dflt: string | null): string {
  return dflt === null ? name : `${name} = ${dflt}`;
}

/**
 * S79 audit fix C.1 — parse `<program idempotency-ttl="...">` raw value into
 * a millisecond integer, or `null` for fall-back-to-default-24h.
 *
 * Accepted shapes:
 *   - bare integer ("3600000")  → that many millis
 *   - duration string with unit suffix:
 *       "Nms" / "Ns" / "Nm" / "Nh" / "Nd"
 *     where N is a non-negative decimal integer (no float, no leading sign).
 *   - whitespace + quoting tolerated by the caller's getMWAttr (already
 *     stripped). This helper trims defensively.
 *
 * Returns the resolved millisecond value, OR `null` when the value is null/
 * empty/malformed (caller falls back to 24h default). Silent fallback
 * matches the audit's documented v1 scope; future v2 may add a
 * W-MIDDLEWARE-TTL-INVALID lint.
 *
 * Distinct from `parseAfterDuration` (engine-side `<onTimeout after=>`),
 * which uses a different unit set (no `d`) and handles a `${expr}<unit>`
 * computed form. idempotency-ttl is a plain attribute — no computed-form.
 */
function parseIdempotencyTtl(raw: string | null | undefined): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  // Bare integer (millis).
  if (/^\d+$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  // Duration with unit suffix.
  const m = trimmed.match(/^(\d+)\s*(ms|s|m|h|d)$/i);
  if (!m) return null;
  const n = parseInt(m[1]!, 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2]!.toLowerCase();
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  const mult = multipliers[unit];
  return mult !== undefined ? n * mult : null;
}

/**
 * S81 audit fix F.1 — parse `<program cors-max-age="...">` raw value into a
 * positive integer (seconds), or `null` for fall-back-to-default-86400.
 *
 * Accepted shape:
 *   - bare integer ("3600", "600", "604800") interpreted as seconds.
 *
 * Distinct from parseIdempotencyTtl (which accepts duration-string suffixes)
 * because Access-Control-Max-Age is conventionally expressed in seconds in
 * HTTP/spec docs and adopters reading MDN will copy the seconds value
 * directly. A future amendment may add the `"Nh"` / `"Nm"` suffix grammar if
 * adopter feedback shows the bare-seconds form to be a footgun.
 *
 * Returns null when raw is null/empty/non-integer/zero/negative — caller
 * falls back to the 86400 default with no diagnostic (silent fallback per
 * §39.2.1 amendment v1 scope).
 */
function parseCorsMaxAge(raw: string | null | undefined): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (!/^\d+$/.test(trimmed)) return null;
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * §20.5 (S265, i29e) — parse a `sessionExpiry=` duration string into SECONDS for
 * the session cookie `Max-Age` + the durable-store TTL. Accepts `Ns` / `Nm` /
 * `Nh` / `Nd` / `Nw` (seconds/minutes/hours/days/weeks) or a bare integer
 * (seconds). Falls back to 3600 (1h) on anything unrecognized — the same default
 * the route-inference layer stamps when no `sessionExpiry=` attribute is present.
 * A login page carries no `sessionExpiry=` (a `session-store=` / login-page
 * expiry attribute is out of scope for this build; see SPEC §20.5), so the 1h
 * default governs there.
 */
function parseSessionExpirySeconds(raw: string | null | undefined): number {
  const DEFAULT = 3600;
  if (typeof raw !== "string") return DEFAULT;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return DEFAULT;
  const m = trimmed.match(/^(\d+)\s*([smhdw]?)$/);
  if (!m) return DEFAULT;
  const n = parseInt(m[1], 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT;
  const unit = m[2];
  const mult = unit === "m" ? 60 : unit === "h" ? 3600 : unit === "d" ? 86400 : unit === "w" ? 604800 : 1;
  return n * mult;
}

/**
 * §20.5 (S265, i29e) — does ANY expression in the file AST reference the bare
 * `session` server builtin (a `session.userId` / `session.isAuth` / `session.role`
 * member read, or a `session.set(…)` / `session.get(…)` / `session.destroy()`
 * call)? A positive verdict forces the durable session infra ON (so the store +
 * middleware + write helpers emit even for a login page that carries no `auth=`),
 * exactly as `@currentUser` server-authority queries do.
 *
 * The match keys on a `member` node whose object is the BARE ident `session`
 * (name === "session"). The reactive `@session` client projection is an ident
 * named "@session" (the sigil is part of the name), so it is NOT matched here —
 * only the server builtin. Pure structural walk over the AST; `span`/`loc`
 * bookkeeping keys are skipped for speed.
 */
function astUsesSessionBuiltin(node: unknown): boolean {
  return astSessionMemberMatch(node, null);
}


/**
 * §20.5 (S265, i29e) — does ANY expression reference the bare `session` builtin
 * with one of `props` as its member (a `session.set`/`session.destroy` WRITE, when
 * `props = ["set", "destroy"]`)? `props = null` matches any member. Used to gate
 * the RULED-durable store on ACTUAL establishment use (`session.set`/`.destroy`) —
 * a read-only-auth / `@currentUser` / serverLoad app that never establishes a
 * session keeps the prior in-memory behavior (no unrequested on-disk SQLite).
 */
export function astUsesSessionWrite(node: unknown): boolean {
  return astSessionMemberMatch(node, ["set", "destroy"]);
}

/**
 * §20.5 / §52 Fork-3 — does this subtree carry a `?{}` whose query text reads the
 * `@currentUser` ambient?
 *
 * The `_anyCurrentUserQuery` gate above asks this of the §52 Pattern-C server-
 * authority CELL declarations only. A plain server `function` with a
 * `?{ … where user_id = ${@currentUser.id} }` in its body is a THIRD shape that
 * needs the same session infra, and it was not counted — so the `@currentUser`
 * resolver (`_scrml_current_user`) was never emitted for a `<schema>`-only app
 * whose per-user reads live in server functions, and the handler's binding would
 * dangle. Same miss as the handler-binding gap, one layer up. (adopter report, S4.)
 *
 * Matches the node shape the parser actually produces — a `kind: "sql"` node with
 * a string `query` — and reuses the established `.includes("@currentUser")` text
 * test rather than introducing a second, divergent notion of "reads the ambient".
 * A false POSITIVE here only emits unused session infra; a false NEGATIVE emits a
 * dangling binding, so the test is deliberately the permissive one.
 */
function astSqlQueryUsesCurrentUser(node: unknown, seen?: WeakSet<object>, depth = 0): boolean {
  if (!node || typeof node !== "object" || depth > 64) return false;
  const _seen = seen ?? new WeakSet<object>();
  if (_seen.has(node as object)) return false;
  _seen.add(node as object);
  if (Array.isArray(node)) {
    for (const child of node) if (astSqlQueryUsesCurrentUser(child, _seen, depth + 1)) return true;
    return false;
  }
  const n = node as Record<string, unknown>;
  if (n.kind === "sql") {
    for (const prop of ["query", "body"] as const) {
      const q = n[prop];
      if (typeof q === "string" && q.includes("@currentUser")) return true;
    }
  }
  for (const key of Object.keys(n)) {
    if (key === "span") continue;
    if (astSqlQueryUsesCurrentUser(n[key], _seen, depth + 1)) return true;
  }
  return false;
}

/**
 * §20.5 / §52.15.1 — does ANY node in this subtree READ the `@currentUser` ambient?
 *
 * Superset of `astSqlQueryUsesCurrentUser` (:469): that sibling catches only the
 * `?{ … ${@currentUser.id} … }` SQL-string shape; THIS also catches a DIRECT
 * expression read — `return { id: @currentUser.id }` — which the parser lowers to an
 * `IdentExpr { kind: "ident", name: "@currentUser" }` (expression-parser: `@`-sigil
 * idents keep the leading `@` in `name`). A direct read is invisible to the SQL-string
 * test, so a plain server `function` (RPC OR `function*` SSE) that reads `@currentUser`
 * with NO `auth=`, NO serverLoad, and NO `?{}` computed `_needsSessionInfra` = false →
 * the `_scrml_current_user` resolver is never emitted, yet the handler-scope splice
 * still binds `const _scrml_currentUser = _scrml_current_user(_scrml_req)` → the
 * binding calls an unemitted resolver → ReferenceError → HTTP 500 (SPEC §52.15.1: the
 * ambient is "resolved server-side from the session middleware", so the read MUST have
 * the resolver present). Same class as the SQL miss, one lowering over.
 *
 * Permissive by design (mirrors its SQL sibling): a false POSITIVE only emits unused
 * session infra; a false NEGATIVE re-opens the dangling-resolver 500.
 */
function astReadsCurrentUserAmbient(node: unknown, seen?: WeakSet<object>, depth = 0): boolean {
  if (!node || typeof node !== "object" || depth > 64) return false;
  const _seen = seen ?? new WeakSet<object>();
  if (_seen.has(node as object)) return false;
  _seen.add(node as object);
  if (Array.isArray(node)) {
    for (const child of node) if (astReadsCurrentUserAmbient(child, _seen, depth + 1)) return true;
    return false;
  }
  const n = node as Record<string, unknown>;
  // Direct expression read — the `@currentUser` reactive-ref ident.
  if (n.kind === "ident" && n.name === "@currentUser") return true;
  // SQL-string read — the `?{ … @currentUser … }` shape (subsumes the sibling).
  if (n.kind === "sql") {
    for (const prop of ["query", "body"] as const) {
      const q = n[prop];
      if (typeof q === "string" && q.includes("@currentUser")) return true;
    }
  }
  for (const key of Object.keys(n)) {
    if (key === "span") continue;
    if (astReadsCurrentUserAmbient(n[key], _seen, depth + 1)) return true;
  }
  return false;
}

/**
 * §20.5 (gh357) — shared text-level detector for a `session.<name>` / `session[<expr>]`
 * reference that survives into EMITTED text (a `?{}` SQL interpolation carries its query
 * as a STRING, so the AST `member`/`index` walk in `astSessionMemberMatch` never sees it).
 *
 * The left-guard `[^\w$.]` is load-bearing: it prevents `_scrml_session_store`,
 * `sessionId`, `_scrml_read_session_id`, and the `_scrml_req._scrml_sess` runtime
 * identifiers (all `\w`/`.`-prefixed) from matching — only a BARE `session` followed by
 * `.` or `[` counts. `\s*` tolerates `session .foo` / `session [k]` spacing. No `g` flag
 * (kept stateless for repeated `.test()` in emitter loops).
 */
const _SESSION_BARE_TEXT_RE = /(^|[^\w$.])session\s*[.[]/;

/**
 * §20.5 (gh357) — does ANY `?{}` in the file AST carry a query/body STRING that references
 * the bare `session` builtin? A `?{ … where id = ${session.userId} }` is invisible to the
 * AST member/index walk (`astSessionMemberMatch`) because the interpolation is text, not an
 * expression node — so a session infra gate keyed only on that walk would NEVER emit the
 * store/middleware/prologue binding and #357 would stay open. Direct sibling of
 * `astSqlQueryUsesCurrentUser` (:469-490), added for the same class of miss. Permissive by
 * design: a false POSITIVE only emits unused session infra; a false NEGATIVE emits a
 * dangling binding (or leaves #357 open).
 */
function astSqlQueryUsesSession(node: unknown, seen?: WeakSet<object>, depth = 0): boolean {
  if (!node || typeof node !== "object" || depth > 64) return false;
  const _seen = seen ?? new WeakSet<object>();
  if (_seen.has(node as object)) return false;
  _seen.add(node as object);
  if (Array.isArray(node)) {
    for (const child of node) if (astSqlQueryUsesSession(child, _seen, depth + 1)) return true;
    return false;
  }
  const n = node as Record<string, unknown>;
  if (n.kind === "sql") {
    for (const prop of ["query", "body"] as const) {
      const q = n[prop];
      if (typeof q === "string" && _SESSION_BARE_TEXT_RE.test(q)) return true;
    }
  }
  for (const key of Object.keys(n)) {
    if (key === "span") continue;
    if (astSqlQueryUsesSession(n[key], _seen, depth + 1)) return true;
  }
  return false;
}

function astSessionMemberMatch(node: unknown, props: string[] | null): boolean {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) {
    for (const child of node) if (astSessionMemberMatch(child, props)) return true;
    return false;
  }
  const n = node as Record<string, unknown>;
  if (
    n.kind === "member" &&
    n.object && typeof n.object === "object" &&
    (n.object as Record<string, unknown>).kind === "ident" &&
    (n.object as Record<string, unknown>).name === "session" &&
    (props === null || (typeof n.property === "string" && props.includes(n.property)))
  ) {
    return true;
  }
  // B2.1 (S266) — INDEX access `session["userId"]` / `session[k]` is the bracket
  // spelling of a session read (lowered to `_scrml_req._scrml_sess.*` / `.get()` by
  // emitIndex). Detect it here so `_anySessionBuiltin` emits the session infra AND
  // the post-emission context scan runs for the index form too. `props` (the
  // WRITE-only gate `["set","destroy"]`) never matches an index — a bracket read is
  // never an establishment write — so `astUsesSessionWrite` is unaffected.
  if (
    props === null &&
    n.kind === "index" &&
    n.object && typeof n.object === "object" &&
    (n.object as Record<string, unknown>).kind === "ident" &&
    (n.object as Record<string, unknown>).name === "session"
  ) {
    return true;
  }
  for (const key in n) {
    if (key === "span" || key === "loc") continue;
    const v = n[key];
    if (v && typeof v === "object" && astSessionMemberMatch(v, props)) return true;
  }
  return false;
}

/**
 * Ext 1 M1.4 — per-batch idempotency-key gating.
 *
 * Returns true iff the CPS stub for this route must emit the Ext 5
 * idempotency-key dedup middleware (SPEC §19.9.6). The gate is per-batch: the
 * monotonicity classifier (M1.4) writes an independent verdict onto each
 * `CPSBatch.monotonicity`. While the function still emits ONE server stub
 * (M1.5 splits it into N stubs, one per batch), that single stub serves every
 * batch's work — so it needs the dedup layer iff ANY batch is non-monotone.
 *
 * This is observationally identical to the pre-M1.4 function-level gate
 * (`cpsSplit.monotonicity === "non-monotone"`) for single-batch functions —
 * `classifyFunctionMonotonicity`'s conservative-max aggregate is exactly this
 * `some()` over batches. The change makes the per-batch verdict the
 * load-bearing surface in codegen, so M1.5's multi-stub emit can gate each
 * stub on its own `batch.monotonicity` with no further analyzer work.
 *
 * Falls back to the function-level verdict when batches carry no per-batch
 * verdict (Stage 5.5 not run, or a non-CPS path) — defensive; in the normal
 * pipeline analyzeMonotonicity always populates `batch.monotonicity`.
 */
function cpsNeedsIdempotencyDedup(
  cpsSplit: { monotonicity?: string; serverBatches?: Array<{ monotonicity?: string }> } | null | undefined,
): boolean {
  if (!cpsSplit) return false;
  const batches = cpsSplit.serverBatches;
  if (Array.isArray(batches) && batches.length > 0) {
    // Per-batch surface (M1.4). The single emitted stub needs dedup iff any
    // batch is non-monotone.
    if (batches.some((b) => b.monotonicity === "non-monotone")) return true;
    // Every batch carries a verdict and none is non-monotone → no dedup.
    if (batches.every((b) => b.monotonicity !== undefined)) return false;
  }
  // Defensive fallback — Stage 5.5 has not populated per-batch verdicts.
  return cpsSplit.monotonicity === "non-monotone";
}

/**
 * Ext 1 M1.5 — per-batch monotonicity verdict lookup.
 *
 * Returns the monotonicity verdict of batch `batchIndex` (M1.4 — the verdict
 * the classifier wrote onto `CPSBatch.monotonicity`). Used by the multi-stub
 * emit to gate EACH batch's Ext 5 idempotency-key dedup middleware on its OWN
 * verdict: in a function with one monotone + one non-monotone batch, only the
 * non-monotone stub pays the dedup tax.
 *
 * Falls back to the function-level verdict when the indexed batch carries no
 * per-batch verdict (Stage 5.5 not run) — defensive; in the normal pipeline
 * analyzeMonotonicity always populates `batch.monotonicity`.
 */
/**
 * S462 P0 (§19.9.9.7) — the body of a CPS server batch in "cells" mode
 * (codegen/cps-cell-writes.ts): every statement of the batch runs here, each
 * cell write is recorded in `_scrml_written`, and the batch returns ONLY the
 * final values of the cells it wrote — never the rows it read to compute them.
 *
 * The batch keeps each cell it writes in its OWN local (`_scrml_cell_<name>`,
 * cpsCellLocal), seeded from the value the client marshalled (§6.6.9) so a read
 * before the batch's first write still sees the client's value. The statements
 * are lowered with the ordinary server-mode `_scrml_body["x"]` cell references,
 * and the references to the batch's written cells are then pointed at the locals.
 * Writing into the request body (or any object seeded from it) instead would make
 * the batch's values part of the REQUEST — the §14.8.9 flow analysis (rightly)
 * treats the object `_scrml_req.json()` returns as the request's, so a protected
 * row written there would reach everything the request reaches. A local is only
 * ever rebound.
 *
 * Returns the lines, or the CGError when the emitted body writes a cell this
 * mode did not record (fail closed: an unrecorded write would be silently
 * dropped on its way to the client).
 */
function emitCpsCellsBatchBody(
  fnName: string,
  body: any[],
  serverIndices: number[],
  cells: string[],
  opts: Record<string, unknown>,
  indent: string,
  span: unknown,
  /** S466 — the batch can end the function (planBatchCellReturn `exits`). */
  exits = false,
): { lines: string[]; error: CGError | null } {
  const out: string[] = [];
  // S466 — an exiting batch's statements run one level deeper (cpsCellsPrologue).
  const stmtIndent = exits ? `${indent}  ` : indent;
  const cellOpts = { ...opts, serverCellWrites: true };
  const bodyStart = out.length;
  for (const idx of [...serverIndices].sort((a, b) => a - b)) {
    if (idx >= body.length) continue;
    const raw = body[idx];
    if (!raw) continue;
    // S455 (§19.8.3) — `@c = ?{…} !{…}`: run the handled query (its arms are pure
    // values, route inference guarantees it) into a local, then write the cell.
    const inner = handledSqlGuardInner(raw);
    if (inner && inner.kind === "state-decl" && typeof inner.name === "string") {
      const tmp = genVar(`cps_${inner.name}`);
      const guardCode = serverRewriteEmitted(emitLogicNode({
        ...raw,
        guardedNode: { kind: "const-decl", name: tmp, init: inner.init ?? "", initExpr: inner.initExpr, sqlNode: inner.sqlNode, span: inner.span },
      }, cellOpts as any));
      if (guardCode) for (const l of indentBodyLines(guardCode, stmtIndent)) out.push(l);
      for (const l of indentBodyLines(cpsCellWriteStatement(inner.name, tmp), stmtIndent)) out.push(l);
      continue;
    }
    const code = serverRewriteEmitted(emitLogicNode(raw, cellOpts as any));
    if (code) for (const l of indentBodyLines(code, stmtIndent)) out.push(l);
  }
  // Fail-closed backstop: every write of a cell slot in this batch must be a
  // recorded one. A lowering path that built its own expression context (and so
  // lost `serverCellWrites`) would write `_scrml_body["x"]` without recording it,
  // and the client would never see the value.
  const emitted = out.slice(bodyStart).join("\n");
  // A client-store write lowered into the server module: there is no reactive
  // store there, so it would throw at request time and drop the value.
  const clientSet = /_scrml_(?:cs_)?reactive_set\(\s*"([^"]+)"/.exec(emitted);
  if (clientSet) {
    return {
      lines: out,
      error: new CGError(
        "E-CG-006",
        `E-CG-006: the server half of \`${fnName}\` lowered a write of the cell \`@${clientSet[1]}\` to the ` +
        `client's reactive store, which does not exist on the server (§19.9.9.7). Refusing to emit it. ` +
        `Assign the cell as its own statement (\`@${clientSet[1]} = …\`).`,
        (span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as any,
      ),
    };
  }
  const writeRe = /_scrml_body\["([^"]+)"\]\s*(?:\+\+|--|(?:[-+*/%&|^]|\*\*|<<|>>>?|\?\?|&&|\|\|)?=(?!=))|(?:\+\+|--)_scrml_body\["([^"]+)"\]/g;
  let m: RegExpExecArray | null;
  while ((m = writeRe.exec(emitted)) !== null) {
    const cell = m[1] ?? m[2];
    // The recorded forms put the mark right before the write: `(_scrml_written["x"]
    // = true, _scrml_body["x"] = v)` or `_scrml_written["x"] = true;\n<indent>_scrml_body["x"] = v`.
    const before = emitted.slice(Math.max(0, m.index - 300), m.index).replace(/\s+/g, " ");
    const mark = `_scrml_written["${cell}"] = true`;
    if (!(before.endsWith(`${mark}, `) || before.endsWith(`${mark}, (`) || before.endsWith(`${mark}; `) || before.endsWith(`${mark},`) || before.endsWith(`${mark};`))) {
      return {
        lines: out,
        error: new CGError(
          "E-CG-006",
          `E-CG-006: the server half of \`${fnName}\` writes the cell \`@${cell}\` on a path the compiler ` +
          `does not carry back to the client (§19.9.9.7). Refusing to emit a server batch that would drop ` +
          `the write. Assign the cell as its own statement (\`@${cell} = …\`).`,
          (span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as any,
        ),
      };
    }
  }
  // Every recorded write must be of a cell this batch hands back — a mark for a
  // cell the plan did not list would be recorded and then never returned.
  const cellSet = new Set(cells);
  const markRe = /_scrml_written\["([^"]+)"\] = true/g;
  while ((m = markRe.exec(emitted)) !== null) {
    if (!cellSet.has(m[1])) {
      return {
        lines: out,
        error: new CGError(
          "E-CG-006",
          `E-CG-006: the server half of \`${fnName}\` writes the cell \`@${m[1]}\` in a form the compiler did ` +
          `not plan to carry back to the client (§19.9.9.7). Refusing to emit a server batch that would drop ` +
          `the write. Assign the cell as its own statement (\`@${m[1]} = …\`).`,
          (span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as any,
        ),
      };
    }
  }
  // Point the batch's written cells at its own object (see the doc comment).
  const retarget = (line: string): string => {
    let s = line;
    for (const c of cells) s = s.split(`_scrml_body[${JSON.stringify(c)}]`).join(cpsCellLocal(c));
    return s;
  };
  return {
    lines: [...cpsCellsPrologue(indent, cells, exits), ...out.map(retarget), ...cpsCellsEpilogue(indent, cells, exits)],
    error: null,
  };
}

function cpsBatchMonotonicity(
  cpsSplit: { monotonicity?: string; serverBatches?: Array<{ monotonicity?: string }> } | null | undefined,
  batchIndex: number,
): string | undefined {
  if (!cpsSplit) return undefined;
  const batches = cpsSplit.serverBatches;
  if (Array.isArray(batches) && batchIndex >= 0 && batchIndex < batches.length) {
    const v = batches[batchIndex].monotonicity;
    if (v !== undefined) return v;
  }
  return cpsSplit.monotonicity;
}

/**
 * Ext 1 M1.5 — does THIS batch's stub need the Ext 5 idempotency-key dedup
 * middleware? True iff the batch's own monotonicity verdict is "non-monotone".
 * Monotone / machine-intrinsic batches skip the dedup layer entirely.
 */
function batchNeedsIdempotencyDedup(monotonicity: string | undefined): boolean {
  return monotonicity === "non-monotone";
}

/**
 * Bug 3a (S87 follow-on, 2026-05-12) — DB scope collector for `_scrml_sql`
 * declaration emission.
 *
 * Walks the file AST to enumerate every DB scope visible from server code.
 * Two source shapes are recognized:
 *
 *   1. `<program db="path">` — the per-program form (SPEC §40.2 + §44.2).
 *      Index.ts annotates these with `_dbScope = { dbVar, connectionString,
 *      driver }` at the codegen entry; we read that annotation directly.
 *      Scoped variable name: `_scrml_sql_<n>` (n = 1, 2, ...).
 *
 *   2. `<db src="path">` — the state-block markup form (SPEC §44.7.1).
 *      AST shape: `{ kind: "state", stateType: "db", attrs: [...] }`.
 *      Index.ts does NOT annotate these (they're state nodes, not markup
 *      `<program>`); we resolve the driver here and use the unscoped
 *      default name `_scrml_sql` (matches `context.ts:99` +
 *      `rewrite.ts:251` defaults).
 *
 * Both forms produce `{ dbVar, connectionString, driver }` records so the
 * downstream emit code can declare them uniformly:
 *
 *   import { SQL } from "bun";
 *   const _scrml_sql = new SQL(<connStr>);          // <db src=> form
 *   const _scrml_sql_1 = new SQL(<connStr1>);       // <program db=> form
 *
 * Bun.SQL accepts SQLite paths, `:memory:`, `postgres://...`,
 * `postgresql://...`, and `mysql://...` directly — driver dispatch happens
 * inside Bun. We only need to thread the literal connection string.
 *
 * Returns a `Map<dbVar, { connectionString, driver }>` so duplicate `<db>`
 * blocks (rare but legal in pure-fn modules) collapse into one declaration.
 *
 * Cross-references:
 *   - `compiler/src/codegen/index.ts:337-388` — `_dbScope` annotation site
 *   - `compiler/src/codegen/db-driver.ts` — driver classification
 *   - SPEC §44.2 (driver resolution), §40.2 (program db= attr)
 *   - `docs/changes/v0.3-bug-3a-sql-emission/progress.md` — dispatch notes
 */
/**
 * One declared database handle. `transactions` is the declaring element's
 * `transactions=` value (§19.10.6 — `"concurrent"` opts a Postgres / MySQL handle into
 * one reserved connection per transaction; null = the default, serialized).
 */
export interface DbScope {
  connectionString: string;
  driver: "sqlite" | "postgres" | "mysql";
  transactions?: string | null;
  /** Where `transactions=` is written (for E-SQL-010), or null. */
  transactionsSpan?: unknown;
}

/** The span of a named attribute on a node, or null. */
function attrSpanOf(node: any, name: string): unknown {
  const attrs: any[] = node?.attrs ?? node?.attributes ?? [];
  const a = attrs.find((x: any) => x && x.name === name);
  return a?.span ?? node?.span ?? null;
}

export function collectDbScopes(
  fileAST: any,
): Map<string, DbScope> {
  // §8.1.1 (S451) — one handle per DATABASE a scope in this file names; each `?{}` is
  // lowered onto the handle of its NEAREST enclosing scope (`db-ownership.ts
  // resolveDbScopes` — the one rule, shared with the ownership decision and with the
  // per-node `_dbVar` tags codegen/index.ts sets from it). `_scrml_sql` stays the
  // file's default database (`fileDefaultDbDecl`: first `<db src=>`, else first
  // `<program db=>`), so a single-database file emits exactly what it always did.
  // Replaces the per-file single handle (g-impl1-db-resolution-not-nearest-s451).
  const scopes = new Map<string, DbScope>();
  for (const h of dbScopeResolutionFor(fileAST).handles) {
    const driverResult = resolveDbDriver(h.value);
    const driver: "sqlite" | "postgres" | "mysql" = driverResult.ok ? driverResult.info.driver : "sqlite";
    scopes.set(h.ident, {
      connectionString: h.value,
      driver,
      transactions: dbAttrValue(h.node, "transactions"),
      transactionsSpan: attrSpanOf(h.node, "transactions"),
    });
  }
  return scopes;
}

/**
 * The §8.1.1 resolution over this file's CURRENT node tree (recomputed per call — the
 * walk is cheap, and a cached answer could outlive a tree edit).
 */
export function dbScopeResolutionFor(fileAST: any): DbScopeResolution {
  const filePath = typeof fileAST?.filePath === "string" && fileAST.filePath ? fileAST.filePath : null;
  return resolveDbScopes(getNodes(fileAST), filePath);
}

/**
 * §12.6 (Library-mode emission) discriminator.
 *
 * Returns true iff a server-boundary function was escalated PURELY by body
 * content and therefore SHALL NOT emit a §12.3 HTTP-handler wrapper in
 * `--mode library`:
 *
 *   1. It has at least one escalation reason and EVERY reason is
 *      `kind:"server-only-resource"` (§12.2 Triggers 1/3 — a server-only
 *      import or `?{}` SQL). An `explicit-annotation` reason (explicit
 *      `server`) or a `protected-field-access` reason makes this false → the
 *      wrapper is retained.
 *   2. It carries NO explicit `route=` / `method=` (explicitRoute /
 *      explicitMethod are null) — an explicit route is an explicit endpoint
 *      declaration and retains the wrapper.
 *   3. SCOPE GUARD: the function body contains no TOP-LEVEL server-only node
 *      (inline `?{}` / transaction-block / server-context meta — the
 *      `isServerOnlyNode` set). Such a body does NOT emit cleanly as a plain
 *      library export today (separate staged lifecycle — W5a/W5b / E-CG-006),
 *      so suppressing its wrapper would strand it with neither a working
 *      export nor an endpoint. We leave those cases unchanged (out of scope).
 *
 * The import-escalated shape (a plain `export function` importing e.g.
 * `scrml:fs`) satisfies all three and is suppressed; it already emits a clean
 * `export function` in the library `.js`.
 */
function isBodyOnlyEscalation(route: any, fnNode: any): boolean {
  const reasons: Array<{ kind?: string }> = Array.isArray(route?.escalationReasons)
    ? route.escalationReasons
    : [];
  if (reasons.length === 0) return false;
  if (!reasons.every((r) => r && r.kind === "server-only-resource")) return false;
  if (route?.explicitRoute != null || route?.explicitMethod != null) return false;

  // Scope guard: no server-only node in the function body. Such a body does NOT
  // emit cleanly as a plain library export today (§44.7.1 staged lifecycle / cf.
  // E-SQL-009), so the fn keeps its route-handler wrapper (its server home) —
  // the library `.js` omits it entirely (W5b, emit-library.ts prunes every
  // server-boundary fn from the client-facing artifact). Two scans:
  //   (a) top-level server-only-node scan (import/meta/env resources + a bare
  //       top-level `?{}` statement).
  //   (b) W5b deep SQL/transaction scan — a `?{}` nested in a const/let init or
  //       a return expr (`const r = ?{...}.get()`) is NOT a top-level
  //       server-only node, and `isServerOnlyNode`'s emitStringFromTree
  //       round-trip yields a comment placeholder (no `?{` sigil) for the
  //       chained form, so (a) misses it. The structural `sql-ref`/`sql`/
  //       `transaction-block` walk is round-trip-independent.
  const body: any[] = Array.isArray(fnNode?.body) ? fnNode.body : [];
  if (body.some((stmt) => isServerOnlyNode(stmt))) return false;
  if (containsSqlOrTransaction(body)) return false;

  return true;
}

/**
 * ss1 (g-route-mis-inference-server-called-pure-helper) — emit a module's
 * exported VALUE bindings (constants + pure functions) as native ESM exports
 * in its `.server.js`.
 *
 * BACKGROUND. A `.server.js` emits route handlers (`__ri_route_*` + `routes` +
 * `fetch`) but, in default (browser) mode, has NO value-export emission path —
 * only `--mode library` emits plain bindings. So a sibling SERVER bundle that
 * imports a module's exported constant or pure function by-name
 * (`import { rolePath, SESSION_TTL_SECONDS } from "./models/auth.server.js"`)
 * link-errors at RUNTIME: `SyntaxError: Export named 'rolePath' not found`
 * (a missing ESM export is a link error, not a syntax error — green compile,
 * `node --check` passes). This is the SERVER analog of the CLIENT's cross-file
 * module registry footer (emit-client.ts `buildModuleRegistryFooter`); the
 * server uses native ESM, so we emit standard `export` declarations rather than
 * a `_scrml_modules` registry.
 *
 * WHAT IS EMITTED.
 *   - `export const NAME = <lowered-init>;`  for each `export const` VALUE decl.
 *   - `export function NAME(...) { <lowered-body> }`  for each exported pure
 *     `function`/`fn`, INCLUDING a route-classified one (e.g. `rolePath`): the
 *     plain `export function` is ADDITIVE — the route handler `_scrml_handler_*`
 *     + `export const __ri_route_*` + `routes` + `fetch` all STAY (no collision:
 *     the handler/route carry `_scrml_*` / `__ri_route_*` prefixes).
 *
 * WHAT IS NOT EMITTED (correctness).
 *   - TYPE exports (`export type`) + type re-exports (`export { T } from ...`) —
 *     types have no runtime export; emitting them reintroduces the link error
 *     that the sibling Fix A (S208) guarded against.
 *   - COMPONENT consts (`export const Card = <markup/>`) — a markup-valued const
 *     is a component resolved at markup-mount time, NOT a runtime JS value (same
 *     class the client's `buildModuleRegistryFooter` `declaredBinding` probe
 *     filters out). Detected by a leading `<` in the initializer.
 *   - Channels / re-export / rename / local — no runtime VALUE export here.
 *   - Any binding ALREADY declared in the assembled body (no double-decl).
 *
 * The function bodies are lowered with `boundary: "client"` ON PURPOSE: an
 * exported pure helper is environment-agnostic, and client lowering produces a
 * SYNCHRONOUS body. Server (`boundary:"server"`) lowering wraps a `match` in
 * `await (async function(){...})()` (it assumes the enclosing async route
 * handler), which would make a plain `export function` non-async-but-`await`ing
 * (a SyntaxError) AND silently turn a synchronous `match`-helper into a
 * Promise-returning one — breaking synchronous callers (`if (!isValidHosTransition(a,b))`).
 * `==` still lowers to `_scrml_structural_eq` and `not` to `null` identically in
 * both modes; pure helpers touch no reactive cells, so no `_scrml_reactive_get`
 * is emitted. Const initializers are parsed (`parseExprToNode`) and lowered
 * (`emitExprField`, server mode — string/number literals, no cell refs).
 *
 * Returns the emitted lines as an array (empty when nothing to emit). The caller
 * appends them to `lines` BEFORE the helper-inline scans (structural-eq / wire /
 * log / SQL) so a `_scrml_structural_eq(` introduced ONLY by an exported helper
 * still triggers the helper's top-of-file inlining.
 */
/**
 * s457 (§21.4) — this module's re-exports of other `.scrml` modules, as native ESM
 * re-exports of their `.server.js`: `export { w as helper } from "./c.server.js";`.
 * §21.4: "Re-export follows standard ES module `export { name } from 'source'`
 * syntax" — before this the value-export block skipped every re-export, so a server
 * bundle importing a re-exported name failed to LINK (`Export named 'helper' not
 * found`), or found no `.server.js` at all when re-exports were the module's only
 * server-relevant content.
 *
 * The edges come from codegen/index.ts (`_serverReExportEdges`): local `.scrml`
 * sources only, `export *` already expanded to names (so a source's `routes` /
 * `fetch` / `__ri_route_*` are never re-exported by accident), type / channel /
 * engine names dropped. The specifier is re-based into dist space exactly like an
 * import (`distRelativeServerSpecifier`). A name this module already exports is
 * skipped (a duplicate export is a SyntaxError). Whether the source `.server.js`
 * exports each name is decided after every module is emitted, in api.js — a
 * re-export of a missing name would fail the whole module's link, not just that name.
 */
function serverReExportLines(fileAST: any, filePath: string, assembledBody: string): string[] {
  const edges = (fileAST as any)?._serverReExportEdges as
    | Array<{ specifier: string; names: Array<{ exported: string; imported: string }> }>
    | undefined;
  if (!Array.isArray(edges) || edges.length === 0) return [];
  const alreadyExported = (name: string): boolean => {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`^\\s*export\\s+(?:async\\s+)?(?:function\\*?|const|let|var|class)\\s+${esc}\\b`, "m").test(assembledBody) ||
      new RegExp(`^\\s*export\\s*\\{[^}]*\\b${esc}\\s*[,}]`, "m").test(assembledBody);
  };
  const out: string[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const specs: string[] = [];
    for (const { exported, imported } of edge.names) {
      if (seen.has(exported) || alreadyExported(exported)) continue;
      seen.add(exported);
      specs.push(imported === exported ? exported : `${imported} as ${exported}`);
    }
    if (specs.length === 0) continue;
    const spec = distRelativeServerSpecifier(edge.specifier, filePath, (fileAST as any)?._outputBaseDir);
    out.push(`export { ${specs.join(", ")} } from ${JSON.stringify(spec)};`);
  }
  return out;
}

function emitModuleValueExportLines(
  fileAST: any,
  filePath: string,
  assembledBody: string,
  errors?: CGError[],
  exportRegistry?: ServerExportRegistry | null,
  /** s464 fix round 3 (N1): when given, `export const/let/var` values go HERE (for the
   *  D-5 closure to place in dependency order) instead of into the returned lines. */
  outValues?: ExportedModuleValue[],
): string[] {
  // Collect logic blocks (the `${ ... }` bodies). Mirrors emit-library's
  // collectLogicBlocks — exported value decls live in the file's logic body.
  const logicBlocks: any[] = [];
  const collectLogic = (nodeList: any[]): void => {
    for (const node of nodeList) {
      if (!node || typeof node !== "object") continue;
      if (node.kind === "logic" && Array.isArray(node.body)) logicBlocks.push(node);
      if (Array.isArray(node.children)) collectLogic(node.children);
    }
  };
  collectLogic(getNodes(fileAST));
  const reExportLines = serverReExportLines(fileAST, filePath, assembledBody);
  if (logicBlocks.length === 0 && reExportLines.length === 0) return [];

  // Already-declared guard: skip a binding whose name is already declared at
  // top level in the assembled body (avoids double-decl).
  const isAlreadyDeclared = (name: string): boolean => {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `^(?:export\\s+)?(?:async\\s+)?(?:function\\*?|const|let|var)\\s+${esc}\\b`,
      "m",
    );
    return re.test(assembledBody);
  };

  // Index the synthetic `function-decl` nodes (the EXPORT branch produces one
  // per exported function, carrying full params + body) by name. `emitLogicNode`
  // skips `fromExport` nodes, so we emit them here via `emitFnShortcutBody`.
  const fnDeclByName = new Map<string, any>();
  for (const logic of logicBlocks) {
    for (const stmt of (logic.body ?? [])) {
      if (stmt && stmt.kind === "function-decl" && stmt.fromExport === true && stmt.name) {
        fnDeclByName.set(stmt.name, stmt);
      }
    }
  }

  // Recursive server-only-body check. An exported function whose body contains
  // a `?{}` SQL / transaction / server-context-meta node ANYWHERE (top level or
  // nested in a loop / branch / match arm) is NOT an environment-agnostic pure
  // helper — it is a server OPERATION (e.g. a `runSeeds()` DB seeder). Emitting
  // it as a synchronous value export would (a) produce `await` outside an async
  // function and (b) lower its `?{}` to the client-cannot-evaluate `const x =
  // null` stub. Skip such functions entirely (their server route handler, if
  // any, is emitted above by the route path).
  const bodyHasServerOnlyNode = (nodes: any[]): boolean => {
    if (!Array.isArray(nodes)) return false;
    for (const n of nodes) {
      if (!n || typeof n !== "object") continue;
      if (isServerOnlyNode(n)) return true;
      if (bodyHasServerOnlyNode(n.body)) return true;
      if (bodyHasServerOnlyNode(n.consequent)) return true;
      if (Array.isArray(n.alternate) ? bodyHasServerOnlyNode(n.alternate) : (n.alternate && bodyHasServerOnlyNode([n.alternate]))) return true;
      if (bodyHasServerOnlyNode(n.arms)) return true;
      if (bodyHasServerOnlyNode(n.cases)) return true;
      if (bodyHasServerOnlyNode(n.children)) return true;
    }
    return false;
  };

  const constLines: string[] = [];
  const fnBlocks: string[] = [];

  // W5b (S239, §44.7.1 / D5 GENERALIZE) — async-coloring for the value exports:
  // a FIXPOINT over the module's exported-fn call graph (shared with the tool-dep
  // `generateToolLibraryJs` — emit-library-shared.computeAsyncFnNames), seeded by
  // direct `?{}` / `_{}` bodies. A fn that DIRECTLY does `?{}` SQL, OR that
  // transitively CALLS one (an orchestrator `report()` calling a `?{}`-doing
  // `loadRows()`), is `async` and awaits its async callees — else the callee's
  // Promise leaks un-awaited (`rows` is a Promise, `rows.length` is undefined).
  //
  // S466 r7 (HIGH-A root fix) — the value exports no longer run their OWN fixpoint
  // over the EXPORTED functions alone (a non-exported helper `function inner(p, h) {
  // return verifyPassword(p, h) }` was invisible to it: `export function check` shipped
  // sync with `if (!inner(p, h))` — a Promise, always truthy). They read THE file's
  // async name set (file-async-fns.ts, computed once by codegen/index.ts over every
  // file-scope function, binding, server function and async import): the same set that
  // told every importer `check` is async.
  const _veCalleeMap = buildServerCalleeImportMap(fileAST);
  const asyncFnNames = asyncFnNamesOfFile(fileAST);
  // s440 — nested helpers inside a value-exported fn (same facts as the lowering).
  // s441 — the same pass collects every async fn used as a VALUE (S440 F4).
  const _veEscapes: AsyncEscapeSite[] = [];
  {
    const _veReg = exportRegistry ?? null;
    const _veNestedFacts = {
      boundNames: fileBoundNamesOf(fileAST),
      asyncFnNames,
      isStdlibAsync: (_veReg && _veReg.size > 0)
        ? (n: string): boolean => {
            return isPromiseReturningImportedCallee(n, _veCalleeMap, _veReg);
          }
        : null,
    };
    for (const _vfn of fnDeclByName.values()) annotateNestedAsyncHelpers(_vfn, _veNestedFacts, /*sqlIsAsync*/ true, _veEscapes);
  }
  // E-FOREIGN-006/007 and E-SQL-006 raised while lowering an async ss1 fn body go
  // to the run-wide refused-lowering sink (refused-lowering-errors.ts, drained by
  // runCG, one diagnostic per construct) — s456.

  for (const logic of logicBlocks) {
    for (const stmt of (logic.body ?? [])) {
      if (!stmt || stmt.kind !== "export-decl") continue;
      const kind: string = stmt.exportKind;
      const name: string = stmt.exportedName;
      if (!name) continue;

      // Value binding — `export const`, PLUS `export let` / `export var`. The
      // export-decl carries no paired const-decl / initExpr, only `raw` (tokenized
      // source). Split off the initializer and lower it.
      //
      // g-serve-tool-peer-callable-drops-module-let (S256): the pre-fix branch was
      // `const`-ONLY, so `export let` (a MUTABLE module-level binding) was NEVER
      // emitted as a runtime value here — it fell through to the `skip` below. In a
      // serve= tool a `<endpoint>` arm that referenced it fired E-SCOPE-001, but an
      // in-process PEER CALLABLE (or `main`) that closed over it slipped past that
      // check and hit a SILENT boot/route `ReferenceError: <name> is not defined`.
      // A mutable module-level `export let` is a runtime binding exactly like
      // `export const`, so emit it with its own keyword (mirrors the `const` shape;
      // the browser client still fetches any retained route). `export var` is folded
      // in for completeness (same lowering).
      if (kind === "const" || kind === "let" || kind === "var") {
        if (isAlreadyDeclared(name)) continue;
        const raw: string = String(stmt.raw ?? "");
        // g-263 — a type-ANNOTATED value export carries a build-time clean init
        // (`valueInit`, split from its `: TYPE` annotation). The raw regex below is
        // annotation-blind (a leading `: TYPE` between the name and `=` defeats
        // `const \w+ \s* =`), so prefer the AST field; fall back to the regex for
        // the unannotated legacy shape (byte-identical). A server-only-init
        // annotated const has no `valueInit` and a raw with no `=` → skipped here.
        let init: string | null = (typeof (stmt as any).valueInit === "string")
          ? String((stmt as any).valueInit).trim()
          : null;
        if (init == null) {
          const m = raw.match(/^\s*export\s+(?:const|let|var)\s+\w+\s*=\s*([\s\S]+)$/);
          if (!m) continue;
          init = m[1].trim();
        }
        if (!init) continue;
        // A markup-valued const is a COMPONENT (resolved at markup-mount time),
        // not a runtime JS value — skip it. No scrml VALUE expression begins
        // with `<` (comparison operators are binary, never leading).
        if (init.startsWith("<")) continue;
        // A `?{}`-initialized const is a server-only SQL read, not a pure value.
        if (init.includes("?{")) continue;
        // S466 r8 (HIGH-2) — the builder's parsed init when it has one (Rule 7); an
        // async function-valued export (in the file's set by its body) is emitted
        // `async`, its calls awaited, exactly like the D-5 copy of a non-exported one.
        const initNode = ((stmt as any).valueInitExpr as any) ?? parseExprToNode(init, filePath, 0);
        const _veAsync = asyncByBodyOf(asyncFnNames).has(name);
        const lowered = _veAsync
          ? emitExprField(asyncFnValueDecl({ initExpr: initNode }).initExpr, init, {
              mode: "server",
              asyncCalleeMap: _veCalleeMap,
              asyncExportRegistry: exportRegistry ?? null,
              serverFnNames: asyncFnNames,
            } as any)
          : emitExprField(initNode, init, { mode: "server" });
        const _kw = kind === "var" ? "var" : (kind === "let" ? "let" : "const");
        if (outValues) {
          outValues.push({ name, text: `export ${_kw} ${name} = ${lowered};`, order: (stmt.span?.start ?? 0), initNode });
        } else {
          constLines.push(`export ${_kw} ${name} = ${lowered};`);
        }
        continue;
      }

      // Exported function. Emit a plain `export function` ADDITIVELY.
      if (kind === "function" || kind === "fn") {
        if (isAlreadyDeclared(name)) continue;
        const fnNode = fnDeclByName.get(name);
        if (!fnNode || !Array.isArray(fnNode.body)) continue;
        // S466 r7 — the export's OWN signature is async when its body is (it does `?{}` or
        // reaches anything async — a helper, a peer, an import: `asyncByBodyOf`); a server
        // function that is in the file set only as itself keeps its pre-r7 sync value
        // copy (an importer's `await` of it is harmless). Its body's call sites read the
        // whole set (a call to an async peer is awaited).
        const isAsync = asyncByBodyOf(asyncFnNames).has(name);
        // W5b / D5 GENERALIZE — an ASYNC fn (its body does `?{}` SQL / `_{}`, OR it
        // transitively CALLS one) emits as a REAL IN-PROCESS callable: the `?{}`
        // lowers SERVER-boundary to `await _scrml_sql\`…\`` against the module's OWN
        // connection, and it awaits its async peers (the fixpoint above). A server /
        // in-process consumer importing this module by-name
        // (`import { countItems } from "./x.server.js"`) calls it directly — NO HTTP
        // boundary, NO `const x = null` client stub. The `_scrml_sql` handle is
        // declared by the §44.2 Bug-3a injection, which scans the WHOLE assembled
        // body (these ss1 lines INCLUDED — they are appended before that scan), so
        // the handle is present whether or not a route handler also references it.
        // The browser client still fetches it over the retained HTTP route (§12.6).
        // This is the server-half of W5b (the tool-half is generateToolLibraryJs).
        //
        // A NON-async server-only-body fn (a server-context `meta` / env / import,
        // OR a `<transaction>` — STAGED §44.6, not `?{}`-colored) is out of scope:
        // it keeps its route handler and is skipped here (a synchronous stub would
        // null-out its resource access or carry an un-awaitable body).
        if (!isAsync && bodyHasServerOnlyNode(fnNode.body)) continue;
        // Shared per-fn emitter (emit-library-shared) — same async-coloring +
        // boundary rule as the tool-dep `generateToolLibraryJs`.
        // s466 fix round 5 (§7.3.2) — SERVER-PLACED for the parameter-default
        // closed set only when server code reaches it (server-reached-exports.ts)
        // or it is itself a server operation (async). Being emitted into this
        // bundle is not placement: a library function only client code calls is a
        // client function, as the same function in the app file is. No reach
        // entry (a library no file in the compilation imports — its consumers are
        // outside it) keeps every exported function server-placed.
        const _reached = (fileAST as any)?._serverReachedExports as Set<string> | undefined;
        const _serverPlaced = isAsync || !_reached || _reached.has(name);
        fnBlocks.push(emitLibraryFnMember(fnNode, { isExported: true, asyncFnNames, ownAsync: isAsync, serverPlaced: _serverPlaced }));
        continue;
      }

      // All other export kinds (type / re-export / re-export-all / rename /
      // local / channel) have NO runtime VALUE export here — skip.
    }
  }

  // No-silent-leak backstop (S239 finding 1) — the route-handler `_syncStdlibAsyncCalls`
  // drain runs BEFORE this ss1 value-export emit, so a stdlib-async call in a
  // non-awaitable position inside a VALUE-exported fn was never diagnosed (a bare
  // `hs.some(h => verifyPassword(pw,h))` shipped an accept-all auth bypass).
  // Structurally re-scan each async value-export fn here (a pure value-export fn is
  // not a route handler, so no double-report) and FAIL CLOSED. Deduped against
  // existing errors by code+span.
  if (errors) {
    const _pushVeDeduped = (err: CGError): void => {
      const es = err.span as { start?: number };
      const dup = errors.some((x) => x.code === err.code && (x.span as { start?: number })?.start === es?.start);
      if (!dup) errors.push(err);
    };
    // Run BOTH detectors over ALL value-export fns (not just the colored ones): a
    // raw-verbatim-body async call no longer colors its fn ([4]) but is still an
    // unawaitable boundary that must fail closed; an indirect alias call likewise.
    for (const fnNode of fnDeclByName.values()) {
      const nm = fnNode?.name as string | undefined;
      if (!nm) continue;
      for (const site of collectNonAwaitableAsyncCalls(fnNode.body, _veCalleeMap, exportRegistry ?? null, asyncFnNames, fnNode.params, fnNode.span)) {
        _pushVeDeduped(syncCallbackErrorForSite(site, null, filePath));
      }
      for (const a of collectAliasedAsyncCalls(fnNode.body, _veCalleeMap, exportRegistry ?? null, asyncFnNames)) {
        _pushVeDeduped(aliasedAsyncCallError(a.alias, a.resolved, a.span, filePath));
      }
    }
    for (const err of asyncEscapeErrors(_veEscapes, filePath)) _pushVeDeduped(err);
  }

  if (constLines.length === 0 && fnBlocks.length === 0 && reExportLines.length === 0) return [];

  const out: string[] = [];
  out.push("");
  out.push("// --- ss1: module value exports (constants + pure fns) for cross-file server imports ---");
  // s457 (§21.4) — re-exports first: they bind nothing locally, so order is free.
  for (const l of reExportLines) out.push(l);
  if (reExportLines.length > 0 && (constLines.length > 0 || fnBlocks.length > 0)) out.push("");
  // Consts first (dependency order / readability — a referencing fn reads them
  // at call time, but emitting consts first keeps the file readable).
  for (const l of constLines) out.push(l);
  if (constLines.length > 0 && fnBlocks.length > 0) out.push("");
  for (let i = 0; i < fnBlocks.length; i++) {
    out.push(fnBlocks[i]);
    if (i < fnBlocks.length - 1) out.push("");
  }
  out.push("");
  return out;
}

/**
 * D-5 (adopter report, S293) + s464 fix round 2 — the module-level bindings the
 * server bundle CLOSES OVER, as a transitive closure, emitted in dependency order.
 *
 * THE BUG (S293). `${ const ROLES = [...]  fn labelFor(i) { return ROLES[i] }
 * server fn describe(i) { return labelFor(i) } }` emitted `return ROLES[i];` into
 * `.server.js` with no `const ROLES` in that bundle — a runtime ReferenceError
 * with zero diagnostics. The S293 pass fixed the one-hop case only.
 *
 * WHAT ROUND 2 ADDS (the bindings a server body needs are a CLOSURE, not a list):
 *   - a const derived from another const (`const BASE = 5; const RATE = BASE * 2`);
 *   - a const whose initializer calls a plain pure `fn` (`const RATE = dbl(4)`) —
 *     the `fn` is emitted too (as a synchronous helper, like every pure-`fn` helper);
 *   - member reads (`const TOTAL = LIST.length`) and destructuring declarations
 *     (`const { a, b } = …` / `const [p, q] = …`);
 *   - a plain `fn` the bundle needs only through a module value (`export const
 *     V = f(2)`).
 * Each binding is emitted once, values in SOURCE ORDER (a `const` can only read an
 * earlier one), functions hoisted.
 *
 * ORDER (the TDZ fix). Exported values (`export const A = BASE + 1`) are emitted by
 * the value-export block and RUN AT MODULE LOAD, so what they read must already be
 * initialized. The caller therefore places this block's `before` lines ahead of
 * the value-export block; only a binding that itself reads an exported value goes
 * in `after` (emitted after the value exports).
 *
 * REFUSAL (never a dangling reference). A needed binding that cannot run on the
 * server — its initializer reads `@`-state, a browser-only global, or a name the
 * server bundle does not have — is E-ROUTE-002 (§12.4: a server-escalated function
 * SHALL NOT reach client-only code; the message names the chain). The refusal is
 * raised only on PRECISE evidence: a link through an initializer's parsed
 * identifiers, from a server-body use that is not a property access, an object
 * key, or a name the body declares itself. A token that might be a shadowing local
 * still gets the binding emitted when it is emittable (harmless), but never a
 * refusal. Bindings the route path owns (`?{}` / server-only inits), markup
 * components, and declarations without a parsed initializer are skipped as before.
 *
 * Nothing leaves the client bundle: every line here is an ADDITIONAL server-side
 * declaration (the §14.8.9 protect-floor surface is untouched).
 */
const D5_SERVER_HOST_GLOBALS = new Set<string>([
  "Math", "JSON", "Date", "Object", "Array", "String", "Number", "Boolean", "RegExp",
  "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "BigInt", "Symbol", "Promise", "Reflect",
  "Proxy", "Intl", "Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError",
  "ArrayBuffer", "DataView", "Uint8Array", "Uint16Array", "Uint32Array", "Int8Array",
  "Int16Array", "Int32Array", "Float32Array", "Float64Array", "BigInt64Array",
  "BigUint64Array", "Uint8ClampedArray", "Infinity", "NaN", "undefined", "globalThis",
  "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent",
  "encodeURI", "decodeURI", "URL", "URLSearchParams", "TextEncoder", "TextDecoder",
  "structuredClone", "atob", "btoa", "console", "crypto",
]);
const D5_CLIENT_ONLY_GLOBALS = new Set<string>([
  "document", "window", "localStorage", "sessionStorage", "navigator", "location", "history",
]);

/**
 * `text` with every string literal, template quasi and comment blanked (cached).
 * s464 fix round 3 (N4): every module-scope / free-use question below is asked of
 * THIS text, so a column-0 `const LIM = 9` inside a multi-line template literal is
 * literal text, not a declaration.
 */
const _blankedCache = new Map<string, string>();
function blankedOf(text: string): string {
  let b = _blankedCache.get(text);
  if (b === undefined) {
    b = blankLiteralTextInSource(text, { blankRegex: true });
    if (_blankedCache.size > 64) _blankedCache.clear();
    _blankedCache.set(text, b);
  }
  return b;
}

/** Is `name` declared at MODULE scope of `body` (column-0 declaration or a named import)? */
function moduleScopeDeclares(body: string, name: string): boolean {
  const code = blankedOf(body);
  const moduleScope = code.split("\n").filter((l) => !/^\s/.test(l)).join("\n");
  if (topLevelBindingExists(moduleScope, name)) return true;
  const re = /^import\s*\{([^}]*)\}\s*from\b/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    for (const spec of m[1].split(",")) {
      const parts = spec.trim().split(/\s+as\s+/);
      if ((parts[1] ?? parts[0]).trim() === name) return true;
    }
  }
  return false;
}

/** Identifier tokens of CODE in `text` (literal text and property names excluded). */
function codeTokens(text: string): Set<string> {
  const out = new Set<string>();
  const blanked = blankedOf(text);
  const re = /[A-Za-z_$][A-Za-z0-9_$]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(blanked)) !== null) {
    const i = m.index;
    if (i > 0 && blanked[i - 1] === "." && !(i > 2 && blanked.slice(i - 3, i) === "...")) continue;
    if (i > 0 && /[0-9]/.test(blanked[i - 1])) continue;
    out.add(m[0]);
  }
  return out;
}

/**
 * Precise-evidence test for a REFUSAL: does `body` use `name` as a free reference —
 * not only as a property key / object key — in a MODULE-SCOPE UNIT (a top-level
 * function, handler or statement) that does not declare the same name itself?
 *
 * s464 fix round 3 (N4): the shadow test is per unit, not bundle-wide — a local
 * `const W` in an unrelated `server fn other()` no longer hides a free `W` in the
 * function that needs the module binding. Units are split on column-0 lines of the
 * literal-blanked text (a template's column-0 line is literal text, not a unit).
 */
function bodyHasFreeUse(body: string, name: string): boolean {
  const blanked = blankedOf(body);
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const local = new RegExp(
    `(?:\\b(?:const|let|var)\\s+(?:[\\[{][^=;]*\\b)?${esc}\\b)|(?:\\bfunction\\*?\\s*[A-Za-z0-9_$]*\\s*\\([^)]*\\b${esc}\\b[^)]*\\))|(?:\\(([^()]*\\b${esc}\\b[^()]*)\\)\\s*=>)|(?:\\b${esc}\\s*=>)|(?:\\bcatch\\s*\\(\\s*${esc}\\s*\\))`,
  );
  const use = new RegExp(`(?<![.$\\w])${esc}(?![$\\w])(?!\\s*:(?!:))`);
  // Module-scope units: a new unit starts at each column-0 line that is not a
  // closing bracket.
  const units: string[] = [];
  let cur: string[] = [];
  for (const line of blanked.split("\n")) {
    if (line.length > 0 && !/^[\s})\]]/.test(line) && cur.length > 0) { units.push(cur.join("\n")); cur = []; }
    cur.push(line);
  }
  if (cur.length > 0) units.push(cur.join("\n"));
  for (const u of units) {
    if (!use.test(u)) continue;
    if (local.test(u)) continue;
    return true;
  }
  return false;
}

interface D5Binding {
  kind: "value" | "fn";
  names: string[];
  node: any;
  order: number;
  /** An `export const` the value-export pass lowered (already chosen to emit). */
  exported?: boolean;
}

/** An `export const/let/var` the value-export pass lowered, handed to the D-5 closure (N1). */
interface ExportedModuleValue { name: string; text: string; order: number; initNode: any }

/** s464 fix round 3 (N3) — a non-deterministic call in a module value's initializer, if any. */
function nonDeterministicCallIn(fileAST: any, initText: string): string | null {
  for (const call of FN_NON_DET_CALLS) {
    const pat = call.split(".").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*\\.\\s*");
    const re = call.startsWith("new ")
      ? new RegExp(`\\bnew\\s+${call.slice(4)}\\b`)
      : new RegExp(`(?<![.$\\w])${pat}\\s*\\(`);
    if (re.test(initText)) return call;
  }
  // Non-deterministic `scrml:` stdlib members, by their LOCAL binding (an `as`
  // alias included) — the same registry E-FN-004 uses.
  const astImports = (fileAST?.ast?.imports ?? fileAST?.imports ?? []) as any[];
  for (const imp of (Array.isArray(astImports) ? astImports : [])) {
    const src = String(imp?.source ?? "");
    const members = FN_NONDET_STDLIB[src];
    if (!members) continue;
    const specs: Array<{ local: string; imported: string }> = Array.isArray(imp?.specifiers) && imp.specifiers.length > 0
      ? imp.specifiers.map((sp: any) => ({ local: String(sp?.local ?? sp?.imported ?? ""), imported: String(sp?.imported ?? sp?.local ?? "") }))
      : (Array.isArray(imp?.names) ? imp.names.map((n: string) => ({ local: n, imported: n })) : []);
    for (const { local, imported } of specs) {
      if (!local || !members.includes(imported)) continue;
      if (new RegExp(`(?<![.$\\w])${local.replace(/[$]/g, "\\$")}\\s*\\(`).test(initText)) return `${src}.${imported}`;
    }
  }
  return null;
}

/**
 * s464 fix round 3 (N3) — identifier tokens of the code this file runs on the
 * CLIENT: everything except server-placed function bodies (a CPS-split function
 * keeps its client half), pure `fn` helpers kept out of the client bundle, and the
 * module value declarations themselves (their client use is followed through the
 * closure's dependency walk instead).
 */
function clientSideTokens(fileAST: any, filePath: string, routeMap: any): Set<string> {
  const out = new Set<string>();
  const skipFn = (n: any): boolean => {
    const id = `${filePath}::${n?.span?.start}`;
    const r = routeMap?.functions?.get?.(id);
    if (r && r.boundary !== "client" && !r.cpsSplit) return true;
    if (routeMap?.pureFnClientSkipIds?.has?.(id)) return true;
    if (routeMap?.endpointClientSkipIds?.has?.(id)) return true;
    return false;
  };
  const seen = new Set<unknown>();
  const visit = (node: unknown, topLogicStmt: boolean): void => {
    if (node === null || node === undefined) return;
    if (typeof node === "string") { for (const t of codeTokens(node)) out.add(t); return; }
    if (typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) { for (const c of node) visit(c, topLogicStmt); return; }
    const n = node as any;
    if (n.kind === "function-decl" && skipFn(n)) return;
    if (topLogicStmt && (n.kind === "const-decl" || n.kind === "let-decl" || n.kind === "export-decl")) return;
    for (const key of Object.keys(n)) {
      if (key === "span") continue;
      visit(n[key], n.kind === "logic" && key === "body");
    }
  };
  visit(getNodes(fileAST), false);
  return out;
}

function planModuleBindingClosure(
  fileAST: any,
  filePath: string,
  assembledBody: string,
  errors?: CGError[],
  exportedValues: ExportedModuleValue[] = [],
  /** Identifier tokens of the code this file runs CLIENT-side (N3). */
  clientTokens: Set<string> = new Set(),
  // S465 r6 — the server await facts: an ASYNC function-valued binding (`const w = (a,
  // b) => check(a, b)`) is emitted `async`, every call in its body classified (awaited),
  // exactly as a function declaration with the same body; its callers await it
  // (buildServerCalleeImportMap). S466 r7 — "async" is THE file's set (file-async-fns.ts).
  asyncCalleeMap: CalleeImportMap | null = null,
  asyncExportRegistry: ServerExportRegistry | null = null,
): { before: string[]; after: string[]; decls: UserModuleDecl[] } {
  const asyncBindings = asyncFnNamesOfFile(fileAST);
  // 1. File-scope bindings, in source order.
  const bindings: D5Binding[] = [];
  const byName = new Map<string, D5Binding>();
  let order = 0;
  const collectLogic = (nodeList: any[]): void => {
    for (const node of (Array.isArray(nodeList) ? nodeList : [])) {
      if (!node || typeof node !== "object") continue;
      if (node.kind === "logic" && Array.isArray(node.body)) {
        for (const stmt of node.body) {
          if (!stmt || typeof stmt !== "object") continue;
          if (stmt.kind === "const-decl" || stmt.kind === "let-decl") {
            const names: string[] = typeof stmt.name === "string" && stmt.name
              ? [stmt.name]
              : (isDestructurePattern(stmt.name) ? [...iterDestructuredNames(stmt.name)] : []);
            if (names.length === 0) continue;
            const b: D5Binding = { kind: "value", names, node: stmt, order: order++ };
            bindings.push(b);
            for (const n of names) if (!byName.has(n)) byName.set(n, b);
          } else if (stmt.kind === "function-decl" && typeof stmt.name === "string" && stmt.name
              && stmt.fromExport !== true) {
            const b: D5Binding = { kind: "fn", names: [stmt.name], node: stmt, order: order++ };
            bindings.push(b);
            if (!byName.has(stmt.name)) byName.set(stmt.name, b);
          }
        }
      }
      if (Array.isArray(node.children)) collectLogic(node.children);
    }
  };
  collectLogic(getNodes(fileAST));
  // N1 — exported values join the SAME graph (already chosen to emit).
  for (const ev of exportedValues) {
    const b: D5Binding = { kind: "value", names: [ev.name], node: { span: { start: ev.order } }, order: ev.order, exported: true };
    bindings.push(b);
    if (!byName.has(ev.name)) byName.set(ev.name, b);
  }
  if (bindings.length === 0) return { before: [], after: [], decls: [] };
  // Source order is the tiebreak of the dependency order: the declaration's offset.
  for (const b of bindings) {
    const st = b.node?.span?.start;
    if (typeof st === "number") b.order = st;
  }
  // N2 — names the server bundle gets on its own when the emitted code references
  // them: imports (the import pass keeps a referenced specifier) and types (the
  // enum objects are injected when referenced).
  const importedNames = new Set<string>((buildCalleeImportMap(fileAST) as Map<string, unknown>).keys());
  const typeNames = new Set<string>();
  for (const d of ((fileAST as any).typeDecls ?? (fileAST as any).ast?.typeDecls ?? [])) {
    if (d && typeof d.name === "string") typeNames.add(d.name);
  }

  // 2. Closure. `strong` = precise evidence for a refusal (see the docblock).
  type Need = { via: string[]; strong: boolean };
  const needed = new Map<D5Binding, Need>();
  const stack: D5Binding[] = [];
  const need = (b: D5Binding, via: string[], strong: boolean): void => {
    const prev = needed.get(b);
    if (prev) { if (strong && !prev.strong) { prev.strong = true; prev.via = via; stack.push(b); } return; }
    needed.set(b, { via, strong });
    stack.push(b);
  };
  const declaredInBody = (n: string): boolean => moduleScopeDeclares(assembledBody, n);
  for (const t of codeTokens(assembledBody)) {
    const b = byName.get(t);
    if (!b || declaredInBody(t)) continue;
    need(b, [t], bodyHasFreeUse(assembledBody, t));
  }

  const emittedValue = new Map<D5Binding, string>();
  const fnIds = new Set<string>();
  const fnNodes: any[] = [];
  const refused = new Set<D5Binding>();
  const refuse = (b: D5Binding, why: string, fix: string): void => {
    refused.add(b);
    const n = needed.get(b)!;
    if (!n.strong || !errors) return;
    const chain = ["server code", ...n.via].map((s) => `\`${s}\``).join(" → ").replace("`server code`", "server code");
    errors.push(new CGError(
      "E-ROUTE-002",
      `E-ROUTE-002: server code needs the module-level \`${b.names.join(", ")}\` (${chain}), but it ` +
      `cannot run on the server: ${why}. A value the server bundle closes over must be computable ` +
      `on the server (§12.4). Resolution: ${fix}`,
      (b.node?.span ?? {}),
      "error",
    ));
  };
  const FIX_CLIENT_VALUE = "read the value on the client and pass it to the server function as an argument.";
  // N3 — is a module value used by CLIENT code (directly, or through another module
  // value whose initializer reads it)?
  const clientUsed = (b: D5Binding): boolean => {
    const seenB = new Set<D5Binding>();
    const visit = (x: D5Binding): boolean => {
      if (seenB.has(x)) return false;
      seenB.add(x);
      if (x.names.some((n) => clientTokens.has(n))) return true;
      for (const y of bindings) {
        if (y.kind !== "value" || y === x || y.exported) continue;
        const t = typeof y.node?.init === "string" ? y.node.init : "";
        if (x.names.some((n) => new RegExp(`(?<![.$\\w])${n.replace(/[$]/g, "\\$")}(?![$\\w])`).test(t)) && visit(y)) return true;
      }
      return false;
    };
    return visit(b);
  };
  // N1 — exported values are pre-chosen: record their text and seed their deps.
  for (const ev of exportedValues) {
    const b = byName.get(ev.name)!;
    needed.set(b, { via: [ev.name], strong: true });
    emittedValue.set(b, ev.text);
    if (ev.initNode) {
      forEachIdentInExprNode(ev.initNode, (id: any) => {
        const n: string = typeof id?.name === "string" ? id.name : "";
        const dep = n ? byName.get(n) : undefined;
        if (dep && dep !== b && !declaredInBody(n)) need(dep, [ev.name, n], true);
      });
    }
    for (const t of codeTokens(ev.text)) {
      const dep = byName.get(t);
      if (dep && dep !== b && !declaredInBody(t)) need(dep, [ev.name, t], false);
    }
  }
  const deps = new Map<D5Binding, Set<D5Binding>>();
  const addDep = (from: D5Binding, to: D5Binding): void => {
    if (!deps.has(from)) deps.set(from, new Set());
    deps.get(from)!.add(to);
  };

  while (stack.length > 0) {
    const b = stack.pop()!;
    if (refused.has(b) || emittedValue.has(b) || (b.kind === "fn" && fnIds.has(`${filePath}::${b.node?.span?.start}`))) continue;
    const via = needed.get(b)!.via;
    const strong = needed.get(b)!.strong;
    if (b.kind === "value") {
      const decl = b.node;
      if (isServerOnlyNode(decl)) continue;
      const initStr: string = typeof decl.init === "string" ? decl.init : "";
      if (initStr.trim().startsWith("<") || initStr.includes("?{")) continue;
      if (!decl.initExpr) continue;
      let cellRef: string | null = null;
      forEachAtRef(decl.initExpr, (bare) => { if (!cellRef) cellRef = bare; }, { descendNestedFns: true, opaqueCode: true });
      if (cellRef) { refuse(b, `its initializer reads \`@${cellRef}\`, which lives in the browser`, FIX_CLIENT_VALUE); continue; }
      let bad: string | null = null;
      forEachIdentInExprNode(decl.initExpr, (id: any) => {
        const n: string = typeof id?.name === "string" ? id.name : "";
        if (!n || bad) return;
        const dep = byName.get(n);
        if (dep && dep !== b) {
          if (!declaredInBody(n)) { addDep(b, dep); need(dep, [...via, n], strong); }
          return;
        }
        if (D5_SERVER_HOST_GLOBALS.has(n) || declaredInBody(n) || importedNames.has(n) || typeNames.has(n)) return;
        if (D5_CLIENT_ONLY_GLOBALS.has(n)) { bad = `its initializer reads the browser-only global \`${n}\``; return; }
        bad = `its initializer reads \`${n}\`, which is not declared in this file and not imported`;
      });
      if (bad) { refuse(b, bad, FIX_CLIENT_VALUE); continue; }
      // N3 — a non-deterministic initializer evaluated in BOTH bundles holds two
      // different values; refuse when client code also uses the binding.
      {
        let initText = typeof decl.init === "string" ? decl.init : "";
        if (!initText.trim()) { try { initText = emitStringFromTree(decl.initExpr); } catch { initText = ""; } }
        // Literal-blanked (s464 fix round 4): `"call Date.now() later"` is text.
        const nd = nonDeterministicCallIn(fileAST, blankedOf(initText));
        if (nd && clientUsed(b)) {
          refuse(b,
            `its initializer calls \`${nd}\`, which is non-deterministic, and client code also uses ` +
            `\`${b.names.join(", ")}\` — the client and server bundles would each evaluate it and hold ` +
            `DIFFERENT values`,
            "produce the value on one side and pass it to the other (an argument to the server " +
            "function, or a value the server function returns).");
          continue;
        }
      }
      // S465 r6 — SPEC §13.2: an async-coloured function SHALL NOT be used as a value.
      // A module value that aliases / stores / returns one (`const w = w0`, `const o = {
      // w: w0 }`, `const z = () => w0`), or that CALLS one at module init (`const v =
      // w0(1)` — it would hold the Promise), is refused rather than shipped un-awaited.
      {
        const _isAsyncName = (n: string): boolean =>
          asyncBindings.has(n) || isPromiseReturningImportedCallee(n, asyncCalleeMap, asyncExportRegistry);
        const _isFnValue = decl.initExpr.kind === "lambda" ||
          (decl.initExpr.kind === "escape-hatch" && /^(Arrow|Function)/.test(String(decl.initExpr.nativeKind ?? "")));
        const _bad: string[] = [];
        for (const u of asyncValueUsesIn(decl.initExpr, _isAsyncName, ASYNC_COMBINATOR_METHODS)) _bad.push(u.name);
        if (!_isFnValue) {
          forEachIdentInExprNode(decl.initExpr, (id: any) => {
            if (typeof id?.name === "string" && _isAsyncName(id.name) && !_bad.includes(id.name)) _bad.push(id.name);
          });
        }
        if (_bad.length > 0) {
          refused.add(b);
          recordRefusedLowering(new CGError(
            "E-ASYNC-FN-ESCAPES-AS-VALUE",
            `E-ASYNC-FN-ESCAPES-AS-VALUE: the module value \`${b.names.join(", ")}\` uses \`${_bad[0]}\`, which the compiler emits ` +
              "`async`, as a value (or calls it while the module loads): whoever reads it would get an un-awaited " +
              "Promise, which is always truthy (§13.2). Call the function directly where the result is needed — " +
              `\`${_bad[0]}(…)\` inside a function body — or declare the helper with \`function\`.`,
            decl.span ?? {},
          ), decl);
          continue;
        }
      }
      const _isAsyncBinding = b.names.length === 1 && asyncByBodyOf(asyncBindings).has(b.names[0]);
      const code = emitLogicNode(_isAsyncBinding ? asyncFnValueDecl(decl) : decl, {
        boundary: "server" as const,
        insideFunctionBody: true,
        // S466 r8 (HIGH-1) — module bindings are not locals (moduleLevelDeclaredNames).
        declaredNames: moduleLevelDeclaredNames(byName.keys(), asyncBindings),
        ...(_isAsyncBinding ? { asyncCalleeMap, asyncExportRegistry } : {}),
      } as any);
      if (!code) continue;
      const text = serverRewriteEmitted(code);
      emittedValue.set(b, text);
      // Lambda bodies are not in the identifier walk; their module reads are deps too.
      for (const t of codeTokens(text)) {
        const dep = byName.get(t);
        if (dep && dep !== b && !declaredInBody(t)) { addDep(b, dep); need(dep, [...via, t], false); }
      }
    } else {
      const fn = b.node;
      const id = `${filePath}::${fn?.span?.start}`;
      // A function named DIRECTLY by server code is route inference's to place (a
      // server function, a peer, a pure-`fn` helper); one it did not place is a
      // separate, pre-existing defect class (g-mounthydrate-client-scope-loader-s465,
      // g-cell-reading-fn-called-inline-from-server-undefined-no-diagnostic-s464),
      // not refused here. Only a function reached THROUGH a module value's
      // initializer is this pass's to emit or refuse.
      if ((!isPlainPureFn(fn) || fnReachesAtName(fn, filePath)) && via.length <= 1) {
        refused.add(b);
        continue;
      }
      if (!isPlainPureFn(fn)) {
        refuse(b, `\`${b.names[0]}\` is a client-side \`function\` (only a pure \`fn\` can be copied to the server)`,
          `declare \`${b.names[0]}\` as a pure \`fn\`, or compute the value inside the server function.`);
        continue;
      }
      if (fnReachesAtName(fn, filePath)) {
        refuse(b, `\`fn ${b.names[0]}\` reads \`@\`-state, which lives in the browser`, FIX_CLIENT_VALUE);
        continue;
      }
      fnIds.add(id);
      fnNodes.push(fn);
      const one = emitEndpointServerHelperLines([fn], filePath, new Set([id]), "", null);
      for (const t of codeTokens(one.join("\n"))) {
        const dep = byName.get(t);
        if (dep && dep !== b && !declaredInBody(t)) { addDep(b, dep); need(dep, [...via, t], false); }
      }
    }
  }

  // 3. Order (N1): ONE dependency-ordered sequence of every module value the bundle
  //    carries — exported or not — with source order as the tiebreak. Every value
  //    is initialized at module load, so a value must follow everything it reads.
  for (const [b, text] of emittedValue) {
    for (const t of codeTokens(text)) {
      const d = byName.get(t);
      if (d && d !== b && emittedValue.has(d)) addDep(b, d);
    }
  }
  const pending = new Set<D5Binding>(emittedValue.keys());
  const orderedVals: D5Binding[] = [];
  while (pending.size > 0) {
    const ready = [...pending]
      .filter((b) => ![...(deps.get(b) ?? [])].some((d) => pending.has(d) && d !== b))
      .sort((x, y) => x.order - y.order);
    // A cycle (should not happen in valid scrml): fall back to source order.
    const next = ready.length > 0 ? ready[0] : [...pending].sort((x, y) => x.order - y.order)[0];
    pending.delete(next);
    orderedVals.push(next);
  }
  const beforeVals = orderedVals.map((b) => emittedValue.get(b)!);
  const fnBlock = fnIds.size > 0 ? emitEndpointServerHelperLines(fnNodes, filePath, fnIds, "", null) : [];

  const block = (vals: string[], fns: string[]): string[] => {
    if (vals.length === 0 && fns.length === 0) return [];
    const out: string[] = [""];
    out.push("// --- module-level values, in dependency order (exports + what the server code closes over, D-5) ---");
    out.push("// The non-exported ones are also in the client bundle; these are ADDITIONAL");
    out.push("// declarations for the server side, not a relocation.");
    for (const l of vals) out.push(l);
    for (const l of fns) out.push(l);
    out.push("");
    return out;
  };
  const decls: UserModuleDecl[] = [];
  for (const [b, text] of emittedValue) if (!b.exported) for (const n of b.names) decls.push({ name: n, node: b.node, text });
  for (const fn of fnNodes) decls.push({ name: fn.name, node: fn, text: null });
  return { before: block(beforeVals, fnBlock), after: [], decls };
}

/** A module-scope declaration the user's code puts into the server bundle under its own name. */
interface UserModuleDecl { name: string; node: any; text: string | null }

/**
 * s464 fix round 2 (item 5) — the COMPLETE collision check. Run on the fully
 * assembled server bundle, so every compiler-injected binding is visible however
 * late it is added (`import { SQL } from "bun"`, `_SCRML_TENANT_DECLARED`, the
 * enum objects, `routes` / `fetch`). A user declaration (a pure-`fn` helper or a
 * D-5 module binding) whose name the bundle declares more than once is E-CG-016;
 * the user's copy is removed so the only diagnostic is the actionable one, not a
 * generic "compiler defect" from the emit-validation gate.
 */
function checkUserModuleDeclCollisions(
  emitted: string,
  decls: UserModuleDecl[],
  errors: CGError[],
): string {
  let out = emitted;
  const seen = new Set<string>();
  for (const d of decls) {
    if (!d.name || seen.has(d.name)) continue;
    seen.add(d.name);
    const esc = d.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const declRe = new RegExp(`^(?:export\\s+)?(?:const|let|var|(?:async\\s+)?function\\*?|class)\\s+${esc}\\b`, "gm");
    // Count on the literal-blanked text (N4): a column-0 `const K = 9` inside a
    // template literal is text, not a declaration.
    let count = (blankedOf(out).match(declRe) ?? []).length;
    if (moduleScopeDeclares(out.replace(declRe, "// "), d.name)) count++;
    if (count <= 1) continue;
    errors.push(new CGError(
      "E-CG-016",
      `E-CG-016: \`${d.name}\` is declared by your code in the server bundle (it is reached by server ` +
      `code), but \`${d.name}\` is also a binding the compiler declares in that bundle (e.g. the ` +
      `\`import { SQL } from "bun"\` runtime handle, a compiler-generated table, the \`routes\` / ` +
      `\`fetch\` WinterCG exports, or a page-local enum). The bundle cannot declare it twice. ` +
      `Resolution: rename it.`,
      (d.node?.span ?? {}),
      "error",
    ));
    if (d.text !== null) {
      const i = out.indexOf(d.text);
      if (i >= 0) out = out.slice(0, i) + out.slice(i + d.text.length);
    } else {
      out = out.replace(new RegExp(`^function ${esc}\\([^\\n]*\\n(?:[^\\n]*\\n)*?\\}\\n`, "m"), "");
    }
  }
  return out;
}


/**
 * §61 `<endpoint>` private-arm reachability — emit a LOCAL, non-exported pure
 * `fn` referenced (directly or transitively) from an `<endpoint>` arm body
 * (§61.2 — the canonical `<FleetStatus : fleetStatus()>` form) as a plain
 * SERVER-side `function NAME(...) { <body> }`. Without this the fn tree-shakes
 * out of the `.server.js` and the endpoint handler's `await fleetStatus()`
 * (§61.5) references an undefined symbol at runtime.
 *
 * The fnNodeIds come from `RouteMap.endpointServerHelperIds` (route-inference's
 * server-reachability closure). The matching `.client.js` SKIP is
 * `RouteMap.endpointClientSkipIds` (emit-functions, §61.6) — a server-ONLY
 * helper never leaks to the client bundle.
 *
 * Bodies are lowered with `boundary:"client"` — a SYNCHRONOUS pure body,
 * identical to `emitModuleValueExportLines`' rationale (a `boundary:"server"`
 * `match`-helper wraps in `await (async function(){...})()`, which makes a plain
 * `function` non-async-but-`await`ing — a SyntaxError — and silently turns a
 * synchronous helper into a Promise-returning one). The handler `await`s the
 * return value, and `await` of a non-Promise is a no-op, so sync emit is correct.
 */
function emitEndpointServerHelperLines(
  fnNodes: any[],
  filePath: string,
  helperIds: Set<string>,
  assembledBody: string,
  header: string | null = "// --- §61 <endpoint> private server-side arm helpers (server-only; NOT bundled to client, §61.6) ---",
): string[] {
  if (!helperIds || helperIds.size === 0) return [];
  // Already-declared guard (mirrors emitModuleValueExportLines) — a helper that
  // is ALSO an exported value fn was already emitted by the value-export path.
  const isAlreadyDeclared = (name: string): boolean => {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `^(?:export\\s+)?(?:async\\s+)?(?:function\\*?|const|let|var)\\s+${esc}\\b`,
      "m",
    );
    return re.test(assembledBody);
  };
  const blocks: string[] = [];
  for (const fnNode of fnNodes) {
    const start = (fnNode?.span as any)?.start;
    if (typeof start !== "number") continue;
    if (!helperIds.has(`${filePath}::${start}`)) continue;
    setServerSessionContextSpan({ ...(fnNode.span as object), file: filePath });
    const name: string = fnNode.name;
    if (!name || !Array.isArray(fnNode.body)) continue;
    if (isAlreadyDeclared(name)) continue;
    const params: any[] = fnNode.params ?? [];
    const asyncPrefix: string = fnNode.isAsync ? "async " : "";
    const declaredNames = new Set<string>(
      params.map((p: any) => (typeof p === "string" ? p : p?.name)).filter(Boolean),
    );
    // Client-boundary lowering → synchronous body (see fn-doc rationale).
    const helperOpts = { boundary: "client" as const, declaredNames, insideFunctionBody: true };
    // §7.3.2 (s466) — defaults lowered with the body's own opts (one lowering
    // for every server-bundle function, see `serverParamDefaults`).
    const helperDefaults = serverParamDefaults(params, filePath, helperOpts, fnNode, null);
    const paramSigs = params.map((p: any, i: number) => paramSignature(p, i, helperDefaults[i] ?? null));
    const bodyCodes = emitFnShortcutBody(
      fnNode.body,
      helperOpts,
      fnNode.fnKind,
      fnNode.hasReturnType,
    );
    const out: string[] = [];
    out.push(`${asyncPrefix}function ${name}(${paramSigs.join(", ")}) {`);
    for (const code of bodyCodes) {
      for (const line of indentBodyLines(code, "  ")) out.push(line);
    }
    out.push(`}`);
    blocks.push(out.join("\n"));
  }
  if (blocks.length === 0) return [];
  // header === null: just the function blocks (the D-5 closure frames them itself).
  if (header === null) return blocks.join("\n\n").split("\n");
  const out: string[] = [];
  out.push("");
  out.push(header);
  for (let i = 0; i < blocks.length; i++) {
    out.push(blocks[i]);
    if (i < blocks.length - 1) out.push("");
  }
  out.push("");
  return out;
}

/**
 * g-const-only-module-no-server-emit (sPA ss1 item 2) — emit a MINIMAL,
 * value-only `.server.js` for a module that has NO server content (no server
 * fns / no `?{}` / no channels / no auth-middleware / etc.) but DOES export
 * runtime VALUE bindings (constants + pure functions) that a sibling SERVER
 * bundle imports by-name.
 *
 * BACKGROUND. `generateServerJs` short-circuits to `""` when a module has no
 * server content (no route handlers to emit). A const-only module therefore
 * emits no `.server.js`. But if a server-side consumer imports one of its
 * VALUE consts by-name (`import { MAX_ROWS } from './config.scrml'`), the
 * consumer's `.server.js` emits `import { MAX_ROWS } from './config.server.js'`
 * — pointing at a file that was never written → `Cannot find module` at
 * runtime (a GREEN compile; warned via W-SERVER-IMPORT-UNEMITTED MISSING-FILE).
 *
 * This is the SIBLING residual to the S208 fix: that fix made the route-handler
 * path emit a module's value exports ALONGSIDE its routes (the MISSING-EXPORT
 * branch); this fixes the case where there ARE no routes at all (the
 * MISSING-FILE branch). The orchestration layer (api.js) calls this ONLY for a
 * module that is actually server-imported-by-name (it has the cross-file
 * "who imports `./X.server.js`" knowledge), so client-only const modules are
 * NOT force-emitted (no dead `.server.js` churn).
 *
 * WHAT IS EMITTED. Reuses `emitModuleValueExportLines` — the SAME value-export
 * collector the route-handler path uses — so the correctness filters are
 * identical: VALUE consts + pure exported functions only; type exports,
 * markup-component consts, `?{}`-init consts, and server-OPERATION functions are
 * all SKIPPED. Returns `""` when the module has no emittable value export (the
 * caller then leaves the dangling import unresolved — the warning still fires,
 * which is correct: there is genuinely nothing to import).
 *
 * Helper inlining: a lowered value (a const `==` or a pure fn body) can emit
 * `_scrml_structural_eq(` / `_scrml_log(` / `_scrml_wire_encode(`. We run the
 * SAME post-emit helper-inline scans the route-handler path runs (shared helper
 * sources), so the emitted file `node --check`s clean and self-resolves with no
 * client-runtime import. A value export can never introduce `_scrml_sql`
 * (`?{}`-using consts/fns are filtered out) or idempotency calls (route-only),
 * so those two inliners are intentionally not run here.
 *
 * The var-counter is snapshotted + restored so mangled `_scrml_*_<N>` suffixes
 * in OTHER files don't shift (mirrors the route-handler call site).
 */
export function generateValueOnlyServerJs(fileAST: any, errors?: CGError[]): string {
  // ⛑ THIS ENTRY RUNS OUTSIDE `runCG` — api.js calls it AFTER runCG has drained the run-wide
  // refused-lowering sink (refused-lowering-errors.ts). A refusal recorded while lowering a
  // value export here (a `.prepare()` in an exported async fn: E-SQL-006, an unbuildable `_{}`
  // slice: E-FOREIGN-006/007) would otherwise sit in the sink until the next runCG reset wiped
  // it. Drain it into this call's `errors` on every exit (s456 review F3). The sink's
  // de-duplication memory is still the run's, so a construct runCG already reported is not
  // reported twice.
  try {
    // S457 2a — the module reads host globals through `_scrml_g` (inlined helpers, value lowerings).
    return withHostGlobalAlias(_generateValueOnlyServerJs(fileAST, errors)) as string;
  } finally {
    // With no `errors` channel the refusals stay in the sink for the next drain.
    if (errors) for (const e of drainRefusedLowerings()) errors.push(e);
  }
}

function _generateValueOnlyServerJs(fileAST: any, errors?: CGError[]): string {
  const filePath: string = fileAST.filePath;

  // Build the minimal file header (mirrors generateServerJs's first lines so
  // the `injectAfterHeader` `\n\n` boundary exists for hoisting helpers).
  const lines: string[] = [];
  lines.push("// Generated server value exports (compiler IR — not for direct consumption).");
  lines.push("// g-const-only-module-no-server-emit: this module has no server content but");
  lines.push("// exports runtime VALUE bindings a sibling server bundle imports by-name.");
  lines.push("");

  // Collect the value-export lines (consts + pure fns) via the shared collector.
  // The var-counter is snapshotted/restored so no other file's mangling shifts.
  const _veSnapshot = getVarCounter();
  // `errors` is threaded so the value-export pass's diagnostics reach the live stream —
  // its own, and (via the drain in `generateValueOnlyServerJs`) the run-wide refused-lowering
  // sink's, e.g. E-SQL-006 for a `.prepare()` in an exported async fn (g-esql006, s456 F3).
  const _veValues: ExportedModuleValue[] = [];
  const veLines = emitModuleValueExportLines(fileAST, filePath, lines.join("\n"), errors, undefined, _veValues);
  setVarCounter(_veSnapshot);
  if (veLines.length === 0 && _veValues.length === 0) return ""; // nothing server-importable → emit nothing.
  const _veInsertAt = lines.length;
  for (const l of veLines) lines.push(l);
  // s464 fix rounds 1-2 (F1, D-5 closure) — the module bindings the exported
  // values / fns close over (`const RATE = 7; export fn mul(n) { return n * RATE }`),
  // transitively. `before` lands AHEAD of the value exports (they run at module
  // load — the TDZ fix); `after` holds only bindings that read an exported value.
  {
    const _mcSnapshot = getVarCounter();
    const _mc = planModuleBindingClosure(fileAST, filePath, lines.join("\n"), errors, _veValues);
    setVarCounter(_mcSnapshot);
    lines.splice(_veInsertAt, 0, ..._mc.before);
    for (const l of _mc.after) lines.push(l);
  }

  let emitted = lines.join("\n");

  // S466 r8 (g-lib-export-const-lambda-missing-import-s465) — the module's imports the
  // emitted values reference. A value export can call an import (`export const check =
  // (p, h) => verifyPassword(p, h)`); the module used to be written with NO import lines
  // (ReferenceError at the first call). Usage-pruned exactly like the route path's local
  // imports: a specifier is kept only when its local name is referenced.
  {
    const _used = codeTokens(emitted);
    const _importLines: string[] = [];
    const _imports: any[] = fileAST?.ast?.imports ?? fileAST?.imports ?? [];
    for (const stmt of _imports) {
      if (!((stmt.kind === "import-decl" || stmt.kind === "use-decl") && stmt.source && stmt.names?.length > 0)) continue;
      if (stmt.isDefault) continue;
      const specs: Array<{ imported: string; local: string }> = (Array.isArray(stmt.specifiers) && stmt.specifiers.length > 0)
        ? stmt.specifiers.map((s: any) => ({ imported: String(s.imported ?? s.local), local: String(s.local ?? s.imported) }))
        : stmt.names.map((n: string) => ({ imported: n, local: n }));
      const kept = specs.filter((s) => _used.has(s.local));
      if (kept.length === 0) continue;
      let jsSource: string = stmt.source;
      if (jsSource.endsWith(".scrml")) jsSource = distRelativeServerSpecifier(jsSource, filePath, (fileAST as any)?._outputBaseDir);
      const names = kept.map((s) => (s.imported === s.local ? s.imported : `${s.imported} as ${s.local}`)).join(", ");
      _importLines.push(`import { ${names} } from ${JSON.stringify(jsSource)};`);
    }
    if (_importLines.length > 0) emitted = injectAfterHeader(emitted, "\n" + _importLines.join("\n"));
  }

  // Helper inlining — the SAME scans the route-handler path runs, for the
  // helpers a value export can actually introduce (structural-eq / wire / log).
  if (emitted.includes("_scrml_structural_eq(")) {
    emitted = injectAfterHeader(emitted, SERVER_STRUCTURAL_EQ_HELPER);
  }
  // g-value-native-map-set-server-runtime — a value-export const that is a map/set
  // literal (`export const M = ["a": 1]`) lowers to `_scrml_map_from_entries(`.
  // Same reachability-gated inline the route-handler path runs (shared slice).
  if (/_scrml_map_[a-z]/.test(emitted)) {
    emitted = injectAfterHeader(emitted, SERVER_VALUE_NATIVE_MAP_HELPER);
  }
  if (emitted.includes("_scrml_wire_encode(")) {
    emitted = injectAfterHeader(emitted, SERVER_WIRE_ENCODER_HELPER);
  }
  if (emitted.includes("_scrml_log(")) {
    emitted = injectAfterHeader(emitted, SERVER_LOG_HELPER);
  }
  // §20.7 — print()/println() clean-stdout helper (a server-placed value-export
  // fn that calls print writes the server process's stdout).
  if (emitted.includes("_scrml_print(")) {
    emitted = injectAfterHeader(emitted, SERVER_PRINT_HELPER);
  }
  // §23.2.4a — a server-importable fn's `_={ }=` slice is built in its sealed
  // scope by `_scrml_foreign_seal` (foreign-seal.ts).
  if (emitted.includes(`${FOREIGN_SEAL_FN}(`)) {
    emitted = injectAfterHeader(emitted, SERVER_FOREIGN_SEAL_HELPER);
  }
  // S458 2a-fix F3 — the hoisted §53 judges this module calls (before the url scan below).
  emitted = appendJudgeDefinitions(emitted);
  // §53.6.1 (S457 "6a") — a `string(url)` boundary check in a value-export fn.
  if (needsUrlShapeHelper(emitted)) {
    emitted = injectAfterHeader(emitted, SERVER_URL_SHAPE_HELPER);
  }

  return emitted;
}

// ---------------------------------------------------------------------------
// §61 — `<endpoint>` typed-inbound route-handler emission (W4,
// endpoint-primitive-2026-06-25).
//
// An `<endpoint>` emits a SERVER route-handler ONLY (§61.6 — no paired client
// fetch-stub; the foreign client has its own SDK). The compiler owns the request
// decode (§61.3 — `parseVariant` §41.13 over the body against `accepts=`), the
// exhaustive dispatch (§61.4), and the JSON response envelope (§61.5). It is
// CSRF-exempt by construction (§61.7 — a JSON+bearer endpoint carries no ambient
// cookie credential), so — unlike a §12.3 data-layer handler — it emits NO CSRF
// block and is NOT routed through the §12 CSRF gate.
// ---------------------------------------------------------------------------

/**
 * Deep-collect every `<endpoint>` (`endpoint-decl`) node. An `<endpoint>` nests
 * inside the `<program>` / `<page>` markup subtree (never a top-level node), so
 * mirror `checkEndpointDeclarations`'s deep recursion (body / children /
 * bodyChildren / branches). A shallow top-level scan misses every wrapped one.
 */
function collectEndpointDecls(nodes: any[]): any[] {
  const out: any[] = [];
  const seen = new WeakSet<object>();
  const walk = (node: any): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const c of node) walk(c); return; }
    if (seen.has(node)) return;
    seen.add(node);
    if (node.kind === "endpoint-decl") out.push(node);
    if (Array.isArray(node.body)) walk(node.body);
    if (Array.isArray(node.children)) walk(node.children);
    if (Array.isArray(node.bodyChildren)) walk(node.bodyChildren);
    if (Array.isArray(node.branches)) walk(node.branches);
  };
  walk(nodes);
  return out;
}

/** One mounted `<endpoint>`'s CORS fact: its route and its own `cors=` origin (or null). */
export interface EndpointCorsRow { path: string; method: string; cors: string | null }

/**
 * §39.2.1 / §61.7 — the endpoint CORS facts of the WHOLE application.
 *
 * The program-level `cors=` stops at every `<endpoint>` route, and the `<endpoint>`
 * may sit in a different file from the `<program>` that declares `cors=`. Both
 * hosts (`scrml build`'s `_server.js`, `scrml dev`) mount ONE request onion for the
 * app, taken from the module that declares it, and register every module's
 * routes side by side — so the onion's preflight stage and its response stamping
 * must know every endpoint the app mounts, and a preflight at a path served from
 * two files must be answered from both files' endpoints. A per-module table (the
 * file's own endpoints) let `<program cors="*">` in one file answer a preflight to
 * an endpoint in another (#1981 review HIGH-1).
 *
 * codegen/index.ts computes this once per compilation over every web-app file and
 * stashes it on each file AST under `APP_ENDPOINT_CORS_KEY` (the same carrier as
 * `COMPILATION_TENANT_KEY`: the emitters have no `files` handle). A file without
 * it (a §64 tool program, a direct emitter call in a unit test) uses its own
 * endpoints.
 */
export const APP_ENDPOINT_CORS_KEY = "_scrmlAppEndpointCors";
export interface AppEndpointCors {
  rows: EndpointCorsRow[];
  /** The app's `<program cors-max-age=>` raw value (the §39.2.1 Max-Age), or null. */
  corsMaxAge: string | null;
}

/**
 * The endpoints a module MOUNTS — the same skip rules as the endpoint handler
 * loop (a resolved `accepts=` enum, a path and a method) — each with its own
 * `cors=` origin or null.
 */
export function servedEndpointCorsRows(fileAST: any): EndpointCorsRow[] {
  const rows: EndpointCorsRow[] = [];
  for (const d of collectEndpointDecls(getNodes(fileAST))) {
    const en = (d as { acceptsEnum?: { kind?: string } }).acceptsEnum;
    if (!en || en.kind !== "enum") continue;
    if (typeof d.path !== "string" || !d.path || typeof d.method !== "string" || !d.method) continue;
    rows.push({ path: d.path, method: d.method, cors: typeof d.cors === "string" ? d.cors : null });
  }
  return rows;
}

/**
 * Merge the endpoint CORS rows of every web-app file in a compilation (file order,
 * then declaration order). One row per path and method: two endpoints at one path
 * and method (§61.7 makes that E-ENDPOINT-ROUTE-DUPLICATE; impl#1 does not report
 * it) whose `cors=` values differ keep NO origin — the host serves one of the two
 * handlers, and a preflight must never grant an origin the served one did not
 * declare (fail closed: 405). Returns null when the app mounts no endpoint, so a
 * program without `<endpoint>` emits exactly what it did before.
 */
export function appEndpointCors(files: any[], entryFilePaths: readonly string[] | null = null): AppEndpointCors | null {
  const byKey = new Map<string, EndpointCorsRow>();
  for (const f of files) {
    if (!f || typeof f !== "object") continue;
    for (const r of servedEndpointCorsRows(f)) {
      const key = r.method + " " + r.path;
      const prev = byKey.get(key);
      if (prev === undefined) byKey.set(key, { ...r });
      else if (prev.cors !== r.cors) prev.cors = null;
    }
  }
  if (byKey.size === 0) return null;
  return { rows: Array.from(byKey.values()), corsMaxAge: entryCorsMaxAge(files, entryFilePaths) };
}

/**
 * §39.2.1 / §40.8 — the endpoint preflight's `Access-Control-Max-Age` source: the
 * ENTRY `<program>`'s `cors-max-age=` (the app-scope attribute lives on the
 * application's one top-level `<program>`, §40.8; PA decision S480 on the #1981
 * review r1 LOW — it was the first file in compilation order that declared one).
 * `entryFilePaths` are the application's entry files (endpoint-program-rules.ts
 * `endpointEntryFiles`, route inference's build-root rule); null (a direct emitter
 * call) reads every file. With one entry its value answers (a well-formed app: its
 * endpoints all sit in that entry, §61.2). With several (two top-level `<program>`s
 * in different files — an application the build cannot identify) the entries that
 * declare endpoints are read: a single value they agree on answers, and different
 * values answer nothing, so the §39.2.1 default applies — the rule route inference
 * uses for `loginRedirect=` (never a pick by file order). An entry that declares no
 * `cors-max-age=` (or one §39.2.1 does not read) counts as declaring the DEFAULT, so
 * `600` in one entry and nothing in another disagree and the default answers (PA
 * decision S480, #1998 review r1): the silent entry's own preflight would have used the
 * default, and the value chosen must not depend on which entry happened to speak.
 */
function entryCorsMaxAge(files: any[], entryFilePaths: readonly string[] | null): string | null {
  const wanted = entryFilePaths === null ? null : new Set(entryFilePaths);
  let sources = files.filter((f) => {
    if (!f || typeof f !== "object") return false;
    const fp = (f as any).filePath ?? (f as any).ast?.filePath;
    return wanted === null || wanted.has(fp);
  });
  // Several entries: the ones whose `<program>` declares the endpoints answer (an
  // entry with no endpoint has no say over their preflight), when there are any.
  if (sources.length > 1) {
    const mounting = sources.filter((f) => servedEndpointCorsRows(f).length > 0);
    if (mounting.length > 0) sources = mounting;
  }
  // null stands for "the default" (no `cors-max-age=`, or a value §39.2.1 does not read).
  const values = new Set<string | null>();
  for (const f of sources) {
    const mc = (f as any).middlewareConfig ?? (f as any).ast?.middlewareConfig ?? null;
    const raw = mc ? ((mc as { corsMaxAge?: string | null }).corsMaxAge ?? null) : null;
    // compared as seconds, so `600` and `0600` agree
    const sec = parseCorsMaxAge(raw);
    values.add(sec !== null ? String(sec) : null);
  }
  return values.size === 1 ? Array.from(values)[0] : null;
}

/**
 * The export name of the OPTIONS route for an endpoint path. Derived from the
 * PATH (not a per-module counter), so two modules serving one path export the
 * same name for the same route, and two different paths never share a name — a
 * host that de-duplicates imports by name (build.js F-BUILD-002) keeps one per
 * path. Letters and digits stay; every other character becomes `_` + its two
 * hex digits (`/op` → `_2fop`; a character past U+00FF becomes `_u` + six hex
 * digits), so the name is injective over every path string.
 */
function endpointPreflightRouteName(path: string): string {
  return `_scrml_route_endpoint_preflight_${endpointPathIdent(path)}`;
}

/** The injective identifier spelling of an endpoint path (see endpointPreflightRouteName). */
function endpointPathIdent(path: string): string {
  let s = "";
  for (const ch of path) {
    if (/[A-Za-z0-9]/.test(ch)) s += ch;
    else {
      const cp = ch.codePointAt(0)!;
      s += cp < 0x100 ? "_" + cp.toString(16).padStart(2, "0") : "_u" + cp.toString(16).padStart(6, "0");
    }
  }
  return s;
}

/**
 * The export name of an `<endpoint>`'s route record, from its METHOD and PATH
 * (`POST /op` → `_scrml_route_endpoint_POST__2fop`). It was the endpoint's AST node
 * id, which is counted per FILE: two files' endpoints exported one name, and a host
 * that de-duplicates imports by name (build.js F-BUILD-002) mounted the first and
 * dropped the other (g-impl1-endpoint-route-name-collides-across-files-s480). §61.7
 * makes a path and method one handler app-wide (E-ENDPOINT-ROUTE-DUPLICATE,
 * endpoint-program-rules.ts), so this name is unique across the app's modules. The
 * method is uppercase and `preflight` is not, so it never equals a preflight name.
 *
 * Both names are in the compiler's `_scrml_` namespace, which no author name can
 * enter (§47.1.1: "A user-authored scrml program SHALL NOT **declare** a binding
 * whose name begins with `_scrml_`", E-NAME-COLLIDES-RESERVED-PREFIX). They were
 * `__ri_route_endpoint_…`, the namespace of the server-function routes
 * (`__ri_route_<fnName>_<n>`, route-inference.ts `generateRouteName`), so a server
 * function named `endpoint_POST__2fx` as the 21st route exported the name of
 * endpoint `POST /x!` and the first importer won (#1998 review r1 F2). A channel's
 * upgrade route is `_scrml_route_ws_<name>` (emit-channel.ts) — another prefix.
 */
function endpointRouteName(method: string, path: string): string {
  // (the method is spelled through the same encoder, so even an unrecognized one —
  // already E-ENDPOINT-METHOD-INVALID — yields an identifier)
  return `_scrml_route_endpoint_${endpointPathIdent(method)}_${endpointPathIdent(path)}`;
}

/**
 * §61.7 per-endpoint `cors=` + §39.2.1 scoping — the emitted endpoint CORS
 * table and its helpers, over the APP's endpoints (`appEndpointCors`):
 *   - `_scrml_endpoint_cors_table`: path → (method → the endpoint's `cors=`
 *     origin, or null);
 *   - `_scrml_endpoint_cors_headers(origin, method)`: the Access-Control-* set;
 *   - `_scrml_endpoint_preflight(req)`: the answer to an OPTIONS at an endpoint
 *     path (204 + the endpoint's headers when the endpoint the
 *     `Access-Control-Request-Method` names has `cors=`, else 405 + `Allow` —
 *     every method served at the path — with no Access-Control-* header), or
 *     null at any other path;
 *   - `_scrml_is_endpoint_route(req)`: an endpoint is mounted at the request's
 *     path AND method (a page at the same path keeps the program's headers).
 * Emitted by every module that mounts an endpoint, and by the module whose
 * program-level CORS stage must leave endpoint routes alone.
 */
function endpointCorsHelperLines(rows: EndpointCorsRow[], corsMaxAgeRaw: string | null): string[] {
  const lines: string[] = [];
  const _corsMaxAgeSec = parseCorsMaxAge(corsMaxAgeRaw);
  const _corsMaxAgeValue = _corsMaxAgeSec !== null ? String(_corsMaxAgeSec) : "86400";
  const _byPath = new Map<string, Map<string, string | null>>();
  for (const _se of rows) {
    if (!_byPath.has(_se.path)) _byPath.set(_se.path, new Map());
    _byPath.get(_se.path)!.set(_se.method, _se.cors);
  }
  const _tableRows = Array.from(_byPath.entries()).map(([_p, _ms]) => {
    const _inner = Array.from(_ms.entries())
      .map(([_m, _o]) => `[${JSON.stringify(_m)}, ${_o === null ? "null" : JSON.stringify(_o)}]`)
      .join(", ");
    return `  [${JSON.stringify(_p)}, new _scrml_g.Map([${_inner}])],`;
  });
  lines.push(`// --- §61.7/§39.2.1: <endpoint> CORS — path → (method → the endpoint's cors= origin, or null) ---`);
  lines.push(`// Every endpoint the app mounts. Program cors= does not cover these routes;`);
  lines.push(`// each endpoint opts in with its own cors=.`);
  lines.push(`const _scrml_endpoint_cors_table = new _scrml_g.Map([`);
  for (const _r of _tableRows) lines.push(_r);
  lines.push(`]);`);
  lines.push(`function _scrml_endpoint_cors_headers(_scrml_origin, _scrml_method) {`);
  lines.push(`  return {`);
  lines.push(`    "Access-Control-Allow-Origin": _scrml_origin,`);
  lines.push(`    "Access-Control-Allow-Methods": _scrml_method,`);
  lines.push(`    "Access-Control-Allow-Headers": "Content-Type, Authorization",`);
  lines.push(`    "Access-Control-Max-Age": "${_corsMaxAgeValue}",`);
  lines.push(`  };`);
  lines.push(`}`);
  lines.push(`// The answer to a preflight at an <endpoint> path, or null for any other path.`);
  lines.push(`function _scrml_endpoint_preflight(_scrml_req) {`);
  lines.push(`  const _scrml_url = new _scrml_g.URL(_scrml_req.url, "http://localhost");`);
  lines.push(`  const _scrml_methods = _scrml_endpoint_cors_table.get(_scrml_url.pathname);`);
  lines.push(`  if (_scrml_methods == null) return null;`);
  lines.push(`  const _scrml_want = _scrml_req.headers.get("Access-Control-Request-Method");`);
  lines.push(`  const _scrml_origin = typeof _scrml_want === "string" ? _scrml_methods.get(_scrml_want) : null;`);
  lines.push(`  if (typeof _scrml_origin === "string") {`);
  lines.push(`    return new _scrml_g.Response(null, { status: 204, headers: _scrml_endpoint_cors_headers(_scrml_origin, _scrml_want) });`);
  lines.push(`  }`);
  lines.push(`  // §61.7 — no endpoint here takes cross-origin browser callers for that method: 405.`);
  lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: "Method Not Allowed" }), {`);
  lines.push(`    status: 405,`);
  lines.push(`    headers: { "Content-Type": "application/json", "Allow": _scrml_g.Array.from(_scrml_methods.keys()).join(", ") },`);
  lines.push(`  });`);
  lines.push(`}`);
  lines.push(`// True when an <endpoint> is mounted at the request's path and method.`);
  lines.push(`function _scrml_is_endpoint_route(_scrml_req) {`);
  lines.push(`  const _scrml_methods = _scrml_endpoint_cors_table.get(new _scrml_g.URL(_scrml_req.url, "http://localhost").pathname);`);
  lines.push(`  return _scrml_methods != null && _scrml_methods.has(_scrml_req.method);`);
  lines.push(`}`);
  lines.push("");
  return lines;
}

/**
 * MOD `exportRegistry` shape (per-module by-name export metadata) as threaded
 * into the server emitters. Named once so both entry points
 * (`generateServerJs`, `generateHeadlessServerJs`) share the exact type without
 * respelling the component-flag field (P3-FOLLOW routing-read budget: this file
 * is allowed a single TYPE-ANNOTATION mention; codegen routes on `category`/
 * `isAsync`, never on the component flag).
 */
type ServerExportRegistry = Map<
  string,
  Map<string, { kind: string; category: string; isComponent: boolean; isAsync?: boolean }>
>;

/** A single parsed arm payload binding (§18.0.1 / §51.0.B.1). */
interface EndpointArmBinding {
  discard: boolean;        // `_` — bind nothing
  field: string | null;    // named form `field: local` — the wire field name
  local: string | null;    // the per-arm local identifier
}

/**
 * Parse an arm's `payloadBindingsRaw` (the comma-joined text inside `(...)`) into
 * positional / named / discard bindings. Reuses the §18.0.1 / §51.0.B.1 binding
 * surface shapes: `prompt` (positional), `level: l` (named), `_` (discard).
 */
function parseArmBindings(raw: string | undefined | null): EndpointArmBinding[] {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  const out: EndpointArmBinding[] = [];
  for (const part of raw.split(",")) {
    const t = part.trim();
    if (t === "") continue;
    if (t === "_") { out.push({ discard: true, field: null, local: null }); continue; }
    const colon = t.indexOf(":");
    if (colon >= 0) {
      const field = t.slice(0, colon).trim();
      const local = t.slice(colon + 1).trim();
      out.push({ discard: false, field: field || null, local: local || null });
    } else {
      out.push({ discard: false, field: null, local: t });
    }
  }
  return out;
}


/**
 * Generate server-side route handler code for all server-boundary functions
 * in a file.
 *
 * §13.2 server Promise trap (S462 Q20) — the trap is active ONLY for the
 * duration of this call: the impl installs the file's import map
 * (`setServerPromiseTrap`) and this wrapper restores the previous state on every
 * exit, so no later emitter (client, library, tool) ever sees it.
 */
export function generateServerJs(...args: Parameters<typeof generateServerJsImpl>): string {
  const prevTrap = setServerPromiseTrap(null);
  // S469 r3 — restore the per-file variant registries runCG installed (on any exit), never clear
  // them: the emitters after this one in the same file (library mode) key by them too.
  const _variantSnap = snapshotVariantFieldsForFile();
  const _rewriterSnap = snapshotRewriterVariantFields();
  // §20.1 (S473) — the literal origins of this file's server navigates (server-navigate.ts).
  const _navOriginsPrev = beginNavigateOriginCollection();
  try {
    return generateServerJsImpl(...args);
  } finally {
    endNavigateOriginCollection(_navOriginsPrev);
    setServerPromiseTrap(prevTrap);
    restoreVariantFieldsForFile(_variantSnap);
    restoreRewriterVariantFields(_rewriterSnap);
  }
}

function generateServerJsImpl(
  ctxOrFileAST: CompileContext | any,
  routeMapLegacy?: any,
  errorsLegacy?: CGError[],
  authMiddlewareLegacy?: any | null,
  middlewareConfigLegacy?: any | null,
  batchPlan?: any,
  batchPlannerErrors?: Array<{ code: string; message: string; span?: any }>,
  modeLegacy?: "browser" | "library",
  protectAnalysisLegacy?: unknown,
  // Issue #26 (P0 auth-bypass) — MOD exportRegistry (per-module `isAsync`
  // flags). Threaded positionally because the production caller
  // (codegen/index.ts) invokes this on the LEGACY signature, BEFORE it builds
  // the per-file CompileContext. Consulted (with the ctx path) to auto-await
  // Promise-returning stdlib import calls in server-fn bodies. NULL → no stdlib
  // await (test harnesses / files with no stdlib imports).
  exportRegistryLegacy?: ServerExportRegistry | null,
  // Unit 1 (server-program-shape Fork 2A) — PROGRAM SHAPE axis. The §61
  // `<endpoint>` + §37 SSE route-handler emit + the WinterCG `fetch`-handler
  // assembly are PROGRAM-SHAPE-AGNOSTIC: they are a server route handler + its
  // transport framing, independent of whether the program also ships a UI. This
  // parameter selects which shape hosts them:
  //   - "web-app"  (DEFAULT) — today's behavior EXACTLY: the route handlers ride
  //                 alongside the web-`<program>` scaffold (session/CSRF middleware,
  //                 per-route CSRF gates, §52 server-authority/serverLoad/mount-
  //                 hydrate routes, SSR HTML composition). BYTE-IDENTICAL to the
  //                 pre-Fork-2A emit — every scaffold gate below defaults true.
  //   - "headless" — a listener-owning program with NO UI: route handlers + the
  //                 `fetch` handler mounting them + the opt-in `cors=` middleware
  //                 ONLY. The web-app-only scaffold (CSRF, SSR, session/serverLoad/
  //                 mount-hydrate) is STRUCTURALLY omitted (see `_webAppShape` gates).
  // Threaded positionally (mirrors modeLegacy) so every existing call site keeps
  // the default. Prefer the `generateHeadlessServerJs` entry for the headless path.
  programShapeLegacy?: "web-app" | "headless",
): string {
  // Support both new (ctx) and legacy (fileAST, routeMap, errors, authMW, mwConfig) signatures
  let fileAST: any;
  let routeMap: any;
  let errors: CGError[];
  let authMiddlewareEntry: any | null;
  let middlewareConfig: any | null;
  const ctxForCache: CompileContext | null =
    (ctxOrFileAST && "fileAST" in ctxOrFileAST && "registry" in ctxOrFileAST)
      ? ctxOrFileAST as CompileContext : null;
  if (ctxForCache) {
    fileAST = ctxForCache.fileAST;
    routeMap = ctxForCache.routeMap;
    errors = ctxForCache.errors;
    authMiddlewareEntry = ctxForCache.authMiddleware;
    middlewareConfig = ctxForCache.middlewareConfig;
  } else {
    fileAST = ctxOrFileAST;
    routeMap = routeMapLegacy;
    errors = errorsLegacy ?? [];
    authMiddlewareEntry = authMiddlewareLegacy ?? null;
    middlewareConfig = middlewareConfigLegacy ?? null;
  }
  const filePath: string = fileAST.filePath;
  const fnNodes: any[] = ctxForCache?.analysis?.fnNodes ?? collectFunctions(fileAST);

  // g-value-native-map-set-server-runtime (Part A — server-side map/set method
  // lowering). The client path (emit-functions.ts) threads a per-function set of
  // NON-REACTIVE LOCAL map/set names into the emit-expr context so a `.insert` /
  // `.add` / `.getOr` / bracket-read on a local `[K:V]` / `set[K]` lowers to the
  // `_scrml_map_*` runtime surface. The server-fn body path historically did NOT
  // thread these, so `.insert` survived as a verbatim method call `m.insert(...)`
  // — and the runtime map is a tagged PLAIN object with NO methods, so once the
  // runtime is inlined (Part B) that call would throw `m.insert is not a function`
  // at request time. Compute the file-wide fn-return map kinds ONCE, then key a
  // per-fnNode memo (mirrors emit-functions.ts) so each server-fn body opts object
  // can spread in its own local map/set names. A fn with no local map/set yields
  // three empty sets → nothing is spread → that bundle is byte-unchanged.
  const _fnReturnMapKinds = buildFnReturnMapKinds(fileAST);
  const _localMapSetOptsMemo = new Map<any, {
    localMapVarNames?: Set<string>;
    localSetVarNames?: Set<string>;
    localOrderedMapVarNames?: Set<string>;
  }>();
  const localMapSetOptsFor = (fnNode: any): {
    localMapVarNames?: Set<string>;
    localSetVarNames?: Set<string>;
    localOrderedMapVarNames?: Set<string>;
  } => {
    if (_localMapSetOptsMemo.has(fnNode)) return _localMapSetOptsMemo.get(fnNode)!;
    const { localMapVarNames: _m, localSetVarNames: _s, localOrderedMapVarNames: _o } =
      collectLocalMapSetNames(fnNode, _fnReturnMapKinds);
    // Omit empty sets so the emitted opts object (and thus a non-map server fn's
    // output) is byte-identical to the pre-fix emission (spread of `{}`).
    const opts: {
      localMapVarNames?: Set<string>;
      localSetVarNames?: Set<string>;
      localOrderedMapVarNames?: Set<string>;
    } = {};
    if (_m.size > 0) opts.localMapVarNames = _m;
    if (_s.size > 0) opts.localSetVarNames = _s;
    if (_o.size > 0) opts.localOrderedMapVarNames = _o;
    _localMapSetOptsMemo.set(fnNode, opts);
    return opts;
  };

  // Issue #26 (P0 auth-bypass) — per-file stdlib async classifier inputs,
  // computed ONCE for the file and threaded into every server-fn body opts
  // object below. scrml has no `async`/`await` source surface, so a
  // Promise-returning stdlib import call (`verifyPassword` / `hashPassword` /
  // crypto / redis / http …) inside a server fn must be auto-awaited by the
  // compiler — the same treatment `?{}` SQL gets. Without the await, a
  // `const ok = verifyPassword(...)` predicate accepts every password (auth
  // bypass) and a `${hashPassword(...)}` INSERT stores a stringified Promise.
  // `emit-expr.ts:emitCall` consumes these via `_makeExprCtx` and wraps the
  // call in `await` in every awaitable server-mode position. (`buildCalleeImportMap`
  // folds the TABResult's `.ast.imports` hoist internally — Cleanup 8.)
  // S465 — the server map carries the cross-module async facts, so an async fn
  // imported from another `.scrml` module is awaited at every server call site
  // exactly like a same-file peer (see buildServerCalleeImportMap).
  const _asyncCalleeMap = buildServerCalleeImportMap(fileAST);
  const _asyncExportRegistry = ctxForCache?.exportRegistry ?? exportRegistryLegacy ?? null;
  // §13.2 server Promise trap (S462 Q20) — every boolean-test position whose
  // operand is a direct `scrml:` stdlib call is wrapped in `_scrml_assert_settled`
  // (emit-expr `trapBooleanOperand`); the helper is injected below on use. Keyed on
  // the import map alone (plus the registry for user re-exports of stdlib names),
  // never on the await classifier it backstops.
  setServerPromiseTrap({ calleeMap: _asyncCalleeMap, exportRegistry: _asyncExportRegistry });
  // Issue #26 Finding-2 (S239 adversarial review) — FAIL-CLOSED sink for
  // async-stdlib calls emit-expr lowers in a NON-awaitable position (a sync
  // `.some`/`.find`/`.filter`/`.map` callback body, a nested lambda, or a
  // parameter default). `await` is illegal there, so the call cannot be
  // auto-awaited; a bare emission leaks a truthy Promise (an accept-all auth
  // bypass — see the drain below). emit-expr records each such site into this
  // array (via the classifier it carries); we drain it after all bodies are
  // emitted and raise E-ASYNC-STDLIB-IN-SYNC-CALLBACK (mirrors the peer-server-fn
  // `_syncPeerCalls` → E-SERVER-FN-IN-SYNC-CALLBACK fail-closed path).
  const _syncStdlibAsyncCalls: Array<{ name: string; span: unknown }> = [];
  // E-SQL-006 (§44.3) — a `.prepare()` on a `?{}` result is refused by emit-logic
  // `case "sql"` into the run-wide refused-lowering sink (refused-lowering-errors.ts,
  // drained by runCG, one diagnostic per construct), so no emit site below threads a
  // channel for it (s456 — a channel threaded through opts was lost one block deep).

  // §8.1.1 (S451) — "A `?{}` context resolves its database by walking up the ancestor
  // tree from the `?{}` block's position to the closest database scope … The NEAREST
  // one wins." `_dbRes` is that resolution for this file's tree (db-ownership.ts
  // `resolveDbScopes`); codegen/index.ts tagged every node under a scope with its
  // handle (`_dbVar`). A server function's handle is the handle of the `?{}` sites it
  // contains, threaded explicitly as `opts.dbVar` so no lowering path can fall back to
  // the file default; the §8.9.2 implicit envelope opens on that same handle.
  const _dbRes: DbScopeResolution = dbScopeResolutionFor(fileAST);
  // S451 review — a lowering with no threaded handle defaults to `_scrml_sql` only in a
  // single-database file; with two or more it gets UNRESOLVED (a compile error).
  setFileSqlFallback(_dbRes.handles.length);
  const _dbScopesForFile = collectDbScopes(fileAST);
  const _DB_SITE_KINDS = new Set(["sql", "sql-ref", "transaction-block"]);
  /** The handle idents of the `?{}` / `<transaction>` sites inside `node`. */
  const _dbIdentsWithin = (node: unknown): Set<string | null> => {
    const out = new Set<string | null>();
    const seen = new WeakSet<object>();
    const visit = (v: unknown): void => {
      if (v === null || typeof v !== "object" || seen.has(v as object)) return;
      seen.add(v as object);
      if (Array.isArray(v)) { for (const x of v) visit(x); return; }
      const n = v as any;
      if (typeof n.kind === "string" && _DB_SITE_KINDS.has(n.kind)) {
        const h = _dbRes.scopeOf.get(n);
        // A node the resolution walk never reached (rebuilt after it ran) keeps the
        // tag codegen/index.ts put on the original.
        out.add(h ? h.ident : h === null ? null : (typeof n._dbVar === "string" ? n._dbVar : null));
      }
      for (const key of Object.keys(n)) {
        if (key === "span" || key.startsWith("_")) continue;
        visit(n[key]);
      }
    };
    visit(node);
    return out;
  };
  /** The handle ident a node's POSITION resolves to (its nearest scope), or null. */
  const _dbIdentAt = (node: any): string | null => {
    if (!node || typeof node !== "object") return null;
    const h = _dbRes.scopeOf.get(node);
    if (h) return h.ident;
    if (h === null) return null;
    return typeof node._dbVar === "string" ? node._dbVar : null;
  };
  const _fnDbVarMemo = new Map<any, string | undefined>();
  const _fnDbVarErrored = new Set<any>();
  /**
   * The handle a server function's `?{}` sites run on (undefined = none resolved —
   * the lowering then uses the node tags / file default, and E-SQL-004 covers a site
   * with no scope). A function whose sites resolve to TWO different databases cannot
   * be one handler on one handle: refused (E-SQL-011), never silently split or merged.
   */
  const _fnDbVar = (fnNode: any): string | undefined => {
    if (_fnDbVarMemo.has(fnNode)) return _fnDbVarMemo.get(fnNode);
    const idents = [..._dbIdentsWithin(fnNode)].filter((x): x is string => x !== null);
    const distinct = [...new Set(idents)];
    let v: string | undefined;
    if (distinct.length > 1) {
      v = undefined;
      if (!_fnDbVarErrored.has(fnNode)) {
        _fnDbVarErrored.add(fnNode);
        const names = distinct.map((id) => `\`${_dbScopesForFile.get(id)?.connectionString ?? id}\``).join(" and ");
        const sp = fnNode?.span ?? {};
        errors.push(new CGError(
          "E-SQL-011",
          `E-SQL-011: function \`${fnNode?.name ?? "anon"}\` contains \`?{}\` blocks that run on different ` +
          `databases (${names}). Each \`?{}\` runs on its nearest enclosing \`<program db=>\` / \`<db src=>\` ` +
          "(§8.1.1), and one server function runs its queries — and its transaction — on one database. " +
          "Split the function so each part sits inside the one database scope it queries.",
          { file: filePath, start: sp.start ?? 0, end: sp.end ?? 0, line: sp.line ?? 1, col: sp.col ?? 1 },
          "error",
        ));
      }
    } else if (distinct.length === 1) {
      v = distinct[0];
    } else {
      // No `?{}` inside: the function's own position decides (an envelope / helper
      // query it carries runs on the database it sits in).
      v = _dbIdentAt(fnNode) ?? undefined;
    }
    _fnDbVarMemo.set(fnNode, v);
    return v;
  };
  /** `{ dbVar }` to spread into a server-function's emit opts (nothing when unresolved). */
  const _fnDbOpts = (fnNode: any): { dbVar?: string } => {
    const v = _fnDbVar(fnNode);
    return v ? { dbVar: v } : {};
  };
  // §8.1.1 / §44.7 — a `?{}` with NO database scope above it, in a file that declares
  // MORE THAN ONE database, used to run silently on the file's first one — which of
  // them it meant is exactly what the file cannot say. It is E-SQL-004. The §44.7.1
  // module-with-db-context fallback ("the file's top-level `<db src=>` applies") names
  // ONE database — §44.7.1 allows "at most one top-level `<db src="...">` block" — so
  // a library-shaped file with two databases has no fallback either: E-SQL-004 too.
  // (A file with no scope at all keeps the declaration-time E-SQL-004 below.)
  // ⚑ SCOPE OF THIS FIX, STATED: with exactly ONE database in the file an unscoped
  // `?{}` (the file-top `${ … }` beside `<program db=>` shape) still runs on that one
  // database, as before. §8.1.1 makes that E-SQL-004 too, but the divergence predates
  // S451 (the pre-S451 "closest ancestor `<program>`" text said the same) and carries
  // no wrong-database hazard; refusing it is a separate acceptance change (11
  // conformance cases measured at S451) left to a ruling — see
  // docs/changes/s451-impl1-db-nearest/progress.md.
  if (_dbRes.handles.length > 1) {
    const _libShaped = isLibraryShapedFile(fileAST);
    for (const site of _dbRes.sites) {
      if (site.handle !== null || site.node.kind === "transaction-block") continue;
      const sp: any = (site.node as any).span ?? {};
      errors.push(new CGError(
        "E-SQL-004",
        "E-SQL-004: this `?{}` SQL block has no database scope above it. A `?{}` runs on its nearest " +
        "enclosing `<program db=>` or `<db src=>` (§8.1.1); this one sits outside every database scope " +
        "this file declares, so it would have no database of its own. Move it inside the `<program db=>` " +
        "or `<db src=>` whose database it queries." +
        (_libShaped
          ? " (A module-with-db-context falls back to its top-level `<db src=>` only when it has exactly " +
            "one — §44.7.1; this file declares more than one database.)"
          : ""),
        { file: filePath, start: sp.start ?? 0, end: sp.end ?? 0, line: sp.line ?? 1, col: sp.col ?? 1 },
        "error",
      ));
    }
  }
  // Install the file-scoped stdlib async classifier so emit-expr's SERVER-mode
  // auto-await reaches EVERY structured-emit boundary (if/while/for/match
  // conditions, SQL `?{}` interpolation, nested lambdas) — not just the direct
  // decl/bare-expr opts paths the ctx-threading below covers. Set unconditionally
  // (empty map when the file has no stdlib imports → classifier is inert). Only
  // read in `mode === "server"`, so it cannot affect client emission. The sink
  // rides on the classifier so its lifetime is exactly the classifier's per-file
  // scope — present in EVERY server-mode position where async-stdlib detection
  // can fire (the classifier is non-null iff the export registry exists, and
  // detection needs the registry).
  setServerAsyncClassifier(
    _asyncExportRegistry
      ? { calleeMap: _asyncCalleeMap, exportRegistry: _asyncExportRegistry, syncCallSink: _syncStdlibAsyncCalls }
      : null,
  );

  // §20.5 (i29e, S239 FIX 6) — line ranges (in the `lines` array index space) of
  // the cookie-wrapped web-app route handlers that legitimately reference
  // `_scrml_req._scrml_sess`. After all emission, any occurrence of that ref
  // OUTSIDE these ranges (an SSE / `<endpoint>` / peer / serverLoad / `<machine>`
  // body, or an unwrapped headless route) fires a fatal E-SESSION-CONTEXT — the
  // session builtin has no request/response context there. Default-deny by
  // construction: a ref is allowed ONLY inside a recorded wrapped-handler range.
  const _allowedSessionRanges: Array<{ start: number; end: number }> = [];

  // §14.8.9 — protected-column egress redaction context. Built from the PA
  // stage's ProtectAnalysis (threaded via the new ctx field or the trailing
  // positional). `_protectActive` is the master gate: when the app declares NO
  // `protect=` field, every redaction site below is a no-op and the server
  // bundle is byte-identical to the pre-floor emission (zero overhead).
  const _protectAnalysis: unknown =
    (ctxForCache as { protectAnalysis?: unknown } | null)?.protectAnalysis ?? protectAnalysisLegacy ?? null;
  const _protectCtx: ProtectContext = buildProtectContext(_protectAnalysis);
  const _protectActive: boolean = _protectCtx.protectedByTable.size > 0;
  // §14.8.9 × §19.9.5 (S443 round 6, P3) — the CPS error envelope's
  // `ServerError.message`. It was `String(err.message)` of whatever the body
  // threw, and a thrown message can carry a protected VALUE: SQLite's
  // `json_extract('{}', passwordHash)` fails with "bad JSON path: '<the hash>'",
  // a `JSON.parse(u.passwordHash)` SyntaxError quotes its input — measured, the
  // hash crossed the wire in an error. The provenance flow cannot see into an
  // exception a host API constructs, so under `protect=` the message is a fixed
  // string (fail closed) and the real error is logged SERVER-side. §19.9.5 types
  // the variant as `ServerError(message: string, fn: string)` and leaves the
  // message text to the implementation; `fn` is unchanged, and a typed scrml
  // failure (`__scrml_error`) still passes through — the flow analyses those.
  //
  // S474 ruling 2 — "A failed query's error text does not cross the wire. The client receives
  // the error variant with its message blanked; the server logs the full driver text." Without
  // `protect=` the message was the thrown error's text, so a query that failed in a CPS body
  // sent the driver's words (`UNIQUE constraint failed: users.email`) to the client. A driver
  // failure (marked by `_scrml_db_guard`) now gets an empty message and a server log line; any
  // other error keeps the text it had.
  const _cpsErrorPrologue = (fnName: string): string[] => _protectActive
    ? [`    if (!(_scrml_cps_err && typeof _scrml_cps_err === 'object' && _scrml_cps_err.__scrml_error)) _scrml_g.console.error(${JSON.stringify(`[scrml] server function \`${fnName}\` failed:`)}, _scrml_cps_err);`]
    : [`    if (_scrml_cps_err && typeof _scrml_cps_err === 'object' && _scrml_cps_err[_scrml_g.Symbol.for("scrml.db.failure")] === true) _scrml_g.console.error(${JSON.stringify(`[scrml] server function \`${fnName}\` failed:`)} + " " + _scrml_g.String(_scrml_cps_err.message || _scrml_cps_err));`];
  // …and the envelope itself is a client egress: a typed scrml failure thrown
  // with a row in its payload goes through the same snapshot + strip as a
  // return value (S443 round 6d — the sink owns serialization everywhere).
  const _cpsErrorPayloadExpr: string = _protectActive
    ? "_scrml_protect_redact(_scrml_error_payload)"
    : "_scrml_error_payload";
  // §19.8.2 / §19.8.4 (S474 ruling 3, g-impl1-bang-sqlerror-callee-failure-not-delivered-s474) —
  // "Inside a `!` function, a `?{}` query that fails at runtime SHALL produce a `SqlError`
  // variant. This variant SHALL be propagated". The body of a function whose error type is
  // SqlError (`sqlFailurePropagates`) ends in this catch: a query the driver failed becomes the
  // SqlError envelope — the value a `fail` returns — so it takes the same road out (the §8.9.2
  // ROLLBACK, the 200 envelope response the client stub returns to the caller's `!{}` arms).
  // Before, the failure threw past the route, the host answered a plain 500, and the client's
  // arms never ran. Any other error is rethrown by `_scrml_sql_propagate` unchanged.
  const _sqlPropagateCatch = (fn: unknown, fnName: string): string => sqlFailurePropagates(fn)
    ? `.catch((_scrml_e) => ${SQL_PROPAGATE_FN}(_scrml_e, ${JSON.stringify(fnName)}))`
    : "";
  // S474 r1 (review F1 of #1704) — a delivered SqlError must mean nothing was written. Every
  // `! -> SqlError` body in a file that has a database runs inside `_scrml_sql_bang_envelope`
  // (sql-attempt.ts): its own transaction, nested as a SAVEPOINT inside a caller's. The §8.9.2
  // Batch-Planner envelope counts queries LEXICALLY, so it missed a body whose second query is
  // in a helper or a callee; this one is the transitive envelope S473 ruled. Returns the
  // `await <helper>(…, () => ` prefix for the body thunk, or null (no database in the file:
  // nothing to roll back, and a declared failure there can only be a `fail`).
  // S474 ruling "envelope every `!` server body" (user-voice-scrml.md, 2026-11-01): "Every `!`
  // server body runs in the §8.9.2 envelope (gate change in impl#1 `_bangEnvelopeOpen`), not only
  // `! -> SqlError`." So the gate is `canFail`; the SqlError typing only decides whether a failed
  // query becomes the value (`sqlFailureIsValue`) or is rethrown after the rollback.
  // S474 (#1718 r1, F1; PA ruling: "every `!` body") — no exception for a body that writes its own
  // `transaction { }` / `?{BEGIN}`. An earlier skip left the body's OTHER writes bare (a branch not
  // taken, a nested function never called, a write before the BEGIN all committed on `fail`). The
  // author's transaction runs inside the envelope: `_scrml_db_guard` nests its BEGIN / COMMIT /
  // ROLLBACK as SAVEPOINT / RELEASE / ROLLBACK TO, so it still undoes its own block, and a later
  // `fail` of the `!` body undoes everything. (SPEC §8.9.2 / §19.10.5's "SHALL NOT compose" and
  // E-BATCH-001 text is the PA's to amend.)
  // S474 (#1718 r1, F3; PA ruling) — a `!` body whose TRANSITIVE query set is empty writes nothing
  // a rollback could undo, so it opens no envelope: it must not hold the database mutex (or a
  // reserved connection) across a slow await for nothing. Measured before this: a query-free
  // `! -> E` body that `sleep`s 400 ms stalled an unrelated SELECT for 411 ms.
  // CONSERVATIVE by construction: "may query" is the answer whenever the body could reach a `?{}`:
  //   - a `?{}` / `transaction { }` anywhere in it (nested functions included);
  //   - any reference (a call, an alias, a callback argument) to a function of this file that may
  //     query, or to anything imported from a `.scrml` module (its server functions may query);
  //   - a call through a member or index (`t[k]()`, `obj.f()`) on anything but a JS global or a
  //     non-scrml import — a dispatch table to a peer (#284) is not traced, so it counts;
  //   - expression TEXT (a string field) holding `?{` or such a name.
  // Only a name that is none of those (a `scrml:` / `.js` import, a builtin, a global) is free.
  const _scrmlImportNames = new Set<string>();
  for (const stmt of ((fileAST as any)?.ast?.imports ?? (fileAST as any)?.imports ?? []) as any[]) {
    if (!stmt || (stmt.kind !== "import-decl" && stmt.kind !== "use-decl") || typeof stmt.source !== "string") continue;
    if (!stmt.source.endsWith(".scrml")) continue;
    for (const sp of (stmt.specifiers ?? []) as any[]) if (sp && typeof sp.local === "string") _scrmlImportNames.add(sp.local);
    for (const n of (stmt.names ?? []) as any[]) if (typeof n === "string") _scrmlImportNames.add(n);
  }
  const _QUERY_FREE_GLOBALS = new Set(["Math", "JSON", "String", "Number", "Boolean", "Object", "Array", "Date", "console", "Symbol", "BigInt", "Intl", "RegExp", "Promise"]);
  const _localFnByName = new Map<string, any>();
  for (const f of fnNodes) if (f && typeof f.name === "string" && !_localFnByName.has(f.name)) _localFnByName.set(f.name, f);
  // S474 (#1718 r2, N1) — a call cycle is cut at the function already in progress, so a `false`
  // computed while the cut pointed at an ANCESTOR is incomplete: that ancestor's own `?{}` may not
  // have been visited yet. Memoizing it made a later `!` body reaching the cycle through that
  // member look query-free (post-order `pw` -> `qq` -> `pw` shape: `qq` cached `false`, a `!` body
  // calling `qq` got no envelope, its write survived `fail`). Tarjan-style: each walk reports the
  // shallowest in-progress depth it cut at (`low`). A `false` is final only at the root of its
  // strongly connected component (`low >= own depth`); every member of that component reaches
  // every other, so they all take the root's answer then. A `true` is always final.
  const _mayQueryMemo = new Map<any, boolean>();
  const _mayQueryDepth = new Map<any, number>();
  let _mayQueryStackLen = 0;
  const _mayQuerySccPending: any[] = [];
  const _mayQuery = (fn: any): boolean => _mayQueryWalk(fn).found;
  const _mayQueryWalk = (fn: any): { found: boolean; low: number } => {
    if (_mayQueryMemo.has(fn)) return { found: _mayQueryMemo.get(fn)!, low: Infinity };
    if (_mayQueryDepth.has(fn)) return { found: false, low: _mayQueryDepth.get(fn)! }; // cycle cut
    const myDepth = _mayQueryStackLen++;
    _mayQueryDepth.set(fn, myDepth);
    const pendingAtEntry = _mayQuerySccPending.length;
    let low = myDepth;
    const nameMayQuery = (name: string): boolean => {
      if (_scrmlImportNames.has(name)) return true;
      const g = _localFnByName.get(name);
      if (g === undefined || g === fn) return false;
      const r = _mayQueryWalk(g);
      if (r.low < low) low = r.low;
      return r.found;
    };
    let found = false;
    const seen = new WeakSet<object>();
    const visit = (v: unknown): void => {
      if (found || v === null || v === undefined) return;
      if (typeof v === "string") {
        if (v.includes("?{")) { found = true; return; }
        for (const m of v.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) if (nameMayQuery(m[0])) { found = true; return; }
        return;
      }
      if (typeof v !== "object" || seen.has(v as object)) return;
      seen.add(v as object);
      if (Array.isArray(v)) { for (const x of v) visit(x); return; }
      const n = v as any;
      if (n.kind === "sql" || n.kind === "sql-ref" || n.kind === "transaction-block") { found = true; return; }
      if (n.kind === "ident" && typeof n.name === "string" && nameMayQuery(n.name)) { found = true; return; }
      if (n.kind === "call" && n.callee && n.callee.kind !== "ident") {
        const obj = n.callee.kind === "member" || n.callee.kind === "index" ? n.callee.object : null;
        const free = obj && obj.kind === "ident" && typeof obj.name === "string" &&
          (_QUERY_FREE_GLOBALS.has(obj.name) || (!_scrmlImportNames.has(obj.name) && !_localFnByName.has(obj.name) && _isNonScrmlImport(obj.name)));
        if (!free) { found = true; return; }
      }
      for (const key of Object.keys(n)) {
        if (key === "span" || key.startsWith("_")) continue;
        visit(n[key]);
      }
    };
    visit(fn?.body);
    visit(fn?.params);
    _mayQueryDepth.delete(fn);
    _mayQueryStackLen--;
    if (found) {
      // Sound for this fn; the pending SCC members below it stay unmemoized (recomputed on demand).
      _mayQuerySccPending.length = pendingAtEntry;
      _mayQueryMemo.set(fn, true);
      return { found: true, low: Infinity };
    }
    if (low >= myDepth) {
      // Root of its component, walked to completion with no `?{}`: the whole component is query-free.
      for (let i = pendingAtEntry; i < _mayQuerySccPending.length; i++) _mayQueryMemo.set(_mayQuerySccPending[i], false);
      _mayQuerySccPending.length = pendingAtEntry;
      _mayQueryMemo.set(fn, false);
      return { found: false, low: Infinity };
    }
    // Cut at an ancestor still in progress: incomplete, NOT memoized; the component root decides.
    _mayQuerySccPending.push(fn);
    return { found: false, low };
  };
  const _nonScrmlImportNames = new Set<string>();
  for (const stmt of ((fileAST as any)?.ast?.imports ?? (fileAST as any)?.imports ?? []) as any[]) {
    if (!stmt || (stmt.kind !== "import-decl" && stmt.kind !== "use-decl") || typeof stmt.source !== "string") continue;
    if (stmt.source.endsWith(".scrml")) continue;
    for (const sp of (stmt.specifiers ?? []) as any[]) if (sp && typeof sp.local === "string") _nonScrmlImportNames.add(sp.local);
    for (const n of (stmt.names ?? []) as any[]) if (typeof n === "string") _nonScrmlImportNames.add(n);
  }
  function _isNonScrmlImport(name: string): boolean {
    return _nonScrmlImportNames.has(name);
  }
  const _bangEnvelopeOpen = (fn: any, fnName: string): string | null => {
    if (!fn || fn.canFail !== true) return null;
    if (!_mayQuery(fn)) return null;
    const db = _fnDbVar(fn) ?? (_dbRes.handles.length > 0 ? fallbackSqlHandle() : undefined);
    if (!db) return null;
    return `await ${SQL_BANG_ENVELOPE_FN}(${db}, ${JSON.stringify(_implicitEnvelopeBeginFor(db))}, ${JSON.stringify(fnName)}, ${sqlFailurePropagates(fn) ? "true" : "false"}, () => `;
  };
  // S474 ruling 2 as amended — a DEV build keeps a failed query's driver text on the wire, a
  // production build blanks it. Under `protect=` a driver MESSAGE stays blank in every build: it
  // can quote a protected VALUE (the json_extract case above — "bad JSON path: '<the hash>'").
  // A constraint / CHECK name is schema, not a value, so a dev build keeps it even under
  // `protect=` (`_sqlKeepConstraintName`).
  const _sqlKeepDriverText: boolean = sqlDriverTextOnWire() && !_protectActive;
  const _sqlKeepConstraintName: boolean = sqlDriverTextOnWire();
  const _cpsErrorMessage: string = cpsMessageBlankingSqlFailure("_scrml_cps_err", _protectActive
    ? `"the server could not complete this call (details are in the server log)"`
    : `_scrml_g.String(_scrml_cps_err && _scrml_cps_err.message || _scrml_cps_err)`, _sqlKeepDriverText);

  // §14.8.10 — tenant-row isolation floor context. Built from BOTH the §14.8.9
  // `<db>`-derived schema registry AND the app's own `<schema>` declarations —
  // per §14.8.10 the `<schema>` `tenant_id` column's PRESENCE is the declaration,
  // and reading only the `<db>` registry left a `<schema>`-only app with an empty
  // tenant set while the §14.8.11 tier (which gates on the `<schema>`
  // `db-authoritative` marker) engaged anyway and pinned a null tenant. See
  // `buildTenantContext` for the full account. `_tenantActive` remains the master
  // gate: an app with no tenant-scoped table in EITHER registry emits
  // byte-identically (every redaction site below is a no-op / absent).
  // `tenantTables` = the UNION over every same-name `<schema>` declaration (S447
  // "stamp all" (i)); disagreeing declarations are rejected at GCP1 (E-SCHEMA-015).
  // S455 — plus the COMPILATION's one tenant set (`compilationTenantOf`, attached by
  // runCG from the api.js TENANT-SCHEMA stage): a table tenant-scoped by ANY file
  // compiled together is scoped here, exactly as if this file declared it.
  const _desiredForTenant = extractDesiredSchema(fileAST);
  const _tenantCtx: TenantContext = buildTenantContext(
    _protectCtx,
    _desiredForTenant.tenantTables,
    _desiredForTenant.schemaText,
    // §14.8.10 (S452 r4) — the dialect of the handle a query runs on: an injected
    // SQLite write carries `OR ABORT` (it overrides a table-level ON CONFLICT REPLACE).
    (ident: string) => _dbScopesForFile.get(ident)?.driver,
    compilationTenantOf(fileAST),
  );
  const _tenantActive: boolean = _tenantCtx.tenantScopedTables.size > 0;
  // Tier-1 `SELECT * FROM <tenant table>` + SSR seed reads are hand-emitted (not
  // via the rewriter), so their I-TENANT-STRIP records are collected here.
  const _tenantStripsFromHandEmit: string[] = [];

  // §14.8.9 + §14.8.10 — the composed client-egress redact for a value expression
  // at a compiler-emitted sink. Tenant-redact runs INNER (filters rows by the
  // ambient `@currentUser.tenantId`, strips the floor-added `tenant_id` column,
  // and PRESERVES the §14.8.9 protect descriptor on survivors); protect-redact
  // runs OUTER (strips protected columns). The order is load-bearing: protect
  // rebuilds objects without Symbol keys, so it must run last. Returns the
  // expression unchanged when both floors are inactive (byte-identical output).
  const _egressRedact = (expr: string, reqVar: string = "_scrml_req"): string => {
    let e = expr;
    if (_tenantActive) e = `_scrml_tenant_redact(${e}, _scrml_active_tenant(${reqVar}))`;
    if (_protectActive) e = `_scrml_protect_redact(${e})`;
    return e;
  };

  // §12.5 / §14.8.9 — the OPAQUE-RESULT guard every client-facing server-fn exit
  // emits, immediately after the author-body capture IIFE closes and BEFORE the
  // redact-then-serialize envelope. It has TWO shapes and which one is emitted is
  // decided by `_protectActive` alone:
  //
  //   protect INACTIVE -> PASSTHROUGH. `if (_scrml_result instanceof Response)
  //     return _scrml_result;` — a body that already produced a `Response` OWNS
  //     the response. Without it the envelope does
  //     `new Response(JSON.stringify(<a Response>), { status: 200 })`, and
  //     `JSON.stringify` of a `Response` is `"{}"` (no enumerable own props), so
  //     an adopter's deliberate `403` is re-emitted as a **200 with an empty
  //     body**. MEASURED on the wire at `8fa6854d` from the baseline-CSRF arm:
  //     `200 / application/json / "{}"`, exit 0, no diagnostic. Fail-OPEN.
  //
  //   protect ACTIVE -> REFUSAL. The passthrough is exactly what the §14.8.9
  //     floor must NOT do: a `Response` is a one-shot stream handle the redactor
  //     cannot inspect, so passing it through ships an UNMEDIATED body out of an
  //     app that declared `protect=` columns. Refuse what the monitor cannot
  //     inspect. On this arm the author-constructed shape is ALSO a hard compile
  //     error (`E-PROTECT-005` below), so this runtime limb only ever catches the
  //     residue no syntactic scan can see: an aliased `Response`, an `await
  //     fetch(...)` result, a `.clone()`, or a value returned from a callee the
  //     emitted slice does not contain.
  //
  // ⛔ NOT the `handle()` middleware path. §40.3.5's blessed
  // `new Response("Forbidden", {status:403})` lives in a `handle()` body, whose
  // four `instanceof Response` sites are in the `_scrml_mw_*` emission above and
  // are deliberately untouched — that path never runs `_egressRedact`.
  //
  // ⚠ TENANT (§14.8.10) IS DELIBERATELY UNCHANGED HERE. A tenant-active,
  // protect-INACTIVE app still gets the passthrough, i.e. the same fail-open it
  // has today. The tenant-side twin of this refusal is a separate arc; closing it
  // here would silently change a floor this change was not scoped to.
  // ⚠ KNOWN, DOCUMENTED GAP — THE A9-Ext-5 IDEMPOTENCY STORE DOES NOT COVER AN
  // AUTHOR-OWNED RESPONSE, AND IT CANNOT WITH THE STORE'S CURRENT SHAPE.
  // This guard returns EARLY, so on a non-monotone CPS batch (§19.9.6) whose body
  // hands back its own `Response`, the `_scrml_idempotency_store(...)` call below
  // never runs and a retry with the same `Idempotency-Key` RE-EXECUTES the body.
  // Not a regression — the baseline-CSRF arm previously shipped `200 "{}"` for
  // this shape, which was worse, and the non-CSRF arm has had the same gap since
  // #452 — but it is a real limitation and it is recorded here rather than left
  // for the next reader to rediscover.
  //
  // ⛔ "Just store on the passthrough branch too" is NOT a cheap fix, it is an
  // UNSOUND one: `_scrml_idempotency_store` takes `_scrml_resp_body`, a STRING
  // produced by `JSON.stringify`, and stores it against a hard-coded `200`.
  // Capturing an author `Response` for replay would mean reading its body —
  // consuming the stream and destroying the very response we are about to
  // return — and would replay it under the wrong status and without its headers.
  // Closing this properly needs a store that can hold a status + headers + a
  // buffered body, which is an Ext-5 change, not an egress-guard change.
  //
  // ⚑ And it deliberately is NOT mentioned in a diagnostic, because no diagnostic
  // reaches the affected population: the shape is a NON-protect app (the
  // passthrough branch) and `E-PROTECT-005` fires only on protect apps. Saying it
  // there would be saying it to the wrong audience.
  //
  // ⚠ SAME CLASS, SECOND INSTANCE, DELIBERATE: THE REFUSAL FIRES AFTER `COMMIT`,
  // SO A REFUSED REQUEST KEEPS ITS SIDE EFFECTS. A §19.9.6 batch that INSERTs and
  // then returns an aliased / `fetch`-derived / `.clone()`d Response — the residue
  // the runtime limb exists for — commits, answers 500, and a client retry
  // inserts again. Moving the REFUSAL branch above the COMMIT was considered and
  // REJECTED: the author's body ran to completion successfully, and the refusal is
  // about whether the compiler can safely REPORT the result, not about whether the
  // work was valid. Rolling back on a reporting failure would discard committed,
  // correct work — inventing silent data loss to solve a confidentiality problem
  // §14.8.9 never asked about. The PASSTHROUGH branch belongs below the COMMIT for
  // the ordinary reason (it is a success), and splitting the two branches across
  // the COMMIT would make one guard mean two different things about durability.
  // Documented rather than silently accepted; a durable-side-effects-on-5xx rule
  // is a §8.9.2/§19.9.6 question, not an egress-guard one.
  // ⛔ MARK A COMPILER-EMITTED `Response` THAT LANDS INSIDE A CAPTURE IIFE.
  //
  // The capture IIFE's value becomes `_scrml_result`, which the opaque-result
  // guard inspects. Everything the AUTHOR writes there is author-owned by
  // definition — but the compiler emits into that window too, and its own
  // responses must not be refused as if an adopter had hand-built them.
  //
  // MEASURED, and it is why this exists: on the baseline-CSRF arm the §53.9.4
  // `E-CONTRACT-001-RT` boundary check emits `return new Response(…, {status:400})`
  // INSIDE the IIFE. Under `protect=` the guard saw a body-carrying Response and
  // returned a 500 `ProtectOpaqueEgress` — so a predicate violation on a common
  // shape (`id: number(>0 && <10000)`) reported the WRONG status, from the
  // compiler's own code, with no build-time warning.
  //
  // ⚑ THE POPULATION IS MECHANICALLY DERIVED, NOT GUESSED. Exactly four emitters
  // run between the IIFE opener and its close — `emitServerParamCheck`,
  // `emitBroadcastInjection`, `emitLogicNode`, `emitExprField` — and of those
  // exactly ONE emits a `Response` (`emitServerParamCheck`; the broadcast
  // injection has none, and the other two lower AUTHOR code by definition). A
  // conformance-level drift test re-derives that set from the emitted text, so a
  // second compiler emitter appearing in this window fails a test rather than
  // reaching an adopter.
  //
  // It THROWS rather than silently passing through when the shape it expects is
  // absent: a silent no-op here is exactly how the two limbs drifted apart in the
  // first place.
  const _markMediatedResponses = (emitted: string[], what: string): string[] => {
    const _opener = emitted.findIndex((l) => l.includes("return new _scrml_g.Response("));
    if (_opener === -1) {
      throw new Error(
        `emit-server: ${what} was expected to emit a compiler-owned \`return new _scrml_g.Response(\` for ` +
        `mediation marking and did not. If that emitter stopped producing a Response this call is ` +
        `dead and should be removed; if it changed shape, the §14.8.9 runtime guard will refuse the ` +
        `compiler's own response. Do not silence this by making the mark optional.`,
      );
    }
    const _out = emitted.slice();
    // `return new _scrml_g.Response(<args>);` -> `return _scrml_protect_mediated(new _scrml_g.Response(<args>));`
    // The construction spans several lines, so the opener is wrapped and the
    // matching final `);` of that statement is closed one paren deeper.
    _out[_opener] = _out[_opener].replace("return new _scrml_g.Response(", "return _scrml_protect_mediated(new _scrml_g.Response(");
    const _closer = _out.findIndex((l, i) => i > _opener && /\}\);\s*$/.test(l));
    if (_closer === -1) {
      throw new Error(`emit-server: ${what} — could not find the closing \`});\` of its Response construction.`);
    }
    _out[_closer] = _out[_closer].replace(/\}\);(\s*)$/, "}));$1");
    return _out;
  };

  // §8.11 / §14.8.9 — the opaque-result guard for `/__mountHydrate`.
  //
  // ⚑ ITS LOADER VALUES ARE AUTHOR SERVER-FN RETURNS, NOT COMPILER-BUILT SQL.
  // An earlier comment in `protect-egress.ts` claimed this sink and
  // `/__serverLoad` both "feed on compiler-built SQL values, so no construction
  // reaches it today". That is true of `/__serverLoad` and FALSE here:
  // `_scrml_mh_v<i>` is whatever a `server @var`'s loader returned. MEASURED — a
  // two-cell app whose loader returns `Response.redirect(...)` compiles at exit 0
  // (only `W-PROTECT-005`) and the redact's refusal then throws OUT of the
  // handler, so the ENTIRE hydration payload is lost, every unrelated cell with
  // it, and page boot breaks. The three guarded sinks return a shaped 500; this
  // one returned nothing at all.
  //
  // It refuses ANY `Response` cell value rather than reusing `_opaqueResultGuard`'s
  // three-way test, and the difference is deliberate: a hydration cell is DATA
  // being seeded into client state. A `Response` is never a valid value for one —
  // not a redirect, not a 204 — so "does it carry a body" is not the question
  // here. One refusal for the whole payload, because the payload is atomic: a
  // partially-hydrated page is worse than a diagnosable failure.
  //
  // Gated on `_protectActive` because that is the only path where the redact runs
  // at all, so a plain app stays byte-identical.
  const _mountHydrateOpaqueGuard = (cellCount: number, indent: string): string[] => {
    if (!_protectActive || cellCount === 0) return [];
    const _cells = Array.from({ length: cellCount }, (_, i) => `_scrml_mh_v${i}`).join(", ");
    return [
      `${indent}// §14.8.9 — a hydration cell is DATA; a \`Response\` is never a valid value`,
      `${indent}// for one. Refuse the whole payload with a shaped 500 rather than letting`,
      `${indent}// the redact throw out of the handler and lose every unrelated cell.`,
      `${indent}for (const _scrml_mh_cell of [${_cells}]) {`,
      `${indent}  if (_scrml_mh_cell instanceof _scrml_g.Response) return _scrml_protect_opaque_refusal();`,
      `${indent}}`,
    ];
  };

  const _opaqueResultGuard = (resultVar: string, indent: string): string[] => {
    if (!_protectActive) {
      return [`${indent}if (${resultVar} instanceof _scrml_g.Response) return ${resultVar};`];
    }
    return [
      `${indent}// §14.8.9 — PROVENANCE first, then shape. A response the COMPILER built`,
      `${indent}// is already mediated; a null-body one carries no payload to mediate;`,
      `${indent}// anything else is an author-owned body the floor cannot read (helper).`,
      `${indent}if (${resultVar} instanceof _scrml_g.Response) {`,
      `${indent}  if (${resultVar}[_scrml_g.Symbol.for("scrml.protect.mediated")]) return ${resultVar};`,
      `${indent}  if (${resultVar}.body === null) return ${resultVar};`,
      `${indent}  return _scrml_protect_opaque_refusal();`,
      `${indent}}`,
    ];
  };

  // §14.8.9 / E-PROTECT-005 — the author-constructed-`Response` gate. Runs on a
  // `protect=` app only, over a slice of ALREADY-LOWERED server JS for ONE author
  // body, and pushes a HARD error when that body constructs a `Response`.
  //
  // WHY THIS IS AN ERROR AND NOT A WARNING: the compiler owns the egress envelope
  // and mediates it (`_scrml_protect_redact`). It cannot mediate a body the
  // author serialized themselves — it cannot read a `Response` stream, and the
  // §14.8.9 descriptor does not survive the `JSON.stringify` the author did.
  // Fail-closed beats fail-open, and a compile error is the cheapest place in the
  // lifecycle to be fail-closed. `reveal("col")` does NOT discharge it: reveal
  // declassifies a COLUMN at a value the floor can still walk, and a
  // hand-serialized Response is not walkable at all.
  //
  // ⚑ WHAT IT COSTS, STATED PRECISELY — the earlier framing ("you cannot
  // hand-build a `Response`") was BOTH too broad and, as implemented, a
  // build-break with no workaround. The real line is narrower and is the one an
  // adopter can act on: **a `protect=` app keeps full control of STATUS and
  // HEADERS; what it gives up is authoring the BODY.** Redirects, `204`s and
  // `Response.error()` all still compile, because a null-body construction has
  // no payload the floor could fail to inspect. Withholding body authorship is
  // the intended hole and the argument for a future typed, mediatable return.
  //
  // ⛔ THE GATE IS FILE-SCOPED, NOT QUERY-SCOPED, AND THAT IS DELIBERATE. It
  // fires on a body-carrying `Response` in ANY server body of a file that
  // declares `protect=`, even one whose own SELECT projects every protected
  // column out. Query-scoping it would make it a per-body CO-OCCURRENCE test —
  // exactly the mechanism `E-PROTECT-004`'s `Response` limb was deleted for,
  // because moving the query one function away defeats it (measured). The whole
  // reason this gate is immune to extraction is that it keys on the CONSTRUCTION
  // alone. The message says so, so an adopter who hits it on a function that
  // touches no protected table knows it is scope-based by design, not a bug.
  //
  // Sound in the FIRING direction (acorn, code position, body-carrying only),
  // incomplete in the not-firing direction (see
  // `findAuthoredResponseConstruction`). The guarantee is `_opaqueResultGuard`'s
  // refusal above, not this.
  // ⚑ DEDUP KEY — ONE AUTHOR DEFECT, ONE DIAGNOSTIC. A server fn is lowered TWICE
  // (once as its HTTP route handler, once as the in-process peer callable at
  // `_calledPeerNames`), so without this a single hand-built body reported
  // E-PROTECT-005 twice for the same source. Keyed on the fn's SPAN START rather
  // than its name: the span is the author's actual site, and two same-named
  // things in different scopes are two defects. Same reason — and the same shape
  // — as the run-wide refused-lowering sink (refused-lowering-errors.ts), which
  // dedupes precisely because a fn emitted on both paths would report twice.
  //
  // ⚑ AND THE KEY IS `span.start` + THE REPORTED NAME, NOT THE SPAN ALONE.
  // A §61 `<endpoint>` ARM carries no distinguishing span of its own — every arm
  // falls back to the enclosing `epDecl.span` — so a span-only key collapsed ALL
  // arms of one endpoint into one entry: two offending arms produced ONE
  // diagnostic naming only the first, and the adopter needed a rebuild
  // round-trip per arm to find them. The reported name IS arm-distinguishing
  // (`<Deny> arm of <endpoint POST /gate>`), while a server fn's name is
  // identical on its route-handler and peer-callable emissions — which is the
  // pair this dedup exists to collapse. So name+span separates what must be
  // separated and still joins what must be joined.
  const _seenProtectResponse = new Set<string>();
  const _protectResponseGate = (
    fnName: string,
    loweredJs: string,
    span: unknown,
    sliceKind: ScanSliceKind,
  ): void => {
    if (!_protectActive) return;
    const _hit = findAuthoredResponseConstruction(loweredJs, sliceKind);
    if (!_hit) return;
    const _spanStart = (span as { start?: number } | null | undefined)?.start;
    const _dedupKey = `${typeof _spanStart === "number" ? _spanStart : "?"}::${fnName}`;
    if (_seenProtectResponse.has(_dedupKey)) return;
    _seenProtectResponse.add(_dedupKey);
    if (_hit.kind === "null-body-static") {
      // ⚑ W-PROTECT-005 — THE COMPILE/RUNTIME SEAM, REPORTED RATHER THAN LEFT TO
      // BITE. `Response.redirect(...)` and `Response.error()` carry no body, so
      // `E-PROTECT-005` firing on them would be wrong on its own rationale — and
      // it did, on the first landing, build-breaking every `protect=` app that
      // issues a redirect. But the RUNTIME guard still refuses them, because Bun
      // gives them a 0-byte ReadableStream rather than a null body and a
      // secret-carrying `new Response("s3cret", {status:302, headers:{Location}})`
      // is indistinguishable from one at the exit (MEASURED). Permitting them
      // silently would swap a loud build error for a 500 on the first request —
      // a worse defect. So: it compiles, and it says so here.
      errors.push(new CGError(
        "W-PROTECT-005",
        `W-PROTECT-005: server function \`${fnName}\` returns \`${_hit.spelling}\`, which carries no body, in a file ` +
        `that declares \`protect=\` columns. It COMPILES — a payload-free response has nothing for the §14.8.9 floor ` +
        `to fail to inspect — but the runtime egress floor will still refuse it with a 500, because at the exit it ` +
        `cannot tell this apart from a body-carrying \`Response\` dressed the same way (same \`Location\` header, no ` +
        `\`Content-Length\`, and reading the body to measure it would consume the stream). Resolution: write the ` +
        `equivalent explicit null-body form, which the floor DOES recognize exactly and passes through untouched — ` +
        `\`new Response(not, { status: 302, headers: { Location: "/where" } })\` for a redirect, ` +
        `\`new Response(not, { status: 204 })\` for no-content. Or move this function into a file that declares no ` +
        `\`protect=\` columns.`,
        (span ?? {}) as any,
        "warning",
      ));
      return;
    }
    errors.push(new CGError(
      "E-PROTECT-005",
      `E-PROTECT-005: server function \`${fnName}\` builds its own response BODY (\`${_hit.spelling}\`) in a file that ` +
      `declares \`protect=\` columns. The §14.8.9 egress floor mediates the response the compiler builds — it reads ` +
      `each value's protected-origin descriptor and strips what was not \`reveal\`-declassified. A hand-serialized ` +
      `body is an opaque stream the floor cannot read, so a protected column cannot be proven absent from it, and the ` +
      `compiler will not emit an envelope it cannot mediate. Resolution: return the VALUE (the compiler serializes ` +
      `and redacts it for you); or move this function into a file that declares no \`protect=\` columns. ` +
      `STATUS AND HEADERS ARE NOT RESTRICTED — \`new Response(not, { status, headers })\` carries no body and still ` +
      `compiles, as does a \`handle()\` middleware body (§40.3), which is outside this egress path. ` +
      `This check is FILE-SCOPED on purpose: it fires wherever the body is built, even if THIS function selects no ` +
      `protected column, because keying it on the query instead would let you defeat it by moving the query into a ` +
      `helper. And \`reveal("col")\` does NOT discharge it — reveal declassifies a column at a value the floor can ` +
      `still walk, and a hand-serialized body is not walkable.`,
      (span ?? {}) as any,
      "error",
    ));
  };

  // §14.8.9 conservative LINT — E-PROTECT-004. Scan each server-fn SOURCE for a
  // protected-origin `?{}` co-occurring with a `_{}` foreign block (§23) or an
  // `asIs` value (§14.1.1) in the SAME body, where origin-keyed structural
  // redaction cannot be guaranteed.
  //
  // ⚑ TWO KINDS, NOT THREE, AND THE `Response` KIND WAS REMOVED ON PURPOSE
  // (S405 arc A item A3). A source-text co-occurrence test is defeated by
  // ordinary function extraction — measured: the same code with the query in a
  // helper and the raw egress in the caller compiled CLEAN while the one-body
  // form fired — so it cannot carry a confidentiality guarantee, and recognizing
  // one more spelling of `Response` is a completeness fix with no done-condition.
  // The `Response` kind is now enforced STRUCTURALLY instead: `E-PROTECT-005` at
  // emission (`_protectResponseGate` above) and the runtime refusal at the sink
  // (`_opaqueResultGuard` / `_scrml_protect_redact`). Do not re-add it here.
  //
  // Suppression is COLUMN-keyed (S405 item A4): a `reveal("col")` discharges this
  // only for a query whose protected output columns it ALL names. It used to be
  // existence-keyed, so `reveal("email")` silently declassified `passwordHash`.
  if (_protectActive) {
    const _src: string = (fileAST as { _sourceText?: string })._sourceText ?? "";
    if (_src) {
      const _seenEProtect = new Set<string>();
      for (const fn of fnNodes) {
        const _sp = (fn as { span?: { start?: number; end?: number } }).span;
        if (!_sp || typeof _sp.start !== "number" || typeof _sp.end !== "number") continue;
        const _fnSrc = _src.slice(_sp.start, _sp.end);
        const _leak = detectProtectedRawEgress(_fnSrc, _protectCtx);
        if (_leak) {
          const _fnName = (fn as { name?: string }).name ?? "<anonymous>";
          const _dedupKey = `${_fnName}::${_leak.query}::${_leak.egressKind}`;
          if (_seenEProtect.has(_dedupKey)) continue;
          _seenEProtect.add(_dedupKey);
          // NAME THE COLUMNS. They are the ALIAS-RESOLVED OUTPUT names, which the
          // author often cannot read off their own SQL — `SELECT passwordHash AS h`
          // needs `reveal("h")` — so a message that says "declassify every
          // protected column" without listing them asks the adopter to guess at
          // something the compiler has already computed.
          const _needed = _leak.undischarged === "*"
            ? "this query's column origins cannot be resolved statically, so the floor strips the row WHOLESALE and " +
              "no finite set of `reveal(\"col\")` names can discharge it — project the protected columns out, or " +
              "rewrite the query so its origins resolve"
            : "declassify " + _leak.undischarged.map((c) => `\`reveal("${c}")\``).join(" and ") +
              " at the value" +
              (_leak.undischarged.length > 1 ? " (every one of them — a partial reveal does not discharge the gate)" : "");
          errors.push(new CGError(
            "E-PROTECT-004",
            `E-PROTECT-004: server function \`${_fnName}\` selects a protected (\`protect=\`) column in \`${_leak.query}\` ` +
            `and reaches ${_leak.egressKind} — an egress the compiler cannot redact, so a protected column cannot be ` +
            `proven stripped at this boundary (§14.8.9). The compiler will not silently ship it. Resolution: ${_needed}; ` +
            `or project the protected columns out of the SELECT; or return the row through the normal compiler-emitted ` +
            `response (not a \`_{}\` / \`asIs\`). Note the names are the query's OUTPUT column names after aliasing — ` +
            `\`SELECT passwordHash AS h\` is declassified with \`reveal("h")\`.`,
            (_sp as any),
            "error",
          ));
        }
      }
    }
  }

  // §14.8.10 E-TENANT-RAW-EGRESS gate — a tenant-scoped read reaching a `_{}` /
  // manual `Response` / `asIs` egress the compiler cannot redact, suppressed by an
  // explicit `.acrossTenants()`. (E-TENANT-AGG / E-TENANT-WRITE are decided at the
  // lowering choke, `_lowerTenantForQuery`, for every SQL spelling — a source scan
  // over the backtick spelling alone let `?{ update assets … }` through — and are
  // drained into `errors` after the server body emits.) Gated on `_tenantActive`.
  if (_tenantActive) {
    const _src: string = (fileAST as { _sourceText?: string })._sourceText ?? "";
    if (_src) {

      // E-TENANT-RAW-EGRESS — per server-fn body co-occurrence (mirror of the
      // §14.8.9 E-PROTECT-004 loop): a tenant-scoped read + a raw/unanalyzable
      // egress in the same body, not suppressed by a `.acrossTenants()`.
      const _seenRaw = new Set<string>();
      for (const fn of fnNodes) {
        const _sp = (fn as { span?: { start?: number; end?: number } }).span;
        if (!_sp || typeof _sp.start !== "number" || typeof _sp.end !== "number") continue;
        const _fnSrc = _src.slice(_sp.start, _sp.end);
        const _leak = detectTenantRawEgress(_fnSrc, _tenantCtx);
        if (_leak) {
          const _fnName = (fn as { name?: string }).name ?? "<anonymous>";
          const _dedupKey = `${_fnName}::${_leak.query}::${_leak.egressKind}`;
          if (_seenRaw.has(_dedupKey)) continue;
          _seenRaw.add(_dedupKey);
          errors.push(new CGError(
            "E-TENANT-RAW-EGRESS",
            `E-TENANT-RAW-EGRESS: server function \`${_fnName}\` reads the tenant-scoped table in \`${_leak.query}\` ` +
            `and reaches ${_leak.egressKind} — an egress the compiler cannot tag/redact, so a cross-tenant row cannot ` +
            `be proven stripped at this boundary (§14.8.10, the row-isolation sibling of E-PROTECT-004). The compiler ` +
            `will not silently ship it. Resolution: return the rows through the normal compiler-emitted response, or, ` +
            `for a deliberate cross-tenant read, mark the query \`.acrossTenants()\`.`,
            (_sp as any),
            "error",
          ));
        }
      }
    }
  }

  // §12.6 (Library-mode emission) — effective compile mode. Read from the
  // ctx when the new signature is used, else the trailing legacy positional
  // param; defaults to "browser" so every legacy positional call site (and all
  // browser-mode compiles) behave exactly as before.
  const effectiveMode: "browser" | "library" = ctxForCache?.mode ?? modeLegacy ?? "browser";

  // Unit 1 (server-program-shape Fork 2A) — resolve the PROGRAM SHAPE. Read from
  // the ctx (new signature) else the trailing legacy positional; defaults to
  // "web-app" so every existing call site is byte-identical. `_webAppShape` is
  // the master gate ANDed into each web-app-only scaffold block below (session/
  // CSRF middleware, per-route CSRF gates, §52 server-authority/serverLoad/mount-
  // hydrate routes, SSR HTML composition). In "headless" mode every such gate is
  // false, so a listener-owning program emits ONLY route handlers + the `fetch`
  // aggregate + the opt-in `cors=` middleware — no html/client/CSRF/SSR scaffold.
  // The route-handler + `fetch` emit itself is shape-INVARIANT (it runs in both
  // shapes); the shape axis gates the SCAFFOLD, never the routes.
  const programShape: "web-app" | "headless" =
    (ctxForCache as { programShape?: "web-app" | "headless" } | null)?.programShape
      ?? programShapeLegacy ?? "web-app";
  const _webAppShape: boolean = programShape !== "headless";

  // S95 Bug 2 — set up the variant-fields registry for the rewriter so that
  // `.Variant(args)` payload-bearing constructor calls in server-fn bodies
  // (event-handler / escape-hatch paths) lower to the canonical
  // `{ variant, data }` tagged-object literal. Mirrors the client setup in
  // emit-client.ts:generateClientJs. Released at the bottom of this function.
  const { fields: _scrmlVariantFields, collisions: _scrmlVariantCollisions, shadowed: _scrmlShadowed, imported: _scrmlImportedOnly, byEnum: _scrmlVariantsByEnum } =
    buildVariantFieldsRegistry(fileAST);
  setVariantFieldsForRewriter(_scrmlVariantFields, new Set([..._scrmlVariantCollisions, ..._scrmlShadowed, ..._scrmlImportedOnly]));
  // S469 (g-server-return-match-failable-subject-unawaited-s469, binder half; and
  // g-tool-context-match-loses-enum-field-order's server half) — the STRUCTURED registry too,
  // exactly as generateClientJs publishes it. Without it the server pass resolved no payload
  // field: `fail AuthErr::Denied("bad")` wrote the bare `data: "bad"` while every reader — the
  // client's, and this file's own `.Denied(reason: r)` — reads `data.reason` (§51.3.2: the
  // envelope's `.data` is field-keyed for single- AND multi-field variants), so a correctly
  // written named binder bound `undefined` and a deny-list on it LOGGED IN; a positional binder
  // (`.Denied(r)`) bound nothing (`/* §1a: cannot positionally bind */`, ReferenceError on use).
  setVariantFieldsForFile(_scrmlVariantFields, _scrmlVariantCollisions, _scrmlImportedOnly, _scrmlVariantsByEnum);
  // S438 review N1/N3 — the local-shadowed names keep pre-F11 behaviour on the
  // server pass too (match binding + bare-dot constructors). S446 — imported-only
  // names are refused by the (untypeable) string-rewrite constructor path too.
  setShadowedVariantNames(_scrmlShadowed, _scrmlImportedOnly);

  // §14.8.9 — arm the SERVER SQL-lowering pass to tag protected-origin `?{}`
  // SELECT results with the `_scrml_protect_tag(...)` descriptor. Released
  // alongside the variant registry at the bottom of this function. `null` when
  // protect is inactive (no `protect=` field) — a true no-op.
  setProtectContextForRewriter(_protectActive ? _protectCtx : null);

  // §39.4 — arm the SERVER SQL-lowering pass to coerce a lowered `?{}` SELECT's
  // boolean OUTPUT columns from SQLite INTEGER 1/0 back to true/false. Released
  // alongside the protect ctx below. Empty map (no boolean column) is a no-op —
  // byte-identical output.
  setBoolColumnsForRewriter(buildBoolColumnsFromFileAST(fileAST));

  // §14.8.10 — arm the SERVER SQL-lowering pass to (a) add a tenant-scoped read's
  // key column(s) to its projection when absent and (b) filter its rows to the
  // request's tenant at the source (`_scrml_tenant_scope(...)`). `null` when
  // tenant is inactive (a true no-op — byte-identical output). Released alongside
  // the protect ctx below.
  setTenantContextForRewriter(_tenantActive ? _tenantCtx : null);

  // §8.9.2 / §19.10.5: determine whether a handler receives an implicit
  // per-handler transaction envelope. Applies iff:
  //   - the Batch Planner (Stage 7.5) recorded ≥ 1 CoalescingGroup with
  //     envelopeKind === "implicit-handler-tx" for this handler, AND
  //   - no E-BATCH-001 composition error fired for this handler.
  // §8.9.2 — the implicit envelope's opening statement, in the dialect of the
  // database `_scrml_sql` is bound to. `BEGIN DEFERRED` is SQLite's; Postgres has no
  // DEFERRED mode and REJECTS it (MEASURED, Bun 1.4.2 / PG16: `ERR_POSTGRES_SYNTAX_ERROR
  // syntax error at or near "DEFERRED"`), and MySQL's BEGIN takes no mode either —
  // there a plain `BEGIN` is the same deferred-lock transaction. Before S449 every
  // implicit envelope on Postgres failed at this statement (and, on a pooled handle,
  // one step earlier: §19.10.6).
  // §8.1.1 (S451) — per HANDLE: the envelope opens on the handler's own database
  // (`_fnDbVar`), in that database's dialect.
  const _implicitEnvelopeBeginFor = (ident: string): string =>
    (_dbScopesForFile.get(ident)?.driver ?? "sqlite") === "sqlite" ? "BEGIN DEFERRED" : "BEGIN";
  function needsImplicitEnvelope(funcName: string): boolean {
    if (!batchPlan || !(batchPlan as any).coalescedHandlers) return false;
    const groups = (batchPlan as any).coalescedHandlers.get(funcName);
    if (!groups || groups.length === 0) return false;
    const hasImplicit = groups.some((g: any) => g.envelopeKind === "implicit-handler-tx");
    if (!hasImplicit) return false;
    const suppressed = (batchPlannerErrors ?? []).some(
      (e) => e.code === "E-BATCH-001" && typeof e.message === "string" && e.message.includes(`'${funcName}'`),
    );
    return !suppressed;
  }
  const serverFns: Array<{ fnNode: any; route: any }> = [];
  // Bug 2b (channel-codegen-fixes-2026-06-12): onserver:* channel attribute
  // handlers are server-boundary but invoked from the WS `_scrml_ws_handlers`
  // path (§38.6.1 / §38.7), NOT an HTTP RPC route. They are emitted as plain
  // callable server functions (with broadcast injection) and DO NOT get a route
  // handler or a client fetch stub. Collected here, emitted below.
  const channelWsHandlerFns: Array<{ fnNode: any; route: any }> = [];

  for (const fnNode of fnNodes) {
    const fnNodeId = `${filePath}::${fnNode.span.start}`;
    const route = routeMap.functions.get(fnNodeId);
    if (!route || route.boundary !== "server") continue;
    setServerSessionContextSpan({ ...(fnNode.span as object), file: filePath });

    // Bug 2b: divert onserver:* WS attribute handlers to the plain-function
    // emit path BEFORE the no-route E-CG-002 check (they legitimately have no
    // generated route name).
    if (route.isChannelWsHandler === true) {
      channelWsHandlerFns.push({ fnNode, route });
      continue;
    }

    // §12.6 (Library-mode emission). In `--mode library` there is no client
    // and nothing fetches a generated route, so the §12.3 infrastructure
    // bundle (route handler + client fetch call + event/reactive trigger +
    // ser/deser) is inapplicable as a whole. For a function escalated PURELY
    // by body content — escalationReasons all `kind:"server-only-resource"`
    // (§12.2 Triggers 1/3: a server-only import or `?{}` SQL) and NO explicit
    // `route=`/`method=` — the compiler SHALL NOT emit the HTTP-handler
    // wrapper; the function is exported as a plain server-side binding by the
    // library `.js` instead (consistent with §13.4: an escalated callee with
    // no wire caller generates no separate HTTP route, and §21.5: a library
    // file's sole output is its exported bindings).
    //
    // An EXPLICIT `export server function` / explicit `route=` (escalation
    // reasons include `kind:"explicit-annotation"`, or explicitRoute/Method is
    // set) RETAINS the wrapper — it preserves the host `mount(server)` /
    // page-route-library use case (Insight 22). A `protected-field-access`
    // reason also retains the wrapper (not a pure body-content escalation).
    //
    // SCOPE GUARD: this suppression is only safe when the function ALSO emits
    // cleanly as a plain export in the library `.js`. The import-escalated
    // shape (a plain `export function` importing e.g. `scrml:fs`) does. A
    // function whose body carries a top-level server-only node (inline `?{}` /
    // transaction) does NOT emit cleanly today (separate staged lifecycle —
    // W5a/W5b / E-CG-006 territory); suppressing its wrapper would leave it
    // with neither a working export nor an endpoint. We therefore additionally
    // require the function body to contain no top-level server-only node, so
    // such cases keep their current behavior (out of scope).
    if (effectiveMode === "library" && isBodyOnlyEscalation(route, fnNode)) {
      continue;
    }

    // s468-trigger5-helper-route (§13.4) — only server code calls it: no route
    // handler. It stays in `serverFns` so its in-process peer callable is emitted.
    if (!route.generatedRouteName && route.serverCallersOnly !== true) {
      errors.push(new CGError(
        "E-CG-002",
        `E-CG-002: Server-boundary function \`${fnNode.name ?? "<anonymous>"}\` has no ` +
        `generated route name. This indicates an RI invariant violation.`,
        fnNode.span,
      ));
      continue;
    }

    serverFns.push({ fnNode, route });
  }

  const _scrml_handleNodeEarly: any | null = fnNodes.find((fn: any) => fn.isHandleEscapeHatch) ?? null;

  const channelNodes: any[] = ctxForCache?.analysis?.channelNodes ?? collectChannelNodes(getNodes(fileAST));
  // C18 (§38.6): map function-name → owning-channel-name. Server functions
  // declared inside a `<channel>` body get `broadcast(data)` / `disconnect()`
  // auto-injected as locals; functions outside the map don't.
  const channelFnMap: Map<string, string> = collectChannelFunctionMap(getNodes(fileAST));
  // Bug-5 follow-on to C18 (§38.4, S83 Wave 4A): per-channel V5-strict cell
  // set, used to thread `channelOwnedCells` into emit-logic opts for each
  // channel-owned server-fn body emit. The bare-expr server arm lowers
  // `@cell = expr` (cell ∈ channelOwnedCells) to the broadcast wire frame
  // per SPEC §38.4 line 15998. Paired with the RI-side suppression of
  // E-RI-002 for channel-owned writes to channel cells.
  const channelCellMap: Map<string, Set<string>> = collectChannelCellMap(getNodes(fileAST));
  // C18 (§38.6): per-channel topic resolution map. Keyed by channel name; the
  // value is a JS expression-string evaluating to the topic at runtime. For
  // string-literal topics this is `JSON.stringify(value)`; for `topic=@var`
  // we currently fall back to the channel's `name` attribute (matches the
  // client IIFE topic-default behavior; dynamic `topic=@var` server-side is
  // §38.6.2 territory and is deferred per C18 SURVEY).
  const channelTopicMap: Map<string, string> = new Map();
  for (const chNode of channelNodes) {
    const attrs: any[] = chNode.attrs ?? chNode.attributes ?? [];
    const nameAttr = attrs.find((a: any) => a && a.name === "name");
    let chName = "channel";
    if (nameAttr) {
      const v = nameAttr.value;
      if (v?.kind === "string-literal") chName = v.value;
      else if (typeof v === "string") chName = v;
    }
    const topicAttr = attrs.find((a: any) => a && a.name === "topic");
    let topicExpr = JSON.stringify(chName);
    if (topicAttr) {
      const v = topicAttr.value;
      if (v?.kind === "string-literal") topicExpr = JSON.stringify(v.value);
      // dynamic topic=@var: leave as channel name fallback; §38.6.2 deferred
    }
    channelTopicMap.set(chName, topicExpr);
  }

  // g-channel-auth-only-authcheck-dangling (S322) — does ANY `<channel>` carry an
  // `auth=` attribute? This is the program-level mirror of the per-channel
  // `hasChannelAuth = attrMap.has("auth")` (emit-channel.ts:290) that gates the WS-
  // upgrade `_scrml_auth_check(req)` REFERENCE (`(hasAuth || hasChannelAuth) &&
  // webAppShape`, emit-channel.ts:852). The `_scrml_auth_check` DEFINITION + the
  // `_scrml_session_middleware` it calls must be present under the SAME condition,
  // or a `<channel auth=>` with no `<program auth>` dangles the reference (500 at WS
  // upgrade). Consumed by `_needsSessionInfra` (middleware) and the auth-check
  // else-if block (definition) below.
  const _hasChannelAuth = channelNodes.some((ch: any) => {
    const _attrs: any[] = ch.attrs ?? ch.attributes ?? [];
    return _attrs.some((a: any) => a && a.name === "auth");
  });

  // C18 (§38.6): emit `broadcast(data)` / `disconnect()` injection lines for
  // a channel-owned server function. Returns indented JS lines that define
  // both as locals so the user's body can call them directly.
  //
  // - `broadcast(d)` publishes JSON-serialized `d` to the channel topic via
  //   the global server handle (`globalThis._scrml_active_server`), set by
  //   build.js / dev.js after `Bun.serve()`. Falls back to a no-op when no
  //   server is registered (test paths, isolated module imports, etc.).
  // - `disconnect()` from an HTTP-routed channel-owned server function has
  //   no "current client" identity (the call originates from an HTTP POST,
  //   not a WS connection). It is therefore a no-op in this context. The
  //   `onserver:close` / `onserver:message` paths that DO have `ws` in
  //   scope inject a different `disconnect()` shape inside emit-channel's
  //   _scrml_ws_handlers handler bodies (deferred per C18 SURVEY).
  function emitBroadcastInjection(channelName: string, indent: string): string[] {
    const topicExpr = channelTopicMap.get(channelName) ?? JSON.stringify(channelName);
    // §14.8.9 — broadcast() is a compiler-emitted client-egress serializer: the
    // published frame crosses the wire to every subscriber. Redact protected-
    // origin columns at this sink (same treatment as the server-fn return),
    // gated on `_protectActive` so a non-protect app emits byte-identically and
    // `_scrml_protect_redact` is a runtime no-op on untagged data (no over-strip).
    const _broadcastData = _protectActive
      ? "_scrml_protect_redact(_scrml_data)"
      : "_scrml_data";
    return [
      `${indent}// §38.6 broadcast/disconnect built-ins for channel "${channelName}"`,
      `${indent}const broadcast = (_scrml_data) => {`,
      `${indent}  const _scrml_srv = (typeof _scrml_g !== "undefined" && _scrml_g._scrml_active_server) || null;`,
      `${indent}  if (_scrml_srv && typeof _scrml_srv.publish === "function") {`,
      `${indent}    _scrml_srv.publish(${topicExpr}, _scrml_g.JSON.stringify(${_broadcastData}));`,
      `${indent}  }`,
      `${indent}};`,
      `${indent}const disconnect = () => { /* §38.6: no-op from HTTP-routed server fn (no current client) */ };`,
    ];
  }

  // §8.11: detect if this file needs a synthetic __mountHydrate route
  // (≥2 `server @var` decls with callable initExprs → coalesce initial loads).
  const _mhAllServerVars = collectServerVarDecls(fileAST);
  const _mhCallableDecls = callableServerVarDecls(_mhAllServerVars);
  const _needsMountHydrate = _mhCallableDecls.length >= 2;

  // §52.3.5 Tier-1 server-authority TYPE instances need a `/__serverLoad/<var>`
  // route (the SELECT * read-authority load, §52.6.1). The emission gate must
  // fire on them even when there are no developer-authored server fns (G1
  // SCOPING §7 finding #2 — without this a Tier-1-only file early-returns ""
  // and the load route has nowhere to live).
  const _serverAuthorityInstances = collectServerAuthorityTypes(fileAST);
  const _hasServerAuthorityCells = _serverAuthorityInstances.length > 0;

  // §52.6.5 Pattern C (S216 disposition A): Tier-2 `<var server> = ?{…}` decls
  // whose inline `?{}` IS the mount load (param-FREE only — a param-bearing
  // query needs POST-body params, a bounded follow-on). Each gets a synthetic
  // `/__serverLoad/<var>` route running the cell's actual query. The emission
  // gate must fire on them even when there are no developer-authored server fns
  // (a Pattern-C-only file would otherwise early-return "" and the load route
  // would have nowhere to live — mirror of the Tier-1 _hasServerAuthorityCells
  // gate above).
  // §52 / §20.5 (S233) — the `@currentUser` ambient is active for this file iff
  // no user `<currentUser>` reactive cell shadows the name. When active, a
  // Fork-3 row-scope query (`?{ … ${@currentUser.id} … }`) is server-resolvable
  // (sql-load), not param-bearing — see serverVarDeclLoadKind.
  const _currentUserAmbient = !collectReactiveVarNames(fileAST).has("currentUser");
  const _patternCLoadDecls = _mhAllServerVars.filter(
    (d) => serverVarDeclLoadKind(d, _currentUserAmbient) === "sql-load",
  );
  const _hasPatternCLoad = _patternCLoadDecls.length > 0;

  // §52 (S233) Fork-4 — the route-gate posture per server-authority var (Tier-1
  // SELECT* instances + Tier-2 Pattern-C decls), and the session-infra need.
  // The /__serverLoad data routes default-inherit the enclosing <page>/<program
  // auth=> requirement (4a-floor) and honor a per-var auth= (4c).
  const _serverLoadGateForVar = new Map<string, ServerLoadGate>();
  for (const inst of _serverAuthorityInstances) {
    _serverLoadGateForVar.set(inst.name as string, serverLoadGateMode(inst, authMiddlewareEntry));
  }
  for (const decl of _patternCLoadDecls) {
    _serverLoadGateForVar.set(decl.name as string, serverLoadGateMode(decl, authMiddlewareEntry));
  }
  // §52.15.5 (S255) — the coalesced /__mountHydrate loader route is ALSO an
  // anonymous-reachable data route (like /__serverLoad — the page auth redirect
  // does NOT cover it). It may batch cells with DIFFERENT auth (public +
  // role:admin + role:editor), so the route is gated PER CELL, never on one
  // collapsed role: each cell's payload is included IFF the request passes THAT
  // cell's own gate (round-3 defect 1 — collapsing distinct roles to one gate
  // admitted any authenticated viewer to the admin rows; round-3 defect 4 — a
  // public cell swept into the gated group never hydrated for anon). The SSR seed
  // is likewise omitted PER CELL: gated callable cells are omitted (client-
  // hydrated behind the per-cell gate), public callable cells stay SSR-seeded.
  const _anyCallableGated = _needsMountHydrate &&
    _mhCallableDecls.some((d) => serverLoadGateMode(d, authMiddlewareEntry).gate);
  const _anyServerLoadGates =
    [..._serverLoadGateForVar.values()].some((g) => g.gate) || _anyCallableGated;
  // A Fork-3 row-scope Pattern-C query reads the @currentUser ambient (active).
  const _anyCurrentUserQuery = _currentUserAmbient && _patternCLoadDecls.some((d) => {
    const q = serverVarDeclLoadQuery(d) ?? "";
    return typeof q === "string" && q.includes("@currentUser");
  });
  /**
   * §52.6.5 Pattern C — the server-side expression a cell's mount load evaluates
   * (the `/__serverLoad/<var>` route and the SSR seed run the SAME one). A bare
   * `<x server> = ?{…}.get()` lowers its structured `sqlNode` through the §44
   * emitter. S465 — a tailed initializer (`?{…}.get().name`, `?{…}.all().length`)
   * is evaluated WHOLE, server-side, through the expression emitter (whose
   * `sql-ref` operand is the same §44 lowering): the route serves the tail's
   * value, never the row the query produced.
   */
  const _patternCLoadExpr = (decl: any): string => {
    const sqlNode = decl.sqlNode;
    if (sqlNode && sqlNode.kind === "sql") {
      return (serverRewriteEmitted(
        emitLogicNode(sqlNode, { boundary: "server", ...(_dbIdentAt(sqlNode) ? { dbVar: _dbIdentAt(sqlNode)! } : {}) }),
      ) ?? "").replace(/;\s*$/, "");
    }
    const dbVar = _dbIdentAt(decl);
    const expr = emitExprField(decl.initExpr, decl.init ?? "null", { mode: "server", ...(dbVar ? { dbVar } : {}) } as any);
    return `await (${serverRewriteEmitted(expr) ?? expr})`;
  };
  // Emit the §52 request-context authority infra (session store + enriched
  // middleware userId/role + the @currentUser resolver + the 401 serverload-auth
  // gate) whenever the app declares auth, OR a serverLoad route gates, OR a Fork-3
  // query reads @currentUser. A non-auth / non-server-authority page emits none.
  // §20.5 (S265, i29e) — the WRITE half. If any server-escalated fn calls the
  // `session` builtin (`session.set` / `session.destroy` / `session.get` / a
  // `session.userId|isAuth|role` read), the durable session store + read
  // middleware + write helpers MUST be present even when the page carries no
  // `auth=` (a login page mints a session before any guard exists). This forces
  // `_needsSessionInfra` exactly as an `@currentUser` server-authority query does.
  // gh357 — OR in the TEXT-level detector: a `session` reference that lives ONLY
  // inside a `?{}` SQL interpolation is carried as a string, structurally invisible
  // to `astUsesSessionBuiltin`'s member/index walk. Without this, an interpolation-
  // only `session` use emits ZERO session infra (no store, no cookie wrap, no
  // prologue binding) and the bare `session.userId` survives as a free var → HTTP
  // 500 ReferenceError on every authenticated call. Mirrors `astSqlQueryUsesCurrentUser`.
  const _anySessionBuiltin = astUsesSessionBuiltin(fileAST) || astSqlQueryUsesSession(fileAST);
  // §20.5 (i29e, S239 FIX 8) — only an app that actually ESTABLISHES a session
  // (`session.set` / `session.destroy`) gets the RULED-durable on-disk store; a
  // read-only-auth / `@currentUser` / serverLoad app that never writes keeps the
  // prior in-memory Map (no unrequested file / startup I/O / durability change).
  //
  // §20.5 (#282) — session-write is a PROGRAM property, not a per-unit one. The
  // store choice MUST be uniform across every server unit in one program: the
  // WRITE unit (a login page's `session.set`) mints a cookie the READ-only units'
  // middleware must resolve, and it can only do so if BOTH emit the SAME durable
  // path-keyed store (`__scrml_session_stores[_scrml_session_db_path]`). Computing
  // this per-unit made the login page emit the durable store while every read-only
  // page emitted a fresh in-memory Map on a differently-named global → readers
  // never saw the minted session (SPEC §20.5: the READ middleware and the WRITE
  // path SHALL consult the SAME durable store). The driver (codegen/index.ts)
  // pre-scans ALL compilation units and stashes the program-wide verdict here; the
  // per-unit fallback (`??`) preserves the legacy behavior for direct single-file
  // callers (unit tests) that never set the flag.
  const _programAnySessionWrite = (fileAST as any)._programAnySessionWrite;
  const _anySessionWrite = (typeof _programAnySessionWrite === "boolean")
    ? _programAnySessionWrite
    : astUsesSessionWrite(fileAST);
  // §20.5 / §52 Fork-3 — a plain server `function` (RPC or `function*` SSE) that
  // reads `@currentUser` needs the resolver exactly as a Pattern-C cell load does.
  // Without it the handler binds `_scrml_currentUser` to an unemitted
  // `_scrml_current_user`. (adopter report, S4 — first found for the `?{}` SQL shape.)
  // g-currentuser-plain-handler-dangling (S322): the SQL-only detector
  // (`astSqlQueryUsesCurrentUser`) missed a DIRECT read — `return { id: @currentUser.id }`
  // with no `?{}` — leaving the resolver unemitted for a no-auth/no-serverLoad app.
  // `astReadsCurrentUserAmbient` is the superset that also catches the ident read.
  const _anyFnCurrentUserQuery = _currentUserAmbient && fnNodes.some((f) => astReadsCurrentUserAmbient(f));
  // g-channel-auth-only-authcheck-dangling (S322) — a `<channel auth=>` WS-upgrade
  // guard calls `_scrml_auth_check(req)`, which calls `_scrml_session_middleware(req)`.
  // Without `_hasChannelAuth` here a channel-auth-only program (no `<program auth>`)
  // emitted neither the middleware NOR (below) the auth-check def → nested dangle.
  const _needsSessionInfra = !!authMiddlewareEntry || _anyServerLoadGates || _anyCurrentUserQuery || _anyFnCurrentUserQuery || _anySessionBuiltin || (_hasChannelAuth && _webAppShape);

  // §20.5.1 (S266, i29e B4a) — secure-cookie mode. DEFAULT TRUE → the session
  // cookie is named `__Host-scrml_sid` and is ALWAYS emitted `Secure`. The
  // `__Host-` prefix is a browser-enforced hardening: it forbids a Domain
  // attribute (we set none), REQUIRES Path=/ (we set it) and REQUIRES Secure —
  // so a network attacker cannot plant / overwrite the session cookie from a
  // sibling subdomain or over http. A Secure cookie still round-trips over
  // `http://localhost` (localhost is a secure context), so dev is unaffected.
  // `session-secure="false"` opts out (a conscious TLS-less deploy): plain
  // `scrml_sid`, no Secure. The value comes from the auth-middleware entry (auth
  // apps, threaded like sessionExpiry) OR — when there is no auth middleware (a
  // standalone login page / `auth="optional"` / session-only app) — the raw
  // `session-secure=` attribute on the `<program>` (preferred) or a `<page>` node.
  // `!== false` and `!== "false"` both default a missing / typo'd value to the
  // safe secure mode.
  // §20.5 / §20.5.1 (S433 fix-round, F1-1) — GENERALIZED from the `session-secure`-only
  // reader this used to be. `sessionExpiry` needs the IDENTICAL per-unit raw step and
  // did not have it, and the asymmetry was a live defect rather than a tidiness
  // question: with two `<program>` files in one compile, a unit that declares its OWN
  // `sessionExpiry` but carries no `auth=` has no auth-middleware entry, so resolution
  // skipped straight to the program-wide stash — which answers with the FIRST file
  // carrying the attribute. MEASURED before this fix: `aaa.scrml` declaring `30m` and
  // `zzz.scrml` declaring `7d` BOTH emitted `maxAge=1800`, order-insensitively, so
  // `zzz`'s own declaration was governed by its sibling's. The control in the same
  // measurement was the cookie name, which came out correct per unit precisely
  // because `session-secure` already had this step. Two readers, one shape.
  // ⛔ MOVED, NOT REWRITTEN (S436 round 4). The body of this reader, and the whole
  // three-step order it sat in, now live in `./session-config-resolve.ts` so the
  // driver can ASK the real resolver instead of re-deriving a fourth approximation
  // of it. Rounds 1-3 each mirrored this dispatch in `codegen/index.ts` and each
  // mirror was wrong somewhere new.
  // ⚑ The local `_readRawProgramAttr` shim that used to sit here is DELETED (round 4
  // review, F5). After both call sites moved to `_resolveSessionAttr` it had zero
  // callers while its own comment still claimed it "keeps the local call sites
  // reading the same as before" — a dead reader next to a live one is exactly what
  // makes "is there really only ONE resolution path?" hard to answer by reading.
  // There is one: `resolveUnitSessionAttr`, via `_resolveSessionAttr` below.
  // Resolve one attribute through the shared order AND record a fall-through, but
  // only from the session-infra emission path below — an attribute nobody emits is
  // not a conflict. See `_resolveSessionAttr` uses.
  const _resolveSessionAttr = (attr: SessionAttrName, stash: unknown, record: boolean) => {
    const r = resolveUnitSessionAttr(attr, authMiddlewareEntry, getNodes(fileAST), stash);
    if (record && r.source === "stash") recordUnattributableSessionUnit(filePath, attr);
    return r;
  };
  // §20.5.1 (S433) — THE COOKIE NAME IS A PROGRAM FACT TOO, and this was the third
  // member of the per-unit/per-program class found while probing the store-keying
  // defect (measured on a two-unit program: `<program session-secure="false">`
  // emitted `scrml_sid` on the program unit and `__Host-scrml_sid` on the separate
  // minting unit). It is the WORST of the three, because it defeats the store fix on
  // its own: `_scrml_read_session_id`'s regex is compile-time specialized to ONE
  // name, so the writer set `scrml_sid` while the reader matched `__Host-scrml_sid`
  // and the session was unresolvable even with a single shared store. Both earlier
  // sources are per-unit — `authMiddlewareEntry` is this unit's route-inference
  // output, `_readRawSessionSecure()` walks only THIS file's nodes — so a unit with
  // neither fell to the secure DEFAULT regardless of what the program declared.
  // The program-wide value the driver pre-scanned is consulted LAST.
  //
  // ⛔ THIS FALLBACK IS NOT "STRICTLY ADDITIVE" (S436 correction). The comment here
  // used to claim it was — "it is reached only where the answer today is 'nothing
  // declared → default secure'" — and that sentence names exactly the case it
  // breaks. `session-secure="false"` is the ONLY value that changes anything, so the
  // only reachable effect of this fallback is to turn a secure default into a weaker
  // one. It is additive in the DOWNGRADE direction, which is the direction that
  // needed the scrutiny. MEASURED on `c46ebbf8`: a program declaring neither
  // attribute emitted `__Host-scrml_sid` alone and plain `scrml_sid` when an
  // unrelated `<program session-secure="false">` shared its compile set — zero hard
  // errors, identical diagnostics, both input orders. `_programSessionSecure` is
  // therefore now stamped ONLY for a single-`<program>` compile set (see the guarded
  // pre-scan in codegen/index.ts); with 2+ declarations it arrives `undefined` and
  // this expression falls to the secure default, as if the unit were compiled alone.
  // The genuine multi-unit single-program case (#282 / S433) is unchanged.
  //
  // The three steps now run in `session-config-resolve.ts`. `record` is gated on
  // `_needsSessionInfra && _webAppShape` — the same condition that decides whether
  // the middleware below is emitted at all — so a unit that never mints or reads a
  // cookie is never reported as unattributable (review finding F-B). The cookie NAME
  // is computed unconditionally because non-session code paths below still reference
  // it; only the RECORDING is gated.
  const _sessionSecureSetting = _resolveSessionAttr(
    "session-secure",
    (fileAST as any)._programSessionSecure,
    _needsSessionInfra && _webAppShape,
  ).value;
  const _secureCookieMode = _sessionSecureSetting !== false && _sessionSecureSetting !== "false";
  const _sessionCookieName = _secureCookieMode ? "__Host-scrml_sid" : "scrml_sid";

  // §61.6 — an `<endpoint>` emits a server route-handler directly (bypassing the
  // function-route path), so the emission gate must fire on a file that has an
  // `<endpoint>` even when it has NO developer-authored server fns (mirror of the
  // Tier-1 / Pattern-C server-authority gates above). Collected ONCE here and
  // reused by the endpoint-handler emit block after the function-handler loop.
  const _endpointDecls = collectEndpointDecls(getNodes(fileAST));
  const _hasEndpointDecls = _endpointDecls.length > 0;
  // §39.2.1 / §61.7 (ruling:user-voice-scrml.md-S479 "program `cors=` does not
  // cover `<endpoint>` routes; per-endpoint `cors=`") — the endpoints this module
  // MOUNTS (the same skip rules as the handler loop below: a resolved `accepts=`
  // enum, a path and a method), each with its own `cors=` origin or null.
  const _servedEndpoints = servedEndpointCorsRows(fileAST);
  const _hasServedEndpoints = _servedEndpoints.length > 0;
  // ... and the endpoints the whole APP mounts (`appEndpointCors`, stashed by
  // codegen/index.ts): the program-level CORS stage reads these to leave every
  // endpoint route alone — including one declared in another file — and an
  // endpoint path's preflight answers for every endpoint at that path. A file
  // with no app table (a §64 tool program, a direct emitter call) uses its own.
  const _appEpCors = (fileAST as Record<string, unknown>)[APP_ENDPOINT_CORS_KEY] as AppEndpointCors | null | undefined;
  const _epCorsRows: EndpointCorsRow[] = _appEpCors ? _appEpCors.rows : _servedEndpoints;
  const _hasEpCorsRows = _epCorsRows.length > 0;
  const _epCorsMaxAgeRaw: string | null = _appEpCors
    ? _appEpCors.corsMaxAge
    : (middlewareConfig ? ((middlewareConfig as { corsMaxAge?: string | null }).corsMaxAge ?? null) : null);

  if (
    serverFns.length === 0 &&
    !authMiddlewareEntry &&
    channelNodes.length === 0 &&
    !middlewareConfig &&
    !_scrml_handleNodeEarly &&
    !_needsMountHydrate &&
    !_hasServerAuthorityCells &&
    !_hasPatternCLoad &&
    !_hasEndpointDecls
  ) return "";

  const lines: string[] = [];
  lines.push("// Generated server route handlers");
  lines.push("// This file is compiler IR — not meant for direct consumption.");
  lines.push("");

  // Emit JS imports from use-decl and import-decl nodes (§40).
  // Local .scrml imports are rewritten to .server.js (compiled server output);
  // mirrors emit-client.ts handling but targets server-side artefacts. scrml:
  // and vendor: prefixed imports pass through unchanged — they are valid Bun
  // module specifiers handled by rewriteStdlibImports() / Bun's vendor resolution.
  //
  // Task #17 (S85): cross-file channel imports (kebab-named, string-literal
  // form in source — `import { "dispatch-board" as alias } from '...'`) are
  // filtered out via `filterChannelImportSpecifiers`. Channels are inlined
  // by CHX at the consumer site, not resolved via ES module bindings, so
  // emitting a JS import for them either produces a SyntaxError (bare kebab)
  // or a module-link error (no matching export on the channel-file side).
  // g-pure-module-server-emit (S207): server-import tree-shaking. A LOCAL
  // `.scrml` import is rewritten to `<mod>.server.js`, but that file is only
  // emitted when the imported MODULE has its own server content (server fns,
  // auth, channels, server-authority cells). A PURE-helper module (types +
  // pure `fn`s, no `?{}`) imported for CLIENT-side use only emits NO
  // `.server.js`, yet the unconditional `import { ... } from "<mod>.server.js"`
  // here dangles → the whole server bundle throws `Cannot find module` at
  // RUNTIME (green compile; node --check passes — a missing FILE, not a syntax
  // error). The two-sided gating (per-module `.server.js` emission vs the
  // consumer's unconditional import) disagree for a client-only-used module.
  //
  // Fix: DEFER local-`.scrml` named imports and prune them by ACTUAL server-
  // body usage. After the full server body is assembled below, a specifier is
  // kept only if its local name is referenced in the emitted JS; an import line
  // whose every specifier is unused (the bug case) is dropped entirely. Client/
  // server both emit ALL named specifiers incl. erased TYPE imports — usage-
  // pruning is also the only correct way to keep a `.server.js` import from
  // referencing a type that has no runtime (server) export. `scrml:`/vendor:
  // imports always resolve (stdlib shims / Bun vendor resolution) and default
  // imports are left as-is — both are emitted inline here, unchanged.
  const allImports: any[] = fileAST?.ast?.imports ?? fileAST?.imports ?? [];
  const deferredLocalImports: Array<{ jsSource: string; specs: Array<{ imported: string; local: string }> }> = [];
  let _localImportSentinelIdx = -1;
  for (const stmt of allImports) {
    if ((stmt.kind === "import-decl" || stmt.kind === "use-decl") && stmt.source && stmt.names?.length > 0) {
      let jsSource: string = stmt.source;
      const isLocalScrml = jsSource.endsWith(".scrml");
      if (isLocalScrml) {
        // D-4: NOT a bare extension swap — the dist tree strips a leading
        // `pages/` segment (§47.9.5), so the specifier must be re-based into
        // dist space or it overshoots by that segment and dangles at runtime.
        // See `distRelativeServerSpecifier` above. The deferred/S207 prune pass
        // reuses this same `jsSource`, so it is corrected there too.
        jsSource = distRelativeServerSpecifier(jsSource, filePath, (fileAST as any)?._outputBaseDir);
      }
      if (stmt.isDefault) {
        // Default imports cannot be channel bindings (channels are always
        // named-export style). Emit unchanged.
        const names: string = stmt.names.join(", ");
        lines.push(`import ${names} from ${JSON.stringify(jsSource)};`);
        continue;
      }
      const kept = filterChannelImportSpecifiers(stmt, filePath, ctxForCache?.exportRegistry ?? null);
      if (kept.length === 0) continue; // All specifiers are channels — skip emit entirely.
      if (isLocalScrml) {
        // Defer: emit at the sentinel after usage is known (see prune pass below).
        if (_localImportSentinelIdx === -1) {
          _localImportSentinelIdx = lines.length;
          lines.push(LOCAL_SERVER_IMPORT_SENTINEL);
        }
        deferredLocalImports.push({
          jsSource,
          specs: kept.map((s) => ({ imported: s.imported, local: s.local })),
        });
        continue;
      }
      const names = kept.map((s) => (s.imported === s.local ? s.imported : `${s.imported} as ${s.local}`)).join(", ");
      lines.push(`import { ${names} } from ${JSON.stringify(jsSource)};`);
    }
  }
  lines.push("");

  // §52 (S233) — request-context authority infra (server-load-request-context-
  // authority). Emits the server-side session store, the enriched session
  // middleware (now resolving userId + role, §20.5 impl-gap #2), the @currentUser
  // ambient resolver, and the Fork-4 401 serverload-auth gate. Gated on
  // `_needsSessionInfra` so a non-auth / non-server-authority page emits none of
  // it (byte-identical). The store is process-global (one session store shared
  // across every emitted server route, so a login on one route is visible to a
  // serverLoad on another).
  // Fork 2A: cookie-session infra is WEB-APP-ONLY and UNIFORMLY ABSENT in headless
  // shape (`&& _webAppShape`). A `kind="tool" serve=` listener-owning program has
  // no cookie `scrml_sid` / ambient credential — its auth story is BEARER (Forks
  // 5/6, a later unit), NOT cookie-session. So in headless there is NO session
  // store / middleware / @currentUser resolver / serverLoad-401 gate, AND (in
  // lockstep) no reference to them: the route-handler auth-check + per-route CSRF +
  // SSR CSRF-meta call sites are `_webAppShape`-gated below, and the §38 channel WS
  // upgrade's cookie-auth reference is gated off via the `_webAppShape` flag passed
  // to `emitChannelServerJs`. Headless routes/channels carry NO auth guard until
  // the bearer unit lands (recorded as a deferred gap in progress.md).
  if (_needsSessionInfra && _webAppShape) {
    // §40.2 / §39.2.3 — with `<program auth=>` + `csrf="auto"` the CSRF token is
    // a SESSION-BOUND SYNCHRONIZER token (not the no-auth double-submit cookie).
    // When csrf is auto the middleware mints + surfaces it (see below); otherwise
    // the middleware is byte-identical to a non-CSRF session-infra app.
    const _csrfAuto = authMiddlewareEntry?.csrf === "auto";
    // §20.5 (S433) — the compile-time `../` ascent from THIS unit's emitted
    // directory to the dist root, so every unit of one program keys the durable
    // session store on the SAME path. See `distRootAscentOf`.
    const _sessionStoreDistAscent = distRootAscentOf(filePath, (fileAST as any)._outputBaseDir);
    // §20.5 (S265, i29e) — session cookie Max-Age + durable-store TTL, in seconds.
    //
    // §20.5 (S433, g-program-sessionexpiry-inert-on-separate-login-unit; operator
    // ruling S385 B5 = "(a) PROPAGATE the program setting to the minting unit") —
    // `authMiddlewareEntry` is this unit's OWN route-inference output, and a minting
    // unit carries none (a login page declares no `auth=`; the guard it feeds lives
    // on another unit). So `<program sessionExpiry="7d">` silently yielded a 1h
    // cookie on exactly the unit that MINTS it — measured: the `<program>` unit
    // emitted `604800`, the login unit `3600`. The fallback consults the PROGRAM-wide
    // value the driver pre-scanned (`_programSessionExpiry`). Additive for a unit
    // with its own entry — those are byte-identical — but see the S436 note below:
    // "additive" was never a safety argument, it just says the fallback is last.
    //
    // ⛔ THREE STEPS, NOT TWO (S433 fix-round, F1-1) — and the middle one is the fix.
    // The per-unit RAW read must come BEFORE the program-wide stash, exactly as
    // `session-secure` already did, because `_programSessionExpiry` answers with the
    // FIRST file in the compile set carrying the attribute. Without this step, a unit
    // declaring its own `<program sessionExpiry=>` but no `auth=` (so: no
    // auth-middleware entry) had its declaration governed by a SIBLING program's.
    // MEASURED before the fix: `aaa.scrml` (`30m`) and `zzz.scrml` (`7d`) both emitted
    // `maxAge=1800`, in BOTH input orders. That is a worse failure to read than the
    // original defect — "your own declaration is inert" became "another program's
    // declaration governs you" — so the middle step is not optional politeness.
    //
    // ⛔ AND THE MIDDLE STEP WAS NOT ENOUGH (S436). It rescues a unit that declares
    // its OWN `<program sessionExpiry=>`; it does nothing for a unit that declares
    // NEITHER attribute, which still inherited the first sibling program's value.
    // MEASURED on `c46ebbf8`: `<program auth="optional" csrf="off">` compiled alone
    // emitted 3600 and, beside `<program … sessionExpiry="7d">`, emitted 604800 —
    // both input orders, zero hard errors. Same mechanism as the `session-secure`
    // downgrade above, so the SAME guard fixes it: `_programSessionExpiry` is now
    // stamped only for a single-`<program>` compile set, and arrives `null` when 2+
    // programs share one. See the guarded pre-scan in codegen/index.ts.
    // The three steps now run in `session-config-resolve.ts` (S436 round 4). This
    // whole block is already inside `if (_needsSessionInfra && _webAppShape)`, so a
    // fall-through here is a REAL one — the unit genuinely emits a session cookie it
    // cannot attribute to a `<program>` — and is recorded unconditionally.
    const _sessionMaxAgeSec = parseSessionExpirySeconds(
      (_resolveSessionAttr(
        "sessionExpiry",
        (fileAST as any)._programSessionExpiry,
        true,
      ).value as string | null | undefined) ?? null,
    );
    lines.push("// --- §52 / §20.5 Session store + request-context middleware (compiler-generated) ---");
    if (_anySessionWrite) {
      // §20.5 (S265, i29e) — the RULED-durable session store (emitted ONLY for an
      // app that establishes a session — S239 FIX 8). Backs both the READ side
      // (this middleware) and the WRITE side (`_scrml_session_begin/commit`) with a
      // SQLite-backed KV keyed by `scrml_sid`, so a login on one request is visible
      // to `@currentUser` on the next — AND survives a process restart (Peter's
      // always-on Pi: an in-memory Map logged everyone out on every restart).
      // Mirrors `stdlib/store.js:createSessionStore` (namespace "session", JSON
      // values, `expires_at` TTL) but INLINED — the self-contained pattern the
      // §19.9.6 idempotency shadow-table + the other `_scrml_*` runtime helpers use
      // (a compiler-INJECTED import is not seen by the stdlib bundler). `bun:sqlite`
      // is SYNCHRONOUS, so the middleware stays sync.
      //
      // S239 FIX 9 — the store path is resolved DETERMINISTICALLY beside the
      // emitted server bundle (`import.meta.dir`), NOT the launch CWD (which
      // "vanishes"/collides). Cached per-PATH on `globalThis.__scrml_session_stores`
      // so two distinct apps in one process (e.g. the test runner) never bleed
      // sessions through a single shared handle. NOTE: the store sits beside the
      // build output — a REBUILD re-creates it (a deploy logs users out); a
      // RESTART reuses it (the durability that matters). A `session-store=`
      // attribute to point it at a data dir is a follow-up (SPEC §20.5).
      //
      // §20.5 (S433, g-session-store-keyed-per-compilation-unit-not-per-program) —
      // the base is the DIST ROOT, not this unit's own directory, and it is reached
      // by a COMPILE-TIME ascent (`distRootAscentOf`). `import.meta.dir` is a
      // PER-MODULE fact; the store is normatively PER-PROGRAM (§20.5: "the READ
      // middleware and the WRITE path SHALL consult the SAME durable store"). A
      // nested page emits to `dist/admin/`, so the old per-unit base opened a SECOND
      // `.scrml-sessions.db` and `session.isAuth` read false forever after a
      // successful login — HTTP 200, zero diagnostics.
      //
      // AND THE KEY IS NOW NORMALIZED, WHICH IS A SECOND FIX IN THE SAME LINE. The
      // old expression CONCATENATED a literal `/` onto `import.meta.dir`, so on
      // Windows the cache key came out MIXED-SEPARATOR (`C:\…\dist/.scrml-sessions.db`)
      // and no consumer computing the same path with `path.join` — every test that
      // reaches into `globalThis.__scrml_session_stores` does — could ever find it.
      // `path.resolve` yields the platform-native normal form, so the emitted key and
      // a `join(distRoot, ".scrml-sessions.db")` key are the SAME string. That
      // mismatch is why `session-secure-b4b5-roundtrip.test.js`'s `B5 runtime guard`
      // case died at its SETUP assertion on Windows while passing on Linux CI — its
      // CSRF-pinning assertion never executed. A path key must be compared in ONE
      // normal form; string concatenation cannot promise that.
      lines.push('import { resolve as _scrmlSessionPathResolve } from "node:path";');
      lines.push('import { Database as _ScrmlSessionDatabase } from "bun:sqlite";');
      lines.push(
        `const _scrml_session_db_path = _scrmlSessionPathResolve(` +
        `(import.meta && import.meta.dir) ? import.meta.dir : ".", ` +
        `${JSON.stringify(_sessionStoreDistAscent)}, ".scrml-sessions.db");`,
      );
      // The store declaration is ONE shared constant: the §14.8.9 provenance flow
      // recognizes it by its exact text and models it by summary (session-store-emit.ts).
      // It carries the #1234 WAL + busy_timeout pragmas (rationale beside the lines there).
      for (const l of SESSION_STORE_SQLITE_LINES) lines.push(l);
    } else {
      // S239 FIX 8 — no `session.set`/`.destroy` in this app: keep the prior
      // in-memory read-only store (byte-identical to the pre-i29e read-side infra).
      lines.push(SESSION_STORE_MEMORY_LINE);
    }
    lines.push(`const _scrml_session_max_age = ${_sessionMaxAgeSec};`);
    lines.push("");
    // S239 FIX 3 — is this request already secure (https) or plain-http localhost
    // dev? In OPT-OUT mode (`session-secure="false"`) this drives the `Secure`
    // cookie attribute: on for https / non-local, carved out for http-on-loopback
    // so `http://localhost` dev round-trips. In SECURE mode (the default, B4a) the
    // session cookie is ALWAYS `Secure` (a `__Host-` cookie requires it), so this
    // helper does NOT gate the session cookie's Secure — it remains emitted for the
    // opt-out path and (in secure mode) as the shape the B4b non-https warn reuses.
    lines.push("function _scrml_is_secure_req(req) {");
    lines.push("  try {");
    lines.push("    const _u = new _scrml_g.URL(req.url);");
    lines.push("    const _proto = (req.headers.get('x-forwarded-proto') || _u.protocol.replace(':','')).toLowerCase();");
    lines.push("    const _host = _u.hostname;");
    lines.push("    const _isLocal = _host === 'localhost' || _host === '127.0.0.1' || _host === '::1' || _host === '';");
    lines.push("    if (_proto === 'https') return true;");
    lines.push("    return !_isLocal;");
    lines.push("  } catch { return true; }");
    lines.push("}");
    lines.push("");
    // §20.5.1 (S266, i29e B4a) — resolve the session id from the MODE-APPROPRIATE
    // cookie name ONLY (compile-time known via `_secureCookieMode`). Reading the
    // OTHER name is a security hole, NOT a convenience: in secure mode the server
    // sets `__Host-scrml_sid` (a sibling subdomain cannot set a `__Host-` cookie),
    // but ALSO accepting a plain `scrml_sid` would let a subdomain-tossed
    // `scrml_sid=<attacker's authed sid>` force-authenticate a fresh visitor (no
    // `__Host-` cookie yet) into the ATTACKER's session — the exact cookie-tossing /
    // fixation vector `__Host-` exists to close. A `session-secure=` flip is a
    // deliberate config change that renames (and thus invalidates) the cookie
    // anyway, so cross-name read tolerance buys nothing. Boundary-anchored (B1
    // fixation defense: a prefixed / value-embedded `…<name>=` cannot masquerade).
    lines.push("function _scrml_read_session_id(cookieHeader) {");
    lines.push(`  return cookieHeader.match(/(?:^|;\\s*)${_sessionCookieName}=([^;]+)/)?.[1] || null;`);
    lines.push("}");
    lines.push("");
    if (_secureCookieMode) {
      // §20.5.1 (S266, i29e B4b) — the compiler cannot know the deploy host, so
      // the "Secure cookie over bare http will be rejected" case is a RUNTIME
      // warning (once per process). It fires only when the request is non-https
      // AND non-local — exactly the config where the browser silently drops the
      // `__Host-`/Secure session cookie and login appears to fail. Front with TLS
      // or set `session-secure="false"` to run without Secure (insecure).
      lines.push("let _scrml_insecure_cookie_warned = false;");
      lines.push("function _scrml_warn_insecure_cookie(req) {");
      lines.push("  if (_scrml_insecure_cookie_warned) return;");
      lines.push("  try {");
      lines.push("    const _u = new _scrml_g.URL(req.url);");
      lines.push("    const _proto = (req.headers.get('x-forwarded-proto') || _u.protocol.replace(':','')).toLowerCase();");
      lines.push("    const _host = _u.hostname;");
      lines.push("    const _isLocal = _host === 'localhost' || _host === '127.0.0.1' || _host === '::1' || _host === '';");
      lines.push("    if (_proto !== 'https' && !_isLocal) {");
      lines.push("      _scrml_insecure_cookie_warned = true;");
      lines.push("      _scrml_g.console.warn(\"scrml: session cookie set Secure over http on a non-local host — the browser will reject it. Front with TLS, or set `session-secure=false` to run without Secure (insecure).\");");
      lines.push("    }");
      lines.push("  } catch {}");
      lines.push("}");
      lines.push("");
    }
    lines.push("function _scrml_session_middleware(req) {");
    lines.push("  const cookieHeader = req.headers.get('Cookie') || '';");
    // B1 (S266) — name-anchored parse; B4a (S266) — resolve either cookie name
    // (`__Host-scrml_sid` secure-mode / `scrml_sid` opt-out) via the shared reader.
    lines.push("  const sessionId = _scrml_read_session_id(cookieHeader);");
    lines.push("  const _rec = sessionId ? (_scrml_session_store.get(sessionId) || null) : null;");
    if (_csrfAuto) {
      // §40.2 session-bound synchronizer token. Per §39.2.3 the compiler emits a
      // server-side function that "reads OR creates a CSRF token in the current
      // session" — so we mint it lazily on first read and PERSIST it back onto
      // the session-store record. `_scrml_validate_csrf` then has a stable,
      // session-bound value to compare the client's `X-CSRF-Token` against.
      // Anonymous requests (no `_rec`) carry no token and never reach the CSRF
      // gate (the `_scrml_auth_check` 302 short-circuits mutating routes first).
      // §20.5 (i29e) — durable store: `.get` returns a FRESH parsed object each
      // call, so a mutation must be written BACK to persist (unlike the old
      // in-memory Map, whose `.get` returned a live reference). Re-set with the
      // session TTL so the record's expiry is refreshed, keeping the synchronizer
      // token stable across requests (the client fetches it via the projection
      // then echoes it as `X-CSRF-Token`).
      lines.push("  if (_rec && !_rec.csrfToken) {");
      lines.push("    _rec.csrfToken = _scrml_generate_csrf();");
      lines.push("    _scrml_session_store.set(sessionId, _rec, _scrml_session_max_age);");
      lines.push("  }");
    }
    // userId / role resolve from the session store keyed by sessionId. Absence is
    // `null` (scrml `not`) — anon → null → SQL NULL → row-scope fails closed.
    // S239 FIX 2 — `isAuth` requires a REAL store record WITH a userId, NOT merely
    // a `scrml_sid` cookie. `!!sessionId` was an auth bypass: any attacker-chosen
    // cookie value (no record) read authed → sailed past `_scrml_auth_check` (302),
    // `_scrml_serverload_auth` (401), and every `@currentUser.isAuth` check.
    // Unified with the write-ctx `session.isAuth` getter (same rule).
    lines.push("  return {");
    lines.push("    sessionId,");
    lines.push("    isAuth: !!_rec && _rec.userId != null,");
    lines.push("    userId: _rec ? (_rec.userId ?? null) : null,");
    // B3 (S266) — gate `role` on a real authenticated identity (a userId). A
    // `session.set("role", …)` with NO userId mints an authless-but-role-bearing
    // record; reading `role` independent of `isAuth` violates the invariant
    // `role ⇒ authenticated`. Unified with the write-ctx `get role()` getter.
    lines.push("    role: (_rec && _rec.userId != null) ? (_rec.role ?? null) : null,");
    // §14.8.10 / §52.15.1 — the ambient tenant key. A preference-key session
    // scalar the app pins via `session.set("tenantId", …)`; `not` (null) when
    // unpinned. Server-resolved, never client-supplied (E-REACTIVE-003) — the
    // §14.8.10 tenant-row floor CONSUMES it (a null → zero rows, fail-closed).
    // Gated on `_tenantActive` so a non-tenant app is byte-identical (the
    // projection is inert without a tenant-scoped table to consume it).
    if (_tenantActive) {
      lines.push("    tenantId: _rec ? (_rec.tenantId ?? null) : null,");
    }
    if (_csrfAuto) {
      lines.push("    csrfToken: _rec ? (_rec.csrfToken ?? null) : null,");
    }
    lines.push("  };");
    lines.push("}");
    lines.push("");
    // §20.5 / §52 — the per-request `@currentUser` ambient identity cell. Reads
    // resolve to `_scrml_currentUser` (this object) bound at handler scope entry.
    lines.push("// --- §20.5 @currentUser ambient identity resolver ---");
    lines.push("function _scrml_current_user(req) {");
    lines.push("  const _s = _scrml_session_middleware(req);");
    // §14.8.10 — project the ambient tenant key ONLY for a tenant app (so a
    // non-tenant app's resolver is byte-identical to its pre-floor emission).
    lines.push(_tenantActive
      ? "  return { id: _s.userId, role: _s.role, isAuth: _s.isAuth, tenantId: _s.tenantId };"
      : "  return { id: _s.userId, role: _s.role, isAuth: _s.isAuth };");
    lines.push("}");
    lines.push("");
    // Fork-4 route gate for /__serverLoad data routes — 401 JSON (NOT a 302 page
    // redirect; the client IIFE + SSR pre-render want a status). Optionally role-
    // gated (4c → 403). Returns a Response to short-circuit, or null to admit.
    lines.push("// --- §52 Fork-4 serverLoad route gate (401 JSON, optional role) ---");
    lines.push("function _scrml_serverload_auth(req, requiredRole) {");
    lines.push("  const _cu = _scrml_current_user(req);");
    lines.push("  if (!_cu.isAuth) {");
    lines.push("    return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: \"unauthenticated\" }), {");
    lines.push("      status: 401,");
    lines.push("      headers: { \"Content-Type\": \"application/json\" },");
    lines.push("    });");
    lines.push("  }");
    lines.push("  if (requiredRole && _cu.role !== requiredRole) {");
    lines.push("    return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: \"forbidden\" }), {");
    lines.push("      status: 403,");
    lines.push("      headers: { \"Content-Type\": \"application/json\" },");
    lines.push("    });");
    lines.push("  }");
    lines.push("  return null;");
    lines.push("}");
    lines.push("");

    // §20.5 (S265, i29e) — the session WRITE half: per-request context + commit +
    // cookie wrapper. Emitted only when the app uses the `session` builtin.
    //
    // ⚠ SECURITY INVARIANT (S239 FIX 5): `session.set("userId", …)` MINTS an
    // AUTHENTICATED session — it performs NO credential check itself. Adopters
    // SHALL call it ONLY after verifying credentials (a password check, an OAuth
    // callback, …). A `session.set("userId", …)` on an unverified request is an
    // authentication bypass in the ADOPTER's code. (SPEC §20.5.1.)
    if (_anySessionBuiltin) {
      lines.push("// --- §20.5 session WRITE context: begin + commit + cookie wrapper (compiler-generated) ---");
      // `_scrml_session_begin(req)` loads the incoming session record into a mutable
      // per-request context bound on the Request as `_scrml_req._scrml_sess` by
      // `_scrml_session_cookie_wrap`. A server-fn body's `session.set` / `.destroy`
      // mutate it (coalescing to ONE record + ONE cookie); reads resolve from it.
      // `_changes` tracks ONLY the session.set writes (kept separate from the begin
      // snapshot) so commit can MERGE them onto the CURRENT stored record (S239
      // FIX 4 — preserving server-owned fields like a csrf token minted mid-body).
      lines.push("function _scrml_session_begin(req) {");
      lines.push("  const cookieHeader = req.headers.get('Cookie') || '';");
      // B1 (S266) — name-anchored parse; B4a (S266) — resolve either cookie name
      // (`__Host-scrml_sid` / `scrml_sid`) via the shared reader.
      lines.push("  const sid = _scrml_read_session_id(cookieHeader);");
      lines.push("  const rec = sid ? (_scrml_session_store.get(sid) || null) : null;");
      lines.push("  return {");
      lines.push("    sid,");
      lines.push("    _rec: rec ? { ...rec } : {},");
      lines.push("    _changes: {},");
      lines.push("    _dirty: false,");
      lines.push("    _destroy: false,");
      // S239-2 FIX A — sticky in-request "was destroyed" flag. `set()` clears the
      // final-state `_destroy` (last-write-wins for the destroy-vs-establish
      // verdict) but NOT `_reset` — so the commit knows a destroy happened and must
      // NOT inherit ANY field of the destroyed principal (role-bleed defense).
      lines.push("    _reset: false,");
      lines.push("    get userId() { return this._rec.userId ?? null; },");
      // B3 (S266) — gate `role` on a real authenticated identity (a userId), so a
      // `session.set("role", …)` without a userId does not read a role independent
      // of `isAuth` (invariant `role ⇒ authenticated`). Mirrors the read-middleware.
      lines.push("    get role() { return this._rec.userId != null ? (this._rec.role ?? null) : null; },");
      // S239 FIX 2 (unify) — same rule as the middleware: a record with a userId.
      lines.push("    get isAuth() { return this._rec.userId != null && !this._destroy; },");
      // S239 FIX 7 — `set` clears `_destroy` so a `destroy(); set()` sequence
      // establishes (last write by call order wins).
      // B5 (S266) — reserved-key guard: `csrfToken` is a COMPILER-OWNED session
      // field (the §40.2 server-authoritative synchronizer token the middleware
      // mints + persists). A `session.set("csrfToken", <attacker-known>)` — the
      // classic mass-assignment vector — would let a caller pin the CSRF token to
      // a value it already knows, defeating the double-submit / synchronizer check.
      // Refuse the write (no-op) so the middleware-minted token is the only one that
      // ever gates. Load-bearing because the mass-assign key can be DYNAMIC
      // (`session.set(userKey, v)`), which the compile-time literal check misses.
      // `userId`/`role` stay writable — they ARE the login primitive.
      lines.push("    set(key, value) { if (key === \"csrfToken\") return; this._rec[key] = value; this._changes[key] = value; this._dirty = true; this._destroy = false; },");
      // §20.5 `session.get(key)` is an OWN-PROPERTY read of the session record.
      //
      // S325 (Unit 2): this was `this._rec[key] ?? null`, an ordinary property
      // read — so it resolved up `Object.prototype` for any key the record does
      // not carry. MEASURED on the emitted helper: `.get("__proto__")` returned
      // `Object.prototype`, and `.get("constructor")` / `.get("toString")` /
      // `.get("hasOwnProperty")` / `.get("valueOf")` / `.get("isPrototypeOf")`
      // each returned a FUNCTION. `_rec` is `{ ...rec }` — a plain object — so
      // the whole `Object.prototype` surface was reachable. This is not cosmetic:
      // `key` can be request-controlled (`session.get(k)` / the dynamic-key
      // `session[k]` form, which the `_scrml_session_bind` Proxy routes here),
      // and a function value flowing into a `?{ … ${session.get(k)} … }` bind is
      // an HTTP 500 SQL TypeError reachable from a request parameter.
      //
      // `Object.hasOwn` (not `this._rec.hasOwnProperty(key)`) is load-bearing:
      // a session record is built from `session.set` writes, so `_rec` can carry
      // an OWN key literally named `hasOwnProperty`, which would shadow the
      // method and break the guard on the one record that attacks it.
      //
      // Scope: this closes the PROTOTYPE-CHAIN read only. A read of a real own
      // key of `_rec` is unchanged — including the compiler-owned §40.2
      // `csrfToken`, which is an own property and still readable here. That is
      // `g-session-get-reserved-key-read-disclosure` (HIGH, open, routed to
      // bryan): a reserved-key READ policy is a language-surface ruling, and is
      // deliberately NOT decided here.
      lines.push("    get(key) { return _scrml_g.Object.hasOwn(this._rec, key) ? (this._rec[key] ?? null) : null; },");
      // S239-2 FIX A — a REAL in-request clear: wipe the working record AND the
      // pending changes so a subsequent `set()` builds a CLEAN session inheriting
      // none of the prior principal's fields. `_reset` stays sticky.
      lines.push("    destroy() { this._destroy = true; this._dirty = false; this._rec = {}; this._changes = {}; this._reset = true; },");
      lines.push("  };");
      lines.push("}");
      lines.push("");
      lines.push("function _scrml_session_commit(sess, secure) {");
      // B4a (S266) — in secure mode the `__Host-` cookie is ALWAYS `Secure` (the
      // prefix requires it); in opt-out mode Secure follows `_scrml_is_secure_req`.
      lines.push(_secureCookieMode
        ? "  const _sec = '; Secure';"
        : "  const _sec = secure ? '; Secure' : '';");
      lines.push("  if (sess._destroy) {");
      lines.push("    if (sess.sid) _scrml_session_store.delete(sess.sid);");
      lines.push(`    return '${_sessionCookieName}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax' + _sec;`);
      lines.push("  }");
      lines.push("  if (sess._dirty) {");
      // S239-2 FIX B — rotate the sid + delete the old record ONLY on an
      // IDENTITY-establishing write (SPEC §20.5: rotate "on every identity-
      // establishing write"). Identity = a `userId` in this request's changes, OR a
      // `destroy()` happened this request (a re-established session). A same-identity
      // preference-only `session.set` updates IN PLACE under the SAME sid, so a
      // concurrent/in-flight request holding that sid is NOT silently logged out.
      lines.push("    const _identityWrite = _scrml_g.Object.prototype.hasOwnProperty.call(sess._changes, 'userId') || sess._reset;");
      lines.push("    if (_identityWrite) {");
      // S239 FIX 1 (fixation) + S239-2 FIX A (role-bleed): the new record is built
      // from THIS request's `session.set` changes ALONE — NEVER merged with the old
      // (or destroyed) principal's stored record, so a switch-user / re-login
      // inherits none of the prior identity's fields (role especially). Fresh sid;
      // the old record is deleted so a planted/leaked sid is not resurrectable.
      lines.push("      const _newSid = _scrml_g.crypto.randomUUID();");
      lines.push("      _scrml_session_store.set(_newSid, { ...sess._changes }, _scrml_session_max_age);");
      lines.push("      if (sess.sid && sess.sid !== _newSid) _scrml_session_store.delete(sess.sid);");
      lines.push(`      return \`${_sessionCookieName}=\${_newSid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=\${_scrml_session_max_age}\` + _sec;`);
      lines.push("    }");
      // Same-identity, preference-only update — in place under the SAME sid (mint
      // only if there is no live record under the incoming sid; never write under an
      // attacker-suppliable sid with no record). S239 FIX 4 — merge onto the current
      // stored record so server-owned fields (a mid-body-minted csrf token) + the
      // existing userId/role survive.
      lines.push("    const _existing = sess.sid ? _scrml_session_store.get(sess.sid) : null;");
      lines.push("    const _sid = _existing ? sess.sid : _scrml_g.crypto.randomUUID();");
      lines.push("    const _merged = { ...(_existing || {}), ...sess._changes };");
      lines.push("    _scrml_session_store.set(_sid, _merged, _scrml_session_max_age);");
      lines.push(`    return \`${_sessionCookieName}=\${_sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=\${_scrml_session_max_age}\` + _sec;`);
      lines.push("  }");
      lines.push("  return null;");
      lines.push("}");
      lines.push("");
      lines.push("function _scrml_session_cookie_wrap(inner) {");
      lines.push("  return async function (_scrml_req) {");
      lines.push("    const _sess = (_scrml_req._scrml_sess = _scrml_session_begin(_scrml_req));");
      lines.push("    const _resp = await inner(_scrml_req);");
      lines.push("    const _ck = _scrml_session_commit(_sess, _scrml_is_secure_req(_scrml_req));");
      lines.push("    if (_ck && _resp && _resp.headers && typeof _resp.headers.append === 'function') {");
      if (_secureCookieMode) {
        // B4b (S266) — a Secure session cookie set over bare http on a non-local
        // host will be silently rejected; warn once so the deploy is diagnosable.
        lines.push("      _scrml_warn_insecure_cookie(_scrml_req);");
      }
      lines.push("      _resp.headers.append('Set-Cookie', _ck);");
      lines.push("    }");
      lines.push("    return _resp;");
      lines.push("  };");
      lines.push("}");
      lines.push("");

      // §20.5 (gh357) — the handler-prologue `session` binding factory. A bare
      // `session.<name>` / `session[<expr>]` that survives into EMITTED text (a
      // `?{}` SQL interpolation is carried as a string, never reaching the AST
      // lowering in emit-expr) needs an in-scope `session` to resolve against, or
      // it is a free variable → HTTP 500 ReferenceError. The binding MUST be a
      // Proxy, NOT `const session = _scrml_req._scrml_sess`:
      //
      //   `_scrml_req._scrml_sess` is an accessor object (emit-server session
      //   context): getters `userId`/`role`/`isAuth`, methods `get`/`set`/`destroy`,
      //   and RAW own-properties `sid`/`_rec`/`_changes`/… where `_rec` holds the
      //   full stored record INCLUDING the §40.2 `csrfToken`. A raw bind turns the
      //   dynamic-key form `session[k]` into a RAW property read at the wrong level:
      //   `session["sid"]` would disclose the live session id and `session["_rec"]`
      //   the whole record + CSRF token at HTTP 200 — a confidentiality break, the
      //   exact defeat of the §40.2 synchronizer-token defense the compiler owns.
      //   And `session[customKey]` would read `undefined` (raw own-prop miss)
      //   instead of the record value the AST lowering routes through `.get()`.
      //
      // The Proxy preserves BOTH accessor shapes so the bare binding AGREES with
      // the AST lowering (which is KEPT — three security gates match the literal
      // `_scrml_req._scrml_sess.` and retiring it for a bare bind blinds them):
      //   - `session.userId|role|isAuth`      → the getter (reads `_rec` via `this`)
      //   - `session.set|get|destroy(…)`      → the bound method
      //   - every OTHER key (`.customKey` / `[expr]`) → `.get(key)` → `_rec[key] ?? null`
      // `Reflect.get(t, k, t)` (receiver = the TARGET) is load-bearing: the getters
      // read `this._rec`; a Proxy receiver would re-enter the trap on `_rec`
      // (→ `t.get("_rec")` → null → TypeError). Symbol keys pass through untouched.
      // `set` returns false so an assignment THROUGH the binding is a loud
      // strict-mode TypeError, never a silent shadow write to the session object.
      lines.push("function _scrml_session_bind(_s) {");
      lines.push("  return new _scrml_g.Proxy(_s, {");
      lines.push("    get(t, k) {");
      lines.push("      if (typeof k === 'symbol') return _scrml_g.Reflect.get(t, k, t);");
      lines.push("      if (k === 'userId' || k === 'role' || k === 'isAuth') return _scrml_g.Reflect.get(t, k, t);");
      lines.push("      if (k === 'set' || k === 'get' || k === 'destroy') return _scrml_g.Reflect.get(t, k, t).bind(t);");
      lines.push("      return t.get(k);");
      lines.push("    },");
      lines.push("    set() { return false; },");
      lines.push("  });");
      lines.push("}");
      lines.push("");
    }
  }

  // Session/auth middleware (Option C hybrid) — the page-navigation 302 gate, CSRF
  // helpers, and session.destroy() + §20.5 session-projection HTTP routes. The
  // session MIDDLEWARE + store live in the §52 infra block above.
  // Fork 2A: web-app-only cookie-session machinery — UNIFORMLY ABSENT in headless
  // shape (`&& _webAppShape`). No `_scrml_auth_check`, no `_scrml_generate/validate_csrf`,
  // and NO reserved `_scrml_session_destroy` / `_scrml_session_projection` HTTP
  // routes leak into a headless `routes` array. Headless auth is bearer (later unit).
  if (authMiddlewareEntry && _webAppShape) {
    const { loginRedirect, csrf } = authMiddlewareEntry;
    // §20.5 (S438) — through the ONE resolver, never `authMiddlewareEntry.sessionExpiry`
    // directly: an auto-escalated / `<page auth="required">` entry carries no expiry
    // of its own (route-inference Step 8b), so a direct read emitted `undefined`
    // where the program's declared value governs the cookie's Max-Age. Same call as
    // the Max-Age computation above (not recorded again — that one records); the
    // `"1h"` is the §20.5 language default `parseSessionExpirySeconds` also lands on.
    const sessionExpiry =
      (_resolveSessionAttr("sessionExpiry", (fileAST as any)._programSessionExpiry, false).value as
        | string
        | null
        | undefined) ?? "1h";

    lines.push("// --- Session expiry (compiler-generated) ---");
    lines.push(`const _scrml_session_expiry = ${JSON.stringify(sessionExpiry)};`);
    lines.push("");

    lines.push("// --- Auth check middleware ---");
    lines.push(`function _scrml_auth_check(req) {`);
    lines.push(`  const session = _scrml_session_middleware(req);`);
    lines.push(`  if (!session.isAuth) {`);
    lines.push(`    return new _scrml_g.Response(null, {`);
    lines.push(`      status: 302,`);
    lines.push(`      headers: { Location: ${JSON.stringify(loginRedirect)} },`);
    lines.push(`    });`);
    lines.push(`  }`);
    lines.push(`  return null;`);
    lines.push(`}`);
    lines.push("");

    // §52.13 — `auth="required"` gates EVERY request to this scope, including the
    // request for the page's own statically-rendered document. The per-route auth
    // check above only guards server FUNCTIONS; the document is served by the
    // build's `_server.js` static-file dispatch, which has no auth context. Export
    // a guard the entry generator mounts in front of THIS module's served .html so
    // an unauthenticated GET for the document redirects to loginRedirect (302)
    // instead of leaking the rendered markup at 200
    // (g-auth-required-does-not-protect-the-served-html-document).
    lines.push("// --- §52.13 protected-document guard (mounted by _server.js static dispatch) ---");
    lines.push("export const _scrml_protected_document = { guard: (req) => _scrml_auth_check(req) };");
    lines.push("");

    if (csrf === "auto") {
      lines.push("// --- CSRF token generation and validation ---");
      lines.push("function _scrml_generate_csrf() {");
      lines.push("  return _scrml_g.crypto.randomUUID();");
      lines.push("}");
      lines.push("");
      lines.push("function _scrml_validate_csrf(req, session) {");
      lines.push("  const token = req.headers.get('X-CSRF-Token') || '';");
      lines.push("  return token === session.csrfToken;");
      lines.push("}");
      lines.push("");
    }

    lines.push("// --- session.destroy() handler ---");
    lines.push("export const _scrml_session_destroy = {");
    lines.push(`  path: "/_scrml/session/destroy",`);
    lines.push(`  method: "POST",`);
    lines.push("  handler: async function(_scrml_req) {");
    // §40.2 / §39.2.3 (S449, g-session-destroy-route-has-no-csrf-check) — destroying
    // a session is a state-mutating POST, so under `csrf="auto"` (the default under
    // `auth=`) it gets the SAME session-synchronizer check every mutating server-fn
    // route gets: §39.2.3 "A server-side validator that checks the `X-CSRF-Token`
    // header on state-mutating routes and returns `403 Forbidden` if the token is
    // missing or invalid". Before S449 a cross-site POST carrying the cookie logged
    // the viewer out. Gated only when a session RECORD exists (`csrfToken` is minted
    // for every record by the middleware): with no record there is nothing to
    // destroy, and the stale-cookie clear below stays reachable. The 403 plants the
    // session's token in the readable `scrml_csrf` cookie, exactly as the server-fn
    // gate does, so the client's `session.destroy()` retries once and succeeds.
    if (csrf === "auto") {
      lines.push("    const _scrml_sessionForCsrf = _scrml_session_middleware(_scrml_req);");
      lines.push("    if (_scrml_sessionForCsrf.csrfToken && !_scrml_validate_csrf(_scrml_req, _scrml_sessionForCsrf)) {");
      lines.push("      return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: \"CSRF validation failed\" }), {");
      lines.push("        status: 403,");
      lines.push("        headers: {");
      lines.push("          \"Content-Type\": \"application/json\",");
      lines.push("          \"Set-Cookie\": `scrml_csrf=${_scrml_sessionForCsrf.csrfToken}; Path=/; SameSite=Strict`,");
      lines.push("        },");
      lines.push("      });");
      lines.push("    }");
    }
    // S239 FIX 1 (logout half) — DELETE the server-side record, not just the
    // cookie, so a planted/leaked sid is not resurrectable after logout.
    // B1 (S266) — name-anchored parse; B4a (S266) — resolve either cookie name.
    lines.push("    const _dsid = _scrml_read_session_id(_scrml_req.headers.get('Cookie') || '');");
    lines.push("    if (_dsid) _scrml_session_store.delete(_dsid);");
    // S239 FIX 5 (SameSite → Lax) + FIX 3 (Secure). B4a (S266) — the clearing
    // cookie must carry the SAME name + Secure as the establishment cookie, or a
    // `__Host-` deletion cookie is rejected and the session is not cleared.
    lines.push(_secureCookieMode
      ? "    const _dsec = '; Secure';"
      : "    const _dsec = _scrml_is_secure_req(_scrml_req) ? '; Secure' : '';");
    lines.push("    return new _scrml_g.Response(_scrml_g.JSON.stringify({ ok: true }), {");
    lines.push("      status: 200,");
    lines.push("      headers: {");
    lines.push(`        'Set-Cookie': '${_sessionCookieName}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax' + _dsec,`);
    lines.push("        'Content-Type': 'application/json',");
    lines.push("      },");
    lines.push("    });");
    lines.push("  },");
    lines.push("};");
    lines.push("");

    // §20.5 @session projection GET handler (compiler-generated). The client's
    // `@session` reactive projection (emit-client.ts) does
    // `fetch('/_scrml/session', {credentials:'include'})` on load to hydrate
    // `session.current`; without this handler that fetch 404s and `@session`
    // resolves null (g-session-projection-no-server-handler). GET is read-only
    // (never state-mutating) so it is NOT CSRF-gated, and it is NOT behind the
    // auth 302 gate — an anonymous caller gets `{ isAuth:false, userId:null,
    // role:null }` so the client can gate UI on `@session.current.isAuth`.
    //
    // §39.2.3 canonical CSRF delivery: when `csrf="auto"` the projection ALSO
    // carries the session's `csrfToken` (the server-authoritative synchronizer
    // token the middleware mints + persists). Same-origin only — a cross-origin
    // page cannot read this response (no CORS headers), so the token never
    // leaks cross-site. This is the projection-based token delivery vehicle
    // that pairs with the `<meta name="csrf-token">` first-paint delivery.
    lines.push("// --- §20.5 @session projection GET handler (compiler-generated) ---");
    lines.push("export const _scrml_session_projection = {");
    lines.push(`  path: "/_scrml/session",`);
    lines.push(`  method: "GET",`);
    lines.push("  handler: async function(_scrml_req) {");
    lines.push("    const _s = _scrml_session_middleware(_scrml_req);");
    if (csrf === "auto") {
      lines.push("    const _body = { isAuth: _s.isAuth, userId: _s.userId, role: _s.role, csrfToken: _s.csrfToken };");
    } else {
      lines.push("    const _body = { isAuth: _s.isAuth, userId: _s.userId, role: _s.role };");
    }
    lines.push("    return new _scrml_g.Response(_scrml_g.JSON.stringify(_body), {");
    lines.push("      status: 200,");
    lines.push(`      headers: { "Content-Type": "application/json" },`);
    lines.push("    });");
    lines.push("  },");
    lines.push("};");
    lines.push("");
  } else if (_hasChannelAuth && _webAppShape) {
    // g-channel-auth-only-authcheck-dangling (S322) — a program with a
    // `<channel auth=>` but NO `<program auth>` still references
    // `_scrml_auth_check(req)` at the WS upgrade (emit-channel.ts:852,
    // `hasChannelAuth` branch), yet the block above (gated on `authMiddlewareEntry`)
    // never defined it → dangling `_scrml_auth_check` ReferenceError at upgrade.
    // Emit ONLY the auth-check function here (NOT the CSRF helpers / session-destroy
    // / @session-projection routes — those are `<program auth>`-specific and stay
    // gated on `authMiddlewareEntry` above, so a channel-auth-only program's route
    // surface is unchanged). `_scrml_session_middleware` is present because
    // `_hasChannelAuth` now forces `_needsSessionInfra`. The `else` guarantees this
    // never doubles the def when `authMiddlewareEntry` IS present. Byte-identical for
    // every existing program: the block above is untouched, and a no-channel-auth
    // program never enters this arm. `loginRedirect` uses the RI default `/login`
    // (compute-program-config.ts:119) since no auth middleware supplies one — a WS
    // upgrade for an unauthenticated client short-circuits with that 302.
    lines.push("// --- Auth check middleware (channel-auth WS upgrade) ---");
    lines.push(`function _scrml_auth_check(req) {`);
    lines.push(`  const session = _scrml_session_middleware(req);`);
    lines.push(`  if (!session.isAuth) {`);
    lines.push(`    return new _scrml_g.Response(null, {`);
    lines.push(`      status: 302,`);
    lines.push(`      headers: { Location: ${JSON.stringify("/login")} },`);
    lines.push(`    });`);
    lines.push(`  }`);
    lines.push(`  return null;`);
    lines.push(`}`);
    lines.push("");
  }

  // Baseline CSRF protection
  const hasStateMutatingRoutes = serverFns.some(({ route }) => {
    if (route.serverCallersOnly === true) return false; // no route (§13.4)
    const m: string = route.explicitMethod ?? "POST";
    return m !== "GET" && m !== "HEAD";
  });

  // Fork 2A: web-app-only cookie double-submit CSRF. A headless program's state-
  // mutating routes authenticate by explicit bearer token (CSRF-exempt by
  // construction), so it emits NO baseline CSRF helpers (`&& _webAppShape`) — kept
  // consistent with the per-route `useBaselineCsrf` gate below (helpers + call
  // sites are both `_webAppShape`-gated, so neither dangles).
  if (!authMiddlewareEntry && hasStateMutatingRoutes && _webAppShape) {
    lines.push("// --- Baseline CSRF protection (compiler-generated, double-submit cookie) ---");
    lines.push("function _scrml_ensure_csrf_cookie(req) {");
    lines.push("  const cookieHeader = req.headers.get('Cookie') || '';");
    // B1 (S266) — name-anchored parse; see _scrml_session_middleware note.
    lines.push("  const existing = cookieHeader.match(/(?:^|;\\s*)scrml_csrf=([^;]+)/)?.[1] || null;");
    lines.push("  return existing || _scrml_g.crypto.randomUUID();");
    lines.push("}");
    lines.push("");
    lines.push("function _scrml_validate_csrf(req) {");
    lines.push("  const cookieHeader = req.headers.get('Cookie') || '';");
    // B1 (S266) — name-anchored parse; see _scrml_session_middleware note.
    lines.push("  const cookieToken = cookieHeader.match(/(?:^|;\\s*)scrml_csrf=([^;]+)/)?.[1] || '';");
    lines.push("  const headerToken = req.headers.get('X-CSRF-Token') || '';");
    lines.push("  return cookieToken.length > 0 && cookieToken === headerToken;");
    lines.push("}");
    lines.push("");
  }

  // §39 Compiler-auto middleware infrastructure
  //
  // `middlewareConfig` is the raw `<program>` attribute bag, and it is WIDER than
  // the request pipeline: compute-program-config also lands `batch-in-list-cap=`
  // (§8.10.6 SQL batching), `idempotency-store=` / `idempotency-ttl=` (§19.9.6),
  // `cors-max-age=` (inert without `cors=`) and `channel-reconnect=` (§38.3.1
  // WebSocket) in the same object. NONE of those emits an onion stage.
  //
  // So `middlewareConfig != null` is NOT the pipeline predicate. Using it as one
  // made a file whose only `<program>` attribute is `batch-in-list-cap="999"`
  // export `_scrml_mw_pipeline` — an onion with no stages and no `handle()` — and
  // two such files in one build were then rejected as E-MW-007 "declares the
  // request pipeline in 2 different sources", naming attributes neither file has.
  const _scrml_mwAttrsPresent: boolean = middlewareConfig != null;
  const _scrml_hasCors: boolean = _scrml_mwAttrsPresent && middlewareConfig.cors != null;
  const _scrml_hasLog: boolean = _scrml_mwAttrsPresent && middlewareConfig.log != null && middlewareConfig.log !== 'off';
  const _scrml_hasRatelimit: boolean = _scrml_mwAttrsPresent && middlewareConfig.ratelimit != null;
  const _scrml_hasSecureHeaders: boolean = _scrml_mwAttrsPresent && middlewareConfig.headers === 'strict';
  // THE REQUEST PIPELINE — exactly the four attributes that emit an onion stage,
  // which is what §40.3.4's sentence and E-MW-007's message already say. `log="off"`
  // and a non-`strict` `headers=` declare no stage and so declare no pipeline.
  const _scrml_hasMW: boolean =
    _scrml_hasCors || _scrml_hasLog || _scrml_hasRatelimit || _scrml_hasSecureHeaders;
  const _scrml_handleNode: any | null = _scrml_handleNodeEarly;

  if (_scrml_hasMW || _scrml_handleNode) {
    lines.push("// --- §39 Compiler-auto middleware infrastructure ---");
    lines.push("");

    if (_scrml_hasCors) {
      const corsOrigin = JSON.stringify(middlewareConfig.cors);
      // S81 audit fix F.1 (§39.2.1 amendment): Max-Age is overridable via
      // <program cors-max-age=N>. Default 86400 (Firefox effective cap).
      // Silent fallback on null/malformed per v1 scope.
      const corsMaxAgeRaw = (middlewareConfig as { corsMaxAge?: string | null }).corsMaxAge ?? null;
      const corsMaxAgeSec = parseCorsMaxAge(corsMaxAgeRaw);
      const corsMaxAgeValue = corsMaxAgeSec !== null ? String(corsMaxAgeSec) : "86400";
      lines.push("// §39.2.1 CORS helpers");
      lines.push("function _scrml_cors_headers() {");
      lines.push("  return {");
      lines.push(`    'Access-Control-Allow-Origin': ${corsOrigin},`);
      lines.push("    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',");
      lines.push("    'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token, Authorization',");
      lines.push(`    'Access-Control-Max-Age': '${corsMaxAgeValue}',`);
      lines.push("  };");
      lines.push("}");
      lines.push("export const _scrml_cors_options_route = {");
      lines.push("  path: '/*',");
      lines.push("  method: 'OPTIONS',");
      lines.push("  handler: function(_scrml_req) {");
      if (_hasEpCorsRows) {
        // §39.2.1: program `cors=` does not cover `<endpoint>` routes — a preflight
        // to an endpoint's path is the endpoint's to answer (§61.7).
        lines.push("    const _scrml_ep_pre = _scrml_endpoint_preflight(_scrml_req);");
        lines.push("    if (_scrml_ep_pre !== null) return _scrml_ep_pre;");
      }
      lines.push("    return new _scrml_g.Response(null, { status: 204, headers: _scrml_cors_headers() });");
      lines.push("  },");
      lines.push("};");
      lines.push("");
      if (_hasEpCorsRows && !_hasServedEndpoints) {
        // §39.2.1 — the app mounts `<endpoint>`s, but in OTHER files: this module's
        // CORS stage still has to leave them alone, so it carries the app's
        // endpoint table (a module that mounts one emits it in its endpoint block).
        for (const _l of endpointCorsHelperLines(_epCorsRows, _epCorsMaxAgeRaw)) lines.push(_l);
      }
    }

    if (_scrml_hasRatelimit) {
      const parts: string[] = middlewareConfig.ratelimit.split('/');
      const limit: number = parseInt(parts[0], 10);
      const unit: string = parts[1];
      const windowMs: number = unit === 'sec' ? 1000 : unit === 'min' ? 60000 : 3600000;
      lines.push("// §39.2.4 Rate limiter (in-memory sliding window, per IP)");
      lines.push("const _scrml_rate_map = new _scrml_g.Map();");
      lines.push(`const _scrml_rate_limit = ${limit};`);
      lines.push(`const _scrml_rate_window = ${windowMs};`);
      lines.push("function _scrml_check_ratelimit(req) {");
      lines.push("  const forwarded = req.headers.get('x-forwarded-for');");
      lines.push("  const ip = forwarded ? forwarded.split(',')[0].trim()");
      lines.push("    : (typeof _scrml_g.Bun !== 'undefined' && _scrml_g.Bun.requestIP ? (_scrml_g.Bun.requestIP(req)?.address ?? 'unknown') : 'unknown');");
      lines.push("  const now = _scrml_g.Date.now();");
      lines.push("  const windowStart = now - _scrml_rate_window;");
      lines.push("  const hits = (_scrml_rate_map.get(ip) ?? []).filter(t => t > windowStart);");
      lines.push("  hits.push(now);");
      lines.push("  _scrml_rate_map.set(ip, hits);");
      lines.push("  if (hits.length > _scrml_rate_limit) {");
      lines.push(`    const retryAfter = _scrml_g.Math.ceil(_scrml_rate_window / 1000);`);
      lines.push("    return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: 'Too Many Requests' }), {");
      lines.push("      status: 429,");
      lines.push("      headers: { 'Content-Type': 'application/json', 'Retry-After': _scrml_g.String(retryAfter) },");
      lines.push("    });");
      lines.push("  }");
      lines.push("  return null;");
      lines.push("}");
      lines.push("");
      // F1 (S355) — `ratelimit=` is scoped to ROUTE requests, not every request.
      //
      // SPEC classifies `ratelimit=` as one of the PER-ROUTE concerns (§4.15 line
      // 1080 / E-PAGE-INVALID-ATTR: the `<page>` attribute set is "db=, auth=,
      // csrf=, ratelimit=, keep-alive" — per-route — as opposed to the app-wide
      // attributes that live only on `<program>`), and §40.2 fixes the order as
      // "CORS -> rate limit -> CSRF -> route handler". `handle()` gets an explicit
      // carve-in at §40.3.4 ("applies to all HTTP requests handled by the compiled
      // server -- including statically-served assets"); the limiter gets no such
      // sentence, and MUST NOT inherit one just because it now shares the onion.
      //
      // Counting every request instead broke the app's own boot: one ordinary page
      // load is HTML + CSS + runtime + client bundle, so `ratelimit="3/min"` 429'd
      // the client bundle on the FIRST visit.
      //
      // The predicate mirrors THIS module's dispatch exactly — same exact-case
      // method compare the route loop uses, so "counted" and "routed" can never
      // disagree. It reads the module's own `routes`, which is what scopes the
      // limiter per module: a sibling module's page is not this module's route, so
      // it is not counted against this module's budget.
      //
      // WebSocket upgrades are excluded per §40.3.4 ("handle() does NOT apply to
      // WebSocket upgrade requests") — both hosts dispatch them before the onion.
      lines.push("// §4.15/§40.2 — `ratelimit=` is a PER-ROUTE concern: only requests a");
      lines.push("// registered route will serve are counted. Static assets (this page's own");
      lines.push("// CSS / client bundle / runtime) and 404s are not — otherwise one ordinary");
      lines.push("// page load would spend the whole budget before the app could boot.");
      lines.push("// Mirrors the route loop below (exact-case method) so 'counted' and");
      lines.push("// 'routed' always agree. WebSocket upgrades are excluded per §40.3.4.");
      lines.push("function _scrml_is_rate_limited_route(req) {");
      lines.push("  const url = new _scrml_g.URL(req.url, 'http://localhost');");
      lines.push("  for (const route of routes) {");
      lines.push("    if (route.isWebSocket) continue;");
      lines.push("    if (route.path === url.pathname && route.method === req.method) return true;");
      lines.push("  }");
      lines.push("  return false;");
      lines.push("}");
      lines.push("");
    }

    if (_scrml_hasSecureHeaders) {
      lines.push("// §39.2.5 Security headers");
      lines.push("function _scrml_apply_security_headers(response) {");
      lines.push("  response.headers.set('X-Content-Type-Options', 'nosniff');");
      lines.push("  response.headers.set('X-Frame-Options', 'SAMEORIGIN');");
      lines.push("  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');");
      lines.push("  response.headers.set('Content-Security-Policy', \"default-src 'self'\");");
      lines.push("  return response;");
      lines.push("}");
      lines.push("");
    }

    if (_scrml_hasLog) {
      const logMode: string = middlewareConfig.log;
      lines.push("// §39.2.2 Request/response logging");
      lines.push("function _scrml_log_request(method, path, status, ms) {");
      if (logMode === 'structured') {
        lines.push("  _scrml_g.process.stdout.write(_scrml_g.JSON.stringify({ ts: new _scrml_g.Date().toISOString(), method, path, status, ms }) + '\\n');");
      } else {
        lines.push("  _scrml_g.process.stdout.write(method + ' ' + path + ' ' + status + ' ' + ms + 'ms\\n');");
      }
      lines.push("}");
      lines.push("");
    }

    // §40.3 — the onion wraps TOP-LEVEL DISPATCH, not a single route.
    //
    // `handle()` is a literal onion: SPEC §40.3.4 says it "applies to all HTTP
    // requests handled by the compiled server — including statically-served
    // assets", and §40.3.5 says an early return "short-circuits the pipeline and
    // prevents the route handler from running". A per-route wrap could satisfy
    // neither: a custom path with no author `route=` never reached a handler, so
    // the PRE short-circuit was unreachable and the whole wrapper was dead code
    // in a `handle()`-only program. `downstream` is therefore the host
    // dispatcher's REMAINDER (route match → static file → 404), supplied by
    // whoever mounts this module — the `fetch` aggregate below, the built
    // server's `Bun.serve`, or `scrml dev`.
    if (_scrml_handleNode) {
      // The "nothing matched downstream" 404. Tagged in a WeakSet so the `fetch`
      // aggregate below can turn an untouched one back into `null` and keep the
      // documented `scrml(req) ?? myApi(req)` composition contract alive, while
      // `resolve()` itself still honours §40.3.2 ("returns a Bun Response").
      lines.push("// §40.3.2 — the 'no route matched' Response resolve() hands to handle().");
      lines.push("// Tagged so the composable `fetch` export can map an untouched one back to null.");
      lines.push("const _scrml_mw_no_match_set = new _scrml_g.WeakSet();");
      lines.push("function _scrml_mw_no_match() {");
      lines.push("  const response = new _scrml_g.Response('Not found', { status: 404 });");
      lines.push("  _scrml_mw_no_match_set.add(response);");
      lines.push("  return response;");
      lines.push("}");
      lines.push("");
    }

    lines.push("// §40.3 Middleware pipeline wrapper — wraps TOP-LEVEL dispatch.");
    lines.push("// Pipeline: CORS → rate-limit → handle() PRE → CSRF → route → handle() POST → headers → logging");
    lines.push("// `downstream(request)` is the rest of the dispatch (route match → static file → 404).");
    lines.push("function _scrml_mw_wrap(downstream) {");
    lines.push("  return async function _scrml_mw_handler(_scrml_mw_req) {");

    if (_scrml_hasCors) {
      // §40.3.3 pins `[CORS preflight] → [rate limit] → handle() PRE`. The
      // preflight was ONLY the `_scrml_cors_options_route` registry entry, which
      // is downstream of `resolve()` now that the onion wraps top-level dispatch
      // — so an author `handle()` ran on every browser preflight (measured: an
      // OPTIONS request came back stamped by handle()). A `handle()` that
      // early-returns 403 for unauthenticated requests would then block every
      // preflight, and a preflight carries no credentials to satisfy it with.
      //
      // The route export stays: the §64 serve-target tool host matches `path:
      // "/*"` (emit-tool.ts), so it is live THERE. The `_server.js` and
      // `scrml dev` hosts match a path literally, so this stage is the one that
      // answers for them — at the position §40.3.3 names.
      //
      // A preflight short-circuits at stage 1, so it reaches neither [logging]
      // nor [security headers], exactly as an early return from any stage does.
      lines.push("    // §40.3.3 order: [CORS preflight] is the FIRST stage — ahead of the rate");
      lines.push("    // limiter and ahead of handle() PRE, so an author handle() never sees a");
      lines.push("    // browser preflight (it carries no credentials to satisfy an auth check).");
      lines.push("    if (_scrml_mw_req.method === 'OPTIONS') {");
      if (_hasEpCorsRows) {
        // §39.2.1 (S479 ruling): program `cors=` covers every route EXCEPT an
        // `<endpoint>` route. A preflight to an endpoint's path is answered by
        // that endpoint's own `cors=` — or 405 without one (§61.7) — so the
        // no-preflight CSRF reasoning of §61.5 holds under `cors="*"`.
        lines.push("      // §39.2.1/§61.7 — an <endpoint> path's preflight is the endpoint's to answer.");
        lines.push("      const _scrml_ep_pre = _scrml_endpoint_preflight(_scrml_mw_req);");
        lines.push("      if (_scrml_ep_pre !== null) return _scrml_ep_pre;");
      }
      lines.push("      return new _scrml_g.Response(null, { status: 204, headers: _scrml_cors_headers() });");
      lines.push("    }");
    }

    if (_scrml_hasLog) {
      lines.push("    const _scrml_mw_t0 = _scrml_g.Date.now();");
    }

    if (_scrml_hasRatelimit) {
      // F1 (S355) — per-route scope. Position is unchanged (§40.2/§40.3.3: rate
      // limit still runs BEFORE handle() PRE); only the SET of counted requests is
      // restored to route traffic. See `_scrml_is_rate_limited_route` above.
      lines.push("    // §40.3.3 order: rate limit runs before handle() PRE — but only for route traffic.");
      lines.push("    if (_scrml_is_rate_limited_route(_scrml_mw_req)) {");
      lines.push("      const _scrml_rl = _scrml_check_ratelimit(_scrml_mw_req);");
      lines.push("      if (_scrml_rl) return _scrml_rl;");
      lines.push("    }");
    }

    if (_scrml_handleNode) {
      const handleBody: any[] = _scrml_handleNode.body ?? [];

      let resolveIdx = -1;
      for (let i = 0; i < handleBody.length; i++) {
        const code = emitLogicNode(handleBody[i], { boundary: "server" });
        if (code && code.includes('resolve(')) {
          resolveIdx = i;
          break;
        }
      }

      lines.push("    // handle() escape hatch body (§39.3) — wrapped in IIFE for return capture");
      // S456 — the binding protect-flow reads as the handle() egress sink.
      lines.push(`    const ${HANDLE_RESULT_BINDING} = await (async () => {`);

      // §40.3.2 — "resolve(request) invokes the rest of the pipeline and returns
      // a Bun Response". TOTAL by construction: a host dispatcher that signals
      // "nothing matched" with a non-Response (the `fetch` aggregate's `null`
      // composition contract) is normalized to a 404 here, so author POST-
      // middleware (`response.headers.set(...)`) never sees a non-Response.
      lines.push("      // resolve() = the rest of the dispatch (CSRF check is per-route)");
      lines.push("      const resolve = async (_scrml_resolve_req) => {");
      lines.push("        const _scrml_resolved = await downstream(_scrml_resolve_req);");
      lines.push("        // §40.3.2 — resolve() always yields a Response so handle() POST-middleware is total.");
      lines.push("        return _scrml_resolved instanceof _scrml_g.Response");
      lines.push("          ? _scrml_resolved");
      lines.push("          : _scrml_mw_no_match();");
      lines.push("      };");

      const handleParams: any[] = _scrml_handleNode.params ?? [];
      const requestParamName: string = typeof handleParams[0] === 'string' ? handleParams[0] : 'request';
      // §40.3.2 types `resolve` as returning a `Response`, and every worked
      // example binds it synchronously (`const response = resolve(request)`).
      // The emitted `resolve` is async, so its call sites are auto-awaited under
      // the author's own param name (`resolve` unless they renamed it).
      const resolveParamName: string = typeof handleParams[1] === 'string' ? handleParams[1] : 'resolve';

      if (requestParamName !== '_scrml_mw_req') {
        lines.push(`      const ${requestParamName} = _scrml_mw_req;`);
      }

      for (const stmt of handleBody) {
        const code = emitLogicNode(stmt, { boundary: "server" });
        if (code) {
          // g-handle-request-formdata-emitted-unawaited — the handle body runs inside
          // the async IIFE above, so `await` is legal; inject it before the async
          // `<request>.formData()`/`.json()`/… Request-body reads the server-fn
          // auto-await (bare-name only) cannot see (adopter #471).
          const awaited = injectHandleRequestAwaits(code, requestParamName, resolveParamName);
          for (const line of awaited.split('\n')) lines.push('      ' + line);
        }
      }

      lines.push("    })();");
    } else {
      lines.push("    // No handle() — straight through to the rest of the dispatch");
      lines.push("    const _scrml_mw_result = await downstream(_scrml_mw_req);");
    }

    if (_scrml_hasSecureHeaders) {
      lines.push("    if (_scrml_mw_result instanceof _scrml_g.Response) _scrml_apply_security_headers(_scrml_mw_result);");
    }

    if (_scrml_hasCors) {
      if (_hasEpCorsRows) {
        // §39.2.1 (S479 ruling) — an `<endpoint>` route's responses carry only the
        // endpoint's own `cors=` headers (set by its handler), never the program's.
        lines.push("    // §39.2.1 — program CORS headers on every response except an <endpoint> route's.");
        lines.push("    if (_scrml_mw_result instanceof _scrml_g.Response && !_scrml_is_endpoint_route(_scrml_mw_req)) {");
      } else {
        lines.push("    if (_scrml_mw_result instanceof _scrml_g.Response) {");
      }
      lines.push("      const _scrml_cors_h = _scrml_cors_headers();");
      lines.push("      for (const [k, v] of _scrml_g.Object.entries(_scrml_cors_h)) {");
      lines.push("        _scrml_mw_result.headers.set(k, v);");
      lines.push("      }");
      lines.push("    }");
    }

    if (_scrml_hasLog) {
      lines.push("    const _scrml_mw_status = _scrml_mw_result instanceof _scrml_g.Response ? _scrml_mw_result.status : 200;");
      lines.push("    _scrml_log_request(_scrml_mw_req.method, new _scrml_g.URL(_scrml_mw_req.url, 'http://localhost').pathname, _scrml_mw_status, _scrml_g.Date.now() - _scrml_mw_t0);");
    }

    lines.push("    return _scrml_mw_result;");
    lines.push("  };");
    lines.push("}");
    lines.push("");

    // §40.3 — the mount point for a HOST dispatcher. `scrml build`'s generated
    // `_server.js` and `scrml dev` both import this by name and hand it their own
    // remainder-of-dispatch, so `handle()` PRE runs for EVERY request they serve
    // (not only the ones that happen to match a registered route). Exported as a
    // function, so the `{ path, method, handler }` route scanners in both hosts
    // skip it by shape; both also name-skip it explicitly.
    lines.push("// §40.3 — top-level onion mount point for the host dispatcher.");
    lines.push("// `scrml build` / `scrml dev` call this with their remainder-of-dispatch");
    lines.push("// (route match → static file → 404); handle() PRE then sees EVERY request.");
    lines.push("export const _scrml_mw_pipeline = _scrml_mw_wrap;");
    // §40.3/§40.8 — the SOURCE that declares this onion. The request onion is
    // APPLICATION-scope, not per-module: §40.3.4 says `handle()` "applies to all
    // HTTP requests handled by the compiled server — including statically-served
    // assets", and §40.8 makes the `<program>` middleware attributes app-scope and
    // declares the top-level `<program>` exactly ONCE per application, in the
    // entry file. So a compiled server mounts exactly ONE onion, and the source
    // that declares it is the source an author reads the precedence off.
    //
    // Composing several by module order would make a RENAME decide which
    // `handle()` wins a contested path (the module list is filename-sorted), and
    // would run every module's PRE on every other module's page. Both hosts
    // therefore mount one onion and name THIS file when the declaration is
    // contested (E-MW-007).
    lines.push("// §40.3/§40.8 — the source that DECLARES this onion. The onion is");
    lines.push("// application-scope, so a compiled server mounts exactly one; the host");
    lines.push("// names this file if a build presents more than one (E-MW-007).");
    lines.push(`export const _scrml_mw_declared_in = ${JSON.stringify(_pathBasename(filePath))};`);
    lines.push("");
  }

  // ---- Issue #1 (parent scrmlTS): server-fn → server-fn in-process calls ----
  // A server function invoked from a SIBLING server function's body needs a
  // plain in-process callable. The per-fn route handler (`_scrml_handler_*`) is
  // a Request->Response wrapper, not a callable, so a body-level `nextOrder()`
  // reference had no binding → "nextOrder is not defined" at runtime. We register
  // every "simple" server fn (non-CPS, non-SSE, non-channel) as a peer-callable
  // name so its call sites lower to `await <name>(...)` (emit-expr serverFnNames
  // path), and — AFTER the handler loop — emit `async function <name>(<params>)
  // { <body> }` for each peer that some server-fn body actually calls. Function
  // declarations hoist, so the emission order relative to the handlers is moot.
  // Restricting to simple fns keeps the emission surgical: CPS/SSE/channel fns
  // (whose bodies are split or context-bound) keep the pre-fix behavior, and a
  // program that never composes server fns is byte-unchanged.
  const _peerCallableInfo = new Map<string, { fnNode: any; paramNames: string[] }>();
  // s466 fix round 1 — server functions that read client state (an `@`-name, in
  // the body or a default). Each is refused by its own @-read diagnostic
  // (E-REACTIVE-003 and siblings, route-inference.ts); a parameter default that
  // calls one is not refused a second time for the same root cause.
  const _atReadingServerFns = new Set<string>();
  for (const { fnNode: _af, route: _ar } of serverFns) {
    // s466 fix round 5 — only a function that is itself refused for the read
    // (wholly server; see `fnReadsServerRefusedAtName`): a covered callee's call
    // lowers to a placeholder with no diagnostic of its own.
    if (typeof _af?.name === "string" && !(_ar as { cpsSplit?: unknown })?.cpsSplit && fnReadsServerRefusedAtName(_af, filePath)) {
      _atReadingServerFns.add(_af.name);
    }
  }
  // s466 fix round 2 — plain `function`s on the server ONLY by caller-context
  // propagation (route inference placed them where their callers are): async
  // only because of that placement. Named in E-PARAM-DEFAULT-AWAIT's message.
  const _placementOnlyServerFns = new Set<string>();
  for (const { fnNode: _pf, route: _pr } of serverFns) {
    if (typeof _pf?.name !== "string" || _pf.fnKind === "fn") continue;
    const _reasons = (_pr as { escalationReasons?: Array<{ kind?: string; resourceType?: string }> } | undefined)?.escalationReasons;
    if (Array.isArray(_reasons) && _reasons.length > 0
        && _reasons.every((r) => r && r.kind === "server-only-resource" && r.resourceType === "caller-context-propagation")) {
      _placementOnlyServerFns.add(_pf.name);
    }
  }
  const _serverFnPeerNames = new Set<string>();
  // #284 (FIX C) — PER-FUNCTION-BODY alias names that resolve to a peer via a
  // first-class reference (`const p = groupByJob; p(rows)` / a dispatch table).
  // Threaded to emit-expr so it `await`-lowers `p(rows)` (a peer is async — an
  // unawaited call ships `[object Promise]`, and a boolean guard on an always-
  // truthy Promise is an auth bypass). Keyed by the server-fn AST node so each
  // body sees ONLY its own aliases: a name that is a peer-alias in fn A but an
  // unrelated local in fn B (`const apply = (n)=>n*2`) must NOT be await-lowered
  // in B — a file-wide union would mis-treat B's local as a peer and fire a FALSE
  // E-SERVER-FN-IN-SYNC-CALLBACK. Shadow-aware by construction (the resolver
  // excludes params / body-locals that shadow a file-level fn).
  const _peerAliasByFn = new Map<any, Set<string>>();
  const _EMPTY_PEER_ALIASES: Set<string> = new Set<string>();
  const _peerAliasesFor = (fn: any): Set<string> => _peerAliasByFn.get(fn) ?? _EMPTY_PEER_ALIASES;
  // #284 dispatch-table sibling — per-body peer-bearing dispatch-object names, so
  // emit-expr awaits a direct `t[k]()` / `t.k()` call. Same per-body lifetime as
  // `_peerAliasByFn` (both come from the same resolver pass in the #284 block).
  const _peerDispatchByFn = new Map<any, Set<string>>();
  const _peerDispatchObjsFor = (fn: any): Set<string> => _peerDispatchByFn.get(fn) ?? _EMPTY_PEER_ALIASES;
  // Issue #1 — bare-peer-call sites recorded by emit-expr during body emission
  // (a peer call in a non-awaitable position). Diagnosed AFTER all bodies are
  // emitted. Threaded into every server-mode emit context below.
  const _syncPeerCalls: Array<{ name: string; span: unknown }> = [];
  for (const { fnNode: _pfn, route: _proute } of serverFns) {
    const _pn = _pfn?.name;
    if (typeof _pn !== "string" || _pn.length === 0) continue;
    if (_proute?.cpsSplit || _proute?.isSSE) continue;
    if (channelFnMap.has(_pn)) continue;
    const _pparams: any[] = _pfn.params ?? [];
    const _pparamNames: string[] = _pparams.map((p: any, i: number) => paramName(p, i));
    _serverFnPeerNames.add(_pn);
    _peerCallableInfo.set(_pn, { fnNode: _pfn, paramNames: _pparamNames });
  }

  // EMISSION (`_calledPeerNames`): collect a peer from EVERY call site, structured
  // or raw, at any depth — including INSIDE lambda bodies and param defaults — so
  // the load-bearing invariant holds: every call emit-expr lowers (to `await
  // <peer>()` or a bare `<peer>()`) has a corresponding emitted `async function
  // <peer>`. `exprNodeCollectCallees`/`forEachCallInExprNode` deliberately stop at
  // `case "lambda"`, and a block-body callback parses as an `escape-hatch` whose
  // call lives only in its `.raw` text — so a peer reached solely through a lambda
  // would otherwise be invisible to emission while emit-expr still references it →
  // silent ReferenceError. The generic object walk below descends through
  // everything; raw escape-hatch callees are recovered with `extractCalleeNames`.
  // Over-collecting (a peer reached only through a SYNC callback, which is also
  // diagnosed) is harmless dead code; under-collecting is a crash.
  //
  // DIAGNOSTIC (E-SERVER-FN-IN-SYNC-CALLBACK): a peer call in a synchronous
  // callback returns an unawaited Promise. For STRUCTURED lambdas the position is
  // decided by emit-expr's `peerAwaitable` lowering, which records each bare call
  // into `_syncPeerCalls` (diagnosed after body emission — single source of
  // truth, no second classifier). The ONE shape emit-expr can't see is a
  // block-body callback (emitted as raw escape-hatch text); the walk diagnoses
  // those here.
  // Shared E-SERVER-FN-IN-SYNC-CALLBACK emitter — used by the escape-hatch walk
  // below AND by the post-emission `_syncPeerCalls` drain (structured lambdas).
  // s440 — delegates to the SHARED builder (emit-library-shared
  // `serverFnSyncCallbackError`), so the client drain reports the same wording;
  // `via` names the peer a NESTED helper is async through.
  const _diagSyncCb = (peerName: string, span: any, via?: string | null): void => {
    errors.push(serverFnSyncCallbackError(peerName, span, filePath, via ?? null));
  };
  // Issue #26 Finding-2 (S239 adversarial review) — the async-stdlib sibling of
  // `_diagSyncCb`. Shared E-ASYNC-STDLIB-IN-SYNC-CALLBACK emitter, used by BOTH
  // the escape-hatch walk below (block-body callbacks — raw text emit-expr never
  // structurally sees) AND the post-emission `_syncStdlibAsyncCalls` drain
  // (structured lambdas / param defaults, recorded by emit-expr's position-
  // accurate lowering). A Promise-returning stdlib call (`verifyPassword` /
  // `hashPassword` / crypto / redis / http …) in a synchronous callback cannot be
  // auto-awaited; a bare emission ships a truthy Promise (an accept-all auth
  // bypass). FAIL CLOSED with a hard error rather than leak silently.
  // Cleanup 7 (S239) — delegate to the SHARED single-wording builder
  // (emit-library-shared.asyncStdlibSyncCallbackError) so the route-handler,
  // ss1, library, and client paths all emit one identical message.
  // S465 — a callee that is async because it is an async export of a USER `.scrml`
  // module (the server map's `asyncImportedLocals`), not a `scrml:` export: the
  // message names that module (the code stays E-ASYNC-STDLIB-IN-SYNC-CALLBACK).
  const _userAsyncModuleOf = (name: string): string | null => {
    if (!_asyncCalleeMap || !_asyncCalleeMap.asyncImportedLocals?.has(name)) return null;
    if (_asyncExportRegistry && isPromiseReturningStdlibImportedCallee(name, _asyncCalleeMap, _asyncExportRegistry)) return null;
    const mod = _asyncCalleeMap.get(name) ?? null;
    // S493 — `mod.startsWith("/")` was a POSIX-only absolute test: on win32 the resolved module is
    // `C:/Users/…`, which failed it, so the guard returned the ABSOLUTE path and the diagnostic named
    // a full filesystem path instead of the import as written (`./lib.scrml`). `isAbsolute` is the
    // platform's own test, and the separators are normalised the way this file already does at the
    // emitted-import sites, so a nested module reads `./a/lib.scrml` rather than `./a\lib.scrml`.
    if (!mod || !filePath || !_pathIsAbsolute(mod)) return mod;
    const rel = _pathRelative(_pathDirname(filePath), mod).split(_pathSep).join("/");
    // win32 `path.relative` returns an ABSOLUTE path when the two sit on different drives (project on
    // `D:`, the module realpath-resolving onto `C:`): prefixing `./` there would print
    // `./C:/lib/lib.scrml`, a path the reader cannot follow — the very failure this guard exists to
    // avoid. An absolute answer is already followable, so it is named as-is.
    if (_pathIsAbsolute(rel)) return rel;
    return rel.startsWith(".") ? rel : `./${rel}`;
  };
  const _diagAsyncStdlibSyncCb = (calleeName: string, span: any, via?: string | null): void => {
    const _asyncName = via && via !== calleeName ? via : calleeName;
    errors.push(asyncStdlibSyncCallbackError(calleeName, span, filePath, via ?? null, _userAsyncModuleOf(_asyncName)));
  };
  // Issue #26 Finding-2 — does a bare callee `name` resolve to a Promise-returning
  // stdlib export? Mirrors emit-expr's `isStdlibAsyncCallee` using the file's
  // per-file async classifier inputs (computed above). Used by the escape-hatch
  // walk to diagnose async-stdlib calls in block-body callbacks (which emit as raw
  // text, so emit-expr's structured `syncCallSink` never records them).
  const _isAsyncStdlibName = (name: string): boolean => {
    if (!_asyncExportRegistry) return false;
    return isPromiseReturningImportedCallee(name, _asyncCalleeMap, _asyncExportRegistry);
  };
  // s440-sync-callback-async-helper — resolve every helper function declared INSIDE
  // a server fn against the SAME facts emit-expr uses here (peer server fns + the
  // stdlib classifier; a `?{}` body lowers to an `await` on this side). The peer set
  // is file-scope, so a nested helper wrapping a peer / async-stdlib call was emitted
  // `async` and then called as if sync — `[…].some(x => inner(x))` true for every
  // input. The marks drive the await / combinator lift / fail-closed decision at
  // every call site in the handler and peer-callable bodies emitted below.
  {
    const _nestedFacts = {
      boundNames: fileBoundNamesOf(fileAST),
      serverFnNames: _serverFnPeerNames,
      isStdlibAsync: _isAsyncStdlibName,
    };
    // s441 (S440 F4) — the same lexical pass reports every async-colored function
    // (a peer, an async stdlib export, a nested async helper) used as a VALUE.
    const _escapes: AsyncEscapeSite[] = [];
    // The ESCAPE rule's outer facts are narrower than the await facts: every
    // in-process peer is emitted `async` and awaited, including a plain helper
    // route inference placed here only because a server fn references it
    // (`const t = { d: doubleIt }` — #284). Such a helper is not an async-colored
    // function in the ruling's sense; the ones that ARE: a server fn with a real
    // escalation reason (`server`, a `?{}` / server-only resource, a protected
    // field, a channel / middleware handler), plus every peer that transitively
    // calls one, an async stdlib export, or has a `?{}` body.
    const _genuineSeed = new Set<string>();
    for (const { fnNode: _gf, route: _gr } of serverFns) {
      const _gn = _gf?.name;
      const _reasons = (_gr as { escalationReasons?: Array<{ kind?: string; resourceType?: string }> } | undefined)?.escalationReasons;
      // `caller-context-propagation` is the PLACEMENT reason (route inference moved
      // the helper to its only callers' side) — not a reason the fn is async.
      const _real = Array.isArray(_reasons)
        ? _reasons.filter((r) => !(r && r.kind === "server-only-resource" && r.resourceType === "caller-context-propagation"))
        : [];
      if (typeof _gn === "string" && _gn && _real.length > 0) _genuineSeed.add(_gn);
    }
    const _genuineAsync = computeAsyncFnNames(
      serverFns.map((s) => s.fnNode).filter(Boolean) as any[],
      null,
      _genuineSeed,
      _asyncCalleeMap,
      _asyncExportRegistry,
      _genuineSeed,
    );
    const _escapeFacts = {
      serverFnNames: new Set([..._serverFnPeerNames].filter((n) => _genuineAsync.has(n))),
      isStdlibAsync: _isAsyncStdlibName,
    };
    for (const { fnNode: _nfn } of serverFns) annotateNestedAsyncHelpers(_nfn, _nestedFacts, /*sqlIsAsync*/ true, _escapes, _escapeFacts);
    for (const err of asyncEscapeErrors(_escapes, filePath)) {
      const es = err.span as { start?: number };
      const dup = errors.some((x: any) => x.code === err.code && (x.span as { start?: number })?.start === es?.start);
      if (!dup) errors.push(err);
    }
  }
  const _calledPeerNames = new Set<string>();
  {
    const _seen = new WeakSet<object>();
    const _walk = (n: any): void => {
      if (!n || typeof n !== "object" || _seen.has(n)) return;
      _seen.add(n);

      // EMISSION — a structured call whose callee is a peer (any depth).
      if (n.kind === "call" && n.callee && n.callee.kind === "ident"
          && typeof n.callee.name === "string" && _serverFnPeerNames.has(n.callee.name)) {
        _calledPeerNames.add(n.callee.name);
      }
      // EMISSION — peer callees inside an escape-hatch's raw text (block-body
      // callbacks, raw JS). The call there is bare (no `await` lowering), so the
      // peer MUST be emitted for the bare reference to resolve.
      if (n.kind === "escape-hatch" && typeof n.raw === "string") {
        for (const c of extractCalleeNames(n.raw)) {
          if (_serverFnPeerNames.has(c)) _calledPeerNames.add(c);
        }
      }

      // ss22 #4 (g-peer-call-in-raw-template-unawaited) — EMISSION. A peer call
      // inside a TEMPLATE LITERAL interpolation (`` `…${peer()}…` ``) or a SQL
      // `?{}` param (`?{`… ${peer()} …`}`) now lowers to `await peer()`
      // (emit-expr.ts:emitServerTemplateLit / emit-logic.ts:taggedFromParams).
      // Those calls live only in a `lit` (litType "template") `.raw` text or a
      // `sql` node's `.query`/`.body` raw text — neither is a structured `call`
      // node, so the generic walk above never discovers them and the peer
      // callable was not emitted → `await peer()` referenced an undefined symbol.
      // Recover the callees textually (same shape as the escape-hatch scan).
      if (n.kind === "lit" && n.litType === "template" && typeof n.raw === "string"
          && n.raw.includes("${")) {
        for (const c of extractCalleeNames(n.raw)) {
          if (_serverFnPeerNames.has(c)) _calledPeerNames.add(c);
        }
      }
      if (n.kind === "sql") {
        const _sqlRaw = (typeof n.query === "string" ? n.query : "")
          + " " + (typeof n.body === "string" ? n.body : "");
        for (const c of extractCalleeNames(_sqlRaw)) {
          if (_serverFnPeerNames.has(c)) _calledPeerNames.add(c);
        }
      }

      // DIAGNOSTIC — non-async block-body callback. Structured lambdas are
      // diagnosed from `_syncPeerCalls` (recorded by emit-expr's position-accurate
      // lowering — see below), but a BLOCK-body callback parses as an
      // `escape-hatch` whose body is raw text emitted VERBATIM (emit-expr never
      // sees the inner call), so its sync-callback peer calls are diagnosed here.
      // Covers BOTH arrow (`x => { … }`) and `function(){ … }` callbacks; an
      // `async`-prefixed one is legitimate (the bare call resolves to a Promise
      // the async body awaits) and is left alone.
      if (n.kind === "escape-hatch" && typeof n.raw === "string"
          && (n.nativeKind === "ArrowFunctionExpression" || n.nativeKind === "FunctionExpression")
          && !/^\s*async\b/.test(n.raw)) {
        // s441 (g-sync-callback-rawtext-scan-false-positives) — the raw text is
        // analysed with acorn and resolved against the scrml scope it sits in
        // (`local-async-fns` → `RAW_ASYNC_MARK`): a string `"m(" + x`, a member
        // call `o.m(x)`, template TEXT and a same-named binding that is in scope
        // (another server fn's own sync `m`) are no longer calls to `m`. Every
        // async call left in the verbatim body is bare → FAIL CLOSED with the code
        // its root names (a peer → E-SERVER-FN-IN-SYNC-CALLBACK; an async stdlib
        // export or a nested helper rooted in one → E-ASYNC-STDLIB-IN-SYNC-CALLBACK;
        // Issue #26 Finding-2 + s440 F2). The name scans below remain only for a
        // fragment the analysis could not parse — fail closed, never silent.
        const _uses = rawAsyncUsesOf(n);
        if (_uses) {
          for (const c of _uses.calls) {
            const via = c.local ? c.root.via : null;
            if (c.root.kind === "stdlib") _diagAsyncStdlibSyncCb(c.name, n.span, via);
            else _diagSyncCb(c.name, n.span, via);
          }
        } else {
          const _callees = extractCalleeNames(n.raw);
          const _hit = _callees.find((c) => _serverFnPeerNames.has(c));
          if (_hit) _diagSyncCb(_hit, n.span);
          const _asyncHit = _callees.find((c) => _isAsyncStdlibName(c));
          if (_asyncHit) _diagAsyncStdlibSyncCb(_asyncHit, n.span);
          _diagNestedAsyncRaw(_callees, n.span);
        }
      }
      // s440 fix round (F2) — a template literal's `${…}` interpolation is re-parsed
      // from raw text at emit time (emitServerTemplateLit), which awaits PEER calls
      // but has no nested-helper resolution: `${inner(1)}` rendered
      // `[object Promise]`. Fail closed. s441 — only a call INSIDE an interpolation
      // that resolves to a nested async helper counts (template text does not).
      if (n.kind === "lit" && n.litType === "template" && typeof n.raw === "string"
          && n.raw.includes("${")) {
        const _uses = rawAsyncUsesOf(n);
        if (_uses) {
          for (const c of _uses.calls) {
            if (!c.local) continue;
            if (c.root.kind === "stdlib") _diagAsyncStdlibSyncCb(c.name, n.span, c.root.via);
            else _diagSyncCb(c.name, n.span, c.root.via);
          }
        } else {
          _diagNestedAsyncRaw(extractCalleeNames(n.raw), n.span);
        }
      }

      // ss19 #12 (g-sql-in-arrow-body-invalid-js) — DIAGNOSTIC. A `?{}` SQL
      // block inside an arrow / function-expression body cannot be lowered: SQL
      // is lowered at the STATEMENT level of a server-function body (the per-stmt
      // sqlNode pass), but an arrow/lambda body parses as an OPAQUE escape-hatch
      // whose raw text is emitted VERBATIM (rewriteServerExprArrowBody). The
      // `?{...}` therefore leaks into the output as invalid JS — pre-fix this
      // surfaced as the generic E-CODEGEN-INVALID-LOGIC ("compiler defect, please
      // report it"), which hid the real, fixable cause. We diagnose it precisely
      // here. The `?{` + backtick signature (a SQL tagged-template opener) avoids
      // false-positives on a ternary-object (`cond?{a:1}:b` has no backtick).
      // Pushing a FATAL error also suppresses the emitted-JS parse gate (api.js
      // Bug 70 hasPriorFatalError), so the user sees ONE actionable diagnostic.
      if (n.kind === "escape-hatch" && typeof n.raw === "string"
          && (n.nativeKind === "ArrowFunctionExpression" || n.nativeKind === "FunctionExpression")
          && /\?\{\s*`/.test(n.raw)) {
        const _sp = (n.span ?? {}) as { file?: string; start?: number; end?: number; line?: number; col?: number };
        errors.push(new CGError(
          "E-SQL-009",
          "E-SQL-009: a `?{}` SQL block appears inside an arrow / lambda body, where the " +
          "compiler cannot lower it. SQL blocks are lowered at the STATEMENT level of a " +
          "server-function body; an arrow / lambda body is opaque to that pass, so the " +
          "`?{...}` would leak verbatim into the emitted JavaScript. Move the SQL into the " +
          "enclosing server function's body — e.g. replace `const ins = (x) => { ?{`...`}.run() }` " +
          "with a server function `function ins(x) { ?{`...`}.run() }` and call it — or hoist the " +
          "query to a `const` / `let` statement at the function-body level and reference the " +
          "result inside the arrow.",
          { file: filePath ?? _sp.file ?? "", start: _sp.start ?? 0, end: _sp.end ?? 0, line: _sp.line ?? 1, col: _sp.col ?? 1 },
          "error",
        ));
      }

      // (A nested function's parameter defaults are lowered and checked where the
      // function is emitted — emit-logic.ts `emitParamDefault`, s466 fix round 1:
      // one decision for every default, whatever the site.)

      for (const k in n) {
        const v = n[k];
        if (Array.isArray(v)) { for (const ch of v) _walk(ch); }
        else if (v && typeof v === "object") _walk(v);
      }
    };
    // s440 — the nested async helpers of every server fn, by name (for the raw-text
    // scans above — block-body callbacks, template interpolations, param defaults —
    // which have no structure to resolve lexically).
    const _nestedAsyncByName = new Map<string, AsyncRoot>();
    function _diagNestedAsyncRaw(callees: Iterable<string>, span: any): void {
      for (const c of callees) {
        const _local = _nestedAsyncByName.get(c);
        if (!_local) continue;
        if (_local.kind === "stdlib") _diagAsyncStdlibSyncCb(c, span, _local.via);
        else _diagSyncCb(c, span, _local.via);
      }
    }
    {
      const _seenN = new WeakSet<object>();
      const _gather = (n: any): void => {
        if (!n || typeof n !== "object" || _seenN.has(n)) return;
        _seenN.add(n);
        if (n.kind === "function-decl" && typeof n.name === "string") {
          const _r = localAsyncDeclRoot(n);
          if (_r) _nestedAsyncByName.set(n.name, _r);
        }
        for (const k in n) {
          if (k === "span") continue;
          const v = n[k];
          if (v && typeof v === "object") _gather(v);
        }
      };
      for (const { fnNode: _sfn } of serverFns) _gather(_sfn?.body);
    }
    for (const { fnNode: _sfn } of serverFns) {
      for (const _stmt of (_sfn?.body ?? [])) _walk(_stmt);
    }
    // §52.15.5 (S255) — the synthetic /__mountHydrate handler AND the SSR-compose
    // seed call a callable cell's init `loadX()` by its BARE name (emitExprField),
    // so `loadX` must be emitted as a module-scope callable, not only its route
    // handler `_scrml_handler_loadX_N`. Walk the callable-cell init exprs so their
    // peer callees register here → the bare `async function loadX` is emitted below.
    // (Pre-existing gap: §8.11 /__mountHydrate referenced the bare name but never
    // forced its emission — a dangling ReferenceError at runtime; the string-only
    // mount-hydrate unit tests never executed the route to catch it.)
    if (_needsMountHydrate) {
      for (const _cd of _mhCallableDecls) _walk((_cd as any).initExpr);
    }

    // #284 — EMISSION + AWAIT for a peer reached through a FIRST-CLASS REFERENCE.
    // The structured/raw scans above only discover a peer called by its DIRECT
    // name; a peer reached via `const p = groupByJob; p(rows)` (or a dispatch
    // table) is invisible to them, so the peer callable would never be emitted and
    // emit-expr's `await p(rows)` would reference an undefined symbol. Resolve each
    // server-fn body's indirect callees LOCALLY (the same resolver route-inference
    // used to ESCALATE them, so placement and emission agree), add every resolved
    // PEER to `_calledPeerNames` (→ its `async function` is emitted below), and
    // record the alias names so emit-expr awaits the call. Same-file peers only —
    // a peer is a same-file server fn by construction.
    for (const { fnNode: _sfn } of serverFns) {
      const _res = resolveIndirectCallees(_sfn?.body, fnParamNameSet(_sfn?.params));
      // EMISSION (`_calledPeerNames`) is file-wide: a peer is emitted if ANY body
      // indirect-calls it. AWAIT (`_peerAliasByFn`) is PER-BODY (FIX C).
      for (const _c of indirectResolvedCallees(_res)) {
        if (_serverFnPeerNames.has(_c)) _calledPeerNames.add(_c);
      }
      const _aliases = aliasNamesResolvingTo(_res, _serverFnPeerNames);
      if (_aliases.size > 0 && _sfn) _peerAliasByFn.set(_sfn, _aliases);

      // #284 dispatch-table (S304) — AWAIT: peer-bearing dispatch-object names so
      // emit-expr awaits a direct `t[k]()` / `t.k()` call (per-body). EMISSION: a
      // `const t = { k: peer }` REFERENCES the peer as a value, so the peer
      // callable must be emitted whether or not `t[k]()` is ever called (the bare
      // `{ k: peer }` reference would otherwise be a ReferenceError) — file-wide,
      // like the direct/indirect peer emission above.
      const _dispatchObjs = dispatchTableNamesWithPeers(_res, _serverFnPeerNames);
      if (_dispatchObjs.size > 0 && _sfn) _peerDispatchByFn.set(_sfn, _dispatchObjs);
      for (const _c of dispatchTablePeerMembers(_res, _serverFnPeerNames)) _calledPeerNames.add(_c);

      // #284 residual (S304) — EMISSION for a peer reached through an ALIAS that
      // is called ONLY inside a SQL `?{}` param or template-literal interpolation
      // (`const p = nextOrder; ?{`… ${p()} …`}`). `resolveIndirectCallees`'
      // `calledNames` sees only STRUCTURED `call` nodes, so a `p()` embedded in a
      // `sql` / `lit`-template raw text is invisible → `indirectResolvedCallees`
      // omits the target and the peer callable is never emitted. emit-expr STILL
      // lowers the interpolation to `await p()` (the AWAIT is binding-based via
      // `_peerAliasByFn`, above) → a dangling ReferenceError at runtime. The
      // direct-peer sibling of this recovery is the `lit`/`sql` raw scan in the
      // generic `_walk` above, but it keeps only DIRECT peer names; here we
      // resolve the recovered callee through THIS body's alias bindings. Over-
      // collection is harmless (an emitted-but-uncalled `async function` is dead
      // code — the established emission invariant); under-collection crashes.
      if (_res.bindings.size > 0) {
        const _rawAliasCallees = new Set<string>();
        const _collectRawCallees = (n: any): void => {
          if (!n || typeof n !== "object") return;
          if (Array.isArray(n)) { for (const c of n) _collectRawCallees(c); return; }
          if (n.kind === "lit" && n.litType === "template" && typeof n.raw === "string" && n.raw.includes("${")) {
            for (const c of extractCalleeNames(n.raw)) _rawAliasCallees.add(c);
          }
          if (n.kind === "sql") {
            const _sqlRaw = (typeof n.query === "string" ? n.query : "") + " " + (typeof n.body === "string" ? n.body : "");
            for (const c of extractCalleeNames(_sqlRaw)) _rawAliasCallees.add(c);
          }
          for (const key of Object.keys(n)) {
            if (key === "span" || key === "id" || key === "_scope" || key === "_record") continue;
            _collectRawCallees(n[key]);
          }
        };
        for (const _stmt of (_sfn?.body ?? [])) _collectRawCallees(_stmt);
        for (const _name of _rawAliasCallees) {
          const _targets = _res.bindings.get(_name);
          if (_targets) for (const _t of _targets) if (_serverFnPeerNames.has(_t)) _calledPeerNames.add(_t);
        }
      }
    }
  }

  for (const { fnNode, route } of serverFns) {
    if (route.serverCallersOnly === true) continue; // §13.4 — no route (see above)
    setServerSessionContextSpan({ ...(fnNode.span as object), file: filePath });
    const name: string = fnNode.name ?? "anon";
    const routeName: string = route.generatedRouteName;
    const path: string = route.explicitRoute ? route.explicitRoute : routePath(routeName);
    const params: any[] = fnNode.params ?? [];
    // Bug fix: strip :Type annotations from string params (e.g. "mario:Mario" → "mario")
    const fnParamNames: string[] = params.map((p: any, i: number) =>
      typeof p === "string" ? p.split(":")[0].trim() : (p.name ?? `_scrml_arg_${i}`)
    );

    // §36: SSE handler — server function* generators emit text/event-stream GET
    if (route.isSSE) {
      const handlerName = genVar(`handler_${name}`);
      const body: any[] = fnNode.body ?? [];

      lines.push(`async function ${handlerName}(_scrml_req) {`);

      lines.push(`  const _scrml_url = new _scrml_g.URL(_scrml_req.url, 'http://localhost');`);
      lines.push(`  const route = {`);
      lines.push(`    query: _scrml_g.Object.fromEntries(_scrml_url.searchParams),`);
      lines.push(`    lastEventId: _scrml_req.headers.get('Last-Event-ID') ?? null,`);
      lines.push(`  };`);

      // g-currentuser-plain-handler-dangling (S322) — insertion point for THIS SSE
      // handler's `@currentUser` binding, at handler scope (before the nested
      // `_scrml_gen` closure that reads it). The generator body below lowers a
      // `@currentUser.id` read to `_scrml_currentUser` (emit-expr.ts server path),
      // but — unlike the non-SSE route handler, which splices the binding after its
      // body (see `_cuBodyRefsCurrentUser` below) — the SSE path never bound it, so
      // the free `_scrml_currentUser` dangled → ReferenceError inside the stream. The
      // binding is spliced back in here once we can see the body referenced it. Same
      // construction as the serverLoad/SSR and route-handler paths (byte-identical:
      // `_scrml_current_user(_scrml_req)`), so no second identity derivation.
      const _sseCuInsertIdx = lines.length;

      // GITI-025 (giti inbound 2026-05-30): bind each `server function*`
      // parameter from `route.query`. The client EventSource stub
      // (emit-functions.ts SSE branch) encodes call args into the URL query
      // string using the param name verbatim (`?from=5`); here the handler
      // reads them back so the generator body's free references (e.g. `from`
      // in `for (let i = from; ...)`) resolve. Without this, the param is an
      // unbound identifier → ReferenceError → swallowed by the stream catch →
      // silent EMPTY stream. Query values arrive as STRINGS; emit a coercion
      // that recovers numbers/booleans while preserving genuine strings, so
      // `countdown(5)` counts numerically (§37.4 / §37.11 worked example).
      // Mirrors the non-SSE path's `const X = _scrml_body[...]` binding, but
      // sourced from `route.query` (SSE is a GET stream — no JSON body).
      // S144 (GITI-021 + GITI-022): SSE server-fn* body — shared per-function
      // opts so a `let`/`const` in an outer statement is visible to a nested
      // reassignment (declaredNames Set), mirroring the CSRF/non-CSRF handler
      // paths. SSE generators are not channel-owned, so channelOwnedCells stays
      // null here.
      const _serverFnOptsSSE = {
        boundary: "server" as const,
        ..._fnDbOpts(fnNode), // §8.1.1 — the nearest-scope handle of its `?{}` sites
        declaredNames: new Set<string>(fnParamNames),
        insideFunctionBody: true,
        // Issue #1: resolve sibling server-fn calls to in-process peer callables.
        serverFnNames: _serverFnPeerNames,
        serverFnPeerAliasNames: _peerAliasesFor(fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(fnNode),
        syncPeerCalls: _syncPeerCalls,
        // Issue #26: auto-await Promise-returning stdlib import calls.
        asyncCalleeMap: _asyncCalleeMap,
        asyncExportRegistry: _asyncExportRegistry,
        // g-value-native-map-set-server-runtime (Part A) — mirror of CSRF path.
        ...localMapSetOptsFor(fnNode),
      };
      // s466 fix round 1 — the auth gate runs BEFORE the query bindings, so an
      // unauthenticated request evaluates no parameter default.
      // Fork 2A: the cookie-session auth-check is web-app-only (a headless SSE
      // route gates via bearer, not `_scrml_auth_check` which is session-infra).
      if (authMiddlewareEntry && _webAppShape) {
        lines.push(`  // Auth check for SSE endpoint (compiler-generated)`);
        lines.push(`  const _scrml_authResult = _scrml_auth_check(_scrml_req);`);
        lines.push(`  if (_scrml_authResult) return _scrml_authResult;`);
      }

      // §7.3.2 (s466) — an omitted argument takes its parameter's default. The
      // client EventSource stub leaves an omitted argument out of the query
      // string, so a missing key is the omitted argument here. (The stub also
      // leaves out a `not` argument, so on this GET wire a `not` passed to a
      // defaulted parameter cannot be told from an omitted one.)
      const _sseParamDefaults = serverParamDefaults(params, filePath, _serverFnOptsSSE, fnNode, _atReadingServerFns, _placementOnlyServerFns);
      for (let _pi = 0; _pi < fnParamNames.length; _pi++) {
        const _pName = fnParamNames[_pi];
        const _pAbsent = _sseParamDefaults[_pi] ?? "null";
        // Absence is canonical JS `null` per SPEC §42.5/§42.8 (W-CG-UNDEFINED-
        // INTERPOLATION). The `=== null || === undefined` presence check is the
        // exempt paired form (route.query[k] is `undefined` for an absent key).
        lines.push(`  const ${_pName} = (() => { const _v = route.query[${JSON.stringify(_pName)}]; if (_v === null || _v === undefined) return ${_pAbsent}; if (_v === 'true') return true; if (_v === 'false') return false; if (_v !== '' && !_scrml_g.Number.isNaN(_scrml_g.Number(_v))) return _scrml_g.Number(_v); return _v; })();`);
      }

      lines.push(`  const _scrml_enc = new _scrml_g.TextEncoder();`);
      lines.push(`  const _scrml_stream = new _scrml_g.ReadableStream({`);
      lines.push(`    async start(_scrml_ctrl) {`);
      lines.push(`      try {`);
      lines.push(`        async function* _scrml_gen() {`);

      // (`_serverFnOptsSSE` is computed above the query bindings — s466: a
      // parameter default is lowered with the body's opts.)
      const _authorBodyStartSse = lines.length;
      for (const stmt of body) {
        const code = emitLogicNode(stmt, _serverFnOptsSSE);
        if (code) {
          for (const line of indentBodyLines(code, "          ")) {
            lines.push(line);
          }
        }
      }
      // §14.8.9 / E-PROTECT-005 — a `server function*` generator's yielded frames
      // are a client egress that runs through `_scrml_protect_redact` below, so
      // its body is a member of the same population as a server-fn body. A
      // yielded body-carrying `Response` is a compile error here; one that
      // arrives as residue (alias / `fetch` / `.clone()`) is refused at runtime
      // and — see the stream `catch` below — that refusal is OBSERVABLE, on both
      // an `event: error` frame and a server log line. An earlier draft of this
      // comment claimed the refusal was loud while the generic empty `catch` was
      // in fact swallowing it whole.
      _protectResponseGate(name, lines.slice(_authorBodyStartSse).join("\n"), fnNode.span, "statements");

      // g-currentuser-plain-handler-dangling (S322) — bind `@currentUser` for THIS
      // SSE handler if the generator body referenced it. Mirrors the non-SSE route
      // handler's `_cuBodyRefsCurrentUser` splice (checks EMITTED text, since
      // `@currentUser` reaches here through several lowerings). Gated on
      // `_currentUserAmbient` (a user `<currentUser>` cell shadows the ambient and is
      // never rebound) and on the absence of an existing binding (no duplicate
      // `const`). `_scrml_current_user` is present because a body read of
      // `@currentUser` forces `_needsSessionInfra` via `astReadsCurrentUserAmbient`.
      {
        const _sseCuBody = lines.slice(_sseCuInsertIdx);
        const _sseRefsCurrentUser = _sseCuBody.some((l) => l.includes("_scrml_currentUser"));
        const _sseAlreadyBound = _sseCuBody.some((l) =>
          l.includes("const _scrml_currentUser = _scrml_current_user("));
        if (_currentUserAmbient && _sseRefsCurrentUser && !_sseAlreadyBound) {
          lines.splice(_sseCuInsertIdx, 0, `  const _scrml_currentUser = _scrml_current_user(_scrml_req);`);
        }
      }

      // §14.8.9 — a `server function*` SSE generator is a compiler-emitted
      // client-egress serializer: each yielded `data:` frame crosses the wire.
      // Redact protected-origin columns at this sink (same treatment as the
      // server-fn return), gated on `_protectActive` so a non-protect SSE app
      // emits byte-identically and the redact is a runtime no-op on untagged
      // data (no over-strip). `_scrml_val.data` is the `{ event, data }` shape;
      // `_scrml_val` is the bare-value shape.
      const _sseEventData = _protectActive
        ? "_scrml_protect_redact(_scrml_val.data)"
        : "_scrml_val.data";
      const _sseBareData = _protectActive
        ? "_scrml_protect_redact(_scrml_val)"
        : "_scrml_val";
      lines.push(`        }`);
      lines.push(`        for await (const _scrml_val of _scrml_gen()) {`);
      lines.push(`          const _scrml_hasEvent = _scrml_val && typeof _scrml_val === 'object' && 'event' in _scrml_val && 'data' in _scrml_val;`);
      lines.push(`          let _scrml_chunk = '';`);
      lines.push(`          if (_scrml_hasEvent) {`);
      lines.push(`            _scrml_chunk += \`event: \${_scrml_val.event}\\n\`;`);
      lines.push(`            if (_scrml_val.id != null) _scrml_chunk += \`id: \${_scrml_val.id}\\n\`;`);
      lines.push(`            _scrml_chunk += \`data: \${_scrml_g.JSON.stringify(${_sseEventData})}\\n\\n\`;`);
      lines.push(`          } else {`);
      lines.push(`            if (_scrml_val && typeof _scrml_val === 'object' && 'id' in _scrml_val) {`);
      lines.push(`              _scrml_chunk += \`id: \${_scrml_val.id}\\n\`;`);
      lines.push(`            }`);
      lines.push(`            _scrml_chunk += \`data: \${_scrml_g.JSON.stringify(${_sseBareData})}\\n\\n\`;`);
      lines.push(`          }`);
      lines.push(`          _scrml_ctrl.enqueue(_scrml_enc.encode(_scrml_chunk));`);
      lines.push(`        }`);
      lines.push(`      } catch (_scrml_err) {`);
      lines.push(`        // Stream error — close the controller`);
      if (_protectActive) {
        // ⚑ A CONFIDENTIALITY REFUSAL MUST NOT LOOK LIKE A CLEAN END-OF-STREAM.
        // The `catch` above is deliberately empty for ordinary stream errors, and
        // that swallowed the §14.8.9 refusal too: a protect-active generator
        // yielding an aliased / `fetch`-derived `Response` — precisely the residue
        // the runtime limb exists to catch — ended the stream with a 200, no frame
        // and no log, indistinguishable from normal completion. The limb
        // designated THE GUARANTEE cannot be the silent one.
        //
        // Recognized by the tag `_scrml_protect_redact` sets, never by matching
        // the message text, and emitted ONLY when protect is active so a plain SSE
        // app is byte-unchanged. Every other stream error keeps its prior behaviour.
        lines.push(`        if (_scrml_err && _scrml_err.__scrml_protect_opaque) {`);
        lines.push(`          // §14.8.9 — surface the refusal on BOTH channels: the client gets a`);
        lines.push(`          // terminal \`error\` frame it can act on, the operator gets a log line.`);
        lines.push(`          _scrml_g.console.error("[scrml §14.8.9] " + _scrml_err.message);`);
        lines.push(`          try {`);
        lines.push(`            _scrml_ctrl.enqueue(_scrml_enc.encode('event: error\\n' + 'data: ' + _scrml_g.JSON.stringify({ error: { kind: "ProtectOpaqueEgress", message: "the server refused a stream frame it cannot redact: a \`protect=\` column could not be proven absent (SPEC §14.8.9)" } }) + '\\n\\n'));`);
        lines.push(`          } catch (_scrml_enqErr) { /* controller already closed — the log line still fired */ }`);
        lines.push(`        }`);
      }
      lines.push(`      } finally {`);
      // §19.10.6 (S449 review F1) — the stream's request scope may still own a
      // transaction: a client that disconnects while the generator is mid-transaction
      // ends the `for await` at the next frame (the enqueue throws), so the generator's
      // own COMMIT / ROLLBACK never runs. Roll it back and free the connection here —
      // otherwise every later statement on that handle waits forever. Not in `cancel()`:
      // the generator is still running then, and rolling back under it would let its
      // remaining statements autocommit. A module with no `?{}` handle carries no
      // transaction runtime: the line is removed again where the handles are declared
      // (SSE_STREAM_END_LINE).
      lines.push(SSE_STREAM_END_LINE);
      lines.push(`        _scrml_ctrl.close();`);
      lines.push(`      }`);
      lines.push(`    },`);
      lines.push(`    cancel() { /* client disconnected — cleanup handled in finally */ },`);
      lines.push(`  });`);
      lines.push(`  return new _scrml_g.Response(_scrml_stream, {`);
      lines.push(`    headers: {`);
      lines.push(`      'Content-Type': 'text/event-stream',`);
      lines.push(`      'Cache-Control': 'no-cache',`);
      lines.push(`      'Connection': 'keep-alive',`);
      lines.push(`    },`);
      lines.push(`  });`);
      lines.push(`}`);
      lines.push("");

      lines.push(`export const ${routeName} = {`);
      lines.push(`  path: ${JSON.stringify(path)},`);
      lines.push(`  method: "GET",`);
      // §40.3 — NO per-route `_scrml_mw_wrap` here. The onion now wraps top-level
      // dispatch (see the wrapper emission above + the `fetch` aggregate below);
      // wrapping here too would run `handle()` PRE twice on a route match.
      lines.push(`  handler: ${handlerName},`);
      lines.push(`};`);
      lines.push("");

      continue;
    }

    const httpMethod: string = route.explicitMethod ?? "POST";
    const isStateMutating: boolean = httpMethod !== "GET" && httpMethod !== "HEAD";
    // Fork 2A: `_webAppShape` — headless routes never emit cookie double-submit
    // CSRF (false → the per-route emit takes the non-CSRF `else` branch below, and
    // the baseline CSRF helper defs above are gated identically). Bearer-auth is
    // CSRF-exempt by construction, so a state-mutating headless route is clean.
    const useBaselineCsrf: boolean = !authMiddlewareEntry && isStateMutating && _webAppShape;

    // ----------------------------------------------------------------------
    // Ext 1 M1.5 — multi-stub emit.
    //
    // A non-CPS route, and a CPS route whose body forms a single server
    // batch, both emit exactly ONE handler + ONE route export — identical to
    // the pre-Ext-1 (A9 min-viable) shape.
    //
    // A CPS route whose multi-batch planner (M1.3) produced N>1 batches emits
    // N handlers — `<routeName>__batch_<i>` — and N route exports. Each batch
    // handler:
    //   - runs ONLY that batch's server statements (`batch.indices`),
    //   - gets its own Ext 4 `!`-wrap (every CPS stub is failable),
    //   - gets its own Ext 5 idempotency-key dedup middleware iff THIS batch's
    //     monotonicity verdict (M1.4) is "non-monotone" — monotone batches in
    //     a mixed function skip the dedup layer,
    //   - receives the original function params PLUS every prior batch's
    //     returned value (admissible cross-batch parameter forwarding, M1.3).
    //
    // `_emitBatches` is the per-route emission plan. For the single-handler
    // case it holds one entry whose `serverIndices` is the flat
    // `serverStmtIndices` (or `null` for a non-CPS route — meaning "emit the
    // whole body").
    const _cpsSplit: any = route.cpsSplit;
    const _serverBatches: any[] = (_cpsSplit && Array.isArray(_cpsSplit.serverBatches))
      ? _cpsSplit.serverBatches
      : [];
    const _isMultiBatch: boolean = !!_cpsSplit && _serverBatches.length > 1;
    type EmitBatch = {
      // Server-statement body indices for THIS batch. `null` = non-CPS route
      // (emit the entire body). Empty array = CPS route with no server work.
      serverIndices: number[] | null;
      // Per-batch monotonicity verdict (M1.4); drives the Ext 5 dedup gate.
      monotonicity: string | undefined;
      // 0-based batch ordinal; -1 for the single-handler (non-multi-batch) case.
      batchIndex: number;
      // The route name + path this batch's handler is exported under.
      batchRouteName: string;
      batchPath: string;
      // Names of the prior-batch result values forwarded into this batch's
      // handler as additional `_scrml_body` fields (cross-batch param
      // forwarding, M1.3). Each entry is the scrml cell name a prior batch
      // produced — the handler destructures it from `_scrml_body` and the
      // batch's server statements reference it directly. Empty for batch 0
      // and for the single-handler case.
      fwdResultNames: string[];
    };
    const _emitBatches: EmitBatch[] = [];
    if (_isMultiBatch) {
      // Multi-batch CPS route — one handler per batch. S462 P0 fix round 1: no
      // batch is forwarded a prior batch's result through the client (that value
      // came back as trusted input); route inference keeps every consumer of a
      // server value in the batch that produced it, or refuses.
      for (let _bi = 0; _bi < _serverBatches.length; _bi++) {
        const _b = _serverBatches[_bi];
        const _bIndices: number[] = Array.isArray(_b.indices)
          ? [..._b.indices].sort((a: number, c: number) => a - c)
          : [];
        _emitBatches.push({
          serverIndices: _bIndices,
          monotonicity: _b.monotonicity,
          batchIndex: _bi,
          batchRouteName: `${routeName}__batch_${_bi}`,
          batchPath: `${path}__batch_${_bi}`,
          // S462 P0 fix round 1 — never forwarded through the client (see emit-functions.ts).
          fwdResultNames: [],
        });
      }
    } else {
      // Single handler — non-CPS route, or a single-batch CPS route.
      _emitBatches.push({
        serverIndices: _cpsSplit ? _cpsSplit.serverStmtIndices : null,
        monotonicity: _cpsSplit ? cpsBatchMonotonicity(_cpsSplit, 0) : undefined,
        batchIndex: -1,
        batchRouteName: routeName,
        batchPath: path,
        fwdResultNames: [],
      });
    }

    for (const _batch of _emitBatches) {
      const _curRouteName: string = _batch.batchRouteName;
      const _curPath: string = _batch.batchPath;
      // Per-batch param list: the original function params, then each prior
      // batch's forwarded result. The handler destructures all of them from
      // `_scrml_body` identically — the wrapper (emit-functions.ts) places the
      // forwarded results into the request body.
      // S465 (§19.9.9.8 rule 4) — then the locals the client computed before the
      // function's first server statement (client data, sent like parameters).
      const paramNames: string[] = [...fnParamNames, ...cpsCarriedLocals(_cpsSplit), ..._batch.fwdResultNames];
      // S467 — a carried local is a name the author declared before the first server
      // statement; the batch may reassign it (`let blk = false … if (!@ok) { blk = true }`),
      // so it is bound the way the author bound it: `const` only for a `const`
      // declaration, `let` otherwise (a `const` binding of a `let` made the whole server
      // module fail to load: "This assignment will throw because blk is a constant").
      const _carriedSet = new Set<string>(cpsCarriedLocals(_cpsSplit).filter((n) => !fnParamNames.includes(n)));
      const _constDeclared = new Set<string>();
      for (const st of (Array.isArray(fnNode.body) ? fnNode.body : [])) {
        if (st && typeof st === "object" && (st as any).kind === "const-decl" && typeof (st as any).name === "string") {
          _constDeclared.add((st as any).name);
        }
      }
      const bindKw = (n: string): "const" | "let" => (_carriedSet.has(n) && !_constDeclared.has(n) ? "let" : "const");

      // The CPS-split view this batch's handler runs over. For the single-
      // handler case it is the route's own cpsSplit (or `null` for a non-CPS
      // route — handler emits the whole body). For a multi-batch route it is
      // a synthetic per-batch view: `serverStmtIndices` is THIS batch's index
      // set, and `returnVarName` is the cell this batch produces. The last
      // batch produces the function's final `returnVarName`; an earlier batch
      // produces whatever its last server statement is a `state-decl` for.
      const _batchBody: any[] = fnNode.body ?? [];
      let _batchReturnVar: string | null = null;
      if (_cpsSplit) {
        if (!_isMultiBatch) {
          _batchReturnVar = _cpsSplit.returnVarName ?? null;
        } else {
          // S462 — the batch's own last statement's cell, the last batch included.
          _batchReturnVar = multiBatchReturnCell(_batchBody, _batch.serverIndices ?? []);
        }
      }
      // The CPS view the existing handler-body emission consults. For the
      // single-handler case this IS `route.cpsSplit`; for a multi-batch route
      // it is the synthetic per-batch view described above.
      const cpsSplit: any = !_cpsSplit
        ? null
        : (_isMultiBatch
            ? { serverStmtIndices: _batch.serverIndices ?? [], returnVarName: _batchReturnVar }
            : _cpsSplit);
      // S462 P0 (§19.9.9.7) — how THIS batch returns its cell writes. The client
      // wrapper (emit-functions.ts) asks the same question with the same inputs.
      const _cellPlan = cpsSplit
        ? planBatchCellReturn(_batchBody, cpsSplit.serverStmtIndices, cpsSplit.returnVarName ?? null)
        : null;

    const handlerName = genVar(`handler_${name}`);
    // §20.5 (S265, i29e) — mark where this handler's body begins so the
    // route-export site below can detect whether the body lowered any
    // `session.*` builtin (to `_scrml_req._scrml_sess`) and, if so, wrap the
    // handler with the cookie-session write wrapper. Per-batch (handlerName is a
    // fresh genVar), so a multi-batch route wraps each batch independently.
    const _sessHandlerStartIdx = lines.length;
    lines.push(`async function ${handlerName}(_scrml_req) {`);

    lines.push(`  // route.query injection (SPEC §20.3)`);
    lines.push(`  const _scrml_url = new _scrml_g.URL(_scrml_req.url, 'http://localhost');`);
    lines.push(`  const route = { query: _scrml_g.Object.fromEntries(_scrml_url.searchParams) };`);
    // §20.5 — the insertion point for this handler's `@currentUser` binding. The
    // body below is emitted line-by-line and only THEN can we tell whether it
    // referenced `_scrml_currentUser` (a `?{}` may reach it through several
    // lowerings), so the binding is spliced back in here after the body closes —
    // see the `_cuBodyRefsCurrentUser` splice at the handler's `}`. Handler-scope
    // entry per the §20.5 resolver contract above ("bound at handler scope
    // entry"), which keeps it visible inside the nested `_scrml_result` IIFE the
    // baseline-CSRF path emits.
    const _cuInsertIdx = lines.length;

    // Fork 2A: cookie-session auth-check + auth-path CSRF are web-app-only (they
    // reference the `_needsSessionInfra` scaffold, gated identically above).
    if (authMiddlewareEntry && isStateMutating && _webAppShape) {
      lines.push(`  // Auth check (compiler-generated)`);
      lines.push(`  const _scrml_authResult = _scrml_auth_check(_scrml_req);`);
      lines.push(`  if (_scrml_authResult) return _scrml_authResult;`);
    }

    if (authMiddlewareEntry?.csrf === "auto" && isStateMutating && _webAppShape) {
      lines.push(`  // CSRF validation (compiler-generated, auth path — §40.2 session synchronizer token)`);
      lines.push(`  const _scrml_sessionForCsrf = _scrml_session_middleware(_scrml_req);`);
      lines.push(`  if (!_scrml_validate_csrf(_scrml_req, _scrml_sessionForCsrf)) {`);
      // §40.2: the authoritative token lives in the session, NOT a client-minted
      // cookie. Deliver it to the client on the 403 (mirrors the baseline 403's
      // Set-Cookie below) so the client's single-shot `_scrml_fetch_with_csrf_retry`
      // can echo the matching `X-CSRF-Token`. Readable + SameSite=Strict: a
      // cross-site forged POST sends no cookie and cannot read this response, so
      // it is still rejected — the token is only useful to the same-origin client.
      lines.push(`    const _scrml_csrf_403_headers = { "Content-Type": "application/json" };`);
      lines.push(`    if (_scrml_sessionForCsrf.csrfToken) {`);
      lines.push(`      _scrml_csrf_403_headers["Set-Cookie"] = \`scrml_csrf=\${_scrml_sessionForCsrf.csrfToken}; Path=/; SameSite=Strict\`;`);
      lines.push(`    }`);
      lines.push(`    return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: "CSRF validation failed" }), {`);
      lines.push(`      status: 403,`);
      lines.push(`      headers: _scrml_csrf_403_headers,`);
      lines.push(`    });`);
      lines.push(`  }`);
    }

    if (useBaselineCsrf) {
      lines.push(`  // Baseline CSRF: get or generate cookie token`);
      lines.push(`  const _scrml_csrf_token = _scrml_ensure_csrf_cookie(_scrml_req);`);
      lines.push(`  // CSRF validation (compiler-generated, baseline double-submit cookie)`);
      lines.push(`  if (!_scrml_validate_csrf(_scrml_req)) {`);
      // GITI-010: mint-on-403 bootstrap — include Set-Cookie so a cookie-less
      // first POST receives a token; client retries once with the new cookie.
      // _scrml_csrf_token is always valid here (existing or freshly-minted by
      // _scrml_ensure_csrf_cookie above). Re-emitting it on valid-cookie
      // requests is a no-op refresh.
      lines.push(`    return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: "CSRF validation failed" }), {`);
      lines.push(`      status: 403,`);
      lines.push(`      headers: {`);
      lines.push(`        "Content-Type": "application/json",`);
      lines.push(`        "Set-Cookie": \`scrml_csrf=\${_scrml_csrf_token}; Path=/; SameSite=Strict\`,`);
      lines.push(`      },`);
      lines.push(`    });`);
      lines.push(`  }`);
    }

    if (useBaselineCsrf) {
      // §8.9.2: implicit per-handler transaction envelope (Tier 1 coalescing).
      // §44.6: transactions deferred to SPEC-ISSUE-018 — use sql.unsafe()
      // for BEGIN/COMMIT/ROLLBACK on the same Bun.SQL connection.
      // S474 r1 — a `! -> SqlError` body the Batch Planner gave no §8.9.2 envelope gets its own
      // (`_bangEnvelopeOpen`). Where the §8.9.2 envelope IS emitted it already holds every query
      // the body reaches (the guard's request scope), and `_sqlPropagateCatch` on the body turns
      // a failed one into the error value that envelope rolls back on.
      const _envelope = needsImplicitEnvelope(name);
      const _bangOpen = _envelope ? null : _bangEnvelopeOpen(fnNode, name);
      // §8.1.1 (S451) — the envelope's BEGIN / COMMIT / ROLLBACK go to the handle the
      // body's `?{}` sites run on, so the transaction wraps the queries it is for.
      const _envDb: string = _fnDbVar(fnNode) ?? fallbackSqlHandle();
      // A9-Ext-4 D1 (2026-05-08): always-`!`-wrap CPS server endpoints.
      // For CPS-split functions, wrap the body in an outer try/catch that
      // serializes any thrown exception as a tagged scrml-error variant
      // (per §19.9.1 shape) with HTTP status 500. The CPS client wrapper
      // (emit-functions.ts D1 site) detects this shape and propagates it.
      const _ext4Wrap = !!route.cpsSplit;
      // A9 Ext 5 (§19.9.6): non-monotone CPS batches read the Idempotency-Key
      // header and consult the configured storage backend. On key-hit: return
      // the stored response without re-executing the body. On key-miss:
      // execute the body, store key+result, return. Monotone /
      // machine-intrinsic batches and non-CPS functions skip this layer.
      // Ext 1 M1.5: gated on THIS batch's own monotonicity verdict. In a
      // multi-batch route, only non-monotone batches' stubs pay the dedup tax;
      // for the single-handler case `_batch.monotonicity` is the M1.4
      // conservative-max aggregate (identical to the prior function-level gate).
      const _ext5Dedup = batchNeedsIdempotencyDedup(_batch.monotonicity);
      if (_ext5Dedup) {
        lines.push(`  // A9 Ext 5: idempotency-key dedup middleware (non-monotone CPS batch)`);
        lines.push(`  const _scrml_idem_key = _scrml_req.headers.get('Idempotency-Key');`);
        lines.push(`  if (_scrml_idem_key) {`);
        lines.push(`    const _scrml_idem_hit = await _scrml_idempotency_lookup(_scrml_idem_key);`);
        lines.push(`    if (_scrml_idem_hit) {`);
        lines.push(`      return new _scrml_g.Response(_scrml_idem_hit.response_body, {`);
        lines.push(`        status: _scrml_idem_hit.response_status,`);
        lines.push(`        headers: { "Content-Type": "application/json", "Set-Cookie": \`scrml_csrf=\${_scrml_csrf_token}; Path=/; SameSite=Strict\` },`);
        lines.push(`      });`);
        lines.push(`    }`);
        lines.push(`  }`);
      }
      if (_ext4Wrap) {
        lines.push(`  // A9-Ext-4 D1: CPS server-side error envelope`);
        lines.push(`  try {`);
      }
      // A no-argument server function does not require a request body: tolerate an
      // empty/absent one (an external, non-scrml-client caller POSTing with no body
      // would otherwise hit an uncaught `await req.json()` throw → 500). `_scrml_body`
      // stays defined for any server-mode `@cell` reads. The arg-bearing path keeps
      // the strict read — a missing body for a call that carries args IS an error.
      const _bodyRead = paramNames.length === 0
        ? `const _scrml_body = await _scrml_req.json().catch(() => ({}));`
        : `const _scrml_body = await _scrml_req.json();`;
      if (_envelope) {
        // §19.10.6 (S449) — read the request body BEFORE the transaction opens. A
        // transaction now holds its connection until it ends (other requests wait), so
        // a BEGIN issued ahead of `await _scrml_req.json()` would let one slow or
        // stalled upload hold the database for every request for as long as the client
        // chose. Same failure semantics: a body that does not parse still throws into
        // the same handler (and, for a CPS route, the same error envelope), now with
        // no transaction to roll back.
        lines.push(`  ${_bodyRead}`);
        lines.push(`  // §8.9.2 implicit per-handler transaction`);
        lines.push(`  await ${_envDb}.unsafe(${JSON.stringify(_implicitEnvelopeBeginFor(_envDb))});`);
        lines.push(`  try {`);
      }

      // §19.10.6 — read the request body before a transaction opens (see above).
      if (_bangOpen !== null) lines.push(`  ${_bodyRead}`);
      lines.push(_bangOpen !== null
        ? `  const _scrml_result = ${_bangOpen}(async () => {`
        : `  const _scrml_result = await (async () => {`);

      if (!_envelope && _bangOpen === null) lines.push(`    ${_bodyRead}`);

      const _ownerChannel = channelFnMap.get(name);
      // Bug-5 follow-on to C18 (§38.4, S83 Wave 4A): the V5-strict channel-
      // cell set visible to this function. Empty/`null` when the function
      // is not channel-owned; the emit-logic bare-expr server arm only
      // fires the broadcast-wire interception when this is non-null AND
      // contains the LHS cell name.
      const _channelOwnedCells = _ownerChannel ? channelCellMap.get(_ownerChannel) ?? null : null;

      // S144 (GITI-021 + GITI-022): a single per-function emit-logic opts object,
      // reused across every statement of this server-fn body so a `let`/`const`
      // declared in an outer statement is visible (via the shared `declaredNames`
      // Set) to a reassignment nested inside an if/for/while body. Without the
      // shared Set, each statement got fresh opts and a nested `label = expr`
      // reassignment of an already-declared `label` mis-lowered to `const label =
      // expr` (shadow / redeclare). Seed with the param names so a param
      // reassignment is also recognized as a rebind, and set
      // `insideFunctionBody: true` (mirrors the S34 client fix in
      // emit-functions.ts) so nested `@cell =` reassignments don't leak a
      // `_scrml_init_set` sidecar. `boundary` + `channelOwnedCells` thread the
      // GITI-020 broadcast-wire lowering through nested blocks.
      const _serverFnOpts = {
        boundary: "server" as const,
        ..._fnDbOpts(fnNode), // §8.1.1 — the nearest-scope handle of its `?{}` sites
        channelOwnedCells: _channelOwnedCells,
        declaredNames: new Set<string>(paramNames),
        insideFunctionBody: true,
        // Issue #1: resolve sibling server-fn calls to in-process peer callables.
        serverFnNames: _serverFnPeerNames,
        serverFnPeerAliasNames: _peerAliasesFor(fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(fnNode),
        syncPeerCalls: _syncPeerCalls,
        // Issue #26: auto-await Promise-returning stdlib import calls.
        asyncCalleeMap: _asyncCalleeMap,
        asyncExportRegistry: _asyncExportRegistry,
        // g-value-native-map-set-server-runtime (Part A): local map/set names so
        // `.insert`/`.add`/`.getOr`/bracket-read lower to the `_scrml_map_*`
        // runtime surface (empty → nothing spread → byte-unchanged).
        ...localMapSetOptsFor(fnNode),
      };

      // §7.3.2 (s466) — an omitted argument takes its parameter's default. The
      // CPS-forwarded batch results (`fwdResultNames`) are not parameters and
      // have none. A CPS-split function's default belongs to its CLIENT wrapper —
      // the function the caller calls (emit-functions.ts), which applies it and
      // always sends the value — so its server batch binds the plain value and
      // never evaluates the default a second time, on the wrong side (s466 fix
      // round 1: a client-side default such as `= @n` lowered here read an
      // untransported `_scrml_body["n"]`).
      const _paramDefaults = _cpsSplit ? [] : serverParamDefaults(params, filePath, _serverFnOpts, fnNode, _atReadingServerFns, _placementOnlyServerFns);
      for (let i = 0; i < paramNames.length; i++) {
        lines.push(serverBodyParamLine(paramNames[i], _paramDefaults[i] ?? null, "    ", bindKw(paramNames[i])));
      }

      // §53.9.4: Emit server-side boundary checks for predicated params (baseline CSRF path).
      for (let i = 0; i < params.length; i++) {
        const _pParam = params[i];
        const _pAnnotation = (typeof _pParam === "object" && _pParam !== null) ? (_pParam as any).typeAnnotation : null;
        if (_pAnnotation) {
          const _pParsed = refinementOf((_pParam as any).refinement); // S458 one reader: the TS-resolved refinement
          if (_pParsed) {
            const _pLines = emitServerRefinementCheck(_pParsed, paramNames[i], name, "    ");
            // ⚑ GATED ON `_protectActive`. The mark only means anything to the
            // §14.8.9 guard, which only exists on a protect path — but emitting
            // it unconditionally referenced `_scrml_protect_mediated`, which
            // satisfies the helper-injection gate at the bottom of this file and
            // dragged the whole 127-line `SERVER_PROTECT_HELPER` into apps that
            // declare no `protect=` column at all. MEASURED on a `protect=`-free
            // app with one predicated param: the helper was ~66% of the emitted
            // module and every function in it was dead. That gate's own comment
            // promises a non-protect app is byte-unchanged; this keeps it true.
            const _pOut = _protectActive
              ? _markMediatedResponses(_pLines, "§53.9.4 E-CONTRACT-001-RT param check")
              : _pLines;
            for (const l of _pOut) lines.push(l);
          }
        }
      }

      // C18 (§38.6): if this server function is declared inside a channel
      // body, inject `broadcast(data)` / `disconnect()` as locals so the
      // user's body can call them. Functions outside any channel scope get
      // no injection — references to broadcast/disconnect there fire
      // E-CHANNEL-004 (or, today, the typer's E-SCOPE-001 fallback).
      // (`_ownerChannel` and the body opts are computed above the parameter
      // bindings — s466: a parameter default is lowered with the body's opts.)
      if (_ownerChannel) {
        for (const l of emitBroadcastInjection(_ownerChannel, "    ")) lines.push(l);
      }

      const body: any[] = fnNode.body ?? [];
      // ⚑ THE E-PROTECT-005 SCAN WINDOW OPENS **HERE**, NOT AT THE IIFE, AND THE
      // DIFFERENCE IS A BUILD-BREAKING FALSE POSITIVE. Between the IIFE opener and
      // this point the compiler emits its OWN `new Response(...)`: the §53.9.4
      // `E-CONTRACT-001-RT` boundary check (`emitServerParamCheck`,
      // `emit-predicates.ts:250`) returns a 400 `Response` from inside the IIFE.
      // With the window opened at the IIFE, EVERY `protect=` app with a predicated
      // server-fn parameter fired E-PROTECT-005 on the compiler's own emission —
      // REPRODUCED during this arc's adversarial pass on `auth="none"` +
      // `protect=` + `id: number(>0 && <10000)`, which took the baseline-CSRF arm
      // and failed the build with a confidentiality error about code the author
      // never wrote. The window must contain ONLY author-lowered lines.
      const _authorBodyStartCsrf = lines.length;
      // S465 (§19.9.9.8 rule 4) — a nested function declared before the first server
      // statement and called by server work stays in the browser and is ALSO declared
      // here (route inference admits only functions that run identically on either side).
      if (cpsSplit) {
        for (const _k of cpsCarriedFunctionIndices(_cpsSplit)) {
          if (_k >= body.length) continue;
          const _fnCode = serverRewriteEmitted(emitLogicNode(body[_k], _serverFnOpts));
          if (_fnCode) for (const line of indentBodyLines(_fnCode, "    ")) lines.push(line);
        }
      }
      // `cpsSplit` is the per-batch CPS view hoisted at the top of the batch
      // loop — for a multi-batch route it carries THIS batch's index set; for
      // the single-handler case it is `route.cpsSplit` verbatim.

      if (cpsSplit && _cellPlan && _cellPlan.mode === "cells") {
        // S462 P0 (§19.9.9.7) — the batch returns the final values of the cells it wrote.
        const _cells = emitCpsCellsBatchBody(name, body, cpsSplit.serverStmtIndices, _cellPlan.cells, _serverFnOpts, "    ", fnNode.span, _cellPlan.exits);
        if (_cells.error) errors.push(_cells.error);
        for (const l of _cells.lines) lines.push(l);
      } else if (cpsSplit) {
        for (const idx of cpsSplit.serverStmtIndices) {
          if (idx < body.length) {
            const _rawStmt = body[idx];
            // S455 (§19.8.3) — `@c = ?{…} !{…}`: the guard wraps the cell write.
            const _handledInner = handledSqlGuardInner(_rawStmt);
            const stmt = _handledInner ?? _rawStmt;
            if (stmt && stmt.kind === "state-decl" && cpsSplit.returnVarName === stmt.name) {
              if (_handledInner) {
                // The server runs the handled query and its (value) arms; the
                // guarded value is the batch's return, written into the cell by
                // the client continuation exactly as the unhandled form's is.
                // Route inference splits only a guard whose arms are values.
                const _guardCode = serverRewriteEmitted(emitLogicNode({
                  ..._rawStmt,
                  guardedNode: { kind: "const-decl", name: "_scrml_cps_return", init: stmt.init ?? "", initExpr: stmt.initExpr, sqlNode: stmt.sqlNode, span: stmt.span },
                }, _serverFnOpts));
                if (_guardCode) {
                  for (const line of indentBodyLines(_guardCode, "    ")) lines.push(line);
                }
                continue;
              }
              // fix-cg-cps-return-sql-ref-placeholder (S40 follow-up): when the
              // continuation is `@x = ?{...}.method()`, the AST builder attached
              // a structured `sqlNode` so we can route through emit-logic case
              // "sql" instead of `emitExprField(initExpr, init, ...)` — which
              // would otherwise produce `/_* sql-ref:N *_/` from the SQL-placeholder
              // ExprNode that safeParseExprToNode preprocesses `?{}` into.
              if (stmt.sqlNode && stmt.sqlNode.kind === "sql") {
                const sqlStmt = serverRewriteEmitted(emitLogicNode(stmt.sqlNode, { boundary: "server", ..._fnDbOpts(fnNode), channelOwnedCells: _channelOwnedCells, serverFnNames: _serverFnPeerNames, serverFnPeerAliasNames: _peerAliasesFor(fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(fnNode), syncPeerCalls: _syncPeerCalls })) ?? "";
                const sqlExpr = sqlStmt.replace(/;\s*$/, "");
                lines.push(`    const _scrml_cps_return = ${sqlExpr};`);
                continue;
              }
              // M-7C-D-12 Track 3: scrml absence sentinel is JS `null` per §42.5/§42.8.
              // The literal string "undefined" used as a fallback default would interpolate
              // the JS `undefined` keyword into compiled output, which is forbidden in scrml-
              // semantics output (OQ-5(a) ratified S90 → use "null" instead).
              const initExpr = emitExprField(stmt.initExpr, stmt.init ?? "null", { mode: "server", serverFnNames: _serverFnPeerNames, serverFnPeerAliasNames: _peerAliasesFor(fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(fnNode), syncPeerCalls: _syncPeerCalls });
              lines.push(`    const _scrml_cps_return = ${initExpr};`);
              continue;
            }
            const code = serverRewriteEmitted(emitLogicNode(_rawStmt, _serverFnOpts));
            if (code) {
              for (const line of indentBodyLines(code, "    ")) {
                lines.push(line);
              }
            }
          }
        }
        if (cpsSplit.returnVarName && cpsSplit.serverStmtIndices.length > 0) {
          const lastServerIdx = cpsSplit.serverStmtIndices[cpsSplit.serverStmtIndices.length - 1];
          const lastStmt = body[lastServerIdx];
          const _lastDecl = handledSqlGuardInner(lastStmt) ?? lastStmt; // S455 — a handled `?{}` declaration
          if (_lastDecl && _lastDecl.kind === "state-decl" && _lastDecl.name === cpsSplit.returnVarName) {
            lines.push(`    return _scrml_cps_return;`);
          } else if (_lastDecl && (_lastDecl.kind === "let-decl" || _lastDecl.kind === "const-decl")) {
            lines.push(`    return ${_lastDecl.name};`);
          } else if (lastStmt && lastStmt.kind === "bare-expr") {
            const emitted = serverRewriteEmitted(emitLogicNode(lastStmt, _serverFnOpts));
            if (emitted) {
              const returnExpr = emitted.replace(/;$/, "");
              lines.push(`    return ${returnExpr};`);
            }
          }
        }
      } else {
        for (const stmt of body) {
          // S458 slice 2 — a refined parameter is judged by the §53.9.4 400 check
          // written above (the route boundary); its body guard statement is not
          // emitted a second time here.
          if (stmt && stmt.refineParamGuard) continue;
          const code = serverRewriteEmitted(emitLogicNode(stmt, _serverFnOpts));
          if (code) {
            for (const line of indentBodyLines(code, "    ")) {
              lines.push(line);
            }
          }
        }
      }


      // §14.8.9 / E-PROTECT-005 — scan THIS author body (protect-active only).
      _protectResponseGate(name, lines.slice(_authorBodyStartCsrf).join("\n"), fnNode.span, "statements");

      // §20.1 (S473) — a server-side navigate() ends the body by throwing the navigation
      // signal; this catch answers it (stripped below from a bundle that never navigates).
      // §19.8.2 (S474 ruling 3) — a declared-`!` body's failed query becomes the SqlError
      // value: inside `_scrml_sql_bang_envelope` (after its ROLLBACK), or `_sqlPropagateCatch`
      // in a file with no database. The navigate catch stays on the body itself, so a
      // navigation still commits.
      lines.push(_bangOpen !== null
        ? `  })()${NAV_SETTLE_CATCH});`
        : `  })()${_sqlPropagateCatch(fnNode, name)}${NAV_SETTLE_CATCH};`);
      if (_envelope) {
        // §8.9.2 (S449 ruling D) — the envelope ROLLs BACK on a `fail` exit as well as
        // on an exception; only a successful completion commits. A `fail` (and a `?`
        // propagating a callee's failure — §19.5.2: `?` IS a `fail`) does not throw: it
        // RETURNS the error envelope, so the handler's result is the one place every
        // fail exit, at any depth, is observable. Before S449 this always committed,
        // and a handler that failed after two UPDATEs persisted both
        // (g-implicit-handler-tx-commits-on-fail). The error value still goes to the
        // caller unchanged (the response below).
        lines.push(`  if (_scrml_result !== null && typeof _scrml_result === "object" && _scrml_result.__scrml_error === true) {`);
        lines.push(`    await ${_envDb}.unsafe("ROLLBACK"); // §8.9.2: a \`fail\` exit rolls the implicit transaction back`);
        lines.push(`  } else {`);
        lines.push(`    await ${_envDb}.unsafe("COMMIT");`);
        lines.push(`  }`);
      }
      // §12.5 — the OPAQUE-RESULT guard. THIS ARM HAD NONE UNTIL S405: an author
      // `Response` fell straight into `JSON.stringify` below, and a deliberate 403
      // came back `200 / application/json / "{}"` — MEASURED on the wire at
      // `8fa6854d`, exit 0, no diagnostic. The `auth="required"` arm has carried
      // the guard since #452; this arm is the same shape and was simply missed.
      // Zero confidentiality delta on the passthrough branch — nothing was being
      // protected here anyway; see `_opaqueResultGuard` for the protect branch.
      //
      // Placed AFTER the §8.9.2 COMMIT and BEFORE the redact: an author `Response`
      // is still a SUCCESSFUL handler return (the body ran to completion), so the
      // transaction commits exactly as it does for a plain value. Placing it above
      // the COMMIT would silently leave the envelope open on this shape.
      for (const l of _opaqueResultGuard("_scrml_result", "  ")) lines.push(l);
      // M-7C-D-12 Track 2 (§57 Wire Format): when the declared return type
      // is `T | not` (absence is a legitimate variant), wrap the success
      // result through `_scrml_wire_encode` so scrml-absence serializes as
      // the canonical envelope `{ __scrml_absent: true }` instead of raw
      // JSON `null`. For pure-`T` returns, keep the legacy raw `?? null`
      // emission — a `null` slipping through there is a bug, NOT scrml-
      // absence, and should not be encoded as such.
      const _retAnnotCsrf = (fnNode as { returnTypeAnnotation?: string }).returnTypeAnnotation;
      const _wireWrapCsrf = returnTypeAllowsAbsence(_retAnnotCsrf);
      // §14.8.9 — redact protected-origin columns at the egress sink BEFORE the
      // §57 wire envelope. `_scrml_result` is THIS route's client-facing result
      // (a peer-helper's internal return is a separate `async function` whose
      // returns are NOT redacted — server-internal data flow keeps the column).
      const _resultBaseCsrf = _egressRedact("_scrml_result");
      const _resultExprCsrf = _wireWrapCsrf
        ? `_scrml_wire_encode(${_resultBaseCsrf})`
        : `${_resultBaseCsrf} ?? null`;
      // A9 Ext 5: store the success result under the idempotency key so a
      // retry returns the same payload without re-executing the body.
      if (_ext5Dedup) {
        lines.push(`  // A9 Ext 5: store success response under idempotency key`);
        lines.push(`  const _scrml_resp_body = _scrml_g.JSON.stringify(${_resultExprCsrf});`);
        lines.push(`  if (_scrml_idem_key) {`);
        lines.push(`    await _scrml_idempotency_store(_scrml_idem_key, _scrml_resp_body, 200);`);
        lines.push(`  }`);
        lines.push(`  return new _scrml_g.Response(_scrml_resp_body, {`);
      } else {
        lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify(${_resultExprCsrf}), {`);
      }
      lines.push(`    status: 200,`);
      lines.push(`    headers: {`);
      lines.push(`      "Content-Type": "application/json",`);
      lines.push(`      "Set-Cookie": \`scrml_csrf=\${_scrml_csrf_token}; Path=/; SameSite=Strict\`,`);
      lines.push(`    },`);
      lines.push(`  });`);
      if (_envelope) {
        lines.push(`  } catch (_scrml_batch_err) {`);
        // ⚑ THE ROLLBACK MUST NOT BE ABLE TO REPLACE THE ERROR IT IS CLEANING UP
        // AFTER. This `try` spans PAST the `COMMIT` above — the egress guard and
        // the §14.8.9 redact both run inside it — so a throw from the redact
        // arrives here with the transaction ALREADY COMMITTED. A bare
        // `unsafe("ROLLBACK")` then fails with "no transaction is active", and
        // because that failure happens BEFORE `throw _scrml_batch_err`, the SQL
        // error propagates and the original one is lost: an adopter refused for a
        // confidentiality reason got a confusing SQL 500 instead of the §14.8.9
        // message. Before S405 nothing on this path could throw after the COMMIT,
        // so the masking was unreachable; the runtime refusal made it reachable.
        // Swallowing a rollback failure is right in BOTH directions: if there is
        // no transaction there is nothing to roll back, and if there is one and
        // the rollback genuinely failed, the original error is still the one the
        // operator needs to see first.
        lines.push(`    try { await ${_envDb}.unsafe("ROLLBACK"); } catch (_scrml_rb_err) { /* already committed, or the connection is gone — never mask _scrml_batch_err */ }`);
        lines.push(`    throw _scrml_batch_err;`);
        lines.push(`  }`);
      }
      // A9-Ext-4 D1 close: catch any thrown error from the CPS body and
      // serialize as a tagged scrml-error variant (per §19.9.1).
      if (_ext4Wrap) {
        lines.push(`  } catch (_scrml_cps_err) {`);
        for (const l of _cpsErrorPrologue(name)) lines.push(l);
        lines.push(`    const _scrml_error_payload = (_scrml_cps_err && typeof _scrml_cps_err === 'object' && _scrml_cps_err.__scrml_error)`);
        lines.push(`      ? _scrml_cps_err`);
        lines.push(`      : { __scrml_error: true, type: "CpsError", variant: "ServerError", data: { message: ${_cpsErrorMessage}, fn: ${JSON.stringify(name)} } };`);
        lines.push(`    return new _scrml_g.Response(_scrml_g.JSON.stringify(${_cpsErrorPayloadExpr}), {`);
        lines.push(`      status: 500,`);
        lines.push(`      headers: {`);
        lines.push(`        "Content-Type": "application/json",`);
        lines.push(`        "Set-Cookie": \`scrml_csrf=\${_scrml_csrf_token}; Path=/; SameSite=Strict\`,`);
        lines.push(`      },`);
        lines.push(`    });`);
        lines.push(`  }`);
      }
    } else {
      // A no-argument server function does not require a request body — tolerate an
      // empty/absent one (see the baseline-CSRF path above). Arg-bearing calls keep
      // the strict read.
      lines.push(
        paramNames.length === 0
          ? `  const _scrml_body = await _scrml_req.json().catch(() => ({}));`
          : `  const _scrml_body = await _scrml_req.json();`,
      );

      const _ownerChannelNonCsrf = channelFnMap.get(name);
      // Bug-5 follow-on to C18 (§38.4): mirror of the CSRF-path cell-set
      // computation above. Threaded into emit-logic opts so the bare-expr
      // server arm lowers channel-cell writes to broadcast frames.
      const _channelOwnedCellsNonCsrf = _ownerChannelNonCsrf ? channelCellMap.get(_ownerChannelNonCsrf) ?? null : null;

      // S144 (GITI-021 + GITI-022): per-function shared emit-logic opts —
      // mirror of the CSRF path above (see comment there).
      const _serverFnOptsNonCsrf = {
        boundary: "server" as const,
        ..._fnDbOpts(fnNode), // §8.1.1 — the nearest-scope handle of its `?{}` sites
        channelOwnedCells: _channelOwnedCellsNonCsrf,
        declaredNames: new Set<string>(paramNames),
        insideFunctionBody: true,
        // Issue #1: resolve sibling server-fn calls to in-process peer callables.
        serverFnNames: _serverFnPeerNames,
        serverFnPeerAliasNames: _peerAliasesFor(fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(fnNode),
        syncPeerCalls: _syncPeerCalls,
        // Issue #26: auto-await Promise-returning stdlib import calls.
        asyncCalleeMap: _asyncCalleeMap,
        asyncExportRegistry: _asyncExportRegistry,
        // g-value-native-map-set-server-runtime (Part A) — mirror of CSRF path.
        ...localMapSetOptsFor(fnNode),
      };

      // §7.3.2 (s466) — an omitted argument takes its parameter's default
      // (mirror of the CSRF path above).
      const _paramDefaultsNonCsrf = _cpsSplit ? [] : serverParamDefaults(params, filePath, _serverFnOptsNonCsrf, fnNode, _atReadingServerFns, _placementOnlyServerFns);
      for (let i = 0; i < paramNames.length; i++) {
        lines.push(serverBodyParamLine(paramNames[i], _paramDefaultsNonCsrf[i] ?? null, "  ", bindKw(paramNames[i])));
      }

      // §53.9.4: Emit server-side boundary checks for predicated params (non-CSRF path).
      for (let i = 0; i < params.length; i++) {
        const _pParam = params[i];
        const _pAnnotation = (typeof _pParam === "object" && _pParam !== null) ? (_pParam as any).typeAnnotation : null;
        if (_pAnnotation) {
          const _pParsed = refinementOf((_pParam as any).refinement); // S458 one reader: the TS-resolved refinement
          if (_pParsed) {
            const _pLines = emitServerRefinementCheck(_pParsed, paramNames[i], name, "  ");
            for (const l of _pLines) lines.push(l);
          }
        }
      }

      // C18 (§38.6): broadcast/disconnect injection for channel-owned server
      // functions on the non-CSRF (auth-managed) path. Mirror of the CSRF
      // path injection above.
      // (`_ownerChannelNonCsrf` and the body opts are computed above the
      // parameter bindings — s466: a parameter default is lowered with them.)
      if (_ownerChannelNonCsrf) {
        for (const l of emitBroadcastInjection(_ownerChannelNonCsrf, "  ")) lines.push(l);
      }

      const body: any[] = fnNode.body ?? [];
      // `cpsSplit` is the per-batch CPS view hoisted at the top of the batch
      // loop (mirror of the CSRF path above).

      // A9-Ext-4 D1 (2026-05-08): always-`!`-wrap CPS server endpoints (non-CSRF path).
      // Mirror of the useBaselineCsrf=true site above. For CPS-split functions,
      // wrap the body in an outer try/catch that returns a tagged scrml-error
      // shape on any throw (network/SQL/validation/etc).
      const _ext4WrapNonCsrf = !!route.cpsSplit;
      // A9 Ext 5 (§19.9.6): non-monotone CPS batches read the Idempotency-Key
      // header and consult the configured storage backend (mirror of CSRF
      // path above). Ext 1 M1.5: gated on THIS batch's own monotonicity verdict.
      const _ext5DedupNonCsrf = batchNeedsIdempotencyDedup(_batch.monotonicity);
      if (_ext5DedupNonCsrf) {
        lines.push(`  // A9 Ext 5: idempotency-key dedup middleware (non-monotone CPS batch)`);
        lines.push(`  const _scrml_idem_key = _scrml_req.headers.get('Idempotency-Key');`);
        lines.push(`  if (_scrml_idem_key) {`);
        lines.push(`    const _scrml_idem_hit = await _scrml_idempotency_lookup(_scrml_idem_key);`);
        lines.push(`    if (_scrml_idem_hit) {`);
        lines.push(`      return new _scrml_g.Response(_scrml_idem_hit.response_body, {`);
        lines.push(`        status: _scrml_idem_hit.response_status,`);
        lines.push(`        headers: { "Content-Type": "application/json" },`);
        lines.push(`      });`);
        lines.push(`    }`);
        lines.push(`  }`);
      }
      if (_ext4WrapNonCsrf) {
        lines.push(`  // A9-Ext-4 D1: CPS server-side error envelope`);
        lines.push(`  try {`);
      }

      // Capture the body's value into `_scrml_result` via an inner async IIFE,
      // so the handler can envelope it as a `Response` below.
      //
      // g-authed-server-fn-route-returns-bare-value-not-response (S325): this
      // wrap used to be CONDITIONAL (`_ext5DedupNonCsrf || _protectActive ||
      // _tenantActive`), and without it the adopter's `return` became the
      // HANDLER's `return` verbatim — a bare JS value handed straight to the
      // host. Both hosts the compiler ships dispatch with
      // `return route.handler(req)` (`dev.js`, the built `_server.js`).
      //
      // What Bun actually does with that, MEASURED over a real socket on Bun
      // 1.3.14 — and the two halves are different, which is the whole reason
      // this leaked so quietly:
      //   WIRE  — `200 text/plain;charset=utf-8` with the CONSTANT body
      //           "Welcome to Bun! To get started, return a Response object."
      //           for EVERY non-Response return (string, number, object,
      //           undefined, null alike). The adopter's value never reaches the
      //           client at all; it is dropped, not transmitted.
      //   STDERR— `error: Expected a Response object, but received '<value>'`,
      //           and ONLY for `undefined` / `null`. A bare `"ok"` / `42` /
      //           `{…}` return logs NOTHING.
      // So: the auth gate passed, the CSRF gate passed, the body ran, the value
      // was correct — and the client got a fixed English sentence while the
      // server was, for the common shapes, completely silent about it.
      //
      // The emitted client stub has always done `await _scrml_resp.json()`
      // (emit-functions.ts), which throws on that text/plain body — so the wire
      // contract the client expects is the one emitted here.
      //
      // **Route handlers SHALL return a `Response`** — unconditionally, on every
      // path, in every combination of `auth=` / `protect=` / tenant / `csrf=` /
      // idempotency. The `useBaselineCsrf` branch above already did; this branch
      // now mirrors its envelope (status 200, `Content-Type: application/json`,
      // `JSON.stringify` body) MINUS the baseline double-submit `Set-Cookie`,
      // which is that branch's own `_scrml_csrf_token` and does not exist here.
      //
      // Load-bearing side effect: `_scrml_session_cookie_wrap` appends its
      // `Set-Cookie: <sid>` onto the handler's return value and skips when that
      // value has no `.headers`. A bare return therefore also dropped the §20.5
      // session-establishment cookie silently — the store record was written and
      // the browser never got the sid.
      const _bodyIndentNonCsrf = "    ";
      // S474 r1 — a `! -> SqlError` body runs in its own transaction (`_bangEnvelopeOpen`).
      const _bangOpenNonCsrf = _bangEnvelopeOpen(fnNode, name);
      lines.push(_bangOpenNonCsrf !== null
        ? `  const _scrml_result = ${_bangOpenNonCsrf}(async () => {`
        : `  const _scrml_result = await (async () => {`);
      // The E-PROTECT-005 scan window. It is tight HERE for a different reason
      // than on the baseline-CSRF arm, and the difference is worth stating so a
      // future edit does not "harmonize" the two: on THIS arm the compiler's own
      // §53.9.4 `E-CONTRACT-001-RT` 400-`Response` is emitted at HANDLER scope,
      // ABOVE the IIFE, so it is already outside the window. On the CSRF arm the
      // same check is emitted INSIDE the IIFE, which is why that window has to
      // open later — see the ⚑ note there. Opening this one at the IIFE is
      // correct only as long as nothing compiler-emitted is added between here
      // and the author-body loop below.
      const _authorBodyStartNonCsrf = lines.length;
      // S465 (§19.9.9.8 rule 4) — a nested function declared before the first server
      // statement and called by server work stays in the browser and is ALSO declared
      // here (route inference admits only functions that run identically on either side).
      if (cpsSplit) {
        for (const _k of cpsCarriedFunctionIndices(_cpsSplit)) {
          if (_k >= body.length) continue;
          const _fnCode = serverRewriteEmitted(emitLogicNode(body[_k], _serverFnOptsNonCsrf));
          if (_fnCode) for (const line of indentBodyLines(_fnCode, _bodyIndentNonCsrf)) lines.push(line);
        }
      }

      if (cpsSplit && _cellPlan && _cellPlan.mode === "cells") {
        // S462 P0 (§19.9.9.7) — the batch returns the final values of the cells it wrote.
        const _cells = emitCpsCellsBatchBody(name, body, cpsSplit.serverStmtIndices, _cellPlan.cells, _serverFnOptsNonCsrf, _bodyIndentNonCsrf, fnNode.span, _cellPlan.exits);
        if (_cells.error) errors.push(_cells.error);
        for (const l of _cells.lines) lines.push(l);
      } else if (cpsSplit) {
        for (const idx of cpsSplit.serverStmtIndices) {
          if (idx < body.length) {
            const _rawStmt = body[idx];
            // S455 (§19.8.3) — `@c = ?{…} !{…}`: the guard wraps the cell write.
            const _handledInner = handledSqlGuardInner(_rawStmt);
            const stmt = _handledInner ?? _rawStmt;
            if (stmt && stmt.kind === "state-decl" && cpsSplit.returnVarName === stmt.name) {
              if (_handledInner) {
                // The server runs the handled query and its (value) arms; the
                // guarded value is the batch's return, written into the cell by
                // the client continuation exactly as the unhandled form's is.
                // Route inference splits only a guard whose arms are values.
                const _guardCode = serverRewriteEmitted(emitLogicNode({
                  ..._rawStmt,
                  guardedNode: { kind: "const-decl", name: "_scrml_cps_return", init: stmt.init ?? "", initExpr: stmt.initExpr, sqlNode: stmt.sqlNode, span: stmt.span },
                }, _serverFnOptsNonCsrf));
                if (_guardCode) {
                  for (const line of indentBodyLines(_guardCode, _bodyIndentNonCsrf)) lines.push(line);
                }
                continue;
              }
              // fix-cg-cps-return-sql-ref-placeholder (S40 follow-up): mirror of
              // the useBaselineCsrf=true CPS site above. Route SQL-init reactive
              // decls through emit-logic case "sql" via the structured sqlNode.
              if (stmt.sqlNode && stmt.sqlNode.kind === "sql") {
                const sqlStmt = serverRewriteEmitted(emitLogicNode(stmt.sqlNode, { boundary: "server", ..._fnDbOpts(fnNode), channelOwnedCells: _channelOwnedCellsNonCsrf, serverFnNames: _serverFnPeerNames, serverFnPeerAliasNames: _peerAliasesFor(fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(fnNode), syncPeerCalls: _syncPeerCalls })) ?? "";
                const sqlExpr = sqlStmt.replace(/;\s*$/, "");
                lines.push(`${_bodyIndentNonCsrf}const _scrml_cps_return = ${sqlExpr};`);
                continue;
              }
              // M-7C-D-12 Track 3: scrml absence sentinel is JS `null` per §42.5/§42.8.
              // The literal string "undefined" used as a fallback default would interpolate
              // the JS `undefined` keyword into compiled output, which is forbidden in scrml-
              // semantics output (OQ-5(a) ratified S90 → use "null" instead).
              const initExpr = emitExprField(stmt.initExpr, stmt.init ?? "null", { mode: "server", serverFnNames: _serverFnPeerNames, serverFnPeerAliasNames: _peerAliasesFor(fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(fnNode), syncPeerCalls: _syncPeerCalls });
              lines.push(`${_bodyIndentNonCsrf}const _scrml_cps_return = ${initExpr};`);
              continue;
            }
            const code = serverRewriteEmitted(emitLogicNode(_rawStmt, _serverFnOptsNonCsrf));
            if (code) {
              for (const line of indentBodyLines(code, _bodyIndentNonCsrf)) {
                lines.push(line);
              }
            }
          }
        }
        if (cpsSplit.returnVarName && cpsSplit.serverStmtIndices.length > 0) {
          const lastServerIdx = cpsSplit.serverStmtIndices[cpsSplit.serverStmtIndices.length - 1];
          const lastStmt = body[lastServerIdx];
          const _lastDecl = handledSqlGuardInner(lastStmt) ?? lastStmt; // S455 — a handled `?{}` declaration
          if (_lastDecl && _lastDecl.kind === "state-decl" && _lastDecl.name === cpsSplit.returnVarName) {
            lines.push(`${_bodyIndentNonCsrf}return _scrml_cps_return;`);
          } else if (_lastDecl && (_lastDecl.kind === "let-decl" || _lastDecl.kind === "const-decl")) {
            lines.push(`${_bodyIndentNonCsrf}return ${_lastDecl.name};`);
          } else if (lastStmt && lastStmt.kind === "bare-expr") {
            const emitted = serverRewriteEmitted(emitLogicNode(lastStmt, _serverFnOptsNonCsrf));
            if (emitted) {
              const returnExpr = emitted.replace(/;$/, "");
              lines.push(`${_bodyIndentNonCsrf}return ${returnExpr};`);
            }
          }
        }
      } else {
        for (const stmt of body) {
          // S458 slice 2 — a refined parameter is judged by the §53.9.4 400 check
          // written above (the route boundary); its body guard statement is not
          // emitted a second time here.
          if (stmt && stmt.refineParamGuard) continue;
          const code = serverRewriteEmitted(emitLogicNode(stmt, _serverFnOptsNonCsrf));
          if (code) {
            for (const line of indentBodyLines(code, _bodyIndentNonCsrf)) {
              // Indented for the capture IIFE the handler now always opens (see
              // `_bodyIndentNonCsrf` above) — the body's `return` is the IIFE's
              // return, and the handler enveloped it as a `Response`.
              lines.push(line);
            }
          }
        }
      }


      // §14.8.9 / E-PROTECT-005 — scan THIS author body (protect-active only).
      _protectResponseGate(name, lines.slice(_authorBodyStartNonCsrf).join("\n"), fnNode.span, "statements");

      // Close the capture IIFE and envelope `_scrml_result` as the handler's
      // `Response`. ONE exit for every non-baseline-CSRF shape — protect-active,
      // tenant-active, Ext-5 idempotent and the plain authed route all land here.
      //
      // Before S325 this was two conditional arms and an implicit third: the
      // protect/tenant arm closed the IIFE and returned the redacted RAW value,
      // the Ext-5 arm returned a real `Response`, and every other shape returned
      // nothing at all here — the adopter's own `return` had already become the
      // handler's. Splitting the exit is what let the bare-return class hide:
      // the ONE arm that was exercised by a test asserted a `Response`, and the
      // two that were not asserted a value.
      // §20.1 (S473) — a server-side navigate() ends the body by throwing the navigation
      // signal; this catch answers it (stripped below from a bundle that never navigates).
      // §19.8.2 (S474 ruling 3) — as on the baseline-CSRF arm: the envelope helper, or
      // `_sqlPropagateCatch` in a file with no database.
      lines.push(_bangOpenNonCsrf !== null
        ? `  })()${NAV_SETTLE_CATCH});`
        : `  })()${_sqlPropagateCatch(fnNode, name)}${NAV_SETTLE_CATCH};`);
      // The OPAQUE-RESULT guard (`_opaqueResultGuard`) — the ONE emitter for this
      // shape, shared with the baseline-CSRF arm and `<endpoint>`. It is placed
      // BEFORE the redact on both of its branches, for two different reasons:
      //
      //   passthrough branch (protect inactive) — a body that already produced a
      //     `Response` OWNS the response. Without this the envelope below does
      //     `new Response(JSON.stringify(<a Response>), { status: 200 })`, and
      //     `JSON.stringify` of a `Response` is `"{}"`, so a deliberate
      //     `403`/`404`/redirect comes back a 200 with an empty body — a DENY
      //     silently becoming a SUCCESS. MEASURED, fail-OPEN. This branch is
      //     REACHED from the corpus: `Response`/`Request`/`Headers` are in
      //     `LOGIC_SCOPE_GLOBAL_ALLOWLIST` since #590, which unblocked adopter
      //     #471's PDF/binary egress.
      //
      //   refusal branch (protect ACTIVE) — routing the `Response` on would ship
      //     an unmediated body out of an app that declared `protect=` columns.
      //     `_scrml_protect_redact` cannot inspect a stream handle, so "pass it
      //     through" and "prove no protected column is in it" are incompatible.
      //     Refuse. The author-written form of this shape is already a compile
      //     error (`E-PROTECT-005`); this catches the residue a syntactic scan
      //     cannot see.
      //
      // Either way it sits ahead of `_egressRedact`, so the redact only ever sees
      // a value it can actually walk.
      for (const l of _opaqueResultGuard("_scrml_result", "  ")) lines.push(l);
      {
        // M-7C-D-12 Track 2 (§57 Wire Format): same `T | not` envelope-wrap
        // rule as the CSRF path above — apply only when the return type
        // declares absence as a variant. The encoder helper is injected
        // post-emit via `finalEmitted.includes("_scrml_wire_encode(")` (see
        // bottom of generateServerJs), mirroring the structural-eq helper
        // precedent at line ~1296.
        const _retAnnotNonCsrf = (fnNode as { returnTypeAnnotation?: string }).returnTypeAnnotation;
        const _wireWrapNonCsrf = returnTypeAllowsAbsence(_retAnnotNonCsrf);
        // §14.8.9 / §14.8.10 — redact protected-origin columns and out-of-tenant
        // rows at the egress sink, BEFORE serialization (see the CSRF-path note
        // above for why this is client-facing-only). Serializing first and
        // redacting after would be a confidentiality regression: these are
        // floors, and the value that reaches `JSON.stringify` must already be
        // the redacted one. `_egressRedact` is the identity when neither
        // `_protectActive` nor `_tenantActive`, so a plain app is unaffected.
        const _resultBaseNonCsrf = _egressRedact("_scrml_result");
        const _resultExprNonCsrf = _wireWrapNonCsrf
          ? `_scrml_wire_encode(${_resultBaseNonCsrf})`
          : `${_resultBaseNonCsrf} ?? null`;
        if (_ext5DedupNonCsrf) {
          lines.push(`  // A9 Ext 5: store success response under idempotency key`);
        }
        lines.push(`  const _scrml_resp_body = _scrml_g.JSON.stringify(${_resultExprNonCsrf});`);
        if (_ext5DedupNonCsrf) {
          lines.push(`  if (_scrml_idem_key) {`);
          lines.push(`    await _scrml_idempotency_store(_scrml_idem_key, _scrml_resp_body, 200);`);
          lines.push(`  }`);
        }
        lines.push(`  return new _scrml_g.Response(_scrml_resp_body, {`);
        lines.push(`    status: 200,`);
        lines.push(`    headers: { "Content-Type": "application/json" },`);
        lines.push(`  });`);
      }

      // A9-Ext-4 D1 close: serialize any thrown error as a tagged scrml-error
      // shape so the client CPS wrapper observes a consistent §19.9.1 envelope.
      if (_ext4WrapNonCsrf) {
        lines.push(`  } catch (_scrml_cps_err) {`);
        for (const l of _cpsErrorPrologue(name)) lines.push(l);
        lines.push(`    const _scrml_error_payload = (_scrml_cps_err && typeof _scrml_cps_err === 'object' && _scrml_cps_err.__scrml_error)`);
        lines.push(`      ? _scrml_cps_err`);
        lines.push(`      : { __scrml_error: true, type: "CpsError", variant: "ServerError", data: { message: ${_cpsErrorMessage}, fn: ${JSON.stringify(name)} } };`);
        lines.push(`    return new _scrml_g.Response(_scrml_g.JSON.stringify(${_cpsErrorPayloadExpr}), {`);
        lines.push(`      status: 500,`);
        lines.push(`      headers: { "Content-Type": "application/json" },`);
        lines.push(`    });`);
        lines.push(`  }`);
      }
    }

    lines.push(`}`);
    lines.push("");

    // §20.5 / §52 Fork-3 — bind `@currentUser` for THIS handler if its body
    // referenced it. The serverLoad (§52 Fork-3) and SSR-seed paths already do
    // this; the RI-route shape a plain server `function` compiles to did NOT, so
    // a `?{ … where user_id = ${@currentUser.id} }` inside one emitted a use of
    // `_scrml_currentUser` with NO declaration anywhere in the module — a
    // ReferenceError on EVERY call, authenticated or anonymous, and therefore the
    // whole db-authoritative per-user read path was dead end-to-end. Found by
    // An adopter's behavioral run (real PG + real cookie sessions), NOT by any
    // suite: the tier's own tests hand-execute `set_config` inside a transaction
    // and never issue a request, so they cannot observe an unbound identity in a
    // route handler.
    //
    // The check is on the EMITTED body rather than the AST because `@currentUser`
    // reaches the handler through several lowerings (rewriteSqlRefs, the CPS
    // batch splitter, the §14.8.11 principal wrapper); the emitted text is the
    // one place they all converge — the same reason `_slUsesCurrentUser` above
    // tests `sqlExpr.includes(...)`. Gated on `_currentUserAmbient` so a user cell
    // named `currentUser` (which shadows the ambient) is never rebound, and on
    // the absence of an existing binding so a future emitter that binds it
    // directly does not get a duplicate `const`.
    {
      const _cuBody = lines.slice(_cuInsertIdx);
      const _cuBodyRefsCurrentUser = _cuBody.some((l) => l.includes("_scrml_currentUser"));
      const _cuAlreadyBound = _cuBody.some((l) =>
        l.includes("const _scrml_currentUser = _scrml_current_user("));
      if (_currentUserAmbient && _cuBodyRefsCurrentUser && !_cuAlreadyBound) {
        lines.splice(_cuInsertIdx, 0, `  const _scrml_currentUser = _scrml_current_user(_scrml_req);`);
      }
    }

    // §20.5 (gh357) — bind `session` for THIS handler if its body carries a
    // TEXT-level `session.`/`session[` reference the AST lowering never reached.
    // A `?{ … ${session.userId} }` SQL interpolation is carried as a raw string
    // (params captured verbatim, then rewritten only for `@name` sigils), so
    // `session` in it is sigil-less AND invisible to the emit-expr member/index
    // lowering — it survives as a bare, UNBOUND identifier → HTTP 500
    // ReferenceError on every authenticated call (GH #357). Unlike `route`
    // (a plain value bound unconditionally at :route.query), `session` binds only
    // when actually referenced AND only under the cookie wrap that defines
    // `_scrml_req._scrml_sess`, so this is a conditional SPLICE mirroring the
    // `@currentUser` binding just above — same insertion point (handler-scope
    // entry, after the `route` binding), so it is visible inside the nested
    // `_scrml_result` IIFE the baseline-CSRF path emits. The binding is a Proxy
    // (`_scrml_session_bind`) that preserves BOTH accessor shapes (`.name` getter
    // and `[expr]` → `.get()`), so it AGREES with the KEPT AST lowering rather
    // than flattening `session[k]` into a raw property read (the confidentiality
    // break — see `_scrml_session_bind`). `_webAppShape`-gated: a non-route text
    // ref (SSE / headless) gets no binding and is caught build-blocking by the
    // E-SESSION-CONTEXT scan below (which now also matches the bare form).
    // s466 fix round 2 — a bare `session.` in the emitted handler counts only when
    // it is the FREE name: a lambda parameter named `session` (now reachable from
    // a lowered parameter default, e.g. `f = (session) => session.userId`) is the
    // lambda's own value, and wrapping for it named a cookie-session helper the
    // file never emitted. Unparseable text keeps the text test (null → true).
    const _handlerFreeSession = jsTextReadsFreeName(lines.slice(_sessHandlerStartIdx).join("\n"), "session") !== false;
    {
      const _sessBody = lines.slice(_cuInsertIdx);
      const _sessBodyRefsBare = _handlerFreeSession && _sessBody.some((l) => _SESSION_BARE_TEXT_RE.test(l));
      const _sessAlreadyBound = _sessBody.some((l) =>
        l.includes("const session = _scrml_session_bind("));
      if (_webAppShape && _sessBodyRefsBare && !_sessAlreadyBound) {
        lines.splice(_cuInsertIdx, 0, `  const session = _scrml_session_bind(_scrml_req._scrml_sess);`);
      }
    }

    // Ext 1 M1.5: route export uses the per-batch name + path. For the
    // single-handler case `_curRouteName`/`_curPath` are the route's own name
    // + path; for a multi-batch route each batch exports under
    // `<routeName>__batch_<i>` at `<path>__batch_<i>`.
    // §20.5 (S265, i29e) — if this handler's body used the `session` builtin
    // (lowered to `_scrml_req._scrml_sess`), wrap it with the cookie-session
    // write wrapper so the incoming session is loaded before the body runs and
    // the store write + `Set-Cookie: scrml_sid=…` is committed onto the Response
    // after it returns. Web-app-only (`_webAppShape`); headless keeps bearer auth
    // and emits no session infra, so the wrapper does not exist there. Placed
    // OUTERMOST (around any `_scrml_mw_wrap`) so the cookie survives on the final
    // Response and the session context is established before middleware runs.
    // gh357 — the wrap must ALSO fire on a TEXT-level bare `session.`/`session[`
    // ref (a `?{}` interpolation), not only the AST-lowered `_scrml_req._scrml_sess.`
    // form. Without this, an interpolation-ONLY handler emits no cookie wrap, so
    // `_scrml_req._scrml_sess` is never assigned and the spliced Proxy binding
    // reads `undefined` — the fix would silently no-op. The spliced binding line
    // itself does not match the regex (`const session =` / `_scrml_session_bind`
    // are guarded out), so this does not self-trigger.
    const _sessHandlerRefsSession =
      lines.slice(_sessHandlerStartIdx).some((l) =>
        l.includes("_scrml_req._scrml_sess.") || (_handlerFreeSession && _SESSION_BARE_TEXT_RE.test(l)));
    const _sessHandlerUsesSession = _webAppShape && _sessHandlerRefsSession;
    // §40.3 — NO per-route `_scrml_mw_wrap` here either. The onion moved up to
    // top-level dispatch, so the cookie-session wrapper is now the ONLY per-route
    // wrapper and is therefore the outermost PER-ROUTE layer; the middleware onion
    // sits outside it, at the dispatcher. Resulting order on a route match:
    //   handle() PRE → route match → _scrml_session_cookie_wrap → handler
    //   → cookie commit → handle() POST → security headers → logging.
    let _sessRegHandler = handlerName;
    if (_sessHandlerUsesSession) {
      _sessRegHandler = `_scrml_session_cookie_wrap(${_sessRegHandler})`;
      // §20.5 (i29e, S239 FIX 6) — record this wrapped handler's line range as an
      // ALLOWED session-context region for the post-emission scan. (A headless
      // main-route handler that refs session is NOT wrapped and NOT recorded → the
      // scan flags it E-SESSION-CONTEXT: session establishment is web-app-only.)
      _allowedSessionRanges.push({ start: _sessHandlerStartIdx, end: lines.length });
    }
    lines.push(`export const ${_curRouteName} = {`);
    lines.push(`  path: ${JSON.stringify(_curPath)},`);
    lines.push(`  method: ${JSON.stringify(httpMethod)},`);
    lines.push(`  handler: ${_sessRegHandler},`);
    lines.push(`};`);
    lines.push("");
    } // end per-batch emit loop (Ext 1 M1.5)
  }

  // ---- §61 `<endpoint>` typed-inbound route handlers (W4) ------------------
  // Emitted BEFORE the peer-callable loop below so an arm body's server-fn call
  // target registers into `_calledPeerNames` (the handler's `await dispatch(...)`
  // would otherwise reference an undefined symbol). Each `<endpoint>` decodes the
  // request body via `parseVariant` (§61.3), dispatches over the `accepts=` enum
  // (§61.4), envelopes the typed arm result as JSON (§61.5), and registers at the
  // author-stable `path=`/`method=` (§61.7). NO CSRF block (§61.7 — CSRF-exempt).
  if (_hasEndpointDecls) {
    // The arm value-return envelope (§61.5). The `:`-shorthand / code-default
    // body is lowered as a server VALUE-expression (REUSE `emitExprField` — do
    // NOT hand-roll), `await`-ed (the target may be sync or async), and its typed
    // return value serialized DIRECTLY as the JSON success body — the author owns
    // the exact wire by returning the exact shape (JSON-RPC is a convention via
    // the return value, NOT a baked-in mode). A self-closing `<Variant/>` arm is
    // a no-op handler → default-success with no body (204 No Content).
    const emitEndpointArmEnvelope = (arm: any, epDecl: any): string[] => {
      const out: string[] = [];
      const bodyRaw = typeof arm?.bodyRaw === "string" ? arm.bodyRaw.trim() : "";
      if (arm?.bodyForm === "self-closing" || bodyRaw === "") {
        out.push(`return new _scrml_g.Response(null, { status: 204 });`);
        return out;
      }
      const expr = emitExprField(null, bodyRaw, {
        mode: "server",
        serverFnNames: _serverFnPeerNames,
        // #284 (FIX C): an <endpoint> arm body is a single value-expression, not a
        // server-fn body with local aliases — no per-body peer aliases apply.
        serverFnPeerAliasNames: _EMPTY_PEER_ALIASES, serverFnPeerDispatchObjs: _EMPTY_PEER_ALIASES,
        syncPeerCalls: _syncPeerCalls,
      } as unknown as EmitExprContext);
      // §61.10 — a multi-statement bare body is NOT yet lowered (a future wave).
      // The three SUPPORTED forms (the `:`-shorthand single-expression arm, the
      // single-expression bare body, and the self-closing 204 arm handled above)
      // each lower to ONE value-expression the compiler envelopes as the JSON
      // response (§61.5). A 2+-statement bare body cannot be a single expression,
      // so the lowered `expr` is not parsable as `await (<expr>)` — which, left
      // unchecked, trips the generic `E-CODEGEN-INVALID-LOGIC` emit gate with a
      // cryptic "compiler defect" message the adopter cannot act on. Detect the
      // multi-statement case HERE (the lowered expr does not parse as a single
      // JS expression consuming the whole string — reusing the emit gate's acorn)
      // and fire the clean, adopter-actionable named diagnostic instead. A single
      // value-expression that legitimately spans multiple source lines parses as
      // one expression and is unaffected.
      if (!isSingleJsExpression(expr)) {
        const _vLabel = arm?.isWildcard ? "_" : (typeof arm?.variantName === "string" ? arm.variantName : "?");
        const _epPath = typeof epDecl?.path === "string" ? epDecl.path : "?";
        const _epMethod = typeof epDecl?.method === "string" ? epDecl.method : "?";
        errors.push(new CGError(
          "E-ENDPOINT-MULTI-STATEMENT-ARM",
          `E-ENDPOINT-MULTI-STATEMENT-ARM: the <${_vLabel}> arm of <endpoint path="${_epPath}" method="${_epMethod}"> ` +
          `has a multi-statement body. <endpoint> arm bodies are currently a single value-expression (the value the ` +
          `compiler envelopes as the JSON response, §61.5); multi-statement handler bodies are a future wave (SPEC §61 ` +
          `limits). Resolution: reduce the arm to a single expression, or extract the logic into a server function and ` +
          `call it from the arm (e.g. \`<${_vLabel} : computeResult(...)>\`).`,
          (arm?.span ?? epDecl?.span ?? {}),
          "error",
        ));
        // Emit a parseable, inert placeholder so this arm does NOT additionally
        // trip the generic E-CODEGEN-INVALID-LOGIC gate (the compile aborts on the
        // named error above; no artifact is written).
        return [`// §61.10 multi-statement bare body not lowered — see E-ENDPOINT-MULTI-STATEMENT-ARM.`];
      }
      // §14.8.9 / E-PROTECT-005 — an `<endpoint>` arm body is author-authored
      // scrml lowered to ONE server value-expression, so it is a member of the
      // same population as a server-fn body: scan it (protect-active only).
      // Named by `<endpoint> METHOD path` rather than a fn name — an arm has no
      // function identity for the adopter to search for.
      {
        const _vLabel = arm?.isWildcard ? "_" : (typeof arm?.variantName === "string" ? arm.variantName : "?");
        const _epPath = typeof epDecl?.path === "string" ? epDecl.path : "?";
        const _epMethod = typeof epDecl?.method === "string" ? epDecl.method : "?";
        _protectResponseGate(`<${_vLabel}> arm of <endpoint ${_epMethod} ${_epPath}>`, expr, arm?.span ?? epDecl?.span, "expression");
      }
      out.push(`const _scrml_result = await (${expr});`);
      // §12.5 — the OPAQUE-RESULT guard. `<endpoint>` had NONE until S405: an arm
      // whose value-expression evaluated to a `Response` fell into
      // `JSON.stringify` below and shipped `200 / "{}"`, exactly as the
      // baseline-CSRF arm did. Same emitter as both server-fn arms.
      for (const l of _opaqueResultGuard("_scrml_result", "")) out.push(l);
      // §14.8.9 — the §61 `<endpoint>` JSON envelope is a client egress; redact
      // at the sink (the arm value's `?{}` was protect-tagged at lowering).
      if (_protectActive || _tenantActive) {
        out.push(`return new _scrml_g.Response(_scrml_g.JSON.stringify(${_egressRedact("_scrml_result")}), {`);
      } else {
        out.push(`return new _scrml_g.Response(_scrml_g.JSON.stringify(_scrml_result), {`);
      }
      out.push(`  status: 200,`);
      out.push(`  headers: { "Content-Type": "application/json" },`);
      out.push(`});`);
      return out;
    };

    // §61.3 / §61.5 — one shared decode-failure envelope helper (minimal runtime,
    // the §60.7 LIMIT-PRIMITIVES boundary applied to the inbound edge). A
    // `parseVariant` `::ParseError` → 400 + the compiler-owned structured error
    // `{ error: { kind, message } }` (kind ∈ the §41.13 ParseError family).
    lines.push(`// --- §61.3/§61.5: <endpoint> request-decode failure envelope ---`);
    lines.push(`function _scrml_endpoint_decode_error(_scrml_decoded) {`);
    lines.push(`  const _scrml_data = _scrml_decoded.data || {};`);
    lines.push(`  let _scrml_message;`);
    lines.push(`  switch (_scrml_decoded.variant) {`);
    lines.push(`    case "MissingDiscriminator": _scrml_message = "request body is missing the variant discriminator field 'tag'"; break;`);
    lines.push(`    case "UnknownVariant": _scrml_message = "request body names an unknown variant '" + _scrml_data.tag + "'"; break;`);
    lines.push(`    case "InvalidPayload": _scrml_message = "request payload field '" + _scrml_data.field + "' is invalid: " + _scrml_data.reason; break;`);
    lines.push(`    default: _scrml_message = "request body is malformed: " + _scrml_data.reason;`);
    lines.push(`  }`);
    lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: { kind: _scrml_decoded.variant, message: _scrml_message } }), {`);
    lines.push(`    status: 400,`);
    lines.push(`    headers: { "Content-Type": "application/json" },`);
    lines.push(`  });`);
    lines.push(`}`);
    lines.push("");

    // §61.5 / §61.3 — the request-media-type check and the strict-keys check
    // (ruling:user-voice-scrml.md-S478-open-Qs-items-35-and-39; impl#1 carve-out
    // S479). Both refusals mirror the bootstrap's (`compiler/self-host-v2/
    // slice-m1/runtime/server-runtime.js` `handleEndpoint`) status, kind and
    // message, so the two implementations answer one refused request alike.
    //
    // §61.5: "A request whose `Content-Type` media type is not `application/json`
    // (compared case-insensitively, RFC 9110 §8.3.1; parameters such as `charset`
    // allowed) SHALL be refused with HTTP **415** and the compiler-owned envelope
    // `{ error: { kind: "UnsupportedMediaType", message } }`, `Content-Type:
    // application/json`, before the body is read; no arm runs."
    lines.push(`// --- §61.5/§61.3: <endpoint> request refusals (media type, strict keys) ---`);
    lines.push(`function _scrml_endpoint_refuse(_scrml_status, _scrml_kind, _scrml_message) {`);
    lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: { kind: _scrml_kind, message: _scrml_message } }), {`);
    lines.push(`    status: _scrml_status,`);
    lines.push(`    headers: { "Content-Type": "application/json" },`);
    lines.push(`  });`);
    lines.push(`}`);
    lines.push(`// The media type is the header up to its first ";" (parameters such as charset`);
    lines.push(`// follow it), compared case-insensitively (RFC 9110 §8.3.1).`);
    lines.push(`function _scrml_endpoint_is_json(_scrml_ct) {`);
    lines.push(`  if (typeof _scrml_ct !== "string") return false;`);
    lines.push(`  const _scrml_semi = _scrml_ct.indexOf(";");`);
    lines.push(`  return (_scrml_semi < 0 ? _scrml_ct : _scrml_ct.slice(0, _scrml_semi)).trim().toLowerCase() === "application/json";`);
    lines.push(`}`);
    // §61.3: "The request body's keys SHALL be exactly `tag` and payload fields of
    // the variant `tag` names. A key that is neither is a decode failure —
    // `::InvalidPayload`, the 400 envelope of §61.5 — and no arm runs."
    // Returns the refusal message, or null when the body has no foreign key (a
    // body that is not a JSON object naming a known variant is left to the
    // parseVariant decoder, which reports Malformed / MissingDiscriminator /
    // UnknownVariant as before).
    lines.push(`// §61.3 strict keys: a key that is neither "tag" nor a payload field of the`);
    lines.push(`// variant "tag" names is refused (400 InvalidPayload); no arm runs.`);
    lines.push(`function _scrml_endpoint_foreign_key(_scrml_text, _scrml_fields) {`);
    lines.push(`  let _scrml_v;`);
    lines.push(`  try { _scrml_v = _scrml_g.JSON.parse(_scrml_text); } catch (_scrml_e) { return null; }`);
    lines.push(`  if (_scrml_v === null || typeof _scrml_v !== "object" || _scrml_g.Array.isArray(_scrml_v)) return null;`);
    lines.push(`  if (typeof _scrml_v.tag !== "string" || !_scrml_g.Object.hasOwn(_scrml_fields, _scrml_v.tag)) return null;`);
    lines.push(`  const _scrml_allowed = _scrml_fields[_scrml_v.tag];`);
    lines.push(`  for (const _scrml_k of _scrml_g.Object.keys(_scrml_v)) {`);
    lines.push(`    if (_scrml_k !== "tag" && !_scrml_allowed.includes(_scrml_k)) {`);
    lines.push(`      const _scrml_name = _scrml_k.length > 64 ? _scrml_k.slice(0, 64) + "\\u2026" : _scrml_k;`);
    lines.push(`      return "request payload field '" + _scrml_name + "' is not a field of variant '" + _scrml_v.tag + "'";`);
    lines.push(`    }`);
    lines.push(`  }`);
    lines.push(`  return null;`);
    lines.push(`}`);
    lines.push("");

    // §61.7 per-endpoint `cors=` + §39.2.1 scoping (ruling:user-voice-scrml.md-S479
    // "program `cors=` does not cover `<endpoint>` routes; per-endpoint `cors=`" —
    // built under the S479 impl#1 415 carve-out, the same CSRF surface).
    //
    // `_scrml_endpoint_cors_table`: path → (method → the endpoint's `cors=` origin,
    // or null). A preflight (OPTIONS) to a path in the table is answered here and
    // nowhere else: 204 with the endpoint's CORS headers when the endpoint the
    // `Access-Control-Request-Method` names has `cors=`, else 405 + `Allow` (§61.7)
    // with no Access-Control-* header, so a browser refuses the cross-origin call.
    if (_hasServedEndpoints) {
      for (const _l of endpointCorsHelperLines(_epCorsRows, _epCorsMaxAgeRaw)) lines.push(_l);
    }

    for (const _epDecl of _endpointDecls) {
      // The resolved `accepts=` EnumType the W3 typer annotated onto the decl
      // node (mirrors `<api>`'s `responseEnum`). A non-enum / unresolved
      // `accepts=` already fired a hard typer error (E-ENDPOINT-ACCEPTS-NOT-ENUM /
      // E-TYPE-UNKNOWN-NAME) — there is nothing decodable, so skip the emit.
      const _epEnum = (_epDecl as { acceptsEnum?: ParseVariantEnumLike }).acceptsEnum;
      if (!_epEnum || _epEnum.kind !== "enum") continue;
      const _epPath = typeof _epDecl.path === "string" ? _epDecl.path : null;
      const _epMethod = typeof _epDecl.method === "string" ? _epDecl.method : null;
      // A missing path/method already fired a W2 parse error — skip the emit.
      if (!_epPath || !_epMethod) continue;
      const _epId = _epDecl.id;
      const _epHandler = `_scrml_endpoint_${_epId}`;
      const _epRoute = endpointRouteName(_epMethod, _epPath);
      const _epArms: any[] = Array.isArray(_epDecl.arms) ? _epDecl.arms : [];

      // Register every arm-body server-fn call target as a peer so the loop below
      // emits it (otherwise `await dispatch(...)` references an undefined symbol).
      // Pure fns are emitted by the value-export path; only server fns need this.
      for (const _arm of _epArms) {
        if (_arm && typeof _arm.bodyRaw === "string" && _arm.bodyRaw.length > 0) {
          for (const _c of extractCalleeNames(_arm.bodyRaw)) {
            if (_serverFnPeerNames.has(_c)) _calledPeerNames.add(_c);
          }
        }
      }

      // §61.3 — synthesize the `parseVariant` request-decode IIFE against the
      // resolved `accepts=` enum (REUSE emit-parse-variant — NO new decoder).
      const _epDecode = emitParseVariantDecodeIIFE(_epEnum, "_scrml_body");

      lines.push(`// --- §61 <endpoint> ${_epMethod} ${_epPath} (accepts=${_epEnum.name}) ---`);
      // §61.3 strict keys — the payload field names each accepts= variant declares.
      const _epFieldTable = _epEnum.variants
        .map((v) => {
          const _names: string[] =
            (v.payload && typeof (v.payload as any).keys === "function")
              ? Array.from((v.payload as Map<string, unknown>).keys())
              : [];
          return `${JSON.stringify(v.name)}: [${_names.map((n) => JSON.stringify(n)).join(", ")}]`;
        })
        .join(", ");

      lines.push(`async function ${_epHandler}(_scrml_req) {`);
      lines.push(`  // §61.5 — a request that is not application/json is refused 415 before its`);
      lines.push(`  // body is read; no arm runs (a CORS simple request — text/plain, a form,`);
      lines.push(`  // multipart — can never reach an arm).`);
      lines.push(`  if (!_scrml_endpoint_is_json(_scrml_req.headers.get("Content-Type"))) {`);
      lines.push(`    return _scrml_endpoint_refuse(415, "UnsupportedMediaType", "the request Content-Type must be application/json");`);
      lines.push(`  }`);
      // §61.3/§61.5 — read the body as RAW TEXT, not `.json()`. The decode IIFE
      // (§41.13) JSON-parses the string inside its own try/catch and routes a
      // parse throw to ::ParseError::Malformed → the compiler-owned 400 envelope.
      // A bare `.json()` here throws BEFORE the IIFE runs, so a malformed / empty
      // body escaped as an uncaught SyntaxError (500) instead of the mandated 400
      // (g-endpoint-malformed-json-body-throws-instead-of-400).
      lines.push(`  const _scrml_body = await _scrml_req.text();`);
      lines.push(`  // §61.3 — strict keys: only "tag" and the named variant's payload fields.`);
      lines.push(`  const _scrml_foreign = _scrml_endpoint_foreign_key(_scrml_body, { ${_epFieldTable} });`);
      lines.push(`  if (_scrml_foreign !== null) return _scrml_endpoint_refuse(400, "InvalidPayload", _scrml_foreign);`);
      lines.push(`  // §61.3 — decode the request body against accepts= (parseVariant §41.13).`);
      lines.push(`  const _scrml_decoded = ${_epDecode};`);
      lines.push(`  // §61.3 — a ::ParseError decode failure → the compiler-owned 400 envelope.`);
      lines.push(`  if (_scrml_decoded && _scrml_decoded.__scrml_error) {`);
      lines.push(`    return _scrml_endpoint_decode_error(_scrml_decoded);`);
      lines.push(`  }`);
      lines.push(`  // The decoded value is a bare string (unit variant) or { variant, data }.`);
      lines.push(`  const _scrml_tag = typeof _scrml_decoded === "string" ? _scrml_decoded : _scrml_decoded.variant;`);
      lines.push(`  // §61.4 — dispatch over the exhaustive arms (one per accepts= variant).`);
      lines.push(`  switch (_scrml_tag) {`);

      let _wildcardArm: any = null;
      for (const _arm of _epArms) {
        if (!_arm || typeof _arm !== "object") continue;
        if (_arm.isWildcard) { _wildcardArm = _arm; continue; }
        const _vName = _arm.variantName;
        if (typeof _vName !== "string") continue;
        lines.push(`    case ${JSON.stringify(_vName)}: {`);
        // §51.0.B.1 / §18.0.1 payload binding — positionally bind each arm local
        // to the matched variant's declared payload field (the decoded payload
        // variant carries `.data` keyed by the declared field name).
        const _vDef = _epEnum.variants.find((v) => v.name === _vName);
        const _declaredFields: string[] =
          (_vDef && _vDef.payload && typeof (_vDef.payload as any).keys === "function")
            ? Array.from((_vDef.payload as Map<string, unknown>).keys())
            : [];
        const _bindings = parseArmBindings(_arm.payloadBindingsRaw);
        for (let _bi = 0; _bi < _bindings.length; _bi++) {
          const _b = _bindings[_bi];
          if (_b.discard || !_b.local) continue;
          const _field = _b.field ?? _declaredFields[_bi];
          if (!_field) continue;
          lines.push(`      const ${_b.local} = _scrml_decoded.data[${JSON.stringify(_field)}];`);
        }
        for (const _l of emitEndpointArmEnvelope(_arm, _epDecl)) lines.push(`      ${_l}`);
        lines.push(`    }`);
      }

      // default: — the wildcard `<_>` arm if present, else a defensive 400
      // (exhaustiveness is compile-enforced §61.4 and parseVariant already
      // filtered unknown tags §61.3, so a non-wildcard endpoint never reaches a
      // real default — the arm is kept for runtime totality).
      lines.push(`    default: {`);
      if (_wildcardArm) {
        for (const _l of emitEndpointArmEnvelope(_wildcardArm, _epDecl)) lines.push(`      ${_l}`);
      } else {
        lines.push(`      return new _scrml_g.Response(_scrml_g.JSON.stringify({ error: { kind: "UnknownVariant", message: "endpoint received an unhandled variant '" + _scrml_tag + "'" } }), {`);
        lines.push(`        status: 400,`);
        lines.push(`        headers: { "Content-Type": "application/json" },`);
        lines.push(`      });`);
      }
      lines.push(`    }`);
      lines.push(`  }`);
      lines.push(`}`);
      lines.push("");

      // §61.6 / §61.7 — register the server route-handler at the author-stable
      // `path=` for `method=` (verbatim — never a compiler-internal hash). The
      // record SHAPE matches the route-collection regex (~`routeNameRe` below)
      // so the WinterCG `routes` / `fetch` aggregate auto-collects it.
      // §61.7 per-endpoint `cors=` — the Access-Control-* headers go on THIS
      // endpoint's responses only (a refusal included, so a cross-origin caller
      // can read the 400/415 envelope); an endpoint without `cors=` sends none.
      const _epCors = typeof _epDecl.cors === "string" ? _epDecl.cors : null;
      let _epMounted = _epHandler;
      if (_epCors !== null) {
        _epMounted = `${_epHandler}_cors`;
        lines.push(`// §61.7 — <endpoint ${_epMethod} ${_epPath} cors=${JSON.stringify(_epCors)}>: its responses carry its CORS headers.`);
        lines.push(`async function ${_epMounted}(_scrml_req) {`);
        lines.push(`  const _scrml_res = await ${_epHandler}(_scrml_req);`);
        lines.push(`  const _scrml_h = _scrml_endpoint_cors_headers(${JSON.stringify(_epCors)}, ${JSON.stringify(_epMethod)});`);
        lines.push(`  for (const [_scrml_k, _scrml_v] of _scrml_g.Object.entries(_scrml_h)) _scrml_res.headers.set(_scrml_k, _scrml_v);`);
        lines.push(`  return _scrml_res;`);
        lines.push(`}`);
        lines.push("");
      }
      lines.push(`export const ${_epRoute} = {`);
      lines.push(`  path: ${JSON.stringify(_epPath)},`);
      lines.push(`  method: ${JSON.stringify(_epMethod)},`);
      lines.push(`  handler: ${_epMounted},`);
      lines.push(`};`);
      lines.push("");
    }

    // §61.7 — one OPTIONS route per endpoint path, so a host that matches paths
    // literally (`_server.js`, `scrml dev`, the WinterCG `fetch`) answers the
    // preflight even when the program has no `cors=` (405 without the endpoint's
    // own `cors=`). Emitted AFTER the endpoint records so `routes` lists each
    // endpoint first. The record is named for its PATH and answers from the app
    // table, so when two files serve one path the host keeps one identical
    // record (by name) whose answer covers both files' endpoints (§61.7: `Allow`
    // lists every method at the path; the requested method's own `cors=` decides).
    if (_hasServedEndpoints) {
      const _prePaths = Array.from(new Set(_servedEndpoints.map((_se) => _se.path)));
      for (let _pi = 0; _pi < _prePaths.length; _pi++) {
        lines.push(`export const ${endpointPreflightRouteName(_prePaths[_pi])} = {`);
        lines.push(`  path: ${JSON.stringify(_prePaths[_pi])},`);
        lines.push(`  method: "OPTIONS",`);
        lines.push(`  handler: _scrml_endpoint_preflight,`);
        lines.push(`};`);
      }
      lines.push("");
    }
  }

  // ---- Issue #1 (parent scrmlTS): emit in-process peer callables ----
  // For every "simple" server fn that some server-fn body actually calls (per the
  // `_calledPeerNames` AST call-graph scan above), emit a plain module-scope
  // `async function <name>(<params>) { <body> }` so a sibling's `await <name>(...)`
  // resolves in-process instead of referencing the undefined `<name>` symbol.
  // Gating on real call-graph usage keeps non-composing programs byte-identical
  // to the pre-fix output, and — unlike grepping the emitted handler text — does
  // not couple peer emission to the exact way a call site lowers.
  // Collision guard (Defect A / E-CG-016): a peer is emitted as an UNMANGLED
  // `async function <name>`, so a server fn named like a compiler-synthesized
  // top-level binding — `routes` / `fetch` (the WinterCG aggregate + handler), a
  // page-local enum, a module value-export (`export const`/`export function`,
  // emitted AFTER this loop), or anything already declared in the assembled body
  // (e.g. the `import { SQL } from "bun"` handle) — would emit the same identifier
  // twice and either fail the emit-validation gate with a cryptic "compiler
  // defect" SyntaxError or get silently dropped by the value-export already-
  // declared guard. Detect the clash up front and fail closed with the adopter-
  // actionable E-CG-016, skipping the peer so the bundle stays single-declared.
  // (`topLevelBindingExists` was also taught to see `async function`, so the
  // enum-injection guard below catches the reverse direction.)
  if (_calledPeerNames.size > 0) {
    const _reservedServerBindings = new Set<string>(["routes", "fetch"]);
    for (const _decl of ((fileAST as any).typeDecls ?? (fileAST as any).ast?.typeDecls ?? [])) {
      if (_decl && _decl.kind === "type-decl" && _decl.typeKind === "enum" && typeof _decl.name === "string") {
        _reservedServerBindings.add(_decl.name);
      }
    }
    // Module value-export names that collide with a peer (Cand5). Only a
    // plain-value `export const X = <value>` is emitted as a top-level binding by
    // `emitModuleValueExportLines` (AFTER this loop, so `_emittedBeforePeers`
    // can't see it) AND can clash with a peer. Exported FUNCTIONS never collide:
    // a pure exported fn is not a server fn (not a peer), and an exported SERVER
    // fn (body does `?{}`) is skipped by the value-export path — reserving those
    // would false-positive (e.g. trucking-dispatch's `driverNextStates`). Markup
    // (`<…>` = component) and `?{}` (server-only) const inits are likewise not
    // emitted as runtime values, so we mirror those skips.
    const _collectExportNames = (nodeList: any[]): void => {
      for (const node of (Array.isArray(nodeList) ? nodeList : [])) {
        if (!node || typeof node !== "object") continue;
        if (node.kind === "logic" && Array.isArray(node.body)) {
          for (const stmt of node.body) {
            if (stmt && stmt.kind === "export-decl" && stmt.exportKind === "const"
                && typeof stmt.exportedName === "string") {
              const _m = String(stmt.raw ?? "").match(/=\s*([\s\S]+)$/);
              const _init = _m ? _m[1].trim() : "";
              if (_init && !_init.startsWith("<") && !_init.includes("?{")) {
                _reservedServerBindings.add(stmt.exportedName);
              }
            }
          }
        }
        if (Array.isArray(node.children)) _collectExportNames(node.children);
      }
    };
    _collectExportNames(getNodes(fileAST));
    const _emittedBeforePeers = lines.join("\n");
    for (const _peerName of _calledPeerNames) {
      const _peerInfo = _peerCallableInfo.get(_peerName);
      if (!_peerInfo) continue;
      if (_reservedServerBindings.has(_peerName) || topLevelBindingExists(_emittedBeforePeers, _peerName)) {
        errors.push(new CGError(
          "E-CG-016",
          `E-CG-016: server function \`${_peerName}\` collides with a compiler-injected ` +
          `top-level server-bundle binding of the same name (e.g. the \`routes\` / \`fetch\` ` +
          `WinterCG exports, a page-local enum, or the \`import { SQL } from "bun"\` runtime ` +
          `handle). The generated server bundle cannot declare \`${_peerName}\` twice — it is ` +
          `both this in-process server-fn callable and the reserved binding. Resolution: rename ` +
          `the server function to a name that does not clash with a compiler-reserved server binding.`,
          (_peerInfo.fnNode.span ?? {}),
          "error",
        ));
        continue;
      }
      const _peerOpts = {
        boundary: "server" as const,
        ..._fnDbOpts(_peerInfo.fnNode), // §8.1.1 — the nearest-scope handle of its `?{}` sites
        channelOwnedCells: null,
        declaredNames: new Set<string>(_peerInfo.paramNames),
        insideFunctionBody: true,
        serverFnNames: _serverFnPeerNames,
        serverFnPeerAliasNames: _peerAliasesFor(_peerInfo.fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(_peerInfo.fnNode),
        syncPeerCalls: _syncPeerCalls,
        // Issue #26: auto-await Promise-returning stdlib import calls.
        asyncCalleeMap: _asyncCalleeMap,
        asyncExportRegistry: _asyncExportRegistry,
        // g-value-native-map-set-server-runtime (Part A) — mirror of CSRF path.
        ...localMapSetOptsFor(_peerInfo.fnNode),
      };
      const _peerBodyLines: string[] = [];
      for (const stmt of (_peerInfo.fnNode.body ?? [])) {
        const code = serverRewriteEmitted(emitLogicNode(stmt, _peerOpts));
        if (code) {
          for (const line of indentBodyLines(code, "  ")) _peerBodyLines.push(line);
        }
      }
      // §14.8.9 / E-PROTECT-005 — a peer callable is the SAME author body as its
      // route handler, emitted a second time for in-process calls. Scanning it
      // here is what closes the EXTRACTION shape: a helper that builds the
      // `Response` and a caller that returns it are two bodies, so the old
      // per-body co-occurrence lint saw neither — but each body is scanned
      // independently here, and the one holding the `Response` fires regardless
      // of which body holds the query.
      _protectResponseGate(_peerName, _peerBodyLines.join("\n"), _peerInfo.fnNode.span, "statements");

      lines.push(`// Issue #1: in-process peer callable for server function "${_peerName}"`);
      // §7.3.2 (s466) — the in-process callable keeps its defaults: a peer call
      // that omits an argument takes the default, exactly as the HTTP route does.
      const _peerDefaults = serverParamDefaults(_peerInfo.fnNode.params ?? [], filePath, _peerOpts, _peerInfo.fnNode, _atReadingServerFns, _placementOnlyServerFns);
      const _peerSig = _peerInfo.paramNames.map((n, i) => serverParamSignature(n, _peerDefaults[i] ?? null));
      lines.push(`async function ${_peerName}(${_peerSig.join(", ")}) {`);
      // F4 (documented limitation per upstream review): a server-mode `@cell`
      // read lowers to `_scrml_body["cell"]`. The HTTP handler binds `_scrml_body`
      // from the request, but an in-process peer call has no request — so we bind
      // an empty `_scrml_body = {}` fallback (mirrors the §38.6.1 onserver-handler
      // precedent) to avoid a ReferenceError. This does NOT diverge from the HTTP
      // path in practice: the client wire protocol sends only the fn's PARAMS
      // (which the peer receives as named arguments here), never arbitrary
      // reactive cells — so a non-param `@cell` read is `undefined` on BOTH paths.
      // If a future protocol change starts shipping reactive cells in the request
      // body, a peer reading such a cell would need either a diagnostic or
      // explicit parameter-passing; flagged here so that change can't slip by
      // silently.
      if (_peerBodyLines.some((l) => l.includes("_scrml_body"))) {
        lines.push(`  const _scrml_body = {};`);
      }
      const _peerBangOpen = _bangEnvelopeOpen(_peerInfo.fnNode, _peerName);
      if (_peerBangOpen !== null) {
        // §19.8.2 (S474 ruling 3; r1 F1) — the in-process callable of a `! -> SqlError` function
        // fails the way its route does: in its own transaction (a SAVEPOINT inside the caller's),
        // a failed query returned as the SqlError value after the rollback. A server caller that
        // handles the failure keeps its own writes; this callee's are undone (S473 F10).
        lines.push(`  return ${_peerBangOpen}(async () => {`);
        for (const l of _peerBodyLines) lines.push("  " + l);
        lines.push(`  })());`);
      } else if (sqlFailurePropagates(_peerInfo.fnNode)) {
        // No database in this file: a failed query can only come from an imported callee,
        // whose own boundary already returned it as a value. Convert anything marked anyway.
        lines.push(`  try {`);
        for (const l of _peerBodyLines) lines.push("  " + l);
        lines.push(`  } catch (_scrml_e) {`);
        lines.push(`    return ${SQL_PROPAGATE_FN}(_scrml_e, ${JSON.stringify(_peerName)});`);
        lines.push(`  }`);
      } else {
        for (const l of _peerBodyLines) lines.push(l);
      }
      lines.push(`}`);
      lines.push("");
    }
  }

  // Issue #1 — drain the bare-peer-call record. emit-expr recorded every sibling
  // server-fn call it lowered to a BARE `<peer>()` because the position was not
  // awaitable (a synchronous callback body or a parameter default). Each is a
  // bug — a server fn returns a Promise — so raise E-SERVER-FN-IN-SYNC-CALLBACK.
  // This runs AFTER both the handler loop and the peer-body loop, so it captures
  // sync-callback peer calls anywhere a server-fn body was emitted. (Block-body
  // callbacks are raw escape-hatch text emit-expr never sees; those were already
  // diagnosed by the AST walk above.)
  {
    const _seenSync = new Set<string>();
    for (const _spc of _syncPeerCalls) {
      const _sp = (_spc.span ?? {}) as { start?: number };
      const _key = `${_spc.name}@${_sp.start ?? -1}`;
      if (_seenSync.has(_key)) continue;
      _seenSync.add(_key);
      // s440 — a site recorded for a NESTED helper carries the root of its
      // asyncness: one async through a stdlib call / `?{}` is the stdlib code;
      // one through a peer server fn (and every legacy peer / alias / dispatch
      // record, which carries no root) is E-SERVER-FN-IN-SYNC-CALLBACK.
      const _site = _spc as SyncCallSite;
      if (_site.rootKind === "stdlib") {
        _diagAsyncStdlibSyncCb(_site.name, _site.span, _site.via);
      } else {
        _diagSyncCb(_site.name, _site.span, _site.via);
      }
    }
  }

  // Issue #26 Finding-2 (S239 adversarial review) — drain the async-stdlib
  // sync-callback record. emit-expr recorded every Promise-returning stdlib
  // import call (`scrml:auth` verifyPassword/hashPassword, crypto, redis, http …)
  // it lowered to a BARE call because the position was NOT awaitable (a
  // synchronous `.some`/`.find`/`.filter`/`.map` callback body, a nested lambda,
  // or a parameter default — `await` is illegal in all three). Each is a SILENT
  // auth-bypass surface: a bare `verifyPassword(...)` returns a truthy Promise,
  // so `hashes.some(h => verifyPassword(pw, h))` accepts every password. The #26
  // fix auto-awaits this call in an awaitable position but could not extend the
  // await here — so we FAIL CLOSED with a hard error (parallel to the peer-fn
  // E-SERVER-FN-IN-SYNC-CALLBACK drain above) instead of shipping the leak.
  {
    const _seenAsyncStdlib = new Set<string>();
    for (const _sac of _syncStdlibAsyncCalls) {
      const _sp = (_sac.span ?? {}) as { start?: number };
      const _key = `${_sac.name}@${_sp.start ?? -1}`;
      if (_seenAsyncStdlib.has(_key)) continue;
      _seenAsyncStdlib.add(_key);
      _diagAsyncStdlibSyncCb(_sac.name, _sac.span);
    }
  }

  // §8.11 Mount-Hydration Coalescing — synthetic __mountHydrate route.
  // Emitted iff ≥2 `server @var` decls carry callable initExprs. Body awaits
  // all loaders in parallel (Promise.all) and returns a keyed JSON object.
  // Tier 1 coalescing (§8.9.2) applies automatically when the loaders share
  // this handler (sibling DGNodes) — see §8.11.2.
  // Fork 2A: the /__mountHydrate route is client-cell hydration infra (a headless
  // program has no client cells to hydrate) — web-app-only (`&& _webAppShape`).
  if (_needsMountHydrate && _webAppShape) {
    const mhHandlerName = "_scrml_mountHydrate_handler";
    const mhRouteName = "_scrml_route___mountHydrate";
    lines.push("// --- §8.11 synthetic __mountHydrate route (compiler-generated) ---");
    lines.push(`async function ${mhHandlerName}(_scrml_req) {`);
    // Build the list of (name, server-rewritten initExpr, per-cell auth) triples.
    // M-7C-D-12 Track 3: fallback uses "null" not "undefined" per §42.5/§42.8.
    // authExpr === null → the cell is PUBLIC (always served). Otherwise it is the
    // JS predicate that must hold for THIS request to receive the cell's payload
    // (§52.15.5 per-cell gate; a `role:X` cell needs `role === X`, a `required`
    // cell needs `isAuth`). Distinct roles are NEVER collapsed to one route gate.
    const mhEntries = _mhCallableDecls.map((decl) => {
      const name = decl.name as string;
      const expr = emitExprField((decl as any).initExpr, (decl as any).init ?? "null", { mode: "server" });
      const _g = serverLoadGateMode(decl, authMiddlewareEntry);
      const authExpr: string | null = !_g.gate
        ? null
        : (_g.role
            ? `(_scrml_cu.isAuth && _scrml_cu.role === ${JSON.stringify(_g.role)})`
            : "_scrml_cu.isAuth");
      return { name, expr, authExpr };
    });
    const _mhAnyGated = mhEntries.some((e) => e.authExpr !== null);
    if (!_mhAnyGated) {
      // All cells public — the original coalesced form (byte-identical, pre-S255).
      lines.push(`  const [${mhEntries.map((_, i) => `_scrml_mh_v${i}`).join(", ")}] = await _scrml_g.Promise.all([`);
      for (const e of mhEntries) lines.push(`    _scrml_g.Promise.resolve(${e.expr}),`);
      lines.push(`  ]);`);
      for (const l of _mountHydrateOpaqueGuard(mhEntries.length, "  ")) lines.push(l);
      lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify({`);
      // §14.8.9 / §14.8.10 — REDACT AT THIS SINK. `/__mountHydrate` is a client
      // egress: each `_scrml_mh_v<i>` is a `server @var` loader's result, which
      // for a `?{}` loader is a PROTECT-TAGGED row set. `JSON.stringify` ignores
      // the Symbol-keyed descriptor, so without this the protected column crossed
      // the wire in cleartext on `POST /__mountHydrate` — REPRODUCED end-to-end by
      // executing the emitted handler: `passwordHash` shipped in full while the
      // SSR compose handler forty lines below redacted THE SAME TWO VALUES.
      //
      // ⚑ IT WAS MISSED BY THREE COMPLETENESS PROOFS THAT ALL ENUMERATED OVER THE
      // REDACTOR (its call sites / SPEC's list of the boundaries it covers / the
      // ways to bypass it). A sink that never adopted the redactor is outside all
      // three frames AT ONCE, so their agreement measured nothing. The obligation
      // is over the DATA, so the enumeration has to be over the SERIALIZER.
      //
      // Per-value rather than one call over the wrapper object, mirroring the SSR
      // seed's `_scrml_ssr_state[<name>] = _egressRedact("_scrml_cv")` exactly —
      // that composition is already proven for both floors. `_egressRedact` is
      // the identity when neither floor is active, so a plain app is byte-unchanged.
      mhEntries.forEach((e, i) => lines.push(`    ${JSON.stringify(e.name)}: ${_egressRedact(`_scrml_mh_v${i}`)},`));
      lines.push(`  }), {`);
      lines.push(`    status: 200,`);
      lines.push(`    headers: { "Content-Type": "application/json" },`);
      lines.push(`  });`);
    } else {
      // Mixed / gated — resolve identity ONCE, then gate each cell by its OWN auth.
      // A cell's loader RUNS only when the request is authorized for it (the ternary
      // short-circuits — an unauthorized loader is never invoked), and its payload
      // is included in the keyed response only when authorized. Unauthorized cells
      // are simply absent from the response (the client leaves them unhydrated).
      lines.push(`  const _scrml_cu = _scrml_current_user(_scrml_req);`);
      lines.push(`  const [${mhEntries.map((_, i) => `_scrml_mh_v${i}`).join(", ")}] = await _scrml_g.Promise.all([`);
      for (const e of mhEntries) {
        // §42.5/§42.8 — scrml absence is `null`, never `undefined`. The unauthorized
        // branch value is discarded (the cell is not included in _scrml_mh_out below),
        // but emit `null` to keep the output canon + quiet W-CG-UNDEFINED-INTERPOLATION.
        lines.push(e.authExpr === null
          ? `    _scrml_g.Promise.resolve(${e.expr}),`
          : `    (${e.authExpr}) ? _scrml_g.Promise.resolve(${e.expr}) : _scrml_g.Promise.resolve(null),`);
      }
      lines.push(`  ]);`);
      for (const l of _mountHydrateOpaqueGuard(mhEntries.length, "  ")) lines.push(l);
      lines.push(`  const _scrml_mh_out = {};`);
      // §14.8.9 / §14.8.10 — redact at the sink, same as the all-public arm above.
      // The per-cell AUTH gate and the egress floor are ORTHOGONAL: auth decides
      // WHETHER this request receives the cell at all, the floor decides WHICH
      // COLUMNS of it may cross. An authorized cell still owes the column strip,
      // so this arm needs the redact just as much as the public one.
      mhEntries.forEach((e, i) => {
        const _mhVal = _egressRedact(`_scrml_mh_v${i}`);
        lines.push(e.authExpr === null
          ? `  _scrml_mh_out[${JSON.stringify(e.name)}] = ${_mhVal};`
          : `  if (${e.authExpr}) _scrml_mh_out[${JSON.stringify(e.name)}] = ${_mhVal};`);
      });
      lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify(_scrml_mh_out), {`);
      lines.push(`    status: 200,`);
      lines.push(`    headers: { "Content-Type": "application/json" },`);
      lines.push(`  });`);
    }
    lines.push(`}`);
    lines.push("");
    lines.push(`export const ${mhRouteName} = {`);
    lines.push(`  path: "/__mountHydrate",`);
    lines.push(`  method: "POST",`);
    lines.push(`  handler: ${mhHandlerName},`);
    lines.push(`};`);
    lines.push("");
  }

  // §52.3.5 / §52.6.1 — synthetic /__serverLoad/<var> route per Tier-1
  // server-authority TYPE instance. The handler runs the read-authority
  // `SELECT * FROM <table>` server-side and returns the rows as JSON; the
  // client-side load IIFE (emit-sync emitServerAuthorityLoad) POSTs to it on
  // mount and lands the rows via the ordinary reactive set. The WRITE is the
  // developer's own `?{}` server fn (§52.6.2, Q1=C) — no write route.
  // Fork 2A: §52 server-authority /__serverLoad routes hydrate CLIENT reactive
  // cells; a headless (no-UI) program has none, so the loop is shape-gated (the
  // iterable is empty in headless mode → zero /__serverLoad routes emitted).
  for (const inst of (_webAppShape ? _serverAuthorityInstances : [])) {
    const varName = inst.name as string;
    const table = (inst as any).serverAuthorityTable as string;
    const slHandler = `_scrml_serverLoad_${varName}_handler`;
    const slRoute = `_scrml_route___serverLoad_${varName}`;
    // The table name comes from a `table="…"` literal in the type-decl; it is a
    // SQL identifier, not user input, so it is interpolated directly. (The
    // recogniser only accepts an opener `table=STRING`; there is no bound param.)
    lines.push(`// --- §52.6.1 server-authority load route for < ${varName} > (SELECT * FROM ${table}) ---`);
    lines.push(`async function ${slHandler}(_scrml_req) {`);
    // §52 (S233) Fork-4 route gate — close the anonymous-POST hole. The page
    // redirect does NOT cover /__serverLoad (a separate route), so the data
    // route enforces the auth requirement itself (401 JSON), default-inheriting
    // the enclosing <page>/<program auth=> + honoring a per-var auth= (4c).
    {
      const _slGate = _serverLoadGateForVar.get(varName);
      if (_slGate && _slGate.gate) {
        lines.push(`  const _scrml_authResult = _scrml_serverload_auth(_scrml_req, ${JSON.stringify(_slGate.role)});`);
        lines.push(`  if (_scrml_authResult) return _scrml_authResult;`);
      }
    }
    // §14.8.9 / §52.8 — the SSR `/__serverLoad` prerender payload is a CLIENT
    // egress and SHALL apply the same protected-column redaction (else a
    // protected column ships in the first-paint payload, the W-AUTH-002 leak).
    // This `SELECT * FROM <table>` is hand-emitted (not via rewriteSqlRefs), so
    // tag `_scrml_rows` inline with the table's protected columns, then redact.
    // §14.8.10 — a `SELECT * FROM <tenant-scoped table>` already carries
    // `tenant_id` (star includes it → no floor-add); the rows are filtered to the
    // request's tenant at the source (innermost), then protect-tagged, then
    // redacted at the sink (defense in depth).
    const _slProtCols = _protectActive ? _protectCtx.protectedByTable.get(table) : undefined;
    const _slTenant = _tenantActive && _tenantCtx.tenantScopedTables.has(table);
    if (_slTenant) _tenantStripsFromHandEmit.push(`SELECT * FROM ${table}`);
    if ((_slProtCols && _slProtCols.size > 0) || _slTenant) {
      let _rowsExpr = `await ${_dbIdentAt(inst) ?? fallbackSqlHandle()}\`SELECT * FROM ${table}\``;
      if (_slTenant) _rowsExpr = wrapWithTenantScope(_rowsExpr, { kind: "read", table, keys: [{ col: "tenant_id", add: null }] });
      if (_slProtCols && _slProtCols.size > 0) _rowsExpr = `_scrml_protect_tag(${_rowsExpr}, ${JSON.stringify([..._slProtCols])})`;
      lines.push(`  const _scrml_rows = ${_rowsExpr};`);
      lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify(${_egressRedact("_scrml_rows")}), {`);
    } else {
      lines.push(`  const _scrml_rows = await ${_dbIdentAt(inst) ?? fallbackSqlHandle()}\`SELECT * FROM ${table}\`;`);
      lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify(_scrml_rows), {`);
    }
    lines.push(`    status: 200,`);
    lines.push(`    headers: { "Content-Type": "application/json" },`);
    lines.push(`  });`);
    lines.push(`}`);
    lines.push("");
    lines.push(`export const ${slRoute} = {`);
    lines.push(`  path: "/__serverLoad/${varName}",`);
    lines.push(`  method: "POST",`);
    lines.push(`  handler: ${slHandler},`);
    lines.push(`};`);
    lines.push("");
  }

  // §52.6.5 Pattern C (S216 disposition A) — synthetic /__serverLoad/<var>
  // route per Tier-2 `<var server> = ?{…}` decl whose inline `?{}` IS the mount
  // load. Unlike the Tier-1 path above (a FIXED `SELECT * FROM <table>`), this
  // runs the cell's ACTUAL `?{}` query server-side, lowered through the
  // canonical §44 SQL emitter (emitLogicNode case "sql" — same path a `?{}`
  // inside a server fn body takes), so the `.get()`/`.all()` terminator and any
  // bound params are handled identically. Param-free only (the filter already
  // excludes param-bearing forms); the query never leaks to the client (the
  // route is SERVER-only, and the client fetch POSTs an empty body).
  // Fork 2A: Pattern-C /__serverLoad routes are also client-cell hydration —
  // shape-gated (empty iterable in headless mode → zero routes emitted).
  for (const decl of (_webAppShape ? _patternCLoadDecls : [])) {
    const varName = decl.name as string;
    const slHandler = `_scrml_serverLoad_${varName}_handler`;
    const slRoute = `_scrml_route___serverLoad_${varName}`;
    // Lower the cell's `?{}` to its server-side form (e.g.
    // `(await _scrml_sql`SELECT …`)[0] ?? null;` for `.get()`; S465 — with a
    // tail, the whole initializer, e.g. `await (((await _scrml_sql`…`)[0] ?? null).name)`).
    const sqlExpr = _patternCLoadExpr(decl);
    // §52 (S233) Fork-3 — the lowered query references the @currentUser ambient
    // (`_scrml_currentUser`) iff it carries a `${@currentUser.…}` row-scope filter.
    const _slUsesCurrentUser = sqlExpr.includes("_scrml_currentUser");
    lines.push(`// --- §52.6.5 Pattern C server-cell load route for < ${varName} > (inline ?{}) ---`);
    lines.push(`async function ${slHandler}(_scrml_req) {`);
    // §52 (S233) Fork-4 route gate — 401 JSON, default-inherit + per-var auth=.
    {
      const _slGate = _serverLoadGateForVar.get(varName);
      if (_slGate && _slGate.gate) {
        lines.push(`  const _scrml_authResult = _scrml_serverload_auth(_scrml_req, ${JSON.stringify(_slGate.role)});`);
        lines.push(`  if (_scrml_authResult) return _scrml_authResult;`);
      }
    }
    // §52 (S233) Fork-3 row-scope — bind the per-request @currentUser identity so
    // `WHERE user_id = ${@currentUser.id}` resolves server-side under the request.
    // Anon → @currentUser.id is `null` → SQL NULL → zero rows (fails closed).
    if (_slUsesCurrentUser) {
      lines.push(`  const _scrml_currentUser = _scrml_current_user(_scrml_req);`);
    }
    // sqlExpr already begins with `await` (the §44 lowering emits
    // `(await _scrml_sql`…`)[0] ?? null` for `.get()`, `await _scrml_sql`…`` for
    // `.all()`); do NOT double-await.
    lines.push(`  const _scrml_result = ${sqlExpr};`);
    // §14.8.9 — SSR `/__serverLoad` Pattern-C payload is a client egress. The
    // `?{}` was lowered through rewriteSqlRefs (protect-tagged when it carries a
    // protected column); redact at the sink so the descriptor is honored.
    if (_protectActive || _tenantActive) {
      lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify(${_egressRedact("_scrml_result")}), {`);
    } else {
      lines.push(`  return new _scrml_g.Response(_scrml_g.JSON.stringify(_scrml_result), {`);
    }
    lines.push(`    status: 200,`);
    lines.push(`    headers: { "Content-Type": "application/json" },`);
    lines.push(`  });`);
    lines.push(`}`);
    lines.push("");
    lines.push(`export const ${slRoute} = {`);
    lines.push(`  path: "/__serverLoad/${varName}",`);
    lines.push(`  method: "POST",`);
    lines.push(`  handler: ${slHandler},`);
    lines.push(`};`);
    lines.push("");
  }

  // §52.8 (ssr-b-substrate) — SSR pre-render: inline server-authoritative
  // state seed. A request-time HTML-composition GET route that runs the SAME
  // server-authority queries the /__serverLoad + /__mountHydrate routes run
  // (reusing the §14.8.9 _scrml_protect_tag → _scrml_protect_redact egress sink),
  // reads the sibling compiled <base>.html, and injects
  // <script>window.__scrml_ssr_state={…}</script> before </head> so the client
  // seeds its cells BEFORE mount (kills the fetch RTT; delivers the construction-
  // time value the engine `server=@cell` ride needs). This is the FIRST compiler-
  // emitted route returning text/html. B-SUBSTRATE ONLY: it narrows the first-
  // paint flash to a synchronous client render — it does NOT pre-render markup,
  // so §52.8's "no placeholder on first paint" + W-AUTH-002 are the A-terminus,
  // out of scope here.
  {
    // §52.15.5 (S255 auto-make-safe) — the SSR compose route is an ANONYMOUS-
    // reachable GET (it serves the first-paint HTML to every viewer, gated or
    // not). Baking an AUTH-SCOPED, non-row-scoped cell's rows into that first
    // paint + the `window.__scrml_ssr_state` seed leaks EVERY row to an
    // unauthenticated viewer — strictly worse than the gated `/__serverLoad`
    // client fetch (401 for anon) this route accelerates. Mirror the §14.8.9
    // protect-floor shape: AUTO-OMIT the cell at this egress sink (it hydrates
    // client-side behind its own gate) + an INFO lint (type-system emits
    // I-SSR-AUTH-SCOPED-CLIENT-HYDRATED, §34), NOT a hard error. This is the
    // route-admission × row-selection axis (§52.15.4), orthogonal to and
    // stacking with the §14.8.9 column-redaction already applied below.
    //
    // A cell is omitted iff it is auth-scoped (its `/__serverLoad` route gates —
    // `serverLoadGateMode(...).gate`) AND its SSR query is NOT row-scoped. Row
    // scope means a Pattern-C query filtered by the server-ambient `@currentUser`
    // (`WHERE … = ${@currentUser.id}`): the compose handler runs it UNDER the
    // request, so anon → `@currentUser.id is not` → SQL NULL → zero rows
    // (fail-closed, §52.15.3). Public cells (`auth="none"`/no app auth → gate
    // false) and row-scoped cells stay SSR-seeded — do NOT over-omit.
    // §52.15.5 (S255) — row-scope MUST use the SAME structured predicate the
    // type-system lint uses (`queryInterpolationsAreServerAmbientOnly`, gated on
    // the same `@currentUser` shadow check `_currentUserAmbient` ≡ the lint's
    // `!fileDeclaresReactiveCell(...,"currentUser")`), so the SSR-seed OMISSION and
    // the I-SSR lint PROVABLY coincide on the sql-load set. A naive substring
    // (`q.includes("@currentUser")`) diverges — it counts a literal `@currentUser`
    // in SQL string data / a comment as row-scope, KEEPING an auth-scoped unscoped
    // cell in the anon seed while the lint reports it omitted-and-safe (a leak).
    // The predicate scans ONLY the interior of each LIVE `${...}` (comment-stripped).
    const _ssrCellIsRowScoped = (decl: unknown): boolean => {
      const q = serverVarDeclLoadQuery(decl as any) ?? ""; // S465 — bare or tailed Pattern C
      return _currentUserAmbient && queryInterpolationsAreServerAmbientOnly(q);
    };
    const _ssrOmitAuthScoped = (varName: string, rowScoped: boolean): boolean => {
      const _g = _serverLoadGateForVar.get(varName);
      return !!(_g && _g.gate) && !rowScoped;
    };
    // The auth-scoped cells auto-omitted from this sink (kept for the readable
    // header comment in the emitted handler — the omission must never be silent).
    const _ssrOmittedVarNames: string[] = [];
    const _ssrSeedTier1 = _serverAuthorityInstances.filter((inst) => {
      // A Tier-1 instance is `SELECT * FROM <table>` — never row-scoped.
      if (_ssrOmitAuthScoped(inst.name as string, false)) {
        _ssrOmittedVarNames.push(inst.name as string);
        return false;
      }
      return true;
    });
    const _ssrSeedPatternC = _patternCLoadDecls.filter((decl) => {
      if (_ssrOmitAuthScoped(decl.name as string, _ssrCellIsRowScoped(decl))) {
        _ssrOmittedVarNames.push(decl.name as string);
        return false;
      }
      return true;
    });
    // Coalesced-callable-init cells hydrate via `/__mountHydrate`. §52.15.5 omits
    // them from the anon SSR seed PER CELL: an auth-scoped (gated) callable cell is
    // omitted (it client-hydrates behind its own per-cell /__mountHydrate gate; the
    // I-SSR lint fires for it from the type-system) — a PUBLIC (auth="none")
    // callable cell stays SSR-seeded (round-3 defect 4 — do NOT sweep public into
    // the gated group). A callable loader is opaque to the compiler, so a gated
    // callable cell is never row-scopable → always the omit case.
    const _ssrSeedCallable = _needsMountHydrate
      ? _mhCallableDecls.filter((d) => {
          if (serverLoadGateMode(d, authMiddlewareEntry).gate) {
            _ssrOmittedVarNames.push(d.name as string);
            return false;
          }
          return true;
        })
      : [];
    const _hasSsrSeed =
      _ssrSeedTier1.length > 0 || _ssrSeedPatternC.length > 0 || _ssrSeedCallable.length > 0;
    // §39.2.3 canonical CSRF delivery — when `csrf="auto"` the request-time
    // HTML-composition route ALSO fills the `<meta name="csrf-token">`
    // placeholder (emitted empty into the static head by codegen/index.ts) with
    // the loading viewer's session synchronizer token. This is why the compose
    // route is emitted even for an auth+csrf app with NO server-authority seed:
    // the meta-tag first-paint token delivery needs a per-request HTML rewrite.
    const _csrfMetaInject = authMiddlewareEntry?.csrf === "auto";
    // Fork 2A: the SSR pre-render / CSRF-meta HTML-composition route is the
    // request-time text/html emitter for a UI program — web-app-only. A headless
    // listener-owning program emits no html (`&& _webAppShape`); this also keeps
    // the `_scrml_session_middleware` reference inside (CSRF-meta) from dangling.
    if ((_hasSsrSeed || _csrfMetaInject) && _webAppShape) {
      const _ssrHtmlBase = _pathBasename(filePath, ".scrml");
      const _ssrServedPath = computeServedPath(filePath, (fileAST as any)._outputBaseDir);
      // §52 (S233) Fork-3 — a Pattern-C seed query reads @currentUser iff it
      // carries a row-scope filter. The SSR pre-render MUST run that query UNDER
      // the request (else an unscoped run bakes cross-user rows into the first
      // paint — the auto-omitted I-SSR-AUTH-SCOPED-CLIENT-HYDRATED case above; §52.8 / dive §7).
      const _ssrUsesCurrentUser = _currentUserAmbient && _ssrSeedPatternC.some((d) => {
        const q = serverVarDeclLoadQuery(d) ?? "";
        return typeof q === "string" && q.includes("@currentUser");
      });
      // §52.8 A-terminus (Dispatch 1) — server-side per-row markup renderers. For
      // every `<each in=@<seededCell>>` whose per-item template is within the
      // supported subset, emit a string-building render fn (fed the SAME redacted
      // rows the seed carries) so the compose handler can fill the each-mount div
      // with the rows. Falls back (empty mount, client renders) for any each the
      // renderer cannot faithfully serialize — never ships wrong markup.
      const _ssrSeededVarNames = new Set<string>();
      for (const _inst of _ssrSeedTier1) _ssrSeededVarNames.add(_inst.name as string);
      for (const _decl of _ssrSeedPatternC) _ssrSeededVarNames.add(_decl.name as string);
      for (const _decl of _ssrSeedCallable) _ssrSeededVarNames.add(_decl.name as string);
      const _ssrRenderers = buildSsrEachRenderers(fileAST, _ssrSeededVarNames, errors, filePath);
      if (_ssrRenderers.length > 0) {
        for (const _hl of SSR_RENDER_HELPER.split("\n")) lines.push(_hl);
        // §5.2 rule 3 (S457) — a row attribute that writes a data-supplied URL calls the guard.
        if (_ssrRenderers.some((_r) => _r.fnLines.some((_fl) => _fl.includes("_scrml_safe_url(")))) {
          for (const _hl of SSR_URL_GUARD_HELPER.split("\n")) lines.push(_hl);
        }
        for (const _r of _ssrRenderers) {
          for (const _fl of _r.fnLines) lines.push(_fl);
          lines.push("");
        }
      }
      lines.push(`// --- §52.8 SSR pre-render + §39.2.3 CSRF meta-token injection (request-time HTML composition) ---`);
      if (_ssrOmittedVarNames.length > 0) {
        // §52.15.5 auto-make-safe — record the auth-scoped cells the compiler kept
        // OUT of this anonymous-reachable first paint (they hydrate client-side
        // behind their gated /__serverLoad fetch). The omission is never silent.
        lines.push(
          `// §52.15.5: auth-scoped cell(s) NOT SSR-seeded (client-hydrated behind their gate): ` +
          _ssrOmittedVarNames.map((n) => `@${n}`).join(", "),
        );
      }
      lines.push(`async function _scrml_ssr_compose_handler(_scrml_req) {`);
      // §52.13 — this route SERVES the page document, so under `auth="required"` it
      // runs the same gate as `_scrml_protected_document.guard` (the host's static
      // branch). It is mounted as a route and dispatched BEFORE that static branch,
      // so without this an anonymous GET of the page path got the markup at 200
      // (S441 review F1 — reopened g-auth-required-does-not-protect-the-served-html-
      // document once csrf="auto", which always emits this route, became the default
      // under auth=). The gate runs first: no seed query executes for an anonymous
      // request. `authMiddlewareEntry` here is always an auth="required" entry (the
      // only mode route-inference registers), and `_scrml_auth_check` is emitted for
      // every such web-app unit — the same condition this route is emitted under.
      if (authMiddlewareEntry) {
        lines.push(`  const _scrml_doc_auth = _scrml_auth_check(_scrml_req);`);
        lines.push(`  if (_scrml_doc_auth) return _scrml_doc_auth;`);
      }
      if (_hasSsrSeed) {
        lines.push(`  const _scrml_ssr_state = {};`);
      }
      // §52 (S233) Fork-3 — bind the per-request @currentUser so the seed queries
      // below run row-scoped under THIS viewer (each first paint contains only
      // their rows). Anon → @currentUser.id is null → SQL NULL → zero rows.
      if (_ssrUsesCurrentUser) {
        lines.push(`  const _scrml_currentUser = _scrml_current_user(_scrml_req);`);
      }
      // Tier-1 instances — SELECT * FROM <table> (+ §14.8.9 protect tag/redact and
      // the §14.8.10 tenant source filter + sink re-check when applicable).
      for (const inst of _ssrSeedTier1) {
        const _vn = inst.name as string;
        const _tbl = (inst as any).serverAuthorityTable as string;
        const _prot = _protectActive ? _protectCtx.protectedByTable.get(_tbl) : undefined;
        const _tenTbl = _tenantActive && _tenantCtx.tenantScopedTables.has(_tbl);
        if (_tenTbl) _tenantStripsFromHandEmit.push(`SELECT * FROM ${_tbl}`);
        if ((_prot && _prot.size > 0) || _tenTbl) {
          let _rowsExpr = `await ${_dbIdentAt(inst) ?? fallbackSqlHandle()}\`SELECT * FROM ${_tbl}\``;
          if (_tenTbl) _rowsExpr = wrapWithTenantScope(_rowsExpr, { kind: "read", table: _tbl, keys: [{ col: "tenant_id", add: null }] });
          if (_prot && _prot.size > 0) _rowsExpr = `_scrml_protect_tag(${_rowsExpr}, ${JSON.stringify([..._prot])})`;
          lines.push(`  { const _scrml_rows = ${_rowsExpr};`);
          lines.push(`    _scrml_ssr_state[${JSON.stringify(_vn)}] = ${_egressRedact("_scrml_rows")}; }`);
        } else {
          lines.push(`  _scrml_ssr_state[${JSON.stringify(_vn)}] = await ${_dbIdentAt(inst) ?? fallbackSqlHandle()}\`SELECT * FROM ${_tbl}\`;`);
        }
      }
      // Tier-2 Pattern-C — the cell's actual inline ?{} (same §44 lowering the
      // /__serverLoad/<var> route uses), redacted at the sink when protected/tenant.
      for (const decl of _ssrSeedPatternC) {
        const _vn = decl.name as string;
        const _sqlExpr = _patternCLoadExpr(decl); // S465 — the same expression the route runs (tail applied)
        if (_protectActive || _tenantActive) {
          lines.push(`  { const _scrml_result = ${_sqlExpr};`);
          lines.push(`    _scrml_ssr_state[${JSON.stringify(_vn)}] = ${_egressRedact("_scrml_result")}; }`);
        } else {
          lines.push(`  _scrml_ssr_state[${JSON.stringify(_vn)}] = ${_sqlExpr};`);
        }
      }
      // Tier-2 coalesced-callable-init — run the same server-rewritten initExpr the
      // /__mountHydrate route runs (a server fn / inline expr), redacted at the sink.
      for (const decl of _ssrSeedCallable) {
        const _vn = decl.name as string;
        const _expr = emitExprField((decl as any).initExpr, (decl as any).init ?? "null", { mode: "server" });
        if (_protectActive || _tenantActive) {
          lines.push(`  { const _scrml_cv = await _scrml_g.Promise.resolve(${_expr});`);
          lines.push(`    _scrml_ssr_state[${JSON.stringify(_vn)}] = ${_egressRedact("_scrml_cv")}; }`);
        } else {
          lines.push(`  _scrml_ssr_state[${JSON.stringify(_vn)}] = await _scrml_g.Promise.resolve(${_expr});`);
        }
      }
      // Read the sibling compiled <base>.html. Always `let`: the enclosing gate
      // guarantees `_hasSsrSeed || _csrfMetaInject`, so _scrml_html is reassigned
      // by at least one of the meta injection, the each-mount fills, or the seed
      // injection below.
      lines.push(`  let _scrml_html = await _scrml_g.Bun.file(new _scrml_g.URL(${JSON.stringify("./" + _ssrHtmlBase + ".html")}, import.meta.url)).text();`);
      // §52.8 A-terminus — fill each server-authority <each> mount with its
      // server-rendered (redacted) rows so view-source of the first paint shows
      // the data, not an empty placeholder. data-scrml-key markers ride each row.
      for (const _r of _ssrRenderers) {
        lines.push(`  _scrml_html = _scrml_ssr_fill_mount(_scrml_html, ${JSON.stringify(_r.mountId)}, ${_r.fnName}(_scrml_ssr_state[${JSON.stringify(_r.varName)}]));`);
      }
      // §39.2.3 — fill the `<meta name="csrf-token" content="">` placeholder with
      // THIS viewer's session synchronizer token. The middleware mints + persists
      // it lazily on read, so a logged-in first paint carries a live token; an
      // anonymous viewer has no session record → the token stays empty and the
      // client falls back to the cookie + single-shot 403-retry (anonymous
      // mutations 302 before the CSRF gate anyway). The token is a compiler-minted
      // UUID; the `[<>"]` strip is a defensive guard so it can never break out of
      // the attribute even if the token format ever changes.
      if (_csrfMetaInject) {
        lines.push(`  const _scrml_csrf_meta_token = _scrml_g.String((_scrml_session_middleware(_scrml_req).csrfToken) || "").replace(/[<>"]/g, "");`);
        // FUNCTION replacer: a string 2nd-arg honors $&/$'/$`/$$ — a token containing
        // a $-sequence would otherwise expand into page content. The token is stripped
        // of [<>"] but NOT $, so the replacer form is the safe splice.
        lines.push(`  _scrml_html = _scrml_html.replace('<meta name="csrf-token" content="">', () => '<meta name="csrf-token" content="' + _scrml_csrf_meta_token + '">');`);
      }
      if (_hasSsrSeed) {
        // Inline the server-authoritative state seed before </head> so the client
        // hydrates BEFORE mount (kills the fetch RTT).
        //
        // The seed ships as a NON-EXECUTABLE data block:
        //   <script type="application/json" id="__scrml_ssr_state">{…}</script>
        // A `type` the browser does not recognise as a script language is a DATA
        // block per HTML: the UA never executes it, so `<program headers="strict">`'s
        // pinned `default-src 'self'` CSP (§39.2.5) has nothing to refuse. The client
        // runtime reads it with `document.getElementById(...)` + `JSON.parse` (the
        // 'ssr' runtime chunk). An executable `<script>window.__scrml_ssr_state=…`
        // would be refused outright under that CSP, which silently cost the page its
        // whole SSR seed — and §39.2.5's "override via handle()" escape does not
        // cover compiler-emitted content, so the author could not fix it.
        //
        // String.fromCharCode(92) is a backslash: every `<` in the JSON becomes the
        // `\u003c` JSON escape, which parses back to `<` and guarantees the payload
        // can never contain the `</script` that would end the data block early (a
        // `</script>` inside revealed string data stays inert).
        lines.push(`  const _scrml_seed_json = _scrml_g.JSON.stringify(_scrml_ssr_state).replace(/</g, _scrml_g.String.fromCharCode(92) + "u003c");`);
        lines.push(`  const _scrml_seed_tag = '<script type="application/json" id="__scrml_ssr_state">' + _scrml_seed_json + "</script>";`);
        // FUNCTION replacer: the seed JSON embeds server-authority cell/row values; a
        // string 2nd-arg would honor $&/$'/$`/$$ in that data and duplicate/corrupt the
        // page tail. (The </head> boundary is a literal string, not a regex, so a $ in
        // the DATA — not the pattern — is the hazard the replacer form neutralizes.)
        lines.push(`  _scrml_html = _scrml_html.includes("</head>")`);
        lines.push(`    ? _scrml_html.replace("</head>", () => _scrml_seed_tag + "</head>")`);
        lines.push(`    : _scrml_seed_tag + _scrml_html;`);
      }
      lines.push(`  return new _scrml_g.Response(_scrml_html, {`);
      lines.push(`    status: 200,`);
      lines.push(`    headers: { "Content-Type": "text/html; charset=utf-8" },`);
      lines.push(`  });`);
      lines.push(`}`);
      lines.push("");
      lines.push(`export const _scrml_route___ssr = {`);
      lines.push(`  path: ${JSON.stringify(_ssrServedPath)},`);
      lines.push(`  method: "GET",`);
      lines.push(`  handler: _scrml_ssr_compose_handler,`);
      lines.push(`};`);
      lines.push("");
    }
  }

  // Bug 2b (channel-codegen-fixes-2026-06-12): onserver:* channel attribute
  // handlers as PLAIN callable server functions. Per §38.6.1 / §38.7 these are
  // invoked by name from the WS `_scrml_ws_handlers` message/lifecycle path
  // (`message(ws, raw) { ...; handleMessage(msg); }`), NOT from an HTTP RPC
  // route — so they emit as ordinary `function name(params) { ... }` here with
  // `broadcast()`/`disconnect()` injected (same as a channel-owned server fn),
  // and NO route handler / client fetch stub (route was suppressed in RI). The
  // body's channel-cell writes lower to the broadcast wire via emit-logic's
  // server-arm bare-expr handling (the `channelOwnedCells` opt), so the
  // function syncs to subscribers exactly as a channel publisher does.
  if (channelWsHandlerFns.length > 0) {
    for (const { fnNode, route } of channelWsHandlerFns) {
      setServerSessionContextSpan({ ...(fnNode.span as object), file: filePath });
      const name: string = fnNode.name ?? "anon";
      const params: any[] = fnNode.params ?? [];
      const wsParamNames: string[] = params.map((p: any, i: number) =>
        typeof p === "string" ? p.split(":")[0].trim() : (p.name ?? `_scrml_arg_${i}`)
      );
      const _wsOwnerChannel = channelFnMap.get(name);
      const _wsChannelOwnedCells = _wsOwnerChannel ? channelCellMap.get(_wsOwnerChannel) ?? null : null;
      const _wsFnOpts = {
        boundary: "server" as const,
        ..._fnDbOpts(fnNode), // §8.1.1 — the nearest-scope handle of its `?{}` sites
        channelOwnedCells: _wsChannelOwnedCells,
        declaredNames: new Set<string>(wsParamNames),
        insideFunctionBody: true,
        // Issue #1: resolve sibling server-fn calls to in-process peer callables.
        serverFnNames: _serverFnPeerNames,
        serverFnPeerAliasNames: _peerAliasesFor(fnNode), serverFnPeerDispatchObjs: _peerDispatchObjsFor(fnNode),
        syncPeerCalls: _syncPeerCalls,
        // Issue #26: auto-await Promise-returning stdlib import calls.
        asyncCalleeMap: _asyncCalleeMap,
        asyncExportRegistry: _asyncExportRegistry,
        // g-value-native-map-set-server-runtime (Part A) — mirror of CSRF path.
        ...localMapSetOptsFor(fnNode),
      };
      // §7.3.2 (s466) — the handler keeps its parameter defaults.
      const _wsDefaults = serverParamDefaults(params, filePath, _wsFnOpts, fnNode, _atReadingServerFns, _placementOnlyServerFns);
      const _wsSig = wsParamNames.map((n, i) => serverParamSignature(n, _wsDefaults[i] ?? null));
      lines.push(`// §38.6.1 onserver:* handler "${name}" — invoked from _scrml_ws_handlers (no HTTP route)`);
      const _wsHeadIdx = lines.length;
      lines.push(`function ${name}(${_wsSig.join(", ")}) {`);
      if (_wsOwnerChannel) {
        for (const l of emitBroadcastInjection(_wsOwnerChannel, "  ")) lines.push(l);
      }
      const wsBody: any[] = fnNode.body ?? [];
      const _wsBodyLines: string[] = [];
      for (const stmt of wsBody) {
        const code = serverRewriteEmitted(emitLogicNode(stmt, _wsFnOpts));
        if (code) {
          for (const line of indentBodyLines(code, "  ")) _wsBodyLines.push(line);
        }
      }
      // Server-mode `@cell` reads lower to `_scrml_body["cell"]` (the HTTP
      // request-body shape). A WS-invoked handler has NO request body, so define
      // an empty fallback to avoid a bare `_scrml_body` ReferenceError. NOTE:
      // server-side authoritative channel-cell READ state is SPEC-silent (§38.4
      // defines the client-held + `__sync`-wire model, not a server cell store),
      // so a handler that READS a channel cell resolves to the empty default.
      // The canonical §38.6.1 onserver:message form (broadcast from the parsed
      // message, no channel-cell read) is unaffected. See DEFERRED note in the
      // change-id progress log.
      if (_wsBodyLines.some(l => l.includes("_scrml_body"))) {
        lines.push(`  const _scrml_body = {};`);
      }
      // S466 r8 — a handler whose body awaits at its own level (a call to an async
      // imported helper, a peer, an async stdlib export — classified like any server
      // body) is emitted `async`; the WS callbacks await it (emit-channel.ts §19.10.6).
      // Decided on the emitted body's syntax; was a sync function holding `await`
      // (E-CODEGEN-INVALID-LOGIC "could not lower this construct").
      if (bodyTextHasOwnAwait(_wsBodyLines.join("\n")) === true) {
        lines[_wsHeadIdx] = `async ${lines[_wsHeadIdx]}`;
      }
      for (const l of _wsBodyLines) lines.push(l);
      lines.push(`}`);
      lines.push("");
    }
  }

  // Channel WebSocket infrastructure (§35)
  if (channelNodes.length > 0) {
    const wsHandlerLines = emitChannelWsHandlers(channelNodes, errors, filePath ?? "");
    for (const l of wsHandlerLines) lines.push(l);

    // §40.2 (S441 ruling "yes on origin check") — the WebSocket upgrade is a GET,
    // outside the CSRF token mechanism, and a browser attaches the session cookie to
    // it. Without an Origin check a page on ANOTHER origin could open this socket as
    // the signed-in viewer (cross-site WebSocket hijacking): measured, it drove the
    // author's onserver:message handler and relayed a `__sync` write to every
    // subscriber. One helper per server module; every channel upgrade route calls it.
    // Web-app shape only: a headless program's channels carry no cookie credential.
    if (_webAppShape) {
      lines.push("// --- §40.2 WebSocket upgrade Origin check (compiler-generated) ---");
      lines.push("// A browser always sends Origin on a WebSocket handshake. Accept the upgrade only when it");
      lines.push("// names THIS server: the same host (X-Forwarded-Host when a proxy sets it, else the");
      lines.push("// request's own host) and the same scheme (X-Forwarded-Proto, else the request's), except");
      lines.push("// that an https page is accepted on a request that reached us as plain http (TLS ended at");
      lines.push("// a proxy that sets no X-Forwarded-Proto). `Origin: null` (an opaque origin) is refused.");
      lines.push("// No Origin header at all is a non-browser client, which cannot carry a victim's ambient");
      lines.push("// cookie — allowed; the channel's auth check below still applies to it.");
      lines.push("function _scrml_ws_origin_ok(req) {");
      lines.push("  const origin = req.headers.get('origin');");
      lines.push("  if (origin === null) return true;");
      lines.push("  try {");
      lines.push("    const _o = new _scrml_g.URL(origin);");
      lines.push("    const _u = new _scrml_g.URL(req.url);");
      lines.push("    const _host = (req.headers.get('x-forwarded-host') || '').split(',')[0].trim() || _u.host;");
      lines.push("    const _proto = ((req.headers.get('x-forwarded-proto') || '').split(',')[0].trim() || _u.protocol.replace(':', '')).toLowerCase().replace(/^ws(s?)$/, 'http$1');");
      lines.push("    const _self = new _scrml_g.URL(_proto + '://' + _host);");
      lines.push("    if (_o.host !== _self.host) return false;");
      lines.push("    return _o.protocol === _self.protocol || (_o.protocol === 'https:' && _self.protocol === 'http:');");
      lines.push("  } catch {");
      lines.push("    return false;");
      lines.push("  }");
      lines.push("}");
      lines.push("");
    }

    for (const chNode of channelNodes) {
      const chServerLines = emitChannelServerJs(
        chNode,
        errors,
        filePath ?? "",
        !!authMiddlewareEntry,
        // Fork 2A — the WS upgrade cookie-session auth guard (`_scrml_auth_check`)
        // is web-app-only; a headless listener-owning program's channels carry no
        // cookie auth (bearer is the later unit), so the reference is gated OFF in
        // headless — in lockstep with the suppressed `_scrml_auth_check` definition.
        _webAppShape,
      );
      for (const l of chServerLines) lines.push(l);
    }

    // §38.13.7 — realtime watches= feed server capture (Postgres LISTEN/NOTIFY).
    // Emits the trigger install + per-feed LISTEN bridge ONLY for a postgres
    // program with >=1 PK-resolved watches= channel; byte-identical (empty) for
    // a SQLite / no-db build or a non-watches channel set.
    // §8.1.1 (S451) — the feed's database is the nearest scope of its `watches=`
    // channels. All the feeds in a file share one change-capture block (one
    // connection), so feeds in two different database scopes are refused rather than
    // captured from one of them.
    const _feedNodes = channelNodes.filter((n: any) => n && n._rowChangeSynth && n._rowChangeSynth.pkColumn);
    const _feedIdents = [...new Set(_feedNodes.map((n: any) => _dbIdentAt(n)).filter((x: string | null): x is string => x !== null))];
    let _watchesHandle = DEFAULT_SQL_HANDLE;
    let _pgScope: DbScope | undefined;
    if (_feedIdents.length > 1) {
      const names = _feedIdents.map((id) => `\`${_dbScopesForFile.get(id)?.connectionString ?? id}\``).join(" and ");
      errors.push(new CGError(
        "E-SQL-011",
        `E-SQL-011: this file's \`watches=\` channels sit in different database scopes (${names}). ` +
        "Their change capture runs on one database connection per file; put the watched channels " +
        "inside the one `<program db=>` / `<db src=>` whose tables they watch (§8.1.1, §38.13.7).",
        { file: filePath, start: 0, end: 0, line: 1, col: 1 },
        "error",
      ));
    } else if (_feedIdents.length === 1) {
      const sc = _dbScopesForFile.get(_feedIdents[0]);
      if (sc && sc.driver === "postgres") { _watchesHandle = _feedIdents[0]; _pgScope = sc; }
    } else {
      // No feed sits under a database scope: the file default database, when it is
      // Postgres — in a single-database file only. With two or more databases the
      // feed's database is unknown: fail closed (UNRESOLVED → internal error).
      const sc = _dbScopesForFile.get(DEFAULT_SQL_HANDLE);
      if (sc && sc.driver === "postgres") { _pgScope = sc; _watchesHandle = fallbackSqlHandle(); }
    }
    // §14.8.9 — the watches re-SELECT + publish is a NEW compiler-emitted client
    // egress; pass the protected-column map so the LISTEN bridge tag-then-redacts
    // the published row (mirror of the SSR /__serverLoad Tier-1 hand-emitted SELECT).
    const _watchesBootLines = emitChannelWatchesServerBoot(
      channelNodes,
      _pgScope ? _pgScope.connectionString : null,
      errors,
      filePath ?? "",
      _protectActive ? _protectCtx.protectedByTable : null,
      null,
      _watchesHandle,
    );
    for (const l of _watchesBootLines) lines.push(l);
  }

  // S35 insight 22 — per-file WinterCG fetch handler + aggregate `routes`
  // array. Scans the just-emitted route manifest exports and appends:
  //   export const routes = [__ri_route_X, ...];
  //   export async function fetch(request) { ... }
  // Returns null on no match so the output composes with other handlers
  // via `scrml(req) ?? myApi(req)`. Does not touch CSRF inlining — Move 1
  // of Q4, CSRF stays per-handler until the scrml-server wrapper ships.
  const emitted = lines.join("\n");
  const routeNameRe = /^export const (_scrml_[A-Za-z0-9_]+|__ri_route_[A-Za-z0-9_]+) = \{\s*\n\s*path:/gm;
  const collected: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = routeNameRe.exec(emitted)) !== null) {
    collected.push(m[1]);
  }
  // §40.3 — a `handle()`-only program (no route= anywhere, no server fn) used to
  // collect ZERO routes and therefore emit NO dispatcher at all: the middleware
  // wrapper was defined and called zero times, 100% dead code. The onion is
  // top-level dispatch, so the aggregate now emits whenever the program has a
  // request pipeline, routes or not.
  const _emitAggregate: boolean =
    collected.length > 0 || _scrml_hasMW || _scrml_handleNode != null;
  const _wrapAggregate: boolean = _scrml_hasMW || _scrml_handleNode != null;

  if (_emitAggregate) {
    lines.push("// --- S35 insight 22: aggregate routes + WinterCG fetch handler ---");
    lines.push(`export const routes = [${collected.join(", ")}];`);
    lines.push("");
    if (_wrapAggregate) {
      // Route matching is the ONION'S DOWNSTREAM here, not the entry point.
      // `handle()` PRE runs first for every request; only `resolve(request)`
      // reaches this loop. `null` on no match keeps the documented composition
      // contract (`scrml(req) ?? myApi(req)`) — `_scrml_mw_wrap` normalizes that
      // to a tagged 404 before the author's `handle()` body ever sees it, and
      // `fetch` maps an untouched tagged 404 back to `null` below.
      lines.push("// Route dispatch — the DOWNSTREAM of the §40.3 handle() onion.");
      lines.push("async function _scrml_route_dispatch(request) {");
      lines.push("  const url = new _scrml_g.URL(request.url, 'http://localhost');");
      lines.push("  for (const r of routes) {");
      lines.push("    if (r.path === url.pathname && r.method === request.method) {");
      lines.push("      return r.handler(request);");
      lines.push("    }");
      lines.push("  }");
      lines.push("  return null;");
      lines.push("}");
      lines.push("");
      lines.push("// §40.3 — handle() PRE wraps ALL top-level dispatch: every request enters");
      lines.push("// the onion first, and only resolve(request) continues to route matching.");
      lines.push("const _scrml_fetch_pipeline = _scrml_mw_wrap(_scrml_route_dispatch);");
      lines.push("");
      lines.push("export async function fetch(request) {");
      lines.push("  const response = await _scrml_fetch_pipeline(request);");
      if (_scrml_handleNode) {
        lines.push("  // An untouched 'nothing matched' 404 reads as 'not mine' so this module");
        lines.push("  // still composes as `scrml(req) ?? myApi(req)`.");
        lines.push("  if (response && _scrml_mw_no_match_set.has(response)) return null;");
      }
      lines.push("  return response;");
      lines.push("}");
    } else {
      lines.push("export async function fetch(request) {");
      lines.push("  const url = new _scrml_g.URL(request.url, 'http://localhost');");
      lines.push("  for (const r of routes) {");
      lines.push("    if (r.path === url.pathname && r.method === request.method) {");
      lines.push("      return r.handler(request);");
      lines.push("    }");
      lines.push("  }");
      lines.push("  return null;");
      lines.push("}");
    }
    lines.push("");
  }

  // ss1 (g-route-mis-inference-server-called-pure-helper) — emit the module's
  // exported VALUE bindings (constants + pure functions) as native ESM exports,
  // so a sibling SERVER bundle's by-name import (`import { rolePath, ... } from
  // "./models/auth.server.js"`) resolves at runtime. Appended to `lines` HERE
  // (after the route handlers + `routes`/`fetch`, before `finalEmitted` is first
  // joined) so the helper-inline scans below (`_scrml_structural_eq` / wire / log
  // / SQL) also see references the exported helpers introduce. Additive — the
  // route content stays byte-stable; the mangling counter is snapshotted +
  // restored so no OTHER file's `_scrml_*_<N>` suffix shifts.
  // s464 fix round 2 (TDZ) — where the D-5 closure's `before` lines go: ahead of
  // the value exports, which run at module load.
  const _d5InsertAt = lines.length;
  // s464 fix round 3 (N1) — the `export const` values, handed to the D-5 closure.
  const _d5ExportedValues: ExportedModuleValue[] = [];
  // s464 fix round 2 (item 5) — every user declaration this bundle carries under
  // its own name; checked against the COMPLETE bundle at the end.
  const _userModuleDecls: UserModuleDecl[] = [];
  {
    const _veSnapshot = getVarCounter();
    const _veLines = emitModuleValueExportLines(fileAST, filePath, lines.join("\n"), errors, _asyncExportRegistry, _d5ExportedValues);
    setVarCounter(_veSnapshot);
    for (const _l of _veLines) lines.push(_l);
  }

  // §61 <endpoint> private-arm reachability — retain endpoint-only private server
  // helpers. A `<FleetStatus : fleetStatus()>` arm (§61.2) calls a LOCAL pure
  // `fn` the handler runs server-side; without this it tree-shakes out and the
  // handler ReferenceErrors. Emitted AFTER the value-export block so the
  // helper-inline scans below also see any `_scrml_structural_eq` / `not` the
  // helper bodies introduce; the var-counter is snapshotted/restored (additive —
  // no other file's `_scrml_*_<N>` suffix shifts). Server-ONLY: the matching
  // .client.js skip is RouteMap.endpointClientSkipIds (emit-functions, §61.6).
  if (
    _hasEndpointDecls &&
    routeMap.endpointServerHelperIds &&
    routeMap.endpointServerHelperIds.size > 0
  ) {
    const _epSnapshot = getVarCounter();
    const _epHelperLines = emitEndpointServerHelperLines(
      fnNodes,
      filePath,
      routeMap.endpointServerHelperIds,
      lines.join("\n"),
    );
    setVarCounter(_epSnapshot);
    for (const _l of _epHelperLines) lines.push(_l);
  }

  // s464-pure-fn-placement — plain pure `fn`s a server-placed body reaches. A
  // plain `fn` has no client or server classification (§12.4), is never a route
  // (§13.4) and is always synchronous (§48.3.5), so the server bundle carries its
  // body as an ordinary synchronous function — the same emitter and lowering as
  // the §61 endpoint helpers above. Additive (var-counter restored); the
  // `.client.js` skip for server-only ones is RouteMap.pureFnClientSkipIds.
  if (routeMap.pureFnServerHelperIds && routeMap.pureFnServerHelperIds.size > 0) {
    // s464 fix round 1 (F2) — a helper is emitted under its OWN name, so one named
    // like a binding the bundle already declares (`routes` / `fetch`, an import, a
    // peer, a value export) or a page-local enum the compiler injects later would
    // be a second declaration. Never skip it silently: fail closed with E-CG-016,
    // exactly as the peer-callable path does for a server fn.
    const _pfBodySoFar = lines.join("\n");
    // Module scope only (`moduleScopeDeclares`): a route handler's local
    // `const a = …` is not a clash.
    const _pfEnumNames = new Set<string>();
    for (const _decl of ((fileAST as any).typeDecls ?? (fileAST as any).ast?.typeDecls ?? [])) {
      if (_decl && _decl.kind === "type-decl" && _decl.typeKind === "enum" && typeof _decl.name === "string") {
        _pfEnumNames.add(_decl.name);
      }
    }
    const _pfIds = new Set<string>();
    for (const _fn of fnNodes) {
      const _start = (_fn?.span as any)?.start;
      const _id = `${filePath}::${_start}`;
      if (typeof _start !== "number" || !routeMap.pureFnServerHelperIds.has(_id)) continue;
      const _name: string = _fn.name;
      if (_name === "routes" || _name === "fetch" || _pfEnumNames.has(_name) || moduleScopeDeclares(_pfBodySoFar, _name)) {
        errors.push(new CGError(
          "E-CG-016",
          `E-CG-016: \`fn ${_name}\` is called by server code, so the server bundle declares it — but ` +
          `\`${_name}\` is already a top-level server-bundle binding (e.g. the \`routes\` / \`fetch\` ` +
          `WinterCG exports, a page-local enum, an import, or the \`import { SQL } from "bun"\` runtime ` +
          `handle). The bundle cannot declare \`${_name}\` twice. Resolution: rename the \`fn\`.`,
          (_fn.span ?? {}),
          "error",
        ));
        continue;
      }
      _pfIds.add(_id);
      _userModuleDecls.push({ name: _name, node: _fn, text: null });
    }
    const _pfSnapshot = getVarCounter();
    const _pfHelperLines = emitEndpointServerHelperLines(
      fnNodes,
      filePath,
      _pfIds,
      _pfBodySoFar,
      "// --- pure `fn` helpers called by server code (synchronous; never a route — §12.4, §13.4) ---",
    );
    setVarCounter(_pfSnapshot);
    for (const _l of _pfHelperLines) lines.push(_l);
  }

  // D-5 (adopter report, S293) — a module-level `const` / `let` VALUE binding the
  // server bundle closes over. `fn` declarations already cross the boundary (the
  // peer-callable loop above + the §61 endpoint-helper path below); a module const
  // did not, so `return ROLES[i];` reached `.server.js` with no `ROLES` in scope —
  // a runtime ReferenceError with ZERO errors and ZERO warnings. Emitted AFTER the
  // value exports so an already-exported binding wins the already-declared guard,
  // and BEFORE `finalEmitted` is joined so the helper-inline scans see it.
  // s464 fix round 1 (F1): this is ONE pass after EVERY function body the bundle
  // carries has been emitted — route handlers, peer callables, value exports, the
  // §61 endpoint helpers and the pure-`fn` helpers. It used to run before the two
  // helper blocks, so a const read only by a helper body (`fn labelFor(i) {
  // return ROLES[i] }`) was never declared server-side. The
  // client bundle is UNCHANGED — this ADDS a server-side declaration, it does not
  // relocate one, so the §14.8.9 protect-floor surface is untouched.
  // s464 fix round 2 — a transitive CLOSURE (consts of consts, the pure fns a
  // const calls, destructuring), in dependency order; `before` is spliced in ahead
  // of the value exports (TDZ), `after` appended. See planModuleBindingClosure.
  {
    const _mcSnapshot = getVarCounter();
    const _mcSinkStart = _syncStdlibAsyncCalls.length;
    const _mc = planModuleBindingClosure(
      fileAST, filePath, lines.join("\n"), errors, _d5ExportedValues,
      clientSideTokens(fileAST, filePath, routeMap),
      _asyncCalleeMap, _asyncExportRegistry,
    );
    setVarCounter(_mcSnapshot);
    lines.splice(_d5InsertAt, 0, ..._mc.before);
    for (const _l of _mc.after) lines.push(_l);
    for (const _d of _mc.decls) _userModuleDecls.push(_d);
    // S465 r6 — the module values are lowered after the sync-callback drain above; an
    // async call one of them could not await (a nested sync lambda — `const mk = (h) =>
    // (p) => check(p, h)`) fails closed here the same way.
    const _mcSeen = new Set<string>();
    for (const _sac of _syncStdlibAsyncCalls.slice(_mcSinkStart)) {
      const _key = `${_sac.name}@${((_sac.span ?? {}) as { start?: number }).start ?? -1}`;
      if (_mcSeen.has(_key)) continue;
      _mcSeen.add(_key);
      _diagAsyncStdlibSyncCb(_sac.name, _sac.span);
    }
  }


  // A9 Ext 5 (§19.9.6): idempotency-key storage helper inlining. When
  // `_scrml_idempotency_lookup(` / `_scrml_idempotency_store(` callsites
  // survive in the server output (they appear iff a CPS-eligible function
  // was classified non-monotone by Stage 5.5), inline the runtime helpers
  // at the top of the server module. SQL backend default; Bun.SQL via
  // _scrml_sql tag. Mirror of structural-equality inliner below; runs
  // FIRST so it's hoisted above the structural-equality block (no
  // ordering dependency, but cleaner).
  let finalEmitted = lines.join("\n");
  if (finalEmitted.includes("_scrml_idempotency_lookup(") || finalEmitted.includes("_scrml_idempotency_store(")) {
    // S79 audit fix C.1: idempotency TTL is overridable via
    // <program idempotency-ttl="..."> attribute. Default 24h (Stripe
    // convention; pre-S79 hardcoded value, preserved as default).
    // Accepted shapes: bare millis ("3600000"), or duration string with
    // ms/s/m/h/d unit suffix ("1h", "7d", "300s"). Invalid → fall back
    // to default with no diagnostic (current scope: silent fallback;
    // future v2 may add a W-MIDDLEWARE-TTL-INVALID lint).
    const ttlRaw = (middlewareConfig as { idempotencyTTL?: string | null } | null)
      ?.idempotencyTTL ?? null;
    const ttlMs = parseIdempotencyTtl(ttlRaw);
    const ttlComment = ttlRaw && ttlMs !== null
      ? `// TTL ${ttlMs}ms (overridden via <program idempotency-ttl=${JSON.stringify(ttlRaw)}>). Lazy eviction on read.`
      : "// TTL 24h (Stripe convention). Lazy eviction on read.";
    const ttlLine = ttlMs !== null
      ? `const _SCRML_IDEMPOTENCY_TTL_MS = ${ttlMs};`
      : "const _SCRML_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;";
    const helper = [
      "",
      "// --- A9 Ext 5: idempotency-key storage helpers (SPEC §19.9.6) ---",
      "// Backend: SQL shadow table _scrml_idempotency_keys via Bun.SQL (_scrml_sql).",
      ttlComment,
      ttlLine,
      "let _scrml_idempotency_table_ready = false;",
      "async function _scrml_idempotency_ensure_table() {",
      "  if (_scrml_idempotency_table_ready) return;",
      "  await _scrml_sql.unsafe(`CREATE TABLE IF NOT EXISTS _scrml_idempotency_keys (key TEXT PRIMARY KEY, response_body TEXT NOT NULL, response_status INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`);",
      "  _scrml_idempotency_table_ready = true;",
      "}",
      "async function _scrml_idempotency_lookup(key) {",
      "  if (!key) return null;",
      "  await _scrml_idempotency_ensure_table();",
      "  const now = _scrml_g.Date.now();",
      "  const rows = await _scrml_sql`SELECT response_body, response_status, expires_at FROM _scrml_idempotency_keys WHERE key = ${key} LIMIT 1`;",
      "  if (!rows || rows.length === 0) return null;",
      "  const row = rows[0];",
      "  if (row.expires_at <= now) return null;",
      "  return { response_body: row.response_body, response_status: row.response_status };",
      "}",
      "async function _scrml_idempotency_store(key, body, status) {",
      "  if (!key) return;",
      "  await _scrml_idempotency_ensure_table();",
      "  const now = _scrml_g.Date.now();",
      "  const expires = now + _SCRML_IDEMPOTENCY_TTL_MS;",
      "  try {",
      "    await _scrml_sql`INSERT INTO _scrml_idempotency_keys (key, response_body, response_status, created_at, expires_at) VALUES (${key}, ${body}, ${status}, ${now}, ${expires})`;",
      "  } catch (_e) {",
      "    await _scrml_sql`UPDATE _scrml_idempotency_keys SET response_body = ${body}, response_status = ${status}, created_at = ${now}, expires_at = ${expires} WHERE key = ${key}`;",
      "  }",
      "}",
      "",
    ].join("\n");
    const headerEndIdx = finalEmitted.indexOf("\n\n");
    if (headerEndIdx === -1) {
      finalEmitted = helper + finalEmitted;
    } else {
      finalEmitted = finalEmitted.slice(0, headerEndIdx) + helper + finalEmitted.slice(headerEndIdx);
    }
  }

  // GITI-012 / fix-server-eq-helper-import: structural-equality helper inlining.
  // SPEC §45 emits \`_scrml_structural_eq(a, b)\` for any \`==\`/\`!=\` whose operands
  // aren't statically primitive (see emit-expr.ts). The helper lives in the
  // client runtime; .server.js never imports it. If any callsite survived the
  // primitive shortcut, inline the helper at the top of the server module so
  // the reference resolves at runtime.
  if (finalEmitted.includes("_scrml_structural_eq(")) {
    // Inject AFTER the file header + imports block so the helper is hoisted
    // above any function that might call it (the first blank line following
    // the imports). Helper source is the shared SERVER_STRUCTURAL_EQ_HELPER.
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_STRUCTURAL_EQ_HELPER);
  }

  // g-value-native-map-set-server-runtime — §59 value-native map/set runtime
  // inlining. A `[K:V]` / `set[K]` literal lowers to `_scrml_map_from_entries(`
  // and a `.insert`/`.add`/`.getOr`/… method lowers to `_scrml_map_insert(` etc.
  // (see the localMapVarNames threading into the server-fn opts above). Those
  // `_scrml_map_*` helpers live only in the client SCRML_RUNTIME; a standalone
  // `.server.js` never imports it, so without this inline the server body throws
  // `ReferenceError: _scrml_map_from_entries is not defined` at request time
  // (green compile). Mirrors the structural-eq / enum-table server inlines: the
  // helper source is the single client-runtime slice (no drift), and the inject
  // is REACHABILITY-GATED on a `_scrml_map_*` call surviving in the assembled
  // body — a bundle with no map/set use is byte-unchanged. `_scrml_map_` (with a
  // trailing underscore) matches the `_scrml_map_<fn>` call surface but NOT the
  // `__scrml_map` value tag (whose next char is never a lowercase letter here),
  // and the inlined helper is not yet present at this scan, so the probe only
  // sees genuine body references.
  if (/_scrml_map_[a-z]/.test(finalEmitted)) {
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_VALUE_NATIVE_MAP_HELPER);
  }

  // M-7C-D-12 Track 2 (§57 Wire Format) — encoder helper post-emit detection.
  //
  // The two type-gated emit sites above (CSRF + non-CSRF idempotency response
  // paths) call `_scrml_wire_encode(_scrml_result)` whenever the declared
  // return type is `T | not`. The encoder function itself is defined in
  // `compiler/src/codegen/wire-format.ts` as the inlinable `SERVER_WIRE_ENCODER_HELPER`
  // source string.
  //
  // Mirrors the structural-equality helper injection precedent at line ~1320:
  // detect the call signature in the final emitted source, then inject the
  // helper at the post-header boundary so the function definition is hoisted
  // above all routes that reference it. Type-gating at the emit site remains
  // the source of truth; this post-emit detection is purely the injection
  // trigger — if NO emit site fired the call, the helper is NOT injected.
  if (finalEmitted.includes("_scrml_wire_encode(")) {
    const headerEndIdx = finalEmitted.indexOf("\n\n");
    if (headerEndIdx === -1) {
      finalEmitted = SERVER_WIRE_ENCODER_HELPER + finalEmitted;
    } else {
      finalEmitted = finalEmitted.slice(0, headerEndIdx) + SERVER_WIRE_ENCODER_HELPER + finalEmitted.slice(headerEndIdx);
    }
  }

  // §14.8.9 — protected-column egress redaction helper inlining. The tag/redact/
  // reveal calls emitted above (SQL-lowering tag, sink redact, reveal lowering)
  // reference `_scrml_protect_tag` / `_scrml_protect_redact` / `_scrml_protect_reveal`.
  // Inline the single helper block at the post-header boundary so the functions
  // are hoisted above every route that references them. Server-only — the
  // descriptor + the redaction never reach client.js. Gated purely on the
  // emitted call (a non-protect app emits none of these and is byte-unchanged).
  if (finalEmitted.includes("_scrml_protect_")) {
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_PROTECT_HELPER);
  }

  // §39.4 — inject the boolean-column decode-coercion helpers IFF a lowered
  // `?{}` SELECT referenced them. Gated purely on the emitted call (an app with
  // no boolean column emits none of these and is byte-unchanged).
  if (finalEmitted.includes("_scrml_coerce_bool_")) {
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_BOOL_COERCE_HELPER);
  }

  // §19.8.3 (S451 R11) — inject the handled-query helper IFF a `?{}` handled by
  // `!{}` / `match` was lowered (sql-attempt.ts). Gated purely on the emitted
  // call; a module with no handled query is byte-unchanged.
  // §19.8.2 (S474) — and the propagation helper IFF a declared-`!` boundary references it. It
  // needs the `_scrml_sql_error` classifier, which the handled-query helper carries; a module
  // with no handled query gets the classifier alone. Checked BEFORE injecting (the helper's own
  // text names the function).
  const _usesSqlAttempt = finalEmitted.includes(`${SQL_ATTEMPT_FN}(`);
  const _usesSqlBangEnvelope = finalEmitted.includes(`${SQL_BANG_ENVELOPE_FN}(`);
  const _usesSqlPropagate = _usesSqlBangEnvelope || finalEmitted.includes(`${SQL_PROPAGATE_FN}(`);
  if (_usesSqlAttempt) {
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_SQL_ATTEMPT_HELPER);
  }
  if (_usesSqlPropagate) {
    finalEmitted = injectAfterHeader(finalEmitted, (_usesSqlAttempt ? "" : SERVER_SQL_ERROR_HELPER) + serverSqlPropagateHelper(_sqlKeepDriverText, _sqlKeepConstraintName) + (_usesSqlBangEnvelope ? SERVER_SQL_BANG_ENVELOPE_HELPER : ""));
  }

  // §20.1 (S473) — a server-side navigate() lowers to `_scrml_server_navigate(` and every route
  // handler's body carries the catch that answers it (server-navigate.ts). Inject the helpers
  // when the bundle navigates; otherwise strip the catch, so a navigate-free module is
  // byte-unchanged. Checked BEFORE the injection (the helper text names the function itself).
  if (finalEmitted.includes(`${SERVER_NAVIGATE_FN}(`)) {
    finalEmitted = injectAfterHeader(finalEmitted, serverNavigateHelperLines(collectedNavigateOrigins()).join("\n"));
  } else {
    finalEmitted = finalEmitted.split(NAV_SETTLE_CATCH).join("");
  }

  // §13.2 server Promise trap (S462 Q20) — inject the settle assertion IFF a
  // boolean test of a `scrml:` stdlib call was wrapped. Gated purely on the
  // emitted call; a module with no such test is byte-unchanged.
  if (finalEmitted.includes(`${ASSERT_SETTLED_FN}(`)) {
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_ASSERT_SETTLED_HELPER);
  }

  // §14.8.11 — A1/S2 DB-authoritative principal transaction wrapper (CONDITIONAL
  // ENGAGEMENT). Runs ONLY when the app declares ≥1 `db-authoritative` table; a
  // non-db-authoritative app skips this entirely and the server bundle is
  // byte-identical to today (the single-ambient-handle fast path). For a
  // db-authoritative app, every `?{}` query (`_scrml_sql.unsafe(…)` /
  // `_scrml_sql`…``) is rewritten to run on a reserved `.begin(async (tx) => …)`
  // connection that pins the tenant GUC + drops to the bounded `scrml_app` role.
  // MUST run BEFORE the §14.8.10 tenant-helper injection below so the wrapper's
  // `_scrml_active_tenant(_scrml_req)` reference triggers that helper's emission.
  if (appDeclaresDbAuthoritative(fileAST)) {
    // Every declared handle, structurally (S451 HIGH-1: `_scrml_sql_<n>` used to go unwrapped).
    finalEmitted = wrapPrincipalTxn(finalEmitted, new Set(_dbScopesForFile.keys()));
  }

  // §14.8.10 — inject the tenant-row isolation floor helper (tag/redact +
  // `_scrml_active_tenant`) on-use, mirroring the protect helper. `_scrml_tenant_`
  // and `_scrml_active_tenant(` are both covered by the single prefix probe.
  // Server-only; a non-tenant app emits none of these and is byte-unchanged.
  if (finalEmitted.includes("_scrml_tenant_") || finalEmitted.includes("_scrml_active_tenant(")) {
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_TENANT_HELPER);
  }

  // §20.6 — log() server helper inlining. A SERVER-side log() lowers to a
  // `_scrml_log(side, loc, ...args)` call (the client runtime is never
  // imported here). Inline the helper at the post-header boundary so it is
  // hoisted above every route that references it. Mirrors the structural-eq
  // + wire-encoder inlining above; gated purely on the emitted call (a
  // production-stripped or all-client-log build emits no `_scrml_log(` here).
  if (finalEmitted.includes("_scrml_log(")) {
    const headerEndIdx = finalEmitted.indexOf("\n\n");
    if (headerEndIdx === -1) {
      finalEmitted = SERVER_LOG_HELPER + finalEmitted;
    } else {
      finalEmitted = finalEmitted.slice(0, headerEndIdx) + SERVER_LOG_HELPER + finalEmitted.slice(headerEndIdx);
    }
  }

  // §20.7 — print()/println() server helper inlining. A web-`<program>` fn that
  // calls print/println is server-placed (§12.2 Trigger 3 — host stdout is a
  // server-only resource), so its `_scrml_print(` lowering surfaces on the
  // server bundle. Inline the raw-stdout helper at the post-header boundary,
  // mirroring the _scrml_log inlining above. Gated purely on the emitted call.
  if (finalEmitted.includes("_scrml_print(")) {
    const headerEndIdx = finalEmitted.indexOf("\n\n");
    if (headerEndIdx === -1) {
      finalEmitted = SERVER_PRINT_HELPER + finalEmitted;
    } else {
      finalEmitted = finalEmitted.slice(0, headerEndIdx) + SERVER_PRINT_HELPER + finalEmitted.slice(headerEndIdx);
    }
  }

  // §23.2.4a — every `_={ }=` slice in a server function is built in its SEALED
  // scope (only its in:{} crossings + host globals; no module or scrml binding)
  // by `_scrml_foreign_seal` (foreign-seal.ts). Gated purely on the emitted call;
  // inlined at the post-header boundary like the helpers above.
  if (finalEmitted.includes(`${FOREIGN_SEAL_FN}(`)) {
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_FOREIGN_SEAL_HELPER);
  }

  // §53.6.1 (S457 "6a") — a `string(url)` boundary check (a server-function parameter, a
  // boundary-zone decl in a server body) calls `_scrml_url_shape_ok(`, defined in
  // runtime-url-guard.js. Inlined once; skipped when the SSR first-paint URL guard copy (the same
  // source) is already in the bundle.
  // S458 2a-fix F3 — the hoisted §53 judges this bundle calls (a judge may call the url judge).
  finalEmitted = appendJudgeDefinitions(finalEmitted);
  if (needsUrlShapeHelper(finalEmitted)) {
    finalEmitted = injectAfterHeader(finalEmitted, SERVER_URL_SHAPE_HELPER);
  }

  // Phase-2 colorless-async — inject any collection-combinator helper
  // (`_scrml_someAsync` … `_scrml_flatMapAsync`) whose call survived in the server
  // output (a server-mode async-callback method lowering). On-use + per-method:
  // a bundle carries ONLY the combinators it calls (mirrors the structural-eq /
  // log / print inlining above). Hoisted at the post-header boundary above every
  // route/value-export fn that references it.
  {
    const _combBlock = asyncCombinatorHelperBlock(finalEmitted);
    if (_combBlock) finalEmitted = injectAfterHeader(finalEmitted, _combBlock);
  }

  // Bug 3a (S87 follow-on, 2026-05-12) — `_scrml_sql` declaration emission.
  // SPEC §44.2 driver resolution + §40.2 program db= attr.
  //
  // Every server-fn route emitted above (and the idempotency / structural-eq
  // helpers) reference `_scrml_sql` (or scoped `_scrml_sql_<n>`) as the
  // tagged-template handle for Bun.SQL queries. Without a top-of-file
  // declaration these references throw `ReferenceError: _scrml_sql is not
  // defined` at first server-fn invocation — the gap surfaced by Wave 3 D2's
  // first real e2e SQL round-trip (Bug 3 dispatch, S87 commit `279bfc8`).
  //
  // Detection: scan the joined output for `_scrml_sql\b` and
  // `_scrml_sql_\d+\b` token usages. For each unique identifier referenced,
  // look up its connection string + driver via `collectDbScopes(fileAST)`
  // and emit `import { SQL } from "bun";` (once) + per-identifier
  // `const _scrml_sql<suffix> = new SQL(<connStr>);` declarations.
  //
  // The `import { SQL } from "bun"` line is emitted only when at least one
  // declaration is needed (server.js for files without `<db>`/`<program db=>`
  // remains import-free).
  //
  // Bun.SQL driver-prefix discipline: Bun.SQL DEFAULTS to PostgreSQL when
  // given a bare connection string with no recognized prefix. SQLite paths
  // (`./contacts.db`, `:memory:`) MUST be passed with a `sqlite:` prefix or
  // Bun.SQL attempts a postgres connection at module init and throws
  // `PostgresError: Connection closed`. We normalize the SQLite case here:
  // when the resolved driver is `sqlite` AND the connection string does not
  // already start with `sqlite:`, prepend `sqlite:` before passing to
  // `new SQL(...)`. Postgres / MySQL strings have explicit `postgres://` /
  // `mysql://` prefixes (per `db-driver.ts`) and pass through verbatim.
  // A SQLite FILE (e.g. `./contacts.db`) does NOT go through a `sqlite:` literal:
  // it is resolved against the declaring source file's directory — never the
  // runtime CWD — and created only by a program that owns it (§8.1.1; codegen/sqlite-file-target.ts).
  const sqlIdentRe = sqlHandleRegExp();
  const usedIdents = new Set<string>();
  let _m: RegExpExecArray | null;
  while ((_m = sqlIdentRe.exec(finalEmitted)) !== null) {
    usedIdents.add(_m[0]);
  }
  // FAIL CLOSED (S451 review): in a file with two or more databases a lowering that
  // was told no handle gets `UNRESOLVED_SQL_HANDLE`, never the file's first database.
  // It is never declared; reaching it is a compiler defect, reported as one.
  if (usedIdents.delete(UNRESOLVED_SQL_HANDLE)) {
    errors.push(new CGError(
      "E-INTERNAL-DB-HANDLE-UNRESOLVED",
      "E-INTERNAL-DB-HANDLE-UNRESOLVED: this file declares more than one database, and a database " +
      "query in it was lowered without knowing which database it runs on (§8.1.1: each `?{}` runs on " +
      "its nearest `<program db=>` / `<db src=>`). The compiler refuses rather than run it on the " +
      "file's first database. This is a compiler defect; any other error reported for the same query " +
      "(e.g. E-SQL-004) names the cause.",
      { file: filePath, start: 0, end: 0, line: 1, col: 1 },
      "error",
    ));
  }
  if (usedIdents.size > 0) {
    const dbScopes = collectDbScopes(fileAST);
    // §8.1.1 / §44.7 E-SQL-004 gate — fire ONLY for a genuine `?{}` SQL block
    // (`containsSql`, AST-level: `sql` / `sql-ref` node) with no resolvable db,
    // and ONLY for a NON-library file (the §44.7.1 module-with-db-context carve-out
    // is E-SQL-009). A `_scrml_sql` reference can ALSO originate from the §19.9.6
    // idempotency-key shadow table (no `?{}` in source) — that missing-db case has
    // its OWN diagnostic (E-CPS-NONIDEM-NO-STORAGE), so gating on `containsSql`
    // avoids mislabeling it E-SQL-004. Computed once; the error is file-level.
    const eSqlFireEligible = containsSql(fileAST) && !isLibraryShapedFile(fileAST);
    let eSql004Fired = false;
    // §44 (S433) — the FILE-backed sqlite handles that get the WAL + busy-timeout
    // defaults, collected as the declarations are emitted and configured in one
    // block after them.
    const sqliteConfiguredIdents: string[] = [];
    const declLines: string[] = [];
    declLines.push("");
    declLines.push("// --- Bug 3a (§44.2): Bun.SQL handle declarations (compiler-generated) ---");
    declLines.push("import { SQL } from \"bun\";");
    // s445 — where the SQLite-file helper (and its `node:fs` import) is spliced in,
    // once the loop below has seen a file-backed handle that needs it.
    // §19.10.6 (S449 C) — the per-handle transaction mutex + request scope runtime
    // (codegen/sql-tx-guard.ts). BEFORE the declarations: each one calls
    // `_scrml_db_guard` at module init.
    declLines.push("");
    declLines.push(...SQL_TX_GUARD_HELPER_LINES);
    declLines.push("");
    const sqliteFileHelperAt = declLines.length;
    let sqliteFileProjectRoot: string | null = null;
    // Emit declarations in stable order: default `_scrml_sql` first, then
    // scoped `_scrml_sql_<n>` ascending. The declaration order must precede
    // any code that references the handle (the idempotency / structural-eq
    // helpers above + every server-fn route below).
    const sortedIdents = Array.from(usedIdents).sort(compareSqlHandles);
    // §19.10.6 (S449 C, opt-in (b)) — `transactions="concurrent"` on a Postgres / MySQL
    // database runs each transaction on its own reserved pool connection instead of
    // serializing them behind the handle's mutex. SQLite is ONE connection: there is
    // nothing to run a second transaction on, so the opt-in is a compile error there
    // rather than a silently ignored promise of concurrency. Fired once per handle.
    const concurrentTransactionsFor = (ident: string, scope: DbScope): boolean => {
      if (scope.transactions !== CONCURRENT_TRANSACTIONS_VALUE) return false;
      if (scope.driver === "sqlite") {
        errors.push(new CGError(
          "E-SQL-010",
          `E-SQL-010: \`transactions="concurrent"\` is declared for the SQLite database \`${scope.connectionString}\`. ` +
          "It runs each transaction on its own connection from a Postgres / MySQL connection pool; a SQLite " +
          "database is one connection, so its transactions always run one at a time (§19.10.6). " +
          "Remove the attribute, or use a `postgres://` / `mysql://` database.",
          (scope.transactionsSpan as any) ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
          "error",
        ));
        return false;
      }
      return true;
    };
    for (const ident of sortedIdents) {
      const scope = dbScopes.get(ident);
      if (!scope) {
        // No matching scope was found in the file AST — the body references a
        // `_scrml_sql` handle but no `<program db=>` / `<db src=>` declared one.
        // §8.1.1 / §44.7: a `?{}` block with no `db=` in any ancestor `<program>`
        // (and the file is NOT a module-with-db-context, §44.7.1) SHALL be
        // E-SQL-004 — the fail-CLOSED gate. Historically this path shipped a
        // silent `new SQL(":memory:")` stub (ephemeral store → runtime data loss:
        // every query hits an empty in-memory db and returns nothing). We now fire
        // the SHALL-error instead of papering over the missing config.
        //
        // Boundary (conservative — a false positive HARD-ERRORS valid code):
        //   - Gated on `eSqlFireEligible` (a real `?{}` block + non-library file):
        //     a library-shaped file (§21.5 module-with-db-context) resolves to
        //     E-SQL-009 (emit-tool.ts:generateToolLibraryJs) NOT E-SQL-004; and a
        //     `_scrml_sql` reference from the §19.9.6 idempotency shadow table (no
        //     `?{}`) resolves to E-CPS-NONIDEM-NO-STORAGE. In `--mode library`
        //     `generateServerJs` still runs (output discarded) over the SHARED
        //     `errors` array, so the library guard is load-bearing here.
        //   - A configured db whose FILE is merely absent at compile time still
        //     produces a scope (this branch is `!scope`), so the in-memory
        //     compile-time VALIDATION path is unaffected — E-SQL-004 is about
        //     MISSING `db=` CONFIG, not an absent file.
        //   - File-level: fire at most once even if multiple handles are unscoped.
        if (eSqlFireEligible && !eSql004Fired) {
          eSql004Fired = true;
          errors.push(new CGError(
            "E-SQL-004",
            "E-SQL-004: a `?{}` SQL block has no `db=` declaration in any ancestor `<program>`. " +
            "Add a `db=` attribute to the enclosing `<program>` element, e.g. " +
            "`<program db=\"./app.db\">` for SQLite or `<program db=\"postgres://...\">` for Postgres. " +
            "Without it the query has no database connection.",
            { file: filePath, start: 0, end: 0, line: 1, col: 1 },
            "error",
          ));
        }
        // Defensive stub so the emitted file still parses (the E-SQL-004 above is a
        // FATAL error; the build fails before this artifact is trusted). When the
        // fire is NOT eligible (idempotency shadow-table / library) the stub is the
        // unchanged prior behavior — the sibling diagnostic owns that case.
        declLines.push(
          `// WARNING: ${ident} referenced but no matching <program db=> / <db src=> found ` +
          `(E-SQL-004 fired above); defensive :memory: stub follows.`,
        );
        declLines.push(`const ${ident} = ${guardHandleExpr(`new SQL(":memory:")`, "sqlite", false)};`);
        continue;
      }
      // s445-dev-db-side-file — a SQLite FILE opens through the helpers in
      // codegen/sqlite-file-target.ts: the file the compile-time schema read resolved
      // (the declaring file's directory — §8.1.1), recorded relative to the project
      // root and resolved at runtime against SCRML_DATA_DIR ?? that root (§47.14).
      // A file that declares the database's schema OWNS it — its handle opens at load
      // and may create the file; any other handle is REFERENCING — it opens lazily on
      // first use and never creates (ruling S445: per-file ownership). Replaces the
      // ss19 #9 literal, which was re-relativized to the compile unit's output base and
      // opened CWD-relative. Every file-backed handle gets the §44 WAL/busy-timeout
      // defaults — an owning one at load (below), a referencing one when it opens.
      const sqliteFile = scope.driver === "sqlite" && typeof filePath === "string"
        ? sqliteFileHandle(
            scope.connectionString,
            filePath,
            (fileAST as any)._outputBaseDir,
            ownedDbFilesFor(getNodes(fileAST), filePath),
          )
        : null;
      if (sqliteFile !== null) {
        sqliteFileProjectRoot = sqliteFile.projectRoot;
        noteSqliteHandle(fileAST, sqliteFile.record, "server");
        declLines.push(`const ${ident} = ${guardHandleExpr(sqliteFile.expr, "sqlite", concurrentTransactionsFor(ident, scope))};`);
        if (sqliteFile.owns) sqliteConfiguredIdents.push(ident);
        continue;
      }
      // `:memory:` and the network drivers. SQLite needs the `sqlite:` prefix or
      // Bun.SQL defaults to postgres at module init (see comment block above).
      let connStr = scope.connectionString;
      if (
        scope.driver === "sqlite" &&
        !connStr.startsWith("sqlite:") &&
        connStr !== ":memory:"
      ) {
        connStr = "sqlite:" + connStr;
      }
      declLines.push(`const ${ident} = ${guardHandleExpr(`new SQL(${JSON.stringify(connStr)})`, scope.driver, concurrentTransactionsFor(ident, scope))};`);
      // §44 (S433, g-native-sqlite-connection-lacks-wal-and-busy-timeout-config;
      // operator ruling S385 A1 = "(c) BOTH … WAL + 5s busy-timeout as the safe
      // default", grounded in what the adopter's own `db.js` already does) — a
      // FILE-backed sqlite handle gets the durability/concurrency defaults. See
      // `codegen/sqlite-defaults.ts` for why these are awaited STATEMENTS rather than
      // constructor options, and why `busy_timeout` must come first.
      if (sqliteWantsDefaults(scope.driver, connStr)) {
        sqliteConfiguredIdents.push(ident);
      }
    }
    if (sqliteFileProjectRoot !== null) {
      declLines.splice(sqliteFileHelperAt, 0, SQLITE_FILE_HELPER_IMPORT, "", ...sqliteFileHelperLines(sqliteFileProjectRoot), "");
    }
    // §44 (S433) — SQLITE DURABILITY / CONCURRENCY DEFAULTS. The full rationale, the
    // measurements, and the three traps (constructor options are ignored; the `await` is
    // load-bearing; top-level await is forbidden) live in `codegen/sqlite-defaults.ts`,
    // which is SHARED with `emit-tool.ts` — the tool path was missed on the first pass
    // and left the gap's own symptom reachable for a `kind="tool"` program. A
    // referencing sqlite-file handle calls the helper itself when it opens.
    if (sqliteConfiguredIdents.length > 0 || sqliteFileProjectRoot !== null) {
      declLines.push("");
      declLines.push(...SQLITE_CONFIGURE_HELPER_LINES);
      for (const ident of sqliteConfiguredIdents) {
        // `void` marks the floating promise deliberate; the helper already swallows
        // every rejection, so there is no unhandled-rejection path.
        declLines.push(`void _scrml_sqlite_configure(${ident});`);
      }
    }
    declLines.push("");
    const declBlock = declLines.join("\n");
    // Inject after the imports block (first blank line in the file). This
    // hoists the declarations above all helpers + routes so every reference
    // resolves at module-init.
    const headerEndIdx = finalEmitted.indexOf("\n\n");
    if (headerEndIdx === -1) {
      finalEmitted = declBlock + finalEmitted;
    } else {
      finalEmitted = finalEmitted.slice(0, headerEndIdx) + declBlock + finalEmitted.slice(headerEndIdx);
    }
    // §19.10.6 (S449 C) — every route handler (and WebSocket callback) runs in its
    // own request scope: the OWNER of any transaction it opens on a guarded handle.
    // Appended LAST, after every route export it names.
    const _scopeLines = requestScopeLines(collected, /^export const _scrml_ws_handlers = /m.test(finalEmitted));
    if (_scopeLines.length > 0) {
      finalEmitted = finalEmitted.replace(/\n*$/, "\n") + _scopeLines.join("\n") + "\n";
    }
    // §14.8.10 (S452) — the tenant SOURCE filter reads the request from a store
    // opened around every route handler (a server function called in-process has
    // no request parameter). Appended LAST, after every route export it names.
    if (/_scrml_tenant_scope(?:_none)?\(await\b|\$\{_scrml_tenant_write_key\(\)\}/.test(finalEmitted)) {
      const _tenantScopeLines = tenantRequestScopeLines(collected);
      if (_tenantScopeLines.length > 0) {
        finalEmitted = finalEmitted.replace(/\n*$/, "\n") + _tenantScopeLines.join("\n") + "\n";
      }
    }
    // §14.8.10 (S456, ruling "b, startup check lands with it") — every database this
    // module opens is checked when the built server starts: a relation carrying
    // `tenant_id` outside the compilation's tenant set (`_tenantCtx` holds it) would be
    // read unscoped, so `_server.js` refuses to serve while one exists
    // (codegen/tenant-startup-check.ts; commands/build.js `generateServerEntry`).
    const _tenantCheckHandles: TenantCheckHandle[] = [];
    for (const ident of sortedIdents) {
      const scope = dbScopes.get(ident);
      if (scope) _tenantCheckHandles.push({ ident, driver: scope.driver, connection: scope.connectionString });
    }
    const _tenantCheckLines = tenantStartupCheckLines(_tenantCheckHandles, _tenantCtx.tenantScopedTables);
    if (_tenantCheckLines.length > 0) {
      finalEmitted = finalEmitted.replace(/\n*$/, "\n") + _tenantCheckLines.join("\n") + "\n";
    }
  } else {
    // No `?{}` handle → no transaction runtime → no stream backstop to call.
    finalEmitted = finalEmitted.split(SSE_STREAM_END_LINE + "\n").join("");
  }

  // §14.8.9 — the protected-column PROVENANCE FLOW (S441, `protect-flow.ts`)
  // runs ONCE per compile, over EVERY emitted server module with the imports
  // between them resolved (api.js, after codegen) — a per-file run cannot see a
  // helper in another file. Here this file only REGISTERS its per-query strip
  // records and its span lookup. That pass raises `E-PROTECT-006` (a protected
  // value reaching a client egress outside its row) and `I-PROTECT-STRIP-001`
  // (only for a query whose row a redact sink actually stripped).
  if (_protectActive) {
    registerProtectModule(
      filePath,
      drainProtectInfosFromRewriter(),
      (name) => (fnNodes.find((f: any) => f?.name === name)?.span as any) ?? null,
    );
  }
  // §14.8.9 — release the protect context (mirrors the variant-fields release).
  setProtectContextForRewriter(null);

  // §39.4 — release the boolean-column context (mirrors the protect release).
  setBoolColumnsForRewriter(null);

  // §14.8.10 — drain the tenant-scoped strip records (the rewriter-lowered reads +
  // the hand-emitted Tier-1/SSR seeds) and the `.acrossTenants()` opt-outs, and
  // surface one deduped `I-TENANT-STRIP` (Info) per tenant-scoped read + one
  // `I-TENANT-ACROSS` (Info) per opt-out — the redaction / cross-tenant read is
  // never silent (the audit surface). Routed into `errors` with severity "info".
  if (_tenantActive) {
    // E-TENANT-AGG / E-TENANT-WRITE — decided at the lowering choke for every SQL
    // spelling; located at the query's first occurrence in the source when found.
    const _violSrc: string = (fileAST as { _sourceText?: string })._sourceText ?? "";
    for (const _v of drainTenantViolationsFromRewriter()) {
      const _at = _violSrc ? _violSrc.indexOf(_v.sql) : -1;
      errors.push(new CGError(
        _v.code,
        _v.message,
        (_at >= 0 ? { file: filePath, start: _at, end: _at + _v.sql.length } : { file: filePath, start: 0, end: 0 }) as any,
        "error",
      ));
    }
    const _seenStripDrain = new Set<string>();
    const _allStrips = [...drainTenantStripsFromRewriter().map((s) => s.sql), ..._tenantStripsFromHandEmit];
    for (const _sql of _allStrips) {
      if (_seenStripDrain.has(_sql)) continue;
      _seenStripDrain.add(_sql);
      errors.push(new CGError(
        "I-TENANT-STRIP",
        `I-TENANT-STRIP: the rows of \`${_sql}\` are filtered to the request's ambient \`@currentUser.tenantId\` ` +
        `as soon as the query returns, before any server code sees them — every row of another tenant is dropped, ` +
        `so values derived from the rows (fields, counts, joins) are this tenant's alone; an unpinned request, or code ` +
        `running outside a request, sees zero rows (§14.8.10). For a deliberate cross-tenant read use \`.acrossTenants()\`.`,
        { file: filePath, start: 0, end: 0 } as any,
        "info",
      ));
    }
    const _seenAcrossDrain = new Set<string>();
    const _allAcross = drainTenantAcrossesFromRewriter().map((a) => a.sql);
    for (const _sql of _allAcross) {
      if (_seenAcrossDrain.has(_sql)) continue;
      _seenAcrossDrain.add(_sql);
      errors.push(new CGError(
        "I-TENANT-ACROSS",
        `I-TENANT-ACROSS: \`${_sql}\` is marked \`.acrossTenants()\` — the §14.8.10 tenant floor is SUPPRESSED for ` +
        `this query (a deliberate cross-tenant read/write). This is the cross-tenant audit surface — grep \`I-TENANT-ACROSS\` ` +
        `to review every unscoped access against a tenant-scoped table.`,
        { file: filePath, start: 0, end: 0 } as any,
        "info",
      ));
    }
  }
  // §14.8.10 — release the tenant context.
  setTenantContextForRewriter(null);

  // S95 Bug 2 — release the per-file variant-fields registry from the rewriter.
  // generateClientJs (which runs after generateServerJs per codegen/index.ts)
  // will re-populate for its own pass; clearing here keeps state from leaking
  // when only the server emit runs (e.g. dry-run / partial pipelines).
  // (S469 r3 — the variant registries are restored by generateServerJs on exit, not cleared here.)

  // g-pure-module-server-emit (S207): server-import tree-shaking — prune pass.
  // Now that the full server body is assembled, decide which deferred local-
  // `.scrml` imports survive: keep a specifier only if its local name is
  // referenced in the body, and drop an import line entirely when every
  // specifier is unused (the dangling-`.server.js` bug — a pure-helper module
  // imported for client-side use only). Replace the sentinel with the surviving
  // import lines (or remove it cleanly when none survive).
  if (_localImportSentinelIdx !== -1) {
    // The body to scan is finalEmitted MINUS the sentinel line itself (the
    // sentinel is a bare comment, so it cannot contain a real identifier use,
    // but exclude it for clarity). Imports themselves were deferred, so the
    // assembled finalEmitted contains no local-`.scrml` import line yet — any
    // occurrence of a local name is a genuine reference.
    // g-serve-tool-treeshakes-main-only-import (S256): in a `kind="tool" serve=`
    // program the composing `main`/setup + helper bodies are emitted SEPARATELY
    // (emit-tool.ts, appended AFTER this module), so they are NOT in `finalEmitted`.
    // An import referenced ONLY from `main`/a setup helper therefore looked dead to
    // this route-body-only scan and was tree-shaken → boot-time ReferenceError.
    // emit-tool stashes the SOURCE of every non-import top-level statement on the
    // fileAST as an extra reachability root; union it into the scan so a main-only
    // (or helper-only) import survives. Undefined for the web-app path → byte-
    // identical there. The stash excludes import lines, so an import can't keep
    // itself alive; a genuinely-unreferenced import still drops.
    const _serveReachExtra = String((fileAST as { _serveImportReachabilityExtra?: string })?._serveImportReachabilityExtra ?? "");
    const scanBody = finalEmitted.split(LOCAL_SERVER_IMPORT_SENTINEL).join("")
      + (_serveReachExtra ? "\n" + _serveReachExtra : "");
    const survivingLines: string[] = [];
    for (const imp of deferredLocalImports) {
      const keptSpecs = imp.specs.filter((s) => localServerImportNameUsed(scanBody, s.local));
      if (keptSpecs.length === 0) continue; // whole import unused → drop (the fix).
      const names = keptSpecs
        .map((s) => (s.imported === s.local ? s.imported : `${s.imported} as ${s.local}`))
        .join(", ");
      survivingLines.push(`import { ${names} } from ${JSON.stringify(imp.jsSource)};`);
    }
    const replacement = survivingLines.join("\n");
    // Replace the sentinel line in place. If nothing survives, the sentinel
    // line collapses to empty; the surrounding blank line from `lines.push("")`
    // keeps the header spacing intact.
    finalEmitted = finalEmitted
      .split(LOCAL_SERVER_IMPORT_SENTINEL + "\n")
      .join(replacement === "" ? "" : replacement + "\n")
      // Fallback if the sentinel was the final line (no trailing newline).
      .split(LOCAL_SERVER_IMPORT_SENTINEL)
      .join(replacement);
  }

  // Bug-51 (§14.4): page-local enum-variant objects in the SERVER bundle.
  // A page-local `type X:enum` referenced inside a `server function` body
  // (e.g. `return ok ? Load.Ok : Load.Bad`) lowers to a member-access on a
  // frozen `const X = Object.freeze({...})`. `rewriteEnumVariantAccess`
  // (rewrite.ts) deliberately leaves `X.Member` AS-IS (only bare `.Member` /
  // `X::Member` are string-inlined), so the runtime needs the `const X` to
  // exist. `emitEnumVariantObjects` only emitted these into the CLIENT bundle;
  // server-fn bodies referenced `X.Member` as a free identifier → runtime
  // `ReferenceError: X is not defined`. Reuse the SAME emitter as the client
  // (byte-identical `Object.freeze` shape, so server↔client serialization of a
  // payload variant agrees), gated on reachability: emit only an enum whose
  // name is actually referenced in the assembled server body. This mirrors the
  // DB-scope-const reachability scan above (`usedIdents`) and keeps the server
  // bundle minimal (an enum string-inlined as `.Member` / used only in client
  // markup never appears here).
  //
  // ORDERING (Bug-51 follow-up): this block runs AFTER the server-import
  // tree-shaking prune pass above. The prune scans `finalEmitted` to decide
  // which deferred local-`.scrml` server imports survive; if an injected
  // `const <Enum> = Object.freeze` landed BEFORE the prune, an enum whose name
  // happened to match a client-only server-import local would spuriously count
  // as a "reference" and keep an otherwise-dead import (a dangling
  // `.server.js`). Injecting the enum consts after the prune keeps the prune's
  // reference scan honest. The reachability gate below scans the assembled
  // route-handler body (present before the prune either way), so it is
  // unaffected by the reordering; the consts still hoist above the route
  // handlers (header `\n\n` injection point).
  // ss22 item 5 (g-enum-toenum-not-lowered-server-side) — TWO-PART fix.
  //
  // PART 1 (lower): the structured-AST emit path (`emitExpr`) emits a
  // `<Enum>.toEnum(raw)` call VERBATIM — only the STRING-rewrite passes
  // (`rewriteEnumToEnum`, Pass 9 client / Pass 6 server) lower it, and a
  // `return <Enum>.toEnum(raw)` / `.map(row => ({ ... <Enum>.toEnum(x) ... }))`
  // body reaches codegen as a structured call-expr (or an arrow nested inside
  // one), bypassing the string pass. Left un-lowered, the server bundle throws
  // `TypeError: <Enum>.toEnum is not a function` at runtime (a frozen enum
  // object has no `toEnum` method) — compile exit-0, SILENT. We post-process the
  // ASSEMBLED server body, lowering `<Enum>.toEnum(...)` / `toEnum(<Enum>, ...)`
  // to `(<Enum>_toEnum[...] ?? null)` ONLY for statically-known enum names (so an
  // unrelated `obj.toEnum(...)` method is never touched). Mirrors the
  // `rewriteEnumToEnum` (rewrite.ts) regexes, name-scoped per enum so a non-enum
  // `SomeClass.toEnum(...)` is left intact.
  //
  // PART 2 (tables): the `<Enum>_toEnum` / `<Enum>_variants` lookup tables are
  // emitted into the CLIENT bundle only (§14.4.1). After Part 1 lowering, the
  // server body references `<Enum>_toEnum[...]` (and `<Enum>_variants` for any
  // `.variants` that lowered via the string path), so we emit those tables into
  // the SERVER bundle too — REACHABILITY-GATED: only the table kinds an enum
  // actually references in the assembled body are injected (mirrors the Bug-51
  // variant-object gate below). This MUST run BEFORE the Bug-51 enum-variant-
  // object block: Part 1 rewrites `<Enum>.toEnum(raw)` → `<Enum>_toEnum[raw]`,
  // dropping the bare `<Enum>` reference — so an enum used server-side ONLY via
  // `.toEnum` correctly gets its `_toEnum` table here, not a redundant frozen
  // `const <Enum> = Object.freeze(...)` object below.
  {
    const _enumNames: string[] = [];
    for (const decl of (fileAST.typeDecls ?? fileAST.ast?.typeDecls ?? [])) {
      if (decl && decl.kind === "type-decl" && decl.typeKind === "enum" && decl.name) {
        _enumNames.push(decl.name);
      }
    }
    if (_enumNames.length > 0) {
      // PART 1 — name-scoped toEnum lowering over the assembled body. Run the
      // shared rewrite only on segments mentioning a known enum's `.toEnum` /
      // `toEnum(<Enum>` so the regex never reaches an unrelated `.toEnum`.
      const _enumNameSet = new Set(_enumNames);
      // The `rewriteEnumToEnum` (rewrite.ts) regexes match ANY PascalCase
      // `X.toEnum(...)`; here we re-check each match's type name against the
      // known-enum set so a non-enum `SomeClass.toEnum(...)` is left intact.
      const _toEnumMethodRe = /\b([A-Z][A-Za-z0-9_]*)\s*\.\s*toEnum\s*\(\s*([^)]+)\s*\)/g;
      const _toEnumFnRe = /\btoEnum\s*\(\s*([A-Z][A-Za-z0-9_]*)\s*,\s*([^)]+)\s*\)/g;
      finalEmitted = finalEmitted.replace(_toEnumMethodRe, (m, typeName: string, arg: string) =>
        _enumNameSet.has(typeName) ? `(${typeName}_toEnum[${arg.trim()}] ?? null)` : m,
      );
      finalEmitted = finalEmitted.replace(_toEnumFnRe, (m, typeName: string, arg: string) =>
        _enumNameSet.has(typeName) ? `(${typeName}_toEnum[${arg.trim()}] ?? null)` : m,
      );

      // PART 2 — reachability gate: which `<Enum>_toEnum` / `<Enum>_variants`
      // identifiers now appear as standalone tokens in the assembled body.
      const _tableKindByEnum = new Map<string, Set<"toEnum" | "variants">>();
      for (const name of _enumNames) {
        const kinds = new Set<"toEnum" | "variants">();
        if (localServerImportNameUsed(finalEmitted, `${name}_toEnum`)) kinds.add("toEnum");
        if (localServerImportNameUsed(finalEmitted, `${name}_variants`)) kinds.add("variants");
        if (kinds.size > 0) _tableKindByEnum.set(name, kinds);
      }
      if (_tableKindByEnum.size > 0) {
        const _enumTableLines = emitEnumLookupTables(fileAST, { tableKindByEnum: _tableKindByEnum })
          // Collision guard: skip a table whose identifier is already bound at
          // the top level of the assembled bundle (mirrors the Bug-51 E-CG-016
          // guard; a `_toEnum` / `_variants` name collision is exceedingly rare,
          // so fail-safe by skipping the redundant inject rather than erroring).
          .filter((line) => {
            const nameMatch = /^const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+=/.exec(line);
            if (!nameMatch) return false;
            return !topLevelBindingExists(finalEmitted, nameMatch[1]);
          });
        if (_enumTableLines.length > 0) {
          const _tableBlock =
            "\n// --- enum toEnum() lookup tables (compiler-generated, §14.4) ---\n" +
            _enumTableLines.join("\n") +
            "\n";
          const _hdrIdx = finalEmitted.indexOf("\n\n");
          if (_hdrIdx === -1) {
            finalEmitted = _tableBlock + finalEmitted;
          } else {
            finalEmitted = finalEmitted.slice(0, _hdrIdx) + _tableBlock + finalEmitted.slice(_hdrIdx);
          }
        }
      }
    }
  }

  const enumDefLines = emitEnumVariantObjects(fileAST);
  if (enumDefLines.length > 0) {
    // name → declaration span, for a precise E-CG-016 collision diagnostic.
    const enumDeclSpans = new Map<string, any>();
    for (const decl of (fileAST.typeDecls ?? fileAST.ast?.typeDecls ?? [])) {
      if (decl && decl.kind === "type-decl" && decl.typeKind === "enum" && decl.name) {
        enumDeclSpans.set(decl.name, decl.span ?? {});
      }
    }
    const referencedEnumLines: string[] = [];
    for (const line of enumDefLines) {
      // Each line is `const <Name> = Object.freeze({ ... });` — extract the
      // declared enum name and keep the def only if `<Name>` appears as a
      // standalone identifier somewhere in the assembled body (a `<Name>.Member`
      // member-access in a server-fn body, the only form needing the runtime
      // const). `localServerImportNameUsed` is the same word-boundary check
      // used for server-import tree-shaking.
      const nameMatch = /^const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+=/.exec(line);
      if (!nameMatch) continue;
      const enumName = nameMatch[1];
      if (!localServerImportNameUsed(finalEmitted, enumName)) continue;
      // Collision guard (E-CG-016): the enum is referenced server-side, but its
      // name is ALREADY bound at the top level of the assembled bundle — most
      // commonly the compiler-injected `import { SQL } from "bun"` runtime
      // handle clashing with an author `type SQL:enum`. Injecting a second
      // `const <Enum>` here would yield two declarations of the same identifier
      // and fail the emit-validation gate with a cryptic
      // `Identifier '<X>' has already been declared` SyntaxError on otherwise-
      // valid scrml. Skipping silently would instead trade that for a runtime
      // `ReferenceError` on the enum's `.Member` refs (strictly worse), so we
      // fail closed with a clear, adopter-actionable diagnostic naming the
      // conflict and the fix (rename the enum).
      if (topLevelBindingExists(finalEmitted, enumName)) {
        errors.push(new CGError(
          "E-CG-016",
          `E-CG-016: page-local enum \`${enumName}\` collides with a compiler-injected ` +
          `top-level server-bundle binding of the same name (e.g. the \`import { SQL } ` +
          `from "bun"\` runtime handle, or a server-only import). The generated server ` +
          `bundle cannot declare \`${enumName}\` twice. Resolution: rename the enum to a ` +
          `name that does not clash with a compiler-reserved server binding ` +
          `(e.g. \`SQL\` is reserved when the page uses a \`<db>\` / \`?{}\` query).`,
          enumDeclSpans.get(enumName) ?? {},
          "error",
        ));
        continue;
      }
      referencedEnumLines.push(line);
    }
    if (referencedEnumLines.length > 0) {
      const enumBlock =
        "\n// --- enum variant objects (compiler-generated, §14.4) ---\n" +
        referencedEnumLines.join("\n") +
        "\n";
      // Inject after the header's first blank-line boundary so the frozen enum
      // consts are hoisted above every route handler that references them.
      const headerEndIdx = finalEmitted.indexOf("\n\n");
      if (headerEndIdx === -1) {
        finalEmitted = enumBlock + finalEmitted;
      } else {
        finalEmitted = finalEmitted.slice(0, headerEndIdx) + enumBlock + finalEmitted.slice(headerEndIdx);
      }
    }
  }

  // §20.5 (i29e, S239 FIX 6) — post-emission session-context scan (default-deny).
  // `session.*` lowers to `_scrml_req._scrml_sess.*` unconditionally in server
  // mode; that ref is only DEFINED inside a cookie-wrapped web-app route handler
  // (the `_allowedSessionRanges` recorded above). Any occurrence OUTSIDE those
  // ranges — an SSE `server function*`, an `<endpoint>` arm, a `<machine>` method,
  // a serverLoad cell, an in-process peer callable, or an unwrapped headless route
  // — has no session context and would 500/ReferenceError at runtime, so it is a
  // build-blocking E-SESSION-CONTEXT. Scans the `lines` array (pre-assembly, so the
  // indices match the recorded ranges; the later prepends carry no session refs).
  //
  // S239-2 FIX C (soundness) — gated on `_anySessionBuiltin`: an app that never
  // uses the `session` builtin cannot have a real session-context violation, so a
  // session-free fn that merely RETURNS the literal string
  // `"_scrml_req._scrml_sess.userId"` no longer false-fires. A residual (LOW,
  // fail-safe) false-positive remains only if an app that DOES use `session`
  // elsewhere also embeds that exact internal-identifier literal in a string/comment
  // — a near-impossible contrivance; it would over-block (never ship a hole). A
  // fully-sound fix (recording lowering sites, not string-scanning) is a follow-up.
  if (_anySessionBuiltin) {
    const _inAllowed = (idx: number) =>
      _allowedSessionRanges.some((r) => idx >= r.start && idx < r.end);
    let _sessionCtxFired = false;
    for (let _i = 0; _i < lines.length && !_sessionCtxFired; _i++) {
      // Match the ACCESS form `_scrml_req._scrml_sess.<member>` (a session USE);
      // the `_scrml_session_cookie_wrap` helper's own ASSIGNMENT
      // (`_scrml_req._scrml_sess = …`, no trailing dot) is not a use and is skipped.
      // gh357 — this scan is DELIBERATELY left matching only the AST-lowered form.
      // Widening it to the text-level bare `session.`/`session[` form (to build-block
      // the dpa-021 §6.1 non-route residual — an SSE `server function*` / `<endpoint>`
      // arm carrying a bare `session` in a `?{}` interpolation) was tried and REVERTED.
      // The reason is DETERMINISTIC, not a flake: string-scanning the emitted `lines`
      // for a bare `session.`/`session[` also matches the compiler's OWN output — an
      // emitted COMMENT (`// --- session.destroy() handler ---`) and a generated auth
      // guard (`if (!session.isAuth)`) — both emitted for a legit cookie-wrapped app.
      // That build-blocked a clean §20.5 app (regression: CONF-SESSION-STORE-PROGRAM-
      // UNIFY, green on main, PA-reproduced single-threaded). A sound fix must key on
      // recorded lowering SITES, not a text scan of assembled output — deferred to
      // gap g-session-context-scan-bare-form-sound. The residual it would have caught
      // (bare `session` in a `?{}` OUTSIDE a web-app handler) is a PRE-EXISTING silent
      // runtime free-var, unchanged from main — NOT a gh357 regression. The RULED
      // route-handler fix (detection + Proxy prologue binding + cookie-wrap on the bare
      // form) stands without it. See docs/changes/gh357-session-sql-interpolation/progress.md.
      if (!lines[_i].includes("_scrml_req._scrml_sess.")) continue;
      if (_inAllowed(_i)) continue;
      _sessionCtxFired = true; // file-level: one error is enough to block the build
      errors.push(new CGError(
        "E-SESSION-CONTEXT",
        "E-SESSION-CONTEXT: the `session` builtin (`session.set` / `session.get` / " +
        "`session.destroy` / a `session.<field>` read) is available ONLY inside a web-app " +
        "server route handler — the request/response context the compiler wraps with the " +
        "session cookie. It is NOT available in an SSE `server function*`, an `<endpoint>` " +
        "arm, an `<engine>` method, a serverLoad cell, an in-process server-fn helper called " +
        "by another server function, or a headless `kind=\"tool\"` program (bearer auth). " +
        "Move the `session.*` call into the server function that is the request entry point, " +
        "or return the value to that handler and call `session.set` there.",
        { file: filePath, start: 0, end: 0, line: 1, col: 1 },
        "error",
      ));
    }
  }

  // §6.6.9 / §20.5 (S449) — drain the server-session-guard backstop (a server
  // `@session` lowering that was refused instead of reading the request body).
  setServerSessionContextSpan(null);
  for (const _e of drainServerAmbientSessionRefusalErrors(filePath, resolveSpanLineCol)) errors.push(_e);

  // S457 2a — the bundle spells host globals `_scrml_g.<name>` (a server function
  // called by another is a module-scope `async function <name>`, so a bare
  // `Response` could be the author's); declare the alias first, above every helper
  // that reads it at load (codegen/host-global-alias.ts).
  if (_userModuleDecls.length > 0) {
    finalEmitted = checkUserModuleDeclCollisions(finalEmitted, _userModuleDecls, errors);
  }
  return withHostGlobalAlias(finalEmitted) as string;
}

// ---------------------------------------------------------------------------
// Unit 1 (server-program-shape Fork 2A) — the HEADLESS-shape entry.
//
// A thin front door onto the program-shape-agnostic emitter (`generateServerJs`
// with `programShape="headless"`). It emits the SAME §61 `<endpoint>` + §37 SSE
// route handlers + the WinterCG `fetch` aggregate a web-app program emits, but
// STRUCTURALLY omits the web-app-only scaffold: no session/CSRF middleware, no
// per-route CSRF gate, no §52 server-authority/serverLoad/mount-hydrate routes,
// no SSR HTML composition. (html + the client bundle are separate emitters at
// the orchestration layer and are simply not invoked for a headless program.)
//
// This proves the route/fetch emit is SEPARABLE from the UI pipeline. The real
// consumer is Unit 2 (the `kind="tool" serve=` serve-harness), which mounts the
// returned `routes`/`fetch` onto a `Bun.serve` listener. Unit 1 exercises it via
// a unit test only — it adds NO authored surface and NO serve-harness.
//
// SIGNATURE — mirrors `generateServerJs`'s positional parameter order EXACTLY for
// params 1-7 + protectAnalysis + exportRegistry (the `mode` slot is forced
// "browser" and `programShape` is forced "headless"), so a caller reusing
// `generateServerJs`'s argument order maps every object to the right slot. NOTE on
// `authMiddleware`: it is accepted for signature-compatibility but a headless
// program has NO cookie-session auth — the shape gates UNIFORMLY suppress every
// cookie-session definition AND reference in "headless" shape, so passing an auth
// entry here yields NO auth guard (bearer is a later unit; see the deferred gap in
// progress.md — Unit 2's `serve=` surface should warn/error on cookie `auth=`).
// ---------------------------------------------------------------------------
export function generateHeadlessServerJs(
  fileAST: any,
  routeMap: any,
  errors: CGError[] = [],
  authMiddleware: any | null = null,
  middlewareConfig: any | null = null,
  batchPlan?: any,
  batchPlannerErrors?: Array<{ code: string; message: string; span?: any }>,
  protectAnalysis?: unknown,
  exportRegistry?: ServerExportRegistry | null,
): string {
  return generateServerJs(
    fileAST,
    routeMap,
    errors,
    authMiddleware,       // pos 4 — mirrors generateServerJs; cookie-session effects are
                          //          uniformly _webAppShape-gated off in headless shape.
    middlewareConfig,     // pos 5
    batchPlan,            // pos 6
    batchPlannerErrors,   // pos 7
    "browser",            // pos 8 — effectiveMode (browser-target framing; not the §21.5 library carve-out).
    protectAnalysis ?? null, // pos 9
    exportRegistry ?? null,  // pos 10
    "headless",           // pos 11 — programShape (the Fork 2A axis).
  );
}
