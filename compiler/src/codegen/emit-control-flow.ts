import { genVar } from "./var-counter.ts";
import { fallbackSqlHandle } from "./sql-handle-name.ts";
import { liftScopeDeclaredNames } from "./declared-name-marks.ts";
import { emitExpr, emitExprField, emitExprFromText, emitConditionField, type EmitExprContext } from "./emit-expr.ts";
import { cStyleInitDeclaration } from "../validators/defer-structure.ts";
import { emitLogicNode, exprCtxOfLogicOpts, emitSqlQueryShape, emitLogicBody, blockScopedDeclaredNames, planBlockArmLift, _awaitMatchArmServerCalls, _matchArmResultIsBlockBody, _blockTailIsValueExpr, emitPropagateArm, givenGuardCondition } from "./emit-logic.js";
import { hasFragmentedLiftBody, emitConsolidatedLift, emitLiftExpr, emitIfStmtWithContainer, emitForStmtWithContainer, buildLiftEngineCtxFromExtras, pushLiftReconcileCtx, popLiftReconcileCtx, buildLiftReconcileCtx, pushLiftRequestIds, popLiftRequestIds, forLiftTreeHasImpureLoop, liftNonKeyedActive, pushLiftNonKeyed, popLiftNonKeyed, withLoopBinders, forHeadKeyword, loopBodyDeclaredNames, liftInitialRenderCall, liftNoteRowIfPlainLoop } from "./emit-lift.js";
import { emitTransitionGuard } from "./emit-machines.ts";
import { emitStringFromTree, parseExprToNode, splitTopLevelCommas } from "../expression-parser.ts";
import { armBodyStatementsFromText, leaveInStatements, objectLiteralArmValue } from "../arm-body-statements.ts";
import { serverArmBlockStatements, serverArmExprNode } from "./arm-structure.ts";
import { iterableHasReactiveRefs, forBodyLiftsMarkup, type FunctionBodyRegistry } from "./reactive-deps.ts";
import { isDestructurePattern, emitDestructurePatternText } from "./emit-destructure-pattern.ts";
import { CGError } from "./errors.ts";
import { lateEngineFacts } from "./utils.ts";
import { recordRefusedLowering } from "./refused-lowering-errors.ts";
import { fnTextHasOwnAwait } from "./js-async-analysis.ts";
import { tenantFloorTouchesSql } from "./rewrite.js";
import { SQL_ERROR_VARIANT_FIELDS, sqlQueryExprShape, unhandledFailureThrow, handledSqlGuardInner, SQL_ATTEMPT_FN } from "./sql-attempt.ts";
import { HOIST_VALUES_PLACEHOLDER } from "../hoist-sql-shape.ts";
import { programStatementRefusal, sqlHoldsOneStatement, currentLoweringSpan } from "./sql-one-statement-guard.ts";
import { literalSpans, armPiecesCover } from "../arm-list-split.ts";

// ---------------------------------------------------------------------------
// Module-level Tier 2 hoist registry (§8.10)
//
// The Batch Planner registers a loop-id → LoopHoist map for each compile
// before CG emission begins. emitForStmt consults this map; if the
// current for-stmt's id is present, the rewritten IN-list path runs in
// place of the plain emission. Cleared after every compile.
// ---------------------------------------------------------------------------

let _hoistMap: Map<string | number, any> | null = null;

/** Called by runCG before emission. Pass null to reset. */
export function setBatchLoopHoists(m: Map<string | number, any> | null): void {
  _hoistMap = m;
}

// ---------------------------------------------------------------------------
// S79 audit fix C.2 — batched IN-list cap (`<program batch-in-list-cap=>`)
// ---------------------------------------------------------------------------
//
// Per-file override of the SQLITE_MAX_VARIABLE_NUMBER ceiling enforced in
// emitted hoisted-loop code. Default 32766 (SQLite 3.32+); adopters with
// Postgres (~65535) or older SQLite (999) override here. Module-level cache
// mirrors `_hoistMap` lifecycle: set per file before generateClientJs /
// generateServerJs, cleared after compile.

let _batchInListCap: number | null = null;

/** Called by runCG before emission. Pass null to reset to default 32766. */
export function setBatchInListCap(cap: number | null): void {
  _batchInListCap = (typeof cap === "number" && cap > 0) ? cap : null;
}

function getBatchInListCap(): number {
  return _batchInListCap ?? 32766;
}

// ---------------------------------------------------------------------------
// Module-level variant payload fields registry (S22 §1a slice 2)
//
// Maps enum variant name → ordered list of declared payload field names. Used
// by emitMatchExpr to resolve positional bindings (e.g. `.Circle(r)` → the
// first declared field of `Circle`). Populated once per file from fileAST's
// typeDecls by setVariantFieldsForFile at the top of generateClientJs /
// generateServerJs, cleared after compile so nothing leaks between files.
//
// Collision policy: if two enums in the same file declare a variant with the
// same name, the first-seen field list wins and the collision is recorded in
// _variantFieldCollisions so the emitter can refuse to destructure positionally
// (since the type would be ambiguous). Named bindings (`.V(field: local)`) are
// always safe — they name the field directly.
// ---------------------------------------------------------------------------

let _variantFields: Map<string, string[]> | null = null;
let _variantFieldCollisions: Set<string> | null = null;
/** Names in `_variantFields` that came from an IMPORTED enum (not a local decl). */
let _importedVariantNames: Set<string> | null = null;
/** Local variants + ambient ParseError only — the error-envelope registry (see getErrorVariantFieldSchema). */
let _localVariantFields: Map<string, string[]> | null = null;
/** S469 r2 — enum name (local or imported local name) → variant → declared fields (see getEnumVariantFieldSchema). */
let _variantFieldsByEnum: Map<string, Map<string, string[] | null>> | null = null;

/**
 * S469 r2 — the declared field list of `Enum::Variant` by the ENUM'S name as this file writes it
 * (a local declaration or an imported enum). `undefined` when this file cannot see the enum (or the
 * enum has no such variant); `null` for a unit variant. The `fail` producer keys its payload by it,
 * so the declaring file and every importing file write ONE shape — the payload shape used to be
 * decided per file ("does this file declare the variant?"), so an importer's `fail` sent the bare
 * value while the declaring file sent the keyed object.
 */
export function getEnumVariantFieldSchema(enumName: string, variantName: string): string[] | null | undefined {
  const m = _variantFieldsByEnum?.get(enumName);
  if (!m || !m.has(variantName)) return undefined;
  const f = m.get(variantName) ?? null;
  return f === null ? null : [...f];
}

/**
 * S469 r2 — impl#1's synthesized CPS transport variants (a server call that failed in transit):
 * their envelope carries a `{ message, fn }` object the SPEC's own examples read whole
 * (`::NetworkError(detail) :> … detail.message`). The ONLY variants a single positional binder may
 * bind as the whole `.data` without a declared field list.
 */
export const CPS_AMBIENT_ERROR_VARIANTS: ReadonlySet<string> = new Set(["NetworkError", "ServerError"]);
/**
 * S438 review (N1/N3) — variant names declared BOTH by a file-local enum and by
 * an imported enum with a DIFFERENT field list. A bare-dot CONSTRUCTOR of such
 * a name is lowered only where TS typed its position (the `__variantFields`
 * stamp); anywhere else (a reassignment, a match-arm result, a handler string)
 * it is E-VARIANT-AMBIGUOUS / left unlowered — never the pre-F11 silent pick
 * of the local enum, which the matching side (bound against the subject's own
 * enum) would then contradict. Set on BOTH the client and server passes.
 */
let _shadowedVariantNames: Set<string> | null = null;
/**
 * S446 — variant names the by-name registries hold ONLY because an IMPORTED
 * enum declares them (no local enum does). Read by the bare-dot constructor
 * lowering (emit-expr.ts emitCall): an UNSTAMPED constructor of such a name —
 * a position TS did not type, whose destination enum codegen cannot see — is
 * never built by name (`conv(.Neg(6))` with `conv(o: Other)` in another file
 * and an imported `Expr.Neg(x)` here); it stays unlowered, the pre-F11 loud
 * failure. The string-rewrite path refuses the same names (they ride its
 * collision set). Set on BOTH the client and server passes, with the shadowed set.
 */
let _importedOnlyVariantNames: Set<string> | null = null;

/**
 * S469 r3 — the per-file variant registries are installed ONCE per file by runCG (codegen/index.ts,
 * before any emitter runs: browser client / server, library, tool, test, worker), so every emission
 * mode keys a `fail` payload and binds an arm by the same field lists. An emitter that installs its own
 * copy (generateClientJs / generateServerJs) RESTORES what it found on exit instead of clearing it:
 * a clear stranded the emitters that run after it in the same file (library mode emits after the
 * server; the additive tool-dep library after the client) with no registry, so a `fail` wrote the bare
 * value while the reader — keyed by the TS-resolved enum — read `data.<field>`: `undefined`, and a
 * deny-list on it logged a denied input in.
 */
export interface VariantRegistrySnapshot { readonly s: readonly unknown[] }
export function snapshotVariantFieldsForFile(): VariantRegistrySnapshot {
  return { s: [_variantFields, _variantFieldCollisions, _importedVariantNames, _localVariantFields, _variantFieldsByEnum, _shadowedVariantNames, _importedOnlyVariantNames] };
}
export function restoreVariantFieldsForFile(snap: VariantRegistrySnapshot): void {
  const [f, c, i, l, b, sh, io] = snap.s as [any, any, any, any, any, any, any];
  _variantFields = f; _variantFieldCollisions = c; _importedVariantNames = i; _localVariantFields = l;
  _variantFieldsByEnum = b; _shadowedVariantNames = sh; _importedOnlyVariantNames = io;
}

export function setShadowedVariantNames(names: Set<string> | null, importedOnly?: Set<string> | null): void {
  _shadowedVariantNames = names && names.size > 0 ? names : null;
  _importedOnlyVariantNames = importedOnly && importedOnly.size > 0 ? importedOnly : null;
}

export function isShadowedVariantName(variantName: string): boolean {
  return _shadowedVariantNames?.has(variantName) ?? false;
}

export function isImportedOnlyVariantName(variantName: string): boolean {
  return _importedOnlyVariantNames?.has(variantName) ?? false;
}

/**
 * §41.13 — the fixed ParseError payload-variant schema. ParseError is imported
 * from `scrml:data`, so its decl is NOT in a consuming file's typeDecls; without
 * seeding it a parseVariant handler/match binding (`::UnknownVariant(tag)`,
 * `::InvalidPayload(field, reason)`, `::Malformed(reason)`) can't resolve its
 * declared field and falls back to the whole `.data` object
 * (g-single-field-handler-payload-bind). The names + field order mirror
 * emit-parse-variant.ts:emitParseErrorFail exactly.
 */
const PARSE_ERROR_VARIANT_FIELDS: ReadonlyArray<readonly [string, string[]]> = [
  ["UnknownVariant", ["tag"]],
  ["InvalidPayload", ["field", "reason"]],
  ["Malformed", ["reason"]],
];

/**
 * Fixed ambient error schemas a `!{}` / failable-`match` arm may bind with no enum in scope:
 * `scrml:host` HostError (`HostError.Thrown(message, name)`, compiler/runtime/stdlib/host.js) and
 * §19.9.10's `Transport(t: ServerCallError)` — the variant every client call of a server function
 * can fail with (impl#1 sends its own CPS `NetworkError` / `ServerError` instead, so it never fires
 * there; the arm still binds the SPEC's one field).
 */
const HOST_ERROR_VARIANT_FIELDS: ReadonlyArray<readonly [string, string[]]> = [
  ["Thrown", ["message", "name"]],
  ["Transport", ["t"]],
  // §19.4.2 — the built-in `Error` of a bare `!` / `! -> Error` function: `Error::Generic(message)`.
  ["Generic", ["message"]],
  // §19.8.1 — `SqlError`, for a `! -> SqlError` function's handler (a `?{}` handler scopes the same
  // schema with enterSqlErrorSchema).
  ...SQL_ERROR_VARIANT_FIELDS.map(([n, f]): readonly [string, string[]] => [n, [...f]]),
  ["BatchPrepareFailed", ["sites"]],
];

export function setVariantFieldsForFile(
  variantFields: Map<string, string[]> | null,
  collisions?: Set<string> | null,
  importedNames?: Set<string> | null,
  byEnum?: Map<string, Map<string, string[] | null>> | null,
): void {
  _variantFieldsByEnum = byEnum ?? null;
  _variantFields = variantFields;
  _variantFieldCollisions = collisions ?? null;
  _importedVariantNames = importedNames ?? null;
  // The ERROR-ENVELOPE registry: file-local variants + the compiler-ambient
  // ParseError schema, WITHOUT imported names (built before the seed below so
  // an imported same-named variant can never shadow ParseError here).
  _localVariantFields = null;
  if (variantFields) {
    _localVariantFields = new Map();
    for (const [name, fields] of variantFields) {
      if (importedNames && importedNames.has(name)) continue;
      _localVariantFields.set(name, fields);
    }
    for (const [name, fields] of PARSE_ERROR_VARIANT_FIELDS) {
      if (!_localVariantFields.has(name)) _localVariantFields.set(name, [...fields]);
    }
    // S469 r2 — and `scrml:host`'s HostError (the `safeCall` / `safeCallAsync` failure), whose
    // payload the runtime builds as `{ message, name }` (compiler/runtime/stdlib/host.js). A
    // `!{ .Thrown(message, name) :> … }` arm binds by it; the binder planner no longer guesses
    // a field list from the binder NAMES when none is visible.
    for (const [name, fields] of HOST_ERROR_VARIANT_FIELDS) {
      if (!_localVariantFields.has(name)) _localVariantFields.set(name, [...fields]);
    }
  }
  // The SqlError schema scope never outlives a file (see enterSqlErrorSchema).
  if (variantFields === null) _sqlErrorSchemaDepth = 0;
  // Seed the ParseError schema for parseVariant binding resolution. Only fill
  // in variants the file does NOT already declare — a file-local enum of the
  // same name always wins (and a genuine cross-enum collision keeps the entry,
  // so `.has` is true and we skip, leaving the collision path untouched).
  if (_variantFields) {
    for (const [name, fields] of PARSE_ERROR_VARIANT_FIELDS) {
      if (!_variantFields.has(name)) _variantFields.set(name, [...fields]);
    }
  }
}

/**
 * §19.8.1 / §19.8.3 (S454) — the SqlError payload schema, in force while the
 * arms of a handler whose subject is a `?{}` query are emitted. Those arms'
 * error type IS SqlError, so `.QueryFailed(m)` binds the `message` field and
 * `.ConstraintViolation(f)` the `field` (matching the envelope `_scrml_sql_error`
 * builds, sql-attempt.ts). Scoped — not seeded into the per-file registries —
 * because a SQL handler is the only place the error type is KNOWN to be
 * SqlError; a file-local enum's same-named variant elsewhere is untouched, and
 * the server pass (which publishes no per-file registry) still resolves it.
 */
let _sqlErrorSchemaDepth = 0;
// S469 r2 — plus §8.9.4's `BatchPrepareFailed { sites }` (one declared field; impl#1 never produces it).
const _sqlErrorSchema: ReadonlyMap<string, string[]> = new Map<string, string[]>([...SQL_ERROR_VARIANT_FIELDS.map(([n, f]): [string, string[]] => [n, [...f]]), ["BatchPrepareFailed", ["sites"]]]);
export function enterSqlErrorSchema(): void { _sqlErrorSchemaDepth++; }
export function exitSqlErrorSchema(): void { if (_sqlErrorSchemaDepth > 0) _sqlErrorSchemaDepth--; }

/**
 * Error-envelope field schema for a variant NAME, for the consumers whose
 * subject is a failable result / `!{}` handler / `fail` payload and whose error
 * enum TS did not resolve: file-local enums + the compiler-ambient ParseError
 * schema (§41.13), never an imported enum's same-named variant. The error type
 * of a failable call is its DECLARED error enum (or an ambient one — ParseError,
 * the CPS `NetworkError`/`ServerError`, which have no field schema and bind the
 * whole `.data`), so a by-name hit on an unrelated imported enum is always
 * wrong here (S438 review F1). This is exactly the pre-F11 lookup.
 */
export function getErrorVariantFieldSchema(variantName: string): string[] | null {
  if (_sqlErrorSchemaDepth > 0) {
    const sqlFields = _sqlErrorSchema.get(variantName);
    if (sqlFields) return [...sqlFields];
  }
  if (!_localVariantFields) {
    // S469 r2 — an emitter that publishes no per-file registry (library / tool mode) still knows
    // the fixed ambient schemas (ParseError, HostError, Transport): the binder planner refuses
    // rather than guesses when no field list is visible, so these must be visible everywhere.
    for (const [name, fields] of [...PARSE_ERROR_VARIANT_FIELDS, ...HOST_ERROR_VARIANT_FIELDS]) {
      if (name === variantName) return [...fields];
    }
    return null;
  }
  if (_variantFieldCollisions && _variantFieldCollisions.has(variantName)
      && !(_importedVariantNames?.has(variantName) ?? false)) return null;
  return _localVariantFields.get(variantName) ?? null;
}



/**
 * Bug 2 (S95) — Lookup helper for the variant payload-field schema. Used by
 * `emit-expr.ts:emitCall` to lower `.Variant(args)` bare-dot constructor
 * calls (and qualified `Enum.Variant(args)` calls — see emitCall for the
 * dispatch logic) into the canonical `{ variant, data }` tagged-object shape
 * matching what the emitted enum-constructor function would return (see
 * `emit-client.ts:emitEnumVariantObjects`).
 *
 * Returns the ordered declared field-name list for a payload variant, or
 * `null` when the variant name is unknown (unit variant, or no enum decl in
 * the current file declares the name).
 *
 * Collision policy mirrors the existing positional-binding path: when two
 * enums in the same file declare a variant with the same name, the variant
 * is in `_variantFieldCollisions` and we conservatively return `null` here
 * (caller falls back to the legacy `callee(args)` emission — which today
 * produces broken code only when the callee was bare-dot; with a qualified
 * `Enum.Variant(args)` the enum-namespaced constructor handles the
 * disambiguation correctly).
 */
export function getVariantFieldSchema(variantName: string): string[] | null {
  if (!_variantFields) return null;
  if (_variantFieldCollisions && _variantFieldCollisions.has(variantName)) return null;
  return _variantFields.get(variantName) ?? null;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface IfOpts {
  derivedNames?: Set<string>;
  /**
   * Bug 61 — dotted synth-cell keys, threaded into the if-condition's
   * EmitExprContext + the body opts so `@<compound>.<synthProp>` reads inside
   * if/else conditions + bodies route to the dotted synth cell. Sibling to
   * `derivedNames`.
   */
  synthCellKeys?: Set<string>;
  /**
   * Names declared in an outer scope (let/const/lin). Threaded through
   * control-flow constructs so bare `x = expr` reassignments inside an
   * if/else/for/while body are recognized as reassignments rather than
   * new tilde-decls. Without this, the tilde-decl emission path would
   * produce `const x = expr` shadows (Bug B) or _scrml_derived_declare
   * calls for plain locals (Bug F).
   */
  declaredNames?: Set<string>;
  /**
   * C5 — propagate the "we are inside a function body" flag through control-
   * flow nesting so state-decl reassignments inside `if (…) { @x = … }`
   * don't emit a `_scrml_init_set` sidecar (which would clobber the cell's
   * canonical declaration-time init thunk).
   */
  insideFunctionBody?: boolean; returnExitsWrapper?: boolean;
  /**
   * S144 (GITI-020) — emission boundary, threaded so a channel-cell write
   * `@cell = expr` nested inside an if/else body on the SERVER boundary reaches
   * the broadcast-wire lowering arm in emit-logic (which gates on
   * `boundary === "server"`). Without this, the nested-body opts default to
   * client mode and the write mis-lowers to `_scrml_reactive_set` (undefined in
   * the emitted `.server.js`).
   */
  boundary?: "client" | "server";
  /**
   * S144 (GITI-020) — channel-owned cell set, threaded alongside `boundary` so
   * the nested-body broadcast-wire arm can confirm the LHS bare name is a
   * channel-declared cell. Sibling to `boundary`; both must reach the nested
   * body for the broadcast lowering to fire.
   */
  channelOwnedCells?: Set<string> | null; serverCellWrites?: boolean;
  /**
   * S144 Cluster E / Bug-AB Defect 1 — engine + machine context threaded
   * through `if (…) { … }` bodies so a nested `@engineVar = .X` direct write
   * or `@engineVar.advance(.X)` call routes through the canonical engine
   * dispatch (`_scrml_engine_direct_set` / `_scrml_engine_advance` +
   * `__scrml_engine_<var>_fire_hooks`) instead of emitting a bare
   * `_scrml_reactive_set` / a method call on the variant-string value.
   *
   * Mirrors the field set the match-arm-block path already forwards
   * (rewriteBlockBody → EngineRewriteCtx). Without these, an engine
   * transition triggered from a free program-scope `function` body whose
   * write sits inside an if/else never fires its `<onTransition>` handlers.
   * (S144 landing: merged with the GITI-020 boundary/channelOwnedCells fields
   * above — both A+B and Bug-AB extend this same IfOpts; `boundary` is shared.)
   */
  engineBindings?: Map<string, import("./emit-engine.ts").EngineBindingInfo> | null;
  engineVarNames?: Set<string> | null;
  enginesWithHooks?: Set<string> | null;
  enginesWithOnTimeout?: Set<string> | null;
  enginesWithIdleWatchdog?: Set<string> | null;
  enginesWithInternalRules?: Set<string> | null;
  enginesWithHistory?: Set<string> | null;
  // §51.0.S (S155 batch 3) — message-plane routing inputs.
  enginesWithMessageArms?: Set<string> | null;
  engineMessageVariants?: Map<string, Set<string>> | null;
  machineBindings?: Map<string, MachineBindingInfo> | null;
  /**
   * S213 ss15 item 4 — `<request>` id set, threaded so a bare
   * `if (<#feed>.loading) { lift … }` condition (and the lift bodies it guards)
   * routes the `<#feed>` ref to the reactive `_scrml_request_feed` object rather
   * than the §36 `_scrml_input_state_registry` (which `<request>` never
   * populates). Mirrors the inline-path Seam-2 routing (emit-expr.ts:541-549).
   * null/empty = no `<request>` in the file → byte-identical pre-fix emission.
   */
  requestIds?: Set<string> | null;
  /**
   * Bug 72 (S158) — enclosing `for`-loop variable name, threaded so a nested
   * `<each>` inside an `if`/`else` body that sits inside a lifted `for` lowers
   * its inner `@.` to the inner each's iter var (§17.7.3 innermost-scope rule).
   * Reaches the consolidated-lift calls below. null = no enclosing for →
   * byte-identical pre-fix emission.
   */
  scopeVar?: string | null;
  /**
   * Issue #1 (b2bf9959 follow-on, ss19 #8) — sibling server-fn peer names +
   * the bare-peer-call accumulator, threaded through the if CONDITION ctx +
   * if/else BODY opts. A server-fn -> sibling-server-fn call appearing inside
   * an `if (...)` condition or body must lower to `await <peer>(...)` (the
   * peer is async); a peer call in a non-awaitable sync-callback position is
   * recorded for the E-SERVER-FN-IN-SYNC-CALLBACK diagnostic. Without this the
   * control-flow dispatch dropped serverFnNames, so the call emitted a BARE
   * unawaited Promise -> silent-wrong comparison/branch (an auth hash compared
   * against a Promise never matches).
   */
  serverFnNames?: Set<string> | null;
  /**
   * #284 — indirect-peer alias names (`const check = isAllowed; if (check(rows))`).
   * An aliased peer call in an if condition/body must `await` exactly like a
   * direct peer call, else an always-truthy Promise slips through the guard.
   */
  serverFnPeerAliasNames?: Set<string> | null; serverFnPeerDispatchObjs?: Set<string> | null;
  syncPeerCalls?: Array<{ name: string; span: unknown }> | null;
  /**
   * i87 §13.2 — position-invariant auto-await classifier inputs. Threaded so a
   * client->server-fn fetch call (`const x = fn()` / `res = fn()`) inside the
   * if/else BODY gets its `await` via emitLogicBody's injectPromiseAwait (the
   * client-boundary sibling of the ss19 #8 server->peer await). Consumed by
   * `_asyncAwaitBodyOpts`. null/absent = pre-i87 emission unchanged.
   */
  asyncRouteMap?: { functions: Map<string, { boundary?: string; functionName?: string; [k: string]: unknown }> } | null;
  asyncCalleeMap?: Map<string, string> | null;
  // Opaque §13.2.1 classifier passthrough (threaded into emitLogicBody's
  // injection, never destructured here) — the value shape's routing fields are
  // read downstream by kind/isAsync only, so this annotation carries just those
  // (keeps the P3-FOLLOW migration-hygiene budget clean).
  asyncExportRegistry?: Map<string, Map<string, { kind: string; category: string; isAsync?: boolean }>> | null;
  asyncFilePath?: string | null;
  /**
   * §59 (ss52) — NON-REACTIVE LOCAL map/set/ordered names, threaded through the
   * if CONDITION ctx + if/else BODY opts so a block-scoped local
   * `m.insert(...)`/`m.size`/`s.has(k)` lowers.
   */
  localMapVarNames?: Set<string> | null;
  localSetVarNames?: Set<string> | null;
  localOrderedMapVarNames?: Set<string> | null;
  /**
   * §59 (g-reactive-map-set-control-flow) — REACTIVE `@`-cell value-native
   * map/set/ordered-map names, threaded through the if CONDITION ctx + if/else
   * BODY opts so a reactive `@m.insert(...)`/`@m.size`/`@s.has(k)`/`@m[k]` inside
   * a control-flow construct lowers to the `_scrml_map_*` form (the same lowering
   * top-level reactive already produces). The reactive twin of the ss52 local
   * sets above — closes the pre-existing control-flow raw-emit gap ss52 filed.
   */
  mapVarNames?: Set<string> | null;
  setVarNames?: Set<string> | null;
  orderedMapVarNames?: Set<string> | null;
}

// §51.5 — Machine binding info for transition guard emission in rewriteBlockBody
interface MachineBindingInfo {
  engineName: string;
  tableName: string;
  rules: Array<{ from: string; to: string; guard: string | null; label: string | null; effectBody: string | null }>;
}

/**
 * §51.0.F + §51.0.G — Engine context threaded into `rewriteBlockBody` so that
 * event-handler bodies containing `@engineVar = .X` (direct write) AND
 * `@engineVar.advance(.X)` (loud advance) route through the canonical
 * write-guard path instead of bypassing it.
 *
 * Bug #6 (s83-a7): event-handler emission paths (`emit-event-wiring.ts` +
 * `emit-variant-guard.ts`'s arm-wire fn) previously called `rewriteBlockBody`
 * with NO engine context, so `@phase = .Loading` inside `onclick=${...}`
 * silently emitted a bare `_scrml_reactive_set`. That bypassed `rule=`
 * enforcement, `<onTransition>` hooks, `internal:rule=` distinct path,
 * history-cell capture, and the history-restore flag — all of which fire
 * correctly when the SAME assignment appears inside a function body
 * (because emit-logic.ts:_emitReactiveSet threads engineBindings there).
 *
 * `engineBindings` is the per-engine direct-write info (consumed at the
 * `@engineVar = .X` site). `exprCtxExtras` carries the partial
 * EmitExprContext that lets `.advance()` calls inside event-handler bodies
 * dispatch to `_scrml_engine_advance` via the C13 detection arm in
 * `emit-expr.ts:emitCall`.
 */
export interface EngineRewriteCtx {
  engineBindings?: Map<string, import("./emit-engine.ts").EngineBindingInfo> | null;
  exprCtxExtras?: Pick<
    EmitExprContext,
    | "engineVarNames"
    | "enginesWithHooks"
    | "enginesWithOnTimeout"
    | "enginesWithIdleWatchdog"
    | "enginesWithInternalRules"
    | "enginesWithHistory"
    // §51.0.S (S155 batch 3) — message-plane routing inputs.
    | "enginesWithMessageArms"
    | "engineMessageVariants"
    // §51.0.F (Option A comprehensive engine-routing) — engine binding-info
    // threaded into nested-expression contexts (arm-result expressions,
    // event-handler bodies) so `@engineCell = .X` writes appearing inside
    // a sub-expression (e.g., `.A => myFn(@engineCell = .B)`) route through
    // the canonical write-guard via `emit-expr.ts:emitAssign`.
    | "engineBindings"
  > | null;
}

/**
 * §51.0.N + §51.0.Q.1 (Bug #2 follow-up for the string-rewrite path) — detect
 * the `.Variant.history` restore-form on the RHS of an engine-bound direct
 * assignment when the RHS is only available as raw source text (the case
 * inside `rewriteBlockBody`, which operates on event-handler body strings
 * before any ExprNode parse).
 *
 * Accepted shapes (mirrors `emit-logic.ts:detectHistoryForm` semantics):
 *   `.Playing.history`                → strip → `.Playing`
 *   `AppMode.Playing.history`         → strip → `AppMode.Playing`
 *   `(.Playing).history`              → strip → `.Playing`
 *   `AppMode.Playing.history.foo`     → no strip (`.foo` follows)
 *   `getX().history`                  → no strip (non-variant base)
 *
 * The check is conservative — the suffix MUST be exactly `.history` at the
 * very end of the RHS expression. Inner usages (e.g. computed expressions
 * referencing `.history` in the middle of a sub-call) are out of scope.
 */
function detectHistoryFormFromString(rhs: string): { isHistoryForm: boolean; strippedRhs: string } {
  const trimmed = rhs.trim();
  // Suffix must be `.history` (word-final — `.historyExtra` does NOT count).
  const m = trimmed.match(/^(.*?)\.history\s*$/s);
  if (!m) return { isHistoryForm: false, strippedRhs: trimmed };
  const base = m[1].trim();
  if (base.length === 0) return { isHistoryForm: false, strippedRhs: trimmed };
  // Base must look like a variant target: either starts with `.` (bare-dot
  // variant tag) OR is a member expression on a (presumed-enum) ident chain.
  // Accept `(.X)` parenthesized form too — strip outer parens for the check.
  let baseForCheck = base;
  while (baseForCheck.startsWith("(") && baseForCheck.endsWith(")")) {
    baseForCheck = baseForCheck.slice(1, -1).trim();
  }
  if (baseForCheck.length === 0) return { isHistoryForm: false, strippedRhs: trimmed };
  // Variant shapes accepted:
  //   `.Foo`               (bare-dot)
  //   `Type.Foo`           (qualified)
  //   `Outer.Type.Foo`     (deeper qualified — still ident chain)
  // Reject: trailing parens (function call), brackets (index), operators.
  if (!/^(\.)?[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$/.test(baseForCheck)) {
    return { isHistoryForm: false, strippedRhs: trimmed };
  }
  return { isHistoryForm: true, strippedRhs: base };
}

// ---------------------------------------------------------------------------
// i87 §13.2 — position-invariant auto-await body opts
// ---------------------------------------------------------------------------

/**
 * S469 (g-server-return-match-failable-subject-unawaited-s469) — THE one context a `match`
 * SUBJECT is lowered in, for every match lowering (the value IIFE `emitMatchExpr`, the
 * statement / declaration inline lowerings, the multi-scrutinee forms). Whether the subject is
 * awaited is decided in ONE place — `emitCall`, from the async facts this context carries —
 * so every position agrees with what a plain statement of the same body would emit.
 *
 * Before: each lowering hand-built its own header context. The value IIFE's carried no async
 * fact at all, so `return match check(k) { .Denied(r) :> … else :> "ok" }` in a SERVER function
 * emitted `const _scrml_match_3 = check(k);` — a Promise, whose tag reads `.Ok` — and a DENIED
 * input ran `else` (200 "ok"); the statement lowering had been patched with its own list
 * (g-server-statement-match-failable-subject-unawaited-s468).
 *
 * `opts` is either a statement's options (`EmitLogicOpts` — the facts come from
 * `exprCtxOfLogicOpts`, the same builder every statement expression uses) or, for a `match`
 * nested inside an expression, the enclosing `EmitExprContext` (it already carries the facts its
 * builder put there; its own `mode` is kept). The IIFE header is chosen afterwards from the
 * emitted bytes (`_iifeHasOwnAwait`), so an awaited subject makes the value IIFE `async` and
 * awaited — which is legal exactly where `emitCall` chose to await (a sync callback sets
 * `peerAwaitable = false`, so no `await` is emitted there).
 */
export function matchSubjectCtx(opts: any, mode: "client" | "server"): EmitExprContext {
  if (!opts) return { mode };
  // The expression-position bridge (emit-expr.ts `emitMatchExpr`) hands the arms a bare options
  // object and the enclosing expression context separately.
  if (opts.enclosingExprCtx) return { ...(opts.enclosingExprCtx as EmitExprContext) };
  if (typeof opts.mode === "string" && opts.boundary === undefined) return { ...(opts as EmitExprContext) };
  return { ...exprCtxOfLogicOpts(opts), mode };
}

/**
 * S469 — the async facts a match ARM's expressions are lowered with (the arm context keeps the
 * match's own mode and engine extras; only these travel): `hostAsyncFacts` plus the server peer
 * sets and the sync-callback accumulator. Read from the statement options, or — for a match the
 * expression bridge lowers — from the enclosing expression context.
 */
export function matchArmAsyncFacts(opts: any): Partial<EmitExprContext> {
  const src = opts?.enclosingExprCtx ?? opts;
  if (!src) return {};
  return {
    ...hostAsyncFacts(src),
    serverFnNames: src.serverFnNames ?? null,
    serverFnPeerAliasNames: src.serverFnPeerAliasNames ?? null,
    serverFnPeerDispatchObjs: src.serverFnPeerDispatchObjs ?? null,
    syncPeerCalls: src.syncPeerCalls ?? null,
  };
}

/**
 * S465 (fix round 1) — the client async FACTS that travel WITH the host-async flag
 * (`clientAsyncBody`): the transitively-async peer set and the stdlib classifier
 * inputs. The flag alone told `emitExpr` "await is legal here" but not WHICH
 * callees are async, so one hop into an `if` / `while` / `for` condition or body
 * a Promise-returning peer import was not recognised: `if ([p].some(x =>
 * check(x, h)))` tested a pending (truthy) Promise instead of taking the
 * async-combinator lowering a top-level statement of the same body gets, and the
 * structural backstop (which assumes that lowering) stayed silent. Spread
 * wherever the flag is forwarded and into every condition / header ctx. Empty
 * outside an async client host, so server and sync emission are unchanged.
 */
export function hostAsyncFacts(opts: any): {
  clientAsyncBody?: true; clientAsyncFnNames?: Set<string>; asyncCalleeMap?: any; asyncExportRegistry?: any;
} {
  if (!opts || opts.clientAsyncBody !== true) return {};
  return {
    clientAsyncBody: true,
    ...(opts.clientAsyncFnNames ? { clientAsyncFnNames: opts.clientAsyncFnNames } : {}),
    ...(opts.asyncCalleeMap ? { asyncCalleeMap: opts.asyncCalleeMap } : {}),
    ...(opts.asyncExportRegistry ? { asyncExportRegistry: opts.asyncExportRegistry } : {}),
  };
}

/**
 * s491 (§51.0.F, §51.0.G) — the transition-checked-cell facts (`<engine>` cells, and the legacy
 * machine bindings) that a loop must hand to its body and its header. `emitIfStmt` forwarded
 * them; `for` / `while` / `do` did not, so a `@phase = .X` inside a loop was a plain cell write:
 * no `rule=` check, no `<onTransition>`. Client emission only; empty when the file has neither.
 */
export function hostEngineFacts(opts: any): Record<string, unknown> {
  if (!opts || opts.boundary === "server") return {};
  const out: Record<string, unknown> = {};
  for (const k of [
    "engineBindings", "engineVarNames", "enginesWithHooks", "enginesWithOnTimeout", "enginesWithIdleWatchdog",
    "enginesWithInternalRules", "enginesWithHistory", "enginesWithMessageArms", "engineMessageVariants",
    "machineBindings",
  ]) if (opts[k]) out[k] = opts[k];
  return lateEngineFacts(out);
}

/**
 * Build the async auto-await opts to spread into a control-flow STATEMENT
 * body's `emitLogicBody` call (if/else/for/while/do-while). When the enclosing
 * scheduled function threaded `asyncRouteMap` (the sole gate — asyncFilePath /
 * calleeMap / exportRegistry are optional §13.2.1 classifier inputs, NOT
 * preconditions), this enables `emitLogicBody`'s per-statement
 * `injectPromiseAwait` so a `const x = serverFn()` / `res = serverFn()` one
 * block deep gets its `await` exactly as a top-level statement does (i87).
 * Returns `{}` (no auto-await) when asyncRouteMap is absent — the pre-i87
 * emission is byte-identical.
 *
 * Deliberately NOT applied to the match-arm body path: the client match
 * lowering is a SYNC IIFE (`(function(){…})()`) where `await` is illegal.
 */
function _asyncAwaitBodyOpts(opts: any): {
  asyncRouteMap?: any; asyncCalleeMap?: any; asyncExportRegistry?: any; asyncFilePath?: any; awaitNestedPromises?: boolean;
  clientAsyncBody?: boolean;
} {
  // Gate on `asyncRouteMap` ALONE. asyncFilePath / asyncCalleeMap /
  // asyncExportRegistry are CLASSIFIER INPUTS (stdlib-Promise resolution), NOT
  // preconditions for nested-await: server-fn detection (isServerCallExpr)
  // needs only routeMap. Gating on asyncFilePath made nested-await entry-point-
  // dependent — a caller that threads routeMap but leaves filePath falsy (empty
  // string) would silently suppress the await. asyncFilePath flows through as a
  // pure passthrough (defaulted to "" so isPromiseReturningCallExpr is happy).
  if (!opts || !opts.asyncRouteMap) return {};
  return {
    asyncRouteMap: opts.asyncRouteMap,
    asyncFilePath: opts.asyncFilePath ?? "",
    asyncCalleeMap: opts.asyncCalleeMap ?? null,
    asyncExportRegistry: opts.asyncExportRegistry ?? null,
    awaitNestedPromises: true,
    // U1 FIX ROUND (F4) — forward the host-async flag into the loop/branch body.
    // These paths already forwarded `serverFnNames` but NOT `clientAsyncBody`, so
    // U1's own gate failed one block deep: `if flag { @count = loadRows().length }`
    // stayed byte-identical to base — still `.length` off a pending Promise, still
    // silent. Safe here because the emitted HOST for an if/for/while body IS the
    // enclosing async function (unlike the match arm, which interposes its own
    // IIFE — see the F1 fix at the match lowering).
    ...hostAsyncFacts(opts),
  };
}

// ---------------------------------------------------------------------------
// if / else
// ---------------------------------------------------------------------------

/**
 * g-impl1-markup-if-branch-memo-stale-render-s462 — the condition collector for
 * a markup `${ if … }` lift group.
 *
 * emit-reactive-wiring renders such a group as two effects: one that evaluates
 * the chain's conditions and picks an arm, and one that renders the picked arm
 * (see `emitLiftGroup`). It needs each arm's condition exactly as the if
 * emitter lowers it, and the chain's code with every condition replaced by an
 * arm-index test. Rather than re-implement the lowering, it activates a
 * collector around the ordinary emission of the group's one `if-stmt`: when the
 * emitter reaches a node the collector targets, it records the lowered
 * condition and brackets it in the emitted text with two comment markers unique
 * to the collector. The caller then derives both texts from the one emission —
 * markers stripped (byte-identical to the uncollected emission) and markers +
 * condition replaced by the arm test — so nothing is emitted twice.
 *
 * Only the chain is targeted, by node identity: the root `if-stmt`, then each
 * `else if` (an `else` whose body is exactly one `if-stmt`). An `if` nested in
 * an arm body is a different node and is emitted unchanged.
 */
export interface IfChainCollector {
  /** Unique id; the markers are `/*scrml-arm-<id>-<i>*\/`. */
  id: string;
  /** The node whose condition is collected next; null once the chain ends. */
  target: any;
  /** Lowered condition of arm i, in chain order. */
  conds: string[];
  /** True when the chain ends in a plain `else` (an arm with no condition). */
  hasElse: boolean;
}

const _ifChainCollectors: IfChainCollector[] = [];

export function pushIfChainCollector(c: IfChainCollector): void { _ifChainCollectors.push(c); }
export function popIfChainCollector(): void { _ifChainCollectors.pop(); }

/** The opening marker of arm `i` of collector `c`. */
export function ifChainArmOpen(c: IfChainCollector, i: number): string { return `/*scrml-arm-${c.id}-${i}*/`; }
/** The closing marker of arm `i` of collector `c`. */
export function ifChainArmClose(c: IfChainCollector, i: number): string { return `/*scrml-arm-end-${c.id}-${i}*/`; }

/**
 * Called by an if emitter with the node it is emitting and its lowered
 * condition. Returns the text to place between `if (` and `)`: the condition
 * itself, or — when the innermost collector targets this node — the condition
 * bracketed by that collector's markers. Advances the collector to the node's
 * `else if`, or records a plain `else`.
 */
export function collectIfChainCond(node: any, cond: string): string {
  const c = _ifChainCollectors.length > 0 ? _ifChainCollectors[_ifChainCollectors.length - 1] : null;
  if (!c || c.target !== node) return cond;
  const i = c.conds.length;
  c.conds.push(cond);
  const alt = node.alternate;
  const altList: any[] = alt == null ? [] : (Array.isArray(alt) ? alt : [alt]);
  if (altList.length === 1 && altList[0] && altList[0].kind === "if-stmt") {
    c.target = altList[0];
  } else {
    c.target = null;
    c.hasElse = altList.length > 0;
  }
  return `${ifChainArmOpen(c, i)}${cond}${ifChainArmClose(c, i)}`;
}

/**
 * Emit an if statement.
 */
export function emitIfStmt(node: any, opts: IfOpts = {}): string {
  // S213 ss15 item 4 — make the file's `<request>` id set active for this if's
  // condition + lift bodies so a `<#feed>.loading` ref routes to the reactive
  // `_scrml_request_feed` object (Seam 2). The set is file-global; nested pushes
  // of the same set are harmless (top-of-stack always wins). popped on exit.
  pushLiftRequestIds(opts.requestIds ?? null);
  try {
    return _emitIfStmtInner(node, opts);
  } finally {
    popLiftRequestIds();
  }
}

function _emitIfStmtInner(node: any, opts: IfOpts = {}): string {
  const lines: string[] = [];
  const _ifExprCtx: EmitExprContext = { mode: opts.boundary === "server" ? "server" : "client", ...hostAsyncFacts(opts), ...hostEngineFacts(opts), derivedNames: opts.derivedNames ?? null, synthCellKeys: opts.synthCellKeys ?? null, requestIds: opts.requestIds ?? null, serverFnNames: opts.serverFnNames ?? null, serverFnPeerAliasNames: opts.serverFnPeerAliasNames ?? null, serverFnPeerDispatchObjs: opts.serverFnPeerDispatchObjs ?? null, syncPeerCalls: opts.syncPeerCalls ?? null,
    // ss52 — NON-REACTIVE LOCAL map/set names so a condition `if (s.has(k))` /
    // `if (m.size > 0)` on a pure-fn local lowers.
    localMapVarNames: opts.localMapVarNames ?? null, localSetVarNames: opts.localSetVarNames ?? null, localOrderedMapVarNames: opts.localOrderedMapVarNames ?? null,
    // g-reactive-map-set-control-flow — REACTIVE `@`-cell map/set names so a
    // condition `if (@s.has(k))` / `if (@m.size > 0)` lowers to `_scrml_map_*`
    // (the reactive twin of the local sets above; closes the ss52-filed gap).
    mapVarNames: opts.mapVarNames ?? null, setVarNames: opts.setVarNames ?? null, orderedMapVarNames: opts.orderedMapVarNames ?? null,
    // S454 — an expression-position `?{}` / `!{}` in the condition lowers with these options.
    logicOpts: opts };
  const _ifCond = emitConditionField(node.condExpr, node.condition ?? node.test ?? "true", _ifExprCtx);
  lines.push(`if (${collectIfChainCond(node, _ifCond)}) {`);

  const consequent: any[] = node.consequent ?? node.body ?? [];

  // Thread declaredNames through body emissions so bare `x = expr`
  // reassignments inside the if/else body are recognized as rebinds of
  // outer lets (Bug B + F). C5: also thread insideFunctionBody so nested
  // state-decl reassignments don't leak _scrml_init_set sidecars.
  const bodyOpts = {
    derivedNames: opts.derivedNames,
    synthCellKeys: opts.synthCellKeys,
    declaredNames: opts.declaredNames,
    insideFunctionBody: opts.insideFunctionBody,
    returnExitsWrapper: opts.returnExitsWrapper,
    // S144 (GITI-020): thread boundary + channelOwnedCells so a nested
    // `@cell = expr` on the server boundary reaches the broadcast-wire arm.
    boundary: opts.boundary,
    channelOwnedCells: opts.channelOwnedCells, serverCellWrites: opts.serverCellWrites,
    // S144 Cluster E / Bug-AB Defect 1 — forward engine + machine context so
    // a nested `@engineVar = .X` / `@engineVar.advance(.X)` inside the if/else
    // body dispatches through the engine helpers (fire_hooks) rather than a
    // bare reactive_set. Tree-shaken: undefined fields are simply ignored by
    // the downstream emitLogicNode opt-consumers.
    ...(opts.engineBindings ? { engineBindings: opts.engineBindings } : {}),
    ...(opts.engineVarNames ? { engineVarNames: opts.engineVarNames } : {}),
    ...(opts.enginesWithHooks ? { enginesWithHooks: opts.enginesWithHooks } : {}),
    ...(opts.enginesWithOnTimeout ? { enginesWithOnTimeout: opts.enginesWithOnTimeout } : {}),
    ...(opts.enginesWithIdleWatchdog ? { enginesWithIdleWatchdog: opts.enginesWithIdleWatchdog } : {}),
    ...(opts.enginesWithInternalRules ? { enginesWithInternalRules: opts.enginesWithInternalRules } : {}),
    ...(opts.enginesWithHistory ? { enginesWithHistory: opts.enginesWithHistory } : {}),
    ...(opts.enginesWithMessageArms ? { enginesWithMessageArms: opts.enginesWithMessageArms } : {}),
    ...(opts.engineMessageVariants ? { engineMessageVariants: opts.engineMessageVariants } : {}),
    ...(opts.machineBindings ? { machineBindings: opts.machineBindings } : {}),
    // S213 ss15 item 4 — thread requestIds into the if/else body so a NESTED
    // `else if (<#profile>.error)` (which lowers via emitLogicBody ->
    // emitLogicNode -> emitIfStmt) still routes its condition + lift body to
    // the request state object. Without this the inner if loses requestIds and
    // falls back to the §36 registry (the SPEC §6.7.7 Example 1 else-if arm).
    ...(opts.requestIds ? { requestIds: opts.requestIds } : {}),
    scopeVar: opts.scopeVar ?? null,
    // ss19 #8 — peer-call threading into the if/else body (see IfOpts).
    ...(opts.serverFnNames ? { serverFnNames: opts.serverFnNames } : {}),
    // U1 FIX ROUND (F4) — the host-async flag must travel WITH serverFnNames, or
    // U1's gate fails inside the branch body and the await is silently skipped.
    ...hostAsyncFacts(opts),
    // #284 — indirect-peer alias set into the if/else body.
    ...(opts.serverFnPeerAliasNames ? { serverFnPeerAliasNames: opts.serverFnPeerAliasNames } : {}), ...(opts.serverFnPeerDispatchObjs ? { serverFnPeerDispatchObjs: opts.serverFnPeerDispatchObjs } : {}),
    ...(opts.syncPeerCalls ? { syncPeerCalls: opts.syncPeerCalls } : {}),
    // i87 §13.2 — enable position-invariant auto-await for a client->server-fn
    // fetch call nested in the if/else body (client-boundary sibling of ss19 #8).
    ..._asyncAwaitBodyOpts(opts),
    // ss52 — NON-REACTIVE LOCAL map/set names so a block-scoped local
    // `m.insert(...)`/`m.size`/`m[k]` inside the if/else body lowers.
    ...(opts.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}),
    ...(opts.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}),
    ...(opts.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}),
    // g-reactive-map-set-control-flow — REACTIVE `@`-cell map/set names so a
    // reactive `@m.insert(...)`/`@m.size`/`@m[k]` inside the if/else body lowers.
    ...(opts.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}),
    ...(opts.setVarNames ? { setVarNames: opts.setVarNames } : {}),
    ...(opts.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}),
  };

  // S415 — the then-limb and the else-limb are two SEPARATE blocks, and `bodyOpts`
  // is one object shared by both. Each gets its own copy of `declaredNames` (see
  // `blockScopedDeclaredNames`): without it a `let row` in the then-limb marked `row`
  // declared for the else-limb, where no such binding exists, and the else-limb's
  // `row = "b"` emitted as a bare assignment to nothing.
  if (hasFragmentedLiftBody(consequent)) {
    const liftCode = emitConsolidatedLift(consequent, { engineCtx: buildLiftEngineCtxFromExtras(lateEngineFacts(opts)), scopeVar: opts.scopeVar ?? null, ...(opts.declaredNames != null ? { declaredNames: opts.declaredNames } : {}) });
    if (liftCode) lines.push(`  ${liftCode}`);
  } else {
    for (const code of emitLogicBody(consequent, { ...bodyOpts, declaredNames: blockScopedDeclaredNames(opts.declaredNames) })) {
      lines.push(`  ${code}`);
    }
  }

  lines.push(`}`);
  if (node.alternate) {
    const alternate: any[] = Array.isArray(node.alternate) ? node.alternate : [node.alternate];

    if (hasFragmentedLiftBody(alternate)) {
      lines.push(`else {`);
      const liftCode = emitConsolidatedLift(alternate, { engineCtx: buildLiftEngineCtxFromExtras(lateEngineFacts(opts)), scopeVar: opts.scopeVar ?? null, ...(opts.declaredNames != null ? { declaredNames: opts.declaredNames } : {}) });
      if (liftCode) lines.push(`  ${liftCode}`);
      lines.push(`}`);
    } else {
      lines.push(`else {`);
      for (const code of emitLogicBody(alternate, { ...bodyOpts, declaredNames: blockScopedDeclaredNames(opts.declaredNames) })) {
        lines.push(`  ${code}`);
      }
      lines.push(`}`);
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// for
// ---------------------------------------------------------------------------

/**
 * Emit a for statement.
 *
 * When the iteration source is a reactive variable (`@varName`), the generated JS
 * subscribes to that variable and re-renders the loop body on changes. This is the
 * §6.5 reactive for/lift pattern.
 *
 * Non-reactive iterables use the plain for-loop path.
 */
/**
 * SPEC §49.2.2 / §49.4.2 — a loop label (`outer: for (…) { … continue outer }`) is
 * a statement-level annotation on the loop; `break label` / `continue label` name
 * it. The front-end keeps it on the `for-stmt` (`node.label`) as on `while` /
 * `do`; every plain `for` header emits it (S465 r2 — it was dropped, so the
 * labelled `continue` was a JS syntax error).
 */
function forLabelPrefix(node: any): string {
  return typeof node?.label === "string" && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(node.label) ? `${node.label}: ` : "";
}

/**
 * S465 r3 — the names a C-style `for` header DECLARES (`for (let i = 0, j = n; …)`
 * → i, j), read from the structured declarators when the init was read
 * (`cStyleInitDeclaration`), else from the header's init text. Empty when the
 * init is not a declaration (`for (i = 0; …)` assigns an outer name).
 */
function cStyleDeclaredLoopNames(decl: { declarators: any[] } | null, initText: string): string[] {
  const out: string[] = [];
  if (decl) {
    for (const d of decl.declarators) {
      const t = d?.target ?? d?.left;
      if (t && t.kind === "ident" && typeof t.name === "string") out.push(t.name);
    }
    if (out.length === decl.declarators.length) return out;
    out.length = 0;
  }
  const m = /^\s*(?:let|const|var)\s+([\s\S]+)$/.exec(initText ?? "");
  if (!m) return out;
  for (const part of splitTopLevelCommas(m[1])) {
    const id = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)/.exec(part);
    if (id) out.push(id[1]);
  }
  return out;
}

/**
 * S465 r4 — a `for` pattern's default values lowered from their parsed nodes
 * (see emit-logic `patternDefaultLowerer`), in the loop's own expression ctx.
 */
function _loopPatternDefaultLowerer(opts: any): (text: string, n: unknown) => string {
  return (text: string, n: unknown): string => emitExprFromText((n as any) ?? null, text, {
    mode: opts?.boundary === "server" ? "server" : "client", ...hostAsyncFacts(opts),
    serverFnNames: opts?.serverFnNames ?? null, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames ?? null,
    serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs ?? null, syncPeerCalls: opts?.syncPeerCalls ?? null,
    localMapVarNames: opts?.localMapVarNames ?? null, localSetVarNames: opts?.localSetVarNames ?? null,
    localOrderedMapVarNames: opts?.localOrderedMapVarNames ?? null, mapVarNames: opts?.mapVarNames ?? null,
    setVarNames: opts?.setVarNames ?? null, orderedMapVarNames: opts?.orderedMapVarNames ?? null, logicOpts: opts,
  } as EmitExprContext);
}

/**
 * S465 r6 (review LOW-3; ruling S464 cfor-comma "b") — a C-style `for` header's init /
 * update may be a comma LIST (`i = 0, j = n` / `i++, j--`): the one position scrml
 * admits commas between expressions. The parser keeps it as a comma-sequence hatch
 * (refused in every VALUE position, §40.8 / §4.18.2); here each element is read as its
 * own expression and emitted from the tree, joined with `, `. A list with an element the
 * parser cannot read falls to the ordinary (guarded) lowering.
 */
function emitCForHeaderList(exprNode: any, fallback: string, ctx: EmitExprContext): string {
  const n = exprNode as { kind?: string; nativeKind?: string; raw?: string } | null | undefined;
  if (n && n.kind === "escape-hatch" && n.nativeKind === "SequenceExpression" && typeof n.raw === "string") {
    let raw = n.raw.trim();
    if (raw.startsWith("(") && raw.endsWith(")")) {
      let depth = 0;
      let enclosesAll = true;
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] === "(") depth++;
        else if (raw[i] === ")") { depth--; if (depth === 0 && i < raw.length - 1) { enclosesAll = false; break; } }
      }
      if (enclosesAll) raw = raw.slice(1, -1);
    }
    const parts = splitTopLevelCommas(raw).map((x) => x.trim()).filter((x) => x.length > 0);
    if (parts.length >= 2) {
      const out: string[] = [];
      for (const part of parts) {
        let t: any = null;
        try { t = parseExprToNode(part, "<for-header>", 0); } catch { t = null; }
        if (!t || t.kind === "escape-hatch") { out.length = 0; break; }
        out.push(emitExpr(t, ctx));
      }
      if (out.length === parts.length) return out.join(", ");
    }
  }
  return emitExprField(exprNode, fallback, ctx);
}

export function emitForStmt(
  node: any,
  opts?: { dbVar?: string; declaredNames?: Set<string>; insideFunctionBody?: boolean; returnExitsWrapper?: boolean; fnBodyRegistry?: FunctionBodyRegistry | null; boundary?: "client" | "server"; channelOwnedCells?: Set<string> | null; serverCellWrites?: boolean;
    // Bug 65 (S157) — engine codegen extras for lifted engine-transition
    // handlers (`@engine.advance(.X)` / `@engine = .X` inside `${for…lift}`).
    // The if-stmt dispatch already threads these (emit-logic.ts:2358); the
    // for-stmt dispatch now threads them too (emit-logic.ts:2385) so the
    // lift path can lower engine refs through the SHARED each machinery.
    engineVarNames?: Set<string> | null; engineBindings?: Map<string, any> | null;
    enginesWithHooks?: Set<string> | null; enginesWithOnTimeout?: Set<string> | null;
    enginesWithIdleWatchdog?: Set<string> | null; enginesWithInternalRules?: Set<string> | null;
    enginesWithHistory?: Set<string> | null; enginesWithMessageArms?: Set<string> | null;
    engineMessageVariants?: Map<string, Set<string>> | null;
    // S213 ss15 item 3 — `<request>` id set, threaded so a `${ for (…) { lift
    // <h1>${<#feed>.data}</h1> } }` body routes the `<#feed>` ref to the
    // reactive `_scrml_request_feed` object (Seam 2) rather than the §36
    // input-state registry. Mirrors the if-stmt threading. null = no request.
    requestIds?: Set<string> | null;
    // ss19 #8 — peer-call threading (see IfOpts).
    serverFnNames?: Set<string> | null;
    // #284 — indirect-peer alias set (see IfOpts).
    serverFnPeerAliasNames?: Set<string> | null; serverFnPeerDispatchObjs?: Set<string> | null;
    syncPeerCalls?: Array<{ name: string; span: unknown }> | null;
    // ss52 — NON-REACTIVE LOCAL map/set names so a `for (e of m.entries())`
    // iterable / C-style condition on a pure-fn local map/set lowers.
    localMapVarNames?: Set<string> | null; localSetVarNames?: Set<string> | null; localOrderedMapVarNames?: Set<string> | null;
    // g-reactive-map-set-control-flow — REACTIVE `@`-cell map/set names so a
    // `for (e of @m.entries())` iterable / C-style condition / loop body on a
    // reactive `@m`/`@s` lowers to `_scrml_map_*` (reactive twin of the local sets).
    mapVarNames?: Set<string> | null; setVarNames?: Set<string> | null; orderedMapVarNames?: Set<string> | null },
): string {
  // S213 ss15 item 3 — activate the file's `<request>` id set for the loop's
  // lift bodies + iterable expr (Seam 2). File-global; nested same-set pushes
  // are harmless. Popped on every exit via the finally.
  pushLiftRequestIds(opts?.requestIds ?? null);
  try {
    return _emitForStmtInner(node, opts);
  } finally {
    popLiftRequestIds();
  }
}

function _emitForStmtInner(
  node: any,
  opts: any,
): string {
  const lines: string[] = [];
  // Bug 65 (S157) — assemble the engine codegen ctx ONCE from the threaded
  // extras so lifted engine-transition handlers lower through the SHARED each
  // machinery (`emitEngineHandlerBody`). Null when the file declares no engine
  // (tree-shaken — lifted-handler emission is byte-identical to pre-fix).
  const _liftEngineCtx = buildLiftEngineCtxFromExtras(opts ?? {});
  // A5 (2026-05-17) — `node.variable` may be a structured DestructurePattern.
  // Render it back to JS source for the for-of LHS. String-form passes through
  // unchanged (`item`, `entry`, etc.).
  let varName: string;
  if (isDestructurePattern(node.variable)) {
    varName = emitDestructurePatternText(node.variable, _loopPatternDefaultLowerer(opts));
  } else {
    varName = (typeof node.variable === "string" && node.variable) || node.name || "item";
  }
  let iterable: string = node.iterable ?? node.collection ?? "[]";

  // §8.10 Tier 2 loop-hoist: if the Batch Planner recorded a LoopHoist
  // for this for-stmt, delegate to the rewriter before falling through
  // to the standard emission path.
  const _hoist = (_hoistMap && node.id != null) ? _hoistMap.get(node.id) : null;
  // §14.8.10 (S452 r2) — the hoisted IN-query is issued raw (`.unsafe(...)`), so it
  // would bypass the tenant source filter: a loop over tenant A's rows fetched
  // tenant B's. A query that touches a tenant-scoped table is NOT hoisted; the
  // loop keeps its per-iteration query, which the scoped lowering filters.
  if (_hoist && !tenantFloorTouchesSql(String(_hoist.sqlTemplate ?? "")) && !tenantFloorTouchesSql(String(_hoist.inSqlTemplate ?? ""))) {
    const _hoisted = emitHoistedForStmt(node, _hoist, opts?.dbVar ?? fallbackSqlHandle(), opts ?? undefined);
    // null — the site could not be rewritten; the loop keeps its per-iteration query.
    if (_hoisted !== null) return _hoisted;
  }

  if (typeof iterable === "string") {
    // Check for C-style for loop: "( let i = 0 ; i < 10 ; i++ )"
    const cStyleMatch = iterable.match(/^\(\s*(.*?)\s*;\s*(.*?)\s*;\s*(.*?)\s*\)$/s);
    if (cStyleMatch) {
      const _cParts = node.cStyleParts;
      const _cCtx: EmitExprContext = { mode: opts?.boundary === "server" ? "server" : "client", ...hostAsyncFacts(opts), ...hostEngineFacts(opts), serverFnNames: opts?.serverFnNames ?? null, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames ?? null, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs ?? null, syncPeerCalls: opts?.syncPeerCalls ?? null, localMapVarNames: opts?.localMapVarNames ?? null, localSetVarNames: opts?.localSetVarNames ?? null, localOrderedMapVarNames: opts?.localOrderedMapVarNames ?? null, mapVarNames: opts?.mapVarNames ?? null, setVarNames: opts?.setVarNames ?? null, orderedMapVarNames: opts?.orderedMapVarNames ?? null, logicOpts: opts };
      // S465 r2 — a declaration init (`let i = 0`, `let i = 0, j = n`) is carried as a
      // parse-error hatch (a declaration is not an expression); its declarators are
      // read and lowered through the expression emitter like any other expression,
      // so a call in them is awaited / classified as anywhere else.
      const _cDecl = cStyleInitDeclaration(_cParts?.initExpr);
      // s468 — an EMPTY clause (`for (; c; u)`, `for (;;)`) has no part and emits
      // nothing; the front-end records the other clauses' parts (cStyleClausesRead).
      const _cInitText = cStyleMatch[1].trim();
      const _cCondText = cStyleMatch[2].trim();
      const _cUpdateText = cStyleMatch[3].trim();
      const init = _cDecl
        ? `${_cDecl.keyword} ${_cDecl.declarators.map((d: any) => emitExpr(d, _cCtx)).join(", ")}`
        : _cInitText === "" ? ""
        : emitCForHeaderList(_cParts?.initExpr, _cInitText.replace(/\s*\+\s*\+/g, "++").replace(/\s*-\s*-/g, "--"), _cCtx);
      const cond = _cCondText === "" ? "" : emitConditionField(_cParts?.condExpr, _cCondText, _cCtx);
      const update = _cUpdateText === "" ? "" : emitCForHeaderList(_cParts?.updateExpr, _cUpdateText.replace(/\s*\+\s*\+/g, "++").replace(/\s*-\s*-/g, "--"), _cCtx);
      lines.push(`${forLabelPrefix(node)}for (${init}; ${cond}; ${update}) {`);

      // S465 r3 — the header's declared loop variables are in scope in the body:
      // a body assignment `i = i + 4` is a reassignment, not an implicit
      // declaration (pre-r3 it emitted `const i = i + 4` — a shadowing TDZ
      // ReferenceError / a loop that never advances).
      const _cBodyNames = blockScopedDeclaredNames(opts?.declaredNames);
      if (_cBodyNames) for (const n of cStyleDeclaredLoopNames(_cDecl, cStyleMatch[1])) _cBodyNames.add(n);
      const body: any[] = node.body ?? [];
      for (const code of emitLogicBody(body, { /* S415 */ declaredNames: _cBodyNames, insideFunctionBody: opts?.insideFunctionBody, returnExitsWrapper: opts?.returnExitsWrapper, boundary: opts?.boundary, channelOwnedCells: opts?.channelOwnedCells, serverCellWrites: opts?.serverCellWrites, serverFnNames: opts?.serverFnNames, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs, syncPeerCalls: opts?.syncPeerCalls, /* U1 F4 — host-async flag travels with serverFnNames */ ...hostAsyncFacts(opts), ...hostEngineFacts(opts), ...(opts?.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts?.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts?.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}), ...(opts?.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts?.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts?.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}) } as any)) {
        lines.push(`  ${code}`);
      }
      lines.push(`}`);
      return lines.join("\n");
    }

    // Match "( [let|const|var] VAR of EXPR )" or "( VAR of EXPR )"
    const forOfMatch = iterable.match(/^\(\s*(?:(?:let|const|var)\s+)?(\w+)\s+of\s+(.*)\s*\)$/s);
    if (forOfMatch) {
      if (varName === "item" && forOfMatch[1] !== "item") {
        varName = forOfMatch[1];
      }
      iterable = forOfMatch[2].trim();
    }
  }

  // S96 Issue C — predicate widened: reactive iff iterable contains any
  // @-prefix ref (direct or transitive through fn-call body), not just
  // bare-@-ident. Mirrors the chunk-gate predicate in
  // emit-client.ts:detectRuntimeChunks (both sites must agree, otherwise
  // the runtime ships the reconciliation chunk but the emit uses plain
  // for-loop, or vice versa).
  //
  // Pre-S96: `for (let task of @tasks.filter(...))` (real-code shape from
  // examples/25-triage-board.scrml) and `for (let x of fn())` where fn
  // reads `@state` both silently fell through to plain `for (const x of
  // ...)` emission. The surrounding `<ul>` would render once at module-init
  // and never re-render on state change. V5-strict enforcement at the
  // identifier level (§6.1.3 + E-NAME-COLLIDES-STATE) makes "no @-ref =
  // snapshot" unambiguous, so the predicate widening is sound.
  const iterIsReactive = iterableHasReactiveRefs(node, opts?.fnBodyRegistry ?? null);

  // GitHub #23 (Peter) — the reactive DOM list-render lowering is RENDER-CONTEXT
  // gated. Per SPEC §17.4 the list-render form is a for-of whose body `lift`s
  // markup (`for (item of items) { lift <li/> }`); a for-of WITHOUT `lift`
  // (§17.4a) is a plain loop. A plain, non-render function that iterates a
  // reactive cell — `for (let p of @unitParts) { if (p.unit == num) return … }`
  // — is NOT a list render: it iterates the cell's CURRENT snapshot value and
  // returns a data result. Routing it to the reactive path emitted DOM code
  // (`document.createElement`/`_scrml_lift`/`_scrml_reconcile_list`) where a
  // plain loop was intended (silent exit-0 compile → E-SCOPE-001 / runtime
  // `appendChild` throw). Gate on `forBodyLiftsMarkup` so the list-render fires
  // ONLY when the body actually renders; otherwise fall through to the
  // plain-loop path, which lowers the iterable's `@`-refs to
  // `_scrml_reactive_get(...)` (the snapshot value) via emitExprField.
  const bodyIsRender = forBodyLiftsMarkup(node.body);

  // s427-lift-body-lowering — keyed reconciliation is the same program as the
  // source loop only when each item's output is a function of the item alone. A
  // loop tree that writes a binding declared outside the writing loop (a running
  // counter) is lowered as the plain loop, with non-keyed mode held for its nested
  // loops; the enclosing lift group re-runs it whole, as the source does. See
  // forLiftTreeHasImpureLoop (emit-lift.js). Also non-keyed while an enclosing
  // lowering holds the mode (an impure outer tree, or the Step 4b mixed-hoist guard).
  const _impureTree = bodyIsRender && !liftNonKeyedActive() && forLiftTreeHasImpureLoop(node, opts?.declaredNames);
  const _nonKeyed = _impureTree || liftNonKeyedActive();

  if (iterIsReactive && bodyIsRender && !_nonKeyed) {
    // Reactive for/lift path — §6.5.3 with keyed reconciliation
    const wrapperVar = genVar("list_wrapper");
    const renderFn = genVar("render_list");
    const createFnVar = genVar("create_item");
    const tmpContainerVar = genVar("tmp");
    const _forExprCtx: EmitExprContext = { mode: "client", localMapVarNames: opts?.localMapVarNames ?? null, localSetVarNames: opts?.localSetVarNames ?? null, localOrderedMapVarNames: opts?.localOrderedMapVarNames ?? null, mapVarNames: opts?.mapVarNames ?? null, setVarNames: opts?.setVarNames ?? null, orderedMapVarNames: opts?.orderedMapVarNames ?? null };
    const rewrittenIterable = emitExprField(node.iterExpr, iterable, _forExprCtx);
    const body: any[] = node.body ?? [];

    lines.push(`const ${wrapperVar} = _scrml_g.document.createElement("div");`);
    lines.push(`_scrml_lift(${wrapperVar});`);

    lines.push(`function ${createFnVar}(${varName}, _scrml_idx) {`);
    // Bug 64 (S159) — capture this node's create-time key + push a reconcile
    // ctx so per-item text/class bindings (emitted by the lift body below)
    // become live-keyed effects that re-resolve the item by key each reconcile.
    // MUST mirror the keyFn passed to _scrml_reconcile_list below (id-or-index).
    const keyVar = genVar("item_key");
    lines.push(`  const ${keyVar} = ${varName}?.id != null ? ${varName}.id : _scrml_idx;`);
    pushLiftReconcileCtx(buildLiftReconcileCtx(wrapperVar, keyVar, varName, body, node));
    // s427-lift-body-lowering — the factory body is a block scope: a COPY of the
    // enclosing declared names, shared by every statement of the body. Before this
    // every statement was emitted with no set, so `let m = 0; m = m + x` in the body
    // lowered to a duplicate `const m` and an assignment to an enclosing `let` to a
    // TDZ `const`.
    const bodyNames = withLoopBinders(liftScopeDeclaredNames(opts?.declaredNames), node);

    if (hasFragmentedLiftBody(body)) {
      // Pass continueBehavior:"return" so continue-stmts in pre-statements emit `return;`
      const liftCode = emitConsolidatedLift(body, { directReturn: true, continueBehavior: "return", engineCtx: _liftEngineCtx, scopeVar: varName, declaredNames: bodyNames });
      if (liftCode) {
        for (const line of liftCode.split("\n")) {
          lines.push(`  ${line}`);
        }
      }
    } else {
      // Fallback: use DocumentFragment for non-consolidated lift bodies
      lines.push(`  const ${tmpContainerVar} = _scrml_g.document.createDocumentFragment();`);
      // #141 — SPEC §10.8: "In accumulation mode, `lift` MAY appear multiple
      // times in a single logic block; each call appends one item." Track where
      // the per-item build starts so the root count can be read off the emission
      // below (see the return at the end of this block).
      const _liftBodyStart = lines.length;
      for (const child of body) {
        if (child && child.kind === "lift-expr") {
          const code = emitLiftExpr(child, { containerVar: tmpContainerVar, engineCtx: _liftEngineCtx, scopeVar: varName, declaredNames: bodyNames });
          if (code) {
            for (const line of code.split("\n")) {
              lines.push(`  ${line}`);
            }
          }
        } else if (child && child.kind === "if-stmt") {
          // LIFT-5 fix: if-stmt that may contain lift-expr children must route
          // those inner lifts to tmpContainerVar instead of the global ambient
          // _scrml_lift_target (which is null when the reconciler calls this factory).
          const code = emitIfStmtWithContainer(child, tmpContainerVar, { continueBehavior: "return", engineCtx: _liftEngineCtx, scopeVar: varName, declaredNames: bodyNames });
          if (code) {
            for (const line of code.split("\n")) {
              lines.push(`  ${line}`);
            }
          }
        } else if (child && child.kind === "for-stmt") {
          // LIFT-5 fix: nested for-stmt that may contain lift-expr children.
          const code = emitForStmtWithContainer(child, tmpContainerVar, { continueBehavior: "return", engineCtx: _liftEngineCtx, declaredNames: bodyNames });
          if (code) {
            for (const line of code.split("\n")) {
              lines.push(`  ${line}`);
            }
          }
        } else {
          // Pass continueBehavior:"return" so continue-stmts nested at any depth
          // (e.g. inside an if-body) emit `return;` rather than illegal `continue;`.
          // boundary: this is the DocumentFragment item-factory — client code by
          // construction (emitLogicNode defaulted a missing boundary to "client").
          const code = emitLogicNode(child, { boundary: "client", continueBehavior: "return", declaredNames: bodyNames });
          if (code) {
            for (const line of code.split("\n")) {
              lines.push(`  ${line}`);
            }
          }
        }
      }
      // #141 — per-item ROOT COUNT for the Tier-0 `for … lift` path. Every
      // top-level root is one `<tmp>.appendChild(` in the emitted body (nested
      // markup appends to its own element var), so the count is read off the
      // emission itself. A `for-stmt` / `while-stmt` child routes its inner
      // lifts into the same fragment an UNBOUNDED number of times, so it counts
      // as multi regardless of the textual occurrence count.
      //
      // N === 1 keeps `return <tmp>.firstChild;` — byte-identical to the pre-fix
      // emission. N > 1 returns the fragment; `_scrml_reconcile_list` reconciles
      // its top-level nodes as one keyed group. Before this, a multi-`lift` body
      // built every root and then dropped all but the first.
      const _liftRootCount = lines
        .slice(_liftBodyStart)
        .reduce((n, l) => n + (l.split(`${tmpContainerVar}.appendChild(`).length - 1), 0);
      const _liftUnbounded = body.some(
        (c: any) => c && (c.kind === "for-stmt" || c.kind === "while-stmt"),
      );
      lines.push(
        _liftRootCount > 1 || (_liftUnbounded && _liftRootCount >= 1)
          ? `  return ${tmpContainerVar};`
          : `  return ${tmpContainerVar}.firstChild;`,
      );
    }
    popLiftReconcileCtx();
    lines.push(`}`);

    lines.push(`function ${renderFn}() {`);
    // Keying function: use `item.id` when present, fall back to index `i`.
    // `item?.id != null` (loose equality) covers both JS null + undefined
    // and avoids the bare `undefined` keyword that the W-CG-UNDEFINED-
    // INTERPOLATION lint flags (per M-7C-D-12 + §42.5 — canonical scrml
    // absence is null; runtime stores may yield either).
    lines.push(`  _scrml_reconcile_list(${wrapperVar}, ${rewrittenIterable}, (item, i) => item?.id != null ? item.id : i, ${createFnVar});`);
    lines.push(`}`);
    lines.push(liftInitialRenderCall(renderFn, rewrittenIterable));
    lines.push(`_scrml_effect_static(${renderFn});`);
    return lines.join("\n");
  }

  // S469 (g-keyed-row-control-flow-if-not-reevaluated-s469) — a list lowered plain because an `if`
  // decides what its rows render: the render that builds it must re-run (or it is refused).
  if (_impureTree && iterIsReactive) liftNoteRowIfPlainLoop(node);

  // Non-reactive path — plain for loop
  const _plainForCtx: EmitExprContext = { mode: opts?.boundary === "server" ? "server" : "client", ...hostAsyncFacts(opts), ...hostEngineFacts(opts), serverFnNames: opts?.serverFnNames ?? null, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames ?? null, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs ?? null, syncPeerCalls: opts?.syncPeerCalls ?? null, localMapVarNames: opts?.localMapVarNames ?? null, localSetVarNames: opts?.localSetVarNames ?? null, localOrderedMapVarNames: opts?.localOrderedMapVarNames ?? null, mapVarNames: opts?.mapVarNames ?? null, setVarNames: opts?.setVarNames ?? null, orderedMapVarNames: opts?.orderedMapVarNames ?? null, logicOpts: opts };
  iterable = emitExprField(node.iterExpr, iterable, _plainForCtx);
  // s427 round 3 (F1) — a RENDERING loop whose body writes its own binder: the
  // binder is the body's own binding (so the write assigns it, not an outer
  // same-named binding) and the head is `let` unless the source binder is `const`
  // (see forHeadKeyword / withLoopBinders in emit-lift.js).
  // s430 — and a NON-rendering loop whose `let` binder the body writes gets the
  // same treatment (loopBodyDeclaredNames); before, the write lowered to a
  // body-local `const x = x …` (a TDZ ReferenceError at exit 0). forHeadKeyword is
  // `const` for any loop that is not `let`-bound-and-written, so every other
  // loop's head is unchanged.
  const _headKw = forHeadKeyword(node);
  const _plainNames = loopBodyDeclaredNames(opts?.declaredNames, node, bodyIsRender);
  lines.push(`${forLabelPrefix(node)}for (${_headKw} ${varName} of ${iterable}) {`);

  const body: any[] = node.body ?? [];

  if (_impureTree) pushLiftNonKeyed();
  try {
    if (hasFragmentedLiftBody(body)) {
      const liftCode = emitConsolidatedLift(body, { engineCtx: _liftEngineCtx, scopeVar: varName, ...(_plainNames != null ? { declaredNames: _plainNames } : {}) });
      if (liftCode) {
        lines.push(`  ${liftCode}`);
      }
    } else {
      for (const code of emitLogicBody(body, { /* S415 */ declaredNames: blockScopedDeclaredNames(_plainNames), insideFunctionBody: opts?.insideFunctionBody, returnExitsWrapper: opts?.returnExitsWrapper, boundary: opts?.boundary, channelOwnedCells: opts?.channelOwnedCells, serverCellWrites: opts?.serverCellWrites, serverFnNames: opts?.serverFnNames, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs, syncPeerCalls: opts?.syncPeerCalls, ..._asyncAwaitBodyOpts(opts), /* s441 r4 — host-async flag even without asyncRouteMap (engine effect= bodies) */ ...hostAsyncFacts(opts), ...hostEngineFacts(opts), ...(opts?.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts?.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts?.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}), ...(opts?.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts?.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts?.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}) } as any)) {
        lines.push(`  ${code}`);
      }
    }
  } finally {
    if (_impureTree) popLiftNonKeyed();
  }
  lines.push(`}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// §8.10 Tier 2 — N+1 loop-hoist rewrite
// ---------------------------------------------------------------------------

/**
 * The loop-body rewrite of a §8.10 Tier 2 hoist: substitute the body's single
 * keyed `?{…}` read with its Map lookup, AT ANY DEPTH.
 *
 * The Batch Planner (batch-planner.ts `collectLoopSqlSites`) finds the site by
 * walking EVERY object / array child of the body (skipping `span` / `id` and the
 * structured `exprNode` / `*Expr` mirrors) — so a read inside an `if` / `else`,
 * a nested `if` or an inner loop is a Tier 2 site exactly like one directly in
 * the body (§8.10.1: "Loop body contains exactly one `?{}`
 * block"). This walk is that same traversal. It used to recurse only through a
 * node's `body` array, so a read in an `if` (`consequent` / `alternate`) was
 * never rewritten: the pre-fetch ran, and the read itself was emitted with no
 * server boundary (a `null` read, "client cannot evaluate") — so every row read
 * `not` on SUCCESS.
 *
 * Copy-on-write: a node is cloned only on the path to the rewritten site, and
 * only the node that holds the site drops its structured `*Expr` mirrors (so
 * emit-logic reads the rewritten string). Every other statement keeps its
 * structured form and lowers exactly as it does in the un-hoisted loop.
 *
 * Returns the rewritten body and the number of sites rewritten. The caller
 * hoists ONLY when that is exactly one and no `?{` site is left in the result
 * (`loopBodyHasSqlSite`); otherwise the loop is emitted un-hoisted, with its
 * per-iteration query — never a `null` read.
 */
interface HoistSubst {
  /** Global pattern for `String.replace`. */
  re: RegExp;
  /** Non-global twin for `test` (a `/g` regex's `test` is stateful via `lastIndex`). */
  probe: RegExp;
  /** The Map lookup expression. */
  replacement: string;
  /** The lookup for a HANDLED site (§19.8.3) — it yields the pre-fetch's SqlError envelope when the pre-fetch failed. */
  handledReplacement: string;
  /** Sites rewritten (unhandled + handled). */
  hits: number;
  /** Handled sites rewritten — decides whether the pre-fetch runs through the attempt. */
  handledHits: number;
}

/** The declaration kinds whose structured `sqlNode` is the whole `init` (ast-builder). */
const HOIST_SQL_INIT_KINDS = new Set(["let-decl", "const-decl", "tilde-decl"]);

/** A node's structured-mirror keys — skipped by the detector, dropped on a rewritten node. */
function isExprMirrorKey(k: string): boolean {
  return k === "exprNode" || k.endsWith("Expr");
}

function substituteHoistedSqlInBody(body: any[], subst: HoistSubst): any[] {
  return substituteHoistedSqlIn(body, subst, subst.replacement) as any[];
}

function substituteHoistedSqlIn(value: any, subst: HoistSubst, replacement: string): any {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    let out: any[] | null = null;
    for (let i = 0; i < value.length; i++) {
      const sub = substituteHoistedSqlIn(value[i], subst, replacement);
      if (sub !== value[i]) {
        if (!out) out = value.slice();
        out[i] = sub;
      }
    }
    return out ?? value;
  }
  const node = value;
  // §19.8.3 (S455) — a HANDLED site (`const row = ?{…}.get() !{…}`): the guard
  // wraps the statement, so the query sits one level down. Rewrite the guarded
  // statement with the handled replacement — the pre-fetch's SqlError envelope
  // when it failed, so the arms run for each iteration exactly as each per-row
  // query would have failed — and keep the guard.
  const handledInner = handledSqlGuardInner(node);
  if (handledInner) {
    const before = subst.hits;
    const sub = substituteHoistedSqlIn(handledInner, subst, subst.handledReplacement);
    if (sub !== handledInner) {
      subst.handledHits += subst.hits - before;
      return { ...node, guardedNode: sub, _hoistedHandledSql: true };
    }
  }
  // The structured form: a declaration whose whole `init` is the query
  // (`let row = ?{…}.get()`, and a keywordless `row = ?{…}.get()` — a
  // `_bareAssign` const-decl). Strip the sqlNode and carry the lookup as the
  // plain `init` string. Only the declaration kinds read `init`; a `sqlNode` on
  // any other kind (`return`, `@cell =`, …) is left in place, which leaves a
  // `?{` site in the body, so the loop is not hoisted.
  if (
    HOIST_SQL_INIT_KINDS.has(node.kind) &&
    node.sqlNode && typeof node.sqlNode === "object" && node.sqlNode.kind === "sql"
  ) {
    const s = node.sqlNode;
    const sqlBody = typeof s.query === "string" ? s.query : (typeof s.body === "string" ? s.body : "");
    const chainCalls = Array.isArray(s.chainedCalls) ? s.chainedCalls : [];
    const argsStr = (chainCalls[0]?.args ?? "").toString();
    const termName = (chainCalls[0]?.method ?? "").toString();
    const reconstructed = `?{\`${sqlBody}\`}.${termName}(${argsStr})`;
    if (subst.probe.test(reconstructed)) {
      const clone: any = {};
      for (const k of Object.keys(node)) {
        if (k === "sqlNode" || isExprMirrorKey(k)) continue;
        clone[k] = node[k];
      }
      clone.init = replacement;
      subst.hits++;
      return clone;
    }
  }
  // A string field carrying the query (an expression-position read:
  // `const row = it.on ? (?{…}.get()) : not`).
  let stringHit = false;
  for (const k of Object.keys(node)) {
    if (k === "span" || k === "id" || k === "kind" || isExprMirrorKey(k)) continue;
    const v = node[k];
    if (typeof v === "string" && subst.probe.test(v)) { stringHit = true; break; }
  }
  if (stringHit) {
    const clone: any = {};
    for (const k of Object.keys(node)) {
      if (isExprMirrorKey(k)) continue; // the rewritten node lowers from its string form
      const v = node[k];
      if (k !== "span" && k !== "id" && k !== "kind" && typeof v === "string" && subst.probe.test(v)) {
        clone[k] = v.replace(subst.re, () => { subst.hits++; return replacement; });
      } else {
        clone[k] = v;
      }
    }
    return clone;
  }
  // Recurse into every child the detector walks (`consequent`, `alternate`,
  // `body`, an inner loop, …).
  let out: any = null;
  for (const k of Object.keys(node)) {
    if (k === "span" || k === "id" || isExprMirrorKey(k)) continue;
    const v = node[k];
    if (!v || typeof v !== "object") continue;
    const sub = substituteHoistedSqlIn(v, subst, replacement);
    if (sub !== v) {
      if (!out) out = { ...node };
      out[k] = sub;
    }
  }
  return out ?? node;
}

/**
 * True when a `?{` site is left anywhere in a (rewritten) loop body, by the
 * Batch Planner's own reading of a site (a structured `sql` node, or a `?{`
 * in a string field; `exprNode` / `*Expr` mirrors skipped).
 */
function loopBodyHasSqlSite(value: any): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(loopBodyHasSqlSite);
  if (value.kind === "sql") return true;
  for (const k of Object.keys(value)) {
    if (k === "span" || k === "id" || isExprMirrorKey(k)) continue;
    const v = value[k];
    if (typeof v === "string") {
      if (k !== "kind" && /\?\{`/.test(v)) return true;
    } else if (v && typeof v === "object" && loopBodyHasSqlSite(v)) {
      return true;
    }
  }
  return false;
}

/**
 * Emit the §8.10 rewritten form of a for-stmt (S456 shape):
 *
 *   let <items> = (<iterable>);                       // evaluated ONCE
 *   const <slots> = new Map();                         // one slot per distinct key value
 *   for (const _k of <items>.map((<loopVar>) => <loopVar>.<keyField>)) { … <slots>.set(_k, <slots>.size) … }
 *   const <bySlot> = new Map();                        // slot → row (.get()) / rows (.all())
 *   const <loaded> = new Set();                        // keys whose rows <bySlot> holds
 *   const <fetch> = async (_keys) => { … }             // chunks of at most <cap> keys (§8.10.6)
 *   try { await <fetch>([...<slots>.keys()]); } catch { … }   // the pre-fetch; a failure is not raised here
 *   const <read> = async (_k) => { … };                // the per-iteration read: a key not loaded is read ALONE
 *   for (const <loopVar> of <items>) {
 *     <body with the ?{…}.get()/.all() replaced by `(await <read>(<loopVar>.<keyField>))`>
 *   }
 *
 * Each of the four parts restores one per-iteration property (§8.10.3: "The
 * rewritten loop is observationally equivalent to the un-rewritten loop"):
 *
 *   - MATCHING (§8.10.2): rows are found by SLOT, and SQL decides which slot a row
 *     belongs to, with the per-iteration query's own `=` (hoist-sql-shape.ts
 *     HOIST_KEY_TABLE). A JS `Map` keyed on the key VALUE missed a text key "7" that
 *     SQL matched to the INTEGER 7.
 *   - CHUNKING (§8.10.6): "the Tier 2 rewrite SHALL chunk the IN-list into segments of
 *     at most `SQLITE_MAX_VARIABLE_NUMBER` keys" — the `batch-in-list-cap=` value. It
 *     threw E-BATCH-002 above the cap instead. Each distinct key is in exactly one
 *     chunk, so `.get()` keeps the first row per key and `.all()` the per-key group.
 *   - FAILURE (§8.10.3): the pre-fetch's failure is never raised by the pre-fetch.
 *     A chunk that fails loads none of its keys, and a read whose key is not loaded
 *     runs the same query for that ONE key when the read runs — the per-iteration
 *     query, at the per-iteration moment. So a loop whose read is never reached does
 *     not fail; a key that cannot be bound (an object, an array) fails only its own
 *     read (it used to fail the whole pre-fetch, and every read with it — S456 fix
 *     round F1); and a handled read (§19.8.3) gets its own SqlError envelope.
 *   - A KEY THE BODY CHANGED after the pre-fetch (`it.id = it.id + 1`) is not loaded,
 *     so it is read the same way.
 *
 * Writes between iterations are the planner's: a body that may write is not hoisted
 * (batch-planner.ts / hoist-write-scan.ts).
 *
 * The keys are bound parameters (`?1 …`); only compiler-generated slot integers are
 * spliced into the SQL text (§8.2).
 *
 * Returns `null` when the body's site cannot be rewritten (see
 * `substituteHoistedSqlInBody`), or the plan is not the key-table shape: the caller
 * then emits the loop un-hoisted, with its per-iteration query. A hoist that left the
 * read in place would emit it with no server boundary — a `null` read on success.
 *
 * `opts` is the plain loop's: the hoisted loop lowers exactly as the un-hoisted one
 * (boundary, the enclosing scope's declared names, server-fn names, and the
 * ss52 / g-reactive-map-set-control-flow map/set names) — only the read differs.
 */
function emitHoistedForStmt(node: any, hoist: any, dbVar: string, opts?: any): string | null {
  // A5 — destructuring LHS support in the batch-hoisted for-stmt path.
  let loopVar: string;
  if (isDestructurePattern(node.variable)) {
    loopVar = emitDestructurePatternText(node.variable, _loopPatternDefaultLowerer(opts));
  } else {
    loopVar = (typeof node.variable === "string" && node.variable) || hoist.loopVar || "item";
  }
  let iterable: string = node.iterable ?? "[]";
  if (typeof iterable === "string") {
    const forOfMatch = iterable.match(/^\(\s*(?:(?:let|const|var)\s+)?(\w+)\s+of\s+(.*)\s*\)$/s);
    if (forOfMatch) iterable = forOfMatch[2].trim();
  }
  const keyField: string = hoist.keyField;
  const keyColumn: string = hoist.keyColumn;
  const terminator: "get" | "all" = hoist.terminator;
  const inSqlTemplate: string = hoist.inSqlTemplate;
  // The pre-fetch projects each row's key SLOT under `keyAlias` and, for a
  // `SELECT *`, carries the key table's bound key under `valAlias`; both are
  // stripped so each row is exactly the row the per-iteration query returns.
  const keyAlias: string | null = typeof hoist.keyAlias === "string" && hoist.keyAlias ? hoist.keyAlias : null;
  const valAlias: string | null = typeof hoist.valAlias === "string" && hoist.valAlias ? hoist.valAlias : null;
  if (keyAlias === null || valAlias === null || typeof inSqlTemplate !== "string" || !inSqlTemplate.includes(HOIST_VALUES_PLACEHOLDER)) {
    return null;
  }
  // §14.8.10 item (1) (S457) — the pre-fetch sends SQL derived from the author's `?{}` body. A
  // body the program-body allow-list refuses is not hoisted: the loop is emitted un-hoisted, and
  // the per-iteration `?{}` lowering (emit-logic `case "sql"`) refuses it — the one place that
  // reports and throws (g-sql-checker-and-lowering-read-different-text-s457).
  // (Likewise a body holding more than one statement, §8.1.2 — the per-site lowering reports it.)
  if (
    typeof hoist.sqlTemplate !== "string" ||
    !sqlHoldsOneStatement(hoist.sqlTemplate) ||
    programStatementRefusal(hoist.sqlTemplate) !== null
  ) {
    return null;
  }

  // Body rewrite — replace the original `?{`<template>`}.get()/.all()`
  // call with the per-iteration read. We match the raw template (with
  // backticks) rather than post-emit strings so the rewrite happens at
  // AST level, before emit-logic / rewrite.ts transform the string.
  // Computed BEFORE the pre-fetch lines: whether the site is HANDLED (a `!{}`
  // on it, §19.8.3, S455) decides how the pre-fetch failure reaches the read.
  const bodyTemplate = hoist.sqlTemplate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sourceSrc = `\\?\\{\`${bodyTemplate}\`\\}\\s*\\.\\s*${terminator}\\s*\\(\\s*\\)`;
  const itemsVar = genVar("batch_items");
  const slotsVar = genVar("batch_slots");
  const bySlotVar = genVar("batch_bySlot");
  const fetchVar = genVar("batch_fetch");
  const loadedVar = genVar("batch_loaded");
  const readVar = genVar("batch_read");
  const _key = `${loopVar}.${keyField}`;
  // The same read for an unhandled and a handled site: it is `<read>` that knows
  // which (its own failure throws / is returned as the SqlError envelope).
  const replacement = `(await ${readVar}(${_key}))`;
  const subst: HoistSubst = {
    re: new RegExp(sourceSrc, "g"),
    probe: new RegExp(sourceSrc),
    replacement,
    handledReplacement: replacement,
    hits: 0,
    handledHits: 0,
  };
  const rewrittenBody = substituteHoistedSqlInBody(node.body ?? [], subst);
  // §8.10.1 — exactly one site, and none left: anything else is not this rewrite.
  if (subst.hits !== 1 || loopBodyHasSqlSite(rewrittenBody)) return null;
  const handled = subst.handledHits === 1;

  const _ctx: EmitExprContext = { mode: opts?.boundary === "server" ? "server" : "client", ...hostAsyncFacts(opts), serverFnNames: opts?.serverFnNames ?? null, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames ?? null, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs ?? null, syncPeerCalls: opts?.syncPeerCalls ?? null, localMapVarNames: opts?.localMapVarNames ?? null, localSetVarNames: opts?.localSetVarNames ?? null, localOrderedMapVarNames: opts?.localOrderedMapVarNames ?? null, mapVarNames: opts?.mapVarNames ?? null, setVarNames: opts?.setVarNames ?? null, orderedMapVarNames: opts?.orderedMapVarNames ?? null, logicOpts: opts };
  iterable = emitExprField(node.iterExpr, iterable, _ctx);

  // §8.10.6 — chunk size. Default 32766 matches SQLite 3.32+
  // SQLITE_MAX_VARIABLE_NUMBER (the bun:sqlite bundled version); S79 audit fix C.2 —
  // adopter override via <program batch-in-list-cap="999"> for older SQLite.
  const batchCap = getBatchInListCap();
  const aliasKey = JSON.stringify(keyAlias);
  const aliasVal = JSON.stringify(valAlias);
  const store = terminator === "get"
    // `.get()` is the FIRST row the per-key query returns (in its own ORDER BY).
    ? `if (!${bySlotVar}.has(_s)) ${bySlotVar}.set(_s, _r);`
    : `const _group = ${bySlotVar}.get(_s); if (_group) _group.push(_r); else ${bySlotVar}.set(_s, [_r]);`;
  // Each read yields its OWN row object(s), as each per-iteration query does: two
  // iterations with the same key used to share one row, so a write through one
  // (`row.body = row.body + "!"`) showed up in the other.
  const pick = terminator === "get"
    // (a row is an object, so a slot with no row is the only falsy `_hit`)
    ? `return _hit ? { ..._hit } : null;`
    : `return (_hit ?? []).map((_r) => ({ ..._r }));`;

  const lines: string[] = [];
  lines.push(`// §8.10 Tier 2 loop hoist (key: ${keyColumn}) — one pre-fetch, then a per-iteration read`);
  // The iterable is evaluated ONCE — the key list and the loop read the same
  // items (it was evaluated twice: `items.splice(0, 1)` looped over nothing). A
  // non-array iterable (a Set, a generator) is materialized so both can read it.
  lines.push(`let ${itemsVar} = (${iterable});`);
  lines.push(`if (!_scrml_g.Array.isArray(${itemsVar})) ${itemsVar} = _scrml_g.Array.from(${itemsVar});`);
  lines.push(`// One slot per distinct key; SQL matches each slot's key to rows with the query's own \`=\` (§8.10.2).`);
  lines.push(`const ${slotsVar} = new _scrml_g.Map();`);
  lines.push(`for (const _k of ${itemsVar}.map((${loopVar}) => ${_key})) { if (!${slotsVar}.has(_k)) ${slotsVar}.set(_k, ${slotsVar}.size); }`);
  lines.push(`const ${bySlotVar} = new _scrml_g.Map();`);
  lines.push(`const ${loadedVar} = new _scrml_g.Set();`);
  lines.push(`// Fetch the rows of _keys in chunks of at most ${batchCap} bound keys (§8.10.6); a chunk's keys are loaded when its query succeeds.`);
  lines.push(`const ${fetchVar} = async (_keys) => {`);
  lines.push(`  for (let _at = 0; _at < _keys.length; _at += ${batchCap}) {`);
  lines.push(`    const _chunk = _keys.slice(_at, _at + ${batchCap});`);
  lines.push(`    const _values = _chunk.map((_k, _i) => "(" + ${slotsVar}.get(_k) + ", ?" + (_i + 1) + ")").join(", ");`);
  lines.push(`    const _rows = await ${dbVar}.unsafe(${JSON.stringify(inSqlTemplate)}.replace(${JSON.stringify(HOIST_VALUES_PLACEHOLDER)}, _values), _chunk);`);
  lines.push(`    for (const _r of _rows) { const _s = _r[${aliasKey}]; delete _r[${aliasKey}]; delete _r[${aliasVal}]; ${store} }`);
  lines.push(`    for (const _k of _chunk) ${loadedVar}.add(_k);`);
  lines.push(`  }`);
  lines.push(`};`);
  // §8.10.3 — the pre-fetch never raises: a key it did not load is read alone by
  // its own read, when that read runs (S456 fix round F1).
  lines.push(`// A key the pre-fetch did not load (its chunk failed, or the loop body changed the key) is read alone when its read runs (§8.10.3).`);
  lines.push(`try { await ${fetchVar}([...${slotsVar}.keys()]); } catch { /* each read whose key is not loaded runs its own query */ }`);
  lines.push(`const ${readVar} = async (_k) => {`);
  lines.push(`  if (!${loadedVar}.has(_k)) {`);
  lines.push(`    if (!${slotsVar}.has(_k)) ${slotsVar}.set(_k, ${slotsVar}.size);`);
  if (handled) {
    // §19.8.3 (S455) — a HANDLED site: this key's own failure is the SqlError
    // envelope the site's arms match on.
    lines.push(`    const _failed = await ${SQL_ATTEMPT_FN}((_keys) => ${fetchVar}(_keys), [_k], () => null);`);
    lines.push(`    if (_failed) return _failed;`);
  } else {
    lines.push(`    await ${fetchVar}([_k]);`);
  }
  lines.push(`  }`);
  lines.push(`  const _hit = ${bySlotVar}.get(${slotsVar}.get(_k));`);
  lines.push(`  ${pick}`);
  lines.push(`};`);

  // s430 — a `let` binder the body writes: `let` head + the binder in the body's
  // declared names, so the write is an assignment (not a TDZ `const x = x …`).
  // The body lowers with the plain loop's options (see the doc comment): the
  // enclosing scope's declared names make a keywordless `row = ?{…}` on an outer
  // `let row` an assignment (it used to re-declare `row` — E-CODEGEN-INVALID-LOGIC).
  const _hoistHeadKw = forHeadKeyword(node);
  const _hoistNames = loopBodyDeclaredNames(opts?.declaredNames, node, false);
  lines.push(`${forLabelPrefix(node)}for (${_hoistHeadKw} ${loopVar} of ${itemsVar}) {`);
  for (const code of emitLogicBody(rewrittenBody, { /* S415 */ declaredNames: blockScopedDeclaredNames(_hoistNames), insideFunctionBody: opts?.insideFunctionBody, returnExitsWrapper: opts?.returnExitsWrapper, boundary: opts?.boundary, channelOwnedCells: opts?.channelOwnedCells, serverCellWrites: opts?.serverCellWrites, serverFnNames: opts?.serverFnNames, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs, syncPeerCalls: opts?.syncPeerCalls, ..._asyncAwaitBodyOpts(opts), ...hostAsyncFacts(opts), ...(opts?.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts?.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts?.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}), ...(opts?.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts?.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts?.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}) } as any)) {
    lines.push(`  ${code}`);
  }
  lines.push(`}`);

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// while
// ---------------------------------------------------------------------------

/**
 * Emit a while statement, optionally with a label prefix.
 */
export function emitWhileStmt(node: any, opts?: { declaredNames?: Set<string>; insideFunctionBody?: boolean; returnExitsWrapper?: boolean; clientAsyncBody?: boolean; boundary?: "client" | "server"; channelOwnedCells?: Set<string> | null; serverCellWrites?: boolean; serverFnNames?: Set<string> | null; serverFnPeerAliasNames?: Set<string> | null; serverFnPeerDispatchObjs?: Set<string> | null; syncPeerCalls?: Array<{ name: string; span: unknown }> | null; localMapVarNames?: Set<string> | null; localSetVarNames?: Set<string> | null; localOrderedMapVarNames?: Set<string> | null; mapVarNames?: Set<string> | null; setVarNames?: Set<string> | null; orderedMapVarNames?: Set<string> | null }): string {
  // R25-Bug-42 (S138): thread `boundary` through to the body emission so
  // SQL-bearing statements (`yield ?{...}`, `return ?{...}`, etc.) inside a
  // `while` body parse-time-attached sqlNode are emitted via the server
  // case "sql" path when the enclosing function-decl ran the server-boundary
  // emit (emit-server.ts SSE handler + non-SSE handler). Pre-fix, the loop
  // body always saw boundary=undefined, defaulting opts to client-mode
  // inside emit-logic.ts case "yield-stmt" / "return-stmt" sqlNode branches —
  // which emitted `yield null; // SQL — client cannot evaluate _scrml_sql`
  // inside SSE generator bodies.
  const lines: string[] = [];
  const _whileCtx: EmitExprContext = { mode: opts?.boundary === "server" ? "server" : "client", ...hostAsyncFacts(opts), ...hostEngineFacts(opts), serverFnNames: opts?.serverFnNames ?? null, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames ?? null, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs ?? null, syncPeerCalls: opts?.syncPeerCalls ?? null, localMapVarNames: opts?.localMapVarNames ?? null, localSetVarNames: opts?.localSetVarNames ?? null, localOrderedMapVarNames: opts?.localOrderedMapVarNames ?? null, mapVarNames: opts?.mapVarNames ?? null, setVarNames: opts?.setVarNames ?? null, orderedMapVarNames: opts?.orderedMapVarNames ?? null, logicOpts: opts };
  const condition = emitConditionField(node.condExpr, node.condition ?? "true", _whileCtx);
  const label = node.label ? `${node.label}: ` : "";
  lines.push(`${label}while (${condition}) {`);
  for (const code of emitLogicBody(node.body ?? [], { /* S415 */ declaredNames: blockScopedDeclaredNames(opts?.declaredNames), insideFunctionBody: opts?.insideFunctionBody, returnExitsWrapper: opts?.returnExitsWrapper, boundary: opts?.boundary, channelOwnedCells: opts?.channelOwnedCells, serverCellWrites: opts?.serverCellWrites, serverFnNames: opts?.serverFnNames, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs, syncPeerCalls: opts?.syncPeerCalls, ..._asyncAwaitBodyOpts(opts), /* s441 r4 */ ...hostAsyncFacts(opts), ...hostEngineFacts(opts), ...(opts?.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts?.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts?.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}), ...(opts?.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts?.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts?.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}) } as any)) {
    lines.push(`  ${code}`);
  }
  lines.push(`}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// do-while
// ---------------------------------------------------------------------------

/**
 * Emit a do-while statement.
 */
export function emitDoWhileStmt(node: any, opts?: { declaredNames?: Set<string>; insideFunctionBody?: boolean; returnExitsWrapper?: boolean; clientAsyncBody?: boolean; boundary?: "client" | "server"; channelOwnedCells?: Set<string> | null; serverCellWrites?: boolean; serverFnNames?: Set<string> | null; serverFnPeerAliasNames?: Set<string> | null; serverFnPeerDispatchObjs?: Set<string> | null; syncPeerCalls?: Array<{ name: string; span: unknown }> | null; localMapVarNames?: Set<string> | null; localSetVarNames?: Set<string> | null; localOrderedMapVarNames?: Set<string> | null; mapVarNames?: Set<string> | null; setVarNames?: Set<string> | null; orderedMapVarNames?: Set<string> | null }): string {
  // R25-Bug-42 (S138): thread `boundary` through to body emission. See
  // emitWhileStmt comment above.
  const lines: string[] = [];
  const _doWhileCtx: EmitExprContext = { mode: opts?.boundary === "server" ? "server" : "client", ...hostAsyncFacts(opts), ...hostEngineFacts(opts), serverFnNames: opts?.serverFnNames ?? null, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames ?? null, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs ?? null, syncPeerCalls: opts?.syncPeerCalls ?? null, localMapVarNames: opts?.localMapVarNames ?? null, localSetVarNames: opts?.localSetVarNames ?? null, localOrderedMapVarNames: opts?.localOrderedMapVarNames ?? null, mapVarNames: opts?.mapVarNames ?? null, setVarNames: opts?.setVarNames ?? null, orderedMapVarNames: opts?.orderedMapVarNames ?? null, logicOpts: opts };
  const condition = emitConditionField(node.condExpr, node.condition ?? "true", _doWhileCtx);
  const label = node.label ? `${node.label}: ` : "";
  lines.push(`${label}do {`);
  for (const code of emitLogicBody(node.body ?? [], { /* S415 */ declaredNames: blockScopedDeclaredNames(opts?.declaredNames), insideFunctionBody: opts?.insideFunctionBody, returnExitsWrapper: opts?.returnExitsWrapper, boundary: opts?.boundary, channelOwnedCells: opts?.channelOwnedCells, serverCellWrites: opts?.serverCellWrites, serverFnNames: opts?.serverFnNames, serverFnPeerAliasNames: opts?.serverFnPeerAliasNames, serverFnPeerDispatchObjs: opts?.serverFnPeerDispatchObjs, syncPeerCalls: opts?.syncPeerCalls, ..._asyncAwaitBodyOpts(opts), /* s441 r4 */ ...hostAsyncFacts(opts), ...hostEngineFacts(opts), ...(opts?.localMapVarNames ? { localMapVarNames: opts.localMapVarNames } : {}), ...(opts?.localSetVarNames ? { localSetVarNames: opts.localSetVarNames } : {}), ...(opts?.localOrderedMapVarNames ? { localOrderedMapVarNames: opts.localOrderedMapVarNames } : {}), ...(opts?.mapVarNames ? { mapVarNames: opts.mapVarNames } : {}), ...(opts?.setVarNames ? { setVarNames: opts.setVarNames } : {}), ...(opts?.orderedMapVarNames ? { orderedMapVarNames: opts.orderedMapVarNames } : {}) } as any)) {
    lines.push(`  ${code}`);
  }
  lines.push(`} while (${condition});`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// break / continue
// ---------------------------------------------------------------------------

/**
 * Emit a break statement, optionally with a label target.
 */
export function emitBreakStmt(node: any): string {
  return node.label ? `break ${node.label};` : `break;`;
}

/**
 * Emit a continue statement, optionally with a label target.
 */
export function emitContinueStmt(node: any): string {
  return node.label ? `continue ${node.label};` : `continue;`;
}

// ---------------------------------------------------------------------------
// try / catch / finally
// ---------------------------------------------------------------------------

/**
 * §19.16.6 (S430 P3, round 4) — the per-block DEFER STACK.
 *
 * A block that contains `defer` statements lowers to
 *
 *     const _scrml_defers_N = [];
 *     try {
 *       …the whole block, unchanged, in place…
 *       _scrml_defers_N.push(() => { …deferred statement… });   // at each `defer`
 *       …
 *     } finally {
 *       …run the stack, last-registered first…
 *     }
 *
 * Nothing moves: every declaration stays in its block, so hoisting / scoping /
 * TDZ are what they are without the `defer`. See lower-defer.ts.
 *
 * `async` closures (and an awaited runner) are used exactly when the HOST body
 * is async — a deferred call to a server function must be awaited before the
 * function returns, and `await` is only legal in an async closure run from an
 * async host.
 */
export interface DeferStackCtx {
  /** The stack variable name (`_scrml_defers_N`). */
  name: string;
  /** The lowered block's deferred statements (`finallyNode.body`); markers index into it. */
  bodies: any[];
  /** Whether the host body is async (closures `async`, runner `await`s). */
  async: boolean;
}

/** Is the body being emitted an async host (see DeferStackCtx.async)? */
export function deferHostIsAsync(opts: any): boolean {
  if (opts && typeof opts.deferAsync === "boolean") return opts.deferAsync;
  return opts?.clientAsyncBody === true || opts?.boundary === "server";
}

/** The `finally` body that runs a defer stack (without the `} finally {` braces). */
export function deferStackRunnerLines(name: string, isAsync: boolean): string[] {
  const aw = isAsync ? "await " : "";
  return [
    `// run this block's deferred statements, last-registered first (§19.16.2);`,
    `// a host error in one does not stop the rest — the first is rethrown after.`,
    `let ${name}_threw = false, ${name}_err;`,
    `for (let ${name}_i = ${name}.length - 1; ${name}_i >= 0; ${name}_i--) {`,
    `  try {`,
    `    ${aw}${name}[${name}_i]();`,
    `  } catch (${name}_e) {`,
    `    if (!${name}_threw) { ${name}_threw = true; ${name}_err = ${name}_e; }`,
    `  }`,
    `}`,
    `if (${name}_threw) throw ${name}_err;`,
  ];
}

/**
 * The registration a `defer` statement lowers to: push a closure whose body is
 * the deferred statement(s), emitted with `inDeferredBody` set (a deferred
 * `!{}` never propagates out) and WITHOUT the surrounding tilde context (§32 —
 * the deferred statement runs at exit, it is not a `~` continuation).
 */
export function emitDeferRegistration(stmts: any[], stack: DeferStackCtx, opts: any): string {
  const { tildeContext: _t, deferStack: _d, ...rest } = opts ?? {};
  const inner = emitLogicBody(stmts, {
    ...rest,
    declaredNames: blockScopedDeclaredNames(opts?.declaredNames),
    inDeferredBody: true,
  });
  const lines: string[] = [`${stack.name}.push(${stack.async ? "async " : ""}() => {`];
  for (const code of inner) for (const line of code.split("\n")) lines.push(`  ${line}`);
  lines.push(`});`);
  return lines.join("\n");
}

/**
 * Emit a LOWERED defer block (`try-stmt{deferLowered}`, lower-defer.ts). The
 * whole block is the `try` body, emitted with the caller's `opts` (so it lowers
 * exactly as it would without the defer) plus the stack context the in-place
 * `defer-stmt` markers register against. `emitBody` lets a caller with special
 * tail semantics (the `fn` implicit return) supply the body emission.
 */
export function emitDeferScope(node: any, opts: any, emitBody?: (bodyOpts: any) => string[]): string {
  const name = genVar("defers");
  const stack: DeferStackCtx = {
    name,
    bodies: node.finallyNode && Array.isArray(node.finallyNode.body) ? node.finallyNode.body : [],
    async: deferHostIsAsync(opts),
  };
  const bodyOpts = { ...opts, declaredNames: blockScopedDeclaredNames(opts?.declaredNames), deferStack: stack };
  // §32 — the block is the same statement sequence it was without the defer:
  // a live tilde context is reused (emitLogicBody would mint a fresh one and
  // orphan a `~` read).
  const codes: string[] = emitBody
    ? emitBody(bodyOpts)
    : opts?.tildeContext
      ? (node.body ?? []).map((n: any) => emitLogicNode(n, bodyOpts)).filter((s: string) => s.trim() !== "")
      : emitLogicBody(node.body ?? [], bodyOpts);
  const lines: string[] = [`const ${name} = [];`, `try {`];
  for (const code of codes) for (const line of code.split("\n")) lines.push(`  ${line}`);
  lines.push(`} finally {`);
  for (const line of deferStackRunnerLines(name, stack.async)) lines.push(`  ${line}`);
  lines.push(`}`);
  return lines.join("\n");
}

/**
 * Emit a try-catch-finally statement.
 */
export function emitTryStmt(node: any): string {
  const lines: string[] = [];
  lines.push(`try {`);
  for (const code of emitLogicBody(node.body ?? [])) {
    for (const line of code.split("\n")) {
      lines.push(`  ${line}`);
    }
  }
  lines.push(`}`);

  if (node.catchNode) {
    // Phase 4d note: catchNode.header has no ExprNode equivalent — it's a structural
    // param like "(e)" that the AST builder stores as a raw string. Future: add a
    // catchParam field to TryStmtNode to avoid string parsing here.
    let catchParam: string = node.catchNode.header ? node.catchNode.header.trim() : "";
    if (catchParam.startsWith("(") && catchParam.endsWith(")")) {
      catchParam = catchParam.slice(1, -1).trim();
    }
    const catchParamStr = catchParam ? ` (${catchParam})` : "";
    lines.push(`catch${catchParamStr} {`);
    for (const code of emitLogicBody(node.catchNode.body ?? [])) {
      for (const line of code.split("\n")) {
        lines.push(`  ${line}`);
      }
    }
    lines.push(`}`);
  }

  if (node.finallyNode) {
    lines.push(`finally {`);
    for (const code of emitLogicBody(node.finallyNode.body ?? [])) {
      for (const line of code.split("\n")) {
        lines.push(`  ${line}`);
      }
    }
    lines.push(`}`);
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// match
// ---------------------------------------------------------------------------

export interface MatchArm {
  kind: "variant" | "string" | "literal" | "wildcard" | "not" | "given";
  /**
   * The arm's primary test value. For single-variant arms this is the variant
   * name (e.g. `"Big"`); for pipe-alternation arms (§18 follow-on, S84 fix)
   * it is the FIRST alternate and `tests` carries the full list.
   */
  test: string | null;
  /**
   * Pipe-alternation alternates for `.A | .B | .C => result` arms. When set,
   * the emitted condition uses an OR-chain (`tag === "A" || tag === "B" || ...`).
   * For singleton arms this field is omitted/null. Alternation arms MAY NOT
   * carry payload bindings — per SPEC §51.3.2 / §18.0.3 the same-binding-shape
   * requirement (E-ENGINE-016) is enforced at parse time by refusing to match
   * alternation when any alternate has a payload form. (§18 follow-on to S83 B3.)
   */
  tests?: string[] | null;
  /**
   * Raw paren contents of a variant-arm binding (if any), e.g. "w, h", "radius: r",
   * "_, h". Parsed into `PayloadBinding[]` at emit time via parseBindingList.
   * For presence arms ((x) => ...) this is the presence var name (single ident).
   */
  binding: string | null;
  result: string;
  /** Structured AST body for match-arm-block nodes — bypasses rewriteBlockBody */
  structuredBody?: any[] | null;
  /**
   * errarm-refail (§19.5.2 / §19.3): the fail-expr node attached by
   * ast-builder.js (parseOneMatchAsExpr) when this VALUE-arm's result is a bare
   * re-`fail` (`::X(reason) :> fail AErr::Wrapped(reason)`). When present,
   * emitMatchExpr lowers it via the `fail-expr` emitter (`return { __scrml_error,
   * … }`) so it escapes the match IIFE -> the enclosing (always `!`, per NS-1)
   * function, instead of emitting `fail …` literally (E-CODEGEN-INVALID-LOGIC).
   */
  failExpr?: any | null;
  /**
   * §19.5 — the operand of a single-expression arm body that is a propagation
   * `expr?` (`.A :> risky(n)?`), stamped by ast-builder.js
   * (`markPropagateArms`). The arm evaluates `expr`; an error result returns
   * from the enclosing `!` function, a success value is the arm's value.
   */
  propagateOperand?: string | null;
  /**
   * §42.2.3 — a `given x :> body` arm: its condition, the presence test of the
   * named variables (`givenGuardCondition`), computed when the arm is collected.
   */
  givenCondition?: string;
}

/**
 * One element of a match-arm variant binding list.
 *
 *   .Circle(r)           → [{ sourceField: null, localName: "r", discard: false }]
 *   .Rect(w, h)          → [{ null, "w", false }, { null, "h", false }]
 *   .Reloading(reason: r)→ [{ "reason", "r", false }]
 *   .Rect(_, h)          → [{ null, "", true }, { null, "h", false }]
 *
 * `sourceField` is non-null for named bindings. When null, positional resolution
 * applies: the element at index i binds the i-th declared payload field.
 */
export interface PayloadBinding {
  sourceField: string | null;
  localName: string;
  discard: boolean;
}

/**
 * Parse the raw contents of a variant-arm binding-list.
 * Returns [] for an empty/whitespace-only string.
 * Each element is one comma-separated item. Leading/trailing whitespace is trimmed.
 */
/**
 * The payload binding text of a block-bodied arm (`match-arm-block`, ast-builder
 * Form 1b: `.V(bindings) :> { … }`), in the `parseBindingList` shape.
 *
 * The node's raw `binding` (the paren interior, e.g. `e : q`) is authoritative:
 * it keeps the NAMED form. `payloadBindings` holds only the LOCAL names (`["q"]`
 * — what the type system scopes into the body), so rebuilding the binding from
 * it turned every named binding into a POSITIONAL one: dropped when the variant's
 * field order was unknown, or bound to the WRONG field when the named field was
 * not the one at that position (g-impl1-match-miscompiles-hit-by-the-bootstrap
 * F17 — the object-literal arm body is what routes an arm through Form 1b).
 * `payloadBindings` remains the fallback for a node built without `binding`.
 */
export function matchArmBlockBinding(child: any): string | null {
  if (typeof child?.binding === "string" && child.binding.trim().length > 0) return child.binding;
  const payloadBindings = Array.isArray(child?.payloadBindings) ? child.payloadBindings : [];
  return payloadBindings.length > 0 ? payloadBindings.join(", ") : null;
}

/**
 * The ONE reading of a block-bodied arm node (`match-arm-block`) as a `MatchArm`,
 * shared by every match lowering (statement, value IIFE, declaration, compile-time
 * `^{}` evaluation). The node's head (ast-builder.js Forms 1–4):
 *   - `isWildcard` / `isNotArm`        → the wildcard / absence arm;
 *   - `literals` (S468, Form 4)        → a §18.16 literal arm or literal
 *     alternation: `"string"` when every alternate is a string, else `"literal"`;
 *     the alternates are JS source (`1`, `-1`, `"bob"`, `true`), compared directly;
 *   - `alternates` (S468, Form 4)      → a variant alternation (`.A | .B :> { … }`);
 *   - `variant`                        → a single variant (`.V` / `::V`, with its
 *     payload binding).
 * The body is always the parsed statements (`structuredBody`).
 */
export function matchArmBlockToMatchArm(child: any): MatchArm {
  const structuredBody = Array.isArray(child?.body) ? child.body : null;
  if (child?.isWildcard) return { kind: "wildcard", test: child.variant ?? null, binding: matchArmBlockBinding(child), result: "", structuredBody };
  if (child?.isNotArm) return { kind: "not", test: child.variant ?? null, binding: matchArmBlockBinding(child), result: "", structuredBody };
  const head = armHeadFromTokens(child);
  if (head) return { ...head, binding: null, result: "", structuredBody };
  return { kind: "variant", test: child?.variant ?? null, binding: matchArmBlockBinding(child), result: "", structuredBody };
}

/**
 * S468 — the arm head the AST builder recorded from its TOKENS on a Form 4 block
 * arm or an Inline Form 6 arm (ast-builder.js `readArmHead`): `literals` (each a
 * literal's JS source, `1` / `-1` / `"bob"` / `true`) or `alternates` (variant
 * names). Null when the node carries neither. A literal arm is `"string"` when
 * every alternate is a string literal (its recorded source starts with its own
 * delimiter — this reads the token text the parser stored, not program source),
 * else `"literal"`; `armCondition` compares either directly.
 */
function armHeadFromTokens(node: any): Pick<MatchArm, "kind" | "test" | "tests"> | null {
  const literals: string[] | null = Array.isArray(node?.literals) && node.literals.length > 0 ? node.literals : null;
  if (literals) {
    const allStrings = literals.every((t: string) => t.startsWith('"') || t.startsWith("'"));
    return { kind: allStrings ? "string" : "literal", test: literals[0], tests: literals.length > 1 ? literals : null };
  }
  const alternates: string[] | null = Array.isArray(node?.alternates) && node.alternates.length > 0 ? node.alternates : null;
  if (alternates) return { kind: "variant", test: alternates[0], tests: alternates.length > 1 ? alternates : null };
  return null;
}

export function parseBindingList(raw: string): PayloadBinding[] {
  if (!raw) return [];
  const result: PayloadBinding[] = [];
  // Variant bindings do not contain nested parens; a simple comma split is safe.
  const parts = raw.split(",").map(s => s.trim()).filter(s => s.length > 0);
  for (const part of parts) {
    const colonIdx = part.indexOf(":");
    if (colonIdx !== -1) {
      // Named: `field: local`
      const sourceField = part.slice(0, colonIdx).trim();
      const localName = part.slice(colonIdx + 1).trim();
      if (localName === "_") {
        result.push({ sourceField, localName: "", discard: true });
      } else {
        result.push({ sourceField, localName, discard: false });
      }
    } else {
      // Positional: bare ident, or `_` discard
      if (part === "_") {
        result.push({ sourceField: null, localName: "", discard: true });
      } else {
        result.push({ sourceField: null, localName: part, discard: false });
      }
    }
  }
  return result;
}

/**
 * Parse a single match arm text into a structured arm descriptor.
 *
 * Recognized arm forms (tried in order — new scrml-native syntax first, then legacy fallback):
 *
 * NEW (scrml-native): `=>` and `:>` are equivalent canonical arrows.
 * `:>` reads as "narrows to" (the match subject narrows from full type to variant),
 * distinguishing match arms from JS arrow functions `=>`.
 *   1. .Variant => expr  /  .Variant :> expr          — enum variant (dot-prefix, capital letter required)
 *   2. .Variant(binding) => expr  /  :> expr          — enum variant with payload binding
 *   3. "string" => expr  /  :> expr                   — string literal (double-quoted)
 *   4. 'string' => expr  /  :> expr                   — string literal (single-quoted)
 *   5. else => expr  /  :> expr                       — wildcard/catch-all arm
 *
 * LEGACY (Rust-style fallback — recognized but not canonical):
 *   6. ::Variant -> expr          — old enum variant syntax
 *   7. ::Variant(binding) -> expr — old enum variant with payload
 *   8. "string" -> expr           — old string literal (double-quoted)
 *   9. 'string' -> expr           — old string literal (single-quoted)
 *  10. _ -> expr                  — old wildcard syntax
 */
/**
 * C2 (R27): the `->` match-arm separator (a legal alias for `=>` per SPEC
 * §18.2) is tokenized as TWO PUNCT tokens (`-` then `>`); when the block
 * splitter rejoins arm text in default-logic mode it inserts a space, yielding
 * `. Variant - > result`. The single-token arrows `=>` / `:>` survive rejoin
 * intact, so only `->` needs repair. Collapse a rejoin-spaced `- >` back to the
 * canonical `->` before arm parsing so the value-return match (and every other
 * `->`-arm locus) lowers identically to its `=>` form rather than dropping the
 * arm and emitting a "could not be compiled" stub.
 *
 * Scoped to the FIRST occurrence only (the arm separator is always the leading
 * arrow); a `-` `>` adjacency inside the arm RESULT expression is not a valid
 * scrml operator, so this is safe. String-literal contents are not scanned
 * because the arm pattern + separator always precede the first string literal
 * in an arm.
 */
export function normalizeMatchArmArrow(text: string): string {
  return text.replace(/-\s*>/, "->");
}

export function parseMatchArm(rawTrimmed: string): MatchArm | null {
  // C2 (R27): repair the rejoin-spaced `- >` arrow alias before pattern-match.
  const trimmed = normalizeMatchArmArrow(rawTrimmed);
  // Form 0w — an alternation with a WILDCARD alternate (`_ | .A :> r`,
  // `.A | _ :> r`, `.A | else :> r`). A wildcard alternate matches every value,
  // so the arm IS the wildcard arm (the typer's parseArmPattern classifies it
  // the same way — the two must agree, or exhaustiveness and emitted dispatch
  // diverge). g-impl1-match-miscompiles F12: before this form an arm led by
  // `_ |` matched NO form below and was silently dropped (`f(.A)` returned
  // undefined with no diagnostic), defeating E-TYPE-020.
  {
    const ALT = String.raw`(?:\.\s*[A-Z][A-Za-z0-9_]*(?:\s*\([^()]*\))?|::\s*[A-Z][A-Za-z0-9_]*(?:\s*\([^()]*\))?|_|else|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\s*\d[\w.]*|true|false)`;
    const wildAlt = trimmed.match(new RegExp(String.raw`^(${ALT}(?:\s*\|\s*${ALT})+)\s*(?:=>|:>|->)\s*([\s\S]+)$`));
    if (wildAlt) {
      // Enumerate the alternates atomically (a string alternate may itself
      // contain `|` / `_`), then ask whether any IS a wildcard.
      const alts = [...wildAlt[1].matchAll(new RegExp(String.raw`(?:^|\|)\s*(${ALT})\s*`, "g"))].map(m => m[1]);
      if (alts.some(a => a === "_" || a === "else")) {
        return { kind: "wildcard", test: null, binding: null, result: wildAlt[2].trim() };
      }
    }
  }
  // NEW Form 0 (§18 pipe-alternation): `.A | .B | .C => result` (or `:>`).
  // Tried BEFORE the single-variant regex so the alternation chain wins.
  // Alternation alternates MAY carry a payload-DISCARD tail (`.Ident(_) | .Num(_)`
  // — g-match-lowering-arm-drop F6). The parens are matched then stripped: a `_`
  // discard binds nothing, so the OR-chain compares .variant tags alone. Payload
  // BINDINGS in alternation remain unsupported (SPEC §51.3.2 / §18.0.3
  // same-binding-shape) — the restricted `[_\s,]*` payload class matches ONLY
  // discards. A binding-bearing alternation never reaches here in a successful
  // compile: the parser rejects it with E-MATCH-ALT-BINDING (ast-builder.js
  // collectExpr). (This comment previously claimed a typer error surfaced; none
  // did — the arm was silently dropped. S438 review F1a.)
  const altMatch = trimmed.match(
    // `::Variant` (the §18.2 alias prefix) is accepted in every alternate, as it
    // is for a singleton arm — `::B | ::C :>` otherwise matched no form and was
    // silently dropped (g-impl1-match-miscompiles F12 sibling).
    /^(?:\.|::)\s*([A-Z][A-Za-z0-9_]*)(?:\s*\(\s*[_\s,]*\))?((?:\s*\|\s*(?:\.|::)\s*[A-Z][A-Za-z0-9_]*(?:\s*\(\s*[_\s,]*\))?)+)\s*(?:=>|:>|->)\s*([\s\S]+)$/,
  );
  if (altMatch) {
    const first = altMatch[1];
    const rest = altMatch[2]
      .split("|")
      .map(s => s.trim().replace(/^(?:\.|::)\s*/, "").replace(/\s*\(\s*[_\s,]*\)\s*$/, "").trim())
      .filter(s => s.length > 0);
    const tests = [first, ...rest];
    return {
      kind: "variant",
      test: first,
      tests,
      binding: null,
      result: altMatch[3].trim(),
    };
  }

  // NEW Form 1 & 2: .Variant => result or .Variant :> result (also with (binding-list))
  // `:>` reads as "narrows to" — distinguishes from JS arrow function `=>`
  // binding-list: zero or more comma-separated bindings, optionally `field: local`
  // or `_` discard. No nested parens (variant bindings are identifier-level).
  const newVariantMatch = trimmed.match(/^\.\s*([A-Z][A-Za-z0-9_]*)(?:\s*\(\s*([^)]*?)\s*\))?\s*(?:=>|:>|->)\s*([\s\S]+)$/);
  if (newVariantMatch) {
    return { kind: "variant", test: newVariantMatch[1], binding: newVariantMatch[2] ?? null, result: newVariantMatch[3].trim() };
  }

  // NEW Form 2b: string-literal ALTERNATION — `"const" | "let" :> result`
  // (g-match-lowering-arm-drop F6). Tried BEFORE the single-string forms so the
  // `|`-chain wins. Lowers to an OR-chain of `=== "…"` over `tests` (§18.16
  // literal-arm-pattern + §18 alternation). A bare `"a" | "b"` value expression
  // has no meaning as a match subject, so this never shadows a real value form.
  // Extended (g-impl1-match-miscompiles F12 siblings) to the §18.16 number and
  // boolean literals — `1 | 2 :> r`, `-1 | -2 :> r`, `true | false :> r` had NO
  // form and were silently dropped — and the alternates are now enumerated
  // ATOMICALLY: the former `.split("|")` cut a string alternate that itself
  // contains `|` (`"x|y" | "z" :>` compared against `"x` and `y"`).
  {
    const LIT = String.raw`(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\s*(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)|true|false)`;
    const litAltMatch = trimmed.match(new RegExp(String.raw`^(${LIT}(?:\s*\|\s*${LIT})+)\s*(?:=>|:>|->)\s*([\s\S]+)$`));
    if (litAltMatch) {
      const tests = [...litAltMatch[1].matchAll(new RegExp(String.raw`(?:^|\|)\s*(${LIT})\s*`, "g"))]
        .map(m => (/^["']/.test(m[1]) ? m[1] : m[1].replace(/\s+/g, "")));
      const allStrings = tests.every(t => /^["']/.test(t));
      return { kind: allStrings ? "string" : "literal", test: tests[0], tests, binding: null, result: litAltMatch[2].trim() };
    }
  }

  // NEW Form 3: "string" => expr (or :>)
  const newDqStringMatch = trimmed.match(/^"((?:[^"\\]|\\.)*)"\s*(?:=>|:>|->)\s*([\s\S]+)$/);
  if (newDqStringMatch) {
    return { kind: "string", test: `"${newDqStringMatch[1]}"`, binding: null, result: newDqStringMatch[2].trim() };
  }

  // NEW Form 4: 'string' => expr (or :>)
  const newSqStringMatch = trimmed.match(/^'((?:[^'\\]|\\.)*)'\s*(?:=>|:>|->)\s*([\s\S]+)$/);
  if (newSqStringMatch) {
    return { kind: "string", test: `'${newSqStringMatch[1]}'`, binding: null, result: newSqStringMatch[2].trim() };
  }

  // NEW Form 4b: number-literal arm — `61 :> result`, `-1 :> result`,
  // `3.14 :> result`, `0xFF :> result` (SPEC §18.16 literal-arm-pattern;
  // g-match-lowering-arm-drop F2, and each product-slot literal for F3). The
  // literal is compared directly (`_scrml_match === 61`); `test` carries the raw
  // numeric text (no quotes), which the armCondition `=== ${test}` path emits.
  const numLitMatch = trimmed.match(
    /^(-?\s*(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?))\s*(?:=>|:>|->)\s*([\s\S]+)$/,
  );
  if (numLitMatch) {
    // The tokenizer emits a negative literal as `- 1` (space-separated); collapse
    // the internal whitespace so the test reads `-1`, not `- 1`.
    return { kind: "literal", test: numLitMatch[1].replace(/\s+/g, ""), binding: null, result: numLitMatch[2].trim() };
  }

  // NEW Form 4c: boolean-literal arm — `true :> result` / `false :> result`
  // (SPEC §18.16 literal-arm-pattern). Compared directly (`_scrml_match === true`).
  const boolLitMatch = trimmed.match(/^(true|false)\s*(?:=>|:>|->)\s*([\s\S]+)$/);
  if (boolLitMatch) {
    return { kind: "literal", test: boolLitMatch[1], binding: null, result: boolLitMatch[2].trim() };
  }

  // NEW Form 5a: not => expr (or :>) — absence arm (§42: `not` in match arms)
  const notArmMatch = trimmed.match(/^not\s*(?:=>|:>|->)\s*([\s\S]+)$/);
  if (notArmMatch) {
    return { kind: "not", test: null, binding: null, result: notArmMatch[1].trim() };
  }

  // NEW Form 5b: else => expr (or :>, or bare: else expr) — wildcard arm
  const newWildcardMatch = trimmed.match(/^else\s*(?:(?:=>|:>|->)\s*)?([\s\S]+)$/);
  if (newWildcardMatch) {
    return { kind: "wildcard", test: null, binding: null, result: newWildcardMatch[1].trim() };
  }

  // LEGACY Form 1 & 2: ::Variant -> result or ::Variant(binding-list) -> result
  const legacyVariantMatch = trimmed.match(/^::\s*(\w+)(?:\s*\(\s*([^)]*?)\s*\))?\s*->\s*([\s\S]+)$/);
  if (legacyVariantMatch) {
    return { kind: "variant", test: legacyVariantMatch[1], binding: legacyVariantMatch[2] ?? null, result: legacyVariantMatch[3].trim() };
  }

  // LEGACY Form 3: "string" -> expr (double-quoted)
  const legacyDqStringMatch = trimmed.match(/^"((?:[^"\\]|\\.)*)"\s*->\s*([\s\S]+)$/);
  if (legacyDqStringMatch) {
    return { kind: "string", test: `"${legacyDqStringMatch[1]}"`, binding: null, result: legacyDqStringMatch[2].trim() };
  }

  // LEGACY Form 4: 'string' -> expr (single-quoted)
  const legacySqStringMatch = trimmed.match(/^'((?:[^'\\]|\\.)*)'\s*->\s*([\s\S]+)$/);
  if (legacySqStringMatch) {
    return { kind: "string", test: `'${legacySqStringMatch[1]}'`, binding: null, result: legacySqStringMatch[2].trim() };
  }

  // LEGACY Form 5: _ -> expr (old wildcard)
  const legacyWildcardMatch = trimmed.match(/^_\s*->\s*([\s\S]+)$/);
  if (legacyWildcardMatch) {
    return { kind: "wildcard", test: null, binding: null, result: legacyWildcardMatch[1].trim() };
  }

  // Bug 1 (S95) — NEW Form 5c: `_ => expr` / `_ :> expr` — JS-style wildcard
  // arm alias for `else`. Mirrors ast-builder.js Inline Form 4 which already
  // produces `match-arm-inline` nodes for this shape; this branch covers the
  // residual paths where match arms arrive as raw strings (expression-position
  // `return match { ... }` → rawArms → emit-expr.ts bridge → bare-expr children
  // → parseMatchArm).
  const newUnderscoreWildcardMatch = trimmed.match(/^_\s*(?:=>|:>|->)\s*([\s\S]+)$/);
  if (newUnderscoreWildcardMatch) {
    return { kind: "wildcard", test: null, binding: null, result: newUnderscoreWildcardMatch[1].trim() };
  }

  // §42 presence arm: (identifier) => expr (or :>) — counterpart to `not => expr` in match
  // Acts as a wildcard/else arm with the variable bound to the matched value.
  const presenceArmMatch = trimmed.match(/^\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)\s*(?:=>|:>|->)\s*([\s\S]+)$/);
  if (presenceArmMatch) {
    return { kind: "wildcard", test: null, binding: presenceArmMatch[1], result: presenceArmMatch[2].trim() };
  }

  return null;
}

/**
 * Convert a structured `match-arm-inline` AST node into a `MatchArm`.
 *
 * The inline node carries pre-parsed fields from the AST builder, so no regex
 * parsing is needed — this is a fast-path conversion.
 *
 * Test field formats:
 *   - `.VariantName`        → kind "variant", test "VariantName"
 *   - `.Variant(binding)`   → kind "variant", test "Variant", binding from node
 *   - `"string"`            → kind "string", test includes quotes
 *   - `else`                → kind "wildcard"
 *   - `not`                 → kind "not"
 */
export function matchArmInlineToMatchArm(node: any): MatchArm | null {
  const arm = _matchArmInlineToMatchArm(node);
  if (arm && node?.leaveStmt) {
    // §18.2 `leave-stmt` (S462 W1) — the arm's one statement.
    return { ...arm, result: "", failExpr: null, structuredBody: [node.leaveStmt] };
  }
  if (arm && typeof node?.propagateOperand === "string" && node.propagateOperand.trim()) {
    arm.propagateOperand = node.propagateOperand;
  }
  return arm;
}

/**
 * §18.2 `leave-stmt` (S462 W1) for a RAW-TEXT arm (one the AST builder kept as
 * text: a number- or boolean-literal arm, a `|` alternation, a §18.19 product
 * arm). Parsed with the parser's own `parseLeaveArmBody`, so the node is the
 * one a structured arm carries. Returns null when `text` is no leave statement.
 */
export function leaveStmtFromArmText(text: string): any | null {
  if (!_LEAVE_HEAD_RE.test((text ?? "").trim())) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { parseLeaveArmBody } = require("../ast-builder.js") as { parseLeaveArmBody: (t: string, f: string, o: number) => { node?: any; error?: string } | null };
  const r = parseLeaveArmBody(text, "<match-arm>", 0);
  return r && r.node ? r.node : null;
}

/**
 * An arm body that is itself a single-scrutinee `match` expression
 * (`.A :> match j { .A :> return "early" … }`). In an INLINE arm lowering the
 * nested match is lowered inline too, so a leave in ITS arms leaves the
 * enclosing function or loop (dpa-068 c10); through the value IIFE it would
 * leave only the inner arm. Returns the structured node the match emitters
 * consume (the same bridge emit-expr.ts uses), or null.
 */
export function nestedMatchFromArmText(text: string): any | null {
  const t = (text ?? "").trim();
  if (!/^match(?![A-Za-z0-9_$])/.test(t)) return null;
  let node: any = null;
  try { node = parseExprToNode(t, "<match-arm>", 0); } catch { node = null; }
  if (!node || node.kind !== "match-expr" || !Array.isArray(node.rawArms) || !node.subject) return null;
  if (Array.isArray(node.subjects) && node.subjects.length >= 2) return null;
  return {
    kind: "match-expr",
    header: "",
    headerExpr: node.subject,
    body: node.rawArms.map((arm: string) => ({ kind: "bare-expr", expr: arm })),
  };
}

function stampLeave(arm: MatchArm): MatchArm {
  if (arm.structuredBody || arm.failExpr) return arm;
  const node = leaveStmtFromArmText(arm.result ?? "");
  return node ? { ...arm, result: "", structuredBody: [node] } : arm;
}

/**
 * Does this arm LEAVE — a `return` / `fail` / `?` / `break` / `continue` at the
 * arm's own level (a nested function's are its own)? Read by the value IIFE,
 * where such an exit cannot leave the enclosing function or loop.
 */
function armLeaves(arm: MatchArm): string | null {
  if (arm.failExpr) return "fail";
  if (arm.propagateOperand) return "?";
  if (arm.structuredBody) return leaveInStatements(arm.structuredBody);
  return leaveInArmText(arm.result ?? "");
}

/**
 * The leave a raw-text arm body performs (S462 review F1/F5/N4): a propagation
 * `expr?`, or — through the ONE arm-body reader (`arm-body-statements.ts`) — a
 * leave statement or a `{ … }` block parsed to statements. Never a text scan.
 */
function leaveInArmText(text: string): string | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  if (propagateOperandOfArmText(t) !== null) return "?";
  if (t.startsWith("{") && !_matchArmResultIsBlockBody(t)) return null; // an object literal
  const stmts = armBodyStatementsFromText(t);
  return stmts ? leaveInStatements(stmts) : null;
}

/** §19.5 — the operand of a raw arm body that is a propagation `expr?`, else null. */
export function propagateOperandOfArmText(text: string): string | null {
  const r = (text ?? "").trim();
  if (!r.endsWith("?") || r.endsWith("??") || r.startsWith("{")) return null;
  const operand = r.slice(0, -1).trim();
  return operand || null;
}

function _matchArmInlineToMatchArm(node: any): MatchArm | null {
  const test: string = node.test ?? "";
  // S144 Cluster D (Bug Y) stripped a `,` the AST builder folded into an arm's
  // `result`. S469 (dpa-073 F2): the arm list is a comma list and the AST builder
  // reads the `,` as the separator, so it no longer reaches `result`; the strip
  // stays as a belt-and-braces guard (a trailing `,` is never part of an arm body
  // — scrml has no comma operator, §40.8).
  const result: string = String(node.result ?? "").replace(/,\s*$/, "");
  const binding: string | null = node.binding ?? null;
  // errarm-refail: a bare re-`fail` value-arm carries a fail-expr node.
  const failExpr = node.failExpr ?? null;

  // Determine arm kind from test pattern
  if (test === "else") {
    return { kind: "wildcard", test: null, binding: null, result, failExpr };
  }
  // S468 — a literal / alternation head the AST builder recorded from its tokens
  // (ast-builder.js Inline Form 6): read the structure, not the `test` text.
  const tokenHead = armHeadFromTokens(node);
  if (tokenHead) return { ...tokenHead, binding: null, result, failExpr };
  if (test === "not") {
    return { kind: "not", test: null, binding: null, result, failExpr };
  }
  // String literal arms: test starts with " or '
  if (test.startsWith('"') || test.startsWith("'")) {
    return { kind: "string", test, binding: null, result, failExpr };
  }
  // §18 pipe-alternation: test is `.A | .B | .C` (no payload binding form).
  // Tried BEFORE the single-variant regex so the alternation chain wins.
  const altInlineMatch = test.match(
    /^\.\s*([A-Z][A-Za-z0-9_]*)((?:\s*\|\s*\.\s*[A-Z][A-Za-z0-9_]*)+)\s*$/,
  );
  if (altInlineMatch) {
    const first = altInlineMatch[1];
    const rest = altInlineMatch[2]
      .split("|")
      .map(s => s.trim().replace(/^\./, "").trim())
      .filter(s => s.length > 0);
    return {
      kind: "variant",
      test: first,
      tests: [first, ...rest],
      binding: null,
      result,
      failExpr,
    };
  }
  // Variant arms: test starts with . or ::
  const variantMatch = test.match(/^(?:\.|::)\s*([A-Z][A-Za-z0-9_]*)(?:\s*\(([^)]*)\))?$/);
  if (variantMatch) {
    return {
      kind: "variant",
      test: variantMatch[1],
      binding: variantMatch[2]?.trim() ?? binding ?? null,
      result,
      failExpr,
    };
  }
  // Fallback: try parsing as raw text (shouldn't normally happen)
  return parseMatchArm(test + " => " + result);
}

/**
 * Split a string containing multiple concatenated match arms into individual arm strings.
 *
 * When the AST delivers a single body child with all arms merged on one line
 * (e.g. ".Todo => Status.InProgress .Done => Status.Todo else => Status.Todo"),
 * this function splits it at arm boundaries before parseMatchArm is called.
 *
 * Arm boundaries are detected by scanning for arm-start tokens at non-string positions:
 *   - .UpperCase  (new variant arm — only when NOT preceded by an identifier char)
 *   - "..." =>    (string literal arm — double-quoted, followed by => or ->)
 *   - '...' =>    (string literal arm — single-quoted, followed by => or ->)
 *   - else        (wildcard arm — when preceded by whitespace or start-of-string)
 *   - ::letter    (legacy variant arm)
 *   - _ ->        (legacy wildcard arm)
 *
 * The "NOT preceded by identifier char" rule prevents false positives from object
 * property accesses like Status.InProgress (where .I would otherwise look like an arm).
 *
 * Returns [s] when only zero or one arm boundary is found.
 */
export function splitMultiArmString(s: string): string[] {
  const pieces = _splitMultiArmStringImpl(s);
  // S469 r6 — test-observable COVERAGE audit (arm-list-split.ts `armPiecesCover`). When a test sets
  // `globalThis.__scrmlArmSplitAudit = []`, every split records whether its pieces account for
  // every non-whitespace character of the input, so a suite can fail on ANY dropped text — from
  // every caller, including the analyses that do not refuse — even where the dispatch looks right.
  const audit = (globalThis as { __scrmlArmSplitAudit?: unknown }).__scrmlArmSplitAudit;
  if (Array.isArray(audit)) audit.push({ text: s, pieces, covered: armPiecesCover(s, pieces) });
  return pieces;
}

function _splitMultiArmStringImpl(s: string): string[] {
  const armStartPositions: number[] = [];
  let inString: string | null = null;
  let braceDepth = 0; // skip arm detection inside nested { } blocks
  let i = 0;
  // S469 r2 (F2) — the literals as the LEXER reads them (arm-list-split.ts): a quoted string,
  // a template, a regular expression. Each is skipped whole, so a quote inside `/"/` or a
  // brace inside `"}"` can no longer flip the scan and hide the next arm head (an arm was
  // silently dropped). `null` (the text does not lex) keeps the character scan below.
  const lits = literalSpans(s);

  // S469 r3 (g-impl1-expr-match-literal-alternation-first-alternate-dropped-s469) — a
  // LITERAL arm head is a literal, then any `| literal` alternates, then the arm arrow
  // (§18.2, §18.16). Before, a string / number head counted only when the arrow followed it
  // directly, so in `1 | 2 :> r` the LAST alternate (`2 :>`) was taken as the arm start and
  // the text before it — the other alternates — was sliced off: `@k = 1` fell through to
  // the next arm, silently. The variant branch below already guards this (`isAlternate`).
  const LIT_RE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\s*(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?![\w$])|true(?![\w$])|false(?![\w$]))/;
  const literalEndAt = (p: number): number => {
    const sp = lits ? lits.get(p) : undefined;
    if (sp) return sp.kind === "string" ? sp.end : -1;
    const m = LIT_RE.exec(s.slice(p));
    return m ? p + m[0].length : -1;
  };
  /** From just past a literal: skip `| literal` alternates, then is an arm arrow next? */
  const literalChainArrowAt = (p: number): boolean => {
    let k = p;
    for (;;) {
      while (k < s.length && /\s/.test(s[k])) k++;
      if (s[k] === "|" && s[k + 1] !== "|") {
        k++;
        while (k < s.length && /\s/.test(s[k])) k++;
        const e = literalEndAt(k);
        if (e < 0) return false;
        k = e;
        continue;
      }
      break;
    }
    const a = s.slice(k, k + 2);
    return a === "=>" || a === ":>" || a === "->";
  };
  /** S469 r4 — does an arm arrow end right before `p`? Then `p` begins an arm BODY, never a head:
   *  in `1 :> "one" | 2 :> "two"` the `"one"` is the first arm's body, not an alternation head. */
  const isAfterArmArrowAt = (p: number): boolean => {
    let b = p - 1;
    while (b >= 0 && /\s/.test(s[b])) b--;
    if (b < 1 || s[b] !== ">") return false;
    let a = b - 1;
    while (a >= 0 && /\s/.test(s[a])) a--;
    return a >= 0 && (s[a] === ":" || s[a] === "=" || s[a] === "-");
  };
  /** S469 r5 — does an operator that wants an OPERAND end right before `p` (`x + "|"`, `f("a"`,
   *  `c ? "a"`)? Then the literal at `p` is that operand — part of an arm body — never an arm head. */
  const isOperandOfOperatorAt = (p: number): boolean => {
    let b = p - 1;
    while (b >= 0 && /\s/.test(s[b])) b--;
    if (b < 0) return false;
    const c = s[b];
    if (c === ">") return false; // `:>` / `=>` / `->` — isAfterArmArrowAt's case; `a > "x"` is rare
    if (c === "|" && s[b - 1] !== "|") return false; // an alternate — isAlternateAt's case
    return "+-*/%<=!&|?:(".includes(c);
  };
  /** Is position `p` an ALTERNATE (the previous non-space char is a lone `|`)? */
  const isAlternateAt = (p: number): boolean => {
    let b = p - 1;
    while (b >= 0 && /\s/.test(s[b])) b--;
    return b >= 0 && s[b] === "|" && s[b - 1] !== "|";
  };

  while (i < s.length) {
    const ch = s[i];

    const lit = inString === null && lits ? lits.get(i) : undefined;
    if (lit) {
      if (lit.kind === "string" && braceDepth === 0) {
        // String literal arm: "..." :> / => / -> (or `"a" | "b" :>`) — an arm head when an
        // arrow follows its alternate chain, and it is not itself an alternate.
        if (!isAlternateAt(i) && !isAfterArmArrowAt(i) && !isOperandOfOperatorAt(i) && literalChainArrowAt(lit.end)) armStartPositions.push(i);
      }
      i = lit.end;
      continue;
    }

    // Track string literal boundaries (skip content inside strings)
    if (inString !== null) {
      if (ch === "\\") { i += 2; continue; }
      if (ch === inString) { inString = null; }
      i++;
      continue;
    }

    // Skip whitespace (but record position for preceding-char checks below)
    // Track brace depth — skip arm detection inside nested { } blocks
    if (ch === "{") { braceDepth++; i++; continue; }
    if (ch === "}") { if (braceDepth > 0) braceDepth--; i++; continue; }
    if (braceDepth > 0) { i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }

    // New variant arm: .UpperCase or . UpperCase (BS adds spaces around .)
    // Only counts as an arm boundary when NOT preceded by an identifier char.
    // This prevents property accesses like Status.InProgress from triggering.
    // IMPORTANT: skip whitespace before the dot. The block-splitter emits
    // "MarioState . Big" with spaces around '.'. Without skipping whitespace,
    // s[i-1] is ' ' (space), which passes !/[A-Za-z0-9_$]/.test() — incorrectly
    // treating .Big as a new arm start instead of a property access.
    if (ch === "." && i + 1 < s.length) {
      let nextNonSpace = i + 1;
      while (nextNonSpace < s.length && s[nextNonSpace] === " ") nextNonSpace++;
      if (nextNonSpace < s.length && /[A-Z]/.test(s[nextNonSpace])) {
                // An arm boundary is a .UpperCase token followed by => (or ->) at the same depth.
        // This is the only reliable signal that distinguishes arm starts from property accesses
        // in the single-line token-joined format that collectExpr produces (e.g.,
        // "MarioState . Fire . Feather => ..." — .Fire has no arrow, .Feather does).
        //
        // Strategy: look AHEAD past the variant name (and optional payload binding) to check
        // for =>. If present, it's an arm boundary. Otherwise, it's a property access result.
        // Apply the original prevCh rule ONLY when => is NOT found (property access cases like
        // "Status.InProgress .Done => ..." still need splitting at .Done).
        let nameEnd = nextNonSpace;
        while (nameEnd < s.length && /[A-Za-z0-9_]/.test(s[nameEnd])) nameEnd++;
        let afterName = nameEnd;
        while (afterName < s.length && s[afterName] === " ") afterName++;
        // Skip optional payload binding: (binding)
        if (afterName < s.length && s[afterName] === "(") {
          let pd = 1; afterName++;
          while (afterName < s.length && pd > 0) {
            if (s[afterName] === "(") pd++;
            else if (s[afterName] === ")") pd--;
            afterName++;
          }
          while (afterName < s.length && s[afterName] === " ") afterName++;
        }
        // §18 pipe-alternation lookahead: consume `\s*|\s*\.\s*UpperIdent` repetitions
        // so the LEADING `.A` of `.A | .B | .C => result` registers as the arm start.
        while (afterName < s.length && s[afterName] === "|") {
          let p = afterName + 1;
          while (p < s.length && /\s/.test(s[p])) p++;
          if (p >= s.length || s[p] !== ".") break;
          p++;
          while (p < s.length && /\s/.test(s[p])) p++;
          if (p >= s.length || !/[A-Z]/.test(s[p])) break;
          while (p < s.length && /[A-Za-z0-9_]/.test(s[p])) p++;
          while (p < s.length && /\s/.test(s[p])) p++;
          afterName = p;
        }
        const arrow2 = s.slice(afterName, afterName + 2);
        const isFollowedByArrow = arrow2 === "=>" || arrow2 === ":>" || arrow2 === "->";
        if (isFollowedByArrow) {
          // §18 pipe-alternation: when we ARE an alternate (preceding non-space
          // is `|`), do NOT register this `.` as a new arm start — the leading
          // `.A` of the chain already claimed it.
          let back = i - 1;
          while (back >= 0 && /\s/.test(s[back])) back--;
          const isAlternate = back >= 0 && s[back] === "|";
          // Definitive arm start — check original prevCh rule to avoid mid-result property accesses
          const prevCh = i > 0 ? s[i - 1] : null;
          if (!isAlternate && (prevCh === null || !/[A-Za-z0-9_$]/.test(prevCh))) {
            armStartPositions.push(i);
          }
        }
      }
      i++;
      continue;
    }

    // String literal arm: "..." => / "..." -> or '...' => / '...' ->
    // Only counts as an arm boundary when the string is followed by => or ->.
    if (ch === '"' || ch === "'") {
      const q = ch;
      let j = i + 1;
      while (j < s.length && s[j] !== q) {
        if (s[j] === "\\") j++;
        j++;
      }
      if (j < s.length) {
        // S469 r3 — through a `| literal` alternate chain, and never at an alternate.
        if (!isAlternateAt(i) && !isAfterArmArrowAt(i) && !isOperandOfOperatorAt(i) && literalChainArrowAt(j + 1)) {
          armStartPositions.push(i);
          inString = q;
          i++;
          continue;
        }
      }
      // Not an arm boundary — string is inside a result expression; track it
      inString = q;
      i++;
      continue;
    }

    // Number-literal arm: <number> => / :> / -> (SPEC §18.16;
    // g-match-lowering-arm-drop F2). Two adjacent int-literal arms arrive merged
    // in one bare-expr (the ast-builder inline recognizer declines numeric arms),
    // so the codegen escape-hatch must re-split them. Only an arm boundary when
    // the number stands alone (preceded by whitespace / start) AND an arm arrow
    // follows it. Number lexemes never contain the arm arrows, so a scan up to
    // the arrow is unambiguous.
    // A leading `-` may be space-separated from its digit (`- 1`) because the
    // tokenizer emits the sign and magnitude as separate tokens; skip that space
    // when probing for a negative-number arm start.
    const _negDigitAhead = ch === "-" && (() => {
      let d = i + 1;
      while (d < s.length && /\s/.test(s[d])) d++;
      return d < s.length && /[0-9]/.test(s[d]);
    })();
    if (/[0-9]/.test(ch) || _negDigitAhead) {
      const prevCh = i > 0 ? s[i - 1] : null;
      const isStandalone = prevCh === null || /\s/.test(prevCh);
      if (isStandalone) {
        let k = i;
        if (ch === "-") { k = i + 1; while (k < s.length && /\s/.test(s[k])) k++; }
        while (k < s.length && /[0-9a-fA-FxXbBoO._]/.test(s[k])) k++;
        // S469 r3 — through a `| literal` alternate chain, and never at an alternate.
        if (!isAlternateAt(i) && !isAfterArmArrowAt(i) && !isOperandOfOperatorAt(i) && literalChainArrowAt(k)) {
          armStartPositions.push(i);
          i = k;
          continue;
        }
        // S469 r4 — not an arm start: skip the WHOLE literal. Stepping one character let
        // the magnitude of a spaced negative alternate (`1 | - 3 :>`, `"a" | -1.5 :>`) be
        // read as an arm head of its own — the sign and every alternate before it dropped.
        i = k;
        continue;
      }
    }

    // §42 absence arm: not => expr (or :> or ->)
    // Only counts as an arm boundary when preceded by whitespace or at start-of-string,
    // and followed by whitespace and an arrow.
    if (s.slice(i, i + 3) === "not" && (i + 3 >= s.length || /[\s=:\->]/.test(s[i + 3]))) {
      const prevCh = i > 0 ? s[i - 1] : null;
      if (prevCh === null || /\s/.test(prevCh)) {
        // Verify it's followed by an arrow (skip whitespace)
        let k = i + 3;
        while (k < s.length && /\s/.test(s[k])) k++;
        const notArrow2 = s.slice(k, k + 2);
        if (notArrow2 === "=>" || notArrow2 === ":>" || notArrow2 === "->") {
          armStartPositions.push(i);
          i += 3;
          continue;
        }
      }
    }

    // Wildcard arm: else
    // Only counts as an arm boundary when preceded by whitespace or at start-of-string,
    // and followed by whitespace, =, :, >, -, or end-of-string (arrow or binding).
    if (s.slice(i, i + 4) === "else" && (i + 4 >= s.length || /[\s=:\->(]/.test(s[i + 4]))) {
      const prevCh = i > 0 ? s[i - 1] : null;
      if (prevCh === null || /\s/.test(prevCh)) {
        armStartPositions.push(i);
        i += 4;
        continue;
      }
    }

    // Legacy variant arm: ::Letter
    if (ch === ":" && i + 1 < s.length && s[i + 1] === ":" && i + 2 < s.length && /[A-Za-z_]/.test(s[i + 2])) {
      armStartPositions.push(i);
      i += 2;
      continue;
    }

    // Legacy wildcard: `_ ->` AND JS-style wildcard alias: `_ =>` / `_ :>`
    // (Bug 1 S95 — the JS-style form was previously missing here. Without
    // this, `.Dragging(d) => d == targetId _ => false` arrived as one
    // concatenated string and the wildcard arm was either dropped or had
    // its `_ => false` text leak into the previous arm's result.)
    //
    // The check requires the `_` to be a STANDALONE token — preceded by
    // start-of-string or whitespace AND followed (after optional whitespace)
    // by `->` / `=>` / `:>`. The prior-char guard prevents false positives
    // from JS identifiers that happen to end in `_` (e.g., a local named
    // `_foo` would never appear at an arm-start position, but `bar_` could
    // legally appear in an arm result and must not be split).
    if (ch === "_") {
      const prevCh = i > 0 ? s[i - 1] : null;
      const isStandalone = prevCh === null || /\s/.test(prevCh);
      // Look past `_` and any whitespace for an arrow.
      let k = i + 1;
      while (k < s.length && /\s/.test(s[k])) k++;
      const arrow2 = s.slice(k, k + 2);
      const isArrow = arrow2 === "->" || arrow2 === "=>" || arrow2 === ":>";
      if (isStandalone && isArrow) {
        armStartPositions.push(i);
      }
    }

    // §42 presence arm: (identifier) => — only when preceded by whitespace or start
    // AND not immediately following a variant-arm name (e.g. `.Circle (r) =>` must
    // NOT be split — the `(r)` is a payload binding, not a presence arm). We look
    // past the preceding whitespace; if the prior non-space char is an identifier
    // character, this `(` belongs to a variant binding and we skip.
    if (ch === "(") {
      const prevCh = i > 0 ? s[i - 1] : null;
      if (prevCh === null || /\s/.test(prevCh)) {
        let back = i - 1;
        while (back >= 0 && /\s/.test(s[back])) back--;
        const priorNonSpace = back >= 0 ? s[back] : null;
        const looksLikeVariantBinding = priorNonSpace !== null && /[A-Za-z0-9_$]/.test(priorNonSpace);
        if (!looksLikeVariantBinding) {
          // Check pattern: ( identifier ) => / :> / ->
          const presenceRe = /^\(\s*[A-Za-z_$][A-Za-z0-9_$]*\s*\)\s*(?:=>|:>|->)/;
          if (presenceRe.test(s.slice(i))) {
            armStartPositions.push(i);
          }
        }
      }
    }

    i++;
  }

  if (armStartPositions.length <= 1) {
    // Single-arm case — strip a trailing arm-separator comma if present
    // (canonical source syntax `match @x { .V => result, .W => result }` puts
    // a `,` between arms; if the input slice ends at one, we need it gone).
    return [s.trim().replace(/,\s*$/, "").trimEnd()];
  }

  const result: string[] = [];
  for (let idx = 0; idx < armStartPositions.length; idx++) {
    const start = armStartPositions[idx];
    const end = idx + 1 < armStartPositions.length ? armStartPositions[idx + 1] : s.length;
    // S96 match-form derived codegen fix — each slice between arm-start
    // positions covers everything UP TO the next arm's start, which includes
    // the source-level `,` arm-separator. Strip that trailing comma so it
    // doesn't leak into `arm.result` via the `[\s\S]+$` capture in
    // parseMatchArm. Pre-fix: `match @x { .A => fn(arg), .B => x }` emitted
    // `return ...fn(arg),;` (invalid JS) because the `,` was captured into
    // arm.result and then `;`-terminated. Stripping a trailing comma here
    // is safe — commas inside the arm body (`fn(a, b)`, `[1, 2]`) are
    // inside `()`/`[]`/`{}` and never trail the arm at depth 0.
    const arm = s.slice(start, end).trim().replace(/,\s*$/, "").trimEnd();
    if (arm) result.push(arm);
  }
  return result.length > 0 ? result : [s];
}

/**
 * True when the text at `from` (whitespace-tolerant) opens an `else` CLAUSE — so the
 * `;` or newline just before it CONTINUES the statement and is not a separator.
 *
 * S494: the block-body splitter below broke a braceless `if (c) @r = "T"; else
 * @r = "F"` at that `;`, then re-joined the pieces with `"; "` — emitting
 * `…_scrml_reactive_set("r", "T");; else …`, which does not parse
 * (E-CODEGEN-INVALID-LOGIC, no artifact). `else` can never BEGIN a statement, so
 * recognising it is unambiguous; `while` is not handled for exactly the opposite
 * reason (`x = 1; while (c) { … }` really is two statements).
 */
function _elseClauseFollows(content: string, from: number): boolean {
  let k = from;
  while (k < content.length && /\s/.test(content[k])) k++;
  return content.startsWith("else", k) && !/[A-Za-z0-9_$]/.test(content[k + 4] ?? "");
}

/**
 * Rewrite the text content of a match arm block body `{ ... }`.
 *
 * Match arm blocks are raw text (not structured AST nodes), so reactive
 * assignments `@name = expr` must be rewritten here before rewriteExpr
 * processes `@name` as a getter call.
 *
 * When `machineBindings` is provided, machine-bound reactive assignments
 * are wrapped with `emitTransitionGuard` instead of a plain `_scrml_reactive_set`.
 * This enforces §51 state machine transition rules at runtime.
 *
 * When `engineCtx` is provided (Bug #6, s83-a7), engine-bound (`<engine>`-form)
 * direct assignments route through `emitEngineWriteGuard` — the canonical
 * write-guard path that threads `rule=` enforcement (§51.0.F), `<onTransition>`
 * hook firing (§51.0.H), `internal:rule=` distinct path (§51.0.O), history-cell
 * capture (§51.0.N), and the `.Variant.history` restore-form flag (§51.0.Q.1).
 * Additionally, `engineCtx.exprCtxExtras` is threaded into every `emitExprField`
 * call so `.advance(.X)` calls inside the body dispatch to `_scrml_engine_advance`
 * via the C13 detection arm in `emit-expr.ts:emitCall`.
 *
 * Engine binding wins over machine binding when both are present for the same
 * name (engines are the canonical surface; machines are the deprecated legacy).
 */
export function rewriteBlockBody(
  content: string,
  machineBindings?: Map<string, MachineBindingInfo> | null,
  engineCtx?: EngineRewriteCtx | null,
  // inline-sql-in-branch-cps (2026-06-01): emit-mode for nested `@cell` reads.
  // When "server" (a match arm lowered inside a server batch — see
  // emitMatchExpr / emit-server.ts CPS stub path), `@cell` references resolve
  // to `_scrml_body["cell"]` (the marshalled request payload) rather than the
  // client-only `_scrml_reactive_get("cell")`. Defaults to "client" so every
  // existing caller (event wiring, variant guards) is unaffected.
  mode: "client" | "server" = "client",
  // g-when-handler-multistatement-body-loses-ast-path-lowerings (S374) — OPT-IN
  // AST-path lowering. When a caller passes a full `EmitExprContext` here, each
  // statement's expression is parsed to an ExprNode and lowered via
  // `emitExprField(node, …, astExprCtx)` — the AST path — so `emitMember`'s
  // interceptions (`@m.insert`→`_scrml_map_insert`, `@s.add`, `<#req>` refs,
  // `?{}` SQL, synth-cell reads) fire. The default STRING fallback
  // (`rewriteExprWithDerived`) does NOT do member interception, so a
  // when-handler body routed through this fn used to mis-lower those forms
  // (regression introduced by #693/#695, which moved when-handler bodies onto
  // this path). Absent → byte-identical to the prior behaviour for every
  // existing caller (event wiring, match arms, each-handlers, variant guards).
  // Gated to CLIENT mode: the real class (when-effect / when-worker) is
  // client-side; server-boundary bodies keep the existing rewriteServerExpr
  // path unchanged (no new server emission).
  astExprCtx?: EmitExprContext | null,
): string {
  // C5 (R27): split block-body statements on top-level `;` / newline, but the
  // scanner MUST be STRING-LITERAL-AWARE — a `;` (or `\n`) INSIDE a `"..."` /
  // `'...'` / `` `...` `` span is part of the string value, NOT a statement
  // separator. Previously the splitter tracked only brace/paren/bracket depth,
  // so `@msg = "write failed; rolled back"` split mid-string into
  // `_scrml_reactive_set("msg", "write failed)` + orphaned `rolled back";`
  // (invalid JS at compile-exit-0). Backslash escapes inside quoted strings are
  // skipped; template literals (`` ` ``) are treated as opaque spans (any
  // `${...}` interpolation inside is rare in arm bodies and a top-level `;`
  // inside it is still string content, not a statement boundary).
  const stmts: string[] = [];
  let current = "";
  let depth = 0;
  let strQuote: string | null = null; // active string delimiter: '"' | "'" | "`"
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (strQuote !== null) {
      // Inside a string literal — copy verbatim, honoring backslash escapes.
      if (ch === "\\") {
        current += ch;
        if (i + 1 < content.length) { current += content[i + 1]; i++; }
        continue;
      }
      if (ch === strQuote) strQuote = null;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { strQuote = ch; current += ch; continue; }
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    else if ((ch === ";" || ch === "\n") && depth === 0 && !_elseClauseFollows(content, i + 1)) {
      const s = current.trim();
      if (s) stmts.push(s);
      current = "";
      continue;
    }
    current += ch;
  }
  const last = current.trim();
  if (last) stmts.push(last);

  if (stmts.length === 0) return "";

  // Bug #6 (s83-a7) — build a fresh EmitExprContext for every emitExprField
  // call inside this body so `.advance(.X)` lowering reaches the C13 dispatch
  // path. When engineCtx.exprCtxExtras is null/undefined, the spread is a
  // no-op and we get the same behaviour as the original `{ mode: "client" }`.
  const exprCtx: EmitExprContext = {
    mode,
    ...(engineCtx?.exprCtxExtras ?? {}),
  };

  // g-when-handler-multistatement-body-loses-ast-path-lowerings (S374) — lower a
  // raw expression string via the best available path. When `astExprCtx` is
  // present AND we are in client mode, parse the string to an ExprNode and route
  // it through the AST path (`emitExpr` via `emitExprField`) so member
  // interception fires; if the string is not a single parseable expression (a
  // control statement, or a shape `shouldSkipExprParse` rejects), the parser
  // returns an escape-hatch node and we fall back to the STRING path — with the
  // full ctx, so `derivedNames` / `synthCellKeys` still apply. Absent → the
  // original string-only behaviour.
  // Gate on the function's OWN `mode` param (the authoritative client/server
  // boundary), not `astExprCtx.mode` — one source of truth (S374 review #3).
  const useAstPath = astExprCtx != null && mode !== "server";
  // Resolve the expression parser ONCE per call, not once per statement (#5).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const _astParse = useAstPath
    ? (require("../ast-builder.js") as {
        safeParseExprToNodeGlobal: (
          expr: string,
          filePath: string,
          startOffset: number,
          errors?: unknown,
        ) => { kind?: string; span?: { end?: number } } | undefined;
      }).safeParseExprToNodeGlobal
    : null;
  const lowerExpr = (raw: string): string => {
    if (useAstPath && _astParse) {
      const node = _astParse(raw, "<when-handler-body>", 0, undefined);
      // Take the AST path ONLY when the parse produced a real node that consumed
      // the WHOLE statement (S374 review #2). A partial parse — two juxtaposed
      // expressions on one line, e.g. `foo(1) bar(2)` — parses just the leading
      // expression; `emitExprField(node, raw)` ignores `raw` when a node is
      // present, so the trailing tokens would be SILENTLY DROPPED — the exact
      // silent-statement-drop class this arc closes. Escape-hatch (a control
      // statement / a `shouldSkipExprParse` shape) AND under-consumption both
      // fall back to the STRING path, which emits the full text verbatim (with
      // the full ctx, so `derivedNames` / `synthCellKeys` still apply).
      if (
        node &&
        node.kind !== "escape-hatch" &&
        typeof node.span?.end === "number" &&
        raw.slice(node.span.end).trim() === ""
      ) {
        return emitExprField(node as Parameters<typeof emitExprField>[0], raw, astExprCtx as EmitExprContext);
      }
      return emitExprField(null, raw, astExprCtx as EmitExprContext);
    }
    return emitExprField(null, raw, exprCtx);
  };

  const results: string[] = [];
  for (const stmt of stmts) {
    const reactiveAssignMatch = stmt.match(/^@([A-Za-z_$][A-Za-z0-9_$]*)\s*=(?!=)\s*([\s\S]+)$/);
    if (reactiveAssignMatch) {
      const name = reactiveAssignMatch[1];
      const rawRhs = reactiveAssignMatch[2].trim();
      // Bug #6 (s83-a7) — engine binding wins. Engine and machine bindings
      // cannot legally share a name (a var is either engine-bound, machine-
      // bound, or plain); when both maps are non-null we still check engine
      // first to mirror the priority used by emit-logic.ts:_emitReactiveSet.
      const engineBinding = engineCtx?.engineBindings?.get(name) ?? null;
      if (engineBinding) {
        // §51.0.N + §51.0.Q.1 (Bug #2 follow-up) — detect the `.Variant.history`
        // structured target form on the RHS. When present, strip the `.history`
        // suffix from the value expression (so the runtime value is the bare
        // variant tag) AND set isHistoryRestore=true so the runtime helper
        // arms the pending-history-restore flag for the dispatcher's
        // composite-arm postMountJs to consume.
        const hist = detectHistoryFormFromString(rawRhs);
        // Route through lowerExpr so an engine-bound `@cell = @m.insert(...)` gets
        // the same AST-path member interception as the plain branch when a caller
        // supplies astExprCtx (S374 review #4). For every existing caller (which
        // passes no astExprCtx) this is byte-identical to the prior string path.
        const valueExpr = lowerExpr(hist.strippedRhs);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { emitEngineWriteGuard } = require("./emit-engine.ts") as {
          emitEngineWriteGuard: (
            binding: import("./emit-engine.ts").EngineBindingInfo,
            newValueExpr: string,
            isHistoryRestore?: boolean,
          ) => string[];
        };
        results.push(emitEngineWriteGuard(engineBinding, valueExpr, hist.isHistoryForm).join("\n"));
        continue;
      }
      const valueExpr = lowerExpr(rawRhs);
      const binding = machineBindings?.get(name) ?? null;
      if (binding) {
        // §51.5: Emit transition guard instead of plain reactive_set for machine-bound vars
        const guardLines = emitTransitionGuard(
          name,
          valueExpr,
          binding.tableName,
          binding.engineName,
          binding.rules,
          binding.auditTarget ?? null,
        );
        results.push(guardLines.join("\n"));
      } else {
        results.push(`_scrml_reactive_set("${name}", ${valueExpr})`);
      }
    } else {
      results.push(lowerExpr(stmt));
    }
  }
  return results.join("; ");
}

/**
 * Bug 1.7 inline-arm (S88 v0.3) — detect a `@<name> = <expr>` shape at the
 * head of a match-arm result string AND check whether `<name>` is engine-bound.
 * When detected, returns the parsed binding + the precomputed
 * `emitEngineWriteGuard` lines so the caller can splice them into the arm
 * emission directly (replacing the bare `_scrml_reactive_set` that
 * `emitExprField → emit-expr.ts:emitAssign` would have emitted).
 *
 * Why a separate helper (vs upgrading `emitAssign`):
 *   - `emitEngineWriteGuard` returns an array of statements (multi-line for
 *     hookless engines too: a comment + the call). `emitAssign` returns a single
 *     expression string and is composed inside `emitExpr` which expects an
 *     expression — no place to splice multi-line statement output cleanly.
 *   - The match-arm-result emission path is statement-level (the IIFE
 *     `return` wraps it), so we have a natural splicing site.
 *   - Mirrors the same precedent shape used by `rewriteBlockBody`'s
 *     reactive-assign branch (lines 1189-1217 — `^@<name>\s*=...` regex →
 *     `engineBindings?.get(name)` → `emitEngineWriteGuard`).
 *
 * Mirrors `detectHistoryFormFromString` for the `.Variant.history` restore-form
 * RHS (so inline-arm engine writes targeting a history form work the same way
 * as block-arm + non-match-arm sites).
 *
 * Returns null when the arm result is NOT a `@<name> = ...` shape OR when
 * `<name>` is not engine-bound. The caller falls through to the standard
 * `emitExprField`-based emission in those cases.
 */
function detectInlineEngineWrite(
  armResult: string,
  engineBindings: Map<string, import("./emit-engine.ts").EngineBindingInfo>,
): { binding: import("./emit-engine.ts").EngineBindingInfo; guardLines: string[] } | null {
  // Permit only the assignment-form prefix; compound `@x += y` etc. are out of
  // scope (engine vars are `.Variant`-typed; arithmetic compound-assign isn't
  // a meaningful engine operation). Mirror rewriteBlockBody:1189 regex.
  const m = armResult.match(/^@([A-Za-z_$][A-Za-z0-9_$]*)\s*=(?!=)\s*([\s\S]+)$/);
  if (!m) return null;
  const name = m[1];
  const rawRhs = m[2].trim();
  const binding = engineBindings.get(name);
  if (!binding) return null;
  // §51.0.N + §51.0.Q.1 — strip the `.Variant.history` suffix when present;
  // pass `isHistoryRestore=true` to the guard emitter.
  const hist = detectHistoryFormFromString(rawRhs);
  // Build a fresh EmitExprContext for the RHS so `.advance()` / engine refs
  // inside it route via the C13 detection arm. (No engine-write recursion: an
  // engine write inside an engine write's RHS isn't a meaningful shape.)
  const exprCtx: EmitExprContext = { mode: "client" };
  const valueExpr = emitExprField(null, hist.strippedRhs, exprCtx);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { emitEngineWriteGuard } = require("./emit-engine.ts") as {
    emitEngineWriteGuard: (
      binding: import("./emit-engine.ts").EngineBindingInfo,
      newValueExpr: string,
      isHistoryRestore?: boolean,
    ) => string[];
  };
  const guardLines = emitEngineWriteGuard(binding, valueExpr, hist.isHistoryForm);
  return { binding, guardLines };
}

/**
 * Emit a match expression compiled to a JS if/else IIFE.
 *
 * `opts` is an opaque pass-through used by emitLogicBody for the structured
 * (match-arm-block) path. Thread it from the caller so engineBindings /
 * machineBindings / declaredNames / boundary survive INTO arm bodies — without
 * it, an `@engineCell = .X` write inside `match v { .V => { @engineCell = ... } }`
 * routes to bare `_scrml_reactive_set` instead of `_scrml_engine_direct_set`,
 * silently bypassing the rule= contract guard. (Bug 1 follow-on, S88.)
 *
 * Bug 1.7 inline-arm follow-on (S88, v0.3 dispatch):
 * Inline-arm results (`. Variant => @engineCell = .X`) flow through
 * `emitExprField` and historically emitted bare `_scrml_reactive_set` (because
 * `emit-expr.ts:emitAssign` is engine-routing-naïve). We now read
 * `opts.engineBindings` + the engine-substrate extras and (a) build an
 * `engineCtx` for `rewriteBlockBody` (used by `{ ... }` arm-result shapes) and
 * (b) detect the `@<name> = expr` shape on inline-arm results, dispatching to
 * `emitEngineWriteGuard` when `<name>` is engine-bound. This brings inline-arm
 * bodies into structural parity with block-arm bodies for engine-write routing
 * (rule= enforcement / <onTransition> hooks / timer arm-clear / history capture
 * / Option-d self-write semantics per §51.0.F.1).
 */
/**
 * §18.19 — emit a multi-scrutinee match `match (s1, …, sN) { (p1, …, pN) :> body }`.
 *
 * Desugars to nested single-scrutinee dispatch over per-scrutinee temps: each
 * scrutinee is evaluated ONCE into a `const`, tag-normalized (`{variant,data}`
 * → its `.variant` string), then arms are tested top-to-bottom with the arm
 * condition being the conjunction of the per-position conditions. Payload
 * bindings from EVERY position are in scope across the whole arm body. A
 * whole-product `_` / `else` arm lowers to the trailing `else`. Observationally
 * identical to a hand-written nested `match s1 { .A :> match s2 { .B :> … } }`.
 */
function emitMultiScrutineeMatch(
  node: any,
  scrutineeExprs: any[],
  matchCtx: EmitExprContext,
  matchMode: "client" | "server",
  opts?: any,
): string {
  const N = scrutineeExprs.length;
  const rawScrutinees: string[] = Array.isArray(node.scrutinees) ? node.scrutinees : [];
  const valVars: string[] = [];
  const tagVars: string[] = [];
  const lines: string[] = [];
  lines.push(matchMode === "server" ? `await (async function() {` : `(function() {`);
  for (let i = 0; i < N; i++) {
    const valVar = genVar("scrut");
    const tagVar = genVar("tag");
    const exprText = emitExprField(scrutineeExprs[i], rawScrutinees[i] ?? "", matchSubjectCtx(opts, matchMode));
    lines.push(`  const ${valVar} = ${exprText};`);
    lines.push(`  const ${tagVar} = (${valVar} != null && typeof ${valVar} === "object") ? ${valVar}.variant : ${valVar};`);
    valVars.push(valVar);
    tagVars.push(tagVar);
  }

  // §18.7 / F11 — per-position TS-resolved subject enums (null = unresolved).
  const perPositionSubject: Array<SubjectVariantFields | null> = Array.isArray(node.__matchScrutineeVariants)
    ? node.__matchScrutineeVariants.map((list: any) => getMatchSubjectVariantFields({ __matchSubjectVariants: list }))
    : [];

  const body: any[] = node.body ?? [];
  let conditionIndex = 0;
  for (const child of body) {
    if (!child || typeof child !== "object") continue;
    const productPatterns: string[] | null = Array.isArray(child.productPatterns) ? child.productPatterns : null;
    const test: string = child.test ?? "";
    const isWholeWildcard = !productPatterns &&
      (test === "else" || child.isWildcard === true || test === "_");
    const resultStr: string = typeof child.result === "string" ? child.result : "";

    if (productPatterns) {
      // Per-position arm-pattern → reuse parseMatchArm by synthesizing
      // `<pattern> :> 0` (the body is discarded). Skip positions whose arity is
      // wrong (the typer already reported E-MATCH-SCRUTINEE-ARITY).
      if (productPatterns.length !== N) continue;
      const conds: string[] = [];
      const preludes: string[] = [];
      for (let i = 0; i < N; i++) {
        const posArm = parseMatchArm(`${productPatterns[i]} :> 0`);
        if (!posArm || posArm.kind === "wildcard") continue; // `_` position: no test.
        conds.push(armCondition(posArm, valVars[i], tagVars[i]));
        if (posArm.kind === "variant") {
          const prelude = emitVariantBindingPrelude(posArm, valVars[i], false, perPositionSubject[i] ?? null);
          if (prelude) preludes.push(prelude);
        }
      }
      const condition = conds.length > 0 ? conds.join(" && ") : "true";
      const prelude = preludes.join("");
      // S469 r4/r5 — a `{ … }` product-arm BLOCK body arrives parsed (a `match-arm-block`
      // whose `body` is the parser's `parseArmBraceBody` statements): emitted as a
      // structured arm, with the same leave rule as the whole-product wildcard block below.
      let bodyEmit: string;
      const productBlock: any[] | null = child.kind === "match-arm-block" && Array.isArray(child.body) ? child.body : null;
      if (productBlock) {
        const leaves = armLeaves({ kind: "wildcard", test: null, binding: null, result: "", structuredBody: productBlock });
        if (leaves && !(opts?.matchValueIsReturned === true && leaves !== "break" && leaves !== "continue")) {
          refuseLeavingValueArm(node, leaves, opts);
        }
        const inner = structuredIifeArmInner(productBlock, opts, matchCtx);
        bodyEmit = `{ ${prelude}${inner} }`;
      } else {
        bodyEmit = emitMultiArmBody(resultStr, prelude, matchCtx, opts);
      }
      const prefix = conditionIndex === 0 ? "if" : "else if";
      lines.push(`  ${prefix} (${condition}) ${bodyEmit}`);
      conditionIndex++;
    } else if (isWholeWildcard && child.kind === "match-arm-block") {
      // S468 r1 (F2) — a whole-product wildcard with a `{ … }` BLOCK body (`_ :> { … }`,
      // `else :> { … }`) is a `match-arm-block`: its body is its statements, not a
      // `result` string. It used to be emitted from the (absent) result — the block
      // was DROPPED, so the arm did nothing (a rejecting branch never ran). Emitted as
      // the single-scrutinee IIFE emits a structured arm, with the same leave rule.
      const leaves = armLeaves(matchArmBlockToMatchArm(child));
      if (leaves && !(opts?.matchValueIsReturned === true && leaves !== "break" && leaves !== "continue")) {
        refuseLeavingValueArm(node, leaves, opts);
      }
      const inner = structuredIifeArmInner(Array.isArray(child.body) ? child.body : [], opts, matchCtx);
      lines.push(`  else ${inner ? `{ ${inner} }` : `{}`}`);
    } else if (isWholeWildcard) {
      const bodyEmit = emitMultiArmBody(resultStr, "", matchCtx, opts);
      lines.push(`  else ${bodyEmit}`);
    } else {
      // Soundness guard (g-match-lowering-arm-drop F3): a body child that is
      // neither a product-pattern arm nor a whole-product wildcard is an arm this
      // lowering does not recognize. Historically such an arm was SILENTLY DROPPED
      // — a valid-but-WRONG match (the case never fires, NO diagnostic). Fail
      // CLOSED: report E-CG-003 so the compile fails with a source-anchored error
      // rather than shipping a silent hole. Empty / comment children (no
      // `expr`/`result`/`productPatterns`) are ignored as before. The primary F3
      // root (a NUMBER/boolean/negative product-slot literal) is fixed upstream at
      // ast-builder.js:matchPositionIsPatternShaped, so a well-formed literal arm
      // now arrives as `productPatterns`; this net catches any residual shape.
      const rawArm: string = typeof child.expr === "string" ? child.expr
        : typeof child.result === "string" ? child.result : "";
      if (rawArm.trim().length > 0) {
        const errChannel: CGError[] | null | undefined = opts?.errors;
        if (errChannel) {
          errChannel.push(new CGError(
            "E-CG-003",
            `E-CG-003: multi-scrutinee match arm \`${rawArm.trim().slice(0, 80)}\` could not ` +
            `be lowered — the code generator does not recognize this product-pattern arm ` +
            `shape. Each arm MUST be a parenthesized product pattern (\`(p1, …, pN) :> body\`) ` +
            `or a whole-product wildcard (\`_\` / \`else\`).`,
            (child.span ?? node?.span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as Parameters<typeof CGError>[2],
          ));
        }
      }
    }
  }

  lines.push(`})()`);

  // IIFE-header async scan — mirror the single-scrutinee path (emitMatchExpr,
  // ~:2469). An arm body may inject `await` into this otherwise-sync client IIFE:
  // a server call in a block-tail arm (the pre-existing `_awaitMatchArmServerCalls`
  // at ~:2121) OR — since the object-literal arm now also routes through that same
  // wrap — a server call inside an object arm (`(a,b) :> { rows: queryUsers() }`).
  // The header set at the top of this function is statically sync for client mode,
  // so without this scan a client multi-scrutinee match with such an arm stranded
  // an `await` in a non-async function → E-CODEGEN-INVALID-LOGIC. Read the emitted
  // bytes (not a re-derived predicate) exactly as the single-scrutinee path does:
  // any `await` in code position makes the IIFE `await (async function(){…})()`.
  // Fail-safe direction matches the sibling scan — a false positive is a needless
  // (valid) async IIFE; a false negative is a broken bundle.
  const _multiBodyHasAwait = _iifeHasOwnAwait(lines);
  lines[0] = (matchMode === "server" || _multiBodyHasAwait)
    ? `await (async function() {`
    : `(function() {`;
  return lines.join("\n");
}

/**
 * The `{ … }` interior of a STRUCTURED arm in the value IIFE (`emitMatchExpr`):
 * its statements, with the §18.5 value tail `return`ed. Shared by the
 * `structuredBody` arm path and (S465) a server block arm parsed from text in
 * `emitIifeBlockArmBody`, so the two lower identically.
 */
function structuredIifeArmInner(structuredBody: any[], opts: any, _matchCtx: EmitExprContext): string {
  let structuredInner: string;
  // g-library-fn-match-else-arm-object-literal: an object-literal block-form arm
  // (`else :> { x: 0 }`, `else :> { x }` shorthand, `else :> {}`) lowers as a
  // VALUE — parity with the inline `1 :> { x: 0 }` path (#664), which routes the
  // SAME object-vs-block classifier through emitIifeBlockArmBody. Checked BEFORE
  // emitLogicBody so an object arm skips statement emission entirely (no discarded
  // work, and no genVar side effects that would perturb the emitted differential).
  // Returns null for a genuine statement block, which then takes the §18.5 tail
  // path below unchanged.
  const _objArm = emitObjectLiteralArm(structuredBody, _matchCtx);
  if (_objArm !== null) {
    structuredInner = `return ${_awaitMatchArmServerCalls(_objArm, opts ?? {})};`;
  } else {
    const bodyLines = emitLogicBody(structuredBody, opts).filter(Boolean);
    // §18.5 — a block arm is `{ statement* expression? }` whose result is its
    // TAIL expression. This AST-node (structuredBody) path and the raw-string
    // path (emit-logic.ts `planBlockArmLift`) MUST make the same §18.5 tail
    // decision, so the value-vs-void call is DELEGATED to the ONE shared rule,
    // `_blockTailIsValueExpr` — there is no second, independent value/void
    // predicate (the repo's standing disagreeing-near-duplicate-predicate
    // hazard; a member/index-assignment tail formerly LIFTED in the raw path
    // and voided here). The node-kind gate here does only what a STRING cannot:
    // admit exactly a value-capable `bare-expr` tail (every other node kind —
    // decl / return / control-flow / `lift` / `fail` / an assignment-STATEMENT
    // node — can never be a value tail → §18.5 void) and screen the lone `~`
    // orphan (which emits nothing). For that `bare-expr`, the tail's `exprNode`
    // is stringified via `emitStringFromTree` and handed to the shared rule, so
    // its escape-hatch check and its (space-normalized) assignment-expr check
    // are the SAME rule both paths run. A value tail is `return`ed so the IIFE
    // evaluates to it; any other tail leaves the IIFE falling through →
    // `undefined` = §18.5 void. Auto-await (§13.2) via the shared
    // `_awaitMatchArmServerCalls`, mirroring the raw-string path.
    const _lastNode: any = structuredBody.length > 0
      ? structuredBody[structuredBody.length - 1] : null;
    const _tailIsBareExpr = bodyLines.length > 0
      && !!_lastNode && _lastNode.kind === "bare-expr"
      && !!_lastNode.exprNode
      && !(_lastNode.exprNode.kind === "ident" && _lastNode.exprNode.name === "~");
    // Derive the tail's source string the SAME way the sibling structuredBody
    // path (emit-logic.ts `emitMatchExprToTilde`, ~:4735) does — prefer the
    // node's retained `expr` text, else round-trip its `exprNode` through
    // `emitStringFromTree` — so both feed byte-identical input to the one
    // shared classifier.
    const _tailStr = _tailIsBareExpr
      ? (_lastNode.expr ?? (() => { try { return emitStringFromTree(_lastNode.exprNode); } catch { return ""; } })())
      : "";
    const _tailIsValue = _tailIsBareExpr && _blockTailIsValueExpr(_tailStr);
    if (_tailIsValue) {
      const _tailExpr = bodyLines[bodyLines.length - 1].trim().replace(/;+\s*$/, "");
      const _tailRhs = _awaitMatchArmServerCalls(_tailExpr, opts ?? {});
      structuredInner = [...bodyLines.slice(0, -1), `return ${_tailRhs};`].join(" ");
    } else {
      structuredInner = bodyLines.join("; ");
    }
  }
  return structuredInner;
}

/**
 * §18.5 block-arm value lift for the value-returning IIFE match paths
 * (single-scrutinee `emitMatchExpr` arm bodies + multi-scrutinee
 * `emitMultiArmBody`). A block arm is `{ statement* expression? }`: run the
 * leading statements, then `return` the tail EXPRESSION so the IIFE evaluates
 * to the arm's value. A block with no trailing value expression (all
 * statements, a decl/assignment/`lift`/`fail` tail, or empty) emits its
 * statements and falls through → the IIFE returns `undefined` = §18.5 `void`.
 *
 * The tail-vs-statement decision is NOT re-derived here — it is delegated to the
 * shared `planBlockArmLift` (emit-logic.ts), the single §18.5 classifier, so
 * this IIFE path and the local-decl path
 * (emit-logic.ts:_emitBlockArmValueFromString) cannot drift into disagreeing
 * near-duplicate predicates. The VOID / EMPTY emission is byte-identical to the
 * prior `rewriteBlockBody(inner, …)` behaviour (object-literal + empty-`{}` arms
 * unchanged); only a genuine value tail is newly lifted. Auto-await (§13.2) is
 * applied to a server-call tail via the shared `_awaitMatchArmServerCalls`,
 * mirroring the decl path; the IIFE-header async scan (below) then makes the
 * enclosing IIFE async when any `await` is present.
 *
 * `result` is the arm's raw result string INCLUDING the surrounding `{ }`.
 */
function emitIifeBlockArmBody(
  result: string,
  prelude: string,
  engineCtx: EngineRewriteCtx | null,
  matchMode: "client" | "server",
  matchCtx: EmitExprContext,
  opts: any,
): string {
  const inner = result.trim().slice(1, -1).trim();
  // Object-literal arm (`1 :> { x: 1 }`, INCLUDING the empty object `1 :> {}`) —
  // a VALUE expression, not a statement block (`_matchArmResultIsBlockBody`
  // returns false: the scrml parser resolves it to an `object` node). It MUST be
  // emitted in RETURN position, because an object literal emitted BARE (`{ x: 1 }`
  // / `{}`) is read by JS as a labeled-statement block / empty block — the IIFE
  // then falls off its end and the fn silently returns `undefined`
  // (g-library-fn-match-object-or-block-arm-body-returns-undefined; the pre-fix
  // `{ rewriteBlockBody(inner) }` emission had exactly this defect). This check
  // runs BEFORE the empty-`inner` guard below so an empty OBJECT `{}` returns `{}`
  // (parity with the decl path) rather than being intercepted as a void block.
  // Mirror the bare-value arm path (`return emitExprField(...)`, ~:2415) and the
  // decl/tilde path (emit-logic.ts:4984 — `_scrml_tilde = { x: 1 }`, expression
  // position), which already lower this shape correctly (cross-mode parity, §18).
  // `emitExprField` over the WHOLE `result` lowers the object literal (rewriting
  // any `@name` reactive get inside it) exactly as the decl RHS and value-arm
  // paths do, and the result is wrapped in `_awaitMatchArmServerCalls` — the SAME
  // auto-await (§13.2 / §19.9.3) the decl path (:4984) and the block-tail path
  // (~:2121) apply, so a server call inside the object (`{ rows: queryUsers() }`)
  // is awaited, not shipped as a bare Promise. `_awaitMatchArmServerCalls` is a
  // no-op when no server call / async scope is present. Only a genuine
  // `{ statement* expression? }` block reaches the tail-lift below.
  if (!_matchArmResultIsBlockBody(result)) {
    const objRhs = _awaitMatchArmServerCalls(emitArmValue(result, matchCtx), opts ?? {});
    return `{ ${prelude}return ${objRhs}; }`;
  }
  // S465 (SPEC §13.2) — a SERVER block arm is lowered from its parsed statements
  // through the same structured path a `structuredBody` arm takes (a §18.19
  // product arm reaches here as text; see `structureServerArm`).
  const _srvStmts = serverArmBlockStatements(result, matchMode);
  if (_srvStmts) {
    const structuredInner = structuredIifeArmInner(_srvStmts, opts ?? { boundary: "server" }, matchCtx);
    return structuredInner
      ? `{ ${prelude}${structuredInner} }`
      : (prelude ? `{ ${prelude.trimEnd()} }` : `{}`);
  }
  // Empty-inner fallthrough guard → §18.5 void. NB: an empty OBJECT `{}` / `{ }`
  // never reaches here — it is an `object` node, intercepted by the return-position
  // branch above; do NOT move this guard back before that branch or `{}` silently
  // returns undefined again (the exact regression this ordering exists to prevent).
  // With the object branch ahead of it, this is now near-unreachable: a block with
  // any content (`{ ; }`, comment-only) has non-empty `inner`, and truly-empty
  // braces are objects. It is kept as a defensive fallback for the lone residual
  // case — empty-brace input the expr parser FAILS to resolve to an object node
  // (so `_matchArmResultIsBlockBody` returns true) — which then voids, correctly.
  if (!inner) return prelude ? `{ ${prelude.trimEnd()} }` : `{}`;
  const plan = planBlockArmLift(inner);
  if (plan.tail === null) {
    // No trailing value expression → §18.5 void. Emit the block verbatim
    // (byte-identical to the pre-fix path); the IIFE falls off its end and
    // returns `undefined`.
    return `{ ${prelude}${rewriteBlockBody(inner, null, engineCtx, matchMode)} }`;
  }
  const leadCode = plan.leading
    .map((seg) => rewriteBlockBody(seg, null, engineCtx, matchMode).trim().replace(/;+\s*$/, ""))
    .filter(Boolean)
    .map((s) => `${s};`)
    .join(" ");
  const rhs = _awaitMatchArmServerCalls(emitArmValue(plan.tail, matchCtx), opts ?? {});
  return `{ ${prelude}${leadCode ? `${leadCode} ` : ""}return ${rhs}; }`;
}

/** §18.19 — emit one multi-scrutinee arm body (`{ <prelude> return <expr>; }`). */
function emitMultiArmBody(resultStr: string, prelude: string, ctx: EmitExprContext, opts?: any): string {
  const trimmed = resultStr.trim();
  // A leaving arm in this value IIFE (S462) — see `emitMatchExpr`.
  const leaves = armLeaves({ kind: "wildcard", test: null, binding: null, result: trimmed });
  if (leaves) {
    // Correct only where the match's value is what the function returns, and
    // never for `break` / `continue` (see `emitMatchExpr`).
    if (!(opts?.matchValueIsReturned === true && leaves !== "break" && leaves !== "continue")) {
      refuseLeavingValueArm(null, leaves, opts);
      return `{ ${prelude}return undefined; }`;
    }
    const leave = leaveStmtFromArmText(trimmed);
    if (leave) return `{ ${prelude}${emitLogicNode(leave, opts)} }`;
    const operand = propagateOperandOfArmText(trimmed);
    if (operand !== null) {
      const p = emitPropagateArm(operand, opts ?? {});
      return `{ ${prelude}${p.lines[0]} return ${p.value}; }`;
    }
    // A braced block that leaves: its `return` / `fail` lower in place below,
    // and inside this returned IIFE they return from the function.
  }
  const isBlockBody = trimmed.startsWith("{") && trimmed.endsWith("}");
  if (isBlockBody) {
    // §18.5 — lift the block's tail expression (was silently dropped pre-fix).
    return emitIifeBlockArmBody(trimmed, prelude, null, ctx.mode, ctx, opts);
  }
  return `{ ${prelude}return ${emitArmValue(trimmed, ctx)}; }`;
}

export function emitMatchExpr(node: any, opts?: any): string {
  // Bug 1.7 inline-arm (S88 v0.3) — build an engineCtx from `opts` so the
  // inline-arm result path can dispatch @engineCell writes through the
  // canonical write-guard. `opts` may be undefined (legacy call-sites that
  // don't carry engine context — those have no @engine writes by definition).
  const engineBindings: Map<string, import("./emit-engine.ts").EngineBindingInfo> | null =
    opts?.engineBindings ?? null;
  const engineCtx: EngineRewriteCtx | null = (engineBindings || opts?.engineVarNames) ? {
    engineBindings,
    exprCtxExtras: {
      engineVarNames: opts?.engineVarNames ?? null,
      enginesWithHooks: opts?.enginesWithHooks ?? null,
      enginesWithOnTimeout: opts?.enginesWithOnTimeout ?? null,
      enginesWithIdleWatchdog: opts?.enginesWithIdleWatchdog ?? null,
      enginesWithInternalRules: opts?.enginesWithInternalRules ?? null,
      enginesWithHistory: opts?.enginesWithHistory ?? null,
      // §51.0.S (S155 batch 3) — forward the message-plane routing inputs.
      enginesWithMessageArms: opts?.enginesWithMessageArms ?? null,
      engineMessageVariants: opts?.engineMessageVariants ?? null,
      // §51.0.F (Option A) — forward engine binding-info into nested
      // expression contexts so `@engineCell = .X` writes appearing inside
      // arm-result expressions / event-handler bodies route through
      // `emit-expr.ts:emitAssign`'s engine-routing dispatch.
      engineBindings,
    },
  } : null;
  // Enrich the EmitExprContext used to lower arm results so `.advance(.X)`
  // calls inside inline-arm RHS reach the C13 detection arm in emit-expr.ts.
  // inline-sql-in-branch-cps (2026-06-01): when this match-stmt is being
  // emitted INSIDE a server batch (CPS body-split — emit-server.ts stub path),
  // `opts.boundary === "server"`. In that mode arm-body `@cell` reads must
  // resolve to the marshalled request payload `_scrml_body["cell"]`, and a
  // nested `?{}` lowers to `await _scrml_sql...`, which requires the wrapping
  // IIFE to be `async` + `await`ed (the enclosing server handler IIFE is async).
  const _matchMode: "client" | "server" = opts?.boundary === "server" ? "server" : "client";
  const _matchCtx: EmitExprContext = {
    mode: _matchMode,
    // S469 (g-server-return-match-failable-subject-unawaited-s469) — an arm VALUE that calls an
    // async function is awaited like any expression of the body (`return match k { "a" :> isOk(p)
    // ? "LOGGED IN" : "rejected" }` tested a pending Promise — always truthy). The IIFE header
    // follows the emitted body (`_iifeHasOwnAwait`), so an awaited arm makes it async.
    ...matchArmAsyncFacts(opts),
    // S462 (§19.9.9.7) — a CPS "cells" server batch records each cell write.
    ...(_matchMode === "server" && (opts as any)?.serverCellWrites ? { serverCellWrites: true } : {}),
    ...(engineCtx?.exprCtxExtras ?? {}),
    // S454 — a `?{}` scrutinee / `!{}` in an arm lowers with the statement options.
    ...(opts ? { logicOpts: opts } : {}),
  };

  // §18.19 — multi-scrutinee match: desugar to nested single-scrutinee dispatch
  // over per-scrutinee temps (observationally identical to a hand-written nested
  // match). Detected by the `scrutinees` list / `subjects` ExprNodes the parser
  // attaches. No new runtime.
  const _scrutineeExprs: any[] | null =
    Array.isArray(node.scrutineeExprs) && node.scrutineeExprs.length >= 2 ? node.scrutineeExprs
    : (Array.isArray(node.subjects) && node.subjects.length >= 2 ? node.subjects : null);
  if (_scrutineeExprs) {
    return emitMultiScrutineeMatch(node, _scrutineeExprs, _matchCtx, _matchMode, opts);
  }

  // S469 — the subject is lowered in the one match-subject context (async facts included).
  const _subjectCtx = matchSubjectCtx(opts, _matchMode);
  const headerRaw = emitExprField(node.headerExpr, (node.header ?? "").trim(), _subjectCtx);

  const tmpVar = genVar("match");

  const arms = collectMatchArms(node.body ?? [], opts);

  if (arms.length === 0) {
    return emitNoLowerableArms(node, opts);
  }

  // S22 §1a slice 2: decide whether this match needs the tagged-object normalization.
  // §19.7 — a match over a failable result ALWAYS needs the discriminator (the
  // success value is bare, so the `::Ok` arm can only be recognized via the
  // `__scrml_error`-sentinel tag).
  const subjectVariants = getMatchSubjectVariantFields(node);
  const failableMatch = isFailableOkMatch(arms, subjectVariants, isMatchSubjectFailable(node))
    || isSqlFailableMatch(node.headerExpr, arms);
  const needsTagNormalization = failableMatch || hasPayloadBindingOrTaggedVariant(arms, subjectVariants);
  const tagVar = needsTagNormalization ? genVar("tag") : tmpVar;
  // §19.8.3 — a `match` on a `?{}` query's result IS its handler: a query that
  // fails to run must reach the arms as a SqlError variant, not throw past them.
  const _handlesSql = matchScrutineeHandlesSql(node.headerExpr, failableMatch, _matchMode);
  const header = _handlesSql ? emitSqlQueryShape(sqlQueryExprShape(node.headerExpr)!, _subjectCtx, true) : headerRaw;
  // The arms' error type is SqlError (released before this function returns).
  if (_handlesSql) enterSqlErrorSchema();

  // S469 (g-server-return-match-failable-subject-unawaited-s469) — an arm VALUE that calls a
  // server function is awaited, as the declaration lowering's arms are (emit-logic.ts
  // `_awaitMatchArmServerCalls`, the same pass): a client arm value is lowered from text, so
  // `return match k { "a" :> isOk(p) ? "LOGGED IN" : "rejected" }` tested the pending Promise
  // (always truthy) — and the body-level injector does not enter this IIFE. The await is legal:
  // the pass fires only in an async body, and the IIFE header follows its emitted body.
  const _armAwaitOpts = opts?.enclosingExprCtx?.logicOpts ?? opts;
  const _valueArm = (text: string): string => {
    // S469 r2 (HIGH 3) — an arm whose value is itself a `match` is lowered STRUCTURALLY, so its
    // subject goes through the one subject context (`matchSubjectCtx`) like any match: as text
    // (the client's `emitArmValue` path) `else :> match check(p) { … }` emitted the server call
    // unawaited inside a sync IIFE — the Promise read as `.Ok` and a denied input logged in.
    const nested = nestedMatchFromArmText(text);
    if (nested) return emitMatchExpr(nested, opts);
    const v = emitTypedArmResultCtor(text, node, _matchCtx) ?? emitArmValue(text, _matchCtx);
    return _armAwaitOpts && typeof _armAwaitOpts === "object" && !("mode" in _armAwaitOpts)
      ? _awaitMatchArmServerCalls(v, _armAwaitOpts)
      : v;
  };

  const iifeLines: string[] = [];
  // inline-sql-in-branch-cps (2026-06-01): a server-batch match-stmt may emit
  // `await` (nested `?{}` SQL) in its arm bodies; the IIFE must therefore be
  // `async` and `await`ed. The enclosing server-handler IIFE is itself async,
  // so an awaited inner async IIFE is well-formed. Client mode keeps the plain
  // synchronous IIFE (no `await` ever appears in client arm bodies).
  // U1 FIX ROUND (F1) — the header is decided AFTER the arm bodies are emitted;
  // this is a placeholder, overwritten below. See the block at the `})()` close.
  iifeLines.push(`/*__scrml_match_iife_header__*/`);
  iifeLines.push(`  const ${tmpVar} = ${header};`);
  if (needsTagNormalization) {
    iifeLines.push(`  ${emitMatchTagDiscriminator(tmpVar, tagVar, failableMatch)}`);
  }

  let conditionIndex = 0;
  for (const arm of arms) {
    // Pre-compute payload binding statements (applies to variant arms only).
    // §19.7.3 — the failable-match `::Ok(v)` arm binds `v` to the whole bare
    // success value (not `tmpVar.data.field`).
    const bindingPrelude = arm.kind === "variant"
      ? emitVariantBindingPrelude(arm, tmpVar, failableMatch && arm.test === "Ok", subjectVariants, failableMatch)
      : "";

    // A LEAVING arm in this value IIFE (S462). An exit here leaves only the arm's
    // function, never the enclosing one or its loop. It is correct only when the
    // match's value is itself what the enclosing function returns (`return
    // match …`, a `fn` tail — `opts.matchValueIsReturned`) and the exit is a
    // `return` / `fail` / `?`: then the arm's returned value IS the function's.
    // Anywhere else the exit would be swallowed — the arm's `return x` would
    // become the match's VALUE (g-stmt-match-block-return-falls-through, value
    // position) — so it is refused loudly rather than miscompiled.
    {
      const leaves = armLeaves(arm);
      if (leaves && !(opts?.matchValueIsReturned === true && leaves !== "break" && leaves !== "continue")) {
        refuseLeavingValueArm(node, leaves, opts);
      }
    }

    // Structured body: emit each statement via emitLogicNode (handles lift-expr, etc.)
    // This path is taken for match-arm-block nodes parsed by the AST builder.
    // Bug 1 fix-C (S88 dispatch — 14-mario engine writes): thread `opts` so
    // engine/machine bindings + declaredNames + boundary reach _emitReactiveSet
    // in the arm body. Without this, `@engineCell = .X` inside an arm emits
    // bare `_scrml_reactive_set` and bypasses the rule= contract guard +
    // engine timer/history bookkeeping.
    if (arm.structuredBody) {
      const structuredInner = structuredIifeArmInner(arm.structuredBody, opts, _matchCtx);
      const structuredEmit = structuredInner
        ? `{ ${bindingPrelude}${structuredInner} }`
        : (bindingPrelude ? `{ ${bindingPrelude.trimEnd()} }` : `{}`);
      if (arm.kind === "wildcard") {
        if (arm.binding) {
          iifeLines.push(`  else { const ${arm.binding} = ${tmpVar}; ${structuredEmit} }`);
        } else {
          iifeLines.push(`  else ${structuredEmit}`);
        }
      } else {
        const prefix = conditionIndex === 0 ? "if" : "else if";
        const condition = armCondition(arm, tmpVar, tagVar);
        iifeLines.push(`  ${prefix} (${condition}) ${structuredEmit}`);
        conditionIndex++;
      }
      continue;
    }
    // Detect block-bodied arm results: `{ statements... }`.
    // Block bodies contain statements (reactive assignments, lift calls) — they must NOT
    // be passed to rewriteExpr directly or @name becomes _scrml_reactive_get("name")
    // on the left side of =. Route through rewriteBlockBody instead.
    //
    // Bug 1.7 inline-arm (S88 v0.3) — thread engineCtx so `{ @engineCell = .X }`
    // braced-statement arm bodies route through emitEngineWriteGuard (mirrors
    // the C13 routing already in place for non-match-arm body usage).
    const isBlockBody = arm.result.trimStart().startsWith("{") && arm.result.trimEnd().endsWith("}");
    // Bug 1.7 inline-arm (S88 v0.3) — for the inline-arm (`. V => @e = .X`)
    // shape, detect engine-write at the result level. When detected, swap the
    // standard `return _scrml_reactive_set(...)` emission for a brace-wrapped
    // emission of the canonical `_scrml_engine_direct_set(...)` guard lines.
    // The IIFE return value isn't consumed for assignment-statement arm bodies
    // (the outer `match-stmt` discards it), so dropping `return` is safe.
    const inlineEngineWrite = !isBlockBody && engineBindings
      ? detectInlineEngineWrite(arm.result, engineBindings)
      : null;
    // errarm-refail (§19.5.2 / §19.3): a bare re-`fail` value-arm lowers via the
    // shared `fail-expr` emitter (emit-logic.ts case "fail-expr") to
    // `return { __scrml_error, … };`. The match-expr's IIFE returns that
    // envelope as its value; since `fail` is valid only inside a `!` function
    // (NS-1) and the canonical adopter shape is `const v = match …; return v`,
    // the enclosing function returns the error envelope — the §19.5.2 semantics.
    let failArmEmit = arm.failExpr
      ? `{ ${bindingPrelude}${emitLogicNode(arm.failExpr, _matchMode === "server" ? { boundary: "server" } : { boundary: "client" })} }`
      : null;
    // §19.5 — a propagation `expr?` arm body (dpa-068 D4). In this IIFE an early
    // `return` leaves only the arm, so the error can propagate only when the
    // match's VALUE is itself what the function returns (`return match …`, a
    // `fn` tail — `opts.matchValueIsReturned`): there, returning the call's
    // result — success value or error — from the IIFE is exactly §19.5.2. In any
    // other value position (an argument, an operand, an interpolation) the error
    // would silently become the match's value, so the arm is refused loudly.
    if (!failArmEmit && arm.propagateOperand) {
      const p = emitPropagateArm(arm.propagateOperand, opts ?? (_matchMode === "server" ? { boundary: "server" } : {}));
      // (Outside a returned position the arm was refused above.)
      failArmEmit = `{ ${bindingPrelude}${p.lines[0]} return ${p.value}; }`;
    }
    const emitResult = failArmEmit
      ? failArmEmit
      : isBlockBody
      ? emitIifeBlockArmBody(arm.result, bindingPrelude, engineCtx, _matchMode, _matchCtx, opts)
      : inlineEngineWrite
        ? `{ ${bindingPrelude}${inlineEngineWrite.guardLines.join("\n")} }`
        : (bindingPrelude
            ? `{ ${bindingPrelude}return ${_valueArm(arm.result)}; }`
            : `return ${_valueArm(arm.result)};`);

    if (arm.kind === "wildcard") {
      if (arm.binding) {
        // §42 presence arm: (x) => expr — bind x to the matched value
        if (isBlockBody || inlineEngineWrite || failArmEmit) {
          // `emitResult` already wraps the body in braces (the engine-write /
          // block-body / errarm-refail re-`fail` cases).
          iifeLines.push(`  else { const ${arm.binding} = ${tmpVar}; ${emitResult} }`);
        } else {
          iifeLines.push(`  else { const ${arm.binding} = ${tmpVar}; return ${_valueArm(arm.result)}; }`);
        }
      } else {
        iifeLines.push(`  else ${emitResult}`);
      }
    } else {
      const prefix = conditionIndex === 0 ? "if" : "else if";
      const condition = armCondition(arm, tmpVar, tagVar);
      iifeLines.push(`  ${prefix} (${condition}) ${emitResult}`);
      conditionIndex++;
    }
  }
  // S454 fix round (F1) — FAIL CLOSED: a match on a `?{}` with no catch-all re-raises
  // a failure none of its arms names, rather than evaluating to `undefined`.
  if (_handlesSql && conditionIndex > 0 && !arms.some((a) => a.kind === "wildcard")) {
    iifeLines.push(`  else if (${tagVar} !== "Ok") { ${unhandledFailureThrow(tmpVar)} }`);
  }

  iifeLines.push(`})()`);

  // U1 FIX ROUND (F1) — CHOOSE THE IIFE HEADER FROM THE EMITTED BODY.
  //
  // The client match lowered to a SYNC IIFE unconditionally, and `:2250` hands the
  // arm body the enclosing function's FULL `opts`. Once U1 threaded `serverFnNames`
  // + `clientAsyncBody` into a client fn body, an arm body could emit `await` INTO
  // that sync host — `E-CODEGEN-INVALID-LOGIC`, and under `--no-validate-emit` a
  // whole-bundle SyntaxError. The comment at `_asyncAwaitBodyOpts` (:377-378) had
  // already fenced the older injector off this exact path; U1 re-opened the door,
  // so the door is now fixed rather than fenced again.
  //
  // WHY THE DECISION IS MADE OFF THE EMITTED OUTPUT, not a re-derived predicate:
  // the same discipline the crossmodule-async-in-markup fix uses (#391). The arm
  // body is emitted by `emitLogicBody`, whose await decisions depend on ctx state
  // this function does not model; any predicate re-derived here could disagree
  // with what was actually emitted, and a disagreement in the unsafe direction is
  // a build break. Reading the real bytes cannot disagree with itself.
  //
  // FAIL-SAFE DIRECTION: a false POSITIVE makes the IIFE `await (async …)()`
  // needlessly — still valid JS, and it sequences a body that genuinely awaits.
  // A false NEGATIVE is a stranded `await` = broken bundle. So the scan
  // deliberately errs toward async (any `await` token in code position counts,
  // including one already inside a nested async fn).
  //
  // An `await` in a client arm body implies U1's branch fired, which requires
  // `clientAsyncBody === true`, which means the ENCLOSING function carries
  // `async` — so the outer `await` on the IIFE is legal. A match inside a SYNC
  // callback never reaches here: `emitLambda` sets `peerAwaitable = false`, so
  // `emitCall` emits bare and the body has no `await` → the IIFE stays sync and
  // emission is byte-identical to pre-U1.
  const _bodyHasAwait = _iifeHasOwnAwait(iifeLines);
  iifeLines[0] = (_matchMode === "server" || _bodyHasAwait)
    ? `await (async function() {`
    : `(function() {`;
  if (_handlesSql) exitSqlErrorSchema();
  return iifeLines.join("\n");
}

/**
 * Emit a STATEMENT-position `match` (its value, if any, is discarded) INLINE —
 * as the arm dispatch itself (`const tmp = subject; if (…) { … } else if …`),
 * with no function boundary around the arms.
 *
 * Why not the IIFE `emitMatchExpr` uses: an arm body is a block of statements
 * that run in the ENCLOSING function, so a `return` / `fail` in an arm leaves
 * that function and a `break` / `continue` targets the enclosing loop.
 * §19.3.3: "`fail` SHALL be valid inside any control flow construct (if/else,
 * for, match) within a `!` function body. The `fail` returns from the function,
 * not from the control flow construct." §19.4.3 counts an arm that ends in
 * `return` / `fail` (or a `break` / `continue` to an enclosing loop) as LEAVING.
 * Inside an IIFE those exits left only the arm: a `{ return }` arm let the
 * statements after the `match` run, a `{ fail … }` arm's error was dropped,
 * and a `{ continue }` arm was a JS syntax error
 * (g-stmt-match-block-return-falls-through, dpa-068 D2/D3).
 *
 * The VALUE-position lowerings are unchanged: `emitMatchExpr` (an argument, a
 * `return match`, a `fn` tail, an interpolation) and `emitMatchExprDecl`
 * (`let v = match …`, already inline). Arm dispatch — conditions, tag
 * normalization, payload preludes, the §19.8.3 `?{}` fail-closed tail — is the
 * same code `emitMatchExpr` uses; only the arm BODY differs (a statement list,
 * not a `return <value>`).
 */
export function emitMatchStmt(node: any, opts?: any): string {
  return emitMatchInline(node, opts);
}

/**
 * §18.19 — a DECL-position multi-scrutinee match (`let v = match (a, b) { … }`),
 * inline like its single-scrutinee sibling `emitMatchExprDecl`: each arm assigns
 * the result var given by `armBody`, and a `return` / `fail` / `break` /
 * `continue` in an arm leaves the enclosing function or loop. It went through
 * the value IIFE, where `(.A, .A) :> { return 1 }` returned 1 AS THE VALUE and
 * the function kept going (the decl-position sibling of
 * g-stmt-match-block-return-falls-through, measured S462 against bun:sqlite).
 */
export function emitMultiScrutineeMatchInline(node: any, opts: any, armBody: (resultStr: string, structuredBody?: any[] | null) => string[]): string {
  return emitMatchInline(node, opts, armBody);
}

function emitMatchInline(node: any, opts?: any, multiArmBody?: (resultStr: string, structuredBody?: any[] | null) => string[]): string {
  const engineBindings: Map<string, import("./emit-engine.ts").EngineBindingInfo> | null =
    opts?.engineBindings ?? null;
  const engineCtx: EngineRewriteCtx | null = (engineBindings || opts?.engineVarNames) ? {
    engineBindings,
    exprCtxExtras: {
      engineVarNames: opts?.engineVarNames ?? null,
      enginesWithHooks: opts?.enginesWithHooks ?? null,
      enginesWithOnTimeout: opts?.enginesWithOnTimeout ?? null,
      enginesWithIdleWatchdog: opts?.enginesWithIdleWatchdog ?? null,
      enginesWithInternalRules: opts?.enginesWithInternalRules ?? null,
      enginesWithHistory: opts?.enginesWithHistory ?? null,
      enginesWithMessageArms: opts?.enginesWithMessageArms ?? null,
      engineMessageVariants: opts?.engineMessageVariants ?? null,
      engineBindings,
    },
  } : null;
  const _matchMode: "client" | "server" = opts?.boundary === "server" ? "server" : "client";
  const _matchCtx: EmitExprContext = {
    mode: _matchMode,
    // S469 (g-server-statement-match-failable-subject-unawaited-s468) — the async facts travel
    // with the header, as on the `if` hop (`_ifExprCtx`): without them a statement `match
    // check(p) { … }` in a server function emitted `const _scrml_match_N = check(p);` with no
    // `await`, so the Promise read as `.Ok` and a wrong password logged in (200 LOGGED IN).
    // The arm bodies keep these facts (`matchArmAsyncFacts`, shared with the value IIFE); the
    // SUBJECT is lowered in `matchSubjectCtx` (S469, g-server-return-match-failable-subject-
    // unawaited-s469), the one context every lowering shares.
    ...matchArmAsyncFacts(opts),
    // S462 (§19.9.9.7) — a CPS "cells" server batch records each cell write.
    ...(_matchMode === "server" && (opts as any)?.serverCellWrites ? { serverCellWrites: true } : {}),
    ...(engineCtx?.exprCtxExtras ?? {}),
    ...(opts ? { logicOpts: opts } : {}),
  };

  const _scrutineeExprs: any[] | null =
    Array.isArray(node.scrutineeExprs) && node.scrutineeExprs.length >= 2 ? node.scrutineeExprs
    : (Array.isArray(node.subjects) && node.subjects.length >= 2 ? node.subjects : null);
  if (_scrutineeExprs) {
    return emitMultiScrutineeMatchStmt(node, _scrutineeExprs, _matchCtx, engineCtx, _matchMode, opts, multiArmBody);
  }

  const _subjectCtx = matchSubjectCtx(opts, _matchMode);
  const headerRaw = emitExprField(node.headerExpr, (node.header ?? "").trim(), _subjectCtx);
  const tmpVar = genVar("match");
  const arms = collectMatchArms(node.body ?? [], opts);
  if (arms.length === 0) {
    return `${emitNoLowerableArms(node, opts)};`;
  }

  const subjectVariants = getMatchSubjectVariantFields(node);
  const failableMatch = isFailableOkMatch(arms, subjectVariants, isMatchSubjectFailable(node))
    || isSqlFailableMatch(node.headerExpr, arms);
  const needsTagNormalization = failableMatch || hasPayloadBindingOrTaggedVariant(arms, subjectVariants);
  const tagVar = needsTagNormalization ? genVar("tag") : tmpVar;
  const _handlesSql = matchScrutineeHandlesSql(node.headerExpr, failableMatch, _matchMode);
  const header = _handlesSql ? emitSqlQueryShape(sqlQueryExprShape(node.headerExpr)!, _subjectCtx, true) : headerRaw;
  if (_handlesSql) enterSqlErrorSchema();

  const lines: string[] = [];
  lines.push(`const ${tmpVar} = ${header};`);
  if (needsTagNormalization) lines.push(emitMatchTagDiscriminator(tmpVar, tagVar, failableMatch));

  let conditionIndex = 0;
  for (const arm of arms) {
    const bindingPrelude = arm.kind === "variant"
      ? emitVariantBindingPrelude(arm, tmpVar, failableMatch && arm.test === "Ok", subjectVariants, failableMatch)
      : "";
    const bodyLines: string[] = [];
    if (bindingPrelude) bodyLines.push(bindingPrelude.trim());
    if (arm.kind === "wildcard" && arm.binding) bodyLines.push(`const ${arm.binding} = ${tmpVar};`);
    bodyLines.push(...stmtArmBodyLines(arm, node, engineCtx, engineBindings, _matchMode, _matchCtx, opts));
    let head: string;
    if (arm.kind === "wildcard") {
      head = conditionIndex === 0 ? "{" : "else {";
    } else {
      head = `${conditionIndex === 0 ? "if" : "else if"} (${armCondition(arm, tmpVar, tagVar)}) {`;
      conditionIndex++;
    }
    lines.push(head);
    for (const l of bodyLines) for (const sub of l.split("\n")) lines.push(`  ${sub}`);
    lines.push(`}`);
  }
  // S454 fix round (F1) — FAIL CLOSED: a match on a `?{}` with no catch-all re-raises
  // a failure none of its arms names.
  if (_handlesSql && conditionIndex > 0 && !arms.some((a) => a.kind === "wildcard")) {
    lines.push(`else if (${tagVar} !== "Ok") { ${unhandledFailureThrow(tmpVar)} }`);
  }
  if (_handlesSql) exitSqlErrorSchema();
  return lines.join("\n");
}

/**
 * A leave keyword heading a single-expression arm body (`.A :> return`,
 * `.A :> fail .E(…)`, `.A :> break`). Held, see `stmtArmBodyLines`.
 */
const _LEAVE_HEAD_RE = /^(?:return|fail|break|continue)(?![A-Za-z0-9_$])/;

/** An expression in statement position: parenthesize the heads JS would read as a statement. */
function asExpressionStatement(expr: string): string {
  const t = expr.trim().replace(/;+\s*$/, "");
  if (!t) return "";
  if (/^(?:\{|function\b|class\b|let\s*\[|async\s+function\b)/.test(t)) return `(${t});`;
  return `${t};`;
}

/**
 * The statements of ONE arm of a statement-position `match` (no prelude, no
 * braces). The arm's value — if it has one — is evaluated for its effects and
 * discarded, exactly as the IIFE's `return <value>` was discarded by the
 * statement around it.
 */
function stmtArmBodyLines(
  arm: MatchArm,
  matchNode: any,
  engineCtx: EngineRewriteCtx | null,
  engineBindings: Map<string, import("./emit-engine.ts").EngineBindingInfo> | null,
  matchMode: "client" | "server",
  matchCtx: EmitExprContext,
  opts: any,
): string[] {
  if (arm.structuredBody) {
    // An object-literal block-form arm (`else :> { x: 0 }`) is a VALUE: evaluate it.
    const objArm = emitObjectLiteralArm(arm.structuredBody, matchCtx);
    if (objArm !== null) {
      const s = asExpressionStatement(_awaitMatchArmServerCalls(objArm, opts ?? {}));
      return s ? [s] : [];
    }
    // The arm is a JS block: a name it declares is scoped to it, so it gets its own
    // declared-name set, seeded from the enclosing scope (an outer `let n` stays
    // visible, so `n = n + 1` assigns it) — the same per-arm scoping
    // emitMatchExprDecl uses.
    const armOpts = { ...(opts ?? {}), declaredNames: new Set<string>(opts?.declaredNames ?? []) };
    return emitLogicBody(arm.structuredBody, armOpts).filter((s: string) => s.trim() !== "");
  }
  if (arm.failExpr) {
    return [emitLogicNode(arm.failExpr, opts ?? (matchMode === "server" ? { boundary: "server" } : { boundary: "client" }))];
  }
  if (arm.propagateOperand) {
    // §19.5 `.A :> risky(n)?` — an error returns from the enclosing `!` function.
    return emitPropagateArm(arm.propagateOperand, opts ?? {}).lines;
  }
  const result = arm.result ?? "";
  const trimmed = result.trim();
  if (!trimmed) return [];
  const isBlockBody = trimmed.startsWith("{") && trimmed.endsWith("}");
  if (isBlockBody) {
    if (!_matchArmResultIsBlockBody(result)) {
      // `1 :> { x: 1 }` — an object literal, a value.
      const s = asExpressionStatement(_awaitMatchArmServerCalls(emitArmValue(result, matchCtx), opts ?? {}));
      return s ? [s] : [];
    }
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    const code = rewriteBlockBody(inner, null, engineCtx, matchMode).trim().replace(/;+\s*$/, "");
    return code ? [`${code};`] : [];
  }
  // §19.5 — a raw propagation arm (`(.A, .B) :> risky(n)?`, S462 review F7).
  const operand = propagateOperandOfArmText(trimmed);
  if (operand !== null) return emitPropagateArm(operand, opts ?? {}).lines;
  // A nested `match` as the arm's (discarded) value is itself a statement here.
  const nested = nestedMatchFromArmText(trimmed);
  if (nested) return [emitMatchStmt(nested, opts)];
  // §18.2 `leave-stmt` (S462 W1) in a raw-text arm (a §18.19 product arm, a
  // literal arm): the arm's one statement, lowered from its node.
  const leave = leaveStmtFromArmText(trimmed);
  if (leave) return [emitLogicNode(leave, opts ?? (matchMode === "server" ? { boundary: "server" } : { boundary: "client" }))];
  const inlineEngineWrite = engineBindings ? detectInlineEngineWrite(result, engineBindings) : null;
  if (inlineEngineWrite) return inlineEngineWrite.guardLines;
  const valueExpr = emitTypedArmResultCtor(result, matchNode, matchCtx) ?? emitArmValue(result, matchCtx);
  const s = asExpressionStatement(valueExpr);
  return s ? [s] : [];
}

/**
 * §18.19 — the statement-position multi-scrutinee match, inline (see
 * `emitMatchStmt`). Same dispatch as `emitMultiScrutineeMatch`; each arm body is
 * a statement list rather than a `return <value>`.
 */
function emitMultiScrutineeMatchStmt(
  node: any,
  scrutineeExprs: any[],
  matchCtx: EmitExprContext,
  engineCtx: EngineRewriteCtx | null,
  matchMode: "client" | "server",
  opts?: any,
  armBodyOverride?: (resultStr: string, structuredBody?: any[] | null) => string[],
): string {
  const N = scrutineeExprs.length;
  const rawScrutinees: string[] = Array.isArray(node.scrutinees) ? node.scrutinees : [];
  const valVars: string[] = [];
  const tagVars: string[] = [];
  const lines: string[] = [];
  for (let i = 0; i < N; i++) {
    const valVar = genVar("scrut");
    const tagVar = genVar("tag");
    const exprText = emitExprField(scrutineeExprs[i], rawScrutinees[i] ?? "", matchSubjectCtx(opts, matchMode));
    lines.push(`const ${valVar} = ${exprText};`);
    lines.push(`const ${tagVar} = (${valVar} != null && typeof ${valVar} === "object") ? ${valVar}.variant : ${valVar};`);
    valVars.push(valVar);
    tagVars.push(tagVar);
  }
  const perPositionSubject: Array<SubjectVariantFields | null> = Array.isArray(node.__matchScrutineeVariants)
    ? node.__matchScrutineeVariants.map((list: any) => getMatchSubjectVariantFields({ __matchSubjectVariants: list }))
    : [];
  // S468 r1 (F2) — `structuredBody`: a whole-product wildcard with a `{ … }` block
  // body (`_ :> { … }`, a `match-arm-block`) hands its parsed statements, not a
  // `result` string (it has none — its block used to be DROPPED).
  const armBody = armBodyOverride ?? ((resultStr: string, structuredBody?: any[] | null): string[] =>
    stmtArmBodyLines(
      structuredBody
        ? { kind: "wildcard", test: null, binding: null, result: "", structuredBody }
        : structureServerArm({ kind: "wildcard", test: null, binding: null, result: resultStr }, matchMode),
      node, engineCtx, null, matchMode, matchCtx, opts));

  let conditionIndex = 0;
  for (const child of (node.body ?? []) as any[]) {
    if (!child || typeof child !== "object") continue;
    const productPatterns: string[] | null = Array.isArray(child.productPatterns) ? child.productPatterns : null;
    const test: string = child.test ?? "";
    const isWholeWildcard = !productPatterns &&
      (test === "else" || child.isWildcard === true || test === "_");
    const resultStr: string = typeof child.result === "string" ? child.result : "";
    if (productPatterns) {
      if (productPatterns.length !== N) continue;
      const conds: string[] = [];
      const preludes: string[] = [];
      for (let i = 0; i < N; i++) {
        const posArm = parseMatchArm(`${productPatterns[i]} :> 0`);
        if (!posArm || posArm.kind === "wildcard") continue;
        conds.push(armCondition(posArm, valVars[i], tagVars[i]));
        if (posArm.kind === "variant") {
          const prelude = emitVariantBindingPrelude(posArm, valVars[i], false, perPositionSubject[i] ?? null);
          if (prelude) preludes.push(prelude.trim());
        }
      }
      const condition = conds.length > 0 ? conds.join(" && ") : "true";
      lines.push(`${conditionIndex === 0 ? "if" : "else if"} (${condition}) {`);
      for (const l of [...preludes, ...armBody(resultStr, child.kind === "match-arm-block" && Array.isArray(child.body) ? child.body : null)]) for (const sub of l.split("\n")) lines.push(`  ${sub}`);
      lines.push(`}`);
      conditionIndex++;
    } else if (isWholeWildcard) {
      lines.push(conditionIndex === 0 ? `{` : `else {`);
      const _block = child.kind === "match-arm-block" ? (Array.isArray(child.body) ? child.body : []) : null;
      for (const l of armBody(resultStr, _block)) for (const sub of l.split("\n")) lines.push(`  ${sub}`);
      lines.push(`}`);
    } else {
      // Fail closed exactly as emitMultiScrutineeMatch does (g-match-lowering-arm-drop F3).
      const rawArm: string = typeof child.expr === "string" ? child.expr
        : typeof child.result === "string" ? child.result : "";
      if (rawArm.trim().length > 0 && opts?.errors) {
        opts.errors.push(new CGError(
          "E-CG-003",
          `E-CG-003: multi-scrutinee match arm \`${rawArm.trim().slice(0, 80)}\` could not ` +
          `be lowered — the code generator does not recognize this product-pattern arm ` +
          `shape. Each arm MUST be a parenthesized product pattern (\`(p1, …, pN) :> body\`) ` +
          `or a whole-product wildcard (\`_\` / \`else\`).`,
          (child.span ?? node?.span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as ConstructorParameters<typeof CGError>[2],
        ));
      }
    }
  }
  return lines.join("\n");
}

/**
 * §19.5 — a raw-text arm (one the AST builder kept as text — a number- or
 * boolean-literal arm, a `|` alternation) whose single-expression body is a
 * propagation `expr?`. The parser stamps `propagateOperand` on the structured
 * `match-arm-inline` nodes (ast-builder.js `markPropagateArms`); a text arm has
 * no node to stamp, so its parsed `result` is read here, by the same rule: a
 * body whose last character is a lone `?` (a conditional `?` is never the last
 * token of a complete arm body). Without this the `?` was dropped in server
 * mode (`check(n + 1);` — the error was discarded) and emitted literally in
 * client mode (E-CODEGEN-INVALID-LOGIC).
 */
export function stampPropagateOperand(arm: MatchArm): MatchArm {
  if (arm.propagateOperand || arm.failExpr) return arm;
  const r = (arm.result ?? "").trim();
  if (!r.endsWith("?") || r.endsWith("??") || r.startsWith("{")) return arm;
  const operand = r.slice(0, -1).trim();
  if (operand) arm.propagateOperand = operand;
  return arm;
}

/**
 * §42.2.3 "In match arms" — a `given x :> body` child of a `match` body is an
 * arm whose condition is the presence of `x` (it narrows in place; nothing is
 * bound). Its body is the braced block, or — for `given x :> expr` — the one
 * `bare-expr` statement the parser made of the expression (`armExprBody`), whose
 * value is the arm's value (§18.5's tail rule). Returns null for any other
 * child. Before this, every match lowering skipped the node, so the arm never
 * fired (g-impl1-given-match-arm-body-dropped-s462).
 */
export function givenGuardToMatchArm(child: any, opts?: any): MatchArm | null {
  if (!child || child.kind !== "given-guard") return null;
  if (!Array.isArray(child.variables) || child.variables.length === 0) return null;
  return {
    kind: "given",
    test: null,
    binding: null,
    result: "",
    structuredBody: Array.isArray(child.body) ? child.body : [],
    givenCondition: givenGuardCondition(child, opts ?? {}),
  };
}

/**
 * S462 — refuse a leaving arm in a value-position `match` that lowers to the value
 * IIFE (see the call site in `emitMatchExpr`). E-CG-003 names the fix.
 */
function refuseLeavingValueArm(node: any, leaves: string, opts: any): void {
  const how = leaves === "break" || leaves === "continue"
    ? `a \`${leaves}\` cannot reach a loop from inside an expression`
    : `the \`${leaves}\` would leave only the arm, so its value would silently become the match's value`;
  const refusal = new CGError(
    "E-CG-003",
    `E-CG-003: an arm of this \`match\` leaves with \`${leaves}\`, but the match is used as a value ` +
    `inside an expression, where ${how}. Bind the match first (\`const v = match … { … }\`), write it ` +
    `as a statement, or \`return match …\` (a \`return\` / \`fail\` / \`?\` arm is supported there).`,
    (node?.span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as ConstructorParameters<typeof CGError>[2],
  );
  if (opts?.errors) opts.errors.push(refusal); else recordRefusedLowering(refusal, node);
}

/**
 * Collect the arms of a single-scrutinee `match` body into `MatchArm`s — the
 * structured `match-arm-block` / `match-arm-inline` nodes the AST builder
 * produced, plus any arm carried as raw text (split + parsed). Shared by the
 * value-position IIFE lowering (`emitMatchExpr`) and the statement-position
 * inline lowering (`emitMatchStmt`) so the two read the same arm set.
 */
function collectMatchArms(body: any[], opts?: any): MatchArm[] {
  const arms: MatchArm[] = [];
  for (const child of body) {
    if (!child) continue;
    const givenArm = givenGuardToMatchArm(child, opts);
    if (givenArm) { arms.push(givenArm); continue; }
    // Handle structured match-arm-block nodes (from AST builder block body parsing).
    // These come from `. VariantName => { ... }` arms where the body was parsed as AST.
    //
    // Bug 1 fix (S88 dispatch — 14-mario): block-form payload-binding arms
    // (`. Variant(n) => { ... }`) carry `payloadBindings: string[]` from
    // ast-builder.js (Form 1b). Project them into MatchArm.binding so
    // emitVariantBindingPrelude can produce the `const n = tmp.data.field;`
    // statements before the arm body. Without this, references like `n` inside
    // the body emit as unbound JS identifiers → ReferenceError at runtime.
    // (B20 fixed parse + typer for this shape at S69; this closes the CG gap.)
    // S468 — literal / alternation / `_` block arms are `match-arm-block` nodes
    // too (ast-builder.js Form 4); `matchArmBlockToMatchArm` reads every head.
    if (child.kind === "match-arm-block") {
      arms.push(matchArmBlockToMatchArm(child));
      continue;
    }
    // Handle structured match-arm-inline nodes (from AST builder inline arm parsing).
    // These come from `. VariantName => result` arms where the result is a single expression.
    // The structured node carries pre-parsed test/binding/result fields, so no regex needed.
    if (child.kind === "match-arm-inline") {
      const arm = matchArmInlineToMatchArm(child);
      if (arm) arms.push(arm);
      continue;
    }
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

    // A single body child may contain all arms concatenated on one line.
    // Split into individual arm strings before parsing (BUG-R13-001).
    // C2 (R27): repair rejoin-spaced `- >` → `->` across the whole arm text
    // BEFORE the splitter scans for arm-boundary arrows (the splitter's arrow
    // lookahead matches a literal 2-char `->`; the spaced form would otherwise
    // be invisible to it). `->` is never a value-expression operator in scrml,
    // so a global collapse of `- >` is safe.
    const _armsBefore = arms.length;
    const armText = trimmed.replace(/-\s*>/g, "->");
    const armStrings = splitMultiArmString(armText);
    // S469 r6 — the COVERAGE invariant (arm-list-split.ts `armPiecesCover`): the split must
    // account for every non-whitespace character of the arm text, or the match is refused —
    // never lowered with text (an arm, an alternate, a sign) silently missing.
    if (!armPiecesCover(armText, armStrings)) {
      const refusal = new CGError(
        "E-PARSE-001",
        `E-PARSE-001: the \`match\` arm text \`${armText.length > 60 ? armText.slice(0, 60) + "…" : armText}\` cannot be read ` +
        "as arms without losing part of it. Write one arm per `<pattern> :> body`, separated by `,` or a line break (§18.2).",
        (child?.span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as ConstructorParameters<typeof CGError>[2],
      );
      if (opts?.errors) opts.errors.push(refusal); else recordRefusedLowering(refusal, child);
      continue;
    }
    for (const armStrRaw of armStrings) {
      // S469 (dpa-073 F2) — a raw arm list is a comma list: the `,` that ends an
      // arm is its separator, not part of its body (scrml has no comma operator).
      const armStr = armStrRaw.replace(/,\s*$/, "");
      const arm = parseMatchArm(armStr);
      if (arm) arms.push(stampLeave(stampPropagateOperand(arm)));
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
  const mode = opts?.boundary === "server" ? "server" : "client";
  return arms.map((a) => structureServerArm(a, mode));
}

/**
 * S465 (SPEC §13.2) — a SERVER arm whose `{ … }` body arrived as TEXT (a literal /
 * alternation arm the AST builder keeps raw: `"a" :> { … }`, `1 :> { … }`) is
 * PARSED into its statement nodes, so every route lowers it through the
 * structured `structuredBody` path (statement emitter → await classifier) instead
 * of the token rewriter (`rewriteBlockBody`), which never awaits. Client arms and
 * bodies the parser rejects are returned unchanged. See `arm-structure.ts`.
 */
export function structureServerArm(arm: MatchArm, mode: "client" | "server"): MatchArm {
  if (arm.structuredBody || arm.failExpr || arm.propagateOperand) return arm;
  const stmts = serverArmBlockStatements(arm.result ?? "", mode);
  return stmts ? { ...arm, result: "", structuredBody: stmts } : arm;
}

/**
 * S465 (SPEC §13.2) — an arm VALUE carried as text. On the server it is emitted
 * from its parsed tree (`emitExpr`, which awaits a Promise-returning import);
 * the client keeps the text lowering. See `arm-structure.ts`.
 */
export function emitArmValue(text: string, ctx: EmitExprContext, node?: any): string {
  return emitExprField(serverArmExprNode(text, ctx.mode, node), text, ctx);
}

/**
 * S469 (#1450 r1, F1 / F6) — an OBJECT-LITERAL block arm (`1 :> { g: check }`,
 * `.A :> { foo }` — §18.5 shorthand, `{ foo: foo }`) emitted from the ONE reading
 * of it: the object tree `objectLiteralArmValue` (arm-body-statements.ts) gives the
 * AST builder, the type checker and codegen alike. The tree is emitted in BOTH
 * modes (the client used to re-lower the brace TEXT through the token rewriter —
 * a second reader of the same arm). Returns null for a genuine statement block.
 */
export function emitObjectLiteralArm(structuredBody: unknown, ctx: EmitExprContext): string | null {
  const v = objectLiteralArmValue(structuredBody);
  if (!v) return null;
  const node = ctx.mode === "server" ? serverArmExprNode(v.text, ctx.mode, v.node) : v.node;
  return emitExprField(node, v.text, ctx);
}

/**
 * D (gate-emitted-js-parse-invariant-2026-05-29; ratified S141, A+D): no arm of
 * this match could be lowered. Reports E-CG-003 and returns a placeholder that
 * parses in statement AND expression position.
 */
function emitNoLowerableArms(node: any, opts: any): string {
  // D (gate-emitted-js-parse-invariant-2026-05-29; ratified S141, A+D):
  // codegen could not lower ANY arm of this match. Historically this site
  // emitted `/* match expression could not be compiled */ <header>;` — a
  // SILENT STUB that produced INVALID JS in expression position (e.g.
  // `() => /* ... */ _scrml_reactive_get("phase"))` → "missing ) after
  // argument list", the R27 C2 class). Instead, emit a HARD E-CG-003
  // ("unsupported AST node kind in emission") naming the SOURCE construct so
  // the compile FAILS with a source-anchored diagnostic, AND fall back to a
  // SYNTACTICALLY-VALID placeholder so the never-meant-to-run emitted JS
  // still parses (the A backstop must not double-report a known-unlowerable
  // site as a generic invalid-JS defect). When no error channel is threaded
  // (the emit-expr.ts expression-position bridge passes no `opts`), the hard
  // error used to be dropped: the placeholder PARSES, so the A parse gate was
  // never a backstop for it. With no channel the refusal goes to the run-wide
  // refused-lowering sink (refused-lowering-errors.ts, drained by runCG) — s456.
  const matchSrc = (node?.header ?? "").trim() || "<match>";
  const errChannel: CGError[] | null | undefined = opts?.errors;
  {
    const refusal = new CGError(
      "E-CG-003",
      `E-CG-003: match expression \`match ${matchSrc} { ... }\` has no arm the ` +
      `code generator can lower — every arm failed to parse (unsupported arm ` +
      `shape). Rewrite the arms using a documented form (\`.Variant => result\`, ` +
      `\`.Variant(binding) => result\`, \`"string" => result\`, \`else => result\`; ` +
      `the \`->\` / \`:>\` separators are accepted aliases per SPEC §18.2).`,
      (node?.span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as Parameters<typeof CGError>[2],
    );
    if (errChannel) errChannel.push(refusal);
    else recordRefusedLowering(refusal, node);
  }
  // Valid-JS placeholder (parses in statement AND expression position).
  return `(undefined) /* E-CG-003: match expression had no lowerable arms */`;
}

/**
 * Does this match IIFE's body await at the IIFE's OWN level? (s441) The body is
 * parsed and an `await` inside a NESTED function — an `async function(event)`
 * handler lifted inside an arm — does not count: it belongs to the handler, and
 * counting it made the IIFE `await (async function() {…})()` inside a synchronous
 * `_scrml_effect` (invalid JS). When the text does not parse, the token scan
 * below decides, erring toward async exactly as before.
 */
/** S469 — exported for the text-lowered match (rewrite.ts `rewriteMatchExpr`): one IIFE-header rule. */
export function iifeLinesHaveOwnAwait(iifeLines: string[]): boolean {
  return _iifeHasOwnAwait(iifeLines);
}

function _iifeHasOwnAwait(iifeLines: string[]): boolean {
  const precise = fnTextHasOwnAwait("(async function() {\n" + iifeLines.slice(1).join("\n"));
  if (precise !== null) return precise;
  return iifeLines.slice(1).some((l) => /\bawait\b/.test(_stripStringLiteralsForAwaitScan(l)));
}

/**
 * U1 FIX ROUND (F1) — blank out string/template/regex-ish literal CONTENT so the
 * `await`-token scan above cannot be fooled by the word appearing inside emitted
 * user text (a label, a message, a class name). Structure is preserved; only the
 * characters between quotes are replaced with spaces, so offsets stay stable and
 * a literal containing `await` can never make a sync match IIFE go async.
 */
function _stripStringLiteralsForAwaitScan(line: string): string {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === null) {
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        out += ch;
      } else {
        out += ch;
      }
    } else {
      if (ch === "\\") {
        out += "  ";
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
        out += ch;
      } else {
        out += " ";
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// inline-value-form-interp (§17.6) — if-as-VALUE expression
// ---------------------------------------------------------------------------

/**
 * §17.6 — emit an `if`-as-value expression for INTERPOLATION position
 * (`${ if cond { a } else { b } }`) as a readable conditional-expression
 * cascade `(cond ? a : b)`. An `else if` chain nests as a right-associated
 * ternary `(c0 ? v0 : (c1 ? v1 : v2))`.
 *
 * SHAPE CONTRACT (mirrors `isValueFormControlFlowStmt` in emit-html.ts so the
 * HTML-pass slot allocation and this client-JS-pass value emit always agree):
 *   - each branch is EXACTLY one value-producing `bare-expr`;
 *   - a trailing `else` branch is OPTIONAL (§17.6.10): when absent the false
 *     path contributes `not` (§17.6.4) and is emitted as `""`;
 *   - the only nesting allowed is an `else if` (an if-stmt sole alternate).
 *
 * Returns null when the node is not such a pure value-cascade; the caller then
 * keeps the existing statement-emit behavior. This is the if-form analogue of
 * `emitMatchExpr` (the match-form value IIFE) — together they cover the §18.0 /
 * §17.6 "value-form control-flow as the sole content of a markup `${...}`".
 */
export function emitIfValueExpr(node: any, opts?: any): string | null {
  const ctx = _ifValueExprCtx(opts);
  return _emitIfValueExprInner(node, ctx);
}

function _ifValueExprCtx(opts: any): EmitExprContext {
  const { boundary, ...rest } = opts ?? {};
  // `rest` carries the optional EmitExprContext extras the caller threads
  // (derivedNames / synthCellKeys / engine* / map*/set* / serverFnNames …);
  // emitExprField ignores any field it does not consume.
  return { mode: boundary === "server" ? "server" : "client", ...rest } as EmitExprContext;
}

function _emitIfValueExprInner(node: any, ctx: EmitExprContext): string | null {
  if (!node || node.kind !== "if-stmt") return null;
  const thenVal = _soleBareExprValue(node.consequent ?? node.body ?? null, ctx);
  if (thenVal == null) return null;
  const alt = node.alternate;
  let elseVal: string | null;
  if (!alt) {
    // §17.6.10 — no `else`. The false path contributes `not` (§17.6.4), which
    // renders as nothing; emit `""` so the ternary stays total. This mirrors the
    // runtime's own absence coercion (`_scrml_render_value`: `v == null ? "" : String(v)`).
    elseVal = `""`;
  } else {
    const altArr: any[] = Array.isArray(alt) ? alt : [alt];
    if (altArr.length === 1 && altArr[0] && altArr[0].kind === "if-stmt") {
      elseVal = _emitIfValueExprInner(altArr[0], ctx); // else-if → nested ternary
    } else {
      elseVal = _soleBareExprValue(altArr, ctx);
    }
  }
  if (elseVal == null) return null;
  const cond = emitConditionField(node.condExpr, node.condition ?? node.test ?? "true", ctx);
  return `(${cond} ? ${thenVal} : ${elseVal})`;
}

/** A branch that is EXACTLY one value-producing `bare-expr` → its lowered value string; else null. */
function _soleBareExprValue(stmts: any[] | null, ctx: EmitExprContext): string | null {
  if (!Array.isArray(stmts) || stmts.length !== 1) return null;
  const only = stmts[0];
  if (!only || only.kind !== "bare-expr") return null;
  const valStr: string = only.exprNode ? emitStringFromTree(only.exprNode) : (only.expr ?? "");
  if (!valStr || !valStr.trim()) return null;
  return emitExprField(only.exprNode, valStr, ctx);
}

/**
 * Build the if-condition for a variant / string / not arm, respecting whether
 * the match emitter decided to extract a normalized `.variant` tag (tagVar) or
 * is still comparing the raw subject (tmpVar).
 */
export function armCondition(arm: MatchArm, tmpVar: string, tagVar: string): string {
  if (arm.kind === "given") return arm.givenCondition ?? "false";
  if (arm.kind === "not") {
    return `${tmpVar} === null || ${tmpVar} === undefined`;
  }
  if (arm.kind === "variant") {
    // §18 pipe-alternation: `.A | .B | .C => result` emits OR-chain over the
    // declared alternates. Singleton arms hit the single-equality path
    // (regression-preserving — the `tests` field is undefined or length 1).
    if (arm.tests && arm.tests.length > 1) {
      return arm.tests.map(t => `${tagVar} === "${t}"`).join(" || ");
    }
    return `${tagVar} === "${arm.test}"`;
  }
  // string / literal (number, boolean) arms — compare the raw value directly.
  // Alternation (`"const" | "let"`, string literals only) emits an OR-chain over
  // `tests`. `arm.test`/`tests` carry the literal WITH quotes for strings and
  // bare for numbers/booleans, so `${x} === ${test}` is correct for every case.
  if (arm.tests && arm.tests.length > 1) {
    return arm.tests.map(t => `${tmpVar} === ${t}`).join(" || ");
  }
  return `${tmpVar} === ${arm.test}`;
}

/**
 * Emit `const <local> = <tmpVar>.data.<field>;` statements (one per binding) for
 * a variant arm's payload binding-list. Returns a string ending with `"; "` so
 * callers can concatenate the arm body directly. Returns `""` when the arm has
 * no binding.
 *
 * Field-name resolution:
 *   - Named binding (`field: local`) uses `sourceField` directly — always safe.
 *   - Positional binding uses the module-level variant registry
 *     (_variantFields). If the variant name is not known or is in the
 *     collision set, the emitter skips positional bindings and inserts a
 *     comment so the generated code is still valid JS.
 */
/**
 * Whether the arm set includes at least one variant that will be matched via
 * the tagged-object shape (either because the variant has a known payload field
 * list OR the arm has a binding). When true, callers emit the __tag
 * normalization. When false, unit-only / scalar arms can keep plain equality.
 */
export function hasPayloadBindingOrTaggedVariant(
  arms: MatchArm[],
  subject?: SubjectVariantFields | null,
): boolean {
  // A variant is payload-bearing if the match SUBJECT's enum (TS-resolved,
  // F16) or the file's variant registry says so. Either source suffices: the
  // `.variant` normalization is correct for unit values too, so over-including
  // is safe and under-including is the F16 never-matches miscompile.
  const isPayload = (t: string): boolean =>
    (_variantFields?.has(t) ?? false) || (subject?.get(t) != null);
  // S469 r6 — a whole-error binder is always an envelope: always dispatch on its tag.
  if (isWholeErrorBinderSubject(subject)) return true;
  return arms.some(a => {
    if (a.kind !== "variant") return false;
    if (a.binding) return true;
    // §18 alternation arms: any alternate that names a payload-bearing variant
    // (in _variantFields) requires tagVar normalization so the OR-chain compares
    // .variant strings rather than the tagged-object value itself.
    // An alternation arm extracts the `.variant` tag UNCONDITIONALLY when no
    // variant registry is installed (library mode, and program-mode SERVER
    // functions, which are emitted before setVariantFieldsForFile runs) — the
    // tag is correct for unit values too — because `.P(_) | .Q(_)` / `.P | .Q`
    // over a payload enum otherwise compared the raw object against "P" and
    // never matched, silently, with E-TYPE-020 satisfied
    // (g-impl1-match-miscompiles F12 review F1b). With a registry installed it
    // extracts only when some alternate is a registered PAYLOAD variant (the
    // registry records payload variants only), as for a singleton arm.
    if (a.tests && a.tests.length > 1) {
      return _variantFields ? a.tests.some(t => isPayload(t)) : true;
    }
    return isPayload(a.test ?? "");
  });
}

/**
 * §18.7 — the match SUBJECT's enum schema, as stamped on the match node by TS
 * (`__matchSubjectVariants`, type-system.ts checkMatchDiagnostics): variant name
 * → declared payload field names in declaration order (`null` for a unit
 * variant). `null` when TS did not resolve the subject to an enum (a literal /
 * union / failable match, or a node TS never visited) — callers then fall back
 * to the by-name file registry.
 *
 * This is the authority for positional binding: "Bindings are assigned
 * left-to-right in the order the fields were declared in the enum definition"
 * (§18.7) — the subject's enum, local or imported, never whichever same-named
 * variant the file registry happened to hold
 * (g-impl1-match-miscompiles-hit-by-the-bootstrap F11/F16).
 */
export type SubjectVariantFields = Map<string, string[] | null>;

/** §19.7.1 — TS stamped this match's subject as a failable-call result union. */
export function isMatchSubjectFailable(node: any): boolean {
  return node?.__matchSubjectFailable === true;
}

/**
 * S469 — does this expression tree hold a `match` TS stamped as a match on a failable result
 * (`isMatchSubjectFailable`)? Such a tree must be lowered from its own nodes: a lowering that
 * re-reads the source TEXT never sees the stamp, and compares the error object as a plain
 * value (g-match-failable-subject-in-handler-attribute-not-discriminated-s468).
 */
export function hasFailableMatchStamp(node: unknown, depth = 0): boolean {
  if (!node || typeof node !== "object" || depth > 200) return false;
  if (Array.isArray(node)) return node.some((x) => hasFailableMatchStamp(x, depth + 1));
  const r = node as Record<string, unknown>;
  if (r.__matchSubjectFailable === true) return true;
  for (const [k, v] of Object.entries(r)) {
    if (k === "span" || k === "__matchSubjectVariants") continue;
    if (v && typeof v === "object" && hasFailableMatchStamp(v, depth + 1)) return true;
  }
  return false;
}
/**
 * §14.10 — lower a match-arm RESULT that is, as a whole, a bare-dot payload
 * constructor (`.Neg(k)`), against the enum TS stamped as the match VALUE's
 * declared position type (`__armResultVariants`: the return of a `-> T`
 * function, a `: T`-annotated let/const initializer). The constructor's ident is
 * stamped with `T`'s field list and emitted through the ordinary AST path —
 * the same `__variantFields` lowering every TS-typed position uses — so the
 * variant is never looked up by name.
 *
 * Returns null (caller keeps its existing string lowering) unless: the match
 * carries the stamp, the result parses to ONE call whose callee is a bare-dot
 * variant, and `T` declares that variant with a payload. A constructor nested
 * inside a result (a call argument, a payload argument) is at another position
 * and is never typed from this stamp.
 */
export function emitTypedArmResultCtor(result: string, matchNode: any, ctx: EmitExprContext): string | null {
  const schema = matchNode?.__armResultVariants;
  if (!Array.isArray(schema) || schema.length === 0 || typeof result !== "string") return null;
  const trimmed = result.trim();
  if (!/^\.\s*[A-Z][A-Za-z0-9_]*\s*\(/.test(trimmed) || !trimmed.endsWith(")")) return null;
  let node: any = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { parseExprToNode } = require("../expression-parser.ts") as {
      parseExprToNode: (r: string, f: string, o: number) => any;
    };
    node = parseExprToNode(trimmed, "", 0);
  } catch { node = null; }
  if (!node || node.kind !== "call" || !node.callee || node.callee.kind !== "ident") return null;
  const calleeName: unknown = node.callee.name;
  if (typeof calleeName !== "string" || !/^\.[A-Z]/.test(calleeName)) return null;
  const variantName = calleeName.slice(1);
  const v = schema.find((x: any) => x && x.name === variantName);
  if (!v || !Array.isArray(v.fields)) return null;
  node.callee.__variantFields = [...v.fields];
  return emitExpr(node, ctx);
}

/**
 * S469 r6 (HIGH-B) — the whole-error binders `_ e :>` in scope while their arm body is emitted, each
 * with the handled call's error enum (TS `__guardErrorVariants`, identity-resolved). A `match e`
 * on such a binder binds by THAT enum's fields: before, the arm text was re-read with no subject
 * type and the payload binders fell back to the file's by-NAME registry, so a local
 * `AuthErr { Denied(note) }` read `data.note` off an imported `AuthErr { Denied(reason) }` payload.
 * (TS refuses any other use of the binder, and any re-declaration of its name inside the arm.)
 */
const _wholeBinderScope: Array<{ name: string; fields: SubjectVariantFields }> = [];
const _wholeBinderSubjects = new WeakSet<SubjectVariantFields>();
export function pushWholeErrorBinder(name: string, fields: SubjectVariantFields | null): void {
  const f: SubjectVariantFields = fields ? new Map(fields) : new Map();
  _wholeBinderSubjects.add(f);
  _wholeBinderScope.push({ name, fields: f });
}
export function popWholeErrorBinder(): void { _wholeBinderScope.pop(); }
/** The fields of the whole-error binder a match subject names (a bare identifier), or null. */
export function wholeErrorBinderFields(subject: unknown): SubjectVariantFields | null {
  let name: string | null = null;
  if (typeof subject === "string") { const t = subject.trim(); if (/^[A-Za-z_$][\w$]*$/.test(t)) name = t; }
  else if (subject && typeof subject === "object" && (subject as { kind?: string }).kind === "ident") name = String((subject as { name?: string }).name ?? "");
  if (!name) return null;
  for (let i = _wholeBinderScope.length - 1; i >= 0; i--) if (_wholeBinderScope[i].name === name) return _wholeBinderScope[i].fields;
  return null;
}
/** Is this subject map a whole-error binder's (its values are always `{ variant, data }` envelopes)? */
export function isWholeErrorBinderSubject(subject: SubjectVariantFields | null | undefined): boolean {
  return !!subject && _wholeBinderSubjects.has(subject);
}

export function getMatchSubjectVariantFields(node: any): SubjectVariantFields | null {
  const _wb = node && (node.subject !== undefined || node.headerExpr !== undefined || typeof node.header === "string")
    ? wholeErrorBinderFields(node.subject ?? node.headerExpr ?? node.header)
    : null;
  if (_wb) return _wb;
  const list = node?.__matchSubjectVariants;
  if (!Array.isArray(list) || list.length === 0) return null;
  const out: SubjectVariantFields = new Map();
  for (const v of list) {
    if (v && typeof v.name === "string") out.set(v.name, Array.isArray(v.fields) ? v.fields : null);
  }
  return out;
}

/**
 * §19.7 / §19.5.2 — detect a `match` over a FAILABLE (`!`) result.
 *
 * A `!` function returns its success value BARE (un-tagged) and its error path
 * as a tagged `{ __scrml_error, type, variant, data }` envelope (§19.9.1). The
 * developer names the success case with the implicit `::Ok(value)` wrapper
 * (§19.7.3) — `Ok` is reserved for exactly this. So a `match` whose arms include
 * an `Ok` variant arm is a match over a failable result, and MUST discriminate
 * success-vs-error on the `__scrml_error` sentinel rather than on `.variant`.
 *
 * A file-local enum that genuinely declares a payload variant named `Ok` wins
 * (it lands in `_variantFields`), so this predicate defers to the regular
 * tagged-object path in that (pathological) collision.
 */
/** The SqlError variant names (§19.8.1) a `match` on a `?{}` result may test. */
const SQL_ERROR_VARIANT_NAMES: ReadonlySet<string> = new Set(SQL_ERROR_VARIANT_FIELDS.map(([n]) => n));

/**
 * §19.8.3 — a `match` whose scrutinee is exactly a `?{}` query and whose arms
 * test `::Ok` or a `SqlError` variant is a match over a FAILABLE result: the
 * query's value arrives as `::Ok`, a query that fails to run as its SqlError
 * variant. (`isFailableOkMatch` already covers the `::Ok` case; this adds a match
 * that names only error variants and `_`.)
 */
export function isSqlFailableMatch(headerExpr: any, arms: MatchArm[]): boolean {
  if (sqlQueryExprShape(headerExpr) === null) return false;
  return arms.some(a => {
    if (a.kind !== "variant") return false;
    const tests = Array.isArray(a.tests) ? a.tests : [a.test];
    return tests.some(t => t === "Ok" || (typeof t === "string" && SQL_ERROR_VARIANT_NAMES.has(t)));
  });
}

/**
 * §19.8.3 — does this `match` HANDLE a `?{}` query, so its scrutinee must be
 * evaluated through `_scrml_sql_attempt` (a failure becomes the SqlError variant
 * the arms match on)? Server boundary only: a query is never emitted client-side.
 */
export function matchScrutineeHandlesSql(headerExpr: any, failableMatch: boolean, mode: "client" | "server"): boolean {
  return mode === "server" && failableMatch && sqlQueryExprShape(headerExpr) !== null;
}

export function isFailableOkMatch(
  arms: MatchArm[],
  subject?: SubjectVariantFields | null,
  subjectIsFailable?: boolean,
): boolean {
  // TS resolved the subject as a failable-call result (§19.7.1 synthetic
  // `::Ok | <error variants>` union) — failable by construction.
  if (subjectIsFailable) return true;
  // A subject TS resolved to an enum that DECLARES `Ok` binds that enum's `Ok`
  // (a payload `Res.Ok(v)`, or a unit `Status.Ok` — which the failable path
  // matched for EVERY value, S438 review). A resolved enum WITHOUT `Ok` keeps
  // the pre-F11 behaviour below (an ill-typed `::Ok` arm over it is not ours
  // to reinterpret here — S438 review F3).
  if (subject && subject.has("Ok")) return false;
  // Only a FILE-LOCAL payload `Ok` claims the name. An imported enum's `Ok`
  // (now in `_variantFields` too — F11) must not flip every unresolved
  // `::Ok` match in the importing file off the failable path.
  if (_variantFields?.has("Ok") && !(_importedVariantNames?.has("Ok") ?? false)) return false;
  return arms.some(a =>
    a.kind === "variant" &&
    (a.test === "Ok" || (Array.isArray(a.tests) && a.tests.includes("Ok"))),
  );
}

/**
 * The `.variant` tag discriminator line for a match subject.
 *
 * Regular enum match: the subject is a tagged `{ variant, data }` object (bare
 * scalar for literal arms) — read `.variant` off objects, else the raw value.
 *
 * Failable match (§19.7, `failable === true`): the subject is EITHER the bare
 * success value OR an `{ __scrml_error, variant, ... }` error envelope
 * (§19.9.1). Discriminate on the `__scrml_error` sentinel — an error envelope
 * yields its `.variant`; anything else (the bare success value, primitive OR
 * struct) yields the implicit `"Ok"` tag so the `::Ok` arm fires on success.
 */
export function emitMatchTagDiscriminator(tmpVar: string, tagVar: string, failable: boolean): string {
  if (failable) {
    return `const ${tagVar} = (${tmpVar} != null && typeof ${tmpVar} === "object" && ${tmpVar}.__scrml_error === true) ? ${tmpVar}.variant : "Ok";`;
  }
  return `const ${tagVar} = (${tmpVar} != null && typeof ${tmpVar} === "object") ? ${tmpVar}.variant : ${tmpVar};`;
}

export function emitVariantBindingPrelude(
  arm: MatchArm,
  tmpVar: string,
  failableOk?: boolean,
  subject?: SubjectVariantFields | null,
  errorContext?: boolean,
): string {
  if (!arm.binding) return "";
  const bindings = parseBindingList(arm.binding);
  if (bindings.length === 0) return "";

  // §19.7.3 — the implicit `::Ok(v)` success arm binds `v` to the WHOLE bare
  // success value. A `!` function returns success UN-tagged (there is no `.data`
  // envelope to positionally index), and the success value is singular, so the
  // named binding takes the subject directly. A struct success is reached by
  // field access on that one name (`::Ok(user)` then `user.name`).
  if (failableOk) {
    const okStatements: string[] = [];
    for (const b of bindings) {
      if (b.discard) continue;
      okStatements.push(`const ${b.localName} = ${tmpVar};`);
    }
    return okStatements.length > 0 ? okStatements.join(" ") + " " : "";
  }

  const variantName = arm.test ?? "";
  // The subject's own enum is exact (F11 — covers imported enums and a variant
  // name two enums share); the by-name registry is the fallback, where a name
  // declared by two differently-shaped enums stays ambiguous.
  // In an error context (a failable-result match, TS did not resolve the error
  // enum) the fallback is the ERROR registry — local + ambient ParseError, never
  // an unrelated imported enum's same-named variant (S438 review F1).
  // S469 r2 — an error context READS the subject too. TS stamps a failable subject with its
  // callee's DECLARED error enum (`stampFailableMatchSubject`), and the `fail` producer now keys its
  // payload by that same declaring enum in every file (`getEnumVariantFieldSchema`), so the two
  // agree across files. (S438 review N2 kept error contexts on the by-name lookup because the
  // producer used it; the producer moved, so the reader follows it.) A unit variant is `[]`
  // fields, so a binder on it is an arity error, not an unknown order.
  const fromSubject = subject != null && subject.has(variantName);
  // S469 r6 — a whole-error binder's subject is its enum and nothing else: no by-name fallback.
  const wholeBinder = isWholeErrorBinderSubject(subject);
  const fieldSchema = fromSubject
    ? (subject!.get(variantName) ?? [])
    : wholeBinder
      ? null
      : errorContext
        ? getErrorVariantFieldSchema(variantName)
        : (_variantFields?.get(variantName) ?? null);
  const ambiguous = fromSubject || errorContext || wholeBinder ? false : (_variantFieldCollisions?.has(variantName) ?? false);

  // S469 — one binder planner for every match lowering (structured here, text-lowered in
  // rewrite.ts). An unresolvable binder is a compile-time refusal, never a comment + an unbound
  // name (a runtime ReferenceError) or a silently `undefined` field.
  const plan = planPayloadBinders(variantName, arm.binding, bindings, fieldSchema, ambiguous, errorContext === true);
  if ("refusal" in plan) {
    recordRefusedLowering(new CGError(plan.refusal.code, plan.refusal.message, currentLoweringSpan() as object), null);
    return "";
  }
  const statements = plan.binds.map((b) =>
    `const ${b.local} = ${tmpVar}.data${b.field === null ? "" : "." + b.field};`);
  return statements.length > 0 ? statements.join(" ") + " " : "";
}

/** A payload binder resolved to the `.data` field it reads (`null` = the whole `.data`). */
export interface PlannedPayloadBind { local: string; field: string | null }
export interface PayloadBinderRefusal { code: "E-TYPE-021" | "E-TYPE-022" | "E-TYPE-027"; message: string }

/** `. Circle ( r )` (token-joined arm text) → `.Circle(r)`, for a diagnostic. */
export function compactArmPatternText(text: string): string {
  return String(text).replace(/\s+/g, " ").trim()
    .replace(/\.\s+(?=[A-Za-z_$])/g, ".")
    .replace(/\s*\(\s*/g, "(").replace(/\s*\)/g, ")")
    .replace(/\s*,\s*/g, ", ").replace(/\s*:\s*/g, ": ");
}

/**
 * S469 (g-server-return-match-failable-subject-unawaited-s469, binder half) — resolve a variant
 * arm's payload binders to `.data` fields, by SPEC §18.7, for every match lowering: the
 * structured value / statement / declaration lowerings (`emitVariantBindingPrelude`) and the
 * text lowering (rewrite.ts `rewriteMatchExpr`).
 *
 *   - mixed positional + named binders → E-TYPE-021 (§18.7 "Mixed positional + named form is
 *     FORBIDDEN");
 *   - a known field list (`schema`, not ambiguous): positional binders bind left-to-right in
 *     declaration order and must number exactly the fields (E-TYPE-021: "Positional arity
 *     mismatch (too few or too many bindings) SHALL be a compile error"); a named binder must
 *     name a declared field (E-TYPE-022);
 *   - no known field list: a named binder reads the field it names (as before); a single
 *     positional binder of impl#1's synthesized CPS transport variants (`NetworkError` /
 *     `ServerError`, `CPS_AMBIENT_ERROR_VARIANTS`) in an ERROR context binds the whole `.data`;
 *     any other positional binder is E-TYPE-027 — the compiler cannot tell which enum's field
 *     order to use, and never guesses (S469 r2: the whole-`.data` guess for an imported error
 *     enum bound the keyed object and a denied input logged in).
 *
 * Before: an unresolvable positional binder emitted `/* §1a: cannot positionally bind … *\/` and
 * left the name unbound (a ReferenceError when the arm used it), an extra binder was silently
 * dropped the same way, and a misspelled named binder read `undefined`.
 */
export function planPayloadBinders(
  variantName: string,
  bindingText: string,
  bindings: PayloadBinding[],
  schema: string[] | null,
  ambiguous: boolean,
  errorContext: boolean,
): { binds: PlannedPayloadBind[] } | { refusal: PayloadBinderRefusal } {
  const pattern = compactArmPatternText(`.${variantName}(${bindingText})`);
  const named = bindings.filter((b) => b.sourceField !== null);
  const known = schema !== null && !ambiguous;
  const fieldList = known ? schema!.map((f) => `\`${f}\``).join(", ") : "";
  if (named.length > 0 && named.length < bindings.length) {
    return { refusal: { code: "E-TYPE-021", message:
      `E-TYPE-021: the arm pattern \`${pattern}\` mixes positional and named payload binders. ` +
      `Pick one form (§18.7): positional binds every field in declaration order; named (\`field: local\`) binds the fields it names.` } };
  }
  const binds: PlannedPayloadBind[] = [];
  if (named.length > 0) {
    for (const b of bindings) {
      if (known && !schema!.includes(b.sourceField!)) {
        return { refusal: { code: "E-TYPE-022", message:
          `E-TYPE-022: the arm pattern \`${pattern}\` names the payload field \`${b.sourceField}\`, but \`${variantName}\` ` +
          (schema!.length > 0 ? `declares ${fieldList}` : "declares no payload fields") + ` (§18.7). Name a declared field.` } };
      }
      if (!b.discard) binds.push({ local: b.localName, field: b.sourceField });
    }
    return { binds };
  }
  if (known) {
    if (bindings.length !== schema!.length) {
      return { refusal: { code: "E-TYPE-021", message:
        `E-TYPE-021: the arm pattern \`${pattern}\` gives ${bindings.length} positional binder${bindings.length === 1 ? "" : "s"}, but ` +
        `\`${variantName}\` has ${schema!.length} payload field${schema!.length === 1 ? "" : "s"}` + (schema!.length > 0 ? ` (${fieldList})` : "") +
        `. Positional binding binds every field, in declaration order (§18.7); to bind some of them, use named binders (\`field: local\`).` } };
    }
    bindings.forEach((b, i) => { if (!b.discard) binds.push({ local: b.localName, field: schema![i] }); });
    return { binds };
  }
  // S469 r2 — the whole `.data` only for impl#1's synthesized CPS transport variants (their
  // envelope's `{ message, fn }` object IS the payload the SPEC's examples read). Any other variant
  // with no visible field list is refused below: binding the whole `.data` guessed the shape, and a
  // keyed producer in another file (`data: { reason: "bad" }`) made `x == "bad"` false — a denied
  // input logged in.
  if (errorContext && bindings.length === 1 && CPS_AMBIENT_ERROR_VARIANTS.has(variantName)) {
    if (!bindings[0].discard) binds.push({ local: bindings[0].localName, field: null });
    return { binds };
  }
  if (bindings.every((b) => b.discard)) return { binds };
  return { refusal: { code: "E-TYPE-027", message:
    `E-TYPE-027: the arm pattern \`${pattern}\` binds the payload by position, but the compiler cannot tell which ` +
    `enum's \`${variantName}\` the subject holds` + (ambiguous ? ` (two enums in scope declare \`${variantName}\` with different fields)` : "") +
    `, so it does not know the field order (§18.7, §18.13). Use named binders — \`.${variantName}(<field>: <local>)\` — ` +
    `or make the enum visible here (import it, or give the subject a declared enum type).` } };
}

// ---------------------------------------------------------------------------
// switch
// ---------------------------------------------------------------------------

/**
 * Emit a switch statement.
 */
export function emitSwitchStmt(node: any): string {
  const _switchCtx: EmitExprContext = { mode: "client" };
  const header = emitExprField(node.headerExpr, (node.header ?? "").trim(), _switchCtx);
  const lines: string[] = [];
  let cleanHeader = header;
  if (cleanHeader.startsWith("(") && cleanHeader.endsWith(")")) {
    cleanHeader = cleanHeader.slice(1, -1).trim();
  }
  lines.push(`switch (${cleanHeader}) {`);

  const body: any[] = node.body ?? [];
  let i = 0;
  let caseBlockOpen = false;
  while (i < body.length) {
    const child = body[i];
    if (!child) { i++; continue; }

    // Phase 4d Step 8: ExprNode-first; runtime-only string fallback (bare-expr.expr TS field deleted)
    if (child.kind === "bare-expr" && (child.exprNode || child.expr)) {
      const exprTrimmed: string = (child.exprNode ? emitStringFromTree(child.exprNode) : (child.expr ?? "")).trim();

      const breakCaseMatch = exprTrimmed.match(/^break\s+(case\s+.*|default\s*:.*)$/s);
      if (breakCaseMatch) {
        lines.push(`    break;`);
        lines.push(`  }`);
        caseBlockOpen = false;
        const caseLabel = breakCaseMatch[1].trim();
        lines.push(`  ${emitExprField(null, caseLabel, _switchCtx)} {`);
        caseBlockOpen = true;
        i++;
        continue;
      }

      if (/^case\s/.test(exprTrimmed) || /^default\s*:/.test(exprTrimmed)) {
        if (caseBlockOpen) {
          lines.push(`  }`);
        }
        lines.push(`  ${emitExprField(null, exprTrimmed, _switchCtx)} {`);
        caseBlockOpen = true;
        i++;
        continue;
      }
    }

    const code = emitLogicNode(child);
    if (code) {
      for (const line of code.split("\n")) {
        lines.push(`    ${line}`);
      }
    }
    i++;
  }

  if (caseBlockOpen) {
    lines.push(`  }`);
  }

  lines.push(`}`);
  return lines.join("\n");
}
