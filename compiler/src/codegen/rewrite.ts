import { genVar } from "./var-counter.ts";
import { splitMultiArmString, parseMatchArm, parseBindingList, iifeLinesHaveOwnAwait, planPayloadBinders, compactArmPatternText, wholeErrorBinderFields, type PayloadBinderRefusal, type SubjectVariantFields } from "./emit-control-flow.ts";
import { splitArmSeparatorCommas, armPiecesCover, rawArmHasStrayComma, rawArmHasLeadingPipeArm } from "../arm-list-split.ts";
import { recordRefusedLowering } from "./refused-lowering-errors.ts";
import { currentLoweringSpan } from "./sql-one-statement-guard.ts";
import { fallbackSqlHandle } from "./sql-handle-name.ts";
import { liveSqlInterpolations } from "./sql-lex.ts";
import { sqlSitesInExpressionText } from "../sql-in-expression-text.ts";
import { splitBareExprStatements } from "./compat/parser-workarounds.js";
import { rewriteReactiveRefsAST, rewriteServerReactiveRefsAST, setParserCurrentUserAmbientActive, blankLiteralTextInSource } from "../expression-parser.ts";
import { sliceTemplateText } from "../interpolation-extent.ts";
import { ScrmlParser } from "../scrml-acorn.ts";
import { CGError } from "./errors.ts";
import { isServerAmbientSession, refuseServerAmbientSession } from "./server-session-guard.ts";
// GITI-017 (S125): shared regex/comment/string fence — see code-segments.ts header.
import { rewriteCodeSegments, regexAllowedAfter, classifyBraceGroup, replaceInCode, matchAllInCode, codeOnlyView, NON_CODE } from "./code-segments.ts";
import { lowerEqualityOps } from "./string-equality-lowering.ts";
import { lowerIsPlaceholders, lowerPresenceCheck, lowerAbsenceCheck, isTrivialOperandText, lowerVariantTagRead, lowerVariantCheck, IS_OP_IIFE_LOCAL } from "./is-predicate-lowering.ts";
// §14.8.9 protected-column egress redaction — resolve the protected OUTPUT
// columns a lowered `?{}` SELECT carries and wrap its result rows in the
// `_scrml_protect_tag(...)` descriptor at query-lowering time (server only).
import {
  resolveProtectedOutputColumns,
  wrapWithProtectTag,
  type ProtectContext,
  type ProtectedColumns,
} from "./protect-egress.ts";
import { sqlSkeleton } from "./protect-flow.ts";
import { serverNavigateCall, navigateFixedOriginOfText } from "./server-navigate.ts";
import { sqlHoldsOneStatement, refuseMultipleStatements, judgeDriverCallDetail, refusedDriverCallExpr, SQL_TEXT_NOT_READ_MESSAGE, recordProgramStatementRefusal } from "./sql-one-statement-guard.ts";
// §39.4 boolean-column decode coercion — a `boolean`-declared column crosses the
// `?{}` SELECT boundary as SQLite INTEGER 1/0; resolve the boolean OUTPUT columns
// and coerce them back to true/false at query-lowering time (server only).
import {
  resolveBooleanOutputColumns,
  type BoolColumns,
} from "./bool-coerce.ts";
// §14.8.10 tenant-row isolation floor — resolve a lowered `?{}` read's tenant
// scoping, add its key column(s) to the projection when absent, and wrap the
// driver's result rows in the `_scrml_tenant_scope(...)` SOURCE filter at
// query-lowering time (server only; S452 ruling "a").
import {
  resolveTenantScoping,
  rewriteSelectAddTenantId,
  wrapWithTenantScope,
  classifyTenantWrite,
  rewriteInsertAddTenantId,
  rewriteWriteAddTenantFilter,
  sqlMentionsTenantTable,
  tenantFloorViolation,
  tenantAcrossIsAudited,
  type TenantContext,
  type TenantScoping,
} from "./tenant-egress.ts";

// §14.8.10 — the tenant value injected into an INSERT into a tenant-scoped table.
// Read from the per-request store (`_scrml_tenant_request_scope`), not a lexical
// `_scrml_req`: a server function called in-process has no request parameter.
// With no active tenant it THROWS a named E-TENANT-WRITE refusal (ruling
// user-voice-scrml.md S452 "your rec") rather than write an unowned row.
const _TENANT_AMBIENT_EXPR = "_scrml_tenant_write_key()";

// Re-exported for back-compat with prior import sites that pulled the splitter
// (and the regex-vs-division signal) from rewrite.ts.
export { rewriteCodeSegments, regexAllowedAfter };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface InlineMatchArm {
  kind: "variant" | "string" | "literal" | "wildcard" | "not";
  /**
   * The arm's primary test value. For single-variant arms this is the variant
   * name (e.g. `"Big"`); for pipe-alternation arms it is the FIRST alternate
   * and `tests` carries the full list (e.g. `tests = ["Big", "Fire", "Cape"]`,
   * `test = "Big"`).
   */
  test: string | null;
  /**
   * Pipe-alternation alternates for `.A | .B | .C => result` arms. When set,
   * the emitted condition uses an OR-chain (`tag === "A" || tag === "B" || ...`).
   * For singleton arms this field is omitted/null. (§18 follow-on to S83 B3.)
   */
  tests?: string[] | null;
  /** S469 r8 — a payload variant arm's raw binding list (`r`, `w: a, h: b`), bound from `.data`. */
  binding?: string | null;
  result: string;
}

interface SqlParams {
  /** Legacy `?N` placeholder form. Retained for callers that still build
   *  positional-bind SQL strings (e.g. emit-control-flow loop hoist). */
  sql: string;
  /** Captured `${expr}` interpolation expressions in left-to-right order. */
  params: string[];
  /** Static text segments between params. `segments.length === params.length + 1`.
   *  Used by Bun.SQL tagged-template emission. */
  segments: string[];
}

interface TemplateAttrResult {
  jsExpr: string;
  reactiveVars: Set<string>;
}

/**
 * Context threaded through every rewrite pass.
 *
 * Each field is optional — passes that don't need a field ignore it.
 * This avoids n-ary function signatures and keeps passes independently callable.
 */
export interface RewriteContext {
  /** Compiler error accumulator. Passes that emit diagnostics push here. */
  errors?: any[];
  /** Derived reactive variable names for derived-aware @-ref rewriting. */
  derivedNames?: Set<string> | null;
  /** Database variable name for SQL rewrite (server path). Default: "_scrml_sql"
   *  (Bun.SQL tag function — §44). */
  dbVar?: string;
  /**
   * When true, rewritePresenceGuard is skipped. Set by callers that know the
   * input is an expression-position arrow/function body (e.g. escape-hatch
   * emission for ArrowFunctionExpression). A statement-level presence guard
   * rewrite would turn `(x) => { body }` into `if (x !== null ...) { body }`
   * which is wrong when the arrow is a callback value. Bug C (6nz 2026-04-20).
   */
  skipPresenceGuard?: boolean;
  /**
   * Set by the `not` pass when it lowered an operand the segment pass cannot read (S491).
   * Until then such text kept an `is null`, no parser read it, and its `@` references were
   * rewritten token by token. It still is: only the absence test changes, not the rest of the
   * statement (the parser's printer ends `if (c) @r = 1` with a `;`, which broke `; else`).
   */
  isOpOperandLowered?: boolean;
}

// S95 Bug 2 — variant payload-field registry (mirrors emit-control-flow.ts's
// module-level _variantFields). Set per-file alongside that registry via
// `setVariantFieldsForRewriter` so the string-rewrite path (event-handler
// bodies, escape-hatch expressions) can lower bare-dot `.Variant(args)`
// constructor calls to the same canonical `{ variant, data }` tagged-object
// literal that the structured AST path emits.
//
// Without this, the legacy string-rewrite `rewriteEnumVariantAccess` matches
// the bare-dot ident as a unit variant ("Variant"), producing `"Variant"(args)`
// — a string-as-function call (runtime TypeError, the surface of Bug 2).
let _rewriterVariantFields: Map<string, string[]> | null = null;
let _rewriterVariantFieldCollisions: Set<string> | null = null;

/** S469 r3 — see emit-control-flow.ts `snapshotVariantFieldsForFile`. */
export function snapshotRewriterVariantFields(): readonly unknown[] {
  return [_rewriterVariantFields, _rewriterVariantFieldCollisions];
}
export function restoreRewriterVariantFields(snap: readonly unknown[]): void {
  _rewriterVariantFields = snap[0] as Map<string, string[]> | null;
  _rewriterVariantFieldCollisions = snap[1] as Set<string> | null;
}

export function setVariantFieldsForRewriter(
  variantFields: Map<string, string[]> | null,
  collisions?: Set<string> | null,
): void {
  _rewriterVariantFields = variantFields;
  _rewriterVariantFieldCollisions = collisions ?? null;
}

/**
 * g-server-fn-bare-dot-payload-variant — read the rewriter's per-file variant→
 * payload-field registry, applying the SAME collision policy as
 * `emit-control-flow.ts:getVariantFieldSchema` (a name present in >1 enum in the
 * file returns null → the caller falls through to the qualified `Enum.Variant`
 * dispatch). Returns the ordered declared field-name list, or null for an
 * unknown / unit / collision variant.
 *
 * Why this exists SEPARATELY from getVariantFieldSchema:
 *   - `getVariantFieldSchema` reads the emit-control-flow registry, which is
 *     populated by `setVariantFieldsForFile` — called on the CLIENT emit pass
 *     ONLY (emit-client.ts:generateClientJs). On the SERVER pass it stays null,
 *     so `emit-expr.ts:emitCall` could not resolve a bare-dot `.Variant(args)`
 *     payload constructor's field names and fell through to the broken
 *     `"Variant"(args)` string-as-function emission (runtime TypeError).
 *   - THIS registry (`_rewriterVariantFields`) is populated by
 *     `setVariantFieldsForRewriter`, which runs on BOTH passes (generateClientJs
 *     AND generateServerJs) and carries the identical `buildVariantFieldsRegistry`
 *     data, so consulting it as a fallback resolves the field names on the server
 *     pass too.
 *
 * Deliberately NOT folded into `getVariantFieldSchema`: the fail-state lowering
 * (`emit-logic.ts:emitFailExpr`) and the match / `!{}` binding-projection paths
 * ALSO read `getVariantFieldSchema` and MUST keep their existing server-pass
 * behavior (a null schema → bare-value `.data`). Only the constructor call site
 * in emit-expr opts into this fallback, so those paths remain byte-identical.
 */
export function getVariantFieldSchemaFromRewriter(variantName: string): string[] | null {
  if (!_rewriterVariantFields) return null;
  if (_rewriterVariantFieldCollisions && _rewriterVariantFieldCollisions.has(variantName)) return null;
  return _rewriterVariantFields.get(variantName) ?? null;
}

// §14.8.9 — module-level protect context, set per-file by generateServerJs (and
// cleared at the end) so the SERVER SQL-lowering pass (`rewriteSqlRefs`) can tag
// protected-origin `?{}` SELECT results with the `_scrml_protect_tag(...)`
// descriptor. `null` (the default, and the only state the CLIENT pipeline ever
// sees) means "protect inactive" — `rewriteSqlRefs` then emits byte-identical
// output. Each tag also records, into `infos`, the protected OUTPUT columns the
// query carries so generateServerJs can drain a deduped `I-PROTECT-STRIP-001`
// info diagnostic per query (never a silent strip).
interface RewriterProtectState {
  ctx: ProtectContext;
  // `skeleton` is the query's static SQL skeleton (`sqlSkeleton`) — how
  // generateServerJs matches this record to the emitted `_scrml_protect_tag`
  // site the §14.8.9 provenance flow (`protect-flow.ts`) proved STRIPPED. The
  // info fires only for a query whose row actually reached an egress sink
  // carrying an unrevealed protected column (S441).
  infos: Array<{ cols: string[] | "*"; sql: string; skeleton: string }>;
  seen: Set<string>;
}
let _rewriterProtectState: RewriterProtectState | null = null;

export function setProtectContextForRewriter(ctx: ProtectContext | null): void {
  _rewriterProtectState = ctx && ctx.protectedByTable.size > 0
    ? { ctx, infos: [], seen: new Set<string>() }
    : null;
}

/** Drain the protected-column strip records collected during this server emit. */
export function drainProtectInfosFromRewriter(): Array<{ cols: string[] | "*"; sql: string; skeleton: string }> {
  const infos = _rewriterProtectState ? _rewriterProtectState.infos : [];
  return infos;
}

/**
 * Compute the protected-origin wrap for a lowered `?{}` SELECT result and record
 * a deduped strip-info. Returns the (possibly wrapped) expression. A no-op when
 * protect is inactive or the query carries no protected column. Shared by BOTH
 * the text-rewrite SQL path (`rewriteSqlRefs`, below) and the structured
 * `emit-logic.ts` `case "sql"` path (`return ?{}.get()` / `let x = ?{}` / SSR
 * Pattern-C) so every compiler-emitted SELECT row is tagged at the SAME choke.
 */
export function protectTagSqlResult(inner: string, sqlContent: string): string {
  if (!_rewriterProtectState) return inner;
  const resolved: ProtectedColumns = resolveProtectedOutputColumns(sqlContent, _rewriterProtectState.ctx);
  if (resolved === null) return inner;
  const key = ("all" in resolved ? "*" : resolved.cols.join(",")) + "\u0000" + sqlContent.trim();
  if (!_rewriterProtectState.seen.has(key)) {
    _rewriterProtectState.seen.add(key);
    _rewriterProtectState.infos.push({
      cols: "all" in resolved ? "*" : resolved.cols,
      sql: sqlContent.trim().replace(/\s+/g, " ").slice(0, 80),
      skeleton: sqlSkeleton(sqlContent),
    });
  }
  return wrapWithProtectTag(inner, resolved);
}

// §39.4 — module-level boolean-column context, set per-file by generateServerJs
// (and cleared at the end) so the SERVER SQL-lowering pass can coerce a lowered
// `?{}` SELECT's boolean OUTPUT columns from SQLite INTEGER 1/0 back to
// true/false. `null` (the default, and the only state the CLIENT pipeline ever
// sees) means "no boolean columns" — the lowering emits byte-identical output.
let _rewriterBoolColumns: BoolColumns | null = null;

export function setBoolColumnsForRewriter(cols: BoolColumns | null): void {
  _rewriterBoolColumns = cols && cols.size > 0 ? cols : null;
}

/**
 * Coerce the boolean OUTPUT columns of a lowered `?{}` SELECT result. Returns
 * the (possibly wrapped) expression. A no-op — byte-identical — when no boolean
 * column is active or the query carries no resolvable boolean output column.
 * `single` selects the single-row helper (`.get()`/`.first()`) over the
 * array helper (`.all()` / bare). Shared by BOTH the text-rewrite SQL path
 * (`rewriteSqlRefs`, below) and the structured `emit-logic.ts` `case "sql"` path
 * so every compiler-emitted SELECT decodes booleans at the SAME choke.
 */
export function boolCoerceSqlResult(inner: string, sqlContent: string, single: boolean): string {
  if (!_rewriterBoolColumns) return inner;
  const cols = resolveBooleanOutputColumns(sqlContent, _rewriterBoolColumns);
  if (cols.length === 0) return inner;
  const colsLit = JSON.stringify(cols);
  return single
    ? `_scrml_coerce_bool_row(${inner}, ${colsLit})`
    : `_scrml_coerce_bool_cols(${inner}, ${colsLit})`;
}

// §14.8.10 — module-level tenant context, set per-file by generateServerJs (and
// cleared at the end) so the SERVER SQL-lowering pass can (a) ADD the key
// column(s) a tenant-scoped read's source filter needs to its projection and
// (b) wrap the driver's result rows in the `_scrml_tenant_scope(...)` SOURCE
// filter. `null` (the default, and the only state the CLIENT pipeline ever sees)
// means "tenant inactive" — the lowering emits byte-identical output. Records,
// into `strips`, each tenant-scoped read (for a deduped `I-TENANT-STRIP` info)
// and, into `acrosses`, each `.acrossTenants()` opt-out (for `I-TENANT-ACROSS`).
interface RewriterTenantState {
  ctx: TenantContext;
  strips: Array<{ sql: string }>;
  acrosses: Array<{ sql: string }>;
  seenStrip: Set<string>;
  seenAcross: Set<string>;
  // §14.8.10 compile-time refusals (E-TENANT-AGG / E-TENANT-WRITE), recorded at
  // THIS choke so every SQL spelling is covered; drained into errors by the caller.
  violations: Array<{ code: "E-TENANT-AGG" | "E-TENANT-WRITE" | "E-TENANT-SQL-SUBSET"; message: string; sql: string }>;
  seenViolation: Set<string>;
}
let _rewriterTenantState: RewriterTenantState | null = null;

export function setTenantContextForRewriter(ctx: TenantContext | null): void {
  _rewriterTenantState = ctx && ctx.tenantScopedTables.size > 0
    ? { ctx, strips: [], acrosses: [], seenStrip: new Set<string>(), seenAcross: new Set<string>(), violations: [], seenViolation: new Set<string>() }
    : null;
}

/** Drain the tenant-scoped read records (→ `I-TENANT-STRIP`). */
export function drainTenantStripsFromRewriter(): Array<{ sql: string }> {
  return _rewriterTenantState ? _rewriterTenantState.strips : [];
}

/** Drain the §14.8.10 compile-time refusals recorded at the lowering choke. */
export function drainTenantViolationsFromRewriter(): Array<{ code: "E-TENANT-AGG" | "E-TENANT-WRITE" | "E-TENANT-SQL-SUBSET"; message: string; sql: string }> {
  return _rewriterTenantState ? _rewriterTenantState.violations : [];
}

/** Drain the `.acrossTenants()` opt-out records (→ `I-TENANT-ACROSS`). */
export function drainTenantAcrossesFromRewriter(): Array<{ sql: string }> {
  return _rewriterTenantState ? _rewriterTenantState.acrosses : [];
}

function _recordTenantStrip(sqlContent: string): void {
  if (!_rewriterTenantState) return;
  const key = sqlContent.trim();
  if (_rewriterTenantState.seenStrip.has(key)) return;
  _rewriterTenantState.seenStrip.add(key);
  _rewriterTenantState.strips.push({ sql: sqlContent.trim().replace(/\s+/g, " ").slice(0, 80) });
}

function _recordTenantAcross(sqlContent: string): void {
  if (!_rewriterTenantState) return;
  const key = sqlContent.trim();
  if (_rewriterTenantState.seenAcross.has(key)) return;
  _rewriterTenantState.seenAcross.add(key);
  _rewriterTenantState.acrosses.push({ sql: sqlContent.trim().replace(/\s+/g, " ").slice(0, 80) });
}

const _identityScope = (rowsExpr: string): string => rowsExpr;

/**
 * §14.8.10 — does this `?{}` SQL touch a tenant-scoped table (comments and string
 * literals excluded)? For an emit path that issues SQL WITHOUT going through
 * `_lowerTenantForQuery` (the §8.10 loop hoist): such a path must not run a query
 * the source filter would have scoped — it falls back to the scoped lowering.
 * `false` when the tenant floor is inactive (and for every client-side emit).
 */
export function tenantFloorTouchesSql(sqlContent: string): boolean {
  return _rewriterTenantState !== null && sqlMentionsTenantTable(sqlContent, _rewriterTenantState.ctx);
}

/**
 * §14.8.10 per-query lowering, shared by BOTH the text-rewrite SQL path
 * (`rewriteSqlRefs`) and the structured `emit-logic.ts` `case "sql"` path so
 * every compiler-emitted query is scoped at the SAME choke.
 *
 * A row-producing READ of a tenant-scoped table — whatever its terminator
 * (`.all()`, `.get()`, `.run()`, or a bare `?{}` used as a value) — gets its key
 * column(s) added to the projection and a `tenantScope` wrapper the caller applies
 * to the driver's ROW ARRAY (`await sql`…``), BEFORE `.get()` takes `[0]` and
 * before any §14.8.9 / §39.4 per-row wrapper. A WRITE gets `tenant_id` injected
 * into an injectable INSERT (the E-TENANT-WRITE / E-TENANT-AGG hard-fails fire
 * from the emit-server source scan, not here). `.acrossTenants()` suppresses both
 * (audited as I-TENANT-ACROSS). A no-op when tenant is inactive.
 */
export function _lowerTenantForQuery(
  sqlContent: string,
  isAcross: boolean,
  dbVar?: string,
): { effectiveSql: string; tenantScope: (rowsExpr: string) => string } {
  const identity = { effectiveSql: sqlContent, tenantScope: _identityScope };
  if (!_rewriterTenantState) return identity;
  const st = _rewriterTenantState;
  const violation = tenantFloorViolation(sqlContent, isAcross, st.ctx);
  if (violation !== null) {
    const key = violation.code + "::" + sqlContent.trim();
    if (!st.seenViolation.has(key)) {
      st.seenViolation.add(key);
      st.violations.push({ ...violation, sql: sqlContent });
    }
  }
  if (isAcross) {
    // The opt-out is only meaningful (and only audited) for a query that WOULD
    // have been tenant-scoped or refused; a `.acrossTenants()` on a non-tenant
    // query is inert.
    if (tenantAcrossIsAudited(sqlContent, st.ctx)) _recordTenantAcross(sqlContent);
    return identity;
  }
  if (violation !== null) return identity; // refused at compile (recorded above).
  const scoping: TenantScoping = resolveTenantScoping(sqlContent, st.ctx);
  if (scoping !== null) {
    if (scoping.kind === "agg" || scoping.kind === "outside") return identity; // refused at compile.
    _recordTenantStrip(sqlContent);
    return {
      effectiveSql: rewriteSelectAddTenantId(sqlContent, scoping),
      tenantScope: (rowsExpr: string) => wrapWithTenantScope(rowsExpr, scoping),
    };
  }
  // Write path (S452 r3) — a subset INSERT gets `tenant_id` injected; a subset
  // UPDATE / DELETE gets `AND tenant_id = <active tenant>` on its parenthesized
  // WHERE. Every other write was refused above (E-TENANT-WRITE / -SQL-SUBSET).
  const write = classifyTenantWrite(sqlContent, st.ctx);
  if (write && write.kind === "insert-inject") {
    return { effectiveSql: rewriteInsertAddTenantId(sqlContent, _TENANT_AMBIENT_EXPR, st.ctx, dbVar), tenantScope: _identityScope };
  }
  if (write && write.kind === "filter-inject") {
    return { effectiveSql: rewriteWriteAddTenantFilter(sqlContent, _TENANT_AMBIENT_EXPR, st.ctx, dbVar), tenantScope: _identityScope };
  }
  return identity;
}

/**
 * A single rewrite pass. Takes the current expression string and an optional
 * context, returns the transformed string.
 */
type RewritePass = (input: string, ctx: RewriteContext) => string;

// ---------------------------------------------------------------------------
// rewriteReactiveRefs
// ---------------------------------------------------------------------------

/**
 * Rewrite `@varName` reactive references to runtime getter calls. `tokensOnly`: do not try the
 * parser (see `RewriteContext.isOpOperandLowered`).
 */
export function rewriteReactiveRefs(expr: string, derivedNames: Set<string> | null = null, tokensOnly = false): string {
  if (!expr || typeof expr !== "string") return expr;

  const astRewrite = tokensOnly ? null : rewriteReactiveRefsAST(expr, derivedNames);
  if (astRewrite?.ok) return astRewrite.result;

  const hasDerived = derivedNames && derivedNames.size > 0;

  const result: string[] = [];
  let inString: string | null = null;
  let i = 0;
  let segStart = 0;

  while (i < expr.length) {
    const ch = expr[i];

    if (inString === null) {
      if (ch === '"' || ch === "'" || ch === '`') {
        const segment = expr.slice(segStart, i);
        result.push(_rewriteSegment(segment, hasDerived ? derivedNames : null));
        inString = ch;
        segStart = i;
      }
    } else {
      if (ch === '\\') {
        i++;
      } else if (ch === inString) {
        result.push(expr.slice(segStart, i + 1));
        inString = null;
        segStart = i + 1;
      }
    }
    i++;
  }

  const remaining = expr.slice(segStart);
  if (inString === null) {
    result.push(_rewriteSegment(remaining, hasDerived ? derivedNames : null));
  } else {
    result.push(remaining);
  }

  return result.join("");
}

function _rewriteSegment(segment: string, derivedNames: Set<string> | null): string {
  if (!derivedNames) {
    return segment.replace(/@([A-Za-z_$][A-Za-z0-9_$]*)/g, '_scrml_reactive_get("$1")');
  }
  return segment.replace(/@([A-Za-z_$][A-Za-z0-9_$]*)/g, (_, name: string) => {
    if (derivedNames.has(name)) {
      return `_scrml_derived_get("${name}")`;
    }
    return `_scrml_reactive_get("${name}")`;
  });
}

// ---------------------------------------------------------------------------
// extractSqlParams
// ---------------------------------------------------------------------------

/**
 * Extract `${expr}` interpolations from a SQL template literal string.
 *
 * Returns three views of the input:
 *   - `params`  — the captured `${expr}` payloads, in order
 *   - `sql`     — legacy `?N` placeholder form (kept for emit-control-flow's
 *                 dynamic IN-list emitter, which builds runtime SQL strings
 *                 then binds via `sql.unsafe(rawSql, paramArray)`)
 *   - `segments` — the static text between params; `segments.length` is
 *                  always `params.length + 1`. Used to rebuild a Bun.SQL
 *                  tagged-template literal in `buildTaggedTemplate()`.
 */
export function extractSqlParams(sqlContent: string): SqlParams {
  const params: string[] = [];
  const segments: string[] = [];
  let sql = "";
  // §52.15.5 (S255) — bind ONLY the LIVE (code-context) `${...}` interpolations.
  // A `${}` inside a comment / string literal / quoted identifier / dollar-quoted
  // body is INERT SQL text (round-3 defects 2/3/5): it stays in the segment text
  // (buildTaggedTemplate's `escSeg` escapes its `${` so it renders as literal SQL,
  // never a JS interpolation) so it is NEVER emitted as a bound `$N` param — which
  // would 500 with a Postgres bind-count mismatch. This is the SAME lexer the
  // classifier (collect.ts) uses, so param emit and classification cannot diverge.
  const live = liveSqlInterpolations(sqlContent);
  let cursor = 0;
  for (const interp of live) {
    const seg = sqlContent.slice(cursor, interp.start);
    segments.push(seg);
    sql += seg + `?${params.length + 1}`;
    params.push(interp.expr);
    cursor = interp.end;
  }
  const tail = sqlContent.slice(cursor);
  segments.push(tail);
  sql += tail;

  return { sql, params, segments };
}

// ---------------------------------------------------------------------------
// buildTaggedTemplate
// ---------------------------------------------------------------------------

/**
 * Build a Bun.SQL tagged-template invocation from extracted params.
 *
 *   buildTaggedTemplate("sql", ["SELECT * FROM u WHERE id = ", ""], ["id"])
 *     → "sql`SELECT * FROM u WHERE id = ${id}`"
 *
 * The template body is a raw template literal — `${param}` slots are
 * preserved as JS interpolations so Bun.SQL binds each as a positional
 * parameter (§44.5: bound, never string-interpolated).
 *
 * Static text inside `segments` may legitimately contain backticks or
 * `${` sequences if the developer wrote a quoted SQL identifier or an
 * escaped sequence. We escape both so the generated template is a
 * syntactically valid JS template literal regardless of input.
 */
export function buildTaggedTemplate(
  dbVar: string,
  segments: string[],
  params: string[],
): string {
  const escSeg = (s: string): string =>
    s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");

  if (params.length === 0) {
    return `${dbVar}\`${escSeg(segments[0] ?? "")}\``;
  }
  let out = `${dbVar}\`${escSeg(segments[0] ?? "")}`;
  for (let k = 0; k < params.length; k++) {
    out += `\${${params[k]}}${escSeg(segments[k + 1] ?? "")}`;
  }
  out += "`";
  return out;
}

// ---------------------------------------------------------------------------
// rewriteSqlRefs
// ---------------------------------------------------------------------------

/**
 * Rewrite `?{`...`}.method()` and bare `?{`...`}` inline SQL blocks to
 * Bun.SQL tagged-template invocations (SPEC §44).
 *
 * Method mapping (§44.3):
 *   `.all()` (or bare `?{}`) → `await dbVar`...``         (returns Row[])
 *   `.get()` / `.first()`    → `(await dbVar`...`)[0] ?? null`  (Row | null)
 *   `.run()`                 → `await dbVar`...``         (return value unused)
 *   `.prepare()`             → E-SQL-006 compile error    (§44.3)
 *   bare `?{...}` (no chain) → `await dbVar.unsafe(SQL[, params])` (DDL paths)
 *
 * `${expr}` interpolations are preserved as JS template-literal slots
 * (Bun.SQL binds them as positional parameters per §44.5 — never string-
 * interpolated). When this rewrite runs after rewriteReactiveRefs / on
 * the server path, the param expressions may already be `_scrml_body[..]`
 * lookups; the tagged-template form works identically for both.
 *
 * §8.9.5: `.nobatch()` is a compile-time marker with no runtime effect.
 * It is stripped from both call positions before the main rewrite.
 *
 * WHICH TEXT IS A QUERY (S457, `g-rewrite-sql-refs-lowers-inside-js-literals-s456`): only the
 * sites `sqlSitesInExpressionText` reports — a `?{` in CODE context, read by the same scanner the
 * §8.1.2 / §14.8.10 compile checks read (`sql-in-expression-text.ts`). A `?{` inside a JS string,
 * a comment, a regular-expression literal or template-literal TEXT is data and is left exactly as
 * written. Before, whole-text regexes lowered it anyway — `x == "?{\`SELECT 1; DELETE FROM log\`}"`
 * compiled clean (the checks skip literals) and emitted a broken string; two readers of one text.
 * Each site is lowered on its own, with its own chain (`.nobatch()` / `.acrossTenants()` are read
 * from that site's chain only, never from other text).
 */
export function rewriteSqlRefs(
  expr: string,
  dbVar: string = fallbackSqlHandle(),
  errors?: any[],
): string {
  if (!expr || typeof expr !== "string") return expr;
  const sites = sqlSitesInExpressionText(expr);
  if (sites.length === 0) return expr;
  let out = "";
  let cursor = 0;
  for (const site of sites) {
    // The site's chain: the `.name()` calls directly after its `}` (the shape the lowering
    // reads; whitespace between them as the earlier whole-text pattern allowed).
    //
    // S462 P0 (sql-chain-truncation) — only the SQL chain METHODS are the site's
    // chain (the set the structured paths read: sql-attempt.ts `sqlQueryExprShape`,
    // ast-builder `SQL_CHAIN_METHOD_NAMES`). Pre-fix any `.word()` was taken —
    // `.all().reverse()` lowered `reverse` as a terminator and appended it to the
    // un-parenthesized driver call. The lowered site is PARENTHESIZED so whatever
    // follows applies to the QUERY'S VALUE, as written: unwrapped,
    // `?{…}.get().name` became `(await q)[0] ?? null.name` (the WHOLE ROW whenever
    // a row exists) and `?{…}.all().length` became `await q.length` (the length
    // of the query object, awaited).
    const chain = /^(?:\s*\.(?:all|get|first|run|prepare|nobatch|acrossTenants)\(\s*\))*/.exec(expr.slice(site.end))![0];
    // A site that IS the whole text keeps its bare form (nothing can bind to it).
    const lowered = lowerSqlSite(site.body, chain, dbVar, errors);
    const whole = expr.slice(0, site.at).trim() === "" && expr.slice(site.end + chain.length).trim() === "";
    out += expr.slice(cursor, site.at) + (whole ? lowered : `(${lowered})`);
    cursor = site.end + chain.length;
  }
  return out + expr.slice(cursor);
}

/**
 * Lower ONE text-path `?{}` site — `?{` + backtick + `sqlContent` + backtick + `}` followed by
 * `chain` — to its driver call (the per-site body of `rewriteSqlRefs`).
 */
function lowerSqlSite(
  sqlContent: string,
  chain: string,
  dbVar: string,
  errors?: any[],
): string {
  // §8.9.5: strip `.nobatch()` from either chain position.
  //   ?{...}.nobatch().get()  →  ?{...}.get()
  //   ?{...}.get().nobatch()  →  ?{...}.get()
  let rest = chain.replace(/\.nobatch\(\)/g, "");

  // §14.8.10 — read + strip `.acrossTenants()` (the sole loud tenant opt-out;
  // mirror of `.nobatch()`). A query whose chain carries `.acrossTenants()` has
  // the tenant floor SUPPRESSED (and `I-TENANT-ACROSS` fires). The marker has no
  // runtime effect and is stripped from both positions.
  const across = /\.\s*acrossTenants\s*\(\s*\)/.test(rest);
  if (across) rest = rest.replace(/\.\s*acrossTenants\s*\(\s*\)/g, "");

  const methodCall = /^\.(\w+)\(\)/.exec(rest);
  if (methodCall) {
    const after = rest.slice(methodCall[0].length);
    const lowered = lowerSqlMethodSite(sqlContent, methodCall[1]!, across, dbVar, errors);
    return after ? `(${lowered})${after}` : lowered;
  }
  return rest ? `(${lowerSqlBareSite(sqlContent, across, dbVar)})${rest}` : lowerSqlBareSite(sqlContent, across, dbVar);
}

/** `?{…}.method()` — the chained form (see `rewriteSqlRefs`). */
function lowerSqlMethodSite(
  sqlContent: string,
  method: string,
  across: boolean,
  dbVar: string,
  errors?: any[],
): string {
  // §44.3: `.prepare()` is removed from Bun.SQL. Bound-statement caching
  // is handled internally — surface E-SQL-006 at compile time.
  if (method === "prepare") {
    if (errors) {
      errors.push(new CGError(
        "E-SQL-006",
        `E-SQL-006: \`.prepare()\` is removed in Bun.SQL — use bare \`?{...}\` or \`.all()\`/\`.get()\`/\`.run()\` (§44.3). Bun.SQL caches prepared statements internally.`,
        { start: 0, end: 0 },
      ));
    }
    // Emit a compile-error marker so the JS still parses (defense in depth)
    // but any runtime execution surfaces the issue immediately.
    return `(()=>{throw new _scrml_g.Error(${JSON.stringify("E-SQL-006: .prepare() is removed in Bun.SQL (§44.3) — use .all()/.get()/.run() or bare ?{}")})})()`;
  }

  // §14.8.10 — a tenant-scoped READ (any terminator): the key column(s) are
  // added to the projection and the driver's rows are filtered to the active
  // tenant at the SOURCE (`tenantScope`, innermost — before `.get()` takes its
  // first row and before the §14.8.9 / §39.4 per-row wrappers). A write: an
  // injectable INSERT gets `tenant_id` (the hard-fail codes fire from the
  // emit-server scan).
  const { effectiveSql, tenantScope } = _lowerTenantForQuery(sqlContent, across, dbVar);
  // §8.1.2 (S456) — defence in depth: a multi-statement body never reaches the driver.
  if (!sqlHoldsOneStatement(effectiveSql)) return refuseMultipleStatements(effectiveSql, sqlContent);
  const { params, segments } = extractSqlParams(effectiveSql);
  const tagged = buildTaggedTemplate(dbVar, segments, params);
  // §8.1.2 (S456 fix round F1) — judge the tagged template AS EMITTED: its quasis (the SQL
  // text JS will send) must be the segments read above, holding one statement.
  // §14.8.10 item (1) (S457) — the same text, held to the program-body statement allow-list at
  // the lowering (g-sql-checker-and-lowering-read-different-text-s457).
  const { verdict: _verdict, refusal: _refusal } = judgeDriverCallDetail(tagged, segments);
  if (_verdict !== "ok") {
    if (_verdict === "text-not-read" && errors) errors.push(new CGError("E-SQL-001", SQL_TEXT_NOT_READ_MESSAGE, { start: 0, end: 0 }));
    if (_refusal) recordProgramStatementRefusal(_refusal, sqlContent);
    return refusedDriverCallExpr(_verdict, _refusal);
  }
  const rows = tenantScope(`await ${tagged}`);

  // .get() and .first() — single-row helpers (§44.3 .get() returns Row | not).
  // .first() is preserved as a back-compat alias for code emitted before §44
  // was finalized. Both produce `(await sql`...`)[0] ?? null` — the first row
  // AFTER the tenant filter. `sqlContent` (the ORIGINAL) resolves protected
  // columns; the floor-added key column is not a protected concern.
  if (method === "get" || method === "first") {
    return protectTagSqlResult(boolCoerceSqlResult(`(${rows})[0] ?? null`, sqlContent, true), sqlContent);
  }

  // .all() (Row[]) emits the bare await form; §14.8.9 tags each row.
  if (method === "all") {
    return protectTagSqlResult(boolCoerceSqlResult(rows, sqlContent, false), sqlContent);
  }

  // .run() and any other terminator. ⚑ S443 round 6: this path used to be left
  // untagged on the premise that `.run()` discards its result — but the value
  // is the driver's result ARRAY, and `const r = ?{`SELECT * …`}.run(); return r`
  // or `UPDATE … RETURNING *` via `.run()` served `passwordHash` (measured). Every
  // terminator's result is tagged; a statement with no protected output
  // (plain INSERT/UPDATE/DELETE, DDL) resolves to no tag and emits unchanged.
  // The same holds for the §14.8.10 source filter (a `.run()` of a SELECT).
  return protectTagSqlResult(rows, sqlContent);
}

/**
 * Bare `?{`...`}` form — typically static DDL (`CREATE TABLE ...`) or a
 * dropped-value statement. Routes through `dbVar.unsafe()` so dynamically-
 * built SQL strings are accepted, with params (if any) passed as a bound
 * array (Bun.SQL binds them per §44.5).
 */
function lowerSqlBareSite(sqlContent: string, across: boolean, dbVar: string): string {
  // §14.8.10 — a bare INSERT into a tenant-scoped table gets `tenant_id`
  // injected; a bare SELECT of one is filtered at the source like every read.
  const { effectiveSql, tenantScope } = _lowerTenantForQuery(sqlContent, across, dbVar);
  // §8.1.2 (S456) — defence in depth: a multi-statement body never reaches the driver.
  if (!sqlHoldsOneStatement(effectiveSql)) return refuseMultipleStatements(effectiveSql, sqlContent);
  const { sql, params, segments } = extractSqlParams(effectiveSql);
  // ⚑ S443 round 6: a bare `?{`SELECT * …`}` used as a VALUE is the driver's row
  // array — tag it like every other lowering (measured: it served `passwordHash`).
  // One array element per slot: each payload is parenthesized, so a comma inside one
  // (`${a, b}` — the comma operator, which the tagged-template path evaluates to `b`)
  // stays ONE bound value instead of becoming two (S457: "expected 2 values, received 3").
  const call = params.length === 0
    ? `${dbVar}.unsafe(${JSON.stringify(sql)})`
    : `${dbVar}.unsafe(${JSON.stringify(sql)}, [${params.map((p) => `(${p})`).join(", ")}])`;
  // §8.1.2 + §14.8.10 item (1) (S457) — judge the `.unsafe` call AS EMITTED, like the tagged
  // form: one statement, and on the program-body allow-list (`ATTACH DATABASE` reached the
  // driver through this path — g-sql-checker-and-lowering-read-different-text-s457).
  const { verdict: _verdict, refusal: _refusal } = judgeDriverCallDetail(call, segments);
  if (_verdict !== "ok") {
    if (_refusal) recordProgramStatementRefusal(_refusal, sqlContent);
    return refusedDriverCallExpr(_verdict, _refusal);
  }
  return protectTagSqlResult(tenantScope(`await ${call}`), sqlContent);
}

// ---------------------------------------------------------------------------
// rewriteNavigateCalls
// ---------------------------------------------------------------------------

/**
 * Rewrite `navigate(path)` calls to the runtime navigation function.
 *
 * `soft` (the CLIENT pipeline) lowers to the §20.8 soft-navigation engine —
 * `_scrml_navigate_soft(path)` — mirroring the structured emit-expr lowering, so
 * a client navigate reached through the STRING fallback (e.g. a `match` value-arm
 * result, `.Home :> navigate("/x")`) soft-navs instead of full-reloading
 * (navigate-wave1b divergence #4). An explicit `.Hard`/`.Soft` modifier is
 * honored + stripped (never forwarded as a runtime arg). The SERVER pipeline
 * (`soft` false) lowers to `_scrml_server_navigate(path, origin)` — the §20.1 302 that ends
 * the server function (S473).
 */
export function rewriteNavigateCalls(expr: string, soft = false, errors?: any[]): string {
  if (!expr || typeof expr !== "string") return expr;
  // SERVER (S473, §20.1): every variant is the hard navigation that ends the server function —
  // `_scrml_server_navigate(path, origin)` (server-navigate.ts), the `.Hard`/`.Soft` modifier
  // stripped (it used to be forwarded verbatim: `_scrml_navigate("/x", .Hard)` is not JS) and
  // the literal origin passed for the open-redirect guard. Same per-call balance-parse as the
  // client arm below.
  if (!soft) {
    let sOut = "";
    let sLast = 0;
    for (const site of _navigateCallSites(expr)) {
      if (site.start < sLast) continue; // inside a call already lowered
      const parsed = _navBalanceArgs(expr, site.openIdx);
      if (!parsed) continue;
      const args = parsed.args.filter((a) => {
        const norm = a.replace(/\s+/g, "");
        return norm !== ".Hard" && norm !== ".Soft";
      });
      const pathText = (args[0] ?? "").trim();
      if (pathText === "" && errors) {
        // §20.1 — no destination. The type system fires this for a structured call; a call that
        // reaches this string lowering is reported here rather than silently doing nothing.
        errors.push(new CGError(
          "E-NAV-NO-PATH",
          "E-NAV-NO-PATH: `navigate(...)` requires a path argument (§20.1). The first argument is the destination URL; " +
          "`.Hard` / `.Soft` is an OPTIONAL second-position navigation-type modifier, not a path. Write `navigate(\"/path\")`.",
          { start: 0, end: 0 },
        ));
      }
      sOut += expr.slice(sLast, site.start) + (pathText === "" ? "(void 0)" : serverNavigateCall(pathText, navigateFixedOriginOfText(pathText)));
      sLast = parsed.closeIdx + 1;
    }
    return sOut + expr.slice(sLast);
  }
  // CLIENT: lower EACH navigate() call INDEPENDENTLY. A regex `([\s\S]*?)` for the
  // `.Hard`/`.Soft` modifier can span an intervening navigate() call (two calls in
  // one expression — e.g. a `match` value-arm — would cross-contaminate: the plain
  // nav becomes hard, the `.Hard` becomes soft → the forced server redirect never
  // runs). So balance-parse each call's args and inspect only ITS last arg.
  let out = "";
  let last = 0;
  for (const site of _navigateCallSites(expr)) {
    if (site.start < last) continue; // inside a call already lowered (resume AFTER it)
    const parsed = _navBalanceArgs(expr, site.openIdx);
    if (!parsed) continue; // unbalanced — leave the text as-is
    const argc = parsed.args.length;
    const lastArg = argc > 0 ? parsed.args[argc - 1].trim() : "";
    // S239 verify-#1 (mode-inversion): the `match` value-arm path re-serializes the
    // `.Hard`/`.Soft` bare-dot modifier with an INTERIOR SPACE (". Hard") by the time
    // this scanner runs, so a bare `lastArg === ".Hard"` never matched — a forced-hard
    // `navigate(path, .Hard)` inside a match arm silently SOFT-navved (a logout /
    // auth-boundary redirect downgraded to an in-place swap — security-adjacent).
    // Normalize interior whitespace before the modifier match. `keep` still uses the
    // ORIGINAL args, so a path arg is never altered, and a comparison to ".Hard" can
    // never strip a legitimate string path (a quoted "..." never normalizes to .Hard).
    const lastArgNorm = lastArg.replace(/\s+/g, "");
    let fn = "_scrml_navigate_soft";
    let keep = parsed.args;
    if (lastArgNorm === ".Hard") { fn = "_scrml_navigate"; keep = parsed.args.slice(0, -1); }
    else if (lastArgNorm === ".Soft") { fn = "_scrml_navigate_soft"; keep = parsed.args.slice(0, -1); }
    out += expr.slice(last, site.start) + fn + "(" + keep.join(",") + ")";
    last = parsed.closeIdx + 1;
  }
  out += expr.slice(last);
  return out;
}

/**
 * The `navigate(` CALL sites of `expr`: `start` is the index of the `navigate` word, `openIdx`
 * that of its `(`. Only a bare `navigate` identifier in code counts — not a member call
 * (`router.navigate(`), not a longer name (`$navigate(`, `_scrml_navigate(`), and nothing inside
 * a string, a template literal's text (its `${…}` code IS scanned) or a comment. (S473 review F7:
 * the former `\bnavigate\s*\(` regex rewrote all of those.)
 */
function _navigateCallSites(expr: string): Array<{ start: number; openIdx: number }> {
  const sites: Array<{ start: number; openIdx: number }> = [];
  // Frames: "code" (with a brace depth, for a template's `${ }`) or "tpl" (template text).
  const frames: Array<{ kind: "code" | "tpl"; depth: number }> = [{ kind: "code", depth: 0 }];
  const isIdent = (c: string | undefined) => c !== undefined && /[\w$]/.test(c);
  let i = 0;
  while (i < expr.length) {
    const top = frames[frames.length - 1];
    const c = expr[i];
    if (top.kind === "tpl") {
      if (c === "\\") { i += 2; continue; }
      if (c === "`") { frames.pop(); i++; continue; }
      if (c === "$" && expr[i + 1] === "{") { frames.push({ kind: "code", depth: 0 }); i += 2; continue; }
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < expr.length && expr[i] !== c) i += expr[i] === "\\" ? 2 : 1;
      i++;
      continue;
    }
    if (c === "`") { frames.push({ kind: "tpl", depth: 0 }); i++; continue; }
    if (c === "/" && expr[i + 1] === "/") { const nl = expr.indexOf("\n", i); i = nl === -1 ? expr.length : nl; continue; }
    if (c === "/" && expr[i + 1] === "*") { const end = expr.indexOf("*/", i + 2); i = end === -1 ? expr.length : end + 2; continue; }
    if (c === "{") { top.depth++; i++; continue; }
    if (c === "}") {
      if (top.depth === 0 && frames.length > 1) frames.pop();
      else top.depth--;
      i++;
      continue;
    }
    if (c === "n" && expr.startsWith("navigate", i) && !isIdent(expr[i - 1]) && !isIdent(expr[i + 8])) {
      let back = i - 1;
      while (back >= 0 && /\s/.test(expr[back])) back--;
      let j = i + 8;
      while (j < expr.length && /\s/.test(expr[j])) j++;
      if (expr[back] !== "." && expr[j] === "(") sites.push({ start: i, openIdx: j });
      i += 8;
      continue;
    }
    i++;
  }
  return sites;
}

/**
 * Balance-parse a parenthesized argument list starting at `openIdx` (the `(`).
 * Returns the matching-`)` index + the top-level argument substrings (comma-split
 * at depth 1, skipping commas/parens inside strings/templates/nested brackets), or
 * null when unbalanced. Used by the client navigate() lowering so each call's
 * modifier is read from ITS OWN args, never across an intervening call.
 */
function _navBalanceArgs(str: string, openIdx: number): { closeIdx: number; args: string[] } | null {
  let depth = 0;
  let argStart = openIdx + 1;
  const args: string[] = [];
  let quote: string | null = null;
  for (let i = openIdx; i < str.length; i++) {
    const c = str[i];
    if (quote) {
      if (c === "\\") { i++; continue; }        // skip escaped char
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if (c === "(" || c === "[" || c === "{") { depth++; continue; }
    if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) {
        const tail = str.slice(argStart, i);
        // Only push a trailing arg when the list is non-empty (navigate() → []).
        if (args.length > 0 || tail.trim() !== "") args.push(tail);
        return { closeIdx: i, args };
      }
      continue;
    }
    if (c === "," && depth === 1) { args.push(str.slice(argStart, i)); argStart = i + 1; }
  }
  return null; // unbalanced
}

// ---------------------------------------------------------------------------
// rewriteTransitionCalls (§14.12.6 — S131 HU-2 hybrid)
// ---------------------------------------------------------------------------

/**
 * §14.12.6.3 — `transition(<binding>)` is a compile-time-only marker for
 * lifecycle-annotated value progression. The type-system walker
 * (`checkLifecycleBindingAccess` in type-system.ts) consumes it symbolically
 * to advance per-binding transition state; the call MUST emit zero runtime
 * code.
 *
 * This pass strips every `transition(<ident>)` call from the rewritten
 * expression text. The shape is a function-call with a single bare-identifier
 * argument; complex argument forms (`transition(foo.bar)`, `transition(x +
 * y)`) are NOT recognised because the type-system surface restricts the
 * argument to a simple binding identifier (per §14.12.6.3).
 *
 * Behaviour:
 *   - `transition(x)` → `` (empty string at the call site; the statement
 *     position becomes empty — surrounding statement-separator semicolons or
 *     newlines remain intact)
 *   - `transition(  x  )` → `` (whitespace-tolerant)
 *   - `transition(x.y)` / `transition(x, y)` / `transition(foo(z))` —
 *     NOT MATCHED — the simple-ident regex declines, the call survives. This
 *     is a safe fall-through (the type-system surface forbids these shapes;
 *     a non-ident argument would be a programmer error rather than a hidden
 *     semantic). If a future SPEC amendment broadens the argument shape, this
 *     pass extends correspondingly.
 *
 * MUST run BEFORE rewriteReactiveRefs so the bare identifier inside the call
 * isn't first rewritten to a `_scrml_reactive_get(...)` form (which would
 * defeat the simple-ident match).
 */
export function rewriteTransitionCalls(expr: string): string {
  if (!expr || typeof expr !== "string" || !expr.includes("transition")) return expr;
  // S478 — code only (`replaceInCode`): `transition(x)` in a string is text, not a call.
  return replaceInCode(expr, /\btransition\s*\(\s*[A-Za-z_$][A-Za-z0-9_$]*\s*\)\s*;?/g, "");
}

// ---------------------------------------------------------------------------
// rewriteReplayCalls
// ---------------------------------------------------------------------------

/**
 * §51.14 — rewrite `replay(@target, @log)` and `replay(@target, @log, index)`
 * to the runtime primitive `_scrml_replay`. The target @-ref becomes a string
 * (the encoded var name), the log @-ref becomes a `_scrml_reactive_get(...)`
 * call (consistent with how other reactive args are passed through).
 *
 * Shapes emitted:
 *   replay(@order, @log)          → _scrml_replay("order", _scrml_reactive_get("log"))
 *   replay(@order, @log, 3)       → _scrml_replay("order", _scrml_reactive_get("log"), 3)
 *   replay(@order, @log, n * 2)   → _scrml_replay("order", _scrml_reactive_get("log"), n * 2)
 *
 * MUST run BEFORE rewriteReactiveRefs so the first arg (@target) is still a
 * raw @-ref at match time — we want its name, not its runtime value.
 *
 * Third-arg parsing is character-level (not regex) because the index
 * expression may itself contain parens / commas / method calls. We match
 * the `replay(@X, @Y` prefix with a regex, then seek the remainder with a
 * paren-balance scan.
 */
export function rewriteReplayCalls(expr: string): string {
  if (!expr || typeof expr !== "string" || !expr.includes("replay")) return expr;
  // Prefix pattern: `replay(@target, @log` with optional whitespace.
  // S478 — matched and paren-balanced on the CODE-ONLY view (`codeOnlyView`): `replay(@a, @b)`
  // in a string is text, and a `(` / `)` in a string argument cannot unbalance the call.
  const view = codeOnlyView(expr);
  const prefixRe = /\breplay\s*\(\s*@([A-Za-z_$][A-Za-z0-9_$]*)\s*,\s*@([A-Za-z_$][A-Za-z0-9_$]*)\s*/g;
  const out: string[] = [];
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = prefixRe.exec(view)) !== null) {
    const matchStart = m.index;
    const matchEnd = prefixRe.lastIndex;
    const targetName = m[1];
    const logName = m[2];
    // At matchEnd we expect either `)` (two-arg form) or `,` followed by an
    // index expression, then `)`. Do a paren-balance scan to find the
    // closing `)` of the replay call.
    let i = matchEnd;
    if (i >= expr.length) break;
    let replayBody = "";
    if (view[i] === ")") {
      // Two-arg form: replay(@X, @Y)
      replayBody = `_scrml_replay("${targetName}", _scrml_reactive_get("${logName}"))`;
      i++;
    } else if (view[i] === ",") {
      // Three-arg form: skip the comma, find the matching `)`.
      i++;
      const exprStart = i;
      let depth = 1;  // we're inside the replay( call, one level deep
      let found = -1;
      while (i < expr.length) {
        const ch = view[i];
        if (ch === "(") depth++;
        else if (ch === ")") {
          depth--;
          if (depth === 0) { found = i; break; }
        }
        i++;
      }
      if (found < 0) {
        // Unbalanced parens — leave the match alone. Downstream compile will
        // surface a parse error with source context.
        out.push(expr.slice(lastIdx, matchEnd));
        lastIdx = matchEnd;
        continue;
      }
      const indexExpr = expr.slice(exprStart, found).trim();
      replayBody = `_scrml_replay("${targetName}", _scrml_reactive_get("${logName}"), ${indexExpr})`;
      i = found + 1;
    } else {
      // Unrecognized character after `replay(@X, @Y` — not a replay call we
      // can rewrite. Skip this match and let the rest of the pipeline handle
      // whatever it is.
      out.push(expr.slice(lastIdx, matchEnd));
      lastIdx = matchEnd;
      continue;
    }
    out.push(expr.slice(lastIdx, matchStart));
    out.push(replayBody);
    lastIdx = i;
    prefixRe.lastIndex = i;
  }
  out.push(expr.slice(lastIdx));
  return out.join("");
}

// ---------------------------------------------------------------------------
// rewriteResetCalls
// ---------------------------------------------------------------------------

/**
 * §6.8.2 — rewrite `reset(@target)` to the runtime helper `_scrml_reset("target")`
 * in RAW-STRING body positions (statement-bodied `cleanup` / `on <event>` handlers).
 *
 * In a STRUCTURED position the parser produces a `reset-expr` node and
 * emit-expr.ts lowers it (→ `_scrml_reset("<key>")`, cs-prefixed downstream by
 * renameCellAccessors). But a statement-bodied `cleanup(() => { reset(@x) })` or
 * `onclick=${ if (...) { reset(@x) } }` has no ExprNode — it takes the raw-text
 * fallback (rewriteExprWithDerived), which carried preserving pre-passes for
 * `transition` and `replay` but NONE for `reset`. Without this pass the generic
 * `@x → _scrml_reactive_get("x")` rewrite (Pass 10) clobbers the arg while the
 * bare `reset` identifier survives undefined → `reset(_scrml_cs_reactive_get("x"))`
 * → ReferenceError when the handler fires (g-cleanup-onclick-raw-body-keyword-call-dangling-ref).
 *
 * This pass makes the raw-text path produce the SAME output as the structured
 * path. It is the exact sibling of rewriteReplayCalls / rewriteTransitionCalls.
 *
 * Shapes emitted (§6.8.2 canonical targets; mirror emit-expr.ts `reset-expr`):
 *   reset(@cell)            → _scrml_reset("cell")
 *   reset(@compound.field)  → _scrml_reset("compound.field")   (multi-level OK, §6.3.5)
 *
 * MUST run BEFORE rewriteReactiveRefs so the @-target is still literal at match
 * time (we want its name as a string, not its runtime value). Non-canonical
 * shapes (a non-`@` arg, extra args) are left untouched — the structured path
 * rejects them via E-RESET-INVALID-TARGET; here they fall through, exactly as
 * replay/transition leave their non-canonical forms alone. The negative
 * lookbehind excludes member calls (`obj.reset(...)`) and the already-lowered
 * `_scrml_reset(...)`, mirroring the S354 post-dot guard.
 */
export function rewriteResetCalls(expr: string): string {
  if (!expr || typeof expr !== "string" || !expr.includes("reset")) return expr;
  // §6.8.2 CANONICAL targets only: `@cell` or `@compound.field(.sub...)`. A
  // non-canonical target (subscript `@a[0]`, an expression) does NOT match and
  // is left untouched — the structured path owns E-RESET-INVALID-TARGET; the
  // raw-body non-canonical residual + the reparse substrate that would close the
  // whole keyword class at the right depth are routed to bryan (see the gap).
  // The negative lookbehind excludes member calls (`obj.reset(`), the
  // already-lowered `_scrml_reset(`, and an `@`-prefixed occurrence (`@reset(`).
  const resetRe = /(?<![A-Za-z0-9_$.@])reset\s*\(\s*@([A-Za-z_$][A-Za-z0-9_$]*(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)*)\s*\)/g;
  const rewriteSeg = (seg: string) =>
    seg.replace(resetRe, (_full, path) =>
      `_scrml_reset(${JSON.stringify(String(path).replace(/\s+/g, ""))})`);

  // STRING-AWARE: only rewrite outside string literals, mirroring
  // rewriteReactiveRefs (the pipeline leaves `@x` inside a string alone; this
  // pass must too, or a handler body like `alert("reset(@x)")` would be
  // corrupted). Char-scan tracking the open quote, honouring `\` escapes.
  const out: string[] = [];
  let inString: string | null = null;
  let i = 0;
  let segStart = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (inString === null) {
      if (ch === '"' || ch === "'" || ch === "`") {
        out.push(rewriteSeg(expr.slice(segStart, i)));
        inString = ch;
        segStart = i;
      }
    } else if (ch === "\\") {
      i++;
    } else if (ch === inString) {
      out.push(expr.slice(segStart, i + 1));
      inString = null;
      segStart = i + 1;
    }
    i++;
  }
  const remaining = expr.slice(segStart);
  out.push(inString === null ? rewriteSeg(remaining) : remaining);
  return out.join("");
}

// ---------------------------------------------------------------------------
// rewriteWorkerRefs
// ---------------------------------------------------------------------------

/**
 * §4.12.4: Rewrite `<#name>.send(expr)` worker references to runtime worker calls.
 * Must run BEFORE rewriteInputStateRefs which would consume the `<#name>` pattern.
 */
export function rewriteWorkerRefs(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  // <#name>.send(expr) → _scrml_worker_name.send(expr)
  // Handle both compact form (<#name>) and tokenizer-spaced form (< # name >)
  // S478 — code only (`replaceInCode`): `<#name>` in a string is the author's text.
  if (expr.includes("<#")) {
    expr = replaceInCode(expr, /<#([A-Za-z_$][A-Za-z0-9_$]*)>\s*\.\s*send\s*\(/g, '_scrml_worker_$1.send(');
  }
  if (expr.includes("< #")) {
    expr = replaceInCode(expr, /<\s*#\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*>\s*\.\s*send\s*\(/g, '_scrml_worker_$1.send(');
  }
  return expr;
}

// ---------------------------------------------------------------------------
// rewriteRequestRefs
// ---------------------------------------------------------------------------

/**
 * Rewrite `<#identifier>.loading|data|error|stale|refetch` request state references (§6.7.7).
 * Must run BEFORE rewriteInputStateRefs which would consume the `<#name>` pattern.
 */
export function rewriteRequestRefs(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  if (!expr.includes("<#")) return expr;
  // S478 — code only (`replaceInCode`).
  return replaceInCode(
    expr,
    /<#([A-Za-z_$][A-Za-z0-9_$]*)>\s*\.\s*(loading|data|error|stale|refetch)/g,
    "_scrml_request_$1.$2"
  );
}

// ---------------------------------------------------------------------------
// rewriteInputStateRefs
// ---------------------------------------------------------------------------

/**
 * Rewrite `<#identifier>` input state references to runtime registry lookups (§36).
 *
 * Two source forms are handled:
 *
 *  1. The literal `<#id>` sigil — the canonical surface form. This reaches CG
 *     intact when BS preserves it as raw text (block-splitter.js contract:
 *     "`<#name>` standalone → rewriteInputStateRefs in CG (§36)").
 *
 *  2. The already-lowered bare identifier `_scrml_input_<id>_` — produced by
 *     ast-builder.js `preprocessWorkerAndStateRefs()` (TAB stage) when a
 *     standalone `<#id>` appears inside a markup-interpolation / logic-block
 *     body (e.g. `${<#cursor>.x}`). That TAB pass rewrites `<#id>` → the bare
 *     name BEFORE CG runs, so by Pass 7 there is no `<#` left to match. The
 *     bare name was NEVER bound anywhere, so reads compiled to a dead
 *     `ReferenceError: _scrml_input_<id>_ is not defined` (6nz Bug AC, S144 —
 *     the entire §36 input-state read surface was 100% runtime-dead). We map
 *     the bare form to the SAME registry lookup so the read name and the
 *     registration name (`_scrml_input_state_registry.set("<id>", state)` in
 *     `_scrml_input_*_create`) agree.
 *
 * The bare-form pass uses a negative lookahead to avoid clobbering the runtime
 * helper identifiers, which share the `_scrml_input_` prefix but continue with
 * an identifier char after their final segment (`_scrml_input_mouse_create`,
 * `_scrml_input_state_registry`, `_scrml_input_keyboard_destroy`, …). A user
 * id-ref is always followed by a member access / call / boundary (`.x`,
 * `.pressed(`, end-of-expr) — i.e. a NON-identifier char after the trailing
 * `_` — so `_scrml_input_<id>_(?![A-Za-z0-9_$])` matches refs but never helpers
 * (even when a user names an input `id="mouse"` → `_scrml_input_mouse_.x`,
 * because the helper `_scrml_input_mouse_create` has `c` after the trailing `_`).
 */
export function rewriteInputStateRefs(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  // Form 1: literal <#id> sigil.
  // S478 — both forms act in code only (`replaceInCode`): either spelling inside a string is text.
  let out = replaceInCode(expr, /<#([A-Za-z_$][A-Za-z0-9_$]*)>/g, '_scrml_input_state_registry.get("$1")');
  // Form 2: already-lowered bare `_scrml_input_<id>_` (TAB preprocessWorkerAndStateRefs).
  // Negative lookahead excludes runtime helpers (…_create / …_destroy / …_registry
  // and the `mouse|keyboard|gamepad|state` infixes that precede them).
  if (out.includes("_scrml_input_")) {
    out = replaceInCode(
      out,
      /_scrml_input_([A-Za-z_$][A-Za-z0-9_$]*?)_(?![A-Za-z0-9_$])/g,
      '_scrml_input_state_registry.get("$1")'
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// rewriteBunEval — RETIRED S133
//
// Retired per SPEC §22.12 (S130 Approach C extension — F-003 ratification) +
// §30.1 ("`bun.eval()` is compiler-internal only" + "Generated output SHALL
// NOT contain `bun.eval()` calls"). The user-facing `${ bun.eval(...) }`
// markup-interpolation surface is RETIRED; canonical replacement is the
// runtime stdlib helper `${ currentYear() }` (§30.1 note).
//
// Post-S133 Step A (commit 80b168e6), META_BUILTINS no longer includes
// `bun` — user-written `^{ bun.eval(...) }` fires E-META-001 in compile-time
// blocks. Runtime meta blocks with `bun.eval(` are caught by
// `SERVER_CONTEXT_META_PATTERNS` in `isServerOnlyNode` (collect.ts:349) and
// suppressed via W-CG-001. Either way, the rewrite is unreachable on
// currently-accepted user input.
//
// `bun.eval` remains a compiler-internal mechanism used during compilation
// (e.g. SQL schema inference, see §30.1) — those callers do NOT use this
// rewrite; they call `bun.eval` directly.
//
// Empirically verified S133 D Step B: replacing the function with identity
// produced zero e2e/integration/conformance failures; only the direct unit
// tests (now deleted) reference the function.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// rewriteIsOperator
// ---------------------------------------------------------------------------

/**
 * Rewrite the scrml `is` operator for single-variant enum checks.
 */
export function rewriteIsOperator(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  // `is null` / `is undefined` — after rewriteNotKeyword converts `not` → `null`,
  // `x is not` becomes `x is null`. Rewrite to strict equality check.
  // S478 — every pattern in this pass acts in CODE only (`replaceInCode`): `is .V` in a string
  // or a template literal's text is the author's text (g-impl1-bootstrap-build-rewrites-string-literals-s473).
  expr = replaceInCode(expr, /\bis\s+null\b/g, '=== null');
  expr = replaceInCode(expr, /\bis\s+undefined\b/g, '=== undefined');
  // S470 (s470-unit-variant-tag-read) — `<operand> is .V` / `is T.V` with a readable
  // operand lowers to the tag-normalized test (`lowerVariantCheck`, the structured
  // path's form): a payload variant is `{ variant, data }`, so the bare `=== "V"`
  // below was false for it (a library / server `match` arm value `x is .Denied`
  // never matched). The regexes below remain for an operand the scan cannot read.
  expr = rewriteIsVariantWithOperand(expr);
  // Allow optional whitespace between '.' and variant name: block-splitter may emit
  // "is . Small" (space after dot). The \s* handles both "is .Small" and "is . Small".
  expr = replaceInCode(expr, /\bis\s+[A-Z][A-Za-z0-9_]*\.\s*([A-Z][A-Za-z0-9_]*)\b/g, '=== "$1"');
  expr = replaceInCode(expr, /\bis\s+\.\s*([A-Z][A-Za-z0-9_]*)\b/g, '=== "$1"');
  return expr;
}

/**
 * `<operand> is .V` / `<operand> is T.V` → `lowerVariantCheck(operand, "V")`, for every
 * occurrence in CODE (literal / comment text masked, `maskNonCode`) whose operand is a
 * member / call / index chain or a parenthesized group (`scanVariantOperandStart`).
 */
function rewriteIsVariantWithOperand(expr: string): string {
  if (!/\bis\s+(?:[A-Z][A-Za-z0-9_]*\s*)?\.\s*[A-Z]/.test(expr)) return expr;
  // Review F7 — a comment is whitespace: read on a comment-BLANKED copy, so `x /* c */ is .V`
  // reads its operand instead of falling to the bare `=== "V"` regexes below.
  // S478 (review F1) — only the READ is blanked: `blankComments` keeps every offset, so the
  // operand is taken from the blanked copy (a comment inside it is whitespace, as before) and
  // the splice is made into the ORIGINAL text. A comment anywhere else survives — the library
  // emitter now hands this pass a whole block, whose doc comments must reach the output.
  // The two are kept in step: each splice writes the same `text` (comment-free — it is built
  // from the blanked operand) into both.
  let out = expr;
  let read = blankComments(expr);
  if (read.length !== out.length) return expr;
  let cursor = 0;
  for (let guard = 0; guard < 1000; guard++) {
    const masked = maskNonCode(read);
    if (masked === null) return out;
    const re = /\bis\s+(?:[A-Z][A-Za-z0-9_]*\s*)?\.\s*([A-Z][A-Za-z0-9_]*)\b(?!\s*\()/g;
    re.lastIndex = cursor;
    let m: RegExpExecArray | null;
    let changed = false;
    while ((m = re.exec(masked)) !== null) {
      let end = m.index - 1;
      while (end >= 0 && /\s/.test(masked[end])) end--;
      if (end < 0 || !/[A-Za-z0-9_$)\]]/.test(masked[end])) continue;
      const start = scanVariantOperandStart(masked, end);
      if (start < 0 || start > end || masked[start] === "#") continue;
      let opStart = start;
      // `new X() is .V` — the operand is the whole `new X()` (review F7).
      {
        let b = start - 1;
        while (b >= 0 && /\s/.test(masked[b])) b--;
        let w = b;
        while (w >= 0 && /[A-Za-z0-9_$]/.test(masked[w])) w--;
        if (b >= 0 && masked.slice(w + 1, b + 1) === "new") opStart = w + 1;
      }
      const operand = read.slice(opStart, end + 1).trim();
      // A keyword is not an operand (`return is .V` is not this construct).
      if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(operand) && PAREN_PRECEDING_KEYWORDS.has(operand)) continue;
      const text = lowerVariantCheck(operand, JSON.stringify(m[1]));
      out = out.slice(0, opStart) + text + out.slice(m.index + m[0].length);
      read = read.slice(0, opStart) + text + read.slice(m.index + m[0].length);
      cursor = opStart + text.length;
      changed = true;
      break;
    }
    if (!changed) return out;
  }
  return out;
}

// ---------------------------------------------------------------------------
// rewritePresenceGuard
// ---------------------------------------------------------------------------

/**
 * Rewrite `(x) => { body }` presence guard to `if (x !== null && x !== undefined) { body }` (§42).
 *
 * Only rewrites when the ENTIRE expression is a single-identifier presence guard:
 *   ( identifier ) => { ... }
 *
 * This does NOT rewrite multi-param arrows `(x, y) => ...` or expression-body
 * arrows `x => x + 1` or inline callbacks like `.map((x) => x.value)`.
 *
 * Safe because this runs on the bare-expr string — a standalone `(x) => { body }`
 * at statement level is unambiguously a presence guard, not a value-producing arrow.
 */
export function rewritePresenceGuard(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  // Quick exit: must contain "=>" and "{"
  if (!expr.includes("=>") || !expr.includes("{")) return expr;

  const trimmed = expr.trim();
  // Match: ( identifier ) => { body }
  // The body may span multiple lines/tokens — use a brace-counting approach.
  const presenceRe = /^\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)\s*=>\s*\{([\s\S]*)\}\s*$/;

  const m = trimmed.match(presenceRe);
  if (!m) return expr;

  const varName = m[1];
  const body = m[2]; // raw body content (already has spaces from tokenizer)

  return `if (${varName} !== null && ${varName} !== undefined) {${body}}`;
}

// rewriteBooleanKeywords (R24-BUG-1 — S136)
// ---------------------------------------------------------------------------

/**
 * Rewrite scrml word-form boolean operators `or` / `and` to JavaScript
 * `||` / `&&`. Companion to the preprocessForAcorn rewrite at
 * `expression-parser.ts` — that one covers the AST emission path; this one
 * covers the string-rewrite fallback (and emit-event-wiring.ts callers of
 * `rewriteReactiveRefs`).
 *
 * Why two sites: when an expression contains `is`, `match`, `?{`, or `::`,
 * `rewriteReactiveRefsAST` bails (expression-parser.ts ~L541) and the
 * pipeline falls through to the regex-based passes here. The AST-side fix
 * never sees those expressions; without this companion pass `or` / `and`
 * tokens leak into emitted JS (SyntaxError at runtime). Surfaced in gauntlet
 * R24 by 2 of 4 devs — the `<visibleTickets>` derived cell with mixed
 * `is .Variant` + `or` + `and` is the canonical reproducer.
 *
 * Lookbehind `(?<![A-Za-z0-9_$@.])` and lookahead `(?![A-Za-z0-9_$])` match
 * the existing `not`-keyword precedent (rewriteNotKeyword below). Excludes
 * identifier-substring matches (`orange`, `xor`, `vendor`, `andrew`,
 * `random`, `operator`), member-access (`obj.or`), and decorator/sigil
 * prefixes (`@or`).
 *
 * Fenced via `rewriteCodeSegments` (same shape as `rewriteNotKeyword`) so
 * the substitution applies only to code regions; regex/comment/string
 * literal interiors pass through verbatim.
 */
export function rewriteBooleanKeywords(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  // Fast-path: no `or` or `and` substring → no work to do.
  if (!expr.includes("or") && !expr.includes("and")) return expr;
  return rewriteCodeSegments(expr, (code) => {
    code = code.replace(/(?<![A-Za-z0-9_$@.])or(?![A-Za-z0-9_$])/g, "||");
    code = code.replace(/(?<![A-Za-z0-9_$@.])and(?![A-Za-z0-9_$])/g, "&&");
    return code;
  });
}

// rewriteNotKeyword
// ---------------------------------------------------------------------------

/**
 * Rewrite `not` keyword and `is not` operator to JavaScript equivalents (§42).
 * Also detects E-SYNTAX-010 (`null`/`undefined` in value position) and
 * E-TYPE-042 (`== not`/`!= not`) when an errors array is provided.
 */
// GITI-017 (S124 → S125): the regex-vs-division disambiguation and the shared
// code-segment splitter now live in the import-cycle-free leaf module
// codegen/code-segments.ts so BOTH this pass (rewriteNotKeyword) and
// preprocessForAcorn (expression-parser.ts) reuse ONE fence implementation.
// See that module's header for the full silent-corruption rationale.
export function rewriteNotKeyword(expr: string, errors?: any[], ctx?: RewriteContext): string {
  if (!expr || typeof expr !== "string") return expr;

  const hasNot = expr.includes("not");
  // `given` too: `x is given` is the canonical presence spelling (§42.2.4, S460 a′ / S462).
  const hasSome = expr.includes("some") || expr.includes("given");
  const hasNull = expr.includes("null");
  const hasUndefined = expr.includes("undefined");

  if (!hasNot && !hasSome && !hasNull && !hasUndefined) return expr;

  // Split the input into code-segments + opaque non-code regions (string /
  // regex literal / line-comment / block-comment). Only code-segments are
  // routed through _rewriteNotSegment; non-code regions are preserved
  // verbatim. GITI-017 (S124): regex-literal awareness added — `/not foo/i`
  // would otherwise be corrupted to `/!foo/i` (silent-corruption class, cf.
  // S42 bug A5). Comments are included because `/* not */` and `// not bar`
  // would also corrupt under the prior text-only pass — harmless at runtime
  // but cosmetically wrong in emitted output. The splitter is now the shared
  // rewriteCodeSegments helper (S125) — see its comment for the residual fix.
  const { text: lowered, tokensOnly } = lowerIsOpsSegmentReaderMisses(expr);
  if (tokensOnly && ctx) ctx.isOpOperandLowered = true;
  if (lowered !== expr && errors) {
    // The lowering writes `null` / `undefined` of its own; the author's text is what the
    // E-TYPE-042 / E-SYNTAX-010 scans judge, so they read it before the splice.
    rewriteCodeSegments(expr, (seg) => { _rewriteNotSegment(seg, errors); return seg; });
    errors = undefined;
  }
  return rewriteCodeSegments(lowerParenthesizedStringIsOps(lowered), (seg) => _rewriteNotSegment(seg, errors));
}

/** The operand shape `_rewriteNotSegment` reads whole: a name with `.member` / `[index]` tails. */
const IS_OP_INDEX_TAIL = "\\s*\\[(?:[^\\[\\]]|\\[[^\\[\\]]*\\])*\\]";
const IS_OP_DOTTED_LHS = "@?[A-Za-z_$][A-Za-z0-9_$]*(?:\\s*\\.\\s*[A-Za-z_$][A-Za-z0-9_$]*|" + IS_OP_INDEX_TAIL + ")*";

const IS_OP_DOTTED_LHS_AT_END = new RegExp(`${IS_OP_DOTTED_LHS}$`);

/**
 * S491 (g-impl1-when-body-is-not-literal-key-null-only-s491) — lower each `<operand> is not`
 * that _rewriteNotSegment drops silently.
 *
 * That pass sees ONE code segment at a time, and a string, template, regex or comment ends a
 * segment. So the operand of `@m["k"] is not` was split (`@m[`, `"k"`, `] is not`), no pattern
 * matched, and the leftover `is not` became `is null` and then `=== null`: a missing key
 * (`undefined`) read as PRESENT, against §42.8. A deeper index, or a comment or line break
 * before `is`, missed the same way; and `f("x") is not` became `f("x" === null || …)`.
 *
 * ONLY those are lowered. `x["k"] is given` in the same place is refused, and stays refused:
 * accepting it would make the rest of its text live, and other reads there (a map cell's
 * `["k"]`, for one) are not lowered on this path. An operand this scan cannot read, or whose
 * extent under another operator is not ruled (`n + o["k"]`, `typeof o["k"]`), or that holds a
 * `?.` link, is also left as it was.
 *
 * The operand's extent is scanVariantOperandStart's — the reader `is .V` already uses on
 * this path — over the literal-masked text, so a bracket or quote inside a key is not
 * structure. Every edit is an insertion or a one-bracket replacement, so predicates and index
 * reads nest freely.
 */
function lowerIsOpsSegmentReaderMisses(expr: string): { text: string; tokensOnly: boolean } {
  const unchanged = { text: expr, tokensOnly: false };
  if (!/\bis\b/.test(expr)) return unchanged;
  const raw = maskNonCode(expr);
  if (raw === null) return unchanged;
  const blanked = blankComments(expr); // a comment is whitespace to the operand scan
  const masked = blanked.length === expr.length ? maskNonCode(blanked) : null;
  if (masked === null) return unchanged;
  let tokensOnly = false;

  // `extent`: where the edited construct ends, so that of two insertions at one place the
  // outer goes first.
  type Edit = { at: number; end: number; text: string; extent: number };
  const edits: Edit[] = [];
  let templates: Map<number, number> | null = null; // close → open, read on demand
  const startOf = (last: number): number => {
    let start = last;
    let b = last;
    if (!/[#}]/.test(masked[last])) {
      start = scanVariantOperandStart(masked, last);
      if (start < 0 || start > last) return -1;
      if (!/[.[(]/.test(masked[start])) return start;
      // The scan stopped at a tail: its base may be a literal, an object literal or a <#id>.
      b = start - 1;
      while (b >= 0 && /\s/.test(masked[b])) b--;
    }
    if (b >= 0 && masked[b] === "#") {
      if (expr[b] === "`") {
        templates ??= templateSpans(expr, masked);
        return templates.get(b) ?? -1;
      }
      let q = b;
      while (q > 0 && masked[q - 1] === "#") q--;
      return /["'/]/.test(expr[q]) ? q : -1;
    }
    if (b >= 0 && masked[b] === "}") {
      // `{ a: 1 }["b"]`: an object literal only where an expression must start.
      const open = _findMatchingOpenLeft(masked, b, "{", "}");
      let q = open - 1;
      while (q >= 0 && /\s/.test(masked[q])) q--;
      return open > 0 && q >= 0 && /[(,=?&|!]/.test(masked[q]) ? open : -1;
    }
    if (b >= 0 && masked[b] === ">" && masked[start] === ".") {
      const ref = /<\s*#\s*[A-Za-z_$][A-Za-z0-9_$]*\s*>$/.exec(masked.slice(Math.max(0, b - 200), b + 1));
      return ref ? b + 1 - ref[0].length : -1;
    }
    return masked[start] === "." ? -1 : start;
  };

  // A read this path cannot lower: with the test beside it answering, it would run.
  if (UNLOWERED_MAP_READ_RE.test(masked)) return unchanged;
  const { reads, unreadable } = indexReads(expr, masked, startOf);

  const re = /(?<![A-Za-z0-9_$.@])is\s+(not\s+not|not|some|given)(?![A-Za-z0-9_$])/g;
  let missed = false; // an operand the segment pass drops silently
  for (const m of masked.matchAll(re)) {
    const isAt = m.index!;
    const isEnd = isAt + m[0].length;
    let last = isAt - 1;
    while (last >= 0 && /\s/.test(masked[last])) last--;
    if (last < 0 || !/[A-Za-z0-9_$)\]]/.test(masked[last])) continue;
    const start = startOf(last);
    if (start < 0) continue;
    const operand = masked.slice(start, last + 1);
    if (PAREN_PRECEDING_KEYWORDS.has(operand)) continue;

    // `f("x") is …`: lowerParenthesizedStringIsOps takes the argument for a grouped operand.
    const stringCall = operand[0] !== "(" && /\(\s*["'][^"'\n]*["']\s*\)$/.test(expr.slice(start, last + 1)) && /\(\s*#+\s*\)$/.test(operand);
    // What a later pass takes: a grouped string, or a tail _rewriteNotSegment matches in the
    // operand's last segment (the whole operand when it holds no literal).
    let later = false;
    if (!stringCall && expr.slice(last + 1, isEnd) === " " + m[0]) {
      const tail = raw.slice(start, last + 1).replace(/^.*#/s, "");
      later = (/^\(\s*#+\s*\)$/.test(operand) && /["']/.test(expr[last - 1])) || IS_OP_DOTTED_LHS_AT_END.test(tail) ||
        (tail.endsWith(")") && _findMatchingOpenLeft(tail, tail.length - 1, "(", ")") >= 0 &&
          (tail.length === operand.length || _scanChainStartLeft(tail, tail.length - 1) >= 0));
    }
    let holdsRead = false;
    for (const at of reads.keys()) if (at > start && at < last) { holdsRead = true; break; }
    if (later ? !holdsRead : m[1] !== "not" && !stringCall) continue;
    if (/\b(?:new|delete|super)\b|\+\+|--/.test(operand)) continue;
    if (unreadable.some((at) => at > start && at < last)) continue;
    let left = start - 1;
    while (left >= 0 && /\s/.test(masked[left])) left--;
    if (left >= 0 && /[-+*/%~]/.test(masked[left])) continue;
    if (/^(?:new|await|typeof|void|delete)$/.test(wordEndingAt(masked, left))) continue;

    const slot = "\u0000";
    const [open, close] = (m[1] === "not" ? lowerAbsenceCheck(slot, false) : lowerPresenceCheck(slot, false)).split(slot);
    edits.push({ at: start, end: start, text: open, extent: isEnd }, { at: last + 1, end: isEnd, text: close, extent: isEnd });
    if (!later) missed = true;
    if (!later && !stringCall) tokensOnly = true;
  }
  if (!missed) return unchanged;
  for (const read of reads.values()) edits.push(...read);
  edits.sort((a, b) => a.at - b.at || b.extent - a.extent);
  let out = "";
  let pos = 0;
  for (const e of edits) {
    out += expr.slice(pos, e.at) + e.text;
    pos = e.end;
  }
  return { text: out + expr.slice(pos), tokensOnly };
}

/** An optional index (`m?.["k"]`), or a map's `.size` / method: raw on this path, and wrong for a map. */
const UNLOWERED_MAP_READ_RE =
  /\?\.\s*\[|\.\s*size(?![A-Za-z0-9_$])|\.\s*(?:get|has|getOr|insert|remove|update|insertAll|keys|values|entries|sorted|sortedBy|add|elements|union|intersect|difference)\s*\(/;

/** The word that ends at `s[i]`, to 12 characters; "" when there is none or it is longer. */
function wordEndingAt(s: string, i: number): string {
  const m = /(?:^|[^A-Za-z0-9_$.@])([A-Za-z]{1,12})$/.exec(s.slice(Math.max(0, i - 12), i + 1));
  return m ? m[1] : "";
}

/**
 * The edits that make each index READ `B[K]` of a text map-aware, by its bracket. A value-native
 * map (§59.6) keeps its entries behind _scrml_map_get; a raw `map["k"]` is always `undefined`.
 * Whether B is a map is asked at run time: this path has no types.
 *
 * The WHOLE text is edited, not only the operand that called for it. With the absence test
 * right, what it guards runs: in `@m["k"] is not && !@bans["u"]` the old false test had hidden
 * that `@bans["u"]` is a raw map read. `unreadable` lists the brackets left alone: a write
 * target, a called or statement-level method's receiver, a base the scan cannot read.
 */
function indexReads(expr: string, masked: string, startOf: (last: number) => number) {
  const reads = new Map<number, Array<{ at: number; end: number; text: string; extent: number }>>();
  const unreadable: number[] = [];
  const opens: number[] = [];
  for (let p = 0; p < masked.length; p++) {
    if (masked[p] === "[") { opens.push(p); continue; }
    if (masked[p] !== "]") continue;
    const open = opens.pop();
    if (open === undefined) continue;
    let q = open - 1;
    while (q >= 0 && /\s/.test(masked[q])) q--;
    if (q < 0 || !/[A-Za-z0-9_$)\]#}]/.test(masked[q])) continue; // an array literal, a pattern, a type
    const word = wordEndingAt(masked, q);
    if (PAREN_PRECEDING_KEYWORDS.has(word) || /^(?:let|const|var)$/.test(word)) continue;
    const base = startOf(q);
    let left = base - 1;
    while (left >= 0 && /\s/.test(masked[left])) left--;
    const before = wordEndingAt(masked, left);
    if (masked[q] === ")" && masked[base] === "(" && /^(?:if|while|for|switch|catch|with)$/.test(before) &&
        _findMatchingOpenLeft(masked, q, "(", ")") === base) continue; // `if (c) [1]`
    // Follow the chain to its end: `x["k"].y = 1` writes.
    let end = p + 1;
    let called = false;
    for (;;) {
      const link = /^\s*(?:\?\.|\.)\s*[A-Za-z_$][A-Za-z0-9_$]*/.exec(masked.slice(end, end + 80));
      if (link) { end += link[0].length; continue; }
      const t = /^\s*[([]/.exec(masked.slice(end, end + 20));
      if (!t) break;
      const from = end + t[0].length - 1;
      const to = matchingCloseRight(masked, from);
      if (to < 0) break;
      if (masked[from] === "(") called = true;
      end = to + 1;
    }
    const rest = masked.slice(end, end + 24);
    if (base < 0 || !masked.slice(open + 1, p).trim() || /^\s*\(/.test(masked.slice(p + 1, p + 20)) ||
        /^\s*(?:=(?![=>])|\+\+|--|(?:\*\*|<<|>>>|>>|&&|\|\||\?\?|[-+*/%&|^])=)/.test(rest) || /^\s*`/.test(expr.slice(end, end + 20)) ||
        /^(?:new|delete)$/.test(before) || /\+\+$|--$/.test(masked.slice(Math.max(0, left - 1), left + 1)) ||
        /^super\b/.test(masked.slice(base, base + 6)) ||
        (called && (left < 0 || /[;{})]/.test(masked[left]) || /^(?:else|do)$/.test(before)))) {
      unreadable.push(open);
      continue;
    }
    reads.set(open, [
      { at: base, end: base, text: IS_OP_MAP_AWARE_READ + "(", extent: p + 1 },
      { at: open, end: open + 1, text: ", (", extent: p + 1 },
      { at: p, end: p + 1, text: "))", extent: p + 1 },
    ]);
  }
  return { reads, unreadable };
}

/** The index of the bracket that closes `s[open]`, or -1. */
function matchingCloseRight(s: string, open: number): number {
  let depth = 0;
  for (let k = open; k < s.length; k++) {
    if (s[k] === "(" || s[k] === "[") depth++;
    else if ((s[k] === ")" || s[k] === "]") && --depth === 0) return k;
  }
  return -1;
}

const IS_OP_MAP_AWARE_READ =
  "((__scrml_is_o, __scrml_is_k) => __scrml_is_o.__scrml_map === true ? _scrml_map_get(__scrml_is_o, __scrml_is_k) : __scrml_is_o[__scrml_is_k])";

/** The template literals of `expr`, closing backtick → opening backtick. */
function templateSpans(expr: string, masked: string): Map<number, number> {
  const spans = new Map<number, number>();
  const opens: number[] = [];
  let i = 0;
  while (i < expr.length) {
    if (masked[i] !== "#") { i++; continue; }
    const c = expr[i];
    if (c !== "`" && c !== "}") { i = literalPieceEnd(expr, masked, i); continue; }
    if (c === "`") opens.push(i);
    i++;
    while (i < expr.length && masked[i] === "#") {
      if (expr[i] === "\\") { i += 2; continue; }
      if (expr[i] === "`") { spans.set(i, opens.pop() ?? -1); i++; break; }
      if (expr[i] === "$" && expr[i + 1] === "{") { i += 2; break; } // a nested template may follow at once
      i++;
    }
  }
  return spans;
}

/**
 * S458 (fourth round) — a parenthesized STRING LITERAL as the operand of a §42 `is`
 * predicate (`("L") is some`, produced when a component prop with a literal value is
 * substituted into raw text) spans three code segments (`(` · `"L"` · `) is some`), so
 * the per-segment `_rewriteParenthesizedIsOp` never sees its open paren and the `is`
 * survived into the output. Located on the literal-BLANKED text (so a lookalike inside a
 * string / template / comment is never matched), spliced from the original.
 */
function lowerParenthesizedStringIsOps(expr: string): string {
  if (!/["']\s*\)\s*is\s/.test(expr)) return expr;
  const blanked = blankLiteralTextInSource(expr);
  if (blanked.length !== expr.length) return expr;
  const re = /\(\s*(["'])[^"'\n]*\1\s*\)\s+is\s+(not\s+not|some|given|not)(?![A-Za-z0-9_$])/g;
  let out = "";
  let last = 0;
  for (const m of blanked.matchAll(re)) {
    const start = m.index!;
    const whole = expr.slice(start, start + m[0].length);
    const lit = whole.slice(whole.indexOf("(") + 1, whole.lastIndexOf(")")).trim();
    const op = m[2].replace(/\s+/g, " ");
    out += expr.slice(last, start) + (op === "not" ? lowerAbsenceCheck(lit, true) : lowerPresenceCheck(lit, true));
    last = start + m[0].length;
  }
  return last === 0 ? expr : out + expr.slice(last);
}

// ---------------------------------------------------------------------------
// Keywords that may appear immediately left of a `(` where the `(` is a GROUPING
// paren, not a call (`return (x)`, `typeof (x)`, `await (x)`, `not (x)`). Used by
// _rewriteParenthesizedIsOp's call-vs-grouping disambiguation so a keyword is
// never mistaken for a callee. (scrml word-operators `not`/`and`/`or` may still
// be present at Phase A, before the not-rewrite pass below.)
const PAREN_PRECEDING_KEYWORDS = new Set<string>([
  "return", "typeof", "void", "delete", "await", "yield", "new", "throw",
  "in", "of", "instanceof", "case", "do", "else", "if", "while", "for",
  "switch", "catch", "with", "not", "and", "or",
]);

// _findMatchingOpenLeft — given the index of a closing bracket, walk left to its
// balanced matching open. Returns the open index or -1 (unbalanced).
function _findMatchingOpenLeft(s: string, closeIdx: number, open: string, close: string): number {
  let depth = 0;
  for (let k = closeIdx; k >= 0; k--) {
    if (s[k] === close) depth++;
    else if (s[k] === open) { depth--; if (depth === 0) return k; }
  }
  return -1;
}

// _scanChainStartLeft — given `endIdx` at the LAST char of a member/call/index
// primary chain (a `)`, `]`, or identifier char), walk left to the chain's start
// index. Whitespace-tolerant: the block-splitter tokenizer space-pads tokens, so
// a real LHS reaches this string-rewrite path as `re . exec ( s )`. This is the
// string-rewrite twin of expression-parser.ts `scanLhsLeft` (the AST path's
// balanced-bracket leftward scanner). Returns the start index, or -1.
function _scanChainStartLeft(s: string, endIdx: number): number {
  let pos = endIdx;
  let chainStart = endIdx;
  let more = true;
  while (pos >= 0 && more) {
    while (pos >= 0 && /\s/.test(s[pos])) pos--;
    if (pos < 0) break;
    const c = s[pos];
    if (c === ')' || c === ']') {
      // Call / index tail — skip its balanced body and continue the chain left.
      const o = c === ')' ? _findMatchingOpenLeft(s, pos, '(', ')')
                          : _findMatchingOpenLeft(s, pos, '[', ']');
      if (o === -1) return -1;
      chainStart = o;
      pos = o - 1;
    } else if (/[A-Za-z0-9_$]/.test(c)) {
      while (pos >= 0 && /[A-Za-z0-9_$]/.test(s[pos])) pos--;
      chainStart = pos + 1;
      // A `.` (ws-tolerant) to the left makes this ident a member tail — keep
      // walking; otherwise it is the chain BASE (optionally `@`-sigiled).
      let scan = pos;
      while (scan >= 0 && /\s/.test(s[scan])) scan--;
      if (scan >= 0 && s[scan] === '.') {
        pos = scan - 1;
        chainStart = scan;
        continue;
      }
      if (scan >= 0 && s[scan] === '@') chainStart = scan;
      more = false;
    } else {
      more = false;
    }
  }
  return chainStart;
}

// _rewriteParenthesizedIsOp — Phase A: (expr) is not / is some / is not not
// ---------------------------------------------------------------------------
// Scans `segment` for patterns: `) is not not`, `) is some`, `) is not`
// (in that priority order). For each match, walks backwards from the `)` to
// find the matching `(` (handling nested parens). Replaces the entire
// `(expr) is X` with a temp-var form that evaluates `expr` exactly once.
//
//   (expr) is not not  →  ((__scrml_is_v) => __scrml_is_v !== null && __scrml_is_v !== undefined)((expr))
//   (expr) is some     →  (same — presence)
//   (expr) is not      →  ((__scrml_is_v) => __scrml_is_v === null || __scrml_is_v === undefined)((expr))
//   (x) is not         →  (x === null || x === undefined)   [trivial operand: no IIFE]
//
// The lowering is the shared one (is-predicate-lowering.ts), so this string
// path and emit-expr's structured path emit the same §42.8 form. The IIFE binds
// `expr` once (§42.2.4). (It used to emit `((expr) == null)` — one comparison
// covering both null and undefined — but the client pipeline's later
// rewriteEqualityOps pass rewrote that `==` to `===`, dropping the `undefined`
// half; #1333. An even earlier form interposed `(_scrml_tmp_N = (expr))`, a
// never-declared temp — ReferenceError under strict mode, S103 self-host fix.)
// Only the parenthesized form is handled here. Identifier/dotted paths are
// handled by the existing regex patterns below (unchanged). §42.2.4 Phase A.
function _rewriteParenthesizedIsOp(segment: string): string {
  // Each entry: the operator suffix to search for after `)` and the op kind.
  // Order matters: check `is not not` before `is not` to avoid partial match.
  type OpDef = { suffix: string; op: "presence" | "absence" };
  const ops: OpDef[] = [
    { suffix: " is not not", op: "presence" },
    { suffix: " is some",    op: "presence" },
    { suffix: " is given",   op: "presence" },
    { suffix: " is not",     op: "absence"  },
  ];

  for (const { suffix, op } of ops) {
    let searchFrom = 0;
    while (true) {
      // Find next occurrence of `) is X` — the closing paren of the compound
      // expression immediately before the operator keyword.
      const opIdx = segment.indexOf(')' + suffix, searchFrom);
      if (opIdx === -1) break;

      // Walk backwards from opIdx to find the matching opening paren.
      let depth = 0;
      let parenStart = -1;
      for (let k = opIdx; k >= 0; k--) {
        if (segment[k] === ')') depth++;
        else if (segment[k] === '(') {
          depth--;
          if (depth === 0) { parenStart = k; break; }
        }
      }

      if (parenStart === -1) {
        // No matching open paren found (malformed input). Skip past this match.
        searchFrom = opIdx + 1;
        continue;
      }

      // g-isop-call-tail-lhs-paren-miscompile (ss3, S210): distinguish a GROUPING
      // paren (`(expr) is some`) from a CALL paren (`re.exec(s) is some`). The
      // matching `(` of a call / computed-call is immediately preceded
      // (whitespace-tolerant) by an identifier char, `)`, or `]` — that's the
      // callee. The pre-fix code blindly captured `(...)` as the LHS, so a
      // call-tail `re.exec(s) is some` grabbed only the call's OWN arg-parens
      // (`(s)`) and emitted `re.exec((s) != null)` — `re.exec` was swallowed into
      // the comparison (valid JS, silent-WRONG: the call argument became the
      // null-check, the receiver vanished). For a call paren the real LHS is the
      // WHOLE call/member chain ending at opIdx; capture it (single-eval) so the
      // emit is `(re.exec(s) != null)`. (The AST/client path already handles this
      // via rewriteIsPredicates' scanLhsLeft; this is the string-rewrite sibling.)
      let pre = parenStart - 1;
      while (pre >= 0 && /\s/.test(segment[pre])) pre--;
      let isCallParen = false;
      if (pre >= 0) {
        const pc = segment[pre];
        if (pc === ')' || pc === ']') {
          // A call/index tail immediately left of the `(` — a curried/chained
          // call (`f()()`, `arr[i]()`). Always a call paren.
          isCallParen = true;
        } else if (/[A-Za-z0-9_$]/.test(pc)) {
          // An identifier left of the `(` is a callee — UNLESS it is a keyword
          // that introduces a grouped expression (`return (x)`, `typeof (x)`,
          // `await (x)`, `not (x)`, …). A keyword `(` is GROUPING, not a call;
          // mis-reading it as a call swallows the keyword into the LHS
          // (`(return (re.exec(s)) != null)` — malformed).
          let idStart = pre;
          while (idStart >= 0 && /[A-Za-z0-9_$]/.test(segment[idStart])) idStart--;
          const ident = segment.slice(idStart + 1, pre + 1);
          isCallParen = !PAREN_PRECEDING_KEYWORDS.has(ident);
        }
      }

      let lhsStart: number;
      let lhsExpr: string;
      if (isCallParen) {
        // Call-tail LHS — capture the whole receiver chain ending at opIdx (NOT
        // re-wrapped: the chain is already a single primary, no extra parens
        // needed for the `!= null` comparison to bind correctly).
        lhsStart = _scanChainStartLeft(segment, opIdx);
        if (lhsStart === -1) { searchFrom = opIdx + 1; continue; }
        lhsExpr = segment.slice(lhsStart, opIdx + 1); // e.g. "re.exec(s)"
      } else {
        // Grouping paren — the captured LHS is the `(expr)` itself (verbatim).
        lhsStart = parenStart;
        lhsExpr = segment.slice(parenStart, opIdx + 1); // e.g. "(regex.exec(str))"
      }

      // Build the replacement — the explicit §42.8 form, never `== null`.
      // g-is-some-in-a-function-expression-body-emits-an-undefined-helper (#1333,
      // second defect): the old `((expr) == null)` was correct JS on its own,
      // but the client pipeline's LATER rewriteEqualityOps pass turns every
      // `==` into `===`, so it shipped as `((expr) === null)` — `undefined`
      // dropped, a silent wrong answer against §42.8 ("`is not` SHALL compile to
      // `(x === null || x === undefined)`"). The shared lowering states both
      // halves; a non-trivial operand is bound once by its IIFE (§42.2.4).
      const operandText = isCallParen ? lhsExpr : lhsExpr.slice(1, -1).trim();
      const trivial = isTrivialOperandText(operandText);
      const operand = trivial ? operandText : lhsExpr;
      const replacement = op === "absence"
        ? lowerAbsenceCheck(operand, trivial)
        : lowerPresenceCheck(operand, trivial);

      // Splice the replacement into the segment.
      const fullMatch = lhsExpr + suffix;
      const before = segment.slice(0, lhsStart);
      const after  = segment.slice(lhsStart + fullMatch.length);
      segment = before + replacement + after;

      // Advance past the replacement to avoid re-processing it.
      searchFrom = lhsStart + replacement.length;
    }
  }

  return segment;
}

function _rewriteNotSegment(segment: string, errors?: any[]): string {
  // E-TYPE-042: detect `== not` / `!= not` / `=== not` / `!== not` patterns (§42)
  if (errors) {
    const eqNotRe = /(?:===?|!==?)\s*not(?![A-Za-z0-9_$])/g;
    let eqNotMatch;
    while ((eqNotMatch = eqNotRe.exec(segment)) !== null) {
      const op = eqNotMatch[0].trim().replace(/\s*not$/, "");
      const hint = op.startsWith("!") ? "!(x is not)" : "x is not";
      errors.push({
        code: "E-TYPE-042",
        message: `E-TYPE-042: \`${op} not\` is not a valid absence check. Use \`${hint}\` instead — scrml uses \`is not\` for absence checks (§42).`,
      });
    }
  }
  // E-SYNTAX-010: detect `null` or `undefined` as standalone identifiers (§42)
  if (errors) {
    const nullRe = /(?<![A-Za-z0-9_$.])(null|undefined)(?![A-Za-z0-9_$])/g;
    let nullMatch;
    while ((nullMatch = nullRe.exec(segment)) !== null) {
      errors.push({
        code: "E-SYNTAX-010",
        message: `E-SYNTAX-010: \`${nullMatch[1]}\` is not a valid scrml value. Use \`not\` instead — scrml uses \`not\` as the unified absence value (§42).`,
      });
    }
  }
  // §42.2.4 Phase A — parenthesized-form: (expr) is not / is some / is not not.
  // Must run BEFORE identifier-only patterns — those patterns start with an
  // identifier character class and will never match a leading `)`.
  segment = _rewriteParenthesizedIsOp(segment);
  // C10b fix (gate-found-tail) — the dotted-path LHS capture must tolerate the
  // BS tokenizer's space-padded dots. A source `load.weight_lbs is some` reaches
  // this regex-fallback path (taken when no exprNode parses, e.g. a for-lift
  // markup `if=` over a component prop) as `load . weight_lbs is some`. The old
  // char class `[A-Za-z0-9_$.]*` stops at the first space, capturing only the
  // trailing `weight_lbs` and stranding `load .` outside the parens →
  // `load . (weight_lbs !== null && ...)` (invalid JS). The path below admits a
  // base ident followed by zero+ whitespace-tolerant `. member` tails, so the
  // whole `load . weight_lbs` is captured and substituted verbatim (space-padded
  // member access is legal JS). Mirrors the R24-BUG-35 (S137) `\s*`-tolerance
  // already added to the variant-suffix patterns for the same BS reason.
  // bug-18 / GITI-015 (S210): the LHS chain admits a bracket-INDEX tail
  // (`arr[i]`, `arr[i + 1]`, `a.b[i].c`) in addition to the `.member` chain.
  // Before this, a computed-index LHS was unmatched, so in the LIBRARY-mode
  // line-by-line path (`rewriteIsOperator(rewriteNotKeyword(line))`,
  // emit-library.ts) `is some` / `is not not` had NO fallback and survived
  // literal into the output → E-CODEGEN-INVALID-JS (`arr[i + 1] is some ? …`).
  // The AST/client path already handles this via rewriteIsPredicates'
  // balanced-bracket scanLhsLeft; this is the string-rewrite sibling. The index
  // segment admits ONE level of nested brackets (`arr[idx[0]]`); deeper nesting
  // and call-tails (`f() is some`) are NOT matched here — those route through
  // _rewriteParenthesizedIsOp / the parenthesize-to-single-eval steer. A
  // bracket-index LHS is DOUBLE-evaluated (same as the dotted-path form below);
  // parenthesize (`(arr[i]) is some`) for single-eval if the index has side
  // effects.
  const DOTTED_LHS = IS_OP_DOTTED_LHS;
  // Match `@varName is not not` or `identifier is not not` (presence check, §42).
  // MUST run before the `is not` replacement — otherwise the first `is not` consumes
  // the token and the trailing `not` becomes a stray `null`.
  segment = segment.replace(new RegExp(`(${DOTTED_LHS}) is not not(?![A-Za-z0-9_$])`, "g"),
    '($1 !== null && $1 !== undefined)');
  // Match `x is given` / `x is some` — positive presence check (§42.2.4 / §42.2.2a).
  segment = segment.replace(new RegExp(`(${DOTTED_LHS}) is (?:given|some)(?![A-Za-z0-9_$])`, "g"),
    '($1 !== null && $1 !== undefined)');
  // Match `@varName is not` or `identifier is not` or `dotted.path is not` (absence check).
  // The @-prefix is included in the capture so it is preserved in the output
  // (the @-to-reactive_get() rewrite runs after this pass).
  segment = segment.replace(new RegExp(`(${DOTTED_LHS}) is not(?![A-Za-z0-9_$])`, "g"),
    '($1 === null || $1 === undefined)');
  // `not (expr)` — logical negation before a parenthesized expression → `!(expr)`.
  // 6nz-s (S127): `[ \t]*` not `\s*` — never bridge a statement boundary; a real
  // `not (...)` keeps its operand on the same logical line.
  segment = segment.replace(/(?<![A-Za-z0-9_$@])not[ \t]*\(/g, '!(');
  // §45.7 operator-form: `not <operand>` — unary boolean negation → `!<operand>`.
  // Must run BEFORE the bare-`not`-to-`null` rule below so the operator-form is
  // consumed first; otherwise the operand would be left dangling next to a
  // literal `null`, producing `null <operand>` adjacency (invalid JS).
  //
  // The operand is matched conservatively: an optional `@` sigil, identifier
  // chain (with dotted member access), AND optional bracket-indexing tail
  // (`[...]`). Function-call parentheses are NOT consumed — JS unary `!` has
  // lower precedence than function-call, so `!f(x)` parses as `!(f(x))`, which
  // is the desired semantics.
  //
  // Lookbehind `(?<![A-Za-z0-9_$@.])` ensures we don't match `not` when it is
  // a member name (`obj.not foo` would have `.` before — excluded). The `.` in
  // the lookbehind class additionally guards against matching `.not` chains.
  //
  // The standalone-value form (`@x = not`, `return not`, `f(not)`, `[a, not, b]`)
  // is NOT matched here because there is no operand-ident following `not`. It
  // falls through to the bare-`not`-to-`null` rule on the next line.
  //
  // 6nz-s (S127): the same two guards as the preprocessForAcorn sibling so a
  // STANDALONE `not` (value-completion: `return not`, `@x = not`, `f(not)`) is
  // NOT mis-lowered to `!` by eating the following token. This is the site that
  // lowers ARROW BLOCK BODIES (EscapeHatchExpr raw text): `(n)=>{ return not\n
  // const x = ... }` previously emitted `return !const x = ...` (glued, invalid
  // JS — the adopter 6nz repro, hard parse-failure killing the bundle at load).
  //   (a) statement-boundary guard — `[ \t]+` (horizontal whitespace only), so
  //       the rewrite never crosses a newline / statement break. Standalone `not`
  //       then falls through to the bare-`not`-to-`null` rule below.
  //   (b) keyword-exclusion lookahead — a JS reserved keyword is never a valid
  //       negation operand (`not const` / `not return` is standalone absence).
  segment = segment.replace(
    /(?<![A-Za-z0-9_$@.])not[ \t]+(?!(?:const|let|var|return|if|else|for|while|do|switch|case|break|continue|function|new|typeof|void|delete|in|instanceof|class|import|export|yield|await|throw|try|catch|finally|with|debugger|default)(?![A-Za-z0-9_$]))(@?[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*(?:\[[^\]]*\])*)/g,
    '!$1'
  );
  // Bare `not` as a value → `null`
  segment = segment.replace(/(?<![A-Za-z0-9_$@])not(?![A-Za-z0-9_$])/g, 'null');
  return segment;
}

// ---------------------------------------------------------------------------
// readInlineArms / splitInlineArms / rewriteMatchExpr
// ---------------------------------------------------------------------------

/** Strip trailing comma from arm result (BUG: arm splitter includes separator). */
function stripTrailingComma(s: string): string {
  const t = s.trim();
  return t.endsWith(",") ? t.slice(0, -1).trim() : t;
}

/**
 * §14.4.1 — normalize a QUALIFIED inline-match arm LHS (`Src.A`) to its
 * canonical bare form (`.A`) so the canonical arm reader (`readInlineArms` — codegen
 * `splitMultiArmString` / `parseMatchArm`) lowers it
 * IDENTICALLY to `.A`.
 *
 * WHY THIS EXISTS (derived-engine qualified-LHS codegen bug): the general
 * value-match path has the AST builder strip the `TypeName.` qualifier off
 * `match-arm-inline.test` before it reaches the structured emitter, so a
 * `match Src.A { … }` arrives as `.A`. The `derived=match @src { Src.A :> … }`
 * derived-engine path (§51.0.J) instead routes the RAW `inlineMatchBody` string
 * through `rewriteExpr` → `rewriteMatchExpr` (the STRING pipeline, Pass 13),
 * which never saw that strip. The bare-form-only regexes below (`^\.…` /
 * `^::…`) then FAIL to match a qualified `Src.A` arm:
 *   - both arms qualified → every arm drops, `rewriteMatchExpr` returns the
 *     literal `match {…}` verbatim → invalid JS (E-CODEGEN-INVALID-LOGIC);
 *   - mixed (`.A` / `Src.B`) → the qualified arm is SILENTLY DROPPED — the
 *     more severe miscompile.
 * This MIRRORS the type-system `derivedMatchArmLHS` strip (§51.0.J En-D3
 * exhaustiveness), keeping codegen arm-lowering in lockstep with the
 * exhaustiveness checker.
 *
 * The strip is anchored on arm-separator arrows (`=>` / `:>` / `->`): only a
 * LHS variant-pattern chain (`V (| V)*`, with an optional `(binding)` payload)
 * IMMEDIATELY preceding an arrow is normalized. Arm RHS content — a member
 * access (`Config.Value`), a QUALIFIED destination variant (`Dst.X`), an arm
 * result STRING LITERAL that happens to contain `Ident.Variant :>` text — is
 * NEVER touched (string literals are skipped verbatim; RHS variants are not
 * arrow-adjacent). Bare `.A` LHS pass through byte-identically (no qualifier to
 * strip), so non-qualified callers are unaffected.
 */
function stripInlineMatchArmLhsQualifiers(arms: string): string {
  // A single LHS variant pattern: bare `.A` OR qualified `Src.A` (the leading
  // `TypeName` is optional). Chains join alternates with `|`. An optional
  // `(binding)` payload and the arm arrow follow the chain.
  const LHS_ARM_RE =
    /((?:[A-Z][A-Za-z0-9_]*)?\.[A-Z][A-Za-z0-9_]*(?:\s*\|\s*(?:[A-Z][A-Za-z0-9_]*)?\.[A-Z][A-Za-z0-9_]*)*)(\s*\(\s*[A-Za-z_$][A-Za-z0-9_$]*\s*\))?(\s*(?:=>|:>|->))/g;
  // Strip a `TypeName.` enum qualifier off each variant in the chain → bare
  // `.Variant`. Same regex the type-system `derivedMatchArmLHS` uses.
  const stripQual = (chain: string): string =>
    chain.replace(/(?:^|(?<=[\s|]))([A-Z][A-Za-z0-9_]*)\.(?=[A-Za-z_])/g, ".");
  const applyToSeg = (seg: string): string =>
    seg.replace(LHS_ARM_RE, (_m, chain: string, payload: string, arrow: string) =>
      stripQual(chain) + (payload || "") + arrow,
    );
  // String-aware: an arm-result string literal never contains an LHS pattern,
  // so we apply the strip ONLY to non-string segments and copy string literals
  // through verbatim (a `"Src.B :> …"` result string must survive intact).
  let out = "";
  let i = 0;
  let segStart = 0;
  while (i < arms.length) {
    const ch = arms[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      out += applyToSeg(arms.slice(segStart, i));
      const q = ch;
      let j = i + 1;
      while (j < arms.length && arms[j] !== q) {
        if (arms[j] === "\\") j++;
        j++;
      }
      j = Math.min(j + 1, arms.length);
      out += arms.slice(i, j);
      i = j;
      segStart = i;
      continue;
    }
    i++;
  }
  out += applyToSeg(arms.slice(segStart));
  return out;
}

function splitInlineArms(armsStr: string): string[] {
  // Count net brace depth change in a line, ignoring string literals.
  // Used to group continuation lines from nested match expressions.
  function braceChange(line: string): number {
    let depth = 0;
    let inStr: string | null = null;
    for (let ci = 0; ci < line.length; ci++) {
      const c = line[ci];
      if (inStr !== null) {
        if (c === '\\') { ci++; continue; }
        if (c === inStr) inStr = null;
      } else {
        if (c === '"' || c === "'" || c === '`') inStr = c;
        else if (c === '{') depth++;
        else if (c === '}') depth--;
      }
    }
    return depth;
  }

  const lines = armsStr
    .split(/\n/)
    .map((line: string) => line.trim())
    .filter((line: string) => line.length > 0);

  // S469 r7 — a single line is one group; its arms are split by the canonical reader
  // (`readInlineArms`), not by a private copy of the splitter (deleted).
  if (lines.length <= 1) return lines.length === 1 ? lines : [armsStr.trim()];

  // Multi-line: group continuation lines when brace depth > 0 (nested { } blocks).
  // This handles nested match expressions inside arm results.
  const groups: string[] = [];
  let current: string | null = null;
  let depth = 0;

  for (const line of lines) {
    const delta = braceChange(line);
    if (current === null) {
      current = line;
      depth = delta;
    } else if (depth > 0) {
      // Still inside nested braces — this line belongs to the current arm.
      current += '\n' + line;
      depth += delta;
    } else {
      // depth was 0 before this line: new arm starts here.
      groups.push(current);
      current = line;
      depth = delta;
    }
  }
  if (current !== null) groups.push(current);

  return groups.length > 1 ? groups : lines;
}

/**
 * S469 r8 — `const local = <tmp>.data.<field>;` for a payload variant arm's binding list
 * (`.Circle(r)`, `.Rect(w: a, h: b)`, `_` discards), resolved by the ONE binder planner every
 * match lowering uses (emit-control-flow.ts `planPayloadBinders`, SPEC §18.7). A binder it
 * cannot resolve — an unknown / ambiguous variant's positional binder (E-TYPE-027), a binder
 * count that is not the field count (E-TYPE-021), a named binder for a field the variant does not
 * declare (E-TYPE-022) — is returned as a refusal; the caller records it and emits no binding.
 */
function payloadBindingPrelude(variant: string, binding: string, tmpVar: string, subject: SubjectVariantFields | null = null): string | PayloadBinderRefusal {
  // S469 r6 — a whole-error binder subject (`match e`) binds by its own enum, never by name.
  const schema = subject ? (subject.has(variant) ? (subject.get(variant) ?? []) : null) : getVariantFieldSchemaFromRewriter(variant);
  const ambiguous = !subject && schema === null && !!_rewriterVariantFieldCollisions?.has(variant);
  const plan = planPayloadBinders(variant, binding, parseBindingList(binding), schema, ambiguous, false);
  if ("refusal" in plan) return plan.refusal;
  const out = plan.binds.map((b) => `const ${b.local} = ${tmpVar}.data${b.field === null ? "" : "." + b.field};`);
  return out.length > 0 ? out.join(" ") + " " : "";
}

/**
 * S469 r7 — read an inline match's arm text with the canonical reader. Returns the arms, or null
 * when any part of the text cannot be read as arms (the caller refuses the match).
 */
function readInlineArms(armsStr: string): InlineMatchArm[] | null {
  const out: InlineMatchArm[] = [];
  for (const commaPiece of splitArmSeparatorCommas(armsStr)) {
    for (const group of splitInlineArms(commaPiece)) {
      const g = group.trim();
      if (!g) continue;
      if (rawArmHasLeadingPipeArm(g, { startOnly: true })) return null;
      const pieces = splitMultiArmString(g);
      if (!armPiecesCover(g, pieces)) return null;
      for (const raw of pieces) {
        // The §18.19 whole-product wildcard spelling `| _` / `| else` (impl#1's filed divergence)
        // is the wildcard arm; any other `|`-led arm is refused below.
        const piece = raw.replace(/^\|\s*(?=(?:_|else)\b)/, "");
        if (rawArmHasLeadingPipeArm(piece) || rawArmHasStrayComma(piece)) return null;
        const a = parseMatchArm(piece);
        if (!a) return null;
        out.push({
          kind: a.kind as InlineMatchArm["kind"],
          test: a.test,
          ...(a.tests && a.tests.length > 1 ? { tests: a.tests } : {}),
          ...(a.kind === "variant" && a.binding ? { binding: a.binding } : {}),
          result: stripTrailingComma(a.result),
        });
      }
    }
  }
  return out;
}

/** Record the E-PARSE-001 refusal for an inline match the reader could not read; the placeholder. */
function refuseInlineMatch(armsStr: string): string {
  // S469 — the arm text arrives token-joined (`. Circle ( r )`); shown as written (`.Circle(r)`).
  const one = compactArmPatternText(armsStr);
  recordRefusedLowering(new CGError(
    "E-PARSE-001",
    `E-PARSE-001: the \`match\` arms \`${one.length > 60 ? one.slice(0, 57) + "..." : one}\` cannot be read as an ` +
      "arm list without losing part of it (an arm no arm form reads, a `|`-led arm, or a stray `,`). " +
      "Write one arm per `<pattern> :> body`, separated by `,` or a line break (§18.2).",
    currentLoweringSpan() as object,
  ), null);
  return "null /* E-PARSE-001 */";
}

/**
 * Rewrite inline `match expr { ... }` expressions to a JS IIFE.
 */
export function rewriteMatchExpr(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  if (expr.indexOf("match ") === -1) return expr;
  // S478 — the `match` keyword and its braces are found on the CODE-ONLY view (`codeOnlyView`):
  // the word `match` in a string is text, and a `{` / `}` in a string is not the arm list's.
  // The subject and the arm list are read back from the ORIGINAL text by the groups' indices.
  const view = codeOnlyView(expr);
  const matchIdx = view.indexOf("match ");
  if (matchIdx === -1) return expr;

  const matchRegex = /\bmatch\s+([\s\S]*?)\s*\{([\s\S]*)\}\s*$/d;
  const vm = matchRegex.exec(view);
  if (!vm || !vm.indices || !vm.indices[1] || !vm.indices[2]) return expr;
  const m = [
    expr.slice(vm.indices[0][0], vm.indices[0][1]),
    expr.slice(vm.indices[1][0], vm.indices[1][1]),
    expr.slice(vm.indices[2][0], vm.indices[2][1]),
  ];

  // Strip leading "partial " keyword from prefix (§18.18 partial match)
  const prefix = expr.slice(0, matchIdx).replace(/\bpartial\s+$/, "");
  const matchTarget = m[1].trim();
  // C2 (R27): repair rejoin-spaced `- >` → `->` (the §18.2 arrow alias is
  // tokenized as two PUNCT tokens and rejoined with a space in some loci).
  // `->` is never a value-expression operator, so a global collapse is safe.
  // Mirrors the structured emitter (emit-control-flow.ts splitMultiArmString
  // call site) so both match-lowering paths accept `.Variant -> result`.
  // §14.4.1 — normalize QUALIFIED arm LHS (`Src.A`) → bare (`.A`) BEFORE the
  // split so the splitter recognizes qualified arm starts AND the parser
  // matches them (see stripInlineMatchArmLhsQualifiers). Without this a
  // `derived=match @src { Src.A :> … }` mis-lowers (dropped/invalid-JS).
  // S478 — the `- >` repair acts in code only (`replaceInCode`): `"a - > b"` in an arm string is text.
  const armsStr = stripInlineMatchArmLhsQualifiers(
    replaceInCode(m[2].trim(), /-\s*>/g, "->"),
  );

  // S469 r7 — ONE reader: the arm list is read by the same token-based reader every client
  // expression-position match uses (arm-list-split.ts `splitArmSeparatorCommas`, codegen
  // `splitMultiArmString` / `parseMatchArm`), under the same COVERAGE invariant
  // (`armPiecesCover`). Anything it cannot read in full — a piece no arm form parses, a split
  // that loses text, a `|`-led arm, a stray `,` — is REFUSED (E-PARSE-001), never skipped: the
  // private splitter / parser copies this replaced silently dropped literal, boolean and
  // alternation arms (`"a" | "b" :>` lost `"a"`; `2 :>` / `true :>` arms vanished).
  // Text with no arm arrow at all is not an arm list (`match x { garbage }`, or `match` used as
  // an identifier before a brace): left as written, as before — only an ARM list is read.
  if (!/:>|=>|->/.test(armsStr)) return expr;
  const arms = readInlineArms(armsStr);
  if (arms === null) return prefix + refuseInlineMatch(armsStr);
  if (arms.length === 0) return expr;

  const tmpVar = genVar("match");
  const _wbFields = wholeErrorBinderFields(matchTarget);
  // S469 r8 (g-impl1-text-lowered-match-payload-variant-misdispatch-s469) — a PAYLOAD variant
  // value is `{ variant, data }`, not its name: comparing the value with `"Circle"` never matched,
  // so the else arm ran silently (and `.Circle(r)` never bound `r`). When an arm names a payload
  // variant, dispatch on the TAG, as the structured emitters do (emitMatchTagDiscriminator), and
  // bind the payload from `.data` by the declared field order. Unit-variant-only matches keep the
  // direct comparison (a unit variant value IS its name) — their output is unchanged.
  const payloadVariant = (n: string | null | undefined) =>
    !!n && (!!_rewriterVariantFields?.has(n) || !!_rewriterVariantFieldCollisions?.has(n));
  const useTag = !!_wbFields || arms.some((a) => a.kind === "variant" &&
    (!!a.binding || (a.tests && a.tests.length > 1 ? a.tests : [a.test]).some(payloadVariant)));
  const tagVar = useTag ? genVar("tag") : tmpVar;
  const lines: string[] = [];
  lines.push(`(function() {`);
  lines.push(`  const ${tmpVar} = ${matchTarget};`);
  if (useTag) lines.push(`  const ${tagVar} = (${tmpVar} != null && typeof ${tmpVar} === "object") ? ${tmpVar}.variant : ${tmpVar};`);

  let conditionIndex = 0;
  for (const arm of arms) {
    // Recursively rewrite nested match expressions in arm results
    const result = arm.result.includes("match ") ? rewriteMatchExpr(arm.result) : arm.result;
    if (arm.kind === "wildcard") {
      lines.push(`  else return ${result};`);
    } else {
      const kw = conditionIndex === 0 ? "if" : "else if";
      let condition: string;
      let prelude = "";
      if (arm.kind === "not") {
        // §42: `not` match arm checks for absence (null or undefined)
        condition = `${tmpVar} === null || ${tmpVar} === undefined`;
      } else if (arm.kind === "variant") {
        // §18 pipe-alternation: `.A | .B | .C => result` emits OR-chain.
        // Singleton variant arms use a single equality check (unchanged path).
        if (arm.tests && arm.tests.length > 1) {
          condition = arm.tests.map(t => `${tagVar} === "${t}"`).join(" || ");
        } else {
          condition = `${tagVar} === "${arm.test}"`;
        }
        if (arm.binding) {
          const bound = payloadBindingPrelude(arm.test ?? "", arm.binding, tmpVar, _wbFields);
          if (typeof bound !== "string") {
            recordRefusedLowering(new CGError(bound.code, bound.message, currentLoweringSpan() as object), null);
            return prefix + `null /* ${bound.code} */`;
          }
          prelude = bound;
        }
      } else if (arm.tests && arm.tests.length > 1) {
        // S469 r7 — a literal alternation (`"a" | "b" :>`, `1 | 2 :>`, mixed): every alternate.
        condition = arm.tests.map(t => `${tmpVar} === ${t}`).join(" || ");
      } else {
        condition = `${tmpVar} === ${arm.test}`;
      }
      lines.push(prelude
        ? `  ${kw} (${condition}) { ${prelude}return ${result}; }`
        : `  ${kw} (${condition}) return ${result};`);
      conditionIndex++;
    }
  }

  lines.push(`})()`);
  // S469 (g-server-return-match-failable-subject-unawaited-s469) — the IIFE header follows its
  // emitted body, by the rule the structured value IIFE uses (emit-control-flow.ts
  // `_iifeHasOwnAwait`): a subject or arm the upstream lowering awaited (a server function's
  // `v = match check(p) { … }` — `await check(p)`) makes it `await (async function() { … })()`.
  // The `await` there is legal: the upstream emitter awaits only in an async host (a sync
  // callback emits the call bare). The sync header stranded that `await` (E-CODEGEN-INVALID-LOGIC).
  if (iifeLinesHaveOwnAwait(lines)) lines[0] = `await (async function() {`;

  return prefix + lines.join("\n");
}

// ---------------------------------------------------------------------------
// rewriteFnKeyword
// ---------------------------------------------------------------------------

/**
 * Rewrite scrml `fn` shorthand to `function` keyword — in CODE only (`replaceInCode`): the word
 * `fn` inside a string, a template literal's text or a comment is the author's text, not the
 * keyword (g-impl1-bootstrap-build-rewrites-string-literals-s473,
 * g-match-arm-string-literal-fn-rewritten-to-function). A template's `${ … }` is code.
 */
export function rewriteFnKeyword(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  return replaceInCode(expr, /\bfn\b/g, "function");
}

// ---------------------------------------------------------------------------
// findMatchingBrace / fixBlockBody / rewriteInlineFunctionBodies
// ---------------------------------------------------------------------------

function findMatchingBrace(str: string, openPos: number): number {
  let depth = 1;
  let j = openPos + 1;
  let inStr: string | null = null;
  while (j < str.length && depth > 0) {
    const ch = str[j];
    if (inStr === null) {
      if (ch === '"' || ch === "'" || ch === '`') inStr = ch;
      else if (ch === '{') depth++;
      else if (ch === '}') depth--;
    } else {
      if (ch === '\\') { j++; }
      else if (ch === inStr) inStr = null;
    }
    if (depth > 0) j++;
  }
  return depth === 0 ? j : -1;
}

function fixBlockBody(body: string): string {
  if (!body) return body;

  const hasSemicolons = /;/.test(body);
  const hasNewlines = /\n/.test(body);

  let processed = "";
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < body.length) {
        if (body[j] === '\\') { j += 2; continue; }
        if (body[j] === ch) { j++; break; }
        j++;
      }
      processed += body.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '{') {
      const closeIdx = findMatchingBrace(body, i);
      if (closeIdx > i) {
        const innerBody = body.slice(i + 1, closeIdx).trim();
        const fixedInner = fixBlockBody(innerBody);
        processed += "{ " + fixedInner + " }";
        i = closeIdx + 1;
        continue;
      }
    }
    processed += ch;
    i++;
  }

  if (!hasSemicolons && !hasNewlines) {
    const stmts = splitBareExprStatements(processed);
    if (stmts.length > 1) {
      return stmts.map((s: string) => s.trim()).filter(Boolean).join("; ");
    }
  }

  return processed;
}

/**
 * Rewrite inline function bodies to insert semicolons between merged statements.
 */
export function rewriteInlineFunctionBodies(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  if (!expr.includes("function")) return expr;
  const result: string[] = [];
  let i = 0;
  // S478 — a `function (…) {` head is recognised in CODE only (`codeOnlyView`): the same
  // words inside a string are text, and their "body" must not get semicolons inserted.
  const view = codeOnlyView(expr);

  while (i < expr.length) {
    const funcMatch = view[i] === "f" ? view.slice(i).match(/^(function\s*\([^)]*\)\s*)\{/) : null;
    if (funcMatch) {
      result.push(expr.slice(i, i + funcMatch[1].length));
      i += funcMatch[1].length;
      if (expr[i] === '{') {
        const closeIdx = findMatchingBrace(expr, i);
        if (closeIdx > i) {
          const body = expr.slice(i + 1, closeIdx).trim();
          const fixedBody = fixBlockBody(body);
          result.push("{ ");
          result.push(fixedBody);
          result.push(" }");
          i = closeIdx + 1;
          continue;
        }
      }
    }
    result.push(expr[i]);
    i++;
  }

  return result.join("");
}

// ---------------------------------------------------------------------------
// rewriteEnumToEnum
// ---------------------------------------------------------------------------

/**
 * Rewrite `EnumType.toEnum(expr)` and `toEnum(EnumType, expr)` to runtime lookup table calls.
 *
 * §14.4.1 — Method form:   `Status.toEnum(raw)` → `(Status_toEnum[raw] ?? null)`
 * §14.4.1 — Function form: `toEnum(Status, raw)` → `(Status_toEnum[raw] ?? null)`
 *
 * Returns null (JS) on no match. In scrml source, `not` is the absence value (§42);
 * `not` compiles to null/undefined in JS. The `?? null` fallback here is correct.
 *
 * DB workflow idiom (§14.4.3): use toEnum() inside .map() on query results:
 *   @tasks = ?{`SELECT * FROM tasks`}.all().map(row => ({
 *     ...row,
 *     status: TaskStatus.toEnum(row.status) ?? row.status
 *   }))
 */
export function rewriteEnumToEnum(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  // S478 — both forms act in code only (`replaceInCode`); a string ARGUMENT
  // (`Status.toEnum("x")`) is spanned and kept byte for byte.
  // Method form: Status.toEnum(rawValue)
  expr = replaceInCode(
    expr,
    /\b([A-Z][A-Za-z0-9_]*)\s*\.\s*toEnum\s*\(\s*([^)]+)\s*\)/g,
    (_: string, typeName: string, arg: string) => `(${typeName}_toEnum[${arg.trim()}] ?? null)`,
  );
  // Function form: toEnum(Status, rawValue)
  expr = replaceInCode(
    expr,
    /\btoEnum\s*\(\s*([A-Z][A-Za-z0-9_]*)\s*,\s*([^)]+)\s*\)/g,
    (_, typeName: string, arg: string) => `(${typeName}_toEnum[${arg.trim()}] ?? null)`,
  );
  return expr;
}

// ---------------------------------------------------------------------------
// rewriteEnumVariantAccess
// ---------------------------------------------------------------------------

/**
 * Rewrite value-position enum variant references to string literals.
 */
// ---------------------------------------------------------------------------
// stripTransitionsBlock
// ---------------------------------------------------------------------------

/**
 * §51.2: Strip `transitions { ... }` blocks from enum body text.
 * These are parsed by the type system but must not appear in JS output.
 */
function stripTransitionsBlock(expr: string): string {
  if (!expr || expr.indexOf("transitions") < 0) return expr;
  // S478 — located and brace-matched on the CODE-ONLY view (`codeOnlyView`): the word in a
  // string is text, and a brace inside a string in the block cannot end it early.
  const view = codeOnlyView(expr);
  const idx = view.indexOf("transitions");
  if (idx < 0) return expr;
  // Check that "transitions" is followed by whitespace+brace (not a variable name)
  const afterTransitions = view.slice(idx + "transitions".length);
  if (!/^\s*\{/.test(afterTransitions)) return expr;
  const braceStart = view.indexOf("{", idx + "transitions".length);
  if (braceStart < 0) return expr;
  let depth = 0;
  let i = braceStart;
  while (i < view.length) {
    if (view[i] === "{") depth++;
    else if (view[i] === "}") { depth--; if (depth === 0) { i++; break; } }
    i++;
  }
  // Remove the transitions keyword + braced block
  return expr.slice(0, idx).trimEnd() + "\n" + expr.slice(i);
}

export function rewriteEnumVariantAccess(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;

  // S97 — unmask bare-variant placeholders. `preprocessForAcorn` rewrites
  // `.Variant` → `__scrml_bare_variant_Variant__` so acorn can parse the
  // surrounding expression. The structured-AST path (`esTreeToExprNode`
  // line 1008) unmasks placeholders back to `IdentExpr { name: ".X" }`,
  // but the STRING-REWRITE path (this function and its callers — e.g.
  // match-arm RHS via `emitMatchExpr` → `emitExprField(null, arm.result,
  // ctx)` → `rewriteExpr`) never sees the structured walker. Pre-fix the
  // placeholder leaked verbatim into client JS, producing
  // `return __scrml_bare_variant_Active__;` — a ReferenceError at runtime.
  //
  // Asymmetry that surfaced this: `preprocessMatchExprs` (expression-
  // parser.ts) extracts match-arm bodies as quoted string literals
  // (`__scrml_match__(subject, ".A => result", ...)`) BEFORE the bare-
  // variant rewrite runs. The bare-variant regex's negative lookbehind
  // includes `"` so the LHS-position `.Variant` directly after the opening
  // quote is skipped (`".A => ...` stays as `.A`). But the RHS `.Variant`
  // (preceded by space-or-arrow) is rewritten to a placeholder INSIDE
  // the quoted arm string. The unmask here closes that asymmetry.
  //
  // Conversion is `__scrml_bare_variant_X__` → `.X`; the existing rewrites
  // below then handle `.X` per shape:
  //   - unit variant   `.X`         → `"X"` (line below regex)
  //   - payload-call   `.X(args)`   → `{ variant: "X", data: {...} }` via
  //                                  `_rewritePayloadVariantConstructorCalls`
  expr = expr.replace(/__scrml_bare_variant_([A-Z][A-Za-z0-9_]*)__/g, ".$1");

  // Block-splitter adds spaces around `.` — collapse `X . UpperIdent` → `X.UpperIdent`
  // so the negative lookbehind below can correctly distinguish member access (e.g.
  // `Color . Red` → `Color.Red`, kept as-is) from standalone `.VariantName`.
  // Only collapse when the property starts uppercase to avoid touching `todo . completed`.
  //
  // S478 — every pattern from here on acts in CODE only (`replaceInCode`): `.Variant`, `X.y`
  // and `T::V` inside a string, a template literal's text or a comment are the author's text
  // (g-impl1-bootstrap-build-rewrites-string-literals-s473,
  // g-match-arm-string-literal-paren-dot-capital-rewritten-as-enum-variant). The placeholder
  // unmask above stays whole-text: it restores a compiler placeholder, wherever it was put.
  expr = replaceInCode(expr, /([A-Za-z0-9_$])\s+\.\s+([A-Z][A-Za-z0-9_$]*)/g, "$1.$2");

  // §14.4.2 — EnumType.variants → EnumType_variants (PascalCase identifiers only)
  expr = replaceInCode(expr, /\b([A-Z][A-Za-z0-9_]*)\s*\.\s*variants\b/g, "$1_variants");

  // §14.5 — Payload variant construction is now handled by the emitted enum
  // constructor function (see emit-client.ts:emitEnumVariantObjects).
  // `Shape.Circle(10)` stays as a function call and produces the tagged-object
  // shape `{ variant: "Circle", data: { r: 10 } }` at runtime, aligned with
  // §19.3.2 `fail` so one runtime dispatches both. No inline string rewrite is
  // applied here — the previous `{variant, value: (arg)}` rewrite mis-named the
  // payload property and couldn't carry multi-field / named-field payloads.

  // S95 Bug 2 — bare-dot payload-variant constructor call.
  //
  // `.Variant(args)` is the bare-dot inference shape from §14.10 / §18.0.3
  // applied to a payload-bearing variant. Before this fix, the regex below
  // matched `.Variant` (with `\b` between the name and `(`) and rewrote
  // to `"Variant"(args)` — calling a string as a function. The structured
  // AST path (`emit-expr.ts:emitCall`) already handles this for ExprNode
  // input; this string-rewrite path handles escape-hatch (`${...}`),
  // event-handler bodies, and other legacy emission surfaces.
  //
  // Use the per-file variant-fields registry to look up the declared field
  // names so we can lower `.Variant(arg0, arg1)` to the canonical
  // `{ variant: "Variant", data: { field0: arg0, field1: arg1 } }` literal,
  // matching what the constructor function in the frozen enum object
  // returns (emit-client.ts:emitEnumVariantObjects).
  //
  // The match-and-replace below handles ONE level of paren-balanced args.
  // For arguments containing nested parens / commas (function calls,
  // ternaries with arrays, etc.) we walk the expression byte-by-byte to
  // find the matching `)`, then split args at top-level commas. This is
  // more robust than a single regex.
  expr = _rewritePayloadVariantConstructorCalls(expr);

  // Standalone .VariantName (unit variant — NOT followed by `(`) → "VariantName".
  // The `(?!\s*\()` negative lookahead excludes any payload-variant constructor
  // call form (now handled by `_rewritePayloadVariantConstructorCalls` above).
  expr = replaceInCode(expr, /(?<![A-Za-z0-9_$.])\.\s*([A-Z][A-Za-z0-9_]*)\b(?!\s*\()/g, '"$1"');
  // Qualified unit-variant READ (`Enum::Variant` / `::Variant`, NOT a call) → the
  // bare string tag. The `(?!\s*\()` negative lookahead is load-bearing: a
  // qualified payload-bearing CONSTRUCTOR CALL (`LoadError::NotFound(id)`) must
  // NOT be stripped to `"NotFound"(id)` — a string invoked as a function (the
  // g-failable-arm-nested-constructor-crash runtime crash). The call form is
  // collapsed to a valid frozen-enum constructor call below instead.
  expr = replaceInCode(expr, /\b[A-Z][A-Za-z0-9_]*\s*::\s*([A-Z][A-Za-z0-9_]*)\b(?!\s*\()/g, '"$1"');
  expr = replaceInCode(expr, /(?<![A-Za-z0-9_$])::\s*([A-Z][A-Za-z0-9_]*)\b(?!\s*\()/g, '"$1"');
  // A surviving qualified CONSTRUCTOR CALL (`Enum::Variant(args)` — the
  // `::`-strips above skipped it via the `(?!\s*\()` guard) collapses to the
  // standard member-access form `Enum.Variant(args)`, which invokes the frozen
  // enum object's `Variant` constructor (emit-client.ts:emitEnumVariantObjects)
  // and produces the canonical `{ variant, data }` tagged-object at runtime —
  // byte-identical to how the structured-AST path lowers the same construct in a
  // plain `function` body (the control). Closes g-failable-arm-nested-
  // constructor-crash (S195/S196).
  expr = replaceInCode(expr, /(\b[A-Z][A-Za-z0-9_]*)\s*::\s*([A-Z][A-Za-z0-9_]*)(\s*\()/g, '$1.$2$3');
  return expr;
}

/**
 * S95 Bug 2 — Lower bare-dot payload-variant constructor calls
 * `.Variant(arg0, arg1, ...)` to the canonical tagged-object literal
 * `{ variant: "Variant", data: { field0: arg0, field1: arg1, ... } }`.
 *
 * Field names come from the per-file variant-fields registry set via
 * `setVariantFieldsForRewriter`. When the registry is empty, the variant is
 * unknown, the variant is in the collision set, OR the arg list cannot be
 * paren-balanced, the call site is LEFT UNCHANGED — the unit-variant rewrite
 * below will not match (the `(?!\s*\()` lookahead) and the original
 * `.Variant(args)` survives into output (which is broken JS, but matches
 * the pre-S95 behavior for unknown variants — adopters get the same
 * surface). The structured AST path also has the same fall-through policy.
 *
 * Argument parsing handles paren-balanced contents (function calls, nested
 * tuples, ternaries with array literals, etc.) and splits at top-level commas.
 * Quoted strings (with both `"` and `'` and backtick) are skipped so a comma
 * inside a string doesn't split args.
 */
function _rewritePayloadVariantConstructorCalls(expr: string): string {
  if (!_rewriterVariantFields || _rewriterVariantFields.size === 0) return expr;
  // Quick exit: no `.X(` pattern in the expression at all.
  if (!/\.\s*[A-Z][A-Za-z0-9_]*\s*\(/.test(expr)) return expr;

  const out: string[] = [];
  let i = 0;
  const n = expr.length;
  // Bare-dot variant-call detection: a `.` NOT preceded by an identifier or
  // another dot (negative lookbehind in regex space), followed by a
  // PascalCase ident, then optional whitespace, then `(`. We re-implement the
  // negative lookbehind manually since we're walking the string by hand.
  while (i < n) {
    const ch = expr[i];
    // Skip past string literals (including template literals) so their
    // contents don't accidentally match.
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out.push(ch);
      i++;
      while (i < n) {
        const c = expr[i];
        out.push(c);
        i++;
        if (c === "\\" && i < n) {
          out.push(expr[i]);
          i++;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    if (ch !== ".") {
      out.push(ch);
      i++;
      continue;
    }
    // Found `.` — check the negative lookbehind.
    const prev = i > 0 ? expr[i - 1] : "";
    const prevIsIdent = /[A-Za-z0-9_$.]/.test(prev);
    if (prevIsIdent) {
      out.push(ch);
      i++;
      continue;
    }
    // Scan past whitespace + variant name.
    let j = i + 1;
    while (j < n && /\s/.test(expr[j])) j++;
    if (j >= n || !/[A-Z]/.test(expr[j])) {
      out.push(ch);
      i++;
      continue;
    }
    const variantStart = j;
    while (j < n && /[A-Za-z0-9_]/.test(expr[j])) j++;
    const variantName = expr.slice(variantStart, j);
    // Look for `(` after optional whitespace.
    let k = j;
    while (k < n && /\s/.test(expr[k])) k++;
    if (k >= n || expr[k] !== "(") {
      out.push(ch);
      i++;
      continue;
    }
    // Found `.Variant(`. Look up the field schema.
    const collisions = _rewriterVariantFieldCollisions;
    if (collisions && collisions.has(variantName)) {
      // Ambiguous variant name across enums in this file — fall through;
      // the legacy regex below will skip this (negative lookahead) and the
      // original `.Variant(args)` survives. (Adopters should use qualified
      // `Enum.Variant(args)` form to disambiguate.)
      out.push(ch);
      i++;
      continue;
    }
    const fieldNames = _rewriterVariantFields.get(variantName) ?? null;
    if (fieldNames === null) {
      // Unknown variant in registry — pass through unchanged.
      out.push(ch);
      i++;
      continue;
    }
    // Walk paren-balanced contents starting at `k` (position of `(`).
    const argsStart = k + 1;
    let depth = 1;
    let m = argsStart;
    let inStr: string | null = null;
    while (m < n && depth > 0) {
      const c = expr[m];
      if (inStr !== null) {
        if (c === "\\" && m + 1 < n) {
          m += 2;
          continue;
        }
        if (c === inStr) inStr = null;
        m++;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        inStr = c;
        m++;
        continue;
      }
      if (c === "(") depth++;
      else if (c === ")") depth--;
      m++;
    }
    if (depth !== 0) {
      // Unbalanced parens — bail out conservatively.
      out.push(ch);
      i++;
      continue;
    }
    // Args text is between argsStart and m-1; closing paren is at m-1.
    const argsText = expr.slice(argsStart, m - 1);
    // Split at top-level commas (respecting nested parens/brackets/braces +
    // string literals).
    const argList: string[] = _splitTopLevelArgs(argsText);
    // S142 gate-tail (surface): named-field construction `.X(field: value)`
    // (§18.7 named form, symmetric to named destructuring). When an arg is
    // already in `name: value` form, the field name is on the arg — DON'T
    // re-prefix with the positional fieldNames[p] (that produced the malformed
    // `field: field: value`). Detect named vs positional per arg; for named
    // args emit the `name: value` pair verbatim (validated upstream by the
    // typer), for positional args keep the field-name-by-position mapping.
    const NAMED_ARG_RE = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:(?!:)\s*([\s\S]+)$/;
    const pairs: string[] = [];
    const pairCount = Math.min(argList.length, fieldNames.length);
    for (let p = 0; p < argList.length; p++) {
      const named = argList[p].match(NAMED_ARG_RE);
      if (named) {
        // Already `name: value` — emit verbatim (canonical-spaced).
        pairs.push(`${named[1]}: ${named[2].trim()}`);
      } else if (p < pairCount) {
        // Positional — pair with the declared field name by position.
        pairs.push(`${fieldNames[p]}: ${argList[p].trim()}`);
      }
    }
    const dataLiteral = pairs.length === 0 ? "{}" : `{ ${pairs.join(", ")} }`;
    out.push(`{ variant: ${JSON.stringify(variantName)}, data: ${dataLiteral} }`);
    i = m; // skip past the closing `)`
  }
  return out.join("");
}

/**
 * Split a comma-separated argument list at TOP-LEVEL commas, respecting
 * paren / bracket / brace nesting and quoted-string contents.
 */
function _splitTopLevelArgs(args: string): string[] {
  if (args.trim().length === 0) return [];
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  let inStr: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (inStr !== null) {
      if (c === "\\" && i + 1 < args.length) {
        i++;
        continue;
      }
      if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      inStr = c;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      out.push(args.slice(start, i));
      start = i + 1;
    }
  }
  out.push(args.slice(start));
  return out;
}

// ---------------------------------------------------------------------------
// rewriteStructConstruction
// ---------------------------------------------------------------------------

/**
 * Rewrite `StructName { fields }` struct construction literals to plain JS objects.
 *
 * Structs are pure data (§14.3) — they compile to plain JS objects.
 * `Mario { x: 1, y: 2 }` → `{ x: 1, y: 2 }`
 *
 * Safety rules:
 * - Only matches PascalCase identifier immediately followed by `{` (optional whitespace).
 * - NOT preceded by `.` (which would be an enum member access already rewritten).
 * - NOT preceded by identifier chars (word boundary).
 * - Excludes class declarations (keyword `class` or `extends` before the name).
 *
 * This runs AFTER rewriteEnumVariantAccess, so `Foo.Bar(x)` is already gone
 * and cannot be confused with struct construction.
 */
export function rewriteStructConstruction(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  // Quick exit: no PascalCase identifier candidates
  if (!/[A-Z]/.test(expr)) return expr;

  // S478 — code only (`replaceInCode`): `"Hello {name}"` is text, not `Hello { … }`.
  return replaceInCode(
    expr,
    /(?<![.A-Za-z0-9_$])([A-Z][A-Za-z0-9_]*)\s*\{/g,
    (match: string, name: string, offset: number) => {
      // Don't rewrite class declarations: `class Foo {` or `extends Foo {`
      const before = expr.slice(Math.max(0, offset - 15), offset);
      if (/\b(?:class|extends)\s+$/.test(before)) return match;
      // Don't rewrite export/function/interface/type declarations
      if (/\b(?:function|interface|type|enum)\s+$/.test(before)) return match;
      return "{";
    }
  );
}

// ---------------------------------------------------------------------------
// rewriteEqualityOps
// ---------------------------------------------------------------------------

/**
 * Lower scrml equality operators per §45.4 (client Pass 18).
 *
 * §45.1: "`==` is scrml's sole equality operator. It performs structural value
 * comparison." Both operands statically primitive -> `===` / `!==`; otherwise
 * `_scrml_structural_eq(l, r)` / `!_scrml_structural_eq(l, r)` — the same
 * decision the structured emitter (emit-expr.ts `emitBinary`) makes. The text is
 * PARSED (acorn) and each `==` / `!=` node is rewritten in place; see
 * string-equality-lowering.ts. (Until S468 this pass regex-replaced every `==`
 * with `===` — reference equality for structs / maps / payload enums; gap
 * g-structural-eq-emitted-as-strict-eq-outside-typed-fn-bodies-s464.)
 */
// ---------------------------------------------------------------------------
// rewriteVariantTagReads — S470 (s470-unit-variant-tag-read)
// ---------------------------------------------------------------------------

/**
 * The string-path twin of emit-expr.ts `emitMember`'s `.variant` lowering: a
 * `.variant` VALUE read in text the structured emitter never saw (a handler
 * attribute, a `match` arm lowered from text, an engine / `<match>` body kept
 * as text, a server text lowering) is lowered to the variant tag read, the same
 * `lowerVariantTagRead` form. A unit variant is its bare tag string (§51.3.2),
 * so the plain read was `undefined` there and `x.variant == "Gone"` disagreed
 * with `x is .Gone`.
 *
 * Runs as the LAST pass of both pipelines, over the finished JS text. Only code
 * is read: string / template-static / regex / comment text is masked out
 * (`rewriteCodeSegments`, the shared fence), so a `.variant` in a literal is not
 * touched and a literal's brackets cannot mislead the operand scan. The operand
 * is the member / call / index chain left of the `.` (the `_scanChainStartLeft`
 * walk, `?.`-aware). Left as a plain member (a PLACE, not a read): an assignment
 * / compound-assignment / `++` / `--` / `delete` target, a method call
 * `x.variant(…)`, a tagged template, a `new` operand; and the compiler's own
 * reads (`__scrml_is_v`, an `_scrml_*` temporary, a read already lowered).
 */
let _variantPlaceText = 0;
/**
 * Run `f` with the text `f` lowers known to be an assignment PATTERN (an escape-hatch
 * `[s.variant, s.k]` target, review F4): its binding targets are places, its defaults and
 * computed keys still reads (review H1).
 */
export function asVariantPlaceText<T>(f: () => T): T {
  _variantPlaceText++;
  try { return f(); } finally { _variantPlaceText--; }
}

export function rewriteVariantTagReads(expr: string): string {
  if (!expr || typeof expr !== "string" || !/\bvariant\b/.test(expr)) return expr;
  let out = lowerTextVariantPatterns(expr);
  let cursor = 0;
  for (let guard = 0; guard < 1000; guard++) {
    const masked = maskNonCode(out);
    if (masked === null) return out;
    // `.variant`, or a literal-key `["variant"]` / `['variant']` / `` [`variant`] `` (review F3;
    // the key's text is masked, so the original is checked).
    const re = /\.\s*variant\b|\[\s*#{9}\s*\]/g;
    re.lastIndex = cursor;
    let m: RegExpExecArray | null;
    let done = true;
    while ((m = re.exec(masked)) !== null) {
      const dotIdx = m.index;
      const after = dotIdx + m[0].length;
      const bracket = m[0][0] === "[";
      if (bracket && !/^\[\s*(["'`])variant\1\s*\]$/.test(out.slice(dotIdx, after))) continue;
      const lowered = lowerOneVariantRead(out, masked, dotIdx, after, bracket);
      if (lowered === null) continue;
      out = out.slice(0, lowered.start) + lowered.text + out.slice(after);
      cursor = lowered.start + lowered.text.length;
      done = false;
      break;
    }
    if (done) return out;
  }
  return out;
}

/**
 * Review F2, the string path — a destructuring pattern in TEXT that names a `variant` key
 * (`const { variant } = @st` in a `when` body). A declaration with the key at its top
 * level destructures from `variantDestructureSource`'s form (a tag string read as
 * `{ variant: tag }`); any other pattern naming `variant` (nested, a parameter, a `for`
 * head, an assignment) is refused — a pattern cannot read a unit variant's tag.
 */
function lowerTextVariantPatterns(expr: string): string {
  if (!/\bvariant\b/.test(expr)) return expr;
  let out = expr;
  let from = 0;
  for (let guard = 0; guard < 200; guard++) {
    const masked = maskNonCode(out);
    if (masked === null) return out;
    // Review G1 — an object OR array pattern, at any position (a later declarator, an
    // array element, a nested group), naming `variant` as a key at any depth, quoted or
    // computed (`{ "variant": v }`, `{ ["variant"]: v }`).
    const re = /[{[]/g;
    re.lastIndex = from;
    const om = re.exec(masked);
    if (!om) return out;
    const open = om.index;
    const close = matchingClose(masked, open);
    if (close < 0) return out;
    from = open + 1;
    if (!isPatternGroup(masked, open, close)) continue;
    // Only the outermost pattern is judged (an inner group is part of it).
    if (enclosingPatternOpen(masked, open)) continue;
    const keys = variantKeysIn(out, masked, open, close);
    if (keys.length === 0) continue;
    const group = masked.slice(open, close + 1);
    const top = topLevelKeys(group);
    const isDecl = masked[open] === "{" && /\b(?:const|let|var)\s*$/.test(masked.slice(0, open)) && !/\bfor\s*\(\s*(?:const|let|var)\s*$/.test(masked.slice(0, open));
    const eq = /^\s*=(?![=>])/.exec(masked.slice(close + 1));
    // Lowerable: the first declarator of a `const` / `let` / `var`, an object pattern, whose ONLY
    // `variant` key is a plain one at its own level.
    if (isDecl && eq && top.includes("variant") && keys.length === 1 && keys[0].depth === 1 && !keys[0].quoted) {
      const initStart = close + 1 + eq[0].length;
      const initEnd = initializerEnd(masked, initStart);
      const init = out.slice(initStart, initEnd);
      // Already the destructuring source (the structured split's own text): leave it.
      if (/^\s*\(\(__scrml_is_v\) => typeof __scrml_is_v === "string" \? \{ variant: __scrml_is_v \}/.test(init)) { from = initEnd; continue; }
      const wrapped = ` ((__scrml_is_v) => typeof __scrml_is_v === "string" ? { variant: __scrml_is_v } : __scrml_is_v)(${init.trim()})`;
      out = out.slice(0, initStart) + wrapped + out.slice(initEnd);
      from = initStart + wrapped.length;
      continue;
    }
    recordRefusedLowering(new CGError(
      "E-CODEGEN-INVALID-LOGIC",
      "E-CODEGEN-INVALID-LOGIC: this destructuring pattern names a `variant` key where the compiler cannot " +
        "lower it (a nested pattern, a parameter, a `for` head, or an assignment). A unit enum variant is its " +
        "bare tag (§51.3.2), so the pattern would bind `undefined` and a gate on it would fail open. Bind the " +
        "whole value and read `x.variant` (or test `x is .V`) instead.",
      currentLoweringSpan() ?? {},
    ), null);
    return out;
  }
  return out;
}

function matchingClose(m: string, open: number): number {
  let d = 0;
  for (let j = open; j < m.length; j++) {
    const c = m[j];
    if (c === "(" || c === "[" || c === "{") d++;
    else if (c === ")" || c === "]" || c === "}") { d--; if (d === 0) return j; }
  }
  return -1;
}

/**
 * Is the `{` / `[` group [open, close] a destructuring PATTERN? An object group as
 * `classifyBraceGroup` decides; an array group when it is assigned to (`[…] = …`), declared
 * (`const [ … ]`, a `for` head), or an arrow parameter (`([…]) =>`).
 */
function isPatternGroup(m: string, open: number, close: number): boolean {
  if (m[open] === "{") return classifyBraceGroup(m, open, close + 1) === "binding-pattern";
  const after = m.slice(close + 1);
  if (/^\s*=(?![=>])/.test(after)) return true;
  if (/\b(?:const|let|var)\s*$/.test(m.slice(0, open))) return true;
  if (/^\s*\)\s*=>/.test(after) && /\(\s*$/.test(m.slice(0, open))) return true;
  return false;
}

/** Is the group at `open` inside another destructuring pattern group (`{ e: { variant } } = …`)? */
function enclosingPatternOpen(m: string, open: number): boolean {
  let d = 0;
  for (let k = open - 1; k >= 0; k--) {
    const c = m[k];
    if (c === ")" || c === "]" || c === "}") { d++; continue; }
    if (c === "(" || c === "[" || c === "{") {
      if (d > 0) { d--; continue; }
      if (c === "(") return false;
      const cl = matchingClose(m, k);
      if (cl < 0) return false;
      if (isPatternGroup(m, k, cl)) return true;
    }
  }
  return false;
}

/**
 * Every `variant` KEY of an object group inside the pattern [open, close]: plain
 * (`{ variant }`, `{ variant: v }`, `{ variant = d }`), quoted (`{ "variant": v }`) or computed
 * with a literal (`{ ["variant"]: v }`). `depth` is the object nesting (1 = the pattern's own
 * object level when it is an object pattern). A `variant` that is a default VALUE or an array
 * element binding is not a key and is not listed.
 */
function variantKeysIn(out: string, m: string, open: number, close: number): Array<{ depth: number; quoted: boolean }> {
  const keys: Array<{ depth: number; quoted: boolean }> = [];
  const stack: string[] = [];
  for (let j = open; j <= close; j++) {
    const c = m[j];
    if (c === "{" || c === "[" || c === "(") { stack.push(c); }
    else if (c === "}" || c === "]" || c === ")") { stack.pop(); continue; }
    if ((c === "{" || c === ",") && stack[stack.length - 1] === "{") {
      const rest = m.slice(j + 1);
      const k = /^\s*(variant|#{9}|\[\s*#{9}\s*\])\s*(?=[,}:=])/.exec(rest);
      if (!k) continue;
      const raw = out.slice(j + 1 + (k[0].length - k[0].trimStart().length), j + 1 + k[0].length).trim();
      const quoted = k[1] !== "variant";
      if (quoted && !/^(?:(["'])variant\1|\[\s*(["'`])variant\2\s*\])$/.test(raw)) continue;
      const depth = stack.filter((x) => x === "{").length;
      keys.push({ depth, quoted });
    }
  }
  return keys;
}

/** The keys of an object pattern's own level (`{ a, b: c, d = 1, e: { f } }` → a, b, d, e). */
function topLevelKeys(group: string): string[] {
  const keys: string[] = [];
  let d = 0, seg = "";
  const flush = () => { const k = /^\s*(?:\.\.\.)?\s*([A-Za-z_$][\w$]*)/.exec(seg); if (k && !/^\s*\.\.\./.test(seg)) keys.push(k[1]); seg = ""; };
  for (let j = 1; j < group.length - 1; j++) {
    const c = group[j];
    if (c === "(" || c === "[" || c === "{") d++;
    else if (c === ")" || c === "]" || c === "}") d--;
    if (d === 0 && c === ",") { flush(); continue; }
    seg += c;
  }
  flush();
  return keys;
}

/** Does a pattern NESTED in this group name `variant` (a key the top-level split cannot reach)? */
function nestedKeyNamesVariant(group: string): boolean {
  const inner = group.slice(1, -1);
  let d = 0;
  for (let j = 0; j < inner.length; j++) {
    const c = inner[j];
    if (c === "{" || c === "[") { d++; continue; }
    if (c === "}" || c === "]") { d--; continue; }
    if (d > 0 && /\bvariant\b/.test(inner.slice(j, j + 7)) && !/[\w$.]/.test(inner[j - 1] ?? "")) return true;
  }
  return false;
}

/** End (exclusive) of a declaration initializer starting at `i`: a depth-0 `;` / `,`, an unmatched close, or a statement-ending newline. */
function initializerEnd(m: string, i: number): number {
  let d = 0;
  for (let j = i; j < m.length; j++) {
    const c = m[j];
    if (c === "(" || c === "[" || c === "{") { d++; continue; }
    if (c === ")" || c === "]" || c === "}") { if (d === 0) return j; d--; continue; }
    if (d === 0 && (c === ";" || c === ",")) return j;
    if (d === 0 && c === "\n") {
      const before = m.slice(i, j).trimEnd();
      const after = m.slice(j + 1).trimStart();
      if (before && !/[-+*/%&|^!=<>?:.,(]$/.test(before) && !/^[.?\])}+\-*/%&|^=<>:,]/.test(after)) return j;
    }
  }
  return m.length;
}

/** `expr` with each comment (a masked run opening `//` or `/*`) replaced by spaces; newlines kept. */
function blankComments(expr: string): string {
  const masked = maskNonCode(expr);
  if (masked === null) return expr;
  let out = "";
  let i = 0;
  while (i < expr.length) {
    if (masked[i] === "#" && expr[i] === "/" && (expr[i + 1] === "*" || expr[i + 1] === "/")) {
      let j: number;
      if (expr[i + 1] === "*") { const c = expr.indexOf("*/", i + 2); j = c < 0 ? expr.length : c + 2; }
      else { const nl = expr.indexOf("\n", i); j = nl < 0 ? expr.length : nl; }
      out += expr.slice(i, j).replace(/[^\n]/g, " ");
      i = j;
      continue;
    }
    if (masked[i] === "#") {
      // S491 — a literal, copied whole: the `//` in `"https://x"` does not open a comment.
      const j = literalPieceEnd(expr, masked, i);
      out += expr.slice(i, j);
      i = j;
      continue;
    }
    out += expr[i++];
  }
  return out;
}

/**
 * Index just past the literal piece that starts at the masked `expr[i]`: a quoted string, a
 * regex, or a run of template text (from its backtick, or from the `}` of an interpolation,
 * to the closing backtick or the next interpolation).
 */
function literalPieceEnd(expr: string, masked: string, i: number): number {
  const c = expr[i];
  const quote = c === '"' || c === "'" ? c : c === "/" ? "" : "`";
  let j = i + 1;
  while (j < expr.length && masked[j] === "#") {
    if (expr[j] === "\\") { j += 2; continue; }
    if (expr[j++] === quote) break;
  }
  return Math.min(j, expr.length);
}

/** `expr` with every non-code character (literal / comment text) replaced by `#`; null if the fence changed the length. */
function maskNonCode(expr: string): string | null {
  const MARK = "\u0001";
  const marked = rewriteCodeSegments(expr, (seg) => MARK.repeat(seg.length));
  if (marked.length !== expr.length) return null;
  let m = "";
  for (let i = 0; i < expr.length; i++) m += marked[i] === MARK ? expr[i] : "#";
  return m;
}

const PLACE_AFTER_RE = /^\s*(?:=(?![=>])|\+\+|--|(?:\*\*|<<|>>>|>>|&&|\|\||\?\?|[-+*/%&|^])=|\(|\?\.\(|`)/;

function lowerOneVariantRead(
  out: string, masked: string, dotIdx: number, after: number, bracket = false,
): { start: number; text: string } | null {
  // `x.variant = …`, `x.variant += …`, `x.variant++`, `x.variant(…)`, `` x.variant`…` ``: a place.
  // A comment between the member and the operator is whitespace (`x.variant /*c*/ = 1`;
  // a comment is masked `#`, and no other literal can stand there).
  if (/^\s*`/.test(out.slice(after))) return null;
  if (PLACE_AFTER_RE.test(masked.slice(after).replace(/^[\s#]+/, " "))) return null;
  let optional = false;
  let end = dotIdx - 1;
  if (bracket) {
    if (end >= 1 && masked[end] === "." && masked[end - 1] === "?") { optional = true; end -= 2; }
  } else if (end >= 0 && masked[end] === "?") { optional = true; end--; }
  while (end >= 0 && /\s/.test(masked[end])) end--;
  if (end < 0 || !/[A-Za-z0-9_$)\]]/.test(masked[end])) return null;
  const start = scanVariantOperandStart(masked, end);
  if (start < 0 || start > end || masked[start] === "#") return null;
  const operandMasked = masked.slice(start, end + 1);
  if (operandMasked.includes("?.")) optional = true;
  // A number literal (`1.variant` is not this), or a member link of a longer name.
  if (/^\d/.test(operandMasked)) return null;
  // Before the chain: `++` / `--` / `delete` make it a place; `new X().variant` is
  // `(new X()).variant` — the operand is the whole `new X()` (review F7); `new X.variant`
  // constructs `X.variant` (left alone). `for (x.variant of / in …)` assigns it: a place.
  let b = start - 1;
  while (b >= 0 && /\s/.test(masked[b])) b--;
  if (b >= 1 && (masked.slice(b - 1, b + 1) === "++" || masked.slice(b - 1, b + 1) === "--")) return null;
  if (/\bfor\s*\(\s*$/.test(masked.slice(0, start)) && /^[\s#]*(?:of|in)\b/.test(masked.slice(after))) return null;
  if (inAssignmentPattern(masked, start)) return null;
  let opStart = start;
  if (b >= 0 && /[A-Za-z0-9_$]/.test(masked[b])) {
    let w = b;
    while (w >= 0 && /[A-Za-z0-9_$]/.test(masked[w])) w--;
    const word = masked.slice(w + 1, b + 1);
    if (word === "delete") return null;
    if (word === "new") {
      if (!/\)\s*$/.test(operandMasked)) return null;
      opStart = w + 1;
    }
  }
  const startFinal = opStart;
  const operand = out.slice(startFinal, end + 1).trim();
  // The compiler's own reads: the lowering's IIFE parameter, a compiler temporary
  // (`_scrml_match_4.variant` inside a match dispatcher's object branch).
  if (operand === IS_OP_IIFE_LOCAL || /^_{1,2}scrml_[A-Za-z0-9_$]*$/.test(operand)) return null;
  // The `is .V` lowering's own two reads (`lowerVariantCheck`: `(function(__v){return (typeof __v ===
  // "object" && __v !== null && typeof __v.variant === "string" ? __v.variant : __v) === …`).
  // (Token-spaced too: a raw that passed the block splitter reads `(function (__v) { return (typeof …`.)
  if (operand === "__v" && /\(\s*function\s*\(\s*__v\s*\)\s*\{\s*return\s*\(\s*typeof\s+__v\s*===\s*"object"\s*&&\s*__v\s*!==\s*null\s*&&\s*typeof\s+(?:__v\s*\.\s*variant\s*===\s*"string"\s*\?\s*)?$/.test(out.slice(Math.max(0, start - 200), start))) return null;
  // Already lowered: `(typeof x === "string" ? x : x.variant)`.
  const escOp = operand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`typeof\\s+${escOp}\\s*===\\s*"string"\\s*\\?\\s*${escOp}\\s*:\\s*$`).test(out.slice(0, start))) return null;
  const trivial = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(operand);
  return { start: startFinal, text: lowerVariantTagRead(operand, trivial, optional) };
}

/**
 * Review F4 — is the read at `pos` an element of an assignment PATTERN (`[x.variant] = …`,
 * `({ q: x.variant } = o)`, nested)? Walk out through the enclosing `[` / `{` groups (a `(`
 * ends the walk): any whose close is followed by `=` (not `==` / `=>`) is a pattern.
 */
function inAssignmentPattern(masked: string, pos: number): boolean {
  // Review H1 — only a pattern's BINDING TARGETS are places. A default (`{ a = x.variant }`,
  // `[a = x.variant]`), a computed key (`{ [x.variant]: v }`) or anything nested in one is an
  // ordinary expression: a read. Walk out to the enclosing groups (innermost first; a `(` ends it).
  const groups: Array<{ open: number; close: number }> = [];
  let depth = 0;
  for (let k = pos - 1; k >= 0; k--) {
    const c = masked[k];
    if (c === ")" || c === "]" || c === "}") { depth++; continue; }
    if (c === "(" || c === "[" || c === "{") {
      if (depth > 0) { depth--; continue; }
      if (c === "(") break;
      const close = matchingClose(masked, k);
      if (close < 0) return false;
      groups.push({ open: k, close });
    }
  }
  // The outermost group that is a pattern ROOT: assigned to, or a declaration's pattern.
  let root = -1;
  for (let g = groups.length - 1; g >= 0; g--) {
    const { open, close } = groups[g];
    if (/^[\s#]*=(?![=>])/.test(masked.slice(close + 1)) || /\b(?:const|let|var)\s*$/.test(masked.slice(0, open))) { root = g; break; }
  }
  // An escape-hatch pattern target lowered on its own (`asVariantPlaceText`): its outermost
  // group IS the assigned pattern (the `= value` is emitted elsewhere).
  if (root < 0 && _variantPlaceText > 0 && groups.length > 0) root = groups.length - 1;
  if (root < 0) return false;
  // From the root inward, the position must sit in each level's TARGET region.
  for (let g = root; g >= 0; g--) {
    const { open, close } = groups[g];
    const t = g > 0 ? groups[g - 1].open : pos;
    const region = targetRegionAt(masked, open, close, t);
    if (!region || t < region.start || t >= region.end) return false;
    if (g > 0 && t !== region.start) return false; // a nested group that is not the whole target
  }
  return true;
}

/**
 * The binding-target span of the element of pattern group [open, close] that contains `t`:
 * after a level-0 `:` (an object element `key: target`), before a level-0 `=` (a default).
 */
function targetRegionAt(m: string, open: number, close: number, t: number): { start: number; end: number } | null {
  let segStart = open + 1, d = 0;
  let segEnd = close;
  for (let j = open + 1; j < close; j++) {
    const c = m[j];
    if (c === "(" || c === "[" || c === "{") { d++; continue; }
    if (c === ")" || c === "]" || c === "}") { d--; continue; }
    if (d === 0 && c === ",") {
      if (j < t) segStart = j + 1;
      else { segEnd = j; break; }
    }
  }
  let colon = -1, eq = -1;
  d = 0;
  for (let j = segStart; j < segEnd; j++) {
    const c = m[j];
    if (c === "(" || c === "[" || c === "{") { d++; continue; }
    if (c === ")" || c === "]" || c === "}") { d--; continue; }
    if (d !== 0) continue;
    if (c === ":" && colon < 0 && eq < 0 && m[open] === "{") colon = j;
    if (c === "=" && m[j + 1] !== "=" && m[j + 1] !== ">" && m[j - 1] !== "=" && m[j - 1] !== "!" && m[j - 1] !== "<" && m[j - 1] !== ">" && eq < 0) eq = j;
  }
  let start = colon >= 0 ? colon + 1 : segStart;
  // An object element with no `key:` is a shorthand binding (an identifier): no member target.
  if (m[open] === "{" && colon < 0) {
    if (!/^\s*\.\.\./.test(m.slice(segStart, segEnd))) return null;
  }
  while (start < segEnd && /\s/.test(m[start])) start++;
  if (/^\.\.\./.test(m.slice(start, start + 3))) { start += 3; while (start < segEnd && /\s/.test(m[start])) start++; }
  return { start, end: eq >= 0 ? eq : segEnd };
}

/** `_scanChainStartLeft`, `?.`-aware: the start of the member / call / index chain ending at `endIdx`. */
function scanVariantOperandStart(s: string, endIdx: number): number {
  let pos = endIdx;
  let chainStart = endIdx;
  while (pos >= 0) {
    while (pos >= 0 && /\s/.test(s[pos])) pos--;
    if (pos < 0) break;
    const c = s[pos];
    if (c === ")" || c === "]") {
      const o = c === ")" ? _findMatchingOpenLeft(s, pos, "(", ")") : _findMatchingOpenLeft(s, pos, "[", "]");
      if (o === -1) return -1;
      chainStart = o;
      pos = o - 1;
      // `x?.(…)` / `x?.[…]`
      let q = pos;
      while (q >= 0 && /\s/.test(s[q])) q--;
      if (q >= 1 && s[q] === "." && s[q - 1] === "?") { pos = q - 2; continue; }
      // A grouping paren (nothing callable to its left) is the chain base.
      if (c === ")" && !(q >= 0 && /[A-Za-z0-9_$)\]]/.test(s[q]))) return chainStart;
      if (c === "]" && !(q >= 0 && /[A-Za-z0-9_$)\]]/.test(s[q]))) return chainStart;
      if (q >= 0 && /[A-Za-z0-9_$]/.test(s[q])) {
        // A keyword before a grouping paren (`return (x)`, `typeof (x)`) is not a callee.
        let w = q;
        while (w >= 0 && /[A-Za-z0-9_$]/.test(s[w])) w--;
        if (PAREN_PRECEDING_KEYWORDS.has(s.slice(w + 1, q + 1))) return chainStart;
      }
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(c)) {
      while (pos >= 0 && /[A-Za-z0-9_$]/.test(s[pos])) pos--;
      chainStart = pos + 1;
      let scan = pos;
      while (scan >= 0 && /\s/.test(s[scan])) scan--;
      if (scan >= 0 && s[scan] === ".") {
        // `a.b` / `a?.b` — keep walking (a `..` spread or a number's `.` ends the chain).
        let prev = scan - 1;
        if (prev >= 0 && s[prev] === "?") prev--;
        if (prev >= 0 && s[prev] === ".") return chainStart;
        pos = prev;
        chainStart = scan;
        continue;
      }
      if (scan >= 0 && s[scan] === "@") chainStart = scan;
      return chainStart;
    }
    return chainStart;
  }
  return chainStart;
}

export function rewriteEqualityOps(expr: string): string {
  return lowerEqualityOps(expr);
}

// ---------------------------------------------------------------------------
// rewriteRenderKeyword — E-TYPE-071 (§14.9, §16.8)
// ---------------------------------------------------------------------------

/**
 * Detect `render` keyword in expressions that survived past CE.
 * If `render name()` or `render name(expr)` appears in a rewrite-phase expression,
 * it was NOT inside a component body (CE would have consumed it). Emit E-TYPE-071.
 * The expression is passed through unchanged — the error is diagnostic only.
 */
export function rewriteRenderKeyword(expr: string, errors?: any[]): string {
  if (!expr || typeof expr !== "string") return expr;
  if (!expr.includes("render")) return expr;

  if (errors) {
    // S478 — code only (`matchAllInCode`): `render x(` in a string is text, not the keyword.
    const renderRe = /(?<![A-Za-z0-9_$])render\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
    for (const match of matchAllInCode(expr, renderRe)) {
      errors.push({
        code: "E-TYPE-071",
        message: `E-TYPE-071: \`render ${match.groups[0]}(...)\` is only valid inside a component body. ` +
          `The \`render\` keyword invokes snippet-typed props and must appear inside a component ` +
          `that declares the snippet prop. Move this into a component body or remove it (§16.8).`,
      });
    }
  }
  return expr;
}

// ---------------------------------------------------------------------------
// rewriteTildeRef (§32 tilde pipeline accumulator)
// ---------------------------------------------------------------------------

/**
 * Replace standalone `~` occurrences in an expression with the current tilde
 * accumulator variable name. Called by emitLogicBody() before rewriteExpr().
 *
 * The replacement is word-boundary aware: `~` must not be preceded or
 * followed by a word character (letter, digit, underscore). The tokenizer
 * emits `~` surrounded by spaces (e.g. `~ * 2`), so a simple regex suffices.
 *
 * @param expr - the raw scrml expression string
 * @param tildeVar - the generated JS variable name (e.g. `_scrml_tilde_1`)
 * @returns the expression with `~` replaced by tildeVar
 */
export function rewriteTildeRef(expr: string, tildeVar: string): string {
  if (!expr || !tildeVar || !expr.includes("~")) return expr;
  // Replace `~` not preceded/followed by identifier chars.
  // Uses negative lookbehind/lookahead to avoid replacing inside identifiers.
  // S478 — code only (`replaceInCode`): a `~` in a string (`"~/notes"`) is text.
  return replaceInCode(expr, /(?<![A-Za-z0-9_$])~(?![A-Za-z0-9_$])/g, () => tildeVar);
}

// ---------------------------------------------------------------------------
// rewriteReactiveAssign
// ---------------------------------------------------------------------------

/**
 * Fix leaked reactive assignments + compound updates + postfix updates:
 *   _scrml_reactive_get("name") = expr
 *     → _scrml_reactive_set("name", expr)
 *   _scrml_reactive_get("name") <op>= expr   (S97 — compound assignment)
 *     → _scrml_reactive_set("name", _scrml_reactive_get("name") <op> (expr))
 *   _scrml_reactive_get("name")++  /  --     (S97 — postfix update)
 *     → _scrml_reactive_set("name", _scrml_reactive_get("name") + 1)
 *
 * These patterns arise when rewriteReactiveRefs converts @name in LHS
 * position to _scrml_reactive_get("name"), then a later expression-aware
 * pass (e.g. rewriteMatchExpr) or the SPEC §5.2.3 bare-form event-handler
 * tokenizer path embeds them in expression context. Without conversion,
 * `_scrml_reactive_get("X") = expr` is a JS reference error (can't assign
 * to a function-call return value). Same applies to `... += expr` and
 * `...++`.
 *
 * SCOPE LIMITATION — postfix vs prefix update semantics: `x++` returns
 * the OLD value of x, while `++x` returns the NEW value. The compound
 * lowering `setter(X, getter(X) + 1)` returns the NEW value (matches
 * setter's return semantic). For event handlers (statement context) the
 * difference is invisible. For value-position uses the postfix return
 * semantic is silently wrong. Acceptable trade-off: postfix updates in
 * value position are vanishingly rare in scrml source, and a precise
 * fix (`((__v = getter(X)), setter(X, __v + 1), __v)`) would balloon
 * complexity for negligible benefit. Filed inline for future revisit.
 *
 * Uses balanced-paren extraction to handle nested expressions in the RHS.
 * Only operates outside string literals.
 */
export function rewriteReactiveAssign(expr: string): string {
  if (!expr || typeof expr !== "string") return expr;
  if (!expr.includes('_scrml_reactive_get')) return expr;

  // Pattern: _scrml_reactive_get("name") <op> where op is one of:
  //   `++` / `--`              — postfix update (no RHS)
  //   `**=` / `<<=` / `>>>=` / `>>=` / `&&=` / `||=` / `??=`  — 3-char compound
  //   `+=` / `-=` / `*=` / `/=` / `%=` / `&=` / `|=` / `^=`   — 2-char compound
  //   `=`                      — plain assignment
  // Alternation order matters — longer ops MUST come first so `**=` isn't
  // matched as `*` then `*=`. The `(?!=)` lookahead at the end ensures the
  // final `=` (when present) isn't followed by another `=` (which would
  // make it a comparison, not assignment).
  const OP_PATTERN = /^_scrml_reactive_get\("([^"]+)"\)\s*(\*\*=|<<=|>>>=|>>=|&&=|\|\|=|\?\?=|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|=)(?!=)/;

  const result: string[] = [];
  let i = 0;

  while (i < expr.length) {
    const slice = expr.slice(i);
    const m = slice.match(OP_PATTERN);

    if (m) {
      const varName = m[1];
      const op = m[2];

      if (op === "++" || op === "--") {
        // Postfix update — no RHS to read.
        const sign = op === "++" ? "+" : "-";
        result.push(`_scrml_reactive_set("${varName}", _scrml_reactive_get("${varName}") ${sign} 1)`);
        i += m[0].length;
        continue;
      }

      // `=` or compound assign — read the RHS.
      const afterOp = i + m[0].length;
      let rhsStart = afterOp;
      while (rhsStart < expr.length && /\s/.test(expr[rhsStart])) rhsStart++;
      // Walk RHS to find end (up to ; or matching closer at depth 0)
      let depth = 0;
      let j = rhsStart;
      let inStr: string | null = null;
      while (j < expr.length) {
        const ch = expr[j];
        if (inStr !== null) {
          if (ch === '\\') { j += 2; continue; }
          if (ch === inStr) inStr = null;
        } else {
          if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; }
          else if (ch === '(' || ch === '[' || ch === '{') depth++;
          else if (ch === ')' || ch === ']' || ch === '}') {
            if (depth === 0) break;
            depth--;
          }
          else if (ch === ';' && depth === 0) break;
        }
        j++;
      }
      const rhs = expr.slice(rhsStart, j).trim();

      if (op === "=") {
        result.push(`_scrml_reactive_set("${varName}", ${rhs})`);
      } else {
        // Compound assign: strip the trailing `=` from `op` to get the binary
        // op (`+=` → `+`, `??=` → `??`, etc.). Lower to
        // `setter(X, getter(X) <binop> (rhs))`. Parens around rhs preserve
        // precedence for cases like `@x += a + b` vs `@x = (getter + a) + b`.
        const binOp = op.slice(0, -1);
        result.push(`_scrml_reactive_set("${varName}", _scrml_reactive_get("${varName}") ${binOp} (${rhs}))`);
      }
      i = j;
    } else {
      // Check for string literal — skip it (preserves nested compound-op
      // text inside strings as opaque content)
      if (expr[i] === '"' || expr[i] === "'" || expr[i] === '`') {
        const q = expr[i];
        result.push(q);
        i++;
        while (i < expr.length) {
          if (expr[i] === '\\') { result.push(expr.slice(i, i + 2)); i += 2; continue; }
          result.push(expr[i]);
          if (expr[i] === q) { i++; break; }
          i++;
        }
      } else {
        result.push(expr[i]);
        i++;
      }
    }
  }

  return result.join('');
}

// ---------------------------------------------------------------------------
// Visitor Pattern — Pass Arrays and Runner
// ---------------------------------------------------------------------------

/**
 * Pass ordering rationale for client expressions:
 *
 *  Pass 1: rewritePresenceGuard     — converts (x) => { body } guard syntax before `is not` patterns
 *  Pass 2: rewriteNotKeyword        — rewrites `is not`, `is not not`, bare `not`; needs @x intact
 *  Pass 3: rewriteRenderKeyword     — diagnostic only; no transformation, safe anywhere early
 *  Pass 4: (retired S133) — `rewriteBunEval` was compile-time eval; surface retired per SPEC §22.12 + §30.1
 *  Pass 5: rewriteWorkerRefs        — <#name>.send() before rewriteInputStateRefs consumes <#name>
 *  Pass 6: rewriteRequestRefs       — <#name>.loading|data|... before rewriteInputStateRefs
 *  Pass 7: rewriteInputStateRefs    — <#name> → registry lookup; must run after worker+request refs
 *  Pass 8: rewriteSqlRefs           — ?{`...`} SQL blocks; independent of reactive refs
 *  Pass 9: rewriteEnumToEnum        — Type.toEnum(x); independent, before reactive refs
 * Pass 10: rewriteReactiveRefs      — @var → _scrml_reactive_get; must run after `is not` stabilized
 * Pass 10.5: rewriteReactiveAssign  — fix @var = expr leaked to getter LHS: reactive_get(x)= → reactive_set(x,)
 * Pass 11: rewriteNavigateCalls     — navigate() → _scrml_navigate; independent
 * Pass 12: rewriteIsOperator        — `is Enum.Variant` → === "Variant"; after reactive refs
 * Pass 13: rewriteMatchExpr         — inline match {...}; after is-operator, recursive
 * Pass 14: rewriteEnumVariantAccess — Enum.Variant, .Variant; must run before struct construction
 * Pass 15: rewriteStructConstruction — Name { fields } → { fields }; after enum variants consumed
 * Pass 16: rewriteFnKeyword         — fn → function; structural, before inline body fixup
 * Pass 17: rewriteInlineFunctionBodies — insert semicolons in merged function bodies
 * Pass 18: rewriteEqualityOps       — §45.4: == → _scrml_structural_eq (=== only when both operands are provably primitive); last
 *
 * Server passes omit rewriteRenderKeyword and rewriteEqualityOps. (Pass 4 `rewriteBunEval` retired S133 — see comment above.)
 * Server pass 7 uses rewriteServerReactiveRefs instead of rewriteReactiveRefs.
 * Server passes reorder SQL and reactive refs: server-reactive runs before SQL (not after).
 * Server pass 8.5 re-runs rewriteServerReactiveRefs after SQL to catch @var references that
 *   were inside backtick strings during pass 7 (skipped) but exposed as plain identifiers
 *   in the argList after rewriteSqlRefs extracts them from SQL template params.
 */

/**
 * Execute a flat array of rewrite passes over an input string using reduce.
 * Each pass receives the accumulated string and the shared context.
 */
function runPasses(input: string, passes: RewritePass[], ctx: RewriteContext): string {
  return passes.reduce((s, pass) => pass(s, ctx), input);
}

// ---------------------------------------------------------------------------
// Client pass definitions
// ---------------------------------------------------------------------------

/**
 * All client-side rewrite passes in execution order.
 * These are used by rewriteExpr and rewriteExprWithDerived.
 */
const clientPasses: RewritePass[] = [
  // Pass 1
  (s, ctx) => ctx.skipPresenceGuard ? s : rewritePresenceGuard(s),
  // Pass 2
  (s, ctx) => rewriteNotKeyword(s, ctx.errors, ctx),
  // Pass 2.2 (#1333) — the §42/§43 `is`-predicate PLACEHOLDER calls
  // (`__scrml_is_some__(x)` …) that an escape-hatch raw carries out of the
  // expression parser's preprocessed text. AFTER rewriteNotKeyword (whose
  // E-SYNTAX-010 scan would read this pass's own `null`/`undefined` as source,
  // and which lowers a scrml `not` inside the operand first) and BEFORE every
  // later pass (reactive refs see the lowered operand; the enum/variant passes
  // would otherwise rewrite the `".V"` tag string). See is-predicate-lowering.ts.
  (s, _ctx) => lowerIsPlaceholders(s),
  // Pass 2.5 (R24-BUG-1, S136) — word-form boolean operators `or`/`and` → `||`/`&&`.
  // Runs RIGHT AFTER rewriteNotKeyword (the sibling word-form keyword lowering)
  // and BEFORE rewriteReactiveRefs so `@or` / `@and` sigil prefixes are still
  // intact at match time (lookbehind excludes them defensively too).
  (s, _ctx) => rewriteBooleanKeywords(s),
  // Pass 3
  (s, ctx) => rewriteRenderKeyword(s, ctx.errors),
  // Pass 4 (retired S133 — `bun.eval()` user-facing surface retired per SPEC §22.12 + §30.1; META_BUILTINS gating + isServerOnlyNode `SERVER_CONTEXT_META_PATTERNS` make the rewrite unreachable)
  // Pass 5
  (s, _ctx) => rewriteWorkerRefs(s),
  // Pass 6
  (s, _ctx) => rewriteRequestRefs(s),
  // Pass 7
  (s, _ctx) => rewriteInputStateRefs(s),
  // Pass 8
  (s, ctx) => rewriteSqlRefs(s, fallbackSqlHandle(), ctx.errors),
  // Pass 9
  (s, _ctx) => rewriteEnumToEnum(s),
  // Pass 9.5: early struct construction strip — ensures `@var` inside `Type { ...@var }` is
  // visible to rewriteReactiveRefs (the AST parser chokes on `Identifier {` prefix).
  (s, _ctx) => rewriteStructConstruction(s),
  // Pass 9.65: §14.12.6.3 transition() compile-time strip — `transition(<ident>)`
  // calls have ZERO runtime semantics; this pass removes them entirely. Must
  // run BEFORE rewriteReactiveRefs so the bare-ident arg isn't rewritten.
  (s, _ctx) => rewriteTransitionCalls(s),
  // Pass 9.7: §51.14 replay primitive — rewrite `replay(@target, @log[, n])` →
  // `_scrml_replay("target", _scrml_reactive_get("log"), n?)`. MUST run
  // before rewriteReactiveRefs so the first @-ref is still literal at
  // match time (we want its name as a string, not its runtime value).
  (s, _ctx) => rewriteReplayCalls(s),
  // Pass 9.75: §6.8.2 reset primitive — rewrite `reset(@target)` →
  // `_scrml_reset("target")` in raw-string body positions (statement-bodied
  // cleanup / on-<event> handlers have no ExprNode, so the structured
  // reset-expr lowering never runs). Sibling of the transition/replay passes
  // above; MUST run before rewriteReactiveRefs so the @-target is still literal
  // at match time (g-cleanup-onclick-raw-body-keyword-call-dangling-ref).
  (s, _ctx) => rewriteResetCalls(s),
  // Pass 10: derivedNames-aware reactive ref rewrite
  (s, ctx) => rewriteReactiveRefs(s, ctx.derivedNames ?? null, ctx.isOpOperandLowered === true),
  // Pass 10.5: fix leaked reactive assignments (reactive getter on LHS of =)
  // @mario = expr → after pass 10: _scrml_reactive_get("mario") = expr → reactive_set
  (s, _ctx) => rewriteReactiveAssign(s),
  // Pass 11 — client pipeline: soft-nav (navigate-wave1b #4).
  (s, _ctx) => rewriteNavigateCalls(s, true),
  // Pass 12
  (s, _ctx) => rewriteIsOperator(s),
  // Pass 13
  (s, _ctx) => rewriteMatchExpr(s),
  // Pass 13.5: strip transitions {} blocks from enum bodies (§51.2)
  (s, _ctx) => stripTransitionsBlock(s),
  // Pass 14
  (s, _ctx) => rewriteEnumVariantAccess(s),
  // Pass 15
  (s, _ctx) => rewriteStructConstruction(s),
  // Pass 16
  (s, _ctx) => rewriteFnKeyword(s),
  // Pass 17
  (s, _ctx) => rewriteInlineFunctionBodies(s),
  // Pass 18
  (s, _ctx) => rewriteEqualityOps(s),
  // Pass 19 (S470) — a `.variant` value read → the variant tag read (last: it reads
  // the finished JS, after the equality lowering wrapped its operands).
  (s, _ctx) => rewriteVariantTagReads(s),
];

// ---------------------------------------------------------------------------
// Server pass definitions
// ---------------------------------------------------------------------------

/**
 * All server-side rewrite passes in execution order.
 * Used by rewriteServerExpr.
 *
 * Differences from client passes:
 * - No rewriteRenderKeyword (server code has no render calls)
 * - No rewriteEqualityOps (server emitter handles equality separately)
 * (Note: client Pass 4 `rewriteBunEval` was retired S133 — see retirement comment above.)
 * - Uses rewriteServerReactiveRefs instead of rewriteReactiveRefs
 * - rewriteServerReactiveRefs runs BEFORE rewriteSqlRefs (different ordering from client)
 * - rewriteSqlRefs uses ctx.dbVar for the database variable name
 */
const serverPasses: RewritePass[] = [
  // Pass 1
  (s, ctx) => ctx.skipPresenceGuard ? s : rewritePresenceGuard(s),
  // Pass 2
  (s, ctx) => rewriteNotKeyword(s, undefined, ctx),
  // Pass 2.2 (#1333) — `is`-predicate placeholder calls; same position and
  // reason as client Pass 2.2.
  (s, _ctx) => lowerIsPlaceholders(s),
  // Pass 2.5 (R24-BUG-1, S136) — word-form boolean operators `or`/`and` → `||`/`&&`.
  // Same shape as client Pass 2.5; runs before reactive-ref rewriting.
  (s, _ctx) => rewriteBooleanKeywords(s),
  // Pass 3
  (s, _ctx) => rewriteWorkerRefs(s),
  // Pass 4
  (s, _ctx) => rewriteRequestRefs(s),
  // Pass 5
  (s, _ctx) => rewriteInputStateRefs(s),
  // Pass 6
  (s, _ctx) => rewriteEnumToEnum(s),
  // Pass 6.5: early struct construction strip (same reason as client pass 9.5)
  (s, _ctx) => rewriteStructConstruction(s),
  // Pass 6.7: §14.12.6.3 transition() compile-time strip — same purpose as
  // the client-side rewriteTransitionCalls (must run BEFORE the reactive-ref
  // rewrites to preserve the bare-ident arg match).
  (s, _ctx) => rewriteTransitionCalls(s),
  // Pass 7: server-side reactive refs (different from client rewriteReactiveRefs)
  (s, ctx) => rewriteServerReactiveRefs(s, ctx.isOpOperandLowered === true),
  // Pass 8: SQL with server dbVar
  (s, ctx) => rewriteSqlRefs(s, ctx.dbVar ?? fallbackSqlHandle(), ctx.errors),
  // Pass 8.5: re-run server reactive refs to catch @var that rewriteSqlRefs exposed.
  // rewriteSqlRefs extracts @var from SQL template params (${@var}) into plain JS argList
  // positions. Those @var were inside backtick strings during pass 7 and were skipped.
  // Running rewriteServerReactiveRefs again here rewrites them before they reach the output.
  (s, ctx) => rewriteServerReactiveRefs(s, ctx.isOpOperandLowered === true),
  // Pass 9
  (s, ctx) => rewriteNavigateCalls(s, false, ctx.errors),
  // Pass 10
  (s, _ctx) => rewriteIsOperator(s),
  // Pass 11
  (s, _ctx) => rewriteMatchExpr(s),
  // Pass 11.5: strip transitions {} blocks from enum bodies (§51.2)
  (s, _ctx) => stripTransitionsBlock(s),
  // Pass 12
  (s, _ctx) => rewriteEnumVariantAccess(s),
  // Pass 13
  (s, _ctx) => rewriteStructConstruction(s),
  // Pass 14
  (s, _ctx) => rewriteFnKeyword(s),
  // Pass 15
  (s, _ctx) => rewriteInlineFunctionBodies(s),
  // Pass 16 (S470) — a `.variant` value read → the variant tag read (client Pass 19).
  (s, _ctx) => rewriteVariantTagReads(s),
];

// ---------------------------------------------------------------------------
// rewriteExpr (main entry point)
// ---------------------------------------------------------------------------

/**
 * Apply all client expression rewrites in sequence (no derived-name awareness).
 *
 * Pass ordering is defined in clientPasses above. Key constraints:
 * - rewritePresenceGuard and rewriteNotKeyword run BEFORE rewriteReactiveRefs
 *   (patterns like `@x is not` need @x intact — after reactive rewrite it becomes
 *   _scrml_reactive_get("x") which `is not` regex can't match)
 * - rewriteStructConstruction runs AFTER rewriteEnumVariantAccess so that
 *   `Foo.Bar(x)` is already rewritten before struct construction stripping touches it
 * - rewriteWorkerRefs and rewriteRequestRefs run BEFORE rewriteInputStateRefs
 *   (all three consume <#name> patterns; worker/request refs must claim theirs first)
 */
export function rewriteExpr(expr: string, errors?: any[]): string {
  return runPasses(expr, clientPasses, { errors });
}

/**
 * rewriteExpr variant that skips rewritePresenceGuard. Use when the input
 * is known to be an expression-position arrow/function body (e.g. escape-hatch
 * emission for ArrowFunctionExpression with BlockStatement body). Bug C
 * (6nz 2026-04-20): a callback arrow like `(x) => { @count = @count + x }`
 * otherwise matches the presence-guard regex and gets turned into
 * `if (x !== null && x !== undefined) { ... }` at the call-arg site.
 */
export function rewriteExprArrowBody(expr: string, errors?: any[]): string {
  return runPasses(expr, clientPasses, { errors, skipPresenceGuard: true });
}

/** Server-side variant of rewriteExprArrowBody. */
export function rewriteServerExprArrowBody(expr: string, dbVar?: string, errors?: any[]): string {
  return runPasses(expr, serverPasses, { dbVar, errors, skipPresenceGuard: true });
}

// ---------------------------------------------------------------------------
// rewriteExprWithDerived
// ---------------------------------------------------------------------------

/**
 * Apply all client expression rewrites with derived-name awareness (§6.6).
 *
 * When derivedNames is provided and non-empty, @varName references to derived
 * variables are rewritten to _scrml_derived_get("name") instead of
 * _scrml_reactive_get("name"). All other passes are identical to rewriteExpr.
 *
 * Note: this variant does not thread errors — callers that need both derived
 * awareness and error reporting should call rewriteExpr with errors after
 * pre-processing with rewriteNotKeyword/rewritePresenceGuard manually.
 */
export function rewriteExprWithDerived(expr: string, derivedNames: Set<string> | null): string {
  if (!derivedNames || derivedNames.size === 0) return rewriteExpr(expr);
  return runPasses(expr, clientPasses, { derivedNames });
}

// ---------------------------------------------------------------------------
// rewriteServerReactiveRefs / rewriteServerExpr / serverRewriteEmitted
// ---------------------------------------------------------------------------

/**
 * Rewrite the `@name` references in a single non-string text segment to their
 * server-side form. `@currentUser` (§20.5 / §52, S233 — the compiler-provided
 * ambient identity cell) resolves to the handler-scoped `_scrml_currentUser`
 * binding (emit-server resolves it from the session middleware); every other
 * `@var` is a client-supplied request-body field → `_scrml_body["var"]`.
 */
// §20.5 / §52 (S233) — `@currentUser` ambient-active flag for the regex server
// rewriter. Set per-file by the codegen driver (setRewriteCurrentUserAmbientActive
// below, forwarded from emit-expr). TRUE iff no user `<currentUser>` cell shadows
// the name. Default FALSE (conservative — falls back to the request-body form).
let _currentUserAmbientActive = false;

/**
 * Set the per-file `@currentUser` ambient-active flag for BOTH server rewriters
 * (this module's regex fallback and the expression-parser AST path). Forwarded
 * from emit-expr's `setCurrentUserAmbientActive` so all three lowering paths agree.
 */
export function setRewriteCurrentUserAmbientActive(on: boolean): void {
  _currentUserAmbientActive = !!on;
  setParserCurrentUserAmbientActive(!!on);
}

function rewriteServerAtRef(segment: string): string {
  return segment.replace(/@([A-Za-z_$][A-Za-z0-9_$]*)/g, (_, name: string) =>
    name === "currentUser" && _currentUserAmbientActive
      ? "_scrml_currentUser"
      // §6.6.9 / §20.5 (S449) — never the request body for an ambient
      // `@session` (fail-closed backstop, server-session-guard.ts).
      : isServerAmbientSession(name)
        ? refuseServerAmbientSession("rewrite.ts rewriteServerAtRef")
        : `_scrml_body["${name}"]`,
  );
}

/**
 * Rewrite `@varName` reactive references to server-side request body lookups.
 */
export function rewriteServerReactiveRefs(expr: string, tokensOnly = false): string {
  if (!expr || typeof expr !== "string") return expr;

  const astRewrite = tokensOnly ? null : rewriteServerReactiveRefsAST(expr);
  if (astRewrite?.ok) return astRewrite.result;

  const result: string[] = [];
  let inString: string | null = null;
  let i = 0;
  let segStart = 0;

  while (i < expr.length) {
    const ch = expr[i];

    if (inString === null) {
      if (ch === '"' || ch === "'" || ch === '`') {
        const segment = expr.slice(segStart, i);
        result.push(rewriteServerAtRef(segment));
        inString = ch;
        segStart = i;
      }
    } else {
      if (ch === '\\') {
        i++;
      } else if (ch === inString) {
        result.push(expr.slice(segStart, i + 1));
        inString = null;
        segStart = i + 1;
      }
    }
    i++;
  }

  const remaining = expr.slice(segStart);
  if (inString === null) {
    result.push(rewriteServerAtRef(remaining));
  } else {
    result.push(remaining);
  }

  return result.join("");
}

/**
 * Apply all expression rewrites for server handler context.
 *
 * Pass ordering is defined in serverPasses above. Key differences from client:
 * - No rewriteEqualityOps or rewriteRenderKeyword
 * - Uses rewriteServerReactiveRefs (maps @var to request body) instead of rewriteReactiveRefs
 * - rewriteServerReactiveRefs runs BEFORE rewriteSqlRefs (opposite of client ordering)
 * - dbVar is threaded via context for the SQL pass
 */
export function rewriteServerExpr(expr: string, dbVar: string = fallbackSqlHandle(), errors?: any[]): string {
  return runPasses(expr, serverPasses, { dbVar, errors });
}

/**
 * Post-process emitted JS code for server handler context.
 */
export function serverRewriteEmitted(code: string): string {
  if (!code) return code;
  // §6.6.9 / §20.5 (S449) — an ambient `@session` client read lowered for the
  // server is refused, never re-pointed at the request body (server-session-guard.ts).
  const toBody = (_: string, name: string): string =>
    isServerAmbientSession(name) ? refuseServerAmbientSession("rewrite.ts serverRewriteEmitted") : `_scrml_body["${name}"]`;
  return code
    .replace(/_scrml_reactive_get\("([^"]+)"\)/g, toBody)
    .replace(/_scrml_derived_get\("([^"]+)"\)/g, toBody);
}

// ---------------------------------------------------------------------------
// hasTemplateInterpolation / rewriteTemplateAttrValue
// ---------------------------------------------------------------------------

/**
 * Check whether a string attribute value contains template literal interpolations.
 */
export function hasTemplateInterpolation(value: string): boolean {
  if (!value || typeof value !== "string") return false;
  return /\$\{/.test(value);
}

/**
 * Rewrite a string attribute value containing `${...}` interpolations into
 * a JS template literal expression.
 */
/**
 * `@name` → `_scrml_reactive_get("name")` for every `@name` TOKEN of `text` (acorn's tokenizer
 * with the `@` plugin), recording each name in `reactiveVars`. Text the tokenizer cannot read
 * falls back to the textual rewrite (the failable-call check refuses such an interpolation, so
 * that output never ships).
 */
function rewriteAtRefTokens(text: string, reactiveVars: Set<string>): string {
  const regexRewrite = (): string => text.replace(/@([A-Za-z_$][A-Za-z0-9_$]*)/g, (_, name: string) => {
    reactiveVars.add(name);
    return `_scrml_reactive_get("${name}")`;
  });
  const hits: Array<{ start: number; end: number; name: string }> = [];
  try {
    // @ts-ignore — acorn's static tokenizer on the extended parser
    // The goal the client bundle RUNS under: a classic script (sliceTemplateText has already
    // refused any interpolation whose script and module readings differ).
    for (const t of ScrmlParser.tokenizer(text, { ecmaVersion: 2025, sourceType: "script", allowAwaitOutsideFunction: true })) {
      const tok = t as { type?: { label?: string }; value?: unknown; start: number; end: number };
      if (tok.type?.label === "name" && typeof tok.value === "string" && /^@[A-Za-z_$][A-Za-z0-9_$]*$/.test(tok.value)) {
        hits.push({ start: tok.start, end: tok.end, name: tok.value.slice(1) });
      }
    }
  } catch {
    return regexRewrite();
  }
  let out = "";
  let last = 0;
  for (const h of hits) {
    reactiveVars.add(h.name);
    out += text.slice(last, h.start) + `_scrml_reactive_get("${h.name}")`;
    last = h.end;
  }
  return out + text.slice(last);
}

export function rewriteTemplateAttrValue(value: string): TemplateAttrResult {
  const reactiveVars = new Set<string>();

  // S469 (reviews of 834e41cba F2 / 065fd2035 HIGH-1) — the interpolations are bounded by
  // `sliceTemplateText`: acorn's boundaries, the ones the browser applies to the template
  // literal emitted here, and the ones the failable-call check reads the same attribute with
  // (`templateTextInterpolationNodes`). Before, this counted braces with no regard to strings,
  // comments or regular expressions, so a `}` inside one closed the interpolation early and the
  // rest ran as code the check never saw. A `@cell` read is rewritten by TOKEN (never inside a
  // string, comment or regular expression), so the rewrite cannot move a boundary either.
  let result = "`";
  for (const seg of sliceTemplateText(value ?? "", { bare: true }).segments) {
    if (seg.kind === "expr") {
      // S470 (review F1 audit) — the interpolation is emitted as code: lower a `.variant` read.
      // S491 (§45.1, §45.4) — and its `==` / `!=`, before the tag reads (client Pass 18 → 19 order).
      // Text that does not parse is left as it was: E-ERROR-002 refuses such an interpolation.
      result += `\${${rewriteVariantTagReads(lowerEqualityOps(rewriteAtRefTokens(seg.text, reactiveVars), { onUnparsed: "keep", absentEqual: true }))}}`;
      continue;
    }
    const q = seg.text;
    let i = 0;
    while (i < q.length) {
      if (q[i] === '`') {
        result += '\\`';
        i++;
      } else if (q[i] === '\\' && i + 1 < q.length) {
        result += q[i] + q[i + 1];
        i += 2;
      } else {
        result += q[i];
        i++;
      }
    }
  }

  result += "`";

  return { jsExpr: result, reactiveVars };
}
