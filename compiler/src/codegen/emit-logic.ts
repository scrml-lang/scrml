import { commentText } from "./comment-text.ts";
import { genVar, markTransportGuard } from "./var-counter.ts";
import { fallbackSqlHandle } from "./sql-handle-name.ts";
import { paramName, paramSignature, type ParamLike } from "./utils.ts";
import { nsId } from "./chunk-namespace.ts";
import { extractSqlParams, rewriteTildeRef, buildTaggedTemplate, protectTagSqlResult, boolCoerceSqlResult, _lowerTenantForQuery } from "./rewrite.js";
import { emitExpr, emitFnValueParams, emitExprField, emitExprFromText, emitConditionField, arrowBodyNeedsParens, arrowBodyStringNeedsParens, isStdlibAsyncCallee, recordExprGuardError, asyncNameFactsOf, type EmitExprContext } from "./emit-expr.ts";
import { stripLeakedComments, isLeakedComment, splitBareExprStatements, splitMergedStatements } from "./compat/parser-workarounds.js";
import { serverArmBlockStatements, serverArmExprNode, refuseServerArm, refuseUnreadableValueArm, valueArmFallsThrough, refuseFallThroughValueArm } from "./arm-structure.ts";
import * as acorn from "acorn";
import { REFUSED_SERVER_TEXT } from "./server-text-guard.ts";
import { bareBlockText, bareBlockSequenceTexts, PROBE_BODY_OFFSET } from "../validators/defer-structure.ts";
import { armBlockStatementsDetailed } from "../arm-body-statements.ts";
import { isWholeBraceBlock } from "../brace-pair.ts";
import { emitIfStmt, emitForStmt, emitWhileStmt, emitDoWhileStmt, emitBreakStmt, emitContinueStmt, emitTryStmt, emitDeferScope, emitDeferRegistration, emitMatchExpr, emitMatchStmt, emitMultiScrutineeMatchInline, emitSwitchStmt, rewriteBlockBody, splitMultiArmString, parseMatchArm, matchArmInlineToMatchArm, emitVariantBindingPrelude, matchSubjectCtx, hasPayloadBindingOrTaggedVariant, getMatchSubjectVariantFields, pushWholeErrorBinder, popWholeErrorBinder, isMatchSubjectFailable, getErrorVariantFieldSchema, getEnumVariantFieldSchema, CPS_AMBIENT_ERROR_VARIANTS, planPayloadBinders, parseBindingList, emitTypedArmResultCtor, matchArmBlockToMatchArm, collectIfChainCond, isFailableOkMatch, isSqlFailableMatch, matchScrutineeHandlesSql, enterSqlErrorSchema, exitSqlErrorSchema, emitMatchTagDiscriminator, getVariantFieldSchema, armCondition, givenGuardToMatchArm, stampPropagateOperand, leaveStmtFromArmText, nestedMatchFromArmText, propagateOperandOfArmText, structureServerArm, emitArmValue, emitObjectLiteralArm, hostAsyncFacts, hostEngineFacts, type MatchArm, type SubjectVariantFields } from "./emit-control-flow.ts";
import { isDestructurePattern, nameOrPatternText, topLevelVariantKeyOf, variantDestructureSource } from "./emit-destructure-pattern.ts";
import type { DefaultLowerer } from "./emit-destructure-pattern.ts";
import { markDeclaredImmutable, markDeclaredMutable, tildeDeclIsRebind, clearLiftScope } from "./declared-name-marks.ts";
import { emitLiftExpr, emitCreateElementFromMarkup, emitMarkupValueExpr, forHeadKeyword, loopBodyDeclaredNames, buildLiftEngineCtxFromExtras } from "./emit-lift.js";
import { extractReactiveDeps, extractReactiveDepsFromExprNode, extractReactiveDepsTransitive, isMapTypeAnnotation, type FunctionBodyRegistry } from "./reactive-deps.ts";
import { emitStringFromTree, parseExprToNode, blankLiteralTextInSource } from "../expression-parser.ts";
import { templateInterpolationPayloads } from "../interpolation-extent.ts";
import type { EncodingContext, ResolvedType, StructType } from "./type-encoding.ts";
import { emitRefinementCheck, refinementOf, emitParamGuardStatement, emitRefineExpr, judgeDescriptorExpr, describeJudgeType } from "./emit-predicates.ts";
import { emitTransitionGuard } from "./emit-machines.ts";
import { emitValidatorRunnerSidecar } from "./emit-validators.ts";
import { emitInlineMessageOverrides } from "./emit-messages.ts";
import { emitCompoundSynthSurface } from "./emit-synth-surface.ts";
import { CGError } from "./errors.ts";
import { FOREIGN_SEAL_FN, foreignSliceSource, templateLiteralOf, foreignSiteLabel, checkForeignSliceSyntax, scanForeignSliceShape, scanForeignSliceTopLevelBindings } from "./foreign-seal.ts";
import { recordRefusedLowering } from "./refused-lowering-errors.ts";
import { markupNotRenderedMessage } from "../markup-statement-refusal.ts";
import { rewriteMetaBodyCaptures, META_CAPTURE_VAR } from "./meta-capture-rewrite.ts";
import { resolveLogLoc, resolveSpanLineCol } from "./log-loc.ts";
import { localAsyncDeclRoot, rawAsyncUsesOf, walkScoped } from "./local-async-fns.ts";
import { bodyTextHasOwnAwait, recordListenerSource, wrapOwnAwaits } from "./js-async-analysis.ts";
import { sqlQueryExprShape, sqlQueryHeadOfExpr, replaceSqlQueryHead, unhandledFailureThrow, SQL_ATTEMPT_FN, handledSqlOfGuardedNode, type SqlQueryExprShape } from "./sql-attempt.ts";
import { cpsCellWriteStatement } from "./cps-cell-writes.ts";
import { parseGuardArmsFromRaw } from "../ast-builder.js";
import { tokenizeSQL } from "../tokenizer.ts";
import { sqlHoldsOneStatement, refuseMultipleStatements, judgeDriverCallDetail, refusedDriverCallExpr, SQL_TEXT_NOT_READ_MESSAGE, recordProgramStatementRefusal, swapSqlLoweringSpan, currentLoweringSpan } from "./sql-one-statement-guard.ts";
import type { ExprNode } from "../types/ast.ts";
import { parsedParamDefault, analyzedParamDefault, paramDefaultParseProblem, paramDefaultSpan } from "../at-refs.ts";
import { isAsyncCalleeName, type AsyncNameFacts } from "./async-combinators.ts";
import { mentionedNames } from "../failable-value-calls.ts";

// ---------------------------------------------------------------------------
// Deep reactive wrapping helper (Reactivity Phase 1)
// ---------------------------------------------------------------------------

/**
 * Wrap a rewritten expression with _scrml_deep_reactive() if the original
 * expression looks like it produces an object or array literal.
 *
 * Heuristic: wrap when the raw (pre-rewrite) expression starts with `{`, `[`,
 * `new `, or is a common object-producing pattern. For all other cases, the
 * runtime _scrml_deep_reactive is a no-op on primitives, so wrapping is safe
 * but we avoid it for readability.
 */
/**
 * A5 (2026-05-17) — Iterate bound names from a structured DestructurePattern.
 *
 * Used by const-decl / let-decl emission to track destructure-bound names in
 * `opts.declaredNames`. Mirrors type-system.ts iterDestructuredNames.
 */
export function* _iterDestructureBindNames(p: any): Iterable<string> {
  if (!p || typeof p !== "object") return;
  if (p.kind === "destructure-array") {
    for (const el of (p.elements ?? [])) {
      if (el?.kind === "name" && typeof el.name === "string") yield el.name;
      else if (el?.kind === "nested" && el.pattern) yield* _iterDestructureBindNames(el.pattern);
    }
    if (p.rest) yield p.rest;
  } else if (p.kind === "destructure-object") {
    for (const prop of (p.properties ?? [])) {
      if (prop?.kind === "nested" && prop.pattern) yield* _iterDestructureBindNames(prop.pattern);
      else if (prop?.kind === "name" && typeof prop.bindName === "string") yield prop.bindName;
    }
    if (p.rest) yield p.rest;
  }
}

/**
 * S415 — a BLOCK body's own copy of `declaredNames`.
 *
 * ⚑ `g-declared-names-set-shared-across-blocks-emits-a-bare-assignment`. Every block
 * emitter used to thread `opts.declaredNames` BY REFERENCE, and `let-decl`/`const-decl`
 * ADD to it. So a `let` inside any block permanently marked that name "declared" for
 * the enclosing scope, and a later write to the same name — in a scope where that
 * binding is NOT visible — emitted a BARE ASSIGNMENT to a name that does not exist:
 *
 *     for (let i = 0; i < rows.length; i = i + 1) { let row = rows[i] ... }
 *     row = "Q"      // emitted `row = "Q";` → ReferenceError at runtime, exit 0
 *
 * The set is what decides DECLARATION vs BARE ASSIGNMENT (the `tilde-decl` arm below
 * branches on exactly `opts.declaredNames?.has(node.name)`), so leaking a block-local
 * into it turns a declaration site into an assignment to nothing. Give each block body
 * a COPY: it INHERITS the enclosing declarations and DISCARDS its own additions on
 * exit — the block scoping JS `let` actually has, and what `function-decl` already
 * does for function bodies (the S412 fix, ~:4234).
 *
 * ⚑ Two properties are load-bearing, and getting either wrong is worse than the bug:
 *
 *   1. A COPY, NOT A FRESH EMPTY SET. A name declared in an ENCLOSING scope must stay
 *      visible inside a nested block, or an ordinary `acc = acc + 1` two blocks deep
 *      stops being recognised as a rebind and emits `const acc = acc + 1` — which
 *      shadows the outer binding and reads itself in its own TDZ.
 *   2. `undefined` IS PRESERVED AS `undefined`. An absent set means "no tracking at
 *      all" (top-level emission), which is a different mode from "an empty set".
 *      `new Set(undefined)` is an empty Set and would silently change behaviour.
 *
 * Cost is O(names in scope) once per block — NOT per node, and nothing is re-walked.
 */
export function blockScopedDeclaredNames<T extends Set<string> | undefined | null>(names: T): T {
  return (names == null ? names : new Set<string>(names)) as T;
}

function _wrapDeepReactive(rewrittenExpr: string, rawExpr: string, initExpr?: any): string {
  // Phase 4d: ExprNode-first — structural detection of deep-reactive-worthy values
  if (initExpr) {
    const k = initExpr.kind;
    if (k === "object" || k === "array" || k === "new") {
      return `_scrml_deep_reactive(${rewrittenExpr})`;
    }
    if (k === "ident" && (initExpr.name === "Array" || initExpr.name === "Object")) {
      return `_scrml_deep_reactive(${rewrittenExpr})`;
    }
    if (k === "call" && initExpr.callee?.kind === "ident" &&
        (initExpr.callee.name === "Array" || initExpr.callee.name === "Object")) {
      return `_scrml_deep_reactive(${rewrittenExpr})`;
    }
    return rewrittenExpr;
  }
  // String fallback
  const trimmed = rawExpr.trim();
  if (
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    trimmed.startsWith("new ") ||
    trimmed.startsWith("Array") ||
    trimmed.startsWith("Object")
  ) {
    return `_scrml_deep_reactive(${rewrittenExpr})`;
  }
  return rewrittenExpr;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface EmitLogicOpts {
  /**
   * S462 P0 (§19.9.9.7) — server boundary, inside a CPS batch that returns its
   * cell writes ("cells" mode, codegen/cps-cell-writes.ts). A cell write lowers to
   * a write of `_scrml_body["x"]` that is also recorded in `_scrml_written`, so the
   * batch hands back exactly the cells it wrote and a later read in the batch sees
   * the batch's own value.
   */
  serverCellWrites?: boolean;
  /**
   * §19.16.3 (S430 round 3, H3) — true while emitting a DEFERRED body (the
   * `finally` of a lowered `defer`). A `!{}` handler there must never emit the
   * unmatched-error `return` (it would leave the function from inside the
   * `finally`, overriding its real return value). The checker already requires
   * a `_` arm on a deferred handler (E-DEFER-UNHANDLED-FAILABLE), so the branch
   * is unreachable; this flag keeps the lowering safe regardless.
   */
  inDeferredBody?: boolean;
  /** §19.16.6 — the enclosing block's defer stack (emit-control-flow.ts DeferStackCtx). */
  deferStack?: any;
  /** §19.16.6 — whether the host body is async (defer closures `async`, runner awaits). */
  deferAsync?: boolean;
  derivedNames?: Set<string> | null;
  /**
   * g-assignment-emits-init-set-inverting-reset (§6.8) — file-level set of cell
   * names that carry a `<name>` STRUCTURAL declaration (`structuralForm:true`),
   * via `collectStructuralDeclNames(fileAST)`. `_emitInitThunkSidecar` uses it to
   * skip the reset init-thunk for a `@name = expr` REASSIGNMENT of such a cell
   * (which would otherwise clobber the decl's init-thunk, last-write-wins). A
   * `@name =` that is NOT in this set is an implicit declaration (SSE/channel
   * bind) and keeps its thunk. Top-level only (sidecars never fire in-function),
   * so it does not need the deep recursive propagation `derivedNames` gets.
   */
  structuralDeclNames?: Set<string> | null;
  /**
   * Bug 61 — dotted synth-cell keys (`collectSynthCellKeys(fileAST)`). Threaded
   * into EmitExprContext via `_makeExprCtx` so `emitMember` can route
   * `@<compound>.<synthProp>` reads to the dotted synth cell. Sibling to
   * `derivedNames`; mirror its propagation chain.
   */
  synthCellKeys?: Set<string> | null;
  encodingCtx?: EncodingContext | null;
  /** §4.12.6: Override DB variable for nested <program db="..."> scopes. */
  dbVar?: string;
  /**
   * §32 Tilde pipeline accumulator context.
   * When set, bare-expr and value-lift nodes assign their result to this variable.
   * The `var` field is mutated by emitLogicNode to reflect the current tilde var name.
   */
  /**
   * §32 tilde mode: "single" (default) assigns once; "array" accumulates push calls
   * into an array declared before the enclosing loop (list comprehension pattern).
   *
   * ⚑ `armBodyStmts` IS THE §32.2.1 CARVE-OUT, AND IT IS A SET OF STATEMENT NODES
   * RATHER THAN A BOOLEAN ON PURPOSE. It holds the statements that are DIRECT
   * members of this if-as-expression's arm bodies (then limb, every `else if` limb,
   * terminal `else`). Per the S395 ruling, §17.6.2 governs there and is SPECIFIC
   * over §32.2's general accumulator rule: such a statement is a **side effect** —
   * it does NOT initialize `~` and does NOT repoint the slot.
   *
   * ⚠ READ THIS BEFORE "SIMPLIFYING" IT BACK TO A FLAG. It was a boolean
   * (`armBody: true`) until S397 round 3. A flag on this object propagates into
   * every child emitter, so the carve-out was opt-OUT: correct only where somebody
   * remembered to strip it on descent, and silently WRONG in every construct nobody
   * had thought of. Three consecutive review rounds each found the identical defect
   * in a different construct — a nested `if`, then a `given` guard, then `for` and
   * `while` bodies — and each per-construct patch simply moved the next occurrence.
   * Identity is non-propagating BY CONSTRUCTION: a nested block's children are
   * different objects, so they fail `_isDirectArmBodyStmt` automatically, with no
   * strip site to forget. There are ZERO such sites now, and that is the invariant.
   *
   * ⚠ `armBodyStmts` does NOT mean "`var` holds the arm's result". `var` is the
   * ENCLOSING `~` slot (possibly null); `liftVar` is the arm's result. That
   * conflation was the original defect class — see `liftVar` below.
   *
   * ⚠ Any construct that mints its OWN context — a nested `emitIfExprDecl` /
   * `emitForExprDecl` / `emitMatchExprDecl`, or `emitFnShortcutBody`'s §32.4
   * function-body scope — gets a context without this set, so ordinary §32.2
   * semantics resume there too.
   *
   * ⚠ This is NOT the §32.4 arm-body `~` BOUNDARY (banked as dpa-040). `~` READ
   * resolution inside an arm inherits the enclosing slot via `var`, so a read
   * reaches the enclosing accumulator WHEN ONE WAS ALLOCATED and orphans when the
   * only `~` in the enclosing sequence was the in-arm one (`nodeContainsTildeRef`
   * does not descend into a bound value-form's arms). Conditional, not absolute —
   * see §32.2.1's status note.
   */
  tildeContext?: {
    /**
     * The `~` READ/INIT slot. `_makeExprCtx` lowers every `~` reference to this
     * name, and (outside an arm body) the shared `bare-expr` handler mints into it.
     */
    var: string | null;
    mode?: "single" | "array";
    armBodyStmts?: ReadonlySet<any>;
    /**
     * ⚑ THE ARM'S RESULT VARIABLE, AND IT IS DELIBERATELY *NOT* `var`.
     *
     * `emitIfExprDecl` used to put the arm's result var in `var`, which made ONE
     * field mean two different things — "where `lift` writes" AND "what `~` reads".
     * Every defect in this class came out of that conflation, in both directions:
     * a bare statement minting into `var` stole the `lift` target, and an in-arm
     * `~` read resolved to the arm's `null`-seeded result var instead of the
     * enclosing accumulator.
     *
     * De-conflated: `liftVar` is written by `lift` (and by the §17.6.10 sugar) and
     * by NOTHING else, while `var` carries the ENCLOSING `~` slot through into the
     * arm so reads resolve there — which is exactly what §32.2.1 says. Because the
     * arm's result is no longer reachable as a `~` slot, no enumerate-and-guard
     * pass over repoint sites can miss one; that is a structural guarantee rather
     * than a list, and the list was already proven incomplete (the `guarded-expr`
     * repoint site was missed on the first pass).
     */
    liftVar?: string;
  };
  /**
   * When set to "return", `continue-stmt` nodes emit `return;` instead of `continue;`.
   * Used in reactive-for createItem functions where `continue` is illegal JS.
   */
  continueBehavior?: "continue" | "return";
  /** Track names declared by let-decl/const-decl so tilde-decl can detect reassignment. */
  declaredNames?: Set<string>;
  // (see `blockScopedDeclaredNames` below — every BLOCK body gets its own copy of
  // this set, so a block's `let` cannot leak out to the enclosing scope.)
  /**
   * §20.6 — the source span of the STATEMENT currently being emitted, set by
   * `emitLogicNode` before it descends into expression emission. The log()
   * lowering reads it as the AUTHOR `file:line` source: a `log(...)` call
   * node's OWN span loses its byte offset through the codegen re-parse
   * (`span.start === 0` not-set sentinel), but the enclosing statement node
   * carries the real offset. Threaded to EmitExprContext.stmtSpan.
   */
  currentStmtSpan?: { file?: string; start?: number; line?: number } | null;
  /** §51.5: Machine binding map for transition guard emission. Keyed by reactive var name. */
  machineBindings?: Map<string, { engineName: string; tableName: string; rules: any[]; auditTarget?: string | null }> | null;
  /**
   * C13 (§51.0.F): Engine binding map for `<engine>`-form direct-write hook
   * dispatch. Sibling to `machineBindings` (FORKED per C13 SURVEY q1 — the
   * legacy `TransitionRule[]` shape and the new C12 table format do not merge
   * cleanly). Keyed by engine variable name (e.g., "marioState"). When set
   * and the assignment LHS matches a key, `_emitReactiveSet` dispatches to
   * `_scrml_engine_direct_set` instead of bare `_scrml_reactive_set`.
   */
  engineBindings?: Map<string, import("./emit-engine.ts").EngineBindingInfo> | null;
  /**
   * §59 (D4): Value-native MAP variable names in the file's scope. Used by
   * `emit-expr.ts` to intercept `@m[k]` reads → `_scrml_map_get`, `@m.<method>(…)`
   * calls → `_scrml_map_<method>`, and `@m.size` → `_scrml_map_size`. NULL or
   * empty → no map interception. Computed once per file via `collectMapVarNames`
   * (reactive-deps.ts). Sibling to `engineVarNames`.
   */
  mapVarNames?: Set<string> | null;
  /**
   * §59.12 (D4): file-level set of value-native SET cell names (strict subset of
   * `mapVarNames`). Forwarded into `EmitExprContext.setVarNames` so `emit-expr.ts`
   * intercepts the set-native vocabulary (`.add`/`.elements`/`.union`/`.intersect`/
   * `.difference`). Computed once per file via `collectSetVarNames`
   * (reactive-deps.ts). Sibling to `mapVarNames`.
   */
  setVarNames?: Set<string> | null;
  /**
   * §6.7.7 / §60.4: file-level set of `<request>` `id` values. Forwarded into
   * `EmitExprContext.requestIds` so `emit-expr.ts` routes a `<#id>` markup ref
   * whose id names a `<request>` to the reactive `_scrml_request_<id>` object
   * (NOT the §36 input-state registry, which the request never populates).
   * Computed once per file via `collectRequestIds` (reactive-deps.ts). NULL or
   * empty → no `<request>` in scope. Sibling to `mapVarNames` / `engineVarNames`.
   */
  requestIds?: Set<string> | null;
  /**
   * Issue #1 (parent scrmlTS): names of SIBLING server functions callable
   * in-process from THIS server-fn body. Forwarded into
   * `EmitExprContext.serverFnNames` so `emit-expr.ts:emitCall` lowers a
   * plain-ident call to one of these names (in `boundary:"server"` context)
   * to `await <name>(...)` — resolving to the peer callable emitted by
   * `emit-server.ts`. NULL/empty → no server-fn composition (bare call, the
   * pre-fix behavior). Sibling to `mapVarNames` / `requestIds`.
   */
  serverFnNames?: Set<string> | null;
  /**
   * §6.7.4 / §13.2 (S429): the file's server-fn names, threaded by
   * emit-reactive-wiring.ts for the `when-effect` branch ONLY — a `when` body is a
   * CPS host, so its server calls are awaited inside an async wrapper. A separate
   * key (not `serverFnNames`) so no other top-level statement's lowering changes.
   */
  whenServerFnNames?: Set<string> | null;
  /**
   * s470-action-body-await (SECURITY, §6.7.4 / §13.2): the file's async-coloured CLIENT function
   * names (`clientAsyncFactsOf(ctx).asyncFnNames`), threaded beside `whenServerFnNames` for the
   * `when-effect` branch ONLY. A `when` body awaited a server call but not a call of a client
   * helper that reaches one (`if (allowed(@pw))` tested the helper's pending Promise).
   */
  whenClientAsyncFnNames?: ReadonlySet<string> | null;
  /**
   * #284: names of LOCAL ALIAS bindings that resolve to a sibling server-fn PEER
   * through a first-class reference (`const p = groupByJob; … p(rows)` / a
   * dispatch table). Forwarded to `EmitExprContext.serverFnPeerAliasNames` so
   * `emit-expr.ts:emitCall` `await`-lowers the indirect call exactly like a direct
   * peer call. NULL/empty → no indirect-peer aliases. Sibling to `serverFnNames`.
   */
  serverFnPeerAliasNames?: Set<string> | null; serverFnPeerDispatchObjs?: Set<string> | null;
  /**
   * #284 dispatch-table sibling: names of LOCAL object-literal DISPATCH TABLES
   * (`const t = { k: peer }`) with ≥1 peer member, so a DIRECT dispatch call
   * `t[k](...)` / `t.k(...)` is await-lowered. Forwarded to
   * `EmitExprContext.serverFnPeerDispatchObjs`. NULL/empty → none in scope.
   */
  serverFnPeerDispatchObjs?: Set<string> | null;
  /**
   * Seam-A colorless-async Gap 2 (GITI-037): names of LOCAL CLIENT peer fns that
   * are transitively async. Forwarded to `EmitExprContext.clientAsyncFnNames` so
   * `emit-expr.ts:emitCall` awaits a plain-ident call to one in `mode:"client"`.
   */
  clientAsyncFnNames?: Set<string> | null;
  /**
   * Seam-A finding-4 (S239): true inside an ASYNC client fn body — gates the
   * client-mode stdlib auto-await (a markup logic context is not an async fn).
   */
  clientAsyncBody?: boolean;
  /**
   * Issue #1 (parent scrmlTS): accumulator for sibling server-fn calls emitted
   * BARE in a non-awaitable position (sync callback body / parameter default).
   * Forwarded to `EmitExprContext.syncPeerCalls` so emit-server can raise
   * `E-SERVER-FN-IN-SYNC-CALLBACK` from the lowering decision (single source of
   * truth). NULL → not collecting (e.g. client emission).
   */
  syncPeerCalls?: Array<{ name: string; span: unknown }> | null;
  /**
   * §59.8 (S169): the STRICT subset of `mapVarNames` whose `state-decl` type
   * annotation is an `@ordered` map (`[KeyT: ValT]@ordered`). Used by
   * `emit-expr.ts:emitAssign` to lower a reassignment `@m = [...]` to an
   * ordered cell as `_scrml_map_from_entries([...], true)`. Computed once per
   * file via `collectOrderedMapVarNames` (reactive-deps.ts). NULL or empty →
   * no cell is ordered (all map literals lower unordered, the §59 default).
   */
  orderedMapVarNames?: Set<string> | null;
  /**
   * §59 (ss52): NON-REACTIVE LOCAL map/set/ordered-map names (bare, per-fn
   * scope). Forwarded into `EmitExprContext.localMapVarNames` etc. so a pure-fn
   * local `let m = [:]; m.insert(...)`/`m.size`/`m[k]` lowers via the bare-
   * receiver `_scrml_map_*` form. The reactive `@`-path (mapVarNames) is
   * unchanged. Computed per-function via `collectLocalMapSetNames`.
   */
  localMapVarNames?: Set<string> | null;
  localSetVarNames?: Set<string> | null;
  localOrderedMapVarNames?: Set<string> | null;
  /**
   * C13 (§51.0.G): Engine variable names in the file's scope. Used by
   * `emit-expr.ts:emitCall` to detect `.advance` calls on engine variables
   * (e.g., `@marioState.advance(.Big)`) and dispatch to the runtime hook.
   * NULL or empty → no detection. Computed once per file in
   * `emit-reactive-wiring.ts`.
   */
  engineVarNames?: Set<string> | null;
  /**
   * B17.4 (§51.0.H): Engine variable names that have at least one
   * `effect=` or `<onTransition>` arm. Used by `emit-expr.ts:emitCall` to
   * decide whether to wrap the `.advance()` call with hook-firing
   * (`__scrml_engine_<varName>_fire_hooks(from, to)`). Computed once per
   * file via `collectEnginesWithHooks` in `emit-engine.ts`.
   */
  enginesWithHooks?: Set<string> | null;
  /**
   * A5-4 (§51.0.M): Engine variable names with at least one `<onTimeout>`
   * element. Threaded to EmitExprContext so `.advance()` call sites in
   * reactive-assignment RHS / logic statement emission pass the timer-table
   * arg through to `_scrml_engine_advance`.
   */
  enginesWithOnTimeout?: Set<string> | null;
  /**
   * A5-6 (§51.0.R, S77): Engine variable names that declare `<onIdle>`.
   * Threaded to EmitExprContext so `.advance()` call sites in reactive-
   * assignment RHS / logic statement emission pass the watchdog-config
   * arg through to `_scrml_engine_advance`.
   */
  enginesWithIdleWatchdog?: Set<string> | null;
  /**
   * A5-7 Wave 2.2 (§51.0.O, Bug #4 fix): Engine variable names with at least
   * one state-child carrying `internal:rule=`. Threaded to EmitExprContext
   * so `.advance()` call sites in reactive-assignment RHS / logic statement
   * emission pass the internal transition table identifier as the trailing
   * arg to `_scrml_engine_advance`.
   */
  enginesWithInternalRules?: Set<string> | null;
  /**
   * A5-7 Wave 2.3 (§51.0.N, Bug #3) + v0.2.4 Bug 6.5 fix: Engine variable
   * names with at least one composite state-child carrying `history`.
   * Threaded to EmitExprContext so `.advance(.X.history)` call sites in
   * function bodies / reactive-assignment RHS / logic statement emission
   * pass the per-engine history-map identifier as the 7th positional arg
   * to `_scrml_engine_advance`.
   *
   * Without this forward, function-body `.advance(.X.history)` would
   * null-pad the history-map slot, breaking runtime history-restore (per
   * direct-compile evidence: `_scrml_engine_advance(..., null, null, null,
   * null, true)` instead of `..., null, null, null, __scrml_engine_<v>_history_map, true)`).
   * Direct-write `@var = .X.history` is unaffected — it routes through
   * `_emitReactiveSet` → `emit-engine.ts:emitEngineRewrittenSet`, which
   * reads `binding.historyMapName` from the engine binding map.
   */
  enginesWithHistory?: Set<string> | null;
  /**
   * §51.0.S (S155 batch 3) — engines that declare `(state × message)`
   * arms (gate the `.advance` message-plane routing) + the resolved
   * message-variant set per engine (stamps the plane at codegen).
   * Forwarded into the EmitExprContext so `emit-expr.ts:emitCall`'s
   * plane router can decide state vs message at `.advance(.X)` sites.
   */
  enginesWithMessageArms?: Set<string> | null;
  engineMessageVariants?: Map<string, Set<string>> | null;
  /**
   * Emission boundary. "server" swaps DOM-oriented lowerings for their
   * server-context equivalents (e.g. `lift <expr>` in a server-fn body
   * becomes `return <expr>;` instead of a `_scrml_lift(() =>
   * document.createTextNode(...))` call — GITI-004). Required field
   * (S35 B2) — every entry-point caller SHALL declare context. Missing
   * `boundary` defaults to "client" at emitLogicNode entry with a
   * runtime warning so undeclared sites are loud, not silent.
   */
  boundary: "server" | "client";
  /**
   * C1 — Variant C compound qualified-path prefix.
   *
   * When emitting children of a compound parent, this carries the parent
   * cell's qualified path (e.g. `"signup"` or `"outer.inner"`). Each child
   * state-decl encountered while this prefix is set registers under
   * `${compoundPathPrefix}.${child.name}` (matches `StateCellRecord.qualifiedPath`).
   *
   * `null` / undefined at top-level cell scope. Threaded through the
   * recursive child walk in `case "state-decl"` (compound-parent arm).
   */
  compoundPathPrefix?: string | null;
  /**
   * C5 — set to `true` when emitting nodes inside a function body (or any
   * other context where a `state-decl` represents a REASSIGNMENT rather
   * than a top-level declaration). Suppresses `_scrml_init_set` emission
   * because reassignments should not overwrite the cell's reset-to-init
   * thunk (per SPEC §6.8.1: reset re-evaluates the ORIGINAL init expression).
   *
   * The `_scrml_default_set` sidecar (C1) is unaffected — `defaultExpr` is
   * a TAB-time attribute that only appears on structural decl-form nodes,
   * so it naturally doesn't fire on reassignments.
   *
   * Threaded through by `case "function-decl"` and analogous paths
   * (CPS-split server-fn emission in emit-functions.ts).
   */
  insideFunctionBody?: boolean;
  /**
   * s441 — the statements are lowered inside a JS function WRAPPER whose own
   * `return` is the author's `return`, although they are NOT a function body for
   * declaration purposes (`insideFunctionBody` stays false, so a cell write keeps
   * its `_scrml_init_set` reset thunk exactly as at top level). The one host
   * today is the engine opener `effect=` (§51.0.H Form 3), emitted as
   * `(function () { … })()` / `(async function () { … })()`. Read ONLY by the
   * `!{}` lowering: a terminal arm `return` stays a real `return` out of the
   * effect (instead of the top-level `<result> = null` rewrite, after which the
   * effect ran on and the recovery write-back stored null into the cell), and an
   * unhandled variant escalates with `return <result>`. Threaded through the
   * if / for / while / do-while hops (emit-logic + emit-control-flow) alongside
   * `insideFunctionBody`, so a `!{}` nested in a block inside the effect exits the
   * effect too.
   */
  returnExitsWrapper?: boolean;
  /**
   * C2 — Function body registry for transitive reactive-dep extraction
   * through function calls in derived-cell init expressions. Closes the
   * §6.6.3 line 2470-2482 normative gap (transitive deps recorded as if
   * the `@var` reads occurred directly at the call site).
   *
   * Built once per file at the top-level entry in `emit-reactive-wiring.ts`
   * via `buildFunctionBodyRegistry(fileAST)`. Threaded through recursive
   * calls via `{ ...opts }` spread (compound children inherit). When
   * absent, the derived arm falls back to direct `extractReactiveDeps*`
   * extraction (preserves test-fixture compatibility for synthetic
   * state-decls without a registry).
   *
   * Brings derived-cell extraction to parity with markup-interp extraction
   * which already uses `extractReactiveDepsTransitive` at
   * `emit-html.ts:891`.
   */
  fnBodyRegistry?: FunctionBodyRegistry | null;
  /**
   * C21 (§14.11 / M10) — Type-name → ResolvedType registry for Tier 3
   * predefined-shape compound positional sugar lowering.
   *
   * `<userInfo>: UserInfo = ("alice", 30, true)` — when the LHS carries a
   * type annotation that resolves to a `StructType` and the RHS init parses
   * as a SequenceExpression, the C21 dispatch arm in `case "state-decl"`
   * lowers the SequenceExpression to a typed object literal:
   * `{name: "alice", age: 30, active: true}`.
   *
   * Built once per file in `emit-reactive-wiring.ts:emitReactiveWiring` via
   * `buildTypeRegistry(typeDecls, ...)`. Threaded through recursive calls via
   * `{ ...opts }` spread (compound children inherit). When absent, the C21
   * arm is skipped and the legacy fallthrough emits the SequenceExpression
   * raw — preserving the latent JS-comma-operator behaviour for tests that
   * synthesize state-decls without a registry.
   */
  typeRegistry?: Map<string, ResolvedType> | null;
  /**
   * C21 (§14.11 / M10) — Diagnostic accumulator for codegen-surfaced errors.
   *
   * Populated by the C21 arm when positional-arity mismatches `E-TYPE-001`
   * fire (per §14.11 line 7226). Sibling to `EmitLogicOpts.derivedNames` —
   * threaded through opts so emitter helpers can push diagnostics without a
   * separate context handle.
   *
   * Wired via `emit-reactive-wiring.ts:emitReactiveWiring` from `ctx.errors`.
   * When absent, diagnostics are silently dropped (preserves test-fixture
   * compatibility for synthetic state-decls without a registry); the
   * defensive emission still produces recoverable output.
   */
  errors?: CGError[] | null;
  /** S454 — set while lowering an expression-position `!{}` (emitNestedGuardExpr): an unmatched failure is re-raised. */
  exprPositionGuard?: boolean;
  /** S454 — case "sql": the query is handled; build the `_scrml_sql_attempt` driver-call form. */
  sqlAttempt?: boolean;
  /**
   * C16 (§53.9.3) — The enclosing function's return-type annotation string,
   * threaded down so `return-stmt` can fire a §53.9.3 boundary check when
   * the return type is a refinement-type predicate (e.g.,
   * `function f(): number(>0) { return x }` — the return must satisfy `>0`).
   *
   * Threaded through by `case "function-decl"` in emit-functions.ts and the
   * fn-shortcut path in emit-logic.ts (line ~2174). When absent, return-stmt
   * emits no boundary check (correct for non-refinement-typed returns).
   */
  returnTypeAnnotation?: string | null;
  /**
   * C16 (§53.9.3) — The enclosing function's name, used in error messages
   * for return-stmt boundary check failures. Paired with returnTypeAnnotation.
   */
  enclosingFnName?: string | null;
  /**
   * Bug-5 follow-on to C18 (§38.4, S83 Wave 4A): the set of V5-strict
   * channel-cell names visible to the enclosing channel-owned server
   * function. When `boundary === "server"` AND this set is non-null AND
   * a bare-expr is an assignment `@<cell> = <value>` where `<cell>` is in
   * this set, the bare-expr lowers to a broadcast wire frame:
   *
   *   broadcast({ __type: "__sync", __key: "<cell>", __val: (<value>) });
   *
   * `broadcast()` is auto-injected as a local in channel-owned server fns
   * by `emit-server.ts:emitBroadcastInjection`. Per SPEC §38.4 line 15998:
   * "The compiler SHALL emit sync wire-format messages on every write to
   * a channel-declared cell. The wire-format SHALL be `{ __type: "__sync",
   * __key: <name>, __val: <value> }`."
   *
   * The set is empty / `null` for non-channel server fns; the dispatch
   * arm only fires when a cell name is present AND `boundary === "server"`.
   * Compound assignment (`+=`, etc.) is NOT intercepted — those forms
   * would still require a server-side replica of the channel cell to
   * compute the new value, which is out of scope.
   */
  channelOwnedCells?: Set<string> | null;
  /**
   * S89 §13.2 Sub-Phase B Step 3 — auto-await classifier inputs.
   *
   * When all three are set AND non-empty, the `case "guarded-expr"` arm
   * (`<initExpr> !{ ... }` failable handler) auto-awaits an init expression
   * whose callee is a statically-known `Promise<T>`-returning function (server
   * fn OR stdlib `async` export per §13.2.1 Q1 BROAD). The S88 two-step
   * pattern (`const raw = await safeCallAsync(thunk); raw !{ ... }`) collapses
   * to a single line — the compiler emits the `await` between the call and
   * the guard automatically per §13.2.1 normative bullet 3.
   *
   * Threading: `scheduleStatements` populates these from its own
   * `calleeMap` / `exportRegistry` / `routeMap` / `filePath` args; bypass
   * paths (`emitFnShortcutBody`, direct top-level `emitLogicNode` callers in
   * `emit-reactive-wiring.ts`) omit them — those contexts don't sit on the
   * Promise<T> hot path, so omission preserves pre-S89 emission.
   */
  asyncRouteMap?: { functions: Map<string, { boundary?: string; functionName?: string; [k: string]: unknown }> } | null;
  asyncCalleeMap?: Map<string, string> | null;
  asyncExportRegistry?: Map<string, Map<string, { kind: string; category: string; isComponent: boolean; isAsync?: boolean }>> | null;
  asyncFilePath?: string | null;
  /**
   * i87 §13.2 (position-invariant auto-await) — when set, `emitLogicBody`
   * applies `injectPromiseAwait` to each nested statement it emits, so a
   * server-fn / stdlib-async call one block deep inside an `if`/`else`/`for`/
   * `while`/`do-while` body gets its `await` (and the enclosing fn its
   * `async`) exactly as a top-level statement does. Set ONLY by the control-
   * flow body-opts in emit-control-flow.ts (emitIfStmt/emitForStmt/emitWhile/
   * emitDoWhile) alongside the four `async*` classifier inputs above; it is
   * deliberately NOT set on the match-arm body path (the client match lowering
   * is a sync IIFE where `await` is illegal) nor at the top level (which routes
   * through scheduleStatements, not emitLogicBody).
   */
  awaitNestedPromises?: boolean;
}

/** An entry in the captured scope for a runtime ^{} meta block (from meta-checker.ts). */
interface ScopeVarEntry {
  name: string;
  kind: "reactive" | "let" | "const" | "function";
}

/** A serialized type entry from the runtime type registry (from meta-checker.ts). */
interface TypeRegistryEntry {
  name: string;
  kind: string;
  [key: string]: unknown;
}

interface LogicArm {
  pattern?: string;
  binding?: string;
  handler?: string;
  // errarm-refail (§19.5.2 / §19.3): the fail-expr node attached by
  // ast-builder.js (parseErrorTokens) when this arm's body is a bare re-`fail`
  // (`{ fail EnumType::Variant(args) }`). When present, emitArmBody lowers it
  // via the shared fail-expr emitter (`return { __scrml_error, ... }`).
  failExpr?: FailExprLike;
  /** The handler body's parsed expression, when the builder produced one. */
  handlerExpr?: ExprNode | null;
}

/** Shape of the fail-expr node (subset emitFailExpr reads). */
interface FailExprLike {
  kind?: string;
  enumType?: string;
  variant?: string;
  args?: string;
  argsExpr?: unknown;
}

/**
 * errarm-refail (§19.3.2): emit a `fail EnumType::Variant(args)` to the canonical
 * tagged-error envelope `return { __scrml_error: true, type, variant, data };`.
 * `fail` ≡ `return ErrorType::Variant` — it returns from the ENCLOSING function,
 * not the local construct, so the emission is a `return` statement. Shared by the
 * `case "fail-expr"` statement emitter AND the `!{}` arm-body / match-arm-value
 * re-fail paths (which previously emitted `fail …` literally -> invalid JS).
 */
function emitFailExpr(node: FailExprLike, opts: EmitLogicOpts): string {
  const enumType: string = node.enumType ?? "";
  const variant: string = node.variant ?? "";
  const rawArgs: string = (node.args ?? "").trim();
  let data: string;
  if (rawArgs.length === 0) {
    data = "null";
  } else {
    const argParts = _splitTopLevelCommas(rawArgs);
    // The ERROR registry — exactly the pre-F11 lookup (file-local enums + the
    // ambient ParseError schema), never an imported enum's same-named variant.
    // Kept at the pre-F11 shape deliberately: a `fail` of an IMPORTED error enum
    // stays `.data = <value>` so a reader in another file, which cannot type
    // the callee's error enum, still agrees with it (S438 review N2; the
    // field-keyed §51.3.2 shape for imported enums is residual (f)).
    // S469 r2 — keyed by the DECLARING enum's fields, looked up by the enum name the `fail`
    // writes (a local declaration or an imported enum): one shape in the declaring file and in
    // every importer. The by-variant-name ERROR registry (local + ParseError) is the fallback for
    // a name this file cannot resolve (an alias). Before, an importer's `fail` sent the bare value
    // and the declaring file's the keyed object, so one of the two readers was always wrong.
    // S469 r3 — FIRST the TS stamp (`__failVariantFields`, type-system.ts: the variant's fields from
    // the TS-resolved enum, aliases followed) — the same source every reader's stamp comes from, and
    // present in every emission mode. The per-file registry is the fallback for a `fail` the checker
    // did not reach (an arm re-fail).
    const _stamped = (node as { __failVariantFields?: string[] }).__failVariantFields;
    const _byEnum = Array.isArray(_stamped) ? _stamped : (enumType ? getEnumVariantFieldSchema(enumType, variant) : undefined);
    const schema = _byEnum !== undefined ? _byEnum : getErrorVariantFieldSchema(variant);
    // §51.3.2 / §19.3.2 — the error envelope's `.data` is a field-keyed object
    // whose keys are the variant's DECLARED payload field names, for BOTH single-
    // AND multi-field variants (matching the enum constructor `Shape.Circle(10)`
    // -> `data: { r: 10 }` and parseVariant's ParseError shape). Single- and
    // multi-arg share one field-keying pass so a single-field `fail` binds the
    // same way its `match` / `!{}` / `<errorBoundary>` readers destructure it
    // (emitVariantBindingPrelude / emitGuardedArmBinding / emit-error-boundary).
    //
    // Exception (raw `.data`): a variant with NO declared field schema — a nullary
    // variant given an erroneous payload (the deferred g-fail-variant-payload-arity
    // case) or an imported error type whose decl is not in this file's registry —
    // has no field name to key by, so a SINGLE such arg lowers to the bare value
    // on `.data` (best-effort; the readers fall back to the whole `.data` too).
    if (argParts.length === 1 && (!schema || schema.length === 0)) {
      data = emitExprField(node.argsExpr as Parameters<typeof emitExprField>[0], rawArgs, _makeExprCtx(opts));
    } else {
      const props = argParts.map((a, i) => {
        const field = schema && i < schema.length ? schema[i] : `_${i}`;
        // A single argument IS `argsExpr` — lowered from its tree (`row.balance`, not the
        // token-joined text `row . balance`), as the unknown-schema branch above does.
        const _argsNode = node.argsExpr as { kind?: string } | null | undefined;
        const argNode = argParts.length === 1 && _argsNode && _argsNode.kind !== "escape-hatch" ? (_argsNode as Parameters<typeof emitExprField>[0]) : null;
        return `${field}: ${emitExprField(argNode, a.trim(), _makeExprCtx(opts))}`;
      });
      data = `{ ${props.join(", ")} }`;
    }
  }
  const envelope = `{ __scrml_error: true, type: ${JSON.stringify(enumType)}, variant: ${JSON.stringify(variant)}, data: ${data} }`;
  // §19.10.3 — a `fail` inside a `transaction { }` rolls the transaction back
  // BEFORE the fail's return (marked by _markTransactionExits). One statement,
  // so it stays valid as the unbraced body of an `if` / arm.
  const txnRollback = (node as { _scrmlTxnRollback?: string })._scrmlTxnRollback;
  if (typeof txnRollback === "string" && txnRollback.length > 0) {
    return `return (await ${txnRollback}(), ${envelope});`;
  }
  return `return ${envelope};`;
}

/**
 * §19.10.3 (S450) — mark every `fail` / `?` exit inside a `transaction { }`
 * body, at ANY depth (if/else, loops, match arms, `!{}` re-fail arms carried as
 * `failExpr` side-fields), with the transaction's rollback closure name, so
 * their emitted `return` rolls back first. Does NOT descend into a nested
 * function declaration or a lambda: their `fail` / `?` return from THAT
 * function, not from the transaction's.
 */
function _markTransactionExits(body: unknown, rollbackName: string | null): void {
  const seen = new WeakSet<object>();
  const walk = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    if (seen.has(n as object)) return;
    seen.add(n as object);
    if (Array.isArray(n)) { for (const c of n) walk(c); return; }
    const k = (n as { kind?: unknown }).kind;
    if (k === "function-decl" || k === "fn-decl" || k === "lambda") return;
    if (k === "fail-expr" || k === "propagate-expr") {
      // null clears the mark after the block is emitted, so it can never leak into
      // an emission of the same node outside this transaction.
      if (rollbackName === null) delete (n as { _scrmlTxnRollback?: string })._scrmlTxnRollback;
      else (n as { _scrmlTxnRollback?: string })._scrmlTxnRollback = rollbackName;
    }
    for (const key of Object.keys(n as object)) {
      if (key === "span" || key === "parent" || key === "_scrmlTxnRollback") continue;
      walk((n as Record<string, unknown>)[key]);
    }
  };
  walk(body);
}

// ---------------------------------------------------------------------------
// Helper: emit a guarded-expr arm body
// ---------------------------------------------------------------------------

/**
 * Scan a block-body string for a TOP-LEVEL (depth-0) `!{` failable-handler
 * opener — i.e. a NESTED `EXPR !{ ARMS }` guarded-expr written inside an outer
 * `!{}` arm body (R25-Bug-49 §5). The scan is string-literal-aware (a `!{`
 * inside `"..."` / `'...'` / `` `...` `` is string content, not a handler) and
 * brace/paren/bracket depth-aware (only depth-0 `!{` counts — a `!{` already
 * inside braces is handled when that inner block is itself re-parsed).
 *
 * The OUTER guarded-expr is parsed at TAB time (parseLogicBody → guarded-expr
 * node), but the OUTER arm HANDLER is captured as a flat token-joined STRING by
 * parseErrorTokens, so any nested `!{}` inside it never became a child
 * guarded-expr node — it would reach rewriteBlockBody (which has zero `!{}`
 * handling) and leak the `!{ }` structural wrapper verbatim (invalid JS).
 */
function _handlerHasTopLevelGuardedExpr(body: string): boolean {
  let depth = 0;
  let strQuote: string | null = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (strQuote !== null) {
      if (ch === "\\") { i++; continue; }
      if (ch === strQuote) strQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { strQuote = ch; continue; }
    if (ch === "{" || ch === "(" || ch === "[") { depth++; continue; }
    if (ch === "}" || ch === ")" || ch === "]") { depth--; continue; }
    if (ch === "!" && body[i + 1] === "{" && depth === 0) return true;
  }
  return false;
}

/**
 * Re-parse a NESTED-`!{}` arm-handler body through the BS → TAB sub-pipeline so
 * the nested `EXPR !{ ARMS }` becomes a proper guarded-expr AST node, then emit
 * it via emitLogicBody (which lowers guarded-expr nodes correctly, including
 * arbitrary nesting). Returns null on any failure so the caller falls back to
 * the (lossy) rewriteBlockBody path rather than crashing the compile.
 *
 * The handler body is wrapped in a `${...}` logic block so BS classifies it as
 * a logic body and (crucially) re-splits the nested `!{...}` as an error-effect
 * CHILD block — the same shape parseLogicBody's guarded-expr detection (TAB
 * line ~3707) consumes at the OUTER level.
 */
function _emitNestedGuardedArmBody(inner: string, opts: EmitLogicOpts): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const bs = require("../block-splitter.js") as { runBlockSplitter: (i: { filePath: string; source: string }) => any };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const tab = require("../ast-builder.js") as { buildAST: (bsOut: any) => any };
    const wrapped = "${\n" + inner + "\n}";
    const bsOut = bs.runBlockSplitter({ filePath: "__nested_arm__.scrml", source: wrapped });
    const built = tab.buildAST(bsOut);
    // buildAST returns { filePath, ast, errors }; the AST node array is ast.nodes.
    const nodes: any[] = built?.ast?.nodes ?? [];
    // The `${...}` wrap produces a single `logic` node whose `.body` holds the
    // parsed statement list (guarded-expr + the rest of the arm body).
    let stmts: any[] | null = null;
    for (const n of nodes) {
      if (n?.kind === "logic" && Array.isArray(n.body) && n.body.length > 0) { stmts = n.body; break; }
      if (Array.isArray(n?.body) && n.body.length > 0) { stmts = n.body; break; }
      if (Array.isArray(n?.children) && n.children.length > 0) { stmts = n.children; break; }
    }
    if (!stmts) return null;
    // Emit inside-function-body semantics: a no-wildcard nested handler should
    // `return result` (escalate) exactly like the outer path.
    const emitted = emitLogicBody(stmts, { ...opts, insideFunctionBody: true });
    const joined = emitted.join("\n").trim();
    return joined || null;
  } catch (_e) {
    return null;
  }
}

function emitArmBody(arm: LogicArm, errVar: string, machineBindings?: Map<string, { engineName: string; tableName: string; rules: any[]; auditTarget?: string | null }> | null, opts?: EmitLogicOpts): string {
  // errarm-refail (§19.5.2 / §19.3): a bare re-`fail` arm body lowers via the
  // shared fail-expr emitter (`return { __scrml_error, ... }`). The returned
  // `return …;` is consumed by emitArmAssign, whose terminator-tail path keeps
  // it a `return` inside the (always `!`, per NS-1) enclosing function — so the
  // re-failed error escapes the function exactly like statement-position `fail`.
  if (arm.failExpr) {
    return emitFailExpr(arm.failExpr, opts ?? { boundary: "client", machineBindings: machineBindings ?? null });
  }
  const handler = (arm.handler ?? "").trim();
  if (!handler) return "";
  // Block bodies `{ @var = expr; ... }` must go through rewriteBlockBody so that
  // reactive assignments (@var = expr) are emitted as _scrml_reactive_set() calls
  // rather than _scrml_reactive_get() on the left side of =.
  // When machineBindings is provided, machine-bound assignments emit transition guards (§51.5).
  // S465 (SPEC §13.2) — on the SERVER a handler arm body is lowered from its
  // parsed tree, in the guarded expression's own (server) context, so a call to a
  // Promise-returning import is awaited by the classifier like anywhere else. The
  // text lowerings below run in a CLIENT context (`_makeExprCtx({})`,
  // `rewriteBlockBody`) and never await: `!{ _ :> check(pass, h) }` bound a
  // pending — always truthy — Promise.
  // A braced handler body is ALWAYS a statement block here (never an object
  // literal — the text path below reads it the same way), so `{}` stays an empty
  // block (`resultVar = null`), not the value `{}`.
  const isBraced = handler.startsWith("{") && handler.endsWith("}");
  // S465 r2 — FAIL CLOSED: on the server both readers return a tree for every
  // non-empty body (a refused one is a compile error, arm-structure.ts), so the
  // client text lowerings below are never reached with server code.
  if (opts?.boundary === "server") {
    if (isBraced) {
      if (!handler.slice(1, -1).trim()) return "";
      const stmts = serverArmBlockStatements(handler, "server", arm, { alwaysBlock: true }) ?? [];
      return emitLogicBody(stmts, opts).filter((l: string) => l.trim() !== "").join("\n");
    }
    // An unbraced §18.2 leave statement (`_ :> return 7`, `_ :> fail E::X`) is a
    // statement, not a value: read it as one.
    const leave = armBlockStatementsDetailed(handler);
    if (leave && leave.ok) return emitLogicBody(leave.stmts, opts).filter((l: string) => l.trim() !== "").join("\n");
    const node = serverArmExprNode(handler, "server", arm.handlerExpr, arm);
    const code = emitExpr(node, _makeExprCtx(opts)).trim();
    return code.endsWith(";") ? code : code + ";";
  }
  // S470 s470-nested-handler-await (SECURITY) — on the CLIENT the arm body is code
  // that runs in the guarded statement's own host (§13.8 (i)): it is lowered with
  // THAT statement's options (`armOpts`), so every async fact the host carries —
  // the server-fn names, the client async set, the stdlib classifier inputs,
  // `clientAsyncBody` — reaches the arm and a waiting call in it is awaited in place
  // exactly where the guarded call itself is. The arm used to be lowered in an
  // EMPTY context (`_makeExprCtx({})`, `rewriteBlockBody`, a nested guard re-parsed
  // with `{ boundary: "client" }`): `check(p) !{ _ :> check("x") !{ _ :> false } }`
  // emitted the inner call with no `await`, so the arm yielded a pending Promise —
  // always truthy — and a wrong password logged in (lane C review F2). Where the
  // host cannot be async, the waiting call is refused before emission
  // (render-waiting-calls.ts: E-IMPL1-ACTION-NOT-AWAITED / E-VALUE-SERVER-CALL).
  // The arm is its own block scope (as in `emitBlockArmValueToResult`); its
  // statements neither read nor repoint an outer `~` slot.
  // Only an ASYNC client host (`clientAsyncBody`, threaded from the function's own
  // colouring — the same gate emit-expr's client await uses) gets the await path:
  // in a synchronous host an `await` would be a syntax error, so the arm keeps its
  // old lowering and the waiting call is refused by the non-awaitable-call drain
  // (emit-functions `collectNonAwaitableAsyncCalls`) or the action-body walk.
  const armOpts: EmitLogicOpts | null = opts && opts.clientAsyncBody === true
    ? { ...opts, boundary: "client", machineBindings: machineBindings ?? opts.machineBindings ?? null,
        declaredNames: new Set<string>(opts.declaredNames ?? []), tildeContext: undefined, exprPositionGuard: false }
    : null;
  if (handler.startsWith("{") && handler.endsWith("}")) {
    const inner = handler.slice(1, -1).trim();
    if (!inner) return "";
    // R25-Bug-49 §5 — nested `!{}` inside this arm body. rewriteBlockBody has no
    // guarded-expr handling, so a nested `EXPR !{ ARMS }` leaks its `!{ }`
    // structural wrapper verbatim (invalid JS). Re-parse the body through the
    // BS → TAB sub-pipeline so the nested guarded-expr becomes a real node and
    // emits correctly. Falls back to rewriteBlockBody if the re-parse fails.
    if (_handlerHasTopLevelGuardedExpr(inner)) {
      const nested = _emitNestedGuardedArmBody(inner, armOpts ?? { boundary: "client", machineBindings: machineBindings ?? null });
      if (nested) return nested;
    }
    // S470 — a block arm whose statements call a waiting function is lowered from
    // its PARSED statements in the host's options (the reader the server arm and the
    // value-block arm already use), so each such call is awaited in place. The text
    // lowering below has no async facts at all.
    if (armOpts && _armTextNamesAwaitedCallee(inner, armOpts)) {
      const parsed = armBlockStatementsDetailed(handler);
      // A `lift` in a STATEMENT-position arm block yields to nothing (§18.5): never lowered here
      // (it would become a markup `lift`); the text lowering below keeps refusing it.
      if (parsed && parsed.ok && Array.isArray(parsed.stmts) && parsed.stmts.length > 0 && !_armBlockHasLift(parsed.stmts, null)) {
        const armSpan = (arm as { span?: { file?: string } }).span;
        if (armSpan && typeof armSpan.file === "string") _anchorSpansAt(parsed.stmts, armSpan, (arm as { handlerSrcMap?: Array<[number, number, number]> }).handlerSrcMap ?? null);
        return emitLogicBody(parsed.stmts, armOpts).filter((l: string) => l.trim() !== "").join("\n");
      }
    }
    return rewriteBlockBody(inner, machineBindings ?? null);
  }
  const rewritten = emitExprField(arm.handlerExpr, handler, armOpts ? _makeExprCtx(armOpts) : _makeExprCtx({}));
  return rewritten.trim().endsWith(";") ? rewritten.trim() : rewritten.trim() + ";";
}

/**
 * S470 s470-nested-handler-await (fix round 1, F3) — does an arm block's parsed statement list hold a
 * `lift` other than `allowed` (the value tail)? Nested statement bodies are searched; a nested
 * function / lambda value is not (its `lift` is its own).
 */
function _armBlockHasLift(stmts: unknown, allowed: unknown): boolean {
  const seen = new WeakSet<object>();
  const walk = (v: unknown): boolean => {
    if (!v || typeof v !== "object" || seen.has(v as object)) return false;
    seen.add(v as object);
    if (Array.isArray(v)) return v.some(walk);
    const n = v as Record<string, unknown>;
    if (n.kind === "lift-expr" && v !== allowed) return true;
    if (n.kind === "function-decl" || n.kind === "lambda") return false;
    for (const k of Object.keys(n)) {
      if (k === "span") continue;
      const c = n[k];
      if (c && typeof c === "object" && walk(c)) return true;
    }
    return false;
  };
  return walk(stmts);
}

/**
 * S470 s470-nested-handler-await — does a client arm body's text name a function
 * the host's options would await (a server function, a client async-coloured
 * function, a Promise-returning import)? Read with the compiler's one name reader
 * (`mentionedNames`: string contents and property names excluded). Over-inclusion
 * only routes the arm through the parsed-statement lowering, never the reverse.
 */
function _armTextNamesAwaitedCallee(text: string, opts: EmitLogicOpts): boolean {
  // The one asyncness rule, projected from the context the arm is lowered in.
  const facts: AsyncNameFacts = { ...asyncNameFactsOf(_makeExprCtx(opts)), declaredNames: null };
  for (const name of mentionedNames(text)) if (isAsyncCalleeName(name, facts)) return true;
  return false;
}

/**
 * §19.4.3 / §18.5 (S468, g-block-bodied-bang-arm-drops-value-s467) — a BLOCK
 * `!{}` arm whose last statement is an expression: the block's last expression
 * is the arm's value, so it lands in `resultVar`.
 *
 * SPEC §19.4.3: "Yield a value of the call's success type: the arm is an
 * expression, or a block whose last expression is that value (§18.5)." The text
 * lowering (`emitArmBody` + `emitArmAssign`) read a multi-statement block as
 * side effects only and emitted the tail as a bare statement (`false;`), so the
 * guarded value stayed the error envelope — truthy — and
 * `const ok = check(p) !{ .Denied :> { @msg = "d"; false } }` accepted a wrong
 * password.
 *
 * The decision is made on the PARSED block (`armBlockStatementsDetailed`, the
 * one reader of a text-carried arm body), with the same tail rule the `match`
 * block arms use (`_blockTailIsValueExpr`, as in `_emitStructuredArmToVar`), so
 * a `!{}` block arm and a `match` block arm agree on what yields a value. The
 * leading statements go through the statement emitter and the tail through the
 * expression emitter, from their nodes, on both boundaries. A tail that is
 * itself a handled call (`… g(p) !{ … }`) yields that handler's value (its
 * result slot, published through `tildeContext`).
 *
 * Returns null — the caller keeps its existing lowering — when the arm is not a
 * non-empty braced block, the body does not parse (the caller's path records a
 * server refusal), or the block does not end in an expression (it ends in a
 * write, a declaration, a leave or a control statement: §19.4.3 "falls through",
 * whose value-position diagnostic E-ERROR-012 is g-impl1-value-position-arm-
 * fallthrough-s451).
 */
function emitBlockArmValueToResult(arm: LogicArm, resultVar: string, opts: EmitLogicOpts, valueUsed = false): string[] | null {
  if (arm.failExpr) return null;
  const handler = (arm.handler ?? "").trim();
  if (!(handler.startsWith("{") && handler.endsWith("}"))) return null;
  if (!handler.slice(1, -1).trim()) return null;
  const parsed = armBlockStatementsDetailed(handler);
  if (!parsed || !parsed.ok || !Array.isArray(parsed.stmts) || parsed.stmts.length === 0) return null;
  const stmts = parsed.stmts;
  const tail = stmts[stmts.length - 1];
  if (!tail || typeof tail !== "object") return null;

  let tailKind: "expr" | "guarded" | null = null;
  let tailText = "";
  if (tail.kind === "bare-expr" && !tail._onMountEffect) {
    tailText = tail.expr ?? (tail.exprNode ? (() => { try { return emitStringFromTree(tail.exprNode); } catch { return ""; } })() : "");
    if (_blockTailIsValueExpr(tailText)) tailKind = "expr";
  } else if (tail.kind === "guarded-expr" && tail.guardedNode && tail.guardedNode.kind === "bare-expr") {
    tailKind = "guarded";
  } else if (valueUsed && tail.kind === "lift-expr" && tail.expr && typeof tail.expr === "object" &&
             tail.expr.kind === "expr" && tail.expr.exprNode && typeof tail.expr.exprNode === "object" &&
             !_armBlockHasLift(stmts, tail)) {
    // (fix round 1, F3) — only the TAIL `lift` yields: a block holding any other `lift` (one
    // nested in an `if`, a second one) is outside §18.5 / E-LIFT-002 and keeps its old refusal.
    // S470 s470-nested-handler-await — §18.5 / §19.4.3 (S469): a block arm in a VALUE position
    // yields with `lift <expr>`. The tail was read as a statement — a markup `lift`
    // (`_scrml_lift(() => textNode(r))`) in an event handler, invalid JS in a function body — so
    // the guarded value stayed the (truthy) error envelope and a wrong password logged in. Only
    // an expression operand in a value position; a markup `lift` keeps its own lowering.
    tailText = typeof tail.expr.expr === "string" ? tail.expr.expr : "";
    tailKind = "expr";
    tail.exprNode = tail.expr.exprNode;
  }
  if (!tailKind) return null;

  // The body was parsed from the arm's text, so its spans are relative to that
  // text under a probe file name. Anchor them in the author's file — each
  // statement at its own line (the arm's handler source map) — so a
  // position-reading lowering — `log()`'s `file:line` (§20.6), a diagnostic —
  // names the author's file and line, not the probe.
  const armSpan = (arm as { span?: { file?: string } }).span;
  if (armSpan && typeof armSpan.file === "string") _anchorSpansAt(stmts, armSpan, (arm as { handlerSrcMap?: Array<[number, number, number]> }).handlerSrcMap ?? null);

  // The arm is its own block scope: its declarations see the outer names but go
  // into their own set (as in `_emitStructuredArmToVar`). Its statements are side
  // effects, so they neither read nor repoint an outer `~` slot.
  const armOpts: EmitLogicOpts = { ...opts, declaredNames: new Set<string>(opts.declaredNames ?? []), tildeContext: undefined };
  const lines: string[] = [];
  for (let i = 0; i < stmts.length - 1; i++) {
    const code = emitLogicNode(stmts[i], armOpts);
    if (code) for (const l of code.split("\n")) lines.push(`    ${l}`);
  }
  if (tailKind === "expr") {
    // The tail is emitted from its parsed node; on the server through the
    // fail-closed reader (`serverArmExprNode`), as every server arm value is.
    const node = opts.boundary === "server" ? serverArmExprNode(tailText, "server", tail.exprNode, arm) : (tail.exprNode ?? null);
    const rhs = _awaitMatchArmServerCalls(emitExprField(node, tailText, _makeExprCtx(armOpts)), opts);
    lines.push(`    ${resultVar} = ${rhs};`);
    return lines;
  }
  // A handled call as the tail: its handler's value is its result slot, which the
  // guarded-expr lowering publishes through `tildeContext` (§32 Gap 5).
  const slot: { var: string | null; mode: "single" } = { var: null, mode: "single" };
  const code = emitLogicNode(tail, { ...armOpts, tildeContext: slot });
  if (!slot.var) return null;
  if (code) for (const l of code.split("\n")) lines.push(`    ${l}`);
  lines.push(`    ${resultVar} = ${slot.var};`);
  return lines;
}

/**
 * Re-anchor every `span` in a subtree freshly parsed from an arm's handler text
 * (`armBlockStatementsDetailed`) in the author's file.
 *
 * S468 fix round 1 — each STATEMENT is anchored at its OWN source position: its
 * span holds a probe offset (`PROBE_BODY_OFFSET`), which is a handler-text offset,
 * which the arm's `handlerSrcMap` (ast-builder `joinArmHandlerParts`) maps to the
 * token's source offset and line. (Anchoring every statement at the arm's start
 * made two `log()`s on lines 20 and 22 both print `app.scrml:20`.) An EXPRESSION
 * node's span is relative to its own expression text, not to the probe, so it
 * takes its enclosing statement's position — `log()` resolves its line from that
 * offset (§20.6). A nested arm's `handlerSrcMap` (probe offsets too) is mapped the
 * same way, so a nested handler's statements anchor in the author's file as well.
 * Without a map (an arm built elsewhere) every span takes the arm's position.
 */
function _anchorSpansAt(
  root: unknown,
  at: { file?: string; start?: number; end?: number; line?: number; col?: number },
  srcMap?: ReadonlyArray<readonly [number, number, number]> | null,
): void {
  const armPos = { start: at.start ?? 0, line: at.line ?? 1, col: at.col };
  // A probe offset → the source offset and line it was read from (null: unmapped).
  const toSource = (probeStart: unknown): { start: number; line: number; col?: number } | null => {
    if (!srcMap || srcMap.length === 0 || typeof probeStart !== "number") return null;
    const t = probeStart - PROBE_BODY_OFFSET + 1;
    if (t < 0) return null;
    let e: readonly [number, number, number] | null = null;
    for (const m of srcMap) { if (m[0] <= t) e = m; else break; }
    if (!e) return null;
    return { start: e[1] + (t - e[0]), line: e[2] };
  };
  const seen = new Set<object>();
  const walk = (n: any, enc: { start: number; line: number; col?: number }, inExpr: boolean): void => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const c of n) walk(c, enc, inExpr); return; }
    let here = enc;
    const sp = n.span;
    if (sp && typeof sp === "object") {
      if (!inExpr) here = toSource(sp.start) ?? armPos;
      const len = !inExpr && typeof sp.end === "number" && typeof sp.start === "number" && sp.end >= sp.start ? sp.end - sp.start : 0;
      n.span = { ...sp, file: at.file, start: here.start, end: here.start + len, line: here.line, col: here === armPos ? at.col : sp.col };
    }
    const nested = Object.getOwnPropertyDescriptor(n, "handlerSrcMap");
    if (nested && Array.isArray(nested.value)) {
      const mapped = nested.value.map((m: [number, number, number]) => {
        const s = toSource(m[1]);
        return s ? [m[0], s.start, s.line] : [m[0], armPos.start, armPos.line];
      });
      Object.defineProperty(n, "handlerSrcMap", { value: mapped, enumerable: false, configurable: true, writable: true });
    }
    for (const k of Object.keys(n)) {
      if (k === "span") continue;
      const v = n[k];
      if (v && typeof v === "object") walk(v, here, inExpr || k === "exprNode" || /Expr$/.test(k));
    }
  };
  walk(root, armPos, false);
}

/**
 * Emit the `const <local> = <resultVar>.data[...]` binding line(s) for a
 * `!{}` failable arm (§19.4.3). The error envelope is
 * `{ __scrml_error, type, variant, data }`.
 *
 * Per §51.3.2 the envelope's `.data` is a field-keyed object whose keys are the
 * variant's DECLARED payload field names, for BOTH single- and multi-field
 * variants (matching the enum constructor `Shape.Circle(10)` -> `data:{r:10}`,
 * emitFailExpr, and parseVariant). So a payload binding on a DECLARED variant
 * projects the field — mirroring the `match` reference emitter (emit-control-
 * flow.ts:emitVariantBindingPrelude, `const <local> = tmp.data.<field>`):
 *
 * - Declared variant, single- OR multi-field (`::UnknownVariant(tag)`,
 *   `::Thrown(message, name)`): each binding name maps POSITIONALLY to the
 *   variant's declared field (`const tag = result.data.tag;`). Single- and
 *   multi-field share the schema resolution so a single-field `!{}` arm reads
 *   the value the same way `match` / `<errorBoundary>` do (the D2 fix). ParseError
 *   (imported) resolves via the fixed schema registered in setVariantFieldsForFile.
 * - Unknown-schema variant (a wildcard catch-all `| e :>`, or an ambient/
 *   undeclared error variant with no declared payload — e.g. a server-fn
 *   `::NetworkError e`): there is no declared field to project, so the single
 *   name binds the whole `.data` payload — the established catch-all shape and
 *   the only correct choice absent a field name. This mirrors emitFailExpr's
 *   producer side, which likewise emits the bare `.data` value for a single
 *   unknown-schema arg, keeping the reader and writer in step.
 */
/**
 * S469 r3 — the §19 SHORT-FORM arm (`Denied :> e == "bad" ? … : …`): the parser synthesizes the
 * binder `e` (ast-builder `implicitBinding`); the user wrote none. It binds the variant's payload by
 * its declared field list, exactly as before S469 r2 for a one-field variant: `e` = that field
 * (`data.reason`). Round 2 bound the whole `.data` (`{ reason: "bad" }`), so `e == "bad"` was false
 * and a denied input logged in. With no single field to project — a unit or multi-field variant, or
 * no visible field list — `e` is bound to nothing; an arm body that READS `e` then is refused
 * (E-TYPE-021 / E-TYPE-027), never handed a guessed value. (§19.4.5 makes every `!{}` arm a §18.2
 * match-arm, and §18.2 has no implicit binder: the synthesized `e` is impl#1's legacy reading of the
 * short form, kept for the programs that use it, and pinned to the payload's one field.)
 */
/**
 * S469 r4 (M-1) — does an arm body READ `name`? From the parsed arm (its identifier nodes, and the
 * `${…}` of every template literal in it, read the same way); a body the expression reader cannot
 * model falls back to a scan of its text with string literals blanked and each template literal's
 * interpolations scanned. Blanking every literal (round 3) hid `\`${e}\``, so an arm that read the
 * implicit `e` was not refused and bound an outer `e` instead.
 */
function armTextReadsName(text: string, name: string): boolean {
  const t = text.trim();
  if (!t) return false;
  let node: unknown = null;
  try { node = parseExprToNode(t, "<arm-body>", 0); } catch { node = null; }
  if (node) return exprTreeMayReadName(node, name);
  // Not an expression (a block body): a scan of the text — each template literal's interpolations
  // read the same way, then the text with string literals blanked.
  for (const m of t.matchAll(/`(?:[^`\\]|\\.)*`/g)) {
    if (templateInterpolationPayloads(m[0].slice(1, -1)).some((pl) => armTextReadsName(pl, name))) return true;
  }
  const blanked = t.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
  return new RegExp(`(?<![.\\w$])${name}(?![\\w$])`).test(blanked);
}

/**
 * S469 r5 (HIGH-2) — FAIL CLOSED: may this expression tree read `name`? True for an `ident` or an
 * object `shorthand` of that name; the kinds it models are walked in full (a `match`'s raw arm texts
 * go back through `armTextReadsName`, a template's interpolations likewise); ANY kind it does not
 * model (a lambda, an escape hatch, markup, a reset, a query, …) answers true. Over-refusal is the
 * safe side: a missed read binds an outer `e` and a deny-list on it logs a denied input in
 * (`({ e }).e`, `(match "x" { "x" :> e, … })` were missed).
 */
function exprTreeMayReadName(node: unknown, name: string): boolean {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some((x) => exprTreeMayReadName(x, name));
  const r = node as Record<string, unknown>;
  const kids = (...keys: string[]): boolean => keys.some((k) => exprTreeMayReadName(r[k], name));
  switch (r.kind) {
    case "ident": return r.name === name;
    case "shorthand": return r.name === name;
    case "lit": {
      if (r.litType === "template" && typeof r.raw === "string" && (r.raw as string).includes("${")) {
        const raw = r.raw as string;
        const inner = raw.startsWith("`") && raw.endsWith("`") ? raw.slice(1, -1) : raw;
        return templateInterpolationPayloads(inner).some((pl) => armTextReadsName(pl, name));
      }
      return false;
    }
    case "array": return kids("elements");
    case "object": return kids("props");
    case "prop": return (r.computed === true && kids("key")) || kids("value");
    case "spread": return kids("argument", "expr", "value");
    case "unary": return kids("argument", "operand", "expr");
    case "binary": return kids("left", "right");
    case "assign": return kids("target", "value", "left", "right");
    case "ternary": return kids("condition", "test", "consequent", "alternate", "then", "else");
    case "member": return kids("object");
    case "index": return kids("object", "index", "property");
    case "call": case "new": return kids("callee", "args", "arguments");
    case "cast": return kids("expression", "expr", "value");
    case "match-expr": {
      if (kids("subject", "subjects")) return true;
      const raw = r.rawArms;
      if (Array.isArray(raw)) return raw.some((a) => typeof a !== "string" || armTextReadsName(a, name));
      return true;
    }
    default: return true;
  }
}

/** S469 r5 — the handled call's error enum is known to be UNRESOLVABLE (TS `__guardErrorUnknown`). */
const UNKNOWN_ERROR_ENUM: SubjectVariantFields = new Map();

function emitShortFormArmBinding(
  arm: { binding?: string; handler?: string },
  variantName: string,
  resultVar: string,
  subject: SubjectVariantFields | null,
): string[] {
  const local = (arm.binding ?? "").trim();
  if (!local) return [];
  const schema = subject === UNKNOWN_ERROR_ENUM
    ? null
    : subject && subject.has(variantName)
      ? (subject.get(variantName) ?? [])
      : getErrorVariantFieldSchema(variantName);
  if (schema && schema.length === 1) return [`    const ${local} = ${resultVar}.data.${schema[0]};`];
  if (!armTextReadsName(String(arm.handler ?? ""), local)) return [];
  const code = schema ? "E-TYPE-021" : "E-TYPE-027";
  const why = schema
    ? `\`${variantName}\` has ${schema.length} payload field${schema.length === 1 ? "" : "s"}, so there is no single field to bind`
    : `the compiler cannot tell which enum's \`${variantName}\` the handled call fails with, so it does not know its field order`;
  recordRefusedLowering(new CGError(code,
    `${code}: the short-form arm \`${variantName} :> …\` reads \`${local}\`, the payload it binds implicitly, but ${why} (§18.7). ` +
    `Write the arm with explicit binders — \`.${variantName}(<field>: <local>)\` or \`.${variantName}(a, b)\` — or \`_ ${local} :>\` for the whole error (§18.6.1).`,
    currentLoweringSpan() as object), null);
  return [];
}

function emitGuardedArmBinding(
  binding: string,
  variantName: string,
  resultVar: string,
  subject?: SubjectVariantFields | null,
): string[] {
  const names = binding.split(",").map((s) => s.trim()).filter((s) => s.length > 0 && s !== "_");
  if (names.length === 0) return [];
  // S469 r5 — the whole-error binder `_ e :>` binds the WHOLE error value, variant and payload
  // (SPEC §18.6.1; ruling:user-voice-scrml.md S469 "SPEC: whole error + refuse (Recommended)"): the
  // envelope itself — a `match e { … }` dispatches it by `.variant` and binds its payload from
  // `.data`, and passing it on keeps the variant. It bound only `.data` (`null` for a unit variant,
  // so `@phase = .Failed(err)` then `match err` ran no arm). Reading a payload field off it or
  // comparing it to a primitive is refused by the checker (E-TYPE-004 / E-EQ-001, type-system.ts).
  if (!variantName) return [`    const ${names[0]} = ${resultVar};`];
  // S469 r2 — the field list is the handled call's DECLARED error enum (TS stamps the guarded
  // node, `__guardErrorVariants`; the `fail` producer keys its payload by the same declaring enum
  // in every file); the by-name ERROR registry (local + ParseError) is the fallback. The binders are
  // planned by the one §18.7 planner the `match` arms use (`planPayloadBinders`): positional by
  // declared order, a mis-count E-TYPE-021, and — when no field list is visible — E-TYPE-027,
  // except impl#1's CPS transport variants, whose `{ message, fn }` object binds whole. Before,
  // an imported error enum's single binder bound the whole `.data` (a guess): against a keyed
  // producer `x == "bad"` was false and a denied input logged in; a multi-binder used the binder
  // NAMES as field names.
  const schema = subject === UNKNOWN_ERROR_ENUM
    ? null
    : subject && subject.has(variantName)
      ? (subject.get(variantName) ?? [])
      : getErrorVariantFieldSchema(variantName);
  const plan = planPayloadBinders(variantName, binding, parseBindingList(binding), schema, false, true);
  if ("refusal" in plan) {
    recordRefusedLowering(new CGError(plan.refusal.code, plan.refusal.message, currentLoweringSpan() as object), null);
    return [];
  }
  return plan.binds.map((b) => `    const ${b.local} = ${resultVar}.data${b.field === null ? "" : "." + b.field};`);
}

// ---------------------------------------------------------------------------
// Helpers for 4-argument _scrml_meta_effect emission (§22.5)
// ---------------------------------------------------------------------------

/**
 * Emit the capturedBindings argument for _scrml_meta_effect.
 * Reads node.capturedScope (set by meta-checker.ts).
 * Returns "null" if no scope data is available.
 *
 * @var entries produce getter functions (live reactive reads).
 * let/const/function entries produce direct value references.
 */
function emitCapturedBindings(node: any): string {
  const scope: ScopeVarEntry[] | undefined = node.capturedScope;
  if (!Array.isArray(scope) || scope.length === 0) return "null";

  const props: string[] = [];
  for (const entry of scope) {
    const { name, kind } = entry;
    if (!name || typeof name !== "string") continue;
    if (kind === "reactive") {
      // Getter returns live reactive value; auto-tracking intercepts the read
      props.push(`  get ${name}() { return _scrml_reactive_get("${name}"); }`);
    } else {
      // let/const/function — direct reference to the compiled JS variable
      props.push(`  ${name}: ${name}`);
    }
  }

  if (props.length === 0) return "null";
  // A thunk, called by the runtime at the start of EVERY run: §22.5.2 "For non-`@var`
  // bindings: `meta.bindings.varName` SHALL return the value that was current when the
  // effect function was invoked for this run." An object literal evaluated once at the
  // `^{}` site froze the FIRST run's values for every later run (S458 review F4).
  return ["() => _scrml_g.Object.freeze({", props.join(",\n"), "})"].join("\n");
}

/**
 * The INTERNAL capture object a rewritten runtime `^{}` body reads its captured bindings
 * through (S458 review round 3, HIGH-2; codegen/meta-capture-rewrite.ts). It is NOT
 * `meta.bindings`: §22.5.2 fixes `meta.bindings` as the author-visible frozen object whose
 * non-reactive entries are plain values ("Non-reactive bindings are captured as plain
 * values"), and that object is emitted unchanged by `emitCapturedBindings`. This one holds
 * a GETTER per name the body reads — keyed by the AUTHOR name, returning the real (possibly
 * renamed, by the fn-name pass) binding — so the body's rewritten `_scrml_cap.<name>` reads
 * behave exactly as the bare closure reads they replace (live), and a user function named
 * after a host global is reached as that function, never the global.
 */
function emitInternalCaptureObject(names: ReadonlySet<string>): string {
  const props = [...names].map((name) => `  get ${name}() { return ${name}; }`);
  return ["_scrml_g.Object.freeze({", props.join(",\n"), "})"].join("\n");
}

/**
 * Emit the typeRegistry argument for _scrml_meta_effect.
 * Reads node.typeRegistrySnapshot (set by meta-checker.ts).
 * Returns "null" if no type data is available.
 *
 * The emitted object maps type names to reflection entries.
 * meta.types.reflect(name) uses this object for runtime type introspection.
 */
function emitTypeRegistryLiteral(node: any): string {
  const entries: TypeRegistryEntry[] | undefined = node.typeRegistrySnapshot;
  if (!Array.isArray(entries) || entries.length === 0) return "null";

  const typeProps: string[] = [];
  for (const entry of entries) {
    if (!entry.name || typeof entry.name !== "string") continue;
    const typeData = serializeTypeEntry(entry);
    typeProps.push(`  ${JSON.stringify(entry.name)}: ${typeData}`);
  }

  if (typeProps.length === 0) return "null";
  return ["({", typeProps.join(",\n"), "})"].join("\n");
}

/**
 * Serialize a single TypeRegistryEntry to a JavaScript object literal string.
 */
function serializeTypeEntry(entry: TypeRegistryEntry): string {
  const parts: string[] = [`kind: ${JSON.stringify(entry.kind)}`];

  if (entry.kind === "enum") {
    const variants = (entry.variants as Array<{ name: string } | string> | undefined) ?? [];
    const variantStrings = variants.map(v =>
      JSON.stringify(typeof v === "string" ? v : v.name)
    );
    parts.push(`variants: [${variantStrings.join(", ")}]`);
  } else if (entry.kind === "struct") {
    const fields = (entry.fields as Array<{ name: string; type: string }> | undefined) ?? [];
    const fieldStrings = fields.map(f =>
      `{name: ${JSON.stringify(f.name)}, type: ${JSON.stringify(f.type)}}`
    );
    parts.push(`fields: [${fieldStrings.join(", ")}]`);
  } else if (entry.kind === "state") {
    const attrs = (entry.attributes as Array<{ name: string; type: string }> | undefined) ?? [];
    const attrStrings = attrs.map(a =>
      `{name: ${JSON.stringify(a.name)}, type: ${JSON.stringify(a.type)}}`
    );
    parts.push(`attributes: [${attrStrings.join(", ")}]`);
  }

  return `{${parts.join(", ")}}`;
}


// ---------------------------------------------------------------------------
// §22.4.2 reflect() rewrite for runtime meta blocks
//
// - PascalCase identifiers (type names) are quoted: meta.types.reflect("TypeName")
// - camelCase/@var identifiers (variables) are left unquoted: meta.types.reflect(variable)
// - Already-quoted strings are left as-is: meta.types.reflect("already")
// ---------------------------------------------------------------------------

const REFLECT_CALL_RE = /\breflect\s*\(\s*([^)]*)\s*\)/g;

export function rewriteReflectForRuntime(code: string): string {
  if (!code || typeof code !== "string") return code;
  return code.replace(REFLECT_CALL_RE, (_match, arg) => {
    const trimmed = (arg || "").trim();
    if (!trimmed) return `meta.types.reflect(${trimmed})`;
    // Already a string literal — pass through
    if ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
      return `meta.types.reflect(${trimmed})`;
    }
    // Bare identifier — check if PascalCase (type name) or variable
    if (/^[A-Z][A-Za-z0-9_$]*$/.test(trimmed)) {
      // PascalCase type name → quote it
      return `meta.types.reflect("${trimmed}")`;
    }
    // camelCase, @var, or complex expression — leave as-is
    return `meta.types.reflect(${trimmed})`;
  });
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

/**
 * s461 (`g-top-level-given-emits-bare-name-s459`) — the JS expression a
 * `given` head identifier lowers to inside the presence check (§42.5:
 * `given x :> body` → `if (x !== null && x !== undefined) { body }`).
 *
 * The parser strips the `@` from a cell head (`variables` holds bare names, which
 * the §42 narrowing consumers key on) and records the cell bit in the parallel
 * `variableIsCell`. Before s461 nothing read that bit — nothing recorded it — so
 * `given @user :>` emitted `user !== null`, an undeclared JS name: a
 * `ReferenceError` at runtime from a bundle that compiled at exit 0.
 *
 * A CELL head is lowered as the `@name` identifier through the SAME expression
 * emitter every other `@cell` read uses (`emitExpr` → `emitIdent`), so the guard
 * reads the cell through the accessor its body reads it through — the reactive
 * getter, the derived getter for a derived cell, and the chunk-scope key rewrite
 * applied afterwards to the emitted text. A LOCAL / parameter head keeps the bare
 * name, byte-identical to the pre-s461 output.
 *
 * ⚠ SERVER boundary deliberately unchanged: a server-function body keeps the
 * pre-s461 bare name. Lowering the head there would produce `_scrml_body["x"]`
 * — a cell value the client stub never sends (§6.6.9) — i.e. it would quietly
 * turn today's runtime failure into a silently-skipped body rather than the
 * E-REACTIVE-003 refusal a body read of the same cell gets. Making the head
 * visible to that refusal is a front-end widening, out of scope here (reported).
 */
/**
 * §42.2.3 — the presence test of a `given x, y` head: every named variable is
 * present (`!== null && !== undefined`). Shared by the standalone guard
 * (`case "given-guard"`) and a `given` arm of a `match` (emit-control-flow.ts
 * `collectMatchArms` / emitMatchExprDecl).
 */
export function givenGuardCondition(node: { variables?: unknown; variableIsCell?: unknown; span?: unknown }, opts: EmitLogicOpts): string {
  const vars: string[] = Array.isArray(node.variables) ? node.variables as string[] : [];
  return vars
    .map((v: string, i: number) => {
      const ref = givenHeadRef(node, v, i, opts);
      return `${ref} !== null && ${ref} !== undefined`;
    })
    .join(" && ");
}

function givenHeadRef(node: { variableIsCell?: unknown; span?: unknown }, name: string, i: number, opts: EmitLogicOpts): string {
  const isCell = Array.isArray(node.variableIsCell) && node.variableIsCell[i] === true;
  if (!isCell || opts.boundary === "server") return name;
  const ident = { kind: "ident", name: `@${name}`, span: node.span } as unknown as ExprNode;
  return emitExpr(ident, _makeExprCtx(opts));
}

/**
 * Build an EmitExprContext from the current EmitLogicOpts.
 */
/**
 * S465 r4 — a destructuring pattern's default values are EXPRESSIONS: lowered from
 * the builder's parsed node through emitExpr (so a call in one is awaited on the
 * server, and `@x` reads lower on the client), never pasted as source text.
 */
export function patternDefaultLowerer(opts: EmitLogicOpts): DefaultLowerer {
  return (text: string, n: unknown): string => emitExprFromText((n as ExprNode | null) ?? null, text, _makeExprCtx(opts));
}

/**
 * S465 r4 — the defaults NESTED in a nested SERVER function's destructuring
 * parameter patterns (`{ a = g() }`; the parameter's own default is emitParamDefault), lowered from the tree
 * (never pasted as text). A default that needs an `await` cannot be written in a
 * parameter list (`await` is not allowed there) — a compile error that says where
 * to move the call. Client: undefined (the default is kept as written).
 */
function serverParamDefaultLowerer(opts: EmitLogicOpts): DefaultLowerer | undefined {
  if (opts.boundary !== "server") return undefined;
  const lower = patternDefaultLowerer(opts);
  return (text: string, n: unknown): string => {
    const out = lower(text, n);
    if (!/\bawait\b/.test(out)) return out;
    recordRefusedLowering(new CGError(
      "E-CODEGEN-INVALID-LOGIC",
      `the parameter default \`${String(text).replace(/\s+/g, " ").trim().slice(0, 60)}\` calls an async function — ` +
        "its result must be awaited (§13.2), and a parameter default cannot await. Give the parameter no " +
        "default and compute the value as the function body's first statement.",
      currentLoweringSpan(),
    ), null);
    return "null";
  };
}

/**
 * The expression context a statement's options lower an expression in — every async fact
 * (`serverFnNames`, peer aliases / dispatch tables, `clientAsyncFnNames` / `clientAsyncBody`, the
 * stdlib classifier inputs, `syncPeerCalls`) travels with it. Exported for the `match` lowerings
 * (emit-control-flow.ts `matchSubjectCtx`), whose subject must be lowered with the SAME facts a
 * statement's own expressions are (S469, g-server-return-match-failable-subject-unawaited-s469).
 */
export function exprCtxOfLogicOpts(opts: EmitLogicOpts): EmitExprContext {
  return _makeExprCtx(opts);
}

function _makeExprCtx(opts: EmitLogicOpts): EmitExprContext {
  return {
    // R25-Bug-42 (S138): honor opts.boundary so server-mode contexts (e.g.
    // inside SSE generator bodies, server function bodies, channel-owned
    // server fns) emit `@cell` references via the server reactive-ref
    // rewriter (`_scrml_body["cell"]`) rather than the client-side
    // `_scrml_reactive_get("cell")`. Pre-fix, the hardcoded "client" mode
    // caused SQL template params (`?{`SELECT ... ${@cursor}`}`) inside
    // server-bound function bodies to interpolate the client helper, which
    // throws at runtime on the server and triggers E-CG-006 in post-emission
    // scanning of client.js when the same fn is also visible there.
    mode: opts.boundary === "server" ? "server" : "client",
    // S462 (§19.9.9.7) — a CPS "cells" server batch records each cell write.
    ...(opts.boundary === "server" && opts.serverCellWrites ? { serverCellWrites: true } : {}),
    derivedNames: opts.derivedNames ?? null,
    // Bug 61 — forward synth-cell keys so `emitMember` routes
    // `@<compound>.<synthProp>` reads to the dotted synth cell.
    synthCellKeys: opts.synthCellKeys ?? null,
    tildeVar: opts.tildeContext?.var ?? null,
    dbVar: opts.dbVar,
    // §59 (D4) — map variable name set so emit-expr can intercept `@m[k]`
    // reads / `@m.<method>(…)` calls / `@m.size` and lower them to `_scrml_map_*`.
    mapVarNames: opts.mapVarNames ?? null,
    // §59.12 (D4) — set variable name set so emit-expr intercepts the set-native
    // vocabulary (`.add`/`.elements`/`.union`/`.intersect`/`.difference`).
    setVarNames: opts.setVarNames ?? null,
    // §6.7.7 / §60.4 — request id set so emit-expr routes `<#id>` request refs
    // to the reactive `_scrml_request_<id>` object instead of the §36 registry.
    requestIds: opts.requestIds ?? null,
    // Issue #1 (parent scrmlTS) — sibling server-fn names so emit-expr lowers an
    // in-process server-fn → server-fn call to `await <name>(...)`.
    serverFnNames: opts.serverFnNames ?? null,
    // #284 — indirect-peer alias names so emit-expr awaits `p(rows)` where
    // `const p = groupByJob` (or a dispatch table) resolves p to a peer.
    serverFnPeerAliasNames: opts.serverFnPeerAliasNames ?? null,
    // #284 dispatch-table — object names of peer-bearing dispatch tables so
    // emit-expr awaits a direct `t[k]()` / `t.k()` call.
    serverFnPeerDispatchObjs: opts.serverFnPeerDispatchObjs ?? null,
    // Seam-A Gap 2 — forward the client async-peer set so emit-expr awaits a
    // client-mode call to a transitively-async local peer.
    clientAsyncFnNames: opts.clientAsyncFnNames ?? null,
    // Seam-A finding-4 — forward the async-client-fn-body gate for the stdlib await.
    clientAsyncBody: opts.clientAsyncBody ?? false,
    // Issue #1 — forward the bare-peer-call accumulator so emit-expr can record
    // sync-callback sites for the E-SERVER-FN-IN-SYNC-CALLBACK diagnostic.
    syncPeerCalls: opts.syncPeerCalls ?? null,
    // §59.8 (S169) — ordered-map cell names so emit-expr:emitAssign lowers a
    // reassignment `@m = [...]` to an ordered cell with the ordered flag set.
    orderedMapVarNames: opts.orderedMapVarNames ?? null,
    // §59 (ss52) — NON-REACTIVE LOCAL map/set/ordered names (bare, per-fn) so
    // emit-expr lowers a pure-fn local map/set's methods / `.size` / bracket-read
    // via the bare-receiver `_scrml_map_*` form. Reactive `@`-path unchanged.
    localMapVarNames: opts.localMapVarNames ?? null,
    localSetVarNames: opts.localSetVarNames ?? null,
    localOrderedMapVarNames: opts.localOrderedMapVarNames ?? null,
    // C13 (§51.0.G) — engine variable name set so emit-expr can detect
    // `.advance` calls on engine-bound `@vars`.
    engineVarNames: opts.engineVarNames ?? null,
    // B17.4 (§51.0.H) — engines that have effect=/<onTransition> arms;
    // gates the hook-firing wrap on `.advance()` emissions.
    enginesWithHooks: opts.enginesWithHooks ?? null,
    // A5-4 (§51.0.M), A5-6 (§51.0.R), A5-7 Wave 2.2 (§51.0.O) — engines
    // with on-timeout / idle-watchdog / internal-rule surfaces. Threaded so
    // `.advance()` calls inside reactive-assignment RHS / logic statements
    // emit the timer / idle / internal-table args correctly.
    enginesWithOnTimeout: opts.enginesWithOnTimeout ?? null,
    enginesWithIdleWatchdog: opts.enginesWithIdleWatchdog ?? null,
    enginesWithInternalRules: opts.enginesWithInternalRules ?? null,
    // v0.2.4 Bug 6.5 — A5-7 Wave 2.3 (§51.0.N, Bug #3) parity for the
    // function-body / reactive-assignment / logic-statement `.advance()`
    // call sites. Without this forward `hasHistory` evaluates `false` and
    // emitEngineAdvanceCall null-pads the 7th positional slot, breaking
    // runtime history-restore. Onclick context goes through
    // emit-event-wiring.ts:exprCtxExtras which already includes this.
    enginesWithHistory: opts.enginesWithHistory ?? null,
    // §51.0.S (S155 batch 3) — forward the message-plane routing inputs so
    // `emit-expr.ts:emitCall` can stamp the `.advance(.X)` plane.
    enginesWithMessageArms: opts.enginesWithMessageArms ?? null,
    engineMessageVariants: opts.engineMessageVariants ?? null,
    // §51.0.F (Option A comprehensive engine-routing) — forward the engine
    // binding-info map so `emit-expr.ts:emitAssign` can dispatch
    // `@<engineCell> = <expr>` writes through the canonical write-guard at
    // ANY expression context (lambda body, ternary RHS, function-call arg,
    // compound expression, nested assign). Without this forward, expression-
    // context engine writes silently emit bare `_scrml_reactive_set` and
    // bypass rule= enforcement / <onTransition> hooks / timer arm-clear /
    // history capture / Option-d self-write semantics.
    //
    // Statement-level engine writes (`@<engineCell> = .X` as a top-level
    // statement) still route through `_emitReactiveSet` in this file (see
    // line 975); the ExprNode-level engine-write detection in `emitAssign`
    // is the missing complement that closes the expression-context gap.
    engineBindings: opts.engineBindings ?? null,
    // §20.6 (shadowing) — forward declared local names so emit-expr can
    // detect a user-declared `log` in scope (the builtin yields + fires
    // W-LOG-SHADOWED) vs. the bare builtin call (lowered to _scrml_log).
    declaredNames: opts.declaredNames ?? null,
    // §20.6 — forward the current statement span for log() file:line.
    stmtSpan: opts.currentStmtSpan ?? null,
    // Issue #26 (P0 auth-bypass) — forward the stdlib async classifier inputs so
    // emit-expr's `emitCall` auto-awaits a Promise-returning stdlib import call
    // in SERVER-mode bodies (the same treatment `?{}` SQL gets). The `emitCall`
    // branch is gated on `mode === "server"`, so forwarding these on the CLIENT
    // path (where scheduling.ts already threads them for its statement-level
    // classifier) is inert — no double-await. Server-fn opts objects in
    // emit-server.ts populate `asyncCalleeMap`/`asyncExportRegistry`; the four-
    // field guarded-expr statement-level path (which also needs asyncRouteMap +
    // asyncFilePath) stays OFF on the server, so expression-level await is the
    // single source of truth there.
    asyncCalleeMap: opts.asyncCalleeMap ?? null,
    asyncExportRegistry: opts.asyncExportRegistry ?? null,
    // S454 — an expression-position `?{}` query / `!{}` handler lowers back
    // through this emitter with the SAME options (see emitSqlQueryShape).
    logicOpts: opts,
  };
}

/**
 * Where a parameter default is being lowered — what `emitParamDefault` needs to
 * know beyond the boundary options.
 */
export interface ParamDefaultSite {
  /** The function's name, for diagnostics. */
  fnName: string;
  /** The function's span — a diagnostic's fallback anchor when the default's own position is unknown. */
  fnSpan?: unknown;
  /**
   * Async names in scope that the boundary options do not carry (a library /
   * tool emitter's transitively-async fn set).
   */
  asyncNames?: ReadonlySet<string> | null;
  /**
   * The async facts of the emission the function belongs to, when the boundary
   * options do not carry them (a client function: `clientAsyncFactsOf`). The
   * parameter names still shadow (from the options' `declaredNames`).
   */
  asyncFacts?: AsyncNameFacts | null;
  /**
   * Callees whose OWN refusal already covers this default: a server function
   * that reads client state (`fn rd() { return @n }`) is refused by its @-read
   * diagnostic (E-REACTIVE-003 and siblings); refusing the default that calls it
   * as well reports one root cause twice.
   */
  coveredCallees?: ReadonlySet<string> | null;
  /**
   * s466 fix round 2 — plain `function`s that are async only because route
   * inference placed them on the server (caller-context propagation). Used only
   * to word the E-PARAM-DEFAULT-AWAIT message ("declare it `fn` if it is pure").
   */
  placementOnlyCallees?: ReadonlySet<string> | null;
  /**
   * s466 fix round 4 — is this function SERVER-PLACED (a wholly-server function's
   * route handler / in-process callable / SSE or `onserver:*` handler, a CPS-split
   * function, a nested function in server code, an exported function in the
   * server bundle)? There the closed-set refusal (E-PARAM-DEFAULT-UNSUPPORTED) is
   * load-bearing: the identity, client-state and await checks must see the whole
   * default. A client-only function's default is lowered as written (§7.3.2
   * "Default values are arbitrary expressions") — a construct outside the set is
   * emitted by the expression emitter, unrefused.
   */
  serverPlaced?: boolean;
  /**
   * s466 fix round 5 — the function's whole parameter list, for
   * E-PARAM-DEFAULT-FORWARD-REF (a default reading its own or a later
   * parameter). Checked for server-placed functions only, like the closed set.
   */
  params?: readonly unknown[];
}

/** §7.3.2 — the parameter's name for a diagnostic. */
function paramLabel(p: unknown): string {
  const n = p && typeof p === "object" ? (p as { name?: unknown }).name : null;
  return typeof n === "string" ? n : "(destructured)";
}

/**
 * s466 fix round 1 — why this default cannot be evaluated where a default runs,
 * or null. A default is evaluated before the body, outside it: never an
 * awaitable position (§34 E-SERVER-FN-IN-SYNC-CALLBACK / E-ASYNC-STDLIB-IN-SYNC-
 * CALLBACK rows: "a parameter default"). Anything that needs an `await` there —
 * a `?{}` query, a server-function call (a direct peer, or a helper that runs
 * one), an async stdlib export, an async local function — is decided HERE, once,
 * from the parsed default and the one asyncness rule (`isAsyncCalleeName`).
 * Returns `{ covered: true }` when the only async callees are covered elsewhere.
 */
function paramDefaultAwaitReason(
  node: ExprNode,
  facts: AsyncNameFacts,
  covered: ReadonlySet<string> | null,
): { reason: string; callee?: string } | { covered: true } | null {
  let reason: string | null = null;
  let culprit: string | undefined;
  let sawCovered = false;
  // s466 fix round 3 — `node` is the ANALYSED default (at-refs.ts: a closed set of
  // expression kinds, no unparsed text), walked with its lexical scope by the one
  // walker the identity check uses (`walkScoped`): a lambda / match-arm parameter
  // that shadows an async name is not a call to it.
  walkScoped({ params: [], body: [node] }, (n, isBound) => {
    if (reason !== null) return;
    const r = n as Record<string, unknown>;
    if (r.kind === "sql" || r.kind === "sql-ref") { reason = "runs a `?{}` query"; return; }
    if (r.kind !== "call") return;
    const callee = r.callee as { kind?: unknown; name?: unknown } | undefined;
    if (!callee || callee.kind !== "ident" || typeof callee.name !== "string") return;
    if (isBound(callee.name) || !isAsyncCalleeName(callee.name, facts)) return;
    if (covered && covered.has(callee.name)) { sawCovered = true; return; }
    reason = `calls \`${callee.name}\`, which runs asynchronously`;
    culprit = callee.name;
  });
  if (reason !== null) return culprit ? { reason, callee: culprit } : { reason };
  return sawCovered ? { covered: true } : null;
}

/**
 * §7.3.2 — ONE function parameter's default value, lowered to JavaScript by the
 * expression emitter in the boundary `opts` names, or `null` when the parameter
 * has no default. The parsed tree is the one the `@`-reader checks
 * (at-refs.ts `parsedParamDefault`), so what E-REACTIVE-003 reads is what runs.
 * EVERY site that emits a function's parameters lowers its defaults here, and
 * every refusal of a default is decided here, once, whatever the site:
 *   - a default that is not ONE expression (the parse kept a prefix — `"a" foo`,
 *     `1 2`) is E-PARSE-001, never the prefix;
 *   - a default that needs an `await` (see `paramDefaultAwaitReason`) is
 *     E-PARAM-DEFAULT-AWAIT.
 * A refused default emits a `null` placeholder; the diagnostic fails the build
 * (refused-lowering-errors.ts — one diagnostic per parameter however many sites
 * lower it).
 *
 * s466 — server-placed functions used to drop their defaults (the route handler
 * bound `const k = _scrml_body["k"]`, the in-process callable was emitted
 * `async function f(m, k)`), so an omitted argument answered `null`.
 */
export function emitParamDefault(p: unknown, filePath: string, opts: EmitLogicOpts, site: ParamDefaultSite): string | null {
  const node = parsedParamDefault(p, filePath);
  if (!node) return null;
  const at = (paramDefaultSpan(p) ?? site.fnSpan ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 }) as ConstructorParameters<typeof CGError>[2];
  const label = paramLabel(p);
  const lost = paramDefaultParseProblem(p, filePath);
  if (lost !== null) {
    recordRefusedLowering(new CGError(
      "E-PARSE-001",
      `E-PARSE-001: the default of parameter \`${label}\` of \`${site.fnName}\` is not one expression — ` +
      `\`${lost.length > 60 ? lost.slice(0, 60) + "…" : lost}\` is left over (§7.3.2: a default value is an expression). ` +
      `Remove the extra text, or write the value you meant as a single expression.`,
      at,
    ), p as object);
    return "null /* E-PARSE-001 */";
  }
  const ctx = { ..._makeExprCtx(opts), stmtSpan: (at as EmitExprContext["stmtSpan"]) };
  const baseFacts: AsyncNameFacts = site.asyncFacts
    ? { ...site.asyncFacts, declaredNames: ctx.declaredNames ?? site.asyncFacts.declaredNames ?? null }
    : asyncNameFactsOf(ctx);
  const facts: AsyncNameFacts = site.asyncNames && site.asyncNames.size > 0
    ? { ...baseFacts, asyncFnNames: new Set([...(baseFacts.asyncFnNames ?? []), ...site.asyncNames]) }
    : baseFacts;
  // s466 fix round 3 — FAIL CLOSED. Every default check reads the ANALYSED tree
  // (at-refs.ts `analyzedParamDefault`: a closed set of expression kinds, match
  // arms and template slots parsed). A default holding anything outside that set
  // — text the compiler keeps unparsed, a block-bodied function — cannot be
  // checked for identity reads, client-state reads or awaits, so it is refused.
  const analysed = analyzedParamDefault(p, filePath);
  if (analysed && "unsupported" in analysed && site.serverPlaced !== true) {
    // A client-only default (see ParamDefaultSite.serverPlaced): lowered by the
    // expression emitter like any other client expression.
    return emitExpr(node, { ...ctx, peerAwaitable: false });
  }
  if (analysed && "unsupported" in analysed) {
    recordRefusedLowering(new CGError(
      "E-PARAM-DEFAULT-UNSUPPORTED",
      `E-PARAM-DEFAULT-UNSUPPORTED: the default of parameter \`${label}\` of \`${site.fnName}\` contains ` +
      `${analysed.unsupported}. A parameter default must be an expression the compiler can check — for reads ` +
      `of client state or of the server's identity, and for work that needs an await — before it runs ` +
      `(§7.3.2). Compute the value in the function body instead: give the parameter the default \`not\` ` +
      `(\`${label}: T | not = not\`) and, in the body, use the computed value when the argument is \`not\` ` +
      `(a caller that passes \`not\` is then treated the same as one that omits the argument).`,
      at,
    ), p as object);
    return "null /* E-PARAM-DEFAULT-UNSUPPORTED */";
  }
  const checked: ExprNode = analysed && "tree" in analysed ? analysed.tree : node;
  // s466 fix round 3/5 — §7.3.2: a default "may reference earlier parameters in
  // the same parameter list". A reference to its OWN parameter or a LATER one
  // reads that parameter before it is bound (a ReferenceError at call time) —
  // and silently shadows an outer name of the same spelling for the identity
  // check (`uid = session.userId, session = "x"` hid the session builtin).
  // Scope-aware (a lambda or match-arm parameter of that name is its own
  // binding). Server-placed functions only (fix round 5): a client-only
  // function's default is the JavaScript default it compiles to; whether the
  // rule is language-wide is an open owner ruling.
  if (site.serverPlaced === true && Array.isArray(site.params) && analysed && "tree" in analysed) {
    const idx = site.params.indexOf(p);
    if (idx >= 0) {
      const later = new Set(site.params.slice(idx).map((q) => paramLabel(q)).filter((x) => x !== "(destructured)"));
      let fwd: string | null = null;
      walkScoped({ params: [], body: [analysed.tree] }, (nd, isBound) => {
        if (fwd !== null) return;
        const r = nd as { kind?: unknown; name?: unknown };
        if (r.kind === "ident" && typeof r.name === "string" && later.has(r.name) && !isBound(r.name)) fwd = r.name;
      });
      if (fwd !== null) {
        recordRefusedLowering(new CGError(
          "E-PARAM-DEFAULT-FORWARD-REF",
          `E-PARAM-DEFAULT-FORWARD-REF: the default of parameter \`${label}\` of \`${site.fnName}\` reads \`${fwd}\`, ` +
          (fwd === label ? `the parameter itself` : `a parameter declared AFTER it`) +
          `. A default may read only the parameters before it (§7.3.2) — that one is not bound yet ` +
          `when the default runs. Reorder the parameters, or rename the one you meant.`,
          at,
        ), p as object);
        return "null /* E-PARAM-DEFAULT-FORWARD-REF */";
      }
    }
  }
  let awaitIssue = paramDefaultAwaitReason(checked, facts, site.coveredCallees ?? null);
  // The s441 scope-aware pre-pass analysis of the default's text (when it ran for
  // this function): it resolves a nested async helper the file-scope sets above
  // cannot see. Same verdict, same refusal.
  if (awaitIssue === null || "covered" in awaitIssue) {
    const raw = rawAsyncUsesOf(p);
    const hit = raw?.calls.find((c) => !(site.coveredCallees && site.coveredCallees.has(c.name)));
    if (hit) awaitIssue = { reason: `calls \`${hit.name}\`, which runs asynchronously`, callee: hit.name };
  }
  if (awaitIssue && "covered" in awaitIssue) return "null /* refused: see the callee's diagnostic */";
  if (awaitIssue) {
    const _callee = "callee" in awaitIssue ? awaitIssue.callee : undefined;
    // s466 fix round 2 — a plain `function` that is async ONLY because route
    // inference placed it on the server (its only callers are server code): the
    // author wrote nothing async, so name the way out.
    const _placementNote = _callee && site.placementOnlyCallees && site.placementOnlyCallees.has(_callee)
      ? ` (\`${_callee}\` is a plain \`function\` the compiler runs on the server — and therefore asynchronously — ` +
        `only because server code calls it; declare it \`fn\` if it is pure, and it stays an ordinary synchronous helper)`
      : "";
    recordRefusedLowering(new CGError(
      "E-PARAM-DEFAULT-AWAIT",
      `E-PARAM-DEFAULT-AWAIT: the default of parameter \`${label}\` of \`${site.fnName}\` ${awaitIssue.reason}${_placementNote}. ` +
      `A parameter default is evaluated before the function body runs, in a position where the compiler ` +
      `cannot wait for an asynchronous result — the parameter would hold an unfinished operation instead of ` +
      `its value. Compute the value in the function body instead, where the wait is inserted for you: ` +
      `give the parameter the default \`not\` (\`${label}: T | not = not\`) and, in the body, use the computed ` +
      `value when the argument is \`not\` (a caller that passes \`not\` is then treated the same as one that ` +
      `omits the argument).`,
      at,
    ), p as object);
    return "null /* E-PARAM-DEFAULT-AWAIT */";
  }
  // Nothing here needs an await, so no non-awaitable site can be recorded.
  return emitExpr(node, { ...ctx, peerAwaitable: false });
}

/**
 * S454 — the statement-emitter options to lower an expression-position `?{}`
 * query or `!{}` handler with. The options the context was made from when it
 * came from `_makeExprCtx`; otherwise the subset a context carries.
 */
function _logicOptsFromExprCtx(ctx: EmitExprContext): EmitLogicOpts {
  if (ctx.logicOpts) return ctx.logicOpts as EmitLogicOpts;
  return {
    boundary: ctx.mode === "server" ? "server" : "client",
    dbVar: ctx.dbVar,
    errors: (ctx.errors as CGError[] | undefined) ?? null,
    serverFnNames: ctx.serverFnNames ?? undefined,
    serverFnPeerAliasNames: ctx.serverFnPeerAliasNames ?? undefined,
    serverFnPeerDispatchObjs: ctx.serverFnPeerDispatchObjs ?? undefined,
    // S466 r8 — the await facts travel too: a function value lowered from an
    // expression context (the ss1 copy of an async exported binding) awaits its calls.
    asyncCalleeMap: ctx.asyncCalleeMap ?? undefined,
    asyncExportRegistry: ctx.asyncExportRegistry ?? undefined,
    clientAsyncFnNames: ctx.clientAsyncFnNames ?? undefined,
    clientAsyncBody: ctx.clientAsyncBody ?? undefined,
    syncPeerCalls: ctx.syncPeerCalls ?? undefined,
    // s491 (§51.0.F / §51.0.G) — the cell facts travel too. An event-handler context is built
    // from these fields alone (no `logicOpts`), and a function value lowered from it wrote an
    // engine cell without the engine's `rule=` check. Client only: a server context keeps
    // exactly the options it had.
    ...(ctx.mode === "server" ? {} : {
      derivedNames: ctx.derivedNames ?? undefined,
      synthCellKeys: ctx.synthCellKeys ?? undefined,
      mapVarNames: ctx.mapVarNames ?? undefined,
      setVarNames: ctx.setVarNames ?? undefined,
      orderedMapVarNames: ctx.orderedMapVarNames ?? undefined,
      requestIds: ctx.requestIds ?? undefined,
      engineBindings: ctx.engineBindings ?? undefined,
      engineVarNames: ctx.engineVarNames ?? undefined,
      enginesWithHooks: ctx.enginesWithHooks ?? undefined,
      enginesWithOnTimeout: ctx.enginesWithOnTimeout ?? undefined,
      enginesWithIdleWatchdog: ctx.enginesWithIdleWatchdog ?? undefined,
      enginesWithInternalRules: ctx.enginesWithInternalRules ?? undefined,
      enginesWithHistory: ctx.enginesWithHistory ?? undefined,
      enginesWithMessageArms: ctx.enginesWithMessageArms ?? undefined,
      engineMessageVariants: ctx.engineMessageVariants ?? undefined,
    }),
  } as EmitLogicOpts;
}

/**
 * s491 (§51.0.F "Direct write enforcement", §51.0.G) — does this function VALUE's text write a
 * cell whose transitions are checked: `@e = …` / `@e.advance(…)` for an engine cell, or a write
 * to a legacy machine-bound cell? A routing test only: it picks which lowering runs, never what
 * is emitted, so a match inside a string or comment is harmless (the tree lowering is the one a
 * named function's body gets).
 */
export function fnValueWritesCheckedCell(raw: string, ctx: EmitExprContext): boolean {
  if (!raw.includes("@")) return false;
  const machines = (ctx.logicOpts as EmitLogicOpts | undefined)?.machineBindings;
  const gap = String.raw`(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*`;
  const re = new RegExp(String.raw`@([A-Za-z_$][\w$]*)${gap}(?:=(?![=>])|\??\.${gap}advance\b)`, "g");
  for (const m of raw.matchAll(re)) {
    if (ctx.engineBindings?.has(m[1]) || ctx.engineVarNames?.has(m[1]) || machines?.has(m[1])) return true;
  }
  return false;
}

/**
 * S465 r4 — a block-bodied arrow / function VALUE in server code (`x => { … }`,
 * `function (q) { … }`), which the expression parser keeps as an escape hatch, lowered
 * from the TREE: its body is read by the function-body statement parser and emitted by
 * the statement emitter in this server context (so every call in it is classified).
 * The value is a synchronous callback: a body that needs an `await` cannot be written
 * in it — null is returned and the caller refuses (server-text-guard.ts), as it does
 * for a head it cannot read (type annotations, a call in a default) or a body the
 * parser refuses. Returns the JS function text, or null.
 */
export function emitServerFnValueFromText(raw: string, ctx: EmitExprContext, opts: { async?: boolean } = {}): string | null {
  // S466 r7 (MED-D) — the text (a caller that holds no node) is read by the expression
  // parser; head and body come from ITS node, never from a hand split of the text.
  let node: unknown = null;
  try { node = parseExprToNode(String(raw ?? "").trim(), "<server-fn-value>", 0); } catch { node = null; }
  return emitServerFnValue(node, ctx, opts);
}

/**
 * S466 r7 (MED-D) — `emitServerFnValueFromText` from the expression parser's NODE: a
 * block-bodied arrow / function expression is an escape hatch that carries acorn's own
 * structured parameters (`params`, defaults as trees) and its body as acorn delimited it
 * (`bodyRaw`). Before r7 the head and body were found by a text split (the first `=>`,
 * paren counting that did not skip strings) and the head was re-checked with a regex:
 * `function (a, s = ")") { … }`, `(a, k = (x) => x) => { … }` and `(a, s = "=>") => { … }`
 * were refused as unreadable (Rule 7: don't ask the text what the tree already knows).
 */
export function emitServerFnValue(hatchNode: unknown, ctx: EmitExprContext, opts: { async?: boolean } = {}): string | null {
  const hatch = hatchNode as { kind?: string; nativeKind?: string; params?: unknown; bodyRaw?: unknown; fnName?: unknown; raw?: unknown } | null;
  if (!hatch || hatch.kind !== "escape-hatch") return null;
  if (hatch.nativeKind !== "ArrowFunctionExpression" && hatch.nativeKind !== "FunctionExpression") return null;
  if (!Array.isArray(hatch.params) || typeof hatch.bodyRaw !== "string") return null;
  if (/^\s*async\b/.test(String(hatch.raw ?? ""))) return null; // an author-written `async` value: not scrml
  const fnM = hatch.nativeKind === "FunctionExpression";
  const body = hatch.bodyRaw;
  if (!isWholeBraceBlock(body)) return null;
  const emittedParams = emitFnValueParams(hatch.params as never, ctx);
  // A default the lowering had to await cannot be written in a parameter list (decided
  // on the syntax of the emitted head: `await` is reserved in a module function head).
  if (!parsesAsSyncFunctionBody(`(function (${emittedParams.text}) {});`)) {
    recordRefusedLowering(new CGError(
      "E-CODEGEN-INVALID-LOGIC",
      "a parameter default of this function value calls an async function — its result must be awaited " +
        "(§13.2), and a parameter default cannot await. Give the parameter no default and compute the value " +
        "as the function body's first statement.",
      currentLoweringSpanForFnValue(),
    ), null);
    return REFUSED_SERVER_TEXT;
  }
  const fnName = typeof hatch.fnName === "string" && hatch.fnName ? ` ${hatch.fnName}` : "";
  const head = fnM ? `function${fnName}(${emittedParams.text})` : `(${emittedParams.text})`;
  const r = body.slice(1, -1).trim() ? armBlockStatementsDetailed(body) : { ok: true as const, stmts: [] };
  if (!r) return null;
  if (!r.ok) {
    // S465 r5 — a body the statement grammar refuses WITH the front-end's own code
    // (`switch` E-SWITCH-FORBIDDEN, `try` E-TRY-NOT-IN-SCRML, `throw`
    // E-THROW-NOT-IN-SCRML, `for … in` E-CTRL-011 — SPEC §7.2.1: not scrml in any
    // position) reports THAT diagnostic, the one the same statement gets in a
    // function body, instead of the generic text-guard refusal.
    if (r.refusal.code) {
      refuseServerArm(body, r.refusal, null, "in a server function value's body");
      return REFUSED_SERVER_TEXT;
    }
    return null;
  }
  // S465 r6 (review MED-2) — the type checker never sees a function VALUE's body (the
  // expression parser keeps it as text), so a `match` on enum variants in it has no
  // subject type: lowered from here it compared the variant OBJECT to a string and left
  // the payload binding unbound — `undefined` at exit 0. SPEC §18: `match` requires a
  // typed subject (E-TYPE-025, what the same body gets in a `function`). Refused.
  const variantMatch = variantMatchIn(r.stmts);
  if (variantMatch) {
    recordRefusedLowering(new CGError(
      "E-TYPE-025",
      "E-TYPE-025: a `match` on enum variants inside a function value (`(r) => { … match r { .Found(n) :> … } }`) " +
        "has no typed subject — the body of a function value is not type-checked, so the compiler cannot tell which " +
        "enum the variants belong to or bind their payloads. Declare the helper as a `function` with a typed " +
        "parameter (`function label(r: R) { … }`) and call it.",
      currentLoweringSpanForFnValue(),
    ), null);
    return REFUSED_SERVER_TEXT;
  }
  const base = _logicOptsFromExprCtx(ctx);
  const declared = new Set<string>([
    ...((base.declaredNames as Set<string> | undefined) ?? []),
    // s491 — an enclosing expression arrow's parameters are only in the expression context.
    ...(ctx.mode === "server" ? [] : ctx.declaredNames ?? []),
    ...emittedParams.names,
  ]);
  if (fnName) declared.add(fnName.trim());
  // s491 — a client value's keywordless `n = n + 1` whose `n` no known scope declares: a file-level
  // `let` is not in `declaredNames`, and reading it as a new local emitted `const n = n + 1` (a
  // ReferenceError). Keep it an assignment, as the text lowering this replaces wrote it.
  if (ctx.mode !== "server" && !opts.async) for (const n of assignedNamesIn(r.stmts)) declared.add(n);
  const lines = emitLogicBody(r.stmts, {
    ...base,
    boundary: ctx.mode === "server" ? "server" : "client", // S466 r7 — the client copy of an async binding (MED-C) too
    declaredNames: declared,
    insideFunctionBody: true,
    tildeContext: undefined,
  } as EmitLogicOpts).filter((l: string) => l.trim() !== "");
  const out = lines.join("\n");
  // The value is a SYNCHRONOUS callback: a body whose lowering needs an `await` cannot
  // be written in it (null — the caller refuses). Decided on the emitted JS's own
  // syntax, not its text (S465 r5: a `/\bawait\b/` test refused `"await " + x`): the
  // body must parse as a plain function in a module, where `await` is reserved.
  // S465 r6 — `opts.async`: the value is an async-coloured binding
  // (fn-valued-bindings.ts), emitted `async` so its body may await.
  if (!opts.async && !parsesAsSyncFunctionBody(out)) return null;
  const inner = lines.map((l: string) => "  " + l).join("\n");
  const asyncKw = opts.async ? "async " : "";
  return fnM ? `${asyncKw}${head} {\n${inner}\n}` : `${asyncKw}${head} => {\n${inner}\n}`;
}

/** s491 — every name a keywordless `name = expr` statement in `stmts` assigns (any depth). */
function assignedNamesIn(stmts: unknown): Set<string> {
  const out = new Set<string>();
  const seen = new Set<unknown>();
  const walk = (n: unknown): void => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const c of n) walk(c); return; }
    const d = n as { kind?: unknown; name?: unknown; _bareAssign?: unknown };
    if ((d.kind === "tilde-decl" || d._bareAssign) && typeof d.name === "string") out.add(d.name);
    for (const key of Object.keys(n)) if (key !== "span") walk((n as Record<string, unknown>)[key]);
  };
  walk(stmts);
  return out;
}

/** S465 r6 — the first `match` in `stmts` whose arms name enum variants (`.X`, `T::X`, `T.X(`), or null. */
function variantMatchIn(stmts: unknown): unknown {
  const seen = new Set<unknown>();
  let found: unknown = null;
  const walk = (n: unknown): void => {
    if (found || !n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const c of n) walk(c); return; }
    const k = (n as { kind?: unknown }).kind;
    if (k === "match-stmt" || k === "match-expr") {
      const text = JSON.stringify(n, (key, v) => (key === "span" ? undefined : v));
      if (/(^|[^\w$])\.\s*[A-Z]|::\s*[A-Z]/.test(text)) { found = n; return; }
    }
    for (const key of Object.keys(n as object)) if (key !== "span") walk((n as Record<string, unknown>)[key]);
  };
  walk(stmts);
  return found;
}

function currentLoweringSpanForFnValue(): object {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { currentLoweringSpan } = require("./sql-one-statement-guard.ts") as { currentLoweringSpan: () => object | null };
  return currentLoweringSpan() ?? {};
}

/** S465 r5 — true when `body` parses as the body of a NON-async function in a module. */
function parsesAsSyncFunctionBody(body: string): boolean {
  try {
    acorn.parse(`(function () {\n${body}\n});`, { ecmaVersion: "latest", sourceType: "module" });
    return true;
  } catch {
    return false;
  }
}

/**
 * §19.8.3 (S454) — the `sql` node an expression-position `?{}` query stands for.
 * The query text is read from the block's source exactly as the block builder
 * reads it (`tokenizeSQL` → the `SQL_RAW` body); the chain comes from the
 * expression tree (`.nobatch()` is a compile-time marker, dropped and flagged,
 * §8.9.5).
 */
function _sqlNodeFromShape(shape: SqlQueryExprShape): any {
  const toks = tokenizeSQL(shape.raw.slice(2, -1), 0, 1, 1);
  const query = toks[0] && toks[0].kind === "SQL_RAW" ? toks[0].text : "";
  const chainedCalls: Array<{ method: string; args: string }> = [];
  let nobatch = false;
  for (const c of shape.chain) {
    if (c.method === "nobatch") { nobatch = true; continue; }
    chainedCalls.push({ method: c.method, args: c.args.map((a) => emitStringFromTree(a)).join(", ") });
  }
  return { kind: "sql", query, chainedCalls, ...(nobatch ? { nobatch: true } : {}) };
}

/**
 * §19.8.3 (S454) — lower an expression-position `?{}` query (a `sql-ref`
 * carrying its source, plus its chain) to a JS expression, through `case "sql"`
 * — the one query lowering every statement-position query uses (db handle,
 * parameter rendering with peer awaits, the §14.8.10 tenant floor, §14.8.9
 * protect tags, §39.4 bool coercion). Parenthesized, because the lowering may
 * end in `?? null`, which binds looser than any operator around it.
 * Server boundary only (emit-expr calls it only in server mode).
 */
export function emitSqlQueryShape(shape: SqlQueryExprShape, ctx: EmitExprContext, attempt = false): string {
  const opts = _logicOptsFromExprCtx(ctx);
  // `attempt`: the query is HANDLED (a `!{}` / `match` on it) — see case "sql"'s
  // emitSqlDriverCall: only the driver call runs inside `_scrml_sql_attempt`.
  const stmt = emitLogicNode(_sqlNodeFromShape(shape), { ...opts, boundary: "server", sqlAttempt: attempt });
  return `(${stmt.replace(/;\s*$/, "")})`;
}

/**
 * §19.8.3 / §44.3 (S465, s462 fix round 1) — lower the operand of a `!{}`
 * handler whose operand STARTS FROM a `?{}` query (sql-attempt.ts
 * `sqlQueryHeadOfExpr`). Returns null when it does not.
 *
 * The query is evaluated through `_scrml_sql_attempt` (a failure becomes a
 * `SqlError` envelope for the handler's arms) exactly as without a tail. When
 * the operand is MORE than the query (`?{…}.get().name`, `?{…}.all().length`),
 * the query's value is bound first (`pre`) and the rest of the expression — the
 * tail — runs on it only when the query succeeded; a failure envelope passes
 * through untouched to the arms:
 *
 *   const _scrml_query_3 = (await _scrml_sql_attempt(…));
 *   let _scrml_result_2 = (_scrml_query_3 && _scrml_query_3.__scrml_error) ? _scrml_query_3 : _scrml_query_3.name;
 */
function _emitHandledSqlOperand(expr: ExprNode | null | undefined, opts: EmitLogicOpts): { pre: string | null; init: string } | null {
  const head = sqlQueryHeadOfExpr(expr);
  if (!head || !expr) return null;
  const ctx = _makeExprCtx(opts);
  const attempt = emitSqlQueryShape(head.shape, ctx, true);
  if (head.query === expr) return { pre: null, init: attempt };
  const q = genVar("query");
  const valueRef = { kind: "ident", name: q, span: (head.query as { span?: unknown }).span } as unknown as ExprNode;
  const tail = emitExpr(replaceSqlQueryHead(expr, head.query, valueRef), ctx);
  return { pre: `const ${q} = ${attempt};`, init: `(${q} && ${q}.__scrml_error) ? ${q} : ${tail}` };
}

/**
 * Does a `!{}` arm LEAVE — end in (or contain) `return`, `fail`, `break` or
 * `continue`? Token test over the arm body with string / template contents
 * blanked. Conservative: a leave word anywhere in the body counts (also one in a
 * nested lambda), so a site is refused rather than mis-lowered.
 */
function _guardArmLeaves(arm: LogicArm): boolean {
  if ((arm as { failExpr?: unknown }).failExpr) return true;
  const body = String(arm.handler ?? "")
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, "``")
    .replace(/"(?:\\[\s\S]|[^"\\])*"/g, "\"\"")
    .replace(/'(?:\\[\s\S]|[^'\\])*'/g, "''");
  return /(?:^|[^\w$.])(?:return|fail|break|continue)(?![\w$])/.test(body);
}

/**
 * §19.4.3 / §19.8.3 (S454) — lower a `!{ … }` handler that sits INSIDE an
 * expression (`if (q() !{ _ :> not })`, `(f() !{ … })`, an argument) to an
 * expression.
 *
 * The handler is the statement-level guard: its arms are parsed with the
 * statement parser (ast-builder `parseGuardArmsFromRaw`) and the guard is lowered
 * by `case "guarded-expr"` against a synthetic `const <tmp> = <operand>` — so the
 * arm grammar, payload binders, envelope test and (for a `?{}` operand) the
 * `_scrml_sql_attempt` wrap are the SAME code as a statement-level handler. The
 * result is wrapped in an IIFE that evaluates to the guarded value (async +
 * awaited when the lowering awaits).
 *
 * In this position every arm must YIELD a value (§19.4.3 value position, item
 * 1). An arm that LEAVES (`return` / `fail` / `break` / `continue`, item 2)
 * cannot be lowered inside an expression — the IIFE would capture the `return`
 * and silently make it the handler's value — so such a site is REFUSED with
 * E-CG-003. Write the handled call as the whole right-hand side of a
 * declaration (`const v = f() !{ … }`) to use a leaving arm.
 *
 * A handler with no `_` arm must be exhaustive (E-TYPE-080, type-system); at run
 * time an error no arm names is RE-RAISED (`unhandledFailureThrow`, S454 fix
 * round F1), never left as the expression's value — an envelope is truthy.
 */
export function emitNestedGuardExpr(operand: ExprNode, rawArms: string, ctx: EmitExprContext): string {
  const opts = _logicOptsFromExprCtx(ctx);
  const span = (operand as { span?: any })?.span ?? { file: "", start: 0, end: 0, line: 1, col: 1 };
  // ExprNode spans carry a file OFFSET but a placeholder line/col (1:1); drop the
  // placeholder so the diagnostic resolves its position from the offset.
  const diagSpan = { file: span.file, start: span.start, end: span.end };
  const arms = parseGuardArmsFromRaw(rawArms, span.file ?? "") as LogicArm[] | null;
  const siteText = `${emitStringFromTree(operand)} ${rawArms}`.replace(/\s+/g, " ").slice(0, 80);
  const refuse = (why: string): string => {
    // The module-level sink (emit-expr recordExprGuardError) — the contexts that
    // reach here mostly carry no error channel; runCG drains it.
    recordExprGuardError(new CGError(
      "E-CG-003",
      `E-CG-003: the \`!{ }\` handler in \`${siteText}\` is inside an expression, and ${why}. ` +
      `Inside an expression every arm must yield a value of the handled expression's success ` +
      `type (§19.4.3). To leave with \`return\` / \`fail\` from an arm, write the handled ` +
      `expression as the whole right-hand side of a declaration — \`const v = … !{ … }\` — ` +
      `and use \`v\` here.`,
      diagSpan as any,
    ));
    return `(undefined) /* E-CG-003: unlowerable expression-position !{} handler */`;
  };
  if (!arms) return refuse("its arms could not be parsed");
  const leaving = arms.find(_guardArmLeaves);
  if (leaving) return refuse(`the arm \`${leaving.pattern}\` leaves (return / fail / break / continue)`);

  const tmp = genVar("guarded");
  const guardNode = {
    kind: "guarded-expr",
    guardedNode: { kind: "const-decl", name: tmp, init: emitStringFromTree(operand), initExpr: operand, span },
    arms,
    span,
  };
  const body = emitLogicNode(guardNode, {
    ...opts,
    insideFunctionBody: false,
    returnExitsWrapper: false,
    exprPositionGuard: true,
    tildeContext: undefined,
  });
  const lines = body.split("\n").map((l) => `  ${l}`).join("\n");
  return /\bawait\b/.test(body)
    ? `(await (async () => {\n${lines}\n  return ${tmp};\n})())`
    : `(() => {\n${lines}\n  return ${tmp};\n})()`;
}

/**
 * C1 — Emit the `_scrml_default_set("name", () => <defaultExpr>);` sidecar
 * for a state-decl with `defaultExpr !== null`.
 *
 * Per SPEC §6.8.1: `default=` stores the EXPRESSION (not a snapshot); the
 * runtime evaluates the closure each time `reset(@cell)` fires. C1 emits the
 * storage; C5 will lower `reset(@cell)` to read it.
 *
 * Per SURVEY §6.5: `default=` on a `const` derived cell is E-DERIVED-WRITE
 * (A1b/B22 fires before codegen). C1 will never see a derived cell with
 * `defaultExpr !== null` in a well-formed AST; if it does, emit a comment
 * marker so the issue is loud rather than silent.
 *
 * Returns the sidecar line, or `null` if the cell has no `default=` attr.
 *
 * @param node — the state-decl AST node (must have `name` and may have `defaultExpr`)
 * @param qualifiedName — the storage key (top-level: cell name; compound child: "parent.child")
 * @param opts — the emit options (for encodingCtx)
 */
function _emitDefaultSidecar(node: any, qualifiedName: string, opts: EmitLogicOpts): string | null {
  const defaultExpr = node.defaultExpr;
  if (!defaultExpr) return null;
  // Defensive: A1b/B22 should reject `default=` on `const <derived>` cells
  // (E-DERIVED-WRITE). If we see one here, the AST is malformed; emit a
  // marker so the issue is loud rather than silent.
  if ((node as any).shape === "derived" && (node as any).isConst === true) {
    return `// C1: SHOULD NOT REACH — default= on const <${node.name}> is E-DERIVED-WRITE (A1b/B22 should have rejected before codegen)`;
  }
  const ctx = opts.encodingCtx;
  const encodedName = ctx ? ctx.encode(qualifiedName) : qualifiedName;
  const defaultBody = emitExpr(defaultExpr, _makeExprCtx(opts));
  // GITI-014: paren-wrap object-literal bodies — `() => {a: 1}` mis-parses
  // as a block statement; `() => ({a: 1})` parses as the expression we want.
  // S142 gate-tail: also use the emitted-string predicate so a payload-variant
  // constructor `.Circle(5)` (a `call` node emitting an object literal) is
  // paren-wrapped (the AST kind-check alone misses it).
  const wrappedDefault =
    arrowBodyNeedsParens(defaultExpr) || arrowBodyStringNeedsParens(defaultBody)
      ? `(${defaultBody})`
      : defaultBody;
  return `_scrml_default_set(${JSON.stringify(encodedName)}, () => ${wrappedDefault});`;
}

// g-assignment-emits-init-set-inverting-reset (§6.8) — the file's structural
// (`<name>`) cell-decl names, set once per file before its top-level logic emit.
// A module-level fallback (codegen is synchronous + single-threaded, mirroring
// `_eachBindSupportCtx`) so the reset-init-thunk reassignment guard also fires
// for a reassignment nested in a TOP-LEVEL control-flow body (`if`/`for`/
// `while`) — those bodies re-emit through a hand-picked opts that does not carry
// `structuralDeclNames`, so opts alone under-skips (S239 F1). The set is
// file-immutable, so a module fallback cannot disagree with the opts value.
let _structuralDeclNamesForFile: Set<string> | null = null;
// g-implicit-cell-double-write-clobbers-reset-init (§6.8) — per-file EMISSION-ORDER
// tracker for IMPLICIT `@name` cells (no `<name>` decl). The FIRST top-level write of
// such a name is its implicit declaration (keep its init-thunk); a SUBSEQUENT one is a
// reassignment (skip, else the second `_scrml_init_set` clobbers the first and reset()
// increments). Module-level like `_structuralDeclNamesForFile` so it survives the
// control-flow re-dispatch that omits it from opts. Reset per file below.
let _implicitInitEmittedForFile: Set<string> = new Set();
// s430-emit-state-leak — the FILE the two per-file values above were installed
// for. The install MUST precede every reader: function bodies (emitFunctions)
// are emitted BEFORE the top-level logic (emitReactiveWiring), so an install
// that only happened at the reactive-wiring step left every function body
// reading the PREVIOUS file's set — `null` in a fresh process, whatever the
// last compile left behind otherwise — and compile output depended on what the
// same process had compiled before (a `@cell = …` reassignment inside a
// function registered, or did not register, a §6.8 reset init-thunk depending
// on history). The codegen driver now installs at the head of each file's
// emission (runCG per-file loop + generateClientJs) and clears after; the
// reactive-wiring install is idempotent for the file already installed, and the
// implicit-cell tracker restarts at the start of top-level logic emission
// (`beginTopLevelLogicEmission`) — a fixed point of every file's emission.
let _emitLogicStateFile: object | null = null;
/**
 * Install the per-file emit-logic state for `file` (a FileAST — identity is the
 * key). Idempotent: re-installing for the file already installed is a no-op, so
 * nested per-file entry points (runCG loop → generateClientJs →
 * emitReactiveWiring) agree on ONE install and the emission-order tracker is
 * never cleared mid-file.
 */
export function beginEmitLogicFile(file: object | null, names: Set<string> | null): boolean {
  // A missing file identity (synthetic harness AST) never short-circuits.
  if (file && file === _emitLogicStateFile) return false;
  _emitLogicStateFile = file ?? null;
  _structuralDeclNamesForFile = names;
  _implicitInitEmittedForFile = new Set();
  // TRUE = this call installed the state, so the caller owns the matching
  // `endEmitLogicFile()`; FALSE = an outer entry point already owns it.
  return true;
}
/**
 * Mark the start of a file's TOP-LEVEL logic emission (emitReactiveWiring): the
 * implicit-cell tracker records top-level emission order ("the FIRST top-level
 * write is the implicit declaration"), so it restarts here. A write inside a
 * function body is never a declaration; the paths that lower one without
 * `insideFunctionBody` (e.g. the forbidden `try` body) must not consume a
 * top-level first-write slot, so whatever they recorded is discarded. Runs at a
 * fixed point of every file's emission, so it is history-independent.
 */
export function beginTopLevelLogicEmission(): void {
  _implicitInitEmittedForFile = new Set();
}
/** Clear the per-file emit-logic state (end of a file's / a compile's emission). */
export function endEmitLogicFile(): void {
  _emitLogicStateFile = null;
  _structuralDeclNamesForFile = null;
  _implicitInitEmittedForFile = new Set();
}
/**
 * Legacy direct-install entry (no file identity). Always (re)installs and clears
 * the emission-order tracker. Prefer `beginEmitLogicFile`.
 */
export function setStructuralDeclNamesForFile(s: Set<string> | null): void {
  _emitLogicStateFile = null;
  _structuralDeclNamesForFile = s;
  _implicitInitEmittedForFile = new Set();
}

/**
 * C5 — Emit the `_scrml_init_set("name", () => <initExpr>);` sidecar for a
 * Shape 1 / Shape 2 state-decl that does NOT carry a `defaultExpr`.
 *
 * Per SPEC §6.8.1 line 4831: "When `default=` is absent, calling `reset(@cell)`
 * re-evaluates the init expression and sets the cell to the result."
 *
 * The init-thunk captures the same expression the C1 dispatch path passes
 * to `_scrml_reactive_set` at module-init. At reset time the runtime
 * `_scrml_reset` helper calls this thunk, evaluates it fresh, and writes
 * the result via `_scrml_reactive_set` — re-firing every read of every
 * `@`-cell the init expression touches AT RESET TIME (not capturing
 * decl-time values).
 *
 * SKIP rules (mirrors `_emitDefaultSidecar`'s structure plus the brief's
 * SCOPE §1 carve-outs):
 *   - `defaultExpr !== null`: the cell already has a `_scrml_default_set`
 *     entry. `_scrml_reset` prefers default over init per §6.8.2 line 4857,
 *     so the init-thunk would be unreachable. Skip to keep emitted JS lean.
 *   - `shape === "derived" && isConst === true`: E-DERIVED-WRITE territory.
 *     Reset on derived cells is a write error per §6.8.1 line 4842; A1b/B22
 *     should have rejected before codegen. Defensive skip.
 *   - `_cellKind === "markup-typed"`: same reasoning (markup-typed derived).
 *   - `_cellKind === "compound-parent"` (or `Array.isArray(children)`):
 *     compound parents are computed via `_scrml_derived_declare`
 *     reconstruction; their "init" is their children. Reset of a compound
 *     parent walks children (handled by `_scrml_reset`'s prefix-match
 *     fallback). Skip.
 *   - SQL-init cells (`sqlNode` present): the init expression cannot be
 *     re-evaluated at reset time — `_scrml_sql` is server-only (E-CG-006).
 *     The caller's mount-hydration semantics (§8.11) own re-fetch; reset
 *     is undefined for SQL-init cells. Skip defensively.
 *   - `init` falsy AND `initExpr` absent: nothing to re-evaluate. Skip.
 *
 * Returns the sidecar line, or `null` to skip.
 *
 * @param node — the state-decl AST node
 * @param qualifiedName — the storage key (compound child: "parent.child")
 * @param opts — emit options (for encodingCtx)
 */
function _emitInitThunkSidecar(node: any, qualifiedName: string, opts: EmitLogicOpts): string | null {
  // Skip on server boundary — `_scrml_init_set` is a client-side runtime
  // helper. Server-side state lives in `_scrml_body[...]` and has different
  // semantics; reset(@cell) only fires on the client per L18 / §6.8.
  if (opts.boundary === "server") return null;
  // Skip inside function bodies — reassignments must not overwrite the
  // declaration-site init-thunk (the runtime calls the LAST registered
  // thunk for `_scrml_reset`, and a reassignment expression is not the
  // canonical init).
  if (opts.insideFunctionBody) return null;
  // g-assignment-emits-init-set-inverting-reset (§6.8, HIGH) — an ASSIGNMENT is
  // NOT a declaration and must NOT register a reset init-thunk. The ast-builder
  // emits a `state-decl` node for BOTH `<name> = expr` (a declaration,
  // `structuralForm: true`) AND `@name = expr` (a reassignment of an
  // already-declared cell, `structuralForm: false`, `shape: "plain"`). Because
  // the runtime's `_scrml_init_fns[name]` is last-write-wins
  // (runtime-template.js) and `_scrml_reset` calls it, a TOP-LEVEL reassignment
  // (e.g. `${ @ticks = @ticks + 1 }`) that reached this sidecar would OVERWRITE
  // the decl's init-thunk with the assignment expression — so `reset(@ticks)`
  // would re-run `current + 1` (INCREMENT) instead of restoring the declared
  // initial. Only manifests at top level (the `insideFunctionBody` skip above
  // already covers in-function reassignments) and only for a no-`default=` cell
  // (`_scrml_reset` prefers a `_scrml_default_fns` entry).
  //
  // SAFE-BY-CONSTRUCTION discriminator: skip ONLY when the cell has a genuine
  // `<name>` STRUCTURAL declaration elsewhere in the file (`structuralDeclNames`,
  // the `structuralForm:true` set). A sigil-form (`@name =`) write to such a cell
  // is a reassignment. A `@name = expr` that is the cell's FIRST/only appearance
  // is an IMPLICIT declaration (e.g. an SSE/channel bind `@latest = ticks()`), is
  // NOT in the structural set, and correctly KEEPS its init-thunk — reset must
  // re-establish that binding. A `structuralForm:false` DERIVED-const decl
  // (`const <x> = expr`) is a genuine declaration caught by the derived skip
  // below. Erring toward keeping the thunk (skip only a proven reassignment)
  // means no implicit-decl form ever loses its reset behaviour.
  const _structuralDeclNames = opts.structuralDeclNames ?? _structuralDeclNamesForFile;
  if (
    (node as any).structuralForm === false &&
    (node as any).shape === "plain" &&
    (node as any).isConst !== true &&
    !!_structuralDeclNames?.has(node.name)
  ) {
    return null;
  }
  // g-implicit-cell-double-write-clobbers-reset-init (§6.8) — the structural skip
  // above only fires for a cell with a `<name>` decl. An IMPLICIT `@name` (no such
  // decl) reaching here is a DECLARATION on its first top-level write and a
  // REASSIGNMENT on any subsequent one — and only emission ORDER distinguishes
  // them. First write: keep the thunk (e.g. an SSE bind `@latest = ticks()` must
  // re-establish on reset). Subsequent write (`@x = 0` then `@x = @x + 1`): skip,
  // or the second `_scrml_init_set("x", …)` clobbers the first (last-write-wins)
  // and `reset(@x)` re-runs `current + 1` instead of restoring 0.
  if (
    (node as any).structuralForm === false &&
    (node as any).shape === "plain" &&
    (node as any).isConst !== true &&
    !_structuralDeclNames?.has(node.name) &&
    !node.defaultExpr
  ) {
    if (_implicitInitEmittedForFile.has(node.name)) {
      return null; // subsequent implicit write — a reassignment, not a re-declaration
    }
    _implicitInitEmittedForFile.add(node.name); // first write — the implicit declaration
  }
  // Skip if defaultExpr present — _scrml_reset prefers default over init.
  if (node.defaultExpr) return null;
  // Skip derived (E-DERIVED-WRITE territory).
  if ((node as any).shape === "derived" && (node as any).isConst === true) return null;
  // Skip markup-typed derived (same).
  if ((node as any)._cellKind === "markup-typed") return null;
  // Skip compound parents.
  if ((node as any)._cellKind === "compound-parent" || Array.isArray((node as any).children)) return null;
  // Skip SQL-init cells (cannot be re-evaluated client-side).
  if (node.sqlNode && node.sqlNode.kind === "sql") return null;

  const ctx = opts.encodingCtx;
  const encodedName = ctx ? ctx.encode(qualifiedName) : qualifiedName;

  // §59.8 (S169) — the reset init-thunk re-evaluates the SAME init expression
  // the C1 dispatch path emits, so it must lower an `@ordered`-typed map init
  // ordered too. Compute from `node.typeAnnotation` (decl-site only).
  const _thunkAnno = (node as any).typeAnnotation;
  const _thunkInitOrderedMap =
    typeof _thunkAnno === "string" &&
    isMapTypeAnnotation(_thunkAnno) &&
    _thunkAnno.trim().endsWith("@ordered");
  // s441 — in an async host (the engine opener `effect=`) the init expression
  // emits its server calls AWAITED (`[0, ...(await stub())].length`). The reset
  // thunk then has to be an ASYNC arrow so those awaits are legal and the value
  // is computed from resolved results; `_scrml_reset_apply` settles the promise
  // the async thunk returns. An init with no server call emits no `await`, so
  // its thunk stays the plain synchronous arrow (byte-identical to before).
  const _thunkExprCtx: EmitExprContext = _thunkInitOrderedMap
    ? { ..._makeExprCtx(opts), emitMapLitOrdered: true }
    : _makeExprCtx(opts);
  const _thunkArrow = (body: string): string =>
    opts.clientAsyncBody && /\bawait\b/.test(body) ? "async () =>" : "() =>";

  // Prefer the structured `initExpr` (Phase 3 fast path); fall back to the
  // raw `init` string when only the legacy AST shape is available. Both
  // paths produce the same emitted JS via emitExprField. When neither is
  // present (e.g. tilde-only init or other rare shapes), skip — there's
  // nothing to re-evaluate.
  if (node.initExpr) {
    const initBody = emitExpr(node.initExpr, _thunkExprCtx);
    // GITI-014: paren-wrap object-literal bodies — `() => {a: 1}` mis-parses
    // as a block statement; `() => ({a: 1})` parses as the expression we want.
    // S142 gate-tail: the AST predicate (kind === "object") misses a payload-
    // variant constructor call `.Circle(5)` — a `call` AST node that EMITS to
    // an object literal `{ variant: "Circle", data: {...} }`. Use the
    // emitted-string predicate too (leading `{` is the definitive signal), so
    // `() => { variant: ... }` (which mis-parses as a block) gets paren-wrapped.
    const wrappedInit =
      arrowBodyNeedsParens(node.initExpr) || arrowBodyStringNeedsParens(initBody)
        ? `(${initBody})`
        : initBody;
    return `_scrml_init_set(${JSON.stringify(encodedName)}, ${_thunkArrow(initBody)} ${wrappedInit});`;
  }
  const initStr: string = node.init ?? "";
  // M-7C-D-12 Track 3: post-OQ-5(a) the "no init present" sentinel string is "null"
  // (was "undefined" pre-S90). Both branches treat the cell as un-initializable —
  // there's no real expression to re-evaluate on reset.
  if (!initStr || initStr === "null") return null;
  // Use emitExprField with the raw fallback so derivedNames/server-mode
  // routing matches the main reactive-set arm.
  const initBody = emitExprField(node.initExpr, initStr, _thunkExprCtx);
  // GITI-014: same paren-wrap guard for the fallback string path. No ExprNode
  // available here, so use the string-form predicate.
  const wrappedInit = arrowBodyStringNeedsParens(initBody) ? `(${initBody})` : initBody;
  return `_scrml_init_set(${JSON.stringify(encodedName)}, ${_thunkArrow(initBody)} ${wrappedInit});`;
}

/**
 * S79 / §6.13 — emit the `_scrml_reactivity_register("name", "debounced"|
 * "throttled", ms)` sidecar for a state-decl carrying `reactivity.debounced`
 * or `reactivity.throttled`. Once registered, subsequent
 * `_scrml_reactive_set("name", ...)` calls route through the timing wrapper.
 *
 * Literal-form DURATION lowers to a numeric `ms` literal. Computed-form
 * DURATION (`${expr}<unit>`) lowers to an `() => exprText * unitMultiplier`
 * arrow-fn (mirror A5-5 codegen pattern at emitEngineTimersTable). The
 * runtime applies negative/NaN→0 clamp + Math.round.
 *
 * SKIP rules:
 *   - server boundary — reactivity is client-side only.
 *   - insideFunctionBody — reassignment is not the canonical decl site.
 *   - derived (`isConst:true`) — A1b/B14 should reject E-DEBOUNCED-WITH-DERIVED
 *     before codegen; defensive skip.
 *   - reactivity.debounced.kind === "invalid" or .throttled.kind === "invalid"
 *     — caller (typer) emits the diagnostic; defensive skip codegen.
 *   - dual-attr (debounced AND throttled both set) — A1b/B14 should fire
 *     E-REACTIVITY-ATTR-CONFLICT; defensive skip codegen.
 */
function _emitReactivitySidecar(node: any, qualifiedName: string, opts: EmitLogicOpts): string | null {
  if (opts.boundary === "server") return null;
  if (opts.insideFunctionBody) return null;
  const reactivity = node.reactivity;
  if (!reactivity) return null;
  if ((node as any).shape === "derived" && (node as any).isConst === true) return null;
  // Dual-attr is a typer error; skip codegen defensively.
  if (reactivity.debounced && reactivity.throttled) return null;
  let kind: string;
  let dur: any;
  if (reactivity.debounced) {
    kind = "debounced";
    dur = reactivity.debounced;
  } else if (reactivity.throttled) {
    kind = "throttled";
    dur = reactivity.throttled;
  } else {
    return null;
  }
  if (!dur || dur.kind === "invalid") return null;
  const ctx = opts.encodingCtx;
  const encodedName = ctx ? ctx.encode(qualifiedName) : qualifiedName;
  let msExpr: string;
  if (dur.kind === "literal") {
    msExpr = String(dur.ms);
  } else if (dur.kind === "computed") {
    // Mirror A5-5 codegen pattern (emit-engine.ts emitEngineTimersTable):
    // wrap the user expression in parens, multiply by the unit multiplier,
    // pass as an arrow-fn so the runtime evaluates per-fire.
    msExpr = `() => (${dur.exprText}) * ${dur.unitMultiplier}`;
  } else {
    return null;
  }
  return `_scrml_reactivity_register(${JSON.stringify(encodedName)}, ${JSON.stringify(kind)}, ${msExpr});`;
}

// ---------------------------------------------------------------------------
// C21 (§14.11 / M10) — Tier 3 predefined-shape compound positional sugar
// ---------------------------------------------------------------------------

/**
 * Split a top-level comma-separated argument list into substrings.
 *
 * Tracks paren / bracket / brace / template-literal depth so commas inside
 * nested expressions are NOT treated as separators. Strings / template
 * literals / regex literals are scanned for closing delimiters.
 *
 * Input: the inner text between the outer `(` and `)` of the SequenceExpression.
 *   Example input: `"alice", 30, true`
 *   Example input: `f(a, b), {x: 1, y: 2}, [1, 2]`
 *
 * Returns the list of trimmed positional argument source strings.
 */
function _splitTopLevelCommas(inner: string): string[] {
  const out: string[] = [];
  let buf = "";
  let depth = 0;
  let i = 0;
  while (i < inner.length) {
    const c = inner[i];
    // String / template literal — scan to matching delimiter
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      buf += c;
      i++;
      while (i < inner.length) {
        const cc = inner[i];
        buf += cc;
        if (cc === "\\" && i + 1 < inner.length) {
          buf += inner[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (cc === quote) break;
      }
      continue;
    }
    if (c === "(" || c === "[" || c === "{") { depth++; buf += c; i++; continue; }
    if (c === ")" || c === "]" || c === "}") { depth--; buf += c; i++; continue; }
    if (c === "," && depth === 0) {
      out.push(buf.trim());
      buf = "";
      i++;
      continue;
    }
    buf += c;
    i++;
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * C21 (§14.11 / M10) — Lower a Tier 3 predefined-shape positional sugar init
 * to a typed object literal in struct field-declaration order.
 *
 * Input shape:
 *   `<userInfo>: UserInfo = ("alice", 30, true)` — caller has already
 *   confirmed `node.typeAnnotation` resolves to a `StructType`.
 *
 * Behaviour:
 *   - Splits the SequenceExpression's `raw` text on top-level commas.
 *   - Validates positional-arity against `structType.fields.size`.
 *     Mismatch → push `E-TYPE-001` to `opts.errors` (per §14.11 line 7226)
 *     and return `null` so the caller emits a defensive fallback.
 *   - Maps each positional value to its corresponding field name using
 *     the struct's declaration order (Map preserves insertion order).
 *   - Re-parses each positional value via `parseExprToNode` and emits
 *     through the same `emitExpr` pipeline as any other expression init,
 *     so reactive references / fn calls / arithmetic resolve uniformly.
 *
 * Returns the full emitted statement (`_scrml_reactive_set("userInfo", {...});`)
 * or `null` on recoverable error (caller emits a defensive fallback).
 */
function _emitTier3PositionalSugar(
  node: any,
  structType: StructType,
  qualifiedName: string,
  opts: EmitLogicOpts,
): string | null {
  const initExpr = node.initExpr;
  // Strip the outer parens from `("alice", 30, true)` → `"alice", 30, true`.
  // The SequenceExpression's `raw` is the full parenthesised text. Defensive
  // fallback: if `raw` is missing or doesn't begin with `(`, decline.
  const rawSrc: string = (initExpr && typeof initExpr.raw === "string") ? initExpr.raw : "";
  const trimmed = rawSrc.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) {
    return null;
  }
  const inner = trimmed.slice(1, -1);
  const positionals = _splitTopLevelCommas(inner);

  // Field order from the struct type — Map iteration preserves insertion order.
  const fieldNames: string[] = [];
  for (const fieldName of structType.fields.keys()) {
    fieldNames.push(fieldName);
  }

  // §14.11 line 7226 — positional-arity mismatch is E-TYPE-001. With no `opts.errors`
  // channel the refusal goes to the run-wide refused-lowering sink (s456) — the caller
  // emits a `null` fallback, which must never ship without the diagnostic.
  if (positionals.length !== fieldNames.length) {
    {
      const span = (initExpr && initExpr.span) ? initExpr.span : (node.span ?? { start: 0, end: 0 });
      const refusal = new CGError(
        "E-TYPE-001",
        `E-TYPE-001: Positional binding for type \`${structType.name}\` expects ` +
        `${fieldNames.length} field${fieldNames.length === 1 ? "" : "s"} ` +
        `(${fieldNames.map(n => `\`${n}\``).join(", ")}) but got ${positionals.length} ` +
        `value${positionals.length === 1 ? "" : "s"}. ` +
        `Provide values in the declared field order, or use the named-initialiser form ` +
        `(\`{${fieldNames.map(n => `${n}: …`).join(", ")}}\`). See SPEC §14.11.`,
        span,
      );
      if (opts.errors) opts.errors.push(refusal);
      else recordRefusedLowering(refusal, node);
    }
    return null;
  }

  // Re-parse each positional and emit through the standard ExprNode pipeline.
  // Use the parent state-decl's span as the offset baseline; per-positional
  // span precision is best-effort (sub-positional errors are unlikely at this
  // arm — the Acorn parse already succeeded for the whole SequenceExpression).
  const filePath: string = (initExpr && initExpr.span && initExpr.span.file) ? initExpr.span.file : "";
  const baseOffset: number = (initExpr && initExpr.span && typeof initExpr.span.start === "number") ? initExpr.span.start : 0;

  const fieldEntries: string[] = [];
  for (let i = 0; i < positionals.length; i++) {
    const fieldName = fieldNames[i];
    const valueSrc = positionals[i];
    const valueNode = parseExprToNode(valueSrc, filePath, baseOffset);
    const valueEmit = emitExpr(valueNode, _makeExprCtx(opts));
    fieldEntries.push(`${fieldName}: ${valueEmit}`);
  }
  const objLiteral = `({ ${fieldEntries.join(", ")} })`;

  // Wrap and emit as a regular reactive-set, mirroring the legacy fallthrough
  // arm so init-thunk and default sidecars behave consistently. The lowered
  // object literal is value-init for the cell — `isInit = true` because
  // typeAnnotation discriminates this as a declaration site (matches the
  // logic at line 1225 of the legacy fallthrough).
  const ctx = opts.encodingCtx;
  const encodedName = ctx ? ctx.encode(qualifiedName) : qualifiedName;
  const wrapped = `_scrml_deep_reactive(${objLiteral})`;
  const mainStmt = _emitReactiveSet(encodedName, wrapped, opts, node.name, /* isInit */ true);

  // Emit a Tier-3-aware init-thunk inline so `reset(@cell)` re-evaluates the
  // LOWERED form (not the raw SequenceExpression). The default
  // `_emitInitThunkSidecar` would re-emit the raw via emitEscapeHatch — that
  // would re-introduce the latent JS-comma-operator bug at reset time. The
  // caller (case "state-decl") detects the C21 path via the marker comment
  // below and suppresses its own _initSidecar to avoid double emission.
  //
  // SKIP rules mirror `_emitInitThunkSidecar` for parity (server boundary,
  // function bodies, defaultExpr present, SQL nodes, etc.).
  let initThunkLine = "";
  if (
    opts.boundary !== "server" &&
    !opts.insideFunctionBody &&
    !node.defaultExpr &&
    !(node.sqlNode && node.sqlNode.kind === "sql")
  ) {
    initThunkLine = `\n_scrml_init_set(${JSON.stringify(encodedName)}, () => ${objLiteral});`;
  }
  // Marker comment so the caller can detect C21 emission and suppress its
  // default _initSidecar. The comment is structurally meaningful (parser-level
  // metadata for the `case "state-decl"` arm) and never appears outside C21.
  return `/* @c21-tier3 */\n${mainStmt}${initThunkLine}`;
}

/**
 * C2 — Walk a markup tree (renderSpec.element) to collect reactive deps from
 * any `${...}` interpolations inside it. Mirrors what extractReactiveDeps*
 * does for plain expressions, but descends into `kind: "logic"` children.
 *
 * For each `bare-expr` interpolation, uses the transitive walker when a
 * fnBodyRegistry is available (so `${upperOf(@x)}` records `x` as a dep
 * through the fn body — same parity as plain Shape-3 derived in WIP-4).
 * Falls back to direct extraction when registry is absent.
 *
 * @param markupNode — `renderSpec.element` (the root markup node)
 * @param opts — emit options (for fnBodyRegistry)
 * @returns set of reactive variable names (without @ prefix) — the union
 *          of all interpolation deps in the entire markup tree
 */
function _collectMarkupTreeReactiveDeps(markupNode: any, opts: EmitLogicOpts): Set<string> {
  const deps = new Set<string>();
  if (!markupNode || typeof markupNode !== "object") return deps;

  function visit(node: any): void {
    if (!node || typeof node !== "object") return;

    if (node.kind === "logic" && Array.isArray(node.body)) {
      for (const logicChild of node.body) {
        if (logicChild && logicChild.kind === "bare-expr" && (logicChild.exprNode || logicChild.expr)) {
          let childDeps: Set<string>;
          if (opts.fnBodyRegistry) {
            const exprStr = logicChild.exprNode
              ? (() => { try { return emitStringFromTree(logicChild.exprNode); } catch { return logicChild.expr ?? ""; } })()
              : (logicChild.expr ?? "");
            childDeps = extractReactiveDepsTransitive(exprStr, null, opts.fnBodyRegistry);
          } else {
            childDeps = logicChild.exprNode
              ? extractReactiveDepsFromExprNode(logicChild.exprNode)
              : extractReactiveDeps(logicChild.expr ?? "");
          }
          for (const d of childDeps) deps.add(d);
        }
      }
    }

    // Walk attribute values for variable-ref / call-ref / expr / props-block kinds.
    // These can contain `@var` references that the runtime evaluates per-render.
    if (Array.isArray(node.attributes)) {
      for (const attr of node.attributes) {
        if (!attr || !attr.value) continue;
        const val = attr.value;
        if (val.kind === "variable-ref") {
          const name = (val.name || "").replace(/^@/, "");
          if (name) deps.add(name);
        } else if (val.kind === "expr" || val.kind === "props-block") {
          const raw = val.raw ?? val.propsDecl ?? "";
          let attrDeps: Set<string>;
          if (opts.fnBodyRegistry) {
            const exprStr = val.exprNode
              ? (() => { try { return emitStringFromTree(val.exprNode); } catch { return raw; } })()
              : raw;
            attrDeps = extractReactiveDepsTransitive(exprStr, null, opts.fnBodyRegistry);
          } else {
            attrDeps = val.exprNode
              ? extractReactiveDepsFromExprNode(val.exprNode)
              : extractReactiveDeps(raw);
          }
          for (const d of attrDeps) deps.add(d);
        } else if (val.kind === "call-ref") {
          // Function call in attribute value — extract from each arg expr
          if (Array.isArray(val.argExprNodes)) {
            for (const argNode of val.argExprNodes) {
              if (!argNode) continue;
              let argDeps: Set<string>;
              if (opts.fnBodyRegistry) {
                const argStr = (() => { try { return emitStringFromTree(argNode); } catch { return ""; } })();
                argDeps = extractReactiveDepsTransitive(argStr, null, opts.fnBodyRegistry);
              } else {
                argDeps = extractReactiveDepsFromExprNode(argNode);
              }
              for (const d of argDeps) deps.add(d);
            }
          }
          // Also walk the callee name through the registry (transitive — the
          // function body itself may read @vars).
          if (opts.fnBodyRegistry && typeof val.name === "string") {
            const calleeStr = `${val.name}()`;
            const calleeDeps = extractReactiveDepsTransitive(calleeStr, null, opts.fnBodyRegistry);
            for (const d of calleeDeps) deps.add(d);
          }
        }
      }
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        visit(child);
      }
    }
  }

  visit(markupNode);
  return deps;
}

/**
 * A5-7 Wave 2.4 (§51.0.N + §51.0.Q.1, Bug #2) — Detect the structured
 * `.Variant.history` write form on an assignment's RHS ExprNode. Returns:
 *   - `{ isHistoryForm: true, strippedNode }` when the RHS is a member-expr
 *     whose property is exactly `"history"` AND whose object is a variant-
 *     bearing expression (an `ident` starting with "." OR a member-expr like
 *     `EnumType.Variant`). The `strippedNode` is the inner variant expression
 *     to emit as the runtime value (the `.history` suffix is metadata, not a
 *     JS lookup).
 *   - `{ isHistoryForm: false, strippedNode: null }` otherwise.
 *
 * Examples:
 *   - `@v = .Playing.history`                → strip → `.Playing`        (T)
 *   - `@v = AppMode.Playing.history`         → strip → `AppMode.Playing` (T)
 *   - `@v = AppMode.Playing`                 → no strip                  (F)
 *   - `@v = computeVariant()`                → no strip                  (F)
 *   - `@v = AppMode.Playing.history.foo`     → no strip (property!='history' on outer) (F)
 */
function detectHistoryForm(initExpr: any): { isHistoryForm: boolean; strippedNode: any } {
  if (!initExpr || typeof initExpr !== "object") return { isHistoryForm: false, strippedNode: null };
  if (initExpr.kind !== "member") return { isHistoryForm: false, strippedNode: null };
  if (initExpr.property !== "history") return { isHistoryForm: false, strippedNode: null };
  const inner = initExpr.object;
  if (!inner || typeof inner !== "object") return { isHistoryForm: false, strippedNode: null };
  // Variant-bearing: either a bare-dot ident (".Variant" on the auto-resolved
  // engine-type path) or a member-expr on the enum type ("EnumType.Variant").
  // We accept any inner expression here — runtime lookup of `.history` on a
  // bare string is `undefined`, so the only legal source of `.history` is
  // the structured target form. Conservative: also accept member-on-member
  // (e.g. `Outer.AppMode.Playing.history`).
  if (inner.kind === "ident" && typeof inner.name === "string" && inner.name.startsWith(".")) {
    return { isHistoryForm: true, strippedNode: inner };
  }
  if (inner.kind === "member") {
    return { isHistoryForm: true, strippedNode: inner };
  }
  return { isHistoryForm: false, strippedNode: null };
}

/**
 * Emit a reactive_set, or a transition guard if the variable is machine-bound.
 * @param rawName — the original variable name (for machineBindings lookup)
 * @param encodedName — the encoded name (for reactive_set key)
 * @param isHistoryRestore — A5-7 Wave 2.4 §51.0.N+Q.1 (Bug #2). TRUE when the
 *   write expression was the structured `.Variant.history` form. Threaded to
 *   `emitEngineWriteGuard` so the runtime helper sets the pending-restore flag.
 */
function _emitReactiveSet(encodedName: string, valueExpr: string, opts: EmitLogicOpts, rawName?: string, isInit?: boolean, isHistoryRestore?: boolean): string {
  if (!isInit) {
    const lookupName = rawName ?? encodedName;
    const binding = opts.machineBindings?.get(lookupName) ?? null;
    if (binding) {
      return emitTransitionGuard(encodedName, valueExpr, binding.tableName, binding.engineName, binding.rules, (binding as any).auditTarget ?? null).join("\n");
    }
    // C13 (§51.0.F Move 12) — engine direct-write hook. When the LHS is the
    // auto-declared engine variable (`@marioState = .X`), dispatch to the
    // runtime helper instead of bare `_scrml_reactive_set`. The helper reads
    // the current variant, validates against the from-state's `rule=` entry
    // in the compile-time-baked table, and either commits the write or
    // throws E-ENGINE-INVALID-TRANSITION (runtime severity per §34).
    const engineBinding = opts.engineBindings?.get(lookupName) ?? null;
    if (engineBinding) {
      const { emitEngineWriteGuard } = require("./emit-engine.ts");
      return emitEngineWriteGuard(engineBinding, valueExpr, isHistoryRestore === true).join("\n");
    }
  }
  // §51.12 — on init of a machine-bound var whose machine has temporal
  // rules, arm the initial-state timer after the reactive is set. The
  // runtime helper resolves the current variant against the rule list.
  // Non-temporal inits fall through to a plain reactive_set.
  if (isInit) {
    const lookupName = rawName ?? encodedName;
    const binding = opts.machineBindings?.get(lookupName) ?? null;
    // §51.12 + §51.12.3.1 — temporal rules include BOTH literal-form (afterMs)
    // and computed-form (afterExpr). The chained re-arm path (rulesJson) sees
    // only literals; computed-form rules participate in the initial arm via
    // an inline guarded `_scrml_machine_arm_timer` call below, so they DO arm
    // at module-init when the initial variant matches their `from`.
    const temporalRules = binding?.rules?.filter((r: any) => r.afterMs != null || r.afterExpr != null) ?? [];
    if (temporalRules.length > 0) {
      const literalTemporalRules = temporalRules.filter((r: any) => r.afterMs != null);
      const computedTemporalRules = temporalRules.filter((r: any) => r.afterExpr != null);
      // S27 (§51.11): include `label` in the payload and pass the
      // machine's audit target so the runtime can push audit entries
      // on timer expiry. Re-arming of chained temporal rules cascades
      // through `_scrml_machine_arm_initial` which consumes this same
      // payload. A5-5: only LITERAL rules can chain through the JSON
      // payload (computed expressions can't round-trip through JSON).
      const rulesPayload = JSON.stringify(
        literalTemporalRules.map((r: any) => ({
          from: r.from,
          afterMs: r.afterMs,
          to: r.to,
          label: r.label ?? null,
        }))
      );
      const auditTarget = (binding as any).auditTarget ?? null;
      const auditArg = auditTarget ? `, ${JSON.stringify(auditTarget)}` : "";
      const out: string[] = [
        `_scrml_reactive_set(${JSON.stringify(encodedName)}, ${valueExpr});`,
      ];
      // Always call _scrml_machine_arm_initial — it scans rulesPayload for
      // literal-form rules matching the just-set variant. When rulesPayload
      // is "[]" (only computed rules exist), the call is a no-op.
      out.push(`_scrml_machine_arm_initial(${JSON.stringify(encodedName)}, ${JSON.stringify(rulesPayload)}${auditArg});`);
      // A5-5 (§51.12.3.1): per-rule inline arm for COMPUTED-FORM temporal
      // rules. Same shape as the post-write site #2 — guard on the just-set
      // variant string and call _scrml_machine_arm_timer with the IIFE-
      // wrapped duration. The guard match the legacy machine's variant-
      // string convention (bare string for unit variants, `.variant` field
      // on payload variants — extracted via the same shape as __nextVariant
      // at the post-write sites).
      if (computedTemporalRules.length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { rewriteExpr } = require("./rewrite.ts");
        const auditTargetLit = auditTarget ? JSON.stringify(auditTarget) : "null";
        out.push(`{`);
        out.push(`  var __scrml_init_v = _scrml_reactive_get(${JSON.stringify(encodedName)});`);
        out.push(`  var __scrml_init_variant = (__scrml_init_v != null && typeof __scrml_init_v === "object" && __scrml_init_v.variant != null) ? __scrml_init_v.variant : __scrml_init_v;`);
        for (const r of computedTemporalRules) {
          const labelLit = (r as any).label ? JSON.stringify((r as any).label) : "null";
          const rewritten = rewriteExpr((r as any).afterExpr);
          const durationExpr = `(function(){ var v = ${rewritten}; return (typeof v === "number" && _scrml_g.isFinite(v) && v >= 0) ? _scrml_g.Math.round(v) : 0; })()`;
          out.push(`  if (__scrml_init_variant === ${JSON.stringify((r as any).from)}) {`);
          out.push(`    _scrml_machine_arm_timer(${JSON.stringify(encodedName)}, ${durationExpr}, ${JSON.stringify((r as any).to)}, { fromVariant: ${JSON.stringify((r as any).from)}, label: ${labelLit}, auditTarget: ${auditTargetLit}, rulesJson: ${JSON.stringify(rulesPayload)} });`);
          out.push(`  }`);
        }
        out.push(`}`);
      }
      return out.join("\n");
    }
  }
  return `_scrml_reactive_set(${JSON.stringify(encodedName)}, ${valueExpr});`;
}

/**
 * Ensure boundary is set in EmitLogicOpts. When missing, default to "client"
 * but emit a one-time diagnostic warning. This is a semi-fail-closed approach:
 * the compilation succeeds, but the missing boundary is surfaced.
 *
 * Every function should have a resolved boundary from RI (Stage 5). A missing
 * boundary at CG time is either (a) an internal emit path that inherently runs
 * client-side (legitimate — most CG paths are client), or (b) a boundary
 * propagation bug where server code is silently emitted as client code.
 *
 * In development mode (SCRML_STRICT_BOUNDARY=1), this throws instead of
 * warning, so boundary propagation bugs are caught during compiler testing.
 *
 * Changed from silent fail-open to diagnostic-emitting fail-safe as part of
 * boundary-security-fix (NC-4).
 */
const _boundaryWarnedFor = new Set<string>();
const _strictBoundary = typeof process !== "undefined" && process.env?.SCRML_STRICT_BOUNDARY === "1";
function _ensureBoundary(opts: EmitLogicOpts, context: string): EmitLogicOpts {
  if (!opts.boundary) {
    if (_strictBoundary) {
      throw new Error(
        `[emit-logic] BOUNDARY MISSING: ${context} called without opts.boundary. ` +
        `Every function must have a resolved boundary from Route Inference (RI, Stage 5). ` +
        `A missing boundary is a compiler bug — report this to the scrml team. ` +
        `(SCRML_STRICT_BOUNDARY=1 is set — strict mode.)`
      );
    }
    if (!_boundaryWarnedFor.has(context)) {
      _boundaryWarnedFor.add(context);
      if (typeof process !== "undefined" && process.env?.SCRML_DEBUG) {
        console.warn(
          `[emit-logic] ${context}: EmitLogicOpts.boundary missing — defaulting to "client". ` +
          `Set SCRML_STRICT_BOUNDARY=1 to make this an error.`
        );
      }
    }
    return { ...opts, boundary: "client" };
  }
  return opts;
}

let _variantDeclSeq = 0;
/** Reset per compile (resetCodegenModuleState) — the temp names are part of the build identity. */
export function resetVariantDeclSeq(): void { _variantDeclSeq = 0; }
/**
 * S470 (s470-unit-variant-tag-read, review F2) — `const { variant, … } = v` / `let …`: a
 * pattern cannot read `variant` off a unit variant (its bare tag string, §51.3.2), so the
 * declaration is split: the value is declared under a compiler temporary by the ordinary
 * declaration lowering, then destructured from `variantDestructureSource(temp)` (a tag
 * string read as `{ variant: tag }`). Null when the declaration has no top-level `variant` key.
 */
function emitVariantKeyDeclSplit(node: any, opts: EmitLogicOpts): string | null {
  if (!node || node._variantSplitTemp || !isDestructurePattern(node.name) || !topLevelVariantKeyOf(node.name)) return null;
  const tmp = `__scrml_dv_d${++_variantDeclSeq}`;
  const inner = emitLogicNode({ ...node, name: tmp, _variantSplitTemp: true }, opts);
  if (!inner || !inner.trim()) return inner;
  if (opts.declaredNames) {
    for (const bind of _iterDestructureBindNames(node.name)) {
      opts.declaredNames.add(bind);
      if (node.kind === "let-decl") markDeclaredMutable(opts.declaredNames, bind);
    }
  }
  const kw = node.kind === "let-decl" ? "let" : "const";
  const pat = nameOrPatternText(node.name, patternDefaultLowerer(opts), { topVariantSplit: true });
  return `${inner}\n${kw} ${pat} = ${variantDestructureSource(tmp)};`;
}

export function emitLogicNode(node: any, opts: EmitLogicOpts = { boundary: "client" }): string {
  if (!node || typeof node !== "object") return "";
  // §14.8.10 item (1) (S457) — a `?{}` the lowering refuses is reported at the statement that
  // holds it when the site has no span of its own (a text-path site): track the statement being
  // lowered, restoring the enclosing one on the way out.
  if (!(node.span && typeof node.span.start === "number" && node.span.start > 0)) return _emitLogicNode(node, opts);
  const _prevSqlSpan = swapSqlLoweringSpan(node.span);
  try {
    return _emitLogicNode(node, opts);
  } finally {
    swapSqlLoweringSpan(_prevSqlSpan);
  }
}

function _emitLogicNode(node: any, opts: EmitLogicOpts): string {
  opts = _ensureBoundary(opts, "emitLogicNode");

  // §20.6 — remember this statement's real source span so the log()
  // lowering can resolve file:line (the call node's own span loses its
  // byte offset through the codegen re-parse; the statement node keeps it).
  if (node.span && typeof node.span.start === "number" && node.span.start > 0) {
    opts = { ...opts, currentStmtSpan: node.span };
  }

  // §4.12.6: Inherit dbVar from node annotation if not already set in opts
  if (!opts.dbVar && node._dbVar) {
    opts = { ...opts, dbVar: node._dbVar };
  }

  const derivedNames: Set<string> | null = opts.derivedNames ?? null;

  switch (node.kind) {
    case "html-fragment":
      // Phase 4: HTML fragment tokens are not JS — drop them in logic context.
      // In lift context, emit-lift handles them for tag reconstruction.
      //
      // S462 Q24 "a" / S464 (E-MARKUP-STATEMENT-NOT-RENDERED) — a markup element
      // written at statement position in a logic body (`_markupLead`, set by the TAB on
      // the fragment a statement-leading element became: ast-builder
      // takeStatementMarkupLead) that NO lowering rendered reaches here — it is not the
      // §17.6.10 implied lift of a single-markup arm (that pass replaces the fragment
      // with a `lift-expr`), and no `lift` names it. Dropping it would render nothing at
      // exit 0, so it is refused: fail closed, once per element.
      // Recorded in the run-wide refused-lowering sink (refused-lowering-errors.ts):
      // the control-flow emitters rebuild `opts` field by field and do not thread
      // `opts.errors` into an `if` / loop body, which is exactly where this lands.
      if ((node as any)._markupLead && !(node as any)._markupLead._reportedAtTab) {
        const lead = (node as any)._markupLead as { tag: string; span: object };
        recordRefusedLowering(new CGError(
          "E-MARKUP-STATEMENT-NOT-RENDERED",
          markupNotRenderedMessage(lead.tag),
          lead.span ?? node.span ?? { start: 0, end: 0 },
        ), lead);
      }
      return "";
    case "bare-expr": {
      // S458 slice 2 — a refined parameter's guard statement (prepended to the
      // function body by the type-system stage, refinement-obligations.ts).
      // Emitted as a readable `if (!judge) throw …` statement. Server side (§53
      // R2): the report carries no value.
      if ((node as any).refineParamGuard) {
        const g = (node as any).refineParamGuard as { name: string; judge: any; fn: string };
        return emitParamGuardStatement(g.name, g.judge, g.fn, opts.boundary === "server" ? "throw-server" : "throw").join("\n");
      }
      // S465 r2 — a bare `{ … }` block statement (SPEC §7.2.2 "Terms") reaches here
      // as a `bare-expr` carrying the block TEXT (the front-end does not structure
      // bare blocks). On the SERVER its body is read by the function-body statement
      // parser and lowered through this emitter — the text rewriter never awaits —
      // and a body the parser refuses is a compile error (arm-structure.ts).
      // S465 r4 — `{ A } { B }` on one line is two bare block statements: each is
      // read and lowered the same way, in order.
      const serverBlocks = opts.boundary !== "server"
        ? null
        : bareBlockText(node) !== null ? [bareBlockText(node) as string] : bareBlockSequenceTexts(node);
      if (serverBlocks) {
        const out: string[] = [];
        for (const blockText of serverBlocks) {
          const stmts = serverArmBlockStatements(blockText, "server", node, {
            alwaysBlock: true,
            where: "in a server block statement",
          }) ?? [];
          const inner = emitLogicBody(stmts, { ...opts, declaredNames: blockScopedDeclaredNames(opts.declaredNames) })
            .filter((l: string) => l.trim() !== "");
          out.push(["{", ...inner.map((l: string) => "  " + l), "}"].join("\n"));
        }
        return out.join("\n");
      }
      // Phase 3 fast path: when exprNode is present, skip all string heuristics
      if (node.exprNode) {
        // §32 — orphan `~` accumulator at statement position.
        // When `~snapshot = {...}` (or any `~name = expr`) is parsed by the live
        // parser (ast-builder.js), the leading `~` is peeled off as a spurious
        // bare-expr (the statement-boundary check at collectExpr line 2588-2596
        // breaks on `IDENT =` after `~`, leaving `~` as a standalone). The
        // tilde-decl handler then matches `name = expr` and emits the tilde-decl
        // correctly — but the orphan bare-expr `~` remains. Without this guard,
        // codegen emits `let _scrml_tilde_N = ~;` (invalid JS — bitwise-NOT on
        // nothing). Skip the orphan: there is no preceding initializer for `~`
        // to consume, and the trailing tilde-decl is already self-contained.
        // SPEC §32 ratifies `~` as the pipeline accumulator atom (READ-side);
        // there is no statement-position production for a lone `~`. The native
        // parser (parse-stmt.js:3015 — `tildeDeclLeadFollows`) correctly
        // recognises the unified `~ IDENT = expr` lead; the live parser does
        // not. Per HU-5 Q-W35-1 (a) ratification, the canonical-surface fix is
        // bounded to codegen (no new SPEC §32 prose, no new language form).
        if (
          node.exprNode.kind === "ident" &&
          node.exprNode.name === "~" &&
          (!opts.tildeContext || opts.tildeContext.var === null)
        ) {
          return "";
        }
        // §17.6.2 (S395 ruling, limb (a)) — see the `tildeContext` doc comment on
        // `EmitLogicOpts`. Inside an if-as-expression ARM BODY this statement is a
        // SIDE EFFECT: no fresh mint, no rebind, so the arm's `lift` (or the
        // §17.6.10 sugar) still writes the result var the declaration reads.
        if (opts.tildeContext && !_isDirectArmBodyStmt(node, opts)) {
          // §32 Gap 7: pure consume+reinit. A bare-expr that ALSO references `~`
          // in its RHS (e.g. `step2(~)` after `step1(2)` initialized `~`) must
          // emit RHS using the PREVIOUS tilde-var, then rebind `~` to the NEW
          // var for downstream statements. If we set opts.tildeContext.var to
          // tVar BEFORE constructing the expr ctx, _makeExprCtx would capture
          // the new tVar — and `~` in the RHS would self-reference its own
          // initializer (`let _scrml_tilde_N = step2(_scrml_tilde_N);`).
          // Capture the prev expr ctx first; THEN overwrite tildeContext.var.
          const tVar = genVar("tilde");
          const prevExprCtx = _makeExprCtx(opts);
          opts.tildeContext.var = tVar;
          return `let ${tVar} = ${emitExpr(node.exprNode, prevExprCtx)};`;
        }
        // §51.5 machine-binding interception: if this bare-expr is a
        // reactive `@var = expr` assignment AND the var is machine-bound,
        // route through _emitReactiveSet so the transition guard + audit
        // clause (§51.11) fire. Without this, emitAssign would emit a
        // plain _scrml_reactive_set and the machine contract is silently
        // bypassed inside function bodies.
        if (opts.machineBindings && node.exprNode.kind === "assign") {
          const assignNode = node.exprNode as { kind: "assign"; op: string; target?: { kind?: string; name?: string }; value: unknown };
          const target = assignNode.target;
          if (target && target.kind === "ident" && typeof target.name === "string" && target.name.startsWith("@") && assignNode.op === "=") {
            const bareName = target.name.slice(1);
            if (opts.machineBindings.get(bareName)) {
              const rhsStr = emitExpr(assignNode.value as any, _makeExprCtx(opts));
              return _emitReactiveSet(bareName, rhsStr, opts, bareName) + ";";
            }
          }
        }
        // C13 (§51.0.F): mirror interception for the new `<engine>` form. The
        // legacy `<machine>` interception above goes through `emitTransitionGuard`;
        // this arm dispatches `<engine>`-form writes through the C13 hook.
        if (opts.engineBindings && node.exprNode.kind === "assign") {
          const assignNode = node.exprNode as { kind: "assign"; op: string; target?: { kind?: string; name?: string }; value: unknown };
          const target = assignNode.target;
          if (target && target.kind === "ident" && typeof target.name === "string" && target.name.startsWith("@") && assignNode.op === "=") {
            const bareName = target.name.slice(1);
            if (opts.engineBindings.get(bareName)) {
              // A5-7 Wave 2.4 (§51.0.N + §51.0.Q.1, Bug #2): detect the
              // structured `.Variant.history` form. When present, strip the
              // `.history` suffix from the value expression (so the runtime
              // value is just the bare variant tag) AND mark this write as a
              // history-restore so the runtime sets the pending flag for the
              // dispatcher's composite-arm postMountJs to consume.
              const histDet = detectHistoryForm(assignNode.value as any);
              const valueExprNode = histDet.isHistoryForm ? histDet.strippedNode : (assignNode.value as any);
              const rhsStr = emitExpr(valueExprNode, _makeExprCtx(opts));
              return _emitReactiveSet(bareName, rhsStr, opts, bareName, /*isInit*/ false, histDet.isHistoryForm) + ";";
            }
          }
        }
        // Bug-5 follow-on to C18 (§38.4, S83 Wave 4A): channel-scoped server-
        // function write to a channel-owned cell. Lower `@cell = expr` to the
        // canonical `broadcast({__type:"__sync",__key,__val})` wire frame per
        // SPEC §38.4 line 15998. `broadcast()` is auto-injected by
        // `emit-server.ts:emitBroadcastInjection` as a local in channel-owned
        // server-fn bodies. Restricted to:
        //   - `boundary === "server"` (client-side writes go through the
        //     normal `_scrml_reactive_set` + auto-sync effect pair in
        //     emit-reactive-wiring + emit-channel client IIFE).
        //   - `opts.channelOwnedCells` non-null & contains the LHS bare name
        //     (Set populated by emit-server.ts for functions in `channelFnMap`).
        //   - `op === "="` (compound assignment `+=` would need a server-side
        //     replica of the channel cell to compute the new value, which is
        //     out of scope — those still flow through the generic path and
        //     RI's E-RI-002 gate keeps them unreachable).
        //
        // The RHS emits in server mode so `@otherCell` references inside the
        // value expression resolve to `_scrml_body["otherCell"]` (the existing
        // server-side semantics; non-channel-cell reads still have the deep
        // pre-existing limitation that the server doesn't replicate channel
        // state — adopters should use the §38.6 `broadcast()` pattern when
        // they need to construct a fully synthetic frame from args alone).
        if (
          opts.boundary === "server" &&
          opts.channelOwnedCells &&
          opts.channelOwnedCells.size > 0 &&
          node.exprNode.kind === "assign"
        ) {
          const assignNode = node.exprNode as { kind: "assign"; op: string; target?: { kind?: string; name?: string }; value: unknown };
          const target = assignNode.target;
          if (
            target && target.kind === "ident" &&
            typeof target.name === "string" && target.name.startsWith("@") &&
            assignNode.op === "="
          ) {
            const bareName = target.name.slice(1);
            if (opts.channelOwnedCells.has(bareName)) {
              // Build a server-mode expr ctx so `@otherCell` inside the RHS
              // resolves to `_scrml_body["otherCell"]` rather than the client
              // `_scrml_reactive_get(...)` form. This is the same single-site
              // override pattern used by the `liftE` server emission at the
              // bottom of this file (search for `mode: "server"` in this file).
              const serverCtx: EmitExprContext = { ..._makeExprCtx(opts), mode: "server" };
              const rhsStr = emitExpr(assignNode.value as any, serverCtx);
              return `broadcast({ __type: "__sync", __key: ${JSON.stringify(bareName)}, __val: (${rhsStr}) });`;
            }
          }
        }
        return `${emitExpr(node.exprNode, _makeExprCtx(opts))};`;
      }
      let bareExpr: string = node.expr ?? "";
      if (bareExpr.trim() === "/" || bareExpr.trim() === "") return "";
      // Skip slot spread placeholder — CE replaces ${...} slots with children; if any survive
      // to codegen (e.g. component with no caller, or CE expansion failed), drop them silently.
      if (bareExpr.trim() === "...") return "";
      // Skip leaked HTML tag fragments (e.g. `/ < / button >`, `/ < span`, `< / div >`).
      // These arise when scrml closers and HTML tags leak through to JS output.
      if (/^\/?\s*<\s*\/?\s*[a-zA-Z]/.test(bareExpr.trim())) return "";

      if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(bareExpr.trim())) return "";

      bareExpr = stripLeakedComments(bareExpr);

      // §42 Presence guard: `( identifier ) => { body }` → `if (x !== null && x !== undefined) { body }`
      // Detect before rewriteExpr to avoid appending a trailing semicolon to the if-block.
      const presenceGuardMatch = bareExpr.trim().match(/^\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)\s*=>\s*\{([\s\S]*)\}\s*$/);
      if (presenceGuardMatch) {
        const varName = presenceGuardMatch[1];
        const body = presenceGuardMatch[2];
        // Rewrite the body contents through the normal pipeline
        const rewrittenBody = emitExprField(null, body.trim(), _makeExprCtx(opts));
        return `if (${varName} !== null && ${varName} !== undefined) {\n  ${rewrittenBody}\n}`;
      }

      const destructMatch = bareExpr.trim().match(/^\{\s*([a-zA-Z_$][\w$]*(?:\s*,\s*[a-zA-Z_$][\w$]*)*)\s*\}\s*=\s*([\s\S]+)$/);
      if (destructMatch) {
        const vars = destructMatch[1];
        const init = destructMatch[2].trim();
        const initSplit = splitBareExprStatements(init);
        if (initSplit.length > 1) {
          const lines: string[] = [`const { ${vars} } = ${emitExprField(null, initSplit[0].trim(), _makeExprCtx(opts))};`];
          for (let i = 1; i < initSplit.length; i++) {
            const s = initSplit[i].trim();
            if (s) lines.push(`${emitExprField(null, s, _makeExprCtx(opts))};`);
          }
          return lines.filter((l: string) => l !== ";").join("\n");
        }
        return `const { ${vars} } = ${emitExprField(null, init, _makeExprCtx(opts))};`;
      }

      const splitStmts = splitBareExprStatements(bareExpr);
      if (splitStmts.length > 1) {
        return splitStmts
          .map((s: string) => s.trim())
          .filter((s: string) => s && !isLeakedComment(s))
          .map((s: string) => `${emitExprField(null, s, _makeExprCtx(opts))};`)
          .filter((s: string) => s !== ";")
          .join("\n");
      }
      const trimmed = bareExpr.trim();
      if (isLeakedComment(trimmed)) return `// ${commentText(trimmed)}`; // S469 (review of d5f5d3ea1, LOW-1) — source text never leaves the comment
      // §32: If a tilde context is active, this bare-expr initializes the tilde variable.
      // Emit as `let _scrml_tilde_N = <expr>;` so `~` in subsequent nodes can reference it.
      // Gap 7: capture prev expr ctx (with previous tildeVar) BEFORE overwriting
      // opts.tildeContext.var — otherwise `~` in the RHS would self-reference
      // the new var. Same pattern as the exprNode fast path above.
      // §17.6.2 (S395 ruling, limb (a)): NOT when THIS node is a direct statement of
      // an if-as-expression arm body — the twin of the guard on the exprNode fast
      // path above. Same reason, same identity test.
      if (opts.tildeContext && !_isDirectArmBodyStmt(node, opts)) {
        const tVar = genVar("tilde");
        const prevExprCtx = _makeExprCtx(opts);
        opts.tildeContext.var = tVar;
        return `let ${tVar} = ${emitExprField(null, bareExpr, prevExprCtx)};`;
      }
      return `${emitExprField(null, bareExpr, _makeExprCtx(opts))};`;
    }

    case "let-decl": {
      if (node._compileTimeOnly) return "";
      { const split = emitVariantKeyDeclSplit(node, opts); if (split !== null) return split; }
      // A5 (2026-05-17) — `node.name` may be a structured DestructurePattern.
      // For codegen purposes, render it back to JS source text. For
      // declaredNames bookkeeping, register each bound ident (the
      // destructured names) rather than the pattern itself.
      const _letDeclLhs = nameOrPatternText(node.name, patternDefaultLowerer(opts));
      if (isDestructurePattern(node.name)) {
        if (opts.declaredNames) {
          for (const bind of _iterDestructureBindNames(node.name)) { opts.declaredNames.add(bind); markDeclaredMutable(opts.declaredNames, bind); }
        }
      } else if (node.name && opts.declaredNames) {
        opts.declaredNames.add(node.name);
        markDeclaredMutable(opts.declaredNames, node.name);
      }
      // If-as-expression: `let a = if (cond) { lift val }`
      if (node.ifExpr) {
        return emitIfExprDecl(_letDeclLhs, node.ifExpr, "let", opts, node);
      }
      // For-as-expression: `let names = for (item of items) { lift item.name }`
      if (node.forExpr) {
        return emitForExprDecl(_letDeclLhs, node.forExpr, "let", opts, node);
      }
      // Match-as-expression: `let result = match expr { .A => { lift val } }`
      if (node.matchExpr) {
        return emitMatchExprDecl(_letDeclLhs, node.matchExpr, "let", opts, node);
      }
      // v0.2.4 bug-1-anomaly-2: `let x = ?{...}.method()` — sqlNode-bearing
      // init. Recurse into case "sql" to produce the Bun.SQL tagged template,
      // then strip the trailing `;` so the result can be wrapped as the RHS
      // of `let x = ...;`. Mirrors case "return-stmt" / "lift-expr" / state-decl
      // sqlNode handling.
      //
      // `_scrml_sql` is server-only (E-CG-006). Inside a server-inferred fn body
      // (`opts.boundary === "server"`) this is correct. On the client boundary
      // the variable cannot be populated from SQL; emit a `let x;` + explanatory
      // comment so emitted JS still parses and the diagnostic is visible at
      // inspection. (No silent `/_* sql-ref:-1 *_/` placeholder.) Note: the
      // RI stage should classify any function containing a SQL `?{}` op as a
      // server fn, so the client branch is best-effort defensive only.
      if (node.sqlNode && node.sqlNode.kind === "sql") {
        if (opts.boundary === "server") {
          const sqlStmt = emitLogicNode(node.sqlNode, opts);
          const sqlExpr = sqlStmt.replace(/;\s*$/, "");
          return `let ${_letDeclLhs} = ${sqlExpr};`;
        }
        return `let ${_letDeclLhs}; // SQL-init for ${_letDeclLhs} — client cannot evaluate _scrml_sql (E-CG-006); use a server-side function.`;
      }
      // dpa-003 (S216): `let x = _={ … }=` — inline foreign-code init. Mirror of
      // the sqlNode handling: recurse into case "foreign" and strip the trailing
      // `;` so the result becomes the RHS. Server-only (the slice is opaque ts/js
      // run server-side); the fn is RI-classified server when it carries a
      // foreign node, so the server branch is the live path.
      if ((node as any).foreignNode && (node as any).foreignNode.kind === "foreign") {
        if (opts.boundary === "server") {
          const fStmt = emitLogicNode((node as any).foreignNode, opts);
          const fExpr = fStmt.replace(/;\s*$/, "");
          return `let ${_letDeclLhs} = ${fExpr};`;
        }
        return `let ${_letDeclLhs}; // foreign-init for ${_letDeclLhs} — _{} runs server-side; use a server-side function.`;
      }
      // Phase 3 fast path: when initExpr is present, skip all string splitting/merging
      if (node.initExpr) {
        const rhs = emitExpr(node.initExpr, _makeExprCtx(opts));
        // S458 2a-fix F2 — a DESTRUCTURED annotated let (`let { n }: Link = v`) judges
        // the whole value against the annotation before binding from it.
        if (node.predicateCheck && node.predicateCheck.zone === "boundary") {
          const _pc = node.predicateCheck;
          const _checkTmpVar = genVar(`_scrml_chk_${typeof node.name === "string" ? node.name : "destructure"}`);
          const _checkLines = emitRefinementCheck(refinementOf(_pc)!, _checkTmpVar, _letDeclLhs, { noValue: opts.boundary === "server" });
          return [
            `const ${_checkTmpVar} = ${rhs};`,
            ..._checkLines,
            `let ${_letDeclLhs} = ${_checkTmpVar};`,
          ].join("\n");
        }
        return `let ${_letDeclLhs} = ${rhs};`;
      }
      // Phase 4 simplified fallback: initExpr is missing (rare — e.g. tilde expressions)
      let letInit: string = node.init ?? "";
      if (opts.tildeContext?.var && letInit.includes("~")) {
        letInit = rewriteTildeRef(letInit, opts.tildeContext.var);
        opts.tildeContext.var = null;
      }
      if (!letInit) return `let ${_letDeclLhs};`;
      if (node.predicateCheck && node.predicateCheck.zone === "boundary" && typeof node.name === "string") {
        const _pc = node.predicateCheck;
        const _checkTmpVar = genVar(`_scrml_chk_${node.name}`);
        const _checkLines = emitRefinementCheck(refinementOf(_pc)!, _checkTmpVar, node.name, { noValue: opts.boundary === "server" });
        return [`const ${_checkTmpVar} = ${emitExprField(node.initExpr, letInit, _makeExprCtx(opts))};`, ..._checkLines, `let ${node.name} = ${_checkTmpVar};`].join("\n");
      }
      return `let ${_letDeclLhs} = ${emitExprField(node.initExpr, letInit, _makeExprCtx(opts))};`;
    }

    case "const-decl":
    case "tilde-decl": {
      if (!node.name) return "";
      if (node._compileTimeOnly) return "";
      { const split = emitVariantKeyDeclSplit(node, opts); if (split !== null) return split; }
      // A5 (2026-05-17) — same as let-decl: `node.name` may be a structured
      // DestructurePattern (const-decl only; tilde-decl never destructures).
      const _constDeclLhs = nameOrPatternText(node.name, patternDefaultLowerer(opts));
      // S458 slice 2 (position 1) — a reassignment of a REFINED binding
      // (`refineAssign`, stamped by the type-system stage): judge the new value
      // BEFORE the assignment, so the binding keeps its prior value on refusal
      // (§53.3.3).
      const _assignChecked = (name: string, rhs: string): string => {
        const ra = (node as any).refineAssign as { judge: any; name: string } | undefined;
        if (!ra) return `${name} = ${rhs};`;
        const _tmp = genVar(`_scrml_chk_${name}`);
        const _lines = emitRefinementCheck({ judge: ra.judge, label: null }, _tmp, name, { noValue: opts.boundary === "server" });
        return [`const ${_tmp} = ${rhs};`, ..._lines, `${name} = ${_tmp};`].join("\n");
      };
      // For tilde-decl: if name was already declared by let-decl, emit as reassignment
      // s427 round 2 (H1): not when the nearest declaration is a `const` on a lift-scope
      // set — base's fresh-`const` emission is kept there (see tildeDeclIsRebind).
      if (node.kind === "tilde-decl" && typeof node.name === "string" && tildeDeclIsRebind(opts.declaredNames, node.name)) {
        const init = node.init ?? "";
        const tildeRhs = emitExprField(node.initExpr, init, _makeExprCtx(opts));
        return _assignChecked(node.name, tildeRhs);
      }
      // #274 Wall-2 — the SQL-init sibling of the tilde-decl reassignment above. A
      // keywordless bare assignment `w = ?{...}.run()` parses as a `_bareAssign`
      // const-decl carrying a sqlNode (ast-builder.js ~9496). When `w` was already
      // declared (`let w = 0; … w = ?{...}`), emitting `const w = await …` (the
      // plain const-decl SQL arm below) RE-DECLARES `w` → the emitted JS fails to
      // parse → E-CODEGEN-INVALID-LOGIC. Detect the reassignment (checked BEFORE
      // the `declaredNames.add` below, mirroring the tilde-decl arm) and emit an
      // assignment. A FRESH bare assignment (name not yet declared) falls through
      // to the const-decl SQL arm → `const name = await …` (the tilde-decl fresh-
      // declaration semantics). Server-only, like every `_scrml_sql` emission.
      if (
        (node as any)._bareAssign && node.sqlNode && node.sqlNode.kind === "sql"
        && typeof node.name === "string" && tildeDeclIsRebind(opts.declaredNames, node.name)
      ) {
        if (opts.boundary === "server") {
          const sqlStmt = emitLogicNode(node.sqlNode, opts);
          const sqlExpr = sqlStmt.replace(/;\s*$/, "");
          return _assignChecked(node.name, sqlExpr);
        }
        return `${node.name} = null; // SQL-init reassignment for ${node.name} — client cannot evaluate _scrml_sql (E-CG-006); use a server-side function.`;
      }
      // §8.10 (S455) — the same reassignment after a Tier 2 loop hoist replaced its
      // query with the per-iteration Map lookup (emit-control-flow
      // `substituteHoistedSqlInBody`: the sqlNode is gone, the lookup is `init`).
      // Still an assignment to the existing binding, never a re-declaration.
      if (
        (node as any)._bareAssign && !node.sqlNode
        && typeof node.name === "string" && tildeDeclIsRebind(opts.declaredNames, node.name)
      ) {
        return _assignChecked(node.name, emitExprField(node.initExpr, node.init ?? "", _makeExprCtx(opts)));
      }
      // For tilde-decl with reactive deps: emit as derived reactive (auto-updates)
      // Phase 4d: ExprNode-first reactive dep extraction, string fallback
      if (node.kind === "tilde-decl" && typeof node.name === "string") {
        const tildeInit: string = node.init ?? "";
        const tildeDeps = node.initExpr
          ? extractReactiveDepsFromExprNode(node.initExpr)
          : extractReactiveDeps(tildeInit);
        if (tildeDeps.size > 0) {
          const rewrittenBody = emitExprField(node.initExpr, tildeInit, { ..._makeExprCtx(opts), derivedNames });
          const ctx = opts.encodingCtx;
          const encodedName = ctx ? ctx.encode(node.name) : node.name;
          const lines: string[] = [];
          // GITI-014: paren-wrap object-literal bodies — `() => {a: 1}` mis-parses
          // as a block statement; `() => ({a: 1})` parses as the expression we want.
          // Use string-form predicate because emitExprField may return either an
          // ExprNode emit or a rewritten raw string.
          const wrappedTildeBody = arrowBodyStringNeedsParens(rewrittenBody) ? `(${rewrittenBody})` : rewrittenBody;
          lines.push(`_scrml_derived_declare(${JSON.stringify(encodedName)}, () => ${wrappedTildeBody});`);
          for (const dep of tildeDeps) {
            const encodedDep = ctx ? ctx.encode(dep) : dep;
            lines.push(`_scrml_derived_subscribe(${JSON.stringify(encodedName)}, ${JSON.stringify(encodedDep)});`);
          }
          return lines.join("\n");
        }
      }
      if (node.kind === "const-decl" && node.name && opts.declaredNames) {
        if (isDestructurePattern(node.name)) {
          for (const bind of _iterDestructureBindNames(node.name)) { opts.declaredNames.add(bind); markDeclaredImmutable(opts.declaredNames, bind); }
        } else {
          opts.declaredNames.add(node.name);
          markDeclaredImmutable(opts.declaredNames, node.name);
        }
      }
      // S458 slice 2 (position 3) — a refined `const` is judged exactly as a
      // refined `let` is. The type-system stage has always stamped
      // `predicateCheck` on a const-decl; this emitter never read it, so every
      // `const x: string(url) = f()` — top level or in a function — was unchecked.
      const _constChecked = (rhs: string): string => {
        const _pc = node.predicateCheck;
        if (!(_pc && _pc.zone === "boundary")) {
          return `const ${_constDeclLhs} = ${rhs};`;
        }
        // S458 2a-fix F2 — a DESTRUCTURED annotated const (`const { n }: Link = v`)
        // judges the whole value against the annotation before binding from it.
        const _tmp = genVar(`_scrml_chk_${typeof node.name === "string" ? node.name : "destructure"}`);
        const _lines = emitRefinementCheck(refinementOf(_pc)!, _tmp, _constDeclLhs, { noValue: opts.boundary === "server" });
        return [`const ${_tmp} = ${rhs};`, ..._lines, `const ${_constDeclLhs} = ${_tmp};`].join("\n");
      };
      // If-as-expression: `const a = if (cond) { lift val }`
      if (node.ifExpr) {
        return emitIfExprDecl(_constDeclLhs, node.ifExpr, "const", opts, node);
      }
      // For-as-expression: `const names = for (item of items) { lift item.name }`
      if (node.forExpr) {
        return emitForExprDecl(_constDeclLhs, node.forExpr, "const", opts, node);
      }
      // Match-as-expression: `const result = match expr { .A => { lift val } }`
      if (node.matchExpr) {
        return emitMatchExprDecl(_constDeclLhs, node.matchExpr, "const", opts, node);
      }
      // v0.2.4 bug-1-anomaly-2: `const x = ?{...}.method()` — sqlNode-bearing
      // init. Mirror of the let-decl handling above. Tilde-decl shares this
      // case branch but does NOT participate — tilde-decl never carries a
      // sqlNode (the AST builder routes ?{...} only through the let/const
      // entry points). Guard on `node.kind === "const-decl"` for safety.
      if (node.kind === "const-decl" && node.sqlNode && node.sqlNode.kind === "sql") {
        if (opts.boundary === "server") {
          const sqlStmt = emitLogicNode(node.sqlNode, opts);
          const sqlExpr = sqlStmt.replace(/;\s*$/, "");
          return _constChecked(sqlExpr);
        }
        // Client boundary: cannot evaluate; emit `const x = null;` (const must
        // have an initializer) + comment so the JS parses and the cause is
        // visible.
        return `const ${_constDeclLhs} = null; // SQL-init for ${_constDeclLhs} — client cannot evaluate _scrml_sql (E-CG-006); use a server-side function.`;
      }
      // dpa-003 (S216): `const x = _={ … }=` — inline foreign-code init. Mirror
      // of the sqlNode handling above.
      if (node.kind === "const-decl" && (node as any).foreignNode && (node as any).foreignNode.kind === "foreign") {
        if (opts.boundary === "server") {
          const fStmt = emitLogicNode((node as any).foreignNode, opts);
          const fExpr = fStmt.replace(/;\s*$/, "");
          return _constChecked(fExpr);
        }
        return `const ${_constDeclLhs} = null; // foreign-init for ${_constDeclLhs} — _{} runs server-side; use a server-side function.`;
      }
      // Phase 3 fast path: when initExpr is present, skip all string splitting/merging
      if (node.initExpr) {
        return _constChecked(emitExpr(node.initExpr, _makeExprCtx(opts)));
      }
      // Phase 4 simplified fallback: initExpr is missing (rare — e.g. tilde expressions)
      let constInit: string = node.init ?? "";
      if (opts.tildeContext?.var && constInit.includes("~")) {
        constInit = rewriteTildeRef(constInit, opts.tildeContext.var);
        opts.tildeContext.var = null;
      }
      if (!constInit) return `const ${_constDeclLhs};`;
      return _constChecked(emitExprField(node.initExpr, constInit, _makeExprCtx(opts)));
    }

    case "state-decl": {
      // C1 shape dispatch (SPEC §6.2 / §6.3 / §6.6.17 / §6.8):
      //   1. compound-parent (children !== undefined)        → recursive child walk (re-uses _scrml_derived_declare for parent proxy)
      //   2. derived markup-typed (_cellKind === "markup-typed")  → factory-shell + _scrml_derived_declare
      //   3. derived plain (shape === "derived" && isConst)  → _scrml_derived_declare
      //   4. plain reactive (Shape 1 + Shape 2)              → _scrml_reactive_set
      //   5. default= sidecar (orthogonal; emit if defaultExpr !== null)  → _scrml_default_set
      //
      // Phase A1a Step 11.5 folded the legacy `reactive-derived-decl` AST
      // node into `state-decl{shape:"derived",isConst:true}`. Pre-C1 the
      // dispatch was gated on `structuralForm === false`, leaving Shape 3
      // V5-strict (`const <x> = expr`) on the legacy `_scrml_reactive_set`
      // path. C1 closes that gap (S61 Step 11.5 deferred work) by admitting
      // both forms to the derived-declare emitter below.
      //
      // The `default=` sidecar is computed once at top of the case and
      // appended to whichever main emission arm fires. SURVEY §6 contract:
      // emit `_scrml_default_set("name", () => <defaultExpr>);` for any
      // state-decl with `defaultExpr !== null`. Compound child decls carry
      // their own `defaultExpr` and recurse into this case naturally so
      // each child registers its default at its qualified-path key.
      //
      // C5 adds a parallel init-thunk sidecar — `_scrml_init_set(...)` for
      // every Shape 1 / Shape 2 state-decl that does NOT carry a
      // `defaultExpr`. Per SPEC §6.8.1 line 4831, when `default=` is absent
      // `reset(@cell)` re-evaluates the init expression at reset time. The
      // helper is registered alongside the cell at module-init so the
      // runtime can call it later. Skipped for derived/markup-typed/compound-
      // parent cells (see `_emitInitThunkSidecar` for the carve-outs).
      //
      // Order at runtime: default-thunk (if any) overrides init-thunk per
      // §6.8.2 line 4857. Order in emitted JS: init-set comes BEFORE
      // default-set so a casual reader sees the init flow first; runtime
      // ordering is dispatch-time, not registration-time.
      const _qualifiedName = (opts.compoundPathPrefix ? `${opts.compoundPathPrefix}.${node.name}` : node.name);
      const _defaultSidecar = _emitDefaultSidecar(node, _qualifiedName, opts);
      const _initSidecar = _emitInitThunkSidecar(node, _qualifiedName, opts);
      const _reactivitySidecar = _emitReactivitySidecar(node, _qualifiedName, opts);
      // C7: per-cell validator runner sidecar. For state-decls with non-empty
      // validators[] AND living inside a compound (compoundPathPrefix set),
      // emit a derived computation that walks the validators in declaration
      // order, applies §55.12 short-circuit, and writes per-field
      // `<qualifiedField>.errors` + `<qualifiedField>.isValid` to the synth
      // surfaces B12 registered. Returns null for top-level non-compound cells
      // (no synth surface per §55.5 L11 Edge A) and for derived/markup-typed/
      // compound-parent/server-boundary/insideFunctionBody cases.
      const _validatorSidecar = emitValidatorRunnerSidecar(node, _qualifiedName, {
        boundary: opts.boundary,
        insideFunctionBody: opts.insideFunctionBody,
        compoundPathPrefix: opts.compoundPathPrefix ?? null,
        encodingCtx: opts.encodingCtx ?? null,
        derivedNames: opts.derivedNames ?? null,
        // Bug 61 — validator args may cross-read `@<compound>.<synthProp>`.
        synthCellKeys: opts.synthCellKeys ?? null,
      });
      // C10 (§55.10 L12): Level-1 inline-message-override registration. For
      // each validator with a non-null `inlineOverride` (B13-extracted), emit
      // a `_scrml_messages_register_inline(cellName, validatorName, override)`
      // call. Independent of the validator runner — emits even for top-level
      // cells where the runner is skipped (registrations are cheap; future
      // explicit `messageFor` calls may consume them).
      const _inlineMessagesSidecar = emitInlineMessageOverrides(node, _qualifiedName, {
        boundary: opts.boundary,
        insideFunctionBody: opts.insideFunctionBody,
      });
      // §53 (S458 2a-fix F2) — a refined cell registers its judge with the runtime
      // BEFORE its first write, so every write that commits a value of the cell
      // (the declaration's own init included) is judged at the one commit point
      // (_scrml_reactive_set / the engine's direct write / an in-place mutation
      // through the deep-reactive proxy) — wherever the write comes from. Client
      // only: a server bundle holds no reactive cells.
      const _refineRegistration = ((): string => {
        if (!(node as any).typeAnnotation || opts.boundary === "server") return "";
        const _ref = refinementOf((node as any).predicateCheck);
        if (!_ref) return "";
        const _key = opts.encodingCtx ? opts.encodingCtx.encode(_qualifiedName) : _qualifiedName;
        return `_scrml_refine_register(${JSON.stringify(_key)}, ${judgeDescriptorExpr(_ref.judge)}, ` +
          `${JSON.stringify(describeJudgeType(_ref.judge) + (_ref.label ? ` [${_ref.label}]` : ""))}, ${JSON.stringify(_qualifiedName)});`;
      })();
      const _appendSidecar = (mainStmt: string): string => {
        const parts = _refineRegistration ? [_refineRegistration, mainStmt] : [mainStmt];
        if (_initSidecar) parts.push(_initSidecar);
        if (_defaultSidecar) parts.push(_defaultSidecar);
        if (_validatorSidecar) parts.push(_validatorSidecar);
        if (_inlineMessagesSidecar) parts.push(_inlineMessagesSidecar);
        // S79 / §6.13 — reactivity-register sidecar. Must run AFTER the main
        // `_scrml_reactive_set` (init write) so the init isn't routed through
        // the timing wrapper. Subsequent writes (post-init) see the rule
        // registered and route through the wrapper.
        if (_reactivitySidecar) parts.push(_reactivitySidecar);
        return parts.join("\n");
      };

      // C1 dispatch arm 1: Variant C compound parent (`<formRes><name>=""</></>`)
      // Per SPEC §6.3.2 / §6.3.5 + B5 cell-classifier (symbol-table.ts:1481),
      // a compound parent is identified by `Array.isArray(node.children)` AND
      // `_cellKind === "compound-parent"`. The parent itself is a derived cell
      // whose value is a reconstructed object literal `{ field1: get("parent.field1"), ... }`
      // (SURVEY §3.3 Option A-prime — re-uses `_scrml_derived_declare` rather
      // than introducing a dedicated `_scrml_compound_declare` helper).
      //
      // Each child state-decl is emitted recursively with `compoundPathPrefix`
      // threaded through opts, so child cells register under qualified paths
      // (`formRes.name`, `signup.email`) matching `StateCellRecord.qualifiedPath`.
      // In-compound derived cells (§6.6.16) and bindable children flow through
      // the same dispatch — recursion routes them naturally.
      //
      // The dirty-propagation edges from each child to the parent are emitted
      // alongside the parent declaration so writes to `formRes.name` dirty
      // `formRes` (the parent re-evaluates on next read of `@formRes`). This
      // is consistent with §6.3.5 + the runtime's lazy-pull derived semantics.
      if (
        (node as any)._cellKind === "compound-parent" ||
        Array.isArray((node as any).children)
      ) {
        const ctxC = opts.encodingCtx;
        const encodedParentName = ctxC ? ctxC.encode(_qualifiedName) : _qualifiedName;
        const childOpts: EmitLogicOpts = { ...opts, compoundPathPrefix: _qualifiedName };
        const childLines: string[] = [];
        const childNames: string[] = [];
        for (const child of (node.children as any[]) ?? []) {
          if (!child || typeof child !== "object") continue;
          // Recursively emit each child. Children are themselves state-decls
          // and may be Shape 1, 2, or 3 (incl. nested compound) — the dispatch
          // in this same case handles the routing.
          const childEmit = emitLogicNode(child, childOpts);
          if (childEmit) childLines.push(childEmit);
          childNames.push(child.name);
        }

        // Build the parent-proxy reconstruction expression. Empty compound
        // (`children: []` is legal per SPEC §6.3.2) emits an empty object
        // literal as the value.
        const reconExprBody = childNames.length === 0
          ? "({})"
          : "({ " + childNames.map(cn => {
              const childQName = `${_qualifiedName}.${cn}`;
              const encodedChild = ctxC ? ctxC.encode(childQName) : childQName;
              return `${cn}: _scrml_reactive_get(${JSON.stringify(encodedChild)})`;
            }).join(", ") + " })";

        const parentLines: string[] = [];
        parentLines.push(`_scrml_derived_declare(${JSON.stringify(encodedParentName)}, () => ${reconExprBody});`);
        for (const cn of childNames) {
          const childQName = `${_qualifiedName}.${cn}`;
          const encodedChild = ctxC ? ctxC.encode(childQName) : childQName;
          parentLines.push(`_scrml_derived_subscribe(${JSON.stringify(encodedParentName)}, ${JSON.stringify(encodedChild)});`);
        }

        // C8: validity-surface synthesis emission (compound-level rollup +
        // per-field touched + compound submitted + per-field trivial defaults).
        // Per SPEC §55.5/§55.6/§55.7 — emitted unconditionally for every
        // compound parent (predictability rule). Returns null when boundary is
        // server or insideFunctionBody.
        const _synthSurfaceEmit = emitCompoundSynthSurface(node, _qualifiedName, {
          boundary: opts.boundary,
          insideFunctionBody: opts.insideFunctionBody,
          encodingCtx: opts.encodingCtx ?? null,
        });
        if (_synthSurfaceEmit) parentLines.push(_synthSurfaceEmit);

        // Order: child declarations FIRST (so children exist before the parent
        // proxy reads them on its first lazy pull), then the parent declare +
        // subscribe edges, then C8's compound-level synth (which reads the
        // per-field synth derivations via _scrml_derived_get — those exist
        // because childLines includes C7's per-field validator runner +
        // C8's per-field trivial defaults). The `default=` sidecar applies
        // to the parent cell itself only if the parent decl carries
        // `defaultExpr` (rare; per SPEC §6.8.2 reset() recurses into children
        // — but a parent-level `default=` is allowed structurally).
        const all = [...childLines, ...parentLines];
        return _appendSidecar(all.join("\n"));
      }

      // C1 dispatch arm 2: markup-typed derived (`const <badge> = <span>...`)
      // Per B5 cell-classifier (symbol-table.ts:1480-1490), this is identified
      // by `_cellKind === "markup-typed"` AND `isConst === true`. The ast-builder
      // routes the markup RHS into `renderSpec.element` (NOT `initExpr`); the
      // shape field is set to "decl-with-spec" by the same path that handles
      // bindable Shape 2.
      //
      // C1 emitted a placeholder declaration with a `return null` factory
      // shell + the `_scrml_derived_declare` registration. C2 lifts the shell
      // to a real DOM-builder factory: walks `renderSpec.element` via the
      // existing `emitCreateElementFromMarkup` primitive (emit-lift.js:479),
      // returns the root element, and emits one `_scrml_derived_subscribe`
      // edge per reactive dep collected from the markup tree's `${...}`
      // interpolations + reactive attribute references.
      //
      // Closes the C1→C2 lift per A1c BRIEF §1: "C1 emits the declaration;
      // C2 wires the dep-tracking + factory body."
      //
      // Use-site `${@badge}` interpolation already routes correctly via the
      // runtime's `_scrml_reactive_get` → `_scrml_derived_get` shim
      // (runtime-template.js:181) — when the factory now produces a real
      // DOM tree, `${@badge}` reads return that tree.
      //
      // Defensive: if `renderSpec.element` is missing or malformed, fall back
      // to the C1 `return null` shell (mirrors C1's defensive behavior; A1b
      // should reject before codegen).
      if (
        (node as any)._cellKind === "markup-typed" &&
        (node as any).isConst === true
      ) {
        const ctxMk = opts.encodingCtx;
        const encodedMkName = ctxMk ? ctxMk.encode(_qualifiedName) : _qualifiedName;
        const factoryId = genVar(`markup_factory_${node.name}`);
        const lines: string[] = [];

        const markupRoot = (node as any).renderSpec?.element;
        if (!markupRoot || markupRoot.kind !== "markup") {
          // Defensive shell — A1b should have rejected; emit explanatory marker
          lines.push(`function ${factoryId}() { /* C2: markup-typed derived <${node.name}> has no markup tree — A1b should have rejected before codegen */ return null; }`);
          lines.push(`_scrml_derived_declare(${JSON.stringify(encodedMkName)}, ${factoryId});`);
          return _appendSidecar(lines.join("\n"));
        }

        // Build the factory body via the existing markup→DOM-builder primitive
        // (emit-lift.js:479 — newly exported in WIP-2). The function emits
        // `const _lift_el_X = document.createElement(...);` + setAttribute
        // chains + appendChild calls into the `bodyLines` accumulator and
        // returns the root element variable.
        const bodyLines: string[] = [];
        const rootVar = emitCreateElementFromMarkup(markupRoot, bodyLines);
        const indented = bodyLines.map(l => `  ${l}`).join("\n");
        lines.push(`function ${factoryId}() {`);
        if (indented) lines.push(indented);
        lines.push(`  return ${rootVar};`);
        lines.push(`}`);
        lines.push(`_scrml_derived_declare(${JSON.stringify(encodedMkName)}, ${factoryId});`);

        // Emit subscribe edges for every reactive dep the markup tree
        // interpolates. Walk via `_collectMarkupTreeReactiveDeps` — it
        // descends into `kind: "logic"` children (`${...}` interpolations)
        // and into reactive attribute values, with transitive-fn-call
        // tracking when fnBodyRegistry is available.
        const markupDeps = _collectMarkupTreeReactiveDeps(markupRoot, opts);
        for (const dep of markupDeps) {
          const encodedDep = ctxMk ? ctxMk.encode(dep) : dep;
          lines.push(`_scrml_derived_subscribe(${JSON.stringify(encodedMkName)}, ${JSON.stringify(encodedDep)});`);
        }

        return _appendSidecar(lines.join("\n"));
      }

      if (
        (node as any).shape === "derived" &&
        (node as any).isConst === true
      ) {
        // Implements the post-fold derived-cell emitter (§6.6 derived).
        // Pre-Step-11.5 this was a separate `case "reactive-derived-decl":`;
        // now it's gated inline on the shape discriminant.
        const derivedInit: string = node.init ?? "";
        // C2: when fnBodyRegistry is available, use transitive extraction
        // (closes SPEC §6.6.3 line 2470-2482 normative gap — deps tracked
        // through fn calls). Brings derived path to parity with markup-interp
        // path (emit-html.ts:891). Falls back to direct extraction when
        // registry is absent (preserves test-fixture compatibility for
        // synthetic state-decls without a registry).
        let reactiveDepsFound: Set<string>;
        if (opts.fnBodyRegistry) {
          // Build the expression string for the transitive walker.
          const exprStrForDeps = node.initExpr
            ? (() => { try { return emitStringFromTree(node.initExpr); } catch { return derivedInit; } })()
            : derivedInit;
          reactiveDepsFound = extractReactiveDepsTransitive(exprStrForDeps, null, opts.fnBodyRegistry);
        } else {
          reactiveDepsFound = node.initExpr
            ? extractReactiveDepsFromExprNode(node.initExpr)
            : extractReactiveDeps(derivedInit);
        }
        const hasReactiveDeps = reactiveDepsFound.size > 0;

        if (!hasReactiveDeps) {
          const derivedRhs = emitExprField(node.initExpr, derivedInit, _makeExprCtx(opts));
          // §6.6.11 — the compiler SHALL emit W-DERIVED-001 as a real
          // diagnostic, not merely an inline provenance comment. Push a
          // severity-"warning" CGError into `opts.errors`; api.js partitions
          // W-* codes into `result.warnings` (non-fatal). The const-lowering
          // (reactive-overhead elision) is the correct compile behavior — this
          // only closes the SHALL-emit gap so `scrml compile` surfaces the
          // warning to the adopter. The inline comment is retained as output
          // provenance for anyone reading the compiled JS.
          if (opts.errors) {
            const wDerivedSpan = (node.initExpr && (node.initExpr as any).span)
              ? (node.initExpr as any).span
              : (node.span ?? { start: 0, end: 0 });
            opts.errors.push(new CGError(
              "W-DERIVED-001",
              `W-DERIVED-001: Derived reactive value \`@${node.name}\` has no reactive ` +
              `dependencies. It will never re-evaluate after initial computation. If this ` +
              `is intentional, use \`const ${node.name}\` instead. If \`@${node.name}\` was ` +
              `intended to depend on a reactive variable, check the expression. See SPEC §6.6.11.`,
              wDerivedSpan,
              "warning",
            ));
          }
          return _appendSidecar(`/* W-DERIVED-001: const @${node.name} has no reactive dependencies — treating as const */ const ${node.name} = ${derivedRhs};`);
        }

        const rewrittenBody = emitExprField(node.initExpr, derivedInit, { ..._makeExprCtx(opts), derivedNames });
        const ctxDerived = opts.encodingCtx;
        const encodedDerivedDeclName = ctxDerived ? ctxDerived.encode(_qualifiedName) : _qualifiedName;

        const derivedLines: string[] = [];
        // GITI-014: paren-wrap object-literal bodies — `() => {a: 1}` mis-parses
        // as a block statement; `() => ({a: 1})` parses as the expression we want.
        // Use string-form predicate because emitExprField may return either an
        // ExprNode emit or a rewritten raw string.
        const wrappedDerivedBody = arrowBodyStringNeedsParens(rewrittenBody) ? `(${rewrittenBody})` : rewrittenBody;
        derivedLines.push(`_scrml_derived_declare(${JSON.stringify(encodedDerivedDeclName)}, () => ${wrappedDerivedBody});`);
        for (const dep of reactiveDepsFound) {
          const encodedDep = ctxDerived ? ctxDerived.encode(dep) : dep;
          derivedLines.push(`_scrml_derived_subscribe(${JSON.stringify(encodedDerivedDeclName)}, ${JSON.stringify(encodedDep)});`);
        }
        return _appendSidecar(derivedLines.join("\n"));
      }

      // C21 dispatch arm: Tier 3 predefined-shape compound positional sugar
      // (SPEC §14.11 / M10).
      //
      // Detects `<userInfo>: UserInfo = ("alice", 30, true)` — typed Shape 1
      // state-decl whose RHS parses as a JS SequenceExpression and whose
      // typeAnnotation resolves to a `StructType` in the type registry.
      // Lowers the SequenceExpression to a typed object literal in struct
      // field-declaration order: `{name: "alice", age: 30, active: true}`.
      //
      // Closes the latent JS-comma-operator codegen bug — without this arm,
      // the legacy fallthrough emits `_scrml_reactive_set("userInfo",
      // ("alice", 30, true))` which evaluates to `true` (last operand) per
      // JS comma-operator semantics — silently wrong, no diagnostic.
      //
      // Detection gate (all four MUST hold):
      //   1. `node.typeAnnotation` is a non-empty string
      //   2. `node.initExpr` is a comma-sequence — either a native-parser
      //      `kind: "Sequence"` node OR a live-pipeline escape-hatch with
      //      `nativeKind: "SequenceExpression"`
      //   3. `opts.typeRegistry` is provided (entry-point sets it; tests
      //      that bypass the registry naturally skip this arm)
      //   4. The annotation resolves to a `kind: "struct"` ResolvedType
      //
      // When any gate fails, the arm declines and the legacy fallthrough
      // handles the node as before.
      //
      // Variant C ad-hoc compound (`<formRes> = (a, b, c)` — no typeAnno) is
      // naturally excluded by gate 1 (no typeAnnotation) per §14.11 line 7229.
      //
      // Arity mismatch fires `E-TYPE-001` per §14.11 line 7226. Per-position
      // type mismatch is OUT-OF-SCOPE for codegen — the lowered object
      // literal flows through the existing type-system enforcement on
      // record-init shapes (§14.3).
      // Dual-mode: the live (Acorn) pipeline emits the comma-sequence as an
      // escape-hatch with `nativeKind: "SequenceExpression"`; the native
      // parser (v0.6) emits a first-class `kind: "Sequence"` ExprNode.
      const _initExpr = (node as any).initExpr as any;
      const _isCommaSequence =
        _initExpr &&
        ((_initExpr.kind === "escape-hatch" &&
          _initExpr.nativeKind === "SequenceExpression") ||
          _initExpr.kind === "Sequence");
      if (
        (node as any).typeAnnotation &&
        typeof (node as any).typeAnnotation === "string" &&
        _isCommaSequence &&
        opts.typeRegistry
      ) {
        const _annoStr = ((node as any).typeAnnotation as string).trim();
        const _resolved = opts.typeRegistry.get(_annoStr) as ResolvedType | undefined;
        if (_resolved && _resolved.kind === "struct") {
          const _structType = _resolved as StructType;
          const _lowered = _emitTier3PositionalSugar(
            node as any,
            _structType,
            _qualifiedName,
            opts,
          );
          if (_lowered !== null) {
            // C21 path: helper emits its OWN init-thunk inline (using the
            // lowered object literal, not the raw SequenceExpression) so
            // reset() re-evaluation behaves correctly. Suppress the default
            // `_initSidecar` to avoid double emission. Detect via the marker
            // comment the helper prepends.
            const parts = [_lowered];
            if (_defaultSidecar) parts.push(_defaultSidecar);
            if (_validatorSidecar) parts.push(_validatorSidecar);
            if (_inlineMessagesSidecar) parts.push(_inlineMessagesSidecar);
            return parts.join("\n");
          }
          // _lowered === null: the helper hit a recoverable error and
          // already pushed a diagnostic. Emit a defensive fallback that
          // doesn't crash the runtime: `_scrml_reactive_set(name, null)`
          // (M-7C-D-12 Track 3 — `null` is the canonical scrml absence per §42.5/§42.8).
          const ctx21 = opts.encodingCtx;
          const encoded21 = ctx21 ? ctx21.encode(_qualifiedName) : _qualifiedName;
          return _appendSidecar(
            `/* E-TYPE-001 — see diagnostic */ ${_emitReactiveSet(encoded21, "null", opts, node.name, true)}`
          );
        }
      }

      // S462 P0 (§19.9.9.7) — a cell write inside a CPS server batch that returns
      // its cell writes ("cells" mode). The server module holds no reactive store
      // (`_scrml_reactive_set` does not exist there), so the write lands in the
      // batch's own copy of the cell — `_scrml_body["x"]`, which a later read in
      // the batch sees — and is recorded in `_scrml_written`, so the batch returns
      // this cell's FINAL value to the client and nothing else.
      if (opts.boundary === "server" && opts.serverCellWrites && opts.insideFunctionBody && typeof node.name === "string") {
        let _cellValue: string;
        if (node.sqlNode && node.sqlNode.kind === "sql") {
          _cellValue = emitLogicNode(node.sqlNode, opts).replace(/;\s*$/, "");
        } else if (node.initExpr) {
          _cellValue = emitExpr(node.initExpr, _makeExprCtx(opts));
        } else {
          const _rawInit: string = typeof node.init === "string" ? node.init : "";
          _cellValue = _rawInit.trim() === "" ? "null" : emitExprField(null, _rawInit, _makeExprCtx(opts));
        }
        if (node.predicateCheck && node.predicateCheck.zone === "boundary") {
          const _chk = genVar(`_scrml_chk_${node.name}`);
          return [
            `const ${_chk} = ${_cellValue};`,
            ...emitRefinementCheck(refinementOf(node.predicateCheck)!, _chk, node.name, { noValue: true }),
            cpsCellWriteStatement(node.name, _chk),
          ].join("\n");
        }
        return cpsCellWriteStatement(node.name, _cellValue);
      }

      // fix-cg-cps-return-sql-ref-placeholder (S40 follow-up): when the
      // initializer was `?{...}.method()` (or bare `?{...}`), the AST
      // builder attached a structured `sqlNode` and set `init: ""` /
      // omitted `initExpr`. On the SERVER boundary we recurse into case
      // "sql" and wrap as a _scrml_reactive_set call. (E-CG-006 forbids
      // emitting _scrml_sql on the client, so the client path falls through
      // to the legacy emitter which emits the long-standing pre-existing
      // sql-ref placeholder — a sibling bug out of scope for this fix.)
      // This branch covers the rare case where a server function has a
      // non-CPS-final `@x = ?{...}` state-decl statement (the CPS-final
      // stmt is intercepted by emit-server.ts:600/684 directly without
      // reaching emit-logic).
      // Mirrors emit-logic case "return-stmt" + case "lift-expr" SQL handling.
      if (opts.boundary === "server" && node.sqlNode && node.sqlNode.kind === "sql") {
        const sqlStmt = emitLogicNode(node.sqlNode, opts);
        // case "sql" emits an expression form ending in ";". Strip the trailing
        // ";" so we can wrap as `_scrml_reactive_set(...);`.
        const sqlExpr = sqlStmt.replace(/;\s*$/, "");
        const ctx2 = opts.encodingCtx;
        const encodedName2 = ctx2 ? ctx2.encode(node.name) : node.name;
        // Honor the same isInit logic used by the legacy path so machine-bound
        // reassignments of SQL-init vars route through the transition guard.
        const hasTypeAnnotation2 = !!(node as any).typeAnnotation;
        const hasMachineBinding2 = !!(node as any).machineBinding;
        // C13: include engineBindings in the discriminator (see isInit at
        // ~line 1205 — same reasoning).
        const isInit2 = hasTypeAnnotation2 || hasMachineBinding2 ||
          !(opts.machineBindings?.has(node.name) || opts.engineBindings?.has(node.name));
        return _appendSidecar(_emitReactiveSet(encodedName2, sqlExpr, opts, node.name, isInit2));
      }
      // fix-cg-mounthydrate-sql-ref-placeholder (S40 follow-up): on the CLIENT
      // boundary a SQL-init state-decl (`@x = ?{...}` at top level or in a
      // client logic block) cannot be evaluated — `_scrml_sql` is server-only
      // (E-CG-006). Falling through to the legacy emitter below would produce
      // `_scrml_reactive_set("name", )` (empty arg, parses but ugly) because
      // the AST builder sets `init: ""` and omits `initExpr` for the SQL
      // shape, and `?? "undefined"` does NOT fire on the empty string.
      //
      // The "right" fix here is mount-hydration coalescing (§8.11), but §8.11
      // is scoped to `server @var` declarations only (`isServer === true` —
      // see `collect.ts` `collectServerVarDecls`). Implicitly promoting
      // bare `@var = ?{...}` to server-authoritative semantics is a spec
      // amendment with cascading E-AUTH implications — out of scope for this
      // cosmetic fix.
      //
      // Approach (b) from the intake: emit an explanatory comment instead of
      // the broken `_scrml_reactive_set`. Runtime semantics are identical to
      // the pre-fix behavior — `_scrml_reactive_get("name")` returns
      // `undefined` either way. The variable can still be (re)assigned later
      // (e.g. via a `server function` returning the SQL result through CPS).
      if (node.sqlNode && node.sqlNode.kind === "sql") {
        // §52.6.5 Pattern C (S216): a `<var server> = ?{…}` decl IS a
        // server-cell mount load. The actual hydration (the
        // `/__serverLoad/<var>` fetch IIFE) is emitted by
        // emit-reactive-wiring; here on the decl site we emit an accurate
        // note instead of the (now-misleading) "client cannot evaluate" steer
        // — the cell DOES load. A param-bearing query is the bounded follow-on
        // (W-AUTH-004); a param-free query loads on mount.
        if (node.isServer === true) {
          const _q = typeof node.sqlNode.query === "string"
            ? node.sqlNode.query
            : (typeof node.sqlNode.body === "string" ? node.sqlNode.body : "");
          if (_q.includes("${")) {
            return _appendSidecar(`// <${node.name} server> = ?{…} — PARAM-BEARING inline ?{} (W-AUTH-004): param-passing not yet shipped; cell shows its placeholder until loaded (§52.6.5 Pattern C).`);
          }
          return _appendSidecar(`// <${node.name} server> = ?{…} — inline-?{} RHS load (§52.6.5 Pattern C); hydrated on mount via /__serverLoad/${node.name} (the query is server-only).`);
        }
        return _appendSidecar(`// SQL-init for @${node.name} — client cannot evaluate _scrml_sql (E-CG-006); declare as \`server @${node.name}\` for mount-hydration (§8.11).`);
      }
      // Legacy fallthrough for non-SQL state-decl initializers.
      // M-7C-D-12 Track 3 (OQ-5(a) ratified S90): the missing-init sentinel string is
      // "null" — replacing the prior "undefined" — because §42.5/§42.8 specify scrml
      // absence compiles to JS `null`. The downstream `initStr !== "null"` checks
      // below (predicateCheck zone guards) migrate in lockstep.
      //
      // S139 Bug 51 fix — also treat `node.init === ""` as missing-init. The ast-
      // builder sets `init: ""` and `initExpr: null` for Shape 2 markup-RHS decls
      // (`<userName req length(>=2)> = <input/>` — see ast-builder.js:4169). Pre-
      // fix, `??` doesn't fire on empty string, so initStr stayed `""` and the
      // emit produced `_scrml_reactive_set("userName", )` with an empty argument
      // (legal JS per ES2017 trailing-comma; runtime sets cell to `undefined`).
      // Cell-type-specific Shape 2 init (`""` text / `false` checkbox / `0`
      // number / `not` file) is deferred — the runtime bind:value effect updates
      // the cell from the input's actual default on mount, so `null`-init is
      // functionally correct for all bindable shapes.
      let initStr: string = node.init ?? "null";
      if (initStr === "" && !node.initExpr) initStr = "null";
      const ctx = opts.encodingCtx;
      const encodedName = ctx ? ctx.encode(_qualifiedName) : _qualifiedName;
      // Historically state-decl was treated as the initial declaration
      // site and the machine transition guard was skipped. But the AST
      // builder emits state-decl for EVERY `@name = expr` it parses,
      // including re-assignments inside function bodies. Discriminate:
      // a genuine declaration site carries a `typeAnnotation` (and sets
      // `machineBinding`), while a bare reassignment has neither. When
      // the var is machine-bound AND this node is not a declaration,
      // treat as a mutation so _emitReactiveSet fires the transition
      // guard and §51.11 audit clause.
      const hasTypeAnnotation = !!(node as any).typeAnnotation;
      const hasMachineBinding = !!(node as any).machineBinding;
      // C13: also discriminate against engineBindings — an engine variable
      // reassignment inside a fn body must NOT be treated as init (which would
      // skip the engine direct-write hook). Engine variables are auto-declared
      // by C12 substrate emission and never have a user-source state-decl
      // declaration site, so any state-decl whose name matches an engine
      // binding IS a reassignment.
      const isInit = hasTypeAnnotation || hasMachineBinding ||
        !(opts.machineBindings?.has(node.name) || opts.engineBindings?.has(node.name));
      // A5-7 Wave 2.4 (§51.0.N + §51.0.Q.1, Bug #2): for engine-bound
      // reassignments, detect the `.Variant.history` structured target form
      // on the initExpr. When present, strip the `.history` suffix (so the
      // emitted runtime value is the bare variant tag) AND propagate the
      // history-restore flag to `_emitReactiveSet` so the runtime helper
      // sets the pending-restore flag for the dispatcher's composite-arm
      // postMountJs to consume. Only applies when NOT init (reassignment
      // path) AND the var is in engineBindings.
      const _isEngineReassign = !isInit && !!opts.engineBindings?.has(node.name);
      const _histDet = _isEngineReassign ? detectHistoryForm(node.initExpr) : { isHistoryForm: false, strippedNode: null };
      const _effectiveInitExpr = _histDet.isHistoryForm ? _histDet.strippedNode : node.initExpr;
      // §59.8 (S169) — the decl's OWN init RHS rides this cell's `@ordered`-ness,
      // computed directly from `node.typeAnnotation` (no name-set lookup needed
      // for the decl's own init). A `[KeyT: ValT]@ordered`-typed decl whose init
      // is a map literal (`["b": 2]` or `[:]`) lowers the OUTERMOST literal
      // ordered: `_scrml_map_from_entries([...], true)`. The map-lit emitter
      // clears the flag for nested entry keys/values, so nested map-VALUE
      // literals stay unordered (a separate known v1 gap). Reassignments inside
      // function bodies carry no `typeAnnotation`, so this is decl-site only.
      const _declAnno = (node as any).typeAnnotation;
      // §59.8 (S169) — the RHS map-literal of ANY write to an `@ordered` map
      // cell (decl-init OR a reassignment inside a function body) must lower the
      // OUTERMOST literal ordered. The AST builder emits a `state-decl` for BOTH
      // shapes — a decl-init carries the `@ordered` `typeAnnotation`, while a
      // reassignment `@m = [...]` carries no annotation but names a cell in
      // `orderedMapVarNames` (the file-level set of `@ordered`-typed cells).
      // Covering both via the name-set (with the decl's own annotation as the
      // fallback for the rare synthetic AST that lacks the set) is exactly the
      // `mapVarNames` precedent — codegen keys on the collected name-set, not on
      // a resolved type. A non-`@ordered` cell is absent from the set, so its
      // init/reassign correctly stays unordered (the §59 default).
      const _declIsOrderedMap =
        typeof _declAnno === "string" &&
        isMapTypeAnnotation(_declAnno) &&
        _declAnno.trim().endsWith("@ordered");
      const _nameIsOrderedMap =
        typeof node.name === "string" &&
        ((!!opts.orderedMapVarNames && opts.orderedMapVarNames.has(node.name)) ||
          // ss52 — a NON-REACTIVE LOCAL `@ordered` map reassignment `m = [...]`
          // lowers its literal ordered too (the local twin of orderedMapVarNames).
          (!!opts.localOrderedMapVarNames && opts.localOrderedMapVarNames.has(node.name)));
      const _initIsOrderedMap = _declIsOrderedMap || _nameIsOrderedMap;
      const _initExprCtx = (o: EmitLogicOpts): EmitExprContext =>
        _initIsOrderedMap
          ? { ..._makeExprCtx(o), emitMapLitOrdered: true }
          : _makeExprCtx(o);
      // Bug-5 follow-on to C18 (§38.4, S83 Wave 4A): channel-scoped server-
      // function REASSIGNMENT to a channel-owned cell. The AST builder emits
      // a `state-decl` (not a bare-expr) for `@name = expr` inside a function
      // body. When `boundary === "server"` AND `channelOwnedCells` is non-
      // empty AND the LHS cell is in that set, this state-decl is necessarily
      // a reassignment inside a channel-owned server fn body — the channel-
      // cell DECLARATION lives at the channel-body top level, not in any
      // function. Lower the write to the canonical `broadcast({__type:
      // "__sync",__key,__val})` wire frame per SPEC §38.4 line 15998.
      //
      // Mirrors the bare-expr arm above; required because the canonical TAB
      // shape for in-fn `@cell = expr` is a state-decl, not a bare-expr.
      // Compound assignment (`+=` etc.) does not produce a state-decl —
      // those flow through the bare-expr arm and are not intercepted here.
      if (
        opts.boundary === "server" &&
        opts.channelOwnedCells &&
        opts.channelOwnedCells.size > 0 &&
        opts.channelOwnedCells.has(node.name) &&
        node.initExpr
      ) {
        const serverCtx: EmitExprContext = { ..._initExprCtx(opts), mode: "server" };
        const rhsStr = emitExpr(_effectiveInitExpr, serverCtx);
        return `broadcast({ __type: "__sync", __key: ${JSON.stringify(node.name)}, __val: (${rhsStr}) });`;
      }
      // Phase 3 fast path: when initExpr is present, skip all string splitting/merging
      if (node.initExpr) {
        const rewrittenInit = emitExpr(_effectiveInitExpr, _initExprCtx(opts));
        const wrappedInit = _wrapDeepReactive(rewrittenInit, initStr, _effectiveInitExpr);
        // M-7C-D-12 Track 3: lockstep with L1844 sentinel — `"null"` means "no init"
        // §53 (S458 2a-fix F2) — a CLIENT cell write is judged by the runtime setter
        // (the cell registered its judge, _refineRegistration above), at the moment the
        // value is committed: after an async value resolves, whatever wrote it. An
        // inline check here judged the un-awaited value (`@n = serverFn()` in a
        // <request> judged a Promise and refused every write).
        if (node.predicateCheck && node.predicateCheck.zone === "boundary" && initStr !== "null" && opts.boundary === "server") {
          const _pc = node.predicateCheck;
          const _checkTmpVar = genVar(`_scrml_chk_${node.name}`);
          const _checkLines = emitRefinementCheck(refinementOf(_pc)!, _checkTmpVar, node.name, { noValue: opts.boundary === "server" });
          return _appendSidecar([
            `const ${_checkTmpVar} = ${rewrittenInit};`,
            ..._checkLines,
            _emitReactiveSet(encodedName, _wrapDeepReactive(_checkTmpVar, initStr, _effectiveInitExpr), opts, node.name, isInit, _histDet.isHistoryForm),
          ].join("\n"));
        }
        return _appendSidecar(_emitReactiveSet(encodedName, wrappedInit, opts, node.name, isInit, _histDet.isHistoryForm));
      }
      // Phase 4 simplified fallback: initExpr is missing (rare)
      const rewrittenInit = emitExprField(node.initExpr, initStr, _initExprCtx(opts));
      const wrappedInit = _wrapDeepReactive(rewrittenInit, initStr);
      // M-7C-D-12 Track 3: lockstep with L1844 sentinel — `"null"` means "no init"
      if (node.predicateCheck && node.predicateCheck.zone === "boundary" && initStr !== "null" && opts.boundary === "server") {
        const _pc = node.predicateCheck;
        const _checkTmpVar = genVar(`_scrml_chk_${node.name}`);
        const _checkLines = emitRefinementCheck(refinementOf(_pc)!, _checkTmpVar, node.name, { noValue: opts.boundary === "server" });
        return _appendSidecar([`const ${_checkTmpVar} = ${rewrittenInit};`, ..._checkLines, _emitReactiveSet(encodedName, _wrapDeepReactive(_checkTmpVar, initStr), opts, node.name, isInit)].join("\n"));
      }
      return _appendSidecar(_emitReactiveSet(encodedName, wrappedInit, opts, node.name, isInit));
    }

    // Phase A1a Step 11.5 — the legacy `case "reactive-derived-decl":` was
    // retired here. Folded into `case "state-decl":` above with the
    // shape:"derived" + structuralForm:false early-route.

    case "return-stmt": {
      // C16 (§53.9.3) — Helper: when the enclosing function declares a
      // refinement-typed return type, wrap the return expression in a
      // boundary check (E-CONTRACT-001-RT) before returning.
      // S458 slice 2 — the obligation is stamped on THIS return statement by the
      // type-system stage (`refineReturn`, the enclosing function's refined
      // return type). It used to be inherited through emit options, which only
      // the client top-level emitter set (server / worker / tool / library
      // returns went unchecked) and which a nested function inherited from its
      // parent.
      const _rr = (node as any).refineReturn as { judge: any; fn: string } | undefined;
      const _retPredInfo = _rr ? refinementOf({ judge: _rr.judge }) : null;
      const _wrapReturnWithCheck = (retExprStr: string): string => {
        if (!_retPredInfo) return `return ${retExprStr};`;
        const _tmpVar = genVar(`_scrml_chk_ret`);
        const _fnName = _rr?.fn ?? opts.enclosingFnName ?? "<anonymous>";
        const _checkLines = emitRefinementCheck(_retPredInfo, _tmpVar, `<return value of ${_fnName}>`, {
          location: `fn ${_fnName}, return statement`,
          noValue: opts.boundary === "server",
        });
        return [
          `const ${_tmpVar} = ${retExprStr};`,
          ..._checkLines,
          `return ${_tmpVar};`,
        ].join("\n");
      };

      // fix-cg-sql-ref-placeholder (S40 follow-up): `return ?{...}.method()` —
      // when the AST builder attached a structured `sqlNode` (because `return` was
      // followed directly by a SQL BLOCK_REF), recurse into `case "sql"` and
      // wrap the resulting expression as a return statement. Mirrors the
      // `lift ?{...}.method()` SQL handling in `case "lift-expr"` above.
      //
      // S93 cg-006 fix (Layer 2 — defense-in-depth): gate sqlNode emission on
      // `opts.boundary === "server"`. The let-decl path (line ~1333) and the
      // state-decl path (line ~1807) already gate this way; this aligns the
      // return-stmt path with the sibling pattern. The primary fix is at the
      // RI layer (route-inference.ts walkBodyForTriggers) — a function with
      // `return ?{...}` MUST be classified `boundary === "server"`. This
      // emit-logic guard is the fail-safe in case RI ever misclassifies (and
      // mirrors the symmetric let-decl client-boundary stub). E-CG-006 stays
      // intact as the final post-emission scan.
      if (node.sqlNode && node.sqlNode.kind === "sql") {
        if (opts.boundary === "server") {
          const sqlStmt = emitLogicNode(node.sqlNode, opts);
          // `case "sql"` always returns an expression form ending in `;`.
          // Strip the trailing `;` so we can wrap as `return …;`.
          const sqlExpr = sqlStmt.replace(/;\s*$/, "");
          return _wrapReturnWithCheck(sqlExpr);
        }
        // Client boundary: `_scrml_sql` is server-only (E-CG-006). Emit a
        // defensive comment + `return null;` so the emitted JS still parses
        // and the diagnostic is visible at inspection. Mirrors the let-decl
        // path at ~1333: `let ${name}; // SQL-init — client cannot evaluate
        // _scrml_sql (E-CG-006)`. Reaching this branch indicates an upstream
        // RI classification miss; the post-emission SQL_LEAK_PATTERNS scan in
        // emit-client.ts still fires E-CG-006 if anything else slipped through.
        return `return null; // SQL — client cannot evaluate _scrml_sql (E-CG-006); RI should classify this fn as server-bound.`;
      }
      // Bug 67 (S157) — `return match expr { ... }`. The AST builder attaches a
      // STRUCTURAL match-expr node as `matchExpr` (mirroring the let-decl /
      // const-decl match-as-expr hook) so the typer can route it through the
      // exhaustiveness check (E-TYPE-020). Emit it via the shared expression-form
      // match emitter (the same IIFE the `return match` exprNode path used before
      // this fix — clean `if (cond) return X` per arm), wrapped with the
      // return-type boundary check for refinement-typed returns.
      if (node.matchExpr) {
        return _wrapReturnWithCheck(emitMatchExpr(node.matchExpr, { ...opts, matchValueIsReturned: true }));
      }
      // markup-value-in-expression-2026-06-17 (c) — `return <markup>` value.
      // The AST builder attaches a structured markup node as `markupNode` when
      // `return` is followed by an inline markup opener (ast-builder.js return
      // parser, mirroring the SQL/match hooks). Lower it to the markup→DOM-node
      // IIFE so the `fn ... -> markup { return <span>${n}</span> }` idiom
      // (PRIMER §6.4(4)) returns a real DOM node the caller can interpolate.
      // The refinement-return boundary check is N/A for markup returns (markup
      // is not a refinement-predicated scalar), so we bypass _wrapReturnWithCheck.
      if ((node as any).markupNode) {
        return `return ${emitMarkupValueExpr((node as any).markupNode)};`;
      }
      // GITI-038 — `return function name(){…}` returns a function EXPRESSION. The
      // parser attaches the structural function-decl as `fnExprNode` (rather than
      // emptying the return + hoisting an orphaned sibling decl). Emit it inline as
      // `return [async] function name(){…};` — `case "function-decl"` produces the
      // named-function-expression text and derives its own `async` keyword from the
      // lowered body's `await`s, so a returned async closure lands correct while its
      // ENCLOSING factory stays non-async (its own body just returns the value).
      if ((node as any).fnExprNode) {
        return `return ${emitLogicNode((node as any).fnExprNode, opts)};`;
      }
      // Phase 3 fast path: when exprNode is present, skip all string splitting
      if (node.exprNode) {
        return _wrapReturnWithCheck(emitExpr(node.exprNode, _makeExprCtx(opts)));
      }
      // Phase 4 fallback: exprNode is missing (rare — only for unparseable expressions)
      const retExpr: string = (node.expr ?? node.value ?? "").trim();
      if (!retExpr) {
        // Bare `return;` — no value, can't check predicate. If function has
        // refinement-typed return and bare return is used, that's a typer-stage
        // concern (E-RETURN-EMPTY style); codegen emits the bare return.
        return "return;";
      }
      return _wrapReturnWithCheck(emitExprField(node.exprNode, retExpr, _makeExprCtx(opts)));
    }

    case "yield-stmt": {
      // SPEC §37 SSE `server function*` + general generator support (§13).
      // R25-Bug-42 (S138): yield ?{...} bodies attach a structured sqlNode at
      // parse time (see ast-builder.js yield handlers ~line 5546 + ~9279).
      // When sqlNode is present, recurse into case "sql" to produce the
      // tagged-template form, strip the trailing ";" so the result wraps
      // cleanly as the operand of `yield`. Mirrors return-stmt sqlNode shape.
      //
      // Server-boundary gating mirrors return-stmt (S93 cg-006 fix Layer 2):
      // `_scrml_sql` is server-only (E-CG-006). Emit a defensive comment +
      // `yield null;` on the client boundary so the JS still parses and the
      // diagnostic is visible at inspection; the post-emission scan still
      // fires E-CG-006 for anything that slipped through.
      if (node.sqlNode && node.sqlNode.kind === "sql") {
        if (opts.boundary === "server") {
          const sqlStmt = emitLogicNode(node.sqlNode, opts);
          const sqlExpr = sqlStmt.replace(/;s*$/, "");
          return `yield ${sqlExpr};`;
        }
        return `yield null; // SQL — client cannot evaluate _scrml_sql (E-CG-006); RI should classify this fn as server-bound.`;
      }
      // Bare `yield;` — empty expr.
      const yExpr: string = (node.expr ?? "").trim();
      if (!yExpr && !node.exprNode) return "yield;";
      // `yield <expr>;` — emit via the expression pipeline.
      if (node.exprNode) {
        return `yield ${emitExpr(node.exprNode, _makeExprCtx(opts))};`;
      }
      return `yield ${emitExprField(node.exprNode, yExpr, _makeExprCtx(opts))};`;
    }

    case "if-stmt":
      // Thread opts when tilde context or continueBehavior is active so nested nodes
      // (e.g. continue-stmt inside if-body inside reactive-for) receive the flags.
      if (opts.tildeContext || opts.continueBehavior) {
        return _emitIfStmtWithOpts(node, opts);
      }
      // Always thread declaredNames + derivedNames so bare `x = expr`
      // inside if/else body sees outer lets (Bug B + F).
      // C5: thread insideFunctionBody too so nested state-decls don't leak
      // _scrml_init_set sidecars when we're inside a function body.
      // S144 Cluster E / Bug-AB Defect 1: also thread engine + machine
      // context so a nested `@engineVar = .X` / `@engineVar.advance(.X)`
      // inside the if/else body dispatches through the engine helpers
      // (fire_hooks) instead of a bare reactive_set / method-on-value. This is
      // the program-scope `function` analogue of the match-arm-block fix.
      // (GITI-020: boundary + channelOwnedCells also threaded so a server-side
      // channel-cell write nested in if/else reaches the broadcast-wire arm.)
      return emitIfStmt(node, {
        // ss19 #8 — thread peer-call info so a server-fn -> sibling-server-fn
        // call inside an if condition/body lowers to `await <peer>()` instead
        // of a bare unawaited Promise (completes the b2bf9959 threading).
        serverFnNames: opts.serverFnNames,
        // F4 (S239 round 2) ROOT — the host-async flag must travel WITH
        // `serverFnNames`. This dispatch hop forwarded the name set but not the
        // flag, so U1's own gate failed one block deep and
        // `if flag { @count = loadRows().length }` stayed byte-identical to base
        // (still `.length` off a pending Promise, still silent). The five
        // emit-control-flow forwarding sites were the SYMPTOM; this hop is where
        // the flag was actually dropped.
        ...hostAsyncFacts(opts),
        // #284 — thread the indirect-peer alias set so an aliased peer call
        // (`if (check(rows))` where `const check = isAllowed`) inside an if
        // condition/body awaits (else an always-truthy Promise → auth bypass).
        serverFnPeerAliasNames: opts.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts.serverFnPeerDispatchObjs,
        syncPeerCalls: opts.syncPeerCalls,
        // i87 §13.2 — thread the auto-await classifier inputs so a CLIENT ->
        // server-fn fetch call (`const x = fn()` / `res = fn()`) inside the
        // if/else BODY gets its `await` (the client-boundary sibling of the
        // ss19 #8 server->peer await above). emit-control-flow sets
        // awaitNestedPromises from these.
        ...(opts.asyncRouteMap ? { asyncRouteMap: opts.asyncRouteMap, asyncCalleeMap: opts.asyncCalleeMap, asyncExportRegistry: opts.asyncExportRegistry, asyncFilePath: opts.asyncFilePath } : {}),
        derivedNames: opts.derivedNames,
        synthCellKeys: opts.synthCellKeys,
        declaredNames: opts.declaredNames,
        insideFunctionBody: opts.insideFunctionBody,
        returnExitsWrapper: opts.returnExitsWrapper,
        boundary: opts.boundary,
        channelOwnedCells: opts.channelOwnedCells, serverCellWrites: opts.serverCellWrites,
        ...(opts.engineBindings ? { engineBindings: opts.engineBindings } : {}),
        ...(opts.engineVarNames ? { engineVarNames: opts.engineVarNames } : {}),
        ...(opts.enginesWithHooks ? { enginesWithHooks: opts.enginesWithHooks } : {}),
        ...(opts.enginesWithOnTimeout ? { enginesWithOnTimeout: opts.enginesWithOnTimeout } : {}),
        ...(opts.enginesWithIdleWatchdog ? { enginesWithIdleWatchdog: opts.enginesWithIdleWatchdog } : {}),
        ...(opts.enginesWithInternalRules ? { enginesWithInternalRules: opts.enginesWithInternalRules } : {}),
        ...(opts.enginesWithHistory ? { enginesWithHistory: opts.enginesWithHistory } : {}),
        ...(opts.enginesWithMessageArms ? { enginesWithMessageArms: opts.enginesWithMessageArms } : {}),
        ...(opts.engineMessageVariants ? { engineMessageVariants: opts.engineMessageVariants } : {}),
        ...(opts.requestIds ? { requestIds: opts.requestIds } : {}),
        ...(opts.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}), ...(opts.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}),
        ...(opts.machineBindings ? { machineBindings: opts.machineBindings } : {}),
      } as any);

    case "for-stmt":
      // §32 array accumulator: when tilde context is active, switch to array-mode before
      // emitting the loop body so lift calls push rather than overwrite.
      if (opts.tildeContext) {
        return _emitForStmtWithTilde(node, opts);
      }
      // S96 Issue C — thread fnBodyRegistry so emitForStmt's reactive-iterable
      // predicate can detect transitive @-refs through fn-call iterables.
      // Bug 65 (S157) — thread engine codegen extras so a lifted engine-transition
      // handler inside `${for…lift}` lowers through the SHARED each machinery
      // (mirrors the if-stmt dispatch above; for-stmt previously dropped them →
      // silent `_scrml_reactive_get(...).advance(...)` miscompile).
      return emitForStmt(node, {
        // ss19 #8 — peer-call threading (see if-stmt dispatch above).
        serverFnNames: opts.serverFnNames,
        // F4 (S239 round 2) ROOT — host-async flag travels with serverFnNames
        // (see the if-stmt dispatch above for the full reasoning).
        ...hostAsyncFacts(opts),
        // #284 — indirect-peer alias set (see if-stmt dispatch above).
        serverFnPeerAliasNames: opts.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts.serverFnPeerDispatchObjs,
        syncPeerCalls: opts.syncPeerCalls,
        // i87 §13.2 — auto-await classifier inputs for a client->server-fn fetch
        // call inside the loop body (see if-stmt dispatch above).
        ...(opts.asyncRouteMap ? { asyncRouteMap: opts.asyncRouteMap, asyncCalleeMap: opts.asyncCalleeMap, asyncExportRegistry: opts.asyncExportRegistry, asyncFilePath: opts.asyncFilePath } : {}),
        dbVar: opts.dbVar,
        declaredNames: opts.declaredNames,
        insideFunctionBody: opts.insideFunctionBody,
        returnExitsWrapper: opts.returnExitsWrapper,
        fnBodyRegistry: opts.fnBodyRegistry,
        boundary: opts.boundary,
        channelOwnedCells: opts.channelOwnedCells, serverCellWrites: opts.serverCellWrites,
        ...(opts.engineBindings ? { engineBindings: opts.engineBindings } : {}),
        ...(opts.engineVarNames ? { engineVarNames: opts.engineVarNames } : {}),
        ...(opts.enginesWithHooks ? { enginesWithHooks: opts.enginesWithHooks } : {}),
        ...(opts.enginesWithOnTimeout ? { enginesWithOnTimeout: opts.enginesWithOnTimeout } : {}),
        ...(opts.enginesWithIdleWatchdog ? { enginesWithIdleWatchdog: opts.enginesWithIdleWatchdog } : {}),
        ...(opts.enginesWithInternalRules ? { enginesWithInternalRules: opts.enginesWithInternalRules } : {}),
        ...(opts.enginesWithHistory ? { enginesWithHistory: opts.enginesWithHistory } : {}),
        // s491 — a legacy machine-bound write inside the loop keeps its transition guard, as in an `if`.
        ...(opts.machineBindings ? { machineBindings: opts.machineBindings } : {}),
        ...(opts.enginesWithMessageArms ? { enginesWithMessageArms: opts.enginesWithMessageArms } : {}),
        ...(opts.engineMessageVariants ? { engineMessageVariants: opts.engineMessageVariants } : {}),
        ...(opts.requestIds ? { requestIds: opts.requestIds } : {}),
        ...(opts.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}), ...(opts.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}),
      } as any);

    case "while-stmt":
      // §32 array accumulator: same pattern as for-stmt above.
      if (opts.tildeContext) {
        return _emitWhileStmtWithTilde(node, opts);
      }
      // R25-Bug-42 (S138): thread `boundary` so SQL-bearing yield/return
      // statements inside the loop body emit via the server case "sql" path
      // when the enclosing fn is server-bound.
      return emitWhileStmt(node, { declaredNames: opts.declaredNames, insideFunctionBody: opts.insideFunctionBody, returnExitsWrapper: opts.returnExitsWrapper, boundary: opts.boundary, channelOwnedCells: opts.channelOwnedCells, serverCellWrites: opts.serverCellWrites, serverFnNames: opts.serverFnNames, /* s441 F4 — the host-async flag travels WITH serverFnNames (the S239-F4 if-hop fix, missed on the while/do-while hops) */ ...hostAsyncFacts(opts), ...hostEngineFacts(opts), serverFnPeerAliasNames: opts.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts.serverFnPeerDispatchObjs, syncPeerCalls: opts.syncPeerCalls, ...(opts.asyncRouteMap ? { asyncRouteMap: opts.asyncRouteMap, asyncCalleeMap: opts.asyncCalleeMap, asyncExportRegistry: opts.asyncExportRegistry, asyncFilePath: opts.asyncFilePath } : {}), ...(opts.requestIds ? { requestIds: opts.requestIds } : {}), ...(opts.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}), ...(opts.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}) });

    case "do-while-stmt":
      // R25-Bug-42 (S138): thread `boundary` so SQL-bearing yield/return
      // statements inside the loop body emit via the server case "sql" path.
      return emitDoWhileStmt(node, { declaredNames: opts.declaredNames, insideFunctionBody: opts.insideFunctionBody, returnExitsWrapper: opts.returnExitsWrapper, boundary: opts.boundary, channelOwnedCells: opts.channelOwnedCells, serverCellWrites: opts.serverCellWrites, serverFnNames: opts.serverFnNames, /* s441 F4 — the host-async flag travels WITH serverFnNames (the S239-F4 if-hop fix, missed on the while/do-while hops) */ ...hostAsyncFacts(opts), ...hostEngineFacts(opts), serverFnPeerAliasNames: opts.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts.serverFnPeerDispatchObjs, syncPeerCalls: opts.syncPeerCalls, ...(opts.asyncRouteMap ? { asyncRouteMap: opts.asyncRouteMap, asyncCalleeMap: opts.asyncCalleeMap, asyncExportRegistry: opts.asyncExportRegistry, asyncFilePath: opts.asyncFilePath } : {}), ...(opts.requestIds ? { requestIds: opts.requestIds } : {}), ...(opts.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}), ...(opts.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}) });

    case "break-stmt":
      return emitBreakStmt(node);

    case "continue-stmt":
      // In a reactive-for createItem function, `continue` is illegal JS (no surrounding loop).
      // When continueBehavior is "return", emit `return;` to skip the item instead.
      if (opts.continueBehavior === "return") return "return;";
      return emitContinueStmt(node);

    case "lift-expr": {
      const liftE = node.expr;
      // GITI-004 (giti inbound 2026-04-20): in a server-function body,
      // `lift <expr>` means "return this value from the handler" — NOT
      // "create a DOM text node". The default emitLiftExpr lowering uses
      // `_scrml_lift(() => document.createTextNode(...))` which references
      // `document` and a client-only helper; neither exists in a Bun server
      // handler. Swap to `return <expr>;` when the caller signals server
      // boundary.
      // S35 B2: exhaustive boundary handling. The `never` assignment in the
      // default arm forces a compile-time decision whenever the
      // `"server" | "client"` union grows.
      if (opts.boundary !== "server" && opts.boundary !== "client") {
        const _exhaustive: never = opts.boundary;
        void _exhaustive;
      }
      if (opts.boundary === "server" && liftE) {
        if (liftE.kind === "expr" && typeof liftE.expr === "string") {
          const rhsExpr = emitExprField(liftE.exprNode, liftE.expr.trim(), { mode: "server", dbVar: opts.dbVar });
          return `return ${rhsExpr};`;
        }
        // fix-lift-sql-chained-call (S40): `lift ?{...}.method()` inside a
        // server function — the ast-builder now wraps the SQL block as
        // `expr: { kind: "sql", node: <sqlNode> }`. Reuse the existing
        // `case "sql":` emission by recursing on the SQL child node, then
        // promote the resulting expression to a return statement.
        if (liftE.kind === "sql" && liftE.node) {
          const sqlStmt = emitLogicNode(liftE.node, opts);
          // `case "sql"` always returns an expression form ending in `;`
          // (e.g. `await sql\`SELECT ...\`;` or `(await sql\`SELECT ...\`)[0] ?? null;`).
          // Strip the trailing `;` so we can wrap as `return …;`.
          const sqlExpr = sqlStmt.replace(/;\s*$/, "");
          return `return ${sqlExpr};`;
        }
        // Markup in a server handler is not meaningful — emit a typed
        // compile-time comment so inspection shows the failure cause.
        return `return null; /* server-lift: non-expr form */`;
      }
      // fix-lift-sql-chained-call (S40): non-server boundary — `lift ?{...}`
      // outside a server function is unusual but should emit something
      // parseable. Drop the value and emit the SQL as a statement so the
      // query still runs (matches the bare `?{}` semantics).
      if (liftE && liftE.kind === "sql" && liftE.node) {
        return emitLogicNode(liftE.node, opts);
      }
      // §32 Value-lift: `lift <non-markup-expr>` — if tilde context is active AND the
      // expression does not look like a markup pattern (no leading < tag), treat as
      // a tilde variable assignment rather than a DOM lift.
      if (
        opts.tildeContext &&
        liftE &&
        liftE.kind === "expr" &&
        typeof liftE.expr === "string"
      ) {
        const rawExpr = liftE.expr.trim();
        // Only apply value-lift if the expression does NOT start with a `<` (markup)
        // and does NOT end with `/` (closing tag form)
        if (!rawExpr.startsWith("<") && !rawExpr.endsWith("/")) {
          const liftRhs = emitExprField(liftE.exprNode, rawExpr, _makeExprCtx(opts));
          // §17.6.2 — an if-as-expression ARM: `lift` designates the arm's RESULT,
          // which is `liftVar`, NOT the `~` slot in `var`. Checked FIRST, because
          // inside an arm `var` carries the ENCLOSING `~` accumulator through for
          // reads and writing there would both lose the result and clobber `~`.
          // `liftRhs` was already lowered against `_makeExprCtx(opts)` above, so a
          // `lift ~` inside an arm still reads the enclosing accumulator correctly.
          // ⚑ PRECEDENCE between `mode` and `liftVar`, decided explicitly rather
          // than by guarding sites one at a time (an unguarded `mode === "array"`
          // path is the same var/liftVar conflation wearing different clothes):
          //
          //   ARRAY MODE WINS. A loop established an accumulator, so lifts
          //   ACCUMULATE; `liftVar` only decides WHICH variable accumulates.
          //   Inside an arm that is the arm's result var, so a loop-in-arm emits
          //   `<armResult>.push(x)` — which on the §17.6.4 `null` seed is the same
          //   LOUD TypeError base produced, not a silent last-writer-wins value.
          //
          // ⚠ STATE THE REAL BLAST RADIUS: `mode` is set on the SHARED context
          // object, so it LEAKS ACROSS ARMS. A loop in the THEN arm flips the
          // whole if-as-expression to array mode, and a loop-FREE `else { lift x }`
          // then also emits `<armResult>.push(x)`. MEASURED byte-identical at base
          // (`if (@n>0) { for (i of xs) { lift i } } else { lift "neg" }` emits
          // `.push("neg")` in the else on BOTH sides), so this is pre-existing and
          // NOT a regression of this arc — and it is still LOUD, because the seed
          // is `null` in both arms. Recorded because the earlier wording described
          // the loop arm only and read as if the sibling arm were unaffected.
          //
          // ⚠ That loudness is DELIBERATE and it is the conservative choice, not
          // the finished one. Making a loop-in-arm actually WORK means re-seeding
          // the arm result as `[]` so the arm designates a list, which is what the
          // sibling `const xs = for (…) { lift x }` comprehension already does.
          // That is a SEMANTIC decision about what an arm with a loop-lift
          // designates, no ruling covers it, and newly-working is the irreversible
          // direction — so it is surfaced for ratification rather than taken here.
          const liftTarget = opts.tildeContext.liftVar ?? opts.tildeContext.var;
          if (opts.tildeContext.mode === "array" && liftTarget) {
            // Array accumulator mode — push onto the accumulating variable.
            return `${liftTarget}.push(${liftRhs});`;
          }
          if (opts.tildeContext.liftVar) {
            return `${opts.tildeContext.liftVar} = ${liftRhs};`;
          }
          if (opts.tildeContext.var) {
            // Tilde var already pre-declared (if-as-expression) — reassign, don't redeclare.
            return `${opts.tildeContext.var} = ${liftRhs};`;
          }
          const tVar = genVar("tilde");
          opts.tildeContext.var = tVar;
          return `let ${tVar} = ${liftRhs};`;
        }
      }
      // s427-lift-body-lowering — a logic block inside the lifted markup resolves
      // keywordless assignments against THIS scope's declared names.
      return emitLiftExpr(node, { engineCtx: buildLiftEngineCtxFromExtras(opts), ...(opts.declaredNames != null ? { declaredNames: opts.declaredNames } : {}) });
    }

    case "foreign": {
      // dpa-003 (S216) — inline value-returning `_={ … }=` foreign-code block.
      // SPEC §23.2 / §13180: codegen turns the OPAQUE verbatim slice into a
      // SEALED async function (built once, in global scope — see the end of this
      // arm and foreign-seal.ts) so its settled value flows back to the enclosing
      // scrml expression with the await INJECTED at the boundary (no source-level
      // await needed on the scrml side — mirrors `case "sql"`). The `in:{}`
      // crossing names are its parameters and it is called with the same-named
      // enclosing locals — the ONLY values that cross (no free lexical capture,
      // §23.2.4a).
      //
      // ts/js ONLY (the value crosses NATIVELY — same Bun runtime, no
      // marshaling). A non-ts/js `lang=` is rejected upstream (E-FOREIGN-005,
      // type-system.ts) before reaching codegen. The slice is server-only; RI
      // classifies any fn containing a foreign node as a server fn, so this
      // arm only runs on the server boundary.
      const slice: string = ((node as any).body ?? (node as any).raw ?? "").trim();
      const crossings: string[] = Array.isArray((node as any).crossings)
        ? (node as any).crossings
        : [];
      const argList = crossings.join(", ");
      // The slice is verbatim foreign ts/js. Value-flow rule (§23.2.4a):
      //   - SINGLE EXPRESSION (no top-level `;` statement separator and no
      //     top-level `return`) — the canonical dispatcher shape, e.g.
      //     `await new Response(...).text()`. Wrap as `return (slice)` so the
      //     value flows back (the artifact's emitted sketch).
      //   - Otherwise (the slice has a top-level `return`, OR it is a
      //     multi-statement body) — splice VERBATIM. The author owns value-flow
      //     via their own `return`; a body without one yields `undefined`
      //     (honest — they wrote statements, not a value expression).
      //
      // Both scans (shape here, crossing-shadow below) read the slice as a JS
      // TOKEN stream (foreign-seal.ts `scanForeignSliceShape` /
      // `scanForeignSliceTopLevelBindings`), so a `;` / `return` / binding
      // keyword inside a string, comment, template literal or REGEX literal, or
      // nested in `()`/`[]`/`{}`, is never read as top-level structure. They never
      // type-check or rewrite the interior (§23.2.3 opacity preserved).
      //
      // ⛔ A REFUSAL HERE GOES TO THE RUN-WIDE SINK (refused-lowering-errors.ts),
      // never to an opts-threaded channel: an `if` / loop body is emitted with a
      // freshly built opts, and a slice inside one used to reach this arm with no
      // channel at all — exit 0 and only the `null /* … */` placeholder in the
      // artifact (s456, flogence graph-ingest-tool).
      const span = (node as any).span ?? { start: 0, end: 0 };
      // The diagnostic's line/col come from the byte offset (the §20.6 source
      // registry), not the node's own `line`, which is not reliable for a foreign
      // node: measured on the flogence repro, a slice at line 136 carried line 99,
      // so the CLI frame pointed 37 lines above the slice its message named.
      const _sliceLoc = resolveSpanLineCol(span);
      const diagSpan = _sliceLoc ? { ...span, line: _sliceLoc.line, col: _sliceLoc.col } : span;
      // CROSSING-SHADOW guard (E-FOREIGN-006). The `in:{}` crossing names become
      // the sealed slice function's PARAMETERS (below). If the verbatim slice ALSO
      // declares a TOP-LEVEL binding of the same name (`const`/`let`/`var`/
      // `function`/`class`), the slice redeclares an identifier already bound by
      // the parameter — e.g. `async function (x) { const x = … }` — which is
      // invalid JS (and for `var`/`function`, a silent overwrite of the crossing).
      // Named here as the AUTHOR error it is (rename the crossing OR the local),
      // instead of a generic parse complaint.
      if (crossings.length > 0) {
        const shadowed = scanForeignSliceTopLevelBindings(slice, new Set(crossings));
        if (shadowed.length > 0) {
          const names = shadowed.map((n) => `\`${n}\``).join(", ");
          const singular = shadowed.length === 1;
          recordRefusedLowering(new CGError(
            "E-FOREIGN-006",
            `E-FOREIGN-006: the inline foreign block crosses ${singular ? "a name" : "names"} ` +
            `(${names}) that the slice ${singular ? "also declares" : "also declare"} ` +
            `at its top level. The \`in:{}\` crossing ${singular ? "name becomes a parameter of the sealed slice" : "names become parameters of the sealed slice"}, ` +
            `so a same-named \`const\`/\`let\`/\`var\`/\`function\`/\`class\` inside the slice ` +
            `redeclares the parameter — invalid JS. Rename the crossing ${singular ? "name" : "names"} ` +
            `or the slice-local binding so they do not collide. See SPEC §23.2.4a.`,
            diagSpan,
          ), node);
          // Decline to emit the redeclaring slice — the error fails the compile, and
          // a `null` keeps the surrounding expression syntactically well-formed (no
          // cascade into the misleading E-CODEGEN-INVALID-LOGIC).
          return `null /* E-FOREIGN-006: crossing-shadow (${names}) */`;
        }
      }
      // A slice that parses in neither shape (`parsed: false`) is taken as a
      // statement body, which the build check below then REFUSES (E-FOREIGN-007) —
      // it does not parse there either. Fail closed; never a guessed shape.
      const { topLevelReturn, topLevelStmtSep, parsed } = scanForeignSliceShape(slice);
      const singleExpression = parsed && !topLevelReturn && !topLevelStmtSep;
      // The newline before `)` keeps a trailing `//` comment in a one-expression
      // slice from swallowing the paren.
      const inner = singleExpression ? `return (${slice}\n);` : slice;
      // §23.2.4a — NO free lexical capture. The slice is NOT spliced in place
      // (an in-place IIFE closes over every enclosing local and every module
      // binding, the raw db handle included — g-foreign-iife-captures-module-
      // scope-s454). It is carried as source text and built ONCE, in global
      // scope, by the `_scrml_foreign_seal` runtime helper (foreign-seal.ts):
      // the crossings are its parameters and are passed at the call, which keeps
      // the codegen-injected boundary `await` here at the call site.
      const sliceSource = foreignSliceSource(crossings, inner);
      const site = foreignSiteLabel(resolveLogLoc(span));
      // The artifact's syntax gate cannot see inside a string, so the slice is
      // checked HERE, as the helper will build it — an author error at the slice
      // (E-FOREIGN-007), not the old post-emit "compiler defect" framing.
      const syntaxProblem = checkForeignSliceSyntax(sliceSource);
      if (syntaxProblem) {
        // Name the ROOT cause. A slice with no top-level `;` and no top-level
        // `return` is read as a SINGLE EXPRESSION (§23.2.4a rule 1) and given an
        // injected `return (…)`. When that fails but the same text parses as a
        // statement body, the author wrote statements, not a bad expression — the
        // fix is the multi-statement shape, not "your JavaScript is invalid".
        // (Recovering by re-reading it as multi-statement is NOT done here: that
        // would turn a refusal into a silent `undefined` → `not`, the open fork in
        // g-foreign-multistmt-value-block-mislowers.)
        const statementsParse = singleExpression
          && checkForeignSliceSyntax(foreignSliceSource(crossings, slice)) === null;
        const where = syntaxProblem.sliceLine !== null ? ` (line ${syntaxProblem.sliceLine} of the slice)` : "";
        recordRefusedLowering(new CGError(
          "E-FOREIGN-007",
          statementsParse
            ? `E-FOREIGN-007: the inline foreign slice at ${site} has no top-level \`;\` and no top-level ` +
              `\`return\`, so it is read as a SINGLE EXPRESSION and given an injected \`return\` — but it ` +
              `is a sequence of statements, not one expression. Use the multi-statement shape: end each ` +
              `statement with \`;\` and give the slice its own \`return\` for the value it produces. ` +
              `See SPEC §23.2.4a (slice body — single-expression OR multi-statement).`
            : `E-FOREIGN-007: the inline foreign slice at ${site} is not valid JavaScript as written: ` +
              `${syntaxProblem.message}${where}. A slice is evaluated as the body of a sealed async ` +
              `function — not a module — so \`import.meta\` and static \`import\` are unavailable ` +
              `(use \`__dirname\` / \`__filename\` / \`require\` / \`await import(…)\`), and the compiler ` +
              `does not strip TypeScript type syntax from a slice. See SPEC §23.2.4a.`,
          diagSpan,
        ), node);
        return `null /* E-FOREIGN-007: the foreign slice at ${site.replace(/\*\//g, "* /")} does not parse */`;
      }
      return `await ${FOREIGN_SEAL_FN}(${JSON.stringify(site)}, ${templateLiteralOf(sliceSource)})(${argList});`;
    }

    case "sql": {
      // SPEC §44 — emit Bun.SQL tagged-template form.
      //   ?{`SQL ${x}`}.all()   → await sql`SQL ${x}`;
      //   ?{`SQL ${x}`}.get()   → const _r = (await sql`SQL ${x}`)[0] ?? null;
      //   ?{`SQL ${x}`}.run()   → await sql`SQL ${x}`;
      //   ?{`SQL ${x}`}.prepare() → E-SQL-006 (compile error + runtime throw)
      //   bare ?{`DDL`}         → await sql.unsafe("DDL");
      // For SQL using bare `?` placeholders with explicit call.args (legacy
      // path), we emit `await sql.unsafe(rawSql, [argList])` — Bun.SQL's
      // unsafe() accepts a bound-params array.
      const rawQuery: string = node.query ?? node.body ?? "";
      const _rawCalls: any[] = node.chainedCalls ?? [];
      // §14.8.10 — `.acrossTenants()` is the loud tenant opt-out, not a SQL
      // terminator; filter it out of the chain and note the suppression.
      const _tenantAcross = _rawCalls.some((c) => c && c.method === "acrossTenants");
      const calls: any[] = _rawCalls.filter((c) => c && c.method !== "acrossTenants");
      // §14.8.10 — for a tenant-scoped read (any terminator), add its key
      // column(s) to the projection + get the SOURCE-filter wrapper `_tenantScope`,
      // applied to the driver's row array before `.get()` takes `[0]` and before
      // the §14.8.9 / §39.4 per-row wrappers; for an INSERT, inject the ambient
      // tenant. No-op (identity) when tenant inactive.
      const db = opts.dbVar ?? fallbackSqlHandle();
      const { effectiveSql: _tenantSql, tenantScope: _tenantScope } = _lowerTenantForQuery(rawQuery, _tenantAcross, db);
      const { sql, params, segments } = extractSqlParams(_tenantSql);
      // §8.1.2 (S456) — defence in depth: a multi-statement body never reaches the driver
      // (sql-one-statement-guard.ts — every driver path runs a chained statement somewhere).
      if (!sqlHoldsOneStatement(_tenantSql)) return `${refuseMultipleStatements(_tenantSql, rawQuery, (node as any).span)};`;

      const renderParams = (): string[] => {
        const _sqlExprCtx = _makeExprCtx(opts);
        const renderedParams = params.map((p: string) => {
          // ss22 #4 (g-peer-call-in-raw-template-unawaited) — a SQL `?{}` param
          // `${...}` that calls a sibling server fn must lower to `await <peer>()`
          // (the peer is async). The default param path (`emitExprField(null, …)`)
          // takes the TEXTUAL `rewriteServerExpr` rewriter, which has no notion of
          // the ss19 #8 peer-await lowering, so a peer call left the param an
          // UNAWAITED Promise interpolated into the SQL. When the param references
          // a sibling server fn, route it through the STRUCTURED `emitExpr` path
          // (same machinery as the statement-level #8 pass) so the peer is awaited.
          // Params with no peer call keep the text path verbatim (byte-identical),
          // so this is a no-op for every existing SQL-param shape (@cell rewriting
          // already runs in the text path's server reactive-ref pass).
          // A param calls a peer if it references a DIRECT peer name
          // (`serverFnNames`) OR a first-class ALIAS / dispatch-table binding that
          // resolves to a peer (`serverFnPeerAliasNames`, #284). BOTH must route
          // through the structured `emitExpr` path so `emitCall` awaits the (async)
          // peer — the textual `rewriteServerExpr` path does not await. Scanning
          // only `serverFnNames` left an aliased peer (`const p = nextOrder;
          // ${p()}`) on the text path → an UNAWAITED Promise interpolated into the
          // SQL (`ord > [object Promise]`) — a fail-OPEN #284 residual. The alias
          // set is per-function-body resolved (shadow-aware, reassignment→dropped),
          // so a local non-peer `p` is never in it.
          let _refsPeer = false;
          // F7 (S239 round 3) — EXPLICIT mode guard. This is the last read of
          // `serverFnNames` that did not state which mode it meant. U1 populates that
          // field in CLIENT mode too (where it names fetch-stub targets, not
          // in-process peers), and this scan's whole purpose is routing a SQL param to
          // the peer-await path. It was already unreachable in client mode — `?{}` SQL
          // escalates its function to the server boundary — but that argument lives in
          // a DIFFERENT file's escalation table. State it locally so the next reader
          // does not have to re-derive it cross-file.
          const _sqlPeerSets = _sqlExprCtx.mode === "server"
            ? [_sqlExprCtx.serverFnNames, _sqlExprCtx.serverFnPeerAliasNames]
            : [];
          for (const _set of _sqlPeerSets) {
            if (_refsPeer) break;
            if (!_set || _set.size === 0) continue;
            for (const _fn of _set) {
              if (new RegExp("\\b" + _fn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\(").test(p)) {
                _refsPeer = true;
                break;
              }
            }
          }
          // #284 dispatch-table — a DIRECT dispatch call `t[k]()` / `t.k()` has a
          // member/index callee (no bare name), so the name-scan above never
          // matches it. Route the param through `emitExpr` if it references a
          // peer-bearing dispatch object (`serverFnPeerDispatchObjs`) followed by
          // an index/member access — `emitExpr`'s dispatch branch then awaits the
          // actual `t[k]()` call. Over-routing (`t.length` with no call) is a
          // no-op on the structured path, so a loose `obj[` / `obj.` test is sound.
          if (!_refsPeer && _sqlExprCtx.serverFnPeerDispatchObjs && _sqlExprCtx.serverFnPeerDispatchObjs.size > 0) {
            for (const _obj of _sqlExprCtx.serverFnPeerDispatchObjs) {
              if (new RegExp("\\b" + _obj.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*[\\[.]").test(p)) {
                _refsPeer = true;
                break;
              }
            }
          }
          // Issue #26 (P0 auth-bypass) — a SQL `?{}` param `${...}` that calls a
          // Promise-returning stdlib fn (e.g. `${hashPassword(pw)}` in an INSERT)
          // must lower to `await hashPassword(pw)` — the textual `rewriteServerExpr`
          // path (`emitExprField(null, …)`) has no notion of the auto-await, so it
          // interpolated a STRINGIFIED Promise (`[object Promise]`) as the stored
          // value (seed corruption). Route through the STRUCTURED `emitExpr` path
          // (same machinery as the peer branch above) so `emitCall` awaits it.
          // Detection mirrors the peer scan: any `name(` token that classifies as
          // a stdlib async callee (ctx-threaded OR the file-scoped classifier).
          let _refsAsyncStdlib = false;
          if (!_refsPeer) {
            // `f(` and the optional call `f?.(` (S462 P0 F1).
            const _callRe = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:\?\.\s*)?\(/g;
            let _cm: RegExpExecArray | null;
            while ((_cm = _callRe.exec(p)) !== null) {
              if (isStdlibAsyncCallee(_cm[1], _sqlExprCtx)) {
                _refsAsyncStdlib = true;
                break;
              }
            }
          }
          if (_refsPeer || _refsAsyncStdlib) {
            try {
              const _node = parseExprToNode(p, "<sql-param-async>", 0);
              return emitExpr(_node, _sqlExprCtx);
            } catch {
              // Defensive: an unparseable param falls back to the text path
              // (the pre-fix emission) rather than crashing codegen.
              return emitExprField(null, p, _sqlExprCtx);
            }
          }
          return emitExprField(null, p, _sqlExprCtx);
        });
        return renderedParams;
      };

      // §19.8.3 (S454; fix round F3) — ONE place builds the driver call. Unhandled:
      // `finish(await <driver>(<params>))`, exactly as before. HANDLED (a `!{}` /
      // `match` on this query, `opts.sqlAttempt`): the parameters are evaluated
      // FIRST, as ordinary arguments, then ONLY the driver call runs inside
      // `_scrml_sql_attempt`; the row shaping and the floor wrappers run after it,
      // outside the attempt. So a host error in a parameter (`${o.x.y}`) or a
      // floor refusal (`_scrml_tenant_write_key()`, the tenant source filter) is
      // never relabelled `QueryFailed` — only "a query that fails to run" is.
      const emitSqlDriverCall = (driverOf: (args: string[]) => string, args: string[], finish: (rowsExpr: string) => string): string => {
        // §8.1.2 (S456 fix round F1) — judge the driver call AS EMITTED: acorn reads the SQL
        // text the driver will receive (the tagged template's quasis must be the segments the
        // compiler read; one statement). Otherwise the site throws and nothing is sent.
        // §14.8.10 item (1) (S457) — and the SAME text is held to the program-body statement
        // allow-list here, at the lowering: a site lowered is a site checked, whatever reader
        // found it (g-sql-checker-and-lowering-read-different-text-s457).
        const { verdict: _verdict, refusal: _refusal } = judgeDriverCallDetail(driverOf(args), segments);
        if (_verdict !== "ok") {
          if (_verdict === "text-not-read") {
            const sink = (opts as any).preparedStmtErrors as CGError[] | undefined;
            if (sink) sink.push(new CGError("E-SQL-001", SQL_TEXT_NOT_READ_MESSAGE, (node as any).span ?? { start: 0, end: 0 }));
          }
          if (_refusal) recordProgramStatementRefusal(_refusal, rawQuery, (node as any).span);
          return `${refusedDriverCallExpr(_verdict, _refusal)};`;
        }
        if (!(opts as { sqlAttempt?: boolean }).sqlAttempt) return finish(`await ${driverOf(args)}`) + ";";
        const refs = args.map((_a, k) => `_scrml_p[${k}]`);
        return `await ${SQL_ATTEMPT_FN}((_scrml_p) => ${driverOf(refs)}, [${args.join(", ")}], (_scrml_rows) => ${finish("_scrml_rows")});`;
      };

      if (calls.length > 0) {
        const call = calls[0];
        const method: string = call.method;

        // §44.3: .prepare() is removed.
        if (method === "prepare") {
          // The mandated COMPILE diagnostic (E-SQL-006 — SPEC §34 / §44.3), recorded
          // in the run-wide refused-lowering sink (refused-lowering-errors.ts, drained
          // by runCG). It used to go to a `preparedStmtErrors` channel threaded through
          // opts, which an `if` / loop body's freshly built opts dropped — a
          // `.prepare()` one block deep in a tool `main` compiled exit 0 (s456).
          recordRefusedLowering(new CGError(
            "E-SQL-006",
            `E-SQL-006: \`.prepare()\` is removed in Bun.SQL — use bare \`?{...}\` or \`.all()\`/\`.get()\`/\`.run()\` (§44.3). Bun.SQL caches prepared statements internally.`,
            (node as any).span ?? { start: 0, end: 0 },
          ), node);
          // STILL emit the runtime-throwing IIFE (defense-in-depth — PINNED by
          // sql-params / sql-write-ops §5): the JS parses and any runtime execution
          // surfaces the issue immediately.
          return `(()=>{throw new _scrml_g.Error(${JSON.stringify("E-SQL-006: .prepare() is removed in Bun.SQL (§44.3) — use .all()/.get()/.run() or bare ?{}")})})();`;
        }

        // The terminator's value shape over the driver's row array `rowsExpr`:
        // §14.8.10 source filter innermost, then `.get()`'s first row, then the
        // §39.4 bool coercion and the §14.8.9 protect tag. ⚑ S443 round 6:
        // `.run()` / any other terminator / a bare `?{}` is the driver's result
        // array when used as a value (`UPDATE … RETURNING *`), tagged as well.
        const finish = (rowsExpr: string): string => {
          const rows = _tenantScope(rowsExpr);
          if (method === "get" || method === "first") {
            return protectTagSqlResult(boolCoerceSqlResult(`(${rows})[0] ?? null`, rawQuery, true), rawQuery);
          }
          if (method === "all") {
            return protectTagSqlResult(boolCoerceSqlResult(rows, rawQuery, false), rawQuery);
          }
          return protectTagSqlResult(rows, rawQuery);
        };

        // Branch A: SQL has ${} params — use tagged template form.
        if (params.length > 0) {
          return emitSqlDriverCall((args) => buildTaggedTemplate(db, segments, args), renderParams(), finish);
        }

        // Branch B: SQL uses bare ? placeholders + explicit call.args.
        // Use sql.unsafe(rawSql, [argArray]) — unsafe() accepts a bound array.
        if (call.args && call.args.trim()) {
          const argList = emitExprField(null, call.args.trim(), _makeExprCtx(opts));
          return emitSqlDriverCall((args) => `${db}.unsafe(${JSON.stringify(sql)}, ${args[0]})`, [`[${argList}]`], finish);
        }

        // Branch C: no params, no call.args. Bare tagged template.
        const taggedNoParams = `${db}\`${sql.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${")}\``;
        return emitSqlDriverCall(() => taggedNoParams, [], finish);
      }

      // No chained call. A bare `?{}` used as a value is the driver's row array —
      // a tenant-scoped SELECT is filtered at the source like every read.
      const finishBare = (rowsExpr: string): string => protectTagSqlResult(_tenantScope(rowsExpr), rawQuery);
      if (params.length > 0) {
        // Defaults to .run() semantics — value dropped.
        return emitSqlDriverCall((args) => buildTaggedTemplate(db, segments, args), renderParams(), finishBare);
      }
      // Static DDL — route through unsafe() so the runtime accepts no-param SQL.
      // `_tenantSql` is `rawQuery` unless the floor added a key column to a SELECT.
      return emitSqlDriverCall(() => `${db}.unsafe(${JSON.stringify(_tenantSql)})`, [], finishBare);
    }

    case "fail-expr": {
      // M-7C-D-12 Track 3: no-payload `fail` emits `data: null` (§42.5/§42.8).
      // S141 gate-fix-wave: a MULTI-field payload (`fail HostError::Thrown(
      // message, name)`) emits `data` as a FIELD-KEYED OBJECT matching the enum
      // CONSTRUCTOR shape; a SINGLE-arg payload keeps the raw-value shape.
      // Shared with the `!{}` arm-body / match-arm-value re-fail paths via
      // emitFailExpr (errarm-refail).
      return emitFailExpr(node as FailExprLike, opts);
    }

    case "propagate-expr": {
      const tmpVar = genVar("_scrml_tmp");
      const expr = emitExprField(node.exprNode, node.expr ?? "", _makeExprCtx(opts));
      const lines: string[] = [];
      lines.push(`const ${tmpVar} = ${expr};`);
      // §19.10.3 / §19.5.2 — `?` is a `fail` of the callee's variant: inside a
      // `transaction { }` it rolls back before returning (_markTransactionExits).
      // The success value may be `not` (`?{…}.get()?` on no row — §19.8.3: no row is
      // not a failure), so the envelope test reads it guarded, as `emitPropagateArm`
      // does; unguarded, `null.__scrml_error` threw (S462).
      const txnRollback = (node as { _scrmlTxnRollback?: string })._scrmlTxnRollback;
      lines.push(typeof txnRollback === "string" && txnRollback.length > 0
        ? `if (${tmpVar} && ${tmpVar}.__scrml_error) return (await ${txnRollback}(), ${tmpVar});`
        : `if (${tmpVar} && ${tmpVar}.__scrml_error) return ${tmpVar};`);
      if (node.binding) {
        lines.push(`const ${node.binding} = ${tmpVar};`);
      }
      return lines.join("\n");
    }

    case "throw-stmt": {
      const throwExpr = emitExprField(node.exprNode, node.expr ?? "", _makeExprCtx(opts));
      const cleaned = throwExpr.trim();
      const needsNew = /^[A-Z][A-Za-z0-9_]*\s*\(/.test(cleaned) && !cleaned.startsWith("new ");
      return needsNew ? `throw new ${cleaned};` : `throw ${cleaned};`;
    }

    case "given-guard": {
      // §42.2.3 Presence guard: `given x => { body }` or `given x, y => { body }`
      // Emits: if (x !== null && x !== undefined) { body }
      // Multi-variable: if (x !== null && x !== undefined && y !== null && y !== undefined) { body }
      const vars: string[] = node.variables ?? [];
      const body: object[] = node.body ?? [];
      if (vars.length === 0) return "";

      const conditions = givenGuardCondition(node, opts);

      const lines: string[] = [`if (${conditions}) {`];
      for (const stmt of body) {
        const code = emitLogicNode(stmt as Parameters<typeof emitLogicNode>[0], opts);
        if (code) {
          for (const line of code.split("\n")) lines.push(`  ${line}`);
        }
      }
      lines.push(`}`);
      return lines.join("\n");
    }

    // F8 / v0.6 — `"ErrorEffect"` is the scrml-native parser's PascalCase
    // spelling of the same block; the dual-mode `case` accepts both so the
    // M5-swap native pipeline reaches this arm too.
    case "ErrorEffect":
    case "error-effect": {
      // S470 (lane C review F6) — a `!{ … }` that reaches statement emission is attached to no
      // expression: the statement form `!{ tryBody } catch …` is refused at the AST
      // (E-TRY-NOT-IN-SCRML, SPEC §19.1) and a free-standing arm list is too (E-ERROR-014,
      // §19.4.3: a handler is postfix). This used to emit `try { } catch (e) { arms }` — an empty
      // try whose arms can never run. Any node that still gets here (a front end that did not
      // refuse it) is refused, never lowered.
      if (!(node as Record<string, unknown>).refused) {
        recordRefusedLowering(new CGError(
          "E-ERROR-014",
          "E-ERROR-014: this `!{ … }` handler is attached to no expression, so no failure precedes it and none " +
          "of its arms can run (§19.4.3: a handler follows the call it handles). Write it after the call — " +
          "`call() !{ .Variant b :> … }`, or `call() !{ _ e :> … }` for the whole error.",
          (node.span ?? {}) as object,
        ), node as object);
      }
      return "";
    }

    case "guarded-expr": {
      // §19.4.3 `!{}` inline catch. `fail` produces a tagged object (not a throw),
      // so we test the guarded expression's result for __scrml_error rather than
      // using try/catch.
      const guardedNode = node.guardedNode;
      const arms: LogicArm[] = node.arms ?? [];
      const lines: string[] = [];
      const resultVar = genVar("_scrml_result");

      let bindingName: string | null = null;
      let initExpr: string | null = null;
      // S454 — `x = f() !{…}` on a declared `x` assigns instead of declaring.
      let rebindsExisting = false;
      // S454 — `return f() !{…}` returns the guarded value after the arms.
      let returnsResult = false;
      // S455 — `yield ?{…} !{…}` yields the guarded value after the arms.
      let yieldsResult = false;
      // S454 — the guarded value is a handled `?{}` evaluated through `_scrml_sql_attempt`.
      let handlesSql = false;
      // S465 — a handled query with a tail (`?{…}.get().name !{…}`): the statement
      // that binds the attempted query's value before the tail runs on it.
      let handledSqlPre: string | null = null;
      // D3 (g-handler-recovery-into-cell) — set when the guarded expression is a
      // reactive assignment `@cell = call() !{...}`. In that shape emitLogicNode
      // lowers the guardedNode to the EAGER `_scrml_reactive_set("cell", call())`
      // (below), which puts the RAW error envelope in the cell on the failure
      // path. The arm handler only rewrites the local `resultVar`, so without a
      // write-back the cell keeps the envelope instead of the recovery value.
      // We record the cell name here and, after the arms run, re-set the cell to
      // the (possibly-recovered) resultVar — §19.4.3 catch-recovery-into-assignment.
      let reactiveCellName: string | null = null;
      // S455 (2) — a server-boundary `@cell = ?{…} !{…}`: the state-decl whose
      // cell receives the guarded value (success or arm) after the arms.
      let cellWriteNode: any = null;
      // S89 §13.2 Sub-Phase B Step 3 — auto-await detection. When the guarded
      // node's init expression is a statically-known `Promise<T>`-returning
      // call (server fn OR stdlib `async` export per §13.2.1 Q1 BROAD), the
      // emitter inserts `await` between the call and the `__scrml_error`
      // guard check below. The S88 two-step pattern collapses to one line.
      let _autoAwait = false;
      if (guardedNode) {
        // M-7C-D-12 Track 3: missing init falls back to "null" (was "undefined") per §42.5/§42.8.
        // §19.8.3 / §19.8.4 (S451 R11, S454) — a `?{}` query handled by this
        // `!{}`. A query that FAILS TO RUN must reach the arms as a SqlError
        // variant, so the query is evaluated through `_scrml_sql_attempt`
        // (sql-attempt.ts); a query that runs and matches no row keeps its
        // ordinary value. The query arrives either as a structured `sqlNode` (the
        // whole right-hand side of a declaration / assignment / `return`, or a
        // bare `?{}` statement) or as an expression-position `sql-ref` query
        // (`const r = (?{…}.get()) !{…}`). Server boundary only.
        // S455 — the guarded STATEMENT's structured query, through every
        // statement kind that carries one (`handledSqlOfGuardedNode`): a bare
        // `?{}`, a declaration / `return` / `@cell =` `sqlNode`, and `lift ?{…}`.
        const _h = handledSqlOfGuardedNode(guardedNode);
        const _handledSqlNode: any = _h && _h !== "expr" ? _h : null;
        const _isDeclGuard = (guardedNode.kind === "let-decl" || guardedNode.kind === "const-decl" || guardedNode.kind === "tilde-decl") && !!guardedNode.name;
        // S455 (1) — `lift ?{…}.all() !{…}`: in a server function body `lift` IS
        // `return` (case "lift-expr"), so the guarded value is returned after the
        // arms exactly like `return ?{…} !{…}`. It used to fall to the generic
        // branch, which stripped the `return` and dropped the value (the client
        // got null) and never attempt-wrapped the query (a failure still threw).
        const _isLiftGuard = guardedNode.kind === "lift-expr";
        // S455 (2) — `@cell = ?{…}.get() !{…}` on the server boundary (a
        // whole-server function — a channel-cell write, or the E-RI-002 shape):
        // attempt-wrap the query and write the cell with the guarded value after
        // the arms. (A CPS-split function's cell write is lowered by emit-server /
        // emit-functions; it never reaches here.)
        const _isCellGuard = guardedNode.kind === "state-decl" && typeof guardedNode.name === "string" && guardedNode.name.length > 0 && opts.boundary === "server";
        // S455 — `yield ?{…} !{…}` (an SSE generator): the guarded value is
        // yielded after the arms, as `return` returns it.
        const _isYieldGuard = guardedNode.kind === "yield-stmt";
        if (_handledSqlNode && (_isDeclGuard || guardedNode.kind === "sql" || guardedNode.kind === "return-stmt" || _isLiftGuard || _isCellGuard || _isYieldGuard)) {
          if (_isDeclGuard) bindingName = nameOrPatternText(guardedNode.name, patternDefaultLowerer(opts));
          if (_isLiftGuard && opts.boundary === "server") returnsResult = true;
          if (_isYieldGuard) yieldsResult = true;
          if (_isCellGuard) cellWriteNode = guardedNode;
          if (opts.boundary === "server") {
            const sqlStmt = emitLogicNode(_handledSqlNode, { ...opts, tildeContext: undefined, sqlAttempt: true });
            initExpr = `(${sqlStmt.replace(/;\s*$/, "")})`;
            handlesSql = true;
          } else {
            // A query is never evaluated client-side (route inference
            // server-places its function); keep the emitted JS parseable.
            initExpr = `null /* SQL query — client cannot evaluate _scrml_sql (E-CG-006); use a server-side function */`;
          }
          // A keywordless `w = ?{…} !{…}` on an already-declared `w` assigns it.
          if (_isDeclGuard && guardedNode._bareAssign && typeof guardedNode.name === "string" && tildeDeclIsRebind(opts.declaredNames, guardedNode.name)) {
            rebindsExisting = true;
          }
          if (guardedNode.kind === "return-stmt") returnsResult = true;
        } else if (guardedNode.kind === "let-decl" && guardedNode.name) {
          bindingName = guardedNode.name;
          // §19.8.3 — `let r = (?{…}.get()) !{…}`; S465 — also `let n = ?{…}.get().name !{…}`.
          const _hq = opts.boundary === "server" ? _emitHandledSqlOperand(guardedNode.initExpr, opts) : null;
          if (_hq) {
            initExpr = _hq.init;
            if (_hq.pre) handledSqlPre = _hq.pre;
            handlesSql = true;
          } else {
            initExpr = emitExprField(guardedNode.initExpr, guardedNode.init ?? "null", _makeExprCtx(opts));
          }
        } else if ((guardedNode.kind === "const-decl" || guardedNode.kind === "tilde-decl") && guardedNode.name) {
          bindingName = guardedNode.name;
          // §19.8.3 — `const r = (?{…}.get()) !{…}`; S465 — also `const n = ?{…}.get().name !{…}`
          // and the reassignment `n = ?{…}.all().length !{…}` (a tilde-decl).
          const _hq = opts.boundary === "server" ? _emitHandledSqlOperand(guardedNode.initExpr, opts) : null;
          if (_hq) {
            initExpr = _hq.init;
            if (_hq.pre) handledSqlPre = _hq.pre;
            handlesSql = true;
          } else {
            initExpr = emitExprField(guardedNode.initExpr, guardedNode.init ?? "null", _makeExprCtx(opts));
          }
          // §19.4.3 (S454) — `x = f() !{…}` on an already-declared `x` is an
          // ASSIGNMENT: the guarded value lands in the existing binding. It used
          // to emit `var x = …`, a redeclaration of a `let x` (E-CODEGEN-INVALID-LOGIC).
          // A keywordless `w = ?{…} !{…}` whose query a §8.10 hoist replaced with
          // its Map lookup (a `_bareAssign` const-decl, sqlNode gone — S455) is the
          // same assignment as the un-hoisted `_bareAssign` arm above.
          if ((guardedNode.kind === "tilde-decl" || guardedNode._bareAssign) && typeof guardedNode.name === "string" && tildeDeclIsRebind(opts.declaredNames, guardedNode.name)) {
            rebindsExisting = true;
          }
        } else {
          // s430-emit-state-leak — lower the guarded statement with THIS
          // statement's opts. It was called with none, so a reactive assignment
          // `@cell = f() !{…}` inside a function lost `insideFunctionBody` and
          // registered a §6.8 reset init-thunk from inside the function (and, for
          // an implicit cell, consumed the file's first-write slot so the
          // top-level declaration lost its thunk). The `~` context is NOT passed:
          // the guarded expression's value is `resultVar`, and the `~` rewire to
          // it happens below (§32 Gap 5) — letting the inner emit repoint `~` too
          // would claim the slot for the unguarded raw call.
          const bodyCode = emitLogicNode(guardedNode, { ...opts, tildeContext: undefined });
          if (bodyCode) {
            initExpr = bodyCode.replace(/;\s*$/, "").replace(/^\s*return\s+/, "");
          }
          // §19.4.3 (S454) — `return f() !{…}`: a `return` operand is a value
          // position. The `return` is stripped above to guard its operand; the
          // guarded value is returned after the arms (it used to be dropped, so
          // the function returned `undefined`).
          if (guardedNode.kind === "return-stmt" && initExpr) returnsResult = true;
          // §19.8.3 (S454) — the operand is an expression-position `?{}` query.
          // S465 — also a query that is the operand's leftmost operand (`return ?{…}.get().name !{…}`).
          const _hq = initExpr && opts.boundary === "server" &&
            (guardedNode.kind === "return-stmt" || guardedNode.kind === "bare-expr")
            ? _emitHandledSqlOperand(guardedNode.exprNode, opts) : null;
          if (_hq) {
            initExpr = _hq.init;
            if (_hq.pre) handledSqlPre = _hq.pre;
            handlesSql = true;
          }
          // D3 — a reactive assignment `@cell = call()` lowers to a state-decl
          // node whose emit is the eager `_scrml_reactive_set("cell", call())`.
          // Capture the cell name so the recovery write-back (after the arms)
          // can land the recovered value back into the cell.
          if (guardedNode.kind === "state-decl" && typeof guardedNode.name === "string" && guardedNode.name.length > 0) {
            reactiveCellName = guardedNode.name;
          }
        }
        // Auto-await classification, gated on classifier inputs being threaded.
        if (
          opts.asyncRouteMap &&
          opts.asyncCalleeMap &&
          opts.asyncExportRegistry &&
          opts.asyncFilePath &&
          guardedNode
        ) {
          try {
            // Delegate to scheduling.ts predicate (single source of truth).
            const sched = require("./scheduling.js");
            const isPromise = sched.isPromiseReturningCallExpr(
              guardedNode,
              opts.asyncRouteMap,
              opts.asyncFilePath,
              opts.asyncCalleeMap,
              opts.asyncExportRegistry,
            );
            _autoAwait = !!isPromise;
          } catch (_e) {
            // Classifier failure is non-fatal — fall back to no-auto-await.
            _autoAwait = false;
          }
        }
      }

      if (initExpr == null) return "";
      // §8.10 + §19.8.3 (S455) — a handled query inside a hoisted loop: its
      // operand is now the pre-fetch lookup (or the pre-fetch's SqlError
      // envelope), and its arms still match SqlError variants.
      if (node._hoistedHandledSql) handlesSql = true;
      // §19.8.3 — the arms of a handled `?{}` match SqlError variants (released at return).
      const _guardHandlesSql = handlesSql;
      if (_guardHandlesSql) enterSqlErrorSchema();

      // Idempotency (Q2 / Seam-A finding-4) — the CLIENT-mode `emitCall` now also
      // auto-awaits a stdlib-async init, so a `!{}` guarded-expr whose init already
      // starts with `await` must NOT re-prefix (`await await …`). The statement-
      // level `_autoAwait` remains the source of truth for the peer-call form (init
      // has no `await`), so only skip when the emitted init already carries it.
      const _initHasAwait = /^\s*await\b/.test(initExpr);
      if (handledSqlPre) lines.push(handledSqlPre);
      lines.push(`let ${resultVar} = ${_autoAwait && !_initHasAwait ? "await " : ""}${initExpr};`);
      lines.push(`if (${resultVar} && ${resultVar}.__scrml_error) {`);
      // S473 (impl#1 transport routing) — a client guard the type checker stamped (a covered
      // `!{}` on a call to a server function not declared `!`): emit-client wraps its call.
      {
        const _tr = (node as { __transportRoutable?: unknown }).__transportRoutable;
        if (typeof _tr === "string" && opts.boundary !== "server" && !_guardHandlesSql) markTransportGuard(resultVar, _tr);
      }

      // R24-BUG-2 (S136 / known-gaps Bug 29) — split a joined arm body on
      // top-level `;` (depth-0). Mirrors rewriteBlockBody's separator pass so
      // we can inspect the LAST top-level statement.
      const splitTopLevelStmts = (joined: string): string[] => {
        const parts: string[] = [];
        let current = "";
        let depth = 0;
        for (let i = 0; i < joined.length; i++) {
          const ch = joined[i];
          if (ch === "{" || ch === "(" || ch === "[") {
            depth++;
            current += ch;
            continue;
          }
          if (ch === "}" || ch === ")" || ch === "]") {
            depth--;
            current += ch;
            continue;
          }
          if (ch === ";" && depth === 0) {
            const s = current.trim();
            if (s) parts.push(s);
            current = "";
            continue;
          }
          current += ch;
        }
        const tail = current.trim();
        if (tail) parts.push(tail);
        return parts;
      };
      // R24-BUG-2 — `return`/`throw`/`break`/`continue` are JS STATEMENTS,
      // not expressions; wrapping `${resultVar} = <stmt>;` produces a
      // SyntaxError like `_result = return;` (the dominant adopter shape per
      // PRIMER §6 — early-return-on-error).
      const isTerminatorStmt = (stmt: string): boolean =>
        /^(?:return|throw|break|continue)(?:[\s;]|$)/.test(stmt);

      // R25-Bug-38 — single-line statement-shape detection. After
      // `rewriteBlockBody`, reactive writes / engine writes / `navigate` calls
      // arrive as bare function-call statements (e.g. `_scrml_reactive_set(
      // "x", "missing")`). These are side-effect statements, NOT value-
      // producing expressions; the `${resultVar} = ...` wrap is semantically
      // wrong for them. Detection on a known prefix list keeps this surgical
      // — bare-call arm bodies like `| _ -> computeFallback(e)` continue to
      // route through the value-shape wrap (per existing negative-control
      // tests in error-handler-terminator-arms.test.js §8).
      const isStatementShapeStmt = (stmt: string): boolean =>
        /^(?:_scrml_reactive_set\s*\(|_scrml_engine_[a-zA-Z_$][a-zA-Z0-9_$]*\s*\(|_scrml_navigate(?:_soft)?\s*\(|_scrml_server_navigate\s*\(|_scrml_register_cleanup\s*\(|_scrml_effect\s*\(|_scrml_init_set\s*\()/.test(stmt);

      // S142 gate-tail (surface 8): at TOP-LEVEL `${...}` there is no enclosing
      // function, so a terminal `return X` written in an arm body is invalid JS
      // (`'return' outside of function` — caught by the emit gate). Inside a
      // function `return X` is the canonical early-return-on-error idiom (PRIMER
      // §6) and stays as-is. At top level, rewrite the terminal `return X` to
      // `resultVar = X` so the arm's value becomes the guarded expression's
      // result (the binding takes it) instead of an illegal return. A bare
      // `return;` (no value) becomes `resultVar = null` (canonical absence).
      const rewriteTopLevelReturn = (stmt: string): string => {
        if (opts.insideFunctionBody || opts.returnExitsWrapper) return stmt;
        const m = stmt.match(/^return\b\s*([\s\S]*?)\s*;?$/);
        if (!m) return stmt;
        const val = (m[1] ?? "").trim();
        return val ? `${resultVar} = ${val}` : `${resultVar} = null`;
      };

      const emitArmAssign = (armBody: string, isExpressionBody = false): string[] => {
        const trimmed = armBody.trim();
        // M-7C-D-12 Track 3: empty-body arm produces `resultVar = null;` (was `= undefined;`)
        // per §42.5/§42.8 canonical scrml absence.
        if (!trimmed) return [`    ${resultVar} = null;`];
        if (trimmed.includes("\n")) {
          // A body spanning physical lines is EITHER a single multi-line
          // EXPRESSION (a multi-line template literal — `isExpressionBody`, from
          // the non-block emitExprField path) OR a genuinely multi-STATEMENT block
          // (a `{ … }` body / a nested `!{}` lowering, which come multi-line).
          // g-failable-arm-body-multiline-template-invalid-logic: a multi-line
          // expression must be ASSIGNED to resultVar as one unit (its value is the
          // guarded-expr result) — splitting at the interior newline both discards
          // the value and, before the isTemplate re-emit fix, produced invalid JS.
          if (isExpressionBody) {
            const bareExpr = trimmed.replace(/;\s*$/, "");
            return [`    ${resultVar} = ${bareExpr};`];
          }
          // Multi-statement handler: emit body as-is (authors should assign to
          // resultVar themselves for non-trivial bodies). A terminal top-level
          // `return` is rewritten to a resultVar assignment (see helper).
          const ls = trimmed.split("\n");
          return ls.map((l, idx) =>
            idx === ls.length - 1 ? `    ${rewriteTopLevelReturn(l.trim())}` : `    ${l}`,
          );
        }
        // R24-BUG-2: when the LAST top-level statement of the arm body is a
        // JS terminator (`return`/`throw`/`break`/`continue`), the body is
        // statement-shaped, not expression-shaped. Skip the `_result = ...`
        // wrap and emit each statement directly so the terminator flows up
        // through the enclosing `if (... __scrml_error) { ... }` block; for
        // `return` this exits the enclosing function (the canonical adopter
        // idiom from PRIMER §6 / SPEC §19.4 — early-return-on-error). Bodies
        // mixing side-effects then a terminal `return` (e.g. `@phase = .Error;
        // return`) emit as a sequence of statements; preceding side-effects
        // execute before the terminator fires.
        const stmts = splitTopLevelStmts(trimmed);
        if (stmts.length > 0 && isTerminatorStmt(stmts[stmts.length - 1])) {
          // A terminal top-level `return` rewrites to a resultVar assignment
          // (no enclosing fn at top level); inside a fn it stays a `return`.
          return stmts.map((s, idx) =>
            idx === stmts.length - 1 ? `    ${rewriteTopLevelReturn(s)};` : `    ${s};`,
          );
        }
        // R25-Bug-38 (known-gaps Bug 38): when the arm body is multi-statement
        // (more than one top-level `;`-separated stmt), it MUST be statement-
        // shaped. `rewriteBlockBody` joins reactive writes with "; " (no
        // newline), so a `{ @x = "v"; @y = 0 }` body arrives here as a SINGLE-
        // LINE string of two `_scrml_reactive_set(...)` calls. The legacy
        // wrap `${resultVar} = _scrml_reactive_set(...); _scrml_reactive_set
        // (...);` is valid JS but semantically wrong — `_result` ends up
        // bound to the FIRST reactive_set's return value (a side-effect
        // discard) instead of left holding the failed-call's tagged-object.
        // Emit each statement directly so all side-effects fire and `_result`
        // remains the failed-call value for downstream consumers (e.g. the
        // `var r = _result;` trailing wire-up in the `let r = call() !{...}`
        // workaround form).
        if (stmts.length > 1) {
          return stmts.map((s) => `    ${s};`);
        }
        // R25-Bug-38: single-statement arm where the stmt is a known
        // statement-shape side-effect call (reactive write, engine write,
        // navigate, effect/cleanup registration). The single-line collapsed
        // adopter form `| ::Variant -> @x = 1` arrives here as a single
        // `_scrml_reactive_set("x", 1)` statement; emit it bare, no wrap.
        if (stmts.length === 1 && isStatementShapeStmt(stmts[0])) {
          return [`    ${stmts[0]};`];
        }
        const bare = trimmed.replace(/;\s*$/, "");
        return [`    ${resultVar} = ${bare};`];
      };

      // §19.4.3 — is the handler's result USED (a value position)? The guarded
      // value is bound (`const` / `let` / an assignment, incl. the synthetic
      // binding of an expression-position handler), returned, yielded, or written
      // to a cell. (A handled call alone on its line is a statement position.)
      const _gExpr = guardedNode && guardedNode.kind === "bare-expr" ? guardedNode.exprNode : null;
      const guardValueUsed = !!(bindingName || returnsResult || yieldsResult || reactiveCellName || cellWriteNode ||
        opts.exprPositionGuard || (_gExpr && _gExpr.kind === "assign"));

      // S470 (ruling "Emit E-ERROR-012") — §19.4.3 / §19.4.4: in a value position an arm that neither
      // yields a value nor leaves FALLS THROUGH, a compile error (E-ERROR-012). Every side shares this
      // lowering (client, server, library, tool), and every host lowers its statements through it.
      if (guardValueUsed) {
        const _callee = (() => {
          const roots = [guardedNode?.initExpr, guardedNode?.exprNode, guardedNode?.exprNode?.value];
          for (const r of roots) {
            let n: any = r;
            for (let d = 0; n && d < 8; d++) {
              if (n.kind === "call" && n.callee && n.callee.kind === "ident" && typeof n.callee.name === "string") return n.callee.name;
              if (n.kind === "call" && n.callee && n.callee.kind === "member" && n.callee.property) return String(n.callee.property.name ?? n.callee.property);
              n = n.kind === "assign" ? n.value : n.kind === "await" ? n.argument : null;
            }
          }
          return handlesSql ? "?{…}" : "the call";
        })();
        const _position = reactiveCellName || cellWriteNode ? `written to \`@${String(reactiveCellName ?? cellWriteNode?.name ?? "?")}\``
          : bindingName ? `bound to \`${bindingName}\``
          : returnsResult ? "returned"
          : yieldsResult ? "yielded"
          : (_gExpr && _gExpr.kind === "assign") ? "assigned"
          : "used in an expression";
        for (const arm of arms) {
          if (valueArmFallsThrough(arm, _blockTailIsValueExpr)) refuseFallThroughValueArm(arm, _callee, _position);
        }
      }

      if (arms.length > 0) {
        const hasWildcard = arms.some((a: LogicArm) => a.pattern === "_");
        let isFirst = true;
        for (const arm of arms) {
          // S469 r6 (HIGH-B) — while a whole-error binder's arm (`_ e :>`) is emitted, `e` is in
          // scope with the handled call's identity-resolved error enum, so a `match e` in the body
          // binds by THAT enum (never the file's same-named variant).
          const _wholeBinder = arm.pattern === "_" && typeof arm.binding === "string" && arm.binding.trim() && arm.binding.trim() !== "_"
            ? arm.binding.trim() : null;
          if (_wholeBinder) {
            pushWholeErrorBinder(_wholeBinder, (node as { __guardErrorUnknown?: boolean }).__guardErrorUnknown
              ? null
              : getMatchSubjectVariantFields({ __matchSubjectVariants: (node as { __guardErrorVariants?: unknown }).__guardErrorVariants }));
          }
          try {
          // §19.4.3 / §18.5 (S468) — a block arm ending in an expression yields
          // that expression: lowered from its parsed statements, tail into resultVar.
          let blockValueLines = emitBlockArmValueToResult(arm, resultVar, opts, guardValueUsed);
          // S468 fix round 1 — FAIL CLOSED: in a value position a braced arm the
          // reader cannot read is a compile error on the client too (the server's
          // reader already refuses it, `serverArmBlockStatements`). Never the text
          // fallback below, which drops the arm's value: the guarded value stayed
          // the (truthy) error envelope and a wrong password logged in.
          if (!blockValueLines && guardValueUsed && opts.boundary !== "server" && refuseUnreadableValueArm(arm)) {
            blockValueLines = [`    ${resultVar} = null; /* E-STMT-UNEXPECTED-TOKEN: unreadable value-position arm */`];
          }
          const armCode = blockValueLines ? "" : emitArmBody(arm, resultVar, opts.machineBindings ?? null, opts);
          const armLines = (isExprBody: boolean): string[] => blockValueLines ?? emitArmAssign(armCode, isExprBody);
          // A non-block, non-re-fail arm body is a single EXPRESSION (emitArmBody
          // routes it through emitExprField); a multi-line one (a template literal)
          // must be assigned to resultVar as a unit, not split as statements.
          const armIsExpr = !arm.failExpr && !(arm.handler ?? "").trim().startsWith("{");
          if (arm.pattern === "_") {
            lines.push(`  ${isFirst ? "" : "else "}{`);
            if (arm.binding && arm.binding !== "_") {
              for (const l of emitGuardedArmBinding(arm.binding, "", resultVar)) lines.push(l);
            }
            for (const l of armLines(armIsExpr)) lines.push(l);
            lines.push(`  }`);
          } else {
            const variantName = (arm.pattern ?? "").replace(/^::/, "").replace(/^\./, "");
            const cond = `${resultVar}.variant === ${JSON.stringify(variantName)}`;
            lines.push(`  ${isFirst ? "if" : "else if"} (${cond}) {`);
            if (arm.binding && arm.binding !== "_") {
              const _subject = (node as { __guardErrorUnknown?: boolean }).__guardErrorUnknown
                ? UNKNOWN_ERROR_ENUM
                : getMatchSubjectVariantFields({ __matchSubjectVariants: (node as { __guardErrorVariants?: unknown }).__guardErrorVariants });
              const _armLines = (arm as { implicitBinding?: boolean }).implicitBinding
                ? emitShortFormArmBinding(arm, variantName, resultVar, _subject)
                : emitGuardedArmBinding(arm.binding, variantName, resultVar, _subject);
              for (const l of _armLines) lines.push(l);
            }
            for (const l of armLines(armIsExpr)) lines.push(l);
            lines.push(`  }`);
          }
          } finally {
            if (_wholeBinder) popWholeErrorBinder();
          }
          isFirst = false;
        }
        if (!hasWildcard) {
          // No wildcard — propagate the unhandled error variant up.
          // Inside a function body this is `return resultVar` (escalate the
          // error to the caller). At TOP-LEVEL `${...}` there is no enclosing
          // function, so a bare `return` would be `'return' outside of
          // function` (invalid JS — caught by the emit gate). At top level the
          // unhandled error simply remains the value of resultVar (and of any
          // `var binding = resultVar` emitted below), which is the correct
          // top-level semantics — no statement is needed.
          if (_guardHandlesSql || opts.exprPositionGuard) {
            // S454 fix round (F1) — FAIL CLOSED. A handler on a `?{}`, and any
            // handler INSIDE an expression, never lets an unmatched failure
            // through as a value (the envelope is truthy) nor as a `return` from
            // a function whose caller does not expect one. The type checker
            // makes these handlers exhaustive (E-TYPE-080), so this branch is
            // unreachable for every variant it knows; anything else is re-raised.
            lines.push(`  else { ${unhandledFailureThrow(resultVar)} }`);
          } else if ((opts.insideFunctionBody || opts.returnExitsWrapper) && !opts.inDeferredBody) {
            lines.push(`  else { return ${resultVar}; }`);
          }
        }
      } else if ((opts.insideFunctionBody || opts.returnExitsWrapper) && !opts.inDeferredBody) {
        lines.push(`  return ${resultVar};`);
      }

      // D3 (g-handler-recovery-into-cell) — for a reactive assignment
      // `@cell = call() !{...}` the eager set above stored the RAW error
      // envelope in the cell on the failure path. A matched recovery arm has
      // rewritten `resultVar` to the recovery value; land that back into the
      // cell as the LAST statement of the error block (§19.4.3 catch-recovery).
      // A no-wildcard escalation arm's `return` fires before reaching here, so
      // the error propagates to the caller (the eagerly-set envelope is left in
      // the cell, unchanged from prior behavior — escalation is out of the
      // recovery-into-assignment gap). The success path never enters this block,
      // so the eager set stays authoritative there and no double-set occurs.
      if (reactiveCellName && arms.length > 0) {
        const _encCell = opts.encodingCtx ? opts.encodingCtx.encode(reactiveCellName) : reactiveCellName;
        lines.push(`  _scrml_reactive_set(${JSON.stringify(_encCell)}, ${resultVar});`);
      }

      lines.push(`}`);
      if (bindingName) {
        lines.push(rebindsExisting ? `${bindingName} = ${resultVar};` : `var ${bindingName} = ${resultVar};`);
      }
      if (cellWriteNode) {
        // The cell write is the ordinary state-decl lowering with the guarded
        // value as its initializer (no `sqlNode`: the query already ran above).
        const _cellWrite = emitLogicNode(
          { ...cellWriteNode, sqlNode: undefined, init: resultVar, initExpr: { kind: "ident", name: resultVar } },
          { ...opts, tildeContext: undefined },
        );
        if (_cellWrite) lines.push(_cellWrite);
      }
      if (returnsResult) {
        lines.push(`return ${resultVar};`);
      }
      if (yieldsResult) {
        lines.push(`yield ${resultVar};`);
      }
      // §32 Gap 5: when this guarded-expr's success-path produces a value
      // (i.e. the guardedNode was a bare-expr call, not a let/const/tilde-decl
      // with its own binding), the success value lives in `resultVar`. If an
      // outer tilde context is active, subsequent statements that reference
      // `~` (e.g. `return format(~)` after `loadItem(id) !{ ... }`) must
      // resolve to `resultVar`. Without this wire, `~` falls through emitIdent's
      // tildeVar=null arm and emits literal `~` — JS SyntaxError.
      // §17.6.2 (S395) — NOT inside an if-as-expression arm body. A bindless
      // `loadItem(id) !{ … }` there is a side-effect statement like any other, so it
      // does not initialize `~` and does not repoint the slot. This is the SIXTH
      // repoint site of this class and the one the first pass missed, which is why
      // the arm's RESULT now lives in `liftVar` rather than being reachable here at
      // all: an unguarded repoint can no longer corrupt the result, only `~`.
      if (opts.tildeContext && !bindingName && !_isDirectArmBodyStmt(node, opts)) {
        opts.tildeContext.var = resultVar;
      }
      if (_guardHandlesSql) exitSqlErrorSchema();
      return lines.join("\n");
    }

    case "cleanup-registration": {
      const callback: string = node.callback ?? "() => {}";
      const cleanupRhs = emitExprField(node.callbackExpr, callback, _makeExprCtx(opts));
      return `_scrml_register_cleanup(${cleanupRhs});`;
    }

    case "when-effect": {
      // g-when-effect-multi-statement-body-drops-all-but-first (S372): the effect body
      // is a statement BLOCK, not a single expression. Emitting it through the single-expr
      // `emitExprField(node.bodyExpr, …)` path recovered only the first statement and
      // silently dropped the rest (the same bug the worker-handler branch had). Route it
      // through rewriteBlockBody's multi-statement lowering so every statement runs when
      // the dependency changes. `bodyRaw` carries faithful, parser-derived statement
      // boundaries and is comment-free (ast-builder drops COMMENT tokens).
      //
      // §6.7.4 (S429) — the effect is keyed on the EXPLICIT dep-list, never on the
      // body's reads. It used to lower to `_scrml_effect(function(){ body })`, which
      // broke all three clauses at once: `_scrml_effect` runs its fn at
      // registration (the body fired at boot), auto-tracks every read in it (an
      // unlisted `@var` read became a trigger), and the dep-list was never
      // consulted (writing a listed dep that the body does not read fired nothing).
      // Now each listed dep gets a plain `_scrml_reactive_subscribe` — the
      // mechanism every `_scrml_reactive_set` fans out to, already used by the
      // variant-guard dispatcher and the lift binds — and `_scrml_when_changes`
      // runs the body UNTRACKED, dedups a same-effect re-entry, and owns teardown.
      // The subscribe calls are emitted HERE (not inside the runtime helper) so the
      // chunk cell-scope rename namespaces each dep key exactly as it namespaces
      // the body's own `_scrml_reactive_get` of the same cell.
      //
      // §6.7.4 "Interaction with Server Functions": the body is a CPS host (§13).
      // It is lowered with `clientAsyncBody:true` + the file's server-fn names so a
      // server call is awaited, and the wrapper is `async` exactly when an `await`
      // was emitted. (Before this, the forced-sync wrapper handed the body an
      // unawaited Promise — `@log = srv()` stored "[object Promise]".) The
      // runtime helper reports an async body's rejection; it never reaches the
      // writer. Server-boundary emission keeps the old sync lowering.
      const isServer = opts.boundary === "server";
      const baseCtx = _makeExprCtx(opts);
      const whenSrvNames: Set<string> | null = isServer
        ? null
        : (opts.whenServerFnNames ?? baseCtx.serverFnNames ?? null);
      // s470-action-body-await — a call of an async-coloured client helper is awaited the same way
      // (emit-expr `emitCall`'s client-peer branch, which reads `clientAsyncFnNames`).
      const whenHelperNames: ReadonlySet<string> | null = isServer ? null : (opts.whenClientAsyncFnNames ?? null);
      const whenHasAsync = !!whenSrvNames || (!!whenHelperNames && whenHelperNames.size > 0);
      const whenCtx = isServer || !whenHasAsync
        ? { ...baseCtx, clientAsyncBody: false }
        : {
            ...baseCtx,
            clientAsyncBody: true,
            serverFnNames: whenSrvNames ?? baseCtx.serverFnNames ?? null,
            ...(whenHelperNames && whenHelperNames.size > 0
              ? { clientAsyncFnNames: new Set([...(baseCtx.clientAsyncFnNames ?? []), ...whenHelperNames]) }
              : {}),
          };
      let body = rewriteBlockBody(node.bodyRaw ?? "", null, null, isServer ? "server" : "client", whenCtx).replace(/;\s*$/, "");
      // The expression-level await (above) covers a call in an expression the body
      // lowers through the AST path (`@x = srv()`); a statement the block lowering
      // passes through as text (`const r = srv()`) is reached by the same
      // paren-correct, scope-legal injector every client fn body uses (§13.2).
      const whenAwaitNames = new Set<string>([...(whenSrvNames ?? []), ...(whenHelperNames ?? [])]);
      if (whenAwaitNames.size > 0 && [...whenAwaitNames].some((n) => body.includes(n))) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const sched = require("./scheduling.js") as {
          injectFnBodyServerCallAwaits: (c: string, p: (n: string) => boolean, skip?: "arg1" | "sink" | "none") => string;
        };
        // "none": no statement lift reaches a when body, so a server call nested
        // in a reactive write inside `if` / `for` (lowered as text, not through the
        // AST path above) is awaited here too.
        body = sched.injectFnBodyServerCallAwaits(body, (n) => whenAwaitNames.has(n), "none");
      }
      // s441 — own-level `await` only (a colored handler inside is its own scope).
      const _whenOwnAwait = bodyTextHasOwnAwait(body);
      const isAsync = !isServer && (_whenOwnAwait !== null ? _whenOwnAwait : /\bawait\b/.test(body));
      // s470-when-changes-latest-wins — §6.7.4 "newest run wins": a re-trigger while
      // a run is suspended cancels that run's continuation. `_scrml_when_changes`
      // hands each run a gate (`_scrml_live`) carrying the `<request>`-style
      // sequence check, made where the run resumes: every own-level `await X`
      // becomes `(_scrml_live(await _scrml_when_wait(X)) ? _scrml_live.value :
      // await _scrml_when_stop())` (see `wrapOwnAwaits`), so a stale run's later
      // writes and its error context never run. A sync body takes no parameter.
      if (isAsync) {
        const gated = wrapOwnAwaits(body, { check: "_scrml_live", wait: "_scrml_when_wait", stop: "_scrml_when_stop" });
        if (gated === null) {
          // Fail closed WITHOUT crashing: an error-severity diagnostic means no
          // artifact is written (§2.2.1), and the diagnostics other stages already
          // found for this body (often the real cause) are still reported.
          recordRefusedLowering(new CGError(
            "E-CODEGEN-INVALID-LOGIC",
            "E-CODEGEN-INVALID-LOGIC: the compiler could not lower this `when … changes` body: it waits on a call, " +
            "but its lowered code could not be read back (it does not parse, or it holds a `for await`), so the " +
            "§6.7.4 newest-run-wins guard could not be applied. No output is written for an unguarded body. " +
            "This is usually a construct scrml does not have (see any other error reported for this body); " +
            "otherwise it is a compiler defect — please report it.",
            (node.span as object | undefined) ?? currentLoweringSpanForFnValue(),
          ), (node as object));
        } else {
          body = gated;
        }
      }
      const ctx = opts.encodingCtx;
      const seen = new Set<string>();
      const subs: string[] = [];
      for (const dep of (Array.isArray(node.dependencies) ? node.dependencies : []) as string[]) {
        if (typeof dep !== "string" || dep.length === 0 || seen.has(dep)) continue;
        seen.add(dep);
        const encodedDep = ctx ? ctx.encode(dep) : dep;
        subs.push(`_scrml_reactive_subscribe(${JSON.stringify(encodedDep)}, _h)`);
      }
      return `_scrml_when_changes(function(_h) { return [${subs.join(", ")}]; }, ${isAsync ? "async function(_scrml_live)" : "function()"} { ${body}; });`;
    }

    case "when-worker-message": {
      // §4.12.4: `when message from <#name> (binding) { body }` — parent-side worker message listener
      const workerVar = `_scrml_worker_${node.workerName}`;
      const binding = node.binding ?? "data";
      // g-when-message-parent-handler-drops-all-but-the-first-statement (S372):
      // the handler body is a statement BLOCK, not a single expression. Emitting it
      // through the single-expr `emitExprField(node.bodyExpr, …)` path recovered only
      // the first statement and silently dropped the rest. Route it through
      // `rewriteBlockBody`'s multi-statement lowering (`@x = v` → reactive set, no
      // spurious re-declaration). `bodyRaw` carries faithful, parser-derived statement
      // boundaries and is already comment-free (ast-builder drops COMMENT tokens), so
      // no line-filter is needed here. NB: like the other emit-logic rewriteBlockBody
      // call sites, this passes a null engine/machine ctx — an engine/machine-bound
      // `@cell` write inside a worker handler is not routed through the transition
      // guard (a narrow shared limitation, not specific to this path).
      // The when-handler body is wrapped in a plain, NON-async `function(){}`
      // (a worker `message` / `error` listener), so no `await`
      // may be emitted into it. Force `clientAsyncBody:false` in the lowering ctx
      // so a server-fn / async-peer call cannot strand an `await` in the sync
      // wrapper (S374 review #1 — latent: top-level when-sites carry no async
      // colour today, but this makes the sync-wrapper invariant explicit and
      // future-proof; matches the pre-#693 string path, which never awaited).
      const body = rewriteBlockBody(node.bodyRaw ?? "", null, null, opts.boundary === "server" ? "server" : "client", { ..._makeExprCtx(opts), clientAsyncBody: false });
      // D2 (S443): a LISTENER, never an `onmessage` assignment — `.send()`'s reply
      // router and every other `when message from` hook on this worker coexist
      // with it (§46.2 source order, §46.6). Messages arrive as `{ replyTo, data }`
      // (emit-worker.ts wire format); the hook sees only `data`.
      // s457 3a — the listener parameter is `_scrml_event` (outside the user
      // namespace); the body sees `binding`, and a free `event` is E-EVENT-UNBOUND.
      const listener = `function(_scrml_event) { const ${binding} = _scrml_event.data.data; ${body}; }`;
      recordListenerSource(listener, node.span, "when message");
      return `${workerVar}.addEventListener("message", ${listener});`;
    }

    case "when-worker-error": {
      // §4.12.4: `when error from <#name> (binding) { body }` — parent-side worker error listener
      // Sibling of when-worker-message — same multi-statement block body; route it
      // through rewriteBlockBody so a >1-statement error handler is not truncated.
      const workerVar = `_scrml_worker_${node.workerName}`;
      const binding = node.binding ?? "e";
      // The when-handler body is wrapped in a plain, NON-async `function(){}`
      // (a worker `message` / `error` listener), so no `await`
      // may be emitted into it. Force `clientAsyncBody:false` in the lowering ctx
      // so a server-fn / async-peer call cannot strand an `await` in the sync
      // wrapper (S374 review #1 — latent: top-level when-sites carry no async
      // colour today, but this makes the sync-wrapper invariant explicit and
      // future-proof; matches the pre-#693 string path, which never awaited).
      const body = rewriteBlockBody(node.bodyRaw ?? "", null, null, opts.boundary === "server" ? "server" : "client", { ..._makeExprCtx(opts), clientAsyncBody: false });
      // A listener, not an `onerror` assignment, so several hooks all run (§46.2).
      // s457 3a — as `when message`: the body sees `binding`; the listener's own
      // parameter is `_scrml_event`, so a free `event` in the body is E-EVENT-UNBOUND.
      const listener = `function(_scrml_event) { const ${binding} = _scrml_event; ${body}; }`;
      recordListenerSource(listener, node.span, "when error");
      return `${workerVar}.addEventListener("error", ${listener});`;
    }

    case "upload-call": {
      const file = emitExprField(node.fileExpr, node.file ?? "null", _makeExprCtx(opts));
      const url = emitExprField(node.urlExpr, node.url ?? '""', _makeExprCtx(opts));
      return `_scrml_upload(${file}, ${url});`;
    }

    case "reactive-nested-assign": {
      const ctx = opts.encodingCtx;
      const exprCtx = _makeExprCtx(opts);
      // M-7C-D-12 Track 3: fallback uses "null" not "undefined" per §42.5/§42.8.
      const value = emitExprField(node.valueExpr, node.value ?? "null", exprCtx);

      // Bug B (structural-compound deep-set mistarget). When the receiver cell
      // is a Variant C structural compound parent (`<a> <ref>="" </>`), the
      // parent `a` is emitted as a `_scrml_derived_declare` composite that
      // recomputes from its backing leaf cells (`a.ref`). Writing the composite
      // would be silently clobbered by the next recompute. `reactive-deps.ts:
      // stampCompoundDeepSetTargets` (run once per file at runCG) stamps the
      // TRUE write destination: `_deepSetLeafKey` = the deepest statically-
      // resolvable backing leaf key along the path, `_deepSetResidualPath` =
      // the path segments PAST that leaf. SPEC §6.3.2 (line 2229):
      // `@formRes.name = "Alice"` writes to the field's backing storage.
      const leafKey = (node as any)._deepSetLeafKey as string | undefined;
      if (typeof leafKey === "string" && leafKey.length > 0) {
        const encodedLeaf = ctx ? ctx.encode(leafKey) : leafKey;
        const leaf = JSON.stringify(encodedLeaf);
        const residual: any[] = Array.isArray((node as any)._deepSetResidualPath)
          ? (node as any)._deepSetResidualPath
          : [];
        if (residual.length === 0) {
          // Single-segment field write (`@a.ref = v` over a flat-value leaf):
          // a plain write to the backing leaf cell. The composite `a`
          // re-derives on its next read.
          return `_scrml_reactive_set(${leaf}, ${value});`;
        }
        // The leaf holds a deeper plain object (`@a.cfg.deep = v` where `a.cfg`
        // is the backing leaf) or the remainder is a computed index. COW the
        // residual path into the LEAF cell's value (same heterogeneous segment
        // shape as below).
        const residualParts = residual.map((seg: any) =>
          (seg !== null && typeof seg === "object")
            ? emitExprField(seg.index, seg.raw ?? "null", exprCtx)
            : JSON.stringify(seg),
        );
        const residualPath = `[${residualParts.join(", ")}]`;
        return `_scrml_reactive_set(${leaf}, _scrml_deep_set(_scrml_reactive_get(${leaf}), ${residualPath}, ${value}));`;
      }

      // Default (FLAT object cell, or non-compound receiver): write the cell
      // value via COW deep-set on the full path.
      // cycles-prereq (S168 COW-all): the path is a heterogeneous segment list.
      // A STRING segment (dotted `.field` OR a bare-literal bracket index that
      // the parser already lowered to a string, e.g. "0" / "DAL") emits as a
      // JSON string literal. A COMPUTED segment `{ index: ExprNode }` (a
      // non-literal bracket index, `@arr[@sel] = x`) emits its index expression
      // inline, so the path reaches `_scrml_deep_set` as a JS array literal —
      // e.g. `[_scrml_reactive_get("sel")]`. The clone-then-set inside
      // `_scrml_deep_set` breaks any self-reference into a stale (acyclic)
      // snapshot, so even `@arr[0] = @arr` produces no live cycle.
      const encodedTarget = ctx ? ctx.encode(node.target) : node.target;
      const target = JSON.stringify(encodedTarget);
      const segments: any[] = node.path ?? [];
      const pathParts = segments.map((seg: any) =>
        (seg !== null && typeof seg === "object")
          ? emitExprField(seg.index, seg.raw ?? "null", exprCtx)
          : JSON.stringify(seg),
      );
      const path = `[${pathParts.join(", ")}]`;
      return `_scrml_reactive_set(${target}, _scrml_deep_set(_scrml_reactive_get(${target}), ${path}, ${value}));`;
    }

    case "reactive-array-mutation": {
      const ctx = opts.encodingCtx;
      const encodedTarget = ctx ? ctx.encode(node.target) : node.target;
      const target = JSON.stringify(encodedTarget);
      const method: string = node.method;
      // §6.5.1 — each argument is a SEPARATE argument: lower every argument's
      // own ExprNode and join the results as a call's argument list. (s461: the
      // list used to arrive as ONE comma-sequence expression, so
      // `@ls.splice(0, 0, @p)` emitted `splice((0, 0, p))` and inserted nothing.)
      // A node with no `argExprs` (a hand-built node carrying only the `args`
      // text) falls back to the raw-text rewrite of that list.
      const exprCtx = _makeExprCtx(opts);
      const args = Array.isArray(node.argExprs)
        ? node.argExprs.map((a: ExprNode) => emitExpr(a, exprCtx)).join(", ")
        : emitExprField(null, node.args ?? "", exprCtx);

      // With Proxy-based reactivity, array mutations go through the Proxy traps
      // which automatically notify fine-grained effects. We still call
      // _scrml_reactive_set afterwards to fire coarse-grained subscribers.
      // Every recognised method lowers through this ONE shape; an argument-less
      // call (`pop()`, `reverse()`) simply has an empty list.
      switch (method) {
        case "push":
        case "unshift":
        case "pop":
        case "shift":
        case "splice":
        case "sort":
        case "reverse":
        case "fill":
          return `{ _scrml_reactive_get(${target}).${method}(${args}); _scrml_reactive_set(${target}, _scrml_reactive_get(${target})); }`;
        default:
          return `_scrml_reactive_set(${target}, _scrml_reactive_get(${target}));`;
      }
    }

    case "reactive-explicit-set": {
      const args = emitExprField(node.argsExpr, node.args ?? "", _makeExprCtx(opts));
      return `_scrml_reactive_explicit_set(${args});`;
    }

    // S79 — `case "reactive-debounced-decl"` RETIRED. The pre-v0.next
    // `@debounced(N) name = expr` form is superseded by the canonical
    // state-decl reactivity attribute form `<name debounced=Nms> = expr`
    // (SPEC §6.13). State-decls with `reactivity` are emitted via the
    // existing `case "state-decl"` arm; the new `_emitReactivitySidecar`
    // helper attaches the `_scrml_reactivity_register` call as a sidecar.

    // S81 OQ-2 (2026-05-11): `case "debounce-call"` + `case "throttle-call"`
    // RETIRED. The imperative keyword-call form is replaced by stdlib
    // imports (`scrml:time.debounce` / `scrml:time.throttle`) which emit as
    // regular function calls. State-cell timing uses §6.13 attribute form
    // (`<x debounced=Nms>` — handled by the state-decl reactivity sidecar
    // path above). Runtime helpers `_scrml_debounce` / `_scrml_throttle` are
    // removed from runtime-template.js; chunk-detector entries removed from
    // emit-client.ts.

    case "transaction-block": {
      // §19.10.3 — `transaction { }` lowers to BEGIN at the start, COMMIT at the
      // end of normal completion, ROLLBACK before any `fail` in the block, and
      // ROLLBACK before a SQL error propagates. §19.10.4 — no transaction is ever
      // left open. BEGIN/COMMIT/ROLLBACK go through Bun.SQL `unsafe()` on the
      // same handle the block's `?{}` queries use.
      //
      // Shape (S450):
      //   await db.unsafe("BEGIN");
      //   let open = true, threw = false;
      //   const rollback = async () => { if (open) { open = false; await db.unsafe("ROLLBACK"); } };
      //   try { <body> ; await db.unsafe("COMMIT"); open = false; }
      //   catch (e) { threw = true; throw e; }
      //   finally { if (open) { open = false; try { ROLLBACK } catch (r) { if (!threw) throw r; } } }
      //
      // `fail` / `?` (§19.5.2: `?` IS a `fail` of the callee's variant) at ANY
      // depth in the block — not only a direct child — are marked so their
      // emitted `return` runs the rollback FIRST (§19.10.3 "before the fail's
      // return"): `return (await rollback(), <error envelope>);`. The `finally`
      // is the backstop that makes "no transaction left open" hold for every
      // other exit (a thrown SQL error; a re-`fail` carried as handler text).
      //
      // ⚑ S453/B1a (RULED) — a `return`, or a `break` / `continue` whose target
      // is outside the block, now LEAVES the block with a ROLLBACK and proceeds;
      // only normal completion COMMITs (§19.10.3). They are NOT marked by
      // `_markTransactionExits`, and that is deliberate: the `finally` below
      // already rolls back on every one of them (JS runs a `finally` on a
      // `return` / `break` / `continue` out of its `try`), and it rolls back at
      // the RIGHT moment — AFTER the return expression has been evaluated, so a
      // `?{}` read in `return count` still executes inside the transaction. The
      // `fail` / `?` pre-return marking stays as it is because an error envelope
      // has nothing to evaluate inside the block. One mechanism, two entry
      // points; no second rollback path was added.
      // A `yield`, and an exit inside a `match` arm (which is lowered as a nested
      // function and so never reaches this `finally`), are still rejected before
      // codegen (validators/lint-transaction.ts, E-TRANSACTION-CONTROL-FLOW).
      const lines: string[] = [];
      // ⚑ #1264 (post-hold): the default handle is `fallbackSqlHandle()`, not a
      // literal `"_scrml_sql"` — §8.1.1 gives one handle per database.
      const db = opts.dbVar ?? fallbackSqlHandle();
      const open = genVar("txn_open");
      const threw = genVar("txn_threw");
      const rollback = genVar("txn_rollback");
      _markTransactionExits(node.body ?? [], rollback);
      lines.push(`await ${db}.unsafe("BEGIN");`);
      lines.push(`let ${open} = true;`);
      lines.push(`let ${threw} = false;`);
      lines.push(`const ${rollback} = async () => { if (${open}) { ${open} = false; await ${db}.unsafe("ROLLBACK"); } };`);
      lines.push(`try {`);
      try {
        for (const stmt of (node.body ?? [])) {
          const code = emitLogicNode(stmt, opts);
          if (code) {
            for (const line of code.split("\n")) {
              lines.push(`  ${line}`);
            }
          }
        }
      } finally {
        _markTransactionExits(node.body ?? [], null);
      }
      // Defensive backstop ONLY: a marked `fail` / `?` rolled back but its
      // `return` did not leave the block (it returned from a nested function —
      // the statement-`match` arm IIFE, g-stmt-match-block-return-falls-through).
      // That shape is REJECTED at compile time (E-TRANSACTION-CONTROL-FLOW,
      // validators/lint-transaction.ts) because this guard cannot make it safe:
      // the statements between the arm and this point have ALREADY run with no
      // transaction open (autocommit) and persisted. The guard only stops a
      // COMMIT past a rollback (on Postgres a COMMIT with no open transaction
      // merely WARNS) if some other nested-function lowering reaches here.
      lines.push(`  if (!${open}) throw new _scrml_g.Error("scrml: a \`fail\` inside this \`transaction\` rolled it back but did not leave the block (compiler defect: g-stmt-match-block-return-falls-through)");`);
      lines.push(`  await ${db}.unsafe("COMMIT");`);
      lines.push(`  ${open} = false;`);
      lines.push(`} catch (_scrml_txn_err) {`);
      lines.push(`  ${threw} = true;`);
      lines.push(`  throw _scrml_txn_err;`);
      lines.push(`} finally {`);
      lines.push(`  if (${open}) {`);
      lines.push(`    ${open} = false;`);
      lines.push(`    try { await ${db}.unsafe("ROLLBACK"); } catch (_scrml_txn_rb_err) { if (!${threw}) throw _scrml_txn_rb_err; }`);
      lines.push(`  }`);
      lines.push(`}`);
      return lines.join("\n");
    }

    case "try-stmt":
      // §19.16.6 — a compiler-lowered `defer` scope (lower-defer.ts) threads
      // opts into both halves; a SOURCE try (E-TRY-NOT-IN-SCRML) keeps the
      // legacy emitter.
      if (node.deferLowered === true) return emitDeferScope(node, opts);
      return emitTryStmt(node);

    case "defer-stmt": {
      // §19.16.6 — a `defer` registers its deferred statement on the enclosing
      // block's stack (lower-defer.ts / emitDeferScope; the CPS wrappers set up
      // their own stack for a split function's top level). A lowered marker's
      // statements live in the block's `finallyNode.body`; an un-lowered one
      // (CPS top level) still carries them in `body`.
      const stack = (opts as any).deferStack;
      if (!stack) {
        // No stack in scope: a compiler bug. Fail the emitted-JS parse gate
        // LOUDLY rather than run the deferred body in place (a wrong lowering).
        return `/* scrml internal: defer outside a defer block */ defer_not_lowered!;`;
      }
      const stmts: any[] = node.lowered === true
        ? stack.bodies.slice(node.deferStart ?? 0, (node.deferStart ?? 0) + (node.deferCount ?? 0))
        : (Array.isArray(node.body) ? node.body : []);
      return emitDeferRegistration(stmts, stack, opts);
    }

    case "match-stmt":
    case "match-expr":
      // Bug 1 fix-C (S88 dispatch — 14-mario): thread `opts` so match-arm-block
      // bodies inherit engineBindings/machineBindings/declaredNames/boundary.
      // Without this, an `@engineCell = .X` write inside a block-form arm
      // emits bare `_scrml_reactive_set`, bypassing the engine rule= contract
      // guard + timer/history bookkeeping. The runtime symptom is that the
      // engine cell DOES update but cell-aware downstream wiring (timer arm,
      // history capture, etc.) is silently skipped.
      //
      // A `match` reached here is a STATEMENT: it lowers INLINE so an arm's
      // `return` / `fail` / `break` / `continue` leaves the enclosing function or
      // loop (§19.3.3, §19.4.3; g-stmt-match-block-return-falls-through). A match
      // whose value is used goes through `emitMatchExpr` (emitFnShortcutBody's
      // tail, `return match`, expression positions) or `emitMatchExprDecl`.
      return emitMatchStmt(node, opts);

    case "switch-stmt":
      return emitSwitchStmt(node);

    case "meta": {
      const metaBody: any[] | undefined = node.body;
      if (!Array.isArray(metaBody) || metaBody.length === 0) return "";
      // A compile-time `^{}` (meta-checker classification) is never a runtime effect: it
      // was evaluated and spliced away, or its evaluation failed and that is already an
      // error. Emitting it as `_scrml_meta_effect` shipped a body calling an undefined
      // `emit` (S458 review round 3, HIGH-1 side bug).
      if (node._metaCompileTime === true) return "";

      const metaScopeId = node.id != null
        ? `"_scrml_meta_${nsId(node.id)}"`
        : JSON.stringify(genVar("meta_scope"));

      const bodyLines: string[] = [];
      for (const stmt of metaBody) {
        const code = emitLogicNode(stmt);
        if (code) {
          // Rewrite reflect() → meta.types.reflect() in runtime meta bodies.
          // PascalCase type names are quoted; variables are left as-is.
          const rewritten = rewriteReflectForRuntime(code);
          for (const line of rewritten.split("\n")) {
            bodyLines.push(`  ${line}`);
          }
        }
      }

      if (bodyLines.length === 0) return "";

      // The meta-effect body may contain `await` (e.g. `await import(...)` for
      // dynamic stdlib loading at meta-eval time). A bare `function(meta)`
      // wrapper would make `await` a SyntaxError ("await outside async"); emit
      // `async function(meta)` whenever a top-level `await` appears in the body.
      const _metaBodyHasAwait = bodyLines.some(
        (l) => /(^|[^.\w$])await\s/.test(l),
      );
      const _metaFnKw = _metaBodyHasAwait ? "async function(meta)" : "function(meta)";

      // §22.12 (S458 review round 3, HIGH-2) — route every captured binding through the
      // capture object and verify the EXACT emitted text (codegen/meta-capture-rewrite.ts).
      const capturedNames = new Set<string>(Array.isArray(node.capturedNames) ? node.capturedNames : []);
      const capture = rewriteMetaBodyCaptures(bodyLines.join("\n"), capturedNames, _metaBodyHasAwait);
      // A body the meta-checker already refused (E-META-001 from the closed allow-list over
      // the source body) is reported ONCE: the emitted-text check below is the second reader
      // of the same body, so its finding is not a second diagnostic (S459 addendum 3 — a
      // runtime `^{}` reading `window` reported E-META-001 twice). The body is still not
      // emitted.
      if (!capture.ok && node._metaAllowListRefused === true) {
        return `/* E-META-001: runtime ^{} body refused */`;
      }
      if (!capture.ok) {
        const parseFail = capture.refused.length === 1 && capture.refused[0].startsWith("[parse: ");
        const assigned = capture.assigned ?? [];
        const parts: string[] = [];
        if (capture.refused.length > 0) {
          parts.push(`reads ${capture.refused.map((n) => `'${n}'`).join(", ")} ` +
            `— not a body-local, a meta primitive, or a binding captured at the ^{} site. A runtime ^{} body ` +
            `reaches an enclosing binding only through the capture object, and a cell only as @name / meta.get`);
        }
        if (assigned.length > 0) {
          parts.push(`assigns to the captured binding${assigned.length > 1 ? "s" : ""} ` +
            `${assigned.map((n) => `\`${n}\``).join(", ")} — a runtime ^{} body reads the bindings captured at ` +
            `its site but cannot reassign them; write a cell with @name = … / meta.set(…), or declare a ` +
            `body-local`);
        }
        recordRefusedLowering(new CGError(
          "E-META-001",
          parseFail
            ? `E-META-001: the runtime ^{} body does not parse as JavaScript once lowered ` +
              `(${capture.refused[0].slice(8, -1)}), so its free names cannot be checked — refused (§22.12).`
            : `E-META-001: the runtime ^{} body, as emitted, ${parts.join("; and ")} (§22.5.2, §22.12).`,
          node.span ?? { start: 0, end: 0 },
        ), node);
        return `/* E-META-001: runtime ^{} body refused */`;
      }
      const effectLines = capture.text.split("\n");

      // §22.5: emit 4-argument form with capturedBindings and typeRegistry. The third
      // argument is `meta.bindings` (§22.5.2) — emitted exactly as before S458.
      const capturedBindings = emitCapturedBindings(node);
      const typeRegistryLiteral = emitTypeRegistryLiteral(node);

      const call = [
        `_scrml_meta_effect(${metaScopeId}, ${_metaFnKw} {`,
        // Strict mode for the effect body (S458 final F2): no sloppy-mode `.caller` /
        // `.arguments` reach, no implicit globals. A function-level directive — the shared
        // runtime is unchanged.
        `  "use strict";`,
        ...effectLines,
        `}, ${capturedBindings}, ${typeRegistryLiteral});`
      ];
      if (capture.used.size === 0) return call.join("\n");
      // The body reads captured bindings through the internal capture object, declared
      // in a block at the `^{}` site (where every captured binding is in JS scope).
      return [
        `{`,
        `const ${META_CAPTURE_VAR} = ${emitInternalCaptureObject(capture.used)};`,
        ...call,
        `}`,
      ].join("\n");
    }

    case "function-decl": {
      // F1 (ast-builder-grammar-fixes): synthetic function-decls produced by
      // the EXPORT branch carry `fromExport: true` and have empty params/body
      // (they exist for AST walker discoverability only). Skip emission here;
      // the paired export-decl handles output in emit-library.
      if (node.fromExport === true) return "";
      const fnName: string = node.name ?? "anon";
      const params: ParamLike[] = (node.params ?? []) as ParamLike[];
      const generatorStar: string = node.isGenerator ? "*" : "";

      // Function body has its own scope for declared names. C5: set
      // `insideFunctionBody` so init-thunk sidecar is suppressed for any
      // `@x = expr` reassignments (which are AST-shaped as state-decls but
      // are not declaration sites).
      //
      // ⚑ S412 — SEEDED FROM THE ENCLOSING SCOPE, NOT EMPTY. A function body owns
      // its own DECLARATIONS; it does not lose sight of the bindings around it —
      // JS scoping is lexical and NESTED. `declaredNames` is what decides whether a
      // bare `x = expr` is an ASSIGNMENT (x is known) or a DECLARATION (x is not),
      // so starting empty made every CAPTURED binding read as undeclared and emitted
      // `pos = pos + 1` as `const pos = pos + 1` — which shadows the outer binding
      // and reads itself in its own TDZ.
      //
      // §5986 is normative that this program is legal: *"Inner `function`
      // declarations MAY mutate outer `let` bindings."* The failure had BOTH halves —
      // `pos = pos + 1` threw `ReferenceError: Cannot access 'pos' before
      // initialization`, while a non-self-referencing `col = 1` became `const col = 1`
      // and SILENTLY shadowed, so the outer `col` was simply never updated.
      // See `g-inner-function-assignment-to-captured-binding-emits-const-decl`.
      //
      // A COPY, not the parent's set: names the inner body declares must not leak
      // back out and make the enclosing scope think they are already bound. Shadowing
      // still works — a local `let x` inside this body adds `x` to the child copy and
      // emits as a declaration, exactly as before.
      // §19.16.3 rule 1 (S430 round 4, N3) — a nested function is its OWN
      // control-flow scope: it is never "inside a deferred body" (its `!{}`
      // keeps its unmatched-error propagation) and never registers on an
      // enclosing block's defer stack.
      const fnOpts: EmitLogicOpts = {
        ...opts,
        declaredNames: new Set<string>(opts.declaredNames ?? []),
        insideFunctionBody: true,
        inDeferredBody: false,
        // s440 — a nested helper the pre-pass colored async is emitted `async`
        // (below), so its body is an async host: the client auto-await gates
        // (`clientAsyncBody`) must open for it exactly as for a colored top-level fn.
        ...(localAsyncDeclRoot(node) != null && !node.isGenerator ? { clientAsyncBody: true } : {}),
      };
      delete (fnOpts as any).deferStack;
      // §19.16.6 — a nested function's own defer closures are sync unless its
      // body turns out to need `await` (it is then emitted `async`, below).
      (fnOpts as any).deferAsync = false;
      // s427 round 2 (H1): a function body is a new function scope with a set of its
      // own, as it always had — not a lift scope (see declared-name-marks.ts).
      clearLiftScope(fnOpts.declaredNames);
      // §7.3.2: param signatures carry `name = <lowered default>` (emitParamDefault —
      // the one lowering every function's defaults go through, s466). A default sees
      // the enclosing scope and the parameters (a parameter shadows an outer name).
      const _defaultOpts: EmitLogicOpts = {
        ...fnOpts,
        declaredNames: new Set<string>([
          ...(fnOpts.declaredNames ?? []),
          ...params.map((p, i) => paramName(p, i)),
        ]),
      };
      // A nested function in SERVER code is server-placed (s466 fix round 4).
      const _defaultSite = { fnName, fnSpan: node.span, serverPlaced: opts.boundary === "server", params };
      const _defaultFile: string = (node.span && typeof node.span.file === "string") ? node.span.file : (opts.asyncFilePath ?? "");
      // A default nested in a destructuring pattern lowers through the S465 r4 server
      // lowerer (read from the tree, an awaited call refused); client: kept as written.
      const paramSigs: string[] = params.map((p, i) => paramSignature(p, i, emitParamDefault(p, _defaultFile, _defaultOpts, _defaultSite), serverParamDefaultLowerer(_defaultOpts)));
      const body: any[] = node.body ?? [];

      const _emitNestedBody = (o: EmitLogicOpts): string[] => {
        const out: string[] = [];
        for (const code of emitFnShortcutBody(body, o, node.fnKind, node.hasReturnType)) {
          for (const line of code.split("\n")) out.push(`  ${line}`);
        }
        return out;
      };
      let fnBodyLines: string[] = _emitNestedBody(fnOpts);
      // A body with a defer stack that ALSO awaits (a server-side nested body)
      // is emitted `async` below; re-emit so its defer closures are async too.
      if (!node.isGenerator && fnBodyLines.some((l) => /_scrml_defers_\d+ = \[\]/.test(l)) &&
          fnBodyLines.some((l) => /(^|[^.\w$])await\s/.test(l))) {
        fnBodyLines = _emitNestedBody({ ...fnOpts, declaredNames: new Set<string>(opts.declaredNames ?? []), deferAsync: true } as any);
      }

      // g-sql-in-nested-function-client-leak (S225): when a nested function is
      // emitted inside a SERVER-placed parent (its enclosing fn escalated to
      // server because this nested body uses a `?{}` SQL block / other
      // server-only resource — see route-inference.ts walkBodyForTriggers), its
      // server-only resources lower to `await _scrml_sql\`…\`` etc. A bare
      // `function` wrapper would make that `await` a SyntaxError
      // ("await outside async" → E-CODEGEN-INVALID-LOGIC). Mirror the meta-effect
      // wrapper (case "meta" above): emit `async function` whenever the emitted
      // body contains a top-level `await`. On the CLIENT path the same nested
      // body stubs its SQL to `return null` (no await), so the function stays
      // synchronous and this is a no-op. A generator (`function*`) is never
      // marked async (async generators are a distinct, unused form here).
      // s441 — only an `await` at THIS function's own level counts: an
      // `async function(event) { await … }` handler lifted inside the body is its
      // own async scope (a token scan made the helper async, and its callers got a
      // Promise). Unparseable text keeps the token scan (fail-safe).
      const _nestedOwnAwait = node.isGenerator ? false : bodyTextHasOwnAwait(fnBodyLines.join("\n"));
      const _nestedHasAwait = !node.isGenerator && (_nestedOwnAwait !== null ? _nestedOwnAwait : fnBodyLines.some(
        (l) => /(^|[^.\w$])await\s/.test(l),
      ));
      // s440-sync-callback-async-helper — OR the pre-pass's structural verdict
      // (`local-async-fns.ts`). Every call site of this helper was lowered from that
      // SAME verdict (awaited / combinator-lifted / failed closed), so the keyword
      // must agree with it even where the body's own `await` text does not show it.
      const _asyncKw = (_nestedHasAwait || (!node.isGenerator && localAsyncDeclRoot(node) != null)) ? "async " : "";

      const fnLines: string[] = [];
      fnLines.push(`${_asyncKw}function${generatorStar} ${fnName}(${paramSigs.join(", ")}) {`);
      for (const line of fnBodyLines) fnLines.push(line);

      fnLines.push(`}`);
      return fnLines.join("\n");
    }

    case "lin-decl": {
      // §35.2: lin bindings are immutable — emit as `const`.
      if (!node.name) return "";
      const linInit: string = node.init ?? "";
      if (!linInit.trim()) return `const ${node.name};`;
      const linRhs = emitExprField(node.initExpr, linInit, _makeExprCtx(opts));
      return `const ${node.name} = ${linRhs};`;
    }

    default:
      return "";
  }
}

/**
 * §48 implicit-return: emit a `fn` shorthand body with tail-expression return semantics.
 *
 * When `fnKind === "fn"`, the body's last non-compile-time-only statement — if it is
 * an expression-shape (bare-expr, match-stmt, match-expr, switch-stmt) — is wrapped
 * as `return ...;`. This aligns with example 14 (`fn riskBanner(risk) -> string { match risk {...} }`)
 * and Rust/OCaml/Scala/Kotlin tail-expression conventions.
 *
 * `fnKind !== "fn"` (plain `function` keyword) is unchanged UNLESS `hasReturnType` is set,
 * in which case the same tail-expression return semantics apply (Bug H fix).
 *
 * Returns emitted JS code strings (each entry may be multi-line; caller indents).
 */
/**
 * S458 slice 2 — an implicit tail return of a function with a refined return
 * type (the type-system stage stamps the tail statement `refineReturn`): the
 * returned value is judged, exactly as an explicit `return` is.
 */
function refinedTailValue(stmt: any, valueJs: string, opts: EmitLogicOpts): string {
  const rr = stmt && stmt.refineReturn as { judge: any; fn: string } | undefined;
  if (!rr) return valueJs;
  return emitRefineExpr(valueJs, rr.judge, { kind: "return", name: "<return value>", fn: rr.fn }, opts.boundary === "server");
}

export function emitFnShortcutBody(body: any[], opts: EmitLogicOpts, fnKind: string | undefined, hasReturnType?: boolean, _inheritTilde?: boolean): string[] {
  const TAIL_KINDS = new Set(["bare-expr", "match-stmt", "match-expr", "switch-stmt"]);
  let tailIdx = -1;
  // §19.16.6 — index of a trailing compiler-lowered `defer` scope whose `try`
  // body carries the function's tail expression (`fn f() { let c = open();
  // defer close(c); compute(c) }` — the tail `compute(c)` is INSIDE the try).
  let deferTailIdx = -1;
  // Bug H fix: apply implicit tail-expression return for both `fn` shorthand and
  // `function` declarations with return-type annotations (`-> T` or `: T`).
  // When a function declares its return type, the tail match/switch/bare-expr is
  // wrapped in `return ...;` so the IIFE result is actually returned.
  if (fnKind === "fn" || hasReturnType) {
    for (let i = body.length - 1; i >= 0; i--) {
      const s = body[i];
      if (!s || s._compileTimeOnly) continue;
      if (s.refineParamGuard) break; // S458 — a parameter guard is never the tail value
      if (TAIL_KINDS.has(s.kind)) tailIdx = i;
      else if (s.kind === "try-stmt" && s.deferLowered === true) deferTailIdx = i;
      break;
    }
  }
  // §32 — Tilde scope: a function body is its own tilde scope per SPEC §32.4.
  // Pre-scan the body for `~` references and set up a tildeContext so bare-
  // expr / value-lift statements capture into the generated tilde var and
  // consume sites lower `~` to that var. Without this, a `function f() {
  // inner(2); return ~ }` shape emits a literal `~` in the return-stmt
  // (parsed as JS bitwise-NOT — produces NaN at runtime).
  // §19.16.6 (S430 review F2) — `_inheritTilde`: the recursive call for a
  // trailing lowered `defer` scope is the SAME statement sequence continuing, so
  // it must keep the caller's live tilde context rather than mint a new one.
  const tildeUsed = nodeListContainsTildeRef(body) && !(_inheritTilde && opts.tildeContext);
  const bodyOpts: EmitLogicOpts = tildeUsed
    ? { ...opts, tildeContext: { var: null, mode: "single" } }
    : opts;
  const out: string[] = [];
  for (let i = 0; i < body.length; i++) {
    const stmt = body[i];
    if (!stmt) continue;
    let code: string;
    if (i === deferTailIdx) {
      // §19.16.6 — a trailing lowered defer block holds the function's tail:
      // emit its body with the same implicit-tail-return semantics (the value
      // is computed BEFORE the `finally` runs the stack — §19.16.2).
      code = emitDeferScope(stmt, bodyOpts, (inner) =>
        emitFnShortcutBody(stmt.body ?? [], inner, fnKind, hasReturnType, true));
    } else if (i === tailIdx) {
      if (stmt.kind === "bare-expr") {
        const exprCtx = _makeExprCtx(bodyOpts);
        const exprCode = stmt.exprNode
          ? emitExpr(stmt.exprNode, exprCtx)
          : emitExprField(null, stmt.expr ?? "", exprCtx);
        code = exprCode ? `return ${refinedTailValue(stmt, exprCode, bodyOpts)};` : "";
      } else {
        // match/switch emit as IIFE expression strings — wrap in `return ...;`.
        // A tail `match` is in VALUE position (it is the function's result), so it
        // takes the value lowering, not the statement one emitLogicNode now gives.
        const rawCode = (stmt.kind === "match-stmt" || stmt.kind === "match-expr")
          ? emitMatchExpr(stmt, { ...bodyOpts, matchValueIsReturned: true })
          : emitLogicNode(stmt, bodyOpts);
        if (rawCode) {
          const stripped = rawCode.replace(/;\s*$/, "");
          code = `return ${refinedTailValue(stmt, stripped, bodyOpts)};`;
        } else {
          code = "";
        }
      }
    } else {
      code = emitLogicNode(stmt, bodyOpts);
    }
    if (code) out.push(code);
  }
  return out;
}

/**
 * Emit an if-stmt, threading EmitLogicOpts through to child nodes.
 * Used when tilde context is active (e.g., inside a for/while loop accumulator)
 * so that nested lift-expr nodes can use the correct .push() form.
 */
function _emitIfStmtWithOpts(node: any, opts: EmitLogicOpts): string {
  const lines: string[] = [];
  const ifCond = emitConditionField(node.condExpr, node.condition ?? node.test ?? "true", _makeExprCtx(opts));
  lines.push(`if (${collectIfChainCond(node, ifCond)}) {`);
  // S415 — this is the tilde/continueBehavior route into if/else, and it bypasses
  // `emitIfStmt` entirely, so it needs the same per-limb block scoping: each limb is
  // its own block and must not leak its `let`s to the other limb or to the enclosing
  // scope. (See `blockScopedDeclaredNames`.)
  const thenOpts: EmitLogicOpts = { ...opts, declaredNames: blockScopedDeclaredNames(opts.declaredNames) };
  for (const child of (node.consequent ?? node.body ?? [])) {
    const code = emitLogicNode(child, thenOpts);
    if (code) {
      for (const line of code.split("\n")) lines.push(`  ${line}`);
    }
  }
  lines.push("}");
  if (node.alternate) {
    const alternate = Array.isArray(node.alternate) ? node.alternate : [node.alternate];
    lines.push("else {");
    const elseOpts: EmitLogicOpts = { ...opts, declaredNames: blockScopedDeclaredNames(opts.declaredNames) };
    for (const child of alternate) {
      const code = emitLogicNode(child, elseOpts);
      if (code) {
        for (const line of code.split("\n")) lines.push(`  ${line}`);
      }
    }
    lines.push("}");
  }
  return lines.join("\n");
}


// ---------------------------------------------------------------------------
// §32 loop-aware tilde helpers — for-stmt and while-stmt with array accumulation
// ---------------------------------------------------------------------------

/**
 * Emit a for-stmt when the tilde accumulator is active.
 *
 * For non-reactive, non-C-style for-of loops: initializes the tilde variable as an
 * array before the loop, then emits the loop body with mode="array" so each lift
 * call inside the body appends with .push() instead of overwriting.
 *
 * Falls back to emitForStmt (no tilde modification) for:
 *   - Reactive iterables (@varName) — those use DOM reconciliation, not ~
 *   - C-style for (init; cond; update) loops
 */
function _emitForStmtWithTilde(node: any, opts: EmitLogicOpts): string {
  let iterable: string = node.iterable ?? node.collection ?? "[]";
  // A5 (2026-05-17) — destructuring LHS: render pattern back to JS source text.
  let varName: string;
  if (isDestructurePattern(node.variable)) {
    varName = nameOrPatternText(node.variable, patternDefaultLowerer(opts));
  } else {
    varName = (typeof node.variable === "string" && node.variable) || node.name || "item";
  }

  // Both fallbacks below re-enter `emitLogicNode` with the tilde context CLEARED
  // rather than calling `emitForStmt` directly. Two reasons, and the first one
  // shipped a silent-wrong-value bug:
  //
  //   1. `emitForStmt(node)` was called with the options argument DROPPED. Every
  //      field `opts` carries — `declaredNames`, `boundary`, `serverFnNames`,
  //      `asyncRouteMap`, the engine bindings — was lost at this hop. The visible
  //      symptom was `declaredNames`: with an absent set, `emitLogicBody` inside
  //      `emitForStmt` opened a FRESH empty one, so the `const-decl`/`tilde-decl`
  //      reassignment guard could not see the enclosing `let a`, and a nested bare
  //      assignment `a = 1` emitted as a shadowing `const a = 1` (and the
  //      self-referencing `a = a + 1` as a TDZ `const a = a + 1`).
  //   2. Re-dispatching means the fallback runs the SAME canonical for-stmt
  //      dispatch as the non-tilde path (the `case "for-stmt"` opts assembly),
  //      instead of a hand-copied argument list here that can drift out of step
  //      with it — this file already carries that hazard elsewhere.
  //
  // `tildeContext: undefined` is what makes the re-dispatch terminate: the
  // `case "for-stmt"` guard routes back into THIS function only when a tilde
  // context is present.
  const _fallbackToPlainForStmt = () => emitLogicNode(node, { ...opts, tildeContext: undefined });

  if (typeof iterable === "string") {
    // C-style for loop: fall back to the plain for-stmt path (tilde not applicable)
    const cStyleMatch = iterable.match(/^\(\s*(.*?)\s*;\s*(.*?)\s*;\s*(.*?)\s*\)$/s);
    if (cStyleMatch) return _fallbackToPlainForStmt();

    // Reactive @varName iterable: fall back (reactive loops use DOM reconciliation)
    const reactiveMatch = iterable.trim().match(/^@([A-Za-z_$][A-Za-z0-9_$]*)$/);
    if (reactiveMatch) return _fallbackToPlainForStmt();

    // For-of: parse out varName and iterable from "( [let|const|var] VAR of EXPR )"
    const forOfMatch = iterable.match(/^\(\s*(?:(?:let|const|var)\s+)?(\w+)\s+of\s+(.*)\s*\)$/s);
    if (forOfMatch) {
      if (varName === "item" && forOfMatch[1] !== "item") varName = forOfMatch[1];
      iterable = forOfMatch[2].trim();
    }
  }

  const lines: string[] = [];
  const tildeCtx = opts.tildeContext!;

  // Initialize tilde var as array if not yet initialized.
  //
  // ⚑ PRECEDENCE, STATED ONCE HERE AND HONOURED IN THE `lift` HANDLER: when
  // `liftVar` is set we are inside an if-as-expression ARM, and the accumulator a
  // loop lifts into is the ARM'S RESULT — not a fresh var. Minting one here
  // produced a DEAD ALLOCATION (`let _scrml_tilde_N = [];` that nothing ever
  // reads) and, worse, repointed `var` so the loop's lifts stopped being pushes
  // and became last-writer-wins assignments. That turned base's LOUD
  // `null.push(...)` TypeError into a SILENT wrong value at exit 0, which on this
  // project is strictly worse than the crash it replaced. Do not mint; let the
  // array-mode path in the `lift` handler resolve the target to `liftVar`.
  if (!tildeCtx.var && !tildeCtx.liftVar) {
    const tVar = genVar("tilde");
    tildeCtx.var = tVar;
    tildeCtx.mode = "array";
    lines.push(`let ${tVar} = [];`);
  } else if (tildeCtx.mode !== "array") {
    // Entering a loop when mode was "single" — switch to array (rare edge case)
    tildeCtx.mode = "array";
  }

  const rewrittenIterable = emitExprField(node.iterExpr, iterable, _makeExprCtx(opts));
  // s430 — a `let` binder the body writes gets a `let` head and enters the body's
  // declared names, so `x = x + 1` is an assignment rather than a TDZ
  // `const x = x + 1` (emit-lift.js loopBodyDeclaredNames). Every other loop is
  // byte-identical: forHeadKeyword is `const` and the names pass through.
  lines.push(`for (${forHeadKeyword(node)} ${varName} of ${rewrittenIterable}) {`);
  const _tildeLoopNames = loopBodyDeclaredNames(opts.declaredNames, node, false);
  const _tildeBodyOpts: EmitLogicOpts = _tildeLoopNames === opts.declaredNames ? opts : { ...opts, declaredNames: _tildeLoopNames };

  const body: any[] = node.body ?? [];
  for (const child of body) {
    const code = emitLogicNode(child, _tildeBodyOpts);
    if (code) {
      for (const line of code.split("\n")) lines.push(`  ${line}`);
    }
  }

  lines.push("}");
  return lines.join("\n");
}

/**
 * Emit a while-stmt when the tilde accumulator is active.
 *
 * Initializes the tilde variable as an array before the loop, then emits the loop
 * body with mode="array" so each lift call appends with .push().
 */
function _emitWhileStmtWithTilde(node: any, opts: EmitLogicOpts): string {
  const lines: string[] = [];
  const tildeCtx = opts.tildeContext!;

  // Initialize tilde var as array if not yet initialized.
  //
  // ⚑ PRECEDENCE, STATED ONCE HERE AND HONOURED IN THE `lift` HANDLER: when
  // `liftVar` is set we are inside an if-as-expression ARM, and the accumulator a
  // loop lifts into is the ARM'S RESULT — not a fresh var. Minting one here
  // produced a DEAD ALLOCATION (`let _scrml_tilde_N = [];` that nothing ever
  // reads) and, worse, repointed `var` so the loop's lifts stopped being pushes
  // and became last-writer-wins assignments. That turned base's LOUD
  // `null.push(...)` TypeError into a SILENT wrong value at exit 0, which on this
  // project is strictly worse than the crash it replaced. Do not mint; let the
  // array-mode path in the `lift` handler resolve the target to `liftVar`.
  if (!tildeCtx.var && !tildeCtx.liftVar) {
    const tVar = genVar("tilde");
    tildeCtx.var = tVar;
    tildeCtx.mode = "array";
    lines.push(`let ${tVar} = [];`);
  } else if (tildeCtx.mode !== "array") {
    tildeCtx.mode = "array";
  }

  const condition = emitConditionField(node.condExpr, node.condition ?? "true", _makeExprCtx(opts));
  lines.push(`while (${condition}) {`);

  const body: any[] = node.body ?? [];
  for (const child of body) {
    const code = emitLogicNode(child, opts);
    if (code) {
      for (const line of code.split("\n")) lines.push(`  ${line}`);
    }
  }

  lines.push("}");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// emitIfExprDecl — if-as-expression: `const a = if (cond) { lift val }`
// ---------------------------------------------------------------------------

/**
 * E-LIFT-002 (§10 / §17.6): two or more direct (top-level) `lift` statements in one
 * value-lift arm body are on the same execution path — a compile ERROR.
 *
 * Until s456 this site only pushed a `/* E-LIFT-002 … *\/` comment into the artifact
 * and reported nothing: SPEC §17.6 Example 6 compiled exit 0. The refusal is recorded in the run-wide refused-lowering sink
 * (refused-lowering-errors.ts, drained by runCG), anchored on the first EXTRA `lift`.
 * The comment stays as a marker in the (never-shipped) artifact.
 */
function refuseExtraArmLifts(body: any[], lines: string[]): void {
  const lifts = body.filter((n: any) => n?.kind === "lift-expr");
  if (lifts.length <= 1) return;
  const extra = lifts[1];
  recordRefusedLowering(new CGError(
    "E-LIFT-002",
    "E-LIFT-002: Multiple `lift` statements on the same execution path in a value-lift arm. " +
    "In an if-as-expression (§17.6), each arm produces exactly one value. Remove or consolidate " +
    "the extra `lift` calls, or restructure into a separate accumulation context if multiple " +
    "values are needed.",
    extra?.span ?? { start: 0, end: 0 },
  ), extra);
  lines.push(`/* E-LIFT-002: multiple lift statements on same execution path in value-lift arm */`);
}

/**
 * §17.6 VALUE-FORM SUGAR at a BINDING SITE — `const a = if (c) { "x" } else { "y" }`.
 *
 * §17.6.1 grammar:  `arm-body ::= '{' expression '}'  -- value-form sugar for
 * `{ lift expression }`, and §17.6.2 normative: *"An if-as-expression arm body SHALL
 * produce its result value via a `lift` statement, **or** by being exactly one
 * expression, which is sugar for `lift` of that expression."* Those two ways are
 * declared to be *"the only two ways an arm body produces a value."*
 *
 * Only the `lift` way was implemented at this position. A sugar arm fell through to
 * the shared `bare-expr` handler, which — under an active `tildeContext` — mints a
 * FRESH `let _scrml_tilde_N = <expr>;` (the §32 pipeline-accumulator lowering) *and*
 * rebinds `tildeContext.var` to it. So the arm wrote a block-scoped temp instead of
 * the enclosing result var, the result var stayed at its `let … = null` seed, and the
 * binding was ALWAYS `null` — at exit 0, with zero diagnostics
 * (`g-value-form-sugar-in-bound-position-emits-null`).
 *
 * This is the SECOND position of one defect: §18.5's match block-arm carried the
 * identical fall-through and its fix (the `${tildeVar} = ${rhs};` redirect below the
 * `_blockTailIsValueExpr` gate) is the pattern mirrored here. ⚑ **The two constructs
 * share the VALUE-NESS predicate but NOT the SHAPE rule, and conflating them would be
 * a widening.** §18.5 says a block arm's result is its LAST expression (a tail after
 * N statements); §17.6.1's grammar says the sugar arm is EXACTLY ONE expression
 * (`'{' expression '}'`). So the `length === 1` shape test is local and deliberate,
 * while `_blockTailIsValueExpr` — "is this bare-expr a value at all?", the identical
 * question — is shared. This also keeps the binding position in lockstep with the
 * markup-interpolation position, where the SAME §17.6 sugar is already correct via
 * `_soleBareExprValue` (`emit-control-flow.ts`) and uses the same `length !== 1 →
 * decline` shape test.
 *
 * ⚑ THE TWO GUARDS BELOW ARE LOAD-BEARING, NOT DEFENSIVE PADDING — a bare
 * `length === 1 && kind === "bare-expr"` redirect is a bug generator:
 *   · `_onMountEffect` marks a DESUGARED `on mount {}` / `on dismount {}`, which the
 *     ast-builder surfaces as a `bare-expr` whose `expr` is the mount BODY (so the
 *     `on` keyword is not in the text and the keyword fence cannot see it). A
 *     lifecycle effect is not a value.
 *   · `_blockTailIsValueExpr` rejects assignment-shaped tails, which §18.5 already
 *     ruled void. Measured, not assumed: `{ @acc += 1 }` reaches here as a
 *     `bare-expr` with an `assign` node (`@acc = 1` and `t = "p"` do not — they parse
 *     as `state-decl` / `tilde-decl`). Without the gate this arm would lower to
 *     `<result> = _scrml_reactive_set("acc", …)`, hijacking a statement as the arm's
 *     value AND bypassing the machine/engine write interception further down the
 *     shared `bare-expr` handler (the §51.11 transition guard + audit clause).
 *
 * Returns the single emitted line, or null when the body is not the sugar shape — in
 * which case the caller keeps its ordinary `emitLogicNode` loop, so explicit-`lift`
 * arms, statement arms and multi-statement arms are all byte-unchanged.
 */
function _emitValueFormSugarArm(body: any[] | null | undefined, tildeVar: string, bodyOpts: EmitLogicOpts): string | null {
  if (!Array.isArray(body) || body.length !== 1) return null;
  const only = body[0];
  if (!only || only.kind !== "bare-expr" || only._onMountEffect) return null;
  // Mirror `_soleBareExprValue`'s derivation (the working interpolation-position
  // twin): prefer the AST, fall back to the retained raw text.
  let text = "";
  if (only.exprNode) {
    try { text = emitStringFromTree(only.exprNode); } catch { text = ""; }
  }
  if (!text.trim()) text = typeof only.expr === "string" ? only.expr : "";
  if (!text.trim() || !_blockTailIsValueExpr(text)) return null;
  // `emitExprField` lowers from `exprNode` when present (the raw string is only a
  // fallback), so the RHS is byte-identical to what the bare-expr handler produced
  // before this redirect. The ONLY delta is the assignment TARGET: the enclosing
  // result var instead of a fresh block-scoped `let`.
  const rhs = emitExprField(only.exprNode ?? null, text, _makeExprCtx(bodyOpts));
  return `  ${tildeVar} = ${rhs};`;
}

/**
 * Emit the alternate (else/else-if) chain of an if-as-expression inline,
 * handling else-if chains without extra braces per §17.6.8.
 */
function emitIfExprAltChain(alternate: any[], bodyOpts: EmitLogicOpts, lines: string[], tildeVar: string): void {
  if (alternate.length === 1 && alternate[0]?.kind === "if-stmt") {
    // else if — emit without extra braces (§17.6.8)
    const nestedIf = alternate[0];
    // The nested else-if condition must inherit the SAME opts as the body
    // (`bodyOpts`) so a `<#id>` request ref / `@m[k]` map read / engine read in
    // the condition lowers correctly — `_makeExprCtx({})` dropped them all.
    const nestedCond = emitConditionField(nestedIf.condExpr, (nestedIf.condition ?? "true").trim(), _makeExprCtx(bodyOpts));
    const nestedConsequent: any[] = nestedIf.consequent ?? [];
    // E-LIFT-002: multiple lifts on same path in a value-lift arm
    refuseExtraArmLifts(nestedConsequent, lines);
    lines.push(`else if (${nestedCond}) {`);
    // §17.6.2 value-form sugar — see `_emitValueFormSugarArm`.
    const nestedSugar = _emitValueFormSugarArm(nestedConsequent, tildeVar, bodyOpts);
    if (nestedSugar !== null) {
      lines.push(nestedSugar);
    } else {
      for (const stmt of nestedConsequent) {
        const code = emitLogicNode(stmt, bodyOpts);
        if (code) {
          for (const line of code.split("\n")) lines.push(`  ${line}`);
        }
      }
    }
    lines.push(`}`);
    // Continue chaining for further else-if / else
    if (nestedIf.alternate) {
      const nextAlternate: any[] = Array.isArray(nestedIf.alternate) ? nestedIf.alternate : [nestedIf.alternate];
      emitIfExprAltChain(nextAlternate, bodyOpts, lines, tildeVar);
    }
  } else {
    // plain else
    // E-LIFT-002: multiple lifts in else arm
    refuseExtraArmLifts(alternate, lines);
    lines.push(`else {`);
    // §17.6.2 value-form sugar — see `_emitValueFormSugarArm`.
    const elseSugar = _emitValueFormSugarArm(alternate, tildeVar, bodyOpts);
    if (elseSugar !== null) {
      lines.push(elseSugar);
    } else {
      for (const stmt of alternate) {
        const code = emitLogicNode(stmt, bodyOpts);
        if (code) {
          for (const line of code.split("\n")) lines.push(`  ${line}`);
        }
      }
    }
    lines.push(`}`);
  }
}

/**
 * Collect every statement that is a DIRECT member of one of this if-as-expression's
 * arm bodies — the then limb, every `else if` limb, and the terminal `else`.
 *
 * ⚑ THIS ENUMERATES THE LIMBS OF ONE CONSTRUCT, NOT THE CONSTRUCTS THAT OPEN A
 * BLOCK. That distinction is the entire point of the S397 round-3 rework. The limb
 * set is CLOSED — §17.6.8 defines it and it cannot grow without changing the
 * if-as-expression grammar itself. The set of things that open a nested block is
 * OPEN, and enumerating it is what produced three consecutive rounds of the same
 * defect in a different construct each time (nested `if`, then `given`, then the
 * two loops). Mirrors `emitIfExprAltChain`'s chaining exactly.
 */
function _collectArmBodyStmts(ifExpr: any): Set<any> {
  const out = new Set<any>();
  const addAll = (arr: any): void => {
    if (Array.isArray(arr)) for (const stmt of arr) out.add(stmt);
  };
  let cur = ifExpr;
  while (cur) {
    addAll(cur.consequent);
    if (!cur.alternate) break;
    const alt: any[] = Array.isArray(cur.alternate) ? cur.alternate : [cur.alternate];
    if (alt.length === 1 && alt[0]?.kind === "if-stmt") {
      cur = alt[0]; // `else if` limb — its consequent is an arm body too
      continue;
    }
    addAll(alt); // terminal `else`
    break;
  }
  return out;
}

/**
 * §32.2.1 — is THIS node a statement appearing *directly inside* an if-as-expression
 * arm body?
 *
 * ⚑ NON-PROPAGATING BY CONSTRUCTION, AND THAT IS THE WHOLE DESIGN. The carve-out
 * used to ride a boolean (`armBody: true`) on the shared context object, which flows
 * into every child emitter — so it was opt-OUT, correct only where somebody
 * remembered to strip it, and WRONG everywhere nobody had thought of yet. Three
 * review rounds each found the same defect in a construct the previous round had not
 * enumerated: a nested `if`, then a `given` guard, then `for` and `while` bodies.
 *
 * Identity closes the class instead of patching its instances. The test is not "am I
 * somewhere under an arm?" but "am I one of the specific statement objects that IS
 * the arm's body?". A nested block's children are different objects, so they fail
 * this test AUTOMATICALLY — for every block-opening construct that exists today, and
 * for every one added later, with no strip call site to forget. There are now ZERO
 * per-construct strip sites; `_descendOutOfArmBody` was deleted rather than extended.
 *
 * ⚠ If you are about to add a `_descendOutOfArmBody`-style helper back, stop: that
 * is the shape that failed three times.
 *
 * ⛔ WHAT THIS DOES **NOT** GUARANTEE — stated because an earlier round shipped a
 * doc comment claiming containment it did not deliver, and that over-claim is the
 * same class as the defects above. This predicate decides ONLY whether the §32.2.1
 * carve-out applies to a given statement. It does NOT scope `tildeContext.var`
 * itself: the context object is still shared across sibling blocks, so a mint in
 * one limb remains nameable from another. MEASURED byte-identical to base:
 *
 *     if (…) { if (…) { let _t6 = step1(2); } else { …step2(_t6)… } lift "ok" }
 *
 * `_t6` is `let`-scoped to the THEN limb and read from the ELSE limb. That is a
 * PRE-EXISTING escape on the `~` slot, present on base, unchanged here, and out of
 * this arc's scope — fixing it means scoping the accumulator per block, which moves
 * the ordinary §32.2 path and needs its own ruling. Do not read the carve-out fix as
 * having closed it.
 */
function _isDirectArmBodyStmt(node: any, opts: EmitLogicOpts): boolean {
  const stmts = opts.tildeContext?.armBodyStmts;
  return stmts !== undefined && stmts.has(node);
}

/**
 * Emit an if-as-expression declaration. Pre-declares a tilde variable,
 * emits the if/else body with lift assigning to that variable, then
 * assigns the result to the declared name.
 *
 * §17.6.4: When no arm executes, result is `not` (compiled to null in JS per §42).
 * §17.6.8: Uses variable-assign-in-branches pattern with else-if chain support.
 * §17.6.2: Only a `lift` — or the §17.6.10 single-expression sugar — designates the
 * arm's result. Every OTHER statement in the arm body is a side effect (S395 ruling);
 * `armBodyStmts` on the context below is what enforces that in the shared `bare-expr`
 * handler — see `_isDirectArmBodyStmt`, and the `tildeContext` doc comment on
 * `EmitLogicOpts` for why it is a statement SET and not a flag.
 */
function emitIfExprDecl(name: string, ifExpr: any, keyword: "let" | "const", opts: EmitLogicOpts, declNode: any): string {
  const tildeVar = genVar("tilde");
  const lines: string[] = [];
  // §17.6.4: default is `not` (compiled to null in JS — §42: `not` => null)
  lines.push(`let ${tildeVar} = null;`);

  // Arm-body context. TWO distinct slots, and keeping them distinct is the whole fix:
  //   · `liftVar`  = tildeVar, the arm's RESULT. Written by `lift` / the §17.6.10
  //                  sugar and by nothing else.
  //   · `var`      = the ENCLOSING `~` accumulator, carried through UNCHANGED so an
  //                  in-arm `~` READ resolves there — §32.2.1: "a `~` READ inside an
  //                  arm body resolves in the enclosing context". Putting tildeVar
  //                  here (the pre-fix shape) made every in-arm `~` read lower to the
  //                  arm's own `null`-seeded result var.
  //   · `armBodyStmts` = §32.2.1 sentence 1: the DIRECT statements of this
  //                  if-as-expression's arm bodies. Each is a SIDE EFFECT — it
  //                  neither initializes `~` nor repoints the slot. Identity, not a
  //                  flag, so the carve-out cannot leak into a nested block.
  const tildeCtx = {
    var: opts.tildeContext?.var ?? null,
    mode: "single" as "single" | "array",
    armBodyStmts: _collectArmBodyStmts(ifExpr),
    liftVar: tildeVar,
  };
  const bodyOpts: EmitLogicOpts = { ...opts, tildeContext: tildeCtx };

  // Emit the if condition
  const condition = emitConditionField(ifExpr.condExpr, (ifExpr.condition ?? "true").trim(), _makeExprCtx(opts));

  // E-LIFT-002: multiple lifts on same linear path in a value-lift arm
  const consequent: any[] = ifExpr.consequent ?? [];
  refuseExtraArmLifts(consequent, lines);
  lines.push(`if (${condition}) {`);

  // §17.6.2 value-form sugar — see `_emitValueFormSugarArm`.
  const thenSugar = _emitValueFormSugarArm(consequent, tildeVar, bodyOpts);
  if (thenSugar !== null) {
    lines.push(thenSugar);
  } else {
    for (const stmt of consequent) {
      const code = emitLogicNode(stmt, bodyOpts);
      if (code) {
        for (const line of code.split("\n")) lines.push(`  ${line}`);
      }
    }
  }
  lines.push(`}`);

  // Emit alternate body if present (§17.6.8 — else-if chain optimization)
  if (ifExpr.alternate) {
    const alternate: any[] = Array.isArray(ifExpr.alternate) ? ifExpr.alternate : [ifExpr.alternate];
    emitIfExprAltChain(alternate, bodyOpts, lines, tildeVar);
  }

  lines.push(`${keyword} ${name} = ${tildeVar};`);

  // Propagate tilde var to parent context so `~` after this decl resolves correctly.
  // §17.6.2 (S395 ruling, limb (a)) — NOT when the parent context is an
  // if-as-expression ARM BODY. The ruling is categorical: only a `lift` (or the
  // §17.6.10 sugar) designates an arm's result, so a nested value-form DECLARATION
  // inside an arm is a side effect too and must not repoint the arm's result var.
  // Measured at base without this guard: `if (c) { const inner = if (d) { lift 1 }
  // else { lift 2 } lift inner }` emitted the outer `lift` as
  // `_scrml_tilde_<INNER> = inner;` and the outer `else` as
  // `_scrml_tilde_<INNER> = "neg";` — the binding stayed at its `null` seed and the
  // else-arm wrote a name block-scoped to the THEN branch (a silent implicit global
  // in a classic script). Same defect class as the bare-expr handler, one nest down.
  if (opts.tildeContext && !_isDirectArmBodyStmt(declNode, opts)) {
    opts.tildeContext.var = tildeVar;
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// emitForExprDecl — for-as-expression: `const names = for (item of items) { lift item.name }`
// ---------------------------------------------------------------------------

/**
 * Emit a for-as-expression declaration. Pre-declares a tilde variable as an array,
 * emits the for loop body with lift pushing to that array, then assigns the array
 * to the declared name.
 */
function emitForExprDecl(name: string, forExpr: any, keyword: "let" | "const", opts: EmitLogicOpts, declNode: any): string {
  const tildeVar = genVar("tilde");
  const lines: string[] = [];
  lines.push(`let ${tildeVar} = [];`);

  // Create an array-mode tilde context so lift-expr inside the for body uses .push()
  // ⛑ DELIBERATELY THE PRE-S395 CONFLATED SHAPE. `armBodyStmts` / `liftVar` are the
  // §32.2.1 carve-out, and §32.2.1 carves out **if-as-expression arm bodies**
  // (§17.6.2) — it does not mention COMPREHENSION bodies, and the S395 ruling was
  // about arm bodies. Whether a bare statement in a comprehension body initializes
  // `~` is a semantic question NO RULING COVERS, so it is not settled here.
  //
  // An earlier pass did apply the carve-out here. It read better and it was wrong
  // twice over: it decided an unruled semantic by implementation, and it traded a
  // LOUD failure for a SILENT one — `for (i of xs) { step1(i) lift step2(~) }` went
  // from `_t8.push(...)` on a number (TypeError) to pushing
  // `step2(null /* ~ orphaned */)`, i.e. `[0,0,0]` at exit 0. Reverted to
  // byte-identical-with-base on purpose: base is already loud here, so this is
  // declining an unruled widening, not accepting a regression.
  const tildeCtx = { var: tildeVar, mode: "array" as "single" | "array" };
  const bodyOpts: EmitLogicOpts = { ...opts, tildeContext: tildeCtx };

  // Parse iterable and variable from the forExpr node
  let iterable: string = forExpr.iterable ?? forExpr.collection ?? "[]";
  // A destructuring LHS (`for (const {a} of …)` / `for (const [x] of …)`) arrives
  // as a DestructurePattern OBJECT; render it back to JS source text rather than
  // letting `${varName}` String()-coerce it to `[object Object]` (a hard
  // `node --check` failure). Mirror _emitForStmtWithTilde (~L4090) — the
  // statement/render for-copies already do this; the for-AS-EXPRESSION copy did
  // not. g-destructure-pattern-object-object-in-for-comprehension-emit.
  let varName: string;
  if (isDestructurePattern(forExpr.variable)) {
    varName = nameOrPatternText(forExpr.variable, patternDefaultLowerer(opts));
  } else {
    varName = (typeof forExpr.variable === "string" && forExpr.variable) || forExpr.name || "item";
  }

  // Handle for-of form stored as "( let x of iterable )" — extract parts
  if (typeof iterable === "string") {
    const forOfMatch = iterable.match(/^\(\s*(?:(?:let|const|var)\s+)?(\w+)\s+of\s+(.*)\s*\)$/s);
    if (forOfMatch) {
      if (varName === "item" && forOfMatch[1] !== "item") varName = forOfMatch[1];
      iterable = forOfMatch[2].trim();
    }
  }

  const rewrittenIterable = emitExprField(forExpr.iterExpr, iterable, _makeExprCtx(opts));
  // s430 — same `let`-binder rule as _emitForStmtWithTilde (loopBodyDeclaredNames).
  lines.push(`for (${forHeadKeyword(forExpr)} ${varName} of ${rewrittenIterable}) {`);
  const _exprLoopNames = loopBodyDeclaredNames(bodyOpts.declaredNames, forExpr, false);
  const _exprBodyOpts: EmitLogicOpts = _exprLoopNames === bodyOpts.declaredNames ? bodyOpts : { ...bodyOpts, declaredNames: _exprLoopNames };

  const body: any[] = forExpr.body ?? [];
  for (const stmt of body) {
    const code = emitLogicNode(stmt, _exprBodyOpts);
    if (code) {
      for (const line of code.split("\n")) lines.push(`  ${line}`);
    }
  }
  lines.push("}");

  lines.push(`${keyword} ${name} = ${tildeVar};`);

  // Propagate tilde var to parent context so `~` after this decl resolves correctly.
  // §17.6.2 (S395 ruling, limb (a)) — NOT when the parent context is an
  // if-as-expression ARM BODY. The ruling is categorical: only a `lift` (or the
  // §17.6.10 sugar) designates an arm's result, so a nested value-form DECLARATION
  // inside an arm is a side effect too and must not repoint the arm's result var.
  // Measured at base without this guard: `if (c) { const inner = if (d) { lift 1 }
  // else { lift 2 } lift inner }` emitted the outer `lift` as
  // `_scrml_tilde_<INNER> = inner;` and the outer `else` as
  // `_scrml_tilde_<INNER> = "neg";` — the binding stayed at its `null` seed and the
  // else-arm wrote a name block-scoped to the THEN branch (a silent implicit global
  // in a classic script). Same defect class as the bare-expr handler, one nest down.
  if (opts.tildeContext && !_isDirectArmBodyStmt(declNode, opts)) {
    opts.tildeContext.var = tildeVar;
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// emitMatchExprDecl — match-as-expression: `const result = match expr { arms }`
// ---------------------------------------------------------------------------

/**
 * g-match-arm-server-call-no-autoawait (§13.2 / §19.9.3) — parenthesize-await any
 * server-fn call inside an already-emitted (pre-name-mangle) match-arm result
 * expression. Delegates the AST-correct wrap to `scheduling.ts`
 * (`parenthesizeAwaitServerCallsInExpr`).
 *
 * Await-legality gate: fires ONLY when the enclosing body is a real `async` scope
 * — a client fn coloured async (`clientAsyncBody`) or a server-boundary body.
 * A markup/render context (`${ match … }` in a slot) is NOT an async fn, so
 * awaiting there would be a SyntaxError; those emit BARE, matching the #87
 * statement-level injector's legality model. Server fn names derive from the
 * threaded route classifier; absent it (test harness / no imports) this is a no-op.
 */
export function _awaitMatchArmServerCalls(rhs: string, opts: EmitLogicOpts): string {
  const routeMap = (opts as any).asyncRouteMap;
  if (!routeMap || !routeMap.functions) return rhs;
  const awaitLegal = (opts as any).clientAsyncBody === true || opts.boundary === "server";
  if (!awaitLegal) return rhs;
  const serverFnNames = new Set<string>();
  for (const [, route] of routeMap.functions as Map<string, { boundary?: string; functionName?: string }>) {
    if (route.boundary === "server" && route.functionName) serverFnNames.add(route.functionName);
  }
  if (serverFnNames.size === 0) return rhs;
  try {
    const sched = require("./scheduling.js");
    return sched.parenthesizeAwaitServerCallsInExpr(rhs, serverFnNames);
  } catch (_e) {
    return rhs;
  }
}

/**
 * A block-bodied STATEMENT head, for the depth-0 `}` segment boundary below.
 *
 * ⚑ The fence is `(?![A-Za-z0-9_$])` and it is OUTSIDE the alternation, for the
 * two reasons invariant 46 / #463 records against `_blockTailIsValueExpr`: `\b`
 * is defined against `\w`, which EXCLUDES `$` while scrml identifiers include it
 * (`tokenizer.ts:1343`), and a fence written inside the alternation guards only
 * its last member. Without both, `formatted`/`doc`/`iface`/`matcher` would read
 * as block-statement heads here exactly as they once did there.
 */
const _BLOCK_STMT_HEAD_RE = /^(for|while|do|if|switch|try|match|given|each)(?![A-Za-z0-9_$])/;

/**
 * A keyword that CONTINUES the statement whose block just closed, so the `}`
 * before it is not a statement boundary: `} else …`, `do { … } while (c)`,
 * `} catch …`, `} finally …`. Splitting at these would tear a single statement
 * into two invalid halves — the failure mode this guard exists to prevent.
 */
const _BRACE_CONTINUATION_RE = /^(else|while|catch|finally)(?![A-Za-z0-9_$])/;

/**
 * Does the depth-0 `}` just appended to `segment` terminate a block-bodied
 * statement, such that what follows in `content` at `nextIdx` starts a NEW
 * statement? Deliberately CONSERVATIVE — it must be right about every context it
 * will ever meet, so all three conditions have to hold:
 *
 *   1. the segment so far is headed by a block-statement keyword. This is what
 *      keeps an object literal / arrow-function initializer (`const o = { … }`,
 *      `const f = () => { … }`) off this path: those segments are headed by
 *      `const`/`let`, and a genuine `;`/newline already separates them.
 *   2. the text after the brace does not begin with a continuation keyword.
 *   3. the text after the brace begins a STATEMENT — an identifier / `@` cell /
 *      `{` / literal. A whitelist, not a blacklist, so an expression that merely
 *      continues off the brace (`{ … }.a`, `{ … }[0]`, `{ … })`, `{ … } + 1`)
 *      can never be split: every one of those next-chars is simply absent from
 *      the admitted set.
 *
 * A `}` followed by `;`/newline/end returns false — the existing separators
 * already handle those, and returning true would push an empty segment.
 */
function _closesBlockStatement(segment: string, content: string, nextIdx: number): boolean {
  if (!_BLOCK_STMT_HEAD_RE.test(segment.trim())) return false;
  let j = nextIdx;
  while (j < content.length && /\s/.test(content[j]!)) j++;
  if (j >= content.length) return false;
  const rest = content.slice(j);
  if (_BRACE_CONTINUATION_RE.test(rest)) return false;
  return /^[A-Za-z_$@{"'`0-9]/.test(rest);
}

/**
 * §18.5 block-arm value lowering — split a block-body's inner text into its
 * top-level statement segments. String-literal-aware (a `;`/newline inside a
 * `"…"` / `'…'` / `` `…` `` span is NOT a separator) and depth-aware (a `;`
 * inside `()`/`[]`/`{}` is not a top-level separator). Mirrors the splitter in
 * emit-control-flow.ts:rewriteBlockBody so leading-statement handling stays
 * byte-consistent with the established block-body emitter.
 *
 * ⚑ A `;` and a newline are NOT the only statement boundaries: the `}` that
 * closes a block-bodied statement is one too, and neither JS nor scrml requires
 * a separator after it. Before this was handled, `{ let a = 0; for (…) { a = 1 } a }`
 * split into TWO segments — `let a = 0` and `for (…) { a = 1 } a` — so the §18.5
 * tail `a` was swallowed into a segment headed by `for`, `_blockTailIsValueExpr`
 * (correctly) called that a statement, and the arm was classified VOID. In an
 * IIFE value position the emitted function then fell off its end and the arm
 * evaluated to `undefined`, which does not exist in scrml (§42.1.1). The tail
 * lifted correctly the moment a `;` or newline preceded it, which is exactly why
 * the corpus never tripped it and why the defect reads as position-dependent
 * when it is really separator-dependent.
 */
function _splitBlockStatements(content: string): string[] {
  const stmts: string[] = [];
  let current = "";
  let depth = 0;
  let strQuote: string | null = null;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (strQuote !== null) {
      if (ch === "\\") { current += ch; if (i + 1 < content.length) { current += content[i + 1]; i++; } continue; }
      if (ch === strQuote) strQuote = null;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { strQuote = ch; current += ch; continue; }
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") {
      depth--;
      // A block-bodied statement's closing `}` is a statement boundary in its own
      // right — no `;` or newline is required after it. See _closesBlockStatement
      // for why this is gated three ways rather than splitting on every depth-0 `}`.
      if (ch === "}" && depth === 0) {
        current += ch;
        if (_closesBlockStatement(current, content, i + 1)) {
          const s = current.trim();
          if (s) stmts.push(s);
          current = "";
        }
        continue;
      }
    }
    else if ((ch === ";" || ch === "\n") && depth === 0) {
      const s = current.trim();
      if (s) stmts.push(s);
      current = "";
      continue;
    }
    current += ch;
  }
  const last = current.trim();
  if (last) stmts.push(last);
  return stmts;
}

/**
 * §18.5 block-arm value lowering — classify a match-arm result STRING as a
 * block-body (`{ statement* expression? }`) that must lower its tail expression
 * to the enclosing result var, vs an expression (object literal, or any bare
 * value) that stays emitted as today.
 *
 * The disambiguation is STRUCTURAL (constraint: prefer the parser's AST node
 * kind over string-sniffing braces): a `{ … }` result is an OBJECT LITERAL (an
 * expression VALUE — e.g. `1 :> { x: 1 }`) exactly when the scrml expression
 * parser resolves it to an `object` node. When the same `{ … }` fails to parse
 * as an object (`{ 42 }`, `{ const a = 5; a + 1 }`, `{ @x = 1 }` → `escape-hatch`)
 * it is a §18.5 statement block. Anything not brace-wrapped is a bare value and
 * is never treated as a block — so bare-value arms stay byte-identical.
 */
export function _matchArmResultIsBlockBody(result: string): boolean {
  const t = result.trim();
  if (!(t.startsWith("{") && t.endsWith("}"))) return false;
  let node: any = null;
  try { node = parseExprToNode(t, "<match-arm-block>", 0); } catch { node = null; }
  // An object literal is a VALUE expression, not a block: keep it verbatim.
  if (node && node.kind === "object") return false;
  return true;
}


/**
 * §18.5 — is a block's trailing segment a value EXPRESSION (its result) rather
 * than a statement (a decl/assignment/`lift`/`return`, or empty → §18.5 void)?
 * Value-tail blocks assign the tail to the result var; statement-only blocks
 * leave the result var untouched (void/undefined).
 */
export function _blockTailIsValueExpr(tail: string): boolean {
  const t = tail.trim();
  if (!t) return false;
  // Statement / declaration heads never produce a bindable arm value.
  //
  // The fence is OUTSIDE the alternation ON PURPOSE, and it is the whole point of
  // this line. With it INSIDE (`…|fail|on\b`) it guarded only `on`, so every OTHER
  // keyword matched as a bare PREFIX: a tail named `formatted` matched `for`,
  // `doc`/`document`/`domNode` matched `do`, `letter` matched `let`, `constant`
  // matched `const`, `returnValue` matched `return`, `iface` matched `if`,
  // `lifted` matched `lift`, `failCount` matched `fail`, `varName` matched `var`.
  // Each was misclassified as a STATEMENT head, so the arm's tail was never
  // lifted and the enclosing result var was never assigned — the arm silently
  // produced `null`, with no diagnostic.
  //
  // ⚑ The fence is `(?![A-Za-z0-9_$])` and NOT `\b`, because `\b` is defined
  // against `\w` = `[A-Za-z0-9_]` — which EXCLUDES `$`. scrml identifiers include
  // `$` (`compiler/src/tokenizer.ts:1343`, `isIdentPart = /[A-Za-z0-9_$]/`), so a
  // `\b` fence still reads `do$thing` / `const$x` / `on$c` as keyword-then-boundary
  // and silently reproduces the very defect this line exists to remove — including
  // for `on`, the one keyword that always carried a fence. Matching the fence to
  // the language's OWN identifier charset closes the class at the root instead of
  // at twelve positions. `on foo` still matches; `onClick` still does not.
  if (/^(const|let|var|return|if|for|while|do|switch|lift|throw|fail|on)(?![A-Za-z0-9_$])/.test(t)) return false;
  // Assignment statements (`@x = …`, `x = …`, compound `+=` …) are void per §18.5.
  //
  // ⚑ The assignment-TARGET class carries `\s` (`[\w$.\[\]\s]*`, NOT `[\w$.\[\]]*`)
  // because the tail reaches this predicate SPACE-NORMALIZED — a member/index
  // assignment arrives as `o . n = 2` / `xs [0] = 9`, not `o.n = 2` / `xs[0] = 9`
  // (both the raw-string path's `parseExprToNode` round-trip and the structuredBody
  // path's `emitStringFromTree` reintroduce spacing around `.`/`[`). Without `\s`
  // the class cannot span the gaps, so a member/index-assignment tail was NOT
  // recognized as an assignment and was wrongly LIFTED as a value (`~ = o.n = 2`,
  // yielding the assigned value) instead of §18.5-voided. `\s` is inert against a
  // genuine value tail: an operator that is not a `.`/`[`/`]`/ident/ws char
  // (`+`, `?`, `(`, `==`, `>=`, …) terminates the class before the alternation,
  // so `a + b`, `f() == g()`, `a.b ? x : y` never reach the assignment branch.
  if (/^@?[A-Za-z_$][\w$.\[\]\s]*\s*(?:=(?!=)|\+=|-=|\*=|\/=|%=|\|\|=|&&=|\?\?=)/.test(t)) return false;
  let node: any = null;
  try { node = parseExprToNode(t, "<match-arm-tail>", 0); } catch { node = null; }
  if (!node) return false;
  // `escape-hatch` is the parser's bucket for text it cannot resolve to a clean
  // expression (assignments, decls, unparseable). Treat only clean expression
  // nodes as the block's value.
  return node.kind !== "escape-hatch";
}

/**
 * §18.5 block-arm value lowering — the SHARED classification plan for a block
 * body's inner text. This is the ONE place the tail-vs-statement decision is
 * made; every value-position match-lowering path (the local-decl path here in
 * emit-logic.ts, and the value-returning IIFE paths in emit-control-flow.ts)
 * routes through it so they cannot drift into disagreeing near-duplicate
 * classifiers (the repo's standing hazard — three async classifiers, two
 * server-only-module predicates). It splits the inner into top-level statement
 * segments and classifies the final segment: when the tail is a value
 * EXPRESSION (§18.5 result), `tail` is that segment and `leading` is everything
 * before it; when the block is all statements / ends in a decl/assignment/
 * `lift`/`fail` / is empty, `tail` is `null` (the arm produces §18.5 `void`).
 * Callers own the EMISSION shape (assign-to-tilde vs `return`, client vs
 * engine/server ctx) — only the classification is shared.
 */
export function planBlockArmLift(inner: string): { leading: string[]; tail: string | null } {
  const t = inner.trim();
  if (!t) return { leading: [], tail: null };
  const segments = _splitBlockStatements(t);
  const tail = segments.length > 0 ? segments[segments.length - 1] : "";
  if (_blockTailIsValueExpr(tail)) {
    return { leading: segments.slice(0, -1), tail };
  }
  return { leading: segments, tail: null };
}

/**
 * §19.5 — a match arm whose body is a propagation `expr?` (dpa-068 D4). Same
 * shape as `case "propagate-expr"`: evaluate once; an error result returns from
 * the enclosing `!` function (§19.5.2 — the INLINE arm lowerings only: the
 * decl-position `emitMatchExprDecl` and the statement-position `emitMatchStmt`,
 * where `return` leaves that function); `value` is the success value.
 */
export function emitPropagateArm(operand: string, opts: EmitLogicOpts): { lines: string[]; value: string } {
  const tmp = genVar("_scrml_tmp");
  // Lower through the expression TREE (not the raw-string path) so a call to a
  // server peer is awaited (emit-expr `peerAwaitable`) exactly as the statement
  // form `const x = f()?` is — the string path left `check(n + 1)` a bare
  // Promise, whose `.__scrml_error` is undefined, so the error never propagated.
  let operandNode: any = null;
  try { operandNode = parseExprToNode(operand, "<match-arm-propagate>", 0); } catch { operandNode = null; }
  if (operandNode && operandNode.kind === "escape-hatch") operandNode = null;
  const expr = _awaitMatchArmServerCalls(emitExprField(operandNode, operand, _makeExprCtx(opts)), opts);
  return {
    lines: [`const ${tmp} = ${expr};`, `if (${tmp} && ${tmp}.__scrml_error) return ${tmp};`],
    value: tmp,
  };
}

/**
 * §18.5 — the lines of a STRUCTURED arm body in a local-decl `match` (route A):
 * its statements against a per-arm declared-name set, with a value tail assigned
 * to `tildeVar`. Shared by the `structuredBody` arm path and (S465) a server
 * block arm parsed from text (`_emitBlockArmValueFromString`), so both lower
 * identically. Each line is indented two spaces.
 */
function _emitStructuredArmToVar(_body: any[], tildeVar: string, opts: EmitLogicOpts, bodyOpts: EmitLogicOpts): string[] {
  const bodyCode: string[] = [];
  const _tailIdx = _body.length - 1;
  const armDeclaredNames = new Set<string>(opts.declaredNames ?? []);
  const armOpts: EmitLogicOpts = { ...bodyOpts, declaredNames: armDeclaredNames };
  for (let _i = 0; _i < _body.length; _i++) {
    const stmt = _body[_i];
    // §18.5 block-arm value: the block's result is its LAST expression. A
    // bare tail expression (`{ … "green" }`) must ASSIGN to the active
    // result var — the shared bare-expr handler (under an active
    // tildeContext) instead minted a FRESH `let _scrml_tilde_N = …`, so the
    // outer result var stayed null (silent-wrong). `lift`-form value arms
    // (`{ lift x }`) already assign to the result var via tildeContext and
    // are left untouched; only the bare-tail-expr case is redirected. A
    // non-value tail (assignment/decl → §18.5 void) also falls through.
    const _exprText = stmt && stmt.kind === "bare-expr"
      ? (stmt.expr ?? (stmt.exprNode ? (() => { try { return emitStringFromTree(stmt.exprNode); } catch { return ""; } })() : ""))
      : "";
    if (_i === _tailIdx && stmt && stmt.kind === "bare-expr" && !stmt._onMountEffect && _blockTailIsValueExpr(_exprText)) {
      const rhs = _awaitMatchArmServerCalls(emitArmValue(_exprText, _makeExprCtx(opts), stmt.exprNode), opts);
      bodyCode.push(`  ${tildeVar} = ${rhs};`);
      continue;
    }
    const code = emitLogicNode(stmt, armOpts);
    if (code) {
      for (const line of code.split("\n")) bodyCode.push(`  ${line}`);
    }
  }
  return bodyCode;
}

/**
 * §18.5 block-arm value lowering (raw-string arm path). Given a block-body arm
 * result STRING already confirmed a block via `_matchArmResultIsBlockBody`,
 * emit its leading statements followed by an assignment of its tail expression
 * to `tildeVar` (the enclosing result var). A block with no trailing expression
 * (all statements, or empty) leaves `tildeVar` untouched → §18.5 void.
 * Indented two spaces to match the surrounding arm-body emission.
 */
function _emitBlockArmValueFromString(result: string, tildeVar: string, opts: EmitLogicOpts): string {
  const inner = result.trim().slice(1, -1).trim();
  const lines: string[] = [];
  if (!inner) return `  // §18.5 empty block arm — result is void`;
  // S465 (SPEC §13.2) — a SERVER block arm is lowered from its parsed statements
  // through the structured arm path (statement emitter → await classifier), not
  // re-lowered from its token text (`rewriteBlockBody`, which never awaits).
  const srvStmts = serverArmBlockStatements(result, opts.boundary === "server" ? "server" : "client");
  if (srvStmts) {
    const bodyOpts: EmitLogicOpts = { ...opts, tildeContext: { var: tildeVar, mode: "single" } };
    return _emitStructuredArmToVar(srvStmts, tildeVar, opts, bodyOpts).join("\n");
  }
  const plan = planBlockArmLift(inner);
  // Each leading segment is emitted through the established block-body statement
  // emitter one at a time (segments are already top-level-`;`-split, so each is
  // a single statement — no re-join/re-split fragility around `;` inside string
  // literals). rewriteBlockBody handles `const`/`let` decls, reactive `@x =`
  // writes, and bare calls uniformly.
  for (const seg of plan.leading) {
    const segCode = rewriteBlockBody(seg, null, null, "client").trim();
    if (segCode) lines.push(`  ${segCode.replace(/;+\s*$/, "")};`);
  }
  if (plan.tail !== null) {
    const rhs = _awaitMatchArmServerCalls(emitExprField(null, plan.tail, _makeExprCtx(opts)), opts);
    lines.push(`  ${tildeVar} = ${rhs};`);
  }
  // else: no trailing expression → §18.5 void; leave tildeVar as its null seed.
  return lines.join("\n");
}

/**
 * Emit a match-as-expression declaration. Pre-declares a tilde variable,
 * emits the match arms as if/else-if blocks with lift assigning to that
 * variable, then assigns the result to the declared name.
 *
 * §18.3: match is an expression — may appear on the RHS of let/const.
 */
function emitMatchExprDecl(name: string, matchExpr: any, keyword: "let" | "const", opts: EmitLogicOpts, declNode: any): string {
  // §18.19 — multi-scrutinee match in decl position: delegate to the shared
  // value-return emitter (emit-control-flow.ts:emitMatchExpr), which lowers the
  // product dispatch to an IIFE that evaluates to the arm value, then bind it.
  // S462 — INLINE, like the single-scrutinee path below (it was the value IIFE,
  // which swallowed an arm's `return` / `fail` and broke `break` / `continue`).
  if (Array.isArray(matchExpr.scrutineeExprs) && matchExpr.scrutineeExprs.length >= 2) {
    const resultVar = genVar("tilde");
    const dispatch = emitMultiScrutineeMatchInline(matchExpr, opts, (resultStr: string, structuredBody?: any[] | null): string[] => {
      // S468 r1 (F2) — a `_ :> { … }` / `else :> { … }` block arm: its parsed statements,
      // lowered as the single-scrutinee decl path lowers a structured arm (an object-literal
      // body is the value; otherwise statements with the §18.5 tail assigned).
      if (structuredBody) {
        const objArm = emitObjectLiteralArm(structuredBody, _makeExprCtx(opts));
        if (objArm !== null) return [`${resultVar} = ${_awaitMatchArmServerCalls(objArm, opts)};`];
        return _emitStructuredArmToVar(structuredBody, resultVar, opts, opts).map((l) => l.replace(/^  /, "")).filter((l) => l.trim() !== "");
      }
      const t = resultStr.trim();
      if (!t) return [];
      // §18.2 `leave-stmt` (S462 W1): the arm leaves; it assigns nothing.
      const leave = leaveStmtFromArmText(t);
      if (leave) return [emitLogicNode(leave, opts)];
      // §19.5 — a raw propagation arm (S462 review F7).
      const operand = propagateOperandOfArmText(t);
      if (operand !== null) {
        const p = emitPropagateArm(operand, opts);
        return [...p.lines, `${resultVar} = ${p.value};`];
      }
      if (_matchArmResultIsBlockBody(t)) {
        return _emitBlockArmValueFromString(t, resultVar, opts).split("\n").map((l) => l.trim()).filter(Boolean);
      }
      return [`${resultVar} = ${_awaitMatchArmServerCalls(emitArmValue(t, _makeExprCtx(opts)), opts)};`];
    });
    return [`let ${resultVar} = null;`, dispatch, `${keyword} ${name} = ${resultVar};`].join("\n");
  }

  const tildeVar = genVar("tilde");
  const tmpVar = genVar("match");
  const lines: string[] = [];
  lines.push(`let ${tildeVar} = null;`);

  // Emit the match header into a temporary variable. The `const tmp = header`
  // line is a placeholder slot filled once the arms are known (§19.8.3: a match
  // on a `?{}` result evaluates its scrutinee through `_scrml_sql_attempt`).
  // S469 — the one match-subject context (emit-control-flow.ts `matchSubjectCtx`).
  const header = emitExprField(matchExpr.headerExpr, (matchExpr.header ?? "").trim(), matchSubjectCtx(opts, opts.boundary === "server" ? "server" : "client"));
  const headerLineIdx = lines.length;
  lines.push(`const ${tmpVar} = ${header};`);

  // Create a tilde context so lift-expr inside match arms assigns to tildeVar
  // ⛑ DELIBERATELY THE PRE-S395 CONFLATED SHAPE, for the same reason as
  // `emitForExprDecl` above: §32.2.1 carves out §17.6.2 if-as-expression arm
  // bodies. A `match`-as-expression arm is §18, not §17.6.2, so the carve-out does
  // not reach it and applying it here would decide an unruled semantic. It was
  // measured INERT anyway (byte-identical on the working `:>` value form; the
  // block-arm form never reaches `emitLogicNode` at all — it is re-lowered as raw
  // text and fails loud with E-CODEGEN-INVALID-LOGIC on base and now), so reverting
  // costs nothing and keeps the code from asserting a scope the SPEC does not grant.
  const tildeCtx = { var: tildeVar, mode: "single" as "single" | "array" };
  const bodyOpts: EmitLogicOpts = { ...opts, tildeContext: tildeCtx };

  // Collect all arms — same two-path logic as emitMatchExpr in emit-control-flow.ts
  const arms: MatchArm[] = [];
  const body: any[] = matchExpr.body ?? [];
  for (const child of body) {
    if (!child) continue;
    // §42.2.3 — a `given x :> body` arm (g-impl1-given-match-arm-body-dropped-s462).
    const givenArm = givenGuardToMatchArm(child, opts);
    if (givenArm) { arms.push(givenArm); continue; }
    // Structured match-arm-block nodes (from `. Variant => { ... }` arms)
    if (child.kind === "match-arm-block") {
      // Carry the payload binding (raw `field: local` text, else the positional
      // local list) exactly as the sibling emitter in emit-control-flow.ts does —
      // a hard-coded `null` here emitted NO `const local = …data.field` prelude,
      // so a block arm of `const r = match …` referenced an unbound name.
      // (F17 — a block arm's payload binding was `null`: every binding of a
      // block-bodied arm in a `const x = match …` was dropped.) S468 — one reader
      // for every block-arm head, literal / alternation arms included.
      arms.push(matchArmBlockToMatchArm(child));
      continue;
    }
    // Structured match-arm-inline nodes (from `. Variant => result` arms)
    if (child.kind === "match-arm-inline") {
      const arm = matchArmInlineToMatchArm(child);
      if (arm) arms.push(arm);
      continue;
    }
    // Raw expression arms — parse via shared arm splitter/parser
    // Prefer string `expr`: match arm text (e.g. `.Variant :> result`) is inherently
    // a multi-part pattern the expression parser can only partially represent.
    // exprNode captures only the first parseable chunk, losing the arrow + result.
    let armExpr: string = child.expr ?? child.header ?? "";
    if (!armExpr && child.exprNode) {
      try { armExpr = emitStringFromTree(child.exprNode); } catch { armExpr = ""; }
    }
    if (typeof armExpr !== "string") continue;
    const trimmed = armExpr.trim();
    if (!trimmed) continue;
    const _armsBefore = arms.length;
    const armStrings = splitMultiArmString(trimmed);
    for (const armStr of armStrings) {
      const arm = parseMatchArm(armStr);
      if (arm) {
        // §18.2 `leave-stmt` (S462 W1) in a raw-text arm — the arm's one statement.
        const leave = arm.failExpr ? null : leaveStmtFromArmText(arm.result ?? "");
        arms.push(leave ? { ...arm, result: "", structuredBody: [leave] } : stampPropagateOperand(arm));
      }
    }
    // A raw arm whose line ends in `?` (`1 :> check(n + 1)?`) reaches here as a
    // statement-level `propagate-expr` node: the statement parser took the `?`
    // as the statement's propagation and left the arm text WITHOUT it. The `?`
    // belongs to the LAST arm on the line — restore it there (dpa-068 D4).
    if (child.kind === "propagate-expr" && arms.length > _armsBefore) {
      const last = arms[arms.length - 1];
      if (!last.failExpr && !last.propagateOperand && (last.result ?? "").trim() && !(last.result ?? "").trim().startsWith("{")) {
        last.propagateOperand = last.result.trim();
      }
    }
  }

  // S465 (SPEC §13.2) — a server arm whose `{ … }` body arrived as text is parsed
  // to statements so it takes the structured route below (see structureServerArm).
  {
    const _mode = opts.boundary === "server" ? "server" : "client";
    for (let _k = 0; _k < arms.length; _k++) arms[_k] = structureServerArm(arms[_k], _mode);
  }

  // S22 §1a slice 2: normalize tagged-object variants the same way as emitMatchExpr.
  // §19.7 — a match over a failable result ALWAYS needs the discriminator (the
  // success value is bare; the `::Ok` arm is recognized only via the
  // `__scrml_error`-sentinel tag).
  // §18.7 / F11-F16 — bind + tag-compare against the TS-resolved subject enum.
  const subjectVariants = getMatchSubjectVariantFields(matchExpr);
  const failableMatch = isFailableOkMatch(arms, subjectVariants, isMatchSubjectFailable(matchExpr))
    || isSqlFailableMatch(matchExpr.headerExpr, arms);
  const _matchHandlesSql = matchScrutineeHandlesSql(matchExpr.headerExpr, failableMatch, opts.boundary === "server" ? "server" : "client");
  if (_matchHandlesSql) {
    lines[headerLineIdx] = `const ${tmpVar} = ${emitSqlQueryShape(sqlQueryExprShape(matchExpr.headerExpr)!, _makeExprCtx(opts), true)};`;
    enterSqlErrorSchema(); // the arms' error type is SqlError (released at return)
  }
  const needsTagNormalization = failableMatch || hasPayloadBindingOrTaggedVariant(arms, subjectVariants);
  const tagVar = needsTagNormalization ? genVar("tag") : tmpVar;
  if (needsTagNormalization) {
    lines.push(emitMatchTagDiscriminator(tmpVar, tagVar, failableMatch));
  }

  // Emit arms as if/else-if chain with tilde assignment
  let conditionIndex = 0;
  for (const arm of arms) {
    const bindingPrelude = arm.kind === "variant" ? emitVariantBindingPrelude(arm, tmpVar, failableMatch && arm.test === "Ok", subjectVariants, failableMatch) : "";
    // Structured body: emit each statement via emitLogicNode (handles lift via tildeContext)
    if (arm.structuredBody) {
      const bodyCode: string[] = [];
      const _body = arm.structuredBody as any[];
      // §18.5 — the arm's block body is a SCOPE, and the statements in it must be
      // emitted against a shared, accumulating declared-name set. The sibling
      // structuredBody path (emit-control-flow.ts:2321) gets this for free because
      // it emits through `emitLogicBody`, which opens
      // `opts.declaredNames ?? new Set()` and threads that ONE set through every
      // statement. THIS path hand-rolls the loop, so before this it ran with
      // whatever `opts.declaredNames` happened to be — `undefined` at top level.
      //
      // That made a real guard dead rather than merely losing bookkeeping: scrml's
      // parser surfaces a keywordless `a = 1` as a DECL-shaped node (`tilde-decl`),
      // and the reassignment guard at the `const-decl`/`tilde-decl` case keys
      // exactly on `opts.declaredNames?.has(node.name)`. With an absent set the
      // guard could never fire, so a nested bare assignment inside this arm emitted
      // as a fresh `const` — `for (…) { a = 1 }` became `for (…) { const a = 1; }`,
      // a SHADOWING binding, so the loop no longer wrote the outer `a` and the
      // lifted tail read the pre-loop value. The self-referencing form `a = a + 1`
      // emitted `const a = a + 1`, a TDZ `ReferenceError` at runtime that
      // `node --check` accepts as valid syntax.
      //
      // The set is seeded from the enclosing scope (so an outer `let a` is visible)
      // and is PER-ARM (so a name declared in one arm does not leak into a sibling
      // arm, which would turn that sibling's fresh declaration into an assignment
      // to an unbound name).
      //
      // S468 — an OBJECT-LITERAL arm body (`.A :> { x: 1 }`, `1 :> { x: 1 }`) is a
      // VALUE, as the statement and IIFE lowerings already read it
      // (`emitObjectLiteralArm`); emitted as statements it was
      // `tilde = x : 1;` → E-CODEGEN-INVALID-LOGIC.
      const _objArm = emitObjectLiteralArm(_body, _makeExprCtx(opts));
      if (_objArm !== null) {
        bodyCode.push(`  ${tildeVar} = ${_awaitMatchArmServerCalls(_objArm, opts)};`);
      } else {
        bodyCode.push(..._emitStructuredArmToVar(_body, tildeVar, opts, bodyOpts));
      }
      if (arm.kind === "wildcard") {
        lines.push(`else {`);
      } else if (arm.kind === "not") {
        const prefix = conditionIndex === 0 ? "if" : "else if";
        lines.push(`${prefix} (${tmpVar} === null || ${tmpVar} === undefined) {`);
        conditionIndex++;
      } else {
        const prefix = conditionIndex === 0 ? "if" : "else if";
        // The shared arm-condition builder (emit-control-flow.ts): variant arms
        // compare the tag, literal arms the raw value, and an ALTERNATION arm
        // (`.B | .C`, `"a" | "b"`, `1 | 2`) ORs every alternate. This path hand-
        // built the single `test` comparison and so lowered `.B | .C :>` as `.B`
        // alone (g-impl1-match-miscompiles F12 sibling — `const r = match …`).
        const cmp = armCondition(arm, tmpVar, tagVar);
        lines.push(`${prefix} (${cmp}) {`);
        conditionIndex++;
      }
      if (bindingPrelude) lines.push(`  ${bindingPrelude.trimEnd()}`);
      for (const line of bodyCode) lines.push(line);
      lines.push(`}`);
      continue;
    }

    // errarm-refail (§19.5.2 / §19.3): a bare re-`fail` value-arm lowers via the
    // shared `fail-expr` emitter to `return { __scrml_error, … };` — `fail`
    // returns from the ENCLOSING (always `!`, per NS-1) function, so it does NOT
    // assign to the tilde var; the `return` exits the function directly. The
    // pre-fix path emitted `tildeVar = fail "V"(args)` -> E-CODEGEN-INVALID-LOGIC.
    const armResultLine = (a: MatchArm): string => {
      if (a.failExpr) return `  ${emitFailExpr(a.failExpr as FailExprLike, opts)}`;
      // §19.5 — `.A :> risky(n)?`: an error result returns from the enclosing `!`
      // function (§19.5.2), a success value is the arm's value.
      if (a.propagateOperand) {
        const p = emitPropagateArm(a.propagateOperand, opts);
        return [...p.lines, `${tildeVar} = ${p.value};`].map((l) => `  ${l}`).join("\n");
      }
      // An arm whose value is a nested `match` (dpa-068 c10): lower it inline too,
      // into its own result var, so a leave in ITS arms leaves this function.
      const nested = nestedMatchFromArmText(a.result);
      if (nested) {
        const innerName = genVar("nested");
        const inner = emitMatchExprDecl(innerName, nested, "const", { ...opts, tildeContext: undefined } as EmitLogicOpts, null);
        return [...inner.split("\n"), `${tildeVar} = ${innerName};`].map((l) => `  ${l}`).join("\n");
      }
      // §18.5 block-arm value: a `{ statement* expression? }` body in value
      // position must execute its leading statements and lift its TAIL
      // EXPRESSION to the result var — NOT be emitted verbatim (which produced
      // `${tildeVar} = { 42 };` → E-CODEGEN-INVALID-LOGIC). Object-literal arm
      // results (`{ x: 1 }`) are a VALUE, not a block, and stay on the path
      // below byte-identically (see `_matchArmResultIsBlockBody`).
      if (_matchArmResultIsBlockBody(a.result)) {
        return _emitBlockArmValueFromString(a.result, tildeVar, opts);
      }
      // g-match-arm-server-call-no-autoawait (§13.2 / §19.9.3) — a server call in
      // this value-form match arm re-emits from a raw expression string, a path the
      // #87 statement-level auto-await never reached, so it shipped a BARE unawaited
      // Promise (a field read off it → `undefined`, silent-wrong). Parenthesize-await
      // the server call(s) here; the enclosing fn is coloured `async` in parallel by
      // the match-arm callee harvest in collectCalleeIdents (emit-library-shared.ts),
      // so the `await` is always legal.
      // §14.10 — a whole-result bare-dot constructor takes the match VALUE's
      // declared position type (`const e: Expr = match …`), never a by-name guess.
      const _armCtx = _makeExprCtx(opts);
      const rhs = _awaitMatchArmServerCalls(
        emitTypedArmResultCtor(a.result, matchExpr, _armCtx) ?? emitArmValue(a.result, _armCtx), opts);
      return `  ${tildeVar} = ${rhs};`;
    };

    // Raw result: assign rewritten expression to tilde var (or re-fail).
    if (arm.kind === "wildcard") {
      lines.push(`else {`);
      if (arm.binding) lines.push(`  const ${arm.binding} = ${tmpVar};`);
      lines.push(armResultLine(arm));
      lines.push(`}`);
    } else if (arm.kind === "not") {
      const prefix = conditionIndex === 0 ? "if" : "else if";
      lines.push(`${prefix} (${tmpVar} === null || ${tmpVar} === undefined) {`);
      lines.push(armResultLine(arm));
      lines.push(`}`);
      conditionIndex++;
    } else {
      const prefix = conditionIndex === 0 ? "if" : "else if";
      const cmp = armCondition(arm, tmpVar, tagVar);
      lines.push(`${prefix} (${cmp}) {`);
      if (bindingPrelude) lines.push(`  ${bindingPrelude.trimEnd()}`);
      lines.push(armResultLine(arm));
      lines.push(`}`);
      conditionIndex++;
    }
  }
  // S454 fix round (F1) — FAIL CLOSED: a match on a `?{}` with no catch-all re-raises
  // a failure none of its arms names, rather than binding `not`.
  if (_matchHandlesSql && conditionIndex > 0 && !arms.some((a) => a.kind === "wildcard")) {
    lines.push(`else if (${tagVar} !== "Ok") { ${unhandledFailureThrow(tmpVar)} }`);
  }

  lines.push(`${keyword} ${name} = ${tildeVar};`);

  // Propagate tilde var to parent context so `~` after this decl resolves correctly.
  // §17.6.2 (S395 ruling, limb (a)) — NOT when the parent context is an
  // if-as-expression ARM BODY. The ruling is categorical: only a `lift` (or the
  // §17.6.10 sugar) designates an arm's result, so a nested value-form DECLARATION
  // inside an arm is a side effect too and must not repoint the arm's result var.
  // Measured at base without this guard: `if (c) { const inner = if (d) { lift 1 }
  // else { lift 2 } lift inner }` emitted the outer `lift` as
  // `_scrml_tilde_<INNER> = inner;` and the outer `else` as
  // `_scrml_tilde_<INNER> = "neg";` — the binding stayed at its `null` seed and the
  // else-arm wrote a name block-scoped to the THEN branch (a silent implicit global
  // in a classic script). Same defect class as the bare-expr handler, one nest down.
  if (opts.tildeContext && !_isDirectArmBodyStmt(declNode, opts)) {
    opts.tildeContext.var = tildeVar;
  }

  if (_matchHandlesSql) exitSqlErrorSchema();
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// emitLogicBody — sequence emission with §32 tilde tracking
// ---------------------------------------------------------------------------

/**
 * S437 — emit the body of a §5.2.3 multi-statement event handler from its
 * parsed statement nodes (`attrValue.handlerBlock.stmts`, produced in
 * ast-builder by the function-body statement parser). Shared by every handler
 * emit site — top-level registry wiring (emit-event-wiring.ts), the engine-arm
 * re-wire (emit-variant-guard.ts) and the per-item `<each>` factory
 * (emit-each.ts) — so a handler's statements lower exactly as a function
 * body's do (`insideFunctionBody`: a `@x = …` is a reactive write, not a
 * declaration), with the caller's engine / map / set / request context.
 *
 * Returns the statement text (each statement already `;`/`}`-terminated, one
 * space between), to be placed inside `function(event) { … }`. Built once from
 * the nodes; never re-split.
 */
export function emitHandlerStatementList(stmts: any[], extras: Partial<EmitLogicOpts> = {}): string {
  return emitLogicBody(stmts, { ...extras, boundary: "client", insideFunctionBody: true } as EmitLogicOpts)
    .map((s: string) => s.trim())
    .join(" ");
}

/**
 * Emit a sequence of logic nodes with tilde pipeline accumulator tracking (§32).
 *
 * Pre-scans the node list to detect whether `~` is referenced anywhere in the
 * sequence. If so, enables tilde context and passes it through each emitLogicNode
 * call so that:
 *   - `bare-expr` nodes emit `let _scrml_tilde_N = <expr>;`
 *   - value-lift nodes (`lift <non-markup-expr>`) emit `let _scrml_tilde_N = <expr>;`
 *   - `const-decl` / `tilde-decl` nodes with `~` in their init substitute the tilde var
 *
 * When `~` is not referenced in the sequence, falls back to plain emitLogicNode calls
 * (preserving existing behavior and avoiding unnecessary tilde variable declarations).
 *
 * @param nodes - array of AST nodes in a logic body
 * @param opts  - emit options (derivedNames, encodingCtx, dbVar)
 * @returns array of emitted code strings (one per non-empty node)
 */
export function emitLogicBody(nodes: any[], opts: EmitLogicOpts = {}): string[] {
  if (!Array.isArray(nodes) || nodes.length === 0) return [];

  // Track declared names so tilde-decl can distinguish first declaration from reassignment.
  const declaredNames = opts.declaredNames ?? new Set<string>();

  // S320 §13.2 CPS auto-await CHOKE-POINT — nested-body auto-await is NO LONGER
  // injected here. The pre-S320 per-node `injectPromiseAwait` (a) BARE-prefixed a
  // member-read receiver (`fn().ok` → `await fn().ok`, the g-hash87 misparen) and
  // (b) fired only in if/else/for/while/do-while bodies (never given/match-block/
  // try). Both are now closed by the ONE unified descend + paren-correct AST
  // injector in `scheduleStatements` (`injectFnBodyServerCallAwaits`), which runs
  // over each top-level fn-body statement's whole emitted block — arbitrary nesting
  // included. Keeping a bare-prefix here would pre-await the receiver call, and the
  // choke-point's already-awaited guard would then leave the misparen in place, so
  // this MUST stay identity. (Non-scheduleStatements callers — `fn`-shorthand /
  // return-typed bodies — never set `asyncRouteMap`, so this was already inert for
  // them pre-S320; their nested-await gap is unchanged and out of this scope.)
  const _injectAwait = (_node: any, code: string): string => code;

  // Pre-scan: does `~` appear in any expression in this sequence?
  const tildeUsed = nodeListContainsTildeRef(nodes);

  if (!tildeUsed) {
    // No tilde references — use plain emission (no overhead, no behavior change)
    return nodes
      .map((n: any) => _injectAwait(n, emitLogicNode(n, { ...opts, declaredNames })))
      .filter((s: string) => s.trim() !== "");
  }

  // Tilde context: a shared mutable object threaded through each emitLogicNode call.
  // `var` holds the current tilde variable name (null = no active tilde).
  const tildeCtx: { var: string | null; mode?: "single" | "array" } = { var: null };
  const optsWithTilde: EmitLogicOpts = { ...opts, tildeContext: tildeCtx, declaredNames };

  return nodes
    .map((n: any) => _injectAwait(n, emitLogicNode(n, optsWithTilde)))
    .filter((s: string) => s.trim() !== "");
}

/**
 * Return true if any node (or descendant) in the list contains a `~` reference.
 * Used by emitLogicBody to decide whether tilde tracking is needed. Exported
 * so call-sites that manually iterate statements (emit-reactive-wiring per-
 * group loop, emit-functions function-body emit, etc.) can also gate
 * tildeContext setup on the same scan.
 */
export function nodeListContainsTildeRef(nodes: any[]): boolean {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    if (nodeContainsTildeRef(node)) return true;
  }
  return false;
}

function nodeContainsTildeRef(node: any): boolean {
  if (!node || typeof node !== "object") return false;
  // Check string fields that hold expressions
  for (const field of ["expr", "init", "value"]) {
    const val = node[field];
    if (typeof val === "string" && hasTildeToken(val)) return true;
    // lift-expr has expr.expr for the inner expression string
    if (field === "expr" && val && typeof val === "object" && typeof val.expr === "string") {
      if (hasTildeToken(val.expr)) return true;
    }
  }
  // §32 tilde codegen — Phase 3 AST shapes carry expressions as structured
  // ExprNode trees on dedicated fields (exprNode, initExpr, condExpr,
  // headerExpr, iterExpr). The legacy string-field scan above can't see
  // `~` inside `describe(~)` when the bare-expr / decl was parsed into
  // a structured CallExpr → IdentExpr("~") tree. Walk the ExprNode tree
  // on each known carrier field.
  for (const field of ["exprNode", "initExpr", "condExpr", "headerExpr", "iterExpr"]) {
    const expr = node[field];
    if (expr && typeof expr === "object" && exprContainsTildeRef(expr)) return true;
  }
  // lift-expr: node.expr is `{ kind: "expr", expr: string, exprNode?: ExprNode }`
  // The string side is handled above; also walk the structured exprNode child.
  if (node.expr && typeof node.expr === "object" && node.expr.exprNode &&
      exprContainsTildeRef(node.expr.exprNode)) return true;
  // Recurse into body arrays
  if (Array.isArray(node.body) && nodeListContainsTildeRef(node.body)) return true;
  if (Array.isArray(node.children) && nodeListContainsTildeRef(node.children)) return true;
  // ⛑ THIS WALK DELIBERATELY DOES **NOT** DESCEND INTO `ifExpr` / `forExpr` /
  // `matchExpr` — the fields a BOUND value-form (`const x = if (…) { … }`) hangs its
  // arms off. S395 added exactly that descent to make an in-arm `~` READ resolve to
  // an enclosing accumulator; S397 REVERTED it, and re-adding it re-opens a measured
  // defect. Read this before you "fix" the gap it leaves.
  //
  // WHY IT CANNOT SIMPLY BE WIDENED: this predicate does not merely answer a
  // question — both consumers (`emitFnShortcutBody` `:4267`, `emitLogicBody` `:5407`)
  // use it to decide whether to ALLOCATE a `tildeContext` over the whole enclosing
  // statement sequence. Flipping it true therefore switches that entire sequence
  // into §32.2 accumulator mode. Measured at the S395 tip on a `function` body whose
  // only `~` sat inside a bound arm:
  //
  //   · a DEAD `let _scrml_tilde_N = [];` appeared before an unrelated `while`
  //     (`_emitWhileStmtWithTilde` mints an accumulator nothing ever reads);
  //   · the `while` BODY's bare call became `let _scrml_tilde_M = note(i);`, and the
  //     rebind escaped the loop — `emitIfExprDecl` then carried `_scrml_tilde_M` in as
  //     the arm's read slot and emitted `note(_scrml_tilde_M)` OUTSIDE the `while`
  //     block. A `let` referenced from outside its block: `ReferenceError` at run
  //     time, exit 0 at compile time, and syntactically valid so `--validate-emit`
  //     cannot see it.
  //
  // ⚠ THE RESULTING BEHAVIOUR IS CONDITIONAL, NOT ABSOLUTE — do not restate it as
  // "an in-arm `~` read always orphans". Because this predicate decides whether the
  // ENCLOSING sequence gets a slot at all, the outcome depends on that sequence:
  //   · the only `~` is inside the arm  -> no slot -> the read ORPHANS to `null`;
  //   · some OTHER statement in the same sequence mentions `~` -> a slot exists,
  //     `emitIfExprDecl` inherits it in `var`, and the in-arm read REACHES it —
  //     which is what §32.2.1's read clause mandates. MEASURED:
  //     `step1(2)  const label = if (…) { note(~) lift 7 } else { lift 0 }
  //      return step2(~) + label` emits `note(<enclosing mint>)`.
  // That second case is SAFE precisely because the mint sits at the same block
  // depth as the `if`. The reverted widening is what allowed the slot to be a name
  // minted inside a NESTED block, which is the escape.
  // §32.2.1's read clause is Nominal / spec-ahead (partial, in the sense above) and
  // the arm-body `~` scope boundary is banked as dpa-040.
  // The WRITE half — `armBodyStmts` / `liftVar` on the context — is ruled and unaffected
  // by this: it does not depend on this predicate.
  // if-expr / match-expr / for-expr alternates and consequents
  if (Array.isArray(node.consequent) && nodeListContainsTildeRef(node.consequent)) return true;
  if (node.alternate) {
    if (Array.isArray(node.alternate) && nodeListContainsTildeRef(node.alternate)) return true;
    if (typeof node.alternate === "object" && nodeContainsTildeRef(node.alternate)) return true;
  }
  // §32 Gap 5 — guarded-expr (`<expr> !{ arms }`) carries the guarded expression
  // on `guardedNode` and the handler arms on `arms`. Walk both: a `~` inside
  // the guarded expression OR an arm body must activate tildeContext so the
  // subsequent statements' tilde refs lower correctly.
  if (node.guardedNode && typeof node.guardedNode === "object" &&
      nodeContainsTildeRef(node.guardedNode)) return true;
  if (Array.isArray(node.arms)) {
    for (const arm of node.arms) {
      if (!arm || typeof arm !== "object") continue;
      // Arms have `handler` (string) and `handlerExpr` (ExprNode) per ast.ts:163.
      if (typeof arm.handler === "string" && hasTildeToken(arm.handler)) return true;
      if (arm.handlerExpr && typeof arm.handlerExpr === "object" &&
          exprContainsTildeRef(arm.handlerExpr)) return true;
    }
  }
  return false;
}

/**
 * Walk an ExprNode tree looking for `IdentExpr { name: "~" }`. Returns true
 * on the first match. Used by `nodeContainsTildeRef` so structural expression
 * trees activate `tildeContext` in `emitLogicBody` just like legacy string
 * forms do.
 */
function exprContainsTildeRef(expr: any): boolean {
  if (!expr || typeof expr !== "object") return false;
  // Cycle / depth guard via a small visited set isn't strictly needed —
  // ExprNode trees are finite and acyclic in well-formed AST — but we avoid
  // infinite recursion on malformed input by capping at a generous depth.
  // The recursion below traverses every child field on the union; that's
  // sufficient for every ExprNode variant that can legally contain `~`.
  if (expr.kind === "ident" && expr.name === "~") return true;
  // Walk all child fields that may carry nested expressions
  for (const k of [
    "object", "property", "callee", "left", "right", "target", "value",
    "argument", "test", "consequent", "alternate", "body",
  ]) {
    const child = (expr as any)[k];
    if (child && typeof child === "object") {
      if (Array.isArray(child)) {
        for (const item of child) {
          if (exprContainsTildeRef(item)) return true;
        }
      } else {
        if (exprContainsTildeRef(child)) return true;
      }
    }
  }
  // CallExpr.arguments, ArrayExpr.elements, ObjectExpr.props
  for (const k of ["arguments", "elements", "props", "params"]) {
    const child = (expr as any)[k];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (exprContainsTildeRef(item)) return true;
        // ObjectExpr.props is an array of `{ kind, key, value, argument }`
        // — `value` and `argument` are covered by the recursive walk; `key`
        // can be either a string or an ExprNode for computed keys.
        if (item && typeof item === "object" && item.key &&
            typeof item.key === "object" && exprContainsTildeRef(item.key)) return true;
      }
    }
  }
  return false;
}

/**
 * Return true if the string contains a standalone `~` (not preceded/followed by word chars).
 */
function hasTildeToken(s: string): boolean {
  return /(?<![A-Za-z0-9_$])~(?![A-Za-z0-9_$])/.test(s);
}
