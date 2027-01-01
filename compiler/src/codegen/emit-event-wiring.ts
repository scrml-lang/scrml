import { guardDetachedListener } from "./detached-listener.ts";
import { rewriteReactiveRefs, rewriteExprArrowBody } from "./rewrite.js";
import { guardedAttrWrite, wrapUrlGuard, type AttrWriteGuard } from "./url-attr-guard.ts";
import { rewriteBlockBody, emitMatchExpr, emitIfValueExpr, hasFailableMatchStamp, type EngineRewriteCtx } from "./emit-control-flow.ts";
import { emitHandlerStatementList } from "./emit-logic.ts";
import { emitExprField, reparseRequestRefEscapeHatch, withBoundaryCatchSite, boundaryChecksEmittedCount } from "./emit-expr.ts";
import { parseExprToNode } from "../expression-parser.ts";
import {
  maybeLowerCancelTimerCallRef,
  buildEngineBindingsMap,
  collectEngineVarNames,
  collectEnginesWithHooks,
  collectEnginesWithOnTimeout,
  collectEnginesWithIdleWatchdog,
  collectEnginesWithInternalRules,
  collectEnginesWithHistory,
  collectEnginesWithMessageArms,
  collectEngineMessageVariants,
} from "./emit-engine.ts";
import { nsName } from "./chunk-namespace.ts";
import type { ExprNode } from "../types/ast.ts";
import type { EncodingContext } from "./type-encoding.ts";
import type { CompileContext } from "./context.ts";
import type { AsyncNameFacts } from "./async-combinators.ts";
import { colorAsyncFunctionExpr, unanalyzableHandlerUses, handlerStatementListColor, recordListenerSource, type ColorOpts } from "./js-async-analysis.ts";
import { _clientSseFnNames } from "./scheduling.ts";
import { freeAsyncResolverFromFacts, jsAsyncUsesErrors } from "./emit-library-shared.ts";
import { clientAsyncFactsOf } from "./emit-functions.ts";
import { deferredBoundaryChecks } from "./emit-boundary-logic.ts";
import { recordRefusedLowering } from "./refused-lowering-errors.ts";
import { lowerDisplayToggleCondition, lowerMountToggleCondition, type IfGateConditionFields, type IfGateLoweringEnv } from "./if-gate-condition.ts";
import { CGError } from "./errors.ts";
import { buildOwnsExpr } from "./build-identity.ts";
import { checkEngineWritesInText } from "./checked-cell-text.ts";
import { lateEngineFacts } from "./utils.ts";

/** An event binding recorded by HTML gen and consumed by client JS gen. */
interface EventBinding {
  placeholderId: string;
  eventName: string;
  handlerName: string;
  handlerArgs?: unknown[];
  /** Raw expression handler from ${...} attribute values (e.g. "() => fn(arg)"). */
  handlerExpr?: string;
  /** Phase 3: structured ExprNode form of `handlerExpr`. */
  handlerExprNode?: ExprNode;
  /**
   * S437 — the handler value parsed as a §5.2.3 statement list, present only when
   * it holds 2+ statements (`handlerExprNode` then covers only the first).
   */
  handlerBlock?: { stmts: any[] };
  /** Phase 4: structured ExprNode for each handler arg. */
  handlerArgExprNodes?: ExprNode[];
  /** s441 — the source span of the handler attribute (diagnostic anchor). */
  span?: unknown;
  /**
   * Phase A10 (S78, 2026-05-10) — engine arm context tag.
   * Set when this event binding was emitted while the registry was inside
   * an engine arm context. Format `"<engineVarName>:<armTag>"` (e.g.
   * `"phase:Showing"`). Non-delegable events tagged with `engineArm` are
   * EXCLUDED from global emission here and re-emitted PER-ARM by
   * `emit-variant-guard.ts:emitArmWireFunction` so the listener is
   * re-attached after each variant change's innerHTML replace.
   * Delegable events (click, submit) are kept in global emission even
   * when arm-tagged because document-level delegation survives the
   * innerHTML replace. See emit-variant-guard.ts JSDoc for the full re-wire
   * mechanism.
   */
  engineArm?: string;
  /**
   * Bug 58 (S140) — formFor synthesized submit binding. When set (to the
   * compound cell name, e.g. `"signup"`), the emitted submit handler sets
   * `@<cell>.submitted = true` before invoking the handler and passes the
   * collected `values` (the compound cell value) into it, per §41.14.3.
   */
  formForSubmitCell?: string;
  /**
   * §5.2.2 row 5 (bare-ref form) — `onclick=handler` (no parens, no `${...}`).
   * Wire the resolved handler reference DIRECTLY as the listener (no
   * `function(event){ fn(); }` wrapper). `handlerName` is the SOURCE name.
   */
  bareRefHandler?: boolean;
}

/** A logic binding recorded by HTML gen and consumed by client JS gen. */
interface LogicBinding {
  placeholderId?: string;
  expr?: string;
  reactiveRefs?: Set<string> | null;
  /**
   * §6.7.7 — set by emit-html.ts when the binding expr reads a `<#id>` ref whose
   * id names a `<request>` (its state is the reactive `_scrml_request_<id>`
   * deep-reactive Proxy). The binding carries no `@var` dep, so this flag forces
   * the `_scrml_effect`-wrapped reactive path (the Proxy auto-tracks the read).
   */
  hasRequestRef?: boolean;
  isConditionalDisplay?: boolean;
  isVisibilityToggle?: boolean;
  /** S105 B1 — reactive HTML Boolean attr (disabled/readonly/required). */
  isReactiveBoolAttr?: boolean;
  boolAttrName?: string;
  /**
   * i81 — reactive HTML VALUE attr (class, style, title, data-… ).
   * See binding-registry.ts for the full contract.
   *
   * S239 finding 9 — `valueAttrKey` and `valueAttrIsFormValue` were READ here
   * while only the first two were declared. Nothing caught it: no tsconfig
   * covers `compiler/`, so this interface is unchecked documentation. Keep it
   * complete by hand — it is the only description of the shape this file reads.
   * (S454: `scripts/types-gate.ts`, now a BLOCKING CI step, does type-check this
   * file — a read of an undeclared field is a NEW TS2339 there.)
   */
  isReactiveValueAttr?: boolean;
  valueAttrName?: string;
  /** CSS-safe placeholder key; ALWAYS stamped by emit-html (single derivation). */
  valueAttrKey?: string;
  /** `value` on input/textarea/select → write the live `.value` PROPERTY. */
  valueAttrIsFormValue?: boolean;
  /** §5.2 rule 3 (S457): a URL attribute on its element → the write goes through `_scrml_safe_url`. */
  valueAttrUrlGuard?: boolean;
  /** S457: an SVG animation value → the animated URL attribute, the guard's 4th argument. */
  valueAttrUrlGuardTarget?: string;
  /** §5.2 (S479 carve-out 2): a CSS-url attribute / a `<link>`'s `href` → the guarded setter. */
  valueAttrWriteGuard?: AttrWriteGuard;
  /** Phase 2 if/show split: mount/unmount semantics. See binding-registry.ts. */
  isMountToggle?: boolean;
  templateId?: string;
  markerId?: string;
  varName?: string;
  condExpr?: string;
  /** Phase 3: structured ExprNode form of `condExpr`. */
  condExprNode?: ExprNode;
  refs?: string[];
  dotPath?: string;
  transitionEnter?: string;
  transitionExit?: string;
  /** Phase 3: structured ExprNode form of `expr`. */
  exprNode?: ExprNode;
  /**
   * Phase 2g: chain-binding fields. See binding-registry.ts and emit-html.ts
   * chain handler. `kind` discriminates positive (`if-chain-branch`) vs else
   * (`if-chain-else`). `branchMode` decides per-branch whether the chain
   * controller mounts/unmounts via _scrml_mount_template/_scrml_unmount_scope
   * (clean) or toggles wrapper.style.display (dirty fallback).
   *
   * A1c C11: `errors-element` discriminates the `<errors of=expr/>` first-class
   * element binding (SPEC §55.8 / L13).
   */
  // The full discriminator set binding-registry.ts declares (this file branches on every one).
  kind?: "if-chain-branch" | "if-chain-else" | "render-by-tag" | "errors-element" | "render-element" | "class-directive" | "attr-template" | "bind-directive" | "value-control-flow" | "rcdata-content" | "lift-host";
  /** `kind === "lift-host"` — the host-parameterised lift group fn name. See binding-registry.ts. */
  liftMountFn?: string;
  chainId?: string;
  branchId?: string;
  branchIndex?: number;
  branchMode?: "mount" | "display";
  condition?: any;

  /**
   * A1c C11 — `<errors of=expr/>` element binding fields.
   * Required when `kind === "errors-element"`. See binding-registry.ts.
   */
  anchorId?: string;
  errorsKey?: string;
  isCompoundRollup?: boolean;
  allFlag?: boolean;
  fieldName?: string;
  bodyExpr?: string;
  bodyExprNode?: ExprNode;

  /**
   * render-expr-primitive — `<render of=X/>` element fields.
   * Required when `kind === "render-element"`. See binding-registry.ts.
   * Top-level `<render of=@cell/>` is wired here; arm-payload `<render of=err/>`
   * is wired per-arm by emit-variant-guard.ts (held value in arm-fn scope).
   */
  renderHeldAccessor?: string;
  renderHeldSubscribe?: string;
  renderVariantExprs?: Record<string, string>;

  /**
   * Phase A10 (S78, 2026-05-10) — engine arm context tag.
   * Set when this logic binding was emitted while the registry was inside
   * an engine arm context. Format `"<engineVarName>:<armTag>"` (e.g.
   * `"phase:Showing"`). Default reactive-text bindings (kind === undefined)
   * tagged with `engineArm` are EXCLUDED from global emission here and
   * re-emitted PER-ARM by `emit-variant-guard.ts:emitArmWireFunction` so
   * the textContent + _scrml_effect re-bind to the new placeholder element
   * after each variant change's innerHTML replace. Out-of-scope kinds
   * (errors-element, if-chain-branch, if-chain-else, mount-toggle,
   * conditional-display) keep their existing global emission as a v1
   * documented limitation — see emit-variant-guard.ts JSDoc out-of-scope
   * list for follow-on work.
   */
  engineArm?: string;

  /**
   * g-arm-directive-binding-reads-arm-name — set by
   * emit-variant-guard.ts:emitArmWireFunction on an arm-tagged `show=` /
   * boolean-attr / value-form `${ if … }` / `<textarea>` content binding whose
   * expression reads a name only the arm's wire fn binds (a payload binding or
   * an enclosing row name). The binding is lowered HERE by its ordinary
   * lowering, but into the hoisted chunk-scope factory `armLogicFactory`
   * (see `armLogicFactoryName`) taking `(_root, ...armParams)` instead of the
   * module-scope boot / `_scrml_nav_rewire` wiring, where those names do not
   * exist. The arm wire fn calls the factory after every arm entry.
   */
  armParams?: string[];
  armLogicFactory?: string;

  /**
   * g-call-expression-interpolation-in-if-chain-branch-renders-empty — stamped
   * by `BindingRegistry.addLogicBinding` when the binding was registered inside
   * a mount-deferred `<template>` body (a single `if=` mount gate or an
   * if-chain branch/else mount template). The two STATIC-display call sites in
   * this file OR this flag into `pushRebindableDisplay`'s `rebind` argument so a
   * non-reactive `${expr}` inside such a `<template>` lands in
   * `_scrml_nav_rewire` (re-runs on mount) instead of a document-scoped boot
   * one-shot that no-ops before the branch mounts. See binding-registry.ts for
   * the full contract.
   */
  insideMountTemplate?: boolean;

  /**
   * ss20 item-1 (g-if-guard-inner-effect-not-gated) — stamped by emit-html.ts
   * when this interpolation binding sits inside an `if=` DISPLAY-TOGGLE subtree
   * (NOT the clean-subtree mount/unmount path; NOT `show=`). Carries the
   * enclosing if='s guard fields (same shape the toggle binding stores). The
   * inner effect is gated on this predicate — lowered via the shared
   * computeDisplayToggleCondition helper, in lockstep with the toggle — so the
   * effect body short-circuits while the guard is false, preventing a
   * `null.field` crash on mount when the guarded cell starts absent.
   */
  ifGuard?: {
    condExpr?: string;
    condExprNode?: ExprNode;
    refs?: string[];
    varName?: string;
    dotPath?: string;
    /**
     * ss21 item-3 (g-if-chain-branch-display-null-interp) — set instead of the
     * single-`if=` fields when this interpolation sits inside an if-CHAIN branch
     * (if=/else-if=/else, a separate node kind whose if= attr is stripped before
     * the generic walk, so the ss20 single-`if=` push never fires). `own` is the
     * branch's own condition (undefined for the else); `priors` is every PRIOR
     * positive branch condition in source order. emit-event-wiring lowers them
     * via the SAME computeChainBranchCondition helper the chain controller uses,
     * so the gate is byte-identical to the branch's `_next === branchId`
     * visibility (priors-false AND own-true; else = all-priors-false) — lockstep
     * with the per-branch display toggle.
     */
    chainGuard?: { own?: any; priors?: any[] };
  };
}

/**
 * Emit event handler wiring and reactive display wiring.
 *
 * Event handler wiring: Uses data-scrml-bind-* attributes to find elements
 * and attach event listeners. Requires fnNameMap to resolve original function
 * names to their generated names.
 *
 * Approach D (Hybrid Delegation): Splits event handling into two codegen paths:
 *
 * 1. DELEGABLE events (click, submit): Emit a handler registry object and a
 *    single document.addEventListener per event type. The listener walks
 *    event.target up to document checking data-scrml-bind-<eventName>, then
 *    dispatches from the registry. This reduces N individual element listeners
 *    to 1 delegated listener per delegable event type.
 *
 * 2. NON-DELEGABLE events (focus, blur, scroll, change, input, mouseenter,
 *    mouseleave, etc.): Keep Approach A batch querySelectorAll + forEach +
 *    addEventListener per element. These events either do not bubble or have
 *    semantics where delegation is incorrect.
 *
 * bind:value, bind:checked, class:, if= wiring is unchanged — these retain
 * per-element querySelector because reactive subscriptions need persistent
 * element references.
 *
 * @param {{
 *   eventBindings: EventBinding[],
 *   logicBindings: LogicBinding[],
 *   fnNameMap: Map<string, string>,
 * }} params
 * @returns {string[]} lines — JS lines to append to the client module
 */

/**
 * Events that bubble reliably and are safe to delegate to document.
 * All other event types use Approach A (querySelectorAll + forEach).
 */
const DELEGABLE_EVENTS = new Set(["click", "submit"]);

/**
 * g-match-inside-each-row-cannot-see-the-row-variable — the name of the hoisted
 * factory an arm-bound delegable handler is compiled into (see `armBoundById` in
 * emitEventWiring; bound per arm entry by emit-variant-guard.ts), and — for the
 * "walker" mode — the element property the handler is stored under.
 *
 * Both are OWNED by one chunk and one binding: every client chunk registers its
 * own document-level walker, so a property keyed only by event name
 * (`__scrml_arm_onclick`, review of e0c02544) was matched by EVERY loaded
 * chunk's walker and the handler fired once per chunk. The property carries the
 * chunk namespace token and the binding's placeholder id, and a walker only
 * reads the properties of the ids it emitted. emit-variant-guard computes both
 * names once and stores them on the binding (`armFactoryName` /
 * `armWalkerProp`), so emit-event-wiring never re-derives them.
 */
export function armHandlerFactoryName(placeholderId: string): string {
  return `_scrml_armh_${nsName(String(placeholderId)).replace(/[^A-Za-z0-9_$]/g, "_")}`;
}
export function armWalkerPropName(eventName: string, placeholderId: string): string {
  return `__scrml_arm_${eventName}_${nsName(String(placeholderId))}`;
}
/**
 * g-arm-directive-binding-reads-arm-name — the hoisted factory an arm-bound
 * LOGIC binding (`show=`, `disabled=`/`readonly=`/`required=`, a value-form
 * `${ if … }`, `<textarea>` content) is lowered into. Same ownership rule as
 * `armHandlerFactoryName`: chunk- and binding-owned.
 */
export function armLogicFactoryName(placeholderId: string): string {
  return `_scrml_armb_${nsName(String(placeholderId)).replace(/[^A-Za-z0-9_$]/g, "_")}`;
}

/**
 * Find the matching closing brace/paren/bracket starting at `openPos`.
 * Returns the index of the closing character, or -1 if not found.
 */
function findMatchingClose(str: string, openPos: number): number {
  const open = str[openPos];
  const close = open === "{" ? "}" : open === "(" ? ")" : "]";
  let depth = 1;
  let i = openPos + 1;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i++;
      while (i < str.length && str[i] !== ch) {
        if (str[i] === "\\") i++;
        i++;
      }
    } else if (ch === open) {
      depth++;
    } else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

/**
 * If `raw` is a `fn(params) { body }` expression (the scrml fn shorthand),
 * return { params, body } with the body content extracted.
 * Returns null if it is not a fn() expression.
 *
 * This lets the caller rewrite only the body with rewriteBlockBody and then
 * construct a proper `function(params) { rewritten_body }` without double-wrapping.
 */
function parseFnExpression(raw: string): { params: string; body: string } | null {
  // Match: optional whitespace, then `fn` keyword, then `(`
  const m = raw.match(/^\s*fn\s*(\()/);
  if (!m) return null;

  // Find the closing paren of the parameter list
  const parenOpen = raw.indexOf("(", m.index! + (m[0].length - 1));
  const parenClose = findMatchingClose(raw, parenOpen);
  if (parenClose < 0) return null;
  const params = raw.slice(parenOpen + 1, parenClose).trim();

  // Find the opening brace of the body
  const afterParen = raw.slice(parenClose + 1).trimStart();
  if (!afterParen.startsWith("{")) return null;
  const braceOpen = parenClose + 1 + (raw.slice(parenClose + 1).length - afterParen.length);
  const braceClose = findMatchingClose(raw, braceOpen);
  if (braceClose < 0) return null;
  const body = raw.slice(braceOpen + 1, braceClose).trim();

  return { params, body };
}

/**
 * If `raw` is an arrow function `(params) => body` or `param => body`,
 * return true. These can be used directly as event handler values without
 * wrapping in `function(event) { ... }`.
 */
function isArrowFunction(raw: string): boolean {
  return /^\s*\([^)]*\)\s*=>/.test(raw) ||
         /^\s*[\w$_][\w$_0-9]*\s*=>/.test(raw);
}

/**
 * Build a set of server-function names (user-level names) from fnNameMap.
 * A server fn is identified by the `_scrml_fetch_<name>_N` or `_scrml_cps_<name>_N`
 * prefix of its generated mangled name — both are produced only in emitFunctions
 * for nodes whose route boundary is "server" (see emit-functions.ts).
 *
 * Used by the reactive-display wiring to detect `${serverFn()}` interpolations
 * and emit an async-await wrapper so the awaited value (not the Promise) lands
 * as the element's textContent. Bug GITI-005 (giti inbound 2026-04-20).
 */
function buildServerFnNames(fnNameMap: Map<string, string>): Set<string> {
  const out = new Set<string>();
  for (const [original, generated] of fnNameMap) {
    if (/^_scrml_(fetch|cps)_/.test(generated)) out.add(original);
  }
  return out;
}

/**
 * Return true if an expression contains a top-level call to any server fn
 * whose name is in `serverFnNames`. Conservative textual check — a simple
 * "<name>(" pattern (with word boundary) is sufficient because server fn
 * names are post-mangling rewritten in expressions, but this check runs on
 * the pre-rewrite scrml string (which contains the original names).
 */
/**
 * i81 — the ONE lowering for a reactive VALUE attribute's DOM write. Exported and
 * shared by the global emitter here AND the per-arm emitter in
 * emit-variant-guard, so in-arm and out-of-arm semantics CANNOT drift (S239
 * findings 1/4 were exactly a drift between those two paths).
 *
 * Absence-driven, NOT truthiness (SPEC §42.1.1 + §42.9):
 *   `not` → JS `null` / `undefined` → remove the attribute
 *   `""` / `0` / `false` / `[]`     → DEFINED values → write them
 * §42.1.1 declares treating `""`/`0`/`false`/`[]` as absence a SEMANTIC ERROR, so
 * a truthiness test here would be spec-violating (it would drop `class=""`,
 * `data-count=(0)`, `data-open=(false)`).
 *
 * S239 finding 6 — a server fn returns a PROMISE, and `String(promise)` writes
 * "[object Promise]" into the DOM. Handled by a RUNTIME thenable check rather
 * than the reactive-text path's compile-time `exprUsesServerFn` name match,
 * because (a) `fnNameMap` is not in scope in emit-variant-guard, so a
 * compile-time check could not cover the per-arm path at all, and (b) the
 * thenable test catches EVERY promise-returning expression, not just calls whose
 * name is a known server fn. The expression is still evaluated SYNCHRONOUSLY
 * inside the effect, so reactive dependency tracking is unaffected; only the DOM
 * write is deferred. A rejected promise is swallowed — an unhandled rejection
 * inside an effect would escape the wiring handler.
 *
 * @param compiled    the already-lowered JS expression
 * @param attrName    the ORIGINAL attribute name (SVG needs `viewBox` verbatim)
 * @param isFormValue S239 finding 5 — `value` on input/textarea/select. The
 *   `value` ATTRIBUTE is only the DEFAULT value: once the control is dirty (the
 *   user has typed) the browser stops reflecting it, so a reactive `value=`
 *   lowered via setAttribute silently stops applying — the exact shape in the
 *   adopter file this fix was written for. Write the live `.value` PROPERTY
 *   instead, guarded by an inequality test so re-assigning an identical string
 *   cannot reset the caret mid-typing. Absence clears to `""` rather than
 *   removing: a form control always HAS a value, and `el.value = null` would
 *   stringify to the literal "null".
 * @param el          the element variable (default `el`). The arm wire fn passes
 *   a `_scrml_`-prefixed spelling when an arm name is itself `el`
 *   (g-arm-directive-binding-reads-arm-name round 2).
 * @param urlGuard    §5.2 rule 3 (S457) — the attribute is a URL on its element
 *   (`binding.valueAttrUrlGuard`, stamped by emit-html): the written string goes
 *   through `_scrml_safe_url`, which returns it unchanged when its scheme is
 *   admitted and `"about:blank"` (plus a log report) when it is not. Absence still
 *   removes the attribute.
 * @param urlGuardTarget S457 — for an SVG animation value (`binding.valueAttrUrlGuardTarget`):
 *   the animated URL attribute, passed to the guard as its 4th argument.
 * @param writeGuard  §5.2 (S479 carve-out 2) — `binding.valueAttrWriteGuard` (a CSS-url attribute, an
 *   animation value that may write one, or a `<link>`'s `href`): the write is the guarded setter,
 *   which removes a refused value; `urlGuard` is then not consulted. Absence still removes.
 */
export function emitValueAttrApply(
  compiled: string,
  attrName: string,
  isFormValue: boolean,
  el = "_scrml_el",
  urlGuard = false,
  urlGuardTarget: string | null = null,
  writeGuard: AttrWriteGuard | null = null,
): string {
  const strValue = urlGuard ? wrapUrlGuard(el, attrName, "_scrml_g.String(_scrml_x)", urlGuardTarget) : "_scrml_g.String(_scrml_x)";
  const setWrite = writeGuard !== null
    ? `${guardedAttrWrite(el, attrName, "_scrml_g.String(_scrml_x)", writeGuard)};`
    : `${el}.setAttribute(${JSON.stringify(attrName)}, ${strValue});`;
  const write = isFormValue
    ? `const _scrml_s = (_scrml_x === null || _scrml_x === undefined) ? "" : _scrml_g.String(_scrml_x); ` +
      `if (${el}.value !== _scrml_s) { ${el}.value = _scrml_s; }`
    : `if (_scrml_x === null || _scrml_x === undefined) { ${el}.removeAttribute(${JSON.stringify(attrName)}); } ` +
      `else { ${setWrite} }`;
  return (
    `{ const _scrml_w = function(_scrml_x) { ${write} }; ` +
    `const _scrml_v = (${compiled}); ` +
    `if (_scrml_v && typeof _scrml_v.then === "function") { _scrml_v.then(_scrml_w).catch(function() {}); } ` +
    `else { _scrml_w(_scrml_v); } }`
  );
}

function exprUsesServerFn(expr: string, serverFnNames: Set<string>): boolean {
  if (!expr || serverFnNames.size === 0) return false;
  for (const name of serverFnNames) {
    // Match name followed by optional whitespace and `(` — not preceded by a
    // property-access `.` (so we don't match `obj.name(` as a server-fn call).
    const re = new RegExp(`(?<![.\\w$])${name.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}\\s*\\(`, "");
    if (re.test(expr)) return true;
  }
  return false;
}

/**
 * s441 (g-server-call-in-inline-handler-condition-unawaited) — apply §13.2 to one
 * emitted event-handler function expression. An inline / block handler value is
 * lowered through the string rewriter, never through the function-body pipeline
 * that awaits server calls, so `onclick=${ if (isOk(1)) {…} }` shipped
 * `if (isOk(1))` — a Promise, always truthy: the branch ran for every input.
 * The emitted text is analysed with acorn against the SAME async facts the client
 * function bodies use (stashed by emitFunctions): async calls in await-legal
 * positions are awaited and the handler becomes `async`; a clean-family callback
 * is lifted to `_scrml_<m>Async`; everything the compiler cannot await, and every
 * async function used as a value, is reported. Unparseable text is left unchanged.
 */
function colorHandlerAsync(handlerExpr: string, span: unknown, ctx: CompileContext, opts: ColorOpts = {}): string {
  if (!handlerExpr) return handlerExpr;
  const facts = clientAsyncFactsOf(ctx);
  const resolveFree = freeAsyncResolverFromFacts(facts);
  const colored = colorAsyncFunctionExpr(handlerExpr, resolveFree, opts);
  // s457 3a — the listener's source attribute, for the E-EVENT-UNBOUND check
  // over the assembled client text (codegen/listener-event-check.ts).
  const attrName = typeof opts.boundaryId === "string" ? (opts.boundaryId.split(/\s+/)[0] || null) : null;
  if (!colored) {
    // s441 fix round — fail CLOSED on handler text the analysis cannot read.
    const u = unanalyzableHandlerUses(handlerExpr, resolveFree);
    if (u) for (const err of jsAsyncUsesErrors(u, span, ctx.filePath)) ctx.errors.push(err);
    recordListenerSource(handlerExpr, span, attrName);
    return handlerExpr;
  }
  for (const err of jsAsyncUsesErrors(colored, span, ctx.filePath)) ctx.errors.push(err);
  recordListenerSource(colored.code, span, attrName);
  return colored.code;
}

export function emitEventWiring(ctx: CompileContext, fnNameMap: Map<string, string>): string[] {
  const allEventBindings = ctx.registry.eventBindings as EventBinding[];
  const allLogicBindings = ctx.registry.logicBindings as LogicBinding[];

  // Phase A10 (S78, 2026-05-10) — re-wire-on-variant-change.
  //
  // Filter out arm-tagged bindings that emit-variant-guard.ts:emitArmWireFunction
  // is re-emitting per-arm. The filter is precise:
  //
  //   * Logic bindings: skip global ONLY when `engineArm` is set AND the
  //     binding is the default reactive-text kind (`kind === undefined`,
  //     not a conditional-display / mount-toggle / visibility variant).
  //     Out-of-scope kinds (errors-element, if-chain-branch, if-chain-else,
  //     isMountToggle, isConditionalDisplay, isVisibilityToggle) keep their
  //     global emission — see emit-variant-guard.ts JSDoc out-of-scope list.
  //
  //   * Event bindings: skip global ONLY when `engineArm` is set AND the
  //     event is non-delegable. Delegable events (click, submit) survive
  //     innerHTML replace via document-level delegation, so they stay in
  //     the global delegation registry regardless of arm tag.
  // S446 — §36 SSE generator fns keep the arg1 skip in a statement-list handler.
  const sseFnNames = ctx.routeMap ? _clientSseFnNames(ctx.routeMap, ctx.filePath ?? "") : null;
  const eventBindings = allEventBindings.filter((b) => {
    if (!b.engineArm) return true;
    const domEvent = (b.eventName || "").replace(/^on/, "");
    // Delegable events stay in global registry; non-delegable arm-tagged
    // events are re-emitted by emitArmWireFunction.
    return DELEGABLE_EVENTS.has(domEvent);
  });
  const logicBindings = allLogicBindings.filter((b) => {
    if (!b.engineArm) return true;
    // render-expr-primitive — an arm-tagged `<render of=X/>` binding is
    // re-emitted PER-ARM by emit-variant-guard.ts:emitArmWireFunction, where
    // the held value X (the arm payload binding) is in scope. Skip it from
    // global emission (the held ident is undefined at module scope). A
    // top-level `<render of=@cell/>` has no `engineArm` and is handled by the
    // global path below.
    if (b.kind === "render-element") return false;
    // g-match-arm-reactive-attr-effects (S212) — an arm-tagged class:/attr-tpl
    // directive binding is re-emitted PER-ARM by emit-variant-guard.ts against
    // the arm `_root` (the directive's element is created fresh on each variant
    // innerHTML replace, so a module-init `document.querySelector` would cache a
    // detached/absent node). These bindings are registered by emit-html.ts ONLY
    // when in an arm context, so skipping them from global emission is correct.
    if (b.kind === "class-directive" || b.kind === "attr-template") return false;
    // Default reactive-text binding (kind === undefined) AND not a
    // conditional-display / mount-toggle / visibility variant → handled
    // per-arm. All other kinds remain in global emission (v1 limitation
    // for those out-of-scope surfaces).
    if (b.kind != null) return true;
    if (b.isConditionalDisplay) return true;
    if (b.isVisibilityToggle) return true;
    if (b.isReactiveBoolAttr) return true;
    // i81 (S239 findings 1+4) — a reactive VALUE attr is global ONLY outside an
    // arm. An arm-tagged one is re-emitted PER-ARM by
    // emit-variant-guard.ts:emitArmWireFunction, where the arm's payload
    // bindings are wire-fn PARAMETERS and therefore in scope.
    //
    // Emitting it globally was catastrophic, not merely wrong:
    //   <match for=Res on=@r> <Ok(cls)><div class=(cls)>ok</div></Ok>
    // put `const _scrml_v = ((cls));` at module scope inside
    // `_scrml_nav_rewire`, where the arm payload ident `cls` does not exist ⇒
    // ReferenceError at DOMContentLoaded. The throw escapes the whole wiring
    // handler, so EVERY event listener and EVERY reactive effect on the page
    // silently fails to wire. Pre-i81 the attribute was merely dropped and the
    // page worked — this turned a missing attribute into a DEAD PAGE.
    //
    // This is exactly why line ~358 excludes `render-element` ("the held ident
    // is undefined at module scope"). Same hazard, same rule. The arm body is
    // also replaced wholesale on each variant swap, so a boot-time
    // `document.querySelector` would cache a detached node regardless.
    if (b.isReactiveValueAttr) return b.engineArm == null;
    if (b.isMountToggle) return true;
    return false;
  });

  const encodingCtx = ctx.encodingCtx;

  // §17.1 / §17.1.2 — the `if=` condition lowering lives in `if-gate-condition.ts` so a
  // structural element gated INSIDE an `<each>` row (emit-each.ts) lowers its predicate
  // through the SAME functions as the mount controller and the display toggle here.
  // §59.6 / §59.12 (S494) — `mapVarNames` / `setVarNames` / `orderedMapVarNames`
  // are collected below (with `requestIds`, which this closure already reads the
  // same way); the closure is only ever INVOKED after that, at the toggle sites.
  const ifGateEnv = (): IfGateLoweringEnv => ({
    derivedNames: ctx.derivedNames,
    synthCellKeys: ctx.synthCellKeys,
    encodingCtx,
    requestIds,
    mapVarNames,
    setVarNames,
    orderedMapVarNames,
  });
  function computeDisplayToggleCondition(b: IfGateConditionFields): { conditionCode: string; subscribeVars: string[] } | null {
    return lowerDisplayToggleCondition(b, ifGateEnv());
  }
  function computeMountToggleCondition(b: IfGateConditionFields): string | undefined {
    return lowerMountToggleCondition(b, ifGateEnv());
  }

  // ss21 item-3 (g-if-chain-branch-display-null-interp) — lower a SINGLE
  // if-chain branch condition to its JS condCode string. Extracted verbatim
  // from the §17.1.1 chain cascade below so the cascade's `_next` selection AND
  // the inner-effect visibility gate (binding.ifGuard.chainGuard) share ONE
  // lowering — byte-identical, lockstep with the per-branch display toggle. The
  // `.Variant`/`==`-aware emitExprField path matches the cascade exactly;
  // call-ref (`if=isHigh()`) is CALLED not read as a cell (g-attr-if-fn-chain-
  // head-call-misroute, S191). Returns null for the else (no condition) or an
  // unshaped condition — the caller substitutes "true" (cascade fall-through).
  function computeChainBranchCondition(condition: any): string | null {
    if (!condition) return null;
    if (condition.kind === "call-ref") {
      const condRaw = `${condition.name}(${(condition.args ?? []).join(", ")})`;
      let condNode: ExprNode | null = null;
      try {
        condNode = parseExprToNode(condRaw, "<if-chain-call-ref>", 0) as ExprNode | null;
      } catch {
        condNode = null;
      }
      return emitExprField(condNode, condRaw, {
        mode: "client",
        derivedNames: ctx.derivedNames,
        synthCellKeys: ctx.synthCellKeys,
        requestIds,
      });
    } else if (condition.raw) {
      let condNode = (condition.exprNode ?? null) as ExprNode | null;
      // g-request-data-is-some-misroute (S312) — re-parse when there is no node OR
      // the node is an escape-hatch (`shouldSkipExprParse` skips `<#…>`-leading exprs)
      // AND the raw carries a `<#` request/input-state sigil, so an `else-if=<#r>.data
      // is some` chain branch lowers via the structured path (request-state routed)
      // instead of the mis-routing/mangling string fallback. Other escape-hatches keep
      // their existing string lowering.
      const needsReparse = !condNode || (condNode as any).kind === "escape-hatch";
      if (needsReparse && (!condNode || (typeof condition.raw === "string" && condition.raw.includes("<#")))) {
        try {
          const reparsed = parseExprToNode(condition.raw, "<if-chain-branch>", 0) as ExprNode | null;
          if (reparsed && (!condNode || (reparsed as any).kind !== "escape-hatch")) condNode = reparsed;
        } catch {
          /* keep the original node → string fallback (unchanged) */
        }
      }
      return emitExprField(condNode, condition.raw, {
        mode: "client",
        derivedNames: ctx.derivedNames,
        synthCellKeys: ctx.synthCellKeys,
        requestIds,
      });
    } else if (condition.name) {
      const varName = condition.name.replace(/^@/, "");
      return `_scrml_reactive_get(${JSON.stringify(varName)})`;
    }
    return null;
  }

  // ss21 item-3 — lower an if-chain branch's VISIBILITY predicate (the gate for
  // its descendant `${...}` interpolation effects). A branch is visible iff all
  // PRIOR positive conditions are false AND (its own condition is true, or it is
  // the else). Byte-identical to the chain controller's `_next === branchId`
  // selection (same condCodes via computeChainBranchCondition). Returns null
  // when there is nothing to gate on (no priors + no own condition).
  function computeChainGuardCondition(cg: { own?: any; priors?: any[] }): string | null {
    const parts: string[] = (cg.priors ?? []).map(
      (c: any) => `!(${computeChainBranchCondition(c) ?? "true"})`,
    );
    if (cg.own !== undefined && cg.own !== null) {
      parts.push(`(${computeChainBranchCondition(cg.own) ?? "true"})`);
    }
    return parts.length > 0 ? parts.join(" && ") : null;
  }

  const serverFnNames = buildServerFnNames(fnNameMap);
  // g-crossmodule-async-in-markup-position-not-awaited (S317) — the peer-await set
  // stashed by emitFunctions (cross-module inferred-async CLIENT imports + local
  // async client fns, minus stdlib-owned imports). Drives await-injection for a
  // markup interpolation like `<p>${ fetchStatus(@url) }</p>`.
  const clientAsyncFnNames =
    ((ctx as unknown as { _clientPeerAwaitNames?: Set<string> })._clientPeerAwaitNames) ??
    new Set<string>();
  const lines: string[] = [];

  const hasEvents = eventBindings && eventBindings.length > 0;
  const hasLogic = logicBindings && logicBindings.length > 0;
  if (!hasEvents && !hasLogic) {
    return lines;
  }

  // Bug #6 (s83-a7, §51.0.F + §51.0.G + §51.0.H + §51.0.N + §51.0.O + §51.0.Q.1)
  // — build engine context once for this file so event-handler bodies
  // containing `@engineVar = .X` (direct write) AND `@engineVar.advance(.X)`
  // (loud advance) route through the canonical write-guard path. Without
  // this, event handlers — the most common user-facing surface for engine
  // transitions — silently bypass rule= enforcement, <onTransition> hooks,
  // internal:rule= dispatch, history capture, and history-restore.
  //
  // Tree-shake: when the file has no `<engine>` declarations,
  // `buildEngineBindingsMap` returns null and every collect* helper returns
  // an empty Set. The threaded EngineRewriteCtx is then a no-op object.
  const engineBindings = buildEngineBindingsMap(ctx.fileAST);
  const engineVarNames = collectEngineVarNames(ctx.fileAST);
  const enginesWithHooks = collectEnginesWithHooks(ctx.fileAST);
  const enginesWithOnTimeout = collectEnginesWithOnTimeout(ctx.fileAST);
  const enginesWithIdleWatchdog = collectEnginesWithIdleWatchdog(ctx.fileAST);
  const enginesWithInternalRules = collectEnginesWithInternalRules(ctx.fileAST);
  const enginesWithHistory = collectEnginesWithHistory(ctx.fileAST);
  // §51.0.S (S155 batch 3) — message-plane routing inputs for `.advance`
  // calls inside event-handler bodies (the worked-example dispatch site:
  // `ondrop=@dragPhase.advance(.Drop(col))`).
  const enginesWithMessageArms = collectEnginesWithMessageArms(ctx.fileAST);
  const engineMessageVariants = collectEngineMessageVariants(ctx.fileAST);
  const engineRewriteCtx: EngineRewriteCtx | null =
    engineBindings != null || engineVarNames.size > 0
      ? {
          engineBindings: engineBindings,
          exprCtxExtras: {
            engineVarNames: engineVarNames.size > 0 ? engineVarNames : null,
            enginesWithHooks: enginesWithHooks.size > 0 ? enginesWithHooks : null,
            enginesWithOnTimeout: enginesWithOnTimeout.size > 0 ? enginesWithOnTimeout : null,
            enginesWithIdleWatchdog: enginesWithIdleWatchdog.size > 0 ? enginesWithIdleWatchdog : null,
            enginesWithInternalRules: enginesWithInternalRules.size > 0 ? enginesWithInternalRules : null,
            enginesWithHistory: enginesWithHistory.size > 0 ? enginesWithHistory : null,
            // §51.0.S (S155 batch 3) — message-plane routing inputs.
            enginesWithMessageArms: enginesWithMessageArms.size > 0 ? enginesWithMessageArms : null,
            engineMessageVariants: engineMessageVariants.size > 0 ? engineMessageVariants : null,
            // §51.0.F (Option A) — forward engine binding-info so nested
            // expression contexts (lambda body / ternary RHS / call args /
            // compound exprs) inside event-handler bodies route engine
            // writes through `emit-expr.ts:emitAssign`'s engine-routing
            // dispatch.
            engineBindings: engineBindings,
          },
        }
      : null;
  // Convenience EmitExprContext spread for direct emitExprField calls below
  // (Case B arrow functions etc. that don't pass through rewriteBlockBody).
  //
  // §59 (D4) — `mapVarNames` is threaded UNCONDITIONALLY (not gated on the
  // engine presence that gates `engineRewriteCtx`): an event handler like
  // `onclick=@m.insert(k, v)` in a map-only file (no `<engine>`) still needs
  // the map interception. Merged into the extras spread so direct
  // `emitExprField(..., { ...engineExprCtxExtras })` calls below see it.
  const { collectMapVarNames, collectOrderedMapVarNames, collectRequestIds, collectSetVarNames } = require("./reactive-deps.ts");
  const mapVarNames: Set<string> = collectMapVarNames(ctx.fileAST);
  // §59.12 (D4) — value-native SET cell names (strict subset of mapVarNames), so
  // an event handler like `onclick=@s.add(k)` / `onclick=@s = @s.union(@t)`
  // lowers the set-native vocabulary. Threaded UNCONDITIONALLY, like mapVarNames.
  const setVarNames: Set<string> = collectSetVarNames(ctx.fileAST);
  // §6.7.7 / §60.4 — `<request>` id set so a `${<#id>.data}` / `if=<#id>.loading`
  // binding lowers its `<#id>` ref to the reactive `_scrml_request_<id>` object.
  const requestIds: Set<string> = collectRequestIds(ctx.fileAST);
  // §59.8 (S169) — the `@ordered`-typed subset, so a reassignment `@m = [...]`
  // inside an event handler (`onclick=rebuild()`) lowers the literal ordered.
  const orderedMapVarNames: Set<string> = collectOrderedMapVarNames(ctx.fileAST);
  const engineExprCtxExtras = {
    ...(engineRewriteCtx?.exprCtxExtras ?? {}),
    ...(mapVarNames.size > 0 ? { mapVarNames } : {}),
    ...(setVarNames.size > 0 ? { setVarNames } : {}),
    ...(orderedMapVarNames.size > 0 ? { orderedMapVarNames } : {}),
    ...(requestIds.size > 0 ? { requestIds } : {}),
  };

  lines.push("");
  lines.push("// --- Event handler wiring (compiler-generated) ---");
  // navigate-wave1c — the boot dispatch. An INITIAL page load defers to
  // DOMContentLoaded exactly as before (zero behavior change — scrml emits its
  // scripts at end-of-<body>, so DCL has not fired yet). But a chunk INJECTED
  // after the page has booted (a cross-chunk soft-nav loading a route's client
  // chunk, §20.8.2) runs when DCL has ALREADY fired and will not fire again, so it
  // must boot immediately. The runtime's chunk-loader sets `_scrml_chunk_loading`
  // ONLY around such an injection (runtime-template.js `_scrml_nav_load_chunks`),
  // so an ordinary initial load never takes the eager path — this leaves the
  // initial-load boot timing byte-for-byte unchanged. The boot fn is wrapped in an
  // IIFE so it needs no global name (classic scripts share one global scope across
  // chunks). Shared document-level listeners (`_scrml_link_ensure_click` /
  // popstate) are idempotent-guarded at their own sites, so a re-run boot never
  // double-registers them.
  lines.push("(function() {");
  lines.push("function _scrml_boot() {");

  // -------------------------------------------------------------------------
  // Step 8: Wire event handlers from HTML bindings to generated functions
  //
  // Approach D: Split by delegability.
  //   - Delegable (click, submit): handler registry + document.addEventListener
  //     with ancestor walk. One listener per delegable event type.
  //   - Non-delegable: Approach A querySelectorAll + forEach per event type.
  // -------------------------------------------------------------------------

  // Group event bindings by event type (e.g. "onclick", "onsubmit", "onchange")
  const byEventType = new Map<string, Array<{placeholderId: string; handlerExpr: string}>>();

  for (const binding of eventBindings) {
    const { placeholderId, eventName, handlerName, handlerArgs } = binding;
    const domEvent = eventName.replace(/^on/, ""); // onclick → click

    let handlerExpr: string;

    if (binding.handlerExpr) {
      // Raw expression from ${...} attribute value — use as the handler body.
      // Three cases:
      //
      // Case A: fn() { body } — scrml fn shorthand. The fn keyword rewrites to
      //   `function`, but wrapping the result in `function(event) { function() {...}; }`
      //   produces an unnamed function declaration statement — a JS syntax error.
      //   Instead, extract the body, rewrite it with rewriteBlockBody (so @var = expr
      //   becomes _scrml_reactive_set, etc.), and construct function(params) { body }.
      //
      // Case B: Arrow function `(p) => expr` or `p => expr`. Already callable.
      //   Use rewriteExpr on the whole thing and place it directly as the handler.
      //
      // Case C: Plain expression / statement. Rewrite with rewriteBlockBody and
      //   wrap in `function(event) { ... }` so it's a valid callable handler value.

      // S437 — a §5.2.3 multi-statement handler (`{ a; b }` / `${a; b}`) carries
      // its PARSED statement list (`handlerBlock.stmts`, ast-builder
      // attachHandlerStatementLists); `handlerExprNode` holds only the first
      // statement. Lower the statement nodes as a function body. A 1-statement
      // value has no handlerBlock and takes the paths below, unchanged.
      const blockBody = binding.handlerBlock && Array.isArray(binding.handlerBlock.stmts)
        ? emitHandlerStatementList(binding.handlerBlock.stmts, {
            ...engineExprCtxExtras,
            engineBindings: engineRewriteCtx?.engineBindings ?? null,
          })
        : null;
      const fnParsed = blockBody === null ? parseFnExpression(binding.handlerExpr) : null;
      if (blockBody !== null) {
        handlerExpr = `function(_scrml_event) { ${blockBody} }`;
      } else if (fnParsed !== null) {
        // Case A: fn(params) { body } — rewrite the body, construct function directly.
        // Bug #6 (s83-a7): thread engineCtx so `@engineVar = .X` + `.advance(.X)`
        // inside the body route through the canonical write-guard path.
        const rewrittenBody = rewriteBlockBody(fnParsed.body, null, engineRewriteCtx);
        handlerExpr = `function(${fnParsed.params}) { ${rewrittenBody}; }`;
      } else if (isArrowFunction(binding.handlerExpr)) {
        // Case B: Arrow function — rewrite reactive refs in the expression but
        // do not add an outer wrapper. Bug #6 (s83-a7): thread engine ctx into
        // the EmitExprContext so `.advance(.X)` calls inside the arrow body
        // dispatch to `_scrml_engine_advance` via the C13 detection arm.
        //
        // S138 Bug 50 — emit-table-for's synth onchange uses `(evt) => { ... }`
        // (and other synth paths may too). When `binding.handlerExprNode` is
        // present, `emitExpr → emitLambda` handles it correctly. When it is
        // NOT present (synth attribute path that builds raw expr strings
        // without parsing through ast-builder), `emitExprField` falls through
        // to `rewriteExprWithDerived` which fires Pass 1 `rewritePresenceGuard`.
        // That pass treats `( ident ) => { body }` as a `given x => body`
        // presence-guard and rewrites it to `if (x !== null && x !== undefined)
        // { body }` — an if-STATEMENT that can't sit in object-literal property
        // position (`_scrml_change_handlers[id] = if (...) {...}` → SyntaxError).
        //
        // Mirror emit-expr.ts:emitEscapeHatch (Bug C 6nz 2026-04-20) which
        // documents this exact gotcha and uses `rewriteExprArrowBody` (which
        // skips Pass 1) for ArrowFunctionExpression escape-hatches. Apply the
        // same fix here for the fallback string path. Structured-node path
        // (when handlerExprNode is set) keeps emitExprField → emitLambda.
        if (binding.handlerExprNode) {
          handlerExpr = emitExprField(binding.handlerExprNode, binding.handlerExpr, {
            mode: "client",
            ...engineExprCtxExtras,
          });
        } else {
          // s491 — a handler written inside a component reaches here as text; one that writes an
          // engine cell still needs the engine's `rule=` check (§51.0.F).
          handlerExpr = checkEngineWritesInText(rewriteExprArrowBody(binding.handlerExpr, undefined), { mode: "client", ...engineExprCtxExtras });
        }
      } else {
        // Case C: Plain expression or statement body. Rewrite and wrap.
        // Bug #6 (s83-a7): thread engineCtx — this is the canonical
        // `onclick=${@phase = .Loading}` pattern that must route through
        // the engine write-guard.
        //
        // The C13 `.advance(.X)` detection in `emit-expr.ts:emitCall` operates
        // on STRUCTURED ExprNodes; the string-fallback path
        // (`rewriteExprWithDerived`) does NOT detect `.advance` on engine
        // vars. So when `binding.handlerExprNode` is present AND the body is
        // a single non-assignment expression (a CallExpr like
        // `@engineVar.advance(.X)` is the canonical case), prefer the
        // structured emit path so the C13 detection arm fires.
        // AssignExprs (`@phase = .X`) keep the `rewriteBlockBody` path so
        // the engine assign-regex arm (also added by Bug #6) catches them
        // and dispatches to `emitEngineWriteGuard` — `emitAssign` itself
        // does NOT have engine-binding interception.
        //
        // S97 — `unary` is also excluded so postfix `@count++` / `@count--`
        // (UnaryExpr in the AST) routes through `rewriteBlockBody` and the
        // extended `rewriteReactiveAssign` (rewrite.ts) lowers
        // `_scrml_reactive_get("X")++` → `_scrml_reactive_set("X", _scrml_reactive_get("X") + 1)`.
        // Without this exclusion, `emitUnary` emits the raw `getter()++`
        // which is invalid JS (can't increment a function-call return value).
        const exprNode = binding.handlerExprNode as { kind?: string; target?: { kind?: string; name?: string } } | undefined;
        // S177 s169-map-inline-insert — an INLINE map-method assign
        // (`onclick=${@m = @m.insert(k, v)}` where `m` is a value-native map) MUST
        // route through emitExprField, NOT the string `rewriteBlockBody` path. The
        // string path re-emits the assign RHS VERBATIM (rewrite.ts
        // rewriteReactiveAssign), so `@m.insert(...)` becomes a bare
        // `_scrml_reactive_get("m").insert(...)` — but the runtime map is a plain
        // `{ entries, ordered, order }` with NO `.insert` method (insert is the
        // free fn `_scrml_map_insert(m, k, v)`), a TypeError at click. emitAssign
        // (emit-expr.ts) lowers the RHS through emitExpr with ctx.mapVarNames so
        // `@m.insert(...)` -> `_scrml_map_insert(_scrml_reactive_get("m"), ...)` —
        // byte-identical to the named-fn handler path. The NON-map `assign`
        // exclusion stays (engine `@phase = .X` writes keep the rewriteBlockBody
        // engine-assign-regex arm); only a map-var assign is re-routed.
        const isMapVarAssign =
          !!exprNode &&
          exprNode.kind === "assign" &&
          !!exprNode.target &&
          exprNode.target.kind === "ident" &&
          typeof exprNode.target.name === "string" &&
          exprNode.target.name.startsWith("@") &&
          mapVarNames.has(exprNode.target.name.slice(1));
        // S469 (g-match-failable-subject-in-handler-attribute-not-discriminated-s468) — an
        // assign whose value holds a `match` TS stamped as a match on a FAILABLE result
        // (`onclick=${ @msg = match check(p) { .Denied :> … _ :> … } }`) must take the
        // structured path too: the string path re-reads the text, never sees the stamp, and
        // compared the error object as a plain value — a wrong password logged in. emitAssign
        // routes engine targets itself (§51.0.F, `engineBindings` in the ctx extras).
        const carriesFailableMatch = !!exprNode && exprNode.kind === "assign" && hasFailableMatchStamp(exprNode);
        // §21.8 — `onclick=${@phase = .Busy(4)}` on an IMPORTED engine: only the tree carries the variant's
        // payload fields (TS's `__variantFields` stamp); the string path will not guess them for an imported enum.
        const carriesImportedPayload = exprNode?.kind === "assign" && !!engineBindings?.get(String(exprNode.target?.name).slice(1))?.port
          && JSON.stringify((exprNode as { value?: unknown }).value ?? null).includes('"__variantFields":[');
        if (exprNode && ((exprNode.kind !== "assign" && exprNode.kind !== "lambda" && exprNode.kind !== "unary") || isMapVarAssign || carriesFailableMatch || carriesImportedPayload)) {
          // Single structured expression — use emitExprField so engine
          // `.advance(.X)` (and any other structured-only detection in
          // emit-expr.ts) routes correctly. Map-var assigns also take this path
          // (s169-map-inline-insert) so emitAssign's map-method RHS lowering fires.
          // g-request-ref-in-lift-event-handler-attr-misroute (top-level seam) — a
          // `<#id>`-leading handler (`onclick=${<#profile>.reload()}`) arrives as an
          // escape-hatch node; the bare `emitExprField` takes the string fallback →
          // mis-routes to the §36 `_scrml_input_state_registry` (never populated for a
          // request → ReferenceError at click, silent at exit 0). Recover the
          // structured node the same way the top-level bool-/value-attr siblings do
          // (L1630 / L1689), gated to registered requests so a non-request handler
          // stays byte-identical. `requestIds` is already carried in engineExprCtxExtras.
          const body = emitExprField(
            reparseRequestRefEscapeHatch(binding.handlerExprNode, binding.handlerExpr, "<event-handler-request-ref>", requestIds, /* gateToRegisteredRequests */ true),
            binding.handlerExpr, {
            mode: "client",
            ...engineExprCtxExtras,
          });
          handlerExpr = `function(_scrml_event) { ${body}; }`;
        } else {
          const rewritten = rewriteBlockBody(binding.handlerExpr, null, engineRewriteCtx);
          // If the expression is a bare identifier (function reference without call parens),
          // append () to actually invoke it. onclick=${advance} should call advance(), not
          // just reference it as a dead expression statement.
          const isBareRef = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(rewritten.trim());
          const body = isBareRef ? `${rewritten}()` : rewritten;
          handlerExpr = `function(_scrml_event) { ${body}; }`;
        }
      }
    } else {
      // call-ref path: serialize arguments and build the listener.
      //
      // S454 (bryan: "a yes, b yes, root fix") — the listener text is built
      // with the AUTHOR name (`handlerName`), NOT the mangled
      // `fnNameMap.get(handlerName)`. Async colouring (`colorHandlerAsync`
      // below → `outerAsyncRootFromFacts`) resolves callees by author name, as
      // every other handler form presents them; the emit-client
      // `post-fn-name-mangle` pass rewrites the author name to its
      // `_scrml_<name>_N` / `_scrml_fetch_<name>_N` form afterwards, exactly as
      // it does for `onclick=${fn()}`. Substituting the mangled name HERE (the
      // pre-S454 code) hid an async callee from the colouring, so
      // `onclick=fn()` emitted a sync `function(event) { fn(); }` whose
      // rejection escaped scrml's logging surface while `onclick=${fn()}`
      // emitted the S453 A3 wrapper. Both forms now run one pipeline and emit
      // the same listener. A sync callee is byte-identical (the post-pass
      // produces the same name the substitution did).
      //
      // `resolvedHandler` is kept ONLY for the bare-ref form's direct
      // reference below, which is a value position the colouring never sees.
      const resolvedHandler = fnNameMap.get(handlerName) || handlerName;

      // §5.2.2 row 5 (bare-ref form) — `onclick=handler` (no parens, no
      // `${...}`). SPEC: "wire `handler` directly as the event listener
      // without wrapping." Use the resolved (`_scrml_<name>_N`) reference
      // DIRECTLY as the handler value — NO `function(event){ fn(); }` wrapper
      // (that is the call-ref `fn()` form below). The wired listener receives
      // the DOM event as its argument. handlerArgs are always empty for this
      // form (a bare identifier has no parenthesized args).
      //
      // S454 — EXCEPT when `handler` is async-coloured: wired directly, its
      // returned promise is discarded by the event dispatch and a rejection
      // escapes scrml's logging surface (§19.6.8, every handler form). Then
      // the listener is the coloured `function(event) { handler(event); }` —
      // still handed the DOM event, so the form's meaning is unchanged — which
      // carries the S453 rejection arm. A sync `handler` stays the direct
      // reference, byte-identical.
      if (binding.bareRefHandler) {
        const forwarded = `function(_scrml_event) { ${handlerName}(_scrml_event); }`;
        const coloredRef = colorHandlerAsync(forwarded, binding.span, ctx, {
          boundaryId: `${eventName} ${placeholderId}`,
        });
        handlerExpr = coloredRef !== forwarded ? coloredRef : resolvedHandler;
        if (!byEventType.has(eventName)) byEventType.set(eventName, []);
        byEventType.get(eventName)!.push({ placeholderId, handlerExpr });
        continue;
      }

      // Bug 58 (S140) — formFor synthesized submit handler (§41.14.3).
      //
      // When the onsubmit binding was synthesized by `<formFor>` (carries the
      // compound cell name in `binding.formForSubmitCell`), the emitted handler
      // SHALL:
      //   1. preventDefault (submit is a delegable form event);
      //   2. set `@<cell>.submitted = true` BEFORE invoking the handler — this
      //      drives the §55 validity surface's `submitted` flag (the "show
      //      errors after first submit attempt" UX gate);
      //   3. invoke the handler with the collected `values` — the compound cell
      //      value `_scrml_reactive_get("<cell>")` — so the server/client fn
      //      receives `values: StructType` per its declared signature.
      // The author name is routed through its `_scrml_fetch_*` wrapper (which
      // itself takes `(values)`) by the post-fn-name-mangle pass. Shape BEFORE
      // colouring (post-mangle):
      //   function(event) { event.preventDefault();
      //     _scrml_reactive_set("signup.submitted", true);
      //     _scrml_fetch_persistSignup_14(_scrml_reactive_get("signup")); }
      // S454 — this listener now goes through `colorHandlerAsync` like every
      // other call-ref (it used to `continue` past it), so a server-fn callee
      // is awaited inside the S453 rejection arm instead of being fired
      // unobserved. `preventDefault()` stays in the synchronous prefix, before
      // the first `await`.
      if (binding.formForSubmitCell) {
        const ffCell = binding.formForSubmitCell;
        const encodedCell = encodingCtx && encodingCtx.enabled ? encodingCtx.encode(ffCell) : ffCell;
        const submittedKey = `${encodedCell}.submitted`;
        const valuesArg = `_scrml_reactive_get(${JSON.stringify(encodedCell)})`;
        handlerExpr =
          `function(_scrml_event) { _scrml_event.preventDefault(); ` +
          `_scrml_reactive_set(${JSON.stringify(submittedKey)}, true); ` +
          `${handlerName}(${valuesArg}); }`;
      } else {

      // S97 — reactive-method-call shape detection.
      //
      // The ATTR_CALL tokenization at tokenizer.ts:399-417 reads the LHS ident
      // greedily including `.` characters — so `onclick=@outer.advance(.X)`
      // produces ATTR_CALL with `name = "@outer.advance"`, `args = [".X"]`.
      // Pre-fix the call-ref emitter spliced these verbatim into the wrapper
      // (`function(event){ @outer.advance(...); }`) — invalid JS (`@` not a
      // legal identifier char). Affected ALL `@<var>.method(args)` shapes,
      // including `.advance(.Variant.history)` on engine vars (broken even
      // though emit-expr.ts:emitCall has the C13 dispatch arm for it).
      //
      // Fix: when handlerName starts with `@`, synthesize a structured
      // CallExpr (callee = MemberExpr chain from the dotted name; args =
      // pre-parsed argExprNodes) and emit via emitExprField. The structured
      // path then routes through emit-expr.ts:emitCall — for engine .advance
      // shapes this hits the C13 dispatch (including history-restore peel-off
      // on `.X.history` args); for non-engine method calls it produces
      // `_scrml_reactive_get("var").method(args)` via emitMember + emitCall.
      //
      // Guard: only fires when handlerArgExprNodes is complete (length matches
      // handlerArgs). Otherwise falls through to the legacy bare-call splice
      // (which was broken for `@` shapes anyway — no regression introduced).
      const _argNodes = binding.handlerArgExprNodes;
      const _isReactiveMethodCall =
        handlerName.startsWith("@") &&
        Array.isArray(_argNodes) &&
        _argNodes.length === (handlerArgs?.length ?? 0);

      if (_isReactiveMethodCall) {
        const synthSpan = binding.handlerExprNode?.span ?? { file: "", start: 0, end: 0, line: 1, col: 1 };
        const parts = handlerName.split(".");
        let callee: ExprNode = { kind: "ident", span: synthSpan, name: parts[0] };
        for (let i = 1; i < parts.length; i++) {
          callee = { kind: "member", span: synthSpan, object: callee, property: parts[i], optional: false };
        }
        const synthCall: ExprNode = {
          kind: "call",
          span: synthSpan,
          callee,
          args: _argNodes as ExprNode[],
          optional: false,
        };
        const preventLine = domEvent === "submit" ? "_scrml_event.preventDefault(); " : "";
        const body = emitExprField(synthCall, "", {
          mode: "client",
          ...engineExprCtxExtras,
        });
        handlerExpr = `function(_scrml_event) { ${preventLine}${body}; }`;
      } else {

      // Serialize the arguments from the call-ref attribute value.
      // Args from the parser are raw expression strings (e.g. '"apple"', 'userId', '9.99').
      // Object args with .kind need special handling.
      const argsStr = (handlerArgs ?? []).map((a: unknown, idx: number) => {
        if (typeof a === "string") return emitExprField(_argNodes?.[idx], a, { mode: "client", ...lateEngineFacts(engineExprCtxExtras) });
        const node = a as Record<string, unknown>;
        if (node && node.kind === "string-literal") return JSON.stringify(node.value);
        if (node && node.kind === "number-literal") return String(node.value);
        if (node && node.kind === "variable-ref") return `_scrml_reactive_get(${JSON.stringify(((node.name as string) || "").replace(/^@/, ""))})`;
        if (node && typeof node.value !== "undefined") return JSON.stringify(node.value);
        return String(a);
      }).join(", ");

      // For submit events on forms, auto-inject event.preventDefault()
      const preventLine = domEvent === "submit" ? "_scrml_event.preventDefault(); " : "";
      // A5-6 Feature 1 (§51.0.M name= extension, S79). When the call-ref is
      // `cancelTimer("X")` AND this binding is arm-tagged (`engineArm` set
      // by Phase A10's `pushArmContext` during arm-body codegen), lower it
      // to `_scrml_engine_clear_named_timer("<varName>", "<armTag>", "X")`.
      // The (varName, armTag) is extracted from `binding.engineArm` (format:
      // `"<varName>:<armTag>"`). Outside an arm context the call-ref falls
      // through to the ordinary path (which runtime-fails with `cancelTimer
      // is not defined` — v1 doesn't promote that to a compile-time
      // diagnostic; v2 follow-up may add `E-CANCEL-TIMER-MISPLACED`).
      const cancelTimerLowered = maybeLowerCancelTimerCallRef(
        handlerName, handlerArgs ?? [], binding.engineArm,
      );
      if (cancelTimerLowered !== null) {
        handlerExpr = `function(_scrml_event) { ${preventLine}${cancelTimerLowered}; }`;
      } else {
        // SPEC §5.2.2 normative: `onclick=fn()` wires `fn` as the handler,
        // invoked with the user's declared args (none for bare-call zero-args)
        // when the event fires, not at render time. The wrapper takes `event`
        // as its parameter (so it satisfies the listener signature), but does
        // NOT forward it into `fn`. The escape-hatch for "needs event" is
        // `onclick=${(e) => fn(e)}` per §5.2.2.
        //
        // S96 Bug 14 fix — pre-fix code at this site cited "tutorial §1.5:
        // passes the native event implicitly" + a locked test
        // (event-handler-args-e2e.test.js §4 "threads event"). Tutorial is
        // not normative (Rule 4); locked test was locking spec-divergent
        // behavior. User explicitly chose option-1-spec-wins. Tutorial §1.5
        // also needs alignment.
        //
        // S454 — the AUTHOR name, so the colouring below sees the callee (see
        // the note at the top of this call-ref path).
        handlerExpr = `function(_scrml_event) { ${preventLine}${handlerName}(${argsStr}); }`;
      }
      } // close S97 reactive-method-call else branch
      } // close formFor-submit else branch
    }

    // s441 (g-server-call-in-inline-handler-condition-unawaited) — §13.2 in a
    // handler body: every async call the handler makes is awaited (the handler
    // becomes `async`), an async callback of a clean-family method is lifted to
    // its awaited combinator, and an async call that cannot be awaited — or an
    // async function used as a value (S440 F4) — fails closed.
    // S446 (S439 #4) — a statement-list handler awaits a server-call cell write
    // in place, so the next statement sees the resolved value (see ColorOpts).
    // S453 (bryan S449 A3) — `boundaryId` names the event and the handler site,
    // so a logged rejection points at one listener. This ONE call covers all
    // three registrations: the delegated `document.addEventListener` registry,
    // the non-delegable per-element `addEventListener`, and the arm/row-bound
    // factory (`armFactoryLines` returns this same `handlerExpr`).
    handlerExpr = colorHandlerAsync(
      handlerExpr, binding.span, ctx,
      {
        ...handlerStatementListColor(binding.handlerBlock?.stmts, sseFnNames),
        boundaryId: `${eventName} ${placeholderId}`,
      },
    );

    if (!byEventType.has(eventName)) {
      byEventType.set(eventName, []);
    }
    byEventType.get(eventName)!.push({ placeholderId, handlerExpr });
  }

  // g-match-inside-each-row-cannot-see-the-row-variable — a delegable handler
  // in a match / engine arm that emitArmWireFunction bound to the arm's scope
  // (`armParams` set; see `armDelegated` there). Its handler is compiled ABOVE
  // by exactly the same lowering as every delegated handler, but it reads names
  // only the arm's wire fn binds (payload bindings, enclosing row names), so it
  // cannot sit in the module-scope registry. Move it out into a hoisted
  // chunk-scope FACTORY taking those names; the wire fn binds it per arm entry
  // and either stores it on the element for the delegation walker below
  // ("walker") or attaches it as an element listener ("native", an arm inside
  // an `<each>` row — the row's own handler contract). No arm-bound handler →
  // nothing here changes (byte-identical).
  const armBoundById = new Map<string, EventBinding>();
  for (const b of eventBindings) {
    if (Array.isArray((b as any).armParams)) armBoundById.set(b.placeholderId, b);
  }
  const armFactoryLines: string[] = [];
  // eventName → [placeholderId, element property] for this chunk's walker-mode
  // handlers: the walker reads ONLY these (see armWalkerPropName).
  const armWalkerEvents = new Map<string, Array<[string, string]>>();
  if (armBoundById.size > 0) {
    for (const [eventName, entries] of [...byEventType]) {
      const keep: typeof entries = [];
      for (const e of entries) {
        const b = armBoundById.get(e.placeholderId) as any;
        if (!b) { keep.push(e); continue; }
        const factoryName = typeof b.armFactoryName === "string" ? b.armFactoryName : armHandlerFactoryName(e.placeholderId);
        armFactoryLines.push(
          `function ${factoryName}(${(b.armParams as string[]).join(", ")}) { return ${e.handlerExpr}; }`,
        );
        if (b.armWiredMode === "walker") {
          const prop = typeof b.armWalkerProp === "string" ? b.armWalkerProp : armWalkerPropName(eventName, e.placeholderId);
          const owned = armWalkerEvents.get(eventName) ?? [];
          owned.push([e.placeholderId, prop]);
          armWalkerEvents.set(eventName, owned);
        }
      }
      if (keep.length > 0 || armWalkerEvents.has(eventName)) byEventType.set(eventName, keep);
      else byEventType.delete(eventName);
    }
    // Hoisted chunk-scope declarations: the wire fns that bind them run at
    // module init (a row's arm dispatches while the row is built), before the
    // boot below, so they must not live inside it.
    const iifeAt = lines.indexOf("(function() {");
    lines.splice(iifeAt === -1 ? 0 : iifeAt, 0, ...armFactoryLines);
  }

  // Emit wiring — delegable events use document.addEventListener with ancestor
  // walk; non-delegable events use Approach A querySelectorAll + forEach.
  //
  // §20.8.2 step 3 (navigate-wave1b) — the non-delegable (element-scoped)
  // wiring is ALSO collected into a re-runnable `_scrml_nav_rewire(root)`
  // registered as a soft-nav rehydrator. Delegable click/submit listeners live
  // on `document` and survive an <outlet> subtree swap on their own; the
  // element-scoped listeners do NOT (the swapped-in nodes are fresh), so they
  // are re-attached scoped to the swapped region on each soft navigation
  // (WITHOUT re-booting the shell). The initial boot still runs the ORIGINAL
  // inline `document.querySelectorAll` below unchanged (zero behavior change);
  // the rehydrator only fires from _scrml_rehydrate_region on a swap.
  const nonDelegatedRewire: string[] = [];

  // §20.8.2 step 3 (navigate-wave1b, finding #1) — the reactive-DISPLAY wiring
  // (`${@cell}` / inline match/if render effects) is ALSO collected here, scoped
  // to `root`, so a soft nav RE-BINDS the display to the swapped-in nodes (else
  // the swap renders frozen — the effects still point at the detached old nodes).
  // Every display effect (boot AND rehydrate) is created via
  // `_scrml_region_track(el, _scrml_effect(...))` so, when the element is in the shell
  // outlet, its disposer is tracked for teardown before the next swap (finding
  // #2 — no leak / no double-update). Shell display effects (outside the outlet)
  // fail the closest() check and persist.
  const reactiveRewire: string[] = [];
  // Emit a reactive-display block. A REACTIVE block (`rebind`) is emitted ONCE,
  // into the `_scrml_nav_rewire(root)` rehydrator (`root`-scoped): it runs at
  // boot via `_scrml_nav_rewire(document)` AND re-runs scoped to the swapped
  // region on a soft nav (finding #1) — a single emission, so occurrence counts
  // are unchanged from the pre-Wave-1b inline form. A STATIC one-shot render (no
  // effect, `rebind=false`) is emitted inline at boot ONLY: a soft nav's
  // swapped-in SSR HTML already carries the server-rendered value. `body` are the
  // inner statements — they reference `el` and use `_scrml_region_track(el, …)`
  // for the effect (so a nav away disposes it, finding #2).
  // Generalized: emit a `{ const el = <scope>.querySelector('<selector>'); if (el)
  // { <body> } }` block into the rehydrator (rebind, root-scoped) or inline at
  // boot (rebind=false, document-scoped). Used for EVERY element-scoped reactive
  // construct (display, display/visibility toggle, boolean-attr toggle, errors /
  // render anchors) so a soft nav re-binds it (finding #1) and its region-tracked
  // effect tears down (finding #2).
  // g-arm-directive-binding-reads-arm-name — the arm-bound logic binding being
  // lowered right now (see LogicBinding.armParams), or null. While set, the
  // element-scoped sinks below do not emit into boot / `_scrml_nav_rewire`
  // (module scope, where the arm's names do not exist): they emit the SAME body
  // into the binding's hoisted factory
  //
  //   function <armLogicFactory>(_scrml_root, ...armParams) {
  //     const _scrml_el = _scrml_root.querySelector('<selector>'); if (!_scrml_el) return null;
  //     const _scrml_arm_ds = [];
  //     const _scrml_region_track = function(_scrml_e, _scrml_d) { _scrml_arm_ds.push(_scrml_d); return _scrml_d; };
  //     <body>
  //     return function() { <dispose each> };
  //   }
  //
  // which the arm's wire fn calls after every arm entry, pushing the returned
  // disposer onto its `_disposers`. Every effect the shared lowerings create is
  // already routed through `_scrml_region_track(<el>, <dispose>)` (see
  // regionEffectLines / anchorTrack), so the local binding of that name collects
  // exactly those disposers — the arm's teardown stops them on the next switch.
  //
  // EVERY name the factory declares or takes, besides the arm's own names, is
  // `_scrml_`-prefixed (round 2): the arm's names are its parameters and its body
  // reads them, so a payload / row alias called `el` or `_root` was a duplicate
  // declaration (E-CODEGEN-INVALID-LOGIC) — or, left unprefixed inside the body,
  // would be shadowed by the element. The shared lowerings spell their element
  // reference `armEl()`, which is `el` everywhere except inside a capture.
  let armCapture: LogicBinding | null = null;
  const armEl = (): string => "_scrml_el";
  const armLogicFactoryLines: string[] = [];
  const emitArmLogicFactory = (b: LogicBinding, selector: string, body: string[]): void => {
    const params = ["_scrml_root", ...(b.armParams ?? [])].join(", ");
    armLogicFactoryLines.push(`function ${b.armLogicFactory}(${params}) {`);
    armLogicFactoryLines.push(`  const _scrml_el = _scrml_root.querySelector('${selector}');`);
    armLogicFactoryLines.push(`  if (!_scrml_el) return null;`);
    armLogicFactoryLines.push(`  const _scrml_arm_ds = [];`);
    armLogicFactoryLines.push(`  const _scrml_region_track = function(_scrml_e, _scrml_d) { _scrml_arm_ds.push(_scrml_d); return _scrml_d; };`);
    for (const l of body) armLogicFactoryLines.push(`  ${l}`);
    armLogicFactoryLines.push(`  return function() { for (const _scrml_d of _scrml_arm_ds) { try { _scrml_d(); } catch (_scrml_e) {} } };`);
    armLogicFactoryLines.push(`}`);
  };
  const pushRebindableSel = (selector: string, body: string[], rebind = true): void => {
    if (armCapture) { emitArmLogicFactory(armCapture, selector, body); return; }
    const wrap = (scope: string, sink: string[], ind: string): void => {
      sink.push(`${ind}{`);
      sink.push(`${ind}  const _scrml_el = ${scope}.querySelector('${selector}');`);
      sink.push(`${ind}  if (_scrml_el) {`);
      for (const b of body) sink.push(`${ind}    ${b}`);
      sink.push(`${ind}  }`);
      sink.push(`${ind}}`);
    };
    if (rebind) wrap("(_scrml_root || _scrml_g.document)", reactiveRewire, "    ");
    else wrap("_scrml_g.document", lines, "  ");
  };
  const pushRebindableDisplay = (placeholderId: string, body: string[], rebind = true): void =>
    pushRebindableSel(`[data-scrml-logic="${placeholderId}"]`, body, rebind);
  // g-todomvc-benchmark-app-dead-on-arrival-lift-target-inside-template (the
  // CLASS sweep) — the anchor-element sites below (`<textarea>` RCDATA content,
  // `<errors of=…/>`, `<render of=@cell/>`, an `<errorBoundary>`-scoped
  // `${…}`, a `${serverFn()}` one-shot) build a DOCUMENT-scoped boot block
  // `{ const el = document.querySelector(…); if (el) { … } }` in `_scrml_boot`.
  // An anchor inside a mount-deferred `<template>` is absent from the document
  // at boot, so that block no-ops and never re-runs — the S400 static-display
  // defect, at five more sites. Each site builds its block into a local array
  // exactly as before and hands it here:
  //   - SSR-body anchor (`insideMountTemplate` unset) → pushed to `lines`
  //     unchanged (byte-identical);
  //   - template-interior anchor → re-scoped to `(root || document)` and
  //     emitted into `_scrml_nav_rewire` (re-runs on every mount), with the
  //     site's effect/subscription disposers passed through
  //     `_scrml_region_track` (see `anchorTrack`) so the mount's teardown
  //     disposes them.
  const pushAnchorBlock = (blk: string[], insideMountTemplate: boolean): void => {
    if (!insideMountTemplate) {
      for (const l of blk) lines.push(l);
      return;
    }
    for (const l of blk) {
      reactiveRewire.push("  " + l.replace("const _scrml_el = _scrml_g.document.querySelector(", "const _scrml_el = (_scrml_root || _scrml_g.document).querySelector("));
    }
  };
  // Wrap an effect/subscription-creating expression so its disposer is
  // region-tracked — only for a template-interior anchor (identity otherwise,
  // keeping the SSR-body emit byte-identical).
  const anchorTrack = (createExpr: string, insideMountTemplate: boolean): string =>
    insideMountTemplate || armCapture ? `_scrml_region_track(${armEl()}, ${createExpr})` : createExpr;
  // Emit a region-tracked reactive-display effect as TWO statements — the bare
  // `_scrml_effect(function() { <inner> });` (its exact shape preserved for the
  // codegen-shape tests) followed by `_scrml_region_track(el, <dispose>);` so a
  // soft nav away disposes it (finding #2). `inner` is the effect body.
  const regionEffectLines = (inner: string): string[] => [
    `const _scrml_disp = _scrml_effect(function() { ${inner} });`,
    `_scrml_region_track(${armEl()}, _scrml_disp);`,
  ];

  for (const [eventName, entries] of byEventType) {
    const domEvent = eventName.replace(/^on/, ""); // onclick → click
    // gate-found-invalid-js-fix-wave (S141): the handler-registry / dispatch-map
    // VARIABLE NAME is built from domEvent, which for a non-canonical event attr
    // (`on:click` → domEvent ":click"; `else-if` → "...-...") would emit an
    // invalid JS identifier (`const _scrml_:click_handlers = ...` → the gate's
    // E-CODEGEN-INVALID-LOGIC). Sanitize the identifier segment to [A-Za-z0-9_$]
    // (the DOM event string passed to addEventListener + the data-attribute
    // selector below still use the raw event name, which is legal there).
    const idEvent = domEvent.replace(/[^A-Za-z0-9_$]/g, "_");

    if (DELEGABLE_EVENTS.has(domEvent)) {
      // -----------------------------------------------------------------------
      // Approach D path: handler registry + delegated document listener
      // -----------------------------------------------------------------------
      const registryVarName = `_scrml_${idEvent}`;

      // Emit the handler registry object
      lines.push(`  const ${registryVarName} = {`);
      for (const { placeholderId, handlerExpr } of entries) {
        lines.push(`    ${JSON.stringify(placeholderId)}: ${handlerExpr},`);
      }
      lines.push(`  };`);
      // Arm-bound walker handlers OWNED by this chunk: placeholder id → the
      // element property its arm wire fn stores the bound handler under.
      const armOwned = armWalkerEvents.get(eventName);
      const armOwnedVar = `${registryVarName}_arm`;
      if (armOwned) {
        lines.push(`  const ${armOwnedVar} = {`);
        for (const [pid, prop] of armOwned) lines.push(`    ${JSON.stringify(pid)}: ${JSON.stringify(prop)},`);
        lines.push(`  };`);
      }

      // Emit a single document.addEventListener with ancestor walk
      lines.push(`  _scrml_g.document.addEventListener(${JSON.stringify(domEvent)}, function(event) {`);
      // §20.8.2 step 0 (defence in depth) — ids restart per compile, so resolve
      // them only inside a region stamped with THIS chunk's build.
      lines.push(`    if (!${buildOwnsExpr("event.target")}) return;`);
      lines.push(`    let t = event.target;`);
      lines.push(`    while (t && t !== _scrml_g.document) {`);
      lines.push(`      const id = t.getAttribute(${JSON.stringify("data-scrml-bind-" + eventName)});`);
      lines.push(`      if (id && ${registryVarName}[id]) { ${registryVarName}[id](event); return; }`);
      if (armOwned) {
        // An arm-bound handler (see `armBoundById`) runs at the SAME point of
        // the walk, with the same `this`, as a registry handler would — and only
        // from the walker of the chunk that owns it.
        lines.push(`      if (id && ${armOwnedVar}[id] && t[${armOwnedVar}[id]]) { t[${armOwnedVar}[id]].call(${registryVarName}, event); return; }`);
      }
      lines.push(`      t = t.parentElement;`);
      lines.push(`    }`);
      lines.push(`  });`);
    } else {
      // -----------------------------------------------------------------------
      // Approach A path: batch querySelectorAll + forEach per event type
      // -----------------------------------------------------------------------
      const mapVarName = `_scrml_${idEvent}_handlers`;

      // Emit the handler dispatch map
      lines.push(`  const ${mapVarName} = {`);
      for (const { placeholderId, handlerExpr } of entries) {
        lines.push(`    ${JSON.stringify(placeholderId)}: ${handlerExpr},`);
      }
      lines.push(`  };`);

      // Wire all handlers for this event type into `_scrml_nav_rewire(root)`
      // (§20.8.2 step 3) — a SINGLE emission that runs at boot via
      // `_scrml_nav_rewire(document)` AND re-attaches scoped to the swapped
      // `root` on a soft nav (the swapped-in nodes are fresh; delegable
      // click/submit live on `document` and survive on their own).
      nonDelegatedRewire.push(`    (_scrml_root || _scrml_g.document).querySelectorAll('[data-scrml-bind-${eventName}]').forEach(function(_scrml_el) {`);
      nonDelegatedRewire.push(`      const _scrml_id = _scrml_el.getAttribute('data-scrml-bind-${eventName}');`);
      // S462 round 6 (F6-2): a direct listener runs only while its element is connected.
      nonDelegatedRewire.push(`      if (${mapVarName}[_scrml_id]) _scrml_el.addEventListener(${JSON.stringify(domEvent)}, ${guardDetachedListener(`${mapVarName}[_scrml_id]`)});`);
      nonDelegatedRewire.push(`    });`);
    }
  }

  // (The `_scrml_nav_rewire` rehydrator — non-delegable handlers + reactive
  // display — is emitted at the END of the boot body, after Step 9 has collected
  // the reactive-display rebind lines into `reactiveRewire`.)

  // -------------------------------------------------------------------------
  // Step 9: Wire reactive display for logic placeholders
  // -------------------------------------------------------------------------
  if (logicBindings && logicBindings.length > 0) {
    lines.push("");
    lines.push("  // --- Reactive display wiring ---");

    // ---------------------------------------------------------------------
    // A1c C11 — `<errors of=expr/>` first-class element runtime wiring
    // (SPEC §55.8, L13). Emitted ONCE per compilation when at least one
    // errors-element binding exists. Defines the local `_scrml_render_errors`
    // helper which subscribes to the source errors cell and re-renders on
    // change. Per-binding wiring follows the same loop as other bindings.
    //
    // C10 sibling note: `_scrml_message_for(tag, fieldName)` is C10's helper
    // (4-level message resolution chain, §55.10). Until C10 lands, this code
    // emits a stub fallback in the binding's own scope — `messageForFn` —
    // which prefers an existing global `_scrml_message_for` if defined and
    // falls back to a local stub returning `String(tag.tag)`. PA reconciles
    // when C10's `_scrml_message_for` lands; consumer code is unaffected.
    // ---------------------------------------------------------------------

    for (const binding of logicBindings) {
      const { placeholderId, expr } = binding;
      // g-arm-directive-binding-reads-arm-name — see `armCapture`.
      armCapture = Array.isArray(binding.armParams) && typeof binding.armLogicFactory === "string" ? binding : null;

      // -----------------------------------------------------------------
      // g-todomvc-benchmark-app-dead-on-arrival-lift-target-inside-template —
      // a `${ … lift … }` host inside a mount-deferred `<template>`. Its group
      // was emitted (emit-reactive-wiring) as `binding.liftMountFn(host, …)`
      // instead of an eager module-init bind; call it from `_scrml_nav_rewire`
      // so it runs against every freshly mounted host (the rebind=true path the
      // S400 static-display fix uses). No `liftMountFn` → no lift code was
      // emitted for the host → nothing to bind.
      // -----------------------------------------------------------------
      if (binding.kind === "lift-host") {
        if (binding.liftMountFn && placeholderId) {
          pushRebindableDisplay(placeholderId, [`_scrml_lift_mount_run(_scrml_el, ${binding.liftMountFn});`], true);
        }
        continue;
      }

      // -----------------------------------------------------------------
      // inline-value-form-interp (§18.0 / §17.6) — VALUE-FORM CONTROL-FLOW
      // as the SOLE content of a markup `${...}` interpolation.
      //
      // A `${ match @x { .A :> v … } }` / `${ if c { a } else { b } }` is a
      // value EXPRESSION (a match/if-as-expression): render its SELECTED value
      // into the slot and re-render on its scrutinee/condition deps. emit-html.ts
      // allocated the slot + registered this binding carrying the raw control-
      // flow node; we lower it to the value-returning form here (the match IIFE
      // via emitMatchExpr / the if-cascade ternary via emitIfValueExpr) — the
      // inline analogue of the `const <d> = match …; ${@d}` derived-cell twin
      // (which lowers identically through emitMatchExpr), but without the
      // intermediate named cell.
      // -----------------------------------------------------------------
      if (binding.kind === "value-control-flow" && binding.controlFlowNode && placeholderId) {
        const cfNode = binding.controlFlowNode;
        // Thread the same engine/map/set/derived/server-fn context the other
        // interpolation lowerings use, so an arm/branch result that reads those
        // surfaces lowers identically.
        const cfOpts = {
          ...engineExprCtxExtras,
          engineBindings,
          derivedNames: ctx.derivedNames,
          synthCellKeys: ctx.synthCellKeys,
          serverFnNames,
        };
        let valueExpr: string | null = null;
        if (cfNode.kind === "match-stmt") {
          valueExpr = emitMatchExpr(cfNode, cfOpts);
        } else if (cfNode.kind === "if-stmt") {
          valueExpr = emitIfValueExpr(cfNode, cfOpts);
        }
        if (valueExpr != null) {
          // Reactive deps: scan the LOWERED value for reactive-cell reads. Inside
          // `_scrml_effect` those reads auto-subscribe, so we only need to decide
          // WHETHER the value is reactive at all (size > 0 → wrap in an effect).
          const refSet = new Set<string>();
          const reGet = /_scrml_reactive_get\("([^"]+)"\)/g;
          let _gm: RegExpExecArray | null;
          while ((_gm = reGet.exec(valueExpr)) !== null) refSet.add(_gm[1]);
          // Name-encoding parity with the other interp paths.
          if (encodingCtx && encodingCtx.enabled) {
            for (const ref of refSet) {
              const enc = encodingCtx.encode(ref);
              if (enc !== ref) {
                valueExpr = valueExpr.split(`_scrml_reactive_get("${ref}")`).join(`_scrml_reactive_get(${JSON.stringify(enc)})`);
              }
            }
          }
          const cfRenderFn = `_scrml_cf_${placeholderId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
          // g-value-form-if-fn-condition-not-reactive — the `_scrml_reactive_get`
          // scan above only sees DIRECT cell reads in the lowered value. A call to a
          // fn (`${ if isOn() … }` where `fn isOn(){ return @c }`) reads reactive
          // state TRANSITIVELY, invisible to that scan, so the value was classified
          // static → a one-shot render that never updated when the cell changed
          // (while a `${ if @c … }` twin did). Fix: a value-form is also reactive when
          // its control-flow node CONTAINS A CALL. Scan the AST (`controlFlowNode`),
          // NOT the lowered string — the string carries emitMatchExpr's `(function(){
          // … if (…) … })()` IIFE wrapper, keyword-parens, and user string-literal
          // text, all of which a text scan would false-positive on (forcing every
          // match-form + call-in-a-string static value reactive). The AST has none of
          // those artifacts, so a const-scrutinee match / a const `if` whose branch
          // TEXT merely contains `word(` stays static. Fail-safe: any call → reactive
          // (the effect auto-tracks the callee's reads at runtime; a pure call yields
          // an effect that never re-fires — a false positive is a needless effect, a
          // false negative a stale display).
          // A `visited` WeakSet guards against a cyclic/shared object reference a
          // later pass may stamp onto the AST (resolved-type / symbol annotation) —
          // the same defense every sibling AST walker in the codebase uses; without
          // it the unguarded recursion could stack-overflow on a genuinely-static
          // subtree (which is walked in full, since it only short-circuits on a call).
          const _seenCallScan = new WeakSet<object>();
          const _containsCall = (n: any): boolean => {
            if (!n || typeof n !== "object") return false;
            if (_seenCallScan.has(n)) return false;
            _seenCallScan.add(n);
            if (Array.isArray(n)) return n.some(_containsCall);
            if (n.kind === "call") return true;
            for (const k of Object.keys(n)) {
              if (k === "span") continue;
              const v = (n as any)[k];
              if (v && typeof v === "object" && _containsCall(v)) return true;
            }
            return false;
          };
          // Fail-safe over-approximation (NOT a transitive-read analysis): ANY call
          // in the value-form node → reactive, so a value that calls a PURE fn also
          // gets a (never-firing) effect. Correct-always, at a small efficiency cost;
          // a precise fix would reuse reactive-deps' transitive cell-read resolution
          // to keep pure-call value-forms static — deferred as an optimization.
          // An arm-bound value-form (reads a payload / row name) is always
          // effect-wrapped: a ROW name is a deep-reactive item whose in-place
          // field edit must re-render, and the lowered-string scan above cannot
          // see that read. (A payload-only read yields an effect that never
          // re-fires; it is disposed with the arm.)
          const _cfIsReactive = refSet.size > 0 || _containsCall(cfNode) || armCapture !== null;
          // Rebindable (finding #1): the block is emitted inline (boot) AND into
          // the soft-nav rehydrator (scoped to the swapped region).
          const cfBody: string[] = [];
          if (_cfIsReactive) {
            // Reactive: define the value computation once, render it now, and
            // re-render under a region-tracked effect (re-runs the reads → tracks).
            cfBody.push(`const ${cfRenderFn} = function() { return ${valueExpr}; };`);
            cfBody.push(`_scrml_render_value(${armEl()}, ${cfRenderFn}());`);
            cfBody.push(...regionEffectLines(`_scrml_render_value(${armEl()}, ${cfRenderFn}());`));
          } else {
            // Static scrutinee/condition: one-shot render.
            cfBody.push(`_scrml_render_value(${armEl()}, ${valueExpr});`);
          }
          // Only the reactive variant needs a rehydrator rebind; the static
          // one-shot is server-rendered in a swapped region — EXCEPT when the
          // value-control-flow sits inside a mount-deferred `<template>` (an
          // `if=`/if-chain branch), where the content is NOT in the SSR'd body
          // but mounted client-side during `_scrml_nav_rewire`; a boot one-shot
          // then no-ops before mount and never re-runs, rendering empty
          // (g-call-expression-interpolation-in-if-chain-branch-renders-empty).
          pushRebindableDisplay(placeholderId, cfBody, _cfIsReactive || binding.insideMountTemplate === true);
        }
        continue;
      }

      // -----------------------------------------------------------------
      // 6nz-F4 — RCDATA `.value` content bind (SPEC §24.3.1 companion).
      //
      // A reactive `${}` content interpolation inside a `<textarea>` cannot use
      // the `<span data-scrml-logic>` placeholder (inside RCDATA it is literal
      // text, not a mountable element). emit-html.ts stamped a
      // `data-scrml-rcdata="<placeholderId>"` selector on the element and
      // registered this binding carrying the ordered content parts. We reuse the
      // one-way read-side of the bind:value machinery (`_scrml_effect(() =>
      // el.value = <expr>)`, cf. emit-bindings.ts:608) — the concatenation of the
      // static text runs (as string literals) and the reactive expression parts.
      // The initial call sets `.value` on load; the effect re-runs on any reactive
      // read → the textarea stays in sync (edges 1/3/6). Static-only / const-folded
      // content never reaches here (emit-html routes it to inline text).
      // -----------------------------------------------------------------
      if (binding.kind === "rcdata-content" && placeholderId && Array.isArray(binding.rcdataParts)) {
        // Build the concatenation. Leading `""` forces String coercion so a
        // single numeric/boolean reactive part still assigns a string to `.value`.
        const concatTerms: string[] = [`""`];
        for (const part of binding.rcdataParts) {
          if (part.kind === "static") {
            if (part.text) concatTerms.push(JSON.stringify(part.text));
          } else {
            let partExpr = emitExprField(part.exprNode, part.expr, {
              mode: "client",
              derivedNames: ctx.derivedNames,
              synthCellKeys: ctx.synthCellKeys,
              ...engineExprCtxExtras,
            });
            // Name-encoding parity with the other interp paths: rewrite the
            // reactive-cell keys inside the lowered expression to their encoded
            // form (scan the lowered `_scrml_reactive_get("name")` reads).
            if (encodingCtx && encodingCtx.enabled) {
              const refSet = new Set<string>();
              const reGet = /_scrml_reactive_get\("([^"]+)"\)/g;
              let _gm: RegExpExecArray | null;
              while ((_gm = reGet.exec(partExpr)) !== null) refSet.add(_gm[1]);
              for (const ref of refSet) {
                const enc = encodingCtx.encode(ref);
                if (enc !== ref) {
                  partExpr = partExpr.split(`_scrml_reactive_get("${ref}")`).join(`_scrml_reactive_get(${JSON.stringify(enc)})`);
                }
              }
            }
            concatTerms.push(`(${partExpr})`);
          }
        }
        const valueExpr = concatTerms.join(" + ");
        const inTpl = binding.insideMountTemplate === true;
        const rcdataInner = [
          `const _scrml_set_rcdata = function() { ${armEl()}.value = ${valueExpr}; };`,
          `_scrml_set_rcdata();`,
          `${anchorTrack(`_scrml_effect(function() { _scrml_set_rcdata(); })`, inTpl)};`,
        ];
        if (armCapture) {
          // Arm-bound (reads a payload / row name): into the arm's factory.
          pushRebindableSel(`[data-scrml-rcdata="${placeholderId}"]`, rcdataInner);
          continue;
        }
        const blk: string[] = [];
        blk.push(`  {`);
        blk.push(`    const _scrml_el = _scrml_g.document.querySelector('[data-scrml-rcdata="${placeholderId}"]');`);
        blk.push(`    if (_scrml_el) {`);
        for (const l of rcdataInner) blk.push(`      ${l}`);
        blk.push(`    }`);
        blk.push(`  }`);
        pushAnchorBlock(blk, inTpl);
        continue;
      }

      // -----------------------------------------------------------------
      // A1c C11 — `<errors of=expr/>` element wiring per binding.
      // -----------------------------------------------------------------
      if (binding.kind === "errors-element" && binding.anchorId && binding.errorsKey) {
        // Encode the source errors cell key (compound or per-field). The
        // suffix `.errors` is appended *after* encoding because the C8
        // emission writes encoded keys like `signup.errors` (encoded as a
        // single unit) — but in practice the type-encoding context encodes
        // base names (`signup`, `signup.name`) and the `.errors` suffix is
        // appended by emit-synth-surface AFTER encoding. To match, we encode
        // `${errorsKey}.errors` as a single string. Since C8 calls
        // `encodeKey(${qualifiedName}.errors)` to build the key, we mirror.
        const sourceErrorsKey = `${binding.errorsKey}.errors`;
        const encodedSourceKey = encodingCtx && encodingCtx.enabled
          ? encodingCtx.encode(sourceErrorsKey)
          : sourceErrorsKey;

        const anchorId = binding.anchorId;
        const isRollup = binding.isCompoundRollup === true;
        const allFlag = binding.allFlag === true;
        const fieldName = binding.fieldName ?? "";
        // §55.10 Level-1 wiring — the QUALIFIED cell name for the inline-override
        // lookup. `_scrml_message_for(tag, field, cellName)` keys Level-1 by
        // `cellName + "::" + validatorName`; emit-messages.ts registers the SAME
        // qualified path via `_scrml_messages_register_inline`. Per-field:
        // `binding.errorsKey` IS the cell (`signup.name`). Compound rollup:
        // `binding.errorsKey` is the COMPOUND prefix (`signup`); the per-field
        // cell name is `errorsKey + "." + fieldKey`, computed per iteration below.
        const inlineCellName: string = binding.errorsKey;

        // Compile the body-override arrow function if present. Reactive ref
        // rewrite + emit through emitExprField so any `@vars` resolve.
        let bodyFn: string | null = null;
        if (binding.bodyExpr) {
          bodyFn = emitExprField(binding.bodyExprNode, binding.bodyExpr, { mode: "client" });
        }

        const suffix = anchorId.replace(/[^a-zA-Z0-9_]/g, "_");
        const inTpl = binding.insideMountTemplate === true;
        const blk: string[] = [];
        blk.push(`  // <errors of=...> element wiring (C11)`);
        blk.push(`  {`);
        blk.push(`    const _scrml_el = _scrml_g.document.querySelector('[data-scrml-errors-anchor=${JSON.stringify(anchorId)}]');`);
        blk.push(`    if (_scrml_el) {`);
        // Local messageFor — prefers a global C10 implementation, falls back
        // to a stub returning the tag string.
        blk.push(`      const messageForFn_${suffix} = (typeof _scrml_message_for === "function")`);
        blk.push(`        ? _scrml_message_for`);
        blk.push(`        : function (errTag, _field) {`);
        blk.push(`            if (errTag == null) return "";`);
        blk.push(`            if (typeof errTag === "object" && errTag.tag != null) return _scrml_g.String(errTag.tag);`);
        blk.push(`            return _scrml_g.String(errTag);`);
        blk.push(`          };`);
        // Body-override factory — when absent, the default render shape per
        // SPEC line 25190.
        if (bodyFn !== null) {
          // Body-override path bypasses messageFor (the developer owns the
          // markup), so `cellName` is accepted for a uniform call shape but
          // unused here.
          blk.push(`      const bodyFn_${suffix} = ${bodyFn};`);
          blk.push(`      const renderOne_${suffix} = function(errTag, field, cellName) {`);
          blk.push(`        const out = bodyFn_${suffix}(errTag);`);
          blk.push(`        return (out == null) ? "" : _scrml_g.String(out);`);
          blk.push(`      };`);
        } else {
          // Default render — thread `cellName` as the 3rd arg so `_scrml_message_for`
          // consults the Level-1 per-(cell,validator) inline override before
          // falling through to Level-2 (registered) / Level-3 (shipped default).
          blk.push(`      const renderOne_${suffix} = function(errTag, field, cellName) {`);
          // The message is TEXT (§55.8) and may carry user data in a payload slot (S462 P1:
          // `eq(@signup.password)` puts the typed password in `{expected}`), so it is escaped
          // before it reaches innerHTML. `_scrml_message_html` lives in the 'messages' chunk,
          // which this block always pulls in (it names `_scrml_message_for`).
          blk.push(`        return '<p class="scrml-error">' + _scrml_message_html(messageForFn_${suffix}(errTag, field, cellName)) + '</p>';`);
          blk.push(`      };`);
        }
        // Render function: reads source errors, iterates per (allFlag,
        // isRollup), produces innerHTML. Empty source → empty innerHTML
        // (no DOM). Per SPEC line 25193-25195.
        blk.push(`      const render_${suffix} = function() {`);
        blk.push(`        const src = _scrml_derived_get(${JSON.stringify(encodedSourceKey)});`);
        if (isRollup) {
          // Compound rollup: src is an object map {field: [tags]}.
          blk.push(`        if (!src || typeof src !== "object") { _scrml_el.innerHTML = ""; return; }`);
          blk.push(`        const entries = _scrml_g.Object.entries(src);`);
          blk.push(`        const parts = [];`);
          blk.push(`        for (const [fieldKey, arr] of entries) {`);
          blk.push(`          if (!_scrml_g.Array.isArray(arr) || arr.length === 0) continue;`);
          // Rollup cell name = compound prefix + "." + iterated field key
          // (e.g. "signup" + "." + "name" → "signup.name"), matching the
          // per-(cell,validator) inline-override registration key.
          if (allFlag) {
            blk.push(`          for (const tag of arr) parts.push(renderOne_${suffix}(tag, fieldKey, ${JSON.stringify(inlineCellName)} + "." + fieldKey));`);
          } else {
            blk.push(`          parts.push(renderOne_${suffix}(arr[0], fieldKey, ${JSON.stringify(inlineCellName)} + "." + fieldKey));`);
          }
          blk.push(`        }`);
          blk.push(`        _scrml_el.innerHTML = parts.join("");`);
        } else {
          // Per-field: src is an array of tags. `inlineCellName` IS the cell.
          blk.push(`        if (!_scrml_g.Array.isArray(src) || src.length === 0) { _scrml_el.innerHTML = ""; return; }`);
          if (allFlag) {
            blk.push(`        const parts = [];`);
            blk.push(`        for (const tag of src) parts.push(renderOne_${suffix}(tag, ${JSON.stringify(fieldName)}, ${JSON.stringify(inlineCellName)}));`);
            blk.push(`        _scrml_el.innerHTML = parts.join("");`);
          } else {
            blk.push(`        _scrml_el.innerHTML = renderOne_${suffix}(src[0], ${JSON.stringify(fieldName)}, ${JSON.stringify(inlineCellName)});`);
          }
        }
        blk.push(`      };`);
        // ss21 item-5 fix — drive the render from `_scrml_effect`, NOT a
        // `_scrml_reactive_subscribe` on the SOURCE errors cell. That cell is a
        // DERIVED cell (`<field>.errors`) and is never the target of a DIRECT
        // `_scrml_reactive_set` — `_scrml_reactive_set` fans dirtied derived
        // cells out only via `_scrml_trigger` (effects), never the legacy
        // `_scrml_subscribers` list, so a subscribe on it never fired and the
        // anchor DOM stayed stale after the field went valid. `_scrml_effect`
        // auto-tracks the `_scrml_derived_get` read (the derived name is tracked
        // even when the cell is clean, per the runtime's Bug 1 fix-D), so the
        // render re-runs when `_scrml_propagate_dirty` + `_scrml_trigger` wake it
        // on recompute — matching the render-element / disabled-gate /
        // reactive-textContent paths. The effect's initial run IS the first render.
        blk.push(`      ${anchorTrack(`_scrml_effect(function() { render_${suffix}(); })`, inTpl)};`);
        blk.push(`    }`);
        blk.push(`  }`);
        pushAnchorBlock(blk, inTpl);
        continue;
      }

      // -----------------------------------------------------------------
      // render-expr-primitive — top-level `<render of=@cell/>` element wiring
      // (SPEC §19.x). The held value lives in a reactive cell (NOT an arm
      // payload binding — those are wired per-arm by emit-variant-guard.ts).
      // The render fires the held value's per-variant `renders` markup at the
      // anchor + re-fires when the cell changes. SIDESTEPS the `__scrml_error`
      // envelope gate — dispatches on the held value's OWN `.variant`/`.data`.
      // -----------------------------------------------------------------
      if (binding.kind === "render-element" && binding.anchorId && binding.renderHeldAccessor) {
        const anchorId = binding.anchorId as string;
        let acc = binding.renderHeldAccessor as string;
        const variantExprs = (binding.renderVariantExprs ?? {}) as Record<string, string>;
        const subscribeName = binding.renderHeldSubscribe;
        // Apply encoded cell names when encoding is active (the accessor +
        // every per-variant expr read `_scrml_reactive_get("<cell>")`).
        let encodedSubscribe = subscribeName;
        if (encodingCtx && encodingCtx.enabled && typeof subscribeName === "string") {
          const enc = encodingCtx.encode(subscribeName);
          if (enc !== subscribeName) {
            acc = acc.split(`_scrml_reactive_get("${subscribeName}")`).join(`_scrml_reactive_get(${JSON.stringify(enc)})`);
            for (const k of Object.keys(variantExprs)) {
              variantExprs[k] = variantExprs[k].split(`_scrml_reactive_get("${subscribeName}")`).join(`_scrml_reactive_get(${JSON.stringify(enc)})`);
            }
            encodedSubscribe = enc;
          }
        }
        const suffix = anchorId.replace(/[^a-zA-Z0-9_]/g, "_");
        const inTpl = binding.insideMountTemplate === true;
        const blk: string[] = [];
        blk.push(`  // <render of=@cell/> element wiring (render-expr-primitive)`);
        blk.push(`  {`);
        blk.push(`    const _scrml_el = _scrml_g.document.querySelector('[data-scrml-render-anchor=${JSON.stringify(anchorId)}]');`);
        blk.push(`    if (_scrml_el) {`);
        blk.push(`      const render_${suffix} = function() {`);
        blk.push(`        const _hv = (${acc});`);
        blk.push(`        const _rt = (typeof _hv === "object" && _hv !== null && typeof _hv.variant === "string") ? _hv.variant : _hv;`);
        blk.push(`        switch (_rt) {`);
        for (const [vName, vExpr] of Object.entries(variantExprs)) {
          blk.push(`          case ${JSON.stringify(vName)}: _scrml_el.innerHTML = (${vExpr}); break;`);
        }
        blk.push(`        }`);
        blk.push(`      };`);
        blk.push(`      render_${suffix}();`);
        if (typeof encodedSubscribe === "string" && encodedSubscribe.length > 0) {
          blk.push(`      ${anchorTrack(`_scrml_reactive_subscribe(${JSON.stringify(encodedSubscribe)}, function() { render_${suffix}(); })`, inTpl)};`);
        }
        blk.push(`    }`);
        blk.push(`  }`);
        pushAnchorBlock(blk, inTpl);
        continue;
      }

      // -----------------------------------------------------------------
      // §17.1 if= mount/unmount controller.
      //
      // The HTML emitter produced a <template id="TID"> wrapping the
      // would-be element + a <!--scrml-if-marker:MID--> placeholder
      // comment. The controller below watches the condition and calls
      // _scrml_mount_template / _scrml_unmount_scope on each transition.
      //
      // Phase 2b landed this for CLEAN subtrees only (nothing dynamic inside);
      // Phase 2 (S301) routes EVERY `if=` here, so the mount step now also
      // re-binds the subtree's own wiring — `_scrml_mount_wire` re-invokes this
      // file's `_scrml_nav_rewire` scoped to the just-mounted node, and hands it
      // the mount scope so the effects it creates are torn down on unmount. A
      // clean subtree produces no bindings, so its wiring pass is a no-op and
      // the emitted shape stays a superset of Phase 2b's.
      // -----------------------------------------------------------------
      if (binding.isMountToggle && binding.templateId && binding.markerId) {
        const tid = binding.templateId;
        const mid = binding.markerId;
        const suffix = (placeholderId || mid).replace(/[^a-zA-Z0-9_]/g, "_");

        // Condition lowering is SHARED with the display toggle — see
        // computeMountToggleCondition for why that sharing is load-bearing.
        const conditionCode: string | undefined = computeMountToggleCondition(binding);

        // §17.4 transitions on an `if=`. Under display-toggle these animated a
        // visibility flip; under mount/unmount the enter class goes on the freshly
        // mounted node and the exit class delays the REMOVAL until animationend,
        // so `if=` still removes (§17.1) and still animates on the way out.
        const enterClass = binding.transitionEnter ? `"scrml-enter-${binding.transitionEnter}"` : null;
        const exitClass = binding.transitionExit ? `"scrml-exit-${binding.transitionExit}"` : null;

        if (conditionCode) {
          // M1 Phase 3 (navigate-wave1b) — the if= mount/unmount controller is a
          // STATEFUL MACHINE, so it is emitted into `_scrml_nav_rewire(root)`
          // (runs at boot with `document`, RE-INVOKED scoped to the swapped region
          // on a soft nav). Idempotent re-entry: the OLD controller's teardown
          // (unmount current + dispose effect) is region-tracked and drained by
          // `_scrml_teardown_region` BEFORE the swap, then this block re-runs with
          // FRESH closure state against the NEW region's marker — no double-mount,
          // no leaked scope. The marker lookup is narrowed to `(root||document)`;
          // when the marker is NOT in this region (a shell if= during a region
          // rehydrate), the whole controller is skipped so no dead effect stacks.
          reactiveRewire.push(`    {`);
          reactiveRewire.push(`      // if= mount/unmount controller — marker ${mid}, template ${tid}`);
          reactiveRewire.push(`      var _scrml_ifm_${suffix} = (typeof _scrml_find_if_marker === "function") ? _scrml_find_if_marker(${JSON.stringify(mid)}, (_scrml_root || _scrml_g.document)) : null;`);
          reactiveRewire.push(`      if (_scrml_ifm_${suffix}) {`);
          reactiveRewire.push(`        var _scrml_ifa_${suffix} = _scrml_ifm_${suffix}.parentElement || null;`);
          reactiveRewire.push(`        let _scrml_mr_${suffix} = null;`);
          reactiveRewire.push(`        let _scrml_ms_${suffix} = null;`);
          if (exitClass) {
            // At most ONE outgoing node may be in flight — see _scrml_if_unmount_.
            reactiveRewire.push(`        let _scrml_pend_${suffix} = null;`);
            reactiveRewire.push(`        function _scrml_if_endexit_${suffix}() {`);
            reactiveRewire.push(`          if (_scrml_pend_${suffix} === null) return;`);
            reactiveRewire.push(`          const _p = _scrml_pend_${suffix};`);
            reactiveRewire.push(`          _scrml_pend_${suffix} = null;`);
            reactiveRewire.push(`          if (_p.timer !== null && typeof _scrml_g.clearTimeout === "function") _scrml_g.clearTimeout(_p.timer);`);
            reactiveRewire.push(`          _scrml_unmount_scope(_p.node, _p.scope);`);
            reactiveRewire.push(`        }`);
          }
          reactiveRewire.push(`        function _scrml_if_mount_${suffix}() {`);
          if (exitClass) {
            reactiveRewire.push(`          _scrml_if_endexit_${suffix}();`);
          }
          reactiveRewire.push(`          _scrml_ms_${suffix} = _scrml_create_scope();`);
          reactiveRewire.push(`          _scrml_mr_${suffix} = _scrml_mount_template(${JSON.stringify(mid)}, ${JSON.stringify(tid)}, (_scrml_root || _scrml_g.document));`);
          // Bind the mounted subtree: its listeners, `${…}` effects, reactive
          // attrs, nested if= controllers and <each> renderers were emitted as
          // root-scoped blocks in _scrml_nav_rewire and matched nothing while the
          // subtree sat inside its inert <template>.
          reactiveRewire.push(`          if (_scrml_mr_${suffix} && typeof _scrml_mount_wire === "function") _scrml_mount_wire(_scrml_mr_${suffix}, _scrml_ms_${suffix}, _scrml_if_rewire);`);
          if (enterClass) {
            reactiveRewire.push(`          if (_scrml_mr_${suffix}) {`);
            reactiveRewire.push(`            const _scrml_en_${suffix} = _scrml_mr_${suffix};`);
            reactiveRewire.push(`            _scrml_en_${suffix}.classList.add(${enterClass});`);
            reactiveRewire.push(`            _scrml_en_${suffix}.addEventListener("animationend", function _scrml_ae() { _scrml_en_${suffix}.classList.remove(${enterClass}); _scrml_en_${suffix}.removeEventListener("animationend", _scrml_ae); }, { once: true });`);
            reactiveRewire.push(`          }`);
          }
          reactiveRewire.push(`        }`);
          reactiveRewire.push(`        function _scrml_if_unmount_${suffix}() {`);
          reactiveRewire.push(`          if (_scrml_mr_${suffix} !== null) {`);
          if (exitClass) {
            // §17.4 exit transition, with the two failure modes a naive
            // "defer the removal to animationend" has, both closed:
            //
            //   STRANDING. Detaching `_mr_`/`_ms_` lets a re-true transition mount
            //   a fresh node while the old one is still animating out. Without a
            //   single-pending-exit slot, false->true->false at speed leaves N
            //   copies on screen simultaneously. `_scrml_if_endexit_` finalises any
            //   in-flight exit before EITHER a new exit or a new mount, so at most
            //   one outgoing node exists at a time.
            //
            //   NEVER REMOVED. If `animationend` never fires — the exit class
            //   matches no animation because an adopter overrode the CSS, or the
            //   element is display:none, or the tab was backgrounded — the node
            //   stays in the DOM FOREVER and VISIBLE, which violates §17.1
            //   outright ("It does not exist in the DOM"). The display lowering
            //   this replaced had the same reliance but had already set
            //   display:none, so the failure was invisible. A backstop timer at
            //   2x the longest injected transition (300ms, runtime-template.js
            //   :3535-3544) guarantees removal; `animationend` still wins the race
            //   in the normal case and clears the timer.
            reactiveRewire.push(`            _scrml_if_endexit_${suffix}();`);
            reactiveRewire.push(`            const _scrml_ex_${suffix} = _scrml_mr_${suffix};`);
            reactiveRewire.push(`            const _scrml_exs_${suffix} = _scrml_ms_${suffix};`);
            reactiveRewire.push(`            _scrml_mr_${suffix} = null;`);
            reactiveRewire.push(`            _scrml_ms_${suffix} = null;`);
            reactiveRewire.push(`            _scrml_ex_${suffix}.classList.add(${exitClass});`);
            reactiveRewire.push(`            _scrml_pend_${suffix} = { node: _scrml_ex_${suffix}, scope: _scrml_exs_${suffix}, timer: null };`);
            reactiveRewire.push(`            _scrml_ex_${suffix}.addEventListener("animationend", function _scrml_ae() { _scrml_ex_${suffix}.removeEventListener("animationend", _scrml_ae); _scrml_if_endexit_${suffix}(); }, { once: true });`);
            reactiveRewire.push(`            if (typeof _scrml_g.setTimeout === "function") _scrml_pend_${suffix}.timer = _scrml_g.setTimeout(_scrml_if_endexit_${suffix}, 600);`);
          } else {
            reactiveRewire.push(`            _scrml_unmount_scope(_scrml_mr_${suffix}, _scrml_ms_${suffix});`);
            reactiveRewire.push(`            _scrml_mr_${suffix} = null;`);
            reactiveRewire.push(`            _scrml_ms_${suffix} = null;`);
          }
          reactiveRewire.push(`          }`);
          reactiveRewire.push(`        }`);
          reactiveRewire.push(`        if (${conditionCode}) _scrml_if_mount_${suffix}();`);
          reactiveRewire.push(`        var _scrml_ifd_${suffix} = _scrml_effect(function() {`);
          reactiveRewire.push(`          if (${conditionCode}) {`);
          reactiveRewire.push(`            if (_scrml_mr_${suffix} === null) _scrml_if_mount_${suffix}();`);
          reactiveRewire.push(`          } else {`);
          reactiveRewire.push(`            if (_scrml_mr_${suffix} !== null) _scrml_if_unmount_${suffix}();`);
          reactiveRewire.push(`          }`);
          // S462 round 7 (R7-1): a render-gate effect — runs before user effects of a write.
          reactiveRewire.push(`        }, true);`);
          const drainExit = exitClass ? ` _scrml_if_endexit_${suffix}();` : "";
          reactiveRewire.push(`        if (typeof _scrml_region_track === "function") _scrml_region_track(_scrml_ifa_${suffix}, function() { _scrml_if_unmount_${suffix}();${drainExit} _scrml_ifd_${suffix}(); });`);
          reactiveRewire.push(`      }`);
          reactiveRewire.push(`    }`);
        }
        continue;
      }

      // S105 B1 — reactive Boolean HTML attribute (disabled/readonly/required).
      // Wire `_scrml_effect` that toggles attribute presence based on truthy
      // evaluation of the bound expression. Closes §41.14 formFor follow-on
      // (`disabled=!@form.isValid` on default submit button) and unlocks
      // general adopter use of `<input disabled=${@busy}>`, etc.
      if (binding.isReactiveBoolAttr && binding.boolAttrName) {
        const attrName = binding.boolAttrName;
        const dataAttr = `data-scrml-bind-bool-${attrName}`;
        if (binding.condExpr) {
          // Bug 61 — thread synthCellKeys so `disabled=!@form.isValid` (the
          // §41.14 default submit-button gate) routes `@form.isValid` to the
          // dotted synth cell instead of member access on the compound value
          // (`undefined` → `!undefined` → `true` → button stuck disabled).
          // derivedNames threaded alongside for parity (a derived cell read in
          // the same condition resolves via _scrml_derived_get).
          //
          // g-request-is-some-in-value-bool-class-attr — `disabled=<#r>.data is
          // some` (a `<request>`-ref member as a Boolean-attr predicate) arrives
          // with `condExprNode` an ESCAPE-HATCH (shouldSkipExprParse skips the
          // `<#`-leading expr), so re-parse it (via the shared substrate) and
          // thread `requestIds` so the ref routes to `_scrml_request_<r>` instead
          // of mis-routing to the §36 input-state registry + mangling the `is`
          // LHS. Mirrors the S312 `if=`-attr fix; scoped to `<#`-bearing raws.
          const condNode = reparseRequestRefEscapeHatch(binding.condExprNode, binding.condExpr, "<bool-attr-request-ref>", requestIds, /* gateToRegisteredRequests */ true);
          const compiled = emitExprField(condNode, binding.condExpr, { mode: "client", derivedNames: ctx.derivedNames, synthCellKeys: ctx.synthCellKeys, requestIds });
          const conditionCode = `(${compiled})`;
          const toggle = `if (${conditionCode}) { ${armEl()}.setAttribute(${JSON.stringify(attrName)}, ""); } else { ${armEl()}.removeAttribute(${JSON.stringify(attrName)}); }`;
          // Rebindable (findings #1/#2): re-binds the boolean-attr toggle scoped to
          // a swapped region; the effect is region-tracked for teardown.
          pushRebindableSel(`[${dataAttr}="${placeholderId}"]`, [
            toggle,
            ...regionEffectLines(toggle),
          ]);
        }
        continue;
      }

      // i81 — reactive VALUE attribute (class, style, title, data-…, id, alt).
      // Wire an `_scrml_effect` that SETS the attribute to the stringified value.
      // Counterpart to the bool-attr block above, deliberately a DIFFERENT
      // lowering: bool toggles presence on TRUTHINESS, value sets a string and
      // is removed only on ABSENCE.
      //
      // Semantics per SPEC §42.1.1 + §42.9 (NOT truthiness — this distinction is
      // the whole point):
      //   `not` → JS `null` (§42.9) → removeAttribute
      //   `""` / `0` / `false` / `[]` → DEFINED values (§42.1.1) → setAttribute
      // §42.1.1 states that treating `""`/`0`/`false`/`[]` as absence is a
      // SEMANTIC ERROR, so a truthiness test here would be spec-violating: it
      // would drop `class=""`, `data-count=(0)` and `data-open=(false)`.
      // The absence test is the SPEC's own `is not` lowering — `=== null ||
      // === undefined` — matching BOTH, per §42.9, because foreign code (`^{}`,
      // `?{}` SQL, server fns) may produce either.
      if (binding.isReactiveValueAttr && binding.valueAttrName) {
        // `attrName` is the ORIGINAL name and is what the DOM write uses (SVG
        // needs `viewBox`/`xlink:href` verbatim). The SELECTOR must use the
        // CSS-safe `valueAttrKey` instead — an unescaped `:` in an attribute
        // selector is invalid CSS and throws at module init, taking every
        // binding on the page down with it. Fall back to the name only for
        // bindings that predate valueAttrKey (names with no unsafe chars).
        // `attrName` is the ORIGINAL name and is what the DOM write uses (SVG
        // needs `viewBox`/`xml:lang` verbatim). The SELECTOR must use the
        // CSS-safe `valueAttrKey` — an unescaped `:` in an attribute selector is
        // invalid CSS and throws at module init, taking every binding on the page
        // down with it. S239 finding 9: `valueAttrKey` is ALWAYS stamped by
        // emit-html (the single derivation point), so there is no `??` fallback
        // re-deriving the regex here — a second copy could silently diverge from
        // the key baked into the markup and never match.
        const attrName = binding.valueAttrName;
        const dataAttr = `data-scrml-bind-attr-${binding.valueAttrKey}`;
        if (binding.expr) {
          // synthCellKeys/derivedNames threaded exactly as the bool path does, so
          // `class=(@form.isValid ? "ok" : "bad")` routes dotted reads to the
          // synth cell rather than member-accessing the compound value.
          //
          // g-request-is-some-in-value-bool-class-attr — `class=<#r>.data is some
          // ? …` / `value=<#r>.data is some` (a `<request>`-ref member as a VALUE-
          // attr expression) arrives with `exprNode` an ESCAPE-HATCH; re-parse it
          // (shared substrate) and thread `requestIds` so the ref routes to
          // `_scrml_request_<r>` (§6.7.7) instead of mis-routing to the §36 input-
          // state registry + mangling the `is` LHS. Mirrors the S312 `if=`-attr
          // fix; scoped to `<#`-bearing raws so other value attrs are unchanged.
          const valNode = reparseRequestRefEscapeHatch(binding.exprNode, binding.expr, "<value-attr-request-ref>", requestIds, /* gateToRegisteredRequests */ true);
          const compiled = emitExprField(valNode, binding.expr, { mode: "client", derivedNames: ctx.derivedNames, synthCellKeys: ctx.synthCellKeys, requestIds });
          const apply = emitValueAttrApply(
            compiled,
            attrName,
            binding.valueAttrIsFormValue === true,
            armEl(),
            binding.valueAttrUrlGuard === true,
            binding.valueAttrUrlGuardTarget ?? null,
            binding.valueAttrWriteGuard ?? null,
          );
          // Rebindable — re-binds the attr effect scoped to a swapped region and
          // is region-tracked for teardown (same contract as the bool path).
          pushRebindableSel(`[${dataAttr}="${placeholderId}"]`, [
            apply,
            ...regionEffectLines(apply),
          ]);
        }
        continue;
      }

      // Visibility toggle (show=) — §17.2 display-toggle codegen, with optional
      // transition:fade/slide/fly, in:fade, out:slide directives.
      //
      // Phase 1 (2026-04-29) routed BOTH `if=` and `show=` here. Phase 2 finished
      // at S301: `isConditionalDisplay` (`if=`) now goes to the §17.1 mount/unmount
      // controller above in every case, so this block is `show=`'s. The
      // `isConditionalDisplay` limb is retained ONLY for the residual `if=` shapes
      // the mount gate declines — a CAPITAL-initial component tag, whose mount
      // lifecycle its own emission path owns. Do NOT re-widen it: `show=` hides,
      // `if=` removes (§17.2, SPEC.md:11195), and that is the whole distinction.
      if (binding.isConditionalDisplay || binding.isVisibilityToggle) {
        const hasTransition = binding.transitionEnter || binding.transitionExit;
        const dataAttr = binding.isVisibilityToggle ? "data-scrml-bind-show" : "data-scrml-bind-if";

        // Build the condition expression string used for evaluation
        let conditionCode: string | undefined;
        let subscribeVars: string[] | undefined; // array of var names

        // FIX(IS-VARIANT-ATTR): The previous condition required `refs.length > 0` to
        // activate the condExpr path. This caused `is .Variant` expressions (which have
        // no @-prefixed reactive refs) to silently fall through, producing no output.
        // condExpr is valid even when refs is empty — emit the condition unconditionally.
        const _ddCond = computeDisplayToggleCondition(binding);
        if (_ddCond) {
          conditionCode = _ddCond.conditionCode;
          subscribeVars = _ddCond.subscribeVars;
        }

        // Rebindable (findings #1/#2): the if=/show= display toggle re-binds
        // scoped to a swapped region so it RE-EVALUATES against the new node, and
        // its region-tracked effect tears down on the next nav.
        if (conditionCode && subscribeVars !== undefined) {
          const dtBody: string[] = [];
          if (!hasTransition) {
            // No transition — simple display toggle (original behavior)
            dtBody.push(`${armEl()}.style.display = ${conditionCode} ? "" : "none";`);
            dtBody.push(...regionEffectLines(`${armEl()}.style.display = ${conditionCode} ? "" : "none";`));
          } else {
            // Transition-aware display toggle
            const enterClass = binding.transitionEnter ? `"scrml-enter-${binding.transitionEnter}"` : null;
            const exitClass = binding.transitionExit ? `"scrml-exit-${binding.transitionExit}"` : null;
            const fnName = `_scrml_transition_${placeholderId.replace(/[^a-zA-Z0-9_]/g, "_")}`;

            // Initial state — no animation on first render
            dtBody.push(`${armEl()}.style.display = ${conditionCode} ? "" : "none";`);
            dtBody.push(`function ${fnName}() {`);
            dtBody.push(`  const _scrml_show = ${conditionCode};`);
            dtBody.push(`  if (_scrml_show) {`);
            if (enterClass) {
              dtBody.push(`    ${armEl()}.style.display = "";`);
              dtBody.push(`    ${armEl()}.classList.add(${enterClass});`);
              dtBody.push(`    ${armEl()}.addEventListener("animationend", function _scrml_ae() { ${armEl()}.classList.remove(${enterClass}); ${armEl()}.removeEventListener("animationend", _scrml_ae); }, { once: true });`);
            } else {
              dtBody.push(`    ${armEl()}.style.display = "";`);
            }
            dtBody.push(`  } else {`);
            if (exitClass) {
              dtBody.push(`    ${armEl()}.classList.add(${exitClass});`);
              dtBody.push(`    ${armEl()}.addEventListener("animationend", function _scrml_ae() { ${armEl()}.classList.remove(${exitClass}); ${armEl()}.style.display = "none"; ${armEl()}.removeEventListener("animationend", _scrml_ae); }, { once: true });`);
            } else {
              dtBody.push(`    ${armEl()}.style.display = "none";`);
            }
            dtBody.push(`  }`);
            dtBody.push(`}`);
            dtBody.push(`const _scrml_disp = _scrml_effect(${fnName});`);
            dtBody.push(`_scrml_region_track(${armEl()}, _scrml_disp);`);
          }
          pushRebindableSel(`[${dataAttr}="${placeholderId}"]`, dtBody);
        }
        continue;
      }

      // Extract all @var references from the expression.
      //
      // Phase 4: prefer reactiveRefs (pre-annotated by emit-html.js using the
      // string-literal-aware extractReactiveDeps). Fall back to inline regex scan
      // for backward compatibility with bindings created without annotation.
      let varRefs: string[];
      if (binding.reactiveRefs !== undefined && binding.reactiveRefs !== null) {
        // Use pre-annotated deps — string-literal-aware, filtered to known reactive vars
        varRefs = Array.from(binding.reactiveRefs);
      } else {
        // Fallback: regex scan of the raw expression string
        // This path handles bindings created without reactiveRefs annotation.
        varRefs = [];
        const varRefRegex = /@([A-Za-z_$][A-Za-z0-9_$]*)/g;
        let match;
        while ((match = varRefRegex.exec(expr)) !== null) {
          varRefs.push(match[1]);
        }
      }

      // ---------------------------------------------------------------------
      // errorBoundary (SPEC §19.6 + §19.6.8) — markup-context error catch.
      //
      // A `${...}` interpolation inside an `<errorBoundary>` subtree gets a
      // catch wrapper instead of a bare textContent write. Two paths fire here:
      //
      //   1. TYPED `!`-error (§19.6.3, PRIMARY) — the expr value is the scrml
      //      error envelope `{ __scrml_error, type, variant, data }`. Dispatch
      //      on `.variant`: the variant's own `renders` markup wins, else the
      //      boundary's `fallback=`, else (neither) re-propagate (§19.6.8 B3).
      //
      //   2. HOST-JS BACKSTOP (§19.6.8, C-hybrid) — the render is wrapped in a
      //      host-JS try/catch so a NON-`!` throw degrades to `fallback=` +
      //      loud log. Compiler-emitted host-JS — NOT scrml source try/catch
      //      (§19.9.8 unaffected). No silent swallow (§19.6.8 B5): logs loudly,
      //      and re-throws when there is no fallback so an enclosing boundary's
      //      backstop catches it (inner-catches-first, §19.6.4).
      //
      // Reactive deps (if any) re-run the same render under `_scrml_effect` so
      // a later reactive change re-evaluates the catch + dispatch.
      // ---------------------------------------------------------------------
      if (binding.boundaryId) {
        // S468 (§19.6.6) — the render function below IS this boundary's catch: a
        // render-time `!` call in the expression lowers to
        // `_scrml_error_boundary_check(call)`, whose raise lands in the catch.
        const checksBefore = boundaryChecksEmittedCount();
        const rewrittenExpr = withBoundaryCatchSite(() =>
          emitExprField(binding.exprNode, expr, { mode: "client", derivedNames: ctx.derivedNames, synthCellKeys: ctx.synthCellKeys }));
        let ebExpr = rewrittenExpr;
        if (encodingCtx && encodingCtx.enabled) {
          for (const ref of varRefs) {
            const encoded = encodingCtx.encode(ref);
            if (encoded !== ref) {
              ebExpr = ebExpr.split(`_scrml_reactive_get("${ref}")`).join(`_scrml_reactive_get(${JSON.stringify(encoded)})`);
            }
          }
        }
        const bId = JSON.stringify(binding.boundaryId);
        const fallbackExpr = binding.boundaryFallbackExpr ?? '""';
        const hasFallback = binding.boundaryHasFallback === true;
        const variantRenders = binding.boundaryVariantRenders ?? {};
        const isAsync = exprUsesServerFn(expr, serverFnNames);
        const renderFn = `_scrml_eb_render_${placeholderId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
        // S468 — does the expression raise a typed failure (it lowered a boundary check)?
        const raisesTyped = boundaryChecksEmittedCount() !== checksBefore;
        const hi = raisesTyped ? "  " : ""; // the host-throw arm sits one level deeper when it does
        // S468 fix round 1 (F2) — a check the lowering put inside a function called
        // later (not on the spot) would raise outside this render's catch: refuse.
        if (raisesTyped && deferredBoundaryChecks(ebExpr, true) !== 0) {
          recordRefusedLowering(new CGError(
            "E-ERROR-002",
            "E-ERROR-002: a failable call made inside an '<errorBoundary>' is evaluated later than the render, " +
            "outside the boundary's catch, so the boundary cannot handle it. Handle it in place with '!{}' or 'match'.",
            (binding.exprNode as { span?: object } | undefined)?.span ?? {},
          ), binding as object);
        }

        const inTpl = binding.insideMountTemplate === true;
        const blk: string[] = [];
        blk.push(`  {`);
        blk.push(`    const _scrml_el = _scrml_g.document.querySelector('[data-scrml-logic="${placeholderId}"]');`);
        blk.push(`    if (_scrml_el) {`);
        blk.push(`      ${isAsync ? "async " : ""}function ${renderFn}() {`);
        blk.push(`        let _scrml_eb_result;`);
        blk.push(`        try {`);
        blk.push(`          _scrml_eb_result = ${isAsync ? "await " : ""}(${ebExpr});`);
        blk.push(`        } catch (_eb_err) {`);
        // S468 (§19.6.6) — a `!` call that failed raised its error at the call
        // (`_scrml_error_boundary_check`): take the TYPED dispatch below (renders,
        // else fallback). Anything else is a host throw — the §19.6.8 backstop.
        // An expression with no such call keeps the host-throw arm alone.
        if (raisesTyped) {
          blk.push(`          _scrml_eb_result = _scrml_error_boundary_failure(_eb_err);`);
          blk.push(`          if (!_scrml_eb_result) {`);
        }
        blk.push(`          ${hi}_scrml_error_boundary_log(${bId}, _eb_err);`);
        if (hasFallback) {
          blk.push(`          ${hi}_scrml_el.innerHTML = (${fallbackExpr});`);
          blk.push(`          ${hi}return;`);
        } else if (isAsync) {
          // S454 (bryan: "a yes, b yes, root fix"; folds in
          // g-errorboundary-async-render-rejection-unobserved-s453) — an ASYNC
          // render's re-throw can reach no enclosing boundary: the render runs
          // detached, so a throw here only rejected a promise nobody observed
          // (a bare host `unhandledrejection`). The log on the line above IS
          // the propagation to the host (§19.6.8 B3/B5), so return. Any OTHER
          // rejection of this render is logged by the `.catch` arm at its call
          // sites below — each error is logged exactly once. The sync path
          // keeps its re-throw, byte-identical.
          blk.push(`          ${hi}return; // §19.6.8 B3 — async render: no enclosing catch can observe a re-throw; logged above`);
        } else {
          blk.push(`          ${hi}throw _eb_err; // §19.6.8 B3 — no fallback; propagate to enclosing boundary/host`);
        }
        if (raisesTyped) blk.push(`          }`);
        blk.push(`        }`);
        // Typed !-error dispatch (§19.6.3).
        blk.push(`        if (_scrml_eb_result && typeof _scrml_eb_result === "object" && _scrml_eb_result.__scrml_error) {`);
        blk.push(`          _scrml_error_boundary_log(${bId}, _scrml_eb_result);`);
        const variantNames = Object.keys(variantRenders);
        if (variantNames.length > 0) {
          blk.push(`          switch (_scrml_eb_result.variant) {`);
          for (const vName of variantNames) {
            blk.push(`            case ${JSON.stringify(vName)}: _scrml_el.innerHTML = (${variantRenders[vName]}); return;`);
          }
          blk.push(`          }`);
        }
        if (hasFallback) {
          blk.push(`          _scrml_el.innerHTML = (${fallbackExpr}); // boundary fallback (§19.6.5)`);
          blk.push(`          return;`);
        } else if (isAsync) {
          // S454 — as the host-throw arm above: logged on the previous line;
          // an async render's re-throw reaches no enclosing boundary.
          blk.push(`          return; // §19.6.8 B3 — async render: no enclosing catch can observe a re-throw; logged above`);
        } else {
          blk.push(`          throw _scrml_error_boundary_uncaught(_scrml_eb_result); // §19.6.8 B3 — no renders/fallback; propagate`);
        }
        blk.push(`        }`);
        // Success — plain text render.
        blk.push(`        _scrml_el.textContent = _scrml_eb_result;`);
        blk.push(`      }`);
        // Initial render; a reactive re-run wraps the same call in an effect.
        // S454 — an ASYNC render returns a promise; observe it so a rejection
        // the body did not already log (a throw from a variant's `renders`
        // markup or the DOM write after the catch) reaches the logging surface
        // instead of escaping as an unhandled rejection. An async function
        // always returns a native Promise, so `.catch` cannot throw here.
        const renderCall = isAsync
          ? `${renderFn}().catch(function(_eb_err) { _scrml_error_boundary_log(${bId}, _eb_err); })`
          : `${renderFn}()`;
        blk.push(`      ${renderCall};`);
        if (varRefs.length > 0) {
          blk.push(`      ${anchorTrack(`_scrml_effect(function() { ${renderCall}; })`, inTpl)};`);
        }
        blk.push(`    }`);
        blk.push(`  }`);
        pushAnchorBlock(blk, inTpl);
        continue;
      }

      // GITI-005: `${serverFn()}` in markup needs async wiring — the call
      // returns a Promise; without await, textContent becomes "[object
      // Promise]" and the reactive-refs path below never fires (expression
      // has no @-refs). Emit an IIFE that awaits the rewritten expression
      // and assigns the resolved value. This is a one-shot render (no
      // reactivity on the fetch result); a future arc will add fine-grained
      // reactivity for server-fn returns.
      if (varRefs.length === 0 && exprUsesServerFn(expr, serverFnNames)) {
        const rewrittenExpr = emitExprField(binding.exprNode, expr, { mode: "client", derivedNames: ctx.derivedNames, synthCellKeys: ctx.synthCellKeys });

        pushAnchorBlock([
          `  {`,
          `    const _scrml_el = _scrml_g.document.querySelector('[data-scrml-logic="${placeholderId}"]');`,
          `    if (_scrml_el) {`,
          `      (async () => { try { _scrml_el.textContent = await (${rewrittenExpr}); } catch (_e) { _scrml_el.textContent = ""; } })();`,
          `    }`,
          `  }`,
        ], binding.insideMountTemplate === true);
        continue;
      }

      // §6.7.7 — a `${<#id>.data}` request-state interpolation has NO `@var` dep
      // but IS reactive (the `_scrml_request_<id>` deep-reactive Proxy auto-tracks
      // the read inside `_scrml_effect`). `binding.hasRequestRef` forces this
      // effect-wrapped path; `requestIds` (in engineExprCtxExtras) routes the
      // `<#id>` ref to `_scrml_request_<id>` instead of the §36 input-state registry.
      if (varRefs.length > 0 || binding.hasRequestRef) {
        const _exprCtxNoAsync = { mode: "client" as const, derivedNames: ctx.derivedNames, synthCellKeys: ctx.synthCellKeys, ...engineExprCtxExtras };
        let rewrittenExpr = emitExprField(binding.exprNode, expr, { ..._exprCtxNoAsync, clientAsyncFnNames });
        // g-crossmodule-async-in-markup-position-not-awaited (S317) — did threading
        // the peer-await set inject an `await`? Decide by DIFFING the emit with vs
        // without the set, NOT by a `NAME(` textual predicate. The predicate misses
        // a client-async fn passed as a bare combinator callback
        // (`@items.map(fetchStatus)` → emit-expr lowers to `await _scrml_mapAsync(...)`),
        // which would strand an UNWRAPPED `await` in the sync effect → SyntaxError,
        // killing the whole bundle. The diff is exact: it is true IFF the client-async
        // lowering actually emitted an await that now needs an async context.
        const usesClientAsync = clientAsyncFnNames.size > 0 &&
          rewrittenExpr !== emitExprField(binding.exprNode, expr, _exprCtxNoAsync);

        // When encoding is active, replace _scrml_reactive_get("name") with encoded names
        if (encodingCtx && encodingCtx.enabled) {
          for (const ref of varRefs) {
            const encoded = encodingCtx.encode(ref);
            if (encoded !== ref) {
              rewrittenExpr = rewrittenExpr.split(`_scrml_reactive_get("${ref}")`).join(`_scrml_reactive_get(${JSON.stringify(encoded)})`);
            }
          }
        }

        // If the reactive expression ALSO contains a server fn, wrap in async
        // so the Promise is awaited (mixed case: @var + serverFn()). The effect
        // re-runs on @var change; each re-run re-fires the server call. Takes
        // precedence over usesClientAsync (server fns need the OUTER await; a
        // client-async call already carries its own inner await).
        const needsAsync = exprUsesServerFn(expr, serverFnNames);

        // ss20 item-1 — when this interpolation sits inside an `if=` display-
        // toggle subtree, gate the effect on the SAME guard predicate the toggle
        // uses (computed via the shared helper → lockstep). The guarded cell may
        // be absent while the toggle hides the element; reading `.field` would
        // crash on mount. The guard reads its own reactive cell INSIDE the
        // effect, so a false→true flip re-runs the effect (deps are re-tracked
        // each run) and renders the real values. `show=` is never stamped, so it
        // keeps running its inner effects.
        // ss21 item-3 — if-chain branches (if=/else-if=/else, the separate node
        // kind whose if= attr is stripped before this generic interpolation
        // walk) carry `ifGuard.chainGuard` instead of the single-`if=` fields.
        // Their gate is the branch's VISIBILITY predicate, byte-identical to the
        // chain controller's `_next === branchId` (priors-false AND own-true;
        // else = all-priors-false) — lockstep with the per-branch display
        // toggle. Single-`if=` (ss20) keeps the computeDisplayToggleCondition
        // path; `show=` is never stamped, so it stays ungated.
        let _guardCond: string | null = null;
        if (binding.ifGuard?.chainGuard) {
          _guardCond = computeChainGuardCondition(binding.ifGuard.chainGuard);
        } else if (binding.ifGuard) {
          const _ifgCond = computeDisplayToggleCondition(binding.ifGuard);
          _guardCond = _ifgCond ? _ifgCond.conditionCode : null;
        }
        // Rebindable (finding #1): emitted inline (boot) AND into the soft-nav
        // rehydrator (scoped to the swapped region) via pushRebindableDisplay.
        // The display effect is region-tracked (_scrml_region_track) so a nav
        // away tears it down (finding #2).
        const dispBody: string[] = [];
        if (needsAsync) {
          const asyncRun = `(async () => { try { _scrml_el.textContent = await (${rewrittenExpr}); } catch (_e) { _scrml_el.textContent = ""; } })();`;
          if (_guardCond) {
            dispBody.push(`if (${_guardCond}) { ${asyncRun} }`);
            dispBody.push(...regionEffectLines(`if (!(${_guardCond})) return; ${asyncRun}`));
          } else {
            dispBody.push(asyncRun);
            dispBody.push(...regionEffectLines(`${asyncRun}`));
          }
        } else if (usesClientAsync) {
          // Client-async: rewrittenExpr already carries the inner await; run the
          // node-aware render inside an async IIFE (no OUTER await → no `await
          // await`). The outer sync effect still tracks @-deps and re-invokes the
          // IIFE on change, re-firing the async call.
          const asyncRun = `(async () => { try { _scrml_render_value(_scrml_el, ${rewrittenExpr}); } catch (_e) { _scrml_el.textContent = ""; } })();`;
          if (_guardCond) {
            dispBody.push(`if (${_guardCond}) { ${asyncRun} }`);
            dispBody.push(...regionEffectLines(`if (!(${_guardCond})) return; ${asyncRun}`));
          } else {
            dispBody.push(asyncRun);
            dispBody.push(...regionEffectLines(`${asyncRun}`));
          }
        } else {
          // markup-as-value (§1.4/§7.4 Pillar 1): node-aware display. A markup-
          // typed value is a DOM node → render it into el; a string/primitive
          // keeps the byte-identical textContent path. _scrml_render_value
          // (core chunk) dispatches on `instanceof Node` at runtime.
          if (_guardCond) {
            dispBody.push(`if (${_guardCond}) { _scrml_render_value(_scrml_el, ${rewrittenExpr}); }`);
            dispBody.push(...regionEffectLines(`if (!(${_guardCond})) return; _scrml_render_value(_scrml_el, ${rewrittenExpr});`));
          } else {
            dispBody.push(`_scrml_render_value(_scrml_el, ${rewrittenExpr});`);
            dispBody.push(...regionEffectLines(`_scrml_render_value(_scrml_el, ${rewrittenExpr});`));
          }
        }
        pushRebindableDisplay(placeholderId, dispBody);
      } else if (binding.kind == null && typeof expr === "string" && expr.trim() !== "") {
        // Bug 5 Phase 1 (S107, 2026-05-19) — non-reactive non-server-fn
        // default-kind interpolation gets a one-shot textContent write at
        // DOMContentLoaded.
        //
        // Pre-S107: this branch was missing — `${VERSION}` / `${"literal"}`
        // all fell through, leaving the placeholder span empty + the
        // markup-as-value pillar L1 silently misfiring on its simplest shape.
        //
        // No `_scrml_effect` subscription (no reactive deps to track).
        // Server-fn case already handled at the earlier
        // `if (varRefs.length === 0 && exprUsesServerFn(...))` branch above.
        //
        // Kind-guard: this OUTER for-loop iterates ALL logicBindings — not
        // just default reactive-text. Chain branches (kind: "if-chain-*"),
        // errors-element, transitions, etc. each have their own dedicated
        // emission path in this function. They MAY fall through to here when
        // their own early-continue paths don't fire AND they don't have
        // @-refs / server-fns. Restricting to `binding.kind == null` keeps
        // the new wiring scoped to the default reactive-text shape (the only
        // shape that has the {placeholderId, expr, exprNode, reactiveRefs}
        // contract emitExprField expects).
        //
        // Phase 1 scope-out (deferred to Phase 2): tilde-keyword bodies +
        // multi-bare-expr placeholder dedup. The `~` rewriter at
        // emit-reactive-wiring.ts:372 hoists tilde vars to file-scope, but
        // the binding's stored `expr` is still raw `~`; emitExprField has no
        // tilde-context here, so emitting `el.textContent = ~;` would produce
        // invalid JS (bitwise-NOT with no operand). Skip wiring when `~`
        // appears as a standalone token. Phase 2 will thread tilde context
        // properly. Multi-bare-expr bodies (e.g. `${ "a"; "b" }`) currently
        // register multiple bindings for the same placeholderId — also a
        // pre-existing structural issue inherited from the reactive path;
        // Phase 2 dedup will close it. Until then, multi-emit-to-same-
        // placeholder is wasteful but valid JS, so Phase 1 tolerates it.
        const standaloneTildeRegex = /(^|[\s,(;{=])~(?=\s|$|[,;)}\]])/;
        if (standaloneTildeRegex.test(expr)) continue;

        const _oneShotCtxNoAsync = { mode: "client" as const, derivedNames: ctx.derivedNames, synthCellKeys: ctx.synthCellKeys };
        const rewrittenExpr = emitExprField(binding.exprNode, expr, { ..._oneShotCtxNoAsync, clientAsyncFnNames });
        // markup-as-value (§1.4/§7.4 Pillar 1): node-aware one-shot display.
        // A markup-typed value renders into el; a string/primitive keeps the
        // byte-identical textContent path via _scrml_render_value (core chunk).
        // Static one-shot (no effect) — inline only; a swapped region gets this
        // value server-rendered in its SSR HTML (rebind=false).
        // g-crossmodule-async-in-markup-position-not-awaited (S317) — a no-`@`-ref
        // interpolation calling a cross-module inferred-async CLIENT fn
        // (`${ fetchStatus("/x").status }` OR `${ [..].map(fetchStatus) }`):
        // rewrittenExpr carries an injected await, so run the render in an async
        // IIFE (no outer await → no `await await`). Decide by DIFFING the emit with
        // vs without the set (exact — a `NAME(` predicate misses the bare-callback
        // form and would strand an unwrapped `await` → SyntaxError).
        const oneShotUsesClientAsync = clientAsyncFnNames.size > 0 &&
          rewrittenExpr !== emitExprField(binding.exprNode, expr, _oneShotCtxNoAsync);
        const oneShotRender = oneShotUsesClientAsync
          ? `(async () => { try { _scrml_render_value(_scrml_el, ${rewrittenExpr}); } catch (_e) { _scrml_el.textContent = ""; } })();`
          : `_scrml_render_value(_scrml_el, ${rewrittenExpr});`;
        // g-call-expression-interpolation-in-if-chain-branch-renders-empty — a
        // STATIC (`binding.kind == null`, no-@ref, no-server-fn) one-shot is
        // normally document-scoped boot-only (rebind=false): a swapped region
        // gets it server-rendered in its SSR HTML. But content inside a
        // mount-deferred `<template>` (an `if=`/if-chain branch) is NOT in the
        // SSR'd initial DOM — it mounts client-side during `_scrml_nav_rewire`,
        // so a boot one-shot no-ops (`el` null) before the branch mounts and,
        // being rebind=false, never re-runs → the slot renders empty. Flip such
        // bindings to rebind=true so they land in `_scrml_nav_rewire` and re-run
        // scoped to the freshly-mounted subtree. SSR-body statics keep the flag
        // false → byte-identical rebind=false output.
        pushRebindableDisplay(placeholderId, [oneShotRender], binding.insideMountTemplate === true);
      }
    }
    armCapture = null;
  }

  // g-arm-directive-binding-reads-arm-name — hoist the arm-bound logic
  // factories to chunk scope, next to the arm handler factories: the wire fns
  // that call them run at module init for a row's arm (before the boot below).
  // Every binding emitArmWireFunction stamped MUST have produced its factory —
  // its wire fn calls it unconditionally — so a lowering branch that did not
  // route through the capturing sinks is a compiler bug, reported loudly here
  // rather than as a ReferenceError at the first arm entry.
  if (logicBindings && logicBindings.length > 0) {
    for (const b of logicBindings) {
      if (!Array.isArray(b.armParams) || typeof b.armLogicFactory !== "string") continue;
      if (!armLogicFactoryLines.includes(`function ${b.armLogicFactory}(${["_scrml_root", ...b.armParams].join(", ")}) {`)) {
        throw new Error(
          `emit-event-wiring: arm-bound logic binding ${String(b.placeholderId)} (${String(b.engineArm)}) produced no ` +
          `factory ${b.armLogicFactory} — its lowering did not reach an element-scoped sink.`,
        );
      }
    }
  }
  if (armLogicFactoryLines.length > 0) {
    const iifeAt = lines.indexOf("(function() {");
    lines.splice(iifeAt === -1 ? 0 : iifeAt, 0, ...armLogicFactoryLines);
  }

  // --- §17.1.1: if-chain wiring (Phase 2g per-branch mount/unmount + display dispatch) ---
  //
  // For each chain, the controller emits:
  //   - Per-branch state variables (mount-mode: root + scope handles; display-mode:
  //     wrapper element reference resolved via querySelector).
  //   - A function `_scrml_update_chain_<id>()` that picks the active branchId by
  //     evaluating positive branch conditions in source order, falls back to else
  //     if present, then dispatches mount/unmount or display-toggle per branch
  //     based on the compile-time `branchMode` field. Idempotent: if active
  //     hasn't changed, returns early.
  //   - Initial render call + _scrml_effect subscription for reactive updates.
  //
  // Reuses Phase 2c B1 helpers (_scrml_create_scope, _scrml_mount_template,
  // _scrml_unmount_scope) verbatim. No new runtime helpers.
  if (logicBindings && logicBindings.length > 0) {
    // Group chain branches by chainId.
    const chains = new Map<string, LogicBinding[]>();
    for (const binding of logicBindings) {
      if (binding.kind === "if-chain-branch" || binding.kind === "if-chain-else") {
        const chainId = binding.chainId!;
        if (!chains.has(chainId)) chains.set(chainId, []);
        chains.get(chainId)!.push(binding);
      }
    }

    for (const [chainId, chainBindings] of chains) {
      const chainSlug = chainId.replace(/[^a-zA-Z0-9_]/g, "_");
      const condBranches = chainBindings.filter((b) => b.kind === "if-chain-branch");
      const elseBranch = chainBindings.find((b) => b.kind === "if-chain-else");
      const allBranches: LogicBinding[] = [...condBranches];
      if (elseBranch) allBranches.push(elseBranch);

      // M1 Phase 3 (navigate-wave1b) — the if-chain is a STATEFUL controller;
      // emit it into `_scrml_nav_rewire(root)` (boot with `document`, RE-INVOKED
      // scoped to the swapped region on a soft nav). A PRESENCE gate skips the
      // whole controller when the chain is not in `root` (a shell chain during a
      // region rehydrate). Idempotent re-entry: the old controller's teardown
      // (unmount active mount branches + dispose the effect) is region-tracked +
      // drained before the swap, then this re-runs with fresh state against the
      // new region. Marker lookup + wrapper query are narrowed to `(root||document)`.
      reactiveRewire.push("");
      reactiveRewire.push(`    // if-chain: ${chainId}`);
      reactiveRewire.push(`    {`);
      reactiveRewire.push(`      var _scrml_chain_${chainSlug}_anchor = null;`);
      reactiveRewire.push(`      var _scrml_chain_${chainSlug}_present = false;`);

      // Per-branch state declarations + presence/anchor resolution (scoped).
      for (const branch of allBranches) {
        const branchSlug = (branch.branchId ?? "").replace(/[^a-zA-Z0-9_]/g, "_");
        if (branch.branchMode === "mount") {
          reactiveRewire.push(`      var _scrml_chain_${branchSlug}_marker = (typeof _scrml_find_if_marker === "function") ? _scrml_find_if_marker(${JSON.stringify(branch.markerId)}, (_scrml_root || _scrml_g.document)) : null;`);
          reactiveRewire.push(`      if (_scrml_chain_${branchSlug}_marker) { _scrml_chain_${chainSlug}_present = true; if (!_scrml_chain_${chainSlug}_anchor) _scrml_chain_${chainSlug}_anchor = _scrml_chain_${branchSlug}_marker.parentElement || null; }`);
          reactiveRewire.push(`      let _scrml_chain_${branchSlug}_root = null;`);
          reactiveRewire.push(`      let _scrml_chain_${branchSlug}_scope = null;`);
        } else {
          // display-mode: resolve wrapper at startup (the emit-html-emitted
          // `<div data-scrml-chain-branch="<branchId>">`), scoped to root.
          reactiveRewire.push(`      const _scrml_chain_${branchSlug}_wrapper = (_scrml_root || _scrml_g.document).querySelector('[data-scrml-chain-branch="${branch.branchId}"]');`);
          reactiveRewire.push(`      if (_scrml_chain_${branchSlug}_wrapper) { _scrml_chain_${chainSlug}_present = true; if (!_scrml_chain_${chainSlug}_anchor) _scrml_chain_${chainSlug}_anchor = _scrml_chain_${branchSlug}_wrapper; }`);
        }
      }

      reactiveRewire.push(`      if (_scrml_chain_${chainSlug}_present) {`);
      reactiveRewire.push(`        let _scrml_chain_${chainSlug}_active = null;`);
      reactiveRewire.push(`        function _scrml_update_chain_${chainSlug}() {`);
      reactiveRewire.push(`          let _scrml_next = null;`);

      // Condition cascade — same as pre-Phase-2g shape.
      //
      // Lower each branch condition through the variant-aware ExprNode emitter
      // (`emitExprField`), NOT the raw-string `rewriteReactiveRefs` shortcut.
      // The shortcut leaves variant literals (`.Home`, `Step::Info`) + `==`/`!=`
      // RAW, which emits invalid JS for `else-if=(@step == Step::Info)` (the
      // gate's E-CODEGEN-INVALID-LOGIC). `emitExprField` lowers `.Variant` to its
      // string tag and `==`/`!=` to `_scrml_structural_eq(...)`, matching the
      // mount-toggle path at line ~804 above. Parse failures fall back to the
      // prior raw-string rewrite (regression-preserving).
      for (const branch of condBranches) {
        // ss21 item-3 — lowered via the shared computeChainBranchCondition
        // helper (extracted above). Identical `.Variant`/`==`/call-ref handling
        // as before; sharing the helper keeps this `_next` cascade byte-
        // identical to the descendant-effect visibility gate (lockstep).
        const condCode = computeChainBranchCondition(branch.condition) ?? "true";
        reactiveRewire.push(`          if (_scrml_next === null && (${condCode})) _scrml_next = "${branch.branchId}";`);
      }
      if (elseBranch) {
        reactiveRewire.push(`          if (_scrml_next === null) _scrml_next = "${elseBranch.branchId}";`);
      }

      // Idempotency guard.
      reactiveRewire.push(`          if (_scrml_next === _scrml_chain_${chainSlug}_active) return;`);

      // Deactivate previous active branch (if any).
      reactiveRewire.push(`          if (_scrml_chain_${chainSlug}_active !== null) {`);
      reactiveRewire.push(`            switch (_scrml_chain_${chainSlug}_active) {`);
      for (const branch of allBranches) {
        const branchSlug = (branch.branchId ?? "").replace(/[^a-zA-Z0-9_]/g, "_");
        reactiveRewire.push(`              case ${JSON.stringify(branch.branchId)}:`);
        if (branch.branchMode === "mount") {
          reactiveRewire.push(`                if (_scrml_chain_${branchSlug}_root !== null) {`);
          reactiveRewire.push(`                  _scrml_unmount_scope(_scrml_chain_${branchSlug}_root, _scrml_chain_${branchSlug}_scope);`);
          reactiveRewire.push(`                  _scrml_chain_${branchSlug}_root = null;`);
          reactiveRewire.push(`                  _scrml_chain_${branchSlug}_scope = null;`);
          reactiveRewire.push(`                }`);
        } else {
          reactiveRewire.push(`                if (_scrml_chain_${branchSlug}_wrapper) _scrml_chain_${branchSlug}_wrapper.style.display = "none";`);
        }
        reactiveRewire.push(`                break;`);
      }
      reactiveRewire.push(`            }`);
      reactiveRewire.push(`          }`);

      // Activate next branch.
      reactiveRewire.push(`          switch (_scrml_next) {`);
      for (const branch of allBranches) {
        const branchSlug = (branch.branchId ?? "").replace(/[^a-zA-Z0-9_]/g, "_");
        reactiveRewire.push(`            case ${JSON.stringify(branch.branchId)}:`);
        if (branch.branchMode === "mount") {
          reactiveRewire.push(`              _scrml_chain_${branchSlug}_scope = _scrml_create_scope();`);
          reactiveRewire.push(`              _scrml_chain_${branchSlug}_root = _scrml_mount_template(${JSON.stringify(branch.markerId)}, ${JSON.stringify(branch.templateId)}, (_scrml_root || _scrml_g.document));`);
          // §17.1.1 Phase 2 — a chain branch may now carry wiring (events, `${…}`,
          // bind:, a nested if=, an `<each>`), so the branch needs the same
          // mount-time rebind + scoped teardown the standalone `if=` gets.
          reactiveRewire.push(`              if (_scrml_chain_${branchSlug}_root && typeof _scrml_mount_wire === "function") _scrml_mount_wire(_scrml_chain_${branchSlug}_root, _scrml_chain_${branchSlug}_scope, _scrml_if_rewire);`);
        } else {
          reactiveRewire.push(`              if (_scrml_chain_${branchSlug}_wrapper) _scrml_chain_${branchSlug}_wrapper.style.display = "";`);
        }
        reactiveRewire.push(`              break;`);
      }
      reactiveRewire.push(`          }`);

      reactiveRewire.push(`          _scrml_chain_${chainSlug}_active = _scrml_next;`);
      reactiveRewire.push(`        }`);

      // Initial render + region-tracked reactive effect.
      reactiveRewire.push(`        _scrml_update_chain_${chainSlug}();`);
      // S462 round 7 (R7-1): a render-gate effect — runs before user effects of a write.
      reactiveRewire.push(`        var _scrml_chain_${chainSlug}_disp = _scrml_effect(_scrml_update_chain_${chainSlug}, true);`);
      // Region teardown — unmount active mount branches + dispose the effect.
      reactiveRewire.push(`        if (typeof _scrml_region_track === "function") _scrml_region_track(_scrml_chain_${chainSlug}_anchor, function() {`);
      for (const branch of allBranches) {
        const branchSlug = (branch.branchId ?? "").replace(/[^a-zA-Z0-9_]/g, "_");
        if (branch.branchMode === "mount") {
          reactiveRewire.push(`          if (_scrml_chain_${branchSlug}_root !== null) { _scrml_unmount_scope(_scrml_chain_${branchSlug}_root, _scrml_chain_${branchSlug}_scope); _scrml_chain_${branchSlug}_root = null; _scrml_chain_${branchSlug}_scope = null; }`);
        }
      }
      reactiveRewire.push(`          _scrml_chain_${chainSlug}_disp();`);
      reactiveRewire.push(`        });`);
      reactiveRewire.push(`      }`);
      reactiveRewire.push(`    }`);
    }
  }

  // §20.8.2 step 3 — the element-scoped wiring function. `_scrml_nav_rewire(root)`
  // attaches this file's non-delegable handlers AND binds the reactive display
  // scoped to `root`. It is invoked ONCE at boot with `document` (wiring the whole
  // page), and REGISTERED as a soft-nav rehydrator so it re-runs scoped to the
  // swapped <outlet> subtree on each navigation (WITHOUT re-booting the shell) —
  // re-attaching handlers (finding #1) + re-binding display effects that
  // `_scrml_region_track` disposes on the next nav (finding #2). Delegable
  // click/submit listeners are wired inline above (boot-only, document-level) and
  // survive a swap on their own. Registration is guarded on
  // `_scrml_register_rehydrator` (the 'utilities' runtime chunk) so a page with no
  // navigate() call — chunk tree-shaken — simply never registers (boot wiring is
  // unaffected).
  if (nonDelegatedRewire.length > 0 || reactiveRewire.length > 0) {
    lines.push("");
    lines.push("  // --- element-scoped wiring (non-delegable handlers + reactive display); re-run on soft-nav ---");
    lines.push("  function _scrml_nav_rewire(_scrml_root) {");
    // §20.8.2 step 0 (defence in depth) — never wire a region of another build.
    lines.push(`    if (!${buildOwnsExpr("_scrml_root")}) return;`);
    for (const l of nonDelegatedRewire) lines.push(l);
    for (const l of reactiveRewire) lines.push(l);
    lines.push("  }");
    lines.push("  _scrml_nav_rewire(_scrml_g.document);");
    lines.push('  if (typeof _scrml_register_rehydrator === "function") _scrml_register_rehydrator(_scrml_nav_rewire);');
    // §17.1 — everything an `if=` subtree needs re-bound on mount. TWO root-scoped
    // wiring passes exist per file and a mount needs both: `_scrml_nav_rewire`
    // (non-delegable handlers, `${…}` display effects, reactive attrs, nested
    // conditional controllers) and `_scrml_bind_rewire` (ref= / bind: / class:,
    // emitted upstream by emit-bindings and NOT a soft-nav rehydrator). The
    // `typeof` guard covers a file with no bind directives at all.
    lines.push("  function _scrml_if_rewire(_scrml_root) {");
    lines.push("    _scrml_nav_rewire(_scrml_root);");
    lines.push('    if (typeof _scrml_bind_rewire === "function") _scrml_bind_rewire(_scrml_root);');
    lines.push("  }");
  }

  // Close `function _scrml_boot()` + the boot dispatch + the IIFE (navigate-wave1c
  // — see the opening comment). An injected route chunk (`_scrml_chunk_loading`)
  // boots now; an initial load defers to DOMContentLoaded (unchanged).
  //
  // `{ once: true }` (S345 gate-boot-listener-fix): DOMContentLoaded fires exactly
  // once per real document, so `once` is production-identical — it exists to
  // auto-remove the listener so a document that outlives the chunk (soft-nav'd
  // page, shared test document) cannot re-fire a stale boot whose selectors
  // resolve onto a LATER chunk's nodes (the S345 cross-file gate red).
  lines.push("}");
  lines.push('if (typeof _scrml_g.document === "undefined") { return; }');
  lines.push('if (typeof _scrml_chunk_loading !== "undefined" && _scrml_chunk_loading) {');
  lines.push("  _scrml_boot();");
  lines.push("} else {");
  lines.push('  _scrml_g.document.addEventListener("DOMContentLoaded", _scrml_boot, { once: true });');
  lines.push("}");
  lines.push("})();");

  return lines;
}
