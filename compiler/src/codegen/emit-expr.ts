/**
 * @module codegen/emit-expr
 *
 * Phase 3 — ExprNode → JavaScript emitter.
 *
 * Replaces the multi-pass string rewriting pipeline (rewrite.ts) with a single
 * recursive tree-walk that emits JS directly from the structured ExprNode AST.
 *
 * Every ExprNode kind maps to one emit case. The emitter is context-aware:
 * client mode emits _scrml_reactive_get(), server mode emits _scrml_body[""].
 *
 * Escape-hatch nodes fall back to rewriteExpr() so the string pipeline stays
 * alive until all escape hatches are eliminated (Phase 3.5).
 */

import type {
  ExprNode,
  IdentExpr,
  LitExpr,
  ArrayExpr,
  ObjectExpr,
  ObjectProp,
  SpreadExpr,
  UnaryExpr,
  BinaryExpr,
  AssignExpr,
  TernaryExpr,
  MemberExpr,
  IndexExpr,
  CallExpr,
  NewExpr,
  LambdaExpr,
  LambdaParam,
  CastExpr,
  MatchExpr,
  SqlRefExpr,
  InputStateRefExpr,
  EscapeHatchExpr,
  MapLitExpr,
  MarkupValueExpr,
} from "../types/ast.ts";
import { parseExpressionAt as acornParseExpressionAt } from "acorn";
import { rewriteExpr, rewriteServerExpr, rewriteExprArrowBody, rewriteServerExprArrowBody, rewriteExprWithDerived, setRewriteCurrentUserAmbientActive, asVariantPlaceText } from "./rewrite.js";
import { emitParseVariantCall, isParseVariantCall } from "./emit-parse-variant.ts";
import { isRefineCall } from "../refinement-obligations.ts";
import { emitRefineExpr, emitRefineUpdate, emitRefineMerge } from "./emit-predicates.ts";
import { emitMatchExpr as emitStructuredMatchExpr, splitMultiArmString, parseMatchArm, hostEngineFacts } from "./emit-control-flow.ts";
import { SYNTH_PROPERTY_NAMES } from "../symbol-table.ts";
import { ARRAY_MUTATING_METHODS } from "../derived-mutation-ops.ts";
import { CGError } from "./errors.ts";
import { refuseServerTextCall, REFUSED_SERVER_TEXT } from "./server-text-guard.ts";
import { splitTemplateLiteral, lexicalCallInText } from "../brace-pair.ts";
import { lowerEqualityOps } from "./string-equality-lowering.ts";
import { recordRefusedLowering } from "./refused-lowering-errors.ts";
import { OBJECT_SHORTHAND_CELL, isCellShorthandName, objectShorthandCellMessage } from "../object-shorthand-cell.ts";
import { PH_EB_CHECK } from "../placeholder-nonce.ts";

// ---------------------------------------------------------------------------
// S468 (§19.6.6) — the `<errorBoundary>` catch sites.
//
// The type system wraps every render-time `!` call a boundary handles in the
// boundary-check placeholder. It lowers to `_scrml_error_boundary_check(call)`,
// which RAISES a returned error — so it may only be emitted where a boundary's
// catch encloses the emitted code: an interpolation's render function
// (emit-event-wiring.ts) and the run that wraps a boundary block's statements
// (emit-reactive-wiring.ts). Each enters `withBoundaryCatchSite` while it
// emits. Anywhere else (an `<each>` row, a match arm, an attribute value …) no
// catch would see the raise, so the call is refused with E-ERROR-002 rather
// than shipped uncaught.
// ---------------------------------------------------------------------------
let _boundaryCatchSiteDepth = 0;

/** Emit inside an `<errorBoundary>` catch site (see above). */
export function withBoundaryCatchSite<T>(fn: () => T): T {
  _boundaryCatchSiteDepth++;
  try {
    return fn();
  } finally {
    _boundaryCatchSiteDepth--;
  }
}

/**
 * The completeness half of the rule above. The type system lists the calls it wrapped on the
 * file AST (`_boundaryCheckCalls`); every one must have reached `emitCall` (lowered or refused).
 * One that never did was rendered by an emitter that lowers from source TEXT (an `<each>` row
 * body, …), which never sees the wrap — so its error would ship unchecked. Refuse it.
 */
export function refuseUnloweredBoundaryChecks(fileAST: unknown): void {
  const calls = (fileAST as { _boundaryCheckCalls?: unknown } | null)?._boundaryCheckCalls;
  if (!Array.isArray(calls)) return;
  for (const c of calls as Array<Record<string, unknown>>) {
    if (!c || c._boundaryCheckLowered === true) continue;
    const arg = Array.isArray(c.args) ? (c.args[0] as { callee?: { kind?: string; name?: unknown } } | undefined) : undefined;
    const name = arg?.callee?.kind === "ident" && typeof arg.callee.name === "string" ? arg.callee.name : "the function";
    recordRefusedLowering(new CGError(
      "E-ERROR-002",
      `E-ERROR-002: Result of failable function '${name}' is not handled. The call is made while rendering ` +
      `inside an '<errorBoundary>', but impl#1 renders this position (an '<each>' row, a component or match ` +
      `arm body, …) from its source text, outside the boundary's catch, so the boundary cannot catch its ` +
      `error. Handle it in place with '${name}(…) !{ | .Variant :> … }' or 'match'.`,
      (c.span as object | undefined) ?? {},
    ), c);
  }
}

/** The calls `fn` lowered to the boundary check while inside a catch site (see withBoundaryCatchSite). */
let _boundaryChecksEmitted = 0;
export function boundaryChecksEmittedCount(): number {
  return _boundaryChecksEmitted;
}
import { emitDestructurePatternText } from "./emit-destructure-pattern.ts";
import { isServerAmbientSession, refuseServerAmbientSession } from "./server-session-guard.ts";
import { clearLiftScope } from "./declared-name-marks.ts";
import { srcmapMark } from "./srcmap-provenance.ts";
import { iterDestructuredNames } from "../type-system.ts";
import { lowerPresenceCheck, lowerAbsenceCheck, lowerVariantCheck, lowerVariantTagRead, IS_OP_IIFE_LOCAL } from "./is-predicate-lowering.ts";
import { parseExprToNode, splitTopLevelCommas, guardCallArmsRaw, droppedStatementTextOf, hasLostTrailingContent, rawArmHasStrayComma } from "../expression-parser.ts";
import { armHasDivisionSlash, rawArmHasLeadingPipeArm, armPiecesCover } from "../arm-list-split.ts";
import { sqlQueryExprShape, type SqlQueryExprShape } from "./sql-attempt.ts";
import { emitSqlQueryShape, emitNestedGuardExpr, emitServerFnValueFromText, emitServerFnValue } from "./emit-logic.js";
import { resolveLogLoc, resolveSpanLineCol } from "./log-loc.ts";
// Issue #26 (P0 auth-bypass) — stdlib async classifier for the SERVER-mode
// expression-level auto-await in emitCall. module-resolver.js imports only node
// builtins (no codegen), so this is cycle-free.
import { isPromiseReturningImportedCallee, isPromiseReturningStdlibImportedCallee, isStdlibImportedCallee } from "../module-resolver.js";
import { hostPromiseMemberOf, HOST_FETCH_MEMBER } from "./host-promise-names.ts";
// markup-value-in-expression-2026-06-17 (a)+(b) — DOM-node lowering for
// markup-as-value in expression position (shared with form (c) `return <markup>`).
import { emitMarkupValueExpr } from "./emit-lift.js";
// Phase-2 colorless-async — the async-callback collection-method combinator
// transform (DD colorless-async-boundaries §2 position 1, FORK 1). Dependency-
// neutral, so no import cycle.
import { ASYNC_COMBINATOR_METHODS, isGlobalSchedulerCallee, callbackReachesAsync, isAsyncCalleeName, isServerBoundaryCallee, isSyncCallbackConsumerCall } from "./async-combinators.ts";
import type { AsyncNameFacts } from "./async-combinators.ts";
// s440 — nested-helper async coloring (lexical resolutions marked by the pre-pass).
import { localCalleeOf, localFnRefOf, localSyncShadowOf, anchorDiagnosticSpan } from "./local-async-fns.ts";
import type { AsyncRoot } from "./local-async-fns.ts";
import { serverNavigateCall, navigateFixedOrigin } from "./server-navigate.ts";
import { checkEngineWritesInText } from "./checked-cell-text.ts";
import { bindsToHostFunction } from "./utils.ts";

// ---------------------------------------------------------------------------
// §20.6 (F4=A) — production strip toggle for the log() builtin.
//
// A compile-WIDE constant (not per-file / per-context), so it rides a
// module-level flag set once-per-compile by runCG (mirrors the
// `provenanceEnabled` gate in srcmap-provenance.ts). When true, a `log(...)`
// call lowers to ZERO bytes (the dev-only convenience is stripped from
// release artefacts). Default false (development — log() is active).
// ---------------------------------------------------------------------------
let _logProductionStrip = false;

/** Set the compile-wide production strip flag for the log() builtin (runCG). */
export function setLogProductionStrip(on: boolean): void {
  _logProductionStrip = !!on;
}

// §20.6 (shadowing, Open-Q3) — PER-FILE flag: does the current file declare
// a `function log` / `fn log`? Such a declaration shadows the builtin across
// the whole file (file-scope functions are in scope everywhere). Set per-file
// by runCG (via fileDeclaresLog). A LOCAL `let log` / param is handled
// scope-precisely via EmitExprContext.declaredNames; this covers the
// file-level function-decl that declaredNames does not carry.
let _logShadowedInFile = false;

/** Set the per-file log() shadowing flag (a file-level `function log`). */
export function setLogShadowedInFile(on: boolean): void {
  _logShadowedInFile = !!on;
}

// ss16 C3 (mirror §20.6 log-shadowing) — PER-FILE flag: does the current file
// declare a `function render` / `fn render`? Such a declaration shadows the
// `render()` client component-render builtin across the whole file. Without
// this, the builtin hijack at the call site (`render(...)` → `_scrml_render`)
// short-circuits the §47 user-fn name-encoding + fnNameMap post-pass, so the
// user's `function render` def (emitted `_scrml_render_1`) and its call site
// (`_scrml_render`, defined nowhere) MISMATCH → ReferenceError. Set per-file
// by runCG (via fileDeclaresRender). A LOCAL `let render` / param is handled
// scope-precisely via EmitExprContext.declaredNames; this covers the
// file-level function-decl that declaredNames does not carry.
let _renderShadowedInFile = false;

/** Set the per-file render() shadowing flag (a file-level `function render`). */
export function setRenderShadowedInFile(on: boolean): void {
  _renderShadowedInFile = !!on;
}

// §20.5 (B2.5, S266) — PER-FILE flag: does the current file declare a FILE-SCOPE
// binding named `session` (a `let session` / `const session` / `function session`
// / `fn session` / a `<session>` reactive cell)? Such a binding is in scope across
// the whole file and SHADOWS the reserved server `session` establishment builtin
// (SPEC §20.5: a `let session = …` "binds cleanly today and shadows the builtin
// silently"). Set per-file by runCG (via fileDeclaresFileScopeBinding + the
// reactive-cell census). Without this, the member / call / index session-lowering
// guards consulted ONLY the per-handler `declaredNames` set — which is seeded from
// PARAMS + handler-local `let`/`const`, but does NOT carry FILE-SCOPE decls — so a
// file-scope `let session = { userId: … }` was silently HIJACKED (its reads lowered
// to `_scrml_req._scrml_sess`, corrupting the user's value). Mirrors the
// `_renderShadowedInFile` per-file module-flag lifecycle (set + reset by runCG). A
// handler-LOCAL `let session` is still handled scope-precisely by `declaredNames`.
let _sessionShadowedInFile = false;

/** Set the per-file `session` file-scope-shadow flag (a file-level `let session`). */
export function setSessionShadowedInFile(on: boolean): void {
  _sessionShadowedInFile = !!on;
}

// §20.5 (B2.4, S266) — session-builtin codegen refusals raised during SERVER-mode
// expression emission. Two codes:
//   • E-SESSION-VALUE — a bare `session` VALUE-use (`return session`, `let s =
//     session`, `log(session)`, `session` as a call arg / assignment RHS): not a
//     valid member/index/call of the builtin, would emit a bare `session` ref
//     (ReferenceError at request time). Recorded by `emitIdent`.
//   • E-SESSION-RESERVED-KEY (B5, S266) — a literal `session.set("csrfToken", …)`
//     mass-assignment on the compiler-owned CSRF token. Recorded by `emitCall`.
// Both are recorded in the run-wide refused-lowering sink (refused-lowering-errors.ts,
// drained by runCG). Until s456 they had their own sink, reset + drained only by
// `generateServerJs` — so a refusal raised by the `kind="tool"` / library emitters
// (server-mode too) was never drained: `const s = session` in a tool `main`
// compiled exit 0 with only the placeholder in the artifact.

// §32 / §47 (S397) — module-level sink for E-CG-TILDE-UNRESOLVED, the fail-closed
// floor under the `~` accumulator.
//
// WHY A SINK AND NOT `ctx.errors`: `EmitExprContext.errors` is optional and is
// MEASURED undefined at every site the orphan actually reaches. The S397 census
// probed both live sites (`conformance/cases/control-flow/ctrl-027-…` and
// `samples/…/phase2-while-lift-061.scrml`) and `ctx.errors` was `undefined` on all
// four — the `~` orphan arises deep inside client-mode expression emission, on
// paths that build a context without one. Threading `errors` through every one of
// those constructors is a far larger change than this arc's fence allows, and it
// would be the wrong shape anyway: a module-level sink is the shape every refusal
// that can be reached from an opts-less context needs (see also the run-wide
// refused-lowering-errors.ts).
//
// LIFECYCLE: reset ONCE at
// the top of `runCG` and drained TWICE — in the per-file loop's `finally` and again
// immediately before `runCG` returns. A `~` orphan is mode-agnostic (every
// measured occurrence is CLIENT-mode) and can arise in the tool, library and browser
// emit paths, each of which leaves the per-file loop by a different `continue`. A
// drain placed at any single one of those exits would silently lose the others.
let _tildeUnresolvedErrors: CGError[] = [];

/** Reset the E-CG-TILDE-UNRESOLVED sink (called once at the start of `runCG`). */
export function resetTildeUnresolvedErrors(): void {
  _tildeUnresolvedErrors = [];
}

/** Drain + clear the accumulated E-CG-TILDE-UNRESOLVED diagnostics. */
export function drainTildeUnresolvedErrors(): CGError[] {
  const out = _tildeUnresolvedErrors;
  _tildeUnresolvedErrors = [];
  return out;
}

// §19.4.3 (S454) — module-level sink for an expression-position `!{}` handler
// that cannot be lowered (an arm that LEAVES from inside an expression; arms
// that do not parse): E-CG-003. Same reason and lifecycle as the `~` sink above —
// the handler is reached through expression contexts built without an error
// channel (an `if` condition, a `match` scrutinee, a handler arrow), in every
// emit path — so it is reset once at the top of `runCG` and drained beside it.
let _exprGuardErrors: CGError[] = [];

/** Record an unlowerable expression-position `!{}` handler (emit-logic emitNestedGuardExpr). */
export function recordExprGuardError(err: CGError): void {
  _exprGuardErrors.push(err);
}

/** Reset the expression-position `!{}` sink (called once at the start of `runCG`). */
export function resetExprGuardErrors(): void {
  _exprGuardErrors = [];
}

/** Drain + clear the accumulated expression-position `!{}` diagnostics. */
export function drainExprGuardErrors(): CGError[] {
  const out = _exprGuardErrors;
  _exprGuardErrors = [];
  return out;
}

// §20.7 (shadowing) — PER-FILE set: which of the `print` / `println` builtins
// does the current file shadow via a top-level `function print` / `fn println`?
// A shadowed name yields to the user binding across the whole file (mirrors
// `_logShadowedInFile`, but name-precise so `function println` shadows ONLY
// `println`). A LOCAL `let print` / param is handled scope-precisely via
// EmitExprContext.declaredNames.
let _printShadowedNames: Set<string> = new Set();

/** Set the per-file print/println shadowing names (file-level `function print`). */
export function setPrintShadowedNames(names: Iterable<string>): void {
  _printShadowedNames = new Set(names);
}

// g-markup-session-read-undeclared (S228 ruling) — PER-FILE flag: is the
// compiler-provided `@session` window-scoped auth projection ACTIVE for this
// file? Set by runCG to (auth configured for the file) AND (the file does NOT
// declare a user reactive cell named `session`). When true, a CLIENT-mode
// `@session` read lowers to the bare projection variable `session`
// (emit-client.ts `var session = window._scrml_session_projection ?? ...`)
// rather than the universal accessor `_scrml_reactive_get("session")` — the
// latter reads `_scrml_state["session"]` (undefined; the projection is NOT a
// reactive-store cell), which would crash at `.current`. When false (no auth,
// or a user `session` cell shadows the name), the read falls through to the
// default reactive accessor so a user `<session>` cell is honored. Mirrors the
// `_renderShadowedInFile` per-file module-flag lifecycle (set + reset by runCG).
let _sessionProjectionActive = false;

/** Set the per-file `@session` projection-active flag (auth on + no user cell). */
export function setSessionProjectionActive(on: boolean): void {
  _sessionProjectionActive = !!on;
}

// §20.5 / §52 (S233) — `@currentUser` ambient-active flag (per-file). True when
// the file declares NO user `currentUser` reactive cell, so `@currentUser` is the
// compiler-provided ambient identity cell. False when a user `<currentUser>` cell
// shadows the name (e.g. the trucking corpus' client-held `<currentUser> = not`),
// in which case `@currentUser` is that ordinary reactive cell and a server read
// lowers to `_scrml_body["currentUser"]` (the request-body value), not the
// ambient. Mirrors the `_sessionProjectionActive` shadow-aware gate above.
let _currentUserAmbientActive = false;

/**
 * Set the per-file `@currentUser` ambient-active flag. Forwards to the rewrite.ts
 * regex + expression-parser AST server rewriters so all three lowering paths
 * (structured emitIdent here, the text path, and the AST path) agree per-file.
 */
export function setCurrentUserAmbientActive(on: boolean): void {
  _currentUserAmbientActive = !!on;
  setRewriteCurrentUserAmbientActive(!!on);
}

// g-request-ref-nested-in-lift-misroute (CONVERGENCE, S351-peter) — the file's
// registered-`<request>` id set, established ONCE per file at the client-codegen
// entry (`generateClientJs`) via `collectRequestIds(fileAST)`. This is the single
// source of truth for the request-ref escape-hatch reparse gate.
//
// WHY a module-level source of truth: `collectRequestIds(fileAST)` is a per-file
// quantity, but historically it was recomputed and hand-threaded per call-site by
// 3+ independent mechanisms (EmitExprContext.requestIds, emit-lift's
// `_scrml_lift_request_ids_stack` pushed only by emitIfStmt/emitForStmt, and
// emit-each's `_eachRequestIds`) that did NOT cover every path — so a `<#id>`
// request ref reached through a Tier-0 `while`/`do…while` lift body, or an
// `<each>` reached from a lift body, carried an EMPTY `requestIds`, skipped the
// reparse, stayed on the string-fallback path, and mis-routed to the tree-shaken
// `_scrml_input_state_registry` → hard ReferenceError at mount (#511/#512 reopened
// this family twice by patching individual positions). Every routing seam consults
// this via `effectiveRequestIds` — the UNION with any hand-threaded set, so a
// partial or empty threaded set can never bypass the per-file set and silently
// reopen the misroute. Cleared (→ null) at the end of `generateClientJs` so
// nothing leaks across files.
let _currentFileRequestIds: Set<string> | null = null;

/**
 * Establish (or clear, with `null`) the per-file registered-`<request>` id set.
 * Called ONCE per file by `generateClientJs` before the emit-* passes run, and
 * cleared after them. See `_currentFileRequestIds` above.
 */
export function setCurrentFileRequestIds(ids: Set<string> | null): void {
  _currentFileRequestIds = ids;
}

/**
 * The EFFECTIVE registered-`<request>` id set for a routing decision: the UNION of
 * any hand-threaded set with the single per-file source of truth
 * (`_currentFileRequestIds`, established by `generateClientJs`). A union — NOT
 * prefer-then-fallback — so a partial or empty threaded set can never bypass the
 * per-file set and reopen the misroute (the whole point of the convergence). The
 * set only ever holds real registered ids, so a non-request `<#id>` is never
 * captured (the §GATE holds by construction). Returns `undefined` only when BOTH
 * sources are absent/empty. This is the ONE place the fallback rule lives — every
 * seam (the reparse gate, `emitIdent`, `emitInputStateRef`) routes through it.
 */
export function effectiveRequestIds(threaded: Set<string> | undefined): Set<string> | undefined {
  const file = _currentFileRequestIds;
  const fileEmpty = !file || file.size === 0;
  const threadedEmpty = !threaded || threaded.size === 0;
  if (fileEmpty) return threadedEmpty ? undefined : threaded;
  if (threadedEmpty) return file;
  const union = new Set<string>(file);
  for (const id of threaded) union.add(id);
  return union;
}

function effectiveRequestIdsFromCtx(ctx: EmitExprContext): Set<string> | undefined {
  return effectiveRequestIds(ctx.requestIds);
}


// ---------------------------------------------------------------------------
// EmitExprContext — threaded through every emit call
// ---------------------------------------------------------------------------

export interface EmitExprContext {
  /** Client mode emits reactive_get; server mode emits _scrml_body["..."]. */
  mode: "client" | "server";
  /**
   * S462 P0 (§19.9.9.7) — server mode, inside a CPS batch that returns its cell
   * writes ("cells" mode, codegen/cps-cell-writes.ts): a write to `@x` also
   * records `x` in the batch's `_scrml_written` register, so the batch hands back
   * exactly the cells it wrote. The write itself still lands in `_scrml_body["x"]`,
   * which is what a later read in the same batch sees.
   */
  serverCellWrites?: boolean;
  /** Derived reactive names — emits _scrml_derived_get instead of _scrml_reactive_get. */
  derivedNames?: Set<string> | null;
  /**
   * Bug 61 (§55.5 / §55.6 / §55.7) — the set of DOTTED synth-cell keys declared
   * by emit-synth-surface.ts for this file's compound parents (e.g.
   * `"form.isValid"`, `"form.name.touched"`, `"form.submitted"`). Populated by
   * `collectSynthCellKeys(fileAST)`. When `emitMember` sees a member chain
   * `@<compound>[.<field>].<synthProp>` whose dotted key IS in this set, it
   * collapses to `_scrml_reactive_get(<dotted>)` (the universal accessor) rather
   * than emitting member access on the compound's VALUE object. The membership
   * test is the precise over-fire guard: a plain cell whose value carries a
   * field named like a synth prop (`<config> = { errors: [] }` → `@config.errors`)
   * is NOT in the set, so it falls through to ordinary member access.
   */
  synthCellKeys?: Set<string> | null;
  /** Tilde pipeline accumulator variable name (§32). */
  tildeVar?: string | null;
  /** Database variable for server SQL emission. */
  dbVar?: string;
  /** Error accumulator for diagnostics. */
  errors?: any[];
  /**
   * S454 — the statement-emitter options this context was made from
   * (emit-logic `_makeExprCtx`). An expression-position `?{}` query and an
   * expression-position `!{}` handler lower through the statement emitter with
   * THESE options (the db handle, the peer-await sets, the error sinks), so the
   * query is lowered exactly as the same query in statement position. Absent on
   * contexts built elsewhere; the lowering then derives options from this context.
   */
  logicOpts?: unknown;
  /**
   * C13 (§51.0.G) — engine variable names in the file's scope. When set and
   * the call shape is `@<name>.advance(<arg>)` with `<name>` in this set,
   * `emitCall` dispatches to the C13 runtime hook (`_scrml_engine_advance`)
   * instead of emitting a property-access call (which would fail because the
   * cell value is a bare variant string with no `.advance` method).
   */
  engineVarNames?: Set<string> | null;
  /**
   * B17.4 (§51.0.H) — engine variable names in the file's scope that have at
   * least one `effect=` or `<onTransition>` arm. When the engine var is in
   * this set, `emitEngineAdvanceCall` wraps the helper call with hook-firing
   * (capture pre-write variant + fire `__scrml_engine_<varName>_fire_hooks`
   * after the helper). Tree-shaken: when an engine has no hooks, the wrap is
   * elided and no hook-firing function reference is emitted (the function
   * doesn't exist for hookless engines).
   */
  enginesWithHooks?: Set<string> | null;
  /**
   * A5-4 (§51.0.M) — engine variable names in the file's scope that have at
   * least one `<onTimeout>` element. When the engine var is in this set,
   * `emitEngineAdvanceCall` passes the per-engine timer-config table
   * identifier as the 4th argument to `_scrml_engine_advance` so the runtime
   * clears outgoing timers + arms incoming ones around the cell write. Tree-
   * shaken: engines without `<onTimeout>` omit the arg (runtime treats
   * undefined as null and short-circuits).
   */
  enginesWithOnTimeout?: Set<string> | null;
  /**
   * A5-6 (§51.0.R, S77) — engine variable names in the file's scope that
   * declare `<onIdle>`. When the engine var is in this set,
   * `emitEngineAdvanceCall` passes the per-engine watchdog config identifier
   * as the 5th argument to `_scrml_engine_advance` so the runtime resets the
   * watchdog after every successful commit. Tree-shaken: engines without
   * `<onIdle>` omit the arg.
   */
  enginesWithIdleWatchdog?: Set<string> | null;
  /**
   * A5-7 Wave 2.2 (§51.0.O, Bug #4 fix) — engine variable names in the file's
   * scope that have at least one state-child carrying `internal:rule=`. When
   * the engine var is in this set, `emitEngineAdvanceCall` passes the per-
   * engine internal transition table identifier as the trailing (6th)
   * argument to `_scrml_engine_advance` so the runtime checks the internal
   * write-path first. Tree-shaken: engines without any `internal:rule=` omit
   * the arg (runtime treats undefined as null and falls through to the
   * canonical external path).
   */
  enginesWithInternalRules?: Set<string> | null;
  /**
   * A5-7 Wave 2.3 (§51.0.N, Bug #3) — engine variable names in the file's
   * scope that have at least one state-child carrying `history` (with a
   * discoverable inner-engine var per `findInnerEngineForStateChild`). When
   * the engine var is in this set, `emitEngineAdvanceCall` passes the per-
   * engine history-map identifier as the trailing (7th) argument to
   * `_scrml_engine_advance` so the runtime captures the inner-engine variant
   * into the synth history cell on external outer-exit. Tree-shaken: engines
   * without any composite `history` state-child omit the arg (runtime treats
   * undefined as null and skips the history capture path).
   */
  enginesWithHistory?: Set<string> | null;
  /**
   * §51.0.S (S155 batch 3 — #14 event-payload-transition) — engine variable
   * names in the file's scope that declare at least one `(state × message)`
   * arm. When the engine var is in this set AND the `.advance(.X)` argument's
   * variant is a member of `engineMessageVariants.get(varName)`, `emitCall`
   * routes the call to the MESSAGE plane (`_scrml_engine_dispatch_message`)
   * instead of the STATE plane (`_scrml_engine_advance`). §51.0.G.1 /
   * §51.0.S.2.5. Tree-shaken: engines without message arms omit this and the
   * `.advance` router always takes the state plane (pre-S154 behavior).
   */
  enginesWithMessageArms?: Set<string> | null;
  /**
   * §51.0.S (S155 batch 3) — map of engine var name → resolved `accepts=`
   * message-variant name set. Used to STAMP the `.advance(.X)` plane at
   * codegen: a literal bare-variant `.X` whose name is in this set is the
   * message plane. The plane is statically known post-batch-2 (the typer
   * resolved `accepts=` and the arms), so codegen decides it without any
   * runtime membership check.
   */
  engineMessageVariants?: Map<string, Set<string>> | null;
  /**
   * §51.0.F (Option A comprehensive engine-routing) — engine variable
   * binding-info map keyed by engine variable name (e.g. `"marioState"`).
   * When set and the assignment LHS matches a key, `emitAssign` dispatches
   * the write through the canonical write-guard helper
   * (`emit-engine.ts:emitEngineWriteGuard`) instead of bare
   * `_scrml_reactive_set`. Mirrors the engineBindings field in EmitLogicOpts.
   *
   * The dispatch wraps the multi-line guard in an IIFE so the value of the
   * assignment expression is preserved (matching `_scrml_reactive_set`'s
   * native return-value semantics). This brings ALL expression contexts —
   * lambda bodies / ternary RHS / function-call args / compound expressions /
   * nested assigns — into structural parity for engine-write routing
   * (rule= enforcement / <onTransition> hooks / timer arm-clear / history
   * capture / Option-d self-write semantics per §51.0.F.1).
   *
   * Sibling to `engineVarNames` — engineVarNames covers `.advance(.X)` calls,
   * engineBindings covers `@<name> = <expr>` direct writes.
   */
  engineBindings?: Map<string, import("./emit-engine.ts").EngineBindingInfo> | null;
  /**
   * §59 (D4) — value-native MAP variable names in the file's scope (bare, no
   * `@`). Populated by `collectMapVarNames(fileAST)` (reactive-deps.ts) and
   * threaded alongside `engineVarNames`. Sibling to `engineVarNames`:
   *
   *   - `emitIndex` lowers `@m[k]` (root in this set) → `_scrml_map_get(m, k)`
   *     returning `V | not` (JS null on miss) — §59.6.
   *   - `emitCall` intercepts `@m.<method>(…)` (`m` in this set) → the matching
   *     `_scrml_map_<method>(m, …args)` pure helper — §59.7/§59.8.
   *   - `emitMember` lowers `@m.size` → `_scrml_map_size(m)` — §59.6.
   *
   * Codegen re-parses expressions and has NO resolved type at the emit site
   * (SURVEY-SYNTHESIS D4 Q2), so the map-vs-array discrimination keys on this
   * collected name-set rather than a resolved type — exactly as the `.advance`
   * interception keys on `engineVarNames`. NULL or empty → no map interception
   * (the expression falls through to ordinary array/index/member/call emission).
   */
  mapVarNames?: Set<string> | null;
  /**
   * §59.12 (D4) — value-native SET variable names in scope (bare, no `@`).
   * Populated by `collectSetVarNames(fileAST)` and threaded ALONGSIDE
   * `mapVarNames` (a set IS a map — every set cell is ALSO in `mapVarNames`, so
   * `.has`/`.remove`/`.size`/bracket-read already lower via the `_scrml_map_*`
   * surface). This strict-subset name-set keys ONLY the set-NATIVE vocabulary
   * `emitCall` intercepts BEFORE the map-method path (§59.12):
   *
   *   - `.add(k)`        → `_scrml_map_insert(s, k, true)`  (membership marker)
   *   - `.elements()`    → `_scrml_map_keys(s)`            (ELEMENTS, not markers)
   *   - `.union(t)`      → set(`_scrml_stdlib.data.union(keys(s), keys(t))`)
   *   - `.intersect(t)`  → set(`…data.intersection(…)`)
   *   - `.difference(t)` → set(`…data.difference(…)`)
   *
   * NULL/empty → no set interception (set-native spellings fall through to the
   * map-method path or to ordinary call emission).
   */
  setVarNames?: Set<string> | null;
  /**
   * §59.8 (S169) — file-level set of cell names whose `state-decl` type
   * annotation is an `@ordered` value-native map (`[KeyT: ValT]@ordered`).
   * Mirrors `mapVarNames` (bare names, no `@`). The ordered-ness of a map
   * VALUE is a property of the TARGET CELL's type, NOT of the literal, so a
   * map-lit RHS assigned to one of these cells must lower to
   * `_scrml_map_from_entries([...], true)`. Populated by
   * `collectOrderedMapVarNames(fileAST)`. Used by `emitAssign` to set
   * `emitMapLitOrdered` on the RHS of a reassignment `@m = [...]` whose target
   * cell is ordered. NULL or empty → no cell is ordered (all map literals lower
   * unordered, the §59 default).
   */
  orderedMapVarNames?: Set<string> | null;
  /**
   * §59 (ss52) — NON-REACTIVE LOCAL value-native map names in scope (bare, NO
   * `@` — fn/block locals, not reactive cells). Computed PER FUNCTION
   * (collectLocalMapSetNames) so a name that is a local map in one fn and a
   * local array in another does NOT cross-lower. The map-method / `.size` /
   * bracket-read dispatch sites fire for a BARE receiver `m` iff `m` is in this
   * set, emitting the receiver as the bare local (`m`, NOT
   * `_scrml_reactive_get("m")`). The reactive `@`-path (keyed on `mapVarNames`)
   * stays byte-identical. NULL/empty → no non-reactive-local map interception.
   */
  localMapVarNames?: Set<string> | null;
  /**
   * §59.12 (ss52) — NON-REACTIVE LOCAL value-native SET names (bare). Strict
   * subset of `localMapVarNames` (a set IS a map). Keys the set-native
   * vocabulary (`.add`/`.elements`/`.union`/`.intersect`/`.difference`) for a
   * bare local set receiver; the shared methods (`.has`/`.remove`/`.size`/
   * bracket-read) ride `localMapVarNames`. Mirrors `setVarNames`.
   */
  localSetVarNames?: Set<string> | null;
  /**
   * §59.8 (ss52) — NON-REACTIVE LOCAL `@ordered` map names (bare). Mirrors
   * `orderedMapVarNames`: a reassignment `m = [...]` to a local ordered map
   * lowers the literal ordered. NULL/empty → no local cell is ordered.
   */
  localOrderedMapVarNames?: Set<string> | null;
  /**
   * §59.8 (S169) — TRANSIENT per-emission flag. When true, the NEXT
   * `emitMapLit` lowers its literal as `_scrml_map_from_entries([...], true)`
   * (insertion-order iteration). Set by `emitAssign` (reassignment to an
   * ordered cell) and by `emit-logic.ts` (the decl-init RHS of an `@ordered`
   * decl). `emitMapLit` recurses into entry keys/values with this flag CLEARED
   * so NESTED map-VALUE literals stay unordered (per-value `@ordered` is a
   * separate known v1 gap — codegen has no per-value annotation).
   */
  emitMapLitOrdered?: boolean;
  /**
   * §20.6 (shadowing, Open-Q3) — names declared in the current scope
   * (function params, let/const locals, function-decls). When the set
   * contains "log", a user-declared `log` is in scope and WINS over the
   * location-transparent builtin: `emitCall` emits an ordinary call and
   * fires the info-level W-LOG-SHADOWED lint instead of the `_scrml_log`
   * lowering. Forwarded from `EmitLogicOpts.declaredNames` via `_makeExprCtx`.
   */
  declaredNames?: Set<string> | null;
  /**
   * §20.6 — the enclosing STATEMENT's source span, forwarded from
   * `EmitLogicOpts.currentStmtSpan`. The log() lowering reads it for the
   * author `file:line` because a re-parsed `log(...)` call node carries a
   * not-set span (`start === 0`) while the statement node keeps the real
   * byte offset. Preferred over `node.span` only when the latter is not set.
   */
  stmtSpan?: { file?: string; start?: number; line?: number } | null;
  /**
   * §6.7.7 / §60.4 — file-level set of `<request>` `id` values. A `<#id>` markup
   * ref whose id is in this set is a REQUEST-STATE ref (its `.loading`/`.data`/
   * `.error`/`.stale` live on the `_scrml_deep_reactive`-wrapped `_scrml_request_<id>`
   * object, which IS reactive — §6.7.7), NOT a §36 input-state ref (which lowers
   * to the render-once non-reactive `_scrml_input_state_registry`, §36.6). Both
   * `<#id>` lowering seams (`emitInputStateRef` and the `emitIdent` bare-recovery)
   * route a request id to `_scrml_request_<id>` so the read targets the live
   * request state. Populated by `collectRequestIds(fileAST)`. NULL/empty → no
   * `<request>` in scope (all `<#id>` refs lower to the §36 input-state registry).
   */
  requestIds?: Set<string> | null;
  /**
   * Issue #1 (parent scrmlTS) — names of SIBLING server functions that are
   * callable in-process within a server-mode body. When `mode === "server"`
   * and a plain-ident call targets a name in this set (and it is not shadowed
   * by a local in `declaredNames`), `emitCall` lowers the call to
   * `await <name>(...)` so it resolves to the peer callable emitted by
   * `emit-server.ts` (`async function <name>(<params>) { ... }`) and the
   * peer's async result is awaited. NULL/empty → no server-fn composition in
   * scope (calls lower to a bare invocation, the pre-fix behavior). Threaded
   * from `EmitLogicOpts.serverFnNames` via `_makeExprCtx`.
   *
   * U1 (dpa-020) — this set is now ALSO populated in `mode === "client"`, where
   * it names the file's SERVER-boundary fns so `emitCall` can `await` the RPC at
   * its call site (`isClientServerFnCall`). The two modes read the same set for
   * two different LOWERINGS — server: an in-process peer callable; client: a
   * fetch stub the post-emit rename installs.
   *
   * Limb 1 (dpa-023) — that split is a lowering split, NOT an asyncness split. A
   * consumer deciding WHICH CODE TO EMIT must still state its mode (`isAwaitedPeerCall`,
   * `isDispatchPeerCall` and the `emitCall` peer branch each guard `mode === "server"`;
   * `isClientServerFnCall` guards `mode === "client"`). A consumer merely asking
   * "is this name async" must NOT: a server fn is async in both modes, and
   * `isAsyncCalleeName`/`isServerBoundaryCallee` read this field mode-free on
   * purpose. Getting that backwards in either direction is a real defect — the
   * mode-guarded pair inside the old `combinatorIsAsyncName` is what let the
   * client server-fn case go missing until U1's F2 patched one of the two halves.
   */
  serverFnNames?: Set<string> | null;
  /**
   * #284 — names of LOCAL ALIAS bindings (in a server-fn body) that resolve to a
   * sibling server-fn PEER through a FIRST-CLASS REFERENCE: `const p = groupByJob;
   * … p(rows)` (multi-hop) or a dispatch table `const p = t[which]`. In `mode ===
   * "server"`, `emitCall` lowers `p(...)` to `await p(...)` exactly as it does for
   * a direct peer name — the alias IS a declared local (so the `declaredNames`
   * shadow guard is bypassed for it), and the resolver that built this set was
   * already shadow-aware. A peer is async: without the await the body ships an
   * unawaited Promise (`[object Promise]`; a boolean guard on an always-truthy
   * Promise is an auth bypass). NULL/empty → no indirect-peer aliases in scope.
   * Threaded from `EmitLogicOpts.serverFnPeerAliasNames` via `_makeExprCtx`.
   */
  serverFnPeerAliasNames?: Set<string> | null;
  /**
   * #284 dispatch-table sibling — object-literal names (`const t = { k: peer }`)
   * whose members include ≥1 peer, so a DIRECT dispatch call `t[k](...)` /
   * `t.k(...)` must be await-lowered. The callee of such a call is a member/index
   * expr, not a bare ident, so it never matched `serverFnPeerAliasNames`; a bare
   * `t[k]()` therefore leaked an unawaited Promise (`[object Promise]` in a
   * template, a bound-Promise INSERT in a SQL param). `emitCall` awaits a call
   * whose callee's OBJECT ident is in this set (awaiting a member that resolves to
   * a SYNC value is a harmless no-op, so the conservative table-level test is
   * sound). Threaded from `EmitLogicOpts.serverFnPeerDispatchObjs` via
   * `_makeExprCtx`. NULL/empty → no peer-bearing dispatch tables in scope.
   */
  serverFnPeerDispatchObjs?: Set<string> | null;
  /**
   * Seam-A colorless-async Gap 2 (GITI-037) — names of LOCAL CLIENT peer fns that
   * are async (transitively reach a stdlib-async / server call). In `mode ===
   * "client"`, `emitCall` lowers a plain-ident call to one of these to
   * `await <name>(...)` — else the async peer's Promise leaks un-awaited (a client
   * `middle()` calling an async `leaf()` gets `undefined`, not the resolved value).
   * The client analogue of `serverFnNames` (which fires only in server mode);
   * threaded from `EmitLogicOpts.clientAsyncFnNames`. NULL/empty → no peer-await.
   */
  clientAsyncFnNames?: Set<string> | null;
  /**
   * Seam-A finding-4 (S239) — set ONLY inside an ASYNC client fn body. Gates the
   * CLIENT-mode stdlib auto-await: a stdlib-async call is `await`ed only where the
   * enclosing context is a real async fn (`await` is valid). A markup-embedded
   * logic context (a `${ for … }` render loop, an effect) is NOT a fn — awaiting a
   * (possibly fail-closed-async) stdlib call there would inject `await` in a
   * non-async context. NULL/false → client stdlib await OFF (bare emit).
   */
  clientAsyncBody?: boolean;
  /**
   * Issue #1 (parent scrmlTS) — is the CURRENT position one where `await <peer>()`
   * is syntactically valid? `true`/undefined at the top of a server-fn handler
   * body or an async lambda body; `false` inside a synchronous callback body or
   * ANY parameter default (`await` is illegal in a default even in an async fn).
   * `emitLambda` sets it for the body/param contexts it builds; `emitCall` emits
   * `await <peer>()` when awaitable and a bare `<peer>()` (recorded for diagnosis)
   * when not.
   */
  peerAwaitable?: boolean;
  /**
   * Issue #1 — accumulator for sibling server-fn ("peer") calls emitted BARE
   * because the position was not awaitable (`peerAwaitable === false`). A bare
   * peer call returns an unawaited Promise, so emit-server reads this list AFTER
   * body emission and raises `E-SERVER-FN-IN-SYNC-CALLBACK` for each — making the
   * lowering decision (here) the single source of truth for the diagnostic.
   * Threaded from `EmitLogicOpts.syncPeerCalls` via `_makeExprCtx`.
   */
  syncPeerCalls?: Array<{ name: string; span: unknown }> | null;
  /**
   * Issue #26 (P0 auth-bypass) — per-file `callee → sourceModuleAbsPath` map
   * (built once via `buildCalleeImportMap`) used to auto-await a statically-
   * known Promise-returning stdlib import call in SERVER-mode emission. scrml
   * has no `async`/`await` source surface (compiler-managed CPS), so an
   * unawaited `verifyPassword(...)` / `hashPassword(...)` leaks a truthy
   * `Promise` — a `const ok = verifyPassword(...)` predicate accepts every
   * password (auth bypass), and a `${hashPassword(...)}` INSERT stores a
   * stringified Promise. When BOTH this and `asyncExportRegistry` are present
   * and the callee resolves to a stdlib `isAsync` export (Q5 carve-out,
   * §13.2.1), `emitCall` wraps the call in `await` — the same treatment `?{}`
   * SQL gets — in every awaitable position. NULL → no classifier threaded
   * (client-mode contexts and test harnesses): the branch short-circuits.
   */
  asyncCalleeMap?: Map<string, string> | null;
  /**
   * Issue #26 — MOD `exportRegistry` (per-module `isAsync` flags) consulted by
   * `isPromiseReturningStdlibFn` for the SERVER-mode auto-await above. Paired
   * with `asyncCalleeMap`; either absent → no expression-level stdlib await.
   */
  asyncExportRegistry?: Map<string, Map<string, { kind: string; category: string; isComponent: boolean; isAsync?: boolean }>> | null;
}

// ---------------------------------------------------------------------------
// §59 (D4) — map method surface → runtime helper name table.
//
// The camelCase scrml surface method maps to the snake_case `_scrml_map_*`
// runtime helper (runtime-template.js). Read/getOr/has + write/insert/remove/
// update/insertAll + iteration keys/values/entries/sorted/sortedBy. The first
// helper arg is always the map receiver; surface args follow. `.size` is a
// MEMBER access (not a call) and is handled in `emitMember`, not here. `.get`
// is the method form of the bracket-read (`@m.get(k)` ≡ `@m[k]`).
// ---------------------------------------------------------------------------
const MAP_METHOD_HELPERS: Record<string, string> = {
  get: "_scrml_map_get",
  has: "_scrml_map_has",
  getOr: "_scrml_map_get_or",
  insert: "_scrml_map_insert",
  remove: "_scrml_map_remove",
  update: "_scrml_map_update",
  insertAll: "_scrml_map_insert_all",
  keys: "_scrml_map_keys",
  values: "_scrml_map_values",
  entries: "_scrml_map_entries",
  sorted: "_scrml_map_sorted",
  sortedBy: "_scrml_map_sorted_by",
};

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * §51.0.S (S155 batch 3) — Extract the PascalCase variant NAME from an
 * `.advance(arg)` argument node, for the codegen plane stamp (§51.0.G.1).
 *
 * Accepted shapes (the only shapes the plane stamp acts on — literal bare-
 * variant per §51.0.G.1 step 1):
 *   - `.Drop`            → bare-dot ident       → "Drop"
 *   - `.Drop(col)`       → CallExpr on bare-dot → "Drop"
 *   - `DragMsg.Drop`     → qualified member     → "Drop"
 *   - `DragMsg.Drop(c)`  → CallExpr on member   → "Drop"
 *
 * Returns the variant name, or `null` for any other shape (a variable / call /
 * computed expression) — those are §51.0.G.1 step 3 (static-type resolution,
 * which the typer handled) and are NOT plane-stamped at the literal level here.
 */
function extractAdvanceBareVariantName(arg: any): string | null {
  if (!arg || typeof arg !== "object") return null;
  let node: any = arg;
  // Unwrap a constructor call `.Variant(args)` / `Enum.Variant(args)`.
  if (node.kind === "call" && node.callee && typeof node.callee === "object") {
    node = node.callee;
  }
  // Bare-dot ident `.Variant` — the §14.10 / §18.0.3 inference shape.
  if (node.kind === "ident" && typeof node.name === "string" && node.name.startsWith(".")) {
    const name = node.name.slice(1).trim();
    return /^[A-Z][A-Za-z0-9_]*$/.test(name) ? name : null;
  }
  // Qualified member `Enum.Variant` — the property is the variant name.
  if (node.kind === "member" && typeof node.property === "string") {
    const name = node.property.trim();
    return /^[A-Z][A-Za-z0-9_]*$/.test(name) ? name : null;
  }
  return null;
}

/** s491 — `.advance(.Nope)` / `.advance(Phase.Nope)`: a literal target, or a branch of a
 *  conditional one, naming no variant of the engine's enum. */
function isUnknownVariantTarget(
  target: any,
  engine: { forType: string; variants?: string[]; plainUnknownAdvance?: boolean } | null | undefined,
): boolean {
  if (!engine?.plainUnknownAdvance || !engine.variants?.length) return false;
  if (target?.kind === "ternary") {
    return isUnknownVariantTarget(target.consequent, engine) || isUnknownVariantTarget(target.alternate, engine);
  }
  const node = target?.kind === "call" ? target.callee : target;
  if (node?.kind === "member" && !(node.object?.kind === "ident" && node.object.name === engine.forType)) return false;
  const name = extractAdvanceBareVariantName(node);
  return name !== null && !engine.variants.includes(name);
}

/**
 * §20.2 — extract an EXPLICIT `navigate(path, .Hard)` / `navigate(path, .Soft)`
 * variant from the call's SECOND argument node. Accepts the bare-dot ident form
 * (`.Hard` → `{kind:"ident", name:".Hard"}`, the parsed shape) and a qualified
 * `Nav.Hard` member form. Returns `"Hard"` / `"Soft"`, or `null` when the arg is
 * absent / any other shape (the inferred-from-context case, §20.3).
 */
function navigateExplicitVariant(arg: any): "Hard" | "Soft" | null {
  if (!arg || typeof arg !== "object") return null;
  let name: string | null = null;
  if (arg.kind === "ident" && typeof arg.name === "string" && arg.name.startsWith(".")) {
    name = arg.name.slice(1).trim();
  } else if (arg.kind === "member" && typeof arg.property === "string") {
    name = arg.property.trim();
  }
  return name === "Hard" || name === "Soft" ? name : null;
}

/**
 * Emit a JavaScript expression string from an ExprNode tree.
 */
export function emitExpr(node: ExprNode, ctx: EmitExprContext): string {
  // S465 r3 — an expression the parser read only by DROPPING a following
  // statement (it warned "statement boundary not detected — trailing content
  // would be silently dropped") never reaches server output: that statement
  // (a guard, in the S465 r3 finding) would silently not run. Compile error.
  // The warning's own test (a newline plus a word in the tail) misses a dropped
  // tail such as `let ok = 1⏎!(r = guard())` (measured: wrong password →
  // WELCOME, no warning), so any expression read by dropping content counts.
  if (ctx.mode === "server" && node && typeof node === "object") {
    const dropped = droppedStatementTextOf(node) ??
      (hasLostTrailingContent(node) ? String((node as unknown as Record<string, unknown>)._s441TrailingText ?? "") : null);
    if (dropped !== null) {
      const one = dropped.replace(/\s+/g, " ").trim();
      const shown = one.length > 80 ? one.slice(0, 77) + "..." : one;
      recordRefusedLowering(new CGError(
        "E-STMT-UNEXPECTED-TOKEN",
        `unexpected token — no statement begins at \`${shown}\` in server code. ` +
          "The statement grammar read the expression before it and could not find where the next statement " +
          "starts, so this text would be silently dropped (it would never run). End the previous statement with " +
          "`;`, or put each statement on its own line.",
        (node as { span?: object }).span ?? {},
      ), node as object);
      return "null /* E-STMT-UNEXPECTED-TOKEN */";
    }
  }
  switch (node.kind) {
    case "ident":       return emitIdent(node, ctx);
    case "lit":         return emitLit(node, ctx);
    case "array":       return emitArray(node, ctx);
    case "object":      return emitObject(node, ctx);
    case "spread":      return emitSpread(node, ctx);
    case "unary":       return emitUnary(node, ctx);
    case "binary":      return emitBinary(node, ctx);
    case "assign":      return emitAssign(node, ctx);
    case "ternary":     return emitTernary(node, ctx);
    case "member":      return emitMember(node, ctx);
    case "index":       return emitIndex(node, ctx);
    case "call":        return emitCall(node, ctx);
    case "new":         return emitNew(node, ctx);
    case "lambda":      return emitLambda(node, ctx);
    case "cast":        return emitCast(node, ctx);
    case "match-expr":  return emitMatchExpr(node, ctx);
    case "sql-ref":     return emitSqlRef(node, ctx);
    case "input-state-ref": return emitInputStateRef(node, ctx);
    case "escape-hatch": return emitEscapeHatch(node, ctx);
    case "map-lit":     return emitMapLit(node, ctx);
    case "markup-value": {
      // markup-value-in-expression-2026-06-17 (a)+(b) — markup-as-first-class-value
      // (Pillar 1, SPEC §1.4 / §7.4) in expression position (a ternary arm:
      // `${ @n > 0 ? <span>pos</span> : <span>neg</span> }`, PRIMER §6.4(2); or a
      // derived-cell ternary `const <badge> = @n > 0 ? <span>pos</span> : ...`,
      // PRIMER §6.6.17). The ast-builder's `parseExprWithMarkupValues` recovered
      // the markup arm to a real element node (`node.node`). Lower it via the
      // markup→DOM-node IIFE (the SAME primitive form (c)'s `return <markup>`
      // uses) so the arm evaluates to a real DOM node, not a dropped/raw `<span>`.
      return emitMarkupValueExpr((node as MarkupValueExpr).node);
    }
    case "reset-expr": {
      // §6.8.2 — A1c Step C5 — lower reset(<target>) to the runtime helper.
      //
      // Target shapes (B22 already validated; non-canonical shapes fired
      // E-RESET-INVALID-TARGET upstream):
      //   - reset(@cell)              → ident, name === "@cell"
      //   - reset(@compound)          → ident, name === "@compound" (helper detects compound by absence-of-thunk)
      //   - reset(@compound.field)    → member chain rooted at @-IdentExpr (multi-level OK per §6.3.5)
      //
      // The emitted call uses the SAME storage key the cell registered with:
      //   - top-level cell: bare cell name
      //   - compound child: dotted qualified path (parent.child[.subfield...])
      //
      // The runtime helper `_scrml_reset(name)` handles the three shapes
      // uniformly via the registries `_scrml_default_fns` / `_scrml_init_fns`
      // (and falls back to a prefix-match compound walk when neither has a
      // direct entry — that's the reset(@compound) case). See
      // runtime-template.js for full helper semantics.
      //
      // Defensive fallback for unexpected shapes: emit a comment marker.
      // B22 should have rejected them, but defensive code keeps codegen
      // crash-free if a malformed AST sneaks through.
      const target = node.target;
      if (target.kind === "ident") {
        const name = target.name;
        if (typeof name === "string" && name.startsWith("@")) {
          const bare = name.slice(1);
          return `_scrml_reset(${JSON.stringify(bare)})`;
        }
        // Non-`@` IdentExpr: B22 should have rejected. Fall through to marker.
      } else if (target.kind === "member") {
        // Walk the MemberExpr chain to a dotted-string path. Root must be
        // an `@`-prefixed IdentExpr (B22 enforced shape).
        const path: string[] = [];
        let cursor: ExprNode = target;
        let valid = true;
        while (cursor.kind === "member") {
          const m = cursor as MemberExpr;
          if (typeof m.property !== "string") { valid = false; break; }
          path.unshift(m.property);
          cursor = m.object;
        }
        if (valid && cursor.kind === "ident") {
          const rootName = (cursor as IdentExpr).name;
          if (typeof rootName === "string" && rootName.startsWith("@")) {
            const fullPath = [rootName.slice(1), ...path].join(".");
            return `_scrml_reset(${JSON.stringify(fullPath)})`;
          }
        }
        // Non-canonical member chain: B22 should have rejected. Fall through.
      }
      // Defensive marker for unrecognized target shapes. Keeps emitted JS
      // syntactically valid as an expression-statement comment-prefixed call.
      return `/* C5: unexpected reset target shape; B22 should have rejected */ undefined`;
    }
    default: {
      // Exhaustiveness guard — if a new kind is added and not handled,
      // TypeScript will flag this at compile time.
      const _exhaustive: never = node;
      return (_exhaustive as EscapeHatchExpr).raw ?? "";
    }
  }
}

/**
 * g-request-is-some-in-value-bool-class-attr (S312 substrate) — an ATTRIBUTE
 * value whose expression LEADS with a `<#id>` request/input-state ref reaches
 * codegen as an ESCAPE-HATCH node: `ast-builder.shouldSkipExprParse` skips any
 * `<`-leading expr (HTML-fragment guard), so the attribute parser never built a
 * structured node. The escape-hatch → string fallback both mis-routes the ref
 * (to the §36 `_scrml_input_state_registry`) AND mangles an `is some`/`is none`
 * LHS (→ `.(data !== null && data !== undefined)`, i.e. E-CODEGEN-INVALID-LOGIC
 * or a silently-dropped attribute). Re-parse the raw with the (now sigil-aware)
 * parser to recover a real node so the callsite can lower via the SAME
 * structured `emitExprField` path the `if=`/`${…}` interpolation uses — with
 * `requestIds` threaded, routing `<#r>` to the reactive `_scrml_request_<r>`
 * object (§6.7.7). This is the shared substrate for the S312 `if=`-attr fix and
 * its value/bool/class-attr siblings, so the "re-parse escape-hatch `<#`" rule
 * is defined exactly once.
 *
 * TWO gating regimes, selected by `gateToRegisteredRequests`:
 *
 *  • FALSE — the S312 `if=`/`show=` toggle regime (computeDisplayToggleCondition).
 *    Reparse ANY `<#`-leading escape-hatch, request OR §36 input-state ref. This
 *    is exactly what S312 shipped: an input-state `if=<#field>.value is some`
 *    toggle MUST reparse so the `is some` LHS is preserved (the string fallback
 *    mangles it → `.(value !== null…)` → E-CODEGEN-INVALID-LOGIC). `requestIds`
 *    (threaded to `emitExprField`) still routes a REGISTERED id to
 *    `_scrml_request_<id>` and an input-state id to the registry — correct for
 *    both. Gating this regime to registered-only is a build-breaking regression.
 *
 *  • TRUE — the NEW value/bool/class attribute regime (the lowerability probe,
 *    the reactive bool/value emitters, the class: directive). Reparse ONLY when
 *    the raw references an id this file registered as a `<request>`. A non-request
 *    `<#id>` (input-state ref or typo) here is left on its PRE-FIX path: pre-fix
 *    an input-state value/bool/class attr was string-fallback-lowered (plain
 *    member) or DROPPED (mangled predicate), never reparsed — so gating causes NO
 *    regression, and it prevents a typo'd request id from lowering to
 *    `_scrml_input_state_registry.get("typo").data` → `undefined.data` → a runtime
 *    TypeError (strictly worse than the pre-fix drop).
 *
 * Returns the node to emit with — the reparsed node when it recovered a
 * structured (non-escape-hatch) form under the active regime, else the input
 * node unchanged (the string-fallback / drop path is preserved byte-identically).
 */
/**
 * True when `raw` carries a top-level statement SEPARATOR — a `;` at bracket depth
 * 0, outside any string, with non-whitespace after it (a bare trailing `;` does
 * NOT count). Such a raw is a multi-STATEMENT body, not a single expression;
 * `parseExprToNode` would silently keep only the first statement and DROP the rest.
 * Reparsing it is therefore a truncation, so the reparse is skipped and the caller's
 * pre-fix (string-fallback) path — which emits the whole body — is preserved.
 *
 * This only ever fires for the event-HANDLER callers (`onclick=${a(); b()}`); an
 * attribute VALUE (`class=${<#r>.data is some ? … : …}`) is always a single
 * expression, so this is a no-op for the value/bool/class/if seams (byte-identical).
 * (S362 — a `<#request>`-leading multi-statement handler was routing the ref but
 * dropping the trailing statements; the escape-hatch has no per-statement tree form,
 * so the honest interim is to leave that rare shape on its pre-fix path.)
 */
function rawHasTopLevelStatementSep(raw: string): boolean {
  let depth = 0;
  let str: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (str) {
      if (c === "\\" && i + 1 < raw.length) { i++; }
      else if (c === str) str = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { str = c; continue; }
    if (c === "(" || c === "[" || c === "{") { depth++; continue; }
    if (c === ")" || c === "]" || c === "}") { depth--; continue; }
    if (c === ";" && depth === 0 && raw.slice(i + 1).trim().length > 0) return true;
  }
  return false;
}

export function reparseRequestRefEscapeHatch(
  node: ExprNode | null | undefined,
  raw: string | undefined,
  label: string,
  requestIds: Set<string> | undefined,
  gateToRegisteredRequests: boolean,
): ExprNode | null | undefined {
  // g-request-ref-nested-in-lift-misroute (CONVERGENCE) — route through the single
  // `effectiveRequestIds` helper (the UNION of the hand-threaded set with the
  // per-file source of truth), so the while/do-while-lift + each-in-lift paths
  // whose bespoke threading never carried the set still reparse. The set only ever
  // holds real registered request-ids, so the §GATE (a non-request `<#id>` left on
  // its pre-fix path) holds by construction via `rawReferencesRegisteredRequest`.
  const effIds = effectiveRequestIds(requestIds);
  if (
    (!node || (node as any).kind === "escape-hatch") &&
    typeof raw === "string" &&
    raw.includes("<#") &&
    // A multi-statement body (event handler `${a(); b()}`) cannot become a single
    // ExprNode without dropping the trailing statements — leave it on its pre-fix path.
    !rawHasTopLevelStatementSep(raw) &&
    (!gateToRegisteredRequests ||
      (effIds !== undefined &&
        effIds.size > 0 &&
        rawReferencesRegisteredRequest(raw, effIds)))
  ) {
    try {
      const reparsed = parseExprToNode(raw, label, 0) as ExprNode | null;
      if (reparsed && (reparsed as any).kind !== "escape-hatch") return reparsed;
    } catch {
      /* keep the original node → string fallback (unchanged) */
    }
  }
  return node;
}

/**
 * True when the raw expression contains at least one literal `<#id>` sigil whose
 * `id` is a REGISTERED `<request>` in this file. Gates the escape-hatch reparse
 * so a non-request `<#id>` (input-state ref or typo) is left on its pre-fix path.
 * Also reused by emit-html's `exprHasRequestRef` (Form-1) so the `<#id>`-sigil
 * request scan lives in ONE place.
 */
export function rawReferencesRegisteredRequest(raw: string, requestIds: Set<string>): boolean {
  const re = /<#([A-Za-z_$][A-Za-z0-9_$]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (requestIds.has(m[1])) return true;
  }
  return false;
}

/**
 * Phase 4d Slice 4a: consolidated dual-path emitter.
 *
 * If exprNode is present, emits via emitExpr (the structured tree-walk path).
 * If exprNode is missing (legacy AST or unparseable expression), falls back to
 * the string rewrite pipeline. The fallback is expected to be dead code for
 * well-formed scrml — Slice 4b will remove it entirely.
 *
 * Client-mode fallback routes through rewriteExprWithDerived so ctx.derivedNames
 * is honored on the fallback path (@derived → _scrml_derived_get vs @reactive →
 * _scrml_reactive_get). When derivedNames is null/empty, rewriteExprWithDerived
 * delegates to rewriteExpr — char-identical to the previous behavior.
 */
/**
 * S465 r4 — THE one place server code is lowered from text (the string rewriter).
 * Every server text path in codegen reaches the rewriter only through here
 * (`emitExprField(null, …)` — and with it `rewriteBlockBody` in server mode —, the
 * server escape hatch, the server `match` expression shim), so the rule holds by
 * construction: a text that contains a call is refused (server-text-guard.ts) — lowered
 * from text, the await classifier never sees the call and it runs un-awaited.
 * `compiler/tests/integration/s465-server-text-guard.test.js` pins that nothing else in
 * codegen calls the server rewriters.
 *
 * A text that holds a call is first LOWERED STRUCTURALLY when the compiler can read
 * it: an expression the parser reads (a caller that had no node for a readable
 * expression — `Date.now()`, `{ echo: f(x) }`) is emitted from the tree; a
 * block-bodied arrow / function value is emitted by the statement emitter
 * (emit-logic `emitServerFnValueFromText`). Only what neither reads is refused.
 */
function serverTextLowering(
  text: string,
  ctx: EmitExprContext,
  what: string,
  // `checkText`: the part of `text` that is author TEXT, when the rest was already
  // emitted from a tree (the `match` shim's subject). `noReparse`: the text is the
  // shim of an emitter the tree would route straight back to.
  opts: { arrowBody?: boolean; span?: object | null; defaultDb?: boolean; checkText?: string; noReparse?: boolean; literal?: boolean } = {},
): string {
  // S465 r6 — `literal`: the caller proved (by parsing) that the text is ONE literal
  // token (a regex / BigInt literal): no call can be in it, so the guard is skipped.
  if (!opts.literal && !opts.noReparse && lexicalCallInText(opts.checkText ?? text) !== null) {
    if (opts.arrowBody) {
      const fn = emitServerFnValueFromText(text, ctx);
      if (fn !== null) return fn;
    } else {
      const tree = readableExprTree(text);
      if (tree) return emitExpr(tree, ctx);
    }
  }
  if (!opts.literal && refuseServerTextCall(opts.checkText ?? text, what, opts.span ?? null)) return REFUSED_SERVER_TEXT;
  const dbVar = opts.defaultDb ? undefined : ctx.dbVar;
  return opts.arrowBody
    ? rewriteServerExprArrowBody(text, dbVar, ctx.errors)
    : rewriteServerExpr(text, dbVar, ctx.errors);
}

/**
 * S465 r4 — lower an expression the front-end kept as TEXT only (a default value):
 * read it with the expression parser and emit the tree; when it does not read
 * (a parse-error hatch, dropped trailing content), take the text path — which on
 * the server refuses any text holding a call (serverTextLowering).
 */
export function emitExprFromText(node: ExprNode | null | undefined, text: string, ctx: EmitExprContext): string {
  if (node) return emitExpr(node, ctx);
  const parsed = readableExprTree(text);
  return parsed ? emitExpr(parsed, ctx) : emitExprField(null, text, ctx);
}

/**
 * The tree of `text` when the expression parser READS it: not an escape hatch at its
 * root, nothing dropped. (Hatches deeper in the tree are lowered — and guarded — on
 * their own.) Null otherwise.
 */
/** S465 r6 — true when `text` is exactly ONE JavaScript literal token (regex, BigInt, …). */
function isSingleJsLiteral(text: string): boolean {
  const t = String(text ?? "").trim();
  if (!t) return false;
  try {
    const n = acornParseExpressionAt(t, 0, { ecmaVersion: "latest" }) as { type?: string; end?: number };
    return n.type === "Literal" && n.end === t.length;
  } catch {
    return false;
  }
}

/**
 * S465 r6 — rewrite every named-argument payload variant `.Found(name: x, n: y)` in
 * `text` into its POSITIONAL form in the declared field order (`.Found(x, y)`), so the
 * expression parser reads it. Null when there is none, or when one cannot be rewritten
 * exactly: an unknown / ambiguous variant, a name that is not a field, a missing or
 * repeated field, a positional argument after a named one, or text this scan does not
 * understand (a template literal). The result is only ever used through the parser — a
 * text it cannot read is not lowered from here.
 */
function positionalizeNamedVariantCalls(text: string): string | null {
  const t = String(text ?? "");
  if (t.includes("`")) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getVariantFieldSchemaFromRewriter } = require("./rewrite.ts") as {
    getVariantFieldSchemaFromRewriter: (variantName: string) => string[] | null;
  };
  const NAMED = /^\s*([A-Za-z_$][\w$]*)\s*:(?!:)\s*([\s\S]+?)\s*$/;
  let out = "";
  let changed = false;
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (c === "\"" || c === "'") {
      let j = i + 1;
      while (j < t.length && t[j] !== c) j += t[j] === "\\" ? 2 : 1;
      if (j >= t.length) return null;
      out += t.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    const prev = out.replace(/\s+$/, "").slice(-1);
    const m = c === "." && !/[\w$.)\]]/.test(prev) ? /^\.\s*([A-Z][\w]*)\s*\(/.exec(t.slice(i)) : null;
    if (!m) { out += c; i++; continue; }
    // Balanced argument list (strings skipped).
    const open = i + m[0].length - 1;
    let depth = 0;
    let close = -1;
    for (let j = open; j < t.length; j++) {
      const ch = t[j];
      if (ch === "\"" || ch === "'") {
        let k = j + 1;
        while (k < t.length && t[k] !== ch) k += t[k] === "\\" ? 2 : 1;
        if (k >= t.length) return null;
        j = k;
        continue;
      }
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      else if (ch === ")" || ch === "]" || ch === "}") { depth--; if (depth === 0) { close = j; break; } }
    }
    if (close < 0) return null;
    const argsText = t.slice(open + 1, close);
    const args = splitTopLevelCommas(argsText);
    const named = args.map((a) => NAMED.exec(a));
    if (args.length === 0 || named.every((n) => n === null)) {
      // Positional (or no) arguments — not this rewrite's shape; keep, but its
      // arguments may hold named variants too.
      const inner = positionalizeNamedVariantCalls(argsText);
      out += `.${m[1]}(${inner ?? argsText})`;
      if (inner !== null) changed = true;
      i = close + 1;
      continue;
    }
    const fields = getVariantFieldSchemaFromRewriter(m[1]);
    if (!fields) return null;
    // Positional arguments first (field order), then named ones (§18.7 — the same
    // pairing the text rewriter applies); a positional one after a named one is refused.
    const byName = new Map<string, string>();
    let sawNamed = false;
    for (let a = 0; a < args.length; a++) {
      const n = named[a];
      if (n === null) {
        if (sawNamed || a >= fields.length) return null;
        const inner = positionalizeNamedVariantCalls(args[a]);
        byName.set(fields[a], inner ?? args[a]);
        continue;
      }
      sawNamed = true;
      if (!fields.includes(n[1]) || byName.has(n[1])) return null;
      const inner = positionalizeNamedVariantCalls(n[2]);
      byName.set(n[1], inner ?? n[2]);
    }
    if (byName.size !== fields.length) return null;
    out += `.${m[1]}(${fields.map((f) => byName.get(f)).join(", ")})`;
    changed = true;
    i = close + 1;
  }
  return changed ? out : null;
}

function readableExprTree(text: string): ExprNode | null {
  const t = String(text ?? "").trim();
  if (!t) return null;
  let parsed: ExprNode | null = null;
  try { parsed = parseExprToNode(t, "<server-text>", 0) as ExprNode | null; } catch { parsed = null; }
  if (!parsed || hasLostTrailingContent(parsed)) return null;
  if ((parsed as { kind?: string }).kind === "escape-hatch") return null;
  return parsed;
}

export function emitExprField(exprNode: ExprNode | null | undefined, fallbackStr: string, ctx: EmitExprContext): string {
  if (exprNode) return emitExpr(exprNode, ctx);
  // S462 (§19.9.9.7) — in a CPS "cells" server batch a raw-text expression that
  // writes a cell (a match arm's `@role = "ADMIN"`) must record the write, which
  // only the structured path does. Read it and emit structurally; text the
  // parser cannot read falls through to serverTextLowering, and the batch's
  // fail-closed backstop (emit-server.ts emitCpsCellsBatchBody) refuses any
  // unrecorded write that path produces.
  if (ctx.mode === "server" && ctx.serverCellWrites && /@[A-Za-z_$]/.test(fallbackStr)) {
    const tree = readableExprTree(fallbackStr);
    if (tree) return emitExpr(tree, ctx);
  }
  if (ctx.mode === "server") return serverTextLowering(fallbackStr, ctx, "server code", { defaultDb: true });
  // g-synth-read-in-statement-bodied-on-mount-not-collapsed (S299, #262 residual)
  // — collapse §55 synth-surface reads in the RAW-STRING statement fallback to the
  // SAME dotted synth cell the AST path (emitMember) emits, BEFORE the generic
  // `@ident` rewrite. A statement-bodied `on mount { if (@f.isValid) {…} }` does
  // NOT parse to a single ExprNode, so it lands here; rewriteExprWithDerived's
  // `@ident` regex captures ONLY the root ident and leaves the member chain →
  // `_scrml_reactive_get("f").isValid` (member access on the COMPOUND value, which
  // has no `isValid` key → undefined). Threading synthCellKeys (the #262 fix) is
  // necessary but not sufficient here because this fallback never reaches
  // emitMember; this pre-pass reproduces emitMember's collapse on the raw text.
  const collapsed =
    ctx.synthCellKeys && ctx.synthCellKeys.size > 0
      ? collapseSynthSurfaceRefsInRaw(fallbackStr, ctx.synthCellKeys)
      : fallbackStr;
  return checkEngineWritesInText(rewriteExprWithDerived(collapsed, ctx.derivedNames ?? null), ctx);
}

/**
 * g-if-attr-per-field-synth-cell-crashes-boot (S372) — ONE of the §55
 * synth-collapse rules, factored out of `collapseSynthSurfaceRefsInRaw` so a
 * second caller can apply it without hand-copying the loop.
 *
 * ⚑ READ THE DIVERGENCE BLOCK AT THE BOTTOM BEFORE TREATING THIS AS "the" RULE.
 * It is not the only implementation, and it is not the one `emitMember` uses.
 *
 * Given the segments of a dotted path ROOTED AT THE CELL NAME (`["signup",
 * "name", "touched"]` — no `@`), return the registered synth cell to read and
 * whatever member tail is left over, or null when no prefix is a registered
 * synth cell.
 *
 * Collapse point is the EARLIEST (innermost-from-root) synth property whose
 * dotted key is REGISTERED, so `@f.errors.length` →
 * `_scrml_reactive_get("f.errors").length`. `emitMember` AGREES ON THAT SHAPE
 * but not by sharing this code, and not by the same algorithm — see below.
 *
 * The `synthCellKeys` membership test is the S140 OVER-FIRE GUARD and is
 * load-bearing: a plain cell carrying a field literally named `errors`
 * (`<config> = { errors: [] }`) is NOT in the set, so `@config.errors` stays
 * ordinary member access on the value object. A leaf-NAME-only guard would
 * mis-route it to an unregistered key and return undefined at runtime.
 *
 * Why this exists as an EXPORT rather than a second predicate beside the first:
 * the `if=`/`show=` toggle lowering in emit-event-wiring.ts reaches this rule
 * from a RAW DOTTED STRING (a `variable-ref` attr value), not from an ExprNode
 * and not from `@`-prefixed source text, so neither `synthDottedKey` (AST) nor
 * `collapseSynthSurfaceRefsInRaw` (`@`-anchored regex) is callable there.
 *
 * ═══ ⚑ HOW MANY IMPLEMENTATIONS THERE REALLY ARE. READ THIS BEFORE EDITING. ═══
 *
 * **TWO callers share THIS function** — `collapseSynthSurfaceRefsInRaw` (the
 * raw-string statement fallback) and `computeDisplayToggleCondition`
 * (`emit-event-wiring.ts`, the `if=`/`show=` toggle).
 *
 * **`emitMember` DOES NOT.** It carries its own `synthDottedKey` walk, and the
 * two use DIFFERENT RESOLUTION ORDERS:
 *
 *   this function  — EARLIEST registered prefix (scan root-outward, stop at the
 *                    first synth property whose dotted key is registered)
 *   synthDottedKey — LONGEST key first (build the whole chain, test THAT)
 *
 * They agree on every shape where only one prefix is registered, which is why
 * this went unnoticed. They DISAGREE when a compound has a FIELD literally
 * named like a synth property, because then a prefix is registered BOTH as the
 * compound rollup AND as that field's namespace. PA-REPRODUCED on
 * `<signup> <errors req> = "" </>`, where `signup.errors` (the rollup) and
 * `signup.errors.isValid` (the field's own per-field key) are BOTH registered:
 *
 *   if=@signup.errors.isValid    → get("signup.errors").isValid      WRONG
 *                                  (reads `.isValid` off the rollup MAP →
 *                                   undefined → the gate can never be true)
 *   if=(@signup.errors.isValid)  → get("signup.errors.isValid")      CORRECT
 *
 * ⚠ **So `emitMember` is the RIGHT one on that shape and this function is the
 * wrong one.** Converging them means moving `emitMember` onto longest-key-first
 * semantics for BOTH — a change to the AST member path with its own blast
 * radius. **Filed as its own entry; deliberately NOT done here.**
 *
 * **And a FIFTH site applies the rule without calling anything:**
 * `emit-event-wiring.ts:computeChainBranchCondition`'s `condition.name` arm
 * emits `_scrml_reactive_get(<the whole dotted path>)` for an if-CHAIN branch
 * (`else-if=@cfg.errors`) with NO `synthCellKeys` membership test at all, so it
 * fabricates a key nothing registered and the branch can never be selected.
 * Separate, pre-existing (verified identical on b0abcbc6 and after this change),
 * filed as `g-else-if-dotted-cell-ref-emits-unregistered-flat-key` (#692).
 *
 * ⚑ **DO NOT READ "shared" AS "every site that needs it now calls it."** The
 * standing hazard on this surface is N hand-maintained copies of one rule,
 * drifting. This export reduced N; it did not make N equal 1.
 */
export function resolveSynthCellPrefix(
  segments: readonly string[],
  synthCellKeys: Set<string> | null | undefined,
): { dotted: string; tail: string } | null {
  if (!synthCellKeys || synthCellKeys.size === 0) return null;
  for (let k = 1; k < segments.length; k++) {
    if (!SYNTH_PROPERTY_NAMES.has(segments[k] as any)) continue;
    const dotted = segments.slice(0, k + 1).join(".");
    if (!synthCellKeys.has(dotted)) continue;
    const rest = segments.slice(k + 1);
    return { dotted, tail: rest.length ? "." + rest.join(".") : "" };
  }
  return null;
}

/**
 * g-synth-read-in-statement-bodied-on-mount-not-collapsed (S299) — raw-string
 * synth-surface collapse for `emitExprField`'s client statement fallback.
 *
 * Reproduces `emitMember`'s Bug-61 collapse (see its comment) on a raw string:
 * an `@<compound>[.field].<synthProp>` read whose dotted key is a REGISTERED
 * synth cell collapses to `_scrml_reactive_get("<dotted>")` (the universal
 * accessor — auto-delegates to the derived cache for the derived rollups, reads
 * `_scrml_state` for the reactive synth cells), matching what the AST path emits
 * for the SAME source in binding / expression position.
 *
 * Guards mirror emitMember EXACTLY:
 *  - collapse ONLY when the leaf segment is a synth property (isValid / errors /
 *    touched / submitted) AND the dotted key is in `synthCellKeys` — the S140
 *    over-fire guard (a plain cell with a field literally named `isValid` stays
 *    member access, because its dotted key is NOT a registered synth cell);
 *  - optional (`@f?.isValid`) / computed (`@f["isValid"]`) segments are not
 *    matched (the chain regex is static `.ident` only), matching emitMember's
 *    `!node.optional` gate — those fall through to the generic member-access
 *    rewrite unchanged.
 *
 * String-literal-aware (mirrors rewriteReactiveRefs' segment scan): `@` chains
 * inside string / template literals are left for the existing passes. A
 * synth-surface read INSIDE a template-literal interpolation is therefore not
 * collapsed by this pre-pass (a pre-existing limitation shared with the generic
 * raw-string `@ident` rewriter, which also skips backtick spans).
 */
function collapseSynthSurfaceRefsInRaw(raw: string, synthCellKeys: Set<string>): string {
  if (!raw || raw.indexOf("@") === -1) return raw;
  // Match `@root.seg(.seg)*` — at least one `.seg` (a bare `@root` cannot carry a
  // synth leaf, so it is left to the generic rewrite). Whitespace around the dots
  // is tolerated: the escape-hatch `raw` is a RE-SERIALIZED token stream that
  // spaces member chains (`@f . isValid`), not the original source text.
  const CHAIN = /@[A-Za-z_$][A-Za-z0-9_$]*(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)+/g;
  const rewriteSeg = (seg: string): string =>
    seg.replace(CHAIN, (m) => {
      const segs = m.slice(1).split(/\s*\.\s*/);
      // The collapse rule itself lives in `resolveSynthCellPrefix` (above) so
      // this raw-string path, `emitMember`, and the `if=`/`show=` toggle lowering
      // in emit-event-wiring.ts cannot drift apart.
      const hit = resolveSynthCellPrefix(segs, synthCellKeys);
      if (hit) return `_scrml_reactive_get(${JSON.stringify(hit.dotted)})${hit.tail}`;
      return m;
    });

  const out: string[] = [];
  let inString: string | null = null;
  let i = 0;
  let segStart = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (inString === null) {
      if (ch === '"' || ch === "'" || ch === '`') {
        out.push(rewriteSeg(raw.slice(segStart, i)));
        inString = ch;
        segStart = i;
      }
    } else if (ch === '\\') {
      i++;
    } else if (ch === inString) {
      out.push(raw.slice(segStart, i + 1));
      inString = null;
      segStart = i + 1;
    }
    i++;
  }
  const remaining = raw.slice(segStart);
  out.push(inString === null ? rewriteSeg(remaining) : remaining);
  return out.join("");
}

// ---------------------------------------------------------------------------
// Leaf nodes
// ---------------------------------------------------------------------------

/**
 * Build the diagnostic span for an orphaned `~` read.
 *
 * ⚑ TWO DEFECTS ARE BEING WORKED AROUND HERE AND BOTH ARE UPSTREAM OF THIS FILE.
 *
 * (a) `spanFromEstree` (`expression-parser.ts`) hard-codes `line: 1, col: 1` on every
 *     span it builds — the line it can see belongs to the re-parsed expression
 *     fragment, not to the file, so only `start`/`end` are true source coordinates.
 *     Passing `node.span` through verbatim therefore reports **1:1 for every site in
 *     the file**: three orphaned `~` reads produced three byte-identical errors, and
 *     an author with three of them could locate none. `resolveSpanLineCol` recovers
 *     the real position from `span.start` against the per-file source `runCG` already
 *     registers for §20.6 — the same index, so the cost is one cached binary search.
 *
 * (b) The former `?? { start: 0, end: 0 }` fallback produced a span with **no `file`**,
 *     and the CLI formatter emits no `-->` frame at all for a file-less span — the
 *     diagnostic printed with no location whatsoever. Carrying `span.file` through
 *     even when the offset cannot be resolved keeps the frame, which is strictly more
 *     than the author had.
 *
 * Degrades honestly rather than confidently: an unresolvable offset omits `line`/`col`
 * instead of asserting 1:1, so the formatter falls back to whatever the span does
 * carry rather than pointing at the wrong place.
 */
function _tildeDiagSpan(node: IdentExpr): Record<string, unknown> {
  const span = (node.span ?? null) as { file?: string; start?: number; end?: number } | null;
  if (!span) return { start: 0, end: 0 };
  const base: Record<string, unknown> = {
    ...span,
    start: typeof span.start === "number" ? span.start : 0,
    end: typeof span.end === "number" ? span.end : 0,
  };
  const loc = resolveSpanLineCol(span);
  if (loc) {
    base.line = loc.line;
    base.col = loc.col;
  } else {
    // Do NOT leave the hard-coded 1:1 in place — a confident wrong location is
    // worse than none. The formatter handles an absent line/col.
    delete base.line;
    delete base.col;
  }
  return base;
}

function emitIdent(node: IdentExpr, ctx: EmitExprContext): string {
  const name = node.name;

  // Reactive reference: @varName
  if (name.startsWith("@")) {
    const bare = name.slice(1);
    // B1 use-site provenance marker (no-op unless sourceMap mode).
    const _m = srcmapMark(node.span, bare);
    if (ctx.mode === "server") {
      // §20.5 / §52 (S233) — `@currentUser` is the compiler-provided ambient
      // identity cell (id / role / isAuth), resolved server-side from the session
      // middleware and bound as `_scrml_currentUser` at the handler's scope entry
      // (emit-server). It is NOT a client-supplied request-body field, so it
      // lowers to that server-resolved binding, never `_scrml_body["currentUser"]`.
      // Gated on `_currentUserAmbientActive` (no user `<currentUser>` cell shadows
      // the name) so a corpus cell named `currentUser` keeps the request-body form.
      if (bare === "currentUser" && _currentUserAmbientActive) return `${_m}_scrml_currentUser`;
      // §6.6.9 / §20.5 (S449) — fail-closed backstop: an ambient `@session` is
      // never lowered to the request body (server-session-guard.ts). The front
      // end refuses it first (E-SESSION-AMBIENT-SERVER).
      if (isServerAmbientSession(bare)) return `${_m}${refuseServerAmbientSession("emit-expr emitIdent", node.span)}`;
      return `${_m}_scrml_body["${bare}"]`;
    }
    // g-markup-session-read-undeclared (S228 ruling) — the `@session` window-
    // scoped auth projection (emit-client.ts `var session = ...`) is a reserved
    // compiler-provided AMBIENT singleton, NOT a reactive-store cell. Lower it to
    // the bare projection variable `session` so the read resolves the live
    // projection (`session.current` / `session.destroy()`); the default
    // `_scrml_reactive_get("session")` reads `_scrml_state["session"]` (undefined
    // → crashes at `.current`). Gated on `_sessionProjectionActive`
    // (auth-configured-for-this-file AND no user `session` reactive cell), so a
    // no-auth file or a user `<session>` cell falls through to the accessor.
    // Markup and logic emit identically (both route here). Client mode only —
    // server `@session` keeps the `_scrml_body[...]` form above.
    if (bare === "session" && _sessionProjectionActive) {
      return `${_m}session`;
    }
    // Client mode — check derived vs reactive
    if (ctx.derivedNames && ctx.derivedNames.has(bare)) {
      return `${_m}_scrml_derived_get("${bare}")`;
    }
    return `${_m}_scrml_reactive_get("${bare}")`;
  }

  // Tilde accumulator: ~
  if (name === "~" && ctx.tildeVar) {
    return ctx.tildeVar;
  }

  // §32 / §47 (S397) — THE FAIL-CLOSED FLOOR UNDER `~`.
  //
  // Reaching here means `name === "~"` and `ctx.tildeVar` is null/empty: codegen
  // has a `~` READ and no slot to resolve it to. That is not a recoverable
  // condition, and it is not a value.
  //
  // ⚑ WHAT THIS REPLACED, AND WHY THE REPLACEMENT NEEDED NO NEW ANALYSIS.
  // Until S397 this returned `null /* ~ orphaned — codegen-fallback */`. That is
  // fail-OPEN BY CONSTRUCTION: a `~` reaching this line is, by construction, one
  // the analysis could not resolve, and handing back a value asserts the opposite
  // of what the compiler just discovered. The program then compiled at exit 0 with
  // zero diagnostics and bound `null` — §32.2's accumulator quietly becoming an
  // absent value at run time. Erroring is fail-CLOSED by construction. Choosing
  // between the two required measuring nothing about the program, which is why this
  // floor could land AHEAD of the §32 enforcement work (dpa-040 steps 2-4) rather
  // than behind it.
  //
  // ⚑ THE SECOND REASON, AND IT IS THE LOAD-BEARING ONE: while the fallback emitted
  // a value, NO conformance case could distinguish any candidate `~` design from any
  // other — every candidate was extensionally identical, because nothing fired.
  // `ctrl-027-arm-body-tilde-read-and-recovery-pos` had to pin an EMPTY render
  // (`text: ""`) to say anything at all about this path.
  //
  // ⚑ WHY A NEW CODE AND NOT `E-TILDE-001`. `E-TILDE-001` is specified at §32.5 as a
  // TYPE-SYSTEM diagnostic ("`~` referenced but not initialized in current scope") and
  // its fire site is the §32 enforcement work that has not landed. Firing it from HERE
  // would give one §34 row two fire stages and make "which stage owns this condition"
  // unanswerable from the catalog. They are also not the same claim: E-TILDE-001
  // asserts a PROVEN-uninitialized read; this code asserts only that CODEGEN had no
  // slot — a strictly weaker, stage-local statement. The message says exactly that and
  // claims nothing about what the type system checked, because it checked nothing.
  //
  // ⚑ THE PLACEHOLDER IS STILL WRITTEN TO DISK, AND SAYING OTHERWISE WOULD REPEAT THE
  // EXACT DEFECT THIS ARC EXISTS TO CLOSE. An earlier draft of this comment claimed
  // "the build fails on the error, so the placeholder never ships." That is FALSE, and
  // it was REPRODUCED: `scrml compile` on a file with three orphaned reads exits **1**,
  // prints `FAILED — 3 errors`, and still writes `case.client.js`, `case.html` and the
  // runtime, with three placeholder sites binding `null`. `api.js` gates the write
  // phase ONLY on `emitGateFailed` (the §2.2.1 acorn gate); a fatal CG error suppresses
  // further diagnostics but does not stop the write.
  //
  // So the honest statement of the guarantee is: **fail-closed holds at the PROCESS
  // level (non-zero exit), not at the FILESYSTEM level.** Any pipeline that keys off
  // the exit status is protected; one that keys off "did an artifact appear" is not.
  // Gating writes on fatal CG errors would change behaviour for every `E-CG-*` code and
  // is deliberately NOT done here — it is filed as a gap, not smuggled in under a
  // diagnostic fix.
  //
  // ⚑ The same "build fails, so it never ships" reasoning appeared at three other sites
  // in this file (the E-SESSION-VALUE placeholder and two leak-guard comments). It was
  // wrong in all of them for this same reason. ⚑ ALL THREE CORRECTED S410 — they now
  // point back here rather than repeating the false guarantee. The underlying behaviour
  // is unchanged and still filed as `g-cli-emits-artifacts-on-failed-compile`.
  //
  // ⚑ S411 — THIS USED TO SAY THE GAP IS "direction-of-change and routed to bryan", AND
  // BOTH LIMBS ARE WRONG. The entry reads *"RULED S354 (b): compile to a temp dir, swap
  // on success only"* — so it is already ruled, and the ruled shape is a FILESYSTEM
  // change that moves no `E-CG-*` code at all. Per the lane contract a RULED item is not
  // held for authority; only the build remains. So this comment was telling every later
  // reader that a buildable item is blocked when it is merely unstarted. Still not
  // smuggled in under a comment fix — it wants its own landing — but it is UNBLOCKED.
  // (The marker is an index, not the record: read the entry body.)
  //
  // The placeholder is emitted as syntactically VALID JS on purpose: an unparseable one
  // would trip the §2.2.1 acorn emit gate and bury this precise diagnostic under a
  // generic `E-CODEGEN-INVALID-LOGIC` "compiler defect" — the wrong-altitude failure
  // that several §34 rows exist specifically to prevent. That reason stands on its own
  // and does not depend on the false claim above it.
  if (name === "~") {
    _tildeUnresolvedErrors.push(new CGError(
      "E-CG-TILDE-UNRESOLVED",
      "E-CG-TILDE-UNRESOLVED: a `~` read reached code generation with no accumulator " +
      "slot to resolve it to, so there is no value to emit. This is reported by CODEGEN, " +
      "and it says only that no slot was in scope at this read — it is not a type-system " +
      "proof that `~` is uninitialized. `~` (§32) names the value produced by the " +
      "immediately preceding statement of the same logic body; a read that no preceding " +
      "statement in that body supplies has nothing to name. Resolution: give `~` a " +
      "producer in the SAME body immediately before the read, or capture the value in a " +
      "named binding (`let v = <expr>`) and read that name instead. Before S397 this " +
      "shape silently emitted `null`.",
      _tildeDiagSpan(node),
      "error",
    ));
    return `null /* E-CG-TILDE-UNRESOLVED: \`~\` had no slot at this read */`;
  }

  // §14.10 / §18.0.3 bare-variant inference codegen (C22, M9):
  // `.Variant` (leading dot, uppercase second char) lowers to its string tag,
  // matching the runtime convention used by enum objects (emitEnumVariantObjects),
  // match-arm conditions (emit-control-flow.ts:armCondition), and the `is .Variant`
  // operator (emitBinary case "is"). B20 (A1b) gates this at the typer with
  // E-VARIANT-AMBIGUOUS / E-TYPE-063 so by the time codegen sees a bare-variant
  // IdentExpr it has been validated to belong to a known enum at the position.
  // The variant name alone is sufficient — the runtime stores unit variants as
  // their bare string tag (`Phase.Idle === "Idle"`), so no enum-namespace lookup
  // is needed at codegen.
  if (name.length >= 2 && name.charCodeAt(0) === 46 /* . */ && name.charCodeAt(1) >= 65 && name.charCodeAt(1) <= 90 /* A-Z */) {
    return JSON.stringify(name.slice(1));
  }

  // §36 input-state ref recovered from the already-lowered bare form.
  //
  // ast-builder.js `preprocessWorkerAndStateRefs()` (TAB) lowers a standalone
  // `<#id>` in a markup-interpolation / logic-block body to the bare identifier
  // `_scrml_input_<id>_` (single leading + trailing underscore). The expression
  // parser then sees a plain Identifier (not the `__scrml_input_<id>__`
  // double-underscore placeholder it knows how to fold into an
  // `input-state-ref` ExprNode), so it produces an IdentExpr whose name is the
  // dead bare form. That name was never bound — it compiled to a hard
  // `ReferenceError: _scrml_input_<id>_ is not defined`, leaving the entire
  // §36 input-state read surface (mouse/keyboard/gamepad) 100% runtime-dead
  // (6nz Bug AC, S144).
  //
  // Recover it here to the SAME runtime lookup that `emitInputStateRef` (the
  // structured `input-state-ref` node) and `rewriteInputStateRefs` (the string
  // pipeline) emit — so the read name agrees with the registration name
  // (`_scrml_input_state_registry.set("<id>", state)` inside
  // `_scrml_input_*_create`). Runtime helpers share the `_scrml_input_` prefix
  // but NEVER end in `_` (`_scrml_input_mouse_create`,
  // `_scrml_input_state_registry`, …); the trailing-`_` anchor in the pattern
  // matches only user id-refs.
  if (name.length > 13 && name.startsWith("_scrml_input_") && name.endsWith("_")) {
    const m = name.match(/^_scrml_input_([A-Za-z_$][A-Za-z0-9_$]*)_$/);
    if (m) {
      // §6.7.7 — a request id routes to the reactive `_scrml_request_<id>`
      // object (same routing as the structured `emitInputStateRef` seam). Uses
      // the EFFECTIVE set (ctx else per-file fallback) so a lift-nested / each-in-
      // lift text interp still routes (g-request-ref-nested-in-lift-misroute).
      const _eff = effectiveRequestIdsFromCtx(ctx);
      if (_eff && _eff.has(m[1])) {
        return `_scrml_request_${m[1]}`;
      }
      return `_scrml_input_state_registry.get(${JSON.stringify(m[1])})`;
    }
  }

  // §20.5 (B2.4, S266) — a bare `session` VALUE-use in a server-escalated body.
  // `session` is the reserved request-scoped establishment builtin, not a first-
  // class value. Reaching emitIdent with `session` means it is NOT the object of a
  // member / index / call (those session cases lower + return BEFORE recursing into
  // the `session` ident), so this is a bare value-use — `return session`,
  // `let s = session`, `log(session)`, a call argument, an assignment RHS — which
  // would emit a bare `session` reference → ReferenceError at request time. Restore
  // the "no bare `session` ever reaches emitted JS" invariant: record E-SESSION-VALUE
  // (drained into the live `errors` by generateServerJs) and emit a harmless
  // placeholder. ⚑ NOT "so it never ships" (corrected S410): fail-closed holds at the
  // PROCESS level (non-zero exit), NOT at the filesystem level — `api.js` gates the
  // write phase only on `emitGateFailed` (the §2.2.1 acorn gate), so a fatal CG error
  // still writes the artifact. See the full reproduction at :1281 and
  // `g-cli-emits-artifacts-on-failed-compile`. The shadow guard
  // (`_sessionShadowedInFile` file-scope OR `declaredNames` per-handler) means a
  // user-declared `session` binding is honored as an ordinary value, not flagged.
  if (
    ctx.mode === "server" &&
    name === "session" &&
    !(_sessionShadowedInFile || (ctx.declaredNames && ctx.declaredNames.has("session")))
  ) {
    recordRefusedLowering(new CGError(
      "E-SESSION-VALUE",
      "E-SESSION-VALUE: `session` is not a value — it is the request-scoped session " +
      "establishment builtin. Access a field (`session.userId` / `session.role` / " +
      "`session.isAuth`) or call `session.get(key)` / `session.set(key, value)` / " +
      "`session.destroy()`. `session` cannot be returned, assigned, passed as an " +
      "argument, or otherwise used as a first-class value. (If you meant a local " +
      "variable, declare it under a different name — `session` is reserved.)",
      _tildeDiagSpan(node),
      "error",
    ), node);
    return "undefined /* E-SESSION-VALUE: `session` is not a value */";
  }

  // Plain identifier — pass through
  return name;
}

/**
 * ss22 #4 (g-peer-call-in-raw-template-unawaited) — re-emit a server-mode
 * template literal's `${...}` interpolations through the STRUCTURED expr path
 * (`emitExpr`) so the ss19 #8 peer-await + `@cell` rewrite reach interpolation
 * positions. `emitLit` otherwise returns `node.raw` VERBATIM, so a
 * `` `…${peer()}…` `` left the async peer call UNAWAITED (a Promise
 * stringified into the template) and a `${@cell}` left the bare `@cell` (invalid
 * JS) — both bypass the statement-level #8 pass because a template literal is a
 * single `lit` node whose interpolations are never decomposed into AST nodes.
 *
 * We split on top-level `${...}` (brace-depth aware, skipping braces inside
 * nested strings / template literals), parse each interior expr, and route it
 * through `emitExpr` with the SAME ctx (which carries `serverFnNames` +
 * `peerAwaitable`). A peer call lowers to `await peer()` — valid inside a
 * template `${...}` in an async server-fn body — and `@cell` lowers to
 * `_scrml_body["cell"]` via `emitIdent`. A non-peer / non-cell interp
 * (`${x + 1}`, `${plain}`) re-emits BYTE-IDENTICAL, so this is a no-op for
 * everything the prior raw pass already emitted correctly. The literal text
 * segments are preserved verbatim. CLIENT-mode templates are untouched (the
 * client `@cell`-in-template-lit path is a separate seam, out of scope here).
 */
function emitServerTemplateLit(raw: string, ctx: EmitExprContext): string {
  // raw includes the surrounding backticks: `…${…}…`
  if (raw.length < 2 || raw[0] !== "`" || raw[raw.length - 1] !== "`") return raw;
  const inner = raw.slice(1, -1);
  let out = "`";
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    // An escaped char (`\${`, `` \` ``, `\\`) is literal — copy both bytes.
    if (ch === "\\" && i + 1 < inner.length) {
      out += inner[i] + inner[i + 1];
      i += 2;
      continue;
    }
    if (ch === "$" && inner[i + 1] === "{") {
      // Scan to the matching `}`, tracking brace depth + skipping over any
      // nested string / template literal (whose braces must NOT count).
      let depth = 1;
      let j = i + 2;
      while (j < inner.length && depth > 0) {
        const cj = inner[j];
        if (cj === "\\") { j += 2; continue; }
        if (cj === "{") { depth++; j++; continue; }
        if (cj === "}") { depth--; if (depth === 0) break; j++; continue; }
        if (cj === "'" || cj === '"' || cj === "`") {
          // Skip a nested string / template literal verbatim.
          const quote = cj;
          j++;
          while (j < inner.length) {
            if (inner[j] === "\\") { j += 2; continue; }
            if (inner[j] === quote) { j++; break; }
            j++;
          }
          continue;
        }
        j++;
      }
      const interior = inner.slice(i + 2, j);
      let emitted: string;
      try {
        const node = parseExprToNode(interior, "<server-template-interp>", 0);
        emitted = emitExpr(node, ctx);
      } catch {
        // Defensive: an interior the expr-parser can't handle keeps its raw
        // text (byte-identical to the pre-fix emission). Never crash codegen.
        emitted = interior;
      }
      out += "${" + emitted + "}";
      i = j + 1; // step past the closing `}`
      continue;
    }
    out += ch;
    i++;
  }
  out += "`";
  return out;
}

/**
 * S462 — emit a template literal from its STRUCTURE: the quasis' source text
 * (escapes intact) and each `${…}` interpolation as a parsed ExprNode routed
 * through `emitExpr` (so `@n` lowers to the cell read). Structure comes from the
 * node's non-enumerable `_tplQuasiRaws` / `_tplExprs` (esTreeToExprNode); a node
 * that lost them (a structuredClone) is re-parsed from its own `raw`. Returns
 * null when no structure is available — the caller then keeps the raw path.
 */
function emitTemplateLitStructured(node: LitExpr, ctx: EmitExprContext): string | null {
  let quasis = (node as unknown as { _tplQuasiRaws?: string[] })._tplQuasiRaws;
  let exprs = (node as unknown as { _tplExprs?: ExprNode[] })._tplExprs;
  if (!Array.isArray(quasis) || !Array.isArray(exprs)) {
    try {
      const re = parseExprToNode(node.raw, "<client-template>", 0) as unknown as {
        kind?: string; litType?: string; _tplQuasiRaws?: string[]; _tplExprs?: ExprNode[];
      };
      if (re && re.kind === "lit" && re.litType === "template") {
        quasis = re._tplQuasiRaws;
        exprs = re._tplExprs;
      }
    } catch { /* no structure */ }
  }
  if (!Array.isArray(quasis) || !Array.isArray(exprs) || quasis.length !== exprs.length + 1) return null;
  const inner = { ...ctx, _tplSourceRaw: true } as EmitExprContext;
  let out = "`" + quasis[0];
  for (let i = 0; i < exprs.length; i++) {
    out += "${" + emitExpr(exprs[i], inner) + "}" + quasis[i + 1];
  }
  return out + "`";
}

function emitLit(node: LitExpr, ctx: EmitExprContext): string {
  // The `not` keyword (§42 absence value) compiles to null
  if (node.litType === "not") {
    return "null";
  }
  // ss22 #4 — route a SERVER-mode template literal's interpolations through the
  // structured peer-await + cell-rewrite pass (see emitServerTemplateLit). A
  // template with no `${...}` (or any non-template lit) keeps its raw text.
  if (
    node.litType === "template" &&
    ctx.mode === "server" &&
    typeof node.raw === "string" &&
    node.raw.includes("${")
  ) {
    // S462 — the structural emitter first (the text scanner below mis-bounds a
    // quote inside a regex / comment and loses nested-template escapes); the
    // scanner remains only for a node with no recoverable structure.
    const structured = emitTemplateLitStructured(node, ctx);
    if (structured !== null) return structured;
    return emitServerTemplateLit(node.raw, ctx);
  }
  // S462 — a CLIENT-mode template literal whose interpolation reads a cell
  // (`` `x ${@n}` ``) used to take the raw path below and ship the bare `@n`
  // (invalid JS → E-CODEGEN-INVALID-LOGIC) in every client function body and
  // handler statement list (g-client-template-interpolation-lowering-needs-a-
  // structural-emitter). It is now emitted from the PARSED template — quasi SOURCE
  // text + each `${…}` as an ExprNode — never by re-scanning template text.
  // Gated on an `@` in the source: a template with no cell read keeps its raw bytes.
  // S470 (s470-unit-variant-tag-read) — or a `.variant` read in it: the raw bytes
  // would keep the plain member read, which is `undefined` on a unit variant
  // (emitMember lowers it to the tag read only when the read is emitted from the tree).
  if (
    node.litType === "template" &&
    ctx.mode !== "server" &&
    typeof node.raw === "string" &&
    node.raw.includes("${") &&
    (node.raw.includes("@") || /\.\s*variant\b/.test(node.raw))
  ) {
    const structured = emitTemplateLitStructured(node, ctx);
    if (structured !== null) return structured;
  }
  // S491 (§45.1, §45.4) — any other client template keeps its source text, and that text
  // held scrml's `==`, which JavaScript runs as its coercing `==` (`"1" == 1` true, two
  // equal structs unequal): g-impl1-client-template-slot-equality-is-js-loose-s491. Lower
  // each `==` / `!=` node of the text; everything else in it, grouping parentheses
  // included, stays byte for byte. `raw` is text acorn has parsed (esTreeToExprNode).
  // `absentEqual`: `null` and `undefined` are both `not` (§42.9) and stay equal in a slot.
  if (
    node.litType === "template" &&
    ctx.mode !== "server" &&
    typeof node.raw === "string" &&
    node.raw.includes("${")
  ) {
    return lowerEqualityOps(node.raw, { onUnparsed: "keep", absentEqual: true });
  }
  // Inside a structurally-emitted template, a nested no-interpolation template
  // keeps its SOURCE text (`raw` is rebuilt from the cooked value and loses `\${`).
  if (node.litType === "template" && (ctx as { _tplSourceRaw?: boolean })._tplSourceRaw) {
    const src = (node as unknown as { _tplSourceRaw?: string })._tplSourceRaw;
    if (typeof src === "string") return src;
  }
  // Use raw source text to preserve exact formatting (string quotes, number format, etc.)
  return node.raw;
}

// ---------------------------------------------------------------------------
// Compound primary nodes
// ---------------------------------------------------------------------------

function emitArray(node: ArrayExpr, ctx: EmitExprContext): string {
  const elems = node.elements.map(el => emitExpr(el, ctx));
  return `[${elems.join(", ")}]`;
}

function emitObject(node: ObjectExpr, ctx: EmitExprContext): string {
  const props = node.props.map(p => emitProp(p, ctx));
  return `{${props.join(", ")}}`;
}

// A non-computed object-literal key parsed from source (e.g. `{ "content-type": v }`)
// arrives here as a bare string with its source quotes stripped. It may be emitted
// unquoted ONLY when it is a valid JS IdentifierName or a non-negative integer index;
// any other key (a hyphen, a space, a leading digit) must be re-quoted or the output
// is invalid JS — `{content-type: v}` is a SyntaxError. Surfaced by adopter #471: a
// `handle()` body building `new Response(body, { headers: { "content-type": … } })`
// fired E-CODEGEN-INVALID-LOGIC. Valid-identifier / integer keys are unchanged (still
// bare), so this only ever ADDS quotes to keys that previously emitted invalid JS.
const BARE_OBJECT_KEY = /^(?:[A-Za-z_$][A-Za-z0-9_$]*|0|[1-9][0-9]*)$/;
function emitObjectKey(key: string): string {
  return BARE_OBJECT_KEY.test(key) ? key : JSON.stringify(key);
}

function emitProp(prop: ObjectProp, ctx: EmitExprContext): string {
  switch (prop.kind) {
    case "prop": {
      // S470 (review H1) — a computed key is an ordinary expression even inside a pattern.
      const keyExpr = (k: ExprNode): string => {
        const saved = _variantPlaceDepth;
        _variantPlaceDepth = 0;
        try { return emitExpr(k, ctx); } finally { _variantPlaceDepth = saved; }
      };
      const key = prop.computed
        ? `[${typeof prop.key === "string" ? JSON.stringify(prop.key) : keyExpr(prop.key)}]`
        : typeof prop.key === "string" ? emitObjectKey(prop.key) : emitExpr(prop.key, ctx);
      const val = emitExpr(prop.value, ctx);
      return `${key}: ${val}`;
    }
    case "shorthand": {
      // `{ x }` is `{ x: x }` — the value is an identifier READ and lowers through
      // emitIdent like any other (S469 re-review of #1451: the bare-name return
      // skipped emitIdent, so a server `{ session }` slipped past E-SESSION-VALUE and
      // emitted a bare `session` → ReferenceError at request time; the longhand was
      // refused). A name emitIdent leaves unchanged keeps the shorthand.
      // `{ @x }` has no meaning (§6.1.2 — `@x` is an access, not a name): refused at
      // the front end (E-OBJECT-SHORTHAND-CELL, gauntlet-phase1-checks.js); this is
      // the backstop for a tree that reaches codegen anyway — never lowered.
      if (isCellShorthandName(prop.name)) {
        const cgErr = new CGError(OBJECT_SHORTHAND_CELL, objectShorthandCellMessage(prop.name), prop.span as never, "error");
        // api.js drops this backstop report when the front end refused the same `{ @x }` in the file
        (cgErr as unknown as { cellName: string }).cellName = prop.name;
        recordRefusedLowering(cgErr, prop as never);
        return `${JSON.stringify(prop.name)}: undefined /* E-OBJECT-SHORTHAND-CELL */`;
      }
      const val = emitIdent({ kind: "ident", name: prop.name, span: prop.span } as IdentExpr, ctx);
      return val === prop.name ? prop.name : `${emitObjectKey(prop.name)}: ${val}`;
    }
    case "spread":
      return `...${emitExpr(prop.argument, ctx)}`;
  }
}

function emitSpread(node: SpreadExpr, ctx: EmitExprContext): string {
  return `...${emitExpr(node.argument, ctx)}`;
}

/**
 * §59.3 (D4) — Lower a `map-lit` ExprNode to the runtime constructor.
 *
 *   [:]                → _scrml_map_from_entries([], false)            (empty map)
 *   ["a": 1, "b": 2]   → _scrml_map_from_entries([["a", 1], ["b", 2]], false)
 *
 * The runtime `_scrml_map_from_entries(pairs, ordered)` (runtime-template.js)
 * takes an array of `[key, value]` 2-element arrays + an `ordered` flag, and
 * applies last-wins on duplicate keys (§59.3) via `_scrml_value_canonical`
 * key-canonicalization. This REPLACES `emitStringFromTree`'s source-text
 * round-trip (`[k: v]`, which is NOT valid JS) at the JS-emit site.
 *
 * `ordered` is `false` here: `@ordered` is a TYPE affix on the cell, not on the
 * literal, and codegen has no annotation context at the literal site. A fresh
 * literal builds an unordered map; the cell's order semantics on subsequent
 * reassignment ride the clone's `ordered` flag (an `@ordered` cell initialized
 * with a literal is a documented v1 gap — see progress-d4.md).
 *
 * v1 struct/enum-key scope-cut (§59.3 M-cut): the runtime hashes ANY §45-
 * comparable key (`_scrml_value_canonical` walks structs/enums), so a struct-key
 * literal lowers correctly here. The `W-MAP-STRUCT-KEY-LITERAL` Info notice
 * (fired at parse by D2a) names the `.insert` form as the recommended v1 shape,
 * but we EMIT the literal rather than fail it — the notice is advisory, the
 * runtime handles it, and failing valid hashable keys would be a regression.
 */
function emitMapLit(node: MapLitExpr, ctx: EmitExprContext): string {
  // §59.8 (S169) — the OUTERMOST literal rides the target cell's ordered-ness,
  // threaded via the transient `emitMapLitOrdered` flag. The flag is consumed
  // here and CLEARED for the recursion into entry keys/values so a NESTED
  // map-VALUE literal (`["outer": ["a": 1]]`) stays unordered — per-value
  // `@ordered` is a separate known v1 gap (codegen has no per-value annotation).
  const ordered = ctx.emitMapLitOrdered === true;
  if (node.entries.length === 0) {
    return `_scrml_map_from_entries([], ${ordered})`;
  }
  const inner: EmitExprContext = { ...ctx, emitMapLitOrdered: false };
  const pairs = node.entries
    .map(e => `[${emitExpr(e.key, inner)}, ${emitExpr(e.value, inner)}]`)
    .join(", ");
  return `_scrml_map_from_entries([${pairs}], ${ordered})`;
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

function emitUnary(node: UnaryExpr, ctx: EmitExprContext): string {
  // §6.3 / §6.6.18 — `++` / `--` / `delete` on a FIELD or INDEX of a reactive
  // cell (`@o.n++`, `--@rows[i].qty`, `delete @o.tmp`) writes the cell's value in
  // place; notify the cell as a field assignment does (emitAssign).
  if (node.op === "++" || node.op === "--" || node.op === "delete") {
    const fieldCell = reactiveFieldWriteCell(node.argument, ctx);
    if (fieldCell !== null) return wrapReactiveNotify(fieldCell, emitUnaryPlain(node, ctx));
  }
  return emitUnaryPlain(node, ctx);
}

function emitUnaryPlain(node: UnaryExpr, ctx: EmitExprContext): string {
  // W14-BB: postfix `@x++` / `@x--` on a reactive var must lower to the
  // canonical setter form (SPEC §6.1.2 + §5.2.3 line 1385). The naive
  // emission `_scrml_reactive_get("x")++` is invalid JS — `++` cannot be
  // applied to the return value of a call expression. Mirrors the compound-
  // assign branch in emitAssign (lines 736-741) and `rewriteReactiveAssign`'s
  // string-pipeline lowering (rewrite.ts:1855).
  //
  // SCOPE LIMITATION (matches rewrite.ts:1813-1821): the lowering returns
  // the NEW value, not the postfix-old value. For statement-position uses
  // (the only form scrml SPEC enumerates for `@x++`) the difference is
  // invisible. Value-position postfix on `@x` is vanishingly rare and the
  // precise fix would require an IIFE wrapper. Filed inline for revisit.
  if (!node.prefix && (node.op === "++" || node.op === "--")) {
    const target = node.argument;
    if (target.kind === "ident" && typeof target.name === "string" && target.name.startsWith("@")) {
      const bare = target.name.slice(1);
      // B1 use-site provenance marker (no-op unless sourceMap mode).
      const _m = srcmapMark(node.span, bare);
      if (ctx.mode === "server") {
        // Server boundary: @x is `_scrml_body["x"]` (a plain assignment lvalue).
        // Postfix on a member expression IS valid JS, so emit as-is.
        // §6.6.9 (S449 review F4) — never the request body for an ambient `@session`.
        if (isServerAmbientSession(bare)) return `${_m}${refuseServerAmbientSession("emit-expr update", node.span)}${node.op}`;
        // S462 (§19.9.9.7) — a CPS "cells" batch records the write for the response.
        if (ctx.serverCellWrites) return `${_m}(_scrml_written["${bare}"] = true, _scrml_body["${bare}"]${node.op})`;
        return `${_m}_scrml_body["${bare}"]${node.op}`;
      }
      const sign = node.op === "++" ? "+" : "-";
      const getter = ctx.derivedNames?.has(bare)
        ? `_scrml_derived_get("${bare}")`
        : `_scrml_reactive_get("${bare}")`;
      return `${_m}_scrml_reactive_set("${bare}", ${getter} ${sign} 1)`;
    }
  }
  // S462 (§19.9.9.7) — prefix `++@x` / `--@x` in a CPS "cells" server batch:
  // record the write for the response, keep the prefix value.
  if (
    node.prefix && (node.op === "++" || node.op === "--") && ctx.mode === "server" && ctx.serverCellWrites &&
    node.argument.kind === "ident" && typeof node.argument.name === "string" && node.argument.name.startsWith("@") &&
    !isServerAmbientSession(node.argument.name.slice(1))
  ) {
    const bare = node.argument.name.slice(1);
    return `${srcmapMark(node.span, bare)}(_scrml_written["${bare}"] = true, ${node.op}_scrml_body["${bare}"])`;
  }
  // `++x.variant` / `delete x.variant` write a place, not a tag read (emitPlace).
  let arg = (node.op === "++" || node.op === "--" || node.op === "delete") ? emitPlace(node.argument, ctx) : emitExpr(node.argument, ctx);
  // §13.2 server Promise trap (S462 Q20) — `!` tests its operand.
  if (node.op === "!") arg = trapBooleanOperand(node.argument, arg, ctx);
  if (node.prefix) {
    // g-unary-of-additive-arg (HIGH) — a prefix unary applied to a LOOSER-binding
    // argument must re-wrap it in grouping parens. Acorn discards the source
    // ParenthesizedExpression (no `preserveParens`), so `-(2 + 3)` parsed to
    // `Unary(-, Binary(+, 2, 3))` and the flat printer re-serialized it as
    // `-2 + 3` = `(-2) + 3` = 1 — a SILENT wrong-value miscompile (should be -5;
    // green compile, `node --check` clean — the worst class). `-(2 - 3)` →
    // `-2 - 3` = -5 (should be 1) is the same bug. The prefix unary binds TIGHTER
    // than EVERY binary operator (additive, multiplicative, relational, shift,
    // bitwise, logical, `**`) and the loose `?:` / assign / arrow forms, so the
    // mis-association hits ALL prefix unaries — `!(a * b)`, `~(a + b)`,
    // `typeof (a || b)`, `-(a ? b : c)`, … all mis-print without the wrap.
    // GENERALIZES the ss50 `**`-only special case (`-(2 ** 3)` stayed a LOUD
    // E-CODEGEN-INVALID-LOGIC, the rest were silent) via unaryArgNeedsParens. It is
    // the OPERAND-side sibling of the ss21 binaryOperandNeedsParens left-operand
    // guard (`(-2) ** 3`), which it leaves intact. AST-precedence driven, not
    // string-sniffing; a wrapped arg starts with `(`, so the B3 double-sign guard
    // below never mis-fires on it.
    if (unaryArgNeedsParens(node.argument)) {
      arg = `(${arg})`;
    }
    // AWAIT IDEMPOTENCY — an `await` whose operand ALREADY serialized with a
    // leading `await` must not stack a second one (`await await httpGet(…)`).
    // The two awaits come from different owners and neither can see the other:
    // this node is a SOURCE `await` (a user-written `async function` body — §19.9.8
    // forbids it, but the stdlib modules still carry the shape, e.g.
    // `stdlib/oauth/index.scrml` `export async function getUserInfo`), while the
    // inner `await` was injected by a compiler auto-await surface (the client
    // peer-await branch / the stdlib classifier) which sees only the CALL node and
    // has no parent pointer to notice it is already an await operand.
    //
    // `await await p` is not a wrong-VALUE bug (an extra microtask tick, same
    // result), so it ships green through the parse gate and every test — but it is
    // unreadable emitted JS, and readability is a hard output requirement. Caught
    // by an R26 artifact diff of `stdlib/oauth`, NOT by the suite. Textual, but on
    // a form this emitter fully owns: `arg` is our own serialization one line up.
    if (node.op === "await" && /^await\b/.test(arg)) return arg;
    // typeof, void, delete, await need a space before the operand
    const needsSpace = node.op === "typeof" || node.op === "void" ||
                       node.op === "delete" || node.op === "await";
    if (needsSpace) return `${node.op} ${arg}`;
    // B3 (g-double-unary-minus-emit-decrement): a prefix `-`/`+` whose operand
    // SERIALIZES starting with the same sign char would fuse into the `--`/`++`
    // UPDATE operator — `-(-a)` -> `--a` (pre-DECREMENT: wrong value AND a stray
    // mutation), `+(+a)` -> `++a`. Insert ONE space so the two stay distinct
    // unary operators (`- -a`). Minimal blast radius: a space is valid JS and
    // shifts no parens (S215). The `++`/`--` UPDATE operators (node.op is two
    // chars) are excluded by the exact single-char `-`/`+` match; `!!a` / `~~a`
    // are valid JS (no `!!`/`~~` token) and correctly stay fused.
    if ((node.op === "-" || node.op === "+") && arg.charCodeAt(0) === node.op.charCodeAt(0)) {
      return `${node.op} ${arg}`;
    }
    return `${node.op}${arg}`;
  }
  // Postfix: x++, x--
  return `${arg}${node.op}`;
}

/**
 * GITI-012 / fix-server-eq-helper-import:
 *
 * Returns true when an ExprNode is statically known to evaluate to a JS
 * primitive (number, string, boolean, null, undefined). When BOTH operands of
 * a `==`/`!=` are statically primitive, SPEC §45.4 authorizes lowering to
 * `===`/`!==` instead of `_scrml_structural_eq(...)`. This:
 *   - avoids a function-call helper at runtime for the common case (cheaper),
 *   - removes the dependency on `_scrml_structural_eq` being available in the
 *     emit context (the bug: the helper lives in the client runtime; .server.js
 *     never imports or inlines it, so any `==` on primitives in a `server fn`
 *     body crashed with `ReferenceError`).
 *
 * Detection is intentionally conservative — only return true when the value
 * MUST be a primitive at runtime regardless of the operand's static type. When
 * unsure, return false and let the call fall back to the structural helper
 * (the helper itself is correct for primitives — it's just unavailable on the
 * server). The complementary fix in emit-server.ts inlines the helper when
 * any non-shortcut `==`/`!=` survives into server code.
 */
function isStaticallyPrimitive(node: ExprNode): boolean {
  switch (node.kind) {
    case "lit":
      // All LitExpr litTypes are primitive: number, string, template, bool,
      // null, undefined, and `not` (which lowers to null).
      return true;

    case "unary": {
      // Numeric/boolean unary operators always produce primitives.
      // - `!x`, `-x`, `+x`, `~x`, `typeof x`, `void x` → primitive
      // - `delete x` → boolean (primitive)
      // - `await x` → unknown; do NOT shortcut
      // - `++` / `--` → number (primitive), but only valid on lvalue refs
      const u = node as UnaryExpr;
      if (u.op === "await") return false;
      return true;
    }

    case "binary": {
      // Arithmetic, comparison, and logical-with-primitive operands all
      // produce primitives.
      const b = node as BinaryExpr;
      switch (b.op) {
        case "+": case "-": case "*": case "/": case "%": case "**":
        case "<": case "<=": case ">": case ">=":
        case "==": case "!=":
        case "&": case "|": case "^": case "<<": case ">>": case ">>>":
        case "in": case "instanceof":
        case "is": case "is-not": case "is-some": case "is-not-not":
          return true;
        case "&&": case "||": case "??":
          // Short-circuit ops return one of their operands — primitive only
          // if both sides are statically primitive.
          return isStaticallyPrimitive(b.left) && isStaticallyPrimitive(b.right);
        default:
          return false;
      }
    }

    case "ternary": {
      // `cond ? a : b` is primitive iff both branches are primitive.
      return isStaticallyPrimitive(node.consequent) && isStaticallyPrimitive(node.alternate);
    }

    case "member": {
      // Conservative whitelist of well-known primitive-returning property
      // accesses. Don't try to be clever — only catch the obvious cases.
      // (`arr.length`, `str.length` is the case in the GITI-012 reproducer.)
      const m = node as MemberExpr;
      switch (m.property) {
        case "length":           // string.length, array.length, function.length
        case "size":              // Map.size, Set.size — number
        case "byteLength":        // ArrayBuffer.byteLength — number
        case "name":              // function.name — string
          return true;
        default:
          return false;
      }
    }

    // Everything else (ident, array, object, call, lambda, cast, match-expr,
    // sql-ref, input-state-ref, escape-hatch, new, index, spread, assign):
    // either may carry a struct/enum/object value, or we have no static info.
    // Fall through to the structural helper.
    default:
      return false;
  }
}

/**
 * Determine whether the LHS of an `is some` / `is not` / `is not not` predicate
 * needs an extra paren wrap on emission. The emit form for these predicates is
 * `(<lhs> !== null && <lhs> !== undefined)` (or the `=== null || === undefined`
 * absence form). Any LHS whose emitted JS contains binary / ternary / unary
 * operators at the top level would be mis-associated by the `&&` / `||`
 * between the two halves of the absence check, so wrap defensively.
 *
 * Bare idents (`x`, `obj.foo.bar`, `_scrml_reactive_get(...)`), index access
 * (`arr[i]`), call expressions (`f(...)`), and member access through call/
 * index tails do NOT need wrapping — their emitted forms bind tightly enough
 * that `<lhs> !== null` already parses as `(<lhs>) !== null` in JS.
 *
 * Only top-level binary / ternary / assignment / unary nodes require wrapping
 * — for those the emit either lacks outer parens or has operators that bind
 * looser than `!==`.
 */
function needsIsLhsParenWrap(left: ExprNode): boolean {
  switch (left.kind) {
    case "binary":
      // Binary operators all bind looser than `!==` / `===` in JS, so a binary
      // LHS would re-associate without explicit wrapping. (Exception: nested
      // `is-some` / `is-not` BinaryExprs already emit their own outer parens
      // from this very function, so they're already self-bracketed — but we
      // still wrap defensively for readability.)
      return true;
    case "ternary":
    case "assign":
    case "unary":
      // These bind looser than (or interact poorly with) `!==`.
      return true;
    default:
      // ident / lit / array / object / member / index / call / new / lambda /
      // cast / match-expr / sql-ref / input-state-ref / escape-hatch / spread:
      // their emitted forms are already self-contained primaries.
      return false;
  }
}

/**
 * Phase B-2 — Single-evaluation predicate (SPEC §42.2.4 line 18436).
 *
 * For `<lhs> is some` / `is not` / `is not not`, the SPEC mandates the LHS be
 * evaluated EXACTLY ONCE. The simple emit `<lhs> !== null && <lhs> !== undefined`
 * inlines the LHS twice — fine when `<lhs>` is a bare-ident or literal (re-
 * reading is observably free), but incorrect when `<lhs>` has side effects
 * (calls, member access through getters, index access through Proxy traps,
 * binary/ternary/assignment with embedded sub-effects, etc.).
 *
 * Returns true when the LHS is safe to inline twice without observable
 * difference from a single evaluation. The trivial set is intentionally
 * narrow: ONLY bare identifiers and literals. Everything else — including
 * member access (could be a getter) and index access (could be a Proxy trap)
 * — is wrapped in an IIFE for single-evaluation safety. This matches the
 * SPEC's strict "Any side effects of `expr` occur exactly once" requirement.
 *
 * @see emitBinary case "is-some" / "is-not" / "is-not-not" for the IIFE wrap.
 */
function isTrivialIsLhs(left: ExprNode): boolean {
  switch (left.kind) {
    case "ident":
      // Bare names. Re-reading a binding has no observable side effect in JS
      // (except via Proxy/with — which scrml doesn't use). Note: reactive
      // sigils like `@cell` parse as IdentExpr with name="@cell" and lower
      // to a `_scrml_reactive_get(...)` call at emit time — at the AST level
      // they ARE ident-kind, but their emitted form is a CALL with potential
      // side effects (subscription touch). However, _scrml_reactive_get is
      // pure-read by contract (no side effects beyond dependency tracking,
      // which is idempotent), so we still treat `@cell` as trivial. This
      // matches the historical inline emission and keeps output compact for
      // the overwhelmingly common reactive-read shape.
      return true;
    case "lit":
      // Literals are constants; re-reading is a no-op.
      return true;
    default:
      // Everything else (member, index, call, binary, ternary, unary,
      // assign, lambda, new, cast, match-expr, sql-ref, input-state-ref,
      // escape-hatch, array, object, spread) is NON-TRIVIAL and SHALL be
      // wrapped in an IIFE for single-evaluation safety per SPEC §42.2.4.
      return false;
  }
}

// Phase B-2 IIFE local-name convention.
// ---------------------------------------------------------------------------
// `__scrml_is_v` is the local introduced inside the IIFE that wraps a non-
// trivial `is-some` / `is-not` / `is-not-not` LHS. Conventions:
//   * `__scrml_*` prefix — matches the project-wide convention for compiler-
//     generated locals; collides with no documented user-facing symbol
//     (SPEC: identifiers starting with `__scrml_` are reserved).
//   * Stable name (NOT counter-suffixed) — keeps chunk-content-addressed
//     hashes identical for the same source across builds (SPEC §47.5 +
//     §40.9.8 determinism normative).
//   * Local IIFE scope — each `is-some` callsite emits its own `((v) => ...)`,
//     so the same name reused across callsites does NOT collide.
//   * Length is intentionally short to keep output compact while preserving
//     the `__scrml_` prefix collision-shield.
// (Defined in is-predicate-lowering.ts — `IS_OP_IIFE_LOCAL` — with the lowering itself.)

// ---------------------------------------------------------------------------
// g-paren-binary-group-dropped-before-method (ss3, S210) — receiver-paren guard.
//
// Member access (`.`), computed index (`[…]`), call (`(…)`) and `new` all bind
// TIGHTER than every JS operator. A receiver/callee whose top-level form is a
// looser-binding operator (binary, ternary, assignment, unary, arrow) MUST be
// re-wrapped in grouping parens on emission — Acorn discards the source's
// ParenthesizedExpression node (no `preserveParens`), so `(a + b).m()` parsed to
// `MemberExpr{ object: Binary(a + b) }` and the un-guarded printer re-serialized
// it as `a + b.m()` — the method binds to `b` alone, a SILENT precedence
// miscompile (green compile, `node --check` clean). Killed a flogence TF-IDF
// router. This is the receiver-position sibling of Bug W (binary-OPERAND paren
// insertion in emitBinary) and S205 g-emit-string-tree-paren-drop (the
// emitStringFromTree twin). Idents, literals, array/object literals and
// member/call/index/new chains are PRIMARIES (bind tighter-or-equal) and never
// need wrapping; is-op binaries already emit self-bracketed forms so the extra
// wrap is harmless-redundant, never wrong.
function receiverNeedsParens(node: ExprNode): boolean {
  switch (node.kind) {
    case "binary":   // a + b, a && b, a is some — looser than member access
    case "ternary":  // c ? a : b
    case "assign":   // x = y
    case "unary":    // -x, !x, typeof x, await x, x++  (`-x.foo` === `-(x.foo)`)
    case "lambda":   // (x) => y / fn — `(() => f).call()`
      return true;
    default:
      // ident · lit · array · object · member · index · call · new · cast ·
      // match-expr · sql-ref · input-state-ref · escape-hatch · map-lit ·
      // markup-value · reset-expr · spread — primaries or self-bracketed.
      return false;
  }
}

/**
 * Issue #1 (b2bf9959 follow-on, ss19 #8) — does this call node lower to an
 * `await <peer>(...)` form? True iff emitCall's server-fn -> sibling-server-fn
 * peer-call branch (below) fires AND the position is awaitable (`peerAwaitable
 * !== false`). A `peerAwaitable === false` (sync-callback / param-default)
 * position emits a BARE call (a primary), so it is NOT an await form. Used both
 * by emitCall (the lowering decision) and emitReceiver (to wrap the await form
 * in grouping parens when the call is a receiver — without the wrap,
 * `await peer().found` mis-parses as `await (peer().found)`, awaiting the wrong
 * thing → silent-wrong, the receiver-position sibling of the bare-call bug).
 */
/**
 * #284 dispatch-table await — is `node` a DIRECT dispatch call `t[k](...)` /
 * `t.k(...)` whose table `t` is a peer-bearing dispatch object (server mode)?
 * The callee is a member/index expr (NOT a bare ident), so it is invisible to
 * the `serverFnPeerAliasNames` bare-name path; the resolved member is (possibly)
 * an async peer, so a bare emission leaks a Promise. Returns whether the call has
 * this shape — the caller adds the `peerAwaitable` position check (mirrors the
 * bare-peer split). Optional-chained callees are excluded (their own lowering).
 */
function isDispatchPeerCall(node: ExprNode, ctx: EmitExprContext): boolean {
  if (node.kind !== "call") return false;
  const call = node as CallExpr;
  if (call.optional) return false;
  if (ctx.mode !== "server") return false;
  if (ctx.serverFnPeerDispatchObjs == null || ctx.serverFnPeerDispatchObjs.size === 0) return false;
  const callee = call.callee;
  let obj: ExprNode | null = null;
  if (callee.kind === "member" && !(callee as MemberExpr).optional) obj = (callee as MemberExpr).object;
  else if (callee.kind === "index" && !(callee as IndexExpr).optional) obj = (callee as IndexExpr).object;
  if (obj == null || obj.kind !== "ident" || typeof (obj as { name?: unknown }).name !== "string") return false;
  return ctx.serverFnPeerDispatchObjs.has((obj as { name: string }).name);
}

function isAwaitedPeerCall(node: ExprNode, ctx: EmitExprContext): boolean {
  if (node.kind !== "call") return false;
  const call = node as CallExpr;
  // #284 dispatch-table: a member/index callee on a peer-bearing dispatch table
  // is awaited exactly like a bare peer (subject to the same position guard).
  if (isDispatchPeerCall(node, ctx)) return ctx.peerAwaitable !== false;
  if (call.callee.kind !== "ident" || typeof (call.callee as { name?: unknown }).name !== "string") {
    return false;
  }
  const _nm = (call.callee as { name: string }).name;
  const _directPeer =
    ctx.serverFnNames != null &&
    ctx.serverFnNames.has(_nm) &&
    !(ctx.declaredNames != null && ctx.declaredNames.has(_nm));
  // #284 — an indirect-peer alias is a declared local, so the shadow guard does
  // not apply (mirrors the emitCall branch).
  const _aliasPeer = ctx.serverFnPeerAliasNames != null && ctx.serverFnPeerAliasNames.has(_nm);
  return (
    ctx.mode === "server" &&
    (_directPeer || _aliasPeer) &&
    ctx.peerAwaitable !== false
  );
}

/**
 * Issue #26 (P0 auth-bypass) — FILE-SCOPED stdlib async classifier. Set by
 * emit-server at the top of each `generateServerJs` (per-file, from that file's
 * import graph + the MOD exportRegistry). It is the robustness backbone of the
 * SERVER-mode auto-await: the ctx-threaded `asyncCalleeMap`/`asyncExportRegistry`
 * cover the DIRECT decl / bare-expr opts paths, but scrml has MANY expression
 * emit boundaries (if/while/for/match conditions, the SQL `?{}` interpolation
 * text path, nested lambdas) that reconstruct a FRESH `EmitExprContext` and drop
 * threaded fields. A security fix must not depend on threading being complete
 * across every one of those boundaries — a single missed site re-opens the
 * bypass. This module-level classifier survives every reconstruction, so ANY
 * server-mode structured-emit call site consults the same source of truth.
 * OVERWRITTEN at the top of every `generateServerJs` (per file — so it never
 * carries a prior file's map into the next), and only ever consulted under
 * `mode === "server"` (client emission is gated out at the call site regardless).
 */
let _serverAsyncClassifier:
  | {
      calleeMap: Map<string, string>;
      exportRegistry: Map<string, Map<string, { kind: string; category: string; isComponent: boolean; isAsync?: boolean }>>;
      // Issue #26 Finding-2 (S239 adversarial review) — FAIL-CLOSED sink for
      // async-stdlib calls emitted in a NON-awaitable position (`peerAwaitable
      // === false` — a sync `.some`/`.find`/`.filter`/`.map` callback body, a
      // nested lambda, or a parameter default). `await` is illegal there, so the
      // call cannot be auto-awaited; emitting it BARE ships a truthy Promise (an
      // accept-all auth bypass — `hashes.some(h => verifyPassword(pw, h))` makes
      // `if (!any)` never fire). emitCall records each such site here instead of
      // leaking silently; emit-server drains the sink after body emission and
      // raises `E-ASYNC-STDLIB-IN-SYNC-CALLBACK` (mirrors the peer-server-fn
      // `E-SERVER-FN-IN-SYNC-CALLBACK` fail-closed path via `syncPeerCalls`). The
      // sink lives ON the classifier so its lifetime is exactly the classifier's
      // per-file scope: emit-server sets the classifier (with a fresh sink array
      // it retains a reference to) at the top of every `generateServerJs`, so the
      // sink is present in EVERY server-mode position where detection can fire —
      // the same robustness backbone the classifier itself provides for the await.
      syncCallSink?: Array<{ name: string; span: unknown }>;
    }
  | null = null;

/**
 * Issue #26 — install (or clear) the file-scoped stdlib async classifier.
 * emit-server calls this once per `generateServerJs`. Returns the PREVIOUS
 * value so the caller can restore it (defensive re-entrancy hygiene).
 */
export function setServerAsyncClassifier(
  c:
    | {
        calleeMap: Map<string, string>;
        exportRegistry: Map<string, Map<string, { kind: string; category: string; isComponent: boolean; isAsync?: boolean }>>;
        syncCallSink?: Array<{ name: string; span: unknown }>;
      }
    | null,
): typeof _serverAsyncClassifier {
  const prev = _serverAsyncClassifier;
  _serverAsyncClassifier = c;
  return prev;
}

/**
 * Issue #26 (P0 auth-bypass) — does the bare callee `name` resolve to a stdlib
 * `Promise<T>`-returning export? True iff the classifier (ctx-threaded first,
 * else the file-scoped module-level one) maps `name` to a source module AND
 * `isPromiseReturningStdlibFn` confirms that module is under `<repo>/stdlib/`
 * (Q5 carve-out) and the export carries `isAsync: true`. No classifier present
 * (client-mode / test harness) → false (short-circuit). Exported so emit-logic's
 * SQL `?{}` interpolation path can route an async param through the structured
 * `emitExpr` await instead of the textual rewriter.
 */
export function isStdlibAsyncCallee(name: string, ctx: EmitExprContext): boolean {
  const calleeMap = ctx.asyncCalleeMap ?? _serverAsyncClassifier?.calleeMap ?? null;
  const registry = ctx.asyncExportRegistry ?? _serverAsyncClassifier?.exportRegistry ?? null;
  if (!calleeMap || !registry) return false;
  // S465 — the server map's cross-module async facts (`asyncImportedLocals`) are a
  // SERVER fact. The module-level classifier installed by `generateServerJs` stays
  // set across files, so client-mode emission can fall back to a server map here:
  // keep client mode on the stdlib-only half (its own seeds / peer sets await user
  // `.scrml` imports).
  return ctx.mode === "server"
    ? isPromiseReturningImportedCallee(name, calleeMap, registry)
    : isPromiseReturningStdlibImportedCallee(name, calleeMap, registry);
}

/**
 * §13.2 server Promise trap (S462 Q20, ruling "q20 yes.") — the fail-CLOSED
 * backstop under the auto-await classifier.
 *
 * In SERVER code, a boolean-test position whose operand is a direct call to a
 * `scrml:` standard-library import — an `if` / `while` / `do-while` / C-style
 * `for` condition, the operand of `!`, an operand of `&&` / `||`, a ternary
 * condition — is emitted as `_scrml_assert_settled(<operand>)`. The helper
 * (`SERVER_ASSERT_SETTLED_HELPER`, emit-server) returns a settled value
 * unchanged and THROWS on a Promise, so the route answers the fixed 500 of its
 * error path. Every Promise is truthy: without the trap a classifier miss (S462:
 * an aliased import, a sync-declared async shim, an optional call) passes the
 * test for every input — the accept-all-passwords bypass.
 *
 * The operand test is STRUCTURAL and deliberately NOT gated on the export being
 * async: a call the classifier wrongly believes sync is exactly the call to
 * catch. Identity is by the IMPORTED name (aliases, user re-exports of a stdlib
 * name — `isStdlibImportedCallee`), and a callee shadowed by a local binding is
 * not the import. Stated limit (with the ruling): a result stored in a variable
 * and tested later is not covered.
 *
 * Active only while `generateServerJs` emits (it installs the file's import map
 * here and injects the helper on use), and only under `mode === "server"`, so no
 * client bundle — and no other emitter that happens to run in server mode — ever
 * references the helper.
 */
let _serverPromiseTrap:
  | { calleeMap: Map<string, string>; exportRegistry: Map<string, Map<string, object>> | null }
  | null = null;

/** Install (or clear) the file-scoped server Promise trap. Returns the previous value. */
export function setServerPromiseTrap(t: typeof _serverPromiseTrap): typeof _serverPromiseTrap {
  const prev = _serverPromiseTrap;
  _serverPromiseTrap = t;
  return prev;
}

/** The server Promise trap's runtime helper name (emit-server injects it on use). */
export const ASSERT_SETTLED_FN = "_scrml_assert_settled";

/** Is `node` a boolean-test operand the server Promise trap wraps? */
function isServerPromiseTrapOperand(node: ExprNode | null | undefined, ctx: EmitExprContext): boolean {
  if (!_serverPromiseTrap || ctx.mode !== "server" || !node || node.kind !== "call") return false;
  const callee = (node as CallExpr).callee as { kind?: string; name?: unknown };
  if (!callee || callee.kind !== "ident" || typeof callee.name !== "string") return false;
  if (ctx.declaredNames != null && ctx.declaredNames.has(callee.name)) return false;
  const calleeMap = ctx.asyncCalleeMap ?? _serverPromiseTrap.calleeMap;
  const registry = ctx.asyncExportRegistry ?? _serverPromiseTrap.exportRegistry;
  return isStdlibImportedCallee(callee.name, calleeMap, registry);
}

/** Wrap an emitted boolean-test operand in the server Promise trap when it qualifies. */
function trapBooleanOperand(node: ExprNode | null | undefined, emitted: string, ctx: EmitExprContext): string {
  return isServerPromiseTrapOperand(node, ctx) ? `${ASSERT_SETTLED_FN}(${emitted})` : emitted;
}

/**
 * `emitExprField` for a statement CONDITION (`if` / `while` / `do-while` / C-style
 * `for`): the condition is a boolean-test position, so a direct `scrml:` stdlib
 * call there is trapped (S462 Q20).
 */
export function emitConditionField(exprNode: ExprNode | null | undefined, fallbackStr: string, ctx: EmitExprContext): string {
  return trapBooleanOperand(exprNode, emitExprField(exprNode, fallbackStr, ctx), ctx);
}

/**
 * Limb 1 (dpa-023) — project an `EmitExprContext` onto the `AsyncNameFacts` the one
 * async-name provider consumes.
 *
 * MODE SELECTION LIVES HERE, and only here. The provider's rule is mode-free; what
 * is mode-dependent is which SETS exist:
 *   - `clientAsyncFnNames` is the transitively-async LOCAL peer set, and it is a
 *     client-emission concept. In server mode the local peer set IS `serverFnNames`
 *     (emit-tool.ts:426/636 literally pass `serverFnNames: asyncFnNames`), so a
 *     second term there would be redundant, and reading a stray client set in a
 *     server ctx would be a silent widening.
 *   - `serverFnNames` is read in BOTH modes — see `isServerBoundaryCallee`.
 * `isStdlibAsync` is a closure rather than the `(calleeMap, exportRegistry)` pair
 * because `isStdlibAsyncCallee` carries a module-level classifier fallback that the
 * drain paths do not install.
 */
export function asyncNameFactsOf(ctx: EmitExprContext): AsyncNameFacts {
  return {
    declaredNames: ctx.declaredNames ?? null,
    asyncFnNames: ctx.mode === "client" ? (ctx.clientAsyncFnNames ?? null) : null,
    serverFnNames: ctx.serverFnNames ?? null,
    isStdlibAsync: (nm) => isStdlibAsyncCallee(nm, ctx),
  };
}

/**
 * Phase-2 colorless-async — is the bare callee `name` async in THIS context?
 *
 * Limb 1 (dpa-023) — this used to hand-write the rule as four disjuncts, one of
 * which (the U1 F2 client server-fn line) had to be added later precisely because
 * the hand-written form is easy to get incomplete. The rule now lives once, in
 * `isAsyncCalleeName`; this is the projection from `ctx` and nothing else. The
 * old server/client `serverFnNames` pair collapses to the provider's single
 * mode-free term — `mode` is a closed two-member union, so that union is exact.
 *
 * Fed to `callbackReachesAsync` so the combinator lowering only fires on a
 * genuinely-async callback.
 */
function combinatorIsAsyncName(name: string, ctx: EmitExprContext): boolean {
  return isAsyncCalleeName(name, asyncNameFactsOf(ctx));
}

/**
 * s440 — WHY an (unshadowed) outer name is async, for diagnostic-code selection: a
 * server-boundary fn is `server` (E-SERVER-FN-IN-SYNC-CALLBACK); a stdlib export or
 * a transitively-async local peer is `stdlib` (E-ASYNC-STDLIB-IN-SYNC-CALLBACK).
 */
function outerAsyncRootOf(name: string, ctx: EmitExprContext): AsyncRoot {
  return isServerBoundaryCallee(name, asyncNameFactsOf(ctx))
    ? { kind: "server", via: name }
    : { kind: "stdlib", via: name };
}

/**
 * s440 — record an async call site the compiler emitted BARE because `await` is not
 * legal where it sits (or because the consuming call is not one it can await). The
 * site carries the root of the callee's asyncness so the drain names the right code,
 * and a span with a REAL line/col (expression spans are a `1:1` placeholder — the
 * enclosing statement's span stands in). Server mode drains `syncPeerCalls` in
 * emit-server; client mode drains it in emit-functions (and the structural
 * `collectNonAwaitableAsyncCalls` backstop catches the same sites where no sink is
 * threaded).
 */
function recordAsyncSyncCallSite(
  name: string,
  root: AsyncRoot | null,
  span: unknown,
  ctx: EmitExprContext,
): void {
  if (!ctx.syncPeerCalls) return;
  const site = {
    name,
    span: anchorDiagnosticSpan(span, ctx.stmtSpan),
    ...(root ? { rootKind: root.kind, via: root.via } : {}),
  };
  ctx.syncPeerCalls.push(site);
}

/**
 * Issue #26 — does this call node lower to an `await <stdlibAsync>(...)` form?
 * Mirror of `isAwaitedPeerCall` for the stdlib-import surface: SERVER-mode +
 * an awaitable position (`peerAwaitable !== false`) + an unshadowed ident whose
 * callee resolves to a stdlib Promise export. Used by `emitReceiver` so an
 * awaited stdlib call used as a receiver (`(await crypto.hmac(...)).x`) is
 * paren-wrapped — `await` is an await-expression (unary precedence), looser than
 * member/index/call, so an unwrapped `await f().field` awaits the wrong thing.
 */
function isAwaitedStdlibAsyncCall(node: ExprNode, ctx: EmitExprContext): boolean {
  if (node.kind !== "call") return false;
  const call = node as CallExpr;
  // An optional call is awaited like a plain one (S462 P0 F1), so it is
  // paren-wrapped as a receiver like one.
  return (
    ctx.mode === "server" &&
    call.callee.kind === "ident" &&
    typeof (call.callee as { name?: unknown }).name === "string" &&
    !(ctx.declaredNames != null && ctx.declaredNames.has((call.callee as { name: string }).name)) &&
    ctx.peerAwaitable !== false &&
    isStdlibAsyncCallee((call.callee as { name: string }).name, ctx)
  );
}

/**
 * Seam-A Gap 2 (GITI-037) — mirror of `isAwaitedPeerCall` for the CLIENT
 * transitively-async peer surface: a `await middle(...)` used as a receiver
 * (`middle(cfg).count`) must be paren-wrapped `(await middle(...)).count` for the
 * same await-vs-member precedence reason (unwrapped `await f(x).field` awaits the
 * wrong thing → `await undefined`).
 */
function isAwaitedClientAsyncCall(node: ExprNode, ctx: EmitExprContext): boolean {
  if (node.kind !== "call") return false;
  const call = node as CallExpr;
  return (
    ctx.mode === "client" &&
    call.callee.kind === "ident" &&
    typeof (call.callee as { name?: unknown }).name === "string" &&
    ctx.clientAsyncFnNames != null &&
    ctx.clientAsyncFnNames.has((call.callee as { name: string }).name) &&
    !(ctx.declaredNames != null && ctx.declaredNames.has((call.callee as { name: string }).name)) &&
    ctx.peerAwaitable !== false
  );
}

/**
 * U1 (dpa-020) — is this a CLIENT-mode call to a SERVER-boundary function?
 *
 * The shared gate for the client server-fn auto-await. `emitCall` consumes it to
 * decide the `await` (honouring `peerAwaitable` itself, so it can fail closed);
 * `isAwaitedClientServerFnCall` adds the position check for `emitReceiver`. ONE
 * predicate, two consumers — the lowering and the receiver wrap cannot drift.
 *
 * §13.2 is POSITION-INVARIANT: `await` belongs at EVERY server-call site. At emit
 * time the callee is still the user's name (`loadRows`); `emit-client.ts`'s
 * whole-buffer `post-fn-name-mangle` rewrites it to the fetch stub
 * (`_scrml_fetch_loadRows_4`) AFTER every emitter has run. So this branch must key
 * on the SOURCE name via `ctx.serverFnNames`, not on the emitted stub name.
 *
 * ── The `clientAsyncBody` gate is what makes this safe ──────────────────────────
 * A stranded `await` in a non-async host is a WHOLE-BUNDLE SyntaxError, so the
 * branch fires ONLY inside a host the compiler has already coloured `async`.
 * That gate is not an independent judgement — it is the SAME structural callee
 * walk that decides the `async` keyword:
 *
 *   emit-functions.ts `_fnIsAsync` = `_clientAsyncFnNames.has(name)`
 *     ← computeAsyncFnNames(..., _serverFnNames)      (emit-library-shared.ts)
 *     ← `callsServerFn(callees)` seeds a client fn that structurally calls a
 *        server fn as async
 *     ← `collectCalleeIdents(fn.body, …)`
 *
 * and `clientAsyncBody` is threaded from that same `_fnIsAsync`. So:
 *   walk SEES the server callee  → host is `async`  AND this branch may fire;
 *   walk MISSES the server callee → host is sync    AND this branch cannot fire.
 * The gate can only ever SUPPRESS an await (status quo, the pre-existing silent
 * bug), never STRAND one. A shape the structural walk cannot see therefore
 * degrades to today's behaviour instead of breaking the bundle.
 *
 * Not gated on `clientAsyncFnNames`: server fns are deliberately excluded from
 * that set (`computeAsyncFnNames` uses `serverFnNames` as a seed TRIGGER and does
 * not add it to the result).
 *
 * ── Limb 1 (dpa-023) — WHY THIS IS NOT ROUTED THROUGH `isAsyncCalleeName` ───────
 * This predicate asks an IDENTITY question ("is this call a client→server RPC?"),
 * not an ASYNCNESS one. The two are not interchangeable: `emitCall` dispatches the
 * three async surfaces to three DIFFERENT branches, in order — client async peer
 * (:~3206), then THIS one, then the stdlib-async callee (:~3298). Widening this
 * predicate to the full async provider would capture a stdlib async callee here
 * and route it away from its own branch and its own fail-closed sink. So it shares
 * the provider's shadow-aware SERVER-FN MEMBERSHIP component
 * (`isServerBoundaryCallee`) — the fact — and keeps its own mode/position gates.
 * That is what makes "the emitter says async" and "the drain says async" one
 * decision instead of two look-alike ones.
 */
function isClientServerFnCall(node: ExprNode, ctx: EmitExprContext): boolean {
  if (node.kind !== "call") return false;
  const call = node as CallExpr;
  if (call.optional) return false;
  if (ctx.mode !== "client") return false;
  // Host-async gate — see the derivation above.
  if (ctx.clientAsyncBody !== true) return false;
  if (call.callee.kind !== "ident" || typeof (call.callee as { name?: unknown }).name !== "string") {
    return false;
  }
  // Shared with the async provider: server-fn membership + the `declaredNames`
  // shadow rule (a local of the same name IS the local, not an RPC) are decided in
  // ONE place, so this call site and the fail-closed drain cannot drift on them.
  return isServerBoundaryCallee((call.callee as { name: string }).name, asyncNameFactsOf(ctx));
}

/**
 * U1 (dpa-020) — mirror of `isAwaitedPeerCall` for the CLIENT server-fn surface.
 * A server call used as a RECEIVER (`loadRows().length`) must be paren-wrapped
 * `(await loadRows()).length`: `await` is an await-expression (unary precedence),
 * LOOSER than member/index/call, so an unwrapped `await loadRows().length` reads
 * `.length` off the pending Promise FIRST and awaits `undefined` — the exact
 * silent-wrong shape §13.2 exists to prevent.
 */
function isAwaitedClientServerFnCall(node: ExprNode, ctx: EmitExprContext): boolean {
  return isClientServerFnCall(node, ctx) && ctx.peerAwaitable !== false;
}

/**
 * Phase-2 colorless-async (F1 — S239 review) — does this call node lower to an
 * `await _scrml_<method>Async(...)` combinator form? Mirror of `isAwaitedPeerCall`
 * for the combinator surface: it must satisfy the EXACT gate `emitCall`'s
 * combinator interception uses AND be in an awaitable position (`peerAwaitable !==
 * false`, so `emitCall` actually prefixes `await`). Used by `emitReceiver` so a
 * combinator in receiver position is paren-wrapped `(await _scrml_<m>Async(...)).x`
 * — `await` is an await-expression (unary precedence), LOOSER than member/index/
 * call, so an unwrapped `await _scrml_filterAsync(...).length` mis-parses as
 * `await (promise.length)` → `await undefined` (silent-wrong) / a `.join()` crash.
 */
function isAwaitedCombinatorCall(node: ExprNode, ctx: EmitExprContext): boolean {
  if (node.kind !== "call") return false;
  const call = node as CallExpr;
  if (call.callee.kind !== "member" || (call.callee as MemberExpr).optional) return false;
  const prop = (call.callee as MemberExpr).property;
  if (typeof prop !== "string" || !ASYNC_COMBINATOR_METHODS.has(prop)) return false;
  if (call.args.length < 1) return false;
  // A non-awaitable position emits the combinator BARE (and fails closed) — not an
  // await form, so no receiver wrap.
  if (ctx.peerAwaitable === false) return false;
  const obj = (call.callee as MemberExpr).object;
  const isMapSetReceiver =
    mapSetLoweringBoundaryOk(obj, ctx) &&
    (mapCellBareName(obj, ctx) !== null || setCellBareName(obj, ctx) !== null);
  if (isMapSetReceiver) return false;
  return callbackReachesAsync(call.args[0], (nm) => combinatorIsAsyncName(nm, ctx));
}

function emitReceiver(node: ExprNode, ctx: EmitExprContext): string {
  const s = emitExpr(node, ctx);
  // An awaited peer call (`await peer(...)`) is an await-expression (unary
  // precedence) — looser than member/index/call/new — so as a receiver it MUST
  // be wrapped: `(await peer(...)).field`. receiverNeedsParens treats a plain
  // call as a primary (correct pre-await), so this case needs its own guard.
  // Issue #26 — the awaited stdlib-async call (`await verifyPassword(...)`)
  // needs the identical wrap for the same precedence reason. Seam-A Gap 2 — the
  // CLIENT transitively-async peer form (`await middle(...)`) needs it too.
  // Phase-2 F1 — the awaited COMBINATOR form (`await _scrml_<m>Async(...)`) needs
  // the SAME wrap, else `hs.filter(cb).length` → `await (promise.length)`.
  // U1 (dpa-020) — the CLIENT SERVER-FN form (`await loadRows()`) needs it too,
  // else `loadRows().length` → `await (promise.length)` → `await undefined`.
  if (
    isAwaitedPeerCall(node, ctx) ||
    isAwaitedStdlibAsyncCall(node, ctx) ||
    isAwaitedClientAsyncCall(node, ctx) ||
    isAwaitedClientServerFnCall(node, ctx) ||
    isAwaitedCombinatorCall(node, ctx) ||
    // S470 fix round 1 — the awaited host `fetch` through the global object.
    (node.kind === "call" && ctx.peerAwaitable !== false && hostPromiseMemberOf((node as CallExpr).callee) !== null &&
      ((ctx.mode === "client" && ctx.clientAsyncFnNames != null && ctx.clientAsyncFnNames.has(HOST_FETCH_MEMBER)) ||
        (ctx.mode === "server" && (isStdlibAsyncCallee(HOST_FETCH_MEMBER, ctx) || (ctx.serverFnNames != null && ctx.serverFnNames.has(HOST_FETCH_MEMBER)))))) ||
    // s440 — an awaited NESTED async helper (`inner(x).ok` → `(await inner(x)).ok`).
    (node.kind === "call" && localCalleeOf(node)?.async === true && ctx.peerAwaitable !== false)
  ) return `(${s})`;
  return receiverNeedsParens(node) ? `(${s})` : s;
}

// ---------------------------------------------------------------------------
// Bug W — precedence-aware paren insertion for the flat binary printer.
//
// Acorn parses `(2 + 3) * 4` into the structurally-correct tree
// `Binary(*, Binary(+, 2, 3), 4)` but does NOT retain ParenthesizedExpression
// nodes (no `preserveParens`). The `default` branch of `emitBinary` historically
// concatenated `left op right` with no precedence guard, so the correct tree
// printed as the precedence-WRONG flat JS `2 + 3 * 4` (14, not 20) — a silent
// correctness bug with no diagnostic.
//
// The fix re-inserts parens around a child operand when the child binds looser
// than (or, for associativity reasons, equal-and-wrong-side relative to) the
// parent operator — exactly the parens Acorn discarded.
//
// JS multiplicative/additive/etc. precedence tiers (higher binds tighter),
// mirroring the MDN operator-precedence table. Only the ops that reach the
// `default` (flat) branch of emitBinary are consulted as PARENT ops; but the
// table covers every BinaryExpr op so child lookups never miss.
// ---------------------------------------------------------------------------
const BINARY_PRECEDENCE: Record<BinaryExpr["op"], number> = {
  "**": 14,
  "*": 13, "/": 13, "%": 13,
  "+": 12, "-": 12,
  "<<": 11, ">>": 11, ">>>": 11,
  "<": 10, "<=": 10, ">": 10, ">=": 10, "in": 10, "instanceof": 10,
  // §45 equality lowers to a self-bracketed form / helper call, so it never
  // reaches the flat branch; emitStrictEquality reads this tier for its operands. JS `==`/`!=`/`===`/`!==` sit at tier 9.
  "==": 9, "!=": 9,
  "&": 8,
  "^": 7,
  "|": 6,
  "&&": 5,
  "||": 4, "??": 4,
  // §42/§43 presence + enum-membership ops emit their own outer parens / IIFE,
  // so they are self-bracketed as children and never need a precedence wrap.
  // Assign them the lowest tier defensively (they are never used as a PARENT op
  // in the flat branch).
  "is": 3, "is-not": 3, "is-some": 3, "is-not-not": 3,
};

// `**` is the only right-associative binary operator in JS.
const RIGHT_ASSOCIATIVE: ReadonlySet<BinaryExpr["op"]> = new Set(["**"]);

// Prefix unary operators (`-`, `+`, `~`, `!`, `typeof`, `void`, `delete`,
// `await`) bind TIGHTER than every binary operator in the table above —
// INCLUDING `**` (14) — and far tighter than the loose compound forms
// (`?:` / assignment / arrow). On this internal precedence scale that places
// the prefix unary one tier above `**`, so EVERY binary (and every loose
// compound) is a looser-binding argument that needs a paren wrap. Used by
// unaryArgNeedsParens / emitUnary.
const UNARY_PRECEDENCE = 15;

/**
 * A binary CHILD operand emits its own outer brackets when its operator is one
 * of the special-cased forms in emitBinary (equality → `(a === b)` /
 * `_scrml_structural_eq(...)`; `is`/`is-*` → `(...)` / IIFE call). Those are
 * already self-contained primaries on the emitted side, so wrapping them again
 * would produce redundant `((...))`. Only the `default`/flat-emit ops lack
 * their own brackets and may therefore need a precedence wrap.
 */
function binaryOpEmitsFlat(op: BinaryExpr["op"]): boolean {
  switch (op) {
    case "==": case "!=":
    case "is": case "is-not": case "is-some": case "is-not-not":
      return false;
    default:
      return true;
  }
}

/**
 * Decide whether a binary operand (`child`) needs wrapping in parens given the
 * parent flat operator (`parentOp`) and whether the child is the RIGHT operand.
 *
 * Rules:
 *   - Non-binary LOOSE forms (a conditional `?:`, an assignment, an arrow/lambda)
 *     bind looser than EVERY binary operator and are emitted flat (never
 *     self-bracketed), so as a binary operand they always need wrapping — the
 *     g-paren-ternary-operand-paren-dropped class (see the kind switch below).
 *   - Otherwise only binary children whose own operator emits flat can
 *     mis-associate; all other children (literals, idents, calls, self-bracketed
 *     equality/is forms, etc.) already emit as self-contained primaries.
 *   - Wrap when the child binds strictly looser than the parent: prec(child) < prec(parent).
 *   - At equal precedence, left-associative parents keep their natural grouping
 *     on the LEFT but must re-paren a same-precedence RIGHT child (e.g.
 *     `a - (b - c)` ≠ `a - b - c`). Right-associative parents (`**`) mirror it:
 *     re-paren a same-precedence LEFT child (`(2 ** 3) ** 2` ≠ `2 ** 3 ** 2`).
 *   - ES2020: `??` may not be combined with a top-level `||`/`&&` operand, and
 *     vice-versa, without explicit parens. Always wrap that mix regardless of
 *     the numeric comparison.
 */
function binaryOperandNeedsParens(
  child: ExprNode,
  parentOp: BinaryExpr["op"],
  isRightChild: boolean,
): boolean {
  // g-paren-ternary-operand-paren-dropped (S220) — a conditional (`?:`),
  // assignment, or arrow/lambda child binds LOOSER than every binary operator
  // and is emitted as a flat (never self-bracketed) form, so as a binary operand
  // it MUST be re-wrapped. Without the wrap, `(@a > 0 ? "x" : "") + @b`
  // re-serialized as `@a > 0 ? "x" : "" + @b` — the `+ @b` was silently
  // swallowed into the ternary's else-branch (a SILENT precedence miscompile:
  // green compile, `node --check` clean, wrong runtime value). The
  // binary-OPERAND-position sibling of receiverNeedsParens (S210) and
  // emitStringFromTree's exprPrec wrap (S205); both already treat these three
  // kinds as loose. (`unary` is NOT in THIS switch: a prefix unary binds TIGHTER
  // than the flat binary ops, so `@a + -@b` needs no wrap. The lone `-x ** 2`
  // edge — a unary LEFT operand of `**` — is a separate, LOUD
  // E-CODEGEN-INVALID-LOGIC (not a silent drop) and is handled by the
  // g-unary-left-of-exponent-no-paren guard below.)
  switch (child.kind) {
    case "ternary":
    case "assign":
    case "lambda":
      return true;
  }

  // g-unary-left-of-exponent-no-paren (ss21) — JS grammar forbids an
  // un-parenthesized UnaryExpression as the LEFT operand of `**`:
  //   ExponentiationExpression :
  //       UnaryExpression
  //     | UpdateExpression ** ExponentiationExpression
  // So `-@a ** 2` MUST serialize as `(-…) ** 2`; the flat `-… ** 2` is a
  // SyntaxError that `node --check` rejects (E-CODEGEN-INVALID-LOGIC) — a LOUD
  // invalid-JS edge, distinct from the SILENT g-paren-ternary drop above.
  // The UPDATE operators (`++` / `--`, prefix or postfix) parse as an
  // UpdateExpression, which IS a valid `**` base, so they are excluded.
  // The RIGHT operand is always legal (`2 ** -@a`), hence the `!isRightChild`
  // guard — wrap ONLY a unary LEFT operand of `**`.
  if (
    parentOp === "**" &&
    !isRightChild &&
    child.kind === "unary" &&
    (child as UnaryExpr).op !== "++" &&
    (child as UnaryExpr).op !== "--"
  ) {
    return true;
  }

  if (child.kind !== "binary") return false;
  const childOp = (child as BinaryExpr).op;

  // Self-bracketed child forms (equality / is-*) never need a precedence wrap.
  if (!binaryOpEmitsFlat(childOp)) return false;

  // ES2020 nullish-coalescing mixing guard (same class as GITI-019, different
  // site). `a ?? b || c`, `a || b ?? c`, `a ?? b && c`, `a && b ?? c` are all
  // SyntaxErrors in JS without parens — force the wrap.
  const parentIsCoalesce = parentOp === "??";
  const childIsLogicalOr = childOp === "||" || childOp === "&&";
  const parentIsLogicalOr = parentOp === "||" || parentOp === "&&";
  const childIsCoalesce = childOp === "??";
  if ((parentIsCoalesce && childIsLogicalOr) || (parentIsLogicalOr && childIsCoalesce)) {
    return true;
  }

  const childPrec = BINARY_PRECEDENCE[childOp];
  const parentPrec = BINARY_PRECEDENCE[parentOp];

  if (childPrec < parentPrec) return true;
  if (childPrec > parentPrec) return false;

  // Equal precedence — associativity decides.
  if (RIGHT_ASSOCIATIVE.has(parentOp)) {
    // Right-associative: natural grouping is on the right, so a same-precedence
    // LEFT child needs explicit parens.
    return !isRightChild;
  }
  // Left-associative: natural grouping is on the left, so a same-precedence
  // RIGHT child needs explicit parens.
  return isRightChild;
}

/**
 * Decide whether the ARGUMENT of a prefix unary operator must be wrapped in
 * grouping parens on emission. Acorn discards the source's
 * ParenthesizedExpression node (no `preserveParens`), so `-(2 + 3)` parses to
 * `Unary(-, Binary(+, 2, 3))` and the un-guarded flat printer re-serialized it
 * as `-2 + 3` = `(-2) + 3` = 1 — a SILENT wrong-value miscompile (should be -5;
 * green compile, `node --check` clean). The prefix unary binds TIGHTER than the
 * argument's top operator whenever that operator is looser than UNARY_PRECEDENCE
 * — i.e. any flat binary (additive, multiplicative, relational, shift, bitwise,
 * logical, `**`) or any loose compound (`?:` / assignment / arrow). Wrap iff the
 * argument's top-node precedence is LOOSER than the prefix unary.
 *
 * The mis-association hits ALL prefix unaries, not just `-`: `!(a * b)` →
 * `!a * b` = `(!a) * b`, `~(a + b)` → `~a + b`, `typeof (a || b)` →
 * `typeof a || b` are all WRONG. (For `-` over a multiplicative arg the value is
 * coincidentally right because negation distributes — `-(a * b)` ≡ `(-a) * b` —
 * but the wrap is still correct and harmless.) AST-precedence driven, never
 * string-sniffing. This is the OPERAND-side sibling of binaryOperandNeedsParens'
 * ss21 left-operand guard (`(-2) ** 3`); it leaves that direction untouched.
 */
function unaryArgNeedsParens(arg: ExprNode): boolean {
  switch (arg.kind) {
    // Loose compound forms bind looser than EVERY binary operator, hence looser
    // than the prefix unary: `-(a ? b : c)`, `-(x = y)`, `-(() => z)` all
    // mis-serialize flat without the wrap. (Mirrors binaryOperandNeedsParens'
    // loose-kind switch + receiverNeedsParens.)
    case "ternary":
    case "assign":
    case "lambda":
      return true;
    case "binary": {
      const op = (arg as BinaryExpr).op;
      // Self-bracketed equality / is-* binaries already emit their own grouping
      // (`(a === b)` / `_scrml_structural_eq(...)` / is-IIFE), so an outer wrap
      // would be a redundant `((...))`. Only the flat-emitting binaries can
      // mis-associate against the tighter-binding prefix unary.
      if (!binaryOpEmitsFlat(op)) return false;
      return BINARY_PRECEDENCE[op] < UNARY_PRECEDENCE;
    }
    default:
      // Primaries (lit, ident, member, index, call, new, …) bind tighter and a
      // NESTED unary sits at the same tier (right-associative — `-(-a)` ≡
      // `- -a`), so neither needs a wrap. The B3 double-sign space-guard in
      // emitUnary handles the nested `-`/`+` adjacency.
      return false;
  }
}

/**
 * `(l === r)` / `(l !== r)` for an equality or `is` node (§45.4). The outer parens
 * bracket the RESULT; an OPERAND that binds looser than `===` needs its own, or
 * `n + 1 == (n > 9 ? 1 : 2)` prints as `(n + 1 === n > 9 ? 1 : 2)`, which JS reads
 * as `((n + 1) === (n > 9)) ? 1 : 2` (g-impl1-equality-drops-operand-parens-s491).
 * `is` prints as `===` here, so an operand is judged against `==`'s tier, not `is`'s.
 */
function emitStrictEquality(node: BinaryExpr, jsOp: "===" | "!==", left: string, right: string): string {
  const lhs = binaryOperandNeedsParens(node.left, "==", false) ? `(${left})` : left;
  const rhs = binaryOperandNeedsParens(node.right, "==", true) ? `(${right})` : right;
  return `(${lhs} ${jsOp} ${rhs})`;
}

function emitBinary(node: BinaryExpr, ctx: EmitExprContext): string {
  let left = emitExpr(node.left, ctx);
  let right = emitExpr(node.right, ctx);
  // §13.2 server Promise trap (S462 Q20) — `&&` / `||` test their operands. The
  // right operand is wrapped too: in a condition it is tested, and anywhere else
  // an un-awaited stdlib Promise flowing out of `&&` / `||` is the same bug.
  if (node.op === "&&" || node.op === "||") {
    left = trapBooleanOperand(node.left, left, ctx);
    right = trapBooleanOperand(node.right, right, ctx);
  }

  switch (node.op) {
    // §45 structural equality — compiles to deep comparison helper.
    // Per §45.4: "a == b (primitives) → a === b in JavaScript". When both
    // operands are statically known primitives, lower to ===/!==. This (a)
    // skips a helper-function call at runtime and (b) avoids referencing
    // `_scrml_structural_eq` in contexts where the helper isn't available
    // (notably .server.js — see GITI-012 / fix-server-eq-helper-import).
    // The helper's operands are call arguments, so only the `===` form needs
    // operand parens (emitStrictEquality).
    case "==":
      if (isStaticallyPrimitive(node.left) && isStaticallyPrimitive(node.right)) {
        return emitStrictEquality(node, "===", left, right);
      }
      return `_scrml_structural_eq(${left}, ${right})`;
    case "!=":
      if (isStaticallyPrimitive(node.left) && isStaticallyPrimitive(node.right)) {
        return emitStrictEquality(node, "!==", left, right);
      }
      return `!_scrml_structural_eq(${left}, ${right})`;

    // §42 presence/absence checks.
    //
    // The LHS may be any expression (per §42.2.4 — including binary, call,
    // index, member chains). For a trivial LHS — bare ident or literal —
    // re-reading has no observable side effect and the simple inline form
    // `(x !== null && x !== undefined)` is correct, compact, and readable.
    //
    // For a NON-TRIVIAL LHS — anything that can side-effect on evaluation
    // (calls, member access through getters, index access through Proxy
    // traps, binary/ternary/assign sub-expressions, etc.) — SPEC §42.2.4
    // line 18436 mandates exactly-once evaluation. Phase B-2 (2026-05-17)
    // closes this by wrapping non-trivial LHS in a single-eval IIFE:
    //
    //     ((__scrml_is_v) => __scrml_is_v !== null && __scrml_is_v !== undefined)(<lhs>)
    //
    // The IIFE form evaluates `<lhs>` exactly once, binds the result, and
    // performs both null and undefined checks against the bound value. This
    // satisfies SPEC §42.2.4: "The compiler SHALL evaluate `expr` exactly
    // once. Any side effects of `expr` occur exactly once."
    //
    // The IIFE arg position naturally parenthesizes its argument (function
    // call arg-list is its own paren scope), so for non-trivial LHS the
    // `needsIsLhsParenWrap` defensive wrap becomes redundant — the IIFE
    // arg list already provides the bracketing. Trivial LHS keeps the
    // historical inline form + paren-wrap helper for binary/ternary/etc.
    // shapes that need it (these can't be reached when LHS is "ident" or
    // "lit", but the branch is retained for completeness / defense).
    //
    // The legacy STRING pipeline (rewrite.ts _rewriteParenthesizedIsOp)
    // handled single-evaluation via a temp-var assignment for the parenth-
    // esized form. That path remains intact for the older code paths still
    // routing through string rewrites; this AST emit path now matches the
    // single-eval guarantee for the same shapes.
    // The lowering itself is shared with the string path (rewrite.ts) so the
    // two cannot drift — is-predicate-lowering.ts (#1333).
    case "is-not": {
      if (isTrivialIsLhs(node.left)) {
        const lhs = needsIsLhsParenWrap(node.left) ? `(${left})` : left;
        return lowerAbsenceCheck(lhs, true);
      }
      // Non-trivial LHS: single-eval IIFE wrap (SPEC §42.2.4 Phase B-2).
      return lowerAbsenceCheck(left, false);
    }
    case "is-some":
    case "is-not-not": {
      if (isTrivialIsLhs(node.left)) {
        const lhs = needsIsLhsParenWrap(node.left) ? `(${left})` : left;
        return lowerPresenceCheck(lhs, true);
      }
      // Non-trivial LHS: single-eval IIFE wrap (SPEC §42.2.4 Phase B-2).
      return lowerPresenceCheck(left, false);
    }

    // §43 enum membership: x is .Variant → x === "Variant" (unit variant) OR
    // x.variant === "Variant" (payload-bearing variant — cell value is a
    // tagged-object `{ variant, data }` per SPEC §51.3.2).
    //
    // S95 Bug 2 — left-side normalization to tag space. Without this, a
    // payload-bearing engine cell whose value is `{ variant: "Dragging", data }`
    // would fail `cell === "Dragging"` and `is .Dragging` would always be
    // false. Use an inline conditional that handles both shapes:
    //   `(typeof __v === "object" && __v !== null && typeof __v.variant === "string"
    //     ? __v.variant : __v) === "Variant"`
    // The IIFE binds `__v` once so a side-effecting `left` (e.g. `_scrml_reactive_get`)
    // is evaluated exactly once.
    case "is": {
      // The right operand is an enum variant (.Active, Enum.Variant, null, undefined).
      let rhs = right;
      if (node.right.kind === "ident" && node.right.name.startsWith(".")) {
        rhs = `"${node.right.name.slice(1)}"`;
      } else if (node.right.kind === "member") {
        // Enum.Variant → "Variant"
        rhs = `"${node.right.property}"`;
      } else if (node.right.kind === "ident" && /^[A-Z][A-Za-z0-9_$]*\.[A-Z][A-Za-z0-9_$]*$/.test(node.right.name)) {
        // S470 (review F6) — the parser folds `Enum.Variant` / `Enum::Variant` into ONE
        // dotted ident. It fell to the `===` branch below and compared against the
        // variant's CONSTRUCTOR (`x === AuthErr.Denied`), false for every payload value.
        rhs = `"${node.right.name.split(".")[1]}"`;
      } else {
        // Right side is not an enum variant (e.g. `is null` / `is undefined`)
        // — preserve legacy `===` shape without tag normalization, since
        // `null`/`undefined` are never variant-shaped.
        return emitStrictEquality(node, "===", left, rhs);
      }
      // Tag-normalize the left side. The inline `(typeof v === "object" ...)`
      // pattern matches `_scrml_engine_variant_tag` from the runtime template
      // but is inlined here so server boundary + escape-hatch contexts
      // don't depend on the runtime helper being in scope.
      return lowerVariantCheck(left, rhs);
    }

    default: {
      // Bug W — precedence-aware paren insertion. Acorn discarded the source
      // grouping parens; re-insert them around any child operand that would
      // otherwise mis-associate under JS operator precedence / associativity.
      // (`==`/`!=`/`is*` never reach here — they return self-bracketed forms
      // above — so this branch only handles the flat-emit operators.)
      const lhs = binaryOperandNeedsParens(node.left, node.op, false) ? `(${left})` : left;
      const rhs = binaryOperandNeedsParens(node.right, node.op, true) ? `(${right})` : right;
      return `${lhs} ${node.op} ${rhs}`;
    }
  }
}

function emitAssign(node: AssignExpr, ctx: EmitExprContext): string {
  const target = node.target;
  // §59.8 (S169) — a reassignment `@m = [...]` to an `@ordered` map cell must
  // lower its RHS map-literal ordered. The ordered-ness rides the TARGET cell's
  // type (in `orderedMapVarNames`), not the literal. Set the transient flag on
  // the RHS-emission ctx for the plain `=` reactive-ident case only; compound
  // ops (`+=` etc.) never carry a bare map literal RHS, and the server/
  // fallthrough lvalue paths are unaffected. (Precedent: emit-event-wiring.ts
  // keys its reassignment branch on `mapVarNames.has(target.name.slice(1))`.)
  const targetIsOrderedMap =
    node.op === "=" &&
    target.kind === "ident" &&
    typeof target.name === "string" &&
    ((target.name.startsWith("@") &&
      ctx.orderedMapVarNames != null &&
      ctx.orderedMapVarNames.has(target.name.slice(1))) ||
      // ss52 — a non-reactive LOCAL `@ordered` map reassignment (expr position).
      (!target.name.startsWith("@") &&
        ctx.localOrderedMapVarNames != null &&
        ctx.localOrderedMapVarNames.has(target.name)));
  const valueCtx: EmitExprContext = targetIsOrderedMap
    ? { ...ctx, emitMapLitOrdered: true }
    : ctx;
  // S470 (review H1) — inside an assignment PATTERN an `assign` element is a default
  // (`[a = x.variant] = t`): its value is an ordinary expression, never a place.
  const _savedPlaceDepth = _variantPlaceDepth;
  _variantPlaceDepth = 0;
  let value: string;
  try { value = emitExpr(node.value, valueCtx); } finally { _variantPlaceDepth = _savedPlaceDepth; }

  // Reactive assignment: @var = expr → _scrml_reactive_set("var", expr)
  if (target.kind === "ident" && target.name.startsWith("@")) {
    const bare = target.name.slice(1);
    if (ctx.mode === "server") {
      // §6.6.9 (S449 review F4) — `@session = …` / `@session ??= …` never touch
      // the request body (fail-closed backstop, server-session-guard.ts).
      if (isServerAmbientSession(bare)) {
        return `${srcmapMark(node.span, bare)}${refuseServerAmbientSession("emit-expr assignment", node.span)} ${node.op} ${value}`;
      }
      // S462 (§19.9.9.7) — a CPS "cells" batch records the write for the response.
      if (ctx.serverCellWrites) {
        return `${srcmapMark(node.span, bare)}(_scrml_written["${bare}"] = true, _scrml_body["${bare}"] ${node.op} ${value})`;
      }
      return `${srcmapMark(node.span, bare)}_scrml_body["${bare}"] ${node.op} ${value}`;
    }
    // §51.0.F (Option A comprehensive engine-routing) — when the LHS is an
    // engine-bound `@<name>` AND we're at expression position, dispatch
    // through the canonical write-guard helper instead of bare
    // `_scrml_reactive_set`. Covers ALL expression contexts uniformly:
    // lambda bodies / ternary RHS / function-call args / compound exprs /
    // nested assigns. Sibling to `_emitReactiveSet` in emit-logic.ts (which
    // handles the statement-level path).
    //
    // Self-write semantics (§51.0.F.1 Option-d): the runtime helper returns
    // false on `current === target` and treats it as an idempotent no-op
    // (no rule= violation). Compile-time `W-ENGINE-SELF-WRITE-DETECTED`
    // surfaces the situation as an info-level lint upstream.
    //
    // Bug 1.7 simplification: NOT applied here. The match-arm-inline path
    // currently emits via `emitExprField(null, arm.result, ctx)` which falls
    // through to the string-rewrite pipeline (no ExprNode), so it never
    // reaches this emitAssign. Bug 1.7's helper sits at that string-rewrite
    // layer and stays in place.
    const engineBinding = (node.op === "=" && ctx.engineBindings)
      ? ctx.engineBindings.get(bare) ?? null
      : null;
    if (engineBinding) {
      // Detect the structured `.Variant.history` restore-form on the RHS so
      // the runtime helper arms the pending-history-restore flag (§51.0.Q.1).
      // Mirrors emit-logic.ts:detectHistoryForm + emit-control-flow.ts's
      // detectHistoryFormFromString — accept either ExprNode shape (member
      // chain ending in `.history`) or fall back to a string suffix check.
      let valueExprForGuard = value;
      let isHistoryRestore = false;
      const rhs: any = node.value;
      if (
        rhs && typeof rhs === "object" &&
        rhs.kind === "member" && rhs.property === "history" &&
        rhs.object && typeof rhs.object === "object"
      ) {
        const inner = rhs.object;
        if (
          (inner.kind === "ident" && typeof inner.name === "string" && inner.name.startsWith(".")) ||
          inner.kind === "member"
        ) {
          valueExprForGuard = emitExpr(inner, ctx);
          isHistoryRestore = true;
        }
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { emitEngineWriteGuard } = require("./emit-engine.ts") as {
        emitEngineWriteGuard: (
          binding: import("./emit-engine.ts").EngineBindingInfo,
          newValueExpr: string,
          isHistoryRestore?: boolean,
        ) => string[];
      };
      // Bind the value to a temp BEFORE the guard so the guard's embedded
      // value-expression (which appears multiple times in the with-hooks form
      // wrapped in a `__scrml_engine_from`/`__scrml_engine_external` block) is
      // evaluated exactly once. The IIFE returns the temp so the assignment
      // expression carries the new value into surrounding compound contexts
      // (matches `_scrml_reactive_set`'s own `return value;` semantics).
      const guardLines = emitEngineWriteGuard(engineBinding, "__scrml_engine_v", isHistoryRestore);
      const indented = guardLines.map(l => `  ${l}`).join("\n");
      // An `await` (a server call) or `this` in the value belongs to the enclosing function: pass it in.
      if (bindsToHostFunction(valueExprForGuard)) {
        return `(function(__scrml_engine_v){\n${indented}\n  return __scrml_engine_v;\n})(${valueExprForGuard})`;
      }
      return `(function(){\n  const __scrml_engine_v = ${valueExprForGuard};\n${indented}\n  return __scrml_engine_v;\n})()`;
    }
    if (node.op === "=") {
      return `${srcmapMark(node.span, bare)}_scrml_reactive_set("${bare}", ${value})`;
    }
    // Compound assignment: @x += 1 → _scrml_reactive_set("x", _scrml_reactive_get("x") + 1)
    const baseOp = node.op.slice(0, -1); // "+=" → "+"
    const getter = ctx.derivedNames?.has(bare)
      ? `_scrml_derived_get("${bare}")`
      : `_scrml_reactive_get("${bare}")`;
    return `${srcmapMark(node.span, bare)}_scrml_reactive_set("${bare}", ${getter} ${baseOp} ${value})`;
  }

  const lhs = emitPlace(target, ctx);
  const assigned = `${lhs} ${node.op} ${value}`;
  // §6.5.1 / §6.3 — a write to a FIELD or INDEX of a reactive cell in expression
  // position (`onclick=${@o.x = @o.x + 1}`, `@o.n += 1`, `@rows[i].done = true`)
  // notifies the cell, as the statement lowering (`reactive-nested-assign` →
  // `_scrml_reactive_set(k, _scrml_deep_set(…))`) does. See reactiveFieldWriteCell.
  const fieldCell = reactiveFieldWriteCell(target, ctx);
  return fieldCell !== null ? wrapReactiveNotify(fieldCell, assigned) : assigned;
}

function emitTernary(node: TernaryExpr, ctx: EmitExprContext): string {
  // S470 — a re-parsed trivial tag read `typeof x === "string" ? x : x.variant` is
  // already the lowering: re-emit it as is (emitMember would lower `x.variant` again).
  const tagRead = alreadyLoweredTagRead(node);
  if (tagRead !== null) return tagRead;
  // S459 round 6 — the condition is a ShortCircuitExpression in JS: an arrow, an assignment
  // or a nested conditional there must be parenthesized (`(() => f()) ? a : b`; a component
  // callback prop substituted into `onGo ? onGo() : 0` emitted `() => f() ? … : 0`, which
  // parses as an arrow returning the conditional).
  const ck = node.condition.kind;
  // §13.2 server Promise trap (S462 Q20) — the condition is a boolean test.
  const condRaw = trapBooleanOperand(node.condition, emitExpr(node.condition, ctx), ctx);
  const cond = (ck === "lambda" || ck === "assign" || ck === "ternary") ? `(${condRaw})` : condRaw;
  const cons = emitExpr(node.consequent, ctx);
  const alt = emitExpr(node.alternate, ctx);
  return `${cond} ? ${cons} : ${alt}`;
}

// ---------------------------------------------------------------------------
// Access and call
// ---------------------------------------------------------------------------

/**
 * Emit `node` as a PLACE — an assignment / `++` / `delete` target or a method
 * callee — rather than as a value read. Only differs from `emitExpr` for a
 * `.variant` member, whose value read is the tag read (`lowerVariantTagRead`);
 * a place keeps the plain JS member so the write / call hits the real property.
 */
function emitPlace(node: ExprNode, ctx: EmitExprContext): string {
  if (node.kind === "member") return emitMember(node as MemberExpr, ctx, true);
  if (node.kind === "index") return emitIndex(node as IndexExpr, ctx, true);
  // S470 (review F4) — an array / object literal as an assignment target is a PATTERN:
  // every `.variant` member in it is a place (`[s.variant, s.k] = [s.k, s.variant]`).
  if (node.kind === "array" || node.kind === "object") {
    _variantPlaceDepth++;
    try { return emitExpr(node, ctx); } finally { _variantPlaceDepth--; }
  }
  // …and a pattern the expression parser kept as text (`[s.variant, s.k] = …`).
  if (node.kind === "escape-hatch" && /Pattern$/.test(String((node as EscapeHatchExpr).nativeKind ?? ""))) {
    return asVariantPlaceText(() => emitExpr(node, ctx));
  }
  return emitExpr(node, ctx);
}

/** > 0 while an assignment PATTERN is emitted: its `.variant` members are places (emitPlace). */
let _variantPlaceDepth = 0;

/** Does this member/index/call chain contain a `?.` link (so a nullish link short-circuits)? */
function chainHasOptionalLink(node: ExprNode): boolean {
  let n: ExprNode | undefined = node;
  while (n) {
    if (n.kind === "member" || n.kind === "index") {
      if ((n as MemberExpr).optional) return true;
      n = (n as MemberExpr).object;
    } else if (n.kind === "call") {
      if ((n as CallExpr).optional) return true;
      n = (n as CallExpr).callee;
    } else return false;
  }
  return false;
}

function emitMember(node: MemberExpr, ctx: EmitExprContext, asPlace = false): string {
  // Bug 61 (§55.5 / §55.6 / §55.7) — auto-synthesized validity-surface read.
  //
  // A member chain rooted at `@<compound>` whose LEAF property is a synthesized
  // validity-surface property (isValid / errors / touched / submitted) AND whose
  // dotted runtime key IS a REGISTERED synth cell must resolve to that cell — a
  // dotted-key read — NOT member access on the compound's VALUE object.
  //
  //   @form.isValid        → _scrml_reactive_get("form.isValid")
  //   @form.name.isValid   → _scrml_reactive_get("form.name.isValid")
  //   @form.submitted      → _scrml_reactive_get("form.submitted")
  //
  // emit-synth-surface.ts declares those cells under dotted keys
  // (`_scrml_derived_declare("form.isValid", ...)` for the derived rollups;
  // `_scrml_reactive_set("form.submitted", false)` for the reactive ones). The
  // pre-Bug-61 emit produced `_scrml_reactive_get("form").isValid` — member
  // access on the compound VALUE (which carries `{name, email, ...}` and has NO
  // `isValid` key → `undefined` → `disabled=!@form.isValid` stuck `true`).
  //
  // `_scrml_reactive_get(dotted)` is the universal accessor: it auto-delegates
  // to `_scrml_derived_get` when a derived fn is registered for the key
  // (isValid/errors/touched compound-level + isValid/errors per-field) AND reads
  // `_scrml_state` directly for the reactive cells (submitted compound-level +
  // touched per-field). A blanket route to `_scrml_derived_get` would return
  // `undefined` for the reactive synth cells (NOT in the derived cache).
  //
  // OVER-FIRE GUARD (`ctx.synthCellKeys?.has(dotted)`): the membership test is
  // load-bearing. A naive leaf-name-only guard over-fires on a PLAIN cell whose
  // value carries a field named like a synth prop — e.g.
  // `<config> = { errors: ["x"] }` then `@config.errors` would wrongly route to
  // `_scrml_reactive_get("config.errors")` (an unregistered key → undefined at
  // runtime → REGRESSION). Only keys present in `synthCellKeys` (i.e. cells
  // emit-synth-surface actually declared) route; everything else falls through
  // to member access on the value object (correct — `@config.errors` reads the
  // plain field; `@form.name` reads the compound proxy's `name` field).
  if (
    ctx.mode === "client" &&
    !node.optional &&
    SYNTH_PROPERTY_NAMES.has(node.property as any)
  ) {
    const dotted = synthDottedKey(node);
    if (dotted !== null && ctx.synthCellKeys?.has(dotted)) {
      return `_scrml_reactive_get(${JSON.stringify(dotted)})`;
    }
  }

  // §59.6 (D4 / ss52) — map `.size` MEMBER lowering. `@m.size` (reactive) OR
  // `m.size` (non-reactive local) where `m` is a known map → the entry count via
  // `_scrml_map_size(m)`. The map count member is `.size` (divergent from the
  // array `.length` member — §59.6, intentional). This is a MEMBER access, not a
  // call, so it lives here rather than in `emitCall`. Only the exact `.size`
  // property on a direct map-cell root is intercepted; any other property on a
  // map cell, or `.size` on a non-map cell, falls through. The reactive receiver
  // lowers via `emitExpr` to `_scrml_reactive_get("m")`; the local stays bare.
  if (
    mapSetLoweringBoundaryOk(node.object, ctx) &&
    !node.optional &&
    node.property === "size" &&
    mapCellBareName(node.object, ctx) !== null
  ) {
    return `_scrml_map_size(${emitExpr(node.object, ctx)})`;
  }

  // §20.5 (S265, i29e) — `session` server-builtin member reads. Inside a
  // cookie-wrapped web-app route handler `session.userId` / `session.isAuth` /
  // `session.role` resolve from the per-request session context bound on the
  // Request (`_scrml_req._scrml_sess`, loaded from the durable session store keyed
  // by the incoming `scrml_sid`); any OTHER member (a custom key) routes through
  // `.get("key")` — never a dangling `session.foo` ref (S239 FIX 6). SERVER mode
  // only; a client-side `session` read is E-SCOPE-012 (type-system.ts).
  // The shadow guard (`_sessionShadowedInFile` file-scope OR `declaredNames`
  // per-handler) steps the builtin aside for a user-declared `session` binding.
  // B2.2 (S266): lowered REGARDLESS of `node.optional` — the `_scrml_req._scrml_sess`
  // receiver is ALWAYS defined server-side, so a `session?.userId` receiver-`?.` is
  // moot; without this, `session?.userId` emitted a bare `session?.userId`
  // (ReferenceError). B2.5 (S266): the `_sessionShadowedInFile` disjunct closes the
  // file-scope-`let session` hijack the per-handler `declaredNames` set alone missed.
  if (
    ctx.mode === "server" &&
    node.object.kind === "ident" &&
    (node.object as IdentExpr).name === "session" &&
    !(_sessionShadowedInFile || (ctx.declaredNames && ctx.declaredNames.has("session")))
  ) {
    // Lowered unconditionally in server mode; emit-server's post-emission scan
    // (S239 FIX 6) fires E-SESSION-CONTEXT if this ref lands outside a
    // cookie-wrapped web-app route handler. A custom session key routes through
    // the typed `.get()` accessor — never a dangling `session.foo` ref.
    if (node.property === "userId" || node.property === "isAuth" || node.property === "role") {
      return `_scrml_req._scrml_sess.${node.property}`;
    }
    return `_scrml_req._scrml_sess.get(${JSON.stringify(node.property)})`;
  }

  const obj = emitReceiver(node.object, ctx);
  const dot = node.optional ? "?." : ".";
  // S465 r5 — SPEC §13.2: "A call the compiler awaits yields the resolved value, not a
  // Promise. Reading `.then`, `.catch` or `.finally` off such a call SHALL be a compile
  // error (`E-ASYNC-CALL-PROMISE-METHOD`)." On the server the receiver the compiler
  // awaited is emitted `(await …)` (emitReceiver's precedence wrap) — read off it, the
  // method is looked up on the resolved value and throws at run time (an HTTP 500).
  // (Client bodies are checked on the emitted text by js-async-analysis.)
  if (ctx.mode === "server" && PROMISE_METHOD_NAMES.has(node.property) && /^\(\s*await\b/.test(obj)) {
    const ce = node.object.kind === "call" ? (node.object as CallExpr).callee : null;
    const callee = ce && ce.kind === "ident" ? (ce as IdentExpr).name
      : ce && ce.kind === "member" && typeof (ce as MemberExpr).property === "string" ? `….${(ce as MemberExpr).property}`
      : "the call";
    recordRefusedLowering(new CGError(
      "E-ASYNC-CALL-PROMISE-METHOD",
      `E-ASYNC-CALL-PROMISE-METHOD: \`.${node.property}(…)\` is called on \`${callee}(…)\`, which the compiler ` +
        `awaits for you (§13.2) — so \`.${node.property}\` would be read off the RESOLVED value, not a ` +
        `Promise, and throw a TypeError at run time. Remove \`.${node.property}(…)\` and use the value ` +
        `directly: \`const r = ${callee}(…)\` then work with \`r\`` +
        (node.property === "then" ? "." : ` (a failure is handled with \`!{}\`, §19).`),
      (node as { span?: object }).span ?? {},
    ), node as object);
  }
  // S470 (s470-unit-variant-tag-read) — a `.variant` VALUE read is the variant
  // tag read: a unit variant is its bare tag string (§51.3.2), so a plain
  // `x.variant` read `undefined` off it and `x.variant == "Gone"` disagreed with
  // `x is .Gone`. See lowerVariantTagRead. A place (`x.variant = …`, a method
  // callee) keeps the plain member.
  // Text already lowered (a re-parsed `lowerVariantTagRead` / `lowerVariantCheck`): its
  // own reads off the reserved IIFE parameter are not lowered again.
  if (node.property === "variant" && !asPlace && _variantPlaceDepth === 0 && !(node.object.kind === "ident" && (node.object as IdentExpr).name === IS_OP_IIFE_LOCAL)) {
    const trivial = node.object.kind === "ident" && obj === (node.object as IdentExpr).name;
    return lowerVariantTagRead(obj, trivial, node.optional || chainHasOptionalLink(node.object));
  }
  return `${obj}${dot}${node.property}`;
}

const PROMISE_METHOD_NAMES = new Set(["then", "catch", "finally"]);

/** `typeof x === "string" ? x : x.variant` (x a bare name) → its `lowerVariantTagRead` text, else null. */
function alreadyLoweredTagRead(node: TernaryExpr): string | null {
  const t = node.condition as { kind?: string; op?: string; left?: any; right?: any };
  if (!t || t.kind !== "binary" || (t.op !== "===" && t.op !== "==")) return null;
  const l = t.left, r = t.right;
  if (!l || l.kind !== "unary" || l.op !== "typeof" || !l.argument || l.argument.kind !== "ident") return null;
  if (!r || r.kind !== "lit" || (r.value !== "string" && r.raw !== `"string"`)) return null;
  const name = l.argument.name as string;
  if (typeof name !== "string" || name.startsWith("@")) return null;
  const c = node.consequent as { kind?: string; name?: string };
  const a = node.alternate as { kind?: string; object?: any; property?: string; optional?: boolean };
  if (!c || c.kind !== "ident" || c.name !== name) return null;
  if (!a || a.kind !== "member" || a.property !== "variant" || !a.object || a.object.kind !== "ident" || a.object.name !== name) return null;
  return lowerVariantTagRead(name, true, !!a.optional);
}

/**
 * Bug 61 helper — walk a `@<compound>[.field].<synthProp>` member chain to its
 * dotted runtime key. Returns the dotted string (without the `@`) when the chain
 * is a non-optional path of static property segments rooted at an `@`-prefixed
 * ident; returns null for any other shape (computed/optional segments, non-`@`
 * root, etc.) so the caller falls through to standard member access.
 *
 * Pure AST walk — no symbol-table annotations, no getResolvedStateCell (both
 * empirically dead at codegen, which re-parses exprs from raw strings). The
 * caller's `ctx.synthCellKeys?.has(dotted)` test supplies the registration
 * check; this helper only constructs the candidate key.
 *
 * `node` is the OUTER MemberExpr whose `.property` is already known to be a
 * synth-property name; this walks its `.object` down to the `@`-root.
 */
function synthDottedKey(node: MemberExpr): string | null {
  const segments: string[] = [node.property];
  let cursor: ExprNode = node.object;
  while (cursor.kind === "member") {
    const m = cursor as MemberExpr;
    if (m.optional) return null;
    segments.unshift(m.property);
    cursor = m.object;
  }
  if (cursor.kind !== "ident") return null;
  const rootName = (cursor as IdentExpr).name;
  if (typeof rootName !== "string" || !rootName.startsWith("@")) return null;
  return [rootName.slice(1), ...segments].join(".");
}

/**
 * §59 (ss52) — Classify an ident receiver as a known value-native MAP and return
 * its BARE name, for BOTH the reactive `@m` cell (in `ctx.mapVarNames`) AND the
 * non-reactive LOCAL `m` binding (in `ctx.localMapVarNames`). Returns null for
 * any other ident.
 *
 * The reactive path is byte-identical to the pre-ss52 gate: an `@`-prefixed ident
 * is matched IFF its bare name is in `mapVarNames` (the `.slice(1)` semantics are
 * unchanged). The NEW non-reactive branch matches a BARE ident against
 * `localMapVarNames`. In BOTH cases the caller emits the receiver via the SAME
 * `emitExpr(objNode, ctx)` call — which lowers `@m` → `_scrml_reactive_get("m")`
 * and a bare `m` → bare `m` — so no special receiver handling is needed.
 */
function mapCellBareName(objNode: ExprNode, ctx: EmitExprContext): string | null {
  if (objNode.kind !== "ident") return null;
  const name = (objNode as IdentExpr).name;
  if (typeof name !== "string" || name.length === 0) return null;
  if (name.startsWith("@")) {
    const bare = name.slice(1);
    return ctx.mapVarNames && ctx.mapVarNames.has(bare) ? bare : null;
  }
  return ctx.localMapVarNames && ctx.localMapVarNames.has(name) ? name : null;
}

/**
 * §59.12 (ss52) — set-receiver twin of `mapCellBareName`: returns the bare name
 * if `objNode` is a known value-native SET — reactive `@s` (`ctx.setVarNames`)
 * or non-reactive local `s` (`ctx.localSetVarNames`). Keys the set-NATIVE
 * vocabulary; the shared methods ride the map classifier.
 */
function setCellBareName(objNode: ExprNode, ctx: EmitExprContext): string | null {
  if (objNode.kind !== "ident") return null;
  const name = (objNode as IdentExpr).name;
  if (typeof name !== "string" || name.length === 0) return null;
  if (name.startsWith("@")) {
    const bare = name.slice(1);
    return ctx.setVarNames && ctx.setVarNames.has(bare) ? bare : null;
  }
  return ctx.localSetVarNames && ctx.localSetVarNames.has(name) ? name : null;
}

/**
 * g-value-native-map-set-server-runtime (Part A) — boundary gate for the
 * value-native map/set lowerings (`.size` / bracket-read / set-native methods /
 * map methods). Historically every one gated on `ctx.mode === "client"`, so a
 * server-fn body left `m.insert(...)` / `m["k"]` / `m.size` UN-lowered as verbatim
 * member/index/call expressions — and the runtime map is a tagged PLAIN object
 * with NO methods, so those threw `m.insert is not a function` (or read a JS-array
 * index) at request time.
 *
 * The lowering fires on the CLIENT boundary unconditionally (byte-identical to
 * before), and on the SERVER boundary ONLY for a bare, non-reactive LOCAL
 * receiver. Two guards make that safe:
 *   1. The server-fn emit opts (emit-server.ts) thread ONLY the per-fn
 *      `localMapVarNames`/`localSetVarNames`; they NEVER thread the reactive
 *      `mapVarNames`/`setVarNames`, so a classifier can only match a LOCAL
 *      server-side. A reactive `@m` receiver returns null there and is untouched.
 *   2. This helper additionally requires a bare (non-`@`) ident receiver, so even
 *      if reactive names were threaded server-side in future, the reactive path
 *      (whose server semantics read the request body, not a live map) stays out.
 */
function mapSetLoweringBoundaryOk(recvNode: ExprNode | undefined | null, ctx: EmitExprContext): boolean {
  if (ctx.mode === "client") return true;
  if (ctx.mode !== "server") return false;
  // Server branch reads recvNode directly, and a caller may pass
  // `node.callee.object` BEFORE confirming the callee is a member (so it can be
  // undefined for a plain-ident call) — null-guard before the field reads.
  return !!recvNode
    && recvNode.kind === "ident"
    && typeof (recvNode as IdentExpr).name === "string"
    && !(recvNode as IdentExpr).name.startsWith("@");
}

/**
 * §59.6 (D4 / ss52) — Resolve the bare ROOT cell name of an index chain,
 * returning it only if it is a known value-native map — reactive `@m` OR a
 * non-reactive LOCAL `m`. Walks through nested `index` objects so a nested-map
 * chain `@outer["a"]["b"]` (or local `outer["a"]["b"]`) reports the outermost
 * root. Returns null for any non-map root.
 */
function mapIndexRootName(node: IndexExpr, ctx: EmitExprContext): string | null {
  let cursor: ExprNode = node;
  // Descend through nested index objects to the chain root.
  while (cursor.kind === "index") {
    cursor = (cursor as IndexExpr).object;
  }
  return mapCellBareName(cursor, ctx);
}

function emitIndex(node: IndexExpr, ctx: EmitExprContext, asPlace = false): string {
  // §59.6 — map bracket-READ. When the chain ROOT is a known map cell, lower
  // `@m[k]` to `_scrml_map_get(m, k)` (returns `V | not` — JS null on a key-miss,
  // composing with `given` / `is some`). For a NESTED chain `@outer["a"]["b"]`
  // (the SURVEY-SYNTHESIS D4 Q1 case), the inner map-ness is a VALUE type
  // invisible to the name-set, so we lower the WHOLE chain as nested map-gets:
  // `_scrml_map_get(_scrml_map_get(outer, "a"), "b")`. The runtime
  // `_scrml_map_get` degrades GRACEFULLY on a non-map receiver (returns null,
  // runtime-template.js line 3981) — a mis-assumed nested read does not throw,
  // it yields `not`, the safe map-read semantics. `emitExpr(node.object)`
  // recurses: an inner `index` whose root is the same map cell re-enters this
  // branch and emits its own `_scrml_map_get`, so a chain of N brackets nests N
  // map-gets without special-casing depth.
  // g-value-native-map-set-server-runtime (Part A): fires on the client boundary
  // and — for the local case only — on the server boundary. A nested read's
  // immediate `.object` is an inner `index`, not an ident, so the per-receiver
  // bare-ident guard cannot apply here; instead the server safety rests on the
  // opts contract (server threads ONLY local map names, never reactive ones, so
  // `mapIndexRootName` resolves to a LOCAL server-side). The inner `emitExpr`
  // recursion re-enters this branch for each bracket level.
  if ((ctx.mode === "client" || ctx.mode === "server") && mapIndexRootName(node, ctx) !== null) {
    const receiver = emitExpr(node.object, ctx);
    const key = emitExpr(node.index, ctx);
    return `_scrml_map_get(${receiver}, ${key})`;
  }

  // §20.5 (B2.1, S266) — `session` server-builtin INDEX reads. `session["userId"]`
  // is the natural bracket spelling of `session.get("userId")`; without this case
  // it emitted a bare `session["userId"]` (ReferenceError at request time). Mirrors
  // the `emitMember` session block: a literal canonical key (`"userId"`/`"isAuth"`/
  // `"role"`) lowers to the typed accessor `_scrml_req._scrml_sess.<key>`; every
  // other key (a custom string OR a computed `session[k]`) routes through the typed
  // `.get(<keyExpr>)` — never a dangling `session[...]` ref. Lowered REGARDLESS of
  // `node.optional` (the `_scrml_req._scrml_sess` receiver is always defined). The
  // shadow guard mirrors emitMember (file-scope + per-handler). The post-emission
  // context scan (emit-server) fires E-SESSION-CONTEXT if this lands outside a
  // cookie-wrapped route handler.
  if (
    ctx.mode === "server" &&
    node.object.kind === "ident" &&
    (node.object as IdentExpr).name === "session" &&
    !(_sessionShadowedInFile || (ctx.declaredNames && ctx.declaredNames.has("session")))
  ) {
    const key = node.index;
    if (
      key.kind === "lit" &&
      (key as LitExpr).litType === "string" &&
      ((key as LitExpr).value === "userId" ||
        (key as LitExpr).value === "isAuth" ||
        (key as LitExpr).value === "role")
    ) {
      return `_scrml_req._scrml_sess.${(key as LitExpr).value}`;
    }
    return `_scrml_req._scrml_sess.get(${emitExpr(node.index, ctx)})`;
  }

  const obj = emitReceiver(node.object, ctx);
  const idx = emitExpr(node.index, ctx);
  const bracket = node.optional ? "?.[" : "[";
  // S470 (review F3) — `x["variant"]` / `x?.["variant"]` is the same read as `x.variant`
  // (a literal key): the tag read. A dynamic key `x[k]` keeps the plain JS read.
  if (!asPlace && _variantPlaceDepth === 0 && isVariantKeyLit(node.index)) {
    const trivial = node.object.kind === "ident" && obj === (node.object as IdentExpr).name;
    return lowerVariantTagRead(obj, trivial, node.optional || chainHasOptionalLink(node.object));
  }
  return `${obj}${bracket}${idx}]`;
}

/** A string-literal `"variant"` / `'variant'` index (a no-substitution template too). */
function isVariantKeyLit(n: ExprNode): boolean {
  if (!n || n.kind !== "lit") return false;
  const l = n as LitExpr;
  return (l.litType === "string" || l.litType === "template") && l.value === "variant";
}

function emitCall(node: CallExpr, ctx: EmitExprContext): string {
  // S468 (§19.6.6) — a render-time `!` call an `<errorBoundary>` handles (see the catch-site note
  // at the top of this file).
  if (node.callee.kind === "ident" && (node.callee as IdentExpr).name === PH_EB_CHECK() && node.args.length === 1) {
    const inner = emitExpr(node.args[0] as ExprNode, ctx);
    (node as unknown as Record<string, unknown>)._boundaryCheckLowered = true;
    if (_boundaryCatchSiteDepth > 0 && ctx.mode !== "server") {
      _boundaryChecksEmitted++;
      return `_scrml_error_boundary_check(${inner})`;
    }
    const callee = (node.args[0] as { callee?: { kind?: string; name?: unknown } });
    const name = callee?.callee?.kind === "ident" && typeof callee.callee.name === "string" ? callee.callee.name : "the function";
    recordRefusedLowering(new CGError(
      "E-ERROR-002",
      `E-ERROR-002: Result of failable function '${name}' is not handled. The call is made while rendering ` +
      `inside an '<errorBoundary>', but impl#1 renders this position outside the boundary's catch, so the ` +
      `boundary cannot catch its error. Handle it in place with '${name}(…) !{ | .Variant :> … }' or 'match'.`,
      (node as { span?: object }).span ?? {},
    ), node as object);
    return "null /* E-ERROR-002 */";
  }
  // §19.4.3 / §19.8.3 (S454) — an expression-position `!{ … }` handler
  // (`<operand> .__scrml_guard__("!{ … }")`, expression-parser
  // extractHandledOperands). Lowered by the statement emitter's guard machinery.
  const guardRaw = guardCallArmsRaw(node);
  if (guardRaw !== null && node.callee.kind === "member") {
    return emitExpressionGuard(node.callee.object, guardRaw, ctx);
  }
  // §19.8.3 (S454) — an expression-position `?{}` query with its chain
  // (`?{…}.get()`). Server boundary: lowered exactly as the same query in
  // statement position. Client: unchanged placeholder (a query never ships
  // to the client; route inference server-places the function).
  if (ctx.mode === "server") {
    const sqlShape = sqlQueryExprShape(node);
    if (sqlShape !== null) return emitExpressionSqlQuery(sqlShape, ctx);
  }
  // §14.12.6.3 (S131 — HU-2 hybrid) — `transition(<ident>)` is a compile-time-
  // only marker for lifecycle progression. The type-system walker consumes it
  // symbolically (per checkLifecycleBindingAccess); codegen emits ZERO runtime
  // code. Shape match: CallExpr { callee: IdentExpr("transition"), args: [IdentExpr] }
  // — single bare-identifier argument. Complex argument shapes
  // (`transition(foo.bar)`, `transition(foo())`) are not recognised here and
  // fall through to the standard call-emission path; they would surface as
  // runtime-undefined `transition is not defined` calls in adopter code, which
  // is the correct error surface (the type-system surface forbids these shapes,
  // and the runtime-undefined error is the loudest possible signal).
  if (
    node.callee.kind === "ident" &&
    (node.callee as IdentExpr).name === "transition" &&
    node.args.length === 1 &&
    node.args[0] && node.args[0].kind === "ident"
  ) {
    return "";
  }

  // S458 slice 2 — a §53 refinement obligation (`__scrml_refine_<token>__(value)`,
  // desugared by the type-system stage, refinement-obligations.ts): judge the
  // value where it is written. Not lowering it leaves the placeholder in the
  // artifact, which the §2.2.1 emit gate refuses — a missed lowering is a
  // compile error, never an unchecked write.
  if (isRefineCall(node)) {
    const r = (node as unknown as { refine: { judge: any; where: any; update?: { op: "+" | "-"; prefix: boolean }; merge?: boolean } }).refine;
    if (r.update) {
      return emitRefineUpdate(emitExpr(node.args[0] as ExprNode, ctx), r.judge, r.where, r.update, ctx.mode === "server");
    }
    if (r.merge) {
      return emitRefineMerge(node.args.map((a) => emitExpr(a as ExprNode, ctx)), r.judge, r.where, ctx.mode === "server");
    }
    const valueJs = emitExpr(node.args[0] as ExprNode, ctx);
    return emitRefineExpr(valueJs, r.judge, r.where, ctx.mode === "server");
  }

  // §41.13 parseVariant — call-site annotated by TS pass with parseVariantEnum.
  // Dispatch to the monomorphized parser emitter (emit-parse-variant.ts).
  if (isParseVariantCall(node)) {
    return emitParseVariantCall(node, ctx);
  }

  // §14.4.3 (B2 / g-enum-toenum-client-structured-decl) — `toEnum` lowering
  // on the AST (CLIENT) path. The string-rewrite Pass 9 (`rewriteEnumToEnum`)
  // lowers `Enum.toEnum(raw)` / `toEnum(Enum, raw)` -> `(Enum_toEnum[raw] ?? null)`,
  // but it only runs on the STRING-fallback emit path (`emitExprField` with no
  // ExprNode). When a structured `initExpr` is present (the common
  // `<cell> = Enum.toEnum(@raw)` decl, plus its `_scrml_init_set` reset-thunk,
  // const/derived siblings, and nested-arrow bodies), the RHS is emitted via
  // THIS AST walk, which left the call VERBATIM — the frozen enum object has no
  // `toEnum` method, so it threw `TypeError: Enum.toEnum is not a function` at
  // runtime (compile exit-0, SILENT). This is the AST-native twin of Pass 9.
  //
  // Gated to ctx.mode === "client": the server path's lowering + reachability-
  // gated server-bundle tables are owned by emit-server.ts generateServerJs
  // (ss22 item 5). The `Enum_toEnum` lookup table is already emitted into the
  // client bundle (emit-client.ts emitEnumLookupTables). The lowered form is
  // identical to rewriteEnumToEnum's output, but is built from the fully-emitted
  // structured arg — so it is ROBUST to nested-paren args (`Enum.toEnum(f(a,b))`)
  // that the Pass-9 `[^)]+` regex mishandles.
  if (ctx.mode === "client") {
    // Method form: `<PascalEnum>.toEnum(<arg>)` (single arg).
    if (
      node.args.length === 1 &&
      node.callee.kind === "member" &&
      !node.callee.optional &&
      node.callee.property === "toEnum" &&
      node.callee.object.kind === "ident" &&
      typeof (node.callee.object as IdentExpr).name === "string" &&
      /^[A-Z][A-Za-z0-9_]*$/.test((node.callee.object as IdentExpr).name)
    ) {
      const typeName = (node.callee.object as IdentExpr).name;
      const argExpr = emitExpr(node.args[0] as ExprNode, ctx);
      return `(${typeName}_toEnum[${argExpr}] ?? null)`;
    }
    // Function form: `toEnum(<PascalEnum>, <arg>)` (2 args, first a PascalCase ident).
    if (
      node.args.length === 2 &&
      node.callee.kind === "ident" &&
      (node.callee as IdentExpr).name === "toEnum" &&
      node.args[0] && node.args[0].kind === "ident" &&
      typeof (node.args[0] as IdentExpr).name === "string" &&
      /^[A-Z][A-Za-z0-9_]*$/.test((node.args[0] as IdentExpr).name)
    ) {
      const typeName = (node.args[0] as IdentExpr).name;
      const argExpr = emitExpr(node.args[1] as ExprNode, ctx);
      return `(${typeName}_toEnum[${argExpr}] ?? null)`;
    }
  }

  // §14.8.9 — `reveal("col")` field-level declassification (the SOLE admit path
  // past the protected-column egress sink). `<value>.reveal("col")` lowers to
  // the server runtime `_scrml_protect_reveal(<value>, "col")`, which stamps the
  // named column's provenance descriptor as declassified-at-this-value so the
  // egress serializer admits it. Greppable in source AND emitted handler.
  // Server-only (the descriptor + the sink live server-side); a `reveal` written
  // in client context falls through to ordinary call emission (a no-op there).
  if (
    ctx.mode === "server" &&
    node.callee.kind === "member" &&
    !node.callee.optional &&
    node.callee.property === "reveal" &&
    node.args.length === 1 &&
    node.args[0] && node.args[0].kind === "lit" &&
    (node.args[0] as LitExpr).litType === "string"
  ) {
    const obj = emitExpr(node.callee.object as ExprNode, ctx);
    const col = JSON.stringify((node.args[0] as LitExpr).value);
    return `_scrml_protect_reveal(${obj}, ${col})`;
  }

  // §59.12 (D4) — SET METHOD interception. A set is a map `[K: bool]` (a set
  // cell is ALSO in `mapVarNames`), so the SHARED methods `.has` / `.remove` and
  // the `.size` member already lower via the `_scrml_map_*` surface. This block
  // handles ONLY the set-NATIVE vocabulary, and FIRES BEFORE the map-method
  // interception below so the set spellings win for a set cell. The shared
  // methods are intentionally NOT handled here — they fall through to the map
  // path (which lowers them identically). §59.12 surface:
  //
  //   .add(k)        → _scrml_map_insert(s, k, true)   (the `true` membership
  //                    marker is compiler-internal — never author-visible)
  //   .elements()    → _scrml_map_keys(s)              (the ELEMENTS = map keys,
  //                    NOT the markers)
  //   .union/.intersect/.difference(t) → DELEGATE to the shipped `scrml:data`
  //                    value-canonical algebra (plain-array in/out; struct-
  //                    correct via §59.5), then rebuild a set: each result
  //                    element → `[k, true]` and `_scrml_map_from_entries`. ONE
  //                    algebra implementation — surfaced as methods, not
  //                    re-implemented (limit-primitives).
  if (
    node.callee.kind === "member" &&
    !node.callee.optional &&
    typeof node.callee.property === "string" &&
    mapSetLoweringBoundaryOk(node.callee.object, ctx)
  ) {
    // ss52 — reactive `@s` OR non-reactive local `s` set receiver.
    const setBareName = setCellBareName(node.callee.object, ctx);
    if (setBareName !== null) {
      const method = node.callee.property as string;
      const receiver = emitExpr(node.callee.object, ctx);
      const args = node.args.map(a => emitExpr(a as ExprNode, ctx));
      switch (method) {
        case "add":
          // `.add(k)` → map `.insert(k, true)`. The marker value is always
          // `true`; the set surface never exposes it.
          return `_scrml_map_insert(${receiver}, ${args[0]}, true)`;
        case "elements":
          // `.elements()` → the map's keys (the set elements, NOT the markers).
          return `_scrml_map_keys(${receiver})`;
        case "union":
        case "intersect":
        case "difference": {
          // Delegate to the shipped `scrml:data` value-canonical algebra
          // (`_scrml_stdlib.data.<fn>`), operating on the two sets' ELEMENT
          // arrays, then rebuild a set (map `[K: bool]`) from the result.
          const dataFn = method === "union" ? "union"
            : method === "intersect" ? "intersection"
            : "difference";
          const other = args[0];
          return `_scrml_map_from_entries(_scrml_stdlib.data.${dataFn}(` +
            `_scrml_map_keys(${receiver}), _scrml_map_keys(${other})` +
            `).map(function(_e) { return [_e, true]; }), false)`;
        }
        // `.has` / `.remove` / anything else — fall through to the map-method
        // interception (identical lowering for a set's shared surface).
      }
    }
  }

  // §59.7/§59.8 (D4) — map METHOD interception. `@m.<method>(…args)` where `m`
  // is a known value-native map (ctx.mapVarNames) lowers to the matching
  // `_scrml_map_<method>(m, …args)` PURE runtime helper (the write methods
  // return a NEW map; `@m = @m.insert(k, v)` rides the existing reactive-
  // reassignment path — `emitAssign` → `_scrml_reactive_set` — so NO new
  // reactivity is introduced). Mirrors the `.advance` interception below:
  // fires BEFORE the standard MemberExpr path, because the cell value is the
  // plain `{ __scrml_map, … }` object with no `.insert` method on it.
  //
  // The camelCase SURFACE method maps to the snake_case helper name
  // (`.getOr` → `_scrml_map_get_or`, `.insertAll` → `_scrml_map_insert_all`,
  // `.sortedBy` → `_scrml_map_sorted_by`).
  if (
    node.callee.kind === "member" &&
    !node.callee.optional &&
    typeof node.callee.property === "string" &&
    mapSetLoweringBoundaryOk(node.callee.object, ctx)
  ) {
    // ss52 — reactive `@m` OR non-reactive local `m` map receiver.
    const bareName = mapCellBareName(node.callee.object, ctx);
    if (bareName !== null) {
      const helper = MAP_METHOD_HELPERS[node.callee.property as string];
      if (helper) {
        const receiver = emitExpr(node.callee.object, ctx);
        const args = node.args.map(a => emitExpr(a as ExprNode, ctx));
        return `${helper}(${[receiver, ...args].join(", ")})`;
      }
      // A `@m.<unknown>(...)` call on a map cell whose method is not in the
      // surface table falls through to the standard member-call path (e.g. an
      // array method chained off `.entries()` would already have been emitted
      // by the recursive `.entries()` lowering; a genuinely-unknown method
      // surfaces as a runtime-undefined error, the loudest signal).
    }
  }

  // C13 §51.0.G — `.advance(.X)` interception for engine variables.
  //
  // Detect the AST shape:
  //   CallExpr {
  //     callee: MemberExpr { object: IdentExpr("@<varName>"), property: "advance" },
  //     args: [ <targetExpr> ]
  //   }
  // where `<varName>` is a known engine variable (per
  // ctx.engineVarNames, populated from collectEngineVarNames in
  // emit-reactive-wiring). Emit a runtime-helper call that reads the cell,
  // validates against the from-state's rule= entry in the compile-time-baked
  // table, and either commits or throws E-ENGINE-INVALID-TRANSITION.
  //
  // CRITICAL: this dispatch fires BEFORE the standard MemberExpr path —
  // emitting `_scrml_reactive_get("marioState").advance(...)` would fail at
  // runtime because the cell value is a bare variant string with no method.
  if (
    ctx.mode === "client" &&
    ctx.engineVarNames && ctx.engineVarNames.size > 0 &&
    node.callee.kind === "member" &&
    !node.callee.optional &&
    node.callee.property === "advance" &&
    node.callee.object.kind === "ident" &&
    typeof (node.callee.object as IdentExpr).name === "string" &&
    (node.callee.object as IdentExpr).name.startsWith("@") &&
    node.args.length === 1
  ) {
    const bareName = (node.callee.object as IdentExpr).name.slice(1);
    if (ctx.engineVarNames.has(bareName)) {
      const { emitEngineAdvanceCall } = require("./emit-engine.ts");
      // Bug #2 follow-up (s83-a7-bug-6) — detect the `.X.history` structured
      // restore-form on the argument. Mirrors emit-logic.ts:detectHistoryForm
      // applied to the advance call site. Shape: MemberExpr with property
      // "history" and an inner variant-bearing object (bare-dot ident OR
      // member-on-member). When detected, strip the `.history` suffix from
      // the target expression and pass isHistoryRestore=true.
      let arg0: any = node.args[0];
      let isHistoryRestore = false;
      if (
        arg0 && typeof arg0 === "object" &&
        arg0.kind === "member" && arg0.property === "history" &&
        arg0.object && typeof arg0.object === "object"
      ) {
        const inner = arg0.object;
        // Accept bare-dot ident `.Variant` or qualified `Type.Variant` /
        // `Outer.Type.Variant` chains. Reject calls / brackets / non-variant.
        if (
          (inner.kind === "ident" && typeof inner.name === "string" && inner.name.startsWith(".")) ||
          inner.kind === "member"
        ) {
          arg0 = inner;
          isHistoryRestore = true;
        }
      }
      const targetExpr = emitExpr(arg0, ctx);
      const imported = ctx.engineBindings?.get(bareName)?.port ? ctx.engineBindings.get(bareName)! : null;
      // §51.0.S (S155 batch 3) — PLANE STAMP (§51.0.G.1 / §51.0.S.2.5). When the
      // engine declares message arms AND the `.advance` argument is a literal
      // bare-variant whose name is in the engine's resolved `accepts=` message-
      // variant set, this is a MESSAGE-plane dispatch — route to
      // `_scrml_engine_dispatch_message` (runs the (state × message) arm,
      // resolves the target, transitions). Otherwise (state-plane variant, or
      // engine has no message arms) take the existing STATE-plane advance.
      //
      // The plane is decided STATICALLY at codegen: the typer (batch 2) already
      // resolved `accepts=` + verified the variant against exactly one plane
      // (§51.0.G.1 — ambiguous / unknown cases are compile errors there), so a
      // bare-variant arg that lands in the message-variant set is unambiguously
      // the message plane. No runtime membership check is emitted.
      const hasMessageArms = ctx.enginesWithMessageArms
        ? ctx.enginesWithMessageArms.has(bareName)
        : false;
      if (hasMessageArms) {
        const msgVariantSet = ctx.engineMessageVariants
          ? ctx.engineMessageVariants.get(bareName)
          : undefined;
        const argVariantName = extractAdvanceBareVariantName(node.args[0]);
        if (
          !isHistoryRestore &&
          argVariantName !== null &&
          msgVariantSet &&
          msgVariantSet.has(argVariantName)
        ) {
          const { emitEngineMessageDispatchCall, emitImportedEngineAdvance } = require("./emit-engine.ts");
          if (imported) return emitImportedEngineAdvance(imported, targetExpr, "message");
          return emitEngineMessageDispatchCall(
            bareName,
            targetExpr,
            ctx.enginesWithHooks ? ctx.enginesWithHooks.has(bareName) : false,
            ctx.enginesWithOnTimeout ? ctx.enginesWithOnTimeout.has(bareName) : false,
            ctx.enginesWithIdleWatchdog ? ctx.enginesWithIdleWatchdog.has(bareName) : false,
            ctx.enginesWithInternalRules ? ctx.enginesWithInternalRules.has(bareName) : false,
            ctx.enginesWithHistory ? ctx.enginesWithHistory.has(bareName) : false,
          );
        }
      }
      // s491 — where `.advance` used to be a plain member call (`lateEngineFacts`), a literal variant the
      // enum lacks keeps that call, which throws: under `rule=*` the checked call would commit it.
      if (isUnknownVariantTarget(arg0, ctx.engineBindings?.get(bareName))) {
        return `${emitExpr(node.callee, ctx)}(${emitExpr(node.args[0] as any, ctx)})`;
      }
      if (imported) return require("./emit-engine.ts").emitImportedEngineAdvance(imported, targetExpr, "state", isHistoryRestore);
      // B17.4 — pass hasHooks so the wrap (capture pre-write + fire-hooks-post)
      // is emitted only when this engine has at least one effect=/<onTransition>
      // arm. Tree-shake: hookless engines emit the bare runtime helper call.
      const hasHooks = ctx.enginesWithHooks ? ctx.enginesWithHooks.has(bareName) : false;
      // A5-4 (§51.0.M) — pass hasOnTimeoutElements so the helper threads the
      // per-engine timers-table identifier through. Engines without any
      // <onTimeout> emit the 3-arg form (no timer arg).
      const hasOnTimeout = ctx.enginesWithOnTimeout ? ctx.enginesWithOnTimeout.has(bareName) : false;
      // A5-6 (§51.0.R, S77) — pass hasIdle so the helper threads the per-
      // engine watchdog config identifier as the 5th arg. Tree-shake when
      // engine has no <onIdle>.
      const hasIdle = ctx.enginesWithIdleWatchdog ? ctx.enginesWithIdleWatchdog.has(bareName) : false;
      // A5-7 Wave 2.2 (§51.0.O, Bug #4 fix) — pass hasInternal so the helper
      // threads the per-engine internal transition table identifier as the
      // trailing (6th) arg. Tree-shake when engine has no `internal:rule=`.
      const hasInternal = ctx.enginesWithInternalRules ? ctx.enginesWithInternalRules.has(bareName) : false;
      // A5-7 Wave 2.3 (§51.0.N, Bug #3) — pass hasHistory so the helper
      // threads the per-engine history-map identifier as the trailing (7th)
      // arg. Tree-shake when engine has no composite `history` state-child.
      const hasHistory = ctx.enginesWithHistory ? ctx.enginesWithHistory.has(bareName) : false;
      return emitEngineAdvanceCall(bareName, targetExpr, hasHooks, hasOnTimeout, hasIdle, hasInternal, hasHistory, isHistoryRestore);
    }
  }

  // Bug 2 (S95) — `.Variant(args)` bare-dot payload-variant constructor.
  //
  // Without this dispatch, `emitIdent` lowers a bare-dot uppercase ident
  // (`.Variant`) to its string tag (`"Variant"`), and the surrounding CallExpr
  // emits `"Variant"(args)` — calling a string as a function (runtime TypeError).
  // Bare-dot ident is the §14.10 / §18.0.3 inference shape; when it appears as
  // a CallExpr callee, it can only be a payload-bearing constructor (unit
  // variants never carry parens).
  //
  // Canonical shape per SPEC §51.3.2 (Implementation notes, landed S22):
  //   `Shape.Circle(10)` → `{ variant: "Circle", data: { r: 10 } }`
  // The runtime cell value for payload-bearing variants IS this tagged-object
  // shape (matches §19.3.2 `fail` minus the `__scrml_error` sentinel; one
  // runtime dispatches both error and regular variants by `.variant`).
  //
  // Codegen lowers `.Circle(10)` to the inline tagged-object literal directly
  // (rather than indirecting through the enum's constructor function) so:
  //   1. No dependency on the EnumName-frozen-object being in scope at the
  //      call site (escape-hatch contexts, server boundary, IIFE chains).
  //   2. Self-contained — the constructor's emit is purely the field-name
  //      registry lookup populated at file-init by buildVariantFieldsRegistry.
  //   3. Mirrors the existing rewrite-path policy for bare-dot unit variants:
  //      collapse to the canonical runtime literal at emit time.
  //
  // Field-name resolution uses the module-level variant-fields registry
  // (emit-control-flow.ts:getVariantFieldSchema). When the variant has a
  // declared field list, the emit pairs each positional argument with the
  // declared field name. When the variant is unknown or in the collision
  // set (same name across two enums in one file), we fall through to the
  // generic emission path — qualified `Enum.Variant(args)` will dispatch
  // via the standard MemberExpr emit, which works correctly because the
  // frozen enum object's `Variant` property IS a constructor function.
  //
  // The qualified `Enum.Variant(args)` shape continues to work via the
  // standard MemberExpr → CallExpr emission — `Enum.Variant` resolves to the
  // frozen enum's constructor function (per `emit-client.ts:emitEnumVariantObjects`),
  // and `(args)` invokes it. No change needed for the qualified form.
  if (
    node.callee.kind === "ident" &&
    typeof (node.callee as IdentExpr).name === "string"
  ) {
    const ident = node.callee as IdentExpr;
    const name = ident.name;
    if (
      name.length >= 2 &&
      name.charCodeAt(0) === 46 /* . */ &&
      name.charCodeAt(1) >= 65 && name.charCodeAt(1) <= 90 /* A-Z */
    ) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getVariantFieldSchema } = require("./emit-control-flow.ts") as {
        getVariantFieldSchema: (variantName: string) => string[] | null;
      };
      const variantName = name.slice(1);
      // g-server-fn-bare-dot-payload-variant — the emit-control-flow registry
      // (getVariantFieldSchema) is populated by setVariantFieldsForFile, which
      // runs on the CLIENT emit pass ONLY. On the SERVER pass it returns null,
      // so a bare-dot payload constructor `.Variant(args)` inside a
      // `server function` body fell through to the broken `"Variant"(args)`
      // string-as-function emission (runtime `TypeError: "Variant" is not a
      // function`). The rewriter registry carries the identical field schema and
      // IS populated on BOTH passes (setVariantFieldsForRewriter runs in
      // generateClientJs AND generateServerJs), so consult it as a FALLBACK to
      // resolve the field names on the server pass. Fallback only: on the client
      // the primary lookup hits first (byte-identical output), and the fail /
      // match binding paths that also read getVariantFieldSchema are left
      // untouched (they keep their existing null-schema server behavior).
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getVariantFieldSchemaFromRewriter } = require("./rewrite.ts") as {
        getVariantFieldSchemaFromRewriter: (variantName: string) => string[] | null;
      };
      // §14.10 / S438 review F2 — TS resolved this bare variant against its
      // position's type (annotation, param, return, field) and stamped THAT
      // enum's field list; it wins over the by-name registries, where a
      // same-named variant of another enum can shadow it.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { isShadowedVariantName } = require("./emit-control-flow.ts") as {
        isShadowedVariantName: (variantName: string) => boolean;
      };
      const stamped = (ident as unknown as { __variantFields?: unknown }).__variantFields;
      // S438 review N3 — a name BOTH a local enum and an imported enum declare
      // with different fields, at a position TS did not type (a reassignment, a
      // match-arm result, …): picking the local enum by name (pre-F11) is a
      // silent guess the matching side now contradicts. Never guess: §14.10's
      // E-VARIANT-AMBIGUOUS, the same resolution the typed positions apply.
      if (!Array.isArray(stamped) && isShadowedVariantName(variantName)) {
        _tildeUnresolvedErrors.push(new CGError(
          "E-VARIANT-AMBIGUOUS",
          `E-VARIANT-AMBIGUOUS: Bare variant \`.${variantName}\` is declared by a local enum AND by an ` +
          `imported enum with different payload fields, and this position does not fix which one is ` +
          `meant (§14.10). Qualify the constructor — write \`<Enum>.${variantName}(…)\` naming the enum ` +
          `you mean.`,
          _tildeDiagSpan(ident),
          "error",
        ));
        return `undefined /* E-VARIANT-AMBIGUOUS: .${variantName} */`;
      }
      // S446 — an UNSTAMPED constructor: TS did not type its position (a call
      // argument whose callee is in another file / untyped / a method, an
      // untyped return, an untyped reassignment). A variant name only an
      // IMPORTED enum declares is then a guess — the by-name hit need not be
      // the enum the value flows into (`yOf(mk())` with `fn mk() { return
      // .Neg(6) }`, `yOf(o: Other)` elsewhere, `Expr.Neg(x)` imported) — so it
      // is left unlowered (the pre-F11 loud `"V"(…)`), never a silent wrong
      // payload. Local enum names keep the pre-F11 by-name lookup.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { isImportedOnlyVariantName } = require("./emit-control-flow.ts") as {
        isImportedOnlyVariantName: (variantName: string) => boolean;
      };
      const byNameRefused = !Array.isArray(stamped) && isImportedOnlyVariantName(variantName);
      const fieldNames = Array.isArray(stamped)
        ? (stamped as string[])
        : byNameRefused
          ? null
          : (getVariantFieldSchema(variantName) ?? getVariantFieldSchemaFromRewriter(variantName));
      if (fieldNames !== null) {
        // Emit `{ variant: "X", data: { field0: arg0, field1: arg1, ... } }`.
        // Truncate to min(args.length, fieldNames.length) so an over-long
        // call (extra args ignored) or under-long call (missing args lower
        // to `undefined`, which is later normalized at the wire layer per
        // §57) both produce valid JS. The type-checker's earlier passes
        // catch arity mismatches as E-TYPE-* — by codegen, the call is
        // arity-aligned in well-typed programs.
        // S142 gate-tail (parity with rewrite.ts:_rewritePayloadVariantConstructorCalls):
        // named-field construction `.X(field: value)` (§18.7 named form). When
        // an emitted arg is already in `name: value` form, the field name is on
        // the arg — emit it verbatim instead of re-prefixing with the positional
        // fieldNames[i] (which produced the malformed `field: field: value`).
        const NAMED_ARG_RE = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:(?!:)\s*([\s\S]+)$/;
        const argExprs = node.args.map(a => emitExpr(a, ctx));
        const pairCount = Math.min(argExprs.length, fieldNames.length);
        const pairs: string[] = [];
        for (let i = 0; i < argExprs.length; i++) {
          const named = argExprs[i].match(NAMED_ARG_RE);
          if (named) {
            pairs.push(`${named[1]}: ${named[2].trim()}`);
          } else if (i < pairCount) {
            pairs.push(`${fieldNames[i]}: ${argExprs[i]}`);
          }
        }
        const dataLiteral = pairs.length === 0 ? "{}" : `{ ${pairs.join(", ")} }`;
        return `{ variant: ${JSON.stringify(variantName)}, data: ${dataLiteral} }`;
      }
      // Unknown variant or collision — fall through to the generic emit. The
      // generic path emits `"Variant"(args)` for bare-dot which is broken JS,
      // but the typer should have rejected an unknown-variant call upstream
      // (E-VARIANT-AMBIGUOUS / E-TYPE-063 at B20); reaching this fall-through
      // implies an upstream gap, not a codegen contract.
    }
  }

  // §51.14 replay(@target, @log[, index]) → _scrml_replay("target", _scrml_reactive_get("log"), index?)
  // The target's @-ref becomes a name string literal (not its value) so the
  // runtime helper knows which reactive-store slot to write. Matched before
  // the generic emitExpr pass on children so @target stays literal.
  if (node.callee.kind === "ident" && node.callee.name === "replay" && node.args.length >= 2) {
    const targetArg = node.args[0];
    const logArg = node.args[1];
    if (
      targetArg.kind === "ident" && typeof (targetArg as { name: string }).name === "string"
      && (targetArg as { name: string }).name.startsWith("@")
      && logArg.kind === "ident" && typeof (logArg as { name: string }).name === "string"
      && (logArg as { name: string }).name.startsWith("@")
    ) {
      const targetName = (targetArg as { name: string }).name.slice(1);
      const logExpr = emitExpr(logArg, ctx);  // normal @-ref emission
      const indexPart = node.args.length >= 3
        ? `, ${emitExpr(node.args[2], ctx)}`
        : "";
      return `_scrml_replay(${JSON.stringify(targetName)}, ${logExpr}${indexPart})`;
    }
    // Malformed replay call (args not both @-refs) — fall through to the
    // generic emit path. Slice 2 validation will surface this as a compile
    // error.
  }

  // Phase-2 colorless-async — async-callback collection-method combinator
  // lowering (DD colorless-async-boundaries §2 position 1, FORK 1, ratified S259).
  // A CLEAN-FAMILY method (some/every/find/findIndex/filter/map/forEach/reduce/
  // flatMap) called with an ASYNC callback (its body transitively reaches a
  // Promise-returning primitive, detected via the SAME async classifier the
  // auto-await uses) has no place for `await` inside the SYNC callback body a
  // native `.method` demands — a bare `hs.some(h => verifyPassword(pw,h))` ships a
  // truthy Promise (accept-all bug). Lower to `await _scrml_<method>Async(coll,
  // asyncCb)` — a sequential for-await combinator (iteration order + early-exit
  // preserved, NOT Promise.all) injected on-use. The callback is RE-EMITTED async
  // so its inner async call auto-awaits. `.sort` is deliberately NOT in the clean
  // family (async merge-sort is O(n log n) async compares, no native reuse — DD
  // FORK 2) and falls through to the existing E-ASYNC-STDLIB-IN-SYNC-CALLBACK
  // fail-closed backstop. A SYNC callback fails `callbackReachesAsync` and stays
  // the native `.method` — the overwhelming common case is byte-unchanged.
  if (
    node.callee.kind === "member" &&
    !node.callee.optional &&
    typeof node.callee.property === "string" &&
    ASYNC_COMBINATOR_METHODS.has(node.callee.property) &&
    node.args.length >= 1
  ) {
    // A value-native map/set cell receiver is not an array — its clean-family-named
    // methods (none exist today) are never array combinators. Guard against a
    // future collision. Covers a server-fn LOCAL map/set too (Part A) via the
    // shared boundary gate, not just the client reactive path.
    const isMapSetReceiver =
      mapSetLoweringBoundaryOk(node.callee.object, ctx) &&
      (mapCellBareName(node.callee.object, ctx) !== null ||
        setCellBareName(node.callee.object, ctx) !== null);
    if (
      !isMapSetReceiver &&
      callbackReachesAsync(node.args[0], (nm) => combinatorIsAsyncName(nm, ctx))
    ) {
      const method = node.callee.property;
      const receiverExpr = emitExpr(node.callee.object, ctx);
      // Re-emit the callback ASYNC. A lambda body becomes an async fn body (its
      // inner async call is awaited via emitLambda's peerAwaitable=isAsync). A bare
      // async-fn ident is already awaitable inside the combinator's `await cb(...)`.
      // clientAsyncBody:true so the CLIENT stdlib auto-await fires in the callback.
      const cbNode = node.args[0] as ExprNode;
      const cbCtx: EmitExprContext =
        ctx.mode === "client" ? { ...ctx, clientAsyncBody: true } : ctx;
      const cbEmit =
        cbNode.kind === "lambda"
          ? emitExpr({ ...(cbNode as LambdaExpr), isAsync: true }, cbCtx)
          : emitExpr(cbNode, cbCtx);
      // Forward any trailing args (reduce's initial value; a rare thisArg is
      // harmlessly ignored by the non-reduce combinator signatures).
      const restArgs = node.args.slice(1).map((a) => emitExpr(a as ExprNode, ctx));
      const combinatorCall = `_scrml_${method}Async(${[receiverExpr, cbEmit, ...restArgs].join(", ")})`;
      // The combinator call is itself an awaitable position (it returns a Promise).
      // If the ENCLOSING position is non-awaitable (a raw escape-hatch / param
      // default) fail closed — record + emit bare — mirroring the peer/stdlib
      // branches. (A nested async callback resolves recursively: the outer callback
      // is itself detected async and re-emitted async, so its body IS awaitable.)
      if (ctx.peerAwaitable === false) {
        if (ctx.mode === "server") {
          _serverAsyncClassifier?.syncCallSink?.push({
            name: `${method}(…) async-callback combinator`,
            span: anchorDiagnosticSpan(node.span, ctx.stmtSpan),
          });
        }
        return combinatorCall;
      }
      return `await ${combinatorCall}`;
    }
  }

  // KNOWN-DISCARD-HOF colorless-async (S279 over-fire fix) — a BARE-IDENT call to a
  // global fire-and-forget scheduler that STRUCTURALLY DISCARDS its callback's
  // return (`setTimeout`/`setInterval`/`setImmediate`/`queueMicrotask`/
  // `requestAnimationFrame`/`requestIdleCallback` — KNOWN_DISCARD_HOF). An async
  // callback here has an UNREACHABLE value-coercion hazard (the timer ignores the
  // return), so instead of fail-closing on the inner async call, MIRROR the
  // combinator lowering: re-emit the callback lambda ASYNC (`{ ...lambda, isAsync:
  // true }`) so its inner async call auto-awaits INSIDE the async callback — exactly
  // as the combinator branch does. The HOF call ITSELF is NOT awaited (it returns a
  // timer id, not a Promise). A member callee (`obj.setTimeout`) never matches — the
  // discard semantics are only known for the globals; a shadowing local is excluded
  // by the one file-level predicate `isGlobalSchedulerCallee` (S466 r7, §13.2 — any binding
  // of the name anywhere in the file withdraws the exemption). NON-async-lambda args (the delay/options) emit unchanged, so
  // the common `setTimeout(() => syncFn(), 0)` is byte-identical.
  if (
    node.callee.kind === "ident" &&
    !node.optional &&
    typeof node.callee.name === "string" &&
    isGlobalSchedulerCallee(node.callee.name) &&
    node.args.length >= 1
  ) {
    const isAsyncName = (nm: string) => combinatorIsAsyncName(nm, ctx);
    const hasAsyncLambdaArg = node.args.some(
      (a) => a.kind === "lambda" && callbackReachesAsync(a, isAsyncName),
    );
    if (hasAsyncLambdaArg) {
      // clientAsyncBody:true so the CLIENT stdlib auto-await fires in the re-emitted
      // async callback (mirrors the combinator branch's callback context).
      const cbCtx: EmitExprContext =
        ctx.mode === "client" ? { ...ctx, clientAsyncBody: true } : ctx;
      const hofCallee = emitReceiver(node.callee, ctx);
      const hofArgs = node.args
        .map((a) =>
          a.kind === "lambda" && callbackReachesAsync(a, isAsyncName)
            ? emitExpr({ ...(a as LambdaExpr), isAsync: true }, cbCtx)
            : emitExpr(a, ctx),
        )
        .join(", ");
      return `${hofCallee}(${hofArgs})`;
    }
  }

  // A called `x.variant(…)` is a method call (its `this` is `x`), not a tag read (emitPlace).
  const callee = (node.callee.kind === "member" && (node.callee as MemberExpr).property === "variant") ||
      (node.callee.kind === "index" && isVariantKeyLit((node.callee as IndexExpr).index))
    ? emitPlace(node.callee, ctx)
    : emitReceiver(node.callee, ctx);
  const args = node.args.map(a => emitExpr(a, ctx)).join(", ");

  // s440-sync-callback-async-helper — an async function passed BY REFERENCE to a
  // collection method that invokes it synchronously, consumes the result, and has no
  // async combinator (`SYNC_CALLBACK_CONSUMER_METHODS`: `.sort` — DD FORK 2 — and
  // friends): `xs.sort(inner)` compares Promises. The consuming call is not one the
  // compiler can await, in ANY position, so the site fails closed. (A user HOF is
  // NOT flagged — it may await what it is given; see the set's doc.) The client /
  // library drains catch the same shape structurally; this record covers the server
  // route-handler bodies, which have no drain of their own.
  if (isSyncCallbackConsumerCall(node)) {
    for (const a of node.args) {
      if (a.kind !== "ident") continue;
      const local = localFnRefOf(a);
      if (local) {
        if (local.async) recordAsyncSyncCallSite(local.name, local.root, a.span, ctx);
        continue;
      }
      // s441 (FP2) — the binding in scope is a SYNC nested fn that merely shares
      // an async name (`function verifyPassword(a, b) { return a - b }`).
      if (localSyncShadowOf(a)) continue;
      const nm = (a as IdentExpr).name;
      if (combinatorIsAsyncName(nm, ctx)) recordAsyncSyncCallSite(nm, outerAsyncRootOf(nm, ctx), a.span, ctx);
    }
  }

  // s440-sync-callback-async-helper — a call to a NESTED helper function. The
  // file-scope async sets (`clientAsyncFnNames`, `serverFnNames`, the stdlib
  // classifier) cannot see a function declared inside another; the pre-pass
  // (`local-async-fns.ts`, run by every emitter before a body is emitted) resolved
  // this callee lexically and recorded whether the compiler emits it `async`.
  //   - async, awaitable position     → `await inner(…)` (§13.2: every async call site)
  //   - async, NON-awaitable position → bare + RECORD → fail closed, with the code the
  //     helper's root names (a peer server fn → E-SERVER-FN-IN-SYNC-CALLBACK; stdlib
  //     / `?{}` → E-ASYNC-STDLIB-IN-SYNC-CALLBACK). Before s440 this emitted
  //     `xs.some(x => inner(x))` bare with no diagnostic: a Promise per element,
  //     always truthy — `.some` true for EVERY input.
  // A call resolving to a SYNC nested function carries NO mark (fix round, F1) and
  // falls through to the name-based branches below: if its name is also an async
  // outer name it is awaited / failed closed as that name would be. Never demoted
  // to a plain call — a wrong shadow decision there shipped an unawaited
  // `verifyPassword` (every password accepted) in the first draft.
  const _localCallee = localCalleeOf(node);
  if (_localCallee && _localCallee.async) {
    if (ctx.peerAwaitable === false) {
      recordAsyncSyncCallSite(_localCallee.name, _localCallee.root, node.span, ctx);
      return `${callee}(${args})`;
    }
    return `await ${callee}(${args})`;
  }
  // s441 (g-sync-local-with-async-name-treated-async) — the callee CERTAINLY
  // resolves to a SYNC nested function that shares an async outer name. Where
  // `await` is illegal (a sync callback, a `.sort` comparator) the call is a plain
  // sync call — nothing to fail closed on. In an awaitable position it keeps the
  // name-based treatment below (an `await` of a sync value is the same value), so
  // this mark can never remove an await.
  if (ctx.peerAwaitable === false && localSyncShadowOf(node)) {
    return `${callee}(${args})`;
  }

  // §20.5 (S265, i29e) — `session` server-builtin method calls. Inside a
  // server-escalated fn body `session.set(key, value)` / `session.get(key)` /
  // `session.destroy()` lower to the per-request session context the compiler
  // binds on the Request (`_scrml_req._scrml_sess`) via the cookie-session
  // wrapper (`_scrml_session_cookie_wrap`, emit-server). The WRITE half — store
  // update + `Set-Cookie: scrml_sid=…` — is committed by that wrapper at the
  // response seam AFTER the body runs, so multiple `session.set` calls coalesce
  // to ONE store record + ONE cookie. Here we only emit the accessor call; the
  // request param is always named `_scrml_req` in the route handler that hosts
  // the body. SERVER mode only — a client-side `session.*` reference is
  // E-SCOPE-012 (type-system.ts), never reaching codegen. NOTE (S239 FIX 11): a
  // user local `let session = …` binds cleanly today (the reserved-binding
  // E-SCOPE-010 is spec-ahead, not fired — see SPEC §20.5); the `declaredNames`
  // guard is what actually steps the builtin aside so the user's local is honored.
  // B2.3 (S266): lowered REGARDLESS of the callee-member `optional` — the
  // `_scrml_req._scrml_sess` receiver is ALWAYS defined server-side, so a
  // `session?.set(…)` / `session?.destroy?.()` callee-`?.` is moot; without this,
  // `astUsesSessionWrite` still emitted the durable store but the WRITE lowered to a
  // bare `session?.set(…)` that never ran (the establishment silently no-op'd).
  // B2.5 (S266): the `_sessionShadowedInFile` disjunct closes the file-scope
  // `let session` hijack the per-handler `declaredNames` set alone missed.
  if (
    ctx.mode === "server" &&
    node.callee.kind === "member" &&
    (node.callee as MemberExpr).object.kind === "ident" &&
    ((node.callee as MemberExpr).object as IdentExpr).name === "session" &&
    ((node.callee as MemberExpr).property === "set" ||
      (node.callee as MemberExpr).property === "get" ||
      (node.callee as MemberExpr).property === "destroy") &&
    !(_sessionShadowedInFile || (ctx.declaredNames && ctx.declaredNames.has("session")))
  ) {
    // B5 (S266) — reserved-key guard, compile-time half. A LITERAL
    // `session.set("csrfToken", …)` is the obvious mass-assignment attempt on the
    // compiler-owned §40.2 synchronizer token; surface it as a clean build error
    // rather than a silent runtime no-op. The RUNTIME guard (emit-server's
    // `set()`) is the load-bearing defense — it also catches a DYNAMIC key
    // (`session.set(userKey, v)`) this literal check cannot see. Recorded on the
    // same session-diagnostic sink E-SESSION-VALUE uses (drained post server-emit).
    if (
      (node.callee as MemberExpr).property === "set" &&
      node.args.length >= 1 &&
      node.args[0].kind === "lit" &&
      (node.args[0] as LitExpr).litType === "string" &&
      (node.args[0] as LitExpr).value === "csrfToken"
    ) {
      recordRefusedLowering(new CGError(
        "E-SESSION-RESERVED-KEY",
        "E-SESSION-RESERVED-KEY: `csrfToken` is a compiler-owned session key (the " +
        "§40.2 server-authoritative CSRF synchronizer token) and cannot be set via " +
        "`session.set(\"csrfToken\", …)`. Writing it would let a caller pin the CSRF " +
        "token to a known value, defeating the double-submit check. Remove the write; " +
        "the compiler mints + persists the token. (`userId` / `role` remain writable.)",
        _tildeDiagSpan(node as unknown as IdentExpr),
        "error",
      ), node);
    }
    // Lowered unconditionally in server mode; emit-server's post-emission scan
    // (S239 FIX 6) fires E-SESSION-CONTEXT if this `_scrml_req._scrml_sess` ref
    // lands OUTSIDE a cookie-wrapped web-app route handler (SSE / `<endpoint>` /
    // peer / serverLoad / `<machine>` / headless) — where the context is absent.
    return `_scrml_req._scrml_sess.${(node.callee as MemberExpr).property}(${args})`;
  }

  // Issue #1 (parent scrmlTS) — server-fn → sibling server-fn in-process call.
  // The per-fn route handler (`_scrml_handler_*`) is a Request->Response wrapper,
  // NOT a plain callable, so a body-level `nextOrder()` reference had no binding
  // ("nextOrder is not defined" at runtime). emit-server.ts emits a plain
  // `async function <name>(<params>) { ... }` peer callable for each composed
  // server fn and registers the name in `ctx.serverFnNames`; here we resolve the
  // call to that peer and `await` it (the peer is async — without the await the
  // body leaks an unawaited Promise into downstream SQL/params). This is placed
  // BEFORE the navigate/render/log builtin lowerings so a server fn that shadows
  // a builtin name dispatches to the user's peer, not the builtin. Only fires in
  // server-mode emission; a local of the same name shadows the peer.
  if (
    ctx.mode === "server" &&
    node.callee.kind === "ident" &&
    typeof node.callee.name === "string" &&
    (
      // Direct sibling-peer call: `nextOrder()` where `nextOrder` is a peer and
      // is NOT shadowed by a local of the same name.
      (ctx.serverFnNames != null &&
        ctx.serverFnNames.has(node.callee.name) &&
        !(ctx.declaredNames != null && ctx.declaredNames.has(node.callee.name)))
      // #284 — INDIRECT peer call through a first-class-reference alias. The alias
      // IS itself a declared local, so the `declaredNames` shadow guard does NOT
      // apply; the resolver that built this set was already shadow-aware.
      || (ctx.serverFnPeerAliasNames != null &&
        ctx.serverFnPeerAliasNames.has(node.callee.name))
    )
  ) {
    // The peer is async, so it must be `await`ed — but ONLY where `await` is
    // valid. `ctx.peerAwaitable === false` marks a non-awaitable position (a
    // synchronous callback body, or ANY parameter default — `await` is illegal
    // in a default even in an async function). There we emit a bare call and
    // RECORD the site: a bare server-fn call returns an unawaited Promise, which
    // is a bug, so emit-server raises E-SERVER-FN-IN-SYNC-CALLBACK from this
    // record. This single `peerAwaitable` decision is the source of truth for
    // BOTH the lowering and the diagnostic (no second classifier to drift).
    // (`isAwaitedPeerCall` mirrors this exact condition + `peerAwaitable !==
    // false` so emitReceiver can wrap an await form used as a receiver.)
    // S462 P0 F1 — an optional call (`isOk?.(x)`) is awaited like `isOk(x)`;
    // it used to be emitted bare (a truthy Promise in `if (!isOk?.(x))`).
    const _open = node.optional ? "?.(" : "(";
    if (ctx.peerAwaitable === false) {
      if (ctx.syncPeerCalls) ctx.syncPeerCalls.push({ name: node.callee.name, span: anchorDiagnosticSpan(node.span, ctx.stmtSpan) });
      return `${callee}${_open}${args})`;
    }
    return `await ${callee}${_open}${args})`;
  }

  // #284 dispatch-table await — a DIRECT dispatch call `t[k](...)` / `t.k(...)`
  // on a peer-bearing dispatch table. The callee is a member/index expr, not a
  // bare ident, so the branch above (which keys on `node.callee.kind === "ident"`)
  // never fired and the async peer member leaked an unawaited Promise (`[object
  // Promise]` interpolated into a template, a bound Promise breaking a SQL param).
  // Await it exactly as the bare-peer path does, honouring the same non-awaitable
  // position guard (`peerAwaitable === false` → bare + record the fail-closed
  // site; the object ident stands in as the callee name in the diagnostic).
  if (isDispatchPeerCall(node, ctx)) {
    if (ctx.peerAwaitable === false) {
      const _objName = ((node.callee as MemberExpr | IndexExpr).object as { name?: string }).name;
      if (ctx.syncPeerCalls && typeof _objName === "string") ctx.syncPeerCalls.push({ name: _objName, span: anchorDiagnosticSpan(node.span, ctx.stmtSpan) });
      return `${callee}(${args})`;
    }
    return `await ${callee}(${args})`;
  }

  // Seam-A colorless-async Gap 2 (GITI-037) — the CLIENT analogue of the server
  // peer branch above: a client fn calling a LOCAL CLIENT peer that is
  // transitively async (`clientAsyncFnNames`) must `await` it, else the peer's
  // Promise leaks (`const ok = middle(obj)` where `middle` awaits an async
  // `leaf` yields `undefined`). The two sets ARE disjoint (server fns are
  // excluded from clientAsyncFnNames), so a SERVER-fn call never matches here —
  // it is handled by the sibling U1 branch immediately below.
  // A local of the same name shadows the peer. peerAwaitable === false (sync
  // callback / param default) records the site for the fail-closed drain.
  //
  // CORRECTION (U1, dpa-020) — this comment previously claimed a client
  // server-fn call "goes through the emit-functions fetch stub (already
  // awaited), never here". The disjointness half is true; the "already awaited"
  // half was FALSE and encoded the bug. The fetch stub is `async` but the CALL
  // SITE is emitted bare: the stub NAME does not exist yet at emit time (the
  // whole-buffer `post-fn-name-mangle` in emit-client.ts renames `loadRows` →
  // `_scrml_fetch_loadRows_4` AFTER every emitter runs), so the emitter could
  // not see it was emitting a server call. The `await` was instead retrofitted
  // downstream by post-hoc string/AST injectors — which reach statement position
  // only, and therefore MISS receiver-tail (`loadRows().length`), nested-argument
  // (`pick(loadRows())`), and the whole `emitFnShortcutBody` path (a return-typed
  // `function`, which bypasses scheduleStatements entirely). Each missed
  // position is silent: a `.field` read off a pending Promise is `undefined`,
  // exit 0, no diagnostic. That is the gap-per-position machine dpa-020 names.
  if (
    ctx.mode === "client" &&
    node.callee.kind === "ident" &&
    typeof node.callee.name === "string" &&
    ctx.clientAsyncFnNames != null &&
    ctx.clientAsyncFnNames.has(node.callee.name) &&
    !(ctx.declaredNames != null && ctx.declaredNames.has(node.callee.name))
  ) {
    const _open = node.optional ? "?.(" : "("; // S462 P0 F1 — optional call awaited too
    if (ctx.peerAwaitable === false) {
      if (ctx.syncPeerCalls) ctx.syncPeerCalls.push({ name: node.callee.name, span: anchorDiagnosticSpan(node.span, ctx.stmtSpan) });
      return `${callee}${_open}${args})`;
    }
    return `await ${callee}${_open}${args})`;
  }

  // U1 (dpa-020) — THE CLIENT SERVER-FN CALL. The sibling of the three await
  // branches above, on the one async surface that had no emitter branch: a
  // CLIENT-mode call to a SERVER-boundary fn. §13.2 requires `await` at EVERY
  // such call site; awaiting HERE — in the emitter, at the choke point every
  // position already flows through — replaces retrofitting it downstream per
  // position, which is what manufactured one silent gap per position.
  //
  // `isClientServerFnCall` carries the gate (client mode + an `async` host via
  // `clientAsyncBody` + unshadowed ident in `ctx.serverFnNames`); see its
  // doc-comment for why that gate can only suppress an await, never strand one.
  // `emitReceiver` consumes the SAME predicate so a receiver-position call is
  // paren-wrapped `(await loadRows()).length` rather than mis-parsed.
  //
  // The emitted callee is still the SOURCE name; emit-client.ts's
  // `post-fn-name-mangle` rewrites it to the fetch stub afterwards. Its regex
  // matches a name followed by `(`, which `await loadRows()` still satisfies,
  // so the rename lands on `await _scrml_fetch_loadRows_4()` as intended.
  //
  // FAIL-CLOSED — `peerAwaitable === false` marks a position where `await` is
  // ILLEGAL (a synchronous `.map`/`.filter` callback body, or ANY parameter
  // default, where `await` is illegal even inside an async fn). Emit bare and
  // RECORD the site, exactly as the server-peer and client-peer branches do:
  // a bare server call hands back an unawaited Promise, so the recorded site
  // drives the fail-closed diagnostic rather than shipping a silent leak.
  if (isClientServerFnCall(node, ctx)) {
    if (ctx.peerAwaitable === false) {
      if (ctx.syncPeerCalls) ctx.syncPeerCalls.push({ name: node.callee.name as string, span: anchorDiagnosticSpan(node.span, ctx.stmtSpan) });
      return `${callee}(${args})`;
    }
    return `await ${callee}(${args})`;
  }

  // Issue #26 (P0 auth-bypass) — auto-await a statically-known Promise-returning
  // stdlib import call in SERVER-mode emission. scrml has no `async`/`await`
  // source surface (compiler-managed CPS), so source cannot force the await; an
  // unawaited `verifyPassword(...)` / `hashPassword(...)` leaks a truthy Promise.
  // Symptoms: a `const ok = verifyPassword(...)` predicate makes `if (!ok)` never
  // fire (every password accepted — auth bypass), and a `${hashPassword(...)}`
  // INSERT stores a stringified Promise (`[object Promise]`) instead of the
  // Argon2 digest. Awaiting here — the SAME treatment `?{}` SQL already gets —
  // covers EVERY shape uniformly: decl init, `if (!verifyPassword(...))`
  // predicate, `${hashPassword(...)}` SQL interpolation, nested call arg, and a
  // bare statement. Placed AFTER the sibling-server-fn peer branch (a name is an
  // import OR a same-file peer, never both) and BEFORE the navigate/render/log
  // builtin lowerings. Gated on:
  //   - `mode === "server"` — the surface the security bug lives on; the enclosing
  //     server-fn body is always emitted inside `await (async () => {...})()`.
  //   - `isStdlibAsyncCallee` — resolves the callee to a stdlib `isAsync` export
  //     under `<repo>/stdlib/` (Q5 carve-out). Sync stdlib calls and user-source
  //     `async function` do NOT match, so `await` is never over-applied.
  // An `await` on a non-Promise would be a JS no-op anyway, but the classifier
  // targets exactly the async surfaces so sync emission is byte-identical.
  //
  // FAIL-CLOSED (Finding 2, S239 adversarial review) — mirrors the peer branch's
  // `peerAwaitable === false` handling. Where `await` is NOT syntactically valid
  // (a synchronous `.some`/`.find`/`.filter`/`.map` callback body, a nested
  // lambda, or ANY parameter default — `await` is illegal in a default even in
  // an async fn), an async-stdlib call CANNOT be auto-awaited. Emitting it BARE
  // ships a truthy Promise: `hashes.some(h => verifyPassword(pw, h))` returns
  // `true` for a wrong password (every Promise is truthy) → `if (!any)` never
  // fires → accept-all auth bypass, with ZERO diagnostics. Pre-Finding-2 the
  // `peerAwaitable !== false` gate lived in this `if` head, so a non-awaitable
  // async-stdlib call fell through to the generic (bare) call path silently. Now
  // the gate is INSIDE: a non-awaitable position RECORDS the site into the
  // classifier's `syncCallSink` (drained by emit-server → hard error
  // `E-ASYNC-STDLIB-IN-SYNC-CALLBACK`) instead of leaking. The bare emission is
  // still returned so the artifact is well-formed for the diagnostic pass; the
  // recorded ERROR is fatal. ⚑ NOT "so that output never ships" (corrected S410):
  // fail-closed holds at the PROCESS level (non-zero exit), NOT at the filesystem
  // level — a fatal CG error still writes the artifact, because `api.js` gates the
  // write phase only on `emitGateFailed`. See :1281 and
  // `g-cli-emits-artifacts-on-failed-compile`.
  // Seam-A Gap 2/finding-4 — the auto-await now fires in CLIENT mode too: a client
  // fn calling a Promise-returning stdlib primitive BARE (`const r =
  // safeCallAsync(...)`, no `!{}`) is colored async by the stdlib seed, so its call
  // must be awaited or `r.ok` is `undefined`. Gated on `clientAsyncBody` — set ONLY
  // inside a real async client fn body, NOT a markup `${ for … }` render loop (a
  // fail-closed-async sync stdlib helper like `sortBy` must stay bare there, else
  // `await` lands in a non-async context). The `!{}` guarded-expr case is awaited
  // separately by emit-logic's `_autoAwait` (idempotency-guarded).
  if (
    (ctx.mode === "server" || (ctx.mode === "client" && ctx.clientAsyncBody === true)) &&
    node.callee.kind === "ident" &&
    typeof node.callee.name === "string" &&
    !(ctx.declaredNames != null && ctx.declaredNames.has(node.callee.name)) &&
    isStdlibAsyncCallee(node.callee.name, ctx)
  ) {
    // S462 P0 F1 — an OPTIONAL call (`verifyPassword?.(pw, h)`) is a call: it
    // returns the same Promise, so it is awaited exactly like `f(…)`. It used to
    // be excluded here (`!node.optional`) and fell through to the bare generic
    // path — `if (verifyPassword?.("wrong", h))` accepted every password. The
    // callee is an import binding (never nullish), so `?.` only re-spells the call.
    const _open = node.optional ? "?.(" : "(";
    if (ctx.peerAwaitable === false) {
      // The SERVER sink is drained by emit-server → E-ASYNC-STDLIB-IN-SYNC-CALLBACK;
      // the CLIENT non-awaitable case is caught by emit-functions's structural
      // detector (the client path installs no module-level classifier, so pushing
      // to a stale `_serverAsyncClassifier.syncCallSink` would mis-report against
      // the next server file). Emit bare either way (well-formed artifact; the
      // diagnostic is fatal). ⚑ NOT "so the leak never ships" (corrected S410):
      // fail-closed holds at the PROCESS level (non-zero exit), NOT at the filesystem
      // level — the artifact IS written on a fatal CG error. See :1281 and
      // `g-cli-emits-artifacts-on-failed-compile`.
      if (ctx.mode === "server") {
        _serverAsyncClassifier?.syncCallSink?.push({ name: node.callee.name, span: anchorDiagnosticSpan(node.span, ctx.stmtSpan) });
      }
      return `${callee}${_open}${args})`;
    }
    return `await ${callee}${_open}${args})`;
  }

  // S470 s470-render-residue-host-promises fix round 1 (F1 / F5) — the host `fetch` called
  // THROUGH the global object (`globalThis.fetch(u)`, `window["fetch"](u)`) is the same
  // Promise-returning function as the bare `fetch` (SPEC §13.7 item 4): awaited exactly where the
  // bare spelling is — the client peer branch (the enclosing body is coloured async by the
  // `HOST_FETCH_MEMBER` callee) and the server stdlib branch (the file's async facts hold it).
  if (
    hostPromiseMemberOf(node.callee) !== null &&
    ((ctx.mode === "client" && ctx.clientAsyncFnNames != null && ctx.clientAsyncFnNames.has(HOST_FETCH_MEMBER)) ||
      (ctx.mode === "server" && (isStdlibAsyncCallee(HOST_FETCH_MEMBER, ctx) || (ctx.serverFnNames != null && ctx.serverFnNames.has(HOST_FETCH_MEMBER)))))
  ) {
    const _open = node.optional ? "?.(" : "(";
    if (ctx.peerAwaitable === false) {
      if (ctx.mode === "server") _serverAsyncClassifier?.syncCallSink?.push({ name: HOST_FETCH_MEMBER, span: anchorDiagnosticSpan(node.span, ctx.stmtSpan) });
      else if (ctx.syncPeerCalls) ctx.syncPeerCalls.push({ name: HOST_FETCH_MEMBER, span: anchorDiagnosticSpan(node.span, ctx.stmtSpan) });
      return `${callee}${_open}${args})`;
    }
    return `await ${callee}${_open}${args})`;
  }

  // navigate() → §20.1–20.3 / §20.8 navigation lowering.
  //
  // The FIRST argument is the developer path; an OPTIONAL second argument is a
  // built-in variant `.Soft` / `.Hard` (§20.2) — a bare-dot ident node
  // (`{kind:"ident", name:".Soft"}`) or a qualified `Nav.Soft` member. The
  // variant, when present, is NOT forwarded to the runtime call — only the path
  // is — so re-emit the path arg alone rather than reusing the joined `args`.
  //
  //   - CLIENT caller (or explicit `.Soft`) → `_scrml_navigate_soft(path)`, the
  //     §20.8.2 in-place `<outlet>` swap pipeline (fetch SSR HTML → swap →
  //     rehydrate → View-Transition). NOT a document reload (§20.3).
  //   - CLIENT caller with an explicit `.Hard` → `_scrml_navigate(path)`, the
  //     full-document hard navigation.
  //   - SERVER-escalated caller (any variant) → `_scrml_server_navigate(path, origin)`,
  //     the §20.1 302 hard navigation that ends the server function (S473,
  //     server-navigate.ts).
  //
  // §20.3 note (SURFACED, deferred): a `.Hard` from a client caller "SHALL cause
  // the compiler to emit a server redirect … escalate the calling function to a
  // server route if necessary, or emit W-NAV-001 if impossible." True
  // server-route escalation + the W-NAV-001 escalation-impossible warning is a
  // §12 route-inference concern outside the Wave-1b RUNTIME pipeline; a client
  // `.Hard` here lowers to the existing full-document navigation
  // (`window.location.href`), which IS a hard navigation behaviorally. The
  // escalation/W-NAV-001 leg lands with the server-emission sub-wave.
  if (node.callee.kind === "ident" && node.callee.name === "navigate") {
    // Finding #5 — the modifier `.Hard`/`.Soft` may be the ONLY argument
    // (`navigate(.Soft)`, no path) or the SECOND (`navigate(path, .Soft)`). Parse
    // the variant from whichever position holds it; the PATH is the first
    // NON-variant argument. NEVER emit a bare `.Soft`/`.Hard` as the path.
    const arg0Variant = navigateExplicitVariant(node.args[0]);
    let explicit: "Hard" | "Soft" | null;
    let pathNode: ExprNode | null;
    if (arg0Variant !== null) {
      // `navigate(.Soft)` — variant-only, NO path. (The type-system fires
      // E-NAV-NO-PATH; here we must not emit the variant as a path.)
      explicit = arg0Variant;
      pathNode = null;
    } else {
      pathNode = (node.args.length > 0 ? (node.args[0] as ExprNode) : null);
      explicit = navigateExplicitVariant(node.args[1]);
    }
    if (pathNode === null) {
      // No path — malformed call. Emit a harmless no-op (statement + expression
      // safe) rather than a bogus `_scrml_navigate_soft(".Soft")`.
      return "(void 0)";
    }
    const pathExpr = emitExpr(pathNode, ctx);
    // Finding #7 — an explicit `.Soft` in a SERVER-escalated context is a no-op
    // (soft nav needs a browser). Do the server behavior (hard redirect path)
    // rather than emit `_scrml_navigate_soft` (which would ReferenceError on
    // `window` server-side).
    //
    // W-NAV-SOFT-SERVER (§20.8.7, RESERVED): the lint SHOULD fire here — `ctx.mode`
    // is the compiler-certain side. It is NOT emitted yet: codegen's
    // `EmitExprContext.errors` is not reliably drained into the result diagnostic
    // stream (the same reason the §20.6.7 log-shadowing lint lives in the type
    // system, not here), and the type-system's `checkNavigateCall` walk has no
    // per-function server/client placement. Wiring it needs one of those two
    // channels — a bounded follow-on. The BEHAVIOR (server hard redirect) is
    // correct regardless.
    const isServer = ctx.mode === "server";
    // §20.1 (S473) — SERVER-side, any variant is the hard navigation, and it ENDS the server
    // function: `_scrml_server_navigate` throws the navigation signal the route handler answers
    // with a 302 (or, for scrml's own fetch wrapper, the X-Scrml-Navigate header). It used to emit
    // the CLIENT runtime's `_scrml_navigate`, absent from the server bundle — a ReferenceError
    // thrown AFTER the body's writes had committed. The literal origin (if the source wrote one)
    // rides along for the open-redirect guard (server-navigate.ts).
    if (isServer) {
      return serverNavigateCall(pathExpr, navigateFixedOrigin(pathNode));
    }
    const isSoft = explicit === "Soft" || explicit === null;
    return isSoft ? `_scrml_navigate_soft(${pathExpr})` : `_scrml_navigate(${pathExpr})`;
  }

  // render() → client-side component render.
  // ss16 C3 (mirror §20.6 log-shadowing): a user-declared `render` in scope
  // WINS — the builtin steps aside and the call is emitted via the generic
  // call path so the §47 user-fn name-encoding + fnNameMap post-pass rewrites
  // it (`render` → `_scrml_render_1`), matching the user's `function render`
  // def. Without this, the hijack emits `_scrml_render` directly, which the
  // post-pass's word-boundary regex `\b(render)\b` CANNOT match (no boundary
  // before `render` after the `_`) → call never repaired → def/call mismatch
  // → ReferenceError. The info-level W-RENDER-SHADOWED diagnostic is fired at
  // the shadowing declaration by the type pass (`checkRenderShadowing`).
  if (node.callee.kind === "ident" && node.callee.name === "render") {
    const userDeclaredRender = _renderShadowedInFile || !!(ctx.declaredNames && ctx.declaredNames.has("render"));
    if (!userDeclaredRender) {
      return `_scrml_render(${args})`;
    }
    // Fall through to the generic call path below (callee === "render", which
    // the fnNameMap post-pass rewrites to the user fn's encoded name).
  }

  // §20.6 — log() location-transparent logging builtin.
  //
  // Lowers `log(...args)` to `_scrml_log(side, loc, ...args)` where:
  //   - `side` ("server"|"client") is the COMPILER-CERTAIN side of this call
  //     site, taken from `ctx.mode` (the emit context already carries the
  //     server/client classification — server-batch bodies emit with
  //     mode:"server", client wrappers/handlers with mode:"client", so the
  //     tag is per-statement-accurate including inside CPS-split functions).
  //   - `loc` ("basename:line") is resolved at COMPILE time from the call
  //     node's byte offset (`node.span.start`) against the file source
  //     (log-loc.ts) — the node's own `span.line` is NOT reliable (re-parse
  //     stamps line:1), the byte offset is.
  // Shadowing (Open-Q3): a user-declared `log` in scope WINS — emit an
  // ordinary call + fire info-level W-LOG-SHADOWED; the builtin steps aside.
  // Production (F4=A): when the compile-wide strip flag is set, lower to a
  // harmless no-op expression so the release bundle carries NO `_scrml_log`
  // reference and no argument-evaluation residue (mirrors test-bind 0-byte).
  if (node.callee.kind === "ident" && node.callee.name === "log") {
    const userDeclaredLog = _logShadowedInFile || !!(ctx.declaredNames && ctx.declaredNames.has("log"));
    if (userDeclaredLog) {
      // A user binding named `log` shadows the builtin — emit a plain call to
      // it (the builtin steps aside). The info-level W-LOG-SHADOWED diagnostic
      // is fired at the SHADOWING DECLARATION by the type pass
      // (`checkLogShadowing` in type-system.ts), which has the wired diagnostic
      // stream — codegen's EmitExprContext.errors is not reliably populated, so
      // the lint lives there, not here. This branch only suppresses the builtin
      // lowering so the user's `log` is called verbatim.
      const call0 = node.optional ? "?.(" : "(";
      return `${callee}${call0}${args})`;
    }
    if (_logProductionStrip) {
      // Strip to 0 bytes of log infrastructure: a no-op expression that is
      // valid in statement AND expression position and drops the args (no
      // arg side-effects leak; no `_scrml_log` reference).
      return "(void 0)";
    }
    const side = ctx.mode === "server" ? "server" : "client";
    // The call node's own span loses its byte offset through the codegen
    // re-parse (start === 0 = not-set); the enclosing statement span
    // (ctx.stmtSpan) keeps the real offset, so prefer it for file:line.
    const nodeStartSet = node.span && typeof node.span.start === "number" && node.span.start > 0;
    const locSpan = nodeStartSet ? node.span : (ctx.stmtSpan ?? node.span);
    const loc = resolveLogLoc(locSpan);
    const tagArgs = `${JSON.stringify(side)}, ${JSON.stringify(loc)}`;
    return args.length > 0
      ? `_scrml_log(${tagArgs}, ${args})`
      : `_scrml_log(${tagArgs})`;
  }

  // §20.7 — print() / println() clean-stdout program-output builtins.
  //
  // Lowers `print(...args)` → `_scrml_print(<space-joined args>)` and
  // `println(...args)` → `_scrml_print(<space-joined args> + "\n")`, where
  // `_scrml_print` writes host `process.stdout` as RAW text (no origin tag /
  // file:line / side classification — the deliberate contrast with log()).
  // Args are space-joined at codegen (§20.7.1); each arg is parenthesized so a
  // low-precedence arg (ternary, `+`) composes correctly with the `+ " " +`
  // joiners. String concatenation coerces number/boolean args to their textual
  // form; the typer's E-PRINT-NON-PRIMITIVE (§20.7.2) already rejects any
  // non-primitive arg. Statement-position, no usable return value.
  //
  // Shadowing (§20.7.5): a user-declared in-scope `print` / `println` binding
  // WINS — the builtin steps aside and the call falls through to the generic
  // call path (the §47 name-encoding + fnNameMap post-pass rewrites it to the
  // user fn's encoded name, mirroring render()). The info-level W-PRINT-SHADOWED
  // is fired at the declaration by the type pass (`checkPrintShadowing`).
  //
  // Production (§20.7.4): print/println are PROGRAM OUTPUT — NOT stripped. No
  // `_logProductionStrip`-style branch here; the call survives verbatim.
  if (node.callee.kind === "ident" && (node.callee.name === "print" || node.callee.name === "println")) {
    const name = node.callee.name;
    const userDeclared = _printShadowedNames.has(name)
      || !!(ctx.declaredNames && ctx.declaredNames.has(name));
    if (!userDeclared) {
      const isPrintln = name === "println";
      const parts = node.args.map((a) => `(${emitExpr(a, ctx)})`);
      let joined = parts.length === 0 ? '""' : parts.join(' + " " + ');
      if (isPrintln) joined = parts.length === 0 ? '"\\n"' : `${joined} + "\\n"`;
      return `_scrml_print(${joined})`;
    }
    // Shadowed → fall through to the generic call path below (callee stays
    // `print`/`println`, rewritten to the user fn's encoded name by the
    // fnNameMap post-pass, exactly like the render() shadow case).
  }

  const call = node.optional ? "?.(" : "(";
  const plainCall = `${callee}${call}${args})`;

  // §6.5.1 — an EXPRESSION-position mutating array method on a reactive cell
  // (`onclick=${@items.push(v)}`, `const n = @items.push(v)`, a ternary / `&&`
  // arm, an arrow body) SHALL notify the cell, exactly as the STATEMENT lowering
  // (`case "reactive-array-mutation"` in emit-logic.ts) does: mutate in place,
  // then `_scrml_reactive_set(k, _scrml_reactive_get(k))` so COARSE subscribers
  // (`_scrml_reactive_subscribe` — `when @items changes`, §6.7.4) fire. The
  // in-place mutation alone reaches only the fine-grained Proxy trap effects.
  // The call's own value is preserved (push/unshift → new length, pop/shift →
  // the removed item, splice → the removed array, sort/reverse/fill/copyWithin →
  // the array): the call is evaluated as the argument of an arrow IIFE — in the
  // ENCLOSING scope, so an `await` in an argument keeps its meaning — which
  // notifies once and returns it. A statement-position `@arr.push(x)` never
  // reaches here (ast-builder lowers it to a `reactive-array-mutation` node whose
  // args alone route through emitExpr), so there is no double notify.
  const mutatedCell = reactiveArrayMutationCell(node, ctx);
  return mutatedCell !== null ? wrapReactiveNotify(mutatedCell, plainCall) : plainCall;
}

/**
 * Notify reactive cell `bare` once AFTER `expr` (an in-place write to its value)
 * has run, yielding `expr`'s own value:
 *
 *   ((_scrml_m) => (_scrml_reactive_set(k, _scrml_reactive_get(k)), _scrml_m))(<expr>)
 *
 * `expr` is the IIFE's argument, so it is evaluated in the ENCLOSING scope (an
 * `await` inside it keeps its meaning) and exactly once. The in-place write has
 * already reached the Proxy's fine-grained effects; this set fans out to the
 * COARSE subscribers (`_scrml_reactive_subscribe` — `when @cell changes`, §6.7.4).
 * The string pipeline builds the same shape (expression-parser.ts
 * wrapReactiveNotifyNode).
 */
function wrapReactiveNotify(bare: string, expr: string): string {
  const key = JSON.stringify(bare);
  return `((_scrml_m) => (_scrml_reactive_set(${key}, _scrml_reactive_get(${key})), _scrml_m))(${expr})`;
}

/**
 * §6.3 / §6.6.18 — when `target` (an assignment / update / `delete` operand) is a
 * FIELD or INDEX path into a plain mutable reactive cell — `@o.x`, `@o.a.b`,
 * `@rows[i]`, `@rows[i].done` — on the CLIENT, return the cell's bare name;
 * otherwise null. A bare `@x` target is NOT matched (it lowers to
 * `_scrml_reactive_set` already), nor is a path whose root is not an `@` cell —
 * notably a loop alias (`for (const t of @ts) t.done = true`, §6.5.7: mutating
 * an element obtained from the array does not notify). Optional links (`?.`) are
 * not assignable and are refused. Same exclusions as the array-method case
 * (server, derived, `@session`, engine / map / set cells), plus a synthesized
 * validity-surface key (`@form.submitted`), which emitMember lowers to its own
 * dotted cell.
 */
function reactiveFieldWriteCell(target: ExprNode, ctx: EmitExprContext): string | null {
  if (ctx.mode !== "client") return null;
  if (target.kind !== "member" && target.kind !== "index") return null;
  if (target.kind === "member" && SYNTH_PROPERTY_NAMES.has((target as MemberExpr).property as any)) {
    const dotted = synthDottedKey(target as MemberExpr);
    if (dotted !== null && ctx.synthCellKeys?.has(dotted)) return null;
  }
  let cursor: ExprNode = target;
  while (cursor.kind === "member" || cursor.kind === "index") {
    if ((cursor as MemberExpr | IndexExpr).optional) return null;
    cursor = (cursor as MemberExpr | IndexExpr).object;
  }
  return plainReactiveCellName(cursor, ctx);
}

/**
 * The bare name of `node` when it is an `@<cell>` read of a plain mutable
 * reactive cell on the client; null for anything else (a non-`@` ident, a
 * derived cell, the ambient `@session` projection, an engine cell, a
 * value-native map / set cell).
 */
function plainReactiveCellName(node: ExprNode, ctx: EmitExprContext): string | null {
  if (node.kind !== "ident") return null;
  const name = (node as IdentExpr).name;
  if (typeof name !== "string" || !name.startsWith("@")) return null;
  const bare = name.slice(1);
  if (bare.length === 0) return null;
  if (ctx.derivedNames && ctx.derivedNames.has(bare)) return null;
  if (bare === "session" && _sessionProjectionActive) return null;
  if (ctx.engineVarNames && ctx.engineVarNames.has(bare)) return null;
  if (mapCellBareName(node, ctx) !== null || setCellBareName(node, ctx) !== null) return null;
  return bare;
}

/**
 * §6.5.1 — when `node` is `@<cell>.<method>(…)` with `<method>` one of the
 * ARRAY_MUTATING_METHODS and `@<cell>` a plain mutable reactive cell read on the
 * CLIENT, return the cell's bare name (the key `emitIdent` reads it by);
 * otherwise null.
 *
 * Deliberately NARROW, mirroring the statement lowering's receiver shape (a
 * single `@name` segment): a deeper receiver (`@obj.list.push(v)`,
 * `@rows[0].tags.push(v)`) is NOT a write to the cell (§6.5.6 — no implicit deep
 * reactivity) and the statement form does not notify it either; a local alias
 * (`const a = @items; a.push(v)`) is an ordinary JS value. Excluded receivers:
 * server mode (`_scrml_body[...]` — no reactive store), a derived cell
 * (read-only, E-DERIVED-VALUE-MUTATE), the ambient `@session` projection, an
 * engine cell (a variant string), a value-native map/set cell (its methods are
 * lowered to `_scrml_map_*` above), and an optional call/member (`?.`).
 */
function reactiveArrayMutationCell(node: CallExpr, ctx: EmitExprContext): string | null {
  if (ctx.mode !== "client" || node.optional) return null;
  const callee = node.callee;
  if (callee.kind !== "member") return null;
  const member = callee as MemberExpr;
  if (member.optional || typeof member.property !== "string") return null;
  if (!ARRAY_MUTATING_METHODS.has(member.property)) return null;
  return plainReactiveCellName(member.object, ctx);
}

function emitNew(node: NewExpr, ctx: EmitExprContext): string {
  // A called `x.variant(…)` is a method call (its `this` is `x`), not a tag read (emitPlace).
  const callee = (node.callee.kind === "member" && (node.callee as MemberExpr).property === "variant") ||
      (node.callee.kind === "index" && isVariantKeyLit((node.callee as IndexExpr).index))
    ? emitPlace(node.callee, ctx)
    : emitReceiver(node.callee, ctx);
  const args = node.args.map(a => emitExpr(a, ctx)).join(", ");
  return `new ${callee}(${args})`;
}

// ---------------------------------------------------------------------------
// Lambda / inline function
// ---------------------------------------------------------------------------

/**
 * GITI-013 (2026-04-25): when an arrow function's expression body is an object
 * literal, the wrapping parens are load-bearing. Without them, JS parses the
 * `=> {...}` form as a block statement (with `key:` looking like a label),
 * not an expression returning an object — `bun --check` then fails with
 * `Expected ";" but found ":"`.
 *
 * Only the structured-tree arrow-expression-body path is affected:
 *   `(f) => ${emitExpr(body)}` where `body.kind === "object"`.
 *
 * Other potentially-leading-`{` forms are NOT reachable here:
 *   - BlockStatement bodies are routed through EscapeHatchExpr (Bug C, 127d35a),
 *     never enter this code path (body.kind === "expr" is the gate).
 *   - SequenceExpression / SpreadElement at top level go through escape-hatch
 *     (see expression-parser.ts lines 1031-1039).
 *   - The `function` style emits `function(){ return X; }` — `return {...}`
 *     is a return statement, not a block-statement collision.
 *
 * The check uses node.body.value.kind directly (cleaner intent than scanning
 * the emitted string). A defensive emitted-string check would also catch the
 * case but couples the fix to a textual property of emitObject.
 *
 * GITI-014 (2026-05-23): exported so the same predicate can guard
 * emit-logic.ts's hand-written `() => <body>` thunks (`_scrml_init_set`,
 * `_scrml_default_set`, `_scrml_derived_declare`). Those sites assemble
 * arrows via string concatenation rather than going through `emitLambda`,
 * so they need an explicit wrap call. See `arrowBodyStringNeedsParens`
 * for the fallback used when only the emitted string is available.
 */
export function arrowBodyNeedsParens(value: ExprNode): boolean {
  return value.kind === "object";
}

/**
 * GITI-014 (2026-05-23): string-form companion to `arrowBodyNeedsParens`
 * for emit sites where only the already-emitted JS body is available
 * (e.g. `emitExprField` fallback paths in emit-logic.ts that rewrite
 * a raw source string when `initExpr` is absent).
 *
 * Returns `true` iff the first significant character of `body` is `{`
 * — the only token that can mis-parse as a block statement in an
 * arrow expression position. Already-paren-wrapped bodies (leading `(`)
 * return `false`, so callers can safely wrap unconditionally without
 * fearing double-wrap.
 */
export function arrowBodyStringNeedsParens(body: string): boolean {
  // Defensive: a non-string body (some emit paths can hand `undefined` when an
  // upstream emit returned nothing) needs no wrap — and must not throw.
  if (typeof body !== "string") return false;
  // Skip leading whitespace; bail on empty.
  let i = 0;
  while (i < body.length && (body[i] === " " || body[i] === "\t" || body[i] === "\n" || body[i] === "\r")) i++;
  return i < body.length && body[i] === "{";
}

function emitLambda(node: LambdaExpr, ctx: EmitExprContext): string {
  const asyncPrefix = node.isAsync ? "async " : "";

  // Issue #1 (parent scrmlTS) — position-accurate lowering of sibling server-fn
  // ("peer") calls inside a lambda. A peer is async, so `await <peer>()` is only
  // valid in an awaitable position; elsewhere `emitCall` emits a bare call and
  // records it for the E-SERVER-FN-IN-SYNC-CALLBACK diagnostic. Two things are
  // set on the child contexts:
  //   - `declaredNames` gains this lambda's own param names, so a param that
  //     shadows a peer name is treated as a local (a bare call to the PARAM),
  //     not lowered to `await`.
  //   - `peerAwaitable`: the BODY of an async lambda is awaitable (it's its own
  //     async function); a SYNC lambda body is not. A PARAMETER DEFAULT is never
  //     awaitable — `await` is illegal in a default even in an async function —
  //     so param defaults always emit a bare call.
  const _childDeclared = new Set<string>(ctx.declaredNames ?? []);
  for (const p of node.params) {
    const nm = (p as { name?: string }).name;
    if (typeof nm === "string" && nm) _childDeclared.add(nm);
  }
  // s427 round 2 (H1): a lambda body is a function scope with a set of its own, as
  // it always had — not a lift scope (see declared-name-marks.ts).
  clearLiftScope(_childDeclared);
  const paramCtx: EmitExprContext = { ...ctx, declaredNames: _childDeclared, peerAwaitable: false };
  const bodyCtx: EmitExprContext = { ...ctx, declaredNames: _childDeclared, peerAwaitable: node.isAsync };

  const params = node.params.map(p => emitLambdaParam(p, paramCtx)).join(", ");

  if (node.fnStyle === "function") {
    // function(x) { ... }
    if (node.body.kind === "expr") {
      return `${asyncPrefix}function(${params}) { return ${emitExpr(node.body.value, bodyCtx)}; }`;
    }
    // Block body — stmts are LogicStatement[], not ExprNode, so we can't emit them here.
    // This path should only be hit once logic-statement emission is integrated (Slice 5).
    // For now, fall through to escape hatch if we have raw text.
    return `${asyncPrefix}function(${params}) { /* block body */ }`;
  }

  // Arrow or fn style
  if (node.body.kind === "expr") {
    const body = emitExpr(node.body.value, bodyCtx);
    const wrapped = arrowBodyNeedsParens(node.body.value) ? `(${body})` : body;
    return `${asyncPrefix}(${params}) => ${wrapped}`;
  }
  // Block body arrow — same limitation as above
  return `${asyncPrefix}(${params}) => { /* block body */ }`;
}

/**
 * S466 r7 (MED-D) — the parameter list of a block-bodied function VALUE, from the
 * expression parser's own structured parameters (`EscapeHatchExpr.params`, acorn-
 * delimited) — never re-read from text. `names` are the bound parameter names (a
 * destructured parameter's too). Defaults are emitted from their trees in a never-
 * awaitable context (`await` is illegal in a parameter list).
 */
export function emitFnValueParams(params: LambdaParam[], ctx: EmitExprContext): { text: string; names: string[] } {
  const names: string[] = [];
  for (const p of params) {
    if (p.name === "__destructured__" && p.pattern) {
      for (const n of iterDestructuredNames(p.pattern as never)) names.push(n);
    } else if (typeof p.name === "string" && p.name) names.push(p.name);
  }
  const declared = new Set<string>([...(ctx.declaredNames ?? []), ...names]);
  const paramCtx: EmitExprContext = { ...ctx, declaredNames: declared, peerAwaitable: false };
  return { text: params.map((p) => emitLambdaParam(p, paramCtx)).join(", "), names };
}

function emitLambdaParam(param: LambdaParam, ctx: EmitExprContext): string {
  let name = param.name;
  if (name === "__destructured__") {
    // S465 r5 — a destructured parameter is written back from its pattern (defaults
    // lowered from their trees, in the parameter ctx — never awaitable). Pre-r5 the
    // placeholder name itself was emitted: `(__destructured__) => a` — a ReferenceError.
    // A pattern the parser could not structure (a computed key) is refused.
    if (param.pattern) {
      name = emitDestructurePatternText(param.pattern, (_text, n) =>
        n ? emitExpr(n as ExprNode, ctx) : emitExprField(null, _text, ctx));
    } else {
      recordRefusedLowering(new CGError(
        "E-CODEGEN-INVALID-LOGIC",
        "a destructured function parameter with a computed key or a nested rest pattern cannot be lowered " +
          "here. Take the value as one parameter and destructure it in the body " +
          "(`(row) => { const { a } = row … }`).",
        {},
      ), param as object);
      name = "__destructured__ /* E-CODEGEN-INVALID-LOGIC */";
    }
  }
  let result = param.isRest ? `...${name}` : name;
  if (param.defaultValue) {
    result += ` = ${emitExpr(param.defaultValue, ctx)}`;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Cast
// ---------------------------------------------------------------------------

function emitCast(node: CastExpr, ctx: EmitExprContext): string {
  // Type casts are erased at runtime — emit just the expression
  return emitExpr(node.expression, ctx);
}

// ---------------------------------------------------------------------------
// Domain-specific nodes (Slice 4 targets — stubbed with fallback for now)
// ---------------------------------------------------------------------------

/**
 * §18.19 — parse one rawArm string of an expression-position multi-scrutinee
 * match into a structured arm node. A product arm `( p1, …, pN ) :> body`
 * becomes `{ kind: "match-arm-inline", productPatterns, result }`; a whole-
 * product wildcard (`_` / `else`, optional leading `|`) becomes a wildcard arm.
 */
function bridgeProductArm(armRaw: string): any {
  // The expression-position preprocessor masks bare variants (`.InCode` →
  // `__scrml_bare_variant_InCode__`) before the arm text is captured; restore
  // the leading-dot form so the per-position pattern parser recognizes it.
  let s = armRaw.replace(/__scrml_bare_variant_(\w+)__/g, ".$1").trim();
  if (s.startsWith("|")) s = s.slice(1).trim(); // strip optional leading bar
  if (s.startsWith("(")) {
    // Find the matching close paren of the product pattern.
    let depth = 0, str: string | null = null, closeIdx = -1;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (str) { if (c === "\\") { i++; } else if (c === str) str = null; continue; }
      if (c === '"' || c === "'" || c === "`") { str = c; continue; }
      if (c === "(") depth++;
      else if (c === ")") { depth--; if (depth === 0) { closeIdx = i; break; } }
    }
    if (closeIdx > 0) {
      const inner = s.slice(1, closeIdx);
      const positions = splitTopLevelCommas(inner);
      const afterRaw = s.slice(closeIdx + 1).trimStart();
      const arrowLen = afterRaw.startsWith(":>") || afterRaw.startsWith("=>") || afterRaw.startsWith("->") ? 2 : 0;
      const result = afterRaw.slice(arrowLen).trim();
      if (positions.length >= 1 && arrowLen > 0) {
        return { kind: "match-arm-inline", test: "__product__", productPatterns: positions, result };
      }
    }
  }
  // Whole-product wildcard arm: `_ :> body` / `else :> body`.
  const wM = s.match(/^(?:_|else)\s*(?:=>|:>|->)\s*([\s\S]+)$/);
  if (wM) return { kind: "match-arm-inline", test: "else", result: wM[1].trim() };
  // Fallback — let the structured emitter try its single-arm parse.
  return { kind: "bare-expr", expr: armRaw };
}

function emitMatchExpr(node: MatchExpr, ctx: EmitExprContext): string {
  // Bug 1 (S95) — route the expression-position MatchExpr through the
  // structured emitter in emit-control-flow.ts. The structured emitter
  // handles payload-binding lowering (`.Variant(d) => d == x` destructures
  // `d` from `_scrml_match_N.data.<field>`) and the modern `_ =>` /
  // `else =>` wildcard arms. Previously this shim reconstructed the match
  // as a string and ran rewriteExpr / rewriteServerExpr, neither of which
  // emits payload bindings and both of which leak unrecognised wildcards
  // (`_ =>`) verbatim into the output, producing SyntaxError JS.
  //
  // The structured emitter expects `node.header` (string) /
  // `node.headerExpr` (ExprNode) / `node.body` (array of arm nodes). We
  // synthesize that shape from MatchExpr's `subject` / `rawArms`. Each
  // raw arm string is wrapped as a `bare-expr` child — the structured
  // emitter's body loop calls `parseMatchArm` on each `child.expr`,
  // re-splitting with `splitMultiArmString` first so multiple arms that
  // landed in a single rawArms element (because the upstream
  // expression-parser's splitMatchArms missed an `_` boundary) still
  // parse cleanly.
  //
  // Server boundary: the structured emitter always emits in client mode
  // (its internal `_matchCtx` is `{ mode: "client" }`). For server-bound
  // expressions we fall through to the legacy server-string pipeline so
  // `@var` references rewrite to `_scrml_body["..."]` rather than the
  // client-side `_scrml_reactive_get(...)`. The structured emitter's
  // payload-binding lowering is client-shape; server-position match
  // expressions are uncommon (they appear only in server-handler bodies
  // referencing request-body shapes) and continue using the existing
  // rewrite pipeline.
  // S469 (dpa-073 F2) — the arm list is a comma list; the expression parser has
  // already split every `,` that separates two arms (`splitArmSeparatorCommas`). A
  // depth-0 `,` still inside a raw arm separates nothing: `,,`, a leading `,`, or a
  // comma sequence in an arm body (`.A :> f(x), 2`). Refuse it — never emit it as a
  // JS comma operator (scrml has none, §40.8).
  // S469 r5 — an arm led by `|` (`| 1 :> …`): §18.2's `match` has no leading `|` (the `!{}`
  // handler's legacy spelling, §19.4.5). Refused here as the statement parser refuses it, never
  // read past (it used to drop arms or dispatch on the wrong one).
  // Read per ARM, as the lowering splits them (a raw arm can hold several juxtaposed arms, and a
  // `|` after one arm's body is only a leading `|` relative to that arm).
  // r6 — also on the WHOLE raw arm text, for a `|` that starts it (a splitter that drops a prefix
  // must not be able to hide it).
  for (const arm of node.rawArms) {
    if (typeof arm !== "string" || !arm.includes("|")) continue;
    const text = arm.trim().replace(/-\s*>/g, "->");
    const pieces = splitMultiArmString(text);
    if (!rawArmHasLeadingPipeArm(text, { startOnly: true }) && !pieces.some((p) => rawArmHasLeadingPipeArm(p))) continue;
    recordRefusedLowering(new CGError(
      "E-PARSE-001",
      `E-PARSE-001: the \`match\` arm \`${excerptRaw(arm)}\` is led by \`|\` — a \`match\` arm takes no leading ` +
        "`|` (§18.2); write it as `<pattern> :> body`. The `|`-led arm is the legacy spelling of a `!{}` " +
        "handler arm only (§19.4.5).",
      (node as { span?: object }).span ?? {},
    ), node as object);
    return "null /* E-PARSE-001 */";
  }
  for (const arm of node.rawArms) {
    if (typeof arm !== "string" || !rawArmHasStrayComma(arm)) continue;
    recordRefusedLowering(new CGError(
      "E-PARSE-001",
      `E-PARSE-001: the \`match\` arm \`${excerptRaw(arm)}\` holds a \`,\` that separates no two arms. ` +
        "An arm list puts one `,` after each arm, the trailing one optional (`{ .A :> 1, .B :> 2, }`); " +
        "a leading `,`, a doubled `,,`, or a comma sequence inside an arm body (scrml has no comma " +
        "operator, §40.8) is not an arm list. Remove the `,` (§18.2)." +
        (armHasDivisionSlash(arm)
          ? " If the `,` is inside a regular expression written after `+`, `-`, `*` or `%`, impl#1 reads that " +
            "`/` as division (g-impl1-regex-after-binary-operator-lexed-as-division-s469): wrap the regular " +
            "expression in parentheses — `(/a,b/)`."
          : ""),
      (node as { span?: object }).span ?? {},
    ), node as object);
    return "null /* E-PARSE-001 */";
  }
  // S469 r6 — the COVERAGE invariant (arm-list-split.ts `armPiecesCover`): the arms the lowering
  // splits a raw arm text into, plus separators and whitespace, must account for every
  // non-whitespace character of it. A split that loses text (three shipped: a quote in a regex, a
  // negative alternate, a `|`-led prefix) is refused here — never emitted with an arm missing.
  for (const arm of node.rawArms) {
    if (typeof arm !== "string") continue;
    const text = arm.trim().replace(/-\s*>/g, "->");
    if (armPiecesCover(text, splitMultiArmString(text))) continue;
    recordRefusedLowering(new CGError(
      "E-PARSE-001",
      `E-PARSE-001: the \`match\` arm text \`${excerptRaw(arm)}\` cannot be read as arms without losing part of it. ` +
        "Write one arm per `<pattern> :> body`, separated by `,` or a line break (§18.2).",
      (node as { span?: object }).span ?? {},
    ), node as object);
    return "null /* E-PARSE-001 */";
  }
  if (ctx.mode === "server") {
    const subject = emitExpr(node.subject, ctx);
    const arms = node.rawArms.join(" ");
    const reconstructed = `match ${subject} { ${arms} }`;
    // S469 r7 (F3) — the no-call-in-server-text check reads the arm BODIES (as the one arm reader
    // splits and parses them): an arm HEAD holds no call — `.Circle(r)` is a payload binder, not a
    // call of `Circle`. If any arm cannot be read, the whole arm text is checked (fail closed).
    let bodies: string[] | null = [];
    for (const raw of node.rawArms) {
      if (typeof raw !== "string") { bodies = null; break; }
      for (const piece of splitMultiArmString(raw.trim().replace(/-\s*>/g, "->"))) {
        const parsed = parseMatchArm(piece.replace(/^\|\s*(?=(?:_|else)\b)/, ""));
        if (!parsed) { bodies = null; break; }
        bodies.push(parsed.result);
      }
      if (bodies === null) break;
    }
    return serverTextLowering(reconstructed, ctx, "a server `match` expression's arms", {
      checkText: bodies === null ? arms : bodies.join(" ; "),
      noReparse: true,
      span: (node as { span?: object }).span ?? null,
    });
  }

  // The structured emitter uses `emitExprField(headerExpr, header, _matchCtx)`
  // to lower the subject. When `headerExpr` is non-null it goes through
  // emitExpr (the ExprNode walk); when null it falls back to
  // rewriteExprWithDerived on the `header` string. We have a structured
  // ExprNode here (`node.subject`), so pass it as `headerExpr` and let the
  // structured emitter do its normal lowering — preserving `@var` →
  // `_scrml_reactive_get("var")` (or `_scrml_derived_get` for derived
  // names threaded via the inner context).
  // §18.19 — multi-scrutinee expression-position match. The unmask attached
  // `subjects` (ExprNodes); each rawArm is a product-pattern arm string. Build a
  // structured node the multi-scrutinee emitter consumes (scrutineeExprs + arms
  // carrying productPatterns), mirroring the ast-builder statement-form shape.
  const multiSubjects = (node as { subjects?: ExprNode[] }).subjects;
  if (Array.isArray(multiSubjects) && multiSubjects.length >= 2) {
    const bridgedMulti = {
      kind: "match-expr",
      header: "",
      scrutineeExprs: multiSubjects,
      scrutinees: [] as string[],
      body: node.rawArms.map((arm) => bridgeProductArm(arm)),
    };
    return emitStructuredMatchExpr(bridgedMulti, { errors: ctx.errors, enclosingExprCtx: ctx, ...hostEngineFacts(ctx) });
  }

  // S462 review M1 — a match whose FIRST arm is a `given` arm was re-read by the statement
  // parser at AST time (ast-builder `attachStructuredExpressionMatches`); lower
  // those structured arms, so the `given` arm is not dropped.
  const structured = (node as { structured?: { body?: unknown[] } }).structured;
  const bridgedNode = {
    kind: "match-expr",
    header: "",
    headerExpr: node.subject,
    body: structured && Array.isArray(structured.body)
      ? structured.body
      : node.rawArms.map((arm) => ({ kind: "bare-expr", expr: arm })),
    // S468 (§19.7.1) — TS stamps an expression-position match whose subject carries a
    // failable call's result (type-system `stampFailableMatchSubject`); the bridge keeps
    // the stamp, so the lowering discriminates the error instead of comparing the error
    // object as a plain value (g-match-failable-subject-through-operator-miscompiled-s467).
    __matchSubjectFailable: (node as { __matchSubjectFailable?: boolean }).__matchSubjectFailable,
    __matchSubjectVariants: (node as { __matchSubjectVariants?: unknown }).__matchSubjectVariants,
  };
  // Forward the error channel so the structured emitter's D hard-error
  // (E-CG-003 on a zero-lowerable-arm match — gate-emitted-js-parse-invariant-
  // 2026-05-29) reaches CG diagnostics even from this expression-position
  // bridge. Without this, an unlowerable match in expression position would
  // emit the valid-JS placeholder silently and rely on the A parse gate alone.
  // S469 (g-server-return-match-failable-subject-unawaited-s469) — and the enclosing context, so
  // the SUBJECT is lowered with this expression's async facts (`matchSubjectCtx`): without them
  // `v = match check(p) { … }` / `String(match check(p) { … })` / `@c = match check(p) { … }` in a
  // client function emitted `_scrml_fetch_check(p)` unawaited — a Promise, read as `.Ok` — and a
  // DENIED login ran the success arm.
  return emitStructuredMatchExpr(bridgedNode, { errors: ctx.errors, enclosingExprCtx: ctx, ...hostEngineFacts(ctx) });
}

/**
 * §19.8.3 (S454) — lower an expression-position `?{}` query through the
 * statement emitter's `case "sql"` (the ONE query lowering: db handle, param
 * rendering + peer awaits, §14.8.10 tenant floor, §14.8.9 protect tags, §39.4
 * bool coercion). Server boundary only (callers check `ctx.mode`).
 */
function emitExpressionSqlQuery(shape: SqlQueryExprShape, ctx: EmitExprContext): string {
  return emitSqlQueryShape(shape, ctx);
}

/**
 * §19.4.3 / §19.8.3 (S454) — lower an expression-position `<operand> !{ … }`
 * handler to an expression (emit-logic `emitNestedGuardExpr`).
 */
function emitExpressionGuard(operand: ExprNode, rawArms: string, ctx: EmitExprContext): string {
  return emitNestedGuardExpr(operand, rawArms, ctx);
}

function emitSqlRef(node: SqlRefExpr, _ctx: EmitExprContext): string {
  // §19.8.3 (S454) — a bare expression-position `?{…}` (no terminator) that
  // carries its source: lower it like the same bare query in statement position.
  if (_ctx.mode === "server") {
    const sqlShape = sqlQueryExprShape(node);
    if (sqlShape !== null) return emitExpressionSqlQuery(sqlShape, _ctx);
  }
  // TODO(Phase 3 Slice 4): structured SQL ref emission
  // SqlRefExpr carries a nodeId referencing the SQLNode — codegen resolves this
  // at the file level. For now, return a placeholder that the outer emitter
  // can fill in (SQL blocks are handled at the statement level, not expression level).
  //
  // v0.2.4 bug-1-anomaly-2 defense-in-depth: when `nodeId === -1` (the parser
  // sentinel set at expression-parser.ts:889 for `__scrml_sql_placeholder__`
  // identifiers), emit a JS-valid `null` with a diagnostic comment instead of
  // the broken `(slash-star) sql-ref:-1 (star-slash)` shape. The broken comment
  // shape silently parsed (a Block-comment followed by `.get()` is legal JS),
  // producing wrong runtime semantics with no parse failure. The upstream fix
  // (ast-builder.js sqlNode hook in let-decl/const-decl) prevents this path
  // for the known repro (examples/17-schema-migrations.scrml, S84 Wave 1 #2);
  // this guard catches future regressions and surfaces them as runtime
  // TypeErrors instead of opaque comments.
  if (node.nodeId < 0) {
    return `null /* sql-ref unresolved: nodeId=${node.nodeId} — upstream parser/AST bug, please report */`;
  }
  return `/* sql-ref:${node.nodeId} */`;
}

function emitInputStateRef(node: InputStateRefExpr, ctx: EmitExprContext): string {
  // §6.7.7 / §60.4 — a `<#id>` whose id names a `<request>` is a REQUEST-STATE
  // ref: its state lives on the reactive `_scrml_request_<id>` object, NOT the
  // §36 input-state registry (which the request never populates). Reading the
  // registry returns `undefined` → a `.loading`/`.data` access throws. Route to
  // the request state object. Non-request ids keep the §36 registry lowering
  // (render-once non-reactive by design, §36.6).
  // Uses the EFFECTIVE set (ctx else per-file fallback) so a `<#id>` request ref
  // reached through a lift-nested / each-in-lift structured node still routes
  // (g-request-ref-nested-in-lift-misroute CONVERGENCE).
  const eff = effectiveRequestIdsFromCtx(ctx);
  if (eff && eff.has(node.name)) {
    return `_scrml_request_${node.name}`;
  }
  return `_scrml_input_state_registry.get("${node.name}")`;
}

// ---------------------------------------------------------------------------
// Escape hatch — falls back to string rewrite pipeline
// ---------------------------------------------------------------------------

function excerptRaw(t: string): string {
  const one = String(t ?? "").replace(/\s+/g, " ").trim();
  return one.length > 60 ? one.slice(0, 57) + "..." : one;
}

/**
 * S465 r4 — a tagged template on the SERVER, lowered from its parts (closes
 * g-server-text-hatch-unawaited-call-s465 for the tagged-template shape). The tag
 * and each `${ … }` substitution are read by the expression parser and emitted
 * from the tree; the literal text parts are kept verbatim. Null when the text is
 * not `<tag>\`…\`` with a readable tag (the caller then takes the guarded text path).
 */
function emitTaggedTemplateFromText(raw: string, ctx: EmitExprContext): string | null {
  const t = String(raw ?? "").trim();
  if (!t.endsWith("`")) return null;
  const parse = (s: string): ExprNode | null => {
    try {
      const n = parseExprToNode(s, "<tagged-template>", 0) as ExprNode | null;
      if (!n || hasLostTrailingContent(n)) return null;
      if ((n as { kind?: string }).kind === "escape-hatch" && (n as { nativeKind?: string }).nativeKind === "ParseError") return null;
      return n;
    } catch { return null; }
  };
  for (let p = t.indexOf("`"); p > 0; p = t.indexOf("`", p + 1)) {
    const parts = splitTemplateLiteral(t, p);
    if (!parts || parts.end !== t.length - 1) continue;
    const tagNode = parse(t.slice(0, p).trim());
    if (!tagNode) return null;
    const subNodes: ExprNode[] = [];
    for (const s of parts.subs) {
      const n = parse(s.trim());
      if (!n) return null;
      subNodes.push(n);
    }
    let out = emitExpr(tagNode, ctx) + "`" + parts.quasis[0];
    for (let k = 0; k < subNodes.length; k++) {
      out += "${" + emitExpr(subNodes[k], ctx) + "}" + parts.quasis[k + 1];
    }
    return out + "`";
  }
  return null;
}

function emitEscapeHatch(node: EscapeHatchExpr, ctx: EmitExprContext): string {
  // The string pipeline handles whatever the structured parser couldn't parse.
  // This path disappears when all escape hatches are eliminated (Phase 3.5).
  //
  // Bug C (6nz 2026-04-20): for ArrowFunctionExpression / FunctionExpression
  // escape-hatches the raw text is a callback VALUE at an expression position.
  // The default pipeline's Pass 1 (rewritePresenceGuard) would match
  // `(x) => { body }` and rewrite it into an if-statement, corrupting the
  // arrow. Use the arrow-body variant that skips that pass.
  // Dual-mode: the live (Acorn) pipeline produces escape-hatch nodes whose
  // `nativeKind` carries the ESTree node-type string; the native parser
  // (v0.6) produces first-class ExprNode kinds (`"Arrow"` / `"Function"`).
  // Both arms recognized so codegen works regardless of front-end.
  const isArrowOrFn =
    (node as any).kind === "Arrow" ||
    (node as any).kind === "Function" ||
    node.nativeKind === "ArrowFunctionExpression" ||
    node.nativeKind === "FunctionExpression";
  // S465 r6 (review LOW-3; ruling S464 cfor-comma "b") — the comma operator is refused
  // in every VALUE position on the client too (the one admitted comma list, a C-style
  // `for` header's init / update, is lowered before it reaches here —
  // emit-control-flow `emitCForHeaderList`).
  // S466 r7 (MED-C) — the CLIENT copy of an async-coloured function-valued binding:
  // lowered from the tree as an `async` function in the async-body facts it was emitted
  // with (emit-reactive-wiring), its calls awaited. A body that cannot be read that way
  // is refused (a sync text lowering would hand callers an un-awaited Promise).
  if (ctx.mode !== "server" && isArrowOrFn && (node as { _asyncFnValue?: boolean })._asyncFnValue === true) {
    const fn = emitServerFnValue(node, ctx, { async: true });
    if (fn !== null) return fn;
    recordRefusedLowering(new CGError(
      "E-ASYNC-FN-ESCAPES-AS-VALUE",
      "E-ASYNC-FN-ESCAPES-AS-VALUE: this function value calls an async function (a server function or a " +
        "Promise-returning helper), so the compiler emits it `async` and awaits every call to it — but its body " +
        "cannot be read here, so its own calls could not be awaited (§13.2). Declare it with `function name(…) " +
        "{ … }`.",
      (node as { span?: object }).span ?? {},
    ), node as object);
    return "null /* E-ASYNC-FN-ESCAPES-AS-VALUE */";
  }
  if (ctx.mode !== "server" && node.nativeKind === "SequenceExpression") {
    // cascadeOnly: dropped when the compile already holds a more precise error for the
    // same text (`defer [1, 2].forEach(f)` outside a function is E-DEFER-OUTSIDE-FUNCTION).
    const seqErr = new CGError(
      "E-CODEGEN-INVALID-LOGIC",
      `a comma sequence \`${excerptRaw(node.raw)}\` is not a scrml expression — scrml has no comma ` +
        "operator (§40.8, S441; §4.18.2); a comma list is admitted only in a C-style `for` header's init " +
        "and update. Write each expression as its own statement, and use the value you need directly.",
      (node as { span?: object }).span ?? {},
    );
    (seqErr as CGError & { cascadeOnly?: boolean }).cascadeOnly = true;
    recordRefusedLowering(seqErr, node as object);
    return "null /* E-CODEGEN-INVALID-LOGIC */";
  }
  if (ctx.mode === "server") {
    // S465 r3 — a comma SEQUENCE is not a scrml expression (SPEC §40.8, the S441
    // bullet: "A comma sequence … is not a scrml expression — §4.18.2 lists what a
    // bare run may be, and scrml has no comma operator"). S465 r4: a C-style `for`
    // header's comma init / update (`i = 0, j = 5`, `i++, j--`) is the same
    // operator — the SPEC names no exception for headers — so it is refused here
    // too (recorded for the owner in progress.md r4) — SUPERSEDED by ruling S464 "b" (SPEC
    // §40.8, S468 sentence): a header's init / update list is lowered element by element
    // before it reaches here (emit-control-flow `emitCForHeaderList`), so only a VALUE-
    // position sequence is refused. On the server its text fallback was also never
    // awaited (`(0, check(p, h))` shipped a Promise — truthy — so a wrong
    // password passed), so it is refused rather than lowered as text.
    // (Measured r3: refusing EVERY non-arrow hatch on the server also rejects
    // legal scrml the text rewriter is the designed lowering for — a named-arg
    // payload variant `.Found(name: "carol")` (ParseError hatch), a §14.8 tagged
    // template — so only the sequence, which is not scrml at all, is refused here.
    // See progress.md r3 for the recorded residue.)
    if (node.nativeKind === "SequenceExpression") {
      recordRefusedLowering(new CGError(
        "E-CODEGEN-INVALID-LOGIC",
        `a comma sequence \`${excerptRaw(node.raw)}\` is not a scrml expression — scrml has no comma ` +
          "operator (§40.8, S441; §4.18.2) — and it cannot be lowered in server code. Write each expression as its own " +
          "statement, and use the value you need directly.",
        (node as { span?: object }).span ?? {},
      ), node as object);
      return "null /* E-CODEGEN-INVALID-LOGIC */";
    }
    // S465 r4 — a §-ordinary JS tagged template (`String.raw\`…${x}…\``) is lowered
    // from its parts: the tag and every substitution are read as expressions and
    // emitted from the tree (so a call in a substitution is awaited like any other).
    if (node.nativeKind === "TaggedTemplateExpression") {
      const structured = emitTaggedTemplateFromText(node.raw, ctx);
      if (structured !== null) return structured;
    }
    // S465 r6 (review MED-1) — a LITERAL the expression parser keeps as a hatch (a
    // regular-expression literal `/[A-Z](\d)/`, a BigInt `10n`) holds no call: its
    // text is one literal token. Decided by parsing it (acorn — the whole text must be
    // ONE Literal node), never by scanning it; the lexical guard would read `](` in a
    // regex as a call.
    if (node.nativeKind === "Literal" && isSingleJsLiteral(node.raw)) {
      return serverTextLowering(node.raw, ctx, "a server literal", { literal: true });
    }
    // S465 r6 (review LOW-2) — a named-argument payload variant (`.Found(name: x)`) is a
    // parse-error hatch (`name:` is not an argument). Its arguments are put in the
    // declared field order (`.Found(x)`) and the result is lowered from the tree, so a
    // call in an argument is classified (awaited) like any other.
    if (node.nativeKind === "ParseError") {
      const positional = positionalizeNamedVariantCalls(node.raw);
      if (positional !== null) {
        const tree = readableExprTree(positional);
        if (tree) return emitExpr(tree, ctx);
      }
    }
    // S465 r6 — an async-coloured function-valued binding (fn-valued-bindings.ts):
    // lowered from the tree as an `async` function, its calls awaited. A body that
    // cannot be read that way falls to the guarded text path below (refused when it
    // holds a call — never shipped sync).
    if (isArrowOrFn && (node as { _asyncFnValue?: boolean })._asyncFnValue === true) {
      const fn = emitServerFnValue(node, ctx, { async: true });
      if (fn !== null) return fn;
    }
    // S466 r7 (MED-D) — a block-bodied function value is lowered from THIS node (acorn's
    // parameters and body), not from a re-read of its text.
    if (isArrowOrFn && lexicalCallInText(node.raw) !== null) {
      const fn = emitServerFnValue(node, ctx);
      if (fn !== null) return fn;
    }
    // Everything else on this path is lowered from text: refused when it calls
    // anything (server-text-guard.ts).
    return serverTextLowering(node.raw, ctx, isArrowOrFn ? "a server function value" : "a server expression", {
      arrowBody: isArrowOrFn,
      span: (node as { span?: object }).span ?? null,
    });
  }
  // g-synth-read-in-statement-bodied-on-mount-not-collapsed (S299, #262 residual)
  // — the ACTUAL locus. A STATEMENT-bodied `on mount { if (@f.isValid) {…} }`
  // desugars (ast-builder.js §6.7.1a) to a bare-expr whose exprNode is a
  // ParseError escape-hatch carrying the raw body (`if` is a statement, not an
  // expression, so safeParseExprToNode falls back to escape-hatch). emit-logic's
  // exprNode fast path routes it straight here, and the generic `rewriteExpr`
  // below lowers `@f.isValid` → `_scrml_reactive_get("f").isValid` (member access
  // on the COMPOUND value, no `isValid` key → undefined → the mount `if` never
  // fires). The AST path (emitMember) collapses the SAME read to the dotted synth
  // cell for the EXPRESSION-bodied / binding cases, which parse to real
  // call/member nodes. Reproduce that collapse on the raw string here so the
  // statement-context read agrees. Guarded on synthCellKeys (the S140 over-fire
  // guard lives inside the helper).
  const raw =
    ctx.synthCellKeys && ctx.synthCellKeys.size > 0
      ? collapseSynthSurfaceRefsInRaw(node.raw, ctx.synthCellKeys)
      : node.raw;
  // s491 (§51.0.F) — the text lowering knows no engines; its engine-cell writes are found in its
  // output and made the checked write. Every other character stays as it was.
  return checkEngineWritesInText(
    isArrowOrFn ? rewriteExprArrowBody(raw, ctx.errors) : rewriteExpr(raw, ctx.errors),
    ctx,
  );
}
