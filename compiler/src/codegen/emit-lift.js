// s441 — §13.2 for per-element event handlers (see colorActiveHandler).
import { colorActiveHandler, activeHandlerStatementListColor } from "./js-async-analysis.ts";
import { guardDetachedListener } from "./detached-listener.ts";
import { PHP_RENDER } from "../placeholder-nonce.ts";
import { checkEngineWritesInText, quietGuardReads } from "./checked-cell-text.ts";
import { emitExprField, reparseRequestRefEscapeHatch } from "./emit-expr.ts";
import { rewriteExprArrowBody } from "./rewrite.js";
import { emitStringFromTree } from "../expression-parser.ts";
import { emitLogicNode, _iterDestructureBindNames, emitHandlerStatementList } from "./emit-logic.js";
import { genVar } from "./var-counter.ts";
import { VOID_ELEMENTS, lateEngineFacts } from "./utils.ts";
import { iterableHasReactiveRefs, forBodyLiftsMarkup } from "./reactive-deps.ts";
import { isDestructurePattern, emitDestructurePatternText } from "./emit-destructure-pattern.ts";
import { liftScopeDeclaredNames, markDeclaredMutable } from "./declared-name-marks.ts";
import { CGError } from "./errors.ts";
import { refuseElementLowering, refuseRawContentLowering, refuseStaticAttrWrite, refuseUnloweredElseChain, recordRefusedLowering, refuseIfOnUngatedHost } from "./refused-lowering-errors.ts";
import { isRawContentElement, rawContentDomLines, sealRawContentBody, unsealRawContentBody } from "../raw-content-encode.ts";
import { isExecutableEventHandlerAttrName } from "../attr-injection-sink.ts";
import { dataAttrWriteGuard, dynamicUrlAttrNeedsGuard, guardedAttrWrite, quotedUrlAttrNeedsGuard, refuseExecutableDataWrite, urlGuardTarget, wrapUrlGuard } from "./url-attr-guard.ts";
import * as acorn from "acorn";

/**
 * True when emitted-JS `text` is, in its ENTIRETY, one arrow function or function
 * expression — a value addEventListener can take as-is. Decided by parsing, not by a
 * prefix regex: the §6.5.1 notify wrapper `((_scrml_m) => (set(k), _scrml_m))(call())`
 * STARTS like an arrow but is an immediately-invoked call, and the old prefix test
 * (`\([^)]*\)\s*=>` — `[^)]*` happily eats the leading `(`) called it callable, so a
 * lift row ran the mutation at RENDER time and registered its return value as the
 * listener (S432, regression from #1054). Emitted JS only — scrml source (`@x`) does
 * not parse as JS; the source-side checks keep their own heuristics.
 */
function isCallableJsExprText(text) {
  const t = String(text).trim();
  if (!/^(?:async\b|function\b|\(|[A-Za-z_$])/.test(t)) return false;
  try {
    const n = acorn.parseExpressionAt(t, 0, { ecmaVersion: "latest" });
    if (!/^[\s;]*$/.test(t.slice(n.end))) return false;
    return n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression";
  } catch {
    return false;
  }
}
import { detectPredicateShapeBind } from "./predicate-bind-detector.js";
import { liftGateReads, liftForTreeRowPins, liftForTreeIfPins, liftIfDecidesRow, liftGateInFunction, liftGateCellsAllNamed, liftGateBlockFnReadsItsBindings, liftRegionSafe } from "./lift-gate-scope.js";

// ---------------------------------------------------------------------------
// Bug 64 (S159) — Tier-0 per-item content reactivity on reconcile.
//
// When a reactive `${for…lift}` is lowered to `_scrml_reconcile_list`, the
// createFn builds each item's DOM ONCE. Per-item interpolated TEXT and class:
// bindings used to close over the create-time iter var (the factory arg), which
// is dead after creation. On a same-key reconcile (array-replace with stable
// ids, reorder, or the B2 no-op bail) the node is REUSED and never rebuilt, so
// those bindings showed stale content.
//
// Fix: while emitting a createFn body, a reconcile ctx is active on this stack.
// Per-item bindings are then wrapped in a live-keyed `_scrml_effect` that, on
// every run, re-resolves the CURRENT item for the node's create-time key via
// `_scrml_resolve_item(<wrapper>, <keyVar>)`, rebinds the iter var to it, then
// evaluates the original binding body. The resolver read tracks the wrapper's
// item slot (reconcile triggers it → array-replace/reorder re-fire), and any
// item-field read through the Proxy subscribes the effect directly (→ in-place
// field mutation re-fires it). This matches the Tier-1 (emit-each.ts) model so
// both tiers end on ONE live-keyed per-item binding shape.
// ---------------------------------------------------------------------------

// Stack of active reconcile contexts (codegen is synchronous + single-threaded,
// so a module-level stack is safe — same pattern as the shared genVar counter).
// Each entry: { wrapperVar, keyVar, iterVar } — the reconcile wrapper element
// var, the per-item key local, and the iteration variable name.
const _scrml_lift_reconcile_ctx_stack = [];

export function pushLiftReconcileCtx(ctx) { _scrml_lift_reconcile_ctx_stack.push(ctx); }
export function popLiftReconcileCtx() { _scrml_lift_reconcile_ctx_stack.pop(); }
function currentLiftReconcileCtx() {
  const n = _scrml_lift_reconcile_ctx_stack.length;
  return n > 0 ? _scrml_lift_reconcile_ctx_stack[n - 1] : null;
}

// s427-lift-body-lowering — two more module-level stacks (same single-threaded
// codegen pattern as the reconcile ctx stack above).
//
// 1. The DECLARED-NAME scope of the logic body a lift is emitted from. A logic
//    block inside lifted markup (`lift <li>${ let c = 0; for (…) { c = c + 1 … } }</li>`)
//    is lowered by emitCreateElementFromMarkup, which has no options channel back to
//    the body that contains the lift; without the enclosing scope a keywordless
//    `c = c + 1` (a `tilde-decl`) cannot be told from a declaration and lowers to a
//    fresh `const c = c + 1` — a TDZ ReferenceError at boot. The emitter of a lift
//    pushes its scope's set; a markup logic block seeds its own copy from the top.
// 2. NON-KEYED mode. While set, every reactive `for … lift` lowers as the plain
//    loop instead of a keyed reconcile — see forLiftTreeHasImpureLoop and the Step
//    4b mixed-hoist guard in emit-reactive-wiring.ts. A counter, not a flag, so
//    nested pushes compose.
const _scrml_lift_scope_names_stack = [];
export function pushLiftScopeNames(set) { _scrml_lift_scope_names_stack.push(set ?? null); }
export function popLiftScopeNames() { _scrml_lift_scope_names_stack.pop(); }
/** A fresh block-scoped copy of the innermost pushed scope (empty when none). */
export function liftScopeNamesCopy() {
  const n = _scrml_lift_scope_names_stack.length;
  const top = n > 0 ? _scrml_lift_scope_names_stack[n - 1] : null;
  return liftScopeDeclaredNames(top);
}

let _scrml_lift_non_keyed_depth = 0;
export function pushLiftNonKeyed() { _scrml_lift_non_keyed_depth++; }
export function popLiftNonKeyed() { _scrml_lift_non_keyed_depth--; }
export function liftNonKeyedActive() { return _scrml_lift_non_keyed_depth > 0; }

// g-impl1-markup-if-branch-memo-stale-render-s462 — LIVE mode. Active while the
// arm bodies of a `${ if … }` lift group are emitted (emit-reactive-wiring.ts
// emitIfChainForArms). Such an arm renders inside its own effect
// (`_scrml_lift_arm_run`), which re-renders the arm when a value the arm
// reads directly changes. A markup binding must not make it re-render: that
// would replace every element of the arm — an input loses its typed text and
// focus — whenever any interpolation in the arm changes. So in LIVE mode each
// markup binding that reads reactive state (a text interpolation, an attribute
// value, a `bind:` initial value, an `if=` display toggle) is wired the way
// top-level markup is: a stable node, updated in place by its own
// `_scrml_effect`, whose reads the arm's effect does not see. The arm run owns
// those effects and disposes them with the arm. Inside a reconciled per-item
// factory the reconcile ctx's live-keyed effects take precedence, unchanged.
//
// A binding's own effect re-evaluates its expression LATER, when a cell it reads
// changes — so it may only read values the arm's render cannot have left behind.
// ANY name the chain's arms declare can hold such a value: a `let` reassigned
// after the lift, a running total, a `const` object mutated in place (`bump(o)`,
// `Object.assign(o, …)`), a `const` alias of an array pushed to later, a loop
// binder aliasing an element mutated later, a closure over a `let` — the effect
// would read the FINAL state (`let total … lift <p>${total + @n}</p>` showed
// 7|7|7 for 2|4|7). Proving a local unchanged needs alias and escape analysis,
// so the rule is the conservative one: a binding gets its own effect ONLY when
// its expression reads no name declared inside the chain (liftArmDeclaredNames);
// cells, file-scope names and globals are fine. Every other binding stays as it
// is, and the arm's effect re-renders it with the values of a fresh render.
// A stack, so nested pushes compose (the innermost set governs).
const _scrml_lift_live_stack = [];
export function pushLiftLive(armNames) { _scrml_lift_live_stack.push(armNames ?? new Set()); }
export function popLiftLive() { _scrml_lift_live_stack.pop(); }
const _LIFT_LIVE_READ_RE = /_scrml_(?:reactive|derived)_get\(/;

/**
 * Do the free identifiers of the emitted JS `js` include any of `names`? Parsed
 * with acorn: a member's property name and an object key are not references.
 * Compiler-generated names (`_scrml_…`) are never arm locals. Unparseable text
 * answers yes — the binding then stays as it is, which is always correct.
 */
function _jsReadsAnyName(js, names) {
  if (!names || names.size === 0) return false;
  let ast;
  try {
    ast = acorn.parse(js, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true });
  } catch {
    return true;
  }
  let hit = false;
  const walk = (node, parent, key) => {
    if (hit || !node || typeof node.type !== "string") return;
    if (node.type === "Identifier") {
      const isProp = parent && (
        (parent.type === "MemberExpression" && key === "property" && !parent.computed) ||
        (parent.type === "Property" && key === "key" && !parent.computed && !parent.shorthand)
      );
      if (!isProp && !node.name.startsWith("_scrml_") && names.has(node.name)) hit = true;
      return;
    }
    for (const k of Object.keys(node)) {
      const v = node[k];
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === "string") walk(c, node, k); }
      else if (v && typeof v.type === "string") walk(v, node, k);
    }
  };
  walk(ast, null, null);
  return hit;
}

function _liftLiveActive() {
  return _scrml_lift_live_stack.length > 0 && !currentLiftReconcileCtx();
}
function _liftLiveArmNames() {
  return _scrml_lift_live_stack[_scrml_lift_live_stack.length - 1];
}

/**
 * The first render call of a keyed list (`_scrml_render_list_N`). Its static
 * effect keeps the list reconciled; in LIVE mode the first call must not ALSO
 * subscribe the enclosing arm to the collection, or every change to the list
 * would re-render the whole arm instead of reconciling it in place — unless the
 * collection expression (`iterableJs`) reads a name the arm declares, which the
 * static effect could read in a later state; then the arm keeps the read.
 */
export function liftInitialRenderCall(renderFn, iterableJs) {
  if (!_liftLiveActive() || _jsReadsAnyName(String(iterableJs ?? ""), _liftLiveArmNames())) return `${renderFn}();`;
  return `_scrml_untracked(${renderFn});`;
}
/** True when LIVE mode is active (outside a reconcile ctx), `js` reads a cell and no arm-declared name. */
function liftLiveWraps(js) {
  return _liftLiveActive() && _LIFT_LIVE_READ_RE.test(js) && !_jsReadsAnyName(js, _liftLiveArmNames());
}

/**
 * Every name an arm-selector `if` chain declares anywhere inside it — `let`,
 * `const`, `lin`, keywordless declarations, loop binders (C-style counters
 * included), destructured names, function names and parameters, lambda
 * parameters. A LIVE binding may read none of them (see LIVE mode above).
 */
export function liftArmDeclaredNames(root) {
  const out = new Set();
  const add = (name) => {
    if (typeof name === "string") { if (name) out.add(name); return; }
    if (isDestructurePattern(name)) for (const b of _iterDestructureBindNames(name)) out.add(b);
    else if (name && typeof name === "object" && typeof name.name === "string" && name.name) out.add(name.name);
  };
  const visit = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const c of n) visit(c); return; }
    switch (n.kind) {
      case "let-decl":
      case "const-decl":
      case "lin-decl":
      case "tilde-decl":
        add(n.name);
        break;
      case "for-stmt": {
        add(n.variable);
        const it = typeof n.iterable === "string" ? n.iterable : "";
        const m = it.match(/^\(\s*(?:let|const|var)\s+([A-Za-z_$][\w$]*)/);
        if (m) add(m[1]);
        break;
      }
      case "function-decl":
      case "lambda":
        add(n.name);
        for (const prm of Array.isArray(n.params) ? n.params : []) add(prm);
        break;
    }
    for (const k of Object.keys(n)) {
      if (k === "span") continue;
      const v = n[k];
      if (v && typeof v === "object") visit(v);
    }
  };
  visit(root);
  return out;
}

/**
 * s430-emit-state-leak — restore every emit-lift module stack / counter to its
 * initial value. Called once at the head of every `runCG`: each is balanced by
 * push/pop on the normal path, but an exception mid-emit in an EARLIER compile
 * strands entries, and the next compile would then read them.
 */
export function resetLiftModuleState() {
  _scrml_lift_reconcile_ctx_stack.length = 0;
  _scrml_lift_scope_names_stack.length = 0;
  _scrml_lift_non_keyed_depth = 0;
  _scrml_lift_live_stack.length = 0;
  _scrml_lift_request_ids_stack.length = 0;
  _liftOpenGateCount = 0;
  _liftOpenGates = [];
  _liftGroupWindow = false;
}

// S293 — item-derived-local REPLAY prelude for per-item effect / handler wraps.
//
// The S288 render path (emitForStmtWithContainer) re-resolves ancestor items by
// key and replays item-derived local decls so an inner iterable reads fresh on
// REPLACE. The per-item TEXT / class: / event wraps below re-resolved only the
// iter var, never replaying `let {name}=e` / `let nm=e.field` locals → a binding
// that reads such a local stayed STALE on REPLACE (g-item-derived-local-stale-in-
// per-item-effect-paths). This shares that exact machinery: given a binding's JS
// text and the LIVE reconcile ctx stack, return the re-resolution prelude —
// re-resolve each NEEDED ancestor iter var (outermost-first) + replay each needed
// item-derived local decl (deps-first, via the same `emitLogicNode` lowering the
// render path uses) — so the binding's reads of item-derived locals hit the LIVE
// item. Mirror of the `_pullFromText` closure in emitForStmtWithContainer.
//
// Purely ADDITIVE: when the text references no item-derived local, the prelude is
// byte-identical to the prior iter-var-only re-resolve.
//
// @param bodyText       — the binding's JS text (scanned for referenced names)
// @param forceIterVars  — iter vars to resolve even if not textually referenced
//   (the effect wrap forces its own ctx.iterVar to preserve the pre-fix
//   unconditional re-resolve + null-bail); null for the handler wraps.
// @param bail           — the bail statement emitted on a gone key (`return;`).
// @returns string[]     — prelude JS statements (empty when nothing to resolve).
function computeItemDerivedReplay(bodyText, forceIterVars, bail) {
  const stack = _scrml_lift_reconcile_ctx_stack;
  if (!stack || stack.length === 0) return [];
  const _iterVarToCtx = new Map();  // iterVar -> ctx
  const _localByName = new Map();   // bound name -> its decl record { bindNames, node, init }
  for (const ctx of stack) {
    if (ctx.iterVar) _iterVarToCtx.set(ctx.iterVar, ctx);
    if (ctx.itemDerivedLocals) for (const l of ctx.itemDerivedLocals) for (const bn of l.bindNames) _localByName.set(bn, l);
  }
  const _neededIterVars = new Map();
  const _neededBindNames = new Set();
  const _neededLocalNodes = new Set();  // dedupe replay by decl node identity
  const _neededLocals = [];             // decl order (deps first)
  const _pull = (text) => {
    if (!text) return;
    for (const [nm, ctx] of _iterVarToCtx) if (_liftIterScopeReferenced(text, nm)) _neededIterVars.set(nm, ctx);
    for (const [nm, l] of _localByName) {
      if (_neededBindNames.has(nm)) continue;
      if (_liftIterScopeReferenced(text, nm)) {
        _neededBindNames.add(nm);
        if (!_neededLocalNodes.has(l.node)) {
          _neededLocalNodes.add(l.node);
          _pull(l.init);          // pull the decl's own deps FIRST (post-order)
          _neededLocals.push(l);  // …then the decl (deps precede use)
        }
      }
    }
  };
  _pull(bodyText);
  if (forceIterVars) for (const iv of forceIterVars) {
    const ctx = _iterVarToCtx.get(iv);
    if (ctx) _neededIterVars.set(iv, ctx);
  }
  if (_neededIterVars.size === 0 && _neededLocals.length === 0) return [];
  const out = [];
  // Re-resolve needed ancestors outermost-first (a shallower ancestor is bound
  // before a replayed local that reads it).
  for (const ctx of stack) {
    if (!_neededIterVars.has(ctx.iterVar)) continue;
    out.push(`let ${ctx.iterVar} = _scrml_resolve_item(${ctx.wrapperVar}, ${ctx.keyVar});`);
    out.push(`if (${ctx.iterVar} === null) ${bail}`);
  }
  for (const l of _neededLocals) {
    const declCode = emitLogicNode(l.node, {});
    if (declCode) for (const dl of declCode.split('\n')) out.push(dl);
  }
  return out;
}

// S288 FINDING 1 — item-derived local aliases. A per-item factory body may alias
// an enclosing item's collection into a local before the inner for-lift iterates
// it: `let sts = e.states; … for (s of sts) { lift … }` (and transitively `let a =
// e.states; let b = a.filter(…); for (s of b) …`). The inner iterable then names
// NO ancestor iter var directly, so the reactive-branch predicate would miss it →
// stale-on-REPLACE. Scan an about-to-be-pushed ctx's body for `let`/`const` decls
// whose initializer references any VISIBLE reactive scope name — an ancestor ctx
// iter var, an ancestor ctx's item-derived local, or an earlier item-derived local
// in this same body (transitive) — and record them on the ctx. The inner for-lift
// (below) then treats an iterable referencing such a local as item-dependent and
// REPLAYS the needed decls inside its reactive render fn (after re-resolving the
// ancestor item), so the iterable reads fresh on every re-run.
//
// Scoped to `let-decl`/`const-decl` ONLY (side-effect-free bindings). Assignment /
// expression statements are never recorded or replayed, so no arbitrary or
// side-effecting statement is ever re-executed.
//
// DETECTION covers every let/const decl SHAPE (S288 review 2 — the replay path
// `emitLogicNode(node,{})` already lowers them all; only detection was incomplete):
//   • bare ident LHS + string init         — `let sts = e.states`
//   • destructuring LHS (object/array/rest) — `let { states } = e`,
//     `let [first, ...rest] = e.states` (enumerate EVERY bound name via
//     `_iterDestructureBindNames`; one decl node → N bound names, replayed once).
//   • expr-form init (empty `node.init`)    — `let ups = for (…) { lift … }`,
//     if/match-as-expression, `?{}`-SQL: fall back to a structured init text
//     (`_collectDeclInitRefText`) that surfaces the ancestor-var reference for the
//     scan's token test. Detection text NEVER runs `emitLogicNode` (which would
//     bump the shared genVar counter at scan time and drift var numbers) — it
//     harvests the AST's own string leaves instead.
function _collectDeclInitRefText(node) {
  // Common case: the init is a ready string ("e", "e . states", …).
  if (typeof node.init === "string" && node.init) return node.init;
  // Expr-form / structured init: harvest string leaves from every field EXCEPT
  // the LHS `name` pattern (that is the bound target, not a reference) and the
  // positional/identity keys. An ancestor ref (`{kind:"ident",name:"e"}` /
  // `iterable:"e . states"`) surfaces as one of these strings regardless of the
  // init form (for-expr / if-expr / match-expr / sql).
  const parts = [];
  const seen = new Set();
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === "string") { parts.push(v); return; }
    if (typeof v !== "object") return;
    if (seen.has(v)) return; seen.add(v);
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    for (const k in v) {
      if (k === "id" || k === "span" || k === "loc" || k === "kind") continue;
      walk(v[k]);
    }
  };
  for (const k in node) {
    if (k === "name" || k === "init" || k === "id" || k === "span" || k === "loc" || k === "kind") continue;
    walk(node[k]);
  }
  return parts.join(" ");
}

// Bound names of a let/const decl LHS: a bare string → [name]; a destructure
// pattern → every bound identifier (object props, array elements, `...rest`,
// nested patterns) via the shared emit-logic enumerator.
function _declBindNames(node) {
  if (typeof node.name === "string" && node.name) return [node.name];
  if (isDestructurePattern(node.name)) return [..._iterDestructureBindNames(node.name)];
  return [];
}

// S293 — collect `let`/`const` decl nodes in SOURCE ORDER, descending into
// non-loop nested blocks that SHARE the current iter-var scope: an `if`-stmt's
// consequent/alternate (and nested `if`/else-if chains). A local declared inside
// `if (e.active) { let nm = e.name; lift <h3>${nm}</h3> }` is item-derived and
// must be replayed on reconcile exactly like a top-level `let nm = e.name` (the
// per-item binding that reads it lives in the SAME block). Inner FOR-STMTs are
// deliberately NOT descended — they introduce their own iter var + reconcile ctx
// and get their own scan, so a local derived from an inner loop var is not
// item-derived from THIS ctx's item (it belongs to the inner ctx).
function _collectDeclNodesInScope(body, out) {
  for (const node of (body || [])) {
    if (!node) continue;
    if (node.kind === "let-decl" || node.kind === "const-decl") { out.push(node); continue; }
    if (node.kind === "if-stmt") {
      _collectDeclNodesInScope(node.consequent ?? node.body ?? [], out);
      if (node.alternate) _collectDeclNodesInScope(Array.isArray(node.alternate) ? node.alternate : [node.alternate], out);
    }
    // for-stmt / lift-expr / everything else: not a decl scope we hoist from.
  }
}

function scanItemDerivedLocals(body, newIterVar) {
  // Names already reactive in scope: every ancestor ctx's iter var + its
  // item-derived locals' bound names, plus the iter var about to be pushed here.
  const visible = new Set();
  for (const ctx of _scrml_lift_reconcile_ctx_stack) {
    if (ctx.iterVar) visible.add(ctx.iterVar);
    if (ctx.itemDerivedLocals) for (const l of ctx.itemDerivedLocals) for (const bn of l.bindNames) visible.add(bn);
  }
  if (newIterVar) visible.add(newIterVar);

  const locals = [];
  const localNames = new Set();
  const declNodes = [];
  _collectDeclNodesInScope(body, declNodes);
  for (const node of declNodes) {
    const bindNames = _declBindNames(node);
    if (bindNames.length === 0) continue;
    const initText = _collectDeclInitRefText(node);
    if (!initText) continue;
    let derived = false;
    for (const nm of visible) { if (_liftIterScopeReferenced(initText, nm)) { derived = true; break; } }
    if (!derived) for (const nm of localNames) { if (_liftIterScopeReferenced(initText, nm)) { derived = true; break; } }
    if (derived) {
      // First occurrence in source order wins: a name already recorded (a
      // shadowing decl in a sibling branch) is not double-recorded — the replay
      // stays deterministic and can never emit a duplicate `let` for one name.
      if (bindNames.every((bn) => localNames.has(bn))) continue;
      locals.push({ bindNames, node, init: initText });
      for (const bn of bindNames) localNames.add(bn);
    }
  }
  return locals;
}

// S288 — build a reconcile ctx, folding in the item-derived local scan (FINDING 1)
// so both push sites (this file's nested for-lift path + emit-control-flow.ts's
// top-level Tier-0 path) capture aliases uniformly. MUST be called BEFORE the ctx
// is pushed (the scan reads the ancestor-only stack).
export function buildLiftReconcileCtx(wrapperVar, keyVar, iterVar, body, forNode = null) {
  // g-lift-tier0-if-reactive-structural — the SOLE-structural-root discriminant (S297,
  // as on main): when exactly ONE structural root exists AND it is a MARKUP lift-expr,
  // that markup node IS the single reconcile-tracked item root; its `if=` is evaluated
  // in a live-keyed per-item effect (emitLiftIfGate placement A). Node identity carries
  // the discriminant to emitCreateElementFromMarkup.
  const _structuralRoots = (Array.isArray(body) ? body : []).filter(
    (c) => c && (c.kind === "lift-expr" || c.kind === "for-stmt" || c.kind === "if-stmt"),
  );
  const _rootMarkupNodes = _structuralRoots
    .filter((c) => c.kind === "lift-expr" && c.expr && c.expr.kind === "markup" && c.expr.node)
    .map((c) => c.expr.node);
  const soleRootMarkupNode =
    _structuralRoots.length === 1 && _rootMarkupNodes.length === 1 ? _rootMarkupNodes[0] : null;
  return {
    wrapperVar,
    keyVar,
    iterVar,
    itemDerivedLocals: scanItemDerivedLocals(body, iterVar),
    soleRootMarkupNode,
    // S469 — the row's loop node, and how many re-runnable REGIONS (a nested plain loop re-run by
    // its own tracked effect, see emitForStmtWithContainer) are being emitted inside the row.
    forNode,
    regionDepth: 0,
  };
}

// ---------------------------------------------------------------------------
// S213 ss15 items 3+4 — `<request>` `<#id>` LIFT-PATH render bridge.
//
// The S213 inline path (emit-expr.ts:541-549 + emitInputStateRef:1981) routes a
// `<#id>` ref whose id names a `<request>` to the reactive `_scrml_request_<id>`
// object (deep-reactive, effect-wrapped) instead of the §36 `_scrml_input_state_
// registry` (which `<request>` never populates). The lift path lowers its `${…}`
// interpolations through `emitExprField` directly, with NO `requestIds` in the
// EmitExprContext — so a `<#feed>.data` inside `lift <h1>${<#feed>.data}</h1>`
// fell through to the registry (undefined at runtime). To route it correctly we
// must hand `emitExprField` the file's request-id set.
//
// `requestIds` is a FILE-GLOBAL fact (the set of `<request id=…>` declared in
// the file), not a nesting context. Codegen is synchronous + single-threaded and
// re-entrant only via the component-expander's nested re-parse — so we keep a
// STACK (same justification as the reconcile-ctx stack above) and read the top.
// Each lift-emission entry point pushes the current opts' `requestIds` and pops
// on exit; the `emitExprField` ctx-builder reads `currentLiftRequestIds()`.
const _scrml_lift_request_ids_stack = [];
export function pushLiftRequestIds(set) {
  _scrml_lift_request_ids_stack.push(set && set.size > 0 ? set : null);
}
export function popLiftRequestIds() { _scrml_lift_request_ids_stack.pop(); }
function currentLiftRequestIds() {
  const n = _scrml_lift_request_ids_stack.length;
  return n > 0 ? _scrml_lift_request_ids_stack[n - 1] : null;
}

/**
 * S213 ss15 items 3+4 — build the EmitExprContext for a lift-body expression,
 * folding in the current file's `<request>` id set (Seam 2 routing). Centralises
 * the `{ mode: "client" }` ctx that the many `emitExprField` call sites in
 * this module construct, so the request-id routing is applied uniformly. A
 * null/empty request-id set yields a ctx byte-identical to the prior
 * `{ mode: "client" }`.
 *
 * @param {object} [extra] — additional ctx fields to merge (rare).
 * @returns {object} the EmitExprContext.
 */
/**
 * SPEC §5.2 rule 1 (S456) — the DOM event a lifted `on…` attribute names, or null when the name is not
 * an event-handler attribute. The name test is rule 1's (`isExecutableEventHandlerAttrName`: every `on…`
 * name, any case, except the words `one` / `online` / `onboarding`), and the event name is the one
 * `<each>` rows use (`on:x` → `x`; otherwise the rest of the name, lowercased — `onClick` / `ONCLICK`
 * → `click`). S457: lift wired only `/^on[a-z]/` and WROTE every other `on…` value as handler TEXT
 * (`lift <Btn onClick=it.code/>` ran the data on click); now no lift path writes an `on…` attribute's
 * value, matching emit-html and `<each>`. Lowercase names give the same event name as before.
 */
function liftEventName(name) {
  if (typeof name !== "string" || !isExecutableEventHandlerAttrName(name)) return null;
  if (name.startsWith("on:")) return name.slice(3) || null;
  return name.slice(2).toLowerCase();
}

function liftExprCtx(extra) {
  const requestIds = currentLiftRequestIds();
  const base = { mode: "client" };
  if (requestIds) base.requestIds = requestIds;
  return extra ? { ...base, ...extra } : base;
}

/**
 * s491 (§51.0.F, §51.0.G) — the context for an event handler in lifted markup: the engine facts
 * let a function value in it write an engine cell through the engine's `rule=` check.
 */
function liftHandlerCtx(engineCtx) {
  return liftExprCtx(lateEngineFacts(engineCtx?.engineExprCtxExtras) ?? undefined);
}

/** s491 — the carrier for a nested lift, which was given none before (`lateEngineFacts`). */
function lateLiftEngineCtx(engineCtx) {
  return buildLiftEngineCtxFromExtras(lateEngineFacts(engineCtx?.engineExprCtxExtras));
}

/** One expression of an event handler in lifted markup. */
function emitLiftHandlerField(exprNode, text, engineCtx) {
  return quietGuardReads(emitExprField(exprNode, text, liftHandlerCtx(engineCtx)));
}

/**
 * g-request-is-some-in-for-lift-attr-misroute — recover the structured node for
 * a lift ATTRIBUTE-value expression that LEADS with a `<#id>` request ref.
 *
 * Such an attr value (`class=${<#profile>.data is some ? …}`) reaches codegen as
 * an ESCAPE-HATCH node: `ast-builder.shouldSkipExprParse` skips any `<`-leading
 * expr (its HTML-fragment guard), so the attribute parser never built a real
 * node. Handing that escape-hatch to `emitExprField` takes the string fallback,
 * which BOTH mis-routes the ref to the §36 `_scrml_input_state_registry` AND
 * mangles an `is some` LHS (→ `.get("profile").(data !== null && …)`) →
 * E-CODEGEN-INVALID-LOGIC. The lift `${…}`-interp / text paths never hit this
 * (they lower `${…}` bodies whose nodes ARE parsed), so ONLY the attr-value
 * sites need the reparse — the same treatment the top-level / <each> value-,
 * bool-, and class-attr siblings already got (emit-html.ts / emit-event-wiring.ts
 * / emit-bindings.ts, all via `reparseRequestRefEscapeHatch(…, gate=true)`).
 *
 * GATED to registered `<request>` ids only (`gateToRegisteredRequests=true`), so
 * a non-request `<#id>` (input-state ref / typo) stays on its pre-fix path and
 * EVERY non-request lift attr emits byte-identically. Threading `requestIds`
 * into the ctx (already done via `liftExprCtx`) then routes the reparsed
 * `<#id>` node to the reactive `_scrml_request_<id>` object (§6.7.7).
 *
 * @param {object|null|undefined} exprNode — the attr value's (escape-hatch) node.
 * @param {string|undefined} raw — the attr value's raw expression text.
 * @returns the reparsed structured node, or `exprNode` unchanged.
 */
function reparseLiftAttrRequestRef(exprNode, raw) {
  return reparseRequestRefEscapeHatch(
    exprNode,
    raw,
    "<lift-attr-request-ref>",
    currentLiftRequestIds() ?? undefined,
    /* gateToRegisteredRequests */ true,
  );
}

/**
 * S213 ss15 items 3+4 — Seam 3 (reactivity). A lift-body `${…}` interpolation
 * that reads a `<request>`'s `_scrml_request_<id>` object must re-render when the
 * fetch resolves (loading → data). `_scrml_request_<id>` is `_scrml_deep_reactive`,
 * so wrapping the text-node write in `_scrml_effect` auto-tracks the member read
 * and re-fires on resolve — mirroring the inline path's
 * `_scrml_effect(function() { _scrml_render_value(el, _scrml_request_<id>.data); })`.
 *
 * Detect whether the lowered (already request-routed) expression reads any of the
 * active file's `_scrml_request_<id>` objects. Returns true only when a request
 * read is present AND no reconcile ctx is active (the reconcile path already
 * effect-wraps via `maybeWrapLiftPerItemEffect`).
 *
 * @param {string} rewritten — the lowered JS expression for the interpolation.
 * @returns {boolean}
 */
function liftExprReadsRequestState(rewritten) {
  if (typeof rewritten !== "string" || rewritten.indexOf("_scrml_request_") === -1) return false;
  const requestIds = currentLiftRequestIds();
  if (!requestIds || requestIds.size === 0) return false;
  for (const id of requestIds) {
    // Match `_scrml_request_<id>` as a whole identifier token (not a prefix of a
    // longer name) — the request state object read. The fetch/seq/mounted
    // sidecars (`_scrml_request_<id>_fetch`, `…_seq`, `…_mounted`) end in `_…`
    // and are never interpolated, but the boundary guard keeps the match tight.
    const re = new RegExp("_scrml_request_" + id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9_$])");
    if (re.test(rewritten)) return true;
  }
  return false;
}

/**
 * Wrap a per-item binding's JS body in a live-keyed `_scrml_effect` IF a
 * reconcile ctx is active; otherwise return the body lines unchanged (a lift
 * outside a reconciled list, or a non-reactive plain `for`).
 *
 * `bodyLines` is an array of JS statements (already referencing the iter var).
 * The wrapper rebinds the iter var to the live item before running the body, so
 * the body's `item.field` reads hit the live Proxy.
 *
 * @param {string[]} bodyLines — JS statements forming the binding body
 * @returns {string[]} — either the wrapped effect lines or bodyLines unchanged
 */
function maybeWrapLiftPerItemEffect(bodyLines) {
  const ctx = currentLiftReconcileCtx();
  if (!ctx) return bodyLines;
  const out = [];
  out.push(`_scrml_effect(() => {`);
  // Re-resolve the live item by this node's create-time key + replay any item-
  // derived local aliases the body reads (S293), so `item.field` and
  // `let {name}=item` reads hit the live Proxy on every reconcile. ctx.iterVar is
  // always resolved (forced) — preserving the pre-fix unconditional re-resolve +
  // null-bail (SPEC §42.5 canonical-absence: bail before reading a field off a
  // gone node; the W-CG-UNDEFINED-INTERPOLATION lint forbids the `undefined`
  // keyword in emitted JS, so the bail keys on `=== null`).
  const prelude = computeItemDerivedReplay(bodyLines.join('\n'), [ctx.iterVar], 'return;');
  for (const l of prelude) out.push('  ' + l);
  for (const l of bodyLines) out.push('  ' + l);
  out.push(`});`);
  return out;
}

// S293 — a per-item value-attribute `setAttribute` that reads the item must
// re-evaluate on reconcile. Inside a reconciled per-item factory, drive the write
// from a live-keyed effect (re-resolves the item + replays item-derived locals via
// maybeWrapLiftPerItemEffect); outside one, emit the plain set (byte-identical to
// pre-fix). Brings the `${expr}` / call / bare-ref attr forms to parity with the
// template-string attr path + the interpolated-text path (emitSetContent) — and
// with the Tier-1 `<each>` path, which already effect-wraps per-item attributes.
// (g-lift-per-item-attribute-binding-not-reactive-on-reconcile.)
function pushLiftAttrSet(lines, setStmt) {
  if (currentLiftReconcileCtx()) {
    for (const l of maybeWrapLiftPerItemEffect([setStmt])) lines.push(l);
  } else if (liftLiveWraps(setStmt)) {
    lines.push(`_scrml_effect(function() { ${setStmt} });`);
  } else {
    lines.push(setStmt);
  }
}

// LIFT-2 (S88) two-way `bind:*` wiring inside a lift template: the initial DOM
// value from the cell, the input event writing the cell, and the reverse sync.
// In LIVE mode the initial value and the reverse sync are one `_scrml_effect`, so
// the read is the binding's own (the arm effect does not re-render the arm while
// the user types) and the arm run disposes the sync with the arm.
function pushLiftBind(lines, elVar, flavor, eventName, varJSON) {
  const initStmt = `${elVar}.${flavor} = _scrml_reactive_get(${varJSON});`;
  // The input → cell listener is guarded like every lifted handler: a DETACHED element
  // (an `if=`-gated input while the gate is off, a removed row) writes nothing when an
  // event is dispatched on a held reference (S469 round 2, F4).
  const writeListener = guardDetachedListener(`function(_scrml_event) { _scrml_reactive_set(${varJSON}, ${elVar}.${flavor}); }`);
  if (liftLiveWraps(initStmt)) {
    lines.push(`_scrml_effect(function() { ${initStmt} });`);
    lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${writeListener});`);
    return;
  }
  // S469 (s469-keyed-row-if-gate) — the initial read is UNTRACKED: the reverse sync below is the
  // binding's dependency. Read tracked, it subscribed whatever render builds the element — a `${}`
  // block re-rendering through its effect, a list lowered as the plain loop (a row holding a
  // row-deciding `if` is) — so every keystroke re-rendered that render and replaced the input being
  // typed into (focus lost after one character).
  lines.push(`_scrml_untracked(() => { ${initStmt} });`);
  lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${writeListener});`);
  lines.push(`_scrml_reactive_subscribe(${varJSON}, function() { ${elVar}.${flavor} = _scrml_reactive_get(${varJSON}); });`);
}

// §17.1 — a markup `if=` in LIFTED markup is a RENDER GATE, wherever the element
// sits: while the condition is false the element is NOT in the DOM — a placeholder
// comment holds its place — so its subtree is unmounted and its listeners are
// unreachable. The swap is `_scrml_ifrow_apply` (the `ifrow` runtime chunk), the one
// `<each>` rows use. §17.2 — a `show=` is a display toggle read at the same places.
//
// S469 (g-lift-gate-placement-inherits-main-staleness-s469) — WHEN the condition is
// re-evaluated follows one structural rule: by re-running the code that produced what it
// reads, under the runtime's read tracking (`_scrml_effect` records every cell read, at
// any call depth — `if=isAdmin()` subscribes to the cell `isAdmin` reads).
//   - CLOSED — the condition reads only cells, file-level bindings and the binder of the
//     reconciled row it is built in (lift-gate-scope.js decides, from the file's
//     declaration tables): its OWN tracked effect re-evaluates it. In a reconciled row
//     that is a live-keyed per-item effect (the item re-resolved by key, so a same-key
//     replace is seen); elsewhere an effect of its own, owned by the scope it is built in.
//   - OPEN — it reads a value of the render (a body local, a local closure, an
//     item-derived local, an outer row's binder): only re-running that render reads it
//     right. It is evaluated where the element is built, and the render re-runs on what
//     that evaluation read: an `if … lift` arm's render is an effect; a plain group is
//     made one (emit-reactive-wiring.ts, liftOpenGateCount); a reconciled row holding one
//     is lowered as the plain loop (liftForTreeGatePins). Where no render re-runs it — a
//     function body, a lift that escapes its row, a row the prediction kept keyed — the
//     gate is REFUSED (E-IMPL1-LIFT-GATE-UNTRACKED), never left stale.
//   - VALUE-INDEXED (`@cell == v`, S103 O(2) dispatch): the cell side stays a value
//     bucket; `v` is a literal (registered once) or the row's own field — then a tracked
//     per-item effect reads the LIVE row's field and re-registers the bucket under it.
//
// The element is built once; `cur` is the node currently in the DOM. Returns its name.
function _liftGateRefs(rawText) {
  return [...new Set((rawText.match(/@([A-Za-z_$][A-Za-z0-9_$.]*)/g) || []).map(r => r.replace(/^@/, "").split(".")[0]))];
}
const _LIFT_JS_LITERAL = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false|null)$/;
/**
 * The value-indexed form of a condition, or null. `rowVar` is the binder of the row the gate
 * is built in (null outside a row): its field may be the value side; any other value side but
 * a literal is not value-indexed (a bucket registered once under a value that can change
 * would miss the transition away from it).
 */
function _liftGateValueIndexed(rawText, rowVar) {
  const refs = _liftGateRefs(rawText);
  const pred = detectPredicateShapeBind(rawText);
  if (!(pred.matched && refs.length === 1 && refs[0] === pred.cellName)) return null;
  const v = String(pred.valueExprJS ?? "").trim();
  if (_LIFT_JS_LITERAL.test(v)) return { pred, literal: true };
  if (rowVar && new RegExp(`^${rowVar.replace(/[$]/g, "\\$")}(?:\\.[A-Za-z_$][\\w$]*)+$`).test(v)) return { pred, literal: false };
  return null;
}
/**
 * S469 round 6 — a lift emitted with no container inside a reconciled row factory goes to
 * the AMBIENT target (`_scrml_lift(…)`), not into the row's fragment (a `while` in a row:
 * g-while-lift-in-reconciled-row-escapes-the-row-s469). Its elements outlive the row
 * scope — which the reconciler drops at mount when the factory returns nothing — so
 * nothing they need may be owned by it. Counted on the row's ctx; a list nested inside
 * the escaped markup has its own ctx and is unaffected.
 */
function _withLiftTarget(ambient, fn) {
  const ctx = ambient ? currentLiftReconcileCtx() : null;
  if (ctx) ctx.ambientLiftDepth = (ctx.ambientLiftDepth ?? 0) + 1;
  try { return fn(); } finally { if (ctx) ctx.ambientLiftDepth -= 1; }
}
function _liftLandsOutsideRow() {
  const ctx = currentLiftReconcileCtx();
  return !!(ctx && ctx.ambientLiftDepth > 0);
}

// Open-gate accounting (see OPEN above). A group emission (emit-reactive-wiring.ts) opens a
// WINDOW around its statements and reads the count after: an open gate emitted in it makes
// the group re-render. An open gate emitted with no window and outside an arm — in a
// function body, emitted apart from any group — has no render to re-run it: refused.
let _liftOpenGateCount = 0;
let _liftOpenGates = [];
let _liftGroupWindow = false;
export function liftOpenGateCount() { return _liftOpenGateCount; }
export function setLiftGroupWindow(on) { _liftGroupWindow = !!on; }
/**
 * Refuse every open gate emitted since `count` (liftOpenGateCount): the group that built them
 * cannot be made to re-render (emit-reactive-wiring.ts — a function it declares reads its bindings
 * at chunk scope).
 */
export function refuseLiftOpenGatesSince(count, why) {
  for (const g of _liftOpenGates.slice(count)) {
    if (g.rowIf) _refuseLiftIf(g.node, why);
    else _refuseLiftGate(g.attrName, g.node, g.reads, why);
  }
}
/** True when the block an open gate emitted since `count` is built in declares a function that reads its bindings. */
export function liftOpenGatesBlockFnHazard(count) {
  return _liftOpenGates.slice(count).some((g) => liftGateBlockFnReadsItsBindings(g.node));
}

/**
 * S469 (g-keyed-row-control-flow-if-not-reevaluated-s469) — a reactive `for … lift` loop lowered as the
 * plain loop because an `if` / `match` statement in its tree decides what a row renders (liftForTreeIfPins), emitted
 * outside any reconciled row (inside one it is a region of that row, or that row is plain too): only
 * re-running the render that builds it re-reads the `if`. Counted like an open gate — an `if … lift`
 * arm re-renders on what it read; a `${}` block is made a re-render effect (its own text may name no
 * cell: `for (r of visible())`) — and refused where no render re-runs it (markup built in a function
 * body, or outside a `${}` block).
 */
export function liftNoteRowIfPlainLoop(forNode) {
  if (currentLiftReconcileCtx() || !liftForTreeIfPins(forNode)) return;
  if (liftGateInFunction(forNode) || (!_liftLiveActive() && !_liftGroupWindow)) {
    _refuseLiftIf(forNode, "it is built where no render re-runs it (markup built in a function body, or outside a `${}` block)");
    return;
  }
  _liftOpenGateCount++;
  _liftOpenGates.push({ attrName: null, node: forNode, reads: null, rowIf: true });
}

function _refuseLiftGate(attrName, node, reads, why) {
  const names = reads && reads.size > 0 ? [...reads].map((n) => `\`${n}\``).join(", ") : null;
  recordRefusedLowering(new CGError(
    "E-IMPL1-LIFT-GATE-UNTRACKED",
    `E-IMPL1-LIFT-GATE-UNTRACKED: impl#1 cannot keep this lifted \`${attrName}=\` fresh: ` +
      (names ? `its condition reads ${names}, computed by the code that builds the element, ` : `impl#1 cannot read what its condition depends on, `) +
      `and ${why}. A guard it cannot re-evaluate is refused rather than left open after it turns false (§17.1). ` +
      `Read cells, file-level bindings or the row's own item in the condition, or move the computation into a ` +
      `function of those.`,
    (node && node.span) ?? { start: 0, end: 0 },
  ), node);
}

/**
 * Emit one lifted gate: `apply(condJS)` is the statement that applies a condition value to the
 * element (the `if=` swap, the `show=` display write). Returns nothing; the caller reads `cur`.
 */
function _emitLiftGate(lines, attrName, exprJS, rawText, node, val, apply, declare) {
  const ctx = currentLiftReconcileCtx();
  const reads = liftGateReads(val, rawText, node);
  const inRow = !!ctx && !_liftLandsOutsideRow();
  const stmt = apply(`(${exprJS})`);
  if (!(inRow && declare && declare.sole)) { if (declare) lines.push(declare.plain); }
  if (inRow) {
    const closed = reads !== null && [...reads].every((n) => n === ctx.iterVar);
    if (!closed && ctx.regionDepth > 0) {
      // Built inside a REGION of the row (a nested plain loop re-run by its own tracked effect,
      // emitForStmtWithContainer): read in that render, which re-runs on what it read.
      if (declare && declare.sole) lines.push(declare.plain);
      const updVar = genVar(attrName === "if" ? "if" : "show");
      lines.push(`function ${updVar}() { ${stmt} }`);
      lines.push(`${updVar}();`);
      return;
    }
    const vi = closed ? _liftGateValueIndexed(rawText, ctx.iterVar) : null;
    if (declare && declare.sole && (!closed || (vi && !vi.literal))) lines.push(declare.plain);
    if (!closed) {
      _refuseLiftGate(attrName, node, reads, "a reconciled row is built once per key, so nothing re-runs that code when the condition changes");
      lines.push(apply("false"));
      return;
    }
    if (vi && !vi.literal) {
      // The row side of `@cell == row.field`: a tracked per-item effect reads the LIVE row's
      // field and (re-)registers the bucket under it; the cell side is the bucket (O(2)).
      // The bucket's callback reads the live row the effect last resolved (it must not resolve it
      // itself: a cell write fires it from inside whatever effect wrote, which would then track
      // the list).
      const updVar = genVar(attrName === "if" ? "if" : "show");
      const unsubVar = genVar("unsub");
      const liveVar = genVar("live");
      lines.push(`let ${liveVar} = ${ctx.iterVar};`);
      lines.push(`function ${updVar}() { const ${ctx.iterVar} = ${liveVar}; ${stmt} }`);
      lines.push(`let ${unsubVar} = null;`);
      lines.push(`_scrml_mount_track(() => { if (${unsubVar}) ${unsubVar}(); });`);
      for (const l of maybeWrapLiftPerItemEffect([
        `${liveVar} = ${ctx.iterVar};`,
        `if (${unsubVar}) ${unsubVar}();`,
        `${unsubVar} = _scrml_reactive_subscribe_when(${JSON.stringify(vi.pred.cellName)}, ${vi.pred.valueExprJS}, ${updVar});`,
        `_scrml_untracked(${updVar});`,
      ])) lines.push(l);
      return;
    }
    if (declare && declare.sole) lines.push(declare.sole);
    for (const l of maybeWrapLiftPerItemEffect([stmt])) lines.push(l);
    return;
  }
  if (ctx) {
    // A lift that escaped its row (see _withLiftTarget): the element outlives the row and
    // every owner around it (an arm render, an `<each>` instance), so nothing that can be
    // disposed may re-evaluate it, and nothing re-runs the row's code. It keeps main's
    // unowned subscriptions — one per `@cell` the condition names, or the value bucket —
    // which are complete only when the condition reads nothing but what it names (no call)
    // and no value of the render; any other gate there is refused.
    if (reads === null || reads.size > 0 || !liftGateCellsAllNamed(val, rawText)) {
      _refuseLiftGate(attrName, node, reads, "it is lifted out of its reconciled row (a `while` loop in a row), where nothing re-runs that code and no effect may own it");
      lines.push(apply("false"));
      return;
    }
    const updVar = genVar(attrName === "if" ? "if" : "show");
    lines.push(`function ${updVar}() { ${stmt} }`);
    lines.push(`${updVar}();`);
    const vi = _liftGateValueIndexed(rawText, null);
    if (vi) lines.push(`_scrml_reactive_subscribe_when(${JSON.stringify(vi.pred.cellName)}, ${vi.pred.valueExprJS}, ${updVar});`);
    else for (const ref of _liftGateRefs(rawText)) lines.push(`_scrml_reactive_subscribe(${JSON.stringify(ref)}, ${updVar});`);
    return;
  }
  const updVar = genVar(attrName === "if" ? "if" : "show");
  lines.push(`function ${updVar}() { ${stmt} }`);
  if (reads !== null && reads.size === 0) {
    const vi = _liftGateValueIndexed(rawText, null);
    if (vi) {
      // `@cell == literal`: the value bucket (O(2)) is the whole dependency.
      lines.push(`${updVar}();`);
      lines.push(`_scrml_mount_track(_scrml_reactive_subscribe_when(${JSON.stringify(vi.pred.cellName)}, ${vi.pred.valueExprJS}, ${updVar}));`);
      return;
    }
    lines.push(`_scrml_mount_track(_scrml_effect(${updVar}, true));`);
    return;
  }
  // OPEN: read in the render; the render re-runs on it. Every open gate counts — even one whose own
  // text names no cell and calls nothing: a local or parameter it reads may hold a value computed
  // from a cell (`let ok = isAdmin()`), which only re-running the render re-reads.
  if (liftGateInFunction(node) || (!_liftLiveActive() && !_liftGroupWindow)) {
    _refuseLiftGate(attrName, node, reads, "it is built where no render re-runs (a function body, or markup outside a `${}` block)");
    lines.pop();
    lines.push(apply("false"));
    return;
  }
  _liftOpenGateCount++;
  _liftOpenGates.push({ attrName, node, reads });
  lines.push(`${updVar}();`);
}

function emitLiftIfGate(lines, elVar, exprJS, rawText, node = null, val = null) {
  const phVar = genVar("ph");
  const curVar = genVar("cur");
  lines.push(`const ${phVar} = _scrml_g.document.createComment("scrml-if-row");`);
  const ctx = currentLiftReconcileCtx();
  const sole = !!(ctx && node && ctx.soleRootMarkupNode === node);
  // The sole root of a reconciled row starts as what the condition says (main's placement A).
  const declare = {
    plain: `let ${curVar} = ${elVar};`,
    sole: sole ? `let ${curVar} = (${exprJS}) ? ${elVar} : ${phVar};` : null,
  };
  _emitLiftGate(lines, "if", exprJS, rawText, node, val,
    (c) => `${curVar} = _scrml_ifrow_apply(${curVar}, ${elVar}, ${phVar}, ${c});`, declare);
  return curVar;
}

function emitLiftShowBinding(lines, elVar, exprJS, rawText, node = null, val = null) {
  _emitLiftGate(lines, "show", exprJS, rawText, node, val,
    (c) => `${elVar}.style.display = ${c} ? "" : "none";`, null);
}

// The condition of a lifted `if=` / `show=`, lowered from any value kind the markup
// parser gives it: a cell or expression, a call (`if=allowed(@pw)`), or a QUOTED
// condition — still an expression (§17.1 `if="@n >= 3"`), never a string (a
// non-empty string is truthy). A variable-ref keeps its `@` in the text fallback: a
// component body expanded into lifted markup reaches here without its expression
// node, and the bare name (`ok`) was a ReferenceError (S469 round 2). Any other kind
// is E-CG-003 and the condition is `false`.
function liftConditionValue(val, attrName, tag, attr, node) {
  if (val && (val.kind === "variable-ref" || val.kind === "expr")) {
    const raw = val.kind === "variable-ref" ? (val.name || "") : (val.raw || "");
    return { exprJS: emitExprField(reparseLiftAttrRequestRef(val.exprNode, raw), raw, liftExprCtx()), rawText: raw };
  }
  if (val && val.kind === "call-ref") {
    const rawArgs = val.argExprNodes
      ? val.argExprNodes.map(n => emitExprField(n, "", liftExprCtx())).join(", ")
      : (val.args || []).map(a => emitExprField(null, a.trim(), liftExprCtx())).join(", ");
    return { exprJS: `${emitExprField(null, val.name, liftExprCtx())}(${rawArgs})`, rawText: `${val.name}(${(val.args || []).join(", ")})` };
  }
  if (val && val.kind === "string-literal") {
    const q = String(val.value ?? "").trim();
    const interp = /^\$\{([\s\S]*)\}$/.exec(q);
    const rawText = interp ? interp[1].trim() : q;
    return { exprJS: rawText === "" ? "false" : emitExprField(null, rawText, liftExprCtx()), rawText };
  }
  recordRefusedLowering(new CGError(
    "E-CG-003",
    `E-CG-003: the \`${attrName}=\` on this \`<${tag || "element"}>\` in lifted markup has ` +
    (val && val.kind ? `a value of kind "${String(val.kind)}"` : `no condition`) +
    `, so the compiler cannot apply it. It is refused rather than rendered ungated (§17.1 / §17.2). ` +
    `Write the condition as \`${attrName}=@cell\`, \`${attrName}=fn(…)\` or \`${attrName}=(expression)\`.`,
    (attr && attr.span) ?? (node && node.span) ?? { start: 0, end: 0 },
  ), node ?? attr);
  return { exprJS: "false", rawText: "" };
}

// ---------------------------------------------------------------------------
// Bug 73 (sibling-gap #2 of Bug 64) — Tier-0 per-item EVENT HANDLER live-keying.
//
// SIBLING of the Tier-1 fix in emit-each.ts. A per-item handler emitted inside a
// `${for…lift}` reconcile factory closes over the CREATE-TIME loop var
// (`function(event) { pick(it.name) }` / `addEventListener(ev, <arrow over it>)`).
// On a same-key reconcile `_scrml_reconcile_list` REUSES the DOM node, so the
// handler fires with the STALE create-time snapshot while the display binding
// (Bug 64) already shows live data. Fix: when the handler READS the loop var,
// re-resolve the live item by the node's create-time key AT FIRE TIME.
//
// Two handler shapes:
//   (a) function-body  — `function(event) { <body reading iterVar> }`. Prepend
//       `let <iterVar> = _scrml_resolve_item(<wrapper>, <key>); if (...===null)
//       return;` so the body's `<iterVar>.field` reads hit the LIVE item.
//   (b) callable-direct — `addEventListener(ev, <arrowText>)`. A SEPARATELY
//       defined arrow keeps its create-time closure; a runtime "rebind" does
//       nothing. So the arrow text is INLINED inside a wrapper whose `let
//       <iterVar>` lexically shadows the arrow's FREE `<iterVar>` reference:
//       `function(event) { let <iterVar> = _scrml_resolve_item(...); if (...)
//       return; (<arrowText>)(event); }`.
//
// The iter-scope token scan (shared `iterScopeReferencedInHandler` from
// emit-each.ts) gates BOTH: a global handler (`onclick=swap()`) or a literal-only
// body stays plain. Like the Tier-1 handler wrap, this does NOT use
// `_scrml_effect` — a handler has no subscription; it re-resolves only on fire.
// ---------------------------------------------------------------------------

// Shared iter-scope token scan (string/regex-literal-blanked `\b<iterVar>\b`),
// loaded from emit-each.ts via require() to stay init-order safe (same pattern
// as buildEachEngineCtx / emitNestedEachFromMarkup above). Falls back to a
// conservative plain word-boundary scan if the export is unavailable.
function _liftIterScopeReferenced(handlerBody, iterVarName) {
  if (!iterVarName) return false;
  const each = require("./emit-each.ts");
  if (each && typeof each.iterScopeReferencedInHandler === "function") {
    return each.iterScopeReferencedInHandler(handlerBody, iterVarName);
  }
  // Fallback (no literal blanking) — only reached if the export went missing.
  const esc = iterVarName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("\\b" + esc + "\\b").test(handlerBody);
}

/**
 * Tier-0 function-body per-item handler wrap (shape (a)). Returns the fire-time
 * re-resolution prelude + `handlerBody` when a reconcile ctx is active and the
 * body reads the loop var; otherwise returns `handlerBody` unchanged.
 *
 * @param {string} handlerBody — JS statements forming the listener body
 * @returns {string}
 */
export function maybeWrapLiftPerItemHandler(handlerBody) {
  const ctx = currentLiftReconcileCtx();
  if (!ctx) return handlerBody;
  // Wrap when the body reads the iter var OR an item-derived local (S293) — a
  // handler over `let {name}=e` must re-resolve `e` and replay the local so it
  // fires with the LIVE item after a same-key reconcile (node reuse), not the
  // stale create-time snapshot. Empty prelude → not item-dependent → unchanged.
  const prelude = computeItemDerivedReplay(handlerBody, null, 'return;');
  if (prelude.length === 0) return handlerBody;
  return `${prelude.join(' ')} ${handlerBody}`;
}

/**
 * Tier-0 callable-direct per-item handler wrap (shape (b)). Given a callable
 * `arrowText` that would otherwise be emitted as the listener directly, return
 * the FULL `function(event) { ... }` listener body (a string, NOT including the
 * `addEventListener(...)` call) that INLINES the arrow so the wrapper's `let
 * <iterVar>` lexically provides the binding the arrow's free `<iterVar>`
 * reference resolves to. Returns null when no wrap applies (caller emits the
 * arrow directly as before — byte-identical to pre-fix).
 *
 * Edge: if the arrow declares its own param named identically to `<iterVar>`,
 * the param shadows our `let` (the wrap then has no live-keying effect — a
 * harmless miss; documented, not special-cased).
 *
 * @param {string} arrowText — the callable handler expression text
 * @returns {string|null} — the wrapper body, or null if no wrap applies
 */
export function maybeWrapLiftCallableHandler(arrowText) {
  const ctx = currentLiftReconcileCtx();
  if (!ctx) return null;
  // Wrap when the arrow reads the iter var OR an item-derived local (S293). The
  // arrow is INLINED inside a wrapper whose `let <iterVar>` + replayed locals
  // lexically shadow the arrow's free references. Empty prelude → no wrap (caller
  // emits the arrow directly, byte-identical to pre-fix).
  const prelude = computeItemDerivedReplay(arrowText, null, 'return;');
  if (prelude.length === 0) return null;
  return `function(_scrml_event) { ${prelude.join(' ')} (${arrowText})(_scrml_event); }`;
}

// ---------------------------------------------------------------------------
// Bug 65 (S157) — Tier-0 `${for…lift}` engine-transition handler lowering.
//
// SIBLING of Bug 62 (the Tier-1 `<each>` fix in emit-each.ts). A lifted event
// handler that calls `@engine.advance(.X)` or assigns `@engine = .X` used to be
// lowered through `emitExprField` with NO engine codegen ctx, so the call
// resolved against the bare reactive cell:
//   `_scrml_reactive_get("phase").advance("Active")`
// `_scrml_reactive_get("phase")` returns the engine's bare variant STRING (no
// `.advance` method) → `TypeError` on click. Compile exits 0 and `node --check`
// passes — a SILENT miscompile (distinct from Bug 62's loud E-CODEGEN-INVALID-LOGIC).
//
// The fix THREADS the file's engine codegen ctx (`EachEngineCtx`, built ONCE via
// the shared `buildEachEngineCtx` from emit-each.ts) down to the lifted-handler
// emitters and routes engine references through the SAME canonical machinery the
// each path uses — NO duplicated `.advance` logic:
//   - `.advance(.X)` → emitExprField C13 arm → `_scrml_engine_advance(...)`
//                      (state plane) / `_scrml_engine_dispatch_message(...)`
//                      (message plane, §51.0.G.1 — `accepts=` engines).
//   - `@engine = .X` → rewriteBlockBody(engineRewriteCtx) → `_scrml_engine_direct_set(...)`.
// Tree-shaken: when the file declares no engine the ctx is null and every
// handler emission is byte-identical to pre-fix.
//
// emit-each.ts loads its cross-module deps via `require()` (no eager static-
// import cycle); mirror that here so emit-lift ↔ emit-each stays init-order safe.
// ---------------------------------------------------------------------------

/**
 * Build the per-file engine codegen ctx for Tier-0 lift handlers. Shares the
 * Bug 62 helper — returns null when the file declares no `<engine>` (tree-shake).
 *
 * @param {any} fileAST — the SAME processed file AST the codegen stage feeds the
 *   non-lift path (engine vars are registered by the name resolver upstream).
 * @returns {object|null} the EachEngineCtx carrier, or null.
 */
function buildLiftEngineCtx(fileAST) {
  if (!fileAST) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const each = require("./emit-each.ts");
  if (!each || typeof each.buildEachEngineCtx !== "function") return null;
  return each.buildEachEngineCtx(fileAST);
}

/**
 * Bug 65 (S157) — assemble the `EachEngineCtx` carrier from engine codegen
 * extras ALREADY threaded through the codegen opts (the non-lift path computes
 * `engineVarNames` / `engineBindings` / `enginesWith*` / `engineMessage*` from
 * the file AST upstream and threads them via emit-logic). This is a thin
 * RE-PACK adapter — it does NOT re-walk the AST and does NOT duplicate any
 * `.advance` lowering (that lives in the SHARED `emitEngineHandlerBody`). The
 * carrier shape mirrors `buildEachEngineCtx`'s output exactly so the shared
 * interceptor consumes it identically.
 *
 * Returns null when the file declares no engine (no `engineVarNames` AND no
 * `engineBindings`) → tree-shaken, byte-identical pre-fix emission.
 *
 * @param {object} extras — the engine ctx extras from codegen opts.
 * @returns {object|null} the EachEngineCtx carrier, or null.
 */
export function buildLiftEngineCtxFromExtras(extras) {
  if (!extras) return null;
  const engineVarNames = extras.engineVarNames ?? null;
  const engineBindings = extras.engineBindings ?? null;
  if ((!engineVarNames || engineVarNames.size === 0) &&
      (!engineBindings || engineBindings.size === 0)) {
    return null;
  }
  // Mirror buildEachEngineCtx's exprCtxExtras spread (already gated to null
  // when empty by the emit-logic `...(opts.X ? {X} : {})` threading).
  const exprCtxExtras = {
    engineVarNames: engineVarNames,
    enginesWithHooks: extras.enginesWithHooks ?? null,
    enginesWithOnTimeout: extras.enginesWithOnTimeout ?? null,
    enginesWithIdleWatchdog: extras.enginesWithIdleWatchdog ?? null,
    enginesWithInternalRules: extras.enginesWithInternalRules ?? null,
    enginesWithHistory: extras.enginesWithHistory ?? null,
    enginesWithMessageArms: extras.enginesWithMessageArms ?? null,
    engineMessageVariants: extras.engineMessageVariants ?? null,
    engineBindings: engineBindings,
  };
  return {
    engineRewriteCtx: { engineBindings, exprCtxExtras },
    engineExprCtxExtras: exprCtxExtras,
    engineVarNames: (engineVarNames && engineVarNames.size > 0) ? engineVarNames : null,
  };
}

/**
 * Lower one lifted event-handler expression that may reference an engine var.
 * Delegates to the SHARED `emitEngineHandlerBody` (emit-each.ts) so the Tier-0
 * lift path and the Tier-1 each path agree byte-for-byte on engine lowering.
 *
 * @param {string} rawHandlerText — the handler expression source (e.g.
 *   `@phase.advance(.Active)` or `@phase = .Active`). For lift handlers the
 *   engine var is file-scope (not iter-local), so the `@engineVar` sigil is
 *   intact in the raw source — no iter-scope prelowering is required here.
 * @param {object|null} engineCtx — the EachEngineCtx carrier (null = no engines).
 * @returns {string|null} the lowered JS statement (NO trailing `;`), or null
 *   when the handler is NOT a recognised engine transition (caller keeps its
 *   existing non-engine emission — no regression).
 */
function tryLowerLiftEngineHandler(rawHandlerText, engineCtx) {
  if (!engineCtx || typeof rawHandlerText !== "string" || rawHandlerText.length === 0) {
    return null;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const each = require("./emit-each.ts");
  if (!each || typeof each.emitEngineHandlerBody !== "function") return null;
  return each.emitEngineHandlerBody(rawHandlerText, engineCtx);
}

// ---------------------------------------------------------------------------
// Bug 72 (S158) — nested `<each>` inside Tier-0 `${for…lift}` lifted markup.
//
// A `<each>` that is a CHILD of lifted markup arrives at codegen as a GENERIC
// `markup` node (`tag="each"`), NOT a structural `each-block`: `parseLiftTag`
// (ast-builder.js) produces generic markup recursively and never promotes
// `<each>` (the each-block transform lives only in the BS-structural buildBlock
// path). Pre-fix, `emitCreateElementFromMarkup` rendered the `<each>` as a
// LITERAL `<each>` DOM element and its `${@.}` body reached the bare-expr
// text-node path with NO iter-scope rewrite — the inner sigil leaked RAW
// (`createTextNode(String((@ .) ?? ""))`) → E-CODEGEN-INVALID-LOGIC.
//
// FIX (the each-nesting analog of the Bug 65 / 63fcba72 engine-ctx gap — reuse
// the SHARED emit-each machinery, no fork): route the `<each>` markup child
// through emit-each's `emitNestedEachFromMarkup`, which converts it to the
// each-block shape and emits it INLINE via the SAME `emitEachReconcileLines`
// helper the Tier-1 nested-each branch uses. The enclosing-scope var is the
// Tier-0 `for`-loop variable (threaded down as `scopeVar`), so the inner source
// (`row.cells`) resolves in that scope and the inner `@.` lowers to the inner
// each's iter var (innermost-scope-wins per SPEC §17.7.3 — legal in any markup
// context incl. lifted markup per §17.4; E-SYNTAX-064 correctly does NOT fire).
//
// GITI-033 (S240) — `scopeVar` is null at the top markup level (no enclosing
// `for`), e.g. an `<each>` nested in a ternary-markup consequent
// (`${ show ? <ul><each in=rows>…</each></ul> : "" }`). Such an each iterates a
// module/const/`@cell` source (NOT a for-loop var), which is VALID scrml — the
// inner source resolves in the emitted closure scope with a null enclosing
// scope var (its own `@.` body binds to the inner synthetic iter var, not the
// enclosing scope). The pre-fix gate returned null on a null `scopeVar`, so the
// each fell through to LITERAL element emission and its `${@.}` body leaked the
// raw sigil → E-CODEGEN-INVALID-LOGIC. The fix routes a null-scope each through
// the SAME shared handler (a genuinely malformed each — no in=/of= source — is
// still rejected downstream by `eachBlockFromMarkupNode`, so the caller keeps
// its literal-markup emission). emit-each is loaded via `require()` to stay
// init-order safe (mirrors the engine-handler helper above).
// ---------------------------------------------------------------------------

/**
 * Lower a nested `<each>` markup child to inline reconcile JS via the SHARED
 * emit-each machinery. Returns the emitted JS lines, or null when the node is
 * NOT a usable `<each>` (caller keeps its existing literal-markup emission).
 *
 * @param {object} eachMarkupNode — the generic `{kind:"markup", tag:"each"}` node.
 * @param {string|null} scopeVar — the enclosing `for`-loop variable name, or
 *   null when the each sits at the top markup level (ternary-markup consequent,
 *   iterating a module/const/`@cell` source — GITI-033).
 * @param {string} fragmentVar — the element/fragment to append the inner list to.
 * @param {object|null} engineCtx — the EachEngineCtx carrier (null = no engines).
 * @returns {string[]|null}
 */
function tryEmitNestedLiftEach(eachMarkupNode, scopeVar, fragmentVar, engineCtx) {
  // GITI-033 — a null `scopeVar` (no enclosing `for`) is VALID: the each
  // iterates a module/const/`@cell` source and routes through the SAME shared
  // handler (which rejects a genuinely source-less each downstream). Only a
  // non-null, non-string `scopeVar` is bad input.
  if (scopeVar != null && typeof scopeVar !== "string") return null;
  // §17.1.2.2 (S469, g-structural-element-if-chain-and-show-composition-nominal) — a
  // lifted `<each>` is routed here BEFORE `emitCreateElementFromMarkup`'s `else` /
  // `else-if=` backstop is reached, so `<div if=@f>a</div><each else …>` in lifted
  // markup rendered its rows whatever `@f` said. Refused here (the recorded error fails
  // the compile); lowering continues so sibling diagnostics still surface.
  {
    const _attrs = eachMarkupNode.attributes ?? eachMarkupNode.attrs;
    const _elseAttr = Array.isArray(_attrs) ? _attrs.find((a) => a && (a.name === "else" || a.name === "else-if")) : null;
    if (_elseAttr) refuseUnloweredElseChain(_elseAttr.name, "on a lifted `<each>`", _elseAttr.span ? _elseAttr : eachMarkupNode);
    // §17.2 — the shared each lowering honours `if=` (the row-scoped gate) but never reads
    // `show=`: the rows stayed visible whatever it said. E-GATE-UNSUPPORTED-HOST.
    const _showAttr = Array.isArray(_attrs) ? _attrs.find((a) => a && a.name === "show") : null;
    if (_showAttr) refuseIfOnUngatedHost("each", _showAttr, eachMarkupNode, "a lifted `<each>`");
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const each = require("./emit-each.ts");
  if (!each || typeof each.emitNestedEachFromMarkup !== "function") return null;
  // S469 review F1 — inside a reconciled row, re-resolve the live item (and replay any
  // item-derived local) the inner list's gate / source reads, exactly as
  // maybeWrapLiftPerItemEffect does for a per-item binding.
  const scopePrelude = currentLiftReconcileCtx()
    ? (code) => computeItemDerivedReplay(code, null, "return;")
    : null;
  return each.emitNestedEachFromMarkup(eachMarkupNode, scopeVar, fragmentVar, "", engineCtx, scopePrelude);
}

// ---------------------------------------------------------------------------
// Render keyword rewriter (§16.6)
// ---------------------------------------------------------------------------

/**
 * Transform `render name(args)` → `name(args)` in expressions within component bodies.
 * The `render` keyword is a scrml sigil for invoking snippet-typed props. Inside a
 * component body (after CE expansion), `render row(i)` should compile to `row(i)` — a
 * direct call to the snippet prop lambda. This transform runs before rewriteExpr so the
 * resulting function call is visible to subsequent expression passes.
 *
 * @param {string} expr
 * @returns {string}
 */
function rewriteRenderCall(expr) {
  if (!expr || typeof expr !== 'string' || !expr.includes('render')) return expr;
  return expr.replace(/(?<![A-Za-z0-9_$])render\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g, '$1(');
}

/**
 * Clean __scrml_render_NAME__() placeholders from emitted code.
 * The expression preprocessor (S39 commit 1e304c8) rewrites `render name(...)` to
 * `__scrml_render_name__(...)` so the structural ExprNode parser can recognize it.
 * When the ExprNode path emits a preprocessed render call, the placeholder leaks
 * through verbatim — this helper strips it back to `name(...)`.
 *
 * @param {string} code — emitted JS code
 * @returns {string} — cleaned code
 */
function cleanRenderPlaceholder(code) {
  // Only the parser's unforgeable placeholder (placeholder-nonce.ts): an
  // author-typed `__scrml_render_x__` is left alone (and refused by the
  // §47.1.1 reservation / the §2.2.1 emit gate).
  if (!code || typeof code !== 'string' || !code.includes(PHP_RENDER())) return code;
  return code.replace(new RegExp(PHP_RENDER() + '([A-Za-z_$][A-Za-z0-9_$]*)__', 'g'), '$1');
}

// ---------------------------------------------------------------------------
// Attribute string parser
// ---------------------------------------------------------------------------

/**
 * Parse a tokenizer-spaced attribute string into an array of {name, value} pairs.
 *
 * The tokenizer produces attribute strings with spaces around `=` and around
 * attribute values. Examples:
 *   `class = "card"`  →  [{name: "class", value: "card"}]
 *   `href = "#"`      →  [{name: "href", value: "#"}]
 *   `checked`         →  [{name: "checked", value: null}]
 *   `src = "${img}" alt = "Photo"` → [{name:"src",value:"${img}"},{name:"alt",value:"Photo"}]
 *
 * Attribute values may contain `${expr}` interpolations — preserve them as-is.
 *
 * @param {string} attrsStr — raw attribute string
 * @returns {Array<{name: string, value: string|null}>}
 */
function parseAttrs(attrsStr) {
  if (!attrsStr || !attrsStr.trim()) return [];
  const attrs = [];
  let i = 0;
  const s = attrsStr.trim();

  while (i < s.length) {
    // Skip whitespace
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;

    // Skip trailing / (self-closer marker)
    if (s[i] === '/') { i++; continue; }

    // Read attribute name (alphanumeric, -, :, .)
    let nameStart = i;
    while (i < s.length && /[A-Za-z0-9_:\-.]/.test(s[i])) i++;
    let name = s.slice(nameStart, i).trim();
    if (!name) { i++; continue; }

    // BUG-4 fix: handle tokenizer-spaced hyphenated names like `data - id`.
    // After reading "data", if whitespace is followed by `-` then more name chars,
    // merge them into a single hyphenated attribute name.
    //
    // S96 Bug 10 fix — extend the merge logic on TWO axes:
    //   (a) Also accept `:` as a separator. The tokenizer spaces `class:opacity`
    //       to `class : opacity`; without this branch, `class:opacity-40` parses
    //       as 5 separate empty attributes (`class`, `:`, `opacity`, `-`, `40`).
    //       Spec §5.5.2 `class-name ::= [a-zA-Z][a-zA-Z0-9_-]*` admits the form.
    //   (b) Accept digit-starting continuation chunks. `bg-blue-500`, `opacity-40`,
    //       `text-2xl` are canonical Tailwind utility class names; the leading
    //       segment is alpha (line 76 gate) but subsequent `-N` chunks may start
    //       with a digit. Relaxing the inner gate from `[A-Za-z]` to `[A-Za-z0-9]`
    //       admits all spec-grammar-legal class-names.
    while (true) {
      let j = i;
      while (j < s.length && /\s/.test(s[j])) j++;
      if (j < s.length && (s[j] === '-' || s[j] === ':')) {
        const sep = s[j];
        let k = j + 1;
        while (k < s.length && /\s/.test(s[k])) k++;
        if (k < s.length && /[A-Za-z0-9]/.test(s[k])) {
          // Check this isn't actually an = sign coming (not a hyphenated continuation)
          let nameEnd = k;
          while (nameEnd < s.length && /[A-Za-z0-9_:\-.]/.test(s[nameEnd])) nameEnd++;
          let afterName = nameEnd;
          while (afterName < s.length && /\s/.test(s[afterName])) afterName++;
          // Only merge if the next part is NOT followed by = (which would mean
          // this is a separate attribute like `- id = "val"`)
          // Actually for hyphenated attrs like data-id, the merged name IS followed by =
          // So always merge when we see name-space-sep-space-name pattern
          const nextPart = s.slice(k, nameEnd);
          name = name + sep + nextPart;
          i = nameEnd;
          continue;
        }
      }
      break;
    }

    // Skip whitespace
    while (i < s.length && /\s/.test(s[i])) i++;

    // Check for = sign
    if (i < s.length && s[i] === '=') {
      i++; // consume =
      // Skip whitespace
      while (i < s.length && /\s/.test(s[i])) i++;

      let value = "";
      let quoted = false;
      if (i < s.length && (s[i] === '"' || s[i] === "'")) {
        quoted = true;
        // Quoted value
        const quote = s[i];
        i++; // consume opening quote
        const valueStart = i;
        while (i < s.length && s[i] !== quote) {
          if (s[i] === '\\') i++; // skip escaped char
          i++;
        }
        value = s.slice(valueStart, i);
        if (i < s.length) i++; // consume closing quote
      } else {
        // Unquoted value — read until whitespace, but track paren depth
        // so that spaced expressions like `deleteTodo ( todo . id )` are
        // captured as a single value instead of being split at the first space.
        //
        // The tokenizer inserts spaces around parens, so we must look ahead
        // through whitespace: if the next non-whitespace char is `(`, continue
        // reading (it's a function call argument list, not a new attribute).
        const valueStart = i;
        let depth = 0;
        while (i < s.length) {
          if (s[i] === '(' || s[i] === '{') depth++;
          else if (s[i] === ')' || s[i] === '}') {
            depth--;
            if (depth < 0) break;
            // After closing delimiter at depth 0, stop — value is complete
            if (depth === 0) { i++; break; }
          } else if (/\s/.test(s[i]) && depth === 0) {
            // At depth 0, whitespace normally ends the value — but peek ahead
            // to see if a `(` or `{` follows (tokenizer-spaced call or expression block).
            let peek = i;
            while (peek < s.length && /\s/.test(s[peek])) peek++;
            if (peek < s.length && (s[peek] === '(' || s[peek] === '{')) {
              // It's a paren group or brace block — keep reading
              i++;
              continue;
            }
            break;
          }
          i++;
        }
        value = s.slice(valueStart, i);
      }
      // `quoted` (S464): a quoted value is a static string — §5.2 refuses one on an event-handler
      // attribute, and a static executable value is refused too (emitSetAttrs → refuseStaticAttrWrite).
      attrs.push(quoted ? { name, value, quoted: true } : { name, value });
    } else {
      // Boolean attribute (no value)
      attrs.push({ name, value: null });
    }
  }

  return attrs;
}

// ---------------------------------------------------------------------------
// Content text parser (for interpolation segments)
// ---------------------------------------------------------------------------

/**
 * Parse lift content text that may contain `$$ { expr }` (literal $ + interpolation)
 * or `$ { expr }` interpolation patterns from the tokenizer.
 * Pushes { type: "text" | "expr", value } items into the parts array.
 */
export function parseLiftContentParts(text, parts) {
  let i = 0;
  let literalStart = 0;

  while (i < text.length) {
    // Check for $$ { pattern — literal $ followed by ${ interpolation
    if (text[i] === '$' && text[i + 1] === '$' && i + 2 < text.length) {
      let j = i + 2;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (j < text.length && text[j] === '{') {
        let depth = 1;
        let k = j + 1;
        while (k < text.length && depth > 0) {
          if (text[k] === '{') depth++;
          else if (text[k] === '}') depth--;
          k++;
        }
        if (depth === 0) {
          if (i > literalStart) {
            parts.push({ type: "text", value: text.slice(literalStart, i) });
          }
          parts.push({ type: "text", value: "$" });
          const exprInside = text.slice(j + 1, k - 1).trim();
          parts.push({ type: "expr", value: exprInside });
          literalStart = k;
          i = k;
          continue;
        }
      }
    }
    // Check for ${ pattern — interpolation (compact form)
    if (text[i] === '$' && text[i + 1] === '{') {
      let j = i + 2;
      let depth = 1;
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}') depth--;
        j++;
      }
      if (depth === 0) {
        if (i > literalStart) {
          parts.push({ type: "text", value: text.slice(literalStart, i) });
        }
        const exprInside = text.slice(i + 2, j - 1).trim();
        parts.push({ type: "expr", value: exprInside });
        literalStart = j;
        i = j;
        continue;
      }
    }
    // Check for `$ { expr }` (tokenizer spaces $ away from {)
    if (text[i] === '$' && i + 1 < text.length && /\s/.test(text[i + 1])) {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (j < text.length && text[j] === '{') {
        let depth = 1;
        let k = j + 1;
        while (k < text.length && depth > 0) {
          if (text[k] === '{') depth++;
          else if (text[k] === '}') depth--;
          k++;
        }
        if (depth === 0) {
          if (i > literalStart) {
            parts.push({ type: "text", value: text.slice(literalStart, i) });
          }
          const exprInside = text.slice(j + 1, k - 1).trim();
          parts.push({ type: "expr", value: exprInside });
          literalStart = k;
          i = k;
          continue;
        }
      }
    }
    i++;
  }

  // Push remaining literal
  if (literalStart < text.length) {
    const remaining = text.slice(literalStart);
    if (remaining.trim()) {
      parts.push({ type: "text", value: remaining });
    }
  }
}

// ---------------------------------------------------------------------------
// Nested tag detection helpers
// ---------------------------------------------------------------------------

/**
 * Check if a string contains a tokenizer-spaced opening tag like `< div` or `< a`.
 * The tokenizer separates `<` from the tag name with a space.
 * @param {string} s
 * @returns {boolean}
 */
function hasNestedTag(s) {
  return /<\s*[A-Za-z]/.test(s);
}

/**
 * Check if a string is a tokenizer-spaced closing tag like `< / a >` or `< / li >`.
 * @param {string} s
 * @returns {boolean}
 */
function isClosingTagFragment(s) {
  return /^<\s*\//.test(s);
}

/**
 * Check if a string contains a tokenizer-spaced closing tag like `< / div >`.
 * Unlike isClosingTagFragment, this checks anywhere in the string, not just the start.
 * @param {string} s
 * @returns {boolean}
 */
function containsClosingTag(s) {
  return /<\s*\/\s*[A-Za-z]/.test(s);
}

/**
 * S462 — the logic tokenizer splits a hyphenated tag name (`<style-x>`, `<my-el>`)
 * into `style - x`, so the token-joined text the string-path parsers read is spaced.
 * A `-` cannot begin an attribute, so a ` - part` run directly after the name is the
 * rest of the NAME. Pre-S462 these parsers cut the name at the first part:
 * `lift <style-x>` built a real `<style>` element (and `<my-el>` a `<my>`).
 * Returns the joined name and the index after it.
 */
function joinSpacedHyphenName(s, tag, end) {
  let m;
  while ((m = /^\s*-\s*([A-Za-z0-9]+)/.exec(s.slice(end))) !== null) {
    tag += "-" + m[1];
    end += m[0].length;
  }
  return [tag, end];
}

/**
 * Split a content string containing multiple tokenizer-spaced tags into segments.
 * Each segment is { type: "text"|"open-tag"|"close-tag", ... }.
 *
 * Example: `< / span > < span class = "date" >`
 * → [{ type: "close-tag", tag: "span" }, { type: "open-tag", tag: "span", attrsStr: "class = \"date\"" }]
 *
 * @param {string} s — content that may contain tokenizer-spaced tags
 * @returns {Array<{type: string, tag?: string, attrsStr?: string, text?: string}>}
 */
function splitTagSegments(s) {
  const segments = [];
  let i = 0;
  let textStart = 0;

  while (i < s.length) {
    // Check for tag opening `<`
    if (s[i] === '<') {
      // Flush preceding text
      if (i > textStart) {
        const text = s.slice(textStart, i).trim();
        if (text) segments.push({ type: "text", text });
      }

      // Determine if closing tag or opening tag
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;

      if (j < s.length && s[j] === '/') {
        // Closing tag: `< / tagname >`
        j++;
        while (j < s.length && /\s/.test(s[j])) j++;
        let tagStart = j;
        while (j < s.length && /[A-Za-z0-9-]/.test(s[j])) j++;
        let tag = s.slice(tagStart, j);
        [tag, j] = joinSpacedHyphenName(s, tag, j);
        // Skip to >
        while (j < s.length && s[j] !== '>') j++;
        if (j < s.length) j++; // consume >
        segments.push({ type: "close-tag", tag });
        textStart = j;
        i = j;
        continue;
      } else if (j < s.length && /[A-Za-z]/.test(s[j])) {
        // Opening tag: `< tagname attrs >`
        let tagStart = j;
        while (j < s.length && /[A-Za-z0-9-]/.test(s[j])) j++;
        let tag = s.slice(tagStart, j);
        [tag, j] = joinSpacedHyphenName(s, tag, j);

        // Read attributes until >
        const attrsStart = j;
        while (j < s.length) {
          if (s[j] === '>') break;
          if (s[j] === '"' || s[j] === "'") {
            const q = s[j]; j++;
            while (j < s.length && s[j] !== q) {
              if (s[j] === '\\') j++;
              j++;
            }
            if (j < s.length) j++;
            continue;
          }
          j++;
        }
        const attrsStr = s.slice(attrsStart, j).trim();
        if (j < s.length && s[j] === '>') j++; // consume >
        segments.push({ type: "open-tag", tag, attrsStr });
        textStart = j;
        i = j;
        continue;
      }
    }
    i++;
  }

  // Flush remaining text
  if (textStart < s.length) {
    const text = s.slice(textStart).trim();
    if (text) segments.push({ type: "text", text });
  }

  return segments;
}

// ---------------------------------------------------------------------------
// createElement emission helpers
// ---------------------------------------------------------------------------

/**
 * Emit setAttribute calls for a parsed attrs array.
 * Returns lines like: `_el.setAttribute("class", "card");`
 * For attrs that have `${expr}` values, uses a template literal.
 *
 * @param {string} elVar — the variable name of the element
 * @param {Array<{name: string, value: string|null}>} attrs
 * @param {object|null} engineCtx
 * @param {string} tag — the element's tag ("" when unknown: every URL-attribute name then counts
 *   for the §5.2 rule 3 runtime guard — fail closed)
 * @param {{node: string}|null} mount — the element's MOUNT slot: `node` names the variable the
 *   caller appends / returns for this element. An `if=` (a render gate, emitLiftIfGate) sets it
 *   to the element⇄comment tracked node. Null when the caller has no slot to read.
 * @returns {string[]}
 */
function emitSetAttrs(elVar, attrs, engineCtx = null, tag = "", mount = null) {
  const lines = [];
  // §17.1 — the render gate for an `if=` on this element (see emitLiftIfGate). The
  // element may already be in its parent (an attribute continuation arrives after
  // the element was appended): then the tracked node takes its place now.
  const gateIf = (exprJS, rawText) => {
    const cur = emitLiftIfGate(lines, elVar, exprJS, rawText, null);
    lines.push(`if (${cur} !== ${elVar} && ${elVar}.parentNode) ${elVar}.parentNode.replaceChild(${cur}, ${elVar});`);
    if (mount) mount.node = cur;
  };
  for (const attr of attrs) {
    // §5.2 (S464) — codegen backstop: a QUOTED event-handler attribute with no `${…}` is never
    // written nor wired (E-ATTR-QUOTED-HANDLER, and a static executable value E-ATTR-STATIC-EXECUTABLE; `refuseStaticAttrWrite`). Without this the
    // event branch below wired the quoted text as a listener body.
    if (attr && attr.quoted === true && refuseStaticAttrWrite(attr.name, attr.value, null, tag, attrs)) continue;
    // §17.1.1 (S469 review F4) — see refuseUnloweredElseChain; the refusal fails the compile.
    if (attr && refuseUnloweredElseChain(attr.name, "in lifted markup", null)) continue;
    if (attr.value === null && (attr.name === "if" || attr.name === "show")) {
      // §17.1 / §17.2 — a bare `if` / `show` names no condition: refused, and the
      // element gated off / hidden rather than rendered ungated (fail closed).
      liftConditionValue(null, attr.name, tag, null, attr);
      if (attr.name === "if") gateIf("false", "");
      else emitLiftShowBinding(lines, elVar, "false", "");
    } else if (attr.value === null) {
      // Boolean attribute
      lines.push(`${elVar}.setAttribute(${JSON.stringify(attr.name)}, "");`);
    } else if (/^bind:(value|checked|files|group)$/.test(attr.name)) {
      // LIFT-2 fix (S88) — two-way bind:* wiring inside lift template, parity
      // with top-level bind:* dispatch per §5.4.1 + emit-bindings.ts:268.
      //
      // Pre-fix: emitted literal setAttribute("bind:value", _scrml_reactive_get(...))
      // which gave NO two-way wiring (no addEventListener, no subscription).
      //
      // This fix wires:
      //   1. Initial sync — set the DOM property from the reactive cell.
      //   2. User-input → cell — addEventListener fires _scrml_reactive_set.
      //   3. Cell → DOM — _scrml_reactive_subscribe fires reverse sync.
      //
      // Simplifications vs top-level: no numeric coercion (Number/Range), no
      // enum coercion (<select> + EnumType_toEnum), no compound-path support.
      // Lift template bind:* in v1 is text-shape only; enrich as friction surfaces.
      const flavor = attr.name.split(":")[1]; // value | checked | files | group
      const eventName = flavor === "value" ? "input" : "change";
      // Extract the reactive var name. attr.value may be "@editText" (tokenized
      // form may include leading whitespace). Strip the @-prefix.
      const varRef = attr.value.trim().replace(/^@/, "");
      const varJSON = JSON.stringify(varRef);
      pushLiftBind(lines, elVar, flavor, eventName, varJSON);
    } else if (attr.name === "if") {
      // §17.1 — a render gate, not a display toggle (S88 LIFT-3 wrote the raw
      // expression as an `if` attribute; S88–S469 toggled `style.display`, which
      // left the element and its listeners in the DOM while the condition was false).
      gateIf(emitExprField(null, attr.value, liftExprCtx()), attr.value);
    } else if (attr.name === "show") {
      // §17.2 — a display toggle (emitLiftShowBinding); it was written as a plain attribute.
      emitLiftShowBinding(lines, elVar, emitExprField(null, attr.value, liftExprCtx()), attr.value);
    } else if (attr.name.startsWith("class:")) {
      // §5.5.2 conditional class directive — see the parity branch in
      // emitCreateElementFromMarkup for the value-kind-AST equivalent.
      // attr.value here is the raw source string (e.g. "@isActive",
      // "todo.done", "(item.id == @selected)", "isPicked()"). emitExprField
      // rewrites @-prefixed refs to _scrml_reactive_get(...) and passes
      // closure-captured identifiers (loop iterables) through unchanged.
      const className = attr.name.slice(6);
      const raw = (attr.value ?? "").trim();
      const condExpr = emitExprField(null, raw, liftExprCtx());
      // Bug 64 (S159) — inside a reconciled per-item factory, make class: LIVE-
      // KEYED (re-resolve the item by key on every reconcile; track item-field
      // reads for in-place mutation). Outside a reconcile ctx, the original
      // bare _scrml_effect wrap stands (byte-identical to pre-fix).
      {
        const _toggleStmt = `${elVar}.classList.toggle(${JSON.stringify(className)}, !!(${condExpr}));`;
        if (currentLiftReconcileCtx()) {
          for (const l of maybeWrapLiftPerItemEffect([_toggleStmt])) lines.push(l);
        } else {
          lines.push(`_scrml_effect(() => { ${_toggleStmt} });`);
        }
      }
    } else if (liftEventName(attr.name) !== null) {
      // BUG-6 fix: event attributes like onclick, ondblclick, onsubmit
      // must use addEventListener, not setAttribute
      const eventName = liftEventName(attr.name);
      // Bug 65 (S157) — engine transition `@engine.advance(.X)` / `@engine = .X`
      // in a lifted handler: lower through the SHARED engine machinery (state /
      // message plane / direct-set) BEFORE the generic emitExprField path, which
      // has no engine ctx and would emit `_scrml_reactive_get(...).advance(...)`
      // on the bare variant string (silent TypeError on click). Null engineCtx
      // (engine-free file) skips this — byte-identical to pre-fix.
      const engineLoweredAttr = tryLowerLiftEngineHandler(String(attr.value ?? "").trim(), engineCtx);
      if (engineLoweredAttr !== null) {
        // Bug 73 — per-item handler live-keying (see helper above). Wrap the
        // inner body so the handler re-resolves the live item at fire time.
        lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(`${engineLoweredAttr};`)} }`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
        continue;
      }
      // SPEC §5.2.2 normative: `onclick=fn()` SHALL emit
      // `function(event) { fn(); }` — `fn` is invoked with the user's
      // declared args, NOT auto-threaded `event`. The pre-S96 LIFT-4 fix
      // (S88) replaced `fn()` with `fn(event)` here to match a locked test
      // citing "tutorial §1.5: passes the native event implicitly". Per
      // pa.md Rule 4 (SPEC normative; tutorials and tests do NOT override
      // SPEC), this auto-thread was wrong. S96 Bug 14 user-decision: spec
      // wins, restore the bare-call shape. Escape-hatch for "needs event"
      // is `onclick=${(e) => fn(e)}` (§5.2.2 expression form).
      const handlerSource = attr.value;
      // S140 Bug 59 — string-form sibling of the AST `val.kind==="expr"` fix
      // below (~L760). A synth arrow-string handler `(evt) => { … }` routed
      // through `emitExprField` here falls into Pass 1 `rewritePresenceGuard`,
      // which rewrites it to `if (evt !== null && evt !== undefined) { … }` —
      // no longer callable, so the `function(event) { … }` wrapper applies and
      // `evt` becomes a free var. Mirror the Bug-50 (S138) fix: when the
      // non-interpolated source is an arrow/function-expression, use
      // `rewriteExprArrowBody` (skips presence-guard). The `${…}` interpolation
      // branch keeps its part-splitting escape-hatch behavior unchanged.
      const isSynthCallableHandlerSource =
        typeof handlerSource === "string" &&
        (/^\s*function\s*\(/.test(handlerSource) ||
          /^\s*(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/.test(handlerSource));
      // The value may be a function call like "toggleTodo(todo.id)" or just a name
      const handlerExpr = handlerSource.includes('${') || /\$\s*\{/.test(handlerSource)
        ? (() => {
            const parts = [];
            parseLiftContentParts(handlerSource, parts);
            return parts.map(p => p.type === "expr" ? emitLiftHandlerField(null, p.value, engineCtx) : p.value).join("");
          })()
        : isSynthCallableHandlerSource
          ? checkEngineWritesInText(rewriteExprArrowBody(handlerSource), liftHandlerCtx(engineCtx))
          : emitLiftHandlerField(null, handlerSource, engineCtx);
      // S96 Bug 11+12 fix — when handlerExpr is already a callable (arrow
      // function `(x) => ...` / `x => ...` / function expression
      // `function(...) {...}`), emit it DIRECTLY as the handler. The
      // pre-fix code unconditionally wrapped in `function(event) { ${expr}; }`
      // which made the inner arrow a dead expression-statement — the spec
      // §5.2.1 escape-hatch `onclick=${(e) => fn(e)}` never invoked. Bug 12
      // (closure-capture-in-iteration: `ondragstart=${() => startDrag(task.id)}`)
      // shared this root cause; the FOLLOWUPS framing as a BS-layer parser
      // issue was misdiagnosed. Mirrors the emit-event-wiring.ts Case A/B
      // dispatch for top-level event handlers.
      const trimmedHandler = handlerExpr.trim();
      const isCallable = isCallableJsExprText(trimmedHandler);
      if (isCallable) {
        // Bug 73 — callable-direct per-item handler (string-AST path). Inline the
        // arrow inside a re-resolving wrapper (lexical shadow) so it fires against
        // the LIVE item; null → emit the arrow directly (byte-identical to pre-fix).
        const _shadowH = maybeWrapLiftCallableHandler(handlerExpr);
        if (_shadowH !== null) {
          lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`${_shadowH}`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
        } else {
          lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`${handlerExpr}`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
        }
      } else {
        // Bug 73 — per-item handler live-keying. Re-resolve the live item at fire time.
        lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(`${handlerExpr};`)} }`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
      }
    } else {
      // Check if the value contains interpolation (compact or tokenizer-spaced)
      if (attr.value.includes('${') || /\$\s*\{/.test(attr.value)) {
        // §5.2 (S457) — a srcdoc / an event attribute this path does not wire (`onClick=${…}`)
        // is never written from data (backstop; VP-3 refuses the quoted forms first).
        const _refused = refuseExecutableDataWrite(attr.name, tag, attr.span, attr);
        if (_refused !== null) {
          lines.push(_refused);
          continue;
        }
        // Rebuild as template literal with rewritten expressions
        const parts = [];
        parseLiftContentParts(attr.value, parts);
        let tpl = "`";
        for (const p of parts) {
          if (p.type === "expr") {
            tpl += "${" + emitExprField(null, rewriteRenderCall(p.value), liftExprCtx()) + "}";
          } else {
            tpl += p.value.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
          }
        }
        tpl += "`";
        // §5.2 rule 3 (S457) — a URL attribute whose literal prefix commits to no scheme
        // (`href="${it.url}"`, `href=${it.url}`): the data supplies the scheme; guard the write.
        // S457 — an SVG animation value (`to="${it.url}"` animating `href`) likewise.
        // §5.2 (S479 carve-out 2) — a CSS-url attribute / a `<link>`'s `href`: the guarded setter.
        const _wg = dataAttrWriteGuard(tag, attr.name, attrs);
        if (_wg !== null) {
          pushLiftAttrSet(lines, `${guardedAttrWrite(elVar, attr.name, tpl, _wg)};`);
        } else {
          if (quotedUrlAttrNeedsGuard(tag, attr.name, attr.value, attrs)) {
            tpl = wrapUrlGuard(elVar, attr.name, tpl, urlGuardTarget(tag, attr.name, attrs));
          }
          pushLiftAttrSet(lines, `${elVar}.setAttribute(${JSON.stringify(attr.name)}, ${tpl});`);
        }
      } else {
        lines.push(`${elVar}.setAttribute(${JSON.stringify(attr.name)}, ${JSON.stringify(attr.value)});`);
      }
    }
  }
  return lines;
}

/**
 * Emit JS statements that set the text content of an element from a list of parts.
 * Pure text → textContent assignment. Mixed content → appendChild(createTextNode(`...`)).
 *
 * @param {string} elVar — the variable name of the element
 * @param {Array<{type: string, value: string}>} parts — text/expr parts
 * @returns {string[]} — JS lines
 */
function emitSetContent(elVar, parts) {
  if (!parts || parts.length === 0) return [];

  const hasExpr = parts.some(p => p.type === "expr");

  if (!hasExpr) {
    const combined = parts.map(p => p.value).join("");
    if (!combined.trim()) return [];
    return [`${elVar}.textContent = ${JSON.stringify(combined)};`];
  }

  // Build a template literal for mixed text/expression content
  let tpl = "`";
  for (const p of parts) {
    if (p.type === "expr") {
      tpl += "${" + emitExprField(null, rewriteRenderCall(p.value), liftExprCtx()) + "}";
    } else {
      tpl += p.value.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
    }
  }
  tpl += "`";
  // Bug 64 (S159) — inside a reconciled per-item factory, make interpolated
  // text LIVE-KEYED: create the text node once, then drive its textContent from
  // a live-keyed effect (re-resolves the item by key on every reconcile + tracks
  // item-field reads for in-place mutation). Outside a reconcile ctx this is the
  // unchanged static append.
  if (currentLiftReconcileCtx()) {
    const tnVar = genVar('lift_tn');
    const out = [];
    out.push(`const ${tnVar} = _scrml_g.document.createTextNode("");`);
    out.push(`${elVar}.appendChild(${tnVar});`);
    for (const l of maybeWrapLiftPerItemEffect([`${tnVar}.textContent = ${tpl};`])) out.push(l);
    return out;
  }
  // S213 ss15 items 3+4 (Seam 3) — when the template reads a `<request>`
  // deep-reactive object, wrap the textContent write in `_scrml_effect` so it
  // re-renders on fetch-resolve (mirrors the bare-expr interpolation path).
  if (liftExprReadsRequestState(tpl) || liftLiveWraps(tpl)) {
    const tnVar = genVar('lift_tn');
    return [
      `const ${tnVar} = _scrml_g.document.createTextNode("");`,
      `${elVar}.appendChild(${tnVar});`,
      `_scrml_effect(function() { ${tnVar}.textContent = ${tpl}; });`,
    ];
  }
  return [`${elVar}.appendChild(_scrml_g.document.createTextNode(${tpl}));`];
}

/**
 * Walk a markup AST node recursively and emit createElement chains.
 * Returns the variable name of the root element.
 *
 * @param {object} node — markup AST node { kind:"markup", tag, attributes, children }
 * @param {string[]} lines — accumulator for JS lines
 * @returns {string} — the variable name of the created element
 */
export function emitCreateElementFromMarkup(node, lines, engineCtx = null, scopeVar = null) {
  const tag = node.tag ?? node.tagName ?? "div";
  const attrs = node.attributes ?? node.attrs ?? [];
  const children = node.children ?? [];
  const isVoid = VOID_ELEMENTS.has(tag);

  const elVar = genVar(`lift_el`);
  // §4.17 (S462) — codegen backstop: `<script>` / `<style>` are never built, nor a
  // raw-content body holding their start-tag text.
  if (refuseElementLowering(tag, node) || refuseRawContentLowering(node)) {
    lines.push(`const ${elVar} = _scrml_g.document.createComment("");`);
    return elVar;
  }
  // An `<each>` that IS the lifted node (`lift <each in=@xs …>`, a markup value whose
  // root is an `<each>`) is a list, not an element: it goes through the SAME shared
  // emit-each lowering a nested `<each>` child takes below (tryEmitNestedLiftEach) —
  // so it iterates, its `@.` / `as` names bind, and its `if=` is the row-scoped gate.
  // Before S469 it was built as a literal `<each>` element: its body rendered once
  // with the alias unbound, and its `if=` was a display toggle (content in the DOM).
  // The list's mount node is the one node this factory returns.
  if (tag === "each") {
    const fragVar = genVar("lift_each_frag");
    const eachLines = tryEmitNestedLiftEach(node, scopeVar, fragVar, engineCtx);
    if (eachLines !== null) {
      lines.push(`const ${fragVar} = _scrml_g.document.createDocumentFragment();`);
      for (const l of eachLines) lines.push(l);
      lines.push(`const ${elVar} = ${fragVar}.firstChild ?? _scrml_g.document.createComment("");`);
      return elVar;
    }
  }
  // §17.1.1 (S469 review F4) — lifted markup builds no if=/else chain, so an `else` /
  // `else-if=` here would render unconditionally. Refused: the recorded error fails the
  // compile (no artifact ships); the element is still walked so its other refusals report.
  {
    const _elseAttr = Array.isArray(attrs) ? attrs.find((a) => a && (a.name === "else" || a.name === "else-if")) : null;
    if (_elseAttr) refuseUnloweredElseChain(_elseAttr.name, "in lifted markup", _elseAttr.span ? _elseAttr : node);
  }
  lines.push(`const ${elVar} = _scrml_g.document.createElement(${JSON.stringify(tag)});`);
  // S464 round 5 — each markup child learns its parent's tag (`refuseStaticAttrWrite`).
  for (const c of children) if (c && typeof c === "object" && c.kind === "markup") c._parentTag = tag;

  // §17.1 — the node this factory RETURNS (its parent appends it). Normally the
  // element itself; for an element carrying an `if=` — at ANY position in lifted
  // markup — it is the element⇄comment tracked var (`_scrml_cur_*`), so EITHER the
  // element (cond true) OR a placeholder comment (cond false) is mounted, and the
  // render gate swaps them (emitLiftIfGate). Set only inside the `if=` branch below.
  let _returnVar = elVar;

  // Emit setAttribute calls
  for (const attr of attrs) {
    if (!attr) continue;
    const name = attr.name;
    const val = attr.value;

    // §5.2 (S464) — codegen backstop: a QUOTED event-handler attribute with no `${…}` is never
    // written (E-ATTR-QUOTED-HANDLER, and a static executable value E-ATTR-STATIC-EXECUTABLE; `refuseStaticAttrWrite`).
    if (val && val.kind === "string-literal" && refuseStaticAttrWrite(name, val.value, attr, tag, attrs, node._parentTag ?? null)) continue;

    // LIFT-2 fix (S88) — bind:* two-way wiring (parity with top-level §5.4.1).
    // Recognized before kind-dispatch because the wiring is name-driven, not
    // value-kind-driven. attr.value here is one of: variable-ref (@cell),
    // expr (@compound.field or general expr).
    if (val && (val.kind === "variable-ref" || val.kind === "expr") && /^bind:(value|checked|files|group)$/.test(name)) {
      const flavor = name.split(":")[1]; // value | checked | files | group
      const eventName = flavor === "value" ? "input" : "change";
      // For variable-ref: name is the raw "@cell" form (strip the @).
      // For expr: use raw form to extract the @-prefixed reference. We only
      // support single-cell bind:* in v1; complex expr forms (e.g.
      // `bind:value=@cell ?? default`) are forbidden by spec and surfaced
      // elsewhere — here we just take the first @-ref.
      const rawRef = val.kind === "variable-ref"
        ? (val.name || "").replace(/^@/, "")
        : ((val.raw || "").match(/@([A-Za-z_$][A-Za-z0-9_$.]*)/) || [, ""])[1];
      if (rawRef) {
        const varJSON = JSON.stringify(rawRef.split(".")[0]); // compound root if dotted
        // For dotted paths use _scrml_deep_get/_scrml_deep_set patterns; for v1
        // single-cell, emit direct get/set. Compound-path bind:value is a
        // follow-on extension.
        if (rawRef.includes(".")) {
          // Dotted compound — defer to existing setAttribute path (no fix in v1).
          lines.push(`${elVar}.setAttribute(${JSON.stringify(name)}, _scrml_reactive_get(${varJSON}));`);
        } else {
          pushLiftBind(lines, elVar, flavor, eventName, varJSON);
        }
        continue;
      }
    }

    // §17.1 `if=` (a render gate, emitLiftIfGate: the element is returned / appended
    // as the element⇄comment tracked node) and §17.2 `show=` (a display toggle,
    // emitLiftShowBinding). Both read their condition with liftConditionValue — every
    // value kind an `<each>` row reads; any other kind is refused (E-CG-003) and the
    // element gated off / hidden, never written as a plain attribute (fail closed).
    if (name === "if" || name === "show") {
      const { exprJS, rawText } = liftConditionValue(val, name, tag, attr, node);
      if (name === "if") _returnVar = emitLiftIfGate(lines, elVar, exprJS, rawText, node, val);
      else emitLiftShowBinding(lines, elVar, exprJS, rawText, node, val);
      continue;
    }

    // class:NAME=expr conditional class directive (§5.5.2). Must run BEFORE the
    // generic value-kind dispatch — otherwise `class:dragging` falls through to
    // `setAttribute("class:dragging", ...)`, which is a literal HTML attribute
    // and does nothing useful at runtime.
    //
    // Top-level (non-lift) emission handles this via a stamped marker attribute
    // (`data-scrml-class-NAME`) + querySelector lookup. Inside a lift factory
    // we already have a direct reference to the element (`elVar`), so we wire
    // the reactive effect directly on `elVar` and skip the marker.
    if (val && name.startsWith("class:") && (
      val.kind === "variable-ref" || val.kind === "expr" || val.kind === "call-ref"
    )) {
      const className = name.slice(6);
      let condExpr;
      if (val.kind === "variable-ref") {
        // The text fallback keeps the `@` (see liftConditionValue): a component body
        // expanded into lifted markup arrives without its expression node.
        condExpr = emitExprField(val.exprNode, val.name || "", liftExprCtx());
      } else if (val.kind === "expr") {
        const raw = val.raw ?? "";
        condExpr = emitExprField(reparseLiftAttrRequestRef(val.exprNode, raw), raw, liftExprCtx());
      } else {
        const rawArgs = val.argExprNodes
          ? val.argExprNodes.map(n => emitExprField(n, "", liftExprCtx())).join(", ")
          : (val.args || []).map(a => emitExprField(null, a.trim(), liftExprCtx())).join(", ");
        const rewrittenName = emitExprField(null, val.name, liftExprCtx());
        condExpr = `${rewrittenName}(${rawArgs})`;
      }
      // Bug 64 (S159) — inside a reconciled per-item factory, make class: LIVE-
      // KEYED (re-resolve the item by key on every reconcile; track item-field
      // reads for in-place mutation). Outside a reconcile ctx, the original
      // bare _scrml_effect wrap stands (byte-identical to pre-fix).
      {
        const _toggleStmt = `${elVar}.classList.toggle(${JSON.stringify(className)}, !!(${condExpr}));`;
        if (currentLiftReconcileCtx()) {
          for (const l of maybeWrapLiftPerItemEffect([_toggleStmt])) lines.push(l);
        } else {
          lines.push(`_scrml_effect(() => { ${_toggleStmt} });`);
        }
      }
      continue;
    }

    if (!val || val.kind === "absent") {
      lines.push(`${elVar}.setAttribute(${JSON.stringify(name)}, "");`);
    } else if (val.kind === "string-literal") {
      // g-each-inline-component-prop-member-unsubstituted (Approach B, step 2/3):
      // a string-literal markup attr may carry `${expr}` interpolations
      // (`href="/x/${l.id}"`, an inlined component root `class="pill ${cls(l.status)}"`).
      // The AST-attrs path previously emitted the raw literal via JSON.stringify, so
      // the `${}` shipped UNEVALUATED. Lower it the same way the attrs-string path
      // (emitSetAttrs) and the text path (emitSetContent) do: build a template
      // literal with each `${...}` segment routed through emitExprField, then set
      // the attribute. Inside a reconciled per-item factory, drive it from a live-
      // keyed effect so the attr re-evaluates on reconcile / in-place mutation
      // (matching the interpolated-text path). No-`${}` literals stay the plain
      // JSON.stringify set (byte-identical to pre-fix).
      const sv = String(val.value ?? "");
      if (sv.includes("${") || /\$\s*\{/.test(sv)) {
        const parts = [];
        parseLiftContentParts(sv, parts);
        let tpl = "`";
        for (const pt of parts) {
          if (pt.type === "expr") {
            tpl += "${" + emitExprField(null, rewriteRenderCall(pt.value), liftExprCtx()) + "}";
          } else {
            tpl += pt.value.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
          }
        }
        tpl += "`";
        // §5.2 rule 3 (S457) — guard a URL attribute whose literal prefix commits to no scheme.
        // S457 — an SVG animation value (`to="${it.url}"` animating `href`) likewise.
        // §5.2 (S479 carve-out 2) — a CSS-url attribute / a `<link>`'s `href`: the guarded setter.
        const _wg = dataAttrWriteGuard(tag, name, attrs);
        if (_wg !== null) {
          pushLiftAttrSet(lines, `${guardedAttrWrite(elVar, name, tpl, _wg)};`);
        } else {
          if (quotedUrlAttrNeedsGuard(tag, name, sv, attrs)) tpl = wrapUrlGuard(elVar, name, tpl, urlGuardTarget(tag, name, attrs));
          pushLiftAttrSet(lines, `${elVar}.setAttribute(${JSON.stringify(name)}, ${tpl});`);
        }
      } else {
        lines.push(`${elVar}.setAttribute(${JSON.stringify(name)}, ${JSON.stringify(val.value)});`);
      }
    } else if (val.kind === "variable-ref") {
      // Bug 65 (S157) — a bare `@engineVar` reference is NOT an engine transition
      // (no `.advance` / no assign); it stays a plain handler ref. Engine
      // transitions arrive as `call-ref` (`.advance(.X)`) or `expr` (`@e = .X` /
      // `@e.advance(.X)`), handled below. No engine path needed here.
      // The text fallback keeps the `@` (see liftConditionValue): a component body
      // expanded into lifted markup arrives without its expression node, and the bare
      // name was a ReferenceError at run time (S469 round 2).
      const rewritten = emitExprField(val.exprNode, val.name || "", liftExprCtx());
      if (liftEventName(name) !== null) {
        const eventName = liftEventName(name);
        // Bug 73 — per-item handler live-keying. A bare cell ref (`onclick=@cell`)
        // does not read the item (the iter-scope scan gates it out → stays plain);
        // an item-held handler (`onclick=@.handler`) re-resolves the live item.
        lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(`${rewritten}(_scrml_event);`)} }`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
      } else {
        // §5.2 (S457) — a srcdoc / an event attribute this path does not wire (`onClick=it.f`)
        // is never written from data.
        // §5.2 (S457) — a srcdoc is never written from data, wherever the write is emitted (a declared
        // component prop written onto an expanded root included). Every `on…` name is wired above.
        const _refused = refuseExecutableDataWrite(name, tag, attr?.span ?? val?.span, attr);
        if (_refused !== null) {
          lines.push(_refused);
        } else {
          // §5.2 rule 3 (S457) — a URL attribute (or an SVG animation value writing one)
          // bound to a value: guard the write.
          const _v = dynamicUrlAttrNeedsGuard(tag, name, attrs)
            ? wrapUrlGuard(elVar, name, rewritten, urlGuardTarget(tag, name, attrs))
            : rewritten;
          // §5.2 (S479 carve-out 2) — a CSS-url attribute / a `<link>`'s `href`: the guarded setter.
          const _wg = dataAttrWriteGuard(tag, name, attrs);
          pushLiftAttrSet(lines, _wg !== null
            ? `${guardedAttrWrite(elVar, name, rewritten, _wg)};`
            : `${elVar}.setAttribute(${JSON.stringify(name)}, ${_v});`);
        }
      }
    } else if (val.kind === "call-ref") {
      // Function call in attribute — reconstruct full call with arguments.
      // SPEC §5.2.2: `onclick=fn()` emits `function(event) { fn(); }`; declared
      // args forwarded verbatim, NOT auto-threaded with `event`. The S88 LIFT-4
      // fix used to auto-inject `event` for empty-args; S96 Bug 14 reverted
      // that per Rule 4 + user decision. See companion fix at line ~480 (the
      // legacy-attrs path) for the same restoration.
      const rewrittenArgs = val.argExprNodes
        ? val.argExprNodes.map(n => emitLiftHandlerField(n, "", engineCtx)).join(", ")
        : (val.args || []).map(a => emitLiftHandlerField(null, a.trim(), engineCtx)).join(", ");
      const rewrittenName = emitExprField(null, val.name, liftExprCtx());
      if (liftEventName(name) !== null) {
        const eventName = liftEventName(name);
        // Bug 65 (S157) — engine `.advance(.X)` parses as a call-ref
        // `{ name:"@engine.advance", args:[".X"] }`. Reconstruct the call text and
        // route it through the SHARED engine machinery (state / message plane);
        // otherwise the plain-call emission stands (no regression to fn-call handlers).
        const callTextForEngine = `${val.name}(${(val.args || []).map((a) => String(a).trim()).join(", ")})`;
        const engineLoweredCall = tryLowerLiftEngineHandler(callTextForEngine, engineCtx);
        if (engineLoweredCall !== null) {
          // Bug 73 — per-item handler live-keying (see helper above). Wrap the
        // inner body so the handler re-resolves the live item at fire time.
        lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(`${engineLoweredCall};`)} }`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
        } else {
        const callExpr = `${rewrittenName}(${rewrittenArgs})`;
        // Bug 73 — per-item handler live-keying (see helper above). Wrap the
        // inner body so the handler re-resolves the live item at fire time.
        lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(`${callExpr};`)} }`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
        }
      } else {
        const callExpr = `${rewrittenName}(${rewrittenArgs})`;
        const _cv = `_scrml_g.String(${callExpr} ?? "")`;
        // §5.2 (S457) — never write a srcdoc / an unwired event attribute from data.
        // §5.2 (S457) — a srcdoc is never written from data, wherever the write is emitted (a declared
        // component prop written onto an expanded root included). Every `on…` name is wired above.
        const _refused = refuseExecutableDataWrite(name, tag, attr?.span ?? val?.span, attr);
        if (_refused !== null) {
          lines.push(_refused);
        } else {
          // §5.2 rule 3 (S457) — a URL attribute computed by a call: guard the write.
          const _gv = dynamicUrlAttrNeedsGuard(tag, name, attrs)
            ? wrapUrlGuard(elVar, name, _cv, urlGuardTarget(tag, name, attrs))
            : _cv;
          // §5.2 (S479 carve-out 2) — a CSS-url attribute / a `<link>`'s `href`: the guarded setter.
          const _wg = dataAttrWriteGuard(tag, name, attrs);
          pushLiftAttrSet(lines, _wg !== null
            ? `${guardedAttrWrite(elVar, name, _cv, _wg)};`
            : `${elVar}.setAttribute(${JSON.stringify(name)}, ${_gv});`);
        }
      }
    } else if (typeof val === "string") {
      // Raw string value. §5.2 (S464) — written verbatim as attribute text, so an `on…` name is a
      // static handler the browser would run: refused (fail closed — `refuseStaticAttrWrite`).
      if (refuseStaticAttrWrite(name, val, attr, tag, attrs)) continue;
      lines.push(`${elVar}.setAttribute(${JSON.stringify(name)}, ${JSON.stringify(val)});`);
    } else if (val.kind === "expr" || val.kind === "props-block") {
      // Inline expression from ${...} attribute (e.g. oninput=${@var = event.target.value})
      // or props-block. For event attrs, use addEventListener; otherwise setAttribute.
      const raw = val.raw ?? val.propsDecl ?? "";
      if (liftEventName(name) !== null) {
        const eventName = liftEventName(name);
        // S446 (S439 #4) — a §5.2.3 multi-statement handler (`${a; b}`) carries
        // its PARSED statement list (`val.handlerBlock.stmts`, ast-builder
        // parseLiftTag → attachHandlerStatementList). Lower the statement nodes
        // as a function body through the shared emitHandlerStatementList — the
        // same lowering top-level, engine-arm and `<each>` handlers use — so
        // every statement runs (pre-S446 only the first did). The row binding
        // is a plain JS closure variable here, so no iter-scope rewrite is
        // needed; Bug-73 live-keying still wraps the body. A 1-statement value
        // has no handlerBlock and takes the paths below, unchanged.
        if (val.handlerBlock && Array.isArray(val.handlerBlock.stmts)) {
          const _liftReqIds = currentLiftRequestIds();
          const blockBody = emitHandlerStatementList(val.handlerBlock.stmts, {
            ...(engineCtx?.engineExprCtxExtras ?? {}),
            engineBindings: engineCtx?.engineRewriteCtx?.engineBindings ?? null,
            ...(_liftReqIds ? { requestIds: _liftReqIds } : {}),
          });
          // S446 (S439 #4) — await a server-call cell write in place so the next
          // statement sees the resolved value (js-async-analysis ColorOpts).
          lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(blockBody)} }`, attr?.span, { ...activeHandlerStatementListColor(val.handlerBlock.stmts), boundaryId: `on${eventName} lift row` }))});`);
          continue;
        }
        // Bug 65 (S157) — engine transition `${@engine.advance(.X)}` (CallExpr) /
        // `${@engine = .X}` (AssignExpr) in a lifted handler: lower through the
        // SHARED engine machinery (state / message plane / direct-set) BEFORE the
        // generic emitExprField path, which has no engine ctx and would emit
        // `_scrml_reactive_get(...).advance(...)` against the bare variant string
        // (silent TypeError on click — `node --check` passes). Null engineCtx
        // (engine-free file) skips this — byte-identical to pre-fix.
        const engineLoweredExpr = tryLowerLiftEngineHandler(String(raw).trim(), engineCtx);
        if (engineLoweredExpr !== null) {
          // Bug 73 — per-item handler live-keying (see helper above). Wrap the
        // inner body so the handler re-resolves the live item at fire time.
        lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(`${engineLoweredExpr};`)} }`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
          continue;
        }
        // S140 Bug 59 — when this onevent value is a synth arrow-string with
        // NO structured exprNode (the emit-table-for per-row checkbox onchange
        // builds `{ kind:"expr", raw:"(evt) => { … }" }` directly), routing the
        // raw string through `emitExprField` falls into `rewriteExprWithDerived`
        // → Pass 1 `rewritePresenceGuard`, which matches `( ident ) => { body }`
        // as a §42 presence-guard and rewrites it to `if (evt !== null && evt
        // !== undefined) { body }`. That `if`-statement is no longer callable,
        // so the `function(event) { … }` wrapper below applies and `evt`
        // becomes a free var → `ReferenceError: evt is not defined` at runtime
        // (silent miscompile; `node --check` passes). This is the per-row
        // RESIDUAL of Bug 50 (RESOLVED S138 `c89f1176`), which patched only the
        // delegated master-checkbox path in emit-event-wiring.ts. Mirror that
        // fix here: when there is no structured exprNode AND the source is an
        // arrow/function-expression, use `rewriteExprArrowBody` (skips Pass 1
        // presence-guard). When `val.exprNode` IS present, the structured
        // emitExprField → emitLambda path already handles arrows correctly.
        const isSynthCallableSource =
          !val.exprNode &&
          typeof raw === "string" &&
          (/^\s*function\s*\(/.test(raw) ||
            /^\s*(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/.test(raw));
        const rewritten = isSynthCallableSource
          ? checkEngineWritesInText(rewriteExprArrowBody(raw), liftHandlerCtx(engineCtx))
          // g-request-ref-in-lift-event-handler-attr-misroute — a `<#id>`-leading
          // handler (`onclick=${<#profile>.reload()}`) arrives as an escape-hatch
          // node (ast-builder skips the `<`-leading expr); handing it straight to
          // `emitExprField` takes the string fallback → mis-routes to the §36
          // `_scrml_input_state_registry` (never populated for a request → a
          // ReferenceError at click, silent at exit 0). Recover the structured node
          // the same way the non-event value/if/class attr siblings do (L1713 /
          // L1448 / L1530), gated to registered requests so a non-request handler
          // stays byte-identical. `liftExprCtx()` already threads the request-id set.
          : emitLiftHandlerField(reparseLiftAttrRequestRef(val.exprNode, raw), raw, engineCtx);
        // S96 Bug 11+12 fix — if the expression IS a callable (arrow
        // function or function expression), use it directly per SPEC §5.2.2:
        //   `onclick=${(e) => fn(e, arg)}` — `${}` expression used as-is.
        // Pre-fix wrapped in `function(event) { ${expr}; }`, making the inner
        // arrow a dead expression-statement that never runs. Bug 12
        // (closure-capture-in-iteration) is the same root cause as Bug 11;
        // both collapsed to this single fix at the AST-attrs path.
        const trimmedExpr = rewritten.trim();
        const isCallable = isCallableJsExprText(trimmedExpr);
        if (isCallable) {
          // Bug 73 — callable-direct per-item handler: a separately-defined arrow
          // keeps its create-time closure, so a runtime "rebind" does nothing. The
          // helper INLINES the arrow inside a wrapper whose `let <iterVar>` lexically
          // provides the binding the arrow's free `<iterVar>` reference resolves to.
          // Returns null (→ emit the arrow directly, byte-identical) when no wrap applies.
          const _shadow = maybeWrapLiftCallableHandler(rewritten);
          if (_shadow !== null) {
            lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`${_shadow}`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
          } else {
            lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`${rewritten}`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
          }
        } else {
          // Bug 73 — function-body per-item handler: re-resolve the live item at fire time.
          lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(`${rewritten};`)} }`, attr?.span, { boundaryId: `on${eventName} lift row` }))});`);
        }
      } else {
        const rewritten = emitExprField(reparseLiftAttrRequestRef(val.exprNode, raw), raw, liftExprCtx());
        const _ev = `_scrml_g.String(${rewritten} ?? "")`;
        // §5.2 (S457) — never write a srcdoc / an unwired event attribute (`ONCLICK=${…}`) from data.
        // §5.2 (S457) — a srcdoc is never written from data, wherever the write is emitted (a declared
        // component prop written onto an expanded root included). Every `on…` name is wired above.
        const _refused = refuseExecutableDataWrite(name, tag, attr?.span ?? val?.span, attr);
        if (_refused !== null) {
          lines.push(_refused);
        } else {
          // §5.2 rule 3 (S457) — `href=${expr}`: the expression supplies the scheme; guard the write
          // (and an SVG animation value writing a URL attribute).
          const _gv = dynamicUrlAttrNeedsGuard(tag, name, attrs)
            ? wrapUrlGuard(elVar, name, _ev, urlGuardTarget(tag, name, attrs))
            : _ev;
          // §5.2 (S479 carve-out 2) — a CSS-url attribute / a `<link>`'s `href`: the guarded setter.
          const _wg = dataAttrWriteGuard(tag, name, attrs);
          pushLiftAttrSet(lines, _wg !== null
            ? `${guardedAttrWrite(elVar, name, _ev, _wg)};`
            : `${elVar}.setAttribute(${JSON.stringify(name)}, ${_gv});`);
        }
      }
    } else if (val && val.kind) {
      // Exhaustiveness guard — surface unhandled attribute value kinds
      console.warn(`[emit-lift] unhandled attribute value kind: ${val.kind} for attr "${name}"`);
    }
  }

  if (!isVoid) {
    for (const child of children) {
      if (!child) continue;

      if (child.kind === "text") {
        // SPEC §67.6 (S462 md phase 2) — a lowered `<md>` text node: its plain text as a text
        // node, never parsed and never interpolated (whitespace kept — a soft break is text).
        if (typeof child._mdText === "string") {
          if (child._mdText !== "") lines.push(`${elVar}.appendChild(_scrml_g.document.createTextNode(${JSON.stringify(child._mdText)}));`);
          continue;
        }
        const text = child.value ?? child.text ?? "";
        // §4.17 (S462 Q21) — a raw-content body is DISPLAY TEXT: never interpolated,
        // `<` / `>` encoded, parsed through an inert <template> so the author's entities
        // display as the characters they name and a bare nested <code>/<pre> stays an element.
        if (isRawContentElement(node)) {
          if (text !== "") for (const l of rawContentDomLines(text, elVar, () => genVar("lift_raw"))) lines.push(l);
          continue;
        }
        // g-emit-lift-markup-text-interp-not-lowered (ss20 items 4+5): a markup
        // TEXT child whose value carries an un-split `${...}` interpolation. The
        // top-level emit-expr "markup-value" salvage path (ternary arms / bare
        // markup-value-in-expression) hands the whole "Saved ${@cell}" string
        // through as ONE text child — unlike the const-derived / fn-return /
        // in-arm-extraction paths, which split text from interp UPSTREAM so this
        // branch only ever saw clean text. Pre-fix the literal JSON.stringify
        // shipped a raw "${@cell}" to the DOM. Lower it exactly the way the
        // sibling logic-block bare-expr branch (below) and the interpolated-attr
        // path (above) do: split into per-segment text nodes, routing each
        // `${...}` through emitExprField so the interpolation is REACTIVE
        // (re-evaluated by the enclosing display/derived effect on cell change),
        // honouring the request-state seam. Genuinely-static text (no `${}`)
        // keeps the byte-identical literal append.
        //
        // SCOPED to NON-EACH callers (`!currentLiftReconcileCtx()`): inside an
        // `<each>` / `<tableFor>` per-item factory the each machinery + the
        // sibling logic-block branch already lower interp with the correct ITER
        // scope (`@row` → the loop-local `row` via maybeWrapLiftPerItemEffect),
        // so this branch must NOT intercept — re-lowering here would emit a
        // reactive cell read (`_scrml_reactive_get("row")`) against a non-existent
        // "row" cell. In a reconcile ctx we fall through to the byte-identical
        // literal append (pre-fix behaviour; the each path owns its own interp).
        const _hasInterp = text.includes("${") || /\$\s*\{/.test(text) || text.includes("$$");
        if (_hasInterp) {
          const _tparts = [];
          parseLiftContentParts(text, _tparts);
          for (const _pt of _tparts) {
            if (_pt.type === "expr") {
              const _rw = cleanRenderPlaceholder(emitExprField(null, rewriteRenderCall(_pt.value), liftExprCtx()));
              if (_rw.trim() === "") continue;
              if (currentLiftReconcileCtx()) {
                // g-emit-lift-reconcile-prefixed-interp-not-lowered (S377): a
                // reconciled per-item text child with a LITERAL PREFIX directly
                // before the `${…}` (e.g. `P${it.x}`) stays glued as ONE text
                // child — the AST only splits an interpolation preceded by a
                // NON-word char (`n=${…}` / `Val: ${…}` split upstream into a
                // sibling bare-expr child, which the reconcile path below already
                // lowers). Pre-fix, such a glued child fell through to the raw
                // `JSON.stringify(text)` append and shipped a literal `${it.x}`
                // to the DOM. Split + lower each `${…}` LIVE-KEYED, byte-identical
                // to the sibling logic-block bare-expr reconcile branch (Bug 64,
                // S159): stable text node + `maybeWrapLiftPerItemEffect`, so the
                // interp re-resolves the item by key on every reconcile. The each
                // path does NOT own this glued child's interp (that was the bug),
                // so there is no double-emission with the sibling branch.
                // SCOPE: this closes the GLUED case only (interp shipped as raw
                // literal). A SEPARATE, pre-existing UPSTREAM bug drops the
                // whitespace ADJACENT to a non-word-split interp (`Val ${x}` →
                // "Val7", `Saved ${@cell}` → "Savedhello") — the AST strips the
                // trailing space when it splits the text child. Different root
                // (parser, not codegen), broader surface (top-level too), its own
                // reds in g-emit-lift-markup-text-interp.browser.test.js; NOT
                // fixed here. See g-ast-markup-text-interp-adjacent-space-dropped.
                const _tn = genVar('lift_tn');
                lines.push(`const ${_tn} = _scrml_g.document.createTextNode("");`);
                lines.push(`${elVar}.appendChild(${_tn});`);
                for (const l of maybeWrapLiftPerItemEffect([`${_tn}.textContent = _scrml_g.String((${_rw}) ?? "");`])) lines.push(l);
              } else if (liftExprReadsRequestState(_rw) || liftLiveWraps(_rw)) {
                const _tn = genVar('lift_tn');
                lines.push(`const ${_tn} = _scrml_g.document.createTextNode("");`);
                lines.push(`${elVar}.appendChild(${_tn});`);
                lines.push(`_scrml_effect(function() { ${_tn}.textContent = _scrml_g.String((${_rw}) ?? ""); });`);
              } else {
                lines.push(`${elVar}.appendChild(_scrml_g.document.createTextNode(_scrml_g.String((${_rw}) ?? "")));`);
              }
            } else if (_pt.value !== "") {
              lines.push(`${elVar}.appendChild(_scrml_g.document.createTextNode(${JSON.stringify(_pt.value)}));`);
            }
          }
        } else if (text.trim()) {
          lines.push(`${elVar}.appendChild(_scrml_g.document.createTextNode(${JSON.stringify(text)}));`);
        }
      } else if (child.kind === "markup") {
        // Bug 72 (S158) — a nested `<each>` child: route through the SHARED
        // emit-each machinery (inner `@.` lowers to the inner iter var) instead
        // of rendering a literal `<each>` element with a raw-`@.` body. Falls
        // through to the generic recurse when not a usable each (scopeVar null
        // at top level, or no in=/of= source).
        const childTag = child.tag ?? child.tagName ?? child.name ?? "";
        if (childTag === "each") {
          const eachLines = tryEmitNestedLiftEach(child, scopeVar, elVar, engineCtx);
          if (eachLines !== null) {
            for (const l of eachLines) lines.push(l);
            continue;
          }
        }
        const childVar = emitCreateElementFromMarkup(child, lines, engineCtx, scopeVar);
        lines.push(`${elVar}.appendChild(${childVar});`);
      } else if (child.kind === "logic") {
        // Logic block in markup — dispatch each body node by kind:
        //   - bare-expr      → text-node interpolation (${expr})
        //   - lift-expr      → nested lift, routed to elVar as container
        //   - for-stmt       → for-of loop with inner lift routed to elVar (S87 Bug-6 fix)
        //   - if-stmt        → ${if (cond) { lift ... }} routed to elVar
        //   - bare statements → emitted via emitLogicNode (e.g. const/let decls
        //                      inside ${ ... } such as `${ const x = f() }`)
        //
        // Bug-6 fix: previously, only bare-expr was handled and for-stmt/if-stmt
        // children were silently dropped, causing `lift <ul>${ for (r of rows) {
        // lift <li>${r.name}/ }}</ul>` to emit a bare <ul> with NO <li> children.
        if (child.body) {
          // s427-lift-body-lowering — the block's declared-name scope, seeded from
          // the body that emits this lift (see pushLiftScopeNames).
          const _blockNames = liftScopeNamesCopy();
          for (const logicChild of child.body) {
            if (!logicChild) continue;
            // Phase 4d Step 8: ExprNode-only (bare-expr.expr deleted)
            if (logicChild.kind === "bare-expr" && (logicChild.exprNode || logicChild.expr)) {
              const rewritten = cleanRenderPlaceholder(emitExprField(logicChild.exprNode, rewriteRenderCall(logicChild.expr ?? ""), liftExprCtx()));
              // gate-found-invalid-js-fix-wave (S141): a `${...}` interpolation whose
              // expression lowers to the EMPTY string emits `String(() ?? "")` — invalid
              // JS (`()` is empty parens, the gate's E-CODEGEN-INVALID-LOGIC). This happens
              // when a render-slot (`${render header()}`) is substituted away to nothing
              // by the component-expander, leaving a `bare-expr` with an empty escape-hatch
              // node (example 12-snippets-slots shipped invalid .client.js this way). An
              // empty interpolation has no text to render, so SKIP the text-node append
              // entirely rather than emit a malformed `String(() ?? "")`.
              if (rewritten.trim() === "") continue;
              // GITI-019: parenthesize the source expr before the `?? ""` coalesce guard.
              // ES2020 forbids mixing `??` with a top-level `||`/`&&` operand without
              // explicit parens (e.g. `a || b ?? ""` is a SyntaxError). Wrapping the
              // inner expr unconditionally is safe for every shape and is the simplest
              // lowering. Scope: lift-loop/markup-embedded text interpolation only.
              // Bug 64 (S159) — inside a reconciled per-item factory, make this
              // `${...}` interpolation LIVE-KEYED (stable text node + live-keyed
              // effect). Outside a reconcile ctx, unchanged static append.
              if (currentLiftReconcileCtx()) {
                const tnVar = genVar('lift_tn');
                lines.push(`const ${tnVar} = _scrml_g.document.createTextNode("");`);
                lines.push(`${elVar}.appendChild(${tnVar});`);
                for (const l of maybeWrapLiftPerItemEffect([`${tnVar}.textContent = _scrml_g.String((${rewritten}) ?? "");`])) lines.push(l);
              } else if (liftExprReadsRequestState(rewritten) || liftLiveWraps(rewritten)) {
                // S213 ss15 items 3+4 (Seam 3) — the interpolation reads a
                // `<request>` deep-reactive object; wrap the text-node write in
                // `_scrml_effect` so it re-renders when the fetch resolves
                // (loading → data). Stable text node + effect mirrors the
                // inline-path render bridge.
                const tnVar = genVar('lift_tn');
                lines.push(`const ${tnVar} = _scrml_g.document.createTextNode("");`);
                lines.push(`${elVar}.appendChild(${tnVar});`);
                lines.push(`_scrml_effect(function() { ${tnVar}.textContent = _scrml_g.String((${rewritten}) ?? ""); });`);
              } else {
                lines.push(`${elVar}.appendChild(_scrml_g.document.createTextNode(_scrml_g.String((${rewritten}) ?? "")));`);
              }
            } else if (logicChild.kind === "lift-expr") {
              // Nested ${ lift <inner/> } inside markup — route to current element
              const code = emitLiftExpr(logicChild, { containerVar: elVar, engineCtx: lateLiftEngineCtx(engineCtx), declaredNames: _blockNames });
              if (code) lines.push(code);
            } else if (logicChild.kind === "for-stmt") {
              // ${ for (r of @rows) { lift <li>...</li> } } — route inner lifts to elVar
              const code = emitForStmtWithContainer(logicChild, elVar, { engineCtx: lateLiftEngineCtx(engineCtx), declaredNames: _blockNames });
              if (code) lines.push(code);
            } else if (logicChild.kind === "if-stmt") {
              // ${ if (cond) { lift <inner/> } } — recurse with elVar as container.
              // Walk consequent/alternate, routing lift-expr/for-stmt to elVar;
              // emit a JS if/else around the result.
              const code = emitIfStmtWithContainer(logicChild, elVar, { engineCtx: lateLiftEngineCtx(engineCtx), declaredNames: _blockNames });
              if (code) lines.push(code);
            } else {
              // Bare statement (e.g. `const x = f()` inside ${...}) — pass through
              const code = emitLogicNode(logicChild, { declaredNames: _blockNames });
              if (code) lines.push(code);
            }
          }
        }
      }
    }
  }

  // Normally `elVar`; for an element with an `if=` the element⇄comment tracked
  // var, so the parent mounts the §17.1 render-gate node (see the `if=` branch above).
  return _returnVar;
}

// ---------------------------------------------------------------------------
// Markup-as-value expression lowering (markup-value-in-expression-2026-06-17)
// ---------------------------------------------------------------------------

/**
 * Lower a single markup node (from ast-builder's parseLiftTag) to a JS
 * EXPRESSION that evaluates to the built DOM node. This is the markup-as-value
 * (Pillar 1, SPEC §1.4 / §7.4) primitive for markup appearing in EXPRESSION
 * position — ternary consequent/alternate, a `return <markup>` value, and an
 * inline `${ cond ? <markup> : <markup> }` interpolation arm.
 *
 * The bare markup-typed derived `const <x> = <markup>` path (emit-logic.ts C1
 * arm 2) already lowers via emitCreateElementFromMarkup into a NAMED factory
 * function. This helper produces the same DOM-building body, but wrapped in an
 * IIFE so it can sit anywhere a JS expression goes — the markup VALUE is the
 * node the IIFE returns.
 *
 * Returns a string of the form
 *   `(function () { const _scrml_lift_el_N = document.createElement("span"); …; return _scrml_lift_el_N; })()`
 *
 * The `engineCtx` / `scopeVar` args are forwarded to emitCreateElementFromMarkup
 * unchanged so `${...}` interpolations + reactive attributes inside the markup
 * lower identically to the named-factory path.
 */
export function emitMarkupValueExpr(node, engineCtx = null, scopeVar = null) {
  const bodyLines = [];
  const rootVar = emitCreateElementFromMarkup(node, bodyLines, engineCtx, scopeVar);
  const indented = bodyLines.map((l) => `  ${l}`).join("\n");
  return `(function () {\n${indented}\n  return ${rootVar};\n})()`;
}

// ---------------------------------------------------------------------------
// Tag expression string parser (for tokenizer-fragmented lift expressions)
// ---------------------------------------------------------------------------

/**
 * @deprecated S14 Lift Approach C — parseLiftTag in ast-builder.js now produces
 * structured {kind: "markup"} nodes for inline lift markup. This string parser
 * is only reached via legacy test fixtures that hard-code {kind: "expr"} with
 * bare-`/` closer syntax. Can be deleted once all test fixtures are migrated.
 *
 * Parse a tokenizer-spaced tag expression string into { tag, attrsStr, content }.
 *
 * Input: `< div class = "card" > content /`
 * or:    `< li > Step content /`
 * or:    `< img src = "x.jpg" alt = "Photo" /`   (self-closing void element)
 *
 * The tokenizer separates `<` from the tag name and `=` from attribute values with spaces.
 * This parser handles that spacing correctly.
 *
 * @param {string} expr
 * @returns {{ tag: string, attrsStr: string, content: string } | null}
 */
function parseTagExprString(expr) {
  if (!expr) return null;
  const s = expr.trim();
  if (s[0] !== '<') return null;

  let i = 1;

  // Skip whitespace after <
  while (i < s.length && /\s/.test(s[i])) i++;

  // Skip if next char is / (closing tag)
  if (i < s.length && s[i] === '/') return null;

  // Read tag name
  const tagStart = i;
  while (i < s.length && /[A-Za-z0-9-]/.test(s[i])) i++;
  if (i === tagStart) return null; // No tag name
  let tag = s.slice(tagStart, i);
  [tag, i] = joinSpacedHyphenName(s, tag, i);

  // Read attributes — everything up to (but not including) the first unquoted >
  const attrsStart = i;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '>') break;
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      while (i < s.length && s[i] !== q) {
        if (s[i] === '\\') i++;
        i++;
      }
      if (i < s.length) i++; // consume closing quote
      continue;
    }
    i++;
  }
  const attrsStr = s.slice(attrsStart, i).trim();

  // Consume the > if present
  if (i < s.length && s[i] === '>') i++;

  // Skip whitespace after >
  while (i < s.length && /\s/.test(s[i])) i++;

  // Content is everything after the `>`, with the trailing `/` (lift closer) stripped
  let content = s.slice(i);
  content = content.replace(/\s*\/\s*$/, "").trim();

  return { tag, attrsStr, content };
}

/**
 * Emit createElement JS from a tokenizer-spaced tag expression string.
 * Returns { lines: string[], varName: string } or null if not a tag expression.
 *
 * Only handles simple content (text + interpolations).
 * Content containing nested tags (tokenizer-spaced `< tag`) is left to the caller.
 *
 * @deprecated S14 Lift Approach C — real code uses emitCreateElementFromMarkup
 * via the structured {kind: "markup"} path. Only legacy test fixtures reach here.
 *
 * @param {string} expr — raw tokenizer string like `< li > ${item} /`
 * @returns {{ lines: string[], varName: string } | null}
 */
/**
 * §4.17 (S465, g-lift-pre-code-not-raw-content-s462) — in a lift STRING (malformed lifted
 * markup the tag parser declined, collected by collectLiftExpr), every `<pre …>` / `<code …>`
 * body is written exactly as in source up to its close tag (the block splitter's rule: the
 * first `</pre>` / `</code>`, ASCII case-insensitive). Replace each body with its sealed
 * transport form (sealRawContentBody, raw-content-encode.ts) so the string reader below cannot read it as tags,
 * closers or `${…}`; emitCreateElementFromExprString unseals it for the raw element.
 * Quoted strings outside raw bodies are stepped over (a `<pre` inside an attribute value is
 * not an opener).
 */
function sealLiftStringRawBodies(s) {
  if (!/<\s*(?:pre|code)\b/i.test(s)) return s;
  let out = "";
  let k = 0;
  while (k < s.length) {
    const ch = s[k];
    if (ch === '"' || ch === "'" || ch === "`") {
      let e = k + 1;
      while (e < s.length && s[e] !== ch) { if (s[e] === "\\") e++; e++; }
      out += s.slice(k, e + 1);
      k = e + 1;
      continue;
    }
    if (ch === "<") {
      const m = /^<\s*([A-Za-z][A-Za-z0-9-]*)/.exec(s.slice(k, k + 64));
      if (m && isRawContentElement({ kind: "markup", tag: m[1] })) {
        // The opener: to its `>`, stepping over quoted attribute values.
        let e = k + m[0].length;
        while (e < s.length && s[e] !== ">") {
          if (s[e] === '"' || s[e] === "'") { const q = s[e]; e++; while (e < s.length && s[e] !== q) e++; }
          e++;
        }
        if (e >= s.length || /\/\s*$/.test(s.slice(k, e))) { out += s.slice(k, e + 1); k = e + 1; continue; }
        const needle = `</${m[1].toLowerCase()}>`;
        const close = s.toLowerCase().indexOf(needle, e + 1);
        if (close < 0) { out += s.slice(k); break; }
        // The close tag is written as the string reader's element closer, a bare `/`.
        out += s.slice(k, e + 1) + sealRawContentBody(s.slice(e + 1, close)) + " /";
        k = close + needle.length;
        continue;
      }
    }
    out += ch;
    k++;
  }
  return out;
}

function emitCreateElementFromExprString(expr) {
  const parsed = parseTagExprString(expr);
  if (!parsed) return null;

  const { tag, attrsStr, content } = parsed;
  const isVoid = VOID_ELEMENTS.has(tag);
  const lines = [];
  const elVar = genVar(`lift_el`);

  // §4.17 (S462) — codegen backstop: `<script>` / `<style>` are never built.
  if (refuseElementLowering(tag, null)) {
    return { lines: [`const ${elVar} = _scrml_g.document.createComment("");`], varName: elVar };
  }

  lines.push(`const ${elVar} = _scrml_g.document.createElement(${JSON.stringify(tag)});`);

  // Parse and emit attributes. `mount.node` is what the caller appends: the element,
  // or — under an `if=` — its element⇄comment tracked node (§17.1).
  const mount = { node: elVar };
  if (attrsStr) {
    const attrs = parseAttrs(attrsStr);
    const attrLines = emitSetAttrs(elVar, attrs, null, tag, mount);
    for (const l of attrLines) lines.push(l);
  }

  // §4.17 (S465) — a `<pre>` / `<code>` here holds a raw body, sealed by the lift
  // collector (sealRawContentBody): it is display text written by the one raw-body
  // rule, never split into tags or interpolations.
  if (!isVoid && isRawContentElement({ kind: "markup", tag })) {
    const sealed = content ? unsealRawContentBody(content) : null;
    const body = sealed !== null
      ? sealed
      : (content || "").replace(/<\s*\/\s*[A-Za-z]*\s*>\s*$/, "").replace(/\s*\/\s*$/, "");
    if (body !== "") for (const l of rawContentDomLines(body, elVar, () => genVar("lift_raw"))) lines.push(l);
    return { lines, varName: mount.node };
  }

  // Emit content
  if (content && !isVoid) {
    if (hasNestedTag(content)) {
      // Content contains nested child elements — split into child segments and recurse.
      // Each child is either a `< tag ... /` element or text between elements.
      const childSegments = splitChildTagSegments(content);
      for (const seg of childSegments) {
        const trimmed = seg.trim();
        if (!trimmed) continue;
        if (hasNestedTag(trimmed) || /^<\s*[A-Za-z]/.test(trimmed)) {
          // Child element — recurse
          const childResult = emitCreateElementFromExprString(trimmed);
          if (childResult) {
            for (const l of childResult.lines) lines.push(l);
            lines.push(`${elVar}.appendChild(${childResult.varName});`);
          }
        } else {
          // Text content between child elements
          const textParts = [];
          parseLiftContentParts(trimmed, textParts);
          if (textParts.length > 0) {
            const textLines = emitSetContent(elVar, textParts);
            for (const l of textLines) lines.push(l);
          }
        }
      }
    } else {
      const parts = [];
      parseLiftContentParts(content, parts);
      if (parts.length > 0) {
        const contentLines = emitSetContent(elVar, parts);
        for (const l of contentLines) lines.push(l);
      }
    }
  }

  return { lines, varName: mount.node };
}

/**
 * Split a content string containing multiple child elements into segments.
 * Each segment is either a complete `< tag ... /` element or text between elements.
 * Uses `/` as the element closer, tracking `<` depth to handle nesting.
 */
function splitChildTagSegments(content) {
  const segments = [];
  let i = 0;
  let segStart = 0;

  while (i < content.length) {
    // Look for a tag open: `< letter` (tokenizer-spaced)
    if (content[i] === '<') {
      let j = i + 1;
      while (j < content.length && /\s/.test(content[j])) j++;
      if (j < content.length && /[A-Za-z]/.test(content[j])) {
        // Found a child tag start — push any text before it
        const textBefore = content.slice(segStart, i).trim();
        if (textBefore) segments.push(textBefore);

        // Find the matching closer `/` for this tag, tracking nesting
        let depth = 1;
        let k = j;
        // Skip past tag name
        while (k < content.length && /[A-Za-z0-9-]/.test(content[k])) k++;
        // Scan for the matching `/` closer
        let inString = null;
        while (k < content.length && depth > 0) {
          const ch = content[k];
          if (inString) {
            if (ch === '\\') { k++; }
            else if (ch === inString) { inString = null; }
          } else if (ch === '"' || ch === "'") {
            inString = ch;
          } else if (ch === '<') {
            // Check if it's another tag open (not closing tag)
            let peek = k + 1;
            while (peek < content.length && /\s/.test(content[peek])) peek++;
            if (peek < content.length && /[A-Za-z]/.test(content[peek])) {
              depth++;
            }
          } else if (ch === '/') {
            depth--;
            if (depth === 0) {
              // Found the closer — include it in the segment
              segments.push(content.slice(i, k + 1).trim());
              segStart = k + 1;
              i = k + 1;
              break;
            }
          }
          k++;
        }
        if (depth > 0) {
          // No closer found — push remainder as text
          segments.push(content.slice(i).trim());
          segStart = content.length;
          i = content.length;
        }
        continue;
      }
    }
    i++;
  }

  // Push any trailing text
  const trailing = content.slice(segStart).trim();
  if (trailing) segments.push(trailing);

  return segments;
}

// ---------------------------------------------------------------------------
// Fragmented for-loop body detection
// ---------------------------------------------------------------------------

/**
 * Check if a for-loop body contains a lift-expr followed by fragmented HTML/logic nodes.
 * This pattern arises from the parser fragmenting `lift <tag>content</tag>` across multiple nodes.
 *
 * Two fragmentation patterns are detected:
 * 1. bare-expr with HTML chars (<, >, /) — explicit HTML fragment tokens
 * 2. tilde-decl with lowercase HTML attribute name — attribute tokens (e.g. `onclick = handler()`)
 *    misparsed as variable assignments when they appeared after a BLOCK_REF split the attribute
 *    stream. For example, `checked=${todo.completed}` causes a BLOCK_REF boundary; the following
 *    `onclick = toggleTodo(id)` tokens fire the tilde-decl rule in parseOneStatement because
 *    IDENT followed by `=` at depth 0 is treated as a variable assignment.
 */
export function hasFragmentedLiftBody(body) {
  if (!body || body.length < 2) return false;
  const hasLift = body.some(n => n && n.kind === "lift-expr");
  // s427-lift-body-lowering — emitConsolidatedLift, when the FIRST lift carries a
  // complete markup AST, emits the statements BEFORE that lift and the lift itself,
  // and nothing after it. A complete markup lift has no fragments by definition, so
  // anything after it is a real statement (`n = n + 1`, a second `lift`, a call).
  // Routing such a body to the consolidated path dropped those statements silently
  // at exit 0 (`lift <li>${n}</li>; n = n + 1` rendered `0` on every row). The
  // general body path lowers every statement, so it is the only correct route.
  const firstLiftIdx = body.findIndex(n => n && n.kind === "lift-expr");
  const firstLift = firstLiftIdx === -1 ? null : body[firstLiftIdx];
  if (
    firstLift && firstLift.expr && firstLift.expr.kind === "markup" && firstLift.expr.node &&
    body.slice(firstLiftIdx + 1).some(n => n)
  ) {
    return false;
  }
  // Pattern 1: html-fragment node (Phase 4) or legacy bare-expr with HTML chars
  const hasBareHtmlFragment = body.some(n => n && (
    n.kind === "html-fragment" ||
    (n.kind === "bare-expr" && (
      (typeof n.expr === "string" && /[<>/]/.test(n.expr)) ||
      (n.exprNode && n.exprNode.kind === "escape-hatch")
    ))
  ));
  // Pattern 2: tilde-decl with lowercase HTML attribute name — attribute tokens misparsed
  // as variable assignments. e.g. `onclick = toggleTodo(id)` → tilde-decl{name:"onclick"}
  const hasTildeDeclFragment = body.some(n => n && n.kind === "tilde-decl" &&
    typeof n.name === "string" && /^[a-z][a-z0-9\-_:]*$/.test(n.name));
  return hasLift && (hasBareHtmlFragment || hasTildeDeclFragment);
}

// ---------------------------------------------------------------------------
// s427-lift-body-lowering — keyed reconciliation needs a PURE per-item body
// ---------------------------------------------------------------------------

/**
 * A reactive `for (… of @list) { … lift … }` is lowered to a keyed reconcile:
 * the body becomes a per-item factory that `_scrml_reconcile_list` calls ONLY for
 * keys it has not seen, in whatever order the diff needs. That is the same program
 * as the source loop only when each item's output is a function of the item alone.
 *
 * A body that WRITES a binding declared outside it — the running counter
 * `let n = 0; for (…) { n = n + 1; lift <li>${n}</li> }`, or `n += 1`, `n++`, at
 * any depth of the body's own control flow — is not: the source re-runs the whole
 * block on every change (`n` restarts at 0 and every row gets its ordinal), while
 * the factory runs once per NEW key against a shared `n` that never restarts, and
 * the row text effects re-read that shared `n` after the loop has finished (every
 * row showed the final count, measured `2:a|2:b`). Such a loop is lowered as the
 * plain loop instead, which the enclosing lift group re-runs whole — the source's
 * semantics.
 *
 * The same holds for a loop NESTED anywhere in the body — directly, in an `if`, or
 * in a logic block inside lifted markup: a nested loop that writes a binding
 * declared outside IT can only be reproduced by re-running the block that
 * declares that binding, so the whole tree is lowered plain (the caller pushes
 * non-keyed mode for the tree's emission) and the enclosing lift group re-runs it.
 *
 * `outerDeclared` is the enclosing scope's declared-name set; a keywordless
 * `x = …` (a `tilde-decl`) is a write only when it names a binding visible there —
 * otherwise it is a fresh body-local declaration. Writes inside markup ATTRIBUTE
 * values (event handlers run later, not during the render) and inside nested
 * function / lambda bodies are not render-time writes and are not counted. `@`
 * cell writes are not local-binding writes and are out of this predicate.
 *
 * Over-reporting is the safe direction (the plain loop is correct, only not
 * keyed); under-reporting keeps the stale shared value.
 */
export function forLiftTreeHasImpureLoop(forNode, outerDeclared) {
  // s427 round 2 (M2, L1) — ONE scope-aware walk replaces the round-1 flat
  // per-loop `local` set. Round 1 collected every declaration anywhere in the loop
  // body into one set and resolved writes against it AFTER the walk, so a nested
  // `if (…) { let n = 99 }` made the loop's own `n = n + 1` (a write to the OUTER
  // counter) look body-local: the loop was judged pure, keyed, and rendered the
  // final count on every row (`3:a,3:b,3:c`) at exit 0 where base failed loud.
  //
  // A write resolves at the point it is written, through the chain of blocks
  // enclosing it — exactly the scoping the emitter gives the same statements (each
  // block body a copy of its parent's declared names, blockScopedDeclaredNames). A
  // write whose binding lies OUTSIDE the innermost enclosing RENDERING loop (the
  // root loop, or any nested `for` whose body lifts markup — any of which may be
  // keyed) makes the tree impure. Member writes (`acc.n = acc.n + 1`, `o[k] += 1`,
  // `acc.n++`) count through their root binding (round-1 finding L1): mutating an
  // object declared outside the loop is the same shared state as rebinding it.
  // Mutation through a method call (`acc.list.push(x)`) is NOT detected — a call
  // is opaque here.
  //
  // s427 round 3 (F1) — a write to a rendering loop's OWN binder
  // (`for (let it of @items) { it = it + "!" … }`) is impure too. The keyed
  // factory receives the binder as a parameter and its row effects re-read the item
  // through `_scrml_resolve_item`, which silently discards the write; only the
  // plain loop renders what the source wrote (see forLoopWritesItsBinder).
  //
  // S469 (g-lift-gate-placement-inherits-main-staleness-s469) — and a tree holding a lifted
  // `if=` / `show=` that reads a value of the render other than its own row's binder
  // (liftForTreeGatePins, lift-gate-scope.js): a row built once per key cannot re-read it;
  // the plain loop, re-run whole by the enclosing render, can.
  //
  // S469 (g-keyed-row-control-flow-if-not-reevaluated-s469) — and a tree holding a control-flow
  // `if` that decides what the row renders, unless it is a region of the row (liftForTreeIfPins).
  return _liftTreeWalk(forNode, outerDeclared).impure || liftForTreeRowPins(forNode);
}

/**
 * s427 round 3 (F1) — whether the loop's body writes the loop's OWN binder (the
 * `it` of `for (let it of …)`, every name of a destructured head), resolved by
 * scope: a nested `let it` / nested loop binder / function or lambda parameter of
 * the same name shadows it. A member write through the binder (`it.seen = 1`)
 * mutates the item, not the binding, and does not count.
 */
export function forLoopWritesItsBinder(forNode) {
  return _liftTreeWalk(forNode, null).rootBinderWritten;
}

/**
 * s427 round 3 (F1) — the declared-name set of a loop BODY, with the loop's own
 * binder(s) in it when the body writes them. Before this the binder never entered
 * the set, so `it = it + "!"` resolved against the ENCLOSING scope: with an outer
 * `const it` / `let it` of the same name it lowered to an assignment of that outer
 * binding (the row rendered the untouched item, exit 0), and with none to a fresh
 * `const it` that re-declared the binder. The binder is the body's own, mutable
 * binding (never an "own const" — see declared-name-marks.ts): a keywordless write
 * is its assignment. A COPY; `names` is not mutated. Unchanged when the body does
 * not write its binder.
 */
export function withLoopBinders(names, forNode) {
  if (!forLoopWritesItsBinder(forNode)) return names;
  const out = new Set(names ?? []);
  for (const b of forBinderNames(forNode)) { out.add(b); markDeclaredMutable(out, b); }
  return out;
}

/**
 * s430 — the declared-name set for the body of ANY for-of loop, rendering or not.
 *
 * A rendering loop always takes its binders (withLoopBinders): a write to a
 * non-`let` binder there is refused by checkLoopBinderWrites, so the emission
 * never ships. A NON-rendering loop takes them only when its binder is declared
 * `let` — the one case where a write to the binder is a legal assignment. Before
 * this, a non-rendering `for (let x of xs) { x = x + 1 }` resolved the write
 * against the ENCLOSING scope, lowered it to a body-local `const x = x + 1`, and
 * shipped a TDZ ReferenceError at exit 0 (s427 had fixed only the rendering path).
 *
 * A `const` binder write is E-ASSIGN-004 in the type system, so its emission never
 * ships either. A KEYWORDLESS binder (`for (x of xs)`) is deliberately left as it
 * was: whether it is mutable is a language decision pending bryan's ruling.
 */
export function loopBodyDeclaredNames(names, forNode, bodyIsRender) {
  if (bodyIsRender || (forNode && forNode.letBinder)) return withLoopBinders(names, forNode);
  return names;
}

/**
 * s427 rounds 3-4 (F1) — the keyword of an emitted plain `for (… of …)` head. `let`
 * only when the SOURCE binder is `let` and the body writes it, so the write takes
 * effect; `const` otherwise. (A write to any other binder of a rendering loop is a
 * compile error — checkLoopBinderWrites — so its emission never ships.)
 */
export function forHeadKeyword(forNode) {
  return forNode && forNode.letBinder && forLoopWritesItsBinder(forNode) ? "let" : "const";
}

/**
 * s427 round 4 — a write to a RENDERING loop's own binder is accepted only when the
 * binder is declared `let` (`for (let it of …)`). Otherwise the compile fails here:
 *
 *   - `for (const it of …) { it = … }` — §50.8.5: assigning to a `const` binding is a
 *     compile error. The type system's E-ASSIGN-004 check treats every loop binder
 *     as mutable (the head keyword never reached it), so it does not fire; before
 *     s427 the compile failed only by accident (the keyed factory re-declared its
 *     own parameter). Without this the write compiled and threw at boot — or, with
 *     an initially empty list, only logged a scrml effect error on the first push.
 *   - `for (it of …) { it = … }` — the keywordless head is canonical (§17.4a), and a
 *     binding created without `let` is `const` (§50.8.5). Whether a keywordless loop
 *     binder is mutable is a LANGUAGE decision pending bryan's ruling; until then it
 *     is not newly accepted (it failed the compile before s427).
 *
 * Reported as E-CODEGEN-INVALID-LOGIC (an existing code; no code is minted) with a
 * message that names the binder. Walks the WHOLE file AST, so every host of a
 * rendering loop is covered — top level, `if=`, match / engine arm, `<each>` row,
 * a logic block inside lifted markup. Writes are resolved by scope
 * (forLoopWritesItsBinder): `=`, compound assignment, `++`/`--`; a nested binding of
 * the same name shadows the binder; a member write through it (`it.seen = 1`) is
 * not a binder write.
 */
export function checkLoopBinderWrites(fileAST, errors) {
  if (!fileAST || !Array.isArray(errors)) return;
  const seen = new WeakSet();
  const reported = new Set();
  const visit = (n) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const c of n) visit(c); return; }
    if (n.kind === "for-stmt" && !n.letBinder && Array.isArray(n.body) && forBodyLiftsMarkup(n.body) && forBinderNames(n).length > 0 && forLoopWritesItsBinder(n)) {
      const span = n.span ?? { start: 0, end: 0, line: 1, col: 1 };
      const key = `${span.file ?? ""}:${span.start}:${span.end}`;
      if (!reported.has(key)) {
        reported.add(key);
        const names = forBinderNames(n).map((b) => `\`${b}\``).join(", ");
        const how = n.variable != null && typeof n.variable === "object" ? "destructured " : "";
        errors.push(new CGError(
          "E-CODEGEN-INVALID-LOGIC",
          `E-CODEGEN-INVALID-LOGIC: the body of this rendering \`for\` loop assigns its own ${how}loop binder ${names}, ` +
            `which is not declared \`let\` — so it is \`const\` (§50.8.5: a \`const\` binding cannot be reassigned; ` +
            `a keywordless \`for (x of …)\` binder is treated as \`const\`, pending a language ruling). ` +
            `Declare the binder \`let\` — \`for (let x of …)\` — or assign the value to a new \`let\` inside the body.`,
          span,
          "error",
        ));
      }
    }
    for (const k of Object.keys(n)) {
      if (k === "span") continue;
      const v = n[k];
      if (v && typeof v === "object") visit(v);
    }
  };
  visit(fileAST);
}

/** s427 round 3 (F1) — the names a for-of loop head binds (`[]` for a C-style head). */
export function forBinderNames(forNode) {
  const v = forNode && forNode.variable;
  if (typeof v === "string" && v) return [v];
  if (isDestructurePattern(v)) return [..._iterDestructureBindNames(v)];
  return [];
}

const _BARE_WRITE = /^\s*(?:(?:\+\+|--)\s*([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*)\s*(?:\+\+|--|(?:\*\*|>>>|>>|<<|&&|\|\||\?\?|[-+*/%&|^])?=(?!=)))/;

/** The root identifier of a member / index write target (`a.b[c].d` → `a`). */
function _writeTargetRoot(t) {
  let cur = t;
  while (cur && (cur.kind === "member" || cur.kind === "index")) cur = cur.object;
  return cur && cur.kind === "ident" && typeof cur.name === "string" ? cur.name : null;
}

function _liftTreeWalk(forNode, outerDeclared) {
  // A scope: { names: Map<name, "let" | "const" | "loopvar">, render: boolean }.
  const scopes = [];
  let impure = false;
  let rootBinderWritten = false;
  /** A write resolved to scope `j`: the binder of a RENDERING loop is impure (F1). */
  const binderWrite = (j, name) => {
    if (j < 0 || scopes[j].names.get(name) !== "loopvar") return;
    if (j === 0) rootBinderWritten = true;
    if (scopes[j].render) impure = true;
  };

  const resolve = (name) => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].names.has(name)) return i;
    }
    return -1;
  };
  const innermostRender = () => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].render) return i;
    return 0;
  };
  const declare = (name, kind) => {
    const top = scopes[scopes.length - 1];
    if (typeof name === "string" && name) top.names.set(name, kind);
    else if (isDestructurePattern(name)) for (const b of _iterDestructureBindNames(name)) top.names.set(b, kind);
  };
  const declareForVar = (scope, n) => {
    const v = n.variable;
    if (typeof v === "string" && v) scope.names.set(v, "loopvar");
    else if (isDestructurePattern(v)) for (const b of _iterDestructureBindNames(v)) scope.names.set(b, "loopvar");
    const it = typeof n.iterable === "string" ? n.iterable : "";
    const m = it.match(/^\(\s*(?:let|const|var)\s+([A-Za-z_$][\w$]*)/);
    if (m) scope.names.set(m[1], "cloopvar"); // a C-style counter: a plain JS `let`, never keyed
  };
  /** An identifier write (`x = …`, `x += …`, `x++`): an unresolved name is outer. */
  const identWrite = (name) => {
    if (typeof name !== "string" || !name || name.startsWith("@") || name === "~") return;
    const j = resolve(name);
    if (j < innermostRender()) impure = true; // includes j === -1 (outside the tree)
    binderWrite(j, name);
  };
  /** A member write: counts only when its root is a KNOWN binding outside the
   *  innermost rendering loop (an unresolved root not in the enclosing scope is a
   *  global — `document.title = …` — not render state). */
  const memberWrite = (target) => {
    const root = _writeTargetRoot(target);
    if (!root || root.startsWith("@")) return;
    const j = resolve(root);
    if (j === -1) { if (outerDeclared && outerDeclared.has(root)) impure = true; return; }
    if (j < innermostRender()) impure = true;
  };
  const writeTarget = (t) => {
    if (!t) return;
    if (t.kind === "ident") identWrite(t.name);
    else if (t.kind === "member" || t.kind === "index") memberWrite(t);
  };

  const visitBlock = (arr, render, pre) => {
    const scope = { names: new Map(), render };
    scopes.push(scope);
    if (pre) pre(scope);
    for (const c of arr) visit(c);
    scopes.pop();
  };

  const visit = (n) => {
    if ((impure && outerDeclared !== null) || !n || typeof n !== "object") return;
    if (Array.isArray(n)) { visitBlock(n, false); return; }
    switch (n.kind) {
      case "lift-expr":
        if (n.expr && n.expr.kind === "markup") visit(n.expr.node);
        return;
      case "markup":
        // children only — attribute values (event handlers) run later, not in the render
        if (Array.isArray(n.children)) visitBlock(n.children, false);
        else visit(n.node);
        return;
      case "function-decl":
      case "lambda":
        return;
      case "for-stmt": {
        const body = Array.isArray(n.body) ? n.body : [];
        visitBlock(body, forBodyLiftsMarkup(body), (scope) => declareForVar(scope, n));
        return;
      }
      case "let-decl":
        declare(n.name, "let");
        break;
      case "const-decl":
      case "lin-decl":
        declare(n.name, "const");
        break;
      case "tilde-decl":
        if (typeof n.name === "string" && n.name) {
          const j = resolve(n.name);
          if (j >= 0) {
            // A tree binding, rebound in place — except a `const` of this same block,
            // which the emitter re-declares (base's duplicate `const`, a compile
            // error; see declared-name-marks.ts). Nothing to key on either way.
            if (j === scopes.length - 1 && scopes[j].names.get(n.name) === "const") break;
            if (j < innermostRender()) impure = true;
            binderWrite(j, n.name);
          } else if (outerDeclared && outerDeclared.has(n.name)) {
            impure = true; // rebinds a binding declared outside the whole tree
          } else {
            declare(n.name, "const"); // a fresh declaration
          }
        }
        break;
      case "assign":
        writeTarget(n.target);
        break;
      case "unary":
        if (n.op === "++" || n.op === "--") writeTarget(n.argument);
        break;
      case "bare-expr":
        if (!n.exprNode && typeof n.expr === "string") {
          const m = n.expr.match(_BARE_WRITE);
          if (m) identWrite(m[1] || m[2]);
        }
        break;
    }
    for (const k of Object.keys(n)) {
      if (k === "span") continue;
      const v = n[k];
      if (v && typeof v === "object") visit(v);
    }
  };

  const rootBody = Array.isArray(forNode.body) ? forNode.body : [];
  visitBlock(rootBody, true, (scope) => declareForVar(scope, forNode));
  return { impure, rootBinderWritten };
}

// ---------------------------------------------------------------------------
// emitForStmtWithContainer — for-loop emitter that routes inner lift to parent
// ---------------------------------------------------------------------------

/**
 * Emit a for-of loop where inner lift-expr calls target containerElVar instead
 * of calling _scrml_lift() globally. Used by emitConsolidatedLift to correctly
 * scope nested lift inside a lifted element (§10.6 nested lift scoping rule).
 *
 * Without this helper, a for-loop body's lift-expr nodes call emitLiftExpr()
 * with no containerVar, which emits _scrml_lift(factory) — targeting the global
 * lift accumulator (document.body fallback) instead of the nearest enclosing
 * lifted element.
 *
 * @param {object} forNode — for-stmt AST node
 * @param {string} containerElVar — variable name of the enclosing element to
 *   append to (e.g. the <li> being built by the outer lift)
 * @returns {string}
 */
export function emitForStmtWithContainer(forNode, containerElVar, opts = {}) {
  let lines = [];
  // Bug 65 (S157) — engine codegen ctx threaded to inner lifted handlers
  // (null = engine-free file → tree-shaken, byte-identical pre-fix emission).
  const engineCtx = opts.engineCtx ?? null;
  // A5 (2026-05-17) — destructuring LHS: render structured pattern to JS text.
  let varName;
  if (isDestructurePattern(forNode.variable)) {
    varName = emitDestructurePatternText(forNode.variable);
  } else {
    varName = (typeof forNode.variable === "string" && forNode.variable) || forNode.name || 'item';
  }
  let iterable = forNode.iterable ?? forNode.collection ?? '[]';
  // s427-lift-body-lowering — the enclosing scope's declared names. The loop body
  // is a block scope: it gets its own COPY (inherits the enclosing names, discards
  // its own on exit — the blockScopedDeclaredNames contract in emit-logic.ts).
  // Before this every body statement was emitted with NO set, so a keywordless
  // `c = c + 1` after `let c` lowered to `const c = c + 1` (TDZ at runtime) and a
  // `let m = 0; m = m + 1` pair in the body to a duplicate declaration.
  const outerNames = opts.declaredNames != null ? opts.declaredNames : liftScopeNamesCopy();

  if (typeof iterable === 'string') {
    // C-style for loop: pass through to emitLogicNode (containerVar not needed for C-style)
    const cStyleMatch = iterable.match(/^\(\s*(.*?)\s*;\s*(.*?)\s*;\s*(.*?)\s*\)$/s);
    if (cStyleMatch) {
      return emitLogicNode(forNode, opts.continueBehavior ? { continueBehavior: opts.continueBehavior, declaredNames: liftScopeDeclaredNames(outerNames) } : { declaredNames: liftScopeDeclaredNames(outerNames) });
    }
    // Match "( [let|const|var] VAR of EXPR )" or "( VAR of EXPR )"
    const forOfMatch = iterable.match(/^\(\s*(?:(?:let|const|var)\s+)?(\w+)\s+of\s+(.*)\s*\)$/s);
    if (forOfMatch) {
      if (varName === 'item' && forOfMatch[1] !== 'item') {
        varName = forOfMatch[1];
      }
      iterable = forOfMatch[2].trim();
    }
  }

  const rewrittenIterable = emitExprField(forNode.iterExpr, iterable, liftExprCtx());

  // S96 Issue C — Option A nested-in-lift reactive emit.
  //
  // When the iterable contains an @-prefix ref (direct or transitive),
  // emit the reconcile_list shape per-outer-iteration. Mirrors the
  // top-level reactive emit at emit-control-flow.ts:330-408 but appends
  // the wrapper to `containerElVar` instead of using the ambient
  // `_scrml_lift()` (the outer for-stmt already established the container).
  //
  // Pre-S96 the nested codepath always emitted plain `for` regardless of
  // reactivity. Real-code precedent: examples/25-triage-board.scrml has
  // `for (let col of columns) { lift <section> for (let task of @tasks.filter(...)) ... </section> }`
  // — outer is non-reactive (columns is const), inner is reactive (`@tasks`
  // direct ref). Without this branch, the inner list rendered once at
  // module-init and never reactively updated on `@tasks` mutation — the
  // canonical adopter-shape footgun Option A is designed to close.
  //
  // fnBodyRegistry is null here (emit-lift's recursive calls don't thread
  // it). Direct @-refs still resolve via `extractReactiveDeps`; only the
  // transitive-through-fn-call case requires the registry. The triage-board
  // shape is direct, so the predicate fires correctly without registry.
  const iterIsReactive = iterableHasReactiveRefs(forNode, opts.fnBodyRegistry ?? null);
  const body = forNode.body ?? [];

  // g-nested-for-lift-no-reconcile-on-cell-replace (S288, HIGH) — inner for-lift
  // that iterates the OUTER reconciled item's collection (`for (s of e.states)`,
  // where `e` is the enclosing `${for…lift}` iter var). Its iterable carries NO
  // `@`-ref, so `iterIsReactive` is false → pre-fix it fell to the plain-loop
  // path and ran ONCE at outer-item creation. When the OUTER cell is REPLACED
  // and the outer reconcile REUSES the DOM node (index keys match — the item has
  // no `id`), that factory is never re-invoked, so the inner list stayed STALE
  // (silent wrong-render): the outer `<h3>` name updated via its live-keyed
  // effect, but the inner `<li>`s did not, and even the inner text effect closed
  // over the create-time `s`.
  //
  // FIX: when this for-lift sits INSIDE an outer reconcile ctx AND its iterable
  // depends on an enclosing reconciled item, emit it as its OWN reactive inner
  // reconcile — an `_scrml_effect` that re-resolves the live ancestor item(s) by
  // key, (re)computes any item-derived local aliases, reads the CURRENT collection
  // off them, and reconciles the inner list against that. Symmetric with the
  // nested-`<each>` reference path (bug72): the inner list gains full keyed
  // reconciliation and re-renders on ancestor REPLACE (the ancestor reconcile's
  // `_scrml_items` trigger re-fires this effect) AND on inner MUTATE-in-place (a
  // dynamic effect re-subscribes to the current item's collection each run; the
  // `.length` touch below tracks in-place array growth).
  //
  // The iterable's dependency is resolved against the WHOLE ancestor ctx stack,
  // not just the innermost (S288 FINDING 2 — a grandparent reference in a 3-level
  // nest, `for (g) { for (r) { for (c of g.rows) … } }`, names an ancestor two
  // levels up), AND against item-derived local aliases in any ancestor body
  // (S288 FINDING 1 — `let sts = e.states; for (s of sts) …`). We compute the
  // transitive closure of the ancestor iter vars + item-derived locals the
  // iterable needs, then re-resolve / replay exactly those in the render fn.
  // Every ancestor ctx's wrapperVar + keyVar is in lexical scope at this emission
  // point because per-item factories NEST (a nested factory closes over the
  // enclosing factory's `_scrml_item_key_*` const) — verified in emitted output.
  const _ctxStack = _scrml_lift_reconcile_ctx_stack.slice(); // outermost-first
  const _iterVarToCtx = new Map(); // iterVar -> ctx
  const _localByName = new Map();  // EACH bound name -> its decl record { bindNames, node, init }
  for (const ctx of _ctxStack) {
    if (ctx.iterVar) _iterVarToCtx.set(ctx.iterVar, ctx);
    if (ctx.itemDerivedLocals) for (const l of ctx.itemDerivedLocals) for (const bn of l.bindNames) _localByName.set(bn, l);
  }
  // Transitive closure: which ancestor iter vars must be re-resolved and which
  // item-derived local DECLS must be replayed for `rewrittenIterable` to read
  // fresh. A destructure decl exposes N bound names but is ONE node — replayed
  // once (deduped by node), so `let [first, ...rest] = e.states` referenced via
  // `rest` replays the single decl (binding both `first` and `rest`).
  const _neededIterVars = new Map();     // iterVar -> ctx
  const _neededBindNames = new Set();
  const _neededLocalNodes = new Set();   // dedupe replay by decl node identity
  const _neededLocals = [];              // decl order (deps first)
  const _pullFromText = (text) => {
    if (!text) return;
    for (const [nm, ctx] of _iterVarToCtx) {
      if (_liftIterScopeReferenced(text, nm)) _neededIterVars.set(nm, ctx);
    }
    for (const [nm, l] of _localByName) {
      if (_neededBindNames.has(nm)) continue;
      if (_liftIterScopeReferenced(text, nm)) {
        _neededBindNames.add(nm);
        if (!_neededLocalNodes.has(l.node)) {
          _neededLocalNodes.add(l.node);
          _pullFromText(l.init); // pull the decl's own deps FIRST
          _neededLocals.push(l); // …then the decl (post-order = deps precede use)
        }
      }
    }
  };
  _pullFromText(rewrittenIterable);
  const _iterRefsOuterItem = _neededIterVars.size > 0 || _neededLocals.length > 0;

  // GitHub #23 (Peter) — render-context gate, mirror of emit-control-flow.ts.
  // Even nested inside a lift body, a for-of over a reactive cell is a DOM
  // list-render ONLY when its OWN body `lift`s markup (SPEC §17.4). A nested
  // data-loop (no `lift`, e.g. `for (t of @tasks) { total = total + t }`) is a
  // plain snapshot loop, not a reconcile_list. Fall through to the plain-loop
  // path when the body does not render.
  //
  // s427-lift-body-lowering — …and only when the per-item body is pure (see
  // forLiftTreeHasImpureLoop). An impure loop is emitted plain, with non-keyed
  // mode held for its nested loops; the enclosing lift group re-runs it.
  const _impure = !liftNonKeyedActive() && forBodyLiftsMarkup(body) && forLiftTreeHasImpureLoop(forNode, outerNames);
  if ((iterIsReactive || _iterRefsOuterItem) && forBodyLiftsMarkup(body) && !liftNonKeyedActive() && !_impure) {
    const wrapperVar = genVar('list_wrapper');
    const renderFn = genVar('render_list');
    const createFnVar = genVar('create_item');
    const tmpContainerVar = genVar('tmp');

    lines.push(`const ${wrapperVar} = _scrml_g.document.createElement("div");`);
    lines.push(`${containerElVar}.appendChild(${wrapperVar});`);

    lines.push(`function ${createFnVar}(${varName}, _scrml_idx) {`);
    lines.push(`  const ${tmpContainerVar} = _scrml_g.document.createDocumentFragment();`);
    // Bug 64 (S159) — capture this node's create-time key so per-item bindings
    // (text / class:) can re-resolve the LIVE item by key on every reconcile.
    // MUST mirror the keyFn passed to _scrml_reconcile_list below (id-or-index).
    const keyVar = genVar('item_key');
    lines.push(`  const ${keyVar} = ${varName}?.id != null ? ${varName}.id : _scrml_idx;`);
    pushLiftReconcileCtx(buildLiftReconcileCtx(wrapperVar, keyVar, varName, body, forNode));
    const bodyNames = withLoopBinders(liftScopeDeclaredNames(outerNames), forNode);

    for (const child of body) {
      if (!child) continue;
      if (child.kind === 'lift-expr') {
        const code = emitLiftExpr(child, { containerVar: tmpContainerVar, engineCtx, scopeVar: varName, declaredNames: bodyNames });
        if (code) {
          for (const line of code.split('\n')) lines.push('  ' + line);
        }
      } else if (child.kind === 'for-stmt') {
        const code = emitForStmtWithContainer(child, tmpContainerVar, { ...opts, continueBehavior: "return", declaredNames: bodyNames });
        if (code) {
          for (const line of code.split('\n')) lines.push('  ' + line);
        }
      } else if (child.kind === 'if-stmt') {
        const code = emitIfStmtWithContainer(child, tmpContainerVar, { ...opts, continueBehavior: "return", scopeVar: varName, declaredNames: bodyNames });
        if (code) {
          for (const line of code.split('\n')) lines.push('  ' + line);
        }
      } else {
        const code = emitLogicNode(child, { continueBehavior: "return", declaredNames: bodyNames });
        if (code) lines.push('  ' + code);
      }
    }

    popLiftReconcileCtx();
    lines.push(`  return ${tmpContainerVar}.firstChild;`);
    lines.push(`}`);

    lines.push(`function ${renderFn}() {`);
    if (_iterRefsOuterItem) {
      // Item-dependent inner list (the S288 fix). Re-resolve every LIVE ancestor
      // item the iterable needs — by that ancestor's create-time key — so the
      // iterable reads off the CURRENT item(s) on every re-run, not a create-time
      // snapshot. Bail if any needed key is gone (its subtree being torn down).
      // Then replay the item-derived local aliases (declaration order, deps first)
      // so `for (s of sts)` / `for (s of a.filter(…))` recompute against the fresh
      // ancestor items. Reading `.length` on the resolved collection subscribes
      // this effect to in-place array growth (push/splice); each `_scrml_resolve_
      // item` read subscribes it to that ancestor reconcile's item-slot trigger
      // (→ re-fires on ancestor REPLACE / reorder).
      const srcVar = genVar('inner_src');
      // Re-resolve needed ancestors outermost-first (so a replayed local that
      // reads a shallower ancestor sees it already bound).
      for (const ctx of _ctxStack) {
        if (!_neededIterVars.has(ctx.iterVar)) continue;
        lines.push(`  let ${ctx.iterVar} = _scrml_resolve_item(${ctx.wrapperVar}, ${ctx.keyVar});`);
        lines.push(`  if (${ctx.iterVar} === null) return;`);
      }
      // Replay the needed item-derived local declarations via the SAME lowering
      // emitLogicNode uses in the factory body (so `@`-refs / render calls / etc.
      // lower identically). Post-order closure above guarantees deps precede use.
      for (const l of _neededLocals) {
        const declCode = emitLogicNode(l.node, {});
        if (declCode) for (const dl of declCode.split('\n')) lines.push('  ' + dl);
      }
      lines.push(`  const ${srcVar} = ${rewrittenIterable};`);
      lines.push(`  void (${srcVar} && ${srcVar}.length);`);
      lines.push(`  _scrml_reconcile_list(${wrapperVar}, ${srcVar}, (item, i) => item?.id != null ? item.id : i, ${createFnVar});`);
    } else {
      lines.push(`  _scrml_reconcile_list(${wrapperVar}, ${rewrittenIterable}, (item, i) => item?.id != null ? item.id : i, ${createFnVar});`);
    }
    lines.push(`}`);
    lines.push(liftInitialRenderCall(renderFn, rewrittenIterable));
    // Item-dependent inner lists use a DYNAMIC effect: their deps (the current
    // outer item's collection) CHANGE across runs, so first-run-only tracking
    // (_scrml_effect_static) would keep subscribing to the create-time item and
    // miss later items' in-place mutations. `@`-cell inner lists keep the static
    // effect (they always read the same cell — the pre-fix behaviour).
    lines.push(_iterRefsOuterItem ? `_scrml_effect(${renderFn});` : `_scrml_effect_static(${renderFn});`);
    return lines.join('\n');
  }

  // S469 (review of b57d697a9, MED-1) — a loop lowered plain ONLY because a lifted gate in its own
  // tree reads a value of its render, nested in a keyed row: it is a REGION — its own tracked effect
  // (live-keyed: the row's item is re-resolved) re-runs just this loop on what its render read, and
  // replaces only the nodes the previous run built, inside a child owner scope of the row that the
  // next run destroys. The row itself stays keyed (siblings keep their nodes and state). Only when
  // the region reads no value of the row's render but its item (liftRegionSafe); otherwise the row
  // was lowered plain by liftForTreeGatePins.
  const _regionCtx = currentLiftReconcileCtx();
  const _asRegion = !!_regionCtx && !_liftLandsOutsideRow() && _impure && _regionCtx.forNode &&
    !_liftTreeWalk(forNode, outerNames).impure && liftRegionSafe(forNode, _regionCtx.forNode);
  if (_impure && !_asRegion && (iterIsReactive || _iterRefsOuterItem) && forBodyLiftsMarkup(body)) liftNoteRowIfPlainLoop(forNode);
  let _regionTarget = containerElVar;
  let _regionLines = null;
  let _regionVars = null;
  if (_asRegion) {
    // S469 round 2 (review of b84c3f6de, HIGH-1) — the region owns the RANGE between two anchors, not a
    // snapshot of the nodes its last run built: a gate in the region swaps its element in for its
    // placeholder after the run (`_scrml_ifrow_apply`), so a snapshot held only the placeholder, the
    // next run removed that, disposed the gate's effect with the scope, and left the element orphaned
    // and visible for good.
    _regionVars = { start: genVar("region_start"), anchor: genVar("region_end"), sid: genVar("region_sid"), frag: genVar("region_frag") };
    lines.push(`const ${_regionVars.start} = _scrml_g.document.createComment("scrml-region-start");`);
    lines.push(`const ${_regionVars.anchor} = _scrml_g.document.createComment("scrml-region");`);
    lines.push(`${containerElVar}.appendChild(${_regionVars.start});`);
    lines.push(`${containerElVar}.appendChild(${_regionVars.anchor});`);
    lines.push(`let ${_regionVars.sid} = null;`);
    _regionLines = lines;
    lines = [];
    _regionTarget = _regionVars.frag;
    _regionCtx.regionDepth += 1;
  }

  // Non-reactive path — plain for loop (pre-S96 behavior, preserved).
  lines.push(`for (${forHeadKeyword(forNode)} ${varName} of ${rewrittenIterable}) {`);
  containerElVar = _regionTarget;

  const bodyNames = withLoopBinders(liftScopeDeclaredNames(outerNames), forNode);
  if (_impure) pushLiftNonKeyed();
  try {
    for (const child of body) {
      if (!child) continue;
      if (child.kind === 'lift-expr') {
        // Route inner lift to the container element — NOT to _scrml_lift() globally
        const code = emitLiftExpr(child, { containerVar: containerElVar, engineCtx, scopeVar: varName, declaredNames: bodyNames });
        if (code) {
          for (const line of code.split('\n')) lines.push('  ' + line);
        }
      } else if (child.kind === 'for-stmt') {
        // Doubly-nested for-of with inner lift — route to same container
        const code = emitForStmtWithContainer(child, containerElVar, { ...opts, declaredNames: bodyNames });
        if (code) {
          for (const line of code.split('\n')) lines.push('  ' + line);
        }
      } else if (child.kind === 'if-stmt') {
        const code = emitIfStmtWithContainer(child, containerElVar, { ...opts, scopeVar: varName, declaredNames: bodyNames });
        if (code) {
          for (const line of code.split('\n')) lines.push('  ' + line);
        }
      } else {
        const code = emitLogicNode(child, opts.continueBehavior ? { continueBehavior: opts.continueBehavior, declaredNames: bodyNames } : { declaredNames: bodyNames });
        if (code) lines.push('  ' + code);
      }
    }
  } finally {
    if (_impure) popLiftNonKeyed();
    if (_asRegion) _regionCtx.regionDepth -= 1;
  }

  lines.push('}');
  if (_asRegion) {
    const v = _regionVars;
    const loopLines = lines;
    lines = _regionLines;
    const body = [
      `if (${v.sid} !== null) _scrml_owner_destroy(${v.sid});`,
      `while (${v.start}.nextSibling && ${v.start}.nextSibling !== ${v.anchor}) ${v.start}.parentNode.removeChild(${v.start}.nextSibling);`,
      `const ${v.frag} = _scrml_g.document.createDocumentFragment();`,
      `${v.sid} = _scrml_scope_open("as", _scrml_mount_owner(${v.anchor}));`,
      `_scrml_in_scope(${v.sid}, () => {`,
      ...loopLines.map((l) => '  ' + l),
      `});`,
      `${v.anchor}.parentNode.insertBefore(${v.frag}, ${v.anchor});`,
    ];
    for (const l of maybeWrapLiftPerItemEffect(body)) lines.push(l);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// emitIfStmtWithContainer — if-stmt emitter that routes inner lift to parent
// ---------------------------------------------------------------------------

/**
 * Emit an if-statement where inner lift-expr calls target containerElVar instead
 * of calling _scrml_lift() globally. Used by emitCreateElementFromMarkup and
 * emitForStmtWithContainer to correctly scope nested lift inside a lifted
 * element when the source shape is `${ if (cond) { lift <inner/> } }`.
 *
 * Body children are dispatched recursively by kind so for-stmt / if-stmt /
 * lift-expr inside the consequent or alternate all flow to containerElVar.
 *
 * @param {object} ifNode — if-stmt AST node
 * @param {string} containerElVar — variable name of the enclosing element to
 *   append to
 * @returns {string}
 */
export function emitIfStmtWithContainer(ifNode, containerElVar, opts = {}) {
  // S469 (g-keyed-row-control-flow-if-not-reevaluated-s469) — an `if` that decides what a keyed row
  // renders never reaches a keyed row's factory: the row is lowered as the plain loop the enclosing
  // render re-runs (liftForTreeIfPins), in every position. One that still reaches here — built in a
  // keyed row, not inside a re-runnable region of it, not in a lift that escaped it — means the
  // prediction missed: it is refused, never left stale (it would be read once, when the row is built).
  const _rowCtx = currentLiftReconcileCtx();
  if (_rowCtx && _rowCtx.regionDepth === 0 && !_liftLandsOutsideRow() && liftIfDecidesRow(ifNode)) {
    _refuseLiftIf(ifNode, "its row is built once per key, and impl#1 could not lower that row so that the `if` is re-run");
    return "";
  }
  return _emitIfStmtInline(ifNode, containerElVar, opts);
}

function _refuseLiftIf(node, why) {
  // `node` is the `if` statement, or the `for … lift` list a row-deciding `if` / `match` pinned plain.
  const what = node && node.kind === "if-stmt"
    ? "this `if` fresh: it decides what a reconciled `for … lift` row renders"
    : "this `for … lift` list fresh: an `if` or `match` in its rows decides what a row renders, so it is lowered as the plain loop the render that builds it re-runs";
  recordRefusedLowering(new CGError(
    "E-IMPL1-LIFT-GATE-UNTRACKED",
    `E-IMPL1-LIFT-GATE-UNTRACKED: impl#1 cannot keep ${what}, and ${why}. A guard it cannot re-evaluate is ` +
      `refused rather than left open after it turns false (§17.1). Build the list in a \`\${}\` block of the ` +
      `page, or gate the row's elements with \`if=\` instead (a lifted gate that reads cells, file-level ` +
      `bindings or the row's own item is re-evaluated in a keyed row).`,
    (node && node.span) ?? { start: 0, end: 0 },
  ), node);
}

function _emitIfStmtInline(ifNode, containerElVar, opts = {}) {
  const lines = [];
  // Bug 65 (S157) — engine codegen ctx threaded to inner lifted handlers.
  const engineCtx = opts.engineCtx ?? null;
  const cond = ifNode.condition ?? ifNode.test ?? "true";
  const rewrittenCond = emitExprField(ifNode.condExpr, cond, liftExprCtx());

  const emitBody = (body) => {
    const out = [];
    const arr = Array.isArray(body) ? body : (body ? [body] : []);
    // s427-lift-body-lowering — each branch body is a block scope (see
    // emitForStmtWithContainer).
    const names = opts.declaredNames != null ? liftScopeDeclaredNames(opts.declaredNames) : liftScopeNamesCopy();
    const bodyOpts = { ...opts, declaredNames: names };
    for (const child of arr) {
      if (!child) continue;
      if (child.kind === 'lift-expr') {
        const code = emitLiftExpr(child, { containerVar: containerElVar, engineCtx, scopeVar: opts.scopeVar ?? null, declaredNames: names });
        if (code) for (const line of code.split('\n')) out.push('  ' + line);
      } else if (child.kind === 'for-stmt') {
        const code = emitForStmtWithContainer(child, containerElVar, bodyOpts);
        if (code) for (const line of code.split('\n')) out.push('  ' + line);
      } else if (child.kind === 'if-stmt') {
        const code = emitIfStmtWithContainer(child, containerElVar, bodyOpts);
        if (code) for (const line of code.split('\n')) out.push('  ' + line);
      } else {
        const code = emitLogicNode(child, opts.continueBehavior ? { continueBehavior: opts.continueBehavior, declaredNames: names } : { declaredNames: names });
        if (code) out.push('  ' + code);
      }
    }
    return out;
  };

  lines.push(`if (${rewrittenCond}) {`);
  for (const l of emitBody(ifNode.consequent ?? ifNode.body)) lines.push(l);
  lines.push('}');
  if (ifNode.alternate) {
    lines.push('else {');
    for (const l of emitBody(ifNode.alternate)) lines.push(l);
    lines.push('}');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// emitConsolidatedLift — fragmented for-loop body path
// ---------------------------------------------------------------------------

/**
 * Emit createElement JS from a fragmented for-loop body.
 * Handles the pattern where `lift <tag>content</tag>` is fragmented across multiple
 * AST nodes due to BLOCK_REF boundaries (interpolations like `${expr}`).
 *
 * Body structure example (for `lift <li>${link}/`):
 *   [lift-expr{expr="< li >"}, logic{bare-expr:"link"}, bare-expr("< / a > < / li >")]
 *
 * Returns JS string with createElement chains wrapped in `_scrml_lift(() => {...})`.
 *
 * @param {object[]} body
 * @param {object} [opts] — optional context
 * @param {string} [opts.containerVar] — when set, emit `containerVar.appendChild(factory())`
 *   instead of `_scrml_lift(factory)`. Used by reactive list render functions (§6.5.3).
 */
export function emitConsolidatedLift(body, opts = {}) {
  return _withLiftTarget(!(opts.containerVar ?? null) && !(opts.directReturn ?? false), () => _emitConsolidatedLift(body, opts));
}
function _emitConsolidatedLift(body, opts = {}) {
  // Find the first lift-expr
  const liftIdx = body.findIndex(n => n && n.kind === "lift-expr");
  if (liftIdx === -1) return "";

  const containerVar = opts.containerVar ?? null;
  const directReturn = opts.directReturn ?? false;
  // Bug 65 (S157) — engine codegen ctx for lifted engine-transition handlers
  // (null = engine-free file → tree-shaken, byte-identical pre-fix emission).
  const engineCtx = opts.engineCtx ?? null;
  // Bug 72 (S158) — enclosing `for`-loop variable threaded down so a nested
  // `<each>` inside the lifted markup lowers its inner `@.` to the inner each's
  // iter var (§17.7.3 innermost-scope rule). null = no enclosing for (top-level
  // lift) → byte-identical pre-fix emission; the markup walker treats a `<each>`
  // child as a generic element when scopeVar is null.
  const scopeVar = opts.scopeVar ?? null;

  // Pre-statements (before the lift). s427-lift-body-lowering — they share ONE
  // declared-name set (the body's own scope, seeded from the enclosing scope), so a
  // keywordless `n = n + 1` after a `let n` — in this body or an enclosing one — is
  // lowered as the assignment it is, not a fresh `const n = n + 1` (a TDZ
  // ReferenceError at runtime, or a duplicate-declaration codegen error).
  const preStatements = [];
  const preOpts = { ...opts, declaredNames: liftScopeDeclaredNames(opts.declaredNames) };
  for (let i = 0; i < liftIdx; i++) {
    const child = body[i];
    if (!child) continue;
    const code = emitLogicNode(child, preOpts);
    if (code) preStatements.push(code);
  }

  // Check if the lift-expr has a full markup AST — emit directly
  const firstLift = body[liftIdx];
  if (firstLift && firstLift.kind === "lift-expr" && firstLift.expr) {
    const liftExpr = firstLift.expr;
    if (liftExpr.kind === "markup" && liftExpr.node) {
      const lines = [];
      const rootVar = emitCreateElementFromMarkup(liftExpr.node, lines, engineCtx, scopeVar);
      const factoryBody = lines.join("\n    ");
      let factoryCode;
      if (directReturn) {
        factoryCode = `${factoryBody}\n  return ${rootVar};`;
      } else if (containerVar) {
        factoryCode = `${containerVar}.appendChild((() => {\n    ${factoryBody}\n    return ${rootVar};\n  })());`;
      } else {
        factoryCode = `_scrml_lift(() => {\n    ${factoryBody}\n    return ${rootVar};\n  });`;
      }
      const allLines = [...preStatements, factoryCode];
      return allLines.join("\n  ");
    }
  }

  // -----------------------------------------------------------------------
  // Nested element tree builder
  //
  // Instead of creating a single flat element, we build a proper tree by
  // tracking an element stack. Nested opening tags push new elements onto
  // the stack; closing tags pop them. Content and interpolations go into
  // the current top-of-stack element. Logic blocks (for-loops, if-stmts)
  // that contain lift children get their output appended to the current
  // parent element.
  // -----------------------------------------------------------------------

  const lines = [];
  // Element stack: [{ varName, tag }]
  const elementStack = [];

  // pendingAttrName: tracks when a BLOCK_REF splits an attribute (e.g. checked=${expr})
  // When attrsStr ends with `attrname =`, the next logic node is the attribute VALUE,
  // not text content of the element.
  let pendingAttrName = null;

  /** Get the current parent element variable (top of stack) */
  function currentParent() {
    return elementStack.length > 0 ? elementStack[elementStack.length - 1].varName : null;
  }

  /** Get the current element entry (top of stack). */
  function currentElement() {
    return elementStack.length > 0 ? elementStack[elementStack.length - 1] : null;
  }

  /**
   * Create a new element, emit setAttribute calls, and optionally
   * appendChild to the current parent.
   *
   * FIX (toggle-checkbox-trace): Detect and strip a trailing incomplete attribute
   * BEFORE calling parseAttrs. This prevents spurious empty-value entries like
   * setAttribute("data-id", "") when the tokenizer fragments `data-id=${expr}` as
   * `data - id =` (raw text) followed by a BLOCK_REF for the value.
   * The trailing regex also matches tokenizer-spaced hyphenated names like `data - id`.
   */
  function pushElement(tag, attrsStr) {
    pendingAttrName = null;
    const elVar = genVar(`lift_el`);
    // §4.17 (S462) — codegen backstop: `<script>` / `<style>` are never built. The
    // placeholder is an attribute-less element nobody can run (`template` content is inert).
    const refused = refuseElementLowering(tag, null);
    if (refused) attrsStr = "";
    lines.push(`const ${elVar} = _scrml_g.document.createElement(${JSON.stringify(refused ? "template" : tag)});`);
    // S457 — kept on the element-stack entry so a BLOCK_REF-split value (`to = ${x}`) can ask
    // whether it is an SVG animation value writing a URL attribute (`attributeName="href"`).
    let elementAttrs = [];
    // `mount.node` is what the parent appends / the factory returns: the element, or —
    // under an `if=` (here or in a later attribute continuation) — its element⇄comment
    // tracked node (§17.1, emitSetAttrs).
    const mount = { node: elVar };
    if (attrsStr) {
      // Detect and strip a trailing incomplete attribute (e.g. `checked =` or `data - id =`)
      // BEFORE calling parseAttrs. This happens when a BLOCK_REF splits the attribute value
      // from its name. The tokenizer spaces hyphens: `data-id` becomes `data - id`.
      // Stripping prevents parseAttrs from emitting a spurious empty-value entry like
      // setAttribute("data-id", "") followed by a separate setAttribute("id", todo.id).
      let cleanAttrsStr = attrsStr.trim();
      const trailingMatch = /([a-z][a-z0-9_]*(?:\s*-\s*[a-z][a-z0-9_]*)*)\s*=\s*$/.exec(cleanAttrsStr);
      if (trailingMatch) {
        // Remove the trailing `name =` (including tokenizer-spaced forms like `data - id =`)
        cleanAttrsStr = cleanAttrsStr.slice(0, cleanAttrsStr.length - trailingMatch[0].length).trim();
        // Normalize the name: collapse tokenizer spaces around hyphens (`data - id` → `data-id`)
        pendingAttrName = trailingMatch[1].replace(/\s*-\s*/g, "-");
      }
      const attrs = parseAttrs(cleanAttrsStr);
      elementAttrs = attrs;
      const attrLines = emitSetAttrs(elVar, attrs, engineCtx, tag, mount);
      for (const l of attrLines) lines.push(l);
    }
    const parent = currentParent();
    if (parent) {
      lines.push(`${parent}.appendChild(${mount.node});`);
    }
    elementStack.push({ varName: elVar, tag, attrs: elementAttrs, mount });
    return mount;
  }

  /** Pop element stack on closing tag. */
  function popElement(tag) {
    pendingAttrName = null;
    if (elementStack.length > 1) {
      // Pop the top element — it's already been appended to its parent
      const top = elementStack[elementStack.length - 1];
      // Only pop if the tag matches (or if it's a mismatched close, still pop to recover)
      elementStack.pop();
    }
  }

  /** Add text/expression content to the current element. */
  function addContentToCurrentElement(parts) {
    const parent = currentParent();
    if (!parent || parts.length === 0) return;
    // Do not add text content to void elements (e.g. <input>, <br>, <img>)
    const curEl = currentElement();
    if (curEl && VOID_ELEMENTS.has(curEl.tag)) return;
    const contentLines = emitSetContent(parent, parts);
    for (const l of contentLines) lines.push(l);
  }

  /**
   * Process a content string that may contain multiple nested tags.
   * Handles: text, opening tags (push element), closing tags (pop element).
   */
  function processContentWithTags(content) {
    if (!content || !content.trim()) return;

    // If no HTML tags at all, treat as plain content
    if (!hasNestedTag(content) && !containsClosingTag(content)) {
      const parts = [];
      // Strip trailing / (lift closer)
      const cleaned = content.replace(/\s*\/\s*$/, "").trim();
      if (cleaned) {
        parseLiftContentParts(cleaned, parts);
        addContentToCurrentElement(parts);
      }
      return;
    }

    const segments = splitTagSegments(content);
    for (const seg of segments) {
      if (seg.type === "open-tag") {
        pushElement(seg.tag, seg.attrsStr || "");
      } else if (seg.type === "close-tag") {
        popElement(seg.tag);
      } else if (seg.type === "text") {
        let text = seg.text;
        // Strip trailing / (lift closer)
        text = text.replace(/\s*\/\s*$/, "").trim();
        // Skip bare > fragments (tag closers that got separated from the tag)
        if (!text || text === ">") continue;
        const parts = [];
        parseLiftContentParts(text, parts);
        addContentToCurrentElement(parts);
      }
    }
  }

  // Parse the root element from the lift-expr
  let rootTag = "div";
  let rootAttrsStr = "";
  let rootContent = "";

  const liftNode = body[liftIdx];
  if (liftNode && liftNode.kind === "lift-expr" && liftNode.expr) {
    const liftExpr = liftNode.expr;
    if (liftExpr.kind === "expr" && typeof liftExpr.expr === "string") {
      const expr = liftExpr.expr.trim();
      const parsed = parseTagExprString(expr);
      if (parsed) {
        rootTag = parsed.tag;
        rootAttrsStr = parsed.attrsStr;
        rootContent = parsed.content || "";
      }
    }
  }

  // Create the root element. Its mount slot is read at the END: an attribute
  // continuation below may still gate it (§17.1).
  const rootMount = pushElement(rootTag, rootAttrsStr);

  // Process any content/nested tags from the lift-expr itself
  if (rootContent) {
    processContentWithTags(rootContent);
  }

  // Walk remaining body nodes after the lift-expr
  for (let i = liftIdx + 1; i < body.length; i++) {
    const child = body[i];
    if (!child) continue;

    if (child.kind === "logic" && child.body) {
      // Logic block: ${expr} interpolation or ${for loop} or ${if stmt}
      // Check if the logic body contains only bare-expr nodes (simple interpolation)
      const hasComplexChildren = child.body.some(n => n && (
        n.kind === "for-stmt" || n.kind === "if-stmt" || n.kind === "while-stmt" ||
        n.kind === "lift-expr" || n.kind === "function-decl"
      ));

      if (hasComplexChildren) {
        // Complex logic block — emit each child, routing lift output to current parent
        const parent = currentParent();
        for (const logicChild of child.body) {
          if (!logicChild) continue;
          if (logicChild.kind === "lift-expr") {
            const code = emitLiftExpr(logicChild, { containerVar: parent, engineCtx: lateLiftEngineCtx(engineCtx), scopeVar });
            if (code) lines.push(code);
          } else if (logicChild.kind === "for-stmt" && parent) {
            // FIX (b2-nested-lift): route inner for-loop's lift-exprs to the current
            // parent element instead of emitting _scrml_lift() globally. Without this,
            // lift <span> inside for (item of group.items) targets document.body, not <li>.
            const code = emitForStmtWithContainer(logicChild, parent, { engineCtx: lateLiftEngineCtx(engineCtx), declaredNames: preOpts.declaredNames });
            if (code) lines.push(code);
          } else {
            // Other nodes (if-stmt, while-stmt, function-decl) — emit via emitLogicNode
            const code = emitLogicNode(logicChild, preOpts);
            if (code) lines.push(code);
          }
        }
      } else {
        // Simple interpolation — extract bare-expr values as content or attribute values
        for (const logicChild of child.body) {
          // Phase 4d Step 8: ExprNode-only guard (bare-expr.expr deleted)
          if (logicChild && logicChild.kind === "bare-expr" && (logicChild.exprNode || logicChild.expr)) {
            if (pendingAttrName !== null) {
              // This logic node is the value for a BLOCK_REF-split attribute
              // e.g. `checked = ${todo.completed}` — the `todo.completed` part
              // For event attributes (e.g. oninput, onclick), use addEventListener.
              const elVar = currentParent();
              if (elVar) {
                const attrName = pendingAttrName;
                pendingAttrName = null;
                const rewritten = emitExprField(logicChild.exprNode, logicChild.expr ?? "", liftExprCtx());
                if (liftEventName(attrName) !== null) {
                  const eventName = liftEventName(attrName);
                  // Bug 73 — per-item handler live-keying (BLOCK_REF-split attr path).
                  lines.push(`${elVar}.addEventListener(${JSON.stringify(eventName)}, ${guardDetachedListener(colorActiveHandler(`function(_scrml_event) { ${maybeWrapLiftPerItemHandler(`${rewritten};`)} }`, logicChild.span, { boundaryId: `on${eventName} lift row` }))});`);
                } else {
                  const _bv = `_scrml_g.String(${rewritten} ?? "")`;
                  // §5.2 rule 3 (S457) — a BLOCK_REF-split `href=${expr}`: guard the URL write.
                  const _bEl = currentElement();
                  const _bt = _bEl ? _bEl.tag : "";
                  // S457 — never write a srcdoc / an unwired event attribute from data; an SVG
                  // animation value writing a URL attribute is guarded with that attribute as target.
                  const _ba = _bEl && Array.isArray(_bEl.attrs) ? _bEl.attrs : [];
                  const _refused = refuseExecutableDataWrite(attrName, _bt, logicChild.span, logicChild);
                  if (_refused !== null) {
                    lines.push(_refused);
                  } else {
                    const _gv = dynamicUrlAttrNeedsGuard(_bt, attrName, _ba)
                      ? wrapUrlGuard(elVar, attrName, _bv, urlGuardTarget(_bt, attrName, _ba))
                      : _bv;
                    // §5.2 (S479 carve-out 2) — a CSS-url attribute / a `<link>`'s `href`.
                    const _wg = dataAttrWriteGuard(_bt, attrName, _ba);
                    lines.push(_wg !== null
                      ? `${guardedAttrWrite(elVar, attrName, _bv, _wg)};`
                      : `${elVar}.setAttribute(${JSON.stringify(attrName)}, ${_gv});`);
                  }
                }
              }
            } else {
              // Phase 4d Step 8: ExprNode-only (bare-expr.expr deleted)
              const _exprStr = logicChild.exprNode ? emitStringFromTree(logicChild.exprNode) : (logicChild.expr ?? "");
              const parts = [{ type: "expr", value: _exprStr }];
              addContentToCurrentElement(parts);
            }
          }
        }
      }
    } else if (child.kind === "html-fragment" && typeof child.content === "string") {
      // Phase 4: html-fragment nodes carry the same content that bare-expr.expr had
      let expr = child.content.trim();
      if (!expr) continue;
      if (/^\/\s*$/.test(expr)) continue;
      if (expr === ">") continue;
      const isAttrContinuation = !expr.startsWith("<") &&
        /^[a-z][a-z0-9\-_:]*\s*=/.test(expr);
      if (isAttrContinuation) {
        const elEntry = currentElement();
        if (elEntry) {
          const firstTagIdx = expr.search(/<\s*[A-Za-z/]/);
          const attrPart = firstTagIdx === -1 ? expr : expr.slice(0, firstTagIdx);
          const remainder = firstTagIdx === -1 ? "" : expr.slice(firstTagIdx);
          const attrs = parseAttrs(attrPart);
          const attrLines = emitSetAttrs(elEntry.varName, attrs, engineCtx, elEntry.tag, elEntry.mount);
          for (const l of attrLines) lines.push(l);
          pendingAttrName = null;
          if (remainder.trim()) {
            processContentWithTags(remainder);
          }
        }
        continue;
      }
      if (hasNestedTag(expr) || isClosingTagFragment(expr) || containsClosingTag(expr)) {
        processContentWithTags(expr);
      } else {
        expr = expr.replace(/\s*\/\s*$/, "").trim();
        if (expr) {
          const parts = [];
          parseLiftContentParts(expr, parts);
          addContentToCurrentElement(parts);
        }
      }
    } else if (child.kind === "bare-expr" && (child.expr || child.exprNode)) {
      // Phase 4d: ExprNode-first, string fallback
      let expr = (child.exprNode ? emitStringFromTree(child.exprNode) : (child.expr || "")).trim();
      if (!expr) continue;
      // Skip bare / (lift closer)
      if (/^\/\s*$/.test(expr)) continue;
      // Skip bare >
      if (expr === ">") continue;

      // Detect attribute continuation: a fragment that starts with an attribute name
      // followed by `=` (without a leading `<`). This happens when a void element's
      // remaining attributes are flushed as a text fragment after a BLOCK_REF split.
      // Examples: `onclick = toggleTodo ( todo . id ) / >` or `type = "checkbox"`
      const isAttrContinuation = !expr.startsWith("<") &&
        /^[a-z][a-z0-9\-_:]*\s*=/.test(expr);
      if (isAttrContinuation) {
        const elEntry = currentElement();
        if (elEntry) {
          // Split: attr part is before the first `<` tag marker (if any)
          const firstTagIdx = expr.search(/<\s*[A-Za-z/]/);
          const attrPart = firstTagIdx === -1 ? expr : expr.slice(0, firstTagIdx);
          const remainder = firstTagIdx === -1 ? "" : expr.slice(firstTagIdx);
          const attrs = parseAttrs(attrPart);
          const attrLines = emitSetAttrs(elEntry.varName, attrs, engineCtx, elEntry.tag, elEntry.mount);
          for (const l of attrLines) lines.push(l);
          pendingAttrName = null;
          if (remainder.trim()) {
            processContentWithTags(remainder);
          }
        }
        continue;
      }

      // Process content that may contain opening/closing tags
      if (hasNestedTag(expr) || isClosingTagFragment(expr) || containsClosingTag(expr)) {
        processContentWithTags(expr);
      } else {
        // Plain text/expression content
        expr = expr.replace(/\s*\/\s*$/, "").trim();
        if (expr) {
          const parts = [];
          parseLiftContentParts(expr, parts);
          addContentToCurrentElement(parts);
        }
      }
    }
    // tilde-decl: an HTML attribute assignment that the AST builder misidentified as a
    // variable declaration. This happens when attribute tokens like `onclick = toggleTodo(id)`
    // appear after a BLOCK_REF split the attribute stream (e.g. `checked=${expr}` causes a
    // BLOCK_REF; the following `onclick =` tokens fire the tilde-decl rule because IDENT
    // followed by `=` at depth 0 is parsed as a variable assignment by parseOneStatement).
    // Guard: only treat as attr if the name matches the HTML attribute pattern (all lowercase).
    else if (child.kind === "tilde-decl" && /^[a-z][a-z0-9\-_:]*$/.test(child.name || "")) {
      const elEntry = currentElement();
      if (elEntry) {
        const attrName = child.name;
        // Phase 4d: ExprNode-first, string fallback
        const rawInit = (child.initExpr ? emitStringFromTree(child.initExpr) : (child.init || "")).trim();

        // Split the init at the first ` / >` self-closer, respecting paren depth.
        // Example: `toggleTodo ( todo . id ) / > < label ondblclick = startEdit ( ... ) >`
        //   → attrValue = `toggleTodo ( todo . id )`, remainder = `< label ondblclick = ... >`
        let attrValue = rawInit;
        let remainder = "";
        let depth = 0;
        let selfCloserIdx = -1;
        for (let ci = 0; ci < rawInit.length; ci++) {
          if (rawInit[ci] === "(") depth++;
          else if (rawInit[ci] === ")") depth--;
          else if (depth === 0 && rawInit[ci] === "/") {
            let j = ci + 1;
            while (j < rawInit.length && /\s/.test(rawInit[j])) j++;
            if (j < rawInit.length && rawInit[j] === ">") {
              selfCloserIdx = ci;
              break;
            }
          }
        }
        if (selfCloserIdx !== -1) {
          attrValue = rawInit.slice(0, selfCloserIdx).trim();
          // Advance past `/ >` — skip `/`, optional whitespace, `>`
          let afterSelfCloser = selfCloserIdx + 1;
          while (afterSelfCloser < rawInit.length && /\s/.test(rawInit[afterSelfCloser])) afterSelfCloser++;
          afterSelfCloser++; // skip `>`
          while (afterSelfCloser < rawInit.length && /\s/.test(rawInit[afterSelfCloser])) afterSelfCloser++;
          remainder = rawInit.slice(afterSelfCloser).trim();
        }

        // Apply the attribute to the current element using the existing attr/event emitter
        const syntheticAttrsStr = attrName + " = " + attrValue;
        const attrs = parseAttrs(syntheticAttrsStr);
        const attrLines = emitSetAttrs(elEntry.varName, attrs, engineCtx, elEntry.tag, elEntry.mount);
        for (const l of attrLines) lines.push(l);
        pendingAttrName = null;

        // Pop void elements that are now fully closed (self-closer was present in the init)
        if (selfCloserIdx !== -1 && VOID_ELEMENTS.has(elEntry.tag)) {
          popElement(elEntry.tag);
        }

        // Process any content following the self-closer (sibling tags and text)
        if (remainder) {
          processContentWithTags(remainder);
        }
      }
    }
    // Other node kinds (for-stmt, if-stmt at top level of body) —
    // emit as JS inside the factory
    else if (child.kind === "for-stmt") {
      // FIX (b2-nested-lift): route inner lift-exprs to the current element (§10.6).
      // Top-level for-stmt in the body loop means we're inside a lifted element;
      // currentParent() returns that element. Route lift-exprs there, not globally.
      const parent = currentParent();
      if (parent) {
        const code = emitForStmtWithContainer(child, parent, { engineCtx, declaredNames: preOpts.declaredNames });
        if (code) lines.push(code);
      } else {
        const code = emitLogicNode(child, preOpts);
        if (code) lines.push(code);
      }
    } else if (child.kind === "if-stmt" || child.kind === "while-stmt") {
      const code = emitLogicNode(child, preOpts);
      if (code) lines.push(code);
    }
  }

  const factoryBody = lines.join("\n    ");
  let factoryCode;
  if (directReturn) {
    factoryCode = `${factoryBody}\n  return ${rootMount.node};`;
  } else if (containerVar) {
    factoryCode = `${containerVar}.appendChild((() => {\n    ${factoryBody}\n    return ${rootMount.node};\n  })());`;
  } else {
    factoryCode = `_scrml_lift(() => {\n    ${factoryBody}\n    return ${rootMount.node};\n  });`;
  }
  const allLines = [...preStatements, factoryCode];
  return allLines.join("\n  ");
}

// ---------------------------------------------------------------------------
// emitLiftExpr — main entry point
// ---------------------------------------------------------------------------

/**
 * Emit a lift expression — generates a _scrml_lift(() => element) runtime call.
 *
 * Lift expressions come in two forms:
 * 1. { kind: "markup", node: MarkupAST } — inline markup block
 * 2. { kind: "expr", expr: string } — text expression like "<li>${item}/"
 *
 * For markup nodes, we walk the AST and emit createElement chains.
 * For expr strings, we parse `< tag > content /` patterns and generate
 * createElement chains. Event handlers become real closures via addEventListener.
 *
 * If no tag pattern is found, we emit _scrml_lift(() => document.createTextNode(expr)).
 *
 * @param {object} node — lift-expr AST node
 * @param {object} [opts] — optional context
 * @param {string} [opts.containerVar] — when set, emit `containerVar.appendChild(factory())`
 *   instead of `_scrml_lift(factory)`. Used by reactive list render functions (§6.5.3).
 * @returns {string}
 */
export function emitLiftExpr(node, opts = {}) {
  return _withLiftTarget(!(opts.containerVar ?? null), () => _emitLiftExpr(node, opts));
}
function _emitLiftExpr(node, opts = {}) {
  if (!node || !node.expr) return "";

  const containerVar = opts.containerVar ?? null;
  // Bug 65 (S157) — engine codegen ctx for lifted engine-transition handlers.
  const engineCtx = opts.engineCtx ?? null;
  // Bug 72 (S158) — the enclosing `for`-loop variable (threaded from
  // emitForStmtWithContainer); enables a nested `<each>` in the lifted markup
  // to resolve its iteration source against the for-loop scope. Null at the top
  // markup level (no enclosing for) — a nested each there falls back to literal.
  const scopeVar = opts.scopeVar ?? null;
  const liftExpr = node.expr;

  if (liftExpr.kind === "markup" && liftExpr.node) {
    // Full markup AST node — walk recursively and emit createElement chains
    const lines = [];
    // s427-lift-body-lowering — a logic block inside the markup sees this body's
    // declared names (inherit the enclosing scope when the caller has none).
    const _pushedNames = opts.declaredNames != null;
    if (_pushedNames) pushLiftScopeNames(opts.declaredNames);
    let rootVar;
    try {
      rootVar = emitCreateElementFromMarkup(liftExpr.node, lines, engineCtx, scopeVar);
    } finally {
      if (_pushedNames) popLiftScopeNames();
    }
    const factoryBody = lines.join("\n  ");
    if (containerVar) {
      return `${containerVar}.appendChild((() => {\n  ${factoryBody}\n  return ${rootVar};\n})());`;
    }
    return `_scrml_lift(() => {\n  ${factoryBody}\n  return ${rootVar};\n});`;
  }

  if (liftExpr.kind === "expr" && typeof liftExpr.expr === "string") {
    const expr = liftExpr.expr.trim();

    // LIFT APPROACH C (S18 cleanup): the BS+TAB re-parse fork that lived here
    // was confirmed dead by S14 instrumentation (0 hits across 14 examples +
    // 275 samples + compilation-tests). Real inline-markup lifts take the
    // `{kind: "markup"}` branch above. Remaining `{kind: "expr"}` inputs are
    // either:
    //   - Bare tags like `< ComponentName >` → handled by emitCreateElementFromExprString below
    //   - Non-markup text (identifier, @var, expression) → createTextNode fallback
    // The BS+TAB re-parse was redundant with emitCreateElementFromMarkup for
    // the first group and never reached for the second. Deleted.

    // Bare/short-form tag (e.g. `< ComponentName >` without closer) — string parser.
    // §4.17 (S465) — raw-content bodies are sealed first, so the string reader never
    // splits them into tags, closers or interpolations.
    const result = emitCreateElementFromExprString(sealLiftStringRawBodies(expr));
    if (result) {
      const { lines, varName } = result;
      const factoryBody = lines.join("\n  ");
      if (containerVar) {
        return `${containerVar}.appendChild((() => {\n  ${factoryBody}\n  return ${varName};\n})());`;
      }
      return `_scrml_lift(() => {\n  ${factoryBody}\n  return ${varName};\n});`;
    }

    // No tag pattern at all — emit as text node
    const rewritten = emitExprField(liftExpr.exprNode, expr, liftExprCtx());
    if (containerVar) {
      return `${containerVar}.appendChild(_scrml_g.document.createTextNode(_scrml_g.String(${rewritten} ?? "")));`;
    }
    return `_scrml_lift(() => _scrml_g.document.createTextNode(_scrml_g.String(${rewritten} ?? "")));`;
  }

  return "";
}
