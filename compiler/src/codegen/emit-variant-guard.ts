/* SPDX-License-Identifier: MIT
 * Phase A10 (S78, 2026-05-10) — Variant-guarded markup render helper.
 *
 * Per the SCOPE-AND-DECOMPOSITION.md §3.4 (Option C-prime, RATIFIED) and
 * PHASE-0-SURVEY §7.3 finalized signature.
 *
 * **What this is.** A factored helper that emits a *variant-guarded markup
 * render dispatcher* + per-arm render functions, given:
 *   - a `variantExprAccessor` that returns a JS expression evaluating the
 *     CURRENT variant (e.g. `_scrml_reactive_get("phase")` for an engine,
 *     or the rewritten `on=` expression for a future match-block-form);
 *   - an array of `arms`, each `{tag, payloadBindings, body}`, where `body`
 *     is the walkable AST subtree to render when the variant matches `tag`;
 *   - a `CompileContext` for `generateHtml` to populate the bindings registry.
 *
 * **What this is NOT.** This helper has NO knowledge of `<engine>` vs
 * `<match for=Type on=expr>`. It is variant-source-agnostic. The engine
 * consumer (`emit-engine.ts`) maps `engine-decl.engineMeta.stateChildren` →
 * `arms[]` and passes a `_scrml_reactive_get(varName)` accessor. A future
 * match-block-form consumer maps its own arm structure → `arms[]` and passes
 * the rewritten `on=` expression as accessor. Both feed THIS helper; THIS
 * helper has no idea which Tier called it. Consolidation is at the helper
 * level, not at the lowering level (per §3.4 / Pillar 5 honesty).
 *
 * **Tree-shake.** When ALL `arms[].body` are empty (after the structural-
 * element filter at the consumer's emission boundary), this helper returns
 * `{ dispatcherJs: "", renderFunctionsJs: "", mountElementHtml: "" }` so the
 * consumer can short-circuit and emit only the documented marker comment
 * (Q4 — retain mount-position marker as debug aid; zero runtime cost).
 *
 * **Re-wire on variant change (S78 follow-on, 2026-05-10).** Reactive
 * `${@cell}` interpolation inside arm bodies (and non-delegable event
 * handlers) is RE-WIRED across variant changes via per-arm wire functions.
 * The flow:
 *   1. Per arm, `emitArmRenderFunction` runs `generateHtml(arm.body, ctx)`
 *      inside a `pushArmContext("<varName>:<armTag>")` / `popArmContext()`
 *      pair. All logic + event bindings created in this scope are tagged
 *      with `binding.engineArm = "<varName>:<armTag>"`.
 *   2. `emit-event-wiring.ts` filters arm-tagged bindings out of its
 *      global DOMContentLoaded emission so they never bind a stale
 *      module-init `document.querySelector` handle.
 *   3. Per arm, this helper emits a `_<prefix>_<idPrefix>_wire_<tag>(_root)`
 *      function that queries within `_root`, sets up `el.textContent +
 *      _scrml_effect` for logic-bindings, attaches non-delegable event
 *      listeners, and returns a dispose function (closes over the
 *      collected `_scrml_effect` dispose handles + per-listener removers).
 *   4. The dispatcher saves the prior dispose, calls it before the
 *      `innerHTML` replace, then invokes the new arm's wire function and
 *      stores its dispose for the NEXT transition. Idempotent: re-rendering
 *      the same variant calls dispose-then-wire — no double subscription.
 *   5. A `DOMContentLoaded` block fires the dispatcher with the initial
 *      variant so the initial-arm body wires at module init (the
 *      subscribe-on-set semantic doesn't fire on initial subscribe; the
 *      DOMContentLoaded block bridges the gap).
 *
 * **In-scope reactive surfaces** (re-wired on variant change):
 *   - `${@cell}` interpolation (logic-bindings — the `<span data-scrml-logic>`
 *     placeholder + textContent + `_scrml_effect`)
 *   - Non-delegable event handlers (focus, blur, mouseenter, mouseleave,
 *     change, input, scroll, ...) emitted via `addEventListener` within
 *     the new arm's mount subtree.
 *   - `bind:value` / `bind:valueAsNumber` / `bind:checked` / `bind:selected` /
 *     `bind:files` / `bind:group` two-way binding (Family-A convergence HALF 1,
 *     2026-06-23) — lowered via the shared `emitBindDirectiveBody`
 *     (emit-bindings.ts) with a `_root`-rooted acquire + a `_disposers` effect
 *     sink. Fixes `g-bindvalue-wiring-dropped-in-match-arm` (HIGH) for BOTH
 *     `<match>` arm bodies and `<engine>` state-child bodies.
 *   - `show=`, `disabled=`/`readonly=`/`required=`, a value-form `${ if … }` and
 *     `<textarea>` content WHEN they read an arm name (a payload binding or an
 *     enclosing row name) — lowered by emit-event-wiring into a hoisted factory
 *     this helper calls per arm entry (g-arm-directive-binding-reads-arm-name).
 *     When they read no arm name they keep the module-scope wiring (unchanged).
 *
 * **Out-of-scope (post-MVP follow-on)** — these reactive surfaces inside
 * arm bodies share the same module-init binding pattern but are NOT
 * re-wired by this helper. They are documented limitations until the
 * follow-on dispatch:
 *   - `<errors of=...>` first-class element wiring
 *   - render-by-tag expansion (`<userName/>` → `bind:value`)
 *   - if-chain branches inside arm bodies
 *   - mount-toggle `if=` (clean-subtree path)
 *   - transitions (`transition:`, `in:`, `out:`)
 *   - `<timer>` / `<poll>` lifecycle elements
 *   - `<request>` server-fn wiring
 *   - `<keyboard>` / `<mouse>` / `<gamepad>` input-state elements
 *
 * Delegable events (click, submit, keydown, ...) work fine across variant
 * changes — delegated at document level, no per-element listeners to
 * lose on innerHTML replace.
 *
 * @see docs/changes/phase-a10-engine-state-child-body-render/SCOPE-AND-DECOMPOSITION.md
 * @see docs/changes/phase-a10-engine-state-child-body-render/PHASE-0-SURVEY.md
 */

import { guardDetachedListener } from "./detached-listener.ts";
import { lateEngineFacts } from "./utils.ts";
import type { CompileContext } from "./context.ts";
import { ENGINE_STATE_CHILD_RESERVED_ATTRS, STATE_CHILD_STRUCTURAL_TAGS } from "../engine-statechild-grammar.ts";
import { emitValueAttrApply, armHandlerFactoryName, armWalkerPropName, armLogicFactoryName } from "./emit-event-wiring.ts";
import { guardedAttrWrite, wrapUrlGuard } from "./url-attr-guard.ts";
import { colorActiveHandler, activeHandlerStatementListColor } from "./js-async-analysis.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * One arm of a variant-guarded render dispatch.
 *
 * - `tag` — the variant tag (e.g. `"Idle"`, `"Loading"`, `"Error"`).
 * - `payloadBindings` — names of payload bindings introduced by the arm
 *   opener (e.g. `["msg"]` for `<Error msg>`). Sourced from
 *   `EngineStateChildEntry.payloadBindings` if available; otherwise from
 *   bareword attrs on the matched markup node (excluding the well-known
 *   engine attrs `rule`, `history`, `internal:rule`, `effect`). Future
 *   match-block-form consumer will populate from its own opener parser.
 * - `body` — the walkable AST subtree to render. The consumer is
 *   responsible for filtering structural-element children
 *   (`<onTimeout>`, `<onTransition>`, `<onIdle>`, nested `<engine>`) at
 *   the emission boundary; this helper does NOT inspect tags inside `body`.
 */
export interface VariantArm {
  tag: string;
  /** Local identifier names introduced into the body's scope per payload
   *  binding (positional or named-form RHS). The wire-function and render-
   *  function take these as parameters in this order. */
  payloadBindings: string[];
  /** B1 (§51.0.B.1) — parallel array of variant payload FIELD names that
   *  the dispatcher uses to extract values from the runtime payload object
   *  (`_data[fieldName]`). When provided, the dispatcher emits
   *  `_data[fieldNames[i]]` instead of `_data[bindings[i]]` — required when
   *  the local binding name differs from the field name (e.g.,
   *  `<Done count>` on `Done(rows: int)` per SPEC §51.0.B.1 normative
   *  statements: positional binding by declaration order, not name).
   *
   *  When `undefined`, the dispatcher uses `payloadBindings[i]` as the
   *  field-lookup key (legacy behavior — assumes binding name = field name).
   *  Length MUST equal `payloadBindings.length` when provided. */
  payloadFieldNames?: string[];
  body: any[];
  /**
   * A5-7 Wave 2.4 (§51.0.Q.1, Bug #2) — optional JS snippet emitted into
   * the dispatcher branch immediately AFTER the wire-fn call and dispose
   * assignment. Used by engine consumer (emit-engine.ts) to inject inner-
   * engine initialization / history-restore logic for composite arms.
   *
   * Snippet contract:
   *   - Runs in scope where `_mount` is the arm's mount element, `_payload`
   *     is the payload positional array (or null), `_tag` is the variant tag.
   *   - May reference module-scope helpers (`_scrml_engine_direct_set`,
   *     `_scrml_state`, history-map identifiers, etc.).
   *   - SHOULD NOT throw. Defensive — wrap risky operations.
   *
   * Empty / undefined when arm is non-composite. Used only by the engine
   * consumer; future match-block consumer may use it for its own purposes.
   */
  postMountJs?: string;
  /**
   * g-match-inside-each-row-cannot-see-the-row-variable — `<each>` blocks in
   * this arm's body whose render fn takes the arm's scope as parameters
   * (`fnName(_root, ...params)`, emitted by emit-each for a match inside an
   * `<each>` row). The arm wire fn runs each one under an effect after every arm
   * entry. Set only by the match consumer, only for an item-scoped match.
   */
  scopedEaches?: Array<{ fnName: string; params: string[] }>;
}

/**
 * Output of `emitVariantGuardedRender`. The consumer assembles these into
 * the file's emission stream.
 *
 * - `mountElementHtml` — the HTML element string the consumer should emit
 *   at the variant's source position so the DOM has a slot for the
 *   dispatcher to replace innerHTML on. Empty string when tree-shaken.
 * - `renderFunctionsJs` — `function _<prefix>_render_<tag>(...)` declarations
 *   per arm (joined with newlines). Empty string when tree-shaken.
 * - `dispatcherJs` — the `_scrml_reactive_subscribe`- or `_scrml_effect`-
 *   wrapped dispatcher block. Reads the variant via `variantExprAccessor()`,
 *   switches on the tag, calls the matching render function (passing payload
 *   positionals), tears down the prior arm's wiring, replaces the mount
 *   element's innerHTML, and calls the new arm's wire function to re-bind
 *   `${@cell}` interpolation + non-delegable event handlers. Empty string
 *   when tree-shaken.
 *
 *   Phase A10 re-wire (2026-05-10): the dispatcher block now ALSO emits a
 *   `let _<prefix>_<idPrefix>_dispose = null;` declaration above the
 *   subscribe/effect, plus a `document.addEventListener('DOMContentLoaded', ...)`
 *   block that fires the dispatcher with the initial variant value so the
 *   initial-arm body's wiring binds at module init.
 */
export interface VariantGuardOutput {
  mountElementHtml: string;
  renderFunctionsJs: string;
  dispatcherJs: string;
  /**
   * R28-1b (S143) — name of the item-scoped dispatch fn, populated ONLY when
   * `opts.itemScopedDispatch` is true. The each consumer (emit-each.ts) calls
   * `<itemDispatchFnName>(_itemMountEl, <iterVar>.<discriminant>)` per item.
   * Undefined in the default (module-scope) dispatch mode.
   */
  itemDispatchFnName?: string;
}

/**
 * Optional configuration passed by the consumer.
 *
 * - `idPrefix` — used in render-function names + the mount element's
 *   `data-scrml-variant-mount` attribute. Engines pass the engine's
 *   `varName` so names look like `_scrml_engine_<varName>_render_<Tag>`.
 *   Required (no default — keeps the helper variant-source-agnostic at
 *   the naming layer).
 * - `mountAttr` — the data-attribute name to stamp on the mount element.
 *   Defaults to `"data-scrml-engine-mount"`. The future match-block
 *   consumer should pass `"data-scrml-match-mount"`.
 * - `renderFnPrefix` — the prefix for render-function names. Defaults to
 *   `"_scrml_engine"`. Future match consumer passes `"_scrml_match"`.
 * - `variantSubscribeName` — when non-null, the dispatcher subscribes via
 *   `_scrml_reactive_subscribe(name, fn)` — fires only on `set`, not at
 *   init. When null, the dispatcher uses `_scrml_effect` (full dep
 *   tracking, fires at init too — caller must reconcile the init render
 *   with the consumer-emitted static initial HTML at the mount slot).
 *   Engines always pass `meta.varName`; future match-block consumer
 *   passes null when the `on=` expression is non-cell (then the helper
 *   tracks via `_scrml_effect`).
 * - `defaultArmTag` — when set, names the arm (by its `tag`) that is the
 *   catch-all / fall-through arm. The dispatcher emits this arm as a final
 *   `else { ... }` branch instead of an `else if (_tag === ...)` branch —
 *   so it renders whenever no named arm matched. Used by the match-block
 *   consumer for wildcard `<_>` arms (SPEC §18.0.1 — `<_>` matches any
 *   remaining variant). The default arm carries no payload bindings (a
 *   wildcard does not name a specific variant, so there is no payload to
 *   bind). Engines never set this — engine state-children are exhaustive
 *   over the enum and have no wildcard. When undefined, behavior is
 *   unchanged (no default branch; unmatched `_tag` leaves the mount as-is).
 */
export interface VariantGuardOptions {
  idPrefix: string;
  mountAttr?: string;
  renderFnPrefix?: string;
  variantSubscribeName?: string | null;
  /** When true, the subscribed cell is a DERIVED cell: wire the dispatcher via an
   *  `_scrml_effect` on `variantExprAccessor` (which reads `_scrml_derived_get`)
   *  rather than `_scrml_reactive_subscribe`, which never fires on a derived
   *  recompute. `variantSubscribeName` is KEPT non-null (drives `_armCellName` /
   *  arm-payload-each stamping); only the subscription mechanism differs, and the
   *  effect fires at init so no separate DOMContentLoaded init-fire is emitted. */
  derivedScrutinee?: boolean;
  /**
   * GITI-031 (2026-06-23) -- member-access sub-path suffix applied to the
   * subscribed cell, e.g. ".state" for `on=@cell.state`. When set (Shape A
   * with a dotted on=), the subscribe callback receives the WHOLE cell value
   * and the DOMContentLoaded init-fire reads the whole cell, so both must
   * apply this suffix to reach the enum-variant discriminant. Undefined /
   * empty for a bare `@cell` ref or an auto-implied engine var (the cell
   * value IS the variant, no sub-path needed).
   */
  subscribeSubPath?: string;
  defaultArmTag?: string;
  /**
   * R28-1b (S143) — item-scoped dispatch mode for a block-form `<match>`
   * that is a child of an `<each>` body. SPEC §17.7.3 + §18.0.1.
   *
   * Module-scope dispatch (the default) assumes ONE mount per match-block:
   * the dispatcher does `document.querySelector('[<mountAttr>="<idPrefix>"]')`
   * (which finds only the FIRST matching element) and triggers itself via a
   * module-scope `_scrml_effect`/`_scrml_reactive_subscribe`/DOMContentLoaded
   * block keyed on the `on=` expression. That shape is structurally wrong
   * inside an `<each>`: there is one match instance PER ITEM, and the `on=`
   * discriminant (`@.status` → `<iterVar>.status`) is only defined in the
   * each per-item factory scope, not at module scope.
   *
   * When `itemScopedDispatch` is true the helper instead emits:
   *   - render fns + wire fns UNCHANGED (they are item-agnostic — pure static
   *     HTML per arm + per-`_root` re-wire — so each item reuses them);
   *   - a dispatch fn that takes `(_mount, _v)` — the mount element is passed
   *     IN (the each factory creates one mount per `<li>`), no querySelector;
   *   - per-MOUNT dispose isolation: prior dispose is read from / stored on
   *     `_mount.__scrml_match_dispose` so sibling items do not clobber each
   *     other's arm wiring (a module-scope `let ..._dispose` would be shared
   *     across every item — last-write-wins, wrong);
   *   - NO module-scope trigger. The each per-item factory calls the dispatch
   *     fn once per item with the live per-item discriminant, and the each
   *     render fn re-runs (via `_scrml_effect_static`) on collection change,
   *     re-dispatching every item. The dispatch fn name is returned in
   *     `itemDispatchFnName` so emit-each can wire the per-item call.
   */
  itemScopedDispatch?: boolean;
  /**
   * g-match-inside-each-row-cannot-see-the-row-variable — with
   * `itemScopedDispatch`: the ROW-scope names the arm bodies read (the row's
   * iter var, an enclosing row's, an `as (k, v)` pair). The render / wire fns
   * live at file scope, so — mirroring #1022's nested lift groups, which take
   * their row / arm scope as parameters — these become trailing parameters of
   * the dispatch fn (`dispatch(_mount, _v, g)`, passed by the each per-item
   * effect with the CURRENT item) and of every arm wire fn (after the payload
   * bindings; a payload binding of the same name shadows the row name in that
   * arm). The dispatch's same-value short-circuit also compares them, so a
   * same-key replace (new item object, same variant) re-renders the arm against
   * the new item instead of leaving it wired to the old one. Unset / [] →
   * byte-identical to pre-fix.
   */
  rowScopeParams?: string[];
  /**
   * §17.1.2 (S469, g-structural-if-inside-each-row-template-fails-open) — with
   * `itemScopedDispatch`: the match carries an `if=`, so its per-row gate (emit-each)
   * needs to UNMOUNT the dispatched arm when the condition turns false. Emit a
   * `_<prefix>_<idPrefix>_teardown(_mount)` next to the dispatch fn: it disposes the
   * arm's wiring, empties the mount, and forgets the mount's last value / row scope so
   * the next dispatch (the condition turning true again) re-renders from scratch. The
   * dispatcher owns those per-mount keys, so the teardown lives here, not in the row
   * code. Unset → byte-identical to pre-fix.
   */
  itemScopedTeardown?: boolean;
}

// ---------------------------------------------------------------------------
// Helper — emit one render function for one arm
// ---------------------------------------------------------------------------

/**
 * Emit `function _<prefix>_<idPrefix>_render_<tag>(<payloads...>) { ... }`.
 *
 * The body uses `generateHtml(armBody, ctx)` to lower the AST subtree to
 * an HTML string + register bindings in `ctx.registry`. Payload bindings
 * become function parameters; the body's references to those names resolve
 * as plain JS identifiers (per A1b PASS 1 scope-extension territory; if a
 * payload-binding scope-injection deferral surfaces during typing, that's
 * called out in the SCOPE doc as deferred — does NOT block emission shape).
 *
 * The returned function is a no-op-shaped IIFE producing a string: the
 * dispatcher captures the string and writes it to the mount element's
 * innerHTML.
 */
function emitArmRenderFunction(
  fnName: string,
  arm: VariantArm,
  ctx: CompileContext,
  armContextId: string | null,
  armNames: string[] = [],
): string {
  // Lazy import to avoid circular dep with emit-html.ts (which imports
  // helpers from various siblings). require() is the runtime escape hatch
  // used elsewhere in this codegen module set (see emit-reactive-wiring.ts
  // line 259 for prior art).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { generateHtml } = require("./emit-html.ts") as {
    generateHtml: (
      nodes: any[],
      ctx: CompileContext,
      csrfEnabledLegacy?: boolean,
      registryLegacy?: any,
      fileASTLegacy?: any,
      nestedMarkupContext?: boolean,
    ) => string;
  };

  // Phase A10 (S78, 2026-05-10) — push/pop arm context so logic + event
  // bindings emitted during this arm's HTML generation are tagged with
  // `engineArm = armContextId`. emit-event-wiring.ts filters tagged
  // bindings out of global emission; this helper's emitArmWireFunction
  // (called by emitVariantGuardedRender) re-emits per-arm wiring to be
  // invoked AFTER each variant change's innerHTML replace.
  // g-arm-directive-binding-reads-arm-name — the names this arm's render / wire
  // fns bind (payload bindings, then the row names) travel with the context, so
  // an unquoted `attr=note` / `attr=g.prop` is lowered as a read of them.
  if (armContextId && ctx.registry) ctx.registry.pushArmContext(armContextId, armNames);
  let html: string;
  try {
    // ss15 item-2 (S214) -- an arm body is a NESTED markup-render subtree, not
    // a §40.8 default-logic root; its `${...}` interpolations render.
    html = generateHtml(arm.body, ctx, undefined, undefined, undefined, true);
  } finally {
    if (armContextId && ctx.registry) ctx.registry.popArmContext();
  }
  // JSON-encode the HTML so embedded quotes/newlines are safely escaped.
  const htmlLiteral = JSON.stringify(html);

  const params = arm.payloadBindings.join(", ");
  const lines: string[] = [];
  lines.push(`function ${fnName}(${params}) {`);
  // Payload bindings: each is a plain JS identifier in scope inside the
  // function body. The HTML literal references them via `${msg}` style
  // template-literal interpolation — but `generateHtml` produces a plain
  // string with `<span data-scrml-logic="...">` placeholders for `${expr}`
  // logic nodes, so most interpolation paths route through the bindings
  // registry. Bare identifier substitution in static text is the
  // exception: covered by the `${id}` fallback at the dispatcher level
  // when the body has no logic node and the payload appears in raw text.
  // Since `generateHtml` already covers the common path, the body simply
  // returns the HTML literal here.
  lines.push(`  return ${htmlLiteral};`);
  lines.push(`}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Helper — emit one wire function for one arm
// ---------------------------------------------------------------------------

/**
 * DELEGABLE_EVENTS — kept identical to `emit-event-wiring.ts` DELEGABLE_EVENTS.
 *
 * Delegable events fire on document-level listeners that walk up from
 * `event.target` via `data-scrml-bind-<event>` attribute, so they survive
 * an `innerHTML` replace inside the engine's mount slot — the new
 * placeholders carry valid attributes the document delegate dispatches
 * against. Therefore arm-tagged delegable events are NOT re-emitted by
 * `emitArmWireFunction`; they remain in `emit-event-wiring.ts` global
 * emission.
 *
 * Non-delegable events bind per-element via `addEventListener` on cached
 * handles; those handles point at detached DOM after a variant change.
 * Arm-tagged non-delegable events ARE re-emitted by `emitArmWireFunction`
 * so the listener attaches to the new arm's mount subtree.
 *
 * Keep this set in sync with `emit-event-wiring.ts:DELEGABLE_EVENTS`.
 */
const DELEGABLE_EVENTS = new Set<string>(["click", "submit"]);

/**
 * Emit `function <wireFnName>(_root) { ... }`.
 *
 * `_root` is the mount element AFTER the dispatcher's `innerHTML` replace.
 * The function:
 *   - looks up logic-binding placeholders inside `_root` and binds
 *     `_root.querySelector(...).textContent + _scrml_effect(...)` so
 *     `${@cell}` interpolation responds to subsequent cell changes;
 *   - looks up non-delegable event placeholders inside `_root` and
 *     attaches `addEventListener` for each;
 *   - returns a dispose function that calls each `_scrml_effect` dispose
 *     handle (returned by `_scrml_effect` per runtime-template.js:1788)
 *     and removes each event listener via `removeEventListener`.
 *
 * Idempotency: the dispatcher calls the prior arm's dispose BEFORE the
 * `innerHTML` replace and BEFORE invoking the new arm's wire fn. So the
 * runtime never has more than one arm's subscriptions active at a time;
 * re-rendering the same arm dispose-then-re-wires fresh.
 *
 * Tree-shake invariant: when no logic-binding and no non-delegable
 * event-binding are tagged with this `armContextId`, the function emits
 * a no-op shell `function name(_root) { return function() {}; }`. The
 * dispatcher calls it unconditionally for branch-uniform code, but the
 * runtime cost is one allocation per variant change — bounded.
 *
 * Out-of-scope reactive surfaces (per emitVariantGuardedRender JSDoc) are
 * NOT re-bound here — those bindings remain in global emission via the
 * filter in `emit-event-wiring.ts:emitEventWiring`. Documented v1
 * limitation; follow-on dispatch covers them.
 */
function emitArmWireFunction(
  wireFnName: string,
  armContextId: string,
  ctx: CompileContext,
  payloadBindings: string[] = [],
  rowScope: string[] = [],
  scopedEaches: Array<{ fnName: string; params: string[] }> = [],
  itemScoped = false,
): string {
  // Lazy import for the same circular-dep reasons as emitArmRenderFunction.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { emitExprField } = require("./emit-expr.ts") as {
    emitExprField: (
      exprNode: any,
      fallbackStr: string,
      ctx: { mode: string; derivedNames?: Set<string>; synthCellKeys?: Set<string> },
    ) => string;
  };

  const registry = ctx.registry;
  // Snapshot bindings WITH this arm's context tag. The registry is shared
  // across all engines/arms in the file — filter is mandatory.
  const logicBindings = registry
    ? (registry.logicBindings as any[]).filter((b) => b.engineArm === armContextId)
    : [];
  const eventBindings = registry
    ? (registry.eventBindings as any[]).filter((b) => b.engineArm === armContextId)
    : [];

  // In-scope logic bindings: only the default reactive-text kind. Other
  // kinds (errors-element, if-chain-branch, if-chain-else, conditional
  // display, mount toggle, visibility toggle) fall through to global
  // emission — see `emit-event-wiring.ts` filter for the symmetric rule.
  const wireableLogic = logicBindings.filter((b) => {
    if (b.kind != null) return false;
    if (b.isConditionalDisplay) return false;
    if (b.isVisibilityToggle) return false;
    if (b.isMountToggle) return false;
    if (b.isReactiveBoolAttr) return false;
    // i81 — a reactive VALUE attr carries its own `data-scrml-bind-attr-<key>`
    // placeholder, NOT a `data-scrml-logic` one, so it must not take the
    // reactive-TEXT branch below (that selector could never match it — a dead
    // wire). It is emitted by the dedicated `wireableValueAttrs` loop instead.
    if (b.isReactiveValueAttr) return false;
    return typeof b.placeholderId === "string" && typeof b.expr === "string";
  });
  // i81 (S239 findings 1+4) — reactive VALUE attrs tagged with THIS arm.
  // They MUST be wired here rather than globally: the expression commonly reads
  // the arm's own PAYLOAD binding (`<Ok(cls)><div class=(cls)>`), which is a
  // parameter of this wire fn and exists nowhere else — emitting it at module
  // scope produced a ReferenceError that killed ALL page wiring. The arm body is
  // also replaced wholesale on each variant swap, so a boot-time global wire
  // would additionally cache a detached node and go dead after the first swap.
  const wireableValueAttrs = logicBindings.filter(
    (b) =>
      b.isReactiveValueAttr === true &&
      typeof b.placeholderId === "string" &&
      typeof b.valueAttrName === "string" &&
      typeof b.expr === "string",
  );
  // g-match-inside-each-row-cannot-see-the-row-variable — every name this wire
  // fn binds as a parameter: the arm's payload bindings, then the enclosing
  // row's scope (item-scoped match inside an `<each>`; the caller already
  // dropped row names a payload binding shadows).
  const armParams = [...payloadBindings, ...rowScope];
  // g-arm-directive-binding-reads-arm-name (round 2) — the wire fn's OWN names
  // (its `_root` parameter, the `_disposers` sink, the per-binding `el` / `_h` /
  // `_v` / `_hv` / `_rt` / `_d` locals) share a scope with the arm's names, which
  // are its parameters. An arm name spelled like one of them was a duplicate
  // declaration (SyntaxError → E-CODEGEN-INVALID-LOGIC) or, worse, was silently
  // SHADOWED by the internal (`${el}` rendered the element). An internal that
  // collides with an arm name takes a `_scrml_arm`-prefixed spelling instead
  // (the `_scrml_` namespace is the compiler's).
  //
  // s457 (capture) — the internals are prefixed ALWAYS, not only on a collision
  // with an arm name: the arm body also reads the user's TOP-LEVEL names (a
  // function `_root`, `_d`, `el`, ...), which this scope would equally shadow.
  // The `_scrml_` namespace is reserved to the compiler (§47.1.1), so a
  // prefixed internal can never capture a user name.
  const armLocal = (n: string): string => `_scrml_arm${n.startsWith("_") ? "" : "_"}${n}`;
  const R = armLocal("_root");
  const DS = armLocal("_disposers");
  const EL = armLocal("el");
  const H = armLocal("_h");
  const D = armLocal("_d");
  const V = armLocal("_v");
  const HV = armLocal("_hv");
  const RT = armLocal("_rt");
  // The scan is deliberately NOT literal-blanked: a lowered attribute template
  // is a JS template literal (`t-${g.name}`) whose interpolations ARE reads, and
  // a false positive (the name inside a plain string) only costs an effect that
  // re-runs nothing / a per-arm listener instead of a delegated one — both
  // behave identically — while a miss would leave a stale value or a
  // ReferenceError.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { referencesFreeIdent: _refsFree, blankStringAndRegexLiterals: _blankLits } = require("./emit-each.ts") as {
    referencesFreeIdent: (code: string, name: string) => boolean;
    blankStringAndRegexLiterals: (code: string) => string;
  };
  const _readsAny = (code: string, names: string[]): boolean => {
    if (names.length === 0 || !code) return false;
    return names.some((n) => _refsFree(code, n));
  };
  // A binding whose lowered JS reads a ROW name must re-run when that row
  // item's field changes (`g.name = "x"` in place): the row item is a deep-
  // reactive Proxy, so an effect over the expression subscribes to exactly the
  // fields it reads. (A same-key REPLACE re-renders the whole arm instead — see
  // the dispatcher's row-scope short-circuit.)
  const readsRow = (code: string): boolean => _readsAny(code, rowScope);

  // In-scope event bindings: only non-delegable events.
  const wireableEvents = eventBindings.filter((b) => {
    const domEvent = (b.eventName || "").replace(/^on/, "");
    return !DELEGABLE_EVENTS.has(domEvent);
  });

  // g-match-inside-each-row-cannot-see-the-row-variable — DELEGABLE events
  // (click, submit) in this arm whose handler cannot run from the module-scope
  // delegation table because it reads a name only THIS function binds (a
  // payload binding or a row name): `onclick=pick(g.name)` in a row's arm threw
  // `ReferenceError: g is not defined` on every click, and `onclick=pick(note)`
  // over a payload binding did the same, in any arm.
  //
  // ONE handler lowering: emit-event-wiring still compiles the handler exactly
  // as it compiles every delegated handler (fnNameMap, formFor submit,
  // preventDefault, engine routing …), but — because `armParams` is set — as a
  // hoisted chunk-scope FACTORY `function <armHandlerFactoryName(id)>(...armParams)
  // { return <handler>; }` instead of a registry entry. This function binds the
  // factory to its parameters and hands the handler to ONE of the two event
  // contracts scrml already has, chosen to match the arm body's markup twin:
  //   - "walker" (an arm NOT inside an `<each>` row): the handler is stored on
  //     the element and the document-level delegation walker runs it exactly
  //     where it runs a registry handler — innermost element with a handler
  //     wins, the walk stops (the same order / propagation / `this` as the
  //     identical markup outside the arm);
  //   - "native" (an item-scoped arm, inside an `<each>` row): EVERY delegable
  //     handler in the arm is attached to its element with addEventListener,
  //     exactly as the row's own per-item handlers are (emit-each) — inner first,
  //     both fire, `stopPropagation()` honoured, including against a row-level
  //     `onclick` around the match. Mixing the two contracts inside one row (an
  //     inner delegated button under an outer element listener) fired OUTER
  //     before INNER (review of 92c6198b).
  // A handler outside an item-scoped arm that reads no arm name stays a plain
  // delegated registry entry (byte-identical).
  const armParamSet = new Set(armParams);
  const handlerReadsArmName = (b: any): boolean => {
    if (armParamSet.size === 0) return false;
    // Identifier-level: an arm name inside a string literal (`lit("note")`) is
    // not a read. Prefer the parsed ExprNodes; fall back to literal-blanked text
    // (unblanked when it carries a template literal, whose `${…}` IS a read).
    const idents = new Set<string>();
    const collect = (n: any): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { for (const x of n) collect(x); return; }
      if (n.kind === "ident" && typeof n.name === "string") idents.add(n.name);
      for (const k of Object.keys(n)) if (k !== "span") collect(n[k]);
    };
    const textReads = (text: string): boolean =>
      _readsAny(text.includes("`") ? text : _blankLits(text), armParams);
    // S446 (S439 #4) — a §5.2.3 statement-list handler (`${f(); @s = note; h()}`)
    // runs EVERY statement in `handlerBlock.stmts`, but `handlerExprNode` is
    // the FIRST statement's expression only. Scanning just that left a later
    // statement's arm-name read unseen: the handler stayed a module-scope
    // registry entry and threw `ReferenceError: note is not defined` at click.
    // Scan the parsed statements — the nodes that are actually emitted.
    if (b.handlerBlock && Array.isArray(b.handlerBlock.stmts) && exprReadsArmName(b.handlerBlock.stmts, null)) return true;
    if (typeof b.handlerExpr === "string" && b.handlerExpr.length > 0) {
      if (b.handlerExprNode) collect(b.handlerExprNode);
      else if (textReads(b.handlerExpr)) return true;
    }
    const args = (b.handlerArgs ?? []) as unknown[];
    const argNodes = b.handlerArgExprNodes as unknown[] | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i] as any;
      if (argNodes && argNodes[i]) collect(argNodes[i]);
      else if (typeof a === "string") { if (textReads(a)) return true; }
      else if (a && a.kind === "variable-ref" && typeof a.name === "string") idents.add(a.name.split(".")[0]);
    }
    for (const n of idents) if (armParamSet.has(n.split(".")[0])) return true;
    return false;
  };
  const armDelegated: Array<{ binding: any; domEvent: string; mode: "walker" | "native" }> = [];
  for (const b of eventBindings) {
    const domEvent = (b.eventName || "").replace(/^on/, "");
    if (!DELEGABLE_EVENTS.has(domEvent)) continue;
    const mode: "walker" | "native" | null = itemScoped
      ? "native"
      : (handlerReadsArmName(b) ? "walker" : null);
    if (mode === null) continue;
    b.armParams = [...armParams];
    b.armWiredMode = mode;
    // Chunk-owned names, computed ONCE here and read back by emit-event-wiring
    // (see armWalkerPropName: a walker must only run handlers its chunk owns).
    b.armFactoryName = armHandlerFactoryName(b.placeholderId as string);
    if (mode === "walker") b.armWalkerProp = armWalkerPropName(b.eventName as string, b.placeholderId as string);
    armDelegated.push({ binding: b, domEvent, mode });
  }
  // g-arm-directive-binding-reads-arm-name — LOGIC bindings in this arm that
  // stay in the module-scope boot / `_scrml_nav_rewire` wiring
  // (emit-event-wiring's filter keeps them global) but whose expression reads a
  // name only THIS function binds:
  //   - `show=(note == "hi")` / `show=isHi(note)` (isVisibilityToggle), and the
  //     residual component-tag `if=` display limb (isConditionalDisplay);
  //   - `disabled=` / `readonly=` / `required=` (isReactiveBoolAttr);
  //   - a value-form `${ if note == "hi" { … } else { … } }` (value-control-flow);
  //   - `<textarea>${note}</textarea>` (rcdata-content).
  // Global, each threw `ReferenceError: note is not defined` (or `g`) at boot
  // and left the element in its unbound state — a `show=` that should hide
  // SHOWED. Same fix as the delegable handlers above: emit-event-wiring lowers
  // the binding with its OWN lowering, into a hoisted chunk-scope factory
  // `armLogicFactoryName(id)(_root, ...armParams)` (see its `armCapture`); this
  // function calls it after every arm entry and owns the returned disposer.
  // A binding that reads no arm name is untouched (byte-identical).
  // (A hoisted declaration: handlerReadsArmName above also reads statement lists with it.)
  function exprReadsArmName(node: unknown, text: unknown): boolean {
    if (armParamSet.size === 0) return false;
    let hit = false;
    const collect = (n: any): void => {
      if (hit || !n || typeof n !== "object") return;
      if (Array.isArray(n)) { for (const x of n) collect(x); return; }
      if (n.kind === "ident" && typeof n.name === "string" && armParamSet.has(n.name)) { hit = true; return; }
      for (const k of Object.keys(n)) {
        if (k === "span") continue;
        const v = n[k];
        // Raw-text fields (a condition kept as text, an escape-hatch's raw) are
        // scanned as source text; everything else is walked for `ident` nodes.
        if (typeof v === "string") {
          if ((k === "expr" || k === "condExpr" || k === "condition" || (k === "raw" && n.kind === "escape-hatch")) && sourceTextReads(v)) { hit = true; return; }
        } else collect(v);
      }
    };
    collect(node);
    return hit || (typeof text === "string" && sourceTextReads(text));
  }
  // Source-text read test: string / regex literals blanked (unless a template
  // literal, whose `${…}` IS a read), `@cell` / `@.x` reads blanked (a cell is
  // never an arm name), then an identifier-boundary match (`x.note` is not a read
  // of `note`).
  function sourceTextReads(text: string): boolean {
    const blanked = (text.includes("`") ? text : _blankLits(text)).replace(/@[A-Za-z_$.][\w$.]*/g, (m) => " ".repeat(m.length));
    return armParams.some((n) => _refsFree(blanked, n));
  }
  const armBoundLogic: any[] = [];
  for (const b of logicBindings) {
    if (typeof b.placeholderId !== "string") continue;
    let reads = false;
    if (b.isVisibilityToggle || b.isConditionalDisplay || b.isReactiveBoolAttr) {
      // A bare `show=@x` (varName form) reads a cell only.
      if (b.kind == null && typeof b.condExpr === "string") reads = exprReadsArmName(b.condExprNode, b.condExpr);
    } else if (b.kind === "value-control-flow" && b.controlFlowNode) {
      reads = exprReadsArmName(b.controlFlowNode, null);
    } else if (b.kind === "rcdata-content" && Array.isArray(b.rcdataParts)) {
      reads = b.rcdataParts.some((p: any) => p && p.kind === "expr" && exprReadsArmName(p.exprNode, p.expr));
    }
    if (!reads) continue;
    b.armParams = [...armParams];
    b.armLogicFactory = armLogicFactoryName(b.placeholderId);
    armBoundLogic.push(b);
  }

  // render-expr-primitive — `<render of=X/>` bindings tagged with THIS arm
  // context. The held value X is commonly the arm's own payload binding
  // (`<Failed err> <render of=err/>`), so it is a wire-fn parameter and is in
  // scope here. The dispatch fires the held value's per-variant `renders`
  // markup against the anchor's innerHTML (SPEC §19.x). Re-fires on each arm
  // re-wire (variant change re-runs render+wire), which re-evaluates the held
  // value. SIDESTEPS the `__scrml_error` envelope gate — dispatches on the
  // held value's OWN `.variant`/`.data`.
  const wireableRenders = logicBindings.filter(
    (b) => b.kind === "render-element" && typeof b.anchorId === "string" &&
           typeof b.renderHeldAccessor === "string",
  );

  // g-match-arm-reactive-attr-effects (S212) — class:/attr-tpl directives tagged
  // with THIS arm context. emit-html.ts registered these (with the lowered JS
  // expr + reactive refs) when it emitted the placeholder inside the arm body;
  // the top-level emit-bindings.ts pass never reaches arm bodies, so without
  // this per-mount re-wire the placeholder is a dead binding. Each directive's
  // `_scrml_effect` is push()'d onto `_disposers` so it is torn down on the next
  // variant change (the arm subtree is replaced via innerHTML — its cached
  // element handle goes stale, so the prior effect must stop firing).
  const wireableDirectives = logicBindings.filter(
    (b) => (b.kind === "class-directive" || b.kind === "attr-template") &&
           typeof b.directiveSelector === "string" &&
           typeof b.directiveJsExpr === "string",
  );

  // Family-A convergence (HALF 1) — bind:* directives tagged with THIS arm
  // context (emit-html.ts registered them when it emitted the
  // `data-scrml-bind-*` placeholder inside the arm body). Same drop-class as
  // the class:/attr-tpl directives above: the top-level emit-bindings.ts pass
  // never reaches arm bodies, so a `bind:value=@cell` on an arm-body input was
  // a dead placeholder (typed input silently dropped,
  // g-bindvalue-wiring-dropped-in-match-arm, HIGH). Each binding carries the
  // raw bind: attr + markup node; the loop below feeds them to the SHARED
  // emitBindDirectiveBody lowering (emit-bindings.ts) with a `_root`-rooted
  // acquire + a `_disposers` effect sink, so the runtime shape matches the
  // outside-arm wiring exactly (only the element lookup + effect-disposal
  // differ). This fixes the HIGH for `<match>` arms AND `<engine>` state-child
  // bodies simultaneously (both route through this variant-source-agnostic
  // helper via emitVariantGuardedRender).
  const wireableBinds = logicBindings.filter(
    (b) => b.kind === "bind-directive" && b.bindAttr != null && b.bindNode != null,
  );

  // g-lift-inside-each-row-or-match-arm-silently-dropped — `${ … lift … }`
  // blocks in THIS arm body (SPEC §10.1 accumulation mode; §18.0.1's own worked
  // example is `<Ready(rows)><ul>${ for (let r of rows) { lift <li>…</li> } }</ul></>`).
  // The arm is rendered by innerHTML replace, so its lift group must run AFTER
  // each replace, against the new host, with the arm's payload bindings in
  // scope — exactly this function's contract. The group is registered as a
  // NESTED lift group (lowered by emit-reactive-wiring Step 4b through the same
  // path as a top-level block) whose parameters are the payload bindings; its
  // run's teardown joins `_disposers`, so an arm switch disposes it.
  //
  // One logic node can carry several placeholder ids — the initial-arm HTML and
  // the arm render fn each run generateHtml over the same body — so hosts are
  // grouped by statement list and located with one selector over all its ids
  // (only the rendered one is in `_root`).
  const liftHostsByStmts = new Map<any[], string[]>();
  for (const b of logicBindings) {
    if (b.kind !== "lift-host" || !Array.isArray(b.liftStmts) || typeof b.placeholderId !== "string") continue;
    const ids = liftHostsByStmts.get(b.liftStmts) ?? [];
    ids.push(b.placeholderId);
    liftHostsByStmts.set(b.liftStmts, ids);
  }
  const wireableLifts: Array<{ fnName: string; placeholderIds: string[] }> = [];
  if (liftHostsByStmts.size > 0 && registry) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { genVar } = require("./var-counter.ts") as { genVar: (p: string) => string };
    for (const [stmts, placeholderIds] of liftHostsByStmts) {
      const fnName = genVar("lift_nested");
      const registered = registry.addNestedLiftGroup({
        fnName,
        pid: placeholderIds[0],
        stmts,
        params: [...armParams],
        prologue: [],
      });
      wireableLifts.push({ fnName: registered, placeholderIds });
    }
  }

  // B1 (§51.0.B.1) — payload bindings as wire-fn parameters. The dispatcher
  // passes `_data[fieldName]` positionals after `_root`, matching the
  // render-fn signature shape. Bindings are then in scope throughout the
  // wire-function body — referenced by the same `expr` strings that
  // generateHtml lowered into `<span data-scrml-logic>` placeholders,
  // event handlers, etc. Without this, expressions like
  // `${rows}` produce `el.textContent = rows;` referencing an unbound
  // free variable → runtime ReferenceError. See SURVEY §4.2 sub-anomaly #3.
  const wireParams = [R, ...armParams].join(", ");

  // No bindings to wire → no-op shell so the dispatcher branch stays uniform.
  if (
    wireableLogic.length === 0 && wireableEvents.length === 0 &&
    wireableRenders.length === 0 && wireableDirectives.length === 0 &&
    wireableBinds.length === 0 && wireableValueAttrs.length === 0 &&
    wireableLifts.length === 0 && scopedEaches.length === 0 && armDelegated.length === 0 &&
    armBoundLogic.length === 0
  ) {
    return `function ${wireFnName}(${wireParams}) { return function() {}; }`;
  }

  const encodingCtx = ctx.encodingCtx;
  const lines: string[] = [];
  lines.push(`function ${wireFnName}(${wireParams}) {`);
  lines.push(`  const ${DS} = [];`);

  // ---- Logic bindings: textContent + _scrml_effect ----
  for (const binding of wireableLogic) {
    const placeholderId = binding.placeholderId as string;
    const expr = binding.expr as string;
    let rewrittenExpr = emitExprField(binding.exprNode, expr, { mode: "client", derivedNames: ctx.derivedNames, synthCellKeys: ctx.synthCellKeys });
    // Apply encoded names when encoding is active — same pattern as
    // emit-event-wiring.ts:670-680.
    let varRefs: string[];
    if (binding.reactiveRefs !== undefined && binding.reactiveRefs !== null) {
      varRefs = Array.from(binding.reactiveRefs as Set<string>);
    } else {
      varRefs = [];
      const re = /@([A-Za-z_$][A-Za-z0-9_$]*)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(expr)) !== null) varRefs.push(m[1]);
    }
    if (encodingCtx && encodingCtx.enabled) {
      for (const ref of varRefs) {
        const encoded = encodingCtx.encode(ref);
        if (encoded !== ref) {
          rewrittenExpr = rewrittenExpr
            .split(`_scrml_reactive_get("${ref}")`)
            .join(`_scrml_reactive_get(${JSON.stringify(encoded)})`);
        }
      }
    }
    lines.push(`  {`);
    lines.push(`    const ${EL} = ${R}.querySelector('[data-scrml-logic=${JSON.stringify(placeholderId)}]');`);
    lines.push(`    if (${EL}) {`);
    // markup-as-value (§1.4/§7.4 Pillar 1) in EXPRESSION position — a ternary
    // arm `${ cond ? <p>X</p> : "" }` re-parsed inside this arm body now lowers
    // its markup consequent to a real DOM node (emit-lift `emitMarkupValueExpr`).
    // Route the display through the node-aware `_scrml_render_value(el, v)`
    // runtime helper (the SAME path the top-level interpolation uses —
    // emit-event-wiring.ts:1294, S201), NOT a bare `el.textContent =` which would
    // stringify a DOM node to "[object HTMLParagraphElement]". For string /
    // primitive values `_scrml_render_value` is byte-identical to the prior
    // `el.textContent =` path, so this is safe for every existing arm-body
    // interpolation (GITI-032).
    if (varRefs.length > 0 || readsRow(rewrittenExpr)) {
      // Reactive: bind initial value + subscribe via _scrml_effect (returns dispose).
      lines.push(`      _scrml_render_value(${EL}, ${rewrittenExpr});`);
      lines.push(`      ${DS}.push(_scrml_effect(function() { _scrml_render_value(${EL}, ${rewrittenExpr}); }));`);
    } else {
      // No reactive deps — write once. No dispose needed.
      lines.push(`      _scrml_render_value(${EL}, ${rewrittenExpr});`);
    }
    lines.push(`    }`);
    lines.push(`  }`);
  }

  // ---- render-expr-primitive `<render of=X/>` dispatch ----
  // The held value X is in scope (arm payload binding → wire-fn parameter).
  // Switch on `X.variant` (object form) or use the bare string tag (unit
  // variant), set the anchor's innerHTML to the matching variant's `renders`
  // markup (the per-variant exprs already reference `(X).data`). The
  // exhaustiveness fence (typer E-RENDER-NO-CLAUSE) guarantees every reachable
  // variant has a template, so an unmatched tag is a should-not-happen leaf.
  for (const binding of wireableRenders) {
    const anchorId = binding.anchorId as string;
    const acc = binding.renderHeldAccessor as string;
    const variantExprs = (binding.renderVariantExprs ?? {}) as Record<string, string>;
    const suffix = anchorId.replace(/[^a-zA-Z0-9_]/g, "_");
    lines.push(`  {`);
    lines.push(`    const ${EL} = ${R}.querySelector('[data-scrml-render-anchor=${JSON.stringify(anchorId)}]');`);
    lines.push(`    if (${EL}) {`);
    // Tag extraction mirrors the variant-guard dispatcher: object → `.variant`,
    // bare string → the value itself.
    lines.push(`      const ${HV} = (${acc});`);
    lines.push(`      const ${RT} = (typeof ${HV} === "object" && ${HV} !== null && typeof ${HV}.variant === "string") ? ${HV}.variant : ${HV};`);
    lines.push(`      switch (${RT}) {`);
    for (const [vName, vExpr] of Object.entries(variantExprs)) {
      lines.push(`        case ${JSON.stringify(vName)}: ${EL}.innerHTML = (${vExpr}); break;`);
    }
    lines.push(`      }`);
    lines.push(`    }`);
    lines.push(`  }`);
  }

  // ---- class:/attr-tpl directives: classList.toggle / setAttribute + effect ----
  // g-match-arm-reactive-attr-effects (S212). The lowered JS expression + reactive
  // refs were computed at placeholder-emission time (emit-html.ts) using the SAME
  // helpers the top-level emit-bindings.ts path uses, so the runtime shape matches
  // the OUTSIDE-arm wiring exactly — only the element lookup (`_root.querySelector`
  // vs `document.querySelector`) and the effect-disposal differ. The effect handle
  // is pushed onto `_disposers` so a subsequent variant change tears it down.
  for (const binding of wireableDirectives) {
    const selector = binding.directiveSelector as string;
    const jsExpr = binding.directiveJsExpr as string;
    const refs = (binding.directiveRefs ?? []) as string[];
    lines.push(`  {`);
    lines.push(`    const ${EL} = ${R}.querySelector(${JSON.stringify(selector)});`);
    lines.push(`    if (${EL}) {`);
    if (binding.kind === "class-directive") {
      const className = binding.className as string;
      // Apply once at mount, then (when reactive) subscribe via _scrml_effect.
      lines.push(`      ${EL}.classList.toggle(${JSON.stringify(className)}, !!(${jsExpr}));`);
      if (refs.length > 0 || readsRow(jsExpr)) {
        lines.push(`      ${DS}.push(_scrml_effect(function() { ${EL}.classList.toggle(${JSON.stringify(className)}, !!(${jsExpr})); }));`);
      }
    } else if (binding.directiveIsFormValue === true) {
      // i225 — form-control `value="${…}"` inside an arm body is the `.value`
      // PROPERTY, not the `value` attribute (SPEC §5.5.4). Emitting setAttribute
      // writes only the DEFAULT value: once the user types, the property diverges
      // and a reactive `@cell = ""` can never clear the field. Write the live
      // property instead, guarded by an inequality test so re-assigning the
      // identical string cannot reset the caret mid-typing. Mirrors the
      // file-scope `isFormControlValue` block in emit-bindings.ts (i174); the
      // `directiveIsFormValue` marker already encodes the tag ∈ {input,textarea,
      // select} AND no-sibling-bind:value guard (computed at registration).
      lines.push(`      { const ${V} = ${jsExpr}; if (${EL}.value !== ${V}) ${EL}.value = ${V}; }`);
      if (refs.length > 0 || readsRow(jsExpr)) {
        lines.push(`      ${DS}.push(_scrml_effect(function() { const ${V} = ${jsExpr}; if (${EL}.value !== ${V}) ${EL}.value = ${V}; }));`);
      }
    } else {
      // attr-template — set the interpolated attribute value once, then subscribe.
      // §5.2 rule 3 (S457): a URL attribute whose literal prefix commits to no scheme
      // (`directiveUrlGuard`, stamped by emit-html) writes through `_scrml_safe_url`.
      const attrName = binding.attrName as string;
      const valueJs = binding.directiveUrlGuard === true
        ? wrapUrlGuard(EL, attrName, jsExpr, binding.directiveUrlGuardTarget ?? null)
        : jsExpr;
      // §5.2 (S479 carve-out 2) — a CSS-url attribute / a `<link>`'s `href` (`directiveWriteGuard`,
      // stamped by emit-html): the guarded setter, which removes a refused value.
      const write = binding.directiveWriteGuard
        ? `${guardedAttrWrite(EL, attrName, jsExpr, binding.directiveWriteGuard)};`
        : `${EL}.setAttribute(${JSON.stringify(attrName)}, ${valueJs});`;
      lines.push(`      ${write}`);
      if (refs.length > 0 || readsRow(jsExpr)) {
        lines.push(`      ${DS}.push(_scrml_effect(function() { ${write} }));`);
      }
    }
    lines.push(`    }`);
    lines.push(`  }`);
  }

  // ---- i81 reactive VALUE attrs: querySelector + setAttribute + effect ----
  // (S239 findings 1+4.) Mirrors the class:/attr-tpl loop above — same
  // `_root.querySelector` acquire and the same `_disposers.push(_scrml_effect(…))`
  // teardown contract, so a variant swap disposes the subscription instead of
  // leaking an effect onto a detached node.
  //
  // Wired HERE, not globally, for two independent reasons:
  //   1. the expr commonly reads this arm's PAYLOAD binding (`<Ok(cls)>` →
  //      `class=(cls)`), which is a parameter of this wire fn and undefined at
  //      module scope — a global emit threw a ReferenceError out of the
  //      DOMContentLoaded handler and killed ALL wiring on the page;
  //   2. the arm body is re-created on every variant swap, so a boot-time global
  //      wire would go dead after the first swap.
  //
  // The lowering is IDENTICAL to emit-event-wiring's global value-attr block
  // (absence-driven per SPEC §42.1.1/§42.9 — `not`/undefined removes, `""`/`0`/
  // `false` set), so in-arm and out-of-arm semantics cannot drift. Payload idents
  // are left alone by `emitExprField` (it rewrites `@`-refs only), which is
  // exactly right: here they resolve to the wire-fn parameters.
  for (const binding of wireableValueAttrs) {
    const placeholderId = binding.placeholderId as string;
    const attrName = binding.valueAttrName as string;
    const selector = `[data-scrml-bind-attr-${binding.valueAttrKey}=${JSON.stringify(placeholderId)}]`;
    let compiled = emitExprField(binding.exprNode, binding.expr as string, {
      mode: "client",
      derivedNames: ctx.derivedNames,
      synthCellKeys: ctx.synthCellKeys,
    });
    // Apply encoded cell names when encoding is active — same pattern as the
    // reactive-text loop above.
    if (encodingCtx && encodingCtx.enabled) {
      const refs = new Set<string>();
      const re = /@([A-Za-z_$][A-Za-z0-9_$]*)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(binding.expr as string)) !== null) refs.add(m[1]);
      for (const ref of refs) {
        const encoded = encodingCtx.encode(ref);
        if (encoded !== ref) {
          compiled = compiled
            .split(`_scrml_reactive_get("${ref}")`)
            .join(`_scrml_reactive_get(${JSON.stringify(encoded)})`);
        }
      }
    }
    // SHARED lowering with the global emitter — findings 1/4 were a drift between
    // these two paths, so the DOM write is defined exactly once.
    const apply = emitValueAttrApply(
      compiled,
      attrName,
      binding.valueAttrIsFormValue === true,
      EL,
      binding.valueAttrUrlGuard === true,
      binding.valueAttrUrlGuardTarget ?? null,
      binding.valueAttrWriteGuard ?? null,
    );
    lines.push(`  {`);
    lines.push(`    const ${EL} = ${R}.querySelector(${JSON.stringify(selector)});`);
    lines.push(`    if (${EL}) {`);
    lines.push(`      ${apply}`);
    lines.push(`      ${DS}.push(_scrml_effect(function() { ${apply} }));`);
    lines.push(`    }`);
    lines.push(`  }`);
  }

  // ---- bind:* directives: querySelector + listener + _scrml_effect ----
  // Family-A convergence (HALF 1). The bind:* lowering is shared with the
  // top-level emit-bindings.ts path via emitBindDirectiveBody — only the element
  // acquire (`_root.querySelector` vs `document.querySelector`) and the effect
  // disposal (`_disposers.push(_scrml_effect(...))` vs a bare file-scope effect)
  // differ. The file-level enum/type maps the helper needs are rebuilt here from
  // ctx.fileAST (cheap; once per arm wire fn). The `_scrml_effect` handle is
  // pushed onto `_disposers` so a subsequent variant change tears the
  // subscription down (the arm subtree is replaced via innerHTML — its cached
  // element handle goes stale, so the prior effect must stop firing). This is the
  // exact disposal contract the class:/attr-tpl loop above uses.
  if (wireableBinds.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { emitBindDirectiveBody, buildEnumVarMap, buildReactiveTypeMap } =
      require("./emit-bindings.ts") as {
        emitBindDirectiveBody: (bAttr: any, mkNode: any, opts: any) => string[];
        buildEnumVarMap: (fileAST: any) => Map<string, string>;
        buildReactiveTypeMap: (fileAST: any) => Map<string, string>;
      };
    const _armEnumVarMap = buildEnumVarMap(ctx.fileAST);
    const _armReactiveTypeMap = buildReactiveTypeMap(ctx.fileAST);
    // ss20 g-compound-bind: per-arm dotted `bind:value=@form.field` must also
    // retarget to the field's SOURCE cell (not a no-op deep-set on the derived
    // compound parent). Rebuild the compound-parent/leaf sets from ctx.fileAST
    // (cheap; once per arm wire fn) — same as the enum/type maps above.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { collectCompoundLeafTargets } =
      require("./reactive-deps.ts") as {
        collectCompoundLeafTargets: (fileAST: any) => { leafKeys: Set<string>; parentNames: Set<string> };
      };
    const { leafKeys: _armCompoundLeafKeys, parentNames: _armCompoundParentNames } =
      collectCompoundLeafTargets(ctx.fileAST);
    for (const binding of wireableBinds) {
      const bodyLines = emitBindDirectiveBody(binding.bindAttr, binding.bindNode, {
        // `_root`-rooted acquire: the arm subtree is mounted under `_root`, so
        // the bind placeholder lives inside it (NOT the document at large).
        acquire: (sel: string) => `${R}.querySelector('${sel}')`,
        // Disposal sink: push the effect handle onto `_disposers` so the
        // variant-change teardown stops the stale-element subscription.
        wrapEffect: (effectCall: string) => `${DS}.push(${effectCall})`,
        enumVarMap: _armEnumVarMap,
        reactiveTypeMap: _armReactiveTypeMap,
        encodingCtx: ctx.encodingCtx,
        compoundLeafKeys: _armCompoundLeafKeys,
        compoundParentNames: _armCompoundParentNames,
        // Pin the placeholder id captured at registration time (lockstep with
        // THIS arm-render's HTML, even when the engine re-renders the body).
        bindIdOverride: typeof binding.bindIdForArm === "string" ? binding.bindIdForArm : undefined,
      });
      for (const bl of bodyLines) lines.push(`  ${bl}`);
    }
  }

  // ---- Lift groups: run the arm's `${ … lift … }` blocks into their hosts ----
  for (const lift of wireableLifts) {
    const selector = lift.placeholderIds.map((id) => `[data-scrml-logic=${JSON.stringify(id)}]`).join(", ");
    lines.push(`  {`);
    lines.push(`    const ${EL} = ${R}.querySelector(${JSON.stringify(selector)});`);
    lines.push(`    if (${EL}) ${DS}.push(_scrml_lift_scoped_run(${EL}, ${lift.fnName}, [${armParams.join(", ")}]));`);
    lines.push(`  }`);
  }

  // ---- g-match-inside-each-row-cannot-see-the-row-variable — arm `<each>`s ----
  // An `<each>` in the arm body of a match inside an `<each>` row renders
  // through a file-scope fn that takes this arm's scope as parameters
  // (emit-each.ts emitArmScopedEachRenderFn). Run it against THIS arm's root
  // after every arm entry, under an effect so a change to its source (a row
  // field `g.items`, a cell) re-reconciles it; the effect is disposed with the
  // arm on the next variant switch.
  for (const se of scopedEaches) {
    lines.push(`  ${DS}.push(_scrml_effect(function() { ${se.fnName}(${[R, ...se.params].join(", ")}); }));`);
  }

  // ---- logic bindings bound to this arm's scope (see `armBoundLogic`) ----
  // The factory (emit-event-wiring) locates its element inside `_root`, applies
  // the binding under an effect, and returns a disposer (null when the element
  // is not in this arm's DOM).
  for (const b of armBoundLogic) {
    lines.push(`  { const ${D} = ${b.armLogicFactory}(${[R, ...armParams].join(", ")}); if (${D}) ${DS}.push(${D}); }`);
  }

  // ---- delegable events bound to this arm's scope (see `armDelegated`) ----
  // The handler is built by emit-event-wiring's own lowering as the hoisted
  // factory `armHandlerFactoryName(id)`; bind it to this arm's parameters here.
  for (const { binding, domEvent, mode } of armDelegated) {
    const eventName = binding.eventName as string;
    const factory = binding.armFactoryName as string;
    lines.push(`  {`);
    lines.push(`    const ${EL} = ${R}.querySelector('[data-scrml-bind-${eventName}=${JSON.stringify(binding.placeholderId)}]');`);
    lines.push(`    if (${EL}) {`);
    if (mode === "walker") {
      // Run by the document-level delegation walker of THIS chunk
      // (emit-event-wiring), at the same point of the walk a registry handler
      // would run. The property is chunk- and binding-owned (armWalkerPropName).
      const prop = JSON.stringify(binding.armWalkerProp as string);
      lines.push(`      ${EL}[${prop}] = ${factory}(${armParams.join(", ")});`);
      lines.push(`      ${DS}.push(function() { ${EL}[${prop}] = null; });`);
    } else {
      // An element listener, exactly like a row's own per-item handler.
      lines.push(`      const ${H} = ${guardDetachedListener(`${factory}(${armParams.join(", ")})`)};`);
      lines.push(`      ${EL}.addEventListener(${JSON.stringify(domEvent)}, ${H});`);
      lines.push(`      ${DS}.push(function() { ${EL}.removeEventListener(${JSON.stringify(domEvent)}, ${H}); });`);
    }
    lines.push(`    }`);
    lines.push(`  }`);
  }

  // ---- Event bindings: addEventListener + remover dispose ----
  // Reuse the same handlerExpr-shape logic as emit-event-wiring's main
  // event loop (Cases A/B/C for `handlerExpr`, plus the call-ref path).
  // Local lazy imports for the rewriters to avoid circular dependencies.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { rewriteBlockBody } = require("./emit-control-flow.ts") as {
    rewriteBlockBody: (
      raw: string,
      machineBindings?: any,
      engineCtx?: any,
    ) => string;
  };

  // Bug #6 (s83-a7, §51.0.F + §51.0.G + §51.0.H + §51.0.N + §51.0.O + §51.0.Q.1)
  // — engine context for arm-body event handlers. Without this, an event
  // handler INSIDE a non-initial engine arm (e.g. `<Error msg>` with
  // `<button onclick=${@phase = .Loading}/>`) silently bypasses the engine
  // write-guard once the dispatcher re-mounts the arm. Mirror the threading
  // done in `emit-event-wiring.ts:emitEventWiring` so arm-wire fn handlers
  // get the same correctness guarantees as the file-level handlers.
  //
  // Tree-shake: when the file has no `<engine>` declarations, all helpers
  // return null/empty and the EngineRewriteCtx becomes a no-op.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const _engineMod = require("./emit-engine.ts") as {
    buildEngineBindingsMap: (fileAST: any) => Map<string, any> | null;
    collectEngineVarNames: (fileAST: any) => Set<string>;
    collectEnginesWithHooks: (fileAST: any) => Set<string>;
    collectEnginesWithOnTimeout: (fileAST: any) => Set<string>;
    collectEnginesWithIdleWatchdog: (fileAST: any) => Set<string>;
    collectEnginesWithInternalRules: (fileAST: any) => Set<string>;
    collectEnginesWithHistory: (fileAST: any) => Set<string>;
  };
  const _eBindings = _engineMod.buildEngineBindingsMap(ctx.fileAST);
  const _eVarNames = _engineMod.collectEngineVarNames(ctx.fileAST);
  const _eHooks = _engineMod.collectEnginesWithHooks(ctx.fileAST);
  const _eOnTimeout = _engineMod.collectEnginesWithOnTimeout(ctx.fileAST);
  const _eIdle = _engineMod.collectEnginesWithIdleWatchdog(ctx.fileAST);
  const _eInternal = _engineMod.collectEnginesWithInternalRules(ctx.fileAST);
  const _eHistory = _engineMod.collectEnginesWithHistory(ctx.fileAST);
  // §51.0.S (S155 batch 3) — message-plane routing inputs for `.advance`
  // calls inside engine state-child render-body event handlers.
  const _eMsgArms = _engineMod.collectEnginesWithMessageArms(ctx.fileAST);
  const _eMsgVariants = _engineMod.collectEngineMessageVariants(ctx.fileAST);
  const _engineRewriteCtx =
    _eBindings != null || _eVarNames.size > 0
      ? {
          engineBindings: _eBindings,
          exprCtxExtras: {
            engineVarNames: _eVarNames.size > 0 ? _eVarNames : null,
            enginesWithHooks: _eHooks.size > 0 ? _eHooks : null,
            enginesWithOnTimeout: _eOnTimeout.size > 0 ? _eOnTimeout : null,
            enginesWithIdleWatchdog: _eIdle.size > 0 ? _eIdle : null,
            enginesWithInternalRules: _eInternal.size > 0 ? _eInternal : null,
            enginesWithHistory: _eHistory.size > 0 ? _eHistory : null,
            enginesWithMessageArms: _eMsgArms.size > 0 ? _eMsgArms : null,
            engineMessageVariants: _eMsgVariants.size > 0 ? _eMsgVariants : null,
            // s491 (§51.0.F) — an engine write inside a handler's function value.
            engineBindings: _eBindings,
          },
        }
      : null;
  const _engineExprCtxExtras = _engineRewriteCtx?.exprCtxExtras ?? {};

  function buildHandlerExpr(binding: any): string {
    if (binding.handlerExpr) {
      // S437 — a §5.2.3 multi-statement handler carries its PARSED statement
      // list (`handlerBlock.stmts`); handlerExprNode holds only the first
      // statement. Lower the nodes as a function body via the shared
      // emitHandlerStatementList. A 1-statement value has no handlerBlock.
      if (binding.handlerBlock && Array.isArray(binding.handlerBlock.stmts)) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { emitHandlerStatementList } = require("./emit-logic.ts") as {
          emitHandlerStatementList: (stmts: any[], extras: Record<string, unknown>) => string;
        };
        const blockBody = emitHandlerStatementList(binding.handlerBlock.stmts, {
          ..._engineExprCtxExtras,
          engineBindings: _engineRewriteCtx?.engineBindings ?? null,
        });
        return `function(_scrml_event) { ${blockBody} }`;
      }
      // Detect fn(params) { body } shorthand.
      const fnMatch = String(binding.handlerExpr).match(/^\s*fn\s*\(/);
      if (fnMatch) {
        // Find matching close-paren of param list, then the brace body.
        const raw = binding.handlerExpr as string;
        const parenOpen = raw.indexOf("(");
        let depth = 1;
        let i = parenOpen + 1;
        while (i < raw.length && depth > 0) {
          if (raw[i] === "(") depth++;
          else if (raw[i] === ")") depth--;
          if (depth === 0) break;
          i++;
        }
        const parenClose = i;
        const params = raw.slice(parenOpen + 1, parenClose).trim();
        const afterParen = raw.slice(parenClose + 1).trimStart();
        if (afterParen.startsWith("{")) {
          const braceOpen = parenClose + 1 + (raw.slice(parenClose + 1).length - afterParen.length);
          let bd = 1;
          let j = braceOpen + 1;
          while (j < raw.length && bd > 0) {
            if (raw[j] === "{") bd++;
            else if (raw[j] === "}") bd--;
            if (bd === 0) break;
            j++;
          }
          const body = raw.slice(braceOpen + 1, j).trim();
          // Bug #6 (s83-a7): thread engine ctx so `@engineVar = .X` +
          // `.advance(.X)` inside the body route through the write-guard path.
          return `function(${params}) { ${rewriteBlockBody(body, null, _engineRewriteCtx)}; }`;
        }
      }
      // Arrow function — use as-is via emitExprField rewrite.
      const isArrow =
        /^\s*\([^)]*\)\s*=>/.test(binding.handlerExpr) ||
        /^\s*[\w$_][\w$_0-9]*\s*=>/.test(binding.handlerExpr);
      if (isArrow) {
        // Bug #6 (s83-a7): thread engine ctx into the EmitExprContext so
        // `.advance(.X)` inside the arrow body dispatches to the C13 path.
        return emitExprField(binding.handlerExprNode, binding.handlerExpr, {
          mode: "client",
          ..._engineExprCtxExtras,
        });
      }
      // Plain expression / statement — rewrite + wrap.
      // Bug #6 (s83-a7): when handlerExprNode is a single non-assignment
      // expression, prefer the structured emit path so C13 `.advance(.X)`
      // detection fires (the string-rewrite fallback doesn't have it).
      const exprNode = binding.handlerExprNode as { kind?: string } | undefined;
      if (exprNode && exprNode.kind !== "assign" && exprNode.kind !== "lambda") {
        const sbody = emitExprField(binding.handlerExprNode, binding.handlerExpr, {
          mode: "client",
          ..._engineExprCtxExtras,
        });
        return `function(_scrml_event) { ${sbody}; }`;
      }
      const rewritten = rewriteBlockBody(binding.handlerExpr, null, _engineRewriteCtx);
      const isBareRef = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(rewritten.trim());
      const body = isBareRef ? `${rewritten}()` : rewritten;
      return `function(_scrml_event) { ${body}; }`;
    }
    // call-ref path: handler name + args. Server-fn name resolution via
    // fnNameMap is not available in this scope; rely on the ORIGINAL name
    // (which may be a server-fn — that's a documented limitation for the
    // arm-body case; the typical event-handler pattern is `fn`-shorthand
    // or arrow forms above). For safety, fall back to invoking the named
    // handler with the supplied args plus an `event` last positional when
    // no args were given.
    const handlerName = String(binding.handlerName);
    const argNodes = binding.handlerArgExprNodes;
    const args = (binding.handlerArgs || []).map((a: unknown, idx: number) => {
      if (typeof a === "string") return emitExprField(argNodes?.[idx], a, { mode: "client", ...lateEngineFacts(_engineExprCtxExtras) });
      const node = a as Record<string, unknown> | null;
      if (node && (node as any).kind === "string-literal") return JSON.stringify((node as any).value);
      if (node && (node as any).kind === "number-literal") return String((node as any).value);
      if (node && (node as any).kind === "variable-ref") {
        return `_scrml_reactive_get(${JSON.stringify(((node as any).name || "").replace(/^@/, ""))})`;
      }
      if (node && typeof (node as any).value !== "undefined") return JSON.stringify((node as any).value);
      return String(a);
    }).join(", ");
    const callArgs = args.length === 0 ? "_scrml_event" : args;
    const domEvent = String(binding.eventName || "").replace(/^on/, "");
    const preventLine = domEvent === "submit" ? "_scrml_event.preventDefault(); " : "";
    // A5-6 Feature 1 (§51.0.M name= extension, S79). Mirror the
    // emit-event-wiring.ts call-ref recognition for non-delegable events
    // (e.g. `<input onfocus=cancelTimer("X")>` inside an arm body). Same
    // semantics: cancelTimer + arm context + string-literal first arg →
    // lower to `_scrml_engine_clear_named_timer(...)`.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { maybeLowerCancelTimerCallRef } = require("./emit-engine.ts") as {
      maybeLowerCancelTimerCallRef: (
        handlerName: string,
        handlerArgs: ReadonlyArray<unknown>,
        engineArm: string | null | undefined,
      ) => string | null;
    };
    const lowered = maybeLowerCancelTimerCallRef(
      handlerName, binding.handlerArgs || [], binding.engineArm as string | undefined,
    );
    if (lowered !== null) {
      return `function(_scrml_event) { ${preventLine}${lowered}; }`;
    }
    return `function(_scrml_event) { ${preventLine}${handlerName}(${callArgs}); }`;
  }

  for (const binding of wireableEvents) {
    const placeholderId = binding.placeholderId as string;
    const eventName = binding.eventName as string; // e.g. "onfocus"
    const domEvent = eventName.replace(/^on/, "");
    // S454 (bryan: "a yes, b yes, root fix") — §19.6.8 B7: every handler's
    // rejection reaches the logging surface, whatever its form and whatever
    // site registers it. This in-arm, NON-delegable registration never
    // coloured its handler (a 16th listener-registration site the S453
    // inventory missed), so an async callee was fired unobserved — and a
    // `${ if (isOk(1)) {…} }` handler here tested a Promise, the s441 class
    // the page-level emitter closed. Colour it under the active client
    // emission exactly as the page-level / row / lift emitters do, with the
    // same statement-list options (`colorActiveHandler`): async calls are
    // awaited inside the S453 rejection arm; a handler with no async call is
    // returned verbatim (byte-identical). Handler text here carries AUTHOR
    // names (the post-fn-name-mangle pass renames them), which is what the
    // colouring resolves. Coloured ONCE, here — `buildHandlerExpr` stays a
    // pure lowering.
    const handlerExpr = colorActiveHandler(
      buildHandlerExpr(binding),
      binding.span,
      {
        ...activeHandlerStatementListColor(binding.handlerBlock?.stmts),
        boundaryId: `${eventName} ${placeholderId}`,
      },
    );
    const dataAttr = `data-scrml-bind-${eventName}`;
    lines.push(`  {`);
    lines.push(`    const ${EL} = ${R}.querySelector('[${dataAttr}=${JSON.stringify(placeholderId)}]');`);
    lines.push(`    const ${H} = ${guardDetachedListener(handlerExpr)};`);
    lines.push(`    if (${EL}) {`);
    lines.push(`      ${EL}.addEventListener(${JSON.stringify(domEvent)}, ${H});`);
    lines.push(`      ${DS}.push(function() { ${EL}.removeEventListener(${JSON.stringify(domEvent)}, ${H}); });`);
    lines.push(`    }`);
    lines.push(`  }`);
  }

  // Dispose: tear down all _scrml_effect handles + event-listener removers.
  // Wrapped in try/catch per-disposer — defensive against partial failures
  // (a runtime dispose that throws shouldn't strand the others).
  lines.push(`  return function() { for (const _d of ${DS}) { try { _d(); } catch (_e) {} } };`);
  lines.push(`}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build a variant-guarded markup render dispatcher for the given arms.
 *
 * Tree-shake: when ALL `arms[].body` arrays are empty, returns the empty
 * triple. Consumer should short-circuit and emit only its mount-position
 * marker comment (Q4).
 *
 * **Dispatcher mechanism — `_scrml_reactive_subscribe`, NOT `_scrml_effect`.**
 * Choice rationale: `_scrml_effect` runs the body ONCE at module init (to
 * track deps) and again on every dep change. The init-time run would call
 * `_mount.innerHTML = render_<initial>()`, REPLACING the static initial-arm
 * HTML emitted by the consumer at the engine's source position. The
 * file-level `emit-reactive-wiring.ts` pass runs at module-init AFTER our
 * dispatcher and caches `document.querySelector(...)` handles for every
 * `data-scrml-logic` placeholder — handles which would already point at
 * detached DOM nodes from the dispatcher's init-time replace. Net effect:
 * no reactive `${@cell}` interp inside arm bodies works at all, even for
 * the initial arm.
 *
 * `_scrml_reactive_subscribe(varName, fn)` fires ONLY on subsequent `set`
 * calls — never at init. To wire the initial arm at module init, the
 * dispatcher emission ALSO emits a `DOMContentLoaded` block that fires
 * the dispatcher once with the initial variant value. Per-arm wire
 * functions handle re-binding `${@cell}` interpolation + non-delegable
 * event handlers AFTER each `innerHTML` replace, with prior-arm dispose
 * called before re-render for idempotency (no leaked subscriptions, no
 * double-bind on re-render of the same variant).
 */
export function emitVariantGuardedRender(
  variantExprAccessor: () => string,
  arms: VariantArm[],
  ctx: CompileContext,
  opts: VariantGuardOptions,
): VariantGuardOutput {
  const allEmpty = arms.every((a) => !a.body || a.body.length === 0);
  if (allEmpty) {
    return { mountElementHtml: "", renderFunctionsJs: "", dispatcherJs: "" };
  }

  const idPrefix = opts.idPrefix;
  const mountAttr = opts.mountAttr ?? "data-scrml-engine-mount";
  const renderFnPrefix = opts.renderFnPrefix ?? "_scrml_engine";

  // g-match-inside-each-row-cannot-see-the-row-variable — row-scope names (only
  // meaningful for an item-scoped dispatch; see VariantGuardOptions).
  const rowScopeParams = opts.itemScopedDispatch === true && Array.isArray(opts.rowScopeParams)
    ? opts.rowScopeParams
    : [];
  // Per arm, the row names its payload bindings do not shadow.
  const armRowScope = (arm: VariantArm): string[] =>
    rowScopeParams.filter((n) => !arm.payloadBindings.includes(n));

  // ---------------- Render functions ----------------
  const renderFnLines: string[] = [];
  for (const arm of arms) {
    if (!arm.body || arm.body.length === 0) {
      // Empty-body arm — emit a no-arg render that returns "".
      // Keeps dispatcher uniform without an extra branch.
      const fnName = `${renderFnPrefix}_${idPrefix}_render_${arm.tag}`;
      const lines: string[] = [];
      const params = arm.payloadBindings.join(", ");
      lines.push(`function ${fnName}(${params}) {`);
      lines.push(`  return "";`);
      lines.push(`}`);
      renderFnLines.push(lines.join("\n"));
      continue;
    }
    const fnName = `${renderFnPrefix}_${idPrefix}_render_${arm.tag}`;
    // Phase A10 (S78, 2026-05-10) — pass armContextId so
    // emitArmRenderFunction tags bindings with `engineArm = "<varName>:<armTag>"`.
    const armContextId = `${idPrefix}:${arm.tag}`;
    renderFnLines.push(emitArmRenderFunction(fnName, arm, ctx, armContextId, [...arm.payloadBindings, ...armRowScope(arm)]));
  }
  const renderFunctionsJs = renderFnLines.join("\n\n");

  // engine-gated-each-populate (S153) — does ANY arm's render output contain an
  // each-mount? An <each> inside a NON-initial arm renders its parse-safe mount
  // FENCE as part of the arm's render-fn HTML string (`<!--scrml-each:N-->` — the
  // foster-safe comment anchor, Approach A-unified). That mount is absent from the
  // DOM until the arm is entered; the each render fn registered itself in
  // `_scrml_each_renderers` at module-init but bailed (mount absent) after
  // establishing its reactive dep. So after the dispatcher writes an arm's
  // innerHTML + wires it, we must call `_scrml_remount_each(_mount)` to walk the
  // freshly-mounted subtree (SHOW_COMMENT TreeWalker) and invoke the renderer(s)
  // for any each-mount now present. Detecting via the emitted render HTML is robust
  // to arbitrary nesting AND self-gates the runtime helper: an each-mount fence in
  // the render output means an <each> exists in the file, which forces the
  // `reconciliation` runtime chunk (where `_scrml_remount_each` lives) to ship — so
  // the call is never emitted against an absent helper. The marker MUST match the
  // NEW fence string emitted by emitEachMountHtml (`scrml-each:`); the old
  // `data-scrml-each-mount` attribute is gone for the static mount (the nested-each
  // div still uses it but is created at runtime, never in this render HTML string).
  // Covers BOTH the engine dispatcher AND the block-form `<match>` dispatcher.
  const hasEachMount = renderFunctionsJs.includes("scrml-each:");

  // ---------------- Per-arm wire functions ----------------
  // Phase A10 (S78, 2026-05-10) — for each arm, emit a wire function that
  // takes the mount root (the new innerHTML's owning element after the
  // dispatcher's innerHTML replace) and re-establishes reactive
  // subscriptions + non-delegable event listeners for placeholders inside
  // the arm body. Returns a dispose function that tears down the bindings.
  //
  // Emit ALL arm wire fns (even empty arms) so the dispatcher can
  // unconditionally call them — empty arms get a no-op wire fn returning
  // a no-op dispose. This keeps the dispatcher branch-uniform.
  const wireFnLines: string[] = [];
  for (const arm of arms) {
    const wireFnName = `${renderFnPrefix}_${idPrefix}_wire_${arm.tag}`;
    const armContextId = `${idPrefix}:${arm.tag}`;
    // B1 (§51.0.B.1) — pass payload bindings to wire fn so `el.textContent =
    // <binding>` expressions resolve as bound parameters, not free vars.
    wireFnLines.push(emitArmWireFunction(
      wireFnName, armContextId, ctx, arm.payloadBindings, armRowScope(arm), arm.scopedEaches ?? [],
      opts.itemScopedDispatch === true,
    ));
  }
  const wireFunctionsJs = wireFnLines.join("\n\n");

  // ---------------- Mount element ----------------
  // Single-element slot the dispatcher writes innerHTML into. The Q4
  // marker comment is preserved by the consumer (engine emits it
  // adjacent to this element). Mount-attr identifies the variant cell
  // for debug + future re-binding work.
  //
  // NOTE: Consumers that want the initial-arm body to render at module
  // init time (so `${@cell}` interpolations are bound by file-level
  // reactive-wiring) should call `emitInitialArmHtmlForMount(arms,
  // initialTag, ctx)` separately and inject the result inside the mount
  // div via the file-level HTML pass. The helper here only emits the
  // empty mount slot; the consumer's HTML emission code is responsible
  // for placing the initial arm's body inside it.
  const mountElementHtml = `<div ${mountAttr}="${idPrefix}"></div>`;

  // ---------------- Dispatcher ----------------
  // Two wiring shapes — see VariantGuardOptions.variantSubscribeName JSDoc
  // above for the rationale.
  //
  //   Shape A (variantSubscribeName non-null) — `_scrml_reactive_subscribe`:
  //     Fires only on `set`, not at init. Initial-arm HTML emitted by the
  //     consumer at the mount slot is left intact, file-level reactive-
  //     wiring binds correctly to its placeholders, initial-arm interp is
  //     fully reactive. Used by engines (always pass `meta.varName`).
  //
  //   Shape B (variantSubscribeName null) — `_scrml_effect`:
  //     Fires at init too; auto-tracks deps. Caller must reconcile init
  //     render with consumer-emitted static initial HTML, OR accept that
  //     init render replaces the static HTML and breaks file-level
  //     reactive bindings. Reserved for future match-block-form consumer
  //     when `on=` is a non-cell expression.
  const subscribeName = opts.variantSubscribeName ?? null;
  // A derived-cell scrutinee keeps `subscribeName` (for `_armCellName`) but wires
  // via an effect on the derived accessor — `_scrml_reactive_subscribe` never
  // fires on a derived recompute (g-match-on-derived-cell-scrutinee-frozen).
  const derivedScrutinee = opts.derivedScrutinee === true;
  // GITI-031 (2026-06-23) -- Shape-A member-access sub-path suffix (e.g.
  // ".state"). When non-empty, the subscribe callback receives the WHOLE
  // subscribed-cell value and the DOMContentLoaded init-fire reads the whole
  // cell, so both apply this suffix to reach the enum-variant discriminant.
  const subPath = opts.subscribeSubPath ?? "";
  // R28-1b (S143) — item-scoped dispatch (block-form match inside <each>).
  // In this mode the dispatcher takes the mount element as a parameter (one
  // mount per item, created by the each factory) and isolates dispose state
  // per-mount (sibling items must not share a module-scope dispose handle).
  const itemScoped = opts.itemScopedDispatch === true;
  // Per-mount dispose key — stored on the mount element so each `<li>`'s match
  // keeps its own wiring dispose. Keyed by idPrefix so distinct match-blocks
  // on the same mount element (none today, but defensive) don't collide.
  const itemDisposeKey = `__scrml_match_dispose_${idPrefix}`;
  // In module-scope mode the dispose handle is a module-scope `let`. In
  // item-scoped mode it is a per-mount property so the teardown / re-wire
  // lines below ("if (<disposeVar>) ..." + "<disposeVar> = wireFn(...)")
  // operate on THIS item's dispose, not a shared one. Both forms are valid
  // assignment targets, so the downstream emission is identical.
  // g-arm-directive-binding-reads-arm-name (round 2) — the dispatch fn's own
  // names share a scope with the row names it takes as parameters (item-scoped
  // mode). A row alias spelled like one of them (`as _v`, `as _mount`) was a
  // duplicate parameter or was shadowed by the internal; a colliding internal
  // takes a `_scrml_arm`-prefixed spelling — always (s457 capture: the user's
  // top-level names reach this scope too).
  const dispLocal = (n: string): string => `_scrml_arm${n}`;
  const MT = dispLocal("_mount");
  const VV = dispLocal("_v");
  const TG = dispLocal("_tag");
  const DT = dispLocal("_data");
  const RS = dispLocal("_rs");
  const LS = dispLocal("_ls");
  const disposeVar = (opts.itemScopedDispatch === true)
    ? `${MT}[${JSON.stringify(itemDisposeKey)}]`
    : `_${renderFnPrefix}_${idPrefix}_dispose`;
  const dispatchFnName = `_${renderFnPrefix}_${idPrefix}_dispatch`;
  const dispatcherLines: string[] = [];

  if (!itemScoped) {
    // Phase A10 (S78, 2026-05-10) — module-scope dispose handle for the
    // currently-mounted arm. Holds the dispose fn returned by the arm's
    // wire function. null when no arm is currently wired (initial state, or
    // after teardown without re-render).
    dispatcherLines.push(`let ${disposeVar} = null;`);
  }

  // The dispatcher body is factored into a named function so it can be
  // invoked from BOTH the variant-change subscriber AND the
  // DOMContentLoaded initial-fire block below. In item-scoped mode it takes
  // the per-item mount element as a parameter instead of querying for the
  // single module-scope mount.
  if (itemScoped) {
    dispatcherLines.push(`function ${dispatchFnName}(${[MT, VV, ...rowScopeParams].join(", ")}) {`);
    dispatcherLines.push(`  if (!${MT}) return;`);
  } else {
    dispatcherLines.push(`function ${dispatchFnName}(${VV}) {`);
    dispatcherLines.push(`  const ${MT} = _scrml_g.document.querySelector('[${mountAttr}="${idPrefix}"]');`);
    dispatcherLines.push(`  if (!${MT}) return;`);
  }
  // Same-value short-circuit — skip the dispose + innerHTML rebuild when the value
  // is UNCHANGED (=== holds for enum unit-variant string tags). A payload-bearing
  // variant is a fresh tagged-object each dispatch (=== fails) so it correctly still
  // rebuilds. Prevents a per-item reconcile effect (the S380 per-item-<match> fix)
  // from tearing down + re-parsing an UNCHANGED arm on every list update — which
  // would lose focus/selection/nested state in that arm and waste re-parse work.
  // A fresh mount (remount / new row node) has no cached value → renders normally.
  if (rowScopeParams.length > 0) {
    // g-match-inside-each-row-cannot-see-the-row-variable — the arm is wired
    // against the row-scope VALUES passed in, so "unchanged" must also mean the
    // same row item(s). A same-key replace resolves to a NEW item object with,
    // possibly, the same variant: re-render so the arm reads the new item.
    // (Identity is stable across an unrelated reconcile pass — the resolver
    // returns the cached deep-reactive proxy of the same backing object — so
    // push / remove / reorder still short-circuit.)
    const lastVKey = JSON.stringify(`__scrml_match_lastv_${idPrefix}`);
    const lastSKey = JSON.stringify(`__scrml_match_lasts_${idPrefix}`);
    dispatcherLines.push(`  const ${RS} = [${rowScopeParams.join(", ")}];`);
    dispatcherLines.push(`  const ${LS} = ${MT}[${lastSKey}];`);
    dispatcherLines.push(`  if (${MT}[${lastVKey}] === ${VV} && ${LS} && ${rowScopeParams.map((_, i) => `${LS}[${i}] === ${RS}[${i}]`).join(" && ")}) return;`);
    dispatcherLines.push(`  ${MT}[${lastVKey}] = ${VV};`);
    dispatcherLines.push(`  ${MT}[${lastSKey}] = ${RS};`);
  } else {
    dispatcherLines.push(`  if (${MT}[${JSON.stringify(`__scrml_match_lastv_${idPrefix}`)}] === ${VV}) return;`);
    dispatcherLines.push(`  ${MT}[${JSON.stringify(`__scrml_match_lastv_${idPrefix}`)}] = ${VV};`);
  }
  // Variant tag extraction. Unit variants live as bare string tags ("Idle");
  // payload-bearing variants live as `{ variant: "X", data: { fieldName: val } }`
  // tagged-objects per SPEC §51.3.2 / emit-client.ts:emitEnumVariantObjects.
  // The dispatcher handles both shapes uniformly:
  //   - bare string  → use as the tag
  //   - object       → extract `.variant` as the tag and `.data` as the payload
  // S95 Bug 2 fix — the previous shape (`_v.tag` / Array `_v.payload`) was a
  // never-realized placeholder; payload-bearing engines never reached the
  // dispatcher because the upstream codegen bug crashed earlier
  // (`"Variant"(args)` calling a string).
  //
  // §55.10-L4 — ValidationError values (the `<match for=ValidationError
  // on=@field.errors[0]>` escape hatch, §55.9) are produced by the validator
  // runtime as `{ tag: "Required", ...flatPayload }`, discriminated by `.tag`
  // (NOT the enum-object `.variant`). Fall back to `.tag` so the escape hatch
  // dispatches on the ValidationError variant. Standard enum values never carry
  // `.tag`, so the fallback is inert for them. ValidationError payload is flat
  // fields (`.predicate`, `.threshold`, …) rather than a `.data` sub-object, so
  // `_data` stays null for these (the canonical L4 arms render static strings).
  dispatcherLines.push(`  const ${TG} = (typeof ${VV} === "object" && ${VV} !== null && typeof ${VV}.variant === "string") ? ${VV}.variant : (typeof ${VV} === "object" && ${VV} !== null && typeof ${VV}.tag === "string") ? ${VV}.tag : ${VV};`);
  dispatcherLines.push(`  const ${DT} = (typeof ${VV} === "object" && ${VV} !== null && ${VV}.data && typeof ${VV}.data === "object") ? ${VV}.data : null;`);
  // Tear down the prior arm's wiring before the innerHTML replace so
  // _scrml_effect callbacks don't fire against detached spans (memory
  // hygiene). Idempotent — calling dispose twice is a no-op (the runtime
  // sets `disposed = true` on first call).
  dispatcherLines.push(`  if (${disposeVar}) { ${disposeVar}(); ${disposeVar} = null; }`);
  // S469 — a module-scope mount can hold the INITIAL arm as static HTML whose `<each>`
  // rows were rendered at boot, before any dispatch: no arm scope owns them, so the
  // dispose above does not reach them. Release them before the innerHTML replace. (An
  // item-scoped mount is created empty by its row factory; every arm it ever holds is
  // wired inside an arm scope.)
  if (!itemScoped && hasEachMount) {
    dispatcherLines.push(`  _scrml_release_rows(${MT});`);
  }

  // Switch on tag, call matching render fn + wire fn.
  //
  // S109 Match block-form Phase 5 — wildcard `<_>` explicit render. When
  // `opts.defaultArmTag` is set, the arm with that tag is the catch-all:
  // it is emitted as a final `else { ... }` branch (renders whenever no
  // named arm matched), NOT as an `else if (_tag === ...)`. Engines never
  // set defaultArmTag (state-children are exhaustive); only the match-block
  // consumer passes it for `<_>` arms. The default arm is filtered out of
  // the if/else-if chain here and emitted below the loop.
  // S469 (g-row-and-arm-effect-scopes-never-disposed) — the arm is wired INSIDE its own
  // owner scope (`_scrml_arm_scope`, runtime scope chunk), a child of the scope that
  // owns the mount (the row, for an item-scoped dispatch). Everything the wiring
  // creates — the wire fn's effects, the rows an `<each>` in the arm renders now or on
  // a later pass, an inner engine's arm — is owned by that scope, and the handle stored
  // in `disposeVar` destroys it: an arm switch, the row-scoped `if=` teardown and the
  // removal of the enclosing row all tear the WHOLE arm down, not just the wire fn's
  // own bindings.
  const pushArmWiring = (wireCall: string, postMountJs: string | undefined): void => {
    dispatcherLines.push(`    ${disposeVar} = _scrml_arm_scope(${MT}, () => {`);
    dispatcherLines.push(`      const _scrml_arm_wired = ${wireCall};`);
    // engine-gated-each-populate (S153) — populate each-mounts in the freshly
    // mounted arm subtree. See the `hasEachMount` comment above.
    if (hasEachMount) {
      dispatcherLines.push(`      _scrml_remount_each(${MT});`);
    }
    // A5-7 Wave 2.4 (§51.0.Q.1, Bug #2) — postMountJs injection point.
    // The engine consumer populates this for composite arms with inner-
    // engine init / history-restore logic. Branch-uniform skip when arm
    // is non-composite (postMountJs is undefined or empty). Inside the arm
    // scope, so the inner engine's arm is owned by this arm.
    if (typeof postMountJs === "string" && postMountJs.length > 0) {
      for (const ln of postMountJs.split("\n")) {
        if (ln.length > 0) dispatcherLines.push(`      ${ln}`);
        else dispatcherLines.push("");
      }
    }
    dispatcherLines.push(`      return _scrml_arm_wired;`);
    dispatcherLines.push(`    });`);
  };

  const defaultArmTag = opts.defaultArmTag;
  const switchArms = defaultArmTag
    ? arms.filter((a) => a.tag !== defaultArmTag)
    : arms;
  const defaultArm = defaultArmTag
    ? arms.find((a) => a.tag === defaultArmTag)
    : undefined;

  for (let i = 0; i < switchArms.length; i++) {
    const arm = switchArms[i];
    const fnName = `${renderFnPrefix}_${idPrefix}_render_${arm.tag}`;
    const wireFnName = `${renderFnPrefix}_${idPrefix}_wire_${arm.tag}`;
    const head = i === 0 ? `if` : `else if`;
    // Pass payload as named-field lookups: `_data && _data["<bindingName>"]`.
    // Per SPEC §51.3.2 (Implementation notes S22) the runtime data shape is
    // `{ fieldName: value }` — keyed by the variant's declared field names.
    // The state-child's bareword attrs (e.g. `<Dragging id>`) ARE those field
    // names by §51.3.2 (named bindings name the field directly). When the
    // runtime value is a bare string tag (unit variant), `_data` is null
    // and the lookup chain produces `undefined` — passing `undefined` to a
    // unit-variant arm's render fn is a no-op (the render fn doesn't read it).
    //
    // S95 Bug 2 — the previous shape (`_payload[<index>]` Array lookup) was
    // never realized at runtime; the upstream codegen bug crashed before any
    // payload-bearing variant value reached the dispatcher.
    // B1 (§51.0.B.1) — extract by FIELD name (declaration order) when
    // payloadFieldNames is provided; fall back to binding name otherwise
    // (legacy path: assumes binding name = field name). The local binding
    // name passed into render-/wire-fn params is `payloadBindings[i]` per
    // SPEC §51.0.B.1 positional-binding-by-position-not-by-name semantics.
    const lookupKeys = (Array.isArray(arm.payloadFieldNames) && arm.payloadFieldNames.length === arm.payloadBindings.length)
      ? arm.payloadFieldNames
      : arm.payloadBindings;
    const args = lookupKeys
      .map((key) => `${DT} && ${DT}[${JSON.stringify(key)}]`)
      .join(", ");
    // B1 (§51.0.B.1) — wire-fn receives `_mount` PLUS the same payload args
    // the render fn received. Without this, expressions like `${rows}`
    // inside the arm body resolve `rows` as a free variable in the wire-fn
    // scope → runtime ReferenceError. Mirror the render-fn args.
    // g-match-inside-each-row-cannot-see-the-row-variable — then the row-scope
    // names this arm's payload bindings do not shadow (the wire fn's trailing
    // params, in the same order).
    const wireArgs = [MT, ...(args.length > 0 ? [args] : []), ...armRowScope(arm)].join(", ");
    dispatcherLines.push(`  ${head} (${TG} === ${JSON.stringify(arm.tag)}) {`);
    dispatcherLines.push(`    ${MT}.innerHTML = ${fnName}(${args});`);
    pushArmWiring(`${wireFnName}(${wireArgs})`, arm.postMountJs);
    dispatcherLines.push(`  }`);
  }
  // S109 — wildcard `<_>` default branch. When `opts.defaultArmTag` named an
  // arm, emit it here as the catch-all: `else { ... }` when there are named
  // arms above, or an unconditional block when the match-block has ONLY a
  // wildcard arm (legal but unusual — renders the wildcard for every value).
  // The default arm carries no payload bindings, so the render fn is called
  // with no args and the wire fn receives only `_mount`.
  //
  // g-match-empty-wildcard-no-clear (S236) — the else branch is emitted even
  // when the wildcard body is EMPTY (`<_ : "">`, the §55.10 L4 escape-hatch
  // shape). An empty-body arm still has a `render_${tag}()` that returns "" +
  // a no-op `wire_${tag}()` (emitted above for every arm), so the else clears
  // the mount (`_mount.innerHTML = ""`). Without it, transitioning TO the empty
  // wildcard leaves the previously-rendered arm content stale in the DOM.
  // (Named arms already clear via their unconditional `if (_tag === …)` branch;
  // only the wildcard default was gated on a non-empty body.)
  if (defaultArm) {
    const dfnName = `${renderFnPrefix}_${idPrefix}_render_${defaultArm.tag}`;
    const dwireFnName = `${renderFnPrefix}_${idPrefix}_wire_${defaultArm.tag}`;
    if (switchArms.length > 0) {
      dispatcherLines.push(`  else {`);
    } else {
      // Only-a-wildcard match-block — no `if` above to attach `else` to.
      dispatcherLines.push(`  {`);
    }
    dispatcherLines.push(`    ${MT}.innerHTML = ${dfnName}();`);
    // The wildcard arm carries no postMountJs (engines never set defaultArmTag).
    pushArmWiring(`${dwireFnName}(${[MT, ...armRowScope(defaultArm)].join(", ")})`, undefined);
    dispatcherLines.push(`  }`);
  }
  // No default branch when defaultArmTag is unset — when _tag does not match
  // any arm, the mount keeps its previous content. Conservative behavior;
  // consumers that want a fallback either set `opts.defaultArmTag` (match
  // block-form `<_>`) or add an arm with the appropriate tag.
  dispatcherLines.push(`}`);

  // §17.1.2 (S469) — the per-mount teardown a row-scoped `<match if=…>` gate calls
  // when its condition is false (see VariantGuardOptions.itemScopedTeardown). The
  // arm is UNMOUNTED, not hidden: its wiring is disposed (the same call an arm switch
  // makes above), its nodes are removed, and the mount's last value / row scope are
  // forgotten, so the same-value short-circuit cannot skip the re-render when the
  // condition turns true again.
  if (itemScoped && opts.itemScopedTeardown === true) {
    const teardownFnName = `_${renderFnPrefix}_${idPrefix}_teardown`;
    dispatcherLines.push(`function ${teardownFnName}(${MT}) {`);
    dispatcherLines.push(`  if (!${MT}) return;`);
    dispatcherLines.push(`  if (${disposeVar}) { ${disposeVar}(); ${disposeVar} = null; }`);
    dispatcherLines.push(`  ${MT}.replaceChildren();`);
    dispatcherLines.push(`  delete ${MT}[${JSON.stringify(`__scrml_match_lastv_${idPrefix}`)}];`);
    if (rowScopeParams.length > 0) {
      dispatcherLines.push(`  delete ${MT}[${JSON.stringify(`__scrml_match_lasts_${idPrefix}`)}];`);
    }
    dispatcherLines.push(`}`);
  }

  // R28-1b (S143) — item-scoped mode emits NO module-scope trigger. The each
  // per-item factory calls `<dispatchFnName>(_itemMountEl, <iterVar>.<disc>)`
  // once per item with the live per-item discriminant, and the each render fn
  // re-runs (via `_scrml_effect_static`) on collection change, re-dispatching
  // every item against its current value. A module-scope `_scrml_effect` /
  // `_scrml_reactive_subscribe` / DOMContentLoaded block keyed on the `on=`
  // expression would reference the per-item iter var at module scope (where it
  // is undefined) — the exact defect this fix removes.
  if (!itemScoped) {
    // Subscribe to variant changes — fires on set, not at init.
    if (subscribeName !== null && derivedScrutinee) {
      // Derived-cell scrutinee — wire via an effect on the derived accessor (a
      // plain reactive_subscribe never fires on a derived recompute). The effect
      // fires at init too, so no separate DOMContentLoaded init-fire below.
      dispatcherLines.push(`_scrml_effect(function() {`);
      dispatcherLines.push(`  ${dispatchFnName}(${variantExprAccessor()});`);
      dispatcherLines.push(`});`);
    } else if (subscribeName !== null) {
      // Shape A — subscribe-only, fires on set, not at init.
      // GITI-031 — when on= is a member-access (`@cell.state`), the subscribe
      // callback fires with the WHOLE cell value, so wrap the dispatch to apply
      // the sub-path. A bare `@cell` ref (subPath === "") passes the dispatch
      // fn directly — the cell value IS the variant.
      if (subPath) {
        dispatcherLines.push(`_scrml_reactive_subscribe(${JSON.stringify(subscribeName)}, function(_cv) { ${dispatchFnName}((_cv)${subPath}); });`);
      } else {
        dispatcherLines.push(`_scrml_reactive_subscribe(${JSON.stringify(subscribeName)}, ${dispatchFnName});`);
      }
    } else {
      // Shape B — effect, fires at init too. Tracks deps via runtime
      // _scrml_effect_stack on the variantExprAccessor() read.
      dispatcherLines.push(`_scrml_effect(function() {`);
      dispatcherLines.push(`  ${dispatchFnName}(${variantExprAccessor()});`);
      dispatcherLines.push(`});`);
    }
  }

  // Phase A10 (S78, 2026-05-10) — initial-fire at DOMContentLoaded so the
  // initial-arm body (already in static HTML at module init) gets its
  // `${@cell}` interpolation + non-delegable events wired. Without this
  // bridge the subscribe-only Shape A would never wire the initial arm
  // (subscribe doesn't fire on initial registration). Shape B's effect
  // fires at init so the DOMContentLoaded block is redundant for it but
  // harmless (the `if (${disposeVar}) dispose()` branch tears down the
  // first wire, then re-wires fresh — same result).
  // Item-scoped mode has no module-init DOMContentLoaded fire either — the
  // each factory dispatches every item explicitly at create/reconcile time.
  if (!itemScoped && subscribeName !== null && !derivedScrutinee) {
    // navigate-wave1c — the initial dispatch defers to DOMContentLoaded on an
    // ordinary page load (unchanged). When this dispatcher's chunk is INJECTED
    // after boot (a cross-chunk soft-nav loading a route whose content carries an
    // engine/match), DOMContentLoaded has already fired, so the runtime-set
    // `_scrml_chunk_loading` flag routes it to an immediate dispatch — otherwise
    // the route's initial arm would render frozen. Two `if`s (no `else {`) so the
    // dispatcher body never contains an `else {` a match-block default-arm
    // regression grep would trip. GITI-031 — the Shape-A member-access `subPath`
    // makes the init-fire dispatch on the enum-variant discriminant (`""` for a
    // bare `@cell`).
    dispatcherLines.push(`(function() {`);
    dispatcherLines.push(`  var _fire = function() { ${dispatchFnName}(_scrml_reactive_get(${JSON.stringify(subscribeName)})${subPath}); };`);
    dispatcherLines.push(`  var _eager = typeof _scrml_chunk_loading !== "undefined" && _scrml_chunk_loading;`);
    dispatcherLines.push(`  if (_eager) { _fire(); }`);
    // `{ once: true }` (S345 gate-boot-listener-fix): production-identical
    // (DOMContentLoaded fires once per document); auto-removes the init-fire
    // listener so it can never re-fire stale against a longer-lived document.
    dispatcherLines.push(`  if (!_eager && typeof _scrml_g.document !== "undefined") { _scrml_g.document.addEventListener("DOMContentLoaded", _fire, { once: true }); }`);
    dispatcherLines.push(`})();`);
  }

  // §17.1 — register a REMOUNT thunk keyed by this dispatcher's mount id.
  //
  // The dispatcher resolves its mount ONCE (`document.querySelector`) and returns
  // early when it is absent. Inside an `if=` subtree the mount begins life in a
  // `<template>`, so that lookup finds nothing and — before this — nothing ever
  // re-dispatched when the subtree mounted: the block stayed empty forever, with
  // no diagnostic. Measured at S301 in our own flagship app
  // (`examples/23-trucking-dispatch/pages/driver/hos.scrml`, an `<engine>` under
  // an `if=`), and a REGRESSION: pre-Phase-2 that `if=` display-toggled, so the
  // mount stayed in the live DOM and the initial `querySelector` found it.
  //
  // `_scrml_mount_wire` walks a freshly mounted subtree and calls these. Mirrors
  // S153's `_scrml_each_renderers` / `_scrml_remount_each` exactly.
  //
  // Repeating a dispatch is SAFE and that is not accidental: the dispatcher
  // disposes the previous arm's wiring (`if (<disposeVar>) <disposeVar>()`)
  // before re-rendering, so a remount tears down and rebuilds rather than
  // layering. That is what keeps this clear of the double-attach / leaked-wiring
  // trap that makes the naive "re-run the whole rewire" approach wrong.
  //
  // BOTH dispatcher shapes register: Shape A (subscribe) re-reads its cell, Shape
  // B (effect) re-evaluates its accessor — a mount is not a dep change, so Shape
  // B would not re-fire on its own either. Item-scoped mode is excluded: it has no
  // module-scope mount (the each factory dispatches per item explicitly).
  //
  // `typeof`-guarded because the registry lives in the tree-shakeable `ifmount`
  // chunk: a page with a `<match>` but no `if=` needs no remount and ships none.
  if (!itemScoped) {
    const currentVariantExpr = subscribeName !== null
      ? `_scrml_reactive_get(${JSON.stringify(subscribeName)})${subPath}`
      : variantExprAccessor();
    dispatcherLines.push(
      `if (typeof _scrml_register_dispatch_remount === "function") ` +
      `_scrml_register_dispatch_remount(${JSON.stringify(idPrefix)}, function() { ${dispatchFnName}(${currentVariantExpr}); });`,
    );
  }

  const dispatcherJs = dispatcherLines.join("\n");

  // Combine renderFns + wireFns into a single block, ordered render-then-wire
  // for readability. Hoisting makes order semantically irrelevant in JS, but
  // the output is human-readable so we keep it organized.
  const combinedRenderFns = wireFunctionsJs
    ? `${renderFunctionsJs}\n\n${wireFunctionsJs}`
    : renderFunctionsJs;

  return {
    mountElementHtml,
    renderFunctionsJs: combinedRenderFns,
    dispatcherJs,
    ...(itemScoped ? { itemDispatchFnName: dispatchFnName } : {}),
  };
}

// ---------------------------------------------------------------------------
// Helper — extract payload bindings from a state-child markup node's attrs
// ---------------------------------------------------------------------------

// `ENGINE_STATE_CHILD_RESERVED_ATTRS` (reserved engine state-child attr names —
// rule / history / internal:rule / effect) is imported from the shared SSOT at
// `../engine-statechild-grammar.ts` (ss2 item 3 dedup; see that module's header
// for §51.0 provenance). Used by `extractPayloadBindingsFromAttrs` below to
// identify which bareword attrs ARE payload bindings.

/**
 * Extract payload binding names from a state-child markup node's attrs.
 *
 * Heuristic per Phase 0 probe (2026-05-10): bareword attrs (`{kind: "absent"}`
 * value) on engine state-child openers, EXCLUDING the well-known engine
 * attrs (`rule`, `history`, `internal:rule`, `effect`), are payload bindings.
 *
 * Example:
 *   `<Error msg rule=.Idle>` → attrs = [{name:"msg", value:{kind:"absent"}},
 *                                       {name:"rule", value:".Idle"}]
 *   payloadBindings = ["msg"]
 *
 * `EngineStateChildEntry.payloadBindings` is NOT currently populated by
 * `engine-statechild-parser.ts` (per intake — Phase A10 explicitly defers
 * payload-binding scope-injection). When the entry-side field arrives,
 * this helper can be retired in favor of `entry.payloadBindings`.
 */
export function extractPayloadBindingsFromAttrs(attrs: any[] | undefined): string[] {
  if (!Array.isArray(attrs)) return [];
  const out: string[] = [];
  for (const a of attrs) {
    if (!a || typeof a !== "object") continue;
    if (typeof a.name !== "string") continue;
    if (ENGINE_STATE_CHILD_RESERVED_ATTRS.has(a.name)) continue;
    // Bareword (kind: "absent") = payload binding.
    if (a.value && typeof a.value === "object" && a.value.kind === "absent") {
      out.push(a.name);
    }
  }
  return out;
}

// `STATE_CHILD_STRUCTURAL_TAGS` (structural elements inside an engine state-child
// body that are NOT renderable markup — onTimeout / onTransition / onIdle /
// engine / machine) is imported from the shared SSOT at
// `../engine-statechild-grammar.ts` (ss2 item 3 dedup; see that module's header
// for §51.0 provenance). Used by `filterRenderableChildren` to strip them before
// passing arm body to `generateHtml`.

/**
 * Emit the HTML for the initial-arm's body. Used by the file-level HTML
 * pass (emit-html.ts engine-decl case) to seed the mount slot with the
 * initial-variant body so file-level reactive-wiring can bind to its
 * placeholders at module init.
 *
 * Returns "" when no arm matches `initialTag` OR when the matched arm's
 * body is empty (tree-shake-safe). Consumer can concatenate the result
 * inside the mount slot's open/close tags directly.
 */
export function emitInitialArmHtmlForMount(
  arms: VariantArm[],
  initialTag: string | null,
  ctx: CompileContext,
  armContextId?: string,
): string {
  if (!initialTag) return "";
  const arm = arms.find((a) => a.tag === initialTag);
  if (!arm || !arm.body || arm.body.length === 0) return "";
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { generateHtml } = require("./emit-html.ts") as {
    generateHtml: (
      nodes: any[],
      ctx: CompileContext,
      csrfEnabledLegacy?: boolean,
      registryLegacy?: any,
      fileASTLegacy?: any,
      nestedMarkupContext?: boolean,
    ) => string;
  };
  // Phase A10 (S78, 2026-05-10) — push/pop arm context so bindings created
  // during initial-arm body generation are tagged. The dispatcher will
  // fire at DOMContentLoaded for the initial variant, calling the per-arm
  // wire function, which restores the wiring inside the mount.
  if (armContextId && ctx.registry) ctx.registry.pushArmContext(armContextId, arm.payloadBindings);
  try {
    // ss15 item-2 (S214) -- initial-arm body is a NESTED markup-render subtree.
    return generateHtml(arm.body, ctx, undefined, undefined, undefined, true);
  } finally {
    if (armContextId && ctx.registry) ctx.registry.popArmContext();
  }
}

/**
 * Filter a state-child markup node's children to the renderable subset.
 *
 * Drops:
 *   - structural elements (`<onTimeout>`, `<onTransition>`, `<onIdle>`,
 *     nested `<engine>` / `<machine>`);
 *   - leading + trailing whitespace text nodes (cosmetic — keeps the
 *     emitted HTML tidy without changing semantics).
 *
 * Keeps:
 *   - all other markup, text, logic, comment, state-decl nodes.
 */
export function filterRenderableChildren(children: any[] | undefined): any[] {
  if (!Array.isArray(children)) return [];
  const out: any[] = [];
  for (const c of children) {
    if (!c || typeof c !== "object") continue;
    if (c.kind === "markup" && typeof c.tag === "string" && STATE_CHILD_STRUCTURAL_TAGS.has(c.tag)) continue;
    out.push(c);
  }
  // Trim leading whitespace-only text nodes for tidier emission.
  while (out.length > 0 && out[0].kind === "text" && /^\s*$/.test(String(out[0].value ?? out[0].text ?? ""))) {
    out.shift();
  }
  while (out.length > 0 && out[out.length - 1].kind === "text" && /^\s*$/.test(String(out[out.length - 1].value ?? out[out.length - 1].text ?? ""))) {
    out.pop();
  }
  return out;
}
